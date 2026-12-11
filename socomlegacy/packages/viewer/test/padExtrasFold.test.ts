// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControllerInput, boundKeys } from '../src/controllerInput';
import { noInput, PAD_BUTTON } from '../src/gamepad';
import { MIC_ENABLED_KEY } from '../src/gameMicrophone';
import { FEATURE_BINDS_KEY, FEATURE_DEFAULT_BINDS, featureBindsRecord, padBindsRecord, padExtrasKeyOf, type PadBinds, type Trigger } from '../src/padExtras';
import { holdRoundLineKeys } from '../src/roundLineKeys';
import { RoundTextLine } from '../src/roundTextLine';
import { installStreamerHotkey, readStreamer } from '../src/streamerMode';
import { SETUP_KEY } from '../src/startupSettings';

/**
 * BIND-COLUMN's review fold (redotcom-53's fresh review of 03629ffad1; product track, OT.R169):
 * B1 -- a page feature's key never fires while the round's /w line or the soft keyboard takes the key (neither is a DOM
 * field); Streamer mode's Ctrl+Shift+S still works in a text field. B2 -- no bound game key feeds a lane while the /w
 * line is open (the pad's slots still do). N4 -- a game key and a feature's chord agree: the chord is the feature's,
 * the plain key the game's (Fire on S does not fire on Ctrl+Shift+S, the default Streamer chord kept).
 */
const pad = () => ({
  index: 0, id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', connected: true, mapping: 'standard', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;
const profileKey = (p: Pad): string => `${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, p.buttons.length, p.axes.length])}`;
const binds = (second: Partial<Record<number, Trigger>>): PadBinds => ({
  second: Array.from({ length: 16 }, (_, i) => second[i] ?? null), primaryKeys: Array.from({ length: 16 }, () => null), notCarried: [],
});
const key = (type: 'keydown' | 'keyup', code: string, o: KeyboardEventInit = {}, target: EventTarget = document): void => {
  target.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...o }));
};
/** The round's /w line as it attaches (`../src/roundTextLine` `attachRoundTextKeys`): a taker, and its window listener. */
function openRoundLine(takes: (e: KeyboardEvent) => boolean): () => void {
  const release = holdRoundLineKeys(takes);
  const down = (e: KeyboardEvent): void => { if (takes(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  window.addEventListener('keydown', down, true);
  return () => { release(); window.removeEventListener('keydown', down, true); };
}
/** The open line takes every key its USB map reads (the letters among them), not Tab, the arrows or the modifiers. */
const lineLetters = (e: KeyboardEvent): boolean => /^Key[A-Z]$|^Digit\d$|^Space$/.test(e.code) && !e.ctrlKey && !e.altKey && !e.metaKey;

let offs: (() => void)[] = [];
beforeEach(() => { localStorage.clear(); boundKeys.clear(); offs = []; });
afterEach(() => { for (const f of offs) f(); localStorage.clear(); boundKeys.clear(); document.body.innerHTML = ''; });

describe('B1: a page feature\'s key, never while the player types', () => {
  beforeEach(() => {
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, mic: [{ kind: 'key', code: 'KeyM' }, null] }));
    offs.push(installStreamerHotkey(window, vi.fn()));       // the page's, installed first (`../src/pageEntry`)
  });
  it('the round\'s /w line open: an M typed there toggles no microphone', () => {
    offs.push(openRoundLine(lineLetters));
    key('keydown', 'KeyM', { key: 'm' });
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBeNull();
  });
  it('the soft keyboard open (its window listener stops the key): no microphone toggle', () => {
    const osk = (e: KeyboardEvent): void => { e.preventDefault(); e.stopPropagation(); };
    window.addEventListener('keydown', osk, true);
    offs.push(() => window.removeEventListener('keydown', osk, true));
    key('keydown', 'KeyM', { key: 'm' });
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBeNull();
  });
  it('with neither, M toggles it; Streamer mode\'s chord still works in a text field and over the open line', () => {
    key('keydown', 'KeyM', { key: 'm' });
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBe('off');
    const field = document.createElement('input');
    document.body.append(field);
    key('keydown', 'KeyS', { ctrlKey: true, shiftKey: true }, field);
    expect(readStreamer().on).toBe(true);
    offs.push(openRoundLine(lineLetters));
    key('keydown', 'KeyS', { ctrlKey: true, shiftKey: true });
    expect(readStreamer().on).toBe(false);
  });
});

/** The REAL round line (`../src/roundTextLine`) on a fake HUD: `kbmControls` false is a release build's line. */
function realLine(kbmControls: boolean, readOnly = false): RoundTextLine {
  let held = '';
  return new RoundTextLine({
    hud: { postMessage: () => undefined, setTextLine: (t: string) => { held = t; }, textLineText: () => held, roundStarts: () => 0 },
    whisper: () => undefined, sendChat: () => undefined, actors: () => [], sender: () => ({ id: 1, spectator: false }),
    width: () => 1, kbmControls, readOnly,
  });
}
/** Tab bound to Scoreboard's second slot, Fire's second on pad button 17; the match's reader with the line wired (`matchMount`). */
function tabRig(line: RoundTextLine) {
  const p = pad();
  localStorage.setItem(padExtrasKeyOf(profileKey(p)), padBindsRecord(binds({ [PAD_BUTTON.Select]: { kind: 'key', code: 'Tab' }, [PAD_BUTTON.R1]: { kind: 'button', button: 17 } })));
  const c = new ControllerInput();
  c.waitForRest = false;
  c.roundLine = line;                                       // `../src/matchMount`'s one wiring line
  const src = { getGamepads: () => [p] };
  c.poll(src); c.applyExtras(noInput(), false);
  key('keydown', 'Tab');                                    // the line takes no Tab: it reaches the reader
  p.buttons[17]!.pressed = true; p.buttons[17]!.value = 1;
  const read = () => { c.poll(src); return c.applyExtras(noInput(), false); };
  return { read };
}
const usb = (hid: number) => ({ hid, shift: false, capsLamp: false });

describe('B2 and R1: no bound game key while the player types in the /w line; the pad\'s slots always act', () => {
  it('R1, LATER 2020 (OT.R192): a release build\'s keyboard line is closed until Open text chat: Tab acts while it is closed, not while it is open, again once ENTER sends', () => {
    const line = realLine(false);
    expect(line.open).toBe(false);                          // handed over closed (roundTextLine.test.ts, OT.R192)
    const r = tabRig(line);
    expect(r.read().scoreboard).toBe(true);
    line.openChat(false);                                   // Open text chat (Enter by default)
    const open = r.read();
    expect(open.scoreboard).toBe(false);
    expect(open.fire).toBe(true);                           // the pad's second slot still holds Fire
    line.key(usb(0x0b)); line.key(usb(0x28));               // 'h', ENTER: sent and closed
    expect([line.open, line.text]).toEqual([false, '']);
    expect(r.read().scoreboard).toBe(true);
  });
  it('R1, the REQUIRED test -- touch and the Xbox class (the original\'s line, no open state; LATER 2020 unchanged): Tab shows the board with the line empty, not while it holds text, again once it is sent or cleared', () => {
    const line = realLine(false, true);
    expect(line.open).toBe(false);                          // its text: empty when handed over
    const r = tabRig(line);
    expect(r.read().scoreboard).toBe(true);                 // an empty line: the key acts all match
    line.key(usb(0x0b));                                    // 'h' typed
    expect(line.text).toBe('h');
    const typing = r.read();
    expect(typing.scoreboard).toBe(false);
    expect(typing.fire).toBe(true);                         // the pad's second slot still holds Fire
    line.key(usb(0x2a));                                    // Backspace: cleared
    expect(r.read().scoreboard).toBe(true);
    line.key(usb(0x0b)); line.key(usb(0x0c));
    expect(r.read().scoreboard).toBe(false);
    line.key(usb(0x28));                                    // ENTER: sent
    expect(line.text).toBe('');
    expect(r.read().scoreboard).toBe(true);
  });
  it('a development build\'s line (kbmControls true): Tab acts while it is closed, not while it is opened (tilde)', () => {
    const line = realLine(true);
    expect(line.open).toBe(false);
    const r = tabRig(line);
    expect(r.read().scoreboard).toBe(true);
    line.key(usb(0x35));                                    // tilde opens it, untyped
    expect(line.open).toBe(true);
    const open = r.read();
    expect(open.scoreboard).toBe(false);
    expect(open.fire).toBe(true);
  });
});

describe('N4: a game key and a feature\'s chord agree', () => {
  it('Fire on S: Ctrl+Shift+S toggles Streamer mode and fires nothing; S alone fires', () => {
    const p = pad();
    localStorage.setItem(padExtrasKeyOf(profileKey(p)), padBindsRecord(binds({ [PAD_BUTTON.R1]: { kind: 'key', code: 'KeyS' } })));
    offs.push(installStreamerHotkey(window, vi.fn()));
    const c = new ControllerInput();
    c.waitForRest = false;
    const src = { getGamepads: () => [p] };
    c.poll(src); c.applyExtras(noInput(), false);
    key('keydown', 'KeyS', { ctrlKey: true, shiftKey: true });
    c.poll(src);
    expect(readStreamer().on).toBe(true);
    expect(c.applyExtras(noInput(), false).fire).toBe(false);
    key('keyup', 'KeyS');
    key('keydown', 'KeyS');
    c.poll(src);
    expect(c.applyExtras(noInput(), false).fire).toBe(true);
  });
});

/**
 * Low fold L2: the match's reader tells a release line from a development one by how it reads when handed over (a line is
 * made closed: a development line reads closed until tilde or ENTER; a release line has no open state). `RoundTextLine`
 * keeps its `gated` private (`../src/roundTextLine`, outside this claim), so the inference stays -- held here: should a
 * development line ever be handed over open, or the hand-over move after the line could take a key, this fails.
 */
describe('L2: the hand-over\'s premise -- a development line is handed over closed, at once', () => {
  it('a development line reads closed when made; LATER 2020: so does a release keyboard line, and the touch / Xbox line reads its text (empty); the match hands it over on the next line', () => {
    expect(realLine(true).open).toBe(false);
    expect(realLine(false).open).toBe(false);
    expect(realLine(false, true).open).toBe(false);
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/matchMount.ts'), 'utf-8').split(/\r?\n/);
    const mount = src.findIndex((l) => l.includes('const typed = line ? mountRoundTextLine({'));
    const end = src.findIndex((l, i) => i > mount && l.trim() === '}) : null;');
    expect(mount).toBeGreaterThan(0);
    expect(src[end + 1]!.trim().startsWith('if (typed) gamePad.input.roundLine = typed.line;')).toBe(true);
  });
});

