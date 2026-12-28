import { EMPTY_ITEM, menuValves, pick as pickItem, replayPicks, selectable, slotLocked, type Loadout, type Pick, type Remembered } from '@s2u/scene';
import { STICK_FIRE, STICK_REARM } from '@s2u/ui';
import type { HudQuad, HudTri } from './hud';
import { textWidth } from './hudFont';
import { PAD_BUTTON, PAD_PRESS, type GamepadLike, type PadButton } from './gamepad';
import {
  INVENTORY_COLUMN, INVENTORY_MENU_KEYS_READING, INVENTORY_TAG, INVENTORY_WORDS, QUICK_SLOT_MAX, QUICK_SLOTS_PRESET_ADAPTATION,
  type InventoryMenu,
} from './inventoryMenu';
import { LEFT_DEAD_ZONE, moveStick } from './moveStick';
import {
  drawWeaponSelect, exchangeFrameNarrow, FADE_MAX, LIST_LAYOUT, menuInputOfKey, menuInputOfPad, MenuPulses, PICKER_LAYOUT, promptLines, WEAPON_SELECT_KEY_READING, weaponSelectLayout,
  type PromptInfo, type WeaponSelectLayout, type WsText,
} from './weaponSelect';
import {
  canOpen, closedMenu, reset, step, stepSlot, type MenuContext, type MenuInput, type MenuState,
} from './weaponSelectState';

/**
 * WEAPON EXCHANGE in the match (web sprint 4, M8's wiring; research 94 part 2): the pure menu (`./weaponSelectState`)
 * and its drawing (`./weaponSelect`) held for the page -- the gate, the three ways in, the keys and the pad inside, the
 * taps, the confirms handed on, the room's answer shown, the round's reset.
 *
 * - **The gate** (§B2, `FUN_001f7ff0` L56648-56661, tick L89369-89374): the menu opens only in the match (the page's own
 *   room or a server: `&nomatch`'s free walk has none), dead (a ghost too), the camera on oneself, not a spectator
 *   (`canOpen`) -- or on a teammate, the owner's adaptation (`SPECTATE_KIT_CHANGE_OWNER`, OT.R120). The ways in are
 *   the pad's R2 (`Inventory`, the Default config), the PC key `I` (`WEAPON_SELECT_KEY_READING`) and the touch button
 *   shown while the prompt is (`WEAPON_SELECT_TOUCH_READING`).
 * - **Inside** (§B3): the keys per `menuInputOfKey` (`WEAPON_SELECT_MENU_KEYS_READING`), the pad per `menuInputOfPad`,
 *   each a just-pressed edge. While the menu is open the controller's HUD mode is 1 (`FUN_00597740(ctrl, 1, 0)`
 *   L88370): the respawn press and the spectator camera's buttons do nothing (`FUN_00592560` L451673-451675,
 *   `FUN_00295260` L139475), and so the page takes every key and button from the game while it is open -- the dead's
 *   teammate cycle included (`DEAD_CYCLE_WHILE_MENU_READING`, `./netPage`).
 * - **A confirm** (S4, `FUN_0023e5e0`): the pick is handed to the page (`confirm`), which sends the side's list as the
 *   `loadout` request (protocol 7; `./netPage`, `./loadout`); the room's answer -- the kit it will spawn the player
 *   with -- is what the menu then shows (`answer`).
 * - **The round's reset** (S8, `FUN_002a7d40` -> `FUN_001fb790` -> `FUN_00240d50`): the menu closes over the kit the
 *   spawn took (`reset`); an unconfirmed pick is lost.
 * - The menu is silent (R94.3, `WEAPON_SELECT_SOUND_READING`).
 */

/** Where the page stands for the gate (`canOpen`'s four answers). */
export interface MatchGate { inMatch: boolean; alive: boolean; cameraOnSelf: boolean; spectator: boolean }

export interface WeaponExchangeDeps {
  /** Seconds, the menu's own clock (its fades and pulses). */
  clock: () => number;
  /** The kit the menu opens on: the type's as it stands (`FUN_0023e370` reads `character+0x540`) -- the pick held, else its own. */
  opensOn: () => Loadout;
  /** A confirm (S4): the slot and the item put in it. */
  confirm: (pick: Pick) => void;
  /**
   * R4P-221: the remembered put-back pair the kit it opens on holds -- the one the side's list leaves, replayed from the
   * type's kit as the room replays it (scene `replayPicks`), so the page's kit and the room's agree. Absent: none.
   */
  remembered?: () => Remembered | undefined;
  /**
   * QSP-3 (`QUICK_SLOTS_PRESET_ADAPTATION`, a browser adaptation): the player's OWN quick slots (the R2 inventory's
   * `binds` / `assign`), whatever the camera watches (OT.R120), read at each press and each draw; absent or null, the
   * menu's L1 / L2 and Page Up / Page Down do nothing and no tag is drawn.
   */
  quick?: () => ExchangeQuickSlots | null;
  /**
   * QSP.R5's stale cue: the body's kit now (`PlayerLoadout.loadout`); absent, or undefined (no body yet: a late joiner
   * before his first spawn, R832), only an emptied slot is stale.
   */
  body?: () => Loadout | undefined;
  /** The switch, for a test; absent, `QUICK_SLOTS_PRESET_ADAPTATION`. */
  quickOn?: boolean;
}

/** The player's own quick slots as WEAPON EXCHANGE reaches them: the R2 inventory's pair and its checked setter. */
export type ExchangeQuickSlots = { binds: InventoryMenu['binds']; assign: InventoryMenu['assign'] };   // not `Pick<>`: this file's `Pick` is @s2u/scene's

/**
 * QSP-3 -- a browser adaptation on the owner's word (QSP.R1, Scotho, 2026-12-05, seat redotcom-b1; plan
 * `docs/plans/2026-12-05-quick-slots-preset.md`), behind `QUICK_SLOTS_PRESET_ADAPTATION`. The original's WEAPON
 * EXCHANGE never reads L1 or L2 (`./weaponSelect` `WEAPON_SELECT_PAD`) and draws no quick tags; its quick slots are set
 * only in the alive R2 menu (`FUN_0021bda0` D:L72629-72660). Here, while it is open, L1 / L2 -- and on the keys Page Up /
 * Page Down, as the R2 menu's own (`INVENTORY_MENU_KEYS_READING`) -- put the highlighted slot (the list's row, or the
 * slot the picker edits) on that shoulder through the player's own `assign`: the live pair (QSP.R3), the other
 * shoulder's slot refused and never swapped (QSP.R4), silently (R94.3, `WEAPON_SELECT_SOUND_READING`). Nothing else of
 * the menu moves for the press (VC-9). The rows draw the R2 menu's tags (QSP.R5).
 */
const QUICK_PAD: Readonly<Partial<Record<PadButton, 'l1' | 'l2'>>> = { L1: 'l1', L2: 'l2' };
/** The R2 menu's Page Up / Page Down (`INVENTORY_MENU_KEYS_READING`), its L1 / L2 on the keys. */
const QUICK_KEYS: Readonly<Record<string, 'l1' | 'l2'>> = Object.fromEntries(
  Object.entries(INVENTORY_MENU_KEYS_READING).filter((e): e is [string, 'l1' | 'l2'] => e[1] === 'l1' || e[1] === 'l2'),
);

/**
 * QUICK_TAG_EXCHANGE_PLACE_ADAPTATION (QSP.R5; a browser adaptation, no original -- the original never draws the tags on
 * this list): a tag's pen on its row, right-aligned to `right` on the row's baseline (`LIST_LAYOUT.rows`). `right`
 * stands as far inside the row's bar (x -10 .. 160, `LIST_LAYOUT.bar`) as the R2 menu's tag stands inside its column
 * (right-aligned to x 148 in the column 0 .. 160, `INVENTORY_WORDS.right` / `INVENTORY_COLUMN`): 12 in, x 148. The
 * names start at x 12 (`LIST_LAYOUT.rows.x`), so a name up to about 86 units wide at 0.9 is clear of a 50-unit tag.
 * On a row that draws a tag, a longer name (the equipment rows': "DOUBLE AMMO LOAD" runs to x 146) is CUT, its glyphs
 * past `nameGap` units short of the tag's left edge dropped, no plate under the tag: the controller's taste ruling on
 * the product track (R824 (9), for the owner's look; review QSP-3 F2). An untagged row, or the switch off, is whole.
 */
export const QUICK_TAG_EXCHANGE_PLACE_ADAPTATION = {
  right: LIST_LAYOUT.bar.x + LIST_LAYOUT.bar.w - (INVENTORY_COLUMN.x + INVENTORY_COLUMN.w - INVENTORY_WORDS.right),
  nameGap: 4,
} as const;

/**
 * QUICK_TAG_STALE_ADAPTATION (QSP.R5's cue for QSP.R2; a browser adaptation, no original): the alpha, on the PS2's
 * 0-128 scale at the menu's full fade, of a tag whose slot's item at the next spawn (the kit the menu shows: the pick
 * held, else what was confirmed) is not the item the body holds in that slot now, or is empty (`EMPTY_ITEM`) -- the
 * quick slot will take up something else, or nothing, after the respawn (VC-1, VC-2). 32, two fifths of the tag's own
 * 80 (`INVENTORY_TAG`): the port's choice, dim enough to read as "not what you hold".
 */
export const QUICK_TAG_STALE_ADAPTATION = 32;

/** A pad's standard buttons that are down (the Gamepad API's `pressed`, or a value past `PAD_PRESS`), by the PS2 pad's names. */
export function padButtonsDown(pad: GamepadLike | null | undefined): Set<PadButton> {
  const out = new Set<PadButton>();
  if (!pad) return out;
  for (const [name, index] of Object.entries(PAD_BUTTON) as [PadButton, number][]) {
    const b = pad.buttons[index];
    if (b && (b.pressed || b.value >= PAD_PRESS)) out.add(name);
  }
  return out;
}

/**
 * EXCHANGE-STICK -- a browser adaptation on the owner's ruling (Scotho, 2026-11-12, seat redotcom-b0, verbatim: "Quick
 * QOL - make it so using the left analog stick navigates through menus in the weapon quick select screen (my ruling)",
 * clarified the same minute: "sorry i meant the death weapon screen only, not weapon quick select"). The original's
 * WEAPON EXCHANGE reads the d-pad only (§B3, `menuInputOfPad`); here, while it is open, the pad's left stick is also
 * one d-pad press a push. Nothing else of the game changes: closed, the stick is the game's as before, and the in-match
 * quick select (`./inventoryMenu`) never reads this. The values are borrowed, not the original's for this screen: the
 * pad's own dead zone and rescale (`./moveStick`), then the front-end menus' push / rest hysteresis (`@s2u/ui`
 * `STICK_FIRE` / `STICK_REARM`, research 116 §7).
 */
/** EXCHANGE_STICK_DEAD_ZONE_ADAPTATION: the left stick's dead zone before the push is read (the pad's `LEFT_DEAD_ZONE`). */
export const EXCHANGE_STICK_DEAD_ZONE_ADAPTATION = LEFT_DEAD_ZONE;
/** EXCHANGE_STICK_PUSH_ADAPTATION: an armed stick past this on either axis (after the dead zone) is one step. */
export const EXCHANGE_STICK_PUSH_ADAPTATION = STICK_FIRE;
/** EXCHANGE_STICK_REST_ADAPTATION: both axes back within this re-arm the stick for the next step. */
export const EXCHANGE_STICK_REST_ADAPTATION = STICK_REARM;

/**
 * The left stick as d-pad presses (EXCHANGE-STICK, the owner's ruling 2026-11-12; a browser adaptation): one press a
 * push past `EXCHANGE_STICK_PUSH_ADAPTATION`, re-armed only at rest (`EXCHANGE_STICK_REST_ADAPTATION`), never a held
 * repeat. The dominant axis names the press; an exact diagonal is the vertical one. It starts spent, so a stick already
 * pushed when it is first read waits for the rest. Pure: the W3C axes in (x right, y down).
 */
export class ExchangeStick {
  private armed = false;

  /** One read: the d-pad press a push stands for, or null. */
  read(x: number, y: number): 'Up' | 'Down' | 'Left' | 'Right' | null {
    const fin = (v: number): number => (Number.isFinite(v) ? v : 0);
    const [sx, sy] = moveStick(fin(x), fin(y), EXCHANGE_STICK_DEAD_ZONE_ADAPTATION);
    const m = Math.max(Math.abs(sx), Math.abs(sy));
    if (m <= EXCHANGE_STICK_REST_ADAPTATION) { this.armed = true; return null; }
    if (!this.armed || m <= EXCHANGE_STICK_PUSH_ADAPTATION) return null;
    this.armed = false;
    return Math.abs(sy) >= Math.abs(sx) ? (sy < 0 ? 'Up' : 'Down') : sx < 0 ? 'Left' : 'Right';
  }
}

export class WeaponExchange {
  private ctx: MenuContext | null = null;
  private menu: MenuState;
  private openedAt = -Infinity;
  private closedAt: number | null = null;
  /** The pulses for the match's HUD: built with it, carried across openings (`PULSE_PHASE_READING`, research 233 §4). */
  private readonly pulses = new MenuPulses();

  constructor(private readonly deps: WeaponExchangeDeps) {
    // Closed over nothing until it opens: the kit it opens on is asked then (the page's side may not be known yet).
    this.menu = closedMenu([EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM]);
  }

  /** The arsenal, the map's valves and the player's side; null (no `ZWEAPON.ZAR`, no match) closes the menu for good. */
  setContext(ctx: MenuContext | null): void {
    this.ctx = ctx;
    if (!ctx && this.isOpen()) this.close();
  }

  context(): MenuContext | null { return this.ctx; }
  state(): MenuState { return this.menu; }
  isOpen(): boolean { return this.menu.screen !== 'closed'; }

  /**
   * One just-pressed input, through the gate while closed. Returns whether the menu took it -- open, it takes every
   * input (HUD mode 1); closed, only the one that opened it.
   */
  input(input: MenuInput | null, gate: MatchGate): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    const wasOpen = this.isOpen();
    if (!wasOpen) {
      if (input !== 'inventory' || !canOpen(gate)) return false;
      // The lists open on the kit the type holds (`FUN_0023e370` L88306): the room's answer, else its own.
      const remembered = this.deps.remembered?.();
      this.menu = remembered === undefined ? closedMenu(this.deps.opensOn()) : { ...closedMenu(this.deps.opensOn()), remembered };
    }
    if (input === null) return wasOpen;
    const { state, event } = step(ctx, this.menu, input, canOpen(gate));
    this.menu = state;
    if (event?.kind === 'opened') { this.openedAt = this.deps.clock(); this.closedAt = null; }
    if (event?.kind === 'closed') this.closedAt = this.deps.clock();
    if (event?.kind === 'confirmed') this.deps.confirm(event.pick);
    this.pulses.change(this.menu.screen, this.deps.clock());
    return true;
  }

  /** A key's `code` (`KeyboardEvent.code`): closed, only `I` is the menu's; open, `menuInputOfKey`'s map, every key taken. */
  key(code: string, gate: MatchGate): boolean {
    if (!this.isOpen()) return code === WEAPON_SELECT_KEY_READING.code && this.input('inventory', gate);
    // QSP-3: Page Up / Page Down, the R2 menu's L1 / L2 on the keys -- taken by the open menu either way.
    if (Object.hasOwn(QUICK_KEYS, code)) { this.quickAssign(QUICK_KEYS[code]!); return true; }
    return this.input(menuInputOfKey(code), gate);
  }

  /** The pad's buttons pressed this frame: closed, R2 opens; open, `menuInputOfPad`'s map, one step a press. */
  pad(pressed: ReadonlySet<PadButton>, gate: MatchGate): boolean {
    let taken = false;
    for (const b of pressed) {
      // QSP-3: open, L1 / L2 put the highlighted slot on that shoulder and do nothing else (VC-9).
      const shoulder = QUICK_PAD[b];
      if (shoulder && this.isOpen()) { this.quickAssign(shoulder); continue; }
      const input = menuInputOfPad(b);
      if (!this.isOpen() && input !== 'inventory') continue;
      taken = this.input(input, gate) || taken;
      // The remaining buttons belong to this menu frame, even if one just closed it.
      if (taken && !this.isOpen()) break;
    }
    return taken || this.isOpen();
  }

  /** The touch button (`WEAPON_SELECT_TOUCH_READING`): `Inventory`, as R2 -- opens, or closes the list. */
  touchButton(gate: MatchGate): boolean {
    return this.input('inventory', gate);
  }

  /** A tap on the frame (640x448 coordinates) while the menu is open: the inputs `menuTap` reads there. */
  tap(fx: number, fy: number, gate: MatchGate): boolean {
    if (!this.ctx || !this.isOpen()) return false;
    for (const i of menuTap(this.ctx, this.menu, fx, fy)) this.input(i, gate);
    return true;
  }

  /** The room's answer (protocol 7): the kit it holds for the next round, which the menu's rows now show. */
  answer(kit: Loadout): void {
    this.menu = { ...this.menu, loadout: kit };
  }

  /** S8: the round's reset (LATER 1542: not a spawn) closes the menu over `kit` -- its fade draws it; opens re-seat from `opensOn`. */
  reset(kit: Loadout): void {
    if (this.isOpen()) this.closedAt = this.deps.clock();
    this.menu = reset(kit);
    this.pulses.change('closed', this.deps.clock());
  }

  private close(): void {
    this.closedAt = this.deps.clock();
    this.menu = { ...this.menu, screen: 'closed' };
    this.pulses.change('closed', this.closedAt);
  }

  /** QSP-3: the player's own quick slots, or null -- the switch off, or none handed. */
  private quickSlots(): ExchangeQuickSlots | null {
    return (this.deps.quickOn ?? QUICK_SLOTS_PRESET_ADAPTATION) ? this.deps.quick?.() ?? null : null;
  }

  /**
   * QSP-3: `button`'s shoulder put on the highlighted slot -- the list's row, or the slot the picker edits (both
   * `MenuState.slot`). A refusal (the other shoulder's slot, QSP.R4) is silent; the menu's state is not touched.
   */
  private quickAssign(button: 'l1' | 'l2'): void {
    const slot = this.menu.slot;
    if (slot < 0 || slot > QUICK_SLOT_MAX) return;
    this.quickSlots()?.assign(button, slot);
  }

  /**
   * QSP.R5: the rows' QUICK 1 / QUICK 2 tags (HUDCLOC 60525 / 60526, `INVENTORY_TAG`'s teal at alpha 80, the HUD
   * font's 0.9 -- research 212 finding 7), on each row the layout draws, at `QUICK_TAG_EXCHANGE_PLACE_ADAPTATION`, faded
   * with the row; a stale slot's (`QUICK_TAG_STALE_ADAPTATION`) dimmer. None without the player's quick slots.
   */
  private quickTags(rows: readonly WsText[]): WsText[] {
    const quick = this.quickSlots();
    if (!quick) return [];
    const { l1, l2 } = quick.binds();
    const next = this.menu.loadout, body = this.deps.body?.();
    const out: WsText[] = [];
    for (const row of rows) {
      const slot = row.index;
      if (slot === undefined || slot < 0 || slot > QUICK_SLOT_MAX) continue;
      const id = next[slot];
      const stale = id === undefined || id === EMPTY_ITEM || (body !== undefined && body[slot] !== id);
      const alpha = ((stale ? QUICK_TAG_STALE_ADAPTATION : INVENTORY_TAG.rgba[3]) * row.alpha) / FADE_MAX;
      for (const [bind, word] of [[l1, INVENTORY_TAG.l1], [l2, INVENTORY_TAG.l2]] as const) {
        if (bind !== slot) continue;
        const scale = INVENTORY_WORDS.scale;
        out.push({
          kind: 'text', part: 'quickTag', text: word, x: QUICK_TAG_EXCHANGE_PLACE_ADAPTATION.right - textWidth(word, scale), y: row.y,
          scale, align: 'left', rgb: [INVENTORY_TAG.rgba[0], INVENTORY_TAG.rgba[1], INVENTORY_TAG.rgba[2]], alpha, index: slot,
        });
      }
    }
    return out;
  }

  /** The menu and the prompt on the frame now (`weaponSelectLayout`); null prompt: none (alive, following, a spectator). */
  layout(prompt: PromptInfo | null): WeaponSelectLayout {
    const now = this.deps.clock();
    const ctx = this.ctx;
    const opts = { ...(prompt ? { prompt } : {}), ...(this.closedAt !== null ? { closedFor: now - this.closedAt } : {}) };
    if (!ctx) return { items: prompt ? promptLines(prompt) : [] };
    const layout = weaponSelectLayout(this.menu, ctx, now - this.openedAt, { ...opts, pulses: this.pulses.clocks(now) });
    // QSP.R5: the tags after the layout's own parts, so the game's order (`DRAW_ORDER`) is untouched; over the rows.
    const rows = layout.items.filter((i): i is WsText => i.kind === 'text' && i.part === 'row');
    const tags = this.quickTags(rows);
    if (!tags.length) return layout;
    // R824 (9): a tagged row's name is cut short of its tag (`QUICK_TAG_EXCHANGE_PLACE_ADAPTATION.nameGap`).
    const items = layout.items.map((i) => {
      if (i.kind !== 'text' || i.part !== 'row' || i.align !== 'left') return i;
      const own = tags.filter((t) => t.index === i.index);
      if (!own.length) return i;
      const room = Math.min(...own.map((t) => t.x)) - QUICK_TAG_EXCHANGE_PLACE_ADAPTATION.nameGap - i.x;
      let text = i.text;
      while (text.length && textWidth(text, i.scale) > room) text = text.slice(0, -1);
      text = text.trimEnd();
      return text === i.text ? i : { ...i, text };
    });
    return { items: [...items, ...tags] };
  }

  /** The HUD overlay's quads (`hud.setOverlay`): the menu, fading, and the prompt, on its own element. */
  draw(frame: { width: number; height: number }, sizes: Record<string, { width: number; height: number }>, prompt: PromptInfo | null): { quads: HudQuad[]; tris: HudTri[] } {
    return drawWeaponSelect(frame, this.layout(prompt), sizes);
  }
}

/**
 * A point on the canvas (its CSS pixels, `width` x `height`) on the 640x448 frame: `drawWeaponSelect`'s mapping of the
 * menu's parts undone -- about the centre line, or from the left edge on a canvas narrower than 640 units, where the
 * menu is drawn there (`./weaponSelect` `EXCHANGE_NARROW_FRAME_ADAPTATION`, a browser adaptation).
 */
export function frameOfPoint(px: number, py: number, canvas: { width: number; height: number }): [number, number] {
  const s = canvas.height / 448;
  return [exchangeFrameNarrow(canvas) ? px / s : (px - canvas.width / 2) / s + 320, py / s];
}

/**
 * A point on the canvas's CSS box (`box`, from `getBoundingClientRect`) on the 640x448 frame, read on the drawing
 * `buffer` the menu is drawn on (the HUD pass's frame, `./hud` `render`): across, the box's pixels to the buffer's and
 * then `frameOfPoint`'s rule on the buffer; down, the frame is the box's whole height. The box's shape need not be the
 * buffer's -- the PS2 picture shows its 640 x 448 buffer on a 4:3 box, and 4:3 stretched its 4:3 buffer over the window
 * (`./picture`, `./shape`) -- and read as the box, a tap there landed up to 21 units off the part drawn under it (LATER
 * 1316's F6, the menu's half). As the ARMORY's taps are read (`./armoryView` `frameOfClient`). A browser adaptation: the
 * console has no pointer. A box that is its own buffer (no `buffer`, or the same width) is `frameOfPoint` exactly.
 */
export function frameOfClientPoint(
  px: number, py: number, box: { width: number; height: number }, buffer: { width: number; height: number } = box,
): [number, number] {
  const across = buffer.width === box.width ? px : (px * buffer.width) / box.width;
  return [frameOfPoint(across, 0, buffer)[0], py / (box.height / 448)];
}

const inside = (x: number, y: number, r: { x: number; y: number; w: number; h: number }): boolean =>
  x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/**
 * WEAPON_SELECT_TOUCH_READING's "rows and cards tappable once open": a tap's place on the frame (§B5's rectangles) as
 * the pad presses that reach it. The list: a row -- the cursor stepped to it (Down, as `stepSlot` walks, a locked row
 * never reached) and Action; the picker panel -- Action. The picker: the category arrows Left / Right, the item arrows
 * Up / Down, the top and bottom cards Up / Down, the middle card Action (confirm), anywhere else Triangle (back).
 */
export function menuTap(ctx: MenuContext, s: MenuState, fx: number, fy: number): MenuInput[] {
  const L = LIST_LAYOUT, P = PICKER_LAYOUT;
  const picker = { x: P.panel.x, y: P.panel.y, w: P.panel.w, h: P.body.y + P.body.h - P.panel.y };
  if (s.screen === 'list') {
    for (let i = 0; i < 5; i++) {
      if (!inside(fx, fy, { ...L.bar, y: L.bar.y + L.bar.pitch * i })) continue;
      const steps: MenuInput[] = [];
      let at = s;
      for (let k = 0; k < 5 && at.slot !== i; k++) { at = { ...at, slot: stepSlot(ctx, at, 1) }; steps.push('down'); }
      return at.slot === i ? [...steps, 'action'] : [];
    }
    return inside(fx, fy, picker) ? ['action'] : [];
  }
  if (s.screen !== 'picker') return [];
  const [left, right] = P.categoryArrows;
  const size = 32;                                      // `hud_arrow_off2.tif`, 32x32 at native size (§B5)
  if (inside(fx, fy, { x: left.x, y: left.y, w: size, h: size })) return ['left'];
  if (inside(fx, fy, { x: right.x, y: right.y, w: size, h: size })) return ['right'];
  const [up, down] = P.itemArrows;
  if (inside(fx, fy, up)) return ['up'];
  if (inside(fx, fy, down)) return ['down'];
  // Card i runs from its name's line (y0 - 20) to the next card's: the middle one is the highlight's 226..290.
  for (let i = 0; i < 3; i++) {
    const y0 = P.cards.y + P.cards.pitch * i;
    if (inside(fx, fy, { x: P.cards.x, y: y0 + P.highlight.y - P.cards.y - P.cards.pitch, w: P.highlight.w, h: P.cards.pitch })) {
      return [i === 0 ? 'up' : i === 2 ? 'down' : 'action'];
    }
  }
  return ['back'];
}

/**
 * The `loadout` request's list kept short: every confirm is kept (the room replays them all from the type's kit, so a
 * reconnect lands on the same kit), and a list that would grow past the useful is replaced by one pick a changed slot
 * -- primary first, as the menu would make them -- when that reaches the very kit and the same remembered pair
 * (R4P-221) the long list does (`replayPicks` through the same rules); otherwise the long list stands.
 */
export function compactPicks(ctx: MenuContext, base: Loadout, picks: readonly Pick[]): Pick[] {
  const want = replayPicks(ctx.arsenal, ctx.valves, ctx.side, base, picks);
  if ('refused' in want) return [...picks];
  const out: Pick[] = [];
  let kit = base;
  for (let slot = 0; slot < 5; slot++) {
    const id = want.loadout[slot]!;
    if (kit[slot] === id) continue;
    const seen = menuValves(ctx.valves, kit[0]);
    if (slotLocked(seen, ctx.side, kit, slot) || !selectable(seen, ctx.side, kit, slot, id)) return [...picks];
    kit = pickItem(ctx.arsenal, ctx.valves, ctx.side, kit, slot, id).loadout;
    out.push({ slot, id });
  }
  // R4P-221: the shorter list must leave the same remembered pair too, or the picks after it replay differently.
  const twin = replayPicks(ctx.arsenal, ctx.valves, ctx.side, base, out);
  const same = kit.every((id, i) => id === want.loadout[i]) && !('refused' in twin)
    && twin.loadout.every((id, i) => id === want.loadout[i]) && twin.remembered.every((id, i) => id === want.remembered[i]);
  return same && out.length < picks.length ? out : [...picks];
}
