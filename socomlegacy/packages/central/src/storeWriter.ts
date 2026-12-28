import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { parentPort, type MessagePort } from 'node:worker_threads';

/**
 * The service store's writer thread (LOAD-TEST READINESS (c); an unpublished note, SVC-23c's owed "a create's store write
 * still on the room's thread"). A server adaptation with no original: one change's rows, already worked out and validated
 * on the calling thread (`ServiceStore.commitOffThread`), written here in the store's own transaction -- the connection's
 * pragmas as the job names them (`storePragmas`), `BEGIN IMMEDIATE`, the instance and generation checked as `commit`
 * checks them, the statements run, the generation bumped, COMMIT -- so the synced commit (some 17-85 ms on a Windows
 * SSD, measured by the create burst's test under the rollback journal; under WAL since SA-11b, 4-8 ms a commit on the
 * Windows host's SSD where it was re-measured, 2026-10-19, `serviceStoreWal.test.ts`) runs beside the thread that ticks
 * the rooms, not on it. One job at a time:
 * the answer goes on the job's own port, then the job's flag is set to ANSWERED and notified (the caller waits on it,
 * async or, for a change that must follow it, blocking). Written in erasable TypeScript only, so Node's own type
 * stripping loads it in development and the tests; the deploy bundles it beside `server.mjs` as `storeWriter.mjs`
 * (`deploy/Dockerfile`).
 *
 * **The job's flag** (one Int32 the two threads share; the batch review's F1): WAITING (0) as posted; COMMITTING once
 * this thread is about to COMMIT (taken from WAITING by compare-and-swap, so the caller's CANCELLED and this thread's
 * COMMITTING never both win); ANSWERED once the answer is on the port; CANCELLED when the caller gave up waiting before
 * the COMMIT (this thread then rolls back: nothing is written); DEAD when the thread ended before its COMMIT (nothing
 * written); DEAD_COMMITTING when it ended between COMMIT and its answer (the caller reloads the file to learn what
 * landed). The thread's own exit (an uncaught throw, `process.exit`) sets DEAD or DEAD_COMMITTING and notifies, so a
 * caller blocked waiting for it wakes at once; a termination from the calling thread is marked there (`serviceStore.ts`).
 *
 * The three reads and the write of the meta table repeat `serviceStore.ts`'s `hasSchema`, `readInstance`,
 * `readGeneration` and `setMeta` (that module is not erasable TypeScript, so it cannot be loaded here):
 * `serviceStoreOffThread.test.ts` holds the two to the same answers (a stale generation and a recreated file refused).
 */

/** The flag's values, as the calling thread names them (`STORE_WRITE_FLAG`, `serviceStore.ts`) and hands them with each job. */
export interface StoreWriteFlags { WAITING: number; ANSWERED: number; DEAD: number; CANCELLED: number; COMMITTING: number; DEAD_COMMITTING: number }

/**
 * Tests only (`setStoreWriterFault`): a fault the job carries -- held before it opens the database until `release` is set (or 5 s
 * pass; 'hold-commit': held at its COMMIT, the flag COMMITTING, until the same), the thread ended by an uncaught throw
 * before its write, or ended between its COMMIT and its answer.
 */
export type StoreWriterFault = { kind: 'hold' | 'hold-commit'; release: SharedArrayBuffer } | { kind: 'crash' } | { kind: 'crash-after-commit' };

export interface StoreWriteJob {
  file: string;
  pragmas: string[];
  instance: string;
  generation: number;
  /** Registration probes from the store, asked inside BEGIN IMMEDIATE. */
  banChecks: [string, SQLInputValue[]][];
  /** Discord registration only. The writer receives a revocation bit and deadline, never session credentials. */
  admission?: { revoked: SharedArrayBuffer; expires: number };
  statements: [string, SQLInputValue[]][];
  signal: SharedArrayBuffer;
  port: MessagePort;
  flags: StoreWriteFlags;
  fault?: StoreWriterFault;
}

/** A sanction refusal reveals no row, address or reason to the caller. */
export type StoreWriteAnswer =
  | { ok: true }
  | { ok: false; banned: true }
  | { ok: false; admissionRefused: true }
  | { ok: false; cancelled: true; message: string }
  | { ok: false; stale?: string; code?: string; errcode?: number; message: string };

/** The flag of the job this thread holds, until its answer is posted. */
let current: { flag: Int32Array; flags: StoreWriteFlags } | null = null;

function write(job: StoreWriteJob, flag: Int32Array): StoreWriteAnswer | 'die' {
  const FLAG = job.flags;
  if (job.fault?.kind === 'hold') Atomics.wait(new Int32Array(job.fault.release), 0, 0, 5000);
  if (Atomics.load(flag, 0) === FLAG.CANCELLED) return { ok: false, cancelled: true, message: 'cancelled before it ran' };
  const db = new DatabaseSync(job.file);
  try {
    for (const p of job.pragmas) db.exec(p);
    db.exec('BEGIN IMMEDIATE');
    try {
      const schema = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'").get() !== undefined;
      const meta = (key: string): string | undefined => (db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined)?.value;
      if (!schema || (meta('instance') ?? '') !== job.instance || Number(meta('generation')) !== job.generation) {
        db.exec('ROLLBACK');
        return { ok: false, stale: 'the database changed under this store; reopen it', message: 'stale' };
      }
      if (job.banChecks.some(([sql, params]) => db.prepare(sql).get(...params) !== undefined)) {
        db.exec('ROLLBACK');
        return { ok: false, banned: true };
      }
      const cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
      for (const [sql, params] of job.statements) {
        let stmt = cache.get(sql);
        if (!stmt) cache.set(sql, (stmt = db.prepare(sql)));
        stmt.run(...params);
      }
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('generation', String(job.generation + 1));
      // The COMMIT is this thread's only if the caller has not given up: WAITING -> COMMITTING, never past CANCELLED.
      if (Atomics.compareExchange(flag, 0, FLAG.WAITING, FLAG.COMMITTING) !== FLAG.WAITING) {
        db.exec('ROLLBACK');
        return { ok: false, cancelled: true, message: 'cancelled before its commit' };
      }
      if (job.fault?.kind === 'hold-commit') Atomics.wait(new Int32Array(job.fault.release), 0, 0, 10_000);
      // COMMITTING protects the caller's wait. Authorization can still lapse after dispatch, right up
      // to this decision under the writer lock. A refusal must discard the account, owner and generation.
      if (job.admission && (Date.now() >= job.admission.expires || Atomics.load(new Int32Array(job.admission.revoked), 0))) {
        db.exec('ROLLBACK');
        return { ok: false, admissionRefused: true };
      }
      db.exec('COMMIT');
      if (job.fault?.kind === 'crash-after-commit') return 'die';
      return { ok: true };
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* the transaction is already gone */ }
      throw e;
    }
  } finally {
    db.close();
  }
}

// The thread's end with a job in hand wakes its caller (the review's F1): DEAD before the COMMIT, DEAD_COMMITTING after.
process.on('exit', () => {
  if (!current) return;
  const { flag, flags } = current;
  if (Atomics.compareExchange(flag, 0, flags.WAITING, flags.DEAD) === flags.COMMITTING) Atomics.store(flag, 0, flags.DEAD_COMMITTING);
  Atomics.notify(flag, 0);
});

parentPort?.on('message', (job: StoreWriteJob) => {
  const flag = new Int32Array(job.signal);
  current = { flag, flags: job.flags };
  if (job.fault?.kind === 'crash') throw new Error('store writer fault (tests): crash before the write');
  let answer: StoreWriteAnswer | 'die';
  try {
    answer = write(job, flag);
  } catch (e) {
    const err = e as { code?: unknown; errcode?: unknown; message?: unknown };
    answer = {
      ok: false, message: String(err?.message ?? e),
      ...(typeof err?.code === 'string' ? { code: err.code } : {}), ...(typeof err?.errcode === 'number' ? { errcode: err.errcode } : {}),
    };
  }
  if (answer === 'die') throw new Error('store writer fault (tests): crash after the commit');
  job.port.postMessage(answer);                                    // the caller closes the pair once it has read it
  current = null;
  Atomics.store(flag, 0, job.flags.ANSWERED);
  Atomics.notify(flag, 0);
});

// Loaded and listening: the calling thread hands jobs over only after this (a file that fails to load never gets one).
parentPort?.postMessage('ready');
