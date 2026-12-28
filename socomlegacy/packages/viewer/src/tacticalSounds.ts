import type {RdrNode} from '@s2u/archive';
import {soundRdrFind as rdrGet} from '@s2u/sound';
import type {SoundGroupDefinition} from '@s2u/ui';

export type TacticalGroupDefinition = SoundGroupDefinition;
/** ISO sounds.rdr GROUPS/MP_COMMON and HOSTAGE, loaded by FUN_00344910. Research 302. */
export function readTacticalSoundGroups(root:RdrNode,names:readonly string[],resolves:(name:string)=>boolean):TacticalGroupDefinition[] {
  const groups=rdrGet(root,'GROUPS'),out:TacticalGroupDefinition[]=[];
  if(!Array.isArray(groups))return out;
  for(const block of ['MP_COMMON','HOSTAGE']){
    const list=rdrGet(groups,block);if(!Array.isArray(list))continue;
    for(const row of list){
      if(!Array.isArray(row)||typeof row[0]!=='string'||!names.includes(row[0]))continue;
      const entries=rdrGet(row,'ENTRIES');if(!Array.isArray(entries))continue;
      const number=(node:RdrNode,key:string):number=>{const v=rdrGet(node,key);return Math.fround(Number(Array.isArray(v)?v[0]??0:v??0));};
      out.push({name:row[0],dynamic:number(row,'DYNAMIC_WEIGHTS'),members:entries.flatMap(e=>
        Array.isArray(e)&&typeof e[0]==='string'&&resolves(e[0])?[{name:e[0],weight:number(e,'WEIGHT')}]:[])});
    }
  }
  return out;
}
/** The pick itself is the package's one class (`@s2u/ui` `SoundGroup`): per-client state, retained between menu uses. */
export {SoundGroup as TacticalSoundGroup} from '@s2u/ui';
