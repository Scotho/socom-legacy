import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';
import { isDiscArchiveStem } from '@s2u/archive/discArchives';
import { layoutOfRecord, parseAssetId, parseLayout, readCreatorRecord, sha256Hex, type Layout } from '@s2u/creator-contracts';
import { decodeGeometry, gunzip } from '../forge/geometry/geometryFile';

/**
 * Product adaptation, OT.R251. The two files of the private Crossroads Christmas fan map.
 * This reads a bundled pair only. It neither admits an uploaded map nor changes Forge's online policy.
 */
export interface CrossroadsXmasData {
  layout: Layout;
  geometry: ReturnType<typeof decodeGeometry>;
}

/** Forge's parseTextureAsset and lendInto (forge/page.ts). The player supplies each donor archive. */
export function crossroadsXmasTexture(id: string): { source: string; name: string } {
  const match = typeof id === 'string' && /^texture\.([A-Za-z0-9_]+):(.+)$/.exec(id);
  if (!match || !isDiscArchiveStem(match[1]!)) throw new Error(`Unknown borrowed texture ${id}`);
  return { source: match[1]!, name: match[2]!.toLowerCase() };
}

/** Keep raw layout matrices exact. Going through a compact save would quantize their transforms. */
function readLayout(text: string): Layout {
  const raw: unknown = JSON.parse(text);
  if (!raw || typeof raw !== 'object') throw new Error('Expected a Forge layout or saved record');
  if ('rules' in raw) throw new Error('A separate Forge rules draft cannot ship with Frostroads');
  if ('missing' in raw && Array.isArray(raw.missing) && raw.missing.length) throw new Error('The layout has missing pieces');
  const { record } = readCreatorRecord(text); // Includes duplicate ID checks even for a raw layout.
  return 'forge' in raw ? parseLayout(text) : layoutOfRecord(record);
}

export async function readCrossroadsXmasData(layoutText: string, geometryBytes: Uint8Array): Promise<CrossroadsXmasData> {
  const layout = readLayout(layoutText);
  if (layout.base.kind !== 'map' || layout.base.archive !== 'MP72') throw new Error('Frostroads must use the MP72 map base');
  if (!layout.geometry) throw new Error('Missing geometry reference. Use the named Forge save with its geometry asset.');
  if (layout.npcs?.length) throw new Error('Frostroads has no CPUs. Remove the NPC placements.');
  if (layout.mode || layout.requires?.length || layout.pieces.some((p) => p.content)) {
    throw new Error('Frostroads cannot depend on creator packs or a custom mode');
  }
  for (const piece of layout.pieces) {
    const asset = parseAssetId(piece.asset);
    if (!asset || !isDiscArchiveStem(asset.archive)) throw new Error(`Unknown piece archive for ${piece.asset}`);
  }

  // Match geometryStore.geometryRefOf on the exact stored bytes, before Forge's optional gzip is unpacked.
  if (layout.geometry !== `geometry:${await sha256Hex(geometryBytes)}`) throw new Error('Geometry does not match the layout reference');
  // A Node Buffer can share a pool. Give the SLGE reader a Uint8Array whose slice() copies the view.
  const geometry = decodeGeometry(await gunzip(new Uint8Array(geometryBytes)));
  if (!geometry.geo.objects.length || [...geometry.geo.objects, ...geometry.hull?.objects ?? []].some((o) => !o.mesh)) {
    throw new Error('The Frostroads geometry is missing a mesh');
  }
  if (!Array.isArray(geometry.lent)) throw new Error('Invalid borrowed texture list');
  for (const id of geometry.lent) crossroadsXmasTexture(id);
  return { layout, geometry };
}

/** Stock objects whose hull edits depend on the optional collision owner tags. Report them during staging. */
export function christmasHullChecks(geometry: CrossroadsXmasData['geometry']): string[] {
  return geometry.geo.objects.filter((o) => o.group !== undefined && (o.moved || o.reshaped || o.hidden)).map((o) => o.id);
}

export type ChristmasReader = (name: string) => Promise<Uint8Array | undefined>;

/** Same revision check on the page, in replay playback and on the host. Only the bytes' transport varies. */
export async function readCrossroadsXmasPair(expectedRevision: string, read: ChristmasReader): Promise<CrossroadsXmasData> {
  const layout = await read(CROSSROADS_XMAS.layout);
  if (!layout) throw new Error('Missing Frostroads layout');
  if (await sha256Hex(layout) !== expectedRevision) throw new Error('Frostroads revision mismatch');
  const geometry = await read(CROSSROADS_XMAS.geometry);
  if (!geometry) throw new Error('Missing Frostroads geometry');
  return readCrossroadsXmasData(new TextDecoder('utf-8', { fatal: true }).decode(layout), geometry);
}
