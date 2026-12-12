import { BLOCK_SHAPES, type BlockShape } from '../geometry/blockShapes';
import { edgeKey } from '../geometry/editMesh';
import { angleOf, heightAbove, pathOf, rectangleOf, type PlaneAxis } from '../measureTool';
import { ForgeAgentError } from './api';

type P3 = [number, number, number];
/**
 * `geometry.measure`, as the Measure tool's modes: line (from, to), path (points, its legs and whole), angle (three
 * points, the angle at the middle one), height (at: straight down to the next surface below), area (from and to, two
 * opposite corners of a rectangle in the plane facing `normal`, a floor's by default).
 */
function agentMeasure(g: ForgeAgentGeometry, args: Record<string, unknown>): unknown {
  const mode = (args['mode'] as string | undefined) ?? 'line';
  const need = (key: string, why: string): never => { throw new ForgeAgentError('INVALID_ARGUMENT', `geometry.measure ${mode}: ${key} ${why}`); };
  const points = args['points'] as P3[] | undefined;
  if (mode === 'path') {
    if (!points || points.length < 2) need('points', 'needs two points or more');
    return pathOf(points!, g.metresPerUnit());
  }
  if (mode === 'angle') {
    if (!points || points.length !== 3) need('points', 'needs three points, the corner second');
    const degrees = angleOf(points![0]!, points![1]!, points![2]!);
    if (degrees === null) need('points', 'has a side of no length');
    return { degrees };
  }
  if (mode === 'height') {
    const at = args['at'] as P3 | undefined;
    if (!at) need('at', 'is missing');
    const ground = g.groundBelow(at!);
    return { height: heightAbove(at!, ground, g.metresPerUnit()), ground };
  }
  const from = args['from'] as P3 | undefined, to = args['to'] as P3 | undefined;
  if (!from || !to) need(from ? 'to' : 'from', 'is missing');
  if (mode === 'area') {
    const normal = (args['normal'] as PlaneAxis | undefined) ?? 'y';
    if (normal !== 'x' && normal !== 'y' && normal !== 'z') need('normal', 'is not x, y or z');
    const { corners, sides, area, perimeter } = rectangleOf(from!, to!, normal, g.metresPerUnit());
    return { area, sides, perimeter, corners };
  }
  return g.measure(from!, to!);
}

/**
 * A browser adaptation (FG.R2: the game has no editor; an agent instrument, no original): the agent's hands on Geometry
 * mode -- the same Create shapes, selection modes and Edit tools the person's buttons run (`../geometry/editor`
 * `GeometryEditor`'s `agent*` members), each one undo step of the page's one history, as the person's click is. Nothing
 * here is a new tool: an operation names a button and runs it.
 */

/** The selection modes, as the toolbar's (`../geometry/selection` `SelectMode`). */
export const AGENT_GEOMETRY_MODES = ['object', 'point', 'edge', 'face'] as const;
export type AgentGeometryMode = typeof AGENT_GEOMETRY_MODES[number];
/** The layers a shape is edited on; Texture and Vertex Paint paint, they make no shape. */
export const AGENT_GEOMETRY_LAYERS = ['geometry', 'collision'] as const;
/**
 * The Edit and Select tools an agent runs: each the button of its name in the Tool panel (`GeometryEditor`'s buttons).
 * Clip, Mirror and Knife are left out: they take a line or points drawn on screen, not a selection alone.
 */
export const AGENT_GEOMETRY_TOOLS = ['extrude', 'inset', 'bevel', 'extend', 'thicken', 'bridge', 'fill', 'loopcut', 'connect', 'subdivide',
  'merge', 'collapse', 'mergemeshes', 'separate', 'flip', 'snapgrid', 'snapvert', 'snapedge', 'dissolve', 'delete',
  'selectall', 'invert', 'grow', 'shrink', 'loop', 'ring', 'ribs', 'copy', 'paste',
  // The Displacement tool's Displacement and Subdivisions buttons, on the drawn geometry's selection; and the tool itself (its tab beside Create).
  'displace', 'undisplace', 'bakedisplace', 'levelup', 'leveldown', 'displacement',
  // The Geometry layer's paint tools (their tabs beside Create), and Select again (the tools left).
  'texture', 'vertexpaint', 'select'] as const;
export type AgentGeometryTool = typeof AGENT_GEOMETRY_TOOLS[number];
/** Create's shapes an agent makes by two corners and a height: every one but Polygon, which is clicked point by point. */
export const AGENT_GEOMETRY_SHAPES = BLOCK_SHAPES.map((s) => s.shape).filter((s) => s !== 'polygon') as Exclude<BlockShape, 'polygon'>[];

export interface AgentGeometryObject { id: string; name: string; kind: string; min: [number, number, number] | null; max: [number, number, number] | null }
export interface AgentGeometryState {
  active: boolean;
  layer: 'geometry' | 'collision';
  /** The tool on: Select, Create, or one of the Geometry layer's Displacement, Texture and Vertex Paint (`geometry.tool` turns them on). */
  tool: 'select' | 'create' | 'displacement' | 'texture' | 'vertexpaint';
  mode: AgentGeometryMode;
  objects: AgentGeometryObject[];
  /** What is selected: the objects, and per object its points, edges ("a_b": its two point indices, the lower first) or faces. */
  selection: { mode: AgentGeometryMode; objects: string[]; items: { id: string; items: (number | string)[] }[] };
}
export interface AgentGeometryMesh {
  id: string;
  /** Flat [x, y, z, ...] of every point, by index. */
  verts: number[];
  /** Each live face's point indices in order (null for a deleted face; its index is kept). */
  faces: (number[] | null)[];
  /** Each face's texture (null: none, or a deleted face), by face index. */
  textures: (string | null)[];
  /** The displaced faces. */
  displacements: AgentDisplacement[];
  /** Each point's vertex colour, rgba bytes (128 the texture as it is), the first corner's on it; null for a point no face uses. */
  colours: ([number, number, number, number] | null)[];
}
/** What a tool or a shape did: whether it changed anything, and the editor's own words (a refusal's, or what it made). */
export interface AgentGeometryResult { changed: boolean; said: string | null; warned: boolean; made?: string[]; state: AgentGeometryState }

/** What the facade asks of the page's geometry editor (`GeometryEditor`'s `agent*` members). */
export interface ForgeAgentGeometry {
  state(): AgentGeometryState;
  mesh(id: string): AgentGeometryMesh | null;
  /** Geometry mode on or off, and the layer edited. */
  setMode(on: boolean, layer?: 'geometry' | 'collision'): AgentGeometryResult;
  create(shape: Exclude<BlockShape, 'polygon'>, from: [number, number], to: [number, number], y: number, height: number,
    settings: Record<string, number | string | boolean>): AgentGeometryResult;
  select(mode: AgentGeometryMode, picks: readonly { id: string; items: readonly (number | string)[] }[]): AgentGeometryResult;
  tool(tool: AgentGeometryTool, settings: Record<string, number>): AgentGeometryResult;
  move(delta: [number, number, number]): AgentGeometryResult;
  /** Whole objects only (Object mode): the Inspector's Transform row, degrees for rotation. */
  transform(part: 'position' | 'rotation' | 'scale', value: [number, number, number]): AgentGeometryResult;
  /** A disc map's textures (default the base's texture map), by name, `query` a part of one. */
  textures(map: string | undefined, query: string | undefined): Promise<{ map: string; items: AgentTextureEntry[] }>;
  /** Texture `asset` (`texture.<map>:<name>`) lent to this map where it is another's, and laid on the selection as Apply lays it. */
  texture(asset: string, points?: [number, number, number][]): Promise<AgentGeometryResult>;
  /** The Displacement brush run along world points, no viewport (`geometry.sculpt`). */
  sculpt(args: AgentSculptArgs): AgentGeometryResult;
  /** The Vertex Paint brush run along world points, no viewport (`geometry.vertexpaint`). */
  vertexPaint(args: AgentVertexPaintArgs): AgentGeometryResult;
  /** The Measure tool's numbers between two world points, metres (`geometry.measure`; `../measureTool` `measureOf`). */
  measure(from: [number, number, number], to: [number, number, number]): { distance: number; height: number; flat: number };
  /** The map's metres a game unit (the Measure tool's Path, Angle and Height). */
  metresPerUnit(): number;
  /** The next surface straight below a world point, as the Measure tool's Height finds it, or null with none. */
  groundBelow(at: [number, number, number]): [number, number, number] | null;
}
/** One texture a disc map holds: its asset id (what `geometry.texture` takes) and what the catalog says of it. */
export interface AgentTextureEntry { asset: string; name: string; library: string; scope: string; kind: string; width?: number; height?: number }

export const AGENT_GEOMETRY_OPERATIONS = ['geometry.read', 'geometry.mode', 'geometry.create', 'geometry.select', 'geometry.tool',
  'geometry.move', 'geometry.transform', 'geometry.textures', 'geometry.texture', 'geometry.sculpt', 'geometry.vertexpaint', 'geometry.measure'] as const;
/** The Displacement brush's modes, Normal Modes and falloffs an agent drives (the protocol's, held equal by its test). */
export const AGENT_SCULPT_MODES = ['raise', 'lower', 'move', 'smooth', 'flatten', 'ramp', 'terrace', 'noise', 'set', 'erase'] as const;
export const AGENT_SCULPT_NORMALS = ['average', 'press', 'x', 'y', 'z'] as const;
/** A Displacement brush run (`geometry.sculpt`): world points, the mode, and the panel's settings for this run alone. */
export interface AgentSculptArgs {
  points: [number, number, number][]; mode: typeof AGENT_SCULPT_MODES[number];
  radius?: number; strength?: number; falloff?: 'smooth' | 'linear' | 'constant'; normal?: typeof AGENT_SCULPT_NORMALS[number];
  direction?: [number, number, number]; level?: number; height?: number; lift?: number;
  /** Terrace's step and Noise's bump size, metres. */
  step?: number; noiseSize?: number;
}
/** A Vertex Paint brush run (`geometry.vertexpaint`). */
export interface AgentVertexPaintArgs {
  points: [number, number, number][]; channel?: 'colour' | 'alpha'; rgb?: [number, number, number]; alpha?: number;
  radius?: number; strength?: number; falloff?: 'smooth' | 'linear' | 'constant'; smooth?: boolean;
}
/** A displaced face as `geometry.read` answers it. */
export interface AgentDisplacement { face: number; level: number; minHeight: number; maxHeight: number; sideways: boolean }
/** The asset id of a texture (`../page` `textureAssetId`): `texture.<map>:<name>`. */
export const TEXTURE_ASSET_ID = /^texture\.([A-Za-z0-9_]+):(.+)$/;
/** The most textures one `geometry.textures` answers (its schema's bound), and how many when it names none. */
export const AGENT_TEXTURES_LIMIT = 200;
export const AGENT_TEXTURES_DEFAULT = 50;

const bad = (why: string): never => { throw new ForgeAgentError('INVALID_ARGUMENT', why); };

/**
 * One geometry operation run on `g`, its arguments already checked against their schema (`validateForgeAgentArguments`);
 * what the schema cannot say (a known setting, an off mode) refused here by name.
 */
export function runAgentGeometry(g: ForgeAgentGeometry, operation: string, args: Record<string, unknown>): unknown {
  if (operation === 'geometry.read') {
    const id = args['id'];
    if (typeof id === 'string') {
      const mesh = g.mesh(id);
      if (!mesh) throw new ForgeAgentError('NOT_FOUND', `No geometry object ${id} on this layer (geometry.read without id lists them)`);
      return mesh;
    }
    return g.state();
  }
  if (operation === 'geometry.textures') {
    const offset = (args['offset'] as number | undefined) ?? 0, limit = (args['limit'] as number | undefined) ?? AGENT_TEXTURES_DEFAULT;
    const query = (args['query'] as string | undefined)?.toLowerCase();
    return g.textures(args['map'] as string | undefined, query).then(({ map, items }) => {
      const hits = query ? items.filter((t) => t.name.toLowerCase().includes(query)) : items;
      return { map, total: hits.length, offset, items: hits.slice(offset, offset + Math.min(limit, AGENT_TEXTURES_LIMIT)) };
    });
  }
  if (operation === 'geometry.mode') {
    return g.setMode(args['on'] as boolean, args['layer'] as 'geometry' | 'collision' | undefined);
  }
  // The Measure tool's in every mode (2026-12-08): it reads, it edits nothing.
  if (operation === 'geometry.measure') return agentMeasure(g, args);
  if (!g.state().active) throw new ForgeAgentError('GEOMETRY_OFF', 'Geometry mode is off: geometry.mode {on: true} first');
  switch (operation) {
    case 'geometry.create': {
      const from = args['from'] as [number, number], to = args['to'] as [number, number];
      if (Math.abs(from[0] - to[0]) < 1e-3 || Math.abs(from[1] - to[1]) < 1e-3) bad('from and to must differ in x and in z');
      return g.create(args['shape'] as Exclude<BlockShape, 'polygon'>, from, to, (args['y'] as number | undefined) ?? 0, args['height'] as number,
        (args['settings'] as Record<string, number | string | boolean> | undefined) ?? {});
    }
    case 'geometry.select': {
      const mode = args['mode'] as AgentGeometryMode;
      const picks = (args['picks'] as { id: string; items?: (number | string)[] }[] | undefined) ?? [];
      const objects = new Set(g.state().objects.map((o) => o.id));
      for (const p of picks) {
        if (!objects.has(p.id)) throw new ForgeAgentError('NOT_FOUND', `No geometry object ${p.id} (geometry.read lists them)`);
        if (mode !== 'object' && !(p.items ?? []).length) bad(`picks: ${p.id} names no ${mode === 'point' ? 'points' : mode === 'edge' ? 'edges' : 'faces'}`);
        for (const it of p.items ?? []) {
          if (mode === 'edge' ? typeof it !== 'string' || !/^\d+[_-]\d+$/.test(it) : typeof it !== 'number' || !Number.isInteger(it) || it < 0) {
            bad(mode === 'edge' ? 'an edge is its two point indices as "a_b"' : `a ${mode} is its index, a whole number`);
          }
        }
      }
      return g.select(mode, picks.map((p) => ({ id: p.id, items: mode === 'edge' ? (p.items as string[]).map(edgeKeyOf) : p.items ?? [] })));
    }
    case 'geometry.tool': return g.tool(args['tool'] as AgentGeometryTool, (args['settings'] as Record<string, number> | undefined) ?? {});
    case 'geometry.move': return g.move(args['delta'] as [number, number, number]);
    case 'geometry.texture': {
      const asset = args['texture'] as string;
      if (!TEXTURE_ASSET_ID.test(asset)) bad('texture is an asset id texture.<map>:<name> (forge.textures lists them)');
      return g.texture(asset, args['points'] as [number, number, number][] | undefined);
    }
    case 'geometry.sculpt': {
      const a = args as unknown as AgentSculptArgs;
      if (a.direction && Math.hypot(...a.direction) < 1e-9) bad('direction must not be [0, 0, 0]');
      if (a.mode === 'move' && a.lift === undefined) bad('move takes lift: how far (metres) the points under the first point are carried');
      if (a.mode === 'ramp' && a.points.length < 2) bad('ramp takes two points or more: the first its start, the last its end');
      return g.sculpt(a);
    }
    case 'geometry.vertexpaint': return g.vertexPaint(args as unknown as AgentVertexPaintArgs);
    case 'geometry.transform': return g.transform(args['part'] as 'position' | 'rotation' | 'scale', args['value'] as [number, number, number]);
    default: throw new ForgeAgentError('UNKNOWN_OPERATION', operation);
  }
}

/** An edge given as "a_b" (or "a-b") as the editor keys it (`../geometry/editMesh` `edgeKey`): the lower point first. */
export function edgeKeyOf(k: string): string {
  const [a, b] = k.split(/[_-]/).map(Number) as [number, number];
  return edgeKey(a, b);
}
