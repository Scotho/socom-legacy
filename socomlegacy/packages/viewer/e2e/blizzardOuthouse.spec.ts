import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { explosionsAt, haveMap, holdCamera, joinRoom, pageState, readout, SceneRoundRig, shot, type V3 } from './sceneRoundRig';
import { TEST_ROOM } from './urls';

/**
 * V0415-E2E, MP1 Blizzard (product track: a browser repro of research 386; it changes nothing the game does). A real room
 * (`./sceneRoundHarness`, MAP=MP1, its random fixed at 0.01 as the dev-disc pins fix it) and two rendered pages, each on a
 * fixed fly camera at `outhouse1`, shot before and after:
 *
 * 1. A seat's C4 goes off at `outhouse1`'s `hitthecan` (through the room's own `blast`, as a set charge going off there:
 *    C4 Ammo's rating 18 against the shield 10, 386 §0 A4). The outhouse's death (386 §3, §3.1): `door_outhouse1`,
 *    `hitthecan` and `vishealthy` off, `toilet` on -- in the room and on both pages (the wire, 386 §6).
 * 2. The death's `FIRE_WEAPON c4` round (386 §3.2; LATER 63): the room tells both pages `sceneRound C4` at the toilet's
 *    node a tick on, and each page explodes its copy there (`GrenadeThrower.fireScene`).
 * 3. The fifteen `toilet_flypart1` parts (386 §3.3): each its own run's `NODE_CALLER`, faded from 1 s and off at ~2 s
 *    (`sceneDebris.devdisc.test.ts`: on at 1.9 s, off at 2.2 s) -- off in the room and on both pages within 4 s. Their
 *    flight flies on the page since LATER 1952 batch 5 (`SCENE_NODE_MOTION_PLACEHOLDER`): nothing here looks for it.
 * 4. The blown door refused (386 §4): a door packet on `door_outhouse1` from its leaf is refused by the room (no
 *    `doorUse`), while `door_outhouse3` (no controller, 386 §4 "Not changed") still swings.
 * 5. The terrorist base's round (386 §3.2, "the terrorist base"): `destroy_terrorist_base` killed by an explosion hit on
 *    its target (the dev-disc pin's instrument, `blizzardDestructibles.devdisc.test.ts`) fires `MPBOMB` at its `healthy`
 *    node (y 97.405, under the deck's top) a tick on; a seat 30 u east on the surface at 96.395 is reached by its blast --
 *    the one-sided line (`blastSeen`) -- and takes health (178 -> 170 at random 0.01), the room's `blast` and `hurt` sent
 *    to him and his page's health bar down. (At random 0.01 that one fragment lands on the head, 8 of 8, and he dies --
 *    the room's own outcome, recorded in the readout, not asserted: the dev-disc pin checks the total only.)
 *
 * Against `main` (before V13-3): 2, 3 (the parts stood drawn), 4 (the room swung the door) and 5 (no base round: no
 * `sceneRound`, no blast) fail; 1 holds there too.
 */
const opened = new OpenedContexts();
const MAP = 'MP1';
const HAVE = haveMap(MAP);
const PORT = workerPort('BLIZZARD_OUTHOUSE_PORT', process.env['BLIZZARD_OUTHOUSE_PORT'], 8898);
const DIR = 'blizzard-outhouse';
const HUT = (leaf: string): string => `worldmodel/outhouse1/alaska4d_outhouse_nodoor_2=alaska4d_outhouse_nodoor_2/${leaf}`;
const DEATH = [HUT('hitthecan'), HUT('vishealthy'), HUT('toilet'), 'worldmodel/door_outhouse1'];
const BASE = 'terrorist_base/tnt_dredge_group=tnt_dredge_group/healthy';
const rig = new SceneRoundRig(MAP, PORT, '0.01');

test.beforeAll(async () => { if (HAVE) await rig.start(); });
test.afterEach(() => opened.closeAll());
test.afterAll(async () => { await opened.closeAll(); await rig.stop(); });

test("Blizzard: a C4 at outhouse1 -- the death, the toilet's C4 round, the parts gone, the door refused; the base's round reaches 30 u east", async ({ browser }) => {
  test.skip(!HAVE, 'needs MP1 and ZWEAPON under SOCOM_DISC');
  test.setTimeout(240_000);
  const out = (n: string) => test.info().outputPath(n);
  const go = (p: Page) => p.goto(`${TEST_ROOM}?mode=play&map=MP1&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  const a = await joinRoom(opened, browser, 'Alpha', go), b = await joinRoom(opened, browser, 'Bravo', go);
  const pages = [a, b];
  await expect.poll(async () => (await rig.room()).phase, { timeout: 120_000 }).toBe('play');
  const ids = await Promise.all(pages.map((p) => p.evaluate(() => window.__viewer.net!()!.id)));
  const toilet = (await rig.origin(HUT('toilet'))).at;
  const can = (await rig.call<{ at: V3 | null }>({ op: 'centre', suffix: HUT('hitthecan') })).at!;
  expect(can, 'hitthecan has polygons').not.toBeNull();
  const parts = (await rig.call<{ paths: string[] }>({ op: 'nodes', match: 'outhouse1/' })).paths.filter((p) => /\/part\d+$/.test(p));
  expect(parts, 'the fifteen parts (386 §3)').toHaveLength(15);
  // Both seats well outside C4's 50 u (C4 Ammo's Explosion_Radius, 386 §3.2): 300 u north of the outhouse.
  for (const [k, id] of ids.entries()) await rig.call({ op: 'put', id, at: [toilet[0] + 40 * k, toilet[1] + 5, toilet[2] - 300] });
  const cams = [
    { x: toilet[0], y: toilet[1] + 20, z: toilet[2] + 60, yaw: 0, pitch: -15 },
    { x: toilet[0] + 60, y: toilet[1] + 20, z: toilet[2], yaw: 90, pitch: -15 },
  ];
  for (const [i, p] of pages.entries()) await holdCamera(p, cams[i]!);
  await a.waitForTimeout(1500);
  const watch = [...DEATH, ...parts];
  const before = { room: await rig.active(watch), pages: await Promise.all(pages.map((p) => pageState(p, watch))) };
  expect(before.room.slice(0, 4)).toEqual([true, true, false, true]);
  for (const s of before.pages) expect(s.active.slice(0, 4)).toEqual([true, true, false, true]);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `outhouse-cam${i}-before.png`);
  await rig.events();

  // 1. The C4 at hitthecan's polygons' centre, the SEAL's own (`Room.blast`).
  expect((await rig.call<{ ok: boolean }>({ op: 'blast', id: ids[0], kind: 'C4', at: can })).ok).toBe(true);
  await expect.poll(async () => (await rig.active(DEATH)), { timeout: 5_000 }).toEqual([false, false, true, false]);
  for (const p of pages) await expect.poll(async () => (await pageState(p, DEATH)).active, { timeout: 10_000 }).toEqual([false, false, true, false]);
  await a.waitForTimeout(600);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `outhouse-cam${i}-after-0.6s.png`);
  // 2. The toilet's C4 round: told to every page at the toilet's node; each page explodes its copy there.
  const rounds = (await rig.events()).filter((e) => e.type === 'sceneRound');
  expect(rounds.map((e) => [e.to, e.kind])).toEqual([['all', 'C4']]);
  for (let k = 0; k < 3; k++) expect((rounds[0]!['at'] as number[])[k]).toBeCloseTo(toilet[k]!, 2);
  for (const p of pages) await expect.poll(async () => explosionsAt(await pageState(p, []), toilet).length, { timeout: 10_000 }).toBe(1);
  // 3. The parts: off in the room and on both pages by ~2 s (each its own NODE_CALLER, 386 §3.3).
  await expect.poll(async () => (await rig.active(parts)).every((x) => !x), { timeout: 4_000 }).toBe(true);
  for (const p of pages) await expect.poll(async () => (await pageState(p, parts)).active.every((x) => x === false), { timeout: 6_000 }).toBe(true);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `outhouse-cam${i}-after-3s.png`);
  // 4. The blown door refused; the controller-less door_outhouse3 still swings.
  const blown = await rig.call<{ door: number; accepted: boolean }>({ op: 'door', id: ids[0], node: 'door_outhouse1' });
  const other = await rig.call<{ door: number; accepted: boolean }>({ op: 'door', id: ids[0], node: 'door_outhouse3' });
  expect(blown.door).toBeGreaterThanOrEqual(0);
  expect(blown.accepted, 'door_outhouse1 after the blow (386 §4)').toBe(false);
  expect(other.accepted, 'door_outhouse3, no controller').toBe(true);
  const after = { room: await rig.active(watch), pages: await Promise.all(pages.map((p) => pageState(p, watch))) };

  // 5. The terrorist base's own MPBOMB round, from under its deck, reaches a seat 30 u east on the surface at 96.395.
  const base = (await rig.origin(BASE)).at;
  expect(base[1]).toBeCloseTo(97.405, 3);
  const ground = (await rig.ground(base[0] + 30, base[2])).find((y) => Math.abs(y - 96.395) < 0.01);
  expect(ground, 'the surface at 96.395 30 u east (386 §3.2)').toBeDefined();
  const victim = ids[1]!, far = ids[0]!;
  await rig.call({ op: 'put', id: victim, at: [base[0] + 30, ground!, base[2]] });
  await rig.call({ op: 'put', id: far, at: [base[0] + 600, base[1] + 40, base[2]] });
  await holdCamera(b, { x: base[0] + 120, y: base[1] + 40, z: base[2] + 60, yaw: 63, pitch: -14 });
  await b.waitForTimeout(1000);
  const hpBefore = (await rig.seat(victim)).hp, farBefore = (await rig.seat(far)).hp;
  const barBefore = (await pageState(b, [])).health;
  await shot(b, out, DIR, 'base-cam-before.png');
  await rig.events();
  expect(await rig.call({ op: 'hit', anim: 'destroy_terrorist_base', rating: 50 })).toMatchObject({ applied: true, died: true });
  await expect.poll(async () => { await rig.events(); return rig.sent.filter((e) => e.type === 'blast' && e.to === victim).length; }, { timeout: 5_000 }).toBe(1);
  const baseRounds = rig.sent.filter((e) => e.type === 'sceneRound' && e.kind === 'MPBOMB');
  expect(baseRounds).toHaveLength(1);
  for (let k = 0; k < 3; k++) expect((baseRounds[0]!['at'] as number[])[k]).toBeCloseTo(base[k]!, 2);
  const hpAfter = (await rig.seat(victim)).hp;
  expect(hpAfter).toBeLessThan(hpBefore);
  if (hpBefore === 178) expect(hpAfter, 'the dev-disc pin at random 0.01').toBe(170);
  await expect.poll(async () => (await pageState(b, [])).health, { timeout: 5_000 }).toBeLessThan(barBefore);
  for (const p of pages) await expect.poll(async () => explosionsAt(await pageState(p, []), base).length, { timeout: 10_000 }).toBe(1);
  await b.waitForTimeout(500);
  await shot(b, out, DIR, 'base-cam-after.png');
  expect(rig.sent.filter((e) => e.type === 'blast' && e.to === far)).toEqual([]);
  expect((await rig.seat(far)).hp, 'the seat 600 u off: not reached').toBe(farBefore);

  readout(out, DIR, {
    map: MAP, toilet, can, parts, watch, before, after, doors: { blown, other },
    base: { at: base, ground, victim, hpBefore, hpAfter, barBefore, barAfter: (await pageState(b, [])).health },
    sent: rig.sent,
  });
});
