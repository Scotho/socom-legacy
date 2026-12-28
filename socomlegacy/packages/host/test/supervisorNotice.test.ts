import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOTICE_LIVE_MS_ADAPTATION, NOTICE_NOW_KEPT_MS_ADAPTATION, restartNoticeText, writeNoticeOnce } from '../../match/src/notices';
import type { DownMessage, UpMessage } from '../../match/src/pipe';
import { HOST_NOTICES_FILE, hostNoticeMain } from '../src/cli/notice';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, type LinkPort } from '../src/link';
import type { MatchChild } from '../src/games';
import { startLocalSupervisor, type Supervisor, type SupervisorOptions } from '../src/supervisor';

/**
 * SA-43c RESTART-NOTICE, Part 2 (the server split; product track, an adaptation): **the supervisor tells its games a
 * restart**. It watches HOST_DATA_DIR's `host-notices.json` (Part 1's file layer, `match/src/notices.ts`
 * `watchNoticeFile`; written by `host.mjs notice restart`, which `update-host.sh` runs before a swap) and sends each
 * notice written since its start down every ready child's pipe -- each game's and each standing room's -- as `system`,
 * once; a notice written before its start is never told (the "now" before the restart that started it is moot). The
 * controller's rulings (2026-10-21): (1) the drain says nothing -- a `compose stop` or a box's shutdown is no restart; only
 * update-host.sh writes notices; (2) a game placed while a notice holds -- built by LATER 261: the latest notice is kept
 * and told again down a process's pipe at its `ready` (`noticeHeldAt`: a lead until its `restartAt`, which the notice
 * command writes, the text the minutes then; a "now" `NOTICE_NOW_KEPT_MS_ADAPTATION`), and its rooms keep it for each
 * page welcomed later (`roomSystem.test.ts`). A file that does not read is logged and ignored. The link is driven by hand; each process is a fake child the test speaks for.
 */

const RELEASE = '20261021-sa43ctest';
const ORIGINS = ['https://site.test'];
const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };
const ROOM = 'MP2/classic';
const LEAD = restartNoticeText(5);
const NOW = restartNoticeText('now');

const root = mkdtempSync(join(tmpdir(), 'sa43c-sup-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/MP7.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(root, f), f);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(5);
  }
}

/** A fake process (a game's or a standing room's): what it was sent; its up messages at the test's word; it goes at a drain. */
interface Fake extends MatchChild { got: DownMessage[]; up(m: UpMessage): void; exit(code: number): void; key: string }
function fake(key: string): Fake {
  const handlers: ((m: UpMessage | null) => void)[] = [];
  const exits: ((code: number | null, signal: string | null) => void)[] = [];
  const f: Fake = {
    pid: 1, exited: false, got: [], key,
    send(m) { if (f.exited) return; f.got.push(m); if (m.t === 'drain') setTimeout(() => f.exit(0), 5); },
    onMessage(h) { handlers.push(h); },
    onExit(h) { exits.push(h); },
    kill() { f.exit(0); },
    up(m) { for (const h of handlers) h(m); },
    exit(code) { if (f.exited) return; (f as { exited: boolean }).exited = true; for (const h of exits) h(code, null); },
  };
  return f;
}
const systems = (f: Fake | undefined): DownMessage[] => (f ? f.got.filter((m) => m.t === 'system') : []);
const told = (text: string, restartAt?: number): DownMessage => ({ t: 'system', severity: 0, text, ...(restartAt !== undefined ? { restartAt } : {}) });
const MIN = 60_000;
const QUIET = { out: (): void => undefined, err: (): void => undefined };

function recorder(): LinkPort & { sent: Record<string, unknown>[] } {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
}
const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const record = (game: number) => ({
  game, map: 'MP2', rulesSet: 0, rounds: 3, roundSeconds: 60, spectatorSlots: 2, weaponRestriction: 0, maxPlayers: 10, playerSeats: 8,
  host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alfa', join: 0 }],
});

interface Up {
  sup: Supervisor; link: HostLink; p: ReturnType<typeof recorder>; fakes: Map<string, Fake>; logs: Record<string, unknown>[];
  clock: { t: number }; dataDir: string; path: string;
  /** A game placed, its process said ready unless `ready` is false. */
  place(game: number, ready?: boolean): Promise<Fake>;
  ready(game: number): void;
  /** The standing room up and ready. */
  room(): Promise<Fake>;
}
const live: Up[] = [];
afterEach(async () => { for (const u of live.splice(0)) await u.sup.stop(); });

async function up(o: { before?: (path: string, now: number) => void } & Partial<SupervisorOptions> = {}): Promise<Up> {
  const { before, ...rest } = o;
  const pair = keygen();
  const logs: Record<string, unknown>[] = [];
  const fakes = new Map<string, Fake>();
  const clock = { t: Date.now() };
  const dataDir = mkdtempSync(join(root, 'data-'));
  const path = join(dataDir, HOST_NOTICES_FILE);
  before?.(path, clock.t);
  let link!: HostLink;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 4, disc: root,
    log: (l) => logs.push(l), connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343', dataDir,
    childEnv: { ...process['env'], NODE_KEY_FILE: '/never', CENTRAL_CONTROL_URL: 'ws://x', DOOR_PORT: '1' },
    spawn: (_vars, rec) => { const f = fake(`g${rec.game}`); fakes.set(f.key, f); return f; },
    spawnStanding: (_vars, room) => { const f = fake(room); fakes.set(f.key, f); return f; },
    fetchKeys: async () => DOC, now: () => clock.t, noticePollMs: 10,
    standing: [ROOM],
    ...rest,
  });
  const p = recorder();
  link.opened(p);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ORIGINS }));
  const u: Up = {
    sup, link, p, fakes, logs, clock, dataDir, path,
    place: async (game, ready = true) => {
      link.receive(msg({ t: 'place', game, record: record(game) }));
      await until(() => (fakes.get(`g${game}`)?.got.length ?? 0) > 0);
      if (ready) u.ready(game);
      return fakes.get(`g${game}`)!;
    },
    ready: (game) => { fakes.get(`g${game}`)!.up({ t: 'ready', game, port: 40_000 + game }); },
    room: async () => {
      await until(() => fakes.has(ROOM));
      const r = fakes.get(ROOM)!;
      r.up({ t: 'standingReady', room: ROOM, port: 41_000 });
      await until(() => sup.state().standing.length === 1);
      return r;
    },
  };
  live.push(u);
  return u;
}

/** A notice written by the command's own layer at the test's clock (`host.mjs notice`'s write). */
const write = (u: Up, text: string, at = u.clock.t): void => { writeNoticeOnce(u.path, { severity: 0, text }, at); };

describe('SA-43c Part 2: the supervisor tells its games a restart notice', () => {
  it('a notice written after the start: told once to each ready game and standing room, as `system` at its severity', async () => {
    const u = await up();
    const g = await u.place(41);
    const r = await u.room();
    u.clock.t += 1_000;
    write(u, NOW);
    await until(() => systems(g).length > 0 && systems(r).length > 0);
    await sleep(100);                                                       // polled many times since: still once
    expect(systems(g)).toEqual([told(NOW)]);
    expect(systems(r)).toEqual([told(NOW)]);
    expect(u.logs).toContainEqual(expect.objectContaining({ level: 'info', id: expect.any(Number), text: NOW }));
  });

  it('a notice written before the start is never told (the "now" before the restart that started it)', async () => {
    const u = await up({ before: (path, now) => { writeNoticeOnce(path, { severity: 0, text: NOW }, now - 10_000); } });
    const g = await u.place(41);
    const r = await u.room();
    await sleep(150);
    expect(systems(g)).toEqual([]);
    expect(systems(r)).toEqual([]);
  });

  it('the controller\'s ruling (1): the drain says nothing -- neither the operator\'s (SIGTERM) nor central\'s', async () => {
    const u = await up();
    const g = await u.place(41);
    const r = await u.room();
    u.link.receive(msg({ t: 'drain', reason: 'revoke' }));
    await until(() => g.got.some((m) => m.t === 'drain'));
    const v = await up();
    const h = await v.place(42);
    const s = await v.room();
    await v.sup.drain();
    expect(h.got.some((m) => m.t === 'drain')).toBe(true);
    for (const f of [g, r, h, s]) expect(systems(f), f.key).toEqual([]);
  });

  it('the controller\'s ruling (2), built by LATER 261: the CLI\'s lead carries restartAt down; a process ready while it holds is told it at its ready, the minutes then; one ready past its restart is not', async () => {
    const u = await up();
    const early = await u.place(41);
    const starting = await u.place(42, false);                             // placed, not yet ready
    u.clock.t += 1_000;
    const t0 = u.clock.t;
    const restartAt = t0 + 10 * MIN;
    expect(hostNoticeMain(['notice', 'restart', '10'], { HOST_DATA_DIR: u.dataDir }, QUIET, () => u.clock.t)).toBe(0);   // the CLI's own write
    await until(() => systems(early).length > 0);
    expect(systems(early)).toEqual([told(restartNoticeText(10), restartAt)]);
    expect(systems(starting)).toEqual([]);                                  // nothing listens there yet
    u.clock.t = t0 + 3 * MIN;
    u.ready(42);
    const r = await u.room();                                               // the standing room ready at t0+3m too
    expect(systems(starting)).toEqual([told(restartNoticeText(7), restartAt)]);   // the text as it holds at the ready
    expect(systems(r)).toEqual([told(restartNoticeText(7), restartAt)]);
    expect(systems(early)).toHaveLength(1);                                 // a ready process is not told again
    u.clock.t = restartAt;
    expect(systems(await u.place(43))).toEqual([]);                         // ready at its restart: not told
    expect(NOTICE_LIVE_MS_ADAPTATION).toBe(60_000);                         // the review's point 4: the live window kept
  });

  it('LATER 261: a "now" replaces the lead; a process ready within NOTICE_NOW_KEPT_MS_ADAPTATION of it is told it at its ready, one past it not', async () => {
    const u = await up();
    const early = await u.place(41);
    u.clock.t += 1_000;
    write(u, LEAD, u.clock.t);
    await until(() => systems(early).length === 1);
    u.clock.t += 1_000;
    const tNow = u.clock.t;
    write(u, NOW);
    await until(() => systems(early).length === 2);
    expect(systems(early)).toEqual([told(LEAD), told(NOW)]);              // a lead written by the file layer alone: no restartAt
    u.clock.t = tNow + NOTICE_NOW_KEPT_MS_ADAPTATION - 1;
    expect(systems(await u.place(42))).toEqual([told(NOW)]);
    u.clock.t = tNow + NOTICE_NOW_KEPT_MS_ADAPTATION;
    expect(systems(await u.place(43))).toEqual([]);                         // past its window; the lead it replaced not told either
  });

  it('LATER 261 review L2: a hand-edited lead whose restartAt is past the cap is not read -- logged, nothing told, nothing kept', async () => {
    const u = await up();
    const g = await u.place(41);
    u.clock.t += 1_000;
    const t = u.clock.t;
    writeFileSync(u.path, JSON.stringify([{ id: t, severity: 0, text: restartNoticeText(5), at: t, until: t + NOTICE_LIVE_MS_ADAPTATION, restartAt: t + 1.5e13 }]));
    await until(() => u.logs.some((l) => l.level === 'warn' && /host-notices\.json not read/.test(String(l.msg))));
    expect(systems(g)).toEqual([]);
    expect(systems(await u.place(42))).toEqual([]);                         // nothing kept for a later ready either
  });

  it('LATER 261 review L1: a supervisor started again forgets a kept lead -- in memory only, and a notice written before its start is never told', async () => {
    const u = await up();
    const g = await u.place(41);
    u.clock.t += 1_000;
    expect(hostNoticeMain(['notice', 'restart', '10'], { HOST_DATA_DIR: u.dataDir }, QUIET, () => u.clock.t)).toBe(0);
    const before = u.clock.t;
    await until(() => systems(g).length === 1);                             // the watch has taken it
    expect(systems(await u.place(42))).toEqual([told(restartNoticeText(10), before + 10 * MIN)]);   // kept: told at a ready
    await u.sup.stop();                                                     // the restart: this supervisor gone ...
    // ... and one started on the same data directory 30 s after the write: the lead still live in the file
    const later = { t: before + 30_000 };
    const v = await up({ dataDir: u.dataDir, now: () => later.t });
    expect(systems(await v.place(43))).toEqual([]);                         // the lead not told: written before its start
    expect(systems(await v.room())).toEqual([]);
  });

  it('a file that does not read: logged and ignored; the next good write is told', async () => {
    const u = await up();
    const g = await u.place(41);
    writeFileSync(u.path, '{');
    await until(() => u.logs.some((l) => l.level === 'warn' && /host-notices\.json not read/.test(String(l.msg))));
    expect(systems(g)).toEqual([]);
    u.clock.t += 1_000;
    write(u, NOW);
    await until(() => systems(g).length > 0);
    expect(systems(g)).toEqual([told(NOW)]);
  });

  it('no data directory: no watch, nothing told, no error', async () => {
    const u = await up({ dataDir: undefined, outbox: 'memory' });
    const g = await u.place(41);
    await sleep(50);
    expect(systems(g)).toEqual([]);
  });
});
