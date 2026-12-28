import { describe, expect, it } from 'vitest';
import type { Rgba } from '@s2u/gs';
import type { MoviePicture, UiDrawItem } from '@s2u/ui';
import * as compositor from '../src/uiCompositorView';
import { planFrame, type UiPlanBlendMode } from '../src/uiFramePlan';
import { UI_GPU_TWIN_CORPUS_B, executeFramePlanOnTwin, twinStats } from '../src/uiGpuTwin';
import { CORPUS_SKIP, HAVE_CORPUS_DISC, corpusBreather, walkMenuCorpus, type CorpusEntry, type DrawRecorder } from './uiGpuCorpus';
import { dealer, handIn, sumEntries, type EntryLine } from './support/corpusParts';

/**
 * GM-08 (plan `docs/plans/2026-11-01-gpu-menus.md`, GM-08's row; GM.R5, GM.R7; research 380 §1): the f32 twin
 * (`uiGpuTwin.ts`) on GM-04's corpus (`uiGpuCorpus.ts`, the frames GM-07 proved the f64 executor equal on), against the
 * software (`rasterizeUiDrawList`, the reference), under both blend tables: **the exact class 0 bytes**, **layered ===
 * sequential** byte for byte (GM.R7: the programmable batches), and the **B statistics** per scale and table -- per
 * channel max |Δ|, pixels at |Δ| >= 1, 2, 3, frames with any difference -- held at most at the twin's recorded leg of
 * the provisional bound (`UI_GPU_TWIN_CORPUS_B`; GM-11b adds SwiftShader's, GM-27 pins it on real GPUs). Its ppm bounds were
 * re-pinned 2026-11-06, measured on origin/main 13cdc9a48 (the tally on the host, the twin on box s1f), the same excess
 * on GM-15b's branch; the cause is CPS-4b's VIDEO OPTIONS rows (40e037620, 10ff4f3a8): more 2D quads, unchanged model
 * columns, 0 differing pixels, exact class 0 bytes. These pins are readings of the port's own output, not the
 * original's.
 *
 * **The runtime budget (GM-08's row; said in the record).** Every distinct frame at 1x; at 2x and 4x a sample -- each
 * entry's first and last distinct frame (the row names the first; a deep link's first frame is often the fade-in's
 * near-blank one, so the last, the dialog shown, is added), and for dlgMenu, CREATE GAME and the ARMORY GM-07's sample
 * (first, last, every 8th) -- unless `S2U_TWIN_FULL=1` (every distinct frame at every scale). `S2U_TWIN_ONLY=<regex>` filters entries (the
 * record says FILTERED; the whole-corpus pins are not asserted); `S2U_TWIN_PROGRESS=1` prints a line per entry. The
 * peak memory (RSS and heap) is recorded. Movie pictures: GM-07's seeded stand-ins (a test input). Skips without the
 * disc, naming it.
 *
 * **In parts** (LATER 2129; `support/corpusParts.ts`): one test of about an hour held up every whole run. The comparisons
 * are dealt out to `TWIN_PARTS` test files (`uiGpuTwin.disc.test.ts`, `uiGpuTwin.disc.part2` on); the last to finish
 * asserts the whole corpus's pins on their sum and prints the same tally line one test printed.
 */

/** The parts, a test file each. */
export const TWIN_PARTS = 8;

const SCALES = [1, 2, 4] as const;
const BLENDS: readonly UiPlanBlendMode[] = ['exact', 'ff'];
const FULL = process.env.S2U_TWIN_FULL === '1';
const PROGRESS = process.env.S2U_TWIN_PROGRESS === '1';
const ONLY = process.env.S2U_TWIN_ONLY ? new RegExp(process.env.S2U_TWIN_ONLY) : null;
const STRIDE = 8;
/** The entries sampled at GM-07's stride at 2x and 4x (the rest: their first distinct frame). */
const DENSE = /^(dlgMenu|CREATE GAME|ARMORY)/;

/** GM-07's seeded movie stand-ins, by the picture's index and size (a test input, not the disc's movie). */
const pictures = new Map<string, Rgba>();
function moviePixels(p: MoviePicture): Rgba | null {
  const index = (p.image as { index?: number } | null)?.index ?? 0;
  const key = `${p.width}x${p.height}#${index}`;
  let got = pictures.get(key);
  if (!got) {
    const data = new Uint8ClampedArray(p.width * p.height * 4);
    let s = (index * 2654435761 + p.width * 40503 + p.height) >>> 0;
    for (let i = 0; i < data.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
    got = { width: p.width, height: p.height, data };
    if (pictures.size > 64) pictures.clear();
    pictures.set(key, got);
  }
  return got;
}
const listKey = (items: readonly UiDrawItem[]): string => JSON.stringify(items, (_k, v: unknown) =>
  (typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0)) ? `#${Object.is(v, -0) ? '-0' : String(v)}` : v));

/** One scale and blend table's B record. */
export interface Leg {
  frames: number; differingFrames: number; pixels: number; maxAbs: [number, number, number, number]; atLeast: [number, number, number];
  /** Outside every model box: the quads' rounding apart from the models' edges and depth ties. */
  quadsMaxAbs: [number, number, number, number]; quadsAtLeast: [number, number, number];
  exactPixels: number; exactDiffering: number; worst: { entry: string; frame: number; ge1: number } | null;
}
export const emptyLeg = (): Leg => ({ frames: 0, differingFrames: 0, pixels: 0, maxAbs: [0, 0, 0, 0], atLeast: [0, 0, 0], quadsMaxAbs: [0, 0, 0, 0], quadsAtLeast: [0, 0, 0], exactPixels: 0, exactDiffering: 0, worst: null });
interface Tally {
  entries: number; frames: number; distinct: number;
  compared: Record<number, number>; seconds: Record<number, number>;
  legs: Record<string, Leg>;
  software: Record<string, string[]>;
  layeredMismatch: string[];
  batchedRuns: number;
  peakRss: number; peakHeap: number;
  /**
   * LATER 2394 (a test adaptation): the worker returns to the event loop at each entry's end and every
   * `CORPUS_YIELD_MS` inside its frames (one entry -- dlgMenu's 300 frames, the ARMORY -- can outrun vitest's 60 s RPC).
   */
  yields: number;
  /** Per entry, in order: its name, its distinct frames and the frames compared at 1x, 2x, 4x (the tally line). */
  order: EntryLine[];
}

/** The parts' legs as one; `order` names the corpus's entries, so a tie for the worst frame goes to the first, as in one run. */
export function sumLegs(parts: readonly Record<string, Leg>[], order: readonly string[]): Record<string, Leg> {
  const out: Record<string, Leg> = {};
  for (const legs of parts) for (const [k, l] of Object.entries(legs)) {
    const t = (out[k] ??= emptyLeg());
    for (const n of ['frames', 'differingFrames', 'pixels', 'exactPixels', 'exactDiffering'] as const) t[n] += l[n];
    for (const m of ['maxAbs', 'quadsMaxAbs'] as const) l[m].forEach((v, c) => { t[m][c] = Math.max(t[m][c]!, v); });
    for (const a of ['atLeast', 'quadsAtLeast'] as const) l[a].forEach((v, c) => { t[a][c] = t[a][c]! + v; });
    const w = l.worst, h = t.worst;
    if (w && (!h || w.ge1 > h.ge1 || (w.ge1 === h.ge1 && (order.indexOf(w.entry) - order.indexOf(h.entry) || w.frame - h.frame) < 0))) t.worst = w;
  }
  return out;
}

function picks(n: number, scale: number, name: string): number[] {
  const all = Array.from({ length: n }, (_, i) => i);
  if (FULL || scale === 1) return all;
  if (DENSE.test(name)) return all.filter((i) => i % STRIDE === 0 || i === n - 1);
  return n > 1 ? [0, n - 1] : n ? [0] : [];
}

async function compare(e: CorpusEntry, t: Tally, breath: ReturnType<typeof corpusBreather>, mine: (scale: number) => boolean): Promise<void> {
  if (ONLY && !ONLY.test(e.name)) return;
  const t0 = performance.now();
  t.entries++;
  t.frames += e.frames.length;
  const seen = new Set<string>(), distinct: { items: readonly UiDrawItem[]; frame: number }[] = [];
  e.frames.forEach((items, frame) => { const key = listKey(items); if (!seen.has(key)) { seen.add(key); distinct.push({ items, frame }); } });
  t.distinct += distinct.length;
  const line: string[] = [], counts: number[] = [];
  t.order.push([e.name, distinct.length, counts]);
  for (const scale of SCALES) {
    const s0 = performance.now(), pick = picks(distinct.length, scale, e.name).filter(() => mine(scale));
    counts.push(pick.length);
    for (const k of pick) {
      const { items, frame } = distinct[k]!;
      const want = compositor.rasterizeUiDrawList(items, e.textures, { scale, transparent: e.transparent, movie: moviePixels, quadCache: new compositor.UiQuadRasterCache() }).frame;
      for (const blend of BLENDS) {
        const plan = planFrame(items, e.textures, { scale, transparent: e.transparent, movie: moviePixels, blend });
        if (plan.verdict !== 'gpu') {
          const why = plan.why[0] ?? '(no reason given)';
          const from = (t.software[why] ??= []);
          if (!from.includes(e.name)) from.push(e.name);
          continue;
        }
        const got = executeFramePlanOnTwin(plan);
        if (plan.batches.length) {
          t.batchedRuns++;
          const seq = executeFramePlanOnTwin(plan, { sequential: true }).frame.data, lay = got.frame.data;
          for (let i = 0; i < lay.length; i++) if (lay[i] !== seq[i]) { t.layeredMismatch.push(`${e.name} frame ${frame} ${scale}x ${blend} at byte ${i}`); break; }
        }
        const st = twinStats(got.frame, want, got.exact, got.models), l = (t.legs[`${scale}x ${blend}`] ??= emptyLeg());
        l.frames++; l.pixels += st.pixels; l.exactPixels += st.exactPixels; l.exactDiffering += st.exactDiffering;
        if (st.differing) l.differingFrames++;
        for (let c = 0; c < 4; c++) { l.maxAbs[c] = Math.max(l.maxAbs[c]!, st.maxAbs[c]!); l.quadsMaxAbs[c] = Math.max(l.quadsMaxAbs[c]!, st.quads.maxAbs[c]!); }
        for (let c = 0; c < 3; c++) { l.atLeast[c] = l.atLeast[c]! + st.atLeast[c]!; l.quadsAtLeast[c] = l.quadsAtLeast[c]! + st.quads.atLeast[c]!; }
        if (st.atLeast[0] && (!l.worst || st.atLeast[0] > l.worst.ge1)) l.worst = { entry: e.name, frame, ge1: st.atLeast[0] };
      }
      const m = process.memoryUsage();
      t.peakRss = Math.max(t.peakRss, m.rss); t.peakHeap = Math.max(t.peakHeap, m.heapUsed);
      await breath.breathe(false);
    }
    const sec = (performance.now() - s0) / 1000;
    t.compared[scale] = (t.compared[scale] ?? 0) + pick.length;
    t.seconds[scale] = (t.seconds[scale] ?? 0) + sec;
    line.push(`${scale}x ${pick.length} in ${sec.toFixed(1)} s`);
  }
  if (PROGRESS) process.stderr.write(`GM-08 ${t.entries} ${e.name}: ${e.frames.length} frames, ${distinct.length} distinct; ${line.join(', ')}; ${((performance.now() - t0) / 1000).toFixed(1)} s\n`);
  await breath.breathe(true);
}

const MB = (b: number): string => `${(b / 1048576).toFixed(0)} MB`;

/** The parts' tallies as the one test's. */
function sum(parts: readonly Tally[]): Tally {
  const add = (of: (t: Tally) => number): number => parts.reduce((n, p) => n + of(p), 0), first = parts[0]!;
  const perScale = (of: (t: Tally) => Record<number, number>): Record<number, number> => Object.fromEntries(SCALES.map((s) => [s, add((p) => of(p)[s] ?? 0)]));
  const software: Record<string, string[]> = {};
  for (const p of parts) for (const [why, names] of Object.entries(p.software)) software[why] = [...new Set([...(software[why] ?? []), ...names])];
  for (const p of parts) expect([p.entries, p.frames, p.distinct], 'every part walked the same corpus').toEqual([first.entries, first.frames, first.distinct]);
  const order = sumEntries(parts.map((p) => p.order));
  return {
    entries: first.entries, frames: first.frames, distinct: first.distinct, compared: perScale((p) => p.compared), seconds: perScale((p) => p.seconds),
    legs: sumLegs(parts.map((p) => p.legs), order.map(([name]) => name)), software, layeredMismatch: parts.flatMap((p) => p.layeredMismatch),
    batchedRuns: add((p) => p.batchedRuns), peakRss: Math.max(...parts.map((p) => p.peakRss)), peakHeap: Math.max(...parts.map((p) => p.peakHeap)),
    yields: add((p) => p.yields), order,
  };
}

export function twinPart(recorder: DrawRecorder, part: number): void {
describe.skipIf(!HAVE_CORPUS_DISC)(`GM-08: the f32 twin on GM-04's corpus (dev disc), part ${part} of ${TWIN_PARTS}${CORPUS_SKIP}`, () => {
  let whole: Tally[] | null = null;
  it(`exact class 0 bytes, layered === sequential, B within the twin's record (1x every frame; 2x/4x ${FULL ? 'every frame' : 'sampled'})`, async () => {
    const t: Tally = { entries: 0, frames: 0, distinct: 0, compared: {}, seconds: {}, legs: {}, software: {}, layeredMismatch: [], batchedRuns: 0, peakRss: 0, peakHeap: 0, yields: 0, order: [] };
    const started = performance.now(), breath = corpusBreather(), mine = dealer(part, TWIN_PARTS);
    await walkMenuCorpus(recorder, (e) => compare(e, t, breath, mine));
    t.yields = breath.yields;
    whole = handIn('GM-08', part, TWIN_PARTS, t);
    // eslint-disable-next-line no-console
    console.log(`GM-08 part ${part} of ${TWIN_PARTS}: ${SCALES.map((s) => `${s}x ${t.compared[s] ?? 0} frames in ${(t.seconds[s] ?? 0).toFixed(1)} s`).join(', ')}; ${((performance.now() - started) / 1000).toFixed(1)} s in all; peak rss ${MB(t.peakRss)}`);
    expect(t.entries).toBeGreaterThan(0);
    expect(t.yields, 'a macrotask at least after every entry compared (LATER 2394)').toBeGreaterThanOrEqual(t.entries);
    expect(t.software, 'software verdicts (the reference would draw them: nothing proved)').toEqual({});
    expect(t.layeredMismatch, 'layered !== sequential (GM.R7)').toEqual([]);
    // Limits: the default run took 3,580 s in one piece on the GM-08 host (i7-14700K, Node 24), so its limit is 2 h; the full mode
  // (every distinct frame at 2x and 4x) is not yet run whole -- GM-07's estimate for the f64 executor is ~8,100 s, the
  // twin is about twice as slow per frame: 6 h.
  }, FULL ? 21_600_000 : 7_200_000);

  it('the parts together: the whole corpus within the twin\'s record, every comparison made once (asserted by the last part to finish)', (ctx) => {
    if (!whole) return ctx.skip('not the last part of this run to finish, or the other parts are not in it');
    const t = sum(whole);
    const software = Object.entries(t.software).map(([why, names]) => `${why}: ${names.join(', ')}`);
    const legs = Object.entries(t.legs).map(([k, l]) =>
      `  ${k.padEnd(9)} frames ${l.frames}, differing ${l.differingFrames}; max |Δ| ${l.maxAbs.join('/')}; pixels >= 1/2/3: ${l.atLeast.join('/')} of ${l.pixels} (${(1e6 * l.atLeast[0] / Math.max(1, l.pixels)).toFixed(2)} ppm); outside model boxes max |Δ| ${l.quadsMaxAbs.join('/')}, >= 1/2/3: ${l.quadsAtLeast.join('/')}; exact class ${l.exactPixels} px, differing ${l.exactDiffering}${l.worst ? `; worst ${l.worst.entry} frame ${l.worst.frame} (${l.worst.ge1} px)` : ''}`);
    // eslint-disable-next-line no-console
    console.log([
      `GM-08 twin corpus${ONLY ? ` FILTERED to /${ONLY.source}/` : ''}: ${t.entries} entries, ${t.frames} frames, ${t.distinct} distinct in their entry; ${FULL ? 'FULL (S2U_TWIN_FULL=1): every distinct frame at every scale' : `every distinct frame at 1x; at 2x/4x each entry's first and last distinct frame, dlgMenu, CREATE GAME and the ARMORY every ${STRIDE}th (+ first, last) (S2U_TWIN_FULL=1 for all)`}`,
      `compared per scale: ${SCALES.map((s) => `${s}x ${t.compared[s] ?? 0} frames in ${(t.seconds[s] ?? 0).toFixed(1)} s`).join(', ')}`,
      `runs with programmable batches (layered and sequential both run): ${t.batchedRuns}; layered != sequential: ${t.layeredMismatch.length}`,
      `software verdicts: ${software.length ? software.join(' | ') : 'none'}`,
      `peak memory: rss ${MB(t.peakRss)}, heap ${MB(t.peakHeap)}`,
      'B per scale and blend table:', ...legs,
    ].join('\n'));
    // LATER 2394: the run's tally with no time and no memory in it, so two runs (before and after a change) compare byte
    // for byte: `grep '^GM-08 tally '`.
    // eslint-disable-next-line no-console
    console.info(`GM-08 tally ${JSON.stringify({ filtered: ONLY?.source ?? null, full: FULL, entries: t.entries, frames: t.frames, distinct: t.distinct,
      compared: SCALES.map((s) => t.compared[s] ?? 0), batchedRuns: t.batchedRuns, layeredMismatch: t.layeredMismatch, software,
      legs: Object.keys(t.legs).sort().map((k) => [k, t.legs[k]]), order: t.order })}`);
    if (!ONLY) expect(t.entries, 'the corpus\'s entries').toBe(116);
    expect(t.entries).toBeGreaterThan(0);
    expect(t.yields, 'a macrotask at least after every entry compared (LATER 2394)').toBeGreaterThanOrEqual(t.entries);
    expect(t.compared[1], 'every distinct frame at 1x').toBe(t.distinct);
    expect(t.order.map(([, , counts]) => counts), 'each entry\'s frames at 1x, 2x and 4x, none lost between the parts')
      .toEqual(t.order.map(([name, distinct]) => SCALES.map((scale) => picks(distinct, scale, name).length)));
    expect(software, 'software verdicts (the reference would draw them: nothing proved)').toEqual([]);
    expect(t.layeredMismatch, 'layered !== sequential (GM.R7)').toEqual([]);
    for (const [k, l] of Object.entries(t.legs)) {
      expect(l.exactDiffering, `${k}: exact-class pixels differing (E/E*)`).toBe(0);
      const bound = UI_GPU_TWIN_CORPUS_B[k as keyof typeof UI_GPU_TWIN_CORPUS_B];
      expect(bound, `${k}: a recorded bound`).toBeDefined();
      for (let c = 0; c < 4; c++) {
        expect(l.maxAbs[c], `${k}: channel ${c} max |Δ| within the twin's record`).toBeLessThanOrEqual(bound.maxAbs);
        expect(l.quadsMaxAbs[c], `${k}: channel ${c} max |Δ| outside the model boxes within the twin's record`).toBeLessThanOrEqual(bound.quadsMaxAbs);
      }
      expect(1e6 * l.atLeast[0] / l.pixels, `${k}: pixels at |Δ| >= 1, ppm, within the twin's record`).toBeLessThanOrEqual(bound.ppm);
      expect(1e6 * l.quadsAtLeast[0] / l.pixels, `${k}: outside the model boxes, ppm, within the twin's record`).toBeLessThanOrEqual(bound.quadsPpm);
    }
  });
});
}
