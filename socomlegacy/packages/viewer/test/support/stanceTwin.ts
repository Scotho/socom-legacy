/**
 * The stance twin (lane-stance, PART 1; PRODUCT TRACK -- a test instrument, no original, changing nothing the game does): the
 * page's own body and the room's, run against each other on the REAL code -- the real `Room` (built and stepped by
 * `LoopbackMatch`), the real `NetClient`, the real `WalkMode` (its real `Traversal`), the real input lanes
 * (`playerLanes`, `StanceButton`) -- on a synthetic flat map with a wall's end (`stanceTwinMap`), so it runs on a host
 * without the disc. Nothing of the room is modelled: the room-side decisions (a knock, a death, a respawn's wait, the
 * round's end) are laid through the room's own paths between its steps (`layKnock` and its `blast` event, `kill`,
 * `endRound`), and its posture after each command is read off its own mover by a test-side reader (`oracle`, at the
 * room's `settle`, which runs once at the end of every command it runs: alive, dead or under the round screens).
 *
 * The link: one socket per seat onto the room (`TwinSocket`, the loopback socket's form, with the account and session a
 * resume needs), each direction delayed a whole number of ticks and kept in order (the real socket's single stream); a
 * jitter mode gives each frame from the room its own delay, unordered, as the `?lag=` injector does (`NetClient`
 * `delayed`). Drops (whole command frames, the redundancy covering them) and gaps (command numbers lost from every batch,
 * which the room gives up waiting for) are decisions the page is never told about.
 *
 * The run: one harness tick is one room step; the page runs a frame of 1-3 ticks every 1-3 harness ticks. Within a
 * tick: the early ops (input made before the socket's frames), the room's frames due, the late ops (input made after
 * them), the page's frame, its sample, the page's frames due, the room-side ops, the room's step. A seeded generator
 * (`generate`, a local mulberry32) writes the timed op list; `shrink` removes ops greedily while the run still fails the
 * same way; a failing seed is pinned as a named case (`../stanceTwin.cases.ts`) and replayed exactly.
 */
import { vi } from 'vitest';
import type { CollisionOwner, SpawnSlot, TurretPlacement, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../../src/camera';
import { groundGrid, groundPolygons, packGround, WalkMode } from '../../src/walk';
import type { GroundData, Walker } from '../../src/mover';
import { Traversal } from '../../src/traversal';
import { NetClient, type WebSocketLike } from '../../src/net/client';
import { decodeCommands, encodeCommands, frameKind } from '../../src/net/codec';
import { Frame, OWN_POSTURE_REPORT_TICKS_ADAPTATION, ownPostureOf, type ClientEvent, type ServerEvent } from '../../src/net/protocol';
import { LoopbackMatch, simMapOfLoaded, type LoadedForMatch } from '../../src/net/loopback';
import { DEATH_CAUSE } from '../../src/net/deaths';
import { StanceButton } from '../../src/stanceButton';
import { playerLanes, type LaneParts } from '../../src/matchLanes';
import { noInput, type Input } from '../../src/gamepad';
import { ROUND_SCREENS_AFTER_S } from '../../src/roundScreens';
import { TurretPage } from '../../src/turretPage';
import { onTurretSet } from '../../src/net/emplacement';
import type { Knock } from '../../src/net/blast';
import type { Conn, Room } from '../../../match/src/room';

// ---- the map ----

/** The SEAL's spawn by the wall's end, and the wall: x 50 from z -150 to its end at z 0, 30 high (the yaw split's ground). */
export const TWIN_SEAL: readonly [number, number] = [43, 3];
export const TWIN_WALL_X = 50;
/** The yaw (degrees, `Pose.yaw`) from the spawn to the wall's end -- the edge the stance gate decides about. */
export const TWIN_EDGE_YAW = -90 + (Math.atan2(TWIN_SEAL[1], TWIN_WALL_X - TWIN_SEAL[0]) * 180) / Math.PI;
/** The ladder's foot on the box's +z face (x, z): a body stood at z -370 facing -z (yaw 0) walks onto it. */
export const TWIN_LADDER: readonly [number, number] = [-400, -380];
/** The spawn's facing: slot step 2 (`room.ts` `spawn`: yaw = -step x 45), so -90, facing the wall. */
const SPAWN_STEP = 2;

/** A synthetic turret on the map's open floor (no disc): placed by hand, no weapon record, no clips (the clip-less take). */
export const TWIN_TURRET: TurretPlacement = {
  id: 0, root: 'worldmodel/twin_turret01', name: 'twin_turret01',
  def: { index: 0, name: 'TWIN TURRET', manual: true, thermal: false, parts: [], limitsDeg: { yaw: [-60, 60], pitch: [-20, 20] }, rates: { yaw: null, pitch: null }, health: null, mountRange: 30, mountAngle: 60, weapon: null, ammo: null, team: null, record: [] },
  parts: { turret: 'worldmodel/twin_turret01/turret', gun: 'worldmodel/twin_turret01/turret/gun', firepoint: 'worldmodel/twin_turret01/turret/gun/firepoint' },
  origin: [-200, 0, 200], facing: 0, gunOrigin: [-200, 15, 200], firepointOrigin: [-200, 15, 190],
  limits: { yaw: [-60 * Math.PI / 180, 60 * Math.PI / 180], pitch: [-20 * Math.PI / 180, 20 * Math.PI / 180] },
  mountRange: 30, mountAngleCos: Math.cos(Math.PI / 3), weapon: null, ammoInit: null,
};

const PARAMS = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };

/** The page's map: a 2000-unit floor, the wall with its end, the spawn by the end (both sides' slots, the respawn record), the turret. */
export function stanceTwinMap(): LoadedForMatch & { ground: GroundData } {
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const wall: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([TWIN_WALL_X, 0, -150, TWIN_WALL_X, 0, 0, TWIN_WALL_X, 30, 0, TWIN_WALL_X, 30, -150]),
  };
  // A 40-high box far from the spawn with a ladder on its +z face (`climbFacing.test.ts`'s synthetic ladder: a face whose
  // path names `ladder`, ditype 2, appflags 2), for the cases on a ladder (PART 3).
  const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/box'): WorldPoly => ({
    modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
  });
  const [x0, x1, z0, z1, top] = [-420, -380, -420, -380, 40];
  const box: WorldPoly[] = [
    quad([x0, top, z0, x1, top, z0, x1, top, z1, x0, top, z1], 3),
    quad([x0, 0, z1, x1, 0, z1, x1, top, z1, x0, top, z1], 2),
    quad([x0, 0, z0, x1, 0, z0, x1, top, z0, x0, top, z0], 2),
    quad([x0, 0, z0, x0, 0, z1, x0, top, z1, x0, top, z0], 2),
    quad([x1, 0, z0, x1, 0, z1, x1, top, z1, x1, top, z0], 2),
    quad([TWIN_LADDER[0] - 3, 0, z1 + 0.2, TWIN_LADDER[0] + 3, 0, z1 + 0.2, TWIN_LADDER[0] + 3, top, z1 + 0.2, TWIN_LADDER[0] - 3, top, z1 + 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([TWIN_LADDER[0] + 3, top, z1 + 0.2, TWIN_LADDER[0] - 3, top, z1 + 0.2, TWIN_LADDER[0] - 3, top + 10, z1 + 0.2, TWIN_LADDER[0] + 3, top + 10, z1 + 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  const polys = [floor, wall, ...box];
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: 'worldmodel', path: `${p.path}${i}`, first: i, count: 1 }));
  const slot = (side: 0 | 1, x: number, z: number, step: number): SpawnSlot => ({
    side, index: 0, position: [x, 0, z], onFloor: true, step, facing: [1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  return {
    path: 'RUN/MP99.ZDB', name: 'TWIN', ground: packGround(PARAMS, polys, owners),
    slots: [slot(0, TWIN_SEAL[0], TWIN_SEAL[1], SPAWN_STEP), slot(1, -600, -600, 0)],
    respawns: [slot(0, TWIN_SEAL[0], TWIN_SEAL[1], SPAWN_STEP)], doors: [], turrets: [TWIN_TURRET],
  };
}

// ---- the seeded generator ----

/** A local mulberry32 (no new dependency; the repository's own is `match/src/creator/rules/host.ts`'s). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type PressVia = 'touchTap' | 'touchHold' | 'key' | 'pad' | 'padHold' | 'proneBind' | 'crouchBind' | 'pop';
export type Op =
  | { t: 'press'; via: PressVia }
  | { t: 'turn'; rate: number }                                   // the camera's yaw rate, degrees a second (0 stops)
  | { t: 'flick'; yaw: number }                                   // the camera's yaw laid at once (a mouse's flick)
  | { t: 'stick'; f: number; r: number }
  | { t: 'jump' } | { t: 'action' } | { t: 'swap' }
  | { t: 'knock'; fall: Knock['fall']; v: [number, number, number] }
  | { t: 'kill' } | { t: 'respawn' } | { t: 'retry' }
  | { t: 'rebind' } | { t: 'resume'; after: number }
  | { t: 'hold' }
  | { t: 'delay'; up: number; down: number }
  | { t: 'jitter'; down: number; j: number }                     // the ?lag= injector's inbound form: each frame its own delay, unordered
  | { t: 'drop'; n: number } | { t: 'gap'; n: number }
  | { t: 'frames'; ticks: 1 | 2 | 3 }
  // The turret and the ladder (the room's own placed spawn stands both bodies there: `goTurret`, `goLadder`); a take's
  // `then` makes the room's own rules decide it -- 'refuse': a knock-down fall laid in the reservation (`mountFallRefuses`),
  // 'rekey': the take's command lost on the up-link (the room takes on a later one, `retook`).
  | { t: 'goTurret' } | { t: 'take'; then: 'accept' | 'refuse' | 'rekey' } | { t: 'release' }
  | { t: 'goLadder'; back?: number } | { t: 'climb' }                     // `back`: the units from the ladder's face (10 when absent)
  // Aimed shapes (the acceptance's second generator, `TWIN_WEIGHTS_AIMED`; weight 0 in `TWIN_WEIGHTS`, whose stream they leave
  // as it was): each lays one known way's trigger and arms a press for the moment it bites -- a press made just before
  // the frame that carries the room's event is read (an input event and a socket message reach a page in either order).
  // 'edgePress': the camera laid `off` degrees from the wall's edge, two-tick frames, then 20 ticks on a turn at `rate` with
  // the press at its start (the hub reviewer's sweep: EDGE - 16.5 .. EDGE - 10.5 at 90 degrees a second, 1/30 s frames).
  // 'spawnPress': the room's own placed spawn where the body stands (`spawn` with a place: the rule spawner's, `rebuildWaiting`'s
  // rebuild in place), the press just before its `spawn` is read. 'knockPress': a knock laid through the room's own path, the
  // press just before its `blast` is read. 'holdPress': the round's end; the press `lead` ticks before the page's own hold
  // (the room froze a round trip earlier), or (`spawn`) under the injector's jitter, just before the next round's `spawn`.
  | { t: 'edgePress'; off: number; rate: number; via: PressVia }
  | { t: 'spawnPress'; via: PressVia }
  | { t: 'knockPress'; fall: Knock['fall']; v: [number, number, number]; via: PressVia }
  | { t: 'holdPress'; lead: number; spawn: boolean; via: PressVia }
  // 'reportPress': a press acted on a fast page's no-tick frame just before the room's next posture report is read -- the
  // frame an adoption may fire in (the review of 8eb8652866, finding 1: an adoption must never erase a press not yet sent).
  | { t: 'reportPress'; via: PressVia; nth: 1 | 2 }                // acting when the nth report after it is read (2: the adopting one)
  // 'fast': a page above 60 Hz whose frame boundary falls inside the tick -- each tick a frame of a quarter tick (it runs no
  // tick) BEFORE the room's frames are read, then the rest of the tick (its one tick) after them: the only frame in which a
  // press can act, its bit not yet sent, when a frame of the room's is read (the real page acts its lanes before
  // `walk.frame`'s ticks: `main.ts`, `matchMount.ts`). Until a 'frames' op.
  | { t: 'fast' };
/** One op at its harness tick; `late`: input made after the tick's socket frames are heard (else before them). */
export interface TimedOp { at: number; op: Op; late?: boolean }
export interface TwinCase { seed: number; ticks: number; ops: TimedOp[]; up?: number; down?: number }

/** The generator's weights (`generate`): raised where a known way went unfound (PART 1's acceptance). */
export const TWIN_WEIGHTS: Readonly<Record<Op['t'], number>> = {
  press: 34, turn: 10, flick: 8, stick: 4, jump: 3, action: 2, swap: 2,
  knock: 7, kill: 3, respawn: 5, retry: 1, rebind: 3, resume: 3, hold: 2,
  delay: 4, jitter: 2, drop: 2, gap: 1, frames: 3,
  goTurret: 2, take: 4, release: 2, goLadder: 2, climb: 3,
  edgePress: 0, spawnPress: 0, knockPress: 0, holdPress: 0, fast: 0, reportPress: 0,
};
/**
 * The aimed generator (PART 1's acceptance, raised where the first found too little): the first's weights with the aimed
 * shapes on, the turns and flicks up (the yaw at the wall's end), and fewer sticks and placements (which carry the body
 * away from the edge). A pinned case names the generator its seed was drawn from (`PinnedCase.gen`).
 */
export const TWIN_WEIGHTS_AIMED: Readonly<Record<Op['t'], number>> = {
  ...TWIN_WEIGHTS, stick: 1, goTurret: 1, goLadder: 1, climb: 1,
  edgePress: 10, spawnPress: 6, knockPress: 6, holdPress: 4, fast: 3, reportPress: 0,
};
/**
 * The report generator (the review of 8eb8652866, findings 1-3): the aimed generator with presses weighted into the frames
 * the room's posture reports are read in ('reportPress'), and more of what makes page and room part (rebinds, lost commands,
 * takes, placed spawns), so adoptions fire often and every guard is met in some seed. Its own stream; the other two's kept.
 */
export const TWIN_WEIGHTS_REPORT: Readonly<Record<Op['t'], number>> = {
  ...TWIN_WEIGHTS_AIMED, reportPress: 14, rebind: 6, gap: 4, take: 14, goTurret: 10, spawnPress: 8, kill: 4, respawn: 6,
  knockPress: 10, knock: 8, jitter: 6, goLadder: 8, climb: 8,
};
const VIAS: readonly PressVia[] = ['touchTap', 'touchHold', 'key', 'pad', 'padHold', 'proneBind', 'crouchBind', 'pop'];
const FALLS: readonly Knock['fall'][] = ['fallForward', 'fallBackwards', 'proneCover'];

/** The timed op list of a seed: a run of 120-420 ticks, about one op every seven ticks. */
export function generate(seed: number, weights: Readonly<Record<Op['t'], number>> = TWIN_WEIGHTS): TwinCase {
  const rnd = mulberry32(seed);
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const kinds = (Object.keys(weights) as Op['t'][]).filter((k) => weights[k] > 0);
  const total = kinds.reduce((n, k) => n + weights[k], 0);
  const kind = (): Op['t'] => { let x = rnd() * total; for (const k of kinds) { x -= weights[k]; if (x < 0) return k; } return kinds[kinds.length - 1]!; };
  const ticks = int(120, 420);
  const ops: TimedOp[] = [];
  for (let at = 0; at < ticks; at++) {
    if (rnd() >= 0.15) continue;
    const t = kind();
    let op: Op;
    switch (t) {
      case 'press': op = { t, via: pick(VIAS) }; break;
      case 'turn': op = { t, rate: pick([-180, -90, -45, 0, 45, 90, 180]) }; break;
      case 'flick': op = { t, yaw: TWIN_EDGE_YAW + int(-24, 24) }; break;
      case 'stick': op = rnd() < 0.5 ? { t, f: 0, r: 0 } : { t, f: pick([-1, -0.3, 0.3, 1]), r: pick([-0.3, 0, 0.3]) }; break;
      case 'knock': op = { t, fall: pick(FALLS), v: [int(-60, 60), int(20, 120), int(-60, 60)] }; break;
      case 'resume': op = { t, after: int(0, 20) }; break;
      case 'delay': op = { t, up: int(0, 12), down: int(0, 12) }; break;
      case 'jitter': op = { t, down: int(2, 8), j: int(1, 4) }; break;
      case 'drop': op = { t, n: int(1, 6) }; break;
      case 'gap': op = { t, n: int(1, 3) }; break;
      case 'frames': op = { t, ticks: pick([1, 1, 2, 3] as const) }; break;
      case 'take': op = { t, then: pick(['accept', 'accept', 'refuse', 'rekey'] as const) }; break;
      case 'edgePress': op = { t, off: -16.5 + int(0, 24) * 0.25, rate: 90, via: pick(['touchTap', 'pad', 'proneBind'] as const) }; break;
      case 'spawnPress': op = { t, via: pick(VIAS) }; break;
      case 'knockPress': op = { t, fall: pick(FALLS), v: [int(-60, 60), int(20, 120), int(-60, 60)], via: pick(VIAS) }; break;
      case 'holdPress': op = { t, lead: int(0, 3), spawn: rnd() < 0.5, via: pick(['touchTap', 'pad', 'proneBind', 'crouchBind'] as const) }; break;
      case 'reportPress': op = { t, via: pick(['proneBind', 'proneBind', 'pop', 'pad', 'touchTap'] as const), nth: pick([1, 2, 2] as const) }; break;
      default: op = { t } as Op;
    }
    ops.push({ at, op, ...(rnd() < 0.5 ? { late: true } : {}) });
  }
  return { seed, ticks, ops, up: int(0, 6), down: int(0, 6) };
}

// ---- the link ----

interface Queued { due: number; seq: number; run: () => void; type?: string }

/** The two directions, each delayed whole ticks and kept in order; drops and gaps on the up-link's command frames. */
class Link {
  tick = 0;
  up = 0;
  down = 0;
  /**
   * The `?lag=` injector's inbound form (`NetClient` `delayed(..., false)`: each message on its own timer, `latencyMs` plus
   * a uniform jitter): every frame from the room waits its own `down + [-j, j]` ticks, so two frames may cross -- a
   * snapshot and an event, or two events. Null: one ordered stream (the real socket's).
   */
  jitter: { down: number; j: number; rnd: () => number } | null = null;
  dropFrames = 0;
  /** An older room's link: the room's own posture report (`ownPosture`, PART 2) never reaches the page. */
  dropReports = false;
  readonly lose = new Set<number>();
  private n = 0;
  private readonly upQ: Queued[] = [];
  private readonly downQ: Queued[] = [];
  private lastUp = 0;
  private lastDown = 0;
  /** Command numbers the page sent that the room never saw (a gap's), for the oracle's skip. */
  readonly lost = new Set<number>();

  sendUp(data: string | Uint8Array, deliver: (d: string | Uint8Array) => void): void {
    if (typeof data !== 'string' && frameKind(data) === Frame.Commands) {
      if (this.dropFrames > 0) { this.dropFrames--; return; }
      if (this.lose.size) {
        const b = decodeCommands(data), kept = b.commands.filter((c) => !this.lose.has(c.seq));
        for (const c of b.commands) if (this.lose.has(c.seq)) this.lost.add(c.seq);
        if (!kept.length) return;
        data = encodeCommands({ viewTick: b.viewTick, commands: kept });
      }
    }
    const due = Math.max(this.tick + this.up, this.lastUp);
    this.lastUp = due;
    const d = data;
    this.upQ.push({ due, seq: this.n++, run: () => deliver(d) });
  }

  sendDown(frame: string | Uint8Array, deliver: () => void): void {
    if (this.dropReports && typeof frame === 'string' && frame.includes('"ownPosture"') && (JSON.parse(frame) as { type?: string }).type === 'ownPosture') return;
    let due: number;
    if (this.jitter) {
      const { down, j, rnd } = this.jitter;
      due = this.tick + Math.max(0, down + Math.floor(rnd() * (2 * j + 1)) - j);
    } else {
      due = Math.max(this.tick + this.down, this.lastDown);
      this.lastDown = due;
    }
    let type: string | undefined;
    if (typeof frame === 'string') { try { type = (JSON.parse(frame) as { type?: string; knock?: unknown }).type; if (type === 'blast' && !(JSON.parse(frame) as { knock?: unknown }).knock) type = 'blast-'; } catch { type = undefined; } }
    this.downQ.push({ due, seq: this.n++, run: deliver, ...(type ? { type } : {}) });
  }

  private static drain(q: Queued[], tick: number): void {
    for (;;) {
      let best = -1;
      for (let i = 0; i < q.length; i++) if (q[i]!.due <= tick && (best < 0 || q[i]!.due < q[best]!.due || (q[i]!.due === q[best]!.due && q[i]!.seq < q[best]!.seq))) best = i;
      if (best < 0) return;
      q.splice(best, 1)[0]!.run();
    }
  }
  /** Whether a frame from the room of `type` (a knock's `blast` is 'blast') is read this tick. */
  dueNow(type: string): boolean { return this.downQ.some((q) => q.due <= this.tick && q.type === type); }
  /** The tick the earliest queued frame from the room of `type` is read, or Infinity. */
  dueAt(type: string): number { let d = Infinity; for (const q of this.downQ) if (q.type === type && q.due < d) d = q.due; return d; }
  deliverUp(): void { Link.drain(this.upQ, this.tick); }
  deliverDown(): void { Link.drain(this.downQ, this.tick); }
  quiet(): boolean { return this.upQ.length === 0 && this.downQ.length === 0; }
}

/** A socket onto the room for seat `id` (the loopback's form), through the link; the hello carries `account` (a resume's key). */
class TwinSocket implements WebSocketLike {
  binaryType = 'arraybuffer';
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  private conn: Conn | null = null;
  constructor(private readonly link: Link, private readonly room: Room, readonly id: number, private readonly account: number) {
    queueMicrotask(() => { if (this.readyState !== 0) return; this.readyState = 1; this.onopen?.({}); });
  }
  send(data: string | Uint8Array): void {
    if (this.readyState !== 1) return;
    this.link.sendUp(data, (d) => { if (this.readyState === 1) this.deliver(d); });
  }
  private deliver(data: string | Uint8Array): void {
    if (typeof data !== 'string') { this.room.binary(this.id, data); return; }
    const ev = JSON.parse(data) as ClientEvent;
    if (ev.type === 'hello') {
      if (this.conn) return;
      this.conn = {
        send: (frame) => this.link.sendDown(frame, () => { if (this.readyState === 1) this.onmessage?.({ data: frame }); }),
        close: (code, reason) => this.close(code, reason),
      };
      this.room.hello(this.id, this.conn, ev, '', { account: this.account });
      return;
    }
    this.room.text(this.id, ev);
  }
  close(code = 1000, reason = ''): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    if (this.conn) this.room.leave(this.id, this.conn, false);
    queueMicrotask(() => this.onclose?.({ code, reason }));
  }
  /** The network's drop, not the page's close: the room may park the seat (OT.R59's `mayPark`). */
  drop(): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    if (this.conn) this.room.leave(this.id, this.conn, true);
    queueMicrotask(() => this.onclose?.({ code: 1006, reason: '' }));
  }
}

// ---- the oracle and the samples ----

export interface Posture { stance: string; pending: string | null; clip: string | null }
/** The oracle's key: the seat (the room's player id, the welcome's) and the command number. */
export function roomKey(seat: number | null, seq: number): string { return `${seat}:${seq}`; }
/** The room's posture after each command it ran (`oracle`), by seat and command number; `held`: a clip holds its body (`ownPostureOf`). */
/** The three stance transitions (`../../src/mover` `TRANSITION_REFUSES`'s keys). */
const TRANSITIONS: ReadonlySet<string> = new Set(['standToCrouch', 'crouchToProne', 'standToProne']);
/**
 * `held`: the room's report's clip (`ownPostureOf`, the stance gate's waiting test: any full-body owner or the one-shot
 * slot); `inTransition`: the narrower one the acceptance's ways were pinned under (a stance transition on top, or the
 * one-shot slot) -- the release branch's room sends no report, so its skip state is the harness's own reading.
 */
export interface RoomAfter extends Posture { alive: boolean; held: boolean; inTransition: boolean; moving: boolean; /** What holds the room's body (`Walker.bodyOwner`'s source and name, or the one-shot slot), for a report. */ owner: string | null }
/**
 * The page after each of its frames: its last command, its posture, and the states the comparison skips -- `outcome`, the
 * walk's last answer to a posture report (`WalkMode.postureOutcome`, PART 3), absent before it exists.
 */
export interface PageSample extends Posture { tick: number; taps: number; seat: number | null; dead: boolean; locked: boolean; held: boolean; moving: boolean; walk: 'a' | 'b'; outcome: string | null; over: boolean }

/** The room's walker as the oracle reads it: a `Walker` (every caller of `ownPostureOf` passes one), the members read. */
type RoomWalker = Pick<Walker, 'stance' | 'pendingStance' | 'action' | 'bodyOwner' | 'oneShotOnTop'>;
type RoomPlayer = { id: number; alive: boolean; diedAt: number; sim: { seq: number; walker: RoomWalker; moves: { busy(): boolean; pose(): unknown; peeking(): number } | null } };
type RoomInternals = {
  settle(p: RoomPlayer): void; player(id: number): RoomPlayer | undefined; tick: number;
  layKnock(q: RoomPlayer, k: Knock, dead?: boolean): Knock | null; send(id: number, ev: ServerEvent): void;
  kill(victim: RoomPlayer, killer: null, weapon: null, how: 'fall', cause: number): void;
  endRound(decided?: 'seal' | 'terrorist' | null): void; state: { phase: string };
  spawn(p: RoomPlayer, kind: 'respawn', place: { at: [number, number, number]; yaw: number }): void;
};

export interface TwinRun {
  case: TwinCase;
  samples: PageSample[];
  /** By `roomKey(seat, seq)`: a resume rekeys the seat, and a reconnected client numbers low until its resume (never run). */
  room: Map<string, RoomAfter>;
  /** Command numbers the room ran with no command of the page's to compare (a lost number), or the page sent and the room never ran. */
  lost: Set<number>;
  /** Labels of what happened, by harness tick (`kill`, `spawn`, `resume`, `roundOver`, `roundStart`, ...), for the report. */
  events: { tick: number; what: string }[];
  /** The room's own posture reports heard by the page (PART 2's event), when the room sends them. */
  reports: { tick: number; ev: ServerEvent }[];
  /** Every answer the walk gave a report (`WalkMode.reconcilePosture`), by tick, with the report's command. */
  outcomes: { tick: number; seq: number; outcome: string }[];
  /** Whether the page hears the room's report (false: `reports: false`, the release branch's room, nothing adopted). */
  adopting: boolean;
  /** Every re-run of the kept commands on either walk (`WalkMode`'s private `rerunFrom`), by tick, from the command it starts after. */
  reruns: { tick: number; from: number; ran: boolean }[];
}

const SESSION = 'stancetwinseat0000000000';
const ACCOUNT = 7;
/** The quiet tail after the last op: nothing pressed, the link drained, so a split that lasts is seen lasting. */
export const TWIN_TAIL_TICKS = 150;

/** Runs one case on a fresh rig: the real room, client and walk. Deterministic: the room's and the page's randoms seeded. */
export async function runTwin(c: TwinCase, opts: { reports?: boolean; onRig?: (rig: unknown) => void } = {}): Promise<TwinRun> {
  const realRandom = Math.random;
  Math.random = mulberry32(c.seed ^ 0x5bd1e995);
  let clock = 0;
  const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const raf = globalThis.requestAnimationFrame;
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = undefined;   // no stall meter's real timer
  try {
    return await runIn(c, opts, () => clock, (ms) => { clock = ms; });
  } finally {
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = raf;
    nowSpy.mockRestore();
    Math.random = realRandom;
  }
}

async function runIn(c: TwinCase, opts: { reports?: boolean }, now: () => number, setNow: (ms: number) => void): Promise<TwinRun> {
  const map = stanceTwinMap();
  const roomRandom = mulberry32(c.seed ^ 0x27d4eb2f);
  const match = new LoopbackMatch(simMapOfLoaded(map), null, { auto: false, rules: 'respawn', respawnRules: true, random: roomRandom, now, launchCountdownS: 0 });
  const room = match.room as unknown as RoomInternals;
  const link = new Link();
  link.up = c.up ?? 0;
  link.down = c.down ?? 0;
  link.dropReports = opts.reports === false;
  const jitterRnd = mulberry32(c.seed ^ 0x165667b1);
  const roomLog = new Map<string, RoomAfter>();
  const events: TwinRun['events'] = [];
  const reports: TwinRun['reports'] = [];
  let seat = 1, nextId = 1;
  // The oracle: the room's mover after each command it runs (`settle` closes every command's run: alive, dead, frozen).
  const settle = room.settle.bind(match.room);
  room.settle = (p) => {
    settle(p);
    const w = p.sim.walker;
    const mv = p.sim.moves;
    roomLog.set(roomKey(p.id, p.sim.seq), { stance: w.stance, pending: w.pendingStance, clip: w.action?.name ?? null, alive: p.alive, held: ownPostureOf(w, p.sim.seq).clip, inTransition: TRANSITIONS.has(w.action?.name ?? '') || w.oneShotOnTop?.() === true, owner: ((o) => (o ? `${o.source}:${o.name}` : null))(w.bodyOwner()) ?? (w.oneShotOnTop?.() ? 'oneShot' : null), moving: !!mv && (mv.busy() || !!mv.pose() || mv.peeking() !== 0) });
  };
  // The page: two walks (a rebind hands the client from one to the other, as the lobby's idle walk to the match's).
  const mkWalk = (): { walk: WalkMode; fly: FlyCamera } => {
    const canvas = document.createElement('canvas');
    canvas.setPointerCapture = () => undefined; canvas.releasePointerCapture = () => undefined; canvas.hasPointerCapture = () => false;
    const fly = new FlyCamera(canvas), walk = new WalkMode(fly);
    walk.setGround(map.ground, null, groundGrid(map.ground));
    walk.useTraversal((w, g) => new Traversal(w.grid, groundPolygons(g)));
    return { walk, fly };
  };
  const walks = { a: mkWalk(), b: mkWalk() };
  let cur: 'a' | 'b' = 'a';
  const W = (): WalkMode => walks[cur].walk;
  const F = (): FlyCamera => walks[cur].fly;
  let stick = { forward: 0, right: 0, boost: false };
  for (const k of ['a', 'b'] as const) walks[k].fly.groundWish = () => stick;
  // LATER 580: the page's round hold as `NetPage` lays it -- its `screenUp`, from the `roundOver`'s arrival plus
  // `ROUND_SCREENS_AFTER_S` to the next `roundStart` (`netPage.ts` `roundHold`); the harness's emulation of that rule.
  let holdFrom: number | null = null;
  const held = (): boolean => holdFrom !== null && link.tick >= holdFrom;
  for (const k of ['a', 'b'] as const) walks[k].walk.setRoundHold(held);
  const keys = { a: new EventTarget(), b: new EventTarget() };
  for (const k of ['a', 'b'] as const) walks[k].walk.bindKey(keys[k]);
  // Every answer to a report, by tick (the adoption property and the guards' coverage read it).
  const outcomes: TwinRun['outcomes'] = [];
  const reruns: TwinRun['reruns'] = [];
  for (const k of ['a', 'b'] as const) {
    const w = walks[k].walk as unknown as { reconcilePosture?: (r: { seq: number }, replayed?: (after: number) => void) => string };
    const orig = w.reconcilePosture?.bind(w);
    if (orig) w.reconcilePosture = (r, replayed) => { const o = orig(r, replayed); outcomes.push({ tick: link.tick, seq: r.seq, outcome: o }); return o; };
    const rw = walks[k].walk as unknown as { rerunFrom: (from: number, ...rest: unknown[]) => boolean };
    const rerun = rw.rerunFrom.bind(rw);
    rw.rerunFrom = (from, ...rest) => { const ran = rerun(from, ...rest); reruns.push({ tick: link.tick, from, ran }); return ran; };
  }
  // A refused spawn (`retry`): the walk's next spawn from the room refused once, so the client holds it (LATER 496).
  let refuseSpawn = false;
  for (const k of ['a', 'b'] as const) {
    const w = walks[k].walk, respawn = w.respawn.bind(w);
    w.respawn = (...a: Parameters<WalkMode['respawn']>): boolean => {
      if (refuseSpawn && a.length >= 3) { refuseSpawn = false; events.push({ tick: link.tick, what: 'spawn refused' }); return false; }
      return respawn(...a);
    };
  }
  let socket: TwinSocket | null = null;
  const mkClient = (walk: WalkMode): NetClient => {
    const id = nextId++;
    const client = new NetClient({ url: 'loopback:', map: 'MP99', name: 'Twin', session: SESSION, socket: () => (socket = new TwinSocket(link, match.room, id, ACCOUNT)) }, walk);
    client.on((ev) => {
      if (ev.type === 'welcome') seat = ev.id;
      if (ev.type === 'roundOver') { holdFrom = link.tick + Math.round(ROUND_SCREENS_AFTER_S * 60); events.push({ tick: link.tick, what: 'roundOver' }); }
      if (ev.type === 'roundStart') { holdFrom = null; events.push({ tick: link.tick, what: 'roundStart' }); }
      if (ev.type === 'spawn' && ev.id === seat) events.push({ tick: link.tick, what: `spawn after ${ev.after}` });
      if (ev.type === 'kill' && ev.victim === seat) events.push({ tick: link.tick, what: 'kill' });
      if (ev.type === 'resume') events.push({ tick: link.tick, what: `resume seq ${ev.seq} ${ev.posture}` });
      if (ev.type === 'blast' && ev.knock) events.push({ tick: link.tick, what: `knock after ${ev.after}` });
      if ((ev as { type: string }).type === 'ownPosture') reports.push({ tick: link.tick, ev });
      for (const l of relay) l(ev);
    });
    return client;
  };
  /** The current client's events, for the turret page (a resume makes a new client; the page listens to whichever is current). */
  const relay = new Set<(ev: ServerEvent) => void>();
  let rekeyNext = false;
  let client = mkClient(W());
  // The turret page as `matchActions` wires it: its take, refusal, re-key and untake on the walk, the hold's place each
  // tick (`setTurretHold`), the look held to the turret (`setTurretAim`), the turret set told to the walker. No clips: the
  // clip-less take (the synthetic turret's room has none either).
  const turrets = new TurretPage({
    turrets: () => map.turrets ?? [],
    feet: () => W().feet(),
    look: () => { if (W().mode() !== 'walk') return null; const p = F().pose(); return { yaw: p.yaw, pitch: p.pitch }; },
    setLook: (yaw, pitch) => W().setCamera({ yaw, pitch }),
    setLocked: (on) => W().setLocked(on),
    bodyLook: () => null,
    move: () => undefined,
    net: () => (client.state === 'open' ? { role: client.role, id: client.id, send: (ev) => client.send(ev), lastSeq: () => client.lastSeq() } : null),
    now: () => now() / 1000,
    replayed: (a) => client.replayed(a),
    takeRefused: () => W().mountRefused(),
    took: (m) => { if (rekeyNext) { rekeyNext = false; link.lose.add(m); events.push({ tick: link.tick, what: `take's M ${m} lost` }); } W().mountTake(m); return null; },
    retook: (m) => { W().mountRekey(m); },
    untook: () => { W().mountUntake((after) => client.replayed(after)); },
  });
  for (const x of ['a', 'b'] as const) {
    const w = walks[x].walk;
    w.turretSet = () => onTurretSet(turrets.mounted() !== null, turrets.releaseTravelling());
    w.setTurretHold((m) => { turrets.holdTick(m); });
    w.setTurretAim((yaw, pitch) => turrets.clampLook(yaw, pitch));
  }
  turrets.attach({ on: (l: (ev: ServerEvent) => void) => { relay.add(l); return () => { relay.delete(l); }; } });
  await Promise.resolve();
  await Promise.resolve();
  // The input lanes as the page runs them (`playerLanes`), one step a frame.
  let before: Input = noInput();
  const input: Input = noInput();
  const button = new StanceButton();
  const lanes = (): LaneParts => ({
    walk: W(), stanceButton: button, shoulder() {},
    firearm: { stepZoom: () => 1, switchFireMode: () => 'auto', viewLanes() {}, fire: { reload: () => true } },
  });
  // Releases owed, by tick.
  const releases = new Map<number, (() => void)[]>();
  const later = (at: number, fn: () => void): void => { const l = releases.get(at) ?? []; l.push(fn); releases.set(at, l); };
  let turnRate = 0, frameTicks: 1 | 2 | 3 | 'split' = 1, frameAt = 0, wantRespawn = false;
  /** Ticks from a press's start to its act: a tap acts at its release (2 ticks on), a hold at 0.4 s, the Prone bind and the pop at once. */
  const lagOf = (via: PressVia): number => (via === 'proneBind' || via === 'pop' ? 0 : via === 'touchHold' || via === 'padHold' ? 24 : 2);
  let resumeAt: number | null = null, climbUntil = -1;
  const roomLater = new Map<number, TimedOp[]>();
  /** An aimed shape's room-side half, laid in this tick's room phase. */
  const roomAt = (k: number, op: Op | { t: 'spawnHere' }): void => { const l = roomLater.get(k) ?? []; l.push({ at: k, op: op as Op }); roomLater.set(k, l); };
  /** Presses armed by an aimed shape: each fires once, before the tick's frames are read, when its moment comes. */
  const arms: { on: 'spawn' | 'blast' | 'hold' | 'ownPosture'; lead?: number; via: PressVia; nth?: number; seen?: number }[] = [];
  const samples: PageSample[] = [];
  const press = (via: PressVia, k: number): void => {
    const w = W();
    switch (via) {
      case 'touchTap': w.stanceTouch('down'); later(k + 2, () => W().stanceTouch('up')); break;
      case 'touchHold': w.stanceTouch('down'); later(k + 30, () => W().stanceTouch('up')); break;
      case 'key': { const t = keys[cur]; t.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyC', key: 'c' })); later(k + 2, () => t.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyC', key: 'c' }))); break; }
      case 'pad': input.stance = true; later(k + 2, () => { input.stance = false; }); break;
      case 'padHold': input.stance = true; later(k + 30, () => { input.stance = false; }); break;
      case 'proneBind': input.prone = true; later(k + 2, () => { input.prone = false; }); break;
      case 'crouchBind': input.crouch = true; later(k + 2, () => { input.crouch = false; }); break;
      case 'pop': input.jump = true; later(k + 1, () => { input.jump = false; }); break;
    }
  };
  const player = (): RoomPlayer | undefined => room.player(seat);
  const pageOp = (o: TimedOp, k: number): void => {
    const op = o.op;
    switch (op.t) {
      case 'press': press(op.via, k); break;
      case 'turn': turnRate = op.rate; break;
      case 'flick': F().setPose({ yaw: op.yaw }); break;
      case 'stick': stick = { forward: op.f, right: op.r, boost: false }; break;
      case 'jump': input.jump = true; later(k + 1, () => { input.jump = false; }); break;
      case 'action': W().action(); break;
      case 'swap': W().swapWeapon(W().hand() === 0 ? 'pistol' : 'rifle'); break;
      case 'respawn': wantRespawn = true; break;
      case 'retry': refuseSpawn = true; break;
      case 'rebind': {
        if (resumeAt !== null) break;
        const to = cur === 'a' ? 'b' : 'a';
        button.reset();
        client.rebind(walks[to].walk);
        cur = to;
        events.push({ tick: k, what: `rebind to ${to}` });
        break;
      }
      case 'resume': {
        if (resumeAt !== null || !socket) break;
        socket.drop();
        resumeAt = k + 1 + op.after;
        events.push({ tick: k, what: 'drop' });
        break;
      }
      case 'jitter': link.jitter = { down: op.down, j: op.j, rnd: jitterRnd }; break;
      case 'delay': link.up = op.up; link.down = op.down; link.jitter = null; break;
      case 'drop': link.dropFrames += op.n; break;
      case 'gap': { const from = W().nextCommand(); for (let s = from; s < from + op.n; s++) link.lose.add(s); break; }
      case 'frames': frameTicks = op.ticks; frameAt = k; break;
      case 'take':
        if (turrets.mounted() !== null || turrets.target() === null) break;
        if (op.then === 'rekey') rekeyNext = true;
        turrets.action();
        // 'refuse': a knock-down fall laid in the reservation, which the room's own rule refuses the take for.
        if (op.then === 'refuse') { const l = roomLater.get(k + 2) ?? []; l.push({ at: k + 2, op: { t: 'knock', fall: 'fallForward', v: [0, 90, 40] } }); roomLater.set(k + 2, l); }
        break;
      case 'release': if (turrets.mounted() !== null) turrets.action(); break;
      case 'climb': climbUntil = k + 120; break;
      case 'edgePress': {
        // The reviewer's sweep: the turn starts 20 ticks on, the press acting four 1/30 s frames (8 ticks) into it.
        F().setPose({ yaw: TWIN_EDGE_YAW + op.off });
        frameTicks = 2;
        later(k + 20, () => { turnRate = op.rate; });
        const at = k + 28 - lagOf(op.via);
        later(at, () => { press(op.via, at); });
        break;
      }
      case 'fast': frameTicks = 'split'; break;
      case 'reportPress': frameTicks = 'split'; arms.push({ on: 'ownPosture', via: op.via, nth: op.nth, seen: 0 }); break;
      case 'spawnPress': frameTicks = 'split'; arms.push({ on: 'spawn', via: op.via }); roomAt(k, { t: 'spawnHere' }); break;
      case 'knockPress': frameTicks = 'split'; arms.push({ on: 'blast', via: op.via }); roomAt(k, { t: 'knock', fall: op.fall, v: op.v }); break;
      case 'holdPress':
        if (op.spawn) { frameTicks = 'split'; arms.push({ on: 'spawn', via: op.via }); link.jitter = { down: 4, j: 3, rnd: jitterRnd }; }
        else arms.push({ on: 'hold', lead: op.lead, via: op.via });
        roomAt(k, { t: 'hold' });
        break;
      default: break;
    }
  };
  /** The room's own placed spawn (`spawn` with a place, the rule spawner's form): both bodies stood there, standing. */
  const place = (at: [number, number, number], yaw: number): void => {
    const p = player();
    if (p?.alive) room.spawn(p, 'respawn', { at, yaw });
  };
  const roomOp = (o: TimedOp): void => {
    const op = o.op, p = player();
    if (op.t === 'knock' && p?.alive) {
      const k = room.layKnock(p, { velocity: op.v, fall: op.fall });
      if (k) room.send(p.id, { type: 'blast', ring: null, knock: { velocity: [k.velocity[0], k.velocity[1], k.velocity[2]], fall: k.fall }, after: p.sim.seq, flash: null } as ServerEvent);
    } else if (op.t === 'kill' && p?.alive) room.kill(p, null, null, 'fall', DEATH_CAUSE.FALL);
    else if (op.t === 'hold' && room.state.phase === 'play') room.endRound('seal');
    else if (op.t === 'goTurret') {
      const f = (TWIN_TURRET.facing * Math.PI) / 180;
      place([TWIN_TURRET.origin[0] + 12 * Math.sin(f), TWIN_TURRET.origin[1], TWIN_TURRET.origin[2] + 12 * Math.cos(f)], TWIN_TURRET.facing);
    } else if (op.t === 'goLadder') place([TWIN_LADDER[0], 0, TWIN_LADDER[1] + (op.back ?? 10)], 0);
    else if ((op as { t: string }).t === 'spawnHere' && p?.alive) { const w = (p.sim.walker as unknown as { state: { x: number; y: number; z: number; yaw: number } }).state; place([w.x, w.y, w.z], w.yaw); }
  };
  const isRoomOp = (op: Op): boolean => op.t === 'knock' || op.t === 'kill' || op.t === 'hold' || op.t === 'goTurret' || op.t === 'goLadder';
  /** One page frame of `dt` seconds: the camera's turn, the lanes, the walk, the turret page; `sample`: the page sampled after it. */
  const pageFrame = (k: number, dt: number, sample: boolean): void => {
    if (turnRate !== 0) F().setPose({ yaw: F().pose().yaw + turnRate * dt });
    const after = { ...input };
    playerLanes(lanes(), before, after, dt, { walking: W().mode() === 'walk', menu: false });
    before = after;
    F().update(dt);
    W().frame(dt);
    turrets.frame();
    if (!sample) return;
    const w = (W() as unknown as { walker: { stance: string; pendingStance: string | null; action: { name: string } | null } | null }).walker;
    const tr = W().traversal() as { busy(): boolean; pose(): unknown; peeking(): number } | null;
    if (w) samples.push({
      tick: k, taps: W().nextCommand() - 1, seat: client.id, stance: w.stance, pending: w.pendingStance, clip: w.action?.name ?? null,
      dead: W().isDead(), locked: W().isLocked(), held: held(), moving: !!tr && (tr.busy() || !!tr.pose() || tr.peeking() !== 0), walk: cur,
      outcome: (W() as { postureOutcome?: () => string | null }).postureOutcome?.() ?? null,
      over: (client as { roundIsOver?: () => boolean }).roundIsOver?.() ?? false,
    });
  };
  // Join: the first spawn stood, then ten quiet ticks.
  const tick = async (k: number, ops: TimedOp[]): Promise<void> => {
    link.tick = k;
    setNow((k * 1000) / 60);
    for (const fn of releases.get(k) ?? []) fn();
    releases.delete(k);
    for (let i = arms.length - 1; i >= 0; i--) {
      const a = arms[i]!;
      // A report press: counted at each tick a report is read; it acts on the nth, in that tick's no-tick frame.
      if (a.on === 'ownPosture') {
        if (!link.dueNow('ownPosture') || ++a.seen! < (a.nth ?? 1)) continue;
        arms.splice(i, 1);
        press(a.via, k);
        events.push({ tick: k, what: 'armed press (ownPosture)' });
        continue;
      }
      // The press acts in the last frame before the frame it aims at is read: the no-tick frame of that tick on a 'fast' page,
      // else the tick before (whose frame then sends it -- no window there, as on a page whose every frame runs a tick).
      const act = a.on === 'hold' ? (holdFrom === null ? Infinity : holdFrom - 1 - (a.lead ?? 0)) : link.dueAt(a.on) - (frameTicks === 'split' ? 0 : 1);
      if (k < act - lagOf(a.via)) continue;
      arms.splice(i, 1);
      press(a.via, k);
      events.push({ tick: k, what: `armed press (${a.on})` });
    }
    for (const o of ops) if (!o.late && !isRoomOp(o.op)) pageOp(o, k);
    if (frameTicks === 'split') pageFrame(k, 0.25 / 60, false);
    link.deliverDown();
    for (const o of ops) if (o.late && !isRoomOp(o.op)) pageOp(o, k);
    if (resumeAt !== null && k >= resumeAt) {
      resumeAt = null;
      client.close();
      client = mkClient(W());
      await Promise.resolve(); await Promise.resolve();
      events.push({ tick: k, what: 'reconnect' });
    }
    // A respawn wanted: the room's wait (RESPAWN_FADE_S) already past -- the harness's one lever on the room's clock -- and
    // the dead page's respawn press each tick until the room stands it (the press NetPage gates, `queueRespawnAction`).
    if (wantRespawn) { const p = player(); if (p && !p.alive) p.diedAt = Math.min(p.diedAt, room.tick - 900); }
    if (wantRespawn && W().isDead()) W().queueRespawnAction();
    if (!W().isDead() && player()?.alive) wantRespawn = false;
    // A climb: the stick forward, and the Action pressed while the ladder offers CLIMB (`climbFacing.test.ts`'s form).
    if (k < climbUntil) {
      stick = { forward: 1, right: 0, boost: false };
      if ((W().traversal() as { climbPrompt?: () => { kind: string } | null } | null)?.climbPrompt?.()?.kind === 'ladder') W().action();
      if (k + 1 === climbUntil) stick = { forward: 0, right: 0, boost: false };
    }
    if (frameTicks === 'split') pageFrame(k, 0.75 / 60, true);
    else if (k >= frameAt) { pageFrame(k, frameTicks / 60, true); frameAt = k + frameTicks; }
    link.deliverUp();
    for (const o of ops) if (isRoomOp(o.op)) roomOp(o);
    for (const o of roomLater.get(k) ?? []) roomOp(o);
    roomLater.delete(k);
    match.step();
  };
  let k = -1;
  for (let i = 0; i < 600 && !(W().mode() === 'walk' && player()?.alive); i++) await tick(++k, []);
  for (let i = 0; i < 10; i++) await tick(++k, []);
  const base = k + 1;
  const byTick = new Map<number, TimedOp[]>();
  for (const o of c.ops) { const l = byTick.get(base + o.at) ?? []; l.push(o); byTick.set(base + o.at, l); }
  const end = base + c.ticks + TWIN_TAIL_TICKS;
  for (k = base; k < end; k++) {
    if (k === base + c.ticks) { turnRate = 0; stick = { forward: 0, right: 0, boost: false }; }
    await tick(k, byTick.get(k) ?? []);
  }
  client.close();
  match.stop();
  for (const x of ['a', 'b'] as const) walks[x].walk.unbindKey();
  // Rebase sample ticks to the case's clock (0 = its first op's tick).
  for (const s of samples) s.tick -= base;
  for (const e of events) e.tick -= base;
  for (const r of reports) r.tick -= base;
  for (const o of outcomes) o.tick -= base;
  return { case: c, samples, room: roomLog, lost: link.lost, events, reports, outcomes, adopting: opts.reports !== false, reruns };
}

// ---- the property ----

/** A split: consecutive page samples (alive, compared) whose stance after their last command differs from the room's after it. */
export interface Split { from: number; to: number; length: number; page: string; room: string; taps: number }

/**
 * The page's stance after its last command against the room's after the same command, frame by frame; each run of
 * consecutive disagreeing samples is a split. Skipped (neither agreeing nor not): a sample dead on either side, or one
 * whose command the room never ran (a lost number) or has not logged.
 */
export function splits(r: TwinRun): Split[] {
  const out: Split[] = [];
  let open: Split | null = null;
  for (const s of r.samples) {
    const ra = r.room.get(roomKey(s.seat, s.taps));
    if (!ra || s.dead || !ra.alive || r.lost.has(s.taps)) continue;
    if (s.stance !== ra.stance) {
      if (open) { open.to = s.tick; open.length = open.to - open.from + 1; }
      else open = { from: s.tick, to: s.tick, length: 1, page: s.stance, room: ra.stance, taps: s.taps };
    } else if (open) { out.push(open); open = null; }
  }
  if (open) out.push(open);
  return out;
}

/**
 * PART 1's lasting test: a split longer than every transient the generator's link can make. The longest delay-driven
 * disagreement is a knock heard a down-delay late (at most 12 ticks), or a press the room runs an up-delay late -- never
 * past the two delays' sum (24) and a frame (3); `TWIN_LASTING_TICKS` (90, 1.5 s) clears that by far, and the quiet tail
 * (`TWIN_TAIL_TICKS`) leaves a split nothing corrects longer than it.
 */
export const TWIN_LASTING_TICKS = 90;
/**
 * A fault: a split whose live stretch outlasts P-BOUND's N (`boundViolations`). With no report heard (the release
 * branch's room, or `reports: false`), nothing ends a split but a later press or spawn, so this is the split no link
 * transient explains; with the report, it is P-BOUND broken. (Was: longer than `TWIN_LASTING_TICKS`, which missed the
 * splits a later press ended inside 90 ticks -- the hub's run of 2026-12-15, seeds 18 and 25: 49-65 ticks.)
 */
export function lasting(r: TwinRun): Split | null {
  return boundViolations(r, r.adopting ? boundOf(r.case) : boundOf(r.case, TWIN_FAULT_PERIOD_TICKS))[0] ?? null;
}
/**
 * The period the release branch's fault test counts in (no report heard, so no report period applies): the design's 8
 * ticks, the one the acceptance's four ways were found and pinned at -- kept when the shipped rate became two a second
 * (`OWN_POSTURE_REPORTS_PER_SECOND_ADAPTATION`, 30 ticks), so a split the release branch never ends stays a fault at the
 * same length it was found at.
 */
export const TWIN_FAULT_PERIOD_TICKS = 8;

/**
 * P-BOUND (lane-stance PART 3; the brief's property, the design's section 6 with its review's 4.3 terms): with the room's
 * posture report heard and adopted (`WalkMode.reconcilePosture`), every split ends within N ticks of its start or of the
 * end of the last skip state inside it. N, named, from the review's terms, for a run whose largest up-link delay is
 * `up`, whose largest room-to-page delay is `down` (the jitter's `down + j` included) and R the report period
 * (`OWN_POSTURE_REPORT_TICKS_ADAPTATION`):
 *   up + F            the split's first command reaches the room and runs (F = 3: a page frame's ticks, the multi-tick frame);
 *   + R + down        the first report acking it (a change goes at once, else the next period) reaches the page;
 *   + R               the debounce's second report, with a higher number;
 *   + R               the jitter's crossing (a later report heard first restarts the debounce) or a deferral after a knock
 *                     laid at once (`canReplay`: the next report past it);
 *   + 1               the sample after the adoption.
 * So N = up + down + F + 3R + 1 (at the generator's largest delays, 12 and 12 + 4: 60 ticks, one second). The skip states,
 * where the walk rightly waits and the count restarts after them: either body dead; a traversal move on the page (the
 * guard against rewinding through one, change 1); the room's body under a clip (change 3: waited out, never ended); the
 * round over on the page's own knowledge (no adoption until the next round's spawn: the review of 8eb8652866, finding 7);
 * and, read from the walk's own answer, a take in flight, no replay possible, or the cap.
 */
export const TWIN_FRAME_TICKS = 3;
export function boundOf(c: TwinCase, period: number = OWN_POSTURE_REPORT_TICKS_ADAPTATION): number {
  let up = c.up ?? 0, down = c.down ?? 0;
  for (const o of c.ops) {
    if (o.op.t === 'delay') { up = Math.max(up, o.op.up); down = Math.max(down, o.op.down); }
    if (o.op.t === 'jitter') down = Math.max(down, o.op.down + o.op.j);
  }
  return up + down + TWIN_FRAME_TICKS + 3 * period + 1;
}
const WAITS = new Set(['take in flight', 'no replay', 'capped']);
/** A split's longest stretch outside the skip states (`boundOf`'s), in ticks. */
export function liveLength(r: TwinRun, sp: Split): number {
  let longest = 0, from: number | null = null;
  for (const s of r.samples) {
    if (s.tick < sp.from || s.tick > sp.to) continue;
    const ra = r.room.get(roomKey(s.seat, s.taps));
    // `over`: the round's end heard by the page (`NetClient.roundIsOver`), where it adopts nothing until the next round's
    // spawn stands both bodies (the review of record of 8eb8652866, finding 7) -- a skip state only where the page adopts:
    // on the release branch's room (no report) the round screens' split is the known way 'round' the acceptance finds.
    // `held`: with the report, the walk waits on the report's own clip (`room clip`); without one (the release branch's room)
    // the narrower transition clip the acceptance's ways were pinned under (`RoomAfter.inTransition`).
    const held = ra && (r.adopting ? ra.held : ra.inTransition);
    const skip = s.dead || !ra || !ra.alive || held || s.moving || (r.adopting && s.over) || (s.outcome !== null && WAITS.has(s.outcome));
    if (skip) { from = null; continue; }
    from ??= s.tick;
    longest = Math.max(longest, s.tick - from + 1);
  }
  return longest;
}
/**
 * The traversal's splits: consecutive samples whose move state (busy, posed or peeking) differs from the room's after the
 * same command (the oracle's `moving`) -- a page dropped off a ladder the room is on, a dive cut short.
 */
export function movingSplits(r: TwinRun): Split[] {
  const out: Split[] = [];
  let open: Split | null = null;
  for (const s of r.samples) {
    const ra = r.room.get(roomKey(s.seat, s.taps));
    if (!ra || s.dead || !ra.alive || r.lost.has(s.taps)) continue;
    if (s.moving !== ra.moving) {
      if (open) { open.to = s.tick; open.length = open.to - open.from + 1; }
      else open = { from: s.tick, to: s.tick, length: 1, page: s.moving ? 'moving' : 'still', room: ra.moving ? 'moving' : 'still', taps: s.taps };
    } else if (open) { out.push(open); open = null; }
  }
  if (open) out.push(open);
  return out;
}
/**
 * The adoption property (the review of 8eb8652866, finding 2): an adoption must never make a right page wrong, nor leave a
 * wrong one wrong -- at an adoption's tick and the next, the page's stance word and its traversal's state agree with the
 * room's after the same command. P-BOUND cannot see this (the split an adoption began, or kept going by erasing a press,
 * can sit inside its skip states); this reads the samples at those two ticks alone. A sample skipped there (dead, no
 * command of the room's) is not compared, nor one whose command follows a spawn or a knock the room laid after the
 * adopted command A and the page has not heard yet (`spawn after N` / `knock after N`, A < N <= the sample's command,
 * heard after the sample): the page adopts what the room reported of A and cannot know of a later event in flight (the
 * report generator's seed 43: a placed spawn after A stood the room four ticks before the page heard it), nor one whose
 * command follows a command after A the room never ran (`TwinRun.lost`: the re-run replays the page's own lost press,
 * which the page cannot know was lost -- the crossing case's seeds 9009, 9041 and 9042 at a 30-tick period), and P-BOUND
 * bounds that split's life.
 */
export function adoptionSplits(r: TwinRun): { adoptedAt: number; tick: number; kind: 'stance' | 'moving'; page: string; room: string; taps: number }[] {
  const out: { adoptedAt: number; tick: number; kind: 'stance' | 'moving'; page: string; room: string; taps: number }[] = [];
  for (const o of r.outcomes) {
    if (o.outcome !== 'adopted') continue;
    for (const s of r.samples) {
      if (s.tick !== o.tick && s.tick !== o.tick + 1) continue;
      const ra = r.room.get(roomKey(s.seat, s.taps));
      if (!ra || s.dead || !ra.alive || r.lost.has(s.taps)) continue;
      const inFlight = r.events.some((e) => {
        const m = /^(spawn|knock) after (\d+)/.exec(e.what);
        return m !== null && e.tick > s.tick && Number(m[2]) > o.seq && Number(m[2]) <= s.taps;
      });
      if (inFlight || [...r.lost].some((q) => q > o.seq && q <= s.taps)) continue;
      if (s.stance !== ra.stance) out.push({ adoptedAt: o.tick, tick: s.tick, kind: 'stance', page: s.stance, room: ra.stance, taps: s.taps });
      if (s.moving !== ra.moving) out.push({ adoptedAt: o.tick, tick: s.tick, kind: 'moving', page: s.moving ? 'moving' : 'still', room: ra.moving ? 'moving' : 'still', taps: s.taps });
    }
  }
  return out;
}
/** The splits that break P-BOUND (`boundOf`), with their stretch. */
export function boundViolations(r: TwinRun, n = boundOf(r.case)): (Split & { live: number; bound: number })[] {
  return splits(r).map((sp) => ({ ...sp, live: liveLength(r, sp), bound: n })).filter((sp) => sp.live > n);
}

/**
 * The way a split came about, read off the run itself -- what the page heard or did just before the split's first
 * sample -- so a case is named by its mechanism, not by the ops it happens to hold. In order: a rebind; a drop and
 * reconnect (a resume); a spawn heard (a respawn, a round's start, a placed spawn: a press pending across it); the round
 * screens (between a `roundOver` heard and the next `roundStart`); a knock heard (a rewind between a press and its tick);
 * a command the room never ran (a lost press); a turret take or release; else a press (the yaw at the wall's end).
 */
export type Way = 'rebind' | 'resume' | 'respawn' | 'round' | 'rewind' | 'lost' | 'turret' | 'yaw' | 'other';
export function wayOfRun(r: TwinRun, split: Split): Way {
  const at = split.from;
  const heard = (what: RegExp, window: number): boolean => r.events.some((e) => what.test(e.what) && e.tick <= at && at - e.tick <= window);
  if (heard(/^rebind/, 15)) return 'rebind';
  if (heard(/^(drop|reconnect|resume)/, 45)) return 'resume';
  if (heard(/^spawn after/, 15)) return 'respawn';
  const over = r.events.filter((e) => e.what === 'roundOver' && e.tick <= at).at(-1);
  if (over && !r.events.some((e) => e.what === 'roundStart' && e.tick > over.tick && e.tick <= at)) return 'round';
  if (heard(/^knock after/, 15)) return 'rewind';
  if ([...r.lost].some((q) => q <= split.taps && split.taps - q <= 20)) return 'lost';
  const opBefore = (ts: readonly Op['t'][], window: number): boolean => r.case.ops.some((o) => ts.includes(o.op.t) && o.at <= at && at - o.at <= window);
  if (opBefore(['take', 'release'], 60)) return 'turret';
  if (opBefore(['press'], 40)) return 'yaw';
  return 'other';
}

/** Whether a case fails (a lasting split) and how. */
export async function failing(c: TwinCase, opts: { reports?: boolean } = {}): Promise<{ way: Way; split: Split; run: TwinRun } | null> {
  const r = await runTwin(c, opts);
  const split = lasting(r);
  return split ? { way: wayOfRun(r, split), split, run: r } : null;
}

/**
 * The greedy shrinker: halves, quarters, ... then single ops removed while the case still fails the same way (the smaller
 * case's first lasting split read as `want`); then the run's length cut to the last op kept.
 */
export async function shrink(c: TwinCase, want: Way, opts: { reports?: boolean } = {}): Promise<TwinCase> {
  return shrinkBy(c, async (x) => (await failing(x, opts))?.way === want);
}
/** The same greedy shrinker, keeping a removal while `still` holds of the smaller case. */
export async function shrinkBy(c: TwinCase, still: (x: TwinCase) => Promise<boolean>): Promise<TwinCase> {
  let best = c;
  for (let size = Math.max(1, Math.floor(best.ops.length / 2)); size >= 1; size = Math.floor(size / 2)) {
    for (let i = 0; i < best.ops.length;) {
      const ops = [...best.ops.slice(0, i), ...best.ops.slice(i + size)];
      const x = { ...best, ops };
      if (ops.length < best.ops.length && await still(x)) best = x; else i += size;
    }
    if (size === 1) break;
  }
  const last = best.ops.reduce((m, o) => Math.max(m, o.at), 0);
  const cut = { ...best, ticks: Math.max(1, last + 1) };
  return await still(cut) ? cut : best;
}
