// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker, type PushedTop, type WalkInput } from '../src/mover';
import type { OtherBody } from '../src/pushApart';

/**
 * C89-1 (the third reader of R0004-GATES at 63b5b767d7; research 426 s11.2c; reading, pending review): the body push reads
 * the action ON TOP -- r0004's flag tests the top's type word `+0x534` (`FUN_00554730` D4:L456059-456064 through
 * `FUN_0057d220` D4:L478058-478065) -- and a door's `Open door` or kick, pushed by the door's program, goes on top of
 * whatever plays (`FUN_00588bc0`, D:L487256-487260; research 92 s2, "The body under the door clip"). So a SEAL rising from
 * prone (the reversed `Stand -> Prone` / `Crouch -> Prone` still running under the push, his stance word already the
 * target) who kicks a door is NOT flagged while the kick moves him: an upright teammate in the kick's path takes the
 * slide. Driven through the real `Walker.tick` with the door's push lent as the room and the page lend it
 * (`Walker.pushedOnTop`). Unit tier: a flat synthetic floor, no game data (no clip roots: the kick's root is its disc
 * travel over its length, `PUSHED_CLIPS`).
 */

const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 2000, cellsX: 4, cellsZ: 4, originX: -4000, originZ: -4000 };
const floor: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-4000, 0, 4000, 4000, 0, 4000, 4000, 0, -4000, -4000, 0, -4000]),
};
const owners: CollisionOwner[] = [{ modelName: floor.modelName, path: floor.path, first: 0, count: 1 }];
const GRID = buildGrid(params, [], [], [floor], owners);
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const TICKS = 30;

/** A prone SEAL settled on the floor. */
function prone(): Walker {
  const w = new Walker(GRID);
  w.place(0, 20, 0);
  w.stance = 'prone';
  for (let i = 0; i < 30; i++) w.tick(STILL);
  return w;
}

/** The SEAL rising to `to` (the reversed transition on top), then a door's kick pushed on top: the push lent per tick. */
function risingUnderKick(to: 'stand' | 'crouch'): { w: Walker; transition: string } {
  const w = prone();
  w.changeStance(to);
  w.tick(STILL);
  const transition = to === 'stand' ? 'standToProne' : 'crouchToProne';
  let n = 0;
  w.pushedOnTop = (): PushedTop => ({ clip: 'seal_kickopendoor', t: n++ / 60, cuttable: false });
  return { w, transition };
}

describe('C89-1: the body push reads the door\'s push on top, not the stance transition under it (reading, pending review)', () => {
  for (const to of ['stand', 'crouch'] as const) {
    it(`rising to ${to} from prone, a door's kick carries him into a standing teammate: the kick (on top) is slid, not passed through`, () => {
      // The kick's carry with no body, and the transition still under it for the whole window (the overlap).
      const free = risingUnderKick(to);
      const f0x = free.w.state.x, f0z = free.w.state.z;
      expect(free.w.action?.name, 'the reversed transition under the push').toBe(free.transition);
      expect(free.w.stance, 'the stance word already the target').toBe(to);
      for (let i = 0; i < TICKS; i++) free.w.tick(STILL);
      expect(free.w.action?.name, 'still under the push at the window\'s end').toBe(free.transition);
      const dx = free.w.state.x - f0x, dz = free.w.state.z - f0z, carry = Math.hypot(dx, dz);
      expect(carry, 'the kick carries the body').toBeGreaterThan(1.5);

      // A standing teammate 0.4 u past contact (6 + 6 or 7 + 6) along the kick's carry.
      const gate = (to === 'stand' ? 6 : 7) + 6;
      const { w } = risingUnderKick(to);
      const mate: OtherBody = { x: w.state.x + (dx / carry) * (gate + 0.4), y: w.state.y, z: w.state.z + (dz / carry) * (gate + 0.4), stance: 'stand' };
      w.bodies = () => [mate];
      for (let i = 0; i < TICKS; i++) w.tick(STILL);
      expect(w.action?.name).toBe(free.transition);
      expect(Math.hypot(w.state.x - mate.x, w.state.z - mate.z), `held at ${gate} less a tick's travel: the kick on top takes the body`).toBeGreaterThan(gate - 0.1);
    });
  }

  it('control: the same kick with the SEAL standing (no transition under it) is slid as before', () => {
    const w = new Walker(GRID);
    w.place(0, 20, 0);
    for (let i = 0; i < 30; i++) w.tick(STILL);
    let n = 0;
    w.pushedOnTop = (): PushedTop => ({ clip: 'seal_kickopendoor', t: n++ / 60, cuttable: false });
    const x0 = w.state.x, z0 = w.state.z;
    const free = new Walker(GRID);
    free.place(0, 20, 0);
    for (let i = 0; i < 30; i++) free.tick(STILL);
    let m = 0;
    free.pushedOnTop = (): PushedTop => ({ clip: 'seal_kickopendoor', t: m++ / 60, cuttable: false });
    for (let i = 0; i < TICKS; i++) free.tick(STILL);
    const dx = free.state.x - x0, dz = free.state.z - z0, carry = Math.hypot(dx, dz);
    const mate: OtherBody = { x: x0 + (dx / carry) * 12.4, y: w.state.y, z: z0 + (dz / carry) * 12.4, stance: 'stand' };
    w.bodies = () => [mate];
    for (let i = 0; i < TICKS; i++) w.tick(STILL);
    expect(Math.hypot(w.state.x - mate.x, w.state.z - mate.z)).toBeGreaterThan(11.9);
  });

  it('control: rising with no push, the reversed transition on top still skips every body (r0004\'s flag, D4:L456059-456064; research 426 s11.2b F2)', () => {
    const w = prone(), x0 = w.state.x, z0 = w.state.z;
    const free = prone();
    free.changeStance('crouch');
    for (let i = 0; i < 120; i++) free.tick(STILL);
    const dx = free.state.x - x0, dz = free.state.z - z0, carry = Math.hypot(dx, dz);
    const mate: OtherBody = { x: w.state.x + (dx / carry) * 12.9, y: w.state.y, z: w.state.z + (dz / carry) * 12.9, stance: 'stand' };
    w.bodies = () => [mate];
    w.changeStance('crouch');
    for (let i = 0; i < 121; i++) w.tick(STILL);
    expect(Math.hypot(w.state.x - mate.x, w.state.z - mate.z)).toBeLessThan(12.5);
  });
});

/**
 * C89-2 (the third reader of R0004-GATES at 63b5b767d7; research 426 s11.2c; reading, pending review):
 * `PUSH_APART_DEAD_CARRIED_READING` says no dead mover slides. The room offers a dead seat no body (match `room.ts`
 * `seatBodies`: the offline caller's skip of stance word 8, D:L417295) and a dead hostage none (`extraction.ts`
 * `pushBodiesOf`), but both pages lend their own corpse the living bodies (`./main` and `./matchMount` `bodiesSource` ->
 * `./walk` `w.bodies`), and the corpse's walker runs on (`./walk` `corpseFrame`): a knocked corpse flying into a living
 * teammate was slid on the page alone. Driven through the real `Walker.tick`: the page's corpse, lent a standing teammate
 * in its flight, lands where the room's corpse (offered none) lands.
 */
describe('C89-2: a dead mover takes no body, on the page as in the room (reading, pending review)', () => {
  /** A standing SEAL on the floor, dead, knocked along +x (a kill's knock); `mate` lent as the page lends bodies. */
  function corpse(mate: OtherBody | null): Walker {
    const w = new Walker(GRID);
    w.place(0, 20, 0);
    for (let i = 0; i < 30; i++) w.tick(STILL);
    const y = w.state.y;
    if (mate) w.bodies = () => [{ ...mate, y }];
    w.dead = true;
    w.knock([90, 30, 0], 'fallForward');
    for (let i = 0; i < 120; i++) w.tick(STILL);
    return w;
  }

  it('a knocked corpse flying through a standing teammate\'s place lands where the room\'s corpse lands (no slide against him)', () => {
    const room = corpse(null);
    expect(room.dead).toBe(true);
    expect(room.state.x, 'the corpse flies past the teammate\'s place').toBeGreaterThan(20);
    const page = corpse({ x: 13, y: 0, z: 0, stance: 'stand' });
    expect(page.state.x, 'the page\'s corpse, lent a living teammate, as the room\'s').toBeCloseTo(room.state.x, 6);
    expect(page.state.z).toBeCloseTo(room.state.z, 6);
  });

  it('control: the same knock on a LIVING SEAL is slid against the teammate (the push stands for the living)', () => {
    const w = new Walker(GRID);
    w.place(0, 20, 0);
    for (let i = 0; i < 30; i++) w.tick(STILL);
    w.bodies = () => [{ x: 13, y: w.state.y, z: 0, stance: 'stand' }];
    w.knock([90, 30, 0], 'fallForward');
    for (let i = 0; i < 120; i++) w.tick(STILL);
    expect(w.state.x, 'stopped at the teammate').toBeLessThan(13);
  });
});
