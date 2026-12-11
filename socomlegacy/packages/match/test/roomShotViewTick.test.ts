import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CollisionOwner, GridParams, SpawnSlot, WeaponRecord, WorldPoly } from '@s2u/scene';
import {
  Button, cameraLook, centreClaim, encodeCommands, EYE_HEIGHT, faceToward, groundGrid, MoverSim, packGround, PROTOCOL_VERSION,
  quantiseCommand, probeLiftOf, ringFor, ShotCone, TICK_HZ, Walker, wrapYaw,
  type ClientEvent, type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { perturb } from '../../viewer/src/accuracy';
import { pelletsOf } from '../../viewer/src/firearms';
import { NetClient, type NetWalk, type WebSocketLike } from '../../viewer/src/net/client';
import { aheadOf, headPoint } from '../../viewer/src/net/shotCone';

type V3 = [number, number, number];
const unit = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
import { Room, type Conn } from '../src/room';

/**
 * LATER 1709 SPECTATE-POV-FIDELITY (product track: our own wire, not the original's; the owner's approval of the two
 * fields, 2026-11-28, relayed by the controller): the room's `shot` event carries `viewTick`, the room tick it rewound
 * the round's bodies to and judged them at (`fireAt`'s `at`, the tick `rewoundBodies` is handed), and `cone`, the
 * shooter's cone size as the room holds it when the shot is built -- after the round's bloom and the re-run of the
 * commands since, so at the seat's newest command (`ShotCone.state().size`, the reticle's pixels, the unit the watcher's
 * `PovLens.reticle().size` uses) as one byte, absent when the round was scoped. Nothing the room judges reads them: the
 * rewind is read once as before, the shooter's own `impact` carries neither. Unit-test evidence only: the real `Room` on
 * a flat floor, the page's `NetClient` on an in-memory socket (`rewindBound.test.ts`'s rig, copied); no browser, no box.
 */

/** A flat floor, two spawn slots 100 units apart along z (`rewindBound.test.ts`'s map, copied). */
function map(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: floor.modelName, path: `${floor.path}0`, first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1, x: number, z: number): SpawnSlot => ({ side, index: 0, position: [x, 0, z], onFloor: true, step: 2, facing: [1, 0], loc: { map: 0, x: 0, z: 0 } });
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots: [slot(0, -300, 0), slot(1, -300, 100)], respawns: [], notes: [] };
}

/** `WalkMode` as the net client drives it (`rewindBound.test.ts`'s `PageWalk`, copied). */
class PageWalk implements NetWalk {
  sim: MoverSim | null = null;
  tap: ((cmd: Omit<Command, 'seq'>, feet: [number, number, number], facing?: readonly [number, number]) => void) | null = null;
  locked = true;
  private taps = 0;
  constructor(readonly grid: ReturnType<typeof groundGrid>) {}
  setNetTap(tap: typeof this.tap): void { this.tap = tap; this.taps = 0; }
  setLocked(on: boolean): void { this.locked = on; }
  respawn(at: readonly [number, number, number], yaw: number, replay: readonly Command[] = []): boolean {
    this.sim = new MoverSim(new Walker(this.grid), null);
    this.sim.walker.place(at[0], at[1] + probeLiftOf('stand'), at[2]);
    this.sim.walker.state.yaw = yaw;
    for (const c of replay) this.sim.apply(c);
    return true;
  }
  nudge(dx: number, dy: number, dz: number): void { const s = this.sim!.walker.state; s.x += dx; s.y += dy; s.z += dz; }
  nudgeFacing(dyaw: number, dpitch: number): void { const s = this.sim!.walker.state; s.yaw = wrapYaw(s.yaw + dyaw); s.pitch += dpitch; }
  play(input: Omit<Command, 'seq'>): void {
    const seq = ++this.taps;
    if (!this.sim || this.locked) { this.tap?.({ ...input, forward: 0, right: 0, buttons: input.buttons & Button.Action }, [0, 0, 0]); return; }
    const cmd = quantiseCommand({ ...input, seq });
    this.sim.apply(cmd);
    const s = this.sim.walker.state;
    this.tap?.(cmd, [s.x, s.y, s.z], [s.yaw, s.pitch]);
  }
}

/** A socket pair on no delay (`rewindBound.test.ts`'s `pair`), every text event the room sends seat `id` kept in `told`. */
function pair(room: Room, id: number, told: ServerEvent[]): (url: string) => WebSocketLike {
  return () => {
    const page: WebSocketLike = {
      binaryType: 'arraybuffer', readyState: 0, onopen: null, onclose: null, onmessage: null, onerror: null,
      send(data) {
        if (typeof data === 'string') {
          const ev = JSON.parse(data);
          if (ev.type === 'hello') room.hello(id, conn, ev);
          else room.text(id, ev);
        } else room.binary(id, data);
      },
      close() { room.leave(id); },
    };
    const conn = {
      send: (frame: Uint8Array | string) => {
        if (typeof frame === 'string') told.push(JSON.parse(frame) as ServerEvent);
        page.onmessage?.({ data: typeof frame === 'string' ? frame : frame.slice().buffer });
      },
      close: () => page.onclose?.({ code: 1000, reason: '' }),
    };
    setTimeout(() => { page.readyState = 1; page.onopen?.({}); }, 0);
    return page;
  };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

type Shot = Extract<ServerEvent, { type: 'shot' }>;
type Impact = Extract<ServerEvent, { type: 'impact' }>;

/**
 * One round from seat 1 at seat 2's chest where seat 1's page draws it, named at a `viewTick` `backTicks` behind the
 * room's tick (`rewindBound.test.ts`'s `forged`), seat 1's round trip fed at `rttMs`; `scoped`: seat 1 holds the
 * scope (Aim + Scope) through. Returns the rewind the room read (its `at` and tick), the shooter's cone size the room
 * held when it read it (after the round's bloom and its re-run), the `shot` seat 2 was sent and the `impact` seat 1 was sent.
 */
function round(o: { rttMs?: number; backTicks: number; scoped?: boolean }) {
  vi.useRealTimers();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'], now: 1_000_000 });
  let seed = 11;
  const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const m = map();
  const room = new Room(m, null, { now: () => Date.now(), random });
  const reads: { at: number; tick: number; size: number }[] = [];
  const held = room as unknown as { rewoundBodies: (...a: unknown[]) => unknown };
  const rewound = held.rewoundBodies.bind(room);
  held.rewoundBodies = (...a: unknown[]) => {
    reads.push({ at: a[4] as number, tick: room.tick, size: room.player(1)!.cone.state().size });
    return rewound(...a);
  };
  const toA: ServerEvent[] = [], toB: ServerEvent[] = [];
  const a = new PageWalk(m.grid), b = new PageWalk(m.grid);
  const ca = new NetClient({ url: 'mem', map: 'MP99', name: 'Shooter', socket: pair(room, 1, toA) }, a);
  const cb = new NetClient({ url: 'mem', map: 'MP99', name: 'Target', socket: pair(room, 2, toB) }, b);
  const buttons = o.scoped ? Button.Aim | Button.Scope : 0;
  const idle = { forward: 0, right: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
  let look = { yaw: 0, pitch: 0 }, fed = false;
  const step = (): void => { room.step(); vi.advanceTimersByTime(1000 / 60); };
  for (let t = 0; t < 150; t++) {
    if (!fed && o.rttMs !== undefined && room.player(1)) { room.noteRoundTrip(1, o.rttMs); fed = true; }
    b.play({ ...idle, yaw: 0 });
    const seen = a.sim && room.player(1)?.alive ? ca.bodies().find((x) => x.id === 2) : undefined;
    if (seen) { const sa = a.sim!.walker.state; look = faceToward({ feet: [sa.x, sa.y, sa.z], posture: a.sim!.walker.posture }, [seen.feet[0], seen.feet[1] + 12, seen.feet[2]]); }
    a.play({ ...idle, yaw: look.yaw, pitch: look.pitch, buttons: t > 60 ? buttons : 0 });
    step();
  }
  const drawn = ca.bodies().find((x) => x.id === 2)!;
  const sa = a.sim!.walker.state;
  look = faceToward({ feet: [sa.x, sa.y, sa.z], posture: a.sim!.walker.posture }, [drawn.feet[0], drawn.feet[1] + 12, drawn.feet[2]]);
  b.play({ ...idle, yaw: 0 });
  a.play({ ...idle, yaw: look.yaw, pitch: look.pitch, buttons });
  const body = { feet: [sa.x, sa.y, sa.z], yaw: sa.yaw, pitch: sa.pitch, posture: a.sim!.walker.posture };
  const { eye } = cameraLook(body);
  const aim = [drawn.feet[0], drawn.feet[1] + 12, drawn.feet[2]];
  const t = Math.hypot(aim[0]! - eye[0], aim[1]! - eye[1], aim[2]! - eye[2]);
  const from: V3 = [sa.x, sa.y + 15.4, sa.z];
  // Scoped, the eye is the head (`AimFrame.lens`): the claim down the head's look of the command the room ran.
  // (The room's newest frame: the command just played is not run until the next step.)
  const f = o.scoped ? room.player(1)!.cone.latest() : undefined;
  const head = f ? room.player(1)!.cone.eyeLocus(f.seq, headPoint(f))?.locus ?? null : null, ahead = f ? aheadOf(f.yaw, f.pitch) : null;
  const claim = head && ahead
    ? { eye: head, aim: ahead, from, dir: unit([head[0] + ahead[0] * t - from[0], head[1] + ahead[1] * t - from[1], head[2] + ahead[2] * t - from[2]]) }
    : centreClaim(body, from, t);
  ca.send({ type: 'fire', seq: f ? f.seq : ca.lastSeq(), ...claim, weapon: 0, viewTick: room.tick - o.backTicks } as never);
  for (let t = 0; t < 6 && !reads.length; t++) { b.play({ ...idle, yaw: 0 }); a.play({ ...idle, yaw: look.yaw, pitch: look.pitch, buttons }); step(); }
  ca.close(); cb.close();
  const shots = toB.filter((e): e is Shot => e.type === 'shot' && e.id === 1);
  const impacts = toA.filter((e): e is Impact => e.type === 'impact');
  return { reads, shots, impacts };
}

describe('LATER 1709 (a): the `shot` event names the tick its round was judged at and the shooter\'s cone', () => {
  it('a round inside the seat\'s cap: `viewTick` is the tick the bodies were rewound to; `cone` the cone size after the bloom, one byte', () => {
    const { reads, shots } = round({ rttMs: 300, backTicks: 9 });
    expect(reads.length, 'the round was walked (its first read the scored walk, `rewindBound.test.ts`)').toBeGreaterThan(0);
    expect(shots).toHaveLength(1);
    const shot = shots[0]!;
    expect(shot.body, 'the round struck the target').toBe(2);
    expect(shot.viewTick).toBe(reads[0]!.at);
    expect(reads[0]!.tick - reads[0]!.at, 'rewound behind the room (the round is decided a step after it is named)').toBe(10);
    expect(shot.cone).toBe(Math.max(0, Math.min(255, Math.round(reads[0]!.size))));
    expect(Number.isInteger(shot.cone)).toBe(true);
    expect(shot.cone!).toBeGreaterThan(0);
  });

  it('a viewTick past the seat\'s cap: `viewTick` is the clamped tick the room judged at, not the page\'s', () => {
    const { reads, shots } = round({ rttMs: 20, backTicks: 40 });
    expect(reads.length).toBeGreaterThan(0);
    expect(reads[0]!.tick - reads[0]!.at).toBe(12);                // rewindCapTicks(20)
    expect(shots[0]!.viewTick).toBe(reads[0]!.at);
  });

  it('the shooter\'s own `impact` is unchanged: neither field', () => {
    const { impacts, shots } = round({ rttMs: 300, backTicks: 9 });
    expect(shots[0]!.body).toBe(2);
    expect(impacts).toHaveLength(1);
    expect(impacts[0]!).not.toHaveProperty('viewTick');
    expect(impacts[0]!).not.toHaveProperty('cone');
  });

  it('a scoped round carries `viewTick` and no `cone` (scoped the reticle has no size: `PovLens.reticle().size` null)', () => {
    const { reads, shots } = round({ rttMs: 300, backTicks: 9, scoped: true });
    expect(reads.length, 'the scoped round was walked').toBeGreaterThan(0);
    expect(shots).toHaveLength(1);
    expect(shots[0]!.viewTick).toBe(reads[0]!.at);
    expect(shots[0]!).not.toHaveProperty('cone');
  });
});

// ---- the review's F5: a shotgun's volley, one `shot` a pellet (`roomConeRefusedBloom.test.ts`'s `seat` and `pull`, copied) ----

const PIN = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../scene/test/golden/weapon-records.json'), 'utf8')) as { records: Record<string, WeaponRecord> };
const SPAS = Object.values(PIN.records).find((w) => w.name === 'Spas 12')!, DE = PIN.records['7']!;
type Fire = Extract<ClientEvent, { type: 'fire' }>;

/** `roomConeRefusedBloom.test.ts`'s floor: sixteen slots, the sides 800 apart. */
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
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  const respawns = [0, 1, 2].flatMap((i) => [slot(0, i, -600, -500 + i * 500), slot(1, i, 600, -500 + i * 500)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns, notes: [] };
}

/**
 * One pull of the Spas 12 from seat 1, every pellet at the cone's centre, pellet k named at a `viewTick` k ticks further
 * back. Returns, in the order the room did them, each rewind read (its `at`, the cone's size then) and each `shot` seat 2
 * was sent: each ray's first read is its scored walk (`fireAt`'s `rewoundBodies`), and its `shot` follows it.
 */
function volley() {
  let now = 0, s = 1;
  const room = new Room(flatMap(), null, { now: () => now, random: () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, launchCountdownS: 0 }, null, null);
  const log: ({ read: number; size: number } | { shot: Shot })[] = [];
  const sink: Conn = { send: () => undefined, close: () => undefined };
  const target: Conn = {
    send: (frame) => { if (typeof frame === 'string') { const e = JSON.parse(frame) as ServerEvent; if (e.type === 'shot' && e.id === 1) log.push({ shot: e }); } },
    close: () => undefined,
  };
  room.hello(1, sink, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP99' }, '192.0.2.1');
  room.hello(2, target, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP99' }, '192.0.2.2');
  room.step();
  const p = room.player(1)!, q = room.player(2)!;
  const P = p as unknown as { records: [WeaponRecord, WeaponRecord]; cone: ShotCone; mags: unknown[] };
  P.records = [SPAS, DE]; P.cone = new ShotCone(SPAS); P.mags = [ringFor(SPAS), ringFor(DE)];
  p.sim.walker.place(0, 20, 0); q.sim.walker.place(100, 20, 0);
  const held = room as unknown as { rewoundBodies: (...a: unknown[]) => unknown };
  const rewound = held.rewoundBodies.bind(room);
  held.rewoundBodies = (...a: unknown[]) => { log.push({ read: a[4] as number, size: p.cone.state().size }); return rewound(...a); };
  const n = pelletsOf(SPAS);
  let look = { yaw: 0, pitch: 0 }, seq = p.sim.seq, base: { eye: V3; look: V3; from: V3 } | null = null;
  const hist: Command[] = [];
  const warm = 120;
  for (let t = 0; t < warm + 10; t++) {
    if (t === 2) { const st = p.sim.walker.state; look = faceToward({ feet: [st.x, st.y, st.z], posture: p.sim.walker.posture }, [100, 12, 300]); p.sim.allowSnap(); }
    if (t === warm - 4) {
      const f = p.cone.frame(p.sim.seq)!; const c = cameraLook(f);
      base = { eye: c.eye as V3, look: c.look as V3, from: [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]] };
    }
    const cmd: Command = { seq: ++seq, forward: 0, right: 0, ...look, turn: 0, buttons: t >= warm ? Button.Trigger : 0, stance: 0, weapon: 0 };
    hist.push(cmd);
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: hist.slice(-3) }));
    if (t === warm) {
      for (let k = 0; k < n; k++) {
        const aim = unit(perturb(base!.look, { offsetX: 0, offsetY: 0, radius: 0 }) as V3);
        const point: V3 = [base!.eye[0] + aim[0] * 200, base!.eye[1] + aim[1] * 200, base!.eye[2] + aim[2] * 200];
        const from = base!.from;
        const ray: Fire = { type: 'fire', seq, from, dir: unit([point[0] - from[0], point[1] - from[1], point[2] - from[2]]), eye: base!.eye, aim, weapon: 0, viewTick: room.tick - k };
        room.text(1, ray);
      }
    }
    now += 1000 / TICK_HZ; room.step();
  }
  return { log, pellets: n };
}

describe('LATER 1709 (the review\'s F5): a Spas 12 volley -- each pellet\'s `shot` names its own judged tick and the cone after it', () => {
  it('one `shot` a pellet; each `viewTick` the `at` its own walk was rewound to; each `cone` the size the room held then', () => {
    const { log, pellets } = volley();
    expect(pellets, 'the Spas 12 fires more than one pellet a pull').toBeGreaterThan(1);
    const rays: { at: number; size: number; shot: Shot }[] = [];
    let first: { read: number; size: number } | null = null;
    for (const e of log) {
      if ('read' in e) { first ??= e; continue; }
      expect(first, 'a shot follows its own walk').not.toBeNull();
      rays.push({ at: first!.read, size: first!.size, shot: e.shot });
      first = null;
    }
    expect(rays, 'every pellet taken and sent').toHaveLength(pellets);
    for (const [k, r] of rays.entries()) {
      expect(r.shot.viewTick, `pellet ${k}`).toBe(r.at);
      expect(r.shot.cone, `pellet ${k}`).toBe(Math.max(0, Math.min(255, Math.round(r.size))));
    }
    expect(rays.at(-1)!.shot.cone!, 'the room blooms once a pellet: the last pellet\'s cone is the pull\'s widest').toBeGreaterThanOrEqual(rays[0]!.shot.cone!);
  });
});
