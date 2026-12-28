import { CROSSROADS_XMAS_REVISION } from '@s2u/archive/mapNames';
import { seatKeptInThisUnload } from '../seatKeep';
import { decodeSnapshot, encodeCommands, frameKind } from './codec';
import { shortTurn, wrapYaw } from '../yaw';
import type { Knock } from './blast';
import { LookGate, LookLog, OPEN_LOOK_CONTEXT } from './lookGate';
import {
  BodyFlag, BUILT_AT_PATTERN, Button, COMMAND_REDUNDANCY, epochNewer, Frame, INTERP_DELAY_MS, partHealthOf, partHealthWire, PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ,
  type BodyState, type ClientEvent, type CombatReport, type Command, type CraneWire, type DoorWire, type EnvWire, type OwnPosture, type PageKind, type Role, type Rules, type ServerEvent, type Snapshot, type Team,
} from './protocol';
import type { WorldState } from '../worldState';
import type { GameType } from '@s2u/scene';
import { decodeVoiceDown, type VoiceDown } from './voiceWire';
import { sealKey, unsealFrame } from './seal';   // THE SNAPSHOT SEAL, a browser adaptation
import { PlayoutClock } from './playoutClock';
import { spawnAlpha } from './deaths';                   // LATER 1843: the own body's alpha at its death
import { CommandClock } from './commandClock';
import { SeatToldBoard } from './seatTold';
import { SeatClanBoard } from './seatClans';
import { equipmentLimit } from '../equipmentLimit';
import { NO_BANS, roomBans, type RoomBans } from '../roomBans';
import { markLoad } from '../loadMarks';
import { viewerBuiltAt, viewerRev } from '../revision';
import { pageLightweightMatch } from '../lightweightMatchOptIn';   // LATER 2031: the hello's page kind (an instrument)
import { StallMeter } from './stallMeter';
import { doorRoutes, type DoorRoutes } from './doorRoute';
import { checkDoorRoute } from '../doorPing';
import type { SeenBody } from '../ladderSight';
import type { PageShot, PageShotReport } from './shotLedger';   // SHOT-LEDGER, an adaptation (B-16; it never changes the game)
import { noteHeard } from './keptEvents';

/** NCW-8 (`NetClient.beginFrame`): a command frame held for its frame's end, and its newest command's number. */
type HeldOut = { frame: Uint8Array; cmd: number };

/**
 * The page's end of the match (web sprint 3, M4; W3.R8-R10): the socket, the commands numbered and sent every tick
 * with the last `COMMAND_REDUNDANCY` repeated, the prediction checked against each snapshot's own state (smoothed
 * under `SNAP_DISTANCE`, snapped past it), the respawns replayed, the server's clock, and the other players' bodies
 * held `INTERP_DELAY_MS` behind it and drawn between two snapshots. A latency/loss injector (`simulate`) sits under
 * the socket for the tests and the playtest's network matrix (the bar's 0-150 ms, 1-2 % loss).
 */

/** What the net client drives on the page (`./walk` `WalkMode`). */
export interface NetWalk {
  /**
   * The walk's tap: each tick's command, the mover's feet after it and (protocol 11, NET-WIRE) its facing after the
   * look gate (yaw, pitch, degrees) -- what the room's own state is compared with at that command. `sent` is the number
   * of the client's last command (0 on a new client; its count so far on a `rebind`, which never restarts the numbering):
   * the walk's next tick is command `sent + 1`, so a walk that keys anything by command (its look record, the landing's
   * draw) keys it by the number the room acks (NET-WIRE's landing review, F1).
   */
  setNetTap(tap: ((cmd: Omit<Command, 'seq'>, feet: [number, number, number], facing?: readonly [number, number]) => void) | null, sent?: number): void;
  /**
   * R4-LADDER head 2 (`ServerEvent` `climbOk`; head 2's review F1): the room granted this page's ladder request -- taken on
   * the walk's next command (`../walk` `WalkMode.climbGranted`). Called by this client for every page that drives a walk
   * through it (the main page's and the Xbox Lite page's alike), never by a page's own handler. Absent: no ladder grants.
   */
  climbGranted?(ladder: number, seq: number): void;
  /**
   * R4-LADDER head 2's review F4 (`../ladderSight`, the main controller's R2836: no new wire): the bodies this client
   * draws at the command the walk is making (`NetClient.ladderSeen`), for its ladder's one-SEAL count; null when the
   * client stops. Given by this client to every page's walk (the main page's and the Xbox Lite page's alike). Absent: no count.
   */
  setLadderSight?(seen: ((seq: number) => readonly SeenBody[]) | null): void;
  /**
   * `told` (L208): a spawn the room told -- with `seed`, the page seeds there and runs the room's first frame; without, it
   * adopts the body at `at`. Absent, a page-initiated spawn seeds at `at` and runs its frame.
   */
  respawn(at: readonly [number, number, number], yaw: number, replay?: readonly Command[], told?: { seed?: readonly [number, number, number] }): boolean;
  /**
   * LATER 498: whether the walk has ground to stand a mover on (`WalkMode.grounded`). A walk without (a map with no
   * ground, a test's) refuses every respawn; its spawn is not held (`NetClient.spawned`), as before LATER 496. Absent: true.
   */
  grounded?(): boolean;
  /**
   * A correction from the room: the mover moved by (dx, dy, dz) now -- found at the room's snapshot acking command `ack`
   * (LATER 528: `WalkMode` lays no correction found at or past a send-time turret take's M on its record before M; the
   * predictions there were the hold's). A walk may ignore `ack`.
   */
  nudge(dx: number, dy: number, dz: number, ack?: number): void;
  /**
   * R0004-MOVER row 2 (e), the third delta of 8abc30cf08 (OT.R27): the correction this client has yet to lay -- the sum
   * of its `nudge` installments still to come -- told whenever it changes: heard (merged with one still being spread),
   * before each installment is laid (the remainder after it), and zero wherever the client drops it (a respawn, a
   * placing, a resume, a reseat, a replay's drop of LATER 528) or gives the walk back (`release`). The walk judges its
   * predicted floor contact where the whole will leave the feet and holds a rise to a floor above for it, so every
   * correction is spread (`../walk` `WalkMode.correctionPending`).
   */
  correctionPending?(dx: number, dy: number, dz: number): void;
  /**
   * The third delta's reds at fc7629e346 (OT.R27): the part of the pending rise the walk laid itself since last asked
   * (its own step onto the floor the correction carries it to), handed over once (`../walk`
   * `WalkMode.correctionRiseTaken`); the client lays only the rest (`absorbRise`). Absent: zero.
   */
  correctionRiseTaken?(): number;
  /**
   * CORRECTION-BLOCKED-CONVERGES (OT.R27): whether the body was grounded and in no motion of its own -- not in the air, no
   * action, slide, foot-plant step or traversal -- on every command from `from` to `to` (`../walk` `WalkMode.stillOver`,
   * from the states it keeps per command); false when any of them is not kept. Absent: false (nothing is laid whole).
   */
  stillOver?(from: number, to: number): boolean;
  /**
   * The second reader of d2af430fb1, (1) (OT.R27): every acknowledged command heard, told with the room's feet `room` there
   * and this page's prediction `page` there -- like with like -- so the walk sets aside a predicted floor contact the
   * room's body did not have at that command, and lays it back at a later one the room had crossed by (`../walk`
   * `WalkMode.correctionRoomAt`). Absent: nothing judged.
   */
  correctionRoomAt?(room: readonly [number, number, number], page: readonly [number, number, number]): void;
  /**
   * CORRECTION-UNDER-FLOOR (a browser adaptation, OT.R27): the walk's mover stood on the floor at the room's feet `at` in
   * place of a correction's translation, when at the acked command it stood at `was` -- a place recorded only while it
   * was in the air over a column with no floor it could land on (`fallMark`, asked as that command was recorded) --
   * under the room's body, it is still the body that record was taken from (`mark`), and it is still in the air over no
   * floor now; false, and nothing moved, otherwise (`RESEAT_ERROR`; `WalkMode.reseat`). Absent: the walk takes the
   * correction as it comes.
   */
  reseat?(at: readonly [number, number, number], was: readonly [number, number, number], mark: number): boolean;
  /**
   * CORRECTION-UNDER-FLOOR: null unless the walk's mover is, NOW, in the air over a column with no floor it could land
   * on (`WalkMode.overNoFloor`); then the walk's MARK of the body it holds -- a number the walk changes wherever it makes
   * or places a mover (a spawn, a resume, a teleport, a new ground, a stand), and no two walks share. Asked once as each
   * command is recorded: the finding is of the ground of that moment (the readers' finding 2), and the record can stand
   * only the body it was taken from, whatever boundary lies between (round 3: the client need not know them all).
   * Absent: no command carries the evidence, and `reseat` is never asked.
   */
  fallMark?(): number | null;
  /**
   * Protocol 11 (NET-WIRE): a facing correction from the room -- the mover turned by (dyaw, dpitch) degrees now, where
   * the look gate's next step starts (`./lookGate`). Absent: the walk takes none.
   */
  nudgeFacing?(dyaw: number, dpitch: number): void;
  /**
   * NET-WIRE's independent review (research 224 §4): the room's facing after command `ack` laid on the mover and every
   * later command's look REPLAYED through the look gate from it (`LookLog.replay`, the gate's own steps as recorded):
   * the facing after each replayed command by seq, or null when the walk holds no record from `ack` (then the client
   * replays its own shadow of the gate and turns the walk by `nudgeFacing`; one offset only as the last resort). The
   * page's real walk (`WalkMode`) and a `MoverSim` page (`MoverSim.replayLook`) have it.
   */
  reconcileFacing?(ack: number, facing: { yaw: number; pitch: number }): Map<number, [number, number]> | null;
  setLocked(on: boolean): void;
  /**
   * A blast's knock on the prediction (`./blast` `applyKnock`), as the server laid it on its mover after command
   * `after`. When the walk replays from that command it calls `replayed` with it (the predictions after it are the run's).
   */
  knock?(knock: Knock, after?: number, replayed?: (after: number) => void): boolean;
  /**
   * lane-stance PART 3 (`../walk` `POSTURE_RECONCILE_ADAPTATION`): the room's own posture after a command (`ownPosture`),
   * compared with the walk's after the same command and, where they differ, adopted; `replayed` hears the command the
   * walk re-ran from. Returns what it did (`'adopted'`, `'capped'`, a skip's reason). Absent (an older walk): ignored.
   */
  reconcilePosture?(report: OwnPosture, replayed?: (after: number) => void, hurt?: boolean): string;
  /**
   * Dead as the server has it (`kill` or `deadAtLoad`) until the next `spawn`: the mover's death landing stays down.
   * `fall` (FALL-DEATH-LAND): the kill was the body's own fall (`Walker.diedOfFall`).
   */
  setDead?(on: boolean, opts?: { keepDeath?: boolean; fall?: boolean }): void;
  /**
   * OT.R59 (RECONNECT-GHOST, a labelled adaptation): the seat handed back alive -- the mover stood at `at` facing `yaw`
   * in `posture`, `weapon` in the hand, the launcher `held` (null: none on the body), with no spawn's reset. Absent: the
   * client stands it with `respawn`.
   */
  resume?(at: readonly [number, number, number], yaw: number, posture: 'stand' | 'crouch' | 'prone', weapon: 0 | 1, held: number | null): boolean;
}

export interface Simulate {
  /** One-way delay each way, ms, and its jitter (uniform +-). */
  latencyMs: number; jitterMs?: number;
  /** The share of frames lost each way (commands and snapshots; the JSON events ride a reliable socket). */
  loss?: number;
}

/** A room's map as a page has loaded it: its name, and its light where the welcome names one (day or night). */
const mapKey = (map: string, variant?: string): string => (variant ? `${map}|${variant}` : map);

export interface NetOptions {
  url: string;
  /**
   * LATER 2031 (an instrument with no original, the product track): the page kind the hello names (`./protocol`
   * `PageKind`), read as the hello goes; returning undefined, none (a Forge NPC, not a player's page); absent, a built
   * page's own choice (`pageLightweightMatch`), an unbuilt page none.
   */
  pageKind?: () => PageKind | undefined;
  map: string;
  name: string;
  simulate?: Simulate;
  /** Join as a watcher (the map viewer's Online setting): a spectator that never plays, so the walk is not driven. */
  watch?: boolean;
  /** Protocol 4: the rules of the room to join (the server's default when absent). */
  rules?: Rules;
  /**
   * Protocol 9: the page's character type for each side (its ARMORY choice), read when the hello goes (each socket's,
   * so a rejoin names the types chosen since); absent, the room seats the default (R95.5).
   */
  types?: () => { seal: number; terrorist: number };
  /** The tab's session token for the hello (S2 round 4, `./session`): the room's key for this page's record. */
  session?: string;
  /** The page opens the ARMORY on its seats (web sprint 5; the hello's `armory`, `ARMORY_SEAT_READING`). */
  armory?: boolean;
  /** Whether the page's ARMORY is open as the hello goes (the S3 repair; the hello's `armoryOpen`, with `armory` only). */
  armoryOpen?: () => boolean;
  /**
   * SVC-07a: the game to join (a room-service game the account holds a seat in) and the login's ticket, the session's
   * bearer: the hello's `game` and `ticket` (research 159 §4). Both or neither. SA-6b (`../connectHost`
   * `GAME_DOOR_ADAPTATION`, SA.R22 (6)): a placed game's carries its game `token` in place of the ticket, never both.
   */
  game?: { id: number; ticket: string } | { id: number; token: string };
  /**
   * FG-34 (W19.R6; a browser adaptation with no original): the forge lobby this hello joins -- the protocol's FG-25 field
   * (`./protocol` hello `forge`): the lobby's id and, on the creator's page only, the create's host ticket. Present, the
   * hello names no `game` (a forge lobby is not a room-service game) and carries `forgeAccount` as its own `ticket`.
   * LATER 275 (SA-7i's page half, `../forge/lobbyClient` `askForgeSeat`): a lobby central placed on a host is joined at
   * that host's door with central's forge token -- `{ id, token }`: the hello carries `forge: { id }` and the `token`,
   * never a `forge.ticket` nor a `ticket` (`forgeAccount` is ignored with it). The token is one per entry (it lives 60 s):
   * a lobby socket is never reopened with these options (`ForgeLobbySession` ends at any close; the match's reconnect,
   * `../netPage`, names no `forge`), and a reconnect would need a fresh token.
   */
  forge?: { id: string; ticket?: string } | { id: string; token: string };
  /**
   * SA-7h S5 (`../connectHost` `ROOM_DOOR_ADAPTATION`): a host-run standing room's seat -- the hello carries the room
   * pass's `token` with the map and the rules; no `ticket`, no `game`. Not with `game` or `forge`.
   */
  room?: { token: string };
  /**
   * FG-34: the account's login ticket a forge hello carries as the hello's own `ticket` (a signed-in seat's name); absent
   * or null, the page is the lobby's guest (FG.R21, `Guest-<n>`). Read only with `forge`, and never with its token form
   * (LATER 275: the token names the seat's account).
   */
  forgeAccount?: string | null;
  random?: () => number;
  /** A socket for the tests (a `WebSocket`-alike); the page's own by default. */
  socket?: (url: string) => WebSocketLike;
  /**
   * The door relay (`./doorRoute`; product track, an adaptation): whether a door is dialled direct or through the
   * page's own hostname, and told when a socket closed before it opened. The page's `doorRoutes` by default; the tests' own.
   */
  routes?: DoorRoutes;
  /** The check run when the socket closed before it opened (`../doorPing` `checkDoorRoute` by default; the tests' own). */
  routeCheck?: (dialled: string, routes: DoorRoutes) => Promise<void> | void;
  /**
   * Protocol 10 (MAP-03): the page's world (`../worldState`, on the walk's own hull), which the welcome's and every
   * snapshot's environment are laid on (`applySnapshotWorld`) -- before the snapshot corrects the prediction. Null or
   * absent: the environment is kept (`env`) and laid on nothing.
   */
  world?: () => WorldState | null;
  /**
   * LOW-3 (web research 223 s6): the page's load was already reported on an earlier socket of this page (`NetPage`'s
   * retry carries `loadReported`). That `loaded` may have been lost with the socket before the room read it, so a
   * welcome in any launched phase (`LAUNCHED_PHASES`: the load's hold, a round in any phase; never the lobby's
   * `waiting`) sends it again, under every rule and role (NET-RES.R8, the controller's RC0 ruling). The room owns what
   * follows: a fresh late respawn seat is published dead at load (VRJ-1); a seat already placed, a spectator or a
   * duplicate changes nothing there but the seat's late mark.
   * WHICH load: the map it was, with its light (`mapKey`), and said only to a room that plays that one. In a game it goes with
   * the lobby's first view: one that sends the page out of the match before (`nextMap`, not launched) is no match this
   * page stands in, though it be the same map again -- the page loads anew there, and says so then (HS-033).
   */
  loaded?: string;
}

/**
 * JOIN_SILENT_READING (MAP-03; research 209 s11): a joiner takes the world as the room has it without its effects -- the
 * welcome's environment (and, under protocol 10, its first snapshot's repeat of it) is applied with the game's
 * `skip_effects` (`WorldState.apply`'s `silent`: no destroy program replayed, no damage dealt); every later change plays
 * its effects. Protocol 11 (NET-WIRE) names the environment only when it changed, so a snapshot after the welcome either
 * repeats nothing or carries a later change. [reading: the original
 * replays every non-zero valve to a joiner (`FUN_002b4440` D:L156767, research 92 s1); whether that replay runs its
 * sequences' sounds and effects or only their end state is not traced. Research 209 s11.]
 * Traced further 2026-12-19 (lane MAPS; research 174 s11.7; reading, pending review): the replay is the press's own
 * message (`FUN_002bb5b0` D:L160626, sent to the joiner alone), for each action flagged +0x3f bit 0 whose valve is
 * non-zero (D:L156776-156778); the joiner's handler `FUN_002bb310` runs the action's use, `FUN_002b44e0`, at once
 * (D:L160543) when its game is ready (+0x113 == 3, +0xda set; D:L160523-160524), else parks it in sixteen slots
 * (D:L160582) until `FUN_002bb0c0` marks the game ready and replays them (D:L160398-160401). So the original's joiner
 * re-runs such an action's program from its start; whether `skip_effects` silences that run is still untraced. So this
 * reading is right only where those valves stay 0 (MP73's radios through a strike, on the port's runner of the disc);
 * for an action left non-zero (MP62's and MP82's radios after their use) the original's joiner re-runs it. The cure is
 * LATER 3100 (JOINER-REPLAY-NONZERO-VALVE-ACTIONS; the main controller's choice between readings, in favour of the
 * trace), built after the protocol 24 head lands.
 */
export const JOIN_SILENT_READING = true;

/**
 * Lays a snapshot's (or a welcome's) environment on the page's world -- the one call the page makes before its
 * prediction is corrected or replayed (research 175 s7, 198 WP2: "apply geometry before movement correction/replay"),
 * so the page's mover meets the room's geometry within one snapshot (ruling PF.R12, `SHOT_GEOMETRY_LIVE_READING`:
 * the room resolves against its present world, as `FUN_003c9b70` walks the live world). The whole difference each time (`WorldState.applyWire`). The round
 * epoch is the caller's to check (`NetClient`).
 */
export function applySnapshotWorld(snap: { env?: EnvWire }, world: WorldState, silent: boolean): boolean {
  if (!snap.env) return false;
  world.applyWire(snap.env, silent);
  return true;
}

/**
 * V13-3c (`SCENE_DEATH_ON_WIRE_READING` 'targetOffOrTold', `../worldState`): a death the room told (`sceneDeath`) laid
 * on the page's world -- the record spent and, unless `silent` (a joiner's, `JOIN_SILENT_READING`), its death run for
 * presentation (PF.R26). The round epoch is the caller's to check (`NetClient`). False when it was spent already.
 */
export function applySceneDeath(ev: { id: number }, world: WorldState, silent: boolean): boolean {
  return Number.isInteger(ev.id) && world.takeDeath(ev.id, silent);
}

/**
 * NET-WIRE's review: whether world revision `a` is later than `b` on the wire's 32 bits (a serial-number comparison, as
 * `epochNewer` on 16: a wrap is later).
 */
export function revisionNewer(a: number, b: number): boolean {
  const d = (a - b) >>> 0;
  return d !== 0 && d < 0x80000000;
}

/** NET-WIRE's independent review: whether environment `a` is later than `b` -- a later round, or a later revision of one. */
export function envNewer(a: Pick<EnvWire, 'epoch' | 'revision'>, b: Pick<EnvWire, 'epoch' | 'revision'>): boolean {
  if (epochNewer(a.epoch, b.epoch)) return true;
  return (a.epoch & 0xffff) === (b.epoch & 0xffff) && revisionNewer(a.revision, b.revision);
}

export interface WebSocketLike {
  binaryType: string;
  readyState: number;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number; reason: string }) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

/** The others are drawn this far behind the server (`./protocol`'s, since NCW-2 B-bound: the room's rewind cap counts it). */
export { INTERP_DELAY_MS };
/** A prediction error past this (units) is snapped at once; under it, spread over `SMOOTH_TICKS` (bar 1: never snapped otherwise). */
export const SNAP_DISTANCE = 24;
/** An error under this is float noise, not a correction. */
export const CORRECTION_FLOOR = 0.001;
/** Ticks over which a small correction is spread (100 ms). */
export const SMOOTH_TICKS = 6;
/**
 * The guarantee (a correction always converges; a browser adaptation, OT.R27, no original; the room never lays one): when
 * the room's first measurement past a spread's last installment still finds the page this far (units) from its feet, and
 * the page made no move of its own meanwhile, the walk took the spread back (its walls, its own pick) and spreading again
 * would be taken back again: the remainder is laid whole (`judgeSpread`). A quarter unit: well under a body's radius (3.5)
 * and over the walls' and picks' rounding.
 */
export const CORRECTION_BLOCKED_EPSILON_ADAPTATION = 0.25;
/**
 * CORRECTION-BLOCKED-CONVERGES's gate (the review of 2c31f6550e, C1; a browser adaptation, OT.R27): a whole lay is exact
 * only while the ROOM's body rests -- its feet at the ack are its feet now -- so it is made only when the room's own state
 * in every snapshot acking a command from the spread's start to the deciding ack shows the same feet, within this
 * (units), and no velocity. Whatever moves the room's body (a contact's push, a door, a knock, a clip, a slide, a fall)
 * shows there, whether or not the page's walk knows it as a motion of its own.
 */
export const CORRECTION_ROOM_REST_EPSILON_ADAPTATION = 0.01;
/**
 * The gate's span: at least this many of the room's snapshots acking from the spread's start to the deciding ack (the
 * deciding one with them). At 30 snapshots a second acking every other command, the `SMOOTH_TICKS` + 1 commands from a
 * spread's start to its judgement hold about four; two is the floor below which the room's rest is not measured at all.
 */
export const CORRECTION_ROOM_REST_SNAPSHOTS_ADAPTATION = 2;
/**
 * CORRECTION-UNDER-FLOOR (a page policy with no original, like `SNAP_DISTANCE`; OT.R27: the port's own netcode): a
 * prediction error of this size or more (units), at a snapshot where the room's own body has no vertical speed, asks
 * the walk whether its mover was falling over no floor at that acked command and still is (`NetWalk.reseat`) -- a fall
 * the room's body is not making, which no translation ends. Under it the page and the room agree to within a correction's noise, and a body in the air over
 * a column with no face (a hull's floorless strip, crossed in flight by both movers alike) is left to its own rule
 * (AIR-PROBE). The field case's error at its first snapshots was 2 to 8 u.
 */
export const RESEAT_ERROR = 1;
/**
 * Protocol 11 (NET-WIRE; research 224 §4): a facing error under this many degrees is the float32's noise (3e-5 on a yaw
 * near 360), not a correction. A page policy with no original, like `CORRECTION_FLOOR`.
 */
export const FACING_FLOOR_DEG = 0.001;
/**
 * The socket a constructor that threw leaves behind (closed, `readyState` 3): nothing is sent on it, closing it is a
 * no-op, and the client reads 'closed', so `NetPage` backs off and retries as after a refused connect.
 */
const deadSocket = (): WebSocketLike => ({
  binaryType: 'arraybuffer', readyState: 3,
  send: () => undefined, close: () => undefined,
  onopen: null, onclose: null, onmessage: null, onerror: null,
});

/**
 * The combat reports the page keeps (INT.R5, research 127 §5; ported from Chris's browser-beta-v5,
 * chris/browser-beta-integration d578f347: his `client.ts` ring of 1024): the last this many `combat` events a room with
 * the option on sent, for the playtest report. A page policy of a playtest instrument with no original, not a game value.
 */
export const COMBAT_REPORT_RING = 1024;

/**
 * LATER 876, the review's F5: the longest `why` of a `roundRefused` this page keeps (cut there), and the most distinct
 * reasons it counts (the rest under `other`) -- so a hostile community host cannot grow the report. Page policies of a
 * playtest instrument with no original, not game values; the room's own reasons are short and under twenty-five kinds.
 */
export const REFUSED_WHY_MAX_CHARS = 40;
export const REFUSED_REASONS_MAX = 32;

/** SHOT-LEDGER, an adaptation: a playtest instrument (B-16; it never changes the game) -- what the net client keeps of the page's own rounds. */
export type { PageShot, PageShotReport } from './shotLedger';

/** [adaptation] LATER 876: a round the room told this page it refused (`roundRefused`): its seq, the request and the reason. */
export interface RefusedRound { seq: number; request: 'fire'; why: string }
/** [adaptation] LATER 876: the refused rounds kept (`NetClient.combatReport`'s `refused`). */
export interface RefusedReport { events: RefusedRound[]; dropped: number; byReason: Record<string, number> }

/** Commands kept for replay and reconciliation: 10 s. */
const HISTORY = 10 * TICK_HZ;
/** NET-RES-2a: the welcome's phases of a launched game (its load's hold, a round in any phase) -- not the lobby's 'waiting'. */
const LAUNCHED_PHASES: ReadonlySet<string> = new Set(['loading', 'play', 'expired', 'decided', 'over']);
/** Snapshots kept for the others' interpolation. */
const SNAPSHOTS = 32;

/**
 * A command sent: its prediction (`feet`: the mover's feet plus the correction still to be spread, moved by every later
 * correction), its facing, and `was` -- CORRECTION-UNDER-FLOOR: where the mover itself stood after that command, never
 * moved afterwards (what the page's body really did at that command, for `NetWalk.reseat`'s like-with-like test),
 * kept ONLY when the walk said, as the command was recorded, that the mover was in the air over a column with no floor
 * (`NetWalk.fallMark`: the ground of that moment), with the walk's `mark` of the body it was taken from; null for a
 * command at which it stood or could land, for a dead body's, and for every command of a body that is no longer the
 * mover's (`NetClient.forgetStands`).
 */
/** `view` (R4-LADDER head 2's second review L3): the view tick the command's batch carried, its ladder count's (`ladderSeen`); `body` (CORRECTION-BLOCKED-CONVERGES): the page's own feet as the command was sent (`judgeSpread`). */
interface Sent { cmd: Command; feet: [number, number, number] | null; facing: [number, number] | null; was?: [number, number, number] | null; mark?: number; view?: number; body?: [number, number, number] | null }
interface Received { snap: Snapshot; at: number }

export type NetState = 'connecting' | 'open' | 'closed' | 'refused';

/** The point `f` (0..1) of the way from `a` to `b`. */
export function placeBetween(a: readonly [number, number, number], b: readonly [number, number, number], f: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

export class NetClient {
  id = 0;
  /**
   * OBF-3 (a browser adaptation of the transport): the room's name for this socket's own seat -- its welcome's, then its
   * own `renamed` -- or null before a welcome. The lobby that takes the client back from a match (`GameSocketHost.adopt`)
   * names its seat by it, with `id` (`adoptedWelcome`).
   */
  seatName: string | null = null;
  role: Role = 'spectator';
  team: Team | null = null;
  /** The room's trusted CREATE GAME restriction (research 362 §3); older welcomes mean unrestricted. */
  eqLimit = 0;
  /** ROOM-BANS: the room's bans, from its welcome and its staging pushes (`roomBans`); none until told. */
  bans: RoomBans = NO_BANS;
  /**
   * HUD-ALIVE B (`../hud` `INFO_SESSION_MASTER_READING`): this seat wears the game lobby's host star (its last `gameLobby`
   * word), the stand-in for the original's session master (`DAT_0045a0c0`) -- the info box's "%dm". False before a word.
   */
  sessionMaster = false;
  state: NetState = 'connecting';
  /** The socket's close code as the page heard it (HARD-SEAT: a game's seat ended for good, or a drop), null while open. */
  closeCode: number | null = null;
  /**
   * TR-2 (the test room's maps plan, TR.R3; research 307 §2): the refused hello's -- the server's reason and the map the
   * hello named -- or null before a refusal. The frame carries the reason alone (`packages/match/src/server.ts` :918);
   * the map its 4004 'no such map' names in the server's log (`{ map: String(ev.map) }`, :806) is the hello's own
   * (`opts.map`). Read by the page's Online line (`../online` `withRefusalMap`).
   */
  refusal: { reason: string; map: string } | null = null;
  queue = 0;
  /**
   * SEAT_CLAIM_ADAPTATION (no original; `../seatClaim`): the room's last `seats` -- the seats a watcher's claim could take
   * and whether claims are taken -- or null before one (an older room sends none) and once this seat plays.
   */
  seats: { open: number; claim: boolean } | null = null;
  /** SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION: the room holds a seat for this page (`seatComing`) until its `promoted`. */
  seatComing = false;
  /**
   * SEAT_CLAIM_ADAPTATION: the last `promoted` seated a watcher's claim -- from the spectator view or the game lobby --
   * not a queued joiner's turn; whatever the hello's watch said (a game lobby's watcher says none: its watch is the
   * services' join type). The room's word (`promoted.claim`), not this client's memory of its own press: a claim made
   * on an older connection of the page (a reconnect while it waited), or withdrawn as its seat was given, is still one
   * (a fresh review's finding, 2026-11-25).
   */
  seatedByClaim = false;
  /**
   * The hello's watch (`NetClientOptions.watch`) while it holds: a watcher drives no walk. SEAT_CLAIM_ADAPTATION: false
   * from a promotion on (`enterPlay`), the walk tapped as a playing hello's is at its open.
   */
  private watching = false;
  /** Round trip, ms (the last pong). */
  rtt = 0;
  /**
   * Corrections taken: small (smoothed) and snapped, and the largest error seen -- the playtest's numbers; protocol 11's
   * facing corrections and the largest facing error (degrees) beside them.
   */
  readonly corrections = { small: 0, snapped: 0, largest: 0, facing: 0, largestFacing: 0 };
  /**
   * CORRECTION-UNDER-FLOOR: the times the walk's mover was stood at the room's feet in place of a correction
   * (`NetWalk.reseat`); beside `corrections`, whose shape its readers keep.
   */
  reseats = 0;
  /** The guarantee: spreads the room found taken back by the walk, their remainder laid whole (`judgeSpread`); beside `corrections`, whose shape its readers keep. */
  blockedCorrections = 0;
  /**
   * lane-stance PART 3: the room's posture reports the walk adopted (`NetWalk.reconcilePosture`), and those the cap made
   * it wait out; beside `corrections`, whose shape its readers keep (as `reseats`). For playtests.
   */
  readonly postureCorrections = { adopted: 0, capped: 0 };
  private hurtHeard = false;
  /**
   * lane-stance (the review of record of 8eb8652866, finding 7): the round is over on this client's own knowledge -- a
   * `roundOver` heard, its `roundStart` not yet -- when no posture report is passed to the walk: the next round's spawn
   * stands both bodies anyway, and a page that lays no round hold (the lightweight page on this base) would otherwise snap
   * its body, hidden under the screens, up to the cap. Held here, so it does not depend on which page laid a hold.
   * C103-2: also from a welcome under the round screens (`phase: 'over'`), and ended by an `abandoned` (the waiting room).
   */
  private roundOver_ = false;
  /** Whether the round is over on this client's own knowledge (`roundOver` heard, or a welcome under the round screens; the next `roundStart` or an `abandoned` not yet). */
  roundIsOver(): boolean { return this.roundOver_; }
  /** CORRECTION-UNDER-FLOOR: the room's own body's vertical speed at the snapshot being reconciled (`OwnState.vy`); null before one. */
  private ownRise: number | null = null;
  private readonly socket: WebSocketLike;
  private seq = 0;
  /** OBF-20 (the review's F1): the resume's last taunt and communication requests (`requestFloor`). */
  private readonly floors = { taunt: 0, communication: 0 };
  /**
   * OBF-20 (the review's F1): the request a Chat menu's send numbers on from (`../matchTaunts`, `../matchChat`): the
   * room's last taken for this seat as a resume told it, 0 before any -- so a reloaded page's first send is new to the
   * pages that heard the seat's earlier ones.
   */
  requestFloor(kind: 'taunt' | 'communication'): number { return this.floors[kind]; }
  private readonly history: Sent[] = [];
  private readonly snaps: Received[] = [];
  /** INV-SPECTATE fix A: the remote bodies' playout clock, told every snapshot's arrival (`viewTick` reads it). */
  private readonly playout = new PlayoutClock();
  /**
   * PV-4b (the player's-view lane; product track, a browser adaptation with no original -- LATER 735, research 402 s4):
   * the watched body's command clock (`./commandClock`), fed at each snapshot's arrival, the body it is kept for (null:
   * none), and whether `bodies()` draws that body on it (`setCommandClockBody`). Nothing else reads them: `viewTick`,
   * `shownTick`, `drawnAt`, every other body and the commands sent stay on the room's ticks.
   */
  private readonly cmdClock = new CommandClock<BodyState & { spawns?: number }>();
  private cmdBody: number | null = null;
  private cmdDrawn = false;
  private correction: [number, number, number] = [0, 0, 0];
  private correctionTicks = 0;
  /** LATER 528: the command whose snapshot found the correction being spread (the newer, where two were merged). */
  private correctionAck = 0;
  private readonly listeners = new Set<(ev: ServerEvent) => void>();
  /** SVC-07c SEAT-TOLD: each seat's last told rating and medal (the room's `seatTold`, `./seatTold`), for the screens. */
  readonly told = new SeatToldBoard(this);
  /** AD-13: each seat's clan tag as the room last told it (the room's `seatClans`, `./seatClans`), for the speaker line and the game lobby. */
  readonly clans = new SeatClanBoard(this);
  /**
   * AD-14 (C92; research 227 §2.11): the room's last `voiceMembers` -- this socket's own voice channel and its member
   * count, itself included -- for the HUD's number beside the channel icon (`../hudVoice` `voiceCount`); null before the
   * room's first (an older server: the page's estimate stands).
   */
  voiceMembers: { channel: number; members: number } | null = null;
  private readonly random: () => number;
  private lastPing = 0;
  /**
   * Lag read v4 s6 (an operator's instrument, the product track, no original): the page's main-thread stalls between
   * two app pings, fed by this client's own `requestAnimationFrame` loop (absent outside a browser: no loop, no fields).
   */
  private readonly stalls = new StallMeter();
  private stallFrame: number | null = null;
  /** The lag batch review's N1: the `visibilitychange` listener the meter's loop added, removed by `release`. */
  private stallVisibility: (() => void) | null = null;
  private alive = false;
  /** The combat reports kept (`COMBAT_REPORT_RING`, oldest first) and how many were let go: empty unless a room sends them. */
  private readonly combats: CombatReport[] = [];
  private combatsDropped = 0;
  /**
   * [adaptation] LATER 876 (the owner's B2, 2026-11-22: a refused round is told and COUNTED): the rounds the room told
   * this page it refused (`roundRefused`), oldest first, bounded as the combat report (`COMBAT_REPORT_RING`), how many were
   * let go, and every one counted by its reason -- for the playtest report. Nothing in the match reads them.
   */
  private readonly refusals: RefusedRound[] = [];
  private refusalsDropped = 0;
  private readonly refusedBy: Record<string, number> = Object.create(null) as Record<string, number>;
  private refusedReasons = 0;
  /**
   * SHOT-LEDGER, an adaptation: a playtest instrument (B-16; it never changes the game). The page's own expectation of each
   * round it sent (`notePageShot`), oldest first, bounded as the combat report (`COMBAT_REPORT_RING`), how many were let
   * go, and whether the room has sent a combat row naming a seq (`ledgerSeen`: a room speaking the ledger) -- the
   * playtest report is handed them only then. Nothing in the match reads them.
   */
  private readonly pageShots: PageShot[] = [];
  private pageShotsDropped = 0;
  private ledgerSeen = false;
  /**
   * NU-3c (research 321 section 4.2.1): each other seat's six part bytes as the room last sent them (`health`), by seat
   * id -- its side's and, to a spectator, every seat's; a seat's `left` forgets them. Read through `healthOf`.
   */
  private readonly partHealth = new Map<number, readonly number[]>();
  /**
   * THE SNAPSHOT SEAL (`./seal`; a BROWSER ADAPTATION with no original): this socket's key,
   * from the welcome's `seal` nonce; null before a welcome, after one without it (an older room, the loopback), and at
   * each hello. A sealed snapshot is unsealed with it; one heard without it is dropped.
   */
  private sealKey_: Uint32Array | null = null;

  /**
   * LATER 62: the socket's URL (the server or the door it named), for the close report's route (`./closeReport`) -- the
   * one dialled, so a door reached through the relay (`./doorRoute`) is reported as such.
   */
  get url(): string { return this.dialled; }
  /** The URL this socket dialled: `opts.url`, or its door's relay on the page's hostname (`./doorRoute`). */
  private readonly dialled: string;
  /** The socket opened once (a close after it is a drop, never a failed route). */
  private opened = false;

  constructor(private readonly opts: NetOptions, private walk: NetWalk) {
    this.random = opts.random ?? Math.random;
    const factory = opts.socket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    const routes = opts.routes ?? doorRoutes;
    this.dialled = routes.dial(opts.url);
    try {
      this.socket = factory(this.dialled);
    } catch {
      // The WebSocket constructor throws for a bad scheme or a fragment (SyntaxError) and for ws:// from an https page
      // (SecurityError): the connection failed, as a refused one does -- never the page's show() half-way.
      this.socket = deadSocket();
      this.state = 'closed';
      return;
    }
    this.socket.binaryType = 'arraybuffer';
    this.socket.onopen = () => {
      this.opened = true;
      this.state = 'open';
      const types = opts.watch ? undefined : opts.types?.();
      // NCW-10 (an instrument, the product track): the page's build and its build time, last, each only when Vite wrote one
      // (the hello as before otherwise); every hello -- a first connect, a reconnect, a resume -- is this client's open.
      const build = viewerRev();
      const builtAt = viewerBuiltAt();
      // LATER 2031 (an instrument, the product track): the page's engine CHOICE, last, only beside a build (or injected), so
      // an unbuilt page's hello keeps its exact bytes. Never this page's first device-class probe: the front end's mount
      // made it (`../frontEnd` `pageRendererProbe`, GM-XBOX1), and the decision reads the class only on a flag or saved '1'.
      const page = opts.pageKind ? opts.pageKind() : build ? (pageLightweightMatch((globalThis as { location?: { search?: string } }).location?.search) ? 'lite' : 'standard') : undefined;
      // THE SNAPSHOT SEAL (a browser adaptation): `seal: true` after `variants` -- this page reads a sealed snapshot; the
      // key is the welcome's, so none is held from before this hello.
      this.sealKey_ = null;
      this.out(JSON.stringify({
        type: 'hello', version: PROTOCOL_VERSION, name: opts.name, map: opts.map, cranes: true, variants: true, seal: true,
        ...(CROSSROADS_XMAS_REVISION ? { xmasRevision: CROSSROADS_XMAS_REVISION } : {}), ...(opts.watch ? { watch: true } : {}), ...(opts.rules ? { rules: opts.rules } : {}),
        ...(types ? { types: { seal: types.seal, terrorist: types.terrorist } } : {}), ...(opts.session ? { session: opts.session } : {}),
        ...(opts.armory && !opts.watch ? { armory: true, ...(opts.armoryOpen?.() ? { armoryOpen: true } : {}) } : {}),
        ...(opts.room ? { token: opts.room.token } : opts.forge
          ? 'token' in opts.forge ? { forge: { id: opts.forge.id }, token: opts.forge.token }   // LATER 275: a placed lobby, at its door
            : { forge: { id: opts.forge.id, ...(opts.forge.ticket ? { ticket: opts.forge.ticket } : {}) }, ...(opts.forgeAccount ? { ticket: opts.forgeAccount } : {}) }
          : opts.game ? { game: opts.game.id, ...('token' in opts.game ? { token: opts.game.token } : { ticket: opts.game.ticket }) } : {}),
        ...(build ? { build } : {}), ...(BUILT_AT_PATTERN.test(builtAt) ? { builtAt } : {}),
        ...(page ? { page } : {}),
      } satisfies ClientEvent), true);
    };
    this.socket.onclose = (ev) => {
      this.closeCode = typeof ev?.code === 'number' ? ev.code : null;
      // The door relay: closed before it ever opened, and not by the page -- one ping of the door decides whether the
      // host's next attempt takes the other route (a door that answers refused the socket itself: no flip).
      if (!this.opened && !this.left) void (opts.routeCheck ?? checkDoorRoute)(this.dialled, routes);
      if (this.state !== 'refused') this.state = 'closed';
      this.release();
    };
    this.socket.onerror = () => undefined;
    // A socket the page closed (`close`) is heard no more: a frame still on its way would stand or knock the walk the
    // page's next client holds (a map change, 2026-10-01).
    this.socket.onmessage = (ev) => { this.lastHeard = performance.now(); this.delayed(() => { if (!this.left) this.receive(ev.data); }, false); };   // NET-RES-2d: heard
    this.watching = opts.watch === true;
    if (!this.watching) {
      walk.setNetTap((cmd, feet, facing) => this.tick(cmd, feet, facing), this.seq);
      walk.setLocked(true);                                    // until the server stands the mover somewhere
      walk.setLadderSight?.((seq) => this.ladderSeen(seq));    // R4-LADDER head 2's review F4: the drawn climbers
    }
    this.meterFrames();
  }

  /** SEAT_CLAIM_ADAPTATION (`../seatClaim`): a watcher's claim of a seat (`on`), or its withdraw from the queue. */
  seatClaim(on: boolean): void {
    this.send({ type: 'seatClaim', on });
  }

  /**
   * SEAT_CLAIM_ADAPTATION (`../seatClaim`; a service adaptation with no original): a watcher's claim seated it
   * (`promoted`) -- the walk is tapped and locked as a playing hello's is at its open, until the room's spawn stands it.
   * Nothing for a client that never watched, nor one released.
   */
  private enterPlay(): void {
    if (!this.watching || this.released) return;
    this.watching = false;
    this.walk.setNetTap((cmd, feet, facing) => this.tick(cmd, feet, facing), this.seq);
    this.walk.setLocked(true);
    this.walk.setLadderSight?.((seq) => this.ladderSeen(seq)); // R4-LADDER head 2's review F4
  }

  /**
   * Lag read v4 s6 (an operator's instrument, product track, no original): one `StallMeter` frame a page frame,
   * `performance.now()`, until `release`. The lag batch review's N1: a browser pauses a hidden tab's frames, so while
   * the page is not visible (a `document` to ask; none in a worker or node) no frame is counted and the baseline is
   * dropped, and a `visibilitychange` drops it too -- the first visible frame starts fresh, a hidden spell is no stall.
   */
  private meterFrames(): void {
    if (typeof globalThis.requestAnimationFrame !== 'function') return;
    const doc = typeof document !== 'undefined' ? document : null;
    const frame = (): void => {
      if (this.released) { this.stallFrame = null; return; }
      if (doc && doc.visibilityState !== 'visible') this.stalls.reset();
      else this.stalls.frame(performance.now());
      this.stallFrame = globalThis.requestAnimationFrame(frame);
    };
    if (doc && typeof doc.addEventListener === 'function') {
      this.stallVisibility = () => { this.stalls.reset(); };
      doc.addEventListener('visibilitychange', this.stallVisibility);
    }
    this.stallFrame = globalThis.requestAnimationFrame(frame);
  }

  /**
   * The 2 s app ping; lag read v4 s6 (an operator's instrument, product track, no original): with the page's stalls
   * since the last one when measured, and byte for byte the ping as before when not.
   */
  private sendPing(now: number): void {
    this.lastPing = now;
    const stalls = this.stalls.take();
    this.send({ type: 'ping', t: now, ...(stalls ?? {}) });
  }

  /**
   * ONL-18 (web research 166 §1): the client taken on by another walk -- the game lobby's idle walk handed to the
   * match's (`LOBBY_IDLE_WALK_ADAPTATION`, `../gameLobbyHost`) -- on the same socket. The old walk's tap goes; the new
   * one is tapped, locked unless the room has stood the mover, and a spawn the room made meanwhile (the round started
   * during the load) stood on it; the snapshots correct the rest. A watcher drives no walk.
   */
  rebind(walk: NetWalk): void {
    if (walk === this.walk || this.watching || this.released) return;
    // The third reader of 171f8c9fce: nor is the old body's spread laid on the new walk by the next command (`applyCorrection`).
    this.correction = [0, 0, 0]; this.correctionTicks = 0;
    this.tellPending();                                          // the review of e036f3b903, (5): the old walk keeps no pending rise of this client's
    this.walk.setNetTap(null);
    this.walk.setLadderSight?.(null);                            // R4-LADDER head 2's second review FB1: the old walk counts no more
    this.walk = walk;
    this.forgetStands();                                         // CORRECTION-UNDER-FLOOR: another walk's mover is another body (R2123 (1)(a))
    this.judgeAt = null;                                         // (5): nor is the old body's spread judged, on its kept commands or its room states
    this.roomSeen.length = 0;
    walk.setNetTap((cmd, feet, facing) => this.tick(cmd, feet, facing), this.seq);
    walk.setLadderSight?.((seq) => this.ladderSeen(seq));          // FB1: the adopting walk counts the climbers this client draws
    // LATER 498: a spawn the old walk refused (the game lobby's idle walk refuses every one) is stood on the new walk
    // at the spawn's own point (`retrySpawn`), once -- not respawned again below.
    const stood = this.pendingSpawn !== null && this.lastSpawn !== null && (this.retrySpawn(this.lastSpawn.at, this.lastSpawn.seed), this.pendingSpawn === null);
    walk.setLocked(!this.alive);
    if (!this.alive && this.markedDead) this.placeLoadDeath();
    walk.setDead?.(this.markedDead);
    // LATER 498's review F1: the new walk refuses the point (no floor there on the match's map) and has ground: held as
    // `spawned` holds one -- the lobby's idle walk (no ground) held nothing, so the hold is taken here.
    if (this.alive && this.lastSpawn && !stood && !walk.respawn(this.lastSpawn.at, this.lastSpawn.yaw, [], this.lastSpawn.seed ? { seed: this.lastSpawn.seed } : {}) && walk.grounded?.() !== false) {
      this.holdSpawn(this.lastSpawn.yaw, this.lastSpawnAfter);
    }
  }
  /** The room's last spawn of this page's mover (`rebind` stands it on a new walk). */
  private lastSpawn: { at: readonly [number, number, number]; yaw: number; seed?: readonly [number, number, number] } | null = null;

  /** Listens for the server's events (the HUD, the kill lines, the scoreboard); returns the unsubscribe. */
  on(listener: (ev: ServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  send(ev: ClientEvent): void {
    // NCW-8 (b): between a resumed welcome and its resume, an event named at a command is dropped (`resuming`).
    const seq = (ev as { seq?: unknown }).seq;
    if (this.resuming && typeof seq === 'number') return;
    // NCW-8 (`beginFrame`): an event named at a command leaves right after it -- the frame's held commands up to it first.
    const held = this.frameOut?.held;
    if (held && typeof seq === 'number') while (held.length && held[0]!.cmd <= seq) this.out(held.shift()!.frame, false);
    this.out(JSON.stringify(ev), true);
  }

  /**
   * NCW-8 (the netcode wave's B-resync, plan `2026-11-05-netcode-wave.md` section 6; simulation track, reading, pending
   * review): a browser adaptation of the send ORDER only -- the original's console had no wire between its input and its
   * fire (research 193), and no round's naming changes here (LATER 338: a round at its own tick's command; LATER 347: a
   * press's at its press's first). The room decides a round once the command after the one it names has run (`room.ts`
   * `due`) and refuses it `stale` when that command is more than `FIRE_ARRIVAL_JITTER_TICKS` (3) behind the last it ran
   * (`decide`), counting one already past that bound at its arrival (`timed`, `staleFires`); its 3 ticks assume "the page
   * names the command it has just sent" (`room.ts` `FIRE_ARRIVAL_JITTER_TICKS`'s note). A long frame (a hitch, a slow
   * machine: 6 ticks at the frame clamp) sent all its commands in the walk and its rounds after them in the weapon step, so
   * a round named at the frame's first tick left 5 commands behind the newest sent, and a room step between the two was
   * enough to refuse it (`longGap.test.ts`, the first half's "before": 2-5 rounds a second at 10 fps).
   *
   * So a frame (`beginFrame`, from `NetPage.trigger`: the page's frame sets the trigger before the walk builds its
   * commands, `../matchMount` and `../main`) sends its first command at once, as before, and holds the rest; an event
   * named at a command (`send`) first sends the held commands up to and including the one it names, then itself -- so
   * it leaves right after its own command, as at 60 fps -- and the frame's task's end (a microtask) sends what is left,
   * in order. Only commands wait: every event leaves when sent, so the events keep their send order among themselves
   * (LATER 249) and one named at no command is not held. A frame of one tick holds nothing: its wire is unchanged
   * (`longGap.test.ts`'s 60 fps pin, one-tick frames only). A longer frame -- a real 60 fps game's jitter gives two-tick
   * frames -- reorders only so each event follows its own command (`c1 f1 c2`, was `c1 c2 f1`; the room's result the
   * same: `frameSendOrder.test.ts`). A frame begun while the last one's hold still stands (frames run back to
   * back in one task: a test's loop) sends that hold's rest first: the last frame has ended.
   *
   * Optional on the surface (`../replay/replayClient` `NetClientSurface` keeps its modifiers): a replay's client sends
   * nothing, so it has no frame to hold and no resume to wait for (`awaitingResume`).
   */
  beginFrame?(): void {
    const last = this.frameOut;
    if (last) for (const h of last.held.splice(0)) this.out(h.frame, false);
    const hold: { sent: boolean; held: HeldOut[] } = { sent: false, held: [] };
    this.frameOut = hold;
    queueMicrotask(() => {
      if (this.frameOut === hold) this.frameOut = null;
      for (const h of hold.held.splice(0)) this.out(h.frame, false);
    });
  }
  /** NCW-8: the frame's hold (`beginFrame`) -- whether its first command went, and the commands waiting, in order. */
  private frameOut: { sent: boolean; held: HeldOut[] } | null = null;
  /**
   * NCW-8 (b; product track -- the resume is OT.R59's labelled adaptation): a resumed welcome came and its `resume` not
   * yet. The commands this client numbers until then are its own low count, which the room never runs (`resumed` forgets
   * them), so nothing named at one leaves: no command (`tick`), no round, reload, throw or other event with a `seq`
   * (`send`). Dropped, not held: re-named they would claim commands the page never built, and the `resume` lays the
   * room's own magazines, pouch and kit (`../netPage`'s 'resume'), so nothing spent there is owed back.
   */
  private resuming = false;
  /** NCW-8 (b): whether this client waits for its seat's `resume` after a resumed welcome (`resuming`). */
  awaitingResume?(): boolean { return this.resuming; }

  /**
   * SVC-20b-page (web sprint 20, W20.R1): the room's voice frames (`Frame.Voice`, decoded: `./voiceWire` `VoiceDown`) to
   * `listener`; returns the unsubscribe. The page's voice client (`../voice/voiceClient`) takes them through `NetPage`.
   */
  onVoice(listener: (down: VoiceDown) => void): () => void {
    this.voiceListeners.add(listener);
    return () => this.voiceListeners.delete(listener);
  }
  private readonly voiceListeners = new Set<(down: VoiceDown) => void>();
  /** SVC-20b-page: the page's own voice frame (`./voiceWire` `encodeVoiceUp`), lossy as the commands are (W20.R7). */
  sendVoice(frame: Uint8Array): void {
    this.out(frame, false);
  }

  /**
   * ONL-18b (web research 221): the page's loading screen released -- `loaded`, which a launched game's room counts
   * toward round 1 (`FUN_002c4020` D:L165414-165441). On a welcomed socket it goes now; before the welcome it is owed
   * and goes with it (the room ignores an unseated socket's). The caller sends it once a load (`./loadingJoin`).
   */
  reportLoaded(): void {
    this.loadDone = true;
    this.loadDoneOf = this.welcomedKey;
    if (this.welcomed && this.state === 'open') this.sendLoaded();
    else this.loadedOwed = true;
  }
  /** The `loaded` itself. */
  private sendLoaded(): void {
    this.send({ type: 'loaded' });
    markLoad('loaded-sent');                                     // IP3 (`../loadMarks`)
  }
  /**
   * LATER 64: a late seat's load started (its READY in the lobby, `LobbyMatch.start`), told once to a welcomed, open
   * socket (`lateLoad`), so the services keep its late flag across the host's return while the load runs.
   */
  reportLateLoad(): void {
    if (this.lateLoadSent) return;
    if (!this.welcomed || this.state !== 'open') { this.lateLoadOwed = true; return; }   // the review's F4: owed, as `loaded` is
    this.lateLoadSent = true;
    this.send({ type: 'lateLoad' });
  }
  private lateLoadSent = false;
  /** LATER 64's review F4: a `lateLoad` asked before the welcome, sent with it. */
  private lateLoadOwed = false;
  /** LOW-3: whether this page's load has been reported, on this socket or (carried, `NetOptions.loaded`) an earlier one. */
  loadReported(): string | null { return this.loadDone ? this.loadDoneOf ?? mapKey(this.opts.map) : this.opts.loaded ?? null; }
  private loadDone = false;
  /** The map that load was of (`mapKey`); null: reported before any welcome. */
  private loadDoneOf: string | null = null;
  /** The map this socket's welcome named (`mapKey`), null before it. */
  private welcomedKey: string | null = null;
  /** A carried load, this room's map, still to be said: with the lobby's first view (`NetOptions.loaded`). */
  private carriedOwed = false;
  /** ONL-18b: this socket's welcome came; a `loaded` asked before it (`reportLoaded`). */
  private welcomed = false;
  private loadedOwed = false;

  close(): void {
    // OT.R59 (RECONNECT-GHOST step 2): the page's own leave said first, so the room never parks the seat (`bye`) -- unless
    // LATER 896 part 2's "Reload and rejoin" keeps it (`../seatKeep`): that unload's close says nothing, and the room parks it.
    if (!seatKeptInThisUnload()) this.sayBye();
    this.left = true;
    this.told.close();
    this.clans.close();
    this.release();
    this.socket.close(1000, 'left');
  }

  /**
   * OT.R59 (RECONNECT-GHOST step 2; a labelled adaptation): `bye` -- the page leaves on purpose -- sent at once (never
   * through the latency injector, `delayed`: it must reach the room before the close frame), once a socket, and only on
   * an open one. `close` sends it; the page's pagehide sends it early (`NetPage.onPageHideBye`), before anything closes.
   */
  sayBye(): void {
    if (this.byeSent || this.socket.readyState !== 1) return;
    this.byeSent = true;
    this.socket.send(JSON.stringify({ type: 'bye' } satisfies ClientEvent));
  }
  private byeSent = false;

  /** NET-RES-2d (`LINK_SILENCE_MS_ADAPTATION`, the page's): when the server last sent anything on this socket (`performance.now()`). */
  heardAt(): number { return this.lastHeard; }
  private lastHeard = performance.now();

  /**
   * NET-RES-2d (NET-RES.R7, R9): the page gives up on a silent link -- the socket closed as `close` closes it but with no
   * `bye`, so a room that still hears the close holds the seat (its page coming back), as it holds any unannounced close.
   */
  drop(): void {
    this.left = true;
    this.told.close();
    this.clans.close();
    this.release();
    this.socket.close(1000, 'link silent');
  }

  /**
   * The walk given back (its tap off, its lock lifted), once: at the page's `close` or at a close the server or the
   * network made. A socket the page closed answers its `onclose` only after the closing handshake (a browser's; the
   * offline room's a microtask later), by when the page's next client may hold the walk -- a map change, a new Online
   * setting (`main.ts` `connectNet`). That late close must not take the next client's tap: the owner's play test of
   * 2026-10-01 (after a map change each player saw the other frozen at its spawn: the page sent its room nothing).
   */
  private release(): void {
    if (this.released) return;
    this.released = true;
    if (this.correctionTicks > 0) { this.correction = [0, 0, 0]; this.correctionTicks = 0; this.tellPending(); }   // the third delta: none left to lay
    this.judgeAt = null;                                         // the guarantee: and nothing to judge
    if (this.stallFrame !== null && typeof globalThis.cancelAnimationFrame === 'function') globalThis.cancelAnimationFrame(this.stallFrame);
    this.stallFrame = null;
    if (this.stallVisibility && typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.stallVisibility);
    this.stallVisibility = null;
    if (!this.watching) { this.walk.setNetTap(null); this.walk.setLocked(false); }
    // Dead at the close (the server's, a kick, Online off): the walk back alive, as unlocked -- a dead walk keeps the
    // death camera and hides the reticle (`../reticle` `reticleShown`) until a `spawn` no closed match will send.
    if (this.markedDead) { this.markedDead = false; this.walk.setDead?.(false); }
    this.clearDeathTick();
  }
  private released = false;
  /** The walk marked dead (its own `kill` or `deadAtLoad`) until its `spawn` or the close's `release`. */
  private markedDead = false;
  /** Arrival of this seat's load death, kept through the loading screen's event replay (research 322 §5.3). */
  private loadDeathAt: number | null = null;
  deadAtLoadAt(): number | null { return this.loadDeathAt; }
  /**
   * B138 (BTL.R8, run 1): this seat's death on the ROOM's clock -- the newest snapshot's tick heard when its `kill` or
   * `deadAtLoad` came (less the load death's `age`), or, with no snapshot heard yet, the first one's after (`pending`).
   * The room takes the respawn press by its own ticks since the death (`room.ts` `respawnReady`), and its loop drops a
   * stall's ticks (`server.ts` `loop`, LATER 163), so on a loaded host its 5 s can be longer than the page's; the page's
   * ready reads this (`roomSecondsDead`) beside its own clock, so it never shows before the room would take the press.
   */
  private deathTick: number | null = null;
  private deathTickPending = false;
  /** The seconds since this seat's death on the room's ticks as heard (never past the room's at a press sent now); null with no death or no snapshot. */
  roomSecondsDead(): number | null {
    const heard = this.snaps[this.snaps.length - 1]?.snap.tick;
    return this.deathTick === null || heard === undefined ? null : Math.max(0, heard - this.deathTick) / TICK_HZ;
  }
  private markDeathTick(age = 0): void {
    const heard = this.snaps[this.snaps.length - 1]?.snap.tick;
    this.deathTick = heard === undefined ? null : heard - Math.max(0, age);
    this.deathTickPending = heard === undefined;
  }
  private clearDeathTick(): void { this.deathTick = null; this.deathTickPending = false; this.killRedate = false; }
  /**
   * LATER 1843 (atlas LEADS L204): the room's tick this seat's own spawn is dated by (null: a resume that stood an
   * existing body), and the body's alpha when it last died (`deaths.ts` `spawnAlpha`; 1 whole). The spawn and the kill
   * carry no tick. The room sends each inside its tick, before that tick's snapshot (`room.ts` `stepRoom`), so the last
   * snapshot heard before the spawn is never after it; with none heard yet, the welcome's tick (`welcomeTick`: the room's
   * tick at the hello, where `start` spawns the seat in the same call; every later spawn is at it or after; the cure's
   * review of LATER 1843's, finding 2). The kill is dated, until the next snapshot comes, by the newest tick known before
   * it and one snapshot interval more; then (`redateKill`) by the first snapshot heard after it, which is never before it
   * however many were lost between (finding 1): the page's alpha is never under the room's (`room.ts` `deathAlpha`), its
   * ready never early. That holds on an ORDERED stream, the real socket. The latency instrument (`simulate`, `?lag=` with
   * jitter: `delayed`) gives each inbound message its own timer, so a snapshot sent before the kill can arrive after it
   * and date the death early by a tick or a few -- an instrument's error, not the game's.
   */
  private spawnHeard: number | null = null;
  private deathAlpha_ = 1;
  /** The cure's review of LATER 1843's (finding 2): the welcome's `tick`, the room's at this socket's hello. */
  private welcomeTick: number | null = null;
  /** LATER 1843's review (finding 1): the own kill waits for the first snapshot heard after it (`redateKill`). */
  private killRedate = false;
  /** The own body's alpha at its last death (LATER 1843): under 1 when killed inside its spawn's fade-in. */
  deathAlpha(): number { return this.deathAlpha_; }
  /** The newest room tick this socket knows: its newest snapshot's, else the welcome's (null before either). */
  private knownTick(): number | null { return this.snaps[this.snaps.length - 1]?.snap.tick ?? this.welcomeTick; }
  private markDeathAlpha(): void {
    const heard = this.knownTick();
    this.deathAlpha_ = this.spawnHeard === null || heard === null ? 1
      : spawnAlpha((Math.max(0, heard - this.spawnHeard) + Math.round(TICK_HZ / SNAPSHOT_HZ)) / TICK_HZ);
    this.killRedate = true;                                     // with no snapshot heard yet, B138's `deathTickPending` dates the death
  }
  /**
   * LATER 1843's review (finding 1): the first snapshot heard after the own kill, at `heard`, the room's tick of the kill
   * or later. The alpha is taken from it (never lowered: one interval was already counted); the death is dated at
   * `heard` - 1, since a press the page sends on a snapshot at H runs at the room's H + 1 at the earliest -- so its
   * `roomSecondsDead` at H never passes the room's own count at the press. Without a loss this is the old dating's ready.
   */
  private redateKill(heard: number): void {
    this.killRedate = false;
    if (this.deathTick !== null) this.deathTick = Math.max(this.deathTick, heard - 1);
    if (this.spawnHeard !== null) this.deathAlpha_ = Math.max(this.deathAlpha_, spawnAlpha(Math.max(0, heard - this.spawnHeard) / TICK_HZ));
  }
  /** The original's key0/2 transform before the load death, kept across the lobby's idle-walk adoption. */
  private loadDeathPose: { at: readonly [number, number, number]; yaw: number } | null = null;
  private placeLoadDeath(): void {
    const pose = this.loadDeathPose;
    // `resume` places the existing mover without a living spawn/rebuild; the caller marks it dead before any frame.
    if (pose) this.walk.resume?.(pose.at, pose.yaw, 'stand', 0, null);
  }
  /** The page closed this client (`close`): its socket's late frames are not read. */
  private left = false;

  /** The command number of the last tick sent (a round fired in this frame names it). */
  lastSeq(): number {
    return this.seq;
  }

  // ---- up ----

  private tick(partial: Omit<Command, 'seq'>, feet: [number, number, number], facing?: readonly [number, number]): void {
    this.absorbRise();
    const cmd: Command = { ...partial, seq: ++this.seq };
    // The prediction is where the mover is plus the correction still to be spread: the two sum to where it should be,
    // and each step of `applyCorrection` moves the one into the other. The facing is laid at once, so it is as it is.
    const c = this.correction;
    const mark = this.alive ? this.walk.fallMark?.() ?? null : null;   // CORRECTION-UNDER-FLOOR: falling over no floor NOW, and whose body
    // R4-LADDER head 2's review F4: the view tick the walk's ladder count read for this command (`ladderSeen`), so the room
    // reads the snapshot the page did; else the clock now (32-bit, as the wire carries it). Kept with the command (L3).
    const view = this.commandView?.seq === cmd.seq ? this.commandView.tick : Math.fround(this.viewTick());
    this.history.push({
      cmd, feet: this.alive ? [feet[0] + c[0], feet[1] + c[1], feet[2] + c[2]] : null,
      facing: this.alive && facing ? [facing[0], facing[1]] : null,
      was: mark !== null ? [feet[0], feet[1], feet[2]] : null, ...(mark !== null ? { mark } : {}), view,
      body: this.alive ? [feet[0], feet[1], feet[2]] : null,     // CORRECTION-BLOCKED-CONVERGES: the page's own feet here (`judgeSpread`)
    });
    this.shadowStep(cmd, this.alive && facing ? facing : null);
    if (this.history.length > HISTORY) this.history.shift();
    this.applyCorrection();
    if (this.state !== 'open' || this.role !== 'player' || this.resuming) return;
    const batch = this.history.slice(-COMMAND_REDUNDANCY).map((h) => h.cmd);
    const frame = encodeCommands({ viewTick: view, commands: batch });
    // NCW-8 (`beginFrame`): the frame's first command at once, the rest held until an event names them or the task ends.
    if (this.frameOut?.sent) this.frameOut.held.push({ frame, cmd: cmd.seq });
    else { this.out(frame, false); if (this.frameOut) this.frameOut.sent = true; }
    const now = performance.now();
    if (now - this.lastPing > 2000) this.sendPing(now);
  }

  /** LATER 249 (the review's F1): the injector's outbound reliable messages, in send order -- drained by one timer, so a
   * browser's whole-millisecond `setTimeout` cannot let a later one pass an earlier one (TCP's order). */
  private reliableQ: { due: number; run: () => void }[] = [];
  /** LATER 249 (the review's F1, re-entrance): the drain's one timer while armed, and a drain running -- a `run` that
   * sends another reliable message queues it, never a second timer or a nested drain. */
  private reliableTimer: ReturnType<typeof setTimeout> | null = null;
  private pumping = false;
  private out(frame: string | Uint8Array, reliable: boolean): void {
    this.delayed(() => { if (this.socket.readyState === 1) this.socket.send(frame); }, !reliable, reliable);
  }

  /**
   * The injector: a delay each way, and a lost frame (never a JSON event: those ride TCP in the real world too).
   * NU-12 (the review's F3): each message is delayed on its own, so a `spawn` can come after its first snapshot -- the
   * order `markSpawn` rests on is not kept: the body slides one interval and its copy is rebuilt a snapshot late.
   * Since LATER 249, outbound reliable messages keep their order. The injector is reachable without a dev gate (`?lag=`),
   * so it is meant to model the real transport faithfully; where it does not, the inaccuracy is the instrument's (an
   * adaptation, no original): on the real socket the page's commands and its JSON ride ONE ordered stream, while here a
   * command frame (`lossy`) is delayed on its own timer apart from the reliable queue, so a JSON event can land after a
   * command sent after it. A turret take's word (`mountTake`, sent at the reservation's tell, before command M) can so
   * land after the room ran M, and the room refuses a word that late ('mountTake: late', the controller's R165, LATER
   * 1886): the page un-takes on the release, which never happens on the real transport. LATER 1904 ("the
   * latency injector delays JSON and commands apart") owes delaying them together. The inbound order (NU-12) is unchanged. The review's F1: one queue
   * drained by one timer (`pumpReliable`), not a timer a message -- a browser truncates `setTimeout`'s delay to whole
   * milliseconds, so a later message clamped to an earlier one's due could fire up to 1 ms before it.
   */
  private delayed(run: () => void, lossy: boolean, ordered = false): void {
    const sim = this.opts.simulate;
    if (!sim) { run(); return; }
    if (lossy && sim.loss && this.random() < sim.loss) return;
    const ms = Math.max(0, sim.latencyMs + (sim.jitterMs ? (this.random() * 2 - 1) * sim.jitterMs : 0));
    if (!ordered) { if (ms === 0) run(); else setTimeout(run, ms); return; }
    const now = performance.now(), last = this.reliableQ.at(-1)?.due ?? now;
    this.reliableQ.push({ due: Math.max(now + ms, last), run });
    if (this.reliableTimer === null && !this.pumping) this.pumpReliable();
  }

  /** LATER 249 (the review's F1): runs the reliable messages now due, in order, then arms the one timer for the next. */
  private pumpReliable(fired = false): void {
    if (this.pumping) return;
    const q = this.reliableQ;
    this.pumping = true;
    try {
      // The timer fired for the head (armed `ceil(due - now)` ahead): its due has come on the timer's own clock, which a
      // test's fake timers advance without `performance.now` (turretHold's `netRig`) -- so the head and any due no later run.
      const at = fired && q.length ? Math.max(performance.now(), q[0]!.due) : performance.now();
      while (q.length && q[0]!.due <= at) q.shift()!.run();
    } finally {
      this.pumping = false;
    }
    if (q.length && this.reliableTimer === null) {
      this.reliableTimer = setTimeout(() => { this.reliableTimer = null; this.pumpReliable(true); }, Math.ceil(q[0]!.due - performance.now()));
    }
  }

  // ---- down ----

  private receive(data: unknown): void {
    if (typeof data === 'string') { this.event(JSON.parse(data) as ServerEvent); return; }
    let bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data instanceof Uint8Array ? data : null;
    // THE SNAPSHOT SEAL (`./seal`; a BROWSER ADAPTATION): a sealed frame is unsealed with
    // the welcome's key and read as the clear frame it holds; with no key, or malformed, it is dropped, nothing thrown. A
    // clear snapshot (an older room, the loopback, a hello the server did not seal) is taken as before.
    if (bytes && frameKind(bytes) === Frame.Sealed) {
      if (!this.sealKey_) return;
      const clear = unsealFrame(this.sealKey_, bytes);
      if (!clear) return;
      bytes = clear;
    }
    // Protocol 11 (NET-WIRE): the frame's type byte first -- a snapshot is taken; a voice frame goes to the voice
    // listeners (SVC-20b-page; a malformed one dropped); a command frame, an unknown type and an empty frame are
    // dropped, nothing thrown.
    if (bytes && frameKind(bytes) === Frame.Voice) {
      const down = decodeVoiceDown(bytes);
      if (down) for (const l of this.voiceListeners) l(down);
      return;
    }
    if (!bytes || frameKind(bytes) !== Frame.Snapshot) return;
    if (this.opts.simulate?.loss && this.random() < this.opts.simulate.loss) return;
    let snap: Snapshot;
    try { snap = decodeSnapshot(bytes); } catch { return; }
    this.hurtHeard = false;                                     // HS-064 part 4
    const at = performance.now();
    this.snaps.push({ snap, at });
    this.playout.hear(at, snap.tick);
    // PV-4b: the watched body's clock heard at the same arrival (a snapshot without it feeds nothing: the clock's gap rule).
    if (this.cmdBody !== null) {
      const b = snap.bodies.find((x) => x.id === this.cmdBody);
      if (b) this.cmdClock.hear(at, snap.tick, b.clock ?? 0, b, this.spawnsAt(b.id, snap.tick));
    }
    if (this.deathTickPending) { this.deathTick = snap.tick; this.deathTickPending = false; }   // B138: no tick heard at the death
    if (this.killRedate) this.redateKill(snap.tick);           // LATER 1843's review (1): the first snapshot after the own kill
    if (this.snaps.length > SNAPSHOTS) this.snaps.shift();
    // HARD-FLOOD (an unpublished note): a watcher sends no commands, so its snapshots carry the player's 2 s ping up
    // -- the room closes a watcher that sends nothing for its idle time (`Room.idle`). A transport keep-alive, no original.
    if (this.role !== 'player' && this.state === 'open') {
      const now = performance.now();
      if (now - this.lastPing > 2000) this.sendPing(now);
    }
    // Protocol 10 (MAP-03): the room's world first, then the correction against it. Protocol 11 (NET-WIRE): only a
    // snapshot whose environment changed for this connection names it; one without keeps the page's last.
    if (snap.env) this.takeEnv(snap.env, false);
    if (snap.own && this.pendingSpawn) this.retrySpawn([snap.own.x, snap.own.y, snap.own.z]);   // LATER 496
    else if (snap.own) {
      this.ownRise = snap.own.vy;                                // CORRECTION-UNDER-FLOOR: the room's body's vertical speed there
      this.roomSeen.push({ ack: snap.own.ack, at: [snap.own.x, snap.own.y, snap.own.z], v: [snap.own.vx, snap.own.vy, snap.own.vz] });
      if (this.roomSeen.length > 32) this.roomSeen.shift();      // CORRECTION-BLOCKED-CONVERGES: the room's rest (`roomAtRest`)
      this.reconcile(snap.own.ack, [snap.own.x, snap.own.y, snap.own.z], snap.own.facing);
    }
  }

  /** The round epoch this page is in (the welcome's, a round start's, or a newer snapshot's); null before the welcome. */
  private epoch: number | null = null;
  /** PF-40: the welcome's game type (`gameType`), or null. */
  private type: GameType | null = null;

  /**
   * An environment from the room: one of an older round than the page's (`epochNewer`: a snapshot overtaken by the
   * round's start) is not applied; else laid on the world -- silently for the welcome's (JOIN_SILENT_READING),
   * with its effects after. One of a LATER round than the page's (its `roundStart` not yet
   * heard: the latency injector's jitter) means the round boundary has passed: the page's round reset runs first
   * (`newEpoch`), silently, and the snapshot's state is then laid on the reset world. NET-WIRE's review (protocol 11
   * names the environment once a change, and the injector's jitter can reorder two snapshots): within the page's epoch a
   * snapshot's environment no newer than the one held (`revisionNewer`) is dropped; only a taken one is `env()`'s.
   */
  private takeEnv(env: EnvWire, welcome: boolean): void {
    if (this.epoch !== null && epochNewer(this.epoch, env.epoch)) return;
    const held = this.lastEnv;
    if (!welcome && held && this.epoch === (env.epoch & 0xffff) && !revisionNewer(env.revision, held.revision)) return;
    if (this.epoch === null) { this.epoch = env.epoch & 0xffff; this.journalRound(); }
    else this.newEpoch(env.epoch);
    // Protocol 11: the room names no environment the welcome already gave (`Room.envSent`), and a repeat of the held
    // revision is dropped above -- so the joiner's silent one is the first this socket takes (the welcome's, or a snapshot's
    // that the injector's jitter delivered before it) and every one named after it is a change.
    const silent = welcome || this.namedEnv === null;
    this.lastEnv = env;
    this.namedEnv = env;
    const world = this.worldNow();
    if (world) applySnapshotWorld({ env }, world, JOIN_SILENT_READING && silent);
  }

  /** Protocol 24: the page's world told its round (`WorldState.presentationRound`); a test's stub world may have none. */
  private journalRound(): void {
    if (this.epoch !== null) this.worldNow()?.presentationRound?.(this.epoch);
  }

  /** The environment last taken (the welcome's or a snapshot's, of the page's round): what `setWorld` lays on at once. */
  private lastEnv: EnvWire | null = null;
  /** `setWorld`'s world, which replaces the options' `world` once set (null inside: none). */
  private handedWorld: { get: (() => WorldState | null) | null } | null = null;
  /** The page's world now: the one handed by `setWorld`, else the options' (`NetOptions.world`). */
  private worldNow(): WorldState | null {
    return (this.handedWorld ? this.handedWorld.get?.() : this.opts.world?.()) ?? null;
  }

  /**
   * MATCH-GAPS review round (web research 222 §9): the world a client opened without one follows from here -- the game
   * lobby's client (`../gameLobbyHost`), adopted by the front end's match (`NetPageDeps.game.adopt`). The room's world as
   * this client last took it is laid on at once, silently (the adopting page is a joiner to it: JOIN_SILENT_READING),
   * then every snapshot's environment and every new epoch's reset (`takeEnv`, `newEpoch`) reach it. Null: none (the
   * match's end, `NetPage.release`, hands the client back to a lobby that has no world).
   */
  setWorld(world: (() => WorldState | null) | null): void {
    this.handedWorld = { get: world };
    const w = this.worldNow();
    this.journalRound();                               // protocol 24: another round's aircraft journal dropped
    if (w && this.lastEnv) applySnapshotWorld({ env: this.lastEnv }, w, JOIN_SILENT_READING);
    if (w) for (const id of this.toldDead) applySceneDeath({ id }, w, JOIN_SILENT_READING);   // V13-3c
  }

  /** V13-3c: the deaths the room told in the page's round (`sceneDeath`, the welcome's `sceneDead`), for `setWorld`. */
  private readonly toldDead = new Set<number>();

  /**
   * V13-3c: a told death (`sceneDeath`) of round `epoch`: one of an older round than the page's is dropped; one of a later
   * round resets the page's world first (`newEpoch`), as a snapshot of it does (`takeEnv`); then it is laid on the world
   * (`applySceneDeath`) -- silently for the welcome's (`JOIN_SILENT_READING`).
   */
  private takeSceneDeath(id: number, epoch: number, silent: boolean): void {
    if (!Number.isInteger(id) || !Number.isInteger(epoch)) return;
    if (this.epoch === null) return;
    if (epochNewer(this.epoch, epoch)) return;
    if (epochNewer(epoch, this.epoch)) this.newEpoch(epoch);
    this.toldDead.add(id);
    const world = this.worldNow();
    if (world) applySceneDeath({ id }, world, JOIN_SILENT_READING && silent);
  }

  /**
   * The page's round boundary, in one place: a round epoch later than the page's -- a `roundStart`'s (`../netPage`), or a
   * snapshot's that overtook it (`takeEnv`) -- becomes the page's, and the page's world is reset as the room's
   * `startRound` resets its own (`WorldState.reset`, `FUN_002ac0e0`: no effect played). True then; false for an epoch
   * not later (the round start after a snapshot that already crossed the boundary does nothing more).
   */
  newEpoch(epoch: number): boolean {
    if (this.epoch !== null && !epochNewer(epoch, this.epoch)) return false;
    this.epoch = epoch & 0xffff;
    this.lastEnv = null;                               // the round's opening state: nothing of the last round to lay on
    this.toldDead.clear();                             // V13-3c: nor its told deaths
    this.worldNow()?.reset();
    this.journalRound();                               // protocol 24: the aircraft journal's round
    this.forgetStands();                               // CORRECTION-UNDER-FLOOR: nor a fall of the last round's body
    this.judgeAt = null;                               // the review of e036f3b903, (5): nor a judgement of its spread,
    this.roomSeen.length = 0;                          // nor the room's states heard of it (`roomAtRest`),
    this.correction = [0, 0, 0]; this.correctionTicks = 0;   // nor the spread itself, laid by the next command (the third
    this.tellPending();                                // reader of 171f8c9fce): the walk told nothing is pending
    return true;
  }

  /** The round epoch the page is in, or null before the welcome. */
  roundEpoch(): number | null {
    return this.epoch;
  }

  /**
   * PF-40 (research 210 s4): the room's game type, the welcome's `gameType` (protocol 10, MAP-03; the server's
   * `SimMap.gameType` off `missionlist.rdr`, research 192 s1); null before a welcome, or from a room whose map's type the
   * server did not read (SUPPRESSION's rules, `./rules` `modeRules`). Read by the page (`NetPage.gameType`); nothing on
   * it keys on the type yet -- the room plays the rules and sends their results.
   */
  gameType(): GameType | null {
    return this.type;
  }

  private event(ev: ServerEvent): void {
    switch (ev.type) {
      case 'welcome':
        this.hurtHeard = false;
        this.id = ev.id; this.seatName = ev.name; this.role = ev.role; this.team = ev.team; this.queue = ev.queue;
        this.eqLimit = equipmentLimit(ev.eqLimit);
        // THE SNAPSHOT SEAL (a browser adaptation): the connection's nonce, when the server seals; else the clear frames.
        this.sealKey_ = typeof ev.seal === 'string' ? sealKey(ev.seal) : null;
        this.bans = roomBans(ev.bans);                      // ROOM-BANS
        // Protocol 10: this socket's round and world (a client is one socket: a rejoin is a new client, `NetPage`).
        // NET-WIRE's independent review (finding 2): under the injector's jitter a snapshot sent after the welcome can land
        // before it; a welcome no newer than the environment this socket already took (`envNewer`: the epoch, then the
        // revision) keeps that environment and its round -- the room never names it again -- while the rest applies.
        if (!(ev.env && this.namedEnv && !envNewer(ev.env, this.namedEnv))) {
          this.epoch = typeof ev.epoch === 'number' ? ev.epoch & 0xffff : null;
          // Protocol 24: a reconnect is a new client on the page's old world, and its round comes from here, not from
          // `newEpoch`: the aircraft journal of another round (its ids start at 1 in each) is dropped.
          this.journalRound();
          if (ev.env) this.takeEnv(ev.env, true);
          // V13-3c: the round's deaths so far, silently (a joiner's `skip_effects`).
          if (Array.isArray(ev.sceneDead) && this.epoch !== null) for (const id of ev.sceneDead) this.takeSceneDeath(id, this.epoch, true);
          // C103-2 (lane-stance; the round guard, `roundOver_`): a join or a resume under the round screens hears no
          // `roundOver` -- the welcome names the phase (`RoomPhase` 'over', the room's state from its `endRound` to the next
          // round's start) -- so it is set here. Not 'decided': a page there through the round hears `roundOver` only at
          // its end. A welcome older than the round this socket already took (above) keeps that round's.
          if (ev.phase === 'over') this.roundOver_ = true;
        }
        this.type = ev.gameType ?? null;                // PF-40: the room's mode, a new socket's own
        this.welcomed = true;
        this.welcomedKey = mapKey(ev.map, ev.variant);
        this.welcomeTick = ev.tick;                     // LATER 1843 (the cure's review, finding 2): a spawn at the hello's date
        this.resuming = ev.resumed === true;           // NCW-8 (b): nothing named at a command until its `resume`
        if (this.lateLoadOwed && !this.lateLoadSent) { this.lateLoadOwed = false; this.lateLoadSent = true; this.send({ type: 'lateLoad' }); }   // LATER 64's review F4
        if (this.loadedOwed) { this.loadedOwed = false; this.loadDoneOf = this.welcomedKey; this.sendLoaded(); }   // ONL-18b: `reportLoaded`
        // LOW-3 (research 223 s6): a load reported on a dropped socket, the room still holding round 1 for it; and (NET-RES.R8,
        // RC0) to a round in any phase, every rule and role -- the room publishes a fresh late respawn seat dead at load
        // (VRJ-1) and ignores the rest. Never to the lobby ('waiting').
        else if (this.opts.loaded?.toUpperCase() === this.welcomedKey.toUpperCase() && ev.phase !== undefined && LAUNCHED_PHASES.has(ev.phase)) {
          if (this.opts.game) this.carriedOwed = true; else this.sendLoaded();
        }
        break;
      case 'refused': this.state = 'refused'; this.refusal = { reason: ev.reason, map: this.opts.map }; break;
      case 'queue': this.queue = ev.position; break;
      case 'seats': this.seats = { open: ev.open, claim: ev.claim }; break;   // SEAT_CLAIM_ADAPTATION
      case 'seatComing': this.seatComing = true; break;                       // SEAT_CLAIM_TAKE_DELAY_MS_ADAPTATION
      case 'renamed': if (ev.id === this.id) this.seatName = ev.name; break;   // OBF-3: the seat's own name, kept
      case 'promoted':
        this.role = 'player'; this.team = ev.team; this.queue = 0; this.seats = null; this.seatComing = false;
        this.seatedByClaim = ev.claim === true;                             // SEAT_CLAIM_ADAPTATION: the room's word
        this.enterPlay();
        break;
      // MENU-SIDE (the owner's playtest of main 50a98582c): a game seat's side is its own seat in the bridge's view, as
      // the lobby's `player_team` is (`@s2u/ui` `GameLobbyCommands.gameLobby`) -- SWITCH TEAMS re-seats the switcher
      // (`Room.switchTeam`, `FUN_002c4290` D:L165538-165568) and tells it so only here (`left` and `joined` go to the
      // others). Set before the listeners hear the view: the lobby's hand-off, made on it, hands on the side it names.
      case 'gameLobby': {
        if (this.carriedOwed) { this.carriedOwed = false; if (ev.launched || ev.nextMap === undefined) this.sendLoaded(); }
        this.eqLimit = equipmentLimit(ev.eqLimit);
        this.bans = roomBans(ev.bans);                      // ROOM-BANS
        this.sessionMaster = this.welcomed && ev.seats.some((s) => s.id === this.id && s.host);   // HUD-ALIVE B
        const seat = this.role === 'player' && this.welcomed ? ev.seats.find((s) => s.id === this.id) : undefined;
        if (seat?.team) this.team = seat.team;
        break;
      }
      // Protocol 5 (PL-8): moved out for idling -- a spectator's role: no commands go up, the mover is held.
      case 'demoted': this.role = 'spectator'; this.team = null; this.queue = ev.position; this.alive = false; this.walk.setLocked(true); break;
      case 'pong': this.rtt = performance.now() - ev.t; break;
      case 'spawn':
        if (ev.id === this.id) this.hurtHeard = false;
        if (ev.id === this.id) this.spawned(ev.at, ev.yaw, ev.after, ev.seed);
        else this.markSpawn(ev.id);                     // NU-12 B2: another seat's, counted on the bodies drawn
        break;
      case 'kill':
        if (ev.victim === this.id) { this.loadDeathAt = null; this.loadDeathPose = null; this.alive = false; this.walk.setLocked(true); this.markedDead = true; this.walk.setDead?.(true, { fall: ev.how === 'fall' }); this.markDeathAlpha(); this.markDeathTick(); }
        break;
      case 'deadAtLoad':
        if (ev.id === this.id && this.role === 'player') {
          this.loadDeathAt = performance.now() - Math.max(0, ev.age ?? 0) / TICK_HZ * 1000;
          this.markDeathTick(ev.age ?? 0);
          this.loadDeathPose = ev.at && ev.yaw !== undefined ? { at: [...ev.at], yaw: ev.yaw } : null;
          this.placeLoadDeath();
          this.alive = false; this.walk.setLocked(true); this.markedDead = true; this.walk.setDead?.(true);
        }
        break;
      case 'kicked': this.walk.setLocked(true); break;
      // OT.R59 (RECONNECT-GHOST): the room handed this page's seat back alive.
      case 'resume': if (ev.id === this.id) this.resumed(ev); break;
      // The server laid a knock on its mover after command `ev.after` (`FUN_0057e770` on that frame, research 85 §12).
      // The walk replays from the kept mover there when it still has it, and then the predictions after it are the run's.
      case 'blast':
        if (ev.knock && this.alive) this.walk.knock?.(ev.knock, ev.after, (after) => this.replayed(after));
        break;
      // lane-stance PART 3: the room's own posture after a command, to the walk's prediction (not while waiting for a resume).
      case 'roundOver': this.roundOver_ = true; break;
      case 'roundStart': this.roundOver_ = false; break;
      // C103-2: the room abandoned the round (`room.ts` `abandon`): the waiting room, every seat spawned again -- no round is
      // over there, and the full page clears its screens (`../netPage` `abandoned`).
      case 'abandoned': this.roundOver_ = false; break;
      // HS-064 part 4: a posture report after a `hurt` in the same step, no flinch of the page's between, may be the hit's own
      // (the walk tells it by the report itself); a snapshot, which ends a step, a new body or a resume forgets the `hurt`.
      case 'hurt': this.hurtHeard = true; break;
      case 'flinch': if (ev.id === this.id) this.hurtHeard = false; break;
      case 'ownPosture':
        if (this.alive && !this.resuming && !this.roundOver_) {
          const did = this.walk.reconcilePosture?.({ seq: ev.seq, stance: ev.stance, pending: ev.pending ?? null, clip: ev.clip === true }, (after) => this.replayed(after), this.hurtHeard);
          if (did === 'adopted') this.postureCorrections.adopted++;
          else if (did === 'capped') this.postureCorrections.capped++;
        }
        this.hurtHeard = false;
        break;
      // INT.R5: a playtest instrument's report, kept for the playtest report only; nothing in the match reads it.
      case 'combat':
        if (typeof ev.seq === 'number') this.ledgerSeen = true;    // SHOT-LEDGER: the room speaks the ledger
        this.combats.push(ev);
        if (this.combats.length > COMBAT_REPORT_RING) { this.combats.shift(); this.combatsDropped++; }
        break;
      // LATER 876 (B2/S6; an adaptation): a round of this page's the room refused -- counted only; nothing given back (the
      // round stays spent) and nothing drawn (`../netPage` `case 'roundRefused'`). The review's F5: a malformed one (seq not
      // an integer, why not a string) is not kept; why cut to REFUSED_WHY_MAX_CHARS, the reasons bounded (REFUSED_REASONS_MAX).
      case 'roundRefused': {
        if (!Number.isInteger(ev.seq) || typeof ev.why !== 'string') break;
        const why = ev.why.slice(0, REFUSED_WHY_MAX_CHARS);
        this.refusals.push({ seq: ev.seq, request: 'fire', why });
        if (this.refusals.length > COMBAT_REPORT_RING) { this.refusals.shift(); this.refusalsDropped++; }
        let key = why;
        if (!(key in this.refusedBy) && this.refusedReasons >= REFUSED_REASONS_MAX) key = 'other';
        if (!(key in this.refusedBy) && key !== 'other') this.refusedReasons++;
        this.refusedBy[key] = (this.refusedBy[key] ?? 0) + 1;
        break;
      }
      // NU-3c: another seat's part bytes, kept for the reticle's bar (`healthOf`); a malformed one is not kept.
      case 'health': { const parts = partHealthWire(ev.parts); if (parts) this.partHealth.set(ev.id, parts); break; }
      case 'left': this.partHealth.delete(ev.id); break;
      // AD-14: its own channel's count -- a channel of the twelve (0..11, R170.2; the server's `VOICE_CHANNEL_MAP_READING`),
      // a count not below 0; a malformed one is not kept.
      case 'voiceMembers':
        if (Number.isInteger(ev.channel) && ev.channel >= 0 && ev.channel <= 11 && Number.isInteger(ev.members) && ev.members >= 0) {
          this.voiceMembers = { channel: ev.channel, members: ev.members };
        }
        break;
      // V13-3c (`SCENE_DEATH_ON_WIRE_READING`): a scene object's death the room ran, laid on the page's world.
      case 'sceneDeath': this.takeSceneDeath(ev.id, ev.epoch & 0xffff, false); break;
      // R4-LADDER head 2 (its review F1): the room's grant of this page's ladder request, to the walk on every page.
      case 'climbOk':
        if (!this.watching && Number.isInteger(ev.ladder) && Number.isInteger(ev.seq)) this.walk.climbGranted?.(ev.ladder, ev.seq);
        break;
      // LATER 362: the room's pick for a door's use, for the page's next followed swing (`takeDoorPicks`).
      case 'doorUse':
        if (Number.isInteger(ev.door) && (ev.pick === 0 || ev.pick === 1)) { this.doorPicks.push({ door: ev.door, pick: ev.pick }); if (this.doorPicks.length > 64) this.doorPicks.shift(); }
        break;
      default: break;
    }
    noteHeard(ev, this.heardTick());
    for (const l of this.listeners) l(ev);
  }

  /** LATER 362: the room's door picks (`doorUse`) since the last call, oldest first. */
  takeDoorPicks(): { door: number; pick: 0 | 1 }[] {
    return this.doorPicks.splice(0);
  }
  private readonly doorPicks: { door: number; pick: 0 | 1 }[] = [];

  /**
   * The combat reports this client kept (INT.R5, research 127 §5): the last `COMBAT_REPORT_RING`, oldest first, and how
   * many older ones were let go -- a copy, for the playtest report. Empty while the room's option is off. With any
   * refused round told (LATER 876, an adaptation), `refused`: their rows (`COMBAT_REPORT_RING`, oldest first), how many
   * were let go and the count by reason, whatever the room's option; with none, no `refused` key (the report as before).
   */
  combatReport(): { events: CombatReport[]; dropped: number; refused?: RefusedReport; pageShots?: PageShotReport } {
    const kept: { events: CombatReport[]; dropped: number; refused?: RefusedReport; pageShots?: PageShotReport } = { events: [...this.combats], dropped: this.combatsDropped };
    if (this.refusals.length || this.refusalsDropped) kept.refused = { events: this.refusals.map((r) => ({ ...r })), dropped: this.refusalsDropped, byReason: { ...this.refusedBy } };
    // SHOT-LEDGER, an adaptation (B-16; it never changes the game): the page's own rounds, once the room speaks the ledger.
    if (this.ledgerSeen && (this.pageShots.length || this.pageShotsDropped)) kept.pageShots = { events: this.pageShots.map((s) => ({ ...s })), dropped: this.pageShotsDropped };
    return kept;
  }

  /**
   * SHOT-LEDGER, an adaptation: a playtest instrument (B-16; it never changes the game). The page's own expectation of a
   * round it sent (`PageShot`), kept for the playtest report: once a seq -- only the first round of a seq is kept (right
   * for a pull's rays, which share it; were two separate rounds ever to share one command seq, the second's expectation
   * would be lost and its room rows merged with the first's) -- the oldest let go past `COMBAT_REPORT_RING`. Nothing in
   * the match reads it.
   */
  notePageShot(shot: PageShot): void {
    if (this.pageShots.at(-1)?.seq === shot.seq) return;
    this.pageShots.push({ ...shot });
    if (this.pageShots.length > COMBAT_REPORT_RING) { this.pageShots.shift(); this.pageShotsDropped++; }
  }

  /**
   * NU-3c (research 321 section 4.2.1): another seat's health as the reticle's bar reads it, 0..1 -- `partHealthOf` over
   * the bytes the room last sent (`FUN_002be150` -> `FUN_005a5790`, then `FUN_005a56d0`) -- or null when the room has
   * sent none for it: a seat never sent (an enemy's, `TEAM_HEALTH_RECIPIENTS_ADAPTATION`). A former teammate's last bytes
   * are kept after a switch of sides or a promotion until its `left` (never drawn: `reticleTargetState` gives a bar to a
   * teammate only); clearing them on a side change would leave a switch back with unchanged bytes never re-sent.
   * HOSTAGE-VIP-HEALTH-BAR (LATER 1622): `max` the body's own part maxima (a hostage's or an ESCORT VIP's,
   * `./damage` `HOSTAGE_PART_MAX`), the room sending every page every escortee's bytes; absent, a seat's.
   */
  healthOf(id: number, max?: readonly number[]): number | null {
    const parts = this.partHealth.get(id);
    return parts ? partHealthOf(parts, max) : null;
  }

  /**
   * PAR-37 (research 251 section 9): the walk ran the commands after `after` again (a victory dance heard after them, run
   * under it: `WalkMode.syncVictoryMotion`) -- their predictions are the run's now, not compared, as a respawn's replayed
   * ones are (`spawned`); the next snapshots past them are.
   */
  replayed(after: number): void {
    for (const h of this.history) if (h.cmd.seq > after) { h.feet = null; h.facing = null; }
    // LATER 528 (LATER 526's review F2): a correction still being spread that was found past `after` was found against a
    // prediction the run has replaced (a refused take's wait: the hold's place, which the room's body on foot never had,
    // `WalkMode.mountUntake`), so it is dropped -- else it goes on nudging the run's body off the room's. One found at or
    // before `after` stands: the run started from the state the part already spread moved (`WalkMode.nudge`), and the
    // rest still follows it. Where two were merged, the newer's command decides (`correctionAck`).
    if (this.correctionTicks > 0 && this.correctionAck > after) { this.correction = [0, 0, 0]; this.correctionTicks = 0; this.tellPending(); }
    // The guarantee's judgement goes with ANY replay (the review of e036f3b903, (4)): the predictions it compares from
    // the spread's start on are the run's now -- after the spread's sixth installment too, before its deciding ack,
    // when no correction is left to drop -- or the first comparable snapshot after the run had its new error laid whole.
    this.judgeAt = null;
  }

  /**
   * LATER 496 (a browser adaptation: the original's spawn rebuild `FUN_00599b60` D:L455604 has no refusal): a spawn the
   * walk refused (`WalkMode.respawn` false: no floor at the room's point in the page's ground grid), retried at the room's
   * own feet on each own-body snapshot (`retrySpawn`) until one holds; meanwhile the walk stays locked and dead.
   */
  private pendingSpawn: { yaw: number; after: number } | null = null;

  /**
   * LATER 496: a spawn the walk refused (the page's own case, see `pendingSpawn`): the player stays down and locked -- not
   * alive, so nothing it predicts is compared -- and the room's next own-body snapshot retries it at the room's feet.
   */
  private holdSpawn(yaw: number, after: number): void {
    this.alive = false;
    this.markedDead = true;
    this.walk.setDead?.(true);
    this.walk.setLocked(true);
    this.pendingSpawn = { yaw, after };
  }

  /** LATER 498's review F1: the commands the last spawn replays after (`spawned`'s `after`), for a hold at `rebind`. */
  private lastSpawnAfter = 0;

  /** LATER 498: whether a spawn the walk refused waits for the room's next own-body snapshot (`retrySpawn`). */
  spawnPending(): boolean { return this.pendingSpawn !== null; }

  /** LATER 498: `fn` when a held spawn stands at last (`retrySpawn`): the page's own spawn handling, held till then. */
  onSpawnHeld(fn: () => void): () => void {
    this.spawnHeldListeners.add(fn);
    return () => this.spawnHeldListeners.delete(fn);
  }
  private readonly spawnHeldListeners = new Set<() => void>();

  /** The server stood the mover somewhere: a new mover there, the commands after `after` replayed on it. */
  private spawned(at: readonly [number, number, number], yaw: number, after: number, seed?: readonly [number, number, number]): void {
    this.loadDeathAt = null;
    this.clearDeathTick();
    this.spawnHeard = this.knownTick();                         // LATER 1843: the fade-in counts from here (the welcome's tick, none heard)
    this.deathAlpha_ = 1;
    this.loadDeathPose = null;
    this.pendingSpawn = null;
    const replay = this.history.filter((h) => h.cmd.seq > after).map((h) => h.cmd);
    this.alive = true;
    this.lastSpawn = { at, yaw, ...(seed ? { seed } : {}) };   // L208 (the option (ii) review's F1): the seed kept for the hand-off
    this.walk.setLocked(false);
    this.markedDead = false;
    this.walk.setDead?.(false, { keepDeath: true });               // LATER 496: kept only for a refused respawn
    // LATER 498: held only where the walk has ground (a ground-less walk's false is no refused point).
    this.lastSpawnAfter = after;
    if (!this.walk.respawn(at, yaw, replay, seed ? { seed } : {}) && this.walk.grounded?.() !== false) { this.holdSpawn(yaw, after); return; }
    this.spawnedAfter(after);
  }

  /**
   * LATER 496: a refused spawn retried at the room's feet (`server`, the own body's snapshot), with the commands after the
   * spawn's `after` replayed as `spawned` does; once it holds the walk is unlocked and alive, as at a first-call spawn.
   * L208 (the option (ii) review's F6): with no seed it no longer refuses -- the page ADOPTS the room's body, which stands
   * wherever the room's does, so LATER 496's residue (locked where the page's grid had no floor at the room's feet) is gone
   * on that path. Given the spawn's `seed` it re-runs the room's first frame, and refuses only where `Walker.seed` does (a
   * column with no face at all).
   */
  private retrySpawn(server: readonly [number, number, number], seed?: readonly [number, number, number]): void {
    const p = this.pendingSpawn;
    if (!p) return;
    const replay = this.history.filter((h) => h.cmd.seq > p.after).map((h) => h.cmd);
    if (!this.walk.respawn(server, p.yaw, replay, seed ? { seed } : {})) return;   // L208: re-run from the seed, else adopted
    this.pendingSpawn = null;
    this.alive = true;
    this.lastSpawn = { at: server, yaw: p.yaw, ...(seed ? { seed } : {}) };   // L208 (glance N1): the seed kept for a later rebind
    this.markedDead = false;
    this.walk.setDead?.(false);
    this.walk.setLocked(false);
    this.spawnedAfter(p.after);
    for (const fn of [...this.spawnHeldListeners]) fn();      // LATER 498: the page's held spawn handling
  }

  /**
   * CORRECTION-UNDER-FLOOR (the readers' second pass, R2115 (1)): the evidence for a stand (`Sent.was`) is one LIFE's, in
   * one round. A respawn keeps the history's entries from before it comparable (`spawnedAfter` forgets the predictions at
   * or after the spawn alone), and a round's turn keeps them all; a snapshot delayed on the line that acks one of them
   * would hand the walk the old body's fall and the old body's place in the room, and stand the new body there. So at
   * every boundary that makes the mover another body -- a spawn stood, a teleport, a round's turn -- every entry's `was`
   * goes, whatever its number. The entry's prediction stays as it was (the ordinary correction is not this lane's).
   */
  private forgetStands(): void {
    for (const h of this.history) h.was = null;
  }

  /** What follows a spawn the walk stood (`spawned`, `retrySpawn`): its replayed predictions and the shadow gate new. */
  private spawnedAfter(after: number): void {
    // The replayed ticks' predictions are the new mover's now: they are not compared (the next snapshots are). Nor is
    // the one at `after` itself: a snapshot taken in the spawn's tick acks it with the new mover's feet.
    for (const h of this.history) if (h.cmd.seq >= after) { h.feet = null; h.facing = null; }
    this.forgetStands();                                           // every entry, the ones BEFORE the spawn too: see there
    this.shadow = new LookGate('law', true);                       // a new mover: its gate new (NET-WIRE's shadow, `shadowStep`)
    this.shadowLog.clear();
    this.shadowRef = null;
    this.correction = [0, 0, 0];
    this.correctionTicks = 0;
    this.tellPending();
    this.judgeAt = null;                                         // the guarantee: its judgement goes with it
  }

  /**
   * LATER 1630 (a dev instrument, product track; the dev teleport ALONE calls it, `../main.ts` `teleport`, held by
   * `test/teleportPredictions.test.ts`): the page's mover and the room's were just stood at new feet together, so the
   * predictions of the commands sent before it -- at the old feet -- are forgotten, as a spawn forgets its own
   * (`spawnedAfter`), and a correction still being spread is dropped. Else a snapshot acking one of them after the room's
   * seed snaps the body out by the teleport's whole length and back again a few units off (throwWallB06.spec :612). Their
   * facings go too: the teleport faced both movers anew, so the old facings are as stale as the old feet.
   */
  placedAfter(): void {
    for (const h of this.history) { h.feet = null; h.facing = null; }
    this.forgetStands();
    this.shadow = new LookGate('law', true);            // the shadow gate new, as `spawnedAfter` (its review's F3; trusted, LATER 1632 F2)
    this.shadowLog.clear();
    this.shadowRef = null;
    this.correction = [0, 0, 0];
    this.correctionTicks = 0;
    this.tellPending();
    this.judgeAt = null;                                         // the guarantee: its judgement goes with it
  }

  /**
   * OT.R59 (RECONNECT-GHOST, a labelled adaptation): the room handed this page's seat back alive (`resume`). The walk is
   * stood where the room's body stands, in its posture, its firearm and launcher in the hand (`NetWalk.resume`: no
   * respawn, no spawn's reset), so the first snapshot is no hard correction and the first command no swap; unlocked and
   * alive. The commands number on from the room's count (never below this client's own), and those sent before it,
   * which the room never ran, are forgotten. RESUME-MOUNTED: alive, and unlocked unless it holds a turret (`turret`).
   */
  private resumed(ev: Extract<ServerEvent, { type: 'resume' }>): void {
    this.hurtHeard = false;
    this.resuming = false;                                      // NCW-8 (b): the commands number on from the room's count
    // OBF-20 (the review's F1): the Chat menu's sends number on from the room's last taken, as the commands from `seq`.
    this.floors.taunt = Math.max(this.floors.taunt, ev.taunt ?? 0);
    this.floors.communication = Math.max(this.floors.communication, ev.communication ?? 0);
    this.pendingSpawn = null;                                   // LATER 496: the room's resume stands the seat instead
    this.loadDeathPose = null;
    this.clearDeathTick();
    // LATER 1843's review (finding 2): the room lays a returning seat's kept kit on its fresh spawn with a `resume` sent in
    // the spawn's own call (`room.ts` `spawn`, NET-RES.R11 (b)): its `seq` is that spawn's `after`, no snapshot between
    // (the room's main return path spawns it inside the hello, before any snapshot: `knownTick` is still the welcome's).
    // That body fades in from its spawn, so the spawn's dating stays; a resume that stands an existing body (OT.R59's,
    // after a welcome) counts it whole.
    const kitOfSpawn = this.spawnHeard !== null && ev.seq === this.lastSpawnAfter && this.knownTick() === this.spawnHeard;
    if (!kitOfSpawn) this.spawnHeard = null;
    this.deathAlpha_ = 1;                                        // LATER 1843: alive again, no death's alpha
    this.seq = Math.max(this.seq, ev.seq);
    this.history.length = 0;
    this.alive = true;
    this.markedDead = false;
    this.lastSpawn = { at: ev.at, yaw: ev.yaw };
    this.lastSpawnAfter = this.seq;                              // LATER 498: the resume's commands start here
    this.correction = [0, 0, 0]; this.correctionTicks = 0; this.tellPending(); this.judgeAt = null;
    this.shadow = new LookGate('law', true); this.shadowLog.clear(); this.shadowRef = null;
    if (this.watching || this.released) return;
    // The review's F3: a walk that could not stand it at once is respawned there, then given the posture and the firearm.
    if (!this.walk.resume?.(ev.at, ev.yaw, ev.posture, ev.weapon, ev.held)) {
      this.walk.respawn(ev.at, ev.yaw, [], {});                  // L208 (option (ii) review F5): the room's body, adopted
      this.walk.resume?.(ev.at, ev.yaw, ev.posture, ev.weapon, ev.held);
    }
    this.walk.setNetTap((cmd, feet, facing) => this.tick(cmd, feet, facing), this.seq);
    this.walk.setDead?.(false);
    // RESUME-MOUNTED (OT.R59's follow-up): a seat resumed on a turret stays locked -- the turret page's hold (`TurretPage`
    // re-applies it from this event), as the room holds the body; unmounted (or an older room's resume), unlocked.
    this.walk.setLocked((ev.turret ?? null) !== null);
  }

  /**
   * The server ran up to `ack` and left the mover at `server`; the page predicted `feet` there. The difference is
   * the correction: carried by every later prediction, and applied to the mover now (snapped) or over
   * `SMOOTH_TICKS` (smoothed).
   */
  private reconcile(ack: number, server: [number, number, number], facing?: { yaw: number; pitch: number }): void {
    // CORRECTION-UNDER-FLOOR: whether this is the newest acknowledgement heard (a snapshot overtaken on the line
    // acknowledges an older command and is not refused here: its correction is taken as before; it never stands the mover).
    const newest = ack >= this.heardAck;
    if (newest) this.heardAck = ack;
    const i = this.history.findIndex((h) => h.cmd.seq === ack);
    if (i < 0) return;
    if (facing) this.reconcileFacing(i, facing);
    this.reconcileFeet(i, server, newest);
  }
  /** CORRECTION-UNDER-FLOOR: the highest command number any own-body snapshot has acknowledged (the numbering never restarts). */
  private heardAck = 0;

  /**
   * Protocol 11 (NET-WIRE; NET-LOOK's design call, research 223 §8; research 224 §4): the room's facing after command
   * `i` against the page's prediction there -- the yaw the short way round, the pitch plainly. Past `FACING_FLOOR_DEG`
   * the walk lays the room's facing on its mover and REPLAYS every later command's look through the look gate from it
   * (`NetWalk.reconcileFacing`; the independent review of 2026-10-08: the gate slews toward each command's absolute look,
   * so one offset on every later prediction is not what the commands give once a turn stops or reverses), and the later
   * predictions take the replayed facings. Never spread: the gate's next step starts from the facing. The camera is not
   * moved. A walk with no record falls back to the client's shadow (`shadowStep`: the open context, no held move, no
   * stance limits), its mover turned to where the replay ends (`nudgeFacing`); only when the shadow holds no step of
   * the command either (a life's first command, or the page dead since the ack) is the error laid as one offset on every later prediction and on
   * the walk (`nudgeFacing`), the last resort.
   */
  private reconcileFacing(i: number, facing: { yaw: number; pitch: number }): void {
    const h = this.history[i]!, at = h.facing;
    if (!at) return;
    const ey = shortTurn(at[0], facing.yaw), ep = facing.pitch - at[1];
    const size = Math.max(Math.abs(ey), Math.abs(ep));
    if (size < FACING_FLOOR_DEG) return;
    this.corrections.facing++;
    this.corrections.largestFacing = Math.max(this.corrections.largestFacing, size);
    const replayed = this.walk.reconcileFacing?.(h.cmd.seq, { yaw: facing.yaw, pitch: facing.pitch }) ?? null;
    if (replayed) {
      at[0] = facing.yaw; at[1] = facing.pitch;
      for (let k = i + 1; k < this.history.length; k++) {
        const f = this.history[k]!.facing, r = replayed.get(this.history[k]!.cmd.seq);
        if (f && r) { f[0] = r[0]; f[1] = r[1]; }
      }
      return;
    }
    // A walk that keeps no record of its gate: the client's shadow replays the commands (the open context, no held move,
    // no stance limits) and the walk's mover is turned to where the replay ends.
    const now = this.lastFacing();
    const shadow = now ? this.shadowLog.replay(h.cmd.seq, facing, this.shadow) : null;
    if (now && shadow) {
      this.shadow = shadow.gate;
      this.shadowRef = { yaw: shadow.ref.yaw, pitch: shadow.ref.pitch };
      at[0] = facing.yaw; at[1] = facing.pitch;
      for (let k = i + 1; k < this.history.length; k++) {
        const f = this.history[k]!.facing, r = shadow.facings.get(this.history[k]!.cmd.seq);
        if (f && r) { f[0] = r[0]; f[1] = r[1]; }
      }
      this.walk.nudgeFacing?.(shortTurn(now[0], shadow.ref.yaw), shadow.ref.pitch - now[1]);
      return;
    }
    // The last resort, when neither record holds the command's step (the shadow steps from the facing after the tick
    // before, so a life's first command has none; or the newest command carries no facing, the page dead since): one
    // offset -- after it that command's prediction is the room's, so a later snapshot of the same ack corrects nothing.
    for (let k = i; k < this.history.length; k++) {
      const f = this.history[k]!.facing;
      if (f) { f[0] = wrapYaw(f[0] + ey); f[1] += ep; }
    }
    this.walk.nudgeFacing?.(ey, ep);
  }

  /**
   * The server ran up to command `i` and left the mover at `server`; the page predicted `feet` there. The difference is
   * the correction: carried by every later prediction, and applied to the mover now (snapped) or over `SMOOTH_TICKS`
   * (smoothed).
   */
  private reconcileFeet(i: number, server: [number, number, number], newest = true): void {
    const at = this.history[i]!;
    if (!at.feet) return;
    const e: [number, number, number] = [server[0] - at.feet[0], server[1] - at.feet[1], server[2] - at.feet[2]];
    const size = Math.hypot(e[0], e[1], e[2]);
    // The second reader of d2af430fb1, (1), and the blind reader's mirror of it: the walk's floor contact judged at the ACK
    // -- the room's feet against the page's own prediction there -- on every ack heard, before any correction is laid or
    // told (`nudge` and `correctionPending` judge at the page's feet now, which a delayed acknowledgement has moved on
    // since, the contact's push among it): an ack the room stood behind it at sets it aside, a later one with the room in
    // front too lays it back -- under `CORRECTION_FLOOR` as well, so a room that crossed exactly as predicted lifts it.
    // Mail 10559 (1): only on the NEWEST ack heard (`reconcile`'s `heardAck`) -- an older snapshot overtaken on the line
    // speaks of a command before the one already judged, and its room behind the lip says nothing against a newer
    // ack's room in front (the room crossed between them): judged, it set aside the contact the newer ack confirmed.
    // Mail 10559 (2): the page's side is its walker's OWN feet as the command was sent (`Sent.body`, never shifted) --
    // where the walker crossed the lip and stored its contact -- not the prediction `feet` (the feet plus the correction
    // then pending, shifted again by every later ack's error): an earlier ack's correction moved that point behind the
    // lip though the walker had crossed, and the ack there judged nothing and left a push the room never had.
    const page = at.body ?? at.feet;
    if (newest) this.walk.correctionRoomAt?.(server, [page[0], page[1], page[2]]);
    // The error is taken out of every prediction from `ack` on (they all stood on the wrong place).
    for (let k = i; k < this.history.length; k++) {
      const f = this.history[k]!.feet;
      if (f) { f[0] += e[0]; f[1] += e[1]; f[2] += e[2]; }
    }
    // CORRECTION-UNDER-FLOOR (`RESEAT_ERROR`): the room's body is not rising or falling and the page's disagrees with it
    // -- a mover that was ALREADY falling over no floor, under the room's body, at this same acked command (`at.was`:
    // like with like, the readers' finding on the first build, which compared the page's mover NOW with the room's older
    // body and so could stand an honest flight back on its take-off ledge) and still is, is stood at the room's feet
    // (`NetWalk.reseat`), not moved by the error: no translation ends that fall. The predictions from `ack` on stood on
    // it, so they are not compared (as a spawn's, `spawnedAfter`; their facings are the look's own and stay), and a
    // correction still being spread is dropped. No largest distance bounds the stand: the page is already wrong by that
    // much and the room's body is where the player is (a snapped correction has none either); a bound would leave him there.
    // THE RULE, IN ONE SENTENCE (R2127; each clause's one place is listed at `WalkMode.fallMark`): evidence lives from the
    // tick a body is found in the air over no floor until that body lands, is placed, is replaced or is stood, and only
    // the newest ack heard may use it. Here: `newest` (`reconcile`'s `heardAck`); `at.was` with `at.mark`, the record
    // `tick` made and the walk alone can honour (it refuses a mark that is not its body's now).
    if (newest && size >= RESEAT_ERROR && this.ownRise === 0 && at.was && at.mark !== undefined && this.walk.reseat?.(server, at.was, at.mark)) {
      for (let k = i; k < this.history.length; k++) this.history[k]!.feet = null;
      this.forgetStands();                                       // the fall is over: nothing recorded of it stands the mover again (R2123 (1)(b))
      this.correction = [0, 0, 0];
      this.correctionTicks = 0;
      this.tellPending();
      this.judgeAt = null;                                       // the guarantee: its judgement goes with it
      this.reseats++;
      return;
    }
    if (this.judgeSpread(i, e)) return;                          // the guarantee: a still body's spread the walk took back, laid whole
    if (size < CORRECTION_FLOOR) return;
    this.corrections.largest = Math.max(this.corrections.largest, size);
    if (size > SNAP_DISTANCE) {
      this.corrections.snapped++;
      this.walk.nudge(e[0], e[1], e[2], at.cmd.seq);
      return;
    }
    this.corrections.small++;
    if (this.correctionTicks <= 0 && this.judgeAt === null) {     // a new spread: the guarantee judges it once, past its last installment
      this.spreadHeard = this.seq;
      this.judgeAt = this.seq + SMOOTH_TICKS + 1;
    }
    this.correction = [this.correction[0] + e[0], this.correction[1] + e[1], this.correction[2] + e[2]];
    this.correctionTicks = SMOOTH_TICKS;
    this.correctionAck = at.cmd.seq;
    this.tellPending();                                          // the third delta: heard, merged with any still being spread
  }

  /**
   * The third delta's reds at fc7629e346 (`NetWalk.correctionRiseTaken`): the rise the walk laid itself since the last
   * command, taken off the correction still being spread before this command's prediction is recorded -- never laid
   * twice -- and the walk told the rest.
   */
  private absorbRise(): void {
    const t = this.walk.correctionRiseTaken?.() ?? 0;
    if (!(t > 0) || this.correctionTicks <= 0 || !(this.correction[1] > 0)) return;
    this.correction = [this.correction[0], Math.max(0, this.correction[1] - t), this.correction[2]];
    this.tellPending();
  }

  /**
   * The guarantee (a correction always converges; OT.R27, approved by part): the room's first snapshot whose ack is at or
   * past `judgeAt` -- the first command whose prediction shows every installment of the spread heard at `spreadHeard`
   * (the walls take an installment back on the tick after it is laid) -- measures what that spread achieved. If none of
   * the commands since the spread was heard moved the page itself (the stick at rest; no jump, action, lean or stance
   * press; the stance word unchanged), the body was grounded and in no motion of its own over the span to the ack
   * (`NetWalk.stillOver`), and the page's own feet AT THE ACK (the mover's as that command was sent, `Sent.body`) are
   * still more than `CORRECTION_BLOCKED_EPSILON_ADAPTATION` from the room's feet there, the walk took the
   * spread back and spreading again would be taken back again: that remainder is laid
   * whole in one nudge, the correction still being spread dropped (the lay covers it), the predictions recorded after the
   * ack no longer compared, counted. A moving page is spread as before (the room re-measures a moving body every
   * snapshot). Snapshots acking a command before `judgeAt` say nothing about the spread and do not move the judgement:
   * the corrections they bring are spread and judged with it (their acks lie inside the judged spread, so they measure
   * the same take-back), which is what lets acks later than the spread's length be judged at all. A spread still running
   * after its judgement declined is judged again (armed here). True when it laid one.
   * `i`: the acked entry; `e`: the error found there (already taken out of the predictions from `i` on).
   */
  private judgeSpread(i: number, e: readonly [number, number, number]): boolean {
    const at = this.history[i]!;
    // The review of e036f3b903, (1): a spread whose judgement declined goes on running while the room keeps finding the
    // page short -- each correction merges into it and restarts its installments, so it never ends and `reconcileFeet`
    // (which arms a judgement for a spread that starts with none running) never arms another: a still page its walls
    // hold stayed short of a room come to rest for good. Such a spread is judged again, armed at the first snapshot
    // that finds it running with no judgement pending.
    if (this.judgeAt === null) {
      if (this.correctionTicks > 0) { this.spreadHeard = this.seq; this.judgeAt = this.seq + SMOOTH_TICKS + 1; }
      return false;
    }
    if (at.cmd.seq < this.judgeAt) return false;
    this.judgeAt = null;
    // G1 (the fourth delta of f207e91d8f): judged and laid ON THE ACK -- the room's feet at the acked command (its
    // prediction there, `e` taken out of it) against the page's own feet at that same command, never the newest feet,
    // so nothing the body did after the ack is counted as taken back. The review of e036f3b903, (2): the page's own feet
    // there are the mover's as the command was sent (`body`), not "the prediction less the correction owed at the
    // send": the corrections merged after the send shift the prediction (`reconcileFeet`) and were owed there too, so
    // that difference overstated the feet by them, the remainder measured shrank as the lag grew, and at acks 6 behind
    // a page held 0.3-1.2 u short never had it laid.
    const body = at.body;
    if (!body || !at.feet) return false;
    const size = Math.hypot(at.feet[0] - body[0], at.feet[1] - body[1], at.feet[2] - body[2]);
    if (!(size > CORRECTION_BLOCKED_EPSILON_ADAPTATION) || size > SNAP_DISTANCE) return false;
    const MOVES = Button.Jump | Button.Action | Button.ActionHeld | Button.LeanLeft | Button.LeanRight | Button.Stance;
    let stance: number | null = null;
    for (const h of this.history) {
      if (h.cmd.seq <= this.spreadHeard) continue;                // the spread's commands to the newest: the page still all along
      if (h.cmd.forward !== 0 || h.cmd.right !== 0 || (h.cmd.buttons & MOVES) !== 0) return false;
      if (stance !== null && h.cmd.stance !== stance) return false;
      stance = h.cmd.stance;
    }
    if (stance === null) return false;                           // no command of the spread kept: nothing to judge by
    // G1, G2: and the body itself grounded and in no motion of its own over the judged span (a fall, a knock's flight, a
    // landing, a slide, a foot plant's turn step move it under still commands), read from the states the walk keeps.
    const last = this.history[this.history.length - 1]!;
    if (!at.feet || !last.feet || this.walk.stillOver?.(this.spreadHeard + 1, last.cmd.seq) !== true) return false;
    // C1: the ROOM's body at rest from the spread's start to the deciding ack -- the premise of the amount below, made true
    // by measurement (whatever moves the room's body shows in its own state), not by the page's list of its own motions.
    if (!this.roomAtRest(this.spreadHeard, at.cmd.seq, at.feet)) return false;
    // The amount: still grounded with no motion of its own from the spread's start to the newest command, the body moved
    // since the ack only as its walls rocked it (and the installments laid), and the room's body is still at the ack's
    // feet: so the remainder is laid from the page's feet now (the newest prediction, shifted by `e`, less `e` and the
    // correction still owed), which lands it at the room's feet whatever the walls did after the ack.
    const c = this.correctionTicks > 0 ? this.correction : [0, 0, 0];
    const r: [number, number, number] = [0, 1, 2].map((k) => at.feet![k]! - (last.feet![k]! - e[k]! - c[k]!)) as [number, number, number];
    this.correction = [0, 0, 0];
    this.correctionTicks = 0;
    this.tellPending();
    // The predictions recorded after the ack carried the correction dropped here (owed), which the lay replaced: they no
    // longer predict the page and are not compared (as a reseat's), or their snapshots would correct it again.
    for (const h of this.history) if (h.cmd.seq > at.cmd.seq) h.feet = null;
    this.blockedCorrections++;
    this.walk.nudge(r[0], r[1], r[2], at.cmd.seq);
    return true;
  }
  private spreadHeard = 0;
  private judgeAt: number | null = null;
  /** CORRECTION-BLOCKED-CONVERGES: the room's own states lately heard (ack, feet, velocity), newest last, at most 32. */
  private readonly roomSeen: { ack: number; at: [number, number, number]; v: [number, number, number] }[] = [];

  /**
   * The gate of `judgeSpread` (C1): the room's body at rest over the span -- every own state heard acking a command from
   * `from` to `to` shows the feet `at` (within `CORRECTION_ROOM_REST_EPSILON_ADAPTATION`) and no velocity, and there are
   * at least `CORRECTION_ROOM_REST_SNAPSHOTS_ADAPTATION` of them.
   */
  private roomAtRest(from: number, to: number, at: readonly [number, number, number]): boolean {
    let n = 0;
    for (const s of this.roomSeen) {
      if (s.ack < from || s.ack > to) continue;
      if (Math.hypot(s.at[0] - at[0], s.at[1] - at[1], s.at[2] - at[2]) > CORRECTION_ROOM_REST_EPSILON_ADAPTATION) return false;
      if (s.v[0] !== 0 || s.v[1] !== 0 || s.v[2] !== 0) return false;
      n++;
    }
    return n >= CORRECTION_ROOM_REST_SNAPSHOTS_ADAPTATION;
  }

  /** The third delta of 8abc30cf08 (`NetWalk.correctionPending`): the walk told the correction still to lay, zero when none. */
  private tellPending(): void {
    const c = this.correctionTicks > 0 ? this.correction : [0, 0, 0];
    this.walk.correctionPending?.(c[0]!, c[1]!, c[2]!);
  }

  /**
   * NET-WIRE's independent review (research 224 §4): the client's own record of the look gate's steps, for a walk that
   * keeps none (`NetWalk.reconcileFacing` absent): a shadow gate stepped on each sent command from the facing the walk
   * reported after the tick before (the open context: a walk with a scope's or a stance's limits keeps its own record,
   * as `WalkMode` does). The page's prediction is the walk's; the shadow only replays it at a correction.
   */
  private shadow = new LookGate('law', true);
  private readonly shadowLog = new LookLog();
  private shadowRef: { yaw: number; pitch: number } | null = null;
  private shadowStep(cmd: Command, facing: readonly [number, number] | null): void {
    if (!facing) { this.shadowRef = null; return; }
    if (this.shadowRef) {
      this.shadowLog.record(cmd.seq, this.shadow, cmd, OPEN_LOOK_CONTEXT, false, null);
      this.shadow.step(this.shadowRef, cmd, OPEN_LOOK_CONTEXT, false, null);
    }
    this.shadowRef = { yaw: facing[0], pitch: facing[1] };
  }
  /** The newest predicted facing (the walk's after its last tick), or null. */
  private lastFacing(): [number, number] | null {
    const f = this.history[this.history.length - 1]?.facing;
    return f ? [f[0], f[1]] : null;
  }

  private applyCorrection(): void {
    if (this.correctionTicks <= 0) return;
    const f = 1 / this.correctionTicks;
    const step: [number, number, number] = [this.correction[0] * f, this.correction[1] * f, this.correction[2] * f];
    this.correction = [this.correction[0] - step[0], this.correction[1] - step[1], this.correction[2] - step[2]];
    this.correctionTicks--;
    this.tellPending();                                          // the third delta: the remainder told before the installment is laid
    this.walk.nudge(step[0], step[1], step[2], this.correctionAck);
  }

  // ---- the clock and the others ----

  /** The server's tick now, as the newest snapshot and the time since it came say. */
  serverTick(now = performance.now()): number {
    const last = this.snaps[this.snaps.length - 1];
    return last ? last.snap.tick + ((now - last.at) / 1000) * TICK_HZ : 0;
  }

  /**
   * The tick the others are drawn at: `INTERP_DELAY_MS` behind the server (what a shot's rewind asks for), on the
   * playout clock (INV-SPECTATE fix A, `./playoutClock`; product track, the port's own netcode): slewed toward the
   * least-delayed arrivals rather than restarted at each, so the drawn time never steps at an arrival. With every arrival
   * on time it equals `serverTick(now)` less the delay, as before; in a snapshot gap it stops on the newest snapshot's
   * tick rather than running past it (review A1's starvation guard). `serverTick` itself is unchanged.
   */
  viewTick(now = performance.now()): number {
    return Math.max(0, this.playout.tick(now) - (INTERP_DELAY_MS / 1000) * TICK_HZ);
  }

  /**
   * R4-LADDER head 2's review F4: the view tick of the command the walk is making (`seq`, the next this client numbers),
   * fixed at its first read and carried by that command's batch (`tick`) -- one number for the page's count and the room's.
   */
  private commandView: { seq: number; tick: number } | null = null;

  /**
   * R4-LADDER head 2's review F4 (`../ladderSight` `SEEN_LADDER_HOLD_ADAPTATION`; the main controller's R2836): the other
   * bodies as the walk's ladder count reads them for command `seq` -- each body's traversal clip and feet in the snapshot
   * that command's view stands on (`ladderViewOf`: the command being made, or one run again): the oldest snapshot at or
   * after the view tick, else the newest. The room reads the same snapshot of its body history for that command (match
   * `room.ts` `seenLadders`, at the batch's `viewTick`). Nothing before a snapshot or while watching.
   */
  private ladderSeen(seq: number): SeenBody[] {
    const n = this.snaps.length;
    if (!n || this.watching) return [];
    const v = this.ladderViewOf(seq);
    let b = n - 1;
    while (b > 0 && this.snaps[b - 1]!.snap.tick >= v) b--;
    return this.snaps[b]!.snap.bodies.map((x) => ({ id: x.id, trav: x.trav, feet: x.feet }));
  }

  /**
   * R4-LADDER head 2's second review (L1, L3): the view tick of command `seq` as its batch carries it. The command being
   * made (the next this client numbers): fixed at its first read, the 32-bit value `encodeCommands` writes and the room
   * reads (L1). A command already sent and run again (a respawn's or a resume's replay, a knock's or a dance's re-run): the
   * view its own batch carried (`Sent.view`), as the room ran it (L3); one no longer kept (past `HISTORY`), the command
   * being made's.
   */
  private ladderViewOf(seq: number): number {
    const next = this.seq + 1;
    if (seq < next) {
      for (let i = this.history.length - 1; i >= 0; i--) {
        const h = this.history[i]!;
        if (h.cmd.seq === seq && h.view !== undefined) return h.view;
        if (h.cmd.seq < seq) break;
      }
    }
    if (this.commandView?.seq !== next) this.commandView = { seq: next, tick: Math.fround(this.viewTick()) };
    return this.commandView.tick;
  }

  /**
   * The two snapshots `bodies(now)` draws from, one choice for both it and `shownTick` (NCW-17): `t` the view tick;
   * `newer` the oldest snapshot newer than `t`, else the newest; `older` the one before it when the two bracket `t`
   * (null when `bodies` holds `newer`: nothing newer than `t` yet, or nothing older in hand). Null before a snapshot.
   */
  private drawnAt(now: number, lead = 0): { t: number; newer: Snapshot; older: Snapshot | null } | null {
    const n = this.snaps.length;
    if (!n) return null;
    const t = this.viewTick(now) - lead;                       // LATER 1709: the player's view's lead (`bodies`), else 0
    let b = n - 1;
    while (b > 0 && this.snaps[b - 1]!.snap.tick > t) b--;
    const newer = this.snaps[b]!.snap, older = b > 0 ? this.snaps[b - 1]!.snap : null;
    return { t, newer, older: older && newer.tick > t ? older : null };
  }

  /**
   * NCW-17 (the netcode wave's claim-versus-picture instrument, `docs/plans/2026-11-05-netcode-wave.md` section 7; a
   * labelled adaptation with no original, it changes nothing drawn or judged): the displayed tick, the room's tick the
   * drawn remote bodies stand at now -- what `bodies(now)` draws, by the same choice (`drawnAt`):
   * - when two snapshots bracket the view tick and `bodies` interpolates between them, the view tick itself
   *   (`viewTick(now)`, fractional);
   * - when `bodies` HOLDS a snapshot -- nothing newer than the view tick has come (a snapshot gap: since review A1's
   *   guard the view tick stops on the newest snapshot's tick, so the two are equal), or nothing older is in hand --
   *   that snapshot's tick, a whole number: above `viewTick(now)` only when every snapshot in hand is newer than the
   *   view tick (the first after a join);
   * - null before any snapshot (no body drawn).
   * One number for the frame: a body spawned between the two bracketing snapshots, which `bodies` draws whole from the
   * newer (NU-12 D6), is not told apart. The page's round carries it beside `viewTick` (`ClientEvent` `fire`'s
   * `shownTick`); nothing on the page or in the room is judged by it.
   */
  shownTick(now = performance.now()): number | null {
    const drawn = this.drawnAt(now);
    if (!drawn) return null;
    return drawn.older ? drawn.t : drawn.newer.tick;
  }

  /**
   * Every other body at the view tick: the feet, yaw and pitch between the two snapshots around it; the rest from the
   * newer. A body missing from the newer snapshot is gone; with nothing newer yet, the newest is held.
   * NU-12 B2 (research 328 §4.3 D5-D6, §5 B2; the build brief's F3): each body carries its seat's spawns the drawn
   * (newer) snapshot is past (`spawns`, `markSpawn`) -- `RemotePlayers` rebuilds the copy at a change -- and a body
   * spawned between the two snapshots is drawn whole from the newer, its feet not lerped from where it lay or stood:
   * the original places the rebuilt copy at its record (`FUN_00598b90` D:L455245-455324). Was: lerped across it.
   * PV-4b: a body watched AND drawn (`setCommandClockBody(id, true)`) takes its pose from its command clock
   * (`onCommandClock`); with none, or watched and not drawn, the list is the one above for every body.
   * LATER 1709 (a browser adaptation, the player's view only -- `../povLens` `PovLead`): `lead`, ticks the bodies are drawn
   * before the view tick (0, today's list); the 32 snapshots kept (`SNAPSHOTS`, about 64 ticks) reach the view's
   * `INTERP_DELAY_MS` plus the lead's cap of 24. A body on its command clock keeps its owner's command time (`now`).
   */
  bodies(now = performance.now(), lead = 0): (BodyState & { spawns?: number })[] {
    const drawn = this.drawnAt(now, lead > 0 ? lead : 0);
    if (!drawn) return [];
    const list = this.bodiesAt(drawn);
    return this.cmdDrawn ? this.onCommandClock(list, now) : list;
  }

  /** `bodies(now)`'s list on the room's ticks, from `drawnAt`'s two snapshots: today's, for every body. */
  private bodiesAt(drawn: { t: number; newer: Snapshot; older: Snapshot | null }): (BodyState & { spawns?: number })[] {
    const { t, newer, older } = drawn;
    const counted = (x: BodyState): BodyState & { spawns: number } => ({ ...x, spawns: this.spawnsAt(x.id, newer.tick) });
    if (!older) return newer.bodies.map(counted);
    const f = Math.max(0, Math.min(1, (t - older.tick) / (newer.tick - older.tick)));
    const before = new Map(older.bodies.map((x) => [x.id, x]));
    return newer.bodies.map((x) => {
      const o = before.get(x.id);
      const spawns = this.spawnsAt(x.id, newer.tick);
      if (!o || spawns !== this.spawnsAt(x.id, older.tick)) return { ...x, spawns };   // NU-12 D6: spawned between them
      const turn = shortTurn(o.yaw, x.yaw);
      return {
        ...x, spawns,
        feet: [o.feet[0] + (x.feet[0] - o.feet[0]) * f, o.feet[1] + (x.feet[1] - o.feet[1]) * f, o.feet[2] + (x.feet[2] - o.feet[2]) * f],
        yaw: wrapYaw(o.yaw + turn * f), pitch: o.pitch + (x.pitch - o.pitch) * f,
      };
    });
  }

  /**
   * BODY-SHADE (`../bodyShade` `BODY_SHADE_TICK_ORDER_READING`): where body `id` stood at the room's `tick` by the snapshots
   * in hand, by `bodies`' own law (between two, the line; spawned between them, the newer's whole), whatever was drawn; null
   * when no snapshot in hand is that old, or the body is in none there. Always the room's place, a command clock's body too.
   */
  placeAt(id: number, tick: number): [number, number, number] | null {
    let b = this.snaps.length - 1;
    while (b > 0 && this.snaps[b - 1]!.snap.tick > tick) b--;
    const newer = this.snaps[b]?.snap, older = b > 0 ? this.snaps[b - 1]!.snap : null;
    const x = newer?.bodies.find((q) => q.id === id);
    if (!newer || !x) return null;
    if (newer.tick <= tick) return [x.feet[0], x.feet[1], x.feet[2]];
    if (!older) return null;
    const o = older.bodies.find((q) => q.id === id);
    if (!o || this.spawnsAt(id, newer.tick) !== this.spawnsAt(id, older.tick)) return [x.feet[0], x.feet[1], x.feet[2]];
    return placeBetween(o.feet, x.feet, (tick - older.tick) / (newer.tick - older.tick));
  }

  /**
   * PV-4b (product track, a browser adaptation with no original -- LATER 735, research 402 s4): the watched body, when it
   * is drawn on its command clock, takes the feet, yaw and pitch of its owner's command time (`./commandClock` `at`, the
   * fraction between the two samples around it) in place of the room's tick's; every other field stays the list's own --
   * the alive bit, the stance, the item, the action, the serials, `spawns`: discrete state on the room's tick, so nothing a
   * round or the HUD reads moves. A dead body (a corpse moves on the room's ticks), a body with no usable clock (a
   * hostage, whose nibble is always 0; a protocol-15 room; a seat whose commands stopped) or a command time with no
   * sample keeps today's entry. The review's fold 2: so does a command time whose own sample is dead -- at a respawn the
   * drawn snapshot is alive while the command time can still sit at or before the last dead sample, and `at(k)` is then
   * the corpse: the alive check is made on the sample that would replace the entry, not only on the entry. Every other
   * entry is untouched. `list` is this call's own (built by `bodiesAt`).
   */
  private onCommandClock(list: (BodyState & { spawns?: number })[], now: number): (BodyState & { spawns?: number })[] {
    const i = list.findIndex((x) => x.id === this.cmdBody);
    if (i < 0 || !(list[i]!.flags & BodyFlag.Alive)) return list;
    const k = this.cmdClock.cmd(now);
    const at = k === null ? null : this.cmdClock.at(k);
    if (!at || !(at.flags & BodyFlag.Alive)) return list;
    list[i] = { ...list[i]!, feet: [at.feet[0], at.feet[1], at.feet[2]], yaw: at.yaw, pitch: at.pitch };
    return list;
  }

  /**
   * PV-4b (the player's-view lane; product track, a browser adaptation with no original -- LATER 735, research 402 s4):
   * the body whose owner's command clock is kept (`id`; null none) and whether `bodies()` draws it on that clock
   * (`drawn`) -- two switches: watched, the clock is fed and answers the rig (`commandClock`, `bodyAtCommand`) while
   * `bodies()` is today's for every body; drawn too, that one body's feet, yaw and pitch move to the clock. A change of id
   * (or to null) restarts the clock (its epoch rises); a change of `drawn` alone does not; the same pair again does
   * nothing (the page calls it every frame).
   */
  setCommandClockBody(id: number | null, drawn = false): void {
    if (id !== this.cmdBody) { this.cmdBody = id; this.cmdClock.reset(); }
    this.cmdDrawn = id !== null && drawn;
  }

  /**
   * PV-4b: the watched body's command time at `now` (fractional, unwrapped: `./commandClock` `cmd`) and the clock's epoch
   * (the rig rebuilds at a change); null when no body is watched or it has no usable clock.
   */
  commandClock(now = performance.now()): { cmd: number; epoch: number } | null {
    if (this.cmdBody === null) return null;
    const cmd = this.cmdClock.cmd(now);
    return cmd === null ? null : { cmd, epoch: this.cmdClock.epoch };
  }

  /** PV-4b: the watched body after command `k` (`./commandClock` `at`: a fraction is the lerp); null when none is watched or k is not kept. */
  bodyAtCommand(k: number): (BodyState & { spawns?: number }) | null {
    return this.cmdBody === null ? null : this.cmdClock.at(k);
  }

  /** PV-15: the watched body's seat's spawn count at command `k` (`./commandClock` `lifeAt`); null when none is watched or k is not kept. */
  lifeAtCommand(k: number): number | null {
    return this.cmdBody === null ? null : this.cmdClock.lifeAt(k);
  }

  /**
   * NU-12 B2: each other seat's `spawn` events (the room's, `room.ts` `spawn`, broadcast for every seat at a round's start,
   * a respawn, `abandon` and `rebuildWaiting`), each marked with the newest snapshot tick in hand when it came -- the room
   * sends a spawn before the snapshot that first has its body (its `clock()` before `snapshots()`; JSON and binary on
   * one ordered socket: `packages/central/test/roomSpawnOrder.test.ts`), so the snapshots past the mark draw the spawned
   * body -- and how many came before the marks kept (a mark older than every snapshot held counts for all of them).
   */
  private readonly spawnMarks = new Map<number, { before: number; ticks: number[] }>();
  private markSpawn(id: number): void {
    const m = this.spawnMarks.get(id) ?? { before: 0, ticks: [] };
    m.ticks.push(this.snaps[this.snaps.length - 1]?.snap.tick ?? -1);
    const oldest = this.snaps[0]?.snap.tick ?? -Infinity;
    while (m.ticks.length > 1 && m.ticks[0]! < oldest) { m.ticks.shift(); m.before++; }
    this.spawnMarks.set(id, m);
  }
  /**
   * LATER 1883 fold 2 (a BROWSER ADAPTATION; the design read `pilot/kill/DESIGN-1883-page-clock.md` section B): seat
   * `id`'s `spawn` events heard so far (0 for a seat never heard: a hostage's, as its drawn `spawns`) -- the life of an
   * event heard now on that seat's body (`RemotePlayers.flinch`, `died`, `reload`, `pushMotion`), on the counter that
   * gives a drawn body its `spawns` (`spawnsAt`).
   */
  spawnCount(id: number): number {
    const m = this.spawnMarks.get(id);
    return m ? m.before + m.ticks.length : 0;
  }
  /** Seat `id`'s spawns the snapshot at `tick` is past (0 for a seat whose spawn this client never heard). */
  private spawnsAt(id: number, tick: number): number {
    const m = this.spawnMarks.get(id);
    return m ? m.before + m.ticks.filter((at) => at < tick).length : 0;
  }

  /** DOORS: the doors as the newest snapshot has them (`Snapshot.doors`), or undefined before one or on a map without. */
  doors(): DoorWire[] | undefined {
    return this.snaps[this.snaps.length - 1]?.snap.doors;
  }

  /**
   * P7 (`DOOR_PREDICT_ADAPTATION`): the last command the room had run for this seat as of the newest snapshot (its
   * `own.ack`, the snapshot `doors` reads), or null before one or with no own body in it.
   */
  acked(): number | null {
    return this.snaps[this.snaps.length - 1]?.snap.own?.ack ?? null;
  }

  /**
   * P8's review F1 (`GATE_PREDICT_ADAPTATION`): the room's tick of the newest snapshot (`Snapshot.tick`), or null before
   * one -- the room's own clock, which a stall's burst of commands does not run ahead as it runs `acked`.
   */
  heardTick(): number | null {
    return this.snaps[this.snaps.length - 1]?.snap.tick ?? null;
  }

  /** Chain Reaction's hooks as the newest snapshot has them (`Snapshot.cranes`), or undefined on a map without. */
  cranes(): CraneWire[] | undefined {
    return this.snaps[this.snaps.length - 1]?.snap.cranes;
  }

  /**
   * Protocol 10 (MAP-03): the room's world as the room last named it -- the welcome's, or the newest snapshot that carried
   * one (protocol 11, NET-WIRE: a snapshot names it only when its revision or epoch changed) -- or undefined before one.
   */
  env(): EnvWire | undefined {
    return this.namedEnv ?? undefined;
  }
  /** The environment the room last named (the welcome's or a snapshot's), whatever its round: `env()`. */
  private namedEnv: EnvWire | null = null;

  /** The snapshot rate seen over the kept snapshots, a second's worth (the metrics' check on W3.R10). */
  snapshotRate(): number {
    const n = this.snaps.length;
    if (n < 2) return 0;
    const span = (this.snaps[n - 1]!.snap.tick - this.snaps[0]!.snap.tick) / TICK_HZ;
    return span > 0 ? (n - 1) / span : SNAPSHOT_HZ;
  }
}
