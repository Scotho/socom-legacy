import {ColorManagement,LinearFilter,LinearMipmapLinearFilter,LinearMipmapNearestFilter,NearestFilter,NearestMipmapLinearFilter,NearestMipmapNearestFilter,RepeatWrapping,SRGBTransfer,type DataTexture} from 'three';
import type {Rgba} from '@s2u/gs';
import {sha256} from './texturePack';
import {alphaUnscaled,blockChainGpuBytes,blockEligible,blockGpuBytes,blockImage,blocksOf,pageBlockSupport,type BcKind,type BlockDecision} from './hdPackBlocks';
import type {Ktx2Image} from './ktx2';
import {currentHdLayout,hdEntriesFor,type HdLayout} from './hdPackLayout';

/**
 * OT.R92 (plan 2026-10-31-hd-texture-pack-parity, HD.R1-R5): the HD pack kind -- a pack made for PCSX2, applied in the
 * test room's Experimental view to every texture made from a disc decode, transparency allowed. A browser adaptation
 * inside H135's exception; nothing here runs until a pack is set. Entries are keyed by the sha256 of the RGBA
 * `decodeTexture` returns (HD.R3), so one entry serves every site that draws that image and no name can bind another.
 * Budgets are experiment limits, not console values.
 */
export const HD_LIMITS = {entries:8192,sourceEdge:1024,outputEdge:8192,manifestBytes:8*1024*1024,entryBytes:256*1024*1024,
  totalBytes:8*1024*1024*1024,appliedBytes:1536*1024*1024,nameLength:64,methodLength:512,placements:64,layoutEntries:64} as const;
/** HD.R2's evidence tiers: A..C exact hashes, D..F image matches accepted at their margins. */
export const HD_TIERS = ['A','A2','B','C','D','E','F'] as const;
export type HdTier = typeof HD_TIERS[number];
/**
 * `ktx2` (WM-PACK-2, WM.R13; product track, a browser adaptation): a payload read by `ktx2.ts`, its BC blocks uploaded as
 * they are where `hdPackBlocks.ts` `blockEligible` allows. An older reader (v0.4.22) refuses a pack holding one, in words.
 */
export const HD_FORMATS = ['png','dds','ktx2'] as const;
export type HdFormat = typeof HD_FORMATS[number];
/** `[x, y, width, height]`, whole texels (or a pack image's pixels). */
export type HdRect=readonly [x:number,y:number,w:number,h:number];
/**
 * HD.R9: one rectangle of a placement -- `src` of the pack image drawn over `dst` of the target (its texels, the decode's
 * rows as stored), at a whole, square scale (`src` is `dst` times k on both axes).
 */
export interface HdPlacement {dst:HdRect;src:HdRect}
/**
 * How the pack file's PCSX2 name was reproduced from a part of the target (plan HD.R9, matching round 3): a window read at
 * an offset (`crop`), a clamped region (`region`), whole 16x16 blocks placed apart (`blocks`), a window of index 0
 * (`blockwindow`), a direct-colour patch (`ct`), the intact top half of an overlapped read (`vram-top`).
 */
export const HD_PLACEMENT_KINDS=['crop','region','blocks','blockwindow','ct','vram-top'] as const;
export type HdPlacementKind=typeof HD_PLACEMENT_KINDS[number];
/**
 * `width`/`height`: the decoded source; `outWidth`/`outHeight`/`bytes`/`sha256`: the decoded replacement's RGBA. An entry
 * with `placements` (HD.R9) replaces only those parts of its target; a key has at most one entry without (its whole
 * replacement) and any number with.
 */
export interface HdEntry {key:string;width:number;height:number;file:string;format:HdFormat;outWidth:number;outHeight:number;
  bytes:number;sha256:string;tier:HdTier;source:string;placements?:HdPlacement[];placementKind?:HdPlacementKind}
/**
 * `totalBytes`: the decoded size, the sum of each file's `bytes` once. `packedBytes` (LATER 742, optional; a browser
 * adaptation's readout, no game value): the payload files' bytes as written and served, the download's size beside the
 * decoded one; a manifest built before it (the 0.1.x packs) has none and loads as before.
 */
export interface HdManifest {format:'s2u-hd-texture-pack';version:1;localOnly:true;game:string;name:string;method:string;
  entries:HdEntry[];totalBytes:number;packedBytes?:number;
  /**
   * WM-32 (a browser adaptation, product track; mechanism only, the pack author's permission pending): a layout's
   * overlay -- whole entries, each for a base whole entry's key, applied in its place when the player's controller
   * labels are that layout's (`./hdPackLayout`). Its own files are outside `totalBytes`, so a reader that keeps only the
   * fields it knew (v0.4.24) still validates and loads the base (the PlayStation pack); `layoutBytes` is their sum,
   * each file once, required with `layouts`.
   */
  layouts?:{xbox?:HdEntry[]};layoutBytes?:number}
/** WM-32: the layouts a manifest may carry (`HdManifest.layouts`). */
export const HD_LAYOUT_NAMES=['xbox'] as const;
export class HdRefusal extends Error {constructor(readonly reason:string){super(reason);this.name='HdRefusal';}}
function need(ok:unknown,reason:string):asserts ok {if(!ok)throw new HdRefusal(reason);}
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const int=(v:unknown,min:number,max:number):v is number=>Number.isSafeInteger(v)&&(v as number)>=min&&(v as number)<=max;
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&/^[\x20-\x7e]+$/.test(v);

/** Every field checked; only the known fields kept. A file name is a fixed safe form, never a path. */
export function validateHdManifest(raw:unknown):HdManifest {
  const m=raw as Record<string,unknown>|null;
  need(m&&typeof m==='object'&&!Array.isArray(m),'not an object');
  need(m.format==='s2u-hd-texture-pack'&&m.version===1&&m.localOnly===true,'format is not s2u-hd-texture-pack version 1');
  need(typeof m.game==='string'&&/^[A-Z]{4}-\d{5}$/.test(m.game),'game is not a disc serial');
  need(text(m.name,HD_LIMITS.nameLength),'name is not printable');need(text(m.method,HD_LIMITS.methodLength),'method is not printable');
  need(Array.isArray(m.entries)&&m.entries.length>0&&m.entries.length<=HD_LIMITS.entries,`entries is not 1-${HD_LIMITS.entries}`);
  // One file may serve several keys (a pack file bound to more than one decoded image), declared alike each time.
  const keys=new Set<string>(),scope:EntryScope={sizes:new Map(),files:new Map()},entries:HdEntry[]=[];let total=0;
  for(const [i,x] of (m.entries as Record<string,unknown>[]).entries()){
    const r=checkEntry(x,`entry ${i+1}`,scope,(key,at,placed)=>{if(!placed){need(!keys.has(key),`${at}: duplicate key`);keys.add(key);}});
    if(r.newFile){total+=r.entry.bytes;need(total<=HD_LIMITS.totalBytes,'over the total byte bound');}
    entries.push(r.entry);
  }
  need(m.totalBytes===total,'totalBytes is not the sum over its files');
  // LATER 742: each payload as served may be up to 1 KiB over its entry (`installHdFromSource`'s bound), so the packed
  // total's bound is the decoded one's plus that per file.
  need(m.packedBytes===undefined||int(m.packedBytes,1,HD_LIMITS.totalBytes+1024*HD_LIMITS.entries),'packedBytes is not a byte count within the pack\'s bound');
  // WM-32 (a browser adaptation, product track; mechanism only, the pack author's permission pending): the layout
  // overlays -- each entry a base whole key's other whole replacement, checked as a base entry is, its files declared
  // alike with the base's where they share one, its own files outside `totalBytes` and summed in `layoutBytes`.
  let layouts:HdManifest['layouts'],layoutTotal=0;
  if(m.layouts!==undefined){
    const l=m.layouts as Record<string,unknown>|null;
    need(l&&typeof l==='object'&&!Array.isArray(l),'layouts is not an object');
    for(const name of Object.keys(l))need((HD_LAYOUT_NAMES as readonly string[]).includes(name),`layouts: unknown layout ${name}`);
    layouts={};
    for(const name of HD_LAYOUT_NAMES){
      const list=l[name];if(list===undefined)continue;
      need(Array.isArray(list)&&list.length<=HD_LIMITS.layoutEntries,`layouts.${name} is not at most ${HD_LIMITS.layoutEntries} entries`);
      const seen=new Set<string>(),out:HdEntry[]=[];
      for(const [i,x] of (list as Record<string,unknown>[]).entries()){
        const r=checkEntry(x,`layouts.${name} entry ${i+1}`,scope,(key,at,placed)=>{
          need(!placed,`${at}: a layout entry is whole only (no placements)`);
          need(keys.has(key),`${at}: its key is not a base whole entry's`);
          need(!seen.has(key),`${at}: duplicate key`);seen.add(key);
        });
        if(r.newFile){layoutTotal+=r.entry.bytes;need(total+layoutTotal<=HD_LIMITS.totalBytes,'over the total byte bound');}
        out.push(r.entry);
      }
      layouts[name]=out;
    }
  }
  need(m.layoutBytes===undefined&&layouts===undefined||m.layoutBytes===layoutTotal,'layoutBytes is not the sum over its layouts\' own files');
  return {format:'s2u-hd-texture-pack',version:1,localOnly:true,game:m.game,name:m.name,method:m.method,entries,totalBytes:total,
    ...(m.packedBytes!==undefined?{packedBytes:m.packedBytes as number}:{}),
    ...(layouts!==undefined?{layouts}:{}),...(m.layoutBytes!==undefined?{layoutBytes:layoutTotal}:{})};
}
/** What a manifest's entries share across its base and its layouts: each key's source size, each file's declaration. */
interface EntryScope {sizes:Map<string,string>;files:Map<string,string>}
/**
 * One entry's checks, the same for a base entry and a layout's (WM-32). `keyRule` runs where the base's duplicate-key
 * check always ran (after the key's form, before the file's), so every refusal keeps its words and its order.
 * `newFile`: the entry's file was not declared before (its bytes count once).
 */
function checkEntry(x:Record<string,unknown>,at:string,scope:EntryScope,keyRule:(key:string,at:string,placed:boolean)=>void):{entry:HdEntry;newFile:boolean}{
  const {sizes,files}=scope;
  need(x&&typeof x==='object',`${at} is not an object`);
  need(hash(x.key),`${at}: key is not a sha256`);
  const placed=x.placements!==undefined||x.placementKind!==undefined;
  keyRule(x.key,at,placed);
  need(typeof x.file==='string'&&/^(0|[1-9]\d{0,4})\.(png|dds|ktx2)$/.test(x.file),`${at}: file is not <n>.png, <n>.dds or <n>.ktx2`);
  const decl=JSON.stringify([x.format,x.outWidth,x.outHeight,x.bytes,x.sha256]),prior=files.get(x.file);
  need(prior===undefined||prior===decl,`${at}: file ${x.file} declared differently by another entry`);
  need((HD_FORMATS as readonly unknown[]).includes(x.format)&&x.file.endsWith('.'+x.format),`${at}: format does not match its file`);
  need(int(x.width,1,HD_LIMITS.sourceEdge)&&int(x.height,1,HD_LIMITS.sourceEdge),`${at}: source size out of bounds`);
  need(int(x.outWidth,1,HD_LIMITS.outputEdge)&&int(x.outHeight,1,HD_LIMITS.outputEdge),`${at}: output size out of bounds`);
  need(x.bytes===(x.outWidth as number)*(x.outHeight as number)*4&&int(x.bytes,4,HD_LIMITS.entryBytes),`${at}: bytes is not its output size`);
  need(hash(x.sha256),`${at}: sha256 is not a sha256`);
  need((HD_TIERS as readonly unknown[]).includes(x.tier),`${at}: tier is not one of ${HD_TIERS.join(', ')}`);
  need(text(x.source,128),`${at}: source is not printable`);
  const size=`${x.width}x${x.height}`,known=sizes.get(x.key);
  need(known===undefined||known===size,`${at}: its key is declared at another source size`);sizes.set(x.key,size);
  const placements=placed?checkPlacements(x,at):undefined;
  if(prior===undefined)files.set(x.file,decl);
  return {newFile:prior===undefined,entry:{key:x.key,width:x.width as number,height:x.height as number,file:x.file,format:x.format as HdFormat,
    outWidth:x.outWidth as number,outHeight:x.outHeight as number,bytes:x.bytes as number,sha256:x.sha256,tier:x.tier as HdTier,source:x.source as string,
    ...(placements?{placements,placementKind:x.placementKind as HdPlacementKind}:{})}};
}
const rect=(v:unknown):v is HdRect=>Array.isArray(v)&&v.length===4&&v.every((n,i)=>int(n,i<2?0:1,HD_LIMITS.outputEdge));
/** HD.R9: each rectangle inside its target and its image, at a whole square scale whose composite fits the output bound. */
function checkPlacements(x:Record<string,unknown>,at:string):HdPlacement[]{
  need((HD_PLACEMENT_KINDS as readonly unknown[]).includes(x.placementKind),`${at}: placement kind is not one of ${HD_PLACEMENT_KINDS.join(', ')}`);
  const list=x.placements as unknown[];
  need(Array.isArray(list)&&list.length>0&&list.length<=HD_LIMITS.placements,`${at}: placements is not 1-${HD_LIMITS.placements} rectangles`);
  const w=x.width as number,h=x.height as number,ow=x.outWidth as number,oh=x.outHeight as number;
  return list.map((p,j)=>{
    const pa=`${at}: placement ${j+1}`,q=p as Record<string,unknown>|null;
    need(q&&typeof q==='object'&&rect(q.dst)&&rect(q.src),`${pa} is not two [x, y, width, height] rectangles`);
    const [dx,dy,dw,dh]=q.dst as HdRect,[sx,sy,sw,sh]=q.src as HdRect;
    need(dx+dw<=w&&dy+dh<=h,`${pa}: dst is outside its target`);need(sx+sw<=ow&&sy+sh<=oh,`${pa}: src is outside its image`);
    const k=sw/dw;
    need(Number.isInteger(k)&&sh===dh*k,`${pa}: src is not dst at a whole, square scale`);
    need(w*k<=HD_LIMITS.outputEdge&&h*k<=HD_LIMITS.outputEdge,`${pa}: its scale makes the target over the output bound`);
    return {dst:[dx,dy,dw,dh] as HdRect,src:[sx,sy,sw,sh] as HdRect};
  });
}

/**
 * HD.R9: the composite's size -- the whole replacement's when the key has one (placements are drawn into it), else the
 * target at the largest scale among its placements.
 */
export function hdCompositeSize(width:number,height:number,whole:Pick<HdEntry,'outWidth'|'outHeight'>|undefined,placed:readonly Pick<HdEntry,'placements'>[]):{width:number;height:number}{
  if(whole)return {width:whole.outWidth,height:whole.outHeight};
  let k=1;for(const e of placed)for(const p of e.placements??[])k=Math.max(k,p.src[2]/p.dst[2]);
  return {width:width*k,height:height*k};
}
/**
 * GM-13c (plan 2026-11-01-gpu-menus): one key's build at its peak, in decoded bytes -- `composite`, reserved at the
 * larger of the whole's size and the placements' scale (agent/hd-subrect review F2: a whole that fails its check leaves
 * the composite at the placements' scale), and `payload`, the largest single payload (the build decodes them one at a
 * time). A key with no placements: the whole's size (or the target's, if larger) and its payload.
 */
export function hdKeyPeak(width:number,height:number,whole:Pick<HdEntry,'outWidth'|'outHeight'|'bytes'>|undefined,
  placed:readonly Pick<HdEntry,'bytes'|'placements'>[]):{composite:number;payload:number}{
  const area=(s:{width:number;height:number})=>s.width*s.height;
  const composite=Math.max(area(hdCompositeSize(width,height,whole,placed)),area(hdCompositeSize(width,height,undefined,placed)))*4;
  let payload=whole?.bytes??0;for(const e of placed)payload=Math.max(payload,e.bytes);
  return {composite,payload};
}
/** How the target's own texels outside every placement are carried to the composite's size. */
export interface HdSampling {filter:'nearest'|'linear';repeatS:boolean;repeatT:boolean}
const wrapIndex=(i:number,n:number,repeat:boolean)=>repeat?((i%n)+n)%n:i<0?0:i>=n?n-1:i;
/**
 * The original texture at `width` x `height`, sampled as the GPU samples it (texel centres; nearest, or bilinear with its
 * wrap): a composite's texels outside every placement look as the original did, at the composite's resolution.
 */
export function upscaleRgba(src:Rgba,width:number,height:number,s:HdSampling):Uint8ClampedArray{
  const out=new Uint8ClampedArray(width*height*4),sw=src.width,sh=src.height,d=src.data;
  for(let y=0;y<height;y++){
    const v=(y+0.5)*sh/height;
    for(let x=0;x<width;x++){
      const u=(x+0.5)*sw/width,o=(y*width+x)*4;
      if(s.filter==='nearest'){const i=(wrapIndex(Math.floor(v),sh,s.repeatT)*sw+wrapIndex(Math.floor(u),sw,s.repeatS))*4;for(let c=0;c<4;c++)out[o+c]=d[i+c]!;continue;}
      const tu=u-0.5,tv=v-0.5,x0=Math.floor(tu),y0=Math.floor(tv),fx=tu-x0,fy=tv-y0;
      const xa=wrapIndex(x0,sw,s.repeatS),xb=wrapIndex(x0+1,sw,s.repeatS),ya=wrapIndex(y0,sh,s.repeatT),yb=wrapIndex(y0+1,sh,s.repeatT);
      const a=(ya*sw+xa)*4,b=(ya*sw+xb)*4,c0=(yb*sw+xa)*4,c1=(yb*sw+xb)*4;
      for(let c=0;c<4;c++)out[o+c]=(d[a+c]!*(1-fx)+d[b+c]!*fx)*(1-fy)+(d[c0+c]!*(1-fx)+d[c1+c]!*fx)*fy;
    }
  }
  return out;
}
/**
 * HD.R9: draws each placement's `src` (of `image`, its alpha already the runtime's) over its `dst` (target texels) in
 * `out` (the target at `out.width / width`): copied at the composite's scale, averaged over whole cells when the image is
 * finer, bilinear otherwise. A placement replaces what is under it, alpha included; later ones over earlier.
 * `rescaleAlpha` (GM-13c): `image`'s alpha is the pack's, each alpha sample read through `fullAlpha`'s rescale -- the
 * same bytes as drawing `fullAlpha`'s copy, without the copy (a payload drawn as decoded, never held twice).
 */
export function drawPlacements(out:Rgba,width:number,height:number,image:Rgba,placements:readonly HdPlacement[],rescaleAlpha=false):void{
  for(const _ of drawPlacementsSteps(out,width,height,image,placements,rescaleAlpha,Infinity));
}
/**
 * B206, after ML-9 (ML.R10; a browser adaptation, no original): about how many composite texels `drawPlacementsSteps`
 * draws before it yields -- ML-9b's profile (the test room, MP2) had one composite's `drawPlacements` as a 351 ms frame.
 * A start value: a slice of a whole-cell average (16 samples a channel) runs a few ms.
 */
export const HD_DRAW_TEXELS_PER_SLICE_ADAPTATION=16384;
/**
 * `drawPlacements` in slices: the same bytes, drawn a row at a time, yielding once about `texelsPerSlice` texels are
 * drawn (each texel reads only `image`, so the order of the rows changes nothing), so the apply pauses between slices
 * for the page's frames (`ApplyFrames.slice`).
 */
export function* drawPlacementsSteps(out:Rgba,width:number,height:number,image:Rgba,placements:readonly HdPlacement[],rescaleAlpha=false,
  texelsPerSlice=HD_DRAW_TEXELS_PER_SLICE_ADAPTATION):Generator<void,void,void>{
  let drawn=0;
  const sxs=out.width/width,sys=out.height/height,od=out.data,d=image.data,iw=image.width,lut=rescaleAlpha?FULL_ALPHA:SAME_ALPHA;
  // A sample's index is its pixel's times 4 plus its channel, so `i & 3` is the channel: alpha (3) through the table.
  const id=(i:number):number=>(i&3)===3?lut[d[i]!]!:d[i]!;
  for(const {dst:[dx,dy,dw,dh],src:[sx,sy,sw,sh]} of placements){
    const x0=Math.round(dx*sxs),y0=Math.round(dy*sys),x1=Math.round((dx+dw)*sxs),y1=Math.round((dy+dh)*sys),ow=x1-x0,oh=y1-y0;
    if(ow<=0||oh<=0)continue;
    const kx=sw/ow,ky=sh/oh,cells=Number.isInteger(kx)&&Number.isInteger(ky);
    for(let y=0;y<oh;y++){
      if(drawn>=texelsPerSlice){drawn=0;yield;}
      drawn+=ow;
      for(let x=0;x<ow;x++){
      const o=((y0+y)*out.width+x0+x)*4;
      if(cells){
        const n=kx*ky;
        for(let c=0;c<4;c++){let t=0;for(let j=0;j<ky;j++)for(let i=0;i<kx;i++)t+=id(((sy+y*ky+j)*iw+sx+x*kx+i)*4+c);od[o+c]=t/n;}
        continue;
      }
      const tu=Math.min(Math.max(sx+(x+0.5)*kx-0.5,sx),sx+sw-1),tv=Math.min(Math.max(sy+(y+0.5)*ky-0.5,sy),sy+sh-1);
      const xa=Math.floor(tu),ya=Math.floor(tv),xb=Math.min(xa+1,sx+sw-1),yb=Math.min(ya+1,sy+sh-1),fx=tu-xa,fy=tv-ya;
      for(let c=0;c<4;c++)od[o+c]=(id((ya*iw+xa)*4+c)*(1-fx)+id((ya*iw+xb)*4+c)*fx)*(1-fy)+(id((yb*iw+xa)*4+c)*(1-fx)+id((yb*iw+xb)*4+c)*fx)*fy;
      }
    }
  }
}

/**
 * Every live texture made from a disc decode, with the decoded image it was made from. Only a registry that collects
 * does anything: the page's (`hdTextures`) collects once the test room turns it on (`collect()`, main.ts), so every
 * other page registers nothing, keeps nothing and pays one boolean test a texture. No hash is taken until a pack is set.
 * A disposed texture is forgotten, except while a pack disposes it to reallocate (`reallocate`); one dropped without
 * disposal is held weakly, so never kept alive.
 */
export class HdTextureRegistry {
  private all=new Set<WeakRef<DataTexture>>();
  private refs=new WeakMap<DataTexture,WeakRef<DataTexture>>();
  private images=new WeakMap<DataTexture,Rgba>();
  /** A decode's derived image (the characters' addressable padding) keys by the decode it came from (HD.R3). */
  private derived=new WeakMap<object,Rgba>();
  /** Textures whose image is its decode turned top row first (`hudAssets.ts` `flipRows`): the replacement is turned too. */
  private flipped=new WeakSet<DataTexture>();
  private owners=new WeakMap<DataTexture,string>();
  /** PR #729's Codex P1: the scope a texture was first registered in (`enterScope`); none for a page's own world. */
  private scopes=new WeakMap<DataTexture,string>();
  private scopeNow:string|null=null;
  private listeners=new Set<(t:DataTexture)=>void>();
  private forgotten=new Set<(t:DataTexture)=>void>();
  private swapping=new Set<DataTexture>();
  constructor(private collecting=true){ }
  get isCollecting():boolean{return this.collecting;}
  /** The test room's call: from now on, textures made from a decode are registered. */
  collect():void{this.collecting=true;}
  private forget=(e:{target:unknown})=>{
    const t=e.target as DataTexture;if(this.swapping.has(t))return;
    const r=this.refs.get(t);if(r)this.all.delete(r);this.refs.delete(t);
    this.images.delete(t);this.owners.delete(t);this.scopes.delete(t);this.flipped.delete(t);t.removeEventListener('dispose',this.forget);
    for(const l of this.forgotten)l(t);
  };
  markDerived(out:Rgba,from:Rgba):Rgba{if(this.collecting&&out!==from)this.derived.set(out,this.derived.get(from)??from);return out;}
  isFlipped(texture:DataTexture):boolean{return this.flipped.has(texture);}
  /**
   * One owner a texture at a time for an experiment that swaps its image (the HD pack, the HUD sampling experiment), so
   * neither saves the other's image as the original. False when another owner holds it.
   */
  claim(texture:DataTexture,who:string):boolean{const o=this.owners.get(texture);if(o!==undefined&&o!==who)return false;this.owners.set(texture,who);return true;}
  release(texture:DataTexture,who:string):void{if(this.owners.get(texture)===who)this.owners.delete(texture);}
  /**
   * PR #729's Codex P1 (B206, ML.R13; product track, ML.R2): textures first registered from now until the returned call
   * carry `name` -- the Forge opens its match's scope (`FORGE_MATCH_TEXTURE_SCOPE`) before the match builds its world,
   * so the editor's runtime (`HdRuntimeOptions.scope` null) never claims the match's textures before its guarded runtime.
   */
  enterScope(name:string):()=>void{
    const prev=this.scopeNow;this.scopeNow=name;let left=false;
    return ()=>{if(left)return;left=true;if(this.scopeNow===name)this.scopeNow=prev;};
  }
  /** The scope `texture` was first registered in; null for one registered outside every scope. */
  scopeOf(texture:DataTexture):string|null{return this.scopes.get(texture)??null;}
  /** `l` hears each texture disposed by its owner (a world torn down), so a runtime can let it go. */
  onForget(l:(t:DataTexture)=>void):()=>void{this.forgotten.add(l);return ()=>this.forgotten.delete(l);}
  get size():number{return this.textures().length;}
  /**
   * `rowsReversed`: `image` is a decode turned top row first (the HUD's and the ARMORY's bitmaps, `flipRows`, turned in the
   * map worker, so no object identity survives to here): it keys by the bytes turned back, the disc's decode the pack names.
   */
  register(texture:DataTexture,image:Rgba,rowsReversed=false):DataTexture{
    if(!this.collecting)return texture;
    if(!this.images.has(texture)){const r=new WeakRef(texture);texture.addEventListener('dispose',this.forget);this.all.add(r);this.refs.set(texture,r);if(this.scopeNow!==null)this.scopes.set(texture,this.scopeNow);}
    this.images.set(texture,rowsReversed?reverseRows(image):this.derived.get(image)??image);
    if(rowsReversed)this.flipped.add(texture);else this.flipped.delete(texture);for(const l of this.listeners)l(texture);return texture;
  }
  source(texture:DataTexture):Rgba|undefined{return this.images.get(texture);}
  textures():DataTexture[]{
    const out:DataTexture[]=[];
    for(const r of this.all){const t=r.deref();if(t&&this.images.has(t))out.push(t);else this.all.delete(r);}
    return out;
  }
  onRegister(l:(t:DataTexture)=>void):()=>void{this.listeners.add(l);return ()=>this.listeners.delete(l);}
  /** Dispose `texture` to drop its GPU allocation without forgetting it. */
  reallocate(texture:DataTexture):void{this.swapping.add(texture);try{texture.dispose();}finally{this.swapping.delete(texture);}}
}
/** PR #729's Codex P1: the scope of the textures a Forge Play's or lobby match's world registers (`HdTextureRegistry.enterScope`). */
export const FORGE_MATCH_TEXTURE_SCOPE='forge-match';
/** The page's one registry: `world.ts`' `makeTexture` and the other creation sites register here (HD-2, HD-3). Inert until `collect()`. */
export const hdTextures=new HdTextureRegistry(false);
/** The characters' padding marks its source on the page's registry (inert until the test room collects). */
export const markDerived=(out:Rgba,from:Rgba):Rgba=>hdTextures.markDerived(out,from);
/** A bitmap with its rows reversed (a decode turned top row first, or back); HD-3's menus reuse it. */
export function reverseRows(r:Rgba):Rgba{
  const row=r.width*4,out=new Uint8ClampedArray(r.data.length);
  for(let y=0;y<r.height;y++)out.set(r.data.subarray(y*row,(y+1)*row),(r.height-1-y)*row);
  return {width:r.width,height:r.height,data:out};
}
/**
 * A pack's alpha is the PS2's, 0x80 opaque (a PCSX2 dump keeps the GS's own 0..0x80, values over it the console's
 * over-bright): measured on 300 exact pairs, the pack's alpha is 0.502 of the decode's at every percentile. The runtime
 * draws 255 as opaque, so a payload is rescaled as `@s2u/gs` rescales a decode (`decode.ts` direct32, `palette.ts`:
 * `min(255, round(a x 255 / 128))`) -- after its hash check (the entry's sha256 is the payload as the pack holds it).
 */
export function fullAlpha(data:Uint8ClampedArray):Uint8ClampedArray{
  const out=new Uint8ClampedArray(data);
  for(let i=3;i<out.length;i+=4)out[i]=Math.min(255,Math.round((data[i]!*255)/128));
  return out;
}
/** `fullAlpha`'s rescale of an alpha byte, as a table (GM-13c: `drawPlacements`' `rescaleAlpha`), and no rescale. */
const FULL_ALPHA=Uint8ClampedArray.from({length:256},(_,a)=>Math.min(255,Math.round((a*255)/128)));
const SAME_ALPHA=Uint8ClampedArray.from({length:256},(_,a)=>a);

/** How many payloads load and decode at once: a scene matches hundreds, each up to 64 MiB decoded. */
export const HD_CONCURRENT_LOADS=4;

const MIP_FILTERS=new Set<number>([LinearMipmapLinearFilter,LinearMipmapNearestFilter,NearestMipmapLinearFilter,NearestMipmapNearestFilter]);
/**
 * LATER 1228 (product track; from LATER 1137's review): the bytes an RGBA texture holds on the GPU with the chain three
 * generates -- every level, halving each side (at least 1) down to 1 x 1: a square ~4/3 of its level 0, a strip nearly 2x.
 * What the applied cap counts for a replacement that generates its chain (its original's own, `minify`, LATER 1137's).
 */
export function rgbaChainBytes(width:number,height:number):number{
  let w=Math.max(1,width),h=Math.max(1,height),n=w*h*4;
  while(w>1||h>1){w=Math.max(1,w>>1);h=Math.max(1,h>>1);n+=w*h*4;}
  return n;
}
/**
 * LATER 1228: what a load reserves against the cap before its replacement is decoded -- `composite`, doubled when the
 * texture may end with a generated chain (its original mipped or linear-filtered: `minify` and LATER 1137 both need a
 * bilinear original), since no chain is more than twice its level 0 and its size is not known yet. The swap then counts
 * the exact bytes (`rgbaChainBytes` or level 0).
 */
export function hdLoadReserve(composite:number,mayChain:boolean):number{return mayChain?2*composite:composite;}
const KEYS=new WeakMap<Rgba,Promise<string>>();
const keyOf=(r:Rgba):Promise<string>=>{
  let k=KEYS.get(r);if(!k){k=sha256(new Uint8Array(r.data.buffer,r.data.byteOffset,r.data.byteLength));KEYS.set(r,k);}return k;
};
/** HD.R3's key of an image (the sha256 of its RGBA), kept per object; HD-3's menus key their kept images by it. */
export const hdKeyOf=keyOf;
/**
 * GM-13d (plan 2026-11-01-gpu-menus): `r`'s key computed elsewhere -- the menus' decode worker, the same `sha256` over the
 * same bytes -- kept as `hdKeyOf`'s memo, so the payload's check reads it without hashing on the page's main thread. The
 * check itself is unchanged: a key that is not its entry's sha256 is refused alike. An image already keyed keeps its key.
 * PRODUCT TRACK, a browser adaptation.
 */
export function seedHdKey(r:Rgba,key:string):void{if(!KEYS.has(r))KEYS.set(r,Promise.resolve(key));}
/**
 * GM-13d: the whole replacement's alpha rescale (`fullAlpha`'s bytes), `HdPackRuntime`'s step. The image is handed over:
 * a step may take its pixels (transfer them to a worker), so the runtime passes only a payload nothing else holds.
 */
export type HdAlphaStep=(whole:Rgba)=>Rgba|Promise<Rgba>;
/** The default step: `fullAlpha` here, as before GM-13d. */
export const hdFullAlpha:HdAlphaStep=(r)=>({width:r.width,height:r.height,data:fullAlpha(r.data as Uint8ClampedArray)});
export interface HdSkip {key:string;source:string;reason:string}
export interface HdReport {applied:number;skipped:HdSkip[]}
/**
 * HD-DIAG (the owner, 2026-12-08, verbatim: "can you perhaps add some logging that could help us identify this? like a
 * partial hd application, or a failure of some sort?"; a playtest instrument, a browser adaptation, product track): what
 * each texture's apply came to -- applied, or why it kept its original -- one counter a texture, read by
 * `./packs/packReport`. Counting changes nothing the apply does: no step is reordered, delayed or retried, and the skips'
 * words are as before. `cap`: over `HD_LIMITS.appliedBytes`; `missing`: the payload not in the pack (`HdPayloadMissing`,
 * or a served file that is missing); `decode`: its read or decode failed (or the alpha step's); `hash` / `size`: the payload
 * is not its entry's; `held`: another drawer holds the texture; `other`: the apply threw.
 */
export const HD_OUTCOMES=['applied','cap','missing','decode','hash','size','held','other'] as const;
export type HdOutcome=typeof HD_OUTCOMES[number];
/** HD-DIAG: the counts since the pack was set, the error classes behind them, the bytes applied or loading when the cap first bit. */
export interface HdOutcomes {counts:Record<HdOutcome,number>;errors:Record<string,number>;capUsed:number|null;cap:number}
/** HD-DIAG: how many error classes the counts keep apart (the rest counted under `more`). An adaptation. */
export const HD_OUTCOME_ERROR_CLASSES_ADAPTATION=8;
/** HD-DIAG: a payload the pack names that its store does not hold (its message the one the load always gave). */
export class HdPayloadMissing extends Error {constructor(message:string){super(message);this.name='HdPayloadMissing';}}
const noOutcomes=():Record<HdOutcome,number>=>({applied:0,cap:0,missing:0,decode:0,hash:0,size:0,held:0,other:0});
/** HD-DIAG: a payload's failure as an outcome -- missing, over its size, else its read or decode. */
export function hdPayloadOutcome(x:unknown):HdOutcome{
  if(x instanceof HdPayloadMissing||(x instanceof HdRefusal&&/ is missing$/.test(x.reason)))return 'missing';
  if(x instanceof Error&&/ is over its entry.s size$/.test(x.message))return 'size';
  return 'decode';
}
/** HD-DIAG: why one texture's build came to nothing (`HdPackRuntime.checked`, `build`), and the error behind it. */
interface HdWhy {kind:HdOutcome|null;error?:unknown}
/**
 * A texture's state before its replacement. `blocks` (WM-PACK-2 RUNTIME): the replacement went up as its BC blocks -- the
 * texture's own `isCompressedTexture` / `isDataTexture` flags and its `format` are put back as constructed on restore;
 * `opaqueOut`: whether that replacement is opaque (the guard's re-read, `reguard`).
 */
interface Original {image:DataTexture['image'];mipmaps:DataTexture['mipmaps'];generate:boolean;min:DataTexture['minFilter'];bytes:number;
  format?:DataTexture['format'];blocks?:boolean;opaqueOut?:boolean}
/** Decodes an entry's payload to RGBA (a fetch and `png.ts` / `dds.ts`; a test passes its own). */
export type HdLoad=(entry:HdEntry)=>Promise<Rgba>;

/**
 * B206 ML-3 / ML-4 (plan 2026-11-06-mods-loader; product track, ML.R2): what a page hands the runtime beyond its pack.
 * `opaqueGuard` (ML.R13, the owner's H415: "yes keep the fairness guard"): while it answers true (a match with other
 * players), a replacement whose original is opaque at every texel is drawn opaque (its alpha 255), so no dropped pack
 * makes a wall see-through; offline the pack is drawn as made. `frames` (ML.R10, PACK_APPLY_OVERLAY_ADAPTATION): the
 * apply's main-thread steps and uploads spread over the page's frames under its budget, so the page never stalls.
 * `owner`: the name this runtime claims a texture by (`HdTextureRegistry.claim`), 'hd' by default -- two runtimes on one
 * page (the Forge's world and its Play's match) never take one texture's original twice. `alpha` (GM-13d): the whole
 * replacement's alpha rescale (`hdFullAlpha` by default; the pack's `HdPackDecoders.alpha`). `scope` (PR #729's Codex
 * P1): absent, every registered texture is this runtime's; a name or null, only those registered in that scope (null:
 * outside every scope) -- a distinct owner alone does not keep the Forge's editor runtime off its match's textures.
 */
export interface HdRuntimeOptions {opaqueGuard?:()=>boolean;frames?:ApplyFrames;owner?:string;alpha?:HdAlphaStep;scope?:string|null;
  /**
   * WM-PACK-2 RUNTIME (a browser adaptation): the BC kinds the page's device samples (`hdPackBlocks.ts` `blockSupport`);
   * absent, the page's renderer's probe (`pageBlockSupport`; none until a renderer is made: the RGBA path).
   */
  blocks?:()=>ReadonlySet<BcKind>;
  /**
   * WM-32 (a browser adaptation, product track; mechanism only, the pack author's permission pending): the button layout
   * whose entries `setPack` applies (`./hdPackLayout` `hdEntriesFor`); absent, the player's controller labels
   * (`currentHdLayout`).
   */
  layout?:()=>HdLayout}

/**
 * B206 ML-4 (ML.R10; a browser adaptation, no original -- PACK_APPLY_OVERLAY_ADAPTATION): bounds the pack apply's work in
 * one frame. A step asks its turn with the bytes it will touch (a decode, an alpha copy, a texture's upload at the next
 * render); a frame gives turns until its bytes (`PACK_APPLY_BYTES_PER_FRAME_ADAPTATION`, the menus' own upload budget,
 * GM-13's `HD_UI_UPLOAD_BYTES_PER_FRAME_ADAPTATION`) or its time (`PACK_APPLY_MS_PER_FRAME_ADAPTATION`) are spent, the
 * rest waiting for the next. The first turn of a frame is always given, so a step larger than the budget still runs (in a
 * frame of its own). The simulation is never asked: the room's tick and the page's frame run as before (ML.R10).
 */
export const PACK_APPLY_BYTES_PER_FRAME_ADAPTATION=32*1024*1024;
/** ML.R10: the apply's main-thread time a frame before the rest waits, a start value against the plan's 33.4 ms aim (50.0 ms at most). */
export const PACK_APPLY_MS_PER_FRAME_ADAPTATION=8;
/**
 * A browser adaptation, no original (the owner's players' reports of 2026-12-08: the HD pack "has to reload" on return
 * from another tab): a hidden tab gets no animation frames, so an apply paced on them froze while hidden and finished only
 * after the player came back. While the page is hidden its frame source waits this long on a timer instead -- one 60 Hz
 * frame asked for; the browser clamps a hidden tab's timers (about 1 s, longer after minutes hidden), and where it does
 * not (a page playing audio) the hidden apply keeps the visible pace. Each tick is a frame of the same budget.
 */
export const PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION=16;
/** What the apply's frame source reads of the page: its visibility, its animation frame and its timer (a test fakes them). */
export interface ApplyFrameHost {
  hidden():boolean;
  /** `l` hears each `visibilitychange`; the returned call stops it. */
  onVisibility(l:()=>void):()=>void;
  /** Asks for the next animation frame; false where the page has none. */
  animationFrame(f:()=>void):boolean;
  setTimeout(f:()=>void,ms:number):void;
}
/** The page is hidden (another tab, a minimised window): its `visibilityState` is `hidden`; never under node. */
export const pageHidden=():boolean=>typeof document!=='undefined'&&document.visibilityState==='hidden';
/** The page as `ApplyFrameHost` (each read at the call, as before). */
export function pageApplyFrameHost():ApplyFrameHost{
  return {
    hidden:pageHidden,
    onVisibility:(l)=>{
      if(typeof document==='undefined')return ()=>undefined;
      const doc=document;doc.addEventListener('visibilitychange',l);return ()=>doc.removeEventListener('visibilitychange',l);
    },
    animationFrame:(f)=>{if(typeof requestAnimationFrame!=='function')return false;requestAnimationFrame(f);return true;},
    setTimeout:(f,ms)=>{setTimeout(f,ms);},
  };
}
/**
 * One frame of the apply: shown, the next animation frame, then a task after it (so work resumed here runs after that frame
 * is drawn), as before; hidden, a timer (`PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION`). The 2026-12-08 adaptation: a
 * `visibilitychange` while it waits re-arms it the other way -- a wait asked shown and then hidden goes on the timer (its
 * animation frame would not come until the player returns), a wait on the timer when the page is shown goes to the next
 * animation frame -- and only the latest arming resolves it, so a stale timer or frame is harmless and a shown page gets
 * one budget an animation frame.
 */
export function applyFrame(host:ApplyFrameHost):Promise<void>{
  return new Promise<void>((resolve)=>{
    let done=false,arm=0,off:()=>void=()=>undefined;
    const finish=(k:number):void=>{if(done||k!==arm)return;done=true;off();resolve();};
    const timer=():void=>{const k=++arm;host.setTimeout(()=>finish(k),PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION);};
    const frame=():void=>{const k=++arm;if(!host.animationFrame(()=>host.setTimeout(()=>finish(k),0)))host.setTimeout(()=>finish(k),0);};
    off=host.onVisibility(()=>{if(done)return;if(host.hidden())timer();else frame();});
    if(host.hidden())timer();else frame();
  });
}
/** The page's apply frame (`applyFrame` over the page): `ApplyFrames`' default. */
export const pageApplyFrame=():Promise<void>=>applyFrame(pageApplyFrameHost());
/**
 * B206, after ML-9 (ML.R10; a browser adaptation, no original -- PACK_APPLY_OVERLAY_ADAPTATION): the measured time a
 * frame gives the apply's swaps and GPU uploads (`ApplyFrames.upload`: `performance.now()` around each texture's swap and
 * its `initTexture`). ML-9's browser pass measured the worst frame during an apply at 330-363 ms (the plan's Log,
 * 2026-11-07T13:45Z) while the uploads ran unmeasured inside the next render, bounded only by bytes; a start value
 * against ML.R10's 33.4 ms aim and its 50.0 ms limit (`PACK_APPLY_FRAME_LIMIT_MS`).
 */
export const MODS_APPLY_FRAME_BUDGET_MS_ADAPTATION=8;
/** How a page uploads one texture now, not at its next render (three's `renderer.initTexture`); absent, at the render. */
export type ApplyUploader=(texture:DataTexture)=>void;
/** A page's three renderer as an `ApplyUploader` (its `initTexture`: WebGPURenderer's and WebGLRenderer's); null without one. */
export function rendererUploader(renderer:object|null|undefined):ApplyUploader|null{
  const r=renderer as {initTexture?:(t:DataTexture)=>void}|null|undefined;
  return r&&typeof r.initTexture==='function'?(t)=>r.initTexture!(t):null;
}
/** What the uploads measured: how many, how many alone over the budget, the largest single one (ms and bytes). */
export interface ApplyUploadStats {uploads:number;overBudget:number;largestMs:number;largestBytes:number}
export class ApplyFrames {
  private spent=0;
  private start=-1;
  /** Something was given this frame (a turn, a slice, an upload): the next is not its frame's first. */
  private used=false;
  /** The measured upload time given in this frame (`upload`). */
  private spentMs=0;
  /** Every measured upload's time and bytes: their ratio estimates the next one's cost (bytes-weighted). */
  private sumMs=0;
  private sumBytes=0;
  private uploader:ApplyUploader|null=null;
  private counts:ApplyUploadStats={uploads:0,overBudget:0,largestMs:0,largestBytes:0};
  /** Where an upload over the budget alone is said, when it is the largest so far (the console by default). */
  log:(text:string)=>void=(text)=>console.info(text);
  private chain:Promise<void>=Promise.resolve();
  constructor(private nextFrame:()=>Promise<void>=pageApplyFrame,readonly bytesPerFrame=PACK_APPLY_BYTES_PER_FRAME_ADAPTATION,
    readonly msPerFrame=PACK_APPLY_MS_PER_FRAME_ADAPTATION,private now:()=>number=()=>performance.now(),
    readonly uploadMsPerFrame=MODS_APPLY_FRAME_BUDGET_MS_ADAPTATION,private hidden:()=>boolean=pageHidden){ }
  /** The page's uploader, once its renderer has come (null: the uploads wait for the render, as before). */
  setUploader(uploader:ApplyUploader|null):void{this.uploader=uploader;}
  get uploadStats():ApplyUploadStats{return {...this.counts};}
  /** Resolves when this frame has room for `bytes` more (or at the next frame's first turn). Turns are given in order. */
  turn(bytes:number):Promise<void>{return this.take(bytes,false);}
  /**
   * `turn` for a step whose texture goes up at the page's next render (the GX packs' `target.apply`): the 2026-12-08
   * adaptation (`PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION`) -- while the page is hidden it waits for the page to be shown, since
   * no render runs while hidden and every texture swapped meanwhile would go up in the first frame back; shown, `turn`.
   */
  renderTurn(bytes:number):Promise<void>{return this.take(bytes,true);}
  private take(bytes:number,atRender:boolean):Promise<void>{
    const run=this.chain.then(async()=>{
      for(;;){
        if(this.start<0)this.begin();
        if(atRender&&this.hidden()){await this.nextFrame();this.start=-1;continue;}
        if(!this.used||(this.spent+bytes<=this.bytesPerFrame&&this.now()-this.start<this.msPerFrame&&this.spentMs<this.uploadMsPerFrame)){this.used=true;this.spent+=bytes;return;}
        await this.nextFrame();this.start=-1;
      }
    });
    this.chain=run.catch(()=>undefined);
    return run;
  }
  /**
   * One texture's swap and upload, timed: `swap` runs in a frame with room for it -- the first step of a frame always,
   * a later one while the frame's bytes, its time and its measured uploads (`uploadMsPerFrame`, this upload's estimate
   * at the uploads' measured rate added) have room -- then the page's uploader on the texture it returns (null: nothing
   * to upload). An upload over the budget alone is its own frame (its estimate keeps it out of a frame already begun;
   * nothing follows it in its frame), counted, and said when it is the largest so far.
   * The 2026-12-08 adaptation (`PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION`): while the page is hidden a swap is made, and
   * uploaded at once, only through the page's uploader, under the same budget a tick; with none (the texture would go up
   * at the next render, and none runs while hidden) it waits for the page to be shown, so nothing piles up for the first
   * frame back.
   */
  upload(bytes:number,swap:()=>DataTexture|null):Promise<void>{
    const run=this.chain.then(async()=>{
      for(;;){
        if(this.start<0)this.begin();
        if(!this.uploader&&this.hidden()){await this.nextFrame();this.start=-1;continue;}
        const first=!this.used;
        const estimate=this.sumBytes>0?bytes*this.sumMs/this.sumBytes:0;
        if(first||(this.spent+bytes<=this.bytesPerFrame&&this.now()-this.start<this.msPerFrame&&this.spentMs+estimate<=this.uploadMsPerFrame))break;
        await this.nextFrame();this.start=-1;
      }
      this.used=true;
      const t0=this.now();
      const texture=swap();
      if(texture&&this.uploader){try{this.uploader(texture);}catch{/* not uploaded now: the next render uploads it */}}
      const ms=this.now()-t0;
      this.spent+=bytes;this.spentMs+=ms;
      if(!texture)return;
      this.sumMs+=ms;this.sumBytes+=bytes;this.counts.uploads++;
      if(ms>this.counts.largestMs){this.counts.largestMs=ms;this.counts.largestBytes=bytes;}
      if(ms>this.uploadMsPerFrame){
        this.counts.overBudget++;
        if(ms>=this.counts.largestMs)this.log(`[mods] one texture's upload took ${ms.toFixed(1)} ms (${bytes} bytes), over the ${this.uploadMsPerFrame} ms frame budget: its own frame (${this.counts.overBudget} so far)`);
      }
    });
    this.chain=run.catch(()=>undefined);
    return run;
  }
  /**
   * A long step's pause (`drawPlacementsSteps`' slices): resolves at once while this frame's time lasts, else at the next
   * frame. In order with the turns and uploads.
   */
  slice():Promise<void>{
    const run=this.chain.then(async()=>{
      for(;;){
        if(this.start<0)this.begin();
        if(this.now()-this.start<this.msPerFrame&&this.spentMs<this.uploadMsPerFrame){this.used=true;return;}
        await this.nextFrame();this.start=-1;
      }
    });
    this.chain=run.catch(()=>undefined);
    return run;
  }
  private begin():void{this.start=this.now();this.spent=0;this.spentMs=0;this.used=false;}
}
/** ML.R13: every texel's alpha is 255 (a decode's opaque, `fullAlpha`'s scale). */
const opaque=(r:Rgba):boolean=>{const d=r.data;for(let i=3;i<d.length;i+=4)if(d[i]!==255)return false;return true;};

/** HD.R9: a key's entries -- its whole replacement, if any, and its placements in manifest order. */
interface HdGroup {whole?:HdEntry;placed:HdEntry[]}
/**
 * The menus' sampling (`uiCompositorView` UI_TEXTURE_FILTER_READING: bilinear, the texture repeating): a menu bitmap's
 * texels outside every placement are carried to the composite as the compositor samples them.
 */
export const HD_UI_SAMPLING:HdSampling={filter:'linear',repeatS:true,repeatT:true};
/** A texture's sampling as three.js draws it: its magnification filter and wrap. */
const samplingOf=(t:DataTexture):HdSampling=>({filter:t.magFilter===NearestFilter?'nearest':'linear',repeatS:t.wrapS===RepeatWrapping,repeatT:t.wrapT===RepeatWrapping});

/**
 * Applies one HD pack to the registry: each registered texture whose decoded image an entry names gets the entry's
 * replacement, checked against its declared size and sha256; a texture registered later is applied as it arrives.
 * A refused entry keeps its original and says why. `setPack(null)` restores every original at once. A key with
 * placements (HD.R9) gets one composite: its whole replacement, or else the original carried to the placements' scale
 * as it was sampled (`upscaleRgba`), with every placement whose payload passes drawn over it in manifest order.
 */
export class HdPackRuntime {
  private byKey=new Map<string,HdGroup>();
  private originals=new Map<DataTexture,Original>();
  private skips:HdSkip[]=[];
  private generation=0;
  private pending=new Set<Promise<void>>();
  private payloads=new Map<string,{p:Promise<Rgba>;asks:{n:number}}>();
  /** GM-13d: how many asked for each decoded payload (its load's `asks`): one asker alone may hand it to `alpha`. */
  private askers=new WeakMap<Rgba,{n:number}>();
  private off:(()=>void)|null=null;
  private matchedSet=new Set<DataTexture>();
  private guardedCount=0;
  /** PR #729's Codex P1 (re-read): the textures whose replacement the guard drew opaque, and the guard's last answer. */
  private guardedSet=new Set<DataTexture>();
  private guardOn=false;
  /** HD-DIAG: each texture apply's outcome since the pack was set (`outcomes`), its error classes, the bytes at the first cap skip. */
  private tally=noOutcomes();
  private errorClasses=new Map<string,number>();
  private capUsed:number|null=null;
  private readonly options:HdRuntimeOptions;
  private readonly alpha:HdAlphaStep;
  /**
   * `changed` hears each texture applied, refused or let go (the status line). `options` (B206 ML-3/ML-4): the online
   * guard, the frame budget, the owner and (GM-13d) `alpha`, the whole replacement's alpha rescale -- `fullAlpha` here by
   * default; the menus' pack passes their decode worker's. An `HdAlphaStep` alone is GM-13d's form, `{alpha}`.
   */
  constructor(private registry:HdTextureRegistry=hdTextures,private load:HdLoad,private changed:()=>void=()=>undefined,
    options:HdRuntimeOptions|HdAlphaStep={}){
    this.options=typeof options==='function'?{alpha:options}:options;
    this.alpha=this.options.alpha??hdFullAlpha;
  }
  private get owner():string{return this.options.owner??'hd';}
  get applied():number{return this.originals.size;}
  /** ML-4's N: the live textures this pack names (by key and size), found so far -- the overlay's denominator. */
  get matched():number{return this.matchedSet.size;}
  /** ML.R13: the replacements the online guard drew opaque in this pack's apply. */
  get guarded():number{return this.guardedCount;}
  /** No apply is running. */
  get idle():boolean{return this.pending.size===0;}
  get appliedBytes():number{let n=0;for(const o of this.originals.values())n+=o.bytes;return n;}
  skipped():HdSkip[]{return this.skips.slice();}
  /** HD-DIAG: the outcomes since the pack was set, a copy. */
  outcomes():HdOutcomes{return {counts:{...this.tally},errors:Object.fromEntries(this.errorClasses),capUsed:this.capUsed,cap:HD_LIMITS.appliedBytes};}
  /** HD-DIAG: the texture applies in flight (a registered texture is one until its key is known, then until its swap). */
  get pendingCount():number{return this.pending.size;}
  /** Every apply started so far has finished. */
  async settled():Promise<void>{while(this.pending.size)await Promise.all([...this.pending]);}
  setPack(manifest:HdManifest|null):Promise<HdReport>{
    this.generation++;this.restore();this.off?.();this.off=null;this.byKey.clear();this.payloads.clear();this.skips=[];this.matchedSet.clear();this.guardedCount=0;this.guardedSet.clear();this.guardOn=this.options.opaqueGuard?.()??false;
    this.tally=noOutcomes();this.errorClasses.clear();this.capUsed=null;   // HD-DIAG: the counts are this pack's
    if(!manifest)return Promise.resolve({applied:0,skipped:[]});
    // WM-32: the entries of the layout the labels ask for, read here -- a label changed later takes effect at the next
    // `setPack` (no live re-apply).
    for(const e of hdEntriesFor(manifest,this.options.layout?.()??currentHdLayout())){
      let g=this.byKey.get(e.key);if(!g)this.byKey.set(e.key,g={placed:[]});
      if(e.placements)g.placed.push(e);else g.whole=e;
    }
    // A texture its world disposed is let go with its saved original; nothing is restored into it.
    const offRegister=this.registry.onRegister(t=>this.track(t)),offForget=this.registry.onForget(t=>{this.matchedSet.delete(t);if(this.originals.delete(t))this.changed();});
    this.off=()=>{offRegister();offForget();};
    for(const t of this.registry.textures())this.track(t);
    return this.settled().then(()=>({applied:this.applied,skipped:this.skipped()}));
  }
  /**
   * HD-3: the replacement for one decoded image (the pack's key), for a drawer that has no DataTexture -- the menus' CPU
   * compositor. The same checks as a texture's (its source size, its payload's size and sha256, the alpha rescaled), the
   * same placements (HD.R9; the original's texels carried as `sampling`, the compositor's by default), the same shared
   * loads; null when the pack names it not, refused (a skip, with why) or the pack changed meanwhile. Not counted in the
   * applied cap: its caller keeps its own budget.
   */
  async replacement(src:Rgba,sampling:HdSampling=HD_UI_SAMPLING):Promise<Rgba|null>{
    const generation=this.generation;
    const key=await keyOf(src);if(generation!==this.generation)return null;
    const g=this.byKey.get(key);if(!g)return null;
    if(!this.sizeMatches(g,key,src))return null;
    return this.build(g,key,src,generation,sampling);
  }
  private track(t:DataTexture):void{
    if(this.options.scope!==undefined&&this.registry.scopeOf(t)!==this.options.scope)return;   // another scope's (PR #729 P1)
    const generation=this.generation;
    const p=this.apply(t,generation).catch(e=>{this.skip('',String(e instanceof Error?e.message:e));this.count('other',generation,e);})
      .finally(()=>{this.pending.delete(p);this.changed();});
    this.pending.add(p);
  }
  private skip(key:string,reason:string,source=''):void{this.skips.push({key,source,reason});}
  /** HD-DIAG: one texture's outcome, counted for the pack set at `generation` only (an apply the pack outlived counts nothing). */
  private count(k:HdOutcome,generation:number,error?:unknown):void{
    if(generation!==this.generation)return;
    this.tally[k]++;
    if(error===undefined)return;
    const name=error instanceof Error?error.name:typeof error;
    const key=this.errorClasses.has(name)||this.errorClasses.size<HD_OUTCOME_ERROR_CLASSES_ADAPTATION?name:'more';
    this.errorClasses.set(key,(this.errorClasses.get(key)??0)+1);
  }
  /** Loads in flight (at most `HD_CONCURRENT_LOADS`) and the decoded bytes they will add, reserved before they start. */
  private active=0;
  private reserved=0;
  private queue:(()=>void)[]=[];
  private async slot():Promise<void>{if(this.active<HD_CONCURRENT_LOADS){this.active++;return;}await new Promise<void>(r=>this.queue.push(r));}
  private free():void{const next=this.queue.shift();if(next)next();else this.active--;}
  /** A file's load is shared by the textures that ask for it while it loads; none is kept after (the pack is GBs decoded). */
  private payload(e:HdEntry):Promise<Rgba>{
    let s=this.payloads.get(e.file);
    if(!s){
      const asks={n:0};
      const q=(async()=>{
        await this.slot();
        try{
          // ML-4: a payload's load (its read and, on the main thread, its decode) takes its turn of the frame's budget.
          await this.options.frames?.turn(e.bytes);
          const r=await this.load(e);
          // GM-13d: a load that answers an image another load answered (a test's fixed payload) shares it.
          const prior=this.askers.get(r);if(prior){prior.n=Infinity;asks.n=Infinity;}else this.askers.set(r,asks);
          return r;
        }finally{this.free();}
      })();
      const made={p:q,asks};s=made;this.payloads.set(e.file,made);
      void q.finally(()=>{if(this.payloads.get(e.file)===made)this.payloads.delete(e.file);}).catch(()=>undefined);
    }
    s.asks.n++;
    return s.p;
  }
  /**
   * GM-13d: `r` (a payload of `file`) is held by one asker alone and no later ask can share it: its pixels may be handed
   * to the alpha step.
   */
  private alone(r:Rgba,file:string):boolean{
    const asks=this.askers.get(r);
    return asks!==undefined&&asks.n===1&&this.payloads.get(file)?.asks!==asks;
  }
  /** Every entry of a key declares one source size (`validateHdManifest`); a decode of another size is refused. */
  private sizeMatches(g:HdGroup,key:string,src:Rgba):boolean{
    const e=g.whole??g.placed[0]!;
    if(e.width===src.width&&e.height===src.height)return true;
    this.skip(key,'source size does not match',e.source);return false;
  }
  /** One entry's payload, its size and sha256 checked; null (a skip, with why) when it is refused or the pack changed. */
  private async checked(e:HdEntry,key:string,generation:number,why?:HdWhy):Promise<Rgba|null>{
    let r:Rgba;
    try{r=await this.payload(e);}catch(x){
      if(generation===this.generation){this.skip(key,`payload unavailable (${x instanceof Error?x.message:x})`,e.source);if(why){why.kind=hdPayloadOutcome(x);why.error=x;}}
      return null;
    }
    if(generation!==this.generation)return null;
    if(r.width!==e.outWidth||r.height!==e.outHeight||r.data.length!==e.bytes){this.skip(key,'payload size does not match its entry',e.source);if(why)why.kind='size';return null;}
    // After ML-9 (ML.R10): the hash (a copy of the payload, then its digest) waits for a frame with time left.
    if(this.options.frames){await this.options.frames.slice();if(generation!==this.generation)return null;}
    if(await keyOf(r)!==e.sha256){if(generation===this.generation){this.skip(key,'payload hash does not match its entry',e.source);if(why)why.kind='hash';}return null;}
    await this.options.frames?.turn(e.bytes);                // ML-4: its alpha copy and its drawing, a turn of the frame
    return generation===this.generation?r:null;
  }
  /**
   * The key's image, its alpha the runtime's (`fullAlpha`): the whole replacement alone, as before HD.R9; or the
   * composite of its placements over the whole replacement, or over the original carried as `sampling`. A refused
   * placement is left out (the others drawn); null when nothing passes.
   * GM-13c (plan 2026-11-01-gpu-menus; agent/hd-subrect review F3): the payloads in turn, never at once -- each loaded,
   * checked, drawn and let go before the next is asked for, so a key holds its composite and one payload (`hdKeyPeak`),
   * not the sum (font_titlebar_01: 8 regions and its whole). The same bytes as drawing them all at once: the whole's
   * alpha copy, or the original carried to the passing placements' scale, then each passing placement in manifest
   * order. Without a whole the composite is drawn at every placement's scale; when a refused one leaves the passing
   * ones at a smaller scale, it is drawn again from them at theirs (each loaded once more), as it was before.
   */
  private async build(g:HdGroup,key:string,src:Rgba,generation:number,sampling:HdSampling,why?:HdWhy):Promise<Rgba|null>{
    let base:Rgba|null=null;
    if(g.whole){
      let whole=await this.checked(g.whole,key,generation,why);
      if(generation!==this.generation)return null;
      if(whole){
        // GM-13d: the step (the menus' worker) takes a payload only this build holds; one shared with another build (a
        // file serving several keys, or asked for twice while it loaded) is rescaled here, as before. Review F1: only an
        // injected step's refusal is caught -- the whole dropped, with why, the build going on as for a whole refused by
        // its hash; the default step's throw rejects the build, as before GM-13d (a pack given no decoder). The match, the
        // Forge and the test room pass the worker's step (B206 ML-4), so a worker failing mid-rescale drops that whole.
        // WM-PACK-2 RUNTIME (review F5): a whole KTX2 payload with BC blocks, on a page whose device samples some, whose
        // every alpha byte is 0 or 255 (`alphaUnscaled`: `fullAlpha` leaves it as it is) is its own rescale -- taken as it
        // is when this build alone holds it (no copy), else `fullAlpha`'s copy as for any shared payload -- and its blocks
        // kept beside it for the swap. Every other payload, ktx2 or not, takes the steps below as before.
        const blocks=blocksOf(whole),alone=this.alone(whole,g.whole.file);
        const asBlocks=!!blocks&&!g.placed.length&&(this.options.blocks??pageBlockSupport)().size>0&&alphaUnscaled(whole);
        const step=alone&&!asBlocks?this.alpha:hdFullAlpha;
        if(asBlocks){base=alone?whole:hdFullAlpha(whole) as Rgba;this.built.set(base,{img:blocks!,decoded:base});}
        else if(step===hdFullAlpha)base=hdFullAlpha(whole) as Rgba;
        else try{const out=step(whole);base=out instanceof Promise?await out:out;}
        catch(x){if(generation===this.generation){this.skip(key,`alpha rescale unavailable (${x instanceof Error?x.message:x})`,g.whole.source);if(why){why.kind='decode';why.error=x;}}}
        if(generation!==this.generation)return null;
      }
      whole=null;                                     // the decoded whole let go (handed over): its alpha copy is the composite
    }
    let plan:readonly HdEntry[]=g.placed;
    for(;;){
      if(!plan.length)return base;
      const size=hdCompositeSize(src.width,src.height,base?g.whole:undefined,plan),drawn:HdEntry[]=[];
      let out:Rgba|null=null,image:Rgba|null=null;
      for(const e of plan){
        image=await this.checked(e,key,generation,why);
        if(generation!==this.generation)return null;
        if(!image)continue;
        out??={width:size.width,height:size.height,data:base?base.data:upscaleRgba(src,size.width,size.height,sampling)};
        // After ML-9 (ML.R10): drawn in slices, the page's frames between them (`ApplyFrames.slice`).
        if(this.options.frames){
          for(const _ of drawPlacementsSteps(out,src.width,src.height,image,e.placements!,true)){await this.options.frames.slice();if(generation!==this.generation)return null;}
        }else drawPlacements(out,src.width,src.height,image,e.placements!,true);
        image=null;                                   // let go before the next payload is asked for
        drawn.push(e);
      }
      if(!out)return base;
      if(base||drawn.length===plan.length)return out;
      const fit=hdCompositeSize(src.width,src.height,undefined,drawn);
      if(fit.width===size.width&&fit.height===size.height)return out;
      plan=drawn;
    }
  }
  /** WM-PACK-2 RUNTIME: a whole replacement built from a payload with BC blocks -> those blocks and the payload as decoded. */
  private built=new WeakMap<Rgba,{img:Ktx2Image;decoded:Rgba}>();
  private async apply(t:DataTexture,generation:number):Promise<void>{
    const src=this.registry.source(t);if(!src||this.originals.has(t))return;
    const key=await keyOf(src);if(generation!==this.generation)return;
    const g=this.byKey.get(key);if(!g)return;
    if(!this.sizeMatches(g,key,src)){this.count('size',generation);return;}
    this.matchedSet.add(t);this.changed();
    // The cap counts what is applied and what is loading, so a payload past it is never fetched or decoded. The
    // composite is reserved at the larger of the whole's size and the placements' scale: a whole that fails its check
    // leaves build compositing over the original at the placements' scale. GM-13c: build holds one payload at a time,
    // so a key with placements reserves its composite and its largest payload twice -- the payload and its hash's copy
    // (`texturePack.ts` `sha256`), as `hdLoadBytes` counts it (review F3); was every placement's payload once. A whole
    // alone reserves its composite only, as before HD.R9 -- unless (LATER 1228) it may end with a generated chain: then
    // twice it (`hdLoadReserve`), which does change which textures the cap admits near it, as counting the chain must.
    const peak=hdKeyPeak(src.width,src.height,g.whole,g.placed);
    // LATER 1228: a chain may come from the original's own (mipped), or -- for a bilinear original -- `minify` or LATER
    // 1137's chain, both only for a replacement LARGER than it (its review's F2: a same-size one never chains).
    const out=hdCompositeSize(src.width,src.height,g.whole,g.placed);
    const mayChain=t.mipmaps.length>0||(t.generateMipmaps&&MIP_FILTERS.has(t.minFilter))||(t.minFilter===LinearFilter&&(out.width>src.width||out.height>src.height));
    const loading=hdLoadReserve(peak.composite,mayChain)+(g.placed.length?2*peak.payload:0),first=g.whole??g.placed[0]!;
    if(this.appliedBytes+this.reserved+loading>HD_LIMITS.appliedBytes){
      this.skip(key,`over the ${HD_LIMITS.appliedBytes/1024/1024} MiB applied cap`,first.source);
      this.capUsed??=this.appliedBytes+this.reserved;this.count('cap',generation);   // HD-DIAG: the bytes when the cap first bit
      return;
    }
    this.reserved+=loading;
    // PR #729's Codex P2: the built composite stays reserved until the swap counts it in `appliedBytes` (or it is
    // dropped): with the frame budget the upload waits its turn, and a texture checked meanwhile sees it in neither.
    let r:Rgba|null=null,kept=0;
    const why:HdWhy={kind:null};                     // HD-DIAG: why the build came to nothing, if it does
    // LATER 1228 (its review's F1): what stays reserved until the swap is the chain's bytes when one may come, not level 0's.
    try{r=await this.build(g,key,src,generation,samplingOf(t),why);kept=r?Math.min(loading,mayChain?rgbaChainBytes(r.width,r.height):r.data.length):0;}finally{this.reserved-=loading-kept;}
    const unreserve=():void=>{this.reserved-=kept;kept=0;};
    try{
      if(!r||generation!==this.generation||this.originals.has(t)||this.registry.source(t)!==src){if(!r)this.count(why.kind??'other',generation,why.error);return;}
      // ML-4, after ML-9 (ML.R10): the swap and its upload (now, by the page's uploader, else at the next render) in a
      // frame with room for it, timed (`ApplyFrames.upload`).
      const out=r;
      const swap=():DataTexture|null=>{
        unreserve();                                  // the reservation handed to `appliedBytes` in the same step
        if(generation!==this.generation||this.originals.has(t)||this.registry.source(t)!==src)return null;
        // ML.R13: online, an opaque original's replacement is drawn opaque (the composite is this apply's own copy).
        // PR #729's Codex P1 (hdTexturePack.ts:692): asked at the swap, not at the build -- a queued upload outlives a
        // `reguard` (which sees only what is swapped in), so the room's Online turned on meanwhile still guards it.
        // Counted once the swap takes it (a texture another drawer holds is not drawn by this runtime: PR #729 P1's test).
        const guarded=!!this.options.opaqueGuard?.()&&opaque(src)&&!opaque(out);
        if(guarded){const d=out.data;for(let i=3;i<d.length;i+=4)d[i]=255;}
        if(!this.swap(t,src,out,key,first,guarded,g.placed.length>0)){this.count('held',generation);return null;}
        if(guarded){this.guardedCount++;this.guardedSet.add(t);}
        this.count('applied',generation);
        return t;
      };
      if(this.options.frames)await this.options.frames.upload(r.data.length,swap);else swap();
    }finally{unreserve();}
  }
  /** One texture's image replaced by `r` (its original kept); false (a skip, with why) when another drawer holds it. */
  private swap(t:DataTexture,src:Rgba,r:Rgba,key:string,first:HdEntry,guarded=false,keyPlaced=false):boolean{
    if(!this.registry.claim(t,this.owner)){this.skip(key,'held by another drawer (the HUD sampling experiment, or another pack runtime)',first.source);return false;}
    const built=this.built.get(r);
    // The pack keys the disc's bottom-row-first decode; a bitmap the 2D drawers turned top row first takes it turned.
    if(this.registry.isFlipped(t))r=reverseRows(r);
    const mipped=t.mipmaps.length>0||(t.generateMipmaps&&MIP_FILTERS.has(t.minFilter));
    // A 2D drawer's bitmap (the HUD's, the ARMORY's: the flipped ones) whose payload is larger than its unmipmapped
    // bilinear original (3-4x, drawn at the original's size) is minified by a single bilinear tap, aliasing its edges (the
    // nav marks' dark fringe, HD.R8 batch 3): it gets a chain and trilinear minification. Not the world's: a generated
    // chain averages alpha, thinning alpha-tested cut-outs (foliage, grates) with distance. A nearest original keeps its filter.
    const larger=r.width>src.width||r.height>src.height;
    const minify=!mipped&&this.registry.isFlipped(t)&&t.minFilter===LinearFilter&&larger;
    // LATER 1137 (product track; the owner, 2026-11-18, in the main controller's seat: "interested" -- generate the smaller
    // mip sizes for larger replacements): an UNFLIPPED texture's (the world's, and the 3-D models' and effect sprites':
    // armory and grenade models, lights, fire) OPAQUE replacement larger than its unmipped bilinear original
    // (TEX1 `mipmaps=false`: MP71's boat planks, 128x128 -> 512x512) speckled at middle distance under single bilinear
    // taps: it gets a chain and trilinear minification. Alpha cut-outs are still left alone (a chain thins them, above).
    // On the RGBA path the chain is generated; on the block path (B, the main controller's pick under the owner's word) the
    // KTX2's own full chain goes up, a file without one taking the RGBA path ('no-chain'). Beyond the original's own
    // filtering (it had no HD texture to minify): an adaptation, the original's look at 100% unchanged without a pack.
    const chain=!mipped&&!this.registry.isFlipped(t)&&t.minFilter===LinearFilter&&larger&&opaque(r);
    // WM-PACK-2 RUNTIME (a browser adaptation): only when every condition holds (`blockEligible`) do the payload's own BC
    // blocks go up; else the RGBA path below, as before. A replacement from a payload without blocks never asks.
    const decision:BlockDecision=built?blockEligible({entry:first,keyPlaced,blocks:built.img,decoded:built.decoded,rescaled:r,flipped:this.registry.isFlipped(t),
      mipped,minify,chain,guarded,flipY:t.flipY,srgb:ColorManagement.getTransfer(t.colorSpace)===SRGBTransfer,
      supported:(this.options.blocks??pageBlockSupport)()}):{ok:false,reason:'not-ktx2'};
    if(decision.ok){
      const b=blockImage(built!.img,chain);
      this.originals.set(t,{image:t.image,mipmaps:t.mipmaps,generate:t.generateMipmaps,min:t.minFilter,format:t.format,
        bytes:chain?blockChainGpuBytes(built!.img):blockGpuBytes(b.kind,b.width,b.height),
        blocks:true,opaqueOut:opaque(r)});
      this.registry.reallocate(t);
      // three r186 uploads by `isCompressedTexture` on WebGL2, but WebGPU tests `isDataTexture` first
      // (WebGPUTextureUtils.js:655 before :696): both flags are this texture's own while it holds blocks.
      const f=t as unknown as {isCompressedTexture?:boolean;isDataTexture:boolean};f.isCompressedTexture=true;f.isDataTexture=false;
      t.format=b.format as DataTexture['format'];t.image={width:b.width,height:b.height} as unknown as DataTexture['image'];
      t.mipmaps=b.levels as unknown as DataTexture['mipmaps'];t.generateMipmaps=false;
      if(chain)t.minFilter=LinearMipmapLinearFilter;   // LATER 1137 (B): the file's own levels, trilinear
      t.needsUpdate=true;
      return true;
    }
    const generate=mipped||minify||chain;
    // LATER 1228: a generated chain is counted whole (`rgbaChainBytes`), not its level 0 alone.
    this.originals.set(t,{image:t.image,mipmaps:t.mipmaps,generate:t.generateMipmaps,min:t.minFilter,bytes:generate?rgbaChainBytes(r.width,r.height):r.data.length});
    // A larger DataTexture cannot be uploaded into the existing allocation (as `TexturePackTarget.apply`).
    this.registry.reallocate(t);
    t.image={width:r.width,height:r.height,data:r.data as unknown as Uint8Array};t.mipmaps=[];t.generateMipmaps=generate;
    if(minify||chain)t.minFilter=LinearMipmapLinearFilter;   // LATER 1137: the world's opaque larger replacement too
    t.needsUpdate=true;
    return true;
  }
  /**
   * PR #729's Codex P1 (re-read; ML.R13): the guard asked again of what is already applied, as the page's room changes
   * (the test room's Online setting turned on or off). Turned on: each applied replacement whose original is opaque and
   * which is not is drawn opaque now, in place (its alpha 255; the replacement is this runtime's own copy), before the
   * room's first frame. Turned off: those it drew opaque are given back and applied again as made.
   */
  reguard():void{
    const now=this.options.opaqueGuard?.()??false;
    if(now===this.guardOn)return;
    this.guardOn=now;
    if(now){
      for(const [t,o] of [...this.originals]){
        const src=this.registry.source(t),img=t.image as {width:number;height:number;data:Uint8Array|Uint8ClampedArray};
        if(!src||!opaque(src)||this.guardedSet.has(t))continue;
        // WM-PACK-2 RUNTIME: blocks are not drawn opaque in place: a transparent one is given back and applied again
        // (the guard now on, it takes the RGBA path, `blockEligible` (e)).
        if(o.blocks){if(!o.opaqueOut){this.put(t,o);this.registry.release(t,this.owner);this.originals.delete(t);this.track(t);}continue;}
        const r={width:img.width,height:img.height,data:img.data as Uint8ClampedArray};
        if(opaque(r))continue;
        const d=img.data;for(let i=3;i<d.length;i+=4)d[i]=255;
        t.needsUpdate=true;this.guardedCount++;this.guardedSet.add(t);
      }
    }else{
      for(const t of [...this.guardedSet]){
        const o=this.originals.get(t);this.guardedSet.delete(t);if(!o)continue;
        this.put(t,o);
        this.registry.release(t,this.owner);this.originals.delete(t);this.guardedCount--;
        this.track(t);
      }
    }
    this.changed();
  }
  private restore():void{
    for(const [t,o] of this.originals){this.put(t,o);this.registry.release(t,this.owner);}
    this.originals.clear();
  }
  /**
   * `t`'s original put back (reallocated first, as a swap is). WM-PACK-2 RUNTIME: a block-path texture's flags as its
   * constructor left them -- `isDataTexture` its own true again (DataTexture's constructor sets it on the instance), the
   * `isCompressedTexture` it never had removed -- and its format.
   */
  private put(t:DataTexture,o:Original):void{
    this.registry.reallocate(t);
    if(o.blocks){const f=t as unknown as {isCompressedTexture?:boolean;isDataTexture:boolean};delete f.isCompressedTexture;f.isDataTexture=true;t.format=o.format!;}
    t.image=o.image;t.mipmaps=o.mipmaps;t.generateMipmaps=o.generate;t.minFilter=o.min;t.needsUpdate=true;
  }
}
