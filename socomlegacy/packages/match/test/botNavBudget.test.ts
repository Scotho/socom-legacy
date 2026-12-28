import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadKitSource, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ } from '../../viewer/src/sim';
import { decodeCommands, frameKind } from '../../viewer/src/net/codec';
import { Frame } from '../../viewer/src/net/protocol';
import { Room } from '../src/room';
import { MatchBots } from '../src/bots/matchBots';
import { WalkingNavigation, validateBotNavigation, type Point } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';
import { tracePlay } from '../src/bots/tracePlay';
import { BOT_NAV_JOB_ADAPTATION, BOT_ROUTE_WORK_MEASURED_ADAPTATION, BOT_ROUTE_WORK_PER_TICK_ADAPTATION, NavScheduler } from '../src/bots/navScheduler';

/**
 * BOP-S (`docs/plans/2026-10-28-bot-performance.md`): the worst update's navigation work, counted, not timed. A seeded
 * headless Frostfire room as BOP-2's trace builds it (`tools/bot-trace.ts` on `agent/bop-2`): no wall clock, one
 * Park-Miller stream for the room and the bots. The unit is BOP-S's: one mover glide of a walk test, plus one per 16 A*
 * expansions. Dev-disc: it needs the MP2 fixtures and the prepared graph (`npx tsx tools/prepare-bot-navigation.ts
 * test-fixtures`, git-ignored) and skips without them, said as a skip.
 */
const ROOT = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const NAV = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(import.meta.dirname, '../../../public/maps/nav'), 'MP2.json');
const READY = !!fixture('RUN/MP2.ZDB') && !!fixture('RUN/READERC.ZAR') && !!fixture('RUN/MOTION_P.ZAR') && existsSync(NAV);

interface BotTick { glides: number; tick: number; bot: number }
/** A glide's length in the walk test's samples (2.5 units), at least 1: task (a)'s work unit, counted here apart. */
const SAMPLE = 2.5;
const samplesOf = (from: Point, to: Point): number => Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) / SAMPLE));
interface SeededRun {
  hash: string; work: number[]; stats: ReturnType<MatchBots['navigationStats']>; doorChanges: number;
  /** One bot's glides in one tick inside its navigation jobs (the scheduler's resumptions and its call-site runs). */
  jobGlides: BotTick;
  /** The same in samples (`glides` holds the samples): the most one bot's jobs glided in one tick, by length. */
  jobSamples: BotTick;
  /** One bot's glides in one tick outside any job, in its own turn: the reactive walk tests (charged, not deferred). */
  reactiveGlides: BotTick;
  /** The same in samples. */
  reactiveSamples: BotTick;
  /** Attachments (`nearestSteps`) run in a bot's turn outside any job, and the first one's tick and bot. */
  outsideAttach: { count: number; first: string };
}

/**
 * Steps a seeded MP2 room; `options` reach `MatchBots.prepare` as they are. `doorEvery` > 0 works every door that is
 * not swinging each `doorEvery` ticks (open, then shut), as a player would. Restores every wrapped method after.
 */
async function seededRun(bots: number, ticks: number, seed: number, options: Record<string, unknown> = {}, doorEvery = 0): Promise<SeededRun> {
  const bytes = (rel: string): Uint8Array => new Uint8Array(readFileSync(resolve(ROOT, rel)));
  const source = await loadKitSource(new FsAssetSource(ROOT));
  const mapBytes = bytes('RUN/MP2.ZDB'), map = simMapFromBytes(mapBytes, 'RUN/MP2.ZDB', source);
  const navigation = validateBotNavigation(map, JSON.parse(readFileSync(NAV, 'utf8')))!;
  const kits = simKitsFromBytes(source!, mapBytes), clips = simClipsFromBytes(bytes('RUN/MOTION_P.ZAR'), bytes('RUN/READERC.ZAR'));
  let now = 0, state = seed >>> 0 || 1;
  const random = (): number => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);
  const hash = createHash('sha256'), binary = room.binary.bind(room);
  room.binary = (id: number, frame: Uint8Array): boolean => {
    // PV-trace: as `tools/bot-trace.ts` -- the decoded batch without the view's three fields (`tracePlay`: no play).
    if (frameKind(frame) === Frame.Commands) hash.update(JSON.stringify([room.tick, id, tracePlay(decodeCommands(frame))]));
    return binary(id, frame);
  };
  const proto = WalkingNavigation.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const clearBody = proto.clearBody!, neighbours = proto.neighbours!, nearestSteps = proto.nearestSteps!;
  // Whose glide: inside a job's resumption (`advance`) its bot's; else, in a bot's turn (its first call is
  // `continueOverrun`), that bot's reactive work. Outside both (the step's first loop) it is no bot's.
  const sched = NavScheduler.prototype as unknown as Record<string, (...a: unknown[]) => unknown>, advance = sched.advance!;
  const botsProto = MatchBots.prototype as unknown as Record<string, (...a: unknown[]) => unknown>, overrun = botsProto.continueOverrun!;
  let glides = 0, pops = 0, jobBot: number | null = null, turnBot: number | null = null;
  const jobTick = new Map<number, number>(), reactiveTick = new Map<number, number>();
  const jobSampleTick = new Map<number, number>(), reactiveSampleTick = new Map<number, number>();
  const outsideAttach = { count: 0, first: '' };
  proto.clearBody = function (this: unknown, ...a: unknown[]) {
    glides++;
    const samples = samplesOf(a[0] as Point, a[1] as Point);
    if (jobBot !== null) {
      jobTick.set(jobBot, (jobTick.get(jobBot) ?? 0) + 1);
      jobSampleTick.set(jobBot, (jobSampleTick.get(jobBot) ?? 0) + samples);
    } else if (turnBot !== null) {
      reactiveTick.set(turnBot, (reactiveTick.get(turnBot) ?? 0) + 1);
      reactiveSampleTick.set(turnBot, (reactiveSampleTick.get(turnBot) ?? 0) + samples);
    }
    return clearBody.apply(this, a);
  };
  proto.neighbours = function (this: unknown, ...a: unknown[]) { pops++; return neighbours.apply(this, a); };
  proto.nearestSteps = function (this: unknown, ...a: unknown[]) {
    if (jobBot === null && turnBot !== null && !outsideAttach.count++) outsideAttach.first = `tick ${room.tick} bot ${turnBot}`;
    return nearestSteps.apply(this, a);
  };
  sched.advance = function (this: unknown, ...a: unknown[]) {
    const outer = jobBot;
    jobBot = (a[0] as { job: { bot: number } }).job.bot;
    try { return advance.apply(this, a); } finally { jobBot = outer; }
  };
  botsProto.continueOverrun = function (this: unknown, ...a: unknown[]) { turnBot = (a[0] as { id: number }).id; return overrun.apply(this, a); };
  const jobGlides: BotTick = { glides: 0, tick: -1, bot: -1 }, reactiveGlides: BotTick = { glides: 0, tick: -1, bot: -1 };
  const jobSamples: BotTick = { glides: 0, tick: -1, bot: -1 }, reactiveSamples: BotTick = { glides: 0, tick: -1, bot: -1 };
  // The window is the scheduler's own: from one `tick` (where its budgets are set) to the next -- a job a bot's
  // events start in `room.step` or in the step's first loop is charged to the window it runs in.
  let window = -1;
  const flush = (): void => {
    const keep = (map: Map<number, number>, max: BotTick): void => {
      for (const [bot, n] of map) if (n > max.glides) Object.assign(max, { glides: n, tick: window, bot });
      map.clear();
    };
    keep(jobTick, jobGlides); keep(reactiveTick, reactiveGlides); keep(jobSampleTick, jobSamples); keep(reactiveSampleTick, reactiveSamples);
  };
  const schedTick = sched.tick!;
  sched.tick = function (this: unknown, ...a: unknown[]) { flush(); window = a[0] as number; return schedTick.apply(this, a); };
  const work: number[] = [];
  let stats: SeededRun['stats'] | null = null, doorChanges = 0;
  try {
    const matchBots = await MatchBots.prepare(room, { random, kits: room.botKits, navigation, teamProfile: frostfireOpeningProfile(map, navigation), ...options },
      async () => {});
    const terrorist = Math.floor(bots / 2);
    matchBots.setRoster({ seal: bots - terrorist, terrorist });
    room.launch(0);
    for (let t = 0; t < ticks; t++) {
      now += 1000 / TICK_HZ;
      if (doorEvery && t % doorEvery === 0) for (let i = 0; i < room.doors.count; i++) if (room.doors.use(i)) doorChanges++;
      const g = glides, p = pops;
      turnBot = null;
      matchBots.step();
      turnBot = null;
      work.push(glides - g + (pops - p) / 16);
      room.step();
    }
    flush();
    stats = matchBots.navigationStats();
    matchBots.dispose();
  } finally {
    proto.clearBody = clearBody; proto.neighbours = neighbours; proto.nearestSteps = nearestSteps;
    sched.advance = advance; sched.tick = schedTick; botsProto.continueOverrun = overrun;
  }
  return { hash: hash.digest('hex'), work, stats: stats!, doorChanges, jobGlides, jobSamples, reactiveGlides, reactiveSamples, outsideAttach };
}

/** The 5-bot seed-7 3600-tick cell's hash at an infinite budget, stagger off (see S3 (a) for its history). */
// BOT-DOOR (2026-11-01) moved it from `6c3af0c5…854d`: the fold 75fd1d4f0 adds doorway nodes to the bots' navigation
// graph (MP2: 10,059 vs 10,044 nodes, BOT_DOORWAY_NODES_ADAPTATION) and door edges, which changes seeded MP2 play. The
// value is f9's run on the head's own prepared MP2 graph (agent-mail/evidence/bot-door-2/bdvt.log, the received hash).
// B195 (2026-11-02; BOT-DOOR merged onto b2-carry 71f8789fb, d722fee98) moved it from `4cb4b251…f256`: b2's walker and
// BOT-CORNER under BOT-DOOR. b2-carry's own pin (`6c3af0c5…`, main's) was stale: b2-carry's exact source on its prepared
// MP2 graph (39321b2f…) gives c148881b…, and the merged source with BOT-DOOR's doorway nodes, door edges and
// `wantsDoor` switched off gives the same c148881b…, so this move is BOT-DOOR's additions on b2 alone. The value is
// this host's run on the merged head's prepared MP2 graph (addeb2bc…, 10059 nodes, 57979 edges).
// B195 (2026-11-02) moved it again, from `74f57d61…39ea`, at the PEN-MATERIAL merge 58f58353e: room.ts's rounds are cut
// by each struck surface's material instead of a flat 0.5, so the bots' shots in this cell go through or stop
// differently. No later B195 merge moves it (c4e63ee08 gives the same). Graph: MP2 sha256 addeb2bc…f0eb. The gate box
// skips this test (no prepared graph there), so the pin is held by the lane's run and f9's; the bisect is
// agent-mail/evidence/gameplay/b195-navpin/LOG.txt.
// WM-28 task 3 (2026-11-15; LATER 944; the controller's grant of the same day) moved it from `a40028b0...23dc`: the pin was
// never re-pinned after 2026-11-02 because every gate skipped this test (no prepared graph) until 2026-11-12. The 2x2
// bisect at main's SEGMENT-BODY merge (box R2, record box/wm-botreds-bisect-726d992ad/; P = 726d992ad2^1 c3f7d56f88,
// graph addeb2bc..., S = 726d992ad2, graph 0e3de995...), S3 (a) at an infinite budget: P source + P graph af27b548; P source + S graph 61bfabba;
// S source + P graph d19b4dee; S source + S graph 4080961d. STALE BEFORE SEGMENT-BODY: a40028b0 does not reproduce even at P on its own graph (P's own file pinned it and received af27b548) -- made on B195's head (8a4ca8418b), whose match source main carried unchanged at B195's landing 3f60a9ebea (PR #636); later match/src merges before P moved it, unpinned while every gate skipped the test (the task's review, finding A1). The value is WM-28's batch head's own (task 1's opening snap by
// directed reach and task 4's pruned graph, which change seeded MP2 play) on MP2's prepared graph sha256 175a9192...,
// built by `tools/prepare-bot-navigation.ts` from test-fixtures on that head (9272 nodes, 58221 edges).
// LATER 1164 + 1173 (2026-11-18): moved from `44c01931...5c76` by the stick ramp read half a tick ahead (RAMP_LEAD,
// strafeRamp.test.ts) and the bots' waypoint pass-by / held-waypoint easing (LATER 1173); the same MP2 graph sha256
// 175a9192... (the ramp does not move the graph); maxAge, starved, deferred and pending all 0 as before (184 -> 202 jobs at
// the lead alone).
// LATER 711 (2026-11-18): moved from `bb5a669a...bb9a` by the bodies' push-apart (research 426; viewer `pushApart.ts`,
// the room's `seatBodies`): the seats' bodies now slide off each other, so the bots' play in this cell changes --
// a play change, not scheduling: with `Room.seatBodies` answering no bodies the same cell gives back `bb5a669a...` exactly
// (box/bodies-navbudget-28b7251b0/, the diagnostic at agent/bodies-navbudget 28b7251b0c; 155 navigation jobs with the
// bodies against 211 without), and maxAge, starved, deferred and pending stay 0 both ways (the inert check below). The
// same MP2 graph sha256 175a9192... Deterministic: 10 of 10 runs gave 190aa8f3... at the candidate b993f04356
// (box/botnavbudget-x10-b993f0435/), and 10 of 10 passed with the old pin without 711 at ddc2f64683
// (box/botnavbudget-x10-ddc2f6468/).
// LATER 1169 (B) + 1201 (2026-11-19): moved from `190aa8f3...` by the bots' raise reaching their walkers -- a raised bot's
// command now carries `Command.raised` (`matchBots`, from `botRaise`, the pose the room already sends every page as
// `BodyFlag.Raised`), so its head line takes the Fire set's table (`POSED_HEAD_AIMED_READING`) and its walls move with the
// pose it is seen in: (B)'s intent. Attributed on one box (box/1169n-s3a-attrib-7094f9e3d/): A, the head bfd080245e,
// `84265fcd...`; B, A without the bots' `Command.raised` (scratch 873ffabd9c), `190aa8f3...`; C, B with the head table's
// greater-of-two sample restored (scratch 7094f9e3db), `190aa8f3...` -- the interpolation adds nothing here. The inert
// check below is unchanged.
// LATER 1194B (the walls trial, 2026-11-21): moved from `84265fcd...` by the bots' walkers meeting the walls once a game
// frame (a bot's walker reads its planner's stick every tick, `idleFrame` false, so LATER 1219's press timing and its clip
// read do not touch it: the fresh review of 1d3d40a26a, F8): at agent/walls 91c233c6c7 the cell gives `ea353044...`
// (box/walls-redsplit-91c233c6c/, walls-botNavBudget.log), and with both settings off (scratch 93edc8d5cb, cfgB) the same
// box gives `84265fcd...` back: the two settings, nothing else. The inert check below passes unchanged (5 of 6 green at the
// head), and the trial's bot soak and its named bot legs are green (box/walls-trial-91c233c6c/). A play change, not
// scheduling: the port's own hash.
// LATER 1194B, the walls' landing (agent/walls 1b946a8911 = cc283a0f79 + agent/next e8d738a753): the play hash is the
// bots' own play, so it moves with every change to how a bot's body walks. agent/next alone pins 84265fcd... (its own play);
// the walls alone pinned ea353044... (the walls met once a game frame by every Walker, bots included, and the climb drive's
// one-frame wait); the merged tree plays both and gives 0a0ff743... (box/walls-landing-1b946a891, match whole). The cause
// is checked on a box by the merged tree with the walls' two readings off (GROUND_WALLS_PER_TICK_READING 'per-tick',
// PRESS_FRAME_READING 'at-once') and the climb wait at 1 tick, which must give agent/next's own 84265fcd... back.
// R4P-208 (2026-11-24): moved from `0a0ff743...` to `15cf8757...` (box/box-turnfix2m-2db958659, agent/movement-turnband
// 2db958659c): the per-tick turn word (research 251, TURN_BAND_READING) changes every walker's turn, bots' included, so the
// bots' play hash moves; this test asserts no behaviour. (R4P-R3 re-pinned it to `d85f8d05...` and was reverted, OT.R156.)
// R4P-227 (2026-11-25, rebased onto agent/next 981a62c45a, R4P-208 in and R4P-R3 reverted): the flinch's START gate (room.ts
// `flinchRefusedOn` asks `flinchStartRefused`: no flinch starts over a looped locomotion on the floor,
// `FLINCH_LOOPED_GATE_READING`, or on a mounted gun, `FLINCH_MOUNTED_READING`; research 179 s11.4) moves it again: the
// bots are hit while running, so fewer of their hits flinch. On its own base (227d582d4f) it moved `0a0ff743...` to
// `ad4210fa...`; on R4P-R3's base (bc13bc9f14, box/r4p227s2-bc13bc9f1) `d85f8d05...` to `c47de5f0...`; each time the
// neutralised gate gave the base's hash back exactly. On agent/next 981a62c45a (R4P-208 alone) it moves `15cf8757...` to
// `c7f5d5e7...` (box/r4p227s3-24ad97cb7, J2 at 24ad97cb7a), and the neutralised gate gave `15cf8757...` back exactly (J3).
// LATER 1710 (2026-11-28, seat-movement, agent/jumplength): the stick's NoInterrupt cut reads the phase before the tick's
// advance, so a cut comes a tick later. Traced on PC 4 (the cell's every cut logged under the old rule and the new, the same
// run): the cell has 3 cuts, all three the bots' standing jumps, each at 0.7500 s of the clip where it was 0.7333 -- the
// whole difference; the old rule gives `c7f5d5e7...` exactly. `c7f5d5e7...` -> `a75bd52c...`. A play change, as below.
// LATER 622 (2026-11-28; viewer mover.ts `bodySegments`, `PRONE_STRAFE_RECORDS_READING`): moved from `c7f5d5e7...` to
// `2edc25cd...` (box/prone622b2b-f78aa185a, match whole) -- a prone body moving strictly more sideways than forward in its
// body frame casts r0004's strafe records. Traced (D:/s2u-records/trace-622-botnav/: per tick, per body, its state and every
// `bodySegments` call's body-local move; the same graph sha256 175a9192...): with the arm switched off by a scratch edit the
// cell gives `c7f5d5e7...` back exactly. The first moved frame is tick 383, bot 237 prone, local x -0.1125 against z 0.0783,
// the arm firing. Moved body-ticks: (a) 220, bot 237's ticks with the arm firing (every firing is 237's); 2997 more of
// 237's own, carried from those; (b) bots 238 (1189 from tick 2411) and 239 (1157 from 2443), never prone-strafing -- until
// 2411 no body but 237 and no command but 237's differs, so their bots' commands change on 237's moved body. The 172 ticks of
// standing navigation-probe walk tests that differ from tick 387 are 237's plan from its moved place; (c) none. A play change,
// not scheduling: the port's own hash.
// COMBINED (2026-11-29, re-pinned at the merge of next d3563897a4): LATER 622 on top of LATER 1710 moves `a75bd52c...` to
// `66a8f608...`. Traced: with 622's arm switched off by a scratch edit (`strafe = false` in mover.ts `bodySegments`) the cell
// gives `a75bd52c...` back exactly, so the whole difference over 1710 is the arm. A play change.
// JUMP-POP (2026-12-22, agent/eye-getup; viewer mover.ts `flinchPopsJump`, match room.ts `flinch`; an unpublished note): moved
// from `66a8f608...` to `78d4b679...` -- a flinch taken in a standing jump ends the jump on that command. Traced
// (D:/s2u-records/trace-jumppop-botnav/: per tick, per body, its state and every `flinch` call; the same graph sha256
// 175a9192...): at the merge base 0f14b10a40 this test gives `66a8f608...`; at 7d4a87d99e with `flinchPopsJump` answering
// false in memory the cell gives `66a8f608...` back exactly, every body, command, hit and random draw of all 3600 ticks the
// base's own. (With the cone's kept rise, `poppedRise`, off and the pop on it gives `9abcb94e...`: the rise acts only after a
// pop.) The first moved frame is tick 838: bot 238, on the floor one tick into a standing jump, is hit there -- its action
// `jump` before the hit, none after, where the old play kept `jump`. Three pops in the cell: 238 at 838 and 1657, 235 at 1809.
// Everything else follows: 238 stands on one place in both plays until 853, then leaves by the walk where it left in the
// jump, 0.04 u apart that tick; until 856 no other body or command differs, and 236, 235, 239 and 237 then part from it (from
// ticks 856, 862, 883 and 1658: the aim at a body that stands elsewhere, then the rounds that hit or miss it). A play change,
// not scheduling: the port's own hash.
const INERT_HASH = '78d4b67981d8de0f6be0870a5fdb61c7918e4b0c3cdab0ff524d0a7e9c690cbe';

describe.skipIf(!READY)(`BOP-S: the bots' navigation work per update${READY ? '' : ` (${FIXTURES_ABSENT}; prepared MP2 graph required)`}`, () => {
  it('S2: no update of a seeded 5-bot Frostfire minute spends more than 200 units of navigation work', async () => {
    // Base 826148b21 (and after S1): 326 units at tick 2817 of this run, 324 of them inside route, patrol and the
    // position searches -- the reactive walk tests never passed 36. 200 is an EMPIRICAL margin, not a derived bound (the
    // (a) review): it was the scheduler's glide bound at 5 bots when the budget was 8 glides (5 x 8 x 4 = 160, plus the
    // reactive checks' 36); since task (a) the budget is 16 samples, a pool of 5 x 16 x 4 = 320 samples, and a sample
    // bound does not bound glides more tightly than that -- 320 is no test against base's 326. 200 is kept because the
    // run stays under it, as a regression tripwire. At MatchBots' default (the measured budget). Counted here in S2's
    // own unit (a glide each, an A* expansion a sixteenth); the scheduler counts a glide's samples since task (a).
    const { work } = await seededRun(5, 3600, 7);
    const worst = Math.max(...work);
    expect(worst, `worst update at tick ${work.indexOf(worst)}`).toBeLessThanOrEqual(200);
    expect(BOT_ROUTE_WORK_PER_TICK_ADAPTATION).toBe(BOT_ROUTE_WORK_MEASURED_ADAPTATION);
  }, 300_000);

  it.each([[41, 1800], [7, 2700]])('attach bypass: MP2 15 bots seed %i, %i ticks -- no bot spends past its doubled budget in one tick, and no attach runs outside a job', async (seed, ticks) => {
    // f9 and bf (BOP-1b combo5, bot-spikes): one bot ran 35-90 attach glides in a tick at the default budget. Two paths
    // by-passed the bound: a job's single step could hold a whole walk test (up to 32 glides: a 60-unit attach, an
    // 80-unit direct walk, sampled every 2.5), past the allowance checked between steps; and a passing bot's re-attach
    // (`space`) asked a whole route at once, attachments and A* included, in its turn. Here (BOP-S's own tree, its own
    // play) the first shows at seed 41 tick 1684 (34) and seed 7 tick 2538 (37); the second at seed 7 tick 163.
    // The bound: the per-bot budget doubled at most `doublings` times (the starvation guard). The reactive walk tests
    // (steering, the next leg's check) stay in the turn, charged to the next tick's budgets; reported, not bounded.
    // Task (a) (f9, bf): a glide is not a constant cost -- a flat-floor walk test is one glide of up to 60 units (an
    // attach) or 80 (a direct walk), ~4.5 ms locally against a fraction of one for a 2.5-unit glide (bot-spikes s41
    // tick 13658, bot 231: 35 glides, 158 ms) -- so the bound is held in the work unit, a glide's length in samples.
    const { jobGlides, jobSamples, reactiveGlides, reactiveSamples, outsideAttach } = await seededRun(15, ticks, seed);
    console.log(`seed ${seed}: job glides max ${JSON.stringify(jobGlides)}, samples max ${JSON.stringify(jobSamples)}; reactive glides max ${JSON.stringify(reactiveGlides)}, samples max ${JSON.stringify(reactiveSamples)}; attaches outside a job ${JSON.stringify(outsideAttach)}`);
    expect(jobSamples.glides, `bot ${jobSamples.bot} at tick ${jobSamples.tick}, in samples`)
      .toBeLessThanOrEqual(BOT_ROUTE_WORK_PER_TICK_ADAPTATION * 2 ** BOT_NAV_JOB_ADAPTATION.doublings);
    expect(outsideAttach.count, outsideAttach.first).toBe(0);
  }, 300_000);

  it('S3 (a): with an infinite budget the scheduler is inert -- the cell\'s hash is the play\'s own, no scheduling in it', async () => {
    // The scheduler adds nothing at an infinite budget: the hash is what the bots' play gives -- here the base 826148b21's
    // (bot-trace on agent/bop-2 7fd6d9389), while no play change fires in this cell. The ladder brief's stall detector
    // moved it (to `517668ac…128d`, 7553a59c1); once a bot waiting on its own plan held the clock (LF1, 0ff6dd772), it
    // stopped firing here and the base's hash came back. A play change that fires here moves it again: re-pin with why.
    // Batch 7 moved it (from the base's `3d619eed…dfc12`): a cover route that ends `arrival` or more short of its hide is
    // now a failed path, and that happens in this cell -- a cover is given up and re-planned instead of walked to a
    // short end. The yielder's shorter back-off (the same batch) leaves it unchanged.
    const { hash, stats } = await seededRun(5, 3600, 7, { navWork: Infinity, doorStagger: false });
    expect(hash).toBe(INERT_HASH);
    expect(stats).toMatchObject({ maxAge: 0, starved: 0, deferred: 0, pending: 0 });
  }, 300_000);

  it('S4: the door stagger is its own switch, and a play change -- with the doors worked, on and off part', async () => {
    // A cell with few door changes may never show it (the 5-bot seed-7 minute stopped showing it once the stall
    // detector changed the play): every door worked every 2 s, the same seed, the switch alone differing.
    const on = await seededRun(5, 1800, 11, { navWork: Infinity, doorStagger: true }, 120);
    const off = await seededRun(5, 1800, 11, { navWork: Infinity, doorStagger: false }, 120);
    expect(on.hash).not.toBe(off.hash);
  }, 300_000);

  it('S3: doors worked again and again through the fighting -- stale jobs are asked again, none outlives the age cap', async () => {
    // Every door used every 2 s for a minute at 5 bots, on a small budget so that jobs wait across the changes.
    const { stats, doorChanges } = await seededRun(5, 3600, 11, { navWork: 4 }, 120);
    expect(doorChanges).toBeGreaterThan(20);
    expect(stats.deferred).toBeGreaterThan(0);                   // jobs did wait
    expect(stats.redone + stats.dropped).toBeGreaterThan(0);     // and door changes caught some of them waiting
    expect(stats.stale).toBe(0);                                 // no answer from an older door state was handed over
    expect(stats.maxAge).toBeLessThanOrEqual(BOT_NAV_JOB_ADAPTATION.ageCap);
    expect(stats.pending).toBeLessThanOrEqual(5 * 3);            // one job per bot and slot at most
  }, 300_000);
});
