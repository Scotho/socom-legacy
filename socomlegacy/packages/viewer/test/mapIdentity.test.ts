import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Box3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CROSSROADS_XMAS, MAP_TABLE } from '@s2u/archive/mapNames';
import { SPAWNS, spawnsFor } from '@s2u/scene';
import type { LoadedMap } from '../src/loadMap';
import { mapRankOf, measuredSpawnsOf, stockMapName } from '../src/mapIdentity';
import { rankOf } from '../src/mapOrder';
import { standOf } from '../src/matchCore';

/**
 * XMAS-MAPNAME (the release candidate 4ed629d0dc): Frostroads (`CROSSROADS_XMAS`, MP72-xmas) is composed on Crossroads'
 * own archive and handed to the page under its display title, so every table keyed by the stock map's name (the
 * measured spawns of `@s2u/scene` `spawns.ts`, the mode of `./mapOrder`) missed it, and the test room opened at the
 * "off its own extent" fallback, far above the map. The lookups now key by the map's identity: the disc archive its
 * world is built on (`path`), never the name a player reads.
 */

const view = { box: new Box3(new Vector3(0, 0, 0), new Vector3(2000, 400, 3000)) };
const crossroads = SPAWNS['CROSSROADS']!;

/** A loaded map as the worker hands it over: the stock stand and stand B, as `loadMap` puts them on MP72. */
const mapOf = (path: string, name: string, archive = 'MP72'): LoadedMap => ({
  path, name, archive,
  stand: { position: [crossroads.a[0], 120, crossroads.a[2]], floor: 70 },
  standB: { position: [crossroads.b[0], 140, crossroads.b[2]], floor: 90 },
} as unknown as LoadedMap);

const stock = mapOf('RUN/MP72.ZDB', 'CROSSROADS');
// Today's title and the one another branch gives it: the lookup must not depend on either.
const titles = [CROSSROADS_XMAS.title, 'Frostroads (by smoop)'];

describe('a loaded map is looked up by the archive it is built on, not by its title', () => {
  it.each(titles)('the test room starts on Frostroads ("%s") at Crossroads\' own start, both sides', (title) => {
    const xmas = mapOf('RUN/MP72.ZDB', title);
    for (const side of ['seal', 'terrorist'] as const) {
      const got = standOf(xmas, view, side), want = standOf(stock, view, side);
      expect(got).toEqual(want);
      expect(got.spawn).toBe(crossroads);
      expect(got.feet).not.toBeNull();
    }
  });

  it.each(titles)('Frostroads ("%s") names Crossroads for the measured spawns and the mode', (title) => {
    const xmas = mapOf('RUN/MP72.ZDB', title);
    expect(stockMapName(xmas)).toBe('CROSSROADS');
    expect(measuredSpawnsOf(xmas)).toBe(crossroads);
    expect(mapRankOf(xmas)).toBe(rankOf('CROSSROADS'));
    expect(mapRankOf(xmas)?.mode).toBeTruthy();
  });

  it('every stock map is unchanged: the same spawns, mode and stand its own name gave', () => {
    for (const row of MAP_TABLE) {
      const map = mapOf(`RUN/${row.stem}.ZDB`, row.name, row.stem);
      expect(stockMapName(map)).toBe(row.name);
      expect(measuredSpawnsOf(map)).toBe(spawnsFor(row.name));
      expect(mapRankOf(map)).toBe(rankOf(row.name));
      expect(standOf(map, view).spawn).toBe(spawnsFor(row.name));
    }
    // Every measured row is a table map's own disc name, so keying by the archive loses no row.
    for (const key of Object.keys(SPAWNS)) expect(MAP_TABLE.some((r) => r.name === key)).toBe(true);
  });

  it('an authored content map keeps its own name: no stock row, even on a library from MP72', () => {
    const content = mapOf('content/pack@1#0123456789ab:yard', 'Sample Yard', 'MP72');
    expect(stockMapName(content)).toBe('Sample Yard');
    expect(measuredSpawnsOf(content)).toBeUndefined();
    expect(standOf(content, view).feet).toBeNull();
  });

  it('the page asks the identity, never a loaded map\'s name, for spawns and the mode', () => {
    for (const file of ['main.ts', 'matchMount.ts', 'matchCore.ts']) {
      const text = readFileSync(resolve(import.meta.dirname, '../src', file), 'utf8');
      expect(text, file).not.toMatch(/spawnsFor\((?:map|loaded|m)\.name\)/);
      expect(text, file).not.toMatch(/rankOf\((?:map|loaded|m)\.name\)/);
    }
  });
});
