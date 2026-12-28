/** Local development adaptation. Bind and probe the IPv4 loopback only. */
import type { ChildProcess } from 'node:child_process';

export const LOOPBACK_HOST = '127.0.0.1';

/** Either page name can reach the same listener. A browser preserves the name in its Origin. */
export function devOrigins(devPort: number): string[] {
  return [`http://localhost:${devPort}`, `http://127.0.0.1:${devPort}`];
}

export function devServerOptions(devPort: number): { port: number; strictPort: true; host: string } {
  return { port: devPort, strictPort: true, host: LOOPBACK_HOST };
}

export function devServerArgs(devPort: number): string[] {
  const o = devServerOptions(devPort);
  return ['--host', o.host, '--port', String(o.port), ...(o.strictPort ? ['--strictPort'] : [])];
}

/** Override inherited network settings for the local server. */
export function loopbackServerEnv(base: NodeJS.ProcessEnv, o: { port: number; devPort: number; dataDir: string }): NodeJS.ProcessEnv {
  return {
    ...base,
    PORT: String(o.port),
    HOST: LOOPBACK_HOST,
    TRUST_PROXY: '0',
    DATA_DIR: o.dataDir,
    ALLOWED_ORIGINS: devOrigins(o.devPort).join(','),
  };
}

export interface MatchStartWatch {
  /** Called once before printing the link. A failed or stopped child is never ready. */
  ready(): boolean;
  /** Ignore the exit that follows a requested stop. */
  disarm(): void;
}

/** Report a failed start once. After readiness, send errors to the caller's late handler. */
export function watchChildStart(child: ChildProcess | null, names: { what: string; until: string }, onFail: (line: string) => void, onLate: (line: string) => void = () => {}): MatchStartWatch {
  const { what, until } = names;
  let failed = false;
  let settled = false;
  let stopping = false;
  const fail = (line: string): void => { if (failed) return; failed = true; onFail(line); };
  const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    if (settled || stopping || child?.killed === true) return;
    fail(`${what} stopped before ${until} was ready (${code !== null ? `exit code ${code}` : `signal ${String(signal)}`})`);
  };
  child?.on('exit', onExit);
  child?.on('error', (e: Error) => {
    if (settled || stopping) onLate(`${what}: ${e.message}`);
    else fail(`${what} did not start: ${e.message}`);
  });
  return {
    ready(): boolean {
      if (failed || stopping) return false;
      settled = true;
      child?.off('exit', onExit);
      return true;
    },
    disarm(): void {
      stopping = true;
      child?.off('exit', onExit);
    },
  };
}

/** Disarm before stopping the child and allow up to waitMs for it to exit. */
export async function stopMatchServer(child: ChildProcess | null, watch: MatchStartWatch | null, waitMs = 5_000): Promise<void> {
  watch?.disarm();
  if (child === null || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((r) => { child.once('exit', () => r()); setTimeout(r, waitMs).unref(); });
  child.kill();
  await exited;
}
