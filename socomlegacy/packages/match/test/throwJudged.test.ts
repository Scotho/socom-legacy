import { afterEach, describe, expect, it, vi } from 'vitest';
import { actorToWorldDir, actorToWorldPoint, maxThrowDistance, maxThrowSpeed, THROW_AIM_CLAMP, throwAnim, throwVelocity, type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, THROW_REPEAT_S, THROW_SLACK_READING, throwLaunches, type Conn } from '../src/room';

/**
 * How a hand throw is judged (`Room.throwGrenade`): each seat has a small budget of judged throws, a throw is searched
 * once, and a speed no throw reaches is refused without a search. What is taken and what is refused stays as it was.
 */
type V3 = [number, number, number];
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
/** A wall across z -15, its front toward the thrower at the origin facing -z. */
const WALL: WorldPoly = { ...FLOOR, path: 'worldmodel/wall', ditype: 2, points: Float32Array.from([-60, 0, -15, 60, 0, -15, 60, 200, -15, -60, 200, -15]) };
function map(wall: boolean): SimMap {
  const polys = wall ? [FLOOR, WALL] : [FLOOR];
  const owners: CollisionOwner[] = polys.map((q, i) => ({ modelName: 'worldmodel', path: `${q.path}0`, first: i, count: 1 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, x: number): SpawnSlot => ({ side, index: 0, position: [x, 0, 0], onFloor: true, step: side === 0 ? 2 : 6, facing: [side === 0 ? 1 : -1, 0], loc: { map: 0, x: 0, z: 0 } });
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots: [slot(0, -400), slot(1, 400)], respawns: [], notes: [] };
}
class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}
function thrower(wall: boolean) {
  const room = new Room(map(wall), null, { now: () => 0, random: () => 0.5 });
  const seen = [1, 2].map((id) => { const c = new Client(); room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99', session: `tab${id}`.padEnd(22, '_') }, `10.0.0.${id}`); return c; });
  room.step();
  room.player(1)!.sim.walker.place(300, 20, 300);
  room.player(2)!.sim.walker.place(0, 20, 0);
  const drive = (ticks: number): void => {
    for (let i = 0; i < ticks; i++) {
      const p = room.player(2)!;
      room.binary(2, encodeCommands({ viewTick: room.tick, commands: [{ seq: p.sim.seq + 1, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }] }));
      room.step();
    }
  };
  drive(60);
  room.takeDrops();
  /** A level throw at full power from the clip's own hand, or one of `velocity` in the actor frame. */
  const toss = (velocity?: V3, seq = room.player(2)!.sim.seq): void => {
    const w = room.player(2)!.sim.walker.state, feet: V3 = [w.x, w.y, w.z];
    const hand = throwAnim(1, 0, 'stand', 0).offset as V3;
    const v = velocity ?? throwVelocity(1, 0, hand, maxThrowDistance('stand')).velocity as V3;
    room.text(2, { type: 'throw', seq, kind: 'M67', from: actorToWorldPoint(feet, w.yaw, hand), velocity: actorToWorldDir(w.yaw, v) });
  };
  /** The line held for `n` commands, then all of them at once, with the throws made at `throws` (by command) in their places. */
  const held = (n: number, throws: ReadonlyMap<number, V3 | undefined>): void => {
    const base = room.player(2)!.sim.seq;
    for (let i = 0; i < n; i++) room.step();
    for (let k = 1; k <= n; k++) {
      room.binary(2, encodeCommands({ viewTick: room.tick, commands: [{ seq: base + k, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }] }));
      if (throws.has(k)) toss(throws.get(k), base + k);
    }
    for (let i = 0; i < n && room.player(2)!.sim.seq < base + n; i++) room.step();
    expect(room.player(2)!.sim.seq).toBe(base + n);
  };
  const searches = vi.spyOn(room as unknown as { throwRelease: () => unknown }, 'throwRelease');
  return { room, drive, toss, held, searches, thrown: () => seen[0]!.events.filter((e) => e.type === 'grenade').length };
}
afterEach(() => { vi.restoreAllMocks(); });

describe('a seat has a small budget of judged hand throws', () => {
  it('forty refused throws at once: three are judged, the rest refused as too soon', () => {
    const t = thrower(true);
    for (let i = 0; i < 40; i++) t.toss();
    expect(t.searches).toHaveBeenCalledTimes(3);
    expect(t.room.takeDrops()).toEqual({ 'throw: unclear': 3, 'throw: rate': 37 });
    expect(t.thrown()).toBe(0);
  });

  it('the budget comes back at the pace an honest hand throws: one refused after another is judged each time', () => {
    const t = thrower(true), every = Math.ceil(THROW_REPEAT_S * TICK_HZ);
    for (let i = 0; i < 12; i++) { t.toss(); t.drive(every); }
    expect(t.room.takeDrops()).toEqual({ 'throw: unclear': 12 });
  });

  it('the line held and then let go: the throws keep the pace they were made at, and a good one after six refused goes', () => {
    const t = thrower(false), pace = 64, back: V3 = [0, 0, 200];     // the fastest page's pace, crouched
    t.held(7 * pace, new Map([...Array.from({ length: 6 }, (_, i): [number, V3] => [1 + i * pace, back]), [1 + 6 * pace, undefined]]));
    expect(t.room.takeDrops()).toEqual({ 'throw: launch': 6 });          // by the room's ticks the seventh would find 0.94 left
    expect(t.thrown()).toBe(1);
  });

  it('the budget comes back by the seat\'s own commands, not by the room\'s clock running on without them', () => {
    const t = thrower(true), every = Math.ceil(THROW_REPEAT_S * TICK_HZ);
    for (let i = 0; i < 3; i++) t.toss();
    expect(t.room.takeDrops()).toEqual({ 'throw: unclear': 3 });
    for (let i = 0; i < 4 * every; i++) t.room.step();
    t.toss();
    expect(t.room.takeDrops()).toEqual({ 'throw: rate': 1 });
    t.drive(every);
    t.toss();
    expect(t.room.takeDrops()).toEqual({ 'throw: unclear': 1 });
  });

  it('a refused throw takes nothing from the next: an honest retry right after it goes', () => {
    const t = thrower(false);
    t.toss([0, 0, 200]);                                         // backward: no throw of the game's
    expect(t.room.takeDrops()).toEqual({ 'throw: launch': 1 });
    t.toss();
    expect(t.room.takeDrops()).toBeNull();
    expect(t.thrown()).toBe(1);
  });
});

describe('the search itself', () => {
  const hand = throwAnim(1, 0, 'stand', 0).offset as V3;
  /** Every launch of the family within the slack, in the search's order: the search as it stood before this change. */
  const plain = (posture: 'stand' | 'crouch' | 'prone', v: V3): string[] => {
    const out: string[] = [], h: V3 = [hand[0], Math.max(0, hand[1]), hand[2]];
    const ranges = posture === 'stand' ? [maxThrowDistance('stand'), maxThrowDistance('crouch')] : [maxThrowDistance('crouch')];
    for (const [n, range] of ranges.entries()) {
      const slack = maxThrowSpeed(range, h[1]).speed * THROW_SLACK_READING;
      for (let i = 0; i <= 50; i++) for (let j = 0; j <= 55; j++) {
        const sin = Math.sin(THROW_AIM_CLAMP[0] + ((THROW_AIM_CLAMP[1] - THROW_AIM_CLAMP[0]) * j) / 55), l = throwVelocity(i / 50, sin, h, range).velocity;
        if (Math.hypot(l[0] - v[0], l[1] - v[1], l[2] - v[2]) <= slack) out.push(`${i / 50} ${sin} ${posture === 'stand' ? (n === 0 ? 'stand' : 'crouch') : posture}`);
      }
    }
    return out;
  };
  const found = (posture: 'stand' | 'crouch' | 'prone', v: V3): string[] => {
    const out: string[] = [];
    throwLaunches([0, 0, 0], 0, posture, hand, v, (power, sin, stance) => { out.push(`${power} ${sin} ${stance}`); return false; });
    return out;
  };

  it('finds the same launches in the same order, fast and slow, up to the fastest and past it', () => {
    const top = maxThrowSpeed(maxThrowDistance('stand'), hand[1]).speed;
    let hits = 0;
    for (const posture of ['stand', 'crouch', 'prone'] as const) {
      for (const speed of [0, 0.3, 0.6, 0.9, 1, 1.05, 1.0999, 1.1001, 1.3]) for (const up of [0, 25, 55, 66, 90]) {
        const a = (up * Math.PI) / 180, v: V3 = [0, Math.sin(a) * top * speed, -Math.cos(a) * top * speed];
        const want = plain(posture, v);
        hits += want.length;
        expect(found(posture, v), `${posture} ${speed} ${up}`).toEqual(want);
      }
    }
    expect(hits).toBeGreaterThan(1000);
  });

  it('a speed no throw reaches is refused without a search', () => {
    const sines = vi.spyOn(Math, 'sin');
    expect(found('stand', [0, 0, -5000])).toEqual([]);
    expect(sines.mock.calls.length).toBeLessThan(10);
  });

  it('a throw that matches is searched once: judging it costs what its release costs, no second search before it', () => {
    const t = thrower(true);
    const sines = vi.spyOn(Math, 'sin');
    t.toss();                                                     // full power: its first match lies late in the search
    const judged = sines.mock.calls.length;
    expect(t.room.takeDrops()).toEqual({ 'throw: unclear': 1 });
    const asked = [...t.searches.mock.calls[0]!];
    sines.mockClear();
    (t.searches as unknown as (...a: unknown[]) => unknown).apply(t.room, asked);
    expect(judged - sines.mock.calls.length).toBeLessThan(500);
  });

  it('a power and an aim are asked of the walls once in the same stances', () => {
    const t = thrower(true);
    const ties = vi.spyOn(t.room as unknown as { throwTied: (...a: unknown[]) => boolean }, 'throwTied');
    t.toss();
    expect(t.room.takeDrops()).toEqual({ 'throw: unclear': 1 });
    const asked = ties.mock.calls.map(([, , stances, power, aim]) => `${power as number} ${aim as number} ${[...stances as string[]].sort().join(' ')}`);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.filter((k, i) => asked.indexOf(k) !== i)).toEqual([]);
  });
});
