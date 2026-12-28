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

  it("is refused online: the room does not compose it", () => {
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

/** What a save keeps: the record is all that Save, the autosave, Download and a share write. */
const saved = (piece: Record<string, unknown>, more: Record<string, unknown> = {}) => {
  const r = JSON.parse(JSON.stringify(recordOfLayout(parseLayout(JSON.stringify({ ...JSON.parse(layoutWith(piece)), ...more })), "x"))) as ReturnType<typeof recordOfLayout>;
  return { r, why: checkCreatorRecord(r), piece: layoutOfRecord(r).pieces[1]! };
};
/** `M` turned `yaw` radians and scaled `k` on every axis. */
const turned = (yaw: number, k: number) => {
  const c = Math.cos(yaw) * k, s = Math.sin(yaw) * k;
  return [c, 0, -s, 0, 0, k, 0, 0, s, 0, c, 0, 10, 0, 20, 1];
};

describe("a piece's collision off (Piece.collision) and a piece placed as clutter (Piece.clutter), saved", () => {
  it("each comes back from the record a save writes, and is absent from it when no piece has it", () => {
    const off = saved({ collision: false }), clutter = saved({ clutter: true });
    expect([off.why, clutter.why]).toEqual([null, null]);
    expect(off.piece.collision).toBe(false);
    expect(clutter.piece.clutter).toBe(true);
    const plain = saved({}).r;
    expect("noCollision" in plain || "clutter" in plain).toBe(false);
  });

  it("every optional field of a piece is kept: lock, id, off at the load, collision", () => {
    const all = { locked: true, id: "gate.left", active: false, collision: false };
    expect(saved(all).piece).toMatchObject(all);
  });

  it("a scaled, turned clutter piece reads back as one a layout file may hold", () => {
    for (const k of [0.333, 1.005, 1.777, 3.1415]) {
      const { r, why, piece } = saved({ clutter: true, m: turned(0.7, k) });
      expect(why, String(k)).toBeNull();
      expect(parseLayout(JSON.stringify({ ...layoutOfRecord(r) })).pieces[1]!.clutter, String(k)).toBe(true);
      expect(piece.clutter).toBe(true);
    }
    // scales alike to the file's tolerance, on either side of the record's rounding: one scale is written
    const m = turned(0, 1.005);
    m[0] = 1.00495; m[5] = 1.00504;
    expect(saved({ clutter: true, m }).why).toBeNull();
  });

  it("the lists are checked as `inactive` is, and a clutter piece as a layout file's", () => {
    const r = saved({}).r as unknown as Record<string, unknown>;
    for (const k of ["noCollision", "clutter"]) {
      for (const bad of [[], [2], [1, 1], [1, 0], [-1], [0.5], "1"]) expect(checkCreatorRecord({ ...r, [k]: bad }), `${k} ${JSON.stringify(bad)}`).toMatch(new RegExp(k));
      expect(checkCreatorRecord({ ...r, [k]: [0, 1] })).toBeNull();
    }
    expect(checkCreatorRecord({ ...r, clutter: [1], inactive: [1] })).toMatch(/clutter/);
    expect(checkCreatorRecord({ ...r, clutter: [1], noCollision: [1] })).toMatch(/clutter/);
    expect(checkCreatorRecord({ ...r, clutter: [1], poses: [[1, 0, 0, 1, 2, 1]] })).toMatch(/scale is not one factor/);
    const switched = saved({}, { switches: [{ piece: 1, script: { steps: [] }, at: [0, 0, 0], yaw: 0 }] });
    expect(switched.why).toBeNull();
    expect(checkCreatorRecord({ ...switched.r, clutter: [1] })).toMatch(/placed as clutter/);
  });

  it("neither is refused online, in the record or the layout: the room composes both", () => {
    for (const piece of [{ collision: false }, { clutter: true }] as const) {
      expect(onlineCreatorLayoutRefusal(parseLayout(layoutWith(piece)))).toEqual([]);
      expect(onlineRecordRefusal(saved(piece).r)).toEqual([]);
    }
  });
});
