import { prepareWorldFrustum } from './worldFrustum';
import {
  groupLodPool, groupLodPoolGapless, lodPoolCensus, lodPoolRule, lodPoolShape, makeLodPool, type LodPool, type LodPoolDraw, type LodPoolStats,
} from './lodPool';
import { HeldBandMesh, setHeldBandEye, type HeldBand } from './heldBand';
import { tagHeldOrder } from './bodyNodeOrder';
import { runMembersOf, setRunPieces, type RunPiece } from './runMembers';
import {
  HELD_SHADOW_TEXTURE, heldCanBlend, heldMergeKey, heldMergeOn, heldOrderExempt, heldRuns, heldTexSlots, mergeHeldParts, type HeldKeyFacts,
} from './heldMerge';
import { drawPlaces, mergePropRun, PROP_RUN_DRAW, PROP_RUN_MEMBER, propBindsPass, propRunKey, propRuns, worldMergeOn } from './worldMerge';
import { pageDeviceClass, type DeviceClass } from './deviceClass';
import {
  Box3, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, CustomBlending, DataTexture, DoubleSide, DstColorFactor,
  FrontSide, Group, type Object3D, InstancedBufferAttribute, InstancedMesh, InterleavedBufferAttribute, LessEqualDepth, LinearFilter, LinearMipmapLinearFilter, LineSegments, Matrix4, Mesh,
  NearestFilter, NoColorSpace, OneFactor, OneMinusSrcAlphaFactor, Quaternion, RGBAFormat, RepeatWrapping, SrcAlphaFactor,
  Texture, Vector2, Vector3, ZeroFactor,
} from 'three';
import type { Blending, BlendingDstFactor, BlendingSrcFactor, Camera, Scene } from 'three';
import { LineBasicNodeMaterial, MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import {
  attribute, cameraPosition, cross, dFdx, dFdy, float, fract, fwidth, log2, mix, smoothstep, materialReference, modelViewMatrix, normalWorld, positionView, positionWorld,
  renderGroup, select, texture as textureNode, uniform, uv, varying, vec3, vec4, vertexColor,
} from 'three/tsl';
import { buildGrid, cellAt, GameFrameAccumulator, lodDrawn, lodIsLast, lodOpacity, lodVisible, scaledRangeSq, type LodBand } from '@s2u/scene';
import { centreOf, centroidsOf } from '@s2u/mesh';
import { DEFAULT_RENDER_VIEW, type RenderView } from './zoom';
import { extendFar, extendFog } from './fog';
import {
  detailDrawState, detailRenderOrder, alphaPassState, drawState, gsMipLod, materialSpec, mipChain, type GsMipLod,
  type DetailSpec, type DrawState, type Factor, type MaterialSpec, type TextureFlags,
} from './materialSpec';
import { alphaPassOrder, engineOrder, inAlphaPass } from './engineOrder';
import { ALPHA_PASS_REST_ORDER, alphaDetailOrder, alphaEnvOrder, alphaItemOrder, type AlphaPassSource } from './alphaInterleave';
import { under } from './mapMeta';
import { sceneChainDrawn } from './regionCull';
import { addNodePath, indexNodePaths, removeNodePath } from './nodePathIndex';
import { facadeAlphaKey, FacadeRelight, turnFacade } from './facade';
import { onShadowSoftChange, shadowFactor, shadowSoftTaps } from './charShadow';
import { rootShadeOf } from './rootShade';
import { experimentalAssets, onExperimentalAssetsChange } from './experimentalAssets';
import {WorldTextureSampling, worldSamplingNames} from './experimentalWorldSampling';
import { nightLit } from './nightVision';
import { bandStep } from './sceneScroll';
import { UV_GRID_EDGE_PX, uvGridImage } from './uvChecker';
import { fadeMaterial, fadePhase } from './lodFade';
import type { Rgba } from '@s2u/gs';
import { applyLighting, applyUnbaked, brightenOf, directionalShare, EDITOR_LIGHT_DIRECTION, EDITOR_SHADE_FLOOR, UNBAKED_UNTEXTURED_GREY, colourSlotsOf, DEFAULT_LIGHTING, type Lightable, type Lighting } from './lighting';
import { interleaveWorldVertices, WORLD_COLOUR_OFFSET, WORLD_VERTEX_STRIDE } from './worldVertices';
import type { LoadedMap, LoadedMesh } from './loadMap';
import {TexturePackTarget} from './texturePackRuntime';
import {packSourcesFor} from './texturePackSources';
import { cloneMappedModel, hasMappedModel } from './modelPackHook';
import { craneRides } from './cranes';
import {hdTextures} from './hdTexturePack';
import { releaseWorldInstancing, WorldMeshMaterial } from './worldInstancing';
import { LOD_POOL_CAP, releasePoolBuffers } from './lodPoolExact';
import { SKY_DOME_TEXTURE_ADAPTATION } from './forge/skyDome';

/**
 * `gs` decodes a texture's rows bottom-up, which is also what GL calls V = 0, so the data goes to the GPU
 * as it comes out of the decoder and the UVs go up unchanged. `DataTexture` defaults to this; the constant
 * is here so the one thing to change, if a screenshot ever comes out mirrored top to bottom, is visible.
 */
const FLIP_Y = false;

/** A drawn map: the placed group, what it cost, and the extent the camera can frame. */
export interface WorldView {
  /** Local experiment; no requests or source scan until explicitly enabled by the testroom. */
  texturePack?: TexturePackTarget;
  /**
   * The group, **empty** when `buildWorld` returns. Every drawn object is waiting in one of the two
   * reveal queues below, because the expensive part of showing a map is not building it -- it is the
   * first frame that draws it, when three uploads each texture and geometry and compiles each program.
   */
  group: Group;
  /** The world's own meshes, one task each. What the first paint of a new map waits for. */
  revealWorld: (() => void)[];
  /** The props, the flares and the line strips. These arrive behind the world, over further frames. */
  revealProps: (() => void)[];
  /**
   * The objects `revealWorld` and `revealProps` add, in their order: what the page compiles off-screen before each
   * reveal (`ViewerRenderer.prepare`), so no program is linked by the draw that first meets it.
   */
  worldObjects: Object3D[];
  propObjects: Object3D[];
  triangles: number;
  /** The extent of everything queued, accumulated as it was built rather than read off the group. */
  box: Box3;
  /** How many of the group's draws are drawing without a texture: the highlight's subject, counted. */
  untextured: number;
  /** How many draws are drop shadows, and how many are alternate states -- what the two toggles govern. */
  shadowDraws: number;
  alternateDraws: number;
  /** How many draws carry a detail pass (`setDetail`): what `tools/map-health.ts` lists per map. */
  detailDraws: number;
  /**
   * XBOX-PERF piece 2, T1 (`./lodPool`, an instrument, a browser adaptation): what the level-of-detail pool holds now --
   * the pools built (none with its switch off) and the members they draw -- beside every per-placement banded draw the
   * world built and the pools each grouping rule would make of them. Reads; changes nothing.
   */
  lodPoolStats?(): LodPoolStats;
  /**
   * XBOX-PERF piece 2, T5 (`./lodPool`, a browser adaptation): the world's scene has been warmed -- from here the pools
   * sync. Before it nothing is pooled, so the warm (which shows every object, not its layers) compiles every member's
   * own draw. Called by the match's warm settle (`./matchMount`) and the dev page's warmed world (`./main`); with the
   * pool's switch off there are no pools and it changes nothing.
   */
  startLodPool?(): void;
  /**
   * A white wireframe drawn over every mesh, the materials themselves unchanged (a browser adaptation, the Forge's Draw
   * menu): the overlay is made the first time it is shown (`makeWireframeOverlays`), so a world never shown it builds none.
   */
  setWireframe(on: boolean): void;
  /** Shows or hides texture samples without changing the wireframe overlay. */
  setTextured(on: boolean): void;
  /**
   * The Forge's UV checker (`./uvChecker`): every textured surface a checker laid by its own coordinates, the detail and
   * env passes hidden. Only a view built with `BuildWorldOptions.editorLight`; elsewhere a no-op.
   */
  setUvChecker(on: boolean): void;
  /**
   * Shows or hides the solid draws (a browser adaptation, the Forge's Draw menu's Geometry; the owner, 2026-11-11): off,
   * the world's meshes, lines, detail and environment passes are not drawn, and the wireframe overlay still is -- the
   * topology alone. On by default; the game never turns it off.
   */
  setGeometry(on: boolean): void;
  /**
   * The world's own draws (`worldObjects`: the world chunks, their detail and environment passes, their wireframe
   * overlays) drawn or not, the props kept as they are -- the forge geometry editor's (a browser adaptation, FG.R2): its
   * own view stands in for the world once it is edited or quick-hidden. A state of the view, so a later refresh of its
   * visibility (`setPlacementActive`, `setNodeCut`, a display switch) keeps it, where a bare `visible = false` on the
   * objects was put back by the next one (the Forge's owner (crispy, OT.R112), 2026-11-24: quick hide on a native map "doesn't hide the geometry").
   * On by default; the game never turns it off.
   */
  setWorldShown(on: boolean): void;
  /**
   * The Forge's own [browser adaptation, FG.R2; the owner, 2026-12-19: "use blizzards sky and fog"]: the draws that pass
   * `test` not drawn -- a world draw by its texture name (`model` null), a prop's by its texture and its entry's model
   * name (the editor hides a disc map's own sky, world parts and props, while another map's dome stands in for it,
   * `./forge/skyDome` `hideOwnSky`); null, every one drawn again. A state of the view, as `setWorldShown`; the game never
   * sets it.
   */
  setWorldPartsHidden(test: ((textureName: string, model: string | null) => boolean) | null): void;
  /**
   * The sky's clouds at `k` times their own drift (the Forge's cloud speed, `LayoutSettings.cloudSpeed`): every scrolling
   * band of a sky or cloud texture (`SKY_DOME_TEXTURE_ADAPTATION`); 1 the map's own.
   */
  setSkyScrollScale(k: number): void;
  /** Whether any sky or cloud texture of the world scrolls (a cloud speed has something to move). */
  skyScrolls(): boolean;
  /** On, the world drawn unbaked (`applyUnbaked`): no light rig on any part, and every vertex's RGB at unity (a flat grey with the textures hidden), its alpha kept. */
  setUnlit(on: boolean): void;
  /**
   * The Forge's vertex paint (a browser adaptation; the game has no editor): each part's drawn colours lit again from its
   * `colors` (the baked `record2`), which the paint edited in place -- through `applyLighting` as at the build, so a node
   * the engine lights is lit over its new bake and every other one copies it.
   */
  recolour(parts: ReadonlySet<LoadedMesh>): void;
  /**
   * Paints the meshes that are drawing without a texture magenta -- the ones whose name was not in the
   * map's `TXR` archive, and the ones whose packets cited no name at all. Both are invisible faults
   * otherwise: an untextured mesh in vertex colour alone looks like dim geometry, not like a diagnostic.
   */
  setUntexturedHighlight(on: boolean): void;
  /**
   * Whether a texture whose alpha is a *ramp* is blended with the equation its bind packet asks for
   * rather than punched out at a threshold (`./materialSpec`). On by default; off restores the cutout,
   * which sorts perfectly and looks wrong.
   */
  setBlendGraded(on: boolean): void;
  /**
   * The engine's draw order (W1.2), or three's. On, every draw goes out in the order `CPipe::RenderWorld`
   * issues it -- the grid walked ring by ring outward from the camera's cell, the alpha pass after the
   * last ring (`./engineOrder`: the drop shadows, the flares and glows, the windows, far to near) -- as its
   * `renderOrder`, in the opaque list, writing depth under every blend as the console did (research 26
   * section 2; `drawState` in `./materialSpec`). The walk is recomputed when the camera crosses into
   * another cell, the alpha pass every frame. Off, the draws keep the scene walk's own order (the engine
   * sorts nothing but its alpha pass: `restOrder`), blended draws in three's transparent list, depth
   * written under them as the console's walk writes it (NU-15 B1, research 330; was "with no depth
   * written", which let the env pass show through FISH HOOK's blended slopes), and the alpha pass after
   * them all, writing none, where three's back-to-front sort is the console's
   * (research 82 round 5). **Off by default** until the sweep and the poses clear it (W1.R3). The LOD
   * fade twins stay in the transparent list either way (W1.3, `./lodFade`), and a detail pass is drawn
   * right after its base in either (`detailRenderOrder`).
   */
  setEngineOrder(on: boolean): void;
  /**
   * The drop shadows: the quads under props and the baked shadow patches on the ground, every draw
   * whose texture is a `shadow*.tif`. Drawn as the engine's decal pass draws them -- source alpha,
   * no depth written, after the world, nudged off the ground by a polygon offset -- whatever the
   * draw-order mode. On by default.
   */
  setShadows(on: boolean): void;
  /**
   * The alternate states (`LoadedMesh.alternate`): a destructible's remains and debris, a lamp's
   * unlit copy, the far LOD copies. Hidden by default, because drawn over the state the map opens in
   * they z-fight with it; on shows what else the graph holds. MAP-02: a debug view over `setNodeActive` --
   * on, everything is drawn whatever the world's state; off, the state is drawn again.
   */
  setAlternate(on: boolean): void;
  /**
   * MAP-02 (`./worldState`, research 209 s8): draws (`on`) or hides every placement at or under the scene node `path`
   * (its own path, or one starting `path/` or `path=`) -- a mesh of its own, one instance of a shared draw (its matrix
   * zeroed while hidden, the others drawn), or a world chunk drawn apart for a path zAnim names
   * (`LoadedMesh.switchPath`). What the world's state turns on and off (`WorldHooks.visible`). Returns how many
   * placements it reached.
   */
  setNodeActive(path: string, on: boolean): number;
  /**
   * FG-17 (the forge's hide; a browser adaptation): ONE placement switched by its `<prop entry>:<placement>` key -- the
   * switch `setNodeActive` flips by path, for a placement whose path others share. Returns how many it reached (0 or 1).
   * Every part of the placement (one draw per texture) is switched together (FG-23), and its line strips, merged into the
   * world's line groups, collapsed while hidden (FG-32, `LoadedLineGroup.spans`).
   */
  setPlacementActive(key: string, on: boolean): number;
  /**
   * PB-9b (research 284 s1, s8): draws every placement at or under the scene node `path` that is a mesh of its own (a
   * world chunk drawn apart, a single or LOD prop, a flare) at the node's opacity (+0x9c) -- under 1 with its material's
   * faded twin at the texture's own blend, the alpha scaled by it (`BASE_PULSE_DRAW_READING`), times a LOD copy's own
   * fade; 1 its own material again. What a scene program's `OBJECT_OPACITY_FROM_TO` writes (`WorldHooks.opacity`): the
   * bases' pulse outlines. An instance of a shared draw is not reached (one opacity a draw). Returns how many it reached.
   */
  setNodeOpacity(path: string, opacity: number): number;
  /**
   * LATER 782 (`SCROLL_MOTION_PLACEHOLDER`): the texture offset, in texture repeats, of every world chunk at or under the
   * scene node `path` that a program's `SCROLL_MOTION` scrolls (`LoadedMesh.scrollPath`) -- added to its texture
   * coordinates as `FUN_003bfee0` adds its steps to the visual's vertices (D:L313770-313839), beside a texture's own band
   * scroll. What `WorldHooks.scroll` writes: Fish Hook's washes and water. Each such chunk is drawn with a material of its
   * own (its path's). Returns how many materials it reached. Unrendered evidence only (unit tests of the offset's value).
   */
  setNodeUvOffset(path: string, u: number, v: number): number;
  /**
   * LATER 165: every placement at or under the scene node `path` -- a mesh of its own or one instance of a shared draw --
   * not drawn (`cut`) or drawn again: the node's opacity (+0x9c) at 0, which the draw walk multiplies down the node's
   * subtree (`FUN_00336a10` / `FUN_00336980` D:L235028-235058) and under which a visual is not drawn at all (at or below
   * 1/128: `FUN_003374c0` D:L235418-235437). A switch of its own beside the world's state's (`setNodeActive`): a turret's
   * parts hidden in its THERMAL view (`FUN_003aa020` D:L300960-300993) and shown again leave the world's state as it was.
   * Returns how many placements it reached.
   */
  setNodeCut(path: string, cut: boolean): number;
  /**
   * SCENE-REGION-GATE (`./regionCull` `sceneChainDrawn`; research 436 s10; reading, pending review): the scene walk's
   * region gate on the nodes a program holds at the camera (`MapMeta.motion.regionGated`,
   * `SCENE_REGION_GATE_SCOPE_READING`) -- `mask` the camera's region mask as the page framed it this frame
   * (`RegionCull.mask`: the word of the floor under the shown body, bit 0, the eye's floor's word), or null when it framed
   * none (`SCENE_REGION_UNFRAMED_READING`: nothing gated). Every placement under a held node whose chain the mask refuses
   * is not drawn -- a mesh of its own, a world chunk, one instance of a shared draw -- and drawn again when a mask lets
   * it; a switch of its own beside the world's state's (`setNodeActive`) and the cut (`setNodeCut`). On the disc: MP81's
   * sky, not drawn from the drydock hall's pit, ledges, hook-3 bay floor and terrorist spawn end (their floors' words
   * lack its zone, 2), drawn from the roof, the two stair towers and the two ladder landings (0x1e, 0x16, 0x3e). Returns
   * how many held nodes it switched; a map with no such node, 0 always.
   */
  setRegionMask(mask: number | null): number;
  /**
   * Whether the GS `LINE_STRIP` geometry is drawn (SEMANTICS section 12). On by default: a strip is
   * drawn one pixel wide with the packet's texture running along it, which is what the hardware did.
   */
  setLineStrips(on: boolean): void;
  /**
   * Every line strip (a rope, a wire: merged by texture across the world and its props) cut from the view or drawn again
   * -- the forge's quick hide's, beside the Display menu's own switch (`setLineStrips`), which it never changes (a browser
   * adaptation: the editor's view alone).
   */
  setLineStripsCut(cut: boolean): void;
  /**
   * The detail pass (W1.6): a second draw over every surface whose texture's `mp<N>_lib.rdr` entry
   * carries a `detail` record -- the detail texture at `uv` times the surface's own, blended by the
   * record's `bmode`, fading out over its range, drawn after its base without writing depth
   * (`./materialSpec`, `DetailSpec`). The console's grain on the ground close up. On by default.
   */
  setDetail(on: boolean): void;
  /**
   * PF.R60 (`./detailDistance`, a browser adaptation over PF-30's gate, PF.R50): the detail distance factor -- a
   * distance multiplier, so each visual's gate range (the disc's, untouched) is multiplied by factor² on the GPU uniform. 1,
   * the original, until the caller sets it (the PS2 picture keeps 1; Modern and Experimental take the stored factor). It
   * stacks with the Experimental view's own Distance (`experimentalAssets.detailRangeSq`). A value that is not a positive
   * finite number reads 1.
   */
  setDetailDistance(factor: number): void;
  /** The detail distance factor in force (`setDetailDistance`). */
  readonly detailDistance: number;
  /**
   * The per-frame work, called once a frame before the render: turns the facades to the camera,
   * picks each LOD pair's copy by range, advances the scrolling textures, and -- with the engine order
   * on -- walks the grid again when the camera has crossed into another cell (`setEngineOrder`).
   *
   * A flare on disc is a single quad on a single plane -- `lightcage`'s `lightrays.tif` node is 4
   * vertices and 2 triangles, normal (0, 0.96, -0.24) -- so a fixed quad that nearly faces the sky is
   * edge-on from a standing player. The engine turns the nodes flagged `m_facade` (`facadeOf`); so
   * does this. `CVisual::DrawLOD` scales a LOD copy's opacity by the camera's range across its fades,
   * so a pair crosses over rather than switching; so does this (`lodOpacity`, `./lodFade`). A
   * `TextureScroll_Object` band adds its `du, dv` to a node's uvs; so does
   * this, a whole step a game frame (`SKY_SCROLL_TICKS_READING`: `du` is per second; `./sceneScroll` `bandStep`).
   *
   * `view` (ruling PF.R49, research 232 §1-§2; `RenderView` in `./zoom`, from `Zoom.renderView()`): every LOD range
   * squared is divided by `view.magnification` (`scaledRangeSq`, `LOD_SCALE_READING`: `FUN_00290aa0` D:L137045), so is
   * the detail gate's centroid range² (`detailSwitch`, PF-30), and the fog's far and the camera's far clip are
   * pushed out by `view.farExtra` (`extendFog`, `extendFar`: `FUN_001f1470` D:L53202-53255), restored at 0. Absent, it
   * is `DEFAULT_RENDER_VIEW` -- `{ 1, 0 }`, nothing changes. The last copy at a spot stays kept at every range
   * (`LOD_LAST_KEPT_RULING`, the owner's H92).
   */
  frame(camera: Camera, dt: number, view?: RenderView): void;
  /**
   * LATER 593 (`./alphaInterleave`): the alpha pass's keys for a particle system to draw its batches between, as `frame`
   * numbers the pass (with the engine order off) -- each item's range squared to its centroid times one over the last
   * frame's magnification (`+0x2c8`), far to near; null with the engine order on. Absent on a stand-in world.
   */
  readonly alphaPass?: AlphaPassSource;
  /**
   * DOORS (`./doors`): moves every prop placement at or under the scene node `path` (its own path, or one starting
   * `path/` or `path=`) by `delta`, a column-major 4x4 applied after the placement's own matrix from the disc -- the
   * door leaf's swing. The identity puts them back. Returns how many placements it moved.
   */
  moveNode(path: string, delta: ArrayLike<number>): number;
  /**
   * Chain Reaction (research 176 §9.2): turns every prop placement at or under `path` about that node's own X by
   * `angle` radians, on top of the translation `moveNode` already put there. The node's matrix becomes
   * `delta * base * Rx`, and a child keeps its rest offset from the node, so the hook's travel is not dropped.
   * Call it after `moveNode` on the parent. Returns how many placements it turned.
   */
  spinLocalX(path: string, angle: number): number;
  /**
   * EFFECTS (research 92 §6): hangs `object` -- a mark whose world-space triangles were made where the placement at
   * `path` stands now -- on that placement, so every later `moveNode` over it carries the object by the swing since
   * (its matrix = the new delta x the inverse of the delta it was made under). Returns the remover, or null when no
   * placement has that exact path. The game's decal list is the hit visual's own (`FUN_003b3800` 306396-306416; its
   * heads made by the loader `FUN_003b2ea0` 306133-306135), drawn with the node by inference (no draw site cited): a
   * mark on a door's leaf swings with the leaf.
   */
  attachToNode(path: string, object: Object3D): (() => void) | null;
  /**
   * LATER 277 (research 92 §6): `gone` is called once when the node `path` -- or one above it -- is switched off
   * (`setNodeActive(.., false)`): a mark filed in its hit visual's list goes with the node, removed
   * (`NODE_OFF_MARKS_READING`). The hold ends then, or by the returned release (the mark recycled, a new map).
   */
  holdOnNode(path: string, gone: () => void): () => void;
  /** Whether the flares are turned at all, for seeing the pose the disc actually holds. */
  setBillboards(on: boolean): void;
  /** Where the flares are, in world space -- for aiming a camera at one. */
  flarePositions(): [number, number, number][];
  /**
   * The Forge's (a browser adaptation, FG.R2): each flare -- a facade placement: a light's glow, the sun, the moon, a
   * star -- by its mesh's name, at its world place (the group's offset included), for marking and listing it.
   */
  flares?(): { name: string; at: [number, number, number] }[];
  /**
   * The Forge's (a browser adaptation): the flares drawn or not -- moved off the camera's layer, so a hidden glow is
   * neither drawn nor picked, whatever else shows or hides the mesh. Shown, the game's own picture.
   */
  setFlaresShown?(on: boolean): void;
  /** Each line-strip group's texture and world-space extent -- for aiming a camera at a rope. */
  lineGroups(): { texture: string | null; min: [number, number, number]; max: [number, number, number] }[];
  /**
   * The lighting. The brighten is a uniform on every material and costs nothing to move; a change of
   * rig, or of whether the rig is applied everywhere, re-runs the VU's lighting over every vertex
   * (`record2 * lit`, see `./lighting`), about a millisecond on the largest map.
   */
  setLighting(light: Lighting): void;
  /**
   * A held weapon by `ModelName` (W2.4; web sprint 4 M3: `LoadedMap.weapons`), in its own frame and outside `group`:
   * `./play` hangs it on its mount every frame. Built on first ask and kept (one object a model; a remote player
   * clones it). Drawn with the world's own materials, so the same GS path shades it. Null for a model the map did not
   * decode.
   */
  held(model: string): Group | null;
  /**
   * The throwables' models by model name (`grenade`, `HEgrenade`; `LoadedMap.grenade`), built as the weapon is, outside
   * `group`: `./grenade` clones them for the hand and for each grenade in flight. Empty when the map decoded none.
   */
  grenades: Record<string, Group>;
  dispose(): void;
  /**
   * What `ViewerRenderer.warm` should compile besides the scene: a stand-in mesh per fading twin -- a LOD copy's, and a
   * mesh a scene program fades (`setNodeOpacity`; LATER 852) -- and geometry layout, made now rather than on the first
   * fade (`fadeTo`, `drawFaded`), so a copy crossing its band or a destructible's first death does not pay a compile in
   * that frame. On the `xbox` device class (`deviceClass`, default `./deviceClass` `pageDeviceClass()`) the LOD copies'
   * twins alone, one per shared material, as v0.4.18 did (`XBOX_SKIPS_FADE_TWIN_WARM_ADAPTATION`).
   */
  warmExtras(deviceClass?: DeviceClass): Object3D[];
}

/**
 * A browser adaptation with no original (the renderer's warm-up has none): on the `xbox` device class the load's warm-up
 * skips LATER 852's extra stand-ins -- the fading twins a scene program's fade draws (`setNodeOpacity`), and the key by
 * geometry layout -- and compiles the LOD copies' twins alone, one per shared material, as v0.4.18 did; every other class
 * keeps the fix. Why: the field shows the Xbox's WebGL2 context lost during the map load, inside the whole-scene warm (0
 * of 15 Xbox page loads since v0.4.16 lasted five minutes in a match; the respawn-join report of 2026-11-11), so more
 * warm-up work in that window on that one platform is a risk with no gain seen there. The cause (the load's warm-up
 * load) is inferred from those reports, not proven. Revisited when v0.4.19's Xbox diagnostics (`contextdiag`'s load
 * phase) report. Its cost there: the first fade of each shared material may hitch on the Xbox, as on v0.4.18.
 */
export const XBOX_SKIPS_FADE_TWIN_WARM_ADAPTATION = true;

/**
 * BASE_PULSE_DRAW_READING (PB-9b; research 284 s1, s7): how a node's opacity f under 1 enters an alpha-pass visual's draw
 * -- as the blend's alpha `As` x f: the bases' outlines, additive (`base_red.tif`, `base_green.tif`), draw `Cs x As x f +
 * Cd`; a source-alpha texture (the Breach maps' `base_red.tif`) `(Cs - Cd) x As x f + Cd`. The LOD fades' rule
 * (`./lodFade` `fadeMaterial`, its `alpha` mode). `FUN_003374c0` reads the opacity stack's top (D:L235394) and hands a
 * visual under 1 to the alpha list (`FUN_003371b0`, D:L235437-235438) [reading: the opacity's use in the list's draw,
 * `FUN_003b6b20` (D:L308264ff), is not traced; settles: that trace, or H164's capture of the outline].
 */
export const BASE_PULSE_DRAW_READING = 'alpha-times-opacity' as const;

/**
 * NODE_OFF_MARKS_READING (LATER 277; research 92 §6, §7): what a node switched off (`setNodeActive(.., false)`: a pane
 * broken, a bridge or a base blown, a ghost door) does to the marks and scorches filed on it -- `'removed'`: each is
 * recycled through `holdOnNode`'s `gone`, its pool's room freed, the marks' and the scorches' alike. The original can
 * remove a node's decals: `FUN_003b36f0` (D:L306328-306347) frees a visual's list, both kinds back to their pools
 * together (D:L306336-306342: the temporary marks by `FUN_003bf010`, the permanent blast set by `FUN_003befe0`), and
 * `FUN_00313620` (D:L213798-213827) does it for a node and its children; their callers are the round's clears and
 * `FUN_00315e70` (a child node removed), not the switch. The switch (OBJECT_ACTIVE_STATE, `FUN_00263aa0`
 * D:L111355-111369) calls the object's vtable `+0x38` [reading: its body unread at LATER 277; if it only hides the node, the
 * decals stay filed and show again when the node comes back on mid-round; settles: vtable `+0x38`'s body, or a capture
 * of a node switched off and on in one round]. OBF-22 (2026-10-30): research 183 §19 reads that body from the disassembly
 * (`FUN_001ec450` / `FUN_00312a70`: the node's `+0x5c` bit 0 written, the old bit returned) -- so the switch frees no
 * decal and they stay filed; what is still unread is whether an inactive node's list is drawn (no draw site cited). If it
 * is not, 'removed' departs only in the pool's room and a node switched back on mid-round (LATER 589).
 */
export const NODE_OFF_MARKS_READING = 'removed' as const;

/** The two material kinds the world is drawn with, which share every property this file sets. */
type Basic = MeshBasicNodeMaterial | LineBasicNodeMaterial;
/** A TSL node that yields a colour: what `colorNode` takes. */
type ColorNode = NonNullable<MeshBasicNodeMaterial['colorNode']>;

/** A material together with what it was built from, so a switch can rebuild it from the disc's state. */
interface Built {
  material: Basic;
  flags: TextureFlags | undefined;
  fog: boolean;
  textured: boolean;
  cull: boolean;
  /** A `shadow*.tif`: drawn as a decal, see `setShadows`. */
  shadow: boolean;
  /** A scrolling texture's own shading graph, which `apply` must keep rather than replace. */
  scrollNode: ColorNode | null;
  /** Takes the characters' shadow (`./charShadow`): the world and its props; not the held rifle or a grenade. */
  receive: boolean;
  /** The draw's vertices carry an alpha below unity (`LoadedMesh.vertexAlpha`): it blends whatever its texture says. */
  vertexAlpha: boolean;
  /** A draw of the engine's alpha pass (`LoadedMesh.alphaPass`): no depth written, in either order (`alphaPassState`). */
  alphaPass: boolean;
}

/** Two LOD copies within half a metre (5 units at 0.1 m/unit) share a placement. */
const LOD_SAME_SPOT_SQ = 5 * 5;
/**
 * With the engine order off (`restOrder`): a draw's `renderOrder` is its place in the scene walk scaled under a
 * detail pass's half step (`LoadedMesh.order` runs to a few hundred times 256), and the alpha pass sits at 1
 * (`./alphaInterleave` `ALPHA_PASS_REST_ORDER`), after every draw of the walk and its detail passes, until `frame` numbers
 * it in [1, 2) by the console's key (LATER 593).
 */
const REST_WALK_SCALE = 2 ** -24;

/**
 * XBOX-PERF piece 5 (the review of 6861b9ca87, D2; R2671): the drawn placement `object` stands for -- a merged run's
 * member (`PROP_RUN_MEMBER`, hung at the identity under its run, `PROP_RUN_DRAW`) answers for its run, whose `Drawn`, fades,
 * transform and switches it shares; any other object for itself. The test is `./effectLights` `memberRun`'s world half.
 */
function placementOf(object: Object3D): Object3D {
  return object.userData[PROP_RUN_MEMBER] === true && object.parent?.userData[PROP_RUN_DRAW] === true ? object.parent : object;
}

/** A drawn object with the facts its visibility and its place in the draw order depend on. */
interface Drawn {
  object: Object3D;
  order: number;
  /** The grid cells of the placements it draws (`LoadedMesh.cells`): where the engine order files it. */
  cells: readonly number[];
  alternate: boolean;
  /** MAP-02: hidden by the world's state (`setNodeActive`); starts as `alternate`. */
  off: boolean;
  /** LATER 165: not drawn by its node's opacity at 0 (`setNodeCut`); absent, drawn. */
  cut?: boolean;
  /** SCENE-REGION-GATE: not drawn while the camera's region mask refuses its held node (`setRegionMask`); absent, drawn. */
  zoned?: boolean;
  /** One of the world's own draws (`worldObjects`), not a prop's: `setWorldShown` reaches it. */
  world?: true;
  /** Its texture's name (`setWorldPartsHidden` tests a world draw's). */
  texture?: string | null;
  /** A prop draw's entry's model name (`LoadedMap.props[].modelName`, by its `forgeBaseProp` tag): `setWorldPartsHidden` tests it. */
  model?: string;
  shadow: boolean;
  /** The engine's alpha pass (`LoadedMesh.alphaPass`): drawn after the walk, far to near (`./engineOrder`). */
  alphaPass: boolean;
  /**
   * The alpha pass's sort key in the group's frame: the visual's centroid through its matrix where the draw is one
   * visual at one placement (`LoadedMesh.centre`: a world draw of the pass, a prop's lone or LOD placement; `FUN_003371b0`
   * D:L235314-235317, LATER 593's F3), else the object's centre when built (an instanced draw of many placements, one
   * key for them all: `ALPHA_INSTANCED_KEY_ADAPTATION`, research 330); a turned facade's, its centroid through its turn,
   * moved every frame (`frame`, `facadeAlphaKey`, LATER 113).
   */
  centre: [number, number, number];
  line: boolean;
  /** Shown only in its LOD band's range; null for everything drawn at every range. */
  lod: { band: import('@s2u/scene').LodBand; at: Vector3; visible: boolean; last: boolean } | null;
}

/** MAP-02: an instance the world's state hides is drawn at this matrix: every vertex at the origin, nothing on screen. */
const ZERO_MATRIX = new Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1);

/**
 * The textures that are drop shadows: `shadow.tif`, `shadow_square.tif`, `t_shadow*`, and their kin. One regex with the
 * held merge's refusal (`./heldMerge` `HELD_SHADOW_TEXTURE`), so the two cannot drift.
 */
const SHADOW_TEXTURE = HELD_SHADOW_TEXTURE;
/**
 * The unit of a band's `du, dv` [reading]: texture widths a SECOND. It multiplies EVERY `TextureScroll_Object` band --
 * the skies, Frostfire's ocean, The Ruins' water -- and is a unit factor on seconds, not a tick count; the name is
 * DF-11's plan's (a better one, naming the texture scroll's unit, is the plan's call: research 82 §8).
 * `CScrollingTexture_band` holds a uv step and nothing about time; the engine moves it by `du, dv` times the scheduler's dT once a frame (`FUN_003c0120`
 * D:L313834-313853; r0004 `FUN_003e2270` D4:339580-339598), and dT is in seconds -- the state tick's `param_1`, which the
 * pad reader's flush passes as 1/30 for one frame (`FUN_001ebed0` D:L50795-50801; research 205 §5.2). So the multiplier
 * is 1. What is drawn is slower than `du`: each frame's move is cut to whole 1/4096ths of a texture (C-4 #4, r0004
 * `FUN_003e2030` D4:339514-339576; `./sceneScroll` `bandStep`), so Frostfire's ocean (0.04) drifts a width in 27.3 s, not
 * 25, and Fish Hook's `whispy_scroller` (0.08) in 13.7 s, not 12.5. Not measured running: a frame pair of Fish Hook's
 * sky is the evidence owed (research 82 §8, DF-11; `skyScroll.test.ts`).
 */
const SKY_SCROLL_TICKS_READING = 1;

const FACTOR = {
  zero: ZeroFactor, one: OneFactor, srcAlpha: SrcAlphaFactor, oneMinusSrcAlpha: OneMinusSrcAlphaFactor, dstColor: DstColorFactor,
} as const satisfies Record<Factor, number>;

/** The blend a world material is given, colour and alpha, from its draw state's factors. */
export interface BlendFactors {
  blending: Blending;
  blendSrc: BlendingSrcFactor;
  blendDst: BlendingDstFactor;
  blendSrcAlpha: BlendingSrcFactor | null;
  blendDstAlpha: BlendingDstFactor | null;
}

/**
 * Pure, so the blend every world draw gets is pinned without a GPU (`test/blend.test.ts`).
 *
 * The colour is the draw state's blend, or a plain copy (One, Zero) for an unblended draw; the alpha is
 * always Zero, One. The GS's alpha never reached the television, and the canvas must stay opaque or the
 * page background shows through every cutout edge, alpha ramp and blended edge, unfogged (bluish in the
 * Modern look from `--bg`, black in PS2's) -- so no draw writes alpha, and the clear colour's 1 stays.
 */
export function blendFactorsFor(factors: DrawState['factors']): BlendFactors {
  return {
    blending: CustomBlending,
    blendSrc: factors ? FACTOR[factors.src] : OneFactor,
    blendDst: factors ? FACTOR[factors.dst] : ZeroFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: OneFactor,
  };
}

/**
 * Builds the scene objects for one decoded map: one `Mesh` per texture run for the world, whose vertices
 * `loadMap` has already placed, and one `InstancedMesh` per prop model-node -- a prop model is drawn in
 * up to 26 places, so it is uploaded once and instanced by the matrices `scene` produced.
 *
 * `map.origin` is zero whenever the scene graph could be read; it is only non-zero for the fallback,
 * where the whole group still shifts together the way it did before per-node placement.
 */
/**
 * MAC-FLOOR (INTAKE I-3; B-64; a test-room instrument, a browser adaptation with no original): the polygon offset the
 * detail and environment passes carry when the test room's address asks (`./testroomAntialias` `testroomCoplanarOffset`,
 * `?coplanaroffset=on`) -- the drop shadows' own (below, `material.polygonOffset = b.shadow`), so a Mac tester can try it
 * beside the invariant position (`./invariantPosition`) in one sitting. OFF by default; no match sets it, so what a match
 * draws is unchanged. Read when a world is built.
 */
export const COPLANAR_PASS_OFFSET_ADAPTATION = { factor: -1, units: -1 } as const;
let coplanarPassOffset = false;
/** The test room only (`./main` `boot`, from its address): the detail and environment passes offset for the next world built. */
export function setCoplanarPassOffset(on: boolean): void { coplanarPassOffset = on; }
/** Puts the instrument's offset (or none) on a coplanar pass's material. */
function applyCoplanarOffset(material: MeshBasicNodeMaterial): void {
  material.polygonOffset = coplanarPassOffset;
  material.polygonOffsetFactor = coplanarPassOffset ? COPLANAR_PASS_OFFSET_ADAPTATION.factor : 0;
  material.polygonOffsetUnits = coplanarPassOffset ? COPLANAR_PASS_OFFSET_ADAPTATION.units : 0;
}

/** What a world is built for beyond the game's own drawing. */
export interface BuildWorldOptions {
  /**
   * The Forge's editing views (the Forge's owner (OT.R112), 2026-12-01: "only editor only for viewing, it should not affect in game"): their
   * shaders carry Lit off's editor light (`editorShade`). Off -- every match, the menu, the viewer -- the graphs are the
   * game's alone, with nothing of it compiled in; `setUnlit` still unbakes the colours there, unshaded.
   */
  editorLight?: boolean;
  /**
   * The textures the view makes, kept by their owner across builds (`TextureStore`; the Forge's geometry editor, which
   * builds its view again on every edit): the same texture for the same image, mip chain and sampler, so an edit uploads
   * no texture again. The view never disposes a texture of the store's.
   */
  textureStore?: TextureStore;
  /**
   * The world draws' geometry kept by their owner across builds (`GeometryStore`; the Forge's geometry editor): a draw
   * handed to a build again -- the same `LoadedMesh`, which the editor's compile keeps for a draw an edit left alone --
   * draws from the geometry already on the GPU. The view never disposes a geometry of the store's.
   */
  geometryStore?: GeometryStore;
}

/**
 * The world draws' geometry of a run of views of one map, kept between them (a browser adaptation, performance,
 * 2026-12-05: every edit made and uploaded a buffer for each of a map's draws -- 987 on M72 -- though it changed one or
 * two). Each colour buffer remembers the light it was baked under (`bakedUnder`), so a view lighting it the same way
 * writes nothing. A build `begin`s, takes what it reuses and keeps what it makes; once the views before it are gone,
 * `prune` disposes what that build did not use.
 */
export class GeometryStore {
  private byPart = new Map<LoadedMesh, BufferGeometry>();
  private used = new Set<LoadedMesh>();
  private readonly all = new Set<BufferGeometry>();
  begin(): void { this.used = new Set(); }
  take(part: LoadedMesh): BufferGeometry | undefined {
    const g = this.byPart.get(part);
    if (g) this.used.add(part);
    return g;
  }
  keep(part: LoadedMesh, g: BufferGeometry): void {
    const was = this.byPart.get(part);
    if (was && was !== g) { this.all.delete(was); was.dispose(); }
    this.byPart.set(part, g);
    this.all.add(g);
    this.used.add(part);
  }
  owns(g: BufferGeometry): boolean { return this.all.has(g); }
  /**
   * The geometry holding any of `attributes` never handed out again (the editor's live drag wrote into it: its numbers
   * may no longer be its draw's); still owned, so the view drawing it keeps it, and disposed at the next `prune`.
   */
  forgetUsing(attributes: ReadonlySet<object>): void {
    if (!attributes.size) return;
    for (const [part, g] of this.byPart) {
      const hit = Object.values(g.attributes).some((a) => attributes.has(a) || attributes.has((a as { data?: object }).data ?? a));
      if (hit) { this.byPart.delete(part); this.dropped.add(g); }
    }
  }
  private readonly dropped = new Set<BufferGeometry>();
  /** Every geometry the last build did not use, disposed: call once no view drawing from them is left. */
  prune(): void {
    for (const [part, g] of this.byPart) if (!this.used.has(part)) { this.byPart.delete(part); this.all.delete(g); g.dispose(); }
    for (const g of this.dropped) { this.all.delete(g); g.dispose(); }
    this.dropped.clear();
  }
  dispose(): void {
    for (const g of this.all) g.dispose();
    this.all.clear();
    this.byPart.clear();
    this.used.clear();
    this.dropped.clear();
  }
}

/** The light a kept colour buffer was baked under (`GeometryStore`): unbaked at a level, or lit by a rig, everywhere or not. */
const bakedUnder = new WeakMap<object, string>();
const rigIds = new WeakMap<object, number>();
let nextRigId = 1;
function rigIdOf(rig: unknown): number {
  if (!rig || typeof rig !== 'object') return 0;
  let id = rigIds.get(rig);
  if (!id) { id = nextRigId++; rigIds.set(rig, id); }
  return id;
}

/**
 * The textures of a run of views of one map, kept between them (a browser adaptation, performance, 2026-12-05: the
 * Forge's geometry editor built its view again on every edit, every texture of the map made and uploaded again with it
 * -- most of an edit's time on the largest maps). `make` is `makeTexture`, answered from the store when the same image,
 * disc mips and sampler were made before; the owner disposes them (`dispose`) when it is done with the map.
 */
export class TextureStore {
  private byImage = new WeakMap<object, Map<string, DataTexture>>();
  private mipIds = new WeakMap<object, number>();
  private nextMip = 1;
  private readonly all = new Set<DataTexture>();
  make(rgba: Rgba, spec: MaterialSpec, discMips?: readonly Rgba[]): DataTexture {
    let mip = 0;
    if (discMips) { mip = this.mipIds.get(discMips) ?? 0; if (!mip) { mip = this.nextMip++; this.mipIds.set(discMips, mip); } }
    const key = `${spec.bilinear ? 1 : 0}${spec.mipmaps ? 1 : 0}${spec.wrapS}${spec.wrapT}|${mip}`;
    let byKey = this.byImage.get(rgba);
    if (!byKey) { byKey = new Map(); this.byImage.set(rgba, byKey); }
    let t = byKey.get(key);
    if (!t) { t = makeTexture(rgba, spec, discMips); byKey.set(key, t); this.all.add(t); }
    return t;
  }
  owns(t: Texture): boolean { return this.all.has(t as DataTexture); }
  dispose(): void {
    for (const t of this.all) t.dispose();
    this.all.clear();
    this.byImage = new WeakMap();
  }
}

/** BODY-SHADE: the held models' vertex lane of their baked colour's directional share (`./lighting` `directionalShare`). */
const CARRIED_SUN = 'carriedSun';

export function buildWorld(map: LoadedMap, options: BuildWorldOptions = {}): WorldView {
  /** A texture as the view makes it: the store's when it has one (`BuildWorldOptions.textureStore`). */
  const newTexture = (rgba: Rgba, spec: MaterialSpec, discMips?: readonly Rgba[]): DataTexture =>
    options.textureStore ? options.textureStore.make(rgba, spec, discMips) : makeTexture(rgba, spec, discMips);
  const group = new Group();
  group.name = `${map.archive} worldmodel`;
  group.position.set(map.origin[0], map.origin[1], map.origin[2]);

  const textures = new Map<string, Texture>();
  // The map's own rig, from its `GlobalLighting` record; the panel's trims arrive with `setLighting`.
  let lighting: Lighting = { ...DEFAULT_LIGHTING, rig: map.lightRig };
  let lastRig = lighting.rig;
  let lastEverywhere = lighting.rigEverywhere;
  const lineObjects: LineSegments[] = [];
  /**
   * The facade placements (#291), each its own mesh at its node's origin: its facade value (`facadeOf`), which `frame`
   * turns it by (`turnFacade`), and its pose on disc (the placement's own rotation and scale), which `setBillboards(false)`
   * puts back. FACADES-2: `drawn` and `centroid` (the visual's own, `LoadedMesh.centre`, model space) give the alpha
   * pass its key through the turn (LATER 113); `relight`, a part with normals, is lit under the turned ones (LATER 114).
   * LATER 120: a turned placement's line strips too (`LoadedLineGroup.turn`), one `LineSegments` each, never re-lit.
   */
  const billboards: {
    mesh: Mesh | LineSegments; facade: number; pose: { quaternion: Quaternion; scale: Vector3 }; drawn: Drawn; centroid: [number, number, number];
    relight: FacadeRelight | null;
  }[] = [];
  let billboardsOn = true;
  const eye = new Vector3(), eyeAt: number[] = [0, 0, 0], nodeAt: number[] = [0, 0, 0];   // `frame`'s, reused
  /**
   * LATER 114: a billboard's vertex lighting under its normals as its mesh now faces (`FacadeRelight`), when it is lit --
   * re-lit only when its turn changed or the lighting it reads did (`lightingStamp`, bumped by `setLighting` with the rig
   * or `rigEverywhere`; `setBillboards` invalidates it). A cost guard, with no visible change.
   */
  let lightingStamp = 0;
  const relit = (b: (typeof billboards)[number]): void => {
    if (!unlitOn) b.relight?.update(b.mesh.quaternion, lighting, lightingStamp);
  };
  // On, as `WorldView.setBlendGraded` says, for every page that builds a world: the menu match calls no toggle (PAR-35).
  let blendGraded = true;
  /** The engine order (`setEngineOrder`): on, `renderOrder` is each draw's place in the grid walk. */
  let engineOn = false;
  let highlight = false;
  let lineStripsOn = true;
  let lineStripsCut = false;             // `setLineStripsCut`: the forge's quick hide, beside the Display switch
  let wireframeOn = false;
  let geometryOn = true;                 // `setGeometry`: the solid draws; the wireframe overlay follows `shownOf`, not this
  let worldShown = true;                 // `setWorldShown`: the world's own draws (`Drawn.world`), the props aside
  let worldPartsHidden: ((textureName: string, model: string | null) => boolean) | null = null;   // `setWorldPartsHidden` (the Forge's; adaptation)
  let texturedOn = true;
  let uvCheckerOn = false;               // `setUvChecker`: the Forge's UV checker in place of the textures (editor views only)
  let unlitOn = false;
  /** Lit off's RGB (`applyUnbaked`): unity under the textures, a flat grey with them hidden. */
  const unbakedLevel = (): number => (texturedOn || uvCheckerOn ? 1 : UNBAKED_UNTEXTURED_GREY);
  let shadowsOn = true;
  let alternateOn = false;
  const built: Built[] = [];
  const wireframeMaterial = new MeshBasicNodeMaterial();
  wireframeMaterial.colorNode = vec4(1, 1, 1, 0.9);
  wireframeMaterial.transparent = true;
  wireframeMaterial.depthWrite = false;
  wireframeMaterial.polygonOffset = true;
  wireframeMaterial.polygonOffsetFactor = -1;
  wireframeMaterial.polygonOffsetUnits = -1;
  wireframeMaterial.wireframe = true;
  wireframeMaterial.needsUpdate = true;
  const wireframeOverlays: { source: Mesh; overlay: Mesh; instanced: boolean }[] = [];
  /**
   * The meshes a wireframe overlay would cover (a browser adaptation, the Forge's Draw menu): each overlay is made the
   * first time the wireframe is shown (`makeWireframeOverlays`), never before -- a match's world, or any world never
   * switched to it, builds exactly as the game's does. An overlay shares its source's geometry (and an instanced one its
   * instance matrices): it is taken off the group at `dispose`, never disposed itself.
   * XBOX-PERF piece 5 (the review of 6861b9ca87, D2; R2671): a merged run's sources are its MEMBERS, one a packet (`later`),
   * each placed by its run (`placementOf`) and numbered after its own member (`syncWireframeOverlays`) -- the merge-off
   * build's overlays, in either order. One overlay of the whole run at its first packet's number drew before the later
   * packets the engine order draws, and held a band of 0.001 past the packets' own numbers in three's order.
   */
  const wireframeSources: Mesh[] = [];
  let wireframeMade = false;
  const makeWireframeOverlays = (): void => {
    if (wireframeMade) return;
    wireframeMade = true;
    for (const object of wireframeSources) {
      let overlay: Mesh;
      let instanced = false;
      if (object instanceof InstancedMesh) {
        const instancedOverlay = new InstancedMesh(object.geometry, wireframeMaterial, object.count);
        instancedOverlay.instanceMatrix = object.instanceMatrix;
        instancedOverlay.count = object.count;
        overlay = instancedOverlay;
        instanced = true;
      } else {
        overlay = new Mesh(object.geometry, wireframeMaterial);
      }
      overlay.name = `${object.name} wireframe`;
      overlay.frustumCulled = object.frustumCulled;
      overlay.matrixAutoUpdate = false;
      overlay.matrix.copy(placementOf(object).matrix);
      overlay.raycast = () => undefined;
      wireframeOverlays.push({ source: object, overlay, instanced });
      group.add(overlay);
      overlay.matrixWorldNeedsUpdate = true;
    }
  };
  const graphUpdates: (() => void)[] = [];
  const qualityNames = worldSamplingNames(map);
  const quality = new WorldTextureSampling(() => { for (const update of graphUpdates) update(); });
  const stopExperimentalUpdates = onExperimentalAssetsChange('map', () => { for (const update of graphUpdates) update(); });
  // VS-12: a tier to or from High (`./charShadow`) swaps the receivers' graphs: the materials `apply` shades, then the
  // scrolling, detail and environment passes' own (`graphUpdates`).
  const stopShadowSoft = onShadowSoftChange(() => {
    softShadow = shadowSoftTaps() > 0;
    for (const b of built) apply(b);
    for (const update of graphUpdates) update();
  });
  /** Every drawn object, for `setEngineOrder` and for the visibility switches. */
  const drawn: Drawn[] = [];
  /** The map's grid, cells only: what the engine order walks (`LoadedMap.grid`). */
  const grid = buildGrid(map.grid, [], [], []);
  /** The camera's cell the engine order was last computed for; -1 when it is stale. */
  let orderCell = -1;
  /** Where `frame` last saw the camera, in the group's frame, so switching the order on can order at once. */
  const lastCamera = { x: 0, y: 0, z: 0, seen: false };
  /** Whether a draw draws under the switches, Geometry aside (`setGeometry` hides it, never its wireframe overlay). */
  const shownOf = (d: Drawn): boolean => (!d.off || alternateOn) && !d.cut && !d.zoned && (worldShown || !d.world)
    && (worldPartsHidden === null || !(d.world ? !!d.texture && worldPartsHidden(d.texture, null) : !!d.model && worldPartsHidden(d.texture ?? '', d.model)))
    && (!d.shadow || shadowsOn)
    && (!d.line || (lineStripsOn && !lineStripsCut && !wireframeOn)) && (d.lod === null || d.lod.visible);
  const syncWireframeOverlays = (): void => {
    for (const { source, overlay, instanced } of wireframeOverlays) {
      // A run's member is drawn, switched, placed and revealed as its run (`placementOf`); its number is its own.
      const at = placementOf(source);
      // Whether its source would draw, Geometry aside (`shownOf`): Geometry off hides the source, never its overlay.
      const d = drawnByObject.get(at);
      const sourceShown = d ? shownOf(d) : source.visible;
      overlay.visible = wireframeOn && sourceShown && at.parent !== null;   // a source not yet revealed: none
      // LANE P L1 (the first reader's W1): a pathed mover is frozen and composed by `Movable.set` at each move, so its
      // overlay follows it here too
      if (instanced || at.matrixAutoUpdate || movers.has(at)) {
        if (at.matrixAutoUpdate) at.updateMatrix();
        overlay.matrix.copy(at.matrix);
        overlay.matrixWorldNeedsUpdate = true;
      }
      overlay.renderOrder = source.renderOrder + 0.001;
    }
  };
  const refreshVisibility = (): void => {
    for (const d of drawn) d.object.visible = geometryOn && shownOf(d);
    syncWireframeOverlays();
    for (const put of instancePuts) put();
  };
  /**
   * MAP-02: what `setNodeActive` reaches -- one entry per drawn placement (`key`), at its node's `path`: a mesh's
   * `Drawn.off`, or an instance's own hidden flag.
   */
  const switchable: { key: string; path: string; setOff: (off: boolean) => void; setCut: (cut: boolean) => void }[] = [];
  /**
   * SCENE-REGION-GATE (`setRegionMask`): the held nodes the region gate can refuse (`MapMeta.motion.regionGated`), each
   * with its chain's flag words, whether it is drawn now, and how to refuse or draw every placement under it. None on a
   * map without such a node, and then nothing below registers anything.
   */
  const regionGates = (map.meta?.motion?.regionGated ?? []).map((g) => ({ path: g.path, flags: g.flags, drawn: true, sets: [] as ((refused: boolean) => void)[] }));
  /** SCENE-REGION-GATE: files a placement at `path` under the deepest gated node it lies under (its chain holds the ones above). */
  const gateOn = (path: string | undefined, set: (refused: boolean) => void): void => {
    if (!path || regionGates.length === 0) return;
    let deepest: (typeof regionGates)[number] | null = null;
    for (const g of regionGates) if (under(path, g.path) && (!deepest || g.path.length > deepest.path.length)) deepest = g;
    deepest?.sets.push(set);
  };
  /**
   * LIBRARY-MODEL-JOIN (the re-review's L1): each library part off at the start (`LoadedMap.libraryOff`) and its flag as
   * last drawn -- set by a switch of its own path or of an ancestor's (LATER 1805 F1: the world sends a node's own flag
   * (`FUN_0026b5e0` D:L115740-115750) by hiding each node still off under one turned on): a placement under one still off
   * stays hidden (`setNodeActive` beneath it, `setPlacementActive`).
   */
  const libraryOwn = new Map((map.libraryOff ?? []).map((path) => [path, false]));
  const heldOff = (path: string): boolean => { for (const [root, on] of libraryOwn) if (!on && under(path, root)) return true; return false; };
  /** Each instanced draw's members put again when its hidden set or `setAlternate` changed (a dirty flag a draw). */
  const instancePuts: (() => void)[] = [];
  /**
   * Research 439 s4a: each instance of an unramped banded part (one instanced draw for all its placements): its band, its
   * node's origin, whether it is the last copy at its spot, whether it is shown, and how to show or hide it (the zero
   * matrix, put again with its draw's next `instancePuts`).
   */
  /**
   * CFB H7 (`./lodPool`, behind its switch, off by default): the resting ramped placements of one material, one draw.
   * Every per-placement banded draw is recorded whatever the switch (XBOX-PERF piece 2's census, `lodPoolStats`) -- in a
   * development build only: the switch is read and the census is read only there, so the record is made under the same
   * literal `import.meta.env.DEV`, which a release build folds away (LOD pool fold n1); the
   * pools are built from the records only with the switch on, one part a pool and no pass-bearing member (`partBare`,
   * the enablement plan's T4: findings (b) and (d); was `material`, one pool spanning many parts' orders).
   */
  const lodPoolDraws: LodPoolDraw[] = [];
  const lodPools: LodPool[] = [];
  let lodPoolStarted = false;                  // T5: set by `startLodPool`, after the scene's warm
  const poolOrders: number[] = [];
  /** Every walk draw's live `renderOrder` and 0, ascending: what a gapless pool's admission reads (`./lodPool` `holdsGapless`). */
  const livePoolOrders = (): readonly number[] => {
    poolOrders.length = 0;
    poolOrders.push(0);
    for (const d of drawn) if (!inAlphaPass(d)) poolOrders.push(d.object.renderOrder);
    return poolOrders.sort((a, b) => a - b);
  };
  const lodInstances: { band: LodBand; at: Vector3; last: boolean; visible: boolean; set: (visible: boolean) => void }[] = [];
  /** A band whose fade is a ramp at either end (its two ends differ): drawn a mesh per placement (research 439 s4a). */
  const lodRamped = (band: LodBand): boolean => band.nearFade[0] !== band.nearFade[1] || band.farFade[0] !== band.farFade[1];
  /** The scrolling materials beside their offsets and what each axis carries, moved once a game frame (`bandStep`). */
  const scrolling: { offset: ReturnType<typeof vec2Uniform>; carry: [number, number]; du: number; dv: number; sky: boolean }[] = [];
  const bandFrames = new GameFrameAccumulator();   // the game frames the page's have filled, for the bands alone
  let skyScrollScale = 1;                // `setSkyScrollScale`: the sky's bands' drift, times
  /** LATER 782 (`setNodeUvOffset`): each scrolled path's materials' offsets (`LoadedMesh.scrollPath`), by path. */
  const uvOffsets = new Map<string, ReturnType<typeof vec2Uniform>[]>();
  // Every drawn part beside the buffer its lit colours go into, so a rig change can rewrite them in place (a packed
  // attribute, or CPS H12's interleaved colour slots: `colourSlotsOf`).
  const lit: { part: Lightable; attribute: BufferAttribute | InterleavedBufferAttribute }[] = [];
  /** The light the view bakes colours under now (`bakedUnder`'s words). */
  const bakeState = (): string => (unlitOn ? `u${unbakedLevel()}` : `l${rigIdOf(lighting.rig)}${lighting.rigEverywhere ? 'e' : ''}`);
  /**
   * A draw's colours baked again under the view's light. With a geometry store (the editor's views), a buffer already
   * baked under it is left as it is -- the same numbers, no upload; `force` (a draw's colours themselves changed:
   * `recolour`) writes regardless.
   */
  const relight = (part: Lightable, attribute: BufferAttribute | InterleavedBufferAttribute, force = false): void => {
    const store = !!options.geometryStore;
    const state = store ? bakeState() : '';
    if (store && !force && bakedUnder.get(attribute) === state) return;
    const slots = colourSlotsOf(attribute);
    if (unlitOn) applyUnbaked(part, slots.array, slots.stride, slots.offset, unbakedLevel());
    else applyLighting(part, lighting, slots.array, slots.stride, slots.offset);
    attribute.needsUpdate = true;
    if (store) bakedUnder.set(attribute, state);
  };
  /** BODY-SHADE: the held models' directional share beside the part it is of (`CARRIED_SUN`), re-baked with the colours. */
  const carried: { part: Lightable; attribute: BufferAttribute }[] = [];
  const bakeShare = ({ part, attribute }: (typeof carried)[number]): void => {
    if (unlitOn) (attribute.array as Float32Array).fill(0);          // the editor's own light: nothing of the rig's to take off
    else directionalShare(part, lighting, attribute.array as Float32Array);
    attribute.needsUpdate = true;
  };
  /** A held model's geometry: a world draw's, with its directional share. */
  const carriedGeometry = (part: LoadedMesh): BufferGeometry => {
    const g = geometryOf(part, lighting, lit, unlitOn ? unbakedLevel() : null);
    const entry = { part, attribute: new BufferAttribute(new Float32Array((part.colors.length / 4) * 3), 3) };
    bakeShare(entry);
    carried.push(entry);
    g.setAttribute(CARRIED_SUN, entry.attribute);
    return g;
  };
  /** Kept colour buffers taken from the store, baked again (if need be) under this view's light before its first frame. */
  const unsettled: { part: Lightable; attribute: BufferAttribute | InterleavedBufferAttribute }[] = [];
  /** A world draw's geometry: the store's, kept from an earlier view, else made (and kept). */
  const worldGeometry = (part: LoadedMesh): BufferGeometry => {
    const store = options.geometryStore;
    const kept = store?.take(part);
    if (kept) {
      const attribute = kept.getAttribute('color') as BufferAttribute | InterleavedBufferAttribute;
      lit.push({ part, attribute });
      unsettled.push({ part, attribute });
      return kept;
    }
    const g = geometryOf(part, lighting, lit, unlitOn ? unbakedLevel() : null);
    if (store) { bakedUnder.set(g.getAttribute('color'), bakeState()); store.keep(part, g); }
    return g;
  };
  /** How many drawn objects have no texture: the number the status line reports. */
  let untexturedDraws = 0;
  let triangles = 0;

  /**
   * The shading, as the GS does it, in four node graphs shared by every material (a shared graph is one
   * compiled program, not one per texture):
   *
   * - **MODULATE, then clamp, then brighten.** `(texel * vertex) >> 7`, the product clamped to 255 by
   *   `COLCLAMP` before the fog is mixed in -- so the clamp is here, ahead of the fog three applies to
   *   the output, and the post-process's `1 + FIX/128` comes after it as a uniform. Alpha is the same
   *   product, clamped, and is not brightened.
   * - The untextured variant of the same: the vertex colour alone.
   * - **The destination brighten**, `(Cd - 0) * As + Cd`: the source colour is never read, so the shader
   *   emits `As` in every channel for the `Cs * Cd + Cd` blend to multiply with (`./materialSpec`).
   * - **Magenta**, flat, for the untextured highlight.
   */
  // The frame-wide uniforms sit in three's render group, not the per-object default (CPS H9, 2026-11-03: per-object
  // compares 0.7 ms and uploads 0.8 ms a frame across ~550 draws; a render-group uniform is compared once a render). A
  // browser adaptation on the CPU side only: the same values through the same arithmetic. The per-object ones
  // (`fadeOpacity`, the detail range) and the per-material ones (a scroll's offset, a detail pass's uv scale) stay.
  const brighten = uniform(brightenOf(lighting)).setName('worldBrighten').setGroup(renderGroup);
  /**
   * Lit off's editor light (`editorShade`, a Forge view): 1 while the world is drawn unbaked, 0 (the factor 1, the game's
   * colour untouched) otherwise. Each face's own flat normal from the world position's derivatives, so a part whose normals
   * were lost (or a line, whose cross is zero: the floor) is shaded too; both sides alike.
   */
  // Built only for the Forge's editing views (`BuildWorldOptions.editorLight`); elsewhere `editorLit` is the identity and
  // the shaders are the game's, node for node.
  const unbakedShade = options.editorLight ? uniform(0).setName('unbakedShade').setGroup(renderGroup) : null;
  const editorLit = (c: Node<'vec4'>): Node<'vec4'> => {
    if (!unbakedShade) return c;
    const faceCross = cross(dFdx(positionWorld), dFdy(positionWorld));
    const faceNormal = faceCross.div(faceCross.length().max(1e-12));
    const factor = float(EDITOR_SHADE_FLOOR).add(float(1 - EDITOR_SHADE_FLOOR).mul(faceNormal.dot(vec3(...EDITOR_LIGHT_DIRECTION)).abs().min(1)));
    return vec4(c.rgb.mul(mix(float(1), factor, unbakedShade)), c.a);
  };
  /**
   * The UV checker (`./uvChecker`, a Forge view): 1 while it is on, mixed over every sampled texel at the coordinates the
   * texel was sampled at, the texel's alpha kept (a cut-out keeps its shape). Built only into the Forge's editing views
   * (`BuildWorldOptions.editorLight`); elsewhere `checkered` is the identity.
   */
  const uvCheck = options.editorLight ? uniform(0).setName('uvChecker').setGroup(renderGroup) : null;
  const checkered = (sample: Node<'vec4'>, at: Node<'vec2'>): Node<'vec4'> => {
    if (!uvCheck) return sample;
    const f = fract(at);
    // The colour grid (`./uvChecker`), repeating: sampled at the coordinates themselves, not their fraction, so the
    // mip level does not jump at a tile's edge.
    const grid = textureNode(uvGridTexture(), at).rgb;
    // The tile edge: the screen pixels to the nearest whole u or v, a line `UV_GRID_EDGE_PX` wide.
    const w = fwidth(at).max(1e-6);
    const toEdge = f.min(f.oneMinus()).div(w);
    const edge = float(1).sub(smoothstep(UV_GRID_EDGE_PX * 0.5, UV_GRID_EDGE_PX, toEdge.x.min(toEdge.y)));
    const colour = mix(grid, vec3(1, 1, 1), edge);
    return vec4(mix(sample.rgb, colour, uvCheck), sample.a);
  };
  const vec2Uniform = (x: number, y: number) => uniform(new Vector2(x, y));
  // The typings do not know a material reference to a texture is a vec4, which is what the sampler yields.
  const texel = checkered(materialReference('map', 'texture') as unknown as Node<'vec4'>, uv());
  // The lit colour through the night vision's command 0x5c while the goggles are on (`./nightVision`), before the GS.
  const lane = nightLit(editorLit(vertexColor()));
  const modulated = vec4(texel.mul(lane)).clamp(0, 1);
  const plain = vec4(lane).clamp(0, 1);
  // The characters' shadow (`./charShadow`, VU1 0x3c): black, source-alpha over the receiver, `Cd * (1 - a)`.
  // VS-12: one set of these graphs a sampling of the map -- the one tap (Medium, Low: today's, the default's) or High's soft
  // taps (VS-5) -- the page's tier's made here as they always were, the other only when a tier asks for it; a tier to or
  // from High swaps every receiver's graph (`onShadowSoftChange` below), so the default's shader is never the wider one.
  let softShadow = shadowSoftTaps() > 0;
  const shadowGraphs = new Map<boolean, { unshadowed: Node<'float'>; SHADED: ColorNode; SHADED_PLAIN: ColorNode }>();
  const shadowGraphsOf = (soft: boolean) => {
    let g = shadowGraphs.get(soft);
    if (!g) {
      const unshadowed = float(1).sub(shadowFactor(undefined, soft));
      g = { unshadowed, SHADED: vec4(modulated.rgb.mul(brighten).mul(unshadowed), modulated.a), SHADED_PLAIN: vec4(plain.rgb.mul(brighten).mul(unshadowed), plain.a) };
      shadowGraphs.set(soft, g);
    }
    return g;
  };
  shadowGraphsOf(softShadow);
  // BODY-SHADE (`./bodyShade` `BODY_SHADE_CARRIED_READING`): the held models' lane (`receive` false: a weapon's and a
  // grenade's alone) -- the baked colour less the directional share (`carriedSun`, `carriedGeometry`) its body's shade takes
  // off: `colour - sun * (1 - shade)`. The shade is the drawn object's root's (`./rootShade`), refreshed per object as
  // `lodFadeOpacity` is, so bodies sharing the material hold their own. At 1 the colour is the baked one, bit for bit.
  const carriedShade = uniform(1).setName('carriedShade').onObjectUpdate(({ object }) => rootShadeOf(object));
  const carriedColour = vec4(vertexColor());
  const carriedLane = nightLit(editorLit(
    vec4(carriedColour.rgb.sub(attribute(CARRIED_SUN, 'vec3').mul(float(1).sub(carriedShade))), carriedColour.a)));
  const carriedTexel = vec4(texel.mul(carriedLane)).clamp(0, 1), carriedPlain = vec4(carriedLane).clamp(0, 1);
  const SHADED_SELF: ColorNode = vec4(carriedTexel.rgb.mul(brighten), carriedTexel.a);
  const SHADED_PLAIN_SELF: ColorNode = vec4(carriedPlain.rgb.mul(brighten), carriedPlain.a);
  const CARRIER: ColorNode = vec4(modulated.a, modulated.a, modulated.a, modulated.a);
  const CARRIER_PLAIN: ColorNode = vec4(plain.a, plain.a, plain.a, plain.a);
  /** The colour an untextured mesh takes when the highlight is on: nothing in the game is this. */
  const MAGENTA: ColorNode = vec4(1, 0, 1, 1);

  // LOD fades (W1.3). `CVisual::DrawLOD` scales a LOD copy's opacity across its fades (`lodOpacity`,
  // reCOM `zVisual/vis_main.cpp:305-317`), and the engine draws a copy at 1 in place and one below it in
  // its alpha pass (`zRender/zrndr_pipe.cpp:344-364`). The copies share their texture's material, so the
  // opacity is not a material property: it is one uniform three refreshes per object as it draws it --
  // `uniform()` lives in the object group, whose bindings three clones per render object, and
  // `onObjectUpdate` reads the drawn object's own value -- and it sits only in the graph of a *fading
  // twin*, one per shared material, made the first time a copy drawn with it fades. At rest a copy is
  // drawn with its shared material, so its draw state is `materialSpec`'s and nothing else (`./lodFade`).
  // Cloning a material per copy would have cost a material per placement and a spec to keep in step on
  // each; an instance attribute would have needed the copies instanced, and each is its own mesh.
  const lodOpacityOf = new WeakMap<Object3D, number>();
  // PB-9b (`setNodeOpacity`, BASE_PULSE_DRAW_READING): a scene node's own opacity, times the LOD's, through the same twin.
  const nodeOpacityOf = new WeakMap<Object3D, number>();
  // XBOX-PERF piece 5 (the review of 6861b9ca87, D2; R2671): under the engine order a merged run's MEMBERS are drawn in its
  // place (`drawRunsAsMembers`), and three hands this uniform the object it draws (`three/src/nodes/core/Node.js:266-268`,
  // `nodes/core/NodeFrame.js:294`): a member reads its run's opacity, the LOD's and the node's, which are set on the run.
  const opacityOf = (object: Object3D): number => {
    const o = placementOf(object);
    return (lodOpacityOf.get(o) ?? 1) * (nodeOpacityOf.get(o) ?? 1);
  };
  const fadeOpacity = uniform(1).setName('lodFadeOpacity')
    .onObjectUpdate(({ object }) => (object ? opacityOf(object) : 1));
  const fades = new Map<Basic, MeshBasicNodeMaterial>();
  /** The shared material, with what it was built from, that a LOD copy is drawn with at rest. */
  const lodRest = new WeakMap<Object3D, Built>();
  /** Puts a fading twin in step with its shared material, as `apply` has just left that. */
  const applyFade = (b: Built, twin: MeshBasicNodeMaterial): void => {
    const fade = fadeMaterial(materialSpec(b.flags, b.fog, blendGraded, b.cull, undefined, b.vertexAlpha), b.shadow);
    const shared = b.material;
    // What `apply` chose -- shaded, carrier, scroll or magenta -- each built as a `vec4` above.
    const base = (shared.colorNode ?? shadowGraphsOf(softShadow).SHADED) as Node<'vec4'>;
    twin.map = shared.map;
    twin.vertexColors = false;
    twin.colorNode = fade.mode === 'solid' ? vec4(base.rgb, fadeOpacity)
      : fade.mode === 'carrier' ? vec4(base.rgb.mul(fadeOpacity), base.a)
      : vec4(base.rgb, base.a.mul(fadeOpacity));
    twin.maskNode = fade.mask > 0 ? base.a.greaterThan(fade.mask) : null;
    twin.alphaTest = 0;                                  // the mask tests the unfaded alpha instead
    twin.transparent = fade.state.transparent;
    twin.depthWrite = fade.state.depthWrite;
    Object.assign(twin, blendFactorsFor(fade.state.factors));
    twin.polygonOffset = shared.polygonOffset;
    twin.polygonOffsetFactor = shared.polygonOffsetFactor;
    twin.polygonOffsetUnits = shared.polygonOffsetUnits;
    twin.side = shared.side;
    twin.fog = shared.fog;
    twin.wireframe = shared instanceof MeshBasicNodeMaterial && shared.wireframe;
    twin.needsUpdate = true;
  };
  /** The fading twin of a shared material: made once, the first time a draw needs it or the load's warm-up asks. */
  const twinOf = (rest: Built): MeshBasicNodeMaterial => {
    let twin = fades.get(rest.material);
    if (!twin) {
      twin = new MeshBasicNodeMaterial();
      twin.name = 'lod fade';
      fades.set(rest.material, twin);
      applyFade(rest, twin);
    }
    return twin;
  };
  /** Draws a LOD copy at `opacity`: with its shared material at rest (and hidden), its twin while fading. */
  const fadeTo = (object: Object3D, opacity: number): void => {
    if (!lodRest.has(object) || !(object instanceof Mesh)) return;
    lodOpacityOf.set(object, opacity);
    drawFaded(object);
  };
  /**
   * A mesh drawn at its opacity now (`opacityOf`): its twin while under 1 -- and above 0, or at a node opacity (PB-9b:
   * a node the program fades to 0 draws nothing rather than its rest) -- else its shared material.
   */
  const drawFaded = (object: Object3D): void => {
    const rest = lodRest.get(object);
    if (!rest || !(object instanceof Mesh)) return;
    const opacity = opacityOf(object);
    let want: Basic = rest.material;
    if (fadePhase(opacity) === 'fading' || (opacity <= 0 && nodeOpacityOf.has(object))) want = twinOf(rest);
    if (object.material !== want) object.material = want;
  };

  /** Puts a spec on a material: the shading graph, the blend, the test, the depth write, the cull and the fog. */
  const apply = (b: Built): void => {
    const spec = materialSpec(b.flags, b.fog, blendGraded, b.cull, undefined, b.vertexAlpha);
    // A shadow is a decal: blended over whatever is under it, after the world, writing no depth, and
    // never in the engine order's opaque list, where a quad drawn before its ground would show the sky through.
    // NU-15 B1 (research 330 R330.1, B1): the walk's draws -- the world's and the props' (`receive`; not the held
    // weapon's or a grenade's) -- write depth under every blend in either order: `RenderWorld` opens with
    // `FUN_003b7150(0)` (D:L236792), `ZBUF_1.ZMSK` 0 for the whole walk (`FUN_003afe70` D:L304682-304710). Three's order
    // keeps the transparent list and the walk's order (`restOrder`). Was `drawState(spec, engineOn)` alone, no depth
    // under a blend in three's order, so the env pass showed through FISH HOOK's blended slopes (NU.R7). The LOD fade
    // twins keep `drawState`'s no-depth state (`./lodFade`); `THREE_ORDER_WALK_HOLES_READING` (research 330 §6).
    const state = b.shadow
      ? { transparent: true, depthWrite: false, factors: { src: 'srcAlpha' as const, dst: 'oneMinusSrcAlpha' as const } }
      : b.alphaPass ? alphaPassState(spec, engineOn)   // the pass writes no depth (ZMSK = 1, `FUN_003b7150(1)`)
      : b.receive ? { ...drawState(spec, engineOn), depthWrite: true } : drawState(spec, engineOn);
    const { material } = b;
    const carrier = spec.blend === 'destination';
    material.polygonOffset = b.shadow;                  // off the ground it lies on, so it cannot z-fight it
    material.polygonOffsetFactor = b.shadow ? -1 : 0;
    material.polygonOffsetUnits = b.shadow ? -1 : 0;
    // Textures shown: the game's own expression, node for node. Hidden (the Forge's Draw menu): every sample dropped,
    // a scrolling one's too.
    const hasTexture = (texturedOn || uvCheckerOn) && b.textured;   // the UV checker draws through the textured graphs
    material.colorNode = highlight && !hasTexture ? MAGENTA
      : carrier ? (hasTexture ? CARRIER : CARRIER_PLAIN)
      : (texturedOn || uvCheckerOn ? b.scrollNode : undefined) ?? (b.receive ? (hasTexture ? shadowGraphsOf(softShadow).SHADED : shadowGraphsOf(softShadow).SHADED_PLAIN) : (hasTexture ? SHADED_SELF : SHADED_PLAIN_SELF));
    material.transparent = state.transparent;
    material.depthWrite = state.depthWrite;
    Object.assign(material, blendFactorsFor(state.factors));
    material.alphaTest = spec.alphaTest;
    // A shadow decal has no back to cull: its quad carries the cull flag like the prop it belongs to,
    // and culled by its winding it vanished from above, which is the only place it is ever seen from.
    material.side = spec.cull && !b.shadow ? FrontSide : DoubleSide;
    // A destination brighten reads only `As`, which the GS does not fog; fogging the carrier would fog it.
    material.fog = spec.fog && !carrier;
    material.needsUpdate = true;
    const twin = fades.get(material);                    // a LOD fade's twin follows every change (W1.3)
    if (twin) applyFade(b, twin);
  };

  /**
   * One material per (texture, fog, kind). The texture's own state block -- blend, alpha test, wrap,
   * filtering (`./materialSpec`) -- is the same for every draw of it; what varies per packet is the
   * `PRIM.FGE` fog bit, so a sky texture drawn fogged in one chunk and clear in another gets two -- and
   * whether the packet's vertices carry an alpha ramp (`vertexAlpha`), which makes a solid texture's
   * draw blend (research 82 round 5), so Vigilance's grass gets an opaque material and a blended one --
   * and whether the draw is the alpha pass's (`alphaPass`), which writes no depth: the same texture can
   * be drawn in the walk and in the pass.
   */
  const materialCache = new Map<string, Basic>();
  const materialFor = (name: string | null, fog: boolean, kind: 'mesh' | 'line', cull: boolean, scroll: [number, number] | null = null, receive = true, vertexAlpha = false, alphaPass = false, scrollPath: string | null = null): Basic => {
    const cacheKey = `${kind}|${name ?? ''}|${fog ? 1 : 0}|${cull ? 1 : 0}|${scroll ? `${scroll[0]},${scroll[1]}` : ''}|${receive ? 'r' : ''}|${vertexAlpha ? 'v' : ''}|${alphaPass ? 'a' : ''}${scrollPath !== null ? `|x${scrollPath}` : ''}`;
    const cached = materialCache.get(cacheKey);
    if (cached) return cached;
    const rgba = name === null ? undefined : map.textures[name];
    const flags = name === null ? undefined : map.textureFlags[name];
    const spec = materialSpec(flags, fog, blendGraded, cull, undefined, vertexAlpha);
    let texture = name === null ? undefined : textures.get(name);
    if (!texture && name !== null && rgba) {
      texture = newTexture(rgba, spec, map.textureMips?.[name]);
      textures.set(name, texture);
    }
    // Backface culling is the visual's own flag on the disc (`VISUAL_FLAG_CULL`, `@s2u/scene`).
    //
    // SEMANTICS section 6: the right-handed cross product of a triangle's edges in index order *is*
    // the stored face normal, on all 8,764 non-degenerate Frostfire triangles, and VU1's cull handler
    // (`0x06`, research/13 section 4.2) keeps a triangle when the eye is on that side. So
    // counter-clockwise is front, which is three.js's default, and `FrontSide` is what the hardware
    // does -- for the visuals whose command list contains the cull, which the EE emits when bit 3 of
    // the visual's `vparams` is set (`FUN_003b5f20`, `flags & 8`). The flag is clear on exactly the
    // things drawn from both sides: Frostfire's ladders, whose rungs used to vanish from behind under
    // the old rule (cull where the texture is solid), grates, fan blades, Bitter Jungle's foliage,
    // Desert Glory's grass, rugs, the glow quads; and set on the solid objects, Crossroads' awning
    // included -- two coincident single-sided sheets that plaid when drawn double-sided.
    // IP5 (`./worldInstancing`, a renderer-internal adaptation): a mesh material's instanced draws share their programs.
    const material: Basic = kind === 'mesh' ? new WorldMeshMaterial() : new LineBasicNodeMaterial();
    material.map = texture ?? null;
    material.vertexColors = false;                     // the shading graph reads the attribute itself
    const entry: Built = { material, flags, fog, textured: !!texture, cull, shadow: name !== null && SHADOW_TEXTURE.test(name), scrollNode: null, receive, vertexAlpha, alphaPass };
    const mip = gsMipLod(flags?.gs);
    if (texture && mip && name && qualityNames.has(name) && kind === 'mesh') quality.add(texture);
    if (texture && (scroll || mip || scrollPath !== null)) {
      // A scrolling texture gets a graph of its own: the same modulate, with the uv pushed along by an
      // offset that `frame` advances. So does a mipmapped one, whose level is the GS's, off the depth
      // (`gsTexel`). One program each, a handful per map at most.
      let at: Node<'vec2'> = uv();
      if (scroll) {
        const offset = vec2Uniform(0, 0);
        at = at.add(offset);
        scrolling.push({ offset, carry: [0, 0], du: scroll[0], dv: scroll[1], sky: name !== null && SKY_DOME_TEXTURE_ADAPTATION.test(name) });
      }
      // LATER 782: a scrolled node's own offset (`setNodeUvOffset`), beside the band's: both add to the coordinates.
      // Its cost on MP71 (the dev-disc test `fishHookMotion.devdisc.test.ts`, the loader's case): +0 draws, +5 materials
      // (81 against 76 with the same parts untagged; seven carry an offset) -- one program each, as the band's.
      if (scrollPath !== null) {
        const own = vec2Uniform(0, 0);
        at = at.add(own);
        uvOffsets.set(scrollPath, [...(uvOffsets.get(scrollPath) ?? []), own]);
        material.userData.uvOffset = own;
      }
      const variants = new Map<number, ColorNode>();
      const graph = (): ColorNode => {
        const key = (mip && experimentalAssets.mipOn ? 1 : 0) + quality.key(texture!) * 2 + (receive && softShadow ? 8 : 0);
        let colour = variants.get(key);
        if (!colour) {
          const moved = vec4(checkered(quality.sample(texture!, at) ?? gsTexel(texture!, at, mip), at).mul(receive ? nightLit(editorLit(vertexColor())) : carriedLane)).clamp(0, 1);
          colour = vec4(moved.rgb.mul(brighten).mul(receive ? shadowGraphsOf(softShadow).unshadowed : float(1)), moved.a);
          variants.set(key, colour);
        }
        return colour;
      };
      entry.scrollNode = graph();
      if (mip || receive) graphUpdates.push(() => {
        const next = graph();
        if (next !== entry.scrollNode) { entry.scrollNode = next; apply(entry); }
      });
    }
    apply(entry);
    built.push(entry);
    materialCache.set(cacheKey, material);
    return material;
  };

  /**
   * The detail pass (W1.6). For every draw whose texture binds a detail record (`LoadedMap.detail`), a
   * second mesh over the same geometry -- a child of the base, so it moves, instances and hides with it --
   * drawn with the detail texture. What the console did (SEMANTICS §7, §11.6): VU1's `0x30`/`0x32` kick
   * the pass's GS state, multiply the staging `S`,`T` by the record's `uv` and re-run the draw handler over
   * the same vertices, colours and `PRIM`. So the graph is the base's modulate on a scaled uv, the fog bit
   * and the cull are the base's, and the blend is the record's (`detailDrawState`).
   *
   * One material and one graph per bound (texture, fog, cull), as the scrolling textures have: the scale
   * and the gate are uniforms, so the passes share a program. A few per map, twelve at most (MP53).
   *
   * **The gate** (PF-30, ruling PF.R50; `DETAIL_SWITCH_READING`): the pass is on or off for a whole visual -- its
   * centroid's range squared, over the magnification (`rangeSqScale`), `<=` the visual's range (`FUN_003374c0`
   * D:L235405-235418) -- with no fade. The centroid is the `detailCentroid` attribute (not `centroid`, a GLSL ES 3.0
   * keyword): per vertex on a world draw (each merged visual's own, `MeshData.centroids`) and on a prop's single mesh
   * (its visual's, in model space), per instance on an instanced prop (each placement's, in the group's frame;
   * `InstancedMesh`'s own matrix is the identity). Either way `modelViewMatrix` takes it to the eye, and the switch is
   * made per vertex on a per-visual point, so every fragment of a visual agrees. A visual whose `vparams` lacks bit 14
   * (`LoadedMesh.detailOn` false, `DETAIL_BIT14_READING`) gets no pass at all.
   * The facades take none (no facade is drawn with a bound texture) and nor do the line strips: the two
   * handlers re-run the triangle draw handlers `0x1780`/`0x1a78` (research 13 §4.8), and the two strip
   * groups that cite a bound texture (MP11's `ground.tif`, MP61's `wall_white.tif`) are one pixel wide.
   */
  let detailOn = true;
  const detailMaterials = new Map<string, { material: MeshBasicNodeMaterial; flags: TextureFlags | undefined; fog: boolean; cull: boolean; vertexAlpha: boolean; spec: DetailSpec }>();
  /**
   * The render view's range² factor on the GPU (PF-29, ruling PF.R49; PF-30): `1 / view.magnification`,
   * `LOD_SCALE_READING`'s range² / m, on the detail gate's centroid range². Written by `frame`; one uniform for every
   * detail graph.
   */
  // Render group (CPS H9, 2026-11-03: a render-group uniform is compared once a render, not once a draw; a browser
  // adaptation on the CPU side only).
  const rangeSqScale = uniform(1).setName('detailRangeSqScale').setGroup(renderGroup);
  /**
   * PF.R60 (`./detailDistance`): the detail distance factor squared, on every pass's range uniform in both of
   * `detailColor`'s branches -- a browser adaptation laid over the original's gate; 1 (the original) by default.
   */
  let detailDistance = 1;
  let detailDistanceSq = 1;
  /** PF-30: each detail pass's gate range squared -- its visual's own (`LoadedMesh.detailRange`) or its record's. */
  const detailRangeOf = new WeakMap<Object3D, number>();
  /** PF-30: an instanced prop's per-placement centroid refresh, run whenever a placement's matrix is put. */
  const centroidRefresh = new WeakMap<Object3D, (i: number) => void>();
  /** Each detail pass beside the draw it lies on, whose place in the order it follows. */
  const details: { mesh: Mesh; base: Object3D }[] = [];
  /**
   * The pass's colour: `clamp(texel(uv * scale) * vertex)`, brightened; its alpha times the gate, 1 or 0 for the whole
   * visual (`detailSwitch`'s rule). The gate's two uniforms ride `material.userData.detailGate` for the tests.
   */
  const detailColor = (texture: Texture, spec: DetailSpec, material: MeshBasicNodeMaterial): ColorNode => {
    const scale = uniform(spec.scale).setName('detailUvScale');
    const range = uniform(spec.range).setName('detailRange');
    // The visual's range is the disc's (PF-30); the detail distance (PF.R60, an adaptation) scales it by factor²,
    // and the Experimental view's own Distance stacks on top.
    if (experimentalAssets.detailOn) range.onObjectUpdate(({ object }) => (object ? detailRangeOf.get(object) ?? spec.range : spec.range) * detailDistanceSq * experimentalAssets.detailRangeSq);
    else range.onObjectUpdate(({ object }) => (object ? detailRangeOf.get(object) ?? spec.range : spec.range) * detailDistanceSq);
    // The GS picks the detail's level off the depth as it does the base's; the uv scale does not enter it.
    const texel = vec4(gsTexel(texture, uv().mul(scale), gsMipLod(map.textureFlags[spec.texture]?.gs)).mul(nightLit(editorLit(vertexColor())))).clamp(0, 1);
    // The visual's centroid at the eye, its range squared over the magnification (`rangeSqScale`, set by `frame`), `<=`
    // the visual's range: `FUN_003374c0` D:L235405-235418. Per vertex, on a point every vertex of the visual shares.
    const centroid = modelViewMatrix.mul(vec4(attribute('detailCentroid', 'vec3'), 1)).xyz;
    const on = varying(select(centroid.dot(centroid).mul(rangeSqScale).lessThanEqual(range), float(1), float(0)));
    material.userData.detailGate = { rangeSqScale, range };
    const alpha = texel.a.mul(on);
    return vec4(texel.rgb.mul(brighten).mul(shadowGraphsOf(softShadow).unshadowed), experimentalAssets.detailOn ? alpha.mul(experimentalAssets.detailStrength).clamp(0, 1) : alpha);
  };
  /** Puts a detail pass's state on its material: its list follows its base's, which the two switches move. */
  const applyDetail = (entry: { material: MeshBasicNodeMaterial; flags: TextureFlags | undefined; fog: boolean; cull: boolean; vertexAlpha: boolean; spec: DetailSpec }): void => {
    const state = detailDrawState(entry.spec, drawState(materialSpec(entry.flags, entry.fog, blendGraded, entry.cull, undefined, entry.vertexAlpha), engineOn));
    const { material } = entry;
    material.transparent = state.transparent;
    material.depthWrite = state.depthWrite;
    material.depthFunc = LessEqualDepth;
    applyCoplanarOffset(material);                    // MAC-FLOOR: the test room's instrument only; off in a match
    Object.assign(material, blendFactorsFor(state.factors));
    material.side = entry.spec.cull ? FrontSide : DoubleSide;
    material.fog = entry.spec.fog;
    material.needsUpdate = true;
  };
  const detailMaterialFor = (base: string, fog: boolean, cull: boolean, vertexAlpha: boolean): MeshBasicNodeMaterial | null => {
    const key = `${base}|${fog ? 1 : 0}|${cull ? 1 : 0}|${vertexAlpha ? 'v' : ''}`;
    const cached = detailMaterials.get(key);
    if (cached) return cached.material;
    const flags = map.textureFlags[base];
    const spec = materialSpec(flags, fog, blendGraded, cull, map.detail[base], vertexAlpha).detail;
    const rgba = spec ? map.textures[spec.texture] : undefined;
    if (!spec || !rgba) return null;
    let texture = textures.get(spec.texture);
    if (!texture) {
      // A detail texture's own `CLAMP_1` is REPEAT on both axes on all 65 detail records whose texture is
      // on the disc; 62 of them ask `TEX1` for the mipmaps the minification at `uv` times needs.
      texture = newTexture(rgba, { ...materialSpec(map.textureFlags[spec.texture], fog, true, false), wrapS: 'repeat', wrapT: 'repeat' },
        map.textureMips?.[spec.texture]);
      textures.set(spec.texture, texture);
    }
    const material = new WorldMeshMaterial();          // IP5: an instanced prop's pass shares its program
    material.vertexColors = false;                     // the graph reads the attribute itself
    const variants = new Map<number, {colour: ColorNode; gate: unknown}>();
    const graph = (): ColorNode => {
      const key = (experimentalAssets.mipOn ? 1 : 0) + (experimentalAssets.detailOn ? 2 : 0) + (softShadow ? 4 : 0);
      let variant = variants.get(key);
      if (!variant) {
        const colour = detailColor(texture!, spec, material);
        variant = {colour, gate: material.userData.detailGate}; variants.set(key, variant);
      }
      material.userData.detailGate = variant.gate;
      return variant.colour;
    };
    material.colorNode = graph();
    graphUpdates.push(() => {
      const next = graph();
      if (next !== material.colorNode) { material.colorNode = next; material.needsUpdate = true; }
    });
    const entry = { material, flags, fog, cull, vertexAlpha, spec };
    applyDetail(entry);
    detailMaterials.set(key, entry);
    return material;
  };
  const refreshDetail = (): void => {
    for (const d of details) d.mesh.visible = detailOn && texturedOn && !uvCheckerOn && !wireframeOn && geometryOn;
    for (const e of envPasses) e.mesh.visible = envOn && texturedOn && !uvCheckerOn && !wireframeOn && geometryOn;
  };

  /**
   * The environment-map pass (VU1 `0x34`/`0x36`, research 15 §6; `envVertex` in `./materialSpec` is its CPU twin):
   * over every draw whose visual names a reflection material (`LoadedMesh.reflect`), a second mesh on the same geometry
   * with the material's texture sampled at the sphere-map `st` of the reflection off the vertex's normal, coloured by
   * the material's base colour and faded by `(1 + a) * vertex alpha * rim` -- a faint sky on Blood Lake's, Fish Hook's
   * and Enowapi's water, the clouds on Sujo's glass. Computed per vertex, as the VU does, and interpolated. Its
   * `ALPHA` and `TEX1` are the texture's own (source-alpha, bilinear on all of them), it depth-tests less-or-equal
   * against its base (`TEST_1` `0x5000c`, GEQUAL, on every env texture's bind packet: research 330 §7, `ENV_PASS_TEST_READING`) and writes none, fogged as its base is.
   */
  let envOn = true;
  const envPasses: { mesh: Mesh; base: Object3D }[] = [];
  const envMaterials = new Map<string, MeshBasicNodeMaterial>();
  const envByPalette = new Map((map.envMaterials ?? []).map((e) => [e.index + 1, e]));
  const envMaterialFor = (index: number, fog: boolean, cull: boolean): MeshBasicNodeMaterial | null => {
    const key = `${index}|${fog ? 1 : 0}|${cull ? 1 : 0}`;
    const cached = envMaterials.get(key);
    if (cached) return cached;
    const m = envByPalette.get(index);
    const rgba = m ? map.textures[m.texture] : undefined;
    if (!m || !rgba) return null;
    let texture = textures.get(m.texture);
    if (!texture) {
      texture = newTexture(rgba, materialSpec(map.textureFlags[m.texture], fog, true, false), map.textureMips?.[m.texture]);
      textures.set(m.texture, texture);
    }
    const V = positionWorld.sub(cameraPosition);
    const R = V.sub(normalWorld.mul(V.dot(normalWorld).mul(2)));
    const turned = vec3(R.z, R.x, R.y);                          // the block's basis rows (0,1,0), (0,0,1), (1,0,0)
    const falls = turned.z.lessThan(0);
    const rim = select(falls, turned.z.add(m.rimOffset).mul(m.rimSlope).max(0), float(1));
    const clamped = vec3(turned.x, turned.y, turned.z.max(0));
    const length = select(falls, clamped.length(), V.length());
    const st = varying(clamped.xy.div(length).mul(m.uvScale).add(0.5));
    const alpha = varying(vertexColor().a.mul((1 + m.rgba[3]) / 128).mul(rim));
    const texel = textureNode(texture, st);
    const colour = texel.rgb.mul(vec3(m.rgba[0] / 128, m.rgba[1] / 128, m.rgba[2] / 128)).clamp(0, 1);
    const material = new WorldMeshMaterial();          // IP5: an instanced prop's pass shares its program
    material.name = `env ${m.texture}`;
    material.vertexColors = false;
    const envColour = new Map<boolean, ColorNode>();      // VS-12: per shadow sampling, as the world's graphs
    const envGraph = (): ColorNode => {
      let c = envColour.get(softShadow);
      if (!c) { c = vec4(colour.mul(brighten).mul(shadowGraphsOf(softShadow).unshadowed), texel.a.mul(alpha).clamp(0, 1)); envColour.set(softShadow, c); }
      return c;
    };
    material.colorNode = envGraph();
    graphUpdates.push(() => {
      const next = envGraph();
      if (next !== material.colorNode) { material.colorNode = next; material.needsUpdate = true; }
    });
    material.transparent = true;
    material.depthWrite = false;
    material.depthFunc = LessEqualDepth;
    applyCoplanarOffset(material);                    // MAC-FLOOR: the test room's instrument only; off in a match
    Object.assign(material, blendFactorsFor({ src: 'srcAlpha', dst: 'oneMinusSrcAlpha' }));
    material.side = cull ? FrontSide : DoubleSide;
    material.fog = fog;
    envMaterials.set(key, material);
    return material;
  };
  const addEnv = (base: Mesh, part: LoadedMesh): void => {
    if (!part.reflect || !part.normals) return;
    const material = envMaterialFor(part.reflect, part.fog, part.cull);
    if (!material) return;
    // The reflection needs the vertex normal the VU reads; the base draws never did. `part` is the chunk as
    // decoded -- a prop's normals in model space, which the instance matrix turns, a world part's already world.
    if (!base.geometry.getAttribute('normal')) base.geometry.setAttribute('normal', new BufferAttribute(part.normals, 3));
    let mesh: Mesh;
    if (base instanceof InstancedMesh) {
      const instanced = new InstancedMesh(base.geometry, material, base.count);
      instanced.instanceMatrix = base.instanceMatrix;
      mesh = instanced;
    } else mesh = new Mesh(base.geometry, material);
    mesh.name = `${base.name} (env)`;
    mesh.frustumCulled = base.frustumCulled;
    mesh.renderOrder = envOrderOf(base);                // the walk's: after the detail pass; the alpha pass's: right after its base (LATER 593)
    mesh.visible = envOn && texturedOn && !uvCheckerOn && !wireframeOn && geometryOn;
    base.add(mesh);
    envPasses.push({ mesh, base });
  };
  /**
   * Hangs a detail pass under a queued base draw, when its texture binds one and its visual's `vparams` has bit 14
   * (PF-30: `LoadedMesh.detailOn`, `FUN_003b6e10` D:L308392), with the centroid its gate measures from.
   */
  const addDetail = (base: Mesh, part: LoadedMesh): void => {
    if (part.textureName === null || SHADOW_TEXTURE.test(part.textureName) || !map.detail[part.textureName]) return;
    if (part.detailOn === false) return;
    const material = detailMaterialFor(part.textureName, part.fog, part.cull, part.vertexAlpha === true);
    if (!material) return;
    const geometry = base.geometry;
    let mesh: Mesh;
    if (base instanceof InstancedMesh) {
      const instanced = new InstancedMesh(geometry, material, base.count);
      instanced.instanceMatrix = base.instanceMatrix;       // the same placements, uploaded once
      mesh = instanced;
      // Per placement, in the group's frame: the visual's model-space centroid through each instance's matrix, again
      // whenever a placement is put (a door's swing, a hidden member).
      const centre = new Vector3(...(part.centre ?? centreOf(part)));
      const at = new InstancedBufferAttribute(new Float32Array(base.count * 3), 3);
      const m = new Matrix4(), p = new Vector3();
      const refresh = (i: number): void => {
        base.getMatrixAt(i, m);
        p.copy(centre).applyMatrix4(m);
        at.setXYZ(i, p.x, p.y, p.z);
        at.needsUpdate = true;
      };
      for (let i = 0; i < base.count; i++) refresh(i);
      geometry.setAttribute('detailCentroid', at);
      centroidRefresh.set(base, refresh);
    } else {
      mesh = new Mesh(geometry, material);
      // Per vertex: a world draw's merged visuals each their own (the group's frame), a prop's mesh its one visual's
      // (model space, the mesh's matrix placing it). LOD copies share a geometry and a model-space centroid.
      if (!geometry.getAttribute('detailCentroid')) {
        geometry.setAttribute('detailCentroid', new BufferAttribute(part.centroids ?? centroidsOf(part, part.centre ?? centreOf(part)), 3));
      }
    }
    detailRangeOf.set(mesh, part.detailRange ?? map.detail[part.textureName]!.range);
    mesh.name = `${base.name} (detail)`;
    mesh.frustumCulled = base.frustumCulled;
    mesh.renderOrder = detailRenderOrder(base.renderOrder, true);      // half a step behind the base, whatever list numbered it
    mesh.visible = detailOn && texturedOn && !uvCheckerOn && !wireframeOn && geometryOn;
    base.add(mesh);
    details.push({ mesh, base });
  };

  /**
   * Building an object is cheap; *drawing it the first time* is not, because that is when three uploads
   * its texture and geometry and compiles its program. So nothing is added to the group here. Each
   * object becomes a one-line task, and `main.ts` runs those across frames (`./scheduler`), which turns
   * one 1,700 ms frame into a few dozen short ones. The world's tasks come first and are what the first
   * paint waits for; the props follow behind it.
   */
  const revealWorld: (() => void)[] = [];
  const revealProps: (() => void)[] = [];
  const propObjects: Object3D[] = [];
  const worldObjects: Object3D[] = [];
  const box = new Box3();
  /**
   * A draw's `renderOrder` with the engine order off. The engine sorts nothing but its alpha pass: a visual is drawn
   * as the walk reaches it (`CPipe::RenderNode`), so the walk's own order stands, scaled under the detail passes'
   * half step -- it is what keeps a sky dome's fading cap over the ring under it, and a grass overlay over the cobbles
   * it fades onto, where three's back-to-front sort by object centre put them the other way about. The alpha pass is
   * held at 1, after every draw of the walk, where three's own back-to-front sort within it stands in for the console's
   * far-to-near one (`FUN_00336f60`) and is not it: three keys a draw by the clip-space depth of its bounding sphere's
   * centre through `matrixWorld`, the console by the range to the visual's centroid through the matrix it is drawn with
   * (`FUN_003371b0` D:L235314-235317), so the two part where depth and range order two draws otherwise, or a box
   * centre sits off its centroid (FACADES-2's census: 53 of 48,479 overlapping facade camera-pairs, all on MP9's
   * far-tree cards). The engine order keys by the range (`reorderAlphaPass`). The shadows were already there in all
   * but number: a decal over the world.
   */
  const restOrder = (d: Drawn): number => (inAlphaPass(d) ? ALPHA_PASS_REST_ORDER : d.order * REST_WALK_SCALE);
  /**
   * An env pass's `renderOrder` from its base's. A walk draw's goes after the detail pass, after the whole walk in three's
   * order (`ENV_PASS_PLACE_READING`'s NU15-W2, unchanged). An alpha-pass draw's (INV-WATER-LOOK F2) is its base's own
   * number until `frame` numbers the pass, then right after it (`alphaEnvOrder`): the console draws the reflection in
   * the visual's own list, straight after its base (`FUN_003b5b90` D:L307758-307779 via `FUN_003b4580`; research 330
   * §1.2). Was base + 0.75 -- 1.75, after the whole pass and every particle.
   */
  const envOrderOf = (base: Object3D): number => {
    const d = drawnByObject.get(base);
    return d && inAlphaPass(d) && !engineOn ? base.renderOrder : detailRenderOrder(base.renderOrder, true) + 0.25;
  };
  /** An alpha-pass prop placement's key point: the visual's model-space centroid through `m` (LATER 593, F3); else none. */
  const alphaKeyAt = (part: LoadedMesh, m: Matrix4): number[] | null =>
    part.alphaPass && part.centre ? new Vector3(...part.centre).applyMatrix4(m).toArray() : null;
  /** Each drawn object's record, for the passes hung under it (`addDetail`, `addEnv`). */
  const drawnByObject = new WeakMap<Object3D, Drawn>();
  /**
   * XBOX-PERF piece 5 (the review of 6861b9ca87, D2; R2671): each merged run's members in packet order, each with its own
   * place in the walk (`LoadedMesh.order`) -- what the engine order draws in the run's place (`drawRunsAsMembers`) and
   * numbers (`reorder`), and what the wireframe overlays cover (`later`). Filled by `hangRunMembers`.
   */
  const runMemberMeshes = new Map<Object3D, { mesh: Mesh; place: number }[]>();
  /**
   * A run member's `renderOrder` with the engine order off: its packet's own `restOrder` (place times 2^-24; a run is never
   * in the alpha pass, `propMergeRefusal`). Its wireframe overlay reads it; the member is drawn at it while the wireframe
   * is shown (`drawRunsAsMembers`, C99's finding 1).
   */
  const memberRestOrder = (place: number): number => place * REST_WALK_SCALE;
  /**
   * Queues an object with its place in the scene walk and its grid cells, and grows the map's extent by it.
   * Its `renderOrder` is `restOrder`'s until the engine order numbers it (`reorder`).
   */
  const later = (
    queue: (() => void)[], object: Object3D, order: number, cells: readonly number[], alternate: boolean,
    texture: string | null, line = false, lod: Drawn['lod'] = null, alphaPass = false, key: readonly number[] | null = null,
  ): void => {
    object.updateWorldMatrix(false, false);
    // An alternate state is not part of the extent the camera frames: it sits where its twin sits.
    // XBOX-PERF piece 5 task 2 (Codex on a006c208b7): a merged run grows the extent by its members ALONE, each the packet's
    // own box through the run's matrix (`hangRunMembers`, before this call), as each packet's own mesh grew it unmerged --
    // never by the run's combined box, which through a turned placement is larger (the far plane and the fallback fog).
    if (!alternate) {
      if (object.userData[PROP_RUN_DRAW] === true) { for (const m of object.children) if (m.userData[PROP_RUN_MEMBER] === true) box.expandByObject(m); }
      else box.expandByObject(object);
    }
    const shadow = texture !== null && SHADOW_TEXTURE.test(texture);
    const c = new Box3().setFromObject(object).getCenter(new Vector3());
    // LATER 593 (F3): the alpha pass keys by the visual's centroid where the caller has it (`Drawn.centre`).
    const centre: [number, number, number] = key ? [key[0]!, key[1]!, key[2]!] : [c.x, c.y, c.z];
    // A prop's draw carries its entry's model name, by the tag the prop loop puts on it before it comes here
    // (`forgeBaseProp`): what `setWorldPartsHidden` tests a prop draw by.
    const propTag = queue === revealProps ? (object.userData['forgeBaseProp'] as { prop: number } | undefined) : undefined;
    const model = propTag ? map.props[propTag.prop]?.modelName : undefined;
    const d: Drawn = { object, order, cells, alternate, off: alternate, shadow, alphaPass, centre, line, lod,
      ...(queue === revealProps ? (model ? { model } : {}) : { world: true as const, texture }) };
    drawn.push(d);
    drawnByObject.set(object, d);
    object.renderOrder = restOrder(d);
    object.visible = geometryOn && shownOf(d);
    // Its overlay made on demand; a merged run's are its members', one a packet (D2, above `makeWireframeOverlays`).
    if (object instanceof Mesh && !(object instanceof LineSegments)) {
      const members = runMemberMeshes.get(object);
      if (members) for (const { mesh } of members) wireframeSources.push(mesh);
      else wireframeSources.push(object);
    }
    // CPS H13 (`./sceneMatrix`): flagged as it joins the frozen group -- `prepare` may have computed it parked off it.
    queue.push(() => { group.add(object); object.matrixWorldNeedsUpdate = true; });
    (queue === revealProps ? propObjects : worldObjects).push(object);
  };

  /** MAP-02: a mesh of its own drawn for one placement at `path` (none: not switchable), switched by `Drawn.off`. */
  const switchMesh = (key: string | undefined, path: string | undefined, mesh: Object3D): void => {
    const d = drawnByObject.get(mesh);
    if (d) gateOn(path, (refused) => { d.zoned = refused; });   // SCENE-REGION-GATE: a mesh of its own under a gated held node
    if (key === undefined || path === undefined || !d) return;
    switchable.push({ key, path, setOff: (off) => { d.off = off; }, setCut: (cut) => { d.cut = cut; } });
    // PB-9b (`setNodeOpacity`): a mesh of its own takes its node's opacity through its material's twin.
    if (mesh instanceof Mesh && !(mesh instanceof InstancedMesh)) {
      const rest = lodRest.get(mesh) ?? built.find((b) => b.material === mesh.material);
      if (rest) { lodRest.set(mesh, rest); faded.push({ path, object: mesh }); }
    }
  };
  /** PB-9b: the meshes `setNodeOpacity` reaches, by their node's path. */
  const faded: { path: string; object: Mesh }[] = [];

  /** LATER 951: the world chunks of a translated node (`LoadedMesh.movePath`), made movable once `movableMesh` stands. */
  const followedWorld: [string, Mesh][] = [];
  for (const part of map.world) {
    const mesh = new Mesh(worldGeometry(part), materialFor(part.textureName, part.fog, 'mesh', part.cull, part.scroll, true, part.vertexAlpha === true, part.alphaPass === true, part.scrollPath ?? null));
    mesh.name = part.textureName ?? 'untextured';
    // LATER 782: the offset `setNodeUvOffset` writes, on the draw (unrendered evidence reads it here).
    if (part.scrollPath && (mesh.material as Basic).userData.uvOffset) mesh.userData.uvOffset = (mesh.material as Basic).userData.uvOffset;
    if (!part.textureName) untexturedDraws++;
    prepareWorldFrustum(mesh);                           // conservative geometry bound, including large chunks
    // The marks' clip (`./markClip` `entryOf`) keys this draw as the world's one node; it read that off `frustumCulled`
    // false until the cull above (PR #672) could turn it on, so the world's draws are named outright.
    mesh.userData.worldDraw = true;
    // The Forge's geometry editor moves a draw's vertices in place while a gizmo drags (`./forge/geometry/editor`).
    mesh.userData.worldPart = part;
    later(revealWorld, mesh, part.order, part.cells ?? [], part.alternate, part.textureName, false, null, part.alphaPass === true, part.alphaPass ? part.centre ?? null : null);
    switchMesh(part.switchPath ? `w:${part.switchPath}` : undefined, part.switchPath, mesh);
    // SCENE-REGION-GATE: a world chunk under a gated held node is refused with it (its `movePath`, the held node's own).
    if (part.movePath) { const d = drawnByObject.get(mesh); if (d) gateOn(part.movePath, (refused) => { d.zoned = refused; }); }
    // OBF-22: the marks' clip files a mark on it under its switch path (`./markClip`, `lastNodePath`), so `setNodeActive`
    // at or above that path takes the mark (`holdOnNode`). Not `nodePath`: the world chunk is not a placement that moves --
    // but for a chunk under a sky held at the camera (`movePath`, below), which `movableMesh` gives a `nodePath`.
    if (part.switchPath) mesh.userData.switchPath = part.switchPath;
    // LATER 951 (research 436): a sky a program holds at the camera -- its chunks, in world space, moved whole by its
    // node's translation from rest (`moveNode`, the identity base).
    if (part.movePath) followedWorld.push([part.movePath, mesh]);
    addDetail(mesh, part);
    addEnv(mesh, part);
    triangles += part.indices.length / 3;
  }

  // Test-room model pack: one GLB where the worker left a level piece out of `map.world` (`worldPieces`). The anchor
  // is that piece's top-level node. Scale, rotation and position are already on the clone, as they are for a prop.
  // No swaps, and this adds nothing: the draws above are the ones this loop has always built. Collision is the map's.
  for (const piece of map.worldSwaps ?? []) {
    if (!hasMappedModel(piece.id)) continue;
    const mesh = cloneMappedModel(piece.id);
    if (!mesh) continue;
    mesh.name = piece.id;
    mesh.applyMatrix4(new Matrix4().fromArray(piece.anchor));
    later(revealWorld, mesh, piece.order, piece.cells, false, null);
  }

  /**
   * DOORS: every prop placement by its node's path, and how to put it at a matrix (`moveNode`); `delta` is the swing it
   * stands at now (the identity on disc). `rider`: a mark hung on the placement (`attachToNode`), not a placement.
   */
  interface Movable { path: string; base: Matrix4; delta: Matrix4; set: (m: Matrix4) => void; rider?: boolean }
  const movable: Movable[] = [];
  /**
   * `movable` by path (`./nodePathIndex`; a browser performance adaptation): `moveNode` runs once a moved node a tick, and
   * the scan it replaces compared every movable draw of the map each time. Filled as the build fills
   * `movable` (`addMovable`), so no move pays for it; a mark hung or let go (`attachToNode`) keeps it in step.
   */
  const movableAt = new Map<string, Movable[]>();
  const addMovable = (m: Movable): void => { movable.push(m); addNodePath(movableAt, m); };
  const moveScratch = new Matrix4(), moveDelta = new Matrix4();
  /** LATER 277: the marks held on a node, let go when it (or one above it) is switched off (`holdOnNode`). */
  const markHolds: { path: string; gone: () => void }[] = [];
  /** CPS H9 step 1: the objects whose own transform is written after the build, kept auto-updating (`freezeStatic`). */
  const movers = new Set<Object3D>();
  /**
   * LATER 1919: an alpha-pass draw moved here is keyed where it stands now, its rest key (`Drawn.centre`, the visual's
   * centroid through `base`) carried through the move from rest, `m x inverse(base)`: the console keys each alpha visual by
   * its centroid through the matrix it is drawn with (`FUN_003371b0` D:L235314-235322; r0004 `FUN_00354750`
   * D4:L256488-256496). Was the key at build, never moved, so a held draw could sort by where it rested (suspected, not
   * reproduced, for the owner's MP52 view: LATER 1924). Paid per move; per frame for a node held at the camera (a held node is moved each
   * frame the camera moves): one point through the matrix per moved alpha draw, into one reused scratch vector
   * (`keyScratch`), nothing allocated after a draw's first move. A draw never moved keeps its key exactly. A facade's key
   * is re-made every frame from its pose (`facadeAlphaKey`) and wins.
   */
  const keyScratch = new Vector3();
  const movableMesh = (path: string | undefined, mesh: Object3D, base: Matrix4): void => {
    if (!path) return;
    movers.add(mesh);
    mesh.userData.nodePath = path;                        // the marks' clip reads it (`./markClip`, `lastNodePath`)
    const rest = base.clone();
    let model: Vector3 | null = null;                     // the rest key in the placement's model space, taken at the first move
    addMovable({
      path, base: base.clone(), delta: new Matrix4(), set: (m) => {
        m.decompose(mesh.position, mesh.quaternion, mesh.scale);
        mesh.updateMatrix();
        const d = drawnByObject.get(mesh);
        if (!d || !inAlphaPass(d)) return;
        model ??= new Vector3(...d.centre).applyMatrix4(rest.clone().invert());
        keyScratch.copy(model).applyMatrix4(m).toArray(d.centre);
      },
    });
  };
  for (const [path, mesh] of followedWorld) movableMesh(path, mesh, new Matrix4());
  /**
   * LATER 951 (research 436, the review's F1): a placement under a node a program holds at the camera
   * (`MapMeta.motion.translated`) -- a facade there (MP53's and MP71's suns) is made movable as a crane's is.
   */
  const follows = (path: string | undefined): boolean => !!path && (map.meta?.motion?.translated ?? []).some((t) => under(path, t));
  /** A piece under a hook, `epan_N` or `hcont_N`: drawn on its own and not frustum-culled with a shared instance. */
  const craneRide = (path: string | undefined): boolean => !!path && (map.cranes ?? []).some((spec) => craneRides(spec, path));
  /**
   * A mapped model is one GLB per instance, gathered here and drawn after the loop so every sub-part is seen first.
   * The instance is the scene path through the last `=<model name>` (`worldmodel/door=crate`). A longer path is a
   * piece of that same prop, including the hidden alternate (broken) pieces. With no path, the placement's
   * translation is the instance, so pieces that share a spot still collapse. Two nodes may share that path (the
   * scene names both the same), and each is its own instance: the root of that path nearest the placement. The GLB
   * is anchored on that root's world matrix (`LoadedMap.instanceRoots`), including when the root draws nothing. One
   * root for the path keeps the path alone as the key. A map without those roots falls back to the shown piece
   * closer to that path. A tie keeps the first root in the scene's order (a strict `<`), and there is no distance
   * bound: every piece of the path belongs to some root, and a bound would only leave a hole where the native draw is
   * skipped. `moveNode` and `setNodeActive` reach every clone of a shared path and `attachToNode` binds the first, as
   * the native placements of that path already do.
   */
  interface InstanceRoot { path: string; matrix: Matrix4 }
  const rootsByPath = new Map<string, InstanceRoot[]>();
  for (const root of map.instanceRoots ?? []) {
    const key = root.path.toLowerCase();
    const list = rootsByPath.get(key) ?? [];
    list.push({ path: root.path, matrix: new Matrix4().fromArray(root.matrix) });
    rootsByPath.set(key, list);
  }
  const swapSpots = new Map<string, { key: string; modelName: string; matrix: Matrix4; path?: string; order: number; cells: readonly number[]; alternate: boolean; propIndex: number; place: number; pathLength: number; root?: InstanceRoot }>();
  const instanceKey = (modelName: string, path: string | undefined, matrix: Float32Array, at: number): { key: string; root?: InstanceRoot } => {
    if (path) {
      const lower = path.toLowerCase();
      const mark = `=${modelName.toLowerCase()}`;
      let from = 0;
      let hit = -1;
      while (from < lower.length) {
        const next = lower.indexOf(mark, from);
        if (next < 0) break;
        const end = next + mark.length;
        if (end === lower.length || lower[end] === '/') hit = next;
        from = next + 1;
      }
      const base = hit >= 0 ? lower.slice(0, hit + mark.length) : lower;
      const roots = rootsByPath.get(base);
      if (roots && roots.length > 1) {
        const px = matrix[at + 12] ?? 0, py = matrix[at + 13] ?? 0, pz = matrix[at + 14] ?? 0;
        let best = 0;
        let bestD = Number.POSITIVE_INFINITY;
        for (let r = 0; r < roots.length; r++) {
          const e = roots[r]!.matrix.elements;
          const dx = px - (e[12] ?? 0), dy = py - (e[13] ?? 0), dz = pz - (e[14] ?? 0);
          const d = dx * dx + dy * dy + dz * dz;
          if (d < bestD) { bestD = d; best = r; }
        }
        return { key: `${base}#${best}`, root: roots[best] };
      }
      return { key: base, root: roots?.[0] };
    }
    return { key: `${modelName.toLowerCase()}@${matrix[at + 12]},${matrix[at + 13]},${matrix[at + 14]}` };
  };
  /** XBOX-PERF piece 5 task 2: every place in the walk a draw of the map holds (`drawPlaces`), made at the first run. */
  let places: ReadonlyMap<number, number> | null = null;
  /** XBOX-PERF piece 5 task 2: every run member's own geometry, freed by `dispose` (its buffers are its run's). */
  const runMemberGeometries: BufferGeometry[] = [];
  /**
   * XBOX-PERF piece 5 task 2, the fresh review's F1 and F2 (product track): `run` is the CAMERAS' draw of `packets` and
   * nothing else (`PROP_RUN_DRAW`). Under it hangs one MEMBER mesh a packet, in packet order (`PROP_RUN_MEMBER`): for the
   * readers that find the world's meshes by `visible` -- the effect lights' receivers, the marks' clip, the mark colour's
   * ray -- each answers as the packet's own draw did. A member is the packet alone over the run's SHARED buffers: the run's
   * attribute objects (position, uv and colour: a re-light reaches it), its own index a view of the run's (the packet's
   * triangles, the same memory: the clip and the ray read the index whole, never a draw range), its own box and sphere
   * (as `geometryOf` computes the packet's), the run's material read through (the fading twin too), its name, path and
   * place. On no camera layer: never drawn -- but under the engine order, where the members are drawn in the run's place
   * (`drawRunsAsMembers`, the review of 6861b9ca87's D2). As the run's child at the identity it is switched, cut, banded and
   * moved with it, and a stack walk meets the members where it met the packets' meshes (the run sits where the first one sat).
   * Its `visible` reads its run's, and a write of what it reads changes nothing (the fourth fold: a renderer warm-up's
   * save-and-restore under a hidden run left it hidden for good, below), so it is drawn wherever its packet's mesh was.
   */
  const hangRunMembers = (run: Mesh, packets: readonly LoadedMesh[]): void => {
    run.userData[PROP_RUN_DRAW] = true;
    const shared = run.geometry;
    const index = shared.getIndex()!.array as Uint32Array;
    const members: { mesh: Mesh; place: number }[] = [];
    runMemberMeshes.set(run, members);
    let from = 0;
    for (const packet of packets) {
      const g = new BufferGeometry();
      for (const name of Object.keys(shared.attributes)) g.setAttribute(name, shared.getAttribute(name));
      g.setIndex(new BufferAttribute(index.subarray(from, from + packet.indices.length), 1));
      from += packet.indices.length;
      const own = new BufferGeometry().setAttribute('position', new BufferAttribute(packet.positions, 3));
      own.computeBoundingBox();
      own.computeBoundingSphere();
      g.boundingBox = own.boundingBox;
      g.boundingSphere = own.boundingSphere;
      runMemberGeometries.push(g);
      const member = new Mesh(g, run.material);
      Object.defineProperty(member, 'material', { get: () => run.material, set: () => {}, configurable: true });
      // R1 (libraryModelJoin L1 with the merge on): a member is visible exactly when its run is (`./runMembers`' rule for
      // the held runs), read through -- whatever switches the run (a node, a placement, a band, the alternate view), a
      // walker that reads a mesh's own `visible` meets the packet's state, never a `true` under a run switched off. Its own
      // flag stays settable (an instrument's fault, `e2e/worldMergeDiscScene.ts` `offerRunDraw`, hides a member alone).
      // The world merge's fourth fold (XP-WORLDMERGE-PC4: MP81's sky undrawn at the roof spawn, the engine order on): a
      // write that leaves what the flag reads unchanged changes nothing. The setter wrote the own flag whatever the run's
      // state, so a member's `visible` written back as read -- `prepare`'s save-and-restore of each draw of its list
      // (`./renderer` `compileOne`, `renderer.ts:580`, `:582`, `:595`; every draw a prop's traverse finds, a run's members
      // too, `renderer.ts:899`, `:902`, and again on the glow tail, `:923`) -- turned it off for good when its run was
      // hidden then (refused by the region gate, an alternate piece, a band out of range): the run shown again, its
      // members stayed hidden, and the engine order, which draws the members in the run's place (`drawRunsAsMembers`),
      // drew none of its packets. Now `false` lands only on a member that reads shown (its run shown: a hide of the member
      // alone), and `true` always lands (the own flag's rest state), so any save-and-restore over which the run's state
      // holds puts back exactly what it found (`test/worldMergeMembers.devdisc.test.ts`).
      let shownOwn = true;
      Object.defineProperty(member, 'visible', { get: () => shownOwn && run.visible, set: (v: boolean) => { if (v || run.visible) shownOwn = v; }, configurable: true });
      member.name = run.name;
      member.layers.disableAll();
      member.frustumCulled = run.frustumCulled;
      member.userData = { ...run.userData, [PROP_RUN_MEMBER]: true };
      delete member.userData[PROP_RUN_DRAW];
      delete member.userData['propPieces'];
      member.renderOrder = memberRestOrder(packet.order);   // its packet's own number (D2): `reorder` numbers it on
      members.push({ mesh: member, place: packet.order });
      run.add(member);
    }
  };
  for (const [propIndex, prop] of map.props.entries()) {
    const count = prop.matrices.length / 16;
    /** A placement's cells; an instanced draw is filed under all of its placements' (`LoadedMesh.cells`). */
    const cellsOf = (i: number): readonly number[] => prop.cells?.[i] ?? [];
    const allCells = [...new Set(prop.cells?.flat() ?? [])];
    // Test-room model pack (`modelPackHook`): a visitor's GLB in place of this prop's mesh. With no pack installed
    // `hasMappedModel` is false and the draw below is the one this loop has always built. Collision is the map's,
    // not this mesh. A facade entry shares the model name (`m_facade` non-zero) but is the flare billboard, not
    // the mesh the pack replaces, so it falls through and is built below.
    if (hasMappedModel(prop.modelName) && prop.facade === 0) {
      for (let i = 0; i < count; i++) {
        const path = prop.paths?.[i];
        const keyed = instanceKey(prop.modelName, path, prop.matrices, i * 16);
        const spot = { key: keyed.key, root: keyed.root, modelName: prop.modelName, matrix: new Matrix4().fromArray(prop.matrices, i * 16), path, order: prop.order, cells: cellsOf(i), alternate: prop.alternate, propIndex, place: i, pathLength: path?.length ?? Number.MAX_SAFE_INTEGER };
        const prev = swapSpots.get(spot.key);
        if (!prev || (prev.alternate !== spot.alternate ? !spot.alternate : spot.pathLength < prev.pathLength)) swapSpots.set(spot.key, spot);
      }
      continue;
    }
    // A world chunk's normals are rotated into world space by `loadMap` before they are lit; a prop's
    // are not, because the rotation lives in the placement matrix instead. Lighting them unrotated
    // would light a turned prop as though it faced the way it was modelled, so they are rotated here
    // by the first placement. A prop drawn in several placements that do not share a rotation is still
    // lit by the first one's: one `InstancedMesh` has one set of vertex colours, and splitting it into
    // a mesh per placement would cost 26 draws to fix a shading error of a few degrees.
    const rotation = new Matrix4().fromArray(prop.matrices, 0);
    // XBOX-PERF piece 5 task 2 (product track: a CPU-side browser adaptation, `./worldMerge`): a SINGLE placement's
    // consecutive packets of one key (`propRunKey`, runs cut at a tied place: `propRuns`) merged as source data
    // (`mergePropRun`) and drawn by the branch below that drew each of them -- the same triangles in the same order,
    // through the same matrix, material, band, path, switch key and mover, at the first packet's place, where nothing
    // else of the map is drawn between (`drawPlaces`). Not a packet that hangs a detail or environment pass
    // (`propBindsPass`), not an editing view (its tools address packets), not a model-pack swap (above); with the
    // switch off (`worldMergeOn`) no run is made. A merged mesh says how many packets it draws (`userData.propPieces`) and
    // carries a member mesh a packet for the scene's other readers (`hangRunMembers`).
    // Codex on 933d70cc14 (C99, finding 4): the run lookup (`pieces`) is made on that path alone and kept only where a run
    // was merged; null otherwise -- the switch off, an entry the arm does not take, an entry with no run -- and never read.
    let pieces: Map<LoadedMesh, readonly LoadedMesh[]> | null = null;
    let drawnParts: readonly LoadedMesh[] = prop.parts;
    if (count === 1 && prop.facade === 0 && !options.editorLight && worldMergeOn()) {
      places ??= drawPlaces(map);
      const runs = new Map<LoadedMesh, readonly LoadedMesh[]>();
      drawnParts = propRuns(prop.parts, (p) => (propBindsPass(p, map.detail) ? null : propRunKey(p, prop, map.detail)), places).flatMap((run) => {
        if (run.key === null || run.members.length < 2) return run.members;
        const merged = mergePropRun(run.members, false);
        if (!merged) return run.members;
        runs.set(merged, run.members);
        return [merged];
      });
      if (runs.size > 0) pieces = runs;
    }
    for (const part of drawnParts) {
      // Research 439: each visual has its own band (`LoadedMesh.lod`: `vparams` byte 5 into `LOD_Object`); an entry's
      // band, where a hand-built map gives one, bands every part.
      const band = part.lod ?? prop.lod;
      const run = pieces === null ? undefined : pieces.get(part);   // XBOX-PERF piece 5 task 2: a merged run's packets
      if (prop.facade !== 0) {
        // A facade node -- a lamp flare, a star, the moon -- is turned to face the camera by the
        // engine every frame: left where it was modelled a flare is edge-on from most of the map and
        // a flat card from the rest. Each placement becomes its own mesh at its node's origin, its
        // geometry in the node's model space, and `frame` turns it about that origin as `FUN_00317fc0`
        // turns the node (`turnFacade`, `./facade`, #291). The visual keeps its own cull bit: the turn
        // puts the camera on the node's -z side, so a culled quad wound to face +z is never seen --
        // Desert Glory's checker cross under the garage's light, Bitter Jungle's far-tree markers.
        // LATER 112: the world model's facade nodes come here too (`loadMap`'s `place`), M72's smoke columns with the texture
        // scroll (`TextureScroll_Object`, `part.scroll`) their merged world draw carried.
        const flareMaterial = materialFor(part.textureName, part.fog, 'mesh', part.cull, part.scroll, true, part.vertexAlpha === true, part.alphaPass === true);
        if (!part.textureName) untexturedDraws += count;
        for (let i = 0; i < count; i++) {
          const m = new Matrix4().fromArray(prop.matrices, i * 16);
          const mesh = new Mesh(geometryOf(rotateNormals(part, m), lighting, lit, unlitOn ? unbakedLevel() : null), flareMaterial);
          mesh.name = `${prop.modelName} (flare)`;
          const pose = { quaternion: new Quaternion(), scale: new Vector3() };
          m.decompose(mesh.position, pose.quaternion, pose.scale);
          // Research 439: a banded flare (Death Trap's bulbs and glows) is shown in its band at its node's origin.
          const lod = band ? { band, at: mesh.position.clone(), visible: lodVisible(band, 0), last: false } : null;
          later(revealProps, mesh, part.order, cellsOf(i), prop.alternate, part.textureName, false, lod, part.alphaPass === true);
          // LATER 114: `frame` lights a part with normals again under the turned ones (`FacadeRelight`); the load's bake
          // above is the pose on disc's. LATER 113: the alpha key from the visual's centroid (`facadeAlphaKey`).
          const relight = part.normals ? new FacadeRelight({ ...part, normals: part.normals }, mesh.geometry.getAttribute('color') as BufferAttribute | InterleavedBufferAttribute) : null;
          billboards.push({ mesh, facade: prop.facade, pose, drawn: drawnByObject.get(mesh)!, centroid: part.centre ?? centreOf(part), relight });
          switchMesh(`${propIndex}:${i}`, prop.paths?.[i], mesh);
          // A crane facade is still turned to the camera in `frame` (quaternion only). The translation has to be a
          // movable, or a piece under the hook stays where it was modelled (`craneRides`).
          // LATER 951: so does a facade under a sky held at the camera (`follows`), or it stays where the map placed it.
          if (craneRide(prop.paths?.[i]) || follows(prop.paths?.[i])) { movableMesh(prop.paths?.[i], mesh, m); mesh.frustumCulled = false; }
        }
        triangles += (part.indices.length / 3) * count;
        continue;
      }
      const geometry = geometryOf(rotateNormals(part, rotation), lighting, lit, unlitOn ? unbakedLevel() : null);
      // F-B (FACADES-2): a prop's texture scroll (`TextureScroll_Object`, `part.scroll`) as a world part's: the skies, the
      // dust and rain that follow, the monitors (180 parts on 8 maps).
      // LATER 1903 (research 436 s4): a placement under a node a program's `SCROLL_MOTION` scrolls (`MapMeta.motion.scrolled`)
      // -- M71's and M72's library tank treads -- takes that node's own offset (`setNodeUvOffset`), as a scrolled world
      // chunk does (`LoadedMesh.scrollPath`). The begin registers the node's visuals and its children's (r0004 `FUN_00330a60`
      // D4:L234834-234850, from D4:L116130), stopping at a visual of type 1, a `CMesh` (D4:L234837): each tread holds two
      // visuals with no `vtype` key and no children (T72Y_GEO.ZED), a plain `CVisual` of type 0xff (`FUN_003e62e0`
      // D4:L341798 defaults -1; `FUN_003e64e0` D4:L341965), so both are registered. Its own material per placement, so a
      // mesh per placement (two tanks, two offsets).
      const scrolledPaths = map.meta?.motion?.scrolled ?? [];
      const scrollPaths = scrolledPaths.length === 0 ? [] : Array.from({ length: count }, (_, i) => {
        const path = prop.paths?.[i];
        let best: string | null = null;
        if (path) for (const e of scrolledPaths) if (under(path, e) && (best === null || e.length > best.length)) best = e;
        return best;
      });
      if (scrollPaths.some((s) => s !== null)) {
        for (let i = 0; i < count; i++) {
          const material = materialFor(part.textureName, part.fog, 'mesh', part.cull, part.scroll, true, part.vertexAlpha === true, part.alphaPass === true, scrollPaths[i] ?? null);
          if (!part.textureName) untexturedDraws++;
          const mesh = new Mesh(geometry, material);
          mesh.name = prop.modelName;
          mesh.userData['forgeBaseProp'] = { prop: propIndex, index: i };
          if (run) mesh.userData['propPieces'] = run.length;
          if (scrollPaths[i] && (material as Basic).userData.uvOffset) mesh.userData.uvOffset = (material as Basic).userData.uvOffset;
          const m = new Matrix4().fromArray(prop.matrices, i * 16);
          mesh.applyMatrix4(m);
          movableMesh(prop.paths?.[i], mesh, m);
          if (craneRide(prop.paths?.[i])) mesh.frustumCulled = false;
          const lod = band ? { band, at: new Vector3().setFromMatrixPosition(m), visible: lodVisible(band, 0), last: false } : null;
          if (run) hangRunMembers(mesh, run);
          later(revealProps, mesh, part.order, cellsOf(i), prop.alternate, part.textureName, false, lod, part.alphaPass === true, alphaKeyAt(part, m));
          switchMesh(`${propIndex}:${i}`, prop.paths?.[i], mesh);
          addDetail(mesh, part);
          addEnv(mesh, part);
        }
        triangles += (part.indices.length / 3) * count;
        continue;
      }
      const material = materialFor(part.textureName, part.fog, 'mesh', part.cull, part.scroll, true, part.vertexAlpha === true, part.alphaPass === true);
      if (!part.textureName) untexturedDraws++;
      // Research 439 s4a: a RAMPED band fades each placement through its own opacity, which an instanced draw cannot carry
      // (LATER 1136), so a ramped part is a mesh per placement; an UNRAMPED band only shows or hides a placement, so a
      // banded part with several placements stays one instanced draw below, each instance hidden outside its band.
      if (band && (count === 1 || lodRamped(band))) {
        // A visual in a LOD band is shown by the camera's range to its node's origin in each placement
        // (`LOD_BAND_ANCHOR_READING`): a ramped band's placements are each their own mesh, faded through its twin.
        const rest = built.find((b) => b.material === material);   // what its fading twin is made from
        for (let i = 0; i < count; i++) {
          const mesh = new Mesh(geometry, material);
          mesh.name = `${prop.modelName} (lod)`;
          mesh.userData['forgeBaseProp'] = { prop: propIndex, index: i };
          if (run) mesh.userData['propPieces'] = run.length;
          const m = new Matrix4().fromArray(prop.matrices, i * 16);
          mesh.applyMatrix4(m);
          movableMesh(prop.paths?.[i], mesh, m);
          if (craneRide(prop.paths?.[i])) mesh.frustumCulled = false;
          const at = new Vector3().setFromMatrixPosition(m);
          if (run) hangRunMembers(mesh, run);
          later(revealProps, mesh, part.order, cellsOf(i), prop.alternate, part.textureName, false, { band, at, visible: lodVisible(band, 0), last: false }, part.alphaPass === true, alphaKeyAt(part, m));
          switchMesh(`${propIndex}:${i}`, prop.paths?.[i], mesh);
          if (rest) lodRest.set(mesh, rest);
          addDetail(mesh, part);
          addEnv(mesh, part);
          // The census's record (a development build's alone: the literal folds away in a release build, LOD pool fold n1).
          // XBOX-PERF piece 5 meets piece 2: a banded single placement's merged run is drawn here, its members hung under
          // it (`hangRunMembers`, above) -- recorded, as every draw of this branch, but unshaped: pooled under no rule
          // (`./lodPool` refuses it again by its flag). Its members are no pass: `pass` is a detail or environment pass.
          if (import.meta.env.DEV) {
            const shape = mesh.frustumCulled && mesh.userData[PROP_RUN_DRAW] !== true ? lodPoolShape(mesh) : null;   // a crane's rider moves: left as it is
            const detail = mesh.children.some((c) => c.name.endsWith(' (detail)')), env = mesh.children.some((c) => c.name.endsWith(' (env)'));
            lodPoolDraws.push({
              mesh, material, shape, order: part.order, pass: detail || env, model: prop.modelName, texture: part.textureName,
              placement: i, placements: count, detail, env, mirrored: m.determinant() <= 0, pathed: !!prop.paths?.[i],
            });
          }
        }
        triangles += (part.indices.length / 3) * count;
        continue;
      }
      if (count === 1) {
        const mesh = new Mesh(geometry, material);
        mesh.name = prop.modelName;
        mesh.userData['forgeBaseProp'] = { prop: propIndex, index: 0 };
        if (run) mesh.userData['propPieces'] = run.length;
        mesh.applyMatrix4(new Matrix4().fromArray(prop.matrices, 0));
        movableMesh(prop.paths?.[0], mesh, new Matrix4().fromArray(prop.matrices, 0));
        if (craneRide(prop.paths?.[0])) mesh.frustumCulled = false;
        if (run) hangRunMembers(mesh, run);
        later(revealProps, mesh, part.order, cellsOf(0), prop.alternate, part.textureName, false, null, part.alphaPass === true, alphaKeyAt(part, new Matrix4().fromArray(prop.matrices, 0)));
        switchMesh(`${propIndex}:0`, prop.paths?.[0], mesh);
        addDetail(mesh, part);
        addEnv(mesh, part);
      } else {
        const mesh = new InstancedMesh(geometry, material, count);
        mesh.name = prop.modelName;
        mesh.userData['forgeBaseProp'] = { prop: propIndex };
        // MAP-02: each member's matrix now and whether the world's state hides it (a hidden one is drawn at the zero
        // matrix, nothing on screen, unless `setAlternate` shows everything); the group starts as `prop.alternate`.
        const now = Array.from({ length: count }, (_, i) => new Matrix4().fromArray(prop.matrices, i * 16));
        const hidden: boolean[] = new Array(count).fill(prop.alternate);
        const cut: boolean[] = new Array(count).fill(false);           // LATER 165 (`setNodeCut`)
        // Research 439 s4a: an unramped banded part's instance outside its band, at the zero matrix as a hidden state is.
        const outOfBand: boolean[] = new Array(count).fill(band !== null && !lodVisible(band, 0));
        // SCENE-REGION-GATE: the members the region gate refuses (`setRegionMask`); null where none lies under a gated node.
        const zoned: boolean[] | null = (prop.paths ?? []).some((p) => !!p && regionGates.some((g) => under(p, g.path))) ? new Array(count).fill(false) : null;
        const put = (i: number): void => { mesh.setMatrixAt(i, (hidden[i] && !alternateOn) || cut[i] || outOfBand[i] || zoned?.[i] ? ZERO_MATRIX : now[i]!); centroidRefresh.get(mesh)?.(i); };
        const putAll = (): void => { for (let i = 0; i < count; i++) put(i); mesh.instanceMatrix.needsUpdate = true; mesh.boundingSphere = null; };
        putAll();
        // Put again (and uploaded) only when a member's hidden state or the show-everything view changed since the last
        // put: `refreshVisibility` runs at every LOD band crossing, which changes neither.
        let dirty = false, putWith = alternateOn;
        instancePuts.push(() => { if (!dirty && putWith === alternateOn) return; dirty = false; putWith = alternateOn; putAll(); });
        if (prop.paths) mesh.userData.nodePaths = prop.paths;   // per instance, for the marks' clip (`./markClip`)
        // Research 439 s4a: each instance of a banded part tested at its own node's origin (`LOD_BAND_ANCHOR_READING`),
        // its last-copy rule decided with every other band at its spot (`lodIsLast`, H92 as built), put again at a crossing.
        if (band) {
          for (let i = 0; i < count; i++) {
            lodInstances.push({
              band, at: new Vector3().setFromMatrixPosition(now[i]!), last: false, visible: !outOfBand[i],
              set: (visible) => { if (outOfBand[i] !== !visible) { outOfBand[i] = !visible; dirty = true; } },
            });
          }
        }
        for (let i = 0; i < count; i++) {
          const path = prop.paths?.[i];
          // The detail and env passes share `instanceMatrix` (`addDetail`, `addEnv`): one write moves them too.
          if (path) addMovable({ path, base: new Matrix4().fromArray(prop.matrices, i * 16), delta: new Matrix4(), set: (m) => { now[i]!.copy(m); put(i); mesh.instanceMatrix.needsUpdate = true; mesh.boundingSphere = null; } });
        }
        later(revealProps, mesh, part.order, allCells, prop.alternate, part.textureName, false, null, part.alphaPass === true);
        const drawnMesh = drawnByObject.get(mesh)!;
        for (let i = 0; i < count; i++) {
          const path = prop.paths?.[i];
          if (path) switchable.push({ key: `${propIndex}:${i}`, path, setOff: (off) => { if (hidden[i] !== off) dirty = true; hidden[i] = off; drawnMesh.off = hidden.every(Boolean); }, setCut: (c) => { if (cut[i] !== c) dirty = true; cut[i] = c; } });
          if (zoned) gateOn(path, (refused) => { if (zoned[i] !== refused) dirty = true; zoned[i] = refused; drawnMesh.zoned = zoned.every(Boolean); });
        }
        addDetail(mesh, part);
        addEnv(mesh, part);
      }
      triangles += (part.indices.length / 3) * count;
    }
  }
  for (const spot of swapSpots.values()) {
    const mesh = cloneMappedModel(spot.modelName);
    if (!mesh) continue;
    const matrix = spot.root?.matrix ?? spot.matrix;
    const path = spot.root?.path ?? spot.path;
    mesh.name = spot.modelName;
    mesh.traverse((part) => {
      if (part instanceof Mesh) part.userData['forgeBaseProp'] = { prop: spot.propIndex, index: spot.place };
    });
    mesh.applyMatrix4(matrix);
    movableMesh(path, mesh, matrix);
    later(revealProps, mesh, spot.order, spot.cells, spot.alternate, null, false, null, false);
    switchMesh(`${spot.propIndex}:${spot.place}`, path, mesh);
  }

  // Which LOD copy is the last at its spot (`lodIsLast`): the copies of one object share a placement,
  // so the others at a placement are the bands within a stride of it -- a drawn copy's or an instanced band's (research
  // 439 s4a), alike. Hundreds of placements at most, once.
  {
    const spots: { band: LodBand; at: Vector3; mark: (last: boolean) => void }[] = [];
    for (const d of drawn) if (d.lod) { const lod = d.lod; spots.push({ band: lod.band, at: lod.at, mark: (last) => { lod.last = last; } }); }
    for (const e of lodInstances) spots.push({ band: e.band, at: e.at, mark: (last) => { e.last = last; } });
    for (const s of spots) {
      const bandsHere: LodBand[] = [];
      for (const o of spots) if (o !== s && o.at.distanceToSquared(s.at) < LOD_SAME_SPOT_SQ) bandsHere.push(o.band);
      s.mark(lodIsLast(s.band, bandsHere));
    }
  }

  /**
   * FG-32 (the forge's hide, a browser adaptation): a prop placement's strips in the line groups, by its place in the walk
   * (`LoadedLineGroup.spans`): `saved` holds the points while `setPlacementActive` has them collapsed onto the span's first.
   */
  const lineSpans = new Map<number, { position: BufferAttribute; first: number; count: number; saved: Float32Array | null }[]>();
  // The GS LINE_STRIP geometry (SEMANTICS section 12): power lines, lamp brackets, guy ropes, light
  // filaments. The hardware draws these one pixel wide at any distance, textured (`TME`) along the
  // strip with uvs that run well outside 0..1, gouraud, fogged and blended -- `PRIM = IIP|TME|FGE|ABE`
  // on all 194 packets. A `LineSegments` per (texture, fog) with the same shading graph the meshes use
  // draws exactly that: the texture repeats along the rope, and the vertex colour shades it.
  for (const strip of map.lines ?? []) {
    const geometry = new BufferGeometry();
    // FG-32: a group holding props' strips gets its own copy of the points, so a hidden placement's collapse
    // (`setPlacementActive`) writes this view's and never the loaded map's.
    const position = new BufferAttribute(strip.spans ? strip.positions.slice() : strip.positions, 3);
    geometry.setAttribute('position', position);
    for (const s of strip.spans ?? []) {
      const list = lineSpans.get(s.walk) ?? [];
      list.push({ position, first: s.first, count: s.count, saved: null });
      lineSpans.set(s.walk, list);
    }
    geometry.setAttribute('uv', new BufferAttribute(strip.uvs, 2));
    const colors = new Float32Array(strip.colors.length);
    const part: Lightable = { colors: strip.colors, normals: strip.normals, lit: false };
    if (unlitOn) applyUnbaked(part, colors, 4, 0, unbakedLevel()); else applyLighting(part, lighting, colors);
    const attribute = new BufferAttribute(colors, 4);
    geometry.setAttribute('color', attribute);
    lit.push({ part, attribute });
    const segments = new LineSegments(geometry, materialFor(strip.textureName, strip.fog, 'line', false));
    segments.name = `line strips (${strip.textureName ?? 'untextured'})`;
    segments.frustumCulled = false;
    if (!strip.textureName) untexturedDraws++;
    lineObjects.push(segments);
    // LATER 120: one placement's strips under a facade turn, in its model space: put at its pose on disc, then turned by
    // `frame` about its origin as the facade meshes are (`billboards`). Its points are never re-lit (`lit` false above).
    const pose = strip.turn ? { quaternion: new Quaternion(), scale: new Vector3() } : null;
    if (strip.turn && pose) {
      new Matrix4().fromArray(strip.turn.matrix).decompose(segments.position, pose.quaternion, pose.scale);
      segments.quaternion.copy(pose.quaternion);
      segments.scale.copy(pose.scale);
      segments.updateMatrix();   // `lineGroups()` reads the placed matrix before any frame
    }
    // `later` files the object in `drawnByObject` (its `Drawn`), so the push after it always finds one.
    later(revealProps, segments, strip.order, strip.cells ?? [], false, null, true);
    if (strip.turn && pose) billboards.push({ mesh: segments, facade: strip.turn.facade, pose, drawn: drawnByObject.get(segments)!, centroid: [0, 0, 0], relight: null });
  }

  /**
   * CPS H9 step 1, 2026-11-03: three recomposed every static matrix each frame, 0.66 ms of the owner's PC's frame (16-seat
   * live Frostfire, CDP profile: `scene.updateMatrixWorld()` in the main render; `Object3D.updateMatrixWorld`, `updateMatrix`
   * and `Matrix4.compose` in the Drawing category's top self-time). Every object the group holds is final by here, so a
   * static one has its local matrix composed once and `matrixAutoUpdate` turned off: three's walk skips its `compose`. A
   * CPU-side browser adaptation: the matrices are the very ones the per-frame compose made, so the picture is unchanged.
   * `matrixWorldAutoUpdate` is left on, so the walk still reaches and multiplies every object (a mover under a static one
   * moves). What keeps auto-updating, its own transform written after the build: the facades and turned strips (`frame`'s
   * `turnFacade`, `setBillboards`), and every placement `moveNode` / `spinLocalX` reaches (`movableMesh`: doors, gates,
   * cranes, turrets, every pathed placement). An instanced draw's placements move in `instanceMatrix`, never its own
   * transform, and a mover's detail and env passes hang at the identity under it, so those are frozen. An object already
   * off (a pack's node with its own matrix) is left as it is.
   *
   * LANE P L1 (2026-12-08; a CPU-side browser adaptation, product track): a `movableMesh` placement is frozen too. Its
   * transform is written only by its `Movable.set` (`moveNode`, `spinLocalX`), which decomposes the matrix into its
   * position, quaternion and scale and calls `updateMatrix()` at once -- the same compose of the same values the
   * per-frame walk made at the next frame, and `updateMatrix` flags the world update -- so nothing composes it between
   * moves. On B1 (MP2, 16 seats) the walk recomposed ~160 such placements every frame that nothing moved, and ~576
   * effect-light overlays beside them, which copy their receiver's flag (`./effectLights` `pair`: a frozen receiver's
   * matrix is copied at each pairing). Only the facades and turned strips stay auto-updating: `turnFacade` and
   * `setBillboards` write their pose without a compose.
   */
  const live = new Set<Object3D>(billboards.map((b) => b.mesh));
  for (const b of billboards) movers.add(b.mesh);
  const freezeStatic = (o: Object3D): void => {
    if (live.has(o) || !o.matrixAutoUpdate) return;
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  };
  for (const object of [...worldObjects, ...propObjects]) object.traverse(freezeStatic);
  const poolRule = lodPoolRule();
  if (poolRule === 'partBare') for (const members of groupLodPool(lodPoolDraws, 'partBare')) {
    const { material } = members[0]!;
    lodPools.push(makeLodPool(members.map((d) => d.mesh), material, group, `lod pool ${material.name || members[0]!.mesh.name}`));
  } else if (poolRule === 'gapless') {
    // The pool made exact (`./lodPoolExact`): the pools of the census's `gapless` rule, cut where another draw lies
    // between (`groupLodPoolGapless`, from every other walk draw's order as `lodPoolStats` reads them), a pool a material
    // can place by its members' matrices alone (`WorldMeshMaterial`, no `positionNode`), and no more members than a uniform
    // block takes. The pools stand down under the engine order (`engineOn`: it numbers every draw itself).
    const candidates = new Set<Object3D>(lodPoolDraws.map((d) => d.mesh));
    const others = [0, ...drawn.filter((d) => !candidates.has(d.object) && !inAlphaPass(d)).map((d) => d.order)];
    const fits = lodPoolDraws.filter((d) => d.material instanceof WorldMeshMaterial && d.material.positionNode === null);
    const unfit = lodPoolDraws.filter((d) => !fits.includes(d)).map((d) => d.order);
    for (const run of groupLodPoolGapless(fits, [...others, ...unfit]).pools) {
      for (let at = 0; at < run.length; at += LOD_POOL_CAP) {
        const members = run.slice(at, at + LOD_POOL_CAP);
        if (members.length < 2) continue;
        const { material } = members[0]!;
        lodPools.push(makeLodPool(members.map((d) => d.mesh), material, group, `lod pool ${material.name || members[0]!.mesh.name}`,
          { exact: true, gapless: true, standDown: () => engineOn }));
      }
    }
  }
  group.updateMatrix();
  group.matrixAutoUpdate = false;
  group.updateMatrixWorld(true);

  // W2.4: the held weapon, built like a prop placed once -- the world's materials, lit by the map's rig -- but kept
  // out of `group`, the reveal queues, the extent and the triangle count: it belongs to the player, not the map,
  // and `./shot` moves it every frame. Its normals are lit in the weapon's own frame, not re-lit as it turns.
  // Every weapon as the rifle always was: the world's materials, no world shadow received (the hand's, as the grenade).
  const heldBuilt = new Map<string, Group | null>();
  /**
   * XBOX-PERF piece 1: a held packet's merge key on this world (`./heldMerge` `heldMergeKey`, with its built texture's
   * sampler), or null when it stays its own draw. Also null when its material keeps a graph of its own (`Built.scrollNode`:
   * a scrolled, mip-read or quality-sampled texture). A cutout keys by its texture too, so a cutout run never spans
   * textures and keeps its one shared material: a pass reading a material's `alphaTest` sees what it saw.
   */
  const heldWorldKey = (part: LoadedMesh, held: HeldPartFacts): string | null => {
    if (!held.built || held.built.scrollNode !== null) return null;
    const key = heldMergeKey(part, held.facts);
    if (key === null) return null;
    const { flags } = held.facts;
    const cutout = materialSpec(flags, part.fog, true, part.cull).alphaTest > 0 || materialSpec(flags, part.fog, false, part.cull).alphaTest > 0;
    return cutout ? `${key}|${part.textureName}` : key;
  };
  /**
   * A held packet's facts, read once a packet with the arm on and shared by `heldWorldKey` and the tag in `held`: its
   * shared material's `Built` entry and the key's facts (its texture's flags, its built texture's sampler).
   */
  type HeldPartFacts = { built: Built | undefined; facts: HeldKeyFacts };
  const heldFactsOf = (part: LoadedMesh): HeldPartFacts => {
    const m = materialFor(part.textureName, part.fog, 'mesh', part.cull, null, false);
    const t = m.map;
    return {
      built: built.find((x) => x.material === m),
      facts: {
        flags: part.textureName === null ? undefined : map.textureFlags[part.textureName],
        sampler: t ? { minFilter: t.minFilter, magFilter: t.magFilter, wrapS: t.wrapS, wrapT: t.wrapT, colorSpace: t.colorSpace, flipY: t.flipY } : null,
      },
    };
  };
  /**
   * XBOX-PERF piece 1: one material for a held run of several textures -- the held models' own graph (`SHADED_SELF`) with
   * the texel picked by the vertex's `texSlot` (the landed body merge's select, `./bodyView` `mergedDraw`: the last slot
   * unless an earlier one is named). `like` is the first member's: `apply` puts its spec on this material as on the
   * members', so every toggle reaches both alike; `built` holds it for the toggles and `dispose`. One a (material, names).
   */
  const heldSlotMaterials = new Map<string, Basic>();
  const heldSlotMaterial = (names: readonly string[], like: Built): Basic => {
    const key = `${like.material.uuid}|${names.join('|')}`;
    const cached = heldSlotMaterials.get(key);
    if (cached) return cached;
    const maps = names.map((name) => textures.get(name)!);
    const slot = attribute('texSlot', 'float');
    let picked = textureNode(maps[maps.length - 1]!, uv()) as unknown as Node<'vec4'>;
    for (let i = maps.length - 2; i >= 0; i--) picked = select(slot.lessThan(i + 0.5), textureNode(maps[i]!, uv()), picked) as unknown as Node<'vec4'>;
    const moved = vec4(checkered(picked, uv()).mul(carriedLane)).clamp(0, 1);
    const material = new WorldMeshMaterial();
    material.name = `held slots ${names.join(' ')}`;
    material.map = maps[0]!;
    material.vertexColors = false;
    const entry: Built = { ...like, material, textured: true, scrollNode: vec4(moved.rgb.mul(brighten), moved.a) };
    apply(entry);
    built.push(entry);
    heldSlotMaterials.set(key, material);
    return material;
  };
  /** XBOX-PERF piece 1: every held run piece's own geometry, freed by `dispose` (its buffers are its run's). */
  const heldMemberGeometries: BufferGeometry[] = [];
  /**
   * XBOX-PERF piece 1, the mend of the landed arm (product track: a CPU-side browser adaptation; `./runMembers`): `run` is
   * the CAMERAS' draw of `pieces` and nothing else (`RUN_DRAW`). Each piece lives on as a MEMBER mesh in a list ON THE RUN
   * (`runMembersOf`), in stored order, for the effect lights alone -- their receivers chose each piece by its own bounds, and
   * a light's overlay re-drew the piece alone. A member is IN NO SCENE GRAPH (no parent: no walk, no projection, no matrix
   * remade a frame). Its geometry is the piece alone over the run's SHARED buffers: the run's attribute objects (position,
   * uv, colour, the carried sun, `texSlot`: a re-light reaches it), its own index a view of the run's (the piece's triangles,
   * the same memory: bounds and readers ignore a draw range), its own box and sphere (as `geometryOf` computes the piece's).
   * The members are made now, at the build; a copy's are made from the same piece geometries when first asked for.
   */
  const hangHeldMembers = (run: Mesh, pieces: readonly LoadedMesh[], name: string): void => {
    const shared = run.geometry;
    const index = shared.getIndex()!.array as Uint32Array;
    let from = 0;
    const list: RunPiece[] = [];
    for (const part of pieces) {
      const g = new BufferGeometry();
      for (const attribute of Object.keys(shared.attributes)) g.setAttribute(attribute, shared.getAttribute(attribute));
      g.setIndex(new BufferAttribute(index.subarray(from, from + part.indices.length), 1));
      from += part.indices.length;
      const own = new BufferGeometry().setAttribute('position', new BufferAttribute(part.positions, 3));
      own.computeBoundingBox();
      own.computeBoundingSphere();
      g.boundingBox = own.boundingBox;
      g.boundingSphere = own.boundingSphere;
      heldMemberGeometries.push(g);
      list.push({ geometry: g, name: `${name} (${part.textureName ?? 'untextured'})`, ...(part.node ? { node: part.node } : {}) });
    }
    setRunPieces(run, list);
    runMembersOf(run);
  };
  const held = (model: string): Group | null => {
    if (heldBuilt.has(model)) return heldBuilt.get(model)!;
    const data = map.weapons?.[model];
    let g: Group | null = null;
    if (data) {
      g = new Group();
      g.name = data.name;
      // The same pack as a prop (`hasMappedModel`). The weapon's points stay `data.points`; this is the drawn mesh.
      const swapped = cloneMappedModel(data.name) ?? (model !== data.name ? cloneMappedModel(model) : null);
      if (swapped) g.add(swapped);
      else {
        // XBOX-PERF piece 1 (`./heldMerge` `heldMergeOn`, on by default): each piece tagged with its index in stored order
        // (`./bodyNodeOrder` `tagHeldOrder`; research 459 sections 2.1-2.4, a reading: `FUN_003374c0` and `FUN_003389c0`
        // draw a model's opaque visuals unsorted, in array order; R1184), sorting at this group's depth as its own model
        // (`HELD_ORDER_OWN_MODEL_READING`); the thermal scope (R508 (2)) and the silencer (the controller's choice) untagged
        // and unmerged (`heldOrderExempt`: three's order among themselves, mixed against the tagged rest -- read its note).
        // And merged (product track, a CPU-side browser adaptation): each run of CONSECUTIVE same-key packets
        // (`heldRuns`, `heldWorldKey`) one mesh -- the members' source data through this world's own geometry path
        // (`carriedGeometry`: interleaved, lit, on the re-light lists), so its triangles keep their stored order and its
        // lanes are the members' -- on the first member's shared material when the run has one texture, else on a slot
        // material (`heldSlotMaterial`). `userData.heldPieces`: the packets a mesh draws. Off: no tag, no merge, today's path.
        const arm = heldMergeOn();
        const facts = arm ? data.parts.map(heldFactsOf) : [];
        const one = (part: LoadedMesh, i: number): void => {
          // R610 (`./heldBand`): a part with a LOD band (`LoadedMesh.lod`) is drawn only in its band's range, the world's rule.
          const banded = part.lod && part.lodAt;
          const geometry = carriedGeometry(part), material = materialFor(part.textureName, part.fog, 'mesh', part.cull, null, false);
          const mesh: Mesh = banded ? new HeldBandMesh(geometry, material) : new Mesh(geometry, material);
          mesh.name = `${data.name} (${part.textureName ?? 'untextured'})`;
          if (part.node) mesh.userData.node = part.node;   // the kit's scope swap finds it (`./sights` `showScopeNodes`)
          if (banded) mesh.userData.heldBand = { band: part.lod!, at: part.lodAt!, last: part.lodLast ?? false } satisfies HeldBand;
          if (arm) {
            mesh.userData.heldPieces = 1;
            // A piece whose material can blend is not tagged either (`heldCanBlend`): a translucent visual goes to the alpha
            // list, not stored order (research 459 section 2.2), and under the engine-order toggle a blended held piece enters
            // the opaque list. A shadow-named texture is left as it is: its material is always in the transparent list.
            if (!heldOrderExempt(part.node) && !heldCanBlend(part, facts[i]!.facts.flags)) tagHeldOrder(mesh, i);
          }
          g!.add(mesh);
        };
        if (!arm) data.parts.forEach(one);
        else for (const run of heldRuns(data.parts, (part, i) => heldWorldKey(part, facts[i]!))) {
          const merged = run.key !== null && run.members.length > 1 ? mergeHeldParts(run.members) : null;
          if (!merged) { run.members.forEach((part, k) => one(part, run.first + k)); continue; }
          const first = run.members[0]!;
          const like = materialFor(first.textureName, first.fog, 'mesh', first.cull, null, false);
          const geometry = carriedGeometry(merged);
          let material: Basic = like;
          if (run.textures.length > 1) {
            geometry.setAttribute('texSlot', new BufferAttribute(heldTexSlots(run.members, run.textures), 1));
            material = heldSlotMaterial(run.textures, built.find((b) => b.material === like)!);
          }
          // The key holds one band, one node origin and one last-ness for the whole run (`heldMergeKey`).
          const banded = first.lod && first.lodAt;
          const mesh: Mesh = banded ? new HeldBandMesh(geometry, material) : new Mesh(geometry, material);
          mesh.name = `${data.name} (${run.members.length} pieces: ${run.textures.join(' ')})`;
          if (first.node && run.members.every((p) => p.node === first.node)) mesh.userData.node = first.node;
          if (banded) mesh.userData.heldBand = { band: first.lod!, at: first.lodAt!, last: first.lodLast ?? false } satisfies HeldBand;
          mesh.userData.heldPieces = run.members.length;
          tagHeldOrder(mesh, run.first);
          hangHeldMembers(mesh, run.members, data.name);
          g!.add(mesh);
        }
      }
    }
    heldBuilt.set(model, g);
    return g;
  };

  // The frag grenade, as the weapon: the world's materials and the map's rig; `./grenade` places its clones.
  const grenades: Record<string, Group> = {};
  for (const model of map.grenade?.models ?? []) {
    const swapped = hasMappedModel(model.name) ? cloneMappedModel(model.name) : null;
    if (!swapped && !model.parts.length) continue;
    const g = new Group();
    g.name = model.name;
    if (swapped) g.add(swapped);
    else for (const part of model.parts) {
      const mesh = new Mesh(carriedGeometry(part), materialFor(part.textureName, part.fog, 'mesh', part.cull, null, false));
      mesh.name = `${model.name} (${part.textureName ?? 'untextured'})`;
      g.add(mesh);
    }
    grenades[model.name] = g;
  }

  /**
   * Numbers every draw by its place in the engine order from a camera at (x, z) in the group's frame, and
   * each detail pass half a step behind its base (`detailRenderOrder`). three's opaque list sorts by
   * `renderOrder` first, so this is the order the draws go out in.
   */
  /** The packets a draw stands for: a merged run's (`userData.propPieces`), else 1. */
  const drawnPieces = (d: Drawn): number => (d.object.userData['propPieces'] as number | undefined) ?? 1;
  const reorder = (x: number, z: number): void => {
    orderCell = cellAt(grid, x, z).index;
    // XBOX-PERF piece 5 task 2 (Codex on 598fba42d0, LATER 2525): a merged run takes its first packet's number and the
    // count advances by its packets (`propPieces`), so every later draw keeps the number it had unmerged. The review of
    // 6861b9ca87's D2 (R2671): its members, drawn in its place in this order (`drawRunsAsMembers`), take the packets' own
    // numbers, rank + i in packet order (one placement's packets are contiguous in the walk, `engineOrder.ts:72`).
    let rank = 0;
    engineOrder(drawn, grid, x, z, lastCamera.y).forEach((d) => {
      d.object.renderOrder = rank;
      runMemberMeshes.get(d.object)?.forEach(({ mesh }, i) => { mesh.renderOrder = rank + i; });
      rank += drawnPieces(d);
    });
    for (const { mesh, base } of details) mesh.renderOrder = detailRenderOrder(base.renderOrder, true);
    for (const { mesh, base } of envPasses) mesh.renderOrder = detailRenderOrder(base.renderOrder, true) + 0.25;
  };
  /**
   * XBOX-PERF piece 5 (product track), the review of 6861b9ca87's D2 and the main controller's R2671 ("the identity bar
   * holds in every mode a player can select, the toggle included"): with the engine order `on` NO RUN IS DRAWN. A run's
   * numbers `rank .. rank + n - 1` held no draw of the map, but an object outside the walk whose `renderOrder` fell inside
   * them (0 unset: the tracer, the bodies; 0.875 the walk decals; 0.9375 the particles; 10 the effect-light overlays) sorted
   * against the whole run at `rank` where it had sorted against each later packet at its own number. So each run leaves the
   * cameras' layer and its members -- the packets exactly: their own index ranges of its buffers, its material, their own
   * bounds, at its transform -- join it, each at its packet's number (`reorder`); off, the reverse. The region gate and
   * every switch still reach them through the run: three passes over an object not `visible` with everything under it,
   * and walks an object's children whatever its own layers (`three/src/renderers/common/Renderer.js:3242-3246`,
   * `:3390-3396`; `WebGLRenderer.js:1860-1864`, `:1968-1974`); a member's own `visible` reads its run's
   * (`hangRunMembers`). Only layer 0 changes, the one the cameras draw: a run is built on it alone and a member on none.
   * The fourth fold (XP-WORLDMERGE-PC4, MP81's sky undrawn at the roof spawn): the members are drawn here only while their
   * own flag is on, so that flag must survive whatever writes it back as read -- the props' warm-up (`./renderer`
   * `compileOne`, `renderer.ts:580-595`) turned it off for good under a run hidden at the time; `hangRunMembers`' setter
   * now lets a write that changes nothing it reads change nothing (`test/worldMergeMembers.devdisc.test.ts`, every map).
   * Codex on 933d70cc14 (C99, finding 1): the same while the wireframe is shown, the engine order off. Each overlay sits at
   * its source's number plus 0.001 (`syncWireframeOverlays`), so the overlays fill a band the walk's own numbers share:
   * the overlay of the draw at place 0 (0.001) sorts between places 16777 and 16778 (times 2^-24, `restOrder`), and a
   * run of those two blended packets drew both before it, where the packets drew on either side. So `on` is the engine
   * order OR the wireframe (`membersDrawn`): its members are drawn, each at its packet's `memberRestOrder`.
   */
  const drawRunsAsMembers = (on: boolean): void => {
    for (const [run, members] of runMemberMeshes) {
      if (on) run.layers.disable(0); else run.layers.enable(0);
      for (const { mesh } of members) { if (on) mesh.layers.enable(0); else mesh.layers.disable(0); }
    }
  };
  /** Whether the runs are drawn as their members (`drawRunsAsMembers`): the engine order on, or the wireframe shown. */
  const membersDrawn = (): boolean => engineOn || wireframeOn;
  /**
   * The alpha pass's own order, every frame: the console re-sorts its list each frame by the range to the camera
   * (`FUN_003371b0`), where the ring walk above changes only with the camera's cell. The pass keeps the numbers after
   * the walk's; the details and env passes hang half a step behind their base as `reorder` left them. The game's key is
   * the scaled range² (`FUN_00290aa0`, over the magnification: research 232 §1); one positive factor on every key leaves
   * the order as it is, so the plain range is kept here.
   */
  const reorderAlphaPass = (x: number, y: number, z: number): void => {
    // The walk's draws counted a packet each (a run is never in the alpha pass: `propMergeRefusal`), as `reorder` numbers them.
    const base = drawn.reduce((n, d) => n + (inAlphaPass(d) ? 0 : drawnPieces(d)), 0);
    alphaPassOrder(drawn.filter((d) => inAlphaPass(d)), x, y, z).forEach((d, i) => { d.object.renderOrder = base + i; });
    for (const { mesh, base: b } of details) if (inAlphaPass(drawnOf(b))) mesh.renderOrder = detailRenderOrder(b.renderOrder, true);
    for (const { mesh, base: b } of envPasses) if (inAlphaPass(drawnOf(b))) mesh.renderOrder = detailRenderOrder(b.renderOrder, true) + 0.25;
  };
  /**
   * The alpha pass's draws and the detail and env passes hung under them, made again only when a draw or a pass was
   * added since (a model-pack swap adds draws after the build).
   */
  let alphaDrawn: Drawn[] = [], alphaDrawnFor = -1;
  let alphaPasses: { details: { mesh: Mesh; base: Drawn }[]; envs: { mesh: Mesh; base: Drawn }[] } | null = null, alphaPassesFor = '';
  const alphaPassDraws = (): Drawn[] => {
    if (alphaDrawnFor !== drawn.length) { alphaDrawn = drawn.filter((d) => inAlphaPass(d)); alphaDrawnFor = drawn.length; }
    return alphaDrawn;
  };
  /**
   * LATER 593 (F1, F3): the alpha pass numbered every frame by the console's key with the engine order off -- far to near
   * by the range to each item's centroid (`alphaPassOrder`, `FUN_003371b0`, `FUN_00336f60`), each at its own number in
   * [1, 2) (`alphaItemOrder`), its reflection right after it (`alphaEnvOrder`, F2) and its detail pass half a step on;
   * the particles' batches take the numbers between (`./particles`, `alphaPass` below). Was: every item at 1, three's
   * back-to-front sort by the clip depth of its bounding sphere's centre standing in for the console's.
   */
  const orderAlphaPass = (x: number, y: number, z: number): void => {
    const pass = alphaPassDraws();
    if (pass.length === 0) return;
    const passesFor = `${drawn.length}|${details.length}|${envPasses.length}`;
    if (alphaPassesFor !== passesFor) alphaPasses = null;
    alphaPassesFor = passesFor;
    alphaPasses ??= {
      details: details.flatMap(({ mesh, base }) => { const d = drawnByObject.get(base); return d && inAlphaPass(d) ? [{ mesh, base: d }] : []; }),
      envs: envPasses.flatMap(({ mesh, base }) => { const d = drawnByObject.get(base); return d && inAlphaPass(d) ? [{ mesh, base: d }] : []; }),
    };
    const n = pass.length;
    const rank = new Map<Drawn, number>();
    alphaPassOrder(pass, x, y, z).forEach((d, i) => { rank.set(d, i); d.object.renderOrder = alphaItemOrder(i, n); });
    for (const { mesh, base } of alphaPasses.details) { const i = rank.get(base); if (i !== undefined) mesh.renderOrder = alphaDetailOrder(i, n); }
    for (const { mesh, base } of alphaPasses.envs) { const i = rank.get(base); if (i !== undefined) mesh.renderOrder = alphaEnvOrder(i, n); }
  };
  /** LATER 593: the pass's keys from an eye in world space, far to near, for the particles (`WorldView.alphaPass`). */
  const alphaPass: AlphaPassSource = {
    keys: (eye) => {
      if (engineOn) return null;
      const pass = alphaPassDraws();
      const x = eye.x - group.position.x, y = eye.y - group.position.y, z = eye.z - group.position.z;
      const scale = rangeSqScale.value as number;   // `+0x2c8`: one over the magnification (research 232 §1)
      const keys = new Float64Array(pass.length);
      pass.forEach((d, i) => { keys[i] = ((d.centre[0] - x) ** 2 + (d.centre[1] - y) ** 2 + (d.centre[2] - z) ** 2) * scale; });
      return keys.sort().reverse();
    },
  };
  const drawnOf = (o: Object3D): Drawn =>
    drawnByObject.get(o) ?? { object: o, order: 0, cells: [], alternate: false, off: false, shadow: false, alphaPass: false, centre: [0, 0, 0], line: false, lod: null };

  // LATER 852: the twins a scene program's fade draws (`setNodeOpacity`: a death's flown part, `OBJECT_OPACITY_FROM_TO`)
  // too, not the LOD copies' alone -- Desert Glory has no LOD copy, and the first crate, bottle, cup or ashtray of each
  // texture built and linked its twin's program in the frame its fade began. One stand-in per twin and geometry layout
  // (the attributes a program is built from: each one's name, item size, stride and offset -- CPS H12's interleaved
  // part and the plain builder's carry the same names in two layouts, the review's F2); a renderer warm-up only: what is
  // drawn, and when, is unchanged. Its own cost at the load (a compile per twin and layout, ahead) is not measured on a
  // page yet (the review's F3; LATER 852).
  // On the xbox class, v0.4.18's warm: the LOD copies' twins, one per shared material (XBOX_SKIPS_FADE_TWIN_WARM_ADAPTATION).
  const warmExtras = (deviceClass: DeviceClass = pageDeviceClass()): Object3D[] => {
    const xbox = XBOX_SKIPS_FADE_TWIN_WARM_ADAPTATION && deviceClass === 'xbox';
    const out: Object3D[] = [];
    const seen = new Set<string>();
    const add = (object: Object3D, rest: Built | undefined): void => {
      if (!rest || !(object instanceof Mesh)) return;
      const g = object.geometry;
      const layout = Object.keys(g.attributes).sort().map((name) => {
        const a = g.attributes[name]!;
        return a instanceof InterleavedBufferAttribute
          ? `${name}:${a.itemSize}:${a.data.stride}:${a.offset}`
          : `${name}:${a.itemSize}:${a.itemSize}:0`;
      });
      const key = xbox ? rest.material.uuid : `${rest.material.uuid}|${layout.join(',')}|${g.index ? 1 : 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(new Mesh(g, twinOf(rest)));
    };
    for (const d of drawn) if (d.lod) add(d.object, lodRest.get(d.object));
    if (!xbox) for (const f of faded) add(f.object, lodRest.get(f.object));
    return out;
  };

  // All switchMesh calls have finished: reveal tasks attach existing objects only.
  // Keep every opacity write and drawFaded call; avoid rescanning all faded nodes.
  const opacityNodes = indexNodePaths(faded);
  const texturePack = new TexturePackTarget((roles) => packSourcesFor(map, roles), textures, map.archive);
  return {
    texturePack,
    alphaPass,
    group,
    warmExtras,
    revealWorld,
    revealProps,
    worldObjects,
    propObjects,
    triangles,
    box,
    untextured: untexturedDraws,
    shadowDraws: drawn.filter((d) => d.shadow).length,
    // XBOX-PERF piece 5 task 2: a merged run counts the packets it draws (`userData.propPieces`), as they were counted.
    alternateDraws: drawn.reduce((n, d) => n + (d.alternate ? (d.object.userData['propPieces'] as number | undefined) ?? 1 : 0), 0),
    detailDraws: details.length,
    // The census's `gapless` reads every other draw's walk order (`Drawn.order`, which `restOrder` scales): every walk draw
    // that is no candidate, shown or not (a switch can show it). Not the alpha pass (numbered at 1 and up, after the walk)
    // nor a detail or env pass (+0.5 / +0.75: after every walk draw). And 0: the scene's untagged draws outside the world
    // (a body's unmerged pieces, the effects) sort at renderOrder 0, tied with walk order 0.
    lodPoolStats: () => {
      const candidates = new Set<Object3D>(lodPoolDraws.map((d) => d.mesh));
      return lodPoolCensus(lodPoolDraws, lodPools, [0, ...drawn.filter((d) => !candidates.has(d.object) && !inAlphaPass(d)).map((d) => d.order)]);
    },
    startLodPool: () => { lodPoolStarted = true; },
    setWireframe: (on) => {
      if (on === wireframeOn) return;                    // a split view's draw sets it again every view (Forge)
      if (on) makeWireframeOverlays();
      wireframeOn = on;
      drawRunsAsMembers(membersDrawn());                 // C99's finding 1: no run is drawn while the wireframe is shown
      refreshVisibility();
      refreshDetail();
    },
    setGeometry: (on) => {
      if (on === geometryOn) return;
      geometryOn = on;
      refreshVisibility();
      refreshDetail();
    },
    setSkyScrollScale: (k) => { skyScrollScale = Math.max(0, k); },
    skyScrolls: () => scrolling.some((s) => s.sky && (s.du !== 0 || s.dv !== 0)),
    setWorldPartsHidden: (test) => {
      if (test === worldPartsHidden) return;
      worldPartsHidden = test;
      refreshVisibility();
    },
    setWorldShown: (on) => {
      if (on === worldShown) return;
      worldShown = on;
      refreshVisibility();                                     // its detail and environment passes hang under it: off with it
    },
    setTextured: (on) => {
      if (on === texturedOn) return;
      texturedOn = on;
      for (const b of built) apply(b);
      refreshDetail();   // the detail and env passes are texture too: hidden with the base's
      if (unlitOn) for (const { part, attribute } of lit) relight(part, attribute);   // unbaked: unity or the grey
    },
    setUvChecker: (on) => {
      if (!uvCheck || on === uvCheckerOn) return;      // a view built without the Forge's editor graphs has none
      uvCheckerOn = on;
      uvCheck.value = on ? 1 : 0;
      for (const b of built) apply(b);
      refreshDetail();                                   // the detail and env passes hidden: the base's coordinates alone
      if (unlitOn) for (const { part, attribute } of lit) relight(part, attribute);
    },
    setUntexturedHighlight: (on) => {
      if (on === highlight) return;
      highlight = on;
      for (const b of built) if (!b.textured) apply(b);
    },
    recolour: (parts) => {
      if (!parts.size) return;
      for (const { part, attribute } of lit) if (parts.has(part as LoadedMesh)) relight(part, attribute, true);   // its colours changed
      for (const c of carried) if (parts.has(c.part as LoadedMesh)) bakeShare(c);
    },
    setUnlit: (on) => {
      if (on === unlitOn) return;
      unlitOn = on;
      if (unbakedShade) unbakedShade.value = on ? 1 : 0;                  // the editor light (`editorShade`) with the unbaked colours
      for (const { part, attribute } of lit) relight(part, attribute);
      for (const c of carried) bakeShare(c);
      lightingStamp++;
    },
    setLighting: (next) => {
      brighten.value = brightenOf(next);
      const rigChanged = next.rig !== lastRig || next.rigEverywhere !== lastEverywhere;
      lighting = next;
      lastRig = next.rig;
      lastEverywhere = next.rigEverywhere;
      if (!rigChanged) return;
      lightingStamp++;   // LATER 114: what the facades' re-light reads changed (`FacadeRelight`)
      for (const { part, attribute } of lit) relight(part, attribute);
      for (const c of carried) bakeShare(c);
    },
    frame: (camera, dt, view = DEFAULT_RENDER_VIEW) => {
      // Kept buffers baked under another view's light: baked under this one's before it draws (none written when the same).
      if (unsettled.length) { for (const { part, attribute } of unsettled) relight(part, attribute); unsettled.length = 0; }
      const magnification = view.magnification > 0 ? view.magnification : 1;
      rangeSqScale.value = 1 / magnification;
      { let top: Object3D = group; while (top.parent) top = top.parent; setHeldBandEye(top, camera.position, magnification); }   // R610 / R620: this world's game camera, on its own scene root
      // The view range (`FUN_001f1470`): the fog's far and the far clip, each relative to its own base, every frame a
      // no-op while the extra holds. The fog is the scene's the world is drawn in.
      let root: Object3D = group;
      while (root.parent) root = root.parent;
      if ((root as Scene).isScene) extendFog(root as Scene, view.farExtra);
      extendFar(camera, view.farExtra);
      if (billboardsOn) {
        eye.copy(camera.position).sub(group.position).toArray(eyeAt);   // the camera in the group's frame, as `lastCamera`
        for (const b of billboards) {
          turnFacade(b.mesh, b.facade, b.mesh.position.toArray(nodeAt), eyeAt);
          relit(b);
        }
      }
      // LATER 113: the alpha pass keys a facade by its centroid through the matrix it is drawn with, every frame
      // (`facadeAlphaKey`); a pose put back by `setBillboards(false)` keys the same way.
      for (const b of billboards) if (inAlphaPass(b.drawn)) facadeAlphaKey(b.drawn.centre, b.centroid, b.mesh);   // LATER 593: in either order
      // The engine order follows the camera's cell: a new cell, a new walk; the same cell, the same order.
      lastCamera.x = camera.position.x - group.position.x;
      lastCamera.y = camera.position.y - group.position.y;
      lastCamera.z = camera.position.z - group.position.z;
      lastCamera.seen = true;
      if (engineOn) {
        if (cellAt(grid, lastCamera.x, lastCamera.z).index !== orderCell) reorder(lastCamera.x, lastCamera.z);
        else reorderAlphaPass(lastCamera.x, lastCamera.y, lastCamera.z);
      } else orderAlphaPass(lastCamera.x, lastCamera.y, lastCamera.z);   // LATER 593: three's order too, every frame
      let lodChanged = false;
      for (const d of drawn) {
        if (d.lod === null) continue;
        // `DrawLOD`'s opacity at the camera's range squared: drawn where it is above zero (`lodVisible`),
        // faded across each fade, at rest on the plateau.
        // The range squared over the magnification (`scaledRangeSq`, FUN_00290aa0 D:L137045); the last copy kept (H92).
        const opacity = lodOpacity(d.lod.band, scaledRangeSq(d.lod.at.distanceToSquared(camera.position), magnification), d.lod.last);
        const visible = lodDrawn(opacity);   // above the fade floor, 1/128 (`LOD_FADE_FLOOR_READING`, D:L235437)
        if (visible !== d.lod.visible) { d.lod.visible = visible; lodChanged = true; }
        fadeTo(d.object, opacity);
      }
      // Research 439 s4a: the unramped banded parts' instances, shown or hidden at their crossings (no fade to draw).
      for (const e of lodInstances) {
        const visible = lodDrawn(lodOpacity(e.band, scaledRangeSq(e.at.distanceToSquared(camera.position), magnification), e.last));
        if (visible !== e.visible) { e.visible = visible; e.set(visible); lodChanged = true; }
      }
      if (lodChanged) refreshVisibility();
      if (lodPoolStarted && lodPools.length > 0) {   // T5: nothing pooled before the scene's warm
        // The exact pools check their members' orders against every walk draw's LIVE `renderOrder` (the alpha pass
        // is numbered apart, after the walk; 0 is the scene's untagged draws): read once a frame, shared by the pools.
        const orders = lodPoolRule() === 'gapless' ? livePoolOrders() : undefined;
        for (const pool of lodPools) pool.sync(orders);
      }
      // C-4 #4: a whole step a game frame, whatever the page's own rate; the Forge's `k` before the step.
      for (let n = bandFrames.advance(dt); n > 0; n--) {
        for (const s of scrolling) {
          const k = s.sky ? skyScrollScale : 1;
          bandStep(s.offset.value, s.carry, s.du * k * SKY_SCROLL_TICKS_READING, s.dv * k * SKY_SCROLL_TICKS_READING);
        }
      }
      syncWireframeOverlays();
    },
    held,
    grenades,
    flarePositions: () => billboards.map(({ mesh: m }) => [m.position.x, m.position.y, m.position.z]),
    flares: () => billboards.map(({ mesh: m }) => {
      const at = m.position.clone().add(group.position);       // the facade mesh sits in the group's frame
      return { name: m.name, at: [at.x, at.y, at.z] as [number, number, number] };
    }),
    setFlaresShown: (on) => {
      // Off the drawn layer (0), which a raycaster tests too; the mask's other layers (the shadows') kept, and `visible`
      // stays the world's own to set.
      for (const { mesh: m } of billboards) { if (on) m.layers.enable(0); else m.layers.disable(0); }
    },
    lineGroups: () => lineObjects.map((line) => {
      // LATER 120: a turned placement's strips are in its model space, placed by the object's own matrix (identity else).
      const b = new Box3().setFromBufferAttribute(line.geometry.getAttribute('position') as BufferAttribute).applyMatrix4(line.matrix);
      return { texture: line.name, min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
    }),
    moveNode: (path, delta) => {
      const d = moveDelta.fromArray(delta);
      let moved = 0;
      for (const m of movableAt.get(path) ?? []) {
        m.delta.copy(d);
        m.set(moveScratch.multiplyMatrices(d, m.base));             // every `set` copies what it keeps
        if (!m.rider) moved++;
      }
      return moved;
    },
    spinLocalX: (path, angle) => {
      const root = movable.find((m) => !m.rider && m.path === path);
      if (!root) return 0;
      // delta * base * Rx * inverse(base), so the stored delta still composes as delta' * base = T * base * Rx.
      const rx = new Matrix4().makeRotationX(angle);
      const spin = root.delta.clone().multiply(root.base).multiply(rx).multiply(root.base.clone().invert());
      let spun = 0;
      for (const m of movable) {
        if (m.rider || !under(m.path, path)) continue;
        m.delta.copy(spin);
        m.set(spin.clone().multiply(m.base));
        spun++;
      }
      return spun;
    },
    attachToNode: (path, object) => {
      const at = movable.find((m) => !m.rider && m.path === path);
      if (!at) return null;
      // Made under the swing `at.delta`: each later delta D puts it at D x inverse(at.delta).
      const rider: Movable = {
        path, base: at.delta.clone().invert(), delta: at.delta.clone(), rider: true,
        set: (m) => { object.matrix.copy(m); object.matrixWorldNeedsUpdate = true; },
      };
      addMovable(rider);
      return () => {
        const i = movable.indexOf(rider);
        if (i < 0) return;
        movable.splice(i, 1);
        removeNodePath(movableAt, rider);
      };
    },
    setBillboards: (on) => {
      billboardsOn = on;
      for (const b of billboards) b.relight?.invalidate();   // LATER 114: re-lit under the pose put back, or the turn resumed
      if (!on) {
        for (const b of billboards) {
          b.mesh.quaternion.copy(b.pose.quaternion); b.mesh.scale.copy(b.pose.scale);   // the pose on disc
          relit(b);
        }
      }
    },
    setLineStrips: (on) => { lineStripsOn = on; refreshVisibility(); },
    setLineStripsCut: (cut) => { if (cut === lineStripsCut) return; lineStripsCut = cut; refreshVisibility(); },
    setShadows: (on) => { if (on === shadowsOn) return; shadowsOn = on; refreshVisibility(); },
    setAlternate: (on) => { if (on === alternateOn) return; alternateOn = on; refreshVisibility(); },
    holdOnNode: (path, gone) => {
      const hold = { path, gone };
      markHolds.push(hold);
      return () => { const i = markHolds.indexOf(hold); if (i >= 0) markHolds.splice(i, 1); };
    },
    setNodeActive: (path, on) => {
      if (!on) for (const h of [...markHolds]) if (under(h.path, path)) { markHolds.splice(markHolds.indexOf(h), 1); h.gone(); }   // LATER 277: NODE_OFF_MARKS_READING
      const reached = new Set<string>();
      // LATER 1805 F1: every library part at or under `path` takes the state the caller draws it in -- the world's own flag
      // for it is sent after (`WorldState.sync` hides each node still off under a node turned on), so a part switched on
      // beneath an inactive ancestor is drawn when the ancestor is; the hold keeps only a part under one still off.
      for (const root of libraryOwn.keys()) if (under(root, path)) libraryOwn.set(root, on);
      for (const sw of switchable) {
        if (!under(sw.path, path)) continue;
        sw.setOff(!on || heldOff(sw.path));   // L1: a library part under one still off stays off (LATER 1805 F1)
        reached.add(sw.key);
      }
      if (reached.size) refreshVisibility();
      return reached.size;
    },
    setNodeCut: (path, cut) => {
      let reached = 0;
      for (const sw of switchable) {
        if (!under(sw.path, path)) continue;
        sw.setCut(cut);
        reached++;
      }
      if (reached) refreshVisibility();
      return reached;
    },
    setRegionMask: (mask) => {
      let switched = 0;
      for (const g of regionGates) {
        const drawnNow = sceneChainDrawn(g.flags, mask);
        if (drawnNow === g.drawn) continue;
        g.drawn = drawnNow;
        for (const set of g.sets) set(!drawnNow);
        switched++;
      }
      if (switched) refreshVisibility();
      return switched;
    },
    setPlacementActive: (key, on) => {
      // Every switch under the key: a placement is drawn as one object per part (one per texture), each filed under
      // the same key (FG-23: with `find`, only the first part hid).
      let reached = 0;
      for (const sw of switchable) {
        if (sw.key !== key) continue;
        sw.setOff(!on || heldOff(sw.path));   // LIBRARY-MODEL-JOIN L1 fold (P1): a library part off at the start stays off
        reached++;
      }
      if (reached) refreshVisibility();
      // FG-32: its line strips, merged into the world's line groups by texture, collapsed to a point while hidden.
      const [prop, index] = key.split(':').map(Number) as [number, number];
      const walk = map.props[prop]?.walk?.[index];
      for (const s of walk === undefined ? [] : lineSpans.get(walk) ?? []) {
        const points = s.position.array as Float32Array, from = s.first * 3, to = (s.first + s.count) * 3;
        if (on === (s.saved === null)) continue;
        if (on) { points.set(s.saved!, from); s.saved = null; }
        else {
          s.saved = points.slice(from, to);
          for (let i = from; i < to; i += 3) points.copyWithin(i, from, from + 3);
        }
        s.position.needsUpdate = true;
        reached++;
      }
      return reached ? 1 : 0;
    },
    setNodeUvOffset: (path, u, v) => {
      let reached = 0;
      for (const [at, offsets] of uvOffsets) {
        if (!under(at, path)) continue;
        for (const o of offsets) { o.value.set(u, v); reached++; }
      }
      return reached;
    },
    setNodeOpacity: (path, opacity) => {
      let reached = 0;
      for (const f of opacityNodes.get(path) ?? []) {
        if (opacity >= 1) nodeOpacityOf.delete(f.object); else nodeOpacityOf.set(f.object, opacity);
        drawFaded(f.object);
        reached++;
      }
      return reached;
    },
    setDetail: (on) => { if (on === detailOn) return; detailOn = on; refreshDetail(); },
    setDetailDistance: (factor) => {
      detailDistance = Number.isFinite(factor) && factor > 0 ? factor : 1;
      detailDistanceSq = detailDistance * detailDistance;
    },
    get detailDistance() { return detailDistance; },
    setBlendGraded: (on) => {
      if (on === blendGraded) return;
      blendGraded = on;
      for (const b of built) apply(b);
      for (const d of detailMaterials.values()) applyDetail(d);   // a pass's list follows its base's
    },
    setEngineOrder: (on) => {
      if (on === engineOn) return;
      engineOn = on;
      for (const b of built) apply(b);
      for (const d of detailMaterials.values()) applyDetail(d);
      drawRunsAsMembers(membersDrawn());                 // D2 (R2671): no run is drawn while the engine order is on (or the wireframe shown)
      orderCell = -1;
      if (on) {
        if (lastCamera.seen) reorder(lastCamera.x, lastCamera.z);   // else the next frame orders it
        return;
      }
      for (const d of drawn) d.object.renderOrder = restOrder(d);
      for (const members of runMemberMeshes.values()) for (const m of members) m.mesh.renderOrder = memberRestOrder(m.place);
      for (const { mesh, base } of details) mesh.renderOrder = detailRenderOrder(base.renderOrder, true);
      for (const { mesh, base } of envPasses) mesh.renderOrder = envOrderOf(base);   // the next frame numbers the pass
    },
    dispose: () => {
      opacityNodes.clear();
      uvOffsets.clear();
      texturePack.dispose();
      stopExperimentalUpdates();
      stopShadowSoft();
      quality.dispose();
      // Every object built, revealed or not: `prepare` compiles (and uploads) the props before their reveal, and three's
      // renderer holds an uploaded geometry until its 'dispose' (`Geometries._geometryDisposeListeners`), so a map
      // switched away from mid-stream would keep its unrevealed props, flares and instance buffers for good. Each
      // geometry once: the LOD copies share one.
      const geometries = new Set<BufferGeometry>();
      for (const { object } of drawn) {
        if (!(object instanceof Mesh) && !(object instanceof LineSegments)) continue;   // an InstancedMesh is a Mesh too
        geometries.add(object.geometry as BufferGeometry);
        if (object instanceof InstancedMesh) object.dispose();
      }
      // XBOX-PERF piece 5 task 2: each run member's own geometry once (its attributes are its run's, shared: three frees an
      // attribute's GPU buffer at the first geometry that lets it go and passes over it after).
      for (const geometry of runMemberGeometries) geometries.add(geometry);
      for (const pool of lodPools) pool.dispose();
      lodPools.length = 0;
      lodPoolDraws.length = 0;                         // the census's records let go with the world
      for (const geometry of geometries) if (!options.geometryStore?.owns(geometry)) geometry.dispose();   // a store's its owner's
      group.clear();
      movable.length = 0;
      movableAt.clear();
      for (const { material } of built) material.dispose();
      wireframeMaterial.dispose();
      for (const twin of fades.values()) twin.dispose();
      for (const { material } of detailMaterials.values()) material.dispose();
      for (const { mesh } of details) if (mesh instanceof InstancedMesh) mesh.dispose();
      for (const material of envMaterials.values()) material.dispose();
      for (const { mesh } of envPasses) if (mesh instanceof InstancedMesh) mesh.dispose();
      for (const g of heldBuilt.values()) for (const child of g?.children ?? []) if (child instanceof Mesh) child.geometry.dispose();
      for (const g of heldMemberGeometries) g.dispose();                      // a held run's pieces: their own geometry objects, once
      for (const g of Object.values(grenades)) for (const child of g.children) if (child instanceof Mesh) child.geometry.dispose();
      for (const texture of textures.values()) if (!options.textureStore?.owns(texture)) texture.dispose();   // a store's its owner's
      releasePoolBuffers();
      releaseWorldInstancing();                          // IP5: the shared instance buffers let this world's meshes go
    },
  };
}

/**
 * The part with its normals turned by a placement's 3x3, so the lighting sees where it really faces.
 *
 * Renormalised afterwards: a placement matrix is not always a pure rotation. Clutter carries a uniform
 * scale -- Desert Glory's rocks come through at about 0.93 -- and a scaled normal would dim every
 * surface of that prop by the same factor, which reads as the prop being in shadow rather than smaller.
 * A zero normal (SEMANTICS section 4 allows them, 16 of Frostfire's are exactly zero) stays zero.
 */
function rotateNormals(part: LoadedMesh, m: Matrix4): LoadedMesh {
  if (!part.normals) return part;
  const e = m.elements;                                 // column-major, as three stores it
  const out = new Float32Array(part.normals.length);
  for (let i = 0; i < out.length; i += 3) {
    const [x, y, z] = [part.normals[i]!, part.normals[i + 1]!, part.normals[i + 2]!];
    const nx = x * e[0]! + y * e[4]! + z * e[8]!;
    const ny = x * e[1]! + y * e[5]! + z * e[9]!;
    const nz = x * e[2]! + y * e[6]! + z * e[10]!;
    const len = Math.hypot(nx, ny, nz);
    const k = len > 1e-6 ? 1 / len : 0;
    out[i] = nx * k;
    out[i + 1] = ny * k;
    out[i + 2] = nz * k;
  }
  return { ...part, normals: out };
}

/** The centre of a box, for framing a map whose spawns are not known. */
export function centre(box: Box3): [number, number, number] {
  const v = box.getCenter(new Vector3());
  return [v.x, v.y, v.z];
}

function geometryOf(
  part: LoadedMesh,
  light: Lighting,
  lit: { part: Lightable; attribute: BufferAttribute | InterleavedBufferAttribute }[],
  unbaked: number | null = null,
): BufferGeometry {
  const geometry = new BufferGeometry();
  // The colour attribute is the *lit* colour, not the material colour on disc: `record2 * lit`, computed here
  // the way the VU computes it (see `./lighting`). Float rather than a normalised byte, because a lit
  // colour goes above 1 and the GS clamps the modulate, not the vertex.
  // CPS H12 (product track, a browser adaptation): position, uv and colour in one interleaved buffer (`./worldVertices`,
  // stride 9), one vertex buffer bound a draw instead of three; the same f32 values under the same names.
  const vertices = interleaveWorldVertices(part.positions, part.uvs, part.colors.length / 4);
  if (vertices) {
    geometry.setAttribute('position', vertices.position);
    geometry.setAttribute('uv', vertices.uv);
    if (unbaked !== null) applyUnbaked(part, vertices.buffer.array as Float32Array, WORLD_VERTEX_STRIDE, WORLD_COLOUR_OFFSET, unbaked);
    else applyLighting(part, light, vertices.buffer.array as Float32Array, WORLD_VERTEX_STRIDE, WORLD_COLOUR_OFFSET);
    geometry.setAttribute('color', vertices.color);
    lit.push({ part, attribute: vertices.color });
  } else {
    // Counts that disagree: separate attributes, as the builder always made them.
    geometry.setAttribute('position', new BufferAttribute(part.positions, 3));
    geometry.setAttribute('uv', new BufferAttribute(part.uvs, 2));
    const colors = new Float32Array(part.colors.length);
    if (unbaked !== null) applyUnbaked(part, colors, 4, 0, unbaked); else applyLighting(part, light, colors);
    const attribute = new BufferAttribute(colors, 4);
    geometry.setAttribute('color', attribute);
    lit.push({ part, attribute });
  }
  geometry.setIndex(new BufferAttribute(part.indices, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * A texel as the GS samples it. A mipmapped texture's level is `gsMipLod`'s -- `log2` of the depth, scaled by
 * `2^L`, plus `K`, clamped to `0..MXL` -- read per fragment from the view depth (the clip `w` the VU divides by),
 * not the GPU's derivative LOD, which took Vigilance's walls two levels down at 150 units where the console
 * draws them sharp. Anything else samples as it always did.
 */
function gsTexel(texture: Texture, at: Node<'vec2'>, lod: GsMipLod | null): Node<'vec4'> {
  const sampled = textureNode(texture, at);
  if (!lod) return sampled as unknown as Node<'vec4'>;
  const base = log2(positionView.z.negate().max(1e-3)).mul(lod.scale).add(lod.k);
  const level = (experimentalAssets.mipOn ? base.add(experimentalAssets.mipBias) : base).clamp(0, lod.max);
  return sampled.level(level) as unknown as Node<'vec4'>;
}

/** The UV Checkerboard's colour grid (`./uvChecker`) as one texture for every editing view: repeating, mipmapped. */
let uvGrid: DataTexture | null = null;
function uvGridTexture(): DataTexture {
  if (uvGrid) return uvGrid;
  const img = uvGridImage();
  const t = new DataTexture(img.data, img.width, img.height, RGBAFormat);
  t.colorSpace = NoColorSpace;                                 // the bytes the values, as the map's textures
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  uvGrid = t;
  return t;
}

export function makeTexture(rgba: Rgba, spec: MaterialSpec, discMips?: readonly Rgba[]): DataTexture {
  const texture = new DataTexture(new Uint8Array(rgba.data.buffer, rgba.data.byteOffset, rgba.data.length), rgba.width, rgba.height, RGBAFormat);
  texture.flipY = FLIP_Y;
  // NoColorSpace is the GS's own reading: the stored byte *is* the value, and the modulate happens on
  // it -- `(texel * vertex) >> 7` on 8-bit values. Decoding the texel to linear first, as an sRGB
  // texture would be, turned a vertex at half brightness into 0.73 of the pixel and washed every
  // shaded surface out; the renderer's output is left unconverted to match.
  texture.colorSpace = NoColorSpace;
  // `TEX1` off the disc: bilinear on every texture in the corpus, and a mipmap chain on the ground and
  // detail textures that ask for one (`MMIN = LINEAR_MIPMAP_LINEAR`). The hardware was given one or two
  // levels, the records `MIPTBP1` names (`LoadedMap.textureMips`), and those are uploaded as they are --
  // a detail texture's are transparent, the pass's fade with distance -- with a filtered tail to 1x1 that
  // `gsTexel` never reaches. A texture whose levels did not resolve gets three's generated chain.
  texture.magFilter = spec.bilinear ? LinearFilter : NearestFilter;
  texture.minFilter = spec.mipmaps ? LinearMipmapLinearFilter : spec.bilinear ? LinearFilter : NearestFilter;
  if (spec.mipmaps && discMips && discMips.length > 0) {
    texture.mipmaps = mipChain(rgba, discMips).map((l) => ({ data: new Uint8Array(l.data.buffer, l.data.byteOffset, l.data.length), width: l.width, height: l.height }));
    texture.generateMipmaps = false;
  } else texture.generateMipmaps = spec.mipmaps;
  // `CLAMP` off the disc, per axis. A glow's quad clamps so the bilinear tap at u = 1 cannot fetch
  // u = 0 and draw the quad's outline; a tiling wall repeats.
  texture.wrapS = spec.wrapS === 'clamp' ? ClampToEdgeWrapping : RepeatWrapping;
  texture.wrapT = spec.wrapT === 'clamp' ? ClampToEdgeWrapping : RepeatWrapping;
  texture.needsUpdate = true;
  // OT.R92 (HD-2): known to the test room's HD pack by the decode it was made from; inert until a pack is set.
  hdTextures.register(texture, rgba);
  return texture;
}
