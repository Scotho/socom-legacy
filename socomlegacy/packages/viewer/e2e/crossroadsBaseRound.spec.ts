import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { TICK_HZ } from '../src/net/protocol';
import { explosionsAt, haveMap, holdCamera, joinRoom, pageState, readout, SceneRoundRig, shot } from './sceneRoundRig';
import { TEST_ROOM } from './urls';

/**
 * V0415-E2E, MP72 Crossroads (product track: a browser repro of research 386; it changes nothing the game does). A real
 * room (`./sceneRoundHarness`, MAP=MP72, its random fixed at 0.5 as the dev-disc pin's reach case fixes it), two
 * rendered pages on fixed fly cameras at the terrorist base, shot before and after. The SEAL plants the bomb at the base (the harness's
 * pickup and placement as `demolitionBlast.spec.ts`'s; the room's own 30 s fuse) and stands 160 u north-north-east of
 * the base's `healthy` node on the deck at y 24 there; the Terrorist on the ground 160 u south (y 0, its only surface).
 * Both stand on a surface: line 1 (NADE-BLAST) runs to a point over the feet, so a body floating over its column takes
 * lines no player's can (was: the SEAL 160 u south at the ground under node y + 2 and the Terrorist 600 u east, 40 u up).
 *
 * - The bomb's blast kills the base (`destroy_terrorist_base`; research 332 §2). Planted on the base's floor, it reaches
 *   the SEAL on the deck and spares him (a room-level probe at the planted point and 10 u off it, on the floor and 1 u
 *   over it, 2026-11-13) and not the Terrorist -- recorded, not asserted.
 * - The base's death fires its own `MPBOMB` at its `healthy` node a tick on, before its swap (386 §3.2: `FIRE_WEAPON`,
 *   `WAIT 0.15`, the swap): the room tells both pages `sceneRound MPBOMB` there and each page explodes its copy there
 *   (`GrenadeThrower.fireScene`); from the node + 1.0 (`blastPoint`, LATER 992) both its lines reach the SEAL on the deck
 *   -- a `blast` at the tick the round is told -- and spare the Terrorist grounded 160 u south, inside the radius: line 1
 *   descends and meets `terrorist_tent`'s ASPHALT top (y 14.312, PENETRATION 0) for any end up to 12.75 over his feet
 *   (open from 12.80), and the captures' bracket for that end tops at 11.35 (`sceneRoundsCrossroads.devdisc.test.ts`;
 *   research 386 §3.2, reading, pending review). Health recorded, not asserted.
 * - The base swaps (`healthy` off) in the room and on both pages; the bridges (`seal_demo_1`, `terrorist_demo_1`) are
 *   untouched -- no node of theirs off its opening flag, in the room or on a page.
 *
 * Against `main` (before V13-3): no `sceneRound` is sent, no page explodes a copy at the node, and no `blast` reaches the
 * SEAL at its tick (on `main` the base's round is never fired) -- those assertions fail; the swap and the bridges hold
 * there too.
 */
const opened = new OpenedContexts();
const MAP = 'MP72';
const HAVE = haveMap(MAP);
const PORT = workerPort('CROSSROADS_BASE_ROUND_PORT', process.env['CROSSROADS_BASE_ROUND_PORT'], 8899);
const DIR = 'crossroads-base-round';
const BASE = 'worldmodel/terrorist_base/crates_weapons=crates_weapons';
const rig = new SceneRoundRig(MAP, PORT, '0.5');

test.beforeAll(async () => { if (HAVE) await rig.start(); });
test.afterEach(() => opened.closeAll());
test.afterAll(async () => { await opened.closeAll(); await rig.stop(); });

test("Crossroads: the bomb at the terrorist base -- the base's own MPBOMB round reaches the deck 160 u north-north-east and spares the ground 160 u south, told to both pages; the swap; the bridges untouched", async ({ browser }) => {
  test.skip(!HAVE, 'needs MP72 and ZWEAPON under SOCOM_DISC');
  test.setTimeout(240_000);
  const out = (n: string) => test.info().outputPath(n);
  const go = (p: Page) => p.goto(`${TEST_ROOM}?mode=play&map=MP72&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  const a = await joinRoom(opened, browser, 'Alpha', go), b = await joinRoom(opened, browser, 'Bravo', go);
  const pages = [a, b];
  const sealPage = (await a.evaluate(() => window.__viewer.net!()!.team)) === 'seal' ? a : b;
  const seal = await sealPage.evaluate(() => window.__viewer.net!()!.id);
  const terrorist = await (sealPage === a ? b : a).evaluate(() => window.__viewer.net!()!.id);
  await expect.poll(async () => (await rig.room()).phase, { timeout: 120_000 }).toBe('play');
  // Everything that does not need the planted bomb first -- the node, the swap list, the spots, the Terrorist's put, the
  // cameras -- so the room's 30 s fuse starts only once the set-up left is the SEAL's put and the before-read (was: all of
  // it after the plant; on the Shadow PC's run 3 of 3 at d4ee3610a6 the base had swapped before 'before' was read).
  const node = (await rig.origin(`${BASE.slice('worldmodel/'.length)}/healthy`)).at;
  expect(node[1]).toBeCloseTo(13.812, 3);                                     // 386 §3.2's table
  const swap = (await rig.call<{ paths: string[] }>({ op: 'nodes', match: `${BASE}/` })).paths
    .filter((p) => /^(healthy|whats_left|parts)$/.test(p.slice(BASE.length + 1)));
  expect(swap).toContain(`${BASE}/healthy`);
  // The SEAL 160 u north-north-east (22.5 degrees off +z) on the deck at y 24 there (the ground at 12.9 under it has no
  // head room), the Terrorist on the ground 160 u south (its only surface, y 0).
  const nne: [number, number] = [node[0] + 160 * Math.sin(Math.PI / 8), node[2] + 160 * Math.cos(Math.PI / 8)];
  const deck = (await rig.ground(nne[0], nne[1])).find((y) => Math.abs(y - 24) < 0.01);
  expect(deck, 'the deck 160 u north-north-east').toBeDefined();
  const southColumn = await rig.ground(node[0], node[2] - 160);
  expect(southColumn, 'one surface 160 u south').toHaveLength(1);
  const south = southColumn[0]!;
  await rig.call({ op: 'put', id: terrorist, at: [node[0], south, node[2] - 160] });
  const cams = [
    { x: node[0] + 90, y: node[1] + 60, z: node[2] - 120, yaw: 143, pitch: -22 },
    { x: node[0] - 140, y: node[1] + 80, z: node[2] + 40, yaw: -74, pitch: -24 },
  ];
  for (const [i, p] of pages.entries()) await holdCamera(p, cams[i]!);
  await a.waitForTimeout(1500);
  expect((await rig.active([`${BASE}/healthy`]))[0], 'the base whole before the plant').toBe(true);

  type Bomb = { wire: { state: number; carrier: number | null; pos: [number, number, number]; detonateTick: number | null }; site: [number, number, number] };
  const bomb = () => rig.call<Bomb>({ op: 'bomb' });
  await expect.poll(async () => (await bomb()).wire?.state).toBe(1);
  const initial = await bomb();
  await rig.call({ op: 'put', id: seal, at: [initial.wire.pos[0] + 5, initial.wire.pos[1], initial.wire.pos[2]] });
  await expect.poll(async () => (await bomb()).wire.carrier).toBe(seal);
  await rig.call({ op: 'put', id: seal, at: [initial.site[0] + 10, initial.site[1], initial.site[2]] });
  await sealPage.waitForTimeout(500);
  expect((await rig.call<{ ok: boolean }>({ op: 'place', id: seal })).ok).toBe(true);
  await expect.poll(async () => (await bomb()).wire.state).toBe(3);
  const plantedWire = (await bomb()).wire, planted = plantedWire.pos;
  await rig.call({ op: 'put', id: seal, at: [nne[0], deck!, nne[1]] });
  await sealPage.waitForTimeout(500);
  const sealHp = (await rig.seat(seal)).hp;
  const sealBar = (await pageState(sealPage, [])).health;
  // The fuse's time left when 'before' is read: a set-up that overran it fails here, by name, not as a swapped base.
  const fuseLeft = (plantedWire.detonateTick! - (await rig.room()).tick) / TICK_HZ;
  expect(fuseLeft, `set-up overran the fuse (${fuseLeft.toFixed(1)} s left)`).toBeGreaterThan(2);
  const before = { room: await rig.active(swap), pages: await Promise.all(pages.map((p) => pageState(p, swap))) };
  expect(before.room[swap.indexOf(`${BASE}/healthy`)]).toBe(true);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `base-cam${i}-before.png`);
  await rig.events();

  // The room's own fuse.
  await expect.poll(async () => (await bomb()).wire.state, { timeout: 45_000, intervals: [250] }).toBe(5);
  await expect.poll(async () => { await rig.events(); return rig.sent.filter((e) => e.type === 'sceneRound').length; }, { timeout: 5_000 }).toBe(1);
  await a.waitForTimeout(800);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `base-cam${i}-after-0.8s.png`);
  await rig.events();
  const told = rig.sent.filter((e) => e.type === 'sceneRound');
  expect(told.map((e) => [e.to, e.kind])).toEqual([['all', 'MPBOMB']]);
  for (let k = 0; k < 3; k++) expect((told[0]!['at'] as number[])[k]).toBeCloseTo(node[k]!, 2);
  // The base's own round reaches the SEAL on the deck: a blast at the tick it was told (the bomb's, a tick before, recorded);
  // the Terrorist grounded 160 u south takes none (line 1 shut by the tent's top; the bomb's does not reach him either).
  const blasts = rig.sent.filter((e) => e.type === 'blast' && e.to === seal);
  expect(blasts.filter((e) => e.tick === told[0]!.tick), "the base round's blast (386 §3.2)").toHaveLength(1);
  expect(rig.sent.filter((e) => e.type === 'blast' && e.to === terrorist)).toEqual([]);
  const sealAfter = await rig.seat(seal);
  expect(sealAfter.alive).toBe(true);
  for (const p of pages) await expect.poll(async () => explosionsAt(await pageState(p, []), node).length, { timeout: 10_000 }).toBe(1);
  // The swap (after the round's WAIT 0.15), in the room and on both pages; the bridges untouched.
  await expect.poll(async () => (await rig.active([`${BASE}/healthy`]))[0], { timeout: 5_000 }).toBe(false);
  for (const p of pages) await expect.poll(async () => p.evaluate((h) => window.__viewer.worldActive(h), `${BASE}/healthy`), { timeout: 10_000 }).toBe(false);
  await a.waitForTimeout(2500);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `base-cam${i}-after-4s.png`);
  const roomStates = (await rig.call<{ states: { path: string; active: boolean }[] }>({ op: 'states' })).states;
  const pageStates = await Promise.all(pages.map((p) => p.evaluate(() => window.__viewer.worldStates() ?? [])));
  expect(roomStates.filter((s) => s.path.includes('_demo_')), 'the bridges in the room').toEqual([]);
  for (const ps of pageStates) expect(ps.filter((s) => s.path.includes('_demo_')), 'the bridges on a page').toEqual([]);
  const after = { room: await rig.active(swap), pages: await Promise.all(pages.map((p) => pageState(p, swap))) };

  readout(out, DIR, {
    map: MAP, planted, fuseLeft, site: initial.site, node, deck: [nne[0], deck, nne[1]], south, swap, before, after, seal: { id: seal, hpBefore: sealHp, hpAfter: sealAfter.hp, barBefore: sealBar, barAfter: (await pageState(sealPage, [])).health },
    roomStates, pageStates, blasts: blasts.map((e) => ({ tick: e.tick, base: e.tick === told[0]!.tick })), sent: rig.sent,
  });
});
