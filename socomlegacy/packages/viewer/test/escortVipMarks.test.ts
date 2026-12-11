import { describe, expect, it } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { Hud } from '../src/hud';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import { ESCORTEE_WORD, SEAT_WORD } from '../src/reticle';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';

/**
 * ESCORT-VIP-MARKS (the bug report "Terrorist can see where hostages are on the map", The Mixer and Foxhunt;
 * `HOSTAGE_MARK_READING`): an escortee's compass mark is made only for a local player whose team word shares a bit with
 * the escortee's -- `CZSealBody::CreateCompassAnchor` (0x5434B0) kinds 4 and 5, `if (!(player->m_team & m_team))` no
 * anchor, called by the host's AI set-up and by a remote's `CRemoteCtrl::SetAiNetState` alike (the decompilation's tree,
 * `gamez/zseal/seal.cpp`, `gamez/zseal/seal_ai.cpp`). EXTRACTION's hostages (0xC0020000) meet both sides' words (SEAL
 * 0x40000001, Terrorist 0x80000100); ESCORT's VIPs (0x40020000) the SEALs' alone.
 */

function page(team: 'seal' | 'terrorist' | null, gameType: 3 | 4) {
  let socket: WebSocketLike | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined,
    setOpacity: () => undefined, feet: () => null, setEscortee: () => undefined, hydrateCorpse: () => undefined,
  } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new Hud(), clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
  };
  const map = gameType === 3 ? 'MP53' : 'MP6';
  const net = new NetPage(deps, 'ws://test/ws', map, 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  socket!.onmessage?.({ data: JSON.stringify({
    type: 'welcome', id: 1, version: 11, map, tick: 0, role: team === null ? 'spectator' : 'player', team: team ?? 'seal', queue: 0,
    name: 'Tester', players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
    gameType,
    hostages: [240, 241, 242].map((id, i) => ({
      id, name: gameType === 3 ? `VIP${i + 1}` : `Hostage${i + 1}`, character: `mp_vip${i + 1}`, at: [100 * i, 0, 50], yaw: 0,
      alive: true, ai: 0x17, leader: null, rescuer: null, opacity: 1, unit: 17,
    })),
  }) } as MessageEvent);
  return (): string[] => net.hostageMarks(undefined).map((m) => `${m.bitmap}@${m.x},${m.z}`);
}

const ALL = ['ret_hostage.tif@0,50', 'ret_hostage.tif@100,50', 'ret_hostage.tif@200,50'];

describe('ESCORT-VIP-MARKS: who sees an escortee on the compass (CreateCompassAnchor\'s team test)', () => {
  it('the words: a hostage meets both sides, a VIP the SEALs alone', () => {
    expect(SEAT_WORD.seal & ESCORTEE_WORD.hostage).not.toBe(0);
    expect(SEAT_WORD.terrorist & ESCORTEE_WORD.hostage).not.toBe(0);
    expect(SEAT_WORD.seal & ESCORTEE_WORD.vip).not.toBe(0);
    expect(SEAT_WORD.terrorist & ESCORTEE_WORD.vip).toBe(0);
  });

  it("ESCORT (The Mixer, Foxhunt, Guidance): a SEAL's compass shows the three VIPs, a Terrorist's none", () => {
    expect(page('seal', 3)()).toEqual(ALL);
    expect(page('terrorist', 3)()).toEqual([]);
  });

  it("EXTRACTION: both sides' compasses show the hostages, as before", () => {
    expect(page('seal', 4)()).toEqual(ALL);
    expect(page('terrorist', 4)()).toEqual(ALL);
  });

  // The test is the LOCAL player's team word against the escortee's: a page with no seat of its own (role 'spectator', a
  // replay) has no local player, so no team test applies -- the port's own view keeps every escortee's mark (its compass
  // is hidden by SPECTATOR_HIDES anyway; a replay's shows EXTRACTION's hostages, `netPageClock.test.ts`). A seated player
  // who is dead keeps role 'player' and his team: the test above applies to him.
  it('a page with no seat (spectator role, replay) has no local team word: no team test, every escortee marked', () => {
    expect(page(null, 3)()).toEqual(ALL);
    expect(page(null, 4)()).toEqual(ALL);
  });
});
