/**
 * Test-only match server for `gameplayAudio.spec.ts` (research 304): the real `MatchServer`, and one IPC fixture -- every
 * seat killed, its kit asked through the room's own loadout validator (`./gameplayAudioKit`: the type's kit with the
 * grenade picked into a slot 2-4 the validator accepts, the primary, the sidearm and any locked slot unchanged; no
 * count written, no team valve relaxed), a new round, the seats respawned 8 units apart: listeners in range. The
 * throws themselves are the pages'. The maps are the spec's
 * (`MAPS`: its `GAMEPLAY_AUDIO_MAPS` or `S2U_TEST_MAPS` selection, `./validationMaps`).
 */
import {FsAssetSource} from '@s2u/archive/node';
import {MatchServer} from '../../match/src/server';
import {prepareAudioKit} from './gameplayAudioKit';
import {pouchOf} from '../src/equipment';
const server=new MatchServer({source:new FsAssetSource(process.env.SOCOM_DISC!),host:'127.0.0.1',
 port:Number(process.env.PORT),room:{},maps:(process.env.MAPS||'MP2').split(','),log:e=>console.log(JSON.stringify(e))});
setInterval(()=>server.resetRates(),1000).unref();await server.start();
process.on('message',(m:{request:number;map:string;grenade:number})=>{
 try{
  const rooms=(server as any).rooms as Map<string,any>;
  const room=[...rooms.values()].find(r=>r.map.stem===m.map&&r.players.size>=4);
  if(!room)throw Error('four-client room not ready: '+JSON.stringify([...rooms].map(([key,r])=>({key,map:r.map.stem,players:r.players.size}))));
  const seats=[...room.players.values()] as any[];
  for(const p of seats)if(p.alive)room.kill(p,null,null,'suicide',5,'death_stand_chest01');
  // Exercise the real dead-player loadout validator; never write inventory counts or relax team valves.
  if(!room.kits?.map)throw Error('original map arsenal unavailable');
  const plans=new Map<number,ReturnType<typeof prepareAudioKit>>();
  for(const p of seats){
   const base=room.typeKit(p,p.nextChar);
   const plan=prepareAudioKit(room.kits.table.arsenal,room.kits.map.valves,p.team,base,m.grenade);
   room.loadout(p.id,{picks:plan.picks});
   if(JSON.stringify(p.picks)!==JSON.stringify(plan.picks)||JSON.stringify(p.next??base)!==JSON.stringify(plan.kit))throw Error('fixture kit refused by original restrictions');
   plans.set(p.id,plan);
  }
  room.startRound(false);
  const players=[...room.players.values()] as any[],s=players[0].sim.walker.state;
  const origin=[s.x,s.y,s.z],yaw=s.yaw;
  players.forEach((p,i)=>room.spawn(p,'respawn',{at:[origin[0]+i*8,origin[1],origin[2]],yaw}));
  const prepared=players.map(p=>{
   const plan=plans.get(p.id)!;
   const pouch=pouchOf(plan.kit,room.kits.table);
   if(JSON.stringify(p.loadout)!==JSON.stringify(plan.kit)||JSON.stringify(p.grenades)!==JSON.stringify(pouch))throw Error('spawned audio fixture kit/pouch differs from accepted plan');
   return {id:p.id,team:p.team,char:p.nextChar,kit:[...plan.kit],picks:plan.picks,pouch};
  });
  process.send?.({request:m.request,ok:true,prepared});
 }catch(e){process.send?.({request:m.request,error:String(e)});}
});
