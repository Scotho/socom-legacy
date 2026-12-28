import { randomBytes } from 'node:crypto';
import { parentPort } from 'node:worker_threads';
import { argon2id, argon2Verify } from 'hash-wasm';

/**
 * The password hash's worker thread (`passwordHash.ts`; an unpublished note; HARD-FLOOD-2). One job at a
 * time: `{ id, op: 'hash', password, params }` answers the PHC string, `{ id, op: 'verify', password, hash }` true or
 * false (false for a hash it cannot read). hash-wasm's argon2id runs here, never on the thread that ticks the rooms.
 * Written in erasable TypeScript only, so Node's own type stripping loads it in development and the tests; the deploy
 * bundles it beside `server.mjs` as `hashWorker.mjs` (`deploy/Dockerfile`).
 */

interface Params { memorySize: number; iterations: number; parallelism: number; hashLength: number; saltLength: number }
type Job = { id: number; op: 'hash'; password: string; params: Params } | { id: number; op: 'verify'; password: string; hash: string };

parentPort?.on('message', (job: Job) => {
  void (async () => {
    try {
      if (job.op === 'hash') {
        const { memorySize, iterations, parallelism, hashLength, saltLength } = job.params;
        const value = await argon2id({ password: job.password, salt: randomBytes(saltLength), memorySize, iterations, parallelism, hashLength, outputType: 'encoded' });
        parentPort!.postMessage({ id: job.id, ok: true, value });
      } else {
        let value = false;
        try { value = await argon2Verify({ password: job.password, hash: job.hash }); } catch { value = false; }
        parentPort!.postMessage({ id: job.id, ok: true, value });
      }
    } catch (e) {
      parentPort!.postMessage({ id: job.id, ok: false, error: e instanceof Error ? e.name : 'unknown' });
    }
  })();
});
