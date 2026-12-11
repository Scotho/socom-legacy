import { beforeAll, describe, expect, it } from 'vitest';
import { parseZdb, zdbMember } from '@s2u/archive';
import { ITEM, parseAiMaps, readKitTable, zonesOfKind } from '@s2u/scene';
import { fixture } from '../../archive/test/fixtures';
import { simClipsFromBytes, simMapFromBytes } from '../../viewer/src/simMap';
import { DoorSet } from '../../viewer/src/doors';
import { ROOM_SKIP_EFFECTS_READING, WorldState } from '../../viewer/src/worldState';
import { ESCORT_ZONES_READING } from '../src/extraction';
import { DT, walkHostageRoute } from './helpers/hostageRouteWalk';

// Test adaptation: a scripted leader steers a real Walker along the disc-derived route in XZ, waiting
// when the follower is more than 100 world units behind. Both bodies use physical floor/collision;
// stored AI-cell altitude never lifts the leader onto an overlapping roof. Only the leader is scripted; the follower
// starts at its authored spawn and uses the real AI map, collision hull and production movement.
// The fixture opens unlocked doors and breaches authored access barriers before departure.
// Damage comes from the disc C4 record through SceneHealth and the authored death programs.
// Charge placement/arming and the player's approach are outside this fixture. This is cleared-route coverage, not
// evidence of door interaction, player traversability, original-game parity or rendered movement.
const weapons = fixture('RUN/ZWEAPON.ZAR');
const motion = fixture('RUN/MOTION_P.ZAR'), reader = fixture('RUN/READERC.ZAR');
const clips = motion && reader ? simClipsFromBytes(motion, reader) : null;
// Research 192 §1 / READERC.ZAR missionlist.rdr: the four EXTRACTION and three ESCORT maps.
// Extraction walks to every kind-1 zone. Escort walks to each script's staging/extraction region:
// research 175 §4 (MP52 Rescue1 @3764, MP53 @3796, MP82 @3696), held against the script's
// corner words by central/test/escort.test.ts. The tiny initial kind-1 zones need not be traversable.
// The promotion/countdown itself remains separate coverage in central/test/escort.test.ts.
// VIP physical routes are an opt-in diagnostic expansion while Guidance terrain remains unresolved
// (LATER590). Keep every row registered so normal runs report skips, never all-map acceptance.
// The committed fixtures hold RUN/MP6.ZDB, RUN/MP11.ZDB (LATER 1230: MP11's three routes on every box) and RUN/MP71.ZDB; the
// others run with the disc as the fixture root (S2U_TEST_FIXTURES).
for (const stem of ['MP6', 'MP10', 'MP11', 'MP71', 'MP52', 'MP53', 'MP82']) {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  const ai = bytes ? parseAiMaps(zdbMember(bytes, parseZdb(bytes), 'AIMAPS.MPS')) : null;
  const escortZones = ESCORT_ZONES_READING[stem]?.stage;
  const authoredTargets = ai ? (escortZones
    ? ai.maps.flatMap(sub => sub.zones).filter(zone => escortZones.includes(zone.name))
    : zonesOfKind(ai, 1).map(({ zone }) => zone)) : [];
  const targetZones = authoredTargets.length ? authoredTargets : [null]; // Missing data skips; missing regions fail.
  const vipAuditSkipped = !!escortZones && process.env.S2U_HOSTAGE_VIP_TRAVERSAL !== '1';
  const auditStatus = escortZones ? ` (VIP audit ${vipAuditSkipped ? 'skipped; enable S2U_HOSTAGE_VIP_TRAVERSAL=1' : 'enabled'}; Guidance terrain/LATER590 unresolved)` : '';
  describe.skipIf(!bytes || !weapons || !clips || vipAuditSkipped)(`${stem} physical hostage traversal (dev-disc)${auditStatus}`, () => {
    let map: ReturnType<typeof simMapFromBytes>;
    beforeAll(() => {
      map = simMapFromBytes(bytes!, `RUN/${stem}.ZDB`);
      expect(map.escortees).toHaveLength(3);
      expect(targetZones.every(Boolean), `${stem}: an authored rescue target is required`).toBe(true);
      if (escortZones) expect(authoredTargets.map(zone => zone.name).sort()).toEqual([...escortZones].sort());
      const doors = new DoorSet(map.doors ?? [], map.ground);
      const world = new WorldState(map.meta!, map.ground, map.grid);
      world.skipEffects = ROOM_SKIP_EFFECTS_READING;
      world.applyInitial(); // As Room does: raw good/broken meshes are not all active together.
      const c4 = readKitTable(weapons!).throwables!.get(ITEM.C4)!;
      // Select by authored action linkage, never by a map-specific polygon-name exception.
      const barriers = world.health.list.filter(d => d.program.sequences.some(seq => seq.ops.some(op =>
        op.op === 'executeAction' && map.meta!.actions.some(a => a.typeCode === 8 && a.valve.toLowerCase() === op.anim.toLowerCase()))));
      for (const barrier of barriers) {
        expect(world.isActive(barrier.targetPath), `${stem}: barrier starts intact`).toBe(true);
        const point = world.placeOf(barrier.targetPath);
        expect(point, `${stem}: barrier has collision geometry`).not.toBeNull();
        expect(world.health.hitAt(barrier.targetPath, { kind: 'explosion', rating: c4.record.explosionDamage,
          modifier: c4.record.damageModifier ?? 0, piercing: c4.piercing, point: point! }).died,
        `${stem}: disc C4 must trigger the authored breach program`).toBe(true);
      }
      for (let i = 0; i < (map.doors?.length ?? 0); i++) if (!doors.state(i).open) doors.use(i);
      for (let i = 0; i < 600; i++) { doors.step(DT); world.step(DT); }
      for (const barrier of barriers) expect(world.isActive(barrier.targetPath), `${stem}: breached collision is inactive`).toBe(false);
    });
    for (const startIndex of [0, 1, 2]) for (const [zoneIndex, targetZone] of targetZones.entries()) {
      it(`spawn ${startIndex + 1} physically reaches extraction zone ${zoneIndex + 1}`, () => {
        // DT-T1: the walk is ./helpers/hostageRouteWalk.ts, this loop moved there verbatim; each outcome fails with the
        // message it threw or asserted here before the move.
        const walk = walkHostageRoute({ map, stem, start: map.escortees![startIndex]!, zone: targetZone!, clips });
        expect(walk.outcome, walk.outcome === 'leaderStalled' ? `fixture leader cannot traverse authored route: ${JSON.stringify(walk.detail)}`
          : walk.outcome === 'followerStalled' ? JSON.stringify(walk.detail)
          : `exceeded bounded traversal time: ${JSON.stringify(walk.detail)}`).toBe('reached');
      // Full-route 18000-tick failures plus physical detour planning measured up to 38 seconds.
      }, 60000);
    }
  });
}
