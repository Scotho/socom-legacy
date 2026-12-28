import { describe, expect, it } from 'vitest';
import { aimRoot, JUMP_AIM_ROOT_BODIES_READING, STAND_AIM_ROOT_READING, START_BODY_STAND_ROOT_READING } from '../src/net/shotCone';
import { rootY } from '../src/mover';

/**
 * JUMP-AIM-ROOT (research 80 s7, 2026-11-11; reading, pending review): the aim frame's root rule (`aimRoot`), the room's
 * `Room.aimRootOf` and every frame it fills (`Room.aim`, `startBody`, `orderOrigin`), and the page's start body
 * (`WalkMode.startBody`). A traversal move's root wins as before; a crouched body stands on the posed root in the jump
 * action and, the fold's blend-out, whenever the posed root stands above the crouch root (the ease back to the crouch
 * idle after the clip: shadow's capture of the original, 2026-11-11, research 80 s7); a prone body (LATER 661) and a
 * standing one (STAND-AIM-ROOT, lane EYE 2026-12-19) stand on the posed root whatever they play; a still crouch is as
 * before (null: the stance's measured root stands in). Unit-test evidence only.
 */
describe('JUMP-AIM-ROOT: the aim frame\'s root', () => {
  const posed = (r: number | null) => () => r;
  it('a traversal move: the START BODY keeps the move\'s own root, jump or not (the posed root is not asked); the CAMERA\'s frame stands on the posed root first, the move\'s own with no pose on hand', () => {
    let asked = 0;
    const ask = (): number => { asked++; return 14; };
    const start = START_BODY_STAND_ROOT_READING;
    expect(aimRoot(7.25, { action: 'jump', posture: 'crouch' }, ask, start)).toBe(7.25);
    expect(aimRoot(7.25, { action: null, posture: 'crouch' }, ask, start)).toBe(7.25);
    expect(aimRoot(7.25, { action: null, posture: 'stand' }, ask, start)).toBe(7.25);
    expect(asked).toBe(0);
    // The camera's frame (2026-12-19): `FUN_0029a950` reads the posed root whatever the body climbs; the page's camera's order.
    for (const posture of ['stand', 'crouch', 'prone'] as const) {
      expect(aimRoot(7.25, { action: null, posture }, posed(14)), posture).toBe(14);
      expect(aimRoot(7.25, { action: null, posture }, posed(null)), `${posture}, no pose`).toBe(7.25);
      expect(aimRoot(7.25, { action: null, posture }, posed(Number.NaN)), `${posture}, no finite pose`).toBe(7.25);
    }
  });
  it('a crouched body in the jump action stands on the posed root', () => {
    expect(aimRoot(null, { action: 'jump', posture: 'crouch' }, posed(12.5))).toBe(12.5);
  });
  it('the blend-out: a crouched body out of the jump stands on the posed root while it stands above the crouch root', () => {
    // The capture's ease-down after the clip (frames 30-44: 11.207 ... 5.554), then the crouch idle's 5.504.
    for (const r of [11.207, 10.438, 7.34, 5.554]) expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(r)), `${r}`).toBe(r);
    // Back on the crouch root: the camera's frame on the idle's own root (2026-12-19); the START BODY on the stance's (null).
    expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(rootY('crouch')))).toBe(rootY('crouch'));
    expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(rootY('crouch')), START_BODY_STAND_ROOT_READING)).toBeNull();
    // The ruling's reach: any crouched body whose posed root stands above the crouch root -- the crouch walk's (up to
    // 9.33), a stance change's into the crouch (stand -> crouch from 11.484) -- as the page's camera stands on it.
    expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(9.33))).toBe(9.33);
    expect(aimRoot(null, { action: 'standToCrouch', posture: 'crouch' }, posed(11.484))).toBe(11.484);
  });
  it('no posed root (no poser, no motion) or a non-finite one: the stance root, as before', () => {
    expect(aimRoot(null, { action: 'jump', posture: 'crouch' }, posed(null))).toBeNull();
    expect(aimRoot(null, { action: 'jump', posture: 'crouch' }, posed(Number.NaN))).toBeNull();
    expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(Number.POSITIVE_INFINITY))).toBeNull();
  });
  it(`JUMP_AIM_ROOT_BODIES_READING '${JUMP_AIM_ROOT_BODIES_READING}'; a prone body and (STAND-AIM-ROOT) a standing one: the posed root whatever they play`, () => {
    expect(JUMP_AIM_ROOT_BODIES_READING).toBe('crouched');
    expect(STAND_AIM_ROOT_READING).toBe('posed');
    // STAND-AIM-ROOT: FUN_0029a950 reads the posed root for every stance -- the standing jump's, a landing's, a run's.
    expect(aimRoot(null, { action: 'jump', posture: 'stand' }, posed(15))).toBe(15);
    expect(aimRoot(null, { action: null, posture: 'stand' }, posed(14))).toBe(14);
    expect(aimRoot(null, { action: 'landHard', posture: 'stand' }, posed(7.13))).toBe(7.13);
    expect(aimRoot(null, { action: null, posture: 'stand' }, posed(10.305))).toBe(10.305);
    for (const r of [null, Number.NaN, Number.NEGATIVE_INFINITY]) expect(aimRoot(null, { action: null, posture: 'stand' }, posed(r)), `${r}`).toBeNull();   // no poser: the stance's
    expect(aimRoot(null, { action: null, posture: 'prone' }, posed(9))).toBe(9);           // LATER 661: FUN_0029a950's posed root
  });
  it('the START BODY\'s rule (START_BODY_STAND_ROOT_READING): a standing body on the stance\'s root whatever it plays; a prone one, a crouched jumper and a traversal move as the camera\'s', () => {
    expect(START_BODY_STAND_ROOT_READING).toBe('stance');
    const start = START_BODY_STAND_ROOT_READING;
    for (const [action, r] of [[null, 14], ['jump', 15], ['landHard', 7.13], [null, 10.305]] as const) expect(aimRoot(null, { action, posture: 'stand' }, posed(r), start), `${action} ${r}`).toBeNull();
    expect(aimRoot(7.25, { action: null, posture: 'stand' }, posed(14), start)).toBe(7.25);
    expect(aimRoot(null, { action: null, posture: 'prone' }, posed(9), start)).toBe(9);
    expect(aimRoot(null, { action: 'jump', posture: 'crouch' }, posed(12.5), start)).toBe(12.5);
    expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(5.2), start)).toBeNull();
  });
  it('a still crouch (the main controller\'s ruling, 2026-12-19): the CAMERA\'s frame stands on the idle\'s own root, at or under the crouch root; the START BODY keeps the stance\'s (null), as to v0.4.44', () => {
    // The crouch idles' roots as the room's and the page's animators pose them (seal_crouch 5.5039, the two alert idles
    // 5.0313 and 4.7070: the seat-box probe jf-1 on the fixture disc's clips): never above the crouch root.
    const start = START_BODY_STAND_ROOT_READING;
    for (const r of [5.50390625, 5.0313, 4.707]) {
      expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(r)), `camera ${r}`).toBe(r);
      expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(r), start), `start body ${r}`).toBeNull();
    }
    for (const a of ['launch', 'fall', 'land', 'landHard', 'standToCrouch', 'crouchToProne', 'standToProne']) {
      expect(aimRoot(null, { action: a, posture: 'crouch' }, posed(5.2)), `camera ${a}`).toBe(5.2);
      expect(aimRoot(null, { action: a, posture: 'crouch' }, posed(5.2), start), `start body ${a}`).toBeNull();
    }
    // No pose to read (no motion, no poser): the stance's root for both, as before.
    expect(aimRoot(null, { action: null, posture: 'crouch' }, posed(null))).toBeNull();
  });
});
