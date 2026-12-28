import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { installStartupPads, padButtons } from './startupDevices';
import { TEST_ROOM } from './urls';
import { turnOf, turnTo, turnToward } from './turnWithinLaw';

/** The contexts this spec opens on the worker's browser, closed after each test -- a failed one's too (issues #91, #117). */
const opened = new OpenedContexts();
test.afterEach(() => opened.closeAll());

/**
 * HX-OBEY (the owner's play test of 2026-10-08, main 50a98582; research 239 s9.3): on `/testroom` ONLINE with two
 * players on Desert Glory (MP6), a TAP of Cross on a hostage must make it FOLLOW -- the owner's words: "nothing
 * happened", no prompt change, no YES. Two real pages opened with his flags (`mode=play`, `view=modern`,
 * `online=local`, `mp&server=`, `devmode`) on a match server of this tree (`./hostageHarness.ts`, this spec's own
 * process on `HOSTAGE_ORDER_PORT`). The SEAL's page is stood in the jail by the room (the harness's `place`: the room is
 * the authority, the page snaps to it -- a round's walk from the SEAL spawn is the play test's, not this spec's), turns
 * its camera onto the hostage within NET-LOOK's law (`turnTo`), is offered FOLLOW! (`net().offer`, the HUD's `escortee`
 * icon), and taps the action button as a player does: the pad's Cross down and up within two frames (`padButtons`, the
 * fake pad of `./startupDevices`), or in the second case the development keyboard's X. Then, within 2 s: the room's
 * hostage in state 9 with the SEAL as its leader (the harness's `room`), both pages told (`net().hostages`), the offer on
 * the issuing page turned to HOLD POSITION, and the YES sent to the page's audio (`audio().events.voice`,
 * `^CO_0343`: counted whether or not headless chromium's context is unlocked). An order that does nothing cannot pass:
 * no offer, a dropped order (the harness's `drops` names the why) or a hostage left in 0x17 fails it.
 *
 * What is NOT asserted: physical following after the SEAL. Shared navigation now supplies movement
 * (research 333-334); this spec checks order acceptance, replication, prompt state and YES delivery. The HUD draws the order's icon only
 * (`action_escortee.tif`), never its text: FOLLOW! and HOLD POSITION are the same picture on screen. The headless twin
 * of this spec is `packages/match/test/twoPagesHostageOrder.test.ts` (the page's own `NetClient` at its cadence).
 *
 * Ports: the harness on `HOSTAGE_ORDER_PORT` (5331 by default; never the developer's, `./ports`); the run's Vite and
 * Local ports are `playwright.config.ts`'s (`E2E_PORT`, `E2E_LOCAL_PORT`: a session sets its own, e.g. 5332 and 5333).
 */

const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP6.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('HOSTAGE_ORDER_PORT', process.env['HOSTAGE_ORDER_PORT'], 5331);
/** The pad's Cross in the standard mapping (`../src/gamepad` `PAD_BUTTONS.Cross`). */
const CROSS = 0;
/** The escortee's YES on MP6: mp_fem1-3's own `CHRSND_YES` (`../src/soundData` `escorteeVoices`; R4P-254). */
const YES = '^CO_0343';

type V3 = [number, number, number];
interface RoomState {
  tick: number | null;
  players: { id: number; team: string; alive: boolean; feet: V3 }[];
  hostages: { id: number; at: V3; yaw: number; alive: boolean; ai: number; leader: number | null; unit: number }[];
}

let harness: ChildProcess | null = null;
const lines: string[] = [];
/** The pages' room frames that move a seat (`joinPage`'s socket tap): why a stand was lost, when it is. */
const moves: string[] = [];
const waiting: ((answer: Record<string, unknown>) => void)[] = [];

/** One request to the harness (`./hostageHarness.ts`), its answer. */
function call<T extends object>(req: Record<string, unknown>): Promise<T> {
  return new Promise<T>((ok, fail) => {
    if (!harness?.stdin?.writable) { fail(new Error('no harness')); return; }
    waiting.push((a) => ok(a as unknown as T));
    harness.stdin.write(`${JSON.stringify(req)}\n`);
  });
}
const roomState = (): Promise<RoomState & { re: string }> => call<RoomState & { re: string }>({ op: 'room' });

test.beforeAll(async () => {
  if (!HAVE) return;
  harness = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/hostageHarness.ts'], {
    cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT) }, stdio: 'pipe', detached: process.platform !== 'win32',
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

test.afterAll(async () => {
  const h = harness;
  harness = null;
  if (!h?.pid || h.exitCode !== null) return;
  const gone = new Promise<void>((ok) => h.once('exit', () => ok()));
  try { h.stdin?.end(); } catch { /* gone */ }
  await Promise.race([gone, new Promise((ok) => setTimeout(ok, 3000))]);
  try { if (process.platform === 'win32') h.kill(); else process.kill(-h.pid, 'SIGTERM'); } catch { /* gone */ }
});

/** The server's `dropped` tallies in `lines` since index `from`, summed by why (the once-a-second log line). */
function loggedDrops(from: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines.slice(from)) {
    let e: { msg?: string; drops?: Record<string, number> };
    try { e = JSON.parse(l) as typeof e; } catch { continue; }
    if (e.msg !== 'dropped' || !e.drops) continue;
    for (const [k, n] of Object.entries(e.drops)) out[k] = (out[k] ?? 0) + n;
  }
  return out;
}

/** A page opened with the owner's flags (`view=modern`, `online=local`, `mp&server=`, `devmode`), a fake pad installed when asked. */
async function joinPage(browser: Browser, name: string, pad: boolean): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 960, height: 600 } }));
  await context.addInitScript((n) => { localStorage.setItem('s2u.mp.name', n); }, name);
  const page = await context.newPage();
  if (pad) await installStartupPads(page);
  // The room's text frames that move or end a seat (a spawn, a round's start, a kill, the waiting room), for the log.
  page.on('websocket', (ws) => ws.on('framereceived', (f) => {
    if (typeof f.payload !== 'string' || !/"type":"(spawn|roundStart|roundOver|kill|waiting|abandon|eliminated)"/.test(f.payload)) return;
    moves.push(`${name} ${new Date().toISOString().slice(11, 23)} ${f.payload.slice(0, 160)}`);
  }));
  await page.goto(`${TEST_ROOM}?mode=play&map=MP6&view=modern&online=local&mp&server=ws://127.0.0.1:${PORT}/ws&devmode&noarmory`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.team ?? null), { timeout: 30_000 }).not.toBeNull();
  return page;
}

const prompt = (p: Page): Promise<string | null> => p.evaluate(() => window.__viewer.hud().model.action);
const offerOf = (p: Page) => p.evaluate(() => window.__viewer.net!()?.offer ?? null);
/** What the issuing page sees now: the offer (or why none), the HUD's prompt kind, the hostages, the bodies drawn. */
const seen = (p: Page) => p.evaluate(() => {
  const n = window.__viewer.net!();
  return { offer: n?.offer ?? null, why: n?.offerWhy ?? null, prompt: window.__viewer.hud().model.action, pose: window.__viewer.pose(), feet: n?.feet ?? null, hostages: n?.hostages ?? [], bodies: n?.bodies.map((b) => ({ id: b.id, feet: b.feet.map((v) => Math.round(v)), alive: b.alive })) ?? [], remotes: n?.remotes ?? 0 };
});
const hostagesOf = (p: Page) => p.evaluate(() => window.__viewer.net!()?.hostages ?? []);
const feetOf = (p: Page): Promise<V3 | null> => p.evaluate(() => (window.__viewer.net!()?.feet ?? null) as V3 | null);
const voices = (p: Page) => p.evaluate((yes) => { const a = window.__viewer.audio(); return { voice: a.events.voice, yes: a.byName[yes] ?? 0, locked: a.dropped.locked, unlocked: a.unlocked }; }, YES);

/** A tap: the pad's Cross down for two frames and up (`padButtons` waits two animation frames each way), as a player taps. */
async function tapCross(p: Page): Promise<void> {
  await padButtons(p, [CROSS]);
  await padButtons(p, []);
}
/** The development keyboard's X, tapped. */
async function tapX(p: Page): Promise<void> {
  await p.keyboard.down('KeyX');
  await p.waitForTimeout(32);
  await p.keyboard.up('KeyX');
}

test.skip(!HAVE, 'fixtures absent: run npm run extract-maps');
/**
 * SEAT_OWED, cured 2026-11-16 (the wm-swap lane's probe on PC 1's real GPU): the harness seat that "dropped and re-seated"
 * during the aim sweep was the server's rate close (4005) -- the harness never rolled the rate windows (`MatchServer.resetRates`,
 * which the production entry points call once a second), so each page was closed at its 321st command frame, its side
 * emptied and the round abandoned. Not the heartbeat (2026-10-08's suspicion: it cuts only after 20 s of silence since
 * LATER 13). `./hostageHarness.ts` now rolls them; the two cases below run again.
 */

/** Two pages joined and in round 1; the SEAL's page stood in the jail and aimed at the first hostage until FOLLOW! is offered. */
async function aimedAtHostage(browser: Browser, pad: boolean) {
  const a = await joinPage(browser, 'Alpha', pad), b = await joinPage(browser, 'Bravo', pad);
  for (const p of [a, b]) {
    await expect.poll(() => p.evaluate(() => window.__viewer.net!()?.waiting ?? true), { timeout: 60_000 }).toBe(false);
    await expect.poll(() => p.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 30_000 }).toBe(true);
  }
  const teamA = await a.evaluate(() => window.__viewer.net!()!.team);
  const seal = teamA === 'seal' ? a : b, other = seal === a ? b : a;
  const sealId = await seal.evaluate(() => window.__viewer.net!()!.id);
  await seal.bringToFront();
  // Round 1 has STARTED on both pages (the `roundStart` frame): the seats are spawned and `waiting` is off during the
  // load hold before it (LOW-11), and the round's start spawns every seat afresh at its slot -- a stand taken before it
  // is lost to that spawn (the third run: placed at tick 1045, round 1 at tick 1209, the SEAL back at 950,-30,2050).
  for (const name of ['Alpha', 'Bravo']) await expect.poll(() => moves.some((m) => m.startsWith(name) && m.includes('"roundStart"')), { timeout: 60_000 }).toBe(true);
  await seal.waitForTimeout(1500);
  const state0 = await roomState();
  expect(state0.hostages.length, 'the MP6 room has hostages (EXTRACTION)').toBe(3);
  const h = state0.hostages[0]!;
  expect((await hostagesOf(seal)).map((x) => x.id).sort(), "the page was told the room's hostages (the welcome's list)").toEqual(state0.hostages.map((x) => x.id).sort());
  // 15 u south of the first hostage (clear of the other two), facing it: under ~9 u the third-person line cannot reach a
  // hostage's body (the look-at target leads 5-8 u ahead, 21 u up: another test, on a forced kneel).
  const stand: V3 = [h.at[0], h.at[1], h.at[2] + 15];
  const movesMark = moves.length, linesMark = lines.length;
  expect((await call<{ ok: boolean }>({ op: 'place', id: sealId, at: stand })).ok).toBe(true);
  await expect.poll(async () => { const f = await feetOf(seal); return f ? Math.hypot(f[0] - stand[0], f[2] - stand[2]) : Infinity; }, { timeout: 10_000 }).toBeLessThan(3);
  // The stand must hold: the room's own feet and the page's for 2 s (a first run saw the page's mover leave the stand
  // within 500 ms and later stand at a spawn slot: the frames and the harness's lines below say why, when it happens).
  const held: string[] = [];
  for (let i = 0; i < 8; i++) {
    await seal.waitForTimeout(250);
    const r = await roomState(), me = r.players.find((p) => p.id === sealId), f = await feetOf(seal);
    held.push(`${i}: room ${me ? `${me.alive ? 'alive' : 'dead'} ${me.feet.map((v) => v.toFixed(1)).join(',')}` : 'gone'} page ${f ? f.map((v) => v.toFixed(1)).join(',') : 'none'}`);
  }
  const standHeld = (await feetOf(seal).then((f) => (f ? Math.hypot(f[0] - stand[0], f[2] - stand[2]) : Infinity))) < 3;
  console.log(`HX-OBEY stood (${standHeld ? 'held' : 'LOST'}): ${JSON.stringify(await seen(seal))}; over 2 s ${held.join(' | ')}; frames ${moves.slice(movesMark).join(' ; ') || 'none'}; harness ${lines.slice(linesMark).filter((l) => !/"level":"debug"/.test(l) && !/^\{"re":/.test(l)).slice(-12).join(' ; ') || 'nothing but the answers'}`);
  expect(standHeld, `the stand held 2 s: ${held.join(' | ')}; frames ${moves.slice(movesMark).join(' ; ')}`).toBe(true);
  // Aimed at the hostage within the law: the yaw toward it level, then the pitch stepped down until the page offers the
  // order (the hostage stands: its sub-2 crouch is refused by the body's stance gate, research 238 s9), each step a turn
  // under the gate.
  // R4P-301's foot plant (fc1506c838; it is the original's) slides the feet on a standing turn, so the aim is taken again
  // after the turn (`turnToward`, at most AIM_PASSES_MAX turns, before the sweep) and the feet are read where the turn left
  // them. A yaw taken once ended 6-11 degrees off the hostage at 15 u. This changes the TEST only.
  const yaw = await turnToward(seal, h.at, 0);
  const feet = (await feetOf(seal))!;
  let offer: { hostage: number; cmd: number; text: string } | null = null;
  const whys: string[] = [];
  // LATER 1279 (the owner's hands-on test of the live game, 2026-11-21: 10 of 10 FOLLOW orders taken): a player aims at the
  // BODY. This spec used to order at the FIRST pitch of a downward sweep that offered FOLLOW! -- the drawn body's very top
  // edge -- and was refused 4 runs in 5 on the boxes. HITBOX-TRACE's record (`box/hitboxtrace-583bea415/`, three served
  // runs; R1's join): the one refusal was an order at that edge, 0.82 u from the room's judged box (the page's offer there
  // 0.74 u from it); every order aimed into the body was taken, 11 of 11 (the then-kneeling hostage's drawn top edge was 0.037 u
  // above the room's on average, signed). A change to the TEST only, not to the game: the page / room difference at the
  // body's very top edge is left open for the simulation track (LATER 1279). So the sweep goes on through the body -- the
  // first and the last offered pitch, two misses in a row ending the band (the page's offer flickers off for a frame, the
  // record shows) -- and the order is aimed at the middle of that band, as a player would aim, not at an edge.
  let first: number | null = null, last: number | null = null, misses = 0;
  for (let pitch = 0; pitch >= -70; pitch -= 3) {
    await turnTo(seal, yaw, pitch);
    let here: { hostage: number; cmd: number; text: string } | null = null;   // offer's declared type: `typeof offer` here is the narrowed `null`
    for (let i = 0; i < 6 && !here; i++) { here = await offerOf(seal); if (!here) await seal.waitForTimeout(50); }
    if (here) { if (first === null) first = pitch; last = pitch; misses = 0; }
    else { const s = await seen(seal); whys.push(`${pitch}: ${s.why} (${s.prompt})`); if (first !== null && ++misses >= 2) break; }
  }
  if (first !== null && last !== null) {
    const mid = (first + last) / 2;
    await turnTo(seal, yaw, mid);
    for (let i = 0; i < 6 && !offer; i++) { offer = await offerOf(seal); if (!offer) await seal.waitForTimeout(50); }
    console.log(`HX-OBEY band: offered from pitch ${first} to ${last}; aimed at ${mid}`);
  }
  const pose = await seal.evaluate(() => window.__viewer.pose());
  console.log(`HX-OBEY aimed: ${JSON.stringify(await seen(seal))}; the sweep ${whys.join(' | ')}`);
  expect(offer, `FOLLOW! offered with the reticle on the hostage: pose ${JSON.stringify(pose)}, feet ${JSON.stringify(feet)}, hostage ${JSON.stringify(h)}; turn ${turnOf(pose.yaw, yaw).toFixed(2)}; the sweep's whys ${whys.join(' | ')}`).toEqual({ hostage: h.id, cmd: 4, text: 'FOLLOW!' });
  expect(await prompt(seal), "the HUD's escortee icon").toBe('escortee');
  return { a, b, seal, other, sealId, h };
}

/** The tap, then what the owner should see: the room's state 9, both pages told, HOLD POSITION offered, the YES sent. */
async function orderTaken(tap: (p: Page) => Promise<void>, s: Awaited<ReturnType<typeof aimedAtHostage>>, label: string): Promise<void> {
  const { seal, other, sealId, h } = s;
  const mark = lines.length;
  await call({ op: 'drops' });                                                   // the tally cleared before the tap
  const heard0 = await voices(seal);
  await tap(seal);
  const t0 = Date.now();
  let led: RoomState | null = null;
  try {
    await expect.poll(async () => { const r = await roomState(); led = r; return r.hostages.find((x) => x.id === h.id)?.ai ?? null; }, { timeout: 2000 }).toBe(9);
  } finally {
    const drops = await call<{ drops: Record<string, number> | null }>({ op: 'drops' });
    console.log(`HX-OBEY ${label}: the order after ${Date.now() - t0} ms; room ${JSON.stringify(led)}; drops ${JSON.stringify(drops.drops)} ${JSON.stringify(loggedDrops(mark))}; the issuing page ${JSON.stringify(await seen(seal))} voices before ${JSON.stringify(heard0)} after ${JSON.stringify(await voices(seal))}`);
  }
  const taken = led!.hostages.find((x) => x.id === h.id)!;
  expect([taken.ai, taken.leader, taken.unit]).toEqual([9, sealId, sealId + 0x20]);
  for (const p of [seal, other]) {
    await expect.poll(async () => (await hostagesOf(p)).find((x) => x.id === h.id)?.ai ?? null, { timeout: 2000 }).toBe(9);
    expect((await hostagesOf(p)).find((x) => x.id === h.id)!.leader).toBe(sealId);
  }
  // What the issuing page shows now: HOLD POSITION offered on the same icon, and the YES sent to its audio.
  await expect.poll(() => offerOf(seal), { timeout: 2000 }).toEqual({ hostage: h.id, cmd: 5, text: 'HOLD POSITION' });
  expect(await prompt(seal)).toBe('escortee');
  await expect.poll(async () => (await voices(seal)).voice - heard0.voice, { timeout: 2000 }).toBeGreaterThanOrEqual(1);
}

test('the issuing page alone is driven, in view=modern with the owner\'s flags (the second page only seats the other side): the SEAL in the jail is offered FOLLOW! on the hostage and TAPS the pad\'s Cross; the room puts the hostage in state 9 with the SEAL as leader, both pages are told, HOLD POSITION is offered and the YES sounds', async ({ browser }) => {
  test.setTimeout(240_000);
  const s = await aimedAtHostage(browser, true);
  await orderTaken(tapCross, s, 'pad Cross');
});

test('the same with the development keyboard\'s X tapped', async ({ browser }) => {
  test.setTimeout(240_000);
  const s = await aimedAtHostage(browser, false);
  await orderTaken(tapX, s, 'keyboard X');
});
