import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { PAD_BUTTON } from './padStub';
import { workerPort } from './ports';
import { installStartupPads, padButtons } from './startupDevices';
import { turnOf, turnTo, turnToward } from './turnWithinLaw';
import { TEST_ROOM } from './urls';

/**
 * THE ACTION ORDER (OT.R128 as amended; the weekend plan's WM.R3, task WM-1 and `agent/action-order-victory`; the
 * hands-on list "NOT EXERCISED BY ANY TEST" of `docs/plans/2026-11-14-weekend-mega.md`). Pins today's behaviour (the
 * hands-on list, WM-HANDSON-SPECS); a browser-test adaptation, no page behaviour changes; written from a source reading,
 * first run on a box.
 *
 * What the source does today: the port picks by `ACTION_CONTEXT_ORDER` (`../src/actionContext.ts:76`: ... 'c4',
 * 'escortee', 'victory', 'pickup', 'pickup2', 'bombDrop'), the owner's ruling against the original's order
 * (`ACTION_CONTEXT_ORDER_READING`, `:64`, where the hostage's order came after both). The list's head is the action
 * (`ActionSelection.pick`, `:97-102`); the HUD draws the head and list[1], list[2] beside it (`../src/matchActions.ts:672-690`
 * feeds the list; `../src/hud.ts` `showPrompt`, `model.action` and `model.actionSides`). Cross held, a d-pad side's press
 * turns the list -- Left the head to the tail, Right the tail to the head (`../src/actionContext.ts:110-121`, fed by
 * `../src/matchActions.ts:641-644`; the d-pad's sides are the pad's `leanLeft` / `leanRight`: buttons 12-15 the d-pad, `../src/gamepad.ts:7`, its Left row the peek's, `../src/gamepad.ts:209`, the controls table).
 * Each context's prompt: `../src/actionContext.ts:143-155` (`contextPrompt`), through `../src/actionWiring.ts:183-186`;
 * the offers: `../src/actionWiring.ts:155-180` (`actionInputs`) -- the hostage's order the crosshair's
 * (`../src/hostagePage.ts:122-148`), the dance the room's offer (`../src/matchActions.ts:421`, match `room.ts:2622-2651`:
 * a dead enemy within `VICTORY_RANGE_SQUARED_READING`, `../src/victory.ts:21`), a weapon's TAKE a drop within
 * `PICKUP_REACH_READING` (20) in front of the feet (`../src/drops.ts:172-184`).
 *
 * The rig: `hostageOrder.spec.ts`'s -- two `/testroom` pages ONLINE on the tree's match server
 * (`./hostageHarness.ts`, MP6 Desert Glory, three hostages), the SEAL stood 15 u south of the first hostage by the room
 * (`place`), aimed onto it within NET-LOOK's law (`./turnWithinLaw` `turnTo`) until FOLLOW! is offered -- then the
 * harness's `arrange` (a browser-test adaptation: the other side's seat respawned at the first floor-checked spot in front
 * of the SEAL and to the side of the hostage's line, and killed by the SEAL through the room's own spawn and kill), so an
 * enemy corpse (the dance) and its weapon drop (the TAKE) lie beside the hostage. The spot is off the crosshair's line
 * so the corpse does not take the pick (`crosshairPick`, the nearest body on the ray, `../src/net/hostageOrder.ts:212`).
 * Then, within the elimination's hold (MP6: 2 + 20 + 1 s, `../src/net/rules.ts:133`, the dance offered until 'over',
 * match `room.ts:2623`):
 * 1. Action's head is the hostage's order (`escortee`), list[1] the dance, list[2] the first TAKE;
 * 2. Cross held, the d-pad's Left turns the head to the dance, Left again to the TAKE; Right twice back to the order --
 *    the d-pad still reaches the dance and the pickups. Cross is then let go on the order (its release fires the head;
 *    nothing of it is asserted here).
 *
 * The harness client and the page opener are this spec's own (the same shape as `hostageOrder.spec.ts`'s, whose helpers
 * are a spec's and not exported). Ports: the harness on `HANDSON_ACTION_ORDER_PORT` (`./ports` `workerPort`, 5409 by
 * default, in the specs' band 5304-5415, `./ports.ts:37-39`, a value no other spec uses).
 *
 * The known risk was `hostageOrder.spec.ts`'s SEAT_OWED (f96db3ce64): on that rig the harness seat was dropped and
 * re-seated during the aim sweep -- `room gone` about 1 s, then fresh start spawns. 2026-10-08 suspected the heartbeat;
 * it was the server's rate close (4005), cured by 817d8b5367 (hostageOrder.spec.ts:165; its fixmes are off). This
 * spec keeps its 2 s stand check (hostageOrder.spec.ts:191-203's) before the sweep, so a re-seat fails there with the
 * room's and the page's feet in its message, not later as a missing offer.
 *
 * What the box saw (s1d, 3daea3a7e9, 2026-11-15): the stand was lost one row after the place -- the room's feet and the
 * page's both back at a start slot -- and the frames held a SECOND `roundStart` (round 1, epoch 2, startTick 852) after
 * the first (epoch 1, startTick 605). A round 1 with a new epoch is `startRound(true)` (match `room.ts:10249-10259`),
 * reached from the waiting room (`firstRound`, `:9898-9903`, or the load barrier, `:9713`) or a finished match (`:9827`);
 * a second one so soon means the room went back to waiting between them -- `abandon()` (`:4288-4300`, which stands
 * every seat at a start slot, `spawn(p, 'start')`), from `abandonIfSideEmpty` (`:4269-4277`, a side with no seat) or the
 * waiting room's own check (`:9710`). Which of these ran is not known (the frames now log `abandoned`, `countdown`,
 * `left` and `joined` too); the stand was taken before the round settled. So the spec now waits for the round to settle
 * -- no new `roundStart` on either page for `ROUND_SETTLED_MS` -- before it places. This may be what SEAT_OWED saw on
 * hostageOrder.spec.ts; that is not claimed here.
 *
 * The second box run (9dc966a1df, 2026-11-15, --trace on; hub box/wm-ui-handson-misc-9dc966a1d/) found the rig's own
 * fault: between 20:30:45 and 20:31:17Z the frames hold epochs 1 to 6, each a `left` / `abandoned` / `joined` /
 * `roundStart` cycle about every 5 s -- the harness's server rate-closing its pages (4005; wm-swap's reading, the
 * controller's ruling), as `e2e/hostageHarness.ts` never reset the rate windows (SEAT_OWED). The cure is the harness's
 * own (817d8b5367, merged by f456721694: `server.resetRates()` each second); the fixme that held this case meanwhile
 * (1ccf048df3) is off.
 */

const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP6.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('HANDSON_ACTION_ORDER_PORT', process.env['HANDSON_ACTION_ORDER_PORT'], 5409);
/** `PICKUP_REACH_READING` (`../src/net/pickupRules.ts:19`): a drop is a TAKE within it of the feet. */
const PICKUP_REACH = 20;
/** The round settled: no new `roundStart` on either page for this long (the box's second round 1 came ~250 ticks after the first). */
const ROUND_SETTLED_MS = 8_000;

type V3 = [number, number, number];
interface RoomState {
  tick: number | null;
  players: { id: number; team: string; alive: boolean; feet: V3 }[];
  hostages: { id: number; at: V3; yaw: number; alive: boolean; ai: number; leader: number | null; unit: number }[];
}

const opened = new OpenedContexts();
test.afterEach(() => opened.closeAll());

let harness: ChildProcess | null = null;
const lines: string[] = [];
const frames: string[] = [];
/** When each page last heard a `roundStart` (wall clock, ms), by the page's name. */
const roundStartAt = new Map<string, number>();
const waiting: ((answer: Record<string, unknown>) => void)[] = [];

/** One request to the harness (`./hostageHarness.ts`'s line protocol), its answer. */
function call<T extends object>(req: Record<string, unknown>): Promise<T> {
  return new Promise<T>((ok, fail) => {
    if (!harness?.stdin?.writable) { fail(new Error('no harness')); return; }
    waiting.push((a) => ok(a as unknown as T));
    harness.stdin.write(`${JSON.stringify(req)}\n`);
  });
}

test.beforeAll(async () => {
  if (!HAVE) return;
  harness = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/hostageHarness.ts'], {
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT) }, stdio: 'pipe', detached: process.platform !== 'win32',
  });
  let buffered = '';
  harness.stdout!.on('data', (d: Buffer) => {
    buffered += d.toString();
    const parts = buffered.split('\n');
    buffered = parts.pop() ?? '';
    for (const l of parts.filter(Boolean)) {
      lines.push(l);
      let e: Record<string, unknown>;
      try { e = JSON.parse(l) as Record<string, unknown>; } catch { continue; }
      if ('re' in e) waiting.shift()?.(e);
    }
  });
  harness.stderr!.on('data', (d: Buffer) => lines.push(`stderr: ${d.toString()}`));
  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => fail(new Error('the harness did not start')), 60_000);
    harness!.stdout!.on('data', (d: Buffer) => { if (d.toString().includes('"harness ready"')) { clearTimeout(timer); ok(); } });
    harness!.on('exit', (code) => fail(new Error(`the harness exited ${code}: ${lines.slice(-5).join(' | ')}`)));
  });
});

test.afterAll(async () => {
  const h = harness;
  harness = null;
  if (!h?.pid || h.exitCode !== null) return;
  const gone = new Promise<void>((ok) => h.once('exit', () => ok()));
  try { h.stdin?.end(); } catch { /* gone */ }
  await Promise.race([gone, new Promise((ok) => setTimeout(ok, 3000))]);
  try { if (process.platform === 'win32') h.kill(); else process.kill(-h.pid, 'SIGTERM'); } catch { /* gone */ }
});

async function joinPage(browser: Browser, name: string): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 600 } }));
  await context.addInitScript((n) => { localStorage.setItem('s2u.mp.name', n); }, name);
  const page = await context.newPage();
  await installStartupPads(page);
  page.on('websocket', (ws) => ws.on('framereceived', (f) => {
    if (typeof f.payload !== 'string') return;
    if (/"type":"roundStart"/.test(f.payload)) roundStartAt.set(name, Date.now());
    if (/"type":"(roundStart|abandoned|countdown|left|joined|kill|eliminated|victoryOffer|drop)/.test(f.payload)) frames.push(`${name} ${new Date().toISOString().slice(11, 23)} ${f.payload.slice(0, 160)}`);
  }));
  await page.goto(`${TEST_ROOM}?mode=play&map=MP6&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.team ?? null), { timeout: 30_000 }).not.toBeNull();
  return page;
}

const feetOf = (p: Page): Promise<V3 | null> => p.evaluate(() => (window.__viewer.net!()?.feet ?? null) as V3 | null);
const offerOf = (p: Page) => p.evaluate(() => window.__viewer.net!()?.offer ?? null);
/** The HUD's action head and the two beside it (`../src/hud.ts` `showPrompt`: list[1], list[2]). */
const actionList = (p: Page) => p.evaluate(() => {
  const m = window.__viewer.hud().model;
  return { head: m.action, sides: (m.actionSides ?? []).map((s) => s.prompt as string) };
});
const seen = (p: Page) => p.evaluate(() => {
  const n = window.__viewer.net!();
  const m = window.__viewer.hud().model;
  return { offer: n?.offer ?? null, why: n?.offerWhy ?? null, head: m.action, sides: (m.actionSides ?? []).map((s) => s.prompt), victory: window.__viewer.victory().offer, feet: n?.feet ?? null };
});

test.skip(!HAVE, 'fixtures absent: run npm run extract-maps');

test('OT.R128 as amended: beside a hostage, an enemy corpse and its dropped weapon, Action gives the hostage\'s order first; Cross held, the d-pad reaches the dance and the TAKE', async ({ browser }) => {
  test.setTimeout(420_000);
  const a = await joinPage(browser, 'Alpha'), b = await joinPage(browser, 'Bravo');
  for (const p of [a, b]) {
    await expect.poll(() => p.evaluate(() => window.__viewer.net!()?.waiting ?? true), { timeout: 60_000 }).toBe(false);
    await expect.poll(() => p.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 30_000 }).toBe(true);
  }
  // Round 1 started on both (its start spawns every seat afresh: a stand taken before it is lost, hostageOrder.spec).
  for (const name of ['Alpha', 'Bravo']) await expect.poll(() => frames.some((f) => f.startsWith(name) && f.includes('"roundStart"')), { timeout: 60_000 }).toBe(true);
  // The round settled before the stand is taken (the box's run: a second round 1 re-spawned every seat after the place;
  // see the header): no new roundStart on either page for ROUND_SETTLED_MS, both pages playing and alive.
  await expect.poll(async () => {
    const last = Math.max(...['Alpha', 'Bravo'].map((n) => roundStartAt.get(n) ?? Date.now()));
    if (Date.now() - last < ROUND_SETTLED_MS) return false;
    for (const p of [a, b]) {
      if (await p.evaluate(() => window.__viewer.net!()?.waiting ?? true)) return false;
      if (!(await p.evaluate(() => window.__viewer.weaponSelect().gate.alive))) return false;
    }
    return true;
  }, { message: `the round settled (no new roundStart for ${ROUND_SETTLED_MS} ms): frames ${frames.slice(-12).join(' ; ')}`, timeout: 120_000, intervals: [1_000] }).toBe(true);
  console.log(`ACTION-ORDER round settled: frames ${frames.join(' ; ')}`);
  const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
  const seal = teamA === 'seal' ? a : b;
  const sealId = await seal.evaluate(() => window.__viewer.net!()!.id);
  await seal.bringToFront();
  await seal.waitForTimeout(1500);

  // The stand: 15 u south of the first hostage, as hostageOrder.spec stands it.
  const state0 = await call<RoomState>({ op: 'room' });
  expect(state0.hostages.length, 'the MP6 room has hostages (EXTRACTION)').toBe(3);
  const h = state0.hostages[0]!;
  const stand: V3 = [h.at[0], h.at[1], h.at[2] + 15];
  expect((await call<{ ok: boolean }>({ op: 'place', id: sealId, at: stand })).ok).toBe(true);
  await expect.poll(async () => { const f = await feetOf(seal); return f ? Math.hypot(f[0] - stand[0], f[2] - stand[2]) : Infinity; }, { timeout: 10_000 }).toBeLessThan(3);
  // The stand must hold 2 s, the room's feet and the page's (hostageOrder.spec.ts:191-203's check): SEAT_OWED's re-seat
  // (see the header) fails here, said, rather than as a missing offer after the sweep.
  const held: string[] = [];
  for (let i = 0; i < 8; i++) {
    await seal.waitForTimeout(250);
    const r = await call<RoomState>({ op: 'room' }), me = r.players.find((p) => p.id === sealId), f = await feetOf(seal);
    held.push(`${i}: room ${me ? `${me.alive ? 'alive' : 'dead'} ${me.feet.map((v) => v.toFixed(1)).join(',')}` : 'gone'} page ${f ? f.map((v) => v.toFixed(1)).join(',') : 'none'}`);
  }
  const standHeld = (await feetOf(seal).then((f) => (f ? Math.hypot(f[0] - stand[0], f[2] - stand[2]) : Infinity))) < 3;
  expect(standHeld, `the stand held 2 s (a re-seat here is hostageOrder.spec.ts's SEAT_OWED, not the action order): ${held.join(' | ')}; frames ${frames.slice(-12).join(' ; ')}`).toBe(true);

  // Aimed at the hostage within the law until FOLLOW! is offered.
  // R4P-301's foot plant (fc1506c838; it is the original's) slides the feet on a standing turn, so the aim is taken again
  // after the turn (`turnToward`, at most AIM_PASSES_MAX turns, before the sweep) and the feet are read where the turn left
  // them. A yaw taken once ended 6-11 degrees off the hostage at 15 u. This changes the TEST only.
  const yaw = await turnToward(seal, h.at, 0);
  const feet = (await feetOf(seal))!;
  let offer: Awaited<ReturnType<typeof offerOf>> = null;
  const whys: string[] = [];
  // #832 (ACTIONORDER-SWS-PC3, Shadow PC 3 on SwiftShader: 2 of 5 red, the FOLLOW! offer flickering off as 'no pick' --
  // the ray missing the hostage's capsule -- every run, red when a flicker lands in the d-pad rotation, which the list's
  // rebuild then undoes, src/actionContext.ts ActionSelection.pick): the sweep stopped at the FIRST pitch that offered,
  // the body's top edge, where the ray grazes it. hostageOrder.spec.ts's LATER 1279 fix (the owner's hands-on: "a player
  // aims at the BODY"): sweep on through the body -- the first and the last offered pitch, two misses in a row ending the
  // band -- and aim at the middle of that band. A change to the TEST only.
  // The sweep's floor is the STANDING aim limit, not an arbitrary bound: -70..60 (src/net/lookGate.ts aimPitchLimitsOf,
  // research 86 s6.1's 'stand' branch) -- a lower body cannot be aimed at, so a band reaching it is said (the glance's F1).
  const AIM_FLOOR = -70;
  let bandFirst: number | null = null, bandLast: number | null = null, misses = 0;
  for (let pitch = 0; pitch >= AIM_FLOOR; pitch -= 3) {
    await turnTo(seal, yaw, pitch);
    let here: Awaited<ReturnType<typeof offerOf>> = null;
    for (let i = 0; i < 6 && !here; i++) { here = await offerOf(seal); if (!here) await seal.waitForTimeout(50); }
    if (here) { if (bandFirst === null) bandFirst = pitch; bandLast = pitch; misses = 0; }
    else { const s = await seen(seal); whys.push(`${pitch}: ${s.why}`); if (bandFirst !== null && ++misses >= 2) break; }
  }
  if (bandFirst !== null && bandLast !== null) {
    const mid = (bandFirst + bandLast) / 2;
    await turnTo(seal, yaw, mid);
    for (let i = 0; i < 6 && !offer; i++) { offer = await offerOf(seal); if (!offer) await seal.waitForTimeout(50); }
    console.log(`ACTION-ORDER band: offered from pitch ${bandFirst} to ${bandLast}${bandLast - 3 < AIM_FLOOR ? ' (the band reaches the standing aim floor: its bottom is not aimable)' : ''}; aimed at ${mid}`);
  }
  const pose = await seal.evaluate(() => window.__viewer.pose());
  expect(offer, `FOLLOW! offered on the hostage (src/hostagePage.ts:122-148); turn ${turnOf(pose.yaw, yaw).toFixed(2)}; the sweep ${whys.join(' | ')}`)
    .toEqual({ hostage: h.id, cmd: 4, text: 'FOLLOW!' });

  // The corpse and its drop in front of the SEAL, to the side of the crosshair's line (off the pick's ray), in TAKE reach.
  const fx = -Math.sin((yaw * Math.PI) / 180), fz = -Math.cos((yaw * Math.PI) / 180);   // the facing (src/drops.ts:191-195)
  const rx = -fz, rz = fx;                                                                 // its right, level
  const spots: [number, number][] = [[6, 8], [6, -8], [9, 9], [9, -9], [4, 10], [4, -10], [11, 7], [11, -7]];
  const candidates = spots.map(([ahead, side]): V3 => [feet[0] + fx * ahead + rx * side, feet[1], feet[2] + fz * ahead + rz * side]);
  const arranged = await call<{ ok: boolean; victim?: number; placed?: V3; error?: string }>({ op: 'arrange', id: sealId, candidates });
  expect(arranged.ok, `the harness's arrange (e2e/hostageHarness.ts): ${arranged.error ?? ''}`).toBe(true);
  const placed = arranged.placed!;
  const ahead = (placed[0] - feet[0]) * fx + (placed[2] - feet[2]) * fz;
  expect(ahead, 'the corpse in front of the feet (src/drops.ts:181)').toBeGreaterThan(0);
  expect(Math.hypot(placed[0] - feet[0], placed[1] - feet[1], placed[2] - feet[2]), 'within the TAKE\'s reach (src/net/pickupRules.ts:19)').toBeLessThan(PICKUP_REACH);

  // 1. The head is the hostage's order; list[1] the dance, list[2] the first TAKE (or the second's, when only a pistol lies).
  let last: Awaited<ReturnType<typeof seen>> | null = null;
  try {
    await expect.poll(async () => {
      last = await seen(seal);
      return last.offer !== null && last.victory === 'available' && last.sides.length >= 2;
    }, { timeout: 15_000 }).toBe(true);
  } finally {
    console.log(`ACTION-ORDER offered: ${JSON.stringify(last)}; frames ${frames.slice(-12).join(' ; ')}`);
  }
  const list = await actionList(seal);
  expect(list.head, 'Action gives the hostage\'s order first: escortee ahead of victory and the pickups -- src/actionContext.ts:76 '
    + '(OT.R128 as amended 2026-11-15; the original\'s order, :64, put it after both)').toBe('escortee');
  expect(list.sides[0], 'list[1] the victory dance (src/actionContext.ts:76; src/hud.ts showPrompt)').toBe('victory');
  expect(list.sides[1], 'list[2] a TAKE: the first candidate\'s, else the second\'s (src/actionContext.ts:76, :153-154)').toMatch(/^pickup2?$/);

  // #832 diagnostic (a browser-test instrument): the list is rebuilt whenever availability changes (src/actionContext.ts
  // ActionSelection.pick, the original's FUN_0021d9d0 / FUN_00595320), so an offer that drops for a frame undoes a
  // rotation. Sampled every 20 ms from here to the end: each change of the offer, its why, the HUD head and the pose.
  await seal.evaluate(() => {
    const w = window as unknown as { __hao?: unknown[] };
    const log: unknown[] = []; w.__hao = log;
    const t0 = performance.now(); let last = '';
    (w as unknown as { __haoTimer?: number }).__haoTimer = window.setInterval(() => {
      const n = window.__viewer.net!(); const m = window.__viewer.hud().model; const pose = window.__viewer.pose() as unknown as { yaw?: number; pitch?: number };
      const row = { offer: n?.offer?.text ?? null, why: n?.offerWhy ?? null, head: m.action ?? null, sides: (m.actionSides ?? []).map((x) => x.prompt).join('/') };
      const key = JSON.stringify(row);
      if (key !== last) { last = key; log.push({ t: Math.round(performance.now() - t0), ...row, yaw: pose.yaw !== undefined ? +pose.yaw.toFixed(2) : null, pitch: pose.pitch !== undefined ? +pose.pitch.toFixed(2) : null, feet: n?.feet?.map((v) => +v.toFixed(2)) ?? null }); }
    }, 20);
  });
  try {
  // 2. Cross held; the d-pad's Left turns the head to the tail (src/actionContext.ts:110-113, :115-121; src/matchActions.ts:641-644).
  const { CROSS, LEFT, RIGHT } = PAD_BUTTON;
  await padButtons(seal, [CROSS]);
  await padButtons(seal, [CROSS, LEFT]);
  await padButtons(seal, [CROSS]);
  await expect.poll(async () => (await actionList(seal)).head, { message: 'Cross held, the d-pad\'s Left reaches the victory dance (OT.R128 as amended: "the d-pad still reaches the dance")', timeout: 3_000 }).toBe('victory');
  await padButtons(seal, [CROSS, LEFT]);
  await padButtons(seal, [CROSS]);
  await expect.poll(async () => (await actionList(seal)).head, { message: 'Left again reaches the TAKE (OT.R128: "holding Action with the d-pad\'s rotation still reaches them")', timeout: 3_000 }).toMatch(/^pickup2?$/);
  // Right turns the tail to the head: back past the dance to the order (two presses, list[0..2] as shown at 1.).
  await padButtons(seal, [CROSS, RIGHT]);
  await padButtons(seal, [CROSS]);
  await expect.poll(async () => (await actionList(seal)).head, { message: 'Right turns the tail to the head: the dance (src/actionContext.ts:113)', timeout: 3_000 }).toBe('victory');
  await padButtons(seal, [CROSS, RIGHT]);
  await padButtons(seal, [CROSS]);
  await expect.poll(async () => (await actionList(seal)).head, { message: 'and Right again the hostage\'s order', timeout: 3_000 }).toBe('escortee');
  await padButtons(seal, []);                                                              // let go (its release fires the head)
  } finally {
    console.log(`ACTION-ORDER #832 trace: ${JSON.stringify(await seal.evaluate(() => {
      const w = window as unknown as { __hao?: unknown[]; __haoTimer?: number };
      if (w.__haoTimer !== undefined) window.clearInterval(w.__haoTimer);   // the glance: the sampler stopped with its print
      return w.__hao ?? [];
    }))}`);
  }
});
