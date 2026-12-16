import { Vector3 } from 'three';
import { pathSettingsOf, type PathRangeXyz, type PathRecord, type PathSettings } from '../pathTool';
import { ForgeAgentError } from './api';

/**
 * A browser adaptation (FG.R2: the game has no editor; an agent instrument, no original): the agent's hands on the Path
 * tool (2026-12-13: "ok add the mcp for it") -- the tool's own code (`../pathTool` `PathTool`'s `add`, `change`,
 * `reverseAt`, `bake`, `remove`), each one undo step of the page's history, as the person's click is. The fields go by
 * the Tool panel's words (Snap to surface, Follow slope, Turn with path, Trim), not the record's (`tilt`, `fixed`,
 * `trim`); every value held to the panel's own bounds (`pathSettingsOf`). Nothing here is a new action.
 */

export const AGENT_PATH_OPERATIONS = ['path.list', 'path.draw', 'path.set', 'path.reverse', 'path.bake', 'path.delete'] as const;
/** The operations that only read. */
export const AGENT_PATH_READS: readonly string[] = ['path.list'];

/** What the facade asks of the page: the Path tool itself. */
export interface ForgeAgentPaths {
  records(): PathRecord[];
  /** The next path's settings, as the Tool panel shows them with no path selected. */
  nextSettings(): PathSettings;
  selected(): number | null;
  add(points: readonly Vector3[], closed: boolean, over?: Partial<PathSettings>): Promise<number | null>;
  change(i: number, c: Partial<PathRecord>): Promise<boolean>;
  reverseAt(i: number): Promise<boolean>;
  bake(i: number): boolean;
  remove(i: number): boolean;
}

type Xyz = [number, number, number];
/** The Tool panel's word for each record field the agent sets (its value turned over where the panel's is the opposite). */
const FIELDS: readonly { word: string; field: keyof PathSettings; flip?: true }[] = [
  { word: 'assets', field: 'assets' }, { word: 'mode', field: 'mode' }, { word: 'placeAs', field: 'placeAs' }, { word: 'fit', field: 'fit' },
  { word: 'count', field: 'count' }, { word: 'spacing', field: 'spacing' }, { word: 'spacingMax', field: 'spacingMax' }, { word: 'spacingLock', field: 'spacingLock' },
  // Snap to surface: the record's `tilt` is its opposite (tilted along the line, not seated on the ground).
  { word: 'snapToSurface', field: 'tilt', flip: true }, { word: 'followSlope', field: 'slope' },
  // Turn with path: the record's `fixed` (one heading for every piece) is its opposite.
  { word: 'turnWithPath', field: 'fixed', flip: true }, { word: 'maxSlope', field: 'maxSlope' },
  // Offset, Rotate and Scale (2026-12-16): each the panel's Min and Max rows, with the lock at the Min row's end.
  { word: 'offset', field: 'randomOffset' }, { word: 'rotate', field: 'randomRotate' }, { word: 'scale', field: 'randomScale' },
  { word: 'offsetLock', field: 'offsetLock' }, { word: 'rotateLock', field: 'rotateLock' }, { word: 'scaleLock', field: 'scaleLock' },
  { word: 'order', field: 'order' }, { word: 'seed', field: 'seed' },
  // Trim: the record's `trim` (the panel's Inset from 2026-12-13 to 2026-12-16).
  { word: 'trim', field: 'trim' }, { word: 'skip', field: 'skip' }, { word: 'gaps', field: 'gaps' }, { word: 'rows', field: 'rows' },
];

const bad = (why: string): never => { throw new ForgeAgentError('INVALID_ARGUMENT', why); };

/** A path's settings in the Tool panel's words. */
function wordsOf(s: PathSettings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const { word, field, flip } of FIELDS) out[word] = flip ? !s[field] : JSON.parse(JSON.stringify(s[field]));
  return out;
}

/**
 * The fields `args` names, in the record's terms, each held to the panel's bounds: laid over `base` (the path's own, or
 * the next path's) and read back through the kept settings' reader, so a value out of bounds is clamped as the panel's.
 */
function changeOf(args: Record<string, unknown>, base: PathSettings): Partial<PathSettings> {
  const raw: Record<string, unknown> = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
  const named: (keyof PathSettings)[] = [];
  for (const { word, field, flip } of FIELDS) {
    if (args[word] === undefined) continue;
    raw[field] = flip ? !args[word] : args[word];
    named.push(field);
  }
  // Spacing's Min and Max kept together, with their lock: locked, a spacing sets both; a Max apart from the Min unlocks
  // it (unless the lock is named); a Min raised past the Max takes the Max with it, as the panel's row does.
  if (named.includes('spacing') || named.includes('spacingMax') || named.includes('spacingLock')) {
    const locked = named.includes('spacingLock') ? raw['spacingLock'] === true : base.spacingLock;
    if (locked && !named.includes('spacingMax')) raw['spacingMax'] = raw['spacing'];
    else if (!named.includes('spacingLock') && raw['spacingMax'] !== raw['spacing']) raw['spacingLock'] = false;
    if (typeof raw['spacing'] === 'number' && typeof raw['spacingMax'] === 'number' && raw['spacing'] > raw['spacingMax']) raw['spacingMax'] = raw['spacing'];
    for (const f of ['spacing', 'spacingMax', 'spacingLock'] as const) if (!named.includes(f)) named.push(f);
  }
  // Offset's, Rotate's and Scale's ranges with their locks, as their rows: locked, Max is Min; a Max apart from its Min
  // unlocks it (unless the lock is named).
  for (const [range, lock] of [['randomOffset', 'offsetLock'], ['randomRotate', 'rotateLock'], ['randomScale', 'scaleLock']] as const) {
    if (!named.includes(range) && !named.includes(lock)) continue;
    const r = raw[range] as PathRangeXyz;
    const apart = Array.isArray(r) && Array.isArray(r[0]) && Array.isArray(r[1]) && r[0].some((c, k) => c !== r[1][k]);
    if (!named.includes(lock) && named.includes(range)) raw[lock] = !apart && base[lock];
    if (raw[lock] === true && Array.isArray(r) && Array.isArray(r[0])) raw[range] = [[...r[0]], [...r[0]]];
    for (const f of [range, lock] as const) if (!named.includes(f)) named.push(f);
  }
  if (Array.isArray(args['assets']) && !(args['assets'] as unknown[]).length) bad('assets: a path always has a piece (assets.browse lists the props)');
  const held = pathSettingsOf(JSON.stringify(raw));
  const out: Partial<PathSettings> = {};
  for (const f of named) (out as Record<string, unknown>)[f] = held[f];
  return out;
}

const pointsOf = (v: unknown): Vector3[] | undefined => (Array.isArray(v) ? (v as Xyz[]).map((p) => new Vector3(p[0], p[1], p[2])) : undefined);
const xyz = (p: Vector3): Xyz => [p.x, p.y, p.z];

/** One path operation run, its arguments already checked against their schema; what the schema cannot say refused by name. */
export async function runAgentPath(tool: ForgeAgentPaths, operation: string, args: Record<string, unknown>): Promise<unknown> {
  const recs = tool.records();
  const index = args['index'] as number | undefined;
  const at = (): PathRecord => (index !== undefined ? recs[index] : undefined)
    ?? (() => { throw new ForgeAgentError('NOT_FOUND', `No path ${index ?? '(no index)'} (path.list lists them)`); })();
  switch (operation) {
    case 'path.list': {
      const picked = tool.selected();
      return { paths: recs.map((r, i) => ({ index: i, name: r.name, folder: r.folder.name.replace(/^folder /, ''), selected: i === picked,
        closed: r.closed, points: r.points.map(xyz), ...wordsOf(r) })) };
    }
    case 'path.draw': {
      const points = pointsOf(args['points'])!;
      const closed = args['closed'] === true;
      if (closed && points.length < 3) bad('closed: a closed path needs three points or more');
      // The next path's settings: what the Tool panel shows with no path selected (the defaults, its pieces and mode kept).
      const over = changeOf(args, tool.nextSettings());
      const i = await tool.add(points, closed, over);
      if (i === null) bad('assets: no piece to lay -- name one (assets.browse lists the props) or choose one in the Tool panel');
      return { index: i, name: tool.records()[i!]!.name };
    }
    case 'path.set': {
      const r = at();
      const points = pointsOf(args['points']);
      const closed = args['closed'] as boolean | undefined;
      if ((closed ?? r.closed) && (points?.length ?? r.points.length) < 3) bad('closed: a closed path needs three points or more');
      const change: Partial<PathRecord> = { ...changeOf(args, r) };
      if (points) change.points = points;
      if (closed !== undefined) change.closed = closed;
      await tool.change(index!, change);
      return { index, name: r.name };
    }
    case 'path.reverse': { const { name } = at(); await tool.reverseAt(index!); return { index, name }; }
    case 'path.bake': { const { name } = at(); tool.bake(index!); return { baked: name, folder: `Baked ${name}` }; }
    case 'path.delete': { const { name } = at(); tool.remove(index!); return { deleted: name }; }
    default: throw new ForgeAgentError('UNKNOWN_OPERATION', operation);
  }
}
