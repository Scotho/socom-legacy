// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FEATURE_BINDS_KEY, FEATURE_DEFAULT_BINDS, KEY_READ_FEATURES, PAGE_FEATURES, featureBindsRecord, parseFeatureBinds, type PageFeature } from '../src/padExtras';
import { FEATURE_BIND_BASE, KEY_READ_PAD_REFUSED_WORDS, keyReadSwapRefusedWords, PadBinding, type BindingEvent } from '../src/padBinding';
import { FEATURE_ABOUT } from '../src/console/render/remap';

/**
 * The fresh review of the pad batch (e8dcf57e84), SF-3 (product track; a browser adaptation, OT.R28 / OT.R169; MISSION
 * OT.R192): the four rows read by their own key listeners (`KEY_READ_FEATURES`: Show scoreboard, Open text chat, Open team
 * chat, Damage report) take a KEY only. A controller button pressed in their listen is refused with words
 * (`KEY_READ_PAD_REFUSED_WORDS`) and never stored, the listen kept; a key still binds; every other page feature's row
 * still takes a pad button; a pad trigger stored on one of the four (this branch's earlier builds) reads unbound; and the
 * rows' about text says they are keyboard keys.
 */
const pad = () => ({
  index: 0, id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', connected: true, mapping: 'standard',
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;
const hold = (p: Pad, ...down: number[]): void => { p.buttons.forEach((b, i) => { b.pressed = down.includes(i); b.value = b.pressed ? 1 : 0; }); };
const rowOf = (id: PageFeature): number => FEATURE_BIND_BASE + PAGE_FEATURES.findIndex((f) => f.id === id);
const KEY_READ = [...KEY_READ_FEATURES];
const SQUARE = 2;

function rig() {
  const p = pad();
  let t = 5000;
  const b = new PadBinding({ pads: { getGamepads: () => [p] }, now: () => t, holdMs: 0 });
  const events: BindingEvent[] = [];
  b.onChange((e) => { events.push(e); });
  const step = (...down: number[]): void => { hold(p, ...down); b.frame(t += 16); };
  b.frame(t);
  return { p, b, events, step };
}
const keyDown = (code: string): void => { document.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true })); };

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('SF-3: the four key-read rows take a key only', () => {
  it('the four are scoreboard, chatAll, chatTeam and damageReport', () => {
    expect([...KEY_READ].sort()).toEqual(['chatAll', 'chatTeam', 'damageReport', 'scoreboard']);
    expect(KEY_READ_PAD_REFUSED_WORDS).toBe('This one takes a key.');
  });

  for (const id of KEY_READ) {
    for (const slot of [0, 1] as const) {
      it(`${id}, slot ${slot}: a pad press binds nothing and is refused with the words; the listen is kept`, () => {
        const r = rig();
        const before = localStorage.getItem(FEATURE_BINDS_KEY);
        const was = r.b.features()[id];
        expect(r.b.listen(rowOf(id), slot)).toBe(true);
        r.step();
        r.step(SQUARE);
        expect(r.events.some((e) => e.kind === 'slot')).toBe(false);
        const refused = r.events.filter((e): e is Extract<BindingEvent, { kind: 'refused' }> => e.kind === 'refused');
        expect(refused.at(-1)?.words).toBe(KEY_READ_PAD_REFUSED_WORDS);
        expect(r.b.listening()).toBe(rowOf(id));
        expect(r.b.features()[id]).toEqual(was);
        expect(localStorage.getItem(FEATURE_BINDS_KEY)).toBe(before);
        r.b.cancel();
      });
    }
  }

  it('a key still binds on each of the four', () => {
    for (const id of KEY_READ) {
      const r = rig();
      r.b.listen(rowOf(id), 1);
      r.step();
      keyDown('KeyK');
      expect(r.events.at(-1), id).toEqual({ kind: 'slot', action: rowOf(id), slot: 1 });
      expect(r.b.features()[id][1], id).toEqual({ kind: 'key', code: 'KeyK' });
      localStorage.clear();
    }
  });

  it('every other page feature row still takes a pad button', () => {
    for (const { id } of PAGE_FEATURES.filter((f) => !KEY_READ_FEATURES.has(f.id))) {
      const r = rig();
      r.b.listen(rowOf(id), 1);
      r.step();
      r.step(SQUARE);
      expect(r.events.at(-1), id).toEqual({ kind: 'slot', action: rowOf(id), slot: 1 });
      expect(r.b.features()[id][1], id).toEqual({ kind: 'button', button: SQUARE });
      localStorage.clear();
    }
  });

  it('a pad trigger stored on one of the four reads unbound; a key there and a pad trigger elsewhere are kept', () => {
    const rec = featureBindsRecord({
      ...FEATURE_DEFAULT_BINDS,
      scoreboard: [{ kind: 'key', code: 'Tab' }, { kind: 'button', button: 8 }],
      chatAll: [{ kind: 'combo', modifier: 4, button: 0 }, null],
      chatTeam: [{ kind: 'button', button: 3 }, { kind: 'key', code: 'Slash' }],
      damageReport: [{ kind: 'button', button: 5 }, null],
      mic: [{ kind: 'button', button: 9 }, null],
    });
    const f = parseFeatureBinds(rec);
    expect(f.scoreboard).toEqual([{ kind: 'key', code: 'Tab' }, null]);
    expect(f.chatAll).toEqual([null, null]);
    expect(f.chatTeam).toEqual([null, { kind: 'key', code: 'Slash' }]);
    expect(f.damageReport).toEqual([null, null]);
    expect(f.mic).toEqual([{ kind: 'button', button: 9 }, null]);
  });

  it('the four rows\' about text says they are keyboard keys', () => {
    for (const id of KEY_READ) expect(FEATURE_ABOUT[id], id).toMatch(/keyboard key/i);
  });
});

/**
 * Codex's review of aa57ac6f9b, finding 1; the main controller's ruling R538 (1) (product track, a browser adaptation): a
 * swap never moves a controller trigger into a key-read row. A slot holding a pad trigger, listened, given the key a
 * key-read row holds, is REFUSED with words naming that row -- no question asked (a Replace would unbind the row), the listen
 * kept, both rows as they were. A key swapped into a key-read row, a pad press on a key-read row (SF-3) and a swap between
 * two ordinary rows are unchanged.
 */
describe('R538 (1): a swap never moves a pad trigger into a key-read row', () => {
  const seed = (rows: Partial<Record<PageFeature, [unknown, unknown]>>): void => {
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, ...rows } as never));
  };
  const kinds = (events: BindingEvent[]): string[] => events.map((e) => e.kind);

  it("Streamer mode on a pad button, given Tab (Show scoreboard's): refused with the words, no swap offered, nothing lost", () => {
    seed({ streamer: [{ kind: 'key', code: 'KeyS', ctrl: true, shift: true }, { kind: 'button', button: SQUARE }] });
    const r = rig();
    const before = localStorage.getItem(FEATURE_BINDS_KEY);
    expect(r.b.listen(rowOf('streamer'), 1)).toBe(true);
    r.step();
    keyDown('Tab');
    expect(kinds(r.events)).not.toContain('conflict');
    const refused = r.events.filter((e): e is Extract<BindingEvent, { kind: 'refused' }> => e.kind === 'refused');
    expect(refused.at(-1)?.words).toBe(keyReadSwapRefusedWords('Show scoreboard'));
    expect(keyReadSwapRefusedWords('Show scoreboard')).toBe('Show scoreboard takes a key, so it cannot swap with a controller button.');
    expect(r.b.listening()).toBe(rowOf('streamer'));
    // Every answer path there is: no question stands, so neither Swap nor Replace writes anything; Cancel ends the listen.
    r.b.answer('swap');
    r.b.answer('replace');
    expect(localStorage.getItem(FEATURE_BINDS_KEY)).toBe(before);
    r.b.cancel();
    expect(r.b.features().scoreboard[0]).toEqual({ kind: 'key', code: 'Tab' });
    expect(r.b.features().streamer[1]).toEqual({ kind: 'button', button: SQUARE });
  });

  it("a game action's second slot holding a pad button, given Tab: refused the same, both kept", () => {
    const r = rig();
    const b = r.b.input.binds;
    const second = [...b.second];
    second[5] = { kind: 'button', button: SQUARE };
    r.b.input.saveBinds({ ...b, second });
    r.b.listen(5, 1);
    r.step();
    keyDown('Tab');
    expect(kinds(r.events)).not.toContain('conflict');
    expect(r.events.at(-1)).toMatchObject({ kind: 'refused', words: keyReadSwapRefusedWords('Show scoreboard') });
    r.b.cancel();
    expect(r.b.input.binds.second[5]).toEqual({ kind: 'button', button: SQUARE });
    expect(r.b.features().scoreboard[0]).toEqual({ kind: 'key', code: 'Tab' });
  });

  it('mirror: a KEY swapped into a key-read row is still offered and swaps', () => {
    seed({ streamer: [{ kind: 'key', code: 'KeyS', ctrl: true, shift: true }, { kind: 'key', code: 'KeyJ' }] });
    const r = rig();
    r.b.listen(rowOf('streamer'), 1);
    r.step();
    keyDown('Tab');
    expect(r.events.at(-1)).toMatchObject({ kind: 'conflict', question: { occupied: rowOf('scoreboard'), swap: true } });
    r.b.answer('swap');
    expect(r.b.features().scoreboard[0]).toEqual({ kind: 'key', code: 'KeyJ' });
    expect(r.b.features().streamer[1]).toEqual({ kind: 'key', code: 'Tab' });
  });

  it('mirror: a pad button pressed on a key-read row is still refused (SF-3), even one another row holds', () => {
    seed({ streamer: [{ kind: 'key', code: 'KeyS', ctrl: true, shift: true }, { kind: 'button', button: SQUARE }] });
    const r = rig();
    r.b.listen(rowOf('scoreboard'), 1);
    r.step();
    r.step(SQUARE);
    expect(kinds(r.events)).not.toContain('conflict');
    expect(r.events.at(-1)).toMatchObject({ kind: 'refused', words: KEY_READ_PAD_REFUSED_WORDS });
    r.b.cancel();
    expect(r.b.features().scoreboard).toEqual([{ kind: 'key', code: 'Tab' }, null]);
    expect(r.b.features().streamer[1]).toEqual({ kind: 'button', button: SQUARE });
  });

  it('mirror: a swap between two ordinary rows is unchanged', () => {
    seed({
      streamer: [{ kind: 'key', code: 'KeyS', ctrl: true, shift: true }, { kind: 'button', button: SQUARE }],
      mic: [null, { kind: 'button', button: 3 }],
    });
    const r = rig();
    r.b.listen(rowOf('streamer'), 1);
    r.step();
    r.step(3);
    expect(r.events.at(-1)).toMatchObject({ kind: 'conflict', question: { occupied: rowOf('mic'), swap: true } });
    r.b.answer('swap');
    expect(r.b.features().streamer[1]).toEqual({ kind: 'button', button: 3 });
    expect(r.b.features().mic[1]).toEqual({ kind: 'button', button: SQUARE });
  });
});
