import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { TICK_HZ, type ClientEvent, type SceneProjectileWire, type ServerEvent } from '../src/net/protocol';
import { NODEACTION_ROOT } from '../src/tauntMenu';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { installStartupPads, pressPad } from './startupDevices';
import { walkTo } from './sceneRoundRig';
import { standOn } from './standOn';
import { turnTo } from './turnWithinLaw';
import { TEST_ROOM } from './urls';
import { aircraftDraws, frameAircraft, observeProjectileWelcome, observeRadioScenes, projectileObservation, radioEnvironment,
  startProjectileObservation, aircraftMoves, radioDrawn, liteStrike, startLiteStrike } from './remainingRadioView';

/**
 * SANDSTORM-NEXT (research 174 section 11; carried from #1082, MP73's rows only): AIRSTRIKE AT CLIFFS and AT DUNES as the
 * pages hold them -- two full pages, one Xbox Lite page, a page that joins with rockets in the air, a reconnect across a
 * round's start, and a second strike. Each step asserts what each page HOLDS (the helicopter's meshes move, the rockets
 * fly, the room's blasts are drawn where the room put them); the screenshots are review artifacts, no original-image
 * comparison. The fake pad opens the map's own command menu and picks its row; the room must admit it. No direct
 * executeAction, no made-up event, no game timer changed. Test setup only: the caller set
 * down on the way to the radio (he walks the rest), one page's admission held at the room's load, one socket cut at the server, and the round started again.
 *
 * It needs a real GPU, the disc image (SOCOM_ISO) and S2U_STRIKE=1: without any of them both cases are SKIPPED, and
 * "2 skipped" is not a pass (docs/TESTING.md, "The strike spec"):
 *   S2U_STRIKE=1 S2U_E2E_RENDERER=d3d11 SOCOM_DISC=<extracted disc> SOCOM_ISO=<disc image> \
 *     npx playwright test packages/viewer/e2e/remainingRadioStrikes.spec.ts --workers=1
 */
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env.SOCOM_DISC || process.env.S2U_TEST_FIXTURES || join(WEB, 'test-fixtures');
const PORT = workerPort('REMAINING_RADIO_PORT', process.env.REMAINING_RADIO_PORT, 8931);
const ISO = process.env.SOCOM_ISO ?? '';
const CASES = [
  { map: 'MP73', node: 'radio_call_1', label: 'AIRSTRIKE AT CLIFFS', team: 'terrorist' },
  { map: 'MP73', node: 'radio_call_2', label: 'AIRSTRIKE AT DUNES', team: 'terrorist' },
] as const;
/** The helicopter's node, and the seconds until the row called is taken again: its program's end (55.5 s, research 174 s11.8). */
const CHOPPER = 'worldmodel/chopper1', STRIKE_S = 58;
type V3 = [number, number, number];
type Radio = { index: number; node: string; path: string; valve: string; label: string; at: V3 };
type State = { tick: number; phase: string; players: { id: number; team: string; alive: boolean; feet: V3 }[];
  states: { path: string; active: boolean }[]; presentation: { actions: { age: number; action: number }[] };
  projectiles: SceneProjectileWire[]; chopper: unknown; drops: Record<string, number> };
type Wire = Extract<ServerEvent, { type: 'action' | 'sceneProjectile' | 'sceneRound' | 'welcome' | 'roundStart' }>;

class RadioRig {
  private child: ChildProcess | null = null;
  private readonly pending: { resolve(value: object): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }[] = [];
  readonly lines: string[] = [];
  async start(map: string): Promise<void> {
    const child = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/remainingRadioHarness.ts'], {
      cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT), MAP: map }, stdio: 'pipe', detached: process.platform !== 'win32',
    });
    this.child = child;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`radio harness start timeout: ${this.lines.slice(-6).join(' | ')}`)), 60_000);
      let buffer = '';
      child.stdout!.on('data', (data: Buffer) => {
        buffer += data.toString(); const rows = buffer.split('\n'); buffer = rows.pop() ?? '';
        for (const line of rows.filter(Boolean)) {
          this.lines.push(line);
          let value: Record<string, unknown>;
          try { value = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
          if (value.msg === 'harness ready') { clearTimeout(timer); resolve(); }
          if ('re' in value) {
            const wait = this.pending.shift();
            if (wait) { clearTimeout(wait.timer); if (value.error) wait.reject(new Error(String(value.error))); else wait.resolve(value); }
          }
        }
      });
      child.stderr!.on('data', (data: Buffer) => this.lines.push(`stderr: ${data.toString()}`));
      child.once('error', (error) => { clearTimeout(timer); reject(error); });
      child.once('exit', (code) => {
        clearTimeout(timer); const error = new Error(`radio harness exited ${code}: ${this.lines.slice(-6).join(' | ')}`);
        reject(error); for (const wait of this.pending.splice(0)) { clearTimeout(wait.timer); wait.reject(error); }
      });
    });
  }
  call<T extends object>(request: object): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (!this.child?.stdin?.writable) { reject(new Error('radio harness not running')); return; }
      const timer = setTimeout(() => reject(new Error(`radio harness answer timeout: ${JSON.stringify(request)}`)), 15_000);
      this.pending.push({ resolve: (value) => resolve(value as T), reject, timer });
      this.child.stdin.write(`${JSON.stringify(request)}\n`);
    });
  }
  state(): Promise<State> { return this.call({ op: 'state' }); }
  async stop(): Promise<void> {
    const child = this.child; this.child = null;
    for (const wait of this.pending.splice(0)) { clearTimeout(wait.timer); wait.reject(new Error('radio harness stopped')); }
    if (!child?.pid || child.exitCode !== null) return;
    const gone = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.stdin?.end();
    await Promise.race([gone, new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
    if (child.exitCode === null) { if (process.platform === 'win32') child.kill(); else process.kill(-child.pid, 'SIGTERM'); }
    await Promise.race([gone, new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
  }
}

const opened = new OpenedContexts();
let rig: RadioRig | null = null;
type Client = { page: Page; wire: Wire[]; sentActions: Extract<ClientEvent, { type: 'action' }>[];
  errors: string[]; picks: string[]; environment?: object; explosions?: object[] };
const clients: Client[] = [];
/** The pages whose line this test cut: their closed socket is the test's doing. */
const cut = new Set<Client>();
let record: Record<string, unknown> = {};
test.afterEach(async ({}, info) => {
  if (record.phaseJoin) {
    for (const client of clients) if (!client.page.isClosed()) {
      const observed = await projectileObservation(client.page, true).catch((error) => ({ frames: [], error: String(error) }));
      if (('started' in observed && observed.started) || observed.error) record.projectileObservation ??= observed;
    }
    if (rig) record.joinGate = await rig.call({ op: 'cancelJoinGate' }).catch((error) => ({ error: String(error) }));
  }
  if (rig) {
    try {
      record.finalRoom = await rig.state();
      record.eventsAfterTest = (await rig.call<{ events: object[] }>({ op: 'events' })).events;
    } catch (error) { record.finalRoomError = String(error); }
    const logPath = info.outputPath('radio-harness.log'); writeFileSync(logPath, rig.lines.join('\n'));
    await info.attach('radio-harness-log', { path: logPath, contentType: 'text/plain' });
  }
  const recordPath = info.outputPath('radio-strike-record.json');
  writeFileSync(recordPath, JSON.stringify({ ...record,
    clients: clients.map((c) => ({ url: c.page.url(), environment: c.environment, explosions: c.explosions,
      wire: c.wire, sentActions: c.sentActions, errors: c.errors, picks: c.picks })) }, null, 2));
  await info.attach('radio-strike-record', { path: recordPath, contentType: 'application/json' });
  if (info.status !== info.expectedStatus) for (const [i, client] of clients.entries()) {
    if (!client.page.isClosed()) await client.page.screenshot({ path: info.outputPath(`failure-${i}.png`), timeout: 5000 }).catch(() => {});
  }
});
test.afterEach(() => opened.closeAll());
test.afterEach(async () => { await rig?.stop(); rig = null; clients.length = 0; cut.clear(); record = {}; });

async function pageOn(browser: Browser, map: string, name: string, watch = false, deferWelcome = false): Promise<Client> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 600 } }));
  await context.addInitScript((name) => { localStorage.setItem('s2u.mp.name', name); localStorage.setItem('s2u.viewer.panelOpen', '0'); }, name);
  const page = await context.newPage(), wire: Wire[] = [], errors: string[] = [], picks: string[] = [];
  const client: Client = { page, wire, sentActions: [], errors, picks }; clients.push(client);
  await installStartupPads(page);
  await observeRadioScenes(page);
  if (deferWelcome) await observeProjectileWelcome(page, `ws://127.0.0.1:${PORT}/ws`);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !(cut.has(client) && /WebSocket|ERR_/.test(message.text()))) errors.push(message.text());
    if (message.text().startsWith('[action]')) picks.push(message.text());
  });
  page.on('websocket', (socket) => {
    if (socket.url() !== `ws://127.0.0.1:${PORT}/ws`) return;
    socket.on('close', () => { if (!cut.has(client)) errors.push('match socket disconnected'); });
    socket.on('framesent', ({ payload }) => {
      if (typeof payload !== 'string') return;
      try { const event = JSON.parse(payload) as ClientEvent; if (event.type === 'action') client.sentActions.push(event); } catch { /* binary/other text */ }
    });
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return;
      try { const event = JSON.parse(payload) as Wire; if (['welcome', 'action', 'sceneRound', 'sceneProjectile', 'roundStart'].includes(event.type)) wire.push(event); } catch { /* binary/other text */ }
    });
  });
  await page.goto(`${TEST_ROOM}?mode=play&map=${map}&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory${watch ? '&spectate' : ''}`);
  if (!deferWelcome) {
    await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.role ?? null), { timeout: 120_000 }).toBe(watch ? 'spectator' : 'player');
    await expect.poll(() => page.evaluate(() => window.__viewer?.loading().blocked ?? true), { timeout: 120_000 }).toBe(false);
  }
  await expect.poll(() => page.evaluate(() => window.__viewer?.effects().loaded ?? false), { timeout: deferWelcome ? 120_000 : 5000 }).toBe(true);
  client.environment = await radioEnvironment(page);
  await page.evaluate(() => window.__viewer.actionPickLog?.(false)); // Existing read-only log, only when its reason changes.
  return client;
}

/**
 * The caller's stand and look at the radio. The ORIGINAL shows its prompt from these feet at this yaw (r0004, its own
 * -144.27; measured 2026-12-22, one console; its pitch was not read there, and no pitch range is asserted here). The port
 * shows its own at this pitch. Not the straight bearing to the radio (-137.1): the camera sits over a shoulder.
 */
const RADIO_POSE = { feet: [928.69, 105.3, 1160.84] as V3, yaw: 215.73, pitch: -20 };

/** Walks the caller to the radio as a player does, from `from` (test setup), and has his page show the prompt at the pose. */
async function atRadio(rig: RadioRig, page: Page, from: V3): Promise<void> {
  await page.bringToFront();
  const id = await page.evaluate(() => window.__viewer.net!()!.id);
  const off = (at: V3) => page.evaluate((f) => { const p = window.__viewer.net!()?.feet; return p ? Math.hypot(...f.map((v, i) => p[i]! - v)) : 9999; }, at);
  await rig.call({ op: 'put', id, at: from });
  await expect.poll(() => off(from), { timeout: 10_000 }).toBeLessThan(4);
  const helo = () => page.evaluate(() => { const m = window.__viewer.hud().model; return m.action === 'helo' && m.actionColour === 'green'; });
  const feet = (): Promise<V3> => page.evaluate(() => [...window.__viewer.net!()!.feet!] as [number, number, number]);
  const off3 = await standOn(RADIO_POSE.feet, RADIO_POSE.yaw, {
    walk: (to) => walkTo(page, to, { within: 1.5, timeoutMs: 40_000 }),
    look: () => turnTo(page, RADIO_POSE.yaw, RADIO_POSE.pitch),
    feet: async () => {                                          // the coast and the turn's slide over: still for a quarter second
      let last = await feet();
      for (let i = 0; i < 20; i++) { await page.waitForTimeout(250); const now = await feet(); if (Math.hypot(...now.map((v, k) => v - last[k]!)) < 0.02) return now; last = now; }
      return last;
    },
    shown: async () => { for (let i = 0; i < 10; i++) { if (await helo()) return true; await page.waitForTimeout(100); } return false; },
  });
  expect(off3, 'the caller stands at the measured spot').toBeLessThan(3);
  await expect.poll(helo, { message: 'the radio\'s prompt on the page at the measured pose', timeout: 5000 }).toBe(true);
}

/** The Xbox Lite page (`xbox-renderer/index.html?mode=walk`) seated in the same room, by its own disc image. */
async function litePage(browser: Browser, map: string): Promise<Client> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 700 } }));
  const page = await context.newPage(), client: Client = { page, wire: [], sentActions: [], errors: [], picks: [] };
  clients.push(client);
  page.on('pageerror', (error) => client.errors.push(error.message));
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => {
    if (typeof payload !== 'string') return;
    try { const event = JSON.parse(payload) as Wire; if (['welcome', 'action', 'sceneRound', 'sceneProjectile', 'roundStart'].includes(event.type)) client.wire.push(event); } catch { /* binary/other text */ }
  }));
  await page.goto('/xbox-renderer/index.html?mode=walk');
  await page.waitForFunction(() => 'xboxPrototypeStrike' in window);
  // The experiment's own list names three maps; its loader takes any stem the disc holds.
  await page.locator('#map').evaluate((select, map) => { (select as HTMLSelectElement).add(new Option(map, map, true, true)); }, map);
  await page.locator('#server').fill(`ws://127.0.0.1:${PORT}/ws`);
  await page.locator('#disc').setInputFiles(ISO);
  await page.locator('#start').click();
  await expect.poll(() => page.evaluate(() => { const r = (window as unknown as { xboxPrototypeReport(): { stage: string; error: string } }).xboxPrototypeReport(); return `${r.stage}${r.error}`; }),
    { timeout: 120_000 }).toBe('rendering');
  return client;
}

const rounds = (wire: Wire[]) => wire.filter((e): e is Extract<Wire, { type: 'sceneRound' }> => e.type === 'sceneRound');
const launches = (wire: Wire[]) => wire.filter((e) => e.type === 'sceneProjectile' && e.projectile.state === 'flight');
const actionsOf = (wire: Wire[], index: number) => wire.filter((e) => e.type === 'action' && e.action === index);
const chopperOn = (page: Page): Promise<boolean | null> => page.evaluate((p) => window.__viewer.worldActive(p), CHOPPER);
const chopperDrawn = async (page: Page): Promise<boolean> => (await aircraftDraws(page)).some((d) => d.visible && d.path.startsWith(CHOPPER));

/** The caller at the radio, its menu open on `selected`'s row; `press` then picks it and waits for the room's own `action`. */
async function menuOn(rig: RadioRig, actor: Client, radios: Radio[], from: V3, selected: Radio): Promise<void> {
  expect(await actor.page.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);
  await atRadio(rig, actor.page, from);
  await pressPad(actor.page, 0);                                 // Cross opens the map's NODEACTION root; no action message yet
  await expect.poll(() => actor.page.evaluate(() => { const m = window.__viewer.taunts(); return [m.open, m.root, m.depth]; })).toEqual([true, NODEACTION_ROOT, 1]);
  expect(await actor.page.evaluate(() => window.__viewer.taunts().columns[0]?.rows.map((r) => r.label))).toEqual(radios.map((r) => r.label));
  for (let n = 0; n < radios.indexOf(selected); n++) await pressPad(actor.page, 13);   // D-pad Down
  await expect.poll(() => actor.page.evaluate(() => window.__viewer.taunts().row)).toBe(radios.indexOf(selected));
}
async function press(rig: RadioRig, actor: Client, selected: Radio): Promise<number> {
  const asked = actor.sentActions.length, before = actionsOf(actor.wire, selected.index).length, { tick } = await rig.state();
  await pressPad(actor.page, 0);
  await expect.poll(() => actor.sentActions.length, { message: 'the page sent the pick' }).toBe(asked + 1);
  await expect.poll(() => actionsOf(actor.wire, selected.index).length, { timeout: 10_000, message: 'the ROOM admits the pick from the measured pose (a refusal here is a finding, not the spec\'s to work round)' }).toBe(before + 1);
  return tick;
}
/** The strike that began at room tick `from` run to its end by the room's own clock, no page drawing the helicopter after it. */
async function runOut(rig: RadioRig, from: number, full: Client[], lite: Client): Promise<void> {
  await expect.poll(async () => (await rig.state()).tick - from, { timeout: 90_000 }).toBeGreaterThan(STRIKE_S * TICK_HZ);
  expect((await rig.state()).phase, 'the round is still in play: a strike that ended it would hide what follows').toBe('play');
  for (const c of full) await expect.poll(() => chopperDrawn(c.page)).toBe(false);
  await expect.poll(async () => (await liteStrike(lite.page)).now?.on).toBe(false);
}

for (const spec of CASES) test(`${spec.map} ${spec.label}: helicopter, rockets and blasts on every page; a mid-flight joiner; a second strike; a reconnect across a round`, async ({ browser }, info) => {
  test.skip(process.env.S2U_STRIKE !== '1', 'a real-GPU run: S2U_STRIKE=1 (docs/TESTING.md, "The strike spec")');
  test.skip(![`${spec.map}.ZDB`, 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p))), 'requires actual map and weapon disc archives (SOCOM_DISC)');
  test.skip(!ISO || !existsSync(ISO), 'the Xbox Lite page reads the disc image (SOCOM_ISO)');
  test.setTimeout(900_000);
  record = { spec, phaseJoin: true };
  rig = new RadioRig(); await rig.start(spec.map);
  const a = await pageOn(browser, spec.map, 'Radio A'), b = await pageOn(browser, spec.map, 'Radio B'), lite = await litePage(browser, spec.map);
  await expect.poll(async () => { const s = await rig!.state(); return [s.phase, s.players.length]; }, { timeout: 120_000 }).toEqual(['play', 3]);
  const data = await rig.call<{ radios: Radio[]; walkFrom: V3 }>({ op: 'radios' });
  const selected = data.radios.find((r) => r.node === spec.node)!;
  expect(selected?.label).toBe(spec.label);
  const actor = (await a.page.evaluate(() => window.__viewer.net!()!.team)) === spec.team ? a : b, other = actor === a ? b : a;
  Object.assign(record, { initial: await rig.state(), selected });
  for (const c of [a, b]) expect(await chopperDrawn(c.page), 'no helicopter before the strike').toBe(false);

  // ---- the first strike, and a page that joins with rockets in the air
  await menuOn(rig, actor, data.radios, data.walkFrom, selected);
  await actor.page.screenshot({ path: info.outputPath('radio-menu.png') });
  // The radio on its table: a strike's program turns the calls' node off and on (`radio_call`, no mesh), never the body or its lights.
  const RADIO = ['radio_on', 'radio_parts'];
  expect(await radioDrawn(actor.page), 'the radio before the strike: its housing and its lights').toEqual(RADIO);
  await rig.call({ op: 'holdProjectileJoin' });
  const joiner = await pageOn(browser, spec.map, 'Radio Joiner', true, true);
  await startProjectileObservation(joiner.page);
  // Test scheduling only (#1082): the strike starts about 12 s into this real pending hello, so its second volley admits the
  // page after LoadingJoin's 20 s ceiling and before the 30 s hello timeout. A missed window fails here, plainly.
  const pendingMs = async (): Promise<number> => {
    const { gate } = await rig!.call<{ gate: { requestedAtMs?: number } }>({ op: 'joinGate' });
    return gate.requestedAtMs ? Date.now() - gate.requestedAtMs : 0;
  };
  await expect.poll(pendingMs, { timeout: 15_000 }).toBeGreaterThanOrEqual(12_000);
  expect(await pendingMs(), 'the prepared joiner must leave time for the hello deadline').toBeLessThan(15_000);
  expect(joiner.wire.filter((e) => e.type === 'welcome')).toEqual([]);
  for (const c of [a, b]) await startProjectileObservation(c.page);
  await startLiteStrike(lite.page, CHOPPER);
  await actor.page.bringToFront();
  const first = await press(rig, actor, selected);
  for (const c of [a, b]) await expect.poll(() => aircraftMoves(c.page), { timeout: 20_000, message: 'the helicopter flies on this page' }).toBe(true);
  expect(await radioDrawn(actor.page), 'the radio during the strike').toEqual(RADIO);
  await actor.page.screenshot({ path: info.outputPath('strike-1-caller.png') });
  await other.page.screenshot({ path: info.outputPath('strike-1-other.png') });
  await lite.page.screenshot({ path: info.outputPath('strike-1-lite.png') });

  // F1: the joiner is welcomed in the strike. The room has the helicopter's node ON; this page is sent no journal and draws none.
  await joiner.page.bringToFront();
  await expect.poll(() => joiner.page.evaluate(() => window.__viewer.net?.()?.role ?? null), { timeout: 30_000 }).toBe('spectator');
  // A page's role is 'spectator' from its start, so the line above can pass before the room has let him in: his hello is held until the second volley.
  await expect.poll(() => joiner.wire.some((e) => e.type === 'welcome'), { timeout: 30_000, message: 'the joiner is welcomed in the strike' }).toBe(true);
  const welcome = joiner.wire.find((e): e is Extract<Wire, { type: 'welcome' }> => e.type === 'welcome')!;
  expect(welcome.join?.scenePresentation, 'a room welcome carries no aircraft journal').toBeUndefined();
  const inAir = (welcome.join?.sceneProjectiles ?? []).filter((p) => p.state === 'flight' && p.age > 0);
  expect(inAir.length, 'the welcome names a rocket already in the air').toBeGreaterThan(0);
  let looked = 0;
  while (looked < 40) {                                          // as long as the room's state has the node on, no frame draws it
    const on = await chopperOn(joiner.page), drawn = await chopperDrawn(joiner.page), still = await chopperOn(joiner.page);
    if (on === false && looked > 0) break;
    if (on && still) { looked++; expect(drawn, 'a standing helicopter on the joiner\'s page').toBe(false); }
    await joiner.page.waitForTimeout(100);
  }
  expect(looked, 'the joiner was watched while the room had the helicopter up').toBeGreaterThan(0);
  await joiner.page.screenshot({ path: info.outputPath('joiner-mid-strike.png') });
  const seen = await projectileObservation(joiner.page, true);
  record.projectileObservation = seen;
  expect(seen.error).toBeUndefined();
  expect(seen.livePids.some((pid) => inAir.some((p) => p.pid === pid)), 'the welcome\'s rocket lives on the joiner\'s page').toBe(true);

  await runOut(rig, first, [a, b, joiner], lite);
  expect(await radioDrawn(actor.page), 'the radio after the strike').toEqual(RADIO);
  // What each page held of the first strike: every rocket the room launched, its drawing moving; every blast where the room put it.
  expect(launches(a.wire).length).toBeGreaterThan(0);
  expect(rounds(b.wire)).toEqual(rounds(a.wire));
  expect(rounds(lite.wire)).toEqual(rounds(a.wire));
  expect(rounds(joiner.wire).length, 'the joiner hears the blasts after his welcome').toBeGreaterThan(0);
  for (const c of [a, b]) {
    const o = await projectileObservation(c.page, true);
    expect(o.error).toBeUndefined();
    expect(o.frames.some((f, i) => o.frames.slice(i + 1).some((g) => g.pid === f.pid && g.key === f.key && Math.hypot(...f.at.map((v, k) => v - g.at[k]!)) > 0.1)), 'a rocket\'s drawing moves').toBe(true);
    for (const r of rounds(c.wire)) expect(o.bursts.some((x) => x.item === r.kind && Math.hypot(...x.pos.map((v, k) => v - r.at[k]!)) < 0.01), `the blast at ${r.at.join()} is drawn`).toBe(true);
    c.explosions = o.bursts;
  }
  const onLite = await liteStrike(lite.page);
  record.lite = onLite;
  expect(onLite.shown, 'the Lite page showed the helicopter').toBeGreaterThan(0);
  expect(onLite.places, 'and moved it').toBeGreaterThan(10);
  expect(onLite.rocketFrames, 'and drew rockets').toBeGreaterThan(0);
  expect(onLite.explosions, 'and every blast').toBe(rounds(lite.wire).length);

  // ---- the second strike: the first joiner's page draws this one; the other full page is cut while it flies
  await menuOn(rig, actor, data.radios, data.walkFrom, selected);
  await startLiteStrike(lite.page, CHOPPER);
  await press(rig, actor, selected);
  for (const c of [a, b, joiner]) await expect.poll(() => aircraftMoves(c.page), { timeout: 20_000, message: 'the second strike flies on this page' }).toBe(true);
  await expect.poll(async () => (await liteStrike(lite.page)).places).toBeGreaterThan(10);
  await joiner.page.screenshot({ path: info.outputPath('strike-2-joiner.png') });

  // F2: the seat's line is lost, the round starts again, and only then is its page welcomed -- the same page, a new round.
  await other.page.evaluate(() => { (window as Window & { __strikePage?: true }).__strikePage = true; });
  const seat = await other.page.evaluate(() => window.__viewer.net!()!.id), welcomes = other.wire.filter((e) => e.type === 'welcome').length;
  cut.add(other);
  await rig.call({ op: 'cut', id: seat });
  await expect.poll(async () => (await rig!.call<{ gate: { phase: string } }>({ op: 'joinGate' })).gate.phase, { timeout: 20_000 }).toBe('pending');
  await rig.call({ op: 'reset' });
  await rig.call({ op: 'releaseJoin' });
  await expect.poll(() => other.wire.filter((e) => e.type === 'welcome').length, { timeout: 20_000 }).toBeGreaterThan(welcomes);
  const epochs = other.wire.flatMap((e) => (e.type === 'welcome' ? [e.epoch] : []));
  expect(epochs.at(-1), 'the reconnect was welcomed into a later round').not.toBe(epochs[0]);
  expect(await other.page.evaluate(() => (window as Window & { __strikePage?: true }).__strikePage), 'the page was not reloaded').toBe(true);
  await expect.poll(() => other.page.evaluate(() => window.__viewer.loading().blocked)).toBe(false);
  for (const c of [a, b, joiner]) await expect.poll(() => chopperDrawn(c.page), { message: 'the old round\'s flight is over' }).toBe(false);
  expect((await rig.state()).presentation.actions).toEqual([]);

  // ---- the new round's first strike: its journal starts at 1 again, and the reconnected page must draw it
  // The seat that came back into the reset round stands in it as a ghost, so his side has nobody alive and the room ends that
  // round 36 s after its start, under a slow walk to the radio. The strike waits for the round in which both sides live.
  await expect.poll(async () => { const s = await rig!.state(); return s.phase === 'play' ? ['seal', 'terrorist'].filter((team) => s.players.some((p) => p.team === team && p.alive)) : s.phase; },
    { timeout: 90_000, message: 'a round in play with both sides alive' }).toEqual(['seal', 'terrorist']);
  await menuOn(rig, actor, data.radios, data.walkFrom, selected);
  await startLiteStrike(lite.page, CHOPPER);
  const third = await press(rig, actor, selected);
  for (const c of [other, actor, joiner]) await expect.poll(() => aircraftMoves(c.page), { timeout: 20_000, message: 'the new round\'s strike flies on this page' }).toBe(true);
  await frameAircraft(other.page, await aircraftDraws(other.page));
  await other.page.screenshot({ path: info.outputPath('strike-3-reconnected.png') });
  await runOut(rig, third, [a, b, joiner], lite);
  expect((await liteStrike(lite.page)).places).toBeGreaterThan(10);
  record.aftermath = await rig.state();
  for (const client of [a, b, joiner, lite]) expect(client.errors).toEqual([]);
});
