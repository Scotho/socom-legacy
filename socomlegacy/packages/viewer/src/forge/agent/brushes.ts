import { Vector3 } from 'three';
import { AI_BRUSH_SIZES, AI_PAINT_KINDS } from '../aiSoil';
import type { PlaceSettings } from '../placeTool';
import type { ScatterSettings } from '../scatterBrush';
import { ForgeAgentError } from './api';

/**
 * A browser adaptation (FG.R2: the game has no editor; an agent instrument, no original): the agent's hands on the
 * Scatter brush and the AI Navigation paint brush (2026-12-13: "Yes, add them") -- each brush's own stroke code
 * (`../scatterBrush` `ScatterBrush.agentStroke`, `../aiPaint` `AiPaintTool.agentPaint`) run along world points, one
 * undo step a stroke, as a person's drag is. The stroke's props, soil and settings are its own: the brush's panel and
 * list are left as the person set them. Nothing here is a new action.
 */

export const AGENT_BRUSH_OPERATIONS = ['scatter.stroke', 'scatter.clear', 'place.click', 'ai.paint'] as const;

/** What the facade asks of the page: the two brushes, null where the page has none. */
export interface ForgeAgentBrushes {
  scatter(): {
    agentStroke(points: readonly Vector3[], opts: { erase?: boolean; assets?: readonly string[]; settings?: Partial<ScatterSettings> }): Promise<{ placed: number; erased: number } | null>;
    /** The panel's Clear: everything in the Outliner's Scatter folder taken out, one undo step; how many. */
    clearAll(): Promise<number>;
  } | null;
  /** The Place tool (2026-12-16): a prop placed at each point as its click places one, each one edit. */
  place?(): { agentPlace(points: readonly Vector3[], opts: { erase?: boolean; assets?: readonly string[]; settings?: Partial<PlaceSettings> }): Promise<{ placed: number; erased?: number } | null> } | null;
  ai(): { agentPaint(points: readonly (readonly [number, number, number])[], soil: number, size: number): { cells: number } | null } | null;
}

/** The Scatter panel's settings an agent sets, by their own names (`ScatterSettings`). */
const SCATTER_FIELDS = ['radius', 'density', 'spacing', 'randomYaw', 'randomScale', 'scaleMin', 'scaleMax', 'alignToSurface', 'noOverlap', 'maxSlope', 'placeAs'] as const;

/** The Place panel's settings an agent sets, by their own names (`PlaceSettings`). */
const PLACE_FIELDS = ['placeAs', 'order', 'randomYaw', 'alignToSurface', 'scaleLock', 'scaleMin', 'scaleMax'] as const;

const bad = (why: string): never => { throw new ForgeAgentError('INVALID_ARGUMENT', why); };
type Xyz = [number, number, number];

/** One brush operation run, its arguments already checked against their schema; what the schema cannot say refused by name. */
export async function runAgentBrush(host: ForgeAgentBrushes, operation: string, args: Record<string, unknown>): Promise<unknown> {
  const points = (args['points'] as Xyz[] | undefined) ?? [];
  switch (operation) {
    case 'scatter.stroke': {
      const brush = host.scatter() ?? (() => { throw new ForgeAgentError('UNSUPPORTED', 'The Scatter brush is not available on this page'); })();
      const settings: Partial<ScatterSettings> = {};
      for (const f of SCATTER_FIELDS) if (args[f] !== undefined) (settings as Record<string, unknown>)[f] = args[f];
      const assets = args['assets'] as string[] | undefined;
      const out = await brush.agentStroke(points.map((p) => new Vector3(p[0], p[1], p[2])), { erase: args['erase'] === true, ...(assets ? { assets } : {}), settings });
      return out ?? bad('assets: no props to scatter -- name them (assets.browse lists the props) or choose them in the Scatter panel');
    }
    case 'scatter.clear': {
      // The Scatter panel's Clear (2026-12-16), its own code: everything scattered (the Outliner's Scatter folder) taken out.
      const brush = host.scatter() ?? (() => { throw new ForgeAgentError('UNSUPPORTED', 'The Scatter brush is not available on this page'); })();
      return { erased: await brush.clearAll() };
    }
    case 'place.click': {
      // The Place tool's click at each point (2026-12-16), its own code: one prop each, seated on the point, one edit each.
      const tool = host.place?.() ?? (() => { throw new ForgeAgentError('UNSUPPORTED', 'The Place tool is not available on this page'); })();
      const settings: Partial<PlaceSettings> = {};
      for (const f of PLACE_FIELDS) if (args[f] !== undefined) (settings as Record<string, unknown>)[f] = args[f];
      const assets = args['assets'] as string[] | undefined;
      const out = await tool.agentPlace(points.map((p) => new Vector3(p[0], p[1], p[2])), { erase: args['erase'] === true, ...(assets ? { assets } : {}), settings });
      return out ?? bad('assets: no props to place -- name them (assets.browse lists the props) or choose them in the Place panel');
    }
    case 'ai.paint': {
      const tool = host.ai() ?? (() => { throw new ForgeAgentError('UNSUPPORTED', 'The AI Navigation paint brush is not available on this page'); })();
      const kind = AI_PAINT_KINDS.find((k) => k.kind === args['kind']) ?? bad(`kind: one of ${AI_PAINT_KINDS.map((k) => k.kind).join(', ')}`);
      const soil = (args['soil'] as number | undefined) ?? kind.soils[0]!;
      if (!kind.soils.includes(soil)) bad(`soil ${soil} is not a ${kind.kind} soil (its soils: ${kind.soils.join(', ')})`);
      const size = (args['size'] as number | undefined) ?? AI_BRUSH_SIZES[0];
      if (!(AI_BRUSH_SIZES as readonly number[]).includes(size)) bad(`size: one of ${AI_BRUSH_SIZES.join(', ')}`);
      const out = tool.agentPaint(points, soil, size);
      return out ? { ...out, kind: kind.kind, soil } : bad('points: no AI cell under any of them (an AI map is drawn on a disc map; editor.mode navigation shows it)');
    }
    default: throw new ForgeAgentError('UNKNOWN_OPERATION', operation);
  }
}
