import { PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ, type EnvWire } from '../../../viewer/src/sim';
import type { ReplayFs } from '../../src/replay/files';
import { REPLAY_FORMAT_VERSION, type ReplayHeader } from '../../src/replay/format';
import { MB } from '../../src/replay/retention';
import { replayId, type ReplaySidecar } from '../../src/replay/sidecar';

/**
 * LATER 900's property tests (R3136, R3139; reader B's F1): seeded stores of closed replays on an in-memory disk, swept by
 * today's sweep and by the new one -- `ReplayFiles` (match `test/replayBudgetProperty.test.ts`) and the host's
 * `HostReplays` (host `test/replaysBudgetProperty.test.ts`). Reader A's probe of ae0ebbba34 made a helper: sizes only, no
 * byte written; a store's disk has a free space its fake `statfs` answers.
 */

export const NOW = Date.UTC(2026, 11, 17, 12);
export const DAY = 86_400_000, HOUR = 3_600_000;
export const FREE_MB = [0, 1, 100, 1000, 2047, 2048, 2049, 3000, 4096, 6000, 8192, 10_000, 20_000, 100_000];
export const ENV: EnvWire = { revision: 0, epoch: 0, states: [] };
const enc = new TextEncoder();
const gone = (p: string): Error => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });

/** Reader A's generator: a linear congruential sequence from `seed`, so every run sweeps the same stores. */
export class Rng {
  constructor(private seed: number) {}
  next(): number { this.seed = (this.seed * 1103515245 + 12345) % 2147483648; return this.seed / 2147483648; }
  between(lo: number, hi: number): number { return lo + Math.floor(this.next() * (hi - lo + 1)); }
}

interface F { size: number; mtimeMs: number; data: Uint8Array }
const key = (p: string): string => p.replace(/\\/g, '/');

/** An in-memory disk under `root`: '/'-paths (a `\` read as `/`), directories implied by their files. */
export class MemDisk {
  readonly root: string;
  constructor(root: string, readonly files = new Map<string, F>(), readonly free = 0) { this.root = key(root); }
  clone(): MemDisk { return new MemDisk(this.root, new Map([...this.files].map(([k, f]) => [k, { ...f }])), this.free); }
  /** A file under the root, by its path relative to it. */
  has(rel: string): boolean { return this.files.has(`${this.root}/${rel}`); }
  put(rel: string, f: F): void { this.files.set(`${this.root}/${rel}`, f); }
  get(rel: string): F | undefined { return this.files.get(`${this.root}/${rel}`); }
  private file(p: string): F { const f = this.files.get(key(p)); if (!f) throw gone(p); return f; }
  /** The sweep's and `ReplayFiles`' operations, as an object of functions (`ReplayFiles` spreads what it is handed). */
  fs(): ReplayFs {
    return {
      list: async (dir) => {
        const d = key(dir), out = new Map<string, boolean>();
        for (const k of this.files.keys()) {
          if (!k.startsWith(`${d}/`)) continue;
          const rest = k.slice(d.length + 1), i = rest.indexOf('/');
          out.set(i < 0 ? rest : rest.slice(0, i), i >= 0);
        }
        if (out.size === 0 && d !== this.root) throw gone(d);
        return [...out].map(([name, dir]) => ({ name, dir }));
      },
      size: async (p) => this.file(p).size,
      stat: async (p) => { const f = this.file(p); return { size: f.size, mtimeMs: f.mtimeMs }; },
      readFile: async (p) => this.file(p).data,
      unlink: async (p) => { this.file(p); this.files.delete(key(p)); },
      rmdirSync: (p) => {
        const d = key(p);
        if ([...this.files.keys()].some((k) => k.startsWith(`${d}/`))) throw Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' });
      },
      mkdir: async () => undefined,
      appendFile: async (p, data) => {
        const k = key(p), f = this.files.get(k);
        this.files.set(k, { size: (f?.size ?? 0) + data.byteLength, mtimeMs: Date.now(), data: new Uint8Array(0) });
      },
      existsSync: (p) => this.files.has(key(p)),
      writeFile: async (p, data) => { this.files.set(key(p), { size: data.byteLength, mtimeMs: Date.now(), data }); },
      rename: async (from, to) => { const f = this.file(from); this.files.delete(key(from)); this.files.set(key(to), f); },
      statfs: async () => ({ bavail: Math.floor(this.free / 4096), bsize: 4096 }),
    };
  }
  /** Whether a closed replay here is larger than `mb`. */
  holdsOver(mb: number): boolean { return [...this.files].some(([k, f]) => k.endsWith('.s2r') && f.size > mb * MB); }
}

export type Kind = 'small' | 'over2048' | 'twoBudgets' | 'mixed';
export const KINDS: Kind[] = ['small', 'over2048', 'twoBudgets', 'mixed'];

/**
 * One store under `root` of closed replays (a tenth orphans, no sidecar) and stray `.part`s of no recording (a minute old,
 * kept by every sweep; two days old, stale), its kind's sizes -- `over2048` one replay of 2049-8148 MiB, `twoBudgets`
 * about two default budgets' worth (28-36 of 380-560 MiB), `mixed` reader A's mix -- and the disk's free space.
 */
export function store(kind: Kind, rng: Rng, root: string): MemDisk {
  const freeMb = FREE_MB[rng.between(0, FREE_MB.length - 1)]! + (rng.next() < 0.5 ? rng.next() : 0);
  const disk = new MemDisk(root, new Map(), Math.floor(freeMb * MB));
  const rooms = kind === 'twoBudgets' ? 1 : rng.between(1, 3);
  const over = kind === 'over2048' ? rng.between(0, rooms - 1) : -1;
  for (let r = 0; r < rooms; r++) {
    const room = `game_MP${r}_1`;
    const n = kind === 'twoBudgets' ? rng.between(28, 36) : rng.between(0, 25);
    const bigAt = r === over ? rng.between(0, Math.max(0, n - 1)) : -1;
    for (let i = 0; i < Math.max(n, bigAt + 1); i++) {
      const rel = `${room}/s${i}.s2r`;
      const big = i === bigAt || (kind === 'mixed' && rng.next() >= 0.85);
      const size = (big ? rng.between(2049, 8148) : kind === 'twoBudgets' ? rng.between(380, 560) : rng.between(1, 400)) * MB;
      const ended = NOW - Math.floor(rng.next() * 40 * DAY);
      disk.put(rel, { size, mtimeMs: ended, data: new Uint8Array(0) });
      if (rng.next() < 0.9) {
        const at = new Date(ended).toISOString();
        const side: ReplaySidecar = {
          id: replayId(rel), room: `game/MP${r}/1`, kind: 'game', map: 'MP2', rules: 'classic', gameType: '2', startedAt: at, endedAt: at,
          ticks: 1, bytes: size, reason: 'match-over', players: [], accounts: [],
        };
        const data = enc.encode(JSON.stringify(side));
        disk.put(`${rel}.json`, { size: data.byteLength, mtimeMs: ended, data });
      }
    }
    if (rng.next() < 0.7) disk.put(`${room}/fresh.s2r.part`, { size: rng.between(0, 300) * MB, mtimeMs: NOW - 60_000, data: new Uint8Array(0) });
    if (rng.next() < 0.7) disk.put(`${room}/old.s2r.part`, { size: rng.between(0, 300) * MB, mtimeMs: NOW - 2 * DAY, data: new Uint8Array(0) });
  }
  return disk;
}

export const replayHeader = (startedAt: string): ReplayHeader => ({
  format: REPLAY_FORMAT_VERSION, protocol: PROTOCOL_VERSION, build: { commit: 'abc1234', dirty: false, branch: null, branchCreated: null },
  map: 'MP2', rules: 'classic', gameType: '2', tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ, kind: 'game', serverName: null, startedAt, session: null,
});
