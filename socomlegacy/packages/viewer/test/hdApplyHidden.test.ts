import {afterEach,describe,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {DataTexture} from 'three';
import type {Rgba} from '@s2u/gs';
import {ApplyFrames,HdPackRuntime,HdTextureRegistry,PACK_APPLY_BYTES_PER_FRAME_ADAPTATION,PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION,
  type HdEntry,type HdManifest,type HdReport} from '../src/hdTexturePack';
import {HdMenuDecoder} from '../src/hdMenuTextures';
import {sha256} from '../src/texturePack';

/**
 * PRODUCT TRACK, a browser adaptation (the owner's players' reports of 2026-12-08: the HD pack "has to reload" on return
 * from another tab). A hidden tab gets no animation frames, so an apply paced on them froze while hidden. The page's frame
 * source (`ApplyFrames`' default) falls back to a timer while the page is hidden and goes back to the animation frame when it
 * is shown; a swap whose upload would wait for the render waits for the page to be shown. A fake document and a fake
 * `requestAnimationFrame` (globals stubbed); synthetic images and made-up keys, no game data.
 */

/** A page whose visibility the test sets, its animation frames delivered only when the test says. */
function fakePage(hidden:boolean){
  const listeners=new Set<()=>void>();
  const doc={visibilityState:hidden?'hidden':'visible',
    addEventListener:(type:string,l:()=>void)=>{if(type==='visibilitychange')listeners.add(l);},
    removeEventListener:(type:string,l:()=>void)=>{if(type==='visibilitychange')listeners.delete(l);}};
  const asked:(()=>void)[]=[];
  const state={requested:0,delivered:0};
  vi.stubGlobal('document',doc);
  vi.stubGlobal('requestAnimationFrame',(f:()=>void)=>{state.requested++;asked.push(f);return state.requested;});
  return {
    listeners,
    /** Animation frames asked for so far. */
    get requested():number{return state.requested;},
    /** Animation frames delivered so far. */
    get delivered():number{return state.delivered;},
    /** Animation frame callbacks waiting for a frame. */
    get pending():number{return asked.length;},
    get hidden():boolean{return doc.visibilityState==='hidden';},
    setHidden(h:boolean):void{doc.visibilityState=h?'hidden':'visible';for(const l of [...listeners])l();},
    /** One animation frame: every callback asked for so far. */
    frame():void{state.delivered++;const now=asked.splice(0);for(const f of now)f();},
  };
}
afterEach(()=>{vi.unstubAllGlobals();});

/** Polls on real timers until `ok`, at most `ms`; false when it never held. */
async function waitFor(ok:()=>boolean,ms=2000):Promise<boolean>{
  const end=Date.now()+ms;
  while(!ok()){if(Date.now()>end)return false;await new Promise<void>((r)=>setTimeout(r,1));}
  return true;
}
const sleep=(ms:number)=>new Promise<void>((r)=>setTimeout(r,ms));

/** `n` registered 4x4 textures, each named by a whole 8x8 replacement (256 bytes). */
async function synthetic(n:number){
  const registry=new HdTextureRegistry(true),entries:HdEntry[]=[],payloads=new Map<string,Rgba>(),textures:DataTexture[]=[];
  const keyOf=(d:Uint8ClampedArray)=>sha256(new Uint8Array(d.buffer,d.byteOffset,d.byteLength));
  for(let i=0;i<n;i++){
    const s=new Uint8ClampedArray(4*4*4).fill(i+1);const t=new DataTexture(s,4,4);registry.register(t,{width:4,height:4,data:s});textures.push(t);
    const p=new Uint8ClampedArray(8*8*4).fill(250-i);payloads.set(`${i}.png`,{width:8,height:8,data:p});
    entries.push({key:await keyOf(s),width:4,height:4,file:`${i}.png`,format:'png',outWidth:8,outHeight:8,bytes:p.length,sha256:await keyOf(p),tier:'A',source:'x'});
  }
  const manifest:HdManifest={format:'s2u-hd-texture-pack',version:1,localOnly:true,game:'SCUS-97275',name:'Synthetic',method:'test',entries,totalBytes:entries.reduce((a,e)=>a+e.bytes,0)};
  return {registry,manifest,textures,payloads};
}
/** One replacement a frame: each 256-byte step (a load turn, a check turn, an upload) is a frame of its own. */
const BYTES=256;

describe('the HD apply continues while the tab is hidden (a browser adaptation, 2026-12-08)',()=>{
  it('hidden from the start, the apply completes on timers with no animation frame ever delivered',async()=>{
    const page=fakePage(true);
    const {registry,manifest,textures,payloads}=await synthetic(4);
    const frames=new ApplyFrames(undefined,BYTES,1_000_000,()=>0);
    const uploaded:DataTexture[]=[];frames.setUploader((t)=>{uploaded.push(t);});
    const runtime=new HdPackRuntime(registry,async(e)=>payloads.get(e.file)!,()=>undefined,{frames});
    const out:{report?:HdReport}={};void runtime.setPack(manifest).then((r)=>{out.report=r;});
    expect(await waitFor(()=>!!out.report),'the apply finished while hidden').toBe(true);
    expect(out.report!.applied).toBe(4);
    expect(new Set(uploaded)).toEqual(new Set(textures));
    expect(page.requested).toBe(0);                                  // never asked for an animation frame
    expect(page.listeners.size).toBe(0);                             // every wait let go of its visibility listener
  });

  it('hidden mid-apply, a step waiting on an animation frame is released by the timer',async()=>{
    const page=fakePage(false);
    const {registry,manifest,payloads}=await synthetic(4);
    const frames=new ApplyFrames(undefined,BYTES,1_000_000,()=>0);
    frames.setUploader(()=>undefined);
    const runtime=new HdPackRuntime(registry,async(e)=>payloads.get(e.file)!,()=>undefined,{frames});
    const out:{report?:HdReport}={};void runtime.setPack(manifest).then((r)=>{out.report=r;});
    expect(await waitFor(()=>page.pending>0),'a step waits on an animation frame').toBe(true);
    page.setHidden(true);                                            // the tab hidden: that frame never comes
    expect(await waitFor(()=>!!out.report),'the apply finished on timers').toBe(true);
    expect(out.report!.applied).toBe(4);
    expect(page.delivered).toBe(0);
  });

  it('visible again, uploads resume one budget a visible frame and nothing waits on the hidden timer',async()=>{
    const page=fakePage(true);
    const {registry,manifest,payloads}=await synthetic(6);
    const frames=new ApplyFrames(undefined,BYTES,1_000_000,()=>0);
    let hiddenUploads=0;const perFrame=new Map<number,number>();
    frames.setUploader((t)=>{
      if(page.hidden){hiddenUploads++;return;}
      perFrame.set(page.delivered,(perFrame.get(page.delivered)??0)+(t.image.data as Uint8Array).length);
    });
    const runtime=new HdPackRuntime(registry,async(e)=>payloads.get(e.file)!,()=>undefined,{frames});
    const out:{report?:HdReport}={};void runtime.setPack(manifest).then((r)=>{out.report=r;});
    expect(await waitFor(()=>hiddenUploads>=1),'an upload made while hidden').toBe(true);
    page.setHidden(false);
    for(let i=0;i<200&&!out.report;i++){
      expect(await waitFor(()=>page.pending>0||!!out.report),'the apply waits on a visible frame').toBe(true);
      if(page.pending)page.frame();
    }
    expect(out.report?.applied).toBe(6);
    expect(hiddenUploads).toBeLessThan(6);                           // some were left for the visible frames
    expect([...perFrame.values()].reduce((a,b)=>a+b,0)).toBe((6-hiddenUploads)*BYTES);
    for(const [frame,bytes] of perFrame)expect(bytes,`visible frame ${frame}`).toBeLessThanOrEqual(frames.bytesPerFrame);
    expect(new ApplyFrames().bytesPerFrame).toBe(PACK_APPLY_BYTES_PER_FRAME_ADAPTATION);   // the page default: the same budget
  });

  it('hidden without the page uploader, loads run but no swap is made until the page is shown, then one budget a frame',async()=>{
    const page=fakePage(true);
    const {registry,manifest,textures,payloads}=await synthetic(4);
    const frames=new ApplyFrames(undefined,BYTES,1_000_000,()=>0);   // no uploader: a swap goes up at the next render
    let loads=0;
    const runtime=new HdPackRuntime(registry,async(e)=>{loads++;return payloads.get(e.file)!;},()=>undefined,{frames});
    const out:{report?:HdReport}={};void runtime.setPack(manifest).then((r)=>{out.report=r;});
    expect(await waitFor(()=>loads===4),'every payload loaded while hidden').toBe(true);
    await sleep(8*PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION+50);
    expect(runtime.applied).toBe(0);                                 // no render while hidden: nothing swapped to pile up
    expect(textures.every((t)=>t.image.width===4)).toBe(true);
    page.setHidden(false);
    for(let i=0;i<200&&!out.report;i++){
      expect(await waitFor(()=>page.pending>0||!!out.report)).toBe(true);
      if(!page.pending)break;
      const before=runtime.applied;page.frame();
      await waitFor(()=>page.pending>0||!!out.report);
      expect((runtime.applied-before)*BYTES).toBeLessThanOrEqual(frames.bytesPerFrame);
    }
    expect(out.report?.applied).toBe(4);
  });

  it('visible throughout, it waits on animation frames only, one budget a frame, as before',async()=>{
    const page=fakePage(false);
    const {registry,manifest,payloads}=await synthetic(4);
    const frames=new ApplyFrames(undefined,BYTES,1_000_000,()=>0);
    const perFrame=new Map<number,number>();
    frames.setUploader((t)=>{perFrame.set(page.delivered,(perFrame.get(page.delivered)??0)+(t.image.data as Uint8Array).length);});
    const runtime=new HdPackRuntime(registry,async(e)=>payloads.get(e.file)!,()=>undefined,{frames});
    const out:{report?:HdReport}={};void runtime.setPack(manifest).then((r)=>{out.report=r;});
    expect(await waitFor(()=>page.pending>0)).toBe(true);
    await sleep(8*PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION+50);
    expect(out.report).toBeUndefined();                              // no timer moves a visible apply on
    for(let i=0;i<200&&!out.report;i++){
      expect(await waitFor(()=>page.pending>0||!!out.report)).toBe(true);
      if(page.pending)page.frame();
    }
    expect(out.report?.applied).toBe(4);
    expect(page.requested).toBe(page.delivered+page.pending);       // one animation frame asked for a wait
    for(const [frame,bytes] of perFrame)expect(bytes,`frame ${frame}`).toBeLessThanOrEqual(frames.bytesPerFrame);
    expect(page.listeners.size).toBe(0);
  });

  it('a turn whose upload waits for the render (the GX packs) holds while hidden and goes at the first visible frame',async()=>{
    const page=fakePage(true);
    const frames=new ApplyFrames(undefined,BYTES,1_000_000,()=>0);
    let done=false;void frames.renderTurn(BYTES).then(()=>{done=true;});
    await sleep(8*PACK_APPLY_HIDDEN_TICK_MS_ADAPTATION+50);
    expect(done).toBe(false);
    page.setHidden(false);
    expect(await waitFor(()=>page.pending>0)).toBe(true);
    page.frame();
    expect(await waitFor(()=>done)).toBe(true);
    // the GX runtime takes its turn through it (its `target.apply` uploads at the next render)
    const gx=readFileSync(new URL('../src/texturePackRuntime.ts',import.meta.url),'utf8');
    expect(gx).toMatch(/frames\.renderTurn/);
  });

  it('the menus decoder on the main thread turns an image while hidden with no animation frame delivered',async()=>{
    const page=fakePage(true);
    const decoder=new HdMenuDecoder(()=>null,undefined,16);         // one 4-texel row a frame
    const data=new Uint8ClampedArray(4*4*4).map((_,i)=>i);
    const out:{r?:Rgba}={};void decoder.turn({width:4,height:4,data}).then((r)=>{out.r=r;});
    expect(await waitFor(()=>!!out.r),'the turn finished while hidden').toBe(true);
    expect(Array.from(out.r!.data.subarray(0,16))).toEqual(Array.from(data.subarray(48,64)));
    expect(page.requested).toBe(0);
  });
});
