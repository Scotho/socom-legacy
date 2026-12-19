import { describe, expect, it } from "vitest";
import {
  actorsOfRecord, checkCreatorRecord, DEFAULT_SETTINGS, layoutOfRecord, parseLayout, parseSettings, readCreatorRecord,
  recordOfLayout, retiredNpcCount,
} from "../src/index";

/**
 * The placed NPC object retired (the Forge's owner (crispy, OT.R112), 2026-12-17: "Remove the whole npc object"; old saves "Drop them, say
 * so"): a layout or a record that still holds NPC markers reads, its NPCs dropped and counted for the page to say; nothing
 * writes one again. The rules' NPC spawners (`SPAWNER_SOURCES` 'npc') are not the object and stay.
 */
const M = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const file = {
  forge: 1,
  base: { kind: "map", archive: "MP2" },
  pieces: [{ asset: "MP2:crate", m: M(1, 2, 3) }],
  spawns: [{ team: "A", p: [1, 0, 2], yaw: 0 }],
  npcs: [{ side: "terrorist", type: 1, p: [5, 0, 6], yaw: 0 }, { side: "seal", type: 0, p: [7, 0, 8], yaw: 0 }],
  order: ["piece:0", "npc:1", "spawn:0"],
  settings: { npcBehaviour: "sentry", players: 8 },
};

describe("the retired NPC object", () => {
  it("counts a raw layout's or record's NPCs, and nothing else", () => {
    expect(retiredNpcCount(file)).toBe(2);
    expect(retiredNpcCount({ npcs: [["terrorist", 1, 5, 0, 6, 0]] })).toBe(1);
    expect(retiredNpcCount({ pieces: [] })).toBe(0);
    expect(retiredNpcCount("not a layout")).toBe(0);
  });
  it("reads a layout file with NPCs, dropping them, their Outliner places and the behaviour setting", () => {
    const l = parseLayout(JSON.stringify(file));
    expect("npcs" in l).toBe(false);
    expect(l.order).toEqual(["piece:0", "spawn:0"]);
    expect(l.settings).toEqual({ players: 8 });
    expect("npcBehaviour" in DEFAULT_SETTINGS).toBe(false);
    expect(parseSettings({ npcBehaviour: "patrol" })).toEqual({});
  });
  it("reads a record with NPC rows and ids, never writing them back", () => {
    const read = readCreatorRecord(JSON.stringify(file), { name: "Yard" });
    expect(read.record.npcs).toBeUndefined();
    expect(read.record.ids.npcs).toBeUndefined();
    const v2 = { v: 2, name: "Yard", base: "MP2", assets: ["MP2:crate"], pieces: [[0, 1, 2, 3, 0]], spawns: [["A", 1, 0, 2, 0]], npcs: [["terrorist", 1, 5, 0, 6, 0]] };
    const fromV2 = readCreatorRecord(JSON.stringify(v2)).record;
    expect(fromV2.npcs).toBeUndefined();
    expect(checkCreatorRecord(fromV2)).toBeNull();
    // a v3 record written before the retirement: still valid, its NPCs not in the layout or its actors
    const old = { ...fromV2, npcs: [["terrorist", 1, 5, 0, 6, 0]], ids: { ...fromV2.ids, npcs: ["n0"] } };
    expect(checkCreatorRecord(old)).toBeNull();
    const layout = layoutOfRecord(old as typeof fromV2);
    expect("npcs" in layout).toBe(false);
    expect(actorsOfRecord(old as typeof fromV2).map((a) => a.kind)).toEqual(["spawn"]);
    expect(recordOfLayout(layout, "Yard").npcs).toBeUndefined();
  });
});
