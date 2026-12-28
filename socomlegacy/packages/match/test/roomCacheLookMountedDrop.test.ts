import { beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { encodeCommands, loadKitSource, OPEN_LOOK_CONTEXT, PROTOCOL_VERSION, simKitsFromBytes, simMapFromBytes, TICK_HZ, type Command, type KitSource } from '../../viewer/src/sim';
import { clampAim } from '../../viewer/src/net/emplacement';
import { cacheLookStep } from '../../viewer/src/net/cacheLook';
import { quantiseCommand } from '../../viewer/src/net/codec';
import { aimPitchLimitsOf } from '../../viewer/src/net/lookGate';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * The strict reader's 5 on C112 (mail 10568, its fix-before-landing on room.ts's mounted branch; simulation track,
 * guarded: the room's authority): A MOUNTED BODY'S DROPPED COMMANDS STEP THE CACHE LOOK AS THE PAGE'S DO. The page's walk
 * runs on at a turret (`../../viewer/src/walk.ts` `WalkMode.frame`: the look held to the turret's stops by `turretAim`,
 * then `cacheLookStep` on every tick it runs), and the room's run steps it on every command it runs (`Room.run` ->
 * `onTurret` -> `MoverSim.prepare`). A stretch the room DROPS while the body is mounted (`dropStretch`'s mounted branch)
 * stepped none -- and the difference outlived the dismount, so a crouch at a wall just after could be decided apart.
 *
 * THE RIG: the real `Room` on Crossroads' fixture (`mp72_turret01`, PKM TURRET, pitch -45..35; as another test),
 * no clips (the mount's steer at once), fed command bytes. THE PAGE'S RULE is replayed beside it: the cache look stepped
 * once a command, through every command the page sent, at the turret-clamped pitch of the command as the wire carries it
 * -- the same function the page calls (`cacheLookStep`), on the room's own look context and stance limits. Not the live
 * `WalkMode` at a turret (no `TurretPage` here). An honest page: the room OBSERVES the stretch's ticks first (a silent
 * link), so its elapsed-time budget covers every command it drops. What it holds is the port's agreement with itself.
 */

const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP72 = fixture('RUN/MP72.ZDB'), READERC = fixture('RUN/READERC.ZAR'), ZWEAPON = fixture('RUN/ZWEAPON.ZAR');
const READY = MP72 !== null && READERC !== null && ZWEAPON !== null;
/** Turret 1's floor behind it (another test's BEHIND): within its 22 u. */
const BEHIND = [600.394, 50, 1608] as const;

class Client implements Conn {
  send(): void {}
  close(): void {}
}

describe.skipIf(!READY)(`a mounted body's dropped stretch and the cache look (C112, mail 10568)${READY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let kits: KitSource;
  beforeAll(async () => { kits = (await loadKitSource(new FsAssetSource(FIXTURES)))!; }, 120_000);

  const mountedSeat = () => {
    const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB', kits));
    let now = 0, seed = 7;
    const room = new Room(map, null, {
      now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 360,
    }, null, simKitsFromBytes(kits, MP72!));
    room.hello(1, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP72' }, '');
    room.step();
    const p = room.player(1)!;
    const w = p.sim.walker;
    let seq = 0;
    const sent: Command[] = [];
    const command = (c: Partial<Command>): Command => {
      seq = Math.max(seq, p.sim.seq) + 1;
      const cmd = { seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...c } as Command;
      sent.push(cmd);
      return cmd;
    };
    /** One room step: every command of `cmds` arrives first (frames of 16), then the clock moves a tick. */
    const toRoom = (cmds: readonly Command[]): void => {
      for (let i = 0; i < cmds.length; i += 16) room.binary(1, encodeCommands({ viewTick: room.tick, commands: cmds.slice(i, i + 16) }));
      now += 1000 / TICK_HZ;
      room.step();
    };
    w.place(BEHIND[0], BEHIND[1], BEHIND[2]);
    p.sim.allowSnap();                                             // staged: the test sets the facing, as the room would (OT.R38)
    for (let i = 0; i < 10; i++) toRoom([command({})]);
    room.text(1, { type: 'mount', seq: p.sim.seq, turret: 1 });
    for (let i = 0; i < 4; i++) toRoom([command({})]);
    const mounted = (): number | null => (p as unknown as { mounted: number | null }).mounted;
    expect(mounted(), 'the seat holds turret 1').toBe(1);
    const place = room.map.turrets!.find((t) => t.id === 1)!;
    /** The page's rule: the cache look stepped through every command sent up to `upTo`, from where the room's stood at `from`. */
    const pageLook = (start: number | null, from: number, upTo: number): number | null => {
      let look = start;
      const ctx = p.sim.lookContext?.(p.sim.weapon) ?? OPEN_LOOK_CONTEXT, limits = aimPitchLimitsOf(w);
      for (const c of sent) {
        if (c.seq <= from || c.seq > upTo) continue;
        const q = quantiseCommand(c);
        look = cacheLookStep(look, clampAim(place, q.yaw, q.pitch).pitch, 0, ctx, limits);
      }
      return look;
    };
    return { room, p, w, command, toRoom, mounted, pageLook, drops: (key: string): number => (room as unknown as { drops: Map<string, number> }).drops.get(key) ?? 0 };
  };

  it('an honest stall while MOUNTED (1300 ticks observed, 1200 commands in one step up to +30, then one a step back down): after every room step its cache look is the page\'s rule\'s after the same command, through the intake\'s cut and the backlog\'s drop', () => {
    const s = mountedSeat();
    const start = s.w.lookPitch, from = s.p.sim.seq;
    expect(start).not.toBeNull();
    for (let i = 0; i < 1300; i++) s.toRoom([]);                     // the link silent: the room observes the ticks
    const n = 1200, burst: Command[] = [];
    for (let i = 0; i < n; i++) burst.push(s.command({ pitch: Math.round((3000 * (i + 1)) / n) / 100 }));   // up to +30, inside the law's step
    s.toRoom(burst);
    const same = (when: string): void => {
      const at = s.p.sim.seq;
      expect(s.w.lookPitch, `${when}: after command ${at}`).toBeCloseTo(s.pageLook(start, from, at)!, 9);
    };
    same('the burst\'s step');
    // One a step, the look coming back down from +30 (inside the law's step): the backlog the room drops is of these.
    for (let k = 0; k < 320; k++) { s.toRoom([s.command({ pitch: Math.round(3000 - (3000 * (k + 1)) / 320) / 100 })]); same(`send ${k}`); }
    expect(s.mounted(), 'still mounted').toBe(1);
    expect(s.drops('command: cut'), 'the intake cut the burst').toBeGreaterThan(0);
    expect(s.drops('command: backlog'), 'and the backlog was dropped').toBeGreaterThan(0);
  });
});
