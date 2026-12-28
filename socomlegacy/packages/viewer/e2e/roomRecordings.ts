/**
 * RV-8a (web sprint 39; research 276 §8): two `.s2r` recordings for `./replayEngine.spec.ts`'s dance and rescue cases,
 * each produced by a REAL `Room` (`packages/match/src/room.ts`) built from the disc's data as the match server builds
 * one, recorded as a dedicated server records a map's room -- the real `RoomRecording` (`packages/match/src/replay/
 * files.ts` :335-394: the file opened at the first snapshot, the roster and the events before it carried in, no
 * command records) over the real `FileRecorder` (`recorder.ts`) -- and gzipped as the server's files are (`gzipReplay`). Every record after the header is one the room itself broadcast, listed or snapshotted: no
 * record is written here. What the test arranges goes through the room's own surface, as `test/replayBlastFall.test.ts`
 * and `test/replaySmoke.test.ts` arrange theirs -- seats said hello, still commands sent each tick as a page sends them,
 * bodies stood with `Walker.place`, a look laid with `MoverSim.allowSnap` (NET-LOOK's gate passed once, as the server
 * tests stage a facing), shots, a dance request and a hostage order sent as a page sends them -- and, for the rescue
 * only, explicit test placement: the hostage's physical follower and published position are initialized inside the
 * extraction zone. This replay fixture stages the rescue without walking the route; it does not test path traversal.
 * The rescue that follows -- `ExtractionAuthority.rescueTest`, the credit, every event -- is the room's.
 *
 * A browser adaptation's test fixture (REPLAY_ADAPTATION, PT.R3): nothing here reads or changes a game value. Node
 * only (the disc read off a directory, `node:zlib`); the spec and `test/replayRoomRecordings.test.ts` import it.
 *
 * The room is built as `MatchServer` builds a map's room (`packages/match/src/server.ts`): `start` (:420-429) reads the
 * clips (`loadSimClips`), the kit source (`loadKitSource`) and the mission list (`parseMissionList`); `parse` (:612-630)
 * reads the map (`simMapFromBytes` with the kits, `gameTypeOf`'s type), its skeletons (`loadSimSkeletons`) and its kits
 * (`simKitsFromBytes`); `room` (:591-610) forks the map (`forkSimMap`) and constructs the `Room`. The header is
 * `recording`'s (:665-675, `new RoomRecording(() => replays.open(header, ...))`) for a map's room (`kind` 'dedicated', no session, the commit unknown as on a server without
 * `GIT_COMMIT`), its wall clock fixed (`RV8A_STARTED_AT_PLACEHOLDER`). The room's clock is injected (`now`) and stepped
 * one tick at a time, as the replay tests step theirs.
 */
import { Buffer } from 'node:buffer';
import { FsAssetSource } from '@s2u/archive/node';
import { Zar, type AssetSource } from '@s2u/archive';
import {
  actorToWorldDir, actorToWorldPoint, AN_M8, gridCast, maxThrowDistance, parseMissionList, throwAnim, throwVelocity, type HullCast, type ThrowableRecord,
} from '@s2u/scene';
import { decodeRecords, gzipReplay, REPLAY_FORMAT_VERSION, type ReplayHeader, type ReplayRecord } from '../../match/src/replay/format';
import { FileRecorder } from '../../match/src/replay/recorder';
import { RoomRecording as ServerRecording } from '../../match/src/replay/files';
import { Room, type Conn } from '../../match/src/room';
import { forkSimMap } from '../../match/src/server';
import type { Hostage } from '../../match/src/extraction';
import { HostageFollow } from '../../match/src/hostageFollow';
import { HostagePathPlanner } from '../../match/src/hostagePath';
import {
  cameraLook, centreClaim, EYE_HEIGHT, faceToward, gameTypeOf, loadKitSource, loadSimClips, loadSimSkeletons, simKitsFromBytes,
  simMapFromBytes, probeLiftOf, type Command, type Rules,
} from '../src/sim';
import { PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ, type ClientEvent, type JoinProjectileWire, type ServerEvent } from '../src/net/protocol';
import { encodeCommands } from '../src/net/codec';
import { oneShotSeconds } from '../src/locomotion';
import { PlayerCamera } from '../src/playerCamera';
import { rootY } from '../src/mover';
import { bodyVolumes, rayBody, type StanceVolumes } from '../src/net/hitVolumes';
import { crosshairPick, pickSurfaces, ORDER_PICK_REACH_READING } from '../src/net/hostageOrder';
import { extractionPoints } from '../src/hostageMarks';
import { findVictoryArrangement } from './victoryArrangement';

type V3 = [number, number, number];

/**
 * The room's draw (`RoomOptions.random`): a constant, as `./victoryServer.ts` gives its room (`() => 0.1`), so the
 * dance's variant is the first, `victory_macarena` -- the longest (6.6 s playback, 205 keys: `test/victoryDisc.test.ts`),
 * which leaves the spec the most room inside it. A chosen test value with no original.
 */
export const RV8A_DRAW_PLACEHOLDER = 0.1;
/** The header's wall clock (`ReplayHeader.startedAt`): fixed, so a recording is the same each run. Not a game value. */
export const RV8A_STARTED_AT_PLACEHOLDER = '2026-10-11T00:00:00.000Z';
// MU2-14b (2026-10-17): no preroll. `RV8A_PREROLL_S_PLACEHOLDER` (60 s of the round run still before any staging) is
// retired: it kept a replay that plays from its open while the page's load hold warms up from reaching the dance before
// the spec paused it, because a dance the page had played was not told to it again -- LATER 31, fixed by PR #135
// (`RemotePlayers.resetVictories` on a replay's re-told welcome), so every seek re-tells the dance wherever the replay
// paused. Nothing else read it: the rescue's staging (the kneel, the order, the hold) runs from round 1's start, as
// another test stages it from the join. Research 276 §8.1's row, struck.
/** Seconds recorded after the dance's stop, and after the rescue (its fade, 1.33 s, run out). Chosen. */
export const RV8A_TAIL_S_PLACEHOLDER = 3;
/** The most rounds fired at the victim before the arrangement fails (`central/test/helpers/mapCheck.ts`'s `MAX_SHOTS`). */
export const RV8A_MAX_SHOTS_PLACEHOLDER = 10;
/** Seconds the killer's page waits for the room's offer (`victoryOffer` 'available') before the arrangement fails. Chosen. */
export const RV8A_OFFER_WAIT_S_PLACEHOLDER = 3;
/**
 * The order's staging in Desert Glory's jail, as another test stages it: the
 * seconds the hostage is left to kneel (0x17's sub-states), the leader's distances south of it (+z, clear of the other
 * two), and the pitch sweep's floor and step (degrees). Chosen test geometry; none a game value.
 */
export const RV8A_KNEEL_S_PLACEHOLDER = 5;
export const RV8A_LEADER_RANGES_PLACEHOLDER = [12, 15, 18, 21, 24] as const;
export const RV8A_PITCH_SWEEP_PLACEHOLDER = { floor: -70, step: 2.5 } as const;
/** Seconds the led hostage stands in the jail before the test places it in the zone: the spec's "before" window. Chosen. */
export const RV8A_LED_HOLD_S_PLACEHOLDER = 2;

/** A recording as the spec loads it: the gzip bytes, and the records read back through the format's reader. */
export interface RoomRecording {
  header: ReplayHeader;
  records: ReplayRecord[];
  truncated: boolean;
  /** The file's bytes, gzip (as `RoomRecording`'s closed files and the session service's segments). */
  gz: Uint8Array;
  /** What each seat's connection heard, text events only (the broadcasts and its own sends). */
  heard: ReadonlyMap<number, readonly ServerEvent[]>;
}

export interface DanceRecording extends RoomRecording {
  dancer: number; victim: number;
  /** The tick of the recorded `kill`. */
  kill: number;
  /** The recorded `victory` start: its tick, serial and clip; and its stop's tick (null: none recorded). */
  start: number; serial: number; clip: string; stop: number | null;
  /** The variant's length (`oneShotSeconds`, as `Room.requestVictory` times it) and its keys: the page's frame rule. */
  seconds: number; frames: number;
}

export interface RescueRecording extends RoomRecording {
  hostage: number; leader: number;
  /** The `hostageState` ticks: led (ai 9), the test's placement, rescued (ai 0x11). */
  led: number; placed: number; rescued: number;
  /** Where the hostage stood in the jail, and where the test placed it (the zone's centre: `extractionPoints`). */
  cell: V3; zone: V3;
}

/**
 * MU2-14f (RV-7c-2's laid smoke, seen rendered: research 276 §6): an AN-M8 thrown in a real room's round. `thrown` is
 * the tick the recording holds its `grenade` event at, `pid` the room's projectile id; `detonated` the first tick the
 * room's own join envelope (`Room.joinWire`, what it tells a joiner) holds it detonated -- pouring -- and `into` the
 * tick the spec seeks to (`SMOKE_SEEK_INTO_S` past `detonated`), `roomAt` the room's own entry there. `record` the
 * AN-M8 the room flew (the disc's `KitTable.throwables`, else the baked) and `hull` its flight surface
 * (`Room.hullCast`'s: the map's grid with its DefaultMaterial), for a fold's seek in Node.
 */
export interface SmokeRecording extends RoomRecording {
  thrower: number; thrown: number; pid: number; detonated: number; into: number;
  roomAt: JoinProjectileWire; record: ThrowableRecord; hull: HullCast;
}

/** The smoke grenade's name as a throw names it (`@s2u/scene` `AN_M8`: `zweapon.rdr`'s AN-M8). */
export const SMOKE_KIND = 'AN-M8';
/**
 * MU2-14f: seconds past the detonation the spec seeks to -- inside the pour (the AN-M8's 40 s `removal`), and inside
 * the file (`RV8A_TAIL_S_PLACEHOLDER` is recorded after it). A chosen test offset, not a game value.
 */
export const SMOKE_SEEK_INTO_S = 1;

/** A seat's connection: what it hears (`Conn`). */
class Heard implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

/** The disc's directory (the parent of `RUN/`) as the server's source. */
export const discSource = (dir: string): AssetSource => new FsAssetSource(dir);

/** A map's room as `MatchServer` builds it, recorded as its `recording` records one; seats 1 and 2 said hello and stepped to round 1. */
async function discRoom(source: AssetSource, stem: string, rules: Rules, smoke = false) {
  const clips = await loadSimClips(source);
  const kits = await loadKitSource(source);
  const missions = parseMissionList(Zar.parse(kits?.readerc ?? await source.read('RUN/READERC.ZAR')));
  const path = `RUN/${stem}.ZDB`, bytes = await source.read(path);
  const type = gameTypeOf(stem, missions);
  const parsed = { ...simMapFromBytes(bytes, path, kits), ...(type ? { gameType: type } : {}) };
  const skeleton = await loadSimSkeletons(source, path).catch(() => ({ seal: [], terrorist: [] }));
  const map = forkSimMap(parsed);
  const header: ReplayHeader = {
    format: REPLAY_FORMAT_VERSION, protocol: PROTOCOL_VERSION, build: { commit: 'unknown', dirty: false, branch: null, branchCreated: null },
    map: map.stem, rules, gameType: map.gameType !== undefined ? String(map.gameType) : null, tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ,
    kind: 'dedicated', serverName: null, startedAt: RV8A_STARTED_AT_PLACEHOLDER, session: null,
  };
  let now = 0;
  const chunks: Uint8Array[] = [];
  const room = new Room(map, clips, {
    rules, now: () => now, random: () => RV8A_DRAW_PLACEHOLDER,
    recorder: new ServerRecording(() => new FileRecorder(header, (b) => chunks.push(Uint8Array.from(b)))),
  }, skeleton, kits ? simKitsFromBytes(kits, bytes) : null);
  const seats = new Map<number, Heard>();
  for (const id of [1, 2]) {
    const c = new Heard();
    seats.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: map.stem, rules } as Extract<ClientEvent, { type: 'hello' }>, `10.0.0.${id}`);
  }
  if (smoke) {
    // The fixture chooses AN-M8 through the real ARMORY request before the first spawn builds its slot ring.
    const id = [1, 2].find(id => room.player(id)!.team === 'seal')!;
    room.text(id, { type: 'loadout', picks: [{ slot: 2, id: AN_M8.id }] });
    const answer = seats.get(id)!.of('loadout').at(-1);
    if (!answer || answer.refused !== null) throw Error(`${stem}: the smoke fixture's AN-M8 pick was refused`);
  }
  /** Each seat's look its commands carry once set (`look`); else its body's yaw, level. */
  const looks = new Map<number, { yaw: number; pitch: number }>();
  const seqs = new Map<number, number>();
  /** One tick: every seated player sends one still command (the page's cadence; none idles out), then the room steps. */
  const step = (): void => {
    for (const id of seats.keys()) {
      const p = room.player(id);
      if (!p) continue;
      const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
      seqs.set(id, seq);
      const l = looks.get(id);
      const command: Command = { seq, forward: 0, right: 0, yaw: l?.yaw ?? p.sim.walker.state.yaw, pitch: l?.pitch ?? 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [command] }));
    }
    now += 1000 / TICK_HZ;
    room.step();
  };
  const steps = (n: number): void => { for (let i = 0; i < n; i++) step(); };
  /** The look laid as given: NET-LOOK's gate passed once (`MoverSim.allowSnap`), as the server tests stage a facing (OT.R38). */
  const look = (id: number, yaw: number, pitch: number): void => { looks.set(id, { yaw, pitch }); room.player(id)!.sim.allowSnap(); steps(2); };
  const feet = (id: number): V3 => { const s = room.player(id)!.sim.walker.state; return [s.x, s.y, s.z]; };
  // Round 1: the classic room's launch countdown (`OWNER_LAUNCH_COUNTDOWN_S`), then `roundStart` (mapCheck's `connectRoom`).
  for (let k = 0; k < 120 * TICK_HZ && ![...seats.values()].every((c) => c.of('roundStart').length > 0); k++) step();
  if (![...seats.values()].every((c) => c.of('roundStart').length > 0)) throw Error(`${stem}: the room did not start round 1`);
  const close = (): RoomRecording => {
    room.closeRecording('done');
    const raw = Buffer.concat(chunks.map((c) => Buffer.from(c)));
    const out = decodeRecords(new Uint8Array(raw));
    return { header, records: out.records, truncated: out.truncated, gz: gzipReplay(new Uint8Array(raw)), heard: new Map([...seats].map(([id, c]) => [id, c.events])) };
  };
  return { room, seats, step, steps, look, looks, feet, close };
}

type DiscRoom = Awaited<ReturnType<typeof discRoom>>;

/**
 * The dance's staging of a kill: `victim` stood where the room's own eligibility offers a dance at his corpse beside
 * `killer` (`./victoryArrangement` `findVictoryArrangement`: the production mover's placement and `victoryEligibility`),
 * then shot dead by `killer` through the room's fire path (`mapCheck.ts` `fireAt`'s claim: `faceToward`,
 * `centreClaim`), at most `RV8A_MAX_SHOTS_PLACEHOLDER` rounds. The kill is the room's.
 */
function shootDead(r: DiscRoom, stem: string, killer: number, victim: number): void {
  const { room, steps, look, feet } = r;
  const d = room.player(killer)!, v = room.player(victim)!;
  const plan = findVictoryArrangement(room.map.grid, { alive: d.alive, ready: true, team: d.team, position: feet(killer) }, v.team);
  if (!plan) throw Error(`${stem}: no floor-checked, eligible place for the victim beside the killer`);
  if (!v.sim.walker.place(plan.spawnAt[0], plan.spawnAt[1] + probeLiftOf('stand'), plan.spawnAt[2])) throw Error(`${stem}: the victim's place has no floor`);
  steps(20);                                                     // the victim's frames at the place (the shooter's rewind)
  for (let shot = 0; shot < RV8A_MAX_SHOTS_PLACEHOLDER && room.player(victim)!.alive; shot++) {
    const target = feet(victim);
    target[1] += 12;                                             // the body's mark (mapCheck's old 12; the victim here is always a terrorist, BODY at 12 -- SCUBA-BAND)
    const aim = faceToward({ feet: feet(killer), posture: d.sim.walker.posture }, target);
    look(killer, aim.yaw, aim.pitch);
    const f = d.cone.frame(d.sim.seq)!;
    const from: V3 = [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]];
    const eye = cameraLook(f).eye;
    const c = centreClaim(f, from, Math.hypot(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]));
    room.text(killer, { type: 'fire', seq: d.sim.seq, from: c.from, dir: c.dir, eye: c.eye, aim: c.aim, weapon: 0, viewTick: room.tick } as ClientEvent);
    steps(12);
  }
  if (room.player(victim)!.alive) throw Error(`${stem}: ${RV8A_MAX_SHOTS_PLACEHOLDER} rounds did not kill the victim`);
}

const eventsOf = (records: readonly ReplayRecord[]) =>
  records.flatMap((r) => (r.kind === 'event' ? [{ tick: r.tick, event: r.event }] : []));

/**
 * The dance (RE-1's case): Bravo (seat 2, a SEAL by the join rule) and Alpha (seat 1, a Terrorist) on MP2 (classic).
 * Alpha is stood 20 units from Bravo where the room's own eligibility offers a dance at his corpse
 * (`./victoryArrangement` `findVictoryArrangement`: the production mover's placement and `victoryEligibility`); Bravo
 * shoots him dead through the room's fire path (`mapCheck.ts` `fireAt`'s claim: `faceToward`, `centreClaim`); when the
 * room offers Bravo the dance (`victoryOffer` 'available') his page asks it as the page does (`{ type: 'victory',
 * request }`, `../src/victory` `VictoryPage`); the room starts it, ends it at its length and broadcasts both.
 * `RV8A_TAIL_S_PLACEHOLDER` seconds follow the stop.
 */
export async function danceRecording(source: AssetSource): Promise<DanceRecording> {
  const r = await discRoom(source, 'MP2', 'classic');
  const { room, seats, step, steps } = r;
  const dancer = [1, 2].find((id) => room.player(id)!.team === 'seal')!, victim = dancer === 1 ? 2 : 1;
  shootDead(r, 'MP2', dancer, victim);
  const offered = (): boolean => seats.get(dancer)!.of('victoryOffer').at(-1)?.status === 'available';
  for (let k = 0; k < RV8A_OFFER_WAIT_S_PLACEHOLDER * TICK_HZ && !offered(); k++) step();
  if (!offered()) throw Error(`MP2: the room offered no dance (${JSON.stringify(seats.get(dancer)!.of('victoryOffer').at(-1) ?? null)})`);
  room.text(dancer, { type: 'victory', request: 1 } as ClientEvent);
  const told = seats.get(victim)!.of('victory');
  if (!told.length || !told[0]!.clip) throw Error('MP2: the room did not start the dance');
  const variant = room.map.victory!.variants.find((x) => x.name === told[0]!.clip)!;
  const seconds = oneShotSeconds(variant.motion.playback!, variant.clip.frameCount);
  for (let k = 0; k < (seconds + 1) * TICK_HZ && seats.get(victim)!.of('victory').length < 2; k++) step();
  steps(RV8A_TAIL_S_PLACEHOLDER * TICK_HZ);
  const out = r.close();
  const ev = eventsOf(out.records);
  const kill = ev.find((e) => e.event.type === 'kill' && e.event.victim === victim)!;
  const dances = ev.filter((e): e is { tick: number; event: Extract<ServerEvent, { type: 'victory' }> } => e.event.type === 'victory' && e.event.id === dancer);
  const start = dances.find((e) => e.event.clip)!;
  const stop = dances.find((e) => e.tick >= start.tick && e.event.serial === start.event.serial && !e.event.clip) ?? null;
  return {
    ...out, dancer, victim, kill: kill.tick, start: start.tick, serial: start.event.serial, clip: start.event.clip!, stop: stop?.tick ?? null,
    seconds, frames: variant.clip.frameCount,
  };
}

const yawToward = (from: readonly number[], to: readonly number[]): number => (Math.atan2(-(to[0]! - from[0]!), -(to[2]! - from[2]!)) * 180) / Math.PI;

/**
 * The rescue (RE-3's case): Bravo (seat 2, a SEAL) and Alpha (seat 1) on Desert Glory (MP6, EXTRACTION, classic). The
 * first hostage (body 240) is left to kneel; Bravo is stood in the jail south of it and orders FOLLOW as his page does
 * (another test's staging: the page's own third-person camera line, `PlayerCamera`
 * on the hull, taken only where the page's pick finds the hostage) -- the room leads it (state 9, Bravo its leader).
 * After `RV8A_LED_HOLD_S_PLACEHOLDER` the TEST PLACES THE HOSTAGE at the extraction zone's centre (its physical
 * follower and published position, initialized together as on round reset), and the room's own
 * rescue test rescues it (0x11, Bravo the rescuer, credited); `RV8A_TAIL_S_PLACEHOLDER` seconds follow.
 */
export async function rescueRecording(source: AssetSource): Promise<RescueRecording> {
  const r = await discRoom(source, 'MP6', 'classic');
  const { room, steps, look } = r;
  const ext = room.extraction;
  if (!ext) throw Error('MP6: the room has no hostages (not EXTRACTION)');
  const leader = [1, 2].find((id) => room.player(id)!.team === 'seal')!;
  const h = ext.hostages[0]!;
  steps(RV8A_KNEEL_S_PLACEHOLDER * TICK_HZ);
  const cell: V3 = [h.at[0], h.at[1], h.at[2]];
  const volumes = (x: Hostage): StanceVolumes | null => (room as unknown as { hostageVolumes(x: Hostage): StanceVolumes | null }).hostageVolumes(x);
  /** The page's camera line at the leader's frame (`WalkMode.cameraTick` -> `PlayerCamera.tick`), and whether its pick finds `h`. */
  const pageLine = (yaw: number, pitch: number): { eye: V3; dir: V3 } | null => {
    const p = room.player(leader)!, s = p.sim.walker.state, cam = new PlayerCamera(room.map.grid ?? null);
    for (let i = 0; i < 8; i++) cam.tick([s.x, s.y, s.z], yaw, pitch, rootY(p.sim.walker.posture));
    // The game's eye (`aim`: `fireAim` = `placed`, the order's claim), never the drawn one H309's clearance moves.
    const view = cam.view(1), eye = view.aim.eye;
    const d = [view.far[0] - eye[0], view.far[1] - eye[1], view.far[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
    const line = { eye: [eye[0], eye[1], eye[2]] as V3, dir: [d[0]! / l, d[1]! / l, d[2]! / l] as V3 };
    const hit = rayBody(line.eye, line.dir, ORDER_PICK_REACH_READING, bodyVolumes(h.at, h.yaw, ext.posture(h), volumes(h)));
    const far: V3 = [line.eye[0] + line.dir[0] * ORDER_PICK_REACH_READING, line.eye[1] + line.dir[1] * ORDER_PICK_REACH_READING, line.eye[2] + line.dir[2] * ORDER_PICK_REACH_READING];
    return crosshairPick(hit ? [{ id: h.id, distance: hit.t }] : [], pickSurfaces(room.map.grid!, line.eye, far, room.map.defaultMaterial ?? '')).picked === h.id ? line : null;
  };
  const tried: string[] = [];
  led: for (const d of RV8A_LEADER_RANGES_PLACEHOLDER) {
    if (!room.player(leader)!.sim.walker.place(cell[0], cell[1] + 0.5, cell[2] + d)) { tried.push(`${d}u: no floor`); continue; }
    steps(3);
    const s = room.player(leader)!.sim.walker.state, yaw = yawToward([s.x, s.y, s.z], cell);
    for (let pitch = 0; pitch >= RV8A_PITCH_SWEEP_PLACEHOLDER.floor; pitch -= RV8A_PITCH_SWEEP_PLACEHOLDER.step) {
      look(leader, yaw, pitch);
      const line = pageLine(yaw, pitch);
      if (!line) continue;                                       // the page offers nothing here
      room.takeDrops();
      room.text(leader, { type: 'hostageOrder', seq: room.player(leader)!.sim.seq, hostage: h.id, cmd: 4, eye: line.eye, dir: line.dir } as ClientEvent);
      steps(1);                                                  // the order decided once the command after it has run
      const drops = room.takeDrops();
      if (h.leader === leader) break led;
      tried.push(`${d}u pitch ${pitch}: ${JSON.stringify(drops)}`);
    }
  }
  if (h.leader !== leader) throw Error(`MP6: the room took no FOLLOW (${tried.slice(-6).join('; ')})`);
  steps(RV8A_LED_HOLD_S_PLACEHOLDER * TICK_HZ);
  const zone = extractionPoints(room.map.ai)[0];
  if (!zone) throw Error('MP6: no extraction zone (kind 1) on sub-map 0');
  // Test staging: initialize the physical body as well as its published position, as round reset does.
  // Writing only h.at is overwritten by the next FOLLOW tick's authoritative mover position.
  h.motion = new HostageFollow(new HostagePathPlanner(room.map.ai!), room.map.grid, [zone[0], zone[1], zone[2]], h.yaw);
  h.at = h.motion.feet;
  if (!ext.inZone(h)) throw Error(`MP6: the zone's centre ${JSON.stringify(zone)} is not in its own zone`);
  const placedAt = room.tick + 1;                                // the next step's snapshot is the first to show it
  for (let k = 0; k < TICK_HZ && h.ai.state !== 0x11; k++) steps(1);
  if (h.ai.state !== 0x11) throw Error('MP6: the room did not rescue the hostage in its zone');
  steps(RV8A_TAIL_S_PLACEHOLDER * TICK_HZ);
  const out = r.close();
  const states = eventsOf(out.records).filter((e): e is { tick: number; event: Extract<ServerEvent, { type: 'hostageState' }> } => e.event.type === 'hostageState' && e.event.id === h.id);
  const led = states.find((e) => e.event.ai === 9 && e.event.leader === leader)!;
  const rescued = states.find((e) => e.event.ai === 0x11)!;
  return { ...out, hostage: h.id, leader, led: led.tick, placed: placedAt, rescued: rescued.tick, cell, zone: [zone[0], zone[1], zone[2]] };
}

/**
 * MU2-14f (RV-7c-2's laid smoke seen rendered; research 276 §6): the SEAL (seat 2 by the join rule) and seat 1 on MP2
 * (classic). Once round 1 has started the SEAL throws an AN-M8 at half power along his facing, as a page throws one: the
 * launch `test/helpers/smokeRecording.ts` makes (`throwAnim`, `throwVelocity` from the command's frame, `room.test.ts`'s
 * M-8 thrower), named by a command the room has already run, so the room decides it at once, between two steps -- the
 * case REPLAY_SMOKE_FLIGHT_READING holds exact. Fixture setup selects AN-M8 through the room's actual ARMORY
 * loadout request before the first spawn, then leaves one smoke in that slot's source-capacity ring. The kit and its
 * ring stay aligned; `Player.grenades` is a derived read-only total (research 361 §1), never an inventory write.
 * The throw, its flight, its bounces, its detonation and its pour are the room's own (`Room.throwGrenade`,
 * `flyGrenades`). The room broadcasts the `grenade` event (to the other seat; the recorder takes it). The room is stepped
 * until its own join envelope (`Room.joinWire`) holds the canister detonated, then `SMOKE_SEEK_INTO_S` on (the room's
 * entry there kept), then `RV8A_TAIL_S_PLACEHOLDER`.
 */
export async function smokeRecording(source: AssetSource): Promise<SmokeRecording> {
  const r = await discRoom(source, 'MP2', 'classic', true);
  const { room, seats, steps } = r;
  const thrower = [1, 2].find((id) => room.player(id)!.team === 'seal')!, other = thrower === 1 ? 2 : 1;
  steps(2);                                                      // the thrower's command frames at rest
  const p = room.player(thrower)!;
  for (let left = p.grenades[SMOKE_KIND] ?? 0; left > 1; left--) p.equipmentSlots.spend(SMOKE_KIND, 2);
  const record = (room as unknown as { throwable(name: string): { record: ThrowableRecord } | null }).throwable(SMOKE_KIND)?.record;
  if (!record) throw Error('MP2: the room knows no AN-M8 record');
  const f = p.cone.frame(p.sim.seq);
  if (!f) throw Error('MP2: the thrower has no command frame');
  const anim = throwAnim(0.5, 0, 'stand');
  const launch = throwVelocity(0.5, 0, anim.offset, maxThrowDistance('stand'));
  const from = actorToWorldPoint(f.feet, f.yaw, anim.offset), velocity = actorToWorldDir(f.yaw, launch.velocity);
  room.takeDrops();
  room.text(thrower, { type: 'throw', seq: p.sim.seq, kind: SMOKE_KIND, from: [from[0], from[1], from[2]], velocity: [velocity[0], velocity[1], velocity[2]] } as ClientEvent);
  const told = seats.get(other)!.of('grenade').find((e) => e.kind === SMOKE_KIND);
  if (!told || told.pid === undefined) throw Error(`MP2: the room took no AN-M8 throw (${JSON.stringify(room.takeDrops())})`);
  const pid = told.pid;
  const entry = (): JoinProjectileWire | undefined => room.joinWire().projectiles?.find((x) => x.pid === pid);
  let detonated = -1;
  for (let k = 0; k < (record.fuse + 5) * TICK_HZ && detonated < 0; k++) {
    steps(1);
    if (entry()?.state === 'detonated') detonated = room.tick;
  }
  if (detonated < 0) throw Error(`MP2: the AN-M8 did not detonate (${JSON.stringify(entry() ?? null)})`);
  const into = detonated + Math.round(SMOKE_SEEK_INTO_S * TICK_HZ);
  while (room.tick < into) steps(1);
  const live = entry();
  const roomAt = live ? structuredClone(live) : undefined;       // kept as it stands now: the tail steps on
  if (!roomAt || roomAt.state !== 'detonated') throw Error(`MP2: the AN-M8 is not pouring at ${into} (${JSON.stringify(roomAt ?? null)})`);
  steps(RV8A_TAIL_S_PLACEHOLDER * TICK_HZ);
  const out = r.close();
  const thrown = eventsOf(out.records).find((e) => e.event.type === 'grenade' && e.event.pid === pid);
  if (!thrown) throw Error('MP2: the recording holds no grenade event for the AN-M8');
  return {
    ...out, thrower, thrown: thrown.tick, pid, detonated, into, roomAt, record,
    hull: gridCast(room.map.grid!, room.map.defaultMaterial ?? ''),
  };
}

/** RV2-00: the two-round recording's round ticks: each round's recorded `roundStart` and `roundOver`, round 1 then 2. */
export interface TwoRoundsRecording extends RoomRecording {
  starts: readonly [number, number];
  overs: readonly [number, number];
}

/**
 * RV2-00 (the replay viewer redesign plan, `docs/plans/2026-11-02-replay-viewer-redesign.md`): a classic match's first
 * two rounds on MP2, two seats, recorded as `discRoom` records the dance -- the room's launch countdown before round 1
 * (the timeline's unnumbered launch span), then each round ended by a kill: the Terrorist stood beside the SEAL and
 * shot dead by him (`shootDead`, the dance's staging), the room's own elimination decides the round and broadcasts
 * `roundOver`, and after its hold (`ENGINE_READ_S` + ROUND COMPLETE) its own `roundStart` of round 2. The file is closed
 * `RV8A_TAIL_S_PLACEHOLDER` seconds after round 2's `roundOver`, inside the hold, so it holds exactly two `roundStart`s.
 * The committed `test-fixtures/replay/mp2-classic-two-rounds.s2r` is this function's `gz`, written as it is; the
 * fixture's test records it again and compares the bytes. A browser adaptation's test fixture (REPLAY_ADAPTATION).
 */
export async function twoRoundsRecording(source: AssetSource): Promise<TwoRoundsRecording> {
  const r = await discRoom(source, 'MP2', 'classic');
  const { room, seats, step, steps } = r;
  const heard = (type: 'roundStart' | 'roundOver'): number => seats.get(1)!.of(type).length;
  for (const round of [1, 2]) {
    for (let k = 0; k < 30 * TICK_HZ && heard('roundStart') < round; k++) step();
    if (heard('roundStart') < round) throw Error(`MP2: the room did not start round ${round}`);
    const killer = [1, 2].find((id) => room.player(id)!.team === 'seal')!, victim = killer === 1 ? 2 : 1;
    shootDead(r, 'MP2', killer, victim);
    for (let k = 0; k < 120 * TICK_HZ && heard('roundOver') < round; k++) step();   // the elimination's watch and hold run first
    if (heard('roundOver') < round) throw Error(`MP2: the room did not end round ${round}`);
  }
  steps(RV8A_TAIL_S_PLACEHOLDER * TICK_HZ);
  if (heard('roundStart') !== 2) throw Error(`MP2: the tail reached round ${heard('roundStart')}`);
  const out = r.close();
  const ev = eventsOf(out.records);
  const at = (type: 'roundStart' | 'roundOver'): [number, number] => {
    const ticks = ev.filter((e) => e.event.type === type).map((e) => e.tick);
    if (ticks.length !== 2) throw Error(`MP2: the recording holds ${ticks.length} ${type} events`);
    return [ticks[0]!, ticks[1]!];
  };
  return { ...out, starts: at('roundStart'), overs: at('roundOver') };
}
