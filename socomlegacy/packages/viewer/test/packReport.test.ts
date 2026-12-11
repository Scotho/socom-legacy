import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {DataTexture} from 'three';
import {hdMenusApplier} from '../src/frontEnd';
import {HdPackRuntime,HdPayloadMissing,HdTextureRegistry,HD_LIMITS,HD_OUTCOMES,hdPayloadOutcome,HdRefusal,type HdEntry,type HdManifest,type HdOutcome} from '../src/hdTexturePack';
import {HdServedPack,HD_ROOT} from '../src/hdTexturePackServed';
import type {RatioSnapshot} from '../src/matchViewport';
import {PACK_REPORT_APPLIES_ADAPTATION,PACK_REPORT_EVENTS_ADAPTATION,PACK_REPORT_OUTCOME_ORDER,PackReport,menusHdWhy,renderScaleLine,reportText,type PackLiveCounts,type RenderScaleFacts} from '../src/packs/packReport';
import {textureChoiceKeeper} from '../src/packs/pagePacks';
import {sha256} from '../src/texturePack';

/**
 * HD-DIAG (the owner, 2026-12-08: a partial HD application or a failure, logged; a playtest instrument, a browser
 * adaptation, product track): the recorder of the HD pack applies and the page events around them, its status line and its
 * text report, and the runtime counting why each texture kept its original.
 */
const image=(w:number,h:number,px:number[])=>({width:w,height:h,data:new Uint8ClampedArray(Array.from({length:w*h},()=>px).flat())});
const keyOf=(r:{data:Uint8ClampedArray})=>sha256(new Uint8Array(r.data.buffer,r.data.byteOffset,r.data.byteLength));
async function entry(src:ReturnType<typeof image>,out:ReturnType<typeof image>,file='0.png'):Promise<HdEntry>{
  return {key:await keyOf(src),width:src.width,height:src.height,file,format:'png',outWidth:out.width,outHeight:out.height,
    bytes:out.data.length,sha256:await keyOf(out),tier:'A',source:'deadbeef-0000abcd'};
}
const manifest=(entries:HdEntry[]):HdManifest=>({format:'s2u-hd-texture-pack',version:1,localOnly:true,game:'SCUS-97275',name:'HD test',
  method:'pcsx2 replacements',entries,totalBytes:[...new Map(entries.map(e=>[e.file,e.bytes])).values()].reduce((n,b)=>n+b,0)});
const texture=(r:ReturnType<typeof image>)=>new DataTexture(r.data,r.width,r.height);

const counts=(o:Partial<Record<HdOutcome,number>>={}):Record<HdOutcome,number>=>({applied:0,cap:0,missing:0,decode:0,hash:0,size:0,held:0,other:0,...o});
function snap(matched:number,applied:number,pending:number,o:Partial<Record<HdOutcome,number>>={},extra:{capUsed?:number|null;errors?:Record<string,number>}={}):PackLiveCounts{
  return {matched,applied,pending,outcomes:{counts:counts(o),errors:extra.errors??{},capUsed:extra.capUsed??null,cap:HD_LIMITS.appliedBytes}};
}
const HD=`hd:${'a'.repeat(64)}`;
const INFO={packId:'ab'.repeat(32),name:'HD pack 1.2'};
const MIB=1024*1024;
function rig(){
  let t=1000;const lines:string[]=[];
  const r=new PackReport({now:()=>t,log:(line)=>{lines.push(line);}});
  return {r,lines,at:(ms:number)=>{t=ms;}};
}

describe('the HD pack report: an apply and its outcomes',()=>{
  it('an apply with every outcome kind yields the right counts and status line',()=>{
    const {r,lines,at}=rig();
    r.choiceRead(HD,{hinted:true});
    r.setContext('match-mount','MP51');
    let live=snap(2103,620,1483);
    r.applyStart(INFO,()=>live);
    expect(r.status()).toBe('HD textures: applying, 620 of 2,103.');
    at(13300);
    live=snap(2103,2085,0,{applied:2085,cap:12,missing:1,decode:1,hash:1,size:1,held:1,other:1},{capUsed:1535*MIB,errors:{TypeError:2}});
    r.applyEnd('done',live);
    expect(r.status()).toBe('HD textures: 2,085 of 2,103 applied. 12 skipped: memory limit. 5 failed. 1 held by another drawer.');
    const text=r.report();
    expect(text).toContain('#1 match-mount MP51');
    expect(text).toContain('for 12.3 s | done');
    expect(text).toContain('named 2,103, applied 2,085, kept original 18, unfinished 0');
    expect(text).toContain('this apply: applied 2,085 | skipped at the memory limit 12 | payload missing from the pack 1 | read or decode failed 1 | hash mismatch 1 | wrong size 1 | held by another drawer 1 | other failure 1');
    expect(text).toContain('error classes: TypeError 2');
    expect(r.applies()).toHaveLength(1);
    expect(lines.some((l)=>l.startsWith('[hd] ')&&l.includes('2,085 of 2,103 applied'))).toBe(true);
  });
  it('a partial apply reads as partial',()=>{
    const {r}=rig();
    r.choiceRead(HD,{hinted:true});
    let live=snap(0,0,100);
    r.applyStart(INFO,()=>live);
    live=snap(100,60,0,{applied:60,cap:40},{capUsed:1500*MIB});
    r.applyEnd('done',live);
    expect(r.status()).toBe('HD textures: 60 of 100 applied. 40 skipped: memory limit.');
    expect(r.report()).toContain('partial: 40 of 100 kept their original');
  });
  it('the cap skip names the applied bytes and the cap',()=>{
    const {r}=rig();
    r.applyStart(INFO,()=>snap(0,0,10));
    r.applyEnd('done',snap(10,4,0,{applied:4,cap:6},{capUsed:1535*MIB}));
    expect(r.report()).toContain('memory limit: 1535.0 MiB applied or loading of the 1536.0 MiB cap');
  });
  it('an apply that changed nothing (no texture it names) is not kept',()=>{
    const {r,lines}=rig();
    r.applyStart(INFO,()=>snap(5,5,3,{applied:5}));
    r.applyEnd('done',snap(5,5,0,{applied:5}));
    expect(r.applies()).toHaveLength(0);
    expect(lines).toEqual([]);
  });
  it('the outcome order names every outcome the runtime counts',()=>{
    expect([...PACK_REPORT_OUTCOME_ORDER].sort()).toEqual([...HD_OUTCOMES].sort());
  });
});

describe('the HD pack report: the choice and the page',()=>{
  it('a failed choice read reads as off with its reason',()=>{
    const {r,lines}=rig();
    r.choiceRead(HD,{hinted:true});
    const e=new Error('C:\\Users\\someone\\db gone');e.name='UnknownError';
    r.choiceRead(null,{hinted:true,failed:e});
    expect(r.status()).toBe('HD textures: off (the pack choice could not be read).');
    const text=r.report();
    expect(text).toContain('choice-read-failed: the stored choice could not be read (UnknownError); the choice went to Original');
    expect(text).toContain('read 2 times, 1 failed');
    expect(text).not.toContain('someone');
    expect(lines.some((l)=>l.startsWith('[hd] choice-read-failed'))).toBe(true);
  });
  it('the status line for off, another pack, chosen and refused',()=>{
    const {r}=rig();
    r.choiceRead(null,{hinted:false});
    expect(r.status()).toBe('HD textures: off.');
    r.choiceRead(`texture:MP51:${'b'.repeat(64)}`,{hinted:true});
    expect(r.status()).toBe('HD textures: off (another texture pack is chosen).');
    r.choiceRead(HD,{hinted:true});
    expect(r.status()).toBe('HD textures: chosen. They apply when a match loads.');
    r.packRefused('the HD pack is not installed (add it in Home > Experiments > Mods)');
    expect(r.status()).toBe('HD textures: not applied (the HD pack is not installed (add it in Home > Experiments > Mods)).');
  });
  it('after the match ends the last counts are shown as the last match',()=>{
    const {r}=rig();
    r.choiceRead(HD,{hinted:true});
    r.applyStart(INFO,()=>snap(0,0,10));
    const last=snap(10,10,0,{applied:10});
    r.applyEnd('done',last);
    r.packOff(last);
    expect(r.status()).toBe('HD textures: 10 of 10 applied. (last match)');
  });
  it('an unfinished apply superseded by another is counted',()=>{
    const {r}=rig();
    r.applyStart(INFO,()=>snap(50,10,40,{applied:10}));
    r.applyStart(INFO,()=>snap(0,0,50));
    const [first]=r.applies();
    expect(first?.ended).toBe('superseded');
    expect(first?.unfinished).toBe(40);
    expect(r.report()).toContain('apply-unfinished: apply 1 ended (superseded) with 40 textures unfinished');
  });
  it('an apply cut short by the match ending counts its unfinished textures',()=>{
    const {r}=rig();
    r.applyStart(INFO,()=>snap(0,0,30));
    r.applyEnd('disposed',snap(30,12,18,{applied:12}));
    expect(r.applies()[0]?.unfinished).toBe(18);
    expect(r.report()).toContain('apply 1 ended (disposed) with 18 textures unfinished');
  });
  it('the page hidden during an apply is counted with its hidden time',()=>{
    const {r,at}=rig();
    r.applyStart(INFO,()=>snap(0,0,10));
    at(2000);r.visibility(true);
    at(6500);r.visibility(false);
    at(7000);r.applyEnd('done',snap(10,10,0,{applied:10}));
    const text=r.report();
    expect(text).toContain('page hidden 1 times, 4.5 s in all: hidden +1.0 s, shown +5.5 s');
    expect(text).toContain('page-shown: the page was shown again after 4.5 s hidden');
  });
  it('a discarded tab, a lost context and a menus surface given up are events',()=>{
    const {r}=rig();
    r.discarded();
    r.graphics('webglcontextlost','WebGL2');
    r.graphics('webglcontextlost','WebGL2');
    r.menusSurface(JSON.stringify({v:1,s:'front',lv:'L3',why:'loss-limit',r:'ANGLE (C:\\drivers\\x.dll)'}));
    r.menusHd(false,menusHdWhy({perf:false,choiceHd:true,down:true,gpu:true}));
    const text=r.report();
    expect(text).toContain('discarded before this load: yes');
    expect(text).toContain('graphics x2: webglcontextlost (WebGL2)');
    expect(text).toContain('menus-surface: the front menus GPU surface was given up (L3 loss-limit)');
    expect(text).toContain('menus HD: off (the menus GPU surface is down or withheld)');
    expect(text).not.toContain('drivers');
  });
  it('MENUS-SURFACE-RETRY: the menus surface retry, its restore, a failed retry and a restored surface given up again are menus-surface events',()=>{
    const {r,lines}=rig();
    r.menusSurfaceRetry('front','retry','page-shown');
    r.menusSurfaceRetry('front','restored');
    expect(lines).toEqual([]);                                           // neither is a failure: nothing logged
    r.menusSurfaceRetry('front','retry','match-return');
    r.menusSurfaceRetry('front','failed','L4 no-webgl2');
    r.menusSurfaceRetry('front','spent','L3 loss-limit');
    r.menusSurfaceRetry('front','retry','C:\\Users\\x');                // not an enum word: never in the report
    const text=r.report();
    expect(text).toContain('menus-surface: retry (page-shown): a fresh front menus GPU surface is built (no retry left after it this page)');
    expect(text).toContain('menus-surface: restored: the fresh front menus GPU surface draws on the GPU; the menus HD may come back');
    expect(text).toContain('menus-surface: retry (match-return): a fresh front menus GPU surface is built');
    expect(text).toContain('menus-surface: retry failed (L4 no-webgl2): the front menus stay on the original picture until the page is reloaded');
    expect(text).toContain('menus-surface: given up again after its retry (L3 loss-limit): the front menus stay on the original picture until the page is reloaded');
    expect(text).toContain('menus-surface: retry (-): a fresh front menus GPU surface is built');
    expect(text).not.toContain('Users');
    expect(lines.filter((l)=>l.startsWith('[hd] menus-surface: retry failed (L4 no-webgl2)'))).toHaveLength(1);
    expect(lines.filter((l)=>l.startsWith('[hd] menus-surface: given up again after its retry'))).toHaveLength(1);
    expect(lines).toHaveLength(2);
    expect(r.events().map((e)=>e.kind)).toEqual(['menus-surface','menus-surface','menus-surface','menus-surface','menus-surface','menus-surface']);
  });
  it('the rings are bounded',()=>{
    const {r,at}=rig();
    for(let i=1;i<=30;i++){r.applyStart(INFO,()=>snap(0,0,1));r.applyEnd('done',snap(i,i,0,{applied:i}));}
    for(let i=0;i<70;i++){at(2000+i*10);r.visibility(i%2===0);}
    expect(r.applies()).toHaveLength(PACK_REPORT_APPLIES_ADAPTATION);
    expect(r.applies().at(-1)?.n).toBe(30);
    expect(r.events()).toHaveLength(PACK_REPORT_EVENTS_ADAPTATION);
  });
});

/**
 * RENDER-SCALE-LINE (a browser adaptation and playtest instrument, product track): players report the HD pack going after a
 * tab-out with the resolution left low; the report says where the dynamic render scale stands and why it last moved.
 */
describe('the HD pack report: the render scale line',()=>{
  const scale=(o:Partial<RatioSnapshot>={}):RatioSnapshot=>({ratio:0.5,cap:1,floor:0.5,lastStep:{direction:'down',steps:-2,cause:'panic',at:313_400,from:0.6,to:0.5},
    side:'pixels',startedAt:1000,now:320_000,shownAt:null,holdUntil:null,dynamic:true,...o});
  const facts=(o:Partial<RenderScaleFacts>={}):RenderScaleFacts=>({scale:scale(),width:640,height:400,preset:'auto',resolved:'balanced',probeSaved:false,
    backend:'webgl2',demoted:false,...o});
  const line=(text:string):string|undefined=>text.split('\n').find((l)=>l.startsWith('render scale: '));
  it('outside a match the line says so',()=>{
    const {r}=rig();
    expect(line(r.report())).toBe('render scale: no match running (the dynamic render scale runs only in a match)');
    expect(renderScaleLine(null)).toBe('render scale: no match running (the dynamic render scale runs only in a match)');
  });
  it('in a match: the ratio, the cap, the floor, the size, the preset, the probe, the last step, the side test and the renderer',()=>{
    const {r}=rig();
    r.setRenderScale(()=>facts());
    const text=r.report();
    expect(line(text)).toBe('render scale: 0.50 of cap 1.00, floor 0.50 (640 x 400) | preset Automatic -> Balanced, probe saved: no | last step: panic -2 at +312.4 s | side test: pixels | renderer: WebGL2 (demoted: no) | dynamic: on');
    const L=text.split('\n');
    expect(L.indexOf(line(text)!)).toBe(L.findIndex((l)=>l.startsWith('status: '))+1);   // right under the status line
  });
  it('with a demoted renderer and a saved probe, no step yet and the side test not run',()=>{
    const {r}=rig();
    r.setRenderScale(()=>facts({scale:scale({lastStep:null,side:'unknown'}),resolved:null,probeSaved:true,demoted:true}));
    expect(line(r.report())).toBe('render scale: 0.50 of cap 1.00, floor 0.50 (640 x 400) | preset Automatic -> the device class start, probe saved: yes | last step: none | side test: not judged | renderer: WebGL2 (demoted: yes) | dynamic: on');
  });
  it('a named preset, a climb, a side test that found nothing, WebGPU and the unknowns as dashes',()=>{
    const s=scale({ratio:1.2,cap:1.5,floor:0.75,side:'not-pixels',lastStep:{direction:'up',steps:1,cause:'climb',at:5000,from:1.125,to:1.2}});
    expect(renderScaleLine(facts({scale:s,preset:'quality',resolved:null,probeSaved:null,backend:'webgpu',demoted:null,width:null,height:null})))
      .toBe('render scale: 1.20 of cap 1.50, floor 0.75 (- x -) | preset Quality, probe saved: - | last step: climb +1 at +4.0 s | side test: not-pixels | renderer: WebGPU (demoted: -) | dynamic: on');
  });
  // RENDER-SCALE-CLIMB (a browser adaptation): the Dynamic resolution switch, as the governor holds it; a probe named by its cause.
  it('the line ends with the Dynamic resolution switch, on or off; a probe is named as one',()=>{
    expect(renderScaleLine(facts({scale:scale({dynamic:false})}))).toMatch(/ \| dynamic: off$/);
    expect(renderScaleLine(facts())).toMatch(/ \| dynamic: on$/);
    expect(renderScaleLine(facts({scale:scale({lastStep:{direction:'up',steps:1,cause:'probe',at:5000,from:0.5,to:0.55}})}))).toContain('| last step: probe +1 at +4.0 s |');
  });
  it('the facts are read back for the settings readout: the reader while a match runs, none outside it or when it fails',()=>{
    const {r}=rig();
    expect(r.renderScaleFacts()).toBeNull();
    const off=r.setRenderScale(()=>facts({width:1440,height:810}));
    expect(r.renderScaleFacts()).toMatchObject({width:1440,height:810,scale:{ratio:0.5,cap:1}});
    off();
    expect(r.renderScaleFacts()).toBeNull();
    r.setRenderScale(()=>{throw new Error('gone');});
    expect(r.renderScaleFacts()).toBeNull();
  });
  // PROBE-EXPIRY (a browser adaptation): a saved probe result says how old it is; the record honoured is always this release.
  it('the probe words: yes with its age and this release, no, and a dash when unknown',()=>{
    const D=24*60*60*1000;
    expect(renderScaleLine(facts({probeSaved:true,probeAgeMs:3*D+60_000}))).toContain(', probe saved: yes (3 days ago, this release) |');
    expect(renderScaleLine(facts({probeSaved:true,probeAgeMs:D}))).toContain(', probe saved: yes (1 day ago, this release) |');
    expect(renderScaleLine(facts({probeSaved:true,probeAgeMs:5_000}))).toContain(', probe saved: yes (less than a day ago, this release) |');
    expect(renderScaleLine(facts({probeSaved:false,probeAgeMs:null}))).toContain(', probe saved: no |');
    expect(renderScaleLine(facts({probeSaved:null,probeAgeMs:null}))).toContain(', probe saved: - |');
    expect(renderScaleLine(facts({probeSaved:true}))).toContain(', probe saved: yes |');   // no age given: the older wording
    expect(renderScaleLine(facts({probeSaved:true,probeAgeMs:3*D,probeHow:'sustained'}))).toContain(', probe saved: yes (3 days ago, this release) (sustained) |');
    expect(renderScaleLine(facts({probeSaved:true,probeAgeMs:3*D,probeHow:'window'}))).toContain(', probe saved: yes (3 days ago, this release) |');
  });
  it('a step after the page was shown again says how long after; one before it does not',()=>{
    expect(renderScaleLine(facts({scale:scale({shownAt:310_300})}))).toContain('| last step: panic -2 at +312.4 s, 3.1 s after page-shown |');
    expect(renderScaleLine(facts({scale:scale({shownAt:320_000})}))).toContain('| last step: panic -2 at +312.4 s |');
  });
  it('the match ending takes its reader off; an older reader let go never takes off a newer one; a failing reader says so',()=>{
    const {r}=rig();
    const offOld=r.setRenderScale(()=>facts());
    const offNew=r.setRenderScale(()=>facts({preset:'performance',resolved:null}));
    offOld();
    expect(line(r.report())).toContain('| preset Performance,');
    offNew();
    expect(line(r.report())).toBe('render scale: no match running (the dynamic render scale runs only in a match)');
    r.setRenderScale(()=>{throw new Error('C:\\Users\\someone gone');});
    expect(line(r.report())).toBe('render scale: unreadable');
  });
  it('the line holds numbers and plain words only, whatever the reader gives',()=>{
    const {r}=rig();
    r.setRenderScale(()=>facts({preset:'C:\\Users\\someone',resolved:'someone@example.com',backend:'/home/someone',width:Number.NaN}));
    const l=line(r.report())!;
    expect(l).not.toMatch(/someone|@|\\|\//);
    expect(l).toContain('(- x 400)');
  });
});

describe('the HD pack report: privacy',()=>{
  it('the report holds no address, path, URL or profile field, whatever it is fed',()=>{
    const {r}=rig();
    r.setEnv(()=>({build:'0.4.41',backend:'webgpu',deviceClass:'desktop',userAgent:'Mozilla/5.0 (X11; Linux x86_64) Test/1.0 someone@example.com',deviceMemory:8}));
    r.setContext('match-mount','C:\\Users\\someone');
    r.choiceRead(HD,{hinted:true});
    r.applyStart({packId:'not hex',name:'someone@example.com C:\\Users\\someone\\pack /home/someone/x https://example.com/a?b'},()=>snap(0,0,1));
    const e=new Error('at file:///C:/Users/someone/app.js');e.name='bad name with spaces';
    r.applyEnd('done',snap(1,0,0,{decode:1},{errors:{'C:\\x':1}}));
    r.choiceRead(null,{hinted:true,failed:e});
    r.packRefused('/Users/someone/pack is missing at someone@example.com');
    const text=r.report();
    expect(text).not.toMatch(/@/);
    expect(text).not.toMatch(/[A-Za-z]:[\\/]|\\|\/(home|Users)\/|file:|:\/\//);
    for(const w of ['someone','persona','town','host','account','password']) expect(text.toLowerCase()).not.toContain(w);
    expect(text).toContain('Mozilla/5.0');
  });
  it('reportText keeps plain words and replaces an address, a path and a URL by their kind',()=>{
    expect(reportText('the HD pack is not installed')).toBe('the HD pack is not installed');
    expect(reportText('a@b.c x')).toBe('<email> x');
    expect(reportText('C:\\a\\b y')).toBe('<path> y');
    expect(reportText('https://x.test/y z')).toBe('<url> z');
  });
});

describe('the menus HD reason',()=>{
  it('names why the menus draw without the HD pack, and none while they draw with it',()=>{
    expect(menusHdWhy({perf:false,choiceHd:false,down:false,gpu:true})).toBe('no HD pack chosen');
    expect(menusHdWhy({perf:false,choiceHd:true,down:true,gpu:true})).toBe('the menus GPU surface is down or withheld');
    expect(menusHdWhy({perf:false,choiceHd:true,down:false,gpu:false})).toBe('the menus GPU drawer is off by its switch');
    expect(menusHdWhy({perf:false,choiceHd:true,down:false,gpu:true})).toBeNull();
    expect(menusHdWhy({perf:true,choiceHd:false,down:true,gpu:false})).toBeNull();
  });
});

describe('the runtime counts why each texture kept its original',()=>{
  it('a real apply with a missing payload and a hash mismatch counts those two reasons, its skip words unchanged',async()=>{
    const a=image(2,2,[1,2,3,255]),b=image(2,2,[4,5,6,255]),hd=image(4,4,[1,2,3,255]),other=image(4,4,[9,9,9,255]);
    const registry=new HdTextureRegistry();
    const runtime=new HdPackRuntime(registry,async e=>{if(e.file==='0.png')throw new HdPayloadMissing('0.png is not in the imported pack');return other;});
    registry.register(texture(a),a);registry.register(texture(b),b);
    const r=await runtime.setPack(manifest([await entry(a,hd,'0.png'),await entry(b,hd,'1.png')]));
    expect(r.applied).toBe(0);
    expect(runtime.outcomes().counts).toEqual(counts({missing:1,hash:1}));
    expect(r.skipped.map(s=>s.reason).sort()).toEqual(['payload hash does not match its entry','payload unavailable (0.png is not in the imported pack)']);
    expect(runtime.pendingCount).toBe(0);
  });
  it('a load that throws a plain error is a read or decode failure, counted with its class name only; an applied one is counted',async()=>{
    const a=image(2,2,[1,2,3,255]),b=image(2,2,[4,5,6,255]),hd=image(4,4,[1,2,3,255]);
    const registry=new HdTextureRegistry();
    const runtime=new HdPackRuntime(registry,async e=>{if(e.file==='0.png')throw new TypeError('C:\\x boom');return hd;});
    registry.register(texture(a),a);registry.register(texture(b),b);
    await runtime.setPack(manifest([await entry(a,hd,'0.png'),await entry(b,hd,'1.png')]));
    expect(runtime.outcomes().counts).toEqual(counts({decode:1,applied:1}));
    expect(runtime.outcomes().errors).toEqual({TypeError:1});
    expect(runtime.outcomes().cap).toBe(HD_LIMITS.appliedBytes);
    await runtime.setPack(null);
    expect(runtime.outcomes().counts).toEqual(counts());
  });
  it('a payload failure is classed: missing, over its size, else a read or decode failure',()=>{
    expect(hdPayloadOutcome(new HdPayloadMissing('0.png is not in the imported pack'))).toBe('missing');
    expect(hdPayloadOutcome(new HdRefusal('0.png is missing'))).toBe('missing');
    expect(hdPayloadOutcome(new Error('0.png is over its entry\u2019s size'.replace('\u2019','\u0027')))).toBe('size');
    expect(hdPayloadOutcome(new Error('DDS: truncated image data'))).toBe('decode');
  });
});

describe('the served pack tells the report its applies',()=>{
  /** A served pack of one DDS entry (as `test/hdTexturePackServed.test.ts` builds it). */
  async function served(){
    const leaf=image(2,2,[40,90,30,128]),hd=image(8,8,[45,100,35,120]);
    const hashOf=(d:Uint8ClampedArray)=>sha256(new Uint8Array(d.buffer,d.byteOffset,d.byteLength));
    const m:HdManifest={format:'s2u-hd-texture-pack',version:1,localOnly:true,game:'SCUS-97275',name:'HD test',method:'test',totalBytes:hd.data.length,
      entries:[{key:await hashOf(leaf.data),width:2,height:2,file:'0.dds',format:'dds',outWidth:8,outHeight:8,bytes:hd.data.length,sha256:await hashOf(hd.data),tier:'A',source:'x-y-00001113.dds'}]};
    const dds=new Uint8Array(128+hd.data.length),v=new DataView(dds.buffer);dds.set([0x44,0x44,0x53,0x20]);
    v.setUint32(4,124,true);v.setUint32(12,8,true);v.setUint32(16,8,true);v.setUint32(76,32,true);v.setUint32(80,0x41,true);v.setUint32(88,32,true);
    v.setUint32(92,0xff,true);v.setUint32(96,0xff00,true);v.setUint32(100,0xff0000,true);v.setUint32(104,0xff000000,true);dds.set(hd.data,128);
    const mbytes=new TextEncoder().encode(JSON.stringify(m)),id=await sha256(mbytes);
    const files=new Map<string,Uint8Array>([[HD_ROOT+'current.json',new TextEncoder().encode(JSON.stringify({version:1,packId:id}))],[`${HD_ROOT}${id}/manifest.json`,mbytes],[`${HD_ROOT}${id}/0.dds`,dds]]);
    const fetcher=async(url:string)=>{const f=files.get(url);return f?new Response(f.slice().buffer as ArrayBuffer):new Response('',{status:404});};
    return {leaf,fetcher,id};
  }
  it('one apply, done, with its counts; the pack off ends the live counts',async()=>{
    const {leaf,fetcher,id}=await served(),registry=new HdTextureRegistry(),{r}=rig();
    registry.register(texture(leaf),leaf);
    const pack=new HdServedPack(fetcher,()=>undefined,registry,null,{},{report:r});
    r.choiceRead(HD,{hinted:true});
    await pack.setEnabled(true);
    expect(r.applies()).toHaveLength(1);
    expect(r.applies()[0]).toMatchObject({ended:'done',pack:'HD test',packId:id.slice(0,12)});
    expect(r.status()).toBe('HD textures: 1 of 1 applied.');
    await pack.dispose();
    expect(r.status()).toBe('HD textures: 1 of 1 applied. (last match)');
  });
  it('a failing decode is counted as a read or decode failure',async()=>{
    const {leaf,fetcher}=await served(),registry=new HdTextureRegistry(),{r}=rig();
    registry.register(texture(leaf),leaf);
    const pack=new HdServedPack(fetcher,()=>undefined,registry,null,{dds:async()=>{throw new Error('DDS: truncated image data');}},{report:r});
    await pack.setEnabled(true);
    expect(pack.runtime.skipped()[0]!.reason).toBe('payload unavailable (DDS: truncated image data)');
    expect(r.status()).toBe('HD textures: 0 of 1 applied. 1 failed.');
  });
  it('a refused pack is told to the report',async()=>{
    const {r}=rig();
    const pack=new HdServedPack(async()=>new Response('',{status:404}),()=>undefined,new HdTextureRegistry(),null,{},{storeOnly:true,report:r});
    await pack.setEnabled(true);
    expect(r.events().map(e=>e.kind)).toEqual(['pack-refused']);
    expect(r.status()).toBe('HD textures: not applied (the HD pack is not installed (add it in Home > Experiments > Mods)).');
  });
});

describe('the menus HD gate tells its answer',()=>{
  it('hdMenusApplier tells its note the gate answer once a call, asking the gate no more often than before',()=>{
    let asks=0;const notes:boolean[]=[];
    const apply=hdMenusApplier({on:()=>{asks++;return false;},running:()=>true,choice:()=>null,load:async()=>({set:()=>undefined}),note:(on)=>{notes.push(on);}});
    apply();
    expect(notes).toEqual([false]);
    expect(asks).toBe(1);
  });
});

describe('the wiring (source inspection)',()=>{
  it('the match passes the page report to its HD pack and names the map at each world',()=>{
    const mm=readFileSync(new URL('../src/matchMount.ts',import.meta.url),'utf8');
    expect(mm).toMatch(/const packReport = installPagePackReport\(pageDeviceClass\);/);
    expect(mm).toMatch(/\{ storeOnly: true, report: packReport, runtime: \{ opaqueGuard: \(\) => true, frames: packFrames \} \}/);
    expect(mm).toMatch(/packReport\.setContext\('match-mount', m\.name\);/);
  });
  it('the match hands the page report its render scale reader, read from the governor snapshot, and takes it off at the teardown',()=>{
    const mm=readFileSync(new URL('../src/matchMount.ts',import.meta.url),'utf8');
    expect(mm).toMatch(/const offRenderScale = packReport\.setRenderScale\(\(\) => \(\{ scale: adaptiveRatio\.snapshot\(\),/);
    expect(mm).toMatch(/\n\s+offRenderScale\(\);/);
  });
  it('the front end notes the menus HD gate and the front surface given up',()=>{
    const fe=readFileSync(new URL('../src/frontEnd.ts',import.meta.url),'utf8');
    expect(fe).toMatch(/note: \(on\) => \{ pagePackReport\(\)\.menusHd\(on, on \? null : menusHdWhy\(/);
    expect(fe).toMatch(/fallback: \(row\) => \{ pagePackReport\(\)\.menusSurface\(row\);/);
  });
  it('the page keeper hands the page report to the choice keeper',()=>{
    const pp=readFileSync(new URL('../src/packs/pagePacks.ts',import.meta.url),'utf8');
    expect(pp).toMatch(/textureChoiceKeeper\(\{flags,read:stored,report:pagePackReport\(\)\}\)/);
  });
});

describe('the choice keeper tells the report a failed read',()=>{
  it('a read that throws sets the choice to Original, as before, and is told as a failed read',async()=>{
    const {r}=rig();
    const flags={get:()=>'1',set:()=>undefined,remove:()=>undefined};
    let fail=false;
    const keeper=textureChoiceKeeper({flags,read:async()=>{if(fail)throw new Error('gone');return HD;},channel:()=>null,report:r});
    await keeper.ready;
    expect(keeper.get()).toBe(HD);
    fail=true;await keeper.refresh();
    expect(keeper.get()).toBeNull();
    expect(r.status()).toBe('HD textures: off (the pack choice could not be read).');
    keeper.dispose();
  });
});
