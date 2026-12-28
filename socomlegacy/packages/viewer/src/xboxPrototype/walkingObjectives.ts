import { surfaceMaterial } from '@s2u/scene';
import { ActionSelection, isHoldContext, type ActionContext, type CancelCause } from '../actionContext';
import { ActionPage, type ActionTarget } from '../actionPage';
import { actionInputs, actionPromptOf, ActionWiring, observeCommands, RoomEvents } from '../actionWiring';
import { BombPage, ownBombBody, worldPulse } from '../bombPage';
import { actionRayPick } from '../equipment';
import { noInput, type Input } from '../gamepad';
import type { ActionEntry } from '../hud';
import type { PlayData } from '../motionTable';
import type { NetClient } from '../net/client';
import { Button, type Command, type ServerEvent, type Team } from '../net/protocol';
import type { ThrowPose } from '../throwPose';
import { onLadder } from '../traversal';
import { TraversalPage } from '../traversalPage';
import type { WalkMode } from '../walk';
import { bombModelFrame } from './objectiveFrame';
import type { PrototypeHud } from './sceneFrame';
import type { WalkingSound } from './sound';
import type { walkingWorld } from './walkingWorld';

export interface WalkingObjectivesDeps {
  walk: WalkMode;
  world: Pick<ReturnType<typeof walkingWorld>, 'world' | 'doors' | 'gates' | 'supportsSwitch' | 'setActionPressure'>;
  /** One shared pose, mounted/stepped/cut by the runtime as in MatchThrow;
   * later equipment uses this same layer, never another independent one. */
  hands: Pick<ThrowPose, 'start'>;
  pistol(): boolean;
  clips: PlayData | null;
  client(): NetClient | null;
  enabled(): boolean;
  /** walkingMatch owns this dead controller's presses, including keyboard X. */
  respawnInputActive(): boolean;
  sound(): WalkingSound | null;
  hud?: PrototypeHud;
  setGearVisible(id: number, name: string, on: boolean): void;
  teamOf(id: number): Team | null;
  /** Current drawn body feet, the own walk or a remote body, never a guessed spawn. */
  bodyAt(id: number): readonly [number, number, number] | null;
  /** XBOX-HOSTAGES: the hostages' part (`../hostagePage`): its offer the `escortee` input, its fire the press; absent, none. */
  hostages?: { offer(): { text: string } | null; fire(): boolean };
  /** matchActions' two TAKE candidates and their weapon captions (research 87 section 5). */
  drops?: { ahead(): number | null; second(): number | null; candidates(): number; name(did: number | null): string | undefined };
  /**
   * LITE-BREACH (LATER 3007 (a)): the throwables' C4 (`./walkingGrenades`), as `../matchMount` lends `../matchActions` the
   * throwables' grenade: the picker's `c4` is `c4Target() !== null` (`../actionWiring` `pageSources`) and the context's
   * fire is `plantC4` (`fireTable`). Absent, no C4 context.
   */
  grenade?: { c4Target(): unknown; plantC4(): boolean };
  /** R0004-GATES (`../actionWiring` `CHARGE_OFFER_LAUNCHER_READING`): a rocket launcher in the hand; absent, none. */
  launcherUp?(): boolean;
  /** PLANT-CLOCK: the round clock's seconds left (`./walkingHud` `timeLeft`), as `../matchActions` lends the bomb its `NetPage`'s. */
  roundTimeLeft?(): number | null;
}

/** Small render/input adapter over the production objective and traversal rules.
 * Construct BEFORE NetClient installs the real command tap. Call follow AFTER
 * the runtime's listener is registered, so its welcome clears remote rigs before
 * BombPage applies carrier gear. Only the actual command's ActionHeld reaches
 * BombPage.tick; Traversal owns that bit through WalkMode, as in matchActions.
 * No bomb clock, eligibility or placement rule is implemented here.
 *
 * Mounting this replaces walkingWorld's door-only input/key/cancel calls. The
 * world still owns DoorPage/WorldState and the renderer still owns all geometry.
 * Plant/defuse/drop, doors, supported switches, C4 (LITE-BREACH) and traversal are mounted; other action contexts,
 * explosion particles and water particles remain explicitly unmounted.
 * This adapter's lifetime is one loaded map; follow is subscription ownership,
 * not support for seamless map changes or resuming an existing combat seat.
 */
export function walkingObjectives(d: WalkingObjectivesDeps) {
  const events = new RoomEvents(), object = bombModelFrame(), selection = new ActionSelection();
  const traversal = new TraversalPage(d.walk, {
    slide: at => d.sound()?.ladderSlide(at), land: (speed, at) => d.sound()?.ladderLand(speed, at),
  });
  traversal.setClips(d.clips);
  d.world.setActionPressure(() => traversal.actionPress());
  let disposed = false, missingExplosions = 0;
  let lastCommand: Omit<Command, 'seq'> | null = null;
  const openClient = () => { const client = d.client(); return client?.state === 'open' ? client : null; };
  // Codex C107 (4): `../matchMount`'s `gateLever` too -- a lever's handles turned on its action, a kept one's placed at its end
  // (`../actionPage` `leverEvent`), never left at rest while the room's run has the lever thrown.
  const actions = new ActionPage({ world: d.world.world, feet: () => d.walk.feet(), aim: () => d.walk.lookAim(), net: openClient,
    // LITE-BREACH (LATER 3007 (b)): `../matchActions`' `team` (lane SJ R2/R9) -- this seat's team word for the action gate
    // (`../mapActions` `ACTION_TEAM_GATE_READING`; `FUN_00592d50` D:L452008-452012), the NODEACTION rows' too (`FUN_0022ef10`
    // D:L81201); a spectator none.
    team: () => { const client = d.client(); return client?.role === 'player' ? client.team : null; },
    gatePress: (action, seq) => d.world.gates.press(action, seq), gateLever: (action, read) => d.world.gates.present(action, read) });
  const supported = (target: ActionTarget | null) => target !== null && d.world.supportsSwitch(target.record.valve);
  let shownSwitchSupported = false;
  const switchArmed = () => {
    const target = actions.target();
    return target ? supported(target) : shownSwitchSupported && actions.armed();
  };
  const offActions = events.on(event => {
    // Codex C107 (1): an action kept from a round the world as adopted has passed folds nothing into the world -- asked in
    // `../actionPage` `event` (`../net/keptEvents` `keptOfPassedRound`), as on the full page, of the mark the runtime's replay
    // sets (`./walkingRuntime`, `markKeptPassed`).
    // This experimental backend cannot yet present a moving crane. Keep that
    // context unavailable rather than sending a control with no visible result.
    if (event.type === 'action') {
      const record = d.world.world()?.meta.actions[event.action];
      if (record && !d.world.supportsSwitch(record.valve)) return;
    }
    actions.event(event);
  });
  const bomb = new BombPage(events, {
    id: () => d.client()?.role === 'player' ? d.client()!.id : null,
    team: () => d.client()?.role === 'player' ? d.client()!.team : null,
    alive: () => d.walk.mode() === 'walk' && !d.walk.isDead(), feet: () => d.walk.feet(),
    actions: () => d.world.world()?.meta.actions ?? [],
    look: () => lastCommand, serverTick: () => d.client()?.serverTick() ?? 0,
    timeLeft: () => d.roundTimeLeft?.() ?? null,
    teamOf: d.teamOf, bodyAt: d.bodyAt, open: () => d.client()?.state === 'open',
    gateShut: () => d.walk.actionGateShut(),
    // Identical plant-aim source to MatchActions (research 214, PLANT-AIM).
    pick: () => {
      const world = d.world.world(), aim = d.walk.lookAim(); if (!world || !aim) return null;
      const pick = actionRayPick(world.grid, aim.eye, aim.far, world.meta.actions, node => surfaceMaterial(node, ''));
      return pick && { path: pick.path, point: pick.point, eye: [aim.eye[0]!, aim.eye[1]!, aim.eye[2]!] };
    },
    body: () => lastCommand ? { yaw: lastCommand.yaw, posture: d.walk.posture() } : null,
    aim: claim => {
      const client = openClient();
      if (client?.role === 'player') client.send({ type: 'bombAction', seq: client.lastSeq(), action: 'aim', surface: claim?.surface ?? null,
        ...(claim?.eye ? { eye: claim.eye } : {}) });
    },
  }, {
    hud: d.hud, worldBomb: object, pulse: worldPulse(d.world.world),
    remotePlayers: { setGearVisible: d.setGearVisible },
    // The runtime updates every cached own team rig as well as the active Play.
    // Its offline own frame id is 0; this is render ownership, never a wire id.
    ownBody: ownBombBody({ setGearVisible: (name, on) => d.setGearVisible(d.client()?.id ?? 0, name, on) }, d.hands, d.walk, d.pistol),
    roundAudio: { bomb: (...args) => d.sound()?.roundAudio.bomb(...args) },
    sound: { play: (name, at) => { d.sound()?.audio.play(name, at, 'play', 1); } }, // bombSound, pickup gain 1.0
    effects: { play: () => { missingExplosions++; return false; } },
    // Codex C107 (4): `../matchMount`'s `bombView.valve` -- the game's `mp_bomb` on this page's world for a Forge map's script
    // (`WorldState.setKeptValve`, taken only by a world running a Forge program), a kept plant's as a live one's.
    valve: (name, v) => { d.world.world()?.setKeptValve(name, v); },
  });
  const originalTap = d.walk.setNetTap;
  observeCommands<Omit<Command, 'seq'>, [number, number, number]>(d.walk, command => {
    if (disposed) return;
    lastCommand = command; bomb.tick((command.buttons & Button.ActionHeld) !== 0);
  });
  const observedTap = d.walk.setNetTap;
  const canAct = () => !disposed && d.enabled() && d.walk.mode() === 'walk' && !d.walk.isDead() && !d.walk.isLocked();
  const climbAskedNow = (): boolean => { const t = traversal.traversal() as { climbAsked?(): boolean } | null; return t?.climbAsked?.() ?? false; };
  const pick = (): ActionContext => selection.pick(actionInputs({
    canAct, mounted: () => false, locked: () => d.walk.isLocked(), gateShut: () => d.walk.actionGateShut(),
    // R4-LADDER (head 1's review F1; research 389 s4; reading, pending review): r0004's CanPerformAction refuses a type-0
    // action object -- a DOOR -- on a ladder (`FUN_00599b40` D4:L493575-493576; `../traversal` `onLadder`), as the main
    // page's door source (`../actionWiring` `pageSources`) and the room ('door: ladder') refuse it. R4-LADDER head 2's second
    // review FB2: and while a ladder request waits (`FUN_00599b40` D4:L493577, `+0x1334` at 1 or more; `Traversal.climbAsked`),
    // as the main page's source and the room ('door: climb asked') refuse it.
    door: () => d.world.doors.target() !== null && !onLadder(traversal.traversal()?.state().kind) && !climbAskedNow(), bombPrompt: () => bomb.prompt(),
    traversal: () => traversal.hudClimb()?.visible === true || traversal.traversal()?.state().kind === 'ladder',
    // LITE-BREACH (LATER 3007 (a)): `../actionWiring` `pageSources`' C4 -- the throwables' target -- and its launcher in the
    // hand, which `actionInputs` refuses the offer under (CHARGE_OFFER_LAUNCHER_READING, D4:L493267).
    switch: switchArmed, c4: () => (d.grenade?.c4Target() ?? null) !== null, turret: () => false,
    launcherUp: () => d.launcherUp?.() ?? false,
    // The picker reads `escortee` (`../actionWiring` `ActionSources`; `pageSources` maps a page's `hostages.offer()` to it).
    ...(d.hostages ? { escortee: () => d.hostages!.offer() !== null } : {}),
    pickup: () => d.client()?.role === 'player' && !wiring.lifecycle.pickupHeld() && d.drops?.ahead() != null,
    pickup2: () => d.client()?.role === 'player' && !wiring.lifecycle.pickupHeld() && d.drops?.second() != null,
  }));
  const take = (did: number | null | undefined): boolean => {
    const client = openClient(); if (did == null || client?.role !== 'player') return false;
    client.send({ type: 'pickup', seq: client.lastSeq(), did }); d.walk.pickupClaimed(); return true;
  };
  const wiring = new ActionWiring({ pick, cancel: () => traversal.cancelAction(), fire: {
    door: () => d.world.doors.action(), switch: () => supported(actions.target()) && actions.action(), turret: () => false,
    c4: () => d.grenade?.plantC4() ?? false,           // `../actionWiring` `fireTable`: the throwables' plant (LITE-BREACH)
    escortee: () => d.hostages?.fire() ?? false,     // `../matchActions`: the order sent
    pickup: () => take(d.drops?.ahead()), pickup2: () => take(d.drops?.second()),
    bombDrop: () => {
      const client = openClient(); if (client?.role !== 'player') return false;
      client.send({ type: 'bombAction', seq: client.lastSeq(), action: 'drop' }); return true;
    },
  } });
  traversal.holdAllowed = () => { const context = pick(); return context === null || context === 'traversal' || isHoldContext(context); };
  // The shared dead path is deliberately not wired a second time here.
  d.walk.setActionFilter(() => canAct() ? wiring.filter() : true);
  let pad = noInput(), previous = noInput(), keyHeld = false, keyIgnored = false, blocked = false;
  const keys = new Set<string>();
  const cancel = (cause: CancelCause = 'blur') => {
    blocked = blocked || pad.action; keyHeld = false; keyIgnored = false; keys.clear();
    wiring.cancel(cause);
    // Neutralize the traversal lanes without presenting a physical release.
    traversal.padLanes(noInput(), noInput()); traversal.input(); previous = noInput();
  };
  const drive = (dt: number) => {
    const after = { ...pad, action: pad.action || keyHeld,
      leanLeft: pad.leanLeft || keys.has('KeyQ'), leanRight: pad.leanRight || keys.has('KeyE') };
    // MatchActions chases before firing a context, except on the respawn route.
    if (!d.respawnInputActive()) traversal.chaseAction(after.action, dt);
    if (!canAct()) return;
    if (blocked) { if (!after.action) blocked = false; return; }
    if (after.action && !previous.action) wiring.press();
    else if (!after.action && previous.action) wiring.release();
    wiring.hold(dt);
    // matchActions: the shared hold runs once per candidate class, even while its prompts are hidden.
    wiring.lifecycle.elapse(dt, d.drops?.candidates() ?? 0);
    const head = pick(), sides = selection.pad(after.action, after.leanLeft, after.leanRight);
    if (after.action && pick() !== head) wiring.lifecycle.reselect();
    traversal.padLanes(previous, { ...after, leanLeft: sides.left, leanRight: sides.right }); traversal.input();
    previous = after;
  };
  return { objects: object.objects,
    follow() {
      const client = d.client(); if (events.following() === client) return;
      cancel('loading'); lastCommand = null; selection.reset(); events.follow(client);
      actions.sample(false); shownSwitchSupported = false;
    },
    /**
     * A lobby adoption's kept event (research 250 s2; Codex C85b (ii)): handed on by the runtime's replay right after its
     * own handling of it, AFTER `follow`'s reset -- `../matchMount`'s `net.replayAdopted((ev) => acts.roomEvents.emit(ev))`
     * -- so a late joiner's bomb, carrier gear and used switches are the room's. Only into the follow of the page's own
     * client: the kept events are that room's (none once disposed or let go). Handed on INSIDE the runtime's kept replay
     * (`../net/keptEvents`, JOINER_KEPT_PRESENTATION_READING; R2749, the adoption is the welcome), each folds into state and
     * presents nothing, as on the full page: the bomb's view plays no pickup sound, blast or cue (`../bombPage`), and a kept
     * press marks its use with no presentation run (`../actionPage` `event`). (The interim hold on kept presses, before
     * `../net/keptEvents` landed, is gone: a press folds its use now, as the full page's.)
     */
    kept(event: ServerEvent) {
      const client = d.client();
      if (disposed || !client || events.following() !== client) return;
      events.emit(event);
    },
    input(next: Input, dt: number) {
      // Cancel BEFORE an inactive poll replaces the last physical pad level.
      // The latch survives repeated empty polls until a focused release.
      const active = canAct();
      if (!active) cancel(d.walk.isDead() ? 'death' : 'loading');
      pad = next; if (!active && pad.action) blocked = true; drive(dt);
    },
    key(event: KeyboardEvent) {
      if (!['KeyX', 'KeyQ', 'KeyE'].includes(event.code)) return;
      if (event.type === 'keydown') {
        if (event.repeat) return;
        if (event.ctrlKey || event.altKey || event.metaKey || !canAct()) { if (event.code === 'KeyX') keyIgnored = true; return; }
        if (event.code === 'KeyX') { if (keyIgnored || keyHeld) return; keyHeld = true; } else keys.add(event.code);
      } else if (event.type === 'keyup') {
        keys.delete(event.code);
        if (event.code === 'KeyX') { const ignored = keyIgnored; keyHeld = false; keyIgnored = false; if (ignored) return; }
        if (!canAct()) { cancel(d.walk.isDead() ? 'death' : 'loading'); return; }
      } else return;
      drive(0);
    },
    cancel,
    frame() {
      if (disposed) return;
      bomb.hudFrame(); traversal.soundFrame();
      // MatchActions.prompt samples the optical ray before building the action
      // list; ActionPage still re-picks on release (FUN_00592d50, research 213).
      actions.sample(canAct()); shownSwitchSupported = canAct() && supported(actions.target());
      if (!d.hud) return;
      const context = pick(), entries: ActionEntry[] = [];
      if (context !== null) for (const selected of selection.list()) {
        const prompt = selected === 'traversal' ? (traversal.traversal()?.state().kind === 'ladder' ? 'ladder_slide' : 'climb')
          : actionPromptOf(selected, { switch: () => shownSwitchSupported ? actions.shownPrompt() : null, turret: () => null });
        // `../matchActions`: a hostage's order shows its own caption (FOLLOW! / HOLD POSITION).
        const caption = selected === 'escortee' ? d.hostages?.offer()?.text : undefined;
        const name = selected === 'pickup' ? d.drops?.name(d.drops.ahead()) : selected === 'pickup2' ? d.drops?.name(d.drops.second()) : undefined;
        if (prompt) entries.push({ prompt, ...(caption === undefined ? {} : { caption }), ...(name === undefined ? {} : { name }) });
      }
      d.hud.setAction(null); // The shared list, including traversal, owns its head.
      d.hud.setClimbPrompt(traversal.hudClimb()); d.hud.setNearbyAction(entries.length ? entries : null);
    },
    endFrame() { wiring.endFrame(); },
    /**
     * LITE-BREACH (LATER 3007 (b)): the radio menu's hooks, the action page's own (`../actionPage` `nodeAction`,
     * `takeNodeActionAsk`; research 174 section 10.1), for the Chat menu (`./walkingTalk`) as `../matchMount` hands
     * `mountTaunts` `acts.actions.nodeAction()` and `acts.actions.takeNodeActionAsk()`. None once disposed.
     */
    nodeAction() { return disposed ? null : actions.nodeAction(); },
    takeNodeActionAsk() { return !disposed && actions.takeNodeActionAsk(); },
    report() { return { bomb: bomb.state(), hold: bomb.holdProgress(), context: pick(), traversal: traversal.stats(), switches: actions.stats(),
      // XP-LITE-KEPT (an instrument's read, product track): the actions this page holds as used this round (`WorldState.actionUsed`).
      used: (d.world.world()?.meta.actions ?? []).flatMap((_, i) => d.world.world()?.actionUsed(i) ? [i] : []),
      missingExplosions, unsupported: ['bomb explosion and traversal water particles', 'crane controls, turrets and victory actions'] }; },
    dispose() {
      if (disposed) return;
      cancel('loading'); events.follow(null); offActions(); bomb.dispose(); object.place(null); disposed = true;
      d.sound()?.ladderSlide(null); d.world.setActionPressure(null); traversal.setEffects(null);
      d.walk.setActionFilter(null); d.walk.useTraversal(null);
      if (d.walk.setNetTap === observedTap) { d.walk.setNetTap(null); d.walk.setNetTap = originalTap; }
      d.hud?.setExtraMarks([]); d.hud?.setHoldBar(null); d.hud?.setDefuseTimer(null); d.hud?.setBombCarrier(null);
      d.hud?.setNearbyAction(null); d.hud?.setClimbPrompt(null); d.hud?.setAction(null);
    },
  };
}
