import { aiCellCentre, aiCellIndex, aiCellY, type AiLoc, type AiMaps } from '@s2u/scene';

/**
 * WM-HOSTAGE task 2 (LATER 958's root; research 428 s4): the load-time binding of the AI maps' door markers to the map's
 * action objects, for every map -- never a per-door switch. Lifted here from `match/src/hostageDoors.ts` (which re-exports
 * it) by H345 / LATER 362c, so the page's doors and the room's bind the one way (`./doors` `readDoors`: the kick's side).
 *
 * MARKER_BIND_READING [reading; research 418 s22.10, the binder `FUN_002a8140` read twice from the r0001 bytes, its store
 * r1 0x2a8c20 the decompiled text lists as a removed block (D:L149776); MEASURED on MP71 by the rig, research 404 s30:
 * ids 1, 3, 4, 0, 2, 5]: after the load's reset of every marker id to 0xffff (D:L152138) and after the actions have their
 * ids (D:L152160), each marker of type 1, 2, 3, 5 or 7 (the type in bits 23-27 of its word) takes the id -- the load
 * index, D:L157310 -- of an action object: by name where the cell's record holds one (step A), else the nearest action
 * object in x-z among those within 25.0 of the marker in height (step B, `FUN_002b4b40` from D:L157076, no horizontal
 * limit). Types 0, 6 and 8 or more bind nothing; type 4 binds into another container (not a door; not carried here).
 *
 * MARKER_BIND_BY_NAME_READING: step A's name lookup (`FUN_00530f40`, `FUN_00351ef0`, `FUN_002b4e00`) and its record's bit
 * 6 are not read by the port; step B alone binds. MP71's six measured ids are step B's (the unit test holds them).
 *
 * MARKER_BIND_POSITION_READING: the action object's position as step B measures it is taken as its node's placed origin
 * (`MapAction.at`); `FUN_002b4b40`'s own read of the object's position is not transcribed (research 418 s22.10's
 * "not checked"). An action whose node is not placed (dropped by `readMapActions`) can take no binding here, and later
 * ids would shift: the caller passes every action record in load order, `at` null when unplaced.
 */
export const MARKER_BIND_READING = { types: [1, 2, 3, 5, 7], height: 25.0 } as const;
export const MARKER_BIND_BY_NAME_READING = 'step B only: the record-name lookup (step A) is not read' as const;
export const MARKER_BIND_POSITION_READING = 'the action node\'s placed origin' as const;

/** An action object as the binder sees it: its load index is its position in the list. */
export interface BindAction { node: string; at: readonly [number, number, number] | null }

/**
 * One bound marker: its cell, its type, and the action (load index and node) it now names; `word` and `flags` the record's
 * +4 and +8 as the disc holds them (`AiMarker`; the binder always sets them).
 */
export interface DoorMarker { loc: AiLoc; type: number; action: number; node: string; word?: number; flags?: number }

const key = (l: AiLoc): string => `${l.map},${l.x},${l.z}`;

/**
 * The bound markers of every sub-map (`MARKER_BIND_READING`), keyed by cell, in the file's order (sub-map, then marker).
 * `point` is the cell's world point (the planner's `point`, `aiCellPoint`). A marker with no action in reach stays
 * unbound (its disc id 0xffff: no entry).
 */
export function bindDoorMarkers(ai: AiMaps, actions: readonly BindAction[], point: (loc: AiLoc) => readonly number[]): Map<string, DoorMarker> {
  const out = new Map<string, DoorMarker>();
  for (const sub of ai.maps) for (const m of sub.markers) {
    const type = (m.word >>> 23) & 0x1f;
    if (!(MARKER_BIND_READING.types as readonly number[]).includes(type)) continue;
    const p = point(m.loc);
    let best = -1, bestD = Infinity;
    actions.forEach((a, i) => {
      if (!a.at || Math.abs(a.at[1] - p[1]!) > MARKER_BIND_READING.height) return;
      const d = Math.hypot(a.at[0] - p[0]!, a.at[2] - p[2]!);
      if (d < bestD) { bestD = d; best = i; }
    });
    if (best >= 0) out.set(key(m.loc), { loc: m.loc, type, action: best, node: actions[best]!.node, word: m.word >>> 0, flags: m.flags ?? 0 });
  }
  return out;
}

/** The bound marker on cell `loc`, if any. */
export function doorMarkerAt(markers: ReadonlyMap<string, DoorMarker>, loc: AiLoc): DoorMarker | undefined {
  return markers.get(key(loc));
}

/**
 * A cell's world point -- its centre (`aiCellCentre`) at its height (`aiCellY`), as the match's planner gives it
 * (`HostagePathPlanner.point`); throws on a cell the sub-map does not store, as that one does.
 */
export function aiCellPoint(ai: AiMaps, loc: AiLoc): [number, number, number] {
  const sub = ai.maps[loc.map];
  const index = sub ? aiCellIndex(sub, loc.x, loc.z) : -1;
  const word = sub && index >= 0 ? sub.cells[index] : undefined;
  if (!sub || word === undefined) throw new Error('AI marker point has no stored cell');
  const [x, z] = aiCellCentre(sub, loc.x, loc.z);
  return [x, aiCellY(sub, word), z];
}
