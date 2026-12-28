/**
 * Test-only match server for `bulletPassing.spec.ts` (LATER 644; product track, a test -- no page's or room's game
 * behaviour changes): the real `MatchServer`, as `./gameplayAudioServer` runs it, and one IPC fixture with three asks.
 * - `prepare`: every seat killed, the shooter's primary asked through the room's own loadout validator (`applyPicks`
 *   under the map's valves, then `room.loadout` -- no count written, no team valve relaxed; the other seat its type's
 *   kit), a new round (each seat at its start slot). The shooter is the first seat whose side may carry the weapon,
 *   SEAL first.
 * - `place`: one seat respawned at a point, facing `yaw` (`room.spawn(p, 'respawn', { at, yaw })`, as
 *   `./gameplayAudioServer` places its seats; the floor is picked under the point as a spawn picks it).
 * - `shots`: the room's `shot` events since the last ask, read off its broadcast and passed on unchanged -- the round's
 *   segment every other page's `roundPast` takes (`from`, `end ?? to`, `./netPage`) -- and the shooter's refusals.
 * The rounds themselves are the shooter's page's (its controller's R1). The maps are the spec's (`MAPS`).
 */
import {FsAssetSource} from '@s2u/archive/node';
import {applyPicks,type Loadout,type Pick} from '@s2u/scene';
import {MatchServer} from '../../match/src/server';
type V3=[number,number,number];
type Shot={id:number;weapon:number;from:V3;to:V3;end?:V3;body?:number};
type Ask={request:number;op:'prepare';map:string;weapon:number}|{request:number;op:'place';map:string;id:number;at:V3;yaw:number}|{request:number;op:'shots';map:string};
const server=new MatchServer({source:new FsAssetSource(process.env.SOCOM_DISC!),host:'127.0.0.1',
 port:Number(process.env.PORT),room:{},maps:(process.env.MAPS||'MP2').split(','),log:e=>console.log(JSON.stringify(e))});
setInterval(()=>server.resetRates(),1000).unref();await server.start();
const watched=new WeakSet<object>(),shots:Shot[]=[];
function roomOf(map:string):any{
 const rooms=(server as any).rooms as Map<string,any>;
 const room=[...rooms.values()].find(r=>r.map.stem===map&&r.players.size>=2);
 if(!room)throw Error('two-client room not ready: '+JSON.stringify([...rooms].map(([key,r])=>({key,map:r.map.stem,players:r.players.size}))));
 if(!watched.has(room)){
  // Observation only: each `shot` copied as it goes out, then sent exactly as the room sent it.
  const send=room.broadcast.bind(room);
  room.broadcast=(ev:any,except?:number)=>{
   if(ev?.type==='shot')shots.push({id:ev.id,weapon:ev.weapon,from:[...ev.from] as V3,to:[...ev.to] as V3,...(ev.end?{end:[...ev.end] as V3}:{}),...(ev.body!==undefined?{body:ev.body}:{})});
   send(ev,except);
  };
  watched.add(room);
 }
 return room;
}
const feetOf=(p:any)=>{const s=p.sim.walker.state;return {id:p.id,team:p.team as string,feet:[s.x,s.y,s.z] as V3,yaw:s.yaw as number,kit:[...p.loadout] as number[]};};
function prepare(map:string,weapon:number){
 const room=roomOf(map);
 const seats=[...room.players.values()] as any[];
 if(seats.length!==2)throw Error(`expected two seats, found ${seats.length}`);
 if(!room.kits?.map)throw Error('original map arsenal unavailable');
 for(const p of seats)if(p.alive)room.kill(p,null,null,'suicide',5,'death_stand_chest01');
 const plan=(p:any):{picks:Pick[];kit:Loadout}|null=>{
  const base=room.typeKit(p,p.nextChar) as Loadout,picks:Pick[]=base[0]===weapon?[]:[{slot:0,id:weapon}];
  const out=applyPicks(room.kits.table.arsenal,room.kits.map.valves,p.team,base,picks);
  return 'refused' in out?null:{picks,kit:out.loadout};
 };
 const shooter=[...seats].sort((a,b)=>(a.team==='seal'?0:1)-(b.team==='seal'?0:1)).find(p=>plan(p)!==null);
 if(!shooter)throw Error(`no seat's side may carry item ${weapon}`);
 for(const p of seats){
  const want=p===shooter?plan(p)!:{picks:[] as Pick[],kit:room.typeKit(p,p.nextChar) as Loadout};
  room.loadout(p.id,{picks:want.picks});
  if(JSON.stringify(p.picks)!==JSON.stringify(want.picks)||JSON.stringify(p.next??room.typeKit(p,p.nextChar))!==JSON.stringify(want.kit))throw Error('fixture kit refused by original restrictions');
 }
 room.startRound(false);
 const after=seats.map(feetOf);
 if(after.find(s=>s.id===shooter.id)!.kit[0]!==weapon)throw Error(`shooter spawned without item ${weapon}`);
 shots.length=0;
 return {shooter:shooter.id as number,seats:after};
}
process.on('message',(m:Ask)=>{
 try{
  if(m.op==='prepare')process.send?.({request:m.request,ok:true,...prepare(m.map,m.weapon)});
  else if(m.op==='place'){
   const room=roomOf(m.map),p=room.players.get(m.id);
   if(!p)throw Error(`no seat ${m.id}`);
   room.spawn(p,'respawn',{at:m.at,yaw:m.yaw});
   process.send?.({request:m.request,ok:true,seat:feetOf(p)});
  }else if(m.op==='shots'){
   const room=roomOf(m.map);
   const refused=Object.fromEntries([...room.players.values()].map((p:any)=>[p.id,{...p.signals?.refused}]));
   process.send?.({request:m.request,ok:true,shots:shots.splice(0),refused});
  }else throw Error('unknown ask '+JSON.stringify(m));
 }catch(e){process.send?.({request:m.request,error:String(e)});}
});
