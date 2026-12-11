import { describe, expect, it } from 'vitest';
import { type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { RELOAD_STILL_SPEED } from '../../viewer/src/reloadClip';
import { victoryFromBytes } from '../../viewer/src/victoryData';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Room, type Conn } from '../src/room';

/**
 * LATER 1773 DANCE-STOP-ON-RELOAD (simulation track; reading, pending review): CZSealBody::Reload pops the body to its base
 * -- ClearToBase, which ends a victory dance -- only when the body is STILL and SETTLED: r0001 `FUN_005a82e0` D:L462925-462926
 * (the still test D:L462821-462823, the compare D:L462833-462834), r0004 `FUN_005ae000` (the still test D4:L503894-503896,
 * over x, y and z, at most 400.0 squared; the compare D4:L503906-503907; the pop through ClearToBase's twin `FUN_0058fad0`
 * D4:L503998-503999, before the clip push `FUN_0058e160` D4:L504001). SETTLED is the actor state `+0x174` equal to
 * PeekBaseState's answer (r0001 `FUN_0057dc20` D:L440538-440557, r0004 `FUN_00582e00` D4:L481062-481081): the `+0x2b`
 * posture of the topmost play that is not 3 (the peek's) -- which the dance's own push preserves (`FUN_0057dcc0` pushes it
 * at the current stance, research 303). So a still reload mid-dance ends the dance and a MOVING one plays over it: the room
 * stopped the dance on every accepted reload (room.ts's reload, before this). atlas-parity's read, ATLAS
 * v0435-reads/later1773-reload-pop-addendum.md (sha256 fa61bc7c...). On a synthetic floor with no game data (the room
 * tests' convention, `roomLeanReload.test.ts`); the dance seeded on the seat (its clip unread here). Unit-test evidence only.
 */

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

const TICK_MS = 1000 / TICK_HZ;

function flatMap(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

type Live = {
  ran: number; reloadUntil: [number, number];
  sim: { seq: number; walker: { state: { vx: number; vy: number; vz: number; yaw: number }; victoryMotion: unknown; stopVictoryMotion(): void } };
};
type Dances = { victoryPlaying: Map<number, { serial: number; clip: string; start: number; seconds: number }> };

function setup() {
  let now = 0;
  let seed = 1;
  const room = new Room(flatMap(), null, {
    now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0,
  });
  room.hello(1, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: 'p1', map: 'MP99' }, '192.0.2.1');
  let seq = 0;
  const step = (forward = 0): number => {
    // The look held where the body faces (no turn: a turn past 0.1 cuts the dance, `INTERRUPT_STICK`).
    const yaw = (room as unknown as { players: Map<number, Live> }).players.get(1)?.sim.walker.state.yaw ?? 0;
    const c: Command = { seq: ++seq, forward, right: 0, yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: [c] }));
    now += TICK_MS;
    room.step();
    return c.seq;
  };
  for (let t = 0; t < 10; t++) step();
  const p = (room as unknown as { players: Map<number, Live> }).players.get(1)!;
  const dances = (room as unknown as Dances).victoryPlaying;
  const reloadAt = (at: number): void => room.text(1, { type: 'reload', seq: at } as never);
  return { room, p, step, dances, reloadAt };
}

const MAP = fixture('RUN/MP2.ZDB'), READERC = fixture('RUN/READERC.ZAR');
const RODEO = MAP && READERC ? victoryFromBytes(MAP, READERC).variants.find((v) => v.name === 'victory_rodeo') : undefined;

describe.skipIf(!RODEO)(`LATER 1773: a reload ends the victory dance only when the body is still (CZSealBody::Reload's pop)${RODEO ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  /** The rodeo started on the seat's mover, the stick let go; `seconds` of it run; a reload on the next command. */
  const reloadInRodeo = (seconds: number) => {
    const s = setup();
    for (let i = 0; i < 20; i++) s.step(0);
    const w = s.p.sim.walker as unknown as { setVictoryMotion(c: unknown, m: unknown): void; victoryMotion: unknown };
    w.setVictoryMotion(RODEO!.clip, RODEO!.motion);
    expect(w.victoryMotion, 'the rodeo on the mover').not.toBeNull();
    s.dances.set(1, { serial: 1, clip: RODEO!.name, start: s.room.tick, seconds: 60 });
    for (let i = 0; i < Math.round(seconds * TICK_HZ); i++) s.step(0);
    const v = s.p.sim.walker.state, speed = Math.hypot(v.vx, v.vy, v.vz);
    const at = s.step(0);
    s.reloadAt(at);
    s.step(0);
    expect(s.p.reloadUntil[0], 'the reload accepted').toBeGreaterThan(at + 1);
    return { speed, dancing: s.dances.has(1) };
  };

  it('a still reload 0.2 s into the rodeo (its root under 20 u/s) pops to the base: the dance stops (the control)', () => {
    const r = reloadInRodeo(0.2);
    expect(r.speed, 'still: within the still test').toBeLessThanOrEqual(RELOAD_STILL_SPEED);
    expect(r.dancing, 'the still reload popped the dance').toBe(false);
  });

  it("a reload 0.8 s into the rodeo, its root carrying the body over 20 u/s, pops nothing: the dance plays on", () => {
    const r = reloadInRodeo(0.8);
    expect(r.speed, "moving: the rodeo's root over the still test").toBeGreaterThan(RELOAD_STILL_SPEED);
    // The RED: the room stopped the dance on every accepted reload, whatever the speed.
    expect(r.dancing, 'the moving reload left the dance on').toBe(true);
  });
});
