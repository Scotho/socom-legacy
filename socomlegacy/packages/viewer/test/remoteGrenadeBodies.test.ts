import { describe, expect, it, vi } from 'vitest';
import { Group, PerspectiveCamera, Scene } from 'three';
import { RemotePlayers } from '../src/remotePlayers';
import type { LoadedMap } from '../src/loadMap';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { bodyVolumes, placedVolumes, rayBodyFace, type BoneBox, type V3 } from '../src/net/hitVolumes';
import { DEFAULT_LIGHTING } from '../src/lighting';

/**
 * FIX A (LATER 1619; research 458 s3): `RemotePlayers.grenadeBodies` -- the living drawn bodies by id, as `aimDistance`
 * casts them (the drawn body, else the stance volumes), which a hand grenade's page flight bounces off
 * (`GrenadeSource.bodies`; r0004 HandleBounce `FUN_003eb0e0`, the flight's query testing characters, the DiIntersect
 * ctor D4:L201043). The same stand-ins as `remoteAim.test.ts`: the view and `Play` mocked, the page's hit bodies empty
 * (the placeholder capsules, the room's own fallback).
 */
vi.mock('../src/bodyView', () => ({ buildBody: () => ({ group: new Group(), dispose: () => {} }) }));
/** HIT-POSE: what a stand-in `Play` answers for its drawn body (`Play.drawnBody`): null (never played) by default. */
const DRAWN = vi.hoisted(() => ({ caps: null as unknown }));
vi.mock('../src/play', () => ({ Play: class {
  // These stand-ins never start a victory; stopping its empty state is inert (Play.stopVictory).
  stopVictory() {}
  drawnBody() { return DRAWN.caps; }
  setBody() {} setShadeMap() {} setFlyToggle() {} setClips() {} setAnimSet() {} setWeaponInput() {} setItem() {} setMounts() {}
  setWeapon() {} setSidearm() {} addPoseLayer() {} motionSource() { return null; } onEvent() {} frame() {}
} }));
/** The page's hit bodies (`hitBodiesOfPage`): empty by default (the placeholder capsules); a test may lay its own. */
const PAGE = vi.hoisted(() => ({ bodies: { seal: [] as unknown[], terrorist: [] as unknown[], escortees: [] as unknown[] } }));
vi.mock('../src/teamBody', () => ({
  bodyForTeam: (map: { body?: unknown }) => map.body ?? null,
  escorteeBody: (map: { body?: unknown }) => map.body ?? null,
  hitBodiesOfPage: () => PAGE.bodies,
}));
// A laid hit body carries its boxes outright (`volumes`), in place of a skeleton posed at its idles.
const IDENTITY = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
/** A hand-made bone box, body frame (x right, y up, z behind), on an identity bone. */
const box = (part: number, lo: V3, hi: V3): BoneBox => ({ part, bone: 0, box: Float32Array.of(...lo, ...hi), w: IDENTITY });
vi.mock('../src/net/hitVolumes', async (original) => ({ ...(await original<typeof import('../src/net/hitVolumes')>()), stanceVolumes: (b: { volumes: unknown }) => b.volumes }));

const state = (id: number, feet: V3, over: Partial<BodyState> = {}): BodyState => ({
  id, feet, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
  flags: BodyFlag.Alive, stance: 0, landing: 0, jumps: 0,
  ground: 0, groundForward: 0, groundRight: 0, groundCls: -1, stickSnaps: 0,
  action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
  overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon: 255, slot: 0, ...over,
});

function rig(bodies: BodyState[]) {
  const remote = new RemotePlayers(new Scene()), camera = new PerspectiveCamera();
  remote.setMap({ body: {} } as LoadedMap, DEFAULT_LIGHTING, null);
  remote.frame(1 / 60, bodies, camera);
  return { remote, frame: (b: BodyState[]) => remote.frame(1 / 60, b, camera) };
}

describe('FIX A (LATER 1619): RemotePlayers.grenadeBodies', () => {
  it('each living body by its id, on the shape aimDistance casts (the stance volumes undrawn); a dead body is none', () => {
    const { remote, frame } = rig([state(2, [0, 0, -60]), state(3, [40, 0, -30])]);
    const got = remote.grenadeBodies();
    expect(got.map((b) => b.id)).toEqual([2, 3]);
    const want = bodyVolumes([0, 0, -60], 0, 'stand', null);
    const o: V3 = [0, 15, 0], d: V3 = [0, 0, -1];
    expect(rayBodyFace(o, d, 1000, got[0]!.body)!.t).toBeCloseTo(rayBodyFace(o, d, 1000, want)!.t, 9);
    frame([state(2, [0, 0, -60]), state(3, [40, 0, -30], { flags: 0 })]);
    expect(remote.grenadeBodies().map((b) => b.id)).toEqual([2]);
  });

  it('HIT-POSE: a played copy gives its drawn body (Play.drawnBody), as aimDistance meets it', () => {
    const drawn = placedVolumes([0, 0, -60], 0, [box(1, [5, 0, -3], [9, 70, 3])]);
    DRAWN.caps = drawn;
    try {
      const { remote } = rig([state(2, [0, 0, -60])]);
      expect(remote.grenadeBodies()).toEqual([{ id: 2, body: drawn }]);
    } finally { DRAWN.caps = null; }
  });
});
