import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { test } from './independentClients';
import type { Hit, Judged } from './jumpPopLiveServer';
import { workerPort } from './ports';
import { SNAP_SETTLE_MS } from './turnWithinLaw';
import { TEST_ROOM } from './urls';

/**
 * JUMP-POP on real pages (an unpublished note; product track, a test): a hit ends a standing jump in the room at
 * once, and on the player's page when it hears of it, a round trip on. The rounds the page fires just before it hears are
 * answered as they were shown: none refused for the eye or the cone. Two pages on this spec's own match server
 * (`./jumpPopLiveServer`), Frostfire. A holds its trigger on automatic at a wall and jumps; B's own round hits it in the
 * jump. The page's order of "round fired" and "hit heard" is read where the page itself writes the one and reads the
 * other (its JSON), so it is what A's page knew. A's line is slow both ways, the heartbeat's too (the server's `slow`), and the
 * room must have measured it so before a try counts: the room gives a page as long as its measured line needs.
 *
 * Two bodies. *On the spot*, third person: the plain case, and one in which the unit table (another test) counts
 * no round lost by the pop, so it is a guard and no proof. *On a diagonal, first person*, hit near the jump's top: the
 * table's case with the most lost at this lag. Each prints how many rounds fell between the hit and its hearing; at 100 ms
 * a run with too few of them fails as no evidence. At 0 ms the gap is a frame or two and may hold none: said, not failed.
 *
 * B's page has no slow line: only A's line is asked about, and B's aim is surer. A try in which B misses, hits outside
 * the jump or kills is left out and counted. Automated input on Chromium; no physical playtest.
 */
const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const DISC = process.env['SOCOM_DISC'] || process.env['S2U_TEST_FIXTURES'] || join(WEB, 'test-fixtures');
const HAVE = ['MP2.ZDB', 'ZWEAPON.ZAR'].every((p) => existsSync(join(DISC, 'RUN', p)));
const PORT = workerPort('JUMP_POP_MP_PORT', process.env['JUMP_POP_MP_PORT'], 5421);

type V3 = [number, number, number];
interface SeatView { id: number; team: string; alive: boolean; feet: V3; yaw: number; seq: number; rtt: number | null; window: { windows: number; full: number; taken: number } | null }
interface Log { hits: Hit[]; rounds: Judged[]; seats: SeatView[]; phase: string }
interface Scene { name: string; head: boolean; diagonal: boolean }
/** Where A stands and looks, and the way it goes: B stands down that way, a wall is down A's look. */
interface Stand { at: V3; yaw: number; way: number }
/** The page's own record, in its order: a round it fired, a flinch it heard. */
type Told = { fire: number } | { flinch: number };

/** Test windows, not readings. A's run in the try is under 70 units; B stands past it, or near A when A stays. */
const B_AWAY = { still: 45, diagonal: 90 } as const;
/** The jump's age in the room when B is asked to fire, seconds: with B's own way there, the hit lands near the jump's top. */
const FIRE_AT = 0.3;
/** Height over the ground B aims at near the jump's top: lower after a kill (the head), higher after a miss. */
const AIM_UP = { still: 14, diagonal: 10 } as const, AIM_LOWER = 3, AIM_HIGHER = 2, AIM_LEAST = 4;
/** The tries a test makes for its hits, and B's rounds in one try. */
const TRIES = 24, B_ROUNDS = 3;

let server: ChildProcess | null = null, request = 0;
const dropLines: string[] = [];
const unit = (yaw: number): V3 => { const r = (yaw * Math.PI) / 180; return [-Math.sin(r), 0, -Math.cos(r)]; };
const down = (from: V3, yaw: number, far: number, up: number): V3 => { const u = unit(yaw); return [from[0] + u[0] * far, from[1] + up, from[2] + u[2] * far]; };
const flat = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
/** Refused for the line itself (the eye, the muzzle, the cone), not for the rate or the magazine. */
const forLine = (why: string): boolean => !/rate|reload or empty/.test(why);

function ask<T>(m: Record<string, unknown>): Promise<T> {
  const n = ++request;
  return new Promise<T>((ok, fail) => {
    const receive = (r: unknown): void => {
      const got = r as { request?: number; error?: string };
      if (got.request !== n) return;
      clearTimeout(timer); server!.off('message', receive);
      if (got.error) fail(new Error(got.error)); else ok(r as T);
    };
    const timer = setTimeout(() => { server!.off('message', receive); fail(new Error(`fixture ${String(m['op'])}: no answer`)); }, 15_000);
    server!.on('message', receive);
    server!.send({ ...m, request: n });
  });
}

const told = (p: Page): Promise<Told[]> => p.evaluate(() => (window as unknown as { __told: Told[] }).__told.splice(0));
const magazine = (p: Page) => p.evaluate(() => window.__viewer.fire().magazine);

test.describe('rounds fired just before the page hears a hit that ended its jump are not refused for the line', () => {
  test.skip(!HAVE, `the disc's MP2 and ZWEAPON (SOCOM_DISC or S2U_TEST_FIXTURES) are absent`);
  test.beforeAll(async () => {
    if (!HAVE) return;
    server = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/jumpPopLiveServer.ts'], {
      cwd: WEB, env: { ...process.env, SOCOM_DISC: DISC, PORT: String(PORT) }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    server.stderr!.on('data', (d: Buffer) => console.error(String(d)));
    await new Promise<void>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('the match server did not start')), 60_000);
      let buffered = '';
      server!.stdout!.on('data', (d: Buffer) => {
        buffered += d.toString();
        const parts = buffered.split('\n');
        buffered = parts.pop() ?? '';
        dropLines.push(...parts.filter((l) => l.includes('"dropped"')));
        if (parts.some((l) => l.includes('"listening"'))) { clearTimeout(timer); ok(); }
      });
      server!.once('exit', (code) => fail(new Error(`the match server exited ${code}`)));
    });
  });
  test.afterAll(async () => {
    if (!server || server.exitCode !== null) return;
    const gone = new Promise<void>((ok) => server!.once('exit', () => ok()));
    server.kill();
    await gone;
  });

  const SCENES: readonly Scene[] = [
    { name: 'on the spot, third person', head: false, diagonal: false },
    { name: 'on a diagonal, first person', head: true, diagonal: true },
  ];
  for (const lag of [100, 0]) for (const scene of SCENES) {
    test(`${lag} ms each way, a jump ${scene.name}`, async ({ clientContext }) => {
      test.setTimeout(900_000);
      const join = async (name: string, ms: number): Promise<Page> => {
        const port = ms ? (await ask<{ port: number }>({ op: 'slow', ms })).port : PORT;
        const context = await clientContext({ viewport: { width: 640, height: 400 } });
        await context.addInitScript((n) => {
          localStorage.setItem('s2u.mp.name', n);
          // Observation only: the page's own JSON, written and read as it is, noted in the order it happened.
          const w = window as unknown as { __told: Told[] };
          w.__told = [];
          const write = JSON.stringify, read = JSON.parse;
          JSON.stringify = function (this: unknown, ...a: Parameters<typeof write>) {
            const v = a[0] as { type?: unknown; seq?: unknown } | null | undefined;
            if (v && typeof v === 'object' && v.type === 'fire' && typeof v.seq === 'number') w.__told.push({ fire: v.seq });
            return write.apply(this, a);
          } as typeof JSON.stringify;
          JSON.parse = function (this: unknown, ...a: Parameters<typeof read>) {
            const v = read.apply(this, a) as { type?: unknown; id?: unknown } | null;
            if (v && typeof v === 'object' && v.type === 'flinch' && typeof v.id === 'number') w.__told.push({ flinch: v.id });
            return v;
          } as typeof JSON.parse;
        }, name);
        const page = await context.newPage();
        await page.goto(`${TEST_ROOM}?mode=play&mp&server=ws://127.0.0.1:${port}/ws&map=MP2&devmode&noarmory&rules=classic`);
        await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.feet ?? null), { timeout: 180_000 }).not.toBeNull();
        return page;
      };
      const a = await join('ALPHA', lag), b = await join('BRAVO', 0);
      for (const p of [a, b]) await expect.poll(() => p.evaluate(() => window.__viewer.net!()?.waiting ?? true), { timeout: 90_000 }).toBe(false);
      const id = { a: await a.evaluate(() => window.__viewer.net!()!.id), b: await b.evaluate(() => window.__viewer.net!()!.id) };
      const start = (await ask<{ seats: SeatView[] }>({ op: 'prepare' })).seats;
      expect(new Set(start.map((s) => s.team)).size, 'two sides').toBe(2);
      await a.waitForTimeout(3000);
      if (lag) await expect.poll(async () => (await ask<Log>({ op: 'log' })).seats.find((s) => s.id === id.a)?.rtt ?? 0,
        { timeout: 60_000, message: 'the room has measured the slow line' }).toBeGreaterThanOrEqual(lag * 2 - 5);

      /** Seat `who` stood at `at` facing `yaw`, on its page too; its feet. */
      const place = async (p: Page, who: number, at: V3, yaw: number): Promise<V3> => {
        const { seat } = await ask<{ seat: SeatView }>({ op: 'place', id: who, at, yaw });
        await expect.poll(async () => { const f = await p.evaluate(() => window.__viewer.feet()); return f ? flat(f, seat.feet) : Infinity; }, { timeout: 15_000, message: 'the page stands where it was placed' }).toBeLessThan(1);
        return seat.feet;
      };

      // The stands: from each side's start, a look with a wall down it and, down A's way, clear floor to B and past it.
      const away = scene.diagonal ? B_AWAY.diagonal : B_AWAY.still, stands: Stand[] = [];
      for (const seat of start) for (let yaw = -180; yaw < 180; yaw += 15) {
        const way = scene.diagonal ? yaw - 45 : yaw + 90;             // forward and right of the look; or B at A's side
        const [wall, ...clear] = await a.evaluate((rays) => rays.map(([from, dir]) => window.__viewer.surfacesAlong(from, dir)?.[0]?.distance ?? Infinity),
          [[down(seat.feet, yaw, 0, 15), unit(yaw)], ...[4, 9, 15].map((h) => [down(seat.feet, way, 0, h), unit(way)])] as [V3, V3][]);
        if (wall! > 40 && wall! < 380 && clear.every((d) => d > away + 12)) stands.push({ at: seat.feet, yaw, way });
      }
      let stand: Stand | null = null;
      for (const s of stands) {
        const f = await place(b, id.b, down(s.at, s.way, away, 2), s.way + 180);
        if (Math.abs(f[1] - s.at[1]) < 2 && flat(f, down(s.at, s.way, away, 0)) < 2) { stand = s; break; }
      }
      expect(stand, `a stand with a wall and a clear way, of ${stands.length} looks`).not.toBeNull();
      const { at, yaw, way } = stand!;

      const counts = { tries: 0, missed: 0, outsideJump: 0, killed: 0, hits: 0, popped: 0, gap: 0, gapTold: 0 };
      const refused: { try: number; after: number; why: string[] }[] = [], other: string[] = [], after: string[] = [];
      const wanted = lag ? 8 : 4;
      let aimUp: number = scene.diagonal ? AIM_UP.diagonal : AIM_UP.still;
      let window_: SeatView['window'] = null, rtt: number | null = null;
      dropLines.splice(0);
      while (counts.hits < wanted && counts.tries < TRIES) {
        const n = ++counts.tries;
        const bFeet = await place(b, id.b, down(at, way, away, 2), way + 180);
        await place(a, id.a, [at[0], at[1] + 2, at[2]], yaw);
        for (const p of [a, b]) await expect.poll(async () => { const m = await magazine(p); return m.rounds === m.capacity && !m.reloading; }, { timeout: 30_000, message: 'a full magazine' }).toBe(true);
        const head = async (p: Page): Promise<void> => {
          expect(await p.evaluate(() => { if (window.__viewer.zoom().state === 0) window.__viewer.zoomIn(); return window.__viewer.zoom().state; }), 'first person').toBe(1);
        };
        await head(b);
        if (scene.head) await head(a);
        expect(await a.evaluate(() => { for (let i = 0; i < 3 && window.__viewer.fireMode() !== 'AUTO'; i++) window.__viewer.switchFireMode(); return window.__viewer.fireMode(); })).toBe('AUTO');
        // B's aim: level with the chest where A will be; on a diagonal A comes down B's own line, some 45 units nearer.
        const target = down(at, way, scene.diagonal ? 45 : 0, aimUp);
        await a.evaluate((y) => window.__viewer.setCamera({ yaw: y, pitch: 0 }), yaw);
        await b.evaluate((y) => window.__viewer.setCamera({ yaw: y, pitch: 0 }), way + 180);
        await b.waitForTimeout(SNAP_SETTLE_MS + 1500);                // the look's law, and the spawn's raise
        const eye = (await b.evaluate(() => window.__viewer.camera()!.eye)) as V3;
        await b.evaluate(([y, t]) => window.__viewer.setCamera({ yaw: y, pitch: t }), [way + 180, (Math.atan2(target[1] - eye[1], flat(target, eye)) * 180) / Math.PI] as const);
        await b.waitForTimeout(500);
        await a.bringToFront();
        await told(a);
        await ask<Log>({ op: 'log' });

        await a.evaluate(() => window.__viewer.trigger(true));
        await expect.poll(() => a.evaluate(() => window.__viewer.fire().magazine).then((m) => m.capacity - m.rounds), { timeout: 10_000, intervals: [20], message: 'A fires' }).toBeGreaterThanOrEqual(1);
        const up = ask<{ t: number | null }>({ op: 'jumping', id: id.a, t: FIRE_AT, ms: 4000 });
        expect(await a.evaluate((diagonal) => {
          const went = window.__viewer.jump();                        // from standing: the stick goes over with the jump
          if (diagonal) for (const code of ['KeyW', 'KeyD']) document.body.dispatchEvent(new KeyboardEvent('keydown', { code, key: code === 'KeyW' ? 'w' : 'd', bubbles: true }));
          return went;
        }, scene.diagonal), 'A jumps').toBe(true);
        const { t } = await up;
        const heard = (): Promise<boolean> => a.evaluate((me) => (window as unknown as { __told: Told[] }).__told.some((e) => 'flinch' in e && e.flinch === me), id.a);
        for (let i = 0; t !== null && i < B_ROUNDS; i++) {
          await b.evaluate(() => window.__viewer.shoot());
          await b.waitForTimeout(150);
          if (await heard()) break;
        }
        await a.waitForTimeout(lag * 2 + 100);
        await a.evaluate(() => { for (const code of ['KeyW', 'KeyD']) document.body.dispatchEvent(new KeyboardEvent('keyup', { code, key: code === 'KeyW' ? 'w' : 'd', bubbles: true })); });
        await a.waitForTimeout(200);
        await a.evaluate(() => window.__viewer.trigger(false));
        await a.waitForTimeout(1000 + lag * 2);                       // the line, and the room's answers

        const page = await told(a), log = await ask<Log>({ op: 'log' });
        const seat = log.seats.find((s) => s.id === id.a)!;
        window_ = seat.window; rtt = seat.rtt;
        const hit = log.hits.find((h) => h.id === id.a), line = { try: n, t, aimUp, bAway: +flat(bFeet, at).toFixed(1), hit: hit ?? null, alive: seat.alive };
        if (!hit || hit.action !== 'jump' || !seat.alive) {
          counts[!seat.alive ? 'killed' : !hit ? 'missed' : 'outsideJump']++;
          console.info(JSON.stringify({ left: line }));
          if (!seat.alive) aimUp = Math.max(AIM_LEAST, aimUp - AIM_LOWER); else if (!hit) aimUp += AIM_HIGHER;
          continue;
        }
        counts.hits++;
        if (hit.popped) counts.popped++;
        // The gap: rounds of a command after the hit's, fired before the page read the hit. Each with the room's answer.
        const at0 = page.findIndex((e) => 'flinch' in e && e.flinch === id.a);
        expect(at0, 'the page heard the hit').toBeGreaterThanOrEqual(0);
        const mine = log.rounds.filter((r) => r.id === id.a);
        const gap = page.slice(0, at0).flatMap((e) => ('fire' in e && e.fire > hit.seq ? [e.fire] : []));
        const seen: string[] = [];
        for (const seq of gap) {
          const i = mine.findIndex((r) => r.seq === seq), answer = i < 0 ? null : mine.splice(i, 1)[0]!;
          counts.gap++;
          if (answer?.told) counts.gapTold++;
          else if (!answer) refused.push({ try: n, after: seq - hit.seq, why: ['no answer'] });
          else if (answer.why.some(forLine) || answer.why.length === 0) refused.push({ try: n, after: seq - hit.seq, why: answer.why });
          else other.push(...answer.why);
          seen.push(`+${seq - hit.seq} ${answer?.told ? 'told' : answer?.why.join('/') || 'no answer'}`);
        }
        console.info(JSON.stringify({ ...line, gap: seen, rtt }));

        // As usual after: on the ground, no action left, and the next round taken.
        const still = await a.evaluate(() => ({ alive: window.__viewer.weaponSelect().gate.alive, airborne: window.__viewer.mover()?.airborne ?? null, action: window.__viewer.ephFrame()?.action?.name ?? null }));
        await a.waitForTimeout(600);                                  // the rate and the reticle's recovery
        const m = await magazine(a);
        const fired = m.rounds > 0 && !m.reloading ? await a.evaluate(() => window.__viewer.shoot() !== null) : null;
        await a.waitForTimeout(500 + lag * 2);
        const last = (await ask<Log>({ op: 'log' })).rounds.filter((r) => r.id === id.a);
        if (!still.alive || still.airborne !== false || still.action === 'jump') after.push(`try ${n}: ${JSON.stringify(still)}`);
        if (fired === false || (fired && !last.some((r) => r.told))) after.push(`try ${n}: the next round ${fired ? JSON.stringify(last) : 'not fired'}`);
      }
      console.info(`JUMP_POP_LIVE ${JSON.stringify({ lag, scene: scene.name, ...counts, refused, other, after, window: window_, rtt, dropped: dropLines.splice(0) })}`);

      expect(counts.hits, `hits in the jump, of ${counts.tries} tries`).toBeGreaterThanOrEqual(lag ? 5 : 2);
      if (lag) expect(counts.gap, 'rounds between the hit and its hearing: fewer is no evidence').toBeGreaterThanOrEqual(counts.hits);
      expect(refused, 'rounds in the gap refused for the line').toEqual([]);
      expect(after, 'A lands and shoots as usual after').toEqual([]);
    });
  }
});
