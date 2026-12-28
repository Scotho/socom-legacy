import { surfaceMaterial, type EffectProgram } from '@s2u/scene';
import { actionRayDetail, type ActionRayDetail } from './equipment';
import { promptOfBitmap, type ActionPrompt } from './hudLayout';
import { isGateLeverProgram, leverValveWrites } from './gates';
import { ACTION_TYPE_CODES, actionReachNote, actionTeamAllows, mapActionCaption, namedWithoutReach, tcmRows, type MapAction } from './mapActions';
import type { NodeActionMenu } from './tauntMenu';
import type { ClientEvent, ServerEvent } from './net/protocol';
import { isForgeScriptValve, type WorldState } from './worldState';
import { enterKeptReplay, isKeptEvent, keptOfPassedRound, leaveKeptReplay, replayingKept } from './net/keptEvents';

/**
 * The map's switches on the page (XR-04; socomlegacy/docs/research/213-crossroads-as-built.md s4, 171 s3-s4): the switch
 * under the reticle for the HUD's prompt and the action button -- Crossroads' `seal_callstrike_1` and
 * `terrorist_callstrike_1` -- the press sent to the room as an `action` event with the surface the aim struck, never run
 * here; and the room's `action` event played back as a presentation run of the same program (ruling PF.R26: its sounds
 * and effects, no node or valve changed -- the swap comes in the snapshot's `env`). The `./doorPage` precedent;
 * `main.ts` makes one (the wiring is the controller's: S27 s3 "wiring owed").
 *
 * - The pick is the game's (`actionRayDetail`, `FUN_005aa6e0`, then `actionReachNote`, `FUN_005aa240`
 *   D:L463830-463905): a use volume the aim looks through wins when it is nearer than the opaque hit, else the opaque
 *   hit; that node or a parent names the action, its valve not 99, the feet within its `range` of the struck point
 *   along the ground (strict, D:L463895). There is no aim cone. Here only a SWITCH record (`typeCode` 2): doors are
 *   `./doorPage`'s, the bomb's tents XR-05's. The ray is the reticle's optical axis (`WalkMode.lookAim`,
 *   `FUN_0029bc90`), not the shot's `fireAim` and not the pre-pass far: a wall-pushed eye leaves that far off the
 *   crosshair, and a thin lever is then hit for a frame or two.
 * - The original fires on the button's release and re-picks the context in reach then (`FUN_00594cf0` ->
 *   `FUN_00592d50`). It does not latch the target at press-down. The HUD samples once a frame (`sample`) for the
 *   prompt; the release casts again and sends nothing when that cast misses, the prompt still showing or not.
 * - Once a round: the program hides the switch (offset 264, research 213 s2.1), so the aim no longer strikes it and the
 *   prompt goes; the room refuses a second use (`used`).
 * - P8 (`SWITCH_PREDICT_ADAPTATION`): a player's own press is presented here at once, as the original's pressing console
 *   runs it, and the room's word settles it.
 */

/**
 * SWITCH_PREDICT_ADAPTATION (P8, the online-parity sweep's DMA-3, class G; research 213 s4; a network adaptation): the
 * original runs a switch's use on the pressing console -- the button's 0x2000 branch (`FUN_00592d50`, D:L452002-452022)
 * calls `FUN_002b44e0` (D:L156787-156865), which starts the action's program there and only logs the use to the net
 * (`FUN_002bb5b0`, D:L156852) -- the door's path (research 92 s1; P7's `DOOR_PREDICT_ADAPTATION`). The port's room is the
 * authority a round trip away, so the page presents its own press at once (`ActionPage.action`): the presentation run
 * the room's `action` event would start (`executeAction(valve, false, true)`, PF.R26: the sounds and the common set's
 * `call`s, no node or valve), a gate lever's slide (`GatePage.press`, `GATE_PREDICT_ADAPTATION`) and a crane control's
 * swap (`CranePage.press`, `CRANE_PREDICT_ADAPTATION`). The room's word settles it: its `action` event naming this seat
 * (`by`) for the action is this run's echo, run never again (and the use marked, the room's `used`; never a crane's,
 * which toggles all round); another seat's for the same action while this one waits is that press's, and the run
 * playing is now its presentation (ours will be refused); a snapshot acking a command past the press's
 * (`NetClient.acked`) with no echo, or one with no own body (a dead seat's: `Room.useAction` refuses 'not alive'), is a
 * refusal, and the run is dropped where it stands with every run it started, its fades put back
 * (`WorldState.dropTree`). No original: the original has no refusal
 * to run back. Its cost (the owner's Q7, the sweep's section 6): a refused press's sounds up to the room's word were
 * heard -- the press is predicted only where the page's own pick passed the gate (`actionReachNote`; a menu row's without the reach) -- and the
 * common effects it called are not taken back. A second press while one waits is sent and not predicted.
 */
export const SWITCH_PREDICT_ADAPTATION = 'predicted' as const;

/** What the page lends the switches. */
export interface ActionPageDeps {
  /** The page's world (the room's state off the wire; its grid the walk's hull), or null when none. */
  world(): WorldState | null;
  /** The walk's feet, or null when not walking. */
  feet(): [number, number, number] | null;
  /** The use prompt's ray (`WalkMode.lookAim`). The prompt and the press pick along it. */
  aim(): { eye: readonly number[]; far: readonly number[] } | null;
  /**
   * The match -- online, or offline through the loopback's Room: where the press goes; null when there is none. P8: `id`
   * is this seat's (the room's `action` event's `by`), `acked` the last command the room had run as of the newest
   * snapshot, null with no own body in it (`NetClient.acked`); either absent, a prediction waits for the echo.
   */
  net(): { role: string; send(ev: ClientEvent): void; lastSeq(): number; id?: number; acked?(): number | null } | null;
  /**
   * P8: a player's press on a gate lever (`GatePage.press`): true when the action is a gate's (its slide predicted there
   * when the leaf rests at an end). The world runs nothing for it at the press: its presentation waits for the room's
   * `action` event (`gateLever`, LATER 307).
   */
  gatePress?(action: number, seq: number): boolean;
  /**
   * LATER 307 (`GATE_LEVER_PRESENT_ADAPTATION`): the room's `action` event on a gate lever (`GatePage.present`): its
   * handles' turns presented there, the valves read through `read` (the page world's copy before this pull's writes).
   * Absent, the handles are not drawn turning; the sounds still play (the world's run).
   */
  gateLever?(action: number, read: (valve: string) => number): boolean;
  /** P8: a player's press on a crane control (`CranePage.press`): true when `valve` is a hook's (its swap predicted there). */
  cranePress?(valve: string, seq: number): boolean;
  /** Whether `valve` is a crane control's (`CranePage.owns`): a crane toggles all round, never marked used. */
  isCrane?(valve: string): boolean;
  /**
   * A press with no player match. Chain Reaction's lever pauses the page's own hooks there (`CranePage.toggleLocal`).
   * Absent, the press is not taken.
   */
  offline?(valve: string): boolean;
  /**
   * Lane SJ R2/R9: this seat's team, null when it has none (a spectator, no match): the action gate's word
   * (`./mapActions` `actionTeamAllows`, `ACTION_TEAM_GATE_READING`). Absent, not held (the room judges).
   */
  team?(): 'seal' | 'terrorist' | null;
}

/** Dev-only (`?devmode`): `change` logs when the pick's reason changes, `frame` every sample, `off` is silent. */
export type ActionPickLog = 'off' | 'change' | 'frame';
let actionPickLog: ActionPickLog = 'off';
let actionPickLine = '';

export function setActionPickLog(mode: ActionPickLog): void {
  actionPickLog = mode;
  actionPickLine = '';
}

/** The switch under the reticle: its index in `MapMeta.actions`, its record, the surface struck. */
export interface ActionTarget {
  action: number;
  record: MapAction;
  surface: { path: string; point: [number, number, number] };
  /** LATER 305: the eye the pick was cast from (`aim().eye`), sent with the press. */
  eye?: [number, number, number];
}

export class ActionPage {
  /** For the hook: the last press and the last event played. */
  private last: { action: number; sent: boolean } | null = null;
  private played: { action: number; by: number; ran: boolean } | null = null;
  /**
   * P8 (`SWITCH_PREDICT_ADAPTATION`): the own press presented here and not yet settled by the room: its action, the
   * command the `action` event named, whether it is a crane's (never marked used), and whether another seat's press of
   * the same action has made the run playing that press's presentation (`covered`: not dropped on our refusal).
   */
  private pending: { action: number; seq: number; crane: boolean; covered: boolean; tree: object } | null = null;
  /** The switch the HUD last sampled. Null once a sample misses. */
  private shown: { target: ActionTarget } | null = null;
  /** Whether the HUD has sampled this page. Before that, a press uses the live ray. */
  private sampled = false;
  /**
   * Lane SJ R3: the tcm press's ask (`DAT_004365dc` bit 2, `FUN_00592d50` D:L452013-452014), taken by the command menu
   * (`takeNodeActionAsk`). A row's pick resolves the radio again at the pick (`pickRow`), never from the press.
   */
  private asked = false;

  constructor(private readonly deps: ActionPageDeps) {}

  /** The switch the ray strikes within its reach, and the dev log's line for that cast (built only when the log is on). */
  private pickAt(aim: { eye: readonly number[]; far: readonly number[] } | null): { target: ActionTarget | null; line: () => string; current: MapAction | null; at?: ActionTarget } {
    const world = this.deps.world(), feet = this.deps.feet();
    if (!world || !feet || !aim) return { target: null, line: () => '[action] no-aim hit=- action=- opaque=- switch=-', current: null };
    const detail = actionRayDetail(world.grid, aim.eye, aim.far, world.meta.actions, (n) => surfaceMaterial(n, ''));
    if (!detail.pick) return { target: null, line: () => pickLine(detail, 'switch=-'), current: null };
    const note = actionReachNote(world.meta.actions, detail.pick, feet, (v) => world.valve(v));
    const record = note.record;
    const reach = (): string => (note.why === 'none' || !record ? 'switch=-'
      : note.why !== 'ok' ? `switch=${record.node} ${note.why}`
        : hidden ? `switch=${record.node} used`
        : record.typeCode !== ACTION_TYPE_CODES['SWITCH'] ? `switch=${record.node} type`
          : `switch=${record.node}`);
    // PROMPT_WHILE_RUNNING_READING (research 174 section 11.8; r0001's code, and r0004 measured at MP73's radio): the
    // prompt asks the action's type and reach alone (`FUN_005937c0`: `FUN_005aa240`, `FUN_00594350`), never whether its
    // program runs; that test (`FUN_002b46f0`) is the PRESS's (`FUN_00592d50` D:L452009; `action`, `tcmRows`). So a disc
    // switch's prompt follows its node: gone while the node is off (the pick finds nothing), back with it. Was LATER 976's
    // reading, which hid it while the program ran. USED_SWITCH_PROMPT_ADAPTATION (the owner, 2026-11-08; a browser
    // adaptation, FG.R2) stands: none for a FORGE switch refused (used this round -- the room's `used`, marked here on
    // its echo; it keeps its model -- or running).
    const hidden = !!record && note.why === 'ok' && isForgeScriptValve(record.valve) && world.actionRefusal(world.meta.actions.indexOf(record)) !== null;
    const target = note.why === 'ok' && record && record.typeCode === ACTION_TYPE_CODES['SWITCH'] && !hidden
      ? {
        action: world.meta.actions.indexOf(record), record,
        surface: { path: detail.pick.path, point: [detail.pick.point[0], detail.pick.point[1], detail.pick.point[2]] as [number, number, number] },
        eye: [aim.eye[0]!, aim.eye[1]!, aim.eye[2]!] as [number, number, number],
      }
      : null;
    // Lane SJ R3: the player's current action as the command menu's rows ask it (`FUN_0022ef10` D:L81192-81194): the
    // record the reticle names, any type, running or not, picked WITHOUT reach (`FUN_005aa240`'s second argument 0 skips
    // the range and the elevation, D:L463872-463900) -- RADIO_ROW_NO_REACH_READING, `mapActions.ts`. The prompt and the
    // action button (`target`) keep the reach (`FUN_00592d50` D:L452004). Lane SJ review S2: and that record with the
    // surface the ray names now -- a NODEACTION row's pick is sent with it.
    const named = record !== null && namedWithoutReach(note.why);
    const at = named
      ? {
        action: world.meta.actions.indexOf(record), record,
        surface: { path: detail.pick.path, point: [detail.pick.point[0], detail.pick.point[1], detail.pick.point[2]] as [number, number, number] },
        eye: [aim.eye[0]!, aim.eye[1]!, aim.eye[2]!] as [number, number, number],
      }
      : undefined;
    return { target, line: () => pickLine(detail, reach()), current: named ? record : null, ...(at ? { at } : {}) };
  }

  /** The switch under the reticle now, or null. This is not what the prompt is showing: that is `sample`. */
  target(): ActionTarget | null {
    return this.pickAt(this.deps.aim()).target;
  }

  /**
   * One HUD sample (`mountActions`' prompt, after the camera). `on` false (not walking) clears it. A miss clears the
   * sample. The sample is the prompt's and the picker's (`armed`), never the press's: the release re-picks
   * (`action`, `FUN_00592d50`).
   */
  sample(on: boolean): void {
    this.sampled = true;
    this.settle();
    if (!on) { this.shown = null; return; }
    const aim = this.deps.aim();
    const got = this.pickAt(aim);
    this.shown = got.target && aim ? { target: got.target } : null;
    this.note(got.line);
  }

  /** `setActionPickLog`. One line, and under `change` only when the reason is not the last one printed. */
  private note(lineOf: () => string): void {
    if (actionPickLog === 'off') return;
    const line = lineOf();
    if (actionPickLog === 'change' && line === actionPickLine) return;
    actionPickLine = line;
    console.info(line);
  }

  /** The switch the prompt is showing: the last sample, or the live ray before the HUD has sampled. */
  armed(): boolean {
    if (this.target() !== null) return true;
    return this.sampled && this.shown !== null;
  }

  /** The latched prompt's bitmap, without casting again. */
  shownPrompt(): ActionPrompt | null {
    const t = this.shown?.target;
    return t ? promptOfBitmap(t.record.bitmap) ?? 'action' : null;
  }

  /**
   * G1 (action-labels review; reading, pending review): the latched switch's caption, its record's `descriptor` or FLIP
   * SWITCH (`./mapActions` `mapActionCaption`: `FUN_002209c0` D:L74567-74582, `FUN_002b48e0` D:L156982-156984); null
   * with none latched. Without casting again.
   */
  shownCaption(): string | null {
    const t = this.shown?.target;
    if (!t) return null;
    const world = this.deps.world();
    return mapActionCaption(t.record, t.record.valve !== '' && world ? world.valve(t.record.valve) : 0, world?.meta.tcmName);
  }

  /**
   * Lane SJ R9: whether this seat's team may use the latched switch (`./mapActions` `ACTION_TEAM_GATE_READING`: the
   * record's mask against the team word) -- false greys the prompt and captions it UNAVAILABLE (`FUN_0021f210`
   * D:L73955-73959, `FUN_00220350` D:L74401-74403); true with none latched.
   */
  shownAllowed(): boolean {
    const t = this.shown?.target;
    return !t || actionTeamAllows(t.record, this.deps.team?.());
  }

  /** The HUD's prompt for the target: samples, then the record's `bitmap` (`action_x.tif`'s `action` otherwise). */
  prompt(): ActionPrompt | null {
    this.sample(true);
    return this.shownPrompt();
  }

  /**
   * The action button (`WalkMode.setActionFilter`): true when a switch took it. A player's press is asked of the room,
   * whose `action` event then plays it. With no player match, `offline` may take it (Chain Reaction's lever). A
   * loopback room is a player match: the press goes there, not through `offline`. The release re-picks
   * and sends only what that pick names. The release (`FUN_00594cf0` D:L453221-453222) calls `FUN_00592d50`, which on
   * the switch context (D:L452003) takes the record from the actor's pick then (`FUN_005aa240` D:L452004) and uses it
   * only when the pick names one (D:L452018). A miss jumps to the end (D:L452023): the sample still showing is never
   * sent, and no target is latched at press-down. What the walk does with a missed release is LATER 353. The room
   * judges the line from its own eyes (A5, LATER 139): the page sends none.
   */
  action(): boolean {
    const t = this.pickAt(this.deps.aim()).target;
    if (!t) return false;
    // Lane SJ R2/R9 (`ACTION_TEAM_GATE_READING`): the mask refuses this seat's word -- the original's press runs nothing
    // (`FUN_00592d50` D:L452008-452012) and the button is the context's (UNAVAILABLE): taken, nothing sent or asked.
    if (!actionTeamAllows(t.record, this.deps.team?.())) return true;
    // `FUN_002b46f0` (D:L452009): a press while the action's program runs, or of a spent one_shot, runs nothing: taken.
    if (this.deps.world()?.actionRefusal(t.action)) return true;
    // Lane SJ R3: a tcm record runs nothing at the press -- it sets the menu's ask (`FUN_00592d50` D:L452013-452014) and
    // the command menu opens on its NODEACTION root (`./tauntMenu`); a row's pick sends (`nodeAction`). Nothing sent here.
    if (t.record.tcm) { this.asked = true; return true; }
    const net = this.deps.net();
    if (!net || net.role !== 'player') return this.deps.offline?.(t.record.valve) ?? false;
    // LATER 305: the eye the pick's aim ray left (the room adds it to its own eyes once it has held it to the camera's locus).
    net.send({ type: 'action', seq: net.lastSeq(), action: t.action, surface: t.surface, ...(t.eye ? { eye: t.eye } : {}) });
    this.last = { action: t.action, sent: true };
    this.predict(t, net.lastSeq(), net.id);                 // P8: the command the event named
    return true;
  }

  /** Lane SJ R3: the tcm press's ask, taken (cleared) by the command menu (`./tauntMenu` `TauntMenuDeps.takeNodeActionAsk`). */
  takeNodeActionAsk(): boolean {
    const asked = this.asked;
    this.asked = false;
    return asked;
  }

  /**
   * Lane SJ R3 (research 174 section 10; reading, pending review): the command menu's NODEACTION root -- the map's root
   * name (`MapMeta.tcmName`) and one row per tcm record, in load order, at most eight, each enabled as `FUN_0022ef10`
   * enables it (`./mapActions` `tcmRows`: the current action under the live ray a tcm record, the team mask, no program
   * running, not a spent one_shot, valve not 99). Null when the map has no tcm record. The live ray is cast only then.
   */
  nodeAction(): NodeActionMenu | null {
    const world = this.deps.world();
    if (!world || !world.meta.actions.some((a) => a.tcm)) return null;
    const current = this.pickAt(this.deps.aim()).current;
    const rows = tcmRows(world.meta.actions, { current, team: this.deps.team?.() ?? null, refusal: (i) => world.actionRefusal(i), valve: (v) => world.valve(v) });
    return {
      root: world.meta.tcmName ?? null,
      rows: rows.map((r) => ({ label: r.label, enabled: r.enabled, key: `nodeaction:${r.action}`, pick: () => { this.pickRow(r.action); } })),
    };
  }

  /**
   * Lane SJ R3: a NODEACTION row picked -- the original runs THAT row's action for the player (`FUN_0022f000`
   * D:L81226-81238: `FUN_002b44e0(action, player, 0)`, anim 0, logged to the net, D:L156845-156855), not the record under
   * the reticle, and never one of type 4 (D:L81235). Here a player's pick is asked of the room through the switches'
   * own request -- `{ type: 'action', seq, action: <the row's index>, surface: <the radio's surface at the pick>, eye }`
   * -- and presented at once as any switch press (P8, `SWITCH_PREDICT_ADAPTATION`). The surface names the radio the
   * reticle names at the pick, from any distance (RADIO_ROW_NO_REACH_READING), so the room holds the row to the same test
   * (match `room.ts` `useAction`: its own re-pick a tcm record). With no player match, `offline` may take it.
   */
  private pickRow(action: number): void {
    const world = this.deps.world(), record = world?.meta.actions[action];
    if (!world || !record || record.typeCode === ACTION_TYPE_CODES['MPBOMB']) return;
    // Lane SJ review S2: the radio resolved AT THE PICK -- the record the reticle names now, a tcm record
    // (`FUN_0022ef10` D:L81192-81194, without reach; the room's same test), its surface and eye what the ray names now;
    // none named (the reticle off the plate, a wall between, its back): nothing sent, and `tcmRows` enabled no row.
    const got = this.pickAt(this.deps.aim()), at = got.at;
    if (!at || !at.record.tcm) return;
    const row = tcmRows(world.meta.actions, { current: got.current, team: this.deps.team?.() ?? null, refusal: (i) => world.actionRefusal(i), valve: (v) => world.valve(v) })
      .find((r) => r.action === action);
    if (!row?.enabled) return;                               // the row's enable now, as the menu draws it (`nodeAction`)
    const net = this.deps.net();
    if (!net || net.role !== 'player') { this.deps.offline?.(record.valve); return; }
    net.send({ type: 'action', seq: net.lastSeq(), action, surface: at.surface, ...(at.eye ? { eye: at.eye } : {}) });
    this.last = { action, sent: true };
    this.predict({ action, record, surface: at.surface, ...(at.eye ? { eye: at.eye } : {}) }, net.lastSeq(), net.id);
  }

  /**
   * P8 (`SWITCH_PREDICT_ADAPTATION`): the press just sent, presented here at once. A gate lever's slide is the gates'
   * (no world run here: its presentation waits for the room's echo, `GATE_LEVER_PRESENT_ADAPTATION`); a crane's swap is
   * the hooks', and its program runs here as the room's `action` event would run it; every other switch's program runs
   * here as that event's presentation run.
   */
  private predict(t: ActionTarget, seq: number, id: number | undefined): void {
    this.settle();
    if (this.deps.gatePress?.(t.action, seq)) return;
    const crane = this.deps.cranePress?.(t.record.valve, seq) ?? false;
    const world = this.deps.world();
    if (this.pending || !world) return;                      // one waits for the room: this one is sent, not predicted
    // Protocol 24 (SCENE_PRESENTATION_JOURNAL_ADAPTATION): an aircraft action starts on the room's echo and its journal, so
    // a refused press never steps the page's route counters.
    if (world.actionHasFlight(t.action)) return;
    const tree = {};                                         // every run this press starts (`WorldState.dropTree`)
    if (!world.executeAction(t.record.valve, false, true, tree)) return;
    this.pending = { action: t.action, seq, crane, covered: false, tree };
    this.played = { action: t.action, by: id ?? -1, ran: true };
  }

  /**
   * P8: the room's word on a pending press from the newest snapshot (`acked`): past the press's command with no echo,
   * or no own body (a dead seat's), the room refused it, and the run is dropped where it stands -- unless another's
   * press of the same action has made it that press's presentation. Called with each HUD sample and each press.
   */
  private settle(): void {
    const p = this.pending;
    if (!p) return;
    const net = this.deps.net();
    if (!net) { this.pending = null; return; }               // the match is gone: nothing will settle it
    if (!net.acked) return;
    const acked = net.acked();
    if (acked !== null && acked <= p.seq) return;            // not decided yet
    this.pending = null;
    if (!p.covered) this.deps.world()?.dropTree(p.tree);
  }

  /**
   * A room's event (`NetClient.on`): an `action` runs that action's program on the page's world as a presentation run
   * (`WorldState.executeAction(valve, false, true)`: its `SOUND`s through the world's sound hook, the common set's effects
   * through its `call` hook -- COMMON_EFFECT_CALL_READING -- no node or valve changed). Anything else is not this page's.
   */
  event(ev: ServerEvent): void {
    if (ev.type !== 'action') return;
    // The second reader's (2) on C85c (`./net/keptEvents` `keptOfPassedRound`): an action kept from a round the world as
    // adopted has passed -- the room's round start since cleared its use (`WorldState.reset`, `FUN_002b5510`
    // D:L157445-157456) and its valves -- folds nothing into the world: no use, no lever valve, no handle.
    if (keptOfPassedRound(ev)) return;
    const world = this.deps.world(), record = world?.meta.actions[ev.action];
    if (!world || !record) return;
    const p = this.pending;
    if (p && p.action === ev.action) {
      const own = this.deps.net()?.id;
      if (own !== undefined && ev.by === own) {
        // P8: this seat's press, presented at the press -- the run playing (or played) is this event's, never run again.
        this.pending = null;
        if (!p.crane) world.markUsed(ev.action);   // the room's `used`: a crane's all round
        return;
      }
      p.covered = true;                                      // another's press of it: the run playing is that one's
    }
    const program = world.program(record.anims[0] ?? '')?.program;
    // JOINER_KEPT_PRESENTATION_READING (`./net/keptEvents`; R2749, the adoption is the welcome; the review's L1): an action
    // the room ran before this page joined -- a radio's strike, a switch, a gate lever -- is folded for its state alone: its
    // use marked (and a lever's valves and handle), its presentation run not started (a direct welcome replays no action;
    // the world it changed is laid as adopted). The original re-sends a joiner each non-zero action valve (`FUN_002b4440`
    // D:L156767: `FUN_002bb5b0` per action, research 92 s1); what its joiner then plays of the action is the untraced
    // `JOIN_SILENT_READING`, read here as silent.
    const kept = replayingKept() || isKeptEvent(ev);
    if (program && isGateLeverProgram(program)) { this.leverEvent(world, record, ev.action, ev.by, program, kept); return; }
    // Protocol 24 (SCENE_PRESENTATION_JOURNAL_ADAPTATION): an aircraft action is laid from the room's journal -- its tree on
    // private valves seeded as the room's run started, the trees already running kept. A kept one is the welcome's: none.
    if (ev.presentation) {
      if (!kept) world.hydratePresentation(ev.presentation, ev.action);
      world.markUsed(ev.action);
      this.played = { action: ev.action, by: ev.by, ran: !kept };
      return;
    }
    this.played = { action: ev.action, by: ev.by, ran: kept ? false : world.executeAction(record.valve, false, true) };
    // Another seat's press marks the use here too (the room's `used`, as this seat's echo does): its prompt gone for all.
    if (!this.deps.isCrane?.(record.valve)) world.markUsed(ev.action);
  }

  /**
   * LATER 307 (`GATE_LEVER_PRESENT_ADAPTATION`; research 174 s5.1, 175 s5.3): the room's taken pull of a gate lever,
   * presented. The valves its program reads but never writes (`set_accessN`) are copied into the page's world from the
   * death it took (the `accessN` destructible whose death executes that action: `SceneHealth.forAction`, spent); its own
   * valves are the world's copy of the room's run. Then the world's presentation run (PF.R26: its `.SWITCH_SMALL` and
   * the leaf's sound, no node or valve changed; the leaf's slide there is no profile stroke and moves nothing), the
   * handles' turns (`gateLever`), and last the run's valve writes copied (`leverValveWrites`). Never marked used: a
   * lever toggles all round and scores nothing (research 174 s5.1).
   */
  private leverEvent(world: WorldState, record: MapAction, action: number, by: number, program: EffectProgram, kept = false): void {
    const written = new Set<string>(), tested = new Set<string>();
    for (const s of program.sequences) {
      for (const op of s.ops) {
        if (op.op === 'valve' && !op.context) written.add(op.valve);
        if (op.op === 'if' || op.op === 'elseif' || op.op === 'while') for (const c of op.conditions ?? []) if (c.kind === 'valve' && !c.context) tested.add(c.valve);
      }
    }
    for (const name of tested) {
      if (written.has(name)) continue;
      const d = world.health.forAction(name);
      if (d) world.setValve(name, world.health.isSpent(d.id) ? 1 : 0);
    }
    const read = (name: string): number => world.valve(name);
    const ran = kept ? false : world.executeAction(record.valve, false, true);   // a kept pull: its state, no presentation
    // L2 (R2749): a kept pull's handles at their end at once -- the gate page asks the kept signal (`GateSet.present`), so
    // it is held for the call even when the pull came to this page after the door's own replay (`isKeptEvent`).
    if (kept) { enterKeptReplay(); try { this.deps.gateLever?.(action, read); } finally { leaveKeptReplay(); } }
    else this.deps.gateLever?.(action, read);
    for (const [name, v] of leverValveWrites(program, record.valve, read)) world.setValve(name, v);
    this.played = { action, by, ran };
  }

  /** For the hook: the target's node and prompt, the last press and the last event played. */
  stats(): { target: string | null; prompt: ActionPrompt | null; last: ActionPage['last']; played: ActionPage['played'] } {
    const t = this.sampled ? this.shown?.target ?? null : this.target();
    return { target: t?.record.node ?? null, prompt: t ? promptOfBitmap(t.record.bitmap) ?? 'action' : null, last: this.last && { ...this.last }, played: this.played && { ...this.played } };
  }
}

function pickLine(detail: ActionRayDetail, reach: string): string {
  return `[action] ${detail.why} hit=${detail.pick?.path ?? '-'} action=${detail.actionPath ?? '-'} opaque=${detail.opaquePath ?? '-'} ${reach}`;
}
