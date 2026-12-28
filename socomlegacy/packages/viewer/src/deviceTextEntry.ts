import './deviceTextEntry.css';   // the line's look, by its id (no inline colour or type: the viewer chrome's rule)
import { PLAYER_PASSWORD_VAR, skbCodes, skbString, uiVarMasked, type SoftKeyboardFrontEnd } from '@s2u/ui';
import { DEVICE_TEXT_ID, hasDeviceKeyboard, onDeviceKeyboardChange, onDeviceKeyboardClosed, plainDeviceText } from './deviceKeyboard';
import { iconEl } from './site/glyphs';

/** The variables that hold a password on the disc (PLAYERPASSWORD, PlayerGamePassword, SpectatorGamePassword, Clan_Password). */
const isPassword = (uiVar: string): boolean => /password/i.test(uiVar);
/** The account's own login: the one a browser may fill or save (a room's or a clan's would take the account's, or replace it). */
const isLogin = (uiVar: string): boolean => uiVar.toUpperCase() === PLAYER_PASSWORD_VAR;

/**
 * A device keyboard's text as the game's codes. A character the game cannot hold stays one refused code: the game's text is
 * 16 bits a character (`skbCodes` masks), so a flag's upper codes would come out as letters, and a keycap's mark leaves its digit.
 */
const deviceCodes = (s: string): number[] => skbCodes(plainDeviceText(s).normalize('NFC').replace(/\P{M}\p{M}+|[\u{10000}-\u{10ffff}]/gu, '\ufffd'));

const ENTER = 0x28;   // the HID usage (`./softKeyboardKeys` `HID_BY_CODE`)

export interface DeviceTextEntryOptions {
  /** A USB key queued for the keyboard (`./softKeyboardKeys` `SoftKeyboardKeys.press`). */
  press(hid: number): void;
  /** A hardware pad is read: the game's keyboard alone, as ever. */
  padInUse(): boolean;
  /** The menus' picture on the page: the 640 x 448 frame, contained in it. */
  picture(): { left: number; top: number; width: number; height: number };
}

/**
 * DEVICE_TEXT_ENTRY_ADAPTATION (LATER 3236; a browser adaptation, no original: the PS2 had no such keyboard). The owner,
 * 2026-12-22T05:12:34Z: "Anytime that we would be displaying the on-screen keyboard while a mobile device is detected, render
 * another button above ... make that open their native keyboard and allow it to look what the text looks like."
 *
 * The game's keyboard comes up as on every device. On one with a keyboard of its own (`./deviceKeyboard`) and no pad in
 * use, a button stands on its top edge. Pressed, the game's keyboard is up but not drawn (`SoftKeyboardFrontEnd.shelved`)
 * and a line stands over the menus instead: the game's own title, a real text field, and the button that goes back. The
 * game's keyboard keeps the text: every change goes through its rules (`SoftKeyboard.deviceEdit`) and the field shows what
 * it kept. The device keyboard's Done is the game's ENTER, by the USB key a keyboard on the console sends. Closing the
 * device's keyboard, or a second press, brings the game's back with the text. On any other device nothing here is made.
 */
export class DeviceTextEntry {
  private line: HTMLFormElement | null = null;
  private field!: HTMLInputElement;
  private label!: HTMLLabelElement;
  private toggle!: HTMLButtonElement;
  private reveal!: HTMLButtonElement;
  /** The device's keyboard is the one typing. */
  private device = false;
  /** The field holds an edit the keyboard has not taken yet (it is still scaling up). */
  private dirty = false;
  private submit = false;
  /** Show was pressed: a password drawn as typed. */
  private revealed = false;
  private unwatch: (() => void) | null = null;
  private readonly viewport: VisualViewport | null;
  private readonly detach: () => void;
  private readonly place = (): void => { this.line?.style.setProperty('--device-text-top', `${Math.round(this.viewport?.offsetTop ?? 0)}px`); };

  constructor(private readonly doc: Document, private readonly win: Window, private readonly keys: SoftKeyboardFrontEnd, private readonly o: DeviceTextEntryOptions) {
    this.viewport = win.visualViewport ?? null;
    this.detach = onDeviceKeyboardChange(win, () => {});             // read at each frame
  }

  /** Once a page frame, after the menus' ticks and before their draw. `shown`: the menus have the screen. */
  frame(shown = true): void {
    const kb = this.keys.keyboard;
    if (!kb.isOpen || !shown || kb.scale === 2 || !hasDeviceKeyboard() || this.o.padInUse()) { this.remove(); return; }
    if (!this.line) this.make();
    const title = this.keys.titleText;
    if (this.label.textContent !== title) this.label.textContent = title;
    this.dress();
    // Before the mode is read: a phone may close its keyboard, and so give the game's back, in the same press as its Done.
    if (this.dirty) this.take();
    if (this.submit && !this.dirty) { this.submit = false; this.o.press(ENTER); }
    if (!this.device) this.above(); else if (!this.dirty) this.show();
  }

  dispose(): void { this.remove(); this.detach(); }

  private remove(): void {
    this.keys.shelved = this.device = this.dirty = this.submit = this.revealed = false;
    this.unwatch?.();
    this.unwatch = null;
    if (!this.line) return;
    this.viewport?.removeEventListener('resize', this.place);
    this.viewport?.removeEventListener('scroll', this.place);
    this.field.value = '';                                           // a typed password is let go with the keyboard
    this.line.remove();
    this.line = null;
  }

  private make(): void {
    const doc = this.doc;
    const line = this.line = doc.createElement('form');
    line.id = DEVICE_TEXT_ID;
    line.autocomplete = 'off';
    const label = this.label = doc.createElement('label');
    const field = this.field = doc.createElement('input');
    field.id = 'device-text-field';
    label.htmlFor = field.id;
    for (const [k, v] of Object.entries({ autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done' })) field.setAttribute(k, v);
    field.addEventListener('input', () => {
      if (!this.device) { field.value = ''; this.dirty = false; return; }                // a browser's fill: nobody is typing here
      this.dirty = true;
      this.take();
    });
    const button = (key: string, act: () => void): HTMLButtonElement => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.dataset['key'] = key;
      b.addEventListener('click', act);
      return b;
    };
    this.reveal = button('reveal', () => { this.revealed = !this.revealed; this.dress(); field.focus({ preventScroll: true }); });   // the press took the focus: its keyboard stays
    this.toggle = button('toggle', () => { this.use(!this.device); });
    line.addEventListener('submit', (e) => { e.preventDefault(); this.submit = true; });
    line.append(label, field, this.reveal, this.toggle);
    doc.body.append(line);
    this.viewport?.addEventListener('resize', this.place);
    this.viewport?.addEventListener('scroll', this.place);
    this.place();
    this.use(false);
  }

  /**
   * The field as its variable is drawn now, asked at every frame: a password hidden until Show, and one that Streamer mode
   * masks (`uiVarMasked`, as the game's keyboard draws it) hidden with no Show. Only the account's login is a password field;
   * any other is a text field drawn as discs (`./deviceTextEntry.css`), or a password field where the browser has no discs.
   */
  private dress(): void {
    const uiVar = this.keys.keyboard.varName, masked = uiVarMasked(uiVar), login = isLogin(uiVar);
    if (masked) this.revealed = false;
    const hide = masked || (isPassword(uiVar) && !this.revealed);
    const discs = !login && ((this.win as Window & typeof globalThis).CSS?.supports('-webkit-text-security', 'disc') ?? false);
    const type = hide && !discs ? 'password' : 'text';
    if (this.field.type !== type) this.field.type = type;
    this.field.dataset['hidden'] = String(hide);
    this.field.setAttribute('autocomplete', login ? 'current-password' : type === 'password' ? 'one-time-code' : 'off');
    this.reveal.hidden = !this.device || masked || !isPassword(uiVar);
    const word = this.revealed ? 'Hide' : 'Show';
    if (this.reveal.textContent === word) return;
    this.reveal.textContent = word;
    this.reveal.setAttribute('aria-label', `${word} password`);
  }

  /** The device's keyboard (called inside the tap: a phone raises it for no other focus), or the game's back. */
  private use(device: boolean): void {
    this.unwatch?.();
    this.unwatch = null;
    if (this.device && !device && this.dirty) this.take();
    this.device = this.keys.shelved = device;
    if (!device) this.revealed = false;
    this.line!.dataset['mode'] = device ? 'device' : 'game';
    this.label.hidden = this.field.hidden = !device;
    this.dress();
    this.toggle.replaceChildren(iconEl(this.doc, 'keyboard'), device ? 'Game keyboard' : 'Use device keyboard');
    if (!device) {
      const at = this.doc.activeElement as HTMLElement | null;       // the field, or the button pressed: a key aimed at either is the line's, not the game's
      if (at && this.line!.contains(at)) at.blur();
      this.above();
      return;
    }
    this.show();
    this.field.focus({ preventScroll: true });
    this.unwatch = onDeviceKeyboardClosed(this.win, this.field, () => this.line, () => { this.unwatch = null; this.use(false); });
  }

  /** The button's foot on the game keyboard's top edge, from the menus' frame to the page. */
  private above(): void {
    const r = this.o.picture(), at = this.keys.keyboard.frame;
    const s = Math.min(r.width / 640, r.height / 448);
    const set = (name: string, v: number): void => {
      const px = `${Math.round(v)}px`;
      if (this.line!.style.getPropertyValue(name) !== px) this.line!.style.setProperty(name, px);
    };
    set('--device-text-x', r.left + (r.width - 640 * s) / 2 + at.x * s);
    set('--device-text-y', r.top + (r.height - 448 * s) / 2 + at.y * s);
  }

  /** The field's text to the game's keyboard, then what it kept back to the field. */
  private take(): void {
    if (!this.keys.keyboard.deviceEdit(deviceCodes(this.field.value))) return;   // scaling: again at the next frame
    this.dirty = false;
    this.show();
  }

  private show(): void {
    const kept = skbString(this.keys.keyboard.editing);
    if (this.field.value === kept) return;
    this.field.value = kept;
    const at = this.keys.keyboard.cursor;
    try { this.field.setSelectionRange(at, at); } catch { /* a field with no selection */ }
  }
}
