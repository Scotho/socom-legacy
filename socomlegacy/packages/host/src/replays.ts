import { isMapVariant } from '@s2u/archive/mapNames';
import { mkdirSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DiskBound, type DiskStatFs } from '../../match/src/replay/diskBound';
import { defaultBudgetSweep, REPLAYS_BUDGET_MB_OWNER, REPLAYS_KEEP_DAYS_PLACEHOLDER, type ReplayRetention } from '../../match/src/replay/files';
import { REPLAY_EXTENSION } from '../../match/src/replay/format';
import { sweep, SweepState } from '../../match/src/replay/retention';
import { REPLAYS_STREAM_IDLE_PLACEHOLDER, serveReplayFile } from '../../match/src/replay/serve';
import { REPLAY_ID_PATTERN, replayId, type ReplayResult, type ReplaySidecar } from '../../match/src/replay/sidecar';
import { NODE_REPLAYS_FS, SidecarIndex, type ReplaysReadFs, type Unread } from '../../match/src/replay/sidecarIndex';
import { parsePublicKeys, verifyReplayGrant, type VerifyKeys } from '../../match/src/ticket';
import type { DoorRequestContext } from './door';

/**
 * SA-9 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R9, SA.R21 (d), SA.R24): **the host's replays** --
 * kept on the host that played the game, under its supervisor's data directory, and fetched from its door with a grant
 * central signed. **Product track, an adaptation throughout** (OT.R27; REPLAY_ADAPTATION: a replay instrument with no
 * original): nothing a game does or records changes here -- the match processes write exactly what they wrote before
 * (`packages/match/src/main.ts`, `sweep: false`); this module reads, sweeps and serves.
 *
 * - **Where:** `<HOST_DATA_DIR>/replays` (`HOST_REPLAYS_DIR`), each match process's `REPLAYS_DIR` (`games.ts` `childEnv`).
 * - **The index:** the match package's `SidecarIndex` over it, as central's listing reads its own; a replay a host
 *   reports is a game room's with at least one account (`reportable`): a standing room's -- no accounts -- never is.
 * - **The retention:** today's rules and numbers (`../../match/src/replay/retention` `sweep`; `REPLAYS_BUDGET_MB`,
 *   `REPLAYS_KEEP_DAYS`), run by the supervisor alone -- the processes never sweep, so N sweeps never race -- once at the
 *   start and after each replay a process finishes (as today's server sweeps after each finish), never two at once. Each
 *   `.s2r` it deletes is told to `onGone` by its id (SA-9 P4 sends it to central as `replayGone`). LATER 900: unset, the
 *   budget is the owner's `REPLAYS_BUDGET_MB_OWNER` (8192 MB), bounded at each sweep by the disk's free space less
 *   `REPLAYS_DISK_MARGIN_MB_ADAPTATION` (`../../match/src/replay/diskBound`), never below `REPLAYS_DISK_FLOOR_MB_RULING`
 *   (2048, today's; R3136); a set budget always wins.
 * - **The fetch** (`replayRoute`, the door's `/replays/<id>`): `GET` with `Authorization: Bearer <grant>`, the grant
 *   checked offline (`verifyReplayGrant`): central's issuer, this host, this replay, within its life at the request's
 *   start; its account among the replay's own `accounts`. **Every refusal is 404**, as central's `/replays/<id>` (never a
 *   403, which would say the replay exists): a path not exactly `/replays/<16 hex>`, a query, a method but `GET` or the
 *   preflight, an `Origin` that is none of central's page origins (answered with no CORS header), no grant or another
 *   bearer (a login ticket, a game token), a grant forged, expired, for another host or replay or for an account not
 *   among the replay's, no key document yet, a replay swept or never here. Two answers are not refusals of the replay:
 *   the door's own request bucket (429, before any route) and the streams' cap (`HOST_REPLAY_STREAMS_ADAPTATION`, 503).
 *   The 200: the file as stored, `application/octet-stream`, its `content-length`, `cache-control: no-store`, the
 *   page's `Origin` echoed with `Vary: Origin`; never a redirect, never a credentials header. The stream is cut after
 *   `REPLAYS_STREAM_IDLE_PLACEHOLDER` with no byte moved (`serve.ts`).
 * - **MS-6: the public grant** (the match stats plan; MS.R2, the owner 2026-11-07: every replay public, down to the
 *   host's door; the spec's B4). Central's public fetch answers 302 to `/replays/<id>?grant=<grant>` -- a redirect carries
 *   no header, so the grant may come as the one query member `grant` instead of the bearer (never both). A grant whose
 *   claims say `public: true` in place of `acct` (`verifyReplayGrant`) is served **with no account and without an
 *   Origin** -- a `curl` has none, and a page's fetch redirected across origins carries `Origin: null` -- answered with
 *   the page's `Origin` echoed when it is one of central's, `*` for any other, and no CORS header when there is none.
 *   Everything else holds: the signature, the 60 s, this host, this replay, a replay here. A grant naming an account
 *   still needs one of central's page origins, as above. The hello says `publicReplays: true` (`link.ts`), so central
 *   302s here only once this verifier runs.
 */

/** The replays' directory under the supervisor's data directory (`HOST_DATA_DIR`). */
export const HOST_REPLAYS_DIR = 'replays';

/**
 * An adaptation: the replay downloads the door streams at once -- 2 an address (a page watches one replay at a time; a
 * second for a household behind one address) and 16 in all (a host's players watching their games after them). Past
 * either, 503: the page's "did not open" (SA-9b), never a 404, since the replay is there.
 */
export const HOST_REPLAY_STREAMS_ADAPTATION = { perAddress: 2, total: 16 } as const;

/**
 * An adaptation: how long the supervisor's stop waits for a sweep under way before it lets the data directory go (as
 * the match server's own bounded wait for its recordings, `REPLAYS_IDLE_LIMIT_MS`, 10 s). A sweep is one bounded pass
 * (`REPLAYS_SWEEP_CAP_PLACEHOLDER`), well inside it.
 */
export const HOST_REPLAYS_IDLE_WAIT_MS_ADAPTATION = 10_000;

/** A replay as the host reports it to central (SA.R24): the sidecar's public fields, its `accounts` and `bytes`. */
export interface HostedReplayRow {
  id: string;
  room: string;
  map: string;
  rules: string;
  startedAt: string;
  endedAt: string;
  ticks: number;
  players: { name: string; team: 'seal' | 'terrorist' | null }[];
  result?: ReplayResult;
  /** DAY-VARIANT-REPLAYS (the owner, 2026-11-25: the Day variants are first maps everywhere): the sidecar's map variant; absent for a plain map. */
  variant?: ReplaySidecar['variant'];
  /** Positive account ids only (0 is no account; a sidecar holds none below 0, `readSidecar`; no guest is reported, OT.R55). */
  accounts: number[];
  bytes: number;
}

/** Whether a sidecar is one a host reports: a game room's, with at least one positive account (SA.R24). */
export function reportable(s: ReplaySidecar): boolean {
  return s.kind === 'game' && s.accounts.some((a) => Number.isSafeInteger(a) && a > 0);
}

/** A sidecar as its row, field by field (never copied whole). */
export function rowOf(s: ReplaySidecar): HostedReplayRow {
  const r = s.result;
  return {
    id: s.id, room: s.room, map: s.map, rules: s.rules, startedAt: s.startedAt, endedAt: s.endedAt, ticks: s.ticks,
    players: s.players.map((p) => ({ name: p.name, team: p.team })),
    ...(r ? { result: { round: r.round, winner: r.winner, wins: { seal: r.wins.seal, terrorist: r.wins.terrorist }, matchOver: r.matchOver } } : {}),
    ...(isMapVariant(s.variant) ? { variant: s.variant } : {}),
    accounts: s.accounts.filter((a) => Number.isSafeInteger(a) && a > 0),
    bytes: s.bytes,
  };
}

export interface HostReplaysOptions {
  /** `<HOST_DATA_DIR>/replays`; made if missing. */
  dir: string;
  retention?: Partial<ReplayRetention>;
  log?: (line: Record<string, unknown>) => void;
  /** The ids of the replays a sweep deleted (P4: `replayGone`). */
  onGone?: (ids: string[]) => void;
  /** The index's file operations; node's unless a test counts them. */
  fs?: ReplaysReadFs;
  /** SA-39's narrow re-check, medium 1: the uid every replay served is written by (the match user, separated); absent, none checked. */
  owner?: number | undefined;
  now?: () => number;
  /** LATER 900: the disk's free space, read only for a default budget (`retention.budgetDefault`); node's unless a test fakes it. */
  statfs?: DiskStatFs | null;
}

/** The host's replay directory: its index, its retention, and its replays by id. */
export class HostReplays {
  readonly dir: string;
  readonly budgetMb: number;
  readonly keepDays: number;
  readonly files: ReplaysReadFs;
  readonly owner: number | undefined;
  private readonly index: SidecarIndex;
  private readonly state = new SweepState();
  private sweeping: Promise<void> | null = null;
  private again = false;
  /** LATER 900: a default budget's bound by the disk, asked by each sweep; null for a set budget. */
  private readonly disk: DiskBound | null;

  constructor(private readonly o: HostReplaysOptions) {
    this.dir = o.dir;
    this.budgetMb = o.retention?.budgetMb ?? REPLAYS_BUDGET_MB_OWNER;
    this.keepDays = o.retention?.keepDays ?? REPLAYS_KEEP_DAYS_PLACEHOLDER;
    // Reader B's F1: no budget handed in (no retention, or one with none) is the default too, with its bound and its spare
    this.disk = (o.retention?.budgetDefault ?? o.retention?.budgetMb === undefined)
      ? new DiskBound({ dir: o.dir, budgetMb: this.budgetMb, ...(o.statfs !== undefined ? { statfs: o.statfs } : {}), log: (msg, level) => o.log?.({ level, msg }) })
      : null;
    this.files = o.fs ?? NODE_REPLAYS_FS;
    this.owner = o.owner;
    mkdirSync(o.dir, { recursive: true });
    this.index = new SidecarIndex(this.files, o.dir, o.now);
  }

  /**
   * Every replay the host reports, newest first by its start (the inventory, SA-9 P4). The re-check's low: from a walk
   * that begins after this call (`SidecarIndex.fresh`), never one in flight that may predate a sidecar landed since (one
   * written while the link was down, untracked): else central's swap would unlist it until the next welcome.
   * A room or a sidecar whose read failed is left out and told to `unread` (`link.ts` tries it again); the directory itself
   * not read, it rejects: central takes an inventory as all the host keeps and drops the rest, so an empty one is never given.
   */
  async rows(unread?: (files: readonly Unread[]) => void): Promise<HostedReplayRow[]> {
    const read = await this.index.fresh(), found = read.found;
    const top = read.unread?.find((u) => u.path === '.');
    if (top) throw new Error(`the replays directory could not be read (${top.code})`);
    if (read.unread) unread?.(read.unread);
    return found.filter((f) => reportable(f.side)).map((f) => rowOf(f.side))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
  }

  /**
   * The replay `id` with its file, if the host keeps it and reports it; else null. The review's F3 (a): not found in the
   * walk joined -- which may have begun before its sidecar landed (a process's `replay` just told, a grant asked at once)
   * -- one fresh walk more, which begins after this ask and so after the sidecar. The index caches each directory by its
   * mtime, so the second walk of a miss costs its stats, not a reading of the sidecars.
   */
  async find(id: string): Promise<{ side: ReplaySidecar; file: string } | null> {
    if (!REPLAY_ID_PATTERN.test(id)) return null;
    const look = async (): Promise<{ side: ReplaySidecar; file: string } | null> => {
      const { found } = await this.index.all();
      const hit = found.find((f) => f.side.id === id);
      return hit && reportable(hit.side) ? hit : null;
    };
    return (await look()) ?? look();
  }

  /**
   * A sweep asked (at the start; after each finish): none running, one starts; one running, one more after it, however
   * many are asked meanwhile. Never throws: a failed sweep logs one line.
   */
  sweep(): void {
    if (this.sweeping) { this.again = true; return; }
    this.sweeping = (async () => {
      try {
        do {
          this.again = false;
          try {
            const done = await sweep(this.dir, {
              budgetMb: this.budgetMb, keepDays: this.keepDays, now: (this.o.now ?? Date.now)(), state: this.state,
              log: (line) => this.o.log?.({ level: 'info', msg: line }),
              ...(this.disk ? defaultBudgetSweep(this.disk) : {}),     // LATER 900: a default budget (R3136's floor, R3139's spare)
            });
            const ids = done.deleted.filter((rel) => rel.endsWith(REPLAY_EXTENSION)).map((rel) => replayId(rel));
            if (ids.length > 0) this.o.onGone?.(ids);
          } catch (e) {
            this.o.log?.({ level: 'warn', msg: 'replays: the sweep failed (nothing more deleted)', error: e instanceof Error ? e.message : String(e) });
          }
        } while (this.again);
      } finally {
        this.sweeping = null;
      }
    })();
  }

  /** Resolves when no sweep runs, or after `ms` (the stop's bound). */
  async idle(ms = HOST_REPLAYS_IDLE_WAIT_MS_ADAPTATION): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((ok) => { timer = setTimeout(ok, ms); });
    while (this.sweeping) {
      const ended = await Promise.race([this.sweeping.then(() => 'swept' as const), limit.then(() => 'limit' as const)]);
      if (ended === 'limit') break;
    }
    clearTimeout(timer);
  }
}

export interface ReplayRouteOptions {
  replays: HostReplays;
  /** This host's id (its node key's thumbprint): a grant must name it. */
  hostId: string;
  /** Central's issuer (`GAME_TOKEN_ISSUER`): a grant must be central's. */
  iss: string;
  /** Central's key document as the supervisor holds it now (`KeysDocument.current`), or null before the first. */
  keys: () => unknown;
  /** A refetch of the document (`KeysDocument.refresh`, at most once a window): asked once for a grant naming an unknown key. */
  refreshKeys: () => Promise<unknown>;
  now?: () => number;
  log?: (line: Record<string, unknown>) => void;
  /** `REPLAYS_STREAM_IDLE_PLACEHOLDER` unless a test shortens it. */
  idleMs?: number;
  /** `HOST_REPLAY_STREAMS_ADAPTATION` unless a test shrinks it. */
  streams?: { perAddress: number; total: number };
}

/**
 * `/replays/<id>`, exactly: the id's form on the raw path, no second segment, and no query but MS-6's one `grant` member
 * (a grant's characters: base64url and its two dots).
 */
const ROUTE = /^\/replays\/([0-9a-f]{16})(?:\?grant=([A-Za-z0-9_.-]+))?$/;

/**
 * The door's `/replays/` route (the module's doc, "The fetch"): true when the path is its own (`/replays`, `/replays/...`),
 * answered here; false for any other path (the door answers it).
 */
export function replayRoute(o: ReplayRouteOptions): (req: IncomingMessage, res: ServerResponse, ctx: DoorRequestContext) => boolean {
  const caps = o.streams ?? HOST_REPLAY_STREAMS_ADAPTATION;
  const idleMs = o.idleMs ?? REPLAYS_STREAM_IDLE_PLACEHOLDER;
  const now = o.now ?? Date.now;
  let streams = 0;
  const byAddress = new Map<string, number>();
  let parsed: { doc: unknown; keys: VerifyKeys | null } = { doc: null, keys: null };
  const keysOf = (doc: unknown): VerifyKeys | null => {
    if (doc === null || doc === undefined) return null;
    if (parsed.doc !== doc) {
      let keys: VerifyKeys | null;
      try { keys = parsePublicKeys(doc); } catch { keys = null; }
      parsed = { doc, keys };
    }
    return parsed.keys;
  };
  const log = (http: number, why?: string): void => o.log?.({ level: 'info', msg: 'door: replay', http, ...(why ? { why } : {}) });   // never the grant, the id or an account

  return (req, res, ctx) => {
    const url = req.url ?? '';
    if (url !== '/replays' && !url.startsWith('/replays/') && !url.startsWith('/replays?')) return false;
    const refuse = (why: string): void => {
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(404, { 'cache-control': 'no-store' });
      res.end();
      log(404, why);
    };
    const m = ROUTE.exec(url);
    if (!m) { refuse('path'); return true; }
    const id = m[1]!;
    const origin = req.headers.origin;
    const pageOrigin = typeof origin === 'string' && ctx.origins.has(origin);
    const cors = { 'access-control-allow-origin': String(origin), vary: 'Origin', 'cache-control': 'no-store' };
    if (req.method === 'OPTIONS') {
      if (!pageOrigin) { refuse('origin'); return true; }
      res.writeHead(204, { ...cors, 'access-control-allow-methods': 'GET', 'access-control-allow-headers': 'authorization', 'access-control-max-age': '600' });
      res.end();
      log(204);
      return true;
    }
    if (req.method !== 'GET') { refuse(pageOrigin ? 'method' : 'origin'); return true; }
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const inQuery = m[2];                                                 // MS-6: central's 302 carries the grant here
    if (bearer !== undefined && inQuery !== undefined) { refuse('two grants'); return true; }
    const grant = bearer ?? inQuery;
    // an account's grant needs a page origin (as before MS-6): refused before any key is read when neither could pass
    if (grant === undefined) { refuse(pageOrigin ? 'no grant' : 'origin'); return true; }
    const at = now();                                                     // the grant's life judged at the request's start
    const expect = { iss: o.iss, host: o.hostId, rid: id };
    void (async () => {
      let keys = keysOf(o.keys());
      let checked = keys ? verifyReplayGrant(grant, keys, at, expect) : null;
      if (checked === null || ('refused' in checked && checked.refused === 'unknown key')) {
        keys = keysOf(await o.refreshKeys());                            // a rotation not seen yet (or no document): once
        checked = keys ? verifyReplayGrant(grant, keys, at, expect) : null;
      }
      if (checked === null) { refuse('no keys'); return; }
      if ('refused' in checked) { refuse('grant'); return; }
      // MS-6: a public grant names no account and needs no Origin; an account's needs a page origin, as before
      const open = 'public' in checked;
      if (!open && !pageOrigin) { refuse('origin'); return; }
      const headers: Record<string, string> = pageOrigin ? cors : typeof origin === 'string' ? { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } : { 'cache-control': 'no-store' };
      const hit = await o.replays.find(id);
      if (!hit) { refuse('not here'); return; }
      if (!('public' in checked) && !hit.side.accounts.includes(checked.acct)) { refuse('not its account'); return; }
      if (res.destroyed) return;
      if (streams >= caps.total || (byAddress.get(ctx.address) ?? 0) >= caps.perAddress) {
        res.writeHead(503, { ...headers, 'retry-after': '5' });
        res.end();
        log(503, 'streams');
        return;
      }
      streams++;
      byAddress.set(ctx.address, (byAddress.get(ctx.address) ?? 0) + 1);
      res.once('close', () => {
        streams--;
        const n = (byAddress.get(ctx.address) ?? 1) - 1;
        if (n > 0) byAddress.set(ctx.address, n); else byAddress.delete(ctx.address);
      });
      await serveReplayFile(o.replays.files, hit.file, res, {
        headers, idleMs, ...(o.replays.owner !== undefined ? { owner: o.replays.owner } : {}),
        missing: () => refuse('swept'),
        opened: () => log(200),
        stalled: () => o.log?.({ level: 'warn', msg: 'door: replay', error: 'stalled' }),
        failed: (err) => o.log?.({ level: 'error', msg: 'door: replay', error: err.name }),
      });
    })().catch((e: unknown) => {
      if (!res.headersSent) refuse('error'); else res.destroy();
      o.log?.({ level: 'error', msg: 'door: replay', error: e instanceof Error ? e.name : 'unknown' });
    });
    return true;
  };
}
