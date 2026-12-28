import type { AiLoc, Grid } from '@s2u/scene';
import { Walker } from '../src/mover';

type V3 = [number, number, number];
type Node = { at: V3; parent: Node | null; cost: number; score: number };

/** The points one slice tries before the match has its thread back: about 1 ms each on the owner's PC, the match's tick 16.7. */
export const DETOUR_SLICE = 8;

const nextTurn = (): Promise<void> => new Promise((r) => { setImmediate(r); });

/**
 * DT-T2 (product track: a test instrument; nothing of the game): the walked way from `from` round a point a player's body cannot
 * stand on, to the first of `goals` it comes within 4 u of on the goal's own storey -- the DT-T1 leader's search
 * (`match/test/helpers/hostageRouteWalk.ts` `detour`) on the hull as it stands, disposable probe bodies in 5 u steps within 200 u.
 * #1092: in slices, `pause` between them, since the harness that asks is the match server: a search that finds nothing took
 * 5.8 s in one go, and the pages give a silent link up at 4 s. `tried`: the points looked at.
 */
export async function hullDetour(grid: Grid, locate: (at: V3) => AiLoc | null, from: V3, goals: readonly V3[],
  pause: () => Promise<void> = nextTurn): Promise<{ path: V3[] | null; reached: number; tried: number }> {
  const gap = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
  const goalMaps = goals.map((g) => locate(g)?.map ?? null);
  const heuristic = (at: V3): number => Math.min(...goals.map((t) => gap(at, t)));
  const open: Node[] = [{ at: [...from], parent: null, cost: 0, score: heuristic(from) }], visited = new Map<string, number>();
  const key = (p: V3): string => `${Math.round((p[0] - from[0]) / 5)},${Math.round(p[1] / 5)},${Math.round((p[2] - from[2]) / 5)}`;
  visited.set(key(from), 0);
  let tried = 0;
  while (open.length && tried < 4000) {
    if (tried && tried % DETOUR_SLICE === 0) await pause();
    tried++;
    open.sort((a, b) => b.score - a.score);
    const node = open.pop()!;
    if (node.cost > visited.get(key(node.at))!) continue;
    const storey = locate(node.at)?.map;
    const reached = goals.findIndex((t, k) => gap(node.at, t) < 4 && storey === goalMaps[k]);
    if (reached >= 0) {
      const path: V3[] = [];
      for (let n: Node | null = node; n?.parent; n = n.parent) path.push(n.at);
      return { path: path.reverse(), reached, tried };
    }
    for (const [dx, dz] of [[-5, 0], [5, 0], [0, -5], [0, 5], [-5, -5], [-5, 5], [5, -5], [5, 5]] as const) {
      const end = [node.at[0] + dx, node.at[1], node.at[2] + dz];
      if (gap(end, from) > 200) continue;
      const probe = new Walker(grid);
      if (!probe.place(node.at[0], node.at[1], node.at[2])) continue;
      for (let step = 0; step < 5 && !probe.airborne; step++) probe.glide(dx / 5, dz / 5);
      if (probe.airborne) continue;
      const at: V3 = [probe.state.x, probe.state.y, probe.state.z];
      if (gap(at, end) > 0.5) continue;
      const cost = node.cost + Math.hypot(dx, dz), k = key(at);
      if ((visited.get(k) ?? Infinity) <= cost) continue;
      visited.set(k, cost); open.push({ at, parent: node, cost, score: cost + heuristic(at) });
    }
  }
  return { path: null, reached: -1, tried };
}
