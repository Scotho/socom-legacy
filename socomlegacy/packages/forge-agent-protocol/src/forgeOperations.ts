import { CAMERA_SHOT_HOLD_ADAPTATION, CAMERA_SHOT_POINTS_ADAPTATION, CAMERA_SHOT_SECONDS_ADAPTATION, LIMITS } from './limits.js';
import { arbitraryObject, authoredId, choice, flag, integer, number, objectOf, point, refs, size, text, type JsonSchema } from './schema.js';

/**
 * AX-1 (contract C1, ruling AX.R6; a browser adaptation): the Forge page's operations and their argument schemas, moved
 * unchanged from `viewer/src/forge/agent/api.ts` (which re-exports them as `FORGE_AGENT_OPERATIONS` and validates against
 * them) so the gateway can publish them before pairing (`./manual.ts`).
 */
export type ForgePermission = 'inspect' | 'edit' | 'import' | 'test' | 'diagnose';
/** The private Forge Play pad lanes (moved from `viewer/src/forge/agent/play.ts`, which re-exports them). */
export const FORGE_PLAY_AXES = ['moveX', 'moveY', 'lookX', 'lookY'] as const;
export const FORGE_PLAY_BUTTONS = ['jump', 'crouch', 'prone', 'stance', 'fire', 'reload', 'action', 'swap1', 'swap2'] as const;
/** The Play inputs `forge.input` forwards (`viewer/src/agent/forgeTarget.ts`); the rest of Play is its own wire operations. */
export const FORGE_INPUT_OPERATIONS = ['input.set', 'input.release', 'action.press', 'action.hold', 'action.release', 'action.cancel',
  'equipment.equip', 'armory.key'] as const;
const entityEdits = ['zone.place', 'marker.place', 'spawner.place'] as const;
/**
 * FCW-32 round 2 (the review's F3; a browser adaptation): the most a rules pack carried inline (`rules.export`'s answer,
 * `rules.import`'s files) may take: the control channel's bound (`LIMITS.controlBytes`) less the request's and the
 * result's own room. Past it, the pack travels in the layout's chunked export (`forge.export.begin`), whose envelope
 * carries the rules; the target refuses an inline export past it by name (`RULES_TOO_LARGE`). The import's bound is the
 * WHOLE request's JSON-escaped size (every member's quotes, newlines and non-ASCII count as their escaped bytes, up to 8
 * members), refused by name at the target and at the gateway's sender; the schema's per-member `maxLength` (UTF-16
 * characters) is only its first, cheaper check.
 */
export const RULES_INLINE_BYTES = LIMITS.controlBytes - 4096;
const rulesEdits = ['rules.new', 'rules.set', 'rules.rule.set', 'rules.rule.delete', 'rules.variable.set', 'rules.variable.delete', 'rules.config.set', 'rules.clear'] as const;
const starterArguments = objectOf({ id: choice('arena', 'crate-stack', 'frostfire-trees', 'static-mood', 'demolition'),
  coverRef: text, crateRef: text, treeRefs: { type: 'array', items: text, maxItems: 16, uniqueItems: true } }, ['id']);
/**
 * AX-17 (plan item 17; a browser adaptation, product track): the instrument bounds of `world.probe` (`forge.probe` on the
 * wire). Bounded work only -- the largest `free` radius and `ray` length in game units, the most grid samples a `free`
 * probe takes (a finer step is widened to fit), the most candidates it answers, and the wall-clock budget past which it
 * answers what it has, marked partial. None is a simulation value: the probe reads the editor's placement collision and
 * never certifies traversability.
 */
export const FORGE_PROBE_LIMITS = Object.freeze({ radius: 2000, ray: 16000, samples: 1024, candidates: 32, budgetMs: 50 });
/** AX-17: a world plan point [x, z] in game units. */
const planPoint: JsonSchema = { type: 'array', items: number, minItems: 2, maxItems: 2 };
const probeArguments = objectOf({
  kind: choice('ground', 'ray', 'free'),
  at: planPoint, below: number, from: point, to: point, near: point,
  radius: { type: 'number', minimum: 0, maximum: 100_000 },
  footprint: { type: 'array', items: size, minItems: 2, maxItems: 2 },
  step: { type: 'number', minimum: 1, maximum: 1000 },
  limit: integer(1, FORGE_PROBE_LIMITS.candidates),
}, ['kind']);
/** Geometry mode's vocabulary, as the viewer's (`viewer/src/forge/agent/geometry.ts`, `../geometry/blockShapes`), held equal by its test. */
export const GEOMETRY_MODES = ['object', 'point', 'edge', 'face'] as const;
export const GEOMETRY_LAYERS = ['geometry', 'collision'] as const;
export const GEOMETRY_SHAPES = ['block', 'quad', 'ramp', 'pyramid', 'cylinder', 'pipe', 'spike', 'sphere', 'torus', 'stairs', 'ladder', 'railing',
  'column', 'arch', 'doorway', 'window', 'room', 'roof'] as const;
export const GEOMETRY_TOOLS = ['extrude', 'inset', 'bevel', 'extend', 'thicken', 'bridge', 'fill', 'loopcut', 'connect', 'subdivide',
  'merge', 'collapse', 'mergemeshes', 'separate', 'flip', 'snapgrid', 'snapvert', 'snapedge', 'dissolve', 'delete',
  'selectall', 'invert', 'grow', 'shrink', 'loop', 'ring', 'ribs', 'copy', 'paste',
  'displace', 'undisplace', 'bakedisplace', 'levelup', 'leveldown', 'displacement', 'texture', 'vertexpaint', 'select'] as const;
/** The Displacement brush's modes and its Normal Modes an agent drives (`viewer/src/forge/geometry/displacement` `SculptMode`; Screen left out: the camera's). */
export const SCULPT_MODES = ['raise', 'lower', 'move', 'smooth', 'flatten', 'ramp', 'terrace', 'noise', 'set', 'erase'] as const;
export const SCULPT_NORMALS = ['average', 'press', 'x', 'y', 'z'] as const;
export const BRUSH_FALLOFFS = ['smooth', 'linear', 'constant'] as const;
/** A brush's path: world points [x, y, z] in game units, on or near the surface. */
const brushPath: JsonSchema = { type: 'array', items: point, minItems: 1, maxItems: 256 };
const brushRadius: JsonSchema = { type: 'number', minimum: 0.01, maximum: 1000 };
const brushStrength: JsonSchema = { type: 'number', minimum: 0, maximum: 1 };
/** A plan corner [x, z] in game units. */
export const EDIT_MODES = ['object', 'geometry', 'navigation'] as const;
export const EDIT_LAYERS = ['geometry', 'collision'] as const;
export const ASSET_TABS = ['props', 'door', 'ladder', 'turret', 'barrier', 'switch', 'gate', 'flare', 'sound', 'effect', 'ambient', 'texture'] as const;
/** A pointer's point: a world [x, y, z], or a screen [x, y] (-1..1 each way) with space 'screen'. */
const pointerPoint: JsonSchema = { type: 'array', items: number, minItems: 2, maxItems: 3 };
const pointerShape = {
  space: choice('world', 'screen'), button: choice('left', 'right', 'middle'),
  modifiers: objectOf({ shift: flag, ctrl: flag, alt: flag }, []),
};
const planCorner: JsonSchema = { type: 'array', items: number, minItems: 2, maxItems: 2 };
/**
 * The Path tool's settings (2026-12-13: "ok add the mcp for it"; a browser adaptation, FG.R2), in the Tool panel's words
 * (viewer/src/forge/agent/paths.ts): each held to the panel's own bounds by the page, a value out of them clamped as there.
 */
const pathXyz: JsonSchema = { type: 'array', items: number, minItems: 3, maxItems: 3 };
const pathPair: JsonSchema = { type: 'array', items: number, minItems: 2, maxItems: 2 };
const pathRange: JsonSchema = { type: 'array', items: pathXyz, minItems: 2, maxItems: 2 };
const pathPoints: JsonSchema = { type: 'array', items: point, minItems: 2, maxItems: 512 };
const pathSettings = {
  assets: { type: 'array', items: { ...text, maxLength: 160 }, minItems: 1, maxItems: 16 }, mode: choice('spline', 'line'),
  placeAs: choice('prop', 'clutter'), fit: choice('stretch', 'repeat', 'spaced', 'count'), count: integer(1, 1000), spacing: number, spacingMax: number,
  snapToSurface: flag, followSlope: flag, turnWithPath: flag, maxSlope: { type: 'number', minimum: 0, maximum: 90 },
  offset: pathRange, rotate: pathRange, scale: pathRange, offsetLock: flag, rotateLock: flag, scaleLock: flag, spacingLock: flag,
  order: choice('alternate', 'random'), seed: integer(0, 2147483647), trim: pathPair, skip: pathPair, gaps: pathPair, rows: pathPair,
};
const pathIndex = objectOf({ index: integer(0, 9999) }, ['index']);
/**
 * A project asset's file as an agent sends it (a browser adaptation, no original): its own name (its extension says its
 * kind: .glb a model, .png/.jpg a texture, .wav/.ogg/.mp3 a sound) and its bytes as standard base64 -- inline while the
 * whole request fits the control channel, else up to `LIMITS.transferBytes` through the chunked import's envelope.
 */
export const ASSET_FILE_SCHEMA = objectOf({ name: { type: 'string', minLength: 1, maxLength: 160 }, data: { type: 'string', maxLength: Math.ceil(LIMITS.transferBytes / 3) * 4 } });
/**
 * A model's import-window settings (`viewer/src/forge/modelImport.ts` `ModelImportSettings`), each its window's own
 * values; any left out is the window's default for the file. A geometry model's surface and texture stem are set in
 * the window alone.
 */
export const MODEL_IMPORT_SETTINGS_SCHEMA = objectOf({
  as: choice('prop', 'geometry'), name: { type: 'string', minLength: 1, maxLength: 60 }, scale: { type: 'number', minimum: 0.0001, maximum: 10_000 },
  units: choice('metre', 'centimetre', 'inch', 'gameUnit'), up: choice('+Y', '+Z', '+X'), rotate: { type: 'integer', enum: [0, 90, 180, 270] },
  pivot: choice('keep', 'bottomCentre', 'centre'), solid: flag, textures: flag, flip: flag, doubleSided: choice('file', 'on', 'off'),
  weld: { type: 'number', minimum: 0, maximum: 1000 }, hull: choice('box', 'convex'), vertexColors: flag,
}, []);
const op = <Name extends string>(name: Name, permission: ForgePermission, description: string, inputSchema = objectOf()) =>
  ({ name, permission, description, inputSchema, mutates: permission !== 'inspect' && permission !== 'diagnose' });
/** This is the complete dispatch allowlist; no property names, global hooks or server-backed commands pass through. */
export const FORGE_OPERATIONS = [
  op('layout.read', 'inspect', 'Read v2 recipe and revision-scoped refs'),
  op('layout.export', 'inspect', 'Export v2 recipe as JSON data'),
  op('catalogue.read', 'inspect', 'Read loaded assets, characters, archives and readiness'),
  op('starters.list', 'inspect', 'Discover six authored browser-adaptation starter recipes and their requirements; select the actual base first'),
  op('starters.preview', 'inspect', 'Plan a starter on the currently loaded base without editing; actual source, floor and proposed-hull diagnostics can block it', starterArguments),
  op('starters.apply', 'import', 'Validate a starter on the current base and atomically import it as one undoable edit at expectedRevision', starterArguments),
  op('assets.query', 'inspect', 'Query loaded palette prototypes: actual visual bounds and collision roles, never name-based solidity', objectOf({
    query: text, archive: text, role: choice('visual', 'ground-surface', 'wall-surface'),
    limit: { type: 'integer', minimum: 1, maximum: 100 }, cursor: { type: 'string', maxLength: 2048 },
  }, [])),
  op('placement.check', 'diagnose', 'Inspect a queried asset proposal without placing it; bounds-only overlap and sampled hull probes cannot certify traversability', objectOf({ ref: text, at: point, yaw: number }, ['ref', 'at'])),
  // AX-17 (a browser adaptation): a read-only spatial diagnostic over the collision and bounds the placement check reads.
  op('world.probe', 'diagnose', "Probe the editor's placement collision without changing anything: ground {at:[x,z], below?} the highest ground under a plan point and what it is (the base, or a piece ref); ray {from, to} the first hit along a segment (point, normal, what it hit); free {near, radius, footprint?:[w,d], step?, limit?} ground points within radius whose footprint overlaps no placed piece's bounds (plan view), nearest first. A diagnostic that never certifies traversability", probeArguments),
  op('issues.read', 'inspect', 'Read latest map check issues'),
  op('saves.list', 'inspect', 'Read named browser saves'),
  op('request.receipt', 'inspect', 'Recover a retained request result', objectOf({ requestId: text })),
  op('layout.import', 'import', 'Atomically import a v1 layout or v2 recipe and its base as one undoable edit', objectOf({ layout: arbitraryObject })),
  op('layout.new', 'edit', 'Clear the current base as one undoable edit'),
  op('layout.base', 'edit', 'Stage and change base as one undoable edit', objectOf({ base: arbitraryObject })),
  op('layout.name', 'edit', 'Set recipe name', objectOf({ name: { ...text, maxLength: 48 } })),
  // The saved measurements (2026-12-11: "save measurements ... show them in the outliner"; a browser adaptation, FG.R2):
  // the layout's own, sent to no lobby; each one undo step, as the Outliner's rows and the viewport's handles.
  op('measure.list', 'inspect', 'List the saved measurements (the Outliner\'s Measurements folder): each its index, name, mode, world points [x, y, z] in game units, area plane, hidden, and its numbers as its label says them'),
  op('measure.add', 'edit', 'Save a measurement as the Measure tool does: mode line (2 points), path (2 to 64), angle (3, the corner second), height (1: its point, the surface straight below found), area (2 opposite corners on the plane facing plane x, y or z, default y). name defaults to the next "Measurement N"', objectOf({
    mode: choice('line', 'path', 'angle', 'height', 'area'), points: { type: 'array', items: point, minItems: 1, maxItems: 64 },
    name: { ...text, maxLength: 48 }, plane: choice('x', 'y', 'z'), hidden: flag,
  }, ['mode', 'points'])),
  op('measure.set', 'edit', 'Change a saved measurement by its index (measure.list): its name, its points (as many as its mode takes), an area\'s plane, or hidden (the Outliner\'s eye)', objectOf({
    index: integer(0, 9999), name: { ...text, maxLength: 48 }, points: { type: 'array', items: point, minItems: 1, maxItems: 64 }, plane: choice('x', 'y', 'z'), hidden: flag,
  }, ['index'])),
  // The Path tool (2026-12-13: "ok add the mcp for it"; a browser adaptation, FG.R2): its own code, each edit one undo step.
  op('path.list', 'inspect', 'List the Path tool\'s paths: index, name, folder, selected, closed, points, and settings as path.draw takes them'),
  op('path.draw', 'edit', 'Draw a path as the Path tool does: assets (prop refs; else the Tool panel\'s) laid along points (closed needs 3) in a new folder. fit: stretch, repeat, spaced (one on every point), count. spacing the gap (its Min); spacingMax above it makes each gap random between the two (by seed). spacingLock: one spacing for Min and Max (default on; a spacingMax apart unlocks it). offset, rotate, scale: [[min X,Y,Z], [max X,Y,Z]], each piece drawn between them (by seed); offsetLock/rotateLock/scaleLock (default on) keep max = min, a max apart unlocks it. trim [start, end] (the line shortened at its ends), skip [first, last], gaps [on, off], rows [count, spacing]; unnamed settings default', objectOf({
    points: pathPoints, closed: flag, ...pathSettings,
  }, ['points'])),
  op('path.set', 'edit', 'Change a path by index: points (handles reset), closed, or any path.draw setting; one undo step. Pieces are never edited by hand: bake first', objectOf({
    index: integer(0, 9999), points: pathPoints, closed: flag, ...pathSettings,
  }, ['index'])),
  op('path.reverse', 'edit', 'Reverse a path by index', pathIndex),
  op('path.bake', 'edit', 'Bake a path by index: its pieces left as ordinary objects in a "Baked Path N" folder', pathIndex),
  op('path.delete', 'edit', 'Delete a path by index, its folder and pieces with it', pathIndex),
  // The Scatter brush and the AI Navigation paint brush (2026-12-13: "Yes, add them"; a browser adaptation, FG.R2): each
  // brush's own stroke along world points (on or near the surface), one undo step; its props, soil and settings the stroke's alone.
  op('scatter.stroke', 'edit', 'Scatter props along world points as the Scatter brush\'s drag does, one undo step: assets (prop refs; else the Scatter panel\'s), or erase: true to take out placed props in the circle. Settings: radius, density, spacing, randomYaw, randomScale, scaleMin, scaleMax, alignToSurface, noOverlap, maxSlope, placeAs', objectOf({
    points: brushPath, erase: flag, assets: { type: 'array', items: { ...text, maxLength: 160 }, minItems: 1, maxItems: 64 },
    radius: { type: 'number', minimum: 1, maximum: 2000 }, density: integer(1, 50), spacing: { type: 'number', minimum: 0, maximum: 1000 },
    randomYaw: flag, randomScale: flag, scaleMin: { type: 'number', minimum: 0.05, maximum: 20 }, scaleMax: { type: 'number', minimum: 0.05, maximum: 20 },
    alignToSurface: flag, noOverlap: flag, maxSlope: { type: 'number', minimum: 0, maximum: 90 }, placeAs: choice('clutter', 'prop'),
  }, ['points'])),
  // The Scatter panel's Clear (2026-12-16): everything in the Outliner's Scatter folder taken out, one undo step.
  op('scatter.clear', 'edit', 'Remove every scattered object (everything in the Outliner\'s Scatter folder) as the Scatter panel\'s Clear does, one undo step; returns how many went'),
  // The Place tool (2026-12-16): one prop at each point as its click places one, each one undo step.
  op('place.click', 'edit', 'Place one prop at each world point as the Place tool\'s click does (one undo step each): assets (prop refs; else the Place panel\'s), or erase: true to take out the placed props near each point as its Shift+drag does (one undo step). Settings: order (alternate: the assets in their order, a point each; random: one at random per point), placeAs (prop, clutter), randomYaw, alignToSurface (the Place panel\'s; a point given here stands upright), scaleLock (one scale, scaleMin, for every prop; off: random between scaleMin and scaleMax), scaleMin, scaleMax', objectOf({
    points: brushPath, erase: flag, assets: { type: 'array', items: { ...text, maxLength: 160 }, minItems: 1, maxItems: 64 },
    placeAs: choice('clutter', 'prop'), order: choice('alternate', 'random'), randomYaw: flag, alignToSurface: flag, scaleLock: flag, scaleMin: { type: 'number', minimum: 0.05, maximum: 20 }, scaleMax: { type: 'number', minimum: 0.05, maximum: 20 },
  }, ['points'])),
  op('ai.paint', 'edit', 'Paint AI Navigation cells along world points as the AI brush\'s Paint does, one undo step: kind (walkable, stairs, climb, steep, water, blocked, collision), soil (one of that kind\'s; default its first), size (1, 3, 5 or 9 cells across)', objectOf({
    points: brushPath, kind: choice('walkable', 'stairs', 'climb', 'steep', 'water', 'blocked', 'collision'), soil: integer(0, 255), size: integer(1, 9),
  }, ['points', 'kind'])),
  // The Outliner's folders (2026-12-13: "Yes, add them"; a browser adaptation, FG.R2): its own functions, each one undo step.
  op('folder.list', 'inspect', 'List the Outliner\'s folders: index, name, parent folder, refs and folders directly in it, and its path\'s name if a Path tool folder'),
  op('folder.new', 'edit', 'Make a folder (name, else "Folder N") holding refs and folders (by index), where the first was', objectOf({
    name: { ...text, maxLength: 48 }, refs, folders: { type: 'array', items: integer(0, 9999), maxItems: 256 },
  }, [])),
  op('folder.rename', 'edit', 'Rename a folder by index', objectOf({ index: integer(0, 9999), name: { ...text, maxLength: 48 } }, ['index', 'name'])),
  op('folder.move', 'edit', 'Put refs and folders (by index) inside folder into, or at the top without into; world places kept', objectOf({
    refs, folders: { type: 'array', items: integer(0, 9999), maxItems: 256 }, into: integer(0, 9999),
  }, [])),
  op('folder.ungroup', 'edit', 'Take a folder out by index, what it held kept where it was; a path\'s folder refused (path.bake)', objectOf({ index: integer(0, 9999) }, ['index'])),
  op('folder.delete', 'edit', 'Delete a folder by index with everything in it', objectOf({ index: integer(0, 9999) }, ['index'])),
  op('measure.delete', 'edit', 'Delete a saved measurement by its index (measure.list); every one with all: true', objectOf({ index: integer(0, 9999), all: flag }, [])),
  op('layout.batch', 'edit', 'Stage multiple edits as one undo step; destructive ref reindexing is refused before later ref writes', objectOf({ edits: {
    type: 'array', minItems: 1, maxItems: 100, items: objectOf({ operation: choice('layout.name', 'piece.place', 'piece.move', 'piece.rotate', 'piece.delete', 'piece.lock', 'piece.unlock', 'piece.hide', 'piece.restore', 'spawn.place', 'respawn.place', 'flare.place', 'hostage.place', 'extraction.place', 'point.place', 'view.place', 'turret.place', 'door.place', 'gate.place', 'barrier.place', 'placement.set', 'bomb.place', 'objectives.set', 'settings.set', 'type.set', ...entityEdits, ...rulesEdits), args: arbitraryObject }),
  } })),
  op('piece.place', 'edit', 'Place an asset using the existing piece library', objectOf({ asset: text, at: point, yaw: number }, ['asset', 'at'])),
  op('piece.move', 'edit', 'Move revision-scoped refs by a delta', objectOf({ refs, delta: point })),
  op('piece.rotate', 'edit', 'Turn refs as a group about their centre in radians', objectOf({ refs, yaw: number })),
  op('piece.delete', 'edit', 'Delete unlocked refs', objectOf({ refs })),
  op('piece.lock', 'edit', 'Lock refs', objectOf({ refs })),
  op('piece.unlock', 'edit', 'Unlock refs', objectOf({ refs })),
  op('piece.hide', 'edit', 'Hide base placement keys in the layout', objectOf({ keys: refs })),
  op('piece.restore', 'edit', 'Restore hidden base placement keys', objectOf({ keys: refs })),
  op('selection.set', 'edit', 'Select unlocked revision-scoped refs', objectOf({ refs })),
  op('selection.move', 'edit', 'Move current selection by delta', objectOf({ delta: point })),
  op('selection.rotate', 'edit', 'Turn current selection about centre in radians', objectOf({ yaw: number })),
  op('selection.copy', 'edit', 'Copy selection with the editor clipboard'),
  op('selection.paste', 'edit', 'Paste editor clipboard at a world point', objectOf({ at: point })),
  op('selection.duplicate', 'edit', 'Duplicate selection as one undoable edit', objectOf({ delta: point }, [])),
  op('spawn.place', 'edit', 'Place a team spawn', objectOf({ team: choice('A', 'B'), at: point, yaw: number }, ['team', 'at'])),
  op('flare.place', 'edit', "Place a flare: a copy of one of a disc map's facade nodes (a glow the game turns to the camera), by its archive and node name; a browser adaptation", objectOf({ source: { type: 'string', pattern: '^[A-Z]{1,3}\\d{1,3}$' }, name: { type: 'string', maxLength: 48 }, at: point }, ['source', 'name', 'at'])),
  op('respawn.place', 'edit', "Place a team respawn point, beside the map's own respawn records; a browser adaptation", objectOf({ team: choice('A', 'B'), at: point, yaw: number }, ['team', 'at'])),
  op('hostage.place', 'edit', "Place a hostage beside the base map's own; Escort or Extraction only (a browser adaptation)", objectOf({ at: point, yaw: number, name: { type: 'string', maxLength: 32 } }, ['at'])),
  op('extraction.place', 'edit', "Place an extraction zone (Safety, Safety2...) beside the base map's own; Extraction only (a browser adaptation)", objectOf({ at: point, size: { type: 'array', minItems: 2, maxItems: 2, items: number }, name: { type: 'string', maxLength: 32 } }, ['at'])),
  op('point.place', 'edit', 'Place a tactical point (kind 1 a nav point the compass marks; named Charlie, Delta... by default); a browser adaptation', objectOf({ at: point, name: { type: 'string', maxLength: 32 }, kind: { type: 'integer', minimum: 0, maximum: 31 } }, ['at'])),
  op('view.place', 'edit', 'Place a spectator view: a camera place, yaw and pitch in degrees (named View1... by default); a browser adaptation', objectOf({ at: point, yaw: number, pitch: number, name: { type: 'string', maxLength: 32 } }, ['at'])),
  op('turret.place', 'edit', "Place a turret: a copy of a disc map's own (its archive and node name; Crossroads' RMG by default) at a place, facing yaw radians; a browser adaptation", objectOf({ at: point, yaw: number, source: { type: 'string', maxLength: 8 }, name: { type: 'string', maxLength: 48 } }, ['at'])),
  op('gate.place', 'edit', "Place a gate: a copy of a disc map's own access object with a sliding gate (its archive and root node; Death Trap's access1 by default) -- its lever prompt at the gate, C4 wrecks it -- at a place, turned yaw radians; a browser adaptation", objectOf({ at: point, yaw: number, source: { type: 'string', maxLength: 8 }, name: { type: 'string', maxLength: 48 } }, ['at'])),
  op('barrier.place', 'edit', "Place a C4 barrier: a copy of a disc map's own access object (its archive and root node; Vigilance's access1 by default) that C4 or an RPG wrecks, at a place, turned yaw radians; a browser adaptation", objectOf({ at: point, yaw: number, source: { type: 'string', maxLength: 8 }, name: { type: 'string', maxLength: 48 } }, ['at'])),
  op('door.place', 'edit', "Place a door: a copy of a disc map's own (its archive and node; Frostfire's bdoor_4 by default), its hinge at a place, turned yaw radians from that door's own; a browser adaptation", objectOf({ at: point, yaw: number, source: { type: 'string', maxLength: 8 }, name: { type: 'string', maxLength: 48 } }, ['at'])),
  op('placement.set', 'edit', "Set one field a placement keeps: a zone's name, width or depth; a spawn's team; a bomb site's range or elevation; a hostage's character, the base's own key or another disc map's as <map>:<character>; a piece's pitch or roll (whole degrees, the pitch -90..90) or scale (a number or [x, y, z], each 0.1..4 on 0.01), clamped and rounded as the Inspector's (a browser adaptation)", objectOf({ ref: text, field: choice('name', 'character', 'model', 'kind', 'yaw', 'pitch', 'roll', 'scale', 'width', 'depth', 'team', 'side', 'type', 'range', 'elevation'), value: {} })),
  op('bomb.place', 'edit', 'Replace unlocked bomb start or team sites. kind seal is where SEALs plant; terrorist is where Terrorists plant, matching the editor tools.', objectOf({ kind: choice('start', 'seal', 'terrorist'), at: point, yaw: number }, ['kind', 'at'])),
  op('objectives.set', 'edit', 'Validate and set authored objectives', objectOf({ objectives: arbitraryObject })),
  op('settings.set', 'edit', 'Validate and merge existing Forge settings', objectOf({ settings: arbitraryObject })),
  op('type.set', 'edit', 'Choose authored game type; 0 means map own', objectOf({ type: { type: 'integer', minimum: 0, maximum: 5 } })),
  op('view.set', 'edit', 'Set existing drawing toggle', objectOf({ toggle: choice('wireframe', 'untextured', 'collision', 'bounds', 'measures', 'grid', 'spawns', 'fog', 'shadows', 'detail', 'billboards', 'alternate', 'blendgraded', 'engineorder', 'ps2'), on: flag })),
  op('camera.pose', 'edit', 'Set editor camera pose: x, y, z in game units; yaw and pitch in degrees (pitch -35 looks down)', objectOf({ x: number, y: number, z: number, yaw: number, pitch: number })),
  op('camera.look', 'edit', 'Look from a world point at another', objectOf({ from: point, to: point })),
  op('camera.focus', 'edit', 'Focus a revision-scoped placement', objectOf({ ref: text })),
  op('camera.objective', 'edit', 'Focus a named point of the base map (bomb start, bomb site, spawn <side>:<index>, hostage, extraction; forge.catalogue section objectivePoints lists them), optionally changing map; prefer an exact name: a fragment may match several points; refuses absent or ambiguous names', objectOf({ archive: text, name: text }, ['name'])),
  // R5-A (a browser adaptation): the cinematic camera -- view only, never the layout; `edit`, as the camera controls
  // above, so a test-only grant gains no Build camera mutation. A stop needs no revision: it is never refused as stale.
  op('camera.shot', 'edit', 'Play one smooth camera shot in Build, submitted once: points [{at, look}] (2..64, inside the map), seconds 1..120, optional hold 0..10 at the last point. The page drives it frame by frame; a second shot replaces it; manual input, Stop, a mode or map change end it', objectOf({
    points: { type: 'array', minItems: CAMERA_SHOT_POINTS_ADAPTATION.min, maxItems: CAMERA_SHOT_POINTS_ADAPTATION.max, items: objectOf({ at: point, look: point }) },
    seconds: { type: 'number', minimum: CAMERA_SHOT_SECONDS_ADAPTATION.min, maximum: CAMERA_SHOT_SECONDS_ADAPTATION.max },
    hold: { type: 'number', minimum: CAMERA_SHOT_HOLD_ADAPTATION.min, maximum: CAMERA_SHOT_HOLD_ADAPTATION.max },
  }, ['points', 'seconds'])),
  { ...op('camera.stop', 'edit', 'End the running camera shot; answers the stopped shot id or null'), mutates: false },
  op('camera.status', 'inspect', 'Read the camera shot: its id, seconds elapsed and, once over, why it ended (manual, mode, map, stopped, revoked, disconnected or done)'),
  op('palette.set', 'edit', 'Load an archive palette without changing the layout', objectOf({ archive: text })),
  op('palette.search', 'edit', 'Filter displayed assets', objectOf({ query: text })),
  op('palette.filter', 'edit', 'Show all or favourites', objectOf({ filter: choice('all', 'favs') })),
  op('palette.choose', 'edit', 'Choose a palette prop', objectOf({ asset: text })),
  op('palette.favourite', 'edit', 'Set asset favourite', objectOf({ asset: text, on: flag })),
  op('snap.set', 'edit', 'Set snap and optional existing step bounds', objectOf({ on: flag, grid: { type: 'number', minimum: 1, maximum: 500 }, rotation: { type: 'number', minimum: 1, maximum: 180 } }, ['on'])),
  op('tool.set', 'edit', 'Choose existing tool and optional gizmo', objectOf({ tool: choice('select', 'place', 'spawnA', 'spawnB', 'bomb', 'siteSeal', 'siteTerrorist'), gizmo: choice('translate', 'rotate') }, ['tool'])),
  op('saves.save', 'edit', 'Save current recipe in this browser', objectOf({ name: { ...text, maxLength: 48 } })),
  op('saves.load', 'import', 'Load named browser recipe as one undoable edit on its current base', objectOf({ id: text })),
  op('saves.rename', 'edit', 'Rename a named browser save', objectOf({ id: text, name: { ...text, maxLength: 48 } })),
  op('saves.delete', 'edit', 'Delete a named browser save', objectOf({ id: text })),
  op('undo', 'edit', 'Undo one editor edit'), op('redo', 'edit', 'Redo one editor edit'),
  op('checkMap', 'diagnose', 'Run the existing layout/hull check'),
  op('walk.start', 'test', 'Start offline Walk without requesting pointer lock'),
  op('walk.stop', 'test', 'Stop offline Walk'),
  op('play.start', 'test', 'Start offline Forge Play; map issues refuse until explicitly accepted', objectOf({ allowIssues: flag }, [])),
  op('play.stop', 'test', 'Stop offline Forge Play'),
  op('input.set', 'test', 'Hold normal private Play pad lanes, released on cancellation, menu, hidden page, match end or 30 seconds wall time', objectOf({
    ...Object.fromEntries(FORGE_PLAY_AXES.map((axis) => [axis, { type: 'number', minimum: -1, maximum: 1 }])),
    ...Object.fromEntries(FORGE_PLAY_BUTTONS.map((button) => [button, flag])),
  }, [])),
  op('input.release', 'test', 'Release injected Play inputs through the normal cancellation lifecycle'),
  op('action.press', 'test', 'Press the normal action lane'), op('action.hold', 'test', 'Hold the normal action lane'),
  op('action.release', 'test', 'Release the normal action lane; game rules decide its outcome'),
  op('action.cancel', 'test', 'Cancel the held normal action without firing its release'),
  op('equipment.equip', 'test', 'Use the existing equipment selection gate', objectOf({ item: { enum: ['rifle', 'pistol', 1, 2, 3] } })),
  op('armory.key', 'test', 'Send a normal key to an actually open ARMORY; a closed screen refuses', objectOf({ code: choice('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Backspace') })),
  op('scenario.start', 'test', 'Run at most 32 normal input/action/equipment steps, wait or observe; total 60 simulation seconds and 30 wall seconds. No positioning or game-state setters. Observations report actual outcomes.', objectOf({ steps: {
    type: 'array', minItems: 1, maxItems: 32, items: objectOf({ operation: choice('input.set', 'input.release', 'action.press', 'action.hold', 'action.release', 'action.cancel', 'equipment.equip', 'wait', 'observe'), args: arbitraryObject, seconds: { type: 'number', minimum: 0, maximum: 60 } }, ['operation']),
  } })),
  op('scenario.status', 'inspect', 'Read scenario progress and actual observations'),
  op('scenario.cancel', 'test', 'Cancel scenario and release its inputs'),
  // FCW-32 (a browser adaptation, the Forge's own authoring instrument; docs/specs/2026-10-27-creator-rules-contract.md):
  // the rules entities and the layout's rules pack. Each edit is one undoable step at expectedRevision, refused whole with
  // the validator's diagnostic naming the bad event, action or field; nothing here runs a rule (the room does, FCW-31).
  op('zone.place', 'edit', 'Place a rules zone by its authored id: a cylinder (radius, height) or a box (size, yaw) about at', objectOf({
    id: authoredId, shape: choice('cylinder', 'box'), at: point, radius: size, height: size, size: { type: 'array', items: size, minItems: 3, maxItems: 3 }, yaw: number,
  }, ['id', 'shape', 'at'])),
  op('marker.place', 'edit', 'Place a rules marker (a named point) by its authored id', objectOf({ id: authoredId, at: point, yaw: number }, ['id', 'at'])),
  op('spawner.place', 'edit', 'Place a rules spawner by its authored id: source player (team), npc (side, type) or item, spread over radius', objectOf({
    id: authoredId, source: choice('player', 'npc', 'item'), at: point, yaw: number, radius: size, team: choice('A', 'B'), side: choice('seal', 'terrorist'),
    type: { type: 'integer', minimum: 0, maximum: 31 },
  }, ['id', 'source', 'at'])),
  op('rules.new', 'edit', 'Start the layout\'s rules pack: its pack id and version, the mode id and name; the layout plays that mode and requires that pack', objectOf({
    pack: authoredId, version: { type: 'string', maxLength: 32 }, id: authoredId, name: { type: 'string', maxLength: 48 },
  }, ['pack', 'id', 'name'])),
  op('rules.set', 'edit', 'Replace the whole rules spec (s2u-rules, vocabulary 0); optional pack version', objectOf({ spec: arbitraryObject, version: { type: 'string', maxLength: 32 } }, ['spec'])),
  op('rules.rule.set', 'edit', 'Add a rule, or replace the rule of its id; optional index in the order (the order is the creator\'s tool)', objectOf({
    rule: arbitraryObject, index: { type: 'integer', minimum: 0, maximum: 127 },
  }, ['rule'])),
  op('rules.rule.delete', 'edit', 'Delete the rule of an id', objectOf({ id: authoredId })),
  op('rules.variable.set', 'edit', 'Declare a variable, or replace the declaration of its id', objectOf({ variable: arbitraryObject })),
  op('rules.variable.delete', 'edit', 'Delete a variable\'s declaration; refused while a rule names it', objectOf({ id: authoredId })),
  op('rules.config.set', 'edit', 'Set the mode\'s configuration values (checked against its published parameters)', objectOf({ params: arbitraryObject })),
  op('rules.clear', 'edit', 'Remove the layout\'s rules, its rules mode and its requirement on their pack'),
  // A browser adaptation (FG.R2: the game has no editor): Geometry mode's own shapes, selection modes and Edit tools, each
  // the person's button run (viewer/src/forge/agent/geometry.ts), one undo step of the page's history. Clip, Mirror and
  // Knife are not here: they take a line or points drawn on screen.
  op('geometry.read', 'inspect', 'Read Geometry mode: on or off, the layer, the selection mode, every object (id, name, kind, bounds) and the selection; with id, that object\'s points and faces (by index) to select from, each face\'s texture, its displacements (face, level, lowest and highest height, whether pushed sideways) and each point\'s vertex colour (rgba bytes, the first corner\'s on it)', objectOf({ id: text }, [])),
  op('geometry.mode', 'edit', 'Turn Geometry mode on or off (as the mode picker), and choose the layer shapes are edited on: geometry (drawn) or collision', objectOf({ on: flag, layer: choice(...GEOMETRY_LAYERS) }, ['on'])),
  op('geometry.create', 'edit', 'Create a shape as the Create tool does: two plan corners from [x, z] and to [x, z] on the level y (default 0), pulled up height (a negative height down); settings the shape\'s own (Create\'s panel). The made object selected', objectOf({
    shape: choice(...GEOMETRY_SHAPES), from: planCorner, to: planCorner, y: number, height: number, settings: arbitraryObject,
  }, ['shape', 'from', 'to', 'height'])),
  op('geometry.select', 'edit', 'Select in a mode as a click does: object (whole objects), point, edge or face; picks [{id, items}] -- items point or face indices, or edges "a_b" (their two point indices). Empty picks clear it', objectOf({
    mode: choice(...GEOMETRY_MODES), picks: { type: 'array', maxItems: 512, items: objectOf({ id: text, items: { type: 'array', maxItems: 4096 } }, ['id']) },
  }, ['mode'])),
  op('geometry.tool', 'edit', 'Run an Edit or Select tool on the selection, as its button: settings the Tool panel\'s for this run (extrude distance; inset amount, steps; bevel width, segments, shape; extend and thicken amount; subdivide cutsX, cutsY or cuts; loopcut cuts; merge range, distance; bridge segments; displace subdivisions 1..5 -- displace, bakedisplace (Bake Subdivision: the displacements made plain faces), undisplace, levelup and leveldown are the Subdivision Actions and Subdivision Level buttons of the Sculpt tool (Create, Bake and Remove Subdivision; Level Down / Up), on either layer; displacement (Sculpt, on either layer), texture and vertexpaint (the Geometry layer alone) turn those tools on (their tabs beside Create; select leaves them), then pointer.stroke shapes the displacements (shift lowers, ctrl smooths) until editor.mode or Esc leaves it)', objectOf({
    tool: choice(...GEOMETRY_TOOLS), settings: arbitraryObject,
  }, ['tool'])),
  op('geometry.textures', 'inspect', 'List the textures a disc map holds, to lay on geometry: map (default the base\'s texture map), query (part of a name), offset and limit (1..200); each its asset id for geometry.texture', objectOf({
    map: text, query: text, offset: integer(0, 100_000), limit: integer(1, 200),
  }, [])),
  op('geometry.texture', 'edit', 'Lay a texture as Apply does, no viewport: on the faces at points (world [x, y, z], each the face nearest it, within a metre) when given, else on the selection -- the whole selected objects (Object mode) or the selected faces (Face mode); texture an asset id texture.<map>:<name> from geometry.textures, lent to this map when it is another map\'s. One undo step', objectOf({ texture: text, points: brushPath }, ['texture'])),
  // The Displacement and Vertex Paint brushes run straight on the geometry, no viewport and no camera: the brushes' own
  // dabs at the points given (viewer/src/forge/geometry/editor.ts agentSculpt, agentVertexPaint), one undo step a run.
  op('geometry.sculpt', 'edit', 'Sculpt any mesh with the Displacement brush, no viewport -- a face\'s own points, or a displacement\'s grid where it has one: a dab at each point (world [x, y, z], on or near the surface), and between points a dab every quarter radius -- mode raise, lower, smooth, flatten (toward the height, on a plain mesh the plane, at the first point), set (toward height, metres) and erase (back to the base) on displacements alone, move (the points under the first point carried lift metres at full strength, lift x strength else), ramp (the surface from the first point to the last laid toward a straight slope, as wide as the radius, onto it at strength 1), terrace (stepped into flat ledges step metres apart, up the way the brush pushes) or noise (roughened with bumps noiseSize metres across). radius metres, strength 0..1, falloff; normal average (each point along its own surface), press (the surface at the first point) or x, y, z -- or direction [x, y, z]: every point pushed that way, sideways off the surface too; level 0..5 the subdivision level worked at (default each face\'s finest). These settings for this run alone; within the selection where there is one; one undo step. The brush adds no points: for finer detail make displacements first (geometry.tool displace)', objectOf({
    points: brushPath, mode: choice(...SCULPT_MODES), radius: brushRadius, strength: brushStrength, falloff: choice(...BRUSH_FALLOFFS),
    normal: choice(...SCULPT_NORMALS), direction: point, level: integer(0, 5), height: number, lift: number, step: number, noiseSize: number,
  }, ['points', 'mode'])),
  // The Measure tool's numbers (the Forge's owner, 2026-12-08: "lets add a measure tool"), no viewport: read-only, in any mode.
  { ...op('geometry.measure', 'edit', 'Measure as the Measure tool in the viewport does, in any mode, at the scale of the map (world points [x, y, z] in game units, answers in metres); changes nothing. mode line (the default): from and to, the straight distance, the height difference (to minus from, up positive) and the flat distance across the ground. mode path: points (2 or more), each leg and the total. mode angle: points (3, the corner second), the angle at the corner in degrees. mode height: at, straight down to the next surface below it, the height above it (null with no surface below) and that surface point. mode area: from and to, two opposite corners of a rectangle in the plane facing normal (x or z a wall, y the floor -- the default; to brought into that plane through from), its area in square metres, its two sides, its perimeter and its four corners', objectOf({
    mode: choice('line', 'path', 'angle', 'height', 'area'), from: point, to: point, at: point, normal: choice('x', 'y', 'z'),
    points: { type: 'array', items: point, minItems: 2, maxItems: 64 },
  }, [])), mutates: false },
  op('geometry.vertexpaint', 'edit', 'Paint vertex colour or alpha with the Vertex Paint brush, no viewport: a dab at each point (world [x, y, z], on or near the surface), and between points a dab every quarter radius -- channel colour (rgb [r, g, b] bytes, 128 the texture as it is, 255 twice as bright) or alpha (0 the layer gone .. 128 opaque); radius metres, strength 0..1 (how far a dab moves a vertex toward the brush), falloff; smooth true evens the colours out instead. Displaced grids\' points too. These settings for this run alone; within the selection where there is one; one undo step', objectOf({
    points: brushPath, channel: choice('colour', 'alpha'), rgb: { type: 'array', items: integer(0, 255), minItems: 3, maxItems: 3 }, alpha: integer(0, 128),
    radius: brushRadius, strength: brushStrength, falloff: choice(...BRUSH_FALLOFFS), smooth: flag,
  }, ['points'])),
  // A browser adaptation (FG.R2): the whole editor -- its modes and layers, every shortcut-list command (run as its key),
  // and every asset browser tab's tiles placed as a drop places them (viewer/src/forge/agent/editorOps.ts).
  op('editor.mode', 'edit', 'Choose the editor mode as its picker does -- object, geometry or navigation (AI Navigation) -- and, in geometry, the layer: geometry or collision (surfaces) -- Texture and Vertex Paint are Geometry layer tools (geometry.tool)', objectOf({
    mode: choice(...EDIT_MODES), layer: choice(...EDIT_LAYERS),
  }, ['mode'])),
  op('editor.command', 'edit', 'Run a shortcut-list command by id as a press of its key runs it (every mode, layer and running tool that answers it; bound to a key or not): editor.commands lists the ids, where each applies and its words', objectOf({ id: text })),
  op('editor.commands', 'inspect', 'List the shortcut-list commands editor.command runs: id, label, heading, the modes it applies in (scopes), its layer; group filters by heading', objectOf({ group: text }, [])),
  op('assets.browse', 'inspect', 'List an asset browser tab\'s tiles on its chosen map (palette.set chooses it): props, door, ladder, turret, barrier (damage trigger), switch, gate, flare, sound, effect, ambient (emitters) or texture; query filters, offset and limit (1..200) page', objectOf({
    tab: choice(...ASSET_TABS), query: text, offset: integer(0, 100_000), limit: integer(1, 200),
  }, ['tab'])),
  op('asset.place', 'edit', 'Place a tile\'s asset (assets.browse) at a world point as a drop places it -- props, objects (door, turret, gate, damage trigger, switch, flare), sounds, effects and emitters -- facing yaw radians; tab "ladder" places a Ladder tile\'s prop as a ladder', objectOf({
    asset: text, at: point, yaw: number, tab: choice('ladder'),
  }, ['asset', 'at'])),
  // A browser adaptation (FG.R2): the editor's own controls (toolbar, palette, Tool panel) and the viewport's pointer, so
  // every tool, brush and setting runs its own code (viewer/src/forge/agent/controls.ts, pointer.ts).
  op('editor.controls', 'inspect', 'List the controls drawn now -- the toolbar\'s tools, the viewport palette, the Tool panel\'s Mode and Tool Properties (brush size, strength, scatter, Create\'s shape, Clip, Mirror, vertex colour, surface, the AI map\'s brush), and in the Asset Inspector its sections (asset) and an effect\'s timeline bar (timeline: Play/Pause, Restart, a frame\'s step either way, Loop, Speed, Time) -- each with its key, kind, value, options and range; area and query narrow it', objectOf({
    area: choice('toolbar', 'tools', 'palette', 'panel', 'asset', 'timeline'), query: text,
  }, [])),
  op('editor.control', 'edit', 'Work one control by its key (editor.controls) as a hand does: press a button or a tool, tick a box, set a field or a list (value); a toggle is pressed only where value differs', objectOf({
    key: { type: 'string', maxLength: 240 }, value: {},
  }, ['key'])),
  op('pointer.click', 'edit', 'Click the viewport where a world point [x, y, z] is drawn now (space "screen": [x, y], -1..1) as a mouse does -- for the active tool: select, place a point (Knife, Polygon, Clip, Mirror), sample, a brush dab; double for a double-click; modifiers held. A point out of view is refused: aim the camera first', objectOf({
    at: pointerPoint, ...pointerShape, double: flag,
  }, ['at'])),
  op('pointer.stroke', 'edit', 'Drag across the viewport through points (world [x, y, z], or screen with space "screen") as a mouse does: a brush stroke (Scatter, texture and Vertex Paint, the AI map), Create\'s drag, a box select, a gizmo drag; right button and modifiers as asked', objectOf({
    points: { type: 'array', items: pointerPoint, minItems: 2, maxItems: 256 }, ...pointerShape,
  }, ['points'])),
  op('geometry.move', 'edit', 'Move the selection (objects, or the points of the selected points, edges or faces) by delta [x, y, z] game units, as one gizmo drag', objectOf({ delta: point })),
  op('geometry.transform', 'edit', 'Set the selected objects\' Transform row (Object mode): position [x, y, z], rotation degrees [x, y, z], or scale [x, y, z], about their centre', objectOf({
    part: choice('position', 'rotation', 'scale'), value: point,
  })),
  op('rules.import', 'import', 'Import a rules pack\'s files (s2u-pack.json and one rules member, as rules.export gives them) as the layout\'s rules, adopted with its own reference; inline only while the whole request (every member, JSON-escaped, not one member\'s characters) is within RULES_INLINE_BYTES, else refused RULES_TOO_LARGE; a larger one travels in forge.import\'s chunked envelope', objectOf({ files: {
    type: 'array', minItems: 1, maxItems: 8, items: objectOf({ path: { type: 'string', maxLength: 240 }, text: { type: 'string', maxLength: RULES_INLINE_BYTES } }),
  } })),
  op('rules.read', 'inspect', 'Discover and read rules: section vocabulary (events, conditions, actions, capabilities), spec, modes (the Forge\'s mode list) or entities (zones, markers, spawners and their sources)', objectOf({
    section: choice('vocabulary', 'spec', 'modes', 'entities'),
  }, [])),
  op('rules.check', 'diagnose', 'Validate the layout\'s rules against the layout: every diagnostic names its code and field'),
  op('rules.export', 'inspect', 'Export the layout\'s rules as a v2 rules pack: its reference and its files (s2u-pack.json and the rules member); an imported pack unedited as it came'),
  // A project's assets imported and re-imported as the Assets panel's Import and a tile's Reimport do (a browser adaptation,
  // the owner's rule that every asset kind gets an agent operation): the page's own import, its window's settings given.
  op('asset.import', 'import', 'Import files into the open project as the Assets panel\'s Import does, each saved as its .forgeasset: models (.glb) as props or geometry (settings: the import window\'s, any left out its default; as: prop or geometry), textures (.png, .jpg) and sounds (.wav, .ogg, .mp3, kept as Opus). files: up to 16, each its name and base64 bytes; inline while the whole request fits the control channel, else ASSET_TOO_LARGE and forge.import.begin carries one file. Answers what each became (its tile id for assets.browse and asset.place) and what was refused', objectOf({
    files: { type: 'array', items: ASSET_FILE_SCHEMA, minItems: 1, maxItems: 16 }, settings: MODEL_IMPORT_SETTINGS_SCHEMA,
  }, ['files'])),
  op('asset.reimport', 'import', 'Re-import a project asset as a tile\'s Reimport does: asset its tile id (assets.browse, the local assets: a prop, a geometry model, a texture or a sound). Its file is the one the page remembers from its import, unchanged or changed since, else file (name and base64 bytes) when sent; with neither, REIMPORT_FILE_UNAVAILABLE. A model keeps what it is and its name; settings change its import window\'s others. Placed copies of a prop are drawn anew', objectOf({
    asset: text, file: ASSET_FILE_SCHEMA, settings: MODEL_IMPORT_SETTINGS_SCHEMA,
  }, ['asset'])),
  op('asset.remove', 'import', 'Remove a project asset from the open project as a tile\'s Remove from Project does, not asked: asset its tile id (assets.browse, the local assets: a prop, a geometry model, a texture or a sound). What uses it goes with it -- a prop\'s placed copies and the emitters playing a sound deleted, the faces wearing a texture left untextured -- as one undo step that puts those back, never the asset. Answers its kind, its name and what it deleted and untextured', objectOf({ asset: text })),
  op('asset.rename', 'import', 'Rename a project asset in the open project as a tile\'s Rename does, not asked: asset its tile id, name its new name (1-64 of A-Z a-z 0-9 _ . -, without an extension: a texture, sound or model keeps its own). What uses it follows it -- a prop\'s placed copies, the faces wearing a texture, the emitters playing a sound. Refused for a name that is taken or not a name. Answers its new tile id, its kind, its new name and how many uses followed', objectOf({ asset: text, name: text }, ['asset', 'name'])),
  // FCW-32 round 2 (the review's F2; RULES_TEST_ADAPTATION, `../matchRules`): a scripted run of the layout's rules mode on the
  // room's rule host -- seats, moves and the room's events per tick -- with nothing applied; it reads, so it changes no revision.
  { ...op('rules.test', 'test', 'Run the layout\'s rules mode on the room\'s rule host over a scripted run (seed; players id, team, at; ticks of move, alive and events); nothing is applied: answers the rules fired, variables, phase, shows and room actions. The recording room\'s limits: door() is always true and no door moves; round and match ends are only recorded, never applied', objectOf({
    seed: integer(0, 0xffff_ffff),
    players: { type: 'array', maxItems: 16, items: objectOf({ id: integer(0, 255), team: choice('seal', 'terrorist'), at: point, alive: flag }, ['id', 'team']) },
    ticks: { type: 'array', maxItems: 600, items: objectOf({ move: arbitraryObject, alive: arbitraryObject, events: { type: 'array', maxItems: 64, items: arbitraryObject } }, []) },
  }, [])), mutates: false },
] as const;
export type ForgeOperationName = (typeof FORGE_OPERATIONS)[number]['name'];

/**
 * AX-1: one realistic call per Forge operation, published in the manual; `test/manual.test.ts` validates each against its
 * own schema. Placement refs (`piece:0`, `spawn:1`...) come from `forge.read {section:"refs"}` and asset refs
 * (`asset:<revision>:<index>`) from `forge.assets`; both hold for ONE layout revision. World points are game units.
 */
export const FORGE_EXAMPLES: Readonly<Record<ForgeOperationName, unknown>> = {
  'layout.read': {}, 'layout.export': {}, 'catalogue.read': {}, 'starters.list': {},
  'starters.preview': { id: 'arena' },
  'starters.apply': { id: 'static-mood' },
  'assets.query': { query: 'crate', role: 'ground-surface', limit: 20 },
  'placement.check': { ref: 'asset:12:3', at: [120, 0, -40], yaw: 1.5708 },
  'world.probe': { kind: 'ground', at: [120, -40] },
  'issues.read': {}, 'saves.list': {},
  'request.receipt': { requestId: 'edit-7' },
  'layout.import': { layout: { v: 2, name: 'Crate yard', base: 'blank', assets: [], pieces: [], spawns: [] } },
  'layout.new': {},
  'layout.base': { base: { kind: 'map', archive: 'MP2' } },
  'layout.name': { name: 'Crate yard' },
  'measure.list': {},
  'measure.add': { mode: 'line', points: [[0, 0, 0], [30, 10, 40]] },
  'measure.set': { index: 0, name: 'Door gap' },
  'measure.delete': { index: 0 },
  'path.list': {},
  'scatter.stroke': { points: [[0, 0, 0], [300, 0, 0]], assets: ['MP2:bush'], radius: 40, density: 6 },
  'scatter.clear': {},
  'place.click': { points: [[0, 0, 0], [200, 0, 0]], assets: ['MP2:barrel_single'], randomYaw: true },
  'ai.paint': { points: [[0, 0, 0], [100, 0, 0]], kind: 'blocked', size: 3 },
  'folder.list': {},
  'folder.new': { name: 'Yard', refs: ['piece:0', 'piece:1'] },
  'folder.rename': { index: 0, name: 'Cover' },
  'folder.move': { refs: ['piece:2'], into: 0 },
  'folder.ungroup': { index: 0 },
  'folder.delete': { index: 0 },
  'path.draw': { points: [[0, 0, 0], [400, 0, 0], [400, 0, 300]], assets: ['MP2:b_fence'], fit: 'stretch', snapToSurface: true },
  'path.set': { index: 0, fit: 'spaced', spacing: 200, rows: [2, 100] },
  'path.reverse': { index: 0 },
  'path.bake': { index: 0 },
  'path.delete': { index: 0 },
  'layout.batch': { edits: [{ operation: 'piece.place', args: { asset: 'MP2:crate', at: [120, 0, -40] } },
    { operation: 'spawn.place', args: { team: 'A', at: [0, 0, 0], yaw: 0 } }] },
  'piece.place': { asset: 'MP2:crate', at: [120, 0, -40], yaw: 0 },
  'piece.move': { refs: ['piece:0'], delta: [0, 0, 50] },
  'piece.rotate': { refs: ['piece:0', 'piece:1'], yaw: 1.5708 },
  'piece.delete': { refs: ['piece:2'] },
  'piece.lock': { refs: ['piece:0'] },
  'piece.unlock': { refs: ['piece:0'] },
  'piece.hide': { keys: ['crate@100,0,-20'] },
  'piece.restore': { keys: ['crate@100,0,-20'] },
  'selection.set': { refs: ['piece:0', 'spawn:1'] },
  'selection.move': { delta: [25, 0, 0] },
  'selection.rotate': { yaw: -0.7854 },
  'selection.copy': {},
  'selection.paste': { at: [200, 0, 60] },
  'selection.duplicate': { delta: [50, 0, 0] },
  'spawn.place': { team: 'A', at: [0, 0, 0], yaw: 3.1416 },
  'flare.place': { source: 'MP72', name: 'flare01', at: [40, 30, 10] },
  'respawn.place': { team: 'B', at: [-300, 0, 220], yaw: 0 },
  'hostage.place': { at: [80, 0, -120], yaw: 0 },
  'extraction.place': { at: [400, 0, 400], size: [200, 200], name: 'Safety' },
  'point.place': { at: [150, 0, 150], name: 'Charlie', kind: 1 },
  'view.place': { at: [0, 120, -300], yaw: 0, pitch: -20, name: 'View1' },
  'turret.place': { at: [60, 0, 60], yaw: 1.5708 },
  'gate.place': { at: [0, 0, 250], yaw: 0 },
  'barrier.place': { at: [100, 0, 250], yaw: 0 },
  'door.place': { at: [-50, 0, 100], yaw: 1.5708 },
  'placement.set': { ref: 'spawn:0', field: 'team', value: 'B' },
  'bomb.place': { kind: 'seal', at: [300, 0, -200], yaw: 0 },
  'objectives.set': { objectives: { gameType: 2, bomb: { start: [0, 0, 0], sites: [] } } },
  'settings.set': { settings: { timeOfDay: 0.25 } },
  'type.set': { type: 2 },
  'view.set': { toggle: 'collision', on: true },
  'camera.pose': { x: 0, y: 300, z: -400, yaw: 0, pitch: -35 },   // REVIEW-1 10: degrees (viewer camera.ts Pose)
  'camera.look': { from: [0, 300, -400], to: [0, 0, 0] },
  'camera.focus': { ref: 'piece:0' },
  'camera.objective': { archive: 'MP2', name: 'seal_tent' },
  'camera.shot': { points: [{ at: [0, 300, -400], look: [0, 0, 0] }, { at: [400, 200, 0], look: [0, 0, 0] }], seconds: 8, hold: 2 },
  'camera.stop': {}, 'camera.status': {},
  'palette.set': { archive: 'MP2' },
  'palette.search': { query: 'crate' },
  'palette.filter': { filter: 'favs' },
  'palette.choose': { asset: 'MP2:crate' },
  'palette.favourite': { asset: 'MP2:crate', on: true },
  'snap.set': { on: true, grid: 25, rotation: 15 },
  'tool.set': { tool: 'place', gizmo: 'translate' },
  'saves.save': { name: 'Crate yard draft' },
  'saves.load': { id: 'save-1' },
  'saves.rename': { id: 'save-1', name: 'Crate yard v2' },
  'saves.delete': { id: 'save-1' },
  'undo': {}, 'redo': {}, 'checkMap': {},
  'walk.start': {}, 'walk.stop': {},
  'play.start': { allowIssues: false },
  'play.stop': {},
  'input.set': { moveY: 1, lookX: 0.25 },
  'input.release': {},
  'action.press': {}, 'action.hold': {}, 'action.release': {}, 'action.cancel': {},
  'equipment.equip': { item: 'pistol' },
  'armory.key': { code: 'Enter' },
  'scenario.start': { steps: [{ operation: 'input.set', args: { moveY: 1 }, seconds: 2 }, { operation: 'input.release', args: {} },
    { operation: 'observe', args: { field: 'action.prompt', equals: null }, seconds: 1 }] },
  'scenario.status': {}, 'scenario.cancel': {},
  'zone.place': { id: 'hill', shape: 'cylinder', at: [0, 0, 0], radius: 150, height: 100 },
  'marker.place': { id: 'drop', at: [200, 0, 50], yaw: 0 },
  'spawner.place': { id: 'reinforcements', source: 'npc', at: [-200, 0, 0], radius: 50, side: 'terrorist', type: 0 },
  'rules.new': { pack: 'king-of-the-hill', version: '1.0.0', id: 'koth', name: 'King of the Hill' },
  'rules.set': { spec: { schema: 's2u-rules', vocabulary: 0, id: 'koth', name: 'King of the Hill', rules: [] }, version: '1.0.1' },
  'rules.rule.set': { rule: { id: 'enter-hill', when: { event: 'zone.enter', zone: 'hill' }, then: [{ do: 'message.show', text: 'On the hill' }] } },
  'rules.rule.delete': { id: 'enter-hill' },
  'rules.variable.set': { variable: { id: 'score', type: 'int', scope: 'team', start: 0 } },
  'rules.variable.delete': { id: 'score' },
  'rules.config.set': { params: { scoreLimit: 100 } },
  'rules.clear': {},
  'geometry.read': {},
  'geometry.mode': { on: true, layer: 'geometry' },
  'geometry.create': { shape: 'block', from: [-100, -50], to: [100, 50], y: 0, height: 40 },
  'geometry.select': { mode: 'face', picks: [{ id: 'geo:1', items: [4] }] },
  'geometry.tool': { tool: 'extrude', settings: { distance: 20 } },
  'geometry.textures': { query: 'wall', limit: 20 },
  'geometry.texture': { texture: 'texture.MP2:wall01' },
  'geometry.sculpt': { points: [[0, 0, 0], [64, 0, 0]], mode: 'raise', radius: 2, strength: 0.5, normal: 'average' },
  'geometry.measure': { from: [0, 0, 0], to: [30, 10, 40] },
  'geometry.vertexpaint': { points: [[0, 0, 0]], channel: 'colour', rgb: [200, 64, 64], radius: 2, strength: 1 },
  'editor.mode': { mode: 'geometry', layer: 'collision' },
  'editor.command': { id: 'geo.bevel' },
  'editor.commands': { group: 'geometry' },
  'assets.browse': { tab: 'door', limit: 20 },
  'asset.place': { asset: 'door.MP2:bdoor_4', at: [120, 0, -40], yaw: 1.5708 },
  'editor.controls': { area: 'panel' },
  'editor.control': { key: 'size', value: 32 },
  'pointer.click': { at: [0, 0, 0] },
  'pointer.stroke': { points: [[-100, 0, 0], [100, 0, 0]] },
  'geometry.move': { delta: [0, 20, 0] },
  'geometry.transform': { part: 'rotation', value: [0, 90, 0] },
  'rules.import': { files: [{ path: 's2u-pack.json', text: '{"schema":"s2u-pack"}' }, { path: 'rules/koth.json', text: '{"schema":"s2u-rules"}' }] },
  'rules.read': { section: 'vocabulary' },
  'rules.check': {},
  'rules.export': {},
  'asset.import': { files: [{ name: 'crate.glb', data: 'Z2xURgIAAAAMAAAA' }], settings: { as: 'prop', units: 'metre', solid: true, hull: 'box' } },
  'asset.reimport': { asset: 'sound._project:alarm.wav' },
  'asset.remove': { asset: 'texture._project:brick.jpg' },
  'asset.rename': { asset: 'texture._project:brick.jpg', name: 'stones' },
  'rules.test': { seed: 1, players: [{ id: 0, team: 'seal', at: [0, 0, 0] }], ticks: [{ move: {} }, { events: [] }] },
};

/** AX-17: one call of each `world.probe` kind, published in the manual (`forge.probe`'s example and examples). */
export const FORGE_PROBE_EXAMPLES = Object.freeze({
  ground: FORGE_EXAMPLES['world.probe'],
  ray: { kind: 'ray', from: [0, 200, 0], to: [0, -200, 0] },
  free: { kind: 'free', near: [120, 0, -40], radius: 300, footprint: [60, 60], limit: 8 },
});
