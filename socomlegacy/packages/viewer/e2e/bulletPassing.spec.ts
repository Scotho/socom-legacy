import {test} from './independentClients';
import {validationMaps} from './validationMaps';
import {expect,type Page} from '@playwright/test';
import {spawn,type ChildProcess} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {localPort} from './ports';
import {turnTo} from './turnWithinLaw';
import {unlockAudioWithoutLock} from './audioUnlock';
import type {} from '../src/hook';
/**
 * LATER 644 (research 81, "A round passing", §5; product track, a test -- no game behaviour changes): another player's
 * round passing the page's player plays `.BUL_PASSING`, on two `/testroom` pages of opposite sides in a networked match
 * (Online = Local, this run's own server, `./bulletPassingServer`). The original's rule, `FUN_00598000` as research 81
 * reads it: the round's segment (`from` to `tracerTo ?? to`, `../src/matchFirearm` `roundEffects`) strictly under 20
 * units from the listener's feet, its nearest point strictly inside the segment, never at either end (`FUN_00308b00`),
 * and never for one's own rounds. The cases, on one line of A's M4A1 (item 54):
 * - **mid**: B stands `BESIDE` units off the round's line half way along it: B hears one a round, A none;
 * - **own**: A's own rounds, within mid's counts: A none throughout, and none taken to its passing test;
 * - **wide**: B stands `WIDE` units off the line half way along it, past the 20: B none;
 * - **past-end**: B stands beyond the round's end on its ground track, the end `PAST_BEYOND` units off (from the round's
 *   measured landing), in reach but the nearest point the segment's end: B none;
 * - **behind-muzzle**: B stands behind A's muzzle -- on the line's ground track, else beside it -- far enough back that the
 *   nearest point is clearly the segment's start (the pitch projects B's height under the muzzle forward), the muzzle
 *   still in reach (`BEHIND_REACH`), and clear of A's body (`BODY_CLEAR`): B none;
 * - **sd-far** (when the map gives the room): A's M4A1 SD (item 62) from past 9 m, past B half way: B hears it go by.
 *   Where no line on the map gives it, or a round strays off it, the case is skipped, said so.
 * How the players stand: the fixture's `prepare` gives A the rifle through the room's own validator and starts a round
 * (each seat at its start slot); A turns within the look's law (`./turnWithinLaw`) in first person (the eye at A's head,
 * so no eye ray from behind A runs through B) and fires one SEMI round off its controller's R1; the room's `shot` for it
 * (read off its broadcast, `shots`) is the segment B's page receives. B is respawned (`place`) at each case's stand
 * against that segment and the stand checked against its case's margin (`MARGINS`, `setup`); a line any stand of which
 * the map's floor spoils is left for the next (turn, pitch) tried. Each real round is judged against its case's margin
 * on its own segment and B's page's feet (`keep`); one outside it is a stand miss -- B is placed again against that
 * round's segment and A fires on, `CASE_STANDS` stands a case at most -- and the counts are asserted over the kept
 * rounds only, so aim spread fails as the fixture's, never as the sound's. Each case prints `BUL_PASSING <case> A=<n>
 * B=<n> rounds=<n>` (the kept rounds), `BUL_PASSING <case> misses=<n>`, and `BUL_PASSING_DROPPED <case> <deltas>` (B's
 * plays that did not sound, over the kept rounds); the misses go into the evidence. A reloads off its controller's R3
 * before a stand when its magazine is short of a stand's rounds. MP2 by default; `BULLET_PASSING_MAPS=MP2,MP7`, or `S2U_TEST_MAPS` for the
 * all-map sweep (`./validationMaps`). The served tree comes from `npm run extract-maps -- --with-streams`.
 */
const WEB=fileURLToPath(new URL('../../..',import.meta.url)),MAPS_DIR=join(WEB,'public','maps');
const DISC=process.env['SOCOM_DISC']||MAPS_DIR;
const MAPS=validationMaps((process.env['BULLET_PASSING_MAPS']||'MP2').split(',').filter(m=>/^MP\d+$/.test(m)));
const HAVE_MAPS=existsSync(join(MAPS_DIR,'index.json'))&&MAPS.every(m=>existsSync(join(MAPS_DIR,'RUN',`${m}.ZDB`)));
test.skip(!HAVE_MAPS,'maps absent: extract them with npm run extract-maps -- --with-streams');
type V3=[number,number,number];
type Shot={id:number;weapon:number;from:V3;to:V3;end?:V3;body?:number};
type Seat={id:number;team:string;feet:V3;yaw:number;kit:number[]};
type Near={t:number;distance:number};
/** A's accepted line: the room's segment, its ground track `f`, the track's right `r`, the side of it B stands on, A's feet. */
type Line={from:V3;to:V3;f:V3;r:V3;side:number;shooter:V3};
/** One round of a case: its segment, it against B's feet, the body it struck, and each page's counts over it. */
type Round={from:V3;to:V3;t:number;distance:number;pass:boolean;body:number|null;A:number;B:number;judgedA:number;drops:Record<string,number>};
/** A case's stand: the points tried in turn, and what B's feet there must give against the line. */
type Stand={label:string;points:V3[];fits:(g:Near,feet:V3)=>boolean};
const PASSING='.BUL_PASSING';
/** The rule's distance as research 81 §5 reads `FUN_00598000`: strictly under 20 units from the feet. */
const PASSING_UNITS=20;
/** How far off the round's line B stands in the mid and sd-far cases, units: clear of B's body, well inside 20. */
const BESIDE=7;
/** How far off the round's line B stands in the wide case, units: well past 20. */
const WIDE=30;
/** past-end's stand: the round's end this far from B's feet, units, as B is placed (the margins hold it to 12-15.5 set, 17 kept). */
const PAST_BEYOND=[13.5,12.5,14.5,13,14];
/**
 * behind-muzzle's stand (f9's three runs of 60c60ebf5: a stand found on the setup round sat 3 units behind the muzzle,
 * 4 from A's feet, and each real round started a hair behind it -- t 0.001 -- and struck B): the muzzle under
 * `BEHIND_REACH` from B's feet; B's feet `BODY_CLEAR` from A's on the ground, and `BESIDE_A` off the track when not
 * behind A's feet; the backs tried `BEHIND_BACKS`, on the track and the `BEHIND_SIDES` beside it.
 */
const BEHIND_REACH=19,BODY_CLEAR=6,BESIDE_A=5;
const BEHIND_BACKS=Array.from({length:23},(_,i)=>14-i*0.5),BEHIND_SIDES=[0,4,-4,6,-6,8,-8];
/** The stands a case tries at most (a stand ends at its first round outside the case's margin). */
const CASE_STANDS=4;
/** The rounds a stand may fire: A reloads before a stand when its magazine holds fewer. */
const STAND_ROUNDS=3;
/** The controller's R3 (`../src/gamepad` `PAD_BUTTON`): reload. */
const R3=11;
/** The report's medium threshold, units (`WEAPON_GLOBAL` `SoundDistanceMed`, 9 m: `@s2u/sound` `fireVariant`); sd-far's B is past it. */
const REPORT_MED_UNITS=90;
/** sd-far's least line, units: B half way along it is past `REPORT_MED_UNITS` with room either side. */
const SD_LINE_UNITS=210;
/** The controller's R1 (`../src/gamepad` `PAD_BUTTON`): fire. */
const R1=5;
/** Between two rounds, ms: past the rifle's rate and the cone's recovery. */
const ROUND_GAP_MS=800;
const M4A1=54,M4A1_SD=62;
let server:ChildProcess,request=0;
const serverTail:string[]=[];
test.beforeAll(async()=>{
 if(!HAVE_MAPS)return;
 expect(existsSync(join(MAPS_DIR,'RUN','SOUNDS','VAGSTORE.ZAR')),
  'The served tree lacks its stream archive: run npm run extract-maps -- --with-streams with SOCOM_DISC set.').toBe(true);
 server=spawn(process.execPath,['--import','tsx','packages/viewer/e2e/bulletPassingServer.ts'],{
 cwd:WEB,env:{...process.env,SOCOM_DISC:DISC,PORT:String(localPort()),MAPS:MAPS.join(',')},
 windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
 server.stdout!.on('data',b=>{serverTail.push(...String(b).split('\n').filter(Boolean));serverTail.splice(0,Math.max(0,serverTail.length-200));});
 await new Promise<void>((ok,fail)=>{const timer=setTimeout(()=>fail(Error('server startup')),60000);
 server.stdout!.on('data',b=>{if(String(b).includes('"listening"')){clearTimeout(timer);ok();}});
 server.stderr!.on('data',b=>console.error(String(b)));server.once('exit',n=>fail(Error(`server exit ${n}`)));});
});
test.afterAll(async()=>{if(server?.exitCode===null){server.kill();await new Promise<void>(r=>server.once('exit',()=>r()));}});
function ask<T>(m:Record<string,unknown>):Promise<T>{const n=++request;return new Promise<T>((ok,fail)=>{
 const receive=(r:any)=>{if(r.request!==n)return;clearTimeout(timer);server.off('message',receive);r.error?fail(Error(r.error)):ok(r as T);};
 const timer=setTimeout(()=>{server.off('message',receive);fail(Error(`fixture ${String(m['op'])} timeout`));},15000);
 server.on('message',receive);server.send({...m,request:n});
});}
const sub=(a:readonly number[],b:readonly number[]):V3=>[a[0]!-b[0]!,a[1]!-b[1]!,a[2]!-b[2]!];
const dot=(a:readonly number[],b:readonly number[])=>a[0]!*b[0]!+a[1]!*b[1]!+a[2]!*b[2]!;
const flat=(v:readonly number[])=>Math.hypot(v[0]!,v[2]!);
/** The listener's feet against a segment: where along it the nearest point falls (`t`, 0 the start), and how far it is. */
function nearest(feet:V3,from:V3,to:V3):Near{
 const d=sub(to,from),t=dot(sub(feet,from),d)/dot(d,d),c=Math.max(0,Math.min(1,t));
 const at:V3=[from[0]+d[0]*c,from[1]+d[1]*c,from[2]+d[2]*c];
 return {t:+t.toFixed(3),distance:+Math.hypot(...sub(feet,at)).toFixed(2)};
}
/** The rule as the spec states it (research 81 §5), apart from the page's code: inside the segment, under 20. */
const passes=(g:Near)=>g.t>0&&g.t<1&&g.distance<PASSING_UNITS;
const segment=(s:Shot)=>({from:s.from,to:s.end??s.to});
/** The point `k` of the way along the line, `beside` units to B's side of it, `lift` units up (the floor is picked under it). */
const along=(l:Line,k:number,beside:number,lift:number):V3=>[l.from[0]+(l.to[0]-l.from[0])*k+l.r[0]*beside*l.side,
 l.from[1]+(l.to[1]-l.from[1])*k+lift,l.from[2]+(l.to[2]-l.from[2])*k+l.r[2]*beside*l.side];
/** behind-muzzle: B's feet clear of A's body, and beside the track wherever they are not behind A's feet. */
const clearOfA=(l:Line,feet:V3)=>flat(sub(feet,l.shooter))>=BODY_CLEAR&&(dot(sub(feet,l.shooter),l.f)<=-2||Math.abs(dot(sub(feet,l.from),l.r))>=BESIDE_A);
type Case='mid'|'wide'|'past-end'|'behind-muzzle';
/**
 * Each mandatory case's margins: `setup`, B's stand against the line it is placed by; `keep`, a real round's own segment
 * against B's feet -- a round outside it is a stand miss. Each inside the rule's answer the case expects, with room.
 */
const MARGINS:Record<Case,{setup:(l:Line,g:Near,feet:V3)=>boolean;keep:(g:Near)=>boolean}>={
 mid:{setup:(_l,g)=>g.t>0.2&&g.t<0.8&&g.distance<=13,keep:g=>g.t>0.1&&g.t<0.9&&g.distance<=15},
 wide:{setup:(_l,g)=>g.t>0.2&&g.t<0.8&&g.distance>=26,keep:g=>g.t>0&&g.t<1&&g.distance>=23},
 'past-end':{setup:(_l,g)=>g.t>=1.06&&g.distance>=11.5&&g.distance<=15.5,keep:g=>g.t>=1.05&&g.distance<=17},
 'behind-muzzle':{setup:(l,g,feet)=>g.t<=-0.05&&g.distance<BEHIND_REACH&&clearOfA(l,feet),keep:g=>g.t<=-0.01&&g.distance<PASSING_UNITS},
};
/**
 * behind-muzzle's points on a line: each back and side, its feet foreseen on A's floor, kept where they fit with a margin
 * to spare (the floor under B is checked when B stands there); on the track first, then nearest it, the furthest back
 * first, two a side.
 */
function behindPoints(l:Line):V3[]{
 const out:V3[]=[];
 for(const side of BEHIND_SIDES){
  let kept=0;
  for(const back of BEHIND_BACKS){
   if(kept>=2)break;
   const x=l.from[0]-l.f[0]*back+l.r[0]*side*l.side,z=l.from[2]-l.f[2]*back+l.r[2]*side*l.side,floor:V3=[x,l.shooter[1],z];
   const g=nearest(floor,l.from,l.to);
   if(g.t<=-0.07&&g.distance<BEHIND_REACH-0.5&&clearOfA(l,floor)){out.push([x,l.from[1],z]);kept++;}
  }
 }
 return out;
}
/** A case's points on a line, tried in turn: the first B's feet fit the case's `setup` margin at is its stand. */
function casePoints(c:Case,l:Line):V3[]{
 if(c==='mid')return [BESIDE,BESIDE-1,BESIDE+1].map(w=>along(l,0.5,w,2));
 if(c==='wide')return [WIDE,WIDE+2,WIDE-1].map(w=>along(l,0.5,w,2));
 if(c==='past-end')return PAST_BEYOND.map((k):V3=>[l.to[0]+l.f[0]*k,l.to[1]+2,l.to[2]+l.f[2]*k]);
 return behindPoints(l);
}
/** A line from a round's own segment, on the side and with A's feet of the line before it. */
function lineOf(from:V3,to:V3,was:Line):Line{
 const ahead=sub(to,from),run=flat(ahead)||1,f:V3=[ahead[0]/run,0,ahead[2]/run];
 return {from,to,f,r:[-f[2],0,f[0]],side:was.side,shooter:was.shooter};
}
const count=(p:Page,name:string)=>p.evaluate(n=>window.__viewer.audio().byName[n]??0,name);
const judged=(p:Page)=>p.evaluate(()=>window.__viewer.audio().events.passing??0);
const dropped=(p:Page)=>p.evaluate(()=>({...window.__viewer.audio().dropped}) as Record<string,number>);
const shotsOf=(p:Page)=>p.evaluate(()=>window.__viewer.fire().shots);
const feetOf=(p:Page)=>p.evaluate(()=>window.__viewer.feet() as V3|null);
async function button(p:Page,index:number,down:boolean){
 await p.evaluate(({index,down})=>{const pad=(window as any).bulletTestPad;pad.buttons[index].pressed=down;pad.buttons[index].value=down?1:0;},{index,down});
}
for(const map of MAPS)test(`${map}: another's round within 20 units mid-segment plays .BUL_PASSING; one's own, one wide, past the end or behind the muzzle does not`,async({clientContext},info)=>{
 test.setTimeout(900000);
 const pages:Page[]=[],errors:string[]=[],evidence:unknown[]=[];
 let stage='pages';
 /** One SEMI round off `a`'s R1 (held until its kit fires, then let go) and the room's `shot` for it. */
 async function fireOne(a:Page,id:number):Promise<Shot>{
  await ask({op:'shots',map});
  const before=await shotsOf(a);
  await button(a,R1,true);
  try{await expect.poll(()=>shotsOf(a),{timeout:15000,message:`${stage}: the shooter's kit fired no round`}).toBeGreaterThan(before);}
  finally{await button(a,R1,false);}
  const seen:Shot[]=[];let refused:unknown=null;
  for(const until=Date.now()+10000;Date.now()<until&&!seen.length;){
   const r=await ask<{shots:Shot[];refused:unknown}>({op:'shots',map});
   refused=r.refused;seen.push(...r.shots.filter(s=>s.id===id));
   if(!seen.length)await a.waitForTimeout(100);
  }
  expect(seen.length,`${stage}: the room took no round from seat ${id}; its refusals ${JSON.stringify(refused)}`).toBeGreaterThan(0);
  await a.waitForTimeout(ROUND_GAP_MS);
  return seen[0]!;
 }
 /** Respawns seat `id` at `at` and waits for its page's feet there; the page's feet after. */
 async function place(p:Page,id:number,at:V3,yaw:number):Promise<V3>{
  const r=await ask<{seat:Seat}>({op:'place',map,id,at,yaw});
  const want=r.seat.feet;
  await expect.poll(async()=>{const f=await feetOf(p);return f?flat(sub(f,want)):Infinity;},{timeout:15000,message:`${stage}: the page's feet at the placed seat`}).toBeLessThan(1);
  await p.waitForTimeout(600);
  return (await feetOf(p))!;
 }
 /** The shooter's page armed: `weapon` in the hand, a full magazine, SEMI, first person; it is the front window. */
 async function arm(a:Page,weapon:number){
  await expect.poll(()=>a.evaluate(()=>window.__viewer.loadout().loadout[0]),{timeout:30000}).toBe(weapon);
  await expect.poll(()=>a.evaluate(()=>{const m=window.__viewer.fire().magazine;return m.rounds===m.capacity&&!m.reloading;}),{timeout:30000}).toBe(true);
  await a.bringToFront();
  expect(await a.evaluate(()=>{for(let i=0;i<3&&window.__viewer.fireMode()!=='SEMI';i++)window.__viewer.switchFireMode();return window.__viewer.fireMode();})).toBe('SEMI');
  expect(await a.evaluate(()=>{if(window.__viewer.zoom().state===0)window.__viewer.zoomIn();return window.__viewer.zoom().state;}),'first person').toBe(1);
  await a.waitForTimeout(400);
 }
 /** A reloads off its controller's R3 when its magazine holds fewer than `need` rounds, and waits for the full magazine. */
 async function reloadFor(a:Page,need:number){
  const m=await a.evaluate(()=>window.__viewer.fire().magazine);
  if(m.rounds>=need)return;
  expect(m.spare,`${stage}: A has a magazine to reload with (${JSON.stringify(m)})`).toBeGreaterThan(0);
  await button(a,R3,true);await a.waitForTimeout(200);await button(a,R3,false);
  await expect.poll(()=>a.evaluate(()=>{const m=window.__viewer.fire().magazine;return m.rounds===m.capacity&&!m.reloading;}),{timeout:30000,message:`${stage}: A's reload`}).toBe(true);
  await a.waitForTimeout(400);
 }
 /**
  * A's line: each (turn, pitch) in `tries` in turn, within the law, one round down it, until the room's segment for it
  * struck no body, runs `minRun`-`maxRun` units over the ground, and gives every stand of `stands(line)` -- B placed at
  * each stand's points in turn until one fits. Null when no line does; `tried` holds each, and why it was left.
  */
 async function findLine(a:Page,aId:number,b:Page,bId:number,yaw:number,tries:readonly (readonly [number,number])[],minRun:number,maxRun:number,stands:(l:Line)=>Stand[]){
  const yaw0=(await a.evaluate(()=>window.__viewer.pose())).yaw,tried:Record<string,unknown>[]=[];
  for(const [turn,pitch] of tries){
   await turnTo(a,yaw0+turn,pitch);
   const s=await fireOne(a,aId),{from,to}=segment(s),ahead=sub(to,from),run=flat(ahead);
   const entry:Record<string,unknown>={turn,pitch,from,to,body:s.body??null,length:+run.toFixed(1)};tried.push(entry);
   if(s.body!==undefined||!(run>=minRun&&run<=maxRun)){entry['left']='a body struck, or the line\'s length';continue;}
   const f:V3=[ahead[0]/run,0,ahead[2]/run],r:V3=[-f[2],0,f[0]];
   const eye=await a.evaluate(()=>window.__viewer.camera()?.eye??null) as V3|null;
   const shooter=(await feetOf(a))!;
   const line:Line={from,to,f,r,side:eye&&dot(sub(eye,from),r)>0?-1:1,shooter};
   const placed=new Map<string,{at:V3;feet:V3;g:Near}>();
   let left:string|null=null;
   for(const stand of stands(line)){
    const misses:unknown[]=[];
    for(const at of stand.points){
     const feet=await place(b,bId,at,yaw),g=nearest(feet,from,to);
     if(stand.fits(g,feet)){placed.set(stand.label,{at,feet,g});break;}
     misses.push({feet,...g});
    }
    if(!placed.has(stand.label)){left=`${stand.label}: ${JSON.stringify(misses)}`;break;}
   }
   if(left){entry['left']=left;continue;}
   return {line,placed,tried};
  }
  return {line:null,placed:new Map<string,{at:V3;feet:V3;g:Near}>(),tried};
 }
 /** One round from A past B at `feet`: its segment against them, and the counts on both pages over it. */
 async function oneRound(a:Page,b:Page,id:number,feet:V3):Promise<Round>{
  const a0=await count(a,PASSING),b0=await count(b,PASSING),aj0=await judged(a),bj0=await judged(b),d0=await dropped(b);
  const s=await fireOne(a,id),{from,to}=segment(s),g=nearest(feet,from,to);
  await expect.poll(()=>judged(b),{timeout:15000,message:`${stage}: B's page took A's round to its passing test`}).toBe(bj0+1);
  await b.waitForTimeout(200);
  const d1=await dropped(b);
  return {from,to,...g,pass:passes(g),body:s.body??null,A:(await count(a,PASSING))-a0,B:(await count(b,PASSING))-b0,judgedA:(await judged(a))-aj0,
   drops:Object.fromEntries(Object.keys(d1).map(k=>[k,(d1[k]??0)-(d0[k]??0)]))};
 }
 /** A case's rounds summed, printed (`BUL_PASSING`, `BUL_PASSING_DROPPED`) and kept with the case's evidence. */
 async function report(label:string,b:Page,feet:V3,geometry:Round[],extra:Record<string,unknown>={}){
  const sum=(k:'A'|'B'|'judgedA')=>geometry.reduce((n,g)=>n+g[k],0);
  const drops:Record<string,number>={};
  for(const g of geometry)for(const [k,v] of Object.entries(g.drops))drops[k]=(drops[k]??0)+v;
  const out={label,A:sum('A'),B:sum('B'),rounds:geometry.length,judgedA:sum('judgedA'),feet,geometry,drops,
   unknown:await b.evaluate(()=>window.__viewer.audio().unknownNames['.BUL_PASSING']??0),...extra};
  console.log(`BUL_PASSING ${label} A=${out.A} B=${out.B} rounds=${out.rounds}`);
  console.log(`BUL_PASSING_DROPPED ${label} ${JSON.stringify(drops)}`);
  evidence.push(out);
  return out;
 }
 /** `n` rounds from A past B where B stands now. */
 async function rounds(label:string,a:Page,b:Page,id:number,n:number){
  await b.waitForTimeout(500);
  const feet=(await feetOf(b))!,geometry:Round[]=[];
  for(let i=0;i<n;i++)geometry.push(await oneRound(a,b,id,feet));
  return report(label,b,feet,geometry);
 }
 try{
  for(let i=0;i<2;i++){
   const context=await clientContext({viewport:{width:640,height:448}});
   await context.addInitScript(n=>{
    localStorage.setItem('s2u.mp.name',n);localStorage.setItem('s2u.viewer.online','off');localStorage.setItem('s2u.viewer.panelOpen','1');
    const pad={id:'Simulated passing controller',index:0,connected:true,mapping:'standard',timestamp:0,axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0,touched:false}))};
    (window as any).bulletTestPad=pad;
    Object.defineProperty(Navigator.prototype,'getGamepads',{value:()=>[pad,null,null,null]});
   },`PASSING ${i}`);
   const p=await context.newPage();pages.push(p);p.on('pageerror',e=>errors.push(e.message));
   await p.goto(`/testroom?mode=play&map=${map}&devmode&noarmory`);
   await p.waitForFunction(()=>!!window.__viewer);
   await expect.poll(()=>p.evaluate(()=>window.__viewer.audio().map),{timeout:180000}).toBe(map);
   await expect.poll(()=>p.evaluate(()=>window.__viewer.loading().blocked),{timeout:180000}).toBe(false);
  }
  stage='join';
  for(const p of pages){
   await p.locator('#online [data-online="local"]').click();
   await expect.poll(()=>p.evaluate(()=>window.__viewer.net!()?.state)).toBe('open');
   await expect.poll(()=>p.evaluate(()=>window.__viewer.net!()?.team),{timeout:30000}).toMatch(/^(seal|terrorist)$/);
   // #992 / LATER 1943: the audio unlocked by a key, not the canvas click whose pointer lock turned the look.
   await unlockAudioWithoutLock(p);
  }
  expect(new Set(await Promise.all(pages.map(p=>p.evaluate(()=>window.__viewer.net!()!.team))))).toEqual(new Set(['seal','terrorist']));
  for(const p of pages)await expect.poll(()=>p.evaluate(()=>window.__viewer.net!()?.waiting),{timeout:60000}).toBe(false);
  const ids=await Promise.all(pages.map(p=>p.evaluate(()=>window.__viewer.net!()!.id)));
  /** The fixture's round with `weapon` in the shooter's hand: the shooter's page (A), the other (B), their seats. */
  async function session(weapon:number){
   const prep=await ask<{shooter:number;seats:Seat[]}>({op:'prepare',map,weapon});
   const ai=ids.indexOf(prep.shooter);
   expect(ai,`the shooter ${prep.shooter} is one of the pages ${JSON.stringify(ids)}`).toBeGreaterThanOrEqual(0);
   for(const p of pages)await expect.poll(()=>p.evaluate(()=>window.__viewer.net!()?.waiting),{timeout:60000}).toBe(false);
   const a=pages[ai]!,b=pages[1-ai]!,bId=ids[1-ai]!,seat=prep.seats.find(s=>s.id===prep.shooter)!;
   await arm(a,weapon);
   return {a,b,aId:prep.shooter,bId,yaw:seat.yaw};
  }
  // The M4A1's line pitched to the ground ahead, and B's four stands on it, each checked against the rule before use.
  stage='m4a1: line';
  const m4=await session(M4A1);
  const cases:Case[]=['mid','wide','past-end','behind-muzzle'];
  const m4Stands=(l:Line):Stand[]=>cases.map(c=>({label:c,points:casePoints(c,l),fits:(g,feet)=>MARGINS[c].setup(l,g,feet)}));
  const m4Line=await findLine(m4.a,m4.aId,m4.b,m4.bId,m4.yaw,[[0,-12],[0,-8],[45,-12],[-45,-12],[90,-12],[-90,-12],[180,-12]],40,250,m4Stands);
  evidence.push({label:'m4a1 line',line:m4Line.line,placed:Object.fromEntries(m4Line.placed),tried:m4Line.tried});
  expect(m4Line.line,`m4a1: no line on ${map} gave a ground hit 4-25 m ahead with every stand holding; tried ${JSON.stringify(m4Line.tried)}`).not.toBeNull();
  /**
   * One mandatory case: B to the first of the line's points that fits the case's `setup` margin, A's rounds judged each
   * against its `keep`; a round outside it is a stand miss, and B goes again by that round's own segment. Three kept
   * rounds, `CASE_STANDS` stands at most; the counts over the kept rounds, the misses beside them.
   */
  async function runCase(c:Case){
   let line=m4Line.line!,stands=0,feet:V3|null=null;
   const kept:Round[]=[],misses:unknown[]=[];
   while(kept.length<3&&stands<CASE_STANDS){
    stands++;
    await reloadFor(m4.a,STAND_ROUNDS);
    stage=`${c}: place`;
    feet=null;
    for(const at of casePoints(c,line)){
     const f=await place(m4.b,m4.bId,at,m4.yaw),g=nearest(f,line.from,line.to);
     if(MARGINS[c].setup(line,g,f)){feet=f;break;}
     misses.push({stand:'setup',at,feet:f,...g});
    }
    if(!feet)break;
    stage=`${c}: rounds`;
    await m4.b.waitForTimeout(500);
    while(kept.length<3){
     const round=await oneRound(m4.a,m4.b,m4.aId,feet);
     expect(round.A,'own: A hears none of its own rounds go by').toBe(0);
     if(MARGINS[c].keep(round)&&round.body===null){kept.push(round);continue;}
     misses.push({stand:'round',feet,round});
     line=lineOf(round.from,round.to,line);
     break;
    }
   }
   console.log(`BUL_PASSING ${c} misses=${misses.length}`);
   expect(kept.length,`${c}: no stand on ${map} held the case's margin over 3 rounds in ${CASE_STANDS} stands; misses ${JSON.stringify(misses)}`).toBe(3);
   return report(c,m4.b,feet!,kept,{misses});
  }
  // mid and own.
  const mid=await runCase('mid');
  expect(mid.geometry.every(g=>g.pass),`mid: each kept round passes B mid-way: ${JSON.stringify(mid.geometry)}`).toBe(true);
  expect(mid.B,`mid: B hears each round go by (dropped ${JSON.stringify(mid.drops)}, unknown ${mid.unknown})`).toBeGreaterThanOrEqual(mid.rounds);
  console.log(`BUL_PASSING own A=${mid.A} B=${mid.B} rounds=${mid.rounds}`);
  expect(mid.judgedA,'own: A never takes its own round to the passing test').toBe(0);
  expect(mid.A,'own: A hears none of its own rounds go by').toBe(0);
  // wide: inside the segment, past the 20.
  const wide=await runCase('wide');
  expect(wide.B,'wide: nothing plays 20 or more from the feet').toBe(0);
  expect(wide.A,'own: A hears none of its own rounds go by').toBe(0);
  // past-end: the round's end in reach, the nearest point that end.
  const pastEnd=await runCase('past-end');
  expect(pastEnd.B,'past-end: nothing plays when the nearest point is the segment\'s end').toBe(0);
  expect(pastEnd.A,'own: A hears none of its own rounds go by').toBe(0);
  // behind-muzzle: the muzzle in reach, the nearest point clearly the segment's start.
  const behind=await runCase('behind-muzzle');
  expect(behind.B,'behind-muzzle: nothing plays when the nearest point is the segment\'s start').toBe(0);
  expect(behind.A,'own: A hears none of its own rounds go by').toBe(0);
  // sd-far: the M4A1 SD from past 9 m, B beside the line half way; skipped, said so, where no line holds or a round strays.
  stage='sd-far: line';
  const sd=await session(M4A1_SD);
  const sdStand=(l:Line):Stand[]=>[{label:'sd-far',points:[along(l,0.5,BESIDE,2)],
   fits:(g,feet)=>g.t>0.1&&g.t<0.9&&g.distance<PASSING_UNITS-2&&flat(sub(feet,l.from))>REPORT_MED_UNITS+5}];
  const sdLine=await findLine(sd.a,sd.aId,sd.b,sd.bId,sd.yaw,[[0,-3],[0,-1],[45,-3],[-45,-3],[90,-3],[-90,-3],[180,-3]],SD_LINE_UNITS,Infinity,sdStand);
  let why:string|null=sdLine.line?null:`no line on ${map} ran ${SD_LINE_UNITS / 10} m clear with B's stand holding; tried ${JSON.stringify(sdLine.tried)}`;
  if(sdLine.line){
   const line=sdLine.line;
   stage='sd-far: place';
   const feet=await place(sd.b,sd.bId,sdLine.placed.get('sd-far')!.at,sd.yaw),g=nearest(feet,line.from,line.to);
   if(!sdStand(line)[0]!.fits(g,feet))why=`the stand on ${map} moved: B's feet ${JSON.stringify(feet)} against ${JSON.stringify({from:line.from,to:line.to})}: ${JSON.stringify(g)}`;
   else{
    stage='sd-far: rounds';
    const sdFar=await rounds('sd-far',sd.a,sd.b,sd.aId,2);
    expect(sdFar.A,'own: A hears none of its own rounds go by').toBe(0);
    if(!sdFar.geometry.every(g=>g.pass&&g.body===null))why=`a round strayed off the line past B: ${JSON.stringify(sdFar.geometry)}`;
    else expect(sdFar.B,`sd-far: B hears the rounds go by (dropped ${JSON.stringify(sdFar.drops)}, unknown ${sdFar.unknown})`).toBeGreaterThanOrEqual(sdFar.rounds);
   }
  }
  if(why){
   console.log(`BUL_PASSING sd-far SKIPPED ${why}`);
   info.annotations.push({type:'skipped case',description:`sd-far: ${why}`});
  }
  stage='complete';
  expect(errors).toEqual([]);
 }finally{
  await info.attach('bullet-passing',{body:JSON.stringify({map,stage,evidence,errors},null,2),contentType:'application/json'});
  await info.attach('final-clients',{body:JSON.stringify(await Promise.all(pages.map(p=>p.evaluate(()=>({net:window.__viewer.net!(),feet:window.__viewer.feet(),audio:window.__viewer.audio()})).catch(e=>String(e))))),contentType:'application/json'});
  await info.attach('server-tail',{body:serverTail.join('\n'),contentType:'text/plain'});
  for(const p of pages)await p.context().close();
 }
});
