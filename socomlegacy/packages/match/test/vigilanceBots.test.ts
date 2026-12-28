import { describe, expect, it } from 'vitest';
import { botGatesAdmit } from '../src/botGates';
import { runNavigationBuild } from '../src/navigationProcess';

describe('Vigilance uses the Frostfire bot foundation', () => {
  it('admits only Frostfire and Vigilance respawn games outside clans', () => {
    for (const map of ['MP2', 'MP51', 'mp51']) {
      expect(botGatesAdmit(map, true, false), map).toBe(true);
      expect(botGatesAdmit(map, false, false)).toBe(false);
      expect(botGatesAdmit(map, true, true)).toBe(false);
    }
    expect(botGatesAdmit('MP72', true, false)).toBe(false);
  });

  it('builds supported maps serially and keeps Frostfire available if Vigilance fails', async () => {
    const calls: string[] = [], logs: Record<string, unknown>[] = [];
    let active = 0;
    const code = await runNavigationBuild({
      env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav' },
      log: (line) => logs.push(line), lower: () => {}, raiseOom: () => {},
      build: async (_disc, _dir, map) => {
        expect(active++).toBe(0);
        calls.push(map);
        await Promise.resolve();
        active--;
        if (map === 'MP51') throw new Error('test missing Vigilance');
        return { file: '/nav/MP2.json', nodes: 1, edges: 0, sha256: 'test', bytes: 1 };
      },
    });
    expect(code).toBe(1);
    expect(calls).toEqual(['MP2', 'MP51', 'MP6']);   // DGR A3 (OT.R137): Desert Glory's graph built after them
    expect(logs).toEqual(expect.arrayContaining([
      expect.objectContaining({ map: 'MP2', msg: 'bot navigation built' }),
      expect.objectContaining({ map: 'MP51', level: 'warn' }),
    ]));
  });

  it('builds only the missing map requested by its host', async () => {
    const maps: string[] = [];
    expect(await runNavigationBuild({
      env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP51' },
      log: () => {}, lower: () => {}, raiseOom: () => {},
      build: async (_disc, _dir, map) => { maps.push(map); return { file: '/nav/MP51.json', nodes: 1, edges: 0, sha256: 'test', bytes: 1 }; },
    })).toBe(0);
    expect(maps).toEqual(['MP51']);
  });
  it.each(['', 'MP72', '../MP51', 'MP2,MP7'])('rejects unsupported map requests before doing work: %s', async (maps) => {
    const unexpected = () => { throw new Error('must not run'); };
    expect(await runNavigationBuild({ env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: maps },
      log: () => {}, lower: unexpected, raiseOom: unexpected, build: unexpected,
    })).toBe(2);
  });
});
