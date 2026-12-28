// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ControllerInput } from '../src/controllerInput';
import { noInput, PAD_BUTTON } from '../src/gamepad';
import { Hud } from '../src/hud';
import { bindHudHistory } from '../src/hudHistoryInput';
import { EMPTY_PAD_BINDS } from '../src/padExtras';
import { PROFANITY_FILTER_KEY, saveProfanityFilter } from '../src/profanityFilter';
import { mountRoundTextLine } from '../src/roundTextLine';
import { setStreamerMode, saveStreamerRow, STREAMER_KEYS } from '../src/streamerMode';
import { roundChatPost } from '../src/matchMessages';
import { abortLines } from '../src/matchAbort';

const { L2, R2, Square, R1 } = PAD_BUTTON;
/** A browser's own event for another tab's write: it carries the key's new value and this storage area. */
const fromOtherTab = (key: string | null, newValue: string | null) => new StorageEvent('storage', { key, newValue, storageArea: localStorage });
const cleanup: (() => void)[] = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  setStreamerMode(false);
  saveProfanityFilter('slurs');
});

function setup(triggerRest = 0) {
  const hud = new Hud(), input = new ControllerInput(), canvas = document.createElement('canvas');
  hud.setVisible(true);
  const signal = new AbortController();
  const privacy = { external: true, connected: true };
  bindHudHistory(canvas, hud, input, { external: () => privacy.external, connected: () => privacy.connected }, signal.signal);
  const target = new EventTarget();
  const { dispose } = mountRoundTextLine({
    hud, win: target, online: () => true, kbmControls: false, readOnly: false, whisper() {}, actors: () => [], sender: () => null,
    chatKeys: () => ({ all: [{ kind: 'key', code: 'KeyT' }], team: [{ kind: 'key', code: 'KeyY' }] }),
  });
  cleanup.push(() => { signal.abort(); dispose(); });
  const key = (code: string) => target.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true }));
  const tick = () => {
    hud.step(0.5);
    return hud.state().model.banner.flatMap(m => m.lines.map(l => l.text));
  };
  const poll = (now: number, ...held: number[]) => {
    input.pressClock = () => now;
    return input.poll({ getGamepads: () => [{
      index: 0, id: 'test', connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 18 }, (_, i) => ({
        pressed: held.includes(i), value: held.includes(i) ? 1 : (i === L2 || i === R2) ? triggerRest : 0,
      })),
    }] });
  };
  poll(0);
  for (let i = 1; i <= 15; i++) hud.postMessage(String(i));
  hud.step(12);
  return { hud, input, canvas, signal, privacy, key, poll, tick };
}

describe('HUD scrollback input ownership', () => {
  it.each([L2, R2])('returns trigger %i to the game after a noisy release', trigger => {
    const { key, poll, input } = setup(0.02);
    input.config.bindings[Square] = trigger;
    key('KeyT');
    expect(poll(10)?.buttons[Square]?.value).toBe(0);
    expect(poll(20, trigger)?.buttons[Square]?.pressed).toBe(false);
    key('Escape');
    expect(poll(30, trigger)?.buttons[Square]?.pressed).toBe(false);
    expect(poll(40)?.buttons[Square]?.pressed).toBe(false);
    expect(poll(50, trigger)?.buttons[Square]?.pressed).toBe(true);
  });

  it.each([false, true])('clears a composer draft and its fade across disconnect (open = %s)', open => {
    const { hud, privacy, tick } = setup();
    hud.setTextLine('old room', open);
    tick();
    expect(hud.state().model.textLine?.text).toBe('old room');
    privacy.connected = false;
    tick();
    expect(hud.textLineText()).toBe('');
    expect(hud.state().model.textLine).toBeNull();
    privacy.connected = true;
    tick();
    expect(hud.state().model.textLine).toBeNull();
  });

  // The row's second reader: /testroom's abort (main.ts, TESTROOM_ABORT_ADAPTATION) closes the client and posts the
  // dialog's lines while the client still reads open; the close arrives a frame later. The ordinary window keeps them on
  // their own clocks, as on the release branch; only the recall and the composer go.
  it('a dropped connection leaves the ordinary window on its own clocks, in /testroom\'s abort order', () => {
    const { hud, privacy, tick } = setup();
    const lines = abortLines(false);
    for (const line of lines) hud.postMessage(line);
    const shown = tick();
    expect(shown.join('\n')).toBe(lines.join('\n'));
    privacy.connected = false;
    expect(tick()).toEqual(shown);
    expect(tick()).toEqual(shown);
    hud.step(30);
    expect(tick()).toEqual([]);
  });

  it('keeps new denied messages out of both windows after tightening privacy', () => {
    const { hud, key, tick } = setup();
    setStreamerMode(true);
    saveStreamerRow('chatIn', 'off');
    const post = roundChatPost({ hud, external: () => true, self: () => 1 });
    const event = { type: 'chat', sender: 2, name: 'Other', text: 'blocked', round: { side: null, dead: false } } as const;
    post(event);
    post({ ...event, sender: 1, name: 'Self', text: 'visible' });
    expect(tick().join(' ')).not.toContain('blocked');
    hud.step(10); key('KeyT');
    const recalled = tick().join(' ');
    expect(recalled).toContain('visible');
    expect(recalled).not.toContain('blocked');
  });
  it('reads the actual remapped line, takes the wheel before gameplay and detaches at teardown', () => {
    const { canvas, signal, key, tick } = setup();
    const game = vi.fn();
    canvas.addEventListener('wheel', game);
    const wheel = (deltaY: number) => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, cancelable: true }));
    key('Enter');
    expect(wheel(-100)).toBe(true);
    key('KeyY');
    expect(wheel(-100)).toBe(false);
    expect(tick().at(-1)).toBe('14');
    expect(wheel(100)).toBe(false);
    expect(tick().at(-1)).toBe('15');
    key('Escape');
    expect(wheel(-100)).toBe(true);
    key('KeyT');
    signal.abort();
    expect(wheel(-100)).toBe(true);
    expect(game).toHaveBeenCalledTimes(3);
  });

  it('takes fresh physical triggers before rebinding, repeats and masks through release after send', () => {
    const { key, poll, tick, input } = setup();
    input.config.bindings[Square] = R2;
    input.binds = { ...EMPTY_PAD_BINDS, second: EMPTY_PAD_BINDS.second.map((k, i) => i === R1 ? { kind: 'button', button: R2 } : k) };
    key('KeyT');
    expect(poll(30, L2)?.buttons[L2]?.pressed).toBe(false);
    expect(tick().at(-1)).toBe('14');
    poll(300, L2); expect(tick().at(-1)).toBe('14');
    poll(410, L2); expect(tick().at(-1)).toBe('13');
    poll(515, L2); expect(tick().at(-1)).toBe('12');
    const read = poll(550, R2);
    expect(read?.buttons[R2]?.pressed).toBe(false);
    expect(read?.buttons[Square]?.pressed).toBe(false);
    expect(tick().at(-1)).toBe('13');
    expect(input.applyExtras(noInput(), false).fire).toBe(false);
    key('Enter');
    expect(poll(590, R2)?.buttons[Square]?.pressed).toBe(false);
    expect(input.applyExtras(noInput(), false).fire).toBe(false);
    poll(610);
    expect(poll(660, R2)?.buttons[Square]?.pressed).toBe(true);
    expect(input.applyExtras(noInput(), false).fire).toBe(true);
  });

  it('a held trigger on entry is no new scroll and an editor button stays withheld after editing', () => {
    const { key, poll, tick, input } = setup();
    poll(30, L2);
    key('KeyT');
    poll(40, L2); poll(900, L2); expect(tick().at(-1)).toBe('15');
    key('Escape');
    poll(960);
    let editing = true;
    const pad = vi.fn();
    input.editorActive = () => editing;
    input.editorPad = pad;
    expect(poll(1000, Square, R2)?.buttons.some(b => b.pressed)).toBe(false);
    expect(pad.mock.calls[0]?.[0].buttons[Square].pressed).toBe(true);
    editing = false;
    expect(poll(1020, Square)?.buttons[Square]?.pressed).toBe(false);
    poll(1050);
    expect(poll(1100, Square)?.buttons[Square]?.pressed).toBe(true);
  });

  // The first reader on 055868edd1: the triggers' held state outlived a controller swap they never saw (made while the
  // editor held the pad; `moved` covers only a swap frame the triggers are given).
  it('a replacement controller the triggers did not see arrive needs a fresh L2 press to scroll', () => {
    const { key, tick, input } = setup();
    const read = (now: number, id: string, ...held: number[]) => {
      input.pressClock = () => now;
      return input.poll({ getGamepads: () => [{
        index: 0, id, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: held.includes(i), value: held.includes(i) ? 1 : 0 })),
      }] });
    };
    read(10, 'test');
    let editing = true;
    input.editorActive = () => editing;
    input.editorPad = () => {};
    read(20, 'second', L2);
    editing = false;
    key('KeyT');
    read(30, 'second', L2);
    expect(tick().at(-1)).toBe('15');
    read(40, 'second');
    read(50, 'second', L2);
    expect(tick().at(-1)).toBe('14');
  });

  it('tightening privacy discards recall without changing the ordinary live window', () => {
    const s = setup();
    s.hud.postMessage('permitted before change');
    s.tick();
    s.privacy.external = false;
    expect(s.tick()).toEqual(['permitted before change']);
    s.key('KeyT');
    expect(s.tick()).toEqual([]);
  });

  it('a stricter filter between frames permanently clears recall, even when changed back', () => {
    const s = setup();
    saveProfanityFilter('all');
    saveProfanityFilter('slurs');
    s.key('KeyT');
    expect(s.tick()).toEqual([]);
  });

  // C108-2: another tab tightens and restores before this one handles either event; storage then holds the restored
  // value at both, so only each event's own new value carries the tightening. As in a browser, the other tab's last
  // write is already in this tab's storage when its events arrive.
  it('a stricter filter set and restored in another tab clears recall, from the events\' own values', () => {
    const s = setup();
    const win = s.canvas.ownerDocument.defaultView!;
    localStorage.setItem(PROFANITY_FILTER_KEY, 'slurs');
    win.dispatchEvent(fromOtherTab(PROFANITY_FILTER_KEY, 'on'));
    win.dispatchEvent(fromOtherTab(PROFANITY_FILTER_KEY, 'slurs'));
    s.key('KeyT');
    expect(s.tick()).toEqual([]);
  });

  it('a filter loosened in another tab keeps recall', () => {
    const s = setup();
    localStorage.setItem(PROFANITY_FILTER_KEY, 'off');
    s.canvas.ownerDocument.defaultView!.dispatchEvent(fromOtherTab(PROFANITY_FILTER_KEY, 'off'));
    s.key('KeyT');
    expect(s.tick()).toHaveLength(8);
  });

  it('storage cleared in another tab after a loosening reads as the default, a tightening that clears recall', () => {
    const s = setup();
    const win = s.canvas.ownerDocument.defaultView!;
    localStorage.removeItem(PROFANITY_FILTER_KEY);
    win.dispatchEvent(fromOtherTab(PROFANITY_FILTER_KEY, 'off'));
    win.dispatchEvent(fromOtherTab(null, null));
    s.key('KeyT');
    expect(s.tick()).toEqual([]);
  });

  // The first reader on 055868edd1: Streamer mode and its 'Chat from others' row, changed in another tab, have the same
  // flaw -- each event was passed on with no value and the choice reread, so a tightening then a restore went unseen.
  // Storage already holds the restored state when the events arrive, as in a browser.
  it('Chat from others tightened and restored in another tab clears recall, from the events\' own values', () => {
    setStreamerMode(true);   // this tab: on, 'matches-friends'
    const s = setup();
    const win = s.canvas.ownerDocument.defaultView!;
    win.dispatchEvent(fromOtherTab(STREAMER_KEYS.chatIn, 'off'));
    win.dispatchEvent(fromOtherTab(STREAMER_KEYS.chatIn, 'matches-friends'));
    s.key('KeyT');
    expect(s.tick()).toEqual([]);
  });

  it('Streamer mode turned on and off in another tab clears recall, from the events\' own values', () => {
    const s = setup();   // off: everyone
    const win = s.canvas.ownerDocument.defaultView!;
    win.dispatchEvent(fromOtherTab(STREAMER_KEYS.chatIn, 'matches-friends'));
    win.dispatchEvent(fromOtherTab(STREAMER_KEYS.on, 'on'));
    win.dispatchEvent(fromOtherTab(STREAMER_KEYS.chatIn, 'everyone'));
    win.dispatchEvent(fromOtherTab(STREAMER_KEYS.on, 'off'));
    s.key('KeyT');
    expect(s.tick()).toEqual([]);
  });

  // The second reader on 055868edd1: the settings import's synthetic key-only events (`announceWritten`) carry no value
  // and no storage area; they are judged by storage read again, never as the default. The recall is open throughout, so
  // the event alone decides.
  it.each(['filter', 'streamer'] as const)('a synthetic key-only event after a tightening write clears recall (%s)', which => {
    if (which === 'streamer') setStreamerMode(true);
    const s = setup();
    s.key('KeyT');
    expect(s.tick()).toHaveLength(8);
    const key = which === 'filter' ? PROFANITY_FILTER_KEY : STREAMER_KEYS.chatIn;
    localStorage.setItem(key, which === 'filter' ? 'on' : 'off');
    s.canvas.ownerDocument.defaultView!.dispatchEvent(new StorageEvent('storage', { key }));
    expect(s.tick()).toEqual([]);
  });

  it('partial wheel travel and held trigger repeats never cross a new opener', () => {
    const s = setup();
    const up = () => s.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -25, cancelable: true }));
    s.key('KeyT');
    up(); s.poll(25, L2);
    s.key('Escape');
    s.key('KeyT');
    up(); s.poll(500, L2);
    expect(s.tick().at(-1)).toBe('15');
  });

  for (const privacy of ['external', 'connected', 'streamer', 'censor'] as const) {
    it('never replays earlier rows on stricter ' + privacy, () => {
      const s = setup();
      s.key('KeyT');
      expect(s.tick()).toHaveLength(8);
      s.hud.postMessage('pending');
      if (privacy === 'streamer') setStreamerMode(true);
      else if (privacy === 'censor') saveProfanityFilter('all');
      else s.privacy[privacy] = false;
      // A dropped connection ends the recall, so the live window shows its post on its own clock (the second reader).
      expect(s.tick()).toEqual(privacy === 'connected' ? ['pending'] : []);
      s.key('Escape');
      s.privacy.connected = true;
      s.key('KeyT');
      expect(s.tick()).toEqual([]);
    });
  }
});
