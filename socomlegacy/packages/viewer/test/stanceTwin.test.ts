// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { adoptionSplits, boundOf, boundViolations, failing, generate, lasting, roomKey, runTwin, shrink, splits, TWIN_EDGE_YAW, TWIN_TAIL_TICKS, TWIN_WEIGHTS, TWIN_WEIGHTS_AIMED, TWIN_WEIGHTS_REPORT, wayOfRun, type PressVia, type TwinCase, type TwinRun, type Way } from './support/stanceTwin';
import type { PinnedCase } from './stanceTwin.cases';
import { AGREE_CASES, BOUND_CASES, KNOWN_WAYS, TWIN_CASES } from './stanceTwin.cases';
import { turn } from './support/equalInTurns';

// These tests run back to back and hold their worker; vitest gives up on a worker silent for 60 s (issue #1108, LATER
// 3111 and 3000). One turn of the event loop before each test: nothing a test reads or asserts changes.
beforeEach(() => turn());

/**
 * lane-stance, PART 1 (PRODUCT TRACK: tests only, no original): the stance twin -- the page's real `WalkMode` and
 * `NetClient` against the real `Room` on a synthetic map with a wall's end (`./support/stanceTwin`). The page's stance
 * after each command it sent is compared with the room's after the same command, read off the room's own mover; a split
 * that outlasts every transient the link can make (`TWIN_LASTING_TICKS`) is a fault.
 *
 * The harness's own acceptance (the brief): on the release branch's sources (`agent/next` ccfd3af369) the fixed seeds
 * rediscover the five known ways -- the yaw split at a wall's end, a respawn, a rebind or resume, a rewind between a press
 * and its tick, the round screens -- each pinned (`./stanceTwin.cases`) as a named `it.fails` case shrunk from its seed's
 * own generated ops. Discovery is opt-in (`STANCE_TWIN_DISCOVER=1`, with `STANCE_TWIN_FROM` and `STANCE_TWIN_N`): it
 * runs the seeds, shrinks each failing one and prints a `PIN` line to paste into the cases file.
 */

const T = 120_000;

describe('the stance twin harness itself', () => {
  it('a quiet run: the room and the page agree on every command compared, and the oracle logs each command the room ran', async () => {
    const r = await runTwin({ seed: 1, ticks: 60, ops: [] });
    expect(r.samples.length).toBeGreaterThan(150);
    expect(splits(r)).toEqual([]);
    const compared = r.samples.filter((s) => r.room.has(roomKey(s.seat, s.taps))).length;
    expect(compared, 'the page\'s commands the room ran and logged').toBeGreaterThan(150);
  }, T);

  it('a crouch, a prone and a stand with no turn, away from the wall\'s edge, at link delays 4 and 6: no split (the bar is not over-strict)', async () => {
    const c: TwinCase = { seed: 2, ticks: 200, up: 4, down: 6, ops: [
      { at: 10, op: { t: 'flick', yaw: 90 } },
      { at: 40, op: { t: 'press', via: 'pad' } },
      { at: 90, op: { t: 'press', via: 'proneBind' } },
      { at: 150, op: { t: 'press', via: 'pad' } },
    ] };
    const r = await runTwin(c);
    expect(lasting(r)).toBeNull();
    expect(r.samples.some((s) => s.stance === 'crouch'), 'the crouch was taken').toBe(true);
  }, T);

  it('deterministic: one case run twice gives the same samples and the same room log', async () => {
    const c = generate(11);
    const a = await runTwin(c), b = await runTwin(c);
    expect(b.samples).toEqual(a.samples);
    expect([...b.room]).toEqual([...a.room]);
  }, T);

  it('the classifier names a split by what the page heard just before it', () => {
    const run = (events: TwinRun['events'], ops: TwinCase['ops'] = []): TwinRun => ({ case: { seed: 0, ticks: 1, ops }, samples: [], room: new Map(), lost: new Set(), events, reports: [], outcomes: [], adopting: true, reruns: [] });
    const split = { from: 100, to: 300, length: 201, page: 'crouch', room: 'stand', taps: 500 };
    expect(wayOfRun(run([{ tick: 95, what: 'rebind to b' }]), split)).toBe('rebind');
    expect(wayOfRun(run([{ tick: 70, what: 'drop' }]), split)).toBe('resume');
    expect(wayOfRun(run([{ tick: 98, what: 'spawn after 480' }]), split)).toBe('respawn');
    expect(wayOfRun(run([{ tick: 40, what: 'roundOver' }]), split)).toBe('round');
    expect(wayOfRun(run([{ tick: 40, what: 'roundOver' }, { tick: 60, what: 'roundStart' }]), split)).toBe('other');
    expect(wayOfRun(run([{ tick: 99, what: 'knock after 490' }]), split)).toBe('rewind');
    expect(wayOfRun(run([], [{ at: 90, op: { t: 'press', via: 'pad' } }]), split)).toBe('yaw');
  });
});

const weightsOf = (pin: PinnedCase) => (pin.gen === 'aimed' ? TWIN_WEIGHTS_AIMED : TWIN_WEIGHTS);
const pinFor = (group: readonly Way[]): PinnedCase | undefined => TWIN_CASES.find((p) => group.includes(p.way));

/**
 * The probes -- the only hand-written cases of the acceptance (the coordinator's order, 2026-12-15): each shows one known
 * way splitting the page from the real room on the release branch's behaviour (no report heard), so the harness can see
 * it at all; the generator must then find it from a seed, and only seed-born cases are pinned.
 */
describe('the probes (hand-written): the harness sees each known way on the release branch\'s behaviour (no report heard)', () => {
  it('the yaw at the wall\'s end: the hub reviewer\'s sweep -- 25 start yaws from EDGE - 16.5 by 0.25, a turn at 90 degrees a second on 1/30 s frames, the press acting four frames into it -- parts page and room for some', async () => {
    const parted: Record<string, number> = {};
    for (const via of ['touchTap', 'pad', 'proneBind'] as PressVia[]) {
      parted[via] = 0;
      for (let i = 0; i < 25; i++) {
        const c: TwinCase = { seed: 100 + i, ticks: 60, ops: [
          { at: 0, op: { t: 'frames', ticks: 2 } }, { at: 0, op: { t: 'flick', yaw: TWIN_EDGE_YAW - 16.5 + 0.25 * i } },
          // The reviewer's rig acted the press four 1/30 s frames into the turn (a tap at its release after four frames, the
          // Prone bind after four frames): here, the act at tick 38 (a tap pressed at 36, released at 38).
          { at: 30, op: { t: 'turn', rate: 90 } }, { at: via === 'proneBind' ? 38 : 36, op: { t: 'press', via } },
        ] };
        const f = await failing(c, { reports: false });
        if (f) { parted[via]!++; expect(f.way, `${via} at ${i}`).toBe('yaw'); }
      }
    }
    console.log(`PROBE yaw: parted of 25 ${JSON.stringify(parted)}`);
    expect(Object.values(parted).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  }, 600_000);
  it('a respawn: a press acted in a frame that runs no tick, then the room\'s placed spawn read before the next tick (route A), parts page and room', async () => {
    const f = await failing({ seed: 201, ticks: 120, up: 1, down: 2, ops: [{ at: 20, op: { t: 'spawnPress', via: 'proneBind' } }] }, { reports: false });
    console.log(`PROBE respawn A: ${JSON.stringify(f && { way: f.way, split: f.split })}`);
    expect(f?.way).toBe('respawn');
  }, T);
  // A named note (the coordinator's call, 2026-12-15): tried, not reproduced -- 8 seeds, roundStart read before the round's
  // spawn in 6 of them, the armed press acting between, and no split (hub, 12:41Z-12:50Z). Kept for the next reader.
  it.skip('NOTE, not reproduced: a respawn by the next round\'s spawn, the jitter delivering roundStart first (route B; 8 seeds tried)', async () => {
    const found: number[] = [];
    for (let seed = 301; seed < 309; seed++) {
      // The next round starts ENGINE_READ_S + the screens after the end (a match's end: 3 + 10 + 10 s, 1380 ticks): runs past it.
      // A tap: it acts once (the Prone bind held across the spawn asks prone again on the new mover, and both go prone).
      const c: TwinCase = { seed, ticks: 1500, up: 1, down: 2, ops: [{ at: 20, op: { t: 'holdPress', lead: 0, spawn: true, via: 'pad' } }] };
      const f = await failing(c, { reports: false });
      if (f?.way === 'respawn') found.push(seed);
      if (process.env.STANCE_TWIN_DEBUG === '1') {
        const r = await runTwin(c, { reports: false });
        console.log(`DEBUG B ${seed}: ${JSON.stringify(r.events.filter((e) => /round|spawn|armed/.test(e.what)))} splits ${JSON.stringify(splits(r).slice(0, 3))}`);
      }
    }
    console.log(`PROBE respawn B: seeds parting ${JSON.stringify(found)}`);
    expect(found.length).toBeGreaterThan(0);
  }, 600_000);
  it('a rewind between a press and its tick, through the room\'s own knock: the replay erases the press (the room\'s request waits, the page\'s is gone) -- and the knock\'s clip then drops the room\'s request, so no stance split lasts', async () => {
    // `AGREE_CASES`' first, named there. Four ticks down: a tap acts two ticks after its start, before the knock is read.
    const r = await runTwin(AGREE_CASES[0]!.case, { reports: false });
    const erased = r.samples.find((x) => { const ra = r.room.get(roomKey(x.seat, x.taps)); return ra !== undefined && ra.pending !== x.pending; });
    console.log(`PROBE rewind: request differs from t${erased?.tick}; lasting stance split ${JSON.stringify(lasting(r))}`);
    expect(erased, 'the replay erased the page\'s press while the room holds it').toBeDefined();
    expect(lasting(r), 'the knock\'s clip drops the room\'s request: no stance split lasts (the harness cannot see this way as a lasting split through a knock)').toBeNull();
  }, T);
  // The rewind's other live sources, each a `rerunFrom` that lays no body effect of its own (the design review's 1.2 reading of
  // its callers: `replayVictory`, `stopVictoryMotionAfter`, `pushHeard`, `replayKnock`, `mountUntake`).
  it.todo("the rewind by a door's push (`pushHeard`): needs a door on the twin map (a DoorSpec with a program that opens, as doorHoldAgree.test.ts builds one), the room's clips (MOTION_P.ZAR: `doorMotion` lays the push's window from the `Open door` clip's playback and frames; with none it lays no window), and the match page's `motion` -> `setFlinchPose` + `pushHeard` wiring (`xboxPrototype/walkingMatch.ts` :173): disc-backed, so skipped on a host without it");
  it.todo("the rewind by a victory dance's start or stop (`replayVictory`, `stopVictoryMotionAfter`): needs the room's dance offered and started at a round's end and the page's VictoryPage wiring (`syncVictoryMotion`)");
  it.todo("the rewind by a refused take (`mountUntake`): unreachable for this way -- the take locks the walk, so no press can act between the take and its refusal");
  it('a rebind: the client handed to another walk, which stands at the last spawn while the room\'s body is crouched, parts page and room', async () => {
    const f = await failing({ seed: 601, ticks: 140, up: 2, down: 2, ops: [{ at: 20, op: { t: 'press', via: 'pad' } }, { at: 70, op: { t: 'rebind' } }] }, { reports: false });
    console.log(`PROBE rebind: ${JSON.stringify(f && { way: f.way, split: f.split })}`);
    expect(f?.way).toBe('rebind');
  }, T);
  // A named note (the coordinator's call, 2026-12-15): tried, not reproduced -- the resume read at six timings through the
  // room's stand-up clip (hub, 12:44Z): no split. The third way is met by the rebind. Kept for the next reader.
  it.skip('NOTE, not reproduced: a resume read while the room\'s body stands up from a crouch (its resume lays the posture, not the word; 6 timings tried)', async () => {
    const hits: string[] = [];
    for (const after of [0, 4, 8, 12, 16, 20]) {
      const f = await failing({ seed: 700 + after, ticks: 200, up: 2, down: 2, ops: [
        { at: 20, op: { t: 'press', via: 'pad' } }, { at: 80, op: { t: 'press', via: 'pad' } }, { at: 84, op: { t: 'resume', after } },
      ] }, { reports: false });
      if (f) hits.push(`${after}:${f.way}:${f.split.page}/${f.split.room}`);
    }
    console.log(`PROBE resume: ${JSON.stringify(hits)}`);
    expect(hits.some((h) => h.includes(':resume:'))).toBe(true);
  }, 600_000);
  it('the round screens: a press after the room froze and before the page holds parts page and room', async () => {
    const f = await failing({ seed: 501, ticks: 300, up: 0, down: 6, ops: [{ at: 20, op: { t: 'holdPress', lead: 2, spawn: false, via: 'pad' } }] }, { reports: false });
    console.log(`PROBE round: ${JSON.stringify(f && { way: f.way, split: f.split })}`);
    expect(f?.way).toBe('round');
  }, T);
});

describe("PART 1's acceptance: the fixed seeds rediscover the five known ways on the release branch's sources", () => {
  it('each of the five known ways has a pinned case, shrunk from a seed\'s own generated ops', () => {
    for (const group of KNOWN_WAYS) {
      const pin = pinFor(group);
      expect(pin, `a pinned case for ${group.join(' or ')}`).toBeDefined();
      const born = generate(pin!.seed, weightsOf(pin!)).ops.map((o) => JSON.stringify(o));
      for (const o of pin!.case.ops) expect(born, `${pin!.name}: its op at ${o.at} is the seed's own`).toContain(JSON.stringify(o));
    }
  });
  for (const group of KNOWN_WAYS) {
    it(`"${group.join(' or ')}": its seed fails as generated, and its pinned case fails that way (no report heard: the release branch's room)`, async () => {
      const pin = pinFor(group)!;
      expect(await failing(generate(pin.seed, weightsOf(pin)), { reports: false }), `seed ${pin.seed}`).not.toBeNull();
      const f = await failing(pin.case, { reports: false });
      expect(f?.way, pin.name).toBe(pin.way);
    }, T);
  }
});

describe('the pinned cases, each replayed exactly (a fault: a split that lasts)', () => {
  for (const pin of TWIN_CASES) {
    (pin.fixed ? it : it.fails)(`${pin.name} [${pin.way}, seed ${pin.seed}, ${pin.case.ops.length} ops]`, async () => {
      const r = await runTwin(pin.case);
      expect(lasting(r)).toBeNull();
    }, T);
  }
});

/** The seeds P-BOUND is held over in every run (the gate's): fixed, so a failure names its seed. */
const PBOUND_SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
describe('PART 3 with the room\'s report: P-BOUND -- every split ends within N ticks of its start or of the end of a skip state', () => {
  // R = 30 ticks since the owner's two a second (2026-12-15; was 8): N = 118 ticks (1.97 s) at the generator's largest
  // delays, 94 (1.57 s) on a page with no delay. Was: 52 and 28.
  it('N, named: up + down + F + 3R + 1; at the generator\'s largest delays, 118 ticks (about two seconds)', () => {
    expect(boundOf({ seed: 0, ticks: 1, ops: [{ at: 0, op: { t: 'delay', up: 12, down: 12 } }, { at: 1, op: { t: 'jitter', down: 8, j: 4 } }] })).toBe(12 + 12 + 3 + 3 * 30 + 1);
    expect(boundOf({ seed: 0, ticks: 1, ops: [], up: 3, down: 3 })).toBe(3 + 3 + 3 + 90 + 1);
    expect(boundOf({ seed: 0, ticks: 1, ops: [] })).toBe(94);
  });
  for (const pin of TWIN_CASES) {
    it(`the pinned "${pin.way}" case, with the report: within N [${pin.name}]`, async () => {
      const r = await runTwin(pin.case);
      expect(boundViolations(r), JSON.stringify(r.events.slice(0, 20))).toEqual([]);
      expect(adoptionSplits(r), 'no disagreement at an adoption').toEqual([]);
    }, T);
  }
  for (const b of BOUND_CASES) {
    it(`${b.name} [${b.atEightOnly ? 'its state reached only at 8 ticks; the properties' : 'reaches its state, then within N'}]`, async () => {
      const r = await runTwin(b.case);
      // A case whose state needed a report within the design's 8 ticks (`atEightOnly`): at two a second it is not reached
      // (the finding, pinned so a change of rate shows), and the properties still hold over the run.
      if (b.atEightOnly) expect(b.reached(r), `reached only at 8 ticks: ${b.atEightOnly}`).not.toBeNull();
      else expect(b.reached(r), 'the case reaches the state it names').toBeNull();
      expect(boundViolations(r)).toEqual([]);
      expect(adoptionSplits(r), 'no disagreement at an adoption').toEqual([]);
      if (b.holds) expect(b.holds(r), 'its own guard').toBeNull();
    }, T);
  }
  // The review of record of 8eb8652866, findings 1-3: an adoption never makes a right page wrong, nor leaves a wrong one
  // wrong, over the three generators' fixed seeds -- the report generator weighting presses into the frames reports are read.
  it('the adoption property over the fixed seeds of all three generators: no disagreement at an adoption\'s tick or the next', async () => {
    const bad: string[] = [];
    for (const [gen, w] of [['first', TWIN_WEIGHTS], ['aimed', TWIN_WEIGHTS_AIMED], ['report', TWIN_WEIGHTS_REPORT]] as const) {
      for (const seed of PBOUND_SEEDS) {
        const r = await runTwin(generate(seed, w));
        for (const v of adoptionSplits(r)) bad.push(`${gen} seed ${seed}: ${JSON.stringify(v)}`);
        if (gen === 'report') for (const v of boundViolations(r)) bad.push(`${gen} seed ${seed} P-BOUND: ${JSON.stringify(v)}`);
      }
    }
    expect(bad).toEqual([]);
  }, 600_000);
  // Finding 3: the guards' coverage. The report generator's seeds meet every guard the walk can answer a report with by chance;
  // four are met only by their named or unit cases -- a take in flight (the turret case), the cap (postureReconcile's cap
  // case: four adoptions in one second do not arise by chance in 120 seeds), dead (the room sends no report to a dead seat)
  // and no replay (postureReconcile's knock case: since C103-1 a report naming the latest command adopts with nothing to
  // re-run, so what is left -- a disagreeing report about a command before a knock laid at once -- met no seed of 1-120
  // run alone, on either side of the release branch's merge; the hub's probe, 2026-12-16T21:17Z).
  it('the guards\' coverage: the report generator\'s seeds 1-120 meet every guard but the four left to named cases', async () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 120; seed++) for (const o of (await runTwin(generate(seed, TWIN_WEIGHTS_REPORT))).outcomes) seen.add(o.outcome);
    for (const o of ['agree', 'debounce', 'adopted', 'no kept entry', 'room clip', 'moving', 'press waiting']) expect(seen, o).toContain(o);
  }, 600_000);
  it('the fixed seeds, with the report: no split outlasts N (the property over the generator)', async () => {
    const bad: string[] = [];
    for (const seed of PBOUND_SEEDS) {
      const r = await runTwin(generate(seed));
      for (const v of boundViolations(r)) bad.push(`seed ${seed}: ${JSON.stringify(v)}`);
    }
    expect(bad).toEqual([]);
  }, 600_000);
});

/**
 * C103-1 (the third reader of db1cb9e471, FIX BEFORE LANDING): on a link with no delay each report from the room is heard
 * before the page's next tick, so it names the page's latest command -- whose look record a re-run would start from is the
 * next command's, not yet made. Those reports answered 'no replay' before the debounce, which P-BOUND counts as a skip
 * state, so a split could last for ever unseen. Here the pinned rebind case runs through the real room at zero delay, and
 * the bodies must agree over the quiet tail's last second (no skip state excused), after an adoption.
 */
describe('C103-1: a report naming the page\'s latest command (zero delay) still corrects a split', () => {
  it('the pinned rebind case at zero delay through the real room: adopted, and page and room agree over the quiet tail\'s last second', async () => {
    const pin = TWIN_CASES.find((p) => p.way === 'rebind')!;
    const r = await runTwin({ ...pin.case, up: 0, down: 0 });
    expect(splits(r).length, 'the rebind parted page and room').toBeGreaterThan(0);
    expect(r.outcomes.filter((o) => o.outcome === 'adopted').length, `an adoption (outcomes: ${[...new Set(r.outcomes.map((o) => o.outcome))].join(', ')})`).toBeGreaterThan(0);
    // The quiet tail's last second: the split may rightly wait out the room's clip and the debounce's two reports (R = 30).
    const tail = pin.case.ticks + TWIN_TAIL_TICKS - 60;
    const late = r.samples.filter((s) => s.tick >= tail && !s.dead && r.room.get(roomKey(s.seat, s.taps))?.alive === true);
    expect(late.length, 'the tail is compared').toBeGreaterThan(30);
    const parted = late.filter((s) => s.stance !== r.room.get(roomKey(s.seat, s.taps))!.stance);
    expect(parted.map((s) => `${s.tick}: page ${s.stance}, room ${r.room.get(roomKey(s.seat, s.taps))!.stance}`), 'the bodies converged').toEqual([]);
  }, T);
});

const DISCOVER = process.env.STANCE_TWIN_DISCOVER === '1';
describe.skipIf(!DISCOVER)('discovery (STANCE_TWIN_DISCOVER=1): seeds run, each failing one shrunk and printed as a PIN line', () => {
  it('runs the seeds', async () => {
    const from = Number(process.env.STANCE_TWIN_FROM ?? 1), n = Number(process.env.STANCE_TWIN_N ?? 60);
    // STANCE_TWIN_GEN: 'first' (`TWIN_WEIGHTS`), 'aimed' (`TWIN_WEIGHTS_AIMED`), or both (the default). One PIN a way, its first seed.
    const gens = (process.env.STANCE_TWIN_GEN ?? 'first,aimed').split(',') as ('first' | 'aimed')[];
    for (const gen of gens) {
      const found: Partial<Record<Way, number[]>> = {};
      const t0 = Date.now();
      for (let seed = from; seed < from + n; seed++) {
        const c = generate(seed, gen === 'aimed' ? TWIN_WEIGHTS_AIMED : TWIN_WEIGHTS);
        const f = await failing(c, { reports: false });
        if (!f) continue;
        const way = f.way, first = !found[way];
        (found[way] ??= []).push(seed);
        if (first) console.log(`PIN ${JSON.stringify({ way, seed, gen, split: f.split, case: await shrink(c, way, { reports: false }) })}`);
      }
      console.log(`FOUND ${gen} seeds ${from}..${from + n - 1} in ${Date.now() - t0} ms: ${JSON.stringify(found)}`);
    }
  }, 3_600_000);
});
