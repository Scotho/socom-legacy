import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import ts from 'typescript';
import { importWalk } from '../../match/test/helpers/importWalk';
import { entriesFor, FORGE_ENTRY, MATCH_EXEC_ARGV, STANDING_ENTRY } from '../src/games';
import { keygen } from '../src/keys';
import { HOST_REPORT_MS, type HostLink } from '../src/link';
import { PUBLIC_HOST } from '../src/publicEdition';
import { supervisorFor } from '../src/supervisor';
import { CONTROL_PROTOCOL_VERSION } from '../src/link';
import { runHost } from './helpers/hostProcess';

/**
 * PSYNC-3 (product track, a service adaptation): the public start file of the host. It is really started in a process of
 * its own, as far as its door and the central it cannot reach; the match process it forks is the public one.
 */
const SRC = resolve(import.meta.dirname, '../src');
const matchSource = (f: string): string => resolve(SRC, '../../match/src', f);
const until = async (test: () => boolean, ms = 60_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** The texts a source file holds as code: its string and template literals, never its comments. */
function literals(file: string): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false));
  return out;
}

describe('the public host', () => {
  it('publicMain.ts starts: its door listens and answers that central is not reached, and nothing it says is a fault of its own', { timeout: 120_000 }, async () => {
    let health: { status: number; body: unknown } | null = null;
    const r = await runHost('publicMain.ts', {
      enough: async (lines) => {
        const door = lines.find((x) => x['msg'] === 'door listening');
        if (!door) return false;
        const a = await fetch(`http://127.0.0.1:${door['port'] as number}/health`);
        health = { status: a.status, body: await a.json() };
        return true;
      },
    });
    // no central here: the door answers, and says so (SA-34: 503 until central welcomes the host)
    expect(health, r.out).toMatchObject({ status: 503, body: { ok: false, link: false, games: 0 } });
    expect(r.lines.filter((x) => x['level'] === 'fatal' || x['level'] === 'error')).toEqual([]);
    expect(r.out).not.toMatch(/ERR_MODULE_NOT_FOUND/);
  });

  it('a setting it needs missing: exit 2, named, no door', { timeout: 120_000 }, async () => {
    const r = await runHost('publicMain.ts', { env: { DOOR_PUBLIC_URL: '' } });
    expect(r.code).toBe(2);
    expect(r.out).toMatch(/"level":"fatal"[^\n]*DOOR_PUBLIC_URL/);
    expect(r.out).not.toContain('door listening');
  });

  it('forks the public match process, and the other entries as ours does', () => {
    expect(PUBLIC_HOST).toEqual({ name: 'public', match: '../../match/src/publicMain.ts', service: { kind: 'local' }, offersSeasonalMap: expect.any(Function) as unknown });
    // its match process has no such map: never offered, whatever files lie beside it
    expect(PUBLIC_HOST.offersSeasonalMap()).toBe(false);
    expect(Object.isFrozen(PUBLIC_HOST) && Object.isFrozen(PUBLIC_HOST.service)).toBe(true);
    expect(entriesFor(PUBLIC_HOST.match)).toMatchObject({ match: matchSource('publicMain.ts'), forge: FORGE_ENTRY, standing: STANDING_ENTRY, execArgv: MATCH_EXEC_ARGV, missing: [] });
    // the shared table names no match process of its own: it is the edition's, and none is a fallback
    const texts = literals(join(SRC, 'games.ts'));
    expect(texts.length).toBeGreaterThan(20);
    expect(texts.filter((t) => /\w*[mM]ain\.ts/.test(t))).toEqual([]);
    expect(readFileSync(join(SRC, 'supervisor.ts'), 'utf8')).toContain('entry: forge ? FORGE_ENTRY : matchEntry(),');
    const body = readFileSync(join(SRC, 'hostMain.ts'), 'utf8');
    expect(body).toContain('const forks = entriesFor(edition.match);');
    expect(body).toContain('entriesRefusal(forks)');
    const call = body.slice(body.indexOf('sup = await startSupervisor('), body.indexOf('} catch (e) {', body.indexOf('sup = await startSupervisor(')));
    expect(call).toContain('matchEntry: forks.match');
    expect(call).toContain('crossroadsXmasOffered: edition.offersSeasonalMap');
  });

  it('a placed game is run by the entry the supervisor is handed: the public one, really forked, over a map that is no map', { timeout: 120_000 }, async () => {
    const disc = mkdtempSync(join(tmpdir(), 'public-host-'));
    mkdirSync(join(disc, 'RUN'));
    for (const f of ['RUN/MP2.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(disc, f), 'no map');
    const logs: Record<string, unknown>[] = [], sent: Record<string, unknown>[] = [];
    let link!: HostLink;
    // a key that imports, as central's always does: the match process reads the document before the map
    const x = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x!;
    const release = '20261018-abc1234', v = CONTROL_PROTOCOL_VERSION;
    const start = async (entry: string, game: number): Promise<Record<string, unknown>> => {
      const sup = await supervisorFor(PUBLIC_HOST.service)({
        central: 'ws://127.0.0.1:1/hosts/control', privateKey: keygen().privateKey, version: release, region: 'us-east', cap: 1, disc, childEnv: { ...process.env },
        log: (l) => logs.push(l), connect: (_u, l) => { link = l; return { stop: () => l.bye() }; }, door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
        fetchKeys: async () => ({ keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 }),
        spawnReadyWaitMs: 60_000, matchEntry: entry,
      });
      try {
        link.opened({ send: (t) => { sent.push(JSON.parse(t) as Record<string, unknown>); }, close: () => undefined });
        link.receive(JSON.stringify({ v, t: 'challenge', nonce: 'n' }));
        link.receive(JSON.stringify({ v, t: 'welcome', hostId: sup.hostId, name: 'LOCAL', region: 'us-east', release, digests: {}, reportMs: HOST_REPORT_MS, origins: [] }));
        link.receive(JSON.stringify({ v, t: 'place', game, record: { game, map: 'MP2', rulesSet: 0, rounds: 3, roundSeconds: 60, spectatorSlots: 0, weaponRestriction: 0, maxPlayers: 8, playerSeats: 8, host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alpha', join: 0 }] } }));
        await until(() => sent.some((m) => (m['t'] === 'placed' || m['t'] === 'placeRefused') && m['game'] === game));
        return sent.find((m) => (m['t'] === 'placed' || m['t'] === 'placeRefused') && m['game'] === game)!;
      } finally { await sup.stop(); }
    };
    try {
      expect(await start(entriesFor(PUBLIC_HOST.match).match, 41), JSON.stringify(logs)).toMatchObject({ t: 'placeRefused', reason: 'map failed to load' });
      expect(logs.some((l) => l['game'] === 41 && String(l['line']).includes('the game did not start'))).toBe(true);
      // the entry handed is the one run: another file, another end
      const other = join(disc, 'other.mjs');
      writeFileSync(other, 'process.stdout.write("another entry\\n", () => process.exit(3));\n');
      expect(await start(other, 42)).toMatchObject({ t: 'placeRefused', reason: 'exited before ready' });
      await until(() => logs.some((l) => l['game'] === 42 && l['line'] === 'another entry'), 5_000);   // its last line may come after its exit
    } finally { rmSync(disc, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
  });

  it('its imports reach neither a hosted entry nor a file that chooses for it', { timeout: 60_000 }, () => {
    const w = importWalk('host/src/publicMain.ts');
    expect(w.files.size).toBeGreaterThan(30);
    expect([...w.files].filter((f) => /^(match|host|central)\/src\/(main\.ts$|hosted\/)/.test(f))).toEqual([]);
    expect([...w.files]).toEqual(expect.arrayContaining(['host/src/hostMain.ts', 'host/src/supervisor.ts', 'match/src/pipe.ts']));
    expect([...w.files]).not.toContain('match/src/crossroadsXmasFiles.ts');
    expect(readFileSync(join(SRC, 'publicMain.ts'), 'utf8')).not.toContain('process.env');
  });
});
