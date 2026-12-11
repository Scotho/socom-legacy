// @vitest-environment jsdom
/**
 * LATER 1798 stage 1 (the leaderboards refactor; product track, OT.R53, a browser adaptation): `mountLeaderboard` puts the
 * page in its host element and hands back a dispose handle. Disposing takes the page out of the host, stops hearing
 * Back/Forward (`popstate`), and drops an answer that arrives afterwards, so a page that unmounts leaves no listener and
 * paints nothing. Before 1798 the listener and the start-time fetch were never cleaned up. Fixtures only.
 */
import { describe, expect, it } from 'vitest';
import { mountLeaderboard, type LeaderboardFetch } from '../../src/leaderboard/leaderboardPage';

function events() {
  const added: [string, EventListener][] = [];
  const removed: [string, EventListener][] = [];
  return {
    added, removed,
    addEventListener: (t: string, h: EventListener) => { added.push([t, h]); },
    removeEventListener: (t: string, h: EventListener) => { removed.push([t, h]); },
  };
}

describe('mountLeaderboard', () => {
  it('mounts in the host and dispose removes the page and its popstate listener', () => {
    const host = document.createElement('div');
    const ev = events();
    const never: LeaderboardFetch = () => new Promise(() => {});
    const m = mountLeaderboard(host, { fetchJson: never, base: '/', events: ev as never });
    expect(host.firstElementChild).toBe(m.root);
    expect(ev.added.map(([t]) => t)).toEqual(['popstate']);
    m.dispose();
    expect(host.childElementCount).toBe(0);
    expect(ev.removed).toEqual(ev.added);
  });

  it('an answer that arrives after dispose paints nothing', async () => {
    const host = document.createElement('div');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const asked: string[] = [];
    const late: LeaderboardFetch = async (url) => { asked.push(url); await gate; return { status: 500, body: null }; };
    const m = mountLeaderboard(host, { fetchJson: late, base: '/', events: events() as never });
    const state = m.root.querySelector<HTMLElement>('[data-lb-state]')!;
    expect(state.dataset['lbState']).toBe('loading');
    m.dispose();
    release();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(asked.length).toBeGreaterThan(0);
    expect(state.dataset['lbState']).toBe('loading');
  });

  it('dispose is safe to call twice', () => {
    const host = document.createElement('div');
    const ev = events();
    const m = mountLeaderboard(host, { fetchJson: () => new Promise(() => {}), base: '/', events: ev as never });
    m.dispose();
    m.dispose();
    expect(ev.removed.length).toBe(1);
  });

  // LATER 2047 (R550 (i)): the page's pad way back to the launcher -- Circle on the rail (the list's Circle goes to the
  // rail first) -- lands on the launcher's Online tab (`console/routes.ts`: `<base>online`), a plain navigation. The
  // prompt bar's Back button is the same Circle.
  it('Circle on the rail goes to the launcher\'s Online tab, under the site\'s base', () => {
    for (const base of ['/', '/s2u/']) {
      const host = document.createElement('div');
      const opened: string[] = [];
      const m = mountLeaderboard(host, { fetchJson: () => new Promise(() => {}), base, events: events() as never, keys: null, pads: null, open: (h) => { opened.push(h); } });
      const back = m.root.querySelector<HTMLButtonElement>('.lb-prompt .lb-pb--circle')!;
      back.click();                                        // the list: to the rail
      expect(opened, base).toEqual([]);
      back.click();                                        // the rail: leave
      expect(opened, base).toEqual([`${base}online`]);
      m.dispose();
    }
  });
});
