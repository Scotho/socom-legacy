import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CROSSROADS_XMAS, CROSSROADS_XMAS_REVISION, eventAvailable } from '@s2u/archive/mapNames';
import { parseLayout, sha256Hex } from '@s2u/creator-contracts';
import { FAN_MAPS_GROUP, FROSTROADS_BASE_VALUE, fanMapRows, openFanMap } from '../../src/forge/fanMapBase';
import { encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { box } from '../../src/forge/geometry/primitives';
import { geometryRefOf } from '../../src/forge/geometryStore';
import { checkRecord, layoutOfRecord, RECORD_ANGLE_DENOMINATOR, RECORD_POSITION_DENOMINATOR } from '../../src/forge/record';
import type { ChristmasReader } from '../../src/variants/crossroadsXmasData';

/**
 * LATER 3152, FROSTROADS-IN-FORGE (product track, a browser adaptation with no original; the owner, 2026-12-21: "1 yes",
 * then "editable with no restrictions"; OT.R251): the fan map "Frostroads" as a
 * row of the Forge's base list, in a group of its own after the page's groups (Crispy's picker, OT.R112: nothing of his
 * changed). The row is offered only while the event is (`eventAvailable()`: open, bundled, its files in this build) and
 * the disc holds its base, Crossroads (MP72). Chosen, it opens the build's own bundled pair as an ordinary layout: the
 * Forge's saved record (rows of asset, position on the tenth, yaw in degrees, the poses beside them), never the staged
 * file's matrices handed on as they are, and the pair's geometry kept in this browser's geometry store under the name
 * the layout carries, so Save and Save as keep both.
 *
 * The pair itself (`src/variants/data/MP72-xmas/`) is private and never in the public export: the cases that read it
 * are skipped where it is absent, and a skip is not a pass.
 */
const DATA = fileURLToPath(new URL('../../src/variants/data/', import.meta.url));
const HAVE = existsSync(join(DATA, CROSSROADS_XMAS.layout)) && existsSync(join(DATA, CROSSROADS_XMAS.geometry));
const disk: ChristmasReader = async (name) => {
  const path = join(DATA, name);
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
};

/** A small pair as the stager writes one: a raw layout on MP72 that names its geometry, the layout's hash its revision. */
async function syntheticPair(over: Record<string, unknown> = {}) {
  const mesh = box([0, 0, 0], [1, 1, 1], { textureName: null, size: () => [32, 32], scaleTexel: 1 / 32 });
  const geometry = encodeGeometry({ geo: { objects: [{ id: 'box', name: 'Box', kind: 'box', mesh }], collision: null, ownerNodes: null }, hull: null, lent: [] });
  const body = {
    forge: 1, base: { kind: 'map', archive: 'MP72' }, name: 'A WORKING NAME',
    pieces: [
      { asset: 'MP72:chair', m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 818, 91.4, 1342.7, 1], id: 'p15' },
      { asset: 'MP72:table_small', m: [-1, 0, -1.2246467991473532e-16, 0, 0, 1, 0, 0, 1.2246467991473532e-16, 0, -1, 0, 836.8, 91.4, 1338.2, 1], id: 'p17' },
    ],
    spawns: [], geometry: `geometry:${await sha256Hex(geometry)}`, ...over,
  };
  const layout = new TextEncoder().encode(JSON.stringify(body) + '\n');
  const read: ChristmasReader = async (name) => (name === CROSSROADS_XMAS.layout ? layout : name === CROSSROADS_XMAS.geometry ? geometry : undefined);
  return { read, layout, geometry, revision: await sha256Hex(layout), ref: body.geometry };
}
/** A geometry store that keeps what it is given, by the page's own name for the bytes (`geometryStore.geometryRefOf`). */
function store() {
  const kept = new Map<string, Uint8Array>();
  return { kept, put: async (bytes: Uint8Array): Promise<string> => { const id = await geometryRefOf(bytes); kept.set(id, bytes); return id; } };
}

describe('LATER 3152: the Fan Maps group of the Forge base list', () => {
  it('lists Frostroads alone, by its own value and name, on a disc that holds Crossroads while the event is offered', () => {
    expect(FAN_MAPS_GROUP).toBe('Fan Maps');
    expect(FROSTROADS_BASE_VALUE).toBe('fan:MP72-xmas');
    expect(fanMapRows({ available: true, held: (stem) => stem === 'MP72' })).toEqual([{ value: 'fan:MP72-xmas', name: 'Frostroads', stem: 'MP72' }]);
  });

  it('lists nothing once the event is closed or its files are not in the build (the public export)', () => {
    expect(fanMapRows({ available: false, held: () => true })).toEqual([]);
    // The public export's page build defines the files away (`crossroadsXmasBuild.ts`): the offer is off, so is the row.
    expect(eventAvailable(CROSSROADS_XMAS_REVISION, false)).toBe(false);
    expect(fanMapRows({ available: eventAvailable(CROSSROADS_XMAS_REVISION, false), held: () => true })).toEqual([]);
    expect(fanMapRows({ available: eventAvailable(CROSSROADS_XMAS_REVISION, true, false), held: () => true })).toEqual([]);
    expect(fanMapRows({ available: eventAvailable('unpinned'), held: () => true })).toEqual([]);
  });

  it('lists nothing on a disc without Crossroads: the row would open a base this disc cannot draw', () => {
    expect(fanMapRows({ available: true, held: (stem) => stem === 'MP2' })).toEqual([]);
  });

  it('follows the event itself when it is not told', () => {
    expect(fanMapRows({ held: () => true })).toHaveLength(eventAvailable() ? 1 : 0);
  });
});

describe('LATER 3152: Frostroads opened as an ordinary Forge layout', () => {
  it('opens the saved record of the pair, named Frostroads, and keeps its geometry under the name the layout carries', async () => {
    const pair = await syntheticPair();
    const s = store();
    const { layout, record } = await openFanMap(pair.read, s.put, pair.revision);
    expect(checkRecord(record)).toBeNull();
    expect(record.name).toBe('Frostroads');
    expect(layout.name).toBe('Frostroads');
    expect(layout.base).toEqual({ kind: 'map', archive: 'MP72' });
    expect(layout.geometry).toBe(pair.ref);
    expect([...s.kept.keys()]).toEqual([pair.ref]);
    expect(Array.from(s.kept.get(pair.ref)!)).toEqual(Array.from(pair.geometry));
    // The layout the page is given is the record's own reading, so what it saves next is what it opened.
    expect(layout).toEqual(layoutOfRecord(record));
    expect(record.pieces).toEqual([[0, 818, 91.4, 1342.7, 0], [1, 836.8, 91.4, 1338.2, 180]]);
    expect(layout.pieces.map((p) => p.id)).toEqual(['p15', 'p17']);
  });

  it('opens nothing and keeps nothing on another revision, a missing file or a geometry that is not the layout\'s', async () => {
    const pair = await syntheticPair();
    const s = store();
    await expect(openFanMap(pair.read, s.put, '0'.repeat(64))).rejects.toThrow(/revision/i);
    await expect(openFanMap(async () => undefined, s.put, pair.revision)).rejects.toThrow(/missing/i);
    await expect(openFanMap(async (name) => (name === CROSSROADS_XMAS.layout ? pair.layout : new Uint8Array([1, 2, 3])), s.put, pair.revision)).rejects.toThrow(/geometry/i);
    await expect(openFanMap(pair.read, s.put, undefined)).rejects.toThrow(/Frostroads/);
    expect(s.kept.size).toBe(0);
  });

  it('refuses when the store kept the geometry under another name: a layout naming bytes this browser lacks is never opened', async () => {
    const pair = await syntheticPair();
    await expect(openFanMap(pair.read, async () => `geometry:${'0'.repeat(64)}`, pair.revision)).rejects.toThrow(/geometry/i);
    await expect(openFanMap(pair.read, async () => { throw new Error('the store is full'); }, pair.revision)).rejects.toThrow(/store is full/);
  });
});

// A generous bound: the pair is megabytes read, hashed and decoded, beside a loaded run.
describe.skipIf(!HAVE)("LATER 3152: the release's own pair opened in the Forge (needs the private pair; skipped without it)", { timeout: 60_000 }, () => {
  it('is the pinned pair', async () => {
    expect(await sha256Hex((await disk(CROSSROADS_XMAS.layout))!)).toBe(CROSSROADS_XMAS_REVISION);
  });

  it('opens as a saved record this build admits: every row on the record\'s lattice, within its bounds', async () => {
    const { record } = await openFanMap(disk, store().put, CROSSROADS_XMAS_REVISION);
    expect(checkRecord(record)).toBeNull();
    expect(record.name).toBe('Frostroads');
    expect(record.base).toBe('MP72');
    const staged = parseLayout(new TextDecoder().decode((await disk(CROSSROADS_XMAS.layout))!));
    expect(record.pieces).toHaveLength(staged.pieces.length);
    const onLattice = (n: number, d: number): boolean => Math.round(n * d) / d === n;
    for (const row of record.pieces) {
      expect(Number.isInteger(row[0])).toBe(true);
      for (const n of [row[1], row[2], row[3]]) expect(onLattice(n, RECORD_POSITION_DENOMINATOR)).toBe(true);
      expect(onLattice(row[4], RECORD_ANGLE_DENOMINATOR) && row[4] >= 0 && row[4] < 360).toBe(true);
    }
  });

  it('loses nothing of the map the release plays: the record read back is the staged layout, matrix for matrix', async () => {
    const s = store();
    const { layout, record } = await openFanMap(disk, s.put, CROSSROADS_XMAS_REVISION);
    const staged = parseLayout(new TextDecoder().decode((await disk(CROSSROADS_XMAS.layout))!));
    expect(layout.pieces.map((p) => [p.asset, p.id])).toEqual(staged.pieces.map((p) => [p.asset, p.id]));
    // A piece's matrix written to its row and read back: within floating-point error of the staged one (not a game
    // tolerance: the row's angles are the staged matrix's own, to the record's hundredth of a degree).
    let worst = 0;
    layout.pieces.forEach((p, i) => p.m.forEach((v, k) => { worst = Math.max(worst, Math.abs(v - staged.pieces[i]!.m[k]!)); }));
    expect(worst).toBeLessThan(1e-9);
    const rest = ({ pieces: _pieces, name: _name, ...more }: typeof staged) => more;
    expect(rest(layout)).toEqual(rest(staged));
    // Saved again from what it opened, it is the same record: an open and a save change nothing.
    expect(layoutOfRecord(record)).toEqual(layout);
    // The geometry kept is the pair's own file, under the name the layout carries.
    expect([...s.kept.keys()]).toEqual([staged.geometry]);
    expect(await geometryRefOf((await disk(CROSSROADS_XMAS.geometry))!)).toBe(staged.geometry);
  });
});
