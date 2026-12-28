import type { Point, WalkingNavigation } from '../../match/src/bots/navigation';
import type { CombatPositions } from '../../match/src/bots/positions';

/** A test arrangement (no game behaviour): where a human walks to meet a CPU's fire. */
const flat = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);

/**
 * The graph's way from `human` to a point in front of the CPU that it could fire on now, within `range`; none while nothing lies
 * there (the CPU faces a wall). Same native geometry and field of view as `botTacticalFrostfire.test.ts`.
 */
export function encounterRoute(nav: WalkingNavigation, positions: CombatPositions, human: Point, bot: { feet: readonly number[]; yaw: number }, range: number): Point[] {
  const from = [...bot.feet] as Point, yaw = bot.yaw * Math.PI / 180;
  const candidates = nav.nodes.map((n) => n.at).filter((at) => {
    const dx = at[0] - from[0], dz = at[2] - from[2], distance = Math.hypot(dx, at[1] - from[1], dz);
    return distance > 50 && distance < range && (-Math.sin(yaw) * dx - Math.cos(yaw) * dz) / distance > 0.6
      && positions.canFire(from, at);
  }).sort((a, b) => flat(a, human) - flat(b, human));
  // A bounded test arrangement search; these are graph points, never guessed map coordinates.
  for (const target of candidates.slice(0, 48)) {
    const route = nav.route(human, target);
    if (route.length && flat(route.at(-1)!, target) < 2) return route;
  }
  return [];
}

/**
 * The farthest of the next points with a clear straight walk from the feet as they stand (the graph proves its own edges only);
 * -1: none, so the way is planned again from here.
 */
export function nextLeg(nav: WalkingNavigation, at: Point, pending: readonly Point[]): number {
  let next = -1;
  for (let i = 0; i < Math.min(12, pending.length); i++) if (nav.canWalk(at, pending[i]!)) next = i;
  return next;
}
