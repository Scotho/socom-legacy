import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keygen } from '../src/keys';
import { CONTROL_PROTOCOL_VERSION, HostLink, type LinkPort } from '../src/link';
import { FORGE_ENTRY, type MatchChild } from '../src/games';
import { GAME_TOKEN_ISSUER, startLocalSupervisor, type Supervisor, type SupervisorOptions } from '../src/supervisor';
import type { DeclaredPack, DownMessage, PackRef, UpMessage } from '../../match/src/pipe';

/**
 * SA-7i P3b (the server split, SA.R14; FG.R19, FG.R20; product track, an adaptation): **the supervisor places a forge
 * lobby** -- central's forge `place` (a record naming the base, the layout's sha256 and length, the archives it reads):
 * refused `base:<STEM>` for an archive this disc does not hold; else the layout fetched from central with the node key
 * (`forgeLayout.ts`; refused `layout` when it is not taken), then the forge process forked (`FORGE_ENTRY`) and booted
 * (`bootForge`: the record, the layout, the keys, the issuer, the host's id); at its `ready` the door routes `/g/<game>`
 * and `placed { door }` is answered, its `bootFailed` (a base it could not compose) is the placement's refusal. It counts
 * in the cap as any game; it is reported as a game with no host account. Each process is a fake child the test speaks for.
 */

const RELEASE = '20261019-sa7itest';
const DOC = { keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'x', kid: 'k1', alg: 'EdDSA', use: 'sig' }], maxAge: 300 };
const LAYOUT = '{"forge":1,"base":{"kind":"map","archive":"MP2"},"pieces":[],"spawns":[]}';

const root = mkdtempSync(join(tmpdir(), 'sa7i-sup-'));
mkdirSync(join(root, 'RUN'), { recursive: true });
for (const f of ['RUN/MP2.ZDB', 'RUN/M51.ZDB', 'RUN/READERC.ZAR']) writeFileSync(join(root, f), f);
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(5);
  }
}

interface Fake extends MatchChild { got: DownMessage[]; up(m: UpMessage): void; exit(code: number): void; env: Record<string, string>; entry: string }
function fake(env: Record<string, string>, entry: string): Fake {
  const handlers: ((m: UpMessage | null) => void)[] = [];
  const exits: ((code: number | null, signal: string | null) => void)[] = [];
  const f: Fake = {
    pid: 1, exited: false, got: [], env, entry,
    send(m) { if (!f.exited) f.got.push(m); },
    onMessage(h) { handlers.push(h); },
    onExit(h) { exits.push(h); },
    kill() { f.exit(0); },
    up(m) { for (const h of handlers) h(m); },
    exit(code) { if (f.exited) return; (f as { exited: boolean }).exited = true; for (const h of exits) h(code, null); },
  };
  return f;
}

const recorder = (): LinkPort & { sent: Record<string, unknown>[] } => {
  const p = { sent: [] as Record<string, unknown>[], send(text: string) { p.sent.push(JSON.parse(text) as Record<string, unknown>); }, close() { /* the test's */ } };
  return p;
};
const msg = (o: Record<string, unknown>): string => JSON.stringify({ v: CONTROL_PROTOCOL_VERSION, ...o });
const forgeRecord = (game: number, archives = ['MP2']) => ({ game, map: archives[archives.length - 1], forge: { digest: 'd'.repeat(64), bytes: LAYOUT.length, archives } });

interface Up { sup: Supervisor; link: HostLink; p: ReturnType<typeof recorder>; fakes: Fake[]; fetched: [number, string][] }
const live: Up[] = [];
afterEach(async () => { for (const u of live.splice(0)) { for (const f of u.fakes) f.exit(0); await u.sup.stop(); } });

async function up(o: Partial<SupervisorOptions> = {}): Promise<Up> {
  const pair = keygen();
  const fakes: Fake[] = [];
  const fetched: [number, string][] = [];
  let link!: HostLink;
  const sup = await startLocalSupervisor({
    central: 'ws://127.0.0.1:1/hosts/control', privateKey: pair.privateKey, version: RELEASE, region: 'us-east', cap: 1, disc: root,
    connect: (_url, l) => { link = l; return { stop: () => l.bye() }; },
    door: { port: 0, host: '127.0.0.1', fronts: [] }, doorPublic: 'ws://127.0.0.1:5343',
    childEnv: { ...process['env'], NODE_KEY_FILE: '/never', CENTRAL_CONTROL_URL: 'ws://x', DOOR_PORT: '1' },
    spawn: (vars, record) => { const f = fake(vars, 'forge' in record ? FORGE_ENTRY : 'the match entry'); fakes.push(f); return f; },
    fetchKeys: async () => DOC,
    fetchForgeLayout: async (game, digest) => { fetched.push([game, digest]); return LAYOUT; },
    stopWaitMs: 100, killWaitMs: 100,
    ...o,
  });
  const p = recorder();
  link.opened(p);
  link.receive(msg({ t: 'challenge', nonce: 'n' }));
  link.receive(msg({ t: 'welcome', hostId: sup.hostId, name: 'FIREHUGE', region: 'us-east', release: RELEASE, digests: {}, reportMs: 5000, origins: ['https://site.test'] }));
  const u: Up = { sup, link, p, fakes, fetched };
  live.push(u);
  return u;
}
const answers = (u: Up, game: number) => u.p.sent.filter((m) => (m.t === 'placed' || m.t === 'placeRefused') && m.game === game);

describe('SA-7i P3b: the supervisor places a forge lobby', () => {
  it('fetches the layout at place\'s digest, forks the forge process, boots it whole; at its ready: the door routes it, placed { door }', async () => {
    const u = await up();
    u.link.receive(msg({ t: 'place', game: 41, record: forgeRecord(41) }));
    await until(() => u.fakes.length === 1 && u.fakes[0]!.got.length === 1);
    const f = u.fakes[0]!;
    expect(f.entry).toBe(FORGE_ENTRY);
    expect(u.fetched).toEqual([[41, 'd'.repeat(64)]]);
    expect(f.got[0]).toEqual({ t: 'bootForge', record: forgeRecord(41), layout: LAYOUT, keys: DOC, iss: GAME_TOKEN_ISSUER, host: u.sup.hostId });
    expect(f.env).not.toHaveProperty('REPLAYS_DIR');                      // a forge room records nothing (FG.R20)
    f.up({ t: 'ready', game: 41, port: 40001 });
    await until(() => answers(u, 41).length > 0);
    expect(answers(u, 41)[0]).toEqual({ v: CONTROL_PROTOCOL_VERSION, t: 'placed', game: 41, door: 'ws://127.0.0.1:5343/g/41' });
    expect(u.sup.state().games).toEqual([expect.objectContaining({ game: 41, map: 'MP2', host: null })]);
    // in the cap as any game: a second placement on a cap of one is refused full
    u.link.receive(msg({ t: 'place', game: 42, record: forgeRecord(42) }));
    await until(() => answers(u, 42).length > 0);
    expect(answers(u, 42)[0]).toMatchObject({ t: 'placeRefused', reason: 'full' });
  });

  it('an archive this disc does not hold: refused base:<STEM>, nothing fetched or forked', async () => {
    const u = await up();
    u.link.receive(msg({ t: 'place', game: 41, record: forgeRecord(41, ['M61', 'MP2']) }));
    await until(() => answers(u, 41).length > 0);
    expect(answers(u, 41)[0]).toMatchObject({ t: 'placeRefused', reason: 'base:M61' });
    expect([u.fetched, u.fakes]).toEqual([[], []]);
  });

  it('a layout not taken (central refused, or not the digest): refused layout, nothing forked', async () => {
    const u = await up({ fetchForgeLayout: async () => { throw new Error('the layout: not the digest place named'); } });
    u.link.receive(msg({ t: 'place', game: 41, record: forgeRecord(41) }));
    await until(() => answers(u, 41).length > 0);
    expect(answers(u, 41)[0]).toMatchObject({ t: 'placeRefused', reason: 'layout' });
    expect(u.fakes).toEqual([]);
  });

  it('the process\'s bootFailed base:<STEM> is the placement\'s refusal, so central reads the base', async () => {
    const u = await up();
    u.link.receive(msg({ t: 'place', game: 41, record: forgeRecord(41, ['M51']) }));
    await until(() => u.fakes.length === 1 && u.fakes[0]!.got.length === 1);
    u.fakes[0]!.up({ t: 'bootFailed', game: 41, reason: 'base:M51' });
    await until(() => answers(u, 41).length > 0);
    expect(answers(u, 41)[0]).toMatchObject({ t: 'placeRefused', reason: 'base:M51' });
  });
});

/**
 * SA-7i P5, as the review's re-check left it (central decides every placed lobby's hand-on): the supervisor relays the
 * forge's pushes and reports -- a forge process's `forgeStatus` into its game's report (`forge`: the pre-match's state,
 * each seat's account, creator and star, the hand-on pending; its players and launch in the game's own fields; no seat
 * account in the game's `seats`, a guest's negative id being no account there), its `forgeHostLeft` up the link; central's
 * `forgeKick`, `forgeLeave` and `forgeHandOn` down that game's pipe.
 */
describe('SA-7i P5: the supervisor relays the forge', () => {
  it('reports and the host gone up; kicks, LEAVEs and hand-ons down', async () => {
    const u = await up();
    u.link.receive(msg({ t: 'place', game: 41, record: forgeRecord(41) }));
    await until(() => u.fakes.length === 1 && u.fakes[0]!.got.length === 1);
    const f = u.fakes[0]!;
    f.up({ t: 'ready', game: 41, port: 40001 });
    const state = { seats: [{ id: 1, name: 'Guest-1', team: 'seal' as const, ready: false, host: false }], countdown: null, launched: false };
    const left = { seq: 3, why: 'left' as const, except: 2, seats: [{ id: 1, account: -1, name: 'Guest-1', creator: false, player: true }] };
    f.up({ t: 'forgeStatus', game: 41, players: 1, spectators: 0, launched: false, state, seats: [{ id: 1, account: -1, creator: false, hostSeat: false }], pending: left, handed: 2 });
    expect(u.sup.state().games).toEqual([{
      game: 41, map: 'MP2', rules: 'classic', round: 0, players: 1, spectators: 0, launched: false, host: null, seats: [],
      forge: { state, seats: [{ id: 1, account: -1, creator: false, hostSeat: false }], pending: left, handed: 2 },
    }]);
    f.up({ t: 'forgeHostLeft', game: 41, ...left });
    await until(() => u.p.sent.some((m) => m.t === 'forgeHostLeft'));
    expect(u.p.sent.filter((m) => m.t === 'forgeHostLeft')).toEqual([{ v: CONTROL_PROTOCOL_VERSION, t: 'forgeHostLeft', game: 41, ...left }]);
    u.link.receive(msg({ t: 'forgeKick', game: 41, req: 1, seat: 2, account: -2, own: [-1] }));
    u.link.receive(msg({ t: 'forgeLeave', game: 41 }));
    u.link.receive(msg({ t: 'forgeHandOn', game: 41, seq: 3, seat: 1, account: -1 }));
    u.link.receive(msg({ t: 'forgeActive', game: 41 }));                  // N2
    u.link.receive(msg({ t: 'forgeLock', game: 41, rev: 1, locked: true, epoch: 1 }));   // the last re-check
    await until(() => f.got.length === 6);
    expect(f.got.slice(1)).toEqual([
      { t: 'forgeKick', game: 41, req: 1, seat: 2, account: -2, own: [-1] }, { t: 'forgeLeave', game: 41 }, { t: 'forgeHandOn', game: 41, seq: 3, seat: 1, account: -1 },
      { t: 'forgeActive', game: 41 }, { t: 'forgeLock', game: 41, rev: 1, locked: true, epoch: 1 },
    ]);
  });
});

/** The last review's F2 and F1: the host's judgment of a kick and the accounts seated at a lock, up the link. */
describe("SA-7i, the last review: the supervisor relays the kick's judgment and the lock's seats", () => {
  it('forgeKicked and forgeLocked up', async () => {
    const u = await up();
    u.link.receive(msg({ t: 'place', game: 41, record: forgeRecord(41) }));
    await until(() => u.fakes.length === 1 && u.fakes[0]!.got.length === 1);
    const f = u.fakes[0]!;
    f.up({ t: 'ready', game: 41, port: 40001 });
    f.up({ t: 'forgeKicked', game: 41, req: 2, answer: 'ok', account: -2 });
    f.up({ t: 'forgeLocked', game: 41, rev: 1, seated: [-1, 7] });
    await until(() => u.p.sent.some((m) => m.t === 'forgeLocked'));
    expect(u.p.sent.filter((m) => m.t === 'forgeKicked' || m.t === 'forgeLocked')).toEqual([
      { v: CONTROL_PROTOCOL_VERSION, t: 'forgeKicked', game: 41, req: 2, answer: 'ok', account: -2 },
      { v: CONTROL_PROTOCOL_VERSION, t: 'forgeLocked', game: 41, rev: 1, seated: [-1, 7] },
    ]);
  });
});


/**
 * CMV-3 Part 4 (the community-mods plan; simulation track for process, our control link only): a placed forge record's
 * `forge` may name `packs` (the layout's needs; central emits it from CMV-5). After the archive check and BEFORE the layout
 * is fetched, the supervisor holds them against what its host declares (`SupervisorOptions.declaredPacks`; none without
 * it): absent or empty, as today; malformed (not a list, more than 64, an entry `checkPackRef` refuses), `packs:malformed`;
 * else the first need not declared exactly (id, version, hash) refuses `pack:<id>`, the whole id (up to 72 characters,
 * within the refusal's bound of 96) -- nothing fetched, nothing forked. A host with no declaration holds none, so a trusted
 * or community host never boots a match that names a pack. Pack ids and hashes invented.
 */
describe('CMV-3: the supervisor refuses a forge record naming a pack its host does not declare', () => {
  const declared = (id: string, c = 'a'): DeclaredPack => ({ id, version: '1.0.0', hash: c.repeat(64), sides: 'client', kinds: ['content'] });
  const refOf = (p: DeclaredPack): PackRef => ({ id: p.id, version: p.version, hash: p.hash });
  const LONG = `texture.${'b'.repeat(64)}`;                                 // 72 characters, the longest pack id
  const ALPHA = declared('alpha.content'), BRAVO = declared('bravo.rules', 'c'), WIDE = declared(LONG, 'd');
  /** The supervisor's option, given as a variable (the RED's commit has no such option yet). */
  const declaring = (packs: readonly DeclaredPack[]): Partial<SupervisorOptions> => ({ declaredPacks: () => packs } as unknown as Partial<SupervisorOptions>);
  const withPacks = (game: number, packs: unknown) => {
    const r = forgeRecord(game);
    return { ...r, forge: { ...r.forge, packs } };
  };
  async function refusal(u: Up, record: unknown): Promise<Record<string, unknown>> {
    u.link.receive(msg({ t: 'place', game: 41, record }));
    await until(() => answers(u, 41).length > 0);
    return answers(u, 41)[0]!;
  }

  it('a pack the host does not declare: placeRefused pack:<id>, no layout fetched, no child', async () => {
    const u = await up(declaring([ALPHA]));
    expect(await refusal(u, withPacks(41, [refOf(ALPHA), refOf(BRAVO)]))).toEqual({ v: CONTROL_PROTOCOL_VERSION, t: 'placeRefused', game: 41, reason: 'pack:bravo.rules' });
    expect([u.fetched, u.fakes]).toEqual([[], []]);
  });

  it('the same id at another hash, or another version: refused pack:<id>', async () => {
    const u = await up(declaring([ALPHA]));
    expect(await refusal(u, withPacks(41, [{ ...refOf(ALPHA), hash: 'e'.repeat(64) }]))).toMatchObject({ reason: 'pack:alpha.content' });
    expect([u.fetched, u.fakes]).toEqual([[], []]);
    const w = await up(declaring([ALPHA]));
    expect(await refusal(w, withPacks(41, [{ ...refOf(ALPHA), version: '1.0.1' }]))).toMatchObject({ reason: 'pack:alpha.content' });
  });

  it('a 72-character pack id comes through whole: pack:<id>, 77 characters', async () => {
    const u = await up(declaring([ALPHA]));
    const got = await refusal(u, withPacks(41, [refOf(WIDE)]));
    expect(got.reason).toBe(`pack:${LONG}`);
    expect(String(got.reason)).toHaveLength(77);
  });

  it('a malformed list: packs:malformed (not a list, more than 64, an entry checkPackRef refuses), nothing fetched or forked', async () => {
    for (const packs of ['alpha.content', null, Array.from({ length: 65 }, (_, i) => refOf(declared(`pack-${i}`))), [{ ...refOf(ALPHA), hash: 'zz' }], [{ ...refOf(ALPHA), sides: 'client' }]]) {
      const u = await up(declaring([ALPHA]));
      expect(await refusal(u, withPacks(41, packs)), JSON.stringify(packs).slice(0, 60)).toMatchObject({ t: 'placeRefused', reason: 'packs:malformed' });
      expect([u.fetched, u.fakes]).toEqual([[], []]);
    }
  });

  it('every pack declared: the layout fetched, the child boots, and its boot message carries packs', async () => {
    const u = await up(declaring([BRAVO, ALPHA, WIDE]));
    const record = withPacks(41, [refOf(ALPHA), refOf(WIDE)]);
    u.link.receive(msg({ t: 'place', game: 41, record }));
    await until(() => u.fakes.length === 1 && u.fakes[0]!.got.length === 1);
    expect(u.fetched).toEqual([[41, 'd'.repeat(64)]]);
    expect(u.fakes[0]!.got[0]).toEqual({ t: 'bootForge', record, layout: LAYOUT, keys: DOC, iss: GAME_TOKEN_ISSUER, host: u.sup.hostId });
  });

  it('an empty list is none: the child boots as today', async () => {
    const u = await up();
    u.link.receive(msg({ t: 'place', game: 41, record: withPacks(41, []) }));
    await until(() => u.fakes.length === 1 && u.fakes[0]!.got.length === 1);
    expect(u.fetched).toEqual([[41, 'd'.repeat(64)]]);
  });

  it('the fresh review\'s finding 2: a reader returning a non-list, or throwing, holds no pack -- refused pack:<id>, never failed', async () => {
    const readers: (() => readonly DeclaredPack[])[] = [
      () => 'alpha.content' as unknown as readonly DeclaredPack[],
      () => ({ 0: ALPHA }) as unknown as readonly DeclaredPack[],
      () => { throw new Error('the operator\'s pack directory is unreadable'); },
    ];
    for (const read of readers) {
      const u = await up({ declaredPacks: read } as unknown as Partial<SupervisorOptions>);
      expect(await refusal(u, withPacks(41, [refOf(ALPHA)]))).toEqual({ v: CONTROL_PROTOCOL_VERSION, t: 'placeRefused', game: 41, reason: 'pack:alpha.content' });
      expect([u.fetched, u.fakes]).toEqual([[], []]);
    }
  });

  it('a host with no declaration function and a record naming one pack: refused pack:<id> -- a trusted or community host never boots it', async () => {
    for (const tier of [undefined, 'community'] as const) {
      const u = await up(tier ? { tier } : {});
      expect(await refusal(u, withPacks(41, [refOf(ALPHA)]))).toMatchObject({ t: 'placeRefused', reason: 'pack:alpha.content' });
      expect([u.fetched, u.fakes]).toEqual([[], []]);
    }
  });
});
