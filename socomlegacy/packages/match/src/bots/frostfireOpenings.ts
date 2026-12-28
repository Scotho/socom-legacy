import type { Team } from '../../../viewer/src/net/protocol';
import type { SimMap } from '../../../viewer/src/simMap';
import { WalkingNavigation, type NavigationData, type Point } from './navigation';

import type { OpeningProfile } from './teamTactics';

/** OT.R81 (BTL.R3): the port's invention, no original value -- a bot decision, not an unknown of the game's. FBA.R13; research 364. Approximate authored areas on the measured MP2 hull, never spawn/teleport coordinates. */
const FROSTFIRE_OPENINGS_ADAPTATION: OpeningProfile = {
  seal: [
    { lane: 'left', roles: ['hold'], via: [], goals: [[550, 100, 740], [620, 100, 730]] },
    { lane: 'right', roles: ['hold'], via: [], goals: [[990, 100, 740], [1020, 100, 780]] },
    { lane: 'centre', roles: ['hold'], via: [], goals: [[800, 100, 770], [750, 100, 730]] },
    { lane: 'centre', roles: ['rush'], via: [[750, 100, 800]], goals: [[680, 100, 1020], [720, 100, 1030]] },
    { lane: 'left', roles: ['rush', 'flank'], via: [[380, 100, 760], [330, 100, 920]], goals: [[450, 100, 1050], [370, 100, 1030]] },
    { lane: 'right', roles: ['rush', 'flank'], via: [[1080, 100, 780], [1100, 100, 940]], goals: [[1000, 100, 1090], [1100, 100, 1010]] },
    { lane: 'tunnels', roles: ['flank'], via: [[230, 63, 700], [220, 63, 900]], goals: [[390, 63, 1120], [380, 63, 1100]] },
    { lane: 'tunnels', roles: ['flank'], via: [[960, 63, 720], [1120, 63, 950]], goals: [[1050, 63, 1000], [1080, 63, 990]] },
  ],
  terrorist: [
    { lane: 'left', roles: ['hold'], via: [], goals: [[910, 100, 1080], [850, 100, 1100]] },
    { lane: 'right', roles: ['hold'], via: [], goals: [[440, 100, 1090], [480, 100, 1120]] },
    { lane: 'centre', roles: ['hold'], via: [], goals: [[590, 142, 1170], [620, 142, 1180]] },
    { lane: 'centre', roles: ['rush'], via: [[680, 100, 1020]], goals: [[750, 100, 800], [790, 100, 790]] },
    { lane: 'left', roles: ['rush', 'flank'], via: [[1000, 100, 1090], [1100, 100, 940]], goals: [[1080, 100, 780], [1000, 100, 740]] },
    { lane: 'right', roles: ['rush', 'flank'], via: [[450, 100, 1050], [330, 100, 920]], goals: [[380, 100, 760], [440, 100, 740]] },
    { lane: 'tunnels', roles: ['flank'], via: [[390, 63, 1120], [220, 63, 900]], goals: [[230, 63, 700], [220, 63, 720]] },
    { lane: 'tunnels', roles: ['flank'], via: [[1050, 63, 1000], [1120, 63, 950]], goals: [[960, 63, 720], [950, 63, 740]] },
  ],
};

/** OT.R81 (BTL.R3): the port's invention, no original value -- a bot decision, not an unknown of the game's. An intent must stay in its actual floor/area; a far-away nearest node would silently turn a flank into the middle. */
const OPENING_SNAP_ADAPTATION = { horizontal: 70, vertical: 16 };

/** Prepared once at room setup, never generated or snapped in a simulation tick. No valid graph: native bounded fallback. */
export function frostfireOpeningProfile(map: SimMap, data?: NavigationData): OpeningProfile | undefined {
  if (map.stem !== 'MP2' || !data?.nodes.length) return undefined;
  const nav = new WalkingNavigation(map, data);
  const profile: OpeningProfile = { seal: [], terrorist: [] };
  for (const team of ['seal', 'terrorist'] as const) {
    const spawn = map.slots.find((s) => s.side === (team === 'seal' ? 0 : 1) && s.index === 0 && s.onFloor);
    const first = spawn ? nav.nearest([...spawn.position]) : null;
    if (first === null) continue;
    // WM-28 (OT.R81, BTL.R3; the bots' planning only): the nodes a body can walk INTO from the spawn's node -- its
    // directed reach over the graph's walking edges (this profile's navigation carries no ladder overlay). The weak
    // component held them on graphs whose edges ran both ways; MP2's segment-body graph (sha256 0e3de995...) has 1421
    // nodes in the spawn's weak component no spawn reaches (491 with no incoming edge), and the snap took two
    // (9367, the centre hold; 8535, the seal right flank goal) -- every route to them ended a node off, batch 6's bug.
    const reach = new Set<number>([first]), open = [first];
    while (open.length) for (const next of nav.nodes[open.pop()!]!.edges ?? []) if (!reach.has(next)) { reach.add(next); open.push(next); }
    const snap = (wish: Point): Point | null => {
      const nodes = nav.nodes.filter((n, i) => reach.has(i) && n.edges?.length
        && Math.abs(n.at[1] - wish[1]) <= OPENING_SNAP_ADAPTATION.vertical
        && Math.hypot(n.at[0] - wish[0], n.at[2] - wish[2]) <= OPENING_SNAP_ADAPTATION.horizontal);
      nodes.sort((a, b) => Math.hypot(...a.at.map((v, i) => v - wish[i]!)) - Math.hypot(...b.at.map((v, i) => v - wish[i]!)));
      // BOP-S batch 6 (a pre-existing bug, in base 826148b21 too): the nearest node a body can stand on (its own
      // zero-length walk test). A node that fails it is never attached, so every route to it ended on a node 10 units
      // off, outside the checkpoint's arrival radius, and the lane's bots parked there; none standable: as before.
      const standable = nodes.find((n) => nav.canWalk(n.at as Point, n.at as Point)) ?? nodes[0];
      return standable ? [...standable.at] : null;
    };
    for (const lane of FROSTFIRE_OPENINGS_ADAPTATION[team]) {
      const via = lane.via.flatMap((wish) => { const point = snap(wish); return point ? [point] : []; }), goals = lane.goals.map(snap).filter((p): p is Point => p !== null);
      if (via.length !== lane.via.length || !goals.length) continue;
      profile[team].push({ lane: lane.lane, roles: [...lane.roles], via, goals });
    }
  }
  return profile.seal.length && profile.terrorist.length ? profile : undefined;
}
