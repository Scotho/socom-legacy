import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Matrix4 } from 'three';
import { sceneNodesOf, type EffectData } from '../src/effectData';
import { Effects } from '../src/effects';
import { declaredMath, MATRIX_SHAPED_LENGTHS, POSTED_MATH, postedPlainNumberArrays } from '../src/postedKinds';
import {
  allowedEntry, allowedLines, allowedShapedItems, boundaryRefusalItems, boundaryRefusals, checkedWalk, fileOfStem,
  mapKeySegment, matchesSegments, MATRIX_SHAPED_ALLOWED, patternOf, payloadNumberArrays, plainSegments,
  refusalLines, refusalsByPattern, stemsOf, unionLines,
} from './support/postedRefusals';

/**
 * XBOX-PERF piece 3, part (ii) (a browser adaptation, product track; no original): the boundary rule (src/postedKinds.ts).
 * The walker on synthetic structured clones; then every message this file can build without the disc -- the effects
 * message, its scene nodes built by `effectData.ts`'s own `sceneNodesOf` from scene instances as `flattenScene` gives
 * them (a Float32Array world each) -- structured-cloned as postMessage would, and held to the two refusals. The map,
 * play and other payloads need the disc: test/postedKindsDisc.devdisc.test.ts.
 */

describe('postedPlainNumberArrays', () => {
  it('finds every plain array of numbers by its path, through objects, arrays, Maps and Sets; typed arrays are leaves', () => {
    const payload = structuredClone({
      a: [1, 2.5, 3],
      b: { c: [[0.5, 1], [2, 3]], d: new Float32Array(16), e: new ArrayBuffer(8) },
      m: new Map<string, unknown>([['k', [4, 5]], ['t', new Float64Array(3)]]),
      s: new Set<unknown>([[6], 'x']),
      empty: [], mixed: [1, 'two'], strings: ['a', 'b'],
    });
    expect(postedPlainNumberArrays(payload)).toEqual([
      { path: 'a', length: 3 },
      { path: 'b.c.0', length: 2 },
      { path: 'b.c.1', length: 2 },
      { path: 'm.k', length: 2 },
      { path: 's.0', length: 1 },
    ]);
  });

  it('a payload with no plain number array yields none', () => {
    expect(postedPlainNumberArrays(structuredClone({ m: new Float32Array(16), n: ['a'], o: { p: null } }))).toEqual([]);
  });

  it('declares, for every kind of message the worker posts, its three-bound matrix and vector paths', () => {
    expect(Object.keys(POSTED_MATH).sort()).toEqual(['armory', 'effects', 'index', 'loading', 'map', 'play', 'sound', 'soundLoops']);
    expect(declaredMath('effects', 'data.sceneNodes.0.1')).toBe(true);
    expect(declaredMath('effects', 'data.sceneNodes.0.0')).toBe(false);
    expect(declaredMath('map', 'map.props.3.matrices')).toBe(true);
    expect(declaredMath('sound', 'data.sceneNodes.0.1')).toBe(false);
  });

  it('the two refusals: a plain array at a declared path, and a matrix-shaped plain array anywhere', () => {
    expect(boundaryRefusals(structuredClone({ kind: 'effects', data: { sceneNodes: [['n', Array.from({ length: 16 }, (_, i) => i + 0.5)]] } }))).toEqual([
      'effects: a plain number array (16) at the declared matrix/vector path data.sceneNodes.0.1',
    ]);
    expect(boundaryRefusals(structuredClone({ kind: 'sound', data: { x: [1, 2, 3, 4, 5, 6, 7, 8, 9] } }))).toEqual([
      'sound: a matrix-shaped plain number array (9) at data.x',
    ]);
    expect(boundaryRefusals(structuredClone({ kind: 'map', map: { worldNodes: [{ key: 'k', name: 'n', anchor: Array.from({ length: 16 }, () => 1) }], cells: [[1, 2]] } }))).toEqual([]);
  });
});

// The disc file's pure parts (test/support/postedRefusals.ts), held here without the disc. Every node key is made up.
describe("the disc file's pure helpers", () => {
  const sixteen = (): number[] => Array.from({ length: 16 }, (_, i) => i + 0.5);

  it('boundaryRefusalItems: each refusal as an item, and boundaryRefusals its unchanged text', () => {
    const message = structuredClone({ kind: 'map', map: { props: [{ matrices: sixteen(), frame: sixteen() }], meta: { other: new Map([['root/a=a/b', sixteen()]]) } } });
    expect(boundaryRefusalItems(message)).toEqual([
      { kind: 'map', rule: 'declared', length: 16, path: 'map.props.0.matrices' },
      { kind: 'map', rule: 'shaped', length: 16, path: 'map.props.0.frame' },
      { kind: 'map', rule: 'shaped', length: 16, path: 'map.meta.other.root/a=a/b' },
    ]);
    expect(boundaryRefusals(message)).toEqual([
      'map: a plain number array (16) at the declared matrix/vector path map.props.0.matrices',
      'map: a matrix-shaped plain number array (16) at map.props.0.frame',
      'map: a matrix-shaped plain number array (16) at map.meta.other.root/a=a/b',
    ]);
  });

  it('patternOf: an all-digit segment is *, a node-path Map key (dots and all) is <key>', () => {
    expect(patternOf('map.world.12.cells')).toBe('map.world.*.cells');
    expect(patternOf('map.doors.3.rest.0.points.11')).toBe('map.doors.*.rest.*.points.*');
    expect(patternOf('map.props.0.x2')).toBe('map.props.*.x2');
    expect(patternOf('data.sceneNodes.0.1')).toBe('data.sceneNodes.*.*');
    expect(patternOf('map.meta.worlds.root/a=a/b')).toBe('map.meta.worlds.<key>');
    expect(patternOf('map.meta.worlds.root/a.b=a.b/c')).toBe('map.meta.worlds.<key>');
    expect(patternOf('map.meta.worlds.root/a.7=a/c')).toBe('map.meta.worlds.<key>');
    expect(patternOf('map.meta.fireNodes.root/a.b=a.b/c')).toBe('map.meta.fireNodes.<key>');
    expect(patternOf('map.meta.motion.frames.root/a=a/b.own')).toBe('map.meta.motion.frames.<key>.own');
    expect(patternOf('map.meta.motion.frames.root/a.b=a.b/c.world')).toBe('map.meta.motion.frames.<key>.world');
    expect(patternOf('map.meta.motion.frames.root/a.b=a.b/c')).toBe('map.meta.motion.frames.<key>');
    expect(patternOf('map.meta.motion.frames.own')).toBe('map.meta.motion.frames.<key>');
    expect(patternOf('map.meta.worldsX.3')).toBe('map.meta.worldsX.*');
    expect(patternOf('map.meta.other.root/a=a/b')).toBe('map.meta.other.root/a=a/b');
  });

  it('refusalsByPattern: the texts with their paths as patterns, counted and sorted', () => {
    expect(refusalsByPattern([
      'map: a matrix-shaped plain number array (16) at map.meta.worlds.root/a=a/b',
      'map: a matrix-shaped plain number array (9) at map.world.0.cells',
      'map: a matrix-shaped plain number array (16) at map.meta.worlds.root/a.b=a.b/c',
      'map: a plain number array (16) at the declared matrix/vector path map.props.4.matrices',
      'map: a matrix-shaped plain number array (9) at map.world.31.cells',
      'map: a matrix-shaped plain number array (12) at map.world.2.cells',
      'map: a matrix-shaped plain number array (16) at map.meta.worlds.root/c=c',
    ])).toEqual([
      { text: 'map: a matrix-shaped plain number array (12) at map.world.*.cells', count: 1 },
      { text: 'map: a matrix-shaped plain number array (16) at map.meta.worlds.<key>', count: 3 },
      { text: 'map: a matrix-shaped plain number array (9) at map.world.*.cells', count: 2 },
      { text: 'map: a plain number array (16) at the declared matrix/vector path map.props.*.matrices', count: 1 },
    ]);
    expect(refusalsByPattern([])).toEqual([]);
  });

  it('refusalLines and unionLines: the lines the disc file prints', () => {
    const a = boundaryRefusalItems(structuredClone({ kind: 'map', map: { props: [{ matrices: sixteen(), frame: sixteen() }, { frame: sixteen() }] } }));
    const b = boundaryRefusalItems(structuredClone({ kind: 'map', map: { props: [{ frame: sixteen() }] } }));
    expect(refusalLines('MP1', a)).toEqual([
      'postedKindsDisc MP1: 2 x map: a matrix-shaped plain number array (16) at map.props.*.frame',
      'postedKindsDisc MP1: 1 x map: a plain number array (16) at the declared matrix/vector path map.props.*.matrices',
      'postedKindsDisc MP1: TOTAL 3 refusals in 2 patterns (declared 1, shaped 2)',
    ]);
    expect(refusalLines('PLAY', [])).toEqual(['postedKindsDisc PLAY: TOTAL 0 refusals in 0 patterns (declared 0, shaped 0)']);
    expect(unionLines(new Map([['MP1', a], ['MP2', []], ['MP10', b]]))).toEqual([
      'postedKindsDisc ALL: 3 x map: a matrix-shaped plain number array (16) at map.props.*.frame in 2 maps: MP1,MP10',
      'postedKindsDisc ALL: 1 x map: a plain number array (16) at the declared matrix/vector path map.props.*.matrices in 1 maps: MP1',
    ]);
    const many = new Map(Array.from({ length: 45 }, (_, i) => [`MP${i + 1}`, b] as const));
    const line = unionLines(many)[0]!;
    expect(line.startsWith('postedKindsDisc ALL: 45 x map: a matrix-shaped plain number array (16) at map.props.*.frame in 45 maps: MP1,MP2,')).toBe(true);
    expect(line.split(' maps: ')[1]!.split(',')).toHaveLength(40);
    expect(unionLines(new Map())).toEqual([]);
  });

  it('stemsOf: MP1 by default, ALL the map archives in natural order, or the list named; an absent stem throws', () => {
    const run = ['MP10.ZDB', 'mp2.zdb', 'MP1.ZDB', 'M11.ZDB', 'M2.ZDB', 'READERC.ZAR', 'MP1.ZED', 'MPX.ZDB', 'XMP3.ZDB', 'SOUND.ZDB'];
    expect(stemsOf(undefined, run)).toEqual(['MP1']);
    expect(stemsOf('', run)).toEqual(['MP1']);
    expect(stemsOf('  ', run)).toEqual(['MP1']);
    expect(stemsOf('ALL', run)).toEqual(['M2', 'M11', 'MP1', 'MP2', 'MP10']);
    expect(stemsOf(' all ', run)).toEqual(['M2', 'M11', 'MP1', 'MP2', 'MP10']);
    expect(stemsOf('ALL', [])).toEqual([]);
    expect(stemsOf(' mp10 , M2,mp2,MP10,', run)).toEqual(['MP10', 'M2', 'MP2']);
    expect(() => stemsOf('MP1,MP7,M99', run)).toThrow('S2U_POSTED_STEMS: no RUN/<stem>.ZDB on the disc for MP7, M99');
    expect(() => stemsOf(undefined, [])).toThrow('MP1');
    expect(() => stemsOf('MP1', [])).toThrow('MP1');
    expect(fileOfStem('MP2', run)).toBe('mp2.zdb');
    expect(fileOfStem('MP7', run)).toBeUndefined();
  });
});

// The box's list (2026-12-13): the disc file's first run with the disc, on MP1, refused 815 plain number arrays of the map
// message, every one by the length rule. Here by pattern, length and count, as data; the message below is synthetic (the
// paths and lengths are the box's, every node key and number made up).
const MP1_SHAPED: readonly { pattern: string; length: number; count: number }[] = [
  { pattern: 'map.world.*.cells', length: 9, count: 96 },
  { pattern: 'map.world.*.cells', length: 12, count: 15 },
  { pattern: 'map.world.*.cells', length: 16, count: 4 },
  { pattern: 'map.props.*.cells.*', length: 12, count: 4 },
  { pattern: 'map.props.*.cells.*', length: 9, count: 1 },
  { pattern: 'map.props.*.walk', length: 16, count: 2 },
  { pattern: 'map.doors.*.rest.*.points.*', length: 12, count: 36 },
  { pattern: 'map.doors.*.parent', length: 16, count: 6 },
  { pattern: 'map.doors.*.local', length: 16, count: 6 },
  { pattern: 'map.meta.worlds.<key>', length: 16, count: 637 },
  { pattern: 'map.meta.fireNodes.<key>', length: 16, count: 4 },
  { pattern: 'map.meta.motion.frames.<key>.own', length: 16, count: 2 },
  { pattern: 'map.meta.motion.frames.<key>.world', length: 16, count: 2 },
];

// The every-map list (2026-12-13): the disc file run over every map archive of the disc (S2U_POSTED_STEMS=ALL; 34 of 34
// maps loaded) refused 29,833 plain number arrays of the map message, every one by the length rule, none at a declared
// path, the play message none. Its union, whole, as data: the pattern, the array's length, its count over all maps, the
// maps that hold it, and the class its consumer gives it (test/support/postedRefusals.ts). The message built from it is
// synthetic: one array a row, every node key and number made up.
const EVERY_MAP_SHAPED: readonly { pattern: string; length: number; count: number; maps: number; class: 'a' | 'b' | 'c' }[] = [
  { pattern: 'map.cranes.*.rest.*.points.*', length: 12, count: 16, maps: 1, class: 'a' },
  { pattern: 'map.cranes.*.rest.*.points.*', length: 9, count: 8, maps: 1, class: 'a' },
  { pattern: 'map.doors.*.rest.*.points.*', length: 12, count: 2293, maps: 17, class: 'a' },
  { pattern: 'map.doors.*.rest.*.points.*', length: 9, count: 40, maps: 2, class: 'a' },
  { pattern: 'map.gates.*.rest.*.points.*', length: 12, count: 66, maps: 2, class: 'a' },
  { pattern: 'map.lines.*.cells', length: 12, count: 2, maps: 2, class: 'a' },
  { pattern: 'map.lines.*.cells', length: 16, count: 2, maps: 2, class: 'a' },
  { pattern: 'map.lines.*.cells', length: 9, count: 4, maps: 3, class: 'a' },
  { pattern: 'map.meta.scene.programs.*.parents', length: 12, count: 2, maps: 2, class: 'a' },
  { pattern: 'map.meta.scene.programs.*.parents', length: 9, count: 1, maps: 1, class: 'a' },
  { pattern: 'map.meta.scene.programs.*.search', length: 12, count: 16, maps: 6, class: 'a' },
  { pattern: 'map.meta.scene.programs.*.search', length: 16, count: 6, maps: 2, class: 'a' },
  { pattern: 'map.meta.scene.programs.*.search', length: 9, count: 19, maps: 11, class: 'a' },
  { pattern: 'map.props.*.cells.*', length: 12, count: 21, maps: 7, class: 'a' },
  { pattern: 'map.props.*.cells.*', length: 16, count: 15, maps: 4, class: 'a' },
  { pattern: 'map.props.*.cells.*', length: 9, count: 24, maps: 8, class: 'a' },
  { pattern: 'map.props.*.walk', length: 12, count: 26, maps: 12, class: 'a' },
  { pattern: 'map.props.*.walk', length: 16, count: 10, maps: 7, class: 'a' },
  { pattern: 'map.props.*.walk', length: 9, count: 26, maps: 11, class: 'a' },
  { pattern: 'map.world.*.cells', length: 12, count: 1257, maps: 32, class: 'a' },
  { pattern: 'map.world.*.cells', length: 16, count: 548, maps: 25, class: 'a' },
  { pattern: 'map.world.*.cells', length: 9, count: 2562, maps: 31, class: 'a' },
  { pattern: 'map.doors.*.local', length: 16, count: 197, maps: 17, class: 'c' },
  { pattern: 'map.doors.*.parent', length: 16, count: 197, maps: 17, class: 'c' },
  { pattern: 'map.gates.*.levers.*.handles.*.local', length: 16, count: 7, maps: 2, class: 'b' },
  { pattern: 'map.gates.*.levers.*.handles.*.parent', length: 16, count: 7, maps: 2, class: 'b' },
  { pattern: 'map.gates.*.local', length: 16, count: 4, maps: 2, class: 'b' },
  { pattern: 'map.gates.*.parent', length: 16, count: 4, maps: 2, class: 'c' },
  { pattern: 'map.meta.fireNodes.<key>', length: 16, count: 44, maps: 13, class: 'b' },
  { pattern: 'map.meta.motion.frames.<key>.own', length: 16, count: 192, maps: 31, class: 'b' },
  { pattern: 'map.meta.motion.frames.<key>.world', length: 16, count: 192, maps: 31, class: 'b' },
  { pattern: 'map.meta.worlds.<key>', length: 16, count: 21965, maps: 34, class: 'b' },
  { pattern: 'map.turrets.*.firepointMatrix', length: 16, count: 60, maps: 22, class: 'c' },
];

/**
 * A message holding `count` plain number arrays of `length` at each row's pattern: the first `*` of a pattern is the
 * array's own index (counted on over the rows of one pattern), a later `*` is 0, and `<key>` is a made-up node key in a
 * Map -- the first of each pattern holding a dot.
 */
function messageOf(kind: string, rows: readonly { pattern: string; length: number; count: number }[]): { kind: string } {
  const root: Record<string, unknown> = { kind };
  const next = new Map<string, number>();
  type Seg = string | number | { key: string };
  const fresh = (after: Seg | undefined): unknown => (typeof after === 'number' ? [] : typeof after === 'object' ? new Map() : {});
  for (const row of rows) {
    for (let c = 0; c < row.count; c++) {
      const n = next.get(row.pattern) ?? 0;
      next.set(row.pattern, n + 1);
      let stars = 0;
      const segs: Seg[] = row.pattern.split('.').map((seg) => (seg === '*' ? (stars++ === 0 ? n : 0)
        : seg === '<key>' ? { key: n === 0 ? 'root/a.b=a.b/c' : `root/n${n}=n${n}/c` } : seg));
      let at: unknown = root;
      segs.forEach((seg, i) => {
        const last = i === segs.length - 1;
        const value = last ? Array.from({ length: row.length }, (_, k) => n + k + 0.5) : undefined;
        if (typeof seg === 'object') {
          const map = at as Map<string, unknown>;
          if (last) map.set(seg.key, value); else if (!map.has(seg.key)) map.set(seg.key, fresh(segs[i + 1]));
          at = map.get(seg.key);
        } else {
          const holder = at as Record<string | number, unknown>;
          if (last) holder[seg] = value; else if (holder[seg] === undefined) holder[seg] = fresh(segs[i + 1]);
          at = holder[seg];
        }
      });
    }
  }
  return structuredClone(root) as { kind: string };
}

const sixteenAt = (path: string): { kind: string } => messageOf(path.split('.')[0] === 'data' ? 'effects' : 'map', [{ pattern: path.replace(/\.\d+(?=\.|$)/, '.*'), length: 16, count: 1 }]);

describe('the allow list of matrix-shaped plain arrays, by class', () => {
  it("the map message's matrix-shaped plain arrays of MP1 (the box's list, by pattern) are all allowed, each by its class", () => {
    const message = messageOf('map', MP1_SHAPED);
    const found = postedPlainNumberArrays(message);
    const counted = new Map<string, number>();
    for (const { path, length } of found) counted.set(`${patternOf(path)} (${length})`, (counted.get(`${patternOf(path)} (${length})`) ?? 0) + 1);
    expect(counted).toEqual(new Map(MP1_SHAPED.map((r) => [`${r.pattern} (${r.length})`, r.count])));
    expect(found.filter((a) => MATRIX_SHAPED_LENGTHS.includes(a.length))).toHaveLength(815);
    expect(found.map((a) => a.path)).toContain('map.meta.worlds.root/a.b=a.b/c');
    expect(found.map((a) => a.path)).toContain('map.meta.fireNodes.root/a.b=a.b/c');
    expect(found.map((a) => a.path)).toContain('map.meta.motion.frames.root/a.b=a.b/c.own');
    expect(found.map((a) => a.path)).toContain('map.meta.motion.frames.root/a.b=a.b/c.world');
    expect(boundaryRefusals(message)).toEqual([]);
  });

  it('the paths MP1 lacks (no crane, gate or turret; seen on the disc in the every-map run) are allowed too', () => {
    const message = messageOf('map', [
      { pattern: 'map.cranes.*.rest.*.points.*', length: 12, count: 1 },
      { pattern: 'map.gates.*.parent', length: 16, count: 1 },
      { pattern: 'map.gates.*.local', length: 16, count: 1 },
      { pattern: 'map.turrets.*.firepointMatrix', length: 16, count: 1 },
    ]);
    expect(postedPlainNumberArrays(message).map((a) => `${a.path} (${a.length})`)).toEqual([
      'map.cranes.0.rest.0.points.0 (12)', 'map.gates.0.parent (16)', 'map.gates.0.local (16)', 'map.turrets.0.firepointMatrix (16)',
    ]);
    expect(boundaryRefusals(message)).toEqual([]);
  });

  it('the every-map list (a disc run of 2026-12-13, 34 maps) is allowed whole, each pattern in its class', () => {
    expect(EVERY_MAP_SHAPED.reduce((n, r) => n + r.count, 0)).toBe(29833);
    expect(new Set(EVERY_MAP_SHAPED.map((r) => `${r.pattern} (${r.length})`)).size).toBe(EVERY_MAP_SHAPED.length);
    const message = messageOf('map', EVERY_MAP_SHAPED.map((r) => ({ pattern: r.pattern, length: r.length, count: 1 })));
    const found = postedPlainNumberArrays(message);
    expect(found.map((a) => `${patternOf(a.path)} (${a.length})`).sort()).toEqual(EVERY_MAP_SHAPED.map((r) => `${r.pattern} (${r.length})`).sort());
    for (const tail of ['worlds.root/a.b=a.b/c', 'fireNodes.root/a.b=a.b/c', 'motion.frames.root/a.b=a.b/c.own', 'motion.frames.root/a.b=a.b/c.world']) {
      expect(found.map((a) => a.path)).toContain(`map.meta.${tail}`);
    }
    expect(boundaryRefusals(message)).toEqual([]);
    const allowed = allowedShapedItems(message);
    expect(allowed).toHaveLength(EVERY_MAP_SHAPED.length);
    for (const row of EVERY_MAP_SHAPED) {
      const item = allowed.find((a) => patternOf(a.path) === row.pattern && a.length === row.length);
      expect(item, `${row.pattern} (${row.length})`).toBeDefined();
      expect(item!.entry.class, `${row.pattern} (${row.length})`).toBe(row.class);
    }
  });

  it('every entry has a class, a reason and a consumer, and no two entries share a kind and pattern', () => {
    for (const e of MATRIX_SHAPED_ALLOWED) {
      expect(['a', 'b', 'c'], e.path).toContain(e.class);
      expect(e.reason.trim().length, e.path).toBeGreaterThan(20);
      expect(e.consumer.trim().length, e.path).toBeGreaterThan(10);
      expect(e.consumer, e.path).toMatch(/\.ts/);
    }
    expect(new Set(MATRIX_SHAPED_ALLOWED.map((e) => `${e.kind} ${e.path}`)).size).toBe(MATRIX_SHAPED_ALLOWED.length);
  });

  it('the class c entries (a plain matrix handed to three as posted, in the Forge only) are exactly these four', () => {
    expect(MATRIX_SHAPED_ALLOWED.filter((e) => e.class === 'c').map((e) => `${e.kind} ${e.path}`).sort()).toEqual([
      'map map.doors.*.local', 'map map.doors.*.parent', 'map map.gates.*.parent', 'map map.turrets.*.firepointMatrix',
    ]);
    expect(allowedEntry('map', plainSegments('map.worldNodes.3.anchor'))?.class).toBe('b');
    expect(allowedEntry('map', plainSegments('map.gates.0.local'))?.class).toBe('b');
    expect(allowedEntry('map', plainSegments('map.world.7.cells'))?.class).toBe('a');
  });

  it('matchesSegments: ** is exactly one Map key (dots and all), nothing below it; * is exactly one segment', () => {
    const under = (prefix: string, key: string, ...below: string[]) =>
      [...plainSegments(prefix), mapKeySegment(key), ...below.flatMap((b) => plainSegments(b))];
    expect(matchesSegments('map.meta.worlds.**', under('map.meta.worlds', 'root/a=a/b'))).toBe(true);
    expect(matchesSegments('map.meta.worlds.**', under('map.meta.worlds', 'root/a.b=a.b/c'))).toBe(true);
    expect(matchesSegments('map.meta.worlds.**', plainSegments('map.meta.worlds'))).toBe(false);
    expect(matchesSegments('map.meta.worlds.**', under('map.meta.worlds', 'root/a', 'x'))).toBe(false);
    expect(matchesSegments('map.meta.worlds.**', plainSegments('map.meta.worlds.k'))).toBe(false);
    const frames = 'map.meta.motion.frames';
    expect(matchesSegments(`${frames}.**.own`, under(frames, 'root/a.b=a.b/c', 'own'))).toBe(true);
    expect(matchesSegments(`${frames}.**.own`, under(frames, 'a.own', 'own'))).toBe(true);
    expect(matchesSegments(`${frames}.**.own`, under(frames, 'a.own'))).toBe(false);
    expect(matchesSegments(`${frames}.**.own`, under(frames, 'root/a', 'own', 'own'))).toBe(false);
    expect(matchesSegments(`${frames}.**.own`, plainSegments(`${frames}.own`))).toBe(false);
    expect(matchesSegments(`${frames}.**.own`, under(frames, 'root/a=a/b', 'other'))).toBe(false);
    expect(matchesSegments('map.world.*.cells', plainSegments('map.world.3.cells'))).toBe(true);
    expect(matchesSegments('map.world.*.cells', plainSegments('map.world.3.4.cells'))).toBe(false);
    expect(matchesSegments('map.world.*.cells', plainSegments('map.world.cells'))).toBe(false);
    expect(matchesSegments('map.world.*.cells', under('map.world', 'k', 'cells'))).toBe(true);
  });

  it('the twin walk gives the segments (a Map key one segment) and src\'s paths and lengths, in its order', () => {
    const payload = structuredClone({
      a: [1, 2.5, 3], b: { c: [[0.5, 1], [2, 3]], d: new Float32Array(16) },
      m: new Map<string, unknown>([['k.l', [4, 5]], ['t', { 'u.v': [7] }]]), s: new Set<unknown>([[6], 'x']),
    });
    const twin = payloadNumberArrays(payload);
    expect(twin.map(({ path, length }) => ({ path, length }))).toEqual(postedPlainNumberArrays(payload));
    expect(twin.map((t) => t.segments.map((g) => (g.mapKey ? `<${g.text}>` : `[${g.text}]`)).join(''))).toEqual([
      '[a]', '[b][c][0]', '[b][c][1]', '[m]<k.l>', '[m]<t>[u.v]', '[s][0]',
    ]);
    expect(checkedWalk(payload)).toEqual(twin);
    const shared = [1, 2, 3];
    expect(checkedWalk({ x: shared, y: shared }).map((t) => t.path)).toEqual(['x']);
  });

  it('an allowed pattern does not leak to a neighbour', () => {
    for (const path of ['map.meta.worldsX.k', 'map.world.0.matrix', 'map.meta.worlds', 'map.meta.motion.frames.root/a=a/b.other', 'map.meta.motion.frames.root/a=a/b',
      'map.doors.0.rest.0.points', 'map.gates.0.levers.0.local', 'map.turrets.0.other', 'map.props.0.walk.0']) {
      expect(allowedEntry('map', plainSegments(path)), path).toBeUndefined();
    }
    const keyed = [...plainSegments('map.meta.worlds'), mapKeySegment('k')];
    expect(allowedEntry('map', keyed)?.path).toBe('map.meta.worlds.**');
    expect(allowedEntry('effects', keyed)).toBeUndefined();
    expect(boundaryRefusals(structuredClone({ kind: 'map', map: { meta: { worldsX: new Map([['k', Array.from({ length: 16 }, () => 1)]]) } } }))).toEqual([
      'map: a matrix-shaped plain number array (16) at map.meta.worldsX.k',
    ]);
  });

  // F3: a matrix-shaped plain array BELOW an entry of a keyed allow place. The cases named "is refused" are built as
  // real payloads (a Map under map.meta) and structured-cloned; the two named "a control" passed before the matcher
  // was changed (commit 93bd6c93's run) and are kept beside them.
  const s16 = (): number[] => Array.from({ length: 16 }, (_, i) => i + 0.5);
  const metaOf = (meta: Record<string, unknown>): { kind: string } => structuredClone({ kind: 'map', map: { meta } });
  const shapedAt = (path: string): string => `map: a matrix-shaped plain number array (16) at ${path}`;

  it('a 16 nested one level under a map.meta.worlds entry is refused', () => {
    const message = metaOf({ worlds: new Map([['root/a', { x: s16() }]]) });
    expect(boundaryRefusalItems(message)).toEqual([
      { kind: 'map', rule: 'shaped', length: 16, path: 'map.meta.worlds.root/a.x' },
    ]);
    expect(boundaryRefusals(message)).toEqual([shapedAt('map.meta.worlds.root/a.x')]);
  });

  it('a 16 nested one level under a map.meta.fireNodes entry is refused', () => {
    const message = metaOf({ fireNodes: new Map([['root/a', { x: s16() }]]) });
    expect(boundaryRefusals(message)).toEqual([shapedAt('map.meta.fireNodes.root/a.x')]);
  });

  it('under map.meta.motion.frames: a 16 nested below an entry\'s own or world is refused', () => {
    const named = metaOf({ motion: { frames: new Map([['root/a', { own: { x: s16() } }]]) } });
    expect(boundaryRefusals(named)).toEqual([shapedAt('map.meta.motion.frames.root/a.own.x')]);
    const ownOwn = metaOf({ motion: { frames: new Map([['root/a', { own: { own: s16() } }]]) } });
    expect(boundaryRefusals(ownOwn)).toEqual([shapedAt('map.meta.motion.frames.root/a.own.own')]);
    const worldOwn = metaOf({ motion: { frames: new Map([['root/a', { world: { own: s16() } }]]) } });
    expect(boundaryRefusals(worldOwn)).toEqual([shapedAt('map.meta.motion.frames.root/a.world.own')]);
  });

  it('under map.meta.motion.frames: an entry keyed a.own, holding { other: 16 } or the 16 itself, is refused', () => {
    const other = metaOf({ motion: { frames: new Map([['a.own', { other: s16() }]]) } });
    expect(boundaryRefusals(other)).toEqual([shapedAt('map.meta.motion.frames.a.own.other')]);
    const itself = metaOf({ motion: { frames: new Map<string, unknown>([['a.own', s16()]]) } });
    expect(boundaryRefusals(itself)).toEqual([shapedAt('map.meta.motion.frames.a.own')]);
  });

  it('a control: a worlds or fireNodes entry whose KEY holds dots, the 16 its own value, is allowed', () => {
    const message = metaOf({
      worlds: new Map([['root/a.b=a.b/c', s16()]]), fireNodes: new Map([['root/a.b=a.b/c', s16()]]),
    });
    expect(postedPlainNumberArrays(message).map((a) => a.path)).toEqual([
      'map.meta.worlds.root/a.b=a.b/c', 'map.meta.fireNodes.root/a.b=a.b/c',
    ]);
    expect(boundaryRefusals(message)).toEqual([]);
    const entries = allowedShapedItems(message).map((a) => a.entry.path);
    expect(entries).toEqual(['map.meta.worlds.**', 'map.meta.fireNodes.**']);
  });

  it('a control: a frames entry with a dotted key (one ending .own too), its own and world arrays, allowed', () => {
    const message = metaOf({
      motion: { frames: new Map([
        ['root/a.b=a.b/c', { own: s16(), world: s16() }], ['a.own', { own: s16(), world: s16() }],
      ]) },
    });
    expect(boundaryRefusals(message)).toEqual([]);
    expect(allowedShapedItems(message).map((a) => `${a.path} ${a.entry.path}`)).toEqual([
      'map.meta.motion.frames.root/a.b=a.b/c.own map.meta.motion.frames.**.own',
      'map.meta.motion.frames.root/a.b=a.b/c.world map.meta.motion.frames.**.world',
      'map.meta.motion.frames.a.own.own map.meta.motion.frames.**.own',
      'map.meta.motion.frames.a.own.world map.meta.motion.frames.**.world',
    ]);
  });

  // F1's test: THE BODIES' MATRICES. The map message carries LoadedBody values (src/loadMap.ts:338, :340, :350; the
  // types' at :348), whose parts' bindLocal and bindWorld and whose fittings' offset are Float32Arrays by their types
  // (src/body.ts:63, :76), and the match page hands them to three's fromArray as posted (src/bodyView.ts:147, :151,
  // :364). These paths are NOT entries of POSTED_MATH (src/postedKinds.ts): the declared rule does not cover them.
  // What holds them is the second rule: a plain array of 16 there matches no allow entry and is refused as shaped.
  // A KNOWN LIMIT, held by the last case below: a plain array of another length there (3 here) is NOT refused.
  // The body places below are the ones remotePlayers.ts:1561-1566 and :1614-1617 pick a LoadedBody from
  // (map.characters.bodies by key, map.types by side and index) beside map.body and map.terrorist. Whether the
  // loaders post each of them on a real map is the disc file's to show (test/postedKindsDisc.devdisc.test.ts); the
  // message here is synthetic.
  const BODY_PLACES = [
    'map.body', 'map.terrorist', 'map.types.seal.0', 'map.types.terrorist.0', 'map.types.escortees.0',
    'map.characters.bodies.somekey',
  ];
  const BODY_FIELDS = ['parts.0.bindLocal', 'parts.0.bindWorld', 'fittings.0.offset'];
  const bodyOf = (m: () => unknown): unknown => ({ parts: [{ name: 'p', parent: -1, bindLocal: m(), bindWorld: m() }],
    fittings: [{ name: 'f', model: 'm', part: 0, offset: m(), meshes: [] }] });
  const bodiesMessage = (m: () => unknown): { kind: string } => structuredClone({
    kind: 'map',
    map: {
      body: bodyOf(m), terrorist: bodyOf(m),
      types: { seal: [bodyOf(m)], terrorist: [bodyOf(m)], escortees: [bodyOf(m)] },
      characters: { bodies: { somekey: bodyOf(m) } },
    },
  });

  it('the bodies\' matrices as Float32Array(16): no refusal, and no plain number array found there', () => {
    const message = bodiesMessage(() => new Float32Array(16));
    expect(postedPlainNumberArrays(message)).toEqual([]);
    expect(boundaryRefusalItems(message)).toEqual([]);
  });

  it('the bodies\' matrices as plain arrays of 16: each refused, rule shaped, at its path', () => {
    const message = bodiesMessage(() => s16());
    const paths = BODY_PLACES.flatMap((place) => BODY_FIELDS.map((field) => `${place}.${field}`));
    expect(paths).toHaveLength(18);
    for (const path of paths) expect(declaredMath('map', path), path).toBe(false);
    expect(boundaryRefusalItems(message)).toEqual(
      paths.map((path) => ({ kind: 'map', rule: 'shaped', length: 16, path })),
    );
    expect(allowedShapedItems(message)).toEqual([]);
  });

  it('a known limit: a plain array of 3 at a body matrix path is NOT refused (those paths are not declared)', () => {
    const message = bodiesMessage(() => [1, 2, 3]);
    expect(postedPlainNumberArrays(message)).toHaveLength(18);
    expect(postedPlainNumberArrays(message).map((a) => a.path)).toContain('map.body.parts.0.bindLocal');
    expect(boundaryRefusalItems(message)).toEqual([]);
  });

  it('allowedShapedItems and allowedLines: what the allow list let through, by class, length and pattern', () => {
    const message = messageOf('map', [
      ...MP1_SHAPED,
      { pattern: 'map.gates.*.parent', length: 16, count: 1 },
      { pattern: 'map.gates.*.other', length: 16, count: 1 },
      { pattern: 'map.props.*.matrices', length: 16, count: 1 },
      { pattern: 'map.world.*.order', length: 5, count: 1 },
    ]);
    const allowed = allowedShapedItems(message);
    expect(allowed).toHaveLength(816);
    expect(allowed.find((a) => a.path === 'map.meta.worlds.root/a.b=a.b/c')).toMatchObject({ kind: 'map', length: 16, entry: { class: 'b', path: 'map.meta.worlds.**' } });
    expect(boundaryRefusals(message)).toEqual([
      'map: a plain number array (16) at the declared matrix/vector path map.props.0.matrices',
      'map: a matrix-shaped plain number array (16) at map.gates.0.other',
    ]);
    expect(allowedLines('MP1', allowed)).toEqual([
      'postedKindsDisc MP1: ALLOWED 36 x class a (12) map.doors.*.rest.*.points.*',
      'postedKindsDisc MP1: ALLOWED 1 x class a (9) map.props.*.cells.*',
      'postedKindsDisc MP1: ALLOWED 4 x class a (12) map.props.*.cells.*',
      'postedKindsDisc MP1: ALLOWED 2 x class a (16) map.props.*.walk',
      'postedKindsDisc MP1: ALLOWED 96 x class a (9) map.world.*.cells',
      'postedKindsDisc MP1: ALLOWED 15 x class a (12) map.world.*.cells',
      'postedKindsDisc MP1: ALLOWED 4 x class a (16) map.world.*.cells',
      'postedKindsDisc MP1: ALLOWED 4 x class b (16) map.meta.fireNodes.**',
      'postedKindsDisc MP1: ALLOWED 2 x class b (16) map.meta.motion.frames.**.own',
      'postedKindsDisc MP1: ALLOWED 2 x class b (16) map.meta.motion.frames.**.world',
      'postedKindsDisc MP1: ALLOWED 637 x class b (16) map.meta.worlds.**',
      'postedKindsDisc MP1: ALLOWED 6 x class c (16) map.doors.*.local',
      'postedKindsDisc MP1: ALLOWED 6 x class c (16) map.doors.*.parent',
      'postedKindsDisc MP1: ALLOWED 1 x class c (16) map.gates.*.parent',
    ]);
    expect(allowedLines('PLAY', [])).toEqual([]);
  });

  it('the controls stay refused: an unlisted path by the length rule, a declared path by the first rule', () => {
    for (const path of ['map.doors.0.other', 'map.meta.other.x', 'map.world.0.matrix']) {
      expect(boundaryRefusals(sixteenAt(path))).toEqual([`map: a matrix-shaped plain number array (16) at ${path}`]);
    }
    for (const path of ['map.props.0.matrices', 'map.instanceRoots.0.matrix']) {
      expect(boundaryRefusals(sixteenAt(path))).toEqual([`map: a plain number array (16) at the declared matrix/vector path ${path}`]);
    }
    for (const path of ['map.gates.0.levers.0.handles.0.other', 'map.gates.0.levers.0.other', 'map.lines.0.other', 'map.meta.scene.programs.0.other', 'map.meta.scene.other']) {
      const message = messageOf('map', [{ pattern: path.replace(/\.\d+(?=\.|$)/g, '.*'), length: 16, count: 1 }]);
      expect(boundaryRefusals(message)).toEqual([`map: a matrix-shaped plain number array (16) at ${path}`]);
    }
    expect(boundaryRefusals(sixteenAt('map.lines.0.turn.matrix'))).toEqual(['map: a plain number array (16) at the declared matrix/vector path map.lines.0.turn.matrix']);
    expect(boundaryRefusals(structuredClone({ kind: 'effects', data: { sceneNodes: [['n', Array.from({ length: 16 }, (_, i) => i + 0.5)]] } }))).toEqual([
      'effects: a plain number array (16) at the declared matrix/vector path data.sceneNodes.0.1',
    ]);
  });
});

// A scene instance as flattenScene gives it: its node and its world matrix, its own sixteen float32s.
const WORLD = [1.5, 0.25, -0.125, 0, -0.75, 2.5, 0.375, 0, 0.0625, -0.5, 3.5, 0, 120.25, -14.75, 987.125, 1];
const instances = [
  { node: { name: 'other' }, world: new Float32Array(16) },
  { node: { name: 'r_tower_flames' }, world: Float32Array.from(WORLD.map((v) => v + 1 / 3)) },
  { node: { name: 'r_tower_flames' }, world: new Float32Array(16) },
];
const effectData = (): EffectData => ({
  archive: 'T', models: [], textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
  ambient: [], sceneNodes: sceneNodesOf(instances, new Set(['r_tower_flames'])), hitAnims: [], missing: [], programs: [],
});

describe('the effects message keeps the boundary rule (built without the disc)', () => {
  it('sceneNodesOf keeps the first instance of each wanted node, its sixteen float32 values', () => {
    const nodes = sceneNodesOf(instances, new Set(['r_tower_flames']));
    expect(nodes.map(([n]) => n)).toEqual(['r_tower_flames']);
    expect(Array.from(nodes[0]![1])).toEqual(Array.from(instances[1]!.world));
  });

  // A SOURCE PIN (effectsFromDisc itself needs the disc): its text holds the scene nodes by assignment. A spread of
  // sceneNodesOf's result into a call (`push(...sceneNodesOf(`) makes the whole result one call's arguments, which an
  // engine's argument limit can refuse; an assignment has no such limit.
  it('effectsFromDisc holds sceneNodesOf\'s result with no spread into a call (a source pin)', () => {
    const text = readFileSync(fileURLToPath(new URL('../src/effectData.ts', import.meta.url)), 'utf8');
    const from = text.indexOf('export async function effectsFromDisc(');
    const to = text.indexOf('export function sceneNodesOf(');
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const body = text.slice(from, to);
    expect(body).toContain('sceneNodesOf(');
    expect(body).not.toMatch(/push\(\s*\.\.\.\s*sceneNodesOf/);
    expect(body).not.toMatch(/\.\.\.\s*sceneNodesOf\s*\(/);
    expect(body).toMatch(/sceneNodes = sceneNodesOf\(/);
  });

  it('the posted effects message holds no plain number array at a declared path and none of a matrix shape', () => {
    const posted = structuredClone({ kind: 'effects', id: 1, data: effectData() });
    expect(boundaryRefusals(posted)).toEqual([]);
  });

  it("the page's matrix holds the same doubles the plain array held (the float32 values, widened exactly)", () => {
    const fx = new Effects(() => 0.5, () => {});
    fx.setData(structuredClone({ kind: 'effects', id: 1, data: effectData() }).data);
    const m = (fx as unknown as { sceneNodes: Map<string, Matrix4> }).sceneNodes.get('r_tower_flames')!;
    expect(Array.from(m.elements)).toEqual(Array.from(instances[1]!.world));
    expect(Array.from(m.elements).every((v, i) => Object.is(v, Array.from(instances[1]!.world)[i]))).toBe(true);
  });
});
