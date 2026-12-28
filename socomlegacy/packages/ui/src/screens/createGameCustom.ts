import { uiCommandFold, type UiBindingGate, type UiNodeRewrite } from '../uiCommands';
import { NODE_OP_BASE } from '../widgets/host';
import type { ZAnimUiCommand } from '../zanimRuntime';
import { CREATE_GAME } from './createGameCommands';

/**
 * CREATE-GAME-CUSTOM (the screen's half of ROOM-BANS; the rules are the viewer's `roomBans.ts`, `ROOM_BANS_ADAPTATION`):
 * a browser adaptation with no original. CREATE GAME's EQUIPMENT row turns through the original's five values (none,
 * pistols, shotguns, snipers, no bombs: `SetEQ_limit_valve`, research 362) and then CUSTOM, which opens the page's
 * panel (`open`): the items banned and the lethal-grenade limit. CUSTOM is EQlimit 0 -- no preset -- with the list sent
 * beside CreateGame1's fields (`CreateGameRequest.bans`), never inside them. While CUSTOM holds, X on the row opens the
 * panel again in place of the turn; the panel answering nothing banned at DEFAULT (9) ends CUSTOM, and so does RESTORE
 * DEFAULTS. The original's scripts re-caption the row from EQlimit at every row's press, so the row's caption is
 * rewritten on its way to the node (`UiCommandHost.setNodeRewrite`) while CUSTOM holds. Every other row is the
 * original's.
 */
export const CREATE_GAME_CUSTOM_ADAPTATION = 'EQUIPMENT: none, pistols, shotguns, snipers, no bombs, then CUSTOM (a ban list and a grenade limit beside CreateGame1)' as const;
/** The gate's and the rewrite's name in the host. */
export const CREATE_GAME_CUSTOM_GATE = 'create-game-custom';
/** The row, its value's text and its scripts (`dlgCreateGame.rdr`). */
export const EQUIPMENT_ROW = 'Eq_limit';
export const EQUIPMENT_TEXT = 'EQ_limitsDesc';
const EQUIPMENT_NEXT = 'SetEQ_limit_valve', EQUIPMENT_HELP = 'EL_btnAct', RESTORE_DEFAULTS = 'SetDefaultStatus';
/** EQlimit's last preset before the row wraps to 0: No Bombs (research 362). */
export const EQUIPMENT_LAST_PRESET = 4;
/** The grenade limit with nothing chosen: today's 9 (three slots of three). */
export const CUSTOM_GRENADES_DEFAULT = 9;
/** The help line on the row while CUSTOM holds ('¦' is the original's lead-in glyph of every help line). */
export const CUSTOM_HELP = '¦ Edit the banned items and the grenade limit.';

export interface CustomEquipment { readonly items: readonly number[]; readonly grenades: number }

/**
 * The row's text while CUSTOM holds: in the row's own case (the original's 'Pistols only', 'No Bombs') and short enough
 * for the value's box, which ends where the PLAY LIST starts -- what is set alone ('13 bans, 6 nades'), no 'Custom: '
 * before it (that ran past the box; the playtest, 2026-12-15; its width is checked in the disc's font by the test).
 */
export function customCaption(c: CustomEquipment): string {
  const n = c.items.length, parts: string[] = [];
  if (n > 0) parts.push(`${n} ban${n === 1 ? '' : 's'}`);
  if (c.grenades !== CUSTOM_GRENADES_DEFAULT) parts.push(`${c.grenades} nades`);
  return parts.length > 0 ? parts.join(', ') : 'Custom: nothing set';
}

export interface CreateGameCustomOptions {
  valve(name: string): number | undefined;
  /** The dialog on screen (the shell's current name). */
  dialog(): string | null;
  /** A node command straight to the built dialog (`DialogParts.nodeCommand`), past the host's rewrites. */
  node(cmd: ZAnimUiCommand): unknown;
  /** Open the page's panel on the list as it stands; its answer comes back through `set`. */
  open(c: CustomEquipment): void;
}

/** The node op `Caption` (op 1; a script's node commands carry the op, not the name). */
const CAPTION_OP = NODE_OP_BASE + 1;
const caption = (node: string, text: string): ZAnimUiCommand => ({
  anim: CREATE_GAME_CUSTOM_GATE, sequence: CREATE_GAME_CUSTOM_GATE, nodeIndex: 1, node, opcodeByte: CAPTION_OP,
  fn: 'Caption', arg: text, loc: 0, bytes: new Uint8Array(0x10),
});

export class CreateGameCustom {
  private on = false;
  private items: number[] = [];
  private grenades = CUSTOM_GRENADES_DEFAULT;
  /** The scripts' last caption of the row, put back when CUSTOM ends. */
  private original: ZAnimUiCommand | null = null;

  constructor(private readonly o: CreateGameCustomOptions) {}

  custom(): boolean { return this.on; }

  current(): CustomEquipment { return { items: [...this.items], grenades: this.grenades }; }

  /** The request's bans: only while CUSTOM holds something. */
  bans(): CustomEquipment | null {
    return this.on && (this.items.length > 0 || this.grenades !== CUSTOM_GRENADES_DEFAULT) ? this.current() : null;
  }

  /** The panel's answer: CUSTOM kept while it holds something, else ended. */
  set(c: CustomEquipment): void {
    this.items = [...new Set(c.items)].sort((a, b) => a - b);
    this.grenades = c.grenades;
    if (this.items.length === 0 && this.grenades === CUSTOM_GRENADES_DEFAULT) { this.end(); return; }
    this.on = true;
    if (this.here()) this.o.node(caption(EQUIPMENT_TEXT, customCaption(this.current())));
  }

  private end(): void {
    if (!this.on) return;
    this.on = false;
    if (this.here() && this.original) this.o.node(this.original);
  }

  private here(): boolean {
    const d = this.o.dialog();
    return d !== null && uiCommandFold(d) === uiCommandFold(CREATE_GAME);
  }

  /** The host's rewrite: the row's caption, while CUSTOM holds, is CUSTOM's. */
  readonly rewrite: UiNodeRewrite = (cmd) => {
    if (cmd.opcodeByte !== CAPTION_OP || cmd.node === null || uiCommandFold(cmd.node) !== uiCommandFold(EQUIPMENT_TEXT) || !this.here()) return cmd;
    if (cmd.anim !== CREATE_GAME_CUSTOM_GATE) this.original = cmd;
    return this.on ? { ...cmd, arg: customCaption(this.current()), loc: 0 } : cmd;
  };

  /** The host's binding gate: the row's X past No Bombs, X on CUSTOM, its help line, RESTORE DEFAULTS. */
  readonly gate: UiBindingGate = (b) => {
    if (uiCommandFold(b.dialog) !== uiCommandFold(CREATE_GAME)) return false;
    if (b.animation === EQUIPMENT_NEXT) {
      if (this.on) { this.o.open(this.current()); return true; }
      if ((this.o.valve('EQlimit') ?? 0) !== EQUIPMENT_LAST_PRESET) return false;
      this.on = true;                                  // the script turns EQlimit to 0; its caption comes back CUSTOM's
      this.o.node(caption('DescriptionText', CUSTOM_HELP));
      this.o.open(this.current());
      return false;
    }
    if (b.animation === EQUIPMENT_HELP && this.on) { this.o.node(caption('DescriptionText', CUSTOM_HELP)); return true; }
    if (b.animation === RESTORE_DEFAULTS) { this.on = false; this.items = []; this.grenades = CUSTOM_GRENADES_DEFAULT; }
    return false;
  };
}
