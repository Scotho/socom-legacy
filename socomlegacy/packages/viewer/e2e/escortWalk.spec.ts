import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { fallThroughs, type FallFrame } from '../../../tools/sweepFall';
import { recordingFault } from './escortTrace';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { steer, turnOf, turnTo, turnToward, yawToward, type V3 } from './turnWithinLaw';
import { TEST_ROOM } from './urls';

/**
 * The MAPS brief's item 7 (seat-controller-q, 2026-11-28; the owner's S9: "an agent walks each in a real browser,
 * filmed, no bots on them until he says"): a filmed walk of a REAL ESCORT round on The Mixer (MP52) or Foxhunt (MP53).
 * Two human pages -- a SEAL's, filmed, and a Terrorist's, which stands -- on the real match server of this tree
 * (`./escortHarness.ts`, `MAP` the map). No bots, no room write: the room spawns, the room's VIPs follow on the room's
 * own order, the room's script stages, counts down and extracts, and the room decides the round. **A rendered browser
 * run of a test instrument** (product track, no original), which changes nothing the game does.
 *
 * The walk, on the SEAL's page and its own input (a fake pad's stick, the look turned within NET-LOOK's law,
 * `./turnWithinLaw`): from the spawn to each VIP in turn, the nearest first -- stopped about 15 u short, aimed at the
 * body through the pitch band that offers FOLLOW! (as `hostageOrder.spec.ts` aims), and the fake pad's Cross tapped (two
 * frames down, two up) -- the development keyboard's X only where the room's trace shows the pad sent nothing (MP52's
 * runs 1-5: X sent no order there; LATER's keyboard row); the room's hostage must take state 9 with the SEAL as its
 * leader -- a refused try repeated from 90 and 180 degrees round the VIP, up to three. Then to the staging zone with the
 * shortest route (`escortScriptOf(stem).stage`, the harness's `stage`) at a walk (`LEAD_STICK`): the stick let go while a
 * follower is more than `LAG` behind until it closes to `CLOSE` (a follower keeps 8+ cells back by its own rule), one that
 * stays back fetched (walked back to, `FETCH`), one that let the order go re-ordered (`REORDERS`); no jump while led (the
 * room empties a leader's trail on one). The SEAL stands in the zone until the three are staged (`rescuecount` 3), and
 * steps deeper into it (`DEEPER`) while a VIP's cell is outside it. Then the
 * script's wait (`ESCORT_COUNTDOWN_READING`, 30 s on both maps; the chopper's flight in the original, command 26), the
 * extraction, and the room's decision: the SEALs, by `rescue`.
 *
 * Where the stick goes: the harness's `route` (`./escortWalkRoute.ts`), an instrument's A* over the AI map's walkable
 * cells that refuses a floorless cell (LATER 1011) or a step over 9 u -- not the hostages' planner (whose caps refuse a
 * map-long leg) and not a claim about how a player walks the map. A leg is steered point to point; a body that stops
 * moving for `STALL_MS` is strafed `SIDESTEP_MS`, alternating sides (and, with nobody led, jumped), once (recorded); `STALLS`
 * stalls on one leg fail it.
 *
 * What it records (`escort-walk.json` beside the video, under the test's output folder): the map, the seats and sides,
 * each leg (its kind, its route's cells and points, the time, the stalls), each order (the pitch band, whether the room
 * took it), each follower's distance at the zone, the valves' timeline (`rescuecount`, `killcount`, `rescuecheck` at each
 * change, with the tick), the room's decision, every page error and console error, and whether the SEAL's feet ever
 * stood under the floor the walk picks (`tools/sweepFall` `fallThroughs`). Screenshots: each order, the zone, the decision.
 *
 * It FAILS on: a page that never joins or is not seated (a SEAL and a Terrorist), a round never in play (240 s); a page
 * error (from the page's load on); a fall below the floor, or a fall recorder that threw or recorded no frame; a VIP that will not take the order in three tries; a leg with no
 * route, `STALLS` stalls, or over `LEG_MS` (its waits included); a follower that let the order go more than `REORDERS`
 * times, or will not take it again; no staging zone routable; the three not staged within 90 s of the zone; no decision
 * within 150 s of the staging; or a decision other than the SEALs' `rescue`. Everything else is recorded.
 *
 * What it does NOT prove: a person's play (the input is scripted), the chopper (drawn or not, it is not checked here:
 * item 4), the sound (headless), the original's behaviour (no capture; G6 ESCORT is the evidence for that), the Terrorists'
 * side of the round (it stands), or any route but this one. A filmed pass is not a counting run.
 *
 * Run (on the box or a host with the map data served, `public/maps`; never beside a gate or another browser run; the host
 * lock first; the ports the run's own, 5303+, never the owner's):
 *
 *   ESCORT_WALK=MP53 E2E_PORT=5303 E2E_LOCAL_PORT=5304 ESCORT_WALK_PORT=5305 npx playwright test packages/viewer/e2e/escortWalk.spec.ts --workers 1
 *   ESCORT_WALK=MP52 E2E_PORT=5303 E2E_LOCAL_PORT=5304 ESCORT_WALK_PORT=5305 npx playwright test packages/viewer/e2e/escortWalk.spec.ts --workers 1
 *
 * Without ESCORT_WALK the spec is skipped (said, never a pass).
 */

const MAP = (process.env['ESCORT_WALK'] ?? '').toUpperCase();
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = /^MP5[23]$/.test(MAP) && [`${MAP}.ZDB`, 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('ESCORT_WALK_PORT', process.env['ESCORT_WALK_PORT'], 5305);
const SIZE = { width: 1280, height: 720 } as const;
/** Where a leg ends short of a VIP, u (the order's stand: `hostageOrder.spec.ts` stands 15 u off). */
const STAND_OFF = 15;
/** A route point is passed within this, u. */
const REACH = 22;
/** The stick's byte while leading (127.5 the centre, 0 full forward): a walk. */
const LEAD_STICK = 64;
/** The nearest an order is aimed from, u: under ~9 u the third-person line cannot reach the body (`hostageOrder.spec.ts`). */
const ORDER_MIN = 12;
/** A follower farther than this from the SEAL stops the stick until it closes to `CLOSE`, u. */
// A follower keeps 8 cells or more back by its own rule (it starts only on a trail of `FOLLOW_RULES_READING.trailStart`,
// match `hostageFollow.ts`): the waits tolerate that, and a trail of 75 cells (750 u) is the most it can ride.
const LAG = 200, CLOSE = 120;
/** A body that moves under 4 u in this long is stalled. */
const STALL_MS = 3000;
/** A leg's bound, ms -- the waits for followers and any re-order counted in it. */
const LEG_MS = 8 * 60_000;
/** How far past the zone's centre the SEAL steps, away from a VIP outside it, u. */
const DEEPER = 80;
/** How near a fetch walks back to a follower that stays back, u; and how many fetches a leg may make. */
const FETCH = 40, FETCHES = 6;
/** The re-orders a leg may make (a follower that let the order go) before it fails. */
const REORDERS = 3;
/** How often the standing Terrorist glances, ms (under the room's 4-minute idle kick). */
const GLANCE_MS = 45_000;
/** The stalls a leg may take before it fails, and each sidestep's length, ms (MP52's first leg stalled 2-3 times by its spawn). */
const STALLS = 5, SIDESTEP_MS = 1500;
/** The loop's beat, ms. */
const BEAT = 60;
/** A pad axis from its byte (0 full one way, 255 the other, 127.5 the centre), as `mapWalk.spec.ts` drives the stick. */
const axis = (byte: number): number => (byte - 127.5) / 127.5;

interface Hostage { id: number; name: string; at: V3; alive: boolean; ai: number; leader: number | null; inStage: boolean }
interface Escort {
  tick: number; phase: string | null; leftS: number | null; decided: { winner: string; reason: string } | null;
  players: { id: number; team: string; alive: boolean; feet: V3 }[]; hostages: Hostage[];
  valves: { rescuecount: number; killcount: number; rescuecheck: number } | null; stage: { name: string; centre: V3 }[];
}
interface Rec extends FallFrame { dt: number }

const opened = new OpenedContexts();
let harness: ChildProcess | null = null;
const lines: string[] = [];
const waiting: ((answer: Record<string, unknown>) => void)[] = [];

function call<T extends object>(req: Record<string, unknown>): Promise<T> {
  return new Promise<T>((ok, fail) => {
    if (!harness?.stdin?.writable) { fail(new Error('no harness')); return; }
    waiting.push((a) => ok(a as unknown as T));
    harness.stdin.write(`${JSON.stringify(req)}\n`);
  });
}
const escort = (): Promise<Escort> => call<Escort>({ op: 'escort' });
const route = (from: V3, to: V3): Promise<{ points: V3[] | null; cells?: number; error?: string }> => call({ op: 'route', from, to });

test.skip(!HAVE, `ESCORT_WALK not MP52 or MP53, or no ${MAP || '<map>'}.ZDB under SOCOM_DISC's RUN/ (${DISC}): one map a run`);

test.beforeAll(async () => {
  if (!HAVE) return;
  harness = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/escortHarness.ts'], {
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT), MAP }, stdio: 'pipe', detached: process.platform !== 'win32',
  });
  let buffered = '';
  harness.stdout!.on('data', (d: Buffer) => {
    buffered += d.toString();
    const parts = buffered.split('\n');
    buffered = parts.pop() ?? '';
    for (const l of parts.filter(Boolean)) {
      lines.push(l);
      if (lines.length > 4000) lines.shift();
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

/** The standing Terrorist's glance timer (item 7's review F9): cleared after each test, whatever ended it. */
let glanceTimer: ReturnType<typeof setInterval> | null = null;
test.afterEach(() => { if (glanceTimer) { clearInterval(glanceTimer); glanceTimer = null; } });
test.afterEach(() => opened.closeAll());

test.afterAll(async () => {
  await opened.closeAll();
  const h = harness;
  harness = null;
  if (!h?.pid || h.exitCode !== null) return;
  const gone = new Promise<void>((ok) => h.once('exit', () => ok()));
  try { h.stdin?.end(); } catch { /* gone */ }
  await Promise.race([gone, new Promise((ok) => setTimeout(ok, 3000))]);
  try { if (process.platform === 'win32') h.kill(); else process.kill(-h.pid, 'SIGTERM'); } catch { /* gone */ }
});

/** The page's side: a fake standard pad (`mapWalk.spec.ts`'s) and a recorder of each animation frame's feet and floor. */
const INIT = `
  window.__pad = { id: 'escort walk pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 0,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) };
  navigator.getGamepads = () => [window.__pad];
  window.__ew = { on: false, rec: [], last: 0, prev: null, err: null, errs: 0 };
  requestAnimationFrame(function tick(t) {
    const s = window.__ew;
    try {
      const v = window.__viewer;
      const n = v && typeof v.net === 'function' ? v.net() : null;
      const feet = n && n.feet ? n.feet : null;
      if (s.on && v && feet) {
        const m = typeof v.mover === 'function' ? v.mover() : null;
        const air = m ? !!m.airborne : false;
        const from = air && s.prev ? s.prev[1] : feet[1];
        const floor = typeof v.floorUnder === 'function' ? v.floorUnder(feet[0], feet[2], feet[1], from) : null;
        s.rec.push({ t, dt: t - s.last, feet: [feet[0], feet[1], feet[2]], floor, air });
      }
      s.prev = feet ? [feet[0], feet[1], feet[2]] : null;
    } catch (e) { s.errs++; s.err = String(e && e.message || e); }
    s.last = t;
    requestAnimationFrame(tick);
  });
`;
type Win = Window & { __pad: { axes: number[]; timestamp: number }; __ew: { on: boolean; rec: Rec[]; err: string | null; errs: number } };
const padButton = (p: Page, i: number, on: boolean): Promise<void> => p.evaluate(([k, v]) => {
  const w = window as unknown as { __pad: { buttons: { pressed: boolean; value: number }[]; timestamp: number } };
  w.__pad.buttons[k as number] = { pressed: v as boolean, value: v ? 1 : 0 }; w.__pad.timestamp++;
}, [i, on] as const);
const padFrames = (p: Page, n: number): Promise<void> => p.evaluate((k) => new Promise<void>((ok) => {
  let left = k; const f = (): void => { if (--left <= 0) ok(); else requestAnimationFrame(f); }; requestAnimationFrame(f);
}), n);
const pad = (p: Page, axes: number[]): Promise<void> => p.evaluate((ax) => { const w = window as unknown as Win; w.__pad.axes = ax; w.__pad.timestamp++; }, axes);
const feetOf = async (p: Page): Promise<V3> => {
  const f = (await p.evaluate(() => window.__viewer.net!()?.feet ?? null)) as V3 | null;
  if (!f) throw new Error('the page has no feet');
  return [f[0], f[1], f[2]];
};
const flat = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
const offerOf = (p: Page) => p.evaluate(() => window.__viewer.net!()?.offer ?? null) as Promise<{ hostage: number; cmd: number; text: string } | null>;

/** Where a page's errors go: attached before the page navigates, so a load or join error is caught (escort3 finding 3). */
interface ErrorSink { pageErrors: string[]; consoleErrors: string[] }

async function joinPage(browser: Browser, name: string, size: { width: number; height: number }, film: boolean, sink: ErrorSink): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: size, ...(film ? { recordVideo: { dir: test.info().outputPath('video'), size } } : {}) }));
  await context.addInitScript((n) => { localStorage.setItem('s2u.mp.name', n); }, name);
  await context.addInitScript(INIT);
  const page = await context.newPage();
  page.on('pageerror', (e) => sink.pageErrors.push(`${name} pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') sink.consoleErrors.push(`${name} console: ${m.text().slice(0, 300)}`); });
  await page.goto(`${TEST_ROOM}?mode=play&map=${MAP}&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 180_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.team ?? null), { timeout: 30_000 }).not.toBeNull();
  return page;
}

test(`${MAP || 'an ESCORT map'}: a filmed ESCORT round -- the three VIPs ordered, led to a staging zone, extracted (no bots)`, async ({ browser }) => {
  test.setTimeout(1_500_000);
  const pageErrors: string[] = [], consoleErrors: string[] = [];
  const notes: Record<string, unknown> = { map: MAP, kind: 'rendered browser run of a test instrument (product track); not a counting run', video: true, size: SIZE };
  const write = (): void => writeFileSync(test.info().outputPath('escort-walk.json'), JSON.stringify(notes, null, 1));
  const shot = (p: Page, name: string): Promise<Buffer> => p.screenshot({ path: test.info().outputPath(`${MAP.toLowerCase()}-${name}.png`) });

  // Both filmed at full size: which page the room seats as the SEAL is known only after the join (the walk's is the SEAL's).
  // Each page's error listeners go on before it navigates (`joinPage`), so the load and the join are covered.
  const sink: ErrorSink = { pageErrors, consoleErrors };
  const a = await joinPage(browser, 'Alpha', SIZE, true, sink), b = await joinPage(browser, 'Bravo', SIZE, true, sink);
  const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
  // The SEAL is whichever page the room seated so; both are filmed, and `seats.sealPage` names the walk's film.
  const seal = teamA === 'seal' ? a : b, terr = seal === a ? b : a;
  expect(await terr.evaluate(() => window.__viewer.net!()!.team)).toBe('terrorist');
  const sealId = await seal.evaluate(() => window.__viewer.net!()!.id);
  // The standing Terrorist keeps its seat: a glance (two look snaps through the hook, 6 degrees and back 400 ms later --
  // snaps, not a turn at NET-LOOK's law; the room's look gate turns the body at the law) every GLANCE_MS, as a
  // person waiting at the keyboard would -- the room closes a seat with no stick, button or look for 4 minutes
  // (`IDLE_KICK_ADAPTATION`, a network room's own), and run 9 lost its round so (the Terrorist's side emptied, the round
  // abandoned 23 s into SEALcheck's wait). The page's own input; the room's rule untouched.
  let glances = 0;
  let recorder: string | null = 'the recorder was never read';
  const glance = glanceTimer = setInterval(() => {
    void terr.evaluate(() => { const v = window.__viewer; const y = v.pose().yaw; v.setCamera({ yaw: y + 6 }); setTimeout(() => v.setCamera({ yaw: y }), 400); })
      .then(() => { glances++; }, () => undefined);
  }, GLANCE_MS);
  notes['seats'] = { filmed: 'both', sealPage: seal === a ? 'Alpha' : 'Bravo', alphaTeam: teamA, sealId };
  // Which file is whose film (Playwright names them by a hash): the SEAL's is the walk's.
  notes['videos'] = { seal: (await seal.video()?.path().catch(() => null))?.split(/[\/]/).pop() ?? null, terrorist: (await terr.video()?.path().catch(() => null))?.split(/[\/]/).pop() ?? null };
  // The chrome off both films for the owner's skim, as `mapWalk.spec.ts` takes it off: the backtick's clean picture and the
  // playtest box hidden by a style tag. Nothing of the picture's own settings is touched.
  for (const p of [seal, terr]) {
    await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    if (!(await p.evaluate(() => document.body.classList.contains('chrome-hidden')))) await p.keyboard.press('Backquote');
    await p.addStyleTag({ content: '#playtest-overlay { display:none!important }' });
  }

  // Round 1 in play, both bodies alive.
  await expect.poll(async () => (await escort()).phase, { timeout: 240_000, intervals: [500] }).toBe('play');
  for (const p of [seal, terr]) await expect.poll(() => p.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 60_000 }).toBe(true);
  await seal.bringToFront();
  await seal.waitForTimeout(1500);

  const timeline: Record<string, unknown>[] = [];
  let lastValves = '', lastLeft: number | null = null, lastScript = '';
  const scriptLog: Record<string, unknown>[] = [];
  const sample = async (): Promise<Escort> => {
    const e = await escort();
    const v = JSON.stringify(e.valves);
    if (v !== lastValves) { timeline.push({ tick: e.tick, valves: e.valves, phase: e.phase, leftS: e.leftS }); lastValves = v; }
    // The phase and the escort's own state, each change (what the room's countdown did, if the round is not decided).
    const sc = JSON.stringify({ phase: e.phase, script: (e as unknown as { script: unknown }).script });
    if (sc !== lastScript && scriptLog.length < 80) { scriptLog.push({ tick: e.tick, leftS: e.leftS, ...JSON.parse(sc) }); lastScript = sc; }
    lastLeft = e.leftS;
    return e;
  };
  const e0 = await sample();
  expect(e0.hostages.length, 'three VIPs').toBe(3);
  notes['start'] = { tick: e0.tick, seal: e0.players.find((p) => p.id === sealId)?.feet, vips: e0.hostages.map((h) => ({ name: h.name, at: h.at.map((v) => +v.toFixed(1)) })), stage: e0.stage };

  await seal.evaluate(() => { const s = (window as unknown as Win).__ew; s.rec = []; s.on = true; });
  let yaw = (await seal.evaluate(() => window.__viewer.pose().yaw)) as number;

  /**
   * One leg: the route from the feet to `to`, steered point to point at full stick within the law, ended `stopShort` u
   * from `to`. `followers`: the VIPs led -- the stick let go while one lags. Returns the leg's record; throws on a third stall.
   */
  const legs: Record<string, unknown>[] = [], orders: Record<string, unknown>[] = [];
  // eslint-disable-next-line prefer-const
  let order: (h: Hostage) => Promise<Record<string, unknown>>;
  const walk = async (kind: string, to: V3, stopShort: number, followers: number[] = []): Promise<Record<string, unknown>> => {
    const from = await feetOf(seal);
    const waitLog: Record<string, unknown>[] = [];
    const r = await route(from, to);
    const leg: Record<string, unknown> = { kind, from: from.map((v) => +v.toFixed(1)), to: to.map((v) => +v.toFixed(1)), cells: r.cells ?? null, points: r.points?.length ?? null, error: r.error ?? null, waitLog };
    legs.push(leg);
    if (!r.points) throw new Error(`${kind}: no route from ${from} to ${to}: ${r.error}`);
    const pts = r.points;
    const t0 = Date.now();
    let i = 0, stalls = 0, waits = 0, reorders = 0, fetches = 0, last = Date.now(), moved = { at: from, t: Date.now() };
    for (;;) {
      if (Date.now() - t0 > LEG_MS) { await pad(seal, [0, 0, 0, 0]); Object.assign(leg, { stalls, followWaits: waits, waitLog }); throw new Error(`${kind}: over ${LEG_MS / 60_000} minutes (waits ${waits}; the last: ${JSON.stringify(waitLog.at(-1) ?? null)})`); }
      const f = await feetOf(seal);
      if (flat(f, to) <= stopShort) break;
      while (i < pts.length - 1 && flat(f, pts[i]!) < REACH) i++;
      if (followers.length) {
        const e = await sample();
        const state = followers.map((id) => { const h = e.hostages.find((x) => x.id === id)!; return { name: h.name, id, d: +flat(h.at, f).toFixed(0), ai: h.ai, leader: h.leader, alive: h.alive }; });
        // A follower that has let the order go (not state 9 under this SEAL): walked back to and ordered again.
        const dropped = state.find((x) => x.alive && (x.ai !== 9 || x.leader !== sealId));
        if (dropped) {
          waitLog.push({ t: Date.now() - t0, dropped: dropped.name, state });
          if (++reorders > REORDERS) { await pad(seal, [0, 0, 0, 0]); Object.assign(leg, { stalls, followWaits: waits, waitLog }); throw new Error(`${kind}: ${dropped.name} let the order go ${reorders} times (${JSON.stringify(state)})`); }
          await pad(seal, [0, 0, 0, 0]);
          const h = e.hostages.find((x) => x.id === dropped.id)!;
          const back = await walk(`back to ${h.name}`, h.at, STAND_OFF, followers.filter((id) => id !== h.id));
          const o = await order(h);
          (leg['reorders'] ??= [] as unknown[]) as unknown[];
          (leg['reorders'] as unknown[]).push({ back, order: o });
          if (!o['taken']) { Object.assign(leg, { stalls, followWaits: waits, waitLog }); throw new Error(`${kind}: ${h.name} would not take the order again`); }
          const again = await route(await feetOf(seal), to);
          if (!again.points) throw new Error(`${kind}: no route on from the re-order`);
          pts.splice(0, pts.length, ...again.points); i = 0;
          moved = { at: await feetOf(seal), t: Date.now() };
          continue;
        }
        const lag = Math.max(...state.map((x) => (x.alive ? x.d : 0)));
        if (lag > LAG) {
          waits++;
          await pad(seal, [0, 0, 0, 0]);
          const until = Date.now() + 20_000;
          let lag2 = lag;
          for (;;) {
            await seal.waitForTimeout(500);
            const e2 = await sample(), f2 = await feetOf(seal);
            lag2 = Math.max(...followers.map((id) => { const h = e2.hostages.find((x) => x.id === id); return h && h.alive ? flat(h.at, f2) : 0; }));
            if (lag2 <= CLOSE || Date.now() > until) break;
          }
          if (waitLog.length < 60) waitLog.push({ t: Date.now() - t0, state, after: +lag2.toFixed(0) });
          if (lag2 > CLOSE) {
            // The follower stays back (a trail of 75 cells, FOLLOW_RULES_READING.capacity, is all it can ride): fetched.
            const e3 = await sample(), f3 = await feetOf(seal);
            const far = followers.map((id) => e3.hostages.find((x) => x.id === id)!).filter((h) => h.alive).sort((p2, q2) => flat(q2.at, f3) - flat(p2.at, f3))[0];
            if (far && ++fetches <= FETCHES) {
              await walk(`fetch ${far.name}`, far.at, FETCH, followers.filter((id) => id !== far.id));
              const again = await route(await feetOf(seal), to);
              if (!again.points) throw new Error(`${kind}: no route on from the fetch`);
              pts.splice(0, pts.length, ...again.points); i = 0;
            }
          }
          moved = { at: await feetOf(seal), t: Date.now() };
          continue;
        }
      }
      const want = yawToward(f, i < pts.length ? pts[i]! : to);
      const now = Date.now();
      yaw = steer(yaw, want, now - last);
      last = now;
      await seal.evaluate((y) => window.__viewer.setCamera({ yaw: y, pitch: 0 }), yaw);
      const off = Math.abs(turnOf(yaw, want));
      // Led VIPs keep a walk's pace, not a run's (the first runs: at full stick they fell ~100 u behind every ~20 s, and
      // one left 686 u back let the order go). Alone, full stick.
      const full = followers.length ? axis(LEAD_STICK) : axis(0);
      await pad(seal, [0, off < 40 ? full : off < 90 ? axis(64) : 0, 0, 0]);
      if (flat(f, moved.at) > 4) moved = { at: f, t: now };
      else if (now - moved.t > STALL_MS) {
        stalls++;
        if (stalls >= STALLS) { await pad(seal, [0, 0, 0, 0]); leg['stalls'] = stalls; throw new Error(`${kind}: stalled ${STALLS} times at ${f.map((v) => v.toFixed(1))} (point ${i} of ${pts.length})`); }
        // One way round: a strafe, and a jump only with nobody led -- the room empties a leader's trail on a jump
        // (match `extraction.ts`, `jumpBlend`), which is what the followers ride.
        await pad(seal, [axis(stalls % 2 ? 255 : 0), axis(0), 0, 0]);
        if (!followers.length) await seal.keyboard.press('Space');
        await seal.waitForTimeout(SIDESTEP_MS);
        moved = { at: await feetOf(seal), t: Date.now() };
      }
      await seal.waitForTimeout(BEAT);
    }
    await pad(seal, [0, 0, 0, 0]);
    await seal.waitForTimeout(400);
    Object.assign(leg, { ms: Date.now() - t0, stalls, followWaits: waits, fetches, end: (await feetOf(seal)).map((v) => +v.toFixed(1)) });
    return leg;
  };

  /** The order, as `hostageOrder.spec.ts` aims it: the yaw onto the body, the pitch band that offers FOLLOW!, its middle, X. */
  /** The VIPs led now (state 9 under this SEAL), for a leg walked inside an order. */
  let ledNow: number[] = [];
  const followersNow = (): number[] => [...ledNow];
  order = async (h: Hostage): Promise<Record<string, unknown>> => {
    const rec: Record<string, unknown> = { vip: h.name, id: h.id };
    for (let attempt = 1; attempt <= 3; attempt++) {
      // A refused order is tried again from another side, as a player steps round (MP52 run 2: offered, tapped three times
      // from one stand, never taken, no drop told): 90 and then 180 degrees round the VIP, STAND_OFF out.
      if (attempt > 1) {
        const there = (await escort()).hostages.find((x) => x.id === h.id)!.at, f = await feetOf(seal);
        const a0 = Math.atan2(f[0] - there[0], f[2] - there[2]) + (attempt === 2 ? Math.PI / 2 : Math.PI);
        const stand: V3 = [there[0] + Math.sin(a0) * STAND_OFF, there[1], there[2] + Math.cos(a0) * STAND_OFF];
        const r2 = await route(f, stand);
        rec[`move${attempt}`] = r2.points ? stand.map((v) => +v.toFixed(1)) : `no route: ${r2.error}`;
        if (r2.points) await walk(`round ${h.name}`, stand, 4, followersNow());
      }
      // Too close to aim at the body: a step back (the stick pulled), facing it, until ORDER_MIN.
      for (let k = 0; k < 20; k++) {
        const there = (await escort()).hostages.find((x) => x.id === h.id)!.at, f = await feetOf(seal);
        if (flat(there, f) >= ORDER_MIN) break;
        await seal.evaluate((y) => window.__viewer.setCamera({ yaw: y, pitch: 0 }), yawToward(f, there));
        await pad(seal, [0, axis(200), 0, 0]);
        await seal.waitForTimeout(150);
        await pad(seal, [0, 0, 0, 0]);
      }
      const at = (await escort()).hostages.find((x) => x.id === h.id)!.at;
      const y = await turnToward(seal, at, 0);
      let first: number | null = null, last: number | null = null, misses = 0;
      for (let pitch = 0; pitch >= -70; pitch -= 3) {
        await turnTo(seal, y, pitch);
        let here = null as Awaited<ReturnType<typeof offerOf>>;
        for (let k = 0; k < 6 && !here; k++) { here = await offerOf(seal); if (!here) await seal.waitForTimeout(50); }
        if (here && here.hostage === h.id && here.text === 'FOLLOW!') { if (first === null) first = pitch; last = pitch; misses = 0; }
        else if (first !== null && ++misses >= 2) break;
      }
      yaw = y;
      if (first === null || last === null) {
        const now = (await escort()).hostages.find((q) => q.id === h.id)!;
        rec[`attempt${attempt}`] = { offered: false, ai: now.ai, leader: now.leader, d: +flat(now.at, await feetOf(seal)).toFixed(1), why: await seal.evaluate(() => window.__viewer.net!()?.offerWhy ?? null) };
        continue;
      }
      // Each attempt aims elsewhere in the band: its middle, then a quarter and three quarters down (LATER 1279's lesson:
      // the band's edge is where the room's judged box and the drawn body differ).
      const aim = first + (last - first) * [0.5, 0.25, 0.75][attempt - 1]!;
      await turnTo(seal, y, aim);
      const dropsBefore = (await call<{ drops: Record<string, number> | null }>({ op: 'drops' })).drops ?? {};   // peeked (F3)
      // The action button orders only on the `escortee` context (`hostagePage.fire`); another context near (a pickup, a
      // turret) takes the press instead -- recorded.
      const prompt = await seal.evaluate(() => window.__viewer.hud().model.action);
      rec[`prompt${attempt}`] = prompt;
      // The page ignores X while an INPUT or a SELECT holds the focus (main.ts's keydown): the focus let go first, and
      // what held it recorded (MP52's runs 1-4: never sent; the chrome hidden then, the panel's MAP select kept it).
      rec[`focus${attempt}`] = await seal.evaluate(() => { const el = document.activeElement as HTMLElement | null; const tag = el?.tagName ?? null; el?.blur?.(); return tag; });
      // The order: Cross on the fake pad (the pad's own path, `padFrame`), as `hostageOrder.spec.ts` taps it -- down for
      // two frames, then up; the room's trace tells whether it was sent (MP52 runs 1-5: X on the keyboard sent nothing,
      // with the escortee prompt up and no element holding the focus).
      const sentBefore = ((await call<{ sent: unknown[] }>({ op: 'orders' })).sent ?? []).length;
      await padButton(seal, 0, true); await padFrames(seal, 2); await padButton(seal, 0, false); await padFrames(seal, 2);
      await seal.waitForTimeout(100);
      if (((await call<{ sent: unknown[] }>({ op: 'orders' })).sent ?? []).length === sentBefore) {
        rec[`input${attempt}`] = 'pad: none sent; X tried';
        await seal.keyboard.down('KeyX'); await seal.waitForTimeout(32); await seal.keyboard.up('KeyX');
      } else rec[`input${attempt}`] = 'pad';
      let led = false;
      for (let k = 0; k < 20 && !led; k++) {
        await seal.waitForTimeout(150);
        const x = (await escort()).hostages.find((q) => q.id === h.id)!;
        led = x.ai === 9 && x.leader === sealId;
      }
      const now = (await escort()).hostages.find((q) => q.id === h.id)!;
      const dropsAfter = led ? {} : (await call<{ drops: Record<string, number> | null }>({ op: 'drops' })).drops ?? {};
      // A LOWER BOUND (the re-check's R2): the room's once-a-second flush clears its tally (`Room`'s dropped log), so a refusal
      // flushed between the two peeks is not counted here; the room's own log line has it.
      const drops = led ? null : Object.fromEntries(Object.entries(dropsAfter).filter(([k, n]) => n > (dropsBefore[k] ?? 0)).map(([k, n]) => [k, n - (dropsBefore[k] ?? 0)]));
      rec[`attempt${attempt}`] = { band: [first, last], aim, taken: led, ai: now.ai, leader: now.leader, d: +flat(now.at, await feetOf(seal)).toFixed(1), drops,
        offer: await offerOf(seal) };
      if (led) { rec['taken'] = true; await turnTo(seal, y, 0); return rec; }
    }
    rec['taken'] = false;
    return rec;
  };

  let failure: string | null = null;
  try {
    // 1. To each VIP, the nearest first, and the order.
    const led: number[] = [];
    for (let n = 0; n < 3; n++) {
      const e = await sample(), f = await feetOf(seal);
      const next = e.hostages.filter((h) => h.alive && !led.includes(h.id)).sort((p, q) => flat(p.at, f) - flat(q.at, f))[0]!;
      await walk(`to ${next.name}`, next.at, STAND_OFF, led);
      const o = await order(next);
      orders.push(o);
      await shot(seal, `order-${next.name.toLowerCase()}`);
      if (!o['taken']) throw new Error(`${next.name} did not take the order (${JSON.stringify(o)})`);
      led.push(next.id);
      ledNow = [...led];
    }
    // 2. The staging zone with the shortest route from here.
    const here = await feetOf(seal);
    const choices: { name: string; centre: V3; cells: number }[] = [];
    for (const z of e0.stage) { const r = await route(here, z.centre); if (r.points) choices.push({ name: z.name, centre: z.centre, cells: r.cells ?? Infinity }); }
    notes['zoneChoices'] = choices;
    const zone = choices.sort((p, q) => p.cells - q.cells)[0];
    if (!zone) throw new Error(`no staging zone routable from ${here} (${JSON.stringify(e0.stage)})`);
    notes['zone'] = zone.name;
    await walk(`to ${zone.name}`, zone.centre, 12, led);
    await shot(seal, `zone-${zone.name.toLowerCase()}`);
    // 3. Stand in the zone until the three are staged (each VIP latched the first tick its cell is in the zone).
    const staged = Date.now();
    await expect.poll(async () => (await sample()).valves?.rescuecount ?? 0, { timeout: 90_000, intervals: [500] }).toBe(3);
    const atStage = await sample();
    const sealAtStage = await feetOf(seal);                         // F8: the SEAL's feet at the staging, not before the leg
    notes['staged'] = { tick: atStage.tick, waitedMs: Date.now() - staged, vips: atStage.hostages.map((h) => ({ name: h.name, toSeal: +flat(h.at, sealAtStage).toFixed(1), ai: h.ai, inStage: h.inStage })) };
    // 4. The script's wait and the extraction: the room's decision. The followers keep 8 cells or more behind the SEAL, so
    // one may idle outside the zone it staged in; the SEAL steps on into the zone, away from it, until every VIP's cell is in.
    const zoneCentre = zone.centre, deeper: Record<string, unknown>[] = [];
    notes['deeper'] = deeper;
    const decideBy = Date.now() + 150_000;
    for (;;) {
      const e = await sample();
      if (e.decided) break;
      if (Date.now() > decideBy) throw new Error(`no decision 150 s after staging (left ${e.leftS} s; tick ${e.tick}; script ${JSON.stringify((e as unknown as { script: unknown }).script)}; VIPs ${JSON.stringify(e.hostages.map((h) => ({ n: h.name, inStage: h.inStage, ai: h.ai })))})`);
      // `inStage` steers only (the re-check's R1): the harness's own cell test, which can disagree with the room's where
      // sub-maps stack; the pass rests on the room's decision, not on it.
      const out = e.hostages.filter((h) => h.alive && !h.inStage);
      if (out.length && deeper.length < 8) {
        const f = await feetOf(seal), h = out[0]!;
        const away = [zoneCentre[0] - h.at[0], 0, zoneCentre[2] - h.at[2]], n = Math.hypot(away[0]!, away[2]!) || 1;
        const goal: V3 = [zoneCentre[0] + (away[0]! / n) * DEEPER, zoneCentre[1], zoneCentre[2] + (away[2]! / n) * DEEPER];
        deeper.push({ t: e.tick, leftS: e.leftS, out: out.map((x) => x.name), seal: f.map((v) => +v.toFixed(0)), goal: goal.map((v) => +v.toFixed(0)) });
        await walk(`deeper into ${zone.name}`, goal, 10, e.hostages.filter((x) => x.alive).map((x) => x.id));
        continue;
      }
      await seal.waitForTimeout(1000);
    }
    const end = await sample();
    notes['decided'] = { tick: end.tick, ticksAfterStaged: end.tick - atStage.tick, ...end.decided };
    await shot(seal, 'decided');
    await shot(terr, 'decided-terrorist');
    expect(end.decided, 'the room decides the round for the SEALs by the rescue').toEqual({ winner: 'seal', reason: 'rescue' });
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
  } finally {
    clearInterval(glance);
    notes['terroristGlances'] = glances;
    await pad(seal, [0, 0, 0, 0]).catch(() => undefined);
    const got = (await seal.evaluate(() => { const s = (window as unknown as Win).__ew; s.on = false; return { rec: s.rec, err: s.err, errs: s.errs }; }).catch((e: unknown) => ({ rec: [], err: `evaluate: ${String(e)}`, errs: -1 }))) as { rec: Rec[]; err: string | null; errs: number };
    const rec = got.rec;
    // An error-free, non-empty recording or the fall check below has no evidence (escort3 finding 2).
    recorder = recordingFault(got);
    notes['recorder'] = { frames: rec.length, err: got.err, errs: got.errs, fault: recorder };
    const falls = fallThroughs(rec);
    const dts = rec.slice(1).map((r) => r.dt);
    Object.assign(notes, {
      legs, orders, timeline, failure, roundLeftS: lastLeft, framesDrawn: rec.length, longestFrameMs: dts.length ? +Math.max(...dts).toFixed(1) : null,
      fallThroughs: falls, fellBelowFloor: falls.length > 0, pageErrors, consoleErrors: consoleErrors.slice(0, 50), consoleErrorCount: consoleErrors.length,
      harnessTail: lines.filter((l) => !/^\{"re":/.test(l) && !/"level":"debug"/.test(l)).slice(-20),
      orderTrace: await call({ op: 'orders' }).catch(() => null),
      harnessErrors: lines.filter((l) => /"level":"(error|warn|fatal)"|threw|exception|stderr:/i.test(l)).slice(0, 60), scriptLog,
    });
    write();
    console.log(`ESCORTWALK ${JSON.stringify({ map: MAP, zone: notes['zone'] ?? null, decided: notes['decided'] ?? null, failure, legs: legs.length, orders: orders.map((o) => o['taken']), fellBelowFloor: falls.length > 0, pageErrors: pageErrors.length })}`);
  }
  expect(failure, 'the walk').toBeNull();
  expect(pageErrors, 'page errors').toEqual([]);
  expect(recorder, 'the fall recorder: error-free and non-empty').toBeNull();
  expect(notes['fallThroughs'], 'the SEAL\'s feet under the floor the walk picks').toEqual([]);
});
