import { describe, expect, it } from 'vitest';
import { Group, Mesh, type Object3D } from 'three';
import { offerRunDraw, runOfReceivers, stepCounts } from '../e2e/worldMergeFault';
import { PROP_RUN_DRAW, PROP_RUN_MEMBER } from '../src/worldMerge';

/**
 * XBOX-PERF piece 5, the readers' red check (product track: a test instrument; `e2e/worldMergeFault.ts`). Codex on
 * 933d70cc14 (C99, finding 2): the moving light's control confirmed that its pair belongs to a BUILT run, then injected
 * the fault into EVERY run and counted the pixels it changed across the frame against OFF -- a neighbouring run could
 * supply every changed pixel while the selected pair gave none. Now the fault goes into the selected run alone
 * (`runOfReceivers`, the run `builtRunOf` confirms; `offerRunDraw`'s choice), and its frame is compared with the SAME
 * arm's clean frame under the same flicker control, OFF against OFF AGAIN (`stepCounts`).
 */

/** A merged run as `buildWorld` hangs it: a `PROP_RUN_DRAW` mesh, a `PROP_RUN_MEMBER` child a packet. */
const runOf = (name: string, packets: number): { run: Mesh; members: Mesh[] } => {
  const run = new Mesh();
  run.name = name;
  run.userData[PROP_RUN_DRAW] = true;
  const members = Array.from({ length: packets }, () => {
    const m = new Mesh();
    m.userData[PROP_RUN_MEMBER] = true;
    run.add(m);
    return m;
  });
  return { run, members };
};
const state = (o: Object3D): unknown => [o.userData[PROP_RUN_DRAW] === true, o.children.map((c) => c.visible)];

describe('the readers\' red check: the fault in the selected run alone (C99, finding 2)', () => {
  it('runOfReceivers: the one built run whose members draw every packet of the pair; else none', () => {
    const a = runOf('selected', 3), b = runOf('neighbour', 2);
    expect(runOfReceivers([a.members[0]!, a.members[2]!])).toBe(a.run);
    expect(runOfReceivers([a.members[0]!, b.members[0]!]), 'members of two runs').toBeNull();
    expect(runOfReceivers([a.members[0]!, null]), 'a packet with no receiver').toBeNull();
    expect(runOfReceivers([a.members[0]!, new Mesh()]), 'a packet drawn apart').toBeNull();
    delete a.run.userData[PROP_RUN_DRAW];
    expect(runOfReceivers([a.members[0]!, a.members[1]!]), 'a parent that is no run').toBeNull();
    expect(runOfReceivers([]), 'no packet').toBeNull();
  });

  it('offerRunDraw: only the selected run is offered as one mesh and its members hidden; a neighbour run untouched; undone exactly', () => {
    const root = new Group();
    const a = runOf('selected', 2), b = runOf('neighbour', 2);
    root.add(a.run, b.run);
    a.members[1]!.visible = false;                                    // a member hidden already stays so after the undo
    const before = [state(a.run), state(b.run)];
    const undo = offerRunDraw(root, (r) => r === a.run);
    expect(state(a.run), 'the selected run').toEqual([false, [false, false]]);
    expect(state(b.run), 'the neighbour run').toEqual(before[1]);
    undo();
    expect([state(a.run), state(b.run)], 'undone').toEqual(before);
  });

  /** A 4-pixel RGBA frame of one grey a pixel. */
  const frame = (...greys: number[]): Uint8Array => Uint8Array.from(greys.flatMap((g) => [g, g, g, 255]));

  it('stepCounts: the control, ON against OFF, and the pixels beyond it, as the arm counts them', () => {
    // px 0 the same everywhere; px 1 flickers (OFF AGAIN differs); px 2 ON differs beyond the control; px 3 ON differs where it flickers.
    const c = stepCounts({ off: frame(10, 10, 10, 10), offAgain: frame(10, 20, 10, 20), on: frame(10, 10, 30, 30), faulted: null }, 4);
    expect(c).toEqual({ offOff: 2, onOff: 2, beyond: [2], fault: null });
  });

  it("stepCounts: the fault's pixels are its frame against the SAME arm's clean frame, beyond the flicker control", () => {
    // px 0: ON already differs from OFF, and the fault leaves it as ON drew it -- not the fault's.
    // px 1: the fault changes it, no flicker -- the fault's.  px 2: the fault changes it where OFF flickers -- not counted.
    // px 3: unchanged everywhere.
    const c = stepCounts({ off: frame(10, 10, 10, 10), offAgain: frame(10, 10, 40, 10), on: frame(50, 10, 10, 10), faulted: frame(50, 60, 70, 10) }, 4);
    expect(c.fault).toBe(1);
    expect(c.beyond).toEqual([0]);
    // The alpha byte is not compared (RGB, as the arm's `diff`).
    const alpha = frame(10, 10, 10, 10);
    alpha[3] = 0;
    expect(stepCounts({ off: frame(10, 10, 10, 10), offAgain: frame(10, 10, 10, 10), on: frame(10, 10, 10, 10), faulted: alpha }, 4).fault).toBe(0);
  });
});
