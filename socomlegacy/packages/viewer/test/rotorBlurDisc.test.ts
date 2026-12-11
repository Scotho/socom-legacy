import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseTextureRecord, PSM } from '@s2u/gs';
import { decodeEffectProgram, parseAnimSets, parseSceneGraph, type EffectProgram, type SceneNode, type ZAnimAnimation } from '@s2u/scene';
import { LIBRARY_JOIN_HELD_OUT_PLACEHOLDER, loadMap, type LoadedMap } from '../src/loadMap';
import { textureLibrary } from '../src/mapTextures';
import { drawState, materialSpec } from '../src/materialSpec';

/**
 * LATER 1238 ROTOR-BLADES-BLUR, research 237 s8 (reading, pending review): the binding review of 1d6edcabe5, finding 2 --
 * the section's readings pinned through the repository's readers, each claim beside the assertion that holds it: the
 * rotor nodes' flag bits (0x800000, 0x400) and visual words, M62's drug plane's switch (bit 31, commands 17, 25 and 21),
 * MP52's, MP53's and MP82's rotor states at the opening (`chopper_blades`), and the blurs' textures, vertex alpha and the
 * material the port gives them. Dev-disc tier: `SOCOM_DISC`, skipped without it.
 */
const DISC = process.env.SOCOM_DISC && existsSync(resolve(process.env.SOCOM_DISC, 'RUN/M62.ZDB')) ? process.env.SOCOM_DISC : null;

const zdb = (stem: string): { bytes: Uint8Array; toc: ReturnType<typeof parseZdb> } => {
  const bytes = new Uint8Array(readFileSync(resolve(DISC!, `RUN/${stem}.ZDB`)));
  return { bytes, toc: parseZdb(bytes) };
};
const graph = (stem: string, member: string): SceneNode[] => {
  const { bytes, toc } = zdb(stem);
  return parseSceneGraph(Zar.parse(zdbMember(bytes, toc, member)));
};
const find = (nodes: SceneNode[], name: string): SceneNode => {
  const walk = (list: SceneNode[]): SceneNode | null => {
    for (const n of list) { if (n.name === name) return n; const c = walk(n.children); if (c) return c; }
    return null;
  };
  const hit = walk(nodes);
  if (!hit) throw new Error(`no node ${name}`);
  return hit;
};
const anims = (stem: string): ZAnimAnimation[] => {
  const { bytes, toc } = zdb(stem);
  return parseAnimSets(Zar.parse(zdbMember(bytes, toc, 'MZANIM.ZAR'))).sets.flatMap((s) => s.anims);
};
const anim = (list: ZAnimAnimation[], name: string): { raw: ZAnimAnimation; program: EffectProgram } => {
  const raw = list.find((a) => a.name === name);
  if (!raw) throw new Error(`no animation ${name}`);
  return { raw, program: decodeEffectProgram(raw) };
};
/** Every op of a program, as `<op> <node name>` with what the claim reads off it. */
const opsOf = (p: EffectProgram): string[] => p.sequences.flatMap((s) => s.ops.flatMap((o): string[] => {
  const n = (i: number): string => p.nodes[i] ?? `#${i}`;
  if (o.op === 'active') return [`active ${n(o.node)} ${o.on ? 'on' : 'off'}`];
  if (o.op === 'opacity') return [`opacity ${n(o.node)} ${o.from}->${o.to} rate ${o.rate} over ${o.seconds}`];
  if (o.op === 'motion') {
    const w = o.motion.angular?.w ?? [0, 0, 0];
    return [`motion ${n(o.motion.node)} flags ${o.motion.flags} lifetime ${o.motion.lifetime} w ${w.map((v) => +v.toFixed(3)).join(',')}`];
  }
  return [];
}));
const off = (a: ZAnimAnimation): string[] => a.nodeRefs.filter((r) => r.init.deactivate).map((r) => r.name);

describe.skipIf(!DISC)(`research 237 s8, the rotor nodes' readings pinned${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  it('the flag bits: 0x800000 structural, 0x400 on the Pave Hawk\'s and the drug plane\'s and absent from the AH-6\'s; no rotor visual in the alpha pass by bit 0', () => {
    const ah6 = graph('M62', 'AH6_GEO.ZED'), pave = graph('MP11', 'PAVE_GEO.ZED'), m62 = graph('M62', 'M62_GEO.ZED');
    const word = (nodes: SceneNode[], name: string): number => find(nodes, name).flags >>> 0;
    // The AH-6: blades hold their blur as a child; the blurs 0x80040051; 0x800000 on the root, turret, gun, the blades.
    expect(find(ah6, 'mainrotor').children.map((c) => c.name), 'ah6 mainrotor holds mr_blur').toContain('mr_blur');
    expect(find(ah6, 'tailrotor').children.map((c) => c.name), 'ah6 tailrotor holds tr_blur').toContain('tr_blur');
    expect(['mr_blur', 'tr_blur'].map((n) => word(ah6, n))).toEqual([0x80040051, 0x80040051]);
    for (const n of ['ah6', 'turret', 'gun', 'mainrotor', 'tailrotor']) expect(word(ah6, n) & 0x800000, `ah6 ${n}: 0x800000`).toBe(0x800000);
    const afb: string[] = [];
    const walk = (list: SceneNode[]): void => { for (const n of list) { if (/^afbvol/i.test(n.name)) afb.push(n.name); walk(n.children); } };
    walk(ah6);
    expect(afb.length).toBeGreaterThan(0);
    for (const n of afb) expect(word(ah6, n) & 0x800000, `ah6 ${n}: 0x800000`).toBe(0x800000);
    for (const n of ['ah6', 'mainrotor', 'tailrotor', 'mr_blur', 'tr_blur']) expect(word(ah6, n) & 0x400, `ah6 ${n}: 0x400 absent`).toBe(0);
    // The Pave Hawk: four siblings under `rot`, still 0x80040051, spinning 0x80040451; 0x800000 on the root and `rot` only.
    expect(find(pave, 'rot').children.map((c) => c.name).filter((n) => /rotor/.test(n)).sort())
      .toEqual(['mainrotor', 'mainrotorstill', 'tailrotor', 'tailrotorstill']);
    expect(['mainrotorstill', 'tailrotorstill', 'mainrotor', 'tailrotor'].map((n) => word(pave, n)))
      .toEqual([0x80040051, 0x80040051, 0x80040451, 0x80040451]);
    for (const n of ['pavehawk', 'rot']) expect(word(pave, n) & 0x800000, `pavehawk ${n}: 0x800000`).toBe(0x800000);
    expect(word(pave, 'pavehawk') & 0x400, 'pavehawk root: 0x400').toBe(0x400);
    // The drug plane (M62's own graph): each prop holds its blur as a child; the props 0x80840051, the blurs 0x80040451.
    expect(find(m62, 'left_prop').children.map((c) => c.name)).toContain('lpblur');
    expect(find(m62, 'right_prop').children.map((c) => c.name)).toContain('rpblur');
    expect(['left_prop', 'right_prop', 'lpblur', 'rpblur'].map((n) => word(m62, n))).toEqual([0x80840051, 0x80840051, 0x80040451, 0x80040451]);
    // 0x400 on the model's root (0x80800451) and on its instance node `worldmodel/drugplane/brazil_islander` (0x80801451); the
    // placing node `drugplane` above it (0x80801851) has it clear.
    const root = m62.find((m) => m.name === 'brazil_islander')!;
    const placing = find(m62, 'drugplane'), instance = placing.children.find((c) => c.modelName === 'brazil_islander')!;
    expect([root.flags >>> 0, instance.flags >>> 0, placing.flags >>> 0]).toEqual([0x80800451, 0x80801451, 0x80801851]);
    // The visuals' first `vparams` word: bit 0 clear on every rotor visual (none in the engine's alpha pass by its flag).
    const vis = (nodes: SceneNode[], names: string[]): number[] => names.flatMap((n) => find(nodes, n).visualParams.map((v) => v >>> 0));
    expect(vis(ah6, ['mr_blur', 'tr_blur'])).toEqual([0x9c0f2, 0x9c0f2]);
    expect([...new Set(vis(pave, ['mainrotorstill', 'tailrotorstill', 'mainrotor', 'tailrotor']))].sort()).toEqual([0x9c0f2, 0x9c0fa]);
    expect(vis(m62, ['lpblur', 'rpblur'])).toEqual([0x9c000, 0x9c000]);
    const every = [...vis(ah6, ['mainrotor', 'tailrotor', 'mr_blur', 'tr_blur']), ...vis(pave, ['mainrotorstill', 'tailrotorstill', 'mainrotor', 'tailrotor']),
      ...vis(m62, ['left_prop', 'right_prop', 'lpblur', 'rpblur'])];
    expect(every.filter((v) => (v & 1) !== 0)).toEqual([]);
  }, 120_000);

  it('M62\'s drug plane: set_drugplane starts both blurs off; drugplane_engines turns each on and fades it 0 -> 1 over 4 s while its prop spins up', () => {
    const list = anims('M62');
    const set = anim(list, 'set_drugplane'), engines = anim(list, 'drugplane_engines');
    expect(set.raw.params.flags & 0xff).toBe(0x21);                               // an autostart
    expect(off(set.raw)).toEqual(['plane_destroyed', 'plane_di_destroy', 'rpblur', 'lpblur']);   // the wreck's and the two blurs
    expect([11, 12].map((i) => set.raw.nodeRefs[i]!.name)).toEqual(['rpblur', 'lpblur']);
    expect(engines.raw.params.flags & 0xff).toBe(0x22);
    const ops = opsOf(engines.program);
    for (const blur of ['lpblur', 'rpblur']) {
      expect(ops, `${blur} on`).toContain(`active ${blur} on`);
      expect(ops, `${blur} faded in`).toContain(`opacity ${blur} 0->1 rate 0.25 over 4`);
    }
    for (const prop of ['left_prop', 'right_prop']) {
      const spins = ops.filter((o) => o.startsWith(`motion ${prop} `));
      expect(spins.some((o) => / flags 257 lifetime 4 /.test(o)), `${prop} spun up: ${spins.join('; ')}`).toBe(true);
      expect(spins.some((o) => / flags 256 /.test(o) && /w .*15\.935/.test(o)), `${prop} on at 15.935: ${spins.join('; ')}`).toBe(true);
    }
  }, 120_000);

  it.each(['MP52', 'MP53', 'MP82'])('%s: chopper_blades starts chopper1 and the still pair off, spins the pair at 57.596 and turns chopper1 on', (stem) => {
    const blades = anim(anims(stem), 'chopper_blades');
    expect(blades.raw.params.flags & 0xff).toBe(0x22);
    expect(off(blades.raw).sort()).toEqual(['chopper1', 'mainrotorstill', 'tailrotorstill']);
    const ops = opsOf(blades.program);
    expect(ops.filter((o) => o.startsWith('active '))).toEqual(['active chopper1 on']);   // no reference turns a still node back on
    expect(ops.filter((o) => o.startsWith('opacity '))).toEqual([]);
    const spin = ops.filter((o) => o.startsWith('motion '));
    expect(spin.map((o) => o.split(' ')[1])).toEqual(['mainrotor', 'tailrotor']);
    for (const o of spin) {
      expect(o, o).toMatch(/ flags 256 lifetime 1 /);
      expect(o.split(' w ')[1]!.split(',').map(Number).filter((v) => v !== 0).map(Math.abs), o).toEqual([57.596]);
    }
  }, 120_000);
});

/**
 * The blurs' table (237 s8, "The blur meshes' textures"). M62's AH-6 is held out of the draw
 * (`LIBRARY_JOIN_HELD_OUT_PLACEHOLDER`), so this file lifts the hold-out for its own load -- the section's probe, made a
 * test -- and puts it back after; the module is this file's own (vitest isolates each file), and the hold-out itself is
 * pinned by `libraryModelJoin.test.ts`.
 */
describe.skipIf(!DISC)(`research 237 s8, the blurs' textures and material pinned${DISC ? '' : ' (no SOCOM_DISC: skipped)'}`, () => {
  const held = LIBRARY_JOIN_HELD_OUT_PLACEHOLDER as { map: string; model: string }[];
  let saved: { map: string; model: string }[] = [];
  beforeAll(() => { saved = held.splice(0); });
  afterAll(() => { held.push(...saved); });

  const partsAt = (map: LoadedMap, model: string, tail: string): LoadedMap['props'][number]['parts'] => {
    const groups = map.props.filter((p) => p.modelName === model && (p.paths ?? []).some((path) => path.endsWith(`/${tail}`)));
    expect(groups.length, `${model} ${tail}: a drawn group`).toBeGreaterThan(0);
    return groups.flatMap((g) => g.parts);
  };
  const solid = (map: LoadedMap, name: string): boolean => {
    const t = map.textures[name]!;
    for (let i = 3; i < t.data.length; i += 4) if (t.data[i] !== 255) return false;
    return true;
  };
  const record = (stem: string, name: string) => {
    const { bytes, toc } = zdb(stem);
    const lib = textureLibrary(bytes, toc, stem, { add: () => {} })!;
    const hit = lib.keys.get(name)!;
    const rec = parseTextureRecord(hit.key.name, hit.zar.data(hit.zar.child(hit.key, 'texdat')!));
    return { rec, library: hit.library, palette: lib.palettes.get(rec.tex0!.cbp)! };
  };
  const spec = (map: LoadedMap, part: LoadedMap['props'][number]['parts'][number]) =>
    materialSpec(map.textureFlags[part.textureName!], part.fog, true, part.cull, undefined, part.vertexAlpha === true);

  it('M62\'s AH-6 blurs: alphagrad8x8.tif, one opaque white entry on unit vertex alpha -- the port draws an opaque disc', async () => {
    const map = await loadMap(new FsAssetSource(DISC!), 'RUN/M62.ZDB');
    const main = partsAt(map, 'ah6', 'mr_blur'), tail = partsAt(map, 'ah6', 'tr_blur');
    expect([main.length, tail.length]).toEqual([7, 3]);
    const all = [...main, ...tail];
    expect([...new Set(all.map((p) => p.textureName))]).toEqual(['alphagrad8x8.tif']);
    const { rec, library, palette } = record('M62', 'alphagrad8x8.tif');
    expect([library, rec.width, rec.height, rec.tex0!.psm, rec.tex0!.tcc, rec.transparent, rec.transp1bit])
      .toEqual(['ALPH', 8, 8, PSM.T8, 1, false, false]);
    expect([...new Set(rec.pixels)]).toEqual([0]);                                  // all 64 texels index 0
    expect([rec.tex0!.cbp, palette.format, [...palette.rgba.subarray(0, 4)]]).toEqual([99, 0, [255, 255, 255, 255]]);   // texpal_99, CT32, white at full (0x80 rescaled)
    expect(rec.gs?.blend).toBe('source');
    expect(rec.gs?.alphaTest).toBeNull();
    expect(solid(map, 'alphagrad8x8.tif')).toBe(true);
    expect(record('MP11', 'alphagrad8x8.tif').rec.tex0!.cbp, 'MP11 resolves it to texpal_273').toBe(273);
    const channels = [...new Set(all.flatMap((p) => Array.from(p.colors).flatMap((v, i) => (i % 4 < 3 ? [+v.toFixed(3)] : []))))].sort();
    expect(channels, 'the blurs\' vertex colour channels').toEqual([0.195, 0.203, 0.25, 0.281, 0.328, 0.406]);
    for (const p of all) {
      expect(p.colors.filter((_, i) => i % 4 === 3).every((a) => a === 1), 'vertex alpha 1').toBe(true);
      expect(p.vertexAlpha === true).toBe(false);
      const s = spec(map, p);
      expect([s.blend, s.alphaTest]).toEqual(['none', 0]);
      expect(drawState(s, false)).toEqual({ transparent: false, depthWrite: true, factors: null });
      expect(drawState(s, true)).toEqual({ transparent: false, depthWrite: true, factors: null });
    }
  }, 300_000);

  it('MP11\'s Pave Hawk spinning rotors: ah6chrome.tif at full alpha, a vertex ramp below 1 -- the port blends by source alpha', async () => {
    const map = await loadMap(new FsAssetSource(DISC!), 'RUN/MP11.ZDB');
    const main = partsAt(map, 'pavehawk', 'rot/mainrotor'), tail = partsAt(map, 'pavehawk', 'rot/tailrotor');
    expect([main.length, tail.length]).toEqual([7, 2]);
    expect([...new Set([...main, ...tail].map((p) => p.textureName))]).toEqual(['ah6chrome.tif']);
    const { rec, library, palette } = record('MP11', 'ah6chrome.tif');
    expect([library, rec.width, rec.height, rec.tex0!.psm, rec.tex0!.cbp, palette.format]).toEqual(['PAVE', 32, 32, PSM.T8, 99, 2]);
    expect(solid(map, 'ah6chrome.tif')).toBe(true);
    const minAlpha = (p: LoadedMap['props'][number]['parts'][number]): number => Math.min(...p.colors.filter((_, i) => i % 4 === 3));
    expect(main.filter((p) => minAlpha(p) < 1).length).toBe(5);
    expect(tail.filter((p) => minAlpha(p) < 1).length).toBe(1);
    const topBelow = (list: typeof main): number => +Math.max(...list.flatMap((p) => Array.from(p.colors).filter((v, i) => i % 4 === 3 && v < 1))).toFixed(3);
    expect([topBelow(main), topBelow(tail)], 'the ramps\' highest alpha below 1, main and tail').toEqual([0.938, 0.586]);
    for (const p of [...main, ...tail].filter((q) => minAlpha(q) < 1)) {
      expect(minAlpha(p)).toBe(0);
      const s = spec(map, p);
      expect([s.blend, s.alphaTest]).toEqual(['source', 0]);
      expect(drawState(s, false).transparent).toBe(true);
      expect(drawState(s, true)).toMatchObject({ transparent: false, depthWrite: true });
    }
  }, 300_000);

  it('M62\'s drug plane blurs: islander_skin.tif at full alpha, a vertex ramp from 0 -- drawn as the Pave Hawk\'s', async () => {
    const map = await loadMap(new FsAssetSource(DISC!), 'RUN/M62.ZDB');
    const blurs = map.props.filter((p) => (p.paths ?? []).some((path) => /\/(lpblur|rpblur)$/.test(path))).flatMap((g) => g.parts);
    expect(blurs.length).toBeGreaterThan(0);
    expect([...new Set(blurs.map((p) => p.textureName))]).toEqual(['islander_skin.tif']);
    const { rec, library, palette } = record('M62', 'islander_skin.tif');
    expect([library, rec.width, rec.height, rec.tex0!.psm, rec.tex0!.cbp, palette.format]).toEqual(['ZM62', 128, 128, PSM.T8, 131, 2]);
    expect(solid(map, 'islander_skin.tif')).toBe(true);
    const alphas = blurs.flatMap((p) => Array.from(p.colors).filter((_, i) => i % 4 === 3));
    expect([Math.min(...alphas), +Math.max(...alphas.filter((a) => a < 1)).toFixed(3)]).toEqual([0, 0.703]);
    const ramped = blurs.filter((q) => q.vertexAlpha === true);
    expect(ramped.length, 'a drug-plane blur part on the vertex-alpha path').toBeGreaterThan(0);
    for (const p of ramped) expect(spec(map, p).blend).toBe('source');
  }, 300_000);
});
