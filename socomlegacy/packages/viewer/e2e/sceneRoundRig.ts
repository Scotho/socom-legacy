import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import {
  agreedPlace, flat, HOSTAGE_FOLLOW_STATE, markCounts, ORDER_FOLLOW, ORDER_PITCH_SWEEP, orderTap, reachedAlongLeg, rescuedCount, walkStallClock, waypoints, yawToward,
} from './hostageRoundOps';
import type { OpenedContexts } from './openedContexts';
import { steer, turnOf, turnTo, turnToward } from './turnWithinLaw';

/**
 * V0415-E2E (product track: a test instrument; nothing of the game changes): the two-page rig of research 386's repros
 * (`blizzardOuthouse.spec.ts`, `crossroadsBaseRound.spec.ts`, `oneFacedWallBlast.spec.ts`) -- `./sceneRoundHarness`
 * spawned as its own process on one map (as `demolitionBlast.spec.ts` spawns `./escortHarness`), its line protocol, the
 * two seats' pages joined to it, the fixed fly cameras, and the shots and readout written to the test's output dir (and
 * to `V0415_OUT` when set).
 */
export const WEB = fileURLToPath(new URL('../../..', import.meta.url));
export const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
export const haveMap = (stem: string): boolean => [`${stem}.ZDB`, 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const OUT = process.env['V0415_OUT'] ?? '';

export type V3 = [number, number, number];
export interface Seat { id: number; team: string; alive: boolean; hp: number; feet: V3 }
export interface RoomEvent { type: string; to: number | 'all'; tick: number; [k: string]: unknown }
/** DF-12: a hostage as the harness reads the room's (`hostages`). */
export interface RoomHostage {
  index: number; id: number; name: string; at: V3; alive: boolean; ai: number; leader: number | null; lastLeader: number | null;
  rescued: boolean; zone: string[];
}
export type AiCell = { map: number; x: number; z: number };
/** DF-13: an AI cell's box on the ground plane (`./bodyWalkway` `CellBox`). */
export interface CellBox { minX: number; maxX: number; minZ: number; maxZ: number }
/** DT-T2: a lever gate as the harness reads the room's set (`gates`). */
export interface RoomGate {
  index: number; node: string; path: string; open: V3; seconds: number; sweep: CellBox; restBox: CellBox | null;
  worldOpen: V3; offset: V3; worldOffset: V3; busy: boolean; levers: { action: number; node: string; path: string; valve: string }[];
}

export class SceneRoundRig {
  private harness: ChildProcess | null = null;
  private readonly lines: string[] = [];
  private readonly waiting: ((answer: Record<string, unknown>) => void)[] = [];
  /** Every event the room sent, in order, across `events()` reads. */
  readonly sent: RoomEvent[] = [];

  /** `extra`: DT-T2, more of the harness's own variables (its `ROUND_SECONDS`, `MAX_ROUNDS`), laid over the run's. */
  constructor(readonly map: string, readonly port: number, readonly random: string | null, readonly extra: Record<string, string> = {}) {}

  async start(): Promise<void> {
    const env: Record<string, string | undefined> = { ...process.env, ...this.extra, SOCOM_DISC: DISC, PORT: String(this.port), MAP: this.map };
    if (this.random !== null) env['RANDOM'] = this.random;
    const h = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/sceneRoundHarness.ts'], { cwd: WEB, env, stdio: 'pipe', detached: process.platform !== 'win32' });
    this.harness = h;
    let buffered = '';
    h.stdout!.on('data', (d: Buffer) => {
      buffered += d.toString();
      const parts = buffered.split('\n');
      buffered = parts.pop() ?? '';
      for (const l of parts.filter(Boolean)) {
        this.lines.push(l);
        let e: Record<string, unknown>;
        try { e = JSON.parse(l) as Record<string, unknown>; } catch { continue; }
        if ('re' in e) this.waiting.shift()?.(e);
      }
    });
    h.stderr!.on('data', (d: Buffer) => this.lines.push(`stderr: ${d.toString()}`));
    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('the harness did not start')), 60_000);
      h.stdout!.on('data', (d: Buffer) => { if (d.toString().includes('"harness ready"')) { clearTimeout(timer); ok(); } });
      h.on('exit', (code) => fail(new Error(`the harness exited ${code}: ${this.lines.slice(-5).join(' | ')}`)));
    });
  }

  async stop(): Promise<void> {
    const h = this.harness;
    this.harness = null;
    if (!h?.pid || h.exitCode !== null) return;
    const gone = new Promise<void>((ok) => h.once('exit', () => ok()));
    try { h.stdin?.end(); } catch { /* gone */ }
    await Promise.race([gone, new Promise((ok) => setTimeout(ok, 3000))]);
    try { if (process.platform === 'win32') h.kill(); else process.kill(-h.pid, 'SIGTERM'); } catch { /* gone */ }
  }

  call<T extends object>(req: Record<string, unknown>): Promise<T> {
    return new Promise<T>((ok, fail) => {
      if (!this.harness?.stdin?.writable) { fail(new Error('no harness')); return; }
      this.waiting.push((a) => ok(a as unknown as T));
      this.harness.stdin.write(`${JSON.stringify(req)}\n`);
    });
  }

  room(): Promise<{ tick: number; phase: string | null; players: Seat[] }> { return this.call({ op: 'room' }); }
  async seat(id: number): Promise<Seat> { return (await this.room()).players.find((p) => p.id === id)!; }
  async origin(suffix: string): Promise<{ path: string; at: V3 }> {
    const o = await this.call<{ path: string | null; at: V3 | null }>({ op: 'origin', suffix });
    expect(o.path, `the fire node ending ${suffix}`).not.toBeNull();
    return o as { path: string; at: V3 };
  }
  async active(paths: readonly string[]): Promise<boolean[]> { return (await this.call<{ active: boolean[] }>({ op: 'active', paths })).active; }
  async ground(x: number, z: number): Promise<number[]> { return (await this.call<{ ys: number[] }>({ op: 'ground', x, z })).ys; }
  /** The room's events since the last read, kept in `sent` too. */
  async events(): Promise<RoomEvent[]> {
    const e = (await this.call<{ events: RoomEvent[] }>({ op: 'events' })).events;
    this.sent.push(...e);
    return e;
  }

  // ---- DF-12: the hostage ops (`./sceneRoundHarness`'s `hostages` .. `route`) ----
  async hostages(): Promise<RoomHostage[]> { return (await this.call<{ hostages: RoomHostage[] }>({ op: 'hostages' })).hostages; }
  /** Seat `id`'s order on hostage `index` through the room's own test, from the seat's camera eye; null when taken. */
  async order(id: number, index: number, cmd: 4 | 5): Promise<string | null> { return (await this.call<{ refusal: string | null }>({ op: 'order', id, index, cmd })).refusal; }
  /** The bounded test instrument: hostage `index`'s feet (and its follower's body) set to `at` -- an adaptation, no rule. */
  async putHostage(index: number, at: V3): Promise<boolean> { return (await this.call<{ ok: boolean }>({ op: 'putHostage', index, at })).ok; }
  async zones(): Promise<{ name: string; centre: V3 | null }[]> { return (await this.call<{ zones: { name: string; centre: V3 | null }[] }>({ op: 'zones' })).zones; }
  /** The kind-1 zones holding the point's cell, as the rescue test locates a hostage. */
  async zone(at: readonly number[]): Promise<string[]> { return (await this.call<{ zones: string[] }>({ op: 'zone', at })).zones; }
  async cell(cell: AiCell): Promise<V3 | null> { return (await this.call<{ at: V3 | null }>({ op: 'cell', cell })).at; }
  /** The hostages' planner's route on the AI grid from `from`'s cell to `to`'s, each point a cell's centre; null when none. */
  /** DT-T2: the DT-T1 leader's walked way round an unreachable point (the harness `detour`); null path when none. */
  async detour(from: readonly number[], goals: readonly (readonly number[])[]): Promise<{ path: V3[] | null; reached: number }> {
    return this.call<{ path: V3[] | null; reached: number }>({ op: 'detour', from, goals });
  }
  async route(from: readonly number[], to: readonly number[]): Promise<{ points: V3[] | null; links: number; located?: { from: boolean; to: boolean } }> {
    return this.call<{ points: V3[] | null; links: number; located?: { from: boolean; to: boolean } }>({ op: 'route', from, to });
  }
  /**
   * DF-13: a route made one a SEAL's body walks (`./bodyWalkway` `refineWalkway` on the room's hull), with the `walkRoute`
   * options it is walked with (`WALKWAY`'s: every point kept, each inner one within 3 u) -- the harness's, so this file
   * loads none of the mover.
   */
  async walkway(points: readonly V3[]): Promise<{
    points: V3[]; walk: { step: number; within: number; cells: (CellBox | null)[] };
    heights: { rise: number; drop: number; riseAt: V3 | null; dropAt: V3 | null }; limits: { rise: number; drop: number };
  }> {
    const w = await this.call<{ points: V3[]; cells: (CellBox | null)[]; walk: { step: number; within: number }; heights: { rise: number; drop: number; riseAt: V3 | null; dropAt: V3 | null }; limits: { rise: number; drop: number } }>({ op: 'walkway', points });
    return { points: w.points, walk: { ...w.walk, cells: w.cells }, heights: w.heights, limits: w.limits };
  }
  /** DF-13: an action's node on the map (`MapMeta.actions`, actions.rdr), or null. */
  async action(node: string): Promise<V3 | null> { return (await this.call<{ at: V3 | null }>({ op: 'action', node })).at; }
  /** DT-T2: the lever gates as the room's set holds them (the harness's `gates`), and its 'action: busy' drop count. */
  async gates(): Promise<{ gates: RoomGate[]; busyDrops: number }> { return this.call<{ gates: RoomGate[]; busyDrops: number }>({ op: 'gates' }); }

  /** The last lines of the harness's own log, for a failure's message. */
  tail(n = 5): string { return this.lines.slice(-n).join(' | '); }
}

/**
 * One seat's page joined to the harness's room (`go`: the spec's own `page.goto`, so `../test/flyAccess.test.ts`'s scan sees
 * the match it plays), its world and effects loaded (`demolitionBlast.spec.ts`'s `joinPage`). DT-T2 (a test instrument):
 * given `video`, the context records the page (Playwright's `recordVideo`, as `requiemRound.spec.ts` films) into that
 * directory at `size` (default 1280 x 720), its viewport the same size; without it, as before.
 */
export async function joinRoom(
  opened: OpenedContexts, browser: Browser, name: string, go: (page: Page) => Promise<unknown>,
  video?: { dir: string; size?: { width: number; height: number } },
): Promise<Page> {
  const size = video?.size ?? { width: 1280, height: 720 };
  const context = opened.add(await browser.newContext(video ? { viewport: size, recordVideo: { dir: video.dir, size } } : { viewport: { width: 960, height: 600 } }));
  await context.addInitScript(n => { localStorage.setItem('s2u.mp.name', n); localStorage.setItem('s2u.viewer.panelOpen', '0'); }, name);
  const page = await context.newPage();
  await go(page);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.effects().loaded), { timeout: 60_000 }).toBe(true);
  return page;
}

/** The page's fly camera held at a fixed pose (degrees; yaw 0 looks down -z), the development figures hidden. */
export async function holdCamera(page: Page, pose: { x: number; y: number; z: number; yaw: number; pitch: number }): Promise<void> {
  await page.evaluate((cam) => { window.__viewer.setMode('fly'); window.__viewer.setCamera(cam); }, pose);
  const figures = page.getByRole('button', { name: 'Hide figures', exact: true });
  if (await figures.isVisible()) await figures.click();
}

/** A shot under the test's output dir (and `V0415_OUT/<dir>` when set). */
export async function shot(page: Page, outputPath: (name: string) => string, dir: string, name: string): Promise<void> {
  await page.screenshot({ path: outputPath(name) });
  if (OUT) { mkdirSync(join(OUT, dir), { recursive: true }); await page.screenshot({ path: join(OUT, dir, name) }); }
}

/** The readout beside the shots. */
export function readout(outputPath: (name: string) => string, dir: string, data: unknown): void {
  const text = JSON.stringify(data, null, 2);
  writeFileSync(outputPath('readout.json'), text);
  if (OUT) { mkdirSync(join(OUT, dir), { recursive: true }); writeFileSync(join(OUT, dir, 'readout.json'), text); }
}

export interface PageState { active: (boolean | null)[]; health: number; explosions: { item: string; pos: V3 }[]; played: Record<string, number> }

/**
 * The page's own view of the match: its world's flags at `paths` (`worldActive`), its health bar (`hud().model.health`), the
 * explosions its thrower played (`grenade().explosions`: a scene round's copy among them, `GrenadeThrower.fireScene`),
 * its effects' plays by name.
 */
export function pageState(page: Page, paths: readonly string[]): Promise<PageState> {
  return page.evaluate((ps) => ({
    active: ps.map((p) => window.__viewer.worldActive(p)),
    health: window.__viewer.hud().model.health,
    explosions: window.__viewer.grenade().explosions.map((e) => ({ item: e.item, pos: [e.pos[0], e.pos[1], e.pos[2]] as [number, number, number] })),
    played: { ...window.__viewer.effects().played },
  }), paths);
}

/** The page's explosions within `within` u of `at`. */
export const explosionsAt = (s: PageState, at: readonly number[], within = 1): { item: string; pos: V3 }[] =>
  s.explosions.filter((e) => Math.hypot(e.pos[0] - at[0]!, e.pos[1] - at[1]!, e.pos[2] - at[2]!) < within);

// ---- DF-12: the hostage ops on a page (product track: test instruments; nothing the game does changes) ----

/** The page's own feet (`net().feet`). */
export async function feetOf(page: Page): Promise<V3> {
  const f = await page.evaluate(() => window.__viewer.net?.()?.feet ?? null);
  if (!f) throw new Error('the page has no feet (not joined)');
  return [f[0]!, f[1]!, f[2]!];
}

/** The hostages as the page was told them (`net().hostages`: the AI's top state, the leader). */
export const pageHostages = (page: Page): Promise<{ id: number; alive: boolean; ai: number; leader: number | null; unit: number }[]> =>
  page.evaluate(() => window.__viewer.net?.()?.hostages ?? []);

/** The HUD's EXTRACTION marks now (`hud().model.hostageMarks`), counted apart (`markCounts`). */
export const marksOf = (page: Page): Promise<{ hostage: number; extraction: number }> =>
  page.evaluate(() => (window.__viewer.hud().model.hostageMarks ?? []).map((m) => ({ bitmap: m.bitmap }))).then(markCounts);

/** Hostage `index` of the room as he stands now, his place agreed between the room and `page` (`agreedPlace`): for the order's aim. */
export async function hostageNow(rig: SceneRoundRig, page: Page, index: number): Promise<RoomHostage> {
  const h = (await rig.hostages())[index]!;
  const at = await agreedPlace(h.id, async () => ({
    room: (await rig.hostages())[index]!.at,
    page: await page.evaluate((id) => window.__viewer.net?.()?.bodies.find((b) => b.id === id)?.feet ?? null, h.id),
  }));
  return { ...(await rig.hostages())[index]!, at };
}

/** The kind-1 zones holding the page's feet's cell (the harness's `zone`). */
export async function zoneOf(rig: SceneRoundRig, page: Page): Promise<string[]> { return rig.zone(await feetOf(page)); }

/**
 * The order as a player gives it: the page turns onto hostage `h` within the look's law (`turnTo`: the yaw toward it,
 * then the pitch stepped down, `ORDER_PITCH_SWEEP`) through the band that offers FOLLOW! on that hostage (`net().offer`),
 * to its middle, taps the
 * order's key (`orderTap`: the development keyboard's X) and waits for the room's answer on the page: the hostage in
 * state 9 with this page's seat as its leader. The look is levelled again for the walk. Throws, with the sweep's whys,
 * when no offer comes.
 *
 * #1092 (LATER 2495; a change to the TEST only): the yaw is the one `turnToward` settles on -- R4P-301's foot plant
 * (fc1506c838, the original's) slides the feet on the standing turn, so the aim is taken again from where the turn left
 * them, at most AIM_PASSES_MAX turns, within AIM_SETTLED_DEG -- before the pitch sweep, as `./hostageOrder.spec.ts` and
 * `./handsonActionOrder.spec.ts` aim. Was: the yaw taken once from the feet BEFORE the turn, and every pitch swept beside
 * the body after it (the shard-6 red at 094f390f7f: 'no pick' at every pitch on hostage 241, 13.2 u off).
 * `../test/e2eOrderFollowAim.test.ts` holds it on a stand-in page.
 */
export async function orderFollow(page: Page, h: { id: number; at: readonly number[] }): Promise<{ offer: unknown; whys: string[] }> {
  await page.bringToFront();
  const yaw = await turnToward(page, h.at, 0);
  const feet = await feetOf(page);
  type Offer = { hostage: number; cmd: number; text: string } | null;
  const offerOf = (): Promise<Offer> => page.evaluate(() => window.__viewer.net?.()?.offer ?? null);
  let offer: Offer = null;
  const whys: string[] = [];
  const follows = (o: Offer): boolean => !!o && o.hostage === h.id && o.cmd === ORDER_FOLLOW;
  // LATER 1279 (as `./hostageOrder.spec.ts`): ordering at the FIRST offered pitch put the order on the drawn body's top
  // edge, where the room refused it ("not aimed") on the boxes -- HITBOX-TRACE, `box/hitboxtrace-583bea415/`: every order
  // aimed into the body was taken. A player aims at the body: the sweep goes on through the band of pitches that offer
  // FOLLOW! (two misses in a row end it: the offer flickers off for a frame) and the order is given at its middle. A
  // change to the TEST only; the edge difference is left open for the simulation track.
  let first: number | null = null, last: number | null = null, misses = 0;
  for (const pitch of ORDER_PITCH_SWEEP) {
    await turnTo(page, yaw, pitch);
    let here: Offer = null;
    for (let i = 0; i < 6 && !follows(here); i++) {
      here = await offerOf();
      if (!follows(here)) await page.waitForTimeout(50);
    }
    if (follows(here)) { if (first === null) first = pitch; last = pitch; misses = 0; continue; }
    whys.push(`${pitch}: ${JSON.stringify(here) ?? 'none'} ${await page.evaluate(() => window.__viewer.net?.()?.offerWhy ?? null)}`);
    if (first !== null && ++misses >= 2) break;
  }
  if (first !== null && last !== null) {
    const mid = (first + last) / 2;
    await turnTo(page, yaw, mid);
    for (let i = 0; i < 6 && !follows(offer); i++) { offer = await offerOf(); if (!follows(offer)) await page.waitForTimeout(50); }
    if (!follows(offer)) whys.push(`offered ${first}..${last}, lost at the middle ${mid}: ${JSON.stringify(offer) ?? 'none'}`);
  }
  if (!(offer && offer.hostage === h.id && offer.cmd === ORDER_FOLLOW)) {
    throw new Error(`FOLLOW! not offered on hostage ${h.id} at ${JSON.stringify(h.at)} from ${JSON.stringify(feet)}: ${whys.join(' | ')}`);
  }
  for (const step of orderTap()) {
    if ('down' in step) await page.keyboard.down(step.down);
    else if ('up' in step) await page.keyboard.up(step.up);
    else await page.waitForTimeout(step.wait);
  }
  const me = await page.evaluate(() => window.__viewer.net!()!.id);
  await expect.poll(async () => { const x = (await pageHostages(page)).find((y) => y.id === h.id); return x ? [x.ai, x.leader] : null; }, { timeout: 3_000 })
    .toEqual([HOSTAGE_FOLLOW_STATE, me]);
  await turnTo(page, yaw, 0);
  return { offer, whys };
}

/**
 * The page walks to `to` as a player does: its look steered toward the point within the law (`steer`; a turn over 60
 * degrees made standing, `turnTo`) and the development keyboard's W held, until its feet are within `within` u
 * (horizontal). Throws when the feet stop gaining on the point for `stallMs` of walking or the walk passes `timeoutMs`:
 * the stall clock (`walkStallClock`) restarts after a standing turn and when W is next held, so a turn slowed by a busy
 * host is not counted as a stall (the box run 20261109T0252Z). The stall's message carries what tells a stalled page from
 * a held body: how long W was held, the page's corrections (`net().corrections`), its seat and, given `room` (the spec's
 * rig), the room's feet for that seat.
 *
 * The stall is counted on the page's own time (`walkRead`: the walk's tick, read with the feet), not the wall clock: a
 * frozen page sends no commands, the room steps its SEAL on none, and the wall clock's 6 s ran out on feet that stood
 * because the page did (the shadow PC's A4500, desertGloryRound.spec.ts, 2026-11-10). `timeoutMs` stays the wall
 * clock's outer bound; a walk past it whose page's clock stood is reported frozen, not stalled. A page without the tick
 * (opened without `?devmode`) is timed on the wall clock, as before.
 */
export async function walkTo(page: Page, to: readonly number[], opts: { within?: number; pass?: boolean; stallMs?: number; timeoutMs?: number; cell?: CellBox | null; room?: SceneRoundRig } = {}): Promise<void> {
  const within = opts.within ?? 4, stallMs = opts.stallMs ?? 6_000, timeoutMs = opts.timeoutMs ?? 120_000;
  await page.bringToFront();
  let yaw = (await page.evaluate(() => window.__viewer.pose())).yaw, at = Date.now();
  let held = false;
  const first = await walkRead(page);
  const from = first.feet;                                         // the leg's start, for `reachedAlongLeg`
  // The clock's time: the page's walk ticks in ms when the page answers them, else the wall clock (`walkStallClock`).
  const onTicks = first.tick !== null;
  // The page's time, kept monotonic: a tick that goes back (a reload, a reset of the walk's count) is re-based so the page's
  // clock carries on from where it stood (the review of agent/walk-freeze, F3).
  let lastTick = first.tick ?? 0, tickBase = 0;
  const pageMs = (tick: number | null): number => {
    if (!onTicks) return Date.now();
    if (tick !== null) { if (tick < lastTick) tickBase += lastTick - tick; lastTick = tick; }
    return (tickBase + lastTick) * WALK_TICK_MS;
  };
  const t0 = Date.now(), clock = walkStallClock(stallMs, pageMs(first.tick), { wall: t0, timeoutMs });
  let lastRead = Date.now(), widestRead = 0;                       // the widest gap between reads, for a stall's message
  try {
    for (;;) {
      const r = await walkRead(page), f = r.feet, d = flat(f, to), t = pageMs(r.tick);
      { const tr = Date.now(); widestRead = Math.max(widestRead, tr - lastRead); lastRead = tr; }
      const c = opts.cell;
      // `pass` (a route's inner points, `walkRoute`): passing the point near it is reaching it; a walk's end -- the stand,
      // Safety's centre -- must be reached (within its window), not passed: the SEAL past his stand by up to 12 u could
      // stand where the route planner finds no path out (e1531eab0, shadow's dg3: "the route to Safety from the stand" null).
      if ((opts.pass ? reachedAlongLeg(from, to, f, within) : d <= within) || (c && f[0] >= c.minX && f[0] < c.maxX && f[2] >= c.minZ && f[2] < c.maxZ)) return;
      const w = Date.now();
      clock.progress(d, t, w);
      const end = clock.ended(t, w);
      if (end) {
        const why = await stallWhy(page, opts.room);
        const time = onTicks ? "of the page's walk ticks" : 'of wall clock (the page answers no walk tick)';
        const said = end === 'stalled' ? `no gain for ${stallMs} ms ${time}`
          : end === 'frozen' ? `page frozen: its walk tick stood for the last ${clock.frozenMs(w)} ms of wall clock, past ${timeoutMs} ms`
            : `past ${timeoutMs} ms`;
        throw new Error(`walkTo ${JSON.stringify(to.map((v) => Math.round(v)))} stopped at ${JSON.stringify(f.map((v) => Math.round(v)))}, ${d.toFixed(1)} u off (best ${clock.best().toFixed(1)}); `
          + `${said}; the page's time ${(clock.elapsed(t) / 1000).toFixed(1)} s against ${((w - t0) / 1000).toFixed(1)} s of wall clock; `
          + `W held ${Math.round(clock.heldSinceRestartMs(t))} ms since the clock's restart, ${Math.round(clock.heldMs(t))} ms in all (${onTicks ? "the page's time" : 'wall clock'}); reads up to ${widestRead} ms apart; ${why}`);
      }
      const want = yawToward(f, to);
      if (Math.abs(turnOf(yaw, want)) > 60) {
        if (held) { await page.keyboard.up('KeyW'); held = false; clock.standing(t); }
        await turnTo(page, want, 0);
        yaw = want; at = Date.now();
        clock.restart(onTicks ? pageMs(await walkTick(page)) : at);
        continue;
      }
      const now = Date.now();
      yaw = steer(yaw, want, now - at);
      at = now;
      await page.evaluate((y) => window.__viewer.setCamera({ yaw: y, pitch: 0 }), yaw);
      if (!held) { await page.keyboard.down('KeyW'); held = true; clock.walking(t); }
      await page.waitForTimeout(40);
    }
  } finally {
    if (held) await page.keyboard.up('KeyW');
  }
}

/** The walk's fixed step in ms (`EphFrame.tick`: one per mover step of `TICK` = 1/60 s). */
const WALK_TICK_MS = 1000 / 60;

/**
 * The page's feet (`net().feet`) and its own clock, the walk's tick (`ephFrame().tick`: `WalkMode.ticks`, one per mover
 * step, each the command the page sends), in one read. The tick is null without `?devmode` (`ephFrame` answers null).
 * The tick, as `net()` answers no command seq: it counts each step the page sends, so a frozen page's stands with its feet.
 */
async function walkRead(page: Page): Promise<{ feet: V3; tick: number | null }> {
  const r = await page.evaluate(() => {
    const v = window.__viewer;
    return { f: v.net?.()?.feet ?? null, tick: v.ephFrame()?.tick ?? null };
  });
  if (!r.f) throw new Error('the page has no feet (not joined)');
  return { feet: [r.f[0]!, r.f[1]!, r.f[2]!], tick: r.tick };
}

/** The walk's tick alone (`walkRead`), for the clock's restart after a standing turn; null without `?devmode`. */
const walkTick = (page: Page): Promise<number | null> => page.evaluate(() => window.__viewer.ephFrame()?.tick ?? null);

/**
 * An instrument for the page freeze (agent/walk-freeze; product track: it changes nothing the game does): with
 * `S2U_E2E_CDP_TRACE=<dir>` set, Chrome's own performance trace of `page` -- the main thread's tasks, frames, V8 and its
 * GC, the GPU process -- from now until the returned `stop` runs, written to `<dir>/<file>` as a trace-event JSON
 * (DevTools' Performance panel or Perfetto open it). Unset, it returns null and costs nothing. The A4500 freeze (shadow,
 * desertGloryRound run 2 at b06abea9f: "reads up to 1312 ms apart" after cdoor1's swing) left no recording of the
 * SEAL's page, so a long task there could not be named.
 */
export async function cdpTraceStart(page: Page, file: string): Promise<(() => Promise<void>) | null> {
  const dir = process.env['S2U_E2E_CDP_TRACE'];
  if (!dir) return null;
  const session = await page.context().newCDPSession(page);
  const events: unknown[] = [];
  session.on('Tracing.dataCollected', (e: { value: unknown[] }) => { events.push(...e.value); });
  try {
    await session.send('Tracing.start', {
      transferMode: 'ReportEvents',
      traceConfig: {
        // Most of DevTools' own recording set: the tasks (toplevel), frames, V8 with its GC and sampled stacks, the GPU process --
        // the stacks name the function a long task spent its time in (the review of agent/walk-freeze, F2).
        includedCategories: [
          'toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
          'disabled-by-default-devtools.timeline.stack', 'v8', 'v8.execute', 'disabled-by-default-v8.gc',
          'disabled-by-default-v8.cpu_profiler', 'blink.user_timing', 'gpu', 'loading',
        ],
      },
    });
  } catch (e) {
    await session.detach().catch(() => undefined);
    throw e;
  }
  let stopped = false;
  return async () => {
    if (stopped) return;
    stopped = true;
    try {
      // A frozen or crashed page may never send tracingComplete: wait at most 15 s, then keep what arrived (F1); an end
      // the session refused (a crashed page, a closed session) waits for nothing (the re-review of 69b5f5fdb, 2).
      const done = new Promise<void>((resolve) => { session.once('Tracing.tracingComplete', () => resolve()); });
      const ended = await session.send('Tracing.end').then(() => true, () => false);
      if (ended) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([done, new Promise<void>((resolve) => { timer = setTimeout(resolve, 15_000); })]);
        clearTimeout(timer); // (the re-review, 1: no 15 s timer left holding the worker)
      }
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, file), JSON.stringify({ traceEvents: events }));
    } finally {
      await session.detach().catch(() => undefined);
    }
  };
}

/** A stalled walk's readout: the page's seat and corrections (`net()`) and, given the rig, the room's feet for that seat. */
async function stallWhy(page: Page, room: SceneRoundRig | undefined): Promise<string> {
  const n = await page.evaluate(() => { const x = window.__viewer.net?.(); return x ? { id: x.id, corrections: x.corrections, rtt: x.rtt } : null; }).catch((e: unknown) => String(e));
  if (!n || typeof n === 'string') return `the page's net: ${n ?? 'none'}`;
  let seat = 'no rig given';
  if (room) {
    const s = await room.seat(n.id).catch((e: unknown) => String(e));
    seat = typeof s === 'string' ? s : s ? `feet ${JSON.stringify(s.feet.map((v) => Math.round(v * 10) / 10))}, alive ${s.alive}, hp ${s.hp}` : 'not in the room';
  }
  return `seat ${n.id}: corrections ${JSON.stringify(n.corrections)}, rtt ${n.rtt}; the room's: ${seat}`;
}

/**
 * The page walks a route's points in turn (`walkTo`; the first point is where it stands, `waypoints` thins points nearer
 * than `step` u), and after each, when `follow` is given, waits up to `followMs` for it to answer true (the follower
 * caught up, read off the room).
 */
export async function walkRoute(page: Page, route: readonly V3[], opts: { step?: number; within?: number; cells?: readonly (CellBox | null)[]; follow?: () => Promise<boolean>; followMs?: number; room?: SceneRoundRig } = {}): Promise<void> {
  const points = waypoints(route, opts.step ?? 8);
  // DF-13: a `walkway` point on a prop's top is reached once the feet are in its AI cell (`cells`, by the route's index).
  const cellOf = (p: V3): CellBox | null => { const i = route.findIndex((q) => q[0] === p[0] && q[2] === p[2]); return i >= 0 ? opts.cells?.[i] ?? null : null; };
  for (const [i, p] of points.entries()) {
    const last = i === points.length - 1;
    await walkTo(page, p, { within: last ? 4 : opts.within ?? 6, pass: !last, cell: last ? null : cellOf(p), ...(opts.room ? { room: opts.room } : {}) });
    if (opts.follow) {
      try {
        await expect.poll(opts.follow, { timeout: opts.followMs ?? 20_000, message: `the follower at waypoint ${i} ${JSON.stringify(p)}` }).toBe(true);
      } catch (e) {
        // The follow's failure says where the hostages are and in what state (the review of agent/walkto-pass, F3), and
        // where the leader stands, so a stuck follower is told from a lagging one.
        const hs = opts.room ? await opts.room.hostages().catch(() => null) : null;
        const me = await feetOf(page).catch(() => null);
        const seen = hs ? hs.map((h) => `${h.id}: ${JSON.stringify(h.at.map((v) => Math.round(v * 10) / 10))} ai ${h.ai}${h.rescued ? ' rescued' : ''}`).join('; ') : 'no rig';
        throw new Error(`${e instanceof Error ? e.message : String(e)}; the leader at ${JSON.stringify(me?.map((v) => Math.round(v * 10) / 10) ?? null)}; hostages ${seen}`, { cause: e });
      }
    }
  }
}

/** Every page's rescue count (`rescuedCount` of its hostage list) at least `n` within `timeout`. */
export async function waitRescued(pages: readonly Page[], n: number, timeout = 10_000): Promise<number[]> {
  for (const p of pages) await expect.poll(async () => rescuedCount(await pageHostages(p)), { timeout }).toBeGreaterThanOrEqual(n);
  return Promise.all(pages.map(async (p) => rescuedCount(await pageHostages(p))));
}
