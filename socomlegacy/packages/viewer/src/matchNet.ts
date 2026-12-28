import { itemClass, probeGround, selectFloor, type Grid, type Loadout, type Side } from '@s2u/scene';
import type { FlyCamera } from './camera';
import type { LoadedMap } from './loadMap';
import { kitRecords, wireLoadout, type PlayerLoadout } from './loadout';
import type { MatchCapabilities } from './matchCore';
import { sideLoadoutOf } from './matchCore';
import type { MatchFirearm } from './matchFirearm';
import type { NetClient } from './net/client';
import { replayingKept } from './net/keptEvents';
import { BodyFlag, STANCE_CODES, type BodyState, type Team } from './net/protocol';
import { probeLiftOf, rootY, type Stance } from './mover';
import { GAME_ASPECT, PlayerCamera } from './playerCamera';
import type { NetPageDeps } from './netPage';
import type { PlayClips } from './play';
import { PovCamera, type PovBody, type PovPose } from './povCamera';
import { scenicViews } from './spectatorView';
import type { SpectatorBody } from './spectatorView';

/**
 * PV-5b (the player's view; product track, a browser adaptation with no original -- research 402, plan PV.R3): what the
 * player's view reads of the page's match client -- the watched body's command clock (PV-4b): `NetClient`'s three, the
 * same on a replay's client (`./replay/replayClient` `asNetClient`).
 */
export type PovNet = Pick<NetClient, 'setCommandClockBody' | 'commandClock' | 'bodyAtCommand'> & Partial<Pick<NetClient, 'lifeAtCommand'>>;

/**
 * SPECTATE-PITCH (8a's finding 13; research 382 s7): the pitch, in degrees, the original's FOLLOW camera
 * (`spectateFollow`, the spectator's follow and the dead player's teammate view) turns by for a watched remote body --
 * not the body's replicated aim. [the dead watcher's view: measured by the rig's capture Q6, 2026-11-13 (r0004, n = 6
 * runs, level within 0.0005 u at rest and 0.07 u walking); the spectator's follow: reading, pending review, measured
 * at rest only] The camera aims along the bound
 * actor's look quaternion `+0x1070` (`FUN_00297410` D:L140992-140999). The look's one writer, `FUN_005af470`
 * (D:L466564), runs from the body's set-up with pitch 0 (`FUN_00553ea0` D:L419805), from the pitch routine
 * `FUN_00594600` (D:L452953) and from three camera helpers writing the local actor's look (`FUN_002b3580`,
 * D:L142196, D:L142259, D:L142320); `FUN_00594600` runs for the local pad (`FUN_005966a0` D:L453866), an AI
 * (`FUN_005fe880` D:L510366), the
 * local actor's camera (`FUN_002980d0` D:L141633-141636, bound == own) and the dead watcher's camera state 7
 * (`FUN_00295f20` D:L140144, on the bound actor's controller `cam+0xc4`, `FUN_002956e0` D:L139725-139728), where the
 * watcher's OWN stick orbits the view (Q6: about 23 u, the watched controller's `+0x130` unmoved; its path not read)
 * -- research 248 s3's orbit, not built. No
 * writer of a remote controller's pitch `+0x130` from the network was found (a search of every writer, not a proof).
 * Measured point at rest: the rig's 2026-11-12 captures (dead player, state 7; lobby spectator, state 0) hold the
 * stored eye and target level in 6974 of 7011 and 6968 of 6986 samples, the rest torn reads -- partial support at
 * rest, with the watched player never touching his vertical stick, not a changing pitch. Q6 (2026-11-13) held the
 * dead watcher's view level on every frame while the watched player pitched -70 to +60 degrees, the remote's look the
 * identity throughout; the spectator's capture under a changing pitch is owed (research 382 s7).
 */
export const WATCHED_LOOK_PITCH_READING = 0;

/**
 * ONE-WIRE (web research 222): the `NetPage` deps of a page's match, built once for both pages -- `/testroom`
 * (`./main` `connectNet`) and the front end's (`./matchMount` `join`). The shared hooks are written here, once; a page's
 * own additions ride on them (`MatchNetHooks`); every other dep is the page's own (`rest`), and one that would shadow a
 * shared hook is refused, so each hook lands in one place. The capabilities switch (`./matchCore`) decides which parts'
 * hooks a page may hand the room: a part that is off has its hooks refused when given, and its required hooks stand
 * empty (the front end's `remoteGrenade`); one that is on must be given them.
 */

/** What the shared deps read: the page's match parts. */
export interface MatchNetParts {
  caps: MatchCapabilities;
  walk: NetPageDeps['walk'];
  remote: NetPageDeps['remote'];
  hud: NetPageDeps['hud'];
  /**
   * SPECTATOR-VIEW W6: `setMagnification` and `lookOptions` (INVERT PITCH) optional for the stand-ins with no projection.
   * PV-5b: `placeView`, `setViewNear` and `setSubjectOffset`, the player's view's; without `placeView` it never draws.
   * R4P-220: `setSubjectFeet`, the drawn body's feet for the view's own shake (POV_SHAKE_ADAPTATION); absent, none.
   */
  fly: Pick<FlyCamera, 'setPose'> & Partial<Pick<FlyCamera, 'setMagnification' | 'lookOptions' | 'aspect' | 'placeView' | 'setViewNear' | 'setSubjectOffset' | 'setSubjectFeet'>>;
  loadouts: Pick<PlayerLoadout, 'picks' | 'type' | 'seated' | 'setType' | 'unseated' | 'roomAnswer'> & Partial<Pick<PlayerLoadout, 'setEquipmentLimit' | 'setRoomBans' | 'held' | 'tables'>>;
  firearm: Pick<MatchFirearm, 'records' | 'roundEffects' | 'roundImpact' | 'died' | 'spawnKit'> & Partial<Pick<MatchFirearm, 'hurt' | 'threatThrow' | 'setSubjectView'>> & {
    /** NET-REFILL: `setNetRefill` optional for the stand-ins that build no `Fire`. */
    fire: Pick<MatchFirearm['fire'], 'undoReload' | 'restoreReload' | 'refundRound'> & Partial<Pick<MatchFirearm['fire'], 'setNetRefill' | 'setPressWindow'>>;
  };
  clips(): PlayClips | null;
  /** The map on screen (its arsenal, its scenic views); null before it. */
  map(): LoadedMap | null;
  /** The page's side (`./matchCore` `matchSide`). */
  side(): Side;
  /** The page's own body to the side's (`./teamBody`): the side now when no team is given. */
  followTeam(team?: Team | null): void;
  /**
   * The parts' round-start clear (the front end's: `./matchThrow` `roundStart`, the firearm's marks and footprints), run
   * as `newRound` and `abandoned` where the ARMORY is off, and ahead of the ARMORY's own two (`./matchArmory`: a pending
   * change dropped and the screen closed; a pending change sent) where it is on (PAR-2: the front end's). `/testroom`
   * hands none: its ARMORY's glue (`./armoryGlue`) carries the same clear with its own lines. Absent: none.
   */
  roundClear?(): void;
  /** A screen over the game (the loading screen's hold; `/testroom`'s WEAPON EXCHANGE and ARMORY). */
  menuOpen(): boolean;
  /**
   * PV-5b: the page's match client (`NetPage.client`: a live room's, or a replay's through `asNetClient`), read each
   * frame the player's view runs; absent or null, the view never draws (the follow shows, PV.R6).
   */
  povNet?(): PovNet | null;
}

/** A page's own additions to the shared hooks, each run after the shared line. */
export interface MatchNetHooks {
  /** The room's answer to a loadout request, as a loadout: WEAPON EXCHANGE shows the kit the room will spawn (`PART_HOOKS.exchange`). */
  answered?(kit: Loadout): void;
  /** After a respawn's kit and body (`/testroom`: the pouch refilled, WEAPON EXCHANGE closed over the kit). */
  respawned?(): void;
  /** After the page's own death (`/testroom`: the action button's hold cancelled, XR-06). */
  died?(): void;
}

/**
 * The `NetPage` deps each switchable part owns, listed once: a page whose switch has the part on owes every one of them
 * (in its own deps: the part is its), one whose switch has it off may hand none -- and a required one (`remoteGrenade`)
 * then stands empty here. A part's new hook is one line in its list (sprint 30 wave 4: PF-36's `tagOwnProjectile` and
 * `detonateProjectile` under the throwables, PF-34's `drops` and `kitChanged` under the world drops; research 234 s6,
 * 235 s5) -- optional in `NetPageDeps`, so a page with the part off is handed no stand-in.
 */
export const PART_DEPS = {
  /**
   * The room's projectiles flown on the page; its own told apart on a rejoin (PF-28); PF-36 (research 235 s4): the
   * room's pid for the page's own throw or charge (`placed`), a resting charge set off in the room (`detonate`).
   */
  throwables: ['remoteGrenade', 'ownProjectiles', 'staleThrow', 'tagOwnProjectile', 'detonateProjectile', 'whiteOut', 'sceneRound', 'sceneProjectile', 'sceneProjectiles'],   // LOW-2 (research 223 s6): a stale throw's item back; P2: the room's white-out
  /** PF-34 (research 234 s5, s6): the room's drops on the page (a welcome's set too), the page's live kit after a pickup (`kit`). */
  worldDrops: ['drops', 'kitChanged'],
  sound: ['reloadSound', 'afterShotSound', 'deathVoice', 'hurtVoice', 'ring', 'roundAudio', 'objective', 'escorteeVoice'],   // HX-4a: the escortee's YES
  taunts: ['taunt'],                                  // web research 301: the room's taunts heard (`./matchTaunts`)
  chat: ['communication'],                            // web research 302: the room's tactical orders and messages heard (`./matchChat`)
  voice: ['voiceFloor', 'voiceFrame'],                // SVC-20b-page: the page's floor entry and the room's voice frames (`./voice/voiceClient`)
  /** The seat's ARMORY, and its glue at the round's start and an abandon (`./armoryGlue`; note 222 §4, 12). */
  armory: ['armory', 'armoryOpen', 'joined', 'newRound', 'abandoned'],
  /** HX-4a (research 239 s7): a hostage's state for the orders' part (`./hostagePage` `state`). */
  hostages: ['hostageState'],
  replay: ['client'],                                 // PT-18 (W35.R5, research 244 §1): the replay's client factory; /testroom's null outside the mode
} as const satisfies Partial<Record<keyof MatchCapabilities, readonly (keyof NetPageDeps)[]>>;

/**
 * PAR-1 (research 253): the page's own additions (`MatchNetHooks`) a switchable part owns, listed as `PART_DEPS` lists
 * the deps -- owed by a page whose switch has the part on, refused from one that has it off, at run time and by the
 * typecheck (`PageHooks`). WEAPON EXCHANGE's `answered` (`./matchExchange` `netHooks`): the room's answer on the menu.
 */
export const PART_HOOKS = {
  exchange: ['answered'],
} as const satisfies Partial<Record<keyof MatchCapabilities, readonly (keyof MatchNetHooks)[]>>;

type PartDeps = typeof PART_DEPS;
/** The deps of the parts a switch has on (`true` as a literal): owed. */
type OnDeps<C extends MatchCapabilities> = { [K in keyof PartDeps]: C[K] extends true ? PartDeps[K][number] : never }[keyof PartDeps];
/** The deps of the parts a switch has off (`false` as a literal): refused. */
type OffDeps<C extends MatchCapabilities> = { [K in keyof PartDeps]: C[K] extends false ? PartDeps[K][number] : never }[keyof PartDeps];
/**
 * A page's own deps on its switch: the parts' it mounts owed, the parts' it does not refused -- checked by the typecheck
 * on a switch of literal booleans (`TESTROOM_CAPABILITIES`, `FRONT_END_CAPABILITIES`), and at run time on any switch.
 */
export type PageDeps<C extends MatchCapabilities> =
  Partial<NetPageDeps> & Required<Pick<NetPageDeps, OnDeps<C>>> & { [K in OffDeps<C>]?: never };
type PartHooks = typeof PART_HOOKS;
type OnHooks<C extends MatchCapabilities> = { [K in keyof PartHooks]: C[K] extends true ? PartHooks[K][number] : never }[keyof PartHooks];
type OffHooks<C extends MatchCapabilities> = { [K in keyof PartHooks]: C[K] extends false ? PartHooks[K][number] : never }[keyof PartHooks];
/** A page's own hooks on its switch: the parts' it mounts owed, the parts' it does not refused (`PageDeps`' rule). */
export type PageHooks<C extends MatchCapabilities> =
  MatchNetHooks & Required<Pick<MatchNetHooks, OnHooks<C>>> & { [K in OffHooks<C>]?: never };
/** The part-owned deps `NetPage` requires: an empty one stands in where the part is off. */
const PART_DEFAULTS: Partial<NetPageDeps> = { remoteGrenade: () => {} };

export function matchNetDeps<C extends MatchCapabilities>(p: MatchNetParts & { caps: C }, h: NoInfer<PageHooks<C>>, rest: NoInfer<PageDeps<C>>): NetPageDeps {
  const { caps, loadouts, firearm } = p;
  const defaults: Partial<NetPageDeps> = {};
  for (const [part, keys] of Object.entries(PART_DEPS) as [keyof MatchCapabilities, readonly (keyof NetPageDeps)[]][]) {
    for (const key of keys) {
      if (!caps[part] && key in rest) throw new Error(`matchNetDeps: ${key} is the ${part}'s, which this page does not mount`);
      if (caps[part] && !(key in rest)) throw new Error(`matchNetDeps: ${key} is owed: the ${part} is mounted`);
      if (!caps[part] && key in PART_DEFAULTS) Object.assign(defaults, { [key]: PART_DEFAULTS[key] });
    }
  }
  for (const [part, keys] of Object.entries(PART_HOOKS) as [keyof MatchCapabilities, readonly (keyof MatchNetHooks)[]][]) {
    for (const key of keys) {
      if (!caps[part] && key in h) throw new Error(`matchNetDeps: ${key} is the ${part}'s, which this page does not mount`);
      if (caps[part] && !(key in h)) throw new Error(`matchNetDeps: ${key} is owed: the ${part} is mounted`);
    }
  }
  // The round's decal and air clear (NetPage's `roundStart` and `abandoned`: CMPExitState L76084; the level left) is the
  // ARMORY's glue on `/testroom`; with the ARMORY off it is the parts' own (the MATCH-THROW review's finding 1), and with
  // it on and the parts' own handed (PAR-2: the front end's), the parts' first, then the ARMORY's two (below).
  if (!caps.armory && p.roundClear) {
    const clear = p.roundClear;
    defaults.newRound = () => { clear(); };
    defaults.abandoned = () => { clear(); };
  }
  // FUN_002998f0 kind 2 -> FUN_00296f10 -> FUN_0029bf70: a followed actor uses the same pass as a player.
  // Kept across frames; neither a target switch nor a different map inherits the previous obstruction (research 382 §2).
  let following: { id: number; grid: Grid | null; map: LoadedMap | null; camera: PlayerCamera } | null = null;
  // PV-5b (the player's view; research 402 s1-s2, plan PV.R6): one rig for the watched body, rebuilt as `following` is --
  // a new id, ground grid or map -- and when the command clock's epoch changes (a reset of its numbers: a rig built on
  // the old ones could otherwise hold on a hole that never fills). `povDrawn`: the body and the pose the last call put on
  // the page (the camera, the near plane, the sway's offset, the hide), so the first frame it is not drawn gives each back,
  // once -- whichever path that frame takes: the view's own fallback, the warm call, a reset, or the follow (PV-6a's
  // `SpectatorView` returns before `follow` on a drawn frame, so a follow frame is never a drawn one).
  let pov: { id: number; grid: Grid | null; map: LoadedMap | null; epoch: number; rig: PovCamera } | null = null;
  let povDrawn: { id: number; pose: PovPose } | null = null;
  const povUndraw = (): void => {
    if (!povDrawn) return;
    const { pose } = povDrawn;
    povDrawn = null;
    // PV-5b review F2: `placeView` leaves the fly camera's own look (and its glide) where the last `setPose` put it, so the
    // free camera after the view would turn and strafe from a stale look: it is handed the last drawn eye and look, as it
    // is handed the follow's today. `setPose` also clears the glide and the finger's owed look and puts the FOV at rest
    // (PV-7b's lens ends with the view); it touches neither the magnification, the screen offset nor the near plane,
    // which are given back after it. A follow frame's own `setPose` comes after this and stands.
    // PV-SPAWN-FACING (the owner's report on v0.4.22, 2026-11-14): never while the page's own walker walks (`povFrame`'s
    // guard). The undraw runs at the watcher's own spawn (the page's `spawn` -> `unbench` -> `SpectatorView.reset`), after
    // the walk's respawn has set the fly camera's look to the spawn's facing; the fly camera is the walk's, which reads its
    // look every tick, so the stale watched pose would overwrite the room's facing -- the camera swung and the body turned.
    // The rest is given back as before; the free camera (the watcher still dead or spectating) still gets the pose (F2).
    if (p.walk.mode?.() !== 'walk') p.fly.setPose({ x: pose.eye[0], y: pose.eye[1], z: pose.eye[2], yaw: pose.yaw, pitch: pose.pitch });
    p.fly.setViewNear?.(null);                         // the map's near plane (`FlyCamera.setViewNear`, the walk's own writer)
    p.fly.setSubjectOffset?.(0, 0);
    p.fly.setSubjectFeet?.(null);                      // R4P-220: no body drawn, no view shake (POV_SHAKE_ADAPTATION)
    p.remote.setPovHidden?.(null);
    p.firearm.setSubjectView?.(null);                 // PV-7b: after `setPose`, so the FOV's one writer ends on the page's own
  };
  const povReset = (): void => { povUndraw(); pov = null; p.povNet?.()?.setCommandClockBody(null); };
  /**
   * The rig run for `body` on its command clock: its pose, or null when it cannot be drawn (PV.R6: no client, the page's
   * own player walking, no clock, the subject dead, no sample). `net.setCommandClockBody(id, false)` first: watched, its
   * clock fed, `bodies()` today's -- the caller sets `drawn` only on a frame it places the camera.
   */
  const povFrame = (body: SpectatorBody): PovPose | null => {
    const net = p.povNet?.() ?? null;
    if (!net) return null;
    // PV-4b's review: a body drawn on its clock moves for every reader of `bodies()` (the throws', the mount's, the
    // actions'), so a page whose own player walks never watches one -- whatever its spectator view asks.
    if (p.walk.mode?.() === 'walk') { net.setCommandClockBody(null); return null; }
    net.setCommandClockBody(body.id, false);
    const c = net.commandClock();
    if (!c || !(body.flags & BodyFlag.Alive)) return null;   // PV-4b: null across a respawn or a replay's reset too
    const grid = p.walk.gridOfGround?.() ?? null, map = p.map();
    if (!pov || pov.id !== body.id || pov.grid !== grid || pov.map !== map || pov.epoch !== c.epoch) {
      pov = { id: body.id, grid, map, epoch: c.epoch, rig: new PovCamera({ grid }) };
    }
    // The root and its posed flag exactly as `spectateFollow` passes them: the drawn pose's, the same for every k.
    const posed = p.remote.cameraRoot?.(body.id) ?? null;
    const traversal = body.travRootY;
    const root = posed ?? (traversal !== undefined && Number.isFinite(traversal) ? traversal : rootY(STANCE_CODES[body.stance ?? 0] ?? 'stand'));
    const at = (k: number): PovBody | null => {
      const b = net.bodyAtCommand(k);
      // PV-15: the seat's spawn count at k, so the rig's history stops at a spawn (absent on a client that has none)
      return b ? povBody(b, root, posed !== null, grid, net.lifeAtCommand?.(k) ?? null) : null;   // a miss allocates nothing
    };
    return pov.rig.frame({ at }, c.cmd, p.fly.aspect?.() ?? GAME_ASPECT);
  };
  const resetFollow = (): void => { following = null; povReset(); };
  const shared: NetPageDeps = {
    walk: p.walk, remote: p.remote, hud: p.hud, clips: () => p.clips(),
    // The live kit's records for the page's own; another side's type's kit on the map for a team's.
    weapons: (team) => (team ? kitRecords(p.map()?.arsenal?.table ?? null, sideLoadoutOf(p.map(), team)) : firearm.records()),
    // Protocol 7: a shot's item by id; the side's picks for a (re)seat; the room's answer to a request (M9).
    // MAP-10b: a turret's round names its emplaced weapon (PKM TURRET 205, LMG TURRET 207: `turretRecords`), never a kit's.
    recordOf: (id) => { const t = p.map()?.arsenal?.table; return t?.records.get(id) ?? t?.turretRecords?.get(id) ?? null; },
    picks: (team) => loadouts.picks(team),
    equipmentLimit: (limit) => loadouts.setEquipmentLimit?.(limit),
    roomBans: (bans) => loadouts.setRoomBans?.(bans),            // ROOM-BANS
    // Protocol 9: the page's type per side, for the hello and each request.
    types: () => ({ seal: loadouts.type('seal'), terrorist: loadouts.type('terrorist') }),
    // A seat taken: the room's type held (S2 round 3), the page's choice asked for again; a demotion ends a staging.
    seated: (team, char) => loadouts.seated(team, char),
    stageType: (side, type) => loadouts.setType(side, type, true),
    unseated: () => loadouts.unseated(),
    loadoutAnswer: (kit, refused, request, char) => {
      // Refused: back to the last list the room accepted (the kit it holds) and the type it holds (protocol 9); taken:
      // that list and type are the ones it holds. Each answer settles its own request (an older one's, a staged type's).
      loadouts.roomAnswer(p.side(), kit, refused, request, char);
      if (!h.answered) return;
      const l = wireLoadout(kit);
      if (l) h.answered(l);
    },
    // KIT-HELD: the room's held type, picks and kit for the side (`PlayerLoadout.held`), so WEAPON EXCHANGE opens on them.
    kitHeld: (team, char, picks, kit) => { loadouts.held?.(team, char, picks, kit); },
    menuOpen: () => p.menuOpen(),
    spectate: (pose) => { resetFollow(); if (pose) p.fly.setPose(pose); },
    spectateFollowReset: resetFollow,
    spectateFollow: (body, dt, ease) => {
      // PV-5b review F1: a view drawn last frame given back (else nothing), and its body watched, not drawn: `bodies()`
      // today's from the next frame, the clock and the rig kept for the view's return, as the warm call keeps them (the
      // warm call's own `(id, false)`; null only where the page's own player walks, as `povFrame` has it).
      if (povDrawn) {
        const id = povDrawn.id;
        povUndraw();
        p.povNet?.()?.setCommandClockBody(p.walk.mode?.() === 'walk' ? null : id, false);
      }
      const grid = p.walk.gridOfGround?.() ?? null, map = p.map();
      if (!following || following.id !== body.id || following.grid !== grid || following.map !== map) {
        following = { id: body.id, grid, map, camera: new PlayerCamera(grid) };
      }
      const camera = following.camera;
      camera.ease = ease === true;   // INV-SPECTATE C: the dead player's teammate view only (`SpectatorView.followWatched`)
      camera.nearAspect = p.fly.aspect?.() ?? GAME_ASPECT;
      // The peek stays the watched body's: the camera's lean `DAT_004161c0` eases toward the BOUND actor's lean byte
      // `+0x375` (`FUN_002998f0` D:L141961-141976), which a record's apply writes (`FUN_002be150` D:L162319).
      camera.peek = body.peek ?? 0;
      // The remote body was posed immediately before SpectatorView.frame. The no-mesh fallback is the player's
      // existing measured stance/traversal root, not the old fixed standing offset (FUN_0029a950, research 382 §2).
      const posed = p.remote.cameraRoot?.(body.id) ?? null;
      const traversal = body.travRootY;
      const root = posed ?? (traversal !== undefined && Number.isFinite(traversal) ? traversal : rootY(STANCE_CODES[body.stance ?? 0] ?? 'stand'));
      camera.tick(body.feet, body.yaw, WATCHED_LOOK_PITCH_READING, root, Math.max(0, dt), posed !== null);
      const view = camera.view(1), dx = view.target[0] - view.eye[0], dy = view.target[1] - view.eye[1], dz = view.target[2] - view.eye[2];
      p.fly.setPose({ x: view.eye[0], y: view.eye[1], z: view.eye[2],
        yaw: Math.atan2(-dx, -dz) * 180 / Math.PI, pitch: Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI });
    },
    // PV-5b (`./spectatorView` POV_VIEW_ADAPTATION): the watched body's own picture -- placed by `placeView`, never
    // `setPose` (which resets the FOV and clamps the pitch; the FOV is PV-7b's while the view is on); the head view's
    // near plane, the sway's offset and the hidden body set on a drawn frame, given back on the first frame not drawn.
    spectatePov: (body) => {
      const pose = p.fly.placeView ? povFrame(body) : null;
      // LATER 897 (PV.R6): a head view on a turret is the turret's camera, which the rig does not rebuild: the follow.
      if (!pose || (pose.head && p.remote.mounted?.(body.id) === true)) { povUndraw(); return false; }
      p.povNet?.()?.setCommandClockBody(body.id, true);   // drawn: on this frame only (the next frame's bodies() reads it)
      p.fly.placeView!(pose.eye, pose.target);
      p.fly.setViewNear?.(pose.near);                    // null: the map's
      p.fly.setSubjectOffset?.(pose.offset[0], pose.offset[1]);
      // R4P-220, POV_SHAKE_ADAPTATION (the owner's criterion: the view receives every event the living player it shows
      // does): the drawn body's feet -- living, or `povFrame` drew none -- which a blast's shake is measured from.
      p.fly.setSubjectFeet?.(body.feet);
      p.remote.setPovHidden?.(pose.head ? body.id : null);
      // PV-7b: the watched player's lens on the page (`MatchFirearm.setSubjectView`), once the camera is placed.
      const net = p.povNet?.() ?? null, c = net?.commandClock() ?? null;
      p.firearm.setSubjectView?.(net && c ? { id: body.id, cmd: c.cmd, epoch: c.epoch, at: (k) => net.bodyAtCommand(k), spawns: (k) => net.lifeAtCommand?.(k) ?? net.bodyAtCommand(k)?.spawns ?? 0, pose } : null);
      povDrawn = { id: body.id, pose };
      following = null;                                // review F3: the follow after the view starts fresh, as at a new bind
      return true;
    },
    // PV-5b: the warm call, while the follow shows -- the rig ticked on the subject's commands and the pose discarded, so
    // the wall pass's history is the owner's when the view is chosen. Nothing placed, nothing hidden; a view drawn on the
    // last frame is given back (the sub-mode turned off). Its cost: one camera tick a command crossed, a burst caught up
    // to `POV_MAX_TICKS_ADAPTATION` (PV-10a: 90, the warm window) in one frame, or a rebuild's `POV_WARM_TICKS_ADAPTATION`
    // (90) once at a bind, a seek or an epoch -- never more than 91 ticks in a frame.
    spectatePovWarm: (body) => { povUndraw(); povFrame(body); },
    // PV-10a (finding 6, the exit side; `NetPage.frame`): the view drawn last frame and switched off since -- before this
    // frame's `bodies()` -- the body let go of the command clock's pose, so the frame the view is left draws it where the
    // follow expects it. That and nothing else: it only ever passes `false` (PV-4b's binding cannot be broken by it); the
    // camera, near plane, offset, hide and lens are given back by the follow's `povUndraw` later in the same frame, after
    // the body's play has run. The entry side and a fallback frame inside the mode stay as they are (the body hidden or at
    // rest there; rarer).
    spectatePovIdle: () => { if (povDrawn) p.povNet?.()?.setCommandClockBody(povDrawn.id, false); },
    spectatePovReset: povReset,
    // PV-6b (PV.R6): the page's client carries the view -- a replay's `viewCarried` (protocol 16 or over), else carried.
    spectatePovCarried: () => { const c: object | null | undefined = p.povNet?.(); return !(c && 'viewCarried' in c && c.viewCarried === false); },
    spectateMagnify: (m) => p.fly.setMagnification?.(m),   // W6: the scenic zoom on the page's projection (`FlyCamera.setMagnification`)
    spectatePitchSign: () => (p.fly.lookOptions?.().invertPitch ? -1 : 1),   // review B1: INVERT PITCH (DAT_003df198), the camera's own option
    scenicViews: () => scenicViews(p.map() ?? {}),   // PF-31: mission.rdr's Scenic_Views (the map may load after the page)
    // The parts' (`PART_DEPS`) come from the page that mounts them; a required one of a part it does not mount stands empty.
    remoteGrenade: () => {},
    roundEffects: firearm.roundEffects,              // another's round: its effects (and its report, where the sound is)
    roundImpact: firearm.roundImpact,                // INT-NET-2: the own round's blood, the room's body hit
    undoReload: () => { firearm.fire.undoReload(); },   // PF-18 (research 218 §2.1): the room dropped the page's reload in its flinch
    // LOW-2 (research 223 s6): the room refused the page's reload or round stale -- the magazine as the room has it.
    staleReload: (id) => { firearm.fire.restoreReload(id); },
    pressWindow: (until) => { firearm.fire.setPressWindow?.(until); },   // LATER 72: the delay window as the room counts it
    staleRound: (shot) => { firearm.fire.refundRound(shot); },
    netRefill: (rule) => { firearm.fire.setNetRefill?.(rule); },   // NET-REFILL (research 312 §5): the match's rule to the page's Fire
    died: () => { firearm.died(); h.died?.(); },     // MATCH-04: the view state to 0 at once (`./matchFirearm` `died`)
    ownHurt: () => { firearm.hurt?.(); },            // j5t3o2iU: the own body hurt and alive, FUN_00597b00's motors (`./matchFirearm` `hurt`)
    // The server's fresh kit at this spawn (room.ts, FUN_00599f00): the side's type's kit or its pick, the primary in the
    // hand, every magazine full. Protocol 9: the body follows the type the room rebuilt it as (after the kit, so the new
    // body is hung afresh).
    respawned: (kit, char) => { firearm.spawnKit(p.side(), kit ?? null, char ?? null); p.followTeam(); h.respawned?.(); },
    // The seat's side (welcome, promoted): the page's own body is the side's (`./teamBody`).
    teamChanged: (team) => p.followTeam(team),
  };
  const owned = new Set<string>(Object.values(PART_DEPS).flat());
  for (const key of Object.keys(rest)) {
    if (key in shared && !owned.has(key)) throw new Error(`matchNetDeps: ${key} is a shared hook (./matchNet); add to it, do not shadow it`);
  }
  const deps: NetPageDeps = { ...shared, ...defaults, ...rest };
  if (caps.armory && p.roundClear) {
    const clear = p.roundClear, newRound = deps.newRound, abandoned = deps.abandoned;
    deps.newRound = () => { clear(); newRound?.(); };
    deps.abandoned = () => { clear(); abandoned?.(); };
  }
  // THREAT-MARKS (research 321 section 2.6): another's throw at its release lights the page's marks (GrenadeState ->
  // FireGrenade `FUN_005bd030` D:L474178, TickExplosives `FUN_005c1970` D:L477133 -> `FUN_005c5340`'s threat block), then
  // flies as before. Not a projectile a welcome hydrates (`phase` given: in flight already, no release here); not the
  // Detonator's fire (a verb, no projectile); not a placed charge (`FireGrenade` places class 0x97, ids 151-170, with no
  // release, D:L474155-474180; the charge branch of TickExplosives, `FUN_005bc730`, none either). A launched round and a
  // death drop light as a throw (THREAT_LAUNCHER_READING, THREAT_DEATH_DROP_PLACEHOLDER); each event once
  // (THREAT_DOUBLE_THROW_READING).
  if (firearm.threatThrow) {
    const thrown = deps.remoteGrenade, threatThrow = firearm.threatThrow;
    deps.remoteGrenade = (kind, from, velocity, owner, pid, phase, ageTicks) => {
      // Review F4: the table `threatThrow` resolves the record in -- the map's, else the live kit's (`./matchFirearm`).
      const table = p.map()?.arsenal?.table ?? loadouts.tables?.() ?? null;
      // F2 (R2749, JOINER_KEPT_PRESENTATION_READING): a throw kept from the load is folded, not announced -- no mark lights
      // for it, as a direct welcome's hydrate lights none; it still flies (the core steps it silently).
      if (!replayingKept() && threatThrown(kind, phase, table?.arsenal.byName.get(kind)?.id ?? null)) threatThrow(kind, from, owner);
      if (ageTicks !== undefined) thrown(kind, from, velocity, owner, pid, phase, ageTicks);
      else thrown(kind, from, velocity, owner, pid, phase);
    };
  }
  return deps;
}

/**
 * PV-5b: the watched body after a command as the rig takes it (`./povCamera` `PovBody`): the feet, look, peek, view state,
 * sway and stance at that command off the wire; the root and its posed flag handed in (the drawn pose's, as
 * `spectateFollow`'s); the floor normal's y the walker's own pick under those feet (`selectFloor(probeGround(grid, x, z),
 * y + probeLiftOf(stance), y)`, as `RemotePlayers` picks another body's floor for its tilt), asked only prone -- the one
 * posture whose eye reads it (`./cameraRig` `scopeEye`) -- and 1 off a grid or on a miss. No drawn height: a remote body
 * has none (LATER 96's drawn-only offset is the page's own walker's), so `drawn` is absent.
 */
function povBody(b: BodyState, root: number, posed: boolean, grid: Grid | null, life: number | null = null): PovBody {
  const stance: Stance = STANCE_CODES[b.stance] ?? 'stand';
  let floorNormalY = 1;
  if (stance === 'prone' && grid) {
    const floor = selectFloor(probeGround(grid, b.feet[0], b.feet[2]), b.feet[1] + probeLiftOf(stance), b.feet[1]);
    if (floor) floorNormalY = floor.normal[1];
  }
  return {
    feet: b.feet, yaw: b.yaw, pitch: b.pitch, peek: b.peek < 0 ? -1 : b.peek > 0 ? 1 : 0, root, posed,
    view: b.view ?? 0, sway: [b.swayX ?? 0, b.swayY ?? 0], floorNormalY, stance, ...(life !== null ? { life } : {}),
  };
}

/**
 * THREAT_LAUNCHER_READING (SCOPE section 2): the under-barrel round's release is read (`firepoint_203`, `FUN_005be9a0`
 * D:L475518-475529 into the pellet loop); a standalone launcher's and a turret's rounds (MGL, M79, LAW, RPG, the MGL
 * turret: the room's `launchRound`, `launchRocket`, `turretLaunch`) are taken to light the same way with the round's
 * record -- `FUN_005be9a0`'s item-class branches and `FUN_005c5340`'s id switch after D:L479229 unread.
 */
export const THREAT_LAUNCHER_READING = 'light, with the round\'s Sound_Radius' as const;

/**
 * THREAT_DEATH_DROP_PLACEHOLDER (SCOPE section 2): the local chain death `FUN_00547af0` -> `FUN_005b8920` ->
 * `FUN_005c5340` is read (an armed throwable dropped lights, ids 0x97-0x9a and 0x9e aside, D:L471757-471759); whether the
 * net death path runs it for a remote body is not: the room's `deathDrop` `grenade` lights as a throw.
 */
export const THREAT_DEATH_DROP_PLACEHOLDER = 'light' as const;

/**
 * THREAT_DOUBLE_THROW_READING (SCOPE 1.2): whether an observing console runs TickExplosives for a remote thrower's kit
 * beside GrenadeState -> FireGrenade, lighting one throw twice, is unread: one `grenade` event lights once.
 */
export const THREAT_DOUBLE_THROW_READING = 'once per grenade event' as const;

/**
 * THREAT_RELEASE_GATES_READING (SCOPE 1.2): the throw's gate `DAT_00650948` (D:L477068) and the death drop's
 * `DAT_00650988` (D:L471803) hold 0x01 in the r0001 ELF and no code writes them directly; a write through a pointer is
 * not excluded. Taken open.
 */
export const THREAT_RELEASE_GATES_READING = 'pass' as const;

/**
 * THREAT-MARKS: whether a `grenade` event is a release that lights the marks -- a live one (no `phase`), not the
 * Detonator's, not a placed charge's (item class 0x97, `FUN_003d1a60` D:L324331-324352: `itemClass` 'explosive'); `id` the
 * item's id by its name in the map's table, else the live kit's (`loadouts.tables()`, the same table `threatThrow` uses),
 * or null when neither names it (its record then decides, none lighting).
 */
export function threatThrown(kind: string, phase: unknown, id: number | null): boolean {
  if (phase !== undefined || kind === 'Detonator') return false;
  return id === null || itemClass(id) !== 'explosive';
}

