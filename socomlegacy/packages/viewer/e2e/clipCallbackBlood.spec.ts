import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { TEST_ROOM } from './urls';
import { validationMap } from './validationMaps';

/**
 * The death clips' blood ON SCREEN (research 91 section 23.2; PR 1103's owed rendered check, the coordinator's brief of
 * 2026-12-15): no run before this one showed the squirt drawn. A browser test (product track): nothing here changes
 * what a page or the room does; every hand on the game is a development build's existing instrument or the fixture.
 *
 * One match on the run's validation map (`./validationMaps`: MP2 unless `S2U_VALIDATION_MAP` names another), a match
 * server of this tree on the spec's own port, started through DEATH-PAGES' fixture (`./deathPagesServer`: its `kill`
 * kills a seat with a NAMED death clip through the room's own `kill`, so the clip is not the room's random pick), two
 * `/testroom` pages: the VICTIM and the VIEWER (the killer the fixture names). Each case clears the page's effects first
 * (`__viewer.clearEffects`: the map's ambient runs and particles gone), so what the effects draw after the kill is the
 * blood alone; the frame, held (`__viewer.holdFrame`, cps-frame-hash-2's test-only instrument: every clock stood still)
 * and read back as the renderer draws it (`__viewer.frameHash` with `keep`, the same instrument family: the 3D frame
 * alone, none of the page's panels), is compared with itself after the effects are cleared again -- a pixel difference
 * only the blood can make. The page's wall clock is stopped too while the two are read (`__bloodClock`): the own death's
 * pose runs on it, not on the held frame's clock (`../src/netPage.ts`, `setDeathPose`), so a body still falling differed
 * between them (LATER 3138: part (3) red with no blood, the counts of (2) partly the body's). The held frame read twice
 * before the clearing must be the same picture, or the part fails as no picture at all. Every part keeps both frames
 * (`test-fixtures/screens/clipCallbackBlood`, git-ignored; the box's pictures) and logs where its camera stands and what it makes of the body's head. *Was (332044a51a, 5f40c4c3f2):*
 * a screenshot of the page's `#view`, over which the settings panel and the playtest figures lie at 640 x 400: the
 * counts were those figures' changing digits (the first run's "186 pixels" for (1) among them), the 3D frame mostly hidden.
 *
 * (1) A standing HEAD-SHOT death (`death_stand_head02`) of the victim, a remote body on the VIEWER's page, its fly camera
 *     (`?devmode`) 15 units off the victim's head looking at it: `knife_blood_squirt` played, its particles live, and the
 *     difference with them cleared non-empty and centred about the head (the frame's middle).
 * (2) A CHEST death (`death_stand_chest01`, `vomit_blood` at phase 0 under a 0.3 coin) of the victim's OWN body, its
 *     page VISIBLE but its main thread stalled 150 ms just after the kill arrives (the next frame waits; an init script's
 *     wrapper of the page's `WebSocket` and `requestAnimationFrame`, test-only): the first step of a death the page saw
 *     begin crosses phase 0 however late (`deathPose`'s `live`, research 91 s23.2), so `vomit_blood` is rolled. The coin
 *     is forced by the effects' own seeded random (`__viewer.reseedEffects(63)`, LATER 1198's devmode instrument): the
 *     effects' random reseeded just before the kill, with no other run left to draw from it, gives the coin its first
 *     draw, and seed 63's first four draws are 0.240, 0.081, 0.282 and 0.052 (the generator `seededRandom`,
 *     `../src/particleGeometry.ts`), each under 0.3. Then the particles drawn, the held frame's difference non-empty:
 *     (2b) on the own death camera, what the player sees, 300 ms into the spray; (2c) from the own page's fly camera 15
 *     units off its own head at the first particles; (2a), the first event's 15 particles at one point, 0.05-0.125 units
 *     across (`vbd_p5`, MP2), from the death camera ~23 units off -- a dot of a pixel or two -- logged, not judged.
 * (3) The same chest death with the victim's page HIDDEN for 2 s (`document.hidden` and its `visibilitychange` as a
 *     browser gives them, and no animation frame while hidden: the same init script), the kill heard meanwhile: on the
 *     return nothing behind the first key is crossed (OWN_DEATH_HIDDEN_ADAPTATION, `../src/netPage.ts`) -- `vomit_blood`
 *     not played, no particle, no pixel the blood would make -- the same seed set, so a roll would have drawn.
 *
 * SKIPS, said, where the disc's data is absent (`public/maps/index.json` and the map's ZDB). SwiftShader draws it.
 */

const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const MAPS_DIR = join(WEB, 'public', 'maps');
const MAP = validationMap();
const HAVE = existsSync(join(MAPS_DIR, 'index.json')) && existsSync(join(MAPS_DIR, 'RUN', `${MAP}.ZDB`));
const PORT = workerPort('BLOOD_PAGES_MP_PORT', process.env['BLOOD_PAGES_MP_PORT'], 8905);   // never the developer's (./ports)
/** The pictures kept, pass or fail (git-ignored): each part's held frame with its blood and the same frame cleared. */
const SCREENS = fileURLToPath(new URL('../../../test-fixtures/screens/clipCallbackBlood', import.meta.url));
/** The effects' seed whose first four draws are under `vomit_blood`'s 0.3 coin (see the header). */
const COIN_SEED = 63;

const opened = new OpenedContexts();
test.afterEach(() => opened.closeAll());
let server: ChildProcess | null = null;
const lines: string[] = [];

let asked = 0;
/** A fixture ask to the server (`./deathPagesServer`): its answer. */
function ask<T>(m: Record<string, unknown>): Promise<T> {
  const request = ++asked;
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error(`blood fixture ${String(m['op'])} timed out`)), 30_000);
    const hear = (a: { request: number; error?: string } & Record<string, unknown>): void => {
      if (a.request !== request) return;
      clearTimeout(timer); server!.off('message', hear);
      if (a.error) fail(Error(a.error)); else ok(a as T);
    };
    server!.on('message', hear);
    server!.send({ ...m, request });
  });
}
interface SeatView { id: number; team: string; alive: boolean; feet: number[]; yaw: number }

/**
 * The page's test-only hands (an init script, before the page's own scripts): the `WebSocket` it opens heard for its
 * own `kill`, `requestAnimationFrame` held while `__bloodHold` is set (its callbacks queued, given back at the release),
 * and `document.hidden` / `visibilityState` answered from `__bloodHidden`. Nothing of the page is replaced but these.
 */
function hands(): void {
  const w = window as unknown as {
    __bloodHold: boolean; __bloodHidden: boolean; __bloodStall: number; __bloodKills: number;
    __bloodLate: number; __bloodClock(stop: boolean): void;
    __bloodRelease(): void; __viewer?: { net?(): { id: number } | null };
  };
  // The page's wall clock, stopped while two pictures are compared.
  const clock = performance.now.bind(performance);
  let stopped: number | null = null;
  performance.now = () => stopped ?? clock();
  w.__bloodClock = (stop) => { stopped = stop ? clock() : null; };
  w.__bloodLate = -1;
  w.__bloodHold = false; w.__bloodHidden = false; w.__bloodStall = 0; w.__bloodKills = 0;
  const raf = window.requestAnimationFrame.bind(window);
  let queued: FrameRequestCallback[] = [];
  let heard = -1;                                                  // the kill's moment, until the first frame after it
  // The hold also takes a frame asked for before it: none is drawn between the kill and the stall.
  const run = (cb: FrameRequestCallback): number => raf((t) => {
    if (w.__bloodHold) { queued.push(cb); return; }
    if (heard >= 0) { w.__bloodLate = clock() - heard; heard = -1; }
    cb(t);
  });
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    if (!w.__bloodHold) return run(cb);
    queued.push(cb);
    return -queued.length;
  };
  w.__bloodRelease = () => { w.__bloodHold = false; const q = queued; queued = []; for (const cb of q) run(cb); };
  const hidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
  const state = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => w.__bloodHidden || (hidden?.get?.call(document) as boolean) });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (w.__bloodHidden ? 'hidden' : state?.get?.call(document)) });
  const Socket = window.WebSocket;
  window.WebSocket = class extends Socket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      // Registered at construction, so it runs before the page's own `onmessage` for the same message.
      this.addEventListener('message', (e: MessageEvent) => {
        if (typeof e.data !== 'string' || !e.data.includes('"type":"kill"')) return;
        const own = w.__viewer?.net?.()?.id;
        let victim: unknown = null;
        try { victim = (JSON.parse(e.data) as { victim?: unknown }).victim; } catch { /* not one message */ }
        if (own === undefined || victim !== own) return;
        w.__bloodKills++;
        const stall = w.__bloodStall;
        if (stall <= 0) return;
        // The page's next frame held, then its main thread stalled `stall` ms in a task after the kill's: the first frame
        // after the kill comes at least that late.
        heard = clock();
        w.__bloodHold = true;
        w.__bloodLate = -1;
        setTimeout(() => {
          const t = clock();
          while (clock() - t < stall) { /* the stall */ }
          w.__bloodRelease();
        }, 0);
      });
    }
  } as typeof WebSocket;
}

async function joinPage(browser: Browser, name: string, errors: string[]): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 640, height: 400 } }));
  await context.addInitScript((n) => { localStorage.setItem('s2u.mp.name', n); }, name);
  await context.addInitScript(hands);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${TEST_ROOM}?mode=play&mp&server=ws://127.0.0.1:${PORT}/ws&map=${MAP}&devmode&noarmory&rules=classic`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.state ?? null), { timeout: 180_000 }).toBe('open');
  await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => typeof window.__viewer.holdFrame), { timeout: 60_000 }).toBe('function');
  return page;
}

/**
 * The page's fly camera 15 units off `head`, level, looking at it from +z (close: little to stand between): the camera
 * looks down -z at yaw 0 (`../src/camera.ts`: `rotation.set(pitch, yaw, 0, 'YXZ')`, yaw = atan2(-dx, -dz)).
 */
async function sideOn(p: Page, head: readonly [number, number, number]): Promise<void> {
  await p.evaluate(([x, y, z]) => { window.__viewer.setCamera({ x, y, z: z + 15, yaw: 0, pitch: 0 }); }, head);
  await frames(p);
}

/** Two frames drawn (a held frame draws again, still). */
const frames = (p: Page): Promise<void> => p.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/**
 * The page's frame, held, against itself with the effects cleared, as the renderer draws it -- the 3D frame alone, read
 * back through the frame instrument (`frameHash` with `keep`: the canvas pass's twin, cps-frame-hash-2's test-only
 * instrument), never a screenshot of the page, whose panels and live figures lie over the canvas (the first run's counts
 * were the figures' changing digits): the pixels whose colour moved by over 24 in a channel, their count and centroid as
 * fractions of the frame (top-down). `still`: how many pixels moved by over 24 at most in a draw when the wait for a standing picture ran out
 * (0: the picture stood three draws and a second before the clearing). `red`: how many of the count the blood made redder. Both frames kept as `<tag>-blood.png` and `<tag>-cleared.png`. The hold is let go
 * after.
 */
async function bloodPixels(p: Page, tag: string): Promise<{ count: number; red: number; cx: number; cy: number; still: number }> {
  mkdirSync(SCREENS, { recursive: true });
  const out = await p.evaluate(async () => {
    const v = window.__viewer;
    const read = async () => {
      const f = await v.frameHash!({ width: 640, height: 400 }, { keep: true });   // one size: the page's own drops on a slow PC (240 x 150, 5 pixels of blood)
      if (!f.bytes) throw Error('frameHash kept no bytes');
      return f;
    };
    const { __bloodClock: clock } = window as unknown as { __bloodClock(stop: boolean): void };
    const drawn = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    type Frame = Awaited<ReturnType<typeof read>>;
    // One measure for the blood and for "stands": a channel moved by over 24. A real card draws the same frame again up to 9 apart.
    const step = (p: Frame, q: Frame, i: number): number => Math.max(Math.abs(p.bytes![i]! - q.bytes![i]!), Math.abs(p.bytes![i + 1]! - q.bytes![i + 1]!), Math.abs(p.bytes![i + 2]! - q.bytes![i + 2]!));
    const changed = (p: Frame, q: Frame): number => {
      let n = 0;
      for (let i = 0; i < p.w * p.h * 4; i += 4) if (step(p, q, i) > 24) n++;
      return n;
    };
    // The world still comes in after the camera's jump (tanks, a door's sign: the pictures of 2026-12-22), the held frame or not:
    // drawn on until it has stood for `calm` draws and `quietMs`, or `limit` ms. The held blood does not move on meanwhile.
    const stand = async (calm: number, quietMs: number, limit: number): Promise<{ frame: Frame; still: number; steps: number[] }> => {
      const end = Date.now() + limit, steps: number[] = [];
      let frame = await read(), quiet = 0, since = Date.now();
      const stands = (): boolean => quiet >= calm && Date.now() - since >= quietMs;
      while (!stands() && Date.now() < end) {
        await drawn();
        const next = await read(), n = changed(frame, next);
        steps.push(n); frame = next;
        if (n === 0) quiet++; else { quiet = 0; since = Date.now(); }
      }
      return { frame, still: stands() ? 0 : Math.max(1, ...steps), steps };
    };
    clock(true);
    let a: Frame, b: Frame, still: number, after: number, steps: number[];
    try {
      await drawn();
      ({ frame: a, still, steps } = await stand(3, 1_000, 20_000));
      v.clearEffects();
      await drawn();
      b = await read();
      await drawn();
      after = changed(b, await read());
    } finally {
      clock(false);
      v.holdFrame!(false);
    }
    const w = a.w, h = a.h, up = a.format === null;   // WebGL2 reads bottom-up; WebGPU top-down
    const bgra = (a.format ?? '').startsWith('bgra');
    // Blood makes a pixel redder; most of what a tank or a sign changes by coming in is not.
    const redness = (f: Frame, i: number): number => f.bytes![i + (bgra ? 2 : 0)]! - (f.bytes![i + 1]! + f.bytes![i + (bgra ? 0 : 2)]!) / 2;
    let count = 0, red = 0, sx = 0, sy = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (step(a, b, i) <= 24) continue;
      if (redness(a, i) - redness(b, i) > 10) red++;
      count++; sx += x; sy += up ? h - 1 - y : y;
    }
    // The two frames as pictures (top-down, RGBA) for the kept folder.
    const png = (bytes: Uint8Array): string => {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d')!, img = g.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const from = ((up ? h - 1 - y : y) * w + x) * 4, to = (y * w + x) * 4;
        img.data[to] = bytes[from + (bgra ? 2 : 0)]!; img.data[to + 1] = bytes[from + 1]!; img.data[to + 2] = bytes[from + (bgra ? 0 : 2)]!; img.data[to + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      return c.toDataURL('image/png').slice('data:image/png;base64,'.length);
    };
    return { count, red, cx: count ? sx / count / w : -1, cy: count ? sy / count / h : -1, still, after, steps, blood: png(a.bytes!), cleared: png(b.bytes!) };
  });
  writeFileSync(join(SCREENS, `${tag}-blood.png`), Buffer.from(out.blood, 'base64'));
  writeFileSync(join(SCREENS, `${tag}-cleared.png`), Buffer.from(out.cleared, 'base64'));
  console.log(`BLOOD ${tag} stood after ${out.steps.length} draw(s), pixels changed: ${out.steps.map((n, i) => (n ? `${n} at ${i + 1}` : '')).filter(Boolean).join(', ') || 'none'}; after the clearing ${out.after}; of the ${out.count} the clearing changed, ${out.red} were redder`);
  expect.soft(out.still, `${tag}: the held frame stands (else nothing here is only the blood's)`).toBe(0);
  expect.soft(out.after, `${tag}: the cleared frame stands`).toBe(0);
  if (out.count > 0) expect.soft(out.red / out.count, `${tag}: what the clearing takes away is red`).toBeGreaterThan(0.5);
  return { count: out.count, red: out.red, cx: out.cx, cy: out.cy, still: out.still };
}

/**
 * Polls `p` until `name` has played since `since` (the page's count goes on over the parts, LATER 2796) and its particles
 * live, then (`afterMs` later, the particles still flying) holds the
 * frame there: the live particle count.
 */
async function holdOnBlood(p: Page, name: string, since: number, afterMs = 0): Promise<number> {
  let live = -1;
  await expect.poll(async () => {
    live = await p.evaluate(([n, hold, before]) => {
      const v = window.__viewer, fx = v.effects();
      if ((fx.played[n] ?? 0) - before < 1 || fx.particles < 1) return -1;
      if (hold) v.holdFrame!(true);
      return v.effects().particles;
    }, [name, afterMs === 0, since] as const);
    return live;
  }, { timeout: 15_000, intervals: [15] }).toBeGreaterThan(0);
  if (afterMs > 0) {
    await p.waitForTimeout(afterMs);
    live = await p.evaluate(() => { window.__viewer.holdFrame!(true); return window.__viewer.effects().particles; });
  }
  return live;
}

/** How often `name` has played on `p` so far. */
const playedOn = (p: Page, name: string): Promise<number> => p.evaluate((n) => window.__viewer.effects().played[n] ?? 0, name);

/**
 * Where the page's camera stands and what it makes of `point` (a body's head, its feet + 15 up): the camera's pose, the
 * point's normalised device place (x, y in -1 .. 1 on screen), in front of the camera or not, and inside the frustum or
 * not -- from the frame instrument's matrices (`frameState`: the camera's world matrix and its projection). With the
 * page's own drawn body (`devSeen().own`: shown or not, where it stands). A diagnostic line: nothing is asserted on it.
 */
function whereIs(p: Page, point: readonly [number, number, number]): Promise<string> {
  return p.evaluate((q) => {
    const v = window.__viewer, fs = v.frameState?.(), pose = v.pose();
    const own = (v.devSeen?.()?.own ?? []).map((o) => `${o.visible ? 'shown' : 'hidden'} at (${o.at.map((n) => n.toFixed(1)).join(', ')})`);
    if (!fs) return `pose ${JSON.stringify(pose)}; no frameState; own ${own.join(' | ') || 'none'}`;
    const m = fs.camera, pr = fs.projection;
    // The camera's world matrix is rigid: its inverse is the rotation transposed and the translation turned back.
    const t = [m[12]!, m[13]!, m[14]!];
    const rel = [q[0] - t[0]!, q[1] - t[1]!, q[2] - t[2]!];
    const view = [0, 1, 2].map((r) => rel[0]! * m[r * 4]! + rel[1]! * m[r * 4 + 1]! + rel[2]! * m[r * 4 + 2]!);
    const v4 = [view[0]!, view[1]!, view[2]!, 1];
    const clip = [0, 1, 2, 3].map((r) => v4[0]! * pr[r]! + v4[1]! * pr[4 + r]! + v4[2]! * pr[8 + r]! + v4[3]! * pr[12 + r]!);
    const w = clip[3]!, ndc = [clip[0]! / w, clip[1]! / w, clip[2]! / w];
    const inside = w > 0 && Math.abs(ndc[0]!) <= 1 && Math.abs(ndc[1]!) <= 1 && ndc[2]! >= -1 && ndc[2]! <= 1;
    return `camera at (${t.map((n) => n.toFixed(1)).join(', ')}) yaw ${pose.yaw.toFixed(1)} pitch ${pose.pitch.toFixed(1)}; head view z ${view[2]!.toFixed(1)}`
      + ` ndc (${ndc.map((n) => n.toFixed(2)).join(', ')}) ${w > 0 ? 'in front' : 'BEHIND'} ${inside ? 'INSIDE' : 'OUTSIDE'} the frustum; own ${own.join(' | ') || 'none'}`;
  }, point);
}

test.skip(!HAVE, 'maps absent: extract them with npm run extract-maps (public/maps/index.json and the validation map)');

test.beforeAll(async () => {
  if (!HAVE) return;
  server = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/deathPagesServer.ts'], {
    cwd: WEB, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, SOCOM_DISC: process.env['SOCOM_DISC'] || MAPS_DIR, PORT: String(PORT) },
  });
  server.stdout!.on('data', (b: Buffer) => { lines.push(...b.toString().split('\n').filter(Boolean)); });
  server.stderr!.on('data', (b: Buffer) => { lines.push(...b.toString().split('\n').filter(Boolean)); });
  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => fail(Error('the blood fixture server did not start')), 60_000);
    server!.stdout!.on('data', (b: Buffer) => { if (b.toString().includes('"listening"')) { clearTimeout(timer); ok(); } });
    server!.once('exit', (n) => { clearTimeout(timer); fail(Error(`the blood fixture server exited ${n}`)); });
  });
});
test.afterAll(async () => {
  console.log(`BLOOD server ${lines.filter((l) => /fixture|"error"|"warn"/.test(l)).slice(-20).join(' | ')}`);
  if (server?.exitCode === null) { server.kill(); await new Promise<void>((r) => server!.once('exit', () => r())); }
});

test(`${MAP}: the death clips' blood drawn -- a head shot's squirt on a remote body; a chest death's vomit_blood after a 150 ms stall; none after a hidden tab`, async ({ browser }) => {
  test.setTimeout(15 * 60_000);
  const errors: string[] = [];
  const victimPage = await joinPage(browser, 'BLOOD VICTIM', errors);
  const viewerPage = await joinPage(browser, 'BLOOD VIEWER', errors);
  for (const p of [victimPage, viewerPage]) await expect.poll(() => p.evaluate(() => window.__viewer.net!()?.waiting ?? true), { timeout: 180_000 }).toBe(false);
  const victim = await victimPage.evaluate(() => window.__viewer.net!()!.id);
  const viewer = await viewerPage.evaluate(() => window.__viewer.net!()!.id);
  const alive = (p: Page) => p.evaluate(() => window.__viewer.weaponSelect().gate.alive);

  /** A fresh round (every seat alive at its start slot), the victim drawn alive on the viewer's page; its seat. */
  const freshRound = async (): Promise<SeatView> => {
    const seats = (await ask<{ seats: SeatView[] }>({ op: 'prepare' })).seats;
    for (const p of [victimPage, viewerPage]) await expect.poll(() => alive(p), { timeout: 60_000 }).toBe(true);
    await expect.poll(() => viewerPage.evaluate((v) => window.__viewer.net!()!.bodies.find((x) => x.id === v)?.alive ?? null, victim), { timeout: 30_000 }).toBe(true);
    await victimPage.waitForTimeout(1500);                         // the copies standing in their first play
    return seats.find((s) => s.id === victim)!;
  };
  const kill = async (clip: string): Promise<void> => {
    const killed = await ask<{ seat: SeatView & { deathClip: string | null } }>({ op: 'kill', victim, killer: viewer, clip });
    expect(killed.seat.alive).toBe(false);
    expect(killed.seat.deathClip).toBe(clip);
  };

  // (1) the head shot's squirt on the victim's body as the viewer's page draws it, its camera on the head.
  const seat = await freshRound();
  const head: [number, number, number] = [seat.feet[0]!, seat.feet[1]! + 15, seat.feet[2]!];
  expect(await viewerPage.evaluate(() => window.__viewer.setMode('fly'))).toBe(true);
  await sideOn(viewerPage, head);
  await viewerPage.evaluate(() => window.__viewer.clearEffects());
  const squirted = await playedOn(viewerPage, 'knife_blood_squirt');
  await kill('death_stand_head02');
  const squirting = await holdOnBlood(viewerPage, 'knife_blood_squirt', squirted);
  console.log(`BLOOD (1) where: ${await whereIs(viewerPage, head)}`);
  const one = await bloodPixels(viewerPage, '1-head02-remote-side');
  console.log(`BLOOD (1) head02 on the viewer: particles ${squirting}, pixels ${one.count} at (${one.cx.toFixed(2)}, ${one.cy.toFixed(2)})`);
  expect.soft(one.red, '(1) the squirt drawn: pixels only the blood can change').toBeGreaterThan(10);
  expect.soft(Math.abs(one.cx - 0.5), '(1) about the head across the frame').toBeLessThan(0.25);
  expect.soft(Math.abs(one.cy - 0.5), '(1) about the head up the frame').toBeLessThan(0.3);

  // (2) the chest death on the victim's own body, its page visible and stalled 150 ms after the kill: rolled, drawn --
  // (a) on its death camera at the first particles, (b) on its death camera 300 ms later, (c) seen from the side (the
  // own page's fly camera 15 units off its own head, set before the particles) at the first particles.
  for (const [part, view, afterMs] of [['2a', 'death', 0], ['2b', 'death', 300], ['2c', 'side', 0]] as const) {
    const s = await freshRound();
    const own: [number, number, number] = [s.feet[0]!, s.feet[1]! + 15, s.feet[2]!];
    await victimPage.evaluate((seed) => {
      const v = window.__viewer;
      v.clearEffects();
      (window as unknown as { __bloodStall: number }).__bloodStall = 150;
      if (!v.reseedEffects!(seed)) throw Error('reseedEffects refused (no ?devmode)');
    }, COIN_SEED);
    const vomited = await playedOn(victimPage, 'vomit_blood');
    const killsBefore = await victimPage.evaluate(() => (window as unknown as { __bloodKills: number }).__bloodKills);
    await kill('death_stand_chest01');
    await expect.poll(() => victimPage.evaluate(() => (window as unknown as { __bloodKills: number }).__bloodKills), { timeout: 10_000 }).toBe(killsBefore + 1);
    if (view === 'side') {
      expect(await victimPage.evaluate(() => window.__viewer.setMode('fly'))).toBe(true);
      await sideOn(victimPage, own);
    }
    const vomiting = await holdOnBlood(victimPage, 'vomit_blood', vomited, afterMs);
    // LATER 2826: the first frame after the kill did come late (else nothing here shows the first key crossed by a late one).
    const late = await victimPage.evaluate(() => (window as unknown as { __bloodLate: number }).__bloodLate);
    expect.soft(late, `(${part}) the first frame after the kill, ms late`).toBeGreaterThanOrEqual(150);
    console.log(`BLOOD (${part}) first frame ${late.toFixed(0)} ms after the kill; where: ${await whereIs(victimPage, own)}`);
    const two = await bloodPixels(victimPage, `${part}-chest01-own-${view}${afterMs ? `-${afterMs}ms` : ''}`);
    await victimPage.evaluate(() => { (window as unknown as { __bloodStall: number }).__bloodStall = 0; });
    console.log(`BLOOD (${part}) chest01 on the victim's own page, ${view} view${afterMs ? ` ${afterMs} ms on` : ''}, after a 150 ms stall: particles ${vomiting}, pixels ${two.count} at (${two.cx.toFixed(2)}, ${two.cy.toFixed(2)})`);
    // (2a) is the first event's 15 particles, born at one point and 0.05-0.125 units across (vbd_p5 at half its 0.10-0.25
    // size), seen from the death camera some 23 units off: a dot of a pixel or two, logged, not judged. (2b) is the spray
    // a player sees from the same camera 300 ms on, (2c) the first particles from 15 units off the head's side.
    if (part !== '2a') expect.soft(two.red, `(${part}) vomit_blood drawn on the own body`).toBeGreaterThan(10);
    expect.soft(vomiting, `(${part}) vomit_blood's particles live at the hold`).toBeGreaterThan(0);
  }

  // (3) the same death with the victim's page hidden 2 s, the kill heard meanwhile: nothing behind the first key. The
  // own page back on its walk (left in fly by (2c)), alive.
  await freshRound();
  expect(await victimPage.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);
  await victimPage.evaluate((seed) => {
    const w = window as unknown as { __bloodHold: boolean; __bloodHidden: boolean; __viewer: typeof window.__viewer };
    w.__viewer.clearEffects();
    if (!w.__viewer.reseedEffects!(seed)) throw Error('reseedEffects refused (no ?devmode)');
    w.__bloodHidden = true; w.__bloodHold = true;
    document.dispatchEvent(new Event('visibilitychange'));
  }, COIN_SEED);
  const killsHidden = await victimPage.evaluate(() => (window as unknown as { __bloodKills: number }).__bloodKills);
  const playedBefore = await victimPage.evaluate(() => window.__viewer.effects().played['vomit_blood'] ?? 0);   // the earlier parts' (`played` counts on)
  await kill('death_stand_chest01');
  await expect.poll(() => victimPage.evaluate(() => (window as unknown as { __bloodKills: number }).__bloodKills), { timeout: 10_000 }).toBe(killsHidden + 1);
  await victimPage.waitForTimeout(2000);
  await victimPage.evaluate(() => {
    const w = window as unknown as { __bloodHidden: boolean; __bloodRelease(): void };
    w.__bloodHidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    w.__bloodRelease();
  });
  await victimPage.waitForTimeout(1500);                           // the return's frames, the clip's first second
  const after = await victimPage.evaluate((before) => { const fx = window.__viewer.effects(); return { played: (fx.played['vomit_blood'] ?? 0) - before, particles: fx.particles }; }, playedBefore);
  await victimPage.evaluate(() => window.__viewer.holdFrame!(true));
  await frames(victimPage);
  const three = await bloodPixels(victimPage, '3-chest01-own-hidden');
  console.log(`BLOOD (3) chest01 heard hidden 2 s: vomit_blood played ${after.played}, particles ${after.particles}, pixels ${three.count}`);
  expect.soft(after.played, '(3) vomit_blood not played: nothing behind the first key').toBe(0);
  expect.soft(after.particles, '(3) no particle').toBe(0);
  expect.soft(three.count, '(3) nothing the blood would draw').toBe(0);

  expect(errors, 'no page error').toEqual([]);
});
