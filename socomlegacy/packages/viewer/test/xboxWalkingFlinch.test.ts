// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { ServerEvent } from '../src/net/protocol';
import { walkingMatch, type WalkingMatchDeps } from '../src/xboxPrototype/walkingMatch';
import { closeAll, netPage, quad, STILL, Twin } from './helpers/netTwin';

/**
 * JUMP-POP on Xbox Lite (an unpublished note): the flinch of a hit in a standing jump,
 * the stick on a diagonal, heard through `walkingMatch` -- the page's commands since run again off the popped jump, and the
 * net client told so (`NetClient.replayed`), or its old predictions, made under the jump, are compared with the room's
 * feet and drag the body as far again past them. A real `WalkMode` and `NetClient`, a twin mover for the room (it pops the
 * jump after the hit's command); a flat floor, no game data.
 */
afterEach(closeAll);
const FLOOR = [quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor')];
const DIAGONAL = { forward: 1, right: 1, boost: false };
const JUMP = 30, HIT = 37;

it.each([6, 12])('a flinch in a diagonal standing jump heard %i commands late: the client is told of the re-run, and no correction follows', (late) => {
  const p = netPage(FLOOR, [-60, 0, 60], 'stand'), replayed = vi.spyOn(p.client, 'replayed');
  const twin = new Twin(p, [-60, 0, 60], 'stand');
  const match = walkingMatch({ client: () => p.client, walk: p.walk, fly: { camera: {}, setMagnification: () => undefined, setPose: () => undefined, aspect: () => 1 }, now: () => 0, ownCorpseExpired: () => false, rootOf: () => null } as unknown as WalkingMatchDeps);
  match.event({ type: 'welcome', id: 3, role: 'player', team: 'seal', rules: 'respawn', round: 1, rounds: 1, players: [{ id: 3, team: 'seal', name: 'Me' }] } as unknown as ServerEvent, 0);
  const base = p.sent(), fixes = (): number => p.client.corrections.small + p.client.corrections.snapped;
  const apart = (): number => { const s = p.w().state, r = twin.r.state; return Math.hypot(s.x - r.x, s.y - r.y, s.z - r.z); };
  let last = base, told = 0, gap = 0, worst = 0;
  for (let k = 1; k <= HIT + 90; k++) {
    const wish = k >= JUMP ? DIAGONAL : STILL;
    if (k === JUMP) { expect(p.walk.jump()).toBe(true); expect(twin.r.jump()).toBe(true); }
    p.setWish(wish);
    p.walk.frame(1 / 60);
    expect(p.sent() - base, 'one command a frame').toBe(k);
    twin.follow(last, p.sent(), wish); last = p.sent();
    if (k === HIT) expect(twin.r.flinchPopsJump(), 'the room\'s jump popped').toBe(true);
    if (k % 2 === 0 && k > late) p.snap(p.sent() - late, twin.pos(p.sent() - late), twin.vel(p.sent() - late));
    if (k === HIT + late) {
      gap = apart(); told = fixes();
      match.event({ type: 'flinch', id: 3, clip: 'seal_flinch_rarm', from: base + HIT + 1, until: base + HIT + 30 } as unknown as ServerEvent, 0);
      expect(p.w().action, 'the page\'s jump off').toBeNull();
    }
    if (k >= HIT + late) worst = Math.max(worst, apart());
  }
  console.log(`  Tests (lite flinch) late ${late}: ${gap.toFixed(3)} u apart at the hearing, ${worst.toExponential(2)} u after it; corrections ${told} before, ${fixes()} at the end`);
  expect(gap, 'the case bites').toBeGreaterThan(1);
  expect(replayed).toHaveBeenCalledWith(base + HIT);
  expect(fixes(), 'corrections after the hearing').toBe(told);
  expect(worst).toBeLessThan(0.05);
});
