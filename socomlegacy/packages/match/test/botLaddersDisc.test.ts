import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { findLadders } from '@s2u/scene';
import { describe, expect, it } from 'vitest';
import { BOT_BEHAVIOURS_OFF } from '../src/botGates';
import { groundPolygons, Walker } from '../../viewer/src/mover';
import { loadSimClips, loadSimMap } from '../../viewer/src/simMap';
import { Traversal } from '../../viewer/src/traversal';
import { MoverSim } from '../../viewer/src/net/moverSim';
import { WalkingNavigation, validateBotNavigation, type Point } from '../src/bots/navigation';
import { BotLadderDrive } from '../src/bots/ladderDrive';
import { MatchBots } from '../src/bots/matchBots';
import { Room } from '../src/room';
import { loadKitSource, simKitsFromBytes } from '../../viewer/src/loadout';
import { PROTOCOL_VERSION, TICK_HZ } from '../../viewer/src/net/protocol';
import { discMapStems } from '../src/bots/buildNavigation';

const disc = process.env.SOCOM_DISC;
const navDir = process.env.S2U_BOT_NAV_DIR ?? resolve('public/maps/nav');
const have = !!disc && ['MP2','MP81'].every(stem => existsSync(resolve(disc, `RUN/${stem}.ZDB`)) && existsSync(resolve(navDir, `${stem}.json`)))
  && ['RUN/MOTION_P.ZAR','RUN/READERC.ZAR','RUN/ZWEAPON.ZAR'].every(file => existsSync(resolve(disc,file)));

describe.skipIf(!have)('native ladder bot commands on Frostfire and Chain Reaction (dev disc)', () => {
  it.skipIf(process.env.S2U_ALL_BOT_LADDERS !== '1')('all 22 maps: attached native ladders complete both directions', async () => {
    const source = new FsAssetSource(disc!), stems = await discMapStems(source), clips = await loadSimClips(source);
    expect(stems).toHaveLength(22);
    let spans = 0, directions = 0;
    const rejected: {map:string; path:string; up:boolean; reason:string}[] = [];
    for (const stem of stems) {
      const map = await loadSimMap(source, `RUN/${stem}.ZDB`), polys = groundPolygons(map.ground);
      const prepared = validateBotNavigation(map, JSON.parse(readFileSync(resolve(navDir, `${stem}.json`), 'utf8')))!;
      expect(prepared, stem).not.toBeNull();
      const nav = new WalkingNavigation(map, prepared, false, { ladders: true }), ladders = findLadders(polys, map.grid);
      expect(nav.rejectedLadderLinks, `${stem} every native direction remains admitted`).toEqual([]);
      expect(nav.ladderLinks.length + nav.rejectedLadderLinks.length, `${stem} complete directional census`).toBe(ladders.length * 2);
      rejected.push(...nav.rejectedLadderLinks.map(l => ({map:stem, path:l.ladder.path, up:l.up, reason:l.reason})));
      spans += ladders.length;
      for (const link of nav.ladderLinks) {
        const walker = new Walker(map.grid), moves = new Traversal(map.grid, polys);
        moves.setClips(clips.clips, clips.table);
        const sim = new MoverSim(walker, moves), drive = new BotLadderDrive(link, 0, (at,destination) => nav.canWalk(at, destination));
        walker.place(...link.entry); walker.state.yaw = 90;
        let result: ReturnType<BotLadderDrive['step']> | undefined;
        for (let tick = 0; tick < 3000; tick++) {
          result = drive.step(sim, tick);
          if (result.command) sim.apply(result.command);
          if (result.done) break;
        }
        const at: Point = [walker.state.x, walker.state.y, walker.state.z];
        expect(result, `${stem} ${JSON.stringify({link,at,state:moves.state()})}`).toMatchObject({done:true, failed:false});
        expect(nav.canWalk(at, link.exit), JSON.stringify({stem, ladder:link.ladder, up:link.up, at, exit:link.exit, airborne:walker.airborne, nearest:nav.nearest(at)})).toBe(true);
        directions++;
      }
    }
    // US disc census through findLadders over RUN/MP*.ZDB APP_LADDER polygons: discovery loss must fail too.
    expect(spans).toBe(39);
    expect(directions).toBe(78);
    console.log(`All-map native ladder audit: ${stems.length} maps, ${spans} spans, ${directions} traversed directions; rejected=${JSON.stringify(rejected)}`);
  }, 180_000);

  it.each(['MP2','MP81'])('%s attaches and traverses every native ladder in both directions', async stem => {
    const source = new FsAssetSource(disc!), map = await loadSimMap(source, `RUN/${stem}.ZDB`), clips = await loadSimClips(source);
    const prepared = validateBotNavigation(map, JSON.parse(readFileSync(resolve(navDir, `${stem}.json`), 'utf8')))!;
    expect(prepared).not.toBeNull();
    const nav = new WalkingNavigation(map, prepared, false, { ladders: true }), polys = groundPolygons(map.ground), ladders = findLadders(polys, map.grid);
    expect(ladders.length).toBeGreaterThan(0);
    expect(nav.ladderLinks.length).toBe(ladders.length * 2);
    for (const link of nav.ladderLinks) {
      const walker = new Walker(map.grid), moves = new Traversal(map.grid, polys);
      moves.setClips(clips.clips, clips.table);
      const sim = new MoverSim(walker, moves), drive = new BotLadderDrive(link, 0, (at,destination) => nav.canWalk(at, destination));
      walker.place(...link.entry); walker.state.yaw = 90;
      let result: ReturnType<BotLadderDrive['step']> | undefined;
      for (let tick = 0; tick < 3000; tick++) {
        result = drive.step(sim, tick);
        if (result.command) sim.apply(result.command);
        if (result.done) break;
      }
      const at: Point = [walker.state.x, walker.state.y, walker.state.z];
      expect(result, `${stem} ${link.ladder.path} up=${link.up}: ${JSON.stringify(at)}`).toMatchObject({done:true, failed:false});
      expect(nav.canWalk(at, link.exit), `${stem} exit reaches its walking layer`).toBe(true);
    }
  }, 90_000);

  it('Chain Reaction routes both teams between their native starting layers using explicit ladder legs', async () => {
    const map = await loadSimMap(new FsAssetSource(disc!), 'RUN/MP81.ZDB');
    const prepared = validateBotNavigation(map, JSON.parse(readFileSync(resolve(navDir, 'MP81.json'), 'utf8')))!;
    const nav = new WalkingNavigation(map, prepared, false, { ladders: true });
    const a = map.slots.find(s => s.side === 0)!.position, b = map.slots.find(s => s.side === 1)!.position;
    for (const [from,to] of [[a,b],[b,a]]) {
      const route = nav.route([...from!], [...to!]);
      expect(route.length).toBeGreaterThan(0);
      expect(route.some((p, i) => nav.ladderLink(p, route[i + 1]) !== null)).toBe(true);
      let previous: Point = [...from!];
      for (const point of route) {
        expect(nav.ladderLink(previous, point) !== null || nav.canWalk(previous, point), `unchecked segment ${JSON.stringify([previous,point])}`).toBe(true);
        previous = point;
      }
    }
  }, 90_000);

  it.each(['seal','terrorist'] as const)('a real Chain Reaction %s CPU leaves its starting layer through native ladder input', async team => {
    const source = new FsAssetSource(disc!), kitSource = await loadKitSource(source);
    expect(kitSource).not.toBeNull();
    const map = await loadSimMap(source, 'RUN/MP81.ZDB', kitSource), clips = await loadSimClips(source);
    const kits = simKitsFromBytes(kitSource!, await source.read('RUN/MP81.ZDB'));
    expect(kits.map).not.toBeNull();
    const a: Point = [...map.slots.find(s => s.side === 0)!.position], b: Point = [...map.slots.find(s => s.side === 1)!.position];
    const prepared = validateBotNavigation(map, JSON.parse(readFileSync(resolve(navDir, 'MP81.json'), 'utf8')))!;
    let now = 0, seed = 7;
    const random = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
    const room = new Room(map, clips, {heldLaunch:true, now:() => now, random:() => 0}, null, kits);
    room.hello(1, {send:() => {}, close:() => {}}, {type:'hello', version:PROTOCOL_VERSION, name:'Navigation tester', map:map.stem}, '',
      {host:true, side:team === 'seal' ? 'terrorist' : 'seal'});
    const bots = new MatchBots(room, {behaviours:{ ...BOT_BEHAVIOURS_OFF, ladders:true }, navigation:prepared, kits, random, teamProfile:{
      seal:[{lane:'test-goal', roles:['rush'], via:[], goals:[b]}],
      terrorist:[{lane:'test-goal', roles:['rush'], via:[], goals:[a]}],
    }});
    try {
      bots.setRoster({seal:team === 'seal' ? 1 : 0, terrorist:team === 'terrorist' ? 1 : 0});
      room.launch(0); room.text(1, {type:'loaded'});
      const player = room.player(bots.botIds()[0]!)!, body = player.sim;
      const start = [body.walker.state.x, body.walker.state.y, body.walker.state.z];
      expect(team === 'seal' ? start[1]! > 230 : start[1]! < 50, 'the actual native start is on the opposite layer').toBe(true);
      const events: string[] = [];
      (body.moves as Traversal).on(e => { if (e.type === 'ladderMount' || e.type === 'ladderDismount') events.push(e.type); });
      const destinationLayer = () => team === 'seal' ? body.walker.state.y < 50 : body.walker.state.y > 230;
      for (let tick = 0; tick < 180 * TICK_HZ && !(destinationLayer() && events.includes('ladderDismount')); tick++) {
        now += 1000 / TICK_HZ; bots.step(); room.step();
      }
      expect(player.sim, 'navigation must not rely on death/respawn').toBe(body);
      expect(player.alive, JSON.stringify(bots.stats())).toBe(true);
      expect(events, JSON.stringify(bots.stats())).toContain('ladderDismount');
      expect(destinationLayer(), JSON.stringify({at:body.walker.state, bots:bots.stats()})).toBe(true);
    } finally { bots.dispose(); }
  }, 120_000);

  it.skipIf(!disc || !existsSync(resolve(disc,'RUN/MP82.ZDB')) || !existsSync(resolve(navDir,'MP82.json')))
  ('a Guidance CPU aligns to a legal side entry instead of staying on the blocked ladder centerline', async () => {
    const source = new FsAssetSource(disc!), kitSource = await loadKitSource(source), clips = await loadSimClips(source);
    const map = await loadSimMap(source,'RUN/MP82.ZDB',kitSource);
    const kits = simKitsFromBytes(kitSource!,await source.read('RUN/MP82.ZDB'));
    const prepared = validateBotNavigation(map,JSON.parse(readFileSync(resolve(navDir,'MP82.json'),'utf8')))!;
    const nav = new WalkingNavigation(map, prepared, false, { ladders: true }), link = nav.ladderLinks.find(l => l.up && l.ladder.path.includes('ladder_guardtower1'))!;
    expect(link).toBeDefined();
    const probe = new Walker(map.grid), moves = new Traversal(map.grid,groundPolygons(map.ground));
    moves.setClips(clips.clips,clips.table);
    const sim = new MoverSim(probe,moves), yaw = (Math.atan2(link.ladder.nx,link.ladder.nz) * 180 / Math.PI + 360) % 360;
    probe.place(link.ladder.x + link.ladder.nx * 10,link.entry[1],link.ladder.z + link.ladder.nz * 10); probe.state.yaw = yaw;
    for (let i = 0; i < 2 * TICK_HZ; i++) sim.apply({seq:sim.seq+1,yaw,pitch:0,turn:0,buttons:0,stance:0,weapon:0,forward:1,right:0});
    expect(moves.state().kind).toBe('none');
    for (let i = 0; i < 10; i++) sim.apply({seq:sim.seq+1,yaw,pitch:0,turn:0,buttons:0,stance:0,weapon:0,forward:-1,right:0});
    const blocked: Point = [probe.state.x,probe.state.y,probe.state.z];
    expect(Math.hypot(...blocked.map((n,i) => n - link.entry[i]!))).toBeLessThan(6);
    let now = 0;
    const room = new Room(map,clips,{rules:'respawn',heldLaunch:true,now:()=>now,random:()=>0},null,kits);
    room.hello(1,{send:()=>{},close:()=>{}},{type:'hello',version:PROTOCOL_VERSION,name:'Approach tester',map:map.stem},'',{host:true,side:'terrorist'});
    const bots = new MatchBots(room, {behaviours:{ ...BOT_BEHAVIOURS_OFF, ladders:true }, navigation:prepared, kits, random:()=>0.5});
    try {
      bots.setRoster({seal:1,terrorist:0}); room.launch(0); room.text(1,{type:'loaded'});
      const tick = () => {now += 1000/TICK_HZ; bots.step(); room.step();};
      for (let i = 0; i < 5*TICK_HZ; i++) tick();
      const id = bots.botIds()[0]!, player = room.player(id)!;
      // Replace the fixture's warmed-up intent along with its native pose, as a fresh navigation scenario.
      (bots as unknown as {ladderDrives:Map<number,unknown>}).ladderDrives.delete(id);
      player.sim.moves?.reset(player.sim.walker);
      player.sim.walker.place(...blocked); player.sim.walker.state.yaw = yaw;
      (bots as unknown as {actors:Map<number,{route:Point[]}>}).actors.get(id)!.route = [[...link.entry],[...link.exit]];
      const events: string[] = [];
      (player.sim.moves as Traversal).on(e => {if (e.type === 'ladderMount' || e.type === 'ladderDismount') events.push(e.type);});
      for (let i = 0; i < 20*TICK_HZ && !events.includes('ladderDismount'); i++) tick();
      expect(events,JSON.stringify(bots.stats())).toEqual(['ladderMount','ladderDismount']);
      expect(player.alive).toBe(true);
    } finally {bots.dispose();}
  }, 90_000);
});
