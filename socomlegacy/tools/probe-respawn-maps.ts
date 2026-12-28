/**
 * Every disc map as a respawn match: what the disc itself holds for it (docs/plans' "respawn on every map" table).
 * Reads local disc files through the production readers and prints derived metadata only; nothing is extracted or written.
 *
 *   npx tsx tools/probe-respawn-maps.ts [MP61 ...]             the records, the mission's things, the weapons: one JSON line a map
 *   npx tsx tools/probe-respawn-maps.ts --reach MP61 [...]     who reaches whom on foot and by ladder, barriers shut and blown
 *   ... --reach MP61 --shut --close                            a cut-off side, with jumps, drops and climbs taken generously
 *   ... --reach MP61 --shut --close --play [--seconds=150]     the same, each such move tried by the mover itself
 *
 * `--reach` uses the bots' walking graph (`WalkingNavigation`): walking and ladders, every door and nothing jumped, vaulted
 * or dropped. "Not reached" is therefore "not on foot", never proof that a player is shut in.
 */
import { join, resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { Zar, parseRdr, parseZdb, zdbMember } from '@s2u/archive';
import { ITEM, missionValves, parseMissionList, probeGround, probeWater, segmentHit } from '@s2u/scene';
import { WalkingNavigation } from '../packages/match/src/bots/navigation';
import { CLIMBABLE } from '../packages/viewer/src/climb';
import { loadKitSource } from '../packages/viewer/src/loadout';
import { groundPolygons, Walker } from '../packages/viewer/src/mover';
import { MoverSim } from '../packages/viewer/src/net/moverSim';
import { Button, TICK_HZ } from '../packages/viewer/src/net/protocol';
import { loadSimClips, loadSimMap, type SimMap } from '../packages/viewer/src/simMap';
import { Traversal } from '../packages/viewer/src/traversal';
import { ROOM_SKIP_EFFECTS_READING, WorldState } from '../packages/viewer/src/worldState';

const args = process.argv.slice(2), reach = args.includes('--reach');
const disc = process.env.SOCOM_DISC ?? join(resolve(import.meta.dirname, '..'), 'public/maps');
const source = new FsAssetSource(disc);
const kits = await loadKitSource(source);
const clips = args.includes('--play') ? await loadSimClips(source) : null;
if (!kits) throw new Error('no RUN/ZWEAPON.ZAR and RUN/READERC.ZAR: set SOCOM_DISC');
const missions = parseMissionList(Zar.parse(kits.readerc));
let stems = args.filter((a) => /^MP\d+$/i.test(a)).map((a) => a.toUpperCase());
if (!stems.length) stems = [1, 2, 5, 6, 7, 8, 9, 10, 11, 12, 51, 52, 53, 61, 62, 64, 71, 72, 73, 81, 82, 83].map((n) => `MP${n}`);
const r1 = (n: number): number => Math.round(n * 10) / 10;
type Slot = SimMap['respawns'][number];
const flat = (a: Slot, b: Slot): number => Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2]);
const nearest = (s: Slot, list: Slot[]): number => Math.min(...list.map((t) => flat(s, t)));
const range = (list: number[]): string => list.length ? `${r1(Math.min(...list))}..${r1(Math.max(...list))}` : '-';

/** Water over the record's floor (`probeWater`, the game's own water line), in units; 0 dry. */
const depth = (map: SimMap, s: Slot): number => Math.max(0, (probeWater(map.grid, s.position[0], s.position[2])[0] ?? -Infinity) - s.position[1]);

async function survey(stem: string): Promise<void> {
  const map = await loadSimMap(source, `RUN/${stem}.ZDB`, kits);
  const side = (list: Slot[], n: number): Slot[] => list.filter((s) => s.side === n);
  const bad: string[] = [];
  const pools = [0, 1].map((n) => {
    const re = side(map.respawns, n), st = side(map.slots, n), foe = side(map.respawns, 1 - n);
    for (const s of re) {
      const hit = s.onFloor ? probeGround(map.grid, s.position[0], s.position[2]).find((h) => Math.abs(h.y - s.position[1]) < 0.01) : undefined;
      const wet = depth(map, s), up = hit?.normal[1] ?? 0;
      if (!s.onFloor) bad.push(`${n}/${s.index} no floor`);
      else if (up < 0.643) bad.push(`${n}/${s.index} slope ${up.toFixed(3)}`);
      if (wet > 0.5) bad.push(`${n}/${s.index} water ${wet.toFixed(1)}`);
    }
    return { starts: st.length, respawns: re.length, toOwnStart: range(re.map((s) => nearest(s, st))), toEnemyRespawn: range(re.map((s) => nearest(s, foe))) };
  });
  const bytes = new Uint8Array(await source.read(`RUN/${stem}.ZDB`)), toc = parseZdb(bytes), reader = Zar.parse(zdbMember(bytes, toc, 'READERM.ZAR'));
  const key = reader.root.children.find((k) => k.name.toLowerCase() === 'mission.rdr');
  const valves = key ? missionValves(parseRdr(reader.data(key))) : new Map<string, number>();
  const enable = Object.fromEntries([...valves].filter(([n]) => /^Enable_(c4|RPG|LAW|satchel|claymore|MGL|M79|203)/i.test(n)));
  const polys = map.grid.objects.flatMap((o) => o.kind === 'collision' ? [...o.polys] : []);
  const world = map.meta ? new WorldState(map.meta, map.ground, map.grid) : null;
  console.log(JSON.stringify({
    stem, name: map.name, type: missions.get(stem)?.type ?? 0, pools, bad,
    actions: (map.meta?.actions ?? []).map((a) => [a.node, a.type || 'typeless', a.team ?? '', a.valve, a.descriptor].join('|')),
    turrets: (map.turrets ?? []).map((t) => t.name), ladders: new Traversal(map.grid, polys).ladders.length,
    doors: map.doors?.length ?? 0, gates: map.gates?.length ?? 0, cranes: map.cranes?.length ?? 0,
    health: (world?.health.list ?? []).map((d) => d.root.split('/').slice(1, 2).join('')).filter((v, i, a) => a.indexOf(v) === i),
    people: map.escortees?.map((e) => e.name) ?? [], bomb: !!map.bombStart,
    zones: (map.ai?.maps ?? []).flatMap((m) => m.zones).map((z) => `${z.name}:${z.kind}`), enable,
  }));
}

interface Graph { nodes: { edges?: number[] }[]; ladderEdges: Map<number, Map<number, unknown>> }
function reached(nav: WalkingNavigation, from: number[]): Uint8Array {
  const g = nav as unknown as Graph, seen = new Uint8Array(g.nodes.length), open = [...from];
  for (const id of from) seen[id] = 1;
  while (open.length) {
    const id = open.pop()!;
    for (const to of [...(g.nodes[id]!.edges ?? []), ...(g.ladderEdges.get(id)?.keys() ?? [])]) if (!seen[to]) { seen[to] = 1; open.push(to); }
  }
  return seen;
}

/**
 * A cut-off side looked at for what walking and ladders leave out: running jumps, drops and climbs, taken GENEROUSLY (not
 * the mover's own: any map point within 70 units and at most 20 higher, or within 60 of a climbable face and at most 60
 * higher, with a clear line over). Not reached even so: shut. Reached: each link of the way is printed, to be looked at.
 */
function closeLook(stem: string, map: SimMap, nav: WalkingNavigation, seen: Uint8Array[], own: number[][], walls: (readonly [string, readonly number[] | null | undefined])[]): void {
  const g = nav as unknown as Graph, at = nav.nodes.map((n) => n.at), cell = 70, buckets = new Map<string, number[]>();
  const key = (x: number, z: number): string => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  at.forEach((p, i) => { const k = key(p[0], p[2]); (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i); });
  const faces: number[][] = [];
  for (const poly of groundPolygons(map.ground)) if (CLIMBABLE.has(poly.appflags ?? 0)) {
    let x = 0, z = 0, top = -Infinity; const n = poly.points.length / 3;
    for (let i = 0; i < poly.points.length; i += 3) { x += poly.points[i]! / n; z += poly.points[i + 2]! / n; top = Math.max(top, poly.points[i + 1]!); }
    faces.push([x, z, top]);
  }
  const clear = (a: readonly number[], b: readonly number[], y: number): boolean =>
    !segmentHit(map.grid, [a[0]!, a[1]! + 6, a[2]!], [a[0]!, y, a[2]!]) && !segmentHit(map.grid, [a[0]!, y, a[2]!], [b[0]!, y, b[2]!]) && !segmentHit(map.grid, [b[0]!, y, b[2]!], [b[0]!, b[1]! + 3, b[2]!]);
  // `--play`: each generous link tried by the mover itself (`MoverSim`, as `BotClimbDiscovery` drives it): run at it, with
  // and without a jump, CLIMB pressed when offered; only where the body comes to stand counts. Capped by `--seconds`.
  const play = args.includes('--play'), until = performance.now() + 1000 * Number(args.find((a) => a.startsWith('--seconds='))?.slice(10) ?? 150);
  const stand = (x: number, y: number, z: number): number => {
    let best = -1, d = 12;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const i of buckets.get(key(x + dx * 12, z + dz * 12)) ?? []) {
      const p = at[i]!, e = Math.hypot(p[0] - x, p[2] - z) + Math.abs(p[1] - y); if (e < d && !segmentHit(map.grid, [x, y + 10, z], [p[0], p[1] + 10, p[2]])) { d = e; best = i; }   // never through a thin wall
    }
    return best;
  };
  const tryIt = (a: readonly number[], b: readonly number[], jumpAt: number): { ids: number[]; fell: number } => {
    const out = { ids: [] as number[], fell: 0 }, w = new Walker(map.grid), moves = new Traversal(map.grid, groundPolygons(map.ground));
    w.idleFrame = false; moves.setClips(clips!.clips, clips!.table); w.actionRoots = clips!.roots;
    const d = Math.hypot(b[0]! - a[0]!, b[2]! - a[2]!) || 1, ux = (b[0]! - a[0]!) / d, uz = (b[2]! - a[2]!) / d;
    const back = [a[0]! - ux * 25, a[1]! + 10, a[2]! - uz * 25] as const;
    const run = jumpAt > 0 && !segmentHit(map.grid, [a[0]!, a[1]! + 10, a[2]!], [...back]) && stand(back[0], a[1]!, back[2]) >= 0;
    if (!w.place(run ? back[0] : a[0]!, a[1]! + 4, run ? back[2] : a[2]!)) return out;
    const yaw = Math.atan2(-ux, -uz) * 180 / Math.PI; w.state.yaw = yaw;
    const sim = new MoverSim(w, moves); sim.ai = true;
    let top = w.state.y, pressed = false, jumped = false;
    for (let t = 0; t < 4 * TICK_HZ; t++) {
      const st = w.state, prompt = moves.climbPrompt(); let buttons = 0;
      if (prompt?.visible && prompt.kind !== 'ladder' && !pressed && !moves.busy()) { pressed = true; buttons = prompt.automatic ? 0 : Button.Action; }
      else if (jumpAt > 0 && !jumped && t / TICK_HZ >= jumpAt) { jumped = true; buttons = Button.Jump | Button.ActionHeld; }
      else if (jumped) buttons = Button.ActionHeld;
      sim.apply({ seq: sim.seq + 1, yaw: st.yaw, pitch: 0, turn: 0, buttons, stance: 0, weapon: sim.weapon, forward: 1, right: 0 });
      if (w.airborne || moves.busy()) { top = Math.max(top, w.state.y); continue; }
      out.fell = Math.max(out.fell, top - w.state.y); top = w.state.y;
      if (t % 4 === 0) { const id = stand(w.state.x, w.state.y, w.state.z); if (id >= 0 && out.ids.at(-1) !== id) out.ids.push(id); }
    }
    return out;
  };
  const began = performance.now();
  for (const side of [0, 1] as const) {
    const tried = new Set<string>(); let tries = 0, stopped = false;
    const got = Uint8Array.from(seen[side]!), from = new Map<number, [number, string]>(), queue = at.map((_, i) => i).filter((i) => got[i]);
    for (let q = 0; q < queue.length; q++) {
      const id = queue[q]!, a = at[id]!;
      for (const to of [...(g.nodes[id]!.edges ?? []), ...(g.ladderEdges.get(id)?.keys() ?? [])]) if (!got[to]) { got[to] = 1; from.set(to, [id, 'walk']); queue.push(to); }
      const near = faces.filter((f) => Math.hypot(f[0]! - a[0], f[1]! - a[2]) < 60 && f[2]! > a[1] && f[2]! < a[1] + 70);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const to of buckets.get(key(a[0] + dx * cell, a[2] + dz * cell)) ?? []) {
        if (got[to]) continue;
        const b = at[to]!, far = Math.hypot(b[0] - a[0], b[2] - a[2]), up = b[1] - a[1];
        const how = far <= 70 && up <= 20 ? (up < -20 ? 'drop' : 'jump') : far <= 60 && up <= 60 && near.some((f) => Math.abs(f[2]! - b[1]) < 12) ? 'climb' : '';
        if (!how || !clear(a, b, Math.max(a[1], b[1]) + 14)) continue;
        if (play) {
          const k = `${Math.floor(a[0] / 20)},${Math.floor(a[1] / 20)},${Math.floor(a[2] / 20)},${Math.round(Math.atan2(b[0] - a[0], b[2] - a[2]) * 6 / Math.PI)}`;
          if (tried.has(k)) continue;
          if (performance.now() > until + side * (until - began)) { stopped = true; continue; }
          tried.add(k);
          for (const jumpAt of [0, 0.35, 0.7]) {
            tries++;
            const got1 = tryIt(a, b, jumpAt);
            for (const n of got1.ids) if (!got[n]) { got[n] = 1; from.set(n, [id, `${how}${jumpAt ? ', jumping' : ''}, fell ${r1(got1.fell)}`]); queue.push(n); }
          }
          continue;
        }
        got[to] = 1; from.set(to, [id, how]); queue.push(to);
      }
    }
    const foes = own[1 - side]!, hit = foes.filter((id) => got[id]), way: string[] = [];
    for (let id: number | undefined = hit[0]; id !== undefined && from.has(id); id = from.get(id)![0]) {
      const [prev, how] = from.get(id)!;
      if (how !== 'walk') way.unshift(`${how} ${at[prev]!.map(r1).join(',')} -> ${at[id]!.map(r1).join(',')}`);
    }
    console.log(JSON.stringify({ stem, close: side === 0 ? 'SEAL' : 'Terrorist', ...(play ? { played: tries, stopped } : {}), walks: seen[side]!.reduce((n, v) => n + v, 0), generous: got.reduce((n, v) => n + v, 0), reachesPlaces: `${hit.length}/${foes.length}`, way, walls: walls.map(([n, p]) => `${n}@${p?.map(r1).join(',')}`) }));
  }
}

async function reachOf(stem: string, blow: boolean): Promise<void> {
  const map = await loadSimMap(source, `RUN/${stem}.ZDB`, kits), began = performance.now();
  const world = new WorldState(map.meta!, map.ground, map.grid);
  world.skipEffects = ROOM_SKIP_EFFECTS_READING;
  world.applyInitial();
  const c4 = kits!.table.throwables!.get(ITEM.C4)!;
  const barriers = world.health.list.filter((d) => d.program.sequences.some((q) => q.ops.some((op) =>
    op.op === 'executeAction' && map.meta!.actions.some((a) => a.typeCode === 8 && a.valve.toLowerCase() === op.anim.toLowerCase()))));
  const blown: string[] = [];
  if (blow) {
    for (const b of barriers) {
      const point = world.placeOf(b.targetPath);
      if (point && world.health.hitAt(b.targetPath, { kind: 'explosion', rating: c4.record.explosionDamage, modifier: c4.record.damageModifier ?? 0, piercing: c4.piercing, point }).died) blown.push(b.targetPath.split('/')[1]!);
    }
    for (let i = 0; i < 600; i++) world.step(1 / 60);
  }
  const data = new WalkingNavigation(map, undefined, true).prepare();
  const nav = new WalkingNavigation(map, data, false, { ladders: true });
  const ids = [0, 1].map((n) => map.respawns.filter((s) => s.side === n && s.onFloor).map((s) => nav.nearest([...s.position])));
  const own = ids.map((list) => [...new Set(list.filter((id): id is number => id !== null))]);
  const seen = own.map((list) => reached(nav, list));
  if (args.includes('--close')) { closeLook(stem, map, nav, seen, own, barriers.map((b) => [b.targetPath.split('/')[1]!, world.placeOf(b.targetPath)] as const)); return; }
  const count = (a: Uint8Array): number => a.reduce((n, v) => n + v, 0);
  // Each place by itself, starts too: how far it walks and how many of the other side's respawn places it reaches
  const groups = new Map<string, string[]>(), memo = new Map<number, string>();
  for (const [kind, list] of [['start', map.slots], ['respawn', map.respawns]] as const) for (const s of list) {
    if (!s.onFloor || s.side < 0 || s.side > 1) continue;
    const id = nav.nearest([...s.position]), foes = own[1 - s.side]!;
    let key = 'no node';
    if (id !== null) {
      const at = id * 2 + s.side;
      if (!memo.has(at)) { const w = reached(nav, [id]); memo.set(at, `walks ${count(w)}, other side ${foes.filter((f) => w[f]).length}/${foes.length}`); }
      key = memo.get(at)!;
    }
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(`${kind} ${s.side}/${s.index} @${s.position.map(r1).join(',')}`);
  }
  const places = [...groups].sort((a, b) => b[1].length - a[1].length).map(([key, list], i) => (i === 0 ? `${key}: ${list.length} places` : `${key}: ${list.length} places: ${list.join(' ')}`));
  console.log(JSON.stringify({
    stem, state: blow ? 'blown' : 'shut', barriers: barriers.map((b) => b.targetPath.split('/')[1]), blown, nodes: nav.nodes.length,
    ladders: `${nav.ladderLinks.length} linked, ${nav.rejectedLadderLinks.length} refused`,
    places, unattached: ids.map((l) => l.filter((id) => id === null).length),
    reach: seen.map(count), sealToTerr: own[1]!.filter((id) => seen[0]![id]).length + '/' + own[1]!.length,
    terrToSeal: own[0]!.filter((id) => seen[1]![id]).length + '/' + own[0]!.length,
    onlySeal: nav.nodes.filter((_, i) => seen[0]![i] && !seen[1]![i]).length, onlyTerr: nav.nodes.filter((_, i) => seen[1]![i] && !seen[0]![i]).length,
    neither: nav.nodes.filter((_, i) => !seen[0]![i] && !seen[1]![i]).length, seconds: r1((performance.now() - began) / 1000),
  }));
}

if (!reach) {
  try {
    for (const [id, t] of kits.table.throwables ?? []) console.log(JSON.stringify({ weapon: id, name: t.record.name, blast: t.record.explosionDamage, modifier: t.record.damageModifier ?? 0, impact: t.record.impactDamage ?? 0 }));
  } catch (e) { console.log(JSON.stringify({ weapons: 'failed', why: e instanceof Error ? e.message : String(e) })); }
}
for (const stem of stems) {
  try {
    if (reach) { for (const blow of [false, true]) if (!args.includes(blow ? '--shut' : '--blown')) await reachOf(stem, blow); }
    else await survey(stem);
  } catch (e) { console.log(JSON.stringify({ stem, failed: e instanceof Error ? e.message : String(e) })); process.exitCode = 1; }
}
