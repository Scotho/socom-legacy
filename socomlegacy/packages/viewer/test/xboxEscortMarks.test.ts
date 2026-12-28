// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { HELD_RIFLE, HELD_SIDEARM, type AiMaps } from '@s2u/scene';
import { floorAiMaps } from '../src/forge/floorAi';
import type { Hud } from '../src/hud';
import { FONT_TEXT_01 } from '../src/hudFont';
import { HudState } from '../src/hudState';
import type { WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { RemotePlayers } from '../src/remotePlayers';
import { packGround, type WalkMode } from '../src/walk';
import { bareMeta } from '../src/worldState';
import type { BodyRig, WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import { walkingHostages } from '../src/xboxPrototype/walkingHostages';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

/**
 * LATER 2681 (LITE-ESCORT-VIP-MARKS; lane XBOX-PERF, SIMULATION track, GUARDED: what the Lite page's compass shows). The
 * full page marks an escortee only for a local player whose team word shares a bit with the escortee's (ESCORT-VIP-MARKS,
 * `HOSTAGE_MARK_READING`, `../src/hostageMarks`: `CZSealBody::CreateCompassAnchor` 0x5434B0; `./escortVipMarks.test.ts`):
 * on ESCORT a Terrorist's compass shows no VIP. The Lite page marked them for both sides. Held here as a comparison: the
 * full page's own `NetPage.hostageMarks` against the Lite's marks, over one client and one welcome.
 * The extraction ZONES take no team test on the full page: a kind-1 zone (EXTRACTION_MARK_READING) is marked for either
 * side. An ESCORT map carries kind-1 zones from its load, so both sides see their marks there: research 175 §5.5-5.7,
 * Mixer's and Foxhunt's Safety3/4 (lines 500-501, 517-518; "Existing kind-1 Safety3/4" at 503, "the small pre-existing
 * kind-1 regions" at 522) and Guidance's Safety2, "already kind 1" (526); §8's row "Early entry into Mixer/Foxhunt small
 * kind-1 zone" (649). Its staging zones (Safety, Safety2) are kind 5, HUD_VISIBLE, until the script turns them to kind 1
 * (§4 items 1 and 3, lines 136 and 138; the two kinds named at 70), and a kind-5 zone is marked for no one.
 */

const clean: (() => void)[] = [];
afterEach(() => { for (const dispose of clean.splice(0).reverse()) dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A HudState stand-in (`./xboxTagsFeed.test.ts`'s): the RawHud's state with no submission. */
class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return { white: { width: 1, height: 1 }, [FONT_TEXT_01.texture]: { width: 256, height: 256 } }; }
}

type Seat = 'seal' | 'terrorist' | null;
const ESCORT = 3, EXTRACTION = 4;
type Mode = typeof ESCORT | typeof EXTRACTION;
const mapOf = (mode: Mode) => (mode === ESCORT ? 'MP53' : 'MP6');
/** The room's welcome. The seatless viewer's names the Terrorists: the side whose word meets no VIP, so only his role keeps his marks. */
const welcome = (seat: Seat, mode: Mode): ServerEvent => ({
  type: 'welcome', id: 1, version: 11, map: mapOf(mode), tick: 0, role: seat === null ? 'spectator' : 'player', team: seat ?? 'terrorist', queue: 0,
  name: 'Tester', players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
  phase: 'play', startTick: 1, gameType: mode,
  hostages: [240, 241, 242].map((id, i) => ({ id, name: `${mode === ESCORT ? 'VIP' : 'Hostage'}${i + 1}`, character: `mp_vip${i + 1}`, at: [100 * i, 0, 50], yaw: 0,
    alive: true, ai: 0x17, leader: null, rescuer: null, opacity: 1, unit: 17 })),
}) as unknown as ServerEvent;
/**
 * An AI map with one zone per kind given, each kind at its own corner. Kind 1, EXTRACT_ZONE: EXTRACTION's zone, and the
 * small zones an ESCORT map carries as kind 1 from its load (research 175 lines 500-501, 517-518, 526) -- at (75,75), its
 * centre cell's mark `ZONE`. Kind 5, HUD_VISIBLE: an ESCORT map's staging zone until the script turns it to kind 1 (lines
 * 136, 138) -- at (20,20), marked for no one. The names are Mixer's and Foxhunt's (498-501, 515-518); a mark reads only
 * the kind and the corner.
 */
const ZONE_OF = { 1: { name: 'Safety3', x: 75, z: 75 }, 5: { name: 'Safety', x: 20, z: 20 } } as const;
const zoned = (...kinds: (1 | 5)[]): AiMaps => {
  const ai = floorAiMaps(1000);
  for (const kind of kinds) {
    const { name, x, z } = ZONE_OF[kind];
    ai.maps[0]!.zones.push({ name, corner: { map: 0, x, z }, width: 10, height: 10, kind });
  }
  return ai;
};
const HOSTAGES = ['ret_hostage.tif@0,50', 'ret_hostage.tif@100,50', 'ret_hostage.tif@200,50'], ZONE = 'ret_extraction.tif@305,305';

/** The full page welcomed by the room (`./escortVipMarks.test.ts`'s rig), and the Lite's hostages over that page's own client. */
function both(seat: Seat, mode: Mode, ai?: AiMaps) {
  let socket: WebSocketLike | null = null;
  const walk = { setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk' } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined,
    setOpacity: () => undefined, feet: () => null, setEscortee: () => undefined, hydrateCorpse: () => undefined } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud: new TestHud() as unknown as Hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
  };
  const net = new NetPage(deps, 'ws://test/ws', mapOf(mode), 'Tester', undefined, false, 'classic');
  clean.push(() => net.close());                                  // the page's own close: no listener of it outlives the case
  const told = welcome(seat, mode);
  socket!.onopen?.({} as Event);
  socket!.onmessage?.({ data: JSON.stringify(told) } as MessageEvent);
  const lite = walkingHostages({ map: ai ? { ai } : {}, walk, client: () => net.client, targets: { bodies: () => [], feet: () => null } });
  clean.push(() => lite.dispose());
  lite.event(told);
  return { full: net.hostageMarks(ai), lite: lite.marks() };
}
const read = (marks: readonly { bitmap: string; x: number; z: number }[]) => marks.map((m) => `${m.bitmap}@${m.x},${m.z}`);

describe('LITE-ESCORT-VIP-MARKS: the Lite page\'s compass marks, the full page\'s by side and game type', () => {
  for (const [mode, seat, zones, want] of [
    [ESCORT, 'terrorist', [5], []],                                // no VIP; a staging zone (kind 5 until the script turns it) marked for no one
    [ESCORT, 'seal', [5], HOSTAGES],
    [ESCORT, 'terrorist', [1], [ZONE]],                            // a kind-1 zone has no team test: the zone alone
    [ESCORT, 'seal', [1], [...HOSTAGES, ZONE]],
    [ESCORT, 'terrorist', [1, 5], [ZONE]],                         // the disc's ESCORT load, both kinds: the kind-1 zone's mark, no VIP
    [ESCORT, 'seal', [1, 5], [...HOSTAGES, ZONE]],
    [EXTRACTION, 'terrorist', [1], [...HOSTAGES, ZONE]],
    [EXTRACTION, 'seal', [1], [...HOSTAGES, ZONE]],
    [ESCORT, null, [5], HOSTAGES],                                 // no seat, no local team word: every mark kept
    [ESCORT, null, [1, 5], [...HOSTAGES, ZONE]],
    [EXTRACTION, null, [1], [...HOSTAGES, ZONE]],
  ] as const) {
    const kinds = zones.length === 1 ? `a kind-${zones[0]} zone` : `kind-${zones.join(' and kind-')} zones`;
    it(`${mode === ESCORT ? 'ESCORT' : 'EXTRACTION'}, ${seat ?? 'no seat'}, ${kinds}: ${want.length ? want.map((m) => m.split('@')[0]!.replace('.tif', '')).join(', ') : 'no mark'}`, () => {
      const marks = both(seat, mode, zoned(...zones));
      expect(read(marks.full)).toEqual(want);                      // the full page: the comparison's other side
      expect(marks.lite).toEqual(marks.full);
    });
  }

  // MP53's load as the disc holds it (research 175 lines 515-518: Safety and Safety2 kind 5, Safety3 and Safety4 kind 1):
  // a kind-1 zone beside a kind-5 staging zone. The kind-1 zone's mark is each side's, so a Lite that cleared a
  // Terrorist's whole list would go red here.
  for (const [seat, want] of [['terrorist', [ZONE]], ['seal', [...HOSTAGES, ZONE]]] as const) {
    it(`the mounted Lite page on ESCORT, a kind-1 and a kind-5 zone: a ${seat === 'seal' ? 'SEAL\'s HUD is handed the three VIPs\' marks and the kind-1 zone\'s' : 'Terrorist\'s HUD is handed the kind-1 zone\'s mark alone, no VIP\'s'}`, () => {
      let socket!: WebSocketLike;
      vi.stubGlobal('WebSocket', class {
        readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
        onopen = null; onclose = null; onmessage = null; onerror = null;
        constructor() { socket = this as unknown as WebSocketLike; }
        send() { /* the room is not modelled */ }
        close() { this.readyState = 3; }
      });
      const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
      const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
        [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
          points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
        [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
      const identity = () => new Float32Array(new Matrix4().elements);
      const body: BodyRig = { model: 'fixture', height: 20, at: null, fittings: [],
        parts: ['skel_root', 'head', 'neck', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1,
          bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) };
      const hud = new TestHud();
      const runtime = walkingRuntime(canvas, { ground, meta: bareMeta(), doors: [], camera: null, origin: [0, 0, 0], metersPerUnit: 0.1, ai: zoned(1, 5) } as unknown as WalkingMap,
        { clips: [], table: null }, [body], { url: 'ws://fixture.invalid', map: mapOf(ESCORT), name: 'Fixture' }, hud, null, { without: { menus: true, talk: true } });
      clean.push(() => runtime.dispose());
      socket.onopen?.({});
      socket.onmessage?.({ data: JSON.stringify(welcome(seat, ESCORT)) });
      runtime.step(1 / 60, performance.now());
      expect(runtime.report().escortees.hostages).toHaveLength(3);   // the VIPs are known to the page either way
      expect(read(hud.state().model.hostageMarks ?? [])).toEqual(want);
    });
  }
});
