import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkDisc } from '../checkDisc';
import { devServerArgs, loopbackServerEnv, stopMatchServer, watchChildStart } from '../../packages/match/src/loopbackLaunch';

// Public development tools. No session, real disc, listener or subprocess is needed.
it('prepares a local page and a direct loopback server with explicit ports', () => {
  expect(devServerArgs(5362)).toEqual(['--host', '127.0.0.1', '--port', '5362', '--strictPort']);
  const shell = { HOST: '0.0.0.0', TRUST_PROXY: '1', MAPS: 'MP2' };
  expect(loopbackServerEnv(shell, { port: 5360, devPort: 5362, dataDir: 'data' })).toEqual({
    HOST: '127.0.0.1', TRUST_PROXY: '0', MAPS: 'MP2', PORT: '5360', DATA_DIR: 'data',
    ALLOWED_ORIGINS: 'http://localhost:5362,http://127.0.0.1:5362',
  });
  expect(shell.HOST).toBe('0.0.0.0');
});

it('reports the missing disc directory before launch', () => {
  expect(checkDisc(join(import.meta.dirname, 'nonexistent-disc'), null)).toEqual({ missing: ['RUN/'], warnings: [] });
});

it('can finish without a child when setup stopped early', async () => {
  const errors: string[] = [];
  const watch = watchChildStart(null, { what: 'the server', until: 'setup' }, (line) => errors.push(line));
  await stopMatchServer(null, watch);
  expect(watch.ready()).toBe(false);
  expect(errors).toEqual([]);
});
