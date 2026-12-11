import { describe, expect, it } from 'vitest';
import { buildGrid, type GridParams, type WorldPoly } from '@s2u/scene';
import { Walker } from '../src/mover';
import { flinchBodyOf, flinchStance } from '../src/net/deaths';
import { footstepStance } from '../src/matchSound';

/**
 * CROUCH-RUN-RAW-STANCE (simulation track; reading, pending review -- atlas-parity's read `w-crouchrun-stance/reading.md`
 * sha256 97df8665...; the controller's ruling 2026-11-28). A crouched full-stick run draws, hits and blooms as a STANDING
 * runner in r0004 (GetStance mode 1 answers stand when the word is 1 and the crouch-run bit `+0x21c` bit 2 is set,
 * D4:L487534-487536), which the port's `posture` 'stand' matches. GetStance's MODE 0 callers read the RAW word `+0x174`,
 * crouched: the hit reaction in UpdateHealth (D4:L502441) and the damage / death clip choice (D4:L499756, D4:L499868). The
 * port's flinch row (`flinchBodyOf`, the room's `flinchClip`) read `posture`.
 */
const poly = (path: string, points: number[]): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(points) });
const flat = () => buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 } as GridParams, [], [],
  [poly('floor', [-150, 0, -150, 150, 0, -150, 150, 0, 150, -150, 0, 150])], [{ modelName: 'worldmodel', path: 'floor', first: 0, count: 1 }]);

/** A crouched body run at full stick until the run is under way: its stance word crouched, its body in use standing. */
const crouchRunner = (): Walker => {
  const w = new Walker(flat());
  expect(w.place(0, 0, 0)).toBe(true);
  w.stance = 'crouch';
  for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
  for (let i = 0; i < 40; i++) w.tick({ forward: 1, right: 0, boost: false });
  return w;
};

describe('CROUCH-RUN-RAW-STANCE: the mode-0 readers take the raw stance word during a crouch run', () => {
  it('the set-up: a crouched full-stick run draws standing (posture stand), its stance word crouched', () => {
    const w = crouchRunner();
    expect(w.stance).toBe('crouch');
    expect(w.posture).toBe('stand');
  });

  it('the flinch and death row of a crouch-runner is the crouched one (UpdateHealth D4:L502441, the death clip D4:L499756 / L499868)', () => {
    const w = crouchRunner();
    expect(flinchStance(flinchBodyOf(w))).toBe('crouch');
  });

  it('a standing runner and a crouched body at rest keep their rows', () => {
    const run = new Walker(flat());
    expect(run.place(0, 0, 0)).toBe(true);
    for (let i = 0; i < 40; i++) run.tick({ forward: 1, right: 0, boost: false });
    expect(flinchStance(flinchBodyOf(run))).toBe('stand');
    const still = new Walker(flat());
    expect(still.place(0, 0, 0)).toBe(true);
    still.stance = 'crouch';
    for (let i = 0; i < 40; i++) still.tick({ forward: 0, right: 0, boost: false });
    expect(flinchStance(flinchBodyOf(still))).toBe('crouch');
  });

  it('the footfall row of a crouch-runner is the crouched one (the footfall reads the raw word, GetStance mode 0)', () => {
    expect(footstepStance({ posture: () => 'stand', stance: () => 'crouch' })).toBe('crouch');
    expect(footstepStance({ posture: () => 'prone', stance: () => 'prone' })).toBe('prone');
  });
});
