import type { AiMaps } from '@s2u/scene';
import { locateAiCell } from '../../../match/src/hostagePath';

/**
 * A base map's own data objects moved by a layout (`Layout.movedData`; the Forge's owner (crispy, OT.R112), 2026-11-12: "allow all map objects to
 * be moveable ... from spawns to views"; a browser adaptation, FG.R2 -- the game has no editor). As a taken-out
 * objective (`./mapDataHide`), the disc's map is untouched: this layout's editor (the Map Data rows, their billboards)
 * and its match read each moved object at its new place. Each is keyed by its kind and a name stable across a reload:
 * - `slot:<A|B><n>`, `respawn:<A|B><n>`: a spawn slot, a respawn point (`LoadedMap.slots`, `.respawns`)
 * - `hostage:<name>`: an escortee (`LoadedMap.escortees`), its start cell found again under its new place
 * - `bomb:start`: StartBomb (`LoadedMap.bombStart`)
 * - `tacpoint:<i>`: a tactical map point, by its place in the map's list (the file places it on the ground plane)
 * - `taczone:<name>`: a tactical zone, its rectangle carried whole; an extraction zone (kind 1) carries the AI map's
 *   zone of its name with it, by whole cells
 * - `view:<i>`: a spectator view, by its place in the map's list
 * The scene's own objects (doors, turrets, ladders, flares...) are not moved here: they are the map's model.
 *
 * The whole transform (the owner, 2026-11-28: "position, rotation, scaling"): each kind keeps of a moved object's turn
 * and scale what its own record carries (`MOVED_DATA_PARTS`), nothing more -- a spawn slot's and a respawn's facing
 * (the record's 45-degree steps, 75 section 5.5; the layout's free), a hostage's setup yaw, a view's pitch, yaw and roll
 * (its `Rot`, `../mapMeta` `SCENIC_VIEWS_READING`), a tactical zone's size (its rectangle; its AI zone's whole cells). The
 * bomb start and a tactical point are places alone. A tactical point and a view are keyed by their place in the disc's
 * list (`src`, kept by `./mapDataHide` when one before them is taken out).
 */

export interface MovedMapData { at: [number, number, number]; turn?: [number, number, number]; scale?: [number, number, number] }

/** Which parts of a transform a kind's record carries (by its key's kind): the Inspector's fields on, the rest off. */
export interface MovedParts { yaw: boolean; pitch: boolean; roll: boolean; scale: boolean }
const PLACE: MovedParts = { yaw: false, pitch: false, roll: false, scale: false };
export const MOVED_DATA_PARTS: Readonly<Record<string, MovedParts>> = {
  slot: { ...PLACE, yaw: true },
  respawn: { ...PLACE, yaw: true },
  hostage: { ...PLACE, yaw: true },
  view: { yaw: true, pitch: true, roll: true, scale: false },
  taczone: { ...PLACE, scale: true },
  tacpoint: PLACE,
  bomb: PLACE,
};

/** A moved key's parts (`MOVED_DATA_PARTS` by its kind, the text before its colon). */
export const movedPartsOf = (key: string): MovedParts => MOVED_DATA_PARTS[key.slice(0, key.indexOf(':'))] ?? PLACE;

/** A facing (x, z) for a yaw in degrees (the port's yaw: 0 looks down -z, left positive; `./interactOverlay` `yawWay`). */
const facingOf = (deg: number): [number, number] => { const r = (deg * Math.PI) / 180; return [-Math.sin(r) + 0, -Math.cos(r) + 0]; };

/** An object's yaw in degrees as the Inspector shows it: a spawn's or respawn's off its facing, a hostage's or view's own. */
export function movedTurnOf(kind: string, o: { facing?: readonly number[]; yaw?: number }): number {
  if ((kind === 'slot' || kind === 'respawn') && o.facing) return (Math.atan2(-o.facing[0]!, -o.facing[1]!) * 180) / Math.PI + 0;
  return o.yaw ?? 0;
}

/** A spawn slot's or respawn point's name: its side's letter and its number from 1 (`A1`, `B12`). */
const slotName = (s: { side: number; index: number }): string => `${s.side === 0 ? 'A' : 'B'}${s.index + 1}`;

/**
 * A Map Data row's moved key (`./mapData` keys: `slot:A1`, `respawn:A1`, `hostage:<i>`, `bomb:start`, `tacpoint:<i>`,
 * `taczone:<i>`, `view:<i>`), or null for one that does not move (the scene's own objects, a nameless zone).
 */
export function movedDataKeyOf(row: { key: string; data?: unknown }): string | null {
  const data = (row.data ?? {}) as { name?: unknown };
  if (row.key === 'bomb:start') return 'bomb:start';
  if (/^(slot|respawn):[AB]\d{1,3}$/.test(row.key)) return row.key;
  if (/^(tacpoint|view):\d{1,4}$/.test(row.key)) return row.key;
  if (row.key.startsWith('hostage:') && typeof data.name === 'string' && data.name) return `hostage:${data.name}`;
  if (row.key.startsWith('taczone:') && typeof data.name === 'string' && data.name) return `taczone:${data.name}`;
  return null;
}

/** What `withMovedData` reads and moves of a map: only these members, so the editor's and the match's maps both pass. */
interface MovableMap {
  slots?: readonly { side: number; index: number; position: readonly number[]; facing?: readonly number[] }[];
  respawns?: readonly { side: number; index: number; position: readonly number[]; facing?: readonly number[] }[];
  escortees?: readonly { name: string; at: readonly number[]; yaw?: number }[];
  bombStart?: readonly number[];
  tac?: { points: readonly { x: number; z: number; src?: number }[]; zones: readonly { name: string; kind: number; minX: number; maxX: number; minZ: number; maxZ: number }[] } | null;
  ai?: AiMaps | null;
  scenicViews?: readonly { at: readonly number[]; yaw?: number; pitch?: number; roll?: number; src?: number }[];
}

/** `map` with the moved objects (`moved`) at their new places; `map` itself where none are. */
export function withMovedData<T extends MovableMap>(map: T, moved: ReadonlyMap<string, MovedMapData> | Readonly<Record<string, MovedMapData>>): T {
  const m = moved instanceof Map ? moved : new Map(Object.entries(moved));
  if (m.size === 0) return map;
  const at = (key: string): [number, number, number] | null => { const v = m.get(key); return v ? [v.at[0], v.at[1], v.at[2]] : null; };
  const turn = (key: string): [number, number, number] | null => m.get(key)?.turn ?? null;
  const out = { ...map } as Record<string, unknown>;
  const ai = map.ai ?? null;
  const placeSlot = <S extends { side: number; index: number; position: readonly number[] }>(kind: string, s: S): S => {
    const key = `${kind}:${slotName(s)}`;
    const p = at(key), t = turn(key);
    // L208 (LATER 1419): a slot moved to a new place drops its source's cell y (`SpawnSlot.cellY`), seeded at its own y + 1.
    return p ? { ...s, position: p, cellY: undefined, ...(t ? { facing: facingOf(t[0]) } : {}) } : s;
  };
  if (map.slots) out['slots'] = map.slots.map((s) => placeSlot('slot', s));
  if (map.respawns) out['respawns'] = map.respawns.map((s) => placeSlot('respawn', s));
  if (map.escortees) out['escortees'] = map.escortees.map((e) => {
    const p = at(`hostage:${e.name}`), t = turn(`hostage:${e.name}`);
    if (!p) return e;
    // Its start cell is the one under its new place (`locateAiCell`, the planner's own lookup); off the grid, the old.
    const loc = ai ? locateAiCell(ai, [p[0], p[1] + 1, p[2]]) : null;
    return { ...e, at: p, ...(loc ? { loc } : {}), ...(t ? { yaw: t[0] } : {}) };
  });
  const bomb = at('bomb:start');
  if (bomb && map.bombStart) out['bombStart'] = bomb;
  // The tactical zones carried, by name and kind (the tactical map's zones are the AI map's of kinds 1 and 5, `../tacMap`
  // `readTacData`): the rectangle by its centre's offset and scaled about it, the AI map's zone by whole cells.
  const zoneMove = new Map<string, { d: [number, number]; s: [number, number] }>();
  const zoneKey = (z: { name: string; kind: number }): string => `${z.kind}:${z.name}`;
  if (map.tac) {
    const points = map.tac.points.map((p, i) => { const q = at(`tacpoint:${p.src ?? i}`); return q ? { ...p, x: q[0], z: q[2] } : p; });
    const zones = map.tac.zones.map((z) => {
      const q = z.name ? at(`taczone:${z.name}`) : null;
      if (!q) return z;
      const sc = m.get(`taczone:${z.name}`)?.scale;
      const sx = sc ? sc[0] : 1, sz = sc ? sc[2] : 1;
      const hx = ((z.maxX - z.minX) / 2) * sx, hz = ((z.maxZ - z.minZ) / 2) * sz;
      const cx = (z.minX + z.maxX) / 2, cz = (z.minZ + z.maxZ) / 2;
      zoneMove.set(zoneKey(z), { d: [q[0] - cx, q[2] - cz], s: [sx, sz] });
      return { ...z, minX: q[0] - hx, maxX: q[0] + hx, minZ: q[2] - hz, maxZ: q[2] + hz };
    });
    out['tac'] = { ...map.tac, points, zones };
  }
  if (ai && zoneMove.size) {
    out['ai'] = {
      ...ai, maps: ai.maps.map((sub) => (sub.zones.some((z) => zoneMove.has(zoneKey(z))) ? {
        ...sub, zones: sub.zones.map((z) => {
          const mv = zoneMove.get(zoneKey(z));
          if (!mv) return z;
          // Scaled about its centre in whole cells (at least one), then carried by whole cells, held on the grid.
          const width = Math.max(1, Math.min(sub.cellsX, Math.round(z.width * mv.s[0]))), height = Math.max(1, Math.min(sub.cellsZ, Math.round(z.height * mv.s[1])));
          const cx = Math.round(mv.d[0] / sub.cellSize[0]), cz = Math.round(mv.d[1] / sub.cellSize[1]);
          const x0 = z.corner.x + Math.round((z.width - width) / 2) + cx, z0 = z.corner.z + Math.round((z.height - height) / 2) + cz;
          const x = Math.max(0, Math.min(sub.cellsX - width, x0)), zz = Math.max(0, Math.min(sub.cellsZ - height, z0));
          return { ...z, width, height, corner: { ...z.corner, x, z: zz } };
        }),
      } : sub)),
    };
  }
  if (map.scenicViews) out['scenicViews'] = map.scenicViews.map((v, i) => {
    const key = `view:${v.src ?? i}`;
    const p = at(key), t = turn(key);
    return p ? { ...v, at: p, ...(t ? { yaw: t[0], pitch: t[1], roll: t[2] } : {}) } : v;
  });
  return out as T;
}
