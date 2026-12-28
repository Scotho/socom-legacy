import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { holdReleased } from './loadHold';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { TEST_ROOM } from './urls';

/**
 * LATER 130 (research 174 §2a): a breach round (MP61, Sujo) rendered in two pages -- a SEAL's and a Terrorist's -- on the
 * real match server (`./escortHarness.ts` with `MAP=MP61`), each page's message window read as it posts (the HUD model's
 * `banner`): the SEALs eliminated (each living SEAL killed by the world, no killer: the room's own elimination decides the
 * round) post `start`'s "ALL SEALS ELIMINATED", then `breach_success`'s "THE SEALS FAILED TO BREACH AND DESTROY THE ENEMY
 * BASE." and "TERRORISTS WIN!" -- never elimination's two lines alone. The Terrorists' defuse is held by
 * `roundCues.parity.test.ts` on the disc's scripts. The streams are not heard (a headless run): their names are the unit
 * tests'. A test instrument (product track).
 *
 * Ports: the harness on `BREACH_LINES_PORT` (5305 by default here; never the developer's, `./ports`); the run's Vite and
 * Local ports are `playwright.config.ts`'s (`E2E_PORT`, `E2E_LOCAL_PORT`).
 */

const opened = new OpenedContexts();
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP61.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('BREACH_LINES_PORT', process.env['BREACH_LINES_PORT'], 5305);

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
/** LATER 2485: whether the room's clock watches for an elimination now (`./breachWatch` through the harness's `watch` op). */
const watching = async (): Promise<boolean> => (await call<{ watching: boolean }>({ op: 'watch' })).watching;

test.beforeAll(async () => {
  if (!HAVE) return;
  harness = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/escortHarness.ts'], {
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT), MAP: 'MP61' }, stdio: 'pipe', detached: process.platform !== 'win32',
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

/** A page on MP61 with the owner's flags, its message window's lines collected as they post (`__escortLines`). */
async function joinPage(browser: Browser, name: string): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 600 } }));
  await context.addInitScript((n) => { localStorage.setItem('s2u.mp.name', n); }, name);
  const page = await context.newPage();
  await page.goto(`${TEST_ROOM}?mode=play&map=MP61&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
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

/**
 * Waits for a round in play, then the breach's elimination watch (`start`'s WAITs: 5, 10; research 174 §2). LATER 2485
 * (issue #1088): on the room's own state -- its clock watching (`./breachWatch` `eliminationWatch`, the 15 s counted on
 * the room's ticks from the round's start) -- where it slept a fixed 20 s of wall clock, a 5 s margin that a loaded box,
 * whose room ticks behind the wall, could miss. The poll's limit is a ceiling, not a wait: it returns once the room watches.
 */
async function inPlay(): Promise<void> {
  await expect.poll(async () => (await roomState()).phase, { timeout: 180_000, intervals: [500] }).toBe('play');
  await expect.poll(watching, { timeout: 120_000, intervals: [250] }).toBe(true);
}

test.describe('LATER 130: a breach round, rendered', () => {
  test.skip(!HAVE, `needs SOCOM_DISC's RUN/MP61.ZDB (${DISC})`);
  test.setTimeout(600_000);

  test('the SEALs eliminated post "ALL SEALS ELIMINATED", then breach_success\'s two lines, on both pages', async ({ browser }) => {
    const a = await joinPage(browser, 'Alpha'), b = await joinPage(browser, 'Bravo');
    // Both pages past their loading hold before the round is acted on (as `breachBomb.spec.ts`'s `joinPair`, carried from
    // #1082's 806f24c962: a page still behind its loading screen can miss what the harness arranges).
    await Promise.all([holdReleased(a), holdReleased(b)]);
    const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
    const seal = teamA === 'seal' ? a : b, terr = teamA === 'seal' ? b : a;
    expect(await terr.evaluate(() => window.__viewer.net!()!.team)).toBe('terrorist');

    await inPlay();
    const s0 = (await posted(seal)).length, t0 = (await posted(terr)).length;
    expect((await call<{ killed: number }>({ op: 'eliminate', team: 'seal' })).killed).toBeGreaterThan(0);
    const WIN = ['ALL SEALS ELIMINATED', 'THE SEALS FAILED TO BREACH AND DESTROY THE ENEMY BASE.', 'TERRORISTS WIN!'];
    for (const p of [seal, terr]) {
      await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, WIN), { timeout: 20_000 }).toEqual(WIN);
    }
    await seal.screenshot({ path: test.info().outputPath('sujo-terrorist-win-seal.png') });
    await terr.screenshot({ path: test.info().outputPath('sujo-terrorist-win-terrorist.png') });
  });
});
