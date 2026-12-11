import { describe, expect, it } from "vitest";
import { checkCreatorRecord, layoutOfRecord, onlineCreatorLayoutRefusal, onlineRecordRefusal, parseLayout, recordOfLayout } from "../src/index.js";

/**
 * `Piece.active` (the Forge's owner (crispy, OT.R112), 2026-11-24: the Outliner's eye, saved): a placed piece's node off at the map's load -- its
 * `m_active` clear (research 318 section 1.2). Absent: active, as every node of the disc is. Unit tests, no disc.
 */
const M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 20, 1];
const layoutWith = (piece: Record<string, unknown>) =>
  JSON.stringify({ forge: 1, base: { kind: "map", archive: "MP2" }, pieces: [{ asset: "MP2:a_dumpster", m: M }, { asset: "MP2:a_dumpster", m: M, ...piece }], spawns: [] });

describe("a piece's node off at the load (Piece.active)", () => {
  it("is read as false, kept through a save, and absent when on", () => {
    const l = parseLayout(layoutWith({ active: false }));
    expect(l.pieces.map((p) => p.active)).toEqual([undefined, false]);
    expect(parseLayout(JSON.stringify(l)).pieces[1]!.active).toBe(false);
    expect("active" in parseLayout(layoutWith({})).pieces[1]!).toBe(false);
  });

  it("refuses any other value: the node's bit is on unless the field says false", () => {
    expect(() => parseLayout(layoutWith({ active: true }))).toThrow(/active is not false/);
    expect(() => parseLayout(layoutWith({ active: 0 }))).toThrow(/active is not false/);
  });

  it("is refused online: the record's piece row has no place for it", () => {
    const refused = onlineCreatorLayoutRefusal(parseLayout(layoutWith({ active: false })));
    expect(refused.map((d) => d.field)).toContain("pieces");
    expect(onlineCreatorLayoutRefusal(parseLayout(layoutWith({}))).map((d) => d.field)).not.toContain("pieces");
  });

  // PR #6's import review (Codex cx-forge-pr6 P1): Save, Download and a share go through the RECORD, whose piece row had no
  // place for it -- a hidden prop came back shown and solid. The record's `inactive` (each such piece's index, in order).
  it("RED: survives the record a save writes, and is absent from it when every piece is on", () => {
    const l = parseLayout(layoutWith({ active: false }));
    const r = recordOfLayout(l, "Hidden one");
    expect(checkCreatorRecord(JSON.parse(JSON.stringify(r)))).toBeNull();
    expect(layoutOfRecord(r).pieces.map((p) => p.active)).toEqual([undefined, false]);
    expect("inactive" in recordOfLayout(parseLayout(layoutWith({})), "All on")).toBe(false);
  });

  it("RED: a record's inactive list is checked: piece indices, in order, each once", () => {
    const r = JSON.parse(JSON.stringify(recordOfLayout(parseLayout(layoutWith({ active: false })), "x"))) as Record<string, unknown>;
    for (const bad of [[], [2], [1, 1], [-1], [0.5], "1"]) expect(checkCreatorRecord({ ...r, inactive: bad }), JSON.stringify(bad)).not.toBeNull();
    expect(checkCreatorRecord({ ...r, inactive: [0, 1] })).toBeNull();
  });

  it("RED: is refused online in the record as in the layout", () => {
    const r = recordOfLayout(parseLayout(layoutWith({ active: false })), "x");
    expect(onlineRecordRefusal(r).map((d) => d.field)).toContain("pieces");
    expect(onlineRecordRefusal(recordOfLayout(parseLayout(layoutWith({})), "x")).map((d) => d.field)).not.toContain("pieces");
  });
});
