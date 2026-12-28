import { beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import {
  decodeSnapshot, encodeCommands, loadKitSource, PROTOCOL_VERSION, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ,
  type Command, type KitSource, type ServerEvent, type SimClips,
} from '../../viewer/src/sim';
import type { SeatSteer } from '../../viewer/src/net/emplacement';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * RESUME-MOUNTED (OT.R59's follow-up; a labelled adaptation, product track): a seat the room resumes (`handBack`) while
 * MOUNTED on a turret -- the room keeps `Player.mounted` and the mount's steer (`Player.seat`) -- tells its new page the
 * turret (`resume.turret`) and, mid-steer, the steer's ticks so far and the facing it turns toward (`resume.steer`), so the
 * page resumes its hold, its clip and its look turn where the room is. With it PB-2c's review F1 (research 215 s7.1, the
 * open item): the room's gun yaw (`TurretState.gunYaw`) goes on the wire -- each turret event's and the welcome's
 * `gunYaw`, the welcome also naming a free turret whose gun was left turned -- for `TurretPage.take`. Crossroads'
 * `mp72_turret01` on the fixture, the clips' pack for the steer.
 */

const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP72 = fixture('RUN/MP72.ZDB'), READERC = fixture('RUN/READERC.ZAR'), ZWEAPON = fixture('RUN/ZWEAPON.ZAR'), PACK = fixture('RUN/MOTION_P.ZAR');
const READY = MP72 !== null && READERC !== null && ZWEAPON !== null && PACK !== null;
type V3 = [number, number, number];
type Turret = Extract<ServerEvent, { type: 'turret' }>;
/** The resume as this row widens it (`turret`, `steer`), read loosely so the RED runs on the old shape. */
type Resume = Extract<ServerEvent, { type: 'resume' }> & { turret?: number | null; steer?: { ticks: number; toward: number } };
/** The wire's turret as this row widens it (`gunYaw`; TURRET_FREE_GUN_PITCH's `gunPitch`, absent while level). */
type Wire = { id: number; occupant: number | null; ammo: number; gunYaw?: number; gunPitch?: number };

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  readonly frames: Uint8Array[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); else this.frames.push(frame); }
  last() { return decodeSnapshot(this.frames[this.frames.length - 1]!); }
  close(): void {}
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

/** The seats' session tokens (each joins with an account, 100 + id, so it can be resumed: OT.R59). */
const SESSIONS = ['PPPPPPPPPPPPPPPPPPPPPA', 'QQQQQQQQQQQQQQQQQQQQQA', 'UUUUUUUUUUUUUUUUUUUUUA'];
/** Turret 1's floor behind it (another test' BEHIND): within its reach, facing its way. */
const BEHIND: V3 = [600.394, 50, 1608];

describe.skipIf(!READY)(`RESUME-MOUNTED: a seat resumed on a turret (OT.R59's follow-up)${READY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let kits: KitSource;
  let clips: SimClips;
  beforeAll(async () => { kits = (await loadKitSource(new FsAssetSource(FIXTURES)))!; clips = simClipsFromBytes(PACK!, READERC)!; }, 120_000);

  const setUp = () => {
    const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB', kits));
    let now = 0, seed = 7;
    const room = new Room(map, clips, {
      now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 60,
    }, null, simKitsFromBytes(kits, MP72!));
    const clients = new Map<number, Client>();
    const join = (id: number, session: string, account: number): Client => {
      const c = new Client();
      clients.set(id, c);
      room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP72', session }, `10.0.0.${id}`, { account });
      return c;
    };
    join(1, SESSIONS[0]!, 101);
    join(2, SESSIONS[1]!, 102);
    room.step();
    const seqs = new Map<number, number>();
    const input = new Map<number, Partial<Command>>();
    /** `n` ticks, each seat in `sending` sending one command (its walker's own yaw unless `input` sets one). */
    const sending = new Set([1, 2]);
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        for (const id of sending) {
          const p = room.player(id);
          if (!p) continue;
          const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
          seqs.set(id, seq);
          const c: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...input.get(id) };
          room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
        }
        now += 1000 / TICK_HZ;
        room.step();
      }
    };
    const stand = (id: number, at: V3, yaw = 0): void => {
      const p = room.player(id)!;
      p.sim.walker.place(at[0], at[1], at[2]);
      p.sim.allowSnap();                                         // staged: the test sets the facing (OT.R38)
      input.set(id, { yaw });
      step(10);
    };
    const mount = (id: number, turret = 1): void => room.text(id, { type: 'mount', seq: room.player(id)!.sim.seq, turret });
    const dismount = (id: number, turret = 1): void => room.text(id, { type: 'dismount', seq: room.player(id)!.sim.seq, turret });
    /**
     * LATER 151 (TURRET_RELEASE_WAIT_READING): steps until a dismount from `id` is past the mount's window (`seatOff`: the
     * mount's `after` + 75, the release's wait), so the room takes it.
     */
    const waitRelease = (id: number): void => {
      const p = room.player(id)! as unknown as { sim: { seq: number }; seatOff: number | null };
      while (p.seatOff !== null && p.sim.seq < p.seatOff) step();
    };
    /** The room's steer of seat `id` (`Player.seat`: `SeatSteer`, its `steered()` ticks and `toward`), or null. */
    const steer = (id: number): SeatSteer | null => (room.player(id) as unknown as { seat: SeatSteer | null }).seat;
    /** The room's private `TurretState.gunYaw` of turret `id` (PB-2c). */
    const gunYaw = (id: number): number => (room as unknown as { turrets: { place: { id: number }; gunYaw: number }[] }).turrets.find((t) => t.place.id === id)!.gunYaw;
    room.player(2)!.sim.walker.place(1700, 60, 1300);
    /** The room's private `TurretState.gunPitch` of turret `id` (TURRET_FREE_GUN_PITCH), read loosely so the RED runs. */
    const gunPitch = (id: number): number | undefined =>
      (room as unknown as { turrets: { place: { id: number }; gunPitch?: number }[] }).turrets.find((t) => t.place.id === id)!.gunPitch;
    return { room, clients, join, step, stand, mount, dismount, waitRelease, steer, gunYaw, gunPitch, input, sending };
  };

  it("PB-2c's F1: each turret event carries the room's gun yaw -- the mount's, the occupant's aim, the release's where it was left", () => {
    const { room, clients, step, stand, mount, dismount, waitRelease, gunYaw, input } = setUp();
    const watch = clients.get(2)!;
    const rest = room.map.turrets!.find((t) => t.id === 1)!.facing;
    stand(1, BEHIND);
    mount(1);
    step();
    const mounted = watch.of('turret').at(-1) as Turret & Wire;
    expect(mounted).toMatchObject({ id: 1, occupant: 1 });
    expect(mounted.gunYaw).toBe(rest);                               // never turned before: the placement's facing
    step(20);                                                        // past the clip: the hold
    input.set(1, { yaw: 40 });
    step(30);                                                        // the look gate turns the aim to 40
    expect(gunYaw(1)).toBeCloseTo(40, 1);
    waitRelease(1);                                                  // LATER 151: past the release's wait (after + 75)
    dismount(1);
    step();
    const released = watch.of('turret').at(-1) as Turret & Wire;
    expect(released).toMatchObject({ id: 1, occupant: null });
    expect(released.gunYaw).toBe(gunYaw(1));                         // the gun where its occupant left it
    expect(released.gunYaw!).toBeCloseTo(40, 1);
  });

  it("PB-2c's F1: a late joiner's welcome names a free turret whose gun was left turned, with its yaw; the occupied ones carry theirs", () => {
    const { join, step, stand, mount, dismount, waitRelease, gunYaw, input } = setUp();
    stand(1, BEHIND);
    mount(1);
    step(21);
    input.set(1, { yaw: 40 });
    step(30);
    const during = join(3, SESSIONS[2]!, 103).of('welcome')[0]!.turrets as Wire[] | undefined;
    expect(during).toEqual([{ id: 1, occupant: 1, ammo: 750, gunYaw: gunYaw(1) }]);
    waitRelease(1);                                                  // LATER 151: past the release's wait (after + 75)
    dismount(1);
    step();
    const after = join(4, 'VVVVVVVVVVVVVVVVVVVVVA', 104).of('welcome')[0]!.turrets as Wire[] | undefined;
    expect(after).toEqual([{ id: 1, occupant: null, ammo: 750, gunYaw: gunYaw(1) }]);
    expect(after![0]!.gunYaw!).toBeCloseTo(40, 1);
  });

  it("TURRET_FREE_GUN_PITCH (R2-FIRE-3 s9): the room keeps the occupant's PITCH at the release beside gunYaw; the release's event and a late joiner's welcome carry it (gunPitch)", () => {
    // The original's freed gun keeps its whole world matrix, pitch included: FUN_003a7350 copies the gun part's matrix into
    // +0x2c0 each turret tick (D:L299409-299411), and the round's reset FUN_003aa9d0 restores the rounds and +0x3c0 only
    // (D:L301337-301338).
    const { clients, join, step, stand, mount, dismount, waitRelease, gunPitch, input } = setUp();
    const watch = clients.get(2)!;
    stand(1, BEHIND);
    mount(1);
    step(21);                                                        // past the clip: the hold
    input.set(1, { yaw: 40, pitch: -15 });
    step(60);                                                        // the look gate turns the aim to (40, -15)
    expect(gunPitch(1), 'the room keeps the gun pitch').toBeCloseTo(-15, 0);
    waitRelease(1);
    dismount(1);
    step();
    const released = watch.of('turret').at(-1) as Turret & Wire;
    expect(released).toMatchObject({ id: 1, occupant: null });
    expect(released.gunPitch, 'the release carries the pitch it was left at').toBeCloseTo(-15, 0);
    const late = join(3, SESSIONS[2]!, 103).of('welcome')[0]!.turrets as Wire[] | undefined;
    expect(late?.[0]?.gunPitch, 'a late joiner is told the free gun is pitched').toBeCloseTo(-15, 0);
  });

  it('TURRET_FREE_GUN_PITCH: a gun left level carries no gunPitch (the wire as before), and a gun left only PITCHED is named to a late joiner', () => {
    const { room, join, step, stand, mount, dismount, waitRelease, input } = setUp();
    const rest = room.map.turrets!.find((t) => t.id === 1)!.facing;
    stand(1, BEHIND);
    mount(1);
    step(21);
    input.set(1, { yaw: rest, pitch: -15 });                         // the yaw left at its rest: only the pitch turned
    step(60);
    waitRelease(1);
    dismount(1);
    step();
    const late = join(3, SESSIONS[2]!, 103).of('welcome')[0]!.turrets as Wire[] | undefined;
    expect(late?.length, 'the free gun left pitched is named').toBe(1);
    expect(late![0]!.gunPitch).toBeCloseTo(-15, 0);
  });

  it("a seat resumed in the hold: its resume names the turret and carries no steer; its welcome names it the occupant with the gun's yaw", () => {
    const { room, clients, join, step, stand, mount, gunYaw, sending } = setUp();
    stand(1, BEHIND);
    mount(1);
    step(21);                                                        // past the clip's 16 steer ticks: the hold
    sending.delete(1);                                               // the old page goes silent (still connected)
    step(2);
    const back = join(3, SESSIONS[0]!, 101);                         // the same session and account: resumed under id 1
    expect(back.of('welcome')[0]).toMatchObject({ id: 1, resumed: true });
    expect(back.of('welcome')[0]!.turrets).toEqual([{ id: 1, occupant: 1, ammo: 750, gunYaw: gunYaw(1) }]);
    const resume = back.of('resume')[0] as Resume;
    expect(resume).toMatchObject({ type: 'resume', id: 1, turret: 1 });
    expect(resume.steer).toBeUndefined();
    // The welcome before the resume: the page's TurretPage holds from the welcome's occupant, then the resume re-applies it.
    expect(back.events.findIndex((e) => e.type === 'welcome')).toBeLessThan(back.events.findIndex((e) => e.type === 'resume'));
    expect((room.player(1) as unknown as { mounted: number | null }).mounted).toBe(1);
    expect(clients.get(3)).toBe(back);
  });

  /**
   * LATER 154 (TURRET_RELEASE_WAIT_READING; research 215 s7.11): a seat resumed inside the release's wait is told the room's
   * window end (`Player.seatOff`, the mount's `after` + 75 in the page's numbering), so its page offers the release on the
   * room's count and not 1.25 s from the welcome. Was: the resume carried no wait at all (`MountMark.waitFrom`, LATER 151's F1).
   */
  it("LATER 154: a seat resumed inside the release's wait -- its resume carries the room's seatOff, above the resume's seq", () => {
    const { room, join, step, stand, mount, sending } = setUp();
    stand(1, BEHIND);
    mount(1);
    step(21);                                                        // past the steer (16 + 1), inside the 75-command wait
    sending.delete(1);
    step(2);
    const off = (room.player(1) as unknown as { seatOff: number | null }).seatOff;
    expect(off).not.toBeNull();
    const resume = join(3, SESSIONS[0]!, 101).of('resume')[0] as Resume & { seatOff?: number };
    expect(resume).toMatchObject({ type: 'resume', id: 1, turret: 1 });
    expect(resume.seatOff, "the room's window end").toBe(off);
    expect(resume.seatOff! - resume.seq, 'inside the wait: commands still to send').toBeGreaterThan(0);
  });

  it("a seat resumed mid-steer: its resume names the turret, the steer's ticks so far and the facing it turns toward -- the room's own SeatSteer's", () => {
    const { room, join, step, stand, mount, steer, input, sending } = setUp();
    stand(1, BEHIND, 20);                                            // facing 20 off the gun's rest: within its 35
    input.set(1, { yaw: 20 });
    mount(1);
    step(6);                                                         // mid-steer
    sending.delete(1);                                               // silent, still connected: never stepped
    step(3);
    const s = steer(1);
    expect(s).not.toBeNull();
    expect(s!.steered()).toBeGreaterThan(0);
    expect(s!.steered()).toBeLessThan(16);
    const back = join(3, SESSIONS[0]!, 101);
    const resume = back.of('resume')[0] as Resume;
    expect(resume).toMatchObject({ type: 'resume', id: 1, turret: 1 });
    expect(resume.steer).toEqual({ ticks: s!.steered(), toward: s!.toward });
    expect(resume.steer).not.toHaveProperty('after');                // LATER 96: the mount's broadcast alone carries `after`
    expect(steer(1)).toBe(s);                                        // the room's steer runs on for the new connection
    expect((room.player(1) as unknown as { mounted: number | null }).mounted).toBe(1);
  });

  it('a seat resumed unmounted: its resume names no turret (null) and carries no steer (step 1 unchanged)', () => {
    const { join, step, sending } = setUp();
    step(5);
    sending.delete(1);
    step(2);
    const resume = join(3, SESSIONS[0]!, 101).of('resume')[0] as Resume;
    expect(resume).toMatchObject({ type: 'resume', id: 1, turret: null });
    expect(resume.steer).toBeUndefined();
    expect(resume, 'LATER 154: no window end unmounted').not.toHaveProperty('seatOff');
  });
});
