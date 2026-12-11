/**
 * HD-DIAG (the owner, 2026-12-08; A PLAYTEST INSTRUMENT, A BROWSER ADAPTATION, product track): the page's side of the HD
 * pack report (`./packReport`) -- the page hidden and shown (`visibilitychange`), a tab the browser discarded
 * (`document.wasDiscarded` at this load), each lost graphics context or device and uncaptured GPU error (`../graphicsLost`
 * `onGraphicsEvent`, the client error beacon's own listener seam), and the facts a report names: the build
 * (`../console/pageVersion`), the renderer the page's frames drew with (`../frameSampler`), the device class (given by the
 * caller), the browser's agent string and `navigator.deviceMemory`. Installed once a page; it listens only, and changes
 * nothing the page, the pack or the game does.
 */
import {onGraphicsEvent} from '../graphicsLost';
import {pageFrameSampler} from '../frameSampler';
import {pagePackReport,type PackReport} from './packReport';

let installed=false;
let classOf:(()=>string)|null=null;
/**
 * The build, read once by `import()` (`../console/pageVersion` imports `package.json` bare, which Node refuses on a static
 * path from an e2e file: `test/e2eImportGraph.test.ts`); null until it answers.
 */
let build:string|null=null;
/**
 * The page's report, its listeners installed at the first call. `deviceClass`: the page's class reader (`../deviceClass`
 * `pageDeviceClass`), read at each report; the latest given is kept (each match's mount calls this).
 */
export function installPagePackReport(deviceClass?:()=>string):PackReport{
  const r=pagePackReport();
  if(deviceClass)classOf=deviceClass;
  if(installed)return r;
  installed=true;
  const nav=globalThis.navigator as (Navigator&{deviceMemory?:number})|undefined;
  void import('../console/pageVersion').then((m)=>{build=m.pageVersion();}).catch(()=>undefined);
  r.setEnv(()=>({build,backend:pageFrameSampler().source()?.backend??null,deviceClass:classOf?.()??null,
    userAgent:nav?.userAgent??null,deviceMemory:nav?.deviceMemory??null}));
  const doc=globalThis.document as (Document&{wasDiscarded?:boolean})|undefined;
  if(doc){
    try{if(doc.wasDiscarded===true)r.discarded();}catch{/* not offered */}
    if(doc.visibilityState==='hidden')r.visibility(true);
    doc.addEventListener('visibilitychange',()=>{r.visibility(doc.visibilityState==='hidden');});
  }
  onGraphicsEvent((kind,info)=>{r.graphics(kind,info.api);});
  return r;
}
