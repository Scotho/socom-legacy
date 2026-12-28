import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keygen } from '../../src/keys';

/** PSYNC-3's host starts: a real entry in a process of its own, an empty disc, an ephemeral door port and a central that is not there. */
export interface HostRun { code: number | null; out: string; lines: Record<string, unknown>[] }

/** Starts `packages/host/src/<entry>` and runs until `enough` says so of its lines (then killed by its handle) or it exits. */
export async function runHost(entry: string, o: { env?: Record<string, string>; imports?: readonly string[]; args?: readonly string[]; enough?: (lines: Record<string, unknown>[]) => boolean | Promise<boolean>; inspect?: (dir: string) => void; maxMs?: number } = {}): Promise<HostRun> {
  const dir = mkdtempSync(join(tmpdir(), 'host-start-'));
  try {
    mkdirSync(join(dir, 'RUN'));
    const key = join(dir, 'node.key');
    writeFileSync(key, `${keygen().privateKey}\n`, { mode: 0o600 });
    const child = spawn(process.execPath, ['--import', 'tsx', ...(o.imports ?? []).flatMap((f) => ['--import', pathToFileURL(f).href]), resolve(import.meta.dirname, '../../src', entry), ...(o.args ?? [])], {
      cwd: resolve(import.meta.dirname, '../../../..'), stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env['PATH'], SystemRoot: process.env['SystemRoot'] ?? process.env['SYSTEMROOT'], TEMP: process.env['TEMP'],
        CENTRAL_CONTROL_URL: 'ws://127.0.0.1:1/hosts/control', NODE_KEY_FILE: key, HOST_REGION: 'us-east', HOST_CAP: '1', SOCOM_DISC: dir,
        DOOR_PORT: '0', DOOR_HOST: '127.0.0.1', DOOR_PUBLIC_URL: 'ws://127.0.0.1:5343', OUTBOX: 'memory',
        ...Object.fromEntries(Object.entries(o.env ?? {}).map(([k, v]) => [k, v.replace('<dir>', dir)])),
      },
    });
    let out = '';
    const parse = (): Record<string, unknown>[] => out.split('\n').flatMap((l) => { try { return [JSON.parse(l) as Record<string, unknown>]; } catch { return []; } });
    let asked = false, done = false;
    const look = async (): Promise<void> => {
      if (asked || done || !o.enough) return;                               // not asked again of a process already told to end
      asked = true;
      try { if (await o.enough(parse())) { done = true; child.kill(); } } finally { asked = false; }
    };
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += String(d); void look(); });
    const late = setTimeout(() => child.kill(), o.maxMs ?? 60_000);
    const code = await new Promise<number | null>((ok) => child.once('close', ok));
    clearTimeout(late);
    o.inspect?.(dir);
    return { code, out, lines: parse() };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}
