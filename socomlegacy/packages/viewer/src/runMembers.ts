/**
 * XBOX-PERF pieces 1 and 5 (product track: a CPU-side browser adaptation): a MERGED RUN and its MEMBERS, one module for the
 * held weapon's merge (`./world` `held`) and its one reader (`./effectLights`).
 *
 * THE RULE: a merged run is the CAMERAS' draw and nothing else (`RUN_DRAW`). Each piece it folded lives on as a MEMBER mesh
 * (`RUN_MEMBER`): the piece's own triangles and bounds over the run's shared buffers. A member is IN NO SCENE GRAPH -- it has
 * no parent and is never added to a group -- so no walk of the scene meets it: three's projection, the matrix walk, the
 * shadow layer, the character shadow's bounds, the remote players' zone gate and a mesh count all see the run alone, as the
 * landed arm drew it, and a frame pays nothing for a member. The members hang in a list ON THE RUN (`runMembersOf`), and
 * their ONLY reader is the effect lights, which take a visible run's members as the receivers the pieces were, each placed
 * at its run at the moment it is read (`placeRunMember`).
 *
 * A COPY (`Object3D.clone`: `./sights` `cloneHeld`, `dropCopy`) is a run with its OWN members. three copies `userData`
 * through JSON (`Object3D.copy`), so the list is kept out of it (a property that is not enumerable: a mesh in it would be
 * serialised whole, buffers and all, at every clone) and a copy arrives with the flag and no list; its members are made the
 * first time they are asked for, from the pieces registered for the geometry the copy shares with its original
 * (`setRunPieces`): new meshes, the same piece geometries, so a copy frees nothing of its own.
 *
 * The two flag strings are the world merge's own (`./worldMerge` `PROP_RUN_DRAW`, `PROP_RUN_MEMBER`, on `agent/xp-worldruns`).
 */
import { Mesh, type BufferGeometry } from 'three';

export const RUN_DRAW = 'propRunDraw';
export const RUN_MEMBER = 'propRunMember';
/** The one `userData` name a run's member list is stored under (not enumerable: see the header). */
export const RUN_MEMBERS = 'propRunMembers';

/** What the predicates read: an object's `userData`, structurally. */
interface Flagged { userData: Record<string, unknown> }

/** Whether `o` is a merged run's mesh: the cameras' draw, never a receiver of an effect light. */
export const isRunDraw = (o: Flagged): boolean => o.userData[RUN_DRAW] === true;
/** Whether `o` is a run's member: a piece's stand-in for the effect lights, in no scene graph, never drawn. */
export const isRunMember = (o: Flagged): boolean => o.userData[RUN_MEMBER] === true;

/** One piece of a run: its own geometry (an index view over the run's attributes, its own box and sphere), name and node. */
export interface RunPiece { geometry: BufferGeometry; name: string; node?: string }

/** A run geometry's pieces, in stored order: what a run's members -- the original's and every copy's -- are made from. */
const PIECES = new WeakMap<BufferGeometry, readonly RunPiece[]>();
/** A member's run. */
const RUN_OF = new WeakMap<object, Mesh>();
const NONE: readonly Mesh[] = [];

/** `run` is a merged run of `pieces` (stored order): flagged the cameras' draw, its pieces registered for its geometry. */
export function setRunPieces(run: Mesh, pieces: readonly RunPiece[]): void {
  run.userData[RUN_DRAW] = true;
  PIECES.set(run.geometry, pieces);
}

/**
 * One member of `run`: the piece alone, the run's material read through, the piece's own name and node, the run's band record,
 * on no layer. No parent, ever. No stored-order tag: it is never sorted.
 */
function memberOf(run: Mesh, piece: RunPiece): Mesh {
  const member = new Mesh(piece.geometry, run.material);
  Object.defineProperty(member, 'material', { get: () => run.material, set: () => {}, configurable: true });
  member.name = piece.name;
  member.layers.disableAll();
  member.frustumCulled = run.frustumCulled;
  member.userData = { ...run.userData, heldPieces: 1, [RUN_MEMBER]: true };
  delete member.userData[RUN_DRAW];
  delete member.userData['nodeOrder'];
  delete member.userData['nodeOrderParent'];
  if (piece.node) member.userData['node'] = piece.node; else delete member.userData['node'];
  RUN_OF.set(member, run);
  return member;
}

const store = (run: Mesh, members: readonly Mesh[]): readonly Mesh[] => {
  Object.defineProperty(run.userData, RUN_MEMBERS, { value: members, enumerable: false, configurable: true, writable: true });
  return members;
};

/**
 * A run's members, in stored order: its own list, made once (for a copy, at the first ask). Empty for a mesh that is not a
 * run -- one whose `RUN_DRAW` flag is off, whatever list it holds -- and for a run whose geometry has no registered pieces.
 */
export function runMembersOf(run: Mesh): readonly Mesh[] {
  if (!isRunDraw(run)) return NONE;
  const own = run.userData[RUN_MEMBERS] as readonly Mesh[] | undefined;
  if (own) return own;
  const pieces = PIECES.get(run.geometry);
  return pieces ? store(run, pieces.map((piece) => memberOf(run, piece))) : NONE;
}

/** A run's member list emptied (a test instrument's fault: `e2e/heldMergeScene.ts` `injectRunFault`). */
export function clearRunMembers(run: Mesh): void {
  store(run, NONE);
}

/** The run a member belongs to, or null for anything else. */
export const runOfMember = (member: object): Mesh | null => RUN_OF.get(member) ?? null;

/**
 * THE ONE PLACE a member is put in the world: it sits at the identity under its run, so its world matrix is its run's, copied
 * now (nothing walks a member), and it is visible exactly when its run is. Called wherever a member's world matrix or world
 * bounds is about to be read; the run's own world matrix must be fresh (the caller's walk). Returns the member.
 */
export function placeRunMember(member: Mesh): Mesh {
  const run = RUN_OF.get(member);
  if (run) { member.matrixWorld.copy(run.matrixWorld); member.visible = run.visible; }
  return member;
}
