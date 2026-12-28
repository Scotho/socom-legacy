import type { Object3D } from 'three';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER } from '../src/worldMerge';

/**
 * XBOX-PERF piece 5 (product track: a test instrument, a browser adaptation with no original; it changes nothing the page
 * does). The readers' red check (`./worldMergeDiscScene` `compareWorldMergeReaders`): which run the fault of a006c208b7
 * goes into, the fault itself, and what one step's frames count. Pure -- no page, no Playwright -- so
 * `test/worldMergeFault.test.ts` holds its rules.
 *
 * Codex on 933d70cc14 (C99, finding 2): the moving light's control confirmed that its pair belongs to a BUILT run, then
 * injected the fault into EVERY run and counted the pixels changed across the frame against OFF, so a neighbouring run
 * could supply every changed pixel while the selected pair gave none. Now the fault goes into the selected run alone --
 * the one `runOfReceivers` finds, the run the item's own check confirms -- and its frame is compared with the SAME arm's
 * clean frame under the same flicker control, OFF against OFF AGAIN (`stepCounts`).
 */

const isMember = (o: Object3D): boolean => o.userData[PROP_RUN_MEMBER] === true;

/**
 * The ONE built run whose members draw every packet of a pair: `receivers` are the ON arm's receivers of those packets,
 * each a `PROP_RUN_MEMBER` child of one `PROP_RUN_DRAW` mesh (Codex on 849928a93c). Null where any packet has no
 * receiver or is drawn apart, where they hang under two meshes, or where their parent is no run.
 */
export function runOfReceivers(receivers: readonly (Object3D | null)[]): Object3D | null {
  if (receivers.length === 0 || receivers.some((r) => !r || !isMember(r))) return null;
  const run = receivers[0]!.parent;
  if (!run || run.userData[PROP_RUN_DRAW] !== true || !receivers.every((r) => r!.parent === run)) return null;
  return run;
}

/**
 * The fault of a006c208b7, injected into each run under `root` that `faulted` selects, and no other: its `PROP_RUN_DRAW`
 * taken off (the run offered to every reader as one mesh) and its shown members hidden (offered to none). Returns the
 * undo, which puts back exactly what it changed (a member hidden before stays hidden).
 */
export function offerRunDraw(root: Object3D, faulted: (run: Object3D) => boolean): () => void {
  const undo: (() => void)[] = [];
  root.traverse((o) => {
    if (o.userData[PROP_RUN_DRAW] !== true || !faulted(o)) return;
    delete o.userData[PROP_RUN_DRAW];
    undo.push(() => { o.userData[PROP_RUN_DRAW] = true; });
    for (const c of o.children) if (isMember(c) && c.visible) { c.visible = false; undo.push(() => { c.visible = true; }); }
  });
  return () => { for (const u of undo.reverse()) u(); };
}

/** One step's frames (RGBA, 4 bytes a pixel): OFF, OFF AGAIN (the control), ON, and ON with the fault (null: no red check). */
export interface StepFrames { off: Uint8Array; offAgain: Uint8Array; on: Uint8Array; faulted: Uint8Array | null }
/**
 * One step's counts: the pixels OFF AGAIN and ON differ from OFF at (`offOff`, `onOff`), the pixels ON differs at where
 * OFF AGAIN does not (`beyond`, by index in order), and the pixels the FAULT moved (`fault`): its frame against ON's own
 * clean frame, where OFF AGAIN does not differ from OFF; null with no faulted frame.
 */
export interface StepCounts { offOff: number; onOff: number; beyond: number[]; fault: number | null }

/** Where `x`'s RGB differs from `y`'s (the arm's `diff`: the alpha byte not read), one byte a pixel. */
const differs = (x: Uint8Array, y: Uint8Array, size: number): Uint8Array => {
  const mask = new Uint8Array(size);
  for (let i = 0, px = 0; px < size; i += 4, px++) if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) mask[px] = 1;
  return mask;
};

/** `StepCounts` of `f` over `size` pixels. */
export function stepCounts(f: StepFrames, size: number): StepCounts {
  const offMask = differs(f.offAgain, f.off, size), onMask = differs(f.on, f.off, size);
  let offOff = 0, onOff = 0;
  const beyond: number[] = [];
  for (let px = 0; px < size; px++) {
    if (offMask[px]) offOff++;
    if (onMask[px]) onOff++;
    if (onMask[px] && !offMask[px]) beyond.push(px);
  }
  let fault: number | null = null;
  if (f.faulted) {
    // C99's finding 2: against ON's own clean frame, not OFF's -- the fault's pixels alone, whatever ON drew apart from OFF.
    const faultMask = differs(f.faulted, f.on, size);
    fault = 0;
    for (let px = 0; px < size; px++) if (faultMask[px] && !offMask[px]) fault++;
  }
  return { offOff, onOff, beyond, fault };
}
