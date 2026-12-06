import { BLOCK_SHAPES, type BlockShape } from '../geometry/blockShapes';
import { edgeKey } from '../geometry/editMesh';
import { ForgeAgentError } from './api';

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
  'selectall', 'invert', 'grow', 'shrink', 'loop', 'ring', 'ribs', 'copy', 'paste'] as const;
export type AgentGeometryTool = typeof AGENT_GEOMETRY_TOOLS[number];
/** Create's shapes an agent makes by two corners and a height: every one but Polygon, which is clicked point by point. */
export const AGENT_GEOMETRY_SHAPES = BLOCK_SHAPES.map((s) => s.shape).filter((s) => s !== 'polygon') as Exclude<BlockShape, 'polygon'>[];

export interface AgentGeometryObject { id: string; name: string; kind: string; min: [number, number, number] | null; max: [number, number, number] | null }
export interface AgentGeometryState {
  active: boolean;
  layer: 'geometry' | 'collision' | 'texture' | 'vertex';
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
  texture(asset: string): Promise<AgentGeometryResult>;
}
/** One texture a disc map holds: its asset id (what `geometry.texture` takes) and what the catalog says of it. */
export interface AgentTextureEntry { asset: string; name: string; library: string; scope: string; kind: string; width?: number; height?: number }

export const AGENT_GEOMETRY_OPERATIONS = ['geometry.read', 'geometry.mode', 'geometry.create', 'geometry.select', 'geometry.tool',
  'geometry.move', 'geometry.transform', 'geometry.textures', 'geometry.texture'] as const;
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
      return g.texture(asset);
    }
    case 'geometry.transform': return g.transform(args['part'] as 'position' | 'rotation' | 'scale', args['value'] as [number, number, number]);
    default: throw new ForgeAgentError('UNKNOWN_OPERATION', operation);
  }
}

/** An edge given as "a_b" (or "a-b") as the editor keys it (`../geometry/editMesh` `edgeKey`): the lower point first. */
export function edgeKeyOf(k: string): string {
  const [a, b] = k.split(/[_-]/).map(Number) as [number, number];
  return edgeKey(a, b);
}
