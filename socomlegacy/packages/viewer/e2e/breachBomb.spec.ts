import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { holdReleased } from './loadHold';
import { workerPort } from './ports';
import { TEST_ROOM } from './urls';

/**
 * LATER 149 (research 174 §2, §2b): BREACH's bomb in a real room, rendered in two pages (MP61, Sujo, on the escort
 * harness's server, `MAP=MP61`): the Terrorist over the bomb is refused it (`BREACH_PICKUP_READING`), the SEAL takes it --
 * the pickup's line on both pages -- and plants it at `terrorist_tent` -- `switch_timer`'s lines -- and its detonation on
 * the 30 s fuse posts `bomb_timer`'s "PRIMARY TARGET DESTROYED, BREACH SUCCESSFUL."; LATER 148: the round clock restarts at
 * the fuse at the plant and reads 0:00 at the detonation, on both pages; LATER 152: a Terrorist's defuse holds it on both
 * pages. The seats are placed and the placement
 * begun by the harness (a page's own commands, never holding the action, would cancel a staged hold); the room's own rules
 * decide the pickup, the plant and the fuse. A test instrument (product track).
 *
 * (LATER 130's spec, `./breachLines.spec.ts`, is this file's model:) a breach round (MP61, Sujo) rendered in two pages -- a SEAL's and a Terrorist's -- on the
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
const PORT = workerPort('BREACH_BOMB_PORT', process.env['BREACH_BOMB_PORT'], 5304);

interface RoomState { tick: number | null; phase: string | null; serial: number | null; players: { id: number; team: string; alive: boolean }[]; hostages: { id: number; alive: boolean }[] }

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

/** MRP-32 browser instrument. Both seats can have a team and a live round while still behind
 * the loading screen. The harness can move them and begin an objective before either player
 * could act. Wait for the ordinary input gate on each page before arranging any interaction. */
async function joinPair(browser: Browser, first: string, second: string): Promise<[Page, Page]> {
  const a = await joinPage(browser, first), b = await joinPage(browser, second);
  await Promise.all([holdReleased(a), holdReleased(b)]);
  return [a, b];
}

const posted = (p: Page): Promise<string[]> => p.evaluate(() => (window as unknown as { __escortLines: string[] }).__escortLines.slice());

/** The lines after index `from`, in order, filtered to those `want` names (so a round banner between them does not matter). */
const inOrder = (all: string[], from: number, want: readonly string[]): string[] => all.slice(from).filter((t) => want.includes(t));

/** Waits for a round in play, then the breach's elimination watch (`start`'s WAITs: 5, 10; research 174 §2). */
async function inPlay(): Promise<void> {
  await expect.poll(async () => (await roomState()).phase, { timeout: 180_000, intervals: [500] }).toBe('play');
  await new Promise((ok) => setTimeout(ok, 20_000));
}

test.describe('LATER 149: BREACH\'s bomb, rendered', () => {
  test.skip(!HAVE, `needs SOCOM_DISC's RUN/MP61.ZDB (${DISC})`);
  test.setTimeout(600_000);

  test('the Terrorist is refused the bomb, the SEAL takes and plants it at terrorist_tent, the detonation posts its line', async ({ browser }) => {
    const [a, b] = await joinPair(browser, 'Alpha', 'Bravo');
    const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
    const seal = teamA === 'seal' ? a : b, terr = teamA === 'seal' ? b : a;
    const sealId = await seal.evaluate(() => window.__viewer.net!()!.id), terrId = await terr.evaluate(() => window.__viewer.net!()!.id);
    expect(await terr.evaluate(() => window.__viewer.net!()!.team)).toBe('terrorist');
    await expect.poll(async () => (await roomState()).phase, { timeout: 180_000, intervals: [500] }).toBe('play');
    type Bomb = { wire: { state: number; carrier: number | null; pos: [number, number, number] } | null; site: [number, number, number] | null };
    const bomb = (): Promise<Bomb> => call<Bomb>({ op: 'bomb' });
    const start = await bomb();
    expect(start.wire, 'a BREACH room builds the bomb').not.toBeNull();
    expect(start.wire!.state).toBe(1);
    const at = start.wire!.pos;
    // The Terrorist on the bomb for 3 s: refused (`FUN_0059def0`), the bomb lying.
    expect((await call<{ ok: boolean }>({ op: 'put', id: terrId, at: [at[0] + 5, at[1], at[2]] })).ok).toBe(true);
    await new Promise((ok) => setTimeout(ok, 3000));
    expect((await bomb()).wire).toMatchObject({ state: 1, carrier: null });
    await call({ op: 'put', id: terrId, at: [at[0] + 400, at[1], at[2]] });
    // The SEAL on it: taken; the pickup's line on both pages.
    const s0 = (await posted(seal)).length, t0 = (await posted(terr)).length;
    await call({ op: 'put', id: sealId, at: [at[0] + 5, at[1], at[2]] });
    await expect.poll(async () => (await bomb()).wire?.carrier ?? null, { timeout: 10_000 }).toBe(sealId);
    const PICKUP = ['THE BOMB HAS BEEN PICKED UP'];
    for (const p of [seal, terr]) await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, PICKUP), { timeout: 10_000 }).toEqual(PICKUP);
    // At terrorist_tent: the placement, then the plant -- switch_timer's lines on both pages.
    const site = start.site!;
    await call({ op: 'put', id: sealId, at: [site[0] + 10, site[1], site[2]] });
    await new Promise((ok) => setTimeout(ok, 500));
    expect((await call<{ ok: boolean }>({ op: 'place', id: sealId })).ok).toBe(true);
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 10_000 }).toBe(3);
    const PLANT = ['THE SEALS HAVE PLANTED THE BOMB', 'THE BOMB WILL DETONATE IN 30 SECONDS UNLESS DEFUSED'];
    for (const p of [seal, terr]) await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, PLANT), { timeout: 10_000 }).toEqual(PLANT);
    // LATER 148 (`PLANTED_CLOCK_FUSE_READING`): the round clock itself (the HUD model's `timer`, under the bomb's defuse
    // timer) restarts at the fuse on both pages -- 0:30 or 0:29 at once, a few seconds lower 3 s on.
    // Read in one evaluate beside the bomb page's own fuse figure (`defuseTimer`, counted from `detonateTick`): the round
    // clock matches it within half a second at any moment of the fuse (the old room's read ~300 s here: a 360 s round,
    // the /testroom match's own `DEFAULT_OPTIONS.roundSeconds` in `room.ts`, not CREATE GAME's default, 4 minutes since OT.R230).
    const clock = (p: Page): Promise<number> => p.evaluate(() => window.__viewer.hud().model.timer);
    const both = (p: Page): Promise<{ timer: number; fuse: number | null }> =>
      p.evaluate(() => { const m = window.__viewer.hud().model; return { timer: m.timer, fuse: m.defuseTimer ?? null }; });
    for (const p of [seal, terr]) {
      await expect.poll(async () => { const b = await both(p); return b.fuse === null ? null : Math.abs(b.timer - b.fuse); }, { timeout: 5_000 }).toBeLessThan(0.5);
      expect((await both(p)).timer).toBeLessThanOrEqual(30.5);
    }
    await new Promise((ok) => setTimeout(ok, 3000));
    for (const p of [seal, terr]) {
      const b = await both(p);
      expect(b.fuse, 'still planted').not.toBeNull();
      expect(Math.abs(b.timer - b.fuse!), 'the round clock counts the fuse down').toBeLessThan(0.5);
    }
    await seal.screenshot({ path: test.info().outputPath('sujo-planted-seal.png') });
    // The 30 s fuse: the detonation's line on both pages, the SEALs' round.
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 45_000, intervals: [1000] }).toBe(5);
    const BOOM = ['PRIMARY TARGET DESTROYED, BREACH SUCCESSFUL.'];
    for (const p of [seal, terr]) await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, BOOM), { timeout: 15_000 }).toEqual(BOOM);
    // LATER 148: the fuse was the round clock -- it reads 0:00 at the detonation (before, the round's own count ran on).
    for (const p of [seal, terr]) await expect.poll(() => clock(p), { timeout: 5_000 }).toBeLessThanOrEqual(1);
    await seal.screenshot({ path: test.info().outputPath('sujo-detonated-seal.png') });
    await terr.screenshot({ path: test.info().outputPath('sujo-detonated-terrorist.png') });
  });
  test('LATER 152: the Terrorist\'s defuse holds both pages\' round clocks at the fuse\'s remainder', async ({ browser }) => {
    const [a, b] = await joinPair(browser, 'Charlie', 'Delta');
    const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
    const seal = teamA === 'seal' ? a : b, terr = teamA === 'seal' ? b : a;
    const sealId = await seal.evaluate(() => window.__viewer.net!()!.id), terrId = await terr.evaluate(() => window.__viewer.net!()!.id);
    await expect.poll(async () => (await roomState()).phase, { timeout: 240_000, intervals: [500] }).toBe('play');
    type Bomb = { wire: { state: number; carrier: number | null; pos: [number, number, number] } | null; site: [number, number, number] | null };
    const bomb = (): Promise<Bomb> => call<Bomb>({ op: 'bomb' });
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 30_000 }).toBe(1);
    const start = await bomb();
    const at = start.wire!.pos, site = start.site!;
    await call({ op: 'put', id: sealId, at: [at[0] + 5, at[1], at[2]] });
    await expect.poll(async () => (await bomb()).wire?.carrier ?? null, { timeout: 10_000 }).toBe(sealId);
    await call({ op: 'put', id: sealId, at: [site[0] + 10, site[1], site[2]] });
    await new Promise((ok) => setTimeout(ok, 500));
    expect((await call<{ ok: boolean }>({ op: 'place', id: sealId })).ok).toBe(true);
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 10_000 }).toBe(3);
    const planted = (await roomState()).serial;                                // the planted round (`Room.roundSerial`)
    expect(planted, 'the harness reads the room\'s round serial').not.toBeNull();
    await new Promise((ok) => setTimeout(ok, 4000));                           // the fuse runs a little
    await call({ op: 'put', id: terrId, at: [site[0] + 5, site[1], site[2]] });
    expect((await call<{ ok: boolean }>({ op: 'defuse', id: terrId })).ok).toBe(true);
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 10_000 }).toBe(4);
    // Held: the round clock (the HUD model's `timer`; the bomb's fuse figure gone with the plant) stands still.
    const read = (p: Page): Promise<{ timer: number; fuse: number | null }> =>
      p.evaluate(() => { const m = window.__viewer.hud().model; return { timer: m.timer, fuse: m.defuseTimer ?? null }; });
    // Each page polled to the defuse (its fuse figure gone), as crossroads does: under two rendered pages one page can
    // run seconds behind the room, so a fixed wait is not enough; then the held score's half a second.
    for (const p of [seal, terr]) await expect.poll(async () => (await read(p)).fuse, { timeout: 15_000, intervals: [250] }).toBeNull();
    await new Promise((ok) => setTimeout(ok, 500));
    // The hold read inside each page (HF1's gate: one round trip of two page reads and the room's took 7.7-13 s on a
    // loaded box, so a spec-side sampling loop made one read): both pages at once, each reading its round clock now and
    // again after HOLD_WINDOW_MS of its own time, counting its frames between (a page whose frames stalled would show a
    // held clock for nothing). The room is read just before and just after: the defuse decides the round and the room may
    // begin the next one, so a window counts only with the planted round's serial on both sides (the phase may move to the
    // round's result within it); a window that straddles the round's end is inconclusive and tried once more.
    const HOLD_WINDOW_MS = 1500;
    const holdWindow = (p: Page): Promise<[number, number, number, number]> => p.evaluate((ms) => new Promise<[number, number, number, number]>((done) => {
      const at = performance.now(), t0 = window.__viewer.hud().model.timer;
      let frames = 0, on = true;
      const tick = (): void => { if (!on) return; frames++; requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      setTimeout(() => { on = false; done([t0, window.__viewer.hud().model.timer, performance.now() - at, frames]); }, ms);
    }), HOLD_WINDOW_MS);
    type Attempt = { before: number | null; after: number | null; phases: (string | null)[]; pages: [number, number, number, number][] };
    const attempts: Attempt[] = [];
    let held: Attempt | null = null;
    for (let n = 0; n < 2 && !held; n++) {
      const before = await roomState();
      if (before.serial !== planted) { attempts.push({ before: before.serial, after: null, phases: [before.phase], pages: [] }); break; }   // the round is over: no window can be inside it
      const pages = await Promise.all([holdWindow(seal), holdWindow(terr)]);
      const after = await roomState();
      const a: Attempt = { before: before.serial, after: after.serial, phases: [before.phase, after.phase], pages };
      attempts.push(a);
      if (after.serial === planted) held = a;
    }
    const told = attempts.map((a, n) => `try ${n + 1}: serial ${a.before} -> ${a.after} (${a.phases.join(' -> ')}); ` +
      a.pages.map(([t0, t1, ms, frames], i) => `${i ? 'terrorist' : 'seal'} ${t0.toFixed(3)} -> ${t1.toFixed(3)} over ${ms.toFixed(0)} ms, ${frames} frames`).join('; ')).join(' | ');
    test.info().annotations.push({ type: 'held window', description: `planted serial ${planted}; ${told}` });
    expect(held, `a ${HOLD_WINDOW_MS} ms window inside the defused round (serial ${planted}): ${told}`).not.toBeNull();
    for (const [i, [t0, t1, ms, frames]] of held!.pages.entries()) {
      const who = i ? 'the Terrorist\'s page' : 'the SEAL\'s page';
      expect(ms, `${who}: the window long enough to show a count`).toBeGreaterThanOrEqual(1000);
      expect(frames, `${who}: frames drawn in the window`).toBeGreaterThanOrEqual(2);
      expect(t0, `${who}: the fuse's remainder`).toBeGreaterThan(15);
      expect(t0, `${who}: the fuse's remainder`).toBeLessThan(27);
      expect(Math.abs(t1 - t0), `${who}: held, not counting (${ms.toFixed(0)} ms)`).toBeLessThan(0.05);
    }
    await terr.screenshot({ path: test.info().outputPath('sujo-defused-terrorist.png') });
  });
  test('LATER 150: in the time-out\'s hold (MP61) a plant and a defuse post their lines on both pages, the time-out\'s once', async ({ browser }) => {
    const [a, b] = await joinPair(browser, 'Echo', 'Foxtrot');
    const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
    const seal = teamA === 'seal' ? a : b, terr = teamA === 'seal' ? b : a;
    const sealId = await seal.evaluate(() => window.__viewer.net!()!.id), terrId = await terr.evaluate(() => window.__viewer.net!()!.id);
    await expect.poll(async () => (await roomState()).phase, { timeout: 240_000, intervals: [500] }).toBe('play');
    type Bomb = { wire: { state: number; carrier: number | null; pos: [number, number, number] } | null; site: [number, number, number] | null };
    const bomb = (): Promise<Bomb> => call<Bomb>({ op: 'bomb' });
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 30_000 }).toBe(1);
    const start = await bomb();
    const at = start.wire!.pos, site = start.site!;
    await call({ op: 'put', id: sealId, at: [at[0] + 5, at[1], at[2]] });
    await expect.poll(async () => (await bomb()).wire?.carrier ?? null, { timeout: 10_000 }).toBe(sealId);
    await call({ op: 'put', id: sealId, at: [site[0] + 10, site[1], site[2]] });
    await new Promise((ok) => setTimeout(ok, 6000));                           // past the breach's clock watch (5 s)
    const s0 = (await posted(seal)).length, t0 = (await posted(terr)).length;
    // The time-out (staged: the harness ends the clock; the room's own step decides): breach_success's lines.
    expect((await call<{ ok: boolean }>({ op: 'expire' })).ok).toBe(true);
    await expect.poll(async () => (await roomState()).phase, { timeout: 10_000 }).toBe('decided');
    const WIN = ['THE SEALS FAILED TO BREACH AND DESTROY THE ENEMY BASE.', 'TERRORISTS WIN!'];
    for (const p of [seal, terr]) await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, WIN), { timeout: 15_000 }).toEqual(WIN);
    // In the hold: the plant (MP61's time-out leaves switch_timer running, TIMEOUT_PLANT_LIVE_READING) ...
    expect((await call<{ ok: boolean }>({ op: 'place', id: sealId })).ok).toBe(true);
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 10_000 }).toBe(3);
    const PLANT = ['THE SEALS HAVE PLANTED THE BOMB', 'THE BOMB WILL DETONATE IN 30 SECONDS UNLESS DEFUSED'];
    for (const p of [seal, terr]) await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, PLANT), { timeout: 15_000 }).toEqual(PLANT);
    // ... and the defuse: its own line, breach_success's not again.
    expect((await call<{ ok: boolean }>({ op: 'defuse', id: terrId })).ok).toBe(true);
    await expect.poll(async () => (await bomb()).wire?.state ?? null, { timeout: 10_000 }).toBe(4);
    const ALL = [...WIN, ...PLANT, 'BOMB DEFUSED'];
    for (const p of [seal, terr]) await expect.poll(async () => inOrder(await posted(p), p === seal ? s0 : t0, ALL), { timeout: 15_000 }).toEqual(ALL);
    await new Promise((ok) => setTimeout(ok, 4000));                           // the defuse's WAIT 3 and the music: no second win line
    for (const p of [seal, terr]) expect(inOrder(await posted(p), p === seal ? s0 : t0, ALL), 'the time-out\'s lines once').toEqual(ALL);
    await terr.screenshot({ path: test.info().outputPath('sujo-timeout-defused-terrorist.png') });
  });
});
