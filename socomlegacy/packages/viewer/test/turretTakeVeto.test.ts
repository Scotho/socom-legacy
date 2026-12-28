// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TurretPlacement } from '@s2u/scene';
import { TURRET_VERTICAL_READING } from '@s2u/scene';
import { canMount, takeVetoed, TURRET_APPROACH_READING, TURRET_MOUNT_VETO_READING } from '../src/net/emplacement';
import { TICK_HZ, type ClientEvent } from '../src/net/protocol';
import { TURRET_SOUNDS, TurretPage } from '../src/turretPage';

/**
 * LATER 1886 TURRET-TAKE-VETO-RETURN (LATER 1673 rebuilt on the design read `1886-turret-take-design-r0004.md`, the
 * controller's R143(a); reading, pending review), the page's half and the shared re-ask (no game data). r0004's take
 * (`FUN_0054ae60`) re-asks the turret's own mount test (CTurret::Virtual5C `FUN_003cb220` D4:L325881-325952: free, reach,
 * height, facing, approach) for a LOCAL actor on an entity of type 3, after the ownership is granted and told, and a 0
 * releases the ownership at once (D4:L452298-452319, D4:L452353-452372): the TAKER's console alone decides. The page is
 * that console for its own body: on its own `reserved` tell (the grant's callback) it asks `takeRefused` (dead, a
 * knock-down fall) then `takeVetoedHere` (the turret's test on its feet and look); refused, it sends its word with
 * `refused` (the optional field, OT.R175's approval 01:43Z), takes nothing and stays REFUSED until the room's release
 * tell; else it takes (`took`), TAKEN-PENDING until the room's take broadcast (MOUNTED) or its release (`untook`, LATER
 * 525). Another seat's take is a remote body's, drawn from the room's broadcast and not asked.
 */

const PLACE = {
  id: 0, name: 'synthetic', origin: [0, 13.5, 0], facing: 0, gunOrigin: [0, 13.5, 0], firepointOrigin: [0, 13.5, -9.7],
  limits: { yaw: [(-70 * Math.PI) / 180, (70 * Math.PI) / 180], pitch: [(-45 * Math.PI) / 180, (45 * Math.PI) / 180] },
  mountRange: 22, mountAngleCos: Math.cos((35 * Math.PI) / 180), parts: { turret: 't', gun: 'g', firepoint: 'f' },
} as unknown as TurretPlacement;
type V3 = [number, number, number];
/** In reach of PLACE (squared 254.5 under 484), behind it, facing the gun's way. */
const IN_REACH: V3 = [0, 0, 8.5];

describe('LATER 1886: the taker re-asks the turret mount test at its take (no game data)', () => {
  it("TURRET_MOUNT_VETO_READING is 'read'", () => {
    expect(TURRET_MOUNT_VETO_READING).toBe('read');
  });

  it('takeVetoed: a local body out of reach, turned away or on a turret another holds is refused; in reach, not; a remote body is never asked', () => {
    expect(takeVetoed(PLACE, IN_REACH, 0, false, true), 'in reach, facing').toBe(false);
    expect(takeVetoed(PLACE, [0, 0, 40], 0, false, true), 'out of reach').toBe(true);
    expect(takeVetoed(PLACE, IN_REACH, 180, false, true), 'turned away').toBe(true);
    expect(takeVetoed(PLACE, IN_REACH, 0, true, true), 'held by another (the turret +0xc0)').toBe(true);
    for (const [feet, yaw, held] of [[[0, 0, 40], 0, false], [IN_REACH, 180, false], [IN_REACH, 0, true]] as [V3, number, boolean][]) {
      expect(takeVetoed(PLACE, feet, yaw, held, false), 'a remote body: not asked').toBe(false);
    }
  });

  /** Player 1's page, its feet and look settable, the take's hooks recorded (the A1 rig of `turretPage.test.ts`). */
  const rig = () => {
    let now = 0, seq = 40;
    let feet: V3 = [...IN_REACH], look = { yaw: 0, pitch: 0 }, refusing = false;
    const sent: ClientEvent[] = [], heard: string[] = [], locks: boolean[] = [], took: number[] = [], untook: number[] = [];
    const page = new TurretPage({
      turrets: () => [PLACE], feet: () => feet, look: () => look, setLook: () => undefined,
      setLocked: (on) => locks.push(on), bodyLook: () => ({ yaw: 0, pitch: 0 }), move: () => undefined,
      net: () => ({ role: 'player', id: 1, send: (ev) => sent.push(ev), lastSeq: () => seq }),
      sound: (name) => heard.push(name), now: () => now,
      takeRefused: () => refusing,
      took: (m) => { took.push(m); return null; },
      untook: () => { untook.push(seq); },
    });
    return {
      page, sent, heard, locks, took, untook,
      setFeet: (f: V3) => { feet = f; }, refuse: (on: boolean) => { refusing = on; }, setLook: (yaw: number) => { look = { yaw, pitch: 0 }; },
      step: (n = 1) => { seq += n; now += n / TICK_HZ; },
      words: () => sent.filter((e) => e.type === 'mountTake'),
    };
  };

  it('the control: still in reach at the reservation -- taken (held, locked, .GRAB_TURRET, `took` with M), a plain word', () => {
    const r = rig();
    expect(r.page.action()).toBe(true);
    r.step(3);
    r.page.event({ type: 'turret', id: 0, occupant: 1, ammo: 750, reserved: true });
    expect(r.words()).toEqual([{ type: 'mountTake', seq: 44, turret: 0 }]);
    expect([r.page.mounted(), r.took, r.locks]).toEqual([0, [44], [true]]);
    expect(r.heard).toEqual([TURRET_SOUNDS.mount]);
  });

  for (const [what, move] of [
    ['walked out of reach', (r: ReturnType<typeof rig>) => r.setFeet([0, 0, 40])],
    ['turned away (yaw 180)', (r: ReturnType<typeof rig>) => r.setLook(180)],
    ['stepped 5 in front of the gun (the approach)', (r: ReturnType<typeof rig>) => r.setFeet([0, 13.5, -5])],
  ] as const) {
    it(`item 5: ${what} between the ask and the reservation -- REFUSED here: the word sent with \`refused\`, nothing taken, no clip or sound; the room's release frees it silently`, () => {
      const r = rig();
      expect(r.page.action()).toBe(true);
      move(r);
      r.step(3);
      r.page.event({ type: 'turret', id: 0, occupant: 1, ammo: 750, reserved: true });
      expect(r.words(), 'the word says the refusal').toEqual([{ type: 'mountTake', seq: 44, turret: 0, refused: true }]);
      expect([r.page.mounted(), r.took, r.locks, r.heard]).toEqual([null, [], [], []]);
      expect(r.page.ownPose(), 'no clip').toBeNull();
      expect(r.page.occupant(0), 'REFUSED: drawn occupied until the room speaks').toBe(1);
      r.page.event({ type: 'turret', id: 0, occupant: null, ammo: 750 });       // the room's release at the word
      expect([r.page.occupant(0), r.page.mounted(), r.heard, r.untook]).toEqual([null, null, [], []]);
      expect(r.page.ownPose()).toBeNull();
    });
  }

  it('r0004 parity A12: a refused take sets the ask deadline to 1 s from the refusal, sooner than the ask\'s own 2 s (FUN_002c9750 D4:L176723-176724, from FUN_0054ae60 D4:L452353-452372)', () => {
    const r = rig();
    const mounts = (): number => r.sent.filter((e) => e.type === 'mount').length;
    r.page.action();
    r.setFeet([0, 0, 40]);
    r.step(6);                                                                  // refused 0.1 s after the ask
    r.page.event({ type: 'turret', id: 0, occupant: 1, ammo: 750, reserved: true });
    expect(r.words().at(-1)).toMatchObject({ refused: true });
    r.page.event({ type: 'turret', id: 0, occupant: null, ammo: 750 });
    r.setFeet([...IN_REACH]);
    r.step(59);
    expect(r.page.action()).toBe(true);
    expect(mounts(), 'inside the second').toBe(1);
    r.step(2);
    expect(r.page.action()).toBe(true);
    expect(mounts(), 'past it: 1.1 s after the ask').toBe(2);
  });

  it("item 5 (the cause apart, Fable's N1): a take this page refuses on its own terms (a knock-down fall, `takeRefused`) says so on its word too", () => {
    const r = rig();
    r.refuse(true);
    expect(r.page.action()).toBe(true);
    r.step(3);
    r.page.event({ type: 'turret', id: 0, occupant: 1, ammo: 750, reserved: true });
    expect(r.words()).toEqual([{ type: 'mountTake', seq: 44, turret: 0, refused: true }]);
    expect([r.page.mounted(), r.took, r.heard]).toEqual([null, [], []]);
  });

  it("item 4: TAKEN-PENDING, then the room's release (its re-ask at M, or the bound with the word not come) -- un-taken: back on foot, no release clip or sound, `untook` once (LATER 525)", () => {
    const r = rig();
    expect(r.page.action()).toBe(true);
    r.step(3);
    r.page.event({ type: 'turret', id: 0, occupant: 1, ammo: 750, reserved: true });   // M = 44: taken here
    expect([r.page.mounted(), r.took, r.locks]).toEqual([0, [44], [true]]);
    r.step(2);
    r.page.event({ type: 'turret', id: 0, occupant: null, ammo: 750 });
    expect(r.heard.filter((n) => n === TURRET_SOUNDS.release), 'no release sound').toEqual([]);
    expect(r.page.ownPose(), 'no release clip').toBeNull();
    expect([r.page.mounted(), r.page.occupant(0), r.locks]).toEqual([null, null, [true, false]]);
    expect(r.untook, 'the walk told once: back on foot, M cleared').toEqual([45]);
  });

  it('TAKEN-PENDING, then the take broadcast -- MOUNTED (held, no second sound, no un-take)', () => {
    const r = rig();
    expect(r.page.action()).toBe(true);
    r.step(3);
    r.page.event({ type: 'turret', id: 0, occupant: 1, ammo: 750, reserved: true });
    r.page.event({ type: 'turret', id: 0, occupant: 1, ammo: 750, steer: { ticks: 0, after: 43 } } as Parameters<TurretPage['event']>[0]);
    expect([r.page.mounted(), r.untook, r.heard]).toEqual([0, [], [TURRET_SOUNDS.mount]]);
  });

  it("another seat's take (a remote body) is not re-asked: drawn from the room's broadcast with this page's own body far away", () => {
    const r = rig();
    r.setFeet([0, 0, 400]);
    r.setLook(180);
    r.page.event({ type: 'turret', id: 0, occupant: 7, ammo: 750, reserved: true });
    r.page.event({ type: 'turret', id: 0, occupant: 7, ammo: 750, steer: { ticks: 0, after: 90 } });
    expect(r.heard).toEqual([TURRET_SOUNDS.mount]);
    expect(r.page.occupant(0)).toBe(7);
  });

  /**
   * The turret bounds (the ATLAS read `w-turret-bounds`, atlas-parity, a fresh non-author Opus at the instruction level
   * on the served r0004 image, sha256 82e2a623c5e5...; reading, pending review): CTurret::Virtual5C (r0004 0x003cb220,
   * D4:L325918-325950; r0001 `FUN_003a90c0` D:L300446-300516) refuses (a) when the squared vertical offset of the
   * turret's root from the actor's position exceeds 225.0 (`DAT_0040ba50`, D4:L325922; two-sided, equality keeps) and
   * (c) unless the horizontal unit offset turret - actor dotted with the turret's z row is at most -cos(35 deg)
   * (`DAT_0040ba58`, D4:L325941/325946) -- the actor behind the gun, within 35 degrees of the root's +z, the side away
   * from the muzzle (PLACE's firepoint at z -9.7) -- a zero-length offset refused. `canMount` is the grant's test and
   * `takeVetoed` re-runs it at the take, so each bound is pinned on both.
   */
  describe('the turret bounds (height 225, approach 35): the grant and the take (no game data)', () => {
    /** At distance `r` from the root over x/z, at `deg` degrees from the root's +z toward +x, `dy` above the root. */
    const at = (r: number, deg: number, dy = 0, t = PLACE): V3 => {
      const a = ((t.facing + deg) * Math.PI) / 180;
      return [t.origin[0] + r * Math.sin(a), t.origin[1] + dy, t.origin[2] + r * Math.cos(a)];
    };
    const both = (feet: V3, yaw: number, t = PLACE): [boolean, boolean] => [canMount(t, feet, yaw, false), takeVetoed(t, feet, yaw, false, true)];
    const GRANTED: [boolean, boolean] = [true, false], REFUSED: [boolean, boolean] = [false, true];

    it('the readings: TURRET_VERTICAL_READING 225 (squared), TURRET_APPROACH_READING 35 (degrees)', () => {
      expect(TURRET_VERTICAL_READING).toBe(225);
      expect(TURRET_APPROACH_READING).toBe(35);
    });

    it('in bounds: 5 behind, level, facing the gun -- granted and not vetoed', () => {
      expect(both(at(5, 0), 0)).toEqual(GRANTED);
      expect(both([0, 0, 8.5], 0), 'IN_REACH: 13.5 below, 8.5 behind').toEqual(GRANTED);
    });

    it('(a) the height: 16 below and 16 above refused (within reach: 16.8 of 22); 15 kept, 15.01 refused, each side', () => {
      expect(both(at(5, 0, -16), 0), '16 below').toEqual(REFUSED);
      expect(both(at(5, 0, 16), 0), '16 above').toEqual(REFUSED);
      expect(both(at(5, 0, -15), 0), '15 below: equality keeps').toEqual(GRANTED);
      expect(both(at(5, 0, 15), 0), '15 above').toEqual(GRANTED);
      expect(both(at(5, 0, -15.01), 0), '15.01 below').toEqual(REFUSED);
      expect(both(at(5, 0, 15.01), 0), '15.01 above').toEqual(REFUSED);
    });

    it('(c) the approach: 5 in front (dot +1 of turret - actor) and 5 beside (dot 0) refused, facing the gun; 34 degrees off kept, 36 refused', () => {
      expect(both(at(5, 180), 0), '5 in front of the muzzle').toEqual(REFUSED);
      expect(both(at(5, 90), 0), '5 to the side (+x)').toEqual(REFUSED);
      expect(both(at(5, -90), 0), '5 to the side (-x)').toEqual(REFUSED);
      expect(both(at(5, 34), 0), '34 degrees off the root +z').toEqual(GRANTED);
      expect(both(at(5, -34), 0)).toEqual(GRANTED);
      expect(both(at(5, 36), 0), '36 degrees off').toEqual(REFUSED);
      expect(both(at(5, -36), 0)).toEqual(REFUSED);
    });

    /*
     * Codex's F2 (non-blocking): the approach's equality pinned at the cosine. r0004 FUN_003cb220 D4:L325946-325950 refuses
     * only when -cos < (turret - actor) . z row, so a dot exactly at the bound mounts. The port's bound is APPROACH_COS
     * (`cos(35 x 0.017453292)`, the static's formula); the float32 static the console holds is taken as the double's
     * float32 rounding (the console's own cos routine not read: an assumption of this pin). Each feet point below is a
     * unit offset off the root whose port-computed dot is EXACTLY the named value (found by stepping x by ulps until
     * `hypot` is exactly 1). Of the four, only the first separates `>=` from `>`: a strict comparison would refuse the
     * first (the dot at the double bound); the third's float32 dot lies above the double bound, so a strict comparison
     * still keeps it (Fable's N3, the earlier "the first and third" corrected).
     */
    it('(c) F2: equality at the approach cosine keeps (double and float32), the next value below refuses', () => {
      const f = Math.fround, c = Math.cos(35 * 0.017453292), c32 = f(c);
      const dn64 = (x: number): number => { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, x); b.setBigInt64(0, b.getBigInt64(0) - 1n); return b.getFloat64(0); };
      const dn32 = (x: number): number => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, x); b.setInt32(0, b.getInt32(0) - 1); return b.getFloat32(0); };
      const unitAt = (v: number): V3 => {
        const d0 = Math.sqrt(1 - v * v);
        for (let k = 0; k < 4000; k++) for (const sgn of [1, -1]) {
          const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, d0); b.setBigInt64(0, b.getBigInt64(0) + BigInt(sgn * k));
          const dx = b.getFloat64(0);
          if (Math.hypot(dx, v) === 1) return [PLACE.origin[0] + dx, PLACE.origin[1], PLACE.origin[2] + v];
        }
        throw new Error(`no unit offset for ${v}`);
      };
      expect(c32, 'the float32 static rounds up from the double: a float32 dot at it clears the double bound').toBeGreaterThan(c);
      expect(both(unitAt(c), 0), 'dot exactly APPROACH_COS: equality keeps').toEqual(GRANTED);
      expect(both(unitAt(dn64(c)), 0), 'one double ulp past it (further off the rear): refused').toEqual(REFUSED);
      expect(both(unitAt(c32), 0), 'dot exactly the float32 static: kept').toEqual(GRANTED);
      expect(both(unitAt(dn32(c32)), 0), 'one float32 ulp past it: refused').toEqual(REFUSED);
    });

    it('(c) a zero-length horizontal offset is refused: at the root, and straight beneath it (10 below)', () => {
      expect(both(at(0, 0), 0)).toEqual(REFUSED);
      expect(both(at(0, 0, -10), 0)).toEqual(REFUSED);
    });

    it("(c) measured from the turret's own +z, not the world's: a placement facing 90 is mounted from +x, refused from +z", () => {
      const EAST = { ...PLACE, facing: 90 } as TurretPlacement;
      expect(both(at(5, 0, 0, EAST), 90, EAST), 'behind it, +x').toEqual(GRANTED);
      expect(both([0, 13.5, 5], 90, EAST), 'world +z: beside it').toEqual(REFUSED);
      expect(both([-5, 13.5, 0], 90, EAST), 'world -x: in front').toEqual(REFUSED);
    });

    it("the page's offer (the grant's test): from 5 in front or 16 below, no turret offered; 5 behind, offered", () => {
      const r = rig();
      r.setFeet(at(5, 180));
      expect(r.page.action(), 'in front').toBe(false);
      r.setFeet(at(5, 0, -16));
      expect(r.page.action(), '16 below').toBe(false);
      r.setFeet(at(5, 0));
      expect(r.page.action(), '5 behind').toBe(true);
    });
  });
});
