import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_SERVER, LOCAL_STACK_SERVER, ONLINE_CHOICES, resolveOnline } from '../src/online';
import { LOCAL_ROOMS, roomsUrl } from '../src/playersOnline';

/**
 * TRS-1 / TRS-2 (the test room's SHARED, `docs/plans/2026-10-18-test-room-shared.md`; TRS.R1, the owner, 2026-10-18,
 * amending NB.R8): Online = Shared is this site's own match service -- on a deployed page its own origin's `/ws` (which
 * the page joins through central's standing room: `/rooms`, the room pass, the host's door; SA.R14, `ROOM_DOOR_ADAPTATION`)
 * and its own `/rooms` for PLAYERS ONLINE; on a local page the local stack's central (`tools/local-stack.ts`, 5340).
 * `&mp` and `&server=` keep their precedence (TRS.R2). Was: the pinned `wss://mp.socomunzipped.com/ws` (`SHARED_SERVER`)
 * and its `/rooms`, a host with no connector since 2026-09-30 (HUMAN_TASKS O27), which this file held the deploy docs to.
 * A product-track instrument: the match it joins is unchanged.
 */

const here = dirname(fileURLToPath(import.meta.url));
const VIEWER_SRC = resolve(here, '../src');
const NIGHTLY = { protocol: 'https:', host: 'nightly.socom2legacy.com', hostname: 'nightly.socom2legacy.com' };
const LOCAL = { protocol: 'http:', host: '127.0.0.1:5342', hostname: '127.0.0.1' };
const STACK = 'ws://127.0.0.1:5340/ws';
/** Whether this edition's switch offers Shared: the public one has Off and Local. */
const SHARED = ONLINE_CHOICES.includes('shared');

describe('TRS-1/TRS-2: the resolution matrix (TRS.R2)', () => {
  it('a deployed page: Shared is its own origin /ws (Local is never offered); &mp is the same target, shown as Shared; a server= is the URL\'s', () => {
    const at = (search: string, stored: string | null) => resolveOnline(search, stored, NIGHTLY);
    expect(at('', 'shared')).toMatchObject(SHARED ? { choice: 'shared', url: 'wss://nightly.socom2legacy.com/ws', fromUrl: false } : { choice: 'off', url: null });
    expect(at('', 'local')).toMatchObject({ choice: 'off', url: null });
    expect(at('', null)).toMatchObject({ choice: 'off', url: null });
    expect(at('', 'off')).toMatchObject({ choice: 'off', url: null });
    expect(at('?mp', 'off')).toMatchObject({ choice: 'shared', url: 'wss://nightly.socom2legacy.com/ws', fromUrl: true });
    expect(at('?server=wss://play.example.com/ws', 'shared')).toMatchObject({ choice: 'url', url: 'wss://play.example.com/ws', fromUrl: true });
  });

  it('a local page: Shared is the local stack\'s central (5340); Local is the 8787 server as before; &mp is the page\'s own origin', () => {
    const at = (search: string, stored: string | null) => resolveOnline(search, stored, LOCAL);
    expect(at('', 'shared')).toMatchObject(SHARED ? { choice: 'shared', url: STACK, fromUrl: false } : { choice: 'off', url: null });
    expect(at('', 'local')).toMatchObject({ choice: 'local', url: LOCAL_SERVER, fromUrl: false });
    expect(at('', null)).toMatchObject({ choice: 'off', url: null });
    expect(at('?mp', 'off')).toMatchObject({ choice: 'url', url: 'ws://127.0.0.1:5342/ws', fromUrl: true });
    expect(at(`?server=${STACK}`, 'off')).toMatchObject({ choice: 'shared', url: STACK, fromUrl: true });
  });

  it('PLAYERS ONLINE reads the same service: a deployed page its own /rooms, a local page with Shared the stack\'s, Local the 8787 server\'s', () => {
    expect(roomsUrl('shared', undefined, false, NIGHTLY)).toBe('https://nightly.socom2legacy.com/rooms');
    expect(roomsUrl('off', undefined, false, NIGHTLY)).toBe('https://nightly.socom2legacy.com/rooms');   // the deployed page counts whatever the setting
    expect(roomsUrl('shared', undefined, true, LOCAL)).toBe('http://127.0.0.1:5340/rooms');
    expect(roomsUrl('local', undefined, true, LOCAL)).toBe(LOCAL_ROOMS);
    expect(roomsUrl('off', undefined, true, LOCAL)).toBeNull();
    expect(roomsUrl('shared', 'off', false, NIGHTLY)).toBeNull();                                       // the e2e run's VITE_S2U_ROOMS
  });
});

describe('TRS-2: the local stack the page names is the one tools/local-stack.ts starts', () => {
  it("LOCAL_STACK_SERVER's port is local-stack's server port (read as text: the tool's imports would load the server here)", () => {
    const tool = readFileSync(resolve(here, '../../../tools/local-stack.ts'), 'utf8');
    const port = /LOCAL_STACK_PORTS = \{ server: (\d+),/.exec(tool)?.[1];
    expect(port).toBeDefined();
    expect(LOCAL_STACK_SERVER).toBe(`ws://127.0.0.1:${port}/ws`);
  });
});

describe('TRS-1: the dead host is named nowhere in the page', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(n) ? [p] : [];
  });
  it('no source under packages/viewer/src names mp.socomunzipped.com', () => {
    expect(files(VIEWER_SRC).filter((f) => readFileSync(f, 'utf8').includes('mp.socomunzipped.com'))).toEqual([]);
  });
});
