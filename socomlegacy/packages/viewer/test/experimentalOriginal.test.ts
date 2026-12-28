import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {setBodyMerge} from '../src/bodyMerge';
// P-1b: the merge is on by default; the pinned base's body shaders are the per-piece (switch-off) path's, which this guards
beforeAll(()=>{setBodyMerge(false);});
afterAll(()=>{setBodyMerge(true);});
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {Material} from 'three';
import {graphicMeshes,graphicShader} from './experimentalShaderFixture';
import {updateExperimentalAssets} from '../src/experimentalAssets';
import {EXPERIMENTAL_DEFAULTS} from '../src/experimentalGraphics';

// Captured from unmodified world.ts/bodyView.ts/rigShading.ts at the recorded base, with this synthetic fixture.
// Both stages, both backends, same installed three.js. No renderer/device or original game assets are loaded.
const original=JSON.parse(readFileSync(new URL('./experimentalOriginal.json',import.meta.url),'utf8')) as {sourceCommit:string;hashes:Record<string,string>};
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
describe('ordinary shader source equals the base apart from generated buffer identifiers',()=>{
  beforeEach(()=>updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:false}));
  for(const backend of ['GLSL','WGSL'] as const)it(backend,()=>{
    const v=graphicMeshes();
    const materials=Object.values(v.meshes).map(m=>m.material as Material);
    const nodes=materials.map(m=>(m as Material & {colorNode:unknown}).colorNode);
    const checkOriginal=()=>{for(const [name,m] of Object.entries(v.meshes))expect(hash(graphicShader(m,backend)),name+' @ '+original.sourceCommit).toBe(original.hashes[backend+'/'+name]);};
    try{
      checkOriginal();
      updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:true,textureBias:true,detailAdjust:true,characterLight:true});
      for(const [name,m] of Object.entries(v.meshes))expect(hash(graphicShader(m,backend)),name).not.toBe(original.hashes[backend+'/'+name]);
      const versions=materials.map(m=>m.version);
      updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:true,textureBias:true,detailAdjust:true,characterLight:true,mipBias:-2,detailStrength:2,characterAmbient:0.4});
      expect(materials.map(m=>m.version)).toEqual(versions); // slider motion updates uniforms, not material graphs
      updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:false});
      checkOriginal();
      expect(Object.values(v.meshes).map(m=>m.material)).toEqual(materials);
      expect(materials.map(m=>(m as Material & {colorNode:unknown}).colorNode)).toEqual(nodes);
    }finally{v.dispose();updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:false});}
    const disposedVersions=materials.map(m=>m.version);
    updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:true,textureBias:true,detailAdjust:true,characterLight:true});
    expect(materials.map(m=>m.version)).toEqual(disposedVersions); // disposed views unsubscribed
    updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:false});
  });
});

/**
 * J46 (2), the merged-path twin. With the merge on (the page's default since P-1b) the textured body piece is drawn by the
 * merged material, whose shader differs from the base's by design: it picks the piece's texture by its `texSlot` lane
 * (`./bodyView` `mergedDraw`: a `select` over the run's textures) where the base samples one `map`. That source is pinned
 * here by its own hashes. The picture does not change: with antialias off the merged and per-piece frames are
 * byte-identical (the P-1b landing record's gate files, J44 (c)).
 */
const MERGED_HASHES: Record<'GLSL' | 'WGSL', string> = { GLSL: '2bafccaae46e613f0c325018994972030ce36678c72598767f30ca45a579adf0', WGSL: 'bdd66312bac17185789e54daf70549debe54232bf067611ba4a425f70c9a9d94' }; // re-pinned for BODY-SHADE's rigShade uniform
describe("the merged body material's shader source is pinned by its own hash",()=>{
  beforeAll(()=>{setBodyMerge(true);});
  afterAll(()=>{setBodyMerge(false);});
  beforeEach(()=>updateExperimentalAssets({...EXPERIMENTAL_DEFAULTS,enabled:false}));
  for(const backend of ['GLSL','WGSL'] as const)it(backend,()=>{
    const v=graphicMeshes();
    try{
      const textured=v.meshes['bodyTextured']!;
      expect(textured.name).toMatch(/merged/);
      expect(hash(graphicShader(textured,backend))).not.toBe(original.hashes[backend+'/bodyTextured']);
      expect(hash(graphicShader(textured,backend))).toBe(MERGED_HASHES[backend]);
    }finally{v.dispose();}
  });
});
