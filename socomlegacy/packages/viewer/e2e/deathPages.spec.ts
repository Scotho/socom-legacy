import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type {} from '../src/hook';
import type { ChestRead } from '../src/devSeen';
import { OpenedContexts } from './openedContexts';
import { workerPort } from './ports';
import { TEST_ROOM } from './urls';
import { validationMap } from './validationMaps';

/**
 * DEATH-PAGES (LATER 979; research 421 sections 2, 3, 11-13): does every PAGE of a match draw the room's death clip to the
 * end the disc gives it? A playtester says the port's dead "always lie face up"; the port's room chose a face-down clip
 * for 45.6% of 12,542 real deaths (research 421 section 13), and the port's posing of a clip's last key is exact in a
 * unit test (`../test/deathPoses.test.ts`, research 421 section 3). So if players always SEE face up, some page is not
 * drawing what the room chose. This spec asks each page.
 *
 * One match on the run's validation map (`./validationMaps`: MP2 unless `S2U_VALIDATION_MAP` names another), classic
 * rules (a corpse lies whole for the round on every page, `corpseShownS`), a match server of this tree on the spec's own
 * port (`./deathPagesServer`), three `/testroom` pages: the VICTIM and a WATCHER (its team-mate: the side two of the three
 * pages are on, as the room's join rule places them) and the KILLER (the page alone on the other side). For each of
 * eight death clips the fixture kills the victim with that clip NAMED, through the room's own `kill` (the room's pick, `deathClip` / `FUN_005a0950`, is random within the disc's list: here it is forced
 * so that every page is asked about the same clip; everything after the kill -- its event, the dead body in the
 * snapshots, a joiner's corpse -- is the room's and the pages' own). At rest (the clip's `motion.rdr` playback,
 * `../test/golden/motion-rdr.json`, plus a margin, and the drawn key no longer moving), each page is read through the
 * dev hook's `devSeen()` (a development build's only): the clip the page plays for the body and the CHEST's facing off
 * the drawn skeleton's bones, research 421 section 1's measure (`../src/devSeen` `chestOf`: +90 face up, -90 face down):
 * (a) the victim's own body on its own page (`walk.setDeathPose`, `../src/netPage.ts`);
 * (b) the remote copy on the killer's and the watcher's pages (`../src/remotePlayers.ts` `died`, `deathPose`);
 * (c) a page that JOINS after the last death: the corpse the welcome's envelope hydrates (`JoinCorpseWire`, `joinState`);
 * (d) a body REBUILT while dead (LATER 939's family): the fixture takes the dead seat's body out of the snapshots for a
 *     moment and gives it back dead (the room's `takeAway`, what a dead seat's dropped connection does, then its return),
 *     so each other page's copy is removed and built again (`RemotePlayers.frame` drops a body a frame lacks).
 * Expected: the clip the room named, and the facing of that clip's end in research 421 section 2 ("port chest", measured
 * on the map's SEAL 1; the TERRORIST 1 body's drawn chest differs from it by at most 1 degree, section 1, so the column
 * holds for a victim on either side) -- within `FACING_TOLERANCE`. Before the first kill a
 * CALIBRATION reads the living victim on every page: the chest level and along the body's facing, or the measure is not
 * valid on that page. Every row is printed (`DEATH-PAGES`) and attached; the assertions run at the end over all rows, so
 * one wrong page does not hide the others. A body a page does not draw (`visible` false) is listed and not judged.
 *
 * A browser adaptation (product track): a test with no original; the fixture's kill and the instrument change nothing
 * the game does. SwiftShader is enough: the bones are read, not the picture.
 */

const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const MAPS_DIR = join(WEB, 'public', 'maps');
const MAP = validationMap();
const HAVE = existsSync(join(MAPS_DIR, 'index.json')) && existsSync(join(MAPS_DIR, 'RUN', `${MAP}.ZDB`));
const PORT = workerPort('DEATH_PAGES_MP_PORT', process.env['DEATH_PAGES_MP_PORT'], 8821);   // never the developer's (./ports)

/**
 * The clips asked, and each one's end as the port draws it on the SEAL (research 421 section 2, the "port chest" column,
 * within 1 degree of the Terrorist's, section 1;
 * pinned by `../test/deathPoses.test.ts`): `Die` first as the face-up control, then the seven face-down clips of the
 * standing and crouched lists (section 4), `death_stand_rarm01` last -- the death the joiner and the rebuild read.
 */
const CLIPS: readonly { clip: string; end: number }[] = [
  { clip: 'death_stand_chest01', end: 80 },
  { clip: 'death_stand_head02', end: -78 },
  { clip: 'death_stand_head03', end: -76 },
  { clip: 'death_stand_larm02', end: -77 },
  { clip: 'death_crouch_back01', end: -76 },
  { clip: 'death_stand_groin01', end: -84 },
  { clip: 'death_stand_groin02', end: -87 },
  { clip: 'death_stand_rarm01', end: -81 },
];
/** Degrees the drawn chest may differ from the table's (a test tolerance: the table's own bodies differ by up to 1). */
const FACING_TOLERANCE = 10;
/** UP above +30, DOWN below -30, SIDE between (research 421 section 1). */
const way = (deg: number): 'UP' | 'DOWN' | 'SIDE' => (deg > 30 ? 'UP' : deg < -30 ? 'DOWN' : 'SIDE');

/** Each clip's `motion.rdr` playback in seconds (`../test/golden/motion-rdr.json`, the disc's table as the repo pins it). */
const PLAYBACK: ReadonlyMap<string, number> = (() => {
  const golden = JSON.parse(readFileSync(fileURLToPath(new URL('../test/golden/motion-rdr.json', import.meta.url)), 'utf8')) as { columns: string[]; entries: unknown[][] };
  const at = golden.columns.indexOf('playback');
  return new Map(golden.entries.map((e) => [String(e[0]), Number(e[at])]));
})();
/** Past the playback the read waits this long before it starts (the one-shot clock's end is before the playback's). */
const REST_MARGIN_MS = 2500;

/** The pages' contexts, closed after the test however it ends (issue #117). */
const opened = new OpenedContexts();
test.afterEach(() => opened.closeAll());
let server: ChildProcess | null = null;
const lines: string[] = [];

interface Row {
  phase: string; death: number; clip: string; end: number; page: string; body: 'own' | 'remote';
  seen: string | null; deathClip: string | null; frame: number | null; frames: number | null; alive: boolean | null;
  visible: boolean; chest: ChestRead | null; settled: boolean;
}
const rows: Row[] = [];

let asked = 0;
/** A fixture ask to the server (`./deathPagesServer`): its answer. */
function ask<T>(m: Record<string, unknown>): Promise<T> {
  const request = ++asked;
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error(`death-pages fixture ${String(m['op'])} timed out`)), 30_000);
    const hear = (a: { request: number; error?: string } & Record<string, unknown>): void => {
      if (a.request !== request) return;
      clearTimeout(timer); server!.off('message', hear);
      if (a.error) fail(Error(a.error)); else ok(a as T);
    };
    server!.on('message', hear);
    server!.send({ ...m, request });
  });
}
interface SeatView { id: number; team: string; alive: boolean; away: boolean; deathClip: string | null; feet: number[]; yaw: number }

async function joinPage(browser: Browser, name: string, errors: string[], waitFeet = true): Promise<Page> {
  const context = opened.add(await browser.newContext({ viewport: { width: 640, height: 400 } }));
  await context.addInitScript((n) => { localStorage.setItem('s2u.mp.name', n); }, name);
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(`${TEST_ROOM}?mode=play&mp&server=ws://127.0.0.1:${PORT}/ws&map=${MAP}&devmode&noarmory&rules=classic`);
  await expect.poll(() => page.evaluate(() => window.__viewer?.net?.()?.state ?? null), { timeout: 180_000 }).toBe('open');
  if (waitFeet) await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.feet ?? null), { timeout: 120_000 }).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__viewer.net?.()?.team ?? null), { timeout: 60_000 }).not.toBeNull();
  return page;
}

type Read = Omit<Row, 'phase' | 'death' | 'clip' | 'end' | 'page' | 'body' | 'settled'>;
/** The victim's body as page `p` draws it: its own (`own`) or another seat's copy (`id`). */
function readBody(p: Page, own: boolean, id: number): Promise<Read | null> {
  return p.evaluate(([own, id]) => {
    const v = window.__viewer, seen = v.devSeen?.();
    if (!seen) return null;
    if (own) {
      const body = seen.own.find((o) => o.visible) ?? seen.own[0] ?? null, ob = v.ownBody(), anim = v.stats().anim;
      return { seen: ob.clip, deathClip: null, frame: ob.frame, frames: anim?.frames ?? null, alive: v.weaponSelect().gate.alive,
        visible: body?.visible ?? false, chest: body?.chest ?? null };
    }
    const b = seen.bodies.find((x) => x.id === id);
    if (!b) return null;
    return { seen: b.clip, deathClip: b.deathClip, frame: b.frame, frames: null, alive: b.alive, visible: b.visible,
      chest: seen.chests.find((x) => x.id === id)?.chest ?? null };
  }, [own, id] as const);
}

/** Reads until the drawn key holds still over two reads 400 ms apart (the page in front), at most `ms`; the last read. */
async function settled(p: Page, own: boolean, id: number, ms = 30_000): Promise<{ read: Read | null; settled: boolean }> {
  await p.bringToFront();
  let last = await readBody(p, own, id);
  for (const end = Date.now() + ms; Date.now() < end;) {
    await p.waitForTimeout(400);
    const now = await readBody(p, own, id);
    if (now && last && now.frame !== null && now.frame === last.frame && now.seen === last.seen) return { read: now, settled: true };
    last = now;
  }
  return { read: last, settled: false };
}

async function record(phase: string, death: number, c: { clip: string; end: number }, page: string, p: Page, own: boolean, id: number): Promise<Row> {
  const { read, settled: still } = await settled(p, own, id);
  const row: Row = {
    phase, death, clip: c.clip, end: c.end, page, body: own ? 'own' : 'remote',
    seen: read?.seen ?? null, deathClip: read?.deathClip ?? null, frame: read?.frame ?? null, frames: read?.frames ?? null,
    alive: read?.alive ?? null, visible: read?.visible ?? false, chest: read?.chest ?? null, settled: still,
  };
  rows.push(row);
  const ch = row.chest;
  console.log(`DEATH-PAGES ${phase} #${death} ${c.clip} | ${page} (${row.body}) | plays ${row.seen} key ${row.frame?.toFixed(2) ?? '-'}`
    + `${row.frames !== null ? `/${row.frames - 1}` : ''} deathClip ${row.deathClip ?? '-'} alive ${row.alive} visible ${row.visible}`
    + ` settled ${row.settled} | chest ${ch ? `${ch.chest.toFixed(1)} (${way(ch.chest)}) body ${ch.bodyChest.toFixed(1)} ahead ${ch.ahead.toFixed(2)} tilt ${ch.tilt.toFixed(1)}` : 'none'}`
    + ` | expected ${c.end} (${way(c.end)})`);
  return row;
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
    const timer = setTimeout(() => fail(Error('the death-pages server did not start')), 60_000);
    server!.stdout!.on('data', (b: Buffer) => { if (b.toString().includes('"listening"')) { clearTimeout(timer); ok(); } });
    server!.once('exit', (n) => { clearTimeout(timer); fail(Error(`the death-pages server exited ${n}`)); });
  });
});
test.afterAll(async () => {
  console.log(`DEATH-PAGES server ${lines.filter((l) => /fixture|"error"|"warn"/.test(l)).slice(-30).join(' | ')}`);
  if (server?.exitCode === null) { server.kill(); await new Promise<void>((r) => server!.once('exit', () => r())); }
});

test(`${MAP}: every page draws the room's death clip to its end -- the victim's own, the killer's and a watcher's copies, a joiner's corpse, a copy rebuilt while dead`, async ({ browser }) => {
  test.setTimeout(25 * 60_000);
  const errors: string[] = [];
  const a = await joinPage(browser, 'DP ALPHA', errors);
  const b = await joinPage(browser, 'DP BRAVO', errors);
  const c = await joinPage(browser, 'DP CHARLIE', errors);
  const named = [['ALPHA', a], ['BRAVO', b], ['CHARLIE', c]] as const;
  const idOf = (p: Page) => p.evaluate(() => window.__viewer.net!()!.id);
  const teamOf = (p: Page) => p.evaluate(() => window.__viewer.net!()!.team);
  // The round in play on every page (the launch countdown run out), then a fresh round: every seat alive at its start.
  for (const [, p] of named) await expect.poll(() => p.evaluate(() => window.__viewer.net!()?.waiting ?? true), { timeout: 180_000 }).toBe(false);
  const prepared = await ask<{ rules: string; seats: SeatView[] }>({ op: 'prepare' });
  console.log(`DEATH-PAGES room ${prepared.rules}: ${JSON.stringify(prepared.seats.map((s) => [s.id, s.team, s.alive]))}`);
  const alive = (p: Page) => p.evaluate(() => window.__viewer.weaponSelect().gate.alive);
  for (const [, p] of named) await expect.poll(() => alive(p), { timeout: 60_000 }).toBe(true);

  // The PAIR is the side two of the three pages are on (the room's join rule decides which, JOIN_TIE_SIDE_ADAPTATION):
  // the victim is the pair's first page, the watcher its team-mate, the killer the page alone on the other side.
  const teams = await Promise.all(named.map(([, p]) => teamOf(p)));
  const ids = await Promise.all(named.map(([, p]) => idOf(p)));
  const pairTeam = teams.find((t, i) => teams.indexOf(t) !== i);
  const pair = teams.map((t, i) => (t === pairTeam ? i : -1)).filter((i) => i >= 0);
  const killerAt = teams.findIndex((t) => t !== pairTeam);
  expect(killerAt, `one page alone on a side: ${JSON.stringify(teams)}`).toBeGreaterThanOrEqual(0);
  expect(pair.length, `two pages together on the other side: ${JSON.stringify(teams)}`).toBe(2);
  const [victimAt, watcherAt] = [pair[0]!, pair[1]!];
  const victim = { name: named[victimAt]![0], page: named[victimAt]![1], id: ids[victimAt]! };
  const killer = { name: named[killerAt]![0], page: named[killerAt]![1], id: ids[killerAt]! };
  const watcher = { name: named[watcherAt]![0], page: named[watcherAt]![1], id: ids[watcherAt]! };
  console.log(`DEATH-PAGES victim ${victim.name} #${victim.id} (${teams[victimAt]}), killer ${killer.name} #${killer.id} (${teams[killerAt]}), watcher ${watcher.name} #${watcher.id} (${teams[watcherAt]})`);
  const readers: [string, Page, boolean][] = [
    [`${victim.name} (victim)`, victim.page, true], [`${killer.name} (killer)`, killer.page, false], [`${watcher.name} (watcher)`, watcher.page, false],
  ];
  // The others draw the victim alive before anything is read.
  for (const p of [killer.page, watcher.page]) {
    await expect.poll(() => p.evaluate((v) => window.__viewer.net!()!.bodies.find((x) => x.id === v)?.alive ?? null, victim.id), { timeout: 30_000 }).toBe(true);
  }
  await victim.page.waitForTimeout(1500);

  // CALIBRATION: the living victim standing on every page -- the chest level and along the body's facing.
  for (const [label, p, own] of readers) await record('calibration', 0, { clip: '(alive)', end: 0 }, label, p, own, victim.id);

  const killWith = async (clip: string): Promise<void> => {
    const seat = (await ask<{ seats: SeatView[] }>({ op: 'seats' })).seats.find((s) => s.id === victim.id)!;
    if (!seat.alive) {
      await ask({ op: 'respawn', id: victim.id });
      await expect.poll(() => alive(victim.page), { timeout: 30_000 }).toBe(true);
      for (const p of [killer.page, watcher.page]) {
        await expect.poll(() => p.evaluate((v) => window.__viewer.net!()!.bodies.find((x) => x.id === v)?.alive ?? null, victim.id), { timeout: 30_000 }).toBe(true);
      }
      await victim.page.waitForTimeout(1500);                    // the rebuilt copies standing in their first play
    }
    const killed = await ask<{ seat: SeatView }>({ op: 'kill', victim: victim.id, killer: killer.id, clip });
    expect(killed.seat.alive).toBe(false);
    expect(killed.seat.deathClip, 'the room keeps the clip it named (a joiner\'s corpse)').toBe(clip);
  };

  // (a) and (b): each clip, read on the victim's, the killer's and the watcher's pages at rest.
  let death = 0;
  for (const want of CLIPS) {
    death++;
    const playback = PLAYBACK.get(want.clip);
    expect(playback, `${want.clip}: its motion.rdr playback`).toBeGreaterThan(0);
    const at = Date.now();
    await killWith(want.clip);
    const wait = playback! * 1000 + REST_MARGIN_MS - (Date.now() - at);
    // Each page in front in turn while the clip plays (a page in the back may draw at a slower rate).
    for (let end = Date.now() + Math.max(0, wait); Date.now() < end;) {
      for (const [, p] of readers) { await p.bringToFront(); await p.waitForTimeout(250); }
    }
    for (const [label, p, own] of readers) await record('death', death, want, label, p, own, victim.id);
  }
  const last = CLIPS[CLIPS.length - 1]!;

  // (c): a fourth page joins while the victim lies dead on the last clip; its corpse comes from the welcome's envelope.
  const d = await joinPage(browser, 'DP DELTA', errors, false);
  await expect.poll(() => d.evaluate((v) => window.__viewer.devSeen?.()?.bodies.some((x) => x.id === v) ?? false, victim.id), { timeout: 60_000 }).toBe(true);
  await record('joined after', death, last, 'DELTA (joined after the death)', d, false, victim.id);
  for (const [label, p, own] of readers) await record('later', death, last, label, p, own, victim.id);

  // (d): the dead seat's body out of the snapshots and back, dead: every other page's copy rebuilt while dead.
  const others: [string, Page][] = [[`${killer.name} (killer)`, killer.page], [`${watcher.name} (watcher)`, watcher.page], ['DELTA (joined after the death)', d]];
  const gone: Record<string, boolean> = {};
  const away = ask<{ went: SeatView; back: SeatView }>({ op: 'away', id: victim.id, ms: 2000 });
  await victim.page.waitForTimeout(1000);
  for (const [label, p] of others) {
    await p.bringToFront();
    gone[label] = await p.evaluate((v) => !(window.__viewer.devSeen?.()?.bodies.some((x) => x.id === v) ?? true), victim.id);
  }
  const back = await away;
  console.log(`DEATH-PAGES away: the body gone from each page while away ${JSON.stringify(gone)}; back ${JSON.stringify(back.back)}`);
  for (const [, p] of others) {
    await expect.poll(() => p.evaluate((v) => window.__viewer.devSeen?.()?.bodies.some((x) => x.id === v) ?? false, victim.id), { timeout: 20_000 }).toBe(true);
  }
  await victim.page.waitForTimeout(1500);
  for (const [label, p] of others) await record('rebuilt while dead', death, last, label, p, false, victim.id);
  await record('rebuilt while dead', death, last, `${victim.name} (victim)`, victim.page, true, victim.id);

  // The record, then the verdicts over every row.
  const path = test.info().outputPath('death-pages.json');
  writeFileSync(path, JSON.stringify({ map: MAP, victim, killer: killer.id, watcher: watcher.id, gone, rows, errors }, null, 2));
  await test.info().attach('death-pages', { path, contentType: 'application/json' });
  if (errors.length) console.log(`DEATH-PAGES page errors: ${errors.slice(0, 10).join(' | ')}`);

  const bad: string[] = [];
  const notDrawn: string[] = [];
  for (const r of rows) {
    const tag = `${r.phase} #${r.death} ${r.clip} on ${r.page}`;
    if (!r.chest) { bad.push(`${tag}: no chest read (body ${r.seen === null && r.frame === null ? 'absent' : 'without the four bones'})`); continue; }
    if (r.phase === 'calibration') {
      if (Math.abs(r.chest.chest) >= 30 || r.chest.ahead <= 0.3) bad.push(`${tag}: the living body reads chest ${r.chest.chest.toFixed(1)}, ahead ${r.chest.ahead.toFixed(2)} -- the measure is not valid on this page`);
      continue;
    }
    if (!r.visible) { notDrawn.push(`${tag}: plays ${r.seen}, chest ${r.chest.chest.toFixed(1)}`); continue; }
    if (r.seen !== r.clip) bad.push(`${tag}: plays ${r.seen}, not the room's ${r.clip}${r.body === 'remote' ? ` (its death clip ${r.deathClip})` : ''}`);
    if (way(r.chest.chest) !== way(r.end) || Math.abs(r.chest.chest - r.end) > FACING_TOLERANCE) {
      bad.push(`${tag}: chest ${r.chest.chest.toFixed(1)} (${way(r.chest.chest)}), the clip's end ${r.end} (${way(r.end)}); body frame ${r.chest.bodyChest.toFixed(1)}, tilt ${r.chest.tilt.toFixed(1)}, key ${r.frame}`);
    }
  }
  console.log(`DEATH-PAGES not drawn (not judged): ${notDrawn.length ? notDrawn.join(' | ') : 'none'}`);
  console.log(`DEATH-PAGES verdict: ${rows.length} rows, ${bad.length} wrong${bad.length ? `:\n${bad.map((x) => `DEATH-PAGES WRONG ${x}`).join('\n')}` : ''}`);
  expect(bad, 'every page draws the room\'s clip to the end the disc gives it').toEqual([]);
});
