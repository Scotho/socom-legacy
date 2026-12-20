import { describe, expect, it } from "vitest";
import {
  FORGE_PROJECT_CODES, FORGE_PROJECT_FILE, FORGE_PROJECT_GEOMETRY, FORGE_PROJECT_GEOMETRY_PATCH, FORGE_PROJECT_LAYOUT, forgeProjectEntries, parseLayout, PROJECT_SOUND_FILE, PROJECT_SOUND_LEGACY_FILE, PROJECT_TEXTURE_FILE, PROJECT_TEXTURE_LEGACY_FILE, readForgeProject,
  isProjectPackRef, projectContentRef, recordOfLayout, sha256Hex, contentAssetKey, type ProjectEntry,
  FORGE_PROJECT_ASSET_SCHEMA, FORGE_PROJECT_ASSET_VERSION, PROJECT_GEOMETRY_MODEL_FILE, PROJECT_PROP_FILE, projectAssetStem, writeForgeAsset,
} from "../src/index.js";

/**
 * Phase 1 of "Forge: custom map projects and builds" (a browser adaptation, no original): the Forge project's members --
 * `project.json`, `layout.json`, and on a blank base `geometry/world.slge` -- written and read back, and each refusal
 * by its name. No disc read.
 */

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const GEOMETRY = utf8("a stand-in for a gzipped geometry file");
const recordText = async (base: unknown, geometry?: Uint8Array): Promise<string> => {
  const layout = parseLayout(JSON.stringify({ forge: 1, base, pieces: [], spawns: [], name: "Yard" }));
  if (geometry) (layout as { geometry?: string }).geometry = `geometry:${await sha256Hex(geometry)}`;
  return JSON.stringify(recordOfLayout(layout, "Yard"));
};
const errors = (d: readonly { severity: string; code: string }[]): string[] => d.filter((x) => x.severity === "error").map((x) => x.code);

describe("the Forge project (phase 1)", () => {
  it("writes a blank map's project and reads it back: layout and geometry as they were", async () => {
    const layoutText = await recordText({ kind: "blank", library: "MP2" }, GEOMETRY);
    const written = await forgeProjectEntries({ name: "Yard", layoutText, geometry: GEOMETRY });
    if (!written.ok) throw new Error(JSON.stringify(written.diagnostics));
    expect(written.entries.map((e) => e.path)).toEqual([FORGE_PROJECT_FILE, FORGE_PROJECT_LAYOUT, FORGE_PROJECT_GEOMETRY]);
    const read = await readForgeProject(written.entries);
    expect(errors(read.diagnostics)).toEqual([]);
    expect(read.ok && read.project.manifest).toEqual({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" });
    expect(read.ok && read.project.layoutText).toBe(layoutText);
    expect(read.ok && Array.from(read.project.geometry!)).toEqual(Array.from(GEOMETRY));
  });

  it("reads the authoring envelope a layout with rules downloads as", async () => {
    const record = JSON.parse(await recordText({ kind: "blank", library: "MP2" }));
    const layoutText = JSON.stringify({ schema: "forge-authoring", version: 1, record, rules: {} });
    const written = await forgeProjectEntries({ name: "Yard", layoutText, geometry: null });
    expect(written.ok).toBe(true);
  });

  it("reads a zip of the project's folder (one top folder)", async () => {
    const layoutText = await recordText({ kind: "map", archive: "MP72" });
    const written = await forgeProjectEntries({ name: "Yard", layoutText, geometry: null });
    if (!written.ok) throw new Error("refused");
    const nested: ProjectEntry[] = written.entries.map((e) => ({ path: `yard/${e.path}`, bytes: e.bytes }));
    const read = await readForgeProject(nested);
    expect(read.ok && read.project.manifest.base).toBe("map");
  });

  it("refuses geometry on a disc map's base: its file holds the disc's mesh", async () => {
    const layoutText = await recordText({ kind: "map", archive: "MP72" }, GEOMETRY);
    const written = await forgeProjectEntries({ name: "Yard", layoutText, geometry: GEOMETRY });
    expect(written.ok).toBe(false);
    expect(!written.ok && errors(written.diagnostics)).toEqual([FORGE_PROJECT_CODES.geometryDisc]);
  });

  it("writes a disc map's geometry patch and reads it back; the patch is a disc map's alone", async () => {
    // The owner, 2026-11-27: a disc map's edits as a patch against the player's own disc, never its mesh.
    const PATCH = utf8("a stand-in for a geometry patch");
    const layoutText = await recordText({ kind: "map", archive: "MP72" }, PATCH);
    const written = await forgeProjectEntries({ name: "Yard", layoutText, geometry: null, geometryPatch: PATCH });
    if (!written.ok) throw new Error(JSON.stringify(written.diagnostics));
    expect(written.entries.map((e) => e.path)).toEqual([FORGE_PROJECT_FILE, FORGE_PROJECT_LAYOUT, FORGE_PROJECT_GEOMETRY_PATCH]);
    const read = await readForgeProject(written.entries);
    expect(read.ok && Array.from(read.project.geometryPatch!)).toEqual(Array.from(PATCH));
    expect(read.ok && read.project.geometry).toBeNull();
    // Named and missing, or another's bytes: refused as a blank base's geometry is.
    const missing = await forgeProjectEntries({ name: "Yard", layoutText, geometry: null });
    expect(!missing.ok && errors(missing.diagnostics)).toEqual([FORGE_PROJECT_CODES.geometryMissing]);
    const other = await forgeProjectEntries({ name: "Yard", layoutText, geometry: null, geometryPatch: utf8("other") });
    expect(!other.ok && errors(other.diagnostics)).toEqual([FORGE_PROJECT_CODES.geometryMismatch]);
    // A blank base's geometry as a patch too, where it holds copies of a disc map's sections (the owner, 2026-11-27:
    // "ok do 1"): the named one of the two, never both.
    const blank = await recordText({ kind: "blank", library: "MP2" }, PATCH);
    const onBlank = await forgeProjectEntries({ name: "Yard", layoutText: blank, geometry: null, geometryPatch: PATCH });
    expect(onBlank.ok).toBe(true);
    const both = await forgeProjectEntries({ name: "Yard", layoutText: blank, geometry: GEOMETRY, geometryPatch: PATCH });
    expect(!both.ok && errors(both.diagnostics)).toEqual([FORGE_PROJECT_CODES.geometryUnnamed]);
  });

  it("refuses geometry that is missing, not the named one, or named by no layout", async () => {
    const named = await recordText({ kind: "blank", library: "MP2" }, GEOMETRY);
    const plain = await recordText({ kind: "blank", library: "MP2" });
    const manifest = utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" }));
    const of = (layout: string, geometry?: Uint8Array): ProjectEntry[] => [
      { path: FORGE_PROJECT_FILE, bytes: manifest }, { path: FORGE_PROJECT_LAYOUT, bytes: utf8(layout) },
      ...(geometry ? [{ path: FORGE_PROJECT_GEOMETRY, bytes: geometry }] : []),
    ];
    expect(errors((await readForgeProject(of(named))).diagnostics)).toEqual([FORGE_PROJECT_CODES.geometryMissing]);
    expect(errors((await readForgeProject(of(named, utf8("other bytes")))).diagnostics)).toEqual([FORGE_PROJECT_CODES.geometryMismatch]);
    expect(errors((await readForgeProject(of(plain, GEOMETRY))).diagnostics)).toEqual([FORGE_PROJECT_CODES.geometryUnnamed]);
  });

  it("refuses a base the layout does not have, reserved folders and unknown files, by name", async () => {
    const layoutText = await recordText({ kind: "blank", library: "MP2" });
    const entries: ProjectEntry[] = [
      { path: FORGE_PROJECT_FILE, bytes: utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "map" })) },
      { path: FORGE_PROJECT_LAYOUT, bytes: utf8(layoutText) },
      { path: "rules/match.json", bytes: utf8("{}") },
      { path: "notes.txt", bytes: utf8("hi") },
    ];
    expect(errors((await readForgeProject(entries)).diagnostics).sort()).toEqual(
      [FORGE_PROJECT_CODES.baseMismatch, FORGE_PROJECT_CODES.memberUnknown, FORGE_PROJECT_CODES.memberUnsupported].sort());
  });

  it("refuses a project with no manifest or no layout", async () => {
    expect(errors((await readForgeProject([])).diagnostics).sort()).toEqual([FORGE_PROJECT_CODES.layoutInvalid, FORGE_PROJECT_CODES.manifestInvalid].sort());
  });
});

describe("the Forge project's own props (phase 3)", () => {
  const def = (assetId: string, visual = `props/${assetId}.glb`): Uint8Array => utf8(JSON.stringify({
    schema: "s2u.creator/asset-definition", version: 1, assetId, kind: "prop", units: "metre", up: "+Y", transformsBaked: true,
    visual: { member: visual }, boundsMetres: { min: [0, 0, 0], max: [1, 1, 1] }, collision: { intent: "none" },
  }));
  const placing = async (ids: readonly string[]): Promise<string> => {
    const pieces = ids.map((id) => { const content = projectContentRef(id); return { asset: contentAssetKey(content), content, m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }; });
    return JSON.stringify(recordOfLayout(parseLayout(JSON.stringify({ forge: 1, base: { kind: "blank", library: "MP2" }, pieces, spawns: [], name: "Yard" })), "Yard"));
  };

  it("names a project prop by the reserved reference, which no installed pack has", () => {
    const ref = projectContentRef("crate");
    expect(isProjectPackRef(ref.pack)).toBe(true);
    expect(ref.pack.hash).toBe("0".repeat(64));
  });

  it("writes and reads a project's props: the definitions by id, every file of props/ kept", async () => {
    const layoutText = await placing(["crate"]);
    const props = [{ path: "props/crate.json", bytes: def("crate") }, { path: "props/crate.glb", bytes: new Uint8Array(8) }];
    const written = await forgeProjectEntries({ name: "Yard", layoutText, geometry: null, props });
    if (!written.ok) throw new Error(JSON.stringify(written.diagnostics));
    expect(written.entries.map((e) => e.path)).toEqual([FORGE_PROJECT_FILE, FORGE_PROJECT_LAYOUT, "props/crate.glb", "props/crate.json"]);
    const read = await readForgeProject(written.entries);
    expect(read.diagnostics).toEqual([]);
    expect(read.ok && read.project.propIds).toEqual(["crate"]);
    expect(read.ok && read.project.props.map((p) => p.path)).toEqual(["props/crate.glb", "props/crate.json"]);
  });

  it("keeps the editor's own files (editor/), which no build reads, and refuses a path there it does not name", async () => {
    // The Forge's owner (crispy, OT.R112), 2026-12-17: a prop's collision shapes' settings kept in the project, never its pack ("Build the shapes").
    const layoutText = await placing(["crate"]);
    const props = [{ path: "props/crate.json", bytes: def("crate") }, { path: "props/crate.glb", bytes: new Uint8Array(8) },
      { path: "editor/shapes/crate.json", bytes: utf8("[null]") }];
    const written = await forgeProjectEntries({ name: "Yard", layoutText, geometry: null, props });
    if (!written.ok) throw new Error(JSON.stringify(written.diagnostics));
    expect(written.entries.map((e) => e.path)).toContain("editor/shapes/crate.json");
    const read = await readForgeProject(written.entries);
    expect(read.diagnostics).toEqual([]);
    expect(read.ok && read.project.editor.map((p) => p.path)).toEqual(["editor/shapes/crate.json"]);
    expect(read.ok && read.project.props.map((p) => p.path)).toEqual(["props/crate.glb", "props/crate.json"]);
    const odd = await readForgeProject([...written.entries, { path: "editor/a/b/c.json", bytes: utf8("{}") }]);
    expect(errors(odd.diagnostics)).toEqual([FORGE_PROJECT_CODES.memberUnknown]);
  });

  it("refuses a definition naming a model the project lacks, one not its file's name, and a sub-folder", async () => {
    const entries: ProjectEntry[] = [
      { path: FORGE_PROJECT_FILE, bytes: utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" })) },
      { path: FORGE_PROJECT_LAYOUT, bytes: utf8(await placing([])) },
      { path: "props/a.json", bytes: def("a", "props/gone.glb") },
      { path: "props/b.json", bytes: def("not-b") },
      { path: "props/b.glb", bytes: new Uint8Array(8) },
      { path: "props/kit/c.glb", bytes: new Uint8Array(8) },
    ];
    const read = await readForgeProject(entries);
    expect(errors(read.diagnostics)).toEqual([FORGE_PROJECT_CODES.assetInvalid, FORGE_PROJECT_CODES.assetInvalid, FORGE_PROJECT_CODES.assetInvalid]);
  });

  it("warns of a placed project prop with no definition, and a file no definition names, and still opens", async () => {
    const entries: ProjectEntry[] = [
      { path: FORGE_PROJECT_FILE, bytes: utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" })) },
      { path: FORGE_PROJECT_LAYOUT, bytes: utf8(await placing(["gone"])) },
      { path: "props/spare.glb", bytes: new Uint8Array(8) },
    ];
    const read = await readForgeProject(entries);
    expect(read.ok).toBe(true);
    expect(read.diagnostics.map((d) => [d.severity, d.code])).toEqual([["warning", FORGE_PROJECT_CODES.assetUnused], ["warning", FORGE_PROJECT_CODES.assetMissing]]);
  });
});

describe("the Forge project's own images and sounds (phase 3)", () => {
  it("reads textures/ and sounds/ by name, and refuses a file of another kind or a sub-folder", async () => {
    const base = [
      { path: FORGE_PROJECT_FILE, bytes: utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" })) },
      { path: FORGE_PROJECT_LAYOUT, bytes: utf8(await recordText({ kind: "blank", library: "MP2" })) },
    ];
    const good = await readForgeProject([...base, { path: "textures/brick.png", bytes: new Uint8Array(8) }, { path: "sounds/tone.wav", bytes: new Uint8Array(8) }]);
    expect(good.diagnostics).toEqual([]);
    expect(good.ok && good.project.textures.map((t) => t.path)).toEqual(["textures/brick.png"]);
    expect(good.ok && good.project.sounds.map((t) => t.path)).toEqual(["sounds/tone.wav"]);
    const bad = await readForgeProject([...base, { path: "textures/notes.txt", bytes: new Uint8Array(1) }, { path: "sounds/kit/tone.wav", bytes: new Uint8Array(1) }]);
    expect(errors(bad.diagnostics)).toEqual([FORGE_PROJECT_CODES.assetInvalid, FORGE_PROJECT_CODES.assetInvalid]);
  });

  // The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we import must save as a .forgeasset file": a texture is
  // `textures/<name>.forgeasset`; an image of an older project is still read, so the editor can convert it on open.
  it("reads a texture or a sound saved as its .forgeasset, and an older project's loose image or sound", async () => {
    const base = [
      { path: FORGE_PROJECT_FILE, bytes: utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" })) },
      { path: FORGE_PROJECT_LAYOUT, bytes: utf8(await recordText({ kind: "blank", library: "MP2" })) },
    ];
    const good = await readForgeProject([...base, { path: "textures/brick.jpg.forgeasset", bytes: new Uint8Array(8) }, { path: "textures/old.png", bytes: new Uint8Array(8) }]);
    expect(good.diagnostics).toEqual([]);
    expect(good.ok && good.project.textures.map((t) => t.path)).toEqual(["textures/brick.jpg.forgeasset", "textures/old.png"]);
    expect(PROJECT_TEXTURE_FILE.exec("textures/brick.jpg.forgeasset")?.[1]).toBe("brick.jpg");
    expect(PROJECT_TEXTURE_FILE.test("textures/brick.jpg")).toBe(false);
    expect(PROJECT_TEXTURE_LEGACY_FILE.exec("textures/brick.jpg")?.[1]).toBe("brick.jpg");
    const sounds = await readForgeProject([...base, { path: "sounds/tone.wav.forgeasset", bytes: new Uint8Array(8) }, { path: "sounds/old.ogg", bytes: new Uint8Array(8) }]);
    expect(sounds.diagnostics).toEqual([]);
    expect(sounds.ok && sounds.project.sounds.map((t) => t.path)).toEqual(["sounds/old.ogg", "sounds/tone.wav.forgeasset"]);
    expect(PROJECT_SOUND_FILE.exec("sounds/tone.wav.forgeasset")?.[1]).toBe("tone.wav");
    expect(PROJECT_SOUND_FILE.test("sounds/tone.wav")).toBe(false);
    expect(PROJECT_SOUND_LEGACY_FILE.exec("sounds/tone.wav")?.[1]).toBe("tone.wav");
    const bad = await readForgeProject([...base, { path: "textures/brick.gif.forgeasset/x", bytes: new Uint8Array(1) }]);
    expect(errors(bad.diagnostics)).toEqual([FORGE_PROJECT_CODES.assetInvalid]);
  });

  it("reads a prop saved as props/<id>.forgeasset and a geometry model as its .glb.forgeasset, and refuses a prop file holding no prop", async () => {
    const base = [
      { path: FORGE_PROJECT_FILE, bytes: utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" })) },
      { path: FORGE_PROJECT_LAYOUT, bytes: utf8(await recordText({ kind: "blank", library: "MP2" })) },
    ];
    const definition = { schema: FORGE_PROJECT_ASSET_SCHEMA, version: FORGE_PROJECT_ASSET_VERSION, assetId: "crate", kind: "prop", visual: { member: "props/crate.glb" } };
    const prop = await writeForgeAsset({ kind: "prop", name: "crate", data: { definition }, blobs: [{ name: "glb", type: "model/gltf-binary", bytes: new Uint8Array(8) }] });
    const model = await writeForgeAsset({ kind: "geometry-model", name: "bunker.glb", blobs: [{ name: "glb", type: "model/gltf-binary", bytes: new Uint8Array(8) }] });
    const good = await readForgeProject([...base, { path: "props/crate.forgeasset", bytes: prop }, { path: "geometry/models/bunker.forgeasset", bytes: model }]);
    expect(good.diagnostics).toEqual([]);
    expect(good.ok && good.project.propIds).toEqual(["crate"]);
    expect(good.ok && good.project.geometryModels.map((t) => t.path)).toEqual(["geometry/models/bunker.forgeasset"]);
    expect(PROJECT_PROP_FILE.exec("props/crate.forgeasset")?.[1]).toBe("crate");
    expect(PROJECT_GEOMETRY_MODEL_FILE.test("geometry/models/bunker.forgeasset")).toBe(true);
    // An older one's name, its extension before .forgeasset, still read (the editor renames it on open).
    expect(PROJECT_GEOMETRY_MODEL_FILE.test("geometry/models/bunker.glb.forgeasset")).toBe(true);
    expect(projectAssetStem("bunker.glb")).toBe("bunker");
    expect(projectAssetStem("hazard_stripes_128.png")).toBe("hazard_stripes_128");
    expect(projectAssetStem("a.b.wav")).toBe("a.b");
    expect(projectAssetStem("noext")).toBe("noext");
    const bad = await readForgeProject([...base, { path: "props/crate.forgeasset", bytes: model }]);
    expect(errors(bad.diagnostics)).toEqual([FORGE_PROJECT_CODES.assetInvalid]);
  });

  it("reads geometry/models/ .glb files by name, and refuses another kind or a sub-folder", async () => {
    const base = [
      { path: FORGE_PROJECT_FILE, bytes: utf8(JSON.stringify({ schema: "s2u.creator/forge-project", version: 1, name: "Yard", base: "blank" })) },
      { path: FORGE_PROJECT_LAYOUT, bytes: utf8(await recordText({ kind: "blank", library: "MP2" })) },
    ];
    const good = await readForgeProject([...base, { path: "geometry/models/bunker.glb", bytes: new Uint8Array(8) }]);
    expect(good.diagnostics).toEqual([]);
    expect(good.ok && good.project.geometryModels.map((t) => t.path)).toEqual(["geometry/models/bunker.glb"]);
    const bad = await readForgeProject([...base, { path: "geometry/models/bunker.obj", bytes: new Uint8Array(1) }, { path: "geometry/models/kit/a.glb", bytes: new Uint8Array(1) }]);
    expect(errors(bad.diagnostics)).toEqual([FORGE_PROJECT_CODES.assetInvalid, FORGE_PROJECT_CODES.assetInvalid]);
  });

  it('keeps an optional project id in project.json, and refuses one of another shape', async () => {
    const layoutText = await recordText({ kind: 'blank', library: 'MP2' });
    const id = '3f2c9a1e-7b4d-4e8a-9c1f-2a6b8d0e4f17';
    const written = await forgeProjectEntries({ name: 'Yard', layoutText, geometry: null, id });
    if (!written.ok) throw new Error(JSON.stringify(written.diagnostics));
    const read = await readForgeProject(written.entries);
    expect(read.ok && read.project.manifest.id).toBe(id);
    // None given: none written, and the file still reads.
    const plain = await forgeProjectEntries({ name: 'Yard', layoutText, geometry: null });
    if (!plain.ok) throw new Error(JSON.stringify(plain.diagnostics));
    const readPlain = await readForgeProject(plain.entries);
    expect(readPlain.ok && readPlain.project.manifest.id).toBeUndefined();
    // An id of another shape: refused as the manifest's.
    const bad = plain.entries.map((e) => e.path === 'project.json'
      ? { ...e, bytes: new TextEncoder().encode(JSON.stringify({ ...JSON.parse(new TextDecoder().decode(e.bytes)), id: 'no spaces here!' })) } : e);
    const readBad = await readForgeProject(bad);
    expect(readBad.ok).toBe(false);
  });
});

