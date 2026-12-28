import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { TEST_ROOM } from './urls';

/**
 * RUINS-BASE (Scotho, live v0.4.14: on The Ruins the Terrorist site "did not change state ... the antenna seemed to not
 * change state"): `demolitionBlast.spec.ts`'s rig on MP12 -- a real room (`./escortHarness`, MAP=MP12), two rendered
 * pages, the SEAL's bomb at `terrorist_tent`. The harness's positioning and `beginPlacement` are test instruments; the
 * room's own fuse and blast decide. Each page holds a fixed fly camera -- one on the base and the antenna, one on the
 * antenna close -- shot before the blast and after it, with the page's world's flags (`worldActive`) for the base's
 * `healthy` / `whats_left` / `parts` and the antenna's `ant_good` / `ant_parts` / `spinner_vis`. A repro instrument
 * (product track); it asserts only what the room's test and the page's dev-disc test (`../test/ruinsBaseWire.test.ts`)
 * already pin. V13-3c: a third shot at 6 s, past the parts' 5 s lifetime (flown on the page since LATER 1952 batch 5; faded
 * before): the page's drawing only, the flags read the same.
 */
const opened = new OpenedContexts();
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP12.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('RUINS_BASE_PORT', process.env['RUINS_BASE_PORT'], 8897);
const OUT = process.env['RUINS_BASE_OUT'] ?? '';

const BASE = 'worldmodel/terrorist_base/mpbase_terr=mpbase_terr';
const ANT = 'worldmodel/s_tower/ant_base1/seal_comm_base=seal_comm_base';
const NODES = {
  healthy: `${BASE}/healthy`, whats_left: `${BASE}/whats_left`, parts: `${BASE}/parts`,
  ant_base1: 'worldmodel/s_tower/ant_base1', ant_good: `${ANT}/ant_good`, ant_parts: `${ANT}/ant_parts`,
  spinner_vis: 'worldmodel/spinner_ant/seal_comm_antennae=seal_comm_antennae/spinner_vis',
};
/** The two fixed cameras (degrees; yaw 0 looks down -z): the base and the antenna from the east, the antenna close. */
const CAMERAS = [
  { x: 650, y: 160, z: 2090, yaw: 51, pitch: -19 },
  { x: 620, y: 150, z: 2045, yaw: 37, pitch: -12 },
];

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
const roomState = (): Promise<{ phase: string | null }> => call<{ phase: string | null }>({ op: 'room' });

test.beforeAll(async () => {
  if (!HAVE) return;
  harness = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/escortHarness.ts'], {
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT), MAP: 'MP12' }, stdio: 'pipe', detached: process.platform !== 'win32',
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
  await page.goto(`${TEST_ROOM}?mode=play&map=MP12&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.effects().loaded)).toBe(true);
  return page;
}

const flags = (p: Page) => p.evaluate((nodes) => Object.fromEntries(Object.entries(nodes).map(([k, path]) => [k, window.__viewer.worldActive(path)])), NODES);
const shot = async (p: Page, name: string): Promise<void> => {
  const path = test.info().outputPath(name);
  await p.screenshot({ path });
  if (OUT) await p.screenshot({ path: join(OUT, name) });
};

test("The Ruins: the SEAL's bomb at terrorist_tent -- the base and the antenna before and after, two fixed cameras", async ({ browser }) => {
  test.skip(!HAVE, 'needs MP12 and ZWEAPON under SOCOM_DISC');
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
  await call({ op: 'put', id, at: [initial.site[0] - 10, initial.site[1], initial.site[2]] });
  await seal.waitForTimeout(500);
  expect((await call<{ ok: boolean }>({ op: 'place', id })).ok).toBe(true);
  await expect.poll(async () => (await bomb()).wire.state).toBe(3);
  const planted = (await bomb()).wire.pos;
  await call({ op: 'put', id, at: [planted[0] + 400, planted[1], planted[2]] });
  const pages = [a, b];
  for (const [i, p] of pages.entries()) {
    await p.evaluate((cam) => { window.__viewer.setMode('fly'); window.__viewer.setCamera(cam); }, CAMERAS[i]!);
    const figures = p.getByRole('button', { name: 'Hide figures', exact: true });
    if (await figures.isVisible()) await figures.click();
  }
  await a.waitForTimeout(1500);
  const before = await Promise.all(pages.map(flags));
  for (const [i, p] of pages.entries()) await shot(p, `ruins-cam${i}-before.png`);
  await expect.poll(async () => (await bomb()).wire.state, { timeout: 45_000, intervals: [250] }).toBe(5);
  await a.waitForTimeout(1000);
  for (const [i, p] of pages.entries()) await shot(p, `ruins-cam${i}-after-1s.png`);
  await a.waitForTimeout(3000);
  const after = await Promise.all(pages.map(flags));
  for (const [i, p] of pages.entries()) await shot(p, `ruins-cam${i}-after-4s.png`);
  // V13-3c: past `ant_part_fly1`'s 5 s lifetime -- the parts and the spinner at rest (flown: `SCENE_NODE_MOTION_PLACEHOLDER`).
  await a.waitForTimeout(2000);
  for (const [i, p] of pages.entries()) await shot(p, `ruins-cam${i}-after-6s.png`);
  const sounds = await Promise.all(pages.map((p) => p.evaluate(() => window.__viewer.effects().sounds)));
  const readout = { planted, site: initial.site, nodes: NODES, before, after, sounds };
  writeFileSync(test.info().outputPath('readout.json'), JSON.stringify(readout, null, 2));
  if (OUT) writeFileSync(join(OUT, 'readout.json'), JSON.stringify(readout, null, 2));
  for (const f of after) {
    expect([f['healthy'], f['whats_left'], f['parts']]).toEqual([false, true, true]);
    expect(f['ant_good']).toBe(false);
  }
});
