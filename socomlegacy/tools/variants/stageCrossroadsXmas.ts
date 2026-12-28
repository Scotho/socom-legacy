import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';
import { bankSoundNames } from '../../packages/viewer/src/soundData';
import { loadBundledHitBodies } from '../../packages/match/src/bundledRoster';
import { rosterIsEmpty } from '../../packages/viewer/src/forge/rosterSetting';
import { loadSimSkeletons } from '../../packages/viewer/src/simMap';
import { checkChristmasLayout, CHRISTMAS_BELL, loadCrossroadsXmasMap } from '../../packages/viewer/src/variants/crossroadsXmasMap';
import { onlineCreatorLayoutRefusal, sha256Hex } from '@s2u/creator-contracts';
import { christmasHullChecks, readCrossroadsXmasData } from '../../packages/viewer/src/variants/crossroadsXmasData';

/**
 * Product adaptation, OT.R251. Stage the author's final named save and its stored SLGE together.
 * The destination must be new. No disc or donor texture is copied, and the summary stays on stdout.
 * The pair is for the private build only. Staging never changes map offers or online admission.
 */
export async function stageCrossroadsXmas(layoutPath: string, geometryPath: string, outputDirectory: string, source?: AssetSource) {
  const [text, bytes] = await Promise.all([readFile(layoutPath, 'utf8'), readFile(geometryPath)]);
  const { layout, geometry } = await readCrossroadsXmasData(text, bytes);
  const otherRefusals = onlineCreatorLayoutRefusal(layout).filter((d) => d.field !== 'geometry').map((d) => d.text);

  const layoutBytes = new TextEncoder().encode(JSON.stringify(layout) + '\n');
  const revision = await sha256Hex(layoutBytes);
  // Preflight the exact bytes to be written. Uploaded-layout admission has different capabilities.
  const checkCollisionFor = christmasHullChecks(geometry);
  if (source) {
    const map = await loadCrossroadsXmasMap(source, 'RUN/MP72.ZDB', revision, async (name) => {
      if (name === CROSSROADS_XMAS.layout) return layoutBytes;
      if (name === CROSSROADS_XMAS.geometry) return bytes;
      return undefined;
    });
    if (!rosterIsEmpty(layout.settings?.characters)) {
      await loadBundledHitBodies(source, layout, map, await loadSimSkeletons(source, 'RUN/MP72.ZDB'));
    }
  } else {
    checkChristmasLayout(layout);
    if (!rosterIsEmpty(layout.settings?.characters)) throw new Error('A disc is required to verify settings.characters');
    if (checkCollisionFor.length) throw new Error('A disc is required to verify the edited collision groups');
  }
  if (layout.objects?.some((o) => o.script)) {
    if (!source || !(await bankSoundNames(source, CROSSROADS_XMAS.stem)).includes(CHRISTMAS_BELL)) {
      throw new Error('Frostroads requires the MP72 bell in the disc sound banks');
    }
  }
  await mkdir(outputDirectory);
  // Write the layout last so a failed geometry write never creates a loadable pair.
  await writeFile(join(outputDirectory, 'geometry.slge'), bytes, { flag: 'wx' });
  await writeFile(join(outputDirectory, 'layout.json'), layoutBytes, { flag: 'wx' });
  return {
    revision, geometry: layout.geometry, geometryBytes: bytes.length, pieces: layout.pieces.length,
    drawObjects: geometry.geo.objects.length, hullObjects: geometry.hull?.objects.length ?? null,
    runtimeChecked: !!source, checkCollisionFor, borrowedTextures: geometry.lent, otherForgeLobbyRefusals: otherRefusals,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [layout, geometry, out, disc = process.env.SOCOM_DISC] = process.argv.slice(2);
  if (!layout || !geometry || !out || !disc || process.argv.length > 6) {
    console.error('usage: npx tsx tools/variants/stageCrossroadsXmas.ts <layout.json> <geometry.slge> <new-directory> [disc-root or set SOCOM_DISC]');
    process.exitCode = 2;
  } else {
    stageCrossroadsXmas(layout, geometry, out, new FsAssetSource(disc)).then(
      (summary) => console.log(JSON.stringify(summary, null, 2)),
      (e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; },
    );
  }
}
