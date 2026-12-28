import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isDiscArchiveStem } from '../../archive/src/discArchives';

/**
 * SA-5 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R16): the SHA-256 of each `RUN/` file the match
 * server reads off its operator's own disc, which the supervisor reports over the control link and central compares
 * with the US disc's table (`packages/central/src/discDigests.json`, written once by `tools/hostDigests.ts`). Two hosts
 * have run with files missing that changed the game (no `ZWEAPON.ZAR`; no M51..M83: `deploy/README.md`), so a host
 * whose digests do not match is not placed, and its supervisor logs which files (`compareDigests`).
 *
 * **Product track, an adaptation** (an integrity check of ours; the original had no community hosts, OT.R27). The
 * files are the match server's own reads, read off `packages/match/src` (never imported from it):
 * - `RUN/MOTION_P.ZAR` -- the clips' root motion (`server.ts` L532, `loadSimClips`: `simMap.ts` L255,
 *   `MOTION_PACK_PATH`, `motionTable.ts` L23) and the hit volumes' pack (`loadSimSkeletons`, `simMap.ts` L438);
 * - `RUN/READERC.ZAR` -- the kits' characters (`server.ts` L535, `loadKitSource`: `loadout.ts` L414), the mission list
 *   (`server.ts` L538), the clips' table (`simMap.ts` L254) and the skeletons (`simMap.ts` L438);
 * - `RUN/ZWEAPON.ZAR` -- the arsenal's kit table (`loadKitSource`, `loadout.ts` L414);
 * - `RUN/<STEM>.ZDB` -- a map's archive: a game's or a standing room's (`server.ts` `parse`, L749/L757, and its
 *   skeletons L753), and a forge lobby's base and pieces by any archive stem (`makeForgeRoom`, `server.ts` L798/L804;
 *   `forgeSimMap.ts` L247-L254), the campaign's M51..M83 among them (FG.R16). The served set is the `RUN/MP<n>.ZDB`
 *   archives the disc holds (`servedStems`, `server.ts` L1469-L1479).
 * The server reads each by its upper-case path (`RUN/${upper}.ZDB`), so a lower-case name is not one it reads.
 * CMV-0 (LATER 963): only the disc's archives (`@s2u/archive` `isDiscArchiveStem`: the 22 maps and the 12 campaign
 * missions, central's digest table's `.ZDB` rows) -- the match server forms a path for no other (`server.ts`
 * `forgeArchivePath`, `servedStems`), so a stem-shaped file beside them (MP99, an HDD map's MP54, FLOOR) is not hashed,
 * reported or served.
 */

/** The archives every room reads, whatever its map. */
export const DIGEST_FIXED_FILES = ['RUN/MOTION_P.ZAR', 'RUN/READERC.ZAR', 'RUN/ZWEAPON.ZAR'] as const;

/** A map archive at `RUN/` as the server reads one: one of the disc's archives' stems (CMV-0), upper case, `.ZDB`. */
const ARCHIVE = /^([A-Z0-9_]{1,16})\.ZDB$/;
const isDiscArchive = (name: string): boolean => { const m = ARCHIVE.exec(name); return m !== null && isDiscArchiveStem(m[1]!); };

/** A served map's archive (`server.ts` `MAP_ARCHIVE`, L1469): `RUN/MP<n>.ZDB`, one or two digits. */
const MAP_ARCHIVE = /^RUN\/(MP\d{1,2})\.ZDB$/;

/** The SHA-256 of a file, streamed (a map's archive is up to 17 MB; the whole set about 450 MB), as lower-case hex. */
export function fileDigest(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** The files to hash under the disc's root (the directory holding `RUN/`): those of them it holds, sorted. */
export async function digestFiles(disc: string): Promise<string[]> {
  let names: string[];
  try {
    names = (await readdir(join(disc, 'RUN'), { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
  const fixed = new Set<string>(DIGEST_FIXED_FILES);
  return names
    .map((n) => `RUN/${n}`)
    .filter((p) => fixed.has(p) || isDiscArchive(p.slice(4)))
    .sort();
}

/** Each file of `digestFiles` and its digest, the keys sorted. A file the disc lacks is absent, not an error. */
export async function discDigests(disc: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const file of await digestFiles(disc)) out[file] = await fileDigest(join(disc, file));
  return out;
}

/** A file whose digest is not the expected one. */
export interface DigestDifference { file: string; why: 'missing' | 'differs' }

/**
 * The expected files the actual digests miss or disagree on, sorted by file -- what the supervisor logs and why central
 * does not place the host (SA.R16). A file the host holds beyond the table is not a difference.
 */
export function compareDigests(expected: Readonly<Record<string, string>>, actual: Readonly<Record<string, string>>): DigestDifference[] {
  const out: DigestDifference[] = [];
  for (const file of Object.keys(expected).sort()) {
    const have = Object.prototype.hasOwnProperty.call(actual, file) ? actual[file] : undefined;
    if (have === undefined) out.push({ file, why: 'missing' });
    else if (have !== expected[file]) out.push({ file, why: 'differs' });
  }
  return out;
}

/** The map stems a host serves (`server.ts` `servedStems`): its `RUN/MP<n>.ZDB` archives, by number -- CMV-0: the disc's alone. */
export function servedStems(files: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const f of files) {
    const m = MAP_ARCHIVE.exec(f);
    if (m && isDiscArchiveStem(m[1]!)) out.add(m[1]!);
  }
  return [...out].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
}
