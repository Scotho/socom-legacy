import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FIRST_RELEASE_MAPS } from '@s2u/ui';
import { main, overheadStems, parseOverheadArgs, plannedRecord, recordText } from '../map-overheads';
import { pixelCentre, pixelOf, readOverheadRecord, type OverheadHull } from '../mapOverheadProjection';

/**
 * LUI-21 (LUI.R8; product track): the overhead render tool, without a disc and without a browser. It refuses plainly
 * when no disc is named and writes nothing; its map list is the first release list (`@s2u/ui` `FIRST_RELEASE_MAPS`);
 * and the JSON it would write for a hull round-trips through the projection reader. Every env here is passed in whole,
 * so a disc on the host running the test is never found by it.
 */

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = mkdtempSync(join(tmpdir(), 'lui21-')); made.push(d); return d; };

/** A captured console for `main`. */
function io() {
  const out: string[] = [], err: string[] = [];
  return { out, err, sink: { out: (s: string) => { out.push(s); }, err: (s: string) => { err.push(s); } } };
}

describe('map-overheads (LUI-21): the maps it renders', () => {
  it('the list is the first release maps, as MP stems, in that order', () => {
    expect(overheadStems()).toEqual(FIRST_RELEASE_MAPS.map((n) => `MP${n}`));
  });

  it('--list prints them, one a line, and needs no disc', async () => {
    const c = io();
    expect(await main(['--list'], {}, c.sink)).toBe(0);
    expect(c.out.join('\n').trim().split('\n')).toEqual(overheadStems());
  });

  it('--maps takes a subset of the list, upper-cased; a map off the list is refused by name', () => {
    expect(parseOverheadArgs(['--maps', 'mp1,MP83']).maps).toEqual(['MP1', 'MP83']);
    expect(() => parseOverheadArgs(['--maps', 'MP3'])).toThrow(/MP3/);
    expect(() => parseOverheadArgs(['--maps'])).toThrow();
    expect(() => parseOverheadArgs(['--colour'])).toThrow(/--colour/);
  });

  it('the port is our own band, never a port of the owner servers', () => {
    expect(parseOverheadArgs([]).port).toBe(5303);
    expect(() => parseOverheadArgs(['--port', '5173'])).toThrow();
    expect(() => parseOverheadArgs(['--port', '8787'])).toThrow();
  });
});

describe('map-overheads (LUI-21): no disc, no render', () => {
  it('with no SOCOM_DISC and no SOCOM_ISO it refuses with exit 2, names both, and writes nothing', async () => {
    const out = scratch(), c = io();
    expect(await main(['--out', out], {}, c.sink)).toBe(2);
    const said = c.err.join('\n');
    expect(said).toMatch(/SOCOM_DISC/);
    expect(said).toMatch(/SOCOM_ISO/);
    expect(readdirSync(out)).toEqual([]);
  });

  it('a SOCOM_DISC that holds no RUN folder, and a SOCOM_ISO that is not there, are no disc either', async () => {
    const out = scratch(), empty = scratch(), c = io();
    const env = { SOCOM_DISC: empty, SOCOM_ISO: join(empty, 'missing.iso') };
    expect(await main(['--out', out, '--maps', 'MP2'], env, c.sink)).toBe(2);
    expect(readdirSync(out)).toEqual([]);
  });

  it('a bad argument is refused with exit 2 before the disc is looked for', async () => {
    const c = io();
    expect(await main(['--maps', 'MP3'], {}, c.sink)).toBe(2);
    expect(c.err.join('\n')).toMatch(/MP3/);
  });
});

describe('map-overheads (LUI-21): the JSON it would write', () => {
  const HULL: OverheadHull = { minX: -1840.5, maxX: 2210, minY: -12, maxY: 318, minZ: -620, maxZ: 905.25 };

  it('for synthetic bounds, the written text reads back to a projection on which world points round-trip', () => {
    const r = plannedRecord({ map: 'MP2', mapName: 'Synthetic', build: '0123456789', sourceModified: false, hull: HULL });
    expect(r.image).toBe('MP2.png');
    const text = recordText(r);
    expect(text.endsWith('\n')).toBe(true);
    const back = readOverheadRecord(JSON.parse(text));
    expect(back.record.hull).toEqual(HULL);
    const s = back.projection.unitsPerPixel;
    for (const [x, z] of [[HULL.minX, HULL.minZ], [HULL.maxX, HULL.maxZ], [HULL.minX, HULL.maxZ], [HULL.maxX, HULL.minZ],
      [(HULL.minX + HULL.maxX) / 2, (HULL.minZ + HULL.maxZ) / 2], [123.4, -77.7], [-1500.01, 880.9]] as const) {
      const px = pixelOf(back.projection, x, z);
      expect(px).not.toBeNull();
      const w = pixelCentre(back.projection, px!.i, px!.j);
      expect(Math.abs(w.x - x)).toBeLessThanOrEqual(s / 2 + 1e-9);
      expect(Math.abs(w.z - z)).toBeLessThanOrEqual(s / 2 + 1e-9);
      expect(pixelOf(back.projection, w.x, w.z)).toEqual(px);
    }
  });
});
