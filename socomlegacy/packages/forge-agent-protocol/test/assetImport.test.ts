import { describe, expect, it } from "vitest";
import {
  FORGE_EXAMPLES,
  FORGE_OPERATIONS,
  OPERATION_MANUAL,
  OPERATIONS,
  REFUSAL_HINTS,
  oversizeRefusal,
  parseRequest,
  validateSchema,
} from "../src/index";

/**
 * A project's asset import and re-import as an agent drives them (a browser adaptation, no original): the Forge's owner
 * (crispy, OT.R112) -- every Forge mode, tool and asset kind gets an agent operation running the button's own code. The
 * file travels as base64, inline while the request fits the control channel, else in the chunked import's envelope.
 */
describe("the asset import operations", () => {
  const def = (name: string) => FORGE_OPERATIONS.find((o) => o.name === name);

  it("are wire operations of the import permission, each running its page operation", () => {
    for (const [wire, inner] of [["forge.asset.import", "asset.import"], ["forge.asset.reimport", "asset.reimport"], ["forge.asset.remove", "asset.remove"], ["forge.asset.rename", "asset.rename"]] as const) {
      expect(OPERATIONS[wire], wire).toMatchObject({ permission: "import", surfaces: ["forge-editor"], mutation: true });
      expect(def(inner), inner).toMatchObject({ permission: "import" });
      expect(OPERATION_MANUAL[wire]!.runs, wire).toEqual([inner]);
      expect(OPERATION_MANUAL[wire]!.args, wire).toBe(def(inner)!.inputSchema);
    }
  });

  it("take files by name and base64 bytes, and a model's import-window settings by their own values", () => {
    const schema = def("asset.import")!.inputSchema;
    expect(() => validateSchema(FORGE_EXAMPLES["asset.import"], schema)).not.toThrow();
    const file = { name: "crate.glb", data: "AAEC" };
    expect(() => validateSchema({ files: [file], settings: { as: "geometry", units: "centimetre", up: "+Z", rotate: 90, pivot: "centre", solid: true, hull: "convex" } }, schema)).not.toThrow();
    expect(() => validateSchema({ files: [] }, schema)).toThrow();
    expect(() => validateSchema({ files: [{ name: "crate.glb" }] }, schema)).toThrow();
    expect(() => validateSchema({ files: [file], settings: { units: "feet" } }, schema)).toThrow();
    expect(() => validateSchema({ files: [file], settings: { rotate: 45 } }, schema)).toThrow();
    expect(() => validateSchema({ files: [file], settings: { colour: "red" } }, schema)).toThrow();
    const again = def("asset.reimport")!.inputSchema;
    expect(() => validateSchema(FORGE_EXAMPLES["asset.reimport"], again)).not.toThrow();
    expect(() => validateSchema({ asset: "props.project:crate" }, again)).not.toThrow();
    expect(() => validateSchema({ asset: "props.project:crate", file, settings: { solid: false } }, again)).not.toThrow();
    expect(() => validateSchema({}, again)).toThrow();
  });

  it("send a larger file in the chunked import, naming the asset at its begin", () => {
    const begin = OPERATION_MANUAL["forge.import.begin"]!.args;
    const base = { transferId: "t1", size: 300_000, digest: "a".repeat(64) };
    expect(() => validateSchema(base, begin)).not.toThrow();
    expect(() => validateSchema({ ...base, asset: { name: "crate.glb", settings: { as: "prop" } } }, begin)).not.toThrow();
    expect(() => validateSchema({ ...base, reimport: { asset: "props.project:crate", name: "crate.glb" } }, begin)).not.toThrow();
    expect(() => validateSchema({ ...base, asset: { settings: {} } }, begin)).toThrow();
    expect(OPERATION_MANUAL["forge.import.finish"]!.runs).toEqual(["layout.import", "asset.import", "asset.reimport"]);
  });

  it("refuse one past the control channel by name, with the chunked route as the hint", () => {
    expect(oversizeRefusal("forge.asset.import")).toBe("ASSET_TOO_LARGE");
    expect(oversizeRefusal("forge.asset.reimport")).toBe("ASSET_TOO_LARGE");
    const big = "A".repeat(70_000);
    const base = { version: 1, requestId: "r1", sessionId: "s1", targetId: "t1", epoch: "e1", expectedRevision: 1 };
    expect(() => parseRequest({ ...base, operation: "forge.asset.import", args: { files: [{ name: "a.glb", data: big }] } })).toThrow("ASSET_TOO_LARGE");
    expect(REFUSAL_HINTS.ASSET_TOO_LARGE).toMatch(/forge\.import\.begin/);
    for (const code of ["ASSET_TOO_LARGE", "NO_PROJECT", "IMPORT_FAILED", "REIMPORT_FILE_UNAVAILABLE"]) expect(REFUSAL_HINTS[code], code).toBeTruthy();
  });
});
