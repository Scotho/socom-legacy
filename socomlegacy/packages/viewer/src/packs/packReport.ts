/**
 * HD-DIAG (the owner, 2026-12-08, verbatim: "im not sure this is it honestly, can you perhaps add some logging that could
 * help us identify this? like a partial hd application, or a failure of some sort?"): A PLAYTEST INSTRUMENT, A BROWSER
 * ADAPTATION with no original, product track. Players report the HD texture pack "has to reload" after tabbing away, or
 * arriving late and going again; the cause is not known. This keeps what would tell it -- each apply of the world's HD pack
 * (why it began, how long it took, how many textures it named, applied, and for every one not applied the reason, counted)
 * and the page's events around it (the pack choice read failing, the page hidden and shown, a discarded tab, a lost
 * graphics context, the menus' GPU surface given up and its one retry, the menus' HD turned off and why) -- in two small
 * rings, as a one-line status (the MODS screen) and a text report (Copy report, and the console under `[hd]`).
 *
 * Pure: no DOM, no three.js; fed by plain calls (`HdServedPack` for the applies, `./pagePacks` for the choice,
 * `./packReportPage` for the page, `../frontEnd` for the menus). It changes nothing the pack or the game does: it reads
 * counts, it never reorders, delays or retries a step. Privacy first: counts, times, reasons, the pack's name and id prefix,
 * the map's code, the device class, the renderer, the build, the browser's agent string and memory class -- never a name,
 * an account, a room, an address, a file path or a file name of the player's (`reportText` replaces an address, a path or
 * a URL by its kind, and an error is named by its class alone).
 */
import type {HdOutcome,HdOutcomes} from '../hdTexturePack';
import type {RatioBound,RatioSnapshot} from '../matchViewport';

export const PACK_REPORT_ADAPTATION='HD-DIAG: a playtest instrument and browser adaptation (the owner, 2026-12-08) -- what the HD pack applied, what it kept original and why; it changes nothing the pack or the game does' as const;
/** HD-DIAG: the applies kept (the newest). An adaptation. */
export const PACK_REPORT_APPLIES_ADAPTATION=20;
/** HD-DIAG: the events kept (the newest; a repeat of the last one counted on it). An adaptation. */
export const PACK_REPORT_EVENTS_ADAPTATION=50;
/** HD-DIAG: the page's visibility changes kept a apply (the rest counted). An adaptation. */
export const PACK_REPORT_VISIBILITY_ADAPTATION=8;
/** HD-DIAG: the console prefix, the one the match's HD status lines already use. */
export const PACK_REPORT_PREFIX='[hd]';
/** HD-DIAG: the outcomes in the order the report gives them (`HD_OUTCOMES`, the runtime's, every one). */
export const PACK_REPORT_OUTCOME_ORDER:readonly HdOutcome[]=['applied','cap','missing','decode','hash','size','held','other'];

/** Why an apply began: the page's first choice read, a match's world, a choice changed later, or none known. */
export type PackApplyCause='page-load'|'match-mount'|'choice'|'other';
/** How an apply ended: every texture done, a newer apply began, the pack turned off, or the match ended. */
export type PackApplyEnd='done'|'superseded'|'cancelled'|'disposed';
/** The runtime's counts now (`HdServedPack`): textures it names, applied, applies in flight, and the outcomes since the pack was set. */
export interface PackLiveCounts {matched:number;applied:number;pending:number;outcomes:HdOutcomes}
export interface PackApplyInfo {packId:string;name:string}
export interface PackReportEnv {build:string|null;backend:string|null;deviceClass:string|null;userAgent:string|null;deviceMemory:number|null}
export type PackEventKind='choice-read-failed'|'choice-changed'|'page-hidden'|'page-shown'|'page-discarded'|'graphics'|'menus-hd'|'menus-surface'
  |'apply-unfinished'|'pack-refused';
export interface PackEvent {at:number;kind:PackEventKind;text:string;times:number}
/** MENUS-SURFACE-RETRY: the steps of the menus GPU surface's one retry the report tells (`menusSurfaceRetry`). */
export type MenusSurfaceRetry='retry'|'restored'|'failed'|'spent';
export interface PackApplyRecord {n:number;cause:PackApplyCause;map:string|null;pack:string;packId:string;start:number;end:number|null;
  ended:PackApplyEnd|null;base:PackLiveCounts;last:PackLiveCounts|null;unfinished:number;hiddenMs:number;hidden:number;visibility:string[]}
/** What `HdServedPack` tells (`HdServedOptions.report`): an apply begun and ended, the pack refused, the pack off. */
export interface PackReportSink {
  applyStart(info:PackApplyInfo,live:()=>PackLiveCounts):void;
  applyEnd(how:PackApplyEnd,last:PackLiveCounts):void;
  packRefused(reason:string):void;
  packOff(last:PackLiveCounts):void;
}
type ChoiceState='unknown'|'none'|'hd'|'other'|'failed';
const CHOICE_WORDS:Record<ChoiceState,string>={unknown:'not read yet',none:'Original (no texture pack)',hd:'the HD pack',other:'another texture pack',failed:'unreadable, so Original'};
const OUTCOME_WORDS:Record<HdOutcome,string>={applied:'applied',cap:'skipped at the memory limit',missing:'payload missing from the pack',
  decode:'read or decode failed',hash:'hash mismatch',size:'wrong size',held:'held by another drawer',other:'other failure'};
const FAILED:readonly HdOutcome[]=['missing','decode','hash','size','other'];
const ZERO:PackLiveCounts={matched:0,applied:0,pending:0,outcomes:{counts:{applied:0,cap:0,missing:0,decode:0,hash:0,size:0,held:0,other:0},errors:{},capUsed:null,cap:0}};

const num=(v:number):string=>Math.round(v).toLocaleString('en-US');
const secs=(ms:number):string=>`${(Math.max(0,ms)/1000).toFixed(1)} s`;
const mib=(b:number):string=>`${(b/1048576).toFixed(1)} MiB`;
/**
 * A free string made safe for the report: printable ASCII, cut to `max`; an e-mail-like word, a URL, a drive or home path
 * and anything with a backslash replaced by its kind. What it is given is a pack's name, a refusal's words, an agent string.
 */
export function reportText(s:unknown,max=80):string{
  if(typeof s!=='string')return '';
  return s.slice(0,max*4).replace(/[^\x20-\x7e]/g,'?')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi,'<url>')
    .replace(/\S*@\S*/g,'<email>')
    .replace(/\S*[A-Za-z]:[\\/]\S*/g,'<path>')
    .replace(/\S*\\\S*/g,'<path>')
    .replace(/(^|\s)\/\S*/g,'$1<path>')
    .replace(/\S*file:\S*/gi,'<path>')
    .slice(0,max);
}
/** An error's class name alone (never its message), or `Error` when the name is not a plain identifier. */
export function errorClass(x:unknown):string{return className(x instanceof Error?x.name:x===null?'null':typeof x);}
const className=(name:string):string=>/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)?name:'Error';
const word=(x:unknown,max=40):string=>typeof x==='string'&&new RegExp(`^[A-Za-z0-9_. -]{1,${max}}$`).test(x)?x:'-';
const mapCode=(m:string|null|undefined):string|null=>typeof m==='string'&&/^[A-Za-z0-9_]{1,16}$/.test(m)?m:null;
const idPrefix=(id:string):string=>/^[a-f0-9]{12}/.exec(id)?.[0]??'-';
const sameCounts=(a:PackLiveCounts,b:PackLiveCounts):boolean=>a.matched===b.matched&&a.applied===b.applied
  &&PACK_REPORT_OUTCOME_ORDER.every((k)=>a.outcomes.counts[k]===b.outcomes.counts[k]);

/**
 * HD-DIAG: the menus' HD gate's reason for drawing without the pack (`../frontEnd` `menusHdOn`'s inputs); null while they
 * draw with it (or `?uiPerfHd` forces it).
 */
export function menusHdWhy(o:{perf:boolean;choiceHd:boolean;down:boolean;gpu:boolean}):string|null{
  if(o.perf)return null;
  if(!o.choiceHd)return 'no HD pack chosen';
  if(o.down)return 'the menus GPU surface is down or withheld';
  if(!o.gpu)return 'the menus GPU drawer is off by its switch';
  return null;
}

/**
 * RENDER-SCALE-LINE (a browser adaptation and playtest instrument, product track; no original): what the report's
 * render-scale line reads, given by the running match (`../matchMount`): the dynamic render scale's snapshot
 * (`../matchViewport` `AdaptiveRatio.snapshot`), the drawing buffer's size in device pixels, the v2 video preset and what
 * Automatic resolves to (null: the device class's own start), whether the first-match probe's result is saved
 * (`../autoQuality` `VIDEO_AUTO_KEY`), the renderer drawing, and whether WebGPU was demoted to WebGL2
 * (`../graphicsDemotion` `readGraphicsDemoted`). Numbers and enum words only. PROBE-EXPIRY (a browser adaptation):
 * `probeSaved` is a result Automatic honours (`../autoQuality` `autoSavedAge`: not expired, so saved by this release) and
 * `probeAgeMs` its age (absent or null: not told), `probeHow` how it was taken ('sustained': the bound's sustained rule).
 */
export interface RenderScaleFacts {scale:RatioSnapshot;width:number|null;height:number|null;preset:string|null;resolved:string|null;probeSaved:boolean|null;
  probeAgeMs?:number|null;probeHow?:'window'|'sustained'|null;backend:string|null;demoted:boolean|null}
/** RENDER-SCALE-LINE: the line outside a match (no governor runs). */
export const RENDER_SCALE_NO_MATCH='render scale: no match running (the dynamic render scale runs only in a match)';
const PRESET_NAMES:Record<string,string>={auto:'Automatic',performance:'Performance',balanced:'Balanced',quality:'Quality',lite:'Lite',custom:'Custom'};
const BACKEND_NAMES:Record<string,string>={webgl2:'WebGL2',webgpu:'WebGPU'};
const SIDE_WORDS:Record<RatioBound,string>={unknown:'not judged','pixels':'pixels','not-pixels':'not-pixels'};
const fixed2=(v:number|null|undefined):string=>typeof v==='number'&&Number.isFinite(v)?v.toFixed(2):'-';
const px=(v:number|null|undefined):string=>typeof v==='number'&&Number.isFinite(v)&&v>=0?String(Math.round(v)):'-';
const yesNo=(v:boolean|null|undefined):string=>v===true?'yes':v===false?'no':'-';
const DAY_MS=24*60*60*1000;
/** PROBE-EXPIRY: the saved probe -- `yes (3 days ago, this release)` with its age (the record honoured is this release's), else yes / no / -. */
const probeWords=(saved:boolean|null|undefined,ageMs:number|null|undefined,how:string|null|undefined):string=>{
  if(saved!==true||typeof ageMs!=='number'||!Number.isFinite(ageMs)||ageMs<0)return yesNo(saved);
  const d=Math.floor(ageMs/DAY_MS);
  return `yes (${d<1?'less than a day ago':d===1?'1 day ago':`${d} days ago`}, this release)${how==='sustained'?' (sustained)':''}`;
};
const named=(map:Record<string,string>,v:string|null|undefined):string=>typeof v==='string'&&Object.prototype.hasOwnProperty.call(map,v)?map[v]!:'-';
/** RENDER-SCALE-LINE: the report's one line on the render scale (`RENDER_SCALE_NO_MATCH` with none). */
export function renderScaleLine(f:RenderScaleFacts|null):string{
  if(!f)return RENDER_SCALE_NO_MATCH;
  const s=f.scale,st=s.lastStep;
  const preset=named(PRESET_NAMES,f.preset)+(f.preset==='auto'?` -> ${f.resolved===null?'the device class start':named(PRESET_NAMES,f.resolved)}`:'');
  let step='none';
  if(st){
    const n=Number.isFinite(st.steps)?Math.round(st.steps):0;
    step=`${word(st.cause,16)} ${n>0?`+${n}`:String(n)} at +${secs(st.at-(s.startedAt??st.at))}`;
    // RENDER-SCALE-RETURN: a step taken after the page was last shown again says how long after (the governor's clock).
    if(typeof s.shownAt==='number'&&Number.isFinite(s.shownAt)&&st.at>=s.shownAt)step+=`, ${secs(st.at-s.shownAt)} after page-shown`;
  }
  return `render scale: ${fixed2(s.ratio)} of cap ${fixed2(s.cap)}, floor ${fixed2(s.floor)} (${px(f.width)} x ${px(f.height)})`
    +` | preset ${preset}, probe saved: ${probeWords(f.probeSaved,f.probeAgeMs,f.probeHow)}`
    +` | last step: ${step}`
    +` | side test: ${SIDE_WORDS[s.side]??'-'}`
    +` | renderer: ${named(BACKEND_NAMES,f.backend)} (demoted: ${yesNo(f.demoted)})`
    +` | dynamic: ${s.dynamic===false?'off':'on'}`;   // RENDER-SCALE-CLIMB: Options > Video's Dynamic resolution, as the governor holds it
}

/** The one-line status of counts (`PackReport.status`). */
function summary(c:PackLiveCounts):string{
  if(c.matched===0)return 'HD textures: on. Nothing drawn so far is in the pack.';
  const k=c.outcomes.counts,failed=FAILED.reduce((s,x)=>s+k[x],0);
  let s=`HD textures: ${num(c.applied)} of ${num(c.matched)} applied.`;
  if(k.cap)s+=` ${num(k.cap)} skipped: memory limit.`;
  if(failed)s+=` ${num(failed)} failed.`;
  if(k.held)s+=` ${num(k.held)} held by another drawer.`;
  return s;
}

export interface PackReportOptions {
  now?:()=>number;
  /** Where a finished apply's report and a failure's line go (`[hd]`-prefixed); the console by default. */
  log?:(line:string,failure:boolean)=>void;
}

export class PackReport implements PackReportSink {
  private readonly now:()=>number;
  private readonly log:(line:string,failure:boolean)=>void;
  private readonly origin:number;
  private ring:PackApplyRecord[]=[];
  private ev:PackEvent[]=[];
  private open:{rec:PackApplyRecord;live:()=>PackLiveCounts}|null=null;
  /** The pack on now: its live counts, kept after its apply ends until the pack goes off. */
  private current:(()=>PackLiveCounts)|null=null;
  private lastCounts:PackLiveCounts|null=null;
  private seq=0;
  private cause:PackApplyCause='other';
  private map:string|null=null;
  private choice:ChoiceState='unknown';
  private reads=0;
  private readFailures=0;
  private refused:string|null=null;
  private menus:{on:boolean;why:string|null}|null=null;
  private hiddenAt:number|null=null;
  private discardedAtLoad=false;
  private env:(()=>Partial<PackReportEnv>)[]=[];
  /** RENDER-SCALE-LINE: the running match's render-scale reader (null: no match). */
  private scale:(()=>RenderScaleFacts)|null=null;
  private heard=new Set<()=>void>();
  constructor(o:PackReportOptions={}){
    this.now=o.now??(()=>Date.now());
    this.log=o.log??((line,failure)=>{if(failure)console.warn(line);else console.info(line);});
    this.origin=this.now();
  }
  /** A reader of the page's facts, asked at each report (later readers win a field). */
  setEnv(read:()=>Partial<PackReportEnv>):void{this.env.push(read);}
  /**
   * RENDER-SCALE-LINE: the running match's render-scale reader, asked at each report; the returned call takes it off (a
   * reader set since is kept).
   */
  setRenderScale(read:()=>RenderScaleFacts):()=>void{
    this.scale=read;
    return ()=>{if(this.scale===read)this.scale=null;};
  }
  /**
   * RENDER-SCALE-CLIMB (a browser adaptation): the running match's render-scale facts, for Options > Video's "Rendering at"
   * line (`../matchViewport` `renderingAtWords`); null with no match, or when the reader fails. It reads, it changes nothing.
   */
  renderScaleFacts():RenderScaleFacts|null{
    const read=this.scale;
    if(!read)return null;
    try{return read();}catch{return null;}
  }
  /** RENDER-SCALE-LINE: the report's render-scale line now. */
  renderScale():string{
    const read=this.scale;
    if(!read)return renderScaleLine(null);
    try{return renderScaleLine(read());}catch{return 'render scale: unreadable';}
  }
  /** Why the next apply begins (a match's world names its map). */
  setContext(cause:PackApplyCause,map:string|null=null):void{this.cause=cause;this.map=mapCode(map);}
  /** Told when the status may have changed (an apply begun or ended, an event); the returned call stops it. */
  subscribe(f:()=>void):()=>void{this.heard.add(f);return ()=>{this.heard.delete(f);};}
  applies():readonly PackApplyRecord[]{return this.ring.slice();}
  events():readonly PackEvent[]{return this.ev.slice();}

  /** The choice keeper's answer (`./pagePacks`): the chosen id, whether the hint was set, and the read's failure. */
  choiceRead(id:string|null,o:{hinted:boolean;failed?:unknown}):void{
    const first=this.reads===0,was=this.choice;this.reads++;
    let now:ChoiceState;
    if(o.failed!==undefined){
      this.readFailures++;now='failed';
      this.event('choice-read-failed',`the stored choice could not be read (${errorClass(o.failed)}); the choice went to Original`,true);
    }else now=!id?'none':id.startsWith('hd:')?'hd':'other';
    this.choice=now;
    if(first)this.setContext('page-load',this.map);
    else if(now!==was&&o.failed===undefined){this.cause='choice';this.event('choice-changed',`the choice is now ${CHOICE_WORDS[now]}`);}
    if(now!==was)this.tell();
  }

  applyStart(info:PackApplyInfo,live:()=>PackLiveCounts):void{
    if(this.open)this.close('superseded',this.read(this.open.live));
    this.refused=null;
    const rec:PackApplyRecord={n:++this.seq,cause:this.cause,map:this.map,pack:reportText(info.name,64),packId:idPrefix(info.packId),start:this.now(),
      end:null,ended:null,base:this.read(live)??ZERO,last:null,unfinished:0,hiddenMs:0,hidden:0,visibility:[]};
    if(this.hiddenAt!==null)rec.visibility.push('hidden at its start');
    this.open={rec,live};this.current=live;
    this.tell();
  }
  applyEnd(how:PackApplyEnd,last:PackLiveCounts):void{this.close(how,last);}
  packRefused(reason:string):void{
    this.refused=reportText(reason,100)||'-';this.current=null;
    this.event('pack-refused',`the pack was not applied: ${this.refused}`,true);
  }
  packOff(last:PackLiveCounts):void{this.lastCounts=last;this.current=null;this.tell();}

  /** The page hidden (true) or shown (false); an apply running counts its hidden time. */
  visibility(hidden:boolean):void{
    const t=this.now(),o=this.open;
    if(hidden){
      if(this.hiddenAt!==null)return;
      this.hiddenAt=t;
      if(o){o.rec.hidden++;this.mark(o.rec,`hidden +${secs(t-o.rec.start)}`);}
      this.event('page-hidden',o?`the page was hidden during apply ${o.rec.n}`:'the page was hidden');
      return;
    }
    if(this.hiddenAt===null)return;
    const ms=t-this.hiddenAt;
    if(o){o.rec.hiddenMs+=t-Math.max(this.hiddenAt,o.rec.start);this.mark(o.rec,`shown +${secs(t-o.rec.start)}`);}
    this.hiddenAt=null;
    this.event('page-shown',`the page was shown again after ${secs(ms)} hidden`);
  }
  /** `document.wasDiscarded` at this load: the browser dropped the tab while it was away. */
  discarded():void{this.discardedAtLoad=true;this.event('page-discarded','the browser discarded this tab before this load',true);}
  /** A lost WebGL context, a lost WebGPU device, an uncaptured GPU error, a demotion (`../graphicsLost` `onGraphicsEvent`). */
  graphics(kind:string,api:string):void{
    this.event('graphics',`${/^[a-z]{1,32}$/.test(kind)?kind:'graphics'} (${word(api,16)})`,true);
  }
  /** The menus' HD gate's answer and, off, why (`menusHdWhy`); said only when it changes. */
  menusHd(on:boolean,why:string|null):void{
    const w=on?null:reportText(why??'',80)||'-';
    if(this.menus&&this.menus.on===on&&this.menus.why===w)return;
    this.menus={on,why:w};
    this.event('menus-hd',on?'the menus draw with the HD pack':`the menus HD is off: ${w}`);
  }
  /** A menus GPU surface given up (`../uiGpuPresenter`'s fallback row): its surface, level and reason only. */
  menusSurface(row:string):void{
    let o:Record<string,unknown>={};
    try{const v=JSON.parse(row) as unknown;if(v&&typeof v==='object')o=v as Record<string,unknown>;}catch{/* not the row's JSON */}
    this.event('menus-surface',`the ${word(o.s)} menus GPU surface was given up (${word(o.lv)} ${word(o.why)})`,true);
  }
  /**
   * MENUS-SURFACE-RETRY (`../uiGpuRetry`): the menus GPU surface's one retry -- begun and why (`retry`), its fresh surface
   * drawing on the GPU (`restored`), a retry that never drew (`failed`, with the level and reason it went down with), and a
   * restored surface given up again (`spent`). Enum words only; a failure is logged with the report, as a give-up is.
   */
  menusSurfaceRetry(surface:string,what:MenusSurfaceRetry,detail:string|null=null):void{
    const s=word(surface),d=word(detail);
    if(what==='retry')this.event('menus-surface',`retry (${d}): a fresh ${s} menus GPU surface is built (no retry left after it this page)`);
    else if(what==='restored')this.event('menus-surface',`restored: the fresh ${s} menus GPU surface draws on the GPU; the menus HD may come back`);
    else if(what==='failed')this.event('menus-surface',`retry failed (${d}): the ${s} menus stay on the original picture until the page is reloaded`,true);
    else this.event('menus-surface',`given up again after its retry (${d}): the ${s} menus stay on the original picture until the page is reloaded`,true);
  }

  /** The one-line status the MODS screen shows. */
  status():string{
    if(this.choice==='failed')return 'HD textures: off (the pack choice could not be read).';
    if(this.choice==='none')return 'HD textures: off.';
    if(this.choice==='other')return 'HD textures: off (another texture pack is chosen).';
    if(this.refused!==null&&!this.current)return `HD textures: not applied (${this.refused}).`;
    const live=this.current?this.read(this.current):null;
    if(live)return live.pending>0?`HD textures: applying, ${num(live.applied)} of ${num(live.matched)}.`:summary(live);
    if(this.lastCounts)return `${summary(this.lastCounts)} (last match)`;
    if(this.choice==='hd')return 'HD textures: chosen. They apply when a match loads.';
    return 'HD textures: off.';
  }

  /** The text report (Copy report; the console at each apply's end and each failure). */
  report():string{
    const env=this.envNow(),t=this.now(),L:string[]=[];
    L.push('HD texture report (a playtest instrument, a browser adaptation: counts, times and reasons only)');
    L.push(`build ${env.build??'-'} | renderer ${env.backend??'-'} | device ${env.deviceClass??'-'} | memory ${env.deviceMemory!==null&&env.deviceMemory!==undefined?`${env.deviceMemory} GB`:'-'} | page ${this.hiddenAt!==null?'hidden':'visible'} | ${secs(t-this.origin)} since the report began`);
    L.push(`agent ${env.userAgent??'-'}`);
    L.push(`discarded before this load: ${this.discardedAtLoad?'yes':'no'}`);
    L.push(`choice: ${CHOICE_WORDS[this.choice]} (read ${this.reads} times, ${this.readFailures} failed)`);
    L.push(`menus HD: ${this.menus?this.menus.on?'on':`off (${this.menus.why})`:'-'}`);
    L.push(`status: ${this.status()}`);
    L.push(this.renderScale());                        // RENDER-SCALE-LINE: the dynamic render scale, beside the status
    L.push(`applies (newest last, at most ${PACK_REPORT_APPLIES_ADAPTATION}): ${this.ring.length}${this.open?' and one running':''}`);
    for(const rec of this.ring)this.applyLines(L,rec,rec.last??rec.base,t);
    if(this.open)this.applyLines(L,this.open.rec,this.read(this.open.live)??this.open.rec.base,t);
    L.push(`events (newest last, at most ${PACK_REPORT_EVENTS_ADAPTATION}): ${this.ev.length}`);
    for(const e of this.ev)L.push(`  +${secs(e.at-this.origin)} ${e.kind}${e.times>1?` x${e.times}`:''}: ${e.text}`);
    return L.join('\n');
  }

  private applyLines(L:string[],rec:PackApplyRecord,last:PackLiveCounts,t:number):void{
    const end=rec.end??t,running=rec.ended===null;
    L.push(`#${rec.n} ${rec.cause}${rec.map?` ${rec.map}`:''} | pack ${rec.pack||'-'} ${rec.packId} | +${secs(rec.start-this.origin)} for ${secs(end-rec.start)} | ${rec.ended??'running'}`);
    const kept=Math.max(0,last.matched-last.applied);
    L.push(`  named ${num(last.matched)}, applied ${num(last.applied)}, kept original ${num(kept)}, unfinished ${num(running?last.pending:rec.unfinished)}`
      +(kept>0?` (partial: ${num(kept)} of ${num(last.matched)} kept their original)`:''));
    const d=(k:HdOutcome):number=>last.outcomes.counts[k]-rec.base.outcomes.counts[k];
    L.push(`  this apply: ${PACK_REPORT_OUTCOME_ORDER.map((k)=>`${OUTCOME_WORDS[k]} ${num(d(k))}`).join(' | ')}`);
    if(last.outcomes.counts.cap>0)L.push(`  memory limit: ${mib(last.outcomes.capUsed??0)} applied or loading of the ${mib(last.outcomes.cap)} cap`);
    const errs=Object.entries(last.outcomes.errors).slice(0,8).map(([k,v])=>`${className(k)} ${num(v)}`);
    if(errs.length)L.push(`  error classes: ${errs.join(', ')}`);
    const hiddenMs=rec.hiddenMs+(running&&this.hiddenAt!==null?t-Math.max(this.hiddenAt,rec.start):0);
    if(rec.hidden>0||rec.visibility.length)L.push(`  page hidden ${rec.hidden} times, ${secs(hiddenMs)} in all: ${rec.visibility.join(', ')}`);
  }
  private mark(rec:PackApplyRecord,what:string):void{if(rec.visibility.length<PACK_REPORT_VISIBILITY_ADAPTATION)rec.visibility.push(what);}
  private close(how:PackApplyEnd,last:PackLiveCounts|null):void{
    const o=this.open;if(!o)return;
    this.open=null;
    const rec=o.rec,t=this.now();
    rec.end=t;rec.ended=how;rec.last=last;rec.unfinished=how==='done'?0:(last?.pending??0);
    if(this.hiddenAt!==null)rec.hiddenMs+=t-Math.max(this.hiddenAt,rec.start);
    if(last)this.lastCounts=last;
    if(how==='cancelled'||how==='disposed')this.current=null;
    // An apply that changed nothing (no texture it was given is in the pack: a world's other textures) is not kept.
    if(how==='done'&&last&&sameCounts(rec.base,last)){this.tell();return;}
    this.ring.push(rec);
    if(this.ring.length>PACK_REPORT_APPLIES_ADAPTATION)this.ring.splice(0,this.ring.length-PACK_REPORT_APPLIES_ADAPTATION);
    if(rec.unfinished>0)this.event('apply-unfinished',`apply ${rec.n} ended (${how}) with ${num(rec.unfinished)} textures unfinished`,true);
    else this.log(`${PACK_REPORT_PREFIX} ${this.report()}`,false);
    this.tell();
  }
  private event(kind:PackEventKind,text:string,failure=false):void{
    const prev=this.ev[this.ev.length-1];
    if(prev&&prev.kind===kind&&prev.text===text)prev.times++;
    else{
      this.ev.push({at:this.now(),kind,text,times:1});
      if(this.ev.length>PACK_REPORT_EVENTS_ADAPTATION)this.ev.splice(0,this.ev.length-PACK_REPORT_EVENTS_ADAPTATION);
      if(failure)this.log(`${PACK_REPORT_PREFIX} ${kind}: ${text}\n${this.report()}`,true);
    }
    this.tell();
  }
  private read(live:()=>PackLiveCounts):PackLiveCounts|null{try{return live();}catch{return null;}}
  private envNow():PackReportEnv{
    const e:PackReportEnv={build:null,backend:null,deviceClass:null,userAgent:null,deviceMemory:null};
    for(const r of this.env){let v:Partial<PackReportEnv>;try{v=r();}catch{continue;}Object.assign(e,v);}
    return {build:e.build?reportText(e.build,32):null,backend:e.backend?word(e.backend,16):null,deviceClass:e.deviceClass?word(e.deviceClass,24):null,
      userAgent:e.userAgent?reportText(e.userAgent,200):null,deviceMemory:typeof e.deviceMemory==='number'&&Number.isFinite(e.deviceMemory)?e.deviceMemory:null};
  }
  private tell():void{for(const f of [...this.heard]){try{f();}catch{/* a listener's fault is its own */}}}
}

let page:PackReport|null=null;
/** The page's one report (made at the first call): the match's pack, the choice keeper and the MODS screen share it. */
export function pagePackReport():PackReport{return page??=new PackReport();}
