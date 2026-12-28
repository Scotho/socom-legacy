import { adoptionSplits, roomKey, splits, type TwinCase, type TwinRun, type Way } from './support/stanceTwin';

/**
 * lane-stance, PART 1: the stance twin's pinned cases (`./stanceTwin.test.ts` replays each exactly). Each was found by
 * the harness's generator from a fixed seed on the release branch's sources (`agent/next` ccfd3af369) and shrunk greedily
 * (`shrink`): its ops are a subset of `generate(seed)`'s. `fixed` false: a fault on those sources, run as `it.fails`
 * until the step that cures it flips it; `fixed` true since the room's own posture report and the page's adoption (585fe17f4b):
 * with the report heard, the split ends within P-BOUND's N (the acceptance still replays each with no report heard). Paste a discovery run's `PIN` line here as a case (its name says the way).
 *
 * The five known ways (the brief, the design's section 7, its review's 5.2): a stance pressed while turning near a wall's
 * end (page and room decide at different yaws); after a respawn; after a rebind or resume; after a rewind between a press
 * and its tick; under the round screens.
 */

/** A pinned case; `gen`: the generator its seed was drawn from -- 'first' `TWIN_WEIGHTS` (the default), 'aimed' `TWIN_WEIGHTS_AIMED`. */
export interface PinnedCase { name: string; way: Way; seed: number; gen?: 'first' | 'aimed'; fixed?: boolean; case: TwinCase }

/** The five known ways, by the classifier's names (`wayOfRun`); the third, "a rebind or resume", is met by either. */
export const KNOWN_WAYS: readonly (readonly Way[])[] = [['yaw'], ['respawn'], ['rebind', 'resume'], ['round']];
/**
 * The acceptance's four (the coordinator's call, 2026-12-15): the rewind way between a press and its tick is not pinned
 * from this harness -- through the room's own knock the replay erases the page's press but the knock's clip drops the
 * room's request, so the words agree (`AGREE_CASES`); its other live sources, a door's push (`pushHeard`) and a victory
 * dance's replay, cannot be staged on the twin map without the disc (`stanceTwin.test.ts`'s todo). A resume during the
 * room's stand-up clip (6 timings) and route B of the respawn (the next round's spawn under the jitter, 8 seeds) were tried
 * and did not reproduce; the third way is met by the rebind.
 */

export const TWIN_CASES: PinnedCase[] = [
  {
    name: "the yaw at the wall's end: presses acted while turning by the edge -- the page decides at the press's yaw, the room at the command's gated yaw (page stand, room prone)",
    way: 'yaw', seed: 74, gen: 'aimed', fixed: true,
    // discovery at 9e7e2252c2 (hub, 2026-12-15T12:45Z): split from 62 for 117 ticks, page stand, room prone, bound 47
    case: {"seed": 74, "ticks": 61, "ops": [{"at": 6, "op": {"t": "edgePress", "off": -11.25, "rate": 90, "via": "proneBind"}}, {"at": 10, "op": {"t": "turn", "rate": 180}}, {"at": 15, "op": {"t": "flick", "yaw": -75.80140948635182}}, {"at": 25, "op": {"t": "press", "via": "touchTap"}}, {"at": 29, "op": {"t": "edgePress", "off": -13.5, "rate": 90, "via": "touchTap"}}, {"at": 36, "op": {"t": "press", "via": "padHold"}, "late": true}, {"at": 42, "op": {"t": "flick", "yaw": -55.801409486351815}}, {"at": 58, "op": {"t": "turn", "rate": 0}, "late": true}, {"at": 60, "op": {"t": "delay", "up": 10, "down": 9}}], "up": 5, "down": 2},
  },
  {
    name: "a respawn: a press acted on a fast page's no-tick frame, then the room's placed spawn read before the tick that sends it -- the bit rides the new body's first command (page stand, room crouch)",
    way: 'respawn', seed: 42, gen: 'aimed', fixed: true,
    // discovery at 9e7e2252c2 (hub, 2026-12-15T12:45Z): split from 82 for 77 ticks, page stand, room crouch, bound 42
    case: {"seed": 42, "ticks": 78, "ops": [{"at": 23, "op": {"t": "press", "via": "padHold"}}, {"at": 34, "op": {"t": "jitter", "down": 6, "j": 3}}, {"at": 35, "op": {"t": "knockPress", "fall": "fallBackwards", "v": [54, 33, -47], "via": "touchTap"}, "late": true}, {"at": 39, "op": {"t": "goTurret"}}, {"at": 62, "op": {"t": "frames", "ticks": 1}}, {"at": 77, "op": {"t": "spawnPress", "via": "key"}, "late": true}], "up": 5, "down": 0},
  },
  {
    name: "a rebind: the client handed to another walk, which stands at the last spawn while the room's body is down (page crouch, room prone)",
    way: 'rebind', seed: 67, gen: 'first', fixed: true,
    // discovery at 9e7e2252c2 (hub, 2026-12-15T12:45Z): split from 59 for 82 ticks, page crouch, room prone, bound 47
    case: {"seed": 67, "ticks": 60, "ops": [{"at": 26, "op": {"t": "press", "via": "touchHold"}, "late": true}, {"at": 59, "op": {"t": "rebind"}, "late": true}], "up": 2, "down": 4},
  },
  {
    name: "the round screens: a press after the room froze and before the page's own hold (page stand, room crouch)",
    way: 'round', seed: 53, gen: 'aimed', fixed: true,
    // discovery at 9e7e2252c2 (hub, 2026-12-15T12:45Z): split from 181 for 108 ticks, page stand, room crouch, bound 39
    case: {"seed": 53, "ticks": 139, "ops": [{"at": 1, "op": {"t": "holdPress", "lead": 0, "spawn": false, "via": "touchTap"}}, {"at": 10, "op": {"t": "edgePress", "off": -16, "rate": 90, "via": "pad"}, "late": true}, {"at": 89, "op": {"t": "edgePress", "off": -11.25, "rate": 90, "via": "touchTap"}}, {"at": 92, "op": {"t": "climb"}}, {"at": 113, "op": {"t": "turn", "rate": -180}}, {"at": 116, "op": {"t": "spawnPress", "via": "touchHold"}}], "up": 0, "down": 0},
  },
  {
    name: "found by a seed, beyond the five: a rebind, then a knock's replay on the new walk parts page and room (page stand, room crouch); its mechanism is not read here",
    way: 'rewind', seed: 237, gen: 'first', fixed: true,
    // discovery at 9e7e2252c2 (hub, 2026-12-15T12:45Z): split from 35 for 45 ticks, page stand, room crouch, bound 42
    case: {"seed": 237, "ticks": 32, "ops": [{"at": 6, "op": {"t": "press", "via": "key"}}, {"at": 19, "op": {"t": "rebind"}}, {"at": 30, "op": {"t": "knock", "fall": "proneCover", "v": [-39, 108, -21]}, "late": true}, {"at": 31, "op": {"t": "press", "via": "key"}, "late": true}], "up": 2, "down": 5},
  },
];

/**
 * Cases that AGREE, named so the next reader does not re-open them (the coordinator's call, 2026-12-15): each was a probe
 * of a way that, on the release branch's sources through the real room, leaves no lasting split.
 */
export interface AgreeCase { name: string; case: TwinCase }
export const AGREE_CASES: AgreeCase[] = [
  {
    name: "a knock between a press and its tick: the replay erases the page's press, the knock's clip drops the room's: agree",
    // A Prone cover knock (prone at once, no fall) through the room's own path, and a crouch (the pad's tap) acted on a fast
    // page's no-tick frame before the knock is read: the room's request waits under the clip while the page's is gone (from
    // the knock's reading on), then the clip drops it -- the stance words never part (hub, 2026-12-15T12:44Z).
    case: { seed: 401, ticks: 160, up: 2, down: 4, ops: [{ at: 20, op: { t: 'knockPress', fall: 'proneCover', v: [0, 40, 0], via: 'pad' } }] },
  },
];

/**
 * lane-stance PART 3's named cases (the brief's list): each built by hand on the twin's map, each naming the state it must
 * reach (`reached`: null when reached, else why not) before it is held to P-BOUND (`boundViolations` empty). A case that
 * does not reach its state is a fault of the case, said by its own assertion, never a pass.
 */
const outcomeSeen = (r: TwinRun, o: string): boolean => r.samples.some((s) => s.outcome === o);

/**
 * `holds`: the case's own property beyond P-BOUND and the adoption property (null when it holds, else why not) -- each a
 * guard whose removal turns the case red. `seed` and `gen`: a case born of a generator's seed, shrunk (else hand-built).
 */
export interface BoundCase {
  name: string; case: TwinCase; reached: (r: TwinRun) => string | null; holds?: (r: TwinRun) => string | null; seed?: number; gen?: 'first' | 'aimed' | 'report';
  /**
   * Why the case's named state needs a report within the design's 8 ticks, so that at the shipped two a second
   * (`OWN_POSTURE_REPORTS_PER_SECOND_ADAPTATION`, 30 ticks) it is not reached: the run is kept for its properties.
   */
  atEightOnly?: string;
}
/** No disagreement of the stance word at tick `t` or the next (a sample there compared with the room's same command). */
const agreesAt = (r: TwinRun, t: number): boolean => r.samples.every((x) => {
  if (x.tick !== t && x.tick !== t + 1) return true;
  const ra = r.room.get(roomKey(x.seat, x.taps));
  return !ra || x.dead || !ra.alive || ra.stance === x.stance;
});

/** An adoption at A (the last report heard at its tick), then a knock heard after it whose `after` is below A. */
const knockBelowA = (r: TwinRun): boolean => {
  const first = r.samples.find((x) => x.outcome === 'adopted');
  const rep = first ? r.reports.filter((x) => x.tick <= first.tick).at(-1) : undefined;
  if (!first || !rep) return false;
  const a = (rep.ev as { seq: number }).seq;
  return r.events.some((e) => e.tick > first.tick && /^knock after (\d+)/.test(e.what) && Number(/(\d+)/.exec(e.what)![1]) < a);
};
/**
 * A report that differed from the page's kept command met the page while its traversal held it (any answer but the
 * agreement and the missing entry) -- read off the run, not off the guard's own answer, so removing the guard leaves the
 * case reaching its state and its property judging what the adoption did.
 */
const differingOnMove = (r: TwinRun): boolean => r.samples.some((x) => x.moving && x.outcome !== null && x.outcome !== 'agree' && x.outcome !== 'no kept entry');
/** The tick of the case's take (its op), the take guard's case. */
const takeTick = (r: TwinRun): number => r.case.ops.find((o) => o.op.t === 'take')?.at ?? Infinity;
/** The first re-run that started below an earlier adoption's command and ran (`TwinRun.reruns`), or null. */
const reranBelow = (r: TwinRun): { tick: number; from: number } | null => {
  for (const o of r.outcomes) if (o.outcome === 'adopted') for (const x of r.reruns) if (x.tick > o.tick && x.from < o.seq && x.ran) return x;
  return null;
};
/** A report heard after one with a higher number (the injector's jitter crossing them). */
const crossed = (r: TwinRun): boolean => r.reports.some((x, i) => i > 0 && (x.ev as { seq: number }).seq < (r.reports[i - 1]!.ev as { seq: number }).seq);

export const BOUND_CASES: BoundCase[] = [
  {
    name: 'on a ladder: crouched, a stand press lost on the up-link, the climb -- the page stands on the rungs while the room is down; no rewind while it climbs; adopted after',
    atEightOnly: 'the mount ends the word split about 25 ticks after it opens (both stand on the rungs), and no report every 30 ticks lands a differing one inside that window (30 shifts of the case, hub 2026-12-15T18:44Z); the traversal guard is reached by no real sequence on this base anyway (research 391 s15.3)',
    case: { seed: 9001, ticks: 300, up: 8, down: 8, ops: [
      { at: 0, op: { t: 'goLadder', back: 40 } }, { at: 10, op: { t: 'press', via: 'pad' } },
      { at: 50, op: { t: 'press', via: 'pad' } }, { at: 52, op: { t: 'gap', n: 1 } }, { at: 53, op: { t: 'climb' } },
    ] },
    reached: (r) => (differingOnMove(r) ? null : 'no differing report met the page on the ladder'),
    // Change 1 (the traversal guard): an adoption through the climb would drop the page off the rungs the room is on.
    holds: (r) => (adoptionSplits(r).some((a) => a.kind === 'moving') ? 'an adoption left the page off a move the room is in' : null),
  },
  {
    name: 'mid-clip, the fight through a clip (review 3.3a): a press acted on a fast page before the room\'s placed spawn -- the room plays the crouch on the new body, the page waits out its clip, then adopts',
    case: { seed: 9002, ticks: 200, up: 2, down: 4, ops: [{ at: 10, op: { t: 'spawnPress', via: 'pad' } }] },
    reached: (r) => (outcomeSeen(r, 'room clip') && outcomeSeen(r, 'adopted') ? null : 'no report came while the room held a clip, or no adoption after it'),
  },
  {
    name: 'mid-dive: a lost prone while running -- the page dives alone; no rewind through the dive; adopted after',
    case: { seed: 9003, ticks: 240, up: 2, down: 3, ops: [
      { at: 0, op: { t: 'flick', yaw: 90 } }, { at: 0, op: { t: 'stick', f: 1, r: 0 } },
      { at: 50, op: { t: 'gap', n: 1 } }, { at: 50, op: { t: 'press', via: 'proneBind' } },
      { at: 54, op: { t: 'stick', f: 0, r: 0 } },
    ] },
    reached: (r) => (differingOnMove(r) ? null : 'no differing report met the page in its dive'),
    // Change 1: an adoption through the dive would cut it short while the room's runs on.
    holds: (r) => (adoptionSplits(r).some((a) => a.kind === 'moving') ? 'an adoption cut the page\'s dive short' : null),
  },
  {
    name: 'on a turret: crouched, a stand press lost, the take -- no adoption while its command M is in flight',
    atEightOnly: 'at delay 4 no report every 30 ticks lands while the take is in flight (30 shifts, hub 2026-12-15T18:44Z); the take guard\'s own case (delay 6, the take at 107) reaches it',
    case: { seed: 9004, ticks: 260, up: 4, down: 4, ops: [
      { at: 0, op: { t: 'goTurret' } }, { at: 20, op: { t: 'press', via: 'pad' } },
      { at: 60, op: { t: 'press', via: 'pad' } }, { at: 62, op: { t: 'gap', n: 1 } }, { at: 66, op: { t: 'take', then: 'accept' } },
    ] },
    reached: (r) => (outcomeSeen(r, 'take in flight') ? null : 'no report came while the take was in flight'),
  },
  {
    // The take guard (walk.ts reconcilePosture's 'take in flight'; the design review's 5.2), pinned from the review of record
    // of 8eb8652866's delta at 5a25505186, its named variant: the turret case at a link delay of 6 each way, the take at tick
    // 74 after the lost press's split. Without the guard the reports at 86 and 94 adopt across the take's command M, and the
    // re-run carries no take's pop, so a NEW split opens, page crouch and room stand, at 94-105 (hub 2026-12-15T16:32Z,
    // the guard removed in the source and reverted; the reviewer's scan: 18 of 24 delay and timing variants). With it, the
    // reports wait for M and the lost press's split (63-85) is the only one.
    // RE-PINNED for the owner's two a second (30-tick period, 2026-12-15): at take 74 no differing report lands while the
    // take is in flight. Re-found over delays 6-12 and the take at 60-110, the guard removed in the scratch and put back:
    // the first variant is delay 6 with the take at 107 -- without the guard two adoptions run across M and a new split
    // opens, page crouch and room stand, at 130-160; with it, none. Was: the take at 74.
    name: 'on a turret, the take guard (delay 6, the take at 107; the review\'s delta, re-found at two a second): crouched, a stand press lost, the take -- no adoption across M, no new split after the take',
    case: { seed: 9004, ticks: 260, up: 6, down: 6, ops: [
      { at: 0, op: { t: 'goTurret' } }, { at: 20, op: { t: 'press', via: 'pad' } },
      { at: 60, op: { t: 'press', via: 'pad' } }, { at: 62, op: { t: 'gap', n: 1 } }, { at: 107, op: { t: 'take', then: 'accept' } },
    ] },
    // Read off the run, not off the guard's answer: a differing report answered in the take's first second.
    reached: (r) => {
      const at = takeTick(r);
      return r.outcomes.some((o) => o.tick > at && o.tick <= at + 60 && o.outcome !== 'agree' && o.outcome !== 'no kept entry')
        ? null : 'no differing report answered while the take was in flight';
    },
    holds: (r) => {
      const at = takeTick(r), after = splits(r).filter((sp) => sp.from > at);
      return after.length ? `a split opened after the take: ${JSON.stringify(after.map((sp) => [sp.from, sp.to, sp.page, sp.room]))}` : null;
    },
  },
  {
    name: 'a report heard before a knock about an earlier command (the ?lag= jitter): the knock still lands, the posture still agrees',
    atEightOnly: 'a report heard ahead of the knock needs one sent within the jitter\'s few ticks of it; 30 ticks apart, none in 260 seeds from 9022 (hub 2026-12-15T18:41Z and 18:44Z)',
    // Seed 9022 (was 9005): the room's report now goes at each change of its clip too (finding 4's wider clip), so the
    // jitter's per-message draws moved; 9022 is the first seed from 9005 whose report crosses ahead of the knock (hub scan
    // 2026-12-15T15:55Z: 9022, 9042).
    case: { seed: 9022, ticks: 260, up: 3, down: 3, ops: [
      { at: 0, op: { t: 'jitter', down: 6, j: 4 } },
      { at: 20, op: { t: 'gap', n: 1 } }, { at: 20, op: { t: 'press', via: 'pad' } },
      { at: 40, op: { t: 'knock', fall: 'proneCover', v: [0, 40, 0] } },
    ] },
    reached: (r) => {
      const knock = r.events.find((e) => /^knock after (\d+)/.test(e.what));
      if (!knock) return 'no knock heard';
      const after = Number(/(\d+)/.exec(knock.what)![1]);
      return r.reports.some((x) => x.tick < knock.tick && (x.ev as { seq: number }).seq >= after) ? null : 'no report crossed ahead of the knock';
    },
  },
  {
    // Review 3.3b, the fight through a later rewind. Its first form (seed 9000: an adoption at A, then a knock about a
    // command below A heard after it) is closed by finding 4's clip: a knock's fall holds every report the room sends after
    // it until its get-up ends (about 220 ticks, past any link delay), so no report can adopt above a knock still unheard.
    // This one was born of the report generator weighted for takes and knocks (`TWIN_WEIGHTS_AIMED` with reportPress 14,
    // rebind 6, gap 4, take 14, goTurret 10, spawnPress 8, kill 4, respawn 6, knockPress 10, knock 8, jitter 6), seed 1,
    // shrunk: a knock about command 150 that left the room's body unowned, an adoption at 161, then a re-run from 150 (tick
    // 168) that passes A. Without the durable re-lay (change 4) that re-run brings the page's own posture back.
    name: 'a re-run from below an adoption (review 3.3b, a knock about command 150, the adoption at 161): the re-run passes A and lays the room\'s posture again',
    seed: 1,
    case: { seed: 1, ticks: 308, up: 5, down: 2, ops: [
      { at: 48, op: { t: 'press', via: 'crouchBind' }, late: true }, { at: 56, op: { t: 'reportPress', via: 'proneBind', nth: 2 }, late: true },
      { at: 62, op: { t: 'spawnPress', via: 'crouchBind' }, late: true }, { at: 68, op: { t: 'press', via: 'touchTap' }, late: true },
      { at: 71, op: { t: 'jitter', down: 5, j: 1 } }, { at: 102, op: { t: 'spawnPress', via: 'key' } },
      { at: 112, op: { t: 'knock', fall: 'fallBackwards', v: [45, 85, -17] }, late: true }, { at: 131, op: { t: 'stick', f: 0.3, r: 0 }, late: true },
      { at: 145, op: { t: 'knockPress', fall: 'proneCover', v: [-57, 103, 5], via: 'padHold' }, late: true },
    ] },
    reached: (r) => (reranBelow(r) ? null : 'no re-run from below an adoption'),
    holds: (r) => {
      const b = reranBelow(r);
      return b && !agreesAt(r, b.tick) ? 'the re-run from below A undid the adoption' : null;
    },
  },
  {
    name: 'the reports crossing (the ?lag= jitter): an older report heard after a newer one restarts the debounce and never undoes an adoption',
    atEightOnly: 'two reports cross only when sent within the jitter\'s few ticks of each other; 30 ticks apart, none in 60 seeds from 9007 nor with jitter 8-12 (hub 2026-12-15T18:41Z and 18:44Z)',
    // Down 10, jitter 6: reports ~8 ticks apart cross only past a jitter of 4 (hub scan 2026-12-15T14:31Z: 6 of 6 seeds).
    case: { seed: 9007, ticks: 260, up: 3, down: 3, ops: [
      { at: 0, op: { t: 'jitter', down: 10, j: 6 } }, { at: 20, op: { t: 'press', via: 'pad' } }, { at: 22, op: { t: 'gap', n: 1 } },
      { at: 90, op: { t: 'press', via: 'pad' } }, { at: 92, op: { t: 'gap', n: 1 } },
    ] },
    reached: (r) => (outcomeSeen(r, 'adopted') && crossed(r) ? null : 'no adoption, or no reports crossed'),
  },
  {
    // The review of record of 8eb8652866, finding 1 (its scratch F2), hand-built: the report generator (seeds 1-120, presses
    // weighted into report frames) found adoption-caused disagreements of finding 4's class only -- a knock's full-body clip
    // a rebound walk never had -- and no clean case of this one, whose press must act in the adopting report's own frame.
    name: 'an adoption read between an at-once press and its tick (the review\'s finding 1): a rebind split, then the Prone bind acted on a fast page in the adopting report\'s frame -- the press stands, no disagreement at the adoption',
    // The press is armed on the reports (`reportPress`, the second read after the rebind: the debounce's adopting one), not
    // on a tick, so the case holds at any report period. Was (at 8 ticks): the Prone bind at tick 78.
    case: { seed: 9100, ticks: 240, up: 2, down: 2, ops: [
      { at: 0, op: { t: 'fast' } }, { at: 20, op: { t: 'press', via: 'pad' } }, { at: 60, op: { t: 'rebind' } },
      { at: 61, op: { t: 'reportPress', via: 'proneBind', nth: 2 } },
    ] },
    reached: (r) => {
      const p = r.events.find((e) => e.what === 'armed press (ownPosture)');
      return p && r.outcomes.some((o) => o.tick === p.tick && (o.outcome === 'adopted' || o.outcome === 'press waiting')) ? null : 'no report answered in the press\'s frame';
    },
  },
  {
    // The review's finding 4, born of the report generator's first weighting (reportPress 14, rebind 6, gap 4, take 6,
    // goTurret 3, spawnPress 8, kill 4, respawn 6 over `TWIN_WEIGHTS_AIMED`; since raised for coverage), seed 12, shrunk:
    // the room's body under a knock's fall and get-up (a full-body clip the three transition names did not count) while the
    // rebound walk, which never had the knock, adopts the request the room keeps under it.
    name: 'a rebound walk meeting the room\'s body mid get-up (the review\'s finding 4, seed 12): the room\'s full-body clip is a clip -- the page waits, no disagreement at an adoption',
    seed: 12,
    case: { seed: 12, ticks: 206, up: 6, down: 2, ops: [
      { at: 190, op: { t: 'knockPress', fall: 'fallForward', v: [7, 73, 22], via: 'pad' } }, { at: 205, op: { t: 'rebind' } },
    ] },
    reached: (r) => (r.samples.some((x) => x.tick > 205 && /fallForward|landDeath|getUp/.test(r.room.get(roomKey(x.seat, x.taps))?.owner ?? '')) && r.outcomes.some((o) => o.tick > 205)
      ? null : 'no report after the rebind while the room\'s body was under the knock\'s clips'),
  },
];
