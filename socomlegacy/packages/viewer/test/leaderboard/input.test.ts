// @vitest-environment jsdom
/**
 * LATER 1798 stage 2b (product track, OT.R53; a browser adaptation with no original): the leaderboard's console input.
 * Keys and the Gamepad API go through stage 2a's pure model (`../../src/leaderboard/focus.ts` `buttonOfKey`, `buttonOfPad`,
 * `step`): the D-pad or arrows move, Cross opens, Circle backs out, Square finds, Triangle the period, L1 / R1 the board,
 * L2 / R2 the page. A key typed in the find field is the field's. The prompt bar draws the same buttons with the shared
 * glyphs (`../../src/site/glyphs.ts`) and presses them on a click or a tap. The pad is polled only while one is connected.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { leaderboardPage, type LeaderboardDeps, type LeaderboardFetch } from '../../src/leaderboard/leaderboardPage';

const row = (pos: number, name: string) => ({
  pos, name, clan: null, medal: 3, score: 2000 - pos, kills: 100, deaths: 50, kd: 2, hsPct: 40, hitPct: 20, plants: 1, defuses: 1, rescues: 1,
  objectives: 3, assists: 2, timeSec: 3600, games: 9, respawnKills: 1,
});
function central(total = 60) {
  const asked: string[] = [];
  const fetchJson: LeaderboardFetch = async (url) => {
    asked.push(url);
    if (url.startsWith('/api/ladder/leaders')) {
      return { status: 200, body: { period: 'all', qualifier: 100, boards: { score: null, kills: null, kd: null, hs: null, objectives: null }, top3: [1, 2, 3].map((p) => ({ ...row(p, `P${p}`), topMap: null })) } };
    }
    const from = Number(/from=(\d+)/.exec(url)?.[1] ?? 4);
    const count = Number(/count=(\d+)/.exec(url)?.[1] ?? 25);
    const by = /by=(\w+)/.exec(url)?.[1] ?? 'score';
    const period = /period=(\w+)/.exec(url)?.[1] ?? 'all';
    return { status: 200, body: { by, period, total, from, qualifier: null, assistsSince: null, rows: Array.from({ length: Math.max(0, Math.min(count, total - from + 1)) }, (_, i) => row(from + i, `P${from + i}`)) } };
  };
  return { asked, fetchJson };
}

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const lastBoard = (asked: string[]): string => [...asked].reverse().find((u) => u.startsWith('/api/ladder/board') && !u.includes('count=3')) ?? '';
const key = (target: EventTarget, k: string, repeat = false): void => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, repeat, bubbles: true, cancelable: true })); };

async function mount(c = central(), over: LeaderboardDeps = {}): Promise<HTMLElement> {
  const root = leaderboardPage({ fetchJson: c.fetchJson, base: '/', ...over });
  document.body.append(root);
  await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
  return root;
}

afterEach(() => { document.body.replaceChildren(); window.history.replaceState(null, '', '/'); });

describe('the keyboard, through focus.ts', () => {
  it('Down and Up move the focused item through the podium and the rows; the detail follows', async () => {
    const root = await mount();
    const first = root.querySelector<HTMLElement>('.lb-card--first')!;
    first.focus();
    key(first, 'ArrowDown');
    expect(root.querySelectorAll('.lb-card')[1]!.classList.contains('is-focus')).toBe(true);
    expect(document.activeElement).toBe(root.querySelectorAll('.lb-card')[1]);
    for (let i = 0; i < 2; i++) key(document.activeElement!, 'ArrowDown');
    const r4 = root.querySelector<HTMLElement>('.lb-row')!;
    expect(r4.classList.contains('is-focus')).toBe(true);
    expect(document.activeElement).toBe(r4);
    expect(text(root.querySelector('.lb-detail .project-ident-name'))).toBe('P4');
    key(r4, 'ArrowUp');
    expect(text(root.querySelector('.lb-detail .project-ident-name'))).toBe('P3');
    // a focused item is the one tab stop of the list (roving)
    expect([...root.querySelectorAll('[data-item]')].filter((e) => (e as HTMLElement).tabIndex === 0)).toHaveLength(1);
  });

  it('E / Q (R1 / L1) the board, wrapping; C / Z (R2 / L2) the page; T (Triangle) the period', async () => {
    const c = central();
    const root = await mount(c);
    key(document.body, 'e');
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=kills&period=all&from=4&count=25'));
    key(document.body, 'q');
    // LATER 1798 stage 6: wrapping back past Score: Clans, W/L, Wins, then Respawn kills
    for (let i = 0; i < 4; i++) key(document.body, 'q');
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=respawnKills&period=all&from=4&count=25'));
    key(document.body, 'c');
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=respawnKills&period=all&from=29&count=25'));
    key(document.body, 'z');
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=respawnKills&period=all&from=4&count=25'));
    key(document.body, 'z');                                   // no page before the first: nothing asked
    key(document.body, 't');
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=respawnKills&period=week&from=4&count=25'));
    expect(root.querySelector('.lb-period button[aria-checked="true"]')?.getAttribute('data-period')).toBe('week');
  });

  it('F (Square) goes to the find field; a key typed there is the field\'s', async () => {
    const c = central();
    const root = await mount(c);
    key(document.body, 'f');
    const input = root.querySelector<HTMLInputElement>('form.lb-find input')!;
    expect(document.activeElement).toBe(input);
    const n = c.asked.length;
    for (const k of ['e', 'q', 'c', 't', 'ArrowDown', 'Escape', 'Enter']) key(input, k);
    await new Promise((r) => setTimeout(r, 0));
    expect(c.asked.length).toBe(n);
    expect(document.activeElement).toBe(input);
  });

  it('Left or Circle goes to the rail; Down moves along it; Cross picks the board and comes back to the list', async () => {
    const c = central();
    const root = await mount(c);
    const r4 = root.querySelector<HTMLElement>('.lb-row')!;
    r4.focus();
    key(r4, 'ArrowLeft');
    expect(document.activeElement).toBe(root.querySelector('.lb-rail button[data-by="score"]'));
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(root.querySelector('.lb-rail button[data-by="kills"]'));
    key(document.activeElement!, 's');                        // S is Down in the launcher's map
    expect(document.activeElement).toBe(root.querySelector('.lb-rail button[data-by="kd"]'));
    key(document.activeElement!, 'ArrowRight');
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=kd&period=all&from=4&count=25'));
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('.lb-card--first')));
  });

  // LATER 2047 (R550 (i)): the keyboard's Circle (Escape, Backspace) on the rail leaves for the launcher's Online tab.
  it('Escape (Circle) on the rail leaves for the launcher\'s Online tab; on the list it only goes to the rail', async () => {
    const opened: string[] = [];
    const root = await mount(central(), { open: (href) => { opened.push(href); } });
    const r4 = root.querySelector<HTMLElement>('.lb-row')!;
    r4.focus();
    key(r4, 'Escape');
    expect(document.activeElement).toBe(root.querySelector('.lb-rail button[data-by="score"]'));
    expect(opened).toEqual([]);
    key(document.activeElement!, 'Escape');
    expect(opened).toEqual(['/online']);
  });

  it('Cross (Enter) on an item opens its card; Cross again opens the record; Circle (Escape) shuts it', async () => {
    const opened: string[] = [];
    const root = await mount(central(), { open: (href) => { opened.push(href); } });
    const r4 = root.querySelector<HTMLElement>('.lb-row')!;
    r4.focus();
    key(r4, 'Enter');
    expect(root.classList.contains('is-card-open')).toBe(true);
    expect(r4.classList.contains('is-open')).toBe(true);
    key(document.activeElement!, 'Enter');
    expect(opened).toEqual(['/player/P4']);
    key(document.activeElement!, 'Escape');
    expect(root.classList.contains('is-card-open')).toBe(false);
    expect(document.activeElement).toBe(r4);
  });

  it('the seat-boards review, item 2 (WCAG 2.1.4): a letter or Backspace on a link outside the board does nothing; on the list it acts', async () => {
    const c = central();
    const root = await mount(c);
    const outside = document.createElement('a');
    outside.href = '/elsewhere';
    document.body.append(outside);
    const play = root.querySelector<HTMLAnchorElement>('a.sp-home')!;
    const n = c.asked.length;
    for (const target of [outside, play]) {
      target.focus();
      for (const k of ['e', 'q', 'c', 'z', 't', 'f', 'Backspace']) key(target, k);
    }
    await new Promise((r) => setTimeout(r, 0));
    expect(c.asked.length).toBe(n);
    expect(document.activeElement).toBe(play);
    const r4 = root.querySelector<HTMLElement>('.lb-row')!;
    r4.focus();
    key(r4, 'e');
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=kills&period=all&from=4&count=25'));
  });

  it('Enter on a link or a button is the browser\'s own (no double press)', async () => {
    const opened: string[] = [];
    const root = await mount(central(), { open: (href) => { opened.push(href); } });
    const link = root.querySelector<HTMLAnchorElement>('.lb-row a.project-ident-name')!;
    link.focus();
    key(link, 'Enter');
    expect(opened).toEqual([]);
    expect(root.classList.contains('is-card-open')).toBe(false);
  });

  // LATER 2047's last fold (the controller: "the held Enter / Escape repeat on the leaderboard = FOLD it"): a key held down
  // repeats; a repeated Cross (Enter, Space) or Circle (Escape, Backspace) does not act -- the key held through the
  // launcher's navigation opens no card, and does not bounce back. The moving keys keep repeating (a held arrow scrolls).
  it('a repeated Enter opens nothing; a repeated Escape or Backspace on the rail does not leave; a repeated ArrowDown still moves', async () => {
    const opened: string[] = [];
    const root = await mount(central(), { open: (href) => { opened.push(href); } });
    const r4 = root.querySelector<HTMLElement>('.lb-row')!;
    r4.focus();
    key(r4, 'Enter', true);
    key(r4, ' ', true);
    expect(root.classList.contains('is-card-open')).toBe(false);
    key(r4, 'ArrowDown', true);
    expect(document.activeElement).toBe(root.querySelectorAll('.lb-row')[1]);
    key(document.activeElement!, 'Escape', true);
    key(document.activeElement!, 'Backspace', true);
    expect(document.activeElement).toBe(root.querySelectorAll('.lb-row')[1]);   // not even to the rail
    key(document.activeElement!, 'ArrowLeft');
    const rail = root.querySelector('.lb-rail button[data-by="score"]');
    expect(document.activeElement).toBe(rail);
    key(rail!, 'Escape', true);
    key(rail!, 'Backspace', true);
    expect(opened).toEqual([]);
    key(rail!, 'Escape');
    expect(opened).toEqual(['/online']);
  });
});

describe('the prompt bar', () => {
  it('the launcher\'s glyphs, never drawn here: L1 R1 board, L2 R2 page, Triangle period, Square find, Cross open, Circle back', async () => {
    const root = await mount();
    const bar = root.querySelector('.lb-prompt')!;
    expect(bar.getAttribute('role')).toBe('toolbar');
    expect(bar.getAttribute('aria-label')).toBe('Controls');
    const buttons = [...bar.querySelectorAll<HTMLButtonElement>('button[data-btn]')];
    expect(buttons.map((b) => b.dataset['btn'])).toEqual(['l1', 'r1', 'l2', 'r2', 'triangle', 'square', 'cross', 'circle']);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Previous board', 'Next board', 'Previous page', 'Next page', 'Period', 'Find', 'Open', 'Back']);
    expect(buttons.slice(0, 4).map((b) => text(b.querySelector('.lb-shoulder')))).toEqual(['L1', 'R1', 'L2', 'R2']);
    expect(buttons.slice(4).map((b) => b.querySelector('[data-glyph]')?.getAttribute('data-glyph'))).toEqual(['triangle', 'square', 'cross', 'circle']);
    expect([...bar.querySelectorAll('.lb-pl')].map((l) => text(l))).toEqual(['Board', 'Page', 'Period', 'Find', 'Open', 'Back']);
  });

  it('a click presses the button: R1 the next board', async () => {
    const c = central();
    const root = await mount(c);
    root.querySelector<HTMLButtonElement>('.lb-prompt button[data-btn="r1"]')!.click();
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=kills&period=all&from=4&count=25'));
  });
});

describe('the Gamepad API', () => {
  function pads() {
    const frames: FrameRequestCallback[] = [];
    let cancelled = 0;
    const listeners: Record<string, EventListener[]> = {};
    const pad = { connected: true, buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
    const list: ({ connected: boolean; buttons: { pressed: boolean }[] } | null)[] = [];
    const clock = { ms: 0 };
    return {
      pad, list, frames, clock, get cancelled() { return cancelled; }, listeners,
      deps: {
        now: () => clock.ms,
        get: () => list,
        raf: (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; },
        caf: () => { cancelled++; },
        target: {
          addEventListener: (t: string, h: EventListener) => { (listeners[t] ??= []).push(h); },
          removeEventListener: (t: string, h: EventListener) => { listeners[t] = (listeners[t] ?? []).filter((x) => x !== h); },
        },
      },
      fire(t: string) { for (const h of listeners[t] ?? []) h(new Event(t)); },
      frame() { const f = frames.shift(); f?.(0); },
    };
  }

  it('polls only while a pad is connected; a press is read on its edge; dispose stops it', async () => {
    const p = pads();
    const c = central();
    const root = leaderboardPage({ fetchJson: c.fetchJson, base: '/', pads: p.deps });
    document.body.append(root);
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
    expect(p.frames).toHaveLength(0);                          // no pad: no loop
    p.list.push(p.pad);
    p.fire('gamepadconnected');
    expect(p.frames).toHaveLength(1);
    p.pad.buttons[5]!.pressed = true;                          // R1
    p.frame();
    p.frame();                                                 // held: one press, not two
    await vi.waitFor(() => expect(lastBoard(c.asked)).toBe('/api/ladder/board?by=kills&period=all&from=4&count=25'));
    expect(c.asked.filter((u) => u.startsWith('/api/ladder/board?by=kills') && !u.includes('count=3'))).toHaveLength(1);
    p.pad.buttons[5]!.pressed = false;
    p.frame();
    p.list.length = 0;
    p.fire('gamepaddisconnected');
    p.frame();                                                 // the loop sees no pad and stops
    expect(p.frames).toHaveLength(0);
    p.list.push(p.pad);
    p.fire('gamepadconnected');
    expect(p.frames).toHaveLength(1);
    const before = p.cancelled;
    // dispose through the mount handle
    const { mountLeaderboard } = await import('../../src/leaderboard/leaderboardPage');
    const host = document.createElement('div');
    const m = mountLeaderboard(host, { fetchJson: c.fetchJson, base: '/', pads: p.deps });
    p.fire('gamepadconnected');
    m.dispose();
    expect(p.cancelled).toBeGreaterThan(before);
    expect((p.listeners['gamepadconnected'] ?? []).length).toBe(1);   // the first page's listener alone is left
  });

  // LATER 2047's fold (R554: "the held-Cross case ... gets a test"): a button already down when the page starts reading the
  // pad -- Cross held through the launcher's navigation, Circle held from the launcher -- is no press until let go; only a
  // fresh press counts. The same at a pad's connect (a browser that shows a pad only at its first press).
  async function heldAtLoad(button: 0 | 1) {
    const p = pads();
    p.pad.buttons[button]!.pressed = true;
    p.list.push(p.pad);
    const opened: string[] = [];
    const root = leaderboardPage({ fetchJson: central().fetchJson, base: '/', pads: p.deps, open: (href) => { opened.push(href); } });
    document.body.append(root);
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
    for (let k = 0; k < 4; k++) p.frame();
    return { p, root, opened };
  }

  it('Cross held when the page loads opens nothing; let go and pressed again, it opens the first card', async () => {
    const { p, root } = await heldAtLoad(0);
    expect(root.classList.contains('is-card-open')).toBe(false);
    p.pad.buttons[0]!.pressed = false;
    p.frame();
    p.pad.buttons[0]!.pressed = true;
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(true);
  });

  it('Circle held when the page loads does not bounce back to the launcher, nor move the focus; a fresh one acts', async () => {
    const { p, root, opened } = await heldAtLoad(1);
    const before = document.activeElement;
    expect(opened).toEqual([]);
    expect(document.activeElement).toBe(before);
    expect(root.querySelector('.lb-rail button:focus')).toBeNull();
    p.pad.buttons[1]!.pressed = false;
    p.frame();
    p.pad.buttons[1]!.pressed = true;
    p.frame();
    expect(document.activeElement).toBe(root.querySelector('.lb-rail button[data-by="score"]'));
  });

  it('a pad that connects with Cross down: that Cross is no press; the next one is', async () => {
    const p = pads();
    const root = leaderboardPage({ fetchJson: central().fetchJson, base: '/', pads: p.deps });
    document.body.append(root);
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
    p.pad.buttons[0]!.pressed = true;
    p.list.push(p.pad);
    p.fire('gamepadconnected');
    p.frame();
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(false);
    p.pad.buttons[0]!.pressed = false;
    p.frame();
    p.pad.buttons[0]!.pressed = true;
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(true);
  });

  // LATER 2047's last fold (the fresh delta review's should-fix): some browsers show a pad to a page only at its first press
  // on it. A pad first seen inside `HELD_AT_LOAD_WINDOW_MS_ADAPTATION` of the reader's start with a button down is one held
  // through the navigation (held: no press); one first seen after it is the player's first deliberate press: it acts.
  const freshPage = async () => {
    const p = pads();
    const opened: string[] = [];
    const root = leaderboardPage({ fetchJson: central().fetchJson, base: '/', pads: p.deps, open: (href) => { opened.push(href); } });
    document.body.append(root);
    await vi.waitFor(() => expect(root.querySelector('[data-lb-state="ready"]')).not.toBeNull());
    return { p, root, opened };
  };
  const pad16 = () => ({ connected: true, buttons: Array.from({ length: 16 }, () => ({ pressed: false })) });

  it('a pad that connects 2 s after the page loads, d-pad Down pressed: that press moves the focus', async () => {
    const { p, root } = await freshPage();
    const focusedBefore = root.querySelector('.is-focus');
    p.clock.ms = 2000;
    p.pad.buttons[13]!.pressed = true;                         // d-pad Down (the standard mapping)
    p.list.push(p.pad);
    p.fire('gamepadconnected');
    p.frame();
    p.frame();                                                 // held: one move, not two
    expect(root.querySelector('.is-focus')).not.toBe(focusedBefore);
    expect(root.querySelectorAll('.lb-card')[1]!.classList.contains('is-focus')).toBe(true);
  });

  it('a pad that connects inside the window with Cross down opens nothing; let go and pressed, it opens once', async () => {
    const { p, root, opened } = await freshPage();
    p.clock.ms = 500;
    p.pad.buttons[0]!.pressed = true;
    p.list.push(p.pad);
    p.fire('gamepadconnected');
    p.frame();
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(false);
    p.clock.ms = 3000;
    p.pad.buttons[0]!.pressed = false;
    p.frame();
    p.pad.buttons[0]!.pressed = true;
    p.frame();
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(true);
    expect(opened).toEqual([]);                                // once: the card, not the record
  });

  it('a second pad appearing while the poll runs, inside the window with Cross down: held, no press', async () => {
    const { p, root } = await freshPage();
    p.list.push(p.pad);
    p.fire('gamepadconnected');
    p.frame();
    p.clock.ms = 500;
    const second = pad16();
    second.buttons[0]!.pressed = true;
    p.list.push(second);
    p.frame();
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(false);
    second.buttons[0]!.pressed = false;
    p.frame();
    second.buttons[0]!.pressed = true;
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(true);
  });

  it('a second pad appearing while the poll runs, after the window with Cross down: that press acts', async () => {
    const { p, root } = await freshPage();
    p.list.push(p.pad);
    p.fire('gamepadconnected');
    p.frame();
    p.clock.ms = 2000;
    const second = pad16();
    second.buttons[0]!.pressed = true;
    p.list.push(second);
    p.frame();
    p.frame();
    expect(root.classList.contains('is-card-open')).toBe(true);
  });

  it('a page without the Gamepad API (no navigator.getGamepads) mounts and runs', async () => {
    const root = await mount();
    expect(root.querySelector('.lb-prompt')).not.toBeNull();
  });
});
