import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, type HostLink, type LinkPort } from '../src/link';
import type { MatchChild } from '../src/games';
import {
  FROSTROADS_SPAWN_READY_WAIT_MS_ADAPTATION, SPAWN_READY_WAIT_MS_ADAPTATION, spawnReadyWaitFor, startLocalSupervisor, type Supervisor,
} from '../src/supervisor';

/**
 * XMAS-START-LIMIT (product track, an adaptation; guarded as placement, which the host and central share): the owner's
 * decision of 2026-12-21, "Also give Frostroads games alone a 15 s start limit on hosts, with central waiting to match.
 * Stock maps unchanged." A Frostroads slot's match process (MP72's xmas variant, a play list position the record's
 * `variants` names) is given `FROSTROADS_SPAWN_READY_WAIT_MS_ADAPTATION` to report ready before it is killed and the
 * placement refused `slow start`; every other game keeps `SPAWN_READY_WAIT_MS_ADAPTATION`. The process is a fake that
 * never reports ready; the clock is vitest's (setTimeout alone). Names invented; keys generated here.
 */

const root = mkdtempSync(join(tmpdir(), 'xmas-ready-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/MP72.ZDB']) writeFileSync(join(root, f), f);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const RELEASE = '20261221-xmaswait';
const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };
const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const record = (game: number, map: string, extra: Record<string, unknown> = {}) => ({
  game, map, rulesSet: 0, rounds: 3, roundSeconds: 60, spectatorSlots: 2, weaponRestriction: 0, maxPlayers: 10, playerSeats: 8,
  host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alfa', join: 0 }], ...extra,
});

const live: Supervisor[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const s of live.splice(0)) await s.stop();
});

async function up(): Promise<{ link: HostLink; sent: Record<string, unknown>[]; kills: number[] }> {
  const sent: Record<string, unknown>[] = [];
  const kills: number[] = [];
  let link!: HostLink;
  let fetched = false;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: keygen().privateKey, version: RELEASE, region: 'us-east', cap: 4, disc: root,
    log: () => undefined, connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    childEnv: { ...process['env'], NODE_KEY_FILE: '/never', CENTRAL_CONTROL_URL: 'ws://x', DOOR_PORT: '1' },
    crossroadsXmasOffered: () => true,
    spawn: (_vars, rec) => {
      const never: MatchChild = {
        pid: undefined, exited: false, send: () => undefined, onMessage: () => undefined, onExit: () => undefined,
        kill: () => { kills.push(rec.game); },
      };
      return never;
    },
    fetchKeys: async () => { fetched = true; return DOC; },
    stopWaitMs: 10, killWaitMs: 10,
  });
  live.push(sup);
  const port: LinkPort = { send: (text: string) => { sent.push(JSON.parse(text) as Record<string, unknown>); }, close: () => undefined };
  link.opened(port);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ['https://site.test'] }));
  for (let i = 0; i < 200 && !fetched; i++) await new Promise((r) => setTimeout(r, 10));
  expect(fetched).toBe(true);
  return { link, sent, kills };
}

const refusals = (sent: Record<string, unknown>[], game: number) => sent.filter((m) => m.t === 'placeRefused' && m.game === game);

describe('XMAS-START-LIMIT: the host gives a Frostroads slot 15 s to report ready, a stock map 7 s', () => {
  it('the constants and the choice by record', () => {
    expect(SPAWN_READY_WAIT_MS_ADAPTATION).toBe(7_000);
    expect(FROSTROADS_SPAWN_READY_WAIT_MS_ADAPTATION).toBe(15_000);
    expect(spawnReadyWaitFor(record(1, 'MP2'))).toBe(7_000);
    expect(spawnReadyWaitFor(record(1, 'MP72'))).toBe(7_000);                                   // plain MP72: stock
    expect(spawnReadyWaitFor(record(1, 'MP72', { variants: [0] }))).toBe(15_000);
    expect(spawnReadyWaitFor(record(1, 'MP2', { playlist: ['MP2', 'MP72'], variants: [1] }))).toBe(15_000);
    expect(spawnReadyWaitFor(record(1, 'MP2', { playlist: ['MP2', 'MP72'], variants: [0] }))).toBe(7_000);   // a variant, not MP72's
  });

  it.each([
    ['a stock map', record(41, 'MP2'), 7_000],
    ['plain MP72', record(42, 'MP72'), 7_000],
    ['Frostroads alone', record(43, 'MP72', { variants: [0] }), 15_000],
    ['Frostroads in a play list', record(44, 'MP2', { playlist: ['MP2', 'MP72'], variants: [1] }), 15_000],
  ])('%s: not refused one millisecond before its wait, refused slow start and killed at it', async (_name, rec, wait) => {
    const { link, sent, kills } = await up();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    link.receive(msg({ t: 'place', game: rec.game, record: rec }));
    await vi.advanceTimersByTimeAsync(0);                                 // the place's awaits: the keys, the fork
    await vi.advanceTimersByTimeAsync(wait - 1);
    expect(refusals(sent, rec.game)).toEqual([]);
    expect(kills).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(refusals(sent, rec.game)).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'placeRefused', game: rec.game, reason: 'slow start' }]);
    expect(kills).toEqual([rec.game]);
  });
});
