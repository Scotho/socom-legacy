import { describe, expect, it } from 'vitest';
import type { AssetSource } from '@s2u/archive';
import type { Layout } from '../../viewer/src/forge/layout';
import { ForgeBaseUnread } from '../src/forgeSimMap';
import { forgeArchivePath, MatchServer } from '../src/server';

/**
 * CMV-0 (LATER 963; product track, an admission rule of ours, OT.R27): a match server forms a Forge composition's disc path
 * (`RUN/<STEM>.ZDB`) only for one of SOCOM II's own disc's archives (`forgeArchivePath`, the one place a stem becomes that
 * path; `@s2u/archive` `isDiscArchiveStem`): a blank floor with no library (`FLOOR`, no archive in the game), a name off the
 * table (MP99) and an HDD map's name (MP54: never distributed as `RUN/MP54.ZDB`) are refused without any read. The server
 * is never started; its source records each path asked and throws. Names invented; no game data.
 */

function recording(): { source: AssetSource; asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    source: {
      list: async () => [],
      read: async (path: string) => { asked.push(path); throw new Error(`no ${path} here`); },
    },
  };
}

const layoutOn = (base: Layout['base']): Layout => ({ forge: 1, base, pieces: [], spawns: [] });

describe('CMV-0: a forge composition reads only the disc\'s archives', () => {
  for (const [what, base] of [
    ['a blank floor\'s library floor', { kind: 'blank', library: 'floor' }],
    ['a base MP99', { kind: 'map', archive: 'MP99' }],
    ['a base MP54', { kind: 'map', archive: 'MP54' }],
  ] as const) {
    it(`${what}: rejected (ForgeBaseUnread), no path asked of the source`, async () => {
      const { source, asked } = recording();
      const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined });
      await expect(server.makeForgeRoom(layoutOn(base), {}, 'forge/cmv')).rejects.toBeInstanceOf(ForgeBaseUnread);
      expect(asked).toEqual([]);
    });
  }

  it('CONTROL: a base MP2 asks RUN/MP2.ZDB (and is rejected here only because this source holds nothing)', async () => {
    const { source, asked } = recording();
    const server = new MatchServer({ source, port: 0, host: '127.0.0.1', maps: [], room: {}, log: () => undefined });
    await expect(server.makeForgeRoom(layoutOn({ kind: 'map', archive: 'MP2' }), {}, 'forge/cmv')).rejects.toBeInstanceOf(ForgeBaseUnread);
    expect(asked).toEqual(['RUN/MP2.ZDB']);
  });
});

describe('CMV-0: forgeArchivePath, the one place a stem becomes a disc path', () => {
  it('null for MP99, FLOOR and MP54; RUN/MP2.ZDB for mp2', () => {
    expect(forgeArchivePath('MP99')).toBeNull();
    expect(forgeArchivePath('FLOOR')).toBeNull();
    expect(forgeArchivePath('MP54')).toBeNull();
    expect(forgeArchivePath('mp2')).toBe('RUN/MP2.ZDB');
  });
});
