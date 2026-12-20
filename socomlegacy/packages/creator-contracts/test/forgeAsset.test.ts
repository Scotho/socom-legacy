import { describe, expect, it } from "vitest";
import {
  FORGE_ASSET_CODES,
  FORGE_ASSET_CONTAINER_VERSION,
  FORGE_ASSET_EXTENSION,
  FORGE_ASSET_KIND_VERSIONS,
  FORGE_ASSET_KINDS,
  FORGE_ASSET_MAGIC,
  readForgeAsset,
  sha256Hex,
  upgradeForgeAsset,
  verifyForgeAsset,
  writeForgeAsset,
  type Diagnostic,
  type ForgeAsset,
  type ForgeAssetInput,
} from "../src/index.js";

const bytes = (...v: number[]): Uint8Array => new Uint8Array(v);
const read = (b: Uint8Array): ForgeAsset => {
  const r = readForgeAsset(b);
  if (Array.isArray(r)) throw new Error(r.map((d) => d.text).join("; "));
  return r;
};
const codes = (r: ForgeAsset | Diagnostic[]): string[] => (Array.isArray(r) ? r.map((d) => d.code) : []);

const texture: ForgeAssetInput = {
  kind: "texture",
  name: "brick_wall",
  source: { file: "Brick Wall.jpg", size: 1234, sha256: "a".repeat(64) },
  settings: { alpha: "none", mips: true },
  data: { width: 4, height: 2 },
  blobs: [
    { name: "image", type: "image/webp", bytes: bytes(1, 2, 3) },
    { name: "thumb", type: "image/webp", bytes: bytes(9, 8, 7, 6, 5) },
  ],
};

describe(".forgeasset: the wrapper every imported asset is saved in", () => {
  it("names its extension and begins with its magic and container version", async () => {
    expect(FORGE_ASSET_EXTENSION).toBe(".forgeasset");
    const file = await writeForgeAsset(texture);
    expect(new TextDecoder().decode(file.subarray(0, 4))).toBe(FORGE_ASSET_MAGIC);
    expect(new DataView(file.buffer, file.byteOffset).getUint32(4, true)).toBe(FORGE_ASSET_CONTAINER_VERSION);
  });

  it("reads back every kind it writes: name, source, settings, data and each blob's bytes", async () => {
    for (const kind of FORGE_ASSET_KINDS) {
      const a = read(await writeForgeAsset({ ...texture, kind }));
      expect(a.kind).toBe(kind);
      expect(a.kindVersion).toBe(FORGE_ASSET_KIND_VERSIONS[kind]);
      expect(a.name).toBe("brick_wall");
      expect(a.source).toEqual(texture.source);
      expect(a.settings).toEqual(texture.settings);
      expect(a.data).toEqual(texture.data);
      expect(a.blobs.map((b) => [b.name, b.type, b.size])).toEqual([["image", "image/webp", 3], ["thumb", "image/webp", 5]]);
      expect([...a.blob("image")!.bytes]).toEqual([1, 2, 3]);
      expect([...a.blob("thumb")!.bytes]).toEqual([9, 8, 7, 6, 5]);
      expect(a.blob("nope")).toBeNull();
      expect(a.blob("image")!.sha256).toBe(await sha256Hex(bytes(1, 2, 3)));
    }
  });

  it("leaves source out, and settings and data empty, when the input gives none", async () => {
    const a = read(await writeForgeAsset({ kind: "sound", name: "beep", blobs: [] }));
    expect(a.source).toBeNull();
    expect(a.settings).toEqual({});
    expect(a.data).toEqual({});
    expect(a.blobs).toEqual([]);
  });

  it("starts each blob on an 8-byte boundary, so a typed array can view it in place", async () => {
    const file = await writeForgeAsset(texture);
    const copy = new Uint8Array(new ArrayBuffer(file.length));
    copy.set(file);
    for (const b of read(copy).blobs) expect(b.bytes.byteOffset % 8).toBe(0);
  });

  it("writes the same bytes for the same asset, whatever order its fields were given in (diffs and versions stay clean)", async () => {
    const a = await writeForgeAsset(texture);
    const b = await writeForgeAsset({ ...texture, settings: { mips: true, alpha: "none" }, data: { height: 2, width: 4 } });
    expect([...b]).toEqual([...a]);
  });

  it("refuses a file that is not a .forgeasset", () => {
    expect(codes(readForgeAsset(bytes(0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0)))).toEqual([FORGE_ASSET_CODES.notForgeAsset]);
    expect(codes(readForgeAsset(bytes(1, 2)))).toEqual([FORGE_ASSET_CODES.notForgeAsset]);
  });

  it("refuses a file cut short, or with bytes past its last blob", async () => {
    const file = await writeForgeAsset(texture);
    expect(codes(readForgeAsset(file.subarray(0, file.length - 1)))).toEqual([FORGE_ASSET_CODES.blobInvalid]);
    const longer = new Uint8Array(file.length + 1);
    longer.set(file);
    expect(codes(readForgeAsset(longer))).toEqual([FORGE_ASSET_CODES.blobInvalid]);
  });

  it("refuses a container or a kind newer than this build reads, and a kind it does not know", async () => {
    const file = await writeForgeAsset(texture);
    const newer = file.slice();
    new DataView(newer.buffer).setUint32(4, FORGE_ASSET_CONTAINER_VERSION + 1, true);
    expect(codes(readForgeAsset(newer))).toEqual([FORGE_ASSET_CODES.containerNewer]);
    const kindNewer = await writeForgeAsset({ ...texture, kindVersion: FORGE_ASSET_KIND_VERSIONS.texture + 1 }, undefined, { allowNewer: true });
    expect(codes(readForgeAsset(kindNewer))).toEqual([FORGE_ASSET_CODES.kindNewer]);
    const unknown = await writeForgeAsset({ ...texture, kind: "hologram" as never }, undefined, { allowNewer: true, allowUnknownKind: true });
    expect(codes(readForgeAsset(unknown))).toEqual([FORGE_ASSET_CODES.kindUnknown]);
  });

  it("refuses a header field it does not know", async () => {
    const odd = await writeForgeAsset({ ...texture, extra: 1 } as ForgeAssetInput, undefined, { allowUnknownFields: true });
    expect(codes(readForgeAsset(odd))).toEqual([FORGE_ASSET_CODES.headerInvalid]);
  });

  it("refuses to write a bad name, a bad blob name, or two blobs of one name", async () => {
    await expect(writeForgeAsset({ ...texture, name: "has space" })).rejects.toThrow(/name/);
    await expect(writeForgeAsset({ ...texture, name: "" })).rejects.toThrow(/name/);
    await expect(writeForgeAsset({ ...texture, blobs: [{ name: "a/b", type: "x/y", bytes: bytes() }] })).rejects.toThrow(/blob/);
    await expect(writeForgeAsset({ ...texture, blobs: [texture.blobs[0]!, texture.blobs[0]!] })).rejects.toThrow(/twice/);
  });

  it("checks each blob against its SHA-256", async () => {
    const file = await writeForgeAsset(texture);
    expect(await verifyForgeAsset(read(file))).toEqual([]);
    const bad = file.slice();
    const at = read(bad).blob("image")!.bytes.byteOffset;
    bad[at] = bad[at]! ^ 0xff;
    const found = await verifyForgeAsset(read(bad));
    expect(found.map((d) => [d.code, d.field])).toEqual([[FORGE_ASSET_CODES.digestMismatch, "blobs.image"]]);
  });
});

describe("upgradeForgeAsset: an older asset brought to this build's kind version", () => {
  const v1 = async (): Promise<ForgeAsset> => read(await writeForgeAsset({ ...texture, kindVersion: 1 }));

  it("leaves an asset already at the current version as it is", async () => {
    const a = await v1();
    expect(upgradeForgeAsset(a, {}, { ...FORGE_ASSET_KIND_VERSIONS, texture: 1 })).toEqual({ status: "current", asset: a });
  });

  it("runs each step in order, 1 to 2 to 3, and says it changed", async () => {
    const seen: number[] = [];
    const r = upgradeForgeAsset(await v1(), {
      texture: {
        1: (x) => { seen.push(1); return { ...x, data: { ...x.data, two: true } }; },
        2: (x) => { seen.push(2); return { ...x, data: { ...x.data, three: true } }; },
      },
    }, { ...FORGE_ASSET_KIND_VERSIONS, texture: 3 });
    expect(seen).toEqual([1, 2]);
    expect(r.status).toBe("upgraded");
    if (r.status !== "upgraded") return;
    expect(r.from).toBe(1);
    expect(r.input.kindVersion).toBe(3);
    expect(r.input.data).toEqual({ width: 4, height: 2, two: true, three: true });
    expect(r.input.blobs.map((b) => b.name)).toEqual(["image", "thumb"]);
    // Version 3 is past this build's, so the file the upgrade writes is refused here as made by a newer Forge.
    expect(codes(readForgeAsset(await writeForgeAsset(r.input, undefined, { allowNewer: true })))).toEqual([FORGE_ASSET_CODES.kindNewer]);
  });

  it("asks for a reimport where no step exists, or a step cannot upgrade from the file alone", async () => {
    expect(upgradeForgeAsset(await v1(), {}, { ...FORGE_ASSET_KIND_VERSIONS, texture: 2 })).toEqual({ status: "needs-reimport", at: 1 });
    expect(upgradeForgeAsset(await v1(), { texture: { 1: () => null } }, { ...FORGE_ASSET_KIND_VERSIONS, texture: 2 }))
      .toEqual({ status: "needs-reimport", at: 1 });
  });
});
