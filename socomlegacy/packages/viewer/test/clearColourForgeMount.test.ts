// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scene } from 'three';
import { mountMatch, type MatchMountOptions, type MatchRenderer, type MatchWindow } from '../src/matchMount';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { pinnedMatchSocket } from '../src/connectHost';
import { blankLibraryMap, floorMesh } from '../src/forge/matchMap';
import { DEFAULT_SETTINGS } from '../src/forge/layout';
import { withLayoutEnvironment } from '../src/forge/ownEnvironment';
import { ELF_DEFAULT_FOGCOL, fogForExtent } from '../src/fog';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { liftFog } from '../src/matchCore';
import type { LoadedMap } from '../src/loadMap';
import type { GameLobbyHandOff } from '../src/gameLobbyHost';
import type { ServerEvent } from '../src/net/protocol';

/**
 * The clear colour on the actual mount, the match page against the Forge's (research 456 s6; the fresh review of
 * f7cad8ec57, SHOULD-FIX 1 and 2). The match page's clear follows the record's fog colour whatever the enable (the
 * original's, reading, pending review); a Forge mount (`forgeMount`: its Play and its lobby's match, `./forge/match`)
 * keeps the grey-100 fallback under a disabled fog, as before the rule and as the Forge's editor shows it -- the Forge
 * is an adaptation, and its Play is unchanged by the rule: with its lighting "Original" (no time of day, so no
 * `forgeLighting`) on a fog-disabled record, and with a layout whose own fog is off (`withLayoutEnvironment`).
 */

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

/** A fog-disabled record's camera (MP51's colour, 12,16,21: `clearColourDisc.devdisc.test.ts`). */
const CAMERA = { fogEnabled: false, fogNear: 200, fogFar: 4000, fogColor: [12, 16, 21] as [number, number, number], fogAltitude: false, fogTop: 0, fogBottom: 0 };
/** The same record with its fog on: a layout's own fog switches it off (forge/ownEnvironment.ts, `own.fog.on`). */
const CAMERA_ON = { ...CAMERA, fogEnabled: true };

const lifted = (c: readonly number[]): number[] => {
  const one: number[][] = [];
  liftFog(new Scene(), { enabled: true, ...fogForExtent(1200), color: [1, 1, 1], altitude: null }, DEFAULT_LIGHTING, (rgb) => one.push(rgb));
  const gain = one[0]![0]!;
  return [0, 1, 2].map((i) => Math.min(255, c[i]! * gain));
};

/** Mounts `map` with `extra`; every clear the renderer was asked for, after the world is placed. */
async function clearsOf(map: LoadedMap, extra: Partial<MatchMountOptions>): Promise<number[][]> {
  const socket = { binaryType: '', readyState: 1, send() {}, close() {} } as unknown as WebSocketLike;
  const idle: NetWalk = { setNetTap() {}, respawn: () => false, nudge() {}, setLocked() {} };
  const client = new NetClient({ url: 'loopback:', map: 'MP2', name: 'fixture', socket: () => socket }, idle);
  const welcome = { type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'fixture',
    players: [], rules: 'classic', round: 1, rounds: 11, ghost: false } as unknown as ServerEvent;
  socket.onopen?.({}); socket.onmessage?.({ data: JSON.stringify(welcome) });
  const handOff: GameLobbyHandOff = { mediusWorldId: 0, gameName: 'FORGE', mission: 'MP2', lateJoiner: false, client,
    pinned: pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false),
    ticket: '', held: true, welcome: welcome as GameLobbyHandOff['welcome'], roundStart: null };
  const frames = new Map<number, FrameRequestCallback>(); let next = 0, now = 0;
  const win: MatchWindow = { requestAnimationFrame: cb => { frames.set(++next, cb); return next; }, cancelAnimationFrame: id => { frames.delete(id); },
    addEventListener() {}, removeEventListener() {}, navigator: { getGamepads: () => [] } };
  const clears: number[][] = [];
  const renderer = { backend: 'webgpu', render() {}, resize() {}, setClearColor: (rgb: number[]) => { clears.push([...rgb]); },
    renderer: { autoClear: true, getDrawingBufferSize: (v: { x: number; y: number }) => { v.x = 640; v.y = 448; return v; }, render() {} } } as unknown as MatchRenderer;
  const match = mountMatch(document.body, { client, events: [welcome], handOff, holds() {}, ...extra,
    assets: Promise.resolve({ map, clips: null }), renderer: async () => renderer, win });
  try {
    await new Promise(r => setTimeout(r, 0));
    const pending = [...frames.values()]; frames.clear(); now += 16; pending.forEach(cb => cb(now));
    expect(clears.length).toBeGreaterThan(0);
    return clears;
  } finally { match.close(); }
}

const recordMap = (camera: typeof CAMERA): LoadedMap => {
  const map = blankLibraryMap('MP2', 1200);
  map.world = [floorMesh(1200)];
  return { ...map, camera } as LoadedMap;
};

describe('the clear colour on the mount: the match page follows the record, the Forge keeps grey (research 456 s6)', () => {
  it('(c) the ordinary match on a fog-disabled record clears to the record colour', async () => {
    expect((await clearsOf(recordMap(CAMERA), {})).at(-1)).toEqual(lifted(CAMERA.fogColor));
  });

  it('(a) a Forge Play with its lighting Original (no time of day) on a fog-disabled record clears to grey 100, as before the rule', async () => {
    const clears = await clearsOf(recordMap(CAMERA), { forgeMount: true });
    expect(clears.at(-1)).toEqual(lifted(ELF_DEFAULT_FOGCOL));
    expect(clears.at(-1)).not.toEqual(lifted(CAMERA.fogColor));
  });

  it('(b) a Forge layout whose own fog is off clears to grey 100 in Play, as its editor shows it', async () => {
    const own = { ...DEFAULT_SETTINGS, fog: { on: false, near: 50, height: null } };
    const map = withLayoutEnvironment(recordMap(CAMERA_ON), own, 'map', null);
    expect(map.camera?.fogEnabled).toBe(false);
    const clears = await clearsOf(map, { forgeMount: true });
    expect(clears.at(-1)).toEqual(lifted(ELF_DEFAULT_FOGCOL));
  });
});
