import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { AssetSource } from '@s2u/archive';
import { FsAssetSource } from '@s2u/archive/node';
import { CROSSROADS_XMAS, CROSSROADS_XMAS_REVISION } from '@s2u/archive/mapNames';
import { describe, expect, it } from 'vitest';
import { snowStepTriangles } from '../src/snowFootsteps';
import { loadCrossroadsXmasMap, loadCrossroadsXmasWorld } from '../src/variants/crossroadsXmasMap';

/**
 * FRAMES (product track, a browser adaptation): the page builds Frostroads out of sixteen archives. What it holds while
 * it does is what an Xbox has least of, so each borrowed archive gives its pieces and goes. The map that comes out is the
 * whole load's, byte for byte.
 */
const disc = process.env.SOCOM_DISC;
const dataDir = new URL('../src/variants/data/', import.meta.url);
const ready = !!disc && [CROSSROADS_XMAS.layout, CROSSROADS_XMAS.geometry].every((f) => existsSync(new URL(f, dataDir)));
const read = (name: string) => readFile(new URL(name, dataDir));
const PATH = `RUN/${CROSSROADS_XMAS.stem}.ZDB`;

/** The most the borrowed maps may hold together beside the base, as a share of what whole loads hold. */
const HELD_SHARE = 1 / 3;

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const MB = 1048576;
const held = (): number => { gc(); gc(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };

/** The disc, noting what is held as each borrowed map's archive is asked for the first time. */
function watched(): { source: AssetSource; at: { path: string; held: number }[]; files: WeakMap<ArrayBufferLike, string> } {
  const disk = new FsAssetSource(disc!), at: { path: string; held: number }[] = [], seen = new Set<string>(), files = new WeakMap<ArrayBufferLike, string>();   // weak: the count itself must keep no file alive
  const source = new Proxy(disk, {
    get(target, key) {
      const value = Reflect.get(target, key) as unknown;
      if (key !== 'read') return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      return async (path: string, ...rest: []) => {
        if (/\.ZDB$/i.test(path)) { if (seen.has(path)) at.splice(at.findIndex((x) => x.path === path), 1); seen.add(path); at.push({ path, held: held() }); }
        const bytes = await target.read(path, ...rest);
        files.set(bytes.buffer, path);
        return bytes;
      };
    },
  });
  return { source, at, files };
}

/** Every buffer a map keeps alive, each once, with the first place that holds it: a small view keeps the whole of what it looks into. */
function buffersOf(v: unknown, at = 'map', out = new Map<ArrayBufferLike, string>(), seen = new Set<object>()): Map<ArrayBufferLike, string> {
  if (typeof v !== 'object' || !v || seen.has(v)) return out;
  seen.add(v);
  if (ArrayBuffer.isView(v)) { if (!out.has(v.buffer)) out.set(v.buffer, `${at} (${v.byteLength} of ${v.buffer.byteLength} bytes)`); return out; }
  if (v instanceof Map) { for (const [k, x] of v) { buffersOf(k, at, out, seen); buffersOf(x, `${at}(${String(k)})`, out, seen); } return out; }
  if (v instanceof Set) { for (const x of v) buffersOf(x, at, out, seen); return out; }
  for (const k of Object.keys(v)) buffersOf((v as Record<string, unknown>)[k], `${at}.${k}`, out, seen);
  return out;
}
const wholeBytes = (b: Map<ArrayBufferLike, string>): number => [...b.keys()].reduce((n, x) => n + x.byteLength, 0) / MB;

/** Where two maps part, first ten places; typed arrays by every byte, the load's own clock left out. */
function apart(a: unknown, b: unknown, at = 'map', out: string[] = [], seen = new Map<object, object>()): string[] {
  if (out.length >= 10 || Object.is(a, b)) return out;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) { out.push(`${at}: ${String(a).slice(0, 40)} / ${String(b).slice(0, 40)}`); return out; }
  if (seen.get(a) === b) return out;
  seen.set(a, b);
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) { out.push(`${at}: another kind`); return out; }
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    if (Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) !== 0) out.push(`${at}: ${a.byteLength} / ${b.byteLength} bytes`);
    return out;
  }
  if (a instanceof Map && b instanceof Map) return apart([...a], [...b], `${at}(map)`, out, seen);
  if (a instanceof Set && b instanceof Set) return apart([...a], [...b], `${at}(set)`, out, seen);
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.join() !== kb.join()) out.push(`${at}: keys ${ka.filter((k) => !kb.includes(k)).slice(0, 5).join()} / ${kb.filter((k) => !ka.includes(k)).slice(0, 5).join()} (${ka.length} / ${kb.length})`);
  for (const k of ka) if (k in b && !(at === 'map' && (k === 'loadMs' || k === 'timings'))) apart((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`, out, seen);
  return out;
}

describe.skipIf(!ready)('Frostroads on the page', () => {
  it('is the whole load byte for byte, and holds little of each borrowed map while it is put together', async () => {
    const whole = watched(), t0 = performance.now();
    const full = (await loadCrossroadsXmasWorld(whole.source, PATH, CROSSROADS_XMAS_REVISION!, read)).map;
    const t1 = performance.now(), page = watched();
    const map = (await loadCrossroadsXmasWorld(page.source, PATH, CROSSROADS_XMAS_REVISION!, read, 'page')).map, t2 = performance.now();
    // Each archive at its last asking: the borrowed fifteen, against the first of them. Two are asked once more after the pieces,
    // for their effects, when every borrowed map stands: that counts too.
    const grown = (at: { held: number }[]): number[] => at.slice(-15).map((x, _i, l) => (x.held - l[0]!.held) / MB);
    const a = grown(whole.at), b = grown(page.at);
    process.stdout.write(`FROSTROADS LOAD ${JSON.stringify({ archives: page.at.map((x) => x.path), wholeHeldMB: a.map(Math.round), pageHeldMB: b.map(Math.round), wholeMs: Math.round(t1 - t0), pageMs: Math.round(t2 - t1) })}\n`);
    expect(apart(full, map)).toEqual([]);
    // Nothing kept is a view into a borrowed map's file: one would keep all of the file, and send it to the page with the map.
    const kept = buffersOf(map), before = buffersOf(full);
    const intoFiles = (b: Map<ArrayBufferLike, string>, files: WeakMap<ArrayBufferLike, string>): string[] => [...b].flatMap(([x, where]) => (files.has(x) ? [`${files.get(x)}: ${where}`] : []));
    process.stdout.write(`FROSTROADS KEPT ${JSON.stringify({ wholeMB: Math.round(wholeBytes(before)), pageMB: Math.round(wholeBytes(kept)), wholeIntoFiles: intoFiles(before, whole.files).slice(0, 12), pageIntoFiles: intoFiles(kept, page.files).slice(0, 12) })}\n`);
    expect(intoFiles(kept, page.files).filter((line) => !line.startsWith(PATH))).toEqual([]);
    expect(page.at.map((x) => x.path)).toEqual(whole.at.map((x) => x.path));
    expect(Math.max(...a)).toBeGreaterThan(50);           // the whole loads do pile up: the figure means something
    expect(Math.max(...b)).toBeLessThan(Math.max(...a) * HELD_SHARE);
  }, 600_000);

  it('the page takes that way: its map is the same with the snow and the posters over it', async () => {
    const page = watched();
    const map = await loadCrossroadsXmasMap(page.source, PATH, CROSSROADS_XMAS_REVISION!, read);
    expect(apart(snowStepTriangles(map.world), map.snowFootsteps)).toEqual([]);
    const borrowed = page.at.slice(-15).map((x) => (x.held - page.at.slice(-15)[0]!.held) / MB);
    process.stdout.write(`FROSTROADS PAGE ${JSON.stringify(borrowed.map(Math.round))}\n`);
    expect(Math.max(...borrowed)).toBeLessThan(80);
    // Against the whole load, after the measuring: every borrowed piece the same, and no texture it wears left behind.
    const full = (await loadCrossroadsXmasWorld(new FsAssetSource(disc!), PATH, CROSSROADS_XMAS_REVISION!, read)).map;
    expect(Object.keys(full.textures).filter((name) => !map.textures[name])).toEqual([]);
    expect(apart(full.props, map.props)).toEqual([]);
  }, 300_000);
});
