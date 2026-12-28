import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { haveMap, holdCamera, joinRoom, pageState, readout, SceneRoundRig, shot } from './sceneRoundRig';
import { TEST_ROOM } from './urls';

/**
 * r0004 parity A18 (research 376 §4): The Ruins' comms tower blown in a real room, two rendered pages (`./sceneRoundHarness`,
 * MAP=MP12). `tower_hitme` is dealt an explosion hit through the room's own world; each page holds a fixed camera on the
 * tower, shot before, at 1 s (the pieces in the air) and at 11 s (at rest, past their 10 s lifetime). A filming instrument:
 * it asserts the death and that the pieces stay on in the room and on both pages; where they fly is
 * `../test/ruinsTowerFlight.devdisc.test.ts`'s.
 */
const opened = new OpenedContexts();
const HAVE = haveMap('MP12');
const PORT = workerPort('RUINS_TOWER_PORT', process.env['RUINS_TOWER_PORT'], 8896);
const DIR = 'ruins-tower';
const rig = new SceneRoundRig('MP12', PORT, '0.01');

test.beforeAll(async () => { if (HAVE) await rig.start(); });
test.afterEach(() => opened.closeAll());
test.afterAll(async () => { await opened.closeAll(); await rig.stop(); });

test("The Ruins: the comms tower's death -- its three pieces thrown, and lying there at eleven seconds", async ({ browser }) => {
  test.skip(!HAVE, 'needs MP12 and ZWEAPON under SOCOM_DISC');
  test.setTimeout(240_000);
  const out = (n: string) => test.info().outputPath(n);
  const go = (p: Page) => p.goto(`${TEST_ROOM}?mode=play&map=MP12&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  const pages = [await joinRoom(opened, browser, 'Alpha', go), await joinRoom(opened, browser, 'Bravo', go)];
  await expect.poll(async () => (await rig.room()).phase, { timeout: 120_000 }).toBe('play');
  const parts = (await rig.call<{ paths: string[] }>({ op: 'nodes', match: 'tower_parts/part' })).paths.filter((p) => /\/part[123]$/.test(p));
  expect(parts, "tower_part_fly's three pieces").toHaveLength(3);
  // The pieces stand over (2144, 2054), 131 to 155 high (the disc's part1..3): one camera south, one east.
  const cams = [{ x: 2144, y: 135, z: 2174, yaw: 0, pitch: -8 }, { x: 2264, y: 135, z: 2054, yaw: 90, pitch: -8 }];
  for (const [i, p] of pages.entries()) await holdCamera(p, cams[i]!);
  await pages[0]!.waitForTimeout(1500);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `tower-cam${i}-before.png`);
  expect(await rig.call({ op: 'hit', anim: 'tower_hitme', rating: 50 })).toMatchObject({ applied: true, died: true });
  await pages[0]!.waitForTimeout(1000);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `tower-cam${i}-after-1s.png`);
  await pages[0]!.waitForTimeout(10_000);
  for (const [i, p] of pages.entries()) await shot(p, out, DIR, `tower-cam${i}-after-11s.png`);
  const after = { room: await rig.active(parts), pages: await Promise.all(pages.map((p) => pageState(p, parts))) };
  readout(out, DIR, { map: 'MP12', parts, cams, after });
  expect(after.room).toEqual([true, true, true]);
  for (const s of after.pages) expect(s.active).toEqual([true, true, true]);
});
