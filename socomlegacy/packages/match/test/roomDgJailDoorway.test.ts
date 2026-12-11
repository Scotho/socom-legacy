import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { ROOM_START_TIE_RENDER_GRID_ADAPTATION, actorToWorldDir, actorToWorldPoint, maxThrowDistance, throwAnim, throwAnimKey, throwVelocity, type SpawnSlot } from '@s2u/scene';
import { FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { groundGrid, type SimMap } from '../../viewer/src/sim';
import { loadMap } from '../../viewer/src/loadMap';
import { handOpenClear, throwClear } from '../../viewer/src/throwCommit';
import { MP6_ZDB, stage } from './throwRoomLeniencySweep';

/**
 * DG-JAIL-DOORWAY in the room (viewer `net/startLine.ts` `throwStartWalled`, `DG_JAIL_DOORWAY_OWNERS_ADAPTATION`; an
 * intentional divergence approved by the owner, OT.R170; research 256 section 5.5): a hand throw whose start has one of
 * Desert Glory's jail-doorway walls between it and the body is refused `hand through wall`, where the room took it --
 * the release clearance and the start-tie both pass a hand already inside a hollow wall (research 256 section 5.2-5.3),
 * and the grenade flew out the far face. The room's own `Room` on the MP6 fixture's polygons, staged as the leniency
 * sweep stages it (`throwRoomLeniencySweep.ts` `stage`); the throws are the ones the page's own checks let go.
 */

const FIXTURE_ROOT = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
type V3 = [number, number, number];
const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
  side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
});
const SLOTS = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
const AIM_SIN = 0.229, TOSS_POWER = 0.3;

describe.skipIf(!MP6_ZDB)(`DG-JAIL-DOORWAY: the room refuses a hand throw started in or through Desert Glory's jail-doorway walls${MP6_ZDB ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let loaded: SimMap | undefined;
  const world = async (): Promise<SimMap> => {
    if (loaded) return loaded;
    const m = await loadMap(new FsAssetSource(FIXTURE_ROOT), 'RUN/MP6.ZDB');
    const grid = groundGrid(m.ground!);
    // The wall intact, as the round has it: its rubble (`access1/whats_left`) off -- the fixture's graph holds both on.
    for (const o of grid.objects) if (o.kind === 'collision' && o.owner.flags !== undefined && o.owner.path.startsWith('worldmodel/access1/whats_left')) o.owner.flags = (o.owner.flags & ~1) >>> 0;
    return (loaded = { stem: 'MP6', name: 'MP6', ground: m.ground!, grid, spawns: null, slots: SLOTS, respawns: [], notes: [], defaultMaterial: m.grenade?.defaultMaterial ?? '' } as SimMap);
  };
  /** The standing toss the page lets go at the seat's settled pose, from its table hand and from its posed one. */
  const tosses = (w: SimMap, at: V3, yaw: number): { hand: string; from: V3; velocity: V3 }[] => {
    const snap = { feet: [...at], yaw, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 };
    expect(throwClear(w.grid, snap as never, TOSS_POWER, AIM_SIN) && handOpenClear(w.grid, snap as never, TOSS_POWER, AIM_SIN), "the page's own checks let it go").toBe(true);
    const anim = throwAnim(TOSS_POWER, AIM_SIN, 'stand', 0);
    expect(anim.clip).toBe('seal_tossgrenade');
    const posed = ROOM_START_TIE_RENDER_GRID_ADAPTATION[throwAnimKey(anim)!]![1];
    return ([['table', anim.offset], ['posed', posed]] as const).map(([hand, h]) => ({
      hand, from: actorToWorldPoint(at, yaw, h), velocity: actorToWorldDir(yaw, throwVelocity(TOSS_POWER, AIM_SIN, h as V3, maxThrowDistance('stand')).velocity),
    }));
  };

  it('pressed to the C4 wall, the standing toss the page lets go is refused `hand through wall`, from the table hand and the posed one: no grenade', async () => {
    const w = await world();
    const s = stage(w, 'stand', [1632, 50, 1270.4], 0);
    const at = s.settled();
    expect(Math.abs(at[2] - 1270.4), 'the seat stands where a body walking in comes to rest').toBeLessThan(0.5);
    for (const t of tosses(w, at, s.yaw())) {
      expect(t.from[2], `${t.hand} hand: inside the C4 wall (z 1257-1263)`).toBeLessThan(1263);
      expect(t.from[2]).toBeGreaterThan(1257);
      const r = s.send(t.from, t.velocity);
      expect([t.hand, r.taken, r.drops]).toEqual([t.hand, false, { 'throw: hand through wall': 1 }]);
    }
  }, 120_000);

  it('the same seat 42 u back, its hand in the open: the same toss is taken as before', async () => {
    const w = await world();
    const s = stage(w, 'stand', [1632, 50, 1312], 0);
    for (const t of tosses(w, s.settled(), s.yaw())) expect([t.hand, s.send(t.from, t.velocity)]).toEqual([t.hand, { taken: true, drops: null }]);
  }, 120_000);

  it("in the jail, pressed to the wall's inner face: the toss out is refused the same way", async () => {
    const w = await world();
    const s = stage(w, 'stand', [1642, 50, 1250.9], 180);
    for (const t of tosses(w, s.settled(), s.yaw())) {
      const r = s.send(t.from, t.velocity);
      expect([t.hand, r.taken, r.drops]).toEqual([t.hand, false, { 'throw: hand through wall': 1 }]);
    }
  }, 120_000);
});
