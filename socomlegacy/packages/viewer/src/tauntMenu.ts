import type { PadButton } from './gamepad';
import { TAUNT_DELAY_SECONDS, type TauntChoice } from './taunts';
/** ISO ELF 235bdc,235c78; 235ff8/236088;232240. Readings, research301. */
export const CHAT_HOLD_SECONDS = .3;
export const CHAT_REPEAT_SECONDS = .2;
/**
 * The root rows `FUN_00232bc0` builds for a player, literals of the game's ELF, by root id (the page's numbering: 0-4 as
 * before, SPECTATORS 5); `ROOT_HELP` their help lines (S:0x3e5f00, 0x3e60a0, 0x3e5dd8, 0x3e6250, 0x3e6460, 0x3e63f0).
 */
export const ROOTS = ['TACTICAL ORDERS', 'TAUNTS', 'RADIO', 'TEAMMATES', 'MESSAGES', 'SPECTATORS', 'NODEACTION ROOT'] as const;
export const ROOT_HELP: readonly string[] = [
  'Issue tactical orders to your allies', 'Taunt your enemies', 'Use the radio', 'Teammate controls', 'Send custom text messages', 'Spectator controls',
];
/** SVC-23f: the SPECTATORS root (S:0x3e63e0, D:L83632), its one row VOTE ALL (`./spectatorVote`). */
export const SPECTATORS_ROOT = 5;
/** The roots in the tree's order (D:L83586-83634): TACTICAL ORDERS, TAUNTS, RADIO, TEAMMATES, SPECTATORS, MESSAGES. */
export const ROOT_ORDER: readonly number[] = [0, 1, 2, 3, SPECTATORS_ROOT, 4];
/**
 * Lane SJ R3 (research 174 section 10; reading, pending review): the NODEACTION root, the player tree's FIRST root
 * (`FUN_00232bc0` D:L83577, before TACTICAL ORDERS at D:L83586; its literal NODEACTION ROOT, S:0x3e5e10), with eight
 * child rows NODEACTION 01..08 (D:L83578-83585). Its label is the map's root name when it has one (the text at 0x436500
 * written to the node, D:L83648-83663: `./mapActions` `MAP_ACTION_TCM_CAPTION_READING`), else its own literal; its rows
 * are the map's tcm actions (`./mapActions` `tcmRows`), given by `TauntMenuDeps.nodeAction`. It is drawn only while one
 * of its rows is enabled (`FUN_00231a30` D:L82568-82582: a parent whose rows are all disabled is disabled) -- at a radio.
 * In the player tree only (tree 1; a spectator's tree 2 has none, D:L83641-83645).
 */
export const NODEACTION_ROOT = 6;
/** The player tree's roots in order (`FUN_00232bc0` D:L83577-83639): NODEACTION ROOT, then `ROOT_ORDER`. */
export const PLAYER_TREE_ORDER: readonly number[] = [NODEACTION_ROOT, ...ROOT_ORDER];
/**
 * NODEACTION_HELP_PLACEHOLDER (research 174 section 10): the help line drawn for the NODEACTION root and its rows. The
 * builder binds the root and its rows help literals that name their sources (S:0x3e5e20 for the root, the
 * `mission.rdr` key; S:0x3e5e60 for the rows, the `actions.rdr` `descriptor`; D:L83577-83585), and the fill then writes
 * the root name into both of the root node's texts (`+0x600`, `+0x69c`, D:L83662-83663) and each row's descriptor into
 * both of its texts (D:L84501-84504); which of the two texts the help bar draws is not traced, so the port draws the
 * label as the help line. What settles it: the widget at `+0x69c` traced to the help bar, or a capture of the menu open
 * at a radio with its help line read.
 */
export const NODEACTION_HELP_PLACEHOLDER = 'the label' as const;
/**
 * TCM_DISABLED_ROW_SOUND_PLACEHOLDER (research 174 section 10): a disabled NODEACTION row chosen calls `FUN_005ead70` on
 * the sound object `DAT_00413008` names (`FUN_0022f000` D:L81241-81245, reached when a node's `+0x738` is 1:
 * D:L83847-83853). The port draws no disabled row (`FUN_00230870` D:L82151), so no path reaches it, and which sound that
 * object plays is not read: silent. What settles it: the object `DAT_00413008` names read, or a capture of a disabled
 * row chosen by its name.
 */
export const TCM_DISABLED_ROW_SOUND_PLACEHOLDER = 'silent' as const;
/**
 * RADIO_ASK_KEPT_READING (LANE SJ-CARRY round 7; research 174 section 10.6; reading, pending review): the tcm press's ask
 * (`DAT_004365dc` bit 0x4) is set only by the press (`FUN_00592d50` D:L452014) and cleared only by its reader
 * (`FUN_002359a0` D:L84265), which runs only in the menu's idle state with the timers out (`FUN_002360d0`
 * D:L84402-84417, D:L84222-84223). So every frame that does not run the reader keeps it: the menu open, a close hold or
 * the shared timer, another screen over the menu (the inventory, the ARMORY, WEAPON EXCHANGE, the loading hold), the
 * round's screens (MPExitState alone ticked, `FUN_002ce9e0` D:L171877-171888), a dropped connection. The page reads it
 * on the first idle frame the menu is allowed (`TauntMenuDeps.commandReady`, the talk input's). Cleared besides only at
 * the match's end -- its part disposed or its map's data dropped (`./matchTaunts`) -- the port's own housekeeping: a
 * match's teardown has no original. Not captured.
 */
export const RADIO_ASK_KEPT_READING = 'the ask kept through every frame its reader does not run; cleared by the reader or at the match end' as const;
/**
 * AD-11 (web sprint 40, C47; research 227 §2.10): an online spectator's tree, RADIO alone -- `FUN_001fa360` builds tree 2
 * for the page a spectator online (D:L57441-57444) and `FUN_00232bc0`'s branch 2 makes RADIO > RADIO ONOFF only
 * (D:L83641-83645). (D:L57445-57446 force tree 1 while `DAT_00408e50` is set; nothing in the decompilation writes it, and
 * the ELF holds it in the BSS: research 227 §2.10.)
 */
export const SPECTATOR_ROOT_ORDER: readonly number[] = [2];
/** The TAUNTS root (its rows are the menu's own: CHARACTER TAUNT and the five). */
const TAUNTS_ROOT = 1;
/** The TEAMMATES root. */
const TEAMMATES_ROOT = 3;
/**
 * AD-10 (web sprint 40, C86; research 227 §2.9): the page's role as the roots' enable callbacks read it -- a living
 * actor (`+0xe1` bit 4) and an online spectator (`FUN_002c2fa0`). The page's menu is the online round's only.
 */
export interface ChatRole { alive: boolean; spectator: boolean }
/** A living player's role: what a menu given no `role` reads (its roots as before AD-10). */
const LIVING: ChatRole = { alive: true, spectator: false };
/**
 * CHAT_COMMAND_GROUP_READING: TACTICAL ORDERS' and MESSAGES' enable (`FUN_002301e0` D:L81879-81883) asks, besides a
 * living actor, that the command group 0x1f exists (`FUN_005ef2f0` D:L502133-502147, the list at `DAT_0044d5b8` by its
 * `+0x58`); who makes that group online is not read, so the page takes it present for every seat, as it did before
 * AD-10 for the living. [reading]
 */
export const CHAT_COMMAND_GROUP_READING = 'present' as const;
/**
 * Each root's enable callback as `FUN_002344e0` binds it (`FUN_002306e0(tree, label, action, arg, enable, arg)`), by
 * root id: TACTICAL ORDERS (D:L83766) and MESSAGES (D:L83781) `FUN_002301e0` with the group 0x1f, 'command'; TAUNTS
 * (D:L83774) and RADIO (D:L83787) `FUN_0022f810`, 'actor'; TEAMMATES (D:L83793) and SPECTATORS (D:L83794) none, null --
 * drawn by their rows alone; NODEACTION ROOT (D:L83757) `FUN_0022f810` too, 'actor' (lane SJ R3; was "not in the port",
 * research 227 §2.9).
 */
const ROOT_ENABLE: readonly ('command' | 'actor' | null)[] = ['command', 'actor', 'actor', null, 'command', null, 'actor'];
/**
 * Whether a root's enable callback enables it for `role` (`FUN_00231a30` D:L82546-82556 calls it with the page's actor,
 * `FUN_002b3580`): 'actor' is `FUN_0022f810` (D:L81519-81527: a living actor, else an online spectator); 'command' is
 * `FUN_002301e0` (D:L81879-81883: the group and a living actor); a root with none is enabled.
 */
export function rootEnabled(root: number, role: ChatRole): boolean {
  const enable = ROOT_ENABLE[root] ?? null;
  if (enable === 'actor') return role.alive || role.spectator;
  if (enable === 'command') return role.alive && CHAT_COMMAND_GROUP_READING === 'present';
  return true;
}
/**
 * A row of another root (`./matchChat`, research 302 §3): its label and help line; a submenu (`children`), a send
 * (`action`, once a node per `TAUNT_DELAY_SECONDS`, keyed by `key`), or a parked row (`unsupported`: nothing happens).
 */
export interface ChatEntry { label: string; help: string; children?: ChatEntry[]; action?: () => void; unsupported?: string; key?: string }
/**
 * Lane SJ R3: a NODEACTION row as the page gives it (`./actionPage` `ActionPage.nodeAction`): its label (the action's
 * descriptor), its enable (`./mapActions` `tcmRows`), its once-a-node key and its pick (`FUN_0022f000`: the row's own
 * action run for the player).
 */
export interface NodeActionRow { label: string; enabled: boolean; key: string; pick(): void }
/** Lane SJ R3: the map's NODEACTION root: its name (null: the root keeps its literal) and its rows, in order. */
export interface NodeActionMenu { root: string | null; rows: readonly NodeActionRow[] }
export interface TauntMenuDeps {
  send(choice: TauntChoice): void; custom(): readonly string[]; sound(name: string): void; unsupported(name: string): void;
  /** The rows of a root other than TAUNTS; none (or absent) leaves that root parked. */
  entries?(root: number): ChatEntry[];
  /**
   * The preset's TeamCommand button (action 11, research 197 §2; Goldeneye's is Square, `../voice/talkInput`); read
   * each frame. Absent, Circle (the Default preset's).
   */
  teamCommand?: PadButton;
  /** AD-10: the page's role, read for the roots drawn (`rootEnabled`); absent, a living player's. */
  role?(): ChatRole;
  /** Lane SJ R3: the map's NODEACTION root and rows (null or absent: the map has no tcm action, the root is not drawn). */
  nodeAction?(): NodeActionMenu | null;
  /**
   * Lane SJ R3: the tcm press's ask (`DAT_004365dc` bit 2, set by `FUN_00592d50` D:L452013-452014), taken (cleared) when
   * read; the menu reads it only while closed (idle, state 4: `FUN_002360d0` D:L84402-84417) and once its close hold is
   * out, as `FUN_002359a0` reads the flag only with the timer out (D:L84222-84223), so an ask made while the menu is open
   * or inside the hold waits (LANE SJ-CARRY round 6).
   */
  takeNodeActionAsk?(): boolean;
  /**
   * LANE SJ-CARRY round 5 (reading, pending review): whether the original's ask reader runs this frame. `FUN_002360d0`
   * calls `FUN_002359a0` only in the menu's idle state 4 (D:L84415-84416; route A's talk is state 5, D:L84418-84436),
   * and that reads the ask only with the SHARED TeamCommand timer +0xdb4 out (D:L84222-84223), which a menu's close and
   * a talk's end both set; the flag is cleared only inside that branch (D:L84265), so an ask made meanwhile is kept.
   * Given by `./voice/talkInput` (its `lockUntil` and route A's talk); absent, only the menu's own close hold counts.
   */
  commandReady?(now: number): boolean;
}
/** A column of another root's rows as drawn (`./tauntLayout`). */
export interface ChatColumn { rows: { label: string; help: string; arrow: boolean }[]; selected: number }
/** Original TCM navigation (research 301 §3, 302 §3): TAUNTS' rows, the other roots' from `entries`. */
export class TauntMenu {
  private open = false;
  private depth = 0;
  private root = 0;
  private row = 0;
  private last = new Set<PadButton>();
  private circleAt: number | null = null;
  private voiceHeld = false;
  private nextRepeat = 0;
  private reopenAt = 0;
  private nextSend = Array<number>(6).fill(0);
  /** Another root's open columns, and the row each parent column left selected. */
  private branch: ChatEntry[][] = [];
  private parents: number[] = [];
  private branchSend = new Map<string, number>();
  /** AD-10: opened with the cursor on a root not drawn (a dead player's empty TEAMMATES): closed on the next frame. */
  private openedHidden = false;
  constructor(private readonly deps: TauntMenuDeps) {}
  isOpen(): boolean { return this.open; }
  state(): { open: boolean; root: number; row: number; depth: number; nextSend: number; cooldowns: number[]; voiceHeld: boolean; columns: ChatColumn[]; roots: number[]; nodeActionLabel?: string } {
    const columns = this.root === TAUNTS_ROOT ? [] : this.branch.map((rows, i) => ({
      rows: rows.map((r) => ({ label: r.label, help: r.help, arrow: !!r.children })), selected: this.parents[i] ?? this.row,
    }));
    return { open: this.open, root: this.root, row: this.row, depth: this.depth, nextSend: this.nextSend[this.row]!, cooldowns: [...this.nextSend], voiceHeld: this.voiceHeld, columns, roots: this.roots(), nodeActionLabel: this.nodeActionLabel() };
  }
  /** Lane SJ R3: the NODEACTION root's label -- the map's root name, else the node's literal (D:L83648-83651 skip the rewrite). */
  private nodeActionLabel(): string { return this.deps.nodeAction?.()?.root || ROOTS[NODEACTION_ROOT]; }
  /**
   * Lane SJ R3: the NODEACTION root's drawn rows -- its enabled ones in order (a disabled node is not drawn, `FUN_00230870`
   * D:L82151; `TCM_DISABLED_ROW_SOUND_PLACEHOLDER`), each its label for the help line (`NODEACTION_HELP_PLACEHOLDER`).
   */
  private nodeRows(): ChatEntry[] {
    return (this.deps.nodeAction?.()?.rows ?? []).filter((r) => r.enabled).map((r) => ({ label: r.label, help: r.label, key: r.key, action: () => { r.pick(); } }));
  }
  /** A root's rows: NODEACTION's from the page's node actions, the others' from `entries`. */
  private rowsOf(root: number): ChatEntry[] { return root === NODEACTION_ROOT ? this.nodeRows() : this.deps.entries?.(root) ?? []; }
  /**
   * The roots drawn, in the tree's order (a disabled node is not drawn, `FUN_00230870` D:L82151). AD-10: a root whose
   * enable callback refuses the page's role is not drawn (`rootEnabled`: a dead player's TACTICAL ORDERS, TAUNTS, RADIO
   * and MESSAGES); TEAMMATES and SPECTATORS, which carry no callback, only while their rows are there -- a parent whose
   * rows are all disabled is disabled (`FUN_00231a30` D:L82568-82582): no teammate (`FUN_0022f6e0` D:L81486-81507), no
   * spectator (`FUN_0022f210` D:L81293-81313). The other roots always give rows in the original once enabled; parked
   * here, one stays drawn and does nothing (research 301 §3, 302 §3). AD-11: an online spectator's tree is RADIO alone
   * (`SPECTATOR_ROOT_ORDER`), enabled for him by `FUN_0022f810`'s spectator branch.
   */
  private roots(): number[] {
    const role = this.deps.role?.() ?? LIVING;
    // Lane SJ R3: NODEACTION ROOT, drawn while one of its rows is enabled (`FUN_00231a30` D:L82568-82582).
    return this.tree(role).filter((r) => rootEnabled(r, role)
      && (r === NODEACTION_ROOT ? this.nodeRows().length > 0 : ROOT_ENABLE[r] !== null || (this.deps.entries?.(r).length ?? 0) > 0));
  }
  /** The role's tree (`FUN_001fa360` D:L57441-57448): an online spectator's, tree 2; a player's, tree 1 (NODEACTION first). */
  private tree(role: ChatRole): readonly number[] { return role.spectator ? SPECTATOR_ROOT_ORDER : PLAYER_TREE_ORDER; }
  /**
   * The root the cursor opens on (`FUN_00235440` D:L83998-83999 -> `FUN_00235560` D:L84027-84049): the first in the
   * tree's order that is enabled, or that carries no enable callback even if disabled (D:L84036-84038) -- for a living
   * player TACTICAL ORDERS, for a dead one TEAMMATES, drawn or not, for a spectator RADIO.
   */
  private openRoot(roots: readonly number[]): number {
    const tree = this.tree(this.deps.role?.() ?? LIVING);
    return tree.find((r) => roots.includes(r) || ROOT_ENABLE[r] === null) ?? tree[0] ?? TEAMMATES_ROOT;
  }
  /**
   * The TCM closes when the node it is on is disabled: `FUN_00231690`'s open state (case 1, D:L82464-82470) finds the
   * node the cursor is on (`FUN_00236b20`) disabled and calls `FUN_00232890(+0xdb8, 0)` then `FUN_00235300(.., 0)` --
   * the pair Triangle at the top closes the menu with (D:L84334-84336); `FUN_00235300` with 0 sets +0x750 to 3, the
   * closing state (D:L83949-83954). Here as the page's Triangle at the top: closed, its reopening held off
   * `CHAT_HOLD_SECONDS`. Two cases: on a root with no enable callback (SPECTATORS, TEAMMATES), or in it, when it stops
   * being drawn (SVC-23f: the last spectator gone; AD-10: the last teammate gone) -- the port reads its roots live, where
   * the original reads them once at the opening (`FUN_00231a30`'s one caller, D:L83998; research 227 §2.9); and AD-10's,
   * a menu opened on a root not drawn (a dead player with no teammate opens on TEAMMATES), closed the frame after (the
   * original's after its opening, state 0, which the port does not draw).
   */
  private settle(now: number): void {
    if (!this.openedHidden && (ROOT_ENABLE[this.root] !== null || this.roots().includes(this.root))) return;
    this.reset(); this.reopenAt = now + CHAT_HOLD_SECONDS;
  }
  reset(): void { this.open = false; this.depth = 0; this.circleAt = null; this.voiceHeld = false; this.branch = []; this.parents = []; this.openedHidden = false; }
  /** A send made: the menu closed, its reopening held off as Circle's release would. */
  private sent(now: number): void { this.deps.sound('.TCM_SELECT'); this.reset(); this.reopenAt = now + CHAT_HOLD_SECONDS; }
  /**
   * Entering the root the cursor is on, as Cross at the top enters it (`FUN_002303e0`, called at D:L84363): its rows
   * shown, the first selected, the select sound (`FUN_00232890(.., 1)`, D:L81962); a parked root says so and stays.
   */
  private enter(): void {
    if (this.root === TAUNTS_ROOT) { this.depth = 1; this.row = 0; this.deps.sound('.TCM_SELECT'); return; }
    const entries = this.rowsOf(this.root);
    if (entries.length) { this.depth = 1; this.row = 0; this.branch = [entries]; this.parents = []; this.deps.sound('.TCM_SELECT'); }
    else this.deps.unsupported(ROOTS[this.root]!);
  }
  /**
   * Lane SJ R3 (reading, pending review): the tcm press's ask, as the command menu's tick takes `DAT_004365dc` bit 2
   * (`FUN_002359a0` D:L84223-84265): the menu opened (`FUN_00235440`), the cursor put on the root whose text is the
   * map's root name (D:L84240-84261: NODEACTION ROOT), that root entered (`FUN_002303e0`, D:L84262-84263), the flag
   * cleared (D:L84265). The capture SUJO-RADIO-r0004 (as reported) shows it: CALL AIRSTRIKE open on its two rows, the
   * cursor on the first. With the root not drawn (no row enabled), the cursor stays where the opening put it, as the
   * original's search leaves it (D:L84259), and that root is entered.
   */
  private openNodeAction(): void {
    const roots = this.roots();
    this.reset();
    this.open = true; this.depth = 0; this.row = 0;
    this.root = roots.includes(NODEACTION_ROOT) ? NODEACTION_ROOT : this.openRoot(roots);
    this.openedHidden = !roots.includes(this.root);
    if (!this.openedHidden) this.enter();
  }
  frame(now: number, held: ReadonlySet<PadButton>, allowed: boolean): boolean {
    const pressed = (b: PadButton): boolean => held.has(b) && !this.last.has(b);
    const released = (b: PadButton): boolean => !held.has(b) && this.last.has(b);
    const wasOpen = this.open;
    // A refused gate (another screen over the menu, no match) closes the menu. LANE SJ-CARRY round 7
    // (`RADIO_ASK_KEPT_READING`): the tcm press's ask is NOT read here, so it is kept -- its bit is cleared only by its
    // reader (`FUN_002359a0` D:L84265) -- and taken on the first allowed idle frame. Was (lane SJ R3): dropped here.
    if (!allowed) { this.reset(); this.last = new Set(held); return wasOpen; }
    // Lane SJ R3: the tcm press's ask, taken once the close hold is out (`FUN_002359a0` D:L84222-84223); LANE SJ-CARRY
    // round 5: and once the shared TeamCommand timer is out and no talk runs (`commandReady`), else kept pending; round 6:
    // and only while the menu is idle (closed) -- `FUN_002360d0` runs that reader in its state 4 alone (D:L84402-84417) and
    // the ask is cleared only there (D:L84265), so an open menu is left as it is and the ask waits.
    if (!this.open && now >= this.reopenAt && (this.deps.commandReady?.(now) ?? true) && this.deps.takeNodeActionAsk?.()) this.openNodeAction();
    if (this.open) this.settle(now);
    const team = this.deps.teamCommand ?? 'Circle';
    if (!this.open) {
      if (pressed(team) && now >= this.reopenAt) { this.circleAt = now; this.voiceHeld = false; }
      if (held.has(team) && this.circleAt !== null && now - this.circleAt > CHAT_HOLD_SECONDS) this.voiceHeld = true;
      if (released(team) && this.circleAt !== null) {
        if (!this.voiceHeld && now - this.circleAt <= CHAT_HOLD_SECONDS) {
          // AD-10: the roots read for the page's role at the opening (`FUN_00231a30` D:L83998), the cursor on its root.
          const roots = this.roots();
          this.open = true; this.depth = 0; this.root = this.openRoot(roots); this.row = 0; this.openedHidden = !roots.includes(this.root);
        }
        this.circleAt = null; this.voiceHeld = false;
      }
    } else if (now < this.nextRepeat) {
      // Native menu db4 blocks all menu actions until the navigation delay expires.
    } else if (released('Triangle')) {
      if (this.depth) {
        this.depth--;
        if (this.root !== TAUNTS_ROOT) { this.branch.pop(); this.row = this.parents.pop() ?? 0; }
      } else { this.reset(); this.reopenAt = now + CHAT_HOLD_SECONDS; }
    } else if (pressed('Cross') || pressed(team)) {
      if (!this.depth) {
        this.enter();
      } else if (this.root !== TAUNTS_ROOT) {
        const entry = this.branch.at(-1)?.[this.row];
        const key = entry ? entry.key ?? entry.label : '';
        if (entry?.children?.length) { this.parents.push(this.row); this.branch.push(entry.children); this.depth++; this.row = 0; this.deps.sound('.TCM_SELECT'); }
        else if (entry?.unsupported) this.deps.unsupported(entry.unsupported);
        else if (entry?.action && now >= (this.branchSend.get(key) ?? 0)) {
          entry.action(); this.branchSend.set(key, now + TAUNT_DELAY_SECONDS); this.sent(now);
        }
      } else if (now >= this.nextSend[this.row]!) {
        const text = this.deps.custom()[this.row - 1] ?? '';
        if (this.row === 0 || text.length) {
          this.deps.send(this.row === 0 ? { kind: 'vocal' } : { kind: 'custom', slot: this.row - 1, text });
          this.nextSend[this.row] = now + TAUNT_DELAY_SECONDS; this.sent(now);
        }
      }
    } else {
      const direction = held.has('Down') ? 'Down' : held.has('Up') ? 'Up' : null;
      if (direction && (pressed(direction) || now >= this.nextRepeat)) {
        const roots = this.roots();
        const count = !this.depth ? roots.length : this.root === TAUNTS_ROOT ? 6 : this.branch.at(-1)!.length;
        const delta = direction === 'Down' ? 1 : -1;
        // AD-10: no root drawn (a dead player's last teammate gone while it is open): the column has nothing to walk.
        if (count) {
          if (this.depth) this.row = (this.row + delta + count) % count;
          else this.root = roots[(roots.indexOf(this.root) + delta + count) % count]!;
          this.nextRepeat = now + CHAT_REPEAT_SECONDS; this.deps.sound('.TCM_SLIDE');
        }
      }
    }
    this.last = new Set(held);
    return wasOpen || this.open;
  }
}
