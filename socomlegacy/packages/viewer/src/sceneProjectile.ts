import { GAME_FRAME_DT, GameFrameAccumulator, stepGrenade, type Grenade, type ThrowableRecord } from '@s2u/scene';
import { TICK_HZ, type ScenePresentationWire, type SceneProjectileWire } from './net/protocol';

/**
 * SCENE_WIRE_BOUNDS_ADAPTATION (a network adaptation, no original): what a page takes of a host's -- or a recording's --
 * protocol-24 messages before it does any work on them. JSON's `1e999` reads as Infinity, and a rebuild or a catch-up steps
 * once a room tick, so an unbounded age or tick is a loop with no end. Each bound stands far past what the disc's strikes
 * reach (MP73's: 12 rockets, each removed at 20.1 s; the longest aircraft tree under 40 s): `trees` aircraft trees at once
 * (the newest kept) of at most `treeAge` seconds -- an older one is no aircraft in flight and is left out; `valves` valves a
 * store; `rounds` flying rounds; `gap` seconds a round is flown forward -- past it the round is gone.
 */
export const SCENE_WIRE_BOUNDS_ADAPTATION = { trees: 16, treeAge: 300, valves: 1024, rounds: 64, gap: 60 } as const;

const finite = (...v: unknown[]): boolean => v.every((x) => typeof x === 'number' && Number.isFinite(x));
const vector = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && finite(...(v as unknown[]));

/** A journal as told, cut to SCENE_WIRE_BOUNDS_ADAPTATION: a malformed or out-of-bounds entry left out, never a throw. A copy. */
export function boundedPresentation(state: ScenePresentationWire): ScenePresentationWire {
  const B = SCENE_WIRE_BOUNDS_ADAPTATION;
  const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v as unknown[] : []);
  const valves = (v: unknown): [string, number][] => list(v).slice(0, B.valves).flatMap((e): [string, number][] =>
    (Array.isArray(e) && typeof e[0] === 'string' && finite(e[1]) ? [[e[0], e[1] as number]] : []));
  return {
    valves: valves(state?.valves),
    actions: list(state?.actions).slice(-B.trees).flatMap((e) => {
      const a = e as ScenePresentationWire['actions'][number] | null;
      if (!a || !Number.isInteger(a.id) || !Number.isInteger(a.action) || !finite(a.age) || a.age < 0 || a.age > B.treeAge) return [];
      return [{ id: a.id, action: a.action, age: a.age, valves: valves(a.valves) }];
    }),
  };
}

/** Whether a phase is one: every number a finite number, every vector three, its state one of the four (SCENE_WIRE_BOUNDS_ADAPTATION). */
export function soundScenePhase(p: SceneProjectileWire): boolean {
  return !!p && Number.isInteger(p.pid) && Number.isInteger(p.frame) && p.frame >= 0 && finite(p.tick, p.carry, p.age, p.fuse, p.removal, p.bounces)
    && vector(p.pos) && vector(p.vel) && vector(p.launch) && vector(p.tumble) && ['flight', 'rest', 'detonated', 'removed'].includes(p.state);
}

/**
 * Sandstorm piece 4 (lane MAPS; research 174 section 11.6; `SCENE_FLIGHT_WIRE_ADAPTATION`, `./net/protocol`): a flying
 * scene round's phase as the room tells it and as a page or a replay's fold keeps it -- the shared projectile kernel's
 * whole state, the round named by its weapon's arsenal name (`kind`, the room's `sceneWeapon`) and its ammunition
 * (`ammo`), not by its record: a page holds the same records (`KitTable.rounds`, by name), and the record is the kernel's
 * constants, not its state. `tick` and `carry`: the room tick whose flight work the state is the end of, and the part of
 * a game frame carried toward the next (`GameFrameAccumulator.remainder`). A deep copy: a page, a join or a replay never
 * shares the room's mutable vectors.
 */
export function sceneProjectileWire(pid: number, frame: number, g: Grenade, kind: string, ammo: string, tick: number, carry: number): SceneProjectileWire {
  return {
    pid, frame, tick, carry, kind, ammo, state: g.state,
    pos: [g.pos[0], g.pos[1], g.pos[2]], vel: [g.vel[0], g.vel[1], g.vel[2]], launch: [g.launch[0], g.launch[1], g.launch[2]],
    age: g.age, fuse: g.fuse, removal: g.removal, firstBounce: g.firstBounce, bounces: g.bounces, dud: g.dud,
    tumble: [g.tumble[0], g.tumble[1], g.tumble[2]],
  };
}

/** The kernel's state again from a phase, on `record` (the page's own of `kind`). Silent: it explodes nothing. */
export function sceneGrenadeOf(p: SceneProjectileWire, record: ThrowableRecord): Grenade {
  return {
    pos: [p.pos[0], p.pos[1], p.pos[2]], vel: [p.vel[0], p.vel[1], p.vel[2]], state: p.state, fuse: p.fuse, removal: p.removal,
    firstBounce: p.firstBounce, bounces: p.bounces, age: p.age, record, launch: [p.launch[0], p.launch[1], p.launch[2]],
    dud: p.dud, tumble: [p.tumble[0], p.tumble[1], p.tumble[2]],
  };
}

/**
 * A phase brought from its own tick to room tick `tick` -- the join's or the seek's -- by the shared kernel on the room's
 * clock (each room tick 1 / `TICK_HZ` into a `GameFrameAccumulator` started at the phase's carry; each whole game frame
 * one `stepGrenade` of `GAME_FRAME_DT`), with NO collision: every contact the room's flight met is itself a phase (the
 * room tells one after each step with a contact, and a 'detonated' one at the blast), so between the latest phase and
 * the target there is none to find again -- and a later scene hull (a wall the round's own blast felled) is not asked.
 * Returns the grenade, its frame count and the carry left; a round whose timers end on the way comes back 'removed' or
 * 'detonated' (the caller lays none). A target before the phase's tick leaves it as it is; one past the bound's `gap` (or
 * no number) is 'removed' unstepped (SCENE_WIRE_BOUNDS_ADAPTATION).
 */
export function advanceSceneProjectile(p: SceneProjectileWire, record: ThrowableRecord, tick: number): { g: Grenade; frame: number; carry: number } {
  const g = sceneGrenadeOf(p, record), clock = new GameFrameAccumulator();
  if (!(tick - p.tick <= SCENE_WIRE_BOUNDS_ADAPTATION.gap * TICK_HZ)) { g.state = 'removed'; return { g, frame: p.frame, carry: 0 }; }
  clock.advance(p.carry);
  let frame = p.frame;
  // Read through a function: `stepGrenade` changes the state, which a narrowed `g.state` would not see.
  const live = (): boolean => g.state !== 'removed' && g.state !== 'detonated';
  for (let t = p.tick; t < tick && live(); t++) {
    const frames = clock.advance(1 / TICK_HZ);
    for (let n = 0; n < frames && live(); n++) { stepGrenade(g, GAME_FRAME_DT, () => []); frame++; }
  }
  return { g, frame, carry: clock.remainder };
}

/**
 * Whether phase `p` is newer than `old` of the same pid: a later frame, or the same frame with a later state (a contact's
 * phase and the blast's can share a frame). A terminal phase ('detonated', 'removed') is never followed: nothing revives a
 * pid that went off, until a new round clears them.
 */
export function newerScenePhase(p: Pick<SceneProjectileWire, 'frame' | 'state'>, old: Pick<SceneProjectileWire, 'frame' | 'state'>): boolean {
  const rank = (s: SceneProjectileWire['state']): number => (s === 'removed' ? 3 : s === 'detonated' ? 2 : s === 'rest' ? 1 : 0);
  if (old.state === 'removed' || old.state === 'detonated') return false;
  return p.frame > old.frame || (p.frame === old.frame && rank(p.state) > rank(old.state));
}
