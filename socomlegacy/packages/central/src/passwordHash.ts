import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { argon2id, argon2Verify } from 'hash-wasm';

/**
 * The password hash off the game's thread (an unpublished note; SVC-23c; HARD-FLOOD-2 under OT.R26). The
 * argon2id hash and its parameters are SVC-03's (R7); what changes here is only where it runs and how many may wait. A
 * server policy with no original: the console's passwords were checked on Sony's servers, unobservable (research 155 §9).
 *
 * - **Where**: hash-wasm's argon2id on a worker thread (`hashWorker.ts`, bundled beside `server.mjs` as
 *   `hashWorker.mjs` by `deploy/Dockerfile`), so a burst of logins never blocks the event loop that ticks the rooms.
 *   Not the runtime's own `crypto.argon2` (Node 24.7 and later): measured on Node 24.13, its asynchronous call still
 *   spends about half of each hash on the calling thread (some 20 ms of 40 at these parameters), and the deploy's Node 22
 *   has none. Where no worker file is found the hash runs on the calling thread as before this task -- one at a time,
 *   the event loop let through between two -- and `main.ts` warns at start (`hashWorkerPath`). A worker that crashes is
 *   logged by its error class and started again for the next job, up to HASH_WORKER_RESTARTS a minute; its job, and any
 *   job while a thread waits out that backoff, runs on the calling thread.
 * - **How many**: `HashQueue` runs `HASH_CONCURRENCY` at once and holds `HASH_QUEUE_DEPTH_PLACEHOLDER` waiting; one more
 *   is refused (`HashQueueFull`), which the account service answers as a refusal for load (429, LoginFailed or
 *   RegistrationFailed), never as a wrong password.
 * - **The string**: hash-wasm's PHC string (`$argon2id$v=19$m=...,t=...,p=...$salt$hash`) on either thread.
 */

/**
 * Hashes run at once, one a worker: two threads of 19 MiB each beside the game's, so the host's other cores stay free and
 * the memory held for hashing is bounded at some 40 MiB. A server policy (no original, no D9 number).
 */
export const HASH_CONCURRENCY = 2;
/**
 * Hashes waiting past those running before one more is refused, so an honest login waits less than half a second behind a
 * burst. A stand-in under OT.R26.
 */
export const HASH_QUEUE_DEPTH_PLACEHOLDER = 32;

/**
 * The argon2id parameters (R7: "an argon2id (or scrypt) hash"; no original -- Sony's storage is unobservable): OWASP's
 * Password Storage Cheat Sheet's first argon2id line, 19 MiB, 2 passes, 1 lane, with a 16-byte salt and a 32-byte
 * output (RFC 9106 section 4's salt and tag lengths). Recorded in every hash's PHC string, so a later change re-hashes
 * at the next login without breaking an old hash. A server policy, not a game value.
 */
export const ARGON2ID_PARAMS = { memorySize: 19_456, iterations: 2, parallelism: 1, hashLength: 32, saltLength: 16 } as const;

/** A queue past its depth: the caller refuses for load. */
export class HashQueueFull extends Error {
  constructor() { super('hash queue full'); this.name = 'HashQueueFull'; }
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /** False for a wrong password or a hash this service cannot read; rejects `HashQueueFull` past the queue's depth. */
  verify(password: string, hash: string): Promise<boolean>;
}

/** At most `concurrency` jobs at once, `depth` waiting; past that, `run` rejects `HashQueueFull` without running the job. */
export class HashQueue {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly concurrency: number, private readonly depth: number) {}

  async run<T>(job: () => Promise<T>): Promise<T> {
    if (this.running >= this.concurrency) {
      if (this.waiting.length >= this.depth) throw new HashQueueFull();
      await new Promise<void>((go) => this.waiting.push(go));
    } else {
      this.running++;
    }
    try {
      return await job();
    } finally {
      const next = this.waiting.shift();
      if (next) next();                                          // the slot passes to the next waiting job
      else this.running--;
    }
  }

  /** Jobs running and waiting (tests). */
  get load(): { running: number; waiting: number } { return { running: this.running, waiting: this.waiting.length }; }
}

/**
 * The worker's file: `hashWorker.mjs` beside the deploy's bundle, else `hashWorker.ts` beside this module (development
 * and the tests, loaded by Node's type stripping or tsx); null when neither is there.
 */
export function hashWorkerPath(): string | null {
  for (const name of ['./hashWorker.mjs', './hashWorker.ts']) {
    const path = fileURLToPath(new URL(name, import.meta.url));
    if (existsSync(path)) return path;
  }
  return null;
}

type Job = { op: 'hash'; password: string; params: typeof ARGON2ID_PARAMS } | { op: 'verify'; password: string; hash: string };
interface Pending { ok: (v: string | boolean) => void; fail: (e: Error) => void }

/**
 * Restarts a hash thread may make in HASH_WORKER_BACKOFF_MS after crashes: past them the thread is left alone until the
 * window has passed since its first crash in it, and its jobs run on the calling thread meanwhile -- a worker that dies
 * at once (a broken file, a bad build) is not restarted in a loop. A server policy (HARD-FLOOD-2's review).
 */
export const HASH_WORKER_RESTARTS = 3;
/** The window HASH_WORKER_RESTARTS counts crashes in, and the backoff past it: a minute. */
export const HASH_WORKER_BACKOFF_MS = 60_000;

type HashLog = (entry: Record<string, unknown>) => void;
/** Where the shared threads log a crash: `main.ts` hands its logger (`setHashLog`); by default, one JSON line. */
let sharedLog: HashLog = (entry) => console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
/** The logger the shared threads report a crash to (`main.ts`'s). */
export function setHashLog(log: HashLog): void { sharedLog = log; }

/**
 * A worker thread taking one job at a time; it holds the process open only while a job is in flight. A crash (an error,
 * an exit) fails its jobs -- the hasher runs them inline -- is logged by its error class only, never a job's content,
 * and the next job starts a new worker, up to HASH_WORKER_RESTARTS in HASH_WORKER_BACKOFF_MS.
 */
class HashThread {
  private worker: Worker | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private crashes: number[] = [];
  private started = 0;

  constructor(private readonly path: string, private readonly log: () => HashLog, private readonly now: () => number = Date.now) {}

  /** Jobs in flight on this thread. */
  get busy(): number { return this.pending.size; }
  /** Workers started after the first (each after a crash). */
  get restarts(): number { return Math.max(0, this.started - 1); }

  /** Whether a job may go to this thread: a live worker, or a start the crash cap still allows. */
  usable(): boolean {
    if (this.worker) return true;
    const now = this.now();
    this.crashes = this.crashes.filter((t) => now - t < HASH_WORKER_BACKOFF_MS);
    return this.crashes.length < HASH_WORKER_RESTARTS;
  }

  run(job: Job): Promise<string | boolean> {
    let w: Worker;
    try {
      w = this.start();
    } catch (e) {
      this.crashed(e instanceof Error ? e.constructor.name : typeof e, null);
      return Promise.reject(e);
    }
    const id = this.nextId++;
    return new Promise((ok, fail) => {
      this.pending.set(id, { ok, fail });
      w.ref();
      w.postMessage({ id, ...job });
    });
  }

  /** Terminates the live worker, as a crash would end it (tests). */
  async kill(): Promise<void> {
    if (this.worker) await this.worker.terminate();
  }

  private crashed(error: string, code: number | null): void {
    this.crashes.push(this.now());
    this.log()({ level: 'error', msg: 'hash worker crashed', error, ...(code === null ? {} : { code }), restarts: this.restarts });
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.path);
    this.started++;
    w.unref();
    w.on('message', (m: { id: number; ok: boolean; value?: string | boolean; error?: string }) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (this.pending.size === 0) w.unref();
      if (m.ok) p.ok(m.value!);
      else p.fail(new Error(m.error ?? 'hash worker'));
    });
    let down = false;
    const end = (error: string, code: number | null): void => {
      if (down) return;                                          // an error is followed by its exit: one crash
      down = true;
      if (this.worker === w) this.worker = null;
      this.crashed(error, code);
      const e = new Error('hash worker down');
      for (const p of this.pending.values()) p.fail(e);
      this.pending.clear();
    };
    w.on('error', (e: Error) => end(e.constructor.name, null));
    w.on('exit', (code) => end('exit', code));
    this.worker = w;
    return w;
  }
}

/** On the calling thread (no worker): one at a time, the event loop let through before each (the rule before this task). */
let inlineTail: Promise<unknown> = Promise.resolve();
function inlineOneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const run = inlineTail.then(() => new Promise<void>((r) => setImmediate(r))).then(job);
  inlineTail = run.catch(() => undefined);
  return run;
}
function inline(job: Job): Promise<string | boolean> {
  if (job.op === 'hash') {
    const { memorySize, iterations, parallelism, hashLength, saltLength } = job.params;
    return inlineOneAtATime(() => argon2id({ password: job.password, salt: randomBytes(saltLength), memorySize, iterations, parallelism, hashLength, outputType: 'encoded' }));
  }
  return inlineOneAtATime(async () => {
    try { return await argon2Verify({ password: job.password, hash: job.hash }); } catch { return false; }
  });
}


/** The process's one queue and threads: every hash and check of every account service goes through them. */
const sharedQueue = new HashQueue(HASH_CONCURRENCY, HASH_QUEUE_DEPTH_PLACEHOLDER);
let sharedThreads: HashThread[] | null = null;

/** What a hasher has done (tests, and a look from a debugger): jobs on a worker, jobs inline, workers restarted. */
export interface HasherStats { worker: number; inline: number; restarts: number }

/**
 * The argon2id hasher: through `queue`, on a worker thread when `workerPath` names one (the shared threads by default),
 * else on the calling thread. A job whose worker crashes runs inline; the thread starts a new worker for a later job, up
 * to HASH_WORKER_RESTARTS in HASH_WORKER_BACKOFF_MS, and runs inline while it waits out the backoff.
 */
export function argon2Hasher(
  queue: HashQueue = sharedQueue,
  workerPath: string | null = hashWorkerPath(),
  opts: { log?: HashLog } = {},
): PasswordHasher & { stats(): HasherStats; killWorkers(): Promise<void> } {
  const log = (): HashLog => opts.log ?? sharedLog;
  const make = (path: string): HashThread[] => Array.from({ length: HASH_CONCURRENCY }, () => new HashThread(path, log));
  const threads = workerPath === null ? [] : queue === sharedQueue && opts.log === undefined ? (sharedThreads ??= make(workerPath)) : make(workerPath);
  const counts = { worker: 0, inline: 0 };
  const exec = async (job: Job): Promise<string | boolean> => {
    const live = threads.filter((t) => t.usable());
    if (live.length > 0) {
      const t = live.reduce((a, b) => (b.busy < a.busy ? b : a));   // the idlest thread: the queue keeps one free
      try {
        const v = await t.run(job);
        counts.worker++;
        return v;
      } catch {
        // the worker crashed under this job (logged by the thread): it runs inline
      }
    }
    counts.inline++;
    return inline(job);
  };
  return {
    hash: (password) => queue.run(() => exec({ op: 'hash', password, params: ARGON2ID_PARAMS }) as Promise<string>),
    verify: (password, hash) => queue.run(async () => (hash.startsWith('$argon2id$') ? exec({ op: 'verify', password, hash }) as Promise<boolean> : false)),
    stats: () => ({ ...counts, restarts: threads.reduce((n, t) => n + t.restarts, 0) }),
    killWorkers: async () => { await Promise.all(threads.map((t) => t.kill())); await new Promise((r) => setImmediate(r)); },
  };
}
