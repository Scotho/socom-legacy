import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { climbOf, flat, followerKept, HOSTAGE_FOLLOW_STATE, leaderTrail, standOn, type V3 } from './hostageRoundOps';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import {
  cdpTraceStart, feetOf, haveMap, holdCamera, hostageNow, joinRoom, marksOf, orderFollow, pageHostages, pageState, readout, SceneRoundRig, shot, waitRescued,
  walkRoute, walkTo, zoneOf,
} from './sceneRoundRig';
import { TEST_ROOM } from './urls';

/**
 * DF-12, MP6 Desert Glory (product track: a two-client browser check of the DF lane's Extraction round; it changes nothing
 * the game does). LISTED, NOT YET RUN: the controller's browser slot runs it (the plan's DF-12 row; its record goes in the
 * plan's Log and under `agent-mail/evidence/dg-fishhook-readiness-2026-11-08/rounds/`).
 *
 * The entry: MP6 is not in CREATE GAME yet (DF-14 offers it), so the two pages join the round the way V13-3d's Blizzard
 * and Crossroads specs (`blizzardOuthouse.spec.ts`, `crossroadsBaseRound.spec.ts`) enter theirs -- the test room's join to
 * the spec's own match server (`/testroom?mode=play&map=MP6&view=modern&online=local&mp&server=...&devmode&noarmory`, the
 * owner's flags of `hostageOrder.spec.ts`), never the lobby: those specs never took the CREATE GAME path, before V13-3e
 * offered their maps or after. The server is `./sceneRoundHarness` on MAP=MP6 (its random fixed at 0.01, as theirs), an
 * EXTRACTION room by `missionlist.rdr`'s type 4; the SEAL's page leads, the Terrorist's page observes on a fixed fly camera.
 *
 * 1. The round opens with Hostage, Hostage2, Hostage3 as bodies 240-242 at their jail starts (`roomExtraction.test.ts`:
 *    (1750.26, 50.99, 1179.72), (1770.26, 50.99, 1169.72), (1770.26, 50.99, 1239.72)), on both pages; each page's HUD
 *    carries three hostage marks and one extraction mark (`hostageMarks`: Safety's centre, (810.26, -30.08, 1959.72)).
 * 2. The bars at the opening: `nohostagerescue` and `okhostagerescue` both on, in the room and on both pages, and the
 *    SEAL's FOLLOW across the bars refused by the room's own test (the harness's `order`, from his camera eye).
 * 3. The SEAL opens `cdoor1` from its leaf (the harness's `door`, the room's `useDoor`): DF-4's swap -- `nohostagerescue`
 *    off, `okhostagerescue` on -- in the room and on both pages (`roomHostageOrders.test.ts`'s MP6 case; red before DF-4).
 *    DF-13: the harness's `door` stands him on the shut leaf's first point (1732.6, 50.5, 1231.4) -- no stand a player
 *    takes; the box run of 2026-11-08 left the page's feet 7.6 u from the room's there and the walk never moved -- so he
 *    is put back at step 2's stand outside the bars and the page's feet waited on, as `fishHookRound.spec.ts` does after
 *    its doors.
 * 4. He walks in through the open door to a stand 15 u along the hostage's own route out (`standOn`), on the room's AI
 *    route made one his body walks (`walkway`, `./bodyWalkway`: through the doorway's middle, square to cdoor1's rest
 *    leaf, each point clear of the walls -- the AI route's points sit 1.7 u off the jamb, and the box run's walk stalled
 *    there), aims and taps the order as a player does (`orderFollow`: FOLLOW! offered on Hostage, X tapped): the
 *    hostage in state 9 with him as leader, in the room and on both pages.
 * 5. He walks the hostage's route out to Safety's centre, made a walkway the same way (`walkRoute`, W held, the look
 *    steered within the law), the follower kept within FOLLOW_NEAR and in state 9 at each waypoint; the hostage leaves the cell
 *    (its feet west of the bars, x < 1732). Both walks are walked offline on the room's walker by
 *    `match/test/extractionWalkway.test.ts`.
 * 6. The rescue: the room's `rescue` (Hostage, by the SEAL) with the hostage's cell in Safety (`zoneOf`, the harness's
 *    `zone`), the page's rescue count 1 on BOTH pages (`waitRescued`: 0x11 on the hostage list) and the HUD's hostage
 *    marks 3 -> 2 on both, the extraction mark kept.
 *
 * Not here (the plan's DF-12 section names them; the brief of 2026-11-08 scoped this spec to the order, the walk and the
 * rescue): the hostage kill's minute, the fuel barrel, access1's C4, the reset. The page's order path is
 * `hostageOrder.spec.ts`'s. Its `SEAT_OWED` (a seat dropped during the aim sweep) was `hostageHarness.ts` never rolling
 * the server's rate windows, cured 2026-11-16; a drop here would name the sweep's whys.
 */
const opened = new OpenedContexts();
const MAP = 'MP6';
const HAVE = haveMap(MAP);
const PORT = workerPort('DESERT_GLORY_ROUND_PORT', process.env['DESERT_GLORY_ROUND_PORT'], 8901);
const DIR = 'desert-glory-round';
const NO = 'worldmodel/nohostagerescue', OK = 'worldmodel/okhostagerescue';
const STARTS: V3[] = [[1750.26, 50.99, 1179.72], [1770.26, 50.99, 1169.72], [1770.26, 50.99, 1239.72]];
/** The jail's bars run along x ~1700-1740 (`roomHostageOrders.test.ts`'s pick from (1700, 70, 1190)); the door's sweep is x 1719.5-1745.6. */
const CELL_WEST_X = 1732;
/** DF-13 box 2: how far past Safety's centre the SEAL walks on, along his last leg, so the follower's rest is in the zone. */
const SAFETY_DEEPER = 30;
const rig = new SceneRoundRig(MAP, PORT, '0.01');

test.beforeAll(async () => { if (HAVE) await rig.start(); });
/** The freeze instrument's stop (`cdpTraceStart`), run before the contexts close so a failed walk's trace is kept. */
let stopTrace: (() => Promise<void>) | null = null;
// Two hooks, run in the order registered: the trace is stopped while its page is still open, then the contexts close
// (`test/e2eContextsClosed.test.ts` pins the second line's form, issue #91).
test.afterEach(async () => { await stopTrace?.().catch(() => undefined); stopTrace = null; });
test.afterEach(() => opened.closeAll());
test.afterAll(async () => { await opened.closeAll(); await rig.stop(); });

test('Desert Glory: cdoor1 swaps the bars on both pages; FOLLOW! tapped on Hostage; walked to Safety; the rescue on both pages and the mark gone', async ({ browser }) => {
  test.skip(!HAVE, 'needs MP6 and ZWEAPON under SOCOM_DISC');
  test.setTimeout(480_000);
  const out = (n: string) => test.info().outputPath(n);
  const go = (p: Page) => p.goto(`${TEST_ROOM}?mode=play&map=MP6&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  const a = await joinRoom(opened, browser, 'Alpha', go), b = await joinRoom(opened, browser, 'Bravo', go);
  const pages = [a, b];
  await expect.poll(async () => (await rig.room()).phase, { timeout: 120_000 }).toBe('play');
  for (const p of pages) await expect.poll(() => p.evaluate(() => window.__viewer.net?.()?.waiting ?? true), { timeout: 60_000 }).toBe(false);
  const seal = (await a.evaluate(() => window.__viewer.net!()!.team)) === 'seal' ? a : b, other = seal === a ? b : a;
  const sealId = await seal.evaluate(() => window.__viewer.net!()!.id);
  await seal.waitForTimeout(1500);                                             // past the round's start spawn (hostageOrder.spec)

  // 1. The opening: three hostages at their starts, on both pages; three hostage marks and Safety's on each HUD.
  const zones = await rig.zones();
  expect(zones.map((z) => z.name)).toEqual(['Safety']);
  const safety = zones[0]!.centre!;
  for (let k = 0; k < 3; k += 2) expect(safety[k]).toBeCloseTo([810.26, 0, 1959.72][k]!, 1);
  const hs0 = await rig.hostages();
  expect(hs0.map((h) => h.id)).toEqual([240, 241, 242]);
  for (const [i, h] of hs0.entries()) expect(flat(h.at, STARTS[i]!), `${h.name} at its start`).toBeLessThan(1);
  for (const p of pages) {
    await expect.poll(async () => (await pageHostages(p)).map((h) => h.id).sort(), { timeout: 10_000 }).toEqual([240, 241, 242]);
    await expect.poll(() => marksOf(p), { timeout: 10_000 }).toEqual({ hostage: 3, extraction: 1 });
  }
  const h = hs0[0]!;
  const camJail = { x: 1690, y: 110, z: 1290, yaw: -29, pitch: -26 };          // looking at the cell from the south-west
  await holdCamera(other, camJail);

  // 2. The bars at the opening; FOLLOW across them refused by the room's own test.
  const bars = async () => ({ room: await rig.active([NO, OK]), pages: await Promise.all(pages.map(async (p) => (await pageState(p, [NO, OK])).active)) });
  const barsBefore = await bars();
  expect(barsBefore.room).toEqual([true, true]);
  for (const s of barsBefore.pages) expect(s).toEqual([true, true]);
  const outside: V3 = [1700, STARTS[0]![1] + 1, h.at[2]];                     // west of the bars, at Hostage's z
  const standOutside = async (): Promise<void> => {
    await rig.call({ op: 'put', id: sealId, at: outside });
    await expect.poll(async () => flat(await feetOf(seal), outside), { timeout: 10_000 }).toBeLessThan(3);
    await seal.waitForTimeout(600);
  };
  await standOutside();
  const across = await rig.order(sealId, 0, 4);
  expect(across, 'FOLLOW across the shut bars refused').not.toBeNull();
  expect((await rig.hostages())[0]!.ai).not.toBe(HOSTAGE_FOLLOW_STATE);
  await shot(other, out, DIR, 'jail-observer-shut.png');
  await rig.events();

  // 3. cdoor1 opened from its leaf: DF-4's swap in the room and on both pages. (S2U_E2E_CDP_TRACE: the SEAL's page traced
  // from here through the walk in, where the A4500's page froze for 1.3 s.)
  // The instrument never fails the walk: a trace that cannot start or be written is lost, not a red (the re-review).
  stopTrace = await cdpTraceStart(seal, `desertGlory-door-to-stand-${Date.now()}.json`).catch(() => null);
  const door = await rig.call<{ door: number; accepted: boolean }>({ op: 'door', id: sealId, node: 'cdoor1' });
  expect(door.door, 'cdoor1 is a door of the room').toBeGreaterThanOrEqual(0);
  expect(door.accepted, 'cdoor1 used from its leaf').toBe(true);
  await expect.poll(() => rig.active([NO, OK]), { timeout: 5_000 }).toEqual([false, true]);
  for (const p of pages) await expect.poll(async () => (await pageState(p, [NO, OK])).active, { timeout: 10_000 }).toEqual([false, true]);
  const barsAfter = await bars();
  await other.waitForTimeout(1500);                                             // the leaf's swing
  await shot(other, out, DIR, 'jail-observer-open.png');
  await standOutside();                                                         // DF-13: off the leaf, the page and the room agreed

  // 4. In through the open door to the stand on the hostage's route out; FOLLOW! offered on Hostage and tapped.
  const out1 = await rig.route(h.at, safety);
  expect(out1.points, "the hostage's route to Safety (the AI grid)").not.toBeNull();
  expect(out1.links).toBe(0);
  const stand = standOn(out1.points!, 15);
  const routeIn = await rig.route(await feetOf(seal), stand);
  expect(routeIn.points, 'a route from the bars into the cell').not.toBeNull();
  const wayIn = await rig.walkway([...routeIn.points!, stand]);
  await walkRoute(seal, wayIn.points, { ...wayIn.walk, room: rig });
  await stopTrace?.().catch(() => undefined); stopTrace = null;
  const now = await hostageNow(rig, seal, 0);
  console.log(`${h.name} moved ${flat(h.at, now.at).toFixed(2)} u before the order`);
  const order = await orderFollow(seal, now);
  const led = (await rig.hostages())[0]!;
  expect([led.ai, led.leader]).toEqual([HOSTAGE_FOLLOW_STATE, sealId]);
  for (const p of pages) await expect.poll(async () => (await pageHostages(p)).find((x) => x.id === h.id)?.leader ?? null, { timeout: 3_000 }).toBe(sealId);
  await shot(seal, out, DIR, 'jail-seal-ordered.png');

  // 5. Walked out to Safety, the follower kept up at each waypoint; it leaves the cell.
  let westmost = Infinity;
  const orderedAt = (await rig.hostages())[0]!.at, trail = leaderTrail();
  trail.add(await feetOf(seal));
  const follow = async (): Promise<boolean> => {                                // DF-13 box 2: kept, or not yet started (followerKept)
    const x = (await rig.hostages())[0]!, me = await feetOf(seal);
    westmost = Math.min(westmost, x.at[0]);
    return followerKept(x, me, orderedAt, trail.add(me));
  };
  const walk = await rig.route(await feetOf(seal), safety);
  expect(walk.points, 'the route to Safety from the stand').not.toBeNull();
  // DF-13 box 2: the route's cells step off the deck's east edge, (1690.3, 29.9, 1439.7) to (1690.3, -0.2, 1449.7) (`climbOf`
  // 3.0 on the cells); what the walk meets is the floor walked under the walkway: no rise over the step, no drop that hurts.
  const climb = climbOf(walk.points!);
  const wayOut = await rig.walkway(walk.points!);
  expect(wayOut.heights.rise, `no rise over the step (${JSON.stringify(wayOut.heights.riseAt)})`).toBeLessThanOrEqual(wayOut.limits.rise);
  expect(wayOut.heights.drop, `no drop that hurts (${JSON.stringify(wayOut.heights.dropAt)})`).toBeLessThan(wayOut.limits.drop);
  await walkRoute(seal, wayOut.points, { ...wayOut.walk, follow, followMs: 25_000, room: rig });
  // At Safety's centre the follower rests about 34 u behind -- on MP6, east of the zone's cells (x 765.3-845.3; offline,
  // match `extractionWalkway.test.ts`): the SEAL walks on SAFETY_DEEPER u along his last leg, inside the zone.
  const [la, lb] = [wayOut.points.at(-2)!, wayOut.points.at(-1)!], ll = flat(la, lb);
  await walkTo(seal, [lb[0] + ((lb[0] - la[0]) / ll) * SAFETY_DEEPER, lb[1], lb[2] + ((lb[2] - la[2]) / ll) * SAFETY_DEEPER], { room: rig });
  expect(westmost, 'the hostage left the cell (west of the bars)').toBeLessThan(CELL_WEST_X);

  // 6. The rescue: the room's, in Safety; both pages count it; each HUD's hostage marks 3 -> 2.
  await expect.poll(async () => (await rig.hostages())[0]!.rescued, { timeout: 30_000 }).toBe(true);
  const rescued = (await rig.hostages())[0]!;
  expect(rescued.zone).toEqual(['Safety']);
  expect(await zoneOf(rig, seal)).toEqual(['Safety']);
  await expect.poll(async () => { await rig.events(); return rig.sent.filter((e) => e.type === 'rescue').map((e) => [e['hostage'], e['by']]); }, { timeout: 5_000 })
    .toEqual([[h.id, sealId]]);
  const counts = await waitRescued(pages, 1);
  expect(counts).toEqual([1, 1]);
  for (const p of pages) await expect.poll(() => marksOf(p), { timeout: 5_000 }).toEqual({ hostage: 2, extraction: 1 });
  await holdCamera(other, { x: safety[0] + 60, y: safety[1] + 60, z: safety[2] + 90, yaw: 33, pitch: -30 });
  await other.waitForTimeout(800);
  await shot(other, out, DIR, 'safety-observer-rescued.png');
  await shot(seal, out, DIR, 'safety-seal-rescued.png');

  readout(out, DIR, {
    map: MAP, seal: sealId, safety, starts: hs0, bars: { before: barsBefore, after: barsAfter }, across, door, stand,
    routeIn: routeIn.points, wayIn: wayIn.points, walk: walk.points, wayOut: wayOut.points, climb, order, westmost, rescued, counts,
    marks: await Promise.all(pages.map((p) => marksOf(p))), sent: rig.sent,
  });
});
