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
 * LATER 2020 (MISSION OT.R192, the owner's divergence; product track, a browser adaptation, OT.R28 / OT.R169): in a served
 * match the round's chat line opens ONLY on its page binds -- "Open text chat" (Enter by default) empty, "Open team chat"
 * (Slash by default) with the team prefix in -- and an ordinary key opens nothing (`../src/roundTextLine`
 * `ROUND_CHAT_BOUND_OPENERS_ADAPTATION`). A test-room page on the real match server (`./escortHarness.ts` with
 * `MAP=MP2`), its line read off the drawn HUD's model (`__viewer.hud().model.textLine`) and the chat events it sends on the
 * game socket collected off the wire (Playwright's `framesent`): it types with the line closed (nothing), opens it with
 * Enter (its box drawn while still empty, CHAT-OPEN-VISIBLE) and sends a line (`{ type: 'chat', text }`), then opens it with Slash (the "/" already in) and sends a team line
 * (`team: true`). What the page SENDS is held, not what another page shows: the harness's bare `MatchServer` relays no
 * `chat` -- a room's `text` has no `chat` case (`../../match/src/room.ts`); the relay is the game lobby's
 * (`../../match/src/game.ts` `chatLine`, its `session.game`, which a bridge-less harness never seats), held by the match
 * package's unit tests (box aw2020-ebac26f68: a second page never saw the line, J2 :111). A rebind applies:
 * with Open team chat on U, Slash opens nothing and U does (the rebind is shown on Open team chat because a development
 * build -- this run's -- keeps ENTER as an opener of its own, `ROUND_CHAT_ENTER_OPENS_ADAPTATION`; the unit tests hold
 * Open text chat's rebind). A test instrument (product track); changes nothing the game
 * does. Level: a rendered browser run -- WRITTEN, NOT RUN by its author (the batch's browser view runs it).
 *
 * Ports: the harness on `ROUND_CHAT_KEYS_PORT` (5389 by default here; never the developer's, `./ports`); the run's Vite
 * and Local ports are `playwright.config.ts`'s.
 */

const opened = new OpenedContexts();
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP2.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('ROUND_CHAT_KEYS_PORT', process.env['ROUND_CHAT_KEYS_PORT'], 5389);
/** The page binds' record key (`../src/padExtras` `FEATURE_BINDS_KEY`), written before a page loads for the rebind case. */
const FEATURE_BINDS_KEY = 's2u.startup.v1.pad.extras.features';

let harness: ChildProcess | null = null;
const lines: string[] = [];

test.beforeAll(async () => {
  if (!HAVE) return;
  harness = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/escortHarness.ts'], {
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT), MAP: 'MP2' }, stdio: 'pipe', detached: process.platform !== 'win32',
  });
  harness.stdout!.on('data', (d: Buffer) => lines.push(d.toString()));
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

/** The chat events each page sent on the game socket (the harness's port), as parsed off the wire. */
const sentChats = new WeakMap<Page, { text: string; team?: boolean }[]>();
/** A test-room page on MP2 joined to the harness, the chat events it sends collected (`sentChats`). */
async function joinPage(browser: Browser, name: string, binds: string | null = null): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 600 } }));
  await context.addInitScript(([n, key, b]) => {
    localStorage.setItem('s2u.mp.name', n!);
    if (b) localStorage.setItem(key!, b);
  }, [name, FEATURE_BINDS_KEY, binds] as const);
  const page = await context.newPage();
  const chats: { text: string; team?: boolean }[] = [];
  sentChats.set(page, chats);
  page.on('websocket', (ws) => {
    if (!ws.url().includes(`:${PORT}/`)) return;                         // the game socket only (never Vite's)
    ws.on('framesent', (f) => {
      if (typeof f.payload !== 'string' || !f.payload.includes('"chat"')) return;
      try {
        const ev = JSON.parse(f.payload) as { type?: unknown; text?: unknown; team?: unknown };
        if (ev.type === 'chat' && typeof ev.text === 'string') chats.push({ text: ev.text, ...(ev.team === true ? { team: true } : {}) });
      } catch { /* not one event */ }
    });
  });
  await page.goto(`${TEST_ROOM}?mode=play&map=MP2&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.team ?? null), { timeout: 30_000 }).not.toBeNull();
  await page.locator('#view').click();                                  // the keys aimed at the game's canvas, not a control
  return page;
}
/** The line's text as the HUD draws it ('' while it holds none or is faded out). */
const lineText = (p: Page): Promise<string> => p.evaluate(() => window.__viewer.hud().model.textLine?.text ?? '');
/**
 * CHAT-OPEN-VISIBLE (OT.R192, a browser adaptation): whether the HUD draws the line box with no text in it -- the line open
 * and still empty (its box alpha above 0).
 */
const emptyBoxShown = (p: Page): Promise<boolean> => p.evaluate(() => {
  const t = window.__viewer.hud().model.textLine;
  return !!t && t.text === '' && t.box > 0;
});
/** The chat events the page has sent so far. */
const sent = (p: Page): { text: string; team?: boolean }[] => (sentChats.get(p) ?? []).slice();

test.describe('LATER 2020: the chat line opens only on its page binds in a served match (OT.R192)', () => {
  test.skip(!HAVE, `needs SOCOM_DISC's RUN/MP2.ZDB (${DISC})`);
  test.setTimeout(600_000);

  test('a letter opens nothing; Enter opens it and a line is sent; Slash opens it with the team prefix in', async ({ browser }) => {
    const a = await joinPage(browser, 'Alpha');
    await a.keyboard.type('xyz');                                         // the line closed: no letter opens or types it
    await a.waitForTimeout(500);
    expect(await lineText(a)).toBe('');
    expect(await emptyBoxShown(a), 'no box while the line is closed').toBe(false);
    await a.keyboard.press('Enter');                                      // Open text chat
    await expect.poll(() => emptyBoxShown(a), { message: 'the open empty line shows its box' }).toBe(true);
    await a.keyboard.type('hello all');
    await expect.poll(() => lineText(a)).toBe('hello all');
    await a.keyboard.press('Enter');                                      // sent and closed
    await expect.poll(() => sent(a), { timeout: 15_000 }).toEqual([{ text: 'hello all' }]);   // the whole line, to all
    expect(await lineText(a)).toBe('');
    await a.keyboard.type('q');                                           // closed again: nothing typed
    await a.waitForTimeout(300);
    expect(await lineText(a)).toBe('');
    await a.keyboard.press('Slash');                                      // Open team chat: "/" already in
    await expect.poll(() => lineText(a)).toBe('/');
    // not "team ...": "/team" is the alias prefix (`ROUND_CHAT_TEAM_ALIAS_ADAPTATION`), so "/team only" would send "only"
    await a.keyboard.type('squad only');
    await expect.poll(() => lineText(a)).toBe('/squad only');
    await a.keyboard.press('Enter');
    await expect.poll(() => sent(a), { timeout: 15_000 }).toEqual([{ text: 'hello all' }, { text: 'squad only', team: true }]);
    await a.keyboard.press('Enter');                                      // Escape closes an open line unsent
    await a.keyboard.type('gone');
    await a.keyboard.press('Escape');
    await expect.poll(() => lineText(a)).toBe('');
    await a.waitForTimeout(500);
    expect(sent(a), 'Escape sends nothing').toHaveLength(2);
  });

  test('a rebind applies: with Open team chat on U, Slash opens nothing and U opens the team line', async ({ browser }) => {
    const binds = JSON.stringify({ version: 1, slots: { chatTeam: [{ kind: 'key', code: 'KeyU' }, null] } });
    const a = await joinPage(browser, 'Uniform', binds);
    await a.keyboard.press('Slash');
    await a.keyboard.type('nope');
    await a.waitForTimeout(500);
    expect(await lineText(a)).toBe('');
    await a.keyboard.press('KeyU');                                       // opens with the team prefix in, the U untyped
    await expect.poll(() => lineText(a)).toBe('/');
    await a.keyboard.type('yes');
    await expect.poll(() => lineText(a)).toBe('/yes');
    await a.keyboard.press('Escape');
  });
});
