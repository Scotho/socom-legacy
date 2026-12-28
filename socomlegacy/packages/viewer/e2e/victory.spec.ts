import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { test } from './independentClients';
import { localPort } from './ports';
import { turnTo, turnOf } from './turnWithinLaw';
import { validationMap } from './validationMaps';

/**
 * Research 303: the VICTORY DANCE on two `/testroom` pages in a networked match (Online = Local, this run's own match
 * server, `./victoryServer`), each side the actor once: the room offers it at an enemy corpse, the page asks on Cross's
 * release (never while held), both pages play the room's variant, the trigger and Cross held through it do nothing,
 * the page's mover stands and faces where the room's does (NET-LOOK's gate live), and a turn within the law
 * (`./turnWithinLaw`) past 0.1 of `turn_maxrate` ends it on both pages. The pad is a simulated controller (OT.R38: the
 * game is played with one); nothing here is a physical playtest. The served tree comes from `npm run extract-maps`.
 */

const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const MAPS_DIR = join(WEB, 'public', 'maps');
/** The run's map (`./validationMaps`): MP2 unless `S2U_VALIDATION_MAP` names another (Chris's all-map sweep). */
const MAP = validationMap();
const HAVE_MAPS = existsSync(join(MAPS_DIR, 'index.json')) && existsSync(join(MAPS_DIR, 'RUN', `${MAP}.ZDB`));
test.skip(!HAVE_MAPS, 'maps absent: extract them with npm run extract-maps');

let server: ChildProcess | null = null;
const lines: string[] = [];
test.beforeAll(async () => {
  if (!HAVE_MAPS) return;
  server = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/victoryServer.ts'], {
    cwd: WEB, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, SOCOM_DISC: process.env['SOCOM_DISC'] || MAPS_DIR, PORT: String(localPort()) },
  });
  server.stdout!.on('data', (b: Buffer) => { lines.push(...b.toString().split('\n').filter(Boolean)); });
  server.stderr!.on('data', (b: Buffer) => { lines.push(...b.toString().split('\n').filter(Boolean)); });
  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => fail(Error('the victory server did not start')), 60_000);
    server!.stdout!.on('data', (b: Buffer) => { if (b.toString().includes('"listening"')) { clearTimeout(timer); ok(); } });
    server!.once('exit', (n) => { clearTimeout(timer); fail(Error(`the victory server exited ${n}`)); });
  });
});
test.afterAll(async () => {
  console.log(`VICTORY server ${lines.filter((l) => !/"level":"debug"/.test(l)).slice(-20).join(' | ')}`);
  console.log(`VICTORY arrangements ${lines.filter((l) => /fixtureArrangement/.test(l)).join(' | ')}`);   // LATER 327: every arrange, not only the tail
  if (server?.exitCode === null) { server.kill(); await new Promise<void>((r) => server!.once('exit', () => r())); }
});

type TestWindow = Window & { pad: { buttons: { pressed: boolean; value: number; touched: boolean }[] }; wire: { direction: string; message: Record<string, unknown> }[] };
/** The simulated pad's buttons held now (Cross 0, R1 5), for two frames. */
async function buttons(p: Page, down: number[]): Promise<void> {
  await p.bringToFront();
  await p.evaluate(async (held) => {
    (window as unknown as TestWindow).pad.buttons.forEach((b, i) => { b.pressed = held.includes(i); b.value = b.pressed ? 1 : 0; b.touched = b.pressed; });
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  }, down);
}
const victory = (p: Page) => p.evaluate(() => window.__viewer.victory());
const outbound = (p: Page, types: string[]) => p.evaluate((t) => (window as unknown as TestWindow).wire.filter((e) => e.direction === 'out' && t.includes(String(e.message.type))).length, types);
const inbound = (p: Page, type: string) => p.evaluate((t) => (window as unknown as TestWindow).wire.filter((e) => e.direction === 'in' && e.message.type === t).length, type);

let asked = 0;
/** A fixture message to the server (`./victoryServer`): its answer. */
function ask(kind: 'arrange' | 'probe', actor: number): Promise<{ x: number; y: number; z: number; yaw: number; dancing: boolean }> {
  const request = ++asked;
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error(`victory fixture ${kind} timed out`)), 15_000);
    const hear = (m: { request: number; error?: string } & Record<string, unknown>): void => {
      if (m.request !== request) return;
      clearTimeout(timer); server!.off('message', hear);
      if (m.error) fail(Error(m.error)); else ok(m as never);
    };
    server!.on('message', hear);
    server!.send({ kind, actor, request });
  });
}

type ClientContext = (options: BrowserContextOptions) => Promise<BrowserContext>;
/**
 * A client page on the run's map, its own browser process (`clientContext`): the simulated pad, and the wire log
 * (`window.wire`: in, the room's `roundStart` / `roundOver` / `eliminated` / `abandoned` / `victory` /
 * `victoryOffer`; out, the page's `fire` / `throw` / `victory`) installed before the page's scripts on every load --
 * a reload's log starts empty -- then joined to Local.
 */
async function openPage(clientContext: ClientContext, name: string, errors: string[]): Promise<Page> {
  const context = await clientContext({ viewport: { width: 960, height: 700 } });   // one browser process per client
  await context.addInitScript((n) => {
    localStorage.setItem('s2u.mp.name', n); localStorage.setItem('s2u.viewer.online', 'off'); localStorage.setItem('s2u.viewer.panelOpen', '1');
    const w = window as unknown as TestWindow;
    const pad = { id: 'Simulated controller', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) };
    w.pad = pad; w.wire = [];
    Object.defineProperty(Navigator.prototype, 'getGamepads', { value: () => [pad, null, null, null] });
    const Socket = window.WebSocket;
    window.WebSocket = class extends Socket {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        const tapped = ['roundStart', 'roundOver', 'eliminated', 'abandoned', 'victory', 'victoryOffer'];
        this.addEventListener('message', (e) => {
          try {
            const m = JSON.parse(e.data);
            if (tapped.includes(m.type)) w.wire.push({ direction: 'in', message: m });
          } catch { /* a snapshot */ }
        });
      }
      override send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
        if (typeof data === 'string') { try { const m = JSON.parse(data); if (['fire', 'throw', 'victory'].includes(m.type)) w.wire.push({ direction: 'out', message: m }); } catch { /* not ours */ } }
        super.send(data);
      }
    };
  }, name);
  const p = await context.newPage();
  p.on('pageerror', (e) => { errors.push(e.message); });
  await p.goto(`/testroom?mode=play&map=${MAP}&devmode&noarmory`);
  await joinLocal(p);
  return p;
}
/** The page's map loaded and its Local match joined (a first load's or a reload's). */
async function joinLocal(p: Page): Promise<void> {
  await p.waitForFunction(() => !!window.__viewer);
  await expect.poll(() => p.evaluate(() => window.__viewer.audio().map), { timeout: 180_000 }).toBe(MAP);
  await expect.poll(() => p.evaluate(() => window.__viewer.loading().blocked), { timeout: 180_000 }).toBe(false);
  await p.locator('#online [data-online="local"]').click();
  await expect.poll(() => p.evaluate(() => window.__viewer.net!()?.state), { timeout: 60_000 }).toBe('open');
}
/** Both pages in a round in play, alive, on opposite sides. */
async function bothInPlay(a: Page, b: Page): Promise<void> {
  for (const p of [a, b]) {
    await expect.poll(() => p.evaluate(() => ({ state: window.__viewer.net!()?.state, waiting: window.__viewer.net!()?.waiting })), { timeout: 120_000 }).toEqual({ state: 'open', waiting: false });
    await expect.poll(() => p.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 90_000 }).toBe(true);
  }
  expect(await a.evaluate(() => window.__viewer.net!()!.team)).not.toBe(await b.evaluate(() => window.__viewer.net!()!.team));
}

test(`${MAP}: two pages: the VICTORY DANCE asked, played on both, held input safe, the prediction on the room under the look gate`, async ({ clientContext }, info) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  const a = await openPage(clientContext, 'VICTORY A', errors), b = await openPage(clientContext, 'VICTORY B', errors);
  await bothInPlay(a, b);

  for (const [p, peer] of [[a, b], [b, a]] as const) {
    for (const page of [p, peer]) await expect.poll(() => page.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 120_000 }).toBe(true);
    const actor = (await p.evaluate(() => window.__viewer.net!()!)).id;
    await ask('arrange', actor);
    await expect.poll(() => victory(p).then((s) => s.offer), { timeout: 15_000 }).toBe('available');
    await expect.poll(() => victory(p).then((s) => s.playing), { timeout: 5_000 }).toBeNull();
    // The dance is the action's head (`./victoryArrangement` lays the corpse behind the actor: its dropped weapon is no
    // pickup prompt; since AD-6 the picker puts the victory point ahead of a pickup anyway, `ACTION_CONTEXT_ORDER`).
    await expect.poll(() => p.evaluate(() => window.__viewer.hud().model.action), { timeout: 5_000 }).toBe('victory');
    const before = await outbound(p, ['victory']);
    await buttons(p, [0]); await p.waitForTimeout(150);
    expect(await outbound(p, ['victory'])).toBe(before);                              // the release asks, never the press
    await buttons(p, []);
    await expect.poll(() => victory(p).then((s) => s.playing?.clip ?? null), { timeout: 15_000 }).toMatch(/^victory_/);
    const clip = (await victory(p)).playing!.clip;
    // The page's mover on the room's while it plays (the root's travel; the facing NET-LOOK's gate holds on both).
    const room = await ask('probe', actor), feet = await p.evaluate(() => window.__viewer.feet()), pose = await p.evaluate(() => window.__viewer.pose());
    info.annotations.push({ type: 'victory', description: `${actor} ${clip}: room (${room.x.toFixed(2)}, ${room.z.toFixed(2)}) yaw ${room.yaw.toFixed(2)}; page (${feet![0].toFixed(2)}, ${feet![2].toFixed(2)}) yaw ${pose.yaw.toFixed(2)}` });
    expect(room.dancing).toBe(true);
    expect(Math.abs(turnOf(room.yaw, pose.yaw))).toBeLessThan(1);
    expect(Math.hypot(room.x - feet![0], room.z - feet![2])).toBeLessThan(2);
    await expect.poll(() => victory(peer).then((s) => s.remotes.find((r) => r.id === actor)?.clip ?? null), { timeout: 15_000 }).toBe(clip);
    expect(await outbound(p, ['victory'])).toBe(before + 1);
    // Cross and the trigger held through it: no second request, no round, no throw.
    const shots = await outbound(p, ['fire', 'throw']);
    await buttons(p, [0, 5]); await p.waitForTimeout(400);
    expect(await outbound(p, ['victory'])).toBe(before + 1);
    expect(await outbound(p, ['fire', 'throw'])).toBe(shots);
    await buttons(p, []); await p.waitForTimeout(150);
    await p.screenshot({ path: info.outputPath(`victory-${actor}.png`) });
    // A turn within the law (110 deg/s) is past 0.1 of turn_maxrate: it ends the dance on the room, so on both pages.
    expect((await victory(p)).playing).not.toBeNull();
    {
      await turnTo(p, pose.yaw + 40);
      await expect.poll(() => victory(p).then((s) => s.playing), { timeout: 15_000 }).toBeNull();
      await expect.poll(() => victory(peer).then((s) => s.remotes.find((r) => r.id === actor)?.clip ?? null), { timeout: 15_000 }).toBeNull();
      const after = await ask('probe', actor), turned = await p.evaluate(() => window.__viewer.pose());
      expect(after.dancing).toBe(false);
      expect(Math.abs(turnOf(after.yaw, turned.yaw))).toBeLessThan(1);
    }
    expect(await outbound(p, ['fire', 'throw'])).toBe(shots);
    // The next round brings the dead side back (classic): the other side's turn as the actor.
    const rounds = await inbound(peer, 'roundStart');
    await expect.poll(() => inbound(peer, 'roundStart'), { timeout: 120_000 }).toBeGreaterThan(rounds);
    expect((await victory(p)).playing).toBeNull();
  }
  expect(errors).toEqual([]);
  await a.context().close(); await b.context().close();
});

/** The room's dance events a page heard naming `actor` (`victory` with a clip: a start). */
const dancesHeard = (p: Page, actor: number) => p.evaluate((id) => (window as unknown as TestWindow).wire.filter((e) => e.direction === 'in' && e.message.type === 'victory' && e.message.id === id && e.message.clip !== null).length, actor);
/** The rounds the room started, as the page heard them (`roundStart`'s `round`). */
const roundsHeard = (p: Page) => p.evaluate(() => (window as unknown as TestWindow).wire.filter((e) => e.direction === 'in' && e.message.type === 'roundStart').map((e) => Number(e.message.round)));

/**
 * LATER 327 (issue #456): the dance on its FIRST press, on both pages, at an enemy corpse the fixture lays (`arrange`):
 * the room's offer `available`, one Cross press and release, exactly one request out, the page playing the room's
 * variant, the room's `victory` heard on both pages naming the actor, the peer drawing it; then the dance runs out.
 */
async function danceOnFirstPress(p: Page, peer: Page, label: string): Promise<void> {
  for (const page of [p, peer]) await expect.poll(() => page.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 120_000 }).toBe(true);
  const actor = (await p.evaluate(() => window.__viewer.net!()!)).id;
  await ask('arrange', actor);
  await expect.poll(() => victory(p).then((s) => s.offer), { timeout: 15_000, message: `${label}: the room's offer` }).toBe('available');
  await expect.poll(() => victory(p).then((s) => ({ pending: s.pending, playing: s.playing })), { timeout: 5_000 }).toEqual({ pending: false, playing: null });
  await expect.poll(() => p.evaluate(() => window.__viewer.hud().model.action), { timeout: 5_000 }).toBe('victory');
  const asked = await outbound(p, ['victory']), heard = await dancesHeard(p, actor), peerHeard = await dancesHeard(peer, actor);
  await buttons(p, [0]); await p.waitForTimeout(150); await buttons(p, []);     // one press, released: one request
  await expect.poll(() => victory(p).then((s) => s.playing?.clip ?? null), { timeout: 15_000, message: `${label}: played on the first press` }).toMatch(/^victory_/);
  expect(await outbound(p, ['victory']), `${label}: one request`).toBe(asked + 1);
  const clip = (await victory(p)).playing!.clip;
  await expect.poll(() => dancesHeard(p, actor), { timeout: 5_000 }).toBe(heard + 1);
  await expect.poll(() => dancesHeard(peer, actor), { timeout: 15_000 }).toBe(peerHeard + 1);
  await expect.poll(() => victory(peer).then((s) => s.remotes.find((r) => r.id === actor)?.clip ?? null), { timeout: 15_000, message: `${label}: the peer draws it` }).toBe(clip);
  expect((await victory(p)).pending).toBe(false);                                 // answered: the page's request is not left pending
  await expect.poll(() => victory(p).then((s) => s.playing), { timeout: 20_000 }).toBeNull();
}

/**
 * LATER 327 (issue #456), the rendered check of the room's fix: the dance was dead after match 1 in a live playtest (0
 * `victory: shape` refusals in match 1, 15 in matches 2-3) -- the room kept each seat's last request for its life while
 * a page numbers from 1 on a new `VictoryPage`. Two `/testroom` pages on the run's own match server (`./victoryServer`,
 * unchanged), one browser process each:
 *
 * 1. Match 1: A dances on its first press, on both pages.
 * 2. A wins rounds (`arrange`: B's body laid and killed by A, the room's own kill) until the room's match is over and it
 *    starts its next match on the same pages and sockets (a classic room with no game lobby: `startRound(true)`,
 *    `resetMatch`) -- read as the next `roundStart` naming round 1; mp_half_rounds wins, 6 of 11 at the room's default.
 * 3. Match 2: the dance is offered and plays on its first press, on both pages.
 * 4. A reload of A mid-match: A's new page (a new `VictoryPage`, numbering from 1) joins again, and the dance is offered
 *    and plays on its first press, on both pages. NOT the resume path (OT.R59's `handBack`): a resume takes a seat with
 *    an account (Local's seats have none) and a close without `bye` (a reload's pagehide says it) -- so here the reload
 *    leaves, its side emptied abandons the match (`abandon` -> `resetMatch`), and the rejoin is a new match. The resume
 *    with a new page is held by `packages/central/test/victory.test.ts` (LATER 327, the reload's resumed seat).
 *
 * The testroom keeps its `VictoryPage` across the room's matches (only a lobby's match view is mounted anew), so step 3
 * holds the room's match boundary end to end and step 4 a page that numbers from 1 again. What it pins is the room's
 * per-seat count, not the map: Chris's all-map sweep (`S2U_VALIDATION_MAP`) skips it. A labelled browser-test
 * adaptation; the pad is simulated (OT.R38), nothing here is a physical playtest.
 */
test(`${MAP}: LATER 327: the VICTORY DANCE on its first press in match 2 and after a page's reload, on both pages`, async ({ clientContext }, info) => {
  test.skip(process.env['S2U_VALIDATION_MAP'] !== undefined, 'the room\'s per-seat count, not the map: the sweep skips it');
  test.setTimeout(900_000);
  const errors: string[] = [];
  const a = await openPage(clientContext, 'VICTORY A', errors), b = await openPage(clientContext, 'VICTORY B', errors);
  await bothInPlay(a, b);

  // 1. Match 1: the dance on its first press (its arrange's kill wins A the round).
  let starts = (await roundsHeard(b)).length;
  await danceOnFirstPress(a, b, 'match 1');
  // 2. A wins rounds until the room's next match starts (a roundStart naming round 1).
  let wins = 1;
  for (;;) {
    await expect.poll(() => roundsHeard(b).then((r) => r.length), { timeout: 180_000 }).toBeGreaterThan(starts);
    const heard = await roundsHeard(b);
    starts = heard.length;
    if (heard.at(-1) === 1) {
      const over = await b.evaluate(() => (window as unknown as TestWindow).wire
        .filter((e) => e.direction === 'in' && e.message.type === 'roundOver').at(-1)?.message);
      expect(over?.matchOver, 'match 1 ended (roundOver.matchOver), not abandoned').toBe(true);
      break;
    }
    expect(wins, 'the match ends within mp_max_rounds').toBeLessThan(11);
    await bothInPlay(a, b);
    // The room's idle kick (W3.R13 `idleKickMs`, 4 min; `room.ts` `idle`): A sends no input after match 1's one press,
    // so it was kicked in a later round's decided hold, its side emptied, the match abandoned and no `roundOver` came.
    // A turn within the law each round (`./turnWithinLaw`, past the room's 0.5 deg between commands) is A's input.
    await turnTo(a, (await a.evaluate(() => window.__viewer.pose())).yaw + (wins % 2 ? 10 : -10));
    const overs = await inbound(b, 'roundOver'), elims = await inbound(b, 'eliminated');
    await ask('arrange', (await a.evaluate(() => window.__viewer.net!()!)).id);
    // The arrange's kill decides the round once the room watches for an elimination (`eliminationWatchS`, from the
    // round's start), then the map's elimination hold runs (`eliminatedHoldS('MP2')` = 20 + 1 s, a `NO_RESULT_WAIT` map) before `roundOver`;
    // a round left undecided would run its whole clock (6 min: the room's own `DEFAULT_OPTIONS.roundSeconds`, `room.ts`,
    // on this /testroom match -- not CREATE GAME's default, which OT.R230 made 4), past every poll.
    await expect.poll(() => inbound(b, 'eliminated'), { timeout: 60_000, message: `round ${wins + 1}: the arrange's kill decided it` }).toBeGreaterThan(elims);
    await expect.poll(() => inbound(b, 'roundOver'), { timeout: 40_000, message: `round ${wins + 1}: its roundOver after the hold` }).toBeGreaterThan(overs);
    wins++;
  }
  info.annotations.push({ type: 'victory', description: `LATER 327: match 1 over after ${wins} rounds won by A` });
  expect(await a.evaluate(() => window.__viewer.net!()!.state)).toBe('open');      // the same sockets: no reconnect
  // 3. Match 2: the dance on its first press, on both pages.
  await bothInPlay(a, b);
  await danceOnFirstPress(a, b, 'match 2');
  await a.screenshot({ path: info.outputPath('victory-later327-match2.png') });
  // 4. A's reload mid-match: its new page joins again; the dance on its first press, on both pages.
  starts = (await roundsHeard(b)).length;
  await expect.poll(() => roundsHeard(b).then((r) => r.length), { timeout: 180_000 }).toBeGreaterThan(starts);   // the next round in play
  await bothInPlay(a, b);
  await a.reload();
  await joinLocal(a);
  await bothInPlay(a, b);
  await danceOnFirstPress(a, b, 'after the reload');
  await a.screenshot({ path: info.outputPath('victory-later327-reload.png') });
  expect(errors).toEqual([]);
  await a.context().close(); await b.context().close();
});
