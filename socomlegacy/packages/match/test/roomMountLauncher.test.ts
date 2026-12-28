import { beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import type { Loadout } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import {
  Button, encodeCommands, EYE_HEIGHT, holdBits, loadKitSource, PROTOCOL_VERSION, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ,
  type Command, type KitSource, type SimClips,
} from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * LATER 205 (research 215 §8.7; reading, pending review): the mount offer `FUN_005a88c0` asks `FUN_005b4340(actor, 10)`
 * (D:L463019), which refuses the launcher's anim set (D:L469528-469531) -- the raise's set from its start through the
 * lower's reversed clip. The room judges it at the ask's command K, as its other grant checks: a mount asked while the
 * launcher's set is on at K is refused 'launcher', the turret left free. Crossroads' `mp72_turret01` on the fixture, every
 * kit the LAW (145) and its HEAT round (185).
 */
const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP72 = fixture('RUN/MP72.ZDB'), READERC = fixture('RUN/READERC.ZAR'), ZWEAPON = fixture('RUN/ZWEAPON.ZAR'), PACK = fixture('RUN/MOTION_P.ZAR');
const READY = MP72 !== null && READERC !== null && ZWEAPON !== null && PACK !== null;

type V3 = [number, number, number];
/** Turret 1's floor behind it (another test' BEHIND): within its reach, facing its way. */
const BEHIND: V3 = [600.394, 50, 1608];
const LAW_KIT = [62, 15, 145, 185, 255] as unknown as Loadout;

class Client implements Conn { send(): void { /* the frames are not read */ } close(): void {} }

describe.skipIf(!READY)(`LATER 205: no mount under the launcher's set${READY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let kits: KitSource;
  let clips: SimClips;
  beforeAll(async () => { kits = (await loadKitSource(new FsAssetSource(FIXTURES)))!; clips = simClipsFromBytes(PACK!, READERC)!; }, 120_000);

  const setUp = () => {
    const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB', kits));
    let now = 0, seed = 7;
    const simKits = simKitsFromBytes(kits, MP72!);
    const withLaw = {
      ...simKits,
      map: { ...simKits.map!, kits: {
        seal: simKits.map!.kits.seal.map((k) => ({ ...k, loadout: LAW_KIT })),
        terrorist: simKits.map!.kits.terrorist.map((k) => ({ ...k, loadout: LAW_KIT })),
      } },
    };
    const room = new Room(map, clips, {
      now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 60,
    }, null, withLaw);
    for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP72' }, `10.0.0.${id}`, {});
    room.step();
    room.player(2)!.sim.walker.place(1700, 60, 1300);
    let yaw = 0;
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        for (const id of [1, 2]) {
          const p = room.player(id)!;
          const c: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: id === 1 ? yaw : p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
          room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
        }
        now += 1000 / TICK_HZ; room.step();
      }
    };
    const p = room.player(1)!;
    p.sim.walker.place(BEHIND[0], BEHIND[1], BEHIND[2]);
    p.sim.allowSnap();
    step(10);
    /** The page's `throw` naming `kind` at its last command (`netPage.ts`). */
    const equip = (kind: string): void => {
      const w = p.sim.walker.state;
      room.text(1, { type: 'throw', seq: p.sim.seq, kind, from: [w.x, w.y + EYE_HEIGHT, w.z], velocity: [0, 0, 0] });
    };
    const mount = (): void => room.text(1, { type: 'mount', seq: p.sim.seq, turret: 1 });
    const mountDrops = (): Record<string, number> => Object.fromEntries(Object.entries(room.takeDrops() ?? {}).filter(([k]) => k.startsWith('mount')));
    /** The room's private `launcherSet` (the raise's set, from its command through the lower's end). */
    const set = (): { start: number; until: number } | null => (p as unknown as { launcherSet: { start: number; until: number } | null }).launcherSet;
    return { room, p, step, equip, mount, mountDrops, set, occupant: () => room.turretState(1)!.occupant };
  };

  it('the control: with no launcher up, the mount is taken', () => {
    const r = setUp();
    r.mount(); r.step(3);
    expect(r.occupant()).toBe(1);
  });

  it("raised: a mount asked at a command under the launcher's set is refused 'launcher' (D:L463019, D:L469528-469531), the turret left free", () => {
    const r = setUp();
    r.equip('LAW'); r.step(30);
    expect(r.set(), 'the raise put the set on').not.toBeNull();
    r.room.takeDrops();
    r.mount(); r.step(3);
    expect(r.occupant()).toBeNull();
    expect(r.mountDrops()).toEqual({ 'mount: launcher': 1 });
  });

  it("lowering: the set held through the still lower's clip refuses the mount as well (D:L461768-461771)", () => {
    const r = setUp();
    r.equip('LAW'); r.step(120);
    r.equip(r.p.records[0]!.name); r.step(1);
    expect((r.set()?.until ?? -Infinity) > r.p.sim.seq, 'the lower holds the set').toBe(true);
    r.room.takeDrops();
    r.mount(); r.step(1);
    expect(r.occupant()).toBeNull();
    expect(r.mountDrops()).toEqual({ 'mount: launcher': 1 });
  });

  /*
   * LATER 205's review F1: the page asks its offer on the command it runs next (`WalkMode.launcherSetOn`,
   * `flinchOnTop(set, taps + 1)`) and names the ask `lastSeq()` = taps, so the room judges the set at the ask's
   * `seq + 1` -- the raise's own convention (its set from its command + 1): one edge on both sides.
   */
  it("the edges (the review's F1): a mount asked on the raise's own command is refused; asked on the set's last command - 1 refused, on its last command taken -- as the page offers it", () => {
    const r = setUp();
    r.equip('LAW'); r.mount(); r.step(3);                       // the raise and the ask on one command S
    expect(r.occupant(), 'asked on the raise\'s command').toBeNull();
    expect(r.mountDrops()).toEqual({ 'mount: launcher': 1 });
    const lowered = (): { r: ReturnType<typeof setUp>; until: number } => {
      const s = setUp();
      s.equip('LAW'); s.step(120);
      s.equip(s.p.records[0]!.name); s.step(1);
      return { r: s, until: s.set()!.until };
    };
    const a = lowered();
    while (a.r.p.sim.seq < a.until - 1) a.r.step(1);
    a.r.room.takeDrops();
    a.r.mount(); a.r.step(3);                                   // asked at until - 1: the page's taps + 1 = until, on
    expect(a.r.occupant(), 'asked at until - 1').toBeNull();
    expect(a.r.mountDrops()).toEqual({ 'mount: launcher': 1 });
    const b = lowered();
    while (b.r.p.sim.seq < b.until) b.r.step(1);
    b.r.room.takeDrops();
    b.r.mount(); b.r.step(3);                                   // asked at until: the page's taps + 1 past it, offered
    expect(b.r.occupant(), 'asked at until').toBe(1);
    expect(b.r.mountDrops()).toEqual({});
  });
  /*
   * The CanStartAction fix, (c) (r0004's action 10, the turret's mount, r4 0x5ba680's 0x5baed4-0x5baef0; research 392 s1;
   * lead L366; reading, pending review): r0004 refuses the mount while `Place claymore` (the halfword 0x409d18 the
   * placing branches push) is the current blend, and while the weapon changes (IsChangingWeapons(actor, 1), r4
   * 0x5ad660: the port's `Walker.swapping`). MOUNT_DURING_PLACEMENT_READING was 'taken' (r0001's grant asks no placement).
   */
  const press = (r: ReturnType<typeof setUp>, buttons: number, weapon = 0): void => {
    const c: Command = { seq: r.p.sim.seq + 1, forward: 0, right: 0, yaw: r.p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons, stance: 0, weapon };
    r.room.binary(1, encodeCommands({ viewTick: r.room.tick, commands: [c] }));
  };

  it("placing: a mount asked while Place claymore plays is refused 'placing', the turret left free (r4 0x5baed4-0x5baef0)", () => {
    const r = setUp();
    press(r, holdBits('seal_place_claymore')); r.step(1);
    expect(r.p.sim.walker.holding?.clip).toBe('seal_place_claymore');
    r.room.takeDrops();
    r.mount(); r.step(3);
    expect(r.occupant()).toBeNull();
    expect(r.mountDrops()).toEqual({ 'mount: placing': 1 });
  });

  // Already held before this fix: the prompts' common gate (LATER 220, `actionGateShut`) refuses the mount under a swap
  // ('gate: swap'), r0004's IsChangingWeapons test reaching the same outcome. A pin, not a red.
  it("swapping: a mount asked while the weapon changes is refused (IsChangingWeapons(actor, 1), r4 0x5ad660; held by LATER 220's gate)", () => {
    const r = setUp();
    press(r, Button.Swap, 1); r.step(1);
    expect(r.p.sim.walker.swapping(), 'the swap runs').toBe(true);
    r.room.takeDrops();
    r.mount(); r.step(1);
    expect(r.occupant()).toBeNull();
    expect(r.mountDrops()).toEqual({ 'mount: gate: swap': 1 });
  });
});
