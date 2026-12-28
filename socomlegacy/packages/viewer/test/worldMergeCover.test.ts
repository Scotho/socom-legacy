import { describe, expect, it } from 'vitest';
import { coverOf, indexStateOf, mapOpening, SCENARIOS, servedStems, suiteVerdict, type Cover, type IndexState, type Scenario } from '../e2e/worldMergeCover';
import type { ReaderRow, ReadersResult } from '../e2e/worldMergeDiscScene';

/**
 * XBOX-PERF piece 5, the readers' coverage (a test instrument; `e2e/worldMergeCover.ts` `coverOf`). The review's C24
 * second finding: `fault-move` -- the moving light's red check -- was credited on moved pixels alone, with no check that
 * the moving light's pair was members of one BUILT ON run (`checks.on.run`), the check `move-additive` and `move-lerped`
 * already make. A fault that "moved pixels" over a pair the builder drew apart proves nothing of the run's readers.
 */

const row = (id: string, step: number, fault: number | null, run: boolean): ReaderRow => ({
  map: 'SYN', id, arm: 'move', step, prop: 1, model: 'crate', packets: [0, 1], detail: {},
  offOff: 0, onOff: 0, beyond: 0, fault,
  checks: { off: { firstDrew: true }, on: { firstDrew: true, ...(run ? { run: { prop: 1, packets: [0, 1] } } : {}) } },
});
const moves = (run: boolean): ReaderRow[] => ['move add', 'move mix'].flatMap((id) => [0, 1, 2, 3, 4].map((s) => row(id, s, 5, run)));
const result = (rows: ReaderRow[]): ReadersResult => ({ map: 'SYN', backend: 'test', picks: [], rows, marks: [], pixels: [], extents: [] });

describe("the readers' coverage: the moving light's red check (C24, second finding)", () => {
  it('fault-move is credited where the fault moved pixels over a built ON run', () => {
    const c = coverOf('SYN', result(moves(true)));
    expect(c.ran).toContain('fault-move');
    expect(c.ran).toContain('move-additive');
    expect(c.ran).toContain('move-lerped');
  });

  it('fault-move is NOT credited where the moving pair is no built ON run, however many pixels the fault moved', () => {
    const c = coverOf('SYN', result(moves(false)));
    expect(c.ran).not.toContain('move-additive');
    expect(c.ran).not.toContain('fault-move');
    expect(c.missing.find((m) => m.scenario === 'fault-move')?.why).toMatch(/built ON run/);
  });

  it('fault-move is NOT credited where one blend of the two moved over a pair drawn apart', () => {
    const rows = [...moves(true).filter((x) => x.id === 'move add'), ...moves(false).filter((x) => x.id === 'move mix')];
    const c = coverOf('SYN', result(rows));
    expect(c.ran).toContain('move-additive');
    expect(c.ran).not.toContain('move-lerped');
    expect(c.ran).not.toContain('fault-move');
  });

  it('fault-move is NOT credited where the fault moved no pixel, or was not injected', () => {
    expect(coverOf('SYN', result(moves(true).map((x) => ({ ...x, fault: 0 })))).ran).not.toContain('fault-move');
    expect(coverOf('SYN', result(moves(true).map((x) => ({ ...x, fault: null })))).ran).not.toContain('fault-move');
  });
});

/**
 * Codex on 933d70cc14 (C99, finding 3): the offline gate. With no served maps the map cases recorded skips, the walk found
 * nothing, and the suite's last assertion failed on all nine scenarios. The skipped map's cover now carries why
 * (`Cover.skipped`), and the suite's decision is `suiteVerdict`: no map's data at all, SKIP, said; data there and coverage
 * short, FAIL, as before; every scenario run (within the bound), PASS.
 */
/** The served index as the walk records it (`IndexState`): listing these stems' `RUN/<stem>.ZDB` (none: listing nothing). */
const listed = (...stems: string[]): IndexState => ({ state: 'listed', paths: stems.map((s) => `RUN/${s}.ZDB`) });

describe("the readers' suite verdict: no data skips, short coverage fails (C99, finding 3)", () => {
  const MAPS = ['MP2', 'MP6', 'MP71', 'MP72'];
  const skipped = (map: string): Cover => ({ map, ran: [], missing: SCENARIOS.map((scenario) => ({ scenario, why: 'map skipped: not served' })), skipped: 'not served' });
  const ran = (map: string, scenarios: readonly Scenario[]): Cover => ({ map, ran: [...scenarios], missing: SCENARIOS.filter((s) => !scenarios.includes(s)).map((scenario) => ({ scenario, why: 'not here' })) });

  it('no data: every map skipped, the served index listing no map, nothing walked -- skip, with why', () => {
    const v = suiteVerdict(MAPS.map(skipped), 0, listed());
    expect(v.verdict).toBe('skip');
    expect(v.untested).toEqual([...SCENARIOS]);
    expect(v.why).toMatch(/not served/);
  });

  it('data present, coverage short: fail -- one map with data is enough to judge', () => {
    expect(suiteVerdict([ran('MP2', ['move-additive']), ...MAPS.slice(1).map(skipped)], 0, listed('MP2')).verdict).toBe('fail');
    // A map that wrote no cover this run is no proof the data was missing: judged, not skipped.
    const unwritten: Cover = { map: 'MP2', ran: [], missing: SCENARIOS.map((scenario) => ({ scenario, why: "the map's readers test wrote no cover this run" })) };
    expect(suiteVerdict([unwritten, ...MAPS.slice(1).map(skipped)], 0, listed('MP2')).verdict).toBe('fail');
    expect(suiteVerdict([], 0, listed()).verdict, 'no cover at all').toBe('fail');
  });

  it('full coverage: pass, the skipped maps beside it notwithstanding; the bound admits that many untested', () => {
    expect(suiteVerdict([ran('MP2', SCENARIOS), ...MAPS.slice(1).map(skipped)], 0, listed('MP2'))).toEqual({ verdict: 'pass', untested: [], why: '' });
    const short = SCENARIOS.slice(0, SCENARIOS.length - 2);
    expect(suiteVerdict([ran('MP6', short)], 2, listed('MP6')).verdict).toBe('pass');
    expect(suiteVerdict([ran('MP6', short)], 1, listed('MP6')).verdict).toBe('fail');
  });
});

/**
 * Codex's re-read of C99's cure a974f78839 (#3, not closed): the walk returned BEFORE reading the served index where its
 * cap (`S2U_WORLD_READERS_FURTHER_MAPS`) was 0, so an index listing only a map outside the four left four skipped covers and
 * the suite SKIPPED with all nine scenarios missing, though data was served. The walk now reads the index before its cap
 * and records it; `suiteVerdict` takes it (null where the walk recorded none this run).
 */
describe("the readers' suite verdict: the served index's maps carried before the walk's cap (Codex on a974f78839)", () => {
  const MAPS = ['MP2', 'MP6', 'MP71', 'MP72'];
  const skipped = (map: string): Cover => ({ map, ran: [], missing: SCENARIOS.map((scenario) => ({ scenario, why: `map skipped: no served RUN/${map}.ZDB` })), skipped: `no served RUN/${map}.ZDB in /maps/index.json` });

  it('the index lists only a map outside the four, the cap 0: every map skipped, nothing walked -- FAIL, naming the served map', () => {
    const v = suiteVerdict(MAPS.map(skipped), 0, listed('MP99'));
    expect(v.verdict).toBe('fail');
    expect(v.untested).toEqual([...SCENARIOS]);
    expect(v.why).toMatch(/MP99/);
    expect(v.why).toMatch(/S2U_WORLD_READERS_FURTHER_MAPS/);
  });

  it("the index's maps not recorded this run (the walk read nothing): no proof the data was missing -- FAIL, said", () => {
    const v = suiteVerdict(MAPS.map(skipped), 0, null);
    expect(v.verdict).toBe('fail');
    expect(v.why).toMatch(/not recorded/);
  });

  it('the index listing no map at all: every map skipped -- SKIP, the index said', () => {
    const v = suiteVerdict(MAPS.map(skipped), 0, listed());
    expect(v.verdict).toBe('skip');
    expect(v.why).toMatch(/lists no map/);
  });

  it("a cover that ran beside the served index's maps: judged on coverage, as before", () => {
    const all: Cover = { map: 'MP99', ran: [...SCENARIOS], missing: [] };
    expect(suiteVerdict([...MAPS.map(skipped), all], 0, listed('MP99')).verdict).toBe('pass');
  });
});

/**
 * Codex's re-read of a974f78839 (NEW): a served index of malformed JSON was read as absence -- `servedMapStems` caught every
 * error into `[]`, `openBench` turned a parse error into `skipped`, and the suite accepted four skips. The index now has
 * three states (`indexStateOf`, one read for the benches and the walk): ABSENT only on a 404; LISTED where it was fetched and
 * parsed (listing nothing is a confirmed absence of maps); UNREADABLE on anything else -- another status, a read that threw,
 * malformed JSON, a shape the reader (`@s2u/archive` `parseServedIndex`) refuses. An unreadable index is never a skip: a
 * bench throws it (`mapOpening`) and the suite fails, saying the error (`suiteVerdict`).
 */
describe("the served index's three states: a read or parse failure is never absence (Codex on a974f78839, new)", () => {
  const MAPS = ['MP2', 'MP6', 'MP71', 'MP72'];
  const skipped = (map: string): Cover => ({ map, ran: [], missing: SCENARIOS.map((scenario) => ({ scenario, why: 'map skipped' })), skipped: 'no served index' });
  const index = (maps: string[]): string => JSON.stringify({ maps: maps.map((stem) => ({ archive: stem, path: `RUN/${stem}.ZDB`, name: stem })), common: [] });

  it('ABSENT: a 404 -- no served tree, said', () => {
    const s = indexStateOf({ status: 404, body: '' });
    expect(s.state).toBe('absent');
    expect(s.state === 'absent' && s.why).toMatch(/404/);
    expect(servedStems(s)).toEqual([]);
  });

  it('LISTED: fetched and parsed -- its maps by path and by stem (sorted); listing nothing is listed, empty', () => {
    const s = indexStateOf({ status: 200, body: index(['MP99', 'MP2']) });
    expect(s).toEqual({ state: 'listed', paths: ['RUN/MP99.ZDB', 'RUN/MP2.ZDB'] });
    expect(servedStems(s)).toEqual(['MP2', 'MP99']);
    expect(indexStateOf({ status: 200, body: index([]) })).toEqual({ state: 'listed', paths: [] });
    // The older index forms the reader accepts (an array of paths) are listed too.
    expect(servedStems(indexStateOf({ status: 200, body: JSON.stringify(['RUN/MP6.ZDB']) }))).toEqual(['MP6']);
  });

  it('UNREADABLE: malformed JSON, a shape the reader refuses, a page of HTML, another status, a read that threw -- each said', () => {
    const malformed = indexStateOf({ status: 200, body: '{"maps": [' });
    expect(malformed.state).toBe('unreadable');
    expect(malformed.state === 'unreadable' && malformed.error).toMatch(/\/maps\/index\.json/);
    const shape = indexStateOf({ status: 200, body: '{"rooms": []}' });
    expect(shape.state === 'unreadable' && shape.error).toMatch(/neither a list of maps/);
    expect(indexStateOf({ status: 200, body: '<!doctype html><html></html>' }).state, 'a 200 of HTML is no index, and no absence').toBe('unreadable');
    const status = indexStateOf({ status: 500, body: '' });
    expect(status.state === 'unreadable' && status.error).toMatch(/HTTP 500/);
    const threw = indexStateOf({ error: 'TypeError: Failed to fetch' });
    expect(threw.state === 'unreadable' && threw.error).toMatch(/Failed to fetch/);
    expect(servedStems(malformed)).toEqual([]);
  });

  it("a bench's opening: served opens, absence skips (said), an unreadable index THROWS -- never a skip", () => {
    expect(mapOpening(listed('MP2', 'MP6'), 'MP2')).toEqual({ file: 'RUN/MP2.ZDB' });
    expect(mapOpening(listed('MP99'), 'MP2')).toEqual({ skipped: 'no served RUN/MP2.ZDB in /maps/index.json' });
    const absent = mapOpening(indexStateOf({ status: 404, body: '' }), 'MP2');
    expect('skipped' in absent && absent.skipped).toMatch(/404/);
    expect(() => mapOpening(indexStateOf({ status: 200, body: '{"maps": [' }), 'MP2')).toThrow(/could not be read/);
  });

  it("the suite: an unreadable index FAILS, saying the error, though every map's cover skipped", () => {
    const v = suiteVerdict(MAPS.map(skipped), 0, indexStateOf({ status: 200, body: '{"maps": [' }));
    expect(v.verdict).toBe('fail');
    expect(v.why).toMatch(/could not be read/);
    expect(v.why).toMatch(/\/maps\/index\.json/);
  });

  it('the suite: a 404 with every map skipped SKIPS, the 404 said; a listed index of maps no one ran FAILS', () => {
    const absent = suiteVerdict(MAPS.map(skipped), 0, indexStateOf({ status: 404, body: '' }));
    expect(absent.verdict).toBe('skip');
    expect(absent.why).toMatch(/404/);
    expect(suiteVerdict(MAPS.map(skipped), 0, indexStateOf({ status: 200, body: index(['MP99']) })).verdict).toBe('fail');
  });
});
