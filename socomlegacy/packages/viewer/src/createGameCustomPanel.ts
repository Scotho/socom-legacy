import { itemClass } from '@s2u/scene';
import type { CustomEquipment, PadSlotName, PadSnapshot } from '@s2u/ui';
import { BANNABLE_ITEMS, closedSlot, GRENADE_LIMITS, type BanSlot } from './roomBans';
import type { Side } from '@s2u/scene';

/**
 * CREATE-GAME-CUSTOM's panel (ROOM-BANS; a browser adaptation, no original -- `@s2u/ui` `createGameCustom` is the row):
 * the page's own overlay over CREATE GAME, opened by EQUIPMENT's CUSTOM. One row of grenade limits (DEFAULT (9), 6, 3:
 * `GRENADE_LIMITS`), the bannable items (`BANNABLE_ITEMS`) grouped by kind under the disc's own names (`zweapon.rdr`'s, read
 * when the panel first opens), CLEAR ALL and DONE. While it is up it takes the pad from the menus (the front end's frame,
 * as the shared ARMORY does): the D-pad moves, X toggles or presses, TRIANGLE / CIRCLE / START is DONE; the mouse clicks,
 * and Escape (no menu key) is DONE too.
 * It changes nothing until DONE, which hands the list to the row.
 */
export const CUSTOM_PANEL_ADAPTATION = 'a DOM panel over CREATE GAME: grenade limit, bannable items by kind, CLEAR ALL, DONE; pad and mouse' as const;

/** The kinds, in the ARMORY's order of the rows (primaries, then the equipment's). */
export const PANEL_GROUPS: readonly { readonly title: string; readonly short: string; readonly classes: readonly string[] }[] = [
  { title: 'ASSAULT RIFLES', short: 'RIFLES', classes: ['rifle'] },
  { title: 'SUBMACHINE GUNS', short: 'SMGS', classes: ['smg'] },
  { title: 'SHOTGUNS', short: 'SHOTGUNS', classes: ['shotgun'] },
  { title: 'MACHINE GUNS', short: 'MACHINE GUNS', classes: ['mg'] },
  { title: 'SNIPER RIFLES', short: 'SNIPERS', classes: ['sniper'] },
  { title: 'LAUNCHERS', short: 'LAUNCHERS', classes: ['grenadeLauncher', 'rocketLauncher'] },
  { title: 'GRENADES', short: 'GRENADES', classes: ['grenade'] },
  { title: 'EXPLOSIVES', short: 'EXPLOSIVES', classes: ['explosive'] },
  { title: 'GEAR', short: 'GEAR', classes: ['gear'] },
];

/**
 * ROOM-BANS: the briefing room details popup's BANNED lines (`@s2u/ui` `GameDetailsPopupBanLines`) -- one a kind with any
 * banned, in the panel's order, under the kind's short title (the popup's label column), each item by the disc's name
 * (`zweapon.rdr`'s, `names`), or `#id` before the names are read.
 */
export function bannedLines(items: readonly number[], names: ReadonlyMap<number, string> | null): { title: string; names: string[] }[] {
  const sorted = [...items].sort((a, b) => a - b);
  return PANEL_GROUPS.flatMap((g) => {
    const ids = sorted.filter((id) => g.classes.includes(itemClass(id)));
    return ids.length > 0 ? [{ title: g.short, names: ids.map((id) => (names?.get(id) ?? `#${id}`).toUpperCase()) }] : [];
  });
}
/** Items on one line of a group. */
export const PANEL_COLUMNS = 6;
/**
 * The overlay's layer: over the front end's canvas (`placeFrontEndCanvas`, 1000; the taunt editor's 1001), under the
 * original's loading cover (`#original-loading`, 19000).
 */
export const CUSTOM_PANEL_Z = 2000;

export type PanelCell =
  | { readonly kind: 'grenades'; readonly value: number }
  | { readonly kind: 'item'; readonly id: number }
  | { readonly kind: 'clear' }
  | { readonly kind: 'done' };

export interface PanelLine { readonly title: string | null; readonly cells: readonly PanelCell[] }

/** The panel's lines, top to bottom: the grenade row, each kind's items in lines of `PANEL_COLUMNS`, the two buttons. */
export function panelLines(items: readonly number[] = BANNABLE_ITEMS): PanelLine[] {
  const lines: PanelLine[] = [{ title: 'GRENADE LIMIT', cells: GRENADE_LIMITS.map((value) => ({ kind: 'grenades', value })) }];
  for (const g of PANEL_GROUPS) {
    const ids = items.filter((id) => g.classes.includes(itemClass(id)));
    for (let at = 0; at < ids.length; at += PANEL_COLUMNS) {
      lines.push({ title: at === 0 ? g.title : null, cells: ids.slice(at, at + PANEL_COLUMNS).map((id) => ({ kind: 'item', id })) });
    }
  }
  lines.push({ title: null, cells: [{ kind: 'clear' }, { kind: 'done' }] });
  return lines;
}

/** The panel's state and its moves, no DOM. */
/** ROOM-BANS: the panel's note when a press would close a side's last core item (`closedSlot`). */
export function refusalText(r: { side: Side; slot: BanSlot }): string {
  const who = r.side === 'seal' ? 'SEALs' : 'terrorists';
  return r.slot === 'primary' ? `Keep at least one primary open for the ${who}.` : `The ${who} need enough equipment left to fill three slots.`;
}

export class CustomPanelModel {
  readonly lines: readonly PanelLine[];
  readonly banned = new Set<number>();
  /** The last press refused for closing a side's last core primary or equipment item (`closedSlot`); null once a press is taken. */
  refused: { side: Side; slot: BanSlot } | null = null;
  grenades: number = GRENADE_LIMITS[0];
  line = 0;
  col = 0;

  constructor(start: CustomEquipment, items: readonly number[] = BANNABLE_ITEMS) {
    this.lines = panelLines(items);
    for (const id of start.items) if (items.includes(id)) this.banned.add(id);
    if ((GRENADE_LIMITS as readonly number[]).includes(start.grenades)) this.grenades = start.grenades;
  }

  focused(): PanelCell { return this.lines[this.line]!.cells[this.col]!; }

  /** A D-pad step: a line up or down keeps the column where the line has one; no wrap. */
  move(dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'): void {
    if (dir === 'LEFT') this.col = Math.max(0, this.col - 1);
    else if (dir === 'RIGHT') this.col = Math.min(this.lines[this.line]!.cells.length - 1, this.col + 1);
    else {
      this.line = Math.max(0, Math.min(this.lines.length - 1, this.line + (dir === 'UP' ? -1 : 1)));
      this.col = Math.min(this.col, this.lines[this.line]!.cells.length - 1);
    }
  }

  focus(line: number, col: number): void {
    if (this.lines[line]?.cells[col]) { this.line = line; this.col = col; }
  }

  /** X on the focused cell: a limit chosen, an item toggled, CLEAR ALL; true when it was DONE. */
  press(): boolean {
    const c = this.focused();
    this.refused = null;
    if (c.kind === 'grenades') {
      // NO-NONE: a limit that would leave a side short of three slots of equipment is refused, as a ban is
      const closed = closedSlot([...this.banned], c.value);
      if (closed) this.refused = closed;
      else this.grenades = c.value;
    } else if (c.kind === 'item' && !this.banned.delete(c.id)) {
      // ROOM-BANS: a ban that would close a side's last core primary, or leave its equipment short, is refused, and the note says why
      const closed = closedSlot([...this.banned, c.id], this.grenades);
      if (closed) this.refused = closed;
      else this.banned.add(c.id);
    } else if (c.kind === 'clear') { this.banned.clear(); this.grenades = GRENADE_LIMITS[0]; }
    return c.kind === 'done';
  }

  answer(): CustomEquipment { return { items: [...this.banned].sort((a, b) => a - b), grenades: this.grenades }; }
}

/** The header's count of what is set: '5 BANNED · 6 NADES', each part only when set; nothing, 'NOTHING SET'. */
export function statusText(c: CustomEquipment): string {
  const parts: string[] = [];
  if (c.items.length > 0) parts.push(`${c.items.length} BANNED`);
  if (c.grenades !== GRENADE_LIMITS[0]) parts.push(`${c.grenades} NADES`);
  return parts.length > 0 ? parts.join(' · ') : 'NOTHING SET';
}

/** The panel's standing note, under its title. */
const PANEL_NOTE = 'Banned items are banned for both teams. The grenade limit counts FRAG and HE GRENADE together. Pistols are never banned.';

const DONE_KEYS: readonly PadSlotName[] = ['TRIANGLE', 'CIRCLE', 'START'];
const MOVES = ['UP', 'DOWN', 'LEFT', 'RIGHT'] as const;

/**
 * The panel's look (a browser adaptation, no original): CREATE GAME's own -- solid teal bars, a header strip with the
 * gold title as PLAY LIST's, the focused cell a brighter bar with gold text as the screen's selected row, red for a
 * banned item. The colours are read off the screen's own art by eye, not from a record.
 */
const STYLE = `
.s2u-cgc { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 5, 7, 0.72); font-family: var(--s2u-font-label, "Oswald", "Arial Narrow", sans-serif); }
.s2u-cgc__box { width: min(880px, 94vw); max-height: 94vh; overflow: auto; box-sizing: border-box; padding: 0 0 10px;
  background: #06171c; border: 1px solid #1d4a57; box-shadow: 0 0 0 1px #000, 0 14px 44px rgba(0,0,0,.75); color: #dfe3dc; }
.s2u-cgc__bar { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 16px 8px; background: #123a47; }
.s2u-cgc__title { margin: 0; font-size: 22px; font-weight: 700; font-style: italic; letter-spacing: .08em; color: #d2a544; text-shadow: 0 2px 0 rgba(0,0,0,.55); }
.s2u-cgc__status { font-size: 14px; font-weight: 600; letter-spacing: .1em; color: #dfe3dc; white-space: nowrap; }
.s2u-cgc__note { margin: 4px 0 10px; padding: 6px 16px; background: #0a2630; font-size: 12.5px; letter-spacing: .04em; color: #c9a955; }
.s2u-cgc__note.is-refused { color: #ff8f84; background: #2a1413; }
.s2u-cgc__line { display: grid; grid-template-columns: 156px repeat(${PANEL_COLUMNS}, minmax(0, 1fr)); gap: 4px; align-items: stretch; margin: 0 12px 4px; }
.s2u-cgc__line--first { margin-bottom: 12px; }
.s2u-cgc__line--gap { margin-top: 12px; }
.s2u-cgc__head { display: flex; align-items: center; padding: 0 10px; font-size: 13px; font-weight: 600; letter-spacing: .09em; color: #dfe3dc; }
.s2u-cgc__head:not(:empty) { background: #0a2630; }
.s2u-cgc__cell { position: relative; box-sizing: border-box; height: 42px; min-height: 40px; padding: 2px 2px; border: 2px solid transparent;
  background: #0e2f3a; color: #dfe3dc; font: inherit; font-size: 13px; font-weight: 600; letter-spacing: .03em; text-transform: uppercase;
  cursor: pointer; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.s2u-cgc__cell:hover { background: #14404e; }
.s2u-cgc__cell.is-on { background: #1c5a68; color: #f1d58a; }
.s2u-cgc__cell.is-banned { background: #4a1613; color: #f0b9b1; }
.s2u-cgc__cell.is-banned::before { content: 'BANNED'; display: block; margin: 0 0 1px; font-size: 9px; line-height: 10px;
  letter-spacing: .16em; color: #ff8f84; }
.s2u-cgc__cell.is-focus { background: #2b7482; color: #f1d58a; border-color: #d2a544; }
.s2u-cgc__cell.is-banned.is-focus { background: #6a211c; color: #ffd9d3; }
.s2u-cgc__cell--btn, .s2u-cgc__cell--done { background: #123a47; }
.s2u-cgc__cell--done { color: #f1d58a; }
.s2u-cgc__keys { margin: 10px 12px 0; padding: 6px 10px; background: #0a2630; font-size: 11.5px; color: #9fb3b0; letter-spacing: .06em; }
`;

export interface CustomPanelOptions {
  doc: Document;
  /** The items' names (`zweapon.rdr`'s), when read; an item without one shows its id. */
  names?: () => ReadonlyMap<number, string> | null;
}

/** The DOM view: one overlay at a time, made at `open`, removed at DONE. */
export class CustomEquipmentPanel {
  private model: CustomPanelModel | null = null;
  private root: HTMLElement | null = null;
  private cells: HTMLElement[][] = [];
  private note: HTMLElement | null = null;
  private status: HTMLElement | null = null;
  private done: ((c: CustomEquipment) => void) | null = null;
  /** The pad held at the last read; null until the first read after `open` (a press held from the row is no press). */
  private held: ReadonlySet<PadSlotName> | null = null;
  /** Closed with a button still held: the menus wait for its release, so the row's X is not pressed again. */
  private latched = false;

  constructor(private readonly o: CustomPanelOptions) {}

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.code !== 'Escape' || !this.model) return;
    e.preventDefault();
    this.finish();
  };

  /** Up, or closed with the pad not yet let go: the menus read no pad. */
  hosting(): boolean { return this.model !== null || this.latched; }

  open(start: CustomEquipment, done: (c: CustomEquipment) => void): void {
    this.close();
    this.model = new CustomPanelModel(start);
    this.done = done;
    this.held = null;
    this.render();
  }

  /** The front end's pad read while hosting: presses are new downs since the last read. */
  pad(snap: PadSnapshot): void {
    const before = this.held;
    this.held = new Set(snap.down);
    if (!this.model) { if (this.latched && snap.down.size === 0) this.latched = false; return; }
    if (before === null) return;
    const pressed = (k: PadSlotName): boolean => snap.down.has(k) && !before.has(k);
    for (const k of MOVES) if (pressed(k)) { this.model.move(k); this.paint(); }
    if (pressed('CROSS')) this.activate();
    else if (DONE_KEYS.some(pressed)) this.finish();
  }

  private activate(): void {
    if (!this.model) return;
    if (this.model.press()) this.finish();
    else this.paint();
  }

  private finish(): void {
    const m = this.model, done = this.done;
    this.close();
    this.latched = true;
    if (m && done) done(m.answer());
  }

  close(): void {
    this.o.doc.removeEventListener('keydown', this.onKey);
    this.root?.remove();
    this.root = null;
    this.model = null;
    this.done = null;
    this.cells = [];
  }

  private label(c: PanelCell): string {
    if (c.kind === 'grenades') return c.value === GRENADE_LIMITS[0] ? `DEFAULT (${c.value})` : String(c.value);
    if (c.kind === 'clear') return 'CLEAR ALL';
    if (c.kind === 'done') return 'DONE';
    return this.o.names?.()?.get(c.id) ?? `#${c.id}`;
  }

  private render(): void {
    const doc = this.o.doc, m = this.model!;
    if (!doc.getElementById('s2u-cgc-style')) {
      const style = doc.createElement('style');
      style.id = 's2u-cgc-style';
      style.textContent = STYLE;
      doc.head.appendChild(style);
    }
    const root = doc.createElement('div');
    root.className = 's2u-cgc';
    root.style.zIndex = String(CUSTOM_PANEL_Z);
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Custom equipment');
    const box = doc.createElement('div');
    box.className = 's2u-cgc__box';
    const bar = doc.createElement('div');
    bar.className = 's2u-cgc__bar';
    const title = doc.createElement('h2');
    title.className = 's2u-cgc__title';
    title.textContent = 'CUSTOM EQUIPMENT';
    const status = doc.createElement('span');
    status.className = 's2u-cgc__status';
    bar.append(title, status);
    const note = doc.createElement('p');
    note.className = 's2u-cgc__note';
    note.textContent = PANEL_NOTE;
    box.append(bar, note);
    this.note = note;
    this.status = status;
    this.cells = m.lines.map((line, li) => {
      const row = doc.createElement('div');
      row.className = `s2u-cgc__line${li === 0 ? ' s2u-cgc__line--first' : ''}${li === m.lines.length - 1 ? ' s2u-cgc__line--gap' : ''}`;
      const head = doc.createElement('div');
      head.className = 's2u-cgc__head';
      head.textContent = line.title ?? '';
      row.appendChild(head);
      const els = line.cells.map((c, ci) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = `s2u-cgc__cell${c.kind === 'clear' ? ' s2u-cgc__cell--btn' : c.kind === 'done' ? ' s2u-cgc__cell--done' : ''}`;
        b.textContent = this.label(c);
        b.title = b.textContent;
        b.addEventListener('mouseenter', () => { this.model?.focus(li, ci); this.paint(); });
        b.addEventListener('click', (e) => { e.preventDefault(); this.model?.focus(li, ci); this.activate(); });
        row.appendChild(b);
        return b;
      });
      box.appendChild(row);
      return els;
    });
    const keys = doc.createElement('p');
    keys.className = 's2u-cgc__keys';
    keys.textContent = 'D-pad or arrows move · X or Enter bans and unbans · TRIANGLE, Backspace or Esc is DONE';
    box.appendChild(keys);
    root.appendChild(box);
    doc.body.appendChild(root);
    doc.addEventListener('keydown', this.onKey);
    this.root = root;
    this.paint();
  }

  /** The items' names read after the panel opened (`names`): each item cell relabelled; closed, nothing. */
  refreshNames(): void {
    const m = this.model;
    if (!m) return;
    m.lines.forEach((line, li) => line.cells.forEach((c, ci) => {
      const el = this.cells[li]?.[ci];
      if (!el || c.kind !== 'item') return;
      el.textContent = this.label(c);
      el.title = el.textContent;
    }));
  }

  /** The cells' marks: the focus, the limit chosen, the items banned. */
  private paint(): void {
    const m = this.model;
    if (!m) return;
    if (this.note) {
      this.note.textContent = m.refused ? refusalText(m.refused) : PANEL_NOTE;
      this.note.classList.toggle('is-refused', m.refused !== null);
    }
    if (this.status) this.status.textContent = statusText(m.answer());
    m.lines.forEach((line, li) => line.cells.forEach((c, ci) => {
      const el = this.cells[li]?.[ci];
      if (!el) return;
      el.classList.toggle('is-focus', li === m.line && ci === m.col);
      el.classList.toggle('is-on', c.kind === 'grenades' && c.value === m.grenades);
      el.classList.toggle('is-banned', c.kind === 'item' && m.banned.has(c.id));
      if (c.kind === 'item') el.setAttribute('aria-pressed', String(m.banned.has(c.id)));
    }));
  }
}
