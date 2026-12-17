import { describe, expect, it } from "vitest";
import { checkCreatorRecord, layoutOfRecord, parseLayout, recordOfLayout, type Layout } from "../src/layout";

/**
 * The base map's own data objects a layout moves and takes out (`Layout.movedData`, `Layout.hiddenData`; the owner,
 * 2026-11-28: "the whole transform, position, rotation, scaling ... and be able to delete them"; a browser adaptation,
 * FG.R2). A moved object keeps its place, and its turn (yaw, pitch, roll in degrees) and its scale where it has them; the
 * old `{ at }` alone still reads. Tactical points and zones of any kind, and spectator views, can be taken out.
 */
const layout = {
  forge: 1, base: { kind: "map", archive: "MP72" }, pieces: [], spawns: [],
  movedData: {
    "slot:A1": { at: [1, 2, 3], turn: [90, 0, 0] },
    "view:0": { at: [4, 5, 6], turn: [10, -20, 5] },
    "taczone:Bravo": { at: [7, 0, 8], scale: [2, 1, 0.5] },
    "bomb:start": { at: [9, 9, 9] },
  },
  hiddenData: ["tacpoint:3", "view:1", "taczone:Alpha", "zone:Extract"],
} as Layout;

describe("moved map data: the whole transform", () => {
  it("the file reads a place, a turn and a scale; the old place alone too", () => {
    const back = parseLayout(JSON.stringify(layout));
    expect(back.movedData).toEqual(layout.movedData);
    expect(back.hiddenData).toEqual(layout.hiddenData);
  });

  it("a turn or a scale that is not one is refused", () => {
    const bad = (v: unknown) => () => parseLayout(JSON.stringify({ ...layout, movedData: { "slot:A1": v } }));
    expect(bad({ at: [0, 0, 0], turn: [0, 0] })).toThrow(/slot:A1 is not a transform/);
    expect(bad({ at: [0, 0, 0], turn: [0, 0, 1000] })).toThrow(/slot:A1 is not a transform/);
    expect(bad({ at: [0, 0, 0], scale: [1, 1, 0] })).toThrow(/slot:A1 is not a transform/);
    expect(bad({ at: [0, 0, 0], scale: [1, 1, 99] })).toThrow(/slot:A1 is not a transform/);
    expect(bad({ at: [0, 0, 0], spin: 1 })).toThrow(/slot:A1 is not a transform/);
  });

  it("the v3 record keeps them through a round trip, checked", () => {
    const record = recordOfLayout(layout, "moved");
    expect(record.movedData).toEqual(layout.movedData);
    expect(record.hiddenData).toEqual(layout.hiddenData);
    expect(checkCreatorRecord(record)).toBeNull();
    const back = layoutOfRecord(record);
    expect(back.movedData).toEqual(layout.movedData);
    expect(back.hiddenData).toEqual(layout.hiddenData);
    expect(checkCreatorRecord({ ...record, movedData: { "view:0": { at: [0, 0, 0], turn: [0, 0, "x"] } } })).toMatch(/view:0 is not a transform/);
  });
});
