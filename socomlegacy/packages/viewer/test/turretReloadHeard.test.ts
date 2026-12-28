import { describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { HELD_RIFLE, HELD_SIDEARM, readKitTable } from '@s2u/scene';
import { weaponScriptFromArchive, weaponSounds } from '@s2u/sound';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { GameAudio } from '../src/audio';
import { TESTROOM_CAPABILITIES } from '../src/matchCore';
import { matchNetDeps, type MatchNetHooks, type MatchNetParts } from '../src/matchNet';
import { mountSound, silentOut } from '../src/matchSound';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import type { RemotePlayers } from '../src/remotePlayers';
import {
  encodeCommands, loadKitSource, PROTOCOL_VERSION, simKitsFromBytes, simMapFromBytes, TICK_HZ,
  type ClientEvent, type Command, type ServerEvent,
} from '../src/sim';
import { weaponNames, type SoundData } from '../src/soundData';
import type { WalkMode } from '../src/walk';
import { Room, type Conn } from '../../match/src/room';
import { forkSimMap } from '../../match/src/server';

/**
 * TURRET-AMMO's review fold, F4 end to end (issue #284; research 215 s8, "the review's fold"): the room's `reloadSound`
 * for a mounted turret's landing (`FUN_005c2a90` D:L477483-477488: the record's `ReloadSound` at the actor, no locality
 * test) reaching another page's handling -- `NetPage`'s `reloadSound` case resolving the item by id through the shared
 * deps' `recordOf` (`./matchNet`, which takes `KitTable.turretRecords`), the sound part's hook (`./matchSound`
 * `netDeps().reloadSound`) and `GameAudio.onReload` over every WEAPON of `zweapon.rdr` (`./soundData`'s loop) -- gives
 * PKM TURRET's `.M63A_RLD`. The real room on Crossroads' fixture, the real page, the disc's records and sound names; a
 * fake socket, and the audio's `play` spied (no banks). No source of the page is changed: this pins what is there.
 */

const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP72 = fixture('RUN/MP72.ZDB'), READERC = fixture('RUN/READERC.ZAR'), ZWEAPON = fixture('RUN/ZWEAPON.ZAR');
const READY = MP72 !== null && READERC !== null && ZWEAPON !== null;
type V3 = [number, number, number];
/** Turret 1's floor behind it (another test' stand). */
const BEHIND: V3 = [600.394, 50, 1608];

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
}

/** The room's `reloadSound` to player 2 when player 1, mounted on Crossroads' PKM TURRET, lands the reload its last round armed. */
async function roomsReloadSound(): Promise<Extract<ServerEvent, { type: 'reloadSound' }>[]> {
  const kits = (await loadKitSource(new FsAssetSource(FIXTURES)))!;
  const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB', kits));
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 30 }, null, simKitsFromBytes(kits, MP72!));
  const clients = new Map<number, Client>();
  for (const id of [1, 2]) {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP72' }, `10.0.0.${id}`, {});
  }
  room.step();
  const yaws = new Map<number, number>();
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      for (const id of clients.keys()) {
        const p = room.player(id)!;
        const c: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: yaws.get(id) ?? p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      }
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  const p1 = room.player(1)!;
  p1.sim.walker.place(...BEHIND);
  p1.sim.allowSnap();
  yaws.set(1, 0);
  room.player(2)!.sim.walker.place(1700, 60, 1340);
  step(10);
  room.text(1, { type: 'mount', seq: p1.sim.seq, turret: 1 });
  step(5);
  const live = room.turretState(1) as unknown as { occupant: number | null; mags: { restore(s: { slots: readonly number[]; current: number }): void } };
  expect(live.occupant).toBe(1);
  live.mags.restore({ slots: [0, 1, 250, 0, 0, 0, 0, 0, 0, 0], current: 1 });   // the magazine in the weapon on its last round
  room.text(1, { type: 'fire', seq: p1.sim.seq, from: [0, 0, 0], dir: [0, 0, -1], eye: [0, 0, 0], aim: [0, 0, -1], weapon: 0, viewTick: room.tick } as ClientEvent);
  step(40);
  return clients.get(2)!.events.filter((e): e is Extract<ServerEvent, { type: 'reloadSound' }> => e.type === 'reloadSound');
}

/** A `NetPage` on a fake socket (`netPageRound.test.ts`' harness), its deps given. */
function page(extra: Partial<NetPageDeps>): (ev: ServerEvent) => void {
  let socket: WebSocketLike | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined, feet: () => null } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => { socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike; return socket; },
    ...extra,
  };
  new NetPage(deps, 'ws://test/ws', 'MP72', 'Watcher', undefined, false, 'respawn');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  server({
    type: 'welcome', id: 2, version: 9, map: 'MP72', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Watcher',
    players: [], rules: 'respawn', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
  } as ServerEvent);
  return server;
}

/** The shared deps' `recordOf` (`./matchNet`) over the disc's kit table (`readKitTable`: `records` and `turretRecords`). */
function recordOf(): NonNullable<NetPageDeps['recordOf']> {
  const table = readKitTable(ZWEAPON!);
  const p: MatchNetParts = {
    caps: TESTROOM_CAPABILITIES,
    walk: {} as NetPageDeps['walk'], remote: {} as NetPageDeps['remote'], hud: {} as NetPageDeps['hud'],
    fly: { setPose: () => {} },
    loadouts: { picks: () => [], type: () => 3, seated: () => null, setType: () => true, unseated: () => {}, roomAnswer: () => {} },
    firearm: {
      records: () => [] as never, roundEffects: () => {}, roundImpact: () => {}, died: () => {}, spawnKit: () => {},
      fire: { undoReload: () => true, restoreReload: () => true, refundRound: () => true },
    },
    clips: () => null,
    map: () => ({ scenicViews: [], arsenal: { table } } as never),
    side: () => 'seal',
    followTeam: () => {},
    menuOpen: () => false,
  };
  const hooks = { answered: () => {} } satisfies MatchNetHooks;
  const rest = {
    remoteGrenade: () => {}, ownProjectiles: () => true, staleThrow: () => {}, tagOwnProjectile: () => {}, detonateProjectile: () => {}, whiteOut: () => {}, sceneRound: () => {}, sceneProjectile: () => {}, sceneProjectiles: () => {},   // P2: the room's white-out
    reloadSound: () => {}, afterShotSound: () => {}, deathVoice: () => {}, hurtVoice: () => {}, ring: () => {}, roundAudio: {} as never, objective: () => null, escorteeVoice: () => {},
    taunt: () => {}, communication: () => {}, voiceFloor: () => {}, voiceFrame: () => {},
    drops: { place: () => {}, remove: () => {}, replaceAll: () => {} }, kitChanged: () => {}, hostageState: () => {},
    armory: true, armoryOpen: () => false, joined: () => {}, newRound: () => {}, abandoned: () => {}, client: null,
  } satisfies Partial<NetPageDeps>;
  return matchNetDeps(p, hooks, rest).recordOf!;
}

describe.skipIf(!READY)(`TURRET-AMMO F4: the turret's reload heard on another page, end to end${READY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("the room's reloadSound for Crossroads' PKM TURRET (205) at the landing, through NetPage's reloadSound case, matchNet's recordOf (turretRecords) and the sound part's hook, plays `.M63A_RLD` (zweapon.rdr's ReloadSound) at the occupant", async () => {
    const heard = await roomsReloadSound();
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ type: 'reloadSound', id: 1, weapon: 205 });
    const audio = new GameAudio(silentOut(), () => 0.5, { inline: false });
    const script = weaponScriptFromArchive(ZWEAPON!);
    const weapons = weaponNames(script).map((n) => weaponSounds(script, n)).filter((w) => w !== null);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    audio.setData({ archive: 'MP72', banks: [], missing: [], weapons } as unknown as SoundData);
    const play = vi.spyOn(audio, 'play').mockReturnValue(true);
    const onReload = vi.spyOn(audio, 'onReload');
    const sound = mountSound({
      audio, walk: { mode: () => 'walk' as const, drawnFeet: (): V3 => [0, 0, 0], posture: () => 'stand' as const, stance: () => 'stand' as const, grid: () => null },
      fly: { groundWish: () => ({ forward: 0, right: 0, boost: false }) }, loadouts: { type: () => 3 }, side: () => 'seal' as const,
    });
    const server = page({ recordOf: recordOf(), reloadSound: sound.netDeps().reloadSound });
    server(heard[0]!);
    expect(onReload).toHaveBeenCalledWith('PKM TURRET', heard[0]!.at);
    expect(onReload).toHaveReturnedWith('.M63A_RLD');
    expect(play).toHaveBeenCalledWith('.M63A_RLD', heard[0]!.at, 'reload');
  }, 120_000);
});
