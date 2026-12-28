import { describe, expect, it } from 'vitest';
import type { MatchChild } from '../src/games';
import { HOST_NAV_MAPS, startHostNavigation, type NavigationFs } from '../src/navigation';

/**
 * P537-L1 (product track: PR #537's per-map navigation build landed switched off; nothing the game does changes): a host
 * builds at its start the graphs of the maps public rooms give bots, Frostfire's and Vigilance's, as main did before the
 * build landed -- never every map its disc holds (the owner, 2026-10-31, relayed by 6d: "it won't be enabled for public
 * use. Only FF and VIG respawn to start"). Other maps' graphs are built on demand only
 * (`tools/prepare-bot-navigation.ts --maps`).
 */

function fakeFs(): NavigationFs {
  return { mkdir: () => undefined, chown: () => undefined, chmod: () => undefined, list: () => [], remove: () => undefined, read: () => null };
}

describe('P537-L1: the host\'s build list is main\'s', () => {
  // DGR A3 (OT.R137; the owner, 2026-12-05: "the next allowable respawn map to be day desert glory"): MP6 joins
  it('HOST_NAV_MAPS is Frostfire, Vigilance and Desert Glory', () => {
    expect([...HOST_NAV_MAPS]).toEqual(['MP2', 'MP51', 'MP6']);
  });

  it('with no graph held, the builder is asked for MP2, MP51 and MP6 and no other map', () => {
    const envs: Record<string, string>[] = [];
    const child: MatchChild = { onExit: () => undefined } as unknown as MatchChild;
    const h = startHostNavigation({
      dataDir: '/data', version: 'r1', disc: '/disc', log: () => undefined, fs: fakeFs(), separation: null, env: {},
      fork: (env) => { envs.push(env); return child; },
    });
    expect(h.building).toBe(true);
    expect(envs.map((e) => e['S2U_BOT_NAV_MAPS'])).toEqual(['MP2,MP51,MP6']);
  });
});
