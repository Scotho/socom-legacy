import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { TEST_ROOM } from './urls';

/**
 * LATER 125 (research 175 §4a): a Fox Hunt round (MP53) rendered in two pages -- a SEAL's and a Terrorist's -- on the
 * real match server (`./escortHarness.ts`), each page's message window read as it posts (the HUD model's `banner`):
 * - the Terrorists eliminated: "ALL TERRORISTS ELIMINATED", then `escort_success`'s "THE TERRORISTS FAILED TO ELIMINATE
 *   THE VIPS." and "SEALS VICTORIOUS!" -- never elimination's two lines alone;
 * - the next round, the three VIPs killed by the Terrorist: each kill's "THE TERRORISTS HAVE KILLED A VIP", then
 *   `start`'s "THE VIPS HAVE BEEN ELIMINATED." and "TERRORISTS WIN!".
 * An extraction is not driven here (the staging and the 30 s countdown): its lines are held by `roundCues.parity.test.ts`
 * on the disc's scripts and `netPageRound.test.ts` on the page. The streams are not heard (a headless run): their names
 * are the unit tests'. A test instrument (product track).
 *
 * Ports: the harness on `ESCORT_LINES_PORT` (5304 by default here; never the developer's, `./ports`); the run's Vite and
 * Local ports are `playwright.config.ts`'s (`E2E_PORT`, `E2E_LOCAL_PORT`).
 */

const opened = new OpenedContexts();
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP53.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('ESCORT_LINES_PORT', process.env['ESCORT_LINES_PORT'], 5304);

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
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT), MAP: 'MP53' }, stdio: 'pipe', detached: process.platform !== 'win32',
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

/** A page on MP53 with the owner's flags, its message window's lines collected as they post (`__escortLines`). */
async function joinPage(browser: Browser, name: string): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 600 } }));
  await context.addInitScript((n) => { localStorage.setItem('s2u.mp.name', n); }, name);
  const page = await context.newPage();
  await page.goto(`${TEST_ROOM}?mode=play&map=MP53&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.team ?? null), { timeout: 30_000 }).not.toBeNull();
  await page.evaluate(() => {
    const w = window as unknown as { __escortLines: string[] };
    w.__escortLines = [];
    const seen = new WeakSet<object>();
    setInterval(() => {
      for (const m of window.__viewer.hud().model.banner) {
        if (seen.has(m.lines)) continue;
        seen.add(m.lines);
        // TAUNT-WRAP (research 87 §14.1): a script line wider than the window arrives as its pieces, each a line of
        // one message; joined back here, so the lines match whatever the break points.
        w.__escortLines.push(m.lines.map((l) => l.text.trimStart()).join(' '));
      }
    }, 50);
  });
  return page;
}
const posted = (p: Page): Promise<string[]> => p.evaluate(() => (window as unknown as { __escortLines: string[] }).__escortLines.slice());
/** The lines after index `from`, in order, filtered to those `want` names (so a round banner between them does not matter). */
const inOrder = (all: string[], from: number, want: readonly string[]): string[] => all.slice(from).filter((t) => want.includes(t));

/** Waits for a round in play, then the escort's elimination watch (`start`'s WAITs: 5, the SEALs' 2, 10). */
async function inPlay(): Promise<void> {
  await expect.poll(async () => (await roomState()).phase, { timeout: 180_000, intervals: [500] }).toBe('play');
  await new Promise((ok) => setTimeout(ok, 20_000));
}

test.describe('LATER 125: a Fox Hunt round, rendered', () => {
  test.skip(!HAVE, `needs SOCOM_DISC's RUN/MP53.ZDB (${DISC})`);
  test.setTimeout(600_000);

  test('the Terrorists eliminated post the escort\'s SEAL win; three VIP kills post the VIPs\' lines', async ({ browser }) => {
    const a = await joinPage(browser, 'Alpha'), b = await joinPage(browser, 'Bravo');
    const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
    const seal = teamA === 'seal' ? a : b, terr = teamA === 'seal' ? b : a;
    expect(await terr.evaluate(() => window.__viewer.net!()!.team)).toBe('terrorist');

    await inPlay();
    const s0 = (await posted(seal)).length, t0 = (await posted(terr)).length;
    expect((await call<{ killed: number }>({ op: 'eliminate', team: 'terrorist' })).killed).toBeGreaterThan(0);
    const WIN = ['ALL TERRORISTS ELIMINATED', 'THE TERRORISTS FAILED TO ELIMINATE THE VIPS.', 'SEALS VICTORIOUS!'];
    for (const p of [seal, terr]) {
      await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, WIN), { timeout: 20_000 }).toEqual(WIN);
    }
    await seal.screenshot({ path: test.info().outputPath('fox-hunt-seal-win-seal.png') });
    await terr.screenshot({ path: test.info().outputPath('fox-hunt-seal-win-terrorist.png') });

    await inPlay();
    const s1 = (await posted(seal)).length, t1 = (await posted(terr)).length;
    const terrId = await terr.evaluate(() => window.__viewer.net!()!.id);
    const vips = (await roomState()).hostages.filter((h) => h.alive).length;
    expect(vips).toBe(3);
    expect((await call<{ killed: number }>({ op: 'killVips', by: terrId })).killed).toBe(3);
    const KILL = 'THE TERRORISTS HAVE KILLED A VIP';
    const LOSS = ['THE VIPS HAVE BEEN ELIMINATED.', 'TERRORISTS WIN!'];
    for (const p of [seal, terr]) {
      await expect.poll(async () => inOrder(await posted(p), p === seal ? s1 : t1, [KILL, ...LOSS]), { timeout: 30_000 }).toEqual([KILL, KILL, KILL, ...LOSS]);
    }
    await seal.screenshot({ path: test.info().outputPath('fox-hunt-vips-seal.png') });
    await terr.screenshot({ path: test.info().outputPath('fox-hunt-vips-terrorist.png') });
  });
});
