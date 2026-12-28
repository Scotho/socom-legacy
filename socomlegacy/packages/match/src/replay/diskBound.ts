import * as fsp from 'node:fs/promises';
import { MB } from './retention';

/**
 * LATER 900 (product track, a deploy default; REPLAY_ADAPTATION, `./format`: a replay instrument with no original in
 * SOCOM II, so nothing here is read from the disc or the decompilation and nothing changes a game value or behaviour):
 * **the default budget bounded by the disk.** The owner's default (`REPLAYS_BUDGET_MB_OWNER`, 8192 MB, `./files`) is
 * sized for our own hosts; a community's box may be small, so when `REPLAYS_BUDGET_MB` is unset -- and only then: a set
 * budget always wins, however large, and is never bounded -- each sweep trims to
 *
 *   min(the default, max(`REPLAYS_DISK_FLOOR_MB_RULING`,
 *       the closed replays the sweep counts + the disk's free space - `REPLAYS_DISK_MARGIN_MB_ADAPTATION`)),
 *
 * in whole megabytes (2^20 bytes). The free space is `fs.statfs`' `bavail * bsize` on the replays' directory -- what an
 * unprivileged writer may still take, the same for the store and for whatever shares its disk -- read once a sweep,
 * after its walk and before it deletes (`./retention` `sweep`'s `bound`), so the counted replays and the free space
 * describe the same moment. The formula holds while the sweep knows only part of the store (RE-8's bounded pass): what
 * it counts is on the disk, so it trims only when the free space is under the margin, and then by the shortfall. The
 * counted replays are those the trim can take: a replay W36.R7 spares (`./files` `REPLAYS_DEFAULT_SPARE_MB_RULING`, R3139:
 * larger than 2048 MB, with the budget unset) is not counted, yet its megabytes still count as used disk -- `statfs`
 * sees them, so the free space already leaves them out, and a large spared replay lowers the bound as any other file
 * does; the floor below still holds it.
 *
 * **The floor (R3136, the main controller's ruling on this work: no deletion beyond today's because somebody else filled
 * the disk -- the owner asked for more replays kept).** The bound lowers the default to 2048 MB at most, the budget
 * that runs today; with R3139's spare at today's 2048 beside it (`./files` `defaultBudgetSweep`), a default pass deletes
 * only replays today's 2048 MB pass would also delete. At the floor, the margin still short, the pass is today's
 * exactly, and the shortfall is said once as a warning: the free space, the margin, the floor.
 * A replay being written -- an open recording's `.part`, a `.s2r` awaiting its sidecar, another process's `.part` not
 * yet a day old -- is never touched by the bound, whatever the free space (the sweep's RE-8 rules, unchanged).
 *
 * The first sweep the bound lowers is said once, plainly (the budget used, the free space, the margin, the replays
 * counted), and never with the directory's path. A `statfs` that throws, is missing (a Node before 18.15), or answers
 * no size leaves the default, said once as a warning; nothing is thrown at the room, the supervisor or central.
 */

/**
 * The free space the default budget leaves on the replays' disk: 2048 MB (2 GiB). A chosen margin with no original
 * (REPLAY_ADAPTATION, product track): room for what else writes there and must not fail for the replays' sake -- the
 * host's results outbox (`deploy/RUNBOOK.md`), central's
 * stores, a release's image pull, and the containers' logs (`x-logging`: 5 files of 20 MB a container). A fixed number
 * rather than a fraction of the disk: what it keeps room for does not grow with the disk, and a large disk is never
 * bound by it (8192 MB fits long before). Nothing in the game reads it.
 */
export const REPLAYS_DISK_MARGIN_MB_ADAPTATION = 2048;

/**
 * REPLAYS_DISK_FLOOR_MB_RULING (R3136, the main controller's ruling of 2026-12-17 on LATER 900: "The free-space bound may
 * lower the 8192 default NO FURTHER THAN 2048 MB, the default that runs today, so no box ever keeps less than it does
 * now"): the least the disk's bound leaves the default budget. Its value is the retired `REPLAYS_BUDGET_MB_PLACEHOLDER`'s,
 * 2048 -- the spec's number (4.9; W36.R3; research 245 §2) that every box ran until LATER 900. Named for its own job
 * beside `./files` `REPLAYS_DEFAULT_SPARE_MB_RULING` (R3139, W36.R7's spare for the default), which holds the same value.
 * Product track; nothing in the game reads it.
 */
export const REPLAYS_DISK_FLOOR_MB_RULING = 2048;

/** What the bound reads of `fs.statfs` (a `{ bigint: true }` answer too): the blocks an unprivileged writer may take, and their size. */
export interface DiskSpace { bavail: number | bigint; bsize: number | bigint }
/** The bound's seam: node's `fs.promises.statfs`, or a test's fake. */
export type DiskStatFs = (path: string) => Promise<DiskSpace>;

/** Node's `statfs` (18.15+), or null on a Node without it. Read off the namespace, so an older Node still loads this file. */
const nodeStatfs = (fsp as { statfs?: (path: string) => Promise<DiskSpace> }).statfs;
export const NODE_DISK_STATFS: DiskStatFs | null = typeof nodeStatfs === 'function' ? (path) => nodeStatfs(path) : null;

/** The room the disk leaves, in whole MB: floor((`countedBytes` + `freeBytes` - the margin) / MB); below 0 when short. */
function roomMb(countedBytes: number, freeBytes: number, marginMb: number): number {
  return Math.floor((countedBytes + freeBytes - marginMb * MB) / MB);
}

/**
 * The budget the disk allows, in whole MB: min(`budgetMb`, max(the floor, floor((`countedBytes` + `freeBytes` - the
 * margin) / MB))) -- never above the budget it bounds, never below the floor (R3136).
 */
export function diskBoundMb(
  budgetMb: number, countedBytes: number, freeBytes: number,
  marginMb = REPLAYS_DISK_MARGIN_MB_ADAPTATION, floorMb = REPLAYS_DISK_FLOOR_MB_RULING,
): number {
  return Math.min(budgetMb, Math.max(floorMb, roomMb(countedBytes, freeBytes, marginMb)));
}

export interface DiskBoundOptions {
  /** The replays' directory, whose disk is read (never logged). */
  dir: string;
  /** The default it bounds (`REPLAYS_BUDGET_MB_OWNER`, as `replaysRetentionEnv` read an unset `REPLAYS_BUDGET_MB`). */
  budgetMb: number;
  /** One line: `info` when the bound first lowers the default; `warn` at the floor with the margin short, or when the disk cannot be read. */
  log: (line: string, level: 'info' | 'warn') => void;
  /** Absent: node's (`NODE_DISK_STATFS`); null: none (the default stands, said once). */
  statfs?: DiskStatFs | null | undefined;
  /** Absent: `REPLAYS_DISK_MARGIN_MB_ADAPTATION`. */
  marginMb?: number;
  /** Absent: `REPLAYS_DISK_FLOOR_MB_RULING`. */
  floorMb?: number;
}

/** An error's code (`ENOENT`) or its name, never its message: a message may carry the directory's path. */
function reasonOf(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code)) return code;
  return e instanceof Error && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : 'an error';
}

/**
 * One store's bound, held by `ReplayFiles` (central) or `HostReplays` (the host's supervisor); `bound` is the sweep's, for a
 * default budget (`./files` `defaultBudgetSweep`, beside R3139's spare).
 */
export class DiskBound {
  private said = false;
  private floored = false;
  private warned = false;
  private readonly statfs: DiskStatFs | null;
  private readonly marginMb: number;
  private readonly floorMb: number;

  constructor(private readonly o: DiskBoundOptions) {
    this.statfs = o.statfs === undefined ? NODE_DISK_STATFS : o.statfs;
    this.marginMb = o.marginMb ?? REPLAYS_DISK_MARGIN_MB_ADAPTATION;
    this.floorMb = Math.min(o.budgetMb, o.floorMb ?? REPLAYS_DISK_FLOOR_MB_RULING);
  }

  /** The default it bounds. */
  get budgetMb(): number { return this.o.budgetMb; }

  /** The budget this sweep trims to, given the bytes of the closed replays it counts. Never throws, never rejects. */
  readonly bound = async (countedBytes: number): Promise<number> => {
    let free: number;
    try {
      if (!this.statfs) throw Object.assign(new Error('fs.statfs is not available'), { name: 'Unavailable' });
      const s = await this.statfs(this.o.dir);
      free = Number(s.bavail) * Number(s.bsize);
      if (!Number.isFinite(free) || free < 0) throw Object.assign(new Error('not a size'), { name: 'NotASize' });
    } catch (e) {
      if (!this.warned) {
        this.warned = true;
        const why = this.statfs ? reasonOf(e) : 'fs.statfs is not available';
        this.say(`replay: retention: the disk's free space was not read (${why}): the default budget, ${this.o.budgetMb} MB, stands unbounded by the disk`, 'warn');
      }
      return this.o.budgetMb;
    }
    const room = roomMb(countedBytes, free, this.marginMb);
    const mb = diskBoundMb(this.o.budgetMb, countedBytes, free, this.marginMb, this.floorMb);
    if (room < this.floorMb) {
      // R3136: no lower than the floor; the pass is today's, and the margin's shortfall is the operator's to see
      if (!this.floored) {
        this.floored = true;
        this.say(`replay: retention: the disk is short of its margin with the default budget at its floor: ${mb} MB, no lower (${(free / MB).toFixed(1)} MB free, a margin of ${this.marginMb} MB, a floor of ${this.floorMb} MB); the sweep keeps what a ${mb} MB budget keeps`, 'warn');
      }
    } else if (mb < this.o.budgetMb && !this.said) {
      this.said = true;
      this.say(`replay: retention: the disk bounds the default budget: ${mb} MB, not ${this.o.budgetMb} MB (${(free / MB).toFixed(1)} MB free, a margin of ${this.marginMb} MB, ${(countedBytes / MB).toFixed(1)} MB of replays counted)`, 'info');
    }
    return mb;
  };

  private say(line: string, level: 'info' | 'warn'): void {
    try { this.o.log(line, level); } catch { /* the log's own trouble stays here */ }
  }
}
