import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { TEST_ROOM } from './urls';

/** DBFX-1: real room pickup/placement/fuse and two rendered pages. Harness positioning and beginPlacement are test instruments. */
const opened = new OpenedContexts();
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP7.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('DEMOLITION_BLAST_PORT', process.env['DEMOLITION_BLAST_PORT'], 8896);

interface RoomState { tick: number | null; phase: string | null; players: { id: number; team: string; alive: boolean }[]; hostages: { id: number; alive: boolean }[] }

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
const roomState = (): Promise<RoomState> => call<RoomState>({ op: 'room' });

test.beforeAll(async () => {
  if (!HAVE) return;
  harness = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/escortHarness.ts'], {
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT), MAP: 'MP7' }, stdio: 'pipe', detached: process.platform !== 'win32',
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

// issue #91's guard (e2eContextsClosed.test): every context this file opens is closed after each test.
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


async function joinPage(browser: Browser, name: string): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 600 } }));
  await context.addInitScript(n => { localStorage.setItem('s2u.mp.name', n); localStorage.setItem('s2u.viewer.panelOpen', '0'); }, name);
  const page = await context.newPage();
  await page.goto(`${TEST_ROOM}?mode=play&map=MP7&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.effects().loaded)).toBe(true);
  return page;
}

test('Night Stalker: the planted bomb plays the authored explosion on both pages', async ({ browser }) => {
  test.skip(!HAVE, 'needs the extracted MP7 and ZWEAPON archives');
  test.setTimeout(300_000);
  const a = await joinPage(browser, 'Alpha'), b = await joinPage(browser, 'Bravo');
  const seal = (await a.evaluate(() => window.__viewer.net!()!.team)) === 'seal' ? a : b;
  const id = await seal.evaluate(() => window.__viewer.net!()!.id);
  await expect.poll(async () => (await roomState()).phase, { timeout: 120_000 }).toBe('play');
  type Bomb = { wire: { state: number; carrier: number | null; pos: [number, number, number] }; site: [number, number, number] };
  const bomb = () => call<Bomb>({ op: 'bomb' });
  await expect.poll(async () => (await bomb()).wire?.state).toBe(1);
  const initial = await bomb();
  await call({ op: 'put', id, at: [initial.wire.pos[0] + 5, initial.wire.pos[1], initial.wire.pos[2]] });
  await expect.poll(async () => (await bomb()).wire.carrier).toBe(id);
  await call({ op: 'put', id, at: [initial.site[0] + 10, initial.site[1], initial.site[2]] });
  await seal.waitForTimeout(500);
  expect((await call<{ok: boolean}>({ op: 'place', id })).ok).toBe(true);
  await expect.poll(async () => (await bomb()).wire.state).toBe(3);
  const planted = (await bomb()).wire.pos;
  await call({ op: 'put', id, at: [planted[0] + 350, planted[1], planted[2]] });
  for (const p of [a, b]) {
    await p.evaluate(at => {
      window.__viewer.setMode('fly');
      window.__viewer.setCamera({ x: at[0], y: at[1] + 12, z: at[2] + 35, yaw: 0, pitch: -19 });
    }, planted);
    const figures = p.getByRole('button', { name: 'Hide figures', exact: true });
    if (await figures.isVisible()) await figures.click();
  }
  await a.screenshot({ path: test.info().outputPath('night-stalker-before.png') });
  // Record the first visible burst with a test-only pause, never changing the room's 30-second fuse.
  for (const p of [a, b]) await p.evaluate(() => {
    let began: number | null = null;
    const sample = () => {
      const fx = window.__viewer.effects();
      if ((fx.played.satchel ?? 0) > 0) began ??= performance.now();
      if (began !== null && performance.now() - began >= 250 && fx.particles > 0) window.__viewer.pauseEffects(true);
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await expect.poll(async () => (await bomb()).wire.state, { timeout: 45000, intervals: [250] }).toBe(5);
  for (const [i, p] of [a, b].entries()) {
    // Two plays: the bomb's round plus the base's round. `destroy_terrorist_base` opens with its own FIRE_WEAPON MPBOMB at
    // the base's `healthy` node (research 386 §3.2; the room's `sceneRound`, the page's `GrenadeThrower.fireScene`), and
    // both are the same command (FUN_0025ccb0) firing the same pool round through the same detonation, FUN_003c8330,
    // which starts the record's explosion animation (`satchel`, .MK138_SAT_CHRG) at D:L319245-319246 with nothing on
    // that path telling the base's round from the bomb's (research 332 §7). A reading, pending review: no capture yet.
    await expect.poll(() => p.evaluate(() => window.__viewer.effects().played.satchel ?? 0), { timeout: 10000 }).toBe(2);
    await p.waitForTimeout(400); // allow the camera's recorded burst to reach its test-only pause
    const fx = await p.evaluate(() => window.__viewer.effects());
    expect(fx.particles).toBeGreaterThan(0);
    expect(fx.sounds).toContain('.MK138_SAT_CHRG');
    await p.screenshot({ path: test.info().outputPath(`night-stalker-bomb-${i}.png`) });
  }
});
