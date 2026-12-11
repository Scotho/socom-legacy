import { aiCellCentre, aiCellIndex, aiCellOf, aiCellY, probeFloor, type AiSubMap } from '@s2u/scene';
import type { SimMap } from '../src/sim';

/**
 * The walk's route (a test instrument, product track; no original): an A* over one AI sub-map's walkable cells (the
 * planner's walkable test, `HostagePathPlanner.traversable`), eight ways, a cell refused where the hull has no floor
 * within 8 units of its AI height (LATER 1011) or where it rises or falls more than `STEP` from the cell before (a bank
 * or a wall the AI map lets through). The kept points: every `EVERY`th cell and the last, at their floor's height.
 */
export function walkRoute(map: SimMap, from: readonly number[], to: readonly number[]): { points: number[][] | null; cells?: number; error?: string } {
  const STEP = 9, EVERY = 4;
  const ai = map.ai!;
  // The sub-map whose walkable cell under the point stands nearest the point's height.
  const locOf = (p: readonly number[]) => {
    let best: { sub: AiSubMap; x: number; z: number; d: number } | null = null;
    for (const sub of ai.maps) {
      const l = aiCellOf(sub, p[0]!, p[2]!), i = l ? aiCellIndex(sub, l.x, l.z) : -1;
      if (!l || i < 0 || [0, 8, 9, 10].includes(sub.cells[i]! & 31)) continue;
      const d = Math.abs(aiCellY(sub, sub.cells[i]!) - p[1]!);
      if (!best || d < best.d) best = { sub, x: l.x, z: l.z, d };
    }
    return best;
  };
  const a = locOf(from), b = locOf(to);
  if (!a || !b) return { points: null, error: 'a point in no AI cell' };
  if (a.sub !== b.sub) return { points: null, error: `different sub-maps (${a.sub.index} -> ${b.sub.index})` };
  const sub: AiSubMap = a.sub, W = sub.cellsX;
  const floorY = new Map<number, number | null>();
  const yOf = (x: number, z: number): number | null => {
    const k = x + z * W;
    if (floorY.has(k)) return floorY.get(k)!;
    const i = aiCellIndex(sub, x, z);
    let y: number | null = null;
    if (i >= 0 && ![0, 8, 9, 10].includes(sub.cells[i]! & 31)) {
      const [cx, cz] = aiCellCentre(sub, x, z), ay = aiCellY(sub, sub.cells[i]!);
      const f = probeFloor(map.grid, cx, ay, cz);
      y = f && Math.abs(f.y - ay) <= 8 ? f.y : null;
    }
    floorY.set(k, y);
    return y;
  };
  const start = a.x + a.z * W, goal = b.x + b.z * W;
  const g = new Map<number, number>([[start, 0]]), parent = new Map<number, number>();
  const h = (k: number): number => Math.hypot((k % W) - b.x, Math.floor(k / W) - b.z);
  // A binary heap of [f, cell].
  const open: [number, number][] = [];
  const push = (e: [number, number]): void => {
    open.push(e);
    for (let i = open.length - 1; i > 0;) { const j = (i - 1) >> 1; if (open[j]![0] <= open[i]![0]) break; [open[i], open[j]] = [open[j]!, open[i]!]; i = j; }
  };
  const pop = (): [number, number] => {
    const top = open[0]!, last = open.pop()!;
    if (open.length) {
      open[0] = last;
      for (let i = 0; ;) { const l = 2 * i + 1, r2 = l + 1; let m = i;
        if (l < open.length && open[l]![0] < open[m]![0]) m = l; if (r2 < open.length && open[r2]![0] < open[m]![0]) m = r2;
        if (m === i) break; [open[i], open[m]] = [open[m]!, open[i]!]; i = m; }
    }
    return top;
  };
  push([h(start), start]);
  const closed = new Set<number>();
  while (open.length) {
    const [, k] = pop();
    if (closed.has(k)) continue;
    if (k === goal) break;
    closed.add(k);
    const x = k % W, z = Math.floor(k / W), y = yOf(x, z) ?? yOf(a.x, a.z) ?? 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nz < 0 || nx >= W || nz >= sub.cellsZ) continue;
      const ny = yOf(nx, nz);
      if (ny === null || Math.abs(ny - y) > STEP) continue;
      if (dx && dz && (yOf(x + dx, z) === null || yOf(x, z + dz) === null)) continue;   // no corner cut past a refused cell
      const nk = nx + nz * W, ng = g.get(k)! + (dx && dz ? Math.SQRT2 : 1);
      if (ng >= (g.get(nk) ?? Infinity)) continue;
      g.set(nk, ng); parent.set(nk, k); push([ng + h(nk), nk]);
    }
  }
  if (!parent.has(goal) && goal !== start) return { points: null, error: 'no route', cells: closed.size };
  const path: number[] = [];
  for (let k: number | undefined = goal; k !== undefined; k = parent.get(k)) path.push(k);
  path.reverse();
  const keep = path.filter((_, i) => i % EVERY === 0 || i === path.length - 1);
  return { points: keep.map((k) => { const x = k % W, z = Math.floor(k / W); const [cx, cz] = aiCellCentre(sub, x, z); return [cx, yOf(x, z)!, cz]; }), cells: path.length };
}
