// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  AN_M8, CLAYMORE, DEFAULT_RIFLE, GAME_FRAME_DT, HELD_SIDEARM, M67, arsenalOf, type CollisionOwner, type EffectProgram, type GridParams,
  type Loadout, type SpawnSlot, type ThrowableRecord, type WorldPoly,
} from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ClientEvent, type MapMeta, type ServerEvent, type SimKits, type SimMap } from '../../viewer/src/sim';
import { decodeSnapshot, frameKind } from '../../viewer/src/net/codec';
import { Frame, SNAPSHOT_HZ } from '../../viewer/src/net/protocol';
import { GrenadeThrower } from '../../viewer/src/grenade';
import { replayKeptEvents } from '../../viewer/src/net/keptEvents';
import type { PlaySnapshot } from '../../viewer/src/walk';
import { Room, type Conn } from '../src/room';

/**
 * COST, named (line 10535's (1), the coordinator's (C) of 2026-12-16: nothing on the wire tonight). A page that adopts its
 * lobby's connection ages a kept charge by the ROOM'S STEP COUNT -- the ticks its snapshots carry (`room.ts`
 * `encodeSnapshot({ tick: this.tick, .. })`; the page's receipt stamp `NetClient.heardTick` and its adoption tick
 * `NetPage.keptAt` both read it), rounded to whole game frames (viewer `grenadeCore.ts` `launchRemote`'s placed branch) --
 * while the room runs the charge's `Timer1` on its CREDITED clock: each step credits a tick, or the wall time when the loop
 * fell behind (`stepRoom`: `serverClock = max(steps, wall)`), and `flyGrenades` turns that credit into game frames
 * (`flight.advance(creditStep / TICK_HZ)`). The server loop runs at most FIVE steps in the callback after a stall and drops
 * the rest (`server.ts` `loop`: `steps < 5`, then `next = now`), so after a stall the step count never catches the credited
 * clock: the stall's EXCESS -- its wall time in ticks less the five steps it counted -- is credited and not counted. The
 * page's count sits within (snapshot interval - 1) ticks of the true step count either way (its stamps are the snapshots',
 * every `TICK_HZ / SNAPSHOT_HZ`th tick), so its kept age is short by the excess within that; its fuse against the room's
 * within 1.5 game frames beside it (the page's rounding to whole frames, half a frame, and the room accumulator's carry, a
 * frame). The bounds are those general ones, asserted on a few stalls, not one sample's. What a player meets: a kept C4 whose room `detonate` notice is lost goes off by the page's own fallback late
 * by that much; the room's own word sets it off on time. Owed, not built: (A) the snapshot carries the credited clock
 * beside its tick; (B) the 'joinState' request at the adoption (LATER 2664). Research 174 s10.12.
 *
 * The room is the real `Room` stepped on a fake clock (the harness of `roomJoin.test.ts`, copied, not imported); the
 * page's half is the real `GrenadeThrower.launchRemote` inside a kept replay (`replayKeptEvents`), handed the age the
 * page would compute from the room's own snapshot frames. The C4 record is the test's stand-in with the disc's timers
 * (research 94's table: `Timer1` 6 s, `Timer2` 0.1 s).
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
const BARRIER = 'worldmodel/access1/good_parts/di_good';

function world(): SimMap {
  const wall: WorldPoly = { ...FLOOR, path: BARRIER, ditype: 2, points: Float32Array.from([-40, 0, 330, 40, 0, 330, 40, 60, 330, -40, 60, 330]) };
  const polys = [FLOOR, wall];
  const owners: CollisionOwner[] = polys.map((q, i) => (q.path === BARRIER
    ? { modelName: 'worldmodel', path: BARRIER, first: i, count: 1, flags: 0x1001 }
    : { modelName: 'worldmodel', path: `${q.path}0`, first: i, count: 1 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  const respawns = [0, 1].flatMap((i) => [slot(0, i, -600, -500 + i * 500), slot(1, i, 600, -500 + i * 500)]);
  const paths = ['worldmodel/access1', 'worldmodel/access1/good_parts', BARRIER];
  const instances = paths.map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  const access: EffectProgram = {
    name: 'access1', root: 1, flags: 0x2b, nodes: ['NA', 'access1', 'di_good'],
    sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'executeAction', anim: 'set_access1' }] }],
  };
  const meta: MapMeta = {
    stem: 'MP99', instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])), diagnostics: [], actions: [],
    initial: [{ path: BARRIER, deactivate: false, saveActive: true, saveTransform: false, saveParent: false }],
    scene: {
      programs: [],
      destructibles: [{
        id: 0, key: 'access1#0@worldmodel/access1', anim: 'access1', instance: 0, root: 'worldmodel/access1', targetPath: BARRIER,
        health: 1, armor: 0, shield: 17, program: access, nodes: [null, 'worldmodel/access1', BARRIER],
      }],
    },
  };
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns, notes: [], meta };
}

const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
/** The test's C4 stand-in with the disc's timers (research 94's table: Timer1 6, Timer2 0.1; `roomJoin.test.ts`'s shape). */
const C4 = { ...CLAYMORE, name: 'C4', id: 151, fuse: 6, removal: 0.1, explosionDamage: 18, explosionRadius: 50, ignoreExplosionDI: true } satisfies ThrowableRecord;
const item = (name: string, id: number): unknown[] => ['InternalName', [name], 'ID', [String(id)], 'Ammo_Capacity', ['1'], 'NumMags', ['1'], 'AMMO_TYPES', [[]]];
const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [
  item('C4', 151), item('Claymore', 153), item('M67', 121), item('AN-M8', 122), item('Detonator', 193),
] as never]);
const TERRORIST = kit(62, 15, 121, 122, 153), SEAL = kit(62, 15, 121, 153, 151);
function kits(): SimKits {
  return {
    table: {
      arsenal, records: new Map([DEFAULT_RIFLE, HELD_SIDEARM].map((x) => [x.id, x])), rounds: new Map(),
      throwables: new Map([M67, AN_M8, CLAYMORE, C4].map((x) => [x.id, { record: x, piercing: x.id === 121 ? 4 : 0 }])),
    },
    map: {
      valves: new Map(), selectable: { seal: [], terrorist: [] },
      kits: { seal: [{ type: 'S', character: 's', loadout: SEAL }], terrorist: [{ type: 'T', character: 't', loadout: TERRORIST }] },
    },
  };
}

/** A page's connection: its events, and the tick of every snapshot frame the room sent it, in order. */
class Client implements Conn {
  events: ServerEvent[] = [];
  /** The page's receipt stamps: for each event, the newest snapshot's tick before it (`NetClient.heardTick`). */
  heard: number[] = [];
  snapTick: number | null = null;
  send(frame: Uint8Array | string): void {
    if (typeof frame === 'string') { this.events.push(JSON.parse(frame) as ServerEvent); this.heard.push(this.snapTick ?? -1); return; }
    if (frameKind(frame) === Frame.Snapshot) this.snapTick = decodeSnapshot(frame).tick;
  }
  close(): void { /* nothing */ }
}

interface FlyingView { pid: number; kind: string; g: { state: string; age: number; fuse: number } }

function setup() {
  let now = 0, seed = 1;
  const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const room = new Room(world(), null, { now: () => now, random, launchCountdownS: 0 }, null, kits());
  const join = (id: number): Client => {
    const c = new Client();
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99' }, `10.0.0.${id}`, {});
    return c;
  };
  const step = (n = 1): void => { for (let i = 0; i < n; i++) { now += 1000 / TICK_HZ; room.step(); } };
  /** The server loop's stall: `ms` of wall time pass, then the FIVE steps its next callback runs at once (`server.ts` `loop`). */
  const stall = (ms: number): void => { now += ms; for (let i = 0; i < STALL_STEPS; i++) room.step(); };
  const flying = (): FlyingView[] => (room as unknown as { flying: FlyingView[] }).flying;
  const credited = (): number => (room as unknown as { serverClock: number }).serverClock;
  return { room, join, step, stall, flying, credited };
}

const snap = (): PlaySnapshot => ({ feet: [2000, 50, 2000], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as PlaySnapshot);

/** The page's kept copy of the charge: the real core, launched inside a kept replay at `ageTicks` (`NetPage`'s `keptAged`). */
function pageFuse(ageTicks: number): number {
  const g = new GrenadeThrower({ grid: () => world().grid, snapshot: snap, view: () => 'third', actors: () => [], online: () => true });
  g.setRecords([M67, AN_M8, C4]);
  replayKeptEvents([{ type: 'grenade' }], () => { g.launchRemote('C4', [0, 12, 330], [0, 0, 1], 2, { pid: 0 }, ageTicks); });
  return g.stats().live[0]!.fuse;
}

/** The steps the server loop runs in the callback after a stall (`server.ts` `loop`: `while (next <= now && steps < 5)`). */
const STALL_STEPS = 5;

describe('COST, named: a kept charge is aged by the room\'s step count, the room runs its fuse on its credited clock', () => {
  for (const stallMs of [0, 2000, 2510, 3500]) {
    it(`a C4 placed, then ${stallMs ? `a ${stallMs} ms stall of the room's loop` : 'no stall (the control)'} before the adoption: the page's kept fuse is long by the stall's excess, within a snapshot interval's stamps and 1.5 game frames`, () => {
      const s = setup();
      const t = s.join(1), seal = s.join(2);
      s.step(30);
      s.room.player(2)!.sim.walker.place(0, 20, 316);
      s.step(30);
      s.room.text(2, { type: 'throw', seq: s.room.player(2)!.sim.seq, kind: 'C4', from: [0, 0.1, 318], velocity: [0, 0, 1], target: 0, surface: { path: BARRIER, point: [0, 12, 330] } } as ClientEvent);
      const at = t.events.findIndex((e) => e.type === 'grenade' && (e as { kind?: string }).kind === 'C4');
      expect(at).toBeGreaterThanOrEqual(0);
      void seal;
      const heard = t.heard[at]!, creditedAtPlace = s.credited();
      s.step(60);
      if (stallMs) s.stall(stallMs);
      s.step(30);
      const keptAt = t.snapTick!;                                 // the adoption's tick: the newest snapshot's
      const roomC4 = s.flying().find((f) => f.kind === 'C4')!;
      expect(roomC4.g.state).toBe('rest');
      // The room's numbers: its credited clock ran ahead of its true step count by the stall's excess (its wall time in ticks
      // less the five steps it counted), and the page's count -- the snapshots' stamps -- sits within (every - 1) ticks of it.
      const steps = keptAt - heard, credit = s.credited() - creditedAtPlace, every = Math.round(TICK_HZ / SNAPSHOT_HZ);
      const excess = stallMs ? (stallMs / 1000) * TICK_HZ - STALL_STEPS : 0;
      expect(Math.abs(credit - steps - excess)).toBeLessThanOrEqual(every - 1 + 1e-6);
      // The page's kept fuse from the count it hears; the room's from its credited clock: the page's is long by what its
      // count missed, within 1.5 game frames (its rounding to whole frames, the room accumulator's carry).
      const page = pageFuse(steps), short = (credit - steps) / TICK_HZ;
      expect(Math.abs(page - roomC4.g.fuse - short)).toBeLessThanOrEqual(1.5 * GAME_FRAME_DT + 1e-9);
      // So: long by the stall's excess, within (every - 1) ticks and 1.5 game frames.
      expect(Math.abs(page - roomC4.g.fuse - excess / TICK_HZ)).toBeLessThanOrEqual((every - 1) / TICK_HZ + 1.5 * GAME_FRAME_DT + 1e-9);
    });
  }
});
