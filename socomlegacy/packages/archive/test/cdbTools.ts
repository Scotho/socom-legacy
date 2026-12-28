import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import type { CdbTools } from '../src/cdb';

/** node's own inflate and hashes for the `.CDB` reader's tests. */
export const nodeCdbTools: CdbTools = {
  inflate: async (data) => { try { return new Uint8Array(inflateSync(data)); } catch { return null; } },
  sha1: async (data) => new Uint8Array(createHash('sha1').update(data).digest()),
};
