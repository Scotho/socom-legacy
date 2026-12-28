import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { climbOf, flat, followerKept, leaderTrail, standOn, type V3 } from './hostageRoundOps';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import {
  feetOf, haveMap, holdCamera, hostageNow, joinRoom, marksOf, orderFollow, pageHostages, readout, SceneRoundRig, shot, waitRescued, walkRoute,
  zoneOf, type RoomHostage,
} from './sceneRoundRig';
import { TEST_ROOM } from './urls';

/**
 * DF-12, MP71 Fish Hook (product track: a two-client browser check of the DF lane's Extraction round; it changes nothing the
 * game does). LISTED, NOT YET RUN: the controller's browser slot runs it (the plan's DF-12 row; its record goes in the
 * plan's Log and under `agent-mail/evidence/dg-fishhook-readiness-2026-11-08/rounds/`). MP71 is not a committed fixture
 * before DF-2: without `RUN/MP71.ZDB` under `SOCOM_DISC` (or the fixtures) the test skips, and says so.
 *
 * The entry: MP71 is not in CREATE GAME yet (DF-14 offers it), so the two pages join the round as V13-3d's Blizzard and
 * Crossroads specs enter theirs -- the test room's join to the spec's own match server
 * (`/testroom?mode=play&map=MP71&view=modern&online=local&mp&server=...&devmode&noarmory`), never the lobby (those specs
 * never took the CREATE GAME path, before V13-3e or after). The server is `./sceneRoundHarness` on MAP=MP71 (random fixed
 * at 0.01), an EXTRACTION room; the SEAL's page leads, the Terrorist's page observes on a fixed fly camera.
 *
 * 1. The round opens with Hostage, Hostage2, Hostage3 (bodies 240-242) at their starts (DF-10's `roomExtraction` MP71
 *    case: (2114.58, 761.81), (2124.58, 791.81), (2094.58, 781.81)), on both pages; the room's kind-1 zones are Safety and
 *    Safety2 (research 190 §3.2's table), and each HUD carries three hostage marks and two extraction marks.
 * 2. The doors the hostages' route out passes, `door_ft_5` and `door_ft_2` (the route's points fall in both sweeps), and
 *    `door_rg_1` (Hostage2's route to the Safety cell crosses its rest leaf, x 2192-2206 at z 781.5-782), opened by the
 *    SEAL from each one's own leaf (the harness's `door`). DF-13: the two routes also cross a breach wall standing --
 *    Hostage's to Safety2 through access2 (`access2/access_point/good_parts/di_good`, x 1687-1729 at z ~824), Hostage2's
 *    through access3 (`access3/access_frontgate/good_parts/di_good`) -- so each is blown first, C4 a unit over its action's
 *    node (`access_action2`, `access_action3`: the harness's `action`, actions.rdr) through the room's own `blast` (the
 *    harness's `blast`, as `blizzardOuthouse.spec.ts` blows its can; `fishHookScene.devdisc.test.ts`'s AD-5 spot), and
 *    each `di_good` off in the room (DF-13's own row: "a hostage led through blown access2").
 * 3. Hostage to Safety2: the SEAL stood 15 u along its route out (`standOn`; the harness's `put`, a bounded move), the
 *    order tapped as a player does (`orderFollow`), the route walked to Safety2's centre with the follower kept up
 *    (`walkRoute`) -- DF-13: on the route made one his body walks (the harness's `walkway`, `./bodyWalkway`; the box run of
 *    2026-11-08 stalled the AI route as it is at (2079.3, 179, 722.6), the corner of the doorway at z ~720, and door_ft_2's
 *    open leaf lies on its cell (2134.6, 601.8)); the room's `rescue` with the cell in Safety2 only, both pages' rescue
 *    count 1, each HUD's hostage marks 3 -> 2. The route's point at AI cell (0,165,106), (1614.6, 118.5, 1011.8), is
 *    `bush_med`'s top stored as walkable soil (RESEARCH-FH-ROUTES, 2026-11-08): the walkway casts its wall lines from the
 *    floor under it (110) and the walk takes the point on entering its cell, as the follower drops a point
 *    (`FUN_00567900` D:L429574-429592). Both walks are walked offline on the room's walker by
 *    `match/test/extractionWalkway.test.ts`.
 * 4. Hostage2 to Safety: the SEAL stood on Hostage2's route to DF-10's Safety cell (215,176) (its route from the start
 *    does not cross Safety2, read 2026-11-08 by a probe of the planner on the DF-2 fixture; Safety's centre cell (197,177)
 *    has no route from the starts), ordered, walked; the room's `rescue` with the cell in Safety only, both pages' count
 *    2, the hostage marks 2 -> 1, the extraction marks two throughout.
 *
 * Not here (the plan's DF-12 section names them; the brief of 2026-11-08 scoped this spec to the two zones' rescues): the
 * pane, the plank, the shared edge x 1299.579 (DF-10's room test holds it), the minute and the draw, the
 * reset. The page's order path is `hostageOrder.spec.ts`'s (its `SEAT_OWED`, a seat dropped during the aim sweep, was
 * `hostageHarness.ts` never rolling the server's rate windows, cured 2026-11-16); a drop here fails with the sweep's whys.
 */
const opened = new OpenedContexts();
const MAP = 'MP71';
const HAVE = haveMap(MAP);
const PORT = workerPort('FISH_HOOK_ROUND_PORT', process.env['FISH_HOOK_ROUND_PORT'], 8902);
const DIR = 'fish-hook-round';
const STARTS: V3[] = [[2114.58, 179.78, 761.81], [2124.58, 179.78, 791.81], [2094.58, 179.78, 781.81]];
/** DF-10's Safety cell (`roomExtraction.test.ts` SAFETY_CELL): inside Safety, reached from Hostage2's start. */
const SAFETY_CELL = { map: 0, x: 215, z: 176 };
const rig = new SceneRoundRig(MAP, PORT, '0.01');

test.beforeAll(async () => { if (HAVE) await rig.start(); });
test.afterEach(() => opened.closeAll());
test.afterAll(async () => { await opened.closeAll(); await rig.stop(); });

test('Fish Hook: door_ft_5 and door_ft_2 opened; Hostage led to Safety2 and Hostage2 to Safety -- each rescue in one zone, on both pages, its mark gone', async ({ browser }) => {
  test.skip(!HAVE, 'needs MP71 and ZWEAPON under SOCOM_DISC (MP71 is a fixture from DF-2)');
  test.setTimeout(600_000);
  const out = (n: string) => test.info().outputPath(n);
  const go = (p: Page) => p.goto(`${TEST_ROOM}?mode=play&map=MP71&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  const a = await joinRoom(opened, browser, 'Alpha', go), b = await joinRoom(opened, browser, 'Bravo', go);
  const pages = [a, b];
  await expect.poll(async () => (await rig.room()).phase, { timeout: 120_000 }).toBe('play');
  for (const p of pages) await expect.poll(() => p.evaluate(() => window.__viewer.net?.()?.waiting ?? true), { timeout: 60_000 }).toBe(false);
  const seal = (await a.evaluate(() => window.__viewer.net!()!.team)) === 'seal' ? a : b, other = seal === a ? b : a;
  const sealId = await seal.evaluate(() => window.__viewer.net!()!.id);
  await seal.waitForTimeout(1500);

  // 1. The opening.
  const zones = await rig.zones();
  expect(zones.map((z) => z.name)).toEqual(['Safety', 'Safety2']);
  const safety2 = zones[1]!.centre!;
  const safetyAt = await rig.cell(SAFETY_CELL);
  expect(safetyAt, 'the Safety cell is stored').not.toBeNull();
  expect(await rig.zone(safetyAt!)).toEqual(['Safety']);
  expect(await rig.zone(safety2)).toEqual(['Safety2']);
  const hs0 = await rig.hostages();
  expect(hs0.map((h) => h.id)).toEqual([240, 241, 242]);
  for (const [i, h] of hs0.entries()) expect(flat(h.at, STARTS[i]!), `${h.name} at its start`).toBeLessThan(1);
  for (const p of pages) {
    await expect.poll(async () => (await pageHostages(p)).map((h) => h.id).sort(), { timeout: 10_000 }).toEqual([240, 241, 242]);
    await expect.poll(() => marksOf(p), { timeout: 10_000 }).toEqual({ hostage: 3, extraction: 2 });
  }
  await rig.events();

  // 2. The doors on the hostages' route out, each from its own leaf.
  const doors: Record<string, { door: number; accepted: boolean }> = {};
  for (const node of ['door_ft_5', 'door_ft_2', 'door_rg_1']) {
    doors[node] = await rig.call<{ door: number; accepted: boolean }>({ op: 'door', id: sealId, node });
    expect(doors[node]!.door, `${node} is a door of the room`).toBeGreaterThanOrEqual(0);
    expect(doors[node]!.accepted, `${node} used from its own leaf`).toBe(true);
    await seal.waitForTimeout(1500);                                          // the leaf's swing
  }
  // DF-13: the breach walls on the two routes blown, each a unit over its action's node, the SEAL the charge's owner.
  const breaches: Record<string, V3> = {};
  for (const [action, wall] of [['access_action2', 'worldmodel/access2/access_point=access_point/good_parts/di_good'], ['access_action3', 'worldmodel/access3/access_frontgate=access_frontgate/good_parts/di_good']] as const) {
    const node = await rig.action(action);
    expect(node, `${action} is an action of the map`).not.toBeNull();
    breaches[action] = [node![0], node![1] + 1, node![2]];
    expect((await rig.call<{ ok: boolean }>({ op: 'blast', id: sealId, kind: 'C4', at: breaches[action] })).ok).toBe(true);
    await expect.poll(async () => (await rig.active([wall]))[0], { timeout: 5_000, message: `${wall} blown` }).toBe(false);
  }

  /** One hostage led from its start to `goal`: stood on its route, ordered, walked, rescued in `zone` alone; both pages told. */
  const lead = async (index: number, goal: V3, zone: string, n: number) => {
    const h = (await rig.hostages())[index]!;
    const route = await rig.route(h.at, goal);
    expect(route.points, `${h.name}'s route to ${zone} (the AI grid)`).not.toBeNull();
    expect(route.links).toBe(0);
    const climb = climbOf(route.points!);
    expect(climb, 'no link a walk cannot take').toBeLessThan(1.5);
    const stand = standOn(route.points!, 15);
    await rig.call({ op: 'put', id: sealId, at: [stand[0], stand[1] + 1, stand[2]] });
    await expect.poll(async () => flat(await feetOf(seal), stand), { timeout: 10_000 }).toBeLessThan(3);
    await seal.waitForTimeout(600);
    const now = await hostageNow(rig, seal, index);
    console.log(`${h.name} moved ${flat(h.at, now.at).toFixed(2)} u before the order`);
    const order = await orderFollow(seal, now);
    for (const p of pages) await expect.poll(async () => (await pageHostages(p)).find((x) => x.id === h.id)?.leader ?? null, { timeout: 3_000 }).toBe(sealId);
    const orderedAt = (await rig.hostages())[index]!.at, trail = leaderTrail();
    trail.add(await feetOf(seal));
    const follow = async (): Promise<boolean> => {                            // DF-13 box 2: kept, or not yet started (followerKept)
      const me = await feetOf(seal);
      return followerKept((await rig.hostages())[index]!, me, orderedAt, trail.add(me));
    };
    const walk = await rig.route(await feetOf(seal), goal);
    expect(walk.points, `the route to ${zone} from the stand`).not.toBeNull();
    const way = await rig.walkway(walk.points!);
    await walkRoute(seal, way.points, { ...way.walk, follow, followMs: 25_000, room: rig });
    await expect.poll(async () => (await rig.hostages())[index]!.rescued, { timeout: 30_000 }).toBe(true);
    const rescued: RoomHostage = (await rig.hostages())[index]!;
    expect(rescued.zone, `${h.name}'s cell in ${zone} alone`).toEqual([zone]);
    const sealZone = await zoneOf(rig, seal);
    await expect.poll(async () => { await rig.events(); return rig.sent.filter((e) => e.type === 'rescue').map((e) => e['hostage']); }, { timeout: 5_000 })
      .toContain(h.id);
    expect(rig.sent.filter((e) => e.type === 'rescue' && e['hostage'] === h.id).map((e) => e['by'])).toEqual([sealId]);
    const counts = await waitRescued(pages, n);
    expect(counts).toEqual([n, n]);
    for (const p of pages) await expect.poll(() => marksOf(p), { timeout: 5_000 }).toEqual({ hostage: 3 - n, extraction: 2 });
    return { hostage: h, route: route.points, climb, stand, order, walk: walk.points, way: way.points, rescued, sealZone, counts };
  };

  // 3. Hostage to Safety2.
  const first = await lead(0, safety2, 'Safety2', 1);
  await holdCamera(other, { x: safety2[0] + 90, y: safety2[1] + 80, z: safety2[2] + 90, yaw: 45, pitch: -32 });
  await other.waitForTimeout(800);
  await shot(other, out, DIR, 'safety2-observer-rescued.png');
  await shot(seal, out, DIR, 'safety2-seal-rescued.png');

  // 4. Hostage2 to Safety (DF-10's cell), not through Safety2.
  const second = await lead(1, safetyAt!, 'Safety', 2);
  await holdCamera(other, { x: safetyAt![0] - 90, y: safetyAt![1] + 80, z: safetyAt![2] + 90, yaw: -45, pitch: -32 });
  await other.waitForTimeout(800);
  await shot(other, out, DIR, 'safety-observer-rescued.png');
  await shot(seal, out, DIR, 'safety-seal-rescued.png');

  readout(out, DIR, {
    map: MAP, seal: sealId, zones, safetyCell: SAFETY_CELL, safetyAt, starts: hs0, doors, breaches, first, second,
    marks: await Promise.all(pages.map((p) => marksOf(p))), sent: rig.sent,
  });
});
