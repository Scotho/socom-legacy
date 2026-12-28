import { parseServedIndex } from '@s2u/archive';
import type { MarkRow, ReadersResult } from './worldMergeDiscScene';

/**
 * XBOX-PERF piece 5 (product track: a test instrument). The readers' coverage, credited per map (`coverOf`): which of
 * `SCENARIOS` a map's compared frames RAN, each red check credited only where it bit on a built ON run. Pure -- no
 * Playwright, no page -- so `test/worldMergeCover.test.ts` holds its rules; `./worldMergeLight.spec.ts` writes and reads
 * the covers.
 */

/**
 * The scenarios the readers' arm must cover across the suite, each on at least one map with a compared frame (not merely
 * picked). `both-blends-nearest` is recorded where the nearest case stands in for a missing coplanar pair: it does NOT
 * satisfy `both-blends-coplanar`, and is not itself required.
 */
export const SCENARIOS = [
  'move-additive', 'move-lerped', 'both-blends-coplanar', 'mark-bullet-dense-seam', 'mark-scorch-dense-seam',
  'mark-bullet-layer-gap', 'mark-scorch-layer-gap', 'fault-move', 'fault-dense-seam',
] as const;
export type Scenario = (typeof SCENARIOS)[number] | 'both-blends-nearest';
export interface Cover {
  map: string; ran: Scenario[]; missing: { scenario: Scenario; why: string }[];
  /** The figures the map offers each hard scenario (`WORLD-READERS-DISC-MAX`). */
  figures?: { denseCandidates: number; denseRun: unknown; layerGap: Record<string, unknown> | null; bothTie: unknown };
  /** Set where the map's data was not there to run (the scene's `Skipped`: why): the unavailable-data state, carried. */
  skipped?: string;
}

/** The suite's decision over every map's cover (`suiteVerdict`): what it is, the scenarios no map ran, and why a skip. */
export interface SuiteVerdict { verdict: 'skip' | 'fail' | 'pass'; untested: Scenario[]; why: string }

// ---- the served index (Codex's re-read of a974f78839, new: a malformed index was read as absence) ----

/** The served tree's index, as the benches' `HttpAssetSource('/maps')` names it (`maps()`: `<base>/index.json`). */
export const SERVED_INDEX = '/maps/index.json';
/** What one read of the served index answered: its status and body, or the error the read threw (`String(e)`). */
export type IndexAnswer = { status: number; body: string } | { error: string };
/**
 * The served index's three states (`indexStateOf`):
 * - `absent`: a 404 -- no served tree (a confirmed absence);
 * - `listed`: fetched and parsed by the reader (`@s2u/archive` `parseServedIndex`), its maps' paths; listing none is a
 *   confirmed absence of maps;
 * - `unreadable`: anything else -- another status, a read that threw, a body that is not JSON (a page of HTML too), a shape
 *   the reader refuses. NEVER an absence: a bench throws it (`mapOpening`) and the suite fails on it (`suiteVerdict`).
 */
export type IndexState =
  | { state: 'absent'; why: string }
  | { state: 'listed'; paths: string[] }
  | { state: 'unreadable'; error: string };

/** The served index's state from what one read of it answered (pure; the scene's `servedIndex` makes the read). */
export function indexStateOf(answer: IndexAnswer, url: string = SERVED_INDEX): IndexState {
  if ('error' in answer) return { state: 'unreadable', error: `${url}: the read failed: ${answer.error}` };
  if (answer.status === 404) return { state: 'absent', why: `no served index (${url}: HTTP 404)` };
  if (answer.status < 200 || answer.status > 299) return { state: 'unreadable', error: `${url}: HTTP ${answer.status}` };
  try {
    return { state: 'listed', paths: parseServedIndex(JSON.parse(answer.body)).maps.map((m) => m.path) };
  } catch (e) {
    return { state: 'unreadable', error: `${url}: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}` };
  }
}

/** The stems of the `RUN/<stem>.ZDB` maps a listed index names, sorted (the walk's order); none in any other state. */
export function servedStems(index: IndexState): string[] {
  if (index.state !== 'listed') return [];
  return index.paths.map((p) => /^RUN\/(.+)\.ZDB$/i.exec(p)?.[1]).filter((s): s is string => !!s).sort();
}

/**
 * A bench's opening of map `name` from the served index's state: its file where the index lists it; a skip, said, where
 * the index is absent or does not list it; and where the index is UNREADABLE a throw, never a skip (Codex's re-read of
 * a974f78839: `openBench` turned a parse error into `skipped`).
 */
export function mapOpening(index: IndexState, name: string): { file: string } | { skipped: string } {
  const file = `RUN/${name}.ZDB`;
  if (index.state === 'unreadable') throw new Error(`the served index could not be read, so ${file} is neither served nor absent: ${index.error}`);
  if (index.state === 'absent') return { skipped: index.why };
  return index.paths.includes(file) ? { file } : { skipped: `no served ${file} in ${SERVED_INDEX}` };
}

/**
 * The readers' suite verdict over every map's cover (the four maps', then the walk's), Codex on 933d70cc14 (C99, finding
 * 3, the offline gate): with no served maps every map's case recorded a skip, the walk found nothing, and the suite failed
 * on all nine scenarios. `index` is the served index's state as the walk read it BEFORE its cap (Codex's re-read of
 * a974f78839: the walk returned before reading the index where `S2U_WORLD_READERS_FURTHER_MAPS` was 0, so an index listing
 * only a map outside the four left four skips and the suite skipped though data was served); null where the walk recorded
 * none this run. Now:
 * - FAIL where the index was unreadable (a read or parse failure, never an absence: the error said);
 * - SKIP only where no map's data was there at all: at least one cover, every one `skipped` (its why said), AND the
 *   index absent (a 404) or listing no map;
 * - FAIL where every cover skipped but the index lists maps no one ran (data served, untested: the stems said), or the
 *   index was not recorded (no proof the data was missing);
 * - FAIL where some map's data was there and more scenarios than `untestedMax` ran on none (a map that wrote no cover
 *   this run is no proof the data was missing: it is judged);
 * - PASS otherwise.
 */
export function suiteVerdict(covers: readonly Cover[], untestedMax: number, index: IndexState | null): SuiteVerdict {
  const untested = SCENARIOS.filter((s) => !covers.some((c) => c.ran.includes(s)));
  if (index?.state === 'unreadable') return { verdict: 'fail', untested, why: `the served index could not be read: ${index.error}` };
  if (covers.length > 0 && covers.every((c) => c.skipped !== undefined)) {
    const skips = covers.map((c) => `${c.map}: ${c.skipped}`).join('; ');
    if (index === null) {
      return { verdict: 'fail', untested, why: `every map skipped (${skips}), and the served index was not recorded this run (the walk did not read it): no proof the data was missing` };
    }
    const served = servedStems(index);
    if (served.length > 0) {
      return { verdict: 'fail', untested, why: `the served index lists ${served.length} map(s) (${served.join(', ')}) but no map's readers ran: every cover skipped (${skips}), `
        + 'and the walk tested none of them (its cap is S2U_WORLD_READERS_FURTHER_MAPS)' };
    }
    return { verdict: 'skip', untested, why: `no map's data to run: ${index.state === 'absent' ? index.why : 'the served index lists no map'}; ${skips}` };
  }
  return { verdict: untested.length > untestedMax ? 'fail' : 'pass', untested, why: '' };
}

/**
 * Whether OFF kept, by provenance, a triangle of EACH of the seam's two packets (`m.packets`), read off the whole run's
 * per-packet counts (a source two packets hold identically counted for none).
 */
export function seamKept(m: MarkRow): boolean {
  return m.packets.every((packet) => (m.byPacketOff.find((p) => p.packet === packet)?.kept ?? 0) > 0);
}

/** What one map RAN: an item counts only with a compared frame (a row), the dense bullet only over 32 candidates. */
export function coverOf(map: string, r: ReadersResult): Cover {
  const ran: Scenario[] = [], missing: Cover['missing'] = [];
  const pick = (k: string): Record<string, unknown> | undefined => r.picks.find((p) => p['pick'] === k);
  const pickWhy = (k: string): string => String(pick(k)?.['none'] ?? 'not picked');
  const rowsOf = (id: string) => r.rows.filter((x) => x.id === id);
  const markOf = (id: string) => r.marks.find((m) => m.id === id);
  const need = (scenario: Scenario, ok: boolean, why: string): void => { if (ok) ran.push(scenario); else missing.push({ scenario, why }); };
  /** The ON arm's built run for the row's pair (`builtRunOf`, Codex on 849928a93c): both packets members of ONE run. */
  const builtRun = (row: ReadersResult['rows'][number] | undefined): boolean => !!row?.checks.on?.['run'];

  // Moving light (Codex on b3adb5f862): the admitted packet's overlay of that blend DRAWN (three's `onBeforeRender`) in
  // every read of the first step's compared frame, in both arms.
  const moveDrew = (id: string): { ok: boolean; why: string } => {
    const first = rowsOf(id).find((x) => x.step === 0);
    if (!first) return { ok: false, why: `move: ${pickWhy('move')}` };
    if (!builtRun(first)) return { ok: false, why: 'the pair is not members of one built ON run (the builder drew them apart)' };
    if (!(first.checks.off?.['firstDrew'] === true && first.checks.on?.['firstDrew'] === true)) {
      return { ok: false, why: `packet A's overlay not drawn every read at the start: OFF ${JSON.stringify(first.checks.off?.['drawn'])}, ON ${JSON.stringify(first.checks.on?.['drawn'])}` };
    }
    // Credited only where its own red check bit: the injected fault moved pixels across this blend's steps.
    const steps = rowsOf(id);
    const faulted = steps.reduce((n, x) => n + (x.fault ?? 0), 0);
    if (!steps.every((x) => x.fault !== null) || faulted <= 0) {
      return { ok: false, why: `its red check did not bite: the injected fault moved ${faulted} px (B's own pixels from the view: ${JSON.stringify(first.detail['bPixels'] ?? null)})` };
    }
    return { ok: true, why: '' };
  };
  const mAdd = moveDrew('move add'), mMix = moveDrew('move mix');
  need('move-additive', mAdd.ok, mAdd.why);
  need('move-lerped', mMix.ok, mMix.why);
  // Both blends (Codex on 598fba42d0, b3adb5f862): only a pair shown to TIE IN DEPTH to the bit at covered pixels of the
  // view (`depthTie`, at least `tieMin` of them) counts, and only where both arms DREW each packet's additive and lerped
  // overlay in every read. A geometric pick that does not tie records `both-blends-nearest`.
  const both = rowsOf('both')[0];
  // The tie counts only inside A's own coverage, with no white pixel outside it (`tiedOutsideA` 0).
  const tie = both?.checks.off?.['tie'] as { tied: number; cover: number; tiedOutsideA: number } | null | undefined;
  const tieMin = Number(both?.checks.off?.['tieMin'] ?? Infinity);
  const tied = both?.detail['coplanar'] === true && !!tie && tie.tied >= tieMin && tie.tiedOutsideA === 0;
  const allDrawn = (side: Record<string, unknown> | null | undefined): boolean => side?.['all'] === true;
  if (both && !tied) ran.push('both-blends-nearest');
  need('both-blends-coplanar', !!both && builtRun(both) && tied && allDrawn(both.checks.off) && allDrawn(both.checks.on),
    !both ? `coplanar: ${pickWhy('coplanar')}` : !builtRun(both) ? 'the pair is not members of one built ON run'
      : both.detail['coplanar'] !== true ? `only the nearest case: ${pickWhy('coplanar')}`
        : !tied ? `no depth tie at the view: ${JSON.stringify(tie ?? null)} (need ${tieMin} pixels)`
          : `a packet's overlays not drawn every read: OFF ${JSON.stringify(both.checks.off?.['drawn'])}, ON ${JSON.stringify(both.checks.on?.['drawn'])}`);
  // Marks (Codex on 598fba42d0, b3adb5f862, 849928a93c): counted only where the seam's pair is members of one BUILT ON run
  // and OFF kept, BY PROVENANCE (each kept source held by exactly one draw of the whole world), a triangle of EACH packet.
  const ofBoth = (m: MarkRow | undefined): boolean => !!m && seamKept(m) && builtRun(rowsOf(m.id)[0]);
  const keptWhy = (m: MarkRow | undefined, otherwise: string): string => m ? `OFF kept by packet ${JSON.stringify(m.byPacketOff)}` : otherwise;
  const denseBullet = markOf('mark dense bullet'), denseScorch = markOf('mark dense scorch');
  need('mark-bullet-dense-seam', !!denseBullet && denseBullet.off.candidates > 32 && ofBoth(denseBullet) && denseBullet.faultSameSet === false,
    !denseBullet ? `dense seam: ${pickWhy('dense seam bullet')}` : denseBullet.off.candidates <= 32
      ? `the densest seam gave ${denseBullet.off.candidates} candidates, not more than 32`
      : !ofBoth(denseBullet) ? keptWhy(denseBullet, '') : 'its red check did not bite: with the run walked as one mesh the bullet kept the same SET');
  need('mark-scorch-dense-seam', ofBoth(denseScorch), keptWhy(denseScorch, `dense seam: ${pickWhy('dense seam scorch')}`));
  // Layer gap (Codex on 4b7f6c874e: each mark its own seam): the mark's own seam must be a true layer-gap pair.
  const gapExact = (id: string): boolean => rowsOf(id)[0]?.detail['exact'] === true;
  const gapBullet = markOf('mark layer gap bullet'), gapScorch = markOf('mark layer gap scorch');
  const gapWhy = (id: string, m: MarkRow | undefined): string => !m ? `layer gap: ${pickWhy(`layer gap seam ${id.endsWith('bullet') ? 'bullet' : 'scorch'}`)}`
    : !gapExact(id) ? 'the nearest case, no true layer-gap seam on this map' : keptWhy(m, '');
  need('mark-bullet-layer-gap', gapExact('mark layer gap bullet') && ofBoth(gapBullet), gapWhy('mark layer gap bullet', gapBullet));
  need('mark-scorch-layer-gap', gapExact('mark layer gap scorch') && ofBoth(gapScorch), gapWhy('mark layer gap scorch', gapScorch));
  const move = r.rows.filter((x) => x.arm === 'move');
  // C24 (its second finding): the fault's moved pixels are credited only where EVERY moving light's pair is members of one
  // BUILT ON run (`builtRun` on its first step, as `moveDrew` asks) -- over a pair the builder drew apart, pixels the fault
  // moved say nothing of the run's readers.
  const moveIds = [...new Set(move.map((x) => x.id))];
  const apart = moveIds.filter((id) => !builtRun(rowsOf(id).find((x) => x.step === 0)));
  need('fault-move', move.length > 0 && apart.length === 0 && move.every((x) => x.fault !== null) && move.reduce((n, x) => n + (x.fault ?? 0), 0) > 0,
    move.length === 0 ? 'no moving light ran'
      : apart.length > 0 ? `the pair of ${apart.join(', ')} is not members of one built ON run (the builder drew them apart)`
        : move.some((x) => x.fault === null) ? 'the fault was not injected' : 'the injected fault moved no pixel');
  need('fault-dense-seam', !!denseBullet && denseBullet.off.candidates > 32 && ofBoth(denseBullet) && denseBullet.faultSameSet === false,
    !denseBullet ? 'no dense-seam bullet ran' : denseBullet.off.candidates <= 32 ? `the dense seam's ${denseBullet.off.candidates} candidates are not over 32`
      : !ofBoth(denseBullet) ? `the seam's two packets not both kept: ${JSON.stringify(denseBullet.byPacketOff)}`
        : denseBullet.faultSameSet === null ? 'the fault was not injected' : 'the injected fault kept the same set');
  // THE DISC'S FIGURES, for `WORLD-READERS-DISC-MAX`: the most bullet candidates of any built seam, the least true layer
  // gap with its kept counts, the best depth tie.
  const gapPick = pick('layer gap seam bullet');
  const figures: Cover['figures'] = {
    denseCandidates: Number(pick('dense seam bullet')?.['densest'] ?? -1), denseRun: pick('dense seam bullet')?.['prop'] ?? null,
    layerGap: gapPick ? { gap: gapPick['gap'] ?? null, exact: gapPick['exact'] ?? null, keptOff: gapBullet?.byPacketOff ?? null } : null,
    bothTie: tie ?? null,
  };
  return { map, ran, missing, figures };
}
