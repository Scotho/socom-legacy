import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { haveMap, holdCamera, joinRoom, pageState, readout, SceneRoundRig, shot, type V3 } from './sceneRoundRig';
import { TEST_ROOM } from './urls';

/**
 * V0415-E2E, MP72 Crossroads `b1_wc05` (product track: a browser repro of research 386; it changes nothing the game
 * does). A real room (`./sceneRoundHarness`, MAP=MP72, its random fixed at 0.01 as the dev-disc pins fix it), two
 * rendered pages on fixed fly cameras, an M67 gone off through the room's own `blast` (the harness's instrument: a thrown
 * grenade's blast at a point, owned by the other seat).
 *
 * The blast's line to a head is one-sided on this branch (`blastSeen`, `segmentHits`' `frontOnly`: research 386 §3.2,
 * the review's A -- `FUN_002d3030` D:L175276-175281, `FUN_00316e30` D:L215827-215828, research 281 §4.3): a face stops it
 * only when the blast is in front of the face's own normal, so "a blast from behind such a face now passes it, as the
 * original's does by this reading" (386 §3.2; the capture of a grenade behind MP72's one-faced `b1_wc05` that would
 * settle it is H421's -- this spec is not that capture).
 *
 * - One face: the arcade's west leg, `b1_wc05`'s face at x 1359.92 (normal -x, the walkable side the lesser x:
 *   `cameraThinPost.test.ts`), no back face -- the leg is the block behind it. The M67 15 u behind the face (inside the
 *   block, x 1375) against a seat 15 u in front of it on the arcade floor (42.5): the line to his head meets the face
 *   from behind, so it is clear -- the room's `blast` and his health down, in the room and on his page.
 * - The control, two faces: `b1_wc05`'s post at x 1481.30 (normal -x) / 1487.86 (normal +x), z 1699.42-1705.16, the
 *   floor 42.5 on both sides. The M67 on the floor west of it against a seat east of it: the line meets the post's west
 *   face from its front -- stopped, under either reading; no `blast`, his health kept.
 *
 * The harness's `line` read gives both readings' hits beside the room's outcome. Against `main` (the two-sided line):
 * the one-faced case's `blast` and health assertions fail (the face stops the line); the control holds there too.
 */
const opened = new OpenedContexts();
const MAP = 'MP72';
const HAVE = haveMap(MAP);
const PORT = workerPort('ONE_FACED_WALL_PORT', process.env['ONE_FACED_WALL_PORT'], 8900);
const DIR = 'one-faced-wall';
const FLOOR = 42.5, HEAD = 18.3;                         // the arcade's floor; the room's old standing head (`HEAD_OVER.stand`, retired by NADE-BLAST: now 15.884, line 1 to 11.48)
const ONE = { blast: [1375, 50.1, 1800] as V3, seat: [1345, FLOOR, 1800] as V3 };
const TWO = { blast: [1475, FLOOR + 0.1, 1702.3] as V3, seat: [1495, FLOOR, 1702.3] as V3 };
const FAR: V3 = [1430, FLOOR, 2400];
const rig = new SceneRoundRig(MAP, PORT, '0.01');
const head = (feet: V3): V3 => [feet[0], feet[1] + HEAD, feet[2]];

test.beforeAll(async () => { if (HAVE) await rig.start(); });
test.afterEach(() => opened.closeAll());
test.afterAll(async () => { await opened.closeAll(); await rig.stop(); });

test("Crossroads b1_wc05: an M67 behind the one-faced leg reaches a seat in front (the one-sided line); through the two-faced post it does not", async ({ browser }) => {
  test.skip(!HAVE, 'needs MP72 and ZWEAPON under SOCOM_DISC');
  test.setTimeout(240_000);
  const out = (n: string) => test.info().outputPath(n);
  const go = (p: Page) => p.goto(`${TEST_ROOM}?mode=play&map=MP72&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  const a = await joinRoom(opened, browser, 'Alpha', go), b = await joinRoom(opened, browser, 'Bravo', go);
  await expect.poll(async () => (await rig.room()).phase, { timeout: 120_000 }).toBe('play');
  const victimPage = a, victim = await a.evaluate(() => window.__viewer.net!()!.id), thrower = await b.evaluate(() => window.__viewer.net!()!.id);
  expect(await a.evaluate(() => window.__viewer.net!()!.team), 'the thrower an enemy: no friendly-fire gate').not.toBe(await b.evaluate(() => window.__viewer.net!()!.team));
  for (const [k, at] of [ONE.seat, TWO.seat].entries()) expect((await rig.ground(at[0], at[2])).some((y) => Math.abs(y - FLOOR) < 0.01), `floor ${k}`).toBe(true);
  await rig.call({ op: 'put', id: thrower, at: FAR });

  const one = await rig.call<{ oneSided: { path: string }[]; twoSided: { path: string }[] }>({ op: 'line', from: ONE.blast, to: head(ONE.seat) });
  const two = await rig.call<{ oneSided: { path: string }[]; twoSided: { path: string }[] }>({ op: 'line', from: TWO.blast, to: head(TWO.seat) });
  expect(one.oneSided, 'the one face, met from behind').toEqual([]);
  expect(one.twoSided.map((h) => h.path)).toContain('worldmodel/b1_wc05');
  expect(two.oneSided.map((h) => h.path), 'the post, met from its front').toContain('worldmodel/b1_wc05');

  // 1. The control first, two faces (the victim alive for it).
  expect((await rig.seat(victim)).alive, 'alive: the control means something').toBe(true);
  await rig.call({ op: 'put', id: victim, at: TWO.seat });
  await holdCamera(a, { x: 1484.6, y: 75, z: 1640, yaw: 180, pitch: -16 });
  await holdCamera(b, { x: 1530, y: 70, z: 1702.3, yaw: 90, pitch: -12 });
  await a.waitForTimeout(1500);
  const twoBefore = { hp: (await rig.seat(victim)).hp, bar: (await pageState(victimPage, [])).health };
  for (const [i, p] of [a, b].entries()) await shot(p, out, DIR, `two-face-cam${i}-before.png`);
  await rig.events();
  expect((await rig.call<{ ok: boolean }>({ op: 'blast', id: thrower, kind: 'M67', at: TWO.blast })).ok).toBe(true);
  const twoEvents = await rig.events();
  await a.waitForTimeout(1500);
  for (const [i, p] of [a, b].entries()) await shot(p, out, DIR, `two-face-cam${i}-after.png`);
  const twoAfter = { hp: (await rig.seat(victim)).hp, bar: (await pageState(victimPage, [])).health };
  expect(twoEvents.filter((e) => e.type === 'blast' && e.to === victim), 'the post: stopped').toEqual([]);
  expect(twoAfter.hp).toBe(twoBefore.hp);
  expect(twoAfter.bar).toBe(twoBefore.bar);
  // 2. One face (after the control: at random 0.01 its fragments land on the head and he dies, which ends the round).
  expect((await rig.seat(victim)).alive).toBe(true);
  await rig.call({ op: 'put', id: victim, at: ONE.seat });
  await holdCamera(a, { x: 1310, y: 75, z: 1800, yaw: -90, pitch: -14 });
  await holdCamera(b, { x: 1345, y: 70, z: 1740, yaw: 180, pitch: -12 });
  await a.waitForTimeout(1500);
  const oneBefore = { hp: (await rig.seat(victim)).hp, bar: (await pageState(victimPage, [])).health };
  for (const [i, p] of [a, b].entries()) await shot(p, out, DIR, `one-face-cam${i}-before.png`);
  await rig.events();
  expect((await rig.call<{ ok: boolean }>({ op: 'blast', id: thrower, kind: 'M67', at: ONE.blast })).ok).toBe(true);
  const oneEvents = await rig.events();
  const oneAfter = { hp: (await rig.seat(victim)).hp, bar: 0 };
  await a.waitForTimeout(600);
  for (const [i, p] of [a, b].entries()) await shot(p, out, DIR, `one-face-cam${i}-after.png`);
  expect(oneEvents.filter((e) => e.type === 'blast' && e.to === victim), "the one-sided line: reached (386 §3.2)").toHaveLength(1);
  expect(oneAfter.hp).toBeLessThan(oneBefore.hp);
  await expect.poll(async () => (await pageState(victimPage, [])).health, { timeout: 5_000 }).toBeLessThan(oneBefore.bar);
  oneAfter.bar = (await pageState(victimPage, [])).health;

  expect(rig.sent.filter((e) => e.type === 'blast' && e.to === thrower), 'the thrower, far off').toEqual([]);

  readout(out, DIR, { map: MAP, one: { ...ONE, line: one, before: oneBefore, after: oneAfter }, two: { ...TWO, line: two, before: twoBefore, after: twoAfter }, sent: rig.sent });
});
