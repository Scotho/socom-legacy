/**
 * XBOX-PERF piece 3, part (ii) (a test instrument, product track; no original): the boundary rule's two refusals over a
 * posted message, shared by test/postedKinds.test.ts and test/postedKindsDisc.devdisc.test.ts (src/postedKinds.ts).
 *   1. No plain array of numbers stands at a declared path (`POSTED_MATH`: a matrix or a vector handed to three).
 *   2. No plain number array of a matrix's shape (16, 12 or 9 numbers) stands ANYWHERE in the message, but at a path on
 *      `MATRIX_SHAPED_ALLOWED`, each with its reason.
 * A limit (2026-12-13): the walk it drives (src/postedKinds.ts) visits each object once, so an array shared by two
 * paths and first met at an allowed path is not inspected again at a forbidden one; a shared-reference fixture and
 * ancestor tracking are later work.
 *
 * THE ALLOW LIST'S THREE CLASSES (each `MATRIX_SHAPED_ALLOWED` entry names its class, its reason and its consumer):
 *   a  NOT A MATRIX: a list that happens to hold 9, 12 or 16 numbers (grid cells, a walk order, a polygon's points).
 *   b  A REAL MATRIX THAT REACHES NO three READER AS POSTED ON THE PAGE THAT READS IT, as far as its entry says: read
 *      by the match page's own maths (element by element, or through the page's own mul4/apply4/NodeFrame); or, where
 *      a field is posted to the Forge alone (map.worldNodes.*.anchor), by the Forge's own arithmetic. The entry says
 *      which. For the Forge and the Xbox prototype (src/forge, src/xboxPrototype) each class b entry says EITHER the
 *      reader that was opened, and that it is that file's own arithmetic, OR the words "a Forge or prototype reader
 *      of this path: unread". No more is claimed than was opened.
 *   c  A KNOWN PLAIN MATRIX HANDED TO three's `fromArray` AS POSTED, IN THE FORGE ONLY (the match page reads the same
 *      field through its own maths). Harmless to every matrix's own array under the closed meeting places
 *      (src/threeMeetingPlaces.ts; test/matrixKindsCure.test.ts feeds such arrays on purpose); measured on the match
 *      page only (the Forge page is unmeasured); to be typed at its producer later. The class c paths are NOT on
 *      src/postedKinds.ts's `POSTED_MATH`: its header says `POSTED_MATH` names the DECLARED paths (not everything
 *      the match page hands to three) and names these four as known Forge readers that are not declared. A new
 *      class c entry is a visible change (test/postedKinds.test.ts lists them).
 * THE ALLOW LIST IS MATCHED AGAINST THE PAYLOAD, not the joined path (`payloadNumberArrays`, `matchesSegments`): a
 * pattern's segments meet the payload's segments one for one. `*` is exactly one segment of any sort (an object
 * key, an array index, a Set index or a Map key). `**` is exactly ONE Map KEY, whatever dots it holds (a node path
 * may hold dots), and nothing below it. A literal segment is one segment of that text, of any sort.
 * map.meta.worlds, map.meta.fireNodes and map.meta.motion.frames, the three places a `**` stands, are Maps by their
 * types and builders (src/mapMeta.ts:122, :136, :151; `new Map` at :304, :440, :443), re-read on 2026-12-13.
 *
 * WHAT THE LIST WAS BUILT FROM: the every-map run of test/postedKindsDisc.devdisc.test.ts (S2U_POSTED_STEMS=ALL, a disc
 * run of 2026-12-13: 34 of 34 maps loaded; its union is test/postedKinds.test.ts's EVERY_MAP_SHAPED) and worldNodes'
 * anchor, which only the Forge's load posts. A map archive that is not on that disc is not covered.
 *
 * The disc file's pure parts are here too, unit-tested without the disc (test/postedKinds.test.ts): a refusal as an item
 * (`boundaryRefusalItems`; `boundaryRefusals` is its text form), a path's pattern (`patternOf`), the refusals counted by
 * pattern (`refusalsByPattern`), the lines the disc file prints (`refusalLines`, `unionLines`, and `allowedLines` over
 * `allowedShapedItems`: what the allow list let through, by class) and the map list it runs (`stemsOf`, `fileOfStem`).
 */
import { declaredMath, MATRIX_SHAPED_LENGTHS, postedPlainNumberArrays } from '../../src/postedKinds';

/** One allowed place: a message kind, a path pattern (`*` one segment, `**` one Map key), a class, why, a reader. */
export interface AllowedEntry { kind: string; path: string; class: 'a' | 'b' | 'c'; reason: string; consumer: string }

const REST_POINTS = "a polygon's points (x, y, z a corner) as the load placed them, `OwnerRest.points` (src/doors.ts:84), built by ownersAtRest (src/doors.ts:87-95: Array.from of each polygon's points): a list of coordinates, not a matrix.";
const REST_READER = 'restInHull, src/doors.ts:102-122, copies each list into a Float32Array of the hull (:117)';

/** Matrix-shaped plain arrays a message may carry, each classed and read at its consumer. */
export const MATRIX_SHAPED_ALLOWED: readonly AllowedEntry[] = [
  // Class a: not a matrix.
  {
    kind: 'map', path: 'map.world.*.cells', class: 'a',
    reason: "The grid cell numbers of the placements a world mesh draws (`LoadedMesh.cells`, src/loadMap.ts:111; merged by unionCells, src/loadMap.ts:1248): a list of integers of any length.",
    consumer: 'src/world.ts:1493 (filed under its cells in the engine order)',
  },
  {
    kind: 'map', path: 'map.props.*.cells.*', class: 'a',
    reason: "One placement's grid cell numbers (`cells?: number[][]`, src/loadMap.ts:207; built src/loadMap.ts:655, :702 from placement.cells): a list of integers of any length.",
    consumer: 'src/world.ts:1621-1622 (cellsOf, allCells)',
  },
  {
    kind: 'map', path: 'map.props.*.walk', class: 'a',
    reason: "A rank a placement, in walk order (`walk?: number[]`, src/loadMap.ts:214; built src/loadMap.ts:655 from placement.rank): one number each, of any count.",
    consumer: 'src/forge/hide.ts:69, :128 (read by index)',
  },
  { kind: 'map', path: 'map.doors.*.rest.*.points.*', class: 'a', reason: `A door leaf's rest: ${REST_POINTS} Built src/doors.ts:194.`, consumer: `src/doors.ts:625: ${REST_READER}` },
  { kind: 'map', path: 'map.cranes.*.rest.*.points.*', class: 'a', reason: `A crane hook's rest (src/cranes.ts:214; built :660): ${REST_POINTS} Seen on the disc in the every-map run (MP81).`, consumer: `src/cranes.ts:399: ${REST_READER}` },
  { kind: 'map', path: 'map.gates.*.rest.*.points.*', class: 'a', reason: `A gate leaf's rest (\`GateSpec.rest\`, src/gates.ts:253, the doors' same type; built :509 by ownersAtRest): ${REST_POINTS} Seen on the disc in the every-map run (MP11 and MP62).`, consumer: `src/gates.ts:547: ${REST_READER}` },
  {
    kind: 'map', path: 'map.lines.*.cells', class: 'a',
    reason: "The grid cell numbers of every placement whose strips are in a line group (`LoadedLineGroup.cells`, src/loadMap.ts:1954-1955; made :1935 by unionCells): a list of integers of any length.",
    consumer: "src/engineOrder.ts:65 (a draw's cells, each read as an index)",
  },
  {
    kind: 'map', path: 'map.meta.scene.programs.*.search', class: 'a',
    reason: "A program's node references' search modes, one small number a reference (`SceneProgram.search`, src/sceneHealth.ts:38-41; made :485 from the animation's node references): of any count.",
    consumer: 'src/sceneHealth.ts:444-446 placeRefs (its `search`, read by index); src/gates.ts:517 into leverHandles (:438 placeRefs)',
  },
  {
    kind: 'map', path: 'map.meta.scene.programs.*.parents', class: 'a',
    reason: "A program's node references' parents, one a reference (`SceneProgram.parents`, src/sceneHealth.ts:42-46; made :484-485, present only where one is not 0): a small number each (a word for some, and then no number array), of any count.",
    consumer: 'src/sceneHealth.ts:444-446 placeRefs (its `parents`, read by index); src/gates.ts:517 into leverHandles (:438 placeRefs)',
  },
  // Class b: a real matrix that reaches no three reader as posted ON THE PAGE THAT READS IT, as far as its entry
  // says: read by the match page's own maths; or, where a field is posted to the Forge alone, by the Forge's own
  // arithmetic (the entry says which).
  {
    kind: 'map', path: 'map.worldNodes.*.anchor', class: 'b',
    reason: "POSTED TO THE FORGE ALONE, read by the Forge's own arithmetic: src/worldPieces.ts worldNodesOf posts "
      + "Array.from(the node's anchor) on a load with LoadMapOptions.worldNodes, the option "
      + "src/forge/forgeWorker.ts:170 sets; this path has no match-page reader named here. The Forge reader "
      + "opened, src/forge/geometry/world.ts rotationOf (:103), reads it element by element into an array of its "
      + "own (the forge's node basis), no three reader at that line. Another Forge reader, or a prototype reader, "
      + "of this path: unread.",
    consumer: 'the Forge: src/forge/geometry/world.ts:103 rotationOf, element by element, the file\'s own arithmetic',
  },
  {
    kind: 'map', path: 'map.meta.worlds.**', class: 'b',
    reason: "A placed node's world matrix by its path (`MapMeta.worlds`, src/mapMeta.ts:136; built :305, Array.from). The key is a node path: it may hold dots, hence `**`. Read by the MATCH PAGE's own maths only; src/xboxPrototype/runtimeAssets.ts:49 hands map.meta.worlds on and where it ends was not followed: a Forge or prototype reader of this path: unread.",
    consumer: 'src/worldState.ts:1831-1833 and :1938-1952, the page\'s own apply4 (worldState.ts imports no three)',
  },
  {
    kind: 'map', path: 'map.meta.fireNodes.**', class: 'b',
    reason: "A fired node's world matrix by its path (`MapMeta.fireNodes`, src/mapMeta.ts:122; built :441, Array.from). The key is a node path, hence `**`. Read by the MATCH PAGE's own maths only; src/xboxPrototype/runtimeAssets.ts:49 hands map.meta.fireNodes on and where it ends was not followed: a Forge or prototype reader of this path: unread.",
    consumer: 'packages/match/src/room.ts:12133-12137, apply4 of packages/viewer/src/doorMath (the page\'s own)',
  },
  {
    kind: 'map', path: 'map.meta.motion.frames.**.own', class: 'b',
    reason: "A framed node's own matrix (`MapMeta.motion.frames`, src/mapMeta.ts:151; built :454, Array.from). The key is a node path, hence `**`. Read by the MATCH PAGE's own maths only; src/xboxPrototype/runtimeAssets.ts:49 hands map.meta.motion on and where it ends was not followed: a Forge or prototype reader of this path: unread.",
    consumer: 'src/worldState.ts:1280-1282, new NodeFrame(f.own, f.world): the page\'s own class (src/sceneScroll.ts:203, its mul3/inverse3)',
  },
  {
    kind: 'map', path: 'map.meta.motion.frames.**.world', class: 'b',
    reason: "A framed node's world matrix (`MapMeta.motion.frames`, src/mapMeta.ts:151; built :454, Array.from). The key is a node path, hence `**`. Read by the MATCH PAGE's own maths only; src/xboxPrototype/runtimeAssets.ts:49 hands map.meta.motion on and where it ends was not followed: a Forge or prototype reader of this path: unread.",
    consumer: 'src/worldState.ts:1280-1282, new NodeFrame(f.own, f.world) (src/sceneScroll.ts:203); src/doors.ts:217, apply4',
  },
  {
    kind: 'map', path: 'map.gates.*.local', class: 'b',
    reason: "A gate leaf's own matrix at rest (`GateSpec.local`, src/gates.ts:241; built :507, Array.from). Read by the MATCH PAGE's own maths only. The Forge: its reader opened is src/forge/mapData.ts:143 through nodeOrigin (:108-113), the file's own arithmetic, and its one three reader of a gate takes the parent alone (src/forge/placedAccess.ts:786). A prototype reader of this path: unread. Seen on the disc in the every-map run (MP11 and MP62).",
    consumer: 'src/gates.ts:546, :802-806, :874, :901 (mul4, element reads; gates.ts imports no three); src/forge/mapData.ts:143 nodeOrigin (:108-113, its own arithmetic)',
  },
  {
    kind: 'map', path: 'map.gates.*.levers.*.handles.*.local', class: 'b',
    reason: "A lever handle's own matrix at rest (`GateHandle.local`, src/gates.ts:188-193; built :444, Array.from, in leverHandles :424-448). Read by the MATCH PAGE's own maths only. The Forge does not carry it: src/forge/placedAccess.ts:811-816 rebuilds each lever with no handles. No `.handles` of a lever is read outside src/gates.ts (a grep of packages/viewer/src, packages/match/src and packages/scene/src, 2026-12-13); past that grep, a Forge or prototype reader of this path: unread. Seen on the disc in the every-map run (MP11 and MP62).",
    consumer: 'src/gates.ts:845 quatOfMatrix(h.local) and :860-861 mul4, matrixOfQuat of ./doorMath (gates.ts imports no three)',
  },
  {
    kind: 'map', path: 'map.gates.*.levers.*.handles.*.parent', class: 'b',
    reason: "A lever handle's parent's world matrix (`GateHandle.parent`, src/gates.ts:188-193; built :444, Array.from of the page's own mul4 and invertAffine, in leverHandles :424-448). Read by the MATCH PAGE's own maths only. The Forge does not carry it: src/forge/placedAccess.ts:811-816 rebuilds each lever with no handles. No `.handles` of a lever is read outside src/gates.ts (a grep of packages/viewer/src, packages/match/src and packages/scene/src, 2026-12-13); past that grep, a Forge or prototype reader of this path: unread. Seen on the disc in the every-map run (MP11 and MP62).",
    consumer: 'src/gates.ts:860-861 mul4, invertAffine of ./doorMath (gates.ts imports no three)',
  },
  // Class c: a known plain matrix handed to three's fromArray as posted, in the Forge only.
  {
    kind: 'map', path: 'map.doors.*.parent', class: 'c',
    reason: "A door's parent's world matrix (`DoorSpec.parent`, src/doors.ts:58; built :193, Array.from). The match page reads it through its own maths (src/doors.ts:624, :835, :859, :941, :1059: mul4, apply4).",
    consumer: 'the Forge: src/forge/placedDoors.ts:41 doorHinge (called :62, :104; src/forge/interactOverlay.ts:36) and :117, new Matrix4().fromArray(spec.parent)',
  },
  {
    kind: 'map', path: 'map.doors.*.local', class: 'c',
    reason: "A door's own matrix at rest (`DoorSpec.local`, src/doors.ts:57; built :193, Array.from). The match page reads it through its own maths (src/doors.ts:624-626, :835, :859, :941, :1059: mul4, quatOfMatrix).",
    consumer: 'the Forge: src/forge/placedDoors.ts:41 doorHinge (called :62, :104; src/forge/interactOverlay.ts:36), new Matrix4().fromArray(spec.local)',
  },
  {
    kind: 'map', path: 'map.gates.*.parent', class: 'c',
    reason: "A gate leaf's parent's world matrix (`GateSpec.parent`, src/gates.ts:242; built :507). The match page reads it through its own maths (src/gates.ts:546, :806, :874: mul4, apply4). Seen on the disc in the every-map run (MP11 and MP62).",
    consumer: 'the Forge: src/forge/placedAccess.ts:786, new Matrix4().fromArray(g.parent)',
  },
  {
    kind: 'map', path: 'map.turrets.*.firepointMatrix', class: 'c',
    reason: "A turret's firepoint's matrix at rest (`TurretPlacement.firepointMatrix`, packages/scene/src/turrets.ts:136; built :289, Array.from). The match page reads it through its own maths (src/net/emplacement.ts:1100-1108 firepointFrame, element by element). Seen on the disc in the every-map run (22 maps).",
    consumer: 'the Forge: src/forge/turrets.ts:105, new Matrix4().fromArray(p.firepointMatrix)',
  },
];

/** One segment of a payload path: its text, and whether it is a Map's key (one segment whatever dots it holds). */
export interface PathSegment { text: string; mapKey: boolean }

/** One plain number array of a payload: its segments, its joined path (src's string) and its length. */
export interface WalkedArray { segments: readonly PathSegment[]; path: string; length: number }

/**
 * A TWIN of src/postedKinds.ts `postedPlainNumberArrays`, on purpose: the same visiting order and the same `seen`
 * rule, but it keeps each array's SEGMENTS apart (an object key, an array index, a Set index or a Map key is ONE
 * segment each, whatever dots it holds) where src joins them with a dot and so loses where a Map key ends. It is a
 * twin, not a change to src, because src's walker is code of the page's tree and this is a test instrument;
 * `checkedWalk` throws where the two disagree, so the twin is compared with src on each message it is used on.
 */
export function payloadNumberArrays(value: unknown): WalkedArray[] {
  const out: WalkedArray[] = [];
  const seen = new Set<object>();
  const walk = (v: unknown, segments: readonly PathSegment[]): void => {
    if (v === null || typeof v !== 'object') return;
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return;
    if (seen.has(v)) return;
    seen.add(v);
    const at = (k: string | number, mapKey = false): PathSegment[] => [...segments, { text: String(k), mapKey }];
    if (Array.isArray(v)) {
      if (v.length > 0 && v.every((x) => typeof x === 'number')) {
        out.push({ segments, path: segments.map((g) => g.text).join('.'), length: v.length });
        return;
      }
      v.forEach((x, i) => walk(x, at(i)));
      return;
    }
    if (v instanceof Map) { for (const [k, x] of v) walk(x, at(String(k), true)); return; }
    if (v instanceof Set) { let i = 0; for (const x of v) walk(x, at(i++)); return; }
    for (const k of Object.keys(v)) walk((v as Record<string, unknown>)[k], at(k));
  };
  walk(value, []);
  return out;
}

/** The twin's walk of a message, after comparing it item by item, in order, with src's: a difference throws. */
export function checkedWalk(message: unknown): WalkedArray[] {
  const twin = payloadNumberArrays(message), src = postedPlainNumberArrays(message);
  const differs = twin.length !== src.length
    || twin.some((t, i) => t.path !== src[i]!.path || t.length !== src[i]!.length);
  if (differs) {
    const i = twin.findIndex((t, k) => t.path !== src[k]?.path || t.length !== src[k]?.length);
    const at = i < 0 ? twin.length : i;
    throw new Error(`postedRefusals: the twin walk differs from postedPlainNumberArrays at item ${at}: twin `
      + `${twin[at] ? `${twin[at]!.path} (${twin[at]!.length})` : 'none'}, src `
      + `${src[at] ? `${src[at]!.path} (${src[at]!.length})` : 'none'} (${twin.length} against ${src.length} items)`);
  }
  return twin;
}

/** Segments that are no Map key, one a dot-separated part of `path` (for a test's own paths). */
export const plainSegments = (path: string): PathSegment[] =>
  path.split('.').map((text) => ({ text, mapKey: false }));

/** One Map key as a segment, whatever dots it holds. */
export const mapKeySegment = (text: string): PathSegment => ({ text, mapKey: true });

/**
 * Whether a payload's segments keep a pattern, one for one: `*` is exactly one segment of any sort, `**` exactly one
 * Map key, a literal one segment of that text (of any sort).
 */
export function matchesSegments(pattern: string, segments: readonly PathSegment[]): boolean {
  const p = pattern.split('.');
  return p.length === segments.length
    && p.every((want, i) => (want === '**' ? segments[i]!.mapKey : want === '*' || want === segments[i]!.text));
}

/** The allow list's entry for a payload's segments of a message kind, or undefined. */
export const allowedEntry = (kind: string, segments: readonly PathSegment[]): AllowedEntry | undefined =>
  MATRIX_SHAPED_ALLOWED.find((a) => a.kind === kind && matchesSegments(a.path, segments));

/** One matrix-shaped plain array the allow list let through, with its entry. */
export interface AllowedItem { kind: string; length: number; path: string; entry: AllowedEntry }

/** Every matrix-shaped plain number array of a message that is no refusal: off the declared paths and on the allow list. */
export function allowedShapedItems(message: { kind: string }): AllowedItem[] {
  const out: AllowedItem[] = [];
  for (const { segments, path, length } of checkedWalk(message)) {
    if (declaredMath(message.kind, path) || !MATRIX_SHAPED_LENGTHS.includes(length)) continue;
    const entry = allowedEntry(message.kind, segments);
    if (entry) out.push({ kind: message.kind, length, path, entry });
  }
  return out;
}

/** The lines the disc file prints for what the allow list let through: one a class, length and entry's pattern, sorted (class, pattern, length). */
export function allowedLines(name: string, items: readonly AllowedItem[]): string[] {
  const counts = new Map<string, { item: AllowedItem; count: number }>();
  for (const item of items) {
    const key = `${item.entry.class} ${item.entry.path} ${item.length}`;
    const e = counts.get(key) ?? { item, count: 0 };
    e.count++;
    counts.set(key, e);
  }
  return [...counts.values()]
    .sort((x, y) => (x.item.entry.class !== y.item.entry.class ? (x.item.entry.class < y.item.entry.class ? -1 : 1)
      : x.item.entry.path !== y.item.entry.path ? (x.item.entry.path < y.item.entry.path ? -1 : 1) : x.item.length - y.item.length))
    .map(({ item, count }) => `postedKindsDisc ${name}: ALLOWED ${count} x class ${item.entry.class} (${item.length}) ${item.entry.path}`);
}

/** One refusal: the message's kind, which of the two rules refused it, the array's length and its path. */
export interface RefusalItem { kind: string; rule: 'declared' | 'shaped'; length: number; path: string }

/** Every refusal of one message (`{ kind, ... }` as src/worker.ts posts it), as items, empty when it keeps the rule. */
export function boundaryRefusalItems(message: { kind: string }): RefusalItem[] {
  const out: RefusalItem[] = [];
  for (const { segments, path, length } of checkedWalk(message)) {
    if (declaredMath(message.kind, path)) out.push({ kind: message.kind, rule: 'declared', length, path });
    else if (MATRIX_SHAPED_LENGTHS.includes(length) && !allowedEntry(message.kind, segments)) {
      out.push({ kind: message.kind, rule: 'shaped', length, path });
    }
  }
  return out;
}

const DECLARED_AT = ' at the declared matrix/vector path ';
const SHAPED_AT = ' at ';

/** A refusal's text (the words the tests compare). */
export const refusalText = (r: RefusalItem): string => (r.rule === 'declared'
  ? `${r.kind}: a plain number array (${r.length})${DECLARED_AT}${r.path}`
  : `${r.kind}: a matrix-shaped plain number array (${r.length})${SHAPED_AT}${r.path}`);

/** Every refusal of one message, as text, empty when it keeps the rule. */
export function boundaryRefusals(message: { kind: string }): string[] {
  return boundaryRefusalItems(message).map(refusalText);
}

/** The prefixes under which the next segments are ONE Map key (a node path: it may hold dots), and the field names that may follow the key. */
const KEYED: readonly { prefix: string; tails: readonly string[] }[] = [
  { prefix: 'map.meta.worlds', tails: [] },
  { prefix: 'map.meta.fireNodes', tails: [] },
  { prefix: 'map.meta.motion.frames', tails: ['own', 'world'] },
];

/**
 * A path's pattern: every all-digit segment becomes `*`; under map.meta.worlds, map.meta.fireNodes and
 * map.meta.motion.frames the Map key -- every segment after the prefix, but for a final `own` or `world` under
 * motion.frames -- becomes the one token `<key>` (a key may hold dots, so it may be more than one segment).
 */
export function patternOf(path: string): string {
  for (const { prefix, tails } of KEYED) {
    if (!path.startsWith(`${prefix}.`)) continue;
    const rest = path.slice(prefix.length + 1).split('.');
    const last = rest[rest.length - 1]!;
    return rest.length > 1 && tails.includes(last) ? `${prefix}.<key>.${last}` : `${prefix}.<key>`;
  }
  return path.split('.').map((s) => (/^\d+$/.test(s) ? '*' : s)).join('.');
}

/** The refusals (their texts) counted by pattern: each text with its path replaced by its pattern, sorted by text. */
export function refusalsByPattern(refusals: readonly string[]): { text: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of refusals) {
    const declared = r.indexOf(DECLARED_AT);
    const cut = declared >= 0 ? declared + DECLARED_AT.length : r.indexOf(SHAPED_AT) + SHAPED_AT.length;
    const text = r.indexOf(SHAPED_AT) < 0 ? r : r.slice(0, cut) + patternOf(r.slice(cut));
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts].map(([text, count]) => ({ text, count })).sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
}

/** The lines the disc file prints for one name (a map's stem, or PLAY): one a pattern, then the total. */
export function refusalLines(name: string, items: readonly RefusalItem[]): string[] {
  const by = refusalsByPattern(items.map(refusalText));
  const declared = items.filter((r) => r.rule === 'declared').length;
  return [
    ...by.map(({ text, count }) => `postedKindsDisc ${name}: ${count} x ${text}`),
    `postedKindsDisc ${name}: TOTAL ${items.length} refusals in ${by.length} patterns (declared ${declared}, shaped ${items.length - declared})`,
  ];
}

/** The union over the maps run (in the order run): one line a pattern, its count over all maps and the maps that hold it (at most 40 named). */
export function unionLines(byStem: ReadonlyMap<string, readonly RefusalItem[]>): string[] {
  const all = new Map<string, { count: number; stems: string[] }>();
  for (const [stem, items] of byStem) {
    for (const { text, count } of refusalsByPattern(items.map(refusalText))) {
      const e = all.get(text) ?? { count: 0, stems: [] };
      e.count += count;
      e.stems.push(stem);
      all.set(text, e);
    }
  }
  return [...all].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([text, { count, stems }]) => `postedKindsDisc ALL: ${count} x ${text} in ${stems.length} maps: ${stems.slice(0, 40).join(',')}`);
}

/** A map archive's file name in the disc's RUN directory (the convention of test/defaultMaterialCensus.devdisc.test.ts). */
const MAP_FILE = /^(MP?)(\d+)\.ZDB$/i;

/** The file of RUN that holds a stem (`MP1` -> `MP1.ZDB`, whatever its case on the disc), or undefined. */
export function fileOfStem(stem: string, runFiles: readonly string[]): string | undefined {
  return runFiles.find((f) => f.toUpperCase() === `${stem.toUpperCase()}.ZDB`);
}

/**
 * The map list of a run, from S2U_POSTED_STEMS and the names in the disc's RUN directory. Unset or empty: MP1. `ALL`
 * (any case): every map archive of RUN, its stem in upper case, sorted naturally (MP2 before MP10; the M maps before the
 * MP ones). Otherwise a comma list of stems, trimmed, upper-cased, in the order given, each once. A named stem (MP1 by
 * default too) with no file in RUN throws: the disc file reports it as a failed case, never a skip.
 */
export function stemsOf(env: string | undefined, runFiles: readonly string[]): string[] {
  const text = (env ?? '').trim();
  if (text.toUpperCase() === 'ALL') {
    return runFiles.map((f) => MAP_FILE.exec(f)).filter((m): m is RegExpExecArray => m !== null)
      .map((m) => ({ prefix: m[1]!.toUpperCase(), n: Number(m[2]), digits: m[2]! }))
      .sort((a, b) => (a.prefix !== b.prefix ? (a.prefix < b.prefix ? -1 : 1) : a.n - b.n || (a.digits < b.digits ? -1 : a.digits > b.digits ? 1 : 0)))
      .map((m) => `${m.prefix}${m.digits}`);
  }
  const named = text === '' ? ['MP1'] : [...new Set(text.split(',').map((s) => s.trim().toUpperCase()).filter((s) => s !== ''))];
  const absent = named.filter((s) => fileOfStem(s, runFiles) === undefined);
  if (absent.length > 0) throw new Error(`S2U_POSTED_STEMS: no RUN/<stem>.ZDB on the disc for ${absent.join(', ')}`);
  return named;
}
