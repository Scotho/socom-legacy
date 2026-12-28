import { Matrix4, type Group, type PerspectiveCamera } from 'three';
import { FlyCamera, gameCameraNear } from '../camera';
import { padInput } from '../gamepad';
import type { PlayData } from '../motionTable';
import { actionRoots } from '../mover';
import { NetClient, type NetOptions } from '../net/client';
import { isDead, overall } from '../net/damage';
import { epochNewer, TICK_HZ, type Team, type ServerEvent } from '../net/protocol';
import { enterKeptReplay, KEPT_PRESENTATION_EVENTS, keptLaunchStart, leaveKeptReplay, markKeptEvent, markKeptPassed, replayingKept } from '../net/keptEvents';
import { keptAged, keptSilentHud, keptSilentSound, keptSince } from './keptSilent';
import { oneShotSeconds } from '../locomotion';
import { Play } from '../play';
import { GamePad } from '../setupPad';
import { WalkMode } from '../walk';
import { GameFrameAccumulator, itemClass, tracerKindFor, tracerRound, UNITS_PER_METRE, type Loadout, type WeaponRecord } from '@s2u/scene';
import type { EffectData } from '../effectData';
import type { FireEvent, FireWeapon } from '../fireCore';
import { walkingEffects, type WalkingCallerNode } from './walkingEffects';
import { walkingGrenades } from './walkingGrenades';
import { walkingMenus, type WalkingMenus } from './walkingMenus';
import { walkingExchange } from './walkingExchange';
import { walkingTalk, type WalkingTalk } from './walkingTalk';
import type { MatchTauntsDeps } from '../matchTaunts';
import { PerimeterWatch } from '../perimeterWatch';
import type { RoundAudioHost } from '../roundAudioHost';
import type { SoundData } from '../soundData';
import type { ScoreRow } from '../net/protocol';
import { RemoteAfterShots } from '../remoteAfterShot';
import { padButtonsDown } from '../weaponExchange';
import type { StartMenuOptions } from '../startMenu';
import { throwPoseEnds } from '../throwPose';
import { blindGlow, blindWash, glowLength } from '../flashRules';
import { BLIND_KEYS } from '@s2u/scene';
import type { SceneObject } from './sceneFrame';
import { BAKED_LOADOUT, typeLoadout, wireKit } from '../loadout';
import type { WalkingSound } from './sound';
import { bodyModel, type PrototypeHud, type SceneFrame } from './sceneFrame';
import type { WalkingMap, BodyRig } from './runtimeAssets';
import { boardTap } from './boardTap';
import { walkingHostages } from './walkingHostages';
import { walkingHud } from './walkingHud';
import { aimPoint } from '../playerCamera';
import { handReticleType } from '../reticle';
import { ThreatMarks } from '../threatMarks';
import { scopeBitmaps } from '../sights';
import { prototypeLobbyLifecycle } from './lobbyLifecycle';
import { prototypePlayBody } from './playBody';
import { prototypeCombat } from './combatRuntime';
import { bindPrototypeCombat, PrototypeCombatInput, TriggerOwner } from './combatInput';
import { walkingMatch } from './walkingMatch';
import { corpseShownS } from '../net/deaths';
import { prototypeRemotes } from './remoteRuntime';
import { prototypePerception } from './perception';
import { walkingWorld } from './walkingWorld';
import { walkingObjectives } from './walkingObjectives';
import { walkingDrops } from './walkingDrops';
import { heldOfItem } from '../drops';
import { prototypeHands } from './hands';
import { teamTagInput, teamTags } from '../hudTags';
import { readNameTags } from '../nameTags';
import { readRoundScore } from '../roundScore';
import type { HudState } from '../hudState';

export type PrototypeOnline = Pick<NetOptions, 'url' | 'map' | 'name' | 'game'> & {
  /**
   * The real front end's hand-off (a browser adaptation, `./matchLoader`): the game lobby's own client, already welcomed
   * and launched, with the room's events it heard while the map loaded. The runtime rebinds it to its walk, replays the
   * events, and gives it back at `release` -- it never opens or closes that client, and it shows no lobby controls.
   */
  adopt?: { client: NetClient; events: readonly ServerEvent[] };
};

/** Browser test adaptation: existing movement/animation/wire, independent of either renderer.
 * Base team bodies, shared firearm simulation, door/world state, bomb and traversal.
 */
/** `../netPage` `fireWeaponOf`: a record as the round's event names its weapon. */
const fireWeaponOf = (r: WeaponRecord): FireWeapon => ({ name: r.name, id: r.id, range: r.maximumRange * UNITS_PER_METRE, fireAnim: r.fireAnim ?? null,
  sounds: r.sounds ? { ...r.sounds } : { close: null, med: null, far: null, reload: null } });

/**
 * Codex C107 (6b): the page's own `Play`, its corpse clock started at the death. `Play.frame` counts the own corpse's real
 * seconds from the first dead frame it draws (PAR-91) and ends it at `ownCorpseS`, the corpse rule's span; a death kept from
 * the load (`deathAgeS`, its age at the adoption by the receipt stamps, the age its pose is drawn at -- L3) came that long
 * before that frame, so the span is handed on less it: the expiry of a clock started at the death (`deadFor + age >=
 * span`), the span itself the caller's, untouched (the respawn-gate row's death-alpha rule composes: its span, less the
 * age). A live death's age is 0: as before. `Play` and the full page are unchanged.
 */
class OwnPlay extends Play {
  deathAgeS = 0;
  override frame(dt: number, walk: Parameters<Play['frame']>[1], camera: Parameters<Play['frame']>[2], real = dt, ownCorpseS = Infinity, ghost = false): void {
    super.frame(dt, walk, camera, real, ownCorpseS - this.deathAgeS, ghost);
  }
}

/** What the page lends the match's menus: the session's option store, the map's HudCLOC captions and its title. */
export interface WalkingExtras {
  startMenuOptions?: StartMenuOptions; captions?(): Readonly<Record<string, string>> | null; title?: string | null;
  /** The session's five taunts and five messages, the lobby's talk input handed on, and the map's sound data (the vocals, the defaults). */
  taunts?(): readonly (string | null)[]; messages?(): readonly (string | null)[]; talk?: MatchTauntsDeps['talk']; soundData?(): SoundData | null;
  /** An instrument's switches (the experiment page's `?menus=0`, `?talk=0`): a part left unmounted for a before-and-after measure. */
  without?: { menus?: boolean; talk?: boolean; voice?: boolean; voiceHud?: boolean; voicePermission?: boolean };
  /** The session's game variables (`../matchMount` `MatchMountOptions.gameVars`): TEAMMATE NAMES read from them at the mount; absent, 1. */
  gameVars?: { valve(name: string): number | null };
  /**
   * XP-LITE-KEPT (X1): the match's sound, made over this mount's own walk and look and lent BEFORE the adoption's replay --
   * the order `../matchMount` runs (its sound made and given the map's data, then `join`'s `net.replayAdopted`) -- so the
   * round audio folds what the kept events decided, and what they would present is silent by the kept replay's rule
   * (`./keptSilent`), not for want of a sound. Its maker keeps it and lets it go. Absent or null: none, until `setSound`.
   */
  sound?(walk: WalkMode, fly: FlyCamera): WalkingSound | null;
}

/**
 * XBOX-TAGS-FEED (OT.R148): the HUD's tag setters the walking runtime feeds as the standard engine does (`../matchMount`):
 * the over-head tags each frame, TEAMMATE NAMES and this browser's Name tags look at the mount. RawHud is a HudState.
 */
export type WalkingRuntimeHud = PrototypeHud & Pick<HudState, 'setTeamTags' | 'setTeammateNames' | 'teammateNamesOriginal'>;

export function walkingRuntime(canvas: HTMLCanvasElement, map: WalkingMap, play: PlayData, models: readonly BodyRig[],
  online?: PrototypeOnline, hud?: WalkingRuntimeHud, effectData?: EffectData | null, extras: WalkingExtras = {}) {
  const owned: (() => void)[] = [];
  try { return mountWalking(canvas, map, play, models, owned, online, hud, effectData ?? null, extras); }
  catch (error) { for (const release of owned.reverse()) { try { release(); } catch { /* Preserve the mount failure. */ } } throw error; }
}
function mountWalking(canvas: HTMLCanvasElement, map: WalkingMap, play: PlayData, models: readonly BodyRig[], owned: (() => void)[],
  online: PrototypeOnline | undefined, hud: WalkingRuntimeHud | undefined, effectData: EffectData | null, extras: WalkingExtras) {
  // JOINER_KEPT_PRESENTATION_READING (`./keptSilent`; `../netPage` `keptSilent`'s HUD proxy): the message window silent for a kept event.
  if (hud) hud = keptSilentHud(hud);
  const focus = () => canvas.focus();
  canvas.tabIndex = 0; canvas.addEventListener('pointerdown', focus);
  owned.push(() => canvas.removeEventListener('pointerdown', focus));
  const fly = new FlyCamera(canvas, { kbm: () => document.activeElement === canvas });
  owned.push(() => fly.dispose());
  const walk = new WalkMode(fly), pad = new GamePad({ pressClock: () => performance.now() });
  const at = models[0]!.at?.position ?? map.origin;
  fly.setScale(map.metersPerUnit); fly.setAspect(canvas.width / canvas.height);
  // The game camera's own clip near on a map's record (`gameCameraNear`, 0.05 x its `m_near_plane`: 0.2 on every disc map;
  // research 90 §10.4) and the map's far; a map with none keeps the Lite's own 1 and 10000, which no reading stands behind.
  fly.setClipPlanes(map.camera ? gameCameraNear(map.camera.nearPlane) : 1, map.camera?.farPlane ?? 10000);
  fly.setPose({ x: at[0], y: at[1] + models[0]!.height, z: at[2], yaw: (models[0]!.at?.yaw ?? 0) * 180 / Math.PI });
  walk.setGround(map.ground, [...at]);
  walk.setMotionTable(play.table ? new Map(play.table) : null); walk.setActionRoots(actionRoots(play.clips));
  if (!walk.setMode('walk')) throw new Error('No walkable spawn');
  walk.bindKey();
  owned.push(() => walk.unbindKey());
  walk.modeKey = false;
  const teams = new Map<number, Team>();
  /**
   * THREAT-MARKS (`../threatMarks`; `../matchFirearm` `threatRelease`): the page's own actor's marks -- a release lights
   * them against the page's body: its side (none, a spectator's), alive, its feet and the look's yaw, and the shooter's
   * side by the room's seats. `reach` the release record's `+0x30` in world units.
   */
  const threat = new ThreatMarks();
  const threatRelease = (from: readonly [number, number, number], owner: number, reach: number): void => {
    // JOINER_KEPT_PRESENTATION_READING (`../net/keptEvents`: a kept event presents nothing): a kept throw's release lights
    // nothing -- a welcome's hydrated projectile lights none either (`../matchNet` `threatThrown`, its `phase`).
    if (replayingKept()) return;
    threat.release({ from, shooterTeam: teams.get(owner) ?? null, localTeam: client?.role === 'player' ? client.team : null,
      alive: !walk.isDead(), localPos: walk.feet(), localYawDeg: fly.pose().yaw, reach });
  };
  const kits = new Map<number, Loadout>();
  // R4P-103 fresh review F4 (product track, the prototype's copy of the room's kits): 5-30 records (`wireKit`), so a
  // `taken` after a launcher claim -- its round appended, six -- is kept.
  const setKit = (id: number, kit?: readonly number[]) => { const k = wireKit(kit); if (k) kits.set(id, k); };
  const localViews = models.map(prototypePlayBody), localPlay = new OwnPlay();
  let localModel = 0;
  localPlay.setBody(localViews[0]!, models[0]!); localPlay.setClips(play);
  let client: NetClient | null = null, sound: WalkingSound | null = null, disposed = false;
  /** The adoption's tick (`../netPage` `keptAt`): the newest snapshot's when the kept replay began, the receipt stamps' clock. */
  let keptAt: number | null = null;
  /** `../netPage` `keptStart`: the kept event in hand is this seat's own launch start, so many ticks old; else null (ROUND1-INTRO). */
  let keptStart: number | null = null;
  /** LITE-BREACH (LATER 2790): the PERIMETER BREACHED watcher (`../perimeterWatch`), mounted with a room as `../netPage`'s is. */
  let perimeterWatch: PerimeterWatch | null = null;
  /**
   * R4P-248 (D4:L453015; LITE-BREACH fold F1): `../netPage`'s `ownHealth` and `ownHurts`, kept by its own rule -- whole at
   * the start and at this seat's spawn (held or not), the resume's at its resume, and each `hurt` that drops it and leaves
   * the body alive (`isDead` false) counted -- lent to the throwables as `../matchThrow` lends `ownHurts` (`hurts`).
   */
  let ownHealth = 1, ownHurts = 0;
  /**
   * LATER 1456 (research 85 s4.3; the readers' D1): `../netPage`'s `lastHurtN`, kept by its own rule -- 0 from this seat's
   * spawn (the room zeroed its serial), null from its resume, a `hurt`'s `n` when a whole number at or over 0 -- and
   * echoed on the release request (`throwStart`'s `hurt`), so the room refuses one sent before the hurt that cancelled it.
   */
  let lastHurtN: number | null = null;
  let released = false, offEvents: (() => void) | null = null, offHeld: (() => void) | null = null;
  let before = padInput(null), beforeGame = before;
  const frame: SceneFrame = { camera: fly.camera as PerspectiveCamera, others: [], body: { id: 0, modelIndex: 0,
    position: at, yawRadians: models[0]!.at?.yaw ?? 0, palette: localViews[0]!.palette,
    local: localViews[0]!.skeleton.local, world: localViews[0]!.skeleton.world } };
  // Lean experiment telemetry, updated from the snapshot already taken for each
  // simulation/render frame. The text report deliberately updates less often.
  const motion = { frame: 0, x: at[0], y: at[1], z: at[2], vx: 0, vz: 0 };
  let connectionError = '';
  // EFFECTS: the map's effect animations as particles and sounds (`./walkingEffects`); none without the map's effect data.
  const effects = effectData ? walkingEffects({ data: effectData, grid: () => walk.grid(), hull: () => walk.gridOfGround(), feet: () => walk.feet(),
    sound: (name, at, volume) => sound?.effect(name, at, volume),
    projectionAspect: map.camera ? Math.tan(map.camera.hfov) / Math.tan(map.camera.vfov) : null }) : null;
  if (effects) { frame.particles = effects.object; frame.effectMeshes = effects.meshes; owned.push(() => effects.dispose()); }
  /** A body's weapon node in the world, asked for afresh on each tick an effect places something at it (the flash rides the gun). */
  const weaponNode = (actor: () => SceneFrame['body'] | null | undefined, object: Group): WalkingCallerNode => {
    const out = new Matrix4();
    return () => { const body = actor(); return body ? bodyModel(body, out).multiply(object.matrix) : null; };
  };
  const handWorld = new Matrix4(), handBone = new Matrix4();
  /** The flashbang's blind on this page (`../flash` `WhiteOut`'s rule on numbers): the room's level (`blast.flash`), the stronger taking over. */
  const blind = { level: null as 1 | 2 | 3 | null, t: 0, started: 0 };
  /** Another player's shots this page has seen this round, for the every-fourth tracer (`../netPage` `tracerRounds`). */
  const tracerRounds = new Map<number, number>();
  const afterShots = new RemoteAfterShots(), afterShotFrames = new GameFrameAccumulator();   // LATER 810: the others' bolts and pumps
  let heldSpawn: Extract<ServerEvent, { type: 'spawn' }> | null = null;
  const lobby = online?.game && !online.adopt ? prototypeLobbyLifecycle({ map: online.map, id: () => client?.id ?? -1,
    send: event => client?.send(event), loaded: () => client?.reportLoaded(),
    fail: reason => { connectionError = reason; }, now: () => performance.now() }) : null;
  const kitFor = (id: number, team: Team | null) => kits.get(id) ?? typeLoadout(map.arsenal?.map ?? null, team ?? 'seal') ?? BAKED_LOADOUT;
  const roundScore = readRoundScore() === 'on';   // HUD-ROUND-SCORE (OT.R237 (3)): this browser's Round score, read at the mount as `../matchMount`'s
  const panel = hud ? walkingHud(hud, map, () => client?.id ?? 0, () => kitFor(client?.id ?? 0, client?.team ?? null), roundScore) : null;
  // XBOX-TAGS-FEED: `../matchMount`'s mount line -- TEAMMATE NAMES (`DISPLAY_MP_TEAM_NAMES`, absent 1) and this browser's look.
  hud?.setTeammateNames((extras.gameVars?.valve('DISPLAY_MP_TEAM_NAMES') ?? 1) !== 0, readNameTags() === 'original');
  const remotes = prototypeRemotes({ map, models, clips: play, ownId: () => client?.id ?? 0,
    // N-07: the room leaves this seat out of `welcome.players`; its own side is the client's (`welcome.team`, `promoted`,
    // as `../main` / `../matchMount` dress the own body from `client.team`), never a stale lobby seat's.
    team: id => (id === client?.id && client.team ? client.team : teams.get(id) ?? null),
    kit: kitFor, setKit, grid: () => walk.gridOfGround(), step: (id, event, feet, yaw) => sound?.remoteStep(id, event, feet, yaw) });
  const perception = prototypePerception({ map, play: localPlay, walk, fly, targets: remotes.targets, teams,
    ownId: () => client?.id ?? 0, ownTeam: () => client?.role === 'player' ? client.team : null, online: () => !!client,
    zoom: () => ({ state: combat.zoom.state(), target: combat.zoom.target() }) });
  owned.push(() => remotes.dispose());
  let match: ReturnType<typeof walkingMatch> | null = null;
  // N-28 (a browser adaptation): Edge on Xbox maps the pad's View to the browser's Back, and its tap takes DOM focus off
  // the canvas. The pad is read whenever the page is visible (`../main` polls every frame, no focus test); the keys and
  // the mouse stay the canvas's own.
  let padReads = false;
  const board = boardTap();   // XBOX-BOARD-TAP: SELECT tapped or held (`./boardTap`)
  const canvasFocused = () => document.hasFocus() && document.activeElement === canvas;
  const enabled = () => (canvasFocused() || padReads) && !walk.isLocked() && !walk.isDead()
    && (!online || client?.state === 'open') && (!lobby || lobby.report().loaded) && !match?.screenUp() && !match?.ghost();
  const combat = prototypeCombat({ map, walk, fly, play: localPlay, online: !!online,
    loadout: () => kitFor(client?.id ?? 0, client?.team ?? null), client: () => client, enabled,
    event: event => {
      sound?.fireEvent(event);
      if (event.type !== 'round' || !effects) return;
      // `../matchFirearm`: the muzzle animation and the impact per round, the `_zoom` variant in the scope; every surface gone through struck too.
      const held = combat.weaponFrame();
      effects.onRound(event, held ? { node: weaponNode(() => frame.body, held.object), muzzle: held.muzzle } : null, walk.view() === 'scope');
      for (const t of event.through ?? []) effects.onRound({ ...event, to: t.point, normal: t.normal, material: t.material, hit: true, through: undefined, tracer: undefined, tracerKind: undefined }, null, false);
    },
    ...(effects ? { drawsTracer: effects.willDrawTracer } : {}), targetDistance: remotes.targets.distance, bodyDistances: remotes.targets.records,
    enemies: perception.count, spawned: perception.clear, handItem: () => grenades.handItem(),
    equipmentUp: () => grenades.equipped(), heldRounds: () => grenades.heldRounds(),
    launcherTaken: (slot, round, rounds) => grenades.launcherTaken(slot, round, rounds) });
  owned.push(() => combat.dispose());
  // With an item up the trigger is its wind-up and release; a shoulder's firearm puts the item away first (`../matchThrow` `takeSlot`).
  // TRIGGER-SWAP (`./combatInput` `TriggerOwner`): a press the hands took, still held, is the firearm's once they hand it over.
  const triggerOwner = new TriggerOwner({
    equipped: () => grenades.equipped(), firearmWaits: () => grenades.firearmWaits(), trigger: on => grenades.trigger(on),
    cancelHold: () => grenades.cancelHold(), rocketsLaunched: () => grenades.report().rockets,
  }, { trigger: on => combat.trigger(on), held: () => combat.fire.triggerHeld(), pulls: () => combat.fire.pulls(), pull: n => combat.fire.pull(n) });
  const inputCombat = new PrototypeCombatInput({
    trigger(on) { triggerOwner.trigger(on, enabled()); },
    reload() { if (!grenades.equipped()) combat.reload(); },
    // The shoulders take the slots the R2 inventory binds to them (L1, L2); without the menus, the two firearms.
    select(firearm) { if (menus) return menus.shoulder(firearm === 'rifle' ? 'l1' : 'l2'); grenades.putAway(); return combat.select(firearm); },
    stepZoom: how => combat.stepZoom(how), switchFireMode: () => grenades.equipped() ? undefined : combat.switchFireMode(),
    // COD Modern's reload/use (OT.R210 (2), a browser adaptation): the use alone while the action picker offers one
    // (`../matchMount`'s `acts.pick() !== null`); read on the paired press only, after this frame's `objectives.input`.
    useOffered: () => objectives.report().context !== null,
    // The trigger's own gate (`enabled`) stays open while a pad is read, so the focus's let-go says it throws nothing.
    cancelHold: () => grenades.cancelHold(),
  });
  const unbindCombat = bindPrototypeCombat(canvas, inputCombat, enabled); owned.push(unbindCombat);
  match = walkingMatch({ client: () => client, walk, fly, hud, roundScore, ownCorpseExpired: () => localPlay.ownCorpseExpired(),
    rootOf: id => remotes.root(id), clips: () => play, flinch: window => combat.flinch(window), now: () => performance.now(),
    // review F1: `../netPage` `sweepDrops`, the world drops emptied at the result; Codex C107 (5): its `roundEndEffects` at the
    // same moment (`../matchThrow`: the throwables' effects and the effects player's, ROUND_END_EFFECTS_READING).
    resultSwept: () => { drops.sweep(); grenades.roundEnd(); effects?.clearRound(); } });
  owned.push(() => match?.dispose());
  const world = walkingWorld({ map, walk, client: () => client, enabled, sound: () => sound,
    respawnInputActive: () => match?.respawnInputActive() ?? false });
  frame.world = world.frame; owned.push(() => world.dispose());
  const hands = prototypeHands({ play: localPlay, walk, callback: (name, at) => sound?.animCallback(name, at) });
  owned.push(() => hands.dispose());
  const setGearVisible = (id: number, name: string, on: boolean) => {
    if (id === (client?.id ?? 0)) {
      localPlay.setGearVisible(name, on);
      // Cached team views can be mounted again later. Clear the old carrier's
      // satchel there too, rather than retaining a stale visible fitting.
      for (const view of localViews) view.setGearVisible(name, on);
    } else remotes.setGearVisible(id, name, on);
  };
  // observeCommands must wrap setNetTap before NetClient installs the actual
  // sender. Bomb prediction then reads the same filtered ActionHeld commands.
  // XBOX-HOSTAGES: the orders and the compass marks (`./walkingHostages`), before the action lane that offers them.
  const escortees = walkingHostages({ map, walk, client: () => client, targets: remotes.targets });
  owned.push(() => escortees.dispose());
  const drops = walkingDrops({ table: map.arsenal?.table ?? null, models: Object.keys(map.weaponPoints ?? {}),
    ownId: () => client?.id ?? null, feet: () => walk.feet(), yaw: () => walk.snapshot()?.yaw ?? 0, speed: () => walk.bodySpeed(),
    kit: () => grenades.pickupKit(), ownDropped: item => { const held = heldOfItem(item); if (held) localPlay.dropHeld(held); } });
  owned.push(() => drops.dispose());
  const objectives = walkingObjectives({ walk, world, hostages: escortees.page, drops, hands: hands.pose, pistol: () => combat.state().weapon === 1,
    clips: play, client: () => client, enabled, respawnInputActive: () => match?.respawnInputActive() ?? false,
    sound: () => sound, hud, setGearVisible, teamOf: id => id === client?.id ? client.team : teams.get(id) ?? null,
    bodyAt: id => id === (client?.id ?? 0) ? walk.drawnFeet() : frame.others.find(actor => actor.id === id)?.position ?? null,
    // LITE-BREACH (LATER 3007 (a)): the throwables' C4 and launcher, as `../matchMount` lends `mountActions` `throws.grenade`
    // and `throws.rocket.up()` (asked at the frame: the throwables are made below).
    grenade: { c4Target: () => grenades.c4Target(), plantC4: () => grenades.plantC4() }, launcherUp: () => grenades.launcherUp(),
    roundTimeLeft: () => panel?.timeLeft(performance.now()) ?? null });   // PLANT-CLOCK
  owned.push(() => objectives.dispose());
  // THROWABLES, first part: other players' grenades, charges and launched rounds (`./walkingGrenades`).
  const grenades = walkingGrenades({ table: map.arsenal?.table ?? null, models: map.throwableModels ?? [], grid: () => walk.grid(), hull: () => walk.gridOfGround(),
    snapshot: () => walk.snapshot(), view: () => walk.view(), feet: () => walk.feet(), dead: () => walk.isDead(), fly, effects,
    sound: (name, at) => sound?.animCallback(name, at), ownId: () => client?.id ?? 0,
    keptAged: (event, ageTicks) => keptAged(event, ageTicks, keptAt),   // `../netPage` `keptAged`: a kept throw's age at the adoption
    world: () => world.world(),   // LITE-BREACH: C4's targets, the page's world's destructibles (`../matchThrow` `setMap`, SUP-03)
    own: { play: localPlay, walk, pose: hands.pose, client: () => client, loadout: () => kitFor(client?.id ?? 0, client?.team ?? null),
      pistol: () => combat.state().weapon === 1, viewState: () => combat.zoom.state(), handSeq: seq => combat.handSeq(seq), suspendFirearm: () => triggerOwner.suspendFirearm(),
      hurts: () => ownHurts,   // `../matchThrow`'s `hurts: () => d.net()?.ownHurts?.() ?? 0` (R4P-248; the fold's F1)
      hurtN: () => lastHurtN,  // `../netPage` `throwStartEvent`'s `lastHurtN` (LATER 1456; the readers' D1)
      firearmName: () => combat.state().record.name, zoomOne: () => { combat.setZoom(1); }, report: (name, at) => { sound?.roundFired({ weapon: { name }, from: at }); },
      hand: () => { const skeleton = localViews[localModel]!.skeleton, bone = skeleton.indexOf('rhand');
        return bone < 0 || frame.body.visible === false ? null : bodyModel(frame.body, handWorld).multiply(handBone.fromArray(skeleton.world[bone]!)); } } });
  owned.push(() => grenades.dispose());
  const offActionEnd = walk.onActionEnd(end => { if (throwPoseEnds(end)) grenades.noteHoldEnd(end.reason); });
  owned.push(offActionEnd);
  grenades.spawn();
  // The START menu (ABORT back to the lobby) and the R2 inventory, the production modules on this kit (`./walkingMenus`).
  // Declared before the menus: their mount asks whether the Chat menu is open.
  let talk: WalkingTalk | null = null;
  // XBOX-ARMORY (a contribution): WEAPON EXCHANGE, R2 while dead, over this runtime's client (`./walkingExchange`).
  const exchange = online && hud && !extras.without?.menus ? walkingExchange({ map, client: () => client, alive: () => !walk.isDead() && !(match?.ghost() ?? false),
    walking: () => walk.mode() === 'walk', win: window }) : null;
  if (exchange) owned.push(() => exchange.dispose());
  const menus: WalkingMenus | null = hud && !extras.without?.menus ? walkingMenus({ hud, table: map.arsenal?.table ?? null, loadout: () => kitFor(client?.id ?? 0, client?.team ?? null),
    walking: () => walk.mode() === 'walk', alive: () => !walk.isDead(), inMatch: () => !online || client?.state === 'open', spectator: () => !!client && client.role !== 'player',
    firearm: { kitChangeGate: () => combat.kitChangeGate(), select: item => { const taken = combat.select(item); return taken !== false; }, hand: () => combat.state().weapon,
      records: () => combat.records(), magazineOf: record => combat.fire.magazineOf(record) },
    items: grenades.kit, options: extras.startMenuOptions, caption: id => extras.captions?.()?.[String(id)] ?? null, title: () => extras.title ?? null,
    sound: name => { sound?.audio.play(name, null); },
    // START-PIN, as `../matchMount`'s `opened`: a wind-up held into START is let go with no throw (`FUN_0059c140`'s off branch, r4
    // D4:L494708-494709, 494812-494858); the original keeps its power and throws at the close if R1 was let go, this page neither (research 101 A45; LATER 3341, 3310).
    otherMenu: () => talk?.isOpen() ?? false, opened: () => { talk?.reset(); grenades.cancelHold(); }, voiceMask: on => { talk?.setVoiceMask(on); },
    ...(exchange ? { exchange: exchange.exchange } : {}) }) : null;
  if (menus) owned.push(() => menus.dispose());
  // The Chat menu and the voice chat, the production parts over this runtime's client (`./walkingTalk`).
  let scoreRows: readonly ScoreRow[] = [], spectatorCount = 0;
  talk = hud && !extras.without?.talk ? walkingTalk({ hud, client: () => client, audio: () => sound?.audio ?? null, rows: () => scoreRows, spectators: () => spectatorCount,
    alive: () => !walk.isDead(), screenUp: () => match?.screenUp() ?? false, side: () => client?.team === 'terrorist' ? 'terrorist' : 'seal', character: () => 0,
    custom: () => extras.taunts?.() ?? [], messages: () => extras.messages?.() ?? [], talk: extras.talk,
    // LITE-BREACH (LATER 3007 (b)): the radio menu, the action page's hooks, as `../matchMount` hands `mountTaunts`
    // `acts.actions.nodeAction()` and `takeNodeActionAsk()` (lane SJ R3).
    nodeAction: () => objectives.nodeAction(), takeNodeActionAsk: () => objectives.takeNodeActionAsk(),
    otherMenu: () => !!menus?.inventory.isOpen() || !!menus?.startMenu.isOpen(), release: () => { grenades.cancelHold(); combat.trigger(false); },
    runAndTalk: () => menus?.startMenu.runAndTalk() ?? false, aborting: () => menus?.aborting() ?? false,
    feetOf: id => frame.others.find(actor => actor.id === id)?.position ?? null, ownFeet: () => walk.feet(),
    without: { voice: extras.without?.voice, hud: extras.without?.voiceHud, permissionAsk: extras.without?.voicePermission } }) : null;
  if (talk) { const mounted = talk; owned.push(() => mounted.dispose()); menus?.setOverlayPart((size, sizes) => mounted.draw(size, sizes)); }
  const drawnObjects: SceneObject[] = []; frame.objects = drawnObjects;
  const objectiveKey = (event: KeyboardEvent) => objectives.key(event);
  const cancelObjectives = () => objectives.cancel();
  canvas.addEventListener('keydown', objectiveKey); canvas.addEventListener('keyup', objectiveKey);
  canvas.addEventListener('blur', cancelObjectives); window.addEventListener('blur', cancelObjectives);
  const unbindObjectives = () => {
    canvas.removeEventListener('keydown', objectiveKey); canvas.removeEventListener('keyup', objectiveKey);
    canvas.removeEventListener('blur', cancelObjectives); window.removeEventListener('blur', cancelObjectives);
  };
  owned.push(unbindObjectives);
  // N-28: the window or the page come back -> the canvas takes its keys again (the mount's `canvas.focus()`,
  // `./matchLoader`), unless another element took focus on purpose.
  const hideShots = () => { if (document.hidden) afterShots.clear(); };   // as `../netPage` `flushShots`: a timer left standing would end late
  document.addEventListener('visibilitychange', hideShots); owned.push(() => { document.removeEventListener('visibilitychange', hideShots); });
  // HS-074 (a browser adaptation): a hidden page runs no frame, so the scope's heartbeat is stopped here; the next frame starts it.
  const refocus = () => { if (document.hidden) sound?.heartbeat(null); if (!document.hidden && (!document.activeElement || document.activeElement === document.body)) canvas.focus(); };
  window.addEventListener('focus', refocus); document.addEventListener('visibilitychange', refocus);
  owned.push(() => { window.removeEventListener('focus', refocus); document.removeEventListener('visibilitychange', refocus); });
  const matchKey = (event: KeyboardEvent) => match?.key(event, document.activeElement !== canvas || !document.hasFocus());
  canvas.addEventListener('keydown', matchKey); canvas.addEventListener('keyup', matchKey);
  owned.push(() => { canvas.removeEventListener('keydown', matchKey); canvas.removeEventListener('keyup', matchKey); });
  const ownBody = () => {
    const next = client ? remotes.modelOf(client.id) : 0;   // the page's own type, as the room rebuilt its body (`spawn.char`)
    if (next !== localModel) {
      localModel = next; localPlay.setBody(localViews[next]!, models[next]!); combat.hang();
    }
  };
  const offPlayEvent = localPlay.onEvent(event => sound?.playEvent(event));
  owned.push(offPlayEvent);
  /**
   * The match's sound lent (the mount's own before the adoption, `WalkingExtras.sound`, or `setSound`'s): its presentation
   * sinks silent while a door replays kept events (`./keptSilent` `keptSilentSound`; `../netPage` `keptSilent`); its round
   * audio and its audio pass through.
   */
  /**
   * LITE-BREACH (LATER 2790): the PERIMETER BREACHED watcher's round audio, the lent sound's (`../perimeterWatch`). The
   * watcher installs its decision clock once, at its first bind (`RoundAudio.setPerimeterClock`); the full page's round
   * audio is there before that bind, the Lite's may be lent later (`setSound`, the experiment page), so the clock is kept
   * here and handed to each sound lent -- the Lite's mounting only, no rule of the watcher's.
   */
  let perimeterClock: Parameters<RoundAudioHost['setPerimeterClock']>[0] = null;
  const perimeterAudio = {
    perimeter: (...a: Parameters<RoundAudioHost['perimeter']>) => { sound?.roundAudio.perimeter(...a); },
    perimeterWelcome: () => { sound?.roundAudio.perimeterWelcome(); },
    perimeterHold: (...a: Parameters<RoundAudioHost['perimeterHold']>) => { sound?.roundAudio.perimeterHold(...a); },
    setPerimeterClock: (clock: Parameters<RoundAudioHost['setPerimeterClock']>[0]) => { perimeterClock = clock; sound?.roundAudio.setPerimeterClock(clock); },
  };
  const lend = (next: WalkingSound | null) => {
    sound = next && keptSilentSound(next); match?.setSound(sound);
    if (perimeterClock) sound?.roundAudio.setPerimeterClock(perimeterClock);
  };
  const lentSound = (): WalkingSound | null => sound;   // its declared type: assigned in closures alone, `sound` narrows to null in this body
  const lent = extras.sound?.(walk, fly) ?? null;
  if (lent) lend(lent);   // XP-LITE-KEPT X1: before the adoption's replay below
  /** `../netPage` `danceOver`: whether a dance `clip` is over at `elapsed` s by its one-shot length; unknown: not over. */
  const danceOver = (clip: string, elapsed: number): boolean => {
    const c = play.clips.find(x => x.name === clip), playback = play.table?.find(([n]) => n === clip)?.[1]?.playback;
    return c && playback ? elapsed >= oneShotSeconds(playback, c.frameCount) : false;
  };
  if (online) {
    const adopted = online.adopt ?? null;
    if (adopted) { client = adopted.client; client.rebind(walk); }
    else client = new NetClient({ ...online, armory: false }, walk);
    world.follow();
    owned.push(() => { if (!adopted) client?.close(); });   // a failed mount never closes the lobby's client
    /**
     * LITE-BREACH (LATER 2790, research 174 s10.11, s10.14): the full page's PERIMETER BREACHED watcher, the same helper
     * (`../perimeterWatch`), fed what `../netPage` feeds it: the bind once the client is heard, every event's start, the
     * welcome and its decided bomb hold, the round's start, the score, the bomb, the adoption's replay, the world the
     * client's snapshots lay (`walkingWorld`'s, `world.follow`) and the frame. Its line on the message window.
     */
    let adopting = false;
    const perimeter = perimeterWatch = new PerimeterWatch({
      client: () => client ?? {}, world: () => world.world(), roundAudio: () => perimeterAudio,
      post: (text, scale) => { hud?.postMessage(text, scale); },
      localTeam: () => client?.role === 'player' ? client.team : null, adopting: () => adopting,
      missionSilent: () => match?.missionSilent() === true,
    });
    const applySpawn = (event: Extract<ServerEvent, { type: 'spawn' }>) => {
      ownBody(); inputCombat.suspend(); combat.spawn(); grenades.spawn(); exchange?.spawned();
      match?.event(event, performance.now()); panel?.event(event, performance.now());
    };
    offHeld = client.onSpawnHeld(() => {
      const event = heldSpawn; heldSpawn = null; if (event) applySpawn(event);
    });
    owned.push(() => offHeld?.());
    /**
     * `../netPage` `bodyDied` and its `victory` for a kept event (JOINER_KEPT_PRESENTATION_READING; the coordinator's word
     * on R2749's limit of the fold): another's kept death laid as a welcome's corpse at its age by the receipt stamp
     * (unstamped: at the adoption -- a corpse is state, never dropped); another's kept dance aged the same way, one
     * unstamped dropped and one over by the adoption not started. Anything else, and every live event: as it was.
     */
    const remotesHear = (event: ServerEvent) => {
      if (replayingKept() && event.type === 'kill' && event.victim !== client?.id) {
        remotes.keptDeath(event.victim, event.clip, (keptAged(event, 0, keptAt) ?? 0) / TICK_HZ);
        return;
      }
      if (replayingKept() && event.type === 'victory' && event.id !== client?.id && event.clip) {
        const aged = keptAged(event, event.elapsed * TICK_HZ, keptAt);
        if (aged !== null && !danceOver(event.clip, aged / TICK_HZ)) remotes.victory(event.id, event.serial, event.clip, aged / TICK_HZ);
        return;
      }
      // F3 (a): a kept welcome's corpses and dead hostages at their ages at the adoption (`../netPage` `agedJoin`, its hostages).
      remotes.event(event, event.type === 'welcome' ? keptSince(event, keptAt) : 0);
    };
    /**
     * When `event` happened, on this page's clock: a live one, now; a kept one, its own moment in the room -- the ticks from
     * its receipt to the adoption before now (`keptAged`; unstamped, the adoption), a kept welcome's from its own tick
     * (`keptSince`). The match's state counts its clocks from there, as `../netPage` dates them: the own death (L3, its
     * `kill`'s `ageMs`), a load death (its `NetClient.deadAtLoadAt`), a round over's and a standing result's screens (L1, F3 (a)).
     */
    const momentOf = (event: ServerEvent): number => {
      // Codex C107 (6a): this seat's load death by the client's own clock of it first -- `../netPage` `deadAtLoad`'s
      // `NetClient.deadAtLoadAt()` (its receipt, the `age` taken off; `walkingMatch` takes the age off again) -- and the
      // stamps' only without it: with no snapshot after it, a stamp dates it at the adoption and the wait starts again there.
      const loadDeath = event.type === 'deadAtLoad' && event.id === client?.id ? client.deadAtLoadAt() : null;
      if (event.type === 'deadAtLoad' && loadDeath !== null) return loadDeath + Math.max(0, event.age ?? 0) / TICK_HZ * 1000;
      return performance.now() - (event.type === 'welcome' ? keptSince(event, keptAt) : keptAged(event, 0, keptAt) ?? 0) / TICK_HZ * 1000;
    };
    const hear = (event: ServerEvent) => {
      // JOINER_KEPT_PRESENTATION_READING (`../netPage` `event`'s first gate): a kept event whose
      // handling is a presentation alone -- a shot, an impact, a reload's sound, a flinch, a blast's knock and blind, a
      // taunt, a chat line -- holds no state to fold: not taken (the shared `KEPT_PRESENTATION_EVENTS`).
      if (replayingKept() && KEPT_PRESENTATION_EVENTS.has(event.type)) return;
      perimeter.heard();                                     // `../netPage` `event`'s start: a live event ends the adoption's replay
      // `../netPage`'s `spawn` (before its held-spawn test), `resume` and `hurt` cases, for `ownHurts` (the fold's F1).
      if (event.type === 'spawn' && event.id === client?.id) { ownHealth = 1; lastHurtN = 0; }
      else if (event.type === 'resume' && event.id === client?.id) { ownHealth = overall({ hp: event.health, armour: event.armour }); lastHurtN = null; }
      else if (event.type === 'hurt') {
        const health = overall({ hp: event.health, armour: [] });
        if (typeof event.n === 'number' && Number.isInteger(event.n) && event.n >= 0) lastHurtN = event.n;   // LATER 1456
        if (health < ownHealth && !isDead({ hp: event.health, armour: [] })) ownHurts++;
        ownHealth = health;
      }
      let deferSpawn = false;
      if (event.type === 'welcome') {
        perimeter.welcome(event);                            // `../netPage`'s welcome: its world the baseline, silent; the watchers open
        heldSpawn = null;
        teams.clear(); kits.clear(); for (const player of event.players) { teams.set(player.id, player.team); setKit(player.id, player.kit); }
        if (client?.role !== 'player') connectionError = 'This experiment requires a player seat';
        if (event.map !== online.map) connectionError = 'The server map differs from the loaded experiment map';
        ownBody(); combat.spawn(); grenades.spawn();
      } else if (event.type === 'joined') teams.set(event.id, event.team);
      else if (event.type === 'left') { teams.delete(event.id); kits.delete(event.id); }
      else if (event.type === 'gameLobby') { for (const seat of event.seats) if (seat.team) teams.set(seat.id, seat.team); }
      else if (event.type === 'spawn') {
        setKit(event.id, event.kit);
        if (event.id === client?.id) {
          deferSpawn = client.spawnPending();
          if (deferSpawn) heldSpawn = event;
          else { heldSpawn = null; ownBody(); inputCombat.suspend(); combat.spawn(); grenades.spawn(); exchange?.spawned(); }
        }
      }
      else if (event.type === 'kit') { setKit(client!.id, event.loadout); grenades.kitChanged(event); }
      else if (event.type === 'taken') setKit(event.by, event.kit);
      else if (event.type === 'resume') {
        heldSpawn = null;
        setKit(event.id, event.loadout);
        if (event.id === client?.id) connectionError = 'Resuming an existing combat seat is not supported by this experiment yet';
      }
      exchange?.event(event);   // XBOX-ARMORY: the room's held kit, its answers, the own spawn
      if (connectionError) lobby?.fail(connectionError);
      else lobby?.event(event);
      if (deferSpawn) return;
      combat.event(event);
      drops.event(event);
      // Codex C107 (6b): the own death's age at the adoption, its corpse clock's start (`OwnPlay`; a live one's 0, an unstamped one's 0).
      if (event.type === 'kill' && event.victim === client?.id) { hands.pose.cut(); localPlay.deathAgeS = (keptAged(event, 0, keptAt) ?? 0) / TICK_HZ; }
      else if (event.type === 'welcome' || (event.type === 'deadAtLoad' && event.id === client?.id)) localPlay.deathAgeS = 0;
      remotesHear(event);
      escortees.event(event);
      grenades.event(event);
      talk?.event(event);
      if (event.type === 'score') { perimeter.score(event); scoreRows = event.rows; spectatorCount = event.spectators.length; }   // `../netPage`: a defuse hold's tick
      if (event.type === 'bomb') perimeter.adoptBomb(event);   // `../netPage`: a kept bomb result's own tick
      match?.event(event, momentOf(event), keptStart);
      // `../netPage`: a welcome into a bomb's decided hold, after the round audio is marked decided (`walkingMatch`'s `markDecided`).
      if (event.type === 'welcome' && event.phase === 'decided' && event.decided?.reason === 'bomb') perimeter.hold(event);
      if (event.type === 'welcome' || event.type === 'roundStart') tracerRounds.clear();
      if (event.type === 'blast' && event.flash && !(blind.level !== null && blind.level > event.flash)) { blind.level = event.flash; blind.t = 0; blind.started++; }
      if (event.type === 'roundStart' || event.type === 'abandoned' || (event.type === 'spawn' && event.id === client?.id)) blind.level = null;   // `../matchThrow`: the wash stops with the round
      if (event.type === 'welcome' || event.type === 'roundStart') afterShots.clear();
      if (event.type === 'left') afterShots.drop(event.id);
      if (event.type === 'roundStart') menus?.roundStart();
      if (event.type === 'spawn' && event.id === client?.id) menus?.spawned(false);
      // ROUND_END_EFFECTS_READING, run at the next round's start and at an abandon -- the backstop for a result never swept
      // (research 283 s10; `../matchNet` `abandoned` -> `../matchMount` `roundClear` -> `../matchThrow` `roundStart`).
      if (event.type === 'roundStart' || event.type === 'abandoned') effects?.clearRound();
      // Codex C107 (1): `../netPage` `roundStart`'s round boundary -- `NetClient.newEpoch` resets the world it follows (the
      // uses cleared, `WorldState.reset`), once a boundary; a snapshot that crossed it first already did. Codex's re-read of
      // 2e302ddbe8 (1): the lever handles a pull turned are drawn straight into the render state, which that reset never
      // reaches -- put back at rest here, at every round start, as the round's reset puts back `action_reset`'s lever
      // transforms (research 174 s5; `../gates` `GateSet.restHandles`), whichever of the two crossed the boundary first.
      if (event.type === 'roundStart' && typeof event.epoch === 'number') { client?.newEpoch(event.epoch); world.gates.roundReset(); }
      if (event.type === 'roundStart') perimeter.roundStart();   // `../netPage`: every action valve at 0 again
      if (effects && (event.type === 'shot' || event.type === 'impact') && (event.id === client?.id) === (event.type === 'impact')) {
        // `../netPage`: another's round -- its muzzle, tracer and impact -- or the page's own round a body stopped: the impact alone.
        const record = map.arsenal?.table?.records.get(event.weapon);
        if (record && !document.hidden) {
          const count = (tracerRounds.get(event.id) ?? 0) + 1; tracerRounds.set(event.id, count);
          const mine = client?.role === 'player' ? client.team : null, theirs = teams.get(event.id) ?? null;
          const shot: Extract<FireEvent, { type: 'round' }> = { type: 'round', weapon: fireWeaponOf(record), from: event.from, to: event.to,
            hit: event.normal !== null, rounds: 0, normal: event.normal, material: event.material,
            ...(event.type === 'shot' && tracerRound(event.weapon, count) ? { tracer: true as const, tracerKind: tracerKindFor(event.weapon, mine !== null && theirs === mine) } : {}),
            ...(event.type === 'shot' && event.end ? { tracerTo: event.end } : {}) };
          if (event.type === 'impact') effects.onRound(shot, null, false);
          else {
            const held = remotes.weaponFrame(event.id), id = event.id;
            effects.onRound(shot, held ? { node: weaponNode(() => frame.others.find(actor => actor.id === id), held.object), muzzle: held.muzzle } : null, false);
            for (const t of event.through ?? []) effects.onRound({ ...shot, to: t.point, normal: t.normal, material: t.material, hit: true, tracer: undefined, tracerKind: undefined }, null, false);
          }
        }
      }
      if (event.type === 'shot' && event.id !== client?.id) {
        const record = map.arsenal?.table?.records.get(event.weapon);
        if (record) { sound?.roundFired({ weapon: record, from: event.from }); if (!document.hidden) afterShots.shot(event.id, record, event.from); }
        // THREAT-MARKS (`../matchFirearm` `roundEffects`): every other's round is a release, gated by the fired record's
        // stored `Sound_Radius` (a turret's by its own table); an item with no record lights nothing.
        const fired = record ?? map.arsenal?.table?.turretRecords?.get(event.weapon) ?? null;
        if (fired) threatRelease(event.from, event.id, fired.soundRadius ?? 0);
        const actor = walk.feet(); if (actor) sound?.roundPast(event.from, event.end ?? event.to, actor);
      } else if (event.type === 'reloadSound' && event.id !== client?.id) {
        const record = map.arsenal?.table?.records.get(event.weapon);
        if (record) sound?.reloadSound(record, event.at);
      }
      if (event.type === 'grenade' && event.id !== client?.id) {
        // THREAT-MARKS (`../matchNet` `threatThrown`, `../matchFirearm` `threatThrow`): another's live throw or launched round
        // is a release -- not the Detonator's fire, not a placed charge (item class 0x97) -- by its projectile record's
        // `Sound_Radius`. The rule is `threatThrown`'s, written out: its module is the full match's and is not loaded here.
        const table = map.arsenal?.table, item = table?.arsenal.byName.get(event.kind);
        if (event.kind !== 'Detonator' && (item === undefined || itemClass(item.id) !== 'explosive')) {
          const record = item === undefined ? undefined : table?.throwables?.get(item.id)?.record ?? table?.rounds.get(item.id)?.record;
          if (record) threatRelease(event.from, event.id, record.soundRadius * UNITS_PER_METRE);
        }
      }
      panel?.event(event, performance.now());
    };
    offEvents = client.on(hear);
    perimeter.bind();                                        // `../netPage`'s construction: the watchers' tick capture, at the bind
    owned.push(() => offEvents?.());
    // Runtime welcome clears remote rigs first. BombPage then applies the
    // welcome's carrier gear, including peers whose first pose is still pending.
    // XP-LITE-KEPT: the follow (its bare welcome's reset) BEFORE the kept events, as `../matchMount`'s `join` follows
    // (`acts.follow(net.client)`) and then replays (`net.replayAdopted`): the reset never undoes the lobby's welcome.
    objectives.follow();
    // The lobby's events, the welcome among them, in the order the room sent them (NetPage's `game.adopt`): each heard by
    // this runtime and then by the objectives (research 250 s2; Codex C85b (ii), `../netPage` `replayKept`). An objectives'
    // throw does not stop the runtime's own handling of the rest: the first is thrown again after the last kept event.
    // `../net/keptEvents`' THIRD DOOR (JOINER_KEPT_PRESENTATION_READING; R2749, the adoption is the welcome): the replay
    // runs inside the kept-replay signal, each event marked, as `../netPage` `replayKept` runs it -- every kept event folds
    // into state and presents nothing, the objectives' (the bomb's view, a switch press) as the runtime's -- and is left
    // in a `finally`, so a throw never leaves it open.
    if (adopted) {
      keptAt = adopted.client.heardTick();                   // `../netPage` `keptAt`: the newest snapshot's tick, the stamps' clock
      let thrown: { error: unknown } | null = null;
      // Codex C107 (1), `../netPage` `replayKept`'s test, line for line, on its shared marker (`../net/keptEvents`
      // `markKeptPassed`; the followers' `ActionPage.event` asks `keptOfPassedRound`, as on the full page): the round the world
      // as adopted is laid in (the client's, which may have taken a later round's snapshot during the load), and the round
      // each kept event is of (the latest kept welcome's or round start's): an event of a round the client had left folds
      // nothing into the world.
      const adoptedRound = adopted.client.roundEpoch();
      let keptRound: number | null = null;
      const ownStart = keptLaunchStart();                     // `../netPage` `replayKept`: the launch's own round start (ROUND1-INTRO)
      perimeter.adoptStart(); adopting = true;               // `../netPage` `replayKept`: the adoption is the join (Codex C85b)
      enterKeptReplay();
      try {
        for (const [i, ev] of adopted.events.entries()) {
          markKeptEvent(ev);
          const epoch = (ev as { epoch?: unknown }).epoch;
          if ((ev.type === 'welcome' || ev.type === 'roundStart') && typeof epoch === 'number') keptRound = epoch & 0xffff;
          if (adoptedRound !== null && keptRound !== null && epochNewer(adoptedRound, keptRound)) markKeptPassed(ev);
          keptStart = ownStart(ev, adopted.client.id, keptAt);
          // A reconnect during the load (the lobby's client welcomed again): the round audio reset first (`../netPage`
          // `replayKept`) -- what the first connection heard decides nothing of the second.
          if (ev.type === 'welcome' && i > 0) lentSound()?.roundAudio.reset();
          hear(ev);
          try { objectives.kept(ev); } catch (error) { thrown ??= { error }; }
        }
      } finally { leaveKeptReplay(); keptStart = null; adopting = false; perimeter.adoptEnd(); }   // C85b: the world as adopted, silent
      if (thrown) throw thrown.error;
    }
  }
  // Same capture-phase goodbye as NetPage: notify the room before page-level teardown closes the socket.
  const leave = () => client?.sayBye(); window.addEventListener('pagehide', leave, true);
  owned.push(() => window.removeEventListener('pagehide', leave, true));
  let seconds = 0, hadController = false, hiddenWas = false;
  /** An instrument's clock: where a frame's step goes, milliseconds summed (the report divides by the frames). */
  const cost = { frames: 0, step: 0, effects: 0, grenades: 0, remotes: 0, effectsMax: 0, stepMax: 0, laps: {} as Record<string, number> };
  let lapAt = 0;
  const lap = (name: string): void => { const now = performance.now(); cost.laps[name] = (cost.laps[name] ?? 0) + now - lapAt; lapAt = now; };
  let reticleHand: { id: number; set: number } | null = null;
  return {
    fly, walk, frame, play: localPlay,
    client: () => client,
    setGearVisible,
    setSound(next: WalkingSound | null) { lend(next); },
    loaded() { if (lobby) lobby.rendered(); else client?.reportLoaded(); },
    /**
     * The match's end under the real front end: the client handed back to the game's lobby, open and unclosed, this
     * runtime's listeners off it and its world let go (the lobby rebinds its own idle walk, `GameSocketHost.adopt`).
     * Null when there is none to give back. `dispose` afterwards closes nothing.
     */
    release(): NetClient | null {
      if (released || disposed) return null;
      released = true; offEvents?.(); offEvents = null; offHeld?.(); offHeld = null; heldSpawn = null;
      perimeterWatch?.unhook();                              // `../netPage` `release`: no world hook outlives the page
      world.dispose(); drops.reset();
      const given = client; client = null;
      window.removeEventListener('pagehide', leave, true);
      if (!given || given.state !== 'open') { given?.close(); return null; }
      return given;
    },
    ready() { return lobby?.ready() ?? false; },
    switchTeams() { return lobby?.switchTeams() ?? false; },
    motion() { return { ...motion }; },
    /** An instrument's read of a scripted strike: the placed node at `path` as last handed to the renderer, the flying copies drawn, the bursts so far. */
    strike(path: string) {
      const on = world.frame.operations.get(`visible:${path}`), move = world.frame.operations.get(`move:${path}`);
      return { on: on?.kind === 'visible' ? on.value : null, at: move?.kind === 'move' ? [move.value[12]!, move.value[13]!, move.value[14]!] : null,
        rockets: grenades.objects.filter(o => o.model === 'RPGrenade').length, explosions: grenades.report().explosions };
    },
    /** An instrument's read of the throwables. */
    /** The START menu's ABORT run out (`../matchAbort`): the dialog's id for the page to leave the match on, else null. */
    aborted(): number | null { return menus?.aborted() ?? null; },
    /** An instrument's read of where the frames' steps went (milliseconds summed, by stage). */
    costStats() { return { frames: cost.frames, step: cost.step, laps: { ...cost.laps } }; },
    dropVoice() { talk?.dropVoice(); }, dropTalk() { talk?.dispose(); talk = null; },
    menuStats() { return menus?.report() ?? null; }, talkStats() { return talk?.report() ?? null; }, abortNow() { menus?.abortNow(); },
    grenadeStats() { return { ...grenades.report(), blinds: blind.started }; },
    /** A test's hook: the blind as the room's `blast` starts it. */
    blindNow(level: 1 | 2 | 3) { blind.level = level; blind.t = 0; blind.started++; },
    /** An instrument's read: particles emitted so far, null without effect data. */
    effectsEmitted() { return effects ? effects.stats().emitted : null; },
    report() { const snapshot = walk.snapshot(), aim = walk.fireAim(), worldReport = world.report(); return { state: client?.state ?? 'offline', error: connectionError || client?.refusal?.reason || '', locked: walk.isLocked(),
      velocity: snapshot ? [snapshot.vx, snapshot.vy, snapshot.vz] : [0, 0, 0],
      id: client?.id ?? 0, feet: [...frame.body.position], players: 1 + frame.others.length, lobby: lobby?.report() ?? null,
      others: frame.others.map(actor => ({ id: actor.id, feet: [...actor.position], neck: remotes.targets.node(actor.id, 'neck'), muzzle: remotes.muzzle(actor.id) })), hud: panel?.report(), reticle: frame.reticle,
      aim: aim ? { eye: [...aim.eye], far: [...aim.far] } : null,
      view: { yaw: fly.pose().yaw, pitch: fly.pose().pitch },
      combat: { ...combat.report(), enemiesIdentified: perception.count() }, remote: remotes.report(), escortees: escortees.report(), match: match?.report(),
      hands: hands.pose.stats(), objectives: objectives.report(), effects: effects?.stats() ?? null, grenades: grenades.report(), menus: menus?.report() ?? null, talk: talk?.report() ?? null, cost: { ...cost, laps: { ...cost.laps } },
      world: { ...worldReport, actionOwner: 'objectives',
        unsupported: worldReport.unsupported.filter(item => item !== 'equipment and objective actions') } }; },
    step(dt: number, now: number, real = dt): SceneFrame {
      if (disposed) throw new Error('Movement runtime disposed');
      const stepStarted = performance.now(); lapAt = stepStarted;
      if (client) lobby?.connection(client.state, client.closeCode);
      if (connectionError) throw new Error(connectionError);
      // The screen delay can expire between frames; update this before any
      // pose/world callback, rather than using last frame's sound gate.
      sound?.screen(match?.screenUp() ?? false);
      const controller = document.hidden ? null : pad.poll(navigator);   // N-28: not gated on the canvas's focus
      padReads = controller !== null;
      const active = canvasFocused() || padReads;
      fly.setInputSuspended(!active || !!menus?.startMenu.isOpen() || (!!talk?.isOpen() && !talk.walking())); walk.holdForMenu(!active);
      // A lost physical poll cancels the held Action. It is never a release that
      // can open or kick a door (since N-28 a focus change inside this window drops no poll; a hidden page does).
      const lostController = hadController && !controller;
      if (lostController) { objectives.cancel(); inputCombat.suspend(); walk.stanceTouch('cancel'); }
      hadController = controller !== null;
      const polled = padInput(controller);
      // The START menu, then the R2 inventory, before the game's lanes (`../matchMount`'s order): `input` is what they leave the game.
      const menu = menus ? menus.pad(padButtonsDown(controller), polled, before, dt, real, talk ? (held, lanes) => talk!.pad(held, lanes, active) : undefined) : null;
      const input = menu ? menu.input : polled;
      board.step(input.scoreboard, beforeGame.scoreboard, now, !!menus?.startMenu.isOpen());
      match?.input(input, !active);
      fly.setStick(input.moveX, input.moveY); fly.setLook(input.lookX, input.lookY);
      // Without the menus (no HUD): R2 steps to the kit's next item a press (`./walkingGrenades` `cycle`).
      if (!menus && polled.inventory && !before.inventory && enabled()) grenades.cycle();
      if (input.jump && !beforeGame.jump) walk.jumpPress();
      if (!input.crouch && beforeGame.crouch && active && !lostController) walk.crouch();
      if (input.stance !== beforeGame.stance) walk.stanceTouch(active && !lostController ? (input.stance ? 'down' : 'up') : 'cancel');
      before = polled; beforeGame = input;
      objectives.input(input, real); lap('input');
      inputCombat.frame(input, enabled(), real, controller !== null); combat.beforeMove(); fly.update(dt); walk.frame(dt);
      objectives.endFrame(); lap('walk');
      ownBody(); combat.poseFrame(dt);
      sound?.heartbeat(menus?.startMenu.isOpen() ? null : combat.heartbeat());   // HS-074: `../matchFirearm` `gunFrame`'s
      hands.frame(dt); localPlay.frame(dt, walk, fly.camera, real,
        match ? corpseShownS(match.rules(), 'own', match.waiting(), client?.deathAlpha?.() ?? 1) : Infinity, match?.ghost() ?? false);
      lap('ownPose');
      frame.body.visible = localViews[localModel]!.group.visible;
      if (frame.reticle && (!enabled() || !walk.snapshot())) { frame.reticle.visible = false; if (!walk.snapshot()) frame.reticle.threat = undefined; }
      const own = walk.snapshot();
      if (own) {
        const feet = own.drawnFeet ?? own.feet;
        motion.frame++; motion.x = feet[0]; motion.y = feet[1]; motion.z = feet[2]; motion.vx = own.vx; motion.vz = own.vz;
        const view = localViews[localModel]!;
        frame.body = { id: client?.id ?? 0, modelIndex: localModel, position: own.drawnFeet ?? own.feet, yawRadians: own.yaw * Math.PI / 180,
          visible: view.group.visible, palette: view.palette, local: view.skeleton.local, world: view.skeleton.world,
          held: combat.held(), gear: view.gearVisibility() };
      }
      { const t0 = performance.now(); frame.others = remotes.frame(dt, client?.bodies(now) ?? [], fly.camera, own?.feet ?? null, real); cost.remotes += performance.now() - t0; }
      // `../netPage` `remoteAfterShots` (LATER 810): the others' bolts and pumps, their timers a game frame at a time.
      for (let n = afterShotFrames.advance(dt); n > 0; n--) for (const due of afterShots.frame()) {
        const at = remotes.afterShot(due.id, due.family, due.weapon.reloadTime ?? 0, due.since);
        if (at) sound?.afterShotSound(due.weapon, at);
      }
      // Production matchMount order: remote pose, door/world updates, then fire.
      lap('remotes'); world.step(dt, fly.camera); lap('world');
      triggerOwner.handOver(enabled() && walk.mode() === 'walk' && !walk.isDead());
      combat.fireFrame(dt); lap('fire');
      if (own) {
        panel?.equipment(grenades.box()); panel?.combat(combat.state()); panel?.frame(own, now, board.shown());
        const { record, mode } = combat.selected(), accuracy = combat.accuracy, zoom = combat.zoom;
        const aim = walk.aim(); fly.camera.updateMatrixWorld();
        const projected = aim ? aimPoint(fly.camera, aim) : [0.5, 0.5], shift = fly.screenShift();
        // XBOX-METER (`../matchFirearm` `aimReticle`, NU-2): the set is the hand's item's -- a throwable or a charge up, its own
        // (a hand grenade's 4, the meter; a C4's none), else the firearm's.
        const handItem = grenades.handItem();
        const set = handReticleType(handItem, record.id, zoom.state(), zoom.target(), mode);
        // MatchFirearm's selected-hand/set transition: the shared accuracy owns
        // the exertion change, after this frame's firearm work.
        const hand = handItem ?? record.id;
        if (reticleHand && reticleHand.id !== hand && reticleHand.set !== set) accuracy.reticleSetChanged();
        reticleHand = { id: hand, set };
        // THREAT-MARKS: the HUD's per-frame pass (`ThreatMarks.frame`), then the marks' own gate -- the reticle's but the
        // death (THREAT_DEAD_FADE_READING), hidden under the scoreboard and a round screen.
        threat.frame(dt);
        const reticleMode = zoom.binoculars() ? 'binoculars' : zoom.view() === 'scope' ? 'scope' : 'reticle';
        frame.reticle = { ...accuracy.reticle(zoom.state()), set, aim: [projected[0]! - shift[0], projected[1]! - shift[1]],
          mode: reticleMode, night: zoom.view() === 'nightvision', scopeBitmaps: scopeBitmaps(record.id),
          power: grenades.throwPower(),
          threat: { values: threat.values(), dead: walk.isDead(),   // review F3: the gate is not the HUD's readiness, which a death clears
            shown: !!panel?.threatShown({ walking: walk.mode() === 'walk', scoreboard: board.shown(), screenUp: !!match?.screenUp() }) && !match?.ghost() },
          visible: !!aim && !!panel?.visible() && !board.shown() && enabled() && (reticleMode !== 'reticle' || [0, 1, 2, 4].includes(set)) };
      }
      hud?.setZoom(combat.zoom.hudZoom(), combat.zoom.binoculars()); lap('hud');
      perception.frame(dt); lap('perception');
      match?.frame(dt, now);
      escortees.frame(); hud?.setHostageMarks(escortees.marks());   // `../matchMount`: the order offered afresh, then EXTRACTION's marks
      objectives.frame(); lap('match');
      { const t0 = performance.now(); grenades.frame(dt, real); cost.grenades += performance.now() - t0; }
      if (talk) { talk.setData(extras.soundData?.() ?? null); talk.frame(now); }
      drawnObjects.length = 0; for (const object of objectives.objects) drawnObjects.push(object); for (const object of grenades.objects) drawnObjects.push(object);
      for (const object of drops.objects) drawnObjects.push(object);
      // PAR-34: the blind runs in real time.
      if (blind.level !== null) { blind.t += real; if (blind.t > Math.max(BLIND_KEYS[blind.level].at(-1)!.t, glowLength(blind.level))) blind.level = null; }
      frame.wash = blind.level === null ? null : blindWash(blind.level, blind.t);
      frame.glow = blind.level === null ? null : blindGlow(blind.level, blind.t);
      seconds += dt; frame.seconds = seconds; frame.deltaSeconds = dt;
      const renderView = combat.renderView(); frame.magnification = renderView.magnification; frame.farExtra = renderView.farExtra;
      fly.camera.updateMatrixWorld(); lap('grenades');
      if (hud) {
        // XBOX-TAGS-FEED (OT.R148): `../matchMount`'s tag line -- the standard input builder over the fork's seat, rows,
        // names, sides, heads and voice; no region gate here (the fork draws every zone), so every zone counts as drawn.
        const named = match;
        hud.setTeamTags(client && named ? teamTags({ ...teamTagInput({ client, rows: scoreRows, nameOf: id => named.nameOf(id), isBot: id => named.isBot(id) },
          { headAt: id => remotes.headAt(id), deathAge: id => remotes.deathAge(id), teamOf: id => teams.get(id) ?? null },
          fly.camera, talk?.report().voice ?? { holder: null }), original: hud.teammateNamesOriginal() }) : null);
      }
      // After the fire (`../matchMount`'s order): the runs' ticks, then the particles' geometry for this frame's camera.
      if (effects) { if (hiddenWas && !document.hidden) effects.retireRounds(); hiddenWas = document.hidden;
        const t0 = performance.now(); effects.update(dt, fly.camera, meshes => grenades.writeArc(meshes, fly.camera as PerspectiveCamera));
        const spent = performance.now() - t0; cost.effects += spent; cost.effectsMax = Math.max(cost.effectsMax, spent); }
      lap('effects');
      perimeterWatch?.frame();                               // `../netPage` `frame`: a breach's watcher, off the world's valves, before the round's cues
      sound?.frame(fly.camera, match?.following() ? null : walk.gameCamera()); sound?.audio.pump(); lap('sound');
      { const spent = performance.now() - stepStarted; cost.frames++; cost.step += spent; cost.stepMax = Math.max(cost.stepMax, spent); }
      return frame;
    },
    dispose() {
      if (disposed) return; disposed = true;
      // The client's and the walk's hold on this runtime let go (a closed client is still an object someone may hold).
      offEvents?.(); offEvents = null; offHeld?.(); offHeld = null; offActionEnd(); offPlayEvent();
      perimeterWatch?.unhook();                              // `../netPage` `close`: no world hook outlives the page
      unbindCombat(); combat.dispose(); match?.dispose(); heldSpawn = null;
      unbindObjectives(); objectives.dispose(); drops.dispose(); hands.dispose(); world.dispose();
      // WEAPON EXCHANGE too (`owned` runs only on a failed mount): its window listener would hold this runtime -- the
      // map, the HUD, the match's sound data -- past the match, one more finished match held at each map change.
      talk?.dispose(); exchange?.dispose(); menus?.dispose(); grenades.dispose(); effects?.dispose(); frame.particles = undefined; frame.effectMeshes = undefined; frame.objects = undefined;
      canvas.removeEventListener('keydown', matchKey); canvas.removeEventListener('keyup', matchKey);
      localPlay.setBody(null, null); localPlay.setClips(null);
      window.removeEventListener('pagehide', leave, true); client?.close(); client = null; remotes.dispose(); perception.clear(); kits.clear(); sound = null;
      walk.unbindKey(); fly.dispose(); canvas.removeEventListener('pointerdown', focus);
      window.removeEventListener('focus', refocus); document.removeEventListener('visibilitychange', refocus); document.removeEventListener('visibilitychange', hideShots);   // N-28 (`owned` runs only on a failed mount)
    },
  };
}
