import { describe, expect, it } from 'vitest';
import { arsenalOf, DEFAULT_RIFLE, HELD_SIDEARM, M67, type CollisionOwner, type GridParams, type Loadout, type SpawnSlot, type WeaponRecord, type WorldPoly } from '@s2u/scene';
import {
  Button, centreClaim, encodeCommands, EYE_HEIGHT, groundGrid, packGround, PROTOCOL_VERSION, simClipsFromBytes, TICK_HZ,
  type Command, type ServerEvent, type SimClips, type SimKits, type SimMap,
} from '../../viewer/src/sim';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { FIRE_ARRIVAL_JITTER_TICKS, Room, type Conn } from '../src/room';

/**
 * HS-059 part 1 (H506: "a bolt or pump shot, or a shotgun reload, drops the player out of a held lean and back in";
 * research 86 s4.1 and s7.2, `PEEK_HOLD_CONTINUES_READING`; reading, pending review; r0004 only), the room's half: a real
 * `Room` with the disc's clips (the committed fixtures), the rounds and the reloads sent as the page sends them. r0004's
 * PreTick (FUN_0059a6e0 D4:L494367-494399) writes no lean side while IsReloading answers, and FUN_005829f0
 * (D4:L480974-480991) pops the held lean while its clip is still on top: under the kit's timer (FUN_005c98d0
 * D4:L519157-519163), which a shot arms after the frame's countdown (FUN_005ca780 D4:L521393-521414), so the 870's 0.01 s
 * still counts for one command. The page's half: viewer `leanKitTimerDrop.test.ts`. Unit-test evidence only.
 */
const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;
type V3 = [number, number, number];
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
function map(): SimMap {
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(PARAMS, [FLOOR], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}
/** The records' keys the rule reads, as the disc has them (`packages/scene/test/golden/arsenal-items.json`). */
const gun = (over: Partial<WeaponRecord>): WeaponRecord => ({ ...DEFAULT_RIFLE, fireModes: [1], maxFireMode: 1, ...over });
const M40A1 = gun({ name: 'M40A1', id: 102, fireWait: 0.5, reloadDelay: 0.01, reloadAfterShot: true, reloadDelayAfterShot: 0.5 });
const M870 = gun({ name: '870', id: 84, reloadDelay: 1, reloadAfterShot: true, reloadDelayAfterShot: 0.01 });
const SPAS = gun({ name: 'Spas 12', id: 81, reloadDelay: 0.5, reloadAfterShot: false, reloadDelayAfterShot: 0.01 });
const M87ELR = gun({ name: 'M87ELR', id: 103, fireWait: 0.5, reloadDelay: 0.01, reloadAfterShot: true, reloadDelayAfterShot: 0.5 });
const JACKHAMMER = gun({ name: 'JACKHAMMER', id: 83, reloadDelay: 0.5, reloadAfterShot: false });
const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
function kits(held: WeaponRecord): SimKits {
  const loadout = kit(held.id, 15, 255, 255, 255);
  return {
    table: {
      arsenal: arsenalOf(['ZAMMO', [], 'ZWEAPON', [] as never]), records: new Map([DEFAULT_RIFLE, HELD_SIDEARM, held].map((x) => [x.id, x])),
      rounds: new Map(), throwables: new Map([M67].map((x) => [x.id, { record: x, piercing: 0 }])),
    },
    map: {
      valves: new Map(), selectable: { seal: [], terrorist: [] },
      kits: { seal: [{ type: 'S', character: 's', loadout }], terrorist: [{ type: 'T', character: 't', loadout }] },
    },
  };
}
/** The room's own player record, whose view (`Room.player`) is read-only and hides the timer. */
interface Own { mags: [unknown, unknown]; lockKind: [string | null, string | null]; lockTimer: readonly [number, number] }

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}

function setup(held: WeaponRecord, clips: SimClips) {
  let seed = 1, now = 0;
  const room = new Room(map(), clips, {
    now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0,
  }, null, kits(held));
  const c = new Client();
  room.hello(1, c, { type: 'hello', version: PROTOCOL_VERSION, name: 'P1', map: 'MP99', session: 'tab1'.padEnd(22, '_') }, '192.0.2.1');
  room.step();
  const p = room.player(1)!;
  const seen: number[] = [];
  /** One command, the right lean held; whether the body leans after it. */
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      const cmd: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: Button.LeanRight, stance: 0, weapon: 0 };
      room.binary(1, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
      now += 1000 / TICK_HZ;
      room.step();
      seen.push(p.sim.moves?.peeking() ?? 0);
    }
  };
  const rounds = (): number => p.mags[0].rounds();
  /** The round's claim at the last command, straight down the look. */
  const claim = (): (() => void) => {
    const seq = p.sim.seq, f = p.cone.frame(seq)!;
    const a = centreClaim(f, [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]], 200);
    return () => room.text(1, { type: 'fire', seq, from: a.from as V3, dir: a.dir as V3, eye: a.eye, aim: a.aim, weapon: 0, viewTick: room.tick });
  };
  for (let i = 0; i < 90; i++) step();
  expect(p.records[0].id).toBe(held.id);
  expect(p.sim.moves?.peeking(), 'the lean held').toBe(1);
  seen.length = 0;
  return { room, p, own: p as unknown as Own, step, seen, rounds, claim, text: (e: object): void => room.text(1, e as never) };
}
function outAndBack(seen: readonly number[]): { kept: number; out: number } {
  const from = seen.indexOf(0);
  expect(from, 'the lean dropped').toBeGreaterThanOrEqual(0);
  const back = seen.indexOf(1, from);
  expect(back, 'the held key leans again').toBeGreaterThan(from);
  expect(seen.slice(back).every((v) => v === 1), 'and stays').toBe(true);
  return { kept: from, out: back - from };
}

describe.skipIf(noData)(`HS-059 part 1: a held lean ends under the kit timer and comes back once timer and clip are over (the room)${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));

  for (const [record, timer] of [[M40A1, 0.5], [M87ELR, 0.5], [M870, 0.01]] as const) {
    it(`a shot of the ${record.name}: out on the command after the room takes it, however late, back once the lock is over`, () => {
      for (const late of [0, 1, FIRE_ARRIVAL_JITTER_TICKS - 1]) {
        const s = setup(record, clips()), had = s.rounds(), shoot = s.claim();
        s.step(late);
        shoot();
        while (s.rounds() === had && s.seen.length < late + 4) s.step();
        expect(s.rounds(), `late ${late}: the round taken`).toBe(had - 1);
        const taken = s.seen.length;
        s.step(260);
        const { kept, out } = outAndBack(s.seen);
        expect(kept, `late ${late}`).toBeLessThanOrEqual(taken);
        expect(out, `late ${late}: the timer and the clip`).toBeGreaterThan(timer * 60);
        expect(s.p.ran).toBeGreaterThan(s.p.reloadUntil[0]);
      }
    });
  }

  it.each([SPAS, JACKHAMMER])('R on the $name: out on the command after the press, back once the 0.5 s delay and the clip are over', (record) => {
    const s = setup(record, clips()), press = s.p.sim.seq;
    s.text({ type: 'reloadPress', seq: press });
    s.step(32);                                                    // the page's timer: 16 game frames of 1/30 s (0.5 s below 0)
    s.text({ type: 'reload', seq: s.p.sim.seq });
    s.step(2);
    const until = s.p.reloadUntil[0];
    expect(until, 'the reload taken').toBeGreaterThan(s.p.ran);
    expect(s.seen.every((v) => v === 0)).toBe(true);
    s.step(300);
    const { kept, out } = outAndBack(s.seen);
    expect(kept).toBe(0);
    expect(out).toBeGreaterThan(30);
  });

  it("the press window's own weapon and ring, and the shot's own lock: a hand or a magazine ring changed, or the lock cleared, ends it", () => {
    const s = setup(SPAS, clips()), hook = (): boolean => s.p.sim.walker.kitTimer!();
    s.text({ type: 'reloadPress', seq: s.p.sim.seq });
    s.step(3);
    expect(hook()).toBe(true);
    const ring = s.own.mags[0], weapon = s.p.sim.weapon;
    s.own.mags[0] = s.own.mags[1]; expect(hook(), 'another ring').toBe(false); s.own.mags[0] = ring;
    s.p.sim.weapon = 1; expect(hook(), 'the other hand').toBe(false); s.p.sim.weapon = weapon;
    expect(hook()).toBe(true);
    s.step(60);                                                    // no reload ever comes (the page's was refused)
    expect(hook(), 'the slack is bounded').toBe(false);
    const b = setup(M40A1, clips()), had = b.rounds();
    b.claim()();
    while (b.rounds() === had && b.seen.length < 5) b.step();
    b.step(2);
    expect(b.p.sim.walker.kitTimer!()).toBe(true);
    b.own.lockKind[0] = null;                                        // a swap's or a spawn's clear
    expect(b.p.sim.walker.kitTimer!()).toBe(false);
  });

  it("a 0.01 s press window spans no command: the M40A1's R keeps the lean though its reload is late (`l.until > l.from + 1`)", () => {
    const s = setup(M40A1, clips());
    s.text({ type: 'reloadPress', seq: s.p.sim.seq });
    for (let i = 0; i < 8; i++) { s.step(); expect(s.p.sim.walker.kitTimer!(), `command ${i + 1}`).toBe(false); }
    expect(s.seen.every((v) => v === 1)).toBe(true);
  });

  it("left as it was, a reading not built (research 86 s4.1): a launched round's lock keeps the held lean", () => {
    const s = setup(DEFAULT_RIFLE, clips());
    // The lock as the launch lays it (the M203's 0.5 s and its clip): no covered shot, so `shotTimerUntil` stays unset.
    (s.room as unknown as { layLock(p: unknown, w: 0, count: number, timer: number, clip: number, kind: 'afterShot'): void }).layLock(s.p, 0, s.p.ran, 0.5, 0.5, 'afterShot');
    expect(s.own.lockTimer[0]).toBe(s.p.ran + 30);
    s.step(90);
    expect(s.seen.every((v) => v === 1)).toBe(true);
  });

  it('kept: R and a shot of the M4A1, R on the M40A1 (a 0.01 s ReloadDelay is spent in its own frame)', () => {
    for (const [record, act] of [[DEFAULT_RIFLE, 'R'], [DEFAULT_RIFLE, 'shot'], [M40A1, 'R']] as const) {
      const s = setup(record, clips()), had = s.rounds();
      if (act === 'R') {
        const seq = s.p.sim.seq;
        s.text({ type: 'reloadPress', seq });
        s.text({ type: 'reload', seq });
        s.step(2);
        expect(s.p.reloadUntil[0], 'the reload taken').toBeGreaterThan(s.p.ran);
      } else {
        s.claim()();
        s.step(2);
        expect(s.rounds()).toBe(had - 1);
      }
      s.step(300);
      expect(s.seen.every((v) => v === 1), `${record.name} ${act}`).toBe(true);
    }
  });
});
