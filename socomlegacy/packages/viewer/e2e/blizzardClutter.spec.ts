import { expect, test, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { haveMap, holdCamera, joinRoom, readout, SceneRoundRig, shot, type V3 } from './sceneRoundRig';
import { turnTo } from './turnWithinLaw';
import { TEST_ROOM } from './urls';

/**
 * CLT-4, MP1 Blizzard's fir `alaska4d_tree02b` (product track: a rendered look and a regression guard -- an instrument;
 * it changes nothing the game does). Plan `docs/plans/clutter.md` CLT-4; research 422; LATER 997. Since CLT-2 the room's
 * and the page's hull hold the clutter the original walks for collision (`FUN_002d3cf0` over each cell's clutter list,
 * research 422) -- this fir's 8 polygons (3 trunk WOOD_THICK, 5 bough SNOWY_TREE) under the owner
 * `clutter/alaska4d_tree02b#<record>`, its record the one translated to (1875.09, 51.15, 1238.62)
 * (`../test/clutterCollision.disc.test.ts`). **Not parity proof**: how the original's body, camera, round and grenade
 * meet this fir is not yet measured running (the shadow rig's capture is owed, research 422 / LATER 997); every
 * assertion here is loose -- that the hull is in the way where it is now -- and every number is recorded for the
 * reviewer, not pinned.
 *
 * A real room (`./sceneRoundHarness`, MAP=MP1, its random fixed at 0.01), two rendered pages: Alpha the body driven
 * (walk mode, third person; its look turned within the law, `./turnWithinLaw`), Bravo the fixed fly camera beside it.
 * The fir's trunk is located first through the room's hull (`line` probes at y 78.21 across the trunk's z: the hits
 * under the fir's owner within 4 u of its translation's x), falling back to the translation.
 *
 * 1. A body run into the fir: Alpha put on the floor (the room's `ground`) 20 u +x of the trunk, facing -x, W held 6 s
 *    through the page's keyboard. Asserted: it walked (> 1 u), and neither the page's feet nor the room's ever come
 *    within a body radius (3.5) of the trunk's axis. The dev-disc walk (`../test/clutterCollision.disc.test.ts` leg b)
 *    leaves the line at the bough skirt's edge and slides round the fir about 10 u from its axis; whether the original
 *    holds the body there or lets it slide round is the Shadow rig's to measure (research 422 s7) -- the path is
 *    recorded, not asserted.
 * 2. The third-person camera backed into the fir: Alpha stood 4 u +x of the bough skirt (radius ~12), facing +x, S held
 *    1.5 s; the walk camera's eye-to-target distance and its pass (`camera()`, `../src/walk.ts` `WalkCameraState`)
 *    sampled, and the same at the open spot of 5 for comparison. Recorded only.
 * 3. A round into the trunk: Alpha 30 u +x, its look aimed at the trunk at y 78.21, one round through the page
 *    (`shoot()`, as `fire.spec.ts`). Asserted: the room's hull's line along it (`line`) meets the fir's owner, and the
 *    page's round stops (`hit`) between the trunk's far side and the skirt's near edge. The marks (`fire().decals`)
 *    before and after, and the shots, are recorded.
 * 4. A grenade off the trunk: Alpha 15 u +x throws one (`throwGrenade`) at the trunk; its bounces, explosions and a
 *    sampled trace of the grenade in the air recorded, and whether it came to rest on the near side -- not asserted.
 *    Skipped, said in the readout and an annotation, when the page throws none.
 * 5. The control: as 1 along the open line 40 u south (z - 40), its room line checked clear of any clutter owner first.
 *    Asserted: the body walks past the trunk's x.
 *
 * Its order: 1, 5, 2 (the tree, then the open spot), 3, 4 -- the grenade last, its blast near the thrower.
 * Run: `SOCOM_DISC=<disc> BLIZZARD_CLUTTER_PORT=5380 npx playwright test packages/viewer/e2e/blizzardClutter.spec.ts`
 * from `socomlegacy/`.
 */
const opened = new OpenedContexts();
const MAP = 'MP1';
const HAVE = haveMap(MAP);
const PORT = workerPort('BLIZZARD_CLUTTER_PORT', process.env['BLIZZARD_CLUTTER_PORT'], 5380);
const DIR = 'blizzard-clutter';
const TREE = 'alaska4d_tree02b';
/** The fir's record's translation (CLUTTER.ZAR; `../test/clutterCollision.disc.test.ts` `AT`). */
const AT: V3 = [1875.09, 51.15, 1238.62];
/** Its world box (research 422's census of the record). */
const BOX = { minX: 1863.5, maxX: 1886.42, minY: 51.15, maxY: 105.26, minZ: 1228.62, maxZ: 1250.67 };
/** Trunk height: the disc test's round line (c). */
const TRUNK_Y = 78.21;
/** The bough skirt's radius, about (the box's half-width). */
const SKIRT = 12;
const PREFIX = `clutter/${TREE}#`;
/** Yaws (degrees; yaw 0 looks down -z, `./hostageRoundOps` `yawToward`): -x and +x. */
const FACE_MINUS_X = 90, FACE_PLUS_X = -90;
const rig = new SceneRoundRig(MAP, PORT, '0.01');

type Hit = { path: string; t: number };
type LineRead = { oneSided: Hit[]; twoSided: Hit[] };
type Sample = { ms: number; page: V3 | null; room: V3 | null };

test.beforeAll(async () => { if (HAVE) await rig.start(); });
test.afterEach(() => opened.closeAll());
test.afterAll(async () => { await opened.closeAll(); await rig.stop(); });

const line = (from: V3, to: V3): Promise<LineRead> => rig.call<LineRead>({ op: 'line', from, to });
const atT = (from: V3, to: V3, t: number): V3 => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t];
const ours = (h: Hit): boolean => h.path.startsWith(PREFIX);
const pageFeet = (p: Page): Promise<V3 | null> => p.evaluate(() => {
  const f = window.__viewer.net?.()?.feet ?? null;
  return f ? [f[0]!, f[1]!, f[2]!] as [number, number, number] : null;
});

/** The highest surface of the room's hull over (x, z): the floor a seat is put on. */
async function floorAt(x: number, z: number): Promise<number> {
  const ys = await rig.ground(x, z);
  expect(ys.length, `a floor under (${x.toFixed(1)}, ${z.toFixed(1)})`).toBeGreaterThan(0);
  return ys[ys.length - 1]!;
}

/** Seat `id` put at `at` by the room, and its page's feet snapped there (`NetClient.reconcileFeet`). */
async function putSeat(page: Page, id: number, at: V3): Promise<void> {
  expect((await rig.call<{ ok: boolean }>({ op: 'put', id, at })).ok, `put ${JSON.stringify(at)}`).toBe(true);
  await expect.poll(async () => { const f = await pageFeet(page); return f ? Math.hypot(f[0] - at[0], f[2] - at[2]) : Infinity; }, { timeout: 10_000 }).toBeLessThan(3);
  await page.waitForTimeout(500);
}

/** `key` held on the page for `ms`, the page's feet and the room's for the seat sampled every ~50 ms. */
async function hold(page: Page, id: number, key: string, ms: number, also?: () => Promise<unknown>): Promise<{ samples: Sample[]; extra: unknown[] }> {
  await page.bringToFront();
  const samples: Sample[] = [], extra: unknown[] = [];
  const t0 = Date.now();
  await page.keyboard.down(key);
  try {
    while (Date.now() - t0 < ms) {
      samples.push({ ms: Date.now() - t0, page: await pageFeet(page), room: (await rig.seat(id))?.feet ?? null });
      if (also) extra.push(await also());
      await page.waitForTimeout(50);
    }
  } finally {
    await page.keyboard.up(key);
  }
  await page.waitForTimeout(600);
  samples.push({ ms: Date.now() - t0, page: await pageFeet(page), room: (await rig.seat(id))?.feet ?? null });
  return { samples, extra };
}

const minX = (s: Sample[], which: 'page' | 'room'): number => Math.min(...s.flatMap((x) => (x[which] ? [x[which]![0]] : [])));
const last = (s: Sample[]): Sample => s[s.length - 1]!;

/** The walk camera's read (`camera()`): the eye-to-target distance, the pass. */
const cameraRead = (p: Page): Promise<{ distance: number; pass: { distance: number; hold: number }; eye: number[]; target: number[]; mode: string } | null> =>
  p.evaluate(() => {
    const c = window.__viewer.camera();
    if (!c) return null;
    return {
      distance: Math.hypot(c.eye[0] - c.target[0], c.eye[1] - c.target[1], c.eye[2] - c.target[2]),
      pass: { distance: c.pass.distance, hold: c.pass.hold }, eye: [...c.eye], target: [...c.target], mode: c.mode,
    };
  });

test(`Blizzard's fir ${TREE}: a body, the camera, a round and a grenade meet it; the open line beside it is clear`, async ({ browser }) => {
  test.skip(!HAVE, 'needs MP1 and ZWEAPON under SOCOM_DISC');
  test.setTimeout(300_000);
  const out = (n: string) => test.info().outputPath(n);
  const go = (p: Page) => p.goto(`${TEST_ROOM}?mode=play&map=MP1&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  const a = await joinRoom(opened, browser, 'Alpha', go), b = await joinRoom(opened, browser, 'Bravo', go);
  await expect.poll(async () => (await rig.room()).phase, { timeout: 120_000 }).toBe('play');
  const me = await a.evaluate(() => window.__viewer.net!()!.id), other = await b.evaluate(() => window.__viewer.net!()!.id);
  expect((await rig.seat(me)).alive, 'Alpha alive').toBe(true);
  if (await a.evaluate(() => window.__viewer.mode()) !== 'walk') expect(await a.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);

  // The trunk through the room's hull: across z at TRUNK_Y, the fir's hits within 4 u of the translation's x.
  const probes: { z: number; xs: number[]; paths: string[] }[] = [];
  for (let dz = -4; dz <= 4; dz += 0.25) {
    const z = AT[2] + dz, from: V3 = [AT[0] + 30, TRUNK_Y, z], to: V3 = [AT[0] - 30, TRUNK_Y, z];
    const hits = (await line(from, to)).twoSided.filter(ours);
    const near = hits.map((h) => ({ h, x: atT(from, to, h.t)[0] })).filter((q) => Math.abs(q.x - AT[0]) < 4);
    probes.push({ z, xs: near.map((q) => q.x), paths: [...new Set(near.map((q) => q.h.path))] });
  }
  const trunkZs = probes.filter((p) => p.xs.length > 0), trunkXs = trunkZs.flatMap((p) => p.xs);
  const trunk = trunkZs.length > 0
    ? { x: (Math.min(...trunkXs) + Math.max(...trunkXs)) / 2, z: (trunkZs[0]!.z + trunkZs[trunkZs.length - 1]!.z) / 2, minX: Math.min(...trunkXs), maxX: Math.max(...trunkXs), from: 'the hull' }
    : { x: AT[0], z: AT[2], minX: AT[0] - 2.5, maxX: AT[0] + 2.5, from: 'the translation (no probe met the trunk)' };
  expect(Math.hypot(trunk.x - AT[0], trunk.z - AT[2]), "the trunk about the translation's x/z").toBeLessThan(2.5);
  const owner = probes.flatMap((p) => p.paths)[0]?.match(/^clutter\/[^/]+#\d+/)?.[0] ?? null;
  const cams = { tree: { x: trunk.x, y: AT[1] + 40, z: trunk.z - 75, yaw: 180, pitch: -14 }, open: { x: trunk.x, y: AT[1] + 40, z: trunk.z - 40 - 75, yaw: 180, pitch: -14 } };
  // Bravo's seat out of the way, 150 u north (its page flies).
  await rig.call({ op: 'put', id: other, at: [trunk.x, await floorAt(trunk.x, trunk.z + 150), trunk.z + 150] });

  // 1. The body run into the fir from 20 u +x.
  const start1: V3 = [trunk.x + 20, await floorAt(trunk.x + 20, trunk.z), trunk.z];
  await putSeat(a, me, start1);
  await turnTo(a, FACE_MINUS_X, 0);
  await holdCamera(b, cams.tree);
  await b.waitForTimeout(1000);
  await shot(a, out, DIR, 'run-a-before.png');
  await shot(b, out, DIR, 'run-b-before.png');
  const run = await hold(a, me, 'KeyW', 6000);
  await shot(a, out, DIR, 'run-a-after.png');
  await shot(b, out, DIR, 'run-b-after.png');
  const axis = (which: 'page' | 'room'): number => Math.min(...run.samples.flatMap((x) => (x[which] ? [Math.hypot(x[which]![0] - trunk.x, x[which]![2] - trunk.z)] : [])));
  const runRead = { start: start1, stopped: last(run.samples), minPageX: minX(run.samples, 'page'), minRoomX: minX(run.samples, 'room'), closestRoom: axis('room'), closestPage: axis('page') };
  expect(start1[0] - runRead.minRoomX, `the body walked: ${JSON.stringify(runRead.stopped)}`).toBeGreaterThan(1);
  // Held off the trunk, or turned round it (CLT-2 leg b: slides round at ~10 u) -- never within a body radius of its axis.
  expect(runRead.closestRoom, `the room's body off the trunk's axis: ${JSON.stringify(runRead)}`).toBeGreaterThan(3.5);
  expect(runRead.closestPage, `the page's body off the trunk's axis: ${JSON.stringify(runRead)}`).toBeGreaterThan(3.5);

  // 5. The control: the open line 40 u south, clear of any clutter in the room's hull.
  const openZ = trunk.z - 40;
  const start5: V3 = [trunk.x + 20, await floorAt(trunk.x + 20, openZ), openZ];
  const openLines = [await line([start5[0], start5[1] + 4, openZ], [trunk.x - 30, start5[1] + 4, openZ]), await line([start5[0], start5[1] + 12, openZ], [trunk.x - 30, start5[1] + 12, openZ])];
  expect(openLines.flatMap((l) => l.twoSided).filter((h) => h.path.startsWith('clutter/')), 'the open line: no clutter on it').toEqual([]);
  await putSeat(a, me, start5);
  await turnTo(a, FACE_MINUS_X, 0);
  await holdCamera(b, cams.open);
  await b.waitForTimeout(1000);
  await shot(a, out, DIR, 'open-a-before.png');
  await shot(b, out, DIR, 'open-b-before.png');
  const open = await hold(a, me, 'KeyW', 6000);
  await shot(a, out, DIR, 'open-a-after.png');
  await shot(b, out, DIR, 'open-b-after.png');
  const openRead = { start: start5, lines: openLines, stopped: last(open.samples), minPageX: minX(open.samples, 'page'), minRoomX: minX(open.samples, 'room') };
  expect(openRead.minRoomX, `the room's body walked past the trunk's x on the open line: ${JSON.stringify(openRead.stopped)}`).toBeLessThan(trunk.x - 1);

  // 2. The camera backed into the boughs: 4 u +x of the skirt, facing +x, S held; then the same at the open spot.
  const backs: Record<string, unknown> = {};
  for (const [name, z] of [['tree', trunk.z], ['open', openZ]] as const) {
    const at: V3 = [trunk.x + SKIRT + 4, await floorAt(trunk.x + SKIRT + 4, z), z];
    await putSeat(a, me, at);
    await turnTo(a, FACE_PLUS_X, 0);
    await holdCamera(b, name === 'tree' ? cams.tree : cams.open);
    await a.waitForTimeout(800);
    const standing = await cameraRead(a);
    await shot(a, out, DIR, `camera-${name}-a-standing.png`);
    const back = await hold(a, me, 'KeyS', 1500, () => cameraRead(a));
    await shot(a, out, DIR, `camera-${name}-a-backed.png`);
    await shot(b, out, DIR, `camera-${name}-b-backed.png`);
    const reads = back.extra as Awaited<ReturnType<typeof cameraRead>>[];
    backs[name] = {
      at, standing, backed: await cameraRead(a), stopped: last(back.samples),
      least: Math.min(...reads.flatMap((r) => (r ? [r.distance] : []))), reads, samples: back.samples,
    };
  }

  // 3. A round into the trunk from 30 u +x, its look on the trunk at TRUNK_Y.
  const start3: V3 = [trunk.x + 30, await floorAt(trunk.x + 30, trunk.z), trunk.z];
  await putSeat(a, me, start3);
  await turnTo(a, FACE_MINUS_X, 0);
  const eye = (await cameraRead(a))?.eye ?? [start3[0], start3[1] + 15.4, start3[2]];
  const aim = (Math.atan2(TRUNK_Y - eye[1]!, Math.hypot(eye[0]! - trunk.x, eye[2]! - trunk.z)) * 180) / Math.PI;
  await turnTo(a, FACE_MINUS_X, aim);
  await holdCamera(b, { x: trunk.x + 15, y: TRUNK_Y + 10, z: trunk.z - 45, yaw: 180, pitch: -8 });
  await a.waitForTimeout(800);
  const roomLine = await line([start3[0], TRUNK_Y, trunk.z], [trunk.x - 10, TRUNK_Y, trunk.z]);
  expect(roomLine.twoSided.some(ours), `the room's line at y ${TRUNK_Y} meets ${PREFIX}*: ${JSON.stringify(roomLine.twoSided)}`).toBe(true);
  const decalsBefore = await a.evaluate(() => window.__viewer.fire().decals);
  await shot(a, out, DIR, 'round-a-before.png');
  await shot(b, out, DIR, 'round-b-before.png');
  await a.bringToFront();
  const round = await a.evaluate(() => window.__viewer.shoot());
  expect(round, 'the page fired one round').not.toBeNull();
  const along = round ? await line(round.from as V3, round.to as V3) : null;
  await a.waitForTimeout(600);
  await shot(a, out, DIR, 'round-a-after.png');
  await shot(b, out, DIR, 'round-b-after.png');
  const fired = await a.evaluate(() => { const f = window.__viewer.fire(); return { decals: f.decals, lastHit: f.lastHit, shots: f.shots }; });
  const roundRead = { start: start3, eye, aim, roomLine, shot: round, along, alongFirst: along?.twoSided[0] ?? null, alongOurs: along?.twoSided.find(ours) ?? null, decalsBefore, fired };
  expect(round?.hit, `the round stopped: ${JSON.stringify(round)}`).not.toBeNull();
  expect(round!.hit!.point[0], 'at the fir: past its skirt\'s near edge').toBeLessThan(trunk.x + SKIRT + 1);
  expect(round!.hit!.point[0], 'at the fir: not past its trunk').toBeGreaterThan(trunk.minX - 1);

  // 4. A grenade at the trunk from 15 u +x (last: its blast is near the thrower).
  const start4: V3 = [trunk.x + 15, await floorAt(trunk.x + 15, trunk.z), trunk.z];
  await putSeat(a, me, start4);
  await turnTo(a, FACE_MINUS_X, 0);
  await holdCamera(b, cams.tree);
  await a.waitForTimeout(800);
  await shot(b, out, DIR, 'grenade-b-before.png');
  await rig.events();
  await a.bringToFront();
  const thrown = await a.evaluate(() => {
    const t = window.__viewer.throwGrenade(0.5, true);         // its callbacks stay on the page: the plain fields only
    return t ? { from: [...t.from], velocity: [...t.velocity], power: t.power, item: t.item, aimSin: t.aimSin } : null;
  });
  let grenadeRead: Record<string, unknown>;
  if (!thrown) {
    const why = 'the page threw no grenade (throwGrenade answered null: none in the kit or the gate refused)';
    test.info().annotations.push({ type: 'skipped leg', description: `4: ${why}` });
    grenadeRead = { skipped: why };
  } else {
    const trace: { ms: number; live: { pos: number[]; state: string; bounces: number }[] }[] = [];
    const t0 = Date.now();
    let shotMid = false;
    while (Date.now() - t0 < 6000) {
      const live = await a.evaluate(() => window.__viewer.grenade().live.map((g) => ({ pos: [...g.pos], state: String(g.state), bounces: g.bounces })));
      trace.push({ ms: Date.now() - t0, live });
      if (!shotMid && Date.now() - t0 > 1500) { shotMid = true; await shot(b, out, DIR, 'grenade-b-1.5s.png'); }
      await a.waitForTimeout(100);
    }
    await shot(b, out, DIR, 'grenade-b-after.png');
    const g = await a.evaluate(() => { const s = window.__viewer.grenade(); const l = s.lastThrow; return { lastThrow: l ? { from: [...l.from], velocity: [...l.velocity], power: l.power, item: l.item, clip: l.clip, pitchDeg: l.pitchDeg, speed: l.speed, range: l.range } : null, bounces: s.bounces, explosions: s.explosions.map((e) => ({ pos: [...e.pos], anim: e.anim })) }; });
    const lastSeen = [...trace].reverse().find((t) => t.live.length > 0)?.live[0]?.pos ?? null;
    const rest = g.explosions[g.explosions.length - 1]?.pos ?? lastSeen;
    grenadeRead = {
      thrown, ...g, trace, lastSeen, rest,
      nearSide: rest ? rest[0]! > trunk.maxX : null, bouncedAtTrunk: g.bounces.some((x) => Math.abs(x.pos[0] - trunk.x) < 4 && Math.abs(x.pos[2] - trunk.z) < 4),
      roomEvents: await rig.events(),
    };
  }

  readout(out, DIR, {
    map: MAP, tree: TREE, at: AT, box: BOX, owner, trunk, probes,
    run: { ...runRead, samples: run.samples }, open: { ...openRead, samples: open.samples }, camera: backs, round: roundRead, grenade: grenadeRead,
    sent: rig.sent,
  });
});
