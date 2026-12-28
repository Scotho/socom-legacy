import { test, expect } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LightResult, MarkRow, ReadersResult, Skipped } from './worldMergeDiscScene';
import { checkExtents, extentProblems } from './worldMergeExtent';
import { coverOf, SCENARIOS, servedStems, suiteVerdict, type Cover, type IndexState, type Scenario } from './worldMergeCover';

/**
 * XBOX-PERF piece 5 task 3, the effect light (product track: a test instrument). With the world merge on, a merged prop
 * run is ONE receiver where there were several, so a live light draws one pair of overlays over it instead of a pair a
 * packet. For MP2, MP6, MP71 and MP72, each in its own page: the top predicted merged entries (`S2U_WORLD_LIGHT_ENTRIES`,
 * default 10; `all` for every one), each in its whole-map context from the isolate's first side, under one effect light
 * within reach of it -- once additive (0x48), once lerped (0x44) -- OFF, OFF AGAIN and ON (fresh worlds), each view the
 * majority of five reads (`./worldMergeDiscScene` `compareWorldMergeLight`).
 *
 * THE RULE: every pixel where ON differs from OFF and OFF AGAIN does not (beyond the control) is located by the id pass;
 * it is EXPLAINED only when two or more packets of the same merged run cover it (overlapping packets of one run: the one
 * class the merge can change). An unexplained pixel fails, naming the view. The explained pixels, summed over the maps
 * this worker has run in order, must be at most `S2U_WORLD_LIGHT_MAX` (default 0; the controller sets a bound only on the
 * owner's word), so a non-zero figure fails and prints where. A view where the light reached no merged receiver of its
 * entry, or where the overlays did not fall, is printed and not counted; a map with no counted view fails as not tested.
 * A map absent from the served tree is skipped and the skip printed. Rows: `WORLD-PIX-LIGHT` (a view, then the map's
 * total) and `WORLD-PIX-LIGHT-AT` (a located pixel, up to 20 a view).
 *
 * Since 214da086f3 (the fresh review's F1): a merged run is never a receiver; its members (one a packet) are, so ON's
 * overlays equal OFF's and a view counts where the light reached a run's member.
 *
 * THE READERS (the review's F1 and F2; `./worldMergeDiscScene` `compareWorldMergeReaders`): per map, a MOVING light (begun
 * on packet A of a run alone, stepped through B and C; additive and lerped), BOTH blends live at once over two coplanar
 * packets of a run, and a bullet mark and a grenade scorch across a dense seam and a layer-gap seam -- OFF against ON,
 * OFF AGAIN the control. ON's pixels beyond the control, summed over the map's items, must be at most
 * `S2U_WORLD_LIGHT_MAX`; the marks' kept triangles, colours and tint equal. THE RED CHECK: the fault of a006c208b7 injected
 * in ON (the run offered to the readers, its members to none) into the item's OWN built run alone (C99's finding 2,
 * `./worldMergeFault`) must move the moving light's pixels against ON's own clean frames, and the dense seam's kept
 * triangles. Rows: `WORLD-READERS-PICK`, `WORLD-LIGHT-MOVE`, `WORLD-LIGHT-BOTH`, `WORLD-MARK`, `WORLD-READERS-AT`.
 *
 * COVERAGE (Codex on 0a17926e6b): a fixed list of scenarios (`SCENARIOS`, below) each map's test records as RAN (a
 * compared frame) or missing with why (`WORLD-READERS-COVER`); a last test asserts across the suite that each ran on some
 * map (`WORLD-READERS-UNTESTED` otherwise, bounded by `S2U_WORLD_READERS_UNTESTED_MAX`, default 0); with no map's data
 * at all (every map skipped, nothing walked) it SKIPS, said (`suiteVerdict`, C99's finding 3). The red checks are
 * unconditional wherever their scenario ran. A nearest case standing in for a coplanar pair is `both-blends-nearest`.
 *
 * WHAT THE MARK INSTRUMENT COVERS (Codex's LATER, said plainly): it clips through `MarkClipper` with the page's own
 * frames, lift and limit, on an empty pool, without the page's zero-hit fallback (the bare square held for a late clip).
 * It covers the CLIP -- the kept triangles, the tint, the node -- not the whole mark path (`Fire`, `GrenadeThrower`, the
 * ring, the pool's trim).
 */
const MAPS = ['MP2', 'MP6', 'MP71', 'MP72'] as const;

const limitOf = (raw: string | undefined): number => {
  const n = Number(raw ?? 0);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};
const LIGHT_MAX = limitOf(process.env['S2U_WORLD_LIGHT_MAX']);
const ENTRIES_RAW = process.env['S2U_WORLD_LIGHT_ENTRIES'];
const ENTRIES: number | null = ENTRIES_RAW === 'all' ? null : Math.max(1, Math.floor(limitOf(ENTRIES_RAW ?? '10')) || 10);

/** The explained pixels of the maps run so far in this worker (one file, one worker: the maps in order). */
let explainedSoFar = 0;

for (const name of MAPS) {
  test(`world merge: ${name}, the top merged entries under an effect light, ON within OFF's control`, async ({ page }) => {
    // Ten entries x two blends x three whole-map worlds x five reads at 480 x 270 in software GL, and the id passes.
    test.setTimeout(45 * 60_000);
    await page.route(/\/__world-merge-light(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    await page.goto('/__world-merge-light?renderer=xbox');
    const result = await page.evaluate(async ({ map, count }) => {
      const path = '/e2e/worldMergeDiscScene.ts';
      const fixture = await import(/* @vite-ignore */ path) as { compareWorldMergeLight: (m: string, n: number | null) => Promise<LightResult | Skipped> };
      return fixture.compareWorldMergeLight(map, count);
    }, { map: name, count: ENTRIES });
    if ('skipped' in result) {
      console.log('WORLD-PIX-LIGHT', JSON.stringify(result));
      test.skip(true, `${name}: ${result.skipped}`);
      return;
    }
    for (const r of result.rows) console.log('WORLD-PIX-LIGHT', JSON.stringify(r));
    for (const p of result.pixels) console.log('WORLD-PIX-LIGHT-AT', JSON.stringify(p));
    // Since 214da086f3 (the fresh review's F1) a run's members are the receivers its packets were: ON's overlays are OFF's
    // in number, a pair a packet. Counted: a view where the light reached a merged run's member.
    const counted = result.rows.filter((r) => r.reachedEntry > 0);
    for (const r of result.rows) expect(r.overlaysOn, `${name} ${r.view} ${r.blend}: ON's overlays are OFF's (a pair a packet)`).toBe(r.overlaysOff);
    const explained = result.rows.reduce((n, r) => n + r.explained, 0);
    const unexplained = result.rows.reduce((n, r) => n + r.unexplained, 0);
    explainedSoFar += explained;
    checkExtents(name, result.extents);
    console.log('WORLD-PIX-LIGHT', JSON.stringify({ map: name, backend: result.backend, lightTexture: result.lightTexture, entries: result.entries, predicted: result.predicted,
      views: result.rows.length, counted: counted.length, notReached: result.rows.length - counted.length,
      beyond: result.rows.reduce((n, r) => n + r.beyond, 0), explained, unexplained, explainedSoFar, max: LIGHT_MAX }));

    expect(result.rows.length, `${name}: light views`).toBeGreaterThan(0);
    expect(counted.length, `${name}: not tested -- the light reached no merged receiver (overlays falling) in any view`).toBeGreaterThan(0);
    for (const r of result.rows) {
      expect(r.unexplained, `${name} ${r.view} ${r.blend} (${r.model}): unexplained pixels, ON vs OFF ${r.onOff} px, control ${r.offOff} px; `
        + `WORLD-PIX-LIGHT-AT rows name them`).toBe(0);
    }
    const where = result.rows.filter((r) => r.explained > 0).map((r) => `${r.view} ${r.blend}: ${r.explained}`).join('; ');
    expect(explainedSoFar, `explained pixels so far ${explainedSoFar} > S2U_WORLD_LIGHT_MAX ${LIGHT_MAX}; ${name}: ${where || 'none here'}`)
      .toBeLessThanOrEqual(LIGHT_MAX);
  });
}

for (const name of MAPS) {
  test(`world merge: ${name}, the readers -- a moving light, both blends, marks across a seam -- ON as OFF; the fault shown`, async ({ page }) => {
    // Three worlds; per world two moving lights x five places, one two-light view, four marks, five reads each; the
    // red check's six more items on ON; the seams' candidate clips. A few minutes a map in software GL.
    test.setTimeout(30 * 60_000);
    await page.route(/\/__world-merge-readers(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
    await page.goto('/__world-merge-readers?renderer=xbox');
    const result = await page.evaluate(async ({ map }) => {
      const path = '/e2e/worldMergeDiscScene.ts';
      const fixture = await import(/* @vite-ignore */ path) as { compareWorldMergeReaders: (m: string) => Promise<ReadersResult | Skipped> };
      return fixture.compareWorldMergeReaders(map);
    }, { map: name });
    if ('skipped' in result) {
      console.log('WORLD-READERS-PICK', JSON.stringify(result));
      // C99's finding 3: the map's data was not there -- carried to the suite's verdict (`suiteVerdict`), which skips on it.
      writeCover({ map: name, ran: [], missing: SCENARIOS.map((scenario) => ({ scenario, why: `map skipped: ${result.skipped}` })), skipped: result.skipped });
      test.skip(true, `${name}: ${result.skipped}`);
      return;
    }
    for (const p of result.picks) console.log('WORLD-READERS-PICK', JSON.stringify({ map: name, ...p }));
    for (const r of result.rows) console.log(r.arm === 'move' ? 'WORLD-LIGHT-MOVE' : r.arm === 'both' ? 'WORLD-LIGHT-BOTH' : 'WORLD-MARK', JSON.stringify(r));
    for (const m of result.marks) console.log('WORLD-MARK', JSON.stringify(m));
    for (const p of result.pixels) console.log('WORLD-READERS-AT', JSON.stringify(p));
    for (const e of result.extents) console.log('WORLD-EXTENT', JSON.stringify({ map: name, ...e }));
    const beyond = result.rows.reduce((n, r) => n + r.beyond, 0);
    console.log('WORLD-READERS-PICK', JSON.stringify({ map: name, backend: result.backend, items: result.rows.length, marks: result.marks.length, beyond, max: LIGHT_MAX }));
    // ONE set of checks for the four maps and every walked map (`readerChecks`); coverage credited only where they pass,
    // written before the assertion can end the test.
    const problems = readerChecks(name, result);
    writeCover(creditedCover(name, result, problems));
    expect(problems, `${name}: the readers' checks (WORLD-READERS-AT rows name any pixel)`).toEqual([]);
  });
}

/**
 * THE READERS' CHECKS (Codex on 3d74cd8ef6: one function for the four maps and the walk), each failure a line:
 * - the extents: each ON world's min, max, far plane and fog equal to the first OFF world's, and every OFF world's
 *   (OFF AGAIN included) extent equal to the first's;
 * - every pixel bound: ON's pixels beyond OFF AGAIN's control, summed, at most `S2U_WORLD_LIGHT_MAX`;
 * - each mark: kept, tint, `centreFound` and node equal OFF against ON, and the kept triangles and colours in order.
 * Only these -- real mismatches OFF against ON -- fail a map. The red checks decide their own scenario's credit (`coverOf`).
 */
function readerChecks(name: string, result: ReadersResult): string[] {
  const out: string[] = [...extentProblems(name, result.extents)];      // the one extent rule (`./worldMergeExtent`)
  const beyond = result.rows.reduce((n, r) => n + r.beyond, 0);
  if (beyond > LIGHT_MAX) {
    out.push(`${name}: ON's pixels beyond OFF's control ${beyond} > S2U_WORLD_LIGHT_MAX ${LIGHT_MAX}; `
      + result.rows.filter((r) => r.beyond > 0).map((r) => `${r.id} step ${r.step}: ${r.beyond}`).join('; '));
  }
  for (const m of result.marks) {
    const v = (x: MarkRow['on']) => JSON.stringify({ kept: x.kept, tint: x.tint, centreFound: x.centreFound, node: x.node });
    if (v(m.on) !== v(m.off)) out.push(`${name} ${m.id}: ON's mark values ${v(m.on)} are not OFF's ${v(m.off)}`);
    if (!m.same) out.push(`${name} ${m.id}: ON's kept triangles and colours, in order, are not OFF's`);
  }
  // The red checks are NOT here (the first RTX run: one fault that could not bite blocked every scenario of 13 maps). A red
  // check that does not bite leaves ITS scenario untested on that map, said with its figures (`coverOf`); only a real
  // mismatch OFF against ON fails a map.
  return out;
}
/** A map's cover, its scenarios credited only where its checks passed (else every scenario missing, the failures said). */
function creditedCover(name: string, result: ReadersResult, problems: readonly string[]): Cover {
  if (problems.length === 0) return coverOf(name, result);
  return { map: name, ran: [], missing: SCENARIOS.map((scenario) => ({ scenario, why: `the map failed its checks: ${problems.join(' | ')}` })) };
}

// ---- the readers' coverage across the suite (Codex on 0a17926e6b) ----

const UNTESTED_MAX = Math.max(0, Number(process.env['S2U_WORLD_READERS_UNTESTED_MAX'] ?? 0) || 0);
/**
 * Shared through FILES, not memory: a failing test makes Playwright start a fresh worker, which would lose a module
 * variable. Each map's test writes `<project output dir>/world-readers-cover/<map>.json`; Playwright empties the output
 * directory at the start of a run, so a file there is this run's.
 */
const coverDir = (): string => join(test.info().project.outputDir, 'world-readers-cover');
function writeCover(c: Cover): void {
  console.log('WORLD-READERS-COVER', JSON.stringify(c));
  mkdirSync(coverDir(), { recursive: true });
  writeFileSync(join(coverDir(), `${c.map}.json`), JSON.stringify(c));
}

/**
 * The served index's state (`IndexState`: absent, listed, unreadable) as the walk read it BEFORE its cap (Codex's re-read of
 * a974f78839), for the suite's verdict (`suiteVerdict`): one file beside the covers' directory, this run's (the output
 * directory emptied at its start).
 */
const indexFile = (): string => join(test.info().project.outputDir, 'world-readers-index.json');
function writeIndex(index: IndexState): void {
  console.log('WORLD-READERS-WALK', JSON.stringify({ index }));
  mkdirSync(test.info().project.outputDir, { recursive: true });
  writeFileSync(indexFile(), JSON.stringify(index));
}
/** The index's state the walk recorded this run; null where it recorded none (no proof the data was missing). */
const readIndex = (): IndexState | null => (existsSync(indexFile()) ? JSON.parse(readFileSync(indexFile(), 'utf8')) as IndexState : null);

/** Further maps the walk may load after the four (Codex's coverage, the first T4 run: four maps could not build every case). */
// Every served map by default (the first RTX run: 12 maps in 2.8 minutes); the env caps it.
const FURTHER_MAPS_CAP = process.env['S2U_WORLD_READERS_FURTHER_MAPS'] === undefined ? Infinity
  : Math.max(0, Number(process.env['S2U_WORLD_READERS_FURTHER_MAPS']) || 0);
/** The four maps' covers (a map with no file: every scenario missing, said). */
const fourCovers = (): Cover[] => MAPS.map((map) => {
  const file = join(coverDir(), `${map}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Cover
    : { map, ran: [], missing: SCENARIOS.map((scenario) => ({ scenario, why: 'the map\'s readers test wrote no cover this run' })) };
});

test('world merge: the readers walk further maps until every scenario has run, at most the cap', async ({ page }) => {
  // Each further map: three worlds and the readers' items, as a per-map test. The cap bounds it; a few minutes a map.
  test.setTimeout(8 * 60 * 60_000);                                 // reset to the maps to walk once they are listed
  const missing = new Set<Scenario>(SCENARIOS.filter((s) => !fourCovers().some((c) => c.ran.includes(s))));
  console.log('WORLD-READERS-WALK', JSON.stringify({ start: [...missing], cap: FURTHER_MAPS_CAP, order: 'served stems in path order, the four first maps left out' }));
  // The served index is read and recorded BEFORE the cap (Codex's re-read of a974f78839): with the cap at 0 an index
  // listing only maps outside the four is still carried to the suite's verdict, never read as no data; an index that
  // could not be read or parsed is recorded and fails here, said -- never a skip.
  await page.route(/\/__world-merge-readers(?:\?|$)/, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
  await page.goto('/__world-merge-readers?renderer=xbox');
  const index = await page.evaluate(async () => {
    const path = '/e2e/worldMergeDiscScene.ts';
    const fixture = await import(/* @vite-ignore */ path) as { servedIndex: () => Promise<IndexState> };
    return fixture.servedIndex();
  });
  writeIndex(index);
  if (index.state === 'unreadable') throw new Error(`the served index could not be read: ${index.error}`);
  if (missing.size === 0 || FURTHER_MAPS_CAP === 0) return;
  const stems = servedStems(index);
  const further = stems.filter((s) => !(MAPS as readonly string[]).includes(s));
  test.setTimeout(Math.max(1, Math.min(FURTHER_MAPS_CAP, further.length)) * 30 * 60_000);
  console.log('WORLD-READERS-WALK', JSON.stringify({ served: stems.length, further: further.length, cap: Number.isFinite(FURTHER_MAPS_CAP) ? FURTHER_MAPS_CAP : 'all' }));
  const problems: string[] = [];
  let loaded = 0;
  for (const stem of further) {
    if (missing.size === 0 || loaded >= FURTHER_MAPS_CAP) break;
    loaded++;
    const result = await page.evaluate(async ({ map }) => {
      const path = '/e2e/worldMergeDiscScene.ts';
      const fixture = await import(/* @vite-ignore */ path) as { compareWorldMergeReaders: (m: string) => Promise<ReadersResult | Skipped> };
      return fixture.compareWorldMergeReaders(map);
    }, { map: stem });
    if ('skipped' in result) { console.log('WORLD-READERS-WALK', JSON.stringify(result)); continue; }
    // The SAME checks as the four maps (`readerChecks`); a map that fails them is credited nothing and fails the walk.
    const failed = readerChecks(stem, result);
    const cover = creditedCover(stem, result, failed);
    writeCover(cover);
    for (const p of result.picks) console.log('WORLD-READERS-PICK', JSON.stringify({ map: stem, ...p }));
    for (const p of result.pixels) console.log('WORLD-READERS-AT', JSON.stringify(p));
    for (const e of result.extents) console.log('WORLD-EXTENT', JSON.stringify({ map: stem, ...e }));
    const gave = cover.ran.filter((s) => missing.has(s as Scenario));
    for (const s of gave) missing.delete(s as Scenario);
    problems.push(...failed);
    console.log('WORLD-READERS-WALK', JSON.stringify({ map: stem, gave, stillMissing: [...missing], loaded }));
  }
  console.log('WORLD-READERS-WALK', JSON.stringify({ done: true, loaded, cap: FURTHER_MAPS_CAP, stillMissing: [...missing], problems }));
  expect(problems, 'the further maps\' own checks (pixels, marks, red checks)').toEqual([]);
});

test('world merge: the readers cover every scenario across the suite, each red check made where its scenario ran', () => {
  // The four maps' covers, then every further map's the walk wrote (each scenario's row names the map that gave it).
  const further = existsSync(coverDir()) ? readdirSync(coverDir()).filter((f) => f.endsWith('.json') && !(MAPS as readonly string[]).includes(f.replace(/\.json$/, ''))) : [];
  const covers: Cover[] = [...fourCovers(), ...further.map((f) => JSON.parse(readFileSync(join(coverDir(), f), 'utf8')) as Cover)];
  for (const s of SCENARIOS) {
    const by = covers.find((c) => c.ran.includes(s));
    if (by) console.log('WORLD-READERS-COVER', JSON.stringify({ scenario: s, map: by.map }));
  }
  // C99's finding 3 (the offline gate): no map's data at all SKIPS, said; data there with coverage short FAILS (`suiteVerdict`),
  // the served index as the walk read it before its cap among the data, and an unreadable index a failure, said (Codex's
  // re-read of a974f78839).
  const verdict = suiteVerdict(covers, UNTESTED_MAX, readIndex());
  const untested = verdict.untested;
  for (const s of untested) {
    console.log('WORLD-READERS-UNTESTED', JSON.stringify({ scenario: s, why: Object.fromEntries(covers.map((c) => [c.map, c.missing.find((m) => m.scenario === s)?.why ?? 'ran'])) }));
  }
  // WHAT THE DISC CANNOT SHOW, WITH ITS MAXIMUM: per still-missing scenario, the best figure any map offered against the need.
  const withFigures = covers.filter((c) => c.figures);
  for (const s of untested) {
    let row: Record<string, unknown> | null = null;
    if (s === 'mark-bullet-dense-seam' || s === 'fault-dense-seam') {
      const best = withFigures.reduce<Cover | null>((x, c) => (!x || c.figures!.denseCandidates > x.figures!.denseCandidates ? c : x), null);
      row = { scenario: s, best: best ? { map: best.map, run: best.figures!.denseRun, figure: best.figures!.denseCandidates } : null, need: 'more than 32 bullet candidates on a built run\'s seam' };
    } else if (s === 'mark-bullet-layer-gap' || s === 'mark-scorch-layer-gap') {
      const exact = withFigures.filter((c) => c.figures!.layerGap?.['exact'] === true);
      const best = exact.reduce<Cover | null>((x, c) => (!x || Number(c.figures!.layerGap!['gap']) < Number(x.figures!.layerGap!['gap']) ? c : x), null);
      row = { scenario: s, best: best ? { map: best.map, figure: best.figures!.layerGap } : null, need: 'a true layer-gap pair (within 0.05) where OFF keeps a triangle of each packet' };
    } else if (s === 'both-blends-coplanar') {
      const ties = withFigures.filter((c) => c.figures!.bothTie).map((c) => ({ map: c.map, tie: c.figures!.bothTie as { tied: number } }));
      const best = ties.reduce<{ map: string; tie: { tied: number } } | null>((x, c) => (!x || c.tie.tied > x.tie.tied ? c : x), null);
      row = { scenario: s, best, need: '16 pixels tied to the bit inside A, both overlays drawn every read, in both arms' };
    } else row = { scenario: s, best: null, need: 'see WORLD-READERS-UNTESTED' };
    console.log('WORLD-READERS-DISC-MAX', JSON.stringify(row));
  }
  console.log('WORLD-READERS-COVER', JSON.stringify({ suite: true, ran: SCENARIOS.filter((s) => !untested.includes(s)), untested, nearest: covers.filter((c) => c.ran.includes('both-blends-nearest')).map((c) => c.map), max: UNTESTED_MAX, verdict: verdict.verdict, why: verdict.why || undefined }));
  if (verdict.verdict === 'skip') {
    test.skip(true, verdict.why);
    return;
  }
  expect(verdict.verdict, `scenarios no map ran: ${untested.join(', ') || 'none'} (WORLD-READERS-UNTESTED rows say why)${verdict.why ? `; ${verdict.why}` : ''}`).toBe('pass');
});
