import { Matrix4 } from 'three';
import { under } from '../mapMeta';
import { sceneChainDrawn } from '../regionCull';
import type { WorldOperation } from './worldFrame';

export interface WorldPlacementSpec {
  path?: string; paths?: readonly string[]; scrollPath?: string; alternate: boolean;
  /** Standalone chunks/facades: the node moved by a scene program, independent of its visibility path. */
  movePath?: string;
  /**
   * SCENE-REGION-GATE (`../regionCull` `sceneChainDrawn`; research 436 s10): for each placement of `paths` -- or the one
   * placement of a standalone draw -- the flag-word chain of the gated held node it lies under (`MapMeta.motion.regionGated`),
   * undefined for a placement under none. Absent on a draw with no such placement: it keeps no gate state at all.
   */
  gates?: readonly (readonly number[] | undefined)[];
}
/** Numeric placement state only, never a decoded mesh. Matches world.ts:
 * moveNode writes delta * authored base, setNodeActive reaches path descendants,
 * hidden instances have a zero matrix, setNodeOpacity addresses an exact path
 * of a standalone mesh (not a multi-instance draw), and UV offsets reach the
 * world chunks registered under scrollPath. Shared simulation owns the values.
 * SCENE-REGION-GATE: a `region` operation is the camera's mask (world.ts `setRegionMask`):
 * a placement whose chain it refuses is hidden beside, not instead of, the world's own
 * visibility -- an instance at the zero matrix, a standalone draw invisible -- and keeps
 * its moves; a null mask refuses nothing.
 */
export function worldPlacement(spec: WorldPlacementSpec & { matrices?: Float32Array; model?: Matrix4 }) {
  const paths = spec.paths ? [...spec.paths] : [], path = spec.path ?? (paths.length === 1 ? paths[0] : undefined);
  const scrollPath = spec.scrollPath;
  const base = spec.matrices?.slice() ?? new Float32Array(0), now = base.slice(), matrices = base.slice();
  const count = base.length / 16, hidden = new Uint8Array(count).fill(Number(spec.alternate));
  if (spec.alternate) matrices.fill(0);
  // Only movable standalone draws own an authored model copy. Static world batches
  // keep no matrix scratch; instance ranges share their existing scratch pair.
  const modelBase = spec.movePath && spec.model ? spec.model.clone() : null;
  const delta = count || modelBase ? new Matrix4() : null, placed = count ? new Matrix4() : null;
  // SCENE-REGION-GATE: the gate's own flags, kept only by a draw with a gated placement; `shown` the world's own switch of a standalone draw.
  const gates = spec.gates?.some(Boolean) ? spec.gates : null;
  const zoned = gates ? new Uint8Array(Math.max(count, 1)) : null;
  let shown = !spec.alternate;
  const put = (i: number): void => {
    if (hidden[i] || zoned?.[i]) matrices.fill(0, i * 16, (i + 1) * 16);
    else matrices.set(now.subarray(i * 16, (i + 1) * 16), i * 16);
  };
  const state = { matrices, visible: !spec.alternate, opacity: 1, uv: [0, 0] as [number, number], moved: false,
    /** Exact retained numeric arrays; excludes JS object/string overhead. */
    cpuPayloadBytes: base.byteLength + now.byteLength + matrices.byteLength + hidden.byteLength + (zoned?.byteLength ?? 0),
    apply(operations: readonly WorldOperation[]): boolean {
      let dirty = false;
      for (const op of operations) {
        if (op.kind === 'visible') {
          if (count) {
            for (let i = 0; i < count; i++) if (paths[i] && under(paths[i]!, op.path) && hidden[i] !== Number(!op.value)) {
              hidden[i] = Number(!op.value); dirty = true;
              put(i);
            }
            state.visible = hidden.some((value, i) => !value && !zoned?.[i]);
          } else if (path && under(path, op.path)) { shown = op.value; state.visible = shown && !zoned?.[0]; }
        } else if (op.kind === 'move' && count) {
          for (let i = 0; i < count; i++) if (paths[i] && under(paths[i]!, op.path)) {
            placed!.fromArray(base, i * 16).premultiply(delta!.fromArray(op.value)).toArray(now, i * 16);
            put(i);
            dirty = true; state.moved = true;
          }
        } else if (op.kind === 'move' && modelBase && under(spec.movePath!, op.path)) {
          spec.model!.copy(modelBase).premultiply(delta!.fromArray(op.value));
          dirty = true; state.moved = true;
        } else if (op.kind === 'region') {
          if (!gates || !zoned) continue;
          for (let i = 0; i < zoned.length; i++) {
            const chain = gates[i];
            if (!chain) continue;
            const refused = Number(!sceneChainDrawn(chain, op.value));
            if (zoned[i] === refused) continue;
            zoned[i] = refused;
            if (count) { put(i); dirty = true; }
          }
          state.visible = count ? hidden.some((value, i) => !value && !zoned[i]) : shown && !zoned[0];
        } else if (op.kind === 'opacity' && count <= 1 && path === op.path) state.opacity = op.value;
        else if (op.kind === 'scroll' && scrollPath && under(scrollPath, op.path)) state.uv = [op.value[0], op.value[1]];
      }
      return dirty;
    },
  };
  return state;
}
