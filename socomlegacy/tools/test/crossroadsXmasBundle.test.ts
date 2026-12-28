import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CROSSROADS_XMAS_BUNDLED, CROSSROADS_XMAS_OPEN, eventAvailable } from '@s2u/archive/mapNames';
import { CROSSROADS_XMAS_SOURCE, crossroadsXmasBuild, readCrossroadsXmasBundle, stageCrossroadsXmasHost } from '../../packages/match/src/crossroadsXmasBundle';

// OT.R251, a build adaptation. Synthetic bytes: the check is of digests, never of one revision of the map.
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const geometry = Buffer.from([1, 2, 3, 4]);
const layout = Buffer.from(JSON.stringify({ geometry: `geometry:${sha(geometry)}` }) + '\n');

let root: string, dir: string, out: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'xmas-bundle-'));
  dir = join(root, 'MP72-xmas'); out = join(root, 'out', 'variants', 'MP72-xmas');
  mkdirSync(dir);
  writeFileSync(join(dir, 'layout.json'), layout);
  writeFileSync(join(dir, 'geometry.slge'), geometry);
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('the fan map\'s pair in a page or host build (OT.R251)', () => {
  it('open implies bundled', () => { expect(CROSSROADS_XMAS_OPEN && !CROSSROADS_XMAS_BUNDLED).toBe(false); });

  // The server branch's note: open without bundled must offer nothing (central would offer a map every host refuses).
  it('the offer needs open, bundled and the files, and a pinned revision', () => {
    const pin = 'a'.repeat(64);
    expect(eventAvailable(pin, true, true, true)).toBe(true);
    expect(eventAvailable(pin, true, true, false)).toBe(false);
    expect(eventAvailable(pin, true, false, true)).toBe(false);
    expect(eventAvailable(pin, false, true, true)).toBe(false);
    expect(eventAvailable('', true, true, true)).toBe(false);
  });

  it('not bundled: nothing is staged, and the build says so', () => {
    expect(stageCrossroadsXmasHost(out, crossroadsXmasBuild(false, dir, sha(layout)))).toMatch(/not bundled/);
    expect(existsSync(join(root, 'out'))).toBe(false);
  });

  it('bundled: the two files alone, byte for byte', () => {
    writeFileSync(join(dir, 'debug.json'), '{}');
    expect(stageCrossroadsXmasHost(out, crossroadsXmasBuild(true, dir, sha(layout)))).toContain(sha(layout));
    expect(readdirSync(out).sort()).toEqual(['geometry.slge', 'layout.json']);
    expect(readFileSync(join(out, 'layout.json')).equals(layout)).toBe(true);
    expect(readFileSync(join(out, 'geometry.slge')).equals(geometry)).toBe(true);
  });

  it.each(['layout.json', 'geometry.slge'])('bundled: a pair without %s fails', (name) => {
    rmSync(join(dir, name));
    expect(() => crossroadsXmasBuild(true, dir, sha(layout))).toThrow(new RegExp(`${name.replace('.', '\\.')} is missing`));
  });

  it('bundled: another layout or another geometry fails', () => {
    expect(() => crossroadsXmasBuild(true, dir, '0'.repeat(64))).toThrow(/not the pinned revision/);
    writeFileSync(join(dir, 'geometry.slge'), Buffer.from([9]));
    expect(() => crossroadsXmasBuild(true, dir, sha(layout))).toThrow(/not the layout's/);
  });

  it('bundled, the whole directory absent (the public source export): the build goes on without the map and says so', () => {
    const b = crossroadsXmasBuild(true, join(root, 'absent'), sha(layout));
    expect(b).toEqual({ pair: null, said: expect.stringMatching(/not in this source/) as string });
    stageCrossroadsXmasHost(out, b);
    expect(existsSync(out)).toBe(false);
  });

  it.skipIf(!existsSync(CROSSROADS_XMAS_SOURCE))('the committed pair is the pinned one', () => {
    expect(readCrossroadsXmasBundle()).not.toBeNull();
  });
});
