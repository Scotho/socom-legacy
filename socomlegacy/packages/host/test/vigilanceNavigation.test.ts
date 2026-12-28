import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { heldGraph, startHostNavigation, type NavigationFs } from '../src/navigation';
import type { MatchChild } from '../src/games';

describe('Vigilance navigation readiness is per map', () => {
  for (const exitCode of [0, 1, null]) it(`keeps a ready Frostfire graph while building Vigilance (exit ${exitCode})`, () => {
    const dir = join('/data', 'nav', 'test-release');
    const graph = (map: string) => JSON.stringify({ version: 2, map, nodes: [{ at: [0, 0, 0], edges: [] }] });
    const files = new Map([[join(dir, 'MP2.json'), graph('MP2')]]);
    const held: string[][] = [], forks: Record<string, string>[] = [];
    let exit: (code: number | null, signal: null) => void = () => {};
    const fs: NavigationFs = { mkdir: () => {}, chown: () => {}, chmod: () => {}, list: () => [], remove: (p) => { files.delete(p); }, read: (p) => files.get(p) ?? null };
    const result = startHostNavigation({ dataDir: '/data', version: 'test-release', disc: '/disc', separation: null, fs,
      log: () => {}, onHeld: (maps) => held.push([...maps]), fork: (env) => {
        forks.push(env);
        return { onExit: (cb: typeof exit) => { exit = cb; } } as MatchChild;
      },
    });
    expect(result.building).toBe(true);
    expect(held).toEqual([['MP2']]);
    expect(forks[0]?.S2U_BOT_NAV_MAPS).toBe('MP51,MP6');   // DGR A3 (OT.R137): Desert Glory's graph is asked too
    if (exitCode === 0) files.set(join(dir, 'MP51.json'), graph('MP51'));
    exit(exitCode, null);
    expect(held.at(-1)).toEqual(exitCode === 0 ? ['MP2', 'MP51'] : ['MP2']);
    expect(files.get(join(dir, 'MP2.json'))).toBe(graph('MP2'));
  });
  it.each(['MP2', 'MP51'])('cold start preserves newly completed %s even if the other map fails', (map) => {
    const dir = join('/data', 'nav', 'release');
    const files = new Map<string, string>(), held: string[][] = [];
    let exit: (code: number | null, signal: string | null) => void = () => {};
    const fs: NavigationFs = { mkdir: () => {}, chown: () => {}, chmod: () => {}, list: () => [], remove: () => {}, read: (p) => files.get(p) ?? null };
    startHostNavigation({ dataDir: '/data', version: 'release', disc: '/disc', separation: null, fs, log: () => {},
      onHeld: (maps) => held.push([...maps]), fork: (env) => {
        expect(env.S2U_BOT_NAV_MAPS).toBe('MP2,MP51,MP6');
        return { onExit: (cb: typeof exit) => { exit = cb; } } as MatchChild;
      },
    });
    expect(held).toEqual([]);
    files.set(join(dir, `${map}.json`), JSON.stringify({ version: 2, map, nodes: [{ at: [0, 0, 0], edges: [] }] }));
    exit(1, null);
    expect(held).toEqual([[map]]);
  });
  it('a wrong-map or malformed Vigilance graph is never ready', () => {
    expect(heldGraph(JSON.stringify({ version: 2, map: 'MP2', nodes: [{ at: [0, 0, 0], edges: [] }] }), 'MP51')).toBe(false);
    expect(heldGraph('{', 'MP51')).toBe(false);
  });
  it('a memory refusal preserves Frostfire and names it accurately', () => {
    const logs: Record<string, unknown>[] = [], held: string[][] = [];
    const fs: NavigationFs = { mkdir: () => {}, chown: () => {}, chmod: () => {}, list: () => [], remove: () => {},
      read: (p) => p.endsWith('MP2.json') ? JSON.stringify({ version: 2, map: 'MP2', nodes: [{ at: [0, 0, 0], edges: [] }] }) : null };
    const result = startHostNavigation({ dataDir: '/data', version: 'release', disc: '/disc', separation: null, fs,
      memoryRefusal: 'memory limit', log: (l) => logs.push(l), onHeld: (maps) => held.push([...maps]),
      fork: () => { throw new Error('must not fork'); },
    });
    expect(result.building).toBe(false);
    expect(held).toEqual([['MP2']]);
    expect(logs.at(-1)?.msg).toBe('nav build refused: memory limit; validated maps still available: MP2');
  });
});
