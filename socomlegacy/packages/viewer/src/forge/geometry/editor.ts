import { freezeGeometry, thawGeometry, type FrozenGeometry } from './snapshot';
import { scrubbing } from '../scrub';
import { toolIconSvg } from '../toolIcons';
import { toolMenu, type ToolMenu } from '../toolMenu';
import { brushCursor, hexOf, sampleCursor } from '../paintCursor';
import { brushDisc, brushRing, brushStick, PaintTip, thickLines } from '../brushLook';
import { PaintToolBar, type PaintTool } from '../paintTools';
import { SelectMarquee, clientOf, inScreenRect, onSelectShape, rectOverlap, screenBoxOf, screenRectOf, selectPartial, selectShape, selectShapeRow, type ScreenRect } from '../selectShape';
import { blockShapeIcon } from './blockShapeIcons';
import {
  Box3, BoxGeometry, BufferAttribute, BufferGeometry, Color, DataTexture, DoubleSide, Euler, Group, RepeatWrapping, RGBAFormat, InstancedMesh, InterleavedBufferAttribute, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, Object3D,
  OrthographicCamera, PerspectiveCamera, Points, PointsMaterial, Quaternion, Raycaster, Vector2, Vector3, type Camera, type Scene,
} from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { tightenGizmo } from '../gizmoPick';
import { chordOf, commandsOn, isShortcut, keyLabel, keysLabel, keysPaused, onShortcutsChange, shortcutCommand, type ShortcutScope } from '../shortcuts';
import { attribute, vec4 } from 'three/tsl';
import { Line2NodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import { LineSegments2 } from 'three/examples/jsm/lines/webgpu/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { LoadedMap, LoadedMesh } from '../../loadMap';
import type { GroundData } from '../../mover';
import { buildWorld, GeometryStore, TextureStore, type WorldView } from '../../world';
import { commonGroundSurface, FLOOR_NORMAL_Y_MIN, floorOrWall, floorWordsOf, wallWordsOf } from './collision';
import { cornerShading, holdPoints, meshTopology, movePoints, refreshCornerNormals, sculptPoints, type MeshTopology, type PointHold, type SculptPlane } from './meshSculpt';
import { bakeDisplacements, gridPositions, DISPLACEMENT_POWER_DEFAULT, DISPLACEMENT_POWER_MAX, DISPLACEMENT_POWER_MIN, displacementContext, displacementGrid, type DisplacementGrab, type DisplacementGrid, grabDisplacements, gridSide, moveGrab, isDisplaced, makeDisplacement, nearestGridHeight, removeDisplacement, sculpt, SCULPT_MODES, setDisplacementPower, sewDisplacements, sewPlan, type DisplacementContext, type SculptBrush, type SculptMode, type SewPlan } from './displacement';
import { add, cloneMesh, cross, dot, edgeKey, edgeMap, edgeOfKey, faceNormal, normalize, scale, sub, facePoints, faceVerts, length, liveFaces, polygonNormal, triangulate, vertPos, type EditMesh, type TextureMapping, type Vec3 } from './editMesh';
import { buildHullWith, CLIMB_FLAG_DEFAULT, CLIMB_FLAGS, LADDER_CLIMB_FLAG, climbFlagOf, COLLISION_TYPES, collisionTypeOf, followersOf, hullGeometryOf, moveFollower, readByCamera, surfaceFieldsOf, twinIndexOf, withCollisionType, withSurfaceChange, withTwins, wordsOf, type CollisionType, type SurfaceChange, type SurfaceFields } from './hullGeometry';
import { HULL_COLOUR_BY, HULL_COLOURS, HULL_PROPERTY_VALUES, MATERIAL_COUNT, materialColour, materialLabel, materialName, slideValueOf, type HullColourBy, type HullViewPoly } from '../hull';
import { slideKindOfFlags } from '../../steepSlide';
import { lastRefusal } from './topology';
/** Why the last tool was undone (`./topology` `transact`), as a message's tail; empty when it was not. */
const refusedWhy = (): string => (lastRefusal ? ` (refused: ${lastRefusal} -- the mesh is as it was)` : '');
import { BRIDGE_OPEN_ONLY, fillHoles, thickenFaces, THICKEN_NOT_OPEN, mergeVerts, mergeGroups, edgeMergeGroups, onFrameGrid, placeVerts, clipFaces, mirrorMatrix, collapseEdgeGroups, collapseFaces, extendEdges, EXTEND_NOT_OPEN, loopCutAt, splitEdge, bevelEdges, bridgeEdgeRuns, bridgeEdges, bridgeEdgesBlocked, bridgeFaces, bridgeRunsBlocked, connectEdges, edgeFaceCount, extrudeClosedEdges, extrudeOrExtendVerts, isBent, joinFlatPairs, splitBentFaces, deleteEdges, extrudeEdges, extrudeFacesBy, insetFaces, knifeCut, loopCut, orientPulled, subdivideEdges, subdivideFaces, type KnifePoint, deleteFaces, deleteVerts, dissolveEdges, dissolveFaces, noneStayed, type FacesStayed, dissolveVerts, extrudeFaces, flipFaces, snapVerts, transformVerts } from './ops';
import { box, cylinder, plane, sphere, UNTEXTURED_FLOOR_COLOR_ADAPTATION, type PrimitiveOptions } from './primitives';
import { flatWorkplane, rayOnWorkplane, workplaneFrame, type Workplane } from '../mapGrid';
import { knifeSnapped, type KnifeFrame, type KnifePrev } from './knifeSnap';
import { BLOCK_PREVIEW_SIZE_ADAPTATION, BLOCK_SHAPE_GROUPS, BLOCK_SHAPES, cleanOutline, outlineCrosses, polygonMesh, SHAPE_SETTINGS, shapeSettings, type ShapeSetting, type ShapeSettings, blockKind, blockMakes, blockMesh, blockParts, frameToWorld, stairsRampMesh, stairsRun, worldToFrame, type BlockFrame, type BlockShape } from './blockShapes';
import { ForgeAgentError } from '../agent/api';
import type { AgentDisplacement, AgentGeometryMesh, AgentGeometryResult, AgentGeometryState, AgentGeometryTool, AgentSculptArgs, AgentVertexPaintArgs } from '../agent/geometry';
import { convertSelection, edgeLoop, edgeRibs, edgeRing, emptySelection, growSelection, itemsInRect, pick, pickFace, PickIndex, rayTriangle, selectedFaces, selectionCentre, selectionVerts, type Hit, type PickOp, type Ray, type SelectMode, type Selection } from './selection';
import { falloffWeight } from './falloff';
import { ALPHA_BYTE_MAX, cornerBytes, cornersInBrush, dabCorners, dabGridPoints, faceBlends, fillCorners, fillGridPoints, gridBytes, gridPointsInBrush, nearestCorner, nearestGridPoint, ObjectFaceIndex, RGB_BYTE_MAX, smoothTarget, VERTEX_FALLOFFS, VERTEX_UNITY, vertexViewParts, type CornerWeight, type GridWeight, type VertexBrush, type VertexChannel, type VertexFalloff } from './vertexPaint';
import { DrawCache, type DrawSources } from './worldMesh';
import type { FloorLook } from './blank';
import type { Surface } from './collision';
import { adjustMapping, align, alignToView, applyTexture, faceUvs, fitToRect, justify, mappedUv, moveUvs, transformUvs, medianTexelScale, pasteLook, refreshUvs, resetMapping, sampleFace, setDetail, textureState, textureTexelScales, worldAligned, type DetailChange, type FaceLook, type Justify, type MappingChange, type TextureSize, type TextureState } from './texturing';
import {
  addObject, buildHull, cloneGeometry, compileDraws, discCopies, discCopyIds, objectFacesIndex, duplicateObject, facesCopy, geometryOfMap, inPlaceCopy, markReshaped, mergeObjects, mul4, objectCopy, objectFaces, objectVerts, removeObject, separateFaces, transformObject, worldSectionsOf,
  type GeoObjectCopy,
  type GeoObject, type WorldGeometry,
} from './world';
import type { SavedWorld } from './geometryFile';
import { pageSettings } from '../../pageStore';

/**
 * The Forge's geometry mode (a browser adaptation, FG.R2; the Forge's owner (crispy, OT.R112), 2026-11-14: a full level-editor geometry editing
 * tool). Over a disc map's base it edits the map's world as `./world` holds it: object, point, edge and face modes,
 * the gizmo moving what is selected, primitives, extrude, delete, separate, flip, a level editor's texturing and displacement.
 * The edited world is drawn by a view of its own over the base's world, which is hidden while the geometry differs; the
 * hull is rebuilt only by Build (the Forge's owner (crispy, OT.R112), 2026-11-14: "collision should only be rebuilt with a rebuild button"), which
 * is where everything too slow for a drag goes.
 */

export interface GeometryEditorDeps {
  doc: Document;
  scene: Scene;
  /** The viewport's input surface (the canvas's overlay): the pointer the editor reads, the gizmo's element. */
  input: HTMLElement;
  /** The top toolbar's place for the selection modes (Object, Point, Edge, Face): shown only in Modelling mode. */
  modeTools: HTMLElement;
  /** The object bar's place for the rest of the tools (Create, Edit, Texture, ...): shown only in Modelling mode. */
  tools: HTMLElement;
  /** Where the status line goes (over the viewport). */
  statusHost: HTMLElement;
  /**
   * The Tool panel's body (the page's `./toolSettingsDock`; the Forge's owner (OT.R112), 2026-12-04: "unify all the tool settings here"),
   * where Create's, an edit tool's, Clip and Mirror's and the Vertex brush's settings go; absent, the status host.
   */
  settingsHost?: () => HTMLElement;
  /** The geometry's undo state changed (the toolbar's Undo and Redo answer for it in Geometry mode). */
  onHistory: () => void;
  /**
   * Bug 20 (one history across the modes): a geometry edit made, named `label` -- the page records it as a step of its
   * own in its one history, keeping the geometry as it now stands (`snapshot`) for an undo to put back (`restoreSnapshot`).
   */
  /** An edit made; `amend`: the same edit made again (a tool's setting changed) -- the current step, not a new one. */
  onEdit: (label: string, amend?: boolean) => void;
  /**
   * The selection drawn (the Forge's owner (crispy, OT.R112), 2026-11-15: "any selection pattern should be part of the undo"): the page records a
   * selection step when it differs from the step's (`selectionState`), once the gesture making it is over.
   */
  onSelect?: () => void;
  /**
   * Collision editing's hull to be drawn again (`collisionPolys`), `on` whether collision editing is on: the page's one
   * collision view (the Draw menu's Collision hull, which turning collision editing on turns on) draws it.
   */
  onCollisionView?: (on: boolean) => void;
  /** The Collision section's Property chosen (the Forge's owner (crispy, OT.R112), 2026-11-20): the page colours the collision view by it. */
  onSurfaceProperty?: (by: HullColourBy) => void;
  /** The map's default surface's name (material 0), for the Material list's first entry. */
  defaultMaterial?: () => string | null;
  /**
   * A drag's collision as it would stand were the drag released now (`previewCollision`), for the collision view to
   * follow the drag; null when the drag ends (the edit's own rebuild then draws it).
   */
  onCollisionPreview?: (ground: GroundData | null) => void;
  /** The objects or the selection changed (an edit, an undo, a pick): the Outliner's Geometry section is drawn again. */
  onObjects?: () => void;
  camera: () => Camera;
  /** The camera is navigating (RMB fly, a pan, an orbit, a dolly): the fly letters are its, never the editor's. */
  navigating: () => boolean;
  /** A match runs (the Play match or a lobby's): the mode answers no key until it ends (OT.R68). */
  matchHeld: () => boolean;
  say: (text: string, warn?: boolean) => void;
  /** The base's disc map, or null when the base is not one (a blank floor, an authored map). */
  map: () => LoadedMap | null;
  /** A new view's switches and light set as the base's are (the page's `applyWorld` and lighting). */
  prepareView: (v: WorldView) => void;
  /** The base view's world shown or hidden (the editor's own view stands in for it once the geometry differs). */
  baseWorldShown: (on: boolean) => void;
  /** The mode entered or left: the page lets go of its own selection and gizmo. */
  onActive: (on: boolean) => void;
  /** Build finished: the hull changed (the page redraws its hull overlay, and Play takes it). */
  onBuilt: () => void;
  /** The props (the map's, the layout's placed ones) drawn or not: hidden in Geometry mode unless View > Props is ticked. */
  propsShown: (on: boolean) => void;
  /**
   * The world drawn changed: the edited world's view `v` stands for the base's world from now on, or the base's own again
   * (null). Called before the old view goes, so the page can hand what it keeps on a world (a texture pack) across.
   */
  onViewSwap: (v: WorldView | null) => void;
  /**
   * A blank base's floor (bug 17): its size, its quads a side, and its look off the library map (`./blank`
   * `floorLookOf`) -- the plane an empty world opens with. Null on a disc map's base, whose world is its own.
   */
  defaultFloor?: () => { size: number; divisions: number; look: FloorLook } | null;
  /** The workplane (the page's Workplane menu, `../mapGrid`): the block tool drags its shapes out on it while it is shown. */
  workplane?: () => Workplane;
  /** The workplane shown (the Display menu's Workplane): the block tool's plane; hidden, the surface pressed on is. */
  workplaneShown?: () => boolean;
  /**
   * The Texture button pressed (the Forge's owner (crispy, OT.R112), 2026-11-16: "make it a button that opens the asset browser filtered to textures
   * only"): the page opens its asset browser on its Textures tab by `anchor`, a pick handed back through `setTexture`.
   */
  browseTextures?: (anchor: HTMLElement) => void;
  /** The UV Editor's window opened (the page's, `../panels/uvEditor`): the Texture layer's UV Editor button. */
  openUvEditor?: () => void;
  /** The Layer turned (Geometry, Collision, Texture): the page sets its view's locks for it (`isTexturing`, `isCollision`). */
  onLayer?: () => void;
  /**
   * The Display menu's Lit toggle (`WorldView.setUnlit`), mirrored in the vertex paint panel under View: read for the
   * box, set from it -- one setting, the page's, shown in two places.
   */
  lit?: { get: () => boolean; set: (on: boolean) => void };
  /** The Display menu's UV checker, mirrored on the Texture layer: one setting, the page's. */
  textureView?: { uvChecker: { get: () => boolean; set: (on: boolean) => void } };
}

/**
 * The selection modes, as the toolbar and the words name them: the point mode is "Vertex" (the Forge's owner (crispy, OT.R112), 2026-11-16: "use
 * vertex everywhere where we used point"; a level editor's word), its code name `point` kept.
 */
const MODES: { mode: SelectMode; label: string; plural: string; key: string }[] = [
  // The reference editor's keys (the Forge's owner (crispy, OT.R112), 2026-11-19: one to one with it): 1 Vertex, 2 Edge, 3 Face, 4 Object.
  { mode: 'point', label: 'Vertex', plural: 'vertices', key: '1' }, { mode: 'edge', label: 'Edge', plural: 'edges', key: '2' },
  { mode: 'face', label: 'Face', plural: 'faces', key: '3' }, { mode: 'object', label: 'Object', plural: 'objects', key: '4' },
];
/** A selection mode's thing, one or many, as the words say it ("vertex", "vertices"). */
const modeWord = (mode: SelectMode, n = 1): string => {
  const m = MODES.find((x) => x.mode === mode);
  return n === 1 ? (m?.label ?? mode).toLowerCase() : m?.plural ?? `${mode}s`;
};

const HIGHLIGHT = 0xffa630, HOVER = 0x7fd3ff;
/**
 * The displacements' subdivision lines inside their grids, in the Wireframe (the Forge's owner (crispy, OT.R112), 2026-12-06: "can we draw the
 * subdivison level lines as a different color to not get confused with the normal edges?"; a browser adaptation, FG.R2):
 * the app's violet accent, the polygon edges -- the grid's own border too -- staying white.
 */
const DISPLACEMENT_GRID_LINE_COLOUR_ADAPTATION = 0xa78bfa;
const EDGE_ALPHA = 0.9;
/**
 * The polygon edges' material: the world Wireframe's own (`../../world` `wireframeMaterial`), one each drawing;
 * `coloured`, each point's colour its own (a `color` attribute, rgba) -- the displacement grid lines' violet.
 */
function edgeMaterial(coloured = false): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial();
  m.colorNode = coloured ? attribute('color', 'vec4') : vec4(1, 1, 1, EDGE_ALPHA);
  m.transparent = true;
  m.depthWrite = false;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -1;
  m.wireframe = true;
  return m;
}
/** The hover over what is selected already: the hover's own colour (the Forge's owner (crispy, OT.R112), 2026-11-14), drawn a little stronger. */
const HOVER_SELECTED = HOVER;

type GizmoPointer = { x: number; y: number; button: number };

/**
 * The floor plane's surface words when the library map's hull has no walkable surface to read (a library with no hull):
 * walkable ground (`ditype` 3), material 0. Named, not read: no disc value stands behind it -- an editor default, a browser
 * adaptation (FG.R2).
 */
const DEFAULT_FLOOR_SURFACE_ADAPTATION: Surface = [3, 0, 0, 0, 0];

/**
 * PR #5 D2 (ours): a negative scale turns an object inside out -- its faces wound the wrong way, its collision mirrored
 * (`transformObject`). Refused, typed or by the gizmo, in words that send the player to Mirror, which flips properly.
 */
export const NEGATIVE_SCALE_REFUSAL = 'A negative scale would turn it inside out: not applied. To flip it, use Mirror';
/** A typed Scale row (`objectTransformMatrix`): refused with any negative axis (a 0 has its own words). */
export const typedScaleRefusal = (v: readonly number[]): string | null => (v.some((x) => x < 0) ? NEGATIVE_SCALE_REFUSAL : null);
/** A gizmo's move of the objects (column-major 4x4): refused when it mirrors (its 3x3 part's determinant below 0). */
export const mirroringRefusal = (m: ArrayLike<number>): string | null =>
  new Matrix4().fromArray(Array.from(m)).determinant() < 0 ? NEGATIVE_SCALE_REFUSAL : null;

/** The pointer moved this far (CSS pixels) from its press is a drag select, not a click (the page's own slop, `BOX_DRAG_PX`). */
const PAINT_DRAG_PX = 4;
/** A drag select samples its path this often (CSS pixels), at most `PAINT_SAMPLES_MAX` picks a pointer event (a browser adaptation). */
const PAINT_STEP_PX = 6;
const PAINT_SAMPLES_MAX = 6;
/** A Partial rectangle's grid of picks (`selectInRect`): at most this many, never nearer than this (CSS pixels; a browser adaptation). */
const RECT_GRID_MAX = 1500;
const RECT_GRID_MIN_PX = 8;
/** The block tool's outline colour while a shape is dragged out (a browser adaptation; the selection's gold family). */
const BLOCK_PREVIEW_COLOUR = 0xffc400;
/** How far along the pointer's ray the block tool still meets the workplane (game units; the page's `WORKPLANE_REACH`). */
const BLOCK_REACH = 20000;
/** How much nearer than the workplane, along the pointer's ray (game units), a face must be to take Create's press (`nearerOfWorkplane`'s `WORKPLANE_SEE_TOLERANCE` alike; a browser adaptation). */
const BLOCK_SEE_TOLERANCE = 0.5;
/** How near the outline's first point (CSS pixels) a Polygon click closes it (a browser adaptation, as a level editor's snap to it). */
const POLY_CLOSE_PX = 10;
/** A Texture State field's live drag redraws the world at most this often, milliseconds (a browser adaptation). */
const TEXTURE_PREVIEW_MS = 80;
/** Select floors / walls / ceilings: a face is a floor with its normal's up at least this, a ceiling at most minus it (as collision's `FLOOR_NORMAL_Y_MIN`). */
const FACING_UP_MIN = 0.7;
/** Select coplanar: within these of a selected face's plane -- its normal's dot, and its distance in world units. */
const COPLANAR_DOT = 0.999;
const COPLANAR_DIST = 0.5;
/**
 * Vertex paint's brush (browser adaptations, `./vertexPaint`): the radius it starts at and its range (metres), the ring's
 * segments, how far apart along the pointer's ray two faces still lie on one place's layers (map units: the disc's layers
 * share their points), and at most this many of the vertices it reaches marked under it.
 */
const VERTEX_RADIUS_M = 2;
const VERTEX_RADIUS_MIN_M = 0.1;
const VERTEX_RADIUS_MAX_M = 50;
const VERTEX_RING_SEGMENTS = 64;
/** The radius slider's steps, from `VERTEX_RADIUS_MIN_M` to `VERTEX_RADIUS_MAX_M` on a log scale (a browser adaptation). */
/**
 * How far New Blend Mesh lifts its copy off the faces it copies, map units along their normals (a browser adaptation, FG.R2:
 * the disc's layers lie on their ground's very points, drawn after it). 0.05 (5 mm at 10 units a metre; the Forge's owner (OT.R112),
 * 2026-12-04: "make the gap much smaller so that there is no z-fighting", from 0.25): over the 24-bit depth step at the
 * camera's near plane 4 (`../../camera`) -- about 0.0006 at 200 units' range, 0.015 at 1,000 -- by three times or more
 * wherever one edits from; past about 1,500 units the two may meet in one step.
 */
const BLEND_MESH_LIFT_ADAPTATION = 0.05;
/** New Blend Mesh's title. */
const MESH_FROM_SELECTION_TITLE = 'New Blend Mesh: the selected faces copied as a mesh of their own, just over them and selected, wearing the texture on its right (none chosen, the faces\u2019 own) -- paint its alpha as any mesh';
const RADIUS_SLIDER_STEPS = 1000;
const radiusOfSlider = (t: number): number => {
  const m = VERTEX_RADIUS_MIN_M * (VERTEX_RADIUS_MAX_M / VERTEX_RADIUS_MIN_M) ** (t / RADIUS_SLIDER_STEPS);
  return m < 10 ? Math.round(m * 10) / 10 : Math.round(m);
};
const sliderOfRadius = (m: number): number =>
  Math.round((Math.log(Math.max(VERTEX_RADIUS_MIN_M, m) / VERTEX_RADIUS_MIN_M) / Math.log(VERTEX_RADIUS_MAX_M / VERTEX_RADIUS_MIN_M)) * RADIUS_SLIDER_STEPS);
/**
 * Shift + middle drag over the viewport while a brush is on (a browser adaptation, FG.R2; the Forge's owner (crispy, OT.R112), 2026-12-07:
 * "shift + mmb, drag up/down to adjust radius and left/right to adjust strength"): the radius slider's steps a pixel up
 * the screen, the strength a pixel right, and how far the pointer goes before the drag keeps to one of the two.
 */
const BRUSH_ADJUST_RADIUS_STEPS_PER_PX_ADAPTATION = 4;
const BRUSH_ADJUST_STRENGTH_PER_PX_ADAPTATION = 0.005;
const BRUSH_ADJUST_LOCK_PX_ADAPTATION = 6;
const VERTEX_LAYER_EPS = 0.05;
const VERTEX_DOTS_MAX = 4000;
/** What the Vertex Paint layer shows (a browser adaptation): the world as drawn, its vertex colours alone, or its vertex alpha. */
type VertexView = 'shaded' | 'colour' | 'alpha';
const VERTEX_VIEWS: readonly { view: VertexView; label: string; title: string }[] = [
  { view: 'shaded', label: 'Shaded', title: 'Shaded: the world as the game draws it (texture times the vertex colour, each blend layer by its alpha) -- nothing is painted here' },
  { view: 'colour', label: 'Colour', title: 'Colour: see and paint the vertex colours alone, the bytes the disc stores (128 grey = the texture as it is); a blend layer shown over the layer under it by its alpha' },
  { view: 'alpha', label: 'Alpha', title: 'Alpha: see and paint the vertex alpha alone (white opaque, black gone) -- the layer a stroke starts on, a blend layer over the one under it' },
];
/** A byte triple as a CSS / three hex colour, the bytes as they are (128 a mid grey: the renderer's output is linear). */
const bytesHex = (rgb: readonly number[]): number => (Math.min(255, rgb[0]!) << 16) | (Math.min(255, rgb[1]!) << 8) | Math.min(255, rgb[2]!);

/** A face as it stood before a preview: what `restoreFaces` puts back. */
interface FaceSnapshot { m: EditMesh; f: number; style: number; mapping: TextureMapping | undefined; uvs: [number, number][]; styles: number }
/** The Inspector's Texture State: the faces' shared mapping values, and the texture they wear with its size and natural size. */
/** The Collision layer's selected faces' surface properties (`surfaceStateNow`): each null where the faces differ. */
export interface SurfaceStateView {
  count: number;
  /** Their collision type, a climbable's with its flag (`climbable:4`); null where they differ. */
  collision: string | null;
  /** How many of them the camera's floor probe reads (their indoors, reverb zone and region). */
  read: number;
  material: number | null;
  inside: boolean | null;
  reverbZone: 0 | 1 | null;
  cameraThrough: boolean | null;
  region: number | null;
  /** Their slide kind (0-7, the disc's 4); null where they differ. */
  slide: number | null;
}

/** The UV Editor's picture of the selection (`GeometryEditor.uvView`). */
export interface UvEditorView {
  /** Each selected face's uvs, corner by corner, the texture's 0..1 a copy. */
  polys: [number, number][][];
  /** The texture they share, null where they differ (`mixed`) or wear none. */
  texture: string | null;
  mixed: boolean;
  /** That texture's size in texels, null without one. */
  size: readonly [number, number] | null;
}

export interface TextureStateView extends TextureState {
  texture: string | null; texSize: [number, number] | null; natural: number | null; metresPerUnit: number;
  /** The selected faces wear more than one texture (`texture` null then); false where they share one, or none. */
  textureMixed: boolean;
  /**
   * The detail pass over the faces whose texture binds one (the map's manifest `detail` record): how many such faces;
   * whether it is drawn over them (`vparams` bit 14, `LoadedMesh.detailOn`); its gate range, squared world units (the
   * face's draw's own, else the record's). Null where those faces differ.
   */
  detail: { faces: number; on: boolean | null; range: number | null };
}
/** Geometry mode's layers (the Layer list's): the drawn geometry, its collision, and the drawn geometry's paint and displacement layers. */
export type GeoLayer = 'geometry' | 'collision';
/**
 * The Displacement layer's brush (browser adaptations, FG.R2 -- the game has no editor and no displacement; `./displacement`):
 * how far one Raise or Lower dab lifts a point at the brush's centre at full strength, as a share of the brush's radius
 * (a stroke dabs every few pixels, so a drag piles them up); and each mode's name, ring colour and words.
 */
const SCULPT_LIFT_PER_DAB_ADAPTATION = 0.04;
/** Whether `ray` meets the box `min`..`max` ahead of its origin (the slab test): a sculpt pick tries a grid's triangles only then. */
function rayMeetsBox(ray: Ray, min: readonly number[], max: readonly number[]): boolean {
  let t0 = 0, t1 = Infinity;
  for (let k = 0; k < 3; k++) {
    const o = ray.origin[k]!, d = ray.dir[k]!;
    if (Math.abs(d) < 1e-12) { if (o < min[k]! || o > max[k]!) return false; continue; }
    let a = (min[k]! - o) / d, b = (max[k]! - o) / d;
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return false;
  }
  return true;
}
/** How much of the way one Smooth, Flatten, Set or Erase dab moves a point at the brush's centre at full strength. */
const SCULPT_RATE_PER_DAB_ADAPTATION = 0.5;
/**
 * The agent's brush runs (`agentSculpt`, `agentVertexPaint`; a browser adaptation, FG.R2): between two points given, a dab
 * every this share of the radius -- close enough that a line of dabs reads as one stroke.
 */
const AGENT_DAB_SPACING_ADAPTATION = 0.25;
/** `geometry.texture`'s points: the face nearest each, when within this many metres of it. */
const AGENT_FACE_REACH_M_ADAPTATION = 1;

/** The nearest point to `p` on triangle a b c (Ericson, Real-Time Collision Detection 5.1.5). */
function closestOnTriangle(p: readonly number[], a: readonly number[], b: readonly number[], c: readonly number[]): Vec3 {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [a[0]!, a[1]!, a[2]!];
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [b[0]!, b[1]!, b[2]!];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [c[0]!, c[1]!, c[2]!];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * den), scale(ac, vc * den)));
}

/** A brush's path: each point given, and between two a point every `step` (map units). */
function brushPath(points: readonly (readonly number[])[], step: number): Vec3[] {
  const out: Vec3[] = [];
  points.forEach((p, i) => {
    const q: Vec3 = [p[0]!, p[1]!, p[2]!];
    const prev = out.length ? points[i - 1]! : null;
    if (prev && step > 0) {
      const d = Math.hypot(q[0] - prev[0]!, q[1] - prev[1]!, q[2] - prev[2]!);
      const n = Math.floor(d / step);
      for (let k = 1; k < n; k++) out.push(lerpV(prev, q, (k * step) / d));
    }
    out.push(q);
  });
  return out;
}
const lerpV = (a: readonly number[], b: readonly number[], t: number): Vec3 => [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
/**
 * Move's drag direction: the surface's normal as the screen shows it, unless it shows shorter than this share of a unit
 * up the screen (the normal seen nearly end on), then straight up the screen (a browser adaptation, FG.R2).
 */
const SCULPT_MOVE_END_ON_ADAPTATION = 0.35;
/** The vertex brush's fill: how solid at the least strength, and how much more at full (drawn; a browser adaptation). */
const VERTEX_FILL_LEAST_ADAPTATION = 0.04;
const VERTEX_FILL_SPAN_ADAPTATION = 0.7;
/**
 * The way the Displacement brush pushes (the Forge's owner (crispy, OT.R112), 2026-12-05: "they have a normal mode, which defines the
 * direction in which the brush is applied ... implement something like this"; a browser adaptation, FG.R2): the surface's
 * mean normal under the brush, dab by dab; the screen's (toward the eye); the normal where the stroke was pressed, held
 * for the stroke; or a world axis.
 */
type SculptNormalMode = 'average' | 'screen' | 'press' | 'x' | 'y' | 'z';
const SCULPT_NORMAL_MODES: readonly { value: SculptNormalMode; label: string }[] = [
  { value: 'average', label: 'Average' }, { value: 'screen', label: 'Screen' }, { value: 'press', label: 'Mouse Down' },
  { value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' },
];
/**
 * The Displacement layer's mode tabs: Raise and Lower one brush, Shift held lowering (the Forge's owner (crispy, OT.R112), 2026-12-05:
 * "merge the raise/lower brush into one"); `lower` stays a mode of `./displacement` `sculpt`, the stroke's with Shift.
 */
// Raise and Lower each a brush of its own (the Forge's owner (crispy, OT.R112), 2026-12-07: "split the raise/lower in two brushes, so that the
// shift doesn't conflict"): Shift no longer lowers.
const SCULPT_TABS: readonly SculptMode[] = SCULPT_MODES;
const SCULPT_MODE_INFO: Readonly<Record<SculptMode, { label: string; colour: number; title: string }>> = {
  raise: { label: 'Raise', colour: 0x7ccf6c, title: 'Raise: each dab lifts the surface under the brush (Ctrl+drag smooths)' },
  lower: { label: 'Lower', colour: 0xe0805c, title: 'Lower: each dab sinks the surface under the brush (Ctrl+drag smooths)' },
  move: { label: 'Move', colour: 0x5cd6c8, title: 'Move: press on the surface and drag -- the points under the brush follow the pointer along the surface\u2019s normal (up the screen lifts), the falloff easing it out to the radius; drag back and it goes back. Strength: how much of the drag they follow (100 %: all of it)' },
  smooth: { label: 'Smooth', colour: 0x6cb4ff, title: 'Smooth: each dab eases each point toward its neighbours' },
  flatten: { label: 'Flatten', colour: 0xe2c35a, title: 'Flatten: each dab moves the surface toward the height the stroke started on' },
  set: { label: 'Set', colour: 0xc08cff, title: 'Set: each dab moves the surface toward the Height in the panel' },
  erase: { label: 'Erase', colour: 0xb8b8b8, title: 'Erase: each dab moves the surface back toward the face it was made from (height 0)' },
  // Ramp, Terrace and Noise (the Forge's owner (crispy, OT.R112), 2026-12-07: "sure add those"; `./brushShapes`).
  ramp: { label: 'Ramp', colour: 0xf0a04b, title: 'Ramp: press where the ramp starts and drag to where it ends -- on release the surface along the line, as wide as the brush, is laid toward a straight slope from the one to the other (the falloff softens its sides). Strength: how far toward it (100 %: onto it)' },
  terrace: { label: 'Terrace', colour: 0xe86fa8, title: 'Terrace: each dab steps the surface into flat ledges, Step Height apart -- counted up the way the brush pushes where the stroke starts (Normal Mode Y: level with the world)' },
  noise: { label: 'Noise', colour: 0xff6b6b, title: 'Noise: each dab roughens the surface with bumps about Noise Size across -- the same pattern in the same place, so strokes over it deepen it' },
};
/** Noise's bumps and Terrace's steps, as the panel starts (metres; Forge choices). */
const SCULPT_NOISE_M_DEFAULT = 2;
const SCULPT_STEP_M_DEFAULT = 1;
/** The height of a shape made where none can be pulled, with no snap and none pulled before: a metre (10 game units; a browser adaptation). */
const BLOCK_DEFAULT_PULL_ADAPTATION = 10;
/** The resize handles' size on screen, how near a press must be to take one (CSS pixels), and the least extent a handle leaves (game units, snap off). */
const BLOCK_HANDLE_PX = 11;
const BLOCK_HANDLE_PICK_PX = 12;
const BLOCK_HANDLE_MIN = 0.01;
/** The preview's faces: how see-through, and their colour with no texture chosen (a browser adaptation). */
const BLOCK_SOLID_OPACITY = 0.8;
const BLOCK_SOLID_PLAIN = 0x9a9a9a;
/** The start marker's cross off the workplane (no snap step): its arm this share of the distance from the camera. */
const BLOCK_START_CROSS_SHARE = 0.02;

/** How many of the nearest points or edges a pick tests for being seen before it gives up (each test a ray). */
const VISIBLE_TESTS_MAX = 8;

/** How near the pointer (CSS pixels) a point or an edge is taken in point and edge mode (a browser adaptation). */
const PICK_PX = 12;
/** A point's handle, CSS pixels across (a browser adaptation, after a level editor's vertex squares). */
const HANDLE_PX = 9;
/**
 * The hover's and the selection's lines, CSS pixels wide (the Forge's owner (crispy, OT.R112), 2026-11-16: "make the edge hover/select line
 * thicker ... make it more obvious that it is hovered/selected. keep the same colors"; a browser adaptation): an edge's
 * own, and the outline of a face or an object -- drawn as screen-space lines (`thickLines`), the renderer's own a pixel.
 */
const EDGE_PX = 4;
const OUTLINE_PX = 3;
/** An object's outline is its feature edges (`featureEdges`); past this many it is left out (a world section's terrain). */
const OUTLINE_EDGES_MAX = 6000;
const HANDLE_GEOMETRY = new BoxGeometry(1, 1, 1);

/** Empties a drawing layer, freeing what each child made for itself (never the handles' shared cube). */
/** Objects a group's clearing takes off but never disposes: kept to be drawn again (the hover's cage handles). */
const KEPT_OBJECTS = new WeakSet<Object3D>();

function clearGroup(g: Group): void {
  for (const c of [...g.children]) {
    g.remove(c);
    if (KEPT_OBJECTS.has(c)) continue;
    const m = c as Mesh;
    if (m.geometry && m.geometry !== HANDLE_GEOMETRY) m.geometry.dispose();
    (m.material as { dispose?: () => void } | undefined)?.dispose?.();
  }
}

/** An object's edges and points, drawable and pickable on screen. */
interface Cage { edges: Float32Array; points: Float32Array; verts: number[]; edgeKeys: string[] }

/** The geometry's selection as a step of the page's history keeps it: its mode, objects, and each object's items. */
/**
 * The selection modes each Edit tool works in, and is shown in: Fill Hole on edges; Thicken on faces; Merge on points or edges; Grow and Shrink Selection on points, edges or faces; Select Edge Loop and Ring on edges; Extrude and Separate on faces; Bridge on two faces or two edges; Flip on
 * faces or whole objects; Inset on faces; Loop Cut on edges; Bevel on edges or faces (their outline); Subdivide on faces or edges; the Knife (a tool
 * clicked on the mesh, no selection needed) in every mode but Object; Dissolve on points, edges or faces (an object has nothing round it to merge into); Delete on all.
 */
const EDIT_TOOL_MODES: Readonly<Record<string, readonly SelectMode[]>> = {
  fill: ['edge'], thicken: ['face'], mergemeshes: ['object'], clip: ['object', 'face'], mirror: ['object', 'face'], merge: ['point', 'edge'], grow: ['point', 'edge', 'face'], shrink: ['point', 'edge', 'face'], loop: ['edge'], ring: ['edge'], ribs: ['edge'], connect: ['edge', 'point'], collapse: ['edge', 'face'], extend: ['edge'], loopcut: ['edge'], bevel: ['edge', 'face'], extrude: ['face'], inset: ['face'], subdivide: ['face', 'edge'],
  knife: ['point', 'edge', 'face'], bridge: ['face', 'edge'], separate: ['face'], flip: ['face', 'object'],
  selectall: ['object', 'point', 'edge', 'face'], invert: ['object', 'point', 'edge', 'face'],
  snapgrid: ['point', 'edge', 'face'], snapvert: ['point'], snapedge: ['edge'],
  dissolve: ['point', 'edge', 'face'], delete: ['object', 'point', 'edge', 'face'],
};

/** The Edit menu's commands on the geometry (`GeometryEditor.command`): Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+D and Delete. */
export type GeometryCommand = 'copy' | 'cut' | 'paste' | 'delete';
/** The Ctrl chords of `GeometryCommand`, by key code (the page's own, `../keys`). */
/** Copy, Cut and Paste by their commands in the shortcut list (`../shortcuts`). */
const GEO_COMMANDS: readonly [string, GeometryCommand][] = [['app.copy', 'copy'], ['app.cut', 'cut'], ['app.paste', 'paste']];
/** The edit tools' commands (`../shortcuts`), each the button it presses -- in the modes its command applies in. */
const GEO_TOOL_KEYS: readonly [string, string][] = [
  ['geo.grow', 'grow'], ['geo.shrink', 'shrink'], ['geo.knife', 'knife'], ['geo.loop', 'loop'], ['geo.ring', 'ring'], ['geo.ribs', 'ribs'],
  ['geo.thicken', 'thicken'], ['geo.snapVertex', 'snapvert'], ['geo.bridgeEdges', 'bridge'], ['geo.bridge', 'bridge'], ['geo.snapEdges', 'snapedge'],
  ['geo.collapse', 'collapse'], ['geo.clip', 'clip'], ['geo.mirror', 'mirror'], ['geo.extend', 'extend'], ['geo.bevel', 'bevel'], ['geo.quickBevel', 'bevel'],
  ['geo.inset', 'inset'], ['geo.separate', 'separate'], ['geo.connect', 'connect'], ['geo.merge', 'merge'], ['geo.mergeMeshes', 'mergemeshes'],
  ['geo.fill', 'fill'], ['geo.quadSlice', 'subdivide'], ['geo.flip', 'flip'], ['geo.snapGrid', 'snapgrid'],
];
/** Each Edit tool button's command, for its tooltip's key (`drawBar`). */
const TOOL_COMMAND: Readonly<Record<string, string>> = { ...Object.fromEntries([...GEO_TOOL_KEYS].reverse().map(([id, tool]) => [tool, id])), selectall: 'geo.selectAll', invert: 'geo.invert' };

export interface GeometrySelectionState { mode: SelectMode; objects: string[]; items: [string, (number | string)[]][] }

/**
 * The geometry as one step of the page's history left it (bug 20): a copy, over the map it was made on, and the hull
 * objects of collision editing (`./hullGeometry`) as they stood, null before it was opened.
 */
/** An Outliner row of a geometry layer: an object, its kind ('world' a map section), and whether it is selected. */
export interface OutlineRow {
  id: string; name: string; kind: GeoObject['kind'] | 'world'; selected: boolean;
  /** Its node off at the load (`GeoObject.hidden`, saved). Absent: on. */
  hidden?: true;
  /** Quick-hidden in this editor (`quickHidden`, not saved). Absent: no. */
  quickHidden?: true;
}

/** `authored`: a person's edit made it (bug 1's `savedGeometry`); absent, as `edited` says. */
export interface GeometrySnapshot { map: LoadedMap; geo: FrozenGeometry; edited: boolean; authored?: boolean; hull?: FrozenGeometry | null }


/** The camera's letters while it navigates, as the page's (`../keys` `FLY_LETTERS`). */
/** Meshes kept as they were before a tool touched them, to be put back whole where a later object refuses it. */
function meshSaver(): { save(m: EditMesh): void; restore(): void } {
  const was = new Map<EditMesh, EditMesh>();
  return {
    save: (m) => { if (!was.has(m)) was.set(m, cloneMesh(m)); },
    restore: () => { for (const [m, copy] of was) Object.assign(m, copy); },
  };
}

/** Dissolve's title in Point and Edge mode, and in Face mode (the same button, one name: the Forge's owner (OT.R112), 2026-12-03). */
const DISSOLVE_TITLE = 'Dissolve (Backspace): the selected points or edges go and the faces round them merge, no hole';
const COMBINE_TITLE = 'Dissolve (Backspace): in Face mode, the edges between selected faces that lie flat together taken away, so they make one face (faces at an angle stay apart)';

/** A Shift-drag extrude's new face during the drag (`GeometryEditor.liveMade`). */
interface LiveMadeFace { at: Vec3[]; moves: boolean[]; texel: number; size: readonly [number, number]; slots: { attr: BufferAttribute | InterleavedBufferAttribute; i: number; k: number; uv: [number, number] }[] }

/** Clip / Mirror with nothing under the pointer: the line drawn on a plane facing the view this far along the pointer's ray (game units; the reference editor's 512, its own units -- a browser adaptation). */
const LINE_TOOL_REACH_ADAPTATION = 512;
/** Clip's Keep choices, by the setting's index. */
const CLIP_KEEPS = ['front', 'back', 'both'] as const;

/** A tooltip's own key in brackets taken out ("Knife (C): ..." -> "Knife: ..."): its keys come from the shortcut list. */
function stripKey(title: string): string {
  return title.replace(/\s\((?:(?:Ctrl|Alt|Shift)\+)*(?:[A-Z0-9]|F\d{1,2}|Numpad [+\-\u2212]|Backspace|Delete|Del|Enter|Esc)\)/, '');
}
/** A tooltip with command `id`'s keys after it (`../shortcuts`), as the page's toolbar shows them. */
function withKeys(title: string, id: string): string {
  const k = keysLabel(id);
  return k ? `${title} \u00b7 ${k}` : title;
}
/** "; Enter cuts, Del takes a point back": each command's first key and what it does, for a status line ('' with none). */
function keyWords(pairs: readonly (readonly [string, string])[]): string {
  const parts = pairs.flatMap(([id, words]) => { const k = keyLabel(id); return k ? [`${k} ${words}`] : []; });
  return parts.length ? `; ${parts.join(', ')}` : '';
}

/** A burst of edits settles this long before the collision is rebuilt (`buildSoon`): one rebuild for a run of keys. */
const BUILD_SETTLE_MS = 100;
/** Each collision type's colour, as the collision view draws it (`../hull` `HULL_COLOURS`): its tab, the brush's hover and cursor. */
const TYPE_COLOURS: Record<CollisionType, number> = { floor: HULL_COLOURS.floor, wall: HULL_COLOURS.wall, passthrough: HULL_COLOURS.skip, climbable: HULL_COLOURS.climb };
/** The collision view's preview during a drag is built at most this often (`previewSoon`): a build is 3-18 ms. */
const PREVIEW_MS = 60;
const IDENTITY4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];


export class GeometryEditor {
  /** The geometry the tools work on: the drawn geometry, or the hull objects while collision editing is on. */
  private geo: WorldGeometry | null = null;
  /**
   * Collision editing (the Forge's owner (crispy, OT.R112), 2026-11-15: "a collision edit toggle in geometry mode ... like I was just editing another
   * geometry"; `./hullGeometry`): on, `geo` is the hull objects (`hullGeo`) and the drawn geometry waits in `drawGeo`.
   */
  private collisionOn = false;
  /**
   * The Texture layer (the Forge's owner (crispy, OT.R112), 2026-11-16: "a third button/layer/mode for textures. in this mode we can't edit
   * geometry, but only apply textures ... the active texture painting ux/workflow similar to how we do it for ai tile
   * painting"): the drawn geometry, its shape left alone -- no gizmo, no Create, Edit or Displace, no Delete -- and the
   * brush laying the chosen texture (`textureName`) on the faces a click or a drag passes over, as Apply lays it.
   */
  private textureOn = false;
  /**
   * The Vertex Paint layer (the Forge's owner (crispy, OT.R112), 2026-11-28: "a full vertex blending painting similar to our texture painting ...
   * only allow what is natively allowed in engine ... only edit the baked part"; `./vertexPaint`): the drawn geometry, its
   * shape left alone as on the Texture layer, and a brush laying the disc's own per-vertex RGBA -- the baked colour
   * (`record2`, which the engine's rig multiplies only on a lit node), or the alpha a texture layer blends by -- on the
   * corners within its radius. Select, Paint, Sample and Apply as every paint layer; Ctrl while painting smooths.
   */
  private vertexOn = false;
  /**
   * The Displacement layer (the Forge's owner (crispy, OT.R112), 2026-12-05: displacement painting with subdivision levels, "we can have multi levels
   * as we are only doing this in the editor, once we bake the map, it will be converted to final triangle output";
   * `./displacement`): the drawn geometry's four-sided faces made displacement grids (Apply, at the chosen Subdivisions)
   * and sculpted by a brush at any level -- the faces themselves not edited, as on the paint layers. Select, Paint,
   * Sample and Apply as every paint layer; Ctrl while painting smooths.
   */
  private sculptOn = false;
  /** The Texture, Vertex Paint and Displacement layers: no Create, Edit or Select tools there (the faces themselves are not reshaped). */
  private get shapeLocked(): boolean { return this.textureOn || this.vertexOn || this.sculptOn; }
  /**
   * Another tool than Select on (Create, Texture, Vertex Paint, Sculpt): Select's own commands (the selection modes, Edit,
   * Select) off the palette, each tool showing its own buttons alone (the Forge's owner, 2026-12-08: "do the same thing for
   * the create button in geometry mode. basically every tool should have it's own buttons for that tool").
   */
  private get selectToolOff(): boolean { return this.shapeLocked || this.blockOn; }
  /**
   * The Edit and Select commands off the palette: another tool than Select on, or the Collision layer's Paint or Sample
   * (the Forge's owner, 2026-12-08: "when in surface/collision layer, and in the paint/sample tool, hide these tools in the
   * viewport. keep the vertex/face/edge/object") -- the selection modes stay there.
   */
  private get editCommandsOff(): boolean { return this.selectToolOff || (this.collisionOn && this.tool !== 'select'); }
  /** The sculpt brush (its radius in metres apart, `sculptRadiusM`); `level` null for each face's finest; `heightM` Set's height. */
  private readonly sbrush: { mode: SculptMode; strength: number; falloff: VertexFalloff; level: number | null; heightM: number; normal: SculptNormalMode; noiseM: number; stepM: number } = {
    mode: 'raise', strength: 0.5, falloff: 'smooth', level: null, heightM: 0, normal: 'average', noiseM: SCULPT_NOISE_M_DEFAULT, stepM: SCULPT_STEP_M_DEFAULT,
  };
  private sculptRadiusM = VERTEX_RADIUS_M;
  /** An agent's sculpt run's own push (`agentSculpt` direction), over the Normal Mode's; null otherwise. */
  private agentPush: Vec3 | null = null;
  /** The Subdivisions Apply makes (or re-levels) a displacement at. */
  private sculptPower = DISPLACEMENT_POWER_DEFAULT;
  /** The Displacement layer's rows (Displacement Mode, Subdivisions, Displacement), shown with the layer. */
  private sculptPanel: HTMLElement | null = null;
  private sculptFields: { level: HTMLSelectElement; radius: HTMLInputElement; radiusNum: HTMLElement; strength: HTMLInputElement; strengthNum: HTMLElement; falloff: HTMLSelectElement; normal: HTMLSelectElement; height: HTMLInputElement; heightRow: HTMLElement; noise: HTMLInputElement; noiseRow: HTMLElement; step: HTMLInputElement; stepRow: HTMLElement } | null = null;
  private readonly sculptModeTabs = new Map<SculptMode, HTMLButtonElement>();
  private sculptPowerSel: HTMLSelectElement | null = null;
  private sculptPowerMixed: HTMLOptionElement | null = null;
  /**
   * A sculpt stroke: its pointer, where the last dab was, whether it smooths (Ctrl at its press), the brush's axis (the
   * face it started on), Flatten's height, each mesh's seams and directions read once, the faces changed, and those to
   * draw again at the next frame.
   */
  private sstroke: {
    pointerId: number; lastX: number; lastY: number; smooth: boolean; target: number | null; warned: boolean;
    /** Move's hold (`grabDisplacements`): per mesh its faces' grabs; where the press was and the screen's pixels per unit of lift. */
    grab: { holds: Map<EditMesh, DisplacementGrab[]>; points: Map<EditMesh, PointHold>; x: number; y: number; perUnit: [number, number] } | null;
    /** Normal Mode Mouse Down's way: the surface's normal where the stroke was pressed, null till the first hit. */
    pressDir: Vec3 | null;
    meshes: Map<EditMesh, { plan: SewPlan; ctx: DisplacementContext; owners: Map<number, GeoObject> }>;
    changed: Map<EditMesh, Set<number>>; pending: Map<EditMesh, Set<number>>; queued: boolean;
    /** Each drawn grid's place, read once: (mesh, face) -> the drawn meshes and its first vertex there. */
    slots: Map<EditMesh, Map<number, { mesh: Mesh; base: number }[]>> | null;
    /** Each reshaped grid as it stands now and its box, made once a dab: what the brush's pick and the live draw read. */
    grids: Map<EditMesh, Map<number, { grid: DisplacementGrid; min: Vec3; max: Vec3 }>>;
    touched: Set<object>;
    /**
     * The plain faces' points (`./meshSculpt`), per mesh: its topology read once, the points the stroke moved, how their
     * corners were shaded before (`cornerShading`), and those to draw again at the next frame.
     */
    points: Map<EditMesh, { topo: MeshTopology; moved: Set<number>; flat: Map<number, boolean>; pending: Set<number> }>;
    /** Flatten's plane on plain points: through where the stroke started, square to the way the brush pushed there. */
    plane: SculptPlane | null;
    /** Ramp: where the press was, and where the drag is now -- laid on release (`layRamp`). */
    rampFrom: Vec3 | null; rampTo: Vec3 | null;
    /** Each part's drawn meshes, read once: where a moved point's corners are drawn. */
    partMeshes: Map<LoadedMesh, Mesh[]> | null;
  } | null = null;
  /** The vertex brush (its radius in metres apart, `vertexRadiusM`, turned into map units where it is used). */
  private readonly vbrush: Omit<VertexBrush, 'radius'> = { channel: 'colour', rgb: [VERTEX_UNITY, VERTEX_UNITY, VERTEX_UNITY], alpha: 0, strength: 0.5, falloff: 'smooth' };
  private vertexRadiusM = VERTEX_RADIUS_M;
  /**
   * A Shift + middle drag sizing the brush on (`brushAdjustDown`): its pointer, where it was pressed, the radius and
   * strength it started from (Esc puts them back), which brush, and the one of the two the drag keeps to once it moves.
   */
  private brushAdjust: { id: number; x: number; y: number; r0: number; s0: number; vertex: boolean; axis: 'radius' | 'strength' | null } | null = null;
  /** What the layer shows -- and so what it paints: Colour the RGB, Alpha the alpha, Shaded nothing (`setVertexView`). */
  private vertexView: VertexView = 'colour';
  /** New Blend Mesh's button: pressable with faces or objects selected (`drawBar`). */
  private meshFromSelectionBtn: HTMLButtonElement | null = null;
  /** The name on New Blend Mesh's texture half: the texture the mesh wears, or the faces' own. */
  private blendMeshTexName: HTMLElement | null = null;
  /** The Vertex Paint layer's rows (Paint Channel, View, Lit, Blend Mesh), shown with the layer. */
  /**
   * A layer's row, marked a mode property (`data-mode-property`): a row of one button (Mesh from Selection, Open UV Editor) is
   * Mode Properties' still, never taken for a command and moved to the palette or the toolbar (the Forge's owner (OT.R112), 2026-12-04:
   * "where is the blend layer button now? I don't see it").
   */
  /** The brush panel's word on what the alpha does (shown with the Alpha alone). */
  /** The geometry `vpIndex` was read off: a new map's (a new base, an undo's copy) reads it again. */
  private vpIndexGeo: WorldGeometry | null = null;
  private vertexPanel: HTMLElement | null = null;
  /** The panel's fields, set from the brush as it stands (`vertexUi`). */
  private vertexFields: { colour: HTMLInputElement; bytes: HTMLElement; alpha: HTMLInputElement; alphaNum: HTMLElement; radius: HTMLInputElement; radiusNum: HTMLElement; strength: HTMLInputElement; strengthNum: HTMLElement; falloff: HTMLSelectElement; colourRow: HTMLElement; alphaRow: HTMLElement } | null = null;
  private readonly vertexChannelTabs = new Map<VertexChannel, { b: HTMLButtonElement; swatch: HTMLElement }>();
  private readonly vertexViewTabs = new Map<VertexView, HTMLButtonElement>();
  /** The vertex panel's Lit box (`deps.lit`), null without the hook. */
  private vertexLitBox: HTMLInputElement | null = null;
  /** The Texture layer's UV checker box (`deps.textureView`), empty without the hook. */
  private readonly textureViewBoxes: { box: HTMLInputElement; hook: { get: () => boolean } }[] = [];
  /** The Colour and Alpha views' meshes, an object's solid faces and its blending ones, until the world is drawn again. */
  private readonly vertexViewLayer = new Group();
  private readonly vertexViewMeshes = new Map<string, { o: GeoObject; parts: { mesh: Mesh; corners: Int32Array; gridFaces: Int32Array; gridPoints: Int32Array; blend: boolean }[] }>();
  /** The faces by object for the brush's reach, read off the geometry as drawn (`redrawWorld` drops it). */
  private vpIndex: ObjectFaceIndex | null = null;
  /** Each corner's drawn vertex in the view (its part, its index there), for a stroke's live colour (`redrawWorld` drops it). */
  private vpSlots: Map<EditMesh, { parts: LoadedMesh[]; part: Int32Array; vertex: Int32Array }> | null = null;
  /**
   * A vertex stroke: its pointer, where the last dab was, whether it smooths (Ctrl at its press), the layer it paints (the
   * alpha: the texture of the face it started on, `vertexHitAt`; the colour: every face, `undefined`), what it changed,
   * and the parts and objects to redraw at the next frame.
   */
  private vstroke: {
    pointerId: number; lastX: number; lastY: number; smooth: boolean; layer: string | null | undefined; locked: boolean;
    corners: number; parts: Set<LoadedMesh>; objects: Set<string>; queued: boolean; refused: boolean;
    /** Every draw and object the whole stroke painted (`parts` and `objects` are emptied each frame, once redrawn). */
    allParts: Set<LoadedMesh>; allObjects: Set<string>;
  } | null = null;
  /**
   * The directions of each mesh's displaced faces (`./displacement` `displacementContext`), read once until the world is
   * drawn again (`redrawWorld`, `redraw`): they hang on the faces' corners alone, which a paint or sculpt stroke leaves.
   */
  private dispCtx = new WeakMap<EditMesh, DisplacementContext>();
  private ctxOf(m: EditMesh): DisplacementContext {
    let c = this.dispCtx.get(m);
    if (!c) { c = displacementContext(m); this.dispCtx.set(m, c); }
    return c;
  }
  /** Each drawn grid's colours in the view, for a vertex stroke's live colour: (mesh, face) -> the draws and its first vertex there. */
  private vpGridSlots: Map<EditMesh, Map<number, { part: LoadedMesh; base: number }[]>> | null = null;
  /** The textures as the brush's previews draw them (the hover, the stroke), one each by name. */
  private readonly brushTextures = new Map<string, DataTexture>();
  /** A stroke's painted faces, drawn textured until its end compiles the world (one rebuild a stroke, not a face). */
  private readonly strokeLayer = new Group();
  private editGroup!: HTMLElement;
  /** The Select section of the Edit tools (grow, shrink, loop, ring, ribs): beside Edit. */
  private selectGroup!: HTMLElement;
  private drawGeo: WorldGeometry | null = null;
  private hullGeo: WorldGeometry | null = null;
  /**
   * The Texture and Vertex Paint tools' own Select / Paint / Sample / Apply (`../paintTools`), in the Tool Properties panel
   * of whichever is on (`texturePaintSlot`, `vertexPaintSlot`); the toolbar's own are the Collision layer's.
   */
  private paintBar: PaintToolBar | null = null;
  private texturePanel: HTMLElement | null = null;
  private texturePaintSlot: HTMLElement | null = null;
  private vertexPaintSlot: HTMLElement | null = null;
  /** The paint tools' Paint tooltip (the Displacement tool's own, Sculpt, written over it while it is on). */
  private readonly paintTitle = 'Paint: click or drag to lay the active texture or vertex colour; Shift+click samples';
  private surfaceGroup!: HTMLElement;
  /** The Collision layer's second row: the chosen property's values (`surfaceGroup` the property's dropdown). */
  private surfaceValueGroup!: HTMLElement;
  /**
   * Collision painting (the Forge's owner (crispy, OT.R112), 2026-11-15: "more of a paint brush, click to paint the current type ... a collision
   * paint mode toggle in the collision layer settings ... a paint brush/sample tool ... not a dropdown, but more of a
   * quick tab ... in each tab it should show the collision type color"; the same UX texture painting will take): the
   * type tabs (`collisionType`) and Paint, the brush (a click or a drag paints the faces under it the active type; the
   * owner, 2026-11-15: no Apply, no Sample). A stroke is one undo step; a face's twins are painted with it.
   */
  private collisionType: CollisionType = 'floor';
  /** The climb flag the Climbable tab paints (its menu, `CLIMB_FLAGS`), shown on the tab. */
  private climbFlag: number = CLIMB_FLAG_DEFAULT;
  private climbFlagLabel: HTMLElement | null = null;
  /**
   * The property the Collision section paints (the Forge's owner (crispy, OT.R112), 2026-11-20: "a way to paint every property type when we switch
   * the mode ... the top bar changes to what we could paint for that property"): Type (the type tabs above), Area,
   * Reverb zone, Material or Camera, each with its value tabs; the view is coloured by it (`deps.onSurfaceProperty`),
   * and Paint, Sample and Apply set it alone, every other word kept (`withSurfaceChange`).
   */
  private surfaceProp: HullColourBy = 'type';
  /** Each property's brush: what Paint and Apply lay for it. */
  private readonly brush: { inside: boolean; reverbZone: 0 | 1; material: number; cameraThrough: boolean; slide: number } = { inside: true, reverbZone: 0, material: 0, cameraThrough: true, slide: 0 };
  private propSel: HTMLSelectElement | null = null;
  private readonly propRows = new Map<HullColourBy, HTMLElement>();
  private readonly valueTabs: { by: 'indoors' | 'reverb' | 'camera' | 'slide'; value: boolean | number; b: HTMLButtonElement }[] = [];
  private materialSel: HTMLSelectElement | null = null;
  private materialSwatch: HTMLElement | null = null;
  /**
   * The cursor's words on the Collision layer (the Forge's owner (crispy, OT.R112), 2026-11-15: "show the current collision type as a cursor overlay
   * text (especially useful for climbable types)", "also when we are not in paint mode"): the face's type under the
   * pointer and, while painting and a click would change it, what it becomes -- `Floor -> Climbable 4 Crate`.
   */
  /** The tip beside the pointer (`../brushLook` `PaintTip`, every brush's one look). */
  private readonly paintTip: PaintTip;
  private pointerClient: { x: number; y: number } | null = null;
  /** A face's words in the tip's words: its type, and a climbable one's flag. */
  private typeWords(s: Surface): string {
    const t = collisionTypeOf(s);
    const label = COLLISION_TYPES.find((x) => x.type === t)?.label ?? t;
    if (t !== 'climbable') return label;
    const f = climbFlagOf(s);
    return `${label} ${CLIMB_FLAGS.find((c) => c.flag === f)?.short ?? f}`;
  }
  private showPaintTip(text: string | null, channel?: VertexChannel): void {
    const at = this.pointerClient;
    // Vertex paint's channel, a badge before the words (`.fx-paint-tip[data-channel]`): COLOUR or ALPHA at a glance.
    this.paintTip.show(text, at, channel ? (channel === 'colour' ? 'COLOUR' : 'ALPHA') : undefined);
  }
  private climbMenu: HTMLElement | null = null;

  /**
   * The Climbable tab's menu: the climb flags under the tab, the one painting marked (Esc stops painting). Placed
   * fixed under the tab (the toolbar may clip what hangs out of it); a press elsewhere or Esc closes it.
   */
  private toggleClimbMenu(tab: HTMLElement): void {
    if (this.climbMenu) { this.closeClimbMenu(); return; }
    const doc = this.deps.doc;
    const menu = doc.createElement('div');
    menu.className = 'fx-climb-menu';
    menu.setAttribute('role', 'menu');
    const item = (text: string, on: boolean, run: () => void): void => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `fx-climb-item${on ? ' is-on' : ''}`;
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(on));
      b.textContent = text;
      b.addEventListener('click', () => { this.closeClimbMenu(); run(); });
      menu.append(b);
    };
    const chosen = this.collisionType === 'climbable';
    for (const c of CLIMB_FLAGS) {
      item(c.label, chosen && c.flag === this.climbFlag, () => {
        this.climbFlag = c.flag;
        this.pickType('climbable');                            // the active type and its flag; Paint or Apply lays them
      });
    }
    const r = tab.getBoundingClientRect();
    menu.style.left = `${Math.round(r.left)}px`;
    menu.style.top = `${Math.round(r.bottom + 4)}px`;
    doc.body.append(menu);
    this.climbMenu = menu;
    const away = (e: Event): void => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.contains(e.target as Node) && !tab.contains(e.target as Node)) {
        this.closeClimbMenu();
        if (e instanceof KeyboardEvent) e.stopPropagation();
      }
    };
    this.climbMenuAway = away;
    doc.addEventListener('pointerdown', away, true);
    doc.addEventListener('keydown', away, true);
  }
  private climbMenuAway: ((e: Event) => void) | null = null;
  private closeClimbMenu(): void {
    this.climbMenu?.remove();
    this.climbMenu = null;
    if (this.climbMenuAway) {
      this.deps.doc.removeEventListener('pointerdown', this.climbMenuAway, true);
      this.deps.doc.removeEventListener('keydown', this.climbMenuAway, true);
      this.climbMenuAway = null;
    }
  }
  /**
   * The paint tool's mode on the Collision and Texture layers (`../paintTools`; the Forge's owner (crispy, OT.R112), 2026-11-16: "We have 3 modes.
   * Select(default), Paint, Sample"): Select edits (the Collision layer) or picks faces for Apply; Paint lays what is
   * active (the collision type, the texture) on what the brush passes over; Sample takes it off a face. Select on any
   * other layer.
   */
  private tool: PaintTool = 'select';
  /** The mode a sample goes back to: Paint, or Select. */
  private toolBeforeSample: 'select' | 'paint' = 'select';
  private get paintOn(): boolean { return this.tool === 'paint'; }
  private get sampling(): boolean { return this.tool === 'sample'; }
  /** Shift held: a click while painting samples (the Forge's owner (crispy, OT.R112), 2026-11-16: "toggle to that mode by pressing shift+click"). */
  private shiftHeld = false;
  private toolBar!: PaintToolBar;
  private toolGroup!: HTMLElement;
  private readonly typeTabs = new Map<CollisionType, HTMLButtonElement>();
  /**
   * The geometry's twin index (`./hullGeometry` `twinIndexOf`: each face's coincident faces, which a collision dab paints
   * with it), kept for the geometry it was read off until an edit changes its shape (`edit`, but a paint stroke's).
   */
  private twinIndex: { geo: WorldGeometry; twins: ReturnType<typeof twinIndexOf> } | null = null;
  private twinsOf(): ReturnType<typeof twinIndexOf> {
    const geo = this.geo!;
    if (this.twinIndex?.geo !== geo) this.twinIndex = { geo, twins: twinIndexOf(geo) };
    return this.twinIndex.twins;
  }
  private stroke: {
    pointerId: number; lastX: number; lastY: number; done: Set<string>; faces: number;
    twins: (o: GeoObject, f: number) => { o: GeoObject; f: number }[];
  } | null = null;
  private strokeDrawQueued = false;
  /**
   * The Layer tabs, the object bar's first section (the Forge's owner (crispy, OT.R112), 2026-11-15: "in the second toolbar ... a geometry layer
   * and a collision layer"; then "like a quicktab, similar to ... the little tabs in the asset browser", their
   * `.fx-asset-tab` look): what Geometry mode's tools edit, the drawn geometry or the collision (`setCollision`).
   */
  private layerSel!: HTMLSelectElement;
  /** The selection modes' twins in the floating tools panel (2026-12-04), kept to the toolbar's (`drawBar`). */
  private modeTwins = new Map<SelectMode, HTMLButtonElement>();
  /** Their section, hidden while another tool than Select is on (`selectToolOff`). */
  private modeTwinsGroup: HTMLElement | null = null;
  /** The Sculpt tool's brushes in the viewport's palette (`deps.tools`): its section, shown while Sculpt is on, and each brush's button. */
  private sculptPaletteGroup: HTMLElement | null = null;
  /** Its Subdivision Actions' copies in the palette (Create, Bake, Remove Subdivision), shown with the brushes. */
  private sculptActionsPaletteGroup: HTMLElement | null = null;
  private readonly sculptPaletteBtns = new Map<SculptMode, HTMLButtonElement>();
  /** The Texture and Vertex Paint tools' Paint, Sample and Apply in the palette: its section, shown while either is on, and its buttons. */
  private paintPaletteGroup: HTMLElement | null = null;
  private readonly paintPaletteBtns = new Map<'paint' | 'sample' | 'apply', HTMLButtonElement>();
  /** The Layer dropdown's twin in Mode Properties (2026-12-04), kept to the toolbar's. */
  private layerTwin: HTMLSelectElement | null = null;
  private layerGroup!: HTMLElement;
  /** The drawn geometry, in either mode. */
  private get drawGeometry(): WorldGeometry | null { return this.collisionOn ? this.drawGeo : this.geo; }
  /**
   * Quick hide (the Forge's owner (crispy, OT.R112), 2026-11-24: "quick hide/isolate objects ... editor only(temp)"; a browser adaptation, the game
   * has no editor): the objects hidden in this editor for now, by id, on either layer -- undrawn, unpicked, their edges
   * gone. Never written into the geometry (`GeoObject.hidden`), its file, its Build or a match; a new base clears it.
   */
  private readonly quickHidden = new Set<string>();
  /**
   * Whether an object is out of the editor's view: hidden in the geometry, or quick-hidden here -- on the Collision layer
   * a hull object with its drawn object's (its node's, `hullNode`; its solid's, `hullOf`), so switching layers keeps the
   * same objects out (the Forge's owner (crispy, OT.R112), 2026-11-24: "when we switch geometry layer, it should all work seamlessly").
   */
  private readonly isHidden = (o: GeoObject): boolean => {
    if (o.hidden || this.quickHidden.has(o.id)) return true;
    if (!this.collisionOn || !this.quickHidden.size) return false;
    const drawn = this.quickDrawnHidden();
    return (o.hullNode !== undefined && o.hullNode >= 0 && drawn.groups.has(o.hullNode)) || (o.hullOf !== undefined && drawn.ids.has(o.hullOf));
  };
  /** The drawn layer's quick-hidden objects, by node and by id (kept while neither the hide nor the layer changes). */
  private quickDrawnCache: { key: string; groups: Set<number>; ids: Set<string> } | null = null;
  private quickDrawnHidden(): { groups: Set<number>; ids: Set<string> } {
    const drawn = this.collisionOn ? this.drawGeo : this.geo;
    const key = `${[...this.quickHidden].join('|')}#${drawn?.objects.length ?? 0}`;
    if (this.quickDrawnCache?.key === key) return this.quickDrawnCache;
    const groups = new Set<number>(), ids = new Set<string>();
    for (const o of drawn?.objects ?? []) if (this.quickHidden.has(o.id)) { ids.add(o.id); if (o.group !== undefined) groups.add(o.group); }
    this.quickDrawnCache = { key, groups, ids };
    return this.quickDrawnCache;
  }
  /** The pick index over the objects shown (`quickHidden` left out with the hidden). */
  private buildIndex(g: WorldGeometry): PickIndex { return PickIndex.build(g, this.isHidden); }
  /** `g` as drawn: each quick-hidden object flagged hidden on a copy (its mesh shared), the geometry itself untouched. */
  private shownGeometry(g: WorldGeometry): WorldGeometry {
    if (!this.quickHidden.size) return g;
    return { ...g, objects: g.objects.map((o) => (this.quickHidden.has(o.id) && !o.hidden ? { ...o, hidden: true } : o)) };
  }
  private forMap: LoadedMap | null = null;
  private sel: Selection = emptySelection('object');
  /** The object the last pick landed on: its points and edges drawn in point and edge mode, to pick from. */
  private focus: string | null = null;
  private drawn: WorldView | null = null;
  /** The Display menu's Wireframe, as the page has it (`setWireframe`). */
  private wireOn = false;
  /** The polygon edges drawn for the Wireframe in Geometry mode (`drawEdges`). */
  private readonly edges = new Group();
  /** Each drawn edge end's point (and its mesh), for the live drag; -1 for a displacement grid's. */
  private edgeRefs: { meshes: EditMesh[]; meshOf: Int32Array; verts: Int32Array } | null = null;
  /** Each point's line ends in the Wireframe, by mesh, read once from `edgeRefs` for a sculpt stroke's live lines. */
  private edgeSlots: Map<EditMesh, Map<number, number[]>> | null = null;
  /** Each displaced face's grid lines in the Wireframe: (mesh, face) -> its first edge there (its grid's, in `drawEdges`' order), for a sculpt stroke's live lines. */
  private edgeGrids: Map<EditMesh, Map<number, number>> | null = null;
  private draws: LoadedMesh[] | null = null;
  private built: GroundData | null = null;
  private edited = false;
  /**
   * Bug 1 (saving): a person's edit made the geometry what it is -- an edit, an undo or a redo to one, or a saved one put
   * back (`restoreSaved`). Not set by a blank base's own floor (`edited` is: the floor is drawn from the start), so a
   * layout that never touched its geometry saves none (`savedGeometry`).
   */
  private authored = false;
  /**
   * The collision rebuilt by itself (the Forge's owner (crispy, OT.R112), 2026-11-15: no Build button, "update the collision mesh in real time";
   * measured 2026-11-15: a whole Build 3-18 ms on MP6, MP51 and MP72): after each edit, undo and redo, once a burst of
   * them settles (`BUILD_SETTLE_MS`), and at once when the walk or Play asks for the map (`editedMap`). A gizmo drag is
   * one edit, at its release. The AI grid is not rebuilt with it.
   */
  private stale = false;
  private buildTimer: ReturnType<typeof setTimeout> | null = null;
  private buildSoon(): void {
    this.stale = true;
    if (this.buildTimer) clearTimeout(this.buildTimer);
    this.buildTimer = setTimeout(() => { this.buildTimer = null; if (this.stale) this.build(); }, BUILD_SETTLE_MS);
  }
  /** A rebuild still waiting made now (the walk or Play reading the map in the settle's moment). */
  private buildNow(): void {
    if (this.buildTimer) { clearTimeout(this.buildTimer); this.buildTimer = null; }
    if (this.stale) this.build();
  }
  private cancelBuild(): void {
    if (this.buildTimer) { clearTimeout(this.buildTimer); this.buildTimer = null; }
    this.stale = false;
  }
  private active = false;
  private texelScale: number | null = null;
  private readonly overlay = new Group();
  /** What stays put while the gizmo drags: the selected objects' other handles, and the drag's live edges. */
  private readonly fixed = new Group();
  /** The drag's live preview: the edges at the moving points, their moving ends carried by the gizmo (`onDragMove`). */
  private preview: { lines: LineSegments; ends: { at: Vec3; moves: boolean }[] } | null = null;
  /** What the pointer is over, in the mode's terms (`drawHover`): drawn apart from the selection, rebuilt only when it changes. */
  private readonly hover = new Group();
  private hoverKey = '';
  private hoverAt: { x: number; y: number } | null = null;
  private hoverQueued = false;
  /** An object's triangles (world space), kept for its hover until the geometry changes. */
  private readonly trisCache = new Map<string, Float32Array>();
  private readonly pivot = new Object3D();
  private readonly gizmo: TransformControls;
  /** The gizmo's pointer entry points, which take the viewport pointer `{ x, y, button }` (NDC) the page also feeds it. */
  private get drive(): { pointerHover(p: GizmoPointer): void; pointerDown(p: GizmoPointer): void; pointerMove(p: GizmoPointer): void; pointerUp(p: GizmoPointer): void } {
    return this.gizmo as unknown as { pointerHover(p: GizmoPointer): void; pointerDown(p: GizmoPointer): void; pointerMove(p: GizmoPointer): void; pointerUp(p: GizmoPointer): void };
  }
  private dragStart: Matrix4 | null = null;
  /** The pick index (`./selection` `PickIndex`): every pick and visibility test, rebuilt when the geometry changes. */
  private index: PickIndex | null = null;
  /**
   * A left press not on the gizmo: a click at its release, or a drag select once it moves past `PAINT_DRAG_PX` -- a brush
   * over what it passes, or (`rect`, the Rectangle shape: `../selectShape`) a rectangle, what it encloses taken at the release.
   */
  private press: { x: number; y: number; ndc: Vector2; pointerId: number; shift: boolean; ctrl: boolean; painting: boolean; lastX: number; lastY: number; rect: boolean } | null = null;
  /** The Rectangle shape's box while it is dragged out. */
  private marqueeBox: SelectMarquee | null = null;
  /** The Select tool's Tool Properties (its Selection shape), shown while a press would select (`drawSelectPanel`). */
  private selectPanel: HTMLElement | null = null;
  /** The textures the editor's views share (`../../world` `TextureStore`), for the map they were made for. */
  private textureStore = new TextureStore();
  /** The world draws' geometry the editor's views share (`../../world` `GeometryStore`), for the same map. */
  private geometryStore = new GeometryStore();
  private textureStoreFor: LoadedMap | null = null;
  /** Stores of maps left, disposed once the view drawing from them is gone (`redrawWorld`). */
  private readonly retiredStores: { dispose(): void }[] = [];
  /** The last compile's draws, kept for the next (`./worldMesh` `DrawCache`): the full draws', and the quick hide's view's. */
  private readonly drawCache = new DrawCache();
  private readonly viewCache = new DrawCache(this.drawCache);
  /** Where each drawn vertex came from (`compileDraws`' sources), for the live drag. */
  private sources: DrawSources = new Map();
  /**
   * The live drag (a level editor's: the faces bend as the gizmo moves): the drawn vertices and edge ends on a moving point, each
   * with where it stood, written each move into the buffers the view already has. Nothing is rebuilt until the release.
   */
  private live: { attr: BufferAttribute | InterleavedBufferAttribute; mesh: Mesh; at: number[]; base: number[] }[] = [];
  /**
   * The live drag's texture (the Forge's owner (crispy, OT.R112), 2026-11-17: "the live preview should always show the correct texture"): each
   * drawn vertex of a face partly moved that carries a mapping -- its uv attribute and index, the mapping, its texture's
   * size, the point it stands on (as read) and whether that point moves, and its uv as drawn (put back on Escape). Each
   * drag step lays its uv from the mapping at where the point now is, as the release's `transformVerts` will (a face
   * moved whole keeps its uvs under texture lock, so it needs none).
   */
  private liveUv: { attr: BufferAttribute | InterleavedBufferAttribute; i: number; map: TextureMapping; size: readonly [number, number]; at: Vec3; moves: boolean; uv: [number, number] }[] = [];
  /**
   * A Shift-drag extrude's new faces during the drag (the Forge's owner (crispy, OT.R112), 2026-11-20: "when I am shift extruding, those looked
   * stretched until I release the mouse"): each face's corners where they start and whether they move, its texel scale
   * and texture size, and where its corners are drawn. Each drag step lays it as the release will: world-aligned by the
   * face's facing at that step (`moveLive`) -- the face has no facing of its own until it has depth.
   */
  private liveMade: LiveMadeFace[] = [];
  /** The viewport's World / Local (`syncGizmo`): Local turns the pivot onto the selection's own axes (`localFrame`). */
  private space: 'world' | 'local' = 'world';
  /** The handle clouds drawn, each resized every frame to a fixed size on screen (`frameHandles`). */
  private readonly clouds = new Set<InstancedMesh>();
  private dragCopy = false;
  /** A Shift-drag on the move gizmo: an extrude, made as the drag starts (`beginDragExtrude`). */
  private dragExtrude = false;
  /**
   * The extrude a Shift-drag made at its start: the geometry and selection as they were (put back when the drag ends
   * where it began), and per object the new faces with their source's texel scale (world-aligned at the release).
   */
  private extruding: { objects: GeoObject[]; sel: Selection; made: Map<string, { faces: number[]; texel: number; sides?: number[][]; pairs?: [number, number][] }> } | null = null;
  /**
   * The collision view following a drag (the Forge's owner (crispy, OT.R112), 2026-11-15: "the collision geometry preview update in realtime as I
   * edit the world geometry ... to see the colors move"): the drag applied for a moment, the collision built from it
   * and shown, every value it touched put back as it was (`previewCollision`); at most every `PREVIEW_MS`, the last
   * place always shown. A Ctrl-drag copy is not previewed (its copy is made at the release).
   */
  private previewAt = 0;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private previewShown = false;
  private previewSoon(delta: Matrix4): void {
    if (this.dragCopy) return;
    const wait = PREVIEW_MS - (performance.now() - this.previewAt);
    if (this.previewTimer) clearTimeout(this.previewTimer);
    const run = (): void => { this.previewTimer = null; if (this.dragStart) this.previewCollision(delta.clone()); };
    if (wait <= 0) run(); else this.previewTimer = setTimeout(run, wait);
  }
  private previewCollision(delta: Matrix4): void {
    const geo = this.geo;
    if (!geo) return;
    this.previewAt = performance.now();
    const mat = delta.elements;
    const object = this.sel.mode === 'object';
    const kept: { o: GeoObject; verts: Map<number, [number, number, number]>; moved: GeoObject['moved']; reshaped: GeoObject['reshaped'] }[] = [];
    // C1: an object moved whole takes its hand-edited collision along, for the moment as at the release.
    const followers: { h: GeoObject; verts: Float64Array }[] = [];
    const done = new Map<EditMesh, Set<number>>();
    try {
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        if (!o) continue;
        const m = o.mesh;
        const seen = done.get(m) ?? new Set<number>();
        done.set(m, seen);
        const verts = new Map<number, [number, number, number]>();
        for (const v of selectionVerts(this.sel, o)) {
          if (seen.has(v)) continue;                           // a point two selected nodes share: moved once
          seen.add(v);
          const p = vertPos(m, v);
          verts.set(v, [p[0]!, p[1]!, p[2]!]);
          const q = new Vector3(p[0], p[1], p[2]).applyMatrix4(delta);
          m.verts[v * 3] = q.x; m.verts[v * 3 + 1] = q.y; m.verts[v * 3 + 2] = q.z;
        }
        kept.push({ o, verts, moved: o.moved, reshaped: o.reshaped });
        // As the release's edit leaves it: a node moved whole carries its read hull (`moved`), one reshaped its faces'.
        if (object) {
          if (o.group !== undefined) o.moved = mul4(Array.from(mat), o.moved ?? IDENTITY4);
          if (!this.collisionOn) for (const h of followersOf(this.hullGeo, o)) { followers.push({ h, verts: Float64Array.from(h.mesh.verts) }); moveFollower(h, mat); }
        } else markReshaped(o);
      }
      if (!kept.length) return;
      this.previewShown = true;
      if (this.collisionOn) this.deps.onCollisionView?.(true);    // the hull objects drawn as they stand this moment
      else this.deps.onCollisionPreview?.(buildHullWith(geo, this.hullGeo));
    } finally {
      for (const { h, verts } of followers) for (let i = 0; i < verts.length; i++) h.mesh.verts[i] = verts[i]!;
      for (const k of kept) {
        for (const [v, p] of k.verts) { k.o.mesh.verts[v * 3] = p[0]; k.o.mesh.verts[v * 3 + 1] = p[1]; k.o.mesh.verts[v * 3 + 2] = p[2]; }
        if (k.moved) k.o.moved = k.moved; else delete k.o.moved;
        if (k.reshaped) k.o.reshaped = k.reshaped; else delete k.o.reshaped;
      }
    }
  }
  /** The drag over: the preview's timer stopped, the view handed back to the collision as it stands. */
  private endPreview(): void {
    if (this.previewTimer) { clearTimeout(this.previewTimer); this.previewTimer = null; }
    if (!this.previewShown) return;
    this.previewShown = false;
    if (this.collisionOn) this.deps.onCollisionView?.(true);
    else this.deps.onCollisionPreview?.(null);
  }
  private readonly status: HTMLSpanElement;
  /** The texture Apply and a new shape lay (a key of the map's `textures`), or null for none. */
  private textureName: string | null = null;
  /** The active texture's picture in the toolbar's Texture tab (`drawTextureButton`). */
  private textureTabPic: HTMLCanvasElement | null = null;
  /** The Texture button: the texture's swatch and name, a press the asset browser's Textures (`browseTextures`). */
  private readonly textureBtn: HTMLButtonElement;
  private readonly textureSwatch: HTMLCanvasElement;
  private readonly textureLabel: HTMLSpanElement;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  /** The tool buttons that open a list of tools (`menuTool`): each its button and its tools, drawn with them (`drawBar`). */
  private readonly menuTools: ToolMenu[] = [];

  constructor(private readonly deps: GeometryEditorDeps) {
    const { doc } = deps;
    this.paintTip = new PaintTip(doc);
    this.overlay.name = 'forge-geometry-overlay';
    this.overlay.matrixAutoUpdate = false;
    this.hover.name = 'forge-geometry-hover';
    this.fixed.name = 'forge-geometry-fixed';
    this.edges.name = 'forge-geometry-edges';
    this.edges.visible = this.wireOn;
    deps.scene.add(this.edges, this.overlay, this.fixed, this.hover, this.pivot, this.strokeLayer, this.knifeLayer, this.lineLayer, this.vertexViewLayer);
    this.gizmo = new TransformControls(deps.camera(), deps.input);
    this.gizmo.disconnect();                                   // driven by the editor's own pointer handlers below
    tightenGizmo(this.gizmo);                                  // hit only near its handles, no negative-side handles (`../gizmoPick`)
    this.gizmo.addEventListener('dragging-changed', (e) => this.onDragging((e as unknown as { value: boolean }).value));
    this.gizmo.addEventListener('objectChange', () => this.onDragMove());
    deps.scene.add(this.gizmo.getHelper());
    deps.scene.add(this.blockPreview, this.blockHandles, this.blockSolid, this.blockStartDot, this.blockStartCross);
    this.gizmo.getHelper().visible = false;

    deps.tools.hidden = true;
    deps.modeTools.hidden = true;
    // A labelled section of the object bar, as its placing sections are (`.fx-mode-section`).
    const group = (label: string, ...kids: HTMLElement[]): HTMLDivElement => {
      const sec = doc.createElement('div'); sec.className = 'fx-mode-section fx-geo-section'; sec.setAttribute('role', 'group'); sec.setAttribute('aria-label', label);
      const name = doc.createElement('span'); name.className = 'fx-mode-section__label'; name.textContent = label;
      const g = doc.createElement('div'); g.className = 'fx-group'; g.append(...kids);
      sec.append(name, g); return sec;
    };
    // The selection modes on the top toolbar, beside the mode picker (the Forge's owner (crispy, OT.R112), 2026-11-15).
    deps.modeTools.classList.add('fx-group');
    deps.modeTools.setAttribute('role', 'group');
    deps.modeTools.setAttribute('aria-label', 'Select');
    // "Select" before the modes, "Layer" before the layers (the Forge's owner (crispy, OT.R112), 2026-11-16), as the second toolbar labels its sections.
    const label = (text: string, extra = ''): HTMLSpanElement => {
      const l = doc.createElement('span'); l.className = `fx-mode-section__label fx-bar-label${extra}`; l.textContent = text; return l;
    };
    deps.modeTools.append(label('Select'), ...MODES.map((m) => {
      const b = this.button(`mode-${m.mode}`, m.label, `Select ${m.plural} (${m.key})`, () => this.setMode(m.mode));
      // Its picture before its name, the floating panel's own (the Forge's owner (OT.R112), 2026-12-04: "add these icons to the top
      // buttons as well").
      const name = doc.createElement('span');
      name.textContent = m.label;
      b.innerHTML = toolIconSvg(`select-${m.mode}`);
      b.append(name);
      b.classList.add('fx-geo-mode-btn');
      return b;
    }));
    // A dropdown, as the Mode's (the Forge's owner (OT.R112), 2026-12-03: "Make the layer buttons a dropdown instead").
    const layerRow = doc.createElement('select');
    layerRow.className = 'fx-select fx-edit-mode fx-geo-layer-select';
    layerRow.id = 'fx-geo-layer';
    layerRow.setAttribute('aria-label', 'Layer');
    layerRow.title = 'Layer: Geometry, or Surface/Collision';
    layerRow.addEventListener('change', () => {
      const v = layerRow.value as GeoLayer;
      this.setLayer(v);
      this.collisionUi();                                      // the list as it stands (a refused turn left as it was)
      layerRow.blur();                                         // the keys go back to the viewport
    });
    for (const [v, label, title] of [
      ['geometry', 'Geometry', 'Edit the drawn geometry'],
      // Surface/Collision (the Forge's owner (crispy, OT.R112), 2026-11-20): the layer holds the faces' surface properties as well as the hull.
      ['collision', 'Surface/Collision', 'Edit the collision with the same tools, and its surfaces: the Property in the Surface section sets what Paint, Sample and Apply change'],
    ] as const) {
      const o = doc.createElement('option');
      o.value = v;
      o.textContent = label;
      o.title = title;
      layerRow.append(o);
    }
    this.layerSel = layerRow;
    // On the top toolbar beside the selection modes (the Forge's owner (crispy, OT.R112), 2026-11-16: "move the layer switch from the second
    // toolbar to the top most toolbar next to the object/point/edge/face"), a gap between them.
    layerRow.classList.add('fx-geo-layer-top');
    const layerLabel = label('Layer', ' fx-geo-layer-label');
    deps.modeTools.append(layerLabel, layerRow);
    this.layerGroup = layerRow;
    // And in Mode Properties, its first row (2026-12-04: "I want the layer dropdown to be also in the toolbar like before. I want it in
    // both places for ease of use"): a twin of the toolbar's, the same layers, either one's change the other's (`collisionUi`).
    const layerTwin = layerRow.cloneNode(true) as HTMLSelectElement;
    layerTwin.id = 'fx-geo-layer-panel';
    layerTwin.classList.remove('fx-geo-layer-top');
    layerTwin.addEventListener('change', () => {
      this.setLayer(layerTwin.value as GeoLayer);
      this.collisionUi();
      layerTwin.blur();
    });
    this.layerTwin = layerTwin;
    const layerSec = group('Layer', layerTwin);
    layerSec.dataset['modeProperty'] = '';
    deps.tools.prepend(layerSec);
    // The selection modes again, first in the floating tools panel (the Forge's owner (OT.R112), 2026-12-04: "duplicate the select vertex/edge/face/object buttons in the floating panel in the viewport. add icons for them, they should be at the top of the list then some spacing then the rest of the tools"): each its picture and its name, a gap after them
    // (`.fx-geo-select-twins`); a command section, so the panel takes it (`placeTools`), and hidden on the row under the
    // toolbar when the panel is off -- the top toolbar has them there.
    const twins = group('Select', ...MODES.map((m) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-tool';
      b.innerHTML = toolIconSvg(`select-${m.mode}`);
      const name = doc.createElement('span');
      name.textContent = m.label;
      b.append(name);
      b.dataset['title'] = `Select ${m.plural}`;
      b.addEventListener('click', () => { this.setMode(m.mode); b.blur(); });
      this.modeTwins.set(m.mode, b);
      return b;
    }));
    twins.classList.add('fx-geo-select-twins');
    this.modeTwinsGroup = twins;
    deps.tools.prepend(twins);
    // The Sculpt tool's brushes in the palette too (the Forge's owner (crispy, OT.R112), 2026-12-07: "in sculpt mode, add these brushes to the
    // viewport pallete on the left"): each its picture and name, as the Sculpt Brush row's, a press the same pick
    // (`pickSculptMode`: chosen and sculpting; Esc back to Select). Shown while Sculpt is on (`collisionUi`).
    const brushes = group('Sculpt Brush', ...SCULPT_TABS.map((mode) => {
      const info = SCULPT_MODE_INFO[mode];
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-tool';
      b.innerHTML = toolIconSvg(`disp-${mode}`);
      const name = doc.createElement('span');
      name.textContent = info.label;
      b.append(name);
      b.title = info.title;
      b.addEventListener('click', () => { this.pickSculptMode(mode); b.blur(); });
      this.sculptPaletteBtns.set(mode, b);
      return b;
    }));
    brushes.hidden = true;
    this.sculptPaletteGroup = brushes;
    // Its Subdivision Actions there too, over the brushes as in its panel (the Forge's owner, 2026-12-08: "in sculpt mode, also add icons to the
    // action buttons and copy them in the viewport pallete for that mode"): the panel's own presses.
    const subButton = (id: string, word: string, title: string, run: () => void): HTMLButtonElement => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-tool';
      b.innerHTML = toolIconSvg(id);
      const name = doc.createElement('span');
      name.textContent = word;
      b.append(name);
      b.title = title;
      b.addEventListener('click', () => { run(); b.blur(); });
      return b;
    };
    const subdivisions = group('Subdivision Actions',
      subButton('displace', 'Create Subdivision', 'Create Subdivision: the selected four-sided faces made displacements at the Subdivision Level chosen -- or re-levelled to them, their shape kept', () => this.sculptApply()),
      subButton('bakedisplace', 'Bake Subdivision', 'Bake Subdivision: the selected displacements made plain geometry -- each grid cell a four-sided face where it stands now, its texture and colours kept', () => this.sculptBake()),
      subButton('undisplace', 'Remove Subdivision', 'Remove Subdivision: the selected faces’ displacements taken off -- the plain faces drawn again', () => this.sculptRemove()));
    subdivisions.hidden = true;
    this.sculptActionsPaletteGroup = subdivisions;
    deps.tools.append(subdivisions, brushes);
    // The Texture and Vertex Paint tools' Paint, Sample and Apply in the palette as well, each with its picture (the Forge's owner (crispy, OT.R112),
    // 2026-12-08: "in texture mode and vertex paint mode, add the paint/sample/apply buttons to the left floating pallete in the
    // viewport, also add icons"): the panel's own presses (Paint or Sample pressed again, back to Select; Apply on the selection).
    const paintButton = (key: 'paint' | 'sample' | 'apply', word: string, title: string, run: () => void): HTMLButtonElement => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-tool';
      b.innerHTML = toolIconSvg(`paint-${key}`);
      const name = doc.createElement('span');
      name.textContent = word;
      b.append(name);
      b.title = title;
      b.addEventListener('click', () => { run(); b.blur(); });
      this.paintPaletteBtns.set(key, b);
      return b;
    };
    const paints = group('Paint',
      paintButton('paint', 'Paint', 'Paint: click or drag to lay the active texture or vertex colour; pressed again (or Esc), back to Select; Shift+click samples', () => this.setTool(this.tool === 'paint' ? 'select' : 'paint')),
      paintButton('sample', 'Sample', 'Sample: click to take the texture or vertex colour under the pointer as the active one; pressed again (or Esc), back to Select', () => this.setTool(this.tool === 'sample' ? 'select' : 'sample')),
      paintButton('apply', 'Apply', 'Apply the active texture or vertex colour to the selection', () => (this.vertexOn ? this.vertexApply() : this.texturing('apply'))));
    paints.hidden = true;
    this.paintPaletteGroup = paints;
    deps.tools.append(paints);
    // Two sections (the Forge's owner (crispy, OT.R112), 2026-11-20: "lets just go with a Edit and Select section"): the tools that change the
    // geometry, then those that change the selection. A section with no tool for the mode is hidden (`drawBar`).
    deps.tools.append(
      (this.editGroup = group('Edit',
        this.button('extrude', 'Extrude', 'Extrude the selected faces (then move them with the gizmo)', () => this.extrude()),
        this.button('inset', 'Inset', 'Inset (Shift+I) the selected faces: shrunk in by a grid step, a ring of new faces round them (then scale them with the gizmo for more or less)', () => this.inset()),
        this.button('bevel', 'Bevel', 'Bevel (Alt+F): each selected edge (between two faces) replaced by a face a grid step across; on faces, their outline bevelled', () => this.bevel()),
        this.button('extend', 'Extend', 'Extend (N): each selected open edge given a new face, a grid step out in the plane of its face (the Amount in the settings)', () => this.extendSelection()),
        this.button('thicken', 'Thicken', 'Thicken Faces (G): the selected faces given a back a grid step behind them and walls round their border -- a sheet, such as a plane, whose border is all open', () => this.thicken()),
        this.button('bridge', 'Bridge', 'Bridge (B): join two selected faces with new faces between them (the two removed), or two open edges (or two runs of open edges, as many in each) with faces', () => this.bridge()),
        this.button('fill', 'Fill Hole', 'Fill Hole: each hole a selected open edge lies on (a loop of edges with a face on one side only) capped with one face', () => this.fillSelection()),
        this.button('clip', 'Clip', 'Clipping tool: drag a line on a surface (on the grid while snapping; Ctrl flips it) -- the selected objects or faces cut by the plane through it, square to the surface. Keep Front, Back or Both; Cap fills the cut', () => this.setLineTool(this.lineTool === 'clip' ? null : 'clip')),
        this.button('mirror', 'Mirror', 'Mirror tool: drag a line on a surface -- a mirrored copy of the selected objects made across the plane through it, square to the surface', () => this.setLineTool(this.lineTool === 'mirror' ? null : 'mirror')),
        this.button('knife', 'Knife', 'Knife: click points on vertices, edges or across faces -- on the grid while snapping (Ctrl flips it; Shift: only in line with the last point); its loop mode cuts the loop through an edge with one click. Its keys (cut, take a point back, loop mode, leave): Edit > Preferences, Running tools', () => this.setKnife(!this.knifeOn)),
        this.button('loopcut', 'Loop Cut', 'Loop Cut: a new edge loop through the middle of the selected edges\u2019 rings (across the four-sided faces beside them)', () => this.loopCutSelection()),
        this.button('connect', 'Connect', 'Connect: the selected edges split at their middles and joined across the faces they share (select a ring, then Connect: a loop cut); in Point mode, the selected points joined in the order picked, straight across the faces between', () => this.connectSelection()),
        this.button('subdivide', 'Subdivide', 'Subdivide (Quad Slice): each selected four-cornered face cut in four through its sides\' middles (a face without four corners is left whole); each selected edge split at its middle', () => this.subdivide()),
        this.button('merge', 'Merge', 'Merge: the selected points made one where the last picked one is, or those within a range (the settings); in Edge mode, open edges welded together', () => this.mergeSelection()),
        this.button('collapse', 'Collapse', 'Collapse (Shift+O): each run of selected edges, or each selected face, made one point at its middle', () => this.collapseSelection()),
        this.button('mergemeshes', 'Merge Meshes', 'Merge Meshes: the selected objects made one object, the first picked (nothing welded: their shapes stay as they are, in one mesh)', () => this.mergeMeshes()),
        this.button('separate', 'Separate', 'Separate (Alt+N): make the selected faces an object of their own', () => this.separate()),
        this.button('flip', 'Flip', 'Flip all faces of the selected objects (in Face mode: of the objects the selected faces are in)', () => this.edit('Flip faces', () => this.forFaces((m, fs, o) => flipFaces(m, this.sel.mode === 'face' ? objectFaces(o) : fs)))),
        // The snaps in one list (the Forge's owner (OT.R112), 2026-12-03: "compact all these tools"; Snap to Grid, Vertex, Edges).
        this.menuTool('snap', 'snapgrid', 'Snap', 'Snap: put the selection on the grid, onto a vertex or onto an edge', [
          this.button('snapgrid', 'Snap to Grid', 'Snap to Grid (Ctrl+B): every selected point (or the points of the selected edges or faces) put on the grid of the snap step, on the workplane', () => this.snapToGrid()),
          this.button('snapvert', 'Snap to Vertex', 'Snap to Vertex (B): the selected points all moved onto the last one picked (they stay separate points; Merge joins them)', () => this.snapToVertex()),
          this.button('snapedge', 'Snap Edges', 'Snap Edges (I): the first selected edge moved onto the second, end to end the way they run', () => this.snapEdgeToEdge()),
        ]),
        this.button('dissolve', 'Dissolve', DISSOLVE_TITLE, () => this.dissolveSelection()),
        this.button('delete', 'Delete', 'Delete the selection and the faces it is part of, leaving a hole (Delete)', () => this.deleteSelection()),
      )),
      (this.selectGroup = group('Select',
        // The selection's tools in one list (the Forge's owner (OT.R112), 2026-12-03: "compact all these tools"); their keys as before.
        this.menuTool('selection', 'selectall', 'Selection', 'Selection: select all, invert, grow, shrink, edge loops, rings and ribs', [
        this.button('selectall', 'Select All', 'Select All: every object (Object mode), or every point, edge or face of the objects you have something selected in', () => this.selectAll(false)),
        this.button('invert', 'Invert Selection', 'Invert Selection: what is selected let go, and everything else (in the same objects) selected', () => this.selectAll(true)),
        this.button('grow', 'Grow Selection', 'Grow Selection (Numpad +): the points, edges or faces touching the selection added', () => this.growSelection('grow')),
        this.button('shrink', 'Shrink Selection', 'Shrink Selection (Numpad −): the selection’s border taken off', () => this.growSelection('shrink')),
        this.button('loop', 'Select Edge Loop', 'Select Edge Loop (L): the selected edges’ loops added (a double-click on an edge selects its loop)', () => this.selectEdges('loop')),
        this.button('ring', 'Select Edge Ring', 'Select Edge Ring (G): the selected edges’ rings added (across the even-sided faces beside them)', () => this.selectEdges('ring')),
        this.button('ribs', 'Select Ribs', 'Select Ribs (Ctrl+G): from a selected run or loop of edges, the edges across it on both sides, out through the four-sided faces', () => this.selectRibs()),
        ]),
      )),
    );
    // The texture a button, not a list (the Forge's owner (crispy, OT.R112), 2026-11-16): the asset browser's Textures tab chooses it.
    this.textureBtn = doc.createElement('button');
    this.textureBtn.type = 'button';
    this.textureBtn.className = 'fx-tool fx-geo-texture';
    this.textureBtn.setAttribute('aria-haspopup', 'dialog');
    this.textureSwatch = doc.createElement('canvas');
    this.textureSwatch.className = 'fx-geo-texture-swatch';
    this.textureSwatch.width = this.textureSwatch.height = 32;
    this.textureLabel = doc.createElement('span');
    this.textureLabel.className = 'fx-geo-texture-name';
    const caret = doc.createElement('span');
    caret.className = 'fx-climb-caret';
    caret.textContent = '▾';
    this.textureBtn.append(this.textureSwatch, this.textureLabel, caret);
    this.textureBtn.addEventListener('click', () => { this.deps.browseTextures?.(this.textureBtn); this.textureBtn.blur(); });
    this.drawTextureButton();
    // The collision types as quick tabs, each with its colour in the collision view (`../hull` `HULL_COLOURS`).
    const typeRow = doc.createElement('div');
    typeRow.className = 'fx-asset-tabs fx-geo-layer-tabs';
    typeRow.setAttribute('role', 'tablist');
    typeRow.setAttribute('aria-label', 'Collision type');
    for (const t of COLLISION_TYPES) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-asset-tab';
      b.setAttribute('role', 'tab');
      b.title = `${t.label}: ${t.note}`;
      const sw = doc.createElement('span');
      sw.className = 'fx-type-swatch';
      sw.style.background = hexOf(TYPE_COLOURS[t.type]);
      const word = doc.createElement('span');
      word.textContent = t.label;
      b.append(sw, word);
      if (t.type === 'climbable') {
        // One button for Climbable and its climb flag (the Forge's owner (crispy, OT.R112), 2026-11-15: "merge this into a single button"): its
        // flag on it, a click opening the flags; choosing one paints Climbable with it.
        const flag = doc.createElement('span');
        flag.className = 'fx-climb-flag';
        const caret = doc.createElement('span');
        caret.className = 'fx-climb-caret';
        caret.textContent = '\u25be';
        b.append(flag, caret);
        b.title = 'Climbable: click to choose the climb flag (1 and 3 by height, 2 a ladder, 4 the crate climb, 5 always climb over); Paint or Apply lays it';
        b.setAttribute('aria-haspopup', 'menu');
        this.climbFlagLabel = flag;
        b.addEventListener('click', () => { this.toggleClimbMenu(b); b.blur(); });
      } else {
        // A type's tab is the active type (the Forge's owner (crispy, OT.R112), 2026-11-16: Select, Paint, Sample): Paint or Apply lays it.
        b.addEventListener('click', () => { this.pickType(t.type); b.blur(); });
      }
      this.typeTabs.set(t.type, b);
      typeRow.append(b);
    }
    this.propRows.set('type', typeRow);
    this.toolBar = new PaintToolBar(doc, {
      // Select leaves the Texture or Vertex Paint tool (their own Select is in their panel); Paint, Sample and Apply are the Collision layer's.
      onTool: (t) => (t === 'select' && this.sculptOn ? this.setDisplacementTool(false)
        // The Collision layer's Paint and Sample (its surface words) chosen while sculpting: the Sculpt tool left for them.
        : t !== 'select' && this.sculptOn ? (this.setDisplacementTool(false), this.setTool(t))
        : t === 'select' && (this.textureOn || this.vertexOn) ? this.setPaintLayerTool(null) : this.setTool(t)),
      onApply: () => this.applyCollisionType(),
      titles: {
        select: 'Select: pick faces (or objects, edges, vertices) to Apply to; drag to select many (Esc)',
        paint: 'Paint: click or drag over faces to lay the active collision type; Shift+click samples',
        sample: 'Sample: click a face to take its collision type as the active one',
        apply: 'Apply the active collision type to the selection',
      },
    });
    // Create last of the tools, its shape right beside it (the Forge's owner (crispy, OT.R112), 2026-11-17: "in collision mode, create button should
    // be next to the dropdown"): Select | Create on the Geometry layer; Select | Paint | Sample | Create on Collision.
    // Block beside Select (the Forge's owner (crispy, OT.R112), 2026-11-17: "bring back the select workflow to the geometry mode, it should be a tool
    // and turned on by default ... Tool Select | Block"), its shape beside the section while it is on.
    this.toolBar.addTab('block', 'Create', 'Create: drag a shape out -- press and drag a rectangle on the workplane (shown; on its grid while snapping) or on the surface pressed (by its normal, unsnapped), let go, move to set its height, click or Enter to make it. Esc cancels, then back to Select', 'apply', () => this.setBlockOn(true));
    // The shape inside Create's own button (the Forge's owner (OT.R112), 2026-12-03: "move the cube/shape button into the create button").
    const createTab = this.toolBar.tabOf('block');
    // On its left (the Forge's owner (crispy, OT.R112), 2026-12-06: "move the shape icon/popup window on the left of the create button").
    if (createTab) { createTab.classList.add('has-shape'); createTab.prepend(this.blockToolUi(createTab)); }
    // The order Select, Create, Texture, Vertex Paint, Displacement (the Forge's owner (crispy, OT.R112), 2026-12-06).
    // Texture and Vertex Paint tools of the Geometry layer beside Create, no longer layers of their own (the Forge's owner (crispy, OT.R112), 2026-12-06:
    // "move the texture and vertex paint as tools in the geometry layer"): on, their rows and their own Select / Paint /
    // Sample / Apply in their Tool Properties panel; the toolbar's Select leaves them.
    this.toolBar.addTab('texture', 'Texture', 'Texture: lay textures on the faces -- choose a texture, then select faces and Apply, or Paint them (Paint, Sample and Apply in its Tool Properties); Shift+T lays the active texture on the selection in any tool; the geometry is not edited here', 'block', () => this.setPaintLayerTool('texture'));
    this.toolBar.addTab('vertexpaint', 'Vertex Paint', 'Vertex Paint: paint the vertices -- their baked colour (the Colour view), or the alpha a texture layer blends over the one under it by (the Alpha view), the disc\u2019s own per-vertex RGBA (Select, Paint, Sample and Apply in its Tool Properties); the geometry is not edited here', 'texture', () => this.setPaintLayerTool('vertex'));
    // The active texture's picture always in the Texture tab (the Forge's owner (crispy, OT.R112), 2026-12-06: "always have the active texture as a
    // image in the button"): drawn with the Texture button's (`drawTextureButton`), an empty square with none.
    const textureTab = this.toolBar.tabOf('texture');
    if (textureTab) {
      textureTab.classList.add('fx-texture-tab');
      this.textureTabPic = doc.createElement('canvas');
      this.textureTabPic.className = 'fx-texture-tab-pic';
      this.textureTabPic.width = 32; this.textureTabPic.height = 32;
      // A press of its own (a button in a button is not allowed: a span as one), as Create's shape (the Forge's owner (crispy, OT.R112), 2026-12-06:
      // "make the texture icon a button that opens the mini texture browser so that we can select the active texture").
      const pick = doc.createElement('span');
      pick.className = 'fx-texture-tab-pick';
      pick.setAttribute('role', 'button');
      pick.tabIndex = 0;
      pick.setAttribute('aria-label', 'Choose the active texture');
      pick.title = 'The active texture: click to choose one from the mini texture browser';
      const caret = doc.createElement('span');
      caret.className = 'fx-climb-caret';
      caret.textContent = '▾';
      pick.append(this.textureTabPic, caret);
      const browse = (e: Event): void => { e.stopPropagation(); e.preventDefault(); this.deps.browseTextures?.(textureTab); pick.blur(); };
      pick.addEventListener('click', browse);
      pick.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') browse(e); });
      textureTab.prepend(pick);
      this.drawTextureButton();
    }
    // Displacement a tool of the Geometry layer, after Vertex Paint (the Forge's owner (crispy, OT.R112), 2026-12-05: "have displacement be a tool in
    // the geometry layer instead of having it's own layer. it would be a new button next to the create button"): on, its rows and brush;
    // a press or drag shapes the displacements under it, Select (or Esc) leaves it. No Apply: its Displace button makes them.
    this.toolBar.addTab('displacement', 'Sculpt', 'Sculpt: shape any mesh with a brush -- raise, lower, move, smooth, flatten -- its own points where a face has no displacement; for finer detail, Create Subdivision makes four-sided faces grids of 2 to 32 cells a side (at the Subdivision Level chosen), shaped at any level and also set and erased; drawn, saved and baked as plain triangles. Esc leaves it', 'vertexpaint', () => this.setDisplacementTool(true));
    this.paintBar = new PaintToolBar(doc, {
      // No Select tab: Paint or Sample pressed again goes back to Select.
      onTool: (t) => this.setTool(t === this.tool ? 'select' : t),
      onApply: () => (this.vertexOn ? this.vertexApply() : this.texturing('apply')),
      titles: {
        select: 'Select: pick faces (or objects, edges, vertices) to Apply to; drag to select many (Esc)',
        paint: this.paintTitle,
        sample: 'Sample: click to take the texture or vertex colour under the pointer as the active one',
        apply: 'Apply the active texture or vertex colour to the selection',
      },
      icons: true,                                             // the palette's pictures in the tool panel too (2026-12-08)
    });
    this.paintBar.setShown('select', false);                  // Select the default, unshown: Esc or Paint pressed again goes back (2026-12-06)
    // The tools on the top toolbar, first, as Object mode's (the Forge's owner (crispy, OT.R112), 2026-11-17: "for all the tools section in geometry
    // and ai nav mode, move it to the top toolbar like the object mode, and call it Tools ... make sure the tools are the
    // first in the list(left)"): before the selection modes and the layers.
    this.toolGroup = this.toolBar.row;
    deps.modeTools.prepend(label('Tools'), this.toolBar.row);
    // The Geometry layer's from the start (the Forge's owner (crispy, OT.R112), 2026-11-17: "the paint/sample buttons shouldn't even be there in geo
    // layer"): Select and Create alone; the Collision and Texture layers show the rest (`collisionUi`).
    for (const k of ['paint', 'sample', 'apply']) this.toolBar.setShown(k, false);
    deps.tools.append(
      // Two rows (the Forge's owner (OT.R112), 2026-12-04: "Move this into two rows: Surface Type: dropdown, Active Surface: floor,... Do
      // that for each surface type"): which property paints (Collision, Material ...), then that property's values --
      // the Collision types, or the chosen property's own row (`propertyRows`, each shown with its property).
      (this.surfaceGroup = group('Surface Type', this.propertyUi())),
      (this.surfaceValueGroup = group('Active Surface',
        typeRow,
        ...this.propertyRows(),
      )),
      // Three rows (the Forge's owner (OT.R112), 2026-12-04: "Split texture into three rows: Active Texture: texture picture, Show UV
      // Checkerboard: Toggle, Open UV Editor"), each its name in the first column. Select, Paint, Sample and Apply are the
      // Tool section's (`toolBar`); aligning, scaling, shifting ... Modify Texture's (`modifyTexture`).
      (this.viewGroup = group('Show Props', this.propsToggle())),   // its name the row's, the switch alone after it (2026-12-04)
    );
    this.sculptToolUi();                                       // the Displacement tool's rows, in its Tool Properties panel
    // The Texture tool's rows in its Tool Properties panel (Active Texture, Show UV Checkerboard, UV Editor; 2026-12-04's rows).
    this.texturePanelUi([
      ['Active Texture', 'What Paint and Apply lay: press for the textures', this.textureBtn],
      ...this.textureViewToggles().map(([name, box]): [string, string, HTMLElement] => [name, '', box]),
      ...(deps.openUvEditor ? [['UV Editor', 'The selected faces\u2019 texture coordinates over the texture, in a window of its own', this.button('uv-editor', 'Open UV Editor', 'UV Editor: the texture flat in a window of its own, the selected faces\' texture coordinates over it -- drag a rectangle to fit them into it, drag them to move them', () => deps.openUvEditor!())] as [string, string, HTMLElement]] : []),
    ]);
    // The Vertex Paint tool's rows (Paint Channel, View, Lit; New Blend Mesh -- a mesh of the selected faces, in their place,
    // wearing a texture of its own, 2026-12-04) in its brush's panel, over the brush.
    this.vertexPanelRows([
      ...this.vertexToolUi().map(([name, kid]): [string, string, HTMLElement] => [name, '', kid]),
      ['Blend Mesh', 'A new mesh of the selected faces, in their place, wearing the texture chosen', this.blendMeshUi()],
    ]);
    this.status = doc.createElement('span');
    this.status.className = 'fx-geo-status';
    this.status.hidden = true;
    deps.statusHost.append(this.status);

    deps.input.addEventListener('pointerdown', (e) => this.onPointerDown(e), true);
    deps.input.addEventListener('pointermove', (e) => this.onPointerMove(e), true);
    deps.input.addEventListener('pointerup', (e) => this.onPointerUp(e), true);
    deps.input.addEventListener('pointerleave', () => { this.hoverAt = null; this.drawHover(); this.drawBlockStart(null); });
    deps.input.addEventListener('pointercancel', () => { this.press = null; this.marqueeBox?.hide(); this.brushAdjust = null; this.endVertexStroke(); this.endSculptStroke(); });
    // The shape changed under a rectangle being dragged: it is let go.
    onSelectShape(() => { if (this.press?.rect) { this.press = null; this.marqueeBox?.hide(); } }, 'geometry');
    // The middle button's autoscroll left out while it sizes the brush.
    deps.input.addEventListener('mousedown', (e) => { if (e.button === 1 && e.shiftKey && this.brushSizing()) e.preventDefault(); }, true);
    // A double-click on an edge selects its loop (Edge mode; every modeller's): the second click picked the
    // edge (alone, or added with Shift), and its loop joins it.
    deps.input.addEventListener('dblclick', (e) => {
      // A double-click on a face selects every face of its object (the Forge's owner (OT.R112), 2026-12-01: "double clicking a face in
      // geometry mode should select all the faces in that object"; Face mode, every layer; Shift adds them).
      // A double-click on a vertex, every vertex of its object (the Forge's owner (OT.R112), 2026-12-01: "do the same for vertices").
      if (this.active && (this.sel.mode === 'face' || this.sel.mode === 'point') && !this.blockOn && !this.polyOn && this.tool === 'select' && this.geo) {
        const hit = pickFace(this.geo, this.rayAt(this.ndc(e as PointerEvent), this.deps.camera()), this.index);
        // A vertex at an object's edge may be off its faces: the object of the vertex the click just picked, then.
        const o = hit?.object ?? (this.sel.mode === 'point' && this.sel.objects.size === 1 ? this.objectById([...this.sel.objects][0]!) : undefined);
        if (!o) return;
        this.selectWholeObject(o, (e as MouseEvent).shiftKey);
        return;
      }
      if (!this.active || this.sel.mode !== 'edge' || this.blockOn || this.polyOn || !this.lastEdgePick || !this.geo) return;
      // The face under the pointer: the side a loop that cannot go on runs round (`edgeLoop`'s `side`).
      const hit = pickFace(this.geo, this.rayAt(this.ndc(e as PointerEvent), this.deps.camera()), this.index);
      this.selectEdges('loop', [{ ...this.lastEdgePick, ...(hit && hit.object.id === this.lastEdgePick.id ? { side: hit.face } : {}) }]);
    });
    const tick = (): void => { if (this.clouds.size) this.frameHandles(); requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    doc.addEventListener('keydown', (e) => this.onKey(e), true);
    onShortcutsChange(() => this.drawBar());                  // the tooltips' keys as set in Edit > Preferences
    // Shift held while painting: the sampler's cursor (a Shift+click samples); let go, or the window left, the brush's.
    doc.addEventListener('keydown', (e) => { if (e.key === 'Shift') this.setShiftHeld(true); if (e.key === 'Control' || e.key === 'Meta') this.setCtrlHeld(true); }, true);
    doc.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.setShiftHeld(false); if (e.key === 'Control' || e.key === 'Meta') this.setCtrlHeld(false); }, true);
    doc.defaultView?.addEventListener('blur', () => this.setShiftHeld(false));
  }

  /* ---------- the page's hooks ---------- */

  /**
   * A new base: the geometry of the old one goes from here -- kept, when a person edited it, in the layout's saves (bug 1:
   * `savedGeometry`, the page's autosave and its "Save first?"), and put back by the open of a layout naming it.
   */
  reset(): void {
    this.setActive(false);
    this.forgetVertexPaint();
    if (this.drawn) this.deps.onViewSwap(null);
    this.disposeView();
    this.releaseTextures();
    this.geo = null;
    this.quickHidden.clear();                                  // the quick hide is this base's view's
    this.forMap = null;
    this.draws = null;
    this.built = null;
    this.edited = false;
    this.authored = false;
    this.cancelBuild();
    this.texelScale = null;
    this.sel = emptySelection(this.sel.mode);
    this.leaveCollision();
    this.deps.baseWorldShown(true);
  }

  isActive(): boolean { return this.active; }
  /**
   * A test instrument's read (a development build's `__forgeCollision`, no game behaviour): the objects the tools work on
   * now, each with its collision words tallied by type, and the editor's state -- the layer, the brush, the last Build.
   */
  debugState(): {
    active: boolean; collision: boolean; painting: string | null; edited: boolean; stale: boolean; builtPolys: number | null;
    objects: { id: string; name: string; kind: string; hullNode?: number; hullOf?: string; manual: boolean; solid: boolean; faces: number; types: Record<string, number>; centre: number[] | null }[];
    pivot: number[] | null;
    live: { verts: number; overlay: number[] };
    selection: GeometrySelectionState | null;
    /** What the hover highlights under the pointer (its key; '' for nothing), and whether Create is on. */
    hover: string;
    creating: boolean;
    /** Create's previews shown: the shape's faces (with the texture they wear), its start marker, its resize handles. */
    createPreview: { solid: boolean; texture: string | null; start: boolean; handles: number };
    /** The Texture layer's selected faces' Texture State (`textureStateNow`), null off it. */
    texture: TextureState | null;
  } {
    return {
      selection: this.selectionState(),
      hover: this.hoverKey, creating: this.blockOn || this.polyOn, texture: this.textureStateNow(),
      createPreview: { solid: this.blockSolid.visible, texture: this.blockSolid.visible && (this.blockSolid.material as MeshBasicMaterial).map ? this.blockTex?.name ?? null : null, start: this.blockStartDot.visible, handles: this.blockHandles.visible ? this.blockHandleAt.length : 0 },
      active: this.active, collision: this.collisionOn, painting: this.paintOn ? (this.surfaceProp === 'type' ? this.collisionType : `${this.surfaceProp}:${this.brushLabel()}`) : null, edited: this.edited, stale: this.stale,
      builtPolys: this.built ? this.built.fields.length / 6 : null,
      objects: (this.geo?.objects ?? []).map((o) => {
        const types: Record<string, number> = {};
        const words = wordsOf(o, null);
        const faces = liveFaces(o.mesh).filter((f) => o.group === undefined || o.mesh.faces[f]!.group === o.group);
        if (this.collisionOn) for (const f of faces) { const t = this.typeWords(words(f)); types[t] = (types[t] ?? 0) + 1; }
        return {
          id: o.id, name: o.name, kind: o.kind, ...(o.hullNode !== undefined ? { hullNode: o.hullNode } : {}), ...(o.hullOf !== undefined ? { hullOf: o.hullOf } : {}),
          manual: !!o.manual, solid: !!o.solid, faces: faces.length, types,
          // An object of its own mesh: the mean of its points (a node shares the world's mesh: none).
          centre: o.group === undefined && o.mesh.verts.length ? [0, 1, 2].map((k) => { let t = 0, n = 0; for (let i = k; i < o.mesh.verts.length; i += 3) { t += o.mesh.verts[i]!; n++; } return t / n; }) : null,
        };
      }),
      pivot: this.gizmo.object && this.gizmo.getHelper().visible ? [this.pivot.position.x, this.pivot.position.y, this.pivot.position.z] : null,
      // A live drag's state (the gizmo's or a Transform field's): the vertices it carries and the highlight's move.
      live: { verts: this.live.reduce((n, l) => n + l.at.length, 0), overlay: [this.overlay.matrix.elements[12]!, this.overlay.matrix.elements[13]!, this.overlay.matrix.elements[14]!] },
    };
  }

  /** A test instrument's read: the object and face a click at viewport point `ndc` would take, and the face's normal. */
  debugPick(x: number, y: number): { id: string; face: number; up: number } | null {
    if (!this.geo) return null;
    const hit = pickFace(this.geo, this.rayAt(new Vector2(x, y), this.deps.camera()), this.index);
    return hit ? { id: hit.object.id, face: hit.face, up: polygonNormal(facePoints(hit.object.mesh, hit.face))[1] } : null;
  }

  /**
   * The whole face a ray through viewport point `ndc` meets (the Measure tool's snaps, `../measureTool`
   * `MeasureToolDeps.faceAt`): its corners in the world and the ray's distance to it, so a snap takes the face's own
   * edges, never the diagonal between the triangles it is drawn as. Null with no geometry read yet (a base not opened in
   * Geometry mode: its triangles off the disc are its faces), on nothing, or on a displaced face (its drawn surface is
   * its grid's, not its corners').
   */
  faceAt(ndc: Vector2): { corners: Vector3[]; distance: number } | null {
    if (!this.geo) return null;
    const hit = pickFace(this.geo, this.rayAt(ndc, this.deps.camera()), this.index);
    const face = hit ? hit.object.mesh.faces[hit.face] : null;
    if (!hit || !face || face.disp) return null;
    return { corners: facePoints(hit.object.mesh, hit.face).map(([x, y, z]) => new Vector3(x, y, z)), distance: hit.t };
  }

  /**
   * The box of every shape made in Geometry mode now drawn (a box, a plane, a mesh separated off ...), over its live
   * faces' points, as `objectBounds`: the Draw menu's Object bounds (`../boundsView`). The map's own world pieces give
   * none, and neither does the collision: on the Collision layer, the drawn geometry's shapes still.
   */
  shapeBounds(): Box3[] {
    const g = this.collisionOn ? this.drawGeo : this.geo;
    if (!g) return [];
    const out: Box3[] = [];
    for (const o of g.objects) {
      if (o.kind === 'world' || o.hidden || this.quickHidden.has(o.id)) continue;
      const box = new Box3();
      for (const f of liveFaces(o.mesh)) for (const p of facePoints(o.mesh, f)) box.expandByPoint(new Vector3(p[0], p[1], p[2]));
      if (!box.isEmpty()) out.push(box);
    }
    return out;
  }

  /** Collision mode (the mode picker's Collision mode): the tools on the collision, `setCollision`. */
  isCollision(): boolean { return this.active && this.collisionOn; }

  /**
   * The box F frames in Geometry mode (a level editor's frame selection): every point the selection moves -- an object's all, a
   * face's, an edge's two, a point -- with a metre of room round it, so one point frames close, not into it. Null with
   * nothing selected.
   */
  selectionBounds(): Box3 | null {
    if (!this.geo) return null;
    const box = new Box3();
    const p = new Vector3();
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      for (const v of selectionVerts(this.sel, o)) box.expandByPoint(p.set(...vertPos(o.mesh, v)));
    }
    if (box.isEmpty()) return null;
    return box.expandByScalar(1 / (this.forMap?.metersPerUnit || 1));
  }

  /**
   * View > Props (the Forge's owner (crispy, OT.R112), 2026-11-15): props cannot be edited in Geometry mode; the box hides them to see the geometry
   * alone. Shown by default (the Forge's owner (crispy, OT.R112), 2026-11-25: "when switching to geometry mode, don't default hide the props"). The
   * choice is kept while the page is open; out of the mode the props are always drawn.
   */
  private showProps = true;
  /** View > Props again over the page's own drawing (a Display switch redraws the props). */
  applyProps(): void { if (this.active && !this.showProps) this.deps.propsShown(false); }
  private propsBox: HTMLInputElement | null = null;
  /**
   * The View group (Props), Geometry mode's and Collision mode's alike (the Forge's owner (crispy, OT.R112), 2026-11-15: World taken out, then
   * "in the collision settings, similar to geometry, add the show props toggle"): one setting for both modes. The world
   * draws in Collision mode as the Display menu has it (hiding it with Display's Geometry on was "a weird bug"); only the
   * picks are the collision's.
   */
  private viewGroup: HTMLElement | null = null;
  /** What draws in Collision mode: left to the Display menu and View > Props, as in Geometry mode. */
  private applyWorldShown(): void {
    if (this.viewGroup) this.viewGroup.hidden = false;
  }
  private propsToggle(): HTMLLabelElement {
    const row = this.deps.doc.createElement('label');
    row.className = 'fx-toggle fx-geo-check';
    row.title = 'Show the props (the map’s and the ones placed) while editing geometry; they cannot be edited here';
    const box = this.deps.doc.createElement('input');
    box.type = 'checkbox';
    box.checked = this.showProps;
    box.addEventListener('change', () => { this.showProps = box.checked; if (this.active) this.deps.propsShown(this.showProps); });
    // The switch alone: its name is its row's, "Show Props" in the first column (the Forge's owner (OT.R112), 2026-12-04: "put the text
    // Show Props where it currently says View. I just want a single toggle in the 2nd column"), every layer alike.
    box.setAttribute('aria-label', 'Show Props');
    row.append(box);
    this.propsBox = box;
    return row;
  }

  /** The edited world's own view (null until an edit), for the page's view switches (`applyView`). */
  view(): WorldView | null { return this.drawn; }

  /**
   * The Display menu's Wireframe in Geometry mode (the Forge's owner (crispy, OT.R112), 2026-11-15: "draw the real polygon edges"): the edges of
   * the faces as edited -- a box's quad as four edges, a disc triangle as three -- in place of the triangles the GPU draws,
   * which the page turns off while the mode is on, as a level editor's tools show a mesh's edges and never its triangulation.
   */
  setWireframe(on: boolean): void {
    if (on === this.wireOn) return;
    this.wireOn = on;
    // Shown or hidden, not drawn again: a split view's own Wireframe turns it for each view's draw, every frame.
    this.edges.visible = on;
  }

  /** The polygon edges of every visible object (displacements as their grids), hidden behind the geometry. */
  private drawEdges(): void {
    clearGroup(this.edges);
    this.edgeRefs = null;
    this.edgeSlots = null;
    this.edgeGrids = null;
    if (!this.active || !this.geo) return;
    const edgeGrids = new Map<EditMesh, Map<number, number>>();
    const refMeshes: EditMesh[] = [];
    const meshes = new Map<EditMesh, Set<number | undefined> | null>();
    for (const o of this.geo.objects) {
      if (this.isHidden(o)) continue;
      const groups = meshes.get(o.mesh);
      if (o.group === undefined) meshes.set(o.mesh, null);
      else if (groups !== null) meshes.set(o.mesh, new Set([...(groups ?? []), o.group]));
    }
    // Each edge once (its two points' indices as one number, no text key: a disc map has tens of thousands; performance
    // step 1, 2026-12-05), written straight into the arrays the lines draw from.
    const pairs: number[] = [];                                  // per edge: mesh index, point a, point b (-1 points: a displacement's)
    const loose: number[] = [];                                  // a displacement edge's two ends, xyz xyz
    const inner: number[] = [];                                  // the edges (by pair) that are a grid's own lines inside it
    for (const [m, groups] of meshes) {
      const mi = refMeshes.push(m) - 1;
      const nv = m.verts.length / 3;
      const seen = new Set<number>();
      for (let f = 0; f < m.faces.length; f++) {
        const face = m.faces[f];
        if (!face || (groups && !groups.has(face.group))) continue;
        if (isDisplaced(face)) {
          const g = displacementGrid(m, f, this.ctxOf(m));
          const side = Math.round(Math.sqrt(g.points.length));
          let at = edgeGrids.get(m);
          if (!at) { at = new Map(); edgeGrids.set(m, at); }
          at.set(f, pairs.length / 3);
          for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
            const k = j * side + i;
            // The lines across the grid's inside violet; its border, the face's own edges, white.
            if (i + 1 < side) { if (j > 0 && j < side - 1) inner.push(pairs.length / 3); loose.push(...g.points[k]!, ...g.points[k + 1]!); pairs.push(mi, -1, -1); }
            if (j + 1 < side) { if (i > 0 && i < side - 1) inner.push(pairs.length / 3); loose.push(...g.points[k]!, ...g.points[k + side]!); pairs.push(mi, -1, -1); }
          }
          continue;
        }
        const cs = face.corners;
        for (let i = 0; i < cs.length; i++) {
          const a = m.cVert[cs[i]!]!, b = m.cVert[cs[(i + 1) % cs.length]!]!;
          if (a === b) continue;
          const lo = a < b ? a : b, hi = a < b ? b : a, key = lo * nv + hi;
          if (seen.has(key)) continue;
          seen.add(key);
          pairs.push(mi, lo, hi);
        }
      }
    }
    if (!pairs.length) return;
    // Drawn as the world's own Wireframe is (`../../world` `wireframeMaterial`): the same white, opacity and depth offset
    // through the same wireframe path, so the lines read the same in every mode (the Forge's owner (crispy, OT.R112), 2026-11-15). Each edge a-b is
    // a triangle a-b-a, whose wireframe is the edge itself.
    const count = pairs.length / 3;
    const tri = new Float32Array(count * 9), triMesh = new Int32Array(count * 3), triVert = new Int32Array(count * 3);
    let li = 0;
    for (let k = 0; k < count; k++) {
      const mi = pairs[k * 3]!, a = pairs[k * 3 + 1]!, b = pairs[k * 3 + 2]!;
      const o = k * 9;
      if (a < 0) {
        for (let q = 0; q < 3; q++) { tri[o + q] = loose[li + q]!; tri[o + 3 + q] = loose[li + 3 + q]!; tri[o + 6 + q] = loose[li + q]!; }
        li += 6;
      } else {
        const vs = refMeshes[mi]!.verts;
        for (let q = 0; q < 3; q++) { tri[o + q] = vs[a * 3 + q]!; tri[o + 3 + q] = vs[b * 3 + q]!; tri[o + 6 + q] = vs[a * 3 + q]!; }
      }
      triMesh[k * 3] = mi; triMesh[k * 3 + 1] = mi; triMesh[k * 3 + 2] = mi;
      triVert[k * 3] = a; triVert[k * 3 + 1] = b; triVert[k * 3 + 2] = a;
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(tri, 3));
    // Each point's colour: white, the grid lines inside a displacement violet (linear, as the attribute is read).
    if (inner.length) {
      const col = new Float32Array(count * 12).fill(1);
      for (let k = 0; k < count; k++) col[k * 12 + 3] = col[k * 12 + 7] = col[k * 12 + 11] = EDGE_ALPHA;
      const c = new Color(DISPLACEMENT_GRID_LINE_COLOUR_ADAPTATION);
      for (const k of inner) for (let q = 0; q < 3; q++) { const o = k * 12 + q * 4; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; }
      geo.setAttribute('color', new BufferAttribute(col, 4));
    }
    const lines = new Mesh(geo, edgeMaterial(inner.length > 0));
    lines.renderOrder = 10;                                    // over the Vertex Paint layer's Colour and Alpha views
    lines.frustumCulled = false;
    lines.renderOrder = 9;
    this.edges.add(lines);
    this.edgeRefs = { meshes: refMeshes, meshOf: triMesh, verts: triVert };
    this.edgeGrids = edgeGrids;
  }

  /**
   * Points `verts` of mesh `m` in the Wireframe written where they stand now (a sculpt stroke's frame): every line end on
   * them, found by `edgeRefs` -- so the lines keep up with the brush (the Forge's owner (crispy, OT.R112), 2026-12-07: "the wireframe should update
   * in real time as I am using the sculpting tool, it seems to lag behind").
   */
  private redrawPointEdges(m: EditMesh, verts: Iterable<number>): void {
    const refs = this.edgeRefs;
    const lines = this.edges.children[0] as Mesh | undefined;
    if (!refs || !lines) return;
    let slots = this.edgeSlots?.get(m);
    if (!slots) {
      const mi = refs.meshes.indexOf(m);
      if (mi < 0) return;
      slots = new Map();
      for (let k = 0; k < refs.verts.length; k++) {
        const v = refs.verts[k]!;
        if (refs.meshOf[k] !== mi || v < 0) continue;
        const l = slots.get(v);
        if (l) l.push(k); else slots.set(v, [k]);
      }
      (this.edgeSlots ??= new Map()).set(m, slots);
    }
    const attr = lines.geometry.getAttribute('position') as BufferAttribute;
    const arr = attr.array as Float32Array;
    let any = false;
    for (const v of verts) for (const k of slots.get(v) ?? []) {
      arr[k * 3] = m.verts[v * 3]!; arr[k * 3 + 1] = m.verts[v * 3 + 1]!; arr[k * 3 + 2] = m.verts[v * 3 + 2]!;
      any = true;
    }
    if (any) attr.needsUpdate = true;
  }

  /**
   * Displaced face `f`'s grid lines in the Wireframe written where `g` stands now (a sculpt stroke's frame), in
   * `drawEdges`' order: each point's edge across, then down. Whether it had lines there.
   */
  private redrawGridEdges(m: EditMesh, f: number, g: DisplacementGrid): boolean {
    const first = this.edgeGrids?.get(m)?.get(f);
    const lines = this.edges.children[0] as Mesh | undefined;
    if (first === undefined || !lines) return false;
    const attr = lines.geometry.getAttribute('position') as BufferAttribute;
    const tri = attr.array as Float32Array;
    const side = Math.round(Math.sqrt(g.points.length));
    let k = first;
    const put = (a: Vec3, b: Vec3): void => {
      const o = k++ * 9;
      if (o + 9 > tri.length) return;
      for (let q = 0; q < 3; q++) { tri[o + q] = a[q]!; tri[o + 3 + q] = b[q]!; tri[o + 6 + q] = a[q]!; }
    };
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
      const p = j * side + i;
      if (i + 1 < side) put(g.points[p]!, g.points[p + 1]!);
      if (j + 1 < side) put(g.points[p]!, g.points[p + side]!);
    }
    attr.needsUpdate = true;
    return true;
  }

  /**
   * The viewport's transform controls, the page's one set for both gizmos (the Forge's owner (crispy, OT.R112), 2026-11-14: "unify it"): its
   * Move / Rotate / Scale, World / Local and the grid and turn snaps, as the page sets its own gizmo.
   */
  syncGizmo(s: { mode: 'translate' | 'rotate' | 'scale'; space: 'world' | 'local'; translationSnap: number | null; rotationSnap: number | null; surface?: { on: boolean; offset: number }; snapStep?: number; turnStep?: number; snapBy?: 'pivot' | 'centre' | 'bounds' }): void {
    if (s.surface) this.surface = { ...s.surface };
    if (s.snapStep !== undefined) this.snapStep = s.snapStep;
    if (s.turnStep !== undefined) this.turnStep = s.turnStep;
    if (s.snapBy) this.snapBy = s.snapBy;
    this.rotSnap = s.rotationSnap;
    this.gizmo.setMode(s.mode);
    this.gizmo.setSpace(s.space);
    const turned = s.space !== this.space;
    this.space = s.space;
    if (turned && this.active) this.drawSelection();
    this.gridSnap = s.translationSnap;
    this.applyDragSnaps();
  }

  /**
   * Snap by (the Forge's owner (crispy, OT.R112), 2026-11-17: "in object mode it should snap to center/pivot, and in geometry to edges"; then "both
   * modes should have the same settings"): Pivot -- where the gizmo sits lands on the grid (its own snap); Centre -- the
   * middle of what is moved (its box's, `boxSnapDrag`); Bounds -- a whole object lands its nearest edge on a grid line on
   * each moved axis (`boxSnapDrag`), points, edges and faces each moved point on the grid (`snapVerts`). The steps kept
   * apart from the snaps' switches, so Ctrl can turn a snap on in a drag (`ctrlHeld`).
   */
  private snapBy: 'pivot' | 'centre' | 'bounds' = 'bounds';
  private snapStep = 0;
  private turnStep = 0;
  private rotSnap: number | null = null;
  /**
   * Ctrl held (the Forge's owner (crispy, OT.R112), 2026-11-17: "make ctrl drag the snap"): the snaps the other way for the drag -- off while they
   * are on, on while off -- the gizmo's moves and turns, and Create's drag, pull and handles.
   */
  private ctrlHeld = false;
  /** The move snap's step as it stands now (Ctrl's flip in), or null when off. */
  private moveSnap(): number | null { return (this.gridSnap !== null) !== this.ctrlHeld && this.snapStep > 0 ? this.snapStep : null; }
  /** The turn snap's as it stands now (Ctrl's flip in), radians, or null when off. */
  private turnSnap(): number | null { return (this.rotSnap !== null) !== this.ctrlHeld && this.turnStep > 0 ? this.turnStep : null; }
  /** Whether the move snaps by the box itself (`boxSnapDrag`): Centre, or Bounds of whole objects; the World gizmo's moves. */
  private boxSnaps(): boolean {
    return (this.snapBy === 'centre' || (this.snapBy === 'bounds' && this.sel.mode === 'object')) && this.space === 'world' && this.gizmo.mode === 'translate';
  }
  /** The gizmo's own snaps as they stand: its move snap off where the box snaps itself (`boxSnapDrag`). */
  private applyDragSnaps(): void {
    const own = this.boxSnaps();
    this.gizmo.setTranslationSnap(own ? null : this.moveSnap());
    this.gizmo.setRotationSnap(this.turnSnap());
  }
  private setCtrlHeld(on: boolean): void {
    if (on === this.ctrlHeld) return;
    this.ctrlHeld = on;
    this.applyDragSnaps();
    if (this.dragStart) { this.onDragMove(); }                // a drag under way takes the flip at once
    if (this.knifeOn) { this.knifeHover = this.knifeAt(this.pointer); this.drawKnife(); }   // the Knife's point snapped or let go at once
  }
  /** Bounds for a whole-object move: where it began and the moved objects' box, at the drag's start. */
  private dragBounds: { from: Vector3; min: Vec3; max: Vec3 } | null = null;
  /**
   * Snap by Centre or Bounds (`snapBy`): the pivot moved so that, on each axis the gizmo moves along, the moved box's
   * middle (Centre) or its nearer edge to a grid line (Bounds, a level editor's: what is moved lines up by its edges) lands on it.
   */
  private boxSnapDrag(): void {
    const b = this.dragBounds;
    const step = this.moveSnap();
    if (!b || !step || !this.boxSnaps()) return;
    const axis = this.gizmo.axis ?? '';
    const p = this.pivot.position;
    const off = [p.x - b.from.x, p.y - b.from.y, p.z - b.from.z];
    for (let k = 0; k < 3; k++) {
      if (!axis.includes('XYZ'[k]!)) continue;
      const lo = b.min[k]! + off[k]!, hi = b.max[k]! + off[k]!;
      if (this.snapBy === 'centre') { const c = (lo + hi) / 2; off[k] = off[k]! + Math.round(c / step) * step - c; continue; }
      const dLo = Math.round(lo / step) * step - lo, dHi = Math.round(hi / step) * step - hi;
      off[k] = off[k]! + (Math.abs(dLo) <= Math.abs(dHi) ? dLo : dHi);
    }
    p.set(b.from.x + off[0]!, b.from.y + off[1]!, b.from.z + off[2]!);
    this.pivot.updateMatrixWorld(true);
  }

  /** The grid snap's step while it is on (`syncGizmo`): a new primitive's footing lands on it. */
  private gridSnap: number | null = null;
  /**
   * The block tool (Create's Block and its shape; the Forge's owner (crispy, OT.R112), 2026-11-17: "implement a Drag-out block tool on the grid", as a
   * level editor's block tool works): while on, a press drags a rectangle out on the plane --
   * the workplane, shown, on its grid while the snap is on; else the surface pressed on, by its normal, unsnapped -- the
   * release then pulls the height along the plane's normal until a click (or Enter) makes the shape. Esc cancels.
   */
  private blockOn = false;
  /**
   * The last height a shape was pulled to (Create's, Polygon's), this session: a shape made in a view that looks along
   * its plane's normal (an orthographic view's: no height to read off the pointer) takes it, else one snap step (the
   * owner, 2026-11-17: "in top/left/bottom/front ... I can't set the extrude height"; a browser adaptation, as a level editor's 2D
   * views keep the last depth).
   */
  private lastPull: number | null = null;
  /**
   * The Polygon tool (the Forge's owner (crispy, OT.R112), 2026-11-17: a Polygon tool in geometry mode, to create
   * custom shapes by drawing them line by line; a browser adaptation, after a level editor's): on,
   * and the outline being drawn -- its plane (the workplane, or the face first clicked, as Create's), its snap, its
   * points in the plane's frame, where the pointer is, and its phase: points clicked one by one, then the height pulled.
   */
  private get polyOn(): boolean { return this.blockOn && this.blockShape === 'polygon'; }
  private poly: { frame: BlockFrame; snap: number | null; pts: [number, number][]; cursor: [number, number] | null; phase: 'points' | 'height'; h: number } | null = null;
  private blockShape: BlockShape = 'block';
  private block: { phase: 'base' | 'height'; frame: BlockFrame; snap: number | null; a: [number, number]; b: [number, number]; h: number; pointerId: number; clicked?: true } | null = null;
  private readonly blockPreview = (() => {
    const l = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: BLOCK_PREVIEW_COLOUR, depthTest: false, transparent: true }));
    l.renderOrder = 13;
    l.frustumCulled = false;
    l.visible = false;
    return l;
  })();
  private blockShapeSel: HTMLElement | null = null;
  /** Create's menu: its button redrawn (the shape chosen), and closed; the shape its hover previews (`previewShape`). */
  private drawShapeButton: (() => void) | null = null;
  private closeShapeMenu: (() => void) | null = null;
  private hoverShape: BlockShape | null = null;
  /**
   * Each shape's settings as the user set them (`SHAPE_SETTINGS`' defaults under them; the Forge's owner (crispy, OT.R112), 2026-11-17: "would be
   * nice for each shape to have some settings we can predefine"), kept in this browser (`SHAPE_SETTINGS_KEY`: a browser
   * adaptation, FG.R2 -- a viewer's own preference, never the layout's).
   */
  private shapeSettingsStore: Partial<Record<BlockShape, ShapeSettings>> = readShapeSettings();
  /** Create's settings panel redrawn (the hovered shape's, else the chosen one's), the panel itself, and the menu opened or closed. */
  private drawShapeSettings: (() => void) | null = null;
  private createPanel: HTMLElement | null = null;
  /**
   * A setting being dragged (the Forge's owner (crispy, OT.R112), 2026-11-17: "when changing the settings via drag, it updates the preview in real
   * time"): its shape's settings with the dragged value, read by `settingsFor` until the release keeps it (`change`).
   */
  private liveSettings: { shape: BlockShape; settings: ShapeSettings } | null = null;
  private toggleShapeMenu: (() => void) | null = null;
  /**
   * The shape being made drawn as it will be (the Forge's owner (crispy, OT.R112), 2026-11-17: "when dragging to create it should show a live
   * preview of the geometry and texture"): its faces with the texture Create lays, a little see-through, under its outline.
   */
  private readonly blockSolid = (() => {
    const m = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: BLOCK_SOLID_OPACITY, side: DoubleSide, depthWrite: false }));
    m.renderOrder = 12;
    m.frustumCulled = false;
    m.visible = false;
    return m;
  })();
  /** The texture the preview wears, by name (`blockTexture`): built from the map's own pixels once. */
  private blockTex: { name: string; tex: DataTexture } | null = null;
  /**
   * Where a press would start the shape (the Forge's owner (crispy, OT.R112), 2026-11-17: "when hovering in create mode show a preview of where the
   * start corner would be so that we know where it will initially snap to"): a dot at the corner, a cross along the
   * plane's two axes.
   */
  private readonly blockStartDot = (() => {
    const p = new Points(new BufferGeometry(), new PointsMaterial({ color: BLOCK_PREVIEW_COLOUR, size: BLOCK_HANDLE_PX, sizeAttenuation: false, depthTest: false, transparent: true }));
    p.renderOrder = 14;
    p.frustumCulled = false;
    p.visible = false;
    return p;
  })();
  private readonly blockStartCross = (() => {
    const l = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: BLOCK_PREVIEW_COLOUR, depthTest: false, transparent: true }));
    l.renderOrder = 14;
    l.frustumCulled = false;
    l.visible = false;
    return l;
  })();
  /**
   * The shape Create made last, while it is selected alone and unchanged but for moves (`syncBlockHandles`): its frame and
   * its extent in it -- [x0, x1] along u, [y0, y1] along n, [z0, z1] along v -- the snap it was made with, its texture,
   * and its points as they stood (a move carries the frame along; any other change lets the handles go). Its handles
   * resize it (the Forge's owner (crispy, OT.R112), 2026-11-17: "would be nice to have handles that allow us to quickly change the size of the
   * shape after it is created").
   */
  private lastBlock: { id: string; shape: BlockShape; frame: BlockFrame; x: [number, number]; y: [number, number]; z: [number, number]; snap: number | null; textureName: string | null; verts: number[]; run: { alongZ: boolean; rev: boolean }; settings: ShapeSettings } | null = null;
  /** The handles drawn (`syncBlockHandles`): each its axis, which end, and where it is. */
  private blockHandleAt: { axis: 'x' | 'y' | 'z'; end: 0 | 1; at: Vec3 }[] = [];
  private readonly blockHandles = (() => {
    const p = new Points(new BufferGeometry(), new PointsMaterial({ color: BLOCK_PREVIEW_COLOUR, size: BLOCK_HANDLE_PX, sizeAttenuation: false, depthTest: false, transparent: true }));
    p.renderOrder = 14;
    p.frustumCulled = false;
    p.visible = false;
    return p;
  })();
  /** A handle being dragged: which, the extent as the drag began, where along its axis it was grabbed. */
  private handleDrag: { i: number; pointerId: number; x: [number, number]; y: [number, number]; z: [number, number]; grab: number } | null = null;
  /** The page's Surface snapping and its offset (`syncGizmo`): the centre handle's drag seats the objects (`surfaceSnapDrag`). */
  private surface = { on: true, offset: 0 };
  /** The pointer over the viewport (NDC), as the last move left it: where a surface-snapped drag seats the selection. */
  private pointer = new Vector2();
  /** The dragged objects' lowest point under the pivot at the drag's start (pivot y less it); null outside a drag. */
  private dragLift: number | null = null;

  /**
   * The base map as edited, for the walk and Play: the edited draws (the map's own while only its collision was edited:
   * collision editing compiles no draws), and the hull of the last Build (the disc's until one). The map itself when
   * nothing was edited.
   */
  /**
   * The edited world as drawn (the editor's own view, in place of the base's world it hides), or null with none: what the
   * page's surface picks strike once the geometry is edited -- placing, surface snapping, the camera's collision.
   */
  drawnWorld(): Object3D | null {
    return this.drawn?.group.parent ? this.drawn.group : null;
  }

  editedMap(map: LoadedMap): LoadedMap {
    if (map === this.forMap) this.buildNow();
    if (!this.edited || map !== this.forMap || (!this.draws && !this.built)) return map;
    return { ...map, world: this.draws ?? map.world, ...(this.built ? { ground: this.built } : {}) };
  }

  /**
   * The objects made here -- primitives, separated and merged pieces; not the map's own world (its nodes are the map's)
   * -- for the Outliner's Geometry section (the Forge's owner (crispy, OT.R112), 2026-11-15), each with whether it is selected now.
   */
  madeObjects(): { id: string; name: string; kind: GeoObject['kind']; selected: boolean }[] {
    return this.outlineObjects().filter((o) => o.kind !== 'world');
  }

  /**
   * Every geometry object for the Outliner (bug 18: "we need to see all the world geometry in the outliner. so all the map
   * sections"; a level editor's Outliner lists every object): the map's own world sections (`kind` 'world'), then the objects
   * made here. Before Geometry mode first opens the map, its sections read off the map itself (`worldSectionsOf`), with
   * the ids the opened geometry gives them, so a row's click opens the mode on that section.
   */
  /**
   * The Outliner's rows for a layer (the Forge's owner (crispy, OT.R112), 2026-11-15: "create another folder called collision ... always show both
   * these folders in all modes at all time"): the drawn geometry's objects, or the collision's, whichever layer the tools
   * are on -- the collision's made from the drawn geometry when its layer is not open (`hullGeometryOf`, kept until the
   * next change: `collisionOutline`). Before the editor has opened the map, its sections stand for both.
   */
  outlineObjects(layer: 'geometry' | 'collision' = this.collisionOn ? 'collision' : 'geometry'): OutlineRow[] {
    const row = (o: GeoObject, on: boolean): OutlineRow => ({
      id: o.id, name: o.name, kind: o.hullNode !== undefined ? 'world' as const : o.kind, selected: on && this.active && this.sel.objects.has(o.id),
      ...(o.hidden ? { hidden: true as const } : {}), ...(this.quickHidden.has(o.id) ? { quickHidden: true as const } : {}),
    });
    if (this.geo) {
      if (layer === (this.collisionOn ? 'collision' : 'geometry')) return this.geo.objects.map((o) => row(o, true));
      const other = layer === 'geometry' ? this.drawGeo : this.collisionLayerNow();
      return (other?.objects ?? []).map((o) => row(o, false));
    }
    const map = this.deps.map();
    if (!map) return [];
    if (layer === 'collision') {
      // The map's collision as the Collision layer will open it (its objects' ids the same: a node's `hull:` and its
      // section's), made once a map.
      let hull = this.collisionOf.get(map);
      if (hull === undefined) { hull = map.ground ? hullGeometryOf(geometryOfMap(map), null) : null; this.collisionOf.set(map, hull); }
      return (hull?.objects ?? []).map((o) => row(o, false));
    }
    let sections = this.sectionsOf.get(map);
    if (!sections) { sections = worldSectionsOf(map); this.sectionsOf.set(map, sections); }
    return sections.map((s) => ({ ...s, kind: 'world' as const, selected: false }));
  }
  private readonly collisionOf = new WeakMap<LoadedMap, WorldGeometry | null>();

  /** The collision layer's objects while the drawn geometry is open: made once a change, for the Outliner. */
  private collisionOutline: WorldGeometry | null = null;
  private collisionLayerNow(): WorldGeometry | null {
    if (this.collisionOn) return this.geo;
    if (!this.collisionOutline && this.geo) this.collisionOutline = hullGeometryOf(this.geo, this.hullGeo);
    return this.collisionOutline;
  }

  /** The layer an object's id is on: the one whose objects hold it (an Outliner row of the other layer switches to it). */
  private layerOf(id: string): 'geometry' | 'collision' | null {
    if (this.objectById(id)) return this.collisionOn ? 'collision' : 'geometry';
    if (this.collisionOn) return this.drawGeo?.objects.some((o) => o.id === id) ? 'geometry' : null;
    return this.collisionLayerNow()?.objects.some((o) => o.id === id) ? 'collision' : null;
  }
  /** Onto the layer that holds `id`, when it is the other one. */
  private toLayerOf(id: string): void {
    const l = this.layerOf(id);
    if (l && (l === 'collision') !== this.collisionOn) { this.setCollision(l === 'collision'); this.collisionUi(); this.deps.onLayer?.(); }
  }

  /** The map's world sections, read once a map (`outlineObjects`). */
  private readonly sectionsOf = new WeakMap<LoadedMap, { id: string; name: string }[]>();

  /**
   * An Outliner row's click: Geometry mode on (the editor's), object selection, the object `id` selected -- alone, or with
   * `add` added to the selection (taken out when it was in it).
   */
  selectObject(id: string, add: boolean): void {
    if (!this.active) this.setActive(true);
    this.toLayerOf(id);
    if (!this.active || !this.geo || !this.objectById(id)) return;
    if (this.sel.mode !== 'object') this.sel = convertSelection(this.geo, this.sel, 'object');
    if (!add) { this.sel.objects.clear(); this.sel.items.clear(); this.sel.objects.add(id); }
    else if (this.sel.objects.has(id)) this.sel.objects.delete(id);
    else this.sel.objects.add(id);
    this.focus = id;
    this.drawSelection();
  }

  /*
   * Object mode's own hold on the geometry (the Forge's owner (crispy, OT.R112), 2026-11-16: "allow to select meshes when in normal object mode ...
   * just be able to move the geometry with the transform gizmo ... it should move the linked collision object with it";
   * "ok to have mixed selection since we are only selecting whole objects"): the page's Select tool picks whole geometry
   * objects beside its placements (`objectAt`), boxes them (`objectBounds`), and its gizmo moves them with the rest -- live
   * (`beginMove`, `moveBy`), then once at the release (`endMove`), as Geometry mode's object move does (`transformObjects`:
   * the textures locked, the hand-edited collision carried, a node's own hull moved with it at Build). Geometry mode is not
   * opened for any of it; the drawn layer is the one moved.
   */

  /**
   * The geometry object a click at viewport point `ndc` strikes, and how far along the ray -- the drawn layer's, the base's
   * geometry opened for it (`openBase`). A blank base's own floor is the ground, never picked (a click on it is a click on
   * nothing, as before). Null over nothing, or while Geometry mode is on (its own picks are its own).
   */
  objectAt(ndc: { x: number; y: number }): { id: string; distance: number } | null {
    if (this.active) return null;
    if (!this.openBase() || !this.geo) return null;
    const hit = pickFace(this.geo, this.rayAt(new Vector2(ndc.x, ndc.y), this.deps.camera()), this.index);
    if (!hit || this.isBaseFloor(hit.object)) return null;
    return { id: hit.object.id, distance: hit.t };
  }

  /** A blank base's own floor plane (made at the open: `open`'s `defaultFloor`), the ground of a custom map. */
  private isBaseFloor(o: GeoObject): boolean {
    return !!this.forMap && this.forMap.world.length === 0 && o.kind === 'plane' && o.name === 'Floor';
  }

  /** Whether the drawn layer has the object `id` now (an undo may have taken it away). */
  hasObject(id: string): boolean { return !this.collisionOn && !!this.objectById(id); }

  /** The object `id`'s box over its live faces' points, or null. */
  objectBounds(id: string): { min: Vec3; max: Vec3 } | null {
    const o = this.collisionOn ? undefined : this.objectById(id);
    if (!o) return null;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const v of selectionVerts(this.objectSelection([id]), o)) {
      const p = vertPos(o.mesh, v);
      for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i]!, p[i]!); max[i] = Math.max(max[i]!, p[i]!); }
    }
    return Number.isFinite(min[0]) ? { min, max } : null;
  }

  private objectSelection(ids: readonly string[]): Selection {
    const s = emptySelection('object');
    for (const id of ids) if (this.objectById(id)) s.objects.add(id);
    return s;
  }

  /** The gizmo's drag takes the objects `ids` up: drawn where it carries them from now (`moveBy`), until `endMove`. */
  beginMove(ids: readonly string[]): void {
    if (this.active || !this.geo || !ids.length) return;
    this.startLive(this.objectSelection(ids));
  }

  /** The drag's carry since `beginMove` (a column-major change), drawn at once. */
  moveBy(delta: Matrix4): void { if (this.live.length) this.moveLive(delta); }

  /**
   * The drag let go: the objects `ids` moved by `mat` as one geometry edit -- their collision with them (`transformObjects`'
   * way) -- or, `mat` null (no move), put back as they were. The page's history takes the edit (`deps.onEdit`).
   */
  endMove(ids: readonly string[], mat: ArrayLike<number> | null): void {
    const geo = this.geo;
    const moved = !!mat && !new Matrix4().fromArray(Array.from(mat)).equals(new Matrix4());
    this.endLive(!moved);
    if (!geo || !moved || this.active) return;
    this.edit('Move geometry', () => {
      let any = false;
      for (const id of ids) {
        const o = this.objectById(id);
        if (!o) continue;
        transformObject(o, mat!, this.size);
        for (const h of followersOf(this.hullGeo, o)) moveFollower(h, mat!);
        any = true;
      }
      return any;
    }, { selectionTouched: false });
  }

  /*
   * Object mode's Delete, Copy, Paste and Duplicate on the geometry objects it picked (the Forge's owner (crispy, OT.R112), 2026-11-16: "make
   * Delete, Copy, Paste and Duplicate in Object mode"): whole objects of the drawn layer, as Geometry mode's Object
   * selection does them (`command`) -- Delete takes a made object out and a map section's faces away; Copy fills the one
   * clipboard Geometry mode's Paste reads too; Paste and Duplicate make the copies in place (the Forge's owner (crispy, OT.R112), same day: "keep it
   * in the same position"). Each an edit of its own (`edit`); the page folds one into the placements' step of the same
   * command where it can.
   */

  /* ---------- quick hide (`quickHidden`: the editor's view alone) ---------- */

  /**
   * The objects Geometry mode's selection is on, whole (a point, edge or face selection's objects), or none while the
   * mode is off: what the quick hide's H hides there.
   */
  selectedObjectIds(): string[] {
    return this.active ? [...this.sel.objects] : [];
  }

  /**
   * The selection's name for the Inspector's heading -- its one object's name, else how many -- on any layer and in any
   * selection mode (a face's object, an edge's); null while nothing is selected (the Forge's owner (OT.R112), 2026-12-04: "if nothing is
   * selected, then showing nothing in the inspector. it always should reflect the current object selection").
   */
  selectionName(): string | null {
    const objs = this.selectedObjectIds().map((id) => this.objectById(id)).filter((o): o is GeoObject => !!o);
    if (!objs.length) return null;
    return objs.length > 1 ? `${objs.length} objects` : objs[0]!.name;
  }

  /**
   * How many geometry objects the quick hide has out of the view: the drawn layer's (the notice's count -- the Collision
   * layer's objects follow theirs and are not counted again); every id while the drawn layer is not open.
   */
  quickHiddenCount(): number {
    const drawn = this.collisionOn ? this.drawGeo : this.geo;
    return drawn ? drawn.objects.filter((o) => this.quickHidden.has(o.id)).length : this.quickHidden.size;
  }
  /** Whether the object `id` is quick-hidden. */
  isQuickHidden(id: string): boolean { return this.quickHidden.has(id); }
  /**
   * A test instrument (a development build's `__forgeQuickHide`, no game behaviour): the quick hide as the editor draws it
   * -- the hidden ids, its own view's drawn triangles (none: no view of its own), the wireframe's edge segments, the
   * layer, the mode.
   */
  quickHideDebug(): { hidden: string[]; viewTris: number | null; edgeSegments: number; collision: boolean; active: boolean; objects: number } {
    let viewTris: number | null = null;
    if (this.drawn?.group.parent) {
      viewTris = 0;
      this.drawn.group.traverseVisible((o) => {
        if (!(o instanceof Mesh)) return;
        const ix = o.geometry.getIndex();
        viewTris! += (ix ? ix.count : o.geometry.getAttribute('position')?.count ?? 0) / 3;
      });
    }
    let edgeSegments = 0;
    this.edges.traverseVisible((o) => { const a = (o as Mesh).geometry?.getAttribute?.('position'); if (a) edgeSegments += a.count / 2; });
    return { hidden: this.quickHiddenIds(), viewTris, edgeSegments, collision: this.collisionOn, active: this.active, objects: this.geo?.objects.length ?? 0 };
  }
  /** The quick-hidden objects' ids, sorted (a history step's record of them). */
  quickHiddenIds(): string[] { return [...this.quickHidden].sort(); }
  /** The quick hide set to exactly `ids` (an undo or a redo putting a step's back); drawn again only when it changed. */
  setQuickHidden(ids: readonly string[]): void {
    const want = new Set(ids);
    if (want.size === this.quickHidden.size && [...want].every((id) => this.quickHidden.has(id))) return;
    this.quickHidden.clear();
    for (const id of want) this.quickHidden.add(id);
    this.quickHideChanged();
  }

  /** The objects `ids` quick-hidden (they leave the selection); how many were newly hidden. */
  quickHide(ids: readonly string[]): number {
    let n = 0;
    for (const id of ids) if (this.objectById(id) && !this.quickHidden.has(id)) { this.quickHidden.add(id); n++; }
    if (n) this.quickHideChanged();
    return n;
  }

  /** Every shown object on the layer but `keep` quick-hidden (isolate); how many were newly hidden. */
  quickHideOthers(keep: readonly string[]): number {
    if (!this.geo) return 0;
    const kept = new Set(keep);
    // Both layers (the Forge's owner (crispy, OT.R112), 2026-11-24: switching layers "should all work seamlessly"): the drawn layer's objects not
    // kept, and the Collision layer's -- a hull object stays only with a kept drawn object (its node's, `hullNode`; its
    // solid's, `hullOf`) or kept itself; one of a node with no drawn faces (a clip, a ladder's hull) goes, as no pick could
    // have kept it.
    const drawnLayer = this.collisionOn ? this.drawGeo : this.geo;
    const hullLayer = this.collisionOn ? this.geo : this.collisionLayerNow();
    const keptGroups = new Set((drawnLayer?.objects ?? []).filter((o) => kept.has(o.id) && o.group !== undefined).map((o) => o.group!));
    const drawnIds = (drawnLayer?.objects ?? []).filter((o) => !kept.has(o.id) && !o.hidden && !this.quickHidden.has(o.id) && !this.isBaseFloor(o)).map((o) => o.id);
    const hullIds = (hullLayer?.objects ?? []).filter((o) => !kept.has(o.id) && !this.quickHidden.has(o.id)
      && !(o.hullNode !== undefined && o.hullNode >= 0 && keptGroups.has(o.hullNode)) && !(o.hullOf !== undefined && kept.has(o.hullOf))
      // A blank base's own floor's hull stays with its floor.
      && !(o.hullOf !== undefined && (drawnLayer?.objects ?? []).some((d) => d.id === o.hullOf && this.isBaseFloor(d)))).map((o) => o.id);
    let n = 0;
    for (const id of [...drawnIds, ...hullIds]) if (!this.quickHidden.has(id)) { this.quickHidden.add(id); n++; }
    if (n) this.quickHideChanged();
    return n;
  }

  /** Every quick-hidden object shown again; how many. */
  quickUnhideAll(): number {
    const n = this.quickHidden.size;
    if (!n) return 0;
    this.quickHidden.clear();
    this.quickHideChanged();
    return n;
  }

  /**
   * The Outliner's eye on the drawn layer's objects `ids` (the Forge's owner (crispy, OT.R112), 2026-11-24): each one's node off (`hidden`) or on
   * at the map's load -- `GeoObject.hidden`, saved with the geometry; Build leaves its hull passed over. One step of the
   * history. The Collision layer's objects follow their nodes and take no eye. False when nothing turned.
   */
  setObjectsHidden(ids: readonly string[], hidden: boolean): boolean {
    if (this.collisionOn) { this.deps.say('The Collision layer follows the geometry: hide its object on the Geometry layer', true); return false; }
    if (!this.openBase() || !this.geo) return false;
    const turn = ids.flatMap((id) => { const o = this.objectById(id); return o && !!o.hidden !== hidden && !this.isBaseFloor(o) ? [o] : []; });
    if (!turn.length) return false;
    this.edit(hidden ? 'Hide geometry' : 'Show geometry', () => {
      for (const o of turn) { if (hidden) o.hidden = true; else delete o.hidden; }
      if (hidden) for (const o of turn) { this.sel.objects.delete(o.id); this.sel.items.delete(o.id); }
      return true;
    }, { selectionTouched: false, shapeKept: true });
    return true;
  }

  /** The view drawn again without (or with) the quick-hidden objects, the selection let go of any hidden. */
  private quickHideChanged(): void {
    if (this.sel.objects.size && [...this.sel.objects].some((id) => this.quickHidden.has(id))) {
      const mode = this.sel.mode;
      const keep = [...this.sel.objects].filter((id) => !this.quickHidden.has(id));
      const items = this.sel.items;
      this.sel = emptySelection(mode);
      for (const id of keep) { this.sel.objects.add(id); const it = items.get(id); if (it) this.sel.items.set(id, it); }
    }
    if (this.focus && this.quickHidden.has(this.focus)) this.focus = null;
    if (!this.geo) return;
    // Either layer: the drawn world's view follows the hide too (on the Collision layer it stands under the hull view, and
    // a quick hide let go there -- a layer switch's Unhide all -- must bring the world back with it).
    if (!this.quickHidden.size && !this.edited) {
      // Nothing hidden and nothing edited: the base's own world drawn again, as before any of it.
      if (this.drawn) this.deps.onViewSwap(null);
      this.disposeView();
      this.deps.baseWorldShown(true);
      if (this.collisionOn) { this.redraw(); return; }       // the hull objects, their index and edges, on the base's world
      this.index = this.buildIndex(this.geo);
      this.drawEdges();
      this.drawSelection();
      return;
    }
    this.redrawWorld();                                        // from the drawn geometry, on either layer
  }

  /** The objects `ids` deleted: a made one taken out, a map section's faces taken away (its hull with them at Build). */
  deleteObjects(ids: readonly string[]): void {
    const geo = this.geo;
    if (!geo || this.active || !ids.length) return;
    this.edit('Delete geometry', () => {
      let any = false;
      for (const id of ids) {
        const o = this.objectById(id);
        if (!o) continue;
        if (o.group === undefined) removeObject(geo, id); else deleteFaces(o.mesh, objectFaces(o));
        markReshaped(o);
        any = true;
      }
      return any;
    }, { selectionTouched: false });
  }

  /**
   * The objects `ids` to the clipboard, whole (Geometry mode's Paste reads it too), stamped `at` (the page's copy's time,
   * so a Copy of placements and geometry together pastes both: `clipAt`); how many.
   */
  copyObjects(ids: readonly string[], at: number): number {
    const geo = this.geo;
    if (!geo || this.active) return 0;
    const items = ids.flatMap((id) => { const o = this.objectById(id); return o ? [this.copyWithHull(geo, o)] : []; });
    if (items.length) this.clip = { layer: 'geometry', mode: 'object', items, at };
    return items.length;
  }

  /** Whether Object mode's Paste has geometry to make: a clipboard of the drawn layer's (faces or objects). */
  hasClip(): boolean { return this.clip?.layer === 'geometry'; }

  /** The clipboard's sets made in place (Object mode's Paste), one edit; the new objects' ids. */
  pasteObjects(): string[] {
    const items = this.clip?.layer === 'geometry' ? this.clip.items : [];
    return this.makeObjects(items, 'Paste geometry');
  }

  /**
   * A Geometry asset placed (the asset browser's Geometry tab, the owner, 2026-11-27; a browser adaptation, FG.R2): `copy`
   * -- a model of the project's taken in as faces (`./glbGeometry`) or another map's node (`foreignCopy`) -- made an object
   * of its own, its foot's centre at `at` (as it stands when `at` is null), solid on the map's surface words where it has
   * none (`newSolidSurface`: Build makes its collision from its faces, a floor's or a wall's by their facing), one edit,
   * selected whole. Geometry mode is entered for it, on the drawn layer. Its id, or null where there is no geometry.
   * `solid` false: drawn only, no hull of its own; `{ material }`: solid on that material (a model its import window set
   * so, `../modelImport`).
   */
  placeAsset(copy: GeoObjectCopy, at: Vec3 | null, label: string, enter = true, solid: boolean | { material: number } = true): string | null {
    // Out of Geometry mode and not entering it (the owner, 2026-11-27: Object mode's drag "don't switch to geometry mode"):
    // the base's geometry opened for it (`openBase`), as Object mode's own geometry picks and moves open it.
    if (!this.active && enter) this.setActive(true);
    if (!this.active && !this.openBase()) return null;
    if (!this.geo) return null;
    if (this.collisionOn) this.leaveCollision();
    const geo = this.geo;
    const base = solid ? copy.solid ?? this.newSolidSurface() : null;
    const surface = base && typeof solid === 'object' ? [base[0], solid.material, base[2], base[3], base[4]] as Surface : base;
    let made: string | null = null;
    this.edit(label, () => {
      const o = addObject(geo, { ...inPlaceCopy(copy), ...(surface ? { solid: [...surface] as Surface } : {}) });
      if (at) {
        const vs = [...objectVerts(o)];
        if (vs.length) {
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, z0 = Infinity, z1 = -Infinity;
          for (const v of vs) {
            const x = o.mesh.verts[v * 3]!, y = o.mesh.verts[v * 3 + 1]!, z = o.mesh.verts[v * 3 + 2]!;
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
          }
          const d = [at[0] - (x0 + x1) / 2, at[1] - y0, at[2] - (z0 + z1) / 2];
          transformObject(o, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0]!, d[1]!, d[2]!, 1], this.size);
        }
      }
      // Geometry mode's selection: the new object, in object mode; out of the mode the page selects it (`geoPicks`).
      if (this.active) {
        this.sel = emptySelection('object');
        this.sel.objects.add(o.id);
        this.focus = o.id;
      }
      made = o.id;
    }, this.active ? undefined : { selectionTouched: false });
    if (this.active) this.drawSelection();
    return made;
  }

  /** The objects of the drawn layer copied off a disc map (`GeoObject.from`), by name: what a project file or a build refuses. */
  discCopyNames(): string[] { return discCopies(this.geo).map((o) => o.name); }
  /**
   * The textures the drawn geometry's faces wear, each once (case aside, as first worn): what the page's missing-asset
   * check reads (the Forge's owner (crispy, OT.R112), 2026-12-19: "show a warning saying missing assets or broken assets").
   */
  texturesWorn(): string[] {
    const geo = this.drawGeometry;
    if (!geo) return [];
    const out = new Map<string, string>();
    for (const o of geo.objects) for (const f of o.mesh.faces) {
      if (!f) continue;
      const t = o.mesh.styles[f.style]?.style.textureName;
      if (t && !out.has(t.toLowerCase())) out.set(t.toLowerCase(), t);
    }
    return [...out.values()];
  }
  /** How many of the drawn geometry's faces wear `name` (case aside). */
  facesWearing(name: string): number {
    const geo = this.drawGeometry;
    const k = name.toLowerCase();
    let n = 0;
    if (geo) for (const o of geo.objects) for (const f of o.mesh.faces) if (f && o.mesh.styles[f.style]?.style.textureName?.toLowerCase() === k) n++;
    return n;
  }
  /**
   * Every face of the drawn geometry wearing `name` (case aside) made untextured, as one edit ("Remove texture"): a
   * project texture removed from its project (the Forge's owner, 2026-12-19: "Ask, then remove uses"). Their count.
   */
  untextureAll(name: string): number {
    const geo = this.drawGeometry;
    if (!geo) return 0;
    const k = name.toLowerCase();
    let n = 0;
    this.edit('Remove texture', () => {
      for (const o of geo.objects) {
        const faces = o.mesh.faces.flatMap((f, i) => (f && o.mesh.styles[f.style]?.style.textureName?.toLowerCase() === k ? [i] : []));
        if (!faces.length) continue;
        applyTexture(o.mesh, faces, null, this.size, { align: 'keep' });
        n += faces.length;
      }
      return n > 0;
    }, { selectionTouched: false, shapeKept: true });
    return n;
  }
  /**
   * Every face of the drawn geometry wearing `from` (case aside) made to wear `to`, its mapping as it was, as one edit
   * ("Rename texture"): a project texture renamed (the Forge's owner (crispy, OT.R112), 2026-12-19: "also add a rename option for local
   * assets"). `to` lent into this map first (the page's `lendTexture`). Their count.
   */
  retextureAll(from: string, to: string): number {
    const geo = this.drawGeometry;
    if (!geo) return 0;
    const k = from.toLowerCase();
    let n = 0;
    this.edit('Rename texture', () => {
      for (const o of geo.objects) {
        const faces = o.mesh.faces.flatMap((f, i) => (f && o.mesh.styles[f.style]?.style.textureName?.toLowerCase() === k ? [i] : []));
        if (!faces.length) continue;
        applyTexture(o.mesh, faces, to, this.size, { align: 'keep' });
        n += faces.length;
      }
      return n > 0;
    }, { selectionTouched: false, shapeKept: true });
    return n;
  }
  /** The ids of the drawn layer's objects holding a disc map's faces (`./world` `discCopyIds`), as they stand now. */
  discCopyIds(): Set<string> { return discCopyIds(this.drawGeometry); }
  /** The geometry as it stands, edited or not (`savedGeometry`'s shape): a build's copies are read from it. */
  liveGeometry(): { geo: WorldGeometry; hull: WorldGeometry | null; textures: string[] } | null {
    const geo = this.drawGeometry;
    if (!geo) return null;
    const textures = new Set<string>();
    for (const o of geo.objects) for (const st of o.mesh.styles) if (st.style.textureName) textures.add(st.style.textureName);
    return { geo, hull: this.hullGeo, textures: [...textures] };
  }

  /** The objects `ids` copied in place (Object mode's Duplicate), one edit; the copies' ids. */
  duplicateObjects(ids: readonly string[]): string[] {
    const geo = this.geo;
    if (!geo) return [];
    return this.makeObjects(ids.flatMap((id) => { const o = this.objectById(id); return o ? [this.copyWithHull(geo, o)] : []; }), 'Duplicate geometry');
  }

  private makeObjects(items: readonly GeoObjectCopy[], label: string): string[] {
    const geo = this.geo;
    if (!geo || this.active || !items.length) return [];
    const made: string[] = [];
    this.edit(label, () => { for (const c of items) made.push(this.addCopy(geo, c).id); }, { selectionTouched: false });
    return made;
  }

  /** A drawn object's own collision (`hullOf`, edited: stairs' ramp, a ladder's box, a hand edit): a copy of it, or null. */
  private ownHullOf(o: GeoObject): GeoObject | null {
    if (this.collisionOn || !o.solid) return null;
    const h = followersOf(this.hullGeo, o).find((x) => x.hullOf === o.id);
    return h ? { ...h, mesh: cloneMesh(h.mesh) } : null;
  }

  /** `o` copied whole (`objectCopy`), its own collision with it (`ownHullOf`), for whatever makes the copy. */
  private copyWithHull(geo: WorldGeometry, o: GeoObject): GeoObjectCopy {
    const c = objectCopy(geo, o);
    const own = this.ownHullOf(o);
    if (own) copyHulls.set(c, own.mesh);
    return c;
  }

  /** A copy made in place (`inPlaceCopy`) and its own collision, if it carries one (`copyWithHull`), set on it. */
  private addCopy(geo: WorldGeometry, c: GeoObjectCopy): GeoObject {
    const o = addObject(geo, inPlaceCopy(c));
    const own = copyHulls.get(c);
    if (own && !this.collisionOn && o.solid) this.setShapeHull(o, cloneMesh(own));
    return o;
  }

  /**
   * The Inspector's Transform in Geometry mode (the Forge's owner (crispy, OT.R112), 2026-11-15: "show the transform for geometry objects, and allow
   * the user to edit these values, but only when in object mode ... basically equivalent to moving the gizmo"): the
   * object selection's -- its centre (the gizmo's pivot), the first object's own axes as angles (degrees, X Y Z: pitch,
   * yaw, roll) and its scale along them. Null outside object selection, or with nothing selected.
   */
  objectTransform(): { name: string; count: number; position: Vec3; rotation: Vec3; scale: Vec3 } | null {
    // Whole objects on every layer, the Texture and Vertex Paint layers' too (the Forge's owner (OT.R112), 202...: "... from any layer"); their
    // faces, edges and points are still edited on the Geometry and Collision layers alone.
    if (!this.active || !this.geo || this.sel.mode !== 'object') return null;
    const objs = [...this.sel.objects].map((id) => this.objectById(id)).filter((o): o is GeoObject => !!o);
    const first = objs[0];
    const c = first ? selectionCentre(this.geo, this.sel) : null;
    if (!first || !c) return null;
    const e = new Euler().setFromRotationMatrix(new Matrix4().fromArray(first.basis ?? new Matrix4().elements), 'XYZ');
    const deg = (r: number): number => (r * 180) / Math.PI;
    return { name: first.name, count: objs.length, position: [c[0], c[1], c[2]], rotation: [deg(e.x), deg(e.y), deg(e.z)], scale: [...(first.scale ?? [1, 1, 1])] as Vec3 };
  }

  /**
   * A Transform row typed: the selection moved as the gizmo would move it -- to the position; turned about its centre to
   * the angles; scaled along the first object's axes about its centre to the scale. One edit (one undo step).
   */
  setObjectTransform(part: 'position' | 'rotation' | 'scale', v: Vec3): void {
    this.previewObjectTransform(part, null);                   // a field's live drag let go first: the edit from the start
    const mat = this.objectTransformMatrix(part, v, true);
    if (!mat || mat.equals(new Matrix4())) return;
    this.transformObjects(mat.elements, false);
  }

  /**
   * A Transform row's live drag (the Forge's owner (crispy, OT.R112), 2026-11-15: "dragging in the transform fields live updated the object in
   * real time ... all cases where we can live drag a gizmo"): the selection shown at `v` as a gizmo drag shows it -- its
   * faces, edges and highlight carried (`moveLive`), the gizmo with them, the collision view following (`previewSoon`) --
   * no edit made; null puts it all back as it was (Escape, or just before the release's one edit, `setObjectTransform`).
   * A browser adaptation, as the fields (FG.R2).
   */
  previewObjectTransform(part: 'position' | 'rotation' | 'scale', v: Vec3 | null): void {
    if (v === null) {
      const start = this.fieldDrag;
      if (!start) return;
      this.fieldDrag = null;
      this.dragStart = null;
      this.endPreview();
      this.endLive(true);
      this.pivot.matrix.copy(start).decompose(this.pivot.position, this.pivot.quaternion, this.pivot.scale);
      this.pivot.updateMatrixWorld(true);
      this.drawSelection();
      return;
    }
    if (this.gizmo.dragging || (this.dragStart && !this.fieldDrag)) return;   // a gizmo drag of its own going on
    const mat = this.objectTransformMatrix(part, v, false);
    if (!mat) return;
    if (!this.fieldDrag) {
      this.pivot.updateMatrixWorld(true);
      this.fieldDrag = this.pivot.matrixWorld.clone();
      this.dragStart = this.fieldDrag.clone();
      this.dragCopy = false;
      this.startLive();
      this.startPreview();
    }
    // The gizmo carried as its own drag would carry it (its place and turn; never its size).
    const at = mat.clone().multiply(this.fieldDrag);
    const sc = new Vector3();
    at.decompose(this.pivot.position, this.pivot.quaternion, sc);
    this.pivot.updateMatrixWorld(true);
    this.overlay.matrix.copy(mat);
    this.overlay.matrixWorldNeedsUpdate = true;
    this.moveLive(mat);
    this.previewSoon(mat);
  }
  /** The pivot as a field's live drag found it (`previewObjectTransform`), null with none going on. */
  private fieldDrag: Matrix4 | null = null;

  /**
   * The move a Transform row's value makes of the object selection, as the gizmo would make it (`setObjectTransform`):
   * null with no object selection or a value that is not a number, or a scale of 0 (said when `tell`).
   */
  private objectTransformMatrix(part: 'position' | 'rotation' | 'scale', v: Vec3, tell: boolean): Matrix4 | null {
    const t = this.objectTransform();
    const first = [...this.sel.objects].map((id) => this.objectById(id)).find((o): o is GeoObject => !!o);
    if (!t || !first || v.some((x) => !Number.isFinite(x))) return null;
    const [cx, cy, cz] = t.position;
    let mat: Matrix4;
    if (part === 'position') mat = new Matrix4().makeTranslation(v[0] - cx, v[1] - cy, v[2] - cz);
    else {
      const r0 = new Matrix4().fromArray(first.basis ?? new Matrix4().elements);
      let core: Matrix4;
      if (part === 'rotation') {
        const rad = (d: number): number => (d * Math.PI) / 180;
        core = new Matrix4().makeRotationFromEuler(new Euler(rad(v[0]), rad(v[1]), rad(v[2]), 'XYZ')).multiply(r0.clone().invert());
      } else {
        if (v.some((x) => Math.abs(x) < 1e-6)) { if (tell) this.deps.say('A scale of 0 would flatten it: not applied', true); return null; }
        const negative = typedScaleRefusal(v);                   // PR #5 D2 (ours)
        if (negative) { if (tell) this.deps.say(negative, true); return null; }
        const s0 = t.scale;
        core = r0.clone().multiply(new Matrix4().makeScale(v[0] / s0[0], v[1] / s0[1], v[2] / s0[2])).multiply(r0.clone().invert());
      }
      mat = new Matrix4().makeTranslation(cx, cy, cz).multiply(core).multiply(new Matrix4().makeTranslation(-cx, -cy, -cz));
    }
    return mat;
  }

  /** The object selection moved by the column-major `mat` (a gizmo's drag, a typed Transform): copies first with `copy`. */
  private transformObjects(mat: ArrayLike<number>, copy: boolean): void {
    const geo = this.geo;
    if (!geo) return;
    this.edit(copy ? 'Copy geometry' : 'Transform geometry', () => {
      const ids = [...this.sel.objects];
      this.sel = emptySelection('object');
      for (const id of ids) {
        const o = this.objectById(id);
        if (!o) continue;
        // Ctrl-drag in object mode copies (the Forge's way for every placed kind).
        const moved = copy ? duplicateObject(geo, o) : o;
        transformObject(moved, mat, this.size);
        // C1: its collision edited by hand moves with it; a copy takes its own copy of it (the Forge's owner (crispy, OT.R112), 2026-11-17: a
        // ladder's, stairs' ramp: "check to see if this happens in any other cases") -- else Build would make the copy's
        // from its faces (steps, no ladder).
        if (!this.collisionOn) {
          if (!copy) for (const h of followersOf(this.hullGeo, o)) moveFollower(h, mat);
          else { const own = this.ownHullOf(o); if (own) { moveFollower(own, mat); this.setShapeHull(moved, own.mesh); } }
        }
        this.sel.objects.add(moved.id);
      }
    });
  }

  /**
   * The Outliner's Shift range (the Forge's owner (crispy, OT.R112), 2026-11-15: "shift select ... make it work for all objects"): exactly the
   * objects `ids` selected, in object selection (Geometry mode on).
   */
  selectObjects(ids: readonly string[]): void {
    if (!this.active) this.setActive(true);
    if (ids[0]) this.toLayerOf(ids[0]);
    if (!this.active || !this.geo) return;
    if (this.sel.mode !== 'object') this.sel = convertSelection(this.geo, this.sel, 'object');
    this.sel.objects.clear();
    this.sel.items.clear();
    for (const id of ids) if (this.objectById(id)) this.sel.objects.add(id);
    this.focus = ids[ids.length - 1] ?? this.focus;
    this.drawSelection();
  }

  setActive(on: boolean): void {
    if (on === this.active) return;
    this.previewObjectTransform('position', null);             // a field's live drag let go: nothing left half-moved
    if (!on && this.tool !== 'select') this.setTool('select'); // the sampler's or the brush's cursor goes with the mode
    if (!on) this.setBlockOn(false);                           // and the block tool, a shape half-made let go
    if (!on && this.knifeOn) this.setKnife(false);
    if (!on && this.lineTool) this.setLineTool(null);
    if (!on && this.collisionOn) this.leaveCollision();       // and collision editing (its edits kept in the collision)
    // The mode left, what was selected in it let go (the Forge's owner (crispy, OT.R112), 2026-11-16: "when switching modes on the top bar,
    // deselect whatever we selected in that mode"), as Object mode's own selection is on entering this one.
    if (!on) this.sel = emptySelection(this.sel.mode);
    if (!on && this.shapeLocked) { this.setTool('select'); this.textureOn = false; this.setVertexOn(false); this.setSculptOn(false); this.collisionUi(); }   // the page's locks follow its onActive
    if (on) {
      const map = this.deps.map();
      if (!map) { this.deps.say('Geometry editing needs a disc map as the base', true); return; }
      if (map !== this.forMap) this.open(map);
    }
    this.active = on;
    this.deps.tools.hidden = !on;
    this.deps.modeTools.hidden = !on;
    this.status.hidden = !on;
    this.deps.onActive(on);
    this.deps.propsShown(on ? this.showProps : true);
    this.drawEdges();
    this.drawSelection();
    this.drawVertexView();                                     // the world back where the Colour / Alpha view hid it
  }

  /* ---------- state ---------- */

  private open(map: LoadedMap): void {
    this.disposeView();
    if (this.textureStoreFor !== map) this.releaseTextures();   // no view draws from the last map's textures now
    this.forgetVertexPaint();
    this.leaveCollision();
    // The map's geometry as read: its collision as read too, no collision edits carried over (a browser run, 2026-11-15:
    // an undo back to the read map left the last edit standing on the Collision layer, kept here by `leaveCollision`).
    this.hullGeo = null;
    this.collisionOutline = null;
    this.geo = geometryOfMap(map);
    this.index = this.buildIndex(this.geo);
    this.forMap = map;
    this.draws = null;
    this.built = null;
    this.edited = false;
    this.authored = false;
    this.cancelBuild();
    this.sel = emptySelection(this.sel.mode);
    this.texelScale = null;
    this.sampled = null;
    // No texture until one is chosen (the Forge's owner (OT.R112), 2026-12-01: new geometry "should be blank gray" -- it took the map's first
    // texture by name, an arbitrary one): a new shape is untextured, `UNTEXTURED_NEW_GEOMETRY_COLOR_ADAPTATION`.
    this.textureName = null;
    // A blank base (bug 17): its floor a plane of its own, as a new map in a level editor starts from what is made in it.
    const floor = map.world.length === 0 ? this.deps.defaultFloor?.() ?? null : null;
    if (floor) {
      const { size, divisions, look } = floor;
      if (look.texelScale) this.texelScale = look.texelScale;
      if (look.texture) this.textureName = look.texture;
      // Untextured, mid grey (`UNTEXTURED_FLOOR_COLOR_ADAPTATION`): a white floor would drown the grid.
      const mesh = plane([0, 0, 0], size, size, divisions, { textureName: look.texture, size: this.size, scaleTexel: this.scaleTexel(), ...(look.texture ? {} : { color: UNTEXTURED_FLOOR_COLOR_ADAPTATION }) });
      addObject(this.geo, { name: 'Floor', kind: 'plane', mesh, solid: look.surface ?? DEFAULT_FLOOR_SURFACE_ADAPTATION });
      // The floor stands for the blank base's own from the start: drawn, and what Play draws, at once -- its collision
      // built from it as well (a custom map's collision is the floor's and the objects', the Collision layer's to edit).
      this.edited = true;
      this.redraw();
      this.buildSoon();
      this.drawTextureButton();
      this.deps.say(`Geometry: a floor plane of ${divisions}x${divisions} quads${look.texture ? `, textured ${look.texture}` : ''}`);
      return;
    }
    this.drawTextureButton();
    const tagged = this.geo.objects.length > 1;
    this.deps.say(`Geometry: ${map.name}, ${this.geo.objects.length} object${this.geo.objects.length === 1 ? '' : 's'}${tagged ? ' (one a node of its world model)' : ''}`);
  }

  /**
   * A blank base's edited geometry for Play and the walk (bug 17): its draws, and the hull of its last Build (null until
   * one: the blank floor's own hull, which the floor plane opens over). Null when the geometry is a disc map's, or unmade.
   */
  /**
   * A blank base's edited geometry without the objects `drop` (their ids) and their collision objects: its draws and its
   * hull, the collision edits over it -- a build's own geometry, the disc's copies apart (`../build/compile` `copies`).
   */
  editedBlankWithout(drop: ReadonlySet<string>): { world: LoadedMesh[]; ground: GroundData | null } | null {
    const geo = this.drawGeometry;
    if (!geo || !this.forMap || this.forMap.world.length !== 0) return null;
    const g = { ...geo, objects: geo.objects.filter((o) => !drop.has(o.id)) };
    const hull = this.hullGeo ? { ...this.hullGeo, objects: this.hullGeo.objects.filter((o) => o.hullOf === undefined || !drop.has(o.hullOf)) } : null;
    return { world: compileDraws(g), ground: buildHullWith(g, hull) };
  }

  editedBlank(): { world: LoadedMesh[]; ground: GroundData | null } | null {
    this.buildNow();
    if (!this.edited || !this.draws || !this.forMap || this.forMap.world.length !== 0) return null;
    return { world: this.draws, ground: this.built };
  }

  private readonly size: TextureSize = (name) => {
    const t = name ? this.forMap?.textures[name] : undefined;
    return t ? [t.width, t.height] : null;
  };

  private scaleTexel(): number {
    if (this.texelScale === null) {
      const world = this.geo?.objects.find((o) => o.kind === 'world');
      this.texelScale = (world && medianTexelScale(world.mesh, this.size)) || 1 / (this.forMap?.metersPerUnit ?? 1) / 64;
    }
    return this.texelScale;
  }

  private objectById(id: string): GeoObject | undefined { return this.geo?.objects.find((o) => o.id === id); }

  /**
   * An edit named `label`: done, redrawn, and a step of the page's one history (bug 20: `onEdit`), one step an edit. The
   * collision rebuilt once the edits settle (`buildSoon`).
   */
  private edit(label: string, change: () => boolean | void, opts: { selectionTouched?: boolean; shapeKept?: boolean; paint?: boolean; keepBent?: boolean } = {}): void {
    if (!this.geo) return;
    const geo = this.geo;
    const nodesBefore = this.collisionOn ? new Map(geo.objects.map((o) => [o.id, o.hullNode])) : null;
    const solidsBefore = this.collisionOn ? new Map(geo.objects.map((o) => [o.id, o.hullOf])) : null;
    // An edit that leaves the selection alone (a paint stroke marks what it painted itself) marks no selected object.
    const selBefore = opts.selectionTouched === false ? [] : [...this.sel.objects];
    // The faces already bent before the edit (a torus's on an oval footprint): left as they are -- only a face this
    // edit bends, or a bent face it makes, is split (below).
    const bentBefore = new Map<string, { faces: Set<number>; count: number }>();
    if (!opts.shapeKept) for (const id of selBefore) {
      const o = this.objectById(id);
      if (o) bentBefore.set(id, { faces: new Set(objectFaces(o).filter((f) => isBent(o.mesh, f))), count: o.mesh.faces.length });
    }
    if (change() === false) {
      // A run again with settings the tool refuses: the geometry is where the tool started; the step kept so.
      if (this.rerun) { this.redraw(); if (this.rerun === 'amend') this.deps.onEdit(label, true); }
      return;
    }
    this.editCount++;
    // Any other edit ends the last tool's adjusting (its panel goes): only its own runs keep it.
    if (!this.rerun && !this.parametricRunning && this.lastOp) { this.lastOp = null; this.drawToolPanel(); }
    if (!opts.shapeKept) this.twinIndex = null;                 // the shape may have changed: its twins read again
    // A face the edit left bent (a corner off its plane) split into triangles, its fold a real edge -- every tool, every
    // move (the Forge's owner (crispy, OT.R112), 2026-11-19: "it is like an edge but it is invisible. Please fix on all the tools"); a selected face
    // split selects its triangles.
    // Not after Bake Subdivision (`keepBent`): its quads are the grid's cells, bent as the grid was, each drawn along the
    // grid's own diagonal (`bakeDisplacements`) -- kept quads (the Forge's owner (crispy, OT.R112), 2026-12-06: "I want it to look like it does with
    // the levels, i.e should keep the quads").
    if (!opts.shapeKept && !opts.keepBent) {
      for (const id of new Set([...selBefore, ...this.sel.objects])) {
        const o = this.objectById(id);
        if (!o) continue;
        const was = bentBefore.get(id);
        if (!was) continue;                                    // made by this edit (Create's torus): as it was made
        const split = splitBentFaces(o.mesh, objectFaces(o).filter((f) => !was.faces.has(f) && isBent(o.mesh, f)));
        if (!split.size) continue;
        markReshaped(o);
        const items = this.sel.mode === 'face' ? this.sel.items.get(id) : undefined;
        if (items) for (const [f, tris] of split) if (items.delete(f)) for (const g of tris) items.add(g);
      }
    }
    if (nodesBefore) {
      // Collision editing: an object the edit touched (selected before or after it, or made by it) is its node's hull
      // from now on; a node's object deleted leaves the node no hull of its own.
      const now = new Set(geo.objects.map((o) => o.id));
      const selNow = opts.selectionTouched === false ? [] : [...this.sel.objects];
      const touched = new Set([...selBefore, ...selNow, ...[...now].filter((id) => !nodesBefore.has(id))]);
      for (const o of geo.objects) if (touched.has(o.id)) o.manual = true;
      for (const [id, n] of nodesBefore) if (!now.has(id) && n !== undefined) geo.clearedNodes = [...new Set([...(geo.clearedNodes ?? []), n])];
      for (const [id, s] of solidsBefore ?? []) if (!now.has(id) && s !== undefined) geo.clearedSolids = [...new Set([...(geo.clearedSolids ?? []), s])];
    }
    this.edited = true;
    this.authored = true;
    this.collisionOutline = null;
    // A paint stroke (`paint`: vertex colours alone) is on screen already -- each dab wrote its colours into the drawn
    // draws as it went (`vertexSlots`) -- and changes no shape and no collision: the world is not compiled and built
    // again, nor the hull, which froze the page a moment at every release (the Forge's owner (OT.R112), 2026-12-04: "everytime I paint I
    // get little freezes after I release the mouse"). With a quick hide out, the draws the save and Play read are not
    // the drawn ones: then the world is compiled again as before.
    const painted = opts.paint === true && this.quickHidden.size === 0 && !!this.drawn && this.sources.size > 0;   // its colours drawn live
    if (!painted) this.redraw();
    if (this.rerun === 'quiet') return;                         // a live run again: nothing kept until the release
    if (!painted) this.buildSoon();
    this.deps.onEdit(label, this.rerun === 'amend');
  }

  /**
   * The geometry as it stands, for the page's history (bug 20): a copy, with the map it was made over; null before the
   * map was ever opened here (the map's own geometry, untouched).
   */
  snapshot(): GeometrySnapshot | null {
    const geo = this.drawGeometry;
    if (!geo || !this.forMap) return null;
    // Frozen against the step before it (`./snapshot`, 2026-12-05: undo fast and light): what an edit left the same --
    // most of the map, on most edits -- is the step before's own chunks and faces, so a step costs what changed.
    const prev = this.lastSnap && this.lastSnap.map === this.forMap ? this.lastSnap : null;
    const snap: GeometrySnapshot = {
      map: this.forMap, geo: freezeGeometry(geo, prev?.geo ?? null), edited: this.edited, authored: this.authored,
      hull: this.hullGeo ? freezeGeometry(this.hullGeo, prev?.hull ?? null) : null,
    };
    this.lastSnap = snap;
    this.lastSnapAt = this.editCount;
    return snap;
  }
  /** The last step taken (`snapshot`) or put back (`restoreSnapshot`), and the edit count it stands at. */
  private lastSnap: GeometrySnapshot | null = null;
  private lastSnapAt = -1;

  /**
   * Bug 1 (the Forge's owner (crispy, OT.R112), 2026-11-16: "Edits aren't saved"): the geometry as a layout saves it (`./geometryFile`) -- the drawn
   * layer, the collision layer when it was edited, and the texture names its faces wear (the page keeps which of them it
   * lent from other maps) -- or null when no edit of a person's made it (the base's own; a blank base's floor untouched).
   */
  savedGeometry(): { geo: WorldGeometry; hull: WorldGeometry | null; textures: string[] } | null {
    const geo = this.drawGeometry;
    if (!geo || !this.authored) return null;
    const textures = new Set<string>();
    for (const w of [geo, this.hullGeo]) for (const o of w?.objects ?? []) for (const s of o.mesh.styles) if (s.style.textureName) textures.add(s.style.textureName);
    return { geo, hull: this.hullGeo, textures: [...textures] };
  }

  /**
   * Bug 1: a saved geometry (`./geometryFile` `decodeGeometry`) put back over the base as it opens (its layout's
   * `geometry`): the base's geometry read afresh for what a file never holds -- the hull as read, the world's mesh as
   * read, the owners' nodes -- then the saved objects stood in its place, as an undo puts a step back (`restoreSnapshot`).
   * It is then the geometry the walk, Play and every mode draw.
   */
  restoreSaved(saved: { geo: SavedWorld; hull: SavedWorld | null }): boolean {
    const map = this.deps.map();
    if (!map) return false;
    this.open(map);
    const fresh = this.geo;
    if (!fresh) return false;
    const world = (w: SavedWorld): WorldGeometry => ({
      objects: w.objects, collision: w.collision ? fresh.collision : null, ownerNodes: fresh.ownerNodes,
      ...(w.original && fresh.original ? { original: fresh.original } : {}),
      ...(w.clearedNodes ? { clearedNodes: w.clearedNodes } : {}), ...(w.clearedSolids ? { clearedSolids: w.clearedSolids } : {}),
    });
    this.restoreSnapshot({ map, geo: freezeGeometry(world(saved.geo), null), edited: true, authored: true, hull: saved.hull ? freezeGeometry(world(saved.hull), null) : null });
    return true;
  }

  /**
   * An undo or a redo (bug 20): the geometry put back as `s` kept it, in any mode -- null, the base map's own as it was
   * read. A snapshot of another map than the base's now is left alone (the base changed under it).
   */
  /** The selection as a step keeps it (the mode, then each object's items in order); null before the map is opened here. */
  selectionState(): GeometrySelectionState | null {
    if (!this.geo) return null;
    return { mode: this.sel.mode, objects: [...this.sel.objects], items: [...this.sel.items].map(([id, set]) => [id, [...set]]) };
  }

  /** A step's selection put back (an undo or a redo): its mode, and what of it still stands. */
  setSelectionState(s: GeometrySelectionState | null): void {
    if (!this.geo) return;
    const sel = emptySelection(s?.mode ?? this.sel.mode);
    for (const id of s?.objects ?? []) if (this.objectById(id)) sel.objects.add(id);
    for (const [id, items] of s?.items ?? []) if (sel.objects.has(id)) sel.items.set(id, new Set(items));
    this.sel = sel;
    this.drawSelection();
  }

  restoreSnapshot(s: GeometrySnapshot | null): void {
    this.lastSnap = s;                                         // the state now: a paint's step after it builds on it
    this.lastSnapAt = this.editCount;
    this.previewObjectTransform('position', null);             // an undo mid field drag: the drag's preview let go first
    if (!this.rerun) { this.lastOp = null; this.drawToolPanel(); }   // an undo or redo: the last tool's adjusting over
    const map = this.deps.map();
    // An undo or a redo leaves the layer and the brush as they are (the Forge's owner (crispy, OT.R112), 2026-11-15: "every stroke is ctrl z"):
    // undoing the first collision edit stays on the Collision layer, painting, its hull as Build makes it from the step's
    // drawn geometry (no collision edits yet).
    const onCollision = this.collisionOn, brush = this.tool;
    this.collisionOutline = null;
    // The selection let go before the step's geometry is drawn: it may name faces or points the step does not have (an
    // undo of a tool that made faces and selected them), and drawing it would read past them.
    this.sel = emptySelection(this.sel.mode);
    if (this.knifeOn) { this.knifePts = []; this.drawKnife(); }
    if (this.lineTool) { this.line = null; this.lineCache = null; this.drawLineTool(); }
    if (!s) {
      if (!this.forMap || this.forMap !== map) return;
      if (this.drawn) this.deps.onViewSwap(null);
      this.open(this.forMap);                                  // the map's geometry as read (a blank base: its floor again)
      if (this.quickHidden.size) this.redrawWorld();           // the quick hide's still out: the editor's own view stays
      else if (!this.edited) this.deps.baseWorldShown(true);
      if (onCollision) this.setCollision(true, true);
    } else {
      if (s.map !== map) return;
      if (this.forMap !== s.map) this.open(s.map);
      const draw = thawGeometry(s.geo), stepHull = s.hull ? thawGeometry(s.hull) : null;
      const hull = this.collisionOn ? stepHull ?? hullGeometryOf(draw, null) : stepHull;
      if (this.collisionOn && hull) { this.drawGeo = draw; this.geo = this.hullGeo = hull; }
      else { if (this.collisionOn) this.leaveCollision(); this.geo = draw; this.hullGeo = stepHull; }
      this.edited = true;
      this.authored = s.authored ?? s.edited;
      this.redrawWorld();
      this.buildSoon();
    }
    if (this.collisionOn && brush !== this.tool) this.setTool(brush);
    this.sel = emptySelection(this.sel.mode);
    this.drawEdges();
    this.drawSelection();
  }

  /**
   * Collision editing on or off (`./hullGeometry`): on, the tools work on the hull as objects -- a node's polygons an
   * object, made from what Build would make of the drawn geometry now, with the objects already edited kept -- drawn in
   * the walk's colours over the world; off, on the drawn geometry again. The selection starts afresh either way.
   */
  /** Each mesh's selection as it was last left (the drawn geometry's, the collision's), for a layer turned back to it. */
  private keptSelections = new WeakMap<WorldGeometry, Selection>();

  /**
   * The selection kept for the mesh now edited (`keptSelections`), its objects that are gone dropped, in `mode` (the
   * selection mode chosen meanwhile, as a mode change converts it); empty with none kept.
   */
  private selectionKeptFor(mode: SelectMode): Selection {
    const kept = this.geo ? this.keptSelections.get(this.geo) : undefined;
    if (!kept || !this.geo) return emptySelection(mode);
    const live = emptySelection(kept.mode);
    for (const id of kept.objects) {
      if (!this.objectById(id)) continue;
      live.objects.add(id);
      const items = kept.items.get(id);
      if (items) live.items.set(id, new Set(items));
    }
    return live.mode === mode ? live : convertSelection(this.geo, live, mode);
  }

  setCollision(on: boolean, quiet = false): void {
    if (on === this.collisionOn || !this.geo || !this.active) return;
    this.keptSelections.set(this.geo, this.sel);
    this.previewObjectTransform('position', null);
    this.collisionOutline = null;
    if (on) {
      const hull = hullGeometryOf(this.geo, this.hullGeo);
      if (!hull) { this.deps.say('This base has no collision to edit', true); return; }
      this.drawGeo = this.geo;
      this.geo = this.hullGeo = hull;
      this.collisionOn = true;
    } else {
      this.hullGeo = this.geo;
      this.geo = this.drawGeo;
      this.drawGeo = null;
      this.collisionOn = false;
    }
    if (this.sampling) this.setTool('select');
    // Each mesh's own selection kept across the turn (the Forge's owner (OT.R112), 2026-12-01: "it should not lose my selection or reset,
    // it should maintain the selection state across layer changes"): the collision's and the drawn geometry's are
    // different meshes, so each comes back as it was left.
    this.sel = this.selectionKeptFor(this.sel.mode);
    this.focus = null;
    this.trisCache.clear();
    this.cageCache.clear();
    this.hoverKey = '';
    if (this.geo) this.index = this.buildIndex(this.geo);
    this.collisionUi();
    this.drawHull();
    this.drawEdges();
    this.drawSelection();
    if (!quiet) this.deps.say(on ? 'Collision layer: every tool edits the collision; click a type to paint it' : 'Geometry layer');
  }

  /**
   * The Layer tabs' turn: the drawn geometry, the collision (`setCollision`), or the Texture layer -- the drawn geometry,
   * painted, not edited (`textureOn`). The selection is kept across every turn (the Forge's owner (OT.R112), 2026-12-01): the Texture and
   * Vertex Paint layers work on the drawn mesh's own; the Collision layer's mesh has its own, kept as it was left.
   */
  setLayer(v: GeoLayer): void {
    if (!this.geo || !this.active) return;
    const wasTool = this.textureOn || this.vertexOn || this.sculptOn;
    // A layer turned: the Geometry layer's tools left, Select its default.
    if (this.sculptOn) this.setDisplacementTool(false);
    if (this.textureOn || this.vertexOn) this.setPaintLayerTool(null, true);
    if (this.tool !== 'select') this.setTool('select');
    if (v === 'collision') { this.setCollision(true); this.collisionUi(); this.deps.onLayer?.(); return; }
    if (this.collisionOn) this.setCollision(false);
    else if (wasTool) this.deps.say('Geometry layer');
    this.collisionUi();
    this.drawBar();
    this.deps.onLayer?.();
  }

  /**
   * The Texture or Vertex Paint tool on (its tab lit, its panel shown, Select its mode), or neither (null: Select again).
   * The selection kept (the owner, 2026-12-01): both paint the drawn mesh's own faces, the selection what Apply lays on
   * and the brush's bounds. On the Geometry layer alone.
   */
  private setPaintLayerTool(which: 'texture' | 'vertex' | null, quiet = false): void {
    const now = this.textureOn ? 'texture' : this.vertexOn ? 'vertex' : null;
    if (which === now) return;
    if (which && (this.collisionOn || !this.geo || !this.active)) return;
    if (which) {
      if (this.sculptOn) this.setDisplacementTool(false);
      if (this.blockOn) this.setBlockOn(false);
      if (this.knifeOn) this.setKnife(false);
      if (this.lineTool) this.setLineTool(null);
    }
    // Select the default inside them, with no Select button of their own (the Forge's owner (crispy, OT.R112), 2026-12-06: "we should not switch
    // to the paint mode right away, instead it should stay in a default select mode, but there is no select button in
    // the tool mode area"): Paint or Sample pressed (or pressed again, or Esc) and back to Select; the toolbar's Select
    // leaves the tool.
    this.endStroke();
    if (now === 'texture') this.textureOn = false;
    if (now === 'vertex') this.setVertexOn(false);
    if (which === 'texture') this.textureOn = true;
    if (which === 'vertex') this.setVertexOn(true);
    this.tool = 'select';
    this.hoverKey = '';
    this.drawSelection();
    this.collisionUi();
    this.drawBar();
    if (!quiet && which === 'texture') this.deps.say(`Texture: select faces and Apply to lay ${this.textureName ?? 'the texture (choose one first: its button, or the asset browser)'}, or Paint them; Select on the toolbar leaves`);
    else if (!quiet && which === 'vertex') this.deps.say(`Vertex Paint: ${this.vertexViewWords()}; select and Apply, or Paint; Select on the toolbar leaves`);
    this.deps.onLayer?.();
  }

  /** A Tool Properties row of the paint tools' panels: its name, then its controls (a div: a label would press its first button). */
  private panelRow(label: string, note: string, kid: HTMLElement): HTMLElement {
    const doc = this.deps.doc;
    const r = doc.createElement('div');
    r.className = 'fx-tool-popup-row fx-shape-setting';
    if (note) r.title = note;
    const word = doc.createElement('span');
    word.textContent = label;
    const wrap = doc.createElement('span');
    wrap.className = 'fx-shape-num';
    wrap.append(kid);
    r.append(word, wrap);
    return r;
  }

  /** The Texture tool's Tool Properties panel: its Select / Paint / Sample / Apply (`paintBar`), then `rows`. */
  private texturePanelUi(rows: [string, string, HTMLElement][]): void {
    const doc = this.deps.doc;
    const panel = doc.createElement('div');
    panel.className = 'fx-ai-legend fx-create-panel fx-texture-panel fx-brush-panel';
    panel.dataset['toolName'] = 'Texture';                     // the Tool Properties heading's name (`../toolSettingsDock`)
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Texture');
    panel.hidden = true;
    const slot = doc.createElement('span');
    slot.className = 'fx-paint-slot';
    panel.append(this.panelRow('Mode', 'Select is the default: Paint faces, or Sample a texture (pressed again, or Esc, back to Select); Apply lays it on the selection', slot), ...rows.map(([l, n, k]) => this.panelRow(l, n, k)));
    // First in Tool Properties, over Modify Texture's rows (the Forge's owner (crispy, OT.R112), 2026-12-06: "move the mode/active texture, and the
    // rest of these rows above the align row. it should be first in the tool properties").
    (this.deps.settingsHost?.() ?? this.deps.statusHost).prepend(panel);
    this.texturePanel = panel;
    this.texturePaintSlot = slot;
  }

  /** The Vertex Paint tool's rows in its brush's panel, after its heading: its Select / Paint / Sample / Apply, then `rows`. */
  private vertexPanelRows(rows: [string, string, HTMLElement][]): void {
    const panel = this.vertexPanel;
    if (!panel) return;
    const slot = this.deps.doc.createElement('span');
    slot.className = 'fx-paint-slot';
    const kids = [this.panelRow('Mode', 'Select is the default: Paint vertices, or Sample a colour (pressed again, or Esc, back to Select); Apply lays it on the selection', slot), ...rows.map(([l, n, k]) => this.panelRow(l, n, k))];
    panel.prepend(...kids);                                    // first: the panel has no title row (2026-12-06)
    this.vertexPaintSlot = slot;
  }

  /** The Texture layer on (Geometry mode's): the geometry is painted, not edited, here. */
  isTexturing(): boolean { return this.active && this.textureOn; }
  /** The Vertex Paint layer on (Geometry mode's): the vertex colours are painted, the geometry not edited, here. */
  isVertexPainting(): boolean { return this.active && this.vertexOn; }
  /** The Displacement layer on (Geometry mode's): displacements made and sculpted here. */
  isSculpting(): boolean { return this.active && this.sculptOn; }

  /**
   * A texture chosen from the asset browser (a tile, or the Texture button's mini browser): the active texture -- what
   * Paint and Apply lay -- the mode left as it is.
   */
  pickTexture(name: string): void {
    this.setTexture(name);
    if (!this.textureOn) return;
    this.hoverKey = '';
    this.drawHover();
    // A click on a tile lays it on the selection, as Apply does (the Forge's owner (OT.R112), 2026-12-01: "we already hover show it, so clicking
    // to apply makes sense"): the hover's preview made real, one undo step. Painting, or nothing selected, it is only chosen.
    if (!this.paintOn && !this.vertexOn && !this.collisionOn && this.selectedFaceSets().length) {
      this.texturing('apply');
      this.deps.say(`Applied ${name} to the selection (Ctrl+Z undoes it)`);
      return;
    }
    this.deps.say(this.paintOn ? `Painting ${name}` : `Texture: ${name} (select faces and click a texture to lay it; Paint lays it as you click)`);
  }

  /**
   * The faces one dab at face `f` of `o` covers: the selection mode's (the Forge's owner (crispy, OT.R112), 2026-11-16: no Scope row, "too
   * complicated") -- Object mode the whole object, any other the face under the brush.
   */
  private scopeFaces(o: GeoObject, f: number): number[] {
    return this.sel.mode === 'object' ? objectFaces(o) : [f];
  }

  /** The sampler's cursor and hover: the Sample mode, or Shift held while painting. */
  // None on the Displacement layer (the Forge's owner (crispy, OT.R112), 2026-12-05: "remove the sample tool"): Shift there lowers.
  private get sampleNow(): boolean { return this.active && !this.sculptOn && (this.sampling || (this.shiftHeld && this.paintOn)); }
  private setShiftHeld(on: boolean): void {
    if (on === this.shiftHeld) return;
    this.shiftHeld = on;
    if (this.knifeOn) { this.knifeHover = this.knifeAt(this.pointer); this.drawKnife(); }   // Shift: the aligned places only
    if (!this.paintOn || !this.active) return;
    this.paintUi();
    this.hoverKey = '';
    this.drawHover();
  }

  /** Texture `name` for the brush's previews, made once. */
  private brushTexture(name: string): DataTexture | null {
    const had = this.brushTextures.get(name);
    if (had) return had;
    const rgba = this.forMap?.textures[name];
    if (!rgba) return null;
    const t = new DataTexture(new Uint8Array(rgba.data.buffer, rgba.data.byteOffset, rgba.data.length), rgba.width, rgba.height, RGBAFormat);
    t.wrapS = t.wrapT = RepeatWrapping;                        // as the world's draw: the uvs run past one repeat
    t.flipY = false;                                           // the decoder's row 0 is V = 0, as the world uploads it
    t.needsUpdate = true;
    this.brushTextures.set(name, t);
    return t;
  }

  /**
   * Faces of `o` drawn textured with `name`: their own uvs (a stroke's, already laid), or -- `asLaid` -- as Apply would
   * lay it (kept where the old one lay: the same texel mapping over the new texture's size), for the hover.
   */
  private texturedFaces(o: GeoObject, faces: readonly number[], name: string, asLaid: boolean, opacity = 1): Mesh | null {
    const map = this.brushTexture(name);
    if (!map) return null;
    const m = o.mesh;
    const to = this.size(name);
    const pos: number[] = [], uv: number[] = [];
    for (const f of faces) {
      const face = m.faces[f];
      if (!face || face.disp) continue;                        // a displacement shows at the stroke's end
      const ps = facePoints(m, f);
      const from = asLaid ? this.size(m.styles[face.style]?.style.textureName ?? null) : null;
      const kx = from && to ? from[0] / to[0] : 1, ky = from && to ? from[1] / to[1] : 1;
      for (const t of triangulate(ps)) for (const i of t) {
        pos.push(...ps[i]!);
        const c = face.corners[i]!;
        uv.push((m.cUv[c * 2] ?? 0) * kx, (m.cUv[c * 2 + 1] ?? 0) * ky);
      }
    }
    if (!pos.length) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    g.setAttribute('uv', new BufferAttribute(Float32Array.from(uv), 2));
    const mesh = new Mesh(g, new MeshBasicMaterial({ map, transparent: opacity < 1, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: 2 }));
    mesh.renderOrder = 11;
    return mesh;
  }

  /** Collision editing ended without a word (a new base, an undo past it): the hull objects kept for the next time. */
  private leaveCollision(): void {
    if (this.collisionOn) {
      this.hullGeo = this.geo; this.geo = this.drawGeo; this.drawGeo = null; this.collisionOn = false;
      this.sel = emptySelection(this.sel.mode);
      if (this.geo) this.index = this.buildIndex(this.geo);
    }
    if (!this.forMap) this.hullGeo = null;
    this.collisionUi();
    this.drawHull();
  }

  /** The toolbar for the mode: Surface for collision, Texture and Displace for the drawn geometry. */
  private collisionUi(): void {
    if (this.layerSel) {
      this.layerSel.value = this.collisionOn ? 'collision' : 'geometry';
      if (this.layerTwin) this.layerTwin.value = this.layerSel.value;
    }
    this.layerGroup?.classList.toggle('is-collision', this.collisionOn);
    if (this.surfaceGroup) this.surfaceGroup.hidden = !this.collisionOn;
    if (this.surfaceValueGroup) this.surfaceValueGroup.hidden = !this.collisionOn;
    if (!this.collisionOn && !this.shapeLocked && this.tool !== 'select') { this.endStroke(); this.tool = 'select'; }
    // The Tool section on every layer: Select and Block on the Geometry layer; Paint, Sample and Apply too on the
    // Collision layer; Select, Paint, Sample and Apply on the Texture layer (it makes no shape).
    if (this.shapeLocked && this.blockOn) this.setBlockOn(false);
    if (this.toolBar) {
      // The Geometry layer: Select, Create, Texture, Vertex Paint, Sculpt (the paint tools' Paint, Sample and Apply in
      // their own panels); the Collision layer: Select, Paint, Sample, Apply, Create, Sculpt -- no Texture or Vertex Paint
      // (the Forge's owner (crispy, OT.R112), 2026-12-07: "in surface layer, add sculpting tool, but remove the texture and vertex paint tools").
      for (const k of ['paint', 'sample', 'apply']) this.toolBar.setShown(k, this.collisionOn);
      this.toolBar.setShown('block', true);
      this.toolBar.setShown('displacement', true);
      for (const k of ['texture', 'vertexpaint']) this.toolBar.setShown(k, !this.collisionOn);
    }
    this.paintUi();
    // The Texture section the Texture layer's (the Geometry layer edits shape alone; a tile dropped still textures);
    // Create, Edit and Displace never on it -- the geometry is not edited there.
    if (this.texturePanel) this.texturePanel.hidden = !(this.active && this.textureOn && !this.collisionOn);
    // The one Select / Paint / Sample / Apply, in the panel of the paint tool on.
    const slot = this.textureOn ? this.texturePaintSlot : this.vertexOn ? this.vertexPaintSlot : null;
    if (slot && this.paintBar && this.paintBar.row.parentElement !== slot) slot.append(this.paintBar.row);
    // The Sculpt tool has no Mode row: its Sculpt Brush buttons are its Paint (`pickSculptMode`).
    if (this.paintBar) this.paintBar.row.hidden = this.sculptOn && !this.textureOn && !this.vertexOn;
    // The Displacement tool's Paint alone: no Sample, and no Apply (its Displace button makes them).
    for (const k of ['sample', 'apply']) this.paintBar?.setShown(k, !this.sculptOn);
    // Its Paint called Sculpt there (the Forge's owner (crispy, OT.R112), 2026-12-06: "in displacment, call the button Sculpt instead of paint").
    const paintTab = this.paintBar?.tabOf('paint');
    const paintWord = this.sculptOn ? 'Sculpt' : 'Paint';
    if (paintTab && paintTab.textContent !== paintWord) {
      this.paintBar?.setLabel('paint', paintWord);             // its word alone: the picture kept
      paintTab.title = this.sculptOn ? 'Sculpt: click or drag over displacements to shape them with the brush; pressed again (or Esc), back to Select' : this.paintTitle;
    }
    this.vertexUi();
    this.sculptUi();
    if (this.editGroup) this.editGroup.hidden = this.editCommandsOff;
    if (this.selectGroup) this.selectGroup.hidden = this.editCommandsOff;
    if (this.modeTwinsGroup) this.modeTwinsGroup.hidden = this.selectToolOff;
    if (this.sculptPaletteGroup) this.sculptPaletteGroup.hidden = !(this.active && this.sculptOn);
    if (this.sculptActionsPaletteGroup) this.sculptActionsPaletteGroup.hidden = !(this.active && this.sculptOn);
    if (this.paintPaletteGroup) this.paintPaletteGroup.hidden = !(this.active && !this.collisionOn && (this.textureOn || this.vertexOn));
    this.applyWorldShown();
  }

  /**
   * The hull objects as the page's one collision view draws them (`../hull`; the Forge's owner (crispy, OT.R112), 2026-11-15: "there should not be
   * two different ways to see collision"): each shown face a polygon with its words, null while collision editing is off.
   * A face a prop's (`isProp` of its owner's path, the disc's owners: the drawn geometry's hull as read) its edges alone
   * (`outline`), and none while View > Props is off (the owner, 2026-11-27: "also outline map props in the collision
   * layer, also if we turn props off in the collision layer, don't show the props collision").
   */
  collisionPolys(isProp: ((path: string) => boolean) | null = null): HullViewPoly[] | null {
    if (!this.collisionOn || !this.geo) return null;
    const owners = this.drawGeo?.collision?.owners ?? [];
    const propOwner = owners.map((o) => !!isProp?.(o.path));
    const out: HullViewPoly[] = [];
    for (const o of this.geo.objects) {
      if (this.isHidden(o)) continue;
      const words = wordsOf(o, null);
      for (const f of liveFaces(o.mesh)) {
        const owner = o.mesh.faces[f]!.owner;
        const prop = owner !== undefined && owner >= 0 && !!propOwner[owner];
        if (prop && !this.showProps) continue;
        const w = words(f);
        out.push({ points: facePoints(o.mesh, f).flat(), ditype: w[0], material: w[1], cameratype: w[2], region: w[3], appflags: w[4], inside: (w[4] >> 3) & 1, reverbZone: (w[4] >> 4) & 1, slideKind: slideKindOfFlags(w[4]), ...(prop ? { outline: true } : {}) });
      }
    }
    return out;
  }

  /** The hull objects changed (or collision editing turned): the page draws its collision view again. */
  private drawHull(): void { this.deps.onCollisionView?.(this.collisionOn); }

  private typeLabel(t: CollisionType): string { return (COLLISION_TYPES.find((x) => x.type === t)?.label ?? t).toLowerCase(); }

  /* ---------- the Collision section's Property: what Paint, Sample and Apply set ---------- */

  /** The Property list (`HULL_COLOUR_BY`), first in the Collision section: choosing one changes the tabs beside it. */
  private propertyUi(): HTMLElement {
    const doc = this.deps.doc;
    const wrap = doc.createElement('label');
    wrap.className = 'fx-geo-prop';
    wrap.title = 'Property: what Paint, Sample and Apply set, and what the collision view is coloured by';
    const sel = doc.createElement('select');
    sel.className = 'fx-select fx-geo-prop-select';
    sel.setAttribute('aria-label', 'Property');
    for (const c of HULL_COLOUR_BY) {
      const o = doc.createElement('option');
      o.value = c.by;
      o.textContent = c.label;
      o.title = c.note;
      sel.append(o);
    }
    sel.value = this.surfaceProp;
    sel.addEventListener('change', () => { this.setSurfaceProperty(sel.value as HullColourBy); sel.blur(); });
    this.propSel = sel;
    // No "Property" word before it (the Forge's owner (OT.R112), 2026-12-03: "remove the property text here"): the section's caption and
    // the list's own value say it; its aria-label names it.
    wrap.append(sel);
    return wrap;
  }

  /** Each property's value tabs (Area, Reverb zone, Camera) and the Material list, all hidden but the chosen one's. */
  private propertyRows(): HTMLElement[] {
    const doc = this.deps.doc;
    const tabsRow = (by: 'indoors' | 'reverb' | 'camera' | 'slide', aria: string): HTMLElement => {
      const row = doc.createElement('div');
      row.className = 'fx-asset-tabs fx-geo-layer-tabs';
      row.setAttribute('role', 'tablist');
      row.setAttribute('aria-label', aria);
      for (const v of HULL_PROPERTY_VALUES[by]) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'fx-asset-tab';
        b.setAttribute('role', 'tab');
        b.title = `${v.label}${v.note ? `: ${v.note}` : ''} (Paint lays it as you click; Apply on the selection)`;
        b.dataset['value'] = String(v.value);
        const sw = doc.createElement('span');
        sw.className = 'fx-type-swatch';
        sw.style.background = hexOf(v.colour);
        const w = doc.createElement('span');
        w.textContent = v.label;
        b.append(sw, w);
        b.addEventListener('click', () => { this.pickBrush(by, v.value); b.blur(); });
        this.valueTabs.push({ by, value: v.value, b });
        row.append(b);
      }
      row.hidden = true;
      this.propRows.set(by, row);
      return row;
    };
    // Material: a list (the table's 46), its colour beside it.
    const mat = doc.createElement('div');
    mat.className = 'fx-geo-material';
    mat.hidden = true;
    const sw = doc.createElement('span');
    sw.className = 'fx-type-swatch';
    const sel = doc.createElement('select');
    sel.className = 'fx-select';
    sel.setAttribute('aria-label', 'Material to paint');
    sel.title = 'The material Paint and Apply lay: footsteps, bullet marks and how far shots go through';
    for (let i = 0; i < MATERIAL_COUNT; i++) {
      const o = doc.createElement('option');
      o.value = String(i);
      o.textContent = materialLabel(i);
      sel.append(o);
    }
    sel.addEventListener('change', () => { this.pickBrush('material', Number(sel.value)); sel.blur(); });
    this.materialSel = sel;
    this.materialSwatch = sw;
    mat.append(sw, sel);
    this.propRows.set('material', mat);
    return [tabsRow('indoors', 'Area'), tabsRow('reverb', 'Reverb zone'), mat, tabsRow('camera', 'Camera'), tabsRow('slide', 'Slide')];
  }

  /** The Property chosen (the Collision section's list, or the legend's): its tabs shown, the view coloured by it. */
  surfaceProperty(): HullColourBy { return this.surfaceProp; }
  setSurfaceProperty(by: HullColourBy, quiet = false): void {
    if (by === this.surfaceProp) return;
    this.surfaceProp = by;
    this.hoverKey = '';
    this.paintUi();
    this.drawHover();
    if (quiet) return;
    this.deps.onSurfaceProperty?.(by);
    if (this.collisionOn) this.deps.say(`Property: ${HULL_COLOUR_BY.find((c) => c.by === by)?.label ?? by} -- ${this.brushLabel()} (Paint lays it as you click; Apply on the selection)`);
  }

  /** A value tab clicked (or a material chosen): the brush for that property, what Paint and Apply lay. */
  private pickBrush(by: 'indoors' | 'reverb' | 'camera' | 'material' | 'slide', value: boolean | number): void {
    if (by === 'indoors') this.brush.inside = value === true;
    else if (by === 'slide') this.brush.slide = Number(value) & 7;
    else if (by === 'reverb') this.brush.reverbZone = value === 1 ? 1 : 0;
    else if (by === 'camera') this.brush.cameraThrough = value === true;
    else this.brush.material = Number(value) & 0xff;
    this.hoverKey = '';
    this.paintUi();
    this.drawHover();
    this.deps.say(`${HULL_COLOUR_BY.find((c) => c.by === by)?.label}: ${this.brushLabel()}${this.paintOn ? '' : ' (Apply lays it on the selection; Paint lays it as you click)'}`);
  }

  /** The brush's change for a property other than Type. */
  private brushChange(): SurfaceChange {
    switch (this.surfaceProp) {
      case 'indoors': return { inside: this.brush.inside };
      case 'reverb': return { reverbZone: this.brush.reverbZone };
      case 'material': return { material: this.brush.material };
      case 'camera': return { cameraThrough: this.brush.cameraThrough };
      case 'slide': return { slide: this.brush.slide };
      default: return {};
    }
  }
  /** A face's words as the brush makes them: the type (and climb flag), or the chosen property alone. */
  private brushWords(s: Surface): Surface {
    return this.surfaceProp === 'type' ? withCollisionType(s, this.collisionType, this.climbFlag) : withSurfaceChange(s, this.brushChange());
  }
  /** A face's chosen property in words (the cursor's tip). */
  private propWords(s: Surface): string {
    const f = surfaceFieldsOf(s);
    switch (this.surfaceProp) {
      case 'indoors': return HULL_PROPERTY_VALUES.indoors[f.inside ? 1 : 0].label;
      case 'reverb': return HULL_PROPERTY_VALUES.reverb[f.reverbZone].label;
      case 'material': return materialName(f.material, this.deps.defaultMaterial?.());
      case 'camera': return HULL_PROPERTY_VALUES.camera[f.cameraThrough ? 1 : 0].label;
      case 'slide': return slideValueOf(f.slide).label;
      default: return this.typeWords(s);
    }
  }
  /** What the brush lays, in words. */
  private brushLabel(): string {
    switch (this.surfaceProp) {
      case 'indoors': return HULL_PROPERTY_VALUES.indoors[this.brush.inside ? 1 : 0].label;
      case 'reverb': return HULL_PROPERTY_VALUES.reverb[this.brush.reverbZone].label;
      case 'material': return materialName(this.brush.material, this.deps.defaultMaterial?.());
      case 'camera': return HULL_PROPERTY_VALUES.camera[this.brush.cameraThrough ? 1 : 0].label;
      case 'slide': return slideValueOf(this.brush.slide).label;
      default: return `${this.typeLabel(this.collisionType)}${this.collisionType === 'climbable' ? ` ${this.climbFlag}` : ''}`;
    }
  }
  /** The brush's colour: its value's in the view. */
  private brushColour(): number {
    switch (this.surfaceProp) {
      case 'indoors': return HULL_PROPERTY_VALUES.indoors[this.brush.inside ? 1 : 0].colour;
      case 'reverb': return HULL_PROPERTY_VALUES.reverb[this.brush.reverbZone].colour;
      case 'material': return materialColour(this.brush.material);
      case 'camera': return HULL_PROPERTY_VALUES.camera[this.brush.cameraThrough ? 1 : 0].colour;
      case 'slide': return slideValueOf(this.brush.slide).colour;
      default: return TYPE_COLOURS[this.collisionType];
    }
  }
  /** Sample on the Collision layer: the face's value of the chosen property as the brush. */
  private sampleProperty(s: Surface): void {
    const f = surfaceFieldsOf(s);
    switch (this.surfaceProp) {
      case 'indoors': this.brush.inside = f.inside; break;
      case 'reverb': this.brush.reverbZone = f.reverbZone; break;
      case 'material': this.brush.material = f.material; break;
      case 'camera': this.brush.cameraThrough = f.cameraThrough; break;
      case 'slide': this.brush.slide = slideValueOf(f.slide).value; break;
      default: {
        const t = collisionTypeOf(s);
        if (t === 'climbable') this.climbFlag = climbFlagOf(s);
        this.collisionType = t;
      }
    }
  }

  /** A type's tab clicked (or a climb flag chosen): the active type, what Paint and Apply lay; the mode left as it is. */
  private pickType(t: CollisionType): void {
    this.collisionType = t;
    this.paintUi();
    this.hoverKey = '';
    this.drawHover();
    this.deps.say(`Collision type: ${this.typeLabel(t)}${t === 'climbable' ? `, flag ${this.climbFlag}` : ''}${this.paintOn ? '' : ' (Apply lays it on the selection; Paint lays it as you click)'}`);
  }

  /** The paint tool's mode (`../paintTools`): Paint and Sample on the Collision and Texture layers alone. */
  private setTool(t: PaintTool): void {
    if (this.blockOn) { this.blockOn = false; this.blockCancel(); }   // Select, Paint or Sample chosen: Block off
    if (this.poly) this.polyCancel();                               // and a polygon half-drawn
    if (!this.collisionOn && !this.shapeLocked) t = 'select';
    if (t === 'sample' && this.sculptOn) t = 'select';               // the Displacement layer has no Sample
    if (t === this.tool) { this.paintUi(); this.drawBar(); return; }   // Select again after Create: the select modes back
    this.endStroke();
    if (t === 'sample') this.toolBeforeSample = this.tool === 'paint' ? 'paint' : 'select';
    const was = this.tool;
    this.tool = t;
    // Paint and Sample: the gizmo stands aside, a click is the tool's; Select: the selection's gizmo again.
    if (t !== 'select') this.detachGizmo(); else if (was !== 'select') this.drawSelection();
    this.hoverKey = '';
    this.drawHover();
    this.paintUi();
    this.drawBar();
    if (this.sculptOn) {
      this.sculptUi();
      const where = this.sel.objects.size ? ' on the selection alone' : '';
      if (t === 'paint') this.deps.say(`Sculpt ${SCULPT_MODE_INFO[this.sbrush.mode].label.toLowerCase()}${where}: click or drag over any mesh -- its points, or a displacement's grid (radius ${this.sculptRadiusM} m, ${this.sculptLevelWords()}); Ctrl+drag smooths; Esc selects`);
      return;
    }
    if (this.vertexOn) {
      const what = this.vbrush.channel === 'alpha' ? `alpha ${this.vbrush.alpha}` : `colour ${this.vbrush.rgb.join(' ')}`;
      const where = this.sel.objects.size ? ' on the selection alone' : '';
      if (t === 'paint') this.deps.say(`Paint ${what}${where}: click or drag (radius ${this.vertexRadiusM} m); Ctrl+drag smooths; Shift+click samples; Esc selects`);
      else if (t === 'sample') this.deps.say(`Sample: click a vertex to take its ${this.vbrush.channel}; Esc selects`);
      return;
    }
    const what = this.textureOn ? this.textureName ?? 'the texture' : this.brushLabel();
    if (t === 'paint') this.deps.say(`Paint ${what}: click or drag over faces (${this.sel.mode === 'object' ? 'whole objects' : 'one face at a time'}); Shift+click samples; Esc selects`);
    else if (t === 'sample') this.deps.say(`Sample: click a face to take its ${this.textureOn ? 'texture' : this.surfaceProp === 'type' ? 'collision type' : HULL_COLOUR_BY.find((c) => c.by === this.surfaceProp)?.label.toLowerCase()}; Esc selects`);
  }

  /** Apply on the Collision layer: the active type (and climb flag) on the selected faces and their twins, one edit. */
  private applyCollisionType(): void {
    if (!this.geo) return;
    const sets = this.selectedFaceSets();
    if (!sets.length) { this.deps.say('Select faces first (Face mode), or objects, to Apply the collision type to', true); return; }
    let faces = 0;
    this.edit(this.surfaceProp === 'type' ? 'Set collision type' : `Set ${HULL_COLOUR_BY.find((c) => c.by === this.surfaceProp)?.label.toLowerCase()}`, () => {
      const twins = this.twinsOf();
      for (const { o, faces: fs } of sets) for (const f0 of fs) for (const { o: to, f } of twins(o, f0)) {
        const face = to.mesh.faces[f];
        if (!face) continue;
        const next = this.brushWords(wordsOf(to, null)(f));
        if (face.surface && face.surface.every((v, i) => v === next[i])) continue;
        face.surface = next;
        to.manual = true;
        faces++;
      }
      if (!faces) { this.deps.say(`The selection is ${this.brushLabel()} already`); return false; }
      this.deps.say(`${faces} face${faces === 1 ? '' : 's'} set ${this.brushLabel()}`);
      return true;
    }, { shapeKept: true });
  }

  /* ---------- the Inspector's Surface (the Collision layer's face properties) ---------- */

  /**
   * The selected faces' surface properties (the Forge's owner (crispy, OT.R112), 2026-11-20: the Collision layer's Surface panel, a level editor's
   * face properties; a browser adaptation, FG.R2): each field the faces share, null where they differ; how many the
   * camera's floor probe reads (`readByCamera`: their indoors, reverb zone and region heard and seen). Null off the
   * Collision layer or with nothing selected (Face mode's faces, or every face of the selected objects).
   */
  surfaceStateNow(): SurfaceStateView | null {
    if (!this.active || !this.collisionOn) return null;
    const sets = this.selectedFaceSets();
    if (!sets.length) return null;
    let count = 0, read = 0;
    let collision: string | null | undefined;
    const shared: { [K in keyof SurfaceFields]?: SurfaceFields[K] | null } = {};
    for (const { o, faces } of sets) {
      const words = wordsOf(o, null);
      for (const f of faces) {
        if (!o.mesh.faces[f]) continue;
        const s = words(f), v = surfaceFieldsOf(s);
        count++;
        if (readByCamera(s)) read++;
        const t = collisionTypeOf(s), tk = t === 'climbable' ? `climbable:${climbFlagOf(s)}` : t;
        collision = collision === undefined ? tk : collision === tk ? collision : null;
        for (const k of Object.keys(v) as (keyof SurfaceFields)[]) {
          const had = shared[k];
          (shared as Record<string, unknown>)[k] = had === undefined ? v[k] : had === v[k] ? had : null;
        }
      }
    }
    if (!count) return null;
    return {
      count, read, collision: collision ?? null, material: shared.material ?? null, inside: shared.inside ?? null, reverbZone: shared.reverbZone ?? null,
      cameraThrough: shared.cameraThrough ?? null, region: shared.region ?? null, slide: shared.slide ?? null,
    };
  }

  /** The Surface panel's change on the selected faces and their twins (`withSurfaceChange`, every other word kept), one edit. */
  setSurface(change: SurfaceChange, label: string): void {
    if (!this.geo || !this.collisionOn) return;
    const sets = this.selectedFaceSets();
    if (!sets.length) { this.deps.say('Select faces first (Face mode), or objects, to set their surface', true); return; }
    let faces = 0;
    this.edit(label, () => {
      const twins = this.twinsOf();
      for (const { o, faces: fs } of sets) for (const f0 of fs) for (const { o: to, f } of twins(o, f0)) {
        const face = to.mesh.faces[f];
        if (!face) continue;
        const next = withSurfaceChange(wordsOf(to, null)(f), change);
        if (face.surface && face.surface.every((v, i) => v === next[i])) continue;
        face.surface = next;
        to.manual = true;
        faces++;
      }
      if (!faces) { this.deps.say('The selection has that surface already'); return false; }
      this.deps.say(`${label}: ${faces} face${faces === 1 ? '' : 's'}`);
      return true;
    }, { shapeKept: true });
  }

  /**
   * The tabs and the cursor as the brush stands: the painting type's tab lit (none while the brush is down), the cursor
   * a ring in its colour while painting (the Forge's owner (crispy, OT.R112), 2026-11-15: "another cursor ... to indicate we are painting").
   */
  /** What Apply lays, on it (2026-12-04): the texture, the surface the Collision brush lays, the vertex colour or alpha. */
  private drawApplyWhat(): void {
    this.toolBar?.setApplyWhat(this.collisionOn ? this.brushLabel() : null, this.collisionOn ? this.brushColour() : null);
    const tex = !this.collisionOn && !this.vertexOn && this.textureOn;
    this.paintBar?.setApplyWhat(
      this.vertexOn ? this.vertexWhat() : tex ? this.textureName ?? 'No texture' : null,
      this.vertexOn ? this.vertexColourHex() : null,
      // The Texture tool's: the texture itself, small, as its Active Texture button shows it.
      tex && this.textureName ? (c) => this.drawSwatch(c, this.textureName) : undefined);
  }
  private paintUi(): void {
    for (const [t, b] of this.typeTabs) { const on = t === this.collisionType; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); }
    // The chosen Property's tabs alone, each lit by its brush.
    if (this.propSel && this.propSel.value !== this.surfaceProp) this.propSel.value = this.surfaceProp;
    for (const [by, row] of this.propRows) row.hidden = by !== this.surfaceProp;
    for (const t of this.valueTabs) {
      const now = t.by === 'indoors' ? this.brush.inside : t.by === 'reverb' ? this.brush.reverbZone : t.by === 'slide' ? slideValueOf(this.brush.slide).value : this.brush.cameraThrough;
      const on = now === t.value;
      t.b.classList.toggle('is-on', on);
      t.b.setAttribute('aria-selected', String(on));
    }
    if (this.materialSel) {
      const first = this.materialSel.options[0];
      if (first) first.textContent = materialLabel(0, this.deps.defaultMaterial?.());
      if (this.materialSel.value !== String(this.brush.material)) this.materialSel.value = String(this.brush.material);
    }
    if (this.materialSwatch) this.materialSwatch.style.background = hexOf(materialColour(this.brush.material));
    this.toolBar?.show(this.blockOn ? 'block' : this.sculptOn ? 'displacement' : this.textureOn ? 'texture' : this.vertexOn ? 'vertexpaint' : this.tool);
    this.paintBar?.show(this.tool);
    // The palette's Paint and Sample lit as the panel's are.
    this.paintPaletteBtns.get('paint')?.classList.toggle('is-on', this.tool === 'paint');
    this.paintPaletteBtns.get('sample')?.classList.toggle('is-on', this.tool === 'sample');
    this.drawApplyWhat();
    // Create's shape always shown beside it (the Forge's owner (crispy, OT.R112), 2026-11-17: "don't hide the create dropdown when the create button
    // is not active. I want to see the dropdown all the time"): gone with Create's own button on the Texture layer alone.
    if (this.blockShapeSel) this.blockShapeSel.hidden = false;   // Create's tab on every layer and tool now
    if (this.createPanel) { const shown = this.active && this.blockOn && !this.shapeLocked; if (shown && this.createPanel.hidden) this.drawShapeSettings?.(); this.createPanel.hidden = !shown; }
    if (this.climbFlagLabel) this.climbFlagLabel.textContent = CLIMB_FLAGS.find((c) => c.flag === this.climbFlag)?.short ?? String(this.climbFlag);
    if (!this.collisionOn) this.closeClimbMenu();
    if (!this.collisionOn && !this.shapeLocked) this.showPaintTip(null);
    this.deps.input.style.cursor = this.blockOn || this.polyOn ? 'crosshair' : this.sampleNow ? sampleCursor() : this.paintOn ? brushCursor(this.sculptOn ? SCULPT_MODE_INFO[this.sculptModeNow()].colour : this.vertexOn ? this.vertexColourHex() : this.textureOn ? HIGHLIGHT : this.brushColour()) : '';
  }

  /** The face under `n` painted the current type, with its twins; whether anything new was painted. */
  private paintFaceAt(n: Vector2): boolean {
    const st = this.stroke;
    if (!st || !this.geo) return false;
    const hit = pickFace(this.geo, this.rayAt(n, this.deps.camera()), this.index);
    if (!hit) return false;
    if (st.done.has(`${hit.object.id}:${hit.face}`)) return false;
    if (this.textureOn) return this.dabTexture(hit.object, hit.face);
    let changed = false;
    for (const { o, f } of st.twins(hit.object, hit.face)) {
      st.done.add(`${o.id}:${f}`);
      const face = o.mesh.faces[f];
      if (!face) continue;
      const next = this.brushWords(wordsOf(o, null)(f));
      if (face.surface && face.surface.every((v, i) => v === next[i])) continue;
      face.surface = next;
      o.manual = true;
      changed = true;
    }
    if (changed) st.faces++;
    return changed;
  }

  /**
   * A texture dab: the scope's faces (`scopeFaces`) not wearing the texture take it, laid as Apply lays it (kept where
   * the old one lay); drawn textured over the world (`strokeLayer`) until the stroke's end compiles it.
   */
  private dabTexture(o: GeoObject, f: number): boolean {
    const st = this.stroke!;
    const name = this.textureName;
    if (!name) return false;
    const faces = this.scopeFaces(o, f);
    for (const g of faces) st.done.add(`${o.id}:${g}`);
    const m = o.mesh;
    const fresh = faces.filter((g) => { const face = m.faces[g]; return !!face && m.styles[face.style]?.style.textureName !== name; });
    if (!fresh.length) return false;
    applyTexture(m, fresh, name, this.size, { align: 'keep', scaleTexel: this.scaleTexel() });
    const shown = this.texturedFaces(o, fresh, name, false);
    if (shown) this.strokeLayer.add(shown);
    st.faces += fresh.length;
    return false;                                              // drawn here already: nothing for the hull's redraw
  }

  /** The stroke's faces drawn in their new colour, once a frame at most. */
  private drawStrokeSoon(): void {
    if (this.strokeDrawQueued) return;
    this.strokeDrawQueued = true;
    requestAnimationFrame(() => { this.strokeDrawQueued = false; this.drawHull(); });
  }

  /** A stroke over: one undo step for all it painted (the faces already hold their new words), nothing for none. */
  private endStroke(): void {
    this.endVertexStroke();
    this.endSculptStroke();
    const st = this.stroke;
    this.stroke = null;
    if (!st || !st.faces) { clearGroup(this.strokeLayer); return; }
    if (this.textureOn) {
      // One rebuild for the stroke: the world compiled with its faces' new textures, the preview let go after.
      this.edit('Paint texture', () => {
        this.deps.say(`${st.faces} face${st.faces === 1 ? '' : 's'} painted ${this.textureName}`);
      }, { selectionTouched: false, shapeKept: true });
      clearGroup(this.strokeLayer);
      return;
    }
    this.edit('Paint collision', () => {
      this.deps.say(`${st.faces} face${st.faces === 1 ? '' : 's'} painted ${this.brushLabel()}`);
    }, { selectionTouched: false, shapeKept: true });
  }

  /* ---------- the Vertex Paint layer (`./vertexPaint`) ---------- */

  /**
   * The Vertex Paint section: what the layer shows and what it paints, one choice (the Forge's owner (crispy, OT.R112), 2026-11-28: "when I am in
   * color mode I can only paint color ... in alpha mode I can only paint alpha ... in shaded mode, I can't paint anything
   * ... make it more strict so I always see what I am painting"): Shaded, Colour (its brush's swatch), Alpha (its grey);
   * and the brush's panel.
   */
  private vertexToolUi(): [string, HTMLElement][] {
    const doc = this.deps.doc;
    // Paint: what the brush lays (the Forge's owner (crispy, OT.R112), 2026-11-28: "make it more obvious if I am painting in color mode vs alpha
    // mode"), each tab its brush's swatch, the one painting lit gold.
    const paint = doc.createElement('div');
    paint.className = 'fx-asset-tabs fx-geo-layer-tabs fx-vertex-paint-tabs';
    paint.setAttribute('role', 'tablist');
    paint.setAttribute('aria-label', 'Vertex paint channel');
    for (const [ch, text, title] of [
      ['colour', 'Colour', 'Paint Colour: the brush lays the baked RGB (128 the texture as it is) on every face it reaches'],
      ['alpha', 'Alpha', 'Paint Alpha: the brush lays the alpha a texture layer blends by (0 gone, 128 opaque), on the layer a stroke starts on'],
    ] as const) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = `fx-asset-tab fx-vertex-channel is-${ch}`;
      b.setAttribute('role', 'tab');
      b.title = title;
      const swatch = doc.createElement('span');
      swatch.className = 'fx-type-swatch';
      const word = doc.createElement('span');
      word.textContent = text;
      b.append(swatch, word);
      b.addEventListener('click', () => { this.pickVertexChannel(ch); b.blur(); });
      this.vertexChannelTabs.set(ch, { b, swatch });
      paint.append(b);
    }
    // View: what is seen. Colour and Alpha show the channel they name, and paint it; Shaded shows the game's look.
    const row = doc.createElement('div');
    row.className = 'fx-asset-tabs fx-geo-layer-tabs';
    row.setAttribute('role', 'tablist');
    row.setAttribute('aria-label', 'Vertex view');
    for (const v of VERTEX_VIEWS) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-asset-tab';
      b.setAttribute('role', 'tab');
      b.title = v.title;
      b.textContent = v.label;
      b.addEventListener('click', () => { this.setVertexView(v.view); b.blur(); });
      this.vertexViewTabs.set(v.view, b);
      row.append(b);
    }
    this.vertexBrushPanel();
    const lit = this.vertexLitToggle();
    const rows: [string, HTMLElement][] = [['Paint Channel', paint], ['View', row]];
    if (lit) rows.push(['Lit', lit]);
    return rows;
  }

  /**
   * The Display menu's Lit, here too (the Forge's owner (OT.R112), 2026-12-01): on, the baked vertex lighting and the rig as the game
   * draws them; off, unbaked (`applyUnbaked`). It changes the Shaded view; Colour and Alpha draw the bytes whatever it is.
   */
  private vertexLitToggle(): HTMLLabelElement | null {
    const hook = this.deps.lit;
    if (!hook) return null;
    const doc = this.deps.doc;
    const row = doc.createElement('label');
    row.className = 'fx-toggle fx-geo-check';
    row.title = 'Lit: the baked vertex lighting and the light rig, as the game draws them. Off: unbaked -- every vertex at 128 (the texture as it is), no rig, the baked alpha kept (a Forge view). Shaded view only: Colour and Alpha draw the bytes over the world, so it is greyed there';
    const box = doc.createElement('input');
    box.type = 'checkbox';
    box.checked = hook.get();
    box.addEventListener('change', () => hook.set(box.checked));
    box.setAttribute('aria-label', 'Lit');                      // the switch alone: its row names it (2026-12-04)
    row.append(box);
    this.vertexLitBox = box;
    return row;
  }

  /**
   * The Texture layer's view of its work (the Forge's owner (OT.R112), 2026-12-01: the UV checker "integrate nicely with the texture layer"):
   * the Display menu's UV checker, here beside the texture, set from either place. (The Texture grid it replaces, the
   * selected faces' repeats in lines, is gone: the Forge's owner (OT.R112), 2026-12-01.)
   */
  /** The Texture layer's view switches, each its row's name and its switch alone (the row names it, 2026-12-04). */
  private textureViewToggles(): [string, HTMLLabelElement][] {
    const hooks = this.deps.textureView;
    if (!hooks) return [];
    const doc = this.deps.doc;
    const make = (word: string, title: string, hook: { get: () => boolean; set: (on: boolean) => void }): HTMLLabelElement => {
      const row = doc.createElement('label');
      row.className = 'fx-toggle fx-geo-check';
      row.title = title;
      const box = doc.createElement('input');
      box.type = 'checkbox';
      // Not read here: the editor is built before the page's view settings exist (a read threw and stopped the page);
      // the page's `applyView` puts the boxes right (`textureViewChanged`).
      box.addEventListener('change', () => hook.set(box.checked));
      box.setAttribute('aria-label', word);
      row.append(box);
      this.textureViewBoxes.push({ box, hook });
      return row;
    };
    return [
      ['Show UV Checkerboard', make('Show UV Checkerboard', 'UV Checkerboard: every textured surface a checker laid by its own texture coordinates -- one tile one copy of the texture, red growing along U and green along V, a light line where copies meet -- so scale, stretch, direction and seams show (a Forge view; the same as Display > UV Checkerboard)', hooks.uvChecker)],
    ];
  }

  /** The Display menu's UV checker changed: the Texture layer's box follows. */
  textureViewChanged(): void {
    for (const { box, hook } of this.textureViewBoxes) box.checked = hook.get();
  }

  /** The page's Lit changed (its Display menu, or a restored view): the vertex panel's box follows. */
  litChanged(): void {
    if (this.vertexLitBox && this.deps.lit) this.vertexLitBox.checked = this.deps.lit.get();
  }


  /** The brush's settings in the Tool panel, as Create's are (`.fx-create-panel`; docked since 2026-12-04): shown on the Vertex Paint layer. */
  private vertexBrushPanel(): void {
    const doc = this.deps.doc;
    const panel = doc.createElement('div');
    panel.className = 'fx-ai-legend fx-create-panel fx-vertex-panel fx-brush-panel';
    panel.dataset['toolName'] = 'Vertex Paint';                // the Tool Properties heading's name (`../toolSettingsDock`)
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Vertex brush');
    panel.hidden = true;
    const row = (label: string, note: string, ...kids: HTMLElement[]): HTMLElement => {
      const r = doc.createElement('label');
      r.className = 'fx-tool-popup-row fx-shape-setting';
      r.title = note;
      const word = doc.createElement('span');
      word.textContent = label;
      const wrap = doc.createElement('span');
      wrap.className = 'fx-shape-num';
      wrap.append(...kids);
      r.append(word, wrap);
      return r;
    };
    const unit = (text = ''): HTMLElement => { const u = doc.createElement('span'); u.className = 'fx-shape-unit'; u.textContent = text; return u; };
    const colour = doc.createElement('input');
    colour.type = 'color';
    colour.className = 'fx-vertex-colour';
    colour.setAttribute('aria-label', 'Colour');
    colour.addEventListener('input', () => {
      const v = parseInt(colour.value.slice(1), 16);
      if (!Number.isFinite(v)) return;
      this.vbrush.rgb = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
      this.vertexBrushChanged();
    });
    const bytes = unit();
    const unity = doc.createElement('button');
    unity.type = 'button';
    unity.className = 'fx-shape-reset';
    unity.textContent = '128';
    unity.title = 'Unity: 128 128 128, the texture drawn as it is (the PS2’s 1.0)';
    unity.addEventListener('click', (e) => { e.preventDefault(); this.vbrush.rgb = [VERTEX_UNITY, VERTEX_UNITY, VERTEX_UNITY]; this.vertexBrushChanged(); unity.blur(); });
    const colourRow = row('Colour', `The baked RGB the brush lays, the disc’s bytes: 128 the texture as it is, below darker, above brighter (to ${RGB_BYTE_MAX}: the GS clamps the product, not the vertex)`, colour, bytes, unity);
    const alpha = doc.createElement('input');
    alpha.type = 'range';
    alpha.min = '0'; alpha.max = String(ALPHA_BYTE_MAX); alpha.step = '1';
    alpha.setAttribute('aria-label', 'Alpha');
    const alphaNum = unit();
    alpha.addEventListener('input', () => { this.vbrush.alpha = Number(alpha.value); this.vertexBrushChanged(); });
    const alphaRow = row('Alpha', `The alpha the brush lays: 0 the layer gone, ${ALPHA_BYTE_MAX} opaque (the read clamps it at unity: no more opaque than opaque)`, alpha, alphaNum);
    // The radius a slider (the Forge's owner (crispy, OT.R112), 2026-11-28), on a log scale: as fine at 0.1 m as at 50 m.
    const radius = doc.createElement('input');
    radius.type = 'range';
    radius.min = '0'; radius.max = String(RADIUS_SLIDER_STEPS); radius.step = '1';
    radius.setAttribute('aria-label', 'Radius');
    const radiusNum = unit();
    radius.addEventListener('input', () => { this.vertexRadiusM = radiusOfSlider(Number(radius.value)); this.vertexBrushChanged(); });
    const strength = doc.createElement('input');
    strength.type = 'range';
    strength.min = '1'; strength.max = '100'; strength.step = '1';
    strength.setAttribute('aria-label', 'Strength');
    const strengthNum = unit();
    strength.addEventListener('input', () => { this.vbrush.strength = Number(strength.value) / 100; this.vertexBrushChanged(); });
    const falloff = doc.createElement('select');
    falloff.className = 'fx-select';
    falloff.setAttribute('aria-label', 'Falloff');
    for (const f of VERTEX_FALLOFFS) { const o = doc.createElement('option'); o.value = f.value; o.textContent = f.label; falloff.append(o); }
    falloff.addEventListener('change', () => { this.vbrush.falloff = falloff.value as VertexFalloff; this.vertexBrushChanged(); falloff.blur(); });
    panel.append(colourRow, alphaRow,
      row('Radius', 'How far the brush reaches round the point under it, in metres (every vertex within it is painted, by the falloff)', radius, radiusNum),
      row('Strength', 'How far one dab moves a vertex toward the brush at its centre (the falloff takes it down to 0 at the radius)', strength, strengthNum),
      row('Falloff', 'How the brush fades from its centre to its radius: Smooth, Linear, or Constant (all of it at full)', falloff));
    (this.deps.settingsHost?.() ?? this.deps.statusHost).append(panel);
    this.vertexPanel = panel;
    this.vertexFields = { colour, bytes, alpha, alphaNum, radius, radiusNum, strength, strengthNum, falloff, colourRow, alphaRow };
    this.vertexUi();
  }

  /** The brush changed in its panel: the panel, the tabs, the cursor and the ring drawn as it now is. */
  private vertexBrushChanged(): void {
    this.vertexUi();
    this.paintUi();
    this.hoverKey = '';
    this.drawHover();
  }

  /** The Vertex Paint layer on or off: its stroke ended, its views drawn or let go. */
  private setVertexOn(on: boolean): void {
    if (on === this.vertexOn) return;
    if (!on) { this.endVertexStroke(); this.showPaintTip(null); }
    // Shaded on every opening, the world as the game draws it (the Forge's owner (OT.R112), 2026-12-04: "when we switch to vertex paint
    // mode, keep it on shaded mode by default"): the Colour or Alpha view left last is not kept.
    if (on) this.vertexView = 'shaded';
    this.vertexOn = on;
    this.drawVertexView();
    this.vertexUi();
  }

  /** The Vertex Paint tabs, panel and texture as the brush stands. */
  private vertexUi(): void {
    const b = this.vbrush;
    for (const [ch, t] of this.vertexChannelTabs) {
      const on = ch === b.channel;
      t.b.classList.toggle('is-on', on);
      t.b.setAttribute('aria-selected', String(on));
      t.swatch.style.background = hexOf(ch === 'colour' ? bytesHex(b.rgb) : this.alphaHex(b.alpha));
    }
    // The views the channel has: Shaded and its own (the Forge's owner (OT.R112), 2026-12-04: "for the view only show Shaded/Colour when the
    // Colour channel is selected, and Shaded/Alpha when the Alpha Channel is selected"); the other channel's view is
    // never the one on (`pickVertexChannel` moves the view with the channel).
    for (const [v, t] of this.vertexViewTabs) {
      const on = v === this.vertexView;
      t.classList.toggle('is-on', on);
      t.setAttribute('aria-selected', String(on));
      const mine = v === 'shaded' || v === b.channel;
      if (t.hidden !== !mine) t.hidden = !mine;
    }
    // Lit is the Shaded view's alone (the Forge's owner (OT.R112), 2026-12-01): Colour and Alpha draw their overlay of the bytes over the
    // world, which hides it, so it stands greyed there, kept as set.
    if (this.vertexLitBox) {
      const off = this.vertexView !== 'shaded';
      this.vertexLitBox.disabled = off;
      this.vertexLitBox.closest('label')?.classList.toggle('is-off', off);
    }
    if (this.vertexPanel) {
      this.vertexPanel.hidden = !(this.active && this.vertexOn && !this.collisionOn);
      this.vertexPanel.classList.toggle('is-colour', b.channel === 'colour');
      this.vertexPanel.classList.toggle('is-alpha', b.channel === 'alpha');
    }
    const f = this.vertexFields;
    if (!f) return;
    f.colour.value = `#${bytesHex(b.rgb).toString(16).padStart(6, '0')}`;
    f.bytes.textContent = b.rgb.join(' ');
    f.alpha.value = String(b.alpha);
    f.alphaNum.textContent = String(b.alpha);
    f.radius.value = String(sliderOfRadius(this.vertexRadiusM));
    f.radiusNum.textContent = `${this.vertexRadiusM < 10 ? this.vertexRadiusM.toFixed(1) : Math.round(this.vertexRadiusM)} m`;
    f.strength.value = String(Math.round(b.strength * 100));
    f.strengthNum.textContent = `${Math.round(b.strength * 100)} %`;
    f.falloff.value = b.falloff;
    // The channel's own value alone (the Forge's owner (crispy, OT.R112), 2026-11-28: "in color mode, I can only change the color").
    f.colourRow.hidden = b.channel !== 'colour';
    f.alphaRow.hidden = b.channel !== 'alpha';
  }

  /** An alpha byte as the grey the Alpha view draws it (white opaque). */
  private alphaHex(alpha: number): number {
    const g = Math.round((Math.min(ALPHA_BYTE_MAX, alpha) / ALPHA_BYTE_MAX) * 255);
    return bytesHex([g, g, g]);
  }
  /** The brush's colour on screen: its RGB, or its alpha's grey. */
  private vertexColourHex(): number { return this.vbrush.channel === 'colour' ? bytesHex(this.vbrush.rgb) : this.alphaHex(this.vbrush.alpha); }
  /** What the brush lays, in words. */
  private vertexWhat(): string { return this.vbrush.channel === 'colour' ? `colour ${this.vbrush.rgb.join(' ')}` : `alpha ${this.vbrush.alpha}`; }
  /** The brush's radius in map units. */
  private vertexRadius(): number { return this.vertexRadiusM / (this.forMap?.metersPerUnit ?? 1); }

  /** The layer's words for what its view shows and paints. */
  private vertexViewWords(): string {
    const what = this.vbrush.channel === 'colour'
      ? `Painting COLOUR -- the baked RGB, ${this.vbrush.rgb.join(' ')} (128 the texture as it is), on every face the brush reaches`
      : `Painting ALPHA -- ${this.vbrush.alpha} (0 gone, 128 opaque), on the layer a stroke starts on (the selection's, where there is one)`;
    return `${VERTEX_VIEWS.find((x) => x.view === this.vertexView)?.label ?? ''} view. ${what}`;
  }

  /**
   * The view chosen (the Forge's owner (crispy, OT.R112), 2026-11-28: "actually allow vertex painting in shaded mode"): Colour and Alpha show the
   * channel they name and paint it (`vbrush.channel` follows them); Shaded shows the game's look and paints the channel
   * chosen in the Paint tabs.
   */
  private setVertexView(v: VertexView): void {
    this.vertexView = v;
    if (v !== 'shaded') this.vbrush.channel = v;
    this.drawVertexView();
    this.vertexBrushChanged();
    this.deps.say(this.vertexViewWords());
  }

  /**
   * The Paint tabs: the channel the brush lays. In the Colour or Alpha view the view follows it, so what is painted is
   * what is seen; in Shaded the view stays.
   */
  private pickVertexChannel(ch: VertexChannel): void {
    this.vbrush.channel = ch;
    if (this.vertexView !== 'shaded' && this.vertexView !== ch) { this.vertexView = ch; this.drawVertexView(); }
    this.vertexBrushChanged();
    this.deps.say(this.vertexViewWords());
  }

  /**
   * What the brush may paint (the Forge's owner (crispy, OT.R112), 2026-11-28: "When I select geometry, I can only paint on that geometry"): by
   * selected object, its faces (Object mode: all; Face mode: those selected) or, in Point and Edge mode, the points
   * selected; null with nothing selected -- every face under the brush.
   */
  private vertexScope(): Map<string, { faces: Set<number> | null; verts: Set<number> | null }> | null {
    if (!this.sel.objects.size) return null;
    const out = new Map<string, { faces: Set<number> | null; verts: Set<number> | null }>();
    const mode = this.sel.mode;
    for (const id of this.sel.objects) {
      const items = this.sel.items.get(id);
      if (mode === 'object') { out.set(id, { faces: null, verts: null }); continue; }
      if (mode === 'face') { out.set(id, { faces: new Set([...(items ?? [])] as number[]), verts: null }); continue; }
      const verts = new Set<number>();
      for (const it of items ?? []) {
        if (mode === 'point') verts.add(it as number);
        else for (const v of edgeOfKey(it as string)) verts.add(v);
      }
      out.set(id, { faces: null, verts });
    }
    return out;
  }

  /** The faces by object for the brush and the views, read off the geometry now (another geometry: read again). */
  private faceIndex(): ObjectFaceIndex | null {
    const g = this.geo;
    if (!g) return null;
    if (!this.vpIndex || this.vpIndexGeo !== g) { this.vpIndex = ObjectFaceIndex.build(g, this.isHidden); this.vpIndexGeo = g; }
    return this.vpIndex;
  }

  /**
   * Everything vertex paint read off the geometry let go (a new base, a map opened: the old map's faces must never be
   * drawn or painted over the new one): the stroke, the face index, the live slots and their draws, the views' meshes.
   */
  private forgetVertexPaint(): void {
    this.vstroke = null;
    this.vpIndex = null;
    this.vpIndexGeo = null;
    this.vpSlots = null;
    this.vpGridSlots = null;
    this.dispCtx = new WeakMap();
    this.sources = new Map();
    clearGroup(this.vertexViewLayer);
    this.vertexViewMeshes.clear();
  }

  /** A face's texture (its draw style's), null for none. */
  private textureOf(o: GeoObject, f: number): string | null {
    const face = o.mesh.faces[f];
    return (face && o.mesh.styles[face.style]?.style.textureName) || null;
  }

  /**
   * The face the brush is over at `n`, and every face lying there with it (`PickIndex.pickLayers`: a terrain's layers
   * share their points): the hit is a blending layer's where one lies there (the layer drawn over the others), else
   * the nearest face.
   */
  private vertexHitAt(n: Vector2): { hit: Hit; layers: Hit[] } | null {
    if (!this.geo) return null;
    const ray = this.rayAt(n, this.deps.camera());
    const layers = this.index ? this.index.pickLayers(ray, VERTEX_LAYER_EPS) : [];
    const first = layers[0] ?? pickFace(this.geo, ray, this.index);
    if (!first) return null;
    const order = new Map(this.geo.objects.map((o, i) => [o, i] as const));
    // Among layers lying together: the selection's (a selection bounds the brush -- a new blend layer is selected when
    // made, so it is the one painted, never the faces under it: the Forge's owner (OT.R112), 2026-12-04: "when it goes below we can't
    // paint it unless we explicitly hide everything else"); then the top one -- the object made last, then the style drawn
    // last; a face already blending before an equal.
    const rank = (h: Hit): number => h.object.mesh.styles[h.object.mesh.faces[h.face]?.style ?? 0]?.rank ?? 0;
    const picked = layers.filter((h) => this.sel.objects.has(h.object.id));
    const pool = picked.length ? picked : layers;
    const hit = pool.length > 1
      ? [...pool].sort((a, b) => (order.get(b.object) ?? 0) - (order.get(a.object) ?? 0) || rank(b) - rank(a)
        || Number(faceBlends(b.object.mesh, b.face)) - Number(faceBlends(a.object.mesh, a.face)))[0]!
      : pool[0] ?? first;
    return { hit, layers: layers.length ? layers : [first] };
  }


  /** The corners a dab at `centre` reaches: on every face (`layer` undefined), or on faces wearing `layer` alone. */
  private vertexReach(centre: readonly number[], layer: string | null | undefined): { o: GeoObject; hits: CornerWeight[]; grid: GridWeight[] }[] {
    const index = this.faceIndex();
    if (!index) return [];
    const r = this.vertexRadius();
    const scope = this.vertexScope();
    const out: { o: GeoObject; hits: CornerWeight[]; grid: GridWeight[] }[] = [];
    for (const { object: o, faces } of index.near(centre, r)) {
      const sc = scope ? scope.get(o.id) : null;
      if (scope && !sc) continue;                              // the selection's objects alone
      const m = o.mesh;
      let fs = sc?.faces ? faces.filter((f) => sc.faces!.has(f)) : faces;
      if (layer !== undefined) fs = fs.filter((f) => { const face = m.faces[f]; return !!face && ((m.styles[face.style]?.style.textureName) || null) === layer; });
      let hits = cornersInBrush(m, fs, centre, r, this.vbrush.falloff);
      if (sc?.verts) hits = hits.filter((h) => sc.verts!.has(m.cVert[h.corner]!));
      // A displaced face's grid points, its own vertices as baked (`./vertexPaint` `gridPointsInBrush`); a point or edge
      // selection names corners, not grid points, so it bounds the corners alone.
      const grid = sc?.verts ? [] : gridPointsInBrush(m, fs.filter((f) => isDisplaced(m.faces[f])), centre, r, this.vbrush.falloff, this.ctxOf(m));
      if (hits.length || grid.length) out.push({ o, hits, grid });
    }
    return out;
  }

  /** Each corner's drawn vertex in the view: its part and its index there (`sources`, one draw a corner). */
  private vertexSlots(): Map<EditMesh, { parts: LoadedMesh[]; part: Int32Array; vertex: Int32Array }> {
    if (this.vpSlots) return this.vpSlots;
    const out = new Map<EditMesh, { parts: LoadedMesh[]; part: Int32Array; vertex: Int32Array }>();
    for (const [part, src] of this.sources) {
      let s = out.get(src.mesh);
      if (!s) {
        const n = src.mesh.cVert.length;
        s = { parts: [], part: new Int32Array(n).fill(-1), vertex: new Int32Array(n) };
        out.set(src.mesh, s);
      }
      const pi = s.parts.push(part) - 1;
      const slots = s;
      src.corners.forEach((c, i) => { if (c >= 0 && c < slots.part.length) { slots.part[c] = pi; slots.vertex[c] = i; } });
    }
    this.vpSlots = out;
    return out;
  }

  /** Each drawn grid's first vertex in its draws (`DrawSources.grids`), for a stroke's live colour. */
  private vertexGridSlots(): Map<EditMesh, Map<number, { part: LoadedMesh; base: number }[]>> {
    if (this.vpGridSlots) return this.vpGridSlots;
    const out = new Map<EditMesh, Map<number, { part: LoadedMesh; base: number }[]>>();
    for (const [part, src] of this.sources) {
      if (!src.grids) continue;
      let byFace = out.get(src.mesh);
      if (!byFace) { byFace = new Map(); out.set(src.mesh, byFace); }
      for (const [f, base] of src.grids) { const l = byFace.get(f); if (l) l.push({ part, base }); else byFace.set(f, [{ part, base }]); }
    }
    this.vpGridSlots = out;
    return out;
  }

  /** A stroke starts: the layer it paints read off the face it starts on (the alpha's), its first dab laid. */
  private beginVertexStroke(e: PointerEvent, n: Vector2): void {
    // A map not drawn by the editor yet (a native map opened, nothing edited: its own world shown): its view drawn first,
    // so each dab has the drawn vertices to colour live (`vertexSlots` reads them off it) -- else the stroke changed the
    // geometry and nothing on screen (the Forge's owner (OT.R112), 2026-12-04: "open a native map ... try to color a red color on a vertex
    // ... nothing happens").
    if (!this.drawn || !this.sources.size) this.redrawWorld();
    this.vstroke = {
      pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY, smooth: e.ctrlKey || e.metaKey, layer: undefined, locked: false,
      corners: 0, parts: new Set(), objects: new Set(), queued: false, refused: false, allParts: new Set(), allObjects: new Set(),
    };
    this.dabVertexAt(n);
    try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
  }

  /**
   * New Blend Mesh and its texture: two buttons joined, as Create and its shape are -- the texture chosen while New Blend
   * Mesh is greyed (a greyed button takes no press, its insides neither). The texture half opens the asset browser's
   * Textures; the one chosen is the editor's texture, the Texture layer's too.
   */
  private blendMeshUi(): HTMLElement {
    const doc = this.deps.doc;
    const make = this.button('meshFromSelection', 'New Blend Mesh', MESH_FROM_SELECTION_TITLE, () => this.meshFromSelection());
    this.meshFromSelectionBtn = make;
    const tex = doc.createElement('button');
    tex.type = 'button';
    tex.className = 'fx-tool fx-geo-texture fx-split-button__more';
    tex.setAttribute('aria-haspopup', 'dialog');
    tex.title = 'The texture New Blend Mesh wears -- click to choose one from the asset browser\u2019s Textures; none chosen, the faces\u2019 own';
    tex.innerHTML = toolIconSvg('texture');
    const name = doc.createElement('span');
    name.className = 'fx-geo-texture-name';
    name.textContent = this.textureName ?? 'Faces\u2019 own';
    const caret = doc.createElement('span');
    caret.className = 'fx-climb-caret';
    caret.textContent = '\u25be';
    tex.append(name, caret);
    tex.addEventListener('click', () => { this.deps.browseTextures?.(tex); tex.blur(); });
    this.blendMeshTexName = name;
    const split = doc.createElement('span');
    split.className = 'fx-split-button';
    split.setAttribute('role', 'group');
    split.setAttribute('aria-label', 'New blend mesh');
    split.append(make, tex);
    return split;
  }

  /**
   * Mesh from Selection: each selected set of faces copied as an object of its own on the same points (`facesCopy`), its
   * texture, mapping and vertex colours as they are, and selected -- one edit. No hull of its own: the faces under it
   * stand for it, as they did.
   */
  private meshFromSelection(): void {
    const g = this.geo;
    if (!g) return;
    const sets = this.selectedFaceSets();
    if (!sets.length) { this.deps.say('Select the faces (Face mode) or objects to make a mesh of', true); return; }
    let faces = 0;
    const name = this.textureName;
    this.edit('New blend mesh', () => {
      const made: GeoObject[] = [];
      for (const { o, faces: fs } of sets) {
        const got = facesCopy(g, o, fs, `${o.name} blend mesh`);
        if (!got) continue;
        const { solid: _solid, ...copy } = got;
        const m = copy.mesh;
        const all = liveFaces(m);
        // The texture chosen on its right half, kept where the faces' own lay; none chosen, the faces' own.
        if (name) applyTexture(m, all, name, this.size, { align: 'keep', scaleTexel: this.scaleTexel() });
        // A little off the faces it copies, so the two never fight for one depth (the Forge's owner (OT.R112), 2026-12-04: "make it sit
        // slightly above the selected faces to prevent z-fighting"; then, over a draw-order rule, "just add the spacing like
        // before, it is simpler and less complicated for users to understand"): each point along its faces' mean normal.
        const nrm = new Map<number, Vec3>();
        for (const f of all) {
          const n = faceNormal(m, f);
          for (const v of faceVerts(m, f)) nrm.set(v, add(nrm.get(v) ?? [0, 0, 0], n));
        }
        for (const [v, n] of nrm) {
          if (length(n) < 1e-9) continue;
          const p = add(vertPos(m, v), scale(normalize(n), BLEND_MESH_LIFT_ADAPTATION));
          m.verts[v * 3] = p[0]; m.verts[v * 3 + 1] = p[1]; m.verts[v * 3 + 2] = p[2];
        }
        made.push(addObject(g, copy));
        faces += all.length;
      }
      if (!made.length) return false;
      this.sel = this.madeSelection(made.map((p) => ({ o: p, faces: objectFaces(p) })));
      return true;
    });
    if (faces) this.deps.say(`Blend mesh made of ${faces} face${faces === 1 ? '' : 's'}${name ? `, wearing ${name}` : ''}, just over them and selected: paint its alpha as any mesh's`);
  }

  /** A dab where the pointer is at `n`: the corners within the radius moved toward the brush (or smoothed). */
  private dabVertexAt(n: Vector2): void {
    if (!this.vstroke) return;
    const at = this.vertexHitAt(n);
    if (at) this.dabVertexCentre(at.hit.at);
  }

  /** A dab centred at `centre` (the pointer's pick, or an agent's point): the corners and grid points within the radius painted. */
  private dabVertexCentre(centre: readonly number[]): void {
    const vs = this.vstroke;
    if (!vs) return;
    if (vs.refused) return;
    if (!vs.locked) {
      // Alpha paints what the brush reaches, as the colour does -- the selection's faces where there is one -- with no
      // layer of its own (the Forge's owner (OT.R112), 2026-12-04: "remove the whole concept of blend layer, it should really be just like
      // I am creating a new mesh with the same faces and then applying a alpha paint to it. there should be no special
      // logic for blend layer").
      vs.layer = undefined;
      vs.locked = true;
    }
    const brush: VertexBrush = { ...this.vbrush, rgb: [...this.vbrush.rgb], radius: this.vertexRadius() };
    const slots = this.vertexSlots();
    for (const { o, hits, grid } of this.vertexReach(centre, vs.layer)) {
      const how = vs.smooth ? 'smooth' : 'paint';
      // Smooth runs toward one mean over the corners and the grid points it reaches, so it crosses a grid's edge as any other.
      const smoothTo = vs.smooth ? smoothTarget(o.mesh, hits, grid, brush.channel) ?? undefined : undefined;
      const changed = dabCorners(o.mesh, hits, brush, how, smoothTo);
      const gridChanged = grid.length ? dabGridPoints(o.mesh, grid, brush, how, smoothTo) : [];
      if (!changed.length && !gridChanged.length) continue;
      vs.corners += changed.length + gridChanged.length;
      vs.objects.add(o.id);
      vs.allObjects.add(o.id);
      // The view's drawn colours carry the new bake at once (lit again where the engine lights: `WorldView.recolour`).
      const s = slots.get(o.mesh);
      if (s) for (const c of changed) {
        const p = s.part[c]!;
        if (p < 0) continue;
        const part = s.parts[p]!, i = s.vertex[c]!;
        for (let k = 0; k < 4; k++) part.colors[i * 4 + k] = o.mesh.cColor[c * 4 + k]!;
        vs.parts.add(part);
        vs.allParts.add(part);
      }
      // A grid point's drawn vertex: its draw's first grid vertex plus its index (`DrawSources.grids`).
      const gs = gridChanged.length ? this.vertexGridSlots().get(o.mesh) : undefined;
      if (gs) for (const h of gridChanged) {
        const cols = o.mesh.faces[h.face]!.disp!.colors!;
        for (const { part, base } of gs.get(h.face) ?? []) {
          const i = base + h.point;
          for (let k = 0; k < 4; k++) part.colors[i * 4 + k] = cols[h.point * 4 + k]!;
          vs.parts.add(part);
          vs.allParts.add(part);
        }
      }
    }
    if (vs.queued || (!vs.parts.size && !vs.objects.size)) return;
    vs.queued = true;
    requestAnimationFrame(() => {
      vs.queued = false;
      this.drawn?.recolour(vs.parts);
      vs.parts.clear();
      this.recolourVertexView(vs.objects);
      vs.objects.clear();
    });
  }

  /** A stroke over: one undo step for all it changed (the corners hold their new bytes already), nothing for none. */
  private endVertexStroke(): void {
    const vs = this.vstroke;
    this.vstroke = null;
    if (!vs || !vs.corners) return;
    const what = vs.smooth ? 'Smooth vertex colours' : this.vbrush.channel === 'alpha' ? 'Paint vertex alpha' : 'Paint vertex colour';
    // Alpha laid on a draw compiled opaque (no ramp when it was drawn): its material blends nothing until the world is
    // compiled again, so that stroke's release compiles it (the draw then blends, and the next strokes are paint's
    // alone); the colour, or alpha on a draw that blends already, shows as it is painted.
    const opaque = this.vbrush.channel === 'alpha' && [...vs.allParts].some((p) => !p.vertexAlpha);
    this.edit(what, () => {
      this.deps.say(`${what}: ${vs.corners} vertex change${vs.corners === 1 ? '' : 's'}${vs.layer !== undefined ? ` on ${vs.layer ?? 'untextured faces'}` : ''}`);
    }, { selectionTouched: false, shapeKept: true, paint: !opaque });
  }

  /** The selected corners: every corner of the selected objects, faces, or of the faces at the selected points or edges. */
  private vertexSelectionCorners(): { o: GeoObject; corners: number[] }[] {
    const out: { o: GeoObject; corners: number[] }[] = [];
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      const m = o.mesh, items = this.sel.items.get(id);
      const corners = new Set<number>();
      if (this.sel.mode === 'object' || this.sel.mode === 'face') {
        const faces = this.sel.mode === 'object' ? objectFaces(o) : [...(items ?? [])] as number[];
        for (const f of faces) for (const c of m.faces[f]?.corners ?? []) corners.add(c);
      } else {
        const verts = new Set<number>();
        for (const it of items ?? []) {
          if (this.sel.mode === 'point') verts.add(it as number);
          else for (const v of edgeOfKey(it as string)) verts.add(v);
        }
        for (const f of objectFaces(o)) for (const c of m.faces[f]!.corners) if (verts.has(m.cVert[c]!)) corners.add(c);
      }
      if (corners.size) out.push({ o, corners: [...corners] });
    }
    return out;
  }

  /** Apply on the Vertex Paint layer: the brush's channel laid on the selection's corners exactly, one edit. */
  private vertexApply(): void {
    if (!this.geo) return;
    const sets = this.vertexSelectionCorners();
    if (!sets.length) { this.deps.say('Select objects, faces, edges or vertices first, to Apply the brush to', true); return; }
    this.edit(this.vbrush.channel === 'alpha' ? 'Set vertex alpha' : 'Set vertex colour', () => {
      let n = 0;
      for (const { o, corners } of sets) n += fillCorners(o.mesh, corners, this.vbrush).length;
      // A displaced face's grid points too: its own vertices as baked.
      for (const { o, faces } of this.selectedFaceSets()) n += fillGridPoints(o.mesh, faces, this.vbrush);
      if (!n) { this.deps.say(`The selection is ${this.vertexWhat()} already`); return false; }
      this.deps.say(`${n} vertex corner${n === 1 ? '' : 's'} set ${this.vertexWhat()}`);
      return true;
    }, { shapeKept: true });
  }

  /** Sample on the Vertex Paint layer: the nearest vertex's colour or alpha (the channel's) as the brush's. */
  private sampleVertex(n: Vector2): boolean {
    const at = this.vertexHitAt(n);
    if (!at) { this.deps.say('Sample: no face there', true); return false; }
    const m = at.hit.object.mesh;
    const g = nearestGridPoint(m, at.hit.face, at.hit.at, this.ctxOf(m));
    const c = g === null ? nearestCorner(m, at.hit.face, at.hit.at) : null;
    if (g === null && c === null) return false;
    const b = g !== null ? gridBytes(m, at.hit.face, g) : cornerBytes(m, c!);
    if (this.vbrush.channel === 'colour') this.vbrush.rgb = [b[0], b[1], b[2]]; else this.vbrush.alpha = b[3];
    this.vertexBrushChanged();
    this.deps.say(`Sampled ${this.vertexWhat()}${this.vbrush.channel === 'alpha' ? ` (${this.textureOf(at.hit.object, at.hit.face) ?? 'untextured'})` : ''}`);
    return true;
  }


  /**
   * The brush under the pointer while painting or sampling: a ring on the surface at the radius (and one where the
   * falloff is half), the vertices it reaches marked, strong to weak; the tip the vertex's bytes and what a dab lays.
   */
  private drawVertexHover(at: { x: number; y: number }): void {
    const found = this.vertexHitAt(new Vector2(at.x, at.y));
    if (!found) { this.showPaintTip(null); if (this.hoverKey) { this.hoverKey = ''; this.clearHover(); } return; }
    const { hit, layers } = found;
    const m = hit.object.mesh;
    const gp = nearestGridPoint(m, hit.face, hit.at, this.ctxOf(m));
    const c = gp === null ? nearestCorner(m, hit.face, hit.at) : null;
    const bytes = gp !== null ? gridBytes(m, hit.face, gp) : c === null ? null : cornerBytes(m, c);
    const tex = this.textureOf(hit.object, hit.face);
    const kinds = new Set(layers.map((h) => this.textureOf(h.object, h.face)));
    const where = this.vbrush.channel === 'alpha' ? ` · ${tex ?? 'untextured'}${kinds.size > 1 ? ` (top of ${kinds.size} layers)` : ''}` : '';
    const now = bytes ? (this.vbrush.channel === 'colour' ? `RGB ${bytes[0]} ${bytes[1]} ${bytes[2]}` : `Alpha ${bytes[3]}`) : '';
    if (this.sampleNow) this.showPaintTip(`Sample: ${now}${where}`, this.vbrush.channel);
    else {
      const to = this.vbrush.channel === 'colour' ? this.vbrush.rgb.join(' ') : String(this.vbrush.alpha);
      this.showPaintTip(`${now} → ${this.vstroke?.smooth ? 'smooth' : to}${where}${this.sel.objects.size ? ' · selection only' : ''}`, this.vbrush.channel);
    }
    const r = this.vertexRadius();
    const adjustingV = this.brushAdjust?.vertex ? this.brushAdjust.axis : null;
    const key = `v:${hit.object.id}:${hit.face}:${hit.at.map((x) => x.toFixed(2)).join(',')}:${r}:${this.vbrush.channel}:${this.vbrush.falloff}:${this.sampleNow}:${this.vertexColourHex()}:${this.vbrush.strength}:${adjustingV}`;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.clearHover();
    if (this.sampleNow) {
      if (gp !== null) this.hover.add(this.handles(displacementGrid(m, hit.face, this.ctxOf(m)).points[gp]!, HANDLE_PX + 6, HOVER, false));
      else if (c !== null) this.hover.add(this.handles(vertPos(m, m.cVert[c]!), HANDLE_PX + 6, HOVER, false));
      return;
    }
    // The ring in the face's plane, turned to face the eye, lifted off the surface a little.
    const cam = this.deps.camera();
    let nrm = normalize(faceNormal(m, hit.face));
    const eye = cam.getWorldPosition(new Vector3());
    if (dot(nrm, sub([eye.x, eye.y, eye.z], hit.at)) < 0) nrm = scale(nrm, -1);
    const side = Math.abs(nrm[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = normalize(cross(nrm, side)), w = cross(nrm, u);
    const centre = add(hit.at, scale(nrm, Math.max(0.02, r * 0.01)));
    const ring = (radius: number): number[] => {
      const out: number[] = [];
      for (let i = 0; i < VERTEX_RING_SEGMENTS; i++) {
        const a0 = (i / VERTEX_RING_SEGMENTS) * Math.PI * 2, a1 = ((i + 1) / VERTEX_RING_SEGMENTS) * Math.PI * 2;
        out.push(...add(centre, add(scale(u, Math.cos(a0) * radius), scale(w, Math.sin(a0) * radius))));
        out.push(...add(centre, add(scale(u, Math.cos(a1) * radius), scale(w, Math.sin(a1) * radius))));
      }
      return out;
    };
    const colour = this.vertexColourHex();
    // The ring every brush draws (`../brushLook`): a dark edge, the colour -- Alpha's dashed white and grey, never mistaken
    // for a colour -- and the falloff's inner ring.
    // Its strength as the fill's: a faint wash weak, near solid at full (the Forge's owner (crispy, OT.R112), 2026-12-07), heavier while changed.
    this.hover.add(brushDisc(centre, u, w, r, colour, Math.min(0.9, VERTEX_FILL_LEAST_ADAPTATION + VERTEX_FILL_SPAN_ADAPTATION * this.vbrush.strength + (adjustingV === 'strength' ? 0.1 : 0))));
    this.hover.add(brushRing(ring(r), colour, { dashed: this.vbrush.channel !== 'colour', inner: this.vbrush.falloff !== 'constant' ? ring(r * 0.5) : null, bold: adjustingV === 'radius' }));
    // The vertices a click reaches, the near half bigger (the alpha's: its layer's alone).
    const layer = this.vbrush.channel === 'alpha' ? tex : undefined;
    const strong: number[] = [], weak: number[] = [];
    let count = 0;
    for (const { o, hits, grid } of this.vertexReach(hit.at, layer)) {
      for (const h of hits) {
        if (count++ >= VERTEX_DOTS_MAX) break;
        (h.weight >= 0.5 ? strong : weak).push(...vertPos(o.mesh, o.mesh.cVert[h.corner]!));
      }
      const pts = new Map<number, Vec3[]>();
      for (const h of grid) {
        if (count++ >= VERTEX_DOTS_MAX) break;
        let p = pts.get(h.face);
        if (!p) { p = displacementGrid(o.mesh, h.face, this.ctxOf(o.mesh)).points; pts.set(h.face, p); }
        (h.weight >= 0.5 ? strong : weak).push(...p[h.point]!);
      }
    }
    if (strong.length) this.hover.add(this.handles(strong, HANDLE_PX - 2, colour, true));
    if (weak.length) this.hover.add(this.handles(weak, HANDLE_PX - 4, colour, true));
  }

  /** A vertex view's colours from the corners' (`cColor`): the bytes as they are (Colour), or the alpha's grey (Alpha). */
  private vertexViewColours(src: Float32Array, blend: boolean, out: Float32Array): void {
    const colour = this.vertexView === 'colour';
    for (let i = 0; i * 4 < src.length; i++) {
      const a = Math.min(1, src[i * 4 + 3]!);
      if (colour) {
        for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.min(1, (src[i * 4 + k]! * VERTEX_UNITY) / 255);
        out[i * 4 + 3] = blend ? a : 1;
      } else {
        out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = a;
        out[i * 4 + 3] = 1;
      }
    }
  }

  /**
   * The Colour and Alpha views (a browser adaptation): each shown object's faces drawn over the world in their vertex
   * colours alone, or their alpha's grey -- its blending faces drawn after its solid ones, so a blend layer shows over the
   * layer it lies on (in Colour by its alpha, as the GS blends it). Shaded draws nothing: the world as it is.
   */
  private drawVertexView(): void {
    clearGroup(this.vertexViewLayer);
    this.vertexViewMeshes.clear();
    const g = this.geo;
    // The Colour and Alpha views are their colours alone: the textured world is not drawn under them (the Forge's owner (OT.R112),
    // 2026-12-04: "it should not show in any textures when I am in alpha view ... in alpha mode, I should only see
    // black/white, no textures"). Drawn under, a draw could win the depth test over the view where they lie together
    // (a Forge blend layer is biased toward the eye) and its texture came through. The view's solid faces stand in for
    // the world (opaque, writing depth, so the near hides the far); the editor's view hidden, or the base map's world
    // where the geometry has not been edited (no view of the editor's yet). Every other view, layer or mode: shown.
    const viewOn = this.active && this.vertexOn && !this.collisionOn && this.vertexView !== 'shaded' && !!g;
    if (this.drawn) { if (this.drawn.group.visible === viewOn) this.drawn.group.visible = !viewOn; }
    else if (this.active) this.deps.baseWorldShown(!viewOn);
    if (!viewOn || !g) return;
    for (const { object: o, faces } of this.faceIndex()?.entries ?? []) {
      const { solid, blend } = vertexViewParts(o.mesh, faces, (m, f) => displacementGrid(m, f, this.ctxOf(m)));
      const parts: { mesh: Mesh; corners: Int32Array; gridFaces: Int32Array; gridPoints: Int32Array; blend: boolean }[] = [];
      for (const [part, isBlend] of [[solid, false], [blend, true]] as const) {
        if (!part) continue;
        const geom = new BufferGeometry();
        geom.setAttribute('position', new BufferAttribute(part.positions, 3));
        const colours = new Float32Array(part.colors.length);
        this.vertexViewColours(part.colors, isBlend, colours);
        geom.setAttribute('color', new BufferAttribute(colours, 4));
        geom.userData['source'] = part.colors;                 // the colours a displaced vertex keeps (it names no corner)
        const mat = new MeshBasicNodeMaterial();
        mat.colorNode = attribute('color', 'vec4');
        mat.side = DoubleSide;
        // In three's transparent list, so after every world draw (the world draws in the opaque list by the engine's walk,
        // `renderOrder` up to thousands: a draw walked later painted its texture over the view -- Blizzard, 2-28); no depth
        // written, tested against the world's, the wireframe (10) and the hover (11+) over it.
        // The solid faces opaque and writing depth, the world they stand in for being hidden (above); the blending ones
        // drawn over them, blended, writing none.
        mat.transparent = isBlend;
        mat.depthWrite = !isBlend;
        // Over every world draw: at an
        // equal bias the depth test chose which showed, so textures came through the Alpha view (the Forge's owner (OT.R112), 2026-12-04: "it
        // should not show in any textures when I am in alpha view"). The blending faces still over the solid ones.
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = isBlend ? -4 : -3;
        mat.polygonOffsetUnits = isBlend ? -4 : -3;
        const mesh = new Mesh(geom, mat);
        mesh.renderOrder = isBlend ? 6 : 5;
        mesh.frustumCulled = false;
        this.vertexViewLayer.add(mesh);
        parts.push({ mesh, corners: part.corners, gridFaces: part.gridFaces, gridPoints: part.gridPoints, blend: isBlend });
      }
      if (parts.length) this.vertexViewMeshes.set(o.id, { o, parts });
    }
  }

  /** The views' colours of `ids` read again off their corners (a stroke's frame). */
  private recolourVertexView(ids: ReadonlySet<string>): void {
    if (this.vertexView === 'shaded') return;
    for (const id of ids) {
      const e = this.vertexViewMeshes.get(id);
      if (!e) continue;
      const m = e.o.mesh;
      for (const p of e.parts) {
        const attr = p.mesh.geometry.getAttribute('color') as BufferAttribute;
        const src = (p.mesh.geometry.userData['source'] as Float32Array);
        for (let i = 0; i < p.corners.length; i++) {
          const c = p.corners[i]!;
          if (c < 0) {
            // A displaced face's grid point: its own colour, once painted (`Displacement.colors`).
            const f = p.gridFaces[i]!, cols = f >= 0 ? m.faces[f]?.disp?.colors : undefined;
            if (cols) for (let k = 0; k < 4; k++) src[i * 4 + k] = cols[p.gridPoints[i]! * 4 + k]!;
            continue;
          }
          for (let k = 0; k < 4; k++) src[i * 4 + k] = m.cColor[c * 4 + k]!;
        }
        this.vertexViewColours(src, p.blend, attr.array as Float32Array);
        attr.needsUpdate = true;
      }
    }
  }

  /* ---------- the Displacement layer (`./displacement`) ---------- */

  /**
   * The Displacement layer's rows, each its name in the first column as the Vertex Paint layer's: the brush's mode, the
   * Subdivisions Apply makes (and Level Down / Level Up for the selection), and Displace / Remove; and the brush's panel.
   */
  private sculptToolUi(): void {
    const doc = this.deps.doc;
    const modes = doc.createElement('div');
    modes.className = 'fx-asset-tabs fx-geo-layer-tabs fx-sculpt-mode-tabs';
    modes.setAttribute('role', 'tablist');
    modes.setAttribute('aria-label', 'Sculpt brush');
    for (const mode of SCULPT_TABS) {
      const info = SCULPT_MODE_INFO[mode];
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-asset-tab';
      b.setAttribute('role', 'tab');
      b.title = info.title;
      // Its picture before its name, as the Select buttons' (`../toolIcons` `disp-*`; the Forge's owner (crispy, OT.R112), 2026-12-05:
      // "remove the colors from the buttons, instead you can use icons"). The mode's colour stays the brush ring's alone.
      const word = doc.createElement('span');
      word.textContent = info.label;
      b.innerHTML = toolIconSvg(`disp-${mode}`);
      b.append(word);
      b.classList.add('fx-disp-mode-tab');
      b.addEventListener('click', () => { this.pickSculptMode(mode); b.blur(); });
      this.sculptModeTabs.set(mode, b);
      modes.append(b);
    }
    const levels = doc.createElement('span');
    levels.className = 'fx-sculpt-levels';
    const power = doc.createElement('select');
    power.className = 'fx-select';
    power.setAttribute('aria-label', 'Subdivision Level');
    power.title = 'Subdivision Level: the selected subdivisions’ level (Mixed where they differ) -- a level chosen re-levels them at once, their shape kept; with none selected, the level Create Subdivision makes. 2^level cells a side, each grid point a vertex of the baked map';
    // Linked to the selection (the Forge's owner (crispy, OT.R112), 2026-12-06: "is the subdivisions and level down/level up button supposed to be
    // linked?" ... "yes"): it shows the selected displacements' level, and choosing one re-levels them (`drawSculptPower`).
    const mixed = doc.createElement('option');
    mixed.value = 'mixed';
    mixed.textContent = 'Mixed';
    mixed.disabled = true;
    mixed.hidden = true;
    power.append(mixed);
    this.sculptPowerMixed = mixed;
    for (let p = DISPLACEMENT_POWER_MIN; p <= DISPLACEMENT_POWER_MAX; p++) {
      const o = doc.createElement('option');
      const n = gridSide(p) - 1;
      o.value = String(p);
      o.textContent = `${p} (${n}×${n})`;
      power.append(o);
    }
    power.addEventListener('change', () => {
      power.blur();
      if (power.value === 'mixed') return;
      const to = Number(power.value);
      if (this.selectedDisplacementPower() !== null) this.sculptRelevel(0, to);   // the selection's displacements re-levelled
      this.sculptPower = to;
      this.sculptUi();
      this.drawApplyWhat();
    });
    this.sculptPowerSel = power;
    levels.append(power,
      this.button('sculptLevelDown', 'Level Down', 'Level Down: the selected displacements one subdivision coarser (the points it keeps stay where they are; the detail between them is let go)', () => this.sculptRelevel(-1)),
      this.button('sculptLevelUp', 'Level Up', 'Level Up: the selected displacements one subdivision finer (their shape kept, spread over the new points)', () => this.sculptRelevel(1)));
    const act = doc.createElement('span');
    act.className = 'fx-sculpt-actions';
    act.append(
      this.button('displace', 'Create Subdivision', 'Create Subdivision: the selected four-sided faces made displacements at the Subdivision Level chosen -- or re-levelled to them, their shape kept', () => this.sculptApply()),
      // Bake (the Forge's owner (crispy, OT.R112), 2026-12-06: "add a bake subdivision button, in the displacment row").
      this.button('bakedisplace', 'Bake Subdivision', 'Bake Subdivision: the selected displacements made plain geometry -- each grid cell a four-sided face where it stands now, its texture and colours kept -- to edit as any faces; the displacement goes', () => this.sculptBake()),
      this.button('undisplace', 'Remove Subdivision', 'Remove Subdivision: the selected faces’ displacements taken off -- the plain faces drawn again', () => this.sculptRemove()));
    // In the Tool Properties panel with the brush, now Displacement is a tool (the Forge's owner (crispy, OT.R112), 2026-12-05: "since now
    // displacment is a tool and not a mode, you can move some of those mode properties into the tool properties section").
    // Subdivisions and Displacement over the brush's rows (the Forge's owner (crispy, OT.R112), 2026-12-06: "move the displacment row and
    // subdivisions row above the displacement mode row").
    // Subdivisions under Displacement (2026-12-06: "move subdivisions row belowe the displacment row").
    this.sculptBrushPanel([
      // Subdivision naming (the Forge's owner (crispy, OT.R112), 2026-12-07: "Lets rename displacment, and use subdivisions naming").
      ['Subdivision Actions', 'Create Subdivision on the selected four-sided faces at the Subdivision Level chosen, Bake it into plain faces, or Remove Subdivision from them', act],
      ['Subdivision Level', 'The level Create Subdivision makes (2^level cells a side); Level Down / Up re-level the selected ones', levels],
      // Called Sculpt Brush (the Forge's owner (crispy, OT.R112), 2026-12-07: "call displacment mode Sculpt Brush").
      ['Sculpt Brush', 'What a press or drag does to the surface under the brush: choose one to sculpt (Esc, back to Select)', modes]], []);
  }

  /** The sculpt brush's settings in the Tool panel, as the vertex brush's (`.fx-brush-panel`): shown on the Displacement layer. */
  private sculptBrushPanel(before: [string, string, HTMLElement][], after: [string, string, HTMLElement][]): void {
    const doc = this.deps.doc;
    const panel = doc.createElement('div');
    panel.className = 'fx-ai-legend fx-create-panel fx-sculpt-panel fx-brush-panel';
    panel.dataset['toolName'] = 'Sculpt';                             // the Tool Properties heading's name (the Forge's owner (crispy, OT.R112), 2026-12-07: "call it the sculpt tool")                       // the Tool Properties heading's name (`../toolSettingsDock`)
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Sculpt brush');
    panel.hidden = true;
    const row = (label: string, note: string, ...kids: HTMLElement[]): HTMLElement => {
      const r = doc.createElement('label');
      r.className = 'fx-tool-popup-row fx-shape-setting';
      r.title = note;
      const word = doc.createElement('span');
      word.textContent = label;
      const wrap = doc.createElement('span');
      wrap.className = 'fx-shape-num';
      wrap.append(...kids);
      r.append(word, wrap);
      return r;
    };
    // A row of buttons: a div, not a label (a label's click would press its first button).
    const buttonRow = ([label, note, kid]: [string, string, HTMLElement]): HTMLElement => {
      const r = row(label, note, kid);
      const d = doc.createElement('div');
      d.className = r.className;
      d.title = note;
      d.append(...r.childNodes);
      return d;
    };
    const unit = (text = ''): HTMLElement => { const u = doc.createElement('span'); u.className = 'fx-shape-unit'; u.textContent = text; return u; };
    const level = doc.createElement('select');
    level.className = 'fx-select';
    level.setAttribute('aria-label', 'Brush Detail');
    const levelOptions: [string, string][] = [['finest', 'Finest']];
    for (let l = 0; l <= DISPLACEMENT_POWER_MAX; l++) levelOptions.push([String(l), l === 0 ? '0 (corners)' : String(l)]);
    for (const [value, text] of levelOptions) { const o = doc.createElement('option'); o.value = value; o.textContent = text; level.append(o); }
    level.addEventListener('change', () => { this.sbrush.level = level.value === 'finest' ? null : Number(level.value); this.sculptChanged(); level.blur(); });
    const radius = doc.createElement('input');
    radius.type = 'range';
    radius.min = '0'; radius.max = String(RADIUS_SLIDER_STEPS); radius.step = '1';
    radius.setAttribute('aria-label', 'Radius');
    const radiusNum = unit();
    radius.addEventListener('input', () => { this.sculptRadiusM = radiusOfSlider(Number(radius.value)); this.sculptChanged(); });
    const strength = doc.createElement('input');
    strength.type = 'range';
    strength.min = '1'; strength.max = '100'; strength.step = '1';
    strength.setAttribute('aria-label', 'Strength');
    const strengthNum = unit();
    strength.addEventListener('input', () => { this.sbrush.strength = Number(strength.value) / 100; this.sculptChanged(); });
    const falloff = doc.createElement('select');
    falloff.className = 'fx-select';
    falloff.setAttribute('aria-label', 'Falloff');
    for (const f of VERTEX_FALLOFFS) { const o = doc.createElement('option'); o.value = f.value; o.textContent = f.label; falloff.append(o); }
    falloff.addEventListener('change', () => { this.sbrush.falloff = falloff.value as VertexFalloff; this.sculptChanged(); falloff.blur(); });
    const normal = doc.createElement('select');
    normal.className = 'fx-select';
    normal.setAttribute('aria-label', 'Normal Mode');
    for (const n of SCULPT_NORMAL_MODES) { const o = doc.createElement('option'); o.value = n.value; o.textContent = n.label; normal.append(o); }
    normal.addEventListener('change', () => { this.sbrush.normal = normal.value as SculptNormalMode; this.sculptChanged(); normal.blur(); });
    const height = doc.createElement('input');
    height.type = 'number';
    height.step = '0.1';
    height.className = 'fx-num';                               // the panels' number field (`fx-input` is the viewport's, full-size)
    height.setAttribute('aria-label', 'Height');
    height.addEventListener('change', () => { const v = Number(height.value); if (Number.isFinite(v)) { this.sbrush.heightM = v; this.sculptChanged(); } });
    // Noise's size and Terrace's step, each shown with its brush.
    const metres = (label: string, least: number, set: (v: number) => void): HTMLInputElement => {
      const i = doc.createElement('input');
      i.type = 'number';
      i.step = '0.1';
      i.min = String(least);
      i.className = 'fx-num';
      i.setAttribute('aria-label', label);
      i.addEventListener('change', () => { const v = Number(i.value); if (Number.isFinite(v) && v >= least) { set(v); this.sculptChanged(); } });
      return i;
    };
    const noise = metres('Noise Size', 0.1, (v) => { this.sbrush.noiseM = v; });
    const noiseRow = row('Noise Size', 'Noise: how big its bumps are across, in metres (how high, the Strength)', noise, unit('m'));
    const step = metres('Step Height', 0.1, (v) => { this.sbrush.stepM = v; });
    const stepRow = row('Step Height', 'Terrace: how far apart its ledges are, in metres', step, unit('m'));
    const heightRow = row('Height', 'Set’s height, in metres off the face the displacement was made from', height, unit('m'));
    // No title row (the Forge's owner (crispy, OT.R112), 2026-12-06: "remove the first row of each of these tool properties, they do nothing"),
    // and no Mode row (2026-12-07: "remove the sculpt mode and row"): a Sculpt Brush chosen is the brush's, Esc back to Select.
    panel.append(...before.map(buttonRow),
      row('Brush Detail', 'How fine a detail the brush moves on a subdivided face: Finest moves every point; a coarser level moves its own points and carries the change to the finer ones between, so the broad shape changes and the finer detail rides on it (0: the corners alone)', level),
      row('Radius', 'How far the brush reaches round the point under it, in metres (every grid point within it moves, by the falloff)', radius, radiusNum),
      row('Strength', 'How much one dab moves a point at the brush’s centre (the falloff takes it down to 0 at the radius)', strength, strengthNum),
      row('Falloff', 'How the brush fades from its centre to its radius: Smooth, Linear, or Constant (all of it at full)', falloff),
      row('Normal Mode', 'The way Raise, Lower and Move push: Average (each point along the surface under it), or every point the same way -- Screen (toward you), Mouse Down (the surface where the stroke was pressed, all stroke long), or the world X, Y or Z -- sideways off the surface too', normal),
      heightRow, noiseRow, stepRow,
      ...after.map(buttonRow));
    (this.deps.settingsHost?.() ?? this.deps.statusHost).append(panel);
    this.sculptPanel = panel;
    this.sculptFields = { level, radius, radiusNum, strength, strengthNum, falloff, normal, height, heightRow, noise, noiseRow, step, stepRow };
    this.sculptUi();
  }

  /** The Displacement layer's tabs, Subdivisions and panel as the brush stands. */
  private sculptUi(): void {
    for (const [mode, b] of this.sculptModeTabs) {
      const on = this.tool === 'paint' && mode === this.sbrush.mode;   // Select (the default): none pressed
      b.classList.toggle('is-on', on);
      this.sculptPaletteBtns.get(mode)?.classList.toggle('is-on', on);   // the palette's twin likewise
      b.setAttribute('aria-selected', String(on));
    }
    this.drawSculptPower();
    if (this.sculptPanel) this.sculptPanel.hidden = !(this.active && this.sculptOn);
    const f = this.sculptFields;
    if (!f) return;
    f.level.value = this.sbrush.level === null ? 'finest' : String(this.sbrush.level);
    f.radius.value = String(sliderOfRadius(this.sculptRadiusM));
    f.radiusNum.textContent = `${this.sculptRadiusM < 10 ? this.sculptRadiusM.toFixed(1) : Math.round(this.sculptRadiusM)} m`;
    f.strength.value = String(Math.round(this.sbrush.strength * 100));
    f.strengthNum.textContent = `${Math.round(this.sbrush.strength * 100)} %`;
    f.falloff.value = this.sbrush.falloff;
    f.normal.value = this.sbrush.normal;
    if (this.deps.doc.activeElement !== f.height) f.height.value = String(this.sbrush.heightM);
    f.heightRow.hidden = this.sbrush.mode !== 'set';
    if (this.deps.doc.activeElement !== f.noise) f.noise.value = String(this.sbrush.noiseM);
    if (this.deps.doc.activeElement !== f.step) f.step.value = String(this.sbrush.stepM);
    f.noiseRow.hidden = this.sbrush.mode !== 'noise';
    f.stepRow.hidden = this.sbrush.mode !== 'terrace';
  }

  /** The sculpt brush changed: its rows, the cursor and the ring drawn as it now is. */
  private sculptChanged(): void {
    this.sculptUi();
    this.paintUi();
    this.hoverKey = '';
    this.drawHover();
  }

  /**
   * The Displacement tool on (its tab lit, its rows and brush, a press the brush's) or off (Select again, the
   * selection's gizmo back). On the Geometry layer alone: the Collision, Texture and Vertex Paint layers have no tab.
   */
  private setDisplacementTool(on: boolean): void {
    if (on === this.sculptOn) return;
    if (on && (this.textureOn || this.vertexOn)) this.setPaintLayerTool(null, true);
    if (on) {
      if (this.blockOn) this.setBlockOn(false);
      if (this.knifeOn) this.setKnife(false);
      if (this.lineTool) this.setLineTool(null);
      this.endStroke();
      this.setSculptOn(true);
      // Select the default, as the Texture and Vertex Paint tools' (the Forge's owner (crispy, OT.R112), 2026-12-06: "do the same for displacment
      // mode(default select)"): Paint in its Mode row (pressed again, or Esc, back to Select); the toolbar's Select leaves.
      this.tool = 'select';
      this.drawSelection();
    } else {
      this.setSculptOn(false);
      this.tool = 'select';
      this.drawSelection();
    }
    this.hoverKey = '';
    this.drawHover();
    this.collisionUi();
    this.drawBar();
    if (on) {
      const where = this.sel.objects.size ? ' on the selection alone' : '';
      this.deps.say(`Displacement${where}: Sculpt to shape any mesh, or Create Subdivision on four-sided faces for finer detail first (Ctrl smooths); Select on the toolbar leaves`);
    }
    this.deps.onLayer?.();
  }

  /** The Displacement tool's state on or off: its stroke ended, its panel shown or hidden. */
  private setSculptOn(on: boolean): void {
    if (on === this.sculptOn) return;
    if (!on) { this.endSculptStroke(); this.showPaintTip(null); }
    this.sculptOn = on;
    this.sculptUi();
  }

  /** A Displacement Mode tab: the mode the brush paints in (only chosen: the tool is left as it is). */
  private pickSculptMode(mode: SculptMode): void {
    this.sbrush.mode = mode;
    // A brush chosen is the sculpt (the Forge's owner (crispy, OT.R112), 2026-12-07: "When a user clicks on a discplament mode it goes into the
    // sculpt interaction, when pressing esc it goes to the default mode").
    if (this.tool !== 'paint') this.setTool('paint');
    this.sculptChanged();
    this.deps.say(SCULPT_MODE_INFO[mode].title);
  }

  private sculptLevelWords(): string { return this.sbrush.level === null ? 'each face at its finest level' : `level ${this.sbrush.level}`; }
  /** The sculpt brush's radius in map units. */
  private sculptRadius(): number { return this.sculptRadiusM / (this.forMap?.metersPerUnit ?? 1); }
  private toMetres(units: number): number { return Math.round(units * (this.forMap?.metersPerUnit ?? 1) * 100) / 100; }

  /**
   * The displaced faces a dab at `centre` may reach, by object: within the selection where there is one (its objects;
   * in Face mode its faces; in Point and Edge mode the faces at its points), each face's box -- its corners', grown by
   * its highest lift -- meeting the brush's sphere.
   */
  private sculptReach(centre: readonly number[], r: number): { o: GeoObject; faces: number[] }[] {
    const index = this.faceIndex();
    if (!index) return [];
    const scope = this.vertexScope();
    const out: { o: GeoObject; faces: number[] }[] = [];
    for (const { object: o, faces } of index.entries) {
      const sc = scope ? scope.get(o.id) : null;
      if (scope && !sc) continue;
      const m = o.mesh;
      const fs: number[] = [];
      for (const f of faces) {
        const face = m.faces[f];
        if (!isDisplaced(face)) continue;
        if (sc?.faces && !sc.faces.has(f)) continue;
        if (sc?.verts && !face.corners.some((c) => sc.verts!.has(m.cVert[c]!))) continue;
        let lift = 0;
        for (const h of face.disp.heights) lift = Math.max(lift, Math.abs(h));
        let d2 = 0;
        for (let k = 0; k < 3; k++) {
          let lo = Infinity, hi = -Infinity;
          for (const c of face.corners) { const x = m.verts[m.cVert[c]! * 3 + k]!; lo = Math.min(lo, x); hi = Math.max(hi, x); }
          lo -= lift; hi += lift;
          const x = centre[k]!, d = x < lo ? lo - x : x > hi ? x - hi : 0;
          d2 += d * d;
        }
        if (d2 <= r * r) fs.push(f);
      }
      if (fs.length) out.push({ o, faces: fs });
    }
    return out;
  }

  /**
   * The face under `n` for the sculpt brush: the pick index's, but a displaced face a stroke has reshaped is tried where
   * it stands now (the index holds it where it stood when the world was last drawn), so the brush rides the surface as
   * it rises.
   */
  private sculptPick(n: Vector2): Hit | null {
    if (!this.geo) return null;
    const ray = this.rayAt(n, this.deps.camera());
    let best = pickFace(this.geo, ray, this.index);
    const ss = this.sstroke;
    if (!ss || (!ss.changed.size && !ss.points.size)) return best;
    if (best && ss.changed.get(best.object.mesh)?.has(best.face)) best = null;   // where it stood before the stroke
    // The plain faces on points the stroke moved, where they stand now (`./meshSculpt`).
    for (const [m, e] of ss.points) {
      if (!e.moved.size) continue;
      const faces = new Set<number>();
      for (const v of e.moved) for (const f of e.topo.faces.get(v) ?? []) if (!isDisplaced(m.faces[f])) faces.add(f);
      if (best && best.object.mesh === m && faces.has(best.face)) best = null;
      for (const f of faces) {
        const ps = facePoints(m, f);
        for (const [a, b, c] of ps.length === 3 ? [[0, 1, 2] as [number, number, number]] : triangulate(ps)) {
          const t = rayTriangle(ray, ps[a]!, ps[b]!, ps[c]!);
          if (t === null || (best && t >= best.t)) continue;
          const o = this.ownerOf(m, f);
          if (o) best = { object: o, face: f, t, at: add(ray.origin, scale(ray.dir, t)) };
        }
      }
    }
    for (const [m, grids] of ss.grids) {
      const e = ss.meshes.get(m)!;
      for (const [f, { grid: g, min, max }] of grids) {
        const o = e.owners.get(f);
        if (!o || !rayMeetsBox(ray, min, max)) continue;
        for (const [a, b, c] of g.triangles) {
          const t = rayTriangle(ray, g.points[a]!, g.points[b]!, g.points[c]!);
          if (t !== null && (!best || t < best.t)) best = { object: o, face: f, t, at: add(ray.origin, scale(ray.dir, t)) };
        }
      }
    }
    return best;
  }

  /**
   * The plain faces' points a dab at `centre` may move, by object (`./meshSculpt`): the points of the faces with no
   * displacement whose box the brush reaches, bound by the selection as the grids are. With `topoOf` (a stroke's), a point
   * on a face the selection leaves out is held, so the selection's edge stays where it is.
   */
  private plainReach(centre: readonly number[], r: number, topoOf?: (m: EditMesh) => MeshTopology): { o: GeoObject; verts: number[] }[] {
    const index = this.faceIndex();
    if (!index) return [];
    const scope = this.vertexScope();
    // The selection's faces by mesh (an object's all, a Face selection's own): a point is the brush's when every face at it is.
    let allowed: Map<EditMesh, Set<number>> | null = null;
    if (scope && topoOf) {
      allowed = new Map();
      for (const [id, sc] of scope) {
        if (sc.verts) continue;
        const o = this.objectById(id);
        if (!o) continue;
        let set = allowed.get(o.mesh);
        if (!set) { set = new Set(); allowed.set(o.mesh, set); }
        for (const f of sc.faces ?? objectFaces(o)) set.add(f);
      }
    }
    const out: { o: GeoObject; verts: number[] }[] = [];
    for (const { object: o, faces } of index.near(centre, r)) {
      const sc = scope ? scope.get(o.id) : null;
      if (scope && !sc) continue;
      const m = o.mesh;
      const vs = new Set<number>();
      for (const f of faces) {
        const face = m.faces[f];
        if (!face || isDisplaced(face)) continue;
        if (sc?.faces && !sc.faces.has(f)) continue;
        let d2 = 0;
        for (let k = 0; k < 3; k++) {
          let lo = Infinity, hi = -Infinity;
          for (const c of face.corners) { const x = m.verts[m.cVert[c]! * 3 + k]!; lo = Math.min(lo, x); hi = Math.max(hi, x); }
          const x = centre[k]!, d = x < lo ? lo - x : x > hi ? x - hi : 0;
          d2 += d * d;
        }
        if (d2 <= r * r) for (const c of face.corners) vs.add(m.cVert[c]!);
      }
      let list = [...vs];
      if (sc?.verts) list = list.filter((v) => sc.verts!.has(v));
      else if (allowed && topoOf) {
        const a = allowed.get(m), topo = topoOf(m);
        list = list.filter((v) => (topo.faces.get(v) ?? []).every((f) => a?.has(f)));
      }
      if (list.length) out.push({ o, verts: list });
    }
    return out;
  }

  /** The stroke's record of mesh `m`'s plain points: its topology read once (`./meshSculpt` `meshTopology`). */
  private strokePoints(m: EditMesh): { topo: MeshTopology; moved: Set<number>; flat: Map<number, boolean>; pending: Set<number> } {
    const ss = this.sstroke!;
    let e = ss.points.get(m);
    if (!e) { e = { topo: meshTopology(m), moved: new Set(), flat: new Map(), pending: new Set() }; ss.points.set(m, e); }
    return e;
  }

  /** The plain points `plainReach` gave, by mesh, each once (two objects of a map's world may share a point). */
  private plainByMesh(plain: readonly { o: GeoObject; verts: number[] }[]): Map<EditMesh, number[]> {
    const out = new Map<EditMesh, Set<number>>();
    for (const { o, verts } of plain) {
      let set = out.get(o.mesh);
      if (!set) { set = new Set(); out.set(o.mesh, set); }
      for (const v of verts) set.add(v);
    }
    return new Map([...out].map(([m, set]) => [m, [...set]]));
  }

  /** The object a face of mesh `m` is drawn in: its own object, or the map world's node of its group. */
  private ownerOf(m: EditMesh, f: number): GeoObject | undefined {
    const g = m.faces[f]?.group;
    return this.geo?.objects.find((o) => o.mesh === m && (o.group === undefined || o.group === g));
  }

  /**
   * Points a dab or a drag moved on mesh `m`: kept for the stroke's end; a displaced face on them reshaped (its grid
   * follows its base, its seams sewn); the frame's live draw asked for.
   */
  private pointsMoved(m: EditMesh, verts: readonly number[]): void {
    const ss = this.sstroke;
    if (!ss || !verts.length) return;
    const e = this.strokePoints(m);
    for (const v of verts) { e.moved.add(v); e.pending.add(v); }
    const grids = new Set<number>();
    for (const v of verts) for (const f of e.topo.faces.get(v) ?? []) if (isDisplaced(m.faces[f])) grids.add(f);
    if (grids.size) {
      let me = ss.meshes.get(m);
      if (!me) { me = { plan: sewPlan(m), ctx: this.ctxOf(m), owners: new Map() }; ss.meshes.set(m, me); }
      for (const f of grids) { const o = me.owners.get(f) ?? this.ownerOf(m, f); if (o) me.owners.set(f, o); }
      this.sculptReshaped(m, [...grids]);
    }
    if (ss.queued) return;
    ss.queued = true;
    requestAnimationFrame(() => this.drawSculptLive());
  }

  /** A brush the viewport can size: the Sculpt or Vertex Paint tool on. */
  private brushSizing(): boolean { return this.active && (this.sculptOn || this.vertexOn); }

  /**
   * Shift + middle press while a brush is on: the brush sized by the drag (`brushAdjustMove`) -- up and down its radius,
   * left and right its strength -- before the camera's pan takes the middle button. True when it took the press.
   */
  private brushAdjustDown(e: PointerEvent): boolean {
    if (e.button !== 1 || !e.shiftKey || !this.brushSizing()) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.endStroke();
    const vertex = this.vertexOn && !this.sculptOn;
    this.brushAdjust = {
      id: e.pointerId, x: e.clientX, y: e.clientY, vertex, axis: null,
      r0: vertex ? this.vertexRadiusM : this.sculptRadiusM, s0: vertex ? this.vbrush.strength : this.sbrush.strength,
    };
    try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
    this.brushAdjustTip();
    return true;
  }

  /** The sizing drag: up the screen a larger radius, right a stronger brush -- one of the two, by the way it first went. */
  private brushAdjustMove(e: PointerEvent): void {
    const a = this.brushAdjust;
    if (!a) return;
    const dx = e.clientX - a.x, dy = a.y - e.clientY;
    if (!a.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < BRUSH_ADJUST_LOCK_PX_ADAPTATION) return;
      a.axis = Math.abs(dy) >= Math.abs(dx) ? 'radius' : 'strength';
    }
    if (a.axis === 'radius') {
      const t = Math.max(0, Math.min(RADIUS_SLIDER_STEPS, Math.round(sliderOfRadius(a.r0) + dy * BRUSH_ADJUST_RADIUS_STEPS_PER_PX_ADAPTATION)));
      this.setBrushValues(a.vertex, radiusOfSlider(t), a.s0);
    } else {
      this.setBrushValues(a.vertex, a.r0, Math.max(0.01, Math.min(1, Math.round((a.s0 + dx * BRUSH_ADJUST_STRENGTH_PER_PX_ADAPTATION) * 100) / 100)));
    }
  }

  /** The brush's radius (metres) and strength set, its panel, ring and tip drawn as they now are. */
  private setBrushValues(vertex: boolean, radiusM: number, strength: number): void {
    if (vertex) { this.vertexRadiusM = radiusM; this.vbrush.strength = strength; this.vertexBrushChanged(); }
    else { this.sculptRadiusM = radiusM; this.sbrush.strength = strength; this.sculptChanged(); }
    if (this.brushAdjust) this.brushAdjustTip();
  }

  private brushAdjustTip(): void {
    const a = this.brushAdjust;
    if (!a) return;
    const r = a.vertex ? this.vertexRadiusM : this.sculptRadiusM, s = a.vertex ? this.vbrush.strength : this.sbrush.strength;
    const radius = `Radius ${r < 10 ? r.toFixed(1) : Math.round(r)} m`, strength = `Strength ${Math.round(s * 100)} %`;
    this.showPaintTip(a.axis === 'radius' ? `${radius} -- Esc puts it back` : a.axis === 'strength' ? `${strength} -- Esc puts it back`
      : `${radius} · ${strength} -- drag up / down: radius, left / right: strength`);
  }

  /** A stroke starts: its first dab laid where the pointer is. */
  private beginSculptStroke(e: PointerEvent, n: Vector2): void {
    if (!this.drawn || !this.sources.size) this.redrawWorld();   // the drawn draws a stroke writes into live
    this.sstroke = {
      pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY, smooth: e.ctrlKey || e.metaKey, target: null, warned: false, grab: null, pressDir: null,
      meshes: new Map(), changed: new Map(), pending: new Map(), queued: false, slots: null, touched: new Set(), grids: new Map(),
      points: new Map(), plane: null, partMeshes: null, rampFrom: null, rampTo: null,
    };
    if (this.sculptModeNow() === 'move') this.grabSculptAt(n, e); else this.dabSculptAt(n);
    try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
  }

  /** A dab where the pointer is at `n`: the displaced faces in reach sculpted (`./displacement` `sculpt`), their seams sewn. */
  private dabSculptAt(n: Vector2): void {
    if (!this.sstroke) return;
    const hit = this.sculptPick(n);
    if (hit) this.dabSculptHit(hit);
  }

  /** A dab centred at `hit` (the pointer's pick, or an agent's point): the displaced faces in reach sculpted, their seams sewn. */
  private dabSculptHit(hit: { object: GeoObject; face: number; at: readonly number[] }): void {
    const ss = this.sstroke;
    if (!ss) return;
    const r = this.sculptRadius();
    const mode = this.sculptModeNow();
    if (mode === 'flatten' && ss.target === null) {
      // Flatten's height: the surface's where the stroke starts (on a plain face, the base: 0).
      ss.target = nearestGridHeight(hit.object.mesh, hit.face, hit.at, this.ctxOf(hit.object.mesh))?.height ?? 0;
    }
    // Ramp: the press is its start, the drag its end; it is laid on release (`layRamp`).
    if (mode === 'ramp') {
      if (!ss.plane) ss.plane = { point: [...hit.at], normal: this.sculptDirection(hit, r) };
      if (!ss.rampFrom) ss.rampFrom = [hit.at[0]!, hit.at[1]!, hit.at[2]!]; else ss.rampTo = [hit.at[0]!, hit.at[1]!, hit.at[2]!];
      return;
    }
    const mpu = this.forMap?.metersPerUnit ?? 1;
    const reach = this.sculptReach(hit.at, r);
    const plain = this.plainReach(hit.at, r, (m) => this.strokePoints(m).topo);
    if (!reach.length && !plain.length) {
      if (!ss.warned && this.sel.objects.size) { ss.warned = true; this.deps.say('Displacement: nothing under the brush in the selection -- the brush sculpts the selection alone (Esc clears it)', true); }
      return;
    }
    // Flatten's plane on plain points: where the stroke started, square to the way the brush pushes there.
    // Terrace's way up likewise, held all stroke long.
    if ((mode === 'flatten' || mode === 'terrace') && ss.plane === null) ss.plane = { point: [...hit.at], normal: this.sculptDirection(hit, r) };
    const brush: SculptBrush = {
      centre: hit.at, radius: r, falloff: this.sbrush.falloff, mode,
      // A set way (X, Y, Z, Screen, Mouse Down) every point pushed that way, sideways too; Average each point along its own.
      ...(this.sbrush.normal !== 'average' ? { direction: this.sculptDirection(hit, r) } : {}),
      amount: this.sbrush.strength * r * SCULPT_LIFT_PER_DAB_ADAPTATION, rate: this.sbrush.strength * SCULPT_RATE_PER_DAB_ADAPTATION,
      ...(this.sbrush.level !== null ? { level: this.sbrush.level } : {}),
      target: mode === 'set' ? this.sbrush.heightM / mpu : ss.target ?? 0,
      noiseSize: this.sbrush.noiseM / mpu, seed: 0, step: this.sbrush.stepM / mpu,
      ...(mode === 'terrace' && ss.plane ? { up: ss.plane.normal } : {}),
    };
    const byMesh = new Map<EditMesh, { o: GeoObject; faces: number[] }[]>();
    for (const x of reach) { const l = byMesh.get(x.o.mesh); if (l) l.push(x); else byMesh.set(x.o.mesh, [x]); }
    for (const [m, list] of byMesh) {
      let e = ss.meshes.get(m);
      if (!e) { e = { plan: sewPlan(m), ctx: this.ctxOf(m), owners: new Map() }; ss.meshes.set(m, e); }
      for (const { o, faces } of list) for (const f of faces) e.owners.set(f, o);
      const changed = sculpt(m, list.flatMap((x) => x.faces), brush, e.ctx);
      this.sculptReshaped(m, changed);
    }
    // The plain faces' points (`./meshSculpt`): their corners' shading read before they first move.
    if (plain.length && (mode === 'set' || mode === 'erase')) {
      if (!reach.length && !ss.warned) { ss.warned = true; this.deps.say(`Displacement: ${SCULPT_MODE_INFO[mode].label} measures from a displacement's base, which a plain mesh has not -- Flatten or Smooth it, or Create Subdivision first`, true); }
      return;
    }
    for (const [m, vs] of this.plainByMesh(plain)) {
      const e = this.strokePoints(m);
      cornerShading(m, vs.filter((v) => !e.moved.has(v)), e.topo, e.flat);
      this.pointsMoved(m, sculptPoints(m, vs, brush, e.topo, ss.plane));
    }
  }

  /**
   * Move's press: the points under the brush taken (`./displacement` `grabDisplacements`), and how far a pixel of drag
   * lifts them: the surface's normal there as the screen shows it -- or, seen end on, up the screen.
   */
  private grabSculptAt(n: Vector2, e: PointerEvent): void {
    const ss = this.sstroke;
    if (!ss) return;
    const hit = this.sculptPick(n);
    if (!hit) return;
    const held = this.grabSculptHit(hit);
    if (!held) return;
    const { holds, points, axis, r } = held;
    const cam = this.deps.camera();
    const rect = this.deps.input.getBoundingClientRect();
    const px = (p: readonly number[]): [number, number] => { const v = new Vector3(p[0], p[1], p[2]).project(cam); return [(v.x + 1) / 2 * rect.width, (1 - v.y) / 2 * rect.height]; };
    const a = px(hit.at);
    const b = px(add(hit.at, scale(axis, r)));
    const up = cam.up.clone().applyQuaternion(cam.quaternion);
    const c = px(add(hit.at, scale([up.x, up.y, up.z], r)));
    const along: [number, number] = [(b[0] - a[0]) / r, (b[1] - a[1]) / r];
    const upPx = Math.hypot(c[0] - a[0], c[1] - a[1]) / r;
    // The normal seen nearly end on (looking straight down on the ground): up the screen lifts, at the screen's scale there.
    const perUnit: [number, number] = Math.hypot(along[0], along[1]) >= SCULPT_MOVE_END_ON_ADAPTATION * upPx ? along : [0, -upPx];
    ss.grab = { holds, points, x: e.clientX, y: e.clientY, perUnit };
  }

  /** Move's hold at `hit` (the pointer's pick, or an agent's point): the points under the brush taken, the way they go, the radius. */
  private grabSculptHit(hit: { object: GeoObject; face: number; at: readonly number[] }): { holds: Map<EditMesh, DisplacementGrab[]>; points: Map<EditMesh, PointHold>; axis: Vec3; r: number } | null {
    const ss = this.sstroke;
    if (!ss) return null;
    const r = this.sculptRadius();
    const reach = this.sculptReach(hit.at, r);
    const plain = this.plainReach(hit.at, r, (m) => this.strokePoints(m).topo);
    if (!reach.length && !plain.length) {
      if (this.sel.objects.size) { ss.warned = true; this.deps.say('Displacement: nothing under the brush in the selection -- the brush sculpts the selection alone (Esc clears it)', true); }
      return null;
    }
    const axis = this.sculptDirection(hit, r);
    const brush = { centre: hit.at, radius: r, falloff: this.sbrush.falloff, ...(this.sbrush.normal !== 'average' ? { direction: axis } : {}), ...(this.sbrush.level !== null ? { level: this.sbrush.level } : {}) };
    const holds = new Map<EditMesh, DisplacementGrab[]>();
    for (const { o, faces } of reach) {
      const m = o.mesh;
      let me = ss.meshes.get(m);
      if (!me) { me = { plan: sewPlan(m), ctx: this.ctxOf(m), owners: new Map() }; ss.meshes.set(m, me); }
      for (const f of faces) me.owners.set(f, o);
      const got = grabDisplacements(m, faces, brush, me.ctx);
      if (got.length) holds.set(m, [...(holds.get(m) ?? []), ...got]);
    }
    // The plain faces' points under the brush, held where they stand (`./meshSculpt` `holdPoints`).
    const points = new Map<EditMesh, PointHold>();
    for (const [m, vs] of this.plainByMesh(plain)) {
      const e = this.strokePoints(m);
      cornerShading(m, vs.filter((v) => !e.moved.has(v)), e.topo, e.flat);
      const held = holdPoints(m, vs, brush, e.topo);
      if (held.verts.length) points.set(m, held);
    }
    return holds.size || points.size ? { holds, points, axis, r } : null;
  }

  /** The surface's normal at `hit`: its displaced grid's at the nearest point, else the face's. */
  private sculptNormalAt(hit: { object: GeoObject; face: number; at: readonly number[] }): Vec3 {
    const m = hit.object.mesh;
    const got = nearestGridHeight(m, hit.face, hit.at, this.ctxOf(m));
    if (got) return displacementGrid(m, hit.face, this.ctxOf(m)).normals[got.point]!;
    return normalize(faceNormal(m, hit.face));
  }

  /** The way the brush pushes at `hit` (radius `r`), by its Normal Mode (`SCULPT_NORMAL_MODES`): a unit vector. */
  private sculptDirection(hit: { object: GeoObject; face: number; at: readonly number[] }, r: number): Vec3 {
    if (this.agentPush) return this.agentPush;               // the agent's own way (`geometry.sculpt` direction)
    const mode = this.sbrush.normal;
    if (mode === 'x') return [1, 0, 0];
    if (mode === 'y') return [0, 1, 0];
    if (mode === 'z') return [0, 0, 1];
    if (mode === 'screen') { const v = this.deps.camera().getWorldDirection(new Vector3()); return [-v.x, -v.y, -v.z]; }
    if (mode === 'press') {
      const ss = this.sstroke;
      if (ss) return (ss.pressDir ??= this.sculptNormalAt(hit));
      return this.sculptNormalAt(hit);
    }
    // Average: the grids' normals within the radius, each by the falloff.
    let sum: Vec3 = [0, 0, 0];
    for (const { o, faces } of this.sculptReach(hit.at, r)) {
      for (const f of faces) {
        const g = this.sstroke?.grids.get(o.mesh)?.get(f)?.grid ?? displacementGrid(o.mesh, f, this.ctxOf(o.mesh));
        g.points.forEach((p, k) => {
          const w = falloffWeight(Math.hypot(p[0] - hit.at[0]!, p[1] - hit.at[1]!, p[2] - hit.at[2]!), r, this.sbrush.falloff);
          if (w > 0) sum = add(sum, scale(g.normals[k]!, w));
        });
      }
    }
    return length(sum) > 1e-9 ? normalize(sum) : this.sculptNormalAt(hit);
  }

  /** Move's drag to (`x`, `y`): the held points lifted by the drag along the screen's normal, from where they were taken. */
  private moveSculptTo(x: number, y: number): void {
    const ss = this.sstroke, g = ss?.grab;
    if (!ss || !g) return;
    const [ux, uy] = g.perUnit;
    const len2 = ux * ux + uy * uy;
    if (!(len2 > 0)) return;
    // Strength the share of the drag the points follow, as every brush's strength is how much it does (the Forge's owner (crispy, OT.R112),
    // 2026-12-07: "all the brushes should be consistent and work the same").
    const lift = (((x - g.x) * ux + (y - g.y) * uy) / len2) * this.sbrush.strength;
    for (const [m, grabs] of g.holds) this.sculptReshaped(m, moveGrab(m, grabs, lift));
    for (const [m, held] of g.points) this.pointsMoved(m, movePoints(m, held, lift));
  }

  /** A dab's or a move's reshaped faces on mesh `m`: their seams sewn, the stroke's sets and grids kept, the frame's live draw asked for. */
  private sculptReshaped(m: EditMesh, changed: number[]): void {
    const ss = this.sstroke;
    const e = ss?.meshes.get(m);
    if (!ss || !e || !changed.length) return;
    const sewn = sewDisplacements(m, e.plan, changed);
    for (const set of [ss.changed, ss.pending]) {
      let s = set.get(m);
      if (!s) { s = new Set(); set.set(m, s); }
      for (const f of changed) s.add(f);
      for (const f of sewn) s.add(f);
    }
    // The grids as they now stand, once: the next dab's pick and the frame's live draw read them.
    let grids = ss.grids.get(m);
    if (!grids) { grids = new Map(); ss.grids.set(m, grids); }
    for (const f of new Set([...changed, ...sewn])) {
      const grid = displacementGrid(m, f, e.ctx);
      const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const q of grid.points) for (let k = 0; k < 3; k++) { if (q[k]! < min[k]!) min[k] = q[k]!; if (q[k]! > max[k]!) max[k] = q[k]!; }
      grids.set(f, { grid, min, max });
    }
    if (ss.queued || !ss.pending.size) return;
    ss.queued = true;
    requestAnimationFrame(() => this.drawSculptLive());
  }

  /** The stroke's reshaped grids written into the drawn draws in place (positions and normals), once a frame. */
  private drawSculptLive(): void {
    const ss = this.sstroke;
    if (!ss) return;
    ss.queued = false;
    const view = this.drawn;
    if (!view) { ss.pending.clear(); return; }
    if (!ss.slots) {
      const slots = new Map<EditMesh, Map<number, { mesh: Mesh; base: number }[]>>();
      view.group.traverse((obj) => {
        const part = obj.userData['worldPart'] as LoadedMesh | undefined;
        const src = part ? this.sources.get(part) : undefined;
        if (!src?.grids || !(obj instanceof Mesh)) return;
        let byFace = slots.get(src.mesh);
        if (!byFace) { byFace = new Map(); slots.set(src.mesh, byFace); }
        for (const [f, base] of src.grids) { const l = byFace.get(f); if (l) l.push({ mesh: obj, base }); else byFace.set(f, [{ mesh: obj, base }]); }
      });
      ss.slots = slots;
    }
    const mark = (a: BufferAttribute | InterleavedBufferAttribute): void => {
      ss.touched.add(a);
      if ('data' in a && a.data) { ss.touched.add(a.data); (a.data as { needsUpdate: boolean }).needsUpdate = true; } else (a as BufferAttribute).needsUpdate = true;
    };
    for (const [m, faces] of ss.pending) {
      const byFace = ss.slots.get(m);
      const grids = ss.grids.get(m);
      if (!grids) continue;
      for (const f of faces) {
        const at = byFace?.get(f);
        const g = grids.get(f)?.grid;
        if (!g) continue;
        this.redrawGridEdges(m, f, g);                         // the Wireframe's lines follow the surface
        if (!at) continue;
        for (const { mesh, base } of at) {
          const pos = mesh.geometry.getAttribute('position') as BufferAttribute | InterleavedBufferAttribute | undefined;
          const nrm = mesh.geometry.getAttribute('normal') as BufferAttribute | InterleavedBufferAttribute | undefined;
          if (!pos || base + g.points.length > pos.count) continue;
          g.points.forEach((p, k) => pos.setXYZ(base + k, p[0], p[1], p[2]));
          mark(pos);
          if (nrm && base + g.normals.length <= nrm.count) { g.normals.forEach((q, k) => nrm.setXYZ(base + k, q[0], q[1], q[2])); mark(nrm); }
          mesh.frustumCulled = false;                          // the bound it was culled by no longer holds
        }
      }
    }
    ss.pending.clear();
    // The plain faces' moved points: each corner on them written where its part draws it (`vertexSlots`), and their
    // Wireframe lines with them.
    for (const [m, e] of ss.points) {
      if (!e.pending.size) continue;
      this.redrawPointEdges(m, e.pending);
      const s = this.vertexSlots().get(m);
      if (s) {
        if (!ss.partMeshes) {
          const parts = new Map<LoadedMesh, Mesh[]>();
          view.group.traverse((obj) => {
            const part = obj.userData['worldPart'] as LoadedMesh | undefined;
            if (!part || !(obj instanceof Mesh)) return;
            const l = parts.get(part);
            if (l) l.push(obj); else parts.set(part, [obj]);
          });
          ss.partMeshes = parts;
        }
        for (const v of e.pending) for (const f of e.topo.faces.get(v) ?? []) for (const c of m.faces[f]!.corners) {
          if (m.cVert[c] !== v) continue;
          const pi = s.part[c]!;
          if (pi < 0) continue;
          const i = s.vertex[c]!;
          for (const mesh of ss.partMeshes.get(s.parts[pi]!) ?? []) {
            const pos = mesh.geometry.getAttribute('position') as BufferAttribute | InterleavedBufferAttribute | undefined;
            if (!pos || i >= pos.count) continue;
            pos.setXYZ(i, m.verts[v * 3]!, m.verts[v * 3 + 1]!, m.verts[v * 3 + 2]!);
            mark(pos);
            mesh.frustumCulled = false;
          }
        }
      }
      e.pending.clear();
    }
  }

  /** A stroke over: one undo step for all it reshaped (the grids hold their new heights already); the world drawn and its collision built again. */
  private endSculptStroke(): void {
    if (this.sstroke?.rampFrom && this.sstroke.rampTo && this.sculptModeNow() === 'ramp') this.layRamp(this.sstroke.rampFrom, this.sstroke.rampTo);
    const ss = this.sstroke;
    this.sstroke = null;
    if (!ss) return;
    // The drawn buffers the stroke wrote into are never reused by a later view (`GeometryStore.forgetUsing`).
    if (ss.touched.size) this.geometryStore.forgetUsing(ss.touched);
    let faces = 0;
    for (const [m, s] of ss.changed) {
      faces += s.size;
      const owners = ss.meshes.get(m)?.owners;
      for (const f of s) { const o = owners?.get(f); if (o) this.sculptTouched(o); }
    }
    // The plain points moved: their normals made again for their new shape, their objects' hulls Build's to make.
    let points = 0;
    for (const [m, e] of ss.points) {
      if (!e.moved.size) continue;
      points += e.moved.size;
      const touched = new Set(refreshCornerNormals(m, e.moved, e.topo, e.flat));
      for (const o of this.geo?.objects ?? []) if (o.mesh === m && objectFaces(o).some((f) => touched.has(f))) this.sculptTouched(o);
    }
    if (points) this.dispCtx = new WeakMap();                      // a displaced face's base may have moved: its directions read again
    if (!faces && !points) return;
    const what = SCULPT_MODE_INFO[this.sculptModeNow()].label.toLowerCase();
    const parts = [faces ? `${faces} displaced face${faces === 1 ? '' : 's'}` : '', points ? `${points} point${points === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
    // Kept as sculpted (`keepBent`): a quad the brush bent stays a quad, drawn along its own diagonal, not split.
    this.edit(`Displacement ${what}`, () => {
      this.deps.say(`Displacement ${what}: ${parts} reshaped`);
    }, { selectionTouched: false, keepBent: true });
  }

  /**
   * An object a stroke reshaped: on the Geometry layer, its node's hull Build's to make from its faces (`markReshaped`);
   * on the Collision layer, its collision edited by hand (`manual`), so Build lays its faces in place of the read polygons.
   */
  private sculptTouched(o: GeoObject): void {
    markReshaped(o);
    if (this.collisionOn) o.manual = true;
  }

  /**
   * Ramp's release: the surface along `from`..`to`, as wide as the brush, laid on the straight slope between them --
   * displacements' grids and plain faces' points alike, the falloff softening its sides. Into the stroke's one edit.
   */
  private layRamp(from: Vec3, to: Vec3): void {
    const ss = this.sstroke;
    if (!ss) return;
    const r = this.sculptRadius();
    const half = Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) / 2;
    if (half < 1e-6) { this.deps.say('Ramp: drag from where it starts to where it ends', true); return; }
    const mid: Vec3 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
    const brush: SculptBrush = {
      centre: mid, radius: r, falloff: this.sbrush.falloff, mode: 'ramp', amount: 0, rate: this.sbrush.strength,   // Strength: how far toward the slope (100 %: onto it)
      ramp: { from, to }, up: ss.plane?.normal ?? [0, 1, 0], ...(this.sbrush.level !== null ? { level: this.sbrush.level } : {}),
    };
    const byMesh = new Map<EditMesh, { o: GeoObject; faces: number[] }[]>();
    for (const x of this.sculptReach(mid, half + r)) { const l = byMesh.get(x.o.mesh); if (l) l.push(x); else byMesh.set(x.o.mesh, [x]); }
    for (const [m, list] of byMesh) {
      let e = ss.meshes.get(m);
      if (!e) { e = { plan: sewPlan(m), ctx: this.ctxOf(m), owners: new Map() }; ss.meshes.set(m, e); }
      for (const { o, faces } of list) for (const f of faces) e.owners.set(f, o);
      this.sculptReshaped(m, sculpt(m, list.flatMap((x) => x.faces), brush, e.ctx));
    }
    for (const [m, vs] of this.plainByMesh(this.plainReach(mid, half + r, (mm) => this.strokePoints(mm).topo))) {
      const e = this.strokePoints(m);
      cornerShading(m, vs.filter((v) => !e.moved.has(v)), e.topo, e.flat);
      this.pointsMoved(m, sculptPoints(m, vs, brush, e.topo, null));
    }
  }

  /** Each selected face (Face mode) or every face of the selected objects, by mesh with the object it is drawn in. */
  private sculptSelection(): Map<EditMesh, { faces: number[]; owners: Map<number, GeoObject> }> {
    const out = new Map<EditMesh, { faces: number[]; owners: Map<number, GeoObject> }>();
    for (const { o, faces } of this.selectedFaceSets()) {
      let e = out.get(o.mesh);
      if (!e) { e = { faces: [], owners: new Map() }; out.set(o.mesh, e); }
      for (const f of faces) { e.faces.push(f); e.owners.set(f, o); }
    }
    return out;
  }

  /**
   * Apply on the Displacement layer (Displace): each selected four-sided face made a displacement at the Subdivision Level chosen,
   * or one already re-levelled to them, its shape kept; a new one takes its displaced neighbours' heights along the edges
   * they share. One edit.
   */
  private sculptApply(): void {
    if (!this.geo) return;
    const sel = this.sculptSelection();
    if (!sel.size) { this.deps.say('Select four-sided faces (Face mode) or objects first, to displace them', true); return; }
    const power = this.sculptPower, side = gridSide(power) - 1;
    let made = 0, relevelled = 0, skipped = 0, same = 0;
    this.edit('Displace faces', () => {
      for (const [m, { faces, owners }] of sel) {
        const fresh = new Set<number>(), all = new Set<number>();
        for (const f of faces) {
          const face = m.faces[f];
          if (!face) continue;
          if (face.corners.length !== 4) { skipped++; continue; }
          if (face.disp?.power === power) { same++; continue; }
          const was = !!face.disp;
          makeDisplacement(m, f, power);
          if (was) relevelled++; else { made++; fresh.add(f); }
          all.add(f);
          markReshaped(owners.get(f)!);
        }
        if (all.size) sewDisplacements(m, sewPlan(m), all, fresh);
      }
      if (!made && !relevelled) {
        this.deps.say(skipped && !same ? `Create Subdivision: none of the selected faces has four corners (${skipped} left as they are)` : `The selection is displaced at ${side}×${side} already`, true);
        return false;
      }
      const parts = [made ? `${made} face${made === 1 ? '' : 's'} displaced` : '', relevelled ? `${relevelled} re-levelled` : ''].filter(Boolean).join(', ');
      this.deps.say(`${parts} at ${side}×${side}${skipped ? `; ${skipped} not four-sided, left` : ''}: Paint to shape them`);
      return true;
    });
  }

  /** The selected displacements' level: the one they share, 'mixed' where they differ, null with none selected. */
  private selectedDisplacementPower(): number | 'mixed' | null {
    let at: number | null = null;
    for (const { o, faces } of this.selectedFaceSets()) for (const f of faces) {
      const face = o.mesh.faces[f];
      if (!isDisplaced(face)) continue;
      if (at === null) at = face.disp.power;
      else if (at !== face.disp.power) return 'mixed';
    }
    return at;
  }

  /** Subdivisions as it stands: the selected displacements' level (Mixed where they differ), else the level Create Subdivision makes. */
  private drawSculptPower(): void {
    const sel = this.sculptPowerSel;
    if (!sel || !this.sculptOn) return;
    const at = this.active ? this.selectedDisplacementPower() : null;
    if (this.sculptPowerMixed) this.sculptPowerMixed.hidden = at !== 'mixed';
    const v = at === null ? String(this.sculptPower) : String(at);
    if (sel.value !== v) sel.value = v;
  }

  /**
   * Level Down / Level Up (`by`), or Subdivisions chosen (`to`): each selected displacement one subdivision coarser or
   * finer, or set to `to`, its shape kept; one edit. With no displacement selected, a step moves Subdivisions alone.
   */
  private sculptRelevel(by: -1 | 0 | 1, to?: number): void {
    if (!this.geo) return;
    if (to === undefined && this.selectedDisplacementPower() === null) {
      const next = Math.max(DISPLACEMENT_POWER_MIN, Math.min(DISPLACEMENT_POWER_MAX, this.sculptPower + by));
      if (next !== this.sculptPower) { this.sculptPower = next; this.sculptUi(); this.drawApplyWhat(); }
      const side = gridSide(this.sculptPower) - 1;
      this.deps.say(`Subdivision Level ${this.sculptPower} (${side}×${side}): Create Subdivision makes the selected four-sided faces at it`);
      return;
    }
    const sel = this.sculptSelection();
    let n = 0, at = 0;
    this.edit(to !== undefined ? 'Displacement subdivisions' : by > 0 ? 'Displacement level up' : 'Displacement level down', () => {
      for (const [m, { faces, owners }] of sel) {
        const changed = new Set<number>();
        for (const f of faces) {
          const face = m.faces[f];
          if (!isDisplaced(face)) continue;
          if (setDisplacementPower(m, f, to ?? face.disp.power + by)) { changed.add(f); markReshaped(owners.get(f)!); at = face.disp.power; }
        }
        if (changed.size) sewDisplacements(m, sewPlan(m), changed);
        n += changed.size;
      }
      if (!n) {
        this.deps.say(sel.size ? `Level ${by > 0 ? 'Up' : 'Down'}: no selected displacement can go ${by > 0 ? 'finer' : 'coarser'} (levels ${DISPLACEMENT_POWER_MIN} to ${DISPLACEMENT_POWER_MAX})` : 'Select displaced faces (Face mode) or objects first', true);
        return false;
      }
      const side = gridSide(at) - 1;
      this.deps.say(`${n} displacement${n === 1 ? '' : 's'} now at level ${at} (${side}×${side})`);
      return true;
    });
    // Subdivisions follows: the level they now share, the one Create Subdivision makes next.
    const now = this.selectedDisplacementPower();
    if (typeof now === 'number') this.sculptPower = now;
    this.sculptUi();
  }

  /** Remove: the selected faces' displacements taken off, the plain faces drawn again; one edit. */
  /** Bake Subdivision: the selected displacements made the plain faces of their grids (`bakeDisplacements`), selected in Face mode; one edit. */
  private sculptBake(): void {
    if (!this.geo) return;
    const sel = this.sculptSelection();
    let n = 0, made = 0;
    this.edit('Bake displacement', () => {
      const fresh = new Map<GeoObject, number[]>();
      for (const [m, { faces, owners }] of sel) {
        for (const [f, nfs] of bakeDisplacements(m, faces)) {
          const o = owners.get(f)!;
          n++; made += nfs.length;
          markReshaped(o);
          fresh.set(o, [...(fresh.get(o) ?? []), ...nfs]);
        }
      }
      if (!n) { this.deps.say(sel.size ? 'Bake Subdivision: none of the selected faces is displaced' : 'Select displaced faces (Face mode) or objects first', true); return false; }
      // The new faces selected in Face mode (in Object mode, the objects stay selected).
      if (this.sel.mode === 'face') for (const [o, nfs] of fresh) this.sel.items.set(o.id, new Set(nfs));
      this.deps.say(`${n} displacement${n === 1 ? '' : 's'} baked: ${made} plain face${made === 1 ? '' : 's'}`);
      return true;
    }, { keepBent: true });
  }

  private sculptRemove(): void {
    if (!this.geo) return;
    const sel = this.sculptSelection();
    let n = 0;
    this.edit('Remove displacement', () => {
      for (const [m, { faces, owners }] of sel) for (const f of faces) if (removeDisplacement(m, f)) { n++; markReshaped(owners.get(f)!); }
      if (!n) { this.deps.say(sel.size ? 'Remove Subdivision: none of the selected faces is displaced' : 'Select displaced faces (Face mode) or objects first', true); return false; }
      this.deps.say(`${n} displacement${n === 1 ? '' : 's'} removed`);
      return true;
    });
  }

  /**
   * The mode a dab paints now: Smooth with Ctrl held at the stroke's start; Raise / Lower's Lower with Shift (held at the
   * stroke's start, or now while hovering); else the tab's.
   */
  private sculptModeNow(): SculptMode {
    const ss = this.sstroke;
    if (ss?.smooth) return 'smooth';
    return this.sbrush.mode;
  }

  /**
   * The sculpt brush under the pointer while painting or sampling: a ring on the surface at the radius (and one where
   * the falloff is half), the points of the brush's level it reaches marked, strong to weak; the tip the height there and
   * the face's subdivisions.
   */
  private drawSculptHover(at: { x: number; y: number }): void {
    const hit = this.sculptPick(new Vector2(at.x, at.y));
    if (!hit) { this.showPaintTip(null); if (this.hoverKey) { this.hoverKey = ''; this.clearHover(); } return; }
    const m = hit.object.mesh;
    const face = m.faces[hit.face];
    const ctx = this.ctxOf(m);
    const got = nearestGridHeight(m, hit.face, hit.at, ctx);
    const info = SCULPT_MODE_INFO[this.sculptModeNow()];
    const levelWords = isDisplaced(face) ? `${gridSide(face.disp.power) - 1}×${gridSide(face.disp.power) - 1}` : 'mesh points (Create Subdivision for more)';
    const height = `Height ${got ? this.toMetres(got.height) : 0} m`;
    const extra = this.sstroke?.smooth ? '' : this.sbrush.mode === 'set' ? ` to ${this.sbrush.heightM} m` : this.sbrush.mode === 'terrace' ? ` every ${this.sbrush.stepM} m`
      : this.sbrush.mode === 'noise' ? ` ${this.sbrush.noiseM} m bumps` : this.sbrush.mode === 'ramp' ? (this.sstroke?.rampFrom ? ' -- release to lay it' : ' -- drag from its start to its end') : '';
    this.showPaintTip(`${info.label}${extra} · ${height} · ${levelWords} · ${this.sculptLevelWords()}${this.sel.objects.size ? ' · selection only' : ''}`);
    const r = this.sculptRadius();
    const dir = this.sstroke?.grab ? null : this.sculptDirection(hit, r);
    const modeNow = this.sculptModeNow();
    const adjusting = this.brushAdjust && !this.brushAdjust.vertex ? this.brushAdjust.axis : null;
    const key = `s:${hit.object.id}:${hit.face}:${hit.at.map((x) => x.toFixed(2)).join(',')}:${r}:${info.label}:${this.sbrush.level}:${this.sbrush.falloff}:${dir?.map((x) => x.toFixed(2)).join(',')}:${modeNow}:${this.sbrush.strength}:${adjusting}`;
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.clearHover();
    // The ring across the way the brush pushes (its Normal Mode's), lifted off the surface a little; a stick along it, a
    // dot at its end (the way itself, as the press would push).
    const cam = this.deps.camera();
    let nrm = normalize(faceNormal(m, hit.face));
    const eye = cam.getWorldPosition(new Vector3());
    if (dot(nrm, sub([eye.x, eye.y, eye.z], hit.at)) < 0) nrm = scale(nrm, -1);
    const across = dir ?? nrm;
    const side = Math.abs(across[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = normalize(cross(across, side)), w = cross(across, u);
    const centre = add(hit.at, scale(nrm, Math.max(0.02, r * 0.01)));
    const ring = (radius: number): number[] => {
      const out: number[] = [];
      for (let i = 0; i < VERTEX_RING_SEGMENTS; i++) {
        const a0 = (i / VERTEX_RING_SEGMENTS) * Math.PI * 2, a1 = ((i + 1) / VERTEX_RING_SEGMENTS) * Math.PI * 2;
        out.push(...add(centre, add(scale(u, Math.cos(a0) * radius), scale(w, Math.sin(a0) * radius))));
        out.push(...add(centre, add(scale(u, Math.cos(a1) * radius), scale(w, Math.sin(a1) * radius))));
      }
      return out;
    };
    // The strength on the brush, every brush alike (the Forge's owner (crispy, OT.R112), 2026-12-07: "all the brushes strength line should be
    // coming out of the normal ... they should all be consistent"): a stick out along the way the brush works (its Normal
    // Mode's), strength x radius long -- into the surface for Lower -- its dot at the end. Move and Ramp alike: their
    // strength the share of the drag followed and of the way to the slope.
    const way = dir && modeNow === 'lower' ? scale(dir, -1) : dir;
    const stickEnd = way ? add(centre, scale(way, r * this.sbrush.strength)) : null;
    const stick = stickEnd ? [...centre, ...stickEnd] : [];
    this.hover.add(brushRing(ring(r), info.colour, { dashed: false, inner: this.sbrush.falloff !== 'constant' ? ring(r * 0.5) : null, bold: adjusting === 'radius' }));
    if (stick.length) this.hover.add(brushStick(stick, info.colour, adjusting === 'strength'));
    if (stickEnd) this.hover.add(this.handles([...stickEnd], HANDLE_PX, info.colour, true));
    // Ramp being dragged: its line and its two sides, as wide as the brush.
    const rs = this.sstroke;
    if (rs?.rampFrom && this.sculptModeNow() === 'ramp') {
      const a = rs.rampFrom, b = rs.rampTo ?? hit.at;
      const up = rs.plane?.normal ?? nrm;
      const run = sub(b, a);
      const acrossV = length(cross(up, run)) > 1e-9 ? normalize(cross(up, run)) : u;
      const lift = scale(nrm, Math.max(0.02, r * 0.01));
      const line = (off: number): number[] => [...add(add(a, lift), scale(acrossV, off)), ...add(add(b, lift), scale(acrossV, off))];
      this.hover.add(brushRing([...line(0), ...line(r), ...line(-r)], info.colour, { dashed: false, inner: null }));
    }
    // The points of the brush's level it reaches: what a dab moves (the finer ones between follow them).
    const strong: number[] = [], weak: number[] = [];
    let count = 0;
    for (const { o, faces } of this.sculptReach(hit.at, r)) {
      for (const f of faces) {
        const d = o.mesh.faces[f]!.disp!;
        const L = Math.max(0, Math.min(d.power, this.sbrush.level ?? d.power));
        const stride = 1 << (d.power - L), sideN = gridSide(d.power);
        const pts = displacementGrid(o.mesh, f, this.ctxOf(o.mesh)).points;
        for (let j = 0; j < sideN; j += stride) for (let i = 0; i < sideN; i += stride) {
          const p = pts[j * sideN + i]!;
          const dist = Math.hypot(p[0] - hit.at[0], p[1] - hit.at[1], p[2] - hit.at[2]);
          if (dist >= r || count++ >= VERTEX_DOTS_MAX) continue;
          (dist < r * 0.5 ? strong : weak).push(...p);
        }
      }
    }
    // The plain faces' points it reaches (`plainReach`; the selection's edge not held here, as a stroke holds it).
    for (const { o, verts } of this.plainReach(hit.at, r)) for (const v of verts) {
      const p = vertPos(o.mesh, v);
      const dist = Math.hypot(p[0] - hit.at[0], p[1] - hit.at[1], p[2] - hit.at[2]);
      if (dist >= r || count++ >= VERTEX_DOTS_MAX) continue;
      (dist < r * 0.5 ? strong : weak).push(...p);
    }
    if (strong.length) this.hover.add(this.handles(strong, HANDLE_PX - 2, info.colour, true));
    if (weak.length) this.hover.add(this.handles(weak, HANDLE_PX - 4, info.colour, true));
  }

  /** How long the last rebuild took (ms): for a probe of the cost, not shown. */
  lastBuildMs = 0;

  private build(): void {
    const geo = this.drawGeometry;
    if (!geo) return;
    const started = performance.now();
    this.built = buildHullWith(geo, this.hullGeo);       // the hull from the draws, the collision edits over it
    this.stale = false;
    this.lastBuildMs = performance.now() - started;
    this.deps.onBuilt();
  }

  /* ---------- drawing ---------- */

  /** The views' kept textures let go (no view of the editor's draws from them any more). */
  private releaseTextures(): void {
    for (const old of this.retiredStores.splice(0)) old.dispose();
    this.textureStore.dispose();
    this.geometryStore.dispose();
    this.textureStoreFor = null;
  }

  private disposeView(): void {
    if (!this.drawn) return;
    this.deps.scene.remove(this.drawn.group);
    this.drawn.dispose();
    this.drawn = null;
  }

  /** The edited world drawn: compiled, a view of its own built, the base's world hidden under it. */
  private redraw(): void {
    if (this.collisionOn) {
      // Collision editing: the hull objects drawn as their own view; the drawn world as it stands.
      this.dispCtx = new WeakMap();
      this.trisCache.clear();
      this.cageCache.clear();
      this.hoverKey = '';
      if (!this.geo) return;
      this.index = this.buildIndex(this.geo);
      this.drawHull();
      this.drawEdges();
      this.drawSelection();
      return;
    }
    this.redrawWorld();
  }

  /** The drawn world compiled and drawn again (from the drawn geometry in either mode), then what the tools work on. */
  private redrawWorld(): void {
    this.trisCache.clear();
    this.cageCache.clear();
    this.hoverKey = '';
    const map = this.forMap;
    const dg = this.drawGeometry;
    if (!this.geo || !dg || !map) return;
    this.sources = new Map();
    this.vpIndex = null;                                       // the brush's reach and live slots read again off this drawing
    this.vpSlots = null;
    this.vpGridSlots = null;
    this.dispCtx = new WeakMap();                              // the displaced faces' directions read again
    // The quick hide is the view's alone: the draws Play and the save read (`editedMap`) keep every object; the view's
    // own draws (and the sources its live drag reads) leave the quick-hidden out.
    const quick = this.quickHidden.size > 0;
    // Each compile hands back the draws an edit left the same (`DrawCache`, performance step 2): one cache for the full
    // draws, one for the view's while a quick hide leaves some out, so neither undoes the other's.
    this.draws = compileDraws(dg, quick ? undefined : this.sources, map.grid, this.drawCache);                // bug 16: a moved draw refiled in its cells
    const viewDraws = quick ? compileDraws(this.shownGeometry(dg), this.sources, map.grid, this.viewCache) : this.draws;
    if (!quick) this.viewCache.clear();
    this.index = this.buildIndex(this.geo);
    this.drawHull();
    // The map's textures kept from one view to the next (`TextureStore`, 2026-12-05): an edit uploads none again. A store
    // a map; the last map's let go once its view is gone (below).
    if (this.textureStoreFor !== map) {
      if (this.textureStoreFor) this.retiredStores.push(this.textureStore, this.geometryStore);
      this.textureStore = new TextureStore();
      this.geometryStore = new GeometryStore();
      this.textureStoreFor = map;
    }
    // The draws the compile handed back unchanged draw from their geometry already on the GPU (`GeometryStore`, 2026-12-05).
    this.geometryStore.begin();
    const v = buildWorld({ ...map, world: viewDraws, props: [], lines: null }, { editorLight: true, textureStore: this.textureStore, geometryStore: this.geometryStore });
    for (const task of v.revealWorld) task();
    this.deps.prepareView(v);
    this.deps.onViewSwap(v);
    this.disposeView();
    for (const old of this.retiredStores.splice(0)) old.dispose();   // the last map's view gone, its textures with it
    this.geometryStore.prune();                                // the last view gone: the geometry this one did not take let go
    this.drawn = v;
    this.deps.scene.add(v.group);
    this.deps.baseWorldShown(false);
    this.drawEdges();                                          // the faces' edges as edited
    this.drawVertexView();                                     // the Colour / Alpha views as the colours now stand
    this.drawSelection();
  }

  private trianglesOf(o: GeoObject, faces: Iterable<number>): number[] {
    const out: number[] = [];
    for (const f of faces) {
      const face = o.mesh.faces[f];
      if (!face) continue;
      if (isDisplaced(face)) {
        const g = displacementGrid(o.mesh, f, this.ctxOf(o.mesh));
        for (const t of g.triangles) for (const i of t) out.push(...g.points[i]!);
        continue;
      }
      const ps = facePoints(o.mesh, f);
      for (const t of triangulate(ps)) for (const i of t) out.push(...ps[i]!);
    }
    return out;
  }

  /** The selection's highlight, the focused object's points and edges, and the gizmo at the selection's middle. */
  private drawSelection(): void {
    this.syncBlockHandles();
    clearGroup(this.overlay);
    clearGroup(this.fixed);
    this.preview = null;
    this.overlay.matrix.identity();
    this.overlay.visible = this.active;
    this.fixed.visible = this.active;
    this.hover.visible = this.active;
    // The hover drawn again over what changed (an edit, a new mode, a selection), where the pointer is now.
    this.hoverKey = '';
    this.drawHover();
    this.drawBar();
    this.deps.onObjects?.();
    this.deps.onSelect?.();                                    // a selection step, when it changed (the page compares)
    this.drawSculptPower();                                    // Subdivisions: the selected displacements' level
    const geo = this.geo;
    if (!geo || !this.active) { this.detachGizmo(); return; }
    const add = (o: Object3D): void => { o.renderOrder = 10; this.overlay.add(o); };
    const faceMesh = (positions: number[], color: number, opacity: number): Mesh => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
      return new Mesh(g, new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: 2 }));
    };
    const lines = (positions: number[], color: number): LineSegments => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
      return new LineSegments(g, new LineBasicMaterial({ color, depthTest: false, transparent: true }));
    };
    const points = (positions: number[], color: number, size: number): Points => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3));
      return new Points(g, new PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false, transparent: true }));
    };
    // Only what is selected is drawn here; the point or edge under the pointer is the hover's (`drawHover`).
    const facesOf = objectFacesIndex();                       // each object's faces read once for the whole drawing
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      // Collision mode: a lighter fill, the face's collision colour read through it (the collision view's own, under it).
      if (this.sel.mode === 'object') {
        const faces = facesOf(o);
        add(faceMesh(this.trianglesOf(o, faces), HIGHLIGHT, this.vertexOn ? 0.06 : this.collisionOn ? 0.12 : 0.3));   // faint on Vertex Paint: the paint seen
        const outline = this.featureEdges(o, faces);
        if (outline) add(this.thickLines(outline, HIGHLIGHT, OUTLINE_PX));
      }
      const items = this.sel.items.get(id);
      if (!items) continue;
      // An object with points or edges selected keeps its cage and handles shown, as a level editor keeps a mesh's in its tools.
      if (this.sel.mode === 'point') this.fixed.add(this.handles(this.cageOf(o).points, HANDLE_PX, HOVER, true));
      if (this.sel.mode === 'face') {
        add(faceMesh(this.trianglesOf(o, items as Set<number>), HIGHLIGHT, this.vertexOn ? 0.08 : this.collisionOn ? 0.15 : 0.45));
        // Each selected face's outline, on either layer (it was the Collision layer's alone).
        add(this.thickLines([...edgeMap(o.mesh, [...items as Set<number>]).values()].flatMap((e) => [...vertPos(o.mesh, e.a), ...vertPos(o.mesh, e.b)]), HIGHLIGHT, OUTLINE_PX));
      }
      if (this.sel.mode === 'edge') add(this.edgeHighlight([...items].flatMap((k) => edgeOfKey(k as string).flatMap((v) => vertPos(o.mesh, v))), HIGHLIGHT));
      if (this.sel.mode === 'point') add(this.handles([...items].flatMap((v) => vertPos(o.mesh, v as number)), HANDLE_PX + 5, HIGHLIGHT, true));
    }
    const centre = selectionCentre(geo, this.sel);
    // No gizmo under a brush or a sampler, nor with Clip / Mirror. On the Texture and Vertex Paint layers, any selection --
    // points, edges, faces or objects -- while the Select tool is on, as on the Geometry layer (the Forge's owner (OT.R112), 2026-12-04:
    // "is there a good reason we don't allow face level selects in these modes to use transform" -- "yes do that"); their
    // other edit tools stay the Geometry and Collision layers'.
    const lockedOk = !this.shapeLocked || (!this.paintOn && !this.sampleNow);
    if (centre && !(this.paintOn && this.collisionOn) && lockedOk && !this.lineTool) {
      this.pivot.position.set(centre[0], centre[1], centre[2]);
      if (this.space === 'local') this.pivot.quaternion.copy(this.localFrame());
      else this.pivot.quaternion.identity();
      this.pivot.scale.set(1, 1, 1);
      this.pivot.updateMatrixWorld(true);
      this.gizmo.camera = this.deps.camera();
      if (this.gizmo.object !== this.pivot) this.gizmo.attach(this.pivot);
      this.gizmo.getHelper().visible = true;
    } else this.detachGizmo();
  }

  private detachGizmo(): void {
    if (this.gizmo.object) this.gizmo.detach();
    this.gizmo.getHelper().visible = false;
  }

  private drawBar(): void {
    if (this.meshFromSelectionBtn) {
      const none = !this.selectedFaceSets().length;
      if (this.meshFromSelectionBtn.disabled !== none) this.meshFromSelectionBtn.disabled = none;
    }
    this.drawToolPanel();                                      // shown only while its tool's result stands, Create off
    this.drawSelectPanel();                                    // the Select tool's Selection shape, while a press selects
    if (this.vertexOn) this.vertexUi();                        // the Vertex Paint layer's rows follow the selection
    // Create on: the selection modes off (the Forge's owner (crispy, OT.R112), 2026-11-18: "if we are in create mode for geometry, disable all the
    // select tools, as it doesn't make sense to select a face in create mode"); Esc or Select brings them back.
    for (const m of MODES) {
      const twin = this.modeTwins.get(m.mode);
      if (twin) {
        twin.classList.toggle('is-on', this.sel.mode === m.mode);
        twin.disabled = this.blockOn;
        twin.title = withKeys(twin.dataset['title'] ?? '', `geo.mode.${m.mode}`);
      }
      const b = this.buttons.get(`mode-${m.mode}`);
      if (!b) continue;
      b.classList.toggle('is-on', this.sel.mode === m.mode);
      // An edit tool on (the Knife) does not lock them (the Forge's owner (crispy, OT.R112), 2026-11-19: "when we are using an edit tool, don't
      // disable the select mode"): choosing one leaves the tool (`setMode`).
      const busy = this.blockOn;
      b.disabled = busy;
      const keyed = withKeys(b.dataset['title'] ?? b.title, `geo.mode.${m.mode}`);
      b.title = busy ? `${keyed} -- not while Create is on` : keyed;
    }
    this.buttons.get('knife')?.classList.toggle('is-on', this.knifeOn);
    this.buttons.get('clip')?.classList.toggle('is-on', this.lineTool === 'clip');
    this.buttons.get('mirror')?.classList.toggle('is-on', this.lineTool === 'mirror');
    // The Edit tools a selection mode has no use for, not shown (the Forge's owner (crispy, OT.R112), 2026-11-18: "if an edit tool cannot even be used
    // in that mode, don't show it at all for that mode"); those it has, greyed while the selection gives them nothing to
    // do ("the edit tools should only be enabled ... if that operation can be done"), the reason in the title.
    // Dissolve in every mode, its name and picture the same (the Forge's owner (OT.R112), 2026-12-03: "put it back as dissolve in face mode
    // instead of combined faces, and use the dissolve icon"; in place of 2026-11-20's Combine Faces): in Face mode its
    // words say what it does there (the faces lying flat together made one).
    const dissolveButton = this.buttons.get('dissolve');
    if (dissolveButton) {
      const face = this.sel.mode === 'face';
      dissolveButton.dataset['title'] = stripKey(face ? COMBINE_TITLE : DISSOLVE_TITLE);
    }
    for (const [id, modes] of Object.entries(EDIT_TOOL_MODES)) {
      const b = this.buttons.get(id);
      if (!b) continue;
      if (!b.dataset['title']) b.dataset['title'] = b.title;
      // Only the tools the mode can use shown (the Forge's owner (OT.R112), 2026-12-04: "for geometry tools, only show the tools
      // that can be used in that mode"; back to 2026-11-18's rule, in place of 2026-12-03's every tool shown, greyed).
      const usable = modes.includes(this.sel.mode);
      b.hidden = !usable;
      const why = usable ? this.toolBlocked(id) : null;
      b.disabled = !usable || why !== null;
      const cmd = id === 'dissolve' ? 'geo.dissolve' : id === 'delete' ? 'geo.delete' : TOOL_COMMAND[id];
      const keyed = cmd ? withKeys(b.dataset['title'] ?? '', cmd) : (b.dataset['title'] ?? '');
      b.title = why === null ? keyed : `${keyed} -- ${why}`;
    }
    // A list's button: shown while one of its tools is, pressable while one of those can act, its words its own.
    for (const m of this.menuTools) m.draw(this.shapeLocked);
    // A section with no tool the mode has: hidden whole, its name with it.
    for (const sec of [this.editGroup, this.selectGroup]) {
      if (!sec) continue;
      const any = [...sec.querySelectorAll<HTMLButtonElement>('button.fx-tool')].some((b) => !b.hidden);
      sec.hidden = this.editCommandsOff || !any;
    }
    if (this.modeTwinsGroup) this.modeTwinsGroup.hidden = this.selectToolOff;
    this.buttons.get('sample')?.classList.toggle('is-on', this.sampling);
    this.deps.onHistory();
    if (!this.geo) { this.status.textContent = ''; return; }
    let n = 0;
    if (this.sel.mode === 'object') n = this.sel.objects.size;
    else for (const s of this.sel.items.values()) n += s.size;
    const names = this.sel.mode === 'object' ? [...this.sel.objects].map((id) => this.objectById(id)?.name ?? id).slice(0, 2) : [];
    this.status.textContent = [
      `${this.geo.objects.length} objects`,
      n ? `${n} ${modeWord(this.sel.mode, n)} selected${names.length ? `: ${names.join(', ')}${n > 2 ? '...' : ''}` : ''}` : 'nothing selected',
    ].filter(Boolean).join(' / ');
  }

  /** A tool button that opens a list of tools (`../toolMenu`), its button kept with the tools' (`buttons`). */
  private menuTool(id: string, icon: string, label: string, title: string, items: HTMLButtonElement[]): HTMLButtonElement {
    const m = toolMenu(this.deps.doc, { id, picture: toolIconSvg(icon), label, title, items });
    this.buttons.set(id, m.btn);
    this.menuTools.push(m);
    return m.btn;
  }

  private button(id: string, label: string, title: string, run: () => void): HTMLButtonElement {
    const b = this.deps.doc.createElement('button');
    b.type = 'button';
    b.className = 'fx-tool';
    // Its picture before its name (`../toolIcons`; shown in the viewport's tools panel, `../toolsPanel`), else its name alone.
    const pic = toolIconSvg(id);
    if (pic) { b.innerHTML = pic; const name = this.deps.doc.createElement('span'); name.textContent = label; b.append(name); }
    else b.textContent = label;
    b.title = stripKey(title);
    b.dataset['title'] = b.title;                              // its words; its keys added from the shortcut list (`drawBar`)
    b.addEventListener('click', () => run());
    this.buttons.set(id, b);
    return b;
  }

  /* ---------- the tools ---------- */

  /**
   * What a tool made, selected in the selection mode in force (the Forge's owner (crispy, OT.R112), 2026-11-18: "when bridging and or creating new
   * geometry don't switch the select mode for me"): its faces in Face mode, their edges or points in Edge or Point mode,
   * its objects in Object mode (`convertSelection`, as a level editor carries a selection across modes).
   */
  private madeSelection(parts: readonly { o: GeoObject; faces: readonly number[] }[]): Selection {
    const faces = emptySelection('face');
    for (const { o, faces: fs } of parts) { faces.objects.add(o.id); faces.items.set(o.id, new Set(fs)); }
    return this.sel.mode === 'face' || !this.geo ? faces : convertSelection(this.geo, faces, this.sel.mode);
  }

  /** Why an Edit tool can do nothing with the selection, in the mode it works in; null when it can. */
  private toolBlocked(id: string): string | null {
    if (id === 'knife') return null;                           // a tool clicked on the mesh: no selection needed
    // Select All and Invert in Object mode need no selection: every object on the layer is theirs.
    if ((id === 'selectall' || id === 'invert') && this.sel.mode === 'object') return this.geo?.objects.some((o) => !this.isHidden(o)) ? null : 'nothing on this layer';
    const picked: { o: GeoObject; item: number | string }[] = [];
    for (const oid of this.sel.objects) {
      const o = this.objectById(oid);
      if (!o) continue;
      if (this.sel.mode === 'object') picked.push({ o, item: -1 });
      else for (const item of this.sel.items.get(oid) ?? []) picked.push({ o, item });
    }
    const what = { object: 'objects', point: 'vertices', edge: 'edges', face: 'faces' }[this.sel.mode];
    if (!picked.length) return `select ${what} first`;
    if (id === 'bridge') return this.bridgeBlocked(picked);
    if (id === 'connect' && picked.length < 2) return 'select two or more edges that share a face';
    if (id === 'connect' && this.sel.mode === 'point' && picked.length < 2) return 'select two or more vertices (joined in the order picked)';
    if (id === 'extend' && !picked.some((p) => edgeFaceCount(p.o.mesh, ...edgeOfKey(p.item as string)) === 1)) return EXTEND_NOT_OPEN;
    if (id === 'mergemeshes' && new Set(picked.map((p) => p.o.mesh)).size < 2) return 'select two or more objects (map sections are one mesh already)';
    if (id === 'snapvert' && picked.length < 2) return 'select two or more vertices (the last picked is where they go)';
    if (id === 'snapedge' && picked.length !== 2) return `select two edges (${picked.length} selected)`;
    if (id === 'separate') {
      // Faces that are already a whole object of their own have nothing to leave.
      const whole = [...this.sel.objects].every((oid) => {
        const o = this.objectById(oid);
        return !o || o.group !== undefined ? false : (this.sel.items.get(oid)?.size ?? 0) >= objectFaces(o).length;
      });
      return whole ? 'the selected faces are a whole object already' : null;
    }
    return null;
  }

  /** Why Bridge cannot join the selection (`./ops` `bridgeFaces`, `bridgeEdges` refuse the same); null when it can. */
  private bridgeBlocked(picked: readonly { o: GeoObject; item: number | string }[]): string | null {
    const what = this.sel.mode === 'face' ? 'faces' : 'edges';
    // Runs of open edges (more than two edges): one object's, as many in each run.
    if (this.sel.mode === 'edge' && picked.length > 2) {
      const o = picked[0]!.o;
      if (picked.some((p) => p.o !== o)) return 'bridge runs of edges within one object';
      return bridgeRunsBlocked(o.mesh, picked.map((p) => edgeOfKey(p.item as string)));
    }
    if (picked.length !== 2) return `select two ${what} (${picked.length} selected)`;
    const [one, two] = picked as [{ o: GeoObject; item: number | string }, { o: GeoObject; item: number | string }];
    if (one.o.mesh !== two.o.mesh && one.o.group !== undefined && two.o.group !== undefined) return 'the two are in different map meshes';
    if (this.sel.mode === 'edge') {
      // Open edges only (a level editor's): each edge read in its own object's mesh, before Bridge merges two objects.
      const e1 = edgeOfKey(one.item as string), e2 = edgeOfKey(two.item as string);
      if (one.o.mesh === two.o.mesh) return bridgeEdgesBlocked(one.o.mesh, e1, e2);
      const n1 = edgeFaceCount(one.o.mesh, e1[0], e1[1]), n2 = edgeFaceCount(two.o.mesh, e2[0], e2[1]);
      if (!n1 || !n2) return 'select two edges of faces';
      return n1 === 1 && n2 === 1 ? null : BRIDGE_OPEN_ONLY;
    }
    const a = one.o.mesh.faces[one.item as number] ? faceVerts(one.o.mesh, one.item as number) : [];
    const b = two.o.mesh.faces[two.item as number] ? faceVerts(two.o.mesh, two.item as number) : [];
    if (a.length !== b.length) return `the faces have ${a.length} and ${b.length} points: they need as many each`;
    if (one.o.mesh === two.o.mesh && a.some((v) => b.includes(v))) return 'the faces share a point';
    return null;
  }

  /**
   * Every face (Face mode) or every vertex (Vertex mode) of `o` selected -- a double-click on one: the selection those
   * alone, or with `add` (Shift) they join it. (A hidden object is never picked, so it is never one of them.)
   */
  private selectWholeObject(o: GeoObject, add: boolean): void {
    const mode = this.sel.mode;
    if (mode !== 'face' && mode !== 'point') return;
    const faces = objectFaces(o);
    const all: number[] = mode === 'face' ? faces : [...new Set(faces.flatMap((f) => faceVerts(o.mesh, f)))];
    if (!all.length) return;
    if (!add) { this.sel.objects.clear(); this.sel.items.clear(); }
    this.sel.objects.add(o.id);
    const items = this.sel.items.get(o.id) ?? new Set<number | string>();
    for (const x of all) items.add(x);
    this.sel.items.set(o.id, items);
    this.drawSelection();
    const word = mode === 'face' ? 'face' : 'vertex';
    this.deps.say(`${all.length} ${all.length === 1 ? word : mode === 'face' ? 'faces' : 'vertices'} of ${o.name} selected${add ? ' (added)' : ''}`);
  }

  /** The edge the last click picked on screen (Edge mode), for a double-click's loop. */
  private lastEdgePick: { id: string; key: string } | null = null;

  /**
   * Loop or ring select (the Forge's owner (crispy, OT.R112), 2026-11-18: "implement the loop/ring select"; every modeller's): the
   * selected edges' loops (`./selection` `edgeLoop`) or rings (`edgeRing`) added to the selection -- or, given `from`,
   * those edges'. Edge mode only; each edge walks the faces of its own object.
   */
  selectEdges(how: 'loop' | 'ring', from?: readonly { id: string; key: string; side?: number }[]): void {
    if (!this.geo || this.sel.mode !== 'edge') { this.deps.say(`Select ${how === 'loop' ? 'Loop' : 'Ring'} works on edges: select one in Edge mode`, true); return; }
    const seeds: readonly { id: string; key: string; side?: number }[] = from ?? [...this.sel.objects].flatMap((id) => [...(this.sel.items.get(id) ?? [])].map((key) => ({ id, key: key as string })));
    const cam = this.deps.camera();
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld).toArray();
    if (!seeds.length) { this.deps.say('Select an edge first', true); return; }
    let added = 0;
    const facesOf = new Map<string, number[]>();
    for (const seed of seeds) {
      const { id, key } = seed;
      const o = this.objectById(id);
      if (!o) continue;
      let faces = facesOf.get(id);
      if (!faces) { faces = objectFaces(o); facesOf.set(id, faces); }
      const [a, b] = edgeOfKey(key);
      // The side a loop runs round where it cannot go on: the face the pointer was on, else the edge's face turned most
      // toward the camera.
      const facing = (f: number): number => { const n = faceNormal(o.mesh, f), p = facePoints(o.mesh, f)[0]!; return dot(n, sub(eye, p)) / (length(sub(eye, p)) || 1); };
      const side = seed.side ?? (edgeMap(o.mesh, faces).get(key)?.faces ?? []).sort((x, y) => facing(y) - facing(x))[0];
      const walk = how === 'loop' ? edgeLoop(o.mesh, faces, a, b, side) : edgeRing(o.mesh, faces, a, b);
      let set = this.sel.items.get(id);
      if (!set) { set = new Set(); this.sel.items.set(id, set); }
      this.sel.objects.add(id);
      for (const k of walk) if (!set.has(k)) { set.add(k); added++; }
    }
    this.drawSelection();
    this.deps.say(added ? `${how === 'loop' ? 'Loop' : 'Ring'}: ${added} edge${added === 1 ? '' : 's'} added` : `No ${how} goes on from the selected edge${seeds.length === 1 ? '' : 's'}`);
  }

  /**
   * Grow or Shrink Selection (`./selection` `growSelection`): each selected object's points, edges or faces a step bigger
   * or smaller, within its own object. Point, Edge and Face mode; the change counted.
   */
  growSelection(how: 'grow' | 'shrink'): void {
    const mode = this.sel.mode;
    if (!this.geo || mode === 'object') { this.deps.say(`${how === 'grow' ? 'Grow' : 'Shrink'} works on points, edges or faces`, true); return; }
    let before = 0, after = 0;
    for (const id of [...this.sel.objects]) {
      const o = this.objectById(id);
      const items = this.sel.items.get(id);
      if (!o || !items) continue;
      before += items.size;
      const next = growSelection(o.mesh, objectFaces(o), mode, items, how);
      after += next.size;
      if (next.size) this.sel.items.set(id, next);
      else { this.sel.items.delete(id); this.sel.objects.delete(id); }
    }
    if (!before) { this.deps.say(`Select ${modeWord(mode, 2)} first`, true); return; }
    this.drawSelection();
    const d = Math.abs(after - before);
    this.deps.say(d ? `${how === 'grow' ? 'Grow' : 'Shrink'}: ${d} ${how === 'grow' ? 'added' : 'taken off'}, ${after} selected` : `${how === 'grow' ? 'Nothing more touches the selection' : 'The selection has no border to take off'}`);
  }

  private setMode(mode: SelectMode): void {
    if (!this.geo || this.blockOn) return;                                     // Create on: no selection mode to choose (`drawBar`)
    if (this.knifeOn) this.setKnife(false);                                    // a mode chosen mid-tool resets the tool
    if (this.lineTool) this.setLineTool(null);
    if (this.lastOp) { this.lastOp = null; this.drawToolPanel(); }             // and ends the last tool's adjusting
    // Choosing a selection mode is choosing to select, not paint -- but on the Texture layer it is what a dab covers.
    if (this.tool !== 'select' && !this.shapeLocked) this.setTool('select');
    this.sel = convertSelection(this.geo, this.sel, mode);
    this.drawSelection();
  }

  /** Each selected object's faces the tools act on: a face selection's, or every face of an object selected whole. */
  private selectedFaceSets(): { o: GeoObject; faces: number[] }[] {
    if (!this.geo) return [];
    const out: { o: GeoObject; faces: number[] }[] = [];
    const facesOf = objectFacesIndex();                       // a world's objects share a mesh: its faces read once
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      const faces = this.sel.mode === 'object' ? facesOf(o) : this.sel.mode === 'face' ? [...(this.sel.items.get(id) ?? [])] as number[] : [];
      if (faces.length) out.push({ o, faces });
    }
    return out;
  }

  private forFaces(run: (m: EditMesh, faces: number[], o: GeoObject) => void): boolean {
    const sets = this.selectedFaceSets();
    if (!sets.length) { this.deps.say('Select faces first (Face mode), or objects', true); return false; }
    for (const { o, faces } of sets) run(o.mesh, faces, o);
    return true;
  }

  private deleteSelection(): void {
    if (!this.geo) return;
    const geo = this.geo;
    this.edit('Delete geometry', () => {
      if (!this.sel.objects.size) return false;
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        if (!o) continue;
        const items = this.sel.items.get(id);
        if (this.sel.mode === 'object') { if (o.group === undefined) removeObject(geo, id); else deleteFaces(o.mesh, objectFaces(o)); }
        else if (this.sel.mode === 'face' && items) deleteFaces(o.mesh, items as Set<number>);
        else if (this.sel.mode === 'point' && items) deleteVerts(o.mesh, items as Set<number>);
        else if (this.sel.mode === 'edge' && items) deleteEdges(o.mesh, [...items].map((k) => edgeOfKey(k as string)));
        markReshaped(o);
      }
      this.sel = emptySelection(this.sel.mode);
      return true;
    });
  }

  /**
   * A level editor's dissolve (Backspace): in point mode each point goes and the faces round it merge (a point on a straight run
   * just leaves its edge); in edge mode each edge's two faces merge; in face mode the selected faces that touch merge.
   * Object mode has nothing to dissolve: Backspace deletes, as Delete does.
   */
  private dissolveSelection(): void {
    if (!this.geo) return;
    if (this.sel.mode === 'object') { this.deleteSelection(); return; }
    let kept = 0, made = 0;
    const stayed: FacesStayed = noneStayed();
    const faceObjects = this.sel.mode !== 'point' ? [...this.sel.objects].filter((id) => this.sel.items.get(id)?.size).length : 0;
    const picked = [...this.sel.items.values()].reduce((n, s) => n + s.size, 0);
    const after = emptySelection(this.sel.mode === 'face' ? 'face' : this.sel.mode);
    this.edit(this.sel.mode === 'face' ? 'Combine faces' : 'Dissolve', () => {
      if (!this.sel.objects.size) return false;
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        const items = this.sel.items.get(id);
        if (!o || !items?.size) continue;
        if (this.sel.mode === 'point') { const r = dissolveVerts(o.mesh, items as Set<number>); kept += r.kept; made += r.faces.length; }
        else if (this.sel.mode === 'edge') { const r = dissolveEdges(o.mesh, [...items].map((k) => edgeOfKey(k as string)), stayed); kept += r.kept; made += r.faces.length; }
        else {
          const left = dissolveFaces(o.mesh, [...items] as number[], stayed);
          made += left.length;
          after.objects.add(id);
          after.items.set(id, new Set(left));
        }
        refreshUvs(o.mesh, objectFaces(o), this.size);   // each face's uvs laid again from its mapping, as a level editor does after an edit
        markReshaped(o);
      }
      this.sel = after;
      return made > 0;
    });
    const what = this.sel.mode === 'face' ? 'faces combined' : `${this.sel.mode === 'point' ? 'points' : 'edges'} dissolved`;
    if (kept && this.sel.mode === 'point') this.deps.say(`${what}; ${kept} left (on a border, or their faces would not make one face)${refusedWhy()}`, made === 0);
    // Edge and Face mode name each reason an edge stayed (the Forge's owner (OT.R112), 2026-12-04: "when I try to dissolve multiple
    // faces into one, it sometimes doesn't completely dissolve ... is this a bug, or a limitation?"; "same thing seems
    // to happen when trying to dissolve edges"): Face mode said nothing, Edge mode only "on a border, or ...".
    if (this.sel.mode !== 'point') {
      const why = [
        stayed.flipped ? `${stayed.flipped} between faces wound opposite ways (one faces the other way)` : '',
        stayed.angle ? `${stayed.angle} between faces not in one plane` : '',
        stayed.bent ? `${stayed.bent} where the joined face would not lie flat (its corners off one plane: it would fold, so it stays split)` : '',
        stayed.unwelded ? `${stayed.unwelded} where faces touch without sharing an edge (points not shared, or a point on one side only: Merge the points first)` : '',
        stayed.open - stayed.unwelded * 2 > 0 ? `${stayed.open - stayed.unwelded * 2} on a border (one face)` : '',
        stayed.many ? `${stayed.many} of three faces or more` : '',
        stayed.shape ? `${stayed.shape} where joining would not make one simple face` : '',
        faceObjects > 1 ? `selection in ${faceObjects} objects (only joins within one object: Merge Meshes first)` : '',
      ].filter(Boolean);
      // Faces left apart with no reason found: said all the same, never silent (the Forge's owner (OT.R112), 2026-12-04: "can we get an
      // error message or warning?").
      const apart = this.sel.mode === 'face' && made > faceObjects;
      if (!why.length && apart) why.push(`${made} faces left: they share no edge the dissolve could find`);
      const head = this.sel.mode === 'face' ? `Dissolve: ${picked} faces made ${made}` : `Dissolve: ${made ? 'some' : 'no'} edges taken away`;
      if (why.length || lastRefusal) this.deps.say(`${head}; left -- ${why.join('; ')}${refusedWhy()}`, made === 0 || apart);
    }
  }

  private extrude(): void { this.parametric('extrude', 'Extrude', () => this.extrudeRun()); }
  private extrudeRun(): void {
    if (this.sel.mode !== 'face') { this.deps.say('Extrude works on faces: select them in Face mode', true); return; }
    const unit = this.tp('extrude', 'distance');
    // The walls world-aligned (a level editor's new faces), at the extruded face's own texel scale where it has a mapping: each
    // wall's corners were its edge's, the same uv top and bottom, so its texture ran in stripes (the Forge's owner (crispy, OT.R112), 2026-11-17:
    // "When I extrude a face, there is no created geometry on the side walls"). The gizmo's move then keeps them mapped
    // (`transformVerts` rewrites a mapped face's uvs).
    this.edit('Extrude', () => this.forFaces((m, faces, o) => {
      const scaleOf = new Map(faces.map((f) => [f, m.faces[f]?.mapping?.scaleU ?? this.scaleTexel()] as const));
      const { walls } = extrudeFacesBy(m, faces, unit);
      if (!walls.length && lastRefusal) this.deps.say(`Extrude: nothing made${refusedWhy()}`, true);
      const texel = Math.min(...scaleOf.values());
      for (const w of walls) { const face = m.faces[w]; if (face) face.mapping = worldAligned(faceNormal(m, w), texel); }
      refreshUvs(m, walls, this.size);
      markReshaped(o);
    }));
  }

  /**
   * A level editor's Bridge (the Forge's owner (crispy, OT.R112), 2026-11-18: "lets start with a bridge tool first"; a browser adaptation): two selected
   * faces joined by new faces between them, the two removed (`./ops` `bridgeFaces`), or two selected edges joined by one
   * face (`bridgeEdges`). The new faces are world-aligned at the source face's texel scale, as an extrude's walls are,
   * and carry its object and collision. Two faces or edges of two objects: the objects merged into one first (a map's
   * section takes the other in; two sections already share the world's mesh). One edit; the new faces selected.
   */
  /** Bridge on two runs of open edges in one object (`./ops` `bridgeEdgeRuns`): the new faces world-aligned, selected. */
  private bridgeRuns(picked: readonly { o: GeoObject; item: number | string }[]): void {
    const o = picked[0]!.o;
    const blocked = this.bridgeBlocked(picked);
    if (blocked) { this.deps.say(`Bridge: ${blocked}`, true); return; }
    const texel = this.scaleTexel();
    let made = 0, error = '';
    this.edit('Bridge edges', () => {
      const r = bridgeEdgeRuns(o.mesh, picked.map((p) => edgeOfKey(p.item as string)));
      if ('error' in r) { error = r.error; return false; }
      for (const f of r.faces) { const face = o.mesh.faces[f]; if (face) face.mapping = worldAligned(faceNormal(o.mesh, f), texel); }
      refreshUvs(o.mesh, r.faces, this.size);
      markReshaped(o);
      made = r.faces.length;
      this.sel = this.madeSelection([{ o, faces: r.faces }]);
      return true;
    });
    if (error) this.deps.say(error, true);
    else this.deps.say(`Bridged: ${made} new face${made === 1 ? '' : 's'}`);
  }

  private bridge(): void { this.parametric(this.sel.mode === 'face' ? 'bridge' : 'bridgeEdges', 'Bridge', () => this.bridgeRun()); }
  private bridgeRun(): void {
    if (!this.geo) return;
    const mode = this.sel.mode;
    if (mode !== 'face' && mode !== 'edge') { this.deps.say('Bridge works on two faces (Face mode) or two edges (Edge mode)', true); return; }
    const picked: { o: GeoObject; item: number | string }[] = [];
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      for (const item of this.sel.items.get(id) ?? []) if (o) picked.push({ o, item });
    }
    const what = mode === 'face' ? 'faces' : 'edges';
    if (mode === 'edge' && picked.length > 2) { this.bridgeRuns(picked); return; }
    if (picked.length !== 2) { this.deps.say(`Bridge joins two ${what}: ${picked.length} selected`, true); return; }
    let [one, two] = picked as [{ o: GeoObject; item: number | string }, { o: GeoObject; item: number | string }];
    if (one.o.mesh !== two.o.mesh && one.o.group !== undefined && two.o.group !== undefined) {
      this.deps.say('Bridge joins two pieces of one mesh, or a map section and an object of its own', true);
      return;
    }
    const geo = this.geo;
    const scaleTexel = this.scaleTexel();
    let error = '';
    let merged = false;
    let made = 0;
    this.edit(`Bridge ${what}`, () => {
      // Two meshes: the second object into the first (a map's section always takes the other in), its items renumbered.
      if (one.o.mesh !== two.o.mesh) {
        if (two.o.group !== undefined) [one, two] = [two, one];
        const into = one.o, src = two.o.mesh;
        const faceBase = into.mesh.faces.length, vertBase = into.mesh.verts.length / 3;
        const faceAt = new Map<number, number>();
        let k = 0;
        src.faces.forEach((f, i) => { if (f) faceAt.set(i, faceBase + k++); });
        const item = mode === 'face' ? faceAt.get(two.item as number)! : edgeOfKey(two.item as string).map((v) => v + vertBase).join('_');
        if (!mergeObjects(geo, [into.id, two.o.id])) { error = 'The two objects could not be merged'; return false; }
        two = { o: into, item };
        merged = true;
      }
      const m = one.o.mesh;
      // The source face (the first face, or the face along the first edge): its texel scale, read before it goes.
      const src = mode === 'face' ? one.item as number : edgeMap(m).get(one.item as string)?.faces[0];
      const texel = (src !== undefined ? m.faces[src]?.mapping?.scaleU : undefined) ?? scaleTexel;
      const r = mode === 'face'
        ? bridgeFaces(m, one.item as number, two.item as number, this.tp('bridge', 'segments'))
        : bridgeEdges(m, edgeOfKey(one.item as string) as [number, number], edgeOfKey(two.item as string) as [number, number]);
      if ('error' in r) { error = r.error; return false; }
      // The new faces' texture: world-aligned at the source's texel scale (as an extrude's walls), their UVs laid.
      for (const f of r.faces) { const face = m.faces[f]; if (face) face.mapping = worldAligned(faceNormal(m, f), texel); }
      refreshUvs(m, r.faces, this.size);
      markReshaped(one.o);
      made = r.faces.length;
      this.sel = this.madeSelection([{ o: one.o, faces: r.faces }]);
      return true;
    });
    if (error) { this.deps.say(error, true); return; }
    this.deps.say(`Bridged: ${made} new face${made === 1 ? '' : 's'}${merged ? ' (the two objects merged into one)' : ''}`);
  }

  /**
   * A test instrument (the page's development build only, `__forgeCollision.geoMesh` / `geoSelect`; no game behaviour):
   * an object's points and face rings, and a selection set directly -- so a browser run can choose a box's top face or an
   * edge by its place, as a click would, without hunting for it on screen.
   */
  testMesh(id: string): { verts: number[]; faces: (number[] | null)[]; surfaces: (number[] | null)[]; uvs: (number | 'none' | null)[]; cornerUvs: (number[] | null)[] } | null {
    const o = this.objectById(id);
    if (!o) return null;
    const mine = new Set(objectFaces(o));
    // Each face's texture state: 'none' with no mapping, else how far (in texture widths) its corners' uvs lie from
    // where its mapping puts them -- 0 when they agree.
    const uvOff = (i: number): number | 'none' => {
      const f = o.mesh.faces[i]!;
      if (!f.mapping) return 'none';
      const sz = this.size(o.mesh.styles[f.style]!.style.textureName) ?? [1, 1];
      let worst = 0;
      for (const c of f.corners) {
        const [u, v] = mappedUv(f.mapping, vertPos(o.mesh, o.mesh.cVert[c]!), sz);
        worst = Math.max(worst, Math.abs(u - o.mesh.cUv[c * 2]!), Math.abs(v - o.mesh.cUv[c * 2 + 1]!));
      }
      return worst;
    };
    return {
      verts: [...o.mesh.verts],
      faces: o.mesh.faces.map((f, i) => (f && mine.has(i) ? faceVerts(o.mesh, i) : null)),
      surfaces: o.mesh.faces.map((f, i) => (f && mine.has(i) && f.surface ? [...f.surface] : null)),
      uvs: o.mesh.faces.map((f, i) => (f && mine.has(i) ? uvOff(i) : null)),
      cornerUvs: o.mesh.faces.map((f, i) => (f && mine.has(i) ? f.corners.flatMap((c) => [o.mesh.cUv[c * 2]!, o.mesh.cUv[c * 2 + 1]!]) : null)),
    };
  }

  /**
   * New faces a tool made given a level editor's texture for them (the Forge's owner (crispy, OT.R112), 2026-11-20: "fill the same hole, the texture
   * applied is not great, it is rotated"): world-aligned, as Create lays a shape's faces and Extrude, Bevel and Bridge lay
   * theirs, at `texel` -- else the finest texel scale of the faces beside them, else the map's -- their uvs laid. Without
   * it a face made with no mapping keeps the uvs its corners were copied with, from the faces round it: rotated, stretched.
   */
  private alignNewFaces(m: EditMesh, made: readonly number[], within: readonly number[], texel?: number): void {
    const mine = new Set(made);
    const em = edgeMap(m, within);
    for (const f of made) {
      const face = m.faces[f];
      if (!face) continue;
      let t = texel;
      if (t === undefined) {
        const vs = faceVerts(m, f);
        const beside = vs.flatMap((a, i) => em.get(edgeKey(a, vs[(i + 1) % vs.length]!))?.faces ?? []).filter((g) => !mine.has(g));
        const scales = beside.map((g) => m.faces[g]?.mapping?.scaleU).filter((x): x is number => !!x);
        t = scales.length ? Math.min(...scales) : this.scaleTexel();
      }
      face.mapping = worldAligned(faceNormal(m, f), t);
    }
    refreshUvs(m, made, this.size);
  }
  /* ---------- the agent's hands (`../agent/geometry`; a browser adaptation, FG.R2): each the person's own button ---------- */

  /** Geometry mode as the agent reads it: on or off, the layer, the selection mode, the layer's objects and the selection. */
  agentState(): AgentGeometryState {
    const objects = (this.active ? this.geo?.objects ?? [] : []).map((o) => {
      const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
      for (const v of selectionVerts(this.objectSelection([o.id]), o)) {
        const p = vertPos(o.mesh, v);
        for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i]!, p[i]!); max[i] = Math.max(max[i]!, p[i]!); }
      }
      const r = (n: number): number => Math.round(n * 1000) / 1000;
      const box = Number.isFinite(min[0]);
      return { id: o.id, name: o.name, kind: o.kind, min: box ? min.map(r) as Vec3 : null, max: box ? max.map(r) as Vec3 : null };
    });
    return {
      active: this.active, layer: this.collisionOn ? 'collision' : 'geometry',
      tool: this.sculptOn ? 'displacement' : this.textureOn ? 'texture' : this.vertexOn ? 'vertexpaint' : this.blockOn ? 'create' : 'select',
      mode: this.sel.mode, objects,
      selection: { mode: this.sel.mode, objects: [...this.sel.objects], items: [...this.sel.items].map(([id, items]) => ({ id, items: [...items] })) },
    };
  }

  /**
   * An object's points and live faces by index (the indices `agentSelect` takes), each face's texture, its displacements
   * and each point's vertex colour -- what the agent reads back after a brush run -- or null when the layer has none of that id.
   */
  agentMesh(id: string): AgentGeometryMesh | null {
    const o = this.active ? this.objectById(id) : undefined;
    if (!o) return null;
    const m = o.mesh;
    const mine = new Set(objectFaces(o));
    const r3 = (n: number): number => Math.round(n * 1000) / 1000;
    const displacements: AgentDisplacement[] = [];
    const colours: ([number, number, number, number] | null)[] = new Array(m.verts.length / 3).fill(null);
    for (const f of mine) {
      const face = m.faces[f];
      if (!face) continue;
      for (const c of face.corners) {
        const v = m.cVert[c]!;
        if (!colours[v]) colours[v] = [0, 1, 2, 3].map((k) => Math.round(m.cColor[c * 4 + k]! * VERTEX_UNITY)) as [number, number, number, number];
      }
      if (!isDisplaced(face)) continue;
      const h = face.disp.heights;
      displacements.push({ face: f, level: face.disp.power, minHeight: r3(Math.min(...h)), maxHeight: r3(Math.max(...h)), sideways: !!face.disp.offsets?.some((x) => Math.abs(x) > 1e-9) });
    }
    return {
      id, verts: [...m.verts], faces: m.faces.map((f, i) => (f && mine.has(i) ? faceVerts(m, i) : null)),
      textures: m.faces.map((f, i) => (f && mine.has(i) ? m.styles[f.style]?.style.textureName || null : null)),
      displacements, colours,
    };
  }

  /** The face nearest each point (within `AGENT_FACE_REACH_M_ADAPTATION`), by object: `geometry.texture`'s points. */
  private facesAtPoints(points: readonly (readonly number[])[]): { o: GeoObject; faces: number[] }[] {
    const index = this.faceIndex();
    if (!index) return [];
    const reach = AGENT_FACE_REACH_M_ADAPTATION / (this.forMap?.metersPerUnit ?? 1);
    const out = new Map<GeoObject, Set<number>>();
    for (const p of points) {
      let best: { o: GeoObject; f: number; d: number } | null = null;
      for (const { object: o, faces } of index.near(p, reach)) {
        for (const f of faces) {
          const ps = facePoints(o.mesh, f);
          for (const [a, b, c] of triangulate(ps)) {
            const q = closestOnTriangle(p, ps[a]!, ps[b]!, ps[c]!);
            const d = Math.hypot(q[0] - p[0]!, q[1] - p[1]!, q[2] - p[2]!);
            if (d <= reach && (!best || d < best.d)) best = { o, f, d };
          }
        }
      }
      if (best) { let s = out.get(best.o); if (!s) { s = new Set(); out.set(best.o, s); } s.add(best.f); }
    }
    return [...out].map(([o, fs]) => ({ o, faces: [...fs] }));
  }

  /** The displaced face whose grid comes nearest `at` within `r`, the brush centred on `at`: an agent's dab's hit. */
  private sculptHitNear(at: Vec3, r: number): { object: GeoObject; face: number; at: Vec3 } | null {
    let best: { object: GeoObject; face: number; at: Vec3 } | null = null, bestD = Infinity;
    for (const { o, faces } of this.sculptReach(at, r)) {
      const ctx = this.ctxOf(o.mesh);
      for (const f of faces) {
        const pos = gridPositions(o.mesh, f, ctx);
        for (let k = 0; k * 3 < pos.length; k++) {
          const d = Math.hypot(pos[k * 3]! - at[0], pos[k * 3 + 1]! - at[1], pos[k * 3 + 2]! - at[2]);
          if (d < bestD) { bestD = d; best = { object: o, face: f, at }; }
        }
      }
    }
    // A plain face's point (`plainReach`): the brush moves mesh points where there is no grid.
    for (const { o, verts } of this.plainReach(at, r, (m) => this.strokePoints(m).topo)) {
      const topo = this.strokePoints(o.mesh).topo;
      for (const v of verts) {
        const p = vertPos(o.mesh, v);
        const d = Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
        const f = topo.faces.get(v)?.[0];
        if (f !== undefined && d < bestD) { bestD = d; best = { object: o, face: f, at }; }
      }
    }
    return best;
  }

  /**
   * `geometry.sculpt`: the Displacement brush run straight on the geometry -- no viewport, no camera -- by the brush's own
   * dabs (`dabSculptHit`) at the points given and between them, or Move's hold and carry (`grabSculptHit`); the settings
   * given for this run alone, the panel's put back after. One undo step, as a stroke's.
   */
  agentSculpt(a: AgentSculptArgs): AgentGeometryResult {
    if (!this.geo) throw new ForgeAgentError('GEOMETRY_OFF', 'No geometry open');
    const was = { ...this.sbrush }, wasR = this.sculptRadiusM;
    const mpu = this.forMap?.metersPerUnit ?? 1;
    this.sbrush.mode = a.mode;
    if (a.strength !== undefined) this.sbrush.strength = a.strength;
    if (a.falloff) this.sbrush.falloff = a.falloff;
    if (a.level !== undefined) this.sbrush.level = a.level;
    if (a.height !== undefined) this.sbrush.heightM = a.height;
    if (a.step !== undefined) this.sbrush.stepM = a.step;
    if (a.noiseSize !== undefined) this.sbrush.noiseM = a.noiseSize;
    if (a.radius !== undefined) this.sculptRadiusM = a.radius;
    if (a.direction) { this.sbrush.normal = 'press'; this.agentPush = normalize(a.direction); } else if (a.normal) this.sbrush.normal = a.normal;
    try {
      return this.agentRun(() => {
        if (!this.drawn || !this.sources.size) this.redrawWorld();
        this.endStroke();
        this.sstroke = {
          pointerId: -1, lastX: 0, lastY: 0, smooth: false, target: null, warned: false, grab: null, pressDir: null,
          meshes: new Map(), changed: new Map(), pending: new Map(), queued: false, slots: null, touched: new Set(), grids: new Map(),
      points: new Map(), plane: null, partMeshes: null, rampFrom: null, rampTo: null,
        };
        const r = this.sculptRadius();
        let hits = 0;
        if (a.mode === 'move') {
          const hit = this.sculptHitNear(a.points[0]!, r);
          const held = hit ? this.grabSculptHit(hit) : null;
          if (hit) hits++;
          if (held) {
            const lift = ((a.lift ?? 0) / mpu) * this.sbrush.strength;   // as the drag's: Strength the share of it
            for (const [m, grabs] of held.holds) this.sculptReshaped(m, moveGrab(m, grabs, lift));
            for (const [m, pts] of held.points) this.pointsMoved(m, movePoints(m, pts, lift));
          }
        } else {
          for (const at of brushPath(a.points, r * AGENT_DAB_SPACING_ADAPTATION)) {
            const hit = this.sculptHitNear(at, r);
            if (!hit) continue;
            hits++;
            this.dabSculptHit(hit);
          }
        }
        if (!hits) this.deps.say(`Displacement: nothing to sculpt within the brush (${this.sculptRadiusM} m) of those points -- geometry.read {id} lists the points`, true);
        this.endSculptStroke();
      });
    } finally {
      Object.assign(this.sbrush, was);
      this.sculptRadiusM = wasR;
      this.agentPush = null;
      this.sculptChanged();
    }
  }

  /**
   * `geometry.vertexpaint`: the Vertex Paint brush run straight on the geometry -- no viewport -- by the brush's own dabs
   * (`dabVertexCentre`) at the points given and between them; the settings given for this run alone. One undo step.
   */
  agentVertexPaint(a: AgentVertexPaintArgs): AgentGeometryResult {
    if (this.collisionOn) throw new ForgeAgentError('BLOCKED', 'Vertex colours are the Geometry layer\'s: geometry.mode {on: true, layer: "geometry"}');
    if (!this.geo) throw new ForgeAgentError('GEOMETRY_OFF', 'No geometry open');
    const was = { ...this.vbrush, rgb: [...this.vbrush.rgb] as [number, number, number] }, wasR = this.vertexRadiusM;
    if (a.channel) this.vbrush.channel = a.channel;
    if (a.rgb) this.vbrush.rgb = [...a.rgb];
    if (a.alpha !== undefined) this.vbrush.alpha = a.alpha;
    if (a.strength !== undefined) this.vbrush.strength = a.strength;
    if (a.falloff) this.vbrush.falloff = a.falloff;
    if (a.radius !== undefined) this.vertexRadiusM = a.radius;
    try {
      return this.agentRun(() => {
        if (!this.drawn || !this.sources.size) this.redrawWorld();
        this.endStroke();
        this.vstroke = {
          pointerId: -1, lastX: 0, lastY: 0, smooth: !!a.smooth, layer: undefined, locked: false,
          corners: 0, parts: new Set(), objects: new Set(), queued: false, refused: false, allParts: new Set(), allObjects: new Set(),
        };
        const r = this.vertexRadius();
        for (const at of brushPath(a.points, r * AGENT_DAB_SPACING_ADAPTATION)) this.dabVertexCentre(at);
        if (!this.vstroke?.corners) this.deps.say(`Vertex Paint: no vertex changed within the brush (${this.vertexRadiusM} m) of those points${this.sel.objects.size ? ' and the selection' : ''}`, true);
        this.endVertexStroke();
      });
    } finally {
      Object.assign(this.vbrush, was);
      this.vertexRadiusM = wasR;
      this.vertexBrushChanged();
    }
  }

  /** The agent's run of `act`: whether it made an edit, and the last words the editor said doing it. */
  private agentRun(act: () => void, changedBy: 'edit' | 'selection' = 'edit'): AgentGeometryResult {
    const deps = this.deps as { say: GeometryEditorDeps['say'] };
    const say = deps.say;
    let said: string | null = null, warned = false;
    deps.say = (text, warn) => { said = text; warned = !!warn; say(text, warn); };
    const edits = this.editCount;
    const selWas = JSON.stringify(this.agentState().selection);
    try { act(); } finally { deps.say = say; }
    const changed = changedBy === 'edit' ? this.editCount !== edits : JSON.stringify(this.agentState().selection) !== selWas;
    return { changed, said, warned, state: this.agentState() };
  }

  /** Geometry mode on or off (as the mode picker turns it), and the layer: geometry or collision. */
  agentSetMode(on: boolean, layer?: 'geometry' | 'collision'): AgentGeometryResult {
    return this.agentRun(() => {
      this.setActive(on);
      if (on && layer) this.setLayer(layer);
    }, 'selection');
  }

  /** Create's shape from plan corners `from`, `to` on the level `y`, `height` high, its settings over Create's own. */
  agentCreate(shape: Exclude<BlockShape, 'polygon'>, from: [number, number], to: [number, number], y: number, height: number,
    given: Record<string, number | string | boolean>): AgentGeometryResult {
    const known = new Set(SHAPE_SETTINGS[shape].map((d) => d.key));
    const unknown = Object.keys(given).filter((k) => !known.has(k));
    if (unknown.length) throw new ForgeAgentError('INVALID_ARGUMENT', `${shape} has no setting ${unknown.join(', ')}${known.size ? ` (its settings: ${[...known].join(', ')})` : ' (it has none)'}`);
    if (this.sculptOn) this.setDisplacementTool(false);           // Create's, as its tab: the Displacement tool left
    if (this.textureOn || this.vertexOn) this.setPaintLayerTool(null, true);   // Create's, as its tab: the paint tools left
    if (!blockMakes(shape, from, to, height)) throw new ForgeAgentError('INVALID_ARGUMENT', 'That shape has no size: give it some width, depth and height');
    if (this.blockOn) this.setBlockOn(false);
    if (this.knifeOn) this.setKnife(false);
    if (this.lineTool) this.setLineTool(null);
    const frame: BlockFrame = { origin: [0, y, 0], u: [1, 0, 0], n: [0, 1, 0], v: [0, 0, 1] };
    const settings = shapeSettings(shape, { ...this.settingsFor(shape), ...given });
    let made: string | null = null;
    const out = this.agentRun(() => { made = this.makeShape(shape, frame, from, to, height, null, settings); });
    return { ...out, made: made ? [made] : [] };
  }

  /** A selection set as clicks set it, each pick checked against its object's points, edges or faces. */
  agentSelect(mode: SelectMode, picks: readonly { id: string; items: readonly (number | string)[] }[]): AgentGeometryResult {
    for (const { id, items } of picks) {
      const o = this.objectById(id);
      if (!o) throw new ForgeAgentError('NOT_FOUND', `No geometry object ${id} on this layer`);
      if (mode === 'object') continue;
      const faces = objectFaces(o);
      const ok = mode === 'face' ? new Set<number | string>(faces)
        : mode === 'point' ? new Set<number | string>(selectionVerts(this.objectSelection([id]), o))
          : new Set<number | string>(faces.flatMap((f) => { const vs = faceVerts(o.mesh, f); return vs.map((a, i) => edgeKey(a, vs[(i + 1) % vs.length]!)); }));
      const missing = items.filter((it) => !ok.has(it));
      if (missing.length) throw new ForgeAgentError('NOT_FOUND', `${id} has no ${mode} ${missing.slice(0, 8).join(', ')} (forge.geometry {id} reads its points and faces)`);
    }
    if (this.blockOn) this.setBlockOn(false);
    if (this.knifeOn) this.setKnife(false);
    if (this.lineTool) this.setLineTool(null);
    if (this.lastOp) { this.lastOp = null; this.drawToolPanel(); }
    return this.agentRun(() => {
      this.sel = emptySelection(mode);
      for (const { id, items } of picks) { this.sel.objects.add(id); if (mode !== 'object') this.sel.items.set(id, new Set(items)); }
      this.drawSelection();
      this.drawBar();
    }, 'selection');
  }

  /** An Edit or Select tool's button pressed on the selection, its Tool panel settings `given` for this run alone. */
  agentTool(tool: AgentGeometryTool, given: Record<string, number>): AgentGeometryResult {
    const groups = tool === 'subdivide' ? ['subdivide', 'subdivideEdges'] : [tool];
    const defs = groups.flatMap((g) => (TOOL_SETTINGS[g] ?? SCULPT_AGENT_SETTINGS[g] ?? []).map((d) => ({ g, d })));
    // The Displacement layer's buttons act on the drawn geometry (they are hidden on the Collision layer, as the button is).
    // The Sculpt tool and its buttons are on both layers; Texture and Vertex Paint the Geometry layer's alone.
    if (['texture', 'vertexpaint'].includes(tool) && this.collisionOn) {
      throw new ForgeAgentError('BLOCKED', 'That is a Geometry layer tool: editor.mode {mode: "geometry", layer: "geometry"}');
    }
    for (const [k, v] of Object.entries(given)) {
      const hit = defs.find((x) => x.d.key === k);
      if (!hit) throw new ForgeAgentError('INVALID_ARGUMENT', `${tool} has no setting ${k}${defs.length ? ` (its settings: ${defs.map((x) => x.d.key).join(', ')})` : ' (it has none)'}`);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < hit.d.min || v > hit.d.max) throw new ForgeAgentError('INVALID_ARGUMENT', `${tool} ${k} must be a number from ${hit.d.min} to ${hit.d.max}`);
    }
    const run: Record<AgentGeometryTool, () => void> = {
      extrude: () => this.extrude(), inset: () => this.inset(), bevel: () => this.bevel(), extend: () => this.extendSelection(), thicken: () => this.thicken(),
      bridge: () => this.bridge(), fill: () => this.fillSelection(), loopcut: () => this.loopCutSelection(), connect: () => this.connectSelection(),
      subdivide: () => this.subdivide(), merge: () => this.mergeSelection(), collapse: () => this.collapseSelection(), mergemeshes: () => this.mergeMeshes(),
      separate: () => this.separate(),
      flip: () => this.edit('Flip faces', () => this.forFaces((m, fs, o) => flipFaces(m, this.sel.mode === 'face' ? objectFaces(o) : fs))),
      snapgrid: () => this.snapToGrid(), snapvert: () => this.snapToVertex(), snapedge: () => this.snapEdgeToEdge(), dissolve: () => this.dissolveSelection(),
      delete: () => this.deleteSelection(), selectall: () => this.selectAll(false), invert: () => this.selectAll(true),
      grow: () => this.growSelection('grow'), shrink: () => this.growSelection('shrink'), loop: () => this.selectEdges('loop'), ring: () => this.selectEdges('ring'),
      ribs: () => this.selectRibs(), copy: () => this.command('copy'), paste: () => this.command('paste'),
      displacement: () => this.setDisplacementTool(true),
      texture: () => this.setPaintLayerTool('texture'), vertexpaint: () => this.setPaintLayerTool('vertex'),
      select: () => { if (this.sculptOn) this.setDisplacementTool(false); this.setPaintLayerTool(null); if (this.blockOn) this.setBlockOn(false); },
      // Displace runs at the Subdivisions given for this run alone (the list's own put back after it).
      displace: () => {
        const was = this.sculptPower;
        if (given['subdivisions'] !== undefined) this.sculptPower = given['subdivisions'];
        try { this.sculptApply(); } finally { this.sculptPower = was; }
      },
      undisplace: () => this.sculptRemove(), bakedisplace: () => this.sculptBake(), levelup: () => this.sculptRelevel(1), leveldown: () => this.sculptRelevel(-1),
    };
    // The settings for this run alone: the person's own put back after it (never written to their preferences).
    const kept = new Map(groups.map((g) => [g, this.toolStore[g]] as const));
    for (const [k, v] of Object.entries(given)) { const g = defs.find((x) => x.d.key === k)!.g; this.toolStore[g] = { ...this.toolStore[g], [k]: v }; }
    const selecting = ['selectall', 'invert', 'grow', 'shrink', 'loop', 'ring', 'ribs', 'copy'].includes(tool);
    try { return this.agentRun(run[tool], selecting ? 'selection' : 'edit'); }
    finally { for (const [g, v] of kept) { if (v === undefined) delete this.toolStore[g]; else this.toolStore[g] = v; } }
  }

  /** The selection moved by `delta` as one gizmo drag: whole objects in Object mode, else the points of what is selected. */
  agentMove(delta: [number, number, number]): AgentGeometryResult {
    if (!this.sel.objects.size) throw new ForgeAgentError('NOT_FOUND', 'Nothing is selected: geometry.select first');
    if (this.shapeLocked) throw new ForgeAgentError('BLOCKED', 'The Texture, Vertex Paint and Displacement tools move no shapes: geometry.tool {tool: "select"} first');
    const mat = new Matrix4().makeTranslation(delta[0], delta[1], delta[2]).elements;
    return this.agentRun(() => {
      if (this.sel.mode === 'object') { this.transformObjects(mat, false); return; }
      this.edit(`Transform ${modeWord(this.sel.mode, 2)}`, () => {
        for (const id of this.sel.objects) {
          const o = this.objectById(id);
          if (!o) continue;
          transformVerts(o.mesh, selectionVerts(this.sel, o), mat, { textureLock: true, size: this.size });
          markReshaped(o);
        }
      });
    });
  }

  /** The selected objects' Transform row set (Object mode): position, rotation in degrees, or scale. */
  agentTransform(part: 'position' | 'rotation' | 'scale', value: [number, number, number]): AgentGeometryResult {
    if (this.sel.mode !== 'object' || !this.sel.objects.size) throw new ForgeAgentError('NOT_FOUND', 'Select whole objects first: geometry.select {mode: "object"}');
    return this.agentRun(() => this.setObjectTransform(part, value));
  }

  /**
   * Texture `name` (already in this map's tables: `../page` `lendTexture`) laid on the selection as a drop on it lays it
   * (`dropTexture`): every face of the selected objects, or the selected faces -- one edit, the chosen texture taken up.
   */
  agentTexture(name: string, points?: readonly (readonly number[])[]): AgentGeometryResult {
    if (this.collisionOn) throw new ForgeAgentError('BLOCKED', 'Textures are laid on the Geometry layer: geometry.mode {on: true, layer: "geometry"}');
    // The faces at the points given (no viewport), else the selection.
    const sets = points?.length ? this.facesAtPoints(points) : this.selectedFaceSets();
    if (!sets.length) {
      throw new ForgeAgentError('NOT_FOUND', points?.length
        ? `No face within ${AGENT_FACE_REACH_M_ADAPTATION} m of those points (geometry.read {id} lists the points and faces)`
        : 'Select objects or faces first: geometry.select {mode: "object" or "face"} -- or give points');
    }
    return this.agentRun(() => {
      this.setTexture(name);
      const scaleTexel = this.scaleTexel();
      this.edit('Texture faces', () => {
        for (const s of sets) applyTexture(s.o.mesh, s.faces, name, this.size, { align: 'keep', scaleTexel });
        return true;
      });
      const n = sets.reduce((k, s) => k + s.faces.length, 0);
      this.deps.say(`${name} on ${n} face${n === 1 ? '' : 's'}`);
    });
  }

  testSelect(mode: SelectMode, picks: readonly { id: string; items: readonly (number | string)[] }[]): void {
    if (!this.geo || this.blockOn || this.knifeOn) return;
    this.sel = emptySelection(mode);
    for (const { id, items } of picks) { this.sel.objects.add(id); if (mode !== 'object') this.sel.items.set(id, new Set(items)); }
    this.drawSelection();
  }

  /** The step the made-to-measure tools use (Inset, Bevel): the grid's, else a metre. */
  private toolStep(): number {
    return this.snapStep > 0 ? this.snapStep : 1 / (this.forMap?.metersPerUnit ?? 1);
  }

  /* ---------- the Edit tools' settings, adjusted after the fact ---------- */

  /** The tools' settings the user set (kept in this browser), over their starting values. */
  private toolStore: Record<string, Record<string, number>> = readToolSettings();
  /**
   * The last parametric tool run (the Forge's owner (crispy, OT.R112), 2026-11-19: "parametric values ... in real time"; as a modeller's "adjust
   * last operation"): the geometry and selection it ran on, and how to run it again -- so a setting changed in the panel
   * runs it again over what it started from, in the same undo step. Gone on any other edit, an undo, a mode change.
   */
  private lastOp: { tool: string; title: string; before: GeoObject[]; sel: Selection; run: () => void } | null = null;
  /** A run again: `quiet` while a setting is dragged (no history, no build), `amend` at its release (the same step). */
  private rerun: 'quiet' | 'amend' | null = null;
  /** A parametric tool's first run is under way (its edit keeps `lastOp`). */
  private parametricRunning = false;
  private toolPanel: HTMLElement | null = null;
  /** The run the panel was built for. */
  private toolPanelFor: object | null = null;

  /** A tool's setting now: the user's, else its start (the grid step's or a metre's multiple where it says). */
  private tp(tool: string, key: string): number {
    const def = TOOL_SETTINGS[tool]?.find((d) => d.key === key);
    const v = this.toolStore[tool]?.[key];
    if (typeof v === 'number' && Number.isFinite(v)) return def ? Math.min(def.max, Math.max(def.min, v)) : v;
    if (!def) return 0;
    if (def.grid !== undefined) return this.toolStep() * def.grid;
    if (def.metre !== undefined) return def.metre / (this.forMap?.metersPerUnit ?? 1);
    return def.value ?? 0;
  }

  /** A parametric tool run: its first run made, then kept as `lastOp` for the panel; a run again goes straight through. */
  private parametric(tool: string, title: string, run: () => void): void {
    if (!this.geo) return;
    if (this.rerun) { run(); return; }
    const sel: Selection = { mode: this.sel.mode, objects: new Set(this.sel.objects), items: new Map([...this.sel.items].map(([k, v]) => [k, new Set(v)])) };
    const before = cloneGeometry(this.geo).objects;
    const edits = this.editCount;
    this.parametricRunning = true;
    try { run(); } finally { this.parametricRunning = false; }
    this.lastOp = this.editCount !== edits ? { tool, title, before, sel, run } : null;
    this.drawToolPanel();
  }
  /** Edits made so far (`parametric` tells whether a tool made one). */
  private editCount = 0;

  /** The last parametric tool run again over what it started from (a setting changed): `quiet` live, `amend` kept. */
  private rerunLast(mode: 'quiet' | 'amend'): void {
    const op = this.lastOp;
    if (!op || !this.geo) return;
    const fresh = cloneGeometry({ ...this.geo, objects: op.before }).objects;
    this.geo.objects.splice(0, this.geo.objects.length, ...fresh);
    this.sel = { mode: op.sel.mode, objects: new Set(op.sel.objects), items: new Map([...op.sel.items].map(([k, v]) => [k, new Set(v)])) };
    this.rerun = mode;
    try { op.run(); } finally { this.rerun = null; }
  }

  /**
   * The last parametric tool's settings, in the Tool panel (as Create's; docked since 2026-12-04): a row each, changed live
   * as a value is dragged and kept at its release (`rerunLast`), Reset putting them back where they start. Shown while
   * the tool's result stands and nothing else has been done.
   */
  private drawToolPanel(rebuild = false): void {
    const op = this.lastOp;
    const defs = op ? TOOL_SETTINGS[op.tool] ?? [] : [];
    const shown = !!op && defs.length > 0 && this.active && !this.blockOn && !this.polyOn && !this.shapeLocked && !this.lineTool;
    if (!shown) { if (this.toolPanel) this.toolPanel.hidden = true; return; }
    // Built again only for another run (or Reset): a field being dragged is never taken from under the pointer.
    if (this.toolPanel && this.toolPanelFor === op && !rebuild) { this.toolPanel.hidden = false; return; }
    this.toolPanelFor = op;
    if (this.toolPanel) this.toolPanel.dataset['toolName'] = op!.title;
    const doc = this.deps.doc;
    let panel = this.toolPanel;
    if (!panel) {
      panel = doc.createElement('div');
      panel.className = 'fx-ai-legend fx-create-panel fx-tool-panel';
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'Edit tool settings');
      (this.deps.settingsHost?.() ?? this.deps.statusHost).append(panel);
      this.toolPanel = panel;
    }
    panel.hidden = false;
    panel.dataset['toolName'] = op!.title;
    panel.replaceChildren();
    const head = doc.createElement('div');
    head.className = 'fx-shape-settings-head';
    const title = doc.createElement('span');
    title.className = 'fx-create-panel-shape fx-tool-panel-title';
    title.textContent = op!.title;
    const reset = doc.createElement('button');
    reset.type = 'button';
    reset.className = 'fx-shape-reset';
    reset.textContent = 'Reset';
    reset.title = `Every ${op!.title} setting back to where it starts`;
    reset.addEventListener('click', () => { delete this.toolStore[op!.tool]; writeToolSettings(this.toolStore); this.rerunLast('amend'); this.drawToolPanel(true); });
    head.append(title, reset);
    panel.append(head);
    for (const d of defs) {
      if (d.when && this.tp(op!.tool, d.when.key) !== d.when.is) continue;
      const value = this.tp(op!.tool, d.key);
      const put = (v: number): void => { this.toolStore[op!.tool] = { ...this.toolStore[op!.tool], [d.key]: v }; };
      if (d.options) {
        const setting: ShapeSetting = { key: d.key, label: d.label, kind: 'choice', value: String(value), options: d.options.map((label, i) => ({ value: String(i), label })), note: d.note };
        // A choice can show or hide the settings that depend on it: the panel built again.
        panel.append(this.settingRow(setting, String(value), (v) => { put(Number(v)); writeToolSettings(this.toolStore); this.rerunLast('amend'); this.drawToolPanel(true); }));
        continue;
      }
      const setting: ShapeSetting = { key: d.key, label: d.label, kind: 'number', value, min: d.min, max: d.max, step: d.step, note: d.note, ...(d.unit ? { unit: d.unit } : {}) };
      panel.append(this.settingRow(setting, Math.round(value * 1000) / 1000,
        (v) => { put(v as number); writeToolSettings(this.toolStore); this.rerunLast('amend'); },
        (v) => { put(v); this.rerunLast('quiet'); }));
    }
  }

  /**
   * A level editor's Subdivide (the Forge's owner (crispy, OT.R112), 2026-11-18): in Face mode each selected face split in four round its middle (`./ops`
   * `subdivideFaces`; a triangle in three), its neighbours given the edge middles so nothing cracks; in Edge mode each
   * selected edge split at its middle. The new faces or half-edges selected, the mode kept. One edit.
   */
  private subdivide(): void {
    if (this.sel.mode === 'edge') this.parametric('subdivideEdges', 'Subdivide', () => this.subdivideRun());
    else this.parametric('subdivide', 'Quad Slice', () => this.subdivideRun());
  }
  private subdivideRun(): void {
    if (!this.geo || (this.sel.mode !== 'face' && this.sel.mode !== 'edge')) { this.deps.say('Subdivide works on faces or edges', true); return; }
    let made = 0;
    if (this.sel.mode === 'face') {
      // Cuts X and Y both 0 (kept in this browser) cut nothing, and the panel to change them opens only after a cut:
      // a fresh Subdivide puts them back to their 1 x 1 and says so (the Forge's owner (crispy, OT.R112), 2026-11-28: "Subdivide: nothing made").
      // A live change in the panel (`rerun`) is left as set.
      let reset = false;
      if (!this.rerun && !this.tp('subdivide', 'cutsX') && !this.tp('subdivide', 'cutsY')) {
        delete this.toolStore['subdivide'];
        writeToolSettings(this.toolStore);
        reset = true;
      }
      this.edit('Subdivide faces', () => {
        const parts: { o: GeoObject; faces: number[] }[] = [];
        const ok = this.forFaces((m, faces, o) => {
          const out = subdivideFaces(m, faces, this.tp('subdivide', 'cutsX'), this.tp('subdivide', 'cutsY'));
          if (!out.length) return;
          refreshUvs(m, out, this.size);
          markReshaped(o);
          made += out.length;
          parts.push({ o, faces: out });
        });
        if (!ok || !made) return false;
        this.sel = this.madeSelection(parts);
        return true;
      });
      const why = refusedWhy() || (!this.tp('subdivide', 'cutsX') && !this.tp('subdivide', 'cutsY')
        ? ' (Cuts X and Cuts Y are both 0)' : ' (Quad Slice cuts four-cornered faces only: none of the selected faces has four corners)');
      if (made) this.deps.say(`Subdivided: ${made} faces${reset ? ' (Cuts X and Y were both 0, so nothing could be cut: put back to 1 x 1)' : ''}`);
      else this.deps.say(`Subdivide: nothing made${why}`, true);
      return;
    }
    this.edit('Subdivide edges', () => {
      const after = emptySelection('edge');
      for (const id of [...this.sel.objects]) {
        const o = this.objectById(id);
        const keys = [...(this.sel.items.get(id) ?? [])] as string[];
        if (!o || !keys.length) continue;
        const cuts = this.tp('subdivideEdges', 'cuts');
        const halves = new Set(subdivideEdges(o.mesh, keys.map((k) => edgeOfKey(k)), cuts));
        if (!halves.size) continue;
        made += halves.size / (cuts + 1);
        markReshaped(o);
        after.objects.add(id);
        after.items.set(id, halves);
      }
      if (!made) return false;
      this.sel = after;
      return true;
    });
    if (made) this.deps.say(`Subdivided: ${made} edge${made === 1 ? '' : 's'} cut`);
    else this.deps.say(`Subdivide: nothing split${refusedWhy()}`, true);
  }

  /**
   * every modeller's loop cut (the Forge's owner (crispy, OT.R112), 2026-11-18): for each selected edge, a new edge loop through the
   * middle of its ring (`./selection` `edgeRing`, `./ops` `loopCut`) -- across the four-sided faces beside it, round a
   * box or a cylinder, stopping where a face is not four-sided. The new loop selected (Edge mode). One edit.
   */
  private loopCutSelection(): void { this.parametric('loopcut', 'Loop Cut', () => this.loopCutRun()); }
  private loopCutRun(): void {
    if (!this.geo || this.sel.mode !== 'edge') { this.deps.say('Loop Cut works on edges: select one in Edge mode', true); return; }
    let cuts = 0, noRing = 0;
    this.edit('Loop cut', () => {
      const after = emptySelection('edge');
      for (const id of [...this.sel.objects]) {
        const o = this.objectById(id);
        const keys = [...(this.sel.items.get(id) ?? [])] as string[];
        if (!o || !keys.length) continue;
        const done = new Set<string>();
        const loop = new Set<string>();
        for (const k of keys) {
          if (done.has(k)) continue;
          const [a, b] = edgeOfKey(k);
          const ring = edgeRing(o.mesh, objectFaces(o), a, b);
          for (const r of ring) done.add(r);
          if (ring.length < 2) { noRing++; continue; }
          // The ring cut `cuts` times across, evenly (`./ops` `loopCutAt`; one cut is the ring connected).
          const cut = loopCutAt(o.mesh, a, b, this.tp('loopcut', 'cuts'), objectFaces(o));
          for (const [x, y] of cut) loop.add(edgeKey(x, y));
          if (cut.length) cuts++;
        }
        if (!loop.size) continue;
        const verts = new Set([...loop].flatMap((k) => edgeOfKey(k)));
        refreshUvs(o.mesh, objectFaces(o).filter((f) => faceVerts(o.mesh, f).some((v) => verts.has(v))), this.size);
        markReshaped(o);
        after.objects.add(id);
        after.items.set(id, loop);
      }
      if (!cuts) return false;
      this.sel = after;
      return true;
    });
    if (cuts) this.deps.say(`Loop cut: ${cuts} new loop${cuts === 1 ? '' : 's'}${noRing ? `; ${noRing} edge${noRing === 1 ? '' : 's'} with no even-sided face beside left` : ''}`);
    else this.deps.say(`Loop Cut needs an edge with an even-sided face beside it${refusedWhy()}`, true);
  }

  /**
   * Connect (the Forge's owner (crispy, OT.R112), 2026-11-19: one to one with the reference editor): the selected edges that share a face with
   * another selected edge split at their middles, and the new points joined across each face they share (`./ops`
   * `connectEdges`). The new edges selected. One edit.
   */
  private connectSelection(): void {
    if (this.sel.mode === 'point') { this.connectPoints(); return; }
    if (!this.geo || this.sel.mode !== 'edge') { this.deps.say('Connect works on edges: select two or more in Edge mode', true); return; }
    let made = 0;
    this.edit('Connect edges', () => {
      const after = emptySelection('edge');
      for (const id of [...this.sel.objects]) {
        const o = this.objectById(id);
        const keys = [...(this.sel.items.get(id) ?? [])] as string[];
        if (!o || keys.length < 2) continue;
        const cut = connectEdges(o.mesh, keys.map((k) => edgeOfKey(k)));
        if (!cut.length) continue;
        const verts = new Set(cut.flat());
        refreshUvs(o.mesh, objectFaces(o).filter((f) => faceVerts(o.mesh, f).some((v) => verts.has(v))), this.size);
        markReshaped(o);
        made += cut.length;
        after.objects.add(id);
        after.items.set(id, new Set(cut.map(([a, b]) => edgeKey(a, b))));
      }
      if (!made) return false;
      this.sel = after;
      return true;
    });
    if (made) this.deps.say(`Connected: ${made} new edge${made === 1 ? '' : 's'}`);
    else this.deps.say(`Connect needs two or more selected edges that share a face${refusedWhy()}`, true);
  }

  /**
   * Connect in Point mode (the reference editor's Connect Vertex Path; the Forge's owner (crispy, OT.R112), 2026-11-20): each object's selected
   * points joined in the order picked, each to the next by a straight cut across the faces between (`./ops` `knifeCut`,
   * the Knife's own cut through those points). All or nothing: a step with no way across refuses the whole connect.
   * The points stay selected. One edit.
   */
  private connectPoints(): void {
    const byObject = new Map<GeoObject, number[]>();
    for (const { o, item } of this.pickedInOrder()) (byObject.get(o) ?? byObject.set(o, []).get(o)!).push(item as number);
    if (![...byObject.values()].some((vs) => vs.length > 1)) { this.deps.say('Connect: select two or more vertices of one object (joined in the order picked)', true); return; }
    let made = 0, missed = false;
    this.edit('Connect vertices', () => {
      const saved = meshSaver();
      for (const [o, vs] of byObject) {
        if (vs.length < 2) continue;
        saved.save(o.mesh);
        const r = knifeCut(o.mesh, vs.map((v) => ({ v })));
        if (r.missed) { missed = true; saved.restore(); made = 0; return false; }
        if (!r.edges.length) continue;
        const verts = new Set(r.edges.flat());
        refreshUvs(o.mesh, objectFaces(o).filter((f) => faceVerts(o.mesh, f).some((v) => verts.has(v))), this.size);
        markReshaped(o);
        made += r.edges.length;
      }
      return made > 0;
    });
    if (made) this.deps.say(`Connected: ${made} new edge${made === 1 ? '' : 's'}`);
    else this.deps.say(missed ? 'Connect: no straight way across the faces between two of the points' : `Connect: the points are joined already${refusedWhy()}`, true);
  }

  /**
   * Merge Meshes (the reference editor's, Object mode; the Forge's owner (crispy, OT.R112), 2026-11-20: "add the merge mesh button"): the
   * selected objects made one -- each into the first picked (`./world` `mergeObjects`), nothing welded. A map's section
   * takes the others in (its mesh is the map's: a section is never merged away), and sections of the one map mesh are
   * one mesh already, so only one of them takes part. The merged object selected. One edit.
   */
  private mergeMeshes(): void {
    const geo = this.geo;
    if (!geo || this.sel.mode !== 'object') { this.deps.say('Merge Meshes works on objects: select them in Object mode', true); return; }
    const objs = [...this.sel.objects].map((id) => this.objectById(id)).filter((o): o is GeoObject => !!o);
    // One object a mesh, in the order picked; a map section first where there is one.
    const seen = new Set<EditMesh>();
    const parts = objs.filter((o) => (seen.has(o.mesh) ? false : (seen.add(o.mesh), true)));
    const section = parts.findIndex((o) => o.group !== undefined);
    if (section > 0) parts.unshift(...parts.splice(section, 1));
    if (parts.length < 2) { this.deps.say('Merge Meshes: select two or more objects (map sections are one mesh already)', true); return; }
    let into: GeoObject | null = null;
    this.edit('Merge meshes', () => {
      into = mergeObjects(geo, parts.map((o) => o.id));
      if (!into) return false;
      markReshaped(into);
      const sel = emptySelection('object');
      sel.objects.add(into.id);
      this.sel = sel;
      return true;
    });
    if (into) this.deps.say(`Merged ${parts.length} objects into ${(into as GeoObject).name ?? 'one'}`);
    else this.deps.say('Merge Meshes: the objects could not be merged', true);
  }

  /**
   * Collapse (the reference editor's Shift+O; the Forge's owner (crispy, OT.R112), 2026-11-20): in Edge mode each run of selected edges made one
   * point at the average of its points (`./ops` `collapseEdgeGroups`, `mergeVerts`); in Face mode each selected face in
   * turn made one point at its middle (`collapseFaces`). The selection cleared, as the reference clears it. All or
   * nothing; one edit.
   */
  private collapseSelection(): void {
    const mode = this.sel.mode;
    if (!this.geo || (mode !== 'edge' && mode !== 'face')) { this.deps.say('Collapse works on edges or faces', true); return; }
    let made = 0;
    this.edit('Collapse', () => {
      const saved = meshSaver();
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        const items = this.sel.items.get(id);
        if (!o || !items?.size) continue;
        saved.save(o.mesh);
        const k = mode === 'edge' ? mergeVerts(o.mesh, collapseEdgeGroups([...items].map((x) => edgeOfKey(x as string))), 'centre') : collapseFaces(o.mesh, [...items] as number[]);
        if (!k.length) { saved.restore(); made = 0; return false; }
        refreshUvs(o.mesh, objectFaces(o), this.size);   // each face's uvs laid again from its mapping, as a level editor does after an edit
        markReshaped(o);
        made += k.length;
      }
      if (!made) return false;
      this.sel = emptySelection(mode);
      return true;
    });
    if (made) this.deps.say(`Collapsed to ${made} point${made === 1 ? '' : 's'}`);
    else this.deps.say(`Collapse: nothing collapsed${refusedWhy()}`, true);
  }

  /**
   * Extend (the reference editor's N in Edge mode; the Forge's owner (crispy, OT.R112), 2026-11-20): each selected open edge given a new face,
   * its far edge the Amount out (a grid step to start, as the reference's) in the plane of the edge's face (`./ops`
   * `extendEdges`); the far edges selected. One edit; its Amount in the settings panel.
   */
  private extendSelection(): void { this.parametric('extend', 'Extend', () => this.extendRun()); }
  private extendRun(): void {
    if (!this.geo || this.sel.mode !== 'edge') { this.deps.say('Extend works on open edges in Edge mode', true); return; }
    const amount = this.tp('extend', 'amount');
    let made = 0;
    this.edit('Extend edges', () => {
      const after = emptySelection('edge');
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        const items = this.sel.items.get(id);
        if (!o || !items?.size) continue;
        const r = extendEdges(o.mesh, [...items].map((x) => edgeOfKey(x as string)), amount);
        if (!r.faces.length) continue;
        refreshUvs(o.mesh, objectFaces(o), this.size);   // each face's uvs laid again from its mapping, as a level editor does after an edit
        markReshaped(o);
        made += r.faces.length;
        after.objects.add(id);
        after.items.set(id, new Set(r.edges.map(([a, b]) => edgeKey(a, b))));
      }
      if (!made) return false;
      this.sel = after;
      return true;
    });
    if (made) this.deps.say(`Extended ${made} edge${made === 1 ? '' : 's'} by ${Math.round(amount * 1000) / 1000} units`);
    else this.deps.say(`Extend: ${lastRefusal ? `nothing made${refusedWhy()}` : EXTEND_NOT_OPEN}`, true);
  }

  /** Select Ribs (the reference editor's Ctrl+G in Edge mode; `./selection` `edgeRibs`): the ribs the new selection. */
  private selectRibs(): void {
    if (!this.geo || this.sel.mode !== 'edge') { this.deps.say('Select Ribs works on edges', true); return; }
    const next = emptySelection('edge');
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      const items = this.sel.items.get(id);
      if (!o || !items?.size) continue;
      const ribs = edgeRibs(o.mesh, objectFaces(o), [...items].map((x) => edgeOfKey(x as string)));
      if (ribs.size) { next.objects.add(id); next.items.set(id, ribs); }
    }
    const n = [...next.items.values()].reduce((t, x) => t + x.size, 0);
    if (!n) { this.deps.say('Select Ribs: select one run or loop of edges beside four-sided faces', true); return; }
    this.sel = next;
    this.drawSelection();
    this.deps.say(`Select Ribs: ${n} edges`);
  }

  /**
   * A level editor's Bevel on edges (the Forge's owner (crispy, OT.R112), 2026-11-18; one segment, a chamfer) -- or, on faces, their outline's edges: each edge between two faces
   * replaced by a face a grid step across (`./ops` `bevelEdges`), held under half its faces' edges. The bevel faces
   * world-aligned at their face's texel scale (as an extrude's walls), the faces they reshaped laid again. The bevels
   * selected, the mode kept. One edit.
   */
  private bevel(): void { this.parametric('bevel', 'Bevel', () => this.bevelRun()); }
  private bevelRun(): void {
    if (!this.geo || (this.sel.mode !== 'edge' && this.sel.mode !== 'face')) { this.deps.say('Bevel works on edges or faces', true); return; }
    const onFaces = this.sel.mode === 'face';
    const width = this.tp('bevel', 'width'), segments = this.tp('bevel', 'segments'), shape = this.tp('bevel', 'shape');
    const scaleTexel = this.scaleTexel();
    let made = 0, skipped = 0;
    this.edit('Bevel', () => {
      const parts: { o: GeoObject; faces: number[] }[] = [];
      for (const id of [...this.sel.objects]) {
        const o = this.objectById(id);
        const items = [...(this.sel.items.get(id) ?? [])];
        if (!o || !items.length) continue;
        const m = o.mesh;
        // Faces (the Forge's owner (crispy, OT.R112), 2026-11-18: "can a face have a bevel?" -- "yes"; Blender's face bevel): their outline -- each
        // edge between a selected face and one not selected -- bevelled; the edges between selected faces left.
        const keys = onFaces ? (() => {
          const chosen = new Set(items as number[]);
          return [...edgeMap(m, objectFaces(o)).entries()].filter(([, e]) => e.faces.length === 2 && e.faces.filter((f) => chosen.has(f)).length === 1).map(([k]) => k);
        })() : items as string[];
        if (!keys.length) continue;
        const texel = Math.min(scaleTexel, ...keys.map((k) => { const f = edgeMap(m).get(k)?.faces[0]; return (f !== undefined && m.faces[f]?.mapping?.scaleU) || scaleTexel; }));
        const r = bevelEdges(m, keys.map((k) => edgeOfKey(k)), width, segments, shape);
        skipped += r.skipped;
        if (!r.faces.length) continue;
        for (const f of r.faces) { const face = m.faces[f]; if (face) face.mapping = worldAligned(faceNormal(m, f), texel); }
        refreshUvs(m, [...r.faces, ...r.touched], this.size);
        markReshaped(o);
        made += r.faces.length;
        parts.push({ o, faces: r.faces });
      }
      if (!made) return false;
      this.sel = this.madeSelection(parts);
      return true;
    });
    if (made) this.deps.say(`Bevelled ${Math.round(width * 100) / 100} units${skipped ? `; ${skipped} edge${skipped === 1 ? '' : 's'} not between two faces left` : ''}`);
    else this.deps.say(`${onFaces ? 'Bevel needs faces with an outline between them and other faces' : 'Bevel needs edges between two faces'}${refusedWhy()}`, true);
  }

  /* ---------- Clip and Mirror ---------- */

  /**
   * The Clipping and Mirror tools (the reference editor's; the Forge's owner (crispy, OT.R112), 2026-11-20: "implement the clipping tool and
   * mirror"): a line drawn on a surface -- pressed on it and dragged, its ends on the grid in that surface's plane while
   * snapping (Ctrl flips it), either end dragged again after -- and the plane through it square to the surface: Clip cuts
   * the selected objects (or faces) by it, Mirror copies the selected objects across it. The line is drawn on the
   * workplane while it is shown, else on the face under the pointer (its normal taken to the nearest axis), else on a
   * plane facing the view. Enter applies (the tool then left), Space applies and stays, Esc lets the line go (then the
   * tool). The result is shown live.
   */
  private lineTool: 'clip' | 'mirror' | null = null;
  /** The line: the plane it is drawn on (`n`, through its ends) and its two ends. */
  private line: { n: Vec3; p1: Vec3; p2: Vec3 } | null = null;
  private lineDrag: { end: 'p1' | 'p2'; pointerId: number } | null = null;
  private lineHover: Vec3 | null = null;
  private readonly lineLayer = new Group();
  private linePanel: HTMLElement | null = null;
  /** The live preview's lines, by the line and settings they were made for. */
  private lineCache: { key: string; kept: number[]; cut: number[] } | null = null;

  private setLineTool(kind: 'clip' | 'mirror' | null): void {
    if (kind && !this.geo) return;
    if (kind && this.blockOn) this.setBlockOn(false);
    if (kind && this.knifeOn) this.setKnife(false);
    this.lineTool = kind;
    this.line = null;
    this.lineDrag = null;
    this.lineHover = null;
    this.lineCache = null;
    if (kind) {
      this.detachGizmo();
      this.hoverKey = '';
      clearGroup(this.hover);
      const keys = keyWords([...(kind === 'clip' ? [['clip.cycle', 'Keep Front / Back / Both'] as [string, string]] : []), ['line.apply', 'applies'], ['line.applyStay', 'applies and stays'], ['line.cancel', 'cancels']]);
      this.deps.say(kind === 'clip'
        ? `Clip: drag a line on a surface; the plane through it, square to the surface, cuts the selection${keys}`
        : `Mirror: drag a line on a surface; the selection is copied across the plane through it, square to the surface${keys}`);
    } else this.drawSelection();
    this.drawLineTool();
    this.drawLinePanel();
    this.drawToolPanel();
    this.drawBar();
  }

  /** Clip's Keep: 0 Front, 1 Back, 2 Both (kept in this browser, as the tools' settings are). */
  private clipKeep(): number { const v = this.toolStore['clip']?.['keep']; return v === 1 || v === 2 ? v : 0; }
  private clipCap(): boolean { return this.toolStore['clip']?.['cap'] === 1; }
  private setClipKeep(v: number): void {
    this.toolStore['clip'] = { ...this.toolStore['clip'], keep: v };
    writeToolSettings(this.toolStore);
    this.lineCache = null;
    this.drawLineTool();
    this.drawLinePanel();
    this.deps.say(`Clip: keep ${['Front', 'Back', 'Both'][v]}`);
  }

  /** The nearest axis to `n`, signed (the reference editor snaps a picked surface's normal so). */
  private static axisOf(n: readonly number[]): Vec3 {
    const k = [0, 1, 2].reduce((a, b) => (Math.abs(n[b]!) > Math.abs(n[a]!) ? b : a), 0);
    const out: Vec3 = [0, 0, 0];
    out[k] = n[k]! < 0 ? -1 : 1;
    return out;
  }

  /** Where the pointer at `ndc` meets the plane a line is drawn on: `locked` (an end being dragged), else as `setLineTool` says. */
  private lineTrace(ndc: Vector2, locked: { n: Vec3; at: Vec3 } | null): { at: Vec3; n: Vec3 } | null {
    const cam = this.deps.camera();
    const ray = this.rayAt(ndc, cam);
    const onPlane = (n: Vec3, through: Vec3): Vec3 | null => {
      const den = dot(ray.dir, n);
      if (Math.abs(den) < 1e-9) return null;
      const t = dot(sub(through, ray.origin), n) / den;
      return t > 0 ? add(ray.origin, scale(ray.dir, t)) : null;
    };
    if (locked) { const at = onPlane(locked.n, locked.at); return at ? { at, n: locked.n } : null; }
    const forward = new Vector3();
    cam.getWorldDirection(forward);
    if (this.deps.workplaneShown?.() && this.deps.workplane) {
      const w = this.deps.workplane();
      const n = (cam as Camera & { isOrthographicCamera?: boolean }).isOrthographicCamera ? GeometryEditor.axisOf([-forward.x, -forward.y, -forward.z]) : normalize([...w.n] as Vec3);
      const at = onPlane(n, [...w.at] as Vec3);
      if (at) return { at, n };
    }
    const hit = this.geo ? pickFace(this.geo, ray, this.index) : null;
    if (hit) return { at: [...hit.at] as Vec3, n: GeometryEditor.axisOf(faceNormal(hit.object.mesh, hit.face)) };
    const n = GeometryEditor.axisOf([-forward.x, -forward.y, -forward.z]);
    const ahead = add(ray.origin, scale(ray.dir, LINE_TOOL_REACH_ADAPTATION));
    return { at: onPlane(n, ahead) ?? ahead, n };
  }

  /** `p` on the grid while snapping (the workplane's), kept on the drawing plane through it (normal `n`). */
  private lineSnap(p: Vec3, n: Vec3): Vec3 {
    const step = this.moveSnap();
    if (!step) return p;
    const { origin, q } = workplaneFrame(this.deps.workplane?.() ?? flatWorkplane(0));
    const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([x, y, z]) => new Vector3(x, y, z).applyQuaternion(q).toArray());
    const g = onFrameGrid(p, origin.toArray(), axes, step);
    return sub(g, scale(n, dot(n, sub(g, p))));
  }

  /** The plane the line makes: through it, square to the surface it is drawn on. Null with no line yet. */
  private linePlane(): { n: Vec3; d: number } | null {
    const l = this.line;
    if (!l) return null;
    const along = sub(l.p2, l.p1);
    if (length(along) < 1e-9) return null;
    const n = normalize(cross(l.n, along));
    return { n, d: dot(n, l.p1) };
  }

  /** What the tool acts on: each selected object's faces (Object mode) or its selected faces (Face mode). */
  private lineTargets(): { o: GeoObject; faces: number[] }[] {
    const out: { o: GeoObject; faces: number[] }[] = [];
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      const faces = this.sel.mode === 'face' ? selectedFaces(this.sel, id) : objectFaces(o);
      if (faces.length) out.push({ o, faces });
    }
    return out;
  }

  private lineDown(ndc: Vector2, pointerId: number): void {
    const l = this.line;
    if (l) {
      const cam = this.deps.camera();
      const r = this.deps.input.getBoundingClientRect();
      const px = (p: Vec3): number => { const v = new Vector3(...p).project(cam); return Math.hypot(((v.x - ndc.x) * r.width) / 2, ((v.y - ndc.y) * r.height) / 2); };
      const d1 = px(l.p1), d2 = px(l.p2);
      if (Math.min(d1, d2) <= PICK_PX) { this.lineDrag = { end: d1 <= d2 ? 'p1' : 'p2', pointerId }; return; }
    }
    const tr = this.lineTrace(ndc, null);
    if (!tr) return;
    const at = this.lineSnap(tr.at, tr.n);
    this.line = { n: tr.n, p1: at, p2: at };
    this.lineDrag = { end: 'p2', pointerId };
    this.lineCache = null;
    this.drawLineTool();
  }

  private lineMove(ndc: Vector2, pointerId: number): void {
    const l = this.line, drag = this.lineDrag;
    if (l && drag && drag.pointerId === pointerId) {
      const tr = this.lineTrace(ndc, { n: l.n, at: l.p1 });
      if (tr) { l[drag.end] = this.lineSnap(tr.at, l.n); this.lineCache = null; }
    } else {
      const tr = this.lineTrace(ndc, null);
      this.lineHover = tr ? this.lineSnap(tr.at, tr.n) : null;
    }
    this.drawLineTool();
  }

  private lineUp(): void {
    this.lineDrag = null;
    if (this.line && length(sub(this.line.p2, this.line.p1)) < 1e-9) this.line = null;
    this.drawLineTool();
  }

  /** The line, its ends, the plane's outline and the result to come (Clip: the faces kept and the cut; Mirror: the copy). */
  private drawLineTool(): void {
    clearGroup(this.lineLayer);
    if (!this.lineTool) return;
    if (this.lineHover && !this.lineDrag) this.lineLayer.add(this.handles(Float32Array.from(this.lineHover), HANDLE_PX, HOVER, false));
    const l = this.line;
    if (!l) return;
    this.lineLayer.add(this.thickLines([...l.p1, ...l.p2], HIGHLIGHT, EDGE_PX));
    this.lineLayer.add(this.handles(Float32Array.from([...l.p1, ...l.p2]), HANDLE_PX, HIGHLIGHT, false));
    const pl = this.linePlane();
    if (!pl) return;
    const half = scale(l.n, Math.max(length(sub(l.p2, l.p1)) / 2, 1));
    const a = add(l.p1, half), b = add(l.p2, half), c = sub(l.p2, half), d = sub(l.p1, half);
    this.lineLayer.add(this.thickLines([...a, ...b, ...b, ...c, ...c, ...d, ...d, ...a], HIGHLIGHT, 1, false, 0.6));
    const key = `${this.lineTool}:${pl.n.join()}:${pl.d}:${this.clipKeep()}:${[...this.sel.objects].join()}`;
    if (this.lineCache?.key !== key) {
      const kept: number[] = [], cut: number[] = [];
      for (const { o, faces } of this.lineTargets()) {
        if (this.lineTool === 'clip') {
          const copy = cloneMesh(o.mesh);
          const r = clipFaces(copy, faces, pl.n, pl.d, CLIP_KEEPS[this.clipKeep()]!);
          for (const e of edgeMap(copy, [...r.below, ...r.above]).values()) kept.push(...vertPos(copy, e.a), ...vertPos(copy, e.b));
          for (const [x, y] of r.cut) cut.push(...vertPos(copy, x), ...vertPos(copy, y));
        } else {
          const M = mirrorMatrix(pl.n, pl.d);
          const at = (p: Vec3): number[] => [0, 1, 2].map((r) => M[r]! * p[0] + M[4 + r]! * p[1] + M[8 + r]! * p[2] + M[12 + r]!);
          for (const e of edgeMap(o.mesh, objectFaces(o)).values()) kept.push(...at(vertPos(o.mesh, e.a)), ...at(vertPos(o.mesh, e.b)));
        }
      }
      this.lineCache = { key, kept, cut };
    }
    if (this.lineCache.kept.length) this.lineLayer.add(this.thickLines(this.lineCache.kept, HOVER, 2));
    if (this.lineCache.cut.length) this.lineLayer.add(this.thickLines(this.lineCache.cut, HIGHLIGHT, 3));
  }

  /** The tool's panel: Clip's Keep and Cap; Apply and Cancel. */
  private drawLinePanel(): void {
    const kind = this.lineTool;
    if (!kind || !this.active) { if (this.linePanel) this.linePanel.hidden = true; return; }
    const doc = this.deps.doc;
    let panel = this.linePanel;
    if (!panel) {
      panel = doc.createElement('div');
      panel.className = 'fx-ai-legend fx-create-panel fx-tool-panel';
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'Clip and Mirror settings');
      (this.deps.settingsHost?.() ?? this.deps.statusHost).append(panel);
      this.linePanel = panel;
    }
    panel.hidden = false;
    panel.replaceChildren();
    const head = doc.createElement('div');
    head.className = 'fx-shape-settings-head';
    const title = doc.createElement('span');
    title.className = 'fx-create-panel-shape fx-tool-panel-title';
    title.textContent = kind === 'clip' ? 'Clip' : 'Mirror';
    panel.dataset['toolName'] = title.textContent;
    head.append(title);
    panel.append(head);
    if (kind === 'clip') {
      panel.append(this.settingRow({ key: 'keep', label: 'Keep', kind: 'choice', value: String(this.clipKeep()), options: [{ value: '0', label: 'Front' }, { value: '1', label: 'Back' }, { value: '2', label: 'Both' }], note: 'Which side of the plane stays (Shift+X cycles): Both cuts only, and splits a whole object in two' }, String(this.clipKeep()), (v) => this.setClipKeep(Number(v))));
      panel.append(this.settingRow({ key: 'cap', label: 'Cap', kind: 'toggle', value: this.clipCap(), note: 'Fill the cut with a face, closing the shape' }, this.clipCap(), (v) => { this.toolStore['clip'] = { ...this.toolStore['clip'], cap: v ? 1 : 0 }; writeToolSettings(this.toolStore); }));
    }
    const row = doc.createElement('div');
    row.className = 'fx-shape-settings-head';
    for (const [label, run] of [['Apply', () => this.lineApply(false)], ['Cancel', () => this.setLineTool(null)]] as const) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'fx-shape-reset';
      b.textContent = label;
      b.title = label === 'Apply' ? 'Apply (Enter; Space applies and stays in the tool)' : 'Cancel (Esc)';
      b.addEventListener('click', () => run());
      row.append(b);
    }
    panel.append(row);
  }

  /** The tool applied (one edit): Clip's cut (capped where Cap is on; Both in Object mode two objects), or Mirror's copies. */
  private lineApply(stay: boolean): void {
    const geo = this.geo, pl = this.linePlane();
    if (!geo || !pl) { this.deps.say(`${this.lineTool === 'clip' ? 'Clip' : 'Mirror'}: drag a line on a surface first`, true); return; }
    const targets = this.lineTargets();
    if (!targets.length) { this.deps.say(`${this.lineTool === 'clip' ? 'Clip' : 'Mirror'}: select objects (or faces) first`, true); return; }
    let done = 0;
    if (this.lineTool === 'clip') {
      const keep = CLIP_KEEPS[this.clipKeep()]!;
      const cap = this.clipCap();
      this.edit('Clip', () => {
        const saved = meshSaver();
        const sel = emptySelection(this.sel.mode);
        for (const { o, faces } of targets) {
          saved.save(o.mesh);
          const before = faces.filter((f) => o.mesh.faces[f]).length;
          const r = clipFaces(o.mesh, faces, pl.n, pl.d, keep);
          const kept = [...r.below, ...r.above].filter((f) => o.mesh.faces[f]);
          if (!r.cut.length && kept.length === before) continue;
          const parts: GeoObject[] = [o];
          if (keep === 'both' && this.sel.mode === 'object' && r.below.length && r.above.length) {
            const other = separateFaces(geo, o, r.above, `${o.name} clip`);
            if (other) parts.push(other);
          }
          if (cap && r.cut.length) {
            for (const part of parts) {
              // The part's open edges on the plane (a part split off has its own points: the cut read again in it).
              const onPlane = (v: number): boolean => Math.abs(dot(pl.n, vertPos(part.mesh, v)) - pl.d) < 1e-4;
              const rims = [...edgeMap(part.mesh, objectFaces(part)).values()].filter((e) => e.faces.length === 1 && onPlane(e.a) && onPlane(e.b)).map((e) => [e.a, e.b] as [number, number]);
              const holes = fillHoles(part.mesh, objectFaces(part), rims);
              if (!('error' in holes)) this.alignNewFaces(part.mesh, holes.faces, objectFaces(part));
            }
          }
          for (const part of parts) {
            markReshaped(part);
            sel.objects.add(part.id);
            if (this.sel.mode === 'face') sel.items.set(part.id, new Set(kept.filter((f) => part.mesh.faces[f] && (part === o ? objectFaces(o).includes(f) : true))));
          }
          done++;
        }
        if (!done) return false;
        this.sel = sel;
        return true;
      });
      if (done) this.deps.say(`Clip: ${done} object${done === 1 ? '' : 's'} cut`);
      else this.deps.say(`Clip: the plane cuts nothing selected${refusedWhy()}`, true);
    } else {
      const M = mirrorMatrix(pl.n, pl.d);
      this.edit('Mirror', () => {
        const sel = emptySelection('object');
        const seen = new Set<string>();
        for (const { o } of targets) {
          if (seen.has(o.id)) continue;
          seen.add(o.id);
          const copy = addObject(geo, objectCopy(geo, o, `${o.name} mirror`));
          transformVerts(copy.mesh, objectVerts(copy), M, { textureLock: true, size: this.size });
          flipFaces(copy.mesh, objectFaces(copy));
          // A mirror across a level plane turns floors into ceilings: each face's collision words read again by its facing.
          for (const f of objectFaces(copy)) {
            const face = copy.mesh.faces[f];
            if (face?.surface) face.surface = floorOrWall(face.surface)(faceVerts(copy.mesh, f).map((v) => vertPos(copy.mesh, v)));
          }
          markReshaped(copy);
          sel.objects.add(copy.id);
          done++;
        }
        if (!done) return false;
        if (this.sel.mode === 'object') this.sel = sel;
        return true;
      });
      if (done) this.deps.say(`Mirror: ${done} mirrored cop${done === 1 ? 'y' : 'ies'} made`);
      else this.deps.say(`Mirror: nothing copied${refusedWhy()}`, true);
    }
    if (!done) return;
    if (stay) { this.line = null; this.lineCache = null; this.drawLineTool(); }
    else this.setLineTool(null);
  }

  /* ---------- the Knife ---------- */

  /** The Knife on (a level editor's knife: points clicked on the mesh, Enter cuts): its points so far, and where it would take one. */
  private knifeOn = false;
  private knifePts: { id: string; p: KnifePoint; at: Vec3 }[] = [];
  private knifeHover: { id: string; p: KnifePoint; at: Vec3 } | null = null;
  /**
   * The Knife's loop mode (the reference editor's, V while the Knife is on): before a point is made, the pointer on an
   * edge shows the loop through it -- across four-sided faces, at that place along each edge -- and a click cuts it.
   */
  private knifeLoop = false;
  private knifeLoopLines: { key: string; lines: number[] } | null = null;
  private readonly knifeLayer = new Group();

  /**
   * The Knife on or off (the Forge's owner (crispy, OT.R112), 2026-11-18: "implement ... Knife"; a level editor's): on, a click is a point of the cut -- a
   * point of the mesh, or a place along an edge -- Enter cuts between them in order, Backspace takes the last back, Esc
   * lets them go (then the tool). Create off, the gizmo aside, the selection modes held (`drawBar`).
   */
  private setKnife(on: boolean): void {
    if (on && !this.geo) return;
    if (on && this.blockOn) this.setBlockOn(false);
    if (on && this.lineTool) this.setLineTool(null);
    this.knifeOn = on;
    this.knifePts = [];
    this.knifeHover = null;
    if (on) {
      this.detachGizmo();
      this.hoverKey = '';
      clearGroup(this.hover);
      this.deps.say(`Knife: click points on vertices, edges or across faces of one object (start on an edge or a vertex)${keyWords([['knife.apply', 'cuts'], ['knife.back', 'takes a point back'], ['knife.loop', 'loop mode'], ['knife.cancel', 'leaves']])}`);
    } else this.drawSelection();
    this.drawKnife();
    this.drawBar();
  }

  /**
   * Where a Knife click at `ndc` would put its point: the mesh's point within reach on screen, else the nearest place
   * along an edge (the view ray's closest to it) -- on the object the cut is on once it has a point, else on what the
   * pointer is over -- never one hidden behind the geometry. Null: nothing in reach.
   */
  private knifeAt(ndc: Vector2): { id: string; p: KnifePoint; at: Vec3 } | null {
    if (!this.geo) return null;
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    const toPx = (x: number, y: number, z: number): [number, number] | null => {
      const v = new Vector3(x, y, z).project(cam);
      return v.z > 1 || v.z < -1 ? null : [((v.x - ndc.x) * r.width) / 2, ((v.y - ndc.y) * r.height) / 2];
    };
    const ray = this.rayAt(ndc, cam);
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld).toArray();
    const seen = (p: readonly number[]): boolean => !this.index || this.index.visible(eye, p);
    let objects: GeoObject[];
    const first = this.knifePts[0];
    if (first) { const o = this.objectById(first.id); objects = o ? [o] : []; }
    else {
      const around = [[0, 0], [PICK_PX, 0], [-PICK_PX, 0], [0, PICK_PX], [0, -PICK_PX]].map(([dx, dy]) => pickFace(this.geo!, this.rayAt(new Vector2(ndc.x + (2 * dx!) / r.width, ndc.y + (2 * dy!) / r.height), cam), this.index)?.object ?? null);
      objects = [...new Set(around.filter((o): o is GeoObject => !!o))];
    }
    // The grid snap on (Ctrl flips it, as a move's): the nearest snap place on the face under the pointer (`./knifeSnap`).
    const step = this.moveSnap();
    if (step) {
      const snapped = this.knifeSnapAt(ndc, objects, step);
      if (snapped) return snapped;
    }
    let best: { id: string; p: KnifePoint; at: Vec3; d: number } | null = null;
    for (const o of objects) {
      const cage = this.cageOf(o);
      for (let i = 0; i < cage.verts.length; i++) {
        const at: Vec3 = [cage.points[i * 3]!, cage.points[i * 3 + 1]!, cage.points[i * 3 + 2]!];
        const q = toPx(at[0], at[1], at[2]);
        if (!q) continue;
        const d = Math.hypot(q[0], q[1]);
        if (d <= PICK_PX && (!best || d < best.d) && seen(at)) best = { id: o.id, p: { v: cage.verts[i]! }, at, d: d - PICK_PX };   // a point before an edge
      }
    }
    if (best) return { id: best.id, p: best.p, at: best.at };
    for (const o of objects) {
      const cage = this.cageOf(o);
      for (let i = 0; i < cage.edgeKeys.length; i++) {
        const e = cage.edges;
        const A: Vec3 = [e[i * 6]!, e[i * 6 + 1]!, e[i * 6 + 2]!], B: Vec3 = [e[i * 6 + 3]!, e[i * 6 + 4]!, e[i * 6 + 5]!];
        // The edge's place nearest the view ray.
        const u = sub(B, A), w0 = sub(ray.origin, A);
        const b = dot(ray.dir, u), c = dot(u, u), dd = dot(ray.dir, w0), ee = dot(u, w0);
        const den = c - b * b;
        const t = Math.min(0.98, Math.max(0.02, den > 1e-12 ? (ee - b * dd) / den : 0.5));
        const at: Vec3 = [A[0] + u[0] * t, A[1] + u[1] * t, A[2] + u[2] * t];
        const q = toPx(at[0], at[1], at[2]);
        if (!q) continue;
        const d = Math.hypot(q[0], q[1]);
        if (d > PICK_PX || (best && d >= best.d) || !seen(at)) continue;
        // The place along the edge from its key's first point, worked from the mesh's own points (the cage holds them
        // in single floats, so its ends need not equal them: a place read off it would land mirrored on the edge).
        const [a, bb] = edgeOfKey(cage.edgeKeys[i]!);
        const pa = vertPos(o.mesh, a), pb = vertPos(o.mesh, bb);
        const ab = sub(pb, pa), len2 = dot(ab, ab);
        const ta = len2 > 1e-18 ? Math.min(0.98, Math.max(0.02, dot(sub(at, pa), ab) / len2)) : 0.5;
        best = { id: o.id, p: { a, b: bb, t: ta }, at: add(pa, scale(ab, ta)), d };
      }
    }
    if (best) return { id: best.id, p: best.p, at: best.at };
    // No point or edge in reach: the place inside the face under the pointer (a cut across it, `./ops` `knifeCut`).
    const hit = pickFace(this.geo, ray, this.index);
    if (hit && objects.includes(hit.object) && !hit.object.mesh.faces[hit.face]?.disp) return { id: hit.object.id, p: { f: hit.face, at: hit.at }, at: hit.at };
    return null;
  }

  /**
   * The Knife's snapped point at `ndc` (`./knifeSnap` `knifeSnapped`): on the face of `objects` under the pointer (or
   * a pick's reach off it), the snap place nearest where the pointer meets it -- the cut's last point on that object
   * its alignments' start, Shift (with a point made) only the aligned places, on the workplane's frame. Null: no face.
   */
  private knifeSnapAt(ndc: Vector2, objects: readonly GeoObject[], step: number): { id: string; p: KnifePoint; at: Vec3 } | null {
    if (!this.geo) return null;
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    for (const [dx, dy] of [[0, 0], [PICK_PX, 0], [-PICK_PX, 0], [0, PICK_PX], [0, -PICK_PX]]) {
      const hit = pickFace(this.geo, this.rayAt(new Vector2(ndc.x + (2 * dx!) / r.width, ndc.y + (2 * dy!) / r.height), cam), this.index);
      if (!hit || !objects.includes(hit.object) || hit.object.mesh.faces[hit.face]?.disp) continue;
      const m = hit.object.mesh;
      const last = [...this.knifePts].reverse().find((k) => k.id === hit.object.id);
      const prev: KnifePrev | null = last ? { at: last.at, ...('a' in last.p ? { edge: [last.p.a, last.p.b] as const } : {}) } : null;
      const { origin, q } = workplaneFrame(this.deps.workplane?.() ?? flatWorkplane(0));
      const axis = (x: number, y: number, z: number): Vec3 => new Vector3(x, y, z).applyQuaternion(q).toArray() as Vec3;
      const frame: KnifeFrame = { origin: origin.toArray() as Vec3, axes: [axis(1, 0, 0), axis(0, 1, 0), axis(0, 0, 1)] };
      const s = knifeSnapped(m, hit.face, hit.at as Vec3, step, frame, prev, this.shiftHeld && !!prev);
      if (s) return { id: hit.object.id, p: s.p, at: s.at };
    }
    return null;
  }

  /** The loop the Knife's loop mode would cut through hover `h` (on an edge), as line pairs; a copy cut to see it. */
  private knifeLoopPreview(h: { id: string; p: KnifePoint; at: Vec3 } | null): number[] | null {
    if (!h || !('a' in h.p)) return null;
    const o = this.objectById(h.id);
    if (!o) return null;
    const key = `${h.id}:${h.p.a}_${h.p.b}:${h.p.t.toFixed(5)}`;
    if (this.knifeLoopLines?.key === key) return this.knifeLoopLines.lines;
    const copy = cloneMesh(o.mesh);
    const lines = loopCutAt(copy, h.p.a, h.p.b, 1, objectFaces(o), h.p.t).flatMap(([x, y]) => [...vertPos(copy, x), ...vertPos(copy, y)]);
    this.knifeLoopLines = { key, lines };
    return lines;
  }

  /** The loop mode's click: the loop through the edge place `at` cut (`./ops` `loopCutAt` at its share), its edges selected. */
  private knifeLoopCut(at: { id: string; p: KnifePoint; at: Vec3 } | null): void {
    if (!at || !('a' in at.p)) { this.deps.say('Knife loop: point at an edge (beside a four-sided face)', true); return; }
    const o = this.objectById(at.id);
    if (!o) return;
    const { a, b, t } = at.p;
    let made = 0;
    this.edit('Loop cut', () => {
      const cut = loopCutAt(o.mesh, a, b, 1, objectFaces(o), t);
      if (!cut.length) return false;
      made = cut.length;
      const verts = new Set(cut.flat());
      refreshUvs(o.mesh, objectFaces(o).filter((f) => faceVerts(o.mesh, f).some((v) => verts.has(v))), this.size);
      markReshaped(o);
      const edges = emptySelection('edge');
      edges.objects.add(o.id);
      edges.items.set(o.id, new Set(cut.map(([x, y]) => edgeKey(x, y))));
      this.sel = this.sel.mode === 'edge' || !this.geo ? edges : convertSelection(this.geo, edges, this.sel.mode);
      return true;
    });
    this.knifeLoopLines = null;
    this.knifeHover = null;
    this.drawKnife();
    if (made) this.deps.say(`Knife loop: ${made} new edges (click another edge, V for points, Esc leaves)`);
    else this.deps.say(`Knife loop: no four-sided face beside that edge${refusedWhy()}`, true);
  }

  private knifeClick(n: Vector2): void {
    if (this.knifeLoop && !this.knifePts.length) { this.knifeLoopCut(this.knifeAt(n)); return; }
    const at = this.knifeAt(n);
    if (!at) { this.deps.say('Knife: click on a face, an edge or a vertex', true); return; }
    if (!this.knifePts.length && 'f' in at.p) { this.deps.say('Knife: start the cut on an edge or a vertex (then click across faces, edges or vertices)', true); return; }
    const last = this.knifePts[this.knifePts.length - 1];
    if (last && length(sub(last.at, at.at)) < 1e-6) return;     // the same place twice: one point
    this.knifePts.push(at);
    this.drawKnife();
  }

  /** The Knife's cut (Enter): `./ops` `knifeCut` through its points in order, one edit; the cut edges selected. */
  private knifeApply(): void {
    const pts = this.knifePts;
    const o = pts.length ? this.objectById(pts[0]!.id) : undefined;
    // One point on an edge: the edge split there, the new point selected (the reference editor's single cut point).
    const one = pts.length === 1 ? pts[0]!.p : null;
    if (o && one && 'a' in one) {
      let made = -1;
      this.edit('Knife', () => {
        made = splitEdge(o.mesh, one.a, one.b, one.t);
        if (made < 0) return false;
        markReshaped(o);
        const points = emptySelection('point');
        points.objects.add(o.id);
        points.items.set(o.id, new Set([made]));
        this.sel = this.sel.mode === 'point' || !this.geo ? points : convertSelection(this.geo, points, this.sel.mode);
        return true;
      });
      this.knifePts = [];
      this.drawKnife();
      this.deps.say(made >= 0 ? 'Knife: the edge split at the point (click on for another, Esc leaves)' : `Knife: no split${refusedWhy()}`, made < 0);
      return;
    }
    if (pts.length < 2) { this.deps.say('Knife: click at least two points, then Enter', true); return; }
    if (!o) return;
    let cuts = 0, missed = 0;
    this.edit('Knife', () => {
      const r = knifeCut(o.mesh, pts.map((x) => x.p));
      cuts = r.edges.length; missed = r.missed;
      if (!cuts) return false;
      const verts = new Set(r.edges.flat());
      refreshUvs(o.mesh, objectFaces(o).filter((f) => faceVerts(o.mesh, f).some((v) => verts.has(v))), this.size);
      markReshaped(o);
      const edges = emptySelection('edge');
      edges.objects.add(o.id);
      edges.items.set(o.id, new Set(r.edges.map(([a, b]) => edgeKey(a, b))));
      this.sel = this.sel.mode === 'edge' || !this.geo ? edges : convertSelection(this.geo, edges, this.sel.mode);
      return true;
    });
    this.knifePts = [];
    this.drawKnife();
    if (cuts) this.deps.say(`Knife: ${cuts} cut${cuts === 1 ? '' : 's'}${missed ? `; ${missed} step${missed === 1 ? '' : 's'} with no face in common left` : ''} (click on for another, Esc leaves)`);
    else this.deps.say(`Knife: no cut -- each two points in a row must share a face${refusedWhy()}`, true);
  }

  /** The Knife's points, the lines between them, and the place a click would take, with a line to it. */
  private drawKnife(): void {
    clearGroup(this.knifeLayer);
    if (!this.knifeOn) return;
    const pts = this.knifePts.map((x) => x.at);
    if (pts.length) this.knifeLayer.add(this.handles(Float32Array.from(pts.flat()), HANDLE_PX, HIGHLIGHT, false));
    const pairs: number[] = [];
    for (let i = 0; i + 1 < pts.length; i++) pairs.push(...pts[i]!, ...pts[i + 1]!);
    if (pairs.length) this.knifeLayer.add(this.thickLines(pairs, HIGHLIGHT, EDGE_PX));
    const h = this.knifeHover;
    if (this.knifeLoop && !pts.length) {
      const lines = this.knifeLoopPreview(h);
      if (lines?.length) this.knifeLayer.add(this.thickLines(lines, HOVER, 3));
    }
    if (h) {
      this.knifeLayer.add(this.handles(Float32Array.from(h.at), HANDLE_PX, HOVER, false));
      const last = pts[pts.length - 1];
      if (last) this.knifeLayer.add(this.thickLines([...last, ...h.at], HOVER, 2));
    }
  }

  /**
   * A Shift-drag's extrude, made as the drag starts (the Forge's owner (crispy, OT.R112), 2026-11-18: "do shift drag for faces and edges"; a browser
   * adaptation after ProBuilder's and Maya's): the selected faces extruded by nothing (`./ops` `extrudeFaces`,
   * their walls between the old place and the new), or the selected edges pulled out into new faces (`extrudeEdges`, the
   * selection then their copies) -- so the drag moves them out and the walls follow, live. Not an edit of its own: the
   * release's move is the one edit (labelled Extrude), and a drag let go where it began puts everything back.
   */
  private beginDragExtrude(): void {
    if (!this.geo) return;
    const geo = this.geo;
    const before = cloneGeometry(geo).objects;
    const sel: Selection = { mode: this.sel.mode, objects: new Set(this.sel.objects), items: new Map([...this.sel.items].map(([k, v]) => [k, new Set(v)])) };
    const made = new Map<string, { faces: number[]; texel: number; sides?: number[][]; pairs?: [number, number][] }>();
    const scaleTexel = this.scaleTexel();
    for (const id of [...this.sel.objects]) {
      const o = this.objectById(id);
      const items = this.sel.items.get(id);
      if (!o || !items?.size) continue;
      const m = o.mesh;
      if (this.sel.mode === 'face') {
        const faces = [...items] as number[];
        const texel = Math.min(...faces.map((f) => m.faces[f]?.mapping?.scaleU ?? scaleTexel));
        made.set(id, { faces: extrudeFaces(m, faces, 0).walls, texel });
      } else if (this.sel.mode === 'point') {
        // A point on an open border extended out of it (its copy moved by the drag, a face across its border edges);
        // any other pulled out into a spike (its corners cut a grid step round it, the point at the apex).
        const verts = [...items] as number[];
        const firstNew = m.faces.length;
        const { moving, pairs } = extrudeOrExtendVerts(m, verts, this.toolStep());
        // The faces the extend made (each holds a copy) world-aligned at the release; a spike's pieces keep their mapping.
        const copies = new Set(moving.filter((x) => !verts.includes(x)));
        const fresh: number[] = [];
        for (let f = firstNew; f < m.faces.length; f++) if (m.faces[f] && faceVerts(m, f).some((v) => copies.has(v))) fresh.push(f);
        made.set(id, { faces: fresh, texel: scaleTexel, pairs });
        this.sel.items.set(id, new Set(moving));
      } else {
        const keys = [...items] as string[];
        const texel = Math.min(scaleTexel, ...keys.map((k) => { const f = edgeMap(m).get(k)?.faces[0]; return (f !== undefined && m.faces[f]?.mapping?.scaleU) || scaleTexel; }));
        // An open edge (a face on one side) is pulled out into a new face; an edge between two faces raises a ridge --
        // bevelled a quarter step wide with itself kept in the middle, which the drag pulls out (the mesh stays closed,
        // never a fin standing on it).
        const all = keys.map((k) => edgeOfKey(k));
        const closed = all.filter(([a, b]) => edgeFaceCount(m, a, b) === 2);
        const open = all.filter(([a, b]) => edgeFaceCount(m, a, b) === 1);
        const faces: number[] = [];
        const kept = new Set<string>();
        if (closed.length) {
          const r = extrudeClosedEdges(m, closed, this.toolStep() / 4);
          faces.push(...r.faces);
          if (r.faces.length) for (const [a, b] of closed) kept.add(edgeKey(a, b));
        }
        let sides: number[][] | undefined;
        if (open.length) {
          const r = extrudeEdges(m, open);
          faces.push(...r.faces);
          sides = [...Array(faces.length - r.faces.length).fill([]), ...r.sides];
          for (const [a, b] of r.edges) kept.add(edgeKey(a, b));
        }
        made.set(id, { faces, texel, ...(sides ? { sides } : {}) });
        this.sel.items.set(id, kept);
      }
      markReshaped(o);
    }
    if (!made.size) return;
    this.extruding = { objects: before, sel, made };
    this.redraw();
  }

  /**
   * every modeller's Inset (the Forge's owner (crispy, OT.R112), 2026-11-18: "lets try to implement inset"; a browser adaptation): the
   * selected faces shrunk in by the grid step (a metre with no grid) -- held under half the shortest edge of their border,
   * so nothing crosses -- with a ring of new faces round them (`./ops` `insetFaces`). The faces stay selected, inside
   * the ring, for the gizmo's scale to make it more or less. One edit.
   */
  /** The selection's items in the order picked, across objects: each object's in turn (`sel.objects`' order). */
  private pickedInOrder(): { o: GeoObject; item: number | string }[] {
    const out: { o: GeoObject; item: number | string }[] = [];
    for (const id of this.sel.objects) { const o = this.objectById(id); if (o) for (const item of this.sel.items.get(id) ?? []) out.push({ o, item }); }
    return out;
  }

  /** Points moved to new places, by object, as one edit (`./ops` `placeVerts`): the selection kept. */
  private placeEdit(label: string, places: ReadonlyMap<GeoObject, ReadonlyMap<number, Vec3>>): boolean {
    let moved = 0;
    this.edit(label, () => {
      for (const [o, at] of places) {
        if (!at.size) continue;
        placeVerts(o.mesh, at, { size: this.size });
        markReshaped(o);
        moved += at.size;
      }
      return moved > 0;
    });
    return moved > 0;
  }

  /**
   * Snap to Grid (the reference editor's Ctrl+B, in Point, Edge and Face mode; the Forge's owner (crispy, OT.R112), 2026-11-20): every selected
   * point -- or each point of the selected edges or faces -- put on the grid of the snap step in the workplane's frame
   * (`./ops` `onFrameGrid`). A face it bends is split (the bent-face rule in `edit`). One edit.
   */
  private snapToGrid(): void {
    if (!this.geo || this.sel.mode === 'object') { this.deps.say('Snap to Grid works on vertices, edges or faces', true); return; }
    const step = this.toolStep();
    const { origin, q } = workplaneFrame(this.deps.workplane?.() ?? flatWorkplane(0));
    const o3 = origin.toArray();
    const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(([x, y, z]) => new Vector3(x, y, z).applyQuaternion(q).toArray());
    const places = new Map<GeoObject, Map<number, Vec3>>();
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      const at = new Map<number, Vec3>();
      for (const v of selectionVerts(this.sel, o)) {
        const p = vertPos(o.mesh, v), g = onFrameGrid(p, o3, axes, step);
        if (length(sub(g, p)) > 1e-9) at.set(v, g);
      }
      places.set(o, at);
    }
    if (this.placeEdit('Snap to grid', places)) this.deps.say(`Snapped to the grid (${Math.round(step * 1000) / 1000} units)`);
    else this.deps.say('Snap to Grid: already on the grid', true);
  }

  /** Snap to Vertex (the reference editor's B in Point mode): every selected point moved onto the last one picked. One edit. */
  private snapToVertex(): void {
    const picked = this.pickedInOrder();
    if (this.sel.mode !== 'point' || picked.length < 2) { this.deps.say('Snap to Vertex: select two or more vertices (the last picked is where they go)', true); return; }
    const last = picked[picked.length - 1]!;
    const to = vertPos(last.o.mesh, last.item as number);
    const places = new Map<GeoObject, Map<number, Vec3>>();
    for (const { o, item } of picked) {
      const at = places.get(o) ?? places.set(o, new Map()).get(o)!;
      if (length(sub(vertPos(o.mesh, item as number), to)) > 1e-9) at.set(item as number, [...to] as Vec3);
    }
    if (this.placeEdit('Snap to vertex', places)) this.deps.say(`Snapped ${picked.length - 1} vertices onto the last picked`);
    else this.deps.say('Snap to Vertex: they are there already', true);
  }

  /**
   * Snap Edges (the reference editor's I in Edge mode): the first of two selected edges moved onto the second -- each
   * end onto the second's end the same way along (the reference swaps the targets where the edges run opposite ways).
   * One edit.
   */
  private snapEdgeToEdge(): void {
    const picked = this.pickedInOrder();
    if (this.sel.mode !== 'edge' || picked.length !== 2) { this.deps.say('Snap Edges: select two edges, the one to move first', true); return; }
    const [one, two] = picked as [{ o: GeoObject; item: number | string }, { o: GeoObject; item: number | string }];
    const [a, b] = edgeOfKey(one.item as string), [c, d] = edgeOfKey(two.item as string);
    let ta = vertPos(two.o.mesh, c), tb = vertPos(two.o.mesh, d);
    const pa = vertPos(one.o.mesh, a), pb = vertPos(one.o.mesh, b);
    if (dot(sub(pb, pa), sub(tb, ta)) < 0) [ta, tb] = [tb, ta];
    const places = new Map<GeoObject, Map<number, Vec3>>([[one.o, new Map<number, Vec3>([[a, ta], [b, tb]])]]);
    if (this.placeEdit('Snap edges', places)) this.deps.say('Snapped the first edge onto the second');
  }

  /**
   * Fill Hole (the Forge's owner (crispy, OT.R112), 2026-11-19: "do fill hole"; a browser adaptation): each hole a selected open edge lies on
   * capped with one face (`./ops` `fillHoles`), its texture world-aligned; a cap off its plane split into triangles (the
   * bent-face rule in `edit`). The holes' edges stay selected. One edit.
   */
  private fillSelection(): void {
    if (this.sel.mode !== 'edge') { this.deps.say('Fill Hole works on edges: select an edge of the hole in Edge mode', true); return; }
    let made = 0, why = '';
    this.edit('Fill hole', () => {
      const saved = meshSaver();
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        const items = this.sel.items.get(id);
        if (!o || !items?.size) continue;
        saved.save(o.mesh);
        const r = fillHoles(o.mesh, objectFaces(o), [...items].map((k) => edgeOfKey(k as string)));
        if ('error' in r) { why = r.error; saved.restore(); made = 0; return false; }   // all or nothing
        this.alignNewFaces(o.mesh, r.faces, objectFaces(o));
        markReshaped(o);
        made += r.faces.length;
        const set = items as Set<number | string>;
        for (const f of r.faces) { const vs = faceVerts(o.mesh, f); vs.forEach((v, i) => set.add(edgeKey(v, vs[(i + 1) % vs.length]!))); }
      }
      return made > 0;
    });
    if (made) this.deps.say(`Fill: ${made} hole${made === 1 ? '' : 's'} capped`);
    else this.deps.say(why || 'Fill: select an edge of a hole', true);
  }

  /**
   * Thicken Faces (the reference editor's, G; the Forge's owner (crispy, OT.R112), 2026-11-20: "remove the hollow and add the thicken faces"):
   * each selected island of faces with an all-open border given a back `amount` behind it and walls round it (`./ops`
   * `thickenFaces`); its faces stay selected; the new faces world-aligned. An island on a closed solid is left alone.
   * One edit; its Amount (a grid step to start, as the reference's) in the settings panel.
   */
  private thicken(): void { this.parametric('thicken', 'Thicken', () => this.thickenRun()); }
  private thickenRun(): void {
    if (this.sel.mode !== 'face') { this.deps.say('Thicken works on faces: select them in Face mode', true); return; }
    const t = this.tp('thicken', 'amount');
    let made = 0;
    this.edit('Thicken faces', () => {
      const ok = this.forFaces((m, faces, o) => {
        const r = thickenFaces(m, faces, t);
        if (!r.faces.length) return;
        const scales = r.faces.map((f) => m.faces[f]?.mapping?.scaleU).filter((x): x is number => !!x);
        this.alignNewFaces(m, [...r.back, ...r.walls], objectFaces(o), scales.length ? Math.min(...scales) : undefined);
        markReshaped(o);
        made += r.faces.length;
      });
      return ok && made > 0;
    });
    if (made) this.deps.say(`Thicken ${Math.round(t * 100) / 100} units: ${made} face${made === 1 ? '' : 's'} given a back`);
    else this.deps.say(`Thicken: nothing made${lastRefusal ? refusedWhy() : ` -- ${THICKEN_NOT_OPEN}`}`, true);
  }

  /**
   * Merge, as the reference editor's (the Forge's owner (crispy, OT.R112), 2026-11-19: "always match hammer for all tools"). Point mode: each
   * object's selected points merged by the Range setting -- Everything (one point), Grid (points nearer each other than
   * the grid step) or Fixed (nearer than Distance) -- each group landing where its last picked point is (`./ops`
   * `mergeGroups`). Edge mode: open edges welded -- two into one, more at their touching ends (`edgeMergeGroups`). The
   * kept points (Point mode) or the edges between them (Edge mode) selected after. One edit.
   */
  private mergeSelection(): void {
    if (this.sel.mode === 'edge') this.parametric('mergeEdges', 'Merge', () => this.mergeRun());
    else this.parametric('merge', 'Merge', () => this.mergeRun());
  }
  private mergeRun(): void {
    const mode = this.sel.mode;
    if (mode !== 'point' && mode !== 'edge') { this.deps.say('Merge works on points or edges', true); return; }
    const range = this.tp('merge', 'range');
    const within = range === 1 ? this.toolStep() : range === 2 ? this.tp('merge', 'distance') : null;
    let merged = 0, why = '';
    const kept = new Map<string, number[]>();
    this.edit('Merge', () => {
      const saved = meshSaver();
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        const items = this.sel.items.get(id);
        if (!o || !items?.size) continue;
        let groups: number[][], at: 'centre' | 'last' = 'last';
        if (mode === 'point') groups = mergeGroups(o.mesh, [...items] as number[], within);
        else {
          const r = edgeMergeGroups(o.mesh, objectFaces(o), [...items].map((k) => edgeOfKey(k as string)));
          if ('error' in r) { why = r.error; saved.restore(); merged = 0; return false; }
          ({ groups, at } = r);
        }
        groups = groups.filter((g) => g.length > 1);
        if (!groups.length) continue;
        saved.save(o.mesh);
        const k = mergeVerts(o.mesh, groups, at);
        if (!k.length) { saved.restore(); merged = 0; return false; }   // all or nothing
        refreshUvs(o.mesh, objectFaces(o), this.size);   // each face's uvs laid again from its mapping, as a level editor does after an edit
        markReshaped(o);
        merged += groups.reduce((n, g) => n + g.length, 0);
        kept.set(id, k);
      }
      if (!merged) return false;
      const sel = emptySelection(mode);
      for (const [id, k] of kept) {
        const o = this.objectById(id)!;
        let items: Set<number | string> = new Set(k);
        if (mode === 'edge') {
          const at = new Set(k);
          items = new Set([...edgeMap(o.mesh, objectFaces(o)).values()].filter((e) => at.has(e.a) && at.has(e.b)).map((e) => edgeKey(e.a, e.b)));
          if (!items.size) continue;
        }
        sel.objects.add(id); sel.items.set(id, items);
      }
      this.sel = sel;
      return true;
    });
    if (merged && !lastRefusal) this.deps.say(`Merge: ${merged} points made ${[...kept.values()].reduce((n, k) => n + k.length, 0)}`);
    else if (why) this.deps.say(`Merge: ${why}`, true);
    else this.deps.say(`Merge: ${lastRefusal ? `nothing merged${refusedWhy()}` : mode === 'edge' ? 'select two or more open edges' : within === null ? 'select two or more points' : 'no selected points are within the range'}`, true);
  }

  private inset(): void { this.parametric('inset', 'Inset', () => this.insetRun()); }
  private insetRun(): void {
    if (this.sel.mode !== 'face') { this.deps.say('Inset works on faces: select them in Face mode', true); return; }
    const step = this.tp('inset', 'amount'), steps = this.tp('inset', 'steps');
    let made = 0, amount = step;
    this.edit('Inset', () => {
      const parts: { o: GeoObject; faces: number[] }[] = [];
      const ok = this.forFaces((m, faces, o) => {
        // Held under half the region's shortest border edge.
        const inside = edgeMap(m, faces);
        let shortest = Infinity;
        for (const e of inside.values()) if (e.faces.length === 1) shortest = Math.min(shortest, length(sub(vertPos(m, e.b), vertPos(m, e.a))));
        const d = Math.min(step, shortest * 0.45);
        amount = Math.min(amount, d);
        const r = insetFaces(m, faces, d, steps);
        if (!r.ring.length) return;
        refreshUvs(m, [...r.faces, ...r.ring], this.size);
        markReshaped(o);
        made += r.ring.length;
        parts.push({ o, faces: r.faces });
      });
      if (!ok || !made) return false;
      this.sel = this.madeSelection(parts);
      return true;
    });
    if (made) this.deps.say(`Inset ${Math.round(amount * 100) / 100} units: ${made} new face${made === 1 ? '' : 's'} round the selection; scale it with the gizmo for more or less`);
    else if (lastRefusal) this.deps.say(`Inset: nothing made${refusedWhy()}`, true);
  }

  private separate(): void {
    if (!this.geo || this.sel.mode !== 'face') { this.deps.say('Separate works on faces: select them in Face mode', true); return; }
    const geo = this.geo;
    this.edit('Separate faces', () => {
      const made: GeoObject[] = [];
      for (const id of [...this.sel.objects]) {
        const o = this.objectById(id);
        const items = this.sel.items.get(id);
        if (!o || !items?.size) continue;
        const piece = separateFaces(geo, o, [...items] as number[], `${o.name} piece`);
        if (piece) made.push(piece);
      }
      if (!made.length) return false;
      this.sel = this.madeSelection(made.map((p) => ({ o: p, faces: objectFaces(p) })));
      return true;
    });
  }

  /**
   * Copy, Cut, Paste, Duplicate and Delete on the geometry (the Forge's owner (crispy, OT.R112), 2026-11-16: "implement copy/paste/cut/duplicate/
   * delete when in geometry mode ... on faces"), as a level editor has them: they act on faces (Face mode) or whole
   * objects (Object mode). A vertex or an edge is part of the faces round it, not geometry of its own, so there is
   * nothing of it to copy -- a level editor copies none; Delete (a hole) and Backspace (dissolve) are what those modes have.
   * - Copy: the selected faces (or objects) to the clipboard, as they are now.
   * - Cut: Copy, then Delete -- one step.
   * - Paste: a new object made of each copied set, in place -- exactly where it was copied, so it moves off in the old
   *   one's plane -- and selected, so the gizmo moves it on.
   * A face set pasted or duplicated is an object of its own (a level editor's paste makes a new mesh): the faces it came from
   * stay as they were, and nothing is welded. The clipboard keeps its layer: Geometry faces paste on the Geometry layer,
   * Collision faces on the Collision layer. The Texture layer edits no shape.
   */
  command(c: GeometryCommand): void {
    if (!this.geo || !this.active) return;
    // Deleted on every layer, faces as whole objects (the Forge's owner (OT.R112), 2026-12-04: "also allow deleting faces in those layers");
    // the other shape edits the Geometry and Collision layers' alone.
    if (c === 'delete') { this.deleteSelection(); return; }
    if (this.shapeLocked) { this.deps.say(`The ${this.vertexOn ? 'Vertex Paint tool paints vertex colours' : this.textureOn ? 'Texture tool paints textures' : 'Displacement tool shapes displacements'} only: Select (or Esc) leaves it to edit shapes`, true); return; }
    if (c === 'paste') { this.pasteClip(); return; }
    if (this.sel.mode === 'point' || this.sel.mode === 'edge') {
      this.deps.say(`${c[0]!.toUpperCase()}${c.slice(1)} works on faces or whole objects: vertices and edges are parts of faces (switch to Face or Object mode)`, true);
      return;
    }
    const copies = this.selectionCopies();
    if (!copies.length) { this.deps.say(this.sel.mode === 'face' ? 'Select faces first' : 'Select objects first', true); return; }
    if (c === 'copy' || c === 'cut') {
      this.clip = { layer: this.collisionOn ? 'collision' : 'geometry', mode: this.sel.mode, items: copies, at: performance.now() };
      const n = this.clipCount();
      if (c === 'cut') this.deleteSelection();
      this.deps.say(`${c === 'cut' ? 'Cut' : 'Copied'} ${n}`);
      return;
    }
  }

  /** Whether `c` has anything to act on now (the Edit menu's rows). */
  canCommand(c: GeometryCommand): boolean {
    if (!this.geo || !this.active) return false;
    if (c === 'delete' && this.shapeLocked) return this.sel.objects.size > 0;   // any selection, any layer (2026-12-04)
    if (this.shapeLocked) return false;
    if (c === 'paste') return !!this.clip && this.clip.layer === (this.collisionOn ? 'collision' : 'geometry');
    if (c === 'delete') return this.sel.objects.size > 0;
    return (this.sel.mode === 'face' || this.sel.mode === 'object') && this.sel.objects.size > 0;
  }

  /** The clipboard: the copied sets as new objects would be made of them, the layer they came from, and their mode. */
  private clip: { layer: 'geometry' | 'collision'; mode: 'face' | 'object'; items: GeoObjectCopy[]; at: number } | null = null;

  /** When the clipboard was last filled (`performance.now()`), -Infinity when it holds nothing Object mode can paste. */
  clipAt(): number { return this.clip?.layer === 'geometry' ? this.clip.at : -Infinity; }

  /** "3 faces" / "2 objects": what a set of copies holds, for the status line. */
  private clipCount(items = this.clip?.items ?? [], mode = this.clip?.mode ?? 'face'): string {
    if (mode === 'object') return `${items.length} object${items.length === 1 ? '' : 's'}`;
    const n = items.reduce((s, c) => s + c.mesh.faces.filter((f) => f).length, 0);
    return `${n} face${n === 1 ? '' : 's'}`;
  }

  /** The selection copied as new objects would be made of it: each object's selected faces, or each object whole. */
  private selectionCopies(): GeoObjectCopy[] {
    const geo = this.geo;
    if (!geo) return [];
    const out: GeoObjectCopy[] = [];
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      if (this.sel.mode === 'object') { out.push(this.copyWithHull(geo, o)); continue; }
      const faces = [...(this.sel.items.get(id) ?? [])] as number[];
      const c = faces.length ? facesCopy(geo, o, faces, `${o.name} faces`) : null;
      if (c) out.push(c);
    }
    return out;
  }

  /**
   * A Ctrl-drag of faces let go (as an object's Ctrl-drag copies it, `transformObjects`): the selected faces copied out,
   * each object's an object of its own (`facesCopy`, as Copy and Paste make them), moved by the drag's `mat` with their
   * textures locked to them; the faces they came from stay where they were. The copies' faces selected after, one step.
   */
  private copyFacesBy(mat: ArrayLike<number>): void {
    const geo = this.geo;
    if (!geo) return;
    this.edit('Copy faces', () => {
      const made: GeoObject[] = [];
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        const faces = [...(this.sel.items.get(id) ?? [])] as number[];
        const c = o && faces.length ? facesCopy(geo, o, faces, `${o.name} faces`) : null;
        if (!c) continue;
        const copy = addObject(geo, c);
        transformObject(copy, mat, this.size);
        made.push(copy);
      }
      if (!made.length) return false;
      this.sel = emptySelection('face');
      for (const o of made) { this.sel.objects.add(o.id); this.sel.items.set(o.id, new Set(objectFaces(o))); }
      return true;
    });
  }

  /** Paste: the clipboard's sets where the cursor points (`pasteOffset`), on the layer they were copied on. */
  private pasteClip(): void {
    const clip = this.clip;
    if (!clip) { this.deps.say('Nothing to paste: copy faces (Face mode) or objects first', true); return; }
    const layer = this.collisionOn ? 'collision' : 'geometry';
    if (clip.layer !== layer) { this.deps.say(`Those were copied on the ${clip.layer === 'collision' ? 'Collision' : 'Geometry'} layer: paste them there`, true); return; }
    this.placeCopies(clip.items, this.sel.mode === 'object' ? 'object' : 'face', 'Paste geometry');
    this.deps.say(`Pasted ${this.clipCount()} in place: drag it off with the gizmo`);
  }

  /**
   * New objects made of `items`, in place (the Forge's owner (crispy, OT.R112), 2026-11-16: "keep it in the same position, dont offset the copy.
   * this makes it easy to move in the same plane as the old one"), as one step: selected after, as `mode` selects --
   * Object mode the objects, else every face of them in Face mode (a paste in Vertex or Edge mode lands in Face mode).
   * Each is made from its own copy of the mesh, so the clipboard pastes again unchanged.
   */
  private placeCopies(items: readonly GeoObjectCopy[], mode: 'face' | 'object', label: string): void {
    const geo = this.geo;
    if (!geo || !items.length) return;
    this.edit(label, () => {
      const made = items.map((c) => this.addCopy(geo, c));
      this.sel = emptySelection(mode);
      for (const o of made) {
        this.sel.objects.add(o.id);
        if (mode === 'face') this.sel.items.set(o.id, new Set(objectFaces(o)));
      }
      this.focus = made[0]?.id ?? this.focus;
    });
  }

  /* ---------- the block tool ---------- */

  /** The block tool's shape (a level editor's Geometry Type), beside the Tool section while Block is on. */
  /**
   * Create's shape menu (the Forge's owner (crispy, OT.R112), 2026-11-17: "make the dropdown create menu a little nicer. Be nice to have a preview
   * image and it is categorized better"; a browser adaptation, FG.R2): a button wearing the shape's picture and word; its
   * panel the shapes by group, each a picture (`./blockShapeIcons`) -- a body-level popup, as the Select tool's settings
   * are (the toolbar would clip it). Hovering one previews it in the viewport (`previewShape`; "when hovering over an item
   * it shows a live preview of the shape in the viewport"); a click chooses it.
   */
  private blockToolUi(anchor: HTMLElement): HTMLElement {
    const doc = this.deps.doc;
    // A part of Create's button (a button in a button is not allowed): its press opens the shapes, not Create.
    const btn = doc.createElement('span');
    btn.className = 'fx-tool-gear fx-geo-block-shape';            // Play's gear's split (the Forge's owner (OT.R112), 2026-12-03: "two buttons in one button")
    btn.setAttribute('role', 'button');
    btn.tabIndex = 0;
    btn.setAttribute('aria-label', 'Create shape');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.title = 'The shape Create makes: click for the shapes (hover one to preview it)';
    const menu = doc.createElement('div');
    menu.className = 'fx-tool-popup fx-shape-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Create shape');
    menu.hidden = true;
    const items = new Map<BlockShape, HTMLButtonElement>();
    for (const group of BLOCK_SHAPE_GROUPS) {
      const title = doc.createElement('div');
      title.className = 'fx-tool-popup-title';
      title.textContent = group;
      const grid = doc.createElement('div');
      grid.className = 'fx-shape-grid';
      for (const { shape, label } of BLOCK_SHAPES.filter((x) => x.group === group)) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'fx-shape-item';
        b.setAttribute('role', 'menuitemradio');
        b.dataset['shape'] = shape;
        b.title = label;
        b.innerHTML = `${blockShapeIcon(shape)}<span>${label}</span>`;
        b.addEventListener('pointerenter', () => this.previewShape(shape));
        b.addEventListener('focus', () => this.previewShape(shape));
        b.addEventListener('click', () => { close(); this.chooseShape(shape); });
        items.set(shape, b);
        grid.append(b);
      }
      menu.append(title, grid);
    }
    // The settings in the Tool panel while Create is on (docked there since 2026-12-04, `../toolSettingsDock`; first a panel in the viewport's
    // lower left -- the Forge's owner (OT.R112), 2026-11-17: "in create mode make
    // the settings a little window in the viewport (bottom left) similar to legend, so the user can easily adjust the
    // settings from the viewport ... the settings change as we hover each item ... simplify the workflow"): the shape
    // hovered in the menu's, else the chosen one's; its head the shape, a click opening the menu.
    const panel = doc.createElement('div');
    panel.className = 'fx-ai-legend fx-create-panel';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Create settings');
    panel.dataset['toolName'] = 'Create';
    panel.hidden = true;
    (this.deps.settingsHost?.() ?? this.deps.statusHost).append(panel);
    this.createPanel = panel;
    this.drawShapeSettings = () => this.drawSettingsInto(panel);
    menu.addEventListener('pointerleave', () => this.previewShape(null));
    doc.body.append(menu);
    const draw = (): void => {
      const label = BLOCK_SHAPES.find((x) => x.shape === this.blockShape)?.label ?? 'Box';
      // Its picture and caret inside Create's button; its name in its tooltip.
      btn.innerHTML = `${blockShapeIcon(this.blockShape)}<span class="fx-climb-caret">\u25be</span>`;
      btn.title = `Shape: ${label} -- click for the shapes (hover one to preview it)`;
      btn.setAttribute('aria-label', `Create shape: ${label}`);
      for (const [sh, b] of items) { b.classList.toggle('is-on', sh === this.blockShape); b.setAttribute('aria-checked', String(sh === this.blockShape)); }
      this.drawShapeSettings?.();
    };
    const outside = (e: PointerEvent): void => { if (!menu.contains(e.target as Node) && !btn.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); btn.focus(); } };
    const close = (): void => {
      if (menu.hidden) return;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      anchor.classList.remove('has-popup');
      this.previewShape(null);
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('keydown', key, true);
    };
    const open = (): void => {
      draw();
      const r = anchor.getBoundingClientRect();                 // under Create's whole button
      const width = doc.defaultView?.innerWidth ?? 1024;
      menu.hidden = false;
      anchor.classList.add('has-popup');
      menu.style.left = `${Math.max(8, Math.min(r.left, width - menu.offsetWidth - 8))}px`;
      menu.style.top = `${r.bottom + 6}px`;
      btn.setAttribute('aria-expanded', 'true');
      doc.addEventListener('pointerdown', outside, true);
      doc.addEventListener('keydown', key, true);
    };
    // Its press its own: the shapes open, Create's click not run (`stopPropagation`); Enter or Space as a button's.
    btn.addEventListener('click', (e) => { e.stopPropagation(); if (menu.hidden) open(); else close(); btn.blur(); });
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (menu.hidden) open(); else close(); } });
    this.toggleShapeMenu = () => { if (menu.hidden) open(); else close(); };
    this.drawShapeButton = draw;
    this.closeShapeMenu = close;
    draw();
    btn.hidden = true;
    this.blockShapeSel = btn;
    return btn;
  }

  /** A shape's settings now: its defaults, the user's over them. */
  private settingsFor(shape: BlockShape): ShapeSettings {
    if (this.liveSettings?.shape === shape) return this.liveSettings.settings;
    return shapeSettings(shape, this.shapeSettingsStore[shape]);
  }

  /**
   * The chosen shape's settings in `box`: a row each -- a number field (its unit beside it), a choice, or a switch -- with
   * Reset; none for a shape without any. A change is kept (`setShapeSetting`).
   */
  private drawSettingsInto(box: HTMLElement): void {
    const doc = this.deps.doc;
    const shape = this.hoverShape ?? this.blockShape;
    const defs = SHAPE_SETTINGS[shape];
    const label = BLOCK_SHAPES.find((x) => x.shape === shape)?.label ?? 'Box';
    const now = this.settingsFor(shape);
    box.replaceChildren();
    box.classList.toggle('is-hover', this.hoverShape !== null && this.hoverShape !== this.blockShape);
    const head = doc.createElement('div');
    head.className = 'fx-shape-settings-head';
    // A dropdown as the app's others (the Forge's owner (crispy, OT.R112), 2026-12-06: "make the shape dropdown popup a normal dropdown window, like
    // the rest of the dropdown in the app"): the shapes by their groups; the toolbar's shape button keeps its picture grid.
    const title = doc.createElement('select');
    title.className = 'fx-select fx-shape-select';
    title.setAttribute('aria-label', 'Shape');
    title.title = 'The shape Create makes';
    // Each row its shape's icon before its name (the Forge's owner (crispy, OT.R112), 2026-12-06: "add the icons to the rows"), the closed field
    // the chosen one's (`selectedcontent`) -- in the Forge's own lists (`appearance: base-select`); a browser without them
    // shows the names alone (the option's text).
    const shown = doc.createElement('button');
    shown.type = 'button';
    shown.append(doc.createElement('selectedcontent'));
    title.append(shown);
    for (const group of BLOCK_SHAPE_GROUPS) {
      const og = doc.createElement('optgroup');
      og.label = group;
      for (const s of BLOCK_SHAPES.filter((x) => x.group === group)) {
        const o = doc.createElement('option');
        o.value = s.shape;
        o.className = 'fx-shape-option';                       // no label attribute: a label is drawn in place of the row's own content
        // Built as nodes, not parsed into the option: an option's own markup loses its svg and span to the parser.
        const pic = doc.createElement('template');
        pic.innerHTML = blockShapeIcon(s.shape);
        const word = doc.createElement('span');
        word.textContent = s.label;
        o.replaceChildren(...Array.from(pic.content.childNodes), word);
        og.append(o);
      }
      title.append(og);
    }
    title.value = shape;
    title.addEventListener('change', () => { const v = title.value as BlockShape; title.blur(); this.chooseShape(v); });
    // A row of its own, as the settings' (the Forge's owner (crispy, OT.R112), 2026-12-04: "can you put the shape in the 2nd column, make the
    // label called shape"): its word, then the shape's button.
    const shapeRow = doc.createElement('div');
    shapeRow.className = 'fx-tool-popup-row fx-shape-setting fx-shape-row';
    const shapeWord = doc.createElement('span');
    shapeWord.textContent = 'Shape';
    shapeRow.append(shapeWord, title);
    if (!defs.length) {
      const none = doc.createElement('div');
      none.className = 'fx-tool-popup-note';
      none.textContent = shape === 'polygon' ? 'Click its points one by one, then the first again (or Enter) to close it, then pull its height' : 'No settings: its size is the drag and the pull';
      box.append(shapeRow, none);
      return;
    }
    const reset = doc.createElement('button');
    reset.type = 'button';
    reset.className = 'fx-shape-reset';
    reset.textContent = 'Reset';
    reset.title = `Every ${label} setting back to where it starts`;
    reset.addEventListener('click', () => { delete this.shapeSettingsStore[shape]; this.shapeSettingsChanged(shape); });
    head.append(reset);
    box.append(head, shapeRow);
    for (const d of defs) box.append(this.settingRow(d, now[d.key]!, (v) => this.setShapeSetting(shape, d.key, v), (v) => this.previewSetting(shape, d.key, v)));
  }

  /** One setting's row: its word, then its field. */
  private settingRow(d: ShapeSetting, value: number | string | boolean, set: (v: number | string | boolean) => void, live?: (v: number) => void): HTMLElement {
    const doc = this.deps.doc;
    const row = doc.createElement('label');
    row.className = 'fx-tool-popup-row fx-shape-setting';
    row.title = d.note;
    const word = doc.createElement('span');
    word.textContent = d.label;
    row.append(word);
    if (d.kind === 'number') {
      const wrap = doc.createElement('span');
      wrap.className = 'fx-shape-num';
      const input = doc.createElement('input');
      input.type = 'number';
      input.className = 'fx-num';
      input.min = String(d.min); input.max = String(d.max); input.step = String(d.step);
      input.value = String(value);
      input.setAttribute('aria-label', d.label);
      // Each value a drag (or a typed digit) passes shown live (`live`, no edit); the release or the typed value kept.
      input.addEventListener('input', () => { const v = Number(input.value); if (Number.isFinite(v)) live?.(v); });
      input.addEventListener('change', () => { const v = Number(input.value); if (Number.isFinite(v)) set(v); });
      wrap.append(input);
      if (d.unit) { const u = doc.createElement('span'); u.className = 'fx-shape-unit'; u.textContent = d.unit === 'u' ? 'units' : d.unit; wrap.append(u); }
      row.append(wrap);
    } else if (d.kind === 'choice') {
      const sel = doc.createElement('select');
      sel.className = 'fx-select';
      sel.setAttribute('aria-label', d.label);
      for (const o of d.options) { const opt = doc.createElement('option'); opt.value = o.value; opt.textContent = o.label; sel.append(opt); }
      sel.value = String(value);
      sel.addEventListener('change', () => set(sel.value));
      row.append(sel);
    } else {
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.checked = value === true;
      box.setAttribute('aria-label', d.label);
      box.addEventListener('change', () => set(box.checked));
      row.append(box);
    }
    return row;
  }

  /** A shape's setting set: kept (this browser), the menu, the shape being made and its preview redrawn. */
  private setShapeSetting(shape: BlockShape, key: string, value: number | string | boolean): void {
    const wasLive = this.liveSettings !== null;
    this.liveSettings = null;
    if (wasLive && !this.block && !this.hoverShape) { this.blockPreview.visible = false; this.drawBlockSolid(null); }
    this.shapeSettingsStore[shape] = shapeSettings(shape, { ...this.shapeSettingsStore[shape], [key]: value });
    // The panel left as it is: its field holds the value, and a held arrow keeps stepping the same field.
    this.shapeSettingsChanged(shape, false);
  }

  /**
   * A shape's settings changed: kept, the menu redrawn; the shape being made or previewed with them -- and the shape
   * Create made last, while it is that shape and selected, rebuilt with them (one edit).
   */
  private shapeSettingsChanged(shape: BlockShape, redraw = true): void {
    writeShapeSettings(this.shapeSettingsStore);
    if (redraw) this.drawShapeSettings?.();
    if (this.block) this.drawBlock();
    else if (this.hoverShape) { const h = this.hoverShape; this.hoverShape = null; this.previewShape(h); }
    const lb = this.lastBlock;
    if (lb && lb.shape === shape && this.sel.objects.size === 1 && this.sel.objects.has(lb.id)) {
      lb.settings = this.settingsFor(shape);
      const label = BLOCK_SHAPES.find((x) => x.shape === shape)?.label ?? 'Box';
      this.rebuildLastBlock(`${label} settings`);
    }
  }

  /**
   * A setting's value shown live as it is dragged, nothing kept (`liveSettings`): the shape being made with it; else the
   * shape Create made last, while it is that shape and selected, previewed rebuilt over itself; else the shape at the
   * viewport's centre. The panel is left as it is (its field is the one being dragged).
   */
  private previewSetting(shape: BlockShape, key: string, value: number): void {
    this.liveSettings = { shape, settings: shapeSettings(shape, { ...this.shapeSettingsStore[shape], [key]: value }) };
    if (this.block) { this.drawBlock(); return; }
    const lb = this.lastBlock;
    if (lb && lb.shape === shape && this.sel.objects.size === 1 && this.sel.objects.has(lb.id)) {
      // The shape itself rebuilt with the value, nothing kept (the Forge's owner (crispy, OT.R112), 2026-11-19: "the live sliders should show the
      // correct geometry, right now while I drag it shows a weird mixture of both"): never a preview drawn over the old
      // one. The release keeps it, one edit (`setShapeSetting`).
      lb.settings = this.liveSettings.settings;
      this.rerun = 'quiet';
      try { this.rebuildLastBlock(`${BLOCK_SHAPES.find((x) => x.shape === shape)?.label ?? 'Box'} settings`); } finally { this.rerun = null; }
      return;
    }
    this.showCentrePreview(shape);
  }

  /** A shape chosen in Create's menu: Create on, drawing it next (a shape half-made takes it at once). */
  private chooseShape(shape: BlockShape): void {
    if (shape !== this.blockShape) this.polyCancel();
    this.blockShape = shape;
    this.drawShapeButton?.();
    if (!this.blockOn) this.setBlockOn(true);                  // choosing a shape is choosing to draw one
    this.drawBlock();
  }

  /**
   * Create's menu hovered on `shape` (null: left): that shape shown in the viewport, its outline and its faces -- over
   * the rectangle being made; else at the viewport's centre, `BLOCK_PREVIEW_SIZE_ADAPTATION` a side.
   */
  private previewShape(shape: BlockShape | null): void {
    if (this.hoverShape === shape) return;
    this.hoverShape = shape;
    this.drawShapeSettings?.();                                // the panel the hovered shape's settings
    if (this.block) { this.drawBlock(); return; }
    if (this.poly) return;                                     // an outline being drawn keeps its own preview
    if (!shape || shape === 'polygon') { this.blockPreview.visible = false; this.drawBlockSolid(null); return; }
    this.showCentrePreview(shape);
  }

  /** `shape` previewed at the viewport's centre, `BLOCK_PREVIEW_SIZE_ADAPTATION` a side, by its settings now. */
  private showCentrePreview(shape: BlockShape): void {
    // At the viewport's centre (the Forge's owner (crispy, OT.R112), 2026-11-17: "the hover preview should be in the center of the viewport"): on
    // the workplane or the surface there, centred on that point, on its grid while snapping.
    const st = this.blockStart(new Vector2(0, 0));
    if (!st) { this.blockPreview.visible = false; this.drawBlockSolid(null); return; }
    const l = worldToFrame(st.frame, st.at);
    const size = Math.max(BLOCK_PREVIEW_SIZE_ADAPTATION, st.snap ?? 0);
    const f = st.frame;
    const a: [number, number] = [this.blockSnap(l[0] - size / 2), this.blockSnap(l[2] - size / 2)];
    const b: [number, number] = [a[0] + size, a[1] + size];
    const h = shape === 'quad' ? 0 : size;
    const run = stairsRun(a, b);
    this.drawOutline(this.outlineParts(shape, f, a, b, h, run));
    this.drawBlockSolid(this.shapeMesh(shape, f, a, b, h, { textureName: this.textureName, size: this.size, scaleTexel: this.scaleTexel() }, run), this.textureName);
  }

  /** The preview's outline (`blockPreview`): every face's edges. */
  private drawOutline(parts: { points: Vec3[]; rings: number[][] }): void {
    const pos: number[] = [];
    for (const ring of parts.rings) for (let i = 0; i < ring.length; i++) pos.push(...parts.points[ring[i]!]!, ...parts.points[ring[(i + 1) % ring.length]!]!);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    const old = this.blockPreview.geometry;
    this.blockPreview.geometry = g;
    old.dispose();
    this.blockPreview.visible = true;
  }

  /** The block tool on (its tab lit in place of Select's, the crosshair, its shape shown) or off (Select's again); a shape half-made let go. */
  private setBlockOn(on: boolean): void {
    if (on && (this.textureOn || this.vertexOn)) this.setPaintLayerTool(null, true);   // Create leaves the paint tools
    // and the Displacement tool (the Forge's owner (crispy, OT.R112), 2026-12-06: "when I change from the displcment tool to the create tool, the tool
    // properties gets stuck in the displacment tool properties"): Select stays inside it now, so Create turns it off itself.
    if (on && this.sculptOn) this.setDisplacementTool(false);
    if (on && this.tool !== 'select') this.setTool('select');
    if (on && this.knifeOn) this.setKnife(false);
    if (on && this.lineTool) this.setLineTool(null);
    this.polyCancel();
    this.blockCancel();
    const was = this.blockOn;
    this.blockOn = on;
    if (was && !on) this.drawSelection();                      // Select again: the selection's gizmo back
    this.drawHover();                                          // Create on: the hover off; Select again: back under the pointer
    if (!on) this.drawBlockStart(null);
    this.syncBlockHandles();
    this.paintUi();
    this.drawBar();
    if (on) this.deps.say(this.blockShape === 'polygon' ? 'Polygon: click its points one by one, then the first again (or Enter) to close it (Esc leaves the tool)'
      : this.deps.workplaneShown?.() ? 'Create: drag a rectangle out on the workplane (Esc leaves the tool)' : 'Create: drag a rectangle out on a surface (Esc leaves the tool)');
  }

  /**
   * The plane a press at `ndc` starts a shape on: the workplane, shown (its frame -- its grid's axes -- and the snap's
   * step); else the face pressed on, by its normal turned to the camera, its across-axes world X (Z where the face looks
   * along X) laid on it, no snap. Null: the pointer meets neither.
   */
  private blockStart(ndc: Vector2): { frame: BlockFrame; snap: number | null; at: Vec3 } | null {
    const ray = this.rayAt(ndc, this.deps.camera());
    const hit = this.geo && pickFace(this.geo, ray, this.index);
    if (this.deps.workplaneShown?.() && this.deps.workplane) {
      const w = this.deps.workplane();
      const p = rayOnWorkplane(w, new Vector3(...ray.origin), new Vector3(...ray.dir), BLOCK_REACH);
      const { origin, q } = workplaneFrame(w);
      const axis = (x: number, y: number, z: number): Vec3 => new Vector3(x, y, z).applyQuaternion(q).toArray() as Vec3;
      const wn = axis(0, 1, 0);
      const far = (x: Vec3): number => Math.hypot(x[0] - ray.origin[0]!, x[1] - ray.origin[1]!, x[2] - ray.origin[2]!);
      // Geometry in front of the workplane takes the press (the Forge's owner (crispy, OT.R112), 2026-11-17: "I want to be able to use the create
      // brush on top of other geometry i made ... a roof ... on top of the room ... with the workplane on. it goes through
      // the geometry"), as the Place tool's seat does (`nearerOfWorkplane`): a face nearer along the ray by more than
      // `BLOCK_SEE_TOLERANCE` -- one lying on the workplane itself keeps the workplane.
      const onSurface = hit && (!p || far(hit.at) < far([p.x, p.y, p.z]) - BLOCK_SEE_TOLERANCE);
      if (!onSurface) {
        if (!p) return null;
        return { frame: { origin: origin.toArray() as Vec3, u: axis(1, 0, 0), n: wn, v: axis(0, 0, 1) }, snap: this.moveSnap(), at: [p.x, p.y, p.z] };
      }
      // A face parallel to the workplane (a room's top on a flat one): the workplane's own frame and grid lifted to it,
      // so what is made there lines up with the grid below, snapping as on the workplane.
      let fn = normalize(faceNormal(hit.object.mesh, hit.face));
      if (dot(fn, ray.dir) > 0) fn = scale(fn, -1);
      if (dot(fn, wn) > 1 - 1e-6) {
        const lift = dot(sub(hit.at, origin.toArray() as Vec3), wn);
        return { frame: { origin: add(origin.toArray() as Vec3, scale(wn, lift)), u: axis(1, 0, 0), n: wn, v: axis(0, 0, 1) }, snap: this.moveSnap(), at: hit.at };
      }
    }
    if (!hit) return null;
    let n = normalize(faceNormal(hit.object.mesh, hit.face));
    if (dot(n, ray.dir) > 0) n = scale(n, -1);
    const ref: Vec3 = Math.abs(n[0]) > 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = normalize(sub(ref, scale(n, dot(ref, n))));
    // Off the workplane: unsnapped -- unless Ctrl asks for the snap.
    return { frame: { origin: hit.at, u, n, v: cross(u, n) }, snap: this.ctrlHeld && this.snapStep > 0 ? this.snapStep : null, at: hit.at };
  }

  /** Where the pointer at `ndc` meets the shape's plane, in its frame [along u, along v] (on the snap's step); null: it does not. */
  private blockPlaneAt(ndc: Vector2): [number, number] | null {
    const b = this.block;
    if (!b) return null;
    const ray = this.rayAt(ndc, this.deps.camera());
    const along = dot(ray.dir, b.frame.n);
    if (Math.abs(along) < 1e-6) return null;
    const t = dot(sub(b.frame.origin, ray.origin), b.frame.n) / along;
    if (!(t > 0)) return null;
    const l = worldToFrame(b.frame, add(ray.origin, scale(ray.dir, t)));
    return [this.blockSnap(l[0]), this.blockSnap(l[2])];
  }

  /** A length on the shape's snap step (none off the workplane). */
  private blockSnap(x: number): number {
    const g = this.block?.snap;
    return g ? Math.round(x / g) * g : x;
  }

  /** The height the pointer at `ndc` pulls: the nearest point of its ray to the normal through the rectangle's middle. */
  private blockHeightAt(ndc: Vector2): number | null {
    const b = this.block;
    if (!b) return null;
    const ray = this.rayAt(ndc, this.deps.camera());
    const c = frameToWorld(b.frame, (b.a[0] + b.b[0]) / 2, 0, (b.a[1] + b.b[1]) / 2);
    const nd = dot(b.frame.n, ray.dir), dd = dot(ray.dir, ray.dir);
    const denom = dd - nd * nd;
    if (denom < 1e-9) return null;                            // looking straight down the normal: no height to read
    const w0 = sub(c, ray.origin);
    const h = (nd * dot(ray.dir, w0) - dd * dot(b.frame.n, w0)) / denom;
    return this.blockSnap(h);
  }

  private blockDown(ndc: Vector2, e: PointerEvent): void {
    if (this.block?.phase === 'height') { this.blockCommit(); return; }
    // Clicked, not dragged: this click sets the far corner (the Forge's owner (crispy, OT.R112), 2026-11-17: "make the create tool also start
    // working when I click down, so that I don't have to do a drag while mouse is down").
    if (this.block?.phase === 'base' && this.block.clicked) { this.block.pointerId = e.pointerId; this.blockBaseDone(); return; }
    const s = this.blockStart(ndc);
    if (!s) {
      this.deps.say(this.deps.workplaneShown?.() ? 'Create: the pointer is off the workplane' : 'Create: press on a surface (or show the workplane)', true);
      return;
    }
    const l = worldToFrame(s.frame, s.at);
    this.drawBlockStart(null);
    this.block = { phase: 'base', frame: s.frame, snap: s.snap, a: [0, 0], b: [0, 0], h: 0, pointerId: e.pointerId };
    const a: [number, number] = [this.blockSnap(l[0]), this.blockSnap(l[2])];
    this.block.a = a;
    this.block.b = [...a];
    try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
    this.drawBlock();
  }

  private blockMove(ndc: Vector2): void {
    const b = this.block;
    if (!b) return;
    if (b.phase === 'base') { const p = this.blockPlaneAt(ndc); if (p) b.b = p; }
    else { const h = this.blockHeightAt(ndc); if (h !== null) b.h = h; }
    this.drawBlock();
    const w = Math.abs(b.b[0] - b.a[0]), d = Math.abs(b.b[1] - b.a[1]);
    const r = (x: number): number => Math.round(x * 100) / 100;
    this.deps.say(b.phase === 'base' ? `Create: ${r(w)} x ${r(d)}` : `Create: ${r(w)} x ${r(d)} x ${r(b.h)} (click or Enter to make it, Esc cancels)`);
  }

  private blockUp(e: PointerEvent): void {
    const b = this.block;
    if (!b) return;
    try { this.deps.input.releasePointerCapture(e.pointerId); } catch { /* already let go */ }
    // A click, not a drag: the first corner set, the rectangle following the pointer until the next click.
    if (!blockMakes('quad', b.a, b.b, 0)) {
      if (!b.clicked) { b.clicked = true; this.deps.say('Create: move to size it, then click to set the far corner (Esc cancels)'); }
      return;
    }
    this.blockBaseDone();
  }

  /** The rectangle set (a drag let go, or the second click): a quad made, else its height pulled next. */
  private blockBaseDone(): void {
    const b = this.block;
    if (!b || b.phase !== 'base' || !blockMakes('quad', b.a, b.b, 0)) return;
    if (this.blockShape === 'quad') { this.blockCommit(); return; }
    b.phase = 'height';
    // Looking along the plane's normal (an orthographic view): no height to pull -- made at once at the last one.
    if (this.cannotPull(b.frame)) { b.h = this.defaultPull(b.snap); this.blockCommit(); this.saidPull(b.h); return; }
    this.deps.say('Create: move to set its height, then click or Enter to make it (Esc cancels)');
  }

  /** Whether the view looks (nearly) along `f`'s normal -- an orthographic view facing the plane: a height cannot be pulled there. */
  private cannotPull(f: BlockFrame): boolean {
    const cam = this.deps.camera();
    const look = cam.getWorldDirection(new Vector3());
    return Math.abs(look.dot(new Vector3(...f.n))) > 0.98;
  }

  /** The height a shape made without a pull takes: the last pulled, else one snap step, else a metre. */
  private defaultPull(snap: number | null): number {
    return this.lastPull ?? (snap && snap > 0 ? snap : this.snapStep > 0 ? this.snapStep : BLOCK_DEFAULT_PULL_ADAPTATION);
  }

  private saidPull(h: number): void {
    const r = Math.round(Math.abs(h) * 100) / 100;
    this.deps.say(`Made ${r} high (${this.lastPull !== null ? 'the last height pulled' : 'one snap step'}): no height to pull in this view -- its handles resize it, or pull one in the perspective view`);
  }

  /**
   * A shape's mesh as Create makes it on this layer: stairs on the Collision layer are their ramp (the disc's stairs
   * collide as ramps; the Forge's owner (crispy, OT.R112), 2026-11-17: "a smooth collision box for it (not jagged)"), every other shape itself.
   */
  private shapeMesh(shape: BlockShape, f: BlockFrame, a: readonly [number, number], b: readonly [number, number], h: number,
    opts: PrimitiveOptions, run: { alongZ: boolean; rev: boolean }, settings: ShapeSettings = this.settingsFor(shape)): EditMesh {
    if (this.collisionOn) {
      const own = this.shapeHull(shape, f, a, b, h, opts, run, this.collisionGround());
      if (own) return own;
    }
    return blockMesh(shape, f, a, b, h, opts, run, settings);
  }

  /**
   * The collision a shape has of its own, not its faces': stairs' the ramp (the disc's stairs collide as ramps; the Forge's owner (crispy, OT.R112),
   * 2026-11-17: "a smooth collision box for it (not jagged)"), a ladder's the box of its footprint with every face a
   * ladder -- climbable, climb flag 2, `ditype` 2 (the Forge's owner (crispy, OT.R112), 2026-11-17: "it should also set bit flag for the ladder";
   * `./hullGeometry` `withCollisionType`, as the disc's ladder faces are) over the `ground` words; a Ramp's its slope
   * walkable however steep; a railing's and a column's their box. Null for the rest: their faces' (floors up, walls else).
   */
  private shapeHull(shape: BlockShape, f: BlockFrame, a: readonly [number, number], b: readonly [number, number], h: number,
    opts: PrimitiveOptions, run: { alongZ: boolean; rev: boolean }, ground: Surface): EditMesh | null {
    // Each face's words set: a floor's where `walk` says it is stood on, a wall's else.
    const worded = (m: EditMesh, walk: (n: Vec3) => boolean): EditMesh => {
      const floor = floorWordsOf(ground), wall = wallWordsOf(ground);
      for (const fc of liveFaces(m)) m.faces[fc]!.surface = [...(walk(faceNormal(m, fc)) ? floor : wall)] as Surface;
      return m;
    };
    // A ramp's slope always walkable however steep (the Forge's owner (crispy, OT.R112), 2026-11-17: "for floors and ramps, always make the ramp
    // area walkable"): stairs' ramp and the Ramp shape -- every face facing up at all a floor.
    if (shape === 'stairs' || shape === 'ramp') return worded(stairsRampMesh(f, a, b, h, opts, run), (n) => n[1] > 1e-3);
    // A railing's or a column's collision its box (the Forge's owner (crispy, OT.R112), 2026-11-17: "for railings collision just create a bounding
    // box around the rail, don't have to do individual poles. you can simplify most collisions"): its top a floor.
    if (shape === 'railing' || shape === 'column') return worded(blockMesh('block', f, a, b, h, opts, run), (n) => n[1] >= FLOOR_NORMAL_Y_MIN);
    if (shape !== 'ladder') return null;
    const m = blockMesh('block', f, a, b, h, opts, run);
    const ladder = withCollisionType(ground, 'climbable', LADDER_CLIMB_FLAG);
    for (const fc of liveFaces(m)) m.faces[fc]!.surface = [...ladder] as Surface;
    return m;
  }

  /** The ground words a made collision starts from: the drawn geometry's commonest floor, else a plain floor. */
  private collisionGround(): Surface {
    const geo = this.drawGeometry;
    return (geo?.collision ? commonGroundSurface(geo.collision) : null) ?? [3, 0, 0, 0, 0];
  }

  /**
   * A drawn object's collision set to `mesh`: its own hull object (`hullOf`, edited: `manual`), made or replaced -- Build
   * takes it over what its faces would make (`applyHullEdits`), and it moves with the object (`followersOf`).
   */
  private setShapeHull(o: GeoObject, mesh: EditMesh): void {
    const geo = this.geo;
    if (!geo) return;
    const hull = this.hullGeo ?? (this.hullGeo = { objects: [], collision: null, ownerNodes: geo.ownerNodes });
    const had = hull.objects.find((h) => h.hullOf === o.id);
    if (had) { Object.assign(had.mesh, mesh); had.manual = true; return; }
    hull.objects.push({ id: `hull:${o.id}`, name: o.name, kind: 'mesh', mesh, hullOf: o.id, manual: true });
  }

  /** A shape's outline as this layer makes it: stairs a ramp and a ladder a box on the Collision layer (`shapeHull`). */
  private outlineParts(shape: BlockShape, f: BlockFrame, a: readonly [number, number], b: readonly [number, number], h: number, run: { alongZ: boolean; rev: boolean },
    settings: ShapeSettings = this.settingsFor(shape)): { points: Vec3[]; rings: number[][] } {
    if (this.collisionOn && (shape === 'ladder' || shape === 'railing' || shape === 'column')) return blockParts('block', f, a, b, h);
    return blockParts(shape, f, a, b, h, settings, run, this.collisionOn && shape === 'stairs');
  }

  /** The shape made, as it is drawn; the tool stays on for the next. */
  private blockCommit(): void {
    const b = this.block;
    const geo = this.geo;
    if (!b || !geo) return;
    const shape = this.blockShape;
    if (!blockMakes(shape, b.a, b.b, b.h)) { this.deps.say('Create: pull it some height first', true); return; }
    if (shape !== 'quad' && Math.abs(b.h) > 1e-3 && !this.cannotPull(b.frame)) this.lastPull = Math.abs(b.h);   // the next shape's, where it cannot pull
    this.blockCancel();
    this.makeShape(shape, b.frame, b.a, b.b, b.h, b.snap, this.settingsFor(shape));
    this.syncBlockHandles();
  }

  /** A shape made on `f` from plan corners `a`, `b`, `h` high, as one edit; the made object selected. Its id, or null. */
  private makeShape(shape: BlockShape, f: BlockFrame, a: readonly [number, number], b: readonly [number, number], h: number, snap: number | null,
    settings: ShapeSettings): string | null {
    const geo = this.geo;
    if (!geo) return null;
    const run = stairsRun(a, b);
    const opts = { textureName: this.textureName, size: this.size, scaleTexel: this.scaleTexel() };
    const mesh = this.shapeMesh(shape, f, a, b, h, opts, run, settings);
    const surface = this.newSolidSurface();
    const label = BLOCK_SHAPES.find((x) => x.shape === shape)?.label ?? 'Box';
    const made = { frame: f, x: [Math.min(a[0], b[0]), Math.max(a[0], b[0])] as [number, number], z: [Math.min(a[1], b[1]), Math.max(a[1], b[1])] as [number, number], y: [Math.min(0, h), Math.max(0, h)] as [number, number], snap, run };
    let id: string | null = null;
    this.edit(`Create ${label.toLowerCase()}`, () => {
      const o = addObject(geo, { name: label, kind: blockKind(shape), mesh, ...(surface ? { solid: surface } : {}) });
      // Stairs or a ladder drawn: their collision the ramp, or the ladder's box -- the object's own hull taken over by it,
      // so it goes where they go (`followersOf`) and with them when they are deleted.
      const hullOwn = this.collisionOn || !o.solid ? null : this.shapeHull(shape, f, a, b, h, opts, run, o.solid);
      if (hullOwn) this.setShapeHull(o, hullOwn);
      this.sel = this.madeSelection([{ o, faces: objectFaces(o) }]);
      this.focus = o.id;
      this.lastBlock = { id: o.id, shape, ...made, textureName: this.textureName, verts: [...o.mesh.verts], settings: { ...settings } };
      id = o.id;
    });
    return id;
  }

  /**
   * The resize handles of the shape Create made last (`lastBlock`): drawn while Create is on and it is selected alone --
   * one at each side's middle (a quad's four edges), its top and its base -- after checking it is as made: moved whole,
   * the frame goes with it; changed any other way (turned, scaled, edited, undone), the handles go.
   */
  private syncBlockHandles(): void {
    const lb = this.lastBlock;
    const o = lb && this.geo?.objects.find((x) => x.id === lb.id);
    let ok = !!(lb && o && this.blockOn && !this.shapeLocked && this.sel.objects.size === 1 && this.sel.objects.has(lb.id));
    if (ok && lb && o) {
      const v = o.mesh.verts;
      if (v.length !== lb.verts.length) ok = false;
      else {
        const d = [v[0]! - lb.verts[0]!, v[1]! - lb.verts[1]!, v[2]! - lb.verts[2]!];
        for (let i = 0; i < v.length && ok; i++) if (Math.abs(v[i]! - lb.verts[i]! - d[i % 3]!) > 1e-4) ok = false;
        if (ok && (d[0] || d[1] || d[2])) { lb.frame = { ...lb.frame, origin: add(lb.frame.origin, d) }; lb.verts = [...v]; }
      }
      if (!ok && (!o || v.length !== lb.verts.length || !this.handleDrag)) this.lastBlock = null;
    }
    if (!ok || !lb) { this.blockHandles.visible = false; this.blockHandleAt = []; return; }
    const ext = this.handleDrag ?? lb;
    const [x0, x1] = ext.x, [y0, y1] = ext.y, [z0, z1] = ext.z;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    const at: { axis: 'x' | 'y' | 'z'; end: 0 | 1; at: Vec3 }[] = [
      { axis: 'x', end: 0, at: frameToWorld(lb.frame, x0, cy, cz) }, { axis: 'x', end: 1, at: frameToWorld(lb.frame, x1, cy, cz) },
      { axis: 'z', end: 0, at: frameToWorld(lb.frame, cx, cy, z0) }, { axis: 'z', end: 1, at: frameToWorld(lb.frame, cx, cy, z1) },
    ];
    if (lb.shape !== 'quad') at.push({ axis: 'y', end: 0, at: frameToWorld(lb.frame, cx, y0, cz) }, { axis: 'y', end: 1, at: frameToWorld(lb.frame, cx, y1, cz) });
    this.blockHandleAt = at;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(at.flatMap((h) => h.at)), 3));
    const old = this.blockHandles.geometry;
    this.blockHandles.geometry = g;
    old.dispose();
    this.blockHandles.visible = true;
  }

  /** A press on a resize handle (within `BLOCK_HANDLE_PICK_PX` of it on screen): its drag begun. */
  private handleDown(ndc: Vector2, e: PointerEvent): boolean {
    const lb = this.lastBlock;
    if (!lb || !this.blockHandles.visible || !this.blockHandleAt.length) return false;
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    let best = -1, bestD = BLOCK_HANDLE_PICK_PX;
    this.blockHandleAt.forEach((h, i) => {
      const s = new Vector3(...h.at).project(cam);
      if (s.z > 1) return;                                     // behind the camera
      const d = Math.hypot(((s.x - ndc.x) * r.width) / 2, ((s.y - ndc.y) * r.height) / 2);
      if (d < bestD) { bestD = d; best = i; }
    });
    if (best < 0) return false;
    const h = this.blockHandleAt[best]!;
    this.handleDrag = { i: best, pointerId: e.pointerId, x: [...lb.x], y: [...lb.y], z: [...lb.z], grab: this.handleAlong(h, ndc) ?? 0 };
    try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
    return true;
  }

  /** How far along handle `h`'s axis (from it) the pointer at `ndc` is: its ray's nearest point to the axis line. */
  private handleAlong(h: { axis: 'x' | 'y' | 'z'; at: Vec3 }, ndc: Vector2): number | null {
    const lb = this.lastBlock;
    if (!lb) return null;
    const dir = h.axis === 'x' ? lb.frame.u : h.axis === 'y' ? lb.frame.n : lb.frame.v;
    const ray = this.rayAt(ndc, this.deps.camera());
    const nd = dot(dir, ray.dir), dd = dot(ray.dir, ray.dir);
    const denom = dd - nd * nd;
    if (denom < 1e-9) return null;
    const w0 = sub(h.at, ray.origin);
    return (nd * dot(ray.dir, w0) - dd * dot(dir, w0)) / denom;
  }

  /** A handle dragged: its side moved along its axis (on the shape's snap step), never past the opposite side. */
  private handleMove(ndc: Vector2): void {
    const hd = this.handleDrag, lb = this.lastBlock;
    if (!hd || !lb) return;
    const h = this.blockHandleAt[hd.i];
    if (!h) return;
    // The handle's place as the drag began, its axis through it.
    const start = { ...h, at: frameToWorld(lb.frame, ...this.handleFrameAt(h, lb)) };
    const s = this.handleAlong(start, ndc);
    if (s === null) return;
    const ext = h.axis === 'x' ? lb.x : h.axis === 'y' ? lb.y : lb.z;
    // The step it was made with, Ctrl flipping it (off when it snapped, the step when it did not).
    const step = (lb.snap !== null) !== this.ctrlHeld ? lb.snap ?? (this.snapStep || null) : null;
    let v = ext[h.end] + (s - hd.grab);
    if (step) v = Math.round(v / step) * step;
    const min = step ?? BLOCK_HANDLE_MIN;
    v = h.end === 0 ? Math.min(v, ext[1] - min) : Math.max(v, ext[0] + min);
    const next: [number, number] = h.end === 0 ? [v, ext[1]] : [ext[0], v];
    if (h.axis === 'x') hd.x = next; else if (h.axis === 'y') hd.y = next; else hd.z = next;
    // The outline as it would stand; the handles with it.
    const f = { ...lb.frame, origin: frameToWorld(lb.frame, 0, hd.y[0], 0) };
    const parts = this.outlineParts(lb.shape, f, [hd.x[0], hd.z[0]], [hd.x[1], hd.z[1]], hd.y[1] - hd.y[0], lb.run, lb.settings);
    this.drawBlockSolid(this.shapeMesh(lb.shape, f, [hd.x[0], hd.z[0]], [hd.x[1], hd.z[1]], hd.y[1] - hd.y[0], { textureName: lb.textureName, size: this.size, scaleTexel: this.scaleTexel() }, lb.run, lb.settings), lb.textureName);
    const pos: number[] = [];
    for (const ring of parts.rings) for (let i = 0; i < ring.length; i++) pos.push(...parts.points[ring[i]!]!, ...parts.points[ring[(i + 1) % ring.length]!]!);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    const old = this.blockPreview.geometry;
    this.blockPreview.geometry = g;
    old.dispose();
    this.blockPreview.visible = true;
    this.syncBlockHandles();
    const r = (x: number): number => Math.round(x * 100) / 100;
    this.deps.say(`Create: ${r(hd.x[1] - hd.x[0])} x ${r(hd.z[1] - hd.z[0])}${lb.shape === 'quad' ? '' : ` x ${r(hd.y[1] - hd.y[0])}`}`);
  }

  /** A handle's frame coordinates in the shape as made (`lastBlock`, before the drag). */
  private handleFrameAt(h: { axis: 'x' | 'y' | 'z'; end: 0 | 1 }, lb: NonNullable<typeof this.lastBlock>): [number, number, number] {
    const cx = (lb.x[0] + lb.x[1]) / 2, cy = (lb.y[0] + lb.y[1]) / 2, cz = (lb.z[0] + lb.z[1]) / 2;
    return h.axis === 'x' ? [lb.x[h.end], cy, cz] : h.axis === 'y' ? [cx, lb.y[h.end], cz] : [cx, cy, lb.z[h.end]];
  }

  /** A handle let go: the shape rebuilt at its new size, one edit (its texture as made). */
  private handleUp(e: PointerEvent): void {
    const hd = this.handleDrag, lb = this.lastBlock;
    this.handleDrag = null;
    try { this.deps.input.releasePointerCapture(e.pointerId); } catch { /* already let go */ }
    this.blockPreview.visible = false;
    this.drawBlockSolid(null);
    if (!hd || !lb) { this.syncBlockHandles(); return; }
    const same = hd.x.every((v, i) => v === lb.x[i]) && hd.y.every((v, i) => v === lb.y[i]) && hd.z.every((v, i) => v === lb.z[i]);
    if (same) { this.syncBlockHandles(); return; }
    const label = BLOCK_SHAPES.find((x) => x.shape === lb.shape)?.label ?? 'Box';
    lb.x = hd.x; lb.y = hd.y; lb.z = hd.z;
    this.rebuildLastBlock(`Resize ${label.toLowerCase()}`);
  }

  /**
   * The shape Create made last rebuilt as it stands (`lastBlock`: its extents and its settings) -- one edit: its mesh, and
   * its own collision with it (stairs' ramp, a ladder's box).
   */
  private rebuildLastBlock(label: string): void {
    const lb = this.lastBlock;
    const o = lb && this.geo?.objects.find((x) => x.id === lb.id);
    if (!lb || !o) { this.syncBlockHandles(); return; }
    const f = { ...lb.frame, origin: frameToWorld(lb.frame, 0, lb.y[0], 0) };
    const opts = { textureName: lb.textureName, size: this.size, scaleTexel: this.scaleTexel() };
    const a: [number, number] = [lb.x[0], lb.z[0]], b: [number, number] = [lb.x[1], lb.z[1]], h = lb.y[1] - lb.y[0];
    const mesh = this.shapeMesh(lb.shape, f, a, b, h, opts, lb.run, lb.settings);
    this.edit(label, () => {
      Object.assign(o.mesh, mesh);
      markReshaped(o);
      // The selection's faces, edges or points named the old mesh's (a cylinder's 18 faces, now 9): the shape's own again,
      // as Create left it -- else the selection drawn reads faces that are gone and the edit never lands.
      if (this.sel.mode !== 'object' && this.sel.objects.has(o.id)) this.sel = this.madeSelection([{ o, faces: objectFaces(o) }]);
      const hullOwn = this.collisionOn || !o.solid ? null : this.shapeHull(lb.shape, f, a, b, h, opts, lb.run, o.solid);
      if (hullOwn) this.setShapeHull(o, hullOwn);
      lb.verts = [...o.mesh.verts];
    });
    this.syncBlockHandles();
  }

  /**
   * The preview's faces (`blockSolid`): `m` triangulated as a fan a face, each corner its uv, wearing texture `name` (the
   * map's own pixels, `blockTexture`), plain grey without one; null hides it.
   */
  private drawBlockSolid(m: EditMesh | null, name: string | null = null): void {
    const old = this.blockSolid.geometry;
    if (!m) { this.blockSolid.visible = false; return; }
    const pos: number[] = [], uv: number[] = [];
    for (const f of liveFaces(m)) {
      const cs = m.faces[f]!.corners;
      // Each face cut into triangles by its outline (`triangulate`, ear by ear) -- a concave face (a Polygon's L) too, which
      // a fan from its first corner would bridge across its notch (the Forge's owner (crispy, OT.R112), 2026-11-17: "a weird face ... that shouldnt
      // be connected").
      for (const [i, j, k] of triangulate(facePoints(m, f))) {
        for (const c of [cs[i]!, cs[j]!, cs[k]!]) {
          const v = m.cVert[c]!;
          pos.push(m.verts[v * 3]!, m.verts[v * 3 + 1]!, m.verts[v * 3 + 2]!);
          uv.push(m.cUv[c * 2]!, m.cUv[c * 2 + 1]!);
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    g.setAttribute('uv', new BufferAttribute(Float32Array.from(uv), 2));
    this.blockSolid.geometry = g;
    old.dispose();
    const mat = this.blockSolid.material as MeshBasicMaterial;
    const tex = this.blockTexture(name);
    if (mat.map !== tex) { mat.map = tex; mat.color.setHex(tex ? 0xffffff : BLOCK_SOLID_PLAIN); mat.needsUpdate = true; }
    this.blockSolid.visible = true;
  }

  /** Texture `name` from the map's own pixels (rows as the world draws them), repeating; kept while it is the one in use. */
  private blockTexture(name: string | null): DataTexture | null {
    if (!name) return null;
    if (this.blockTex?.name === name) return this.blockTex.tex;
    const rgba = this.forMap?.textures[name];
    if (!rgba) return null;
    const tex = new DataTexture(new Uint8Array(rgba.data), rgba.width, rgba.height, RGBAFormat);
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.needsUpdate = true;
    this.blockTex?.tex.dispose();
    this.blockTex = { name, tex };
    return tex;
  }

  /**
   * The start marker at the corner a press at `ndc` would start on (`blockStart`, on the snap's step): a dot, and a cross
   * along the plane's u and v a snap step long (a share of the distance off the workplane). Null, or nothing there: hidden.
   */
  private drawBlockStart(ndc: Vector2 | null): void {
    const s = ndc && !this.block && !this.handleDrag && !this.poly ? this.blockStart(ndc) : null;
    if (!s) { this.blockStartDot.visible = false; this.blockStartCross.visible = false; return; }
    const l = worldToFrame(s.frame, s.at);
    const snapTo = (x: number): number => (s.snap ? Math.round(x / s.snap) * s.snap : x);
    const at = frameToWorld(s.frame, snapTo(l[0]), 0, snapTo(l[2]));
    const cam = this.deps.camera().getWorldPosition(new Vector3());
    const reach = s.snap ?? Math.max(1e-3, cam.distanceTo(new Vector3(...at)) * BLOCK_START_CROSS_SHARE);
    const ends = [add(at, scale(s.frame.u, -reach)), add(at, scale(s.frame.u, reach)), add(at, scale(s.frame.v, -reach)), add(at, scale(s.frame.v, reach))];
    const dot = new BufferGeometry();
    dot.setAttribute('position', new BufferAttribute(Float32Array.from(at), 3));
    const cross = new BufferGeometry();
    cross.setAttribute('position', new BufferAttribute(Float32Array.from(ends.flat()), 3));
    const [od, oc] = [this.blockStartDot.geometry, this.blockStartCross.geometry];
    this.blockStartDot.geometry = dot;
    this.blockStartCross.geometry = cross;
    od.dispose(); oc.dispose();
    this.blockStartDot.visible = true;
    this.blockStartCross.visible = true;
  }

  /** The gizmo shown and one of its handles under `ndc` (the page asks, so Alt there is a copy's drag, not the orbit). */
  gizmoHovered(ndc?: Vector2): boolean {
    if (!this.active || !this.gizmo.object || !this.gizmo.getHelper().visible) return false;
    if (ndc) this.drive.pointerHover({ x: ndc.x, y: ndc.y, button: 0 });
    return this.gizmo.axis !== null;
  }

  /** The selected objects' box in the world (every point of each), for Snap by Bounds; null with nothing selected. */
  private selectionBox(): { from: Vector3; min: Vec3; max: Vec3 } | null {
    if (!this.geo || !this.sel.objects.size) return null;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      for (const v of selectionVerts(this.sel, o)) for (let k = 0; k < 3; k++) {
        const x = o.mesh.verts[v * 3 + k]!;
        if (x < min[k]!) min[k] = x;
        if (x > max[k]!) max[k] = x;
      }
    }
    if (!Number.isFinite(min[0])) return null;
    return { from: this.pivot.position.clone(), min, max };
  }

  /** The Polygon tool's point under `ndc` on its plane, in the plane's frame, on its snap's step; null: the ray misses it. */
  private polyPlaneAt(ndc: Vector2): [number, number] | null {
    const p = this.poly;
    if (!p) return null;
    const ray = this.rayAt(ndc, this.deps.camera());
    const along = dot(ray.dir, p.frame.n);
    if (Math.abs(along) < 1e-6) return null;
    const t = dot(sub(p.frame.origin, ray.origin), p.frame.n) / along;
    if (!(t > 0)) return null;
    const l = worldToFrame(p.frame, add(ray.origin, scale(ray.dir, t)));
    const g = p.snap;
    return g ? [Math.round(l[0] / g) * g, Math.round(l[2] / g) * g] : [l[0], l[2]];
  }

  /** Whether the pointer at `ndc` is on the outline's first point (within `POLY_CLOSE_PX` on screen), a close then. */
  private polyOnFirst(ndc: Vector2): boolean {
    const p = this.poly;
    if (!p || p.pts.length < 3) return false;
    const first = new Vector3(...frameToWorld(p.frame, p.pts[0]![0], 0, p.pts[0]![1])).project(this.deps.camera());
    const r = this.deps.input.getBoundingClientRect();
    return Math.hypot(((first.x - ndc.x) / 2) * r.width, ((first.y - ndc.y) / 2) * r.height) <= POLY_CLOSE_PX;
  }

  /** A click with the Polygon tool: the first point (its plane taken as Create takes one), the next, the close, or the make. */
  private polyDown(n: Vector2): void {
    const p = this.poly;
    if (p?.phase === 'height') { this.polyCommit(); return; }
    if (!p) {
      const s = this.blockStart(n);
      if (!s) { this.deps.say(this.deps.workplaneShown?.() ? 'Polygon: the pointer is off the workplane' : 'Polygon: click on a surface (or show the workplane)', true); return; }
      const l = worldToFrame(s.frame, s.at);
      const g = s.snap;
      const first: [number, number] = g ? [Math.round(l[0] / g) * g, Math.round(l[2] / g) * g] : [l[0], l[2]];
      this.drawBlockStart(null);
      this.poly = { frame: s.frame, snap: s.snap, pts: [first], cursor: first, phase: 'points', h: 0 };
      this.drawPoly();
      this.deps.say('Polygon: click its next point (Backspace takes one back, Esc cancels)');
      return;
    }
    if (this.polyOnFirst(n)) { this.polyClose(); return; }
    const at = this.polyPlaneAt(n);
    if (!at) return;
    const last = p.pts[p.pts.length - 1]!;
    if (Math.abs(at[0] - last[0]) < 1e-6 && Math.abs(at[1] - last[1]) < 1e-6) return;   // the same point again: nothing
    p.pts.push(at);
    p.cursor = at;
    this.drawPoly();
    this.deps.say(`Polygon: ${p.pts.length} points${p.pts.length >= 3 ? ' -- click the first again, or Enter, to close it' : ''}`);
  }

  /** The pointer moved: the outline's next side follows it, or the height follows it once the outline is closed. */
  private polyMove(n: Vector2): void {
    const p = this.poly;
    if (!p) return;
    if (p.phase === 'points') { p.cursor = this.polyOnFirst(n) ? p.pts[0]! : this.polyPlaneAt(n) ?? p.cursor; }
    else {
      const ray = this.rayAt(n, this.deps.camera());
      const cx = p.pts.reduce((t, q) => t + q[0], 0) / p.pts.length, cz = p.pts.reduce((t, q) => t + q[1], 0) / p.pts.length;
      const c = frameToWorld(p.frame, cx, 0, cz);
      const nd = dot(p.frame.n, ray.dir), dd = dot(ray.dir, ray.dir), denom = dd - nd * nd;
      if (denom > 1e-9) {
        const w0 = sub(c, ray.origin);
        const h = (nd * dot(ray.dir, w0) - dd * dot(p.frame.n, w0)) / denom;
        p.h = p.snap ? Math.round(h / p.snap) * p.snap : h;
      }
      const r = (x: number): number => Math.round(x * 100) / 100;
      this.deps.say(`Polygon: ${p.pts.length} sides x ${r(p.h)} high (click or Enter to make it; at no height, a flat face)`);
    }
    this.drawPoly();
  }

  /** The outline closed (three points or more, not crossing itself): its height pulled next. */
  private polyClose(): void {
    const p = this.poly;
    if (!p || p.phase !== 'points') return;
    const pts = cleanOutline(p.pts);
    if (pts.length < 3) { this.deps.say('Polygon: it needs three points at least', true); return; }
    if (outlineCrosses(pts)) { this.deps.say('Polygon: its sides cross -- Backspace takes points back', true); return; }
    p.pts = pts;
    p.phase = 'height';
    p.h = 0;
    if (this.cannotPull(p.frame)) { const h = this.defaultPull(p.snap); p.h = h; this.polyCommit(); this.saidPull(h); return; }
    this.drawPoly();
    this.deps.say('Polygon: move to set its height, then click or Enter to make it (at no height, a flat face; Esc cancels)');
  }

  /** The last point taken back; the first taken back lets the outline go. */
  private polyBack(): void {
    const p = this.poly;
    if (!p) return;
    p.pts.pop();
    if (!p.pts.length) { this.polyCancel(); return; }
    this.drawPoly();
  }

  private polyCancel(): void {
    this.poly = null;
    this.drawPoly();
  }

  /** The shape made: the outline pulled to its height (a prism), or a flat face at none -- one step, selected; the tool stays on. */
  private polyCommit(): void {
    const p = this.poly;
    const geo = this.geo;
    if (!p || !geo || p.phase !== 'height') return;
    if (Math.abs(p.h) > 1e-3 && !this.cannotPull(p.frame)) this.lastPull = Math.abs(p.h);
    const mesh = polygonMesh(p.frame, p.pts, p.h, { textureName: this.textureName, size: this.size, scaleTexel: this.scaleTexel() });
    const surface = this.newSolidSurface();
    const flat = Math.abs(p.h) <= 1e-3;
    this.polyCancel();
    this.edit(flat ? 'Create polygon face' : 'Create polygon', () => {
      const o = addObject(geo, { name: 'Polygon', kind: 'mesh', mesh, ...(surface ? { solid: surface } : {}) });
      this.sel = this.madeSelection([{ o, faces: objectFaces(o) }]);
      this.focus = o.id;
    });
    this.deps.say(`Polygon made${flat ? ' (a flat face)' : ''}: click the next one's first point, or Esc to leave the tool`);
  }

  /** The outline drawn: its sides (and the side to the pointer while points are clicked), then the shape as it would be made. */
  private drawPoly(): void {
    const p = this.poly;
    const old = this.blockPreview.geometry;
    if (!p) { this.blockPreview.visible = false; this.drawBlockSolid(null); return; }
    const pos: number[] = [];
    const at = (q: readonly [number, number], y = 0): Vec3 => frameToWorld(p.frame, q[0], y, q[1]);
    if (p.phase === 'points') {
      const chain = p.cursor ? [...p.pts, p.cursor] : p.pts;
      for (let i = 0; i + 1 < chain.length; i++) pos.push(...at(chain[i]!), ...at(chain[i + 1]!));
      // Its corners marked: a small cross at each.
      const k = (p.snap ?? 1) * 0.25;
      for (const q of p.pts) { pos.push(...at([q[0] - k, q[1]]), ...at([q[0] + k, q[1]]), ...at([q[0], q[1] - k]), ...at([q[0], q[1] + k])); }
      this.drawBlockSolid(null);
    } else {
      const mesh = polygonMesh(p.frame, p.pts, p.h, { textureName: this.textureName, size: this.size, scaleTexel: this.scaleTexel() });
      for (const f of liveFaces(mesh)) { const cs = facePoints(mesh, f); for (let i = 0; i < cs.length; i++) pos.push(...cs[i]!, ...cs[(i + 1) % cs.length]!); }
      this.drawBlockSolid(mesh, this.textureName);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    this.blockPreview.geometry = g;
    old.dispose();
    this.blockPreview.visible = true;
  }

  private blockCancel(): void {
    this.block = null;
    this.drawBlock();
  }

  /** The shape being made, drawn as its edges over everything: the flat rectangle while dragged, the shape while pulled. */
  private drawBlock(): void {
    const b = this.block;
    const old = this.blockPreview.geometry;
    if (!b) { this.blockPreview.visible = false; this.drawBlockSolid(null); return; }
    const pulled = b.phase === 'height' && Math.abs(b.h) > 1e-6;
    const hovered = this.hoverShape === 'polygon' ? null : this.hoverShape;
    const shown = pulled ? hovered ?? this.blockShape : 'quad';   // the menu's hovered shape previewed
    const parts = this.outlineParts(shown, b.frame, b.a, b.b, pulled ? b.h : 0, stairsRun(b.a, b.b));
    this.drawBlockSolid(blockMakes('quad', b.a, b.b, 0)
      ? this.shapeMesh(shown, b.frame, b.a, b.b, pulled ? b.h : 0, { textureName: this.textureName, size: this.size, scaleTexel: this.scaleTexel() }, stairsRun(b.a, b.b)) : null, this.textureName);
    const pos: number[] = [];
    for (const ring of parts.rings) for (let i = 0; i < ring.length; i++) pos.push(...parts.points[ring[i]!]!, ...parts.points[ring[(i + 1) % ring.length]!]!);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
    this.blockPreview.geometry = g;
    old.dispose();
    this.blockPreview.visible = true;
  }

  /**
   * The surface a new shape is solid on: the map's commonest floor words (a disc map's), else -- a custom map, whose read
   * hull is empty (the Forge's owner (crispy, OT.R112), 2026-11-15: "add a cube, then go to collision mode, the cube collision is not there") -- the
   * commonest of its solid objects' (its floor plane's), else the blank floor's own placeholder. Never none: a shape made
   * on the Geometry layer always has collision, on every map. On the Collision layer a new shape takes its words from
   * its facing (`wordsOf`), as before.
   */
  private newSolidSurface(): Surface | null {
    if (this.collisionOn) return null;
    const geo = this.drawGeometry;
    const read = geo?.collision ? commonGroundSurface(geo.collision) : null;
    if (read) return read;
    const tally = new Map<string, { s: Surface; n: number }>();
    for (const o of geo?.objects ?? []) {
      if (!o.solid) continue;
      const k = o.solid.join(','), e = tally.get(k);
      if (e) e.n++; else tally.set(k, { s: o.solid, n: 1 });
    }
    let best: { s: Surface; n: number } | null = null;
    for (const e of tally.values()) if (!best || e.n > best.n) best = e;
    return best ? [...best.s] as Surface : [...DEFAULT_FLOOR_SURFACE_ADAPTATION] as Surface;
  }

  /**
   * The sampler's click (a level editor's eyedropper, the Sample mode or a Shift+click while painting): what the face under `n` has -- its texture (and its look, which Apply lays), or on the Collision
   * layer its collision type and climb flag -- as the active one. Whether it took one.
   */
  private sampleAt(n: Vector2): boolean {
    if (this.sculptOn) return false;                                // the Displacement layer has no Sample
    if (this.vertexOn) return this.sampleVertex(n);
    const hit = this.geo && pickFace(this.geo, this.rayAt(n, this.deps.camera()), this.index);
    if (!hit) { this.deps.say('Sample: no face there', true); return false; }
    if (this.collisionOn) {
      const words = wordsOf(hit.object, null)(hit.face);
      this.sampleProperty(words);
      this.paintUi();
      this.deps.say(`Sampled ${this.propWords(words)}`);
      return true;
    }
    const look = sampleFace(hit.object.mesh, hit.face, this.size);
    const name = look?.style.textureName;
    if (!look || !name) { this.deps.say('Sample: that face has no texture', true); return false; }
    if (!this.forMap?.textures[name]) { this.deps.say(`Sample: ${name} is not in this map's textures`, true); return false; }
    this.setTexture(name);
    this.sampled = look;
    this.deps.say(`Sampled ${name}`);
    return true;
  }

  /**
   * The texture Apply and a new shape lay: `name`, a key of the map's textures (the page lends one read off another map
   * into them first, `textureMap`), or null for none. A texture chosen by hand drops the last sample's look.
   */
  setTexture(name: string | null): void {
    this.textureName = name && this.forMap?.textures[name] ? name : null;
    this.sampled = null;
    this.drawTextureButton();
    this.drawApplyWhat();                                      // Apply names the texture it lays
    if (this.blendMeshTexName) this.blendMeshTexName.textContent = this.textureName ?? 'Faces\u2019 own';
  }

  /**
   * A Textures tile dropped on the viewport at `n` (NDC; the Forge's owner (crispy, OT.R112), 2026-11-16: "allow drag and drop of textures onto
   * geometry faces/objects. This would be the same as we applied the texture"): `name` becomes the texture and is laid as
   * Apply lays it (kept where the old one lay) on what the drop lands on -- the selection, dropped on a selected face or
   * object; else the face under the pointer in Face mode, its whole object in any other. Not on the Collision layer.
   * `whole` (an Object-mode drop; the Forge's owner (crispy, OT.R112), 2026-11-16: "in object mode ... it should only apply to the whole object
   * geometry and not per face/edge/point"): every face of the object under the pointer, the selection aside -- the
   * base's geometry opened first where Geometry mode has not opened it yet.
   */
  dropTexture(n: Vector2, name: string, whole = false): boolean {
    if (whole && !this.openBase()) { this.deps.say('Textures are laid on a map\'s geometry', true); return false; }
    if (!this.geo || this.collisionOn) { this.deps.say('A texture is dropped on the Geometry layer\'s faces', true); return false; }
    const hit = pickFace(this.geo, this.rayAt(n, this.deps.camera()), this.index);
    if (!hit) { this.deps.say('Drop the texture on a face', true); return false; }
    this.setTexture(name);
    const o = hit.object;
    const perFace = this.sel.mode === 'face' && !whole;
    const onSelection = !whole && (perFace ? !!this.sel.items.get(o.id)?.has(hit.face) : this.sel.objects.has(o.id));
    const sets = onSelection ? this.selectedFaceSets() : [{ o, faces: perFace ? [hit.face] : [...objectFaces(o)] }];
    const scaleTexel = this.scaleTexel();
    this.edit('Texture faces', () => {
      for (const s of sets) applyTexture(s.o.mesh, s.faces, name, this.size, { align: 'keep', scaleTexel });
      return true;
    });
    const n2 = sets.reduce((k, s) => k + s.faces.length, 0);
    this.deps.say(`${name} on ${n2} face${n2 === 1 ? '' : 's'}${onSelection ? ' (the selection)' : perFace ? '' : ` (${o.name})`}`);
    return true;
  }

  /** The base's geometry opened (as entering the mode opens it) where it is not yet: its map, or null with none. */
  openBase(): LoadedMap | null {
    const map = this.deps.map();
    if (map && map !== this.forMap) this.open(map);
    return map;
  }

  /** The texture Apply lays now (a key of the map's textures), or null. */
  currentTexture(): string | null { return this.textureName; }

  /** The map whose textures the geometry draws with (a texture lent from another map goes into its tables), or null. */
  textureMap(): LoadedMap | null { return this.forMap; }

  /** The Texture button as the texture stands: its swatch (the texture drawn small) and its name. */
  private drawTextureButton(): void {
    const name = this.textureName;
    this.textureLabel.textContent = name ?? 'No texture';
    this.textureBtn.title = `${name ? `Texture: ${name}` : 'No texture'} -- click to choose one from the asset browser's Textures`;
    this.drawSwatch(this.textureSwatch, name);
    const pic = this.textureTabPic;
    if (pic) {
      this.drawSwatch(pic, name);
      const none = pic.hidden;
      pic.hidden = false;                                      // always there: an empty square with no texture
      pic.classList.toggle('is-empty', none);
      const tab = this.toolBar?.tabOf('texture');
      if (tab) tab.setAttribute('aria-description', name ? `Active texture: ${name}` : 'No active texture');
    }
  }

  /** `name`'s texture drawn small on `canvas` (hidden where the map has no such texture, or with none). */
  drawSwatch(canvas: HTMLCanvasElement, name: string | null): void {
    const rgba = name ? this.forMap?.textures[name] : undefined;
    canvas.hidden = !rgba;
    const c = canvas.getContext('2d');
    if (!c) return;
    c.clearRect(0, 0, canvas.width, canvas.height);
    if (!rgba) return;
    const full = this.deps.doc.createElement('canvas');
    full.width = rgba.width; full.height = rgba.height;
    full.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba.data), rgba.width, rgba.height), 0, 0);
    c.imageSmoothingEnabled = true;
    // Its rows turned over, as the world draws it (the decoder's row 0 is GL's V = 0, the image's foot: `@s2u/gs` `decode`).
    c.setTransform(1, 0, 0, -1, 0, canvas.height);
    c.drawImage(full, 0, 0, canvas.width, canvas.height);
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** The asset browser's Textures opened at `anchor`: a texture clicked there is laid on the selected faces (`pickTexture`). */
  browseTextures(anchor: HTMLElement): void { this.deps.browseTextures?.(anchor); }

  /** The last sample's look, while the texture list still shows its texture (a texture picked by hand drops it). */
  private sampled: FaceLook | null = null;

  /**
   * Quick texture apply (the Forge's owner (crispy, OT.R112), 2026-12-06: "Add shift+t as a quick texture apply on the selected faces. This allows us
   * to apply textures in any tool"): the active texture laid on the selection as the Texture tool's Apply lays it, whatever
   * tool is on; one undo step. The agent's `geometry.texture` does the same. On the Surface/Collision layer, or in the Vertex
   * Paint tool, that layer's or tool's Apply instead (2026-12-08).
   */
  quickTexture(): void {
    const key = keyLabel('geo.applyTexture') || 'Apply texture';
    if (!this.geo) return;
    // The mode's own Apply (the Forge's owner, 2026-12-08: "shift + t should not just work only for texture ... it should just be the shortcut for
    // the apply button/tool in the mode. for vertex paint it should apply the current active color/alpha, in surface/collision mode it should
    // apply the active surface type"): the Surface/Collision layer's surface, the Vertex Paint tool's colour or alpha, else
    // the active texture, whatever tool is on.
    if (this.collisionOn) { this.applyCollisionType(); return; }
    if (this.vertexOn) { this.vertexApply(); return; }
    const name = this.textureName;
    if (!name) { this.deps.say(`${key}: choose a texture first (the Texture tool, or the asset browser's Textures)`, true); return; }
    const sets = this.selectedFaceSets();
    if (!sets.length) { this.deps.say(`${key}: select faces or objects first`, true); return; }
    this.texturing('apply');
    const n = sets.reduce((k, s) => k + s.faces.length, 0);
    this.deps.say(`${name} on ${n} face${n === 1 ? '' : 's'}`);
  }

  private texturing(_how: 'apply'): void {
    const scaleTexel = this.scaleTexel();
    const look = this.sampled && this.sampled.style.textureName === this.textureName ? this.sampled : null;
    this.edit('Texture faces', () => this.forFaces((m, faces) => {
      if (look) pasteLook(m, faces, look, this.size, scaleTexel);
      else applyTexture(m, faces, this.textureName, this.size, { align: 'keep', scaleTexel });
    }));
  }

  /* ---------- the Inspector's Texture State and Modify Texture (a level editor 2's face edit) ---------- */

  /**
   * The selected faces' Texture State (the Forge's owner (crispy, OT.R112), 2026-11-17: texturing as a level editor does it: Align,
   * Scale, Shift, Rotate, Fit, Justify; a browser adaptation): what they share, null where they differ; null off the
   * Texture layer or with nothing selected. The Inspector reads it whenever the selection or the geometry changes.
   */
  textureStateNow(): TextureStateView | null {
    if (!this.active || !this.textureOn) return null;
    const sets = this.selectedFaceSets();
    if (!sets.length) return null;
    const scaleTexel = this.scaleTexel();
    const parts = sets.map(({ o, faces }) => textureState(o.mesh, faces, this.size, scaleTexel));
    const pick = (k: keyof Omit<TextureState, 'count'>): number | null => {
      const v = parts[0]![k];
      return v !== null && parts.every((x) => x[k] !== null && Math.abs(x[k]! - v) < 1e-3) ? v : null;
    };
    // The texture they wear (one shared, else null): its size in texels and its natural size (`naturalScale`).
    const names = new Set(sets.flatMap(({ o, faces }) => faces.flatMap((f) => { const face = o.mesh.faces[f]; return face ? [o.mesh.styles[face.style]!.style.textureName || null] : []; })));
    const name = names.size === 1 ? [...names][0]! : null;
    const size = name ? this.size(name) : null;
    // The detail pass's words over the faces whose texture binds one.
    const records = this.forMap?.detail ?? {};
    let faces = 0, on: boolean | null | undefined, range: number | null | undefined;
    for (const { o, faces: fs } of sets) for (const f of fs) {
      const face = o.mesh.faces[f];
      const style = face && o.mesh.styles[face.style]!.style;
      const record = style?.textureName ? records[style.textureName] : undefined;
      if (!style || !record) continue;
      faces++;
      const fOn = style.detailOn !== false, fRange = style.detailRange ?? record.range;
      on = on === undefined ? fOn : on === fOn ? on : null;
      range = range === undefined ? fRange : range !== null && Math.abs(range - fRange) < 1e-6 ? range : null;
    }
    return {
      count: parts.reduce((n, x) => n + x.count, 0), scaleU: pick('scaleU'), scaleV: pick('scaleV'), shiftU: pick('shiftU'), shiftV: pick('shiftV'), rotate: pick('rotate'),
      texture: name, textureMixed: names.size > 1, texSize: size ? [size[0], size[1]] : null, natural: name ? this.naturalScale(name) : null, metresPerUnit: this.forMap?.metersPerUnit ?? 0.1,
      detail: { faces, on: on ?? null, range: range ?? null },
    };
  }

  /** Each texture's natural size off the map's own faces (`textureTexelScales`), read once a map; null until asked. */
  private naturalScales: Map<string, number> | null = null;
  /** A texture's natural size, world units a texel: as the map's makers laid it, else the map's median (`scaleTexel`). */
  naturalScale(name: string | null): number {
    if (!this.naturalScales) {
      const world = this.geo?.objects.find((o) => o.kind === 'world');
      this.naturalScales = world ? textureTexelScales(this.geo?.original ?? world.mesh, this.size) : new Map();
    }
    return (name && this.naturalScales.get(name.toLowerCase())) || this.scaleTexel();
  }

  /** Reset (a level editor's): the selected faces world-aligned at their texture's natural size, shift and rotation zeroed. */
  resetTexture(): void {
    this.edit('Reset texture', () => this.forFaces((m, faces) => resetMapping(m, faces, this.size, (n) => this.naturalScale(n))));
  }

  /**
   * The Edit menu's face selections (the Forge's owner (crispy, OT.R112), 2026-11-17; the standard "select similar" of modelling tools): the
   * faces that lie in the plane of a selected face (coplanar), that wear a selected face's texture, or that face up
   * (floors), sideways (walls) or down (ceilings) -- coplanar and same texture over every visible object, by facing over
   * the selected objects (every visible object with none selected). Face selection after; the count said.
   */
  selectSimilar(how: 'coplanar' | 'texture' | 'floors' | 'walls' | 'ceilings'): void {
    if (!this.geo || !this.active) return;
    const visible = this.geo.objects.filter((o) => !this.isHidden(o));
    const seeds = this.selectedFaceSets();
    let pool = visible;
    if (how === 'floors' || how === 'walls' || how === 'ceilings') { if (seeds.length) pool = seeds.map((x) => x.o); }
    else if (!seeds.length) { this.deps.say('Select a face first', true); return; }
    const planes = seeds.flatMap(({ o, faces }) => faces.map((f) => { const n = faceNormal(o.mesh, f); return { n, d: dot(n, facePoints(o.mesh, f)[0]!) }; }));
    const textures = new Set(seeds.flatMap(({ o, faces }) => faces.map((f) => (o.mesh.styles[o.mesh.faces[f]!.style]!.style.textureName ?? '').toLowerCase())));
    const take = (o: GeoObject, f: number): boolean => {
      const n = faceNormal(o.mesh, f);
      if (how === 'floors') return n[1] >= FACING_UP_MIN;
      if (how === 'ceilings') return n[1] <= -FACING_UP_MIN;
      if (how === 'walls') return Math.abs(n[1]) < FACING_UP_MIN;
      if (how === 'texture') return textures.has((o.mesh.styles[o.mesh.faces[f]!.style]!.style.textureName ?? '').toLowerCase());
      const p = facePoints(o.mesh, f)[0]!;
      return planes.some((q) => dot(q.n, n) > COPLANAR_DOT && Math.abs(dot(q.n, p) - q.d) < COPLANAR_DIST);
    };
    const sel = emptySelection('face');
    let n = 0;
    for (const o of pool) {
      const faces = objectFaces(o).filter((f) => take(o, f));
      if (!faces.length) continue;
      sel.objects.add(o.id);
      sel.items.set(o.id, new Set(faces));
      n += faces.length;
    }
    if (!n) { this.deps.say('No faces match', true); return; }
    this.sel = sel;
    this.drawSelection();
    this.deps.say(`${n} face${n === 1 ? '' : 's'} selected`);
  }

  /**
   * A texture tile hovered in the asset browser (try before you apply, as modelling tools preview a material): `name`
   * shown on the selected faces, their mapping kept, no edit; null puts them back as they were.
   */
  previewTextureName(name: string | null): void {
    if (name === null) {
      if (!this.hoverPreview) return;
      this.restoreFaces(this.hoverPreview);
      this.hoverPreview = null;
      this.redraw();
      return;
    }
    if (!this.active || !this.textureOn || this.texturePreview) return;
    const sets = this.selectedFaceSets();
    if (!sets.length) return;
    if (this.hoverPreview) this.restoreFaces(this.hoverPreview); else this.hoverPreview = this.snapshotFaces(sets);
    const scaleTexel = this.scaleTexel();
    for (const { o, faces } of sets) applyTexture(o.mesh, faces, name, this.size, { align: 'keep', scaleTexel });
    this.redraw();
  }
  private hoverPreview: FaceSnapshot[] | null = null;

  /** How many faces of the map's world wear each texture, by lowercase name (the asset browser's sort by use). */
  textureUses(): Map<string, number> {
    const out = new Map<string, number>();
    const seen = new Set<EditMesh>();
    for (const o of this.geo?.objects ?? []) {
      if (seen.has(o.mesh)) continue;
      seen.add(o.mesh);
      for (const f of liveFaces(o.mesh)) {
        const name = o.mesh.styles[o.mesh.faces[f]!.style]!.style.textureName;
        if (name) out.set(name.toLowerCase(), (out.get(name.toLowerCase()) ?? 0) + 1);
      }
    }
    return out;
  }

  /** Each face of `sets` as it is: its draw style, its mapping (or none) and its corners' UVs by place, to put back. */
  private snapshotFaces(sets: { o: GeoObject; faces: number[] }[]): FaceSnapshot[] {
    return sets.flatMap(({ o, faces }) => faces.flatMap((f) => {
      const face = o.mesh.faces[f];
      if (!face) return [];
      const mp = face.mapping;
      return [{ m: o.mesh, f, style: face.style, mapping: mp ? { ...mp, u: [...mp.u] as Vec3, v: [...mp.v] as Vec3 } : undefined,
        uvs: face.corners.map((c) => [o.mesh.cUv[c * 2]!, o.mesh.cUv[c * 2 + 1]!] as [number, number]), styles: o.mesh.styles.length }];
    }));
  }
  private restoreFaces(snap: readonly FaceSnapshot[]): void {
    for (const { m, f, style, mapping, uvs } of snap) {
      const face = m.faces[f];
      if (!face) continue;
      face.style = style;
      if (mapping) face.mapping = { ...mapping, u: [...mapping.u] as Vec3, v: [...mapping.v] as Vec3 }; else delete face.mapping;
      face.corners.forEach((c, k) => { const uv = uvs[k]; if (uv) { m.cUv[c * 2] = uv[0]; m.cUv[c * 2 + 1] = uv[1]; } });
    }
    // The draw styles the preview made and no face now wears (a scrubbed distance makes one a value): dropped.
    const before = new Map<EditMesh, number>();
    for (const { m, styles } of snap) before.set(m, Math.min(before.get(m) ?? Infinity, styles));
    for (const [m, n] of before) {
      let worn = -1;
      for (const f of liveFaces(m)) worn = Math.max(worn, m.faces[f]!.style);
      if (m.styles.length > n) m.styles.length = Math.max(n, worn + 1);
    }
  }

  /** The step the Shift buttons move a texture by (the grid's, world units) and Rotate turns it by (the turn snap's, degrees). */
  textureSteps(): { shift: number; rotate: number } {
    return { shift: this.snapStep > 0 ? this.snapStep : 1 / (this.forMap?.metersPerUnit ?? 1), rotate: this.turnStep > 0 ? (this.turnStep * 180) / Math.PI : 15 };
  }

  /** The selected faces' mappings changed (`MappingChange`): one edit, their UVs rewritten; `label` its undo step's name. */
  modifyTexture(change: MappingChange, label = 'Modify texture'): void {
    this.previewTexture(null);                                 // a field's live drag let go first: the edit starts from as it was
    const scaleTexel = this.scaleTexel();
    this.edit(label, () => this.forFaces((m, faces) => adjustMapping(m, faces, change, this.size, scaleTexel)));
  }

  /**
   * A Texture State field dragged, shown live (the Forge's owner (crispy, OT.R112), 2026-11-17: "Live preview while scrubbing"; a browser
   * adaptation, as the Transform rows' `previewObjectTransform`): `change` (an absolute value: scale, shift or rotation
   * set) laid on the selected faces with no edit made, the world redrawn at most every `TEXTURE_PREVIEW_MS`; null puts
   * every face back as it was -- its mapping and its UVs -- for Escape, or just before the release's one edit
   * (`modifyTexture`). The history is untouched: its last step holds the faces as they were before the drag.
   */
  previewTexture(change: MappingChange | null): void {
    const scaleTexel = this.scaleTexel();
    this.previewFaces(change && ((m, faces) => adjustMapping(m, faces, change, this.size, scaleTexel)));
  }

  /**
   * The selected faces' detail pass set (`DetailChange`, `./texturing` `setDetail`): one edit; faces sharing a draw with
   * others are split into their own, as retexturing does.
   */
  setTextureDetail(change: DetailChange, label = 'Detail texture'): void {
    this.previewFaces(null);
    this.edit(label, () => this.forFaces((m, faces) => setDetail(m, faces, change)));
  }

  /** The detail distance field dragged, shown live as `previewTexture` shows a mapping field; null puts the faces back. */
  previewDetail(change: DetailChange | null): void {
    this.previewFaces(change && ((m, faces) => setDetail(m, faces, change)));
  }

  /** A Texture State field's live drag: `apply` laid on the selected faces from as the drag found them, no edit; null ends it. */
  private previewFaces(apply: ((m: EditMesh, faces: number[]) => void) | null): void {
    const was = this.texturePreview;
    if (apply === null) {
      if (!was) return;
      this.texturePreview = null;
      if (this.texturePreviewTimer) { clearTimeout(this.texturePreviewTimer); this.texturePreviewTimer = null; }
      this.restoreFaces(was);
      this.redraw();
      return;
    }
    const sets = this.selectedFaceSets();
    if (!sets.length) return;
    // From the faces as the drag found them each time, so a relative change (a turn) is the drag's whole, not summed.
    if (was) this.restoreFaces(was); else this.texturePreview = this.snapshotFaces(sets);
    for (const { o, faces } of sets) apply(o.mesh, faces);
    // The world drawn again no more often than the preview's step: a big map's draws take a while to rebuild.
    const wait = TEXTURE_PREVIEW_MS - (performance.now() - this.texturePreviewAt);
    if (this.texturePreviewTimer) return;
    const run = (): void => { this.texturePreviewTimer = null; if (!this.texturePreview) return; this.texturePreviewAt = performance.now(); this.redraw(); };
    if (wait <= 0) run(); else this.texturePreviewTimer = setTimeout(run, wait);
  }
  /** The faces as a Texture State field's drag found them (`previewTexture`); null with none going on. */
  private texturePreview: FaceSnapshot[] | null = null;
  private texturePreviewTimer: ReturnType<typeof setTimeout> | null = null;
  private texturePreviewAt = 0;

  /** a level editor's Align: to the world (the nearest axis plane), to the face's own plane, or to the view (upright as you look). */
  alignTexture(how: 'world' | 'face' | 'view'): void {
    const scaleTexel = this.scaleTexel();
    const cam = this.deps.camera();
    cam.updateMatrixWorld();
    const right = new Vector3().setFromMatrixColumn(cam.matrixWorld, 0), up = new Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    this.edit(`Align texture to ${how}`, () => this.forFaces((m, faces) => {
      if (how === 'view') alignToView(m, faces, right.toArray(), up.toArray(), this.size, scaleTexel);
      else align(m, faces, how, this.size, scaleTexel);
    }));
  }

  /** a level editor's Fit (`repeat` X by Y across) and Justify; `together` is "Treat as one": the selected faces one surface. */
  justifyTexture(how: Justify, together: boolean, repeat: readonly [number, number] = [1, 1]): void {
    const scaleTexel = this.scaleTexel();
    this.edit(how === 'fit' ? 'Fit texture' : `Justify texture ${how}`, () => this.forFaces((m, faces) => justify(m, faces, how, this.size, scaleTexel, { repeat, together })));
  }

  /* ---------- the UV Editor (`../panels/uvEditor`) ---------- */

  /**
   * What the UV Editor draws (the Forge's owner (OT.R112), 2026-12-01: a mini 2D UV editor, as a level editor's fast texture tool; a browser
   * adaptation): the selected faces' uvs, a polygon a face, and the texture they wear (one shared, else null, `mixed`
   * saying whether they differ). Null with no geometry open or nothing selected.
   */
  uvView(): UvEditorView | null {
    if (!this.active) return null;
    const sets = this.selectedFaceSets();
    if (!sets.length) return null;
    const polys: [number, number][][] = [];
    const names = new Set<string | null>();
    for (const { o, faces } of sets) for (const f of faces) {
      const face = o.mesh.faces[f];
      if (!face) continue;
      names.add(o.mesh.styles[face.style]?.style.textureName || null);
      polys.push(faceUvs(o.mesh, f));
    }
    const texture = names.size === 1 ? [...names][0]! : null;
    return { polys, texture, mixed: names.size > 1, size: texture ? this.size(texture) : null };
  }

  /** A texture's decoded texels (row 0 at v = 0), for the UV Editor's picture; null where the map has none. */
  textureRgba(name: string | null): { width: number; height: number; data: Uint8Array } | null {
    const t = name ? this.forMap?.textures[name] : undefined;
    return t ? { width: t.width, height: t.height, data: new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.length) } : null;
  }

  /** The selected faces fitted into `rect` (`[u0, v0, u1, v1]`, the texture's 0..1): one edit. */
  fitUvRect(rect: readonly [number, number, number, number], together: boolean): void {
    this.previewFaces(null);
    const scaleTexel = this.scaleTexel();
    this.edit('Fit texture to rectangle', () => this.forFaces((m, faces) => fitToRect(m, faces, this.size, scaleTexel, rect, together)));
  }

  /** `fitUvRect` shown live while the rectangle is dragged, no edit; null puts the faces back. */
  previewUvRect(rect: readonly [number, number, number, number] | null, together = true): void {
    const scaleTexel = this.scaleTexel();
    this.previewFaces(rect && ((m, faces) => fitToRect(m, faces, this.size, scaleTexel, rect, together)));
  }

  /** The selected faces slid across the texture by `du`, `dv` (its 0..1): one edit. */
  moveUv(du: number, dv: number): void {
    this.previewFaces(null);
    if (!du && !dv) return;
    const scaleTexel = this.scaleTexel();
    this.edit('Move texture', () => this.forFaces((m, faces) => moveUvs(m, faces, this.size, scaleTexel, du, dv)));
  }

  /**
   * The selected faces' uvs through the 2D transform `uv' = A uv + t` (`./texturing` `transformUvs`; the UV Editor's scale
   * and turn): one edit, `label` its undo step's name.
   */
  transformUv(A: readonly [number, number, number, number], t: readonly [number, number], label: string): void {
    this.previewFaces(null);
    const scaleTexel = this.scaleTexel();
    this.edit(label, () => this.forFaces((m, faces) => transformUvs(m, faces, this.size, scaleTexel, A, t)));
  }

  /** `transformUv` shown live while a handle is dragged, no edit; null puts the faces back. */
  previewTransformUv(x: { A: readonly [number, number, number, number]; t: readonly [number, number] } | null): void {
    const scaleTexel = this.scaleTexel();
    this.previewFaces(x && ((m, faces) => transformUvs(m, faces, this.size, scaleTexel, x.A, x.t)));
  }

  /** `moveUv` shown live while the faces are dragged, no edit; null puts them back. */
  previewMoveUv(delta: readonly [number, number] | null): void {
    const scaleTexel = this.scaleTexel();
    this.previewFaces(delta && ((m, faces) => moveUvs(m, faces, this.size, scaleTexel, delta[0], delta[1])));
  }

  /* ---------- the gizmo ---------- */

  private onDragging(on: boolean): void {
    if (on) {
      this.pivot.updateMatrixWorld(true);
      this.dragStart = this.pivot.matrixWorld.clone();
      this.dragBounds = this.selectionBox();
      this.applyDragSnaps();
      this.dragLift = this.lowestLift();
      if (this.dragExtrude) this.beginDragExtrude();
      // The live vertices first: building the view (the first edit) redraws the selection, which the preview then joins.
      this.startLive();
      this.startPreview();
      return;
    }
    const start = this.dragStart;
    this.dragStart = null;
    this.dragLift = null;
    this.dragBounds = null;
    this.endPreview();
    if (!start || !this.geo) return;
    this.pivot.updateMatrixWorld(true);
    const delta = this.pivot.matrixWorld.clone().multiply(start.clone().invert());
    const mat = delta.elements;
    const copy = this.dragCopy;
    this.dragCopy = false;
    this.dragExtrude = false;
    const extruding = this.extruding;
    this.extruding = null;
    if (delta.equals(new Matrix4())) {
      this.endLive(true);
      // A Shift-drag let go where it began: no extrude (its faces of no depth taken back), the selection as it was.
      if (extruding) { this.geo.objects.splice(0, this.geo.objects.length, ...extruding.objects); this.sel = extruding.sel; this.redraw(); }
      this.drawSelection();
      return;
    }                                                          // no move: the preview goes
    // PR #5 D2 (ours): an object drag that mirrors (a scale through zero) is taken back, the pivot where it began.
    const mirrored = this.sel.mode === 'object' ? mirroringRefusal(mat) : null;
    if (mirrored) {
      this.endLive(true);
      this.pivot.matrix.copy(start).decompose(this.pivot.position, this.pivot.quaternion, this.pivot.scale);
      this.pivot.updateMatrixWorld(true);
      this.drawSelection();
      this.deps.say(mirrored, true);
      return;
    }
    this.endLive(false);
    if (this.sel.mode === 'object') { this.transformObjects(mat, copy); return; }
    if (copy && this.sel.mode === 'face') { this.copyFacesBy(mat); return; }
    // Bug 5: a move with the grid snap on puts each moved point on the grid, along the axes it moved (a level editor snaps vertices),
    // not just the selection's centre by a whole step.
    const step = this.gizmo.mode === 'translate' && this.snapBy === 'bounds' ? this.moveSnap() : null;
    const pure = [0, 1, 2, 4, 5, 6, 8, 9, 10].every((i, j) => Math.abs(mat[i]! - (j % 4 === 0 ? 1 : 0)) < 1e-9);
    const axes = [0, 1, 2].map((k) => Math.abs(mat[12 + k]!) > 1e-9);
    this.edit(extruding ? 'Extrude' : `Transform ${modeWord(this.sel.mode, 2)}`, () => {
      for (const id of this.sel.objects) {
        const o = this.objectById(id);
        if (!o) continue;
        const vs = selectionVerts(this.sel, o);
        transformVerts(o.mesh, vs, mat, { textureLock: true, size: this.size });
        if (step && pure) snapVerts(o.mesh, vs, step, axes, { size: this.size });
        markReshaped(o);
      }
      // An extrude's new faces world-aligned at their source's texel scale (as the Extrude button's walls), now they
      // have their depth.
      for (const [id, { faces, texel, sides, pairs }] of extruding?.made ?? []) {
        const o = this.objectById(id);
        if (!o) continue;
        // Pulled edges: each new face carries on its edge's face that lies along the pull.
        if (sides) orientPulled(o.mesh, faces, sides, [mat[12]!, mat[13]!, mat[14]!]);
        // A lone border point's two triangles: one four-sided face where the pull left them flat together.
        if (pairs?.length) joinFlatPairs(o.mesh, pairs);
        const liveMade = faces.filter((f) => o.mesh.faces[f]);
        for (const f of liveMade) { const face = o.mesh.faces[f]; if (face) face.mapping = worldAligned(faceNormal(o.mesh, f), texel); }
        refreshUvs(o.mesh, liveMade, this.size);
      }
    });
  }

  /**
   * Surface snapping in Geometry mode (the Forge's owner (crispy, OT.R112), 2026-11-15: "add surface snapping in geometry mode when I am dragging a
   * geo object from the center of the gizmo, similar to object mode"; the Object mode's `surfaceSnapDrag`, a browser
   * adaptation, FG.R2): while the move gizmo's centre handle (`XYZ`) drags an object selection, the selection is seated
   * on the geometry under the pointer -- its lowest point on the surface (raised by the Surface Offset), across the floor
   * on the grid while the grid snap is on -- never on itself. An axis handle moves freely.
   */
  private surfaceSnapDrag(): void {
    if (!this.surface.on || this.dragLift === null || !this.geo || this.sel.mode !== 'object') return;
    if (this.gizmo.mode !== 'translate' || this.gizmo.axis !== 'XYZ') return;
    const ray = this.rayAt(this.pointer, this.deps.camera());
    const moving = this.sel.objects;
    const hit = this.index ? this.index.pick(ray, (o) => moving.has(o.id)) : null;
    if (!hit) return;
    let [x, y, z] = hit.at;
    // Across the surface on the grid by Snap by (the Forge's owner (crispy, OT.R112), 2026-11-17: "can we make the center transform drag also follow
    // the snap by settings?"): the pivot (Pivot), the moved box's middle (Centre) or its nearer edges (Bounds) on the grid
    // along x and z, Ctrl's flip in; its height the surface's.
    const g = this.moveSnap();
    const b = this.dragBounds;
    if (g && (this.snapBy === 'pivot' || !b || this.space !== 'world')) { x = Math.round(x! / g) * g; z = Math.round(z! / g) * g; }
    else if (g && b) {
      const across = (v: number, k: 0 | 2): number => {
        const off = v - (k === 0 ? b.from.x : b.from.z);
        const lo = b.min[k]! + off, hi = b.max[k]! + off;
        if (this.snapBy === 'centre') { const c = (lo + hi) / 2; return v + Math.round(c / g) * g - c; }
        const dLo = Math.round(lo / g) * g - lo, dHi = Math.round(hi / g) * g - hi;
        return v + (Math.abs(dLo) <= Math.abs(dHi) ? dLo : dHi);
      };
      x = across(x!, 0); z = across(z!, 2);
    }
    this.pivot.position.set(x!, y! + this.surface.offset + this.dragLift, z!);
    this.pivot.updateMatrixWorld(true);
  }

  /** The pivot's height over the selected objects' lowest point now (object selection), or null. */
  private lowestLift(): number | null {
    if (this.sel.mode !== 'object') return null;
    let low = Infinity;
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      for (const v of selectionVerts(this.sel, o)) low = Math.min(low, vertPos(o.mesh, v)[1]!);
    }
    return Number.isFinite(low) ? this.pivot.position.y - low : null;
  }

  private onDragMove(): void {
    if (!this.dragStart) return;
    this.boxSnapDrag();
    this.surfaceSnapDrag();
    this.pivot.updateMatrixWorld(true);
    const delta = this.pivot.matrixWorld.clone().multiply(this.dragStart.clone().invert());
    // The selection's own highlight rides the gizmo; the rest stays where it stands until the release applies the move.
    this.overlay.matrix.copy(delta);
    this.overlay.matrixWorldNeedsUpdate = true;
    this.moveLive(delta);
    this.previewSoon(delta);
    const pv = this.preview;
    if (!pv) return;
    const pos = pv.lines.geometry.getAttribute('position') as BufferAttribute;
    const v = new Vector3();
    pv.ends.forEach((e, i) => {
      v.set(e.at[0], e.at[1], e.at[2]);
      if (e.moves) v.applyMatrix4(delta);
      pos.setXYZ(i, v.x, v.y, v.z);
    });
    pos.needsUpdate = true;
  }

  /**
   * The live drag begins: the edited world drawn by the editor's own view (built now if nothing was edited yet), and every
   * drawn vertex and face edge end on a moving point found, with where it stands. Object mode moves an object's every point.
   */
  private startLive(sel: Selection = this.sel): void {
    this.live = [];
    if (!this.geo) return;
    if (!this.drawn) this.redraw();
    const view = this.drawn;
    if (!view) return;
    const moving = new Map<EditMesh, Set<number>>();
    for (const id of sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      const vs = selectionVerts(sel, o);
      if (!vs.size) continue;
      const set = moving.get(o.mesh) ?? new Set<number>();
      for (const v of vs) set.add(v);
      moving.set(o.mesh, set);
    }
    if (!moving.size) return;
    // The faces only partly moved that carry a mapping: their corners, each with its face's mapping and texture size.
    const partial = new Map<EditMesh, Map<number, { map: TextureMapping; size: readonly [number, number] }>>();
    for (const [m, set] of moving) {
      const corners = new Map<number, { map: TextureMapping; size: readonly [number, number] }>();
      for (const f of liveFaces(m)) {
        const face = m.faces[f]!;
        if (!face.mapping || face.disp) continue;
        const vs = faceVerts(m, f);
        const n = vs.filter((v) => set.has(v)).length;
        if (n === 0 || n === vs.length) continue;
        const size = this.size(m.styles[face.style]!.style.textureName);
        if (!size) continue;
        for (const c of face.corners) corners.set(c, { map: face.mapping, size });
      }
      if (corners.size) partial.set(m, corners);
    }
    // A Shift-drag extrude's new faces: laid live by their facing each step (`liveMade`), not by a mapping they lack yet.
    this.liveMade = [];
    const madeCorner = new Map<EditMesh, Map<number, { face: LiveMadeFace; k: number }>>();
    for (const [id, { faces, texel }] of this.extruding?.made ?? []) {
      const o = this.objectById(id);
      if (!o) continue;
      const m = o.mesh, set = moving.get(m);
      for (const f of faces) {
        const face = m.faces[f];
        if (!face || face.disp) continue;
        const size = this.size(m.styles[face.style]!.style.textureName);
        if (!size) continue;
        const vs = faceVerts(m, f);
        const lf: LiveMadeFace = { at: vs.map((v) => vertPos(m, v)), moves: vs.map((v) => !!set?.has(v)), texel, size, slots: [] };
        this.liveMade.push(lf);
        const byCorner = madeCorner.get(m) ?? madeCorner.set(m, new Map()).get(m)!;
        face.corners.forEach((c, k) => { byCorner.set(c, { face: lf, k }); partial.get(m)?.delete(c); });
      }
    }
    this.liveUv = [];
    const takeUv = (mesh: Mesh, src: { mesh: EditMesh; corners: Int32Array }): void => {
      const corners = partial.get(src.mesh);
      const attr = mesh.geometry.getAttribute('uv') as BufferAttribute | InterleavedBufferAttribute | undefined;
      const made = madeCorner.get(src.mesh);
      if (made && attr) for (let i = 0; i < src.corners.length; i++) {
        const hit = src.corners[i]! >= 0 ? made.get(src.corners[i]!) : undefined;
        if (hit) hit.face.slots.push({ attr, i, k: hit.k, uv: [attr.getX(i), attr.getY(i)] });
      }
      if (!corners || !attr) return;
      const set = moving.get(src.mesh)!;
      for (let i = 0; i < src.corners.length; i++) {
        const c = src.corners[i]!;
        const hit = c >= 0 ? corners.get(c) : undefined;
        if (!hit) continue;
        const v = src.mesh.cVert[c]!;
        this.liveUv.push({ attr, i, map: hit.map, size: hit.size, at: vertPos(src.mesh, v), moves: set.has(v), uv: [attr.getX(i), attr.getY(i)] });
      }
    };
    const take = (mesh: Mesh, attr: BufferAttribute | InterleavedBufferAttribute, verts: ArrayLike<number>, meshOf: (i: number) => EditMesh | null): void => {
      const at: number[] = [], base: number[] = [];
      for (let i = 0; i < verts.length; i++) {
        const m = meshOf(i);
        if (!m || verts[i]! < 0 || !moving.get(m)?.has(verts[i]!)) continue;
        at.push(i);
        base.push(attr.getX(i), attr.getY(i), attr.getZ(i));
      }
      if (!at.length) return;
      mesh.frustumCulled = false;                            // the bound it was culled by no longer holds
      this.live.push({ attr, mesh, at, base });
    };
    view.group.traverse((o) => {
      const part = o.userData['worldPart'] as LoadedMesh | undefined;
      const src = part ? this.sources.get(part) : undefined;
      if (!src || !(o instanceof Mesh)) return;
      take(o, o.geometry.getAttribute('position') as BufferAttribute | InterleavedBufferAttribute, src.verts, () => src.mesh);
      takeUv(o, src);
    });
    // The faces' edges (the Wireframe) bend with them.
    const lines = this.edges.children[0] as Mesh | undefined;
    const refs = this.edgeRefs;
    if (lines && refs) take(lines as unknown as Mesh, lines.geometry.getAttribute('position') as BufferAttribute, refs.verts, (i) => refs.meshes[refs.meshOf[i]!] ?? null);
  }

  /** The live drag's vertices put where the gizmo's move takes them. */
  private moveLive(delta: Matrix4): void {
    const v = new Vector3();
    const touched = new Set<BufferAttribute | InterleavedBufferAttribute>();
    for (const u of this.liveUv) {
      v.set(u.at[0], u.at[1], u.at[2]);
      if (u.moves) v.applyMatrix4(delta);
      const [x, y] = mappedUv(u.map, [v.x, v.y, v.z], u.size);
      u.attr.setXY(u.i, x, y);
      touched.add(u.attr);
    }
    for (const lf of this.liveMade) {
      const pts = lf.at.map((p, k): Vec3 => { if (!lf.moves[k]) return p; v.set(p[0], p[1], p[2]).applyMatrix4(delta); return [v.x, v.y, v.z]; });
      const n = polygonNormal(pts);
      if (length(n) < 1e-9) continue;                          // no depth yet: nothing to face
      const map = worldAligned(n, lf.texel);
      for (const sl of lf.slots) {
        const [x, y] = mappedUv(map, pts[sl.k]!, lf.size);
        sl.attr.setXY(sl.i, x, y);
        touched.add(sl.attr);
      }
    }
    for (const a of touched) {
      if ('data' in a && a.data) (a.data as { needsUpdate: boolean }).needsUpdate = true;
      else (a as BufferAttribute).needsUpdate = true;
    }
    for (const l of this.live) {
      for (let k = 0; k < l.at.length; k++) {
        v.set(l.base[k * 3]!, l.base[k * 3 + 1]!, l.base[k * 3 + 2]!).applyMatrix4(delta);
        l.attr.setXYZ(l.at[k]!, v.x, v.y, v.z);
      }
      if ('data' in l.attr && l.attr.data) (l.attr.data as { needsUpdate: boolean }).needsUpdate = true;
      else (l.attr as BufferAttribute).needsUpdate = true;
    }
  }

  /** The live drag ends: `restore` puts its vertices back (no move made); else the release's rebuild replaces them. */
  private endLive(restore: boolean): void {
    // Kept as the drag left them (no restore): the drawn buffers it wrote into are never reused by a later view
    // (`GeometryStore.forgetUsing`) -- an edit the release makes, or refuses, draws them again from the mesh.
    if (!restore) {
      const touched = new Set<object>();
      for (const l of this.live) { touched.add(l.attr); if ('data' in l.attr && l.attr.data) touched.add(l.attr.data); }
      for (const u of this.liveUv) { touched.add(u.attr); if ('data' in u.attr && u.attr.data) touched.add(u.attr.data); }
      for (const lf of this.liveMade) for (const sl of lf.slots) { touched.add(sl.attr); if ('data' in sl.attr && sl.attr.data) touched.add(sl.attr.data); }
      this.geometryStore.forgetUsing(touched);
    }
    if (restore) {
      this.moveLive(new Matrix4());
      // The texture as it was drawn (not as the mapping would lay it at rest: a disc uv a mapping only approximates).
      for (const u of this.liveUv) u.attr.setXY(u.i, u.uv[0], u.uv[1]);
      for (const lf of this.liveMade) for (const sl of lf.slots) sl.attr.setXY(sl.i, sl.uv[0], sl.uv[1]);
      for (const a of new Set([...this.liveUv.map((u) => u.attr), ...this.liveMade.flatMap((lf) => lf.slots.map((sl) => sl.attr))])) {
        if ('data' in a && a.data) (a.data as { needsUpdate: boolean }).needsUpdate = true;
        else (a as BufferAttribute).needsUpdate = true;
      }
    }
    this.live = [];
    this.liveUv = [];
    this.liveMade = [];
  }

  /**
   * The drag's live edges (point, edge and face mode), as a level editor stretches a mesh under its vertex tool: every edge of a
   * face at a moving point, its moving ends carried by the gizmo as it drags. The faces themselves follow at the release.
   */
  private startPreview(): void {
    if (!this.geo || this.sel.mode === 'object') return;
    const ends: { at: Vec3; moves: boolean }[] = [];
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      const moving = selectionVerts(this.sel, o);
      if (!moving.size) continue;
      const faces = objectFaces(o).filter((f) => faceVerts(o.mesh, f).some((v) => moving.has(v)));
      for (const e of edgeMap(o.mesh, faces).values()) {
        ends.push({ at: vertPos(o.mesh, e.a), moves: moving.has(e.a) }, { at: vertPos(o.mesh, e.b), moves: moving.has(e.b) });
      }
    }
    if (!ends.length) return;
    // A plain line, its points moved in place each drag step (`onDragMove`): the thick lines' geometry is rebuilt, not moved.
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(ends.flatMap((e) => e.at)), 3));
    const lines = new LineSegments(g, new LineBasicMaterial({ color: HIGHLIGHT, transparent: true, depthTest: false }));
    lines.renderOrder = 12;
    this.fixed.add(lines);
    this.preview = { lines, ends };
  }

  /* ---------- the input ---------- */

  private ndc(e: PointerEvent): Vector2 {
    const r = this.deps.input.getBoundingClientRect();
    return new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private rayAt(ndc: Vector2, cam: Camera): Ray {
    const rc = new Raycaster();
    rc.setFromCamera(ndc, cam);
    return { origin: rc.ray.origin.toArray(), dir: rc.ray.direction.toArray() };
  }

  private onPointerDown(e: PointerEvent): void {
    if (this.brushAdjustDown(e)) return;
    if (!this.active || e.button !== 0 || !this.geo) return;
    // Alt + left drag is the camera's orbit (`../../camera`), as everywhere in the Forge -- but on the gizmo, a copy's drag
    // (the Forge's owner (crispy, OT.R112), 2026-11-17: "make the alt+drag to copy").
    if (e.altKey && !this.gizmoHovered(this.ndc(e))) return;
    this.setCtrlHeld(e.ctrlKey || e.metaKey);
    e.stopImmediatePropagation();
    const n = this.ndc(e);
    const cam = this.deps.camera();
    this.gizmo.camera = cam;
    // The sampler first: its click is a face's texture, never the gizmo's drag (the face sampled is often the selection's).
    if (this.sampling) { if (this.sampleAt(n)) this.setTool(this.toolBeforeSample); return; }
    if (this.knifeOn) { this.knifeClick(n); return; }           // the Knife: a click is a point of the cut
    if (this.lineTool) { this.lineDown(n, e.pointerId); return; } // Clip / Mirror: a line drawn or an end moved
    // Create on: a resize handle of the shape just made first (`handleDown`); then the gizmo (the Forge's owner (crispy, OT.R112), 2026-11-17: "use
    // the gizmos after the shape is created"); else a new shape (`blockDown`, below).
    if (this.blockOn && !this.shapeLocked && this.block?.phase !== 'height' && this.handleDown(n, e)) return;
    if (this.blockOn && !this.shapeLocked && this.block?.phase === 'height') { this.blockCommit(); return; }
    // The vertex brush: Shift+click samples, a press starts a stroke the drag carries on (Ctrl at the press: it smooths).
    if (this.paintOn && this.vertexOn) {
      if (e.shiftKey) { this.sampleAt(n); return; }
      this.beginVertexStroke(e, n);
      return;
    }
    // The Displacement brush: a press starts a stroke the drag carries on (Ctrl at the press: it smooths).
    if (this.paintOn && this.sculptOn) {
      this.beginSculptStroke(e, n);
      return;
    }
    // Shift+click while painting: a sample, the brush kept (the Forge's owner (crispy, OT.R112), 2026-11-16).
    if (this.paintOn && e.shiftKey && (this.collisionOn || this.textureOn)) { this.sampleAt(n); return; }
    // Collision painting: a click starts a stroke the drag carries on (`paintFaceAt`); never the gizmo's.
    if (this.paintOn && this.textureOn && !this.collisionOn && !this.textureName) { this.deps.say('Choose a texture first (the Texture button, or the asset browser)', true); return; }
    if (this.paintOn && (this.collisionOn || this.textureOn)) {
      // A face's twins are the collision brush's alone, read when it first needs them (`twinsOf`): the Texture layer's
      // stroke never walks the map for them (a browser run, 2026-11-16: 0.6 s of every texture dab on Sujo).
      this.stroke = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY, done: new Set(), faces: 0, twins: (o, f) => (this.textureOn ? [{ o, f }] : this.twinsOf()(o, f)) };
      if (this.paintFaceAt(n)) this.drawStrokeSoon();
      try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
      return;
    }
    if (this.gizmo.object && this.gizmo.getHelper().visible) {
      this.drive.pointerHover({ x: n.x, y: n.y, button: 0 });
      if (this.gizmo.axis !== null) {
        // Alt-drag copies (the Forge's owner (crispy, OT.R112), 2026-11-17: "make ctrl drag the snap, and make the alt+drag to copy"; it was Ctrl):
        // objects whole, and faces (`copyFacesBy`). A vertex or an edge has nothing of its own to copy: it moves.
        this.dragCopy = e.altKey && (this.sel.mode === 'object' || this.sel.mode === 'face');
        // Shift-drag extrudes (the Forge's owner (crispy, OT.R112), 2026-11-18: "do shift drag for faces and edges"; ProBuilder's and
        // Maya's): faces, or edges pulled out into new faces, then moved with the drag -- one edit (`beginDragExtrude`).
        this.dragExtrude = e.shiftKey && !e.altKey && this.gizmo.mode === 'translate' && this.sel.mode !== 'object';
        this.drive.pointerDown({ x: n.x, y: n.y, button: 0 });
        try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
        return;
      }
    }
    // Create on, the gizmo not under the press: a new shape, never a pick.
    if (this.polyOn && !this.shapeLocked) { this.polyDown(n); return; }
    if (this.blockOn && !this.shapeLocked) { this.blockDown(n, e); return; }
    // A press: a click picks at its release; a drag past the slop paints the selection (`paintAt`).
    this.press = { x: e.clientX, y: e.clientY, ndc: n, pointerId: e.pointerId, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, painting: false, lastX: e.clientX, lastY: e.clientY, rect: selectShape('geometry') === 'rect' };
    try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* the release still arrives over the viewport */ }
  }

  /**
   * The Rectangle shape's release (`../selectShape`): what `rect` encloses on screen taken (`./selection` `itemsInRect`)
   * -- the points, edge middles or face middles inside it that the camera sees (what stands behind a wall is passed
   * over, as the brush passes it), in object mode the objects with such a face; `only` the selection afresh, `add` added,
   * `remove` taken out.
   */
  private selectInRect(rect: ScreenRect, op: 'only' | 'add' | 'remove'): void {
    const geo = this.geo;
    if (!geo) return;
    const partial = selectPartial('geometry');
    const cam = this.deps.camera();
    cam.updateMatrixWorld();
    const view = this.deps.input.getBoundingClientRect();
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld).toArray();
    const scratch = new Vector3();
    const inside = (p: Vec3): boolean => { const c = clientOf(p, cam, view, scratch); return !!c && inScreenRect(rect, c.x, c.y); };
    const index = this.index;
    const seen = (p: Vec3, o: GeoObject, face?: number): boolean => {
      if (!index) return true;
      if (face === undefined) return index.visible(eye, p);
      // A face's point: the first face the ray to it meets is that face, or nothing stands short of it.
      const d = [p[0] - eye[0]!, p[1] - eye[1]!, p[2] - eye[2]!];
      const len = Math.hypot(d[0]!, d[1]!, d[2]!);
      if (len < 1e-9) return true;
      const hit = index.pick({ origin: eye, dir: [d[0]! / len, d[1]! / len, d[2]! / len] });
      return !hit || (hit.object === o && hit.face === face) || hit.t >= len - Math.max(len * 2e-3, 0.05);
    };
    // A segment's part inside the rectangle (Liang-Barsky on screen, taken back along the segment through each end's
    // depth, so it is right in perspective): its ends and middle, a little inside. With an end behind the camera, the
    // points of nine along it that are inside.
    const view3 = new Vector3();
    const depth = (p: Vec3): number => ((cam as PerspectiveCamera).isPerspectiveCamera ? -view3.set(p[0], p[1], p[2]).applyMatrix4(cam.matrixWorldInverse).z : 1);
    const segmentIn = (a: Vec3, b: Vec3): Vec3[] => {
      const lerp = (t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      const pa = clientOf(a, cam, view), pb = clientOf(b, cam, view);
      if (!pa || !pb) return [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].map(lerp).filter(inside);
      let s0 = 0, s1 = 1;
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      for (const [q, r] of [[-dx, pa.x - rect.left], [dx, rect.right - pa.x], [-dy, pa.y - rect.top], [dy, rect.bottom - pa.y]] as const) {
        if (Math.abs(q) < 1e-9) { if (r < 0) return []; continue; }
        const t = r / q;
        if (q < 0) s0 = Math.max(s0, t); else s1 = Math.min(s1, t);
        if (s0 > s1) return [];
      }
      const wa = depth(a), wb = depth(b);
      const world = (sv: number): number => (sv * wa) / Math.max(1e-9, sv * wa + (1 - sv) * wb);
      const m = (s0 + s1) / 2, inset = (s1 - s0) * 0.02;
      return [m, s0 + inset, s1 - inset].map((sv) => lerp(world(sv)));
    };
    // The objects drawn (not hidden, nor quick-hidden) that the rectangle could take: with Partial select, those whose
    // points' box on screen meets it; without, those with every point inside it.
    const near = geo.objects.filter((o) => {
      if (o.hidden || this.isHidden(o)) return false;
      const cage = this.cageOf(o);
      const pts: Vec3[] = [];
      for (let i = 0; i < cage.points.length; i += 3) pts.push([cage.points[i]!, cage.points[i + 1]!, cage.points[i + 2]!]);
      if (!partial) return pts.length > 0 && pts.every(inside);
      const box = screenBoxOf(pts, cam, view);
      return !!box && !!rectOverlap(box, rect);
    });
    const mode = this.sel.mode;
    const found = itemsInRect(near, mode, { inside, seen, segmentIn }, partial);
    // Partial select in Face and Object mode: what is seen anywhere in the rectangle -- a face larger than it, which no
    // corner, middle or side of reaches -- picked over an even grid of it (at most `RECT_GRID_MAX` picks).
    if (partial && (mode === 'face' || mode === 'object') && index) {
      const w = rect.right - rect.left, h = rect.bottom - rect.top;
      const step = Math.max(RECT_GRID_MIN_PX, Math.sqrt((w * h) / RECT_GRID_MAX));
      for (let y = rect.top + step / 2; y < rect.bottom; y += step) {
        for (let x = rect.left + step / 2; x < rect.right; x += step) {
          const n = new Vector2(((x - view.left) / view.width) * 2 - 1, -((y - view.top) / view.height) * 2 + 1);
          const hit = index.pick(this.rayAt(n, cam));
          if (!hit) continue;
          let set = found.get(hit.object);
          if (!set) found.set(hit.object, (set = new Set()));
          set.add(hit.face);
        }
      }
    }
    if (op === 'only') { this.sel.objects.clear(); this.sel.items.clear(); }
    for (const [o, items] of found) {
      this.focus = o.id;
      if (mode === 'object') { if (op === 'remove') this.sel.objects.delete(o.id); else this.sel.objects.add(o.id); continue; }
      let set = this.sel.items.get(o.id);
      if (!set) { if (op === 'remove') continue; set = new Set(); this.sel.items.set(o.id, set); }
      for (const item of items) { if (op === 'remove') set.delete(item); else set.add(item); }
      if (set.size) this.sel.objects.add(o.id); else { this.sel.items.delete(o.id); this.sel.objects.delete(o.id); }
    }
    this.lastEdgePick = null;
  }

  /**
   * The Select tool's Tool Properties (the Forge's owner (crispy, OT.R112), 2026-12-13: a selection rectangle "for all the
   * modes"): its Selection shape, Brush or Rectangle (`../selectShape`), shown while a press in the viewport selects --
   * the mode on, and no other tool (Create, Polygon, the Knife, Clip, Mirror, a paint brush, the sampler) taking it.
   */
  private drawSelectPanel(): void {
    const shown = this.active && !this.sampling && !this.knifeOn && !this.lineTool && !this.paintOn
      && !((this.blockOn || this.polyOn) && !this.shapeLocked);
    if (!this.selectPanel) {
      if (!shown) return;
      const doc = this.deps.doc;
      const panel = doc.createElement('div');
      panel.className = 'fx-create-panel fx-tool-panel fx-brush-panel fx-select-panel';
      panel.dataset['toolName'] = 'Select';                    // the Tool Properties heading's name (`../toolSettingsDock`)
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'Select settings');
      panel.append(selectShapeRow(doc, 'geometry'));
      (this.deps.settingsHost?.() ?? this.deps.statusHost).append(panel);
      this.selectPanel = panel;
    }
    if (this.selectPanel.hidden !== !shown) this.selectPanel.hidden = !shown;
  }

  /** The toolbar's Select tab (the page puts the Select tool's gear on it: `../selectGear`). */
  selectTab(): HTMLButtonElement | null { return this.toolBar?.tabOf('select') ?? null; }

  /** A click's pick (its release with no drag): the item under the press alone, Shift's added, Ctrl's in or out (`PickOp`). */
  private clickPick(n: Vector2, op: PickOp): void {
    if (!this.geo) return;
    const ray = this.rayAt(n, this.deps.camera());
    const hit = pickFace(this.geo, ray, this.index);
    const tolerance = hit ? Math.max(0.05, hit.t * 0.015) : 1;
    if (hit) this.focus = hit.object.id;
    if (this.sel.mode === 'point' || this.sel.mode === 'edge') this.pickOnScreen(n, hit?.object ?? null, op);
    else pick(this.geo, this.sel, ray, tolerance, op, this.index);
    this.drawSelection();
  }

  /**
   * Drag select as a level editor's: what the pointer passes over while held is taken -- the face under it in face mode, the
   * object in object mode, the nearest point or edge on screen in point and edge mode -- added (a plain drag, after
   * starting the selection afresh, or Shift's), or taken out (Ctrl's). A quick sweep is sampled along its path every few
   * pixels, so what lies between two pointer events is not skipped. Returns whether anything changed.
   */
  private paintAt(ndc: Vector2, op: 'add' | 'remove'): boolean {
    const geo = this.geo;
    if (!geo) return false;
    const mode = this.sel.mode;
    let object: GeoObject | null = null;
    let item: number | string | null = null;
    if (mode === 'point' || mode === 'edge') {
      const under = pickFace(geo, this.rayAt(ndc, this.deps.camera()), this.index);
      const near = this.screenNearest(ndc, under?.object ?? null);
      if (near) { object = near.object; item = near.item; }
    } else {
      const hit = pickFace(geo, this.rayAt(ndc, this.deps.camera()), this.index);
      if (hit) { object = hit.object; item = hit.face; }
    }
    if (!object || item === null) return false;
    this.focus = object.id;
    if (mode === 'object') {
      const had = this.sel.objects.has(object.id);
      if (op === 'remove') this.sel.objects.delete(object.id); else this.sel.objects.add(object.id);
      return had !== (op === 'add');
    }
    let set = this.sel.items.get(object.id);
    if (!set) { if (op === 'remove') return false; set = new Set(); this.sel.items.set(object.id, set); }
    const had = set.has(item);
    if (op === 'remove') set.delete(item); else set.add(item);
    if (set.size) this.sel.objects.add(object.id); else { this.sel.items.delete(object.id); this.sel.objects.delete(object.id); }
    return had !== (op === 'add');
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.active) return;
    // Sizing the brush: the ring held where the drag began, the move the drag's alone.
    if (this.brushAdjust) { if (e.pointerId === this.brushAdjust.id) this.brushAdjustMove(e); e.stopImmediatePropagation(); return; }
    this.pointer = this.ndc(e);
    this.pointerClient = { x: e.clientX, y: e.clientY };
    this.setShiftHeld(e.shiftKey);                             // Shift pressed or let go away from the keys' focus
    this.setCtrlHeld(e.ctrlKey || e.metaKey);                  // and Ctrl, the snaps' flip
    if (this.block) { this.blockMove(this.pointer); return; }  // a shape being dragged out or pulled up
    if (this.poly) { this.polyMove(this.pointer); return; }    // an outline being drawn, or its height pulled
    if (this.knifeOn) { this.knifeHover = this.knifeAt(this.pointer); this.drawKnife(); return; }
    if (this.lineTool) { this.lineMove(this.pointer, e.pointerId); return; }
    if (this.handleDrag && this.handleDrag.pointerId === e.pointerId) { this.handleMove(this.pointer); return; }
    this.drawBlockStart((this.blockOn || this.polyOn) && !this.shapeLocked ? this.pointer : null);
    const st = this.stroke;
    if (st && st.pointerId === e.pointerId) {
      // Sampled along the way from the last event, as a drag select is, so a quick sweep skips no face.
      const r = this.deps.input.getBoundingClientRect();
      const dist = Math.hypot(e.clientX - st.lastX, e.clientY - st.lastY);
      const steps = Math.min(PAINT_SAMPLES_MAX, Math.max(1, Math.ceil(dist / PAINT_STEP_PX)));
      let changed = false;
      for (let i = 1; i <= steps; i++) {
        const x = st.lastX + ((e.clientX - st.lastX) * i) / steps, y = st.lastY + ((e.clientY - st.lastY) * i) / steps;
        if (this.paintFaceAt(new Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1))) changed = true;
      }
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      if (changed) this.drawStrokeSoon();
    }
    const vs = this.vstroke;
    if (vs && vs.pointerId === e.pointerId) {
      // A dab every few pixels along the way (as the face strokes sample), so a quick sweep leaves no gap.
      const r = this.deps.input.getBoundingClientRect();
      const dist = Math.hypot(e.clientX - vs.lastX, e.clientY - vs.lastY);
      if (dist >= PAINT_STEP_PX) {
        const steps = Math.min(PAINT_SAMPLES_MAX, Math.ceil(dist / PAINT_STEP_PX));
        for (let i = 1; i <= steps; i++) {
          const x = vs.lastX + ((e.clientX - vs.lastX) * i) / steps, y = vs.lastY + ((e.clientY - vs.lastY) * i) / steps;
          this.dabVertexAt(new Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1));
        }
        vs.lastX = e.clientX;
        vs.lastY = e.clientY;
      }
    }
    const ss = this.sstroke;
    if (ss && ss.pointerId === e.pointerId && ss.grab) this.moveSculptTo(e.clientX, e.clientY);   // Move: the held points follow
    else if (ss && ss.pointerId === e.pointerId) {
      // A dab every few pixels along the way, as the vertex brush's.
      const r = this.deps.input.getBoundingClientRect();
      const dist = Math.hypot(e.clientX - ss.lastX, e.clientY - ss.lastY);
      if (dist >= PAINT_STEP_PX) {
        const steps = Math.min(PAINT_SAMPLES_MAX, Math.ceil(dist / PAINT_STEP_PX));
        for (let i = 1; i <= steps; i++) {
          const x = ss.lastX + ((e.clientX - ss.lastX) * i) / steps, y = ss.lastY + ((e.clientY - ss.lastY) * i) / steps;
          this.dabSculptAt(new Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1));
        }
        ss.lastX = e.clientX;
        ss.lastY = e.clientY;
      }
    }
    const press = this.press;
    if (press && press.pointerId === e.pointerId && press.rect) {
      // The Rectangle shape: the box drawn as it is dragged out; what it encloses taken at the release (`selectInRect`).
      if (!press.painting && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= PAINT_DRAG_PX) press.painting = true;
      if (press.painting) { (this.marqueeBox ??= new SelectMarquee(this.deps.doc)).show(screenRectOf(press.x, press.y, e.clientX, e.clientY)); return; }
    } else if (press && press.pointerId === e.pointerId) {
      if (!press.painting && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= PAINT_DRAG_PX) {
        press.painting = true;
        // A plain drag starts the selection afresh; Shift's adds to it, Ctrl's takes out of it.
        if (!press.shift && !press.ctrl) { this.sel.objects.clear(); this.sel.items.clear(); }
        this.paintAt(press.ndc, press.ctrl ? 'remove' : 'add');
      }
      if (press.painting) {
        // Sampled along the way from the last event, a few pixels apart (at most a handful a move: each is a pick).
        const r = this.deps.input.getBoundingClientRect();
        const dist = Math.hypot(e.clientX - press.lastX, e.clientY - press.lastY);
        const steps = Math.min(PAINT_SAMPLES_MAX, Math.max(1, Math.ceil(dist / PAINT_STEP_PX)));
        let changed = false;
        for (let i = 1; i <= steps; i++) {
          const x = press.lastX + ((e.clientX - press.lastX) * i) / steps, y = press.lastY + ((e.clientY - press.lastY) * i) / steps;
          const ndc = new Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
          if (this.paintAt(ndc, press.ctrl ? 'remove' : 'add')) changed = true;
        }
        press.lastX = e.clientX;
        press.lastY = e.clientY;
        if (changed) this.drawSelection();
        return;
      }
    }
    const n = this.ndc(e);
    if (this.gizmo.object) {
      if (this.gizmo.dragging) this.drive.pointerMove({ x: n.x, y: n.y, button: -1 });
      // The sampler leaves the gizmo dark: its click is never the gizmo's.
      else this.drive.pointerHover(this.sampling ? { x: 2, y: 2, button: -1 } : { x: n.x, y: n.y, button: -1 });
    }
    // The hover, once a frame at most: the pick walks every face.
    this.hoverAt = { x: n.x, y: n.y };
    if (this.hoverQueued) return;
    this.hoverQueued = true;
    requestAnimationFrame(() => { this.hoverQueued = false; this.drawHover(); });
  }

  /** Clears the hover's drawing. */
  private clearHover(): void {
    clearGroup(this.hover);
  }

  /**
   * Point mode's hover: a handle on every point of `o`, kept from one hover to the next while its cage stands
   * (performance, 2026-12-05: each pointer move that changed the nearest point made them all again -- every point of a
   * large world object, 678 ms over one paint stroke on M72). Made again when the geometry changes (`cageCache`).
   */
  private cageHandle: { cage: Cage; mesh: InstancedMesh } | null = null;
  private cageHandlesOf(o: GeoObject): InstancedMesh {
    const cage = this.cageOf(o);
    const kept = this.cageHandle;
    if (kept && kept.cage === cage) {
      this.clouds.add(kept.mesh);                              // sized again only if the camera moved since (`frameHandles`)
      return kept.mesh;
    }
    if (kept) {
      kept.mesh.removeFromParent();
      (kept.mesh.material as MeshBasicMaterial).dispose();
      kept.mesh.dispose();
    }
    const mesh = this.handles(cage.points, HANDLE_PX, HOVER, true);
    KEPT_OBJECTS.add(mesh);
    this.cageHandle = { cage, mesh };
    return mesh;
  }

  /**
   * What a click would take, lit under the pointer (the Forge's owner (crispy, OT.R112), 2026-11-14: "when I am in face mode and I am hovering over
   * a face it shows a highlight"): the object in object mode, the face in face mode, the nearest point or edge -- with the
   * object's own points or edges faintly, to see what is there -- in point and edge mode. Nothing while the gizmo is
   * dragged or hovered, or the camera navigates.
   */
  private drawHover(): void {
    const at = this.hoverAt;
    const geo = this.geo;
    // Create on: no hover on faces, edges, vertices or objects -- its press makes a shape, it picks nothing (the Forge's owner (crispy, OT.R112),
    // 2026-11-17: "when we are in create mode, it should not do the hover select").
    const off = !this.active || !geo || !at || this.blockOn || this.polyOn || this.gizmo.dragging || (!this.sampling && this.gizmo.object && this.gizmo.axis !== null) || this.deps.navigating();
    if (off) { this.showPaintTip(null); if (this.hoverKey) { this.hoverKey = ''; this.clearHover(); } return; }
    // The vertex brush's ring and reach while painting or sampling (its own drawing, `drawVertexHover`).
    if (this.vertexOn && (this.paintOn || this.sampleNow)) { this.drawVertexHover(at); return; }
    // The sculpt brush's ring and reach likewise (`drawSculptHover`).
    if (this.sculptOn && (this.paintOn || this.sampleNow)) { this.drawSculptHover(at); return; }
    const ray = this.rayAt(new Vector2(at.x, at.y), this.deps.camera());
    const hit = pickFace(geo, ray, this.index);
    const tolerance = hit ? Math.max(0.05, hit.t * 0.015) : 1;
    let key = '';
    let draw: (() => void) | null = null;
    const mode = this.sel.mode;
    const chosen = (id: string, item: number | string): boolean => !!this.sel.items.get(id)?.has(item);
    // The face's collision type at the pointer on the Collision layer, painting or not (the Forge's owner (crispy, OT.R112), 2026-11-15).
    const textureAt = (o: GeoObject, f: number): string => { const face = o.mesh.faces[f]; return (face && o.mesh.styles[face.style]?.style.textureName) || 'no texture'; };
    // Selecting on the Vertex Paint layer: the vertex nearest the pointer's bytes in the tip.
    const vertexTip = (o: GeoObject, f: number): string => {
      const g = nearestGridPoint(o.mesh, f, hit!.at, this.ctxOf(o.mesh));
      const c = g === null ? nearestCorner(o.mesh, f, hit!.at) : null;
      if (g === null && c === null) return '';
      const b = g !== null ? gridBytes(o.mesh, f, g) : cornerBytes(o.mesh, c!);
      return `RGB ${b[0]} ${b[1]} ${b[2]} · Alpha ${b[3]} · ${textureAt(o, f)}`;
    };
    if (!(hit && (this.collisionOn || this.shapeLocked))) this.showPaintTip(null);
    else if (!this.paintOn) this.showPaintTip(this.vertexOn ? vertexTip(hit.object, hit.face) : this.textureOn ? textureAt(hit.object, hit.face) : this.propWords(wordsOf(hit.object, null)(hit.face)));
    if (hit && this.sampleNow) this.showPaintTip(`Sample: ${this.collisionOn ? this.propWords(wordsOf(hit.object, null)(hit.face)) : textureAt(hit.object, hit.face)}`);
    if (hit && this.paintOn && this.textureOn && this.textureName && !this.sampleNow) {
      // The texture brush: what a click lays, drawn on the dab's faces as laid, with their outline; the tip old -> new.
      const name = this.textureName;
      const now = textureAt(hit.object, hit.face);
      this.showPaintTip(now === name ? name : `${now} → ${name}`);
      const faces = this.scopeFaces(hit.object, hit.face);
      key = `t:${hit.object.id}:${this.sel.mode === 'object' ? 'o' : hit.face}:${name}`;
      draw = () => {
        const shown = this.texturedFaces(hit.object, faces, name, true, 0.9);
        if (shown) this.hover.add(shown);
        const edges = [...edgeMap(hit.object.mesh, faces).values()].flatMap((e) => [...vertPos(hit.object.mesh, e.a), ...vertPos(hit.object.mesh, e.b)]);
        this.hover.add(this.hoverLines(edges, 1, HIGHLIGHT));
      };
    } else if (hit && this.paintOn && this.collisionOn && !this.sampleNow) {
      const now = this.propWords(wordsOf(hit.object, null)(hit.face));
      const to = this.propWords(this.brushWords(wordsOf(hit.object, null)(hit.face)));
      this.showPaintTip(now === to ? now : `${now} \u2192 ${to}`);
      // In the painting value's own colour (the Forge's owner (crispy, OT.R112), 2026-11-15), so the face shows what a click makes it.
      const colour = this.brushColour();
      key = `p:${hit.object.id}:${hit.face}:${this.surfaceProp}:${this.brushLabel()}`;
      draw = () => {
        this.hover.add(this.hoverFaces(Float32Array.from(this.trianglesOf(hit.object, [hit.face])), 0.55, colour));
        const ps = facePoints(hit.object.mesh, hit.face);
        this.hover.add(this.hoverLines(ps.flatMap((q, i) => [...q, ...ps[(i + 1) % ps.length]!]), 1, colour));
      };
    } else if (hit && this.sampleNow) {
      // The sampler: the face whose texture a click takes.
      key = `s:${hit.object.id}:${hit.face}`;
      draw = () => this.hover.add(this.hoverFaces(Float32Array.from(this.trianglesOf(hit.object, [hit.face])), 0.35, HOVER));
    } else if (hit && mode === 'object') {
      const o = hit.object;
      const on = mode === 'object' && this.sel.objects.has(o.id);
      key = `o:${o.id}:${on}`;
      draw = () => {
        let tris = this.trisCache.get(o.id);
        if (!tris) { tris = Float32Array.from(this.trianglesOf(o, objectFaces(o))); this.trisCache.set(o.id, tris); }
        this.hover.add(this.hoverFaces(tris, on ? 0.35 : 0.25, on ? HOVER_SELECTED : HOVER));
        const outline = this.featureEdges(o, objectFaces(o));
        if (outline) this.hover.add(this.thickLines(outline, on ? HOVER_SELECTED : HOVER, OUTLINE_PX));
      };
    } else if (hit && mode === 'face') {
      const on = chosen(hit.object.id, hit.face);
      key = `f:${hit.object.id}:${hit.face}:${on}`;
      draw = () => {
        this.hover.add(this.hoverFaces(Float32Array.from(this.trianglesOf(hit.object, [hit.face])), on ? 0.55 : 0.35, on ? HOVER_SELECTED : HOVER));
        // Its outline too, so a face over a selected one still reads as one face.
        const ps = facePoints(hit.object.mesh, hit.face);
        this.hover.add(this.hoverLines(ps.flatMap((q, i) => [...q, ...ps[(i + 1) % ps.length]!]), 1, on ? HOVER_SELECTED : HOVER));
      };
    } else if (mode === 'point' || mode === 'edge') {
      // As a level editor shows a mesh in its vertex and edge tools: the object under the pointer (or the one its nearest point or
      // edge is on) drawn with its edges and, in point mode, a square handle on every point; the one a click takes lit.
      const near = this.screenNearest(new Vector2(at.x, at.y), hit?.object ?? null);
      const shown = near?.object ?? hit?.object ?? null;
      const on = !!near && chosen(near.object.id, near.item);
      key = `${mode}:${shown?.id ?? '-'}:${near?.item ?? '-'}:${on}`;
      draw = () => {
        if (!shown) return;
        // Point mode: a handle on every point of the object (hidden where the geometry stands in front); edge mode: the
        // one edge alone (the Forge's owner (crispy, OT.R112), 2026-11-14: no other edges lit).
        if (mode === 'point') this.hover.add(this.cageHandlesOf(shown));
        if (!near) return;
        if (mode === 'point') this.hover.add(this.handles(vertPos(near.object.mesh, near.item as number), on ? HANDLE_PX + 8 : HANDLE_PX + 6, on ? HOVER_SELECTED : HOVER, true));
        else {
          const [a, b] = edgeOfKey(near.item as string);
          this.hover.add(this.edgeHighlight([...vertPos(near.object.mesh, a), ...vertPos(near.object.mesh, b)], on ? HOVER_SELECTED : HOVER));
        }
      };
    }
    if (key === this.hoverKey) return;
    this.hoverKey = key;
    this.clearHover();
    draw?.();
  }

  /**
   * The selection's own axes, as a level editor's local space: a face selection's mean normal up and its first edge across; an
   * edge along itself, up its faces' mean normal; points up their faces' mean normal; an object its own (`GeoObject.basis`).
   */
  private localFrame(): Quaternion {
    const q = new Quaternion();
    const geo = this.geo;
    const first = [...this.sel.objects].map((id) => this.objectById(id)).find((o): o is GeoObject => !!o);
    if (!geo || !first) return q;
    if (this.sel.mode === 'object') return first.basis ? q.setFromRotationMatrix(new Matrix4().fromArray(first.basis)) : q;
    const m = first.mesh;
    const items = [...(this.sel.items.get(first.id) ?? [])];
    let up: Vec3 = [0, 0, 0];
    let across: Vec3 | null = null;
    const addN = (f: number): void => { const n = faceNormal(m, f); up = [up[0] + n[0], up[1] + n[1], up[2] + n[2]]; };
    if (this.sel.mode === 'face') {
      for (const f of items as number[]) if (m.faces[f]) addN(f);
      const f0 = (items as number[]).find((f) => m.faces[f]);
      if (f0 !== undefined) { const ps = facePoints(m, f0); across = [ps[1]![0] - ps[0]![0], ps[1]![1] - ps[0]![1], ps[1]![2] - ps[0]![2]]; }
    } else {
      const verts = new Set(this.sel.mode === 'point' ? items as number[] : (items as string[]).flatMap((k) => edgeOfKey(k)));
      for (const f of objectFaces(first)) if (faceVerts(m, f).some((v) => verts.has(v))) addN(f);
      if (this.sel.mode === 'edge' && items.length) {
        const [a, b] = edgeOfKey(items[0] as string);
        const pa = vertPos(m, a), pb = vertPos(m, b);
        across = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
      }
    }
    const Y = new Vector3(...up);
    if (Y.lengthSq() < 1e-12) return q;
    Y.normalize();
    const X = across ? new Vector3(...across) : new Vector3(1, 0, 0);
    X.addScaledVector(Y, -X.dot(Y));
    if (X.lengthSq() < 1e-12) X.set(0, 0, 1).addScaledVector(Y, -Y.z);
    X.normalize();
    // An edge's own direction is the gizmo's X; Y up its faces; Z completes them right-handed.
    const Z = new Vector3().crossVectors(X, Y);
    return q.setFromRotationMatrix(new Matrix4().makeBasis(X, Y, Z));
  }

  /**
   * Square handles on points, as a level editor draws a mesh's vertices: a small cube each, kept `px` pixels across on screen
   * (`frameHandles`). The renderer draws `Points` a pixel wide whatever their size, so handles are meshes.
   */
  private handles(points: ArrayLike<number>, px: number, color: number, depth: boolean): InstancedMesh {
    const n = points.length / 3;
    const mesh = new InstancedMesh(HANDLE_GEOMETRY, new MeshBasicMaterial({ color, depthTest: depth, transparent: !depth }), Math.max(1, n));
    mesh.count = n;
    mesh.frustumCulled = false;
    mesh.renderOrder = depth ? 11 : 13;
    mesh.userData['handles'] = { px, points: Float32Array.from(points) };
    this.clouds.add(mesh);
    this.sizeHandles(mesh);
    mesh.userData['sizedFor'] = this.handleSizeKey();          // sized now: the next frame leaves it unless the camera moves
    return mesh;
  }

  /** Each handle sized for the camera now: `px` pixels at its own range (a perspective view), or the view's scale (orthographic). */
  private sizeHandles(mesh: InstancedMesh): void {
    const { px, points } = mesh.userData['handles'] as { px: number; points: Float32Array };
    const cam = this.deps.camera();
    const h = Math.max(1, this.deps.input.clientHeight);
    const camPos = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    // Each handle's matrix written straight (a handle never turns: the scale on the diagonal, the point as the move) --
    // `compose` of an unturned quaternion, without its calls (performance, 2026-12-05: 4,000 brush dots a pointer move).
    const arr = mesh.instanceMatrix.array as Float32Array;
    const persp = cam instanceof PerspectiveCamera ? (2 * Math.tan((cam.fov * Math.PI) / 360)) / h : null;
    const flat = cam instanceof OrthographicCamera ? (cam.top - cam.bottom) / cam.zoom / h : 0.01;
    for (let i = 0; i < mesh.count; i++) {
      const x = points[i * 3]!, y = points[i * 3 + 1]!, z = points[i * 3 + 2]!;
      const perPx = persp !== null ? Math.hypot(x - camPos.x, y - camPos.y, z - camPos.z) * persp : flat;
      const sc = perPx * px, o = i * 16;
      arr[o] = sc; arr[o + 1] = 0; arr[o + 2] = 0; arr[o + 3] = 0;
      arr[o + 4] = 0; arr[o + 5] = sc; arr[o + 6] = 0; arr[o + 7] = 0;
      arr[o + 8] = 0; arr[o + 9] = 0; arr[o + 10] = sc; arr[o + 11] = 0;
      arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  /**
   * Every frame: the handles still drawn kept their size on screen as the camera moves -- sized again only when the
   * camera, its lens or the view's height changed since they were last sized (performance, 2026-12-05: every point of a
   * large map's handles was re-sized and re-sent each frame, painting at half the frame rate on M72).
   */
  /** What a handle's size depends on: the camera's place and turn, its lens, and the view's height. */
  private handleSizeKey(): number[] {
    const cam = this.deps.camera();
    cam.updateMatrixWorld();
    const lens = cam instanceof PerspectiveCamera ? cam.fov : cam instanceof OrthographicCamera ? (cam.top - cam.bottom) / cam.zoom : 0;
    return [...cam.matrixWorld.elements, lens, this.deps.input.clientHeight];
  }

  private frameHandles(): void {
    const key = this.handleSizeKey();
    for (const mesh of this.clouds) {
      if (!mesh.parent) { this.clouds.delete(mesh); continue; }
      const was = mesh.userData['sizedFor'] as number[] | undefined;
      if (was && was.length === key.length && was.every((v, i) => v === key[i])) continue;
      this.sizeHandles(mesh);
      mesh.userData['sizedFor'] = key;
    }
  }

  /** An object's edges and points as drawable arrays, kept until the geometry changes (`trisCache`'s life). */
  private readonly cageCache = new Map<string, Cage>();
  private cageOf(o: GeoObject): Cage {
    let c = this.cageCache.get(o.id);
    if (c) return c;
    const em = edgeMap(o.mesh, objectFaces(o));
    const edges: number[] = [], edgeKeys: string[] = [];
    for (const [k, e] of em) { edges.push(...vertPos(o.mesh, e.a), ...vertPos(o.mesh, e.b)); edgeKeys.push(k); }
    const verts = [...new Set(objectFaces(o).flatMap((f) => faceVerts(o.mesh, f)))];
    c = { edges: Float32Array.from(edges), points: Float32Array.from(verts.flatMap((v) => vertPos(o.mesh, v))), verts, edgeKeys };
    this.cageCache.set(o.id, c);
    return c;
  }

  /**
   * The point (point mode) or edge (edge mode) nearest the pointer on screen, within `PICK_PX` pixels, among the object
   * under the pointer and the objects with something selected: a level editor's screen-space pick, so a point is taken from
   * near it, not only from the face it stands on.
   */
  private screenNearest(ndc: Vector2, under: GeoObject | null): { object: GeoObject; item: number | string } | null {
    if (!this.geo) return null;
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    const toPx = (x: number, y: number, z: number): [number, number] | null => {
      const v = new Vector3(x, y, z).project(cam);
      return v.z > 1 || v.z < -1 ? null : [((v.x - ndc.x) * r.width) / 2, ((v.y - ndc.y) * r.height) / 2];
    };
    // The objects under the pointer's reach too, not only under its one pixel: on an object's outline the pixel itself
    // can fall on what stands behind it (the floor beyond a box's corner), and the outline's edge would never be taken.
    const around: (GeoObject | null)[] = [];
    for (const [dx, dy] of [[PICK_PX, 0], [-PICK_PX, 0], [0, PICK_PX], [0, -PICK_PX]] as const) {
      const at = new Vector2(ndc.x + (2 * dx) / r.width, ndc.y + (2 * dy) / r.height);
      around.push(pickFace(this.geo, this.rayAt(at, cam), this.index)?.object ?? null);
    }
    const objects = [...new Set([under, ...around, ...[...this.sel.objects].map((id) => this.objectById(id))].filter((o): o is GeoObject => !!o))];
    // Every point or edge within reach, nearest first; then the first the camera sees (the occluded-pick fix: a point or
    // an edge behind a wall is neither hovered nor taken). An edge is seen when any of three points along it is.
    const found: { object: GeoObject; item: number | string; d: number; at: Vec3[] }[] = [];
    for (const o of objects) {
      const cage = this.cageOf(o);
      if (this.sel.mode === 'point') {
        for (let i = 0; i < cage.verts.length; i++) {
          const q = toPx(cage.points[i * 3]!, cage.points[i * 3 + 1]!, cage.points[i * 3 + 2]!);
          if (!q) continue;
          const d = Math.hypot(q[0], q[1]);
          if (d <= PICK_PX) found.push({ object: o, item: cage.verts[i]!, d, at: [[cage.points[i * 3]!, cage.points[i * 3 + 1]!, cage.points[i * 3 + 2]!]] });
        }
      } else {
        for (let i = 0; i < cage.edgeKeys.length; i++) {
          const e = cage.edges;
          const a = toPx(e[i * 6]!, e[i * 6 + 1]!, e[i * 6 + 2]!), b = toPx(e[i * 6 + 3]!, e[i * 6 + 4]!, e[i * 6 + 5]!);
          if (!a || !b) continue;
          const ax = b[0] - a[0], ay = b[1] - a[1];
          const t = Math.max(0, Math.min(1, -(a[0] * ax + a[1] * ay) / Math.max(1e-9, ax * ax + ay * ay)));
          const d = Math.hypot(a[0] + ax * t, a[1] + ay * t);
          if (d > PICK_PX) continue;
          const pa: Vec3 = [e[i * 6]!, e[i * 6 + 1]!, e[i * 6 + 2]!], pb: Vec3 = [e[i * 6 + 3]!, e[i * 6 + 4]!, e[i * 6 + 5]!];
          const along = (s: number): Vec3 => [pa[0] + (pb[0] - pa[0]) * s, pa[1] + (pb[1] - pa[1]) * s, pa[2] + (pb[2] - pa[2]) * s];
          found.push({ object: o, item: cage.edgeKeys[i]!, d, at: [along(t), along(0.25), along(0.75)] });
        }
      }
    }
    found.sort((x, y) => x.d - y.d);
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld).toArray();
    for (const f of found.slice(0, VISIBLE_TESTS_MAX)) {
      if (!this.index || f.at.some((p) => this.index!.visible(eye, p))) return { object: f.object, item: f.item };
    }
    return null;
  }

  /** A click in point or edge mode: the screen's nearest taken (added, or flipped with `toggle`); a miss without it clears. */
  private pickOnScreen(ndc: Vector2, under: GeoObject | null, op: PickOp): void {
    const near = this.screenNearest(ndc, under);
    if (op === 'only') { this.sel.objects.clear(); this.sel.items.clear(); }
    if (!near) { this.lastEdgePick = null; return; }
    this.lastEdgePick = this.sel.mode === 'edge' ? { id: near.object.id, key: near.item as string } : null;
    let set = this.sel.items.get(near.object.id);
    if (!set) { set = new Set(); this.sel.items.set(near.object.id, set); }
    this.sel.objects.add(near.object.id);
    if (op === 'toggle' && set.has(near.item)) set.delete(near.item); else set.add(near.item);
  }

  /**
   * Edges lit (a hover's, a selection's) hidden behind the geometry as the Wireframe is: its depth offset through its own
   * wireframe path (each edge a-b a triangle a-b-a), in `color` -- not drawn over walls (the occluded-pick fix).
   */
  private edgeHighlight(pairs: number[], color: number): Object3D {
    return this.thickLines(pairs, color, EDGE_PX);
  }

  /**
   * Line segments `pairs` (xyz xyz each), `px` CSS pixels wide whatever the range (`Line2NodeMaterial`, screen space),
   * drawn over the geometry (`depth` false) so a hovered or selected line is never lost in it.
   */
  private thickLines(pairs: ArrayLike<number>, color: number, px: number, depth = false, opacity = 1): Object3D {
    return thickLines(pairs, color, px, depth, opacity);
  }

  /**
   * An object's outline: the edges of `faces` that bound them (one face) or turn a corner (their two faces' normals more
   * than 20 degrees apart) -- a box's twelve, a wall's frame -- or null past `OUTLINE_EDGES_MAX` (a terrain's).
   */
  private featureEdges(o: GeoObject, faces: readonly number[]): number[] | null {
    const m = o.mesh;
    // `edgeMap`'s edges, in its order, by number rather than by name, given up on as soon as there are too many to outline
    // (performance, 2026-12-05: a whole disc world's 21 ms named, to be refused).
    const nv = m.verts.length / 3;
    const edges = new Map<number, { a: number; b: number; faces: number[] }>();
    for (const f of faces) {
      const cs = m.faces[f]!.corners;
      for (let i = 0; i < cs.length; i++) {
        const a = m.cVert[cs[i]!]!, b = m.cVert[cs[(i + 1) % cs.length]!]!;
        if (a === b) continue;
        const lo = a < b ? a : b, hi = a < b ? b : a, k = lo * nv + hi;
        const e = edges.get(k);
        if (e) e.faces.push(f);
        else {
          if (edges.size >= OUTLINE_EDGES_MAX * 4) return null;
          edges.set(k, { a: lo, b: hi, faces: [f] });
        }
      }
    }
    const out: number[] = [];
    let n = 0;
    for (const e of edges.values()) {
      if (e.faces.length === 2) {
        const a = faceNormal(m, e.faces[0]!), b = faceNormal(m, e.faces[1]!);
        if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > 0.94) continue;
      }
      if (++n > OUTLINE_EDGES_MAX) return null;
      out.push(...vertPos(m, e.a), ...vertPos(m, e.b));
    }
    return out.length ? out : null;
  }

  private hoverFaces(positions: Float32Array, opacity: number, color = HOVER): Mesh {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(positions, 3));
    const m = new Mesh(g, new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: 2 }));
    m.renderOrder = 11;
    return m;
  }

  /** `depth`: hidden behind the geometry (an object's cage), else drawn over all (the one edge a click takes). */
  private hoverLines(positions: ArrayLike<number>, opacity: number, color = HOVER, depth = false): Object3D {
    return this.thickLines(positions, color, OUTLINE_PX, depth, opacity);
  }

  /** Square handles (`PointsMaterial` draws a square a point); `depth` as `hoverLines`'. */
  private hoverPoints(p: ArrayLike<number>, size: number, color = HOVER, depth = false): Points {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(p), 3));
    const pts = new Points(g, new PointsMaterial({ color, size, sizeAttenuation: false, depthTest: depth, transparent: true }));
    pts.renderOrder = 12;
    return pts;
  }

  private onPointerUp(e: PointerEvent): void {
    if (!this.active) return;
    if (this.brushAdjust && e.pointerId === this.brushAdjust.id) { this.brushAdjust = null; e.stopImmediatePropagation(); this.hoverKey = ''; this.drawHover(); return; }
    if (this.lineDrag && this.lineDrag.pointerId === e.pointerId) { this.lineUp(); return; }
    if (this.block && this.block.phase === 'base' && this.block.pointerId === e.pointerId) { this.blockUp(e); return; }
    if (this.handleDrag && this.handleDrag.pointerId === e.pointerId) { this.handleUp(e); return; }
    if (this.stroke && this.stroke.pointerId === e.pointerId) { this.endStroke(); return; }
    if (this.vstroke && this.vstroke.pointerId === e.pointerId) { this.endVertexStroke(); return; }
    if (this.sstroke && this.sstroke.pointerId === e.pointerId) { this.endSculptStroke(); return; }
    const press = this.press;
    if (press && press.pointerId === e.pointerId && e.button === 0) {
      this.press = null;
      this.marqueeBox?.hide();
      if (press.painting && press.rect) {
        // A plain rectangle starts the selection afresh; Shift's adds to it, Ctrl's takes out of it.
        this.selectInRect(screenRectOf(press.x, press.y, e.clientX, e.clientY), press.ctrl ? 'remove' : press.shift ? 'add' : 'only');
        this.drawSelection();
      } else if (press.painting) this.drawSelection();
      else this.clickPick(press.ndc, press.ctrl ? 'toggle' : press.shift ? 'add' : 'only');   // Ctrl toggles, Shift adds
      return;
    }
    if (!this.gizmo.dragging) return;
    const n = this.ndc(e);
    this.drive.pointerUp({ x: n.x, y: n.y, button: 0 });
  }

  /**
   * The shortcut list's scopes in force here (`../shortcuts`): the selection mode's, and a running tool's. The page reads
   * them (`../keys` `ForgeKeyState.geometryScopes`) so a key Geometry mode has a command on is never a General one.
   */
  shortcutScopes(): ShortcutScope[] {
    if (!this.active) return [];
    const out: ShortcutScope[] = [`geo:${this.sel.mode}` as ShortcutScope];
    if (this.knifeOn) out.push('tool:knife');
    if (this.lineTool) out.push('tool:line');
    if (this.lineTool === 'clip') out.push('tool:clip');
    if (this.poly || this.polyOn) out.push('tool:polygon');
    else if (this.block || this.blockOn) out.push('tool:create');
    if (this.tool !== 'select') out.push('tool:paint');
    return out;
  }

  /** Whether key event `e` is command `id`'s (`../shortcuts`). */
  private is(id: string, e: KeyboardEvent): boolean { return isShortcut(id, e); }

  private onKey(e: KeyboardEvent): void {
    if (!this.active || this.deps.matchHeld() || scrubbing(this.deps.doc) || keysPaused()) return;
    // Esc while sizing the brush: the radius and strength it started with back.
    if (this.brushAdjust && e.code === 'Escape') {
      const a = this.brushAdjust;
      this.setBrushValues(a.vertex, a.r0, a.s0);
      this.brushAdjust = null;
      this.stop(e);
      return;
    }   // the shortcut editor's keys are its own     // a Transform field's drag: its keys are its own (`../scrub`)
    // A field being typed in keeps its keys; a box or a button (the mode's own Props, its tools) does not.
    const t = e.target as HTMLElement | null;
    const typing = !!t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable
      || (t.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'range'].includes((t as HTMLInputElement).type)));
    if (typing) return;
    // While the camera navigates, its fly keys are its (the shortcut list's Camera commands).
    const plain = chordOf({ code: e.code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false });
    if (this.deps.navigating() && !e.ctrlKey && !e.metaKey && !e.altKey && plain && commandsOn(plain, ['fly']).length) return;
    // Nor any Ctrl+ or Shift+ command of Geometry mode's while it navigates (the Forge's owner (OT.R112), 2026-12-05: "when I am in
    // rmb(flying), disable all the ctrl + key and shift + key commands"): undo and redo are the page's (`../keys`).
    if (this.deps.navigating() && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    // A running tool's keys first (the shortcut list's Running tools).
    if (this.knifeOn) {
      if (this.is('knife.loop', e)) {
        this.knifeLoop = !this.knifeLoop;
        const key = keyLabel('knife.loop');
        this.deps.say(this.knifeLoop ? `Knife loop mode: point at an edge to see the loop through it, click to cut it${key ? ` (${key}: back to points)` : ''}` : `Knife: points mode${key ? ` (${key}: loop mode)` : ''}`);
        this.drawKnife(); this.stop(e); return;
      }
      if (this.is('knife.apply', e)) { this.knifeApply(); this.stop(e); return; }
      if (this.is('knife.back', e)) { this.knifePts.pop(); this.drawKnife(); this.stop(e); return; }
      if (this.is('knife.cancel', e)) { if (this.knifePts.length) { this.knifePts = []; this.drawKnife(); } else this.setKnife(false); this.stop(e); return; }
    }
    if (this.lineTool) {
      if (this.is('line.apply', e)) { this.lineApply(false); this.stop(e); return; }
      if (this.is('line.applyStay', e)) { this.lineApply(true); this.stop(e); return; }
      if (this.is('line.cancel', e)) { if (this.line) { this.line = null; this.lineCache = null; this.drawLineTool(); } else this.setLineTool(null); this.stop(e); return; }
      if (this.lineTool === 'clip' && this.is('clip.cycle', e)) { this.setClipKeep((this.clipKeep() + 1) % 3); this.stop(e); return; }
    }
    if (this.poly) {
      if (this.is('polygon.cancel', e)) { this.polyCancel(); this.stop(e); return; }
      if (this.is('polygon.close', e)) { if (this.poly.phase === 'points') this.polyClose(); else this.polyCommit(); this.stop(e); return; }
      if (this.is('polygon.back', e) && this.poly.phase === 'points') { this.polyBack(); this.stop(e); return; }
    }
    if ((this.block || this.blockOn) && this.is('create.cancel', e)) { if (this.block) this.blockCancel(); else this.setBlockOn(false); this.stop(e); return; }
    if (this.block?.phase === 'height' && this.is('create.make', e)) { this.blockCommit(); this.stop(e); return; }
    if (this.tool !== 'select' && this.is('paint.back', e)) { this.setTool('select'); this.stop(e); return; }   // Paint or Sample: back to Select
    if (this.is('geo.applyTexture', e)) { if (!e.repeat) this.quickTexture(); this.stop(e); return; }
    // The selection modes.
    for (const m of MODES) if (this.is(`geo.mode.${m.mode}`, e)) { this.setMode(m.mode); this.stop(e); return; }
    // Copy, Cut and Paste: the geometry's own in this mode (`command`).
    for (const [id, c] of GEO_COMMANDS) if (this.is(id, e)) { if (!e.repeat) this.command(c); this.stop(e); return; }
    if (this.is('geo.selectAll', e)) { this.selectAll(false); this.stop(e); return; }
    if (this.is('geo.invert', e)) { this.selectAll(true); this.stop(e); return; }
    // The edit tools, in the mode they apply in (the reference editor's keys by default).
    if (!this.shapeLocked && !e.repeat) {
      const tool = this.toolKey(e);
      if (tool) {
        if (tool === 'ribs') { this.selectRibs(); this.stop(e); return; }
        const why = EDIT_TOOL_MODES[tool]?.includes(this.sel.mode) ? this.toolBlocked(tool) : `not in ${modeWord(this.sel.mode)} mode`;
        if (why !== null && tool !== 'knife') this.deps.say(`${this.buttons.get(tool)?.dataset['title']?.split(':')[0] ?? tool}: ${why}`, true);
        else this.buttons.get(tool)?.click();
        this.stop(e);
        return;
      }
    }
    // Delete removes (a hole where faces went), Dissolve merges the faces round it.
    const del = this.is('geo.delete', e), dissolve = this.is('geo.dissolve', e) && this.sel.mode !== 'object';
    // The Texture and Vertex Paint layers: Delete takes any selection there (2026-12-04), Dissolve nothing.
    if (dissolve && this.shapeLocked) { this.stop(e); return; }
    if (del) { this.deleteSelection(); this.stop(e); return; }
    if (dissolve) { this.dissolveSelection(); this.stop(e); return; }
    if (this.is('geo.back', e) && !(e.code === 'Escape' && this.deps.doc.pointerLockElement)) {
      // Back steps out one thing at a time: the selection, then -- nothing selected, no tool -- out of Point, Edge or Face
      // mode to Object mode (the Forge's owner (crispy, OT.R112), 2026-11-19: "nothing is selected and no tool is selected, pressing esc should
      // make us go to geometry object mode").
      const empty = [...this.sel.items.values()].every((x) => x.size === 0) && (this.sel.mode !== 'object' || this.sel.objects.size === 0);
      if (empty && this.sel.mode !== 'object') this.setMode('object');
      else { this.sel = emptySelection(this.sel.mode); this.drawSelection(); }
      this.stop(e);
    }
  }

  /** The Edit tool a key chooses in the current mode (`onKey`; the shortcut list's Geometry commands), or null. */
  private toolKey(e: KeyboardEvent): string | null {
    const scope = `geo:${this.sel.mode}` as ShortcutScope;
    for (const [id, tool] of GEO_TOOL_KEYS) {
      if (shortcutCommand(id)?.scopes.includes(scope) && this.is(id, e)) return tool;
    }
    return null;
  }

  /**
   * Select All / Invert Selection (the reference editor's Ctrl+A and Ctrl+I; the Forge's owner (crispy, OT.R112), 2026-11-20: buttons in the
   * Select section and rows in the Edit menu too). Object mode: every object on the layer that is shown -- or, inverted,
   * those not selected now. Point, Edge and Face mode: every point, edge or face of the objects the selection is in, or
   * those of them not selected now.
   */
  selectAll(invert: boolean): void {
    if (!this.geo || !this.active) return;
    const mode = this.sel.mode;
    if (mode === 'object') {
      const all = this.geo.objects.filter((o) => !this.isHidden(o)).map((o) => o.id);
      const next = invert ? all.filter((id) => !this.sel.objects.has(id)) : all;
      this.sel = emptySelection('object');
      for (const id of next) this.sel.objects.add(id);
      this.drawSelection();
      this.deps.say(`${invert ? 'Inverted' : 'Selected all'}: ${next.length} object${next.length === 1 ? '' : 's'}`);
      return;
    }
    if (!this.sel.objects.size) { this.deps.say(`${invert ? 'Invert' : 'Select all'}: select something in an object first`, true); return; }
    for (const id of this.sel.objects) {
      const o = this.objectById(id);
      if (!o) continue;
      const faces = objectFaces(o);
      const all: (number | string)[] = mode === 'face' ? faces
        : mode === 'edge' ? [...edgeMap(o.mesh, faces).keys()]
        : [...new Set(faces.flatMap((f) => faceVerts(o.mesh, f)))];
      const now = this.sel.items.get(id) ?? new Set();
      this.sel.items.set(id, new Set(invert ? all.filter((x) => !now.has(x)) : all));
    }
    this.drawSelection();
  }

  private stop(e: KeyboardEvent): void {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}

export type { Vector3 };

/**
 * An Edit tool's setting (the Forge's owner (crispy, OT.R112), 2026-11-19: "for each tool can you add parameteric values we can change ...
 * similar [to] the create objects ... in real time"): a number, starting at `value` -- or at the grid step times `grid`
 * (a metre with no grid), or a metre times `metre` -- in [`min`, `max`] by `step`.
 */
/** `options`: a choice, its value the option's index; `when`: shown only while another setting has that value. */
interface ToolSetting { key: string; label: string; min: number; max: number; step: number; note: string; unit?: 'u'; value?: number; grid?: number; metre?: number; options?: readonly string[]; when?: { key: string; is: number } }
/** The Displacement layer's Displace setting an agent may give (`agentTool`): its Subdivisions list's value for that run. */
const SCULPT_AGENT_SETTINGS: Readonly<Record<string, readonly ToolSetting[]>> = {
  displace: [{ key: 'subdivisions', label: 'Subdivisions', min: DISPLACEMENT_POWER_MIN, max: DISPLACEMENT_POWER_MAX, step: 1, value: DISPLACEMENT_POWER_DEFAULT, note: 'The level the faces are displaced at, or re-levelled to: 2^level cells a side' }],
};
/** Each parametric Edit tool's settings (a browser adaptation, FG.R2; the reference editor's tool panels' values). */
const TOOL_SETTINGS: Readonly<Record<string, readonly ToolSetting[]>> = {
  bevel: [
    { key: 'width', label: 'Width', min: 0.01, max: 10000, step: 0.25, unit: 'u', grid: 1, note: 'How far the bevel reaches from the edge, along each face (held under half their edges)' },
    { key: 'segments', label: 'Segments', min: 1, max: 16, step: 1, value: 1, note: 'Faces across each bevel: 1 a flat chamfer, more a curve' },
    { key: 'shape', label: 'Shape', min: 0, max: 1, step: 0.05, value: 1, note: 'With more than one segment: 0 straight across, 1 a round curve into the corner' },
  ],
  inset: [
    { key: 'amount', label: 'Amount', min: 0.01, max: 10000, step: 0.25, unit: 'u', grid: 1, note: 'How far the faces shrink in (held under half their border\'s shortest edge)' },
    { key: 'steps', label: 'Steps', min: 1, max: 8, step: 1, value: 1, note: 'Rings between the old outline and the new, the amount shared evenly' },
  ],
  extrude: [
    { key: 'distance', label: 'Distance', min: 0.01, max: 10000, step: 0.25, unit: 'u', metre: 1, note: 'How far the faces are pulled out along their normal' },
  ],
  subdivide: [
    { key: 'cutsX', label: 'Cuts X', min: 0, max: 16, step: 1, value: 1, note: 'Cuts across the face\'s first and third sides' },
    { key: 'cutsY', label: 'Cuts Y', min: 0, max: 16, step: 1, value: 1, note: 'Cuts across its second and fourth sides' },
  ],
  subdivideEdges: [
    { key: 'cuts', label: 'Cuts', min: 1, max: 16, step: 1, value: 1, note: 'New points along each edge, evenly spaced' },
  ],
  loopcut: [
    { key: 'cuts', label: 'Cuts', min: 1, max: 16, step: 1, value: 1, note: 'New loops across the ring, evenly spaced' },
  ],
  thicken: [
    { key: 'amount', label: 'Amount', min: 0.01, max: 10000, step: 0.25, unit: 'u', grid: 1, note: 'How thick: the back this far behind the faces' },
  ],
  extend: [
    { key: 'amount', label: 'Amount', min: 0.01, max: 10000, step: 0.25, unit: 'u', grid: 1, note: 'How far out the new edges go, in the plane of each edge\u2019s face' },
  ],
  merge: [
    { key: 'range', label: 'Range', min: 0, max: 2, step: 1, value: 0, options: ['Everything', 'Grid', 'Fixed'], note: 'Which selected points merge: all of them into one, those within the grid step of each other, or those within Distance' },
    { key: 'distance', label: 'Distance', min: 0.01, max: 10000, step: 0.1, unit: 'u', value: 0.1, when: { key: 'range', is: 2 }, note: 'With Range Fixed: points nearer each other than this merge' },
  ],
  bridge: [
    { key: 'segments', label: 'Segments', min: 1, max: 16, step: 1, value: 1, note: 'Rings along a bridge between two faces' },
  ],
};
/** Where the Edit tools' settings are kept in this browser (a browser adaptation, FG.R2: a viewer's own preference). */
const TOOL_SETTINGS_KEY = 's2u-forge-tool-settings';
function readToolSettings(): Record<string, Record<string, number>> {
  try {
    const raw = JSON.parse(pageSettings.get(TOOL_SETTINGS_KEY) ?? 'null') as unknown;
    return raw && typeof raw === 'object' ? raw as Record<string, Record<string, number>> : {};
  } catch { return {}; }
}
function writeToolSettings(all: Record<string, Record<string, number>>): void {
  pageSettings.set(TOOL_SETTINGS_KEY, JSON.stringify(all));   // refused: this visit's alone
}

/** Where Create's shape settings are kept in this browser (a browser adaptation, FG.R2: a viewer's own preference). */
const SHAPE_SETTINGS_KEY = 's2u-forge-shape-settings';
/** The kept shape settings (none where the storage is shut or the record unreadable); `shapeSettings` checks each on use. */
function readShapeSettings(): Partial<Record<BlockShape, ShapeSettings>> {
  try {
    const raw = JSON.parse(pageSettings.get(SHAPE_SETTINGS_KEY) ?? 'null') as unknown;
    return raw && typeof raw === 'object' ? raw as Partial<Record<BlockShape, ShapeSettings>> : {};
  } catch { return {}; }
}
function writeShapeSettings(all: Partial<Record<BlockShape, ShapeSettings>>): void {
  pageSettings.set(SHAPE_SETTINGS_KEY, JSON.stringify(all));   // refused: this visit's alone
}

/** The own collision a copy carries (`copyWithHull`) until it is made (`addCopy`): a copy's, by the copy, gone with it. */
const copyHulls = new WeakMap<GeoObjectCopy, EditMesh>();
