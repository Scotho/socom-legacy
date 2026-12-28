import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { zipSync } from 'fflate';
import { HttpAssetSource, parseZdb, type DlcMapPin } from '@s2u/archive';
import { ENGINE_CONTRACT_VERSIONS, PACK_TARGET_US } from '@s2u/creator-contracts';
import { threePackages } from '../../archive/test/cdbPackage';
import { modsRows } from '../src/console/adapters/mods';
import { listServedMaps } from '../src/discIndex';
import { DLC_BAD_COPIES, DLC_BUNDLE_ID, DLC_MAPS_NOTICE } from '../src/mods/dlcMaps';
import { applyOverrideSource, installModOverrides } from '../src/mods/override';
import { memoryModLibrary } from '../src/mods/store';
import { createPackRegistry, type PackRegistry } from '../src/packs/registry';
import { idbPackDatabase } from '../src/packs/storage';
import { memoryHdStore } from '../src/hdTexturePackStore';
import { memoryUploadBackend, UploadedPacks } from '../src/texturePackStore';

/**
 * The three downloadable maps through MODS (`../src/mods/dlcMaps`), over made-up packages (`archive/test/cdbPackage`)
 * with pins of their own: no byte of a real package is here.
 */
const { packages, pins } = threePackages();
const NAMES = ['MP63.CDB', 'MP74.CDB', 'MP54.CDB'];
const file = (name: string, bytes: Uint8Array): File => new File([bytes.slice().buffer as ArrayBuffer], name);
const three = (): File[] => packages.map((bytes, i) => file(NAMES[i]!, bytes));
function setup(dlcPins: readonly DlcMapPin[] = pins): { api: PackRegistry; mods: ReturnType<typeof memoryModLibrary> } {
  const mods = memoryModLibrary(), settings = new Map<string, string>();
  const api = createPackRegistry({ context: { target: PACK_TARGET_US, contract: ENGINE_CONTRACT_VERSIONS, packs: [], handlers: [] },
    database: idbPackDatabase(() => new IDBFactory()), mods, maps: { get: () => null, set: () => {} },
    models: { read: async () => null, put: async () => {}, remove: async () => {} }, textures: new UploadedPacks(memoryUploadBackend()),
    hd: memoryHdStore(), channel: () => null, dlcPins,
    flags: { get: (k) => settings.get(k) ?? null, set: (k, v) => { settings.set(k, v); }, remove: (k) => { settings.delete(k); } } });
  return { api, mods };
}
/** A disk image with the packages at `offsets`, and what was read of it. */
function image(offsets: readonly number[], size: number, bodies = packages): { file: File; reads: number[] } {
  const bytes = new Uint8Array(size), reads: number[] = [];
  bodies.forEach((body, i) => bytes.set(body, offsets[i]!));
  const whole = file('MADE UP HDD.raw', bytes), slice = whole.slice.bind(whole);
  whole.slice = (start?: number, end?: number) => { reads.push(end! - start!); return slice(start, end); };
  whole.arrayBuffer = () => { throw new Error('the image was read whole'); };
  return { file: whole, reads };
}
const MIB = 1024 * 1024;

describe('the downloadable maps in MODS', () => {
  it('keeps the three .CDB files as one mod of three map archives', async () => {
    const { api, mods } = setup();
    expect(await api.importDrop(three())).toMatchObject({ id: `mod:${DLC_BUNDLE_ID}`, kind: 'mod', stored: true });
    const kept = (await mods.read()).packages;
    expect(kept.length).toBe(1);
    const names = kept[0]!.files.map((f) => f.name);
    expect(names.sort()).toEqual(['MP54.ZDB', 'MP63.ZDB', 'MP74.ZDB', 'mod.json']);
    expect(parseZdb(kept[0]!.files.find((f) => f.name === 'MP63.ZDB')!.bytes).length).toBe(3);
  });

  it('takes them from a zip and from a folder with other files beside them', async () => {
    const zip = zipSync(Object.fromEntries(packages.map((b, i) => [`RUN/${NAMES[i]}`, b])));
    expect(await setup().api.importDrop([file('maps.zip', zip)])).toMatchObject({ id: `mod:${DLC_BUNDLE_ID}` });
    const folder = [...three(), file('readme.doc', new Uint8Array(4))];
    folder.forEach((f) => Object.defineProperty(f, 'webkitRelativePath', { value: `maps/${f.name}` }));
    expect(await setup().api.importDrop(folder)).toMatchObject({ id: `mod:${DLC_BUNDLE_ID}` });
  });

  it('passes over what a Mac adds to a zip', async () => {
    const twin = new Uint8Array([0, 5, 22, 7, 0, 2, 0, 0]);                  // an AppleDouble head, no package
    const zip = zipSync(Object.fromEntries(packages.flatMap((b, i) => [[`maps/${NAMES[i]}`, b], [`__MACOSX/maps/._${NAMES[i]}`, twin]])));
    expect(await setup().api.importDrop([file('maps.zip', zip)])).toMatchObject({ id: `mod:${DLC_BUNDLE_ID}` });
  });

  it('leaves a pack that MODS reads to its own reader, whatever .bin or .img lies beside it', async () => {
    // A zip of PNGs is a texture pack's sources: its own answer here, with no map loaded, and not the disk image's.
    const zip = zipSync({ 'art/wall.png': new Uint8Array(8), 'art/notes.bin': new Uint8Array(8), 'art/old.img': new Uint8Array(8) });
    await expect(setup().api.importDrop([file('art.zip', zip)])).rejects.toThrow(/texture pack of PNGs/);
  });

  it('finds them in an unzipped disk image, read a slice at a time', async () => {
    const { api } = setup(), disk = image([MIB + 512, 9 * MIB, 17 * MIB - 1024], 18 * MIB);
    expect(await api.importDrop([disk.file])).toMatchObject({ id: `mod:${DLC_BUNDLE_ID}` });
    expect(Math.max(...disk.reads)).toBeLessThanOrEqual(8 * MIB);
  });

  it('looks at the known places first, so a known image is not read through', async () => {
    const at = [2 * MIB, 5 * MIB, 11 * MIB], { api } = setup(pins.map((p, i) => ({ ...p, imageAt: at[i]! })));
    const disk = image(at, 40 * MIB);
    await api.importDrop([disk.file]);
    expect(disk.reads.reduce((n, r) => n + r, 0)).toBeLessThan(MIB);
  });

  it('passes over a damaged copy in an image when a whole one follows', async () => {
    const bad = packages[0]!.slice(); bad[bad.length - 70]! ^= 1;
    const disk = image([MIB, 2 * MIB, 3 * MIB, 4 * MIB], 5 * MIB, [bad, ...packages]);
    expect(await setup().api.importDrop([disk.file])).toMatchObject({ id: `mod:${DLC_BUNDLE_ID}` });
  });

  it('gives up on a map after a bounded number of bad copies, and never hashes members that overlap', async () => {
    const bad = packages[0]!.slice(); bad[bad.length - 70]! ^= 1;
    const step = Math.ceil(bad.length / 512) * 512, copies = Array.from({ length: 200 }, () => bad);
    const disk = image(copies.map((_, i) => MIB + i * step), 2 * MIB + 200 * step, copies);
    await expect(setup().api.importDrop([disk.file])).rejects.toThrow(/After Hours is damaged/);
    expect(disk.reads.filter((n) => n === bad.length).length).toBeLessThanOrEqual(DLC_BAD_COPIES);

    // Two members that both span the whole package: refused by the table, before the package is read.
    const over = packages[0]!.slice(), view = new DataView(over.buffer);
    for (const row of [0, 2]) { view.setUint32(0xa0 + row * 0x70 + 0x44, 0xa0 + 3 * 0x70, true); view.setUint32(0xa0 + row * 0x70 + 0x4c, over.length - 64 - 0xa0 - 3 * 0x70, true); }
    const one = image([MIB], 2 * MIB, [over]);
    await expect(setup().api.importDrop([one.file])).rejects.toThrow(/After Hours is damaged/);
    expect(one.reads.filter((n) => n === over.length)).toEqual([]);
  });

  it('refuses in plain words, and keeps nothing', async () => {
    const refused = async (files: File[], words: RegExp): Promise<void> => {
      const { api, mods } = setup();
      await expect(api.importDrop(files)).rejects.toThrow(words);
      expect((await mods.read()).packages).toEqual([]);
    };
    const damaged = packages[1]!.slice(); damaged[damaged.length - 70]! ^= 1;
    await refused([three()[0]!, file('MP74.CDB', damaged), three()[2]!], /^Liberation is damaged/);
    const cut = packages[1]!.subarray(0, packages[1]!.length - 200);
    await refused([three()[0]!, file('MP74.CDB', cut), three()[2]!], /^Liberation is damaged/);
    const altered = packages[2]!.slice(); altered[altered.length - 1]! ^= 1;   // every member whole, the package not the original
    await refused([three()[0]!, three()[1]!, file('MP54.CDB', altered)], /^Last Bastion is not the original download/);
    await refused(three().slice(0, 2), /Last Bastion \(MP54\.CDB\).*missing/);
    await refused([...three(), file('OTHER.CDB', new Uint8Array(4096))], /^OTHER\.CDB is not a map package/);
    await refused([file('EMPTY.raw', new Uint8Array(3 * MIB))], /none of the three/);
    await refused([file('hdd.zip', zipSync({ 'SOCOM II HDD.raw': new Uint8Array(64) }))], /Unzip it first/);
  });

  it('says on its row and nowhere else what the maps cannot do yet', async () => {
    const { api } = setup();
    await api.importDrop(three());
    const [row] = modsRows(await api.list(), await api.modsState.read());
    expect(row).toMatchObject({ kind: 'mod', note: DLC_MAPS_NOTICE });
    expect(DLC_MAPS_NOTICE).toMatch(/not been checked against the original/);
    expect(DLC_MAPS_NOTICE).not.toMatch(/look around|sounds/);
  });
});

describe('an added map in the test room\'s list', () => {
  it('joins a served tree\'s maps, which name only the extracted ones', async () => {
    const index = { maps: [{ archive: 'MP2', path: 'RUN/MP2.ZDB', name: 'FROSTFIRE' }], common: ['RUN/READERC.ZAR'] };
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify(index))) as typeof fetch;
    try {
      const served = new HttpAssetSource('/maps/');
      expect((await listServedMaps(served)).maps).toEqual(index.maps);
      installModOverrides([{ path: 'RUN/MP63.ZDB', bytes: new Uint8Array(64) }]);
      const listed = await listServedMaps(applyOverrideSource(served));
      expect(listed.maps.map((m) => m.path)).toEqual(['RUN/MP2.ZDB', 'RUN/MP63.ZDB']);
      expect(listed.problems.map((p) => p.path)).toEqual(['RUN/MP63.ZDB']);   // 64 zeros name no map: said, still listed
    } finally { installModOverrides(null); globalThis.fetch = real; }
  });
});
