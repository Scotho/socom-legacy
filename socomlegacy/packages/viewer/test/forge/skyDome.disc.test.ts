// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap, type LoadedMap, type LoadedMesh } from '../../src/loadMap';
import * as skyDome from '../../src/forge/skyDome';

/**
 * The Forge's `skyFrom` on a disc map (a browser adaptation, FG.R2; found by looking at the owner's page, 2026-12-19):
 * what each disc map's sky is, by the Forge's own test (`./skyDome`: a sky- or cloud-textured world part or prop that is
 * dome-sized or held at the camera). Several maps' skies are props, not world parts: Crossroads' `mp72_sky`, Blizzard's
 * `alaska4d_sky`, Chain Reaction's `sky_follow` -- and Chain Reaction's one cloud-textured world part is a small window
 * backdrop, not its sky. Off the dev disc (`SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`; skipped -- and said so --
 * without it). The census prints every archive's sky, and names the archives the test finds none on.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const HAVE = DISC !== '' && ['MP1', 'MP72', 'MP81', 'MP82'].every((m) => existsSync(join(DISC, 'RUN', `${m}.ZDB`)));

const loaded = new Map<string, Promise<LoadedMap>>();
const load = (stem: string): Promise<LoadedMap> => {
  let m = loaded.get(stem);
  if (!m) { m = loadMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`); loaded.set(stem, m); }
  return m;
};
/** Horizontal span (x by z) and height band of parts, in world space. */
const sizeOf = (parts: readonly LoadedMesh[]): string => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of parts) for (let i = 0; i + 2 < p.positions.length; i += 3) {
    const x = p.positions[i]!, y = p.positions[i + 1]!, z = p.positions[i + 2]!;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  return `${(x1 - x0).toFixed(0)} x ${(z1 - z0).toFixed(0)}, y ${y0.toFixed(0)}..${y1.toFixed(0)}`;
};

describe.skipIf(!HAVE)("each disc map's own sky, world parts and props (skipped without SOCOM_DISC)", () => {
  it("Crossroads' (MP72) sky is its prop mp72_sky, no world part", async () => {
    const map = await load('MP72');
    expect(skyDome.skyPartsOf(map)).toEqual([]);
    expect(skyDome.skyPropsOf(map).map((p) => p.prop.modelName)).toEqual(['mp72_sky']);
    expect([...skyDome.ownSkyOf(map).models]).toEqual(['mp72_sky']);
    expect(skyDome.skyDomeFor(map, 'MP1').world.length).toBeGreaterThan(0);
  }, 120_000);

  it("Blizzard's (MP1) sky copies: its prop alaska4d_sky, not its sun", async () => {
    const map = await load('MP1');
    expect(skyDome.skyPropsOf(map).map((p) => p.prop.modelName)).toEqual(['alaska4d_sky']);
    const dome = skyDome.skyDomeFor(map, 'MP72');
    expect(dome.world.length).toBeGreaterThan(0);
    expect(new Set(dome.world.map((m) => m.textureName))).toEqual(new Set(['MP1/alaska4d_sky01.tif']));
  }, 120_000);

  it("Chain Reaction's (MP81) sky is its prop sky_follow -- not the cloud-textured window panel, not the skylight's glass", async () => {
    const map = await load('MP81');
    expect(skyDome.skyPartsOf(map)).toEqual([]);
    expect(skyDome.skyPropsOf(map).map((p) => p.prop.modelName)).toEqual(['sky_follow']);
    const dome = skyDome.skyDomeFor(map, 'MP72');
    expect(dome.world.length).toBeGreaterThan(0);
    expect(new Set(dome.world.map((m) => m.textureName))).toEqual(new Set(['MP81/clouds.tif']));
    // The copied dome spans the sky plane (5550 x 5835), not the 110 x 240 panel.
    expect(sizeOf(dome.world).startsWith('5550 x 5835'), sizeOf(dome.world)).toBe(true);
  }, 120_000);

  it("Guidance's (MP82) sky is unchanged: its 18 skycap world parts, held at the camera", async () => {
    const map = await load('MP82');
    const parts = skyDome.skyPartsOf(map);
    expect(parts).toHaveLength(18);
    expect(parts.every((p) => p.textureName === 'mp82_skycap.tif' && !!p.movePath)).toBe(true);
    expect(skyDome.skyPropsOf(map)).toEqual([]);
    expect(skyDome.skyDomeFor(map, 'MP72').world).toHaveLength(18);
  }, 120_000);

  it("M63's sky is its 5 star.tif world parts, held at the camera; M73's its one stars01.tif dome over the whole map", async () => {
    const m63 = skyDome.skyPartsOf(await load('M63'));
    expect(m63).toHaveLength(5);
    expect(m63.every((p) => p.textureName === 'star.tif' && !!p.movePath)).toBe(true);
    const m73 = skyDome.skyPartsOf(await load('M73'));
    expect(m73.map((p) => p.textureName)).toEqual(['stars01.tif']);
    expect(sizeOf(m73).startsWith('4096 x 4096'), sizeOf(m73)).toBe(true);
  }, 120_000);

  it('the census: every archive on the disc, its sky world parts and sky props; the ones with none named', async () => {
    const stems = readdirSync(join(DISC, 'RUN')).filter((f) => /\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    const rows: string[] = [], none: string[] = [], stars: string[] = [];
    for (const stem of stems) {
      const map = await load(stem);
      loaded.delete(stem);
      const world = skyDome.skyPartsOf(map), props = skyDome.skyPropsOf(map);
      const textures = [...new Set(world.map((p) => p.textureName))].join(' ');
      const held = world.some((p) => p.movePath) ? ' held' : '';
      const propText = props.map((p) => `${p.prop.modelName}#${p.place} (${sizeOf(skyDome.skyMeshesOf({ world: [], props: [p.prop], meta: map.meta }))}${p.movePath ? ', held' : ''})`).join('; ');
      rows.push(`${stem.padEnd(5)} world: ${world.length ? `${world.length} parts [${textures}] ${sizeOf(world)}${held}` : '-'} | props: ${propText || '-'}`);
      if (!world.length && !props.length) none.push(stem);
      // Every star-named world texture and prop the dome's name test meets, taken or refused, with its span.
      const takenWorld = new Set(world), takenProps = new Set(props.map((p) => p.prop));
      const starTextures = [...new Set(map.world.map((m) => m.textureName).filter((t): t is string => !!t && /star/i.test(t)))];
      for (const t of starTextures) {
        const parts = map.world.filter((m) => m.textureName === t);
        stars.push(`${stem.padEnd(5)} W ${t}: ${parts.length} parts, ${sizeOf(parts)}${parts.some((p) => p.movePath) ? ', held' : ''} -> ${parts.some((p) => takenWorld.has(p)) ? 'TAKEN' : 'refused'}`);
      }
      for (const p of map.props.filter((q) => q.parts.some((part) => !!part.textureName && /star/i.test(part.textureName)))) {
        stars.push(`${stem.padEnd(5)} P ${p.modelName}: ${sizeOf(skyDome.skyMeshesOf({ world: [], props: [p] }))} -> ${takenProps.has(p) ? 'TAKEN' : 'refused'}`);
      }
    }
    console.log(`SKY CENSUS\n${rows.join('\n')}\nNO SKY: ${none.join(' ') || '(none)'}\nSTAR-NAMED\n${stars.join('\n') || '(none)'}`);
    expect(none).not.toContain('MP1');
    expect(none).not.toContain('MP72');
  }, 900_000);
});
