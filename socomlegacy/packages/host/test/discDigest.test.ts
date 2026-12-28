import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DIGEST_FIXED_FILES, compareDigests, digestFiles, discDigests, fileDigest, servedStems } from '../src/discDigest';

/**
 * SA-5 (the server split, SA.R16): a host's digests of the `RUN/` files the match server reads. Product track: the
 * digests are an adaptation (an integrity check the original never had); the files are the server's own reads. The
 * disc here is a few made-up bytes in a temporary directory -- nothing of the disc enters the tree.
 */

const sha = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const root = mkdtempSync(join(tmpdir(), 'sa5-digest-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function disc(name: string, files: Record<string, string | Uint8Array>): string {
  const dir = join(root, name);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

describe('SA-5: the digests of the RUN/ files the match server reads', () => {
  it('names the three archives every room reads (the clips, the characters and the kits)', () => {
    expect([...DIGEST_FIXED_FILES]).toEqual(['RUN/MOTION_P.ZAR', 'RUN/READERC.ZAR', 'RUN/ZWEAPON.ZAR']);
  });

  it('streams a file through SHA-256 (a file larger than one chunk too)', async () => {
    const big = new Uint8Array(3 * 65_536 + 17).map((_, i) => (i * 31) & 0xff);
    const dir = disc('stream', { 'RUN/MP1.ZDB': big });
    expect(await fileDigest(join(dir, 'RUN/MP1.ZDB'))).toBe(sha(big));
  });

  it('lists the fixed archives and every disc archive at RUN/ (upper case, as the server reads RUN/<STEM>.ZDB)', async () => {
    const dir = disc('list', {
      'RUN/MOTION_P.ZAR': 'm', 'RUN/READERC.ZAR': 'r', 'RUN/ZWEAPON.ZAR': 'z', 'RUN/MP1.ZDB': '1', 'RUN/MP10.ZDB': '10',
      'RUN/M51.ZDB': 'c', 'RUN/SOUNDRDR.ZAR': 'not read', 'RUN/mp99.zdb': 'lower case', 'RUN/COMMON/X.ZDB': 'nested',
    });
    expect(await digestFiles(dir)).toEqual(['RUN/M51.ZDB', 'RUN/MOTION_P.ZAR', 'RUN/MP1.ZDB', 'RUN/MP10.ZDB', 'RUN/READERC.ZAR', 'RUN/ZWEAPON.ZAR']);
  });

  it("CMV-0 (LATER 963): only the fixed files and the disc's archives are hashed -- never MP99, an HDD map's MP54, FLOOR or X1", async () => {
    const dir = disc('cmv0', {
      'RUN/MP2.ZDB': '2', 'RUN/M51.ZDB': 'c', 'RUN/MP99.ZDB': 'planted', 'RUN/MP54.ZDB': 'planted', 'RUN/FLOOR.ZDB': 'planted',
      'RUN/X1.ZDB': 'planted', 'RUN/READERC.ZAR': 'r',
    });
    expect(await digestFiles(dir)).toEqual(['RUN/M51.ZDB', 'RUN/MP2.ZDB', 'RUN/READERC.ZAR']);
    expect(servedStems(['RUN/MP2.ZDB', 'RUN/MP99.ZDB', 'RUN/MP54.ZDB'])).toEqual(['MP2']);
  });

  it('hashes each file present; a fixed archive the disc lacks is absent, not hashed', async () => {
    const dir = disc('partial', { 'RUN/READERC.ZAR': 'r', 'RUN/MP2.ZDB': 'two' });
    expect(await discDigests(dir)).toEqual({ 'RUN/MP2.ZDB': sha('two'), 'RUN/READERC.ZAR': sha('r') });
  });

  it('a disc with no RUN/ hashes nothing', async () => {
    expect(await discDigests(join(root, 'nowhere'))).toEqual({});
  });

  it('compareDigests names each file that differs or is missing, and ignores a file not expected', () => {
    const expected = { 'RUN/MP1.ZDB': sha('1'), 'RUN/READERC.ZAR': sha('r'), 'RUN/ZWEAPON.ZAR': sha('z') };
    expect(compareDigests(expected, { ...expected, 'RUN/EXTRA.ZDB': sha('x') })).toEqual([]);
    expect(compareDigests(expected, { 'RUN/MP1.ZDB': sha('1'), 'RUN/READERC.ZAR': sha('other') })).toEqual([
      { file: 'RUN/READERC.ZAR', why: 'differs' },
      { file: 'RUN/ZWEAPON.ZAR', why: 'missing' },
    ]);
  });

  it('servedStems: the MP<n> archives, as the server serves them (server.ts MAP_ARCHIVE)', () => {
    expect(servedStems(['RUN/MP1.ZDB', 'RUN/M51.ZDB', 'RUN/MP64.ZDB', 'RUN/READERC.ZAR', 'RUN/MP100.ZDB'])).toEqual(['MP1', 'MP64']);
  });
});
