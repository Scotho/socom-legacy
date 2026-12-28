// @vitest-environment node
import { existsSync } from 'node:fs';
import { join as pathJoin } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { ITEM, probeGround, segmentHits, type Grid } from '@s2u/scene';
import { loadSimMap } from '../../viewer/src/simMap';
import type { LoadedMap } from '../../viewer/src/loadMap';
import {
  Button, DoorSet, GateSet, groundPolygons, MoverSim, quantiseCommand, TICK_HZ, Traversal, Walker,
  type Command, type SimMap,
} from '../../viewer/src/sim';
import { NetClient, type NetWalk, type WebSocketLike } from '../../viewer/src/net/client';
import { actionPoints } from '../../viewer/src/net/objectiveScore';
import { buildPageWorld } from '../../viewer/src/matchWorld';
import { AUTOSTART_INITIAL_READING, under } from '../../viewer/src/mapMeta';
import { forkSimMap } from '../src/server';
import { Room, type Conn } from '../src/room';

/**
 * OT.R282, the owner's condition of 2026-12-23 ("make sure state works for late joiners"): on the disc's Vigilance, Sujo,
 * Enowapi and Sandstorm in a respawn match, somebody who comes after a wall was opened finds it open -- drawn so, open to
 * his own mover, to the room's and to a line of fire -- and a wall that stands still standing, with nothing of the old
 * opening played for him and no second point. Who comes: a new player, a held seat's page back on its old world, a page
 * loaded again (a new world), a watcher.
 *
 * Real parts: the `Room`, each page's `NetClient` over an in-memory socket, `buildPageWorld`, `GateSet`, `DoorSet`,
 * `MoverSim` with its `Traversal`, all on the disc's own map. A body is put before a wall by hand, on the room and the page alike.
 * NOT here, so not shown by this file:
 * - nothing is rendered: `shown` is what the page tells its view; the Lightweight engine is not run;
 * - no `NetPage`: no lobby client taken into a match, no `late` flag (a body dead until its load), and every page has its
 *   map loaded before it joins;
 * - the C4 is its blast at the wall's middle (`Room.sceneBlast` and `actionDied`, what the charge's fuse runs), not a plant;
 *   a lever and a strike are run in the room, not pressed by a player, so a lever's own sound and handle are not covered;
 * - no round is fired: a line of fire is a line cast on the room's hull and on the page's.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? pathJoin(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(pathJoin(d, 'RUN/MP61.ZDB')));
const have = (stem: string): boolean => !!DISC && existsSync(pathJoin(DISC, `RUN/${stem}.ZDB`));

type V3 = [number, number, number];
const STILL: Omit<Command, 'seq'> = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
const TICK_MS = 1000 / TICK_HZ;
const token = (n: number): string => `${String.fromCharCode(65 + n).repeat(21)}A`;

/** The page's mover as the net client drives it (`heldFrameEndRoom.test.ts`'s), with the climbing driver a page has. */
class PageWalk implements NetWalk {
  sim: MoverSim | null = null;
  tap: ((cmd: Omit<Command, 'seq'>, feet: [number, number, number], facing?: readonly [number, number]) => void) | null = null;
  locked = true;
  private taps = 0;
  constructor(readonly grid: Grid, readonly map: SimMap) {}
  setNetTap(tap: PageWalk['tap']): void { this.tap = tap; this.taps = 0; }
  setLocked(on: boolean): void { this.locked = on; }
  stand(at: readonly [number, number, number], yaw: number): void {
    const w = new Walker(this.grid);
    const t = new Traversal(this.grid, groundPolygons(this.map.ground));
    t.setLadderNet({ id: 0, selfGrant: false, send: () => false });
    this.sim = new MoverSim(w, t);
    w.place(at[0], at[1], at[2]);
    w.state.yaw = yaw;
  }
  respawn(at: readonly [number, number, number], yaw: number, replay: readonly Command[] = []): boolean {
    this.stand(at, yaw);
    for (const c of replay) this.sim!.apply(c);
    return true;
  }
  nudge(dx: number, dy: number, dz: number): void { if (!this.sim) return; const s = this.sim.walker.state; s.x += dx; s.y += dy; s.z += dz; }
  nudgeFacing(dyaw: number, dpitch: number): void { if (!this.sim) return; const s = this.sim.walker.state; s.yaw += dyaw; s.pitch += dpitch; }
  play(input: Omit<Command, 'seq'>): void {
    const seq = ++this.taps;
    if (!this.sim || this.locked) { this.tap?.({ ...input, forward: 0, right: 0 }, [0, 0, 0]); return; }
    const cmd = quantiseCommand({ ...input, seq });
    this.sim.apply(cmd);
    const s = this.sim.walker.state;
    this.tap?.(cmd, [s.x, s.y, s.z], [s.yaw, s.pitch]);
  }
}

/** The page's own parts on one map: its world, its doors and gates, and what its hooks were told. */
function pageParts(pristine: SimMap) {
  const map = forkSimMap(pristine);
  const told = { sounds: [] as string[], effects: [] as string[], log: [] as string[] };
  const shown = new Map<string, boolean>();
  const pw = buildPageWorld(map as unknown as LoadedMap, {
    setNodeActive: (path, on) => { shown.set(path, on); },
    sound: (name) => { told.sounds.push(name); },
    soundSlot: (_key, verb, name) => { if (verb === 'start') told.sounds.push(name); },
    effect: (name) => { told.effects.push(name); },
    log: (line) => { told.log.push(line); },
  })!;
  const doors = new DoorSet(map.doors ?? [], map.ground), gates = new GateSet(map.gates ?? [], map.ground);
  return { map, world: pw.world, grid: pw.grid, told, shown, doors, gates };
}
type Parts = ReturnType<typeof pageParts>;

interface Shape { centre: V3; normal: V3; lines: [V3, V3][] }
interface Wall extends Shape { name: string; target: string; valve: string; points: number; id: number }
/** What stands at a node: its middle, its widest face's normal, and lines straight through up to nine of its own faces, 8 u either side (a plank's boards have gaps). */
function shapeOf(map: SimMap, target: string): Shape {
  const polys = groundPolygons(map.ground);
  const own = map.ground.owners.filter((o) => o.path === target || under(o.path, target)).flatMap((o) => polys.slice(o.first, o.first + o.count));
  expect(own.length, `${target} is solid`).toBeGreaterThan(0);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  let best = 0, normal: V3 = [0, 0, 1];
  const through: [V3, V3][] = [];
  for (const p of own) {
    const at = (i: number): V3 => [p.points[i * 3]!, p.points[i * 3 + 1]!, p.points[i * 3 + 2]!];
    for (let i = 0; i < p.ptcount; i++) at(i).forEach((v, k) => { lo[k] = Math.min(lo[k]!, v); hi[k] = Math.max(hi[k]!, v); });
    const [a, b, c] = [at(0), at(1), at(2)], u = b.map((v, k) => v - a[k]!), w = c.map((v, k) => v - a[k]!);
    const n: V3 = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
    const flat = Math.hypot(n[0], n[2]), size = Math.hypot(...n);
    if (size > 1e-6) {
      const mid = [0, 1, 2].map((k) => Array.from({ length: p.ptcount }, (_, i) => p.points[i * 3 + k]!).reduce((q, v) => q + v, 0) / p.ptcount);
      const end = (far: number): V3 => [0, 1, 2].map((k) => mid[k]! + n[k]! / size * far) as V3;
      through.push([end(8), end(-8)]);
    }
    if (flat > best) { best = flat; normal = [n[0] / flat, 0, n[2] / flat]; }
  }
  return { centre: [0, 1, 2].map((k) => (lo[k]! + hi[k]!) / 2) as V3, normal, lines: through.filter((_, i) => i % Math.ceil(through.length / 9) === 0) };
}
/** The map's blastable walls: each destructible `accessN` or `plankaccessN`. */
function wallsOf(map: SimMap): Wall[] {
  return map.meta!.scene!.destructibles.filter((d) => /^(plank)?access\d+$/i.test(d.anim)).map((d) => {
    const valve = d.program.sequences.flatMap((s) => s.ops).find((o) => o.op === 'executeAction') as { anim: string } | undefined;
    const action = map.meta!.actions.find((a) => a.valve.toLowerCase() === valve?.anim.toLowerCase());
    return { name: d.anim, target: d.targetPath, valve: valve?.anim ?? '', ...shapeOf(map, d.targetPath), points: action ? actionPoints(action) : 0, id: d.id };
  });
}

/** What each line through a wall's faces meets, from either side: what a line of fire meets there. */
const linesThrough = (grid: Grid, w: Shape): number[] => w.lines.map(([a, b]) => segmentHits(grid, a, b).length + segmentHits(grid, b, a).length);

/**
 * The sounds and effects a map plays by itself, by its data: every SOUND and CALL of each program that starts with its set
 * (`AUTOSTART_INITIAL_READING`), and of every program one of those calls. Whether and when one plays can hang on a random
 * draw (Sujo's `lightning_flashes`: `.LIGHTNING`, `.DIST_THUNDER`), so listening for a while does not name them all.
 */
function ownSounds(map: SimMap): Set<string> {
  const programs = map.meta!.scene!.programs.map((l) => l.program), names = new Set<string>(), seen = new Set<string>();
  const read = (program: (typeof programs)[number]): void => {
    if (seen.has(program.name.toLowerCase())) return;
    seen.add(program.name.toLowerCase());
    for (const op of program.sequences.flatMap((q) => q.ops)) {
      if (op.op === 'sound') names.add(op.sound);
      if (op.op !== 'call') continue;
      names.add(op.anim);
      for (const p of programs) if (p.name.toLowerCase() === op.anim.toLowerCase()) read(p);
    }
  };
  for (const p of programs) if (AUTOSTART_INITIAL_READING.startsWithSet(p.flags) && p.name.toLowerCase() !== 'objectives') read(p);
  return names;
}
/** Draws in 0..1 that are the same each run (Park and Miller's), for the maps' random branches. */
const draws = (seed: number) => (): number => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };

interface Way { from: V3; yaw: number; dir: V3 }
const along = (w: Wall, way: Way, s: { x: number; z: number }): number => (s.x - w.centre[0]) * way.dir[0] + (s.z - w.centre[2]) * way.dir[2];
/** A way through a wall on foot: a place before it from where a walk of 1.5 s stops at it shut and passes it open; null, none found. */
function wayThrough(shut: Parts, open: Parts, w: Wall): Way | null {
  const walk = (parts: Parts, way: Way): number => {
    const walker = new Walker(parts.grid);
    walker.driver = new Traversal(parts.grid, groundPolygons(parts.map.ground));
    if (!walker.place(...way.from)) return NaN;
    walker.state.yaw = way.yaw;
    for (let i = 0; i < 17; i++) walker.tick({ forward: 0, right: 0, boost: false });
    for (let i = 0; i < 90; i++) walker.tick({ forward: 1, right: 0, boost: false });
    return along(w, way, walker.state);
  };
  for (const sign of [1, -1]) for (const back of [18, 24, 32, 40]) for (const side of [0, 4, -4, 8, -8]) {
    const dir: V3 = [w.normal[0] * sign, 0, w.normal[2] * sign];
    const x = w.centre[0] - dir[0] * back - dir[2] * side, z = w.centre[2] - dir[2] * back + dir[0] * side;
    for (const g of probeGround(shut.grid, x, z)) {
      if (g.normal[1] < 0.8 || Math.abs(g.y - w.centre[1]) > 30) continue;
      const way: Way = { from: [x, g.y, z], yaw: Math.atan2(-dir[0], -dir[2]) * 180 / Math.PI, dir };
      if (walk(shut, way) < 0 && walk(open, way) > 6) return way;
    }
  }
  return null;
}

const maps = new Map<string, SimMap>();
/** The disc's map, its walls and the way through each (loaded and searched once). */
const cached = new Map<string, { map: SimMap; walls: Wall[]; ways: Map<string, Way>; quiet: Set<string> }>();
async function mapOf(stem: string) {
  const held = cached.get(stem);
  if (held) return held;
  const map = maps.get(stem) ?? await loadSimMap(new FsAssetSource(DISC!), `RUN/${stem}.ZDB`);
  maps.set(stem, map);
  const walls = wallsOf(map), shut = pageParts(map), open = pageParts(map);
  for (const w of walls) open.world.health.blastAt(w.centre, 1e6, 1, (_to, target) => target === w.target);
  const ways = new Map<string, Way>();
  for (const w of walls) { const way = wayThrough(shut, open, w); if (way) ways.set(w.name, way); }
  const quiet = ownSounds(map);
  console.log(`${stem}: ${walls.map((w) => `${w.name} ${w.points} pt${ways.has(w.name) ? '' : ' (no way on foot found)'}`).join(', ')}`);
  const out = { map, walls, ways, quiet };
  cached.set(stem, out);
  return out;
}

afterEach(() => { vi.useRealTimers(); });

interface Page { parts: Parts; walk: PageWalk; client: NetClient; conn: Conn; events: string[]; id: () => number; from: { sounds: number; effects: number; log: number }; gone: boolean; yaw: number }

/** A respawn room on `stem`, pages joining it, everything stepped together at 60 Hz. */
async function match(stem: string, roundSeconds = 400) {
  const { map, walls, ways, quiet } = await mapOf(stem);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
  const room = new Room({ ...forkSimMap(map), gameType: 3 }, null, { now: () => Date.now(), random: () => 0.5, rules: 'respawn', roundSeconds, idleKickMs: 1e9 });
  const pages: Page[] = [];
  const standing = new Map(walls.map((w) => [w.name, linesThrough(room.map.grid, w)]));   // before anything is touched
  for (const [name, lines] of standing) expect(Math.min(...lines), `${name} standing: every line meets it`).toBeGreaterThan(0);
  /** `parts`: the page's old world when it comes back to its seat; absent, a page just loaded. */
  const join = (id: number, o: { watch?: boolean; tab?: number; side?: 'seal' | 'terrorist'; parts?: Parts } = {}): Page => {
    const parts = o.parts ?? pageParts(map), walk = new PageWalk(parts.grid, parts.map), events: string[] = [];
    let seat = id, conn!: Conn;
    const socket = (): WebSocketLike => {
      const page: WebSocketLike = {
        binaryType: 'arraybuffer', readyState: 0, onopen: null, onclose: null, onmessage: null, onerror: null,
        send(data) {
          if (typeof data !== 'string') { room.binary(seat, data as Uint8Array); return; }
          const ev = JSON.parse(data);
          if (ev.type === 'hello') room.hello(id, conn, ev, `192.0.2.${id}`, { side: o.side ?? 'seal', account: 100 + (o.tab ?? id) });
          else room.text(seat, ev);
        },
        close() { /* the test ends a seat itself (`drop`) */ },
      };
      conn = {
        send: (frame: Uint8Array | string) => {
          if (typeof frame === 'string') { const ev = JSON.parse(frame); if (ev.type === 'welcome') seat = ev.id; }   // a resumed seat keeps its old id
          page.onmessage?.({ data: typeof frame === 'string' ? frame : frame.slice().buffer });
        },
        close: () => { page.onclose?.({ code: 1000, reason: '' }); },
      };
      setTimeout(() => { page.readyState = 1; page.onopen?.({}); }, 0);
      return page;
    };
    const client = new NetClient({
      url: 'mem', map: stem, name: `p${id}`, rules: 'respawn', socket, world: () => parts.world, session: token(o.tab ?? id), ...(o.watch ? { watch: true } : {}),
    }, walk);
    client.on((ev) => { events.push(ev.type); });
    const p: Page = { parts, walk, client, get conn() { return conn; }, events, id: () => seat, from: { sounds: parts.told.sounds.length, effects: parts.told.effects.length, log: parts.told.log.length }, gone: false, yaw: 0 };
    pages.push(p);
    return p;
  };
  const step = (n = 1, input: (p: Page) => Partial<Omit<Command, 'seq'>> = () => ({})): void => {
    for (let i = 0; i < n; i++) {
      for (const p of pages) if (!p.gone) p.walk.play({ ...STILL, yaw: p.yaw, ...input(p) });
      room.step();
      vi.advanceTimersByTime(TICK_MS);
      for (const p of pages) {
        if (p.gone) continue;
        const wire = p.client.doors();
        if (wire) { p.parts.doors.applyWire(wire, p.client.acked()); p.parts.gates.applyWire(wire, p.parts.map.doors?.length ?? 0, p.client.acked(), p.client.heardTick() ?? undefined); }
        p.parts.doors.step(1 / TICK_HZ); p.parts.gates.step(1 / TICK_HZ); p.parts.world.step(1 / TICK_HZ);
      }
    }
  };
  /** The page's connection gone: `held`, an unclean drop (the seat kept); else a page closed. */
  const drop = (p: Page, held: boolean): void => {
    p.gone = true;
    expect(room.leave(p.id(), p.conn, held), held ? 'the seat is held' : 'the seat is given up').toBe(held);
  };
  const inner = room as unknown as { sceneBlast(point: V3, r: object, piercing: number): number[]; actionDied(died: readonly number[], actor: unknown): void };
  /** A C4 at a wall's middle, seat `by`'s: what its fuse runs. */
  const blow = (w: Wall, by: number): number[] => {
    const died = inner.sceneBlast(w.centre, { id: ITEM.C4, explosionDamage: 18, damageModifier: 0, explosionRadius: 50, ignoreExplosionDI: true }, 0);
    inner.actionDied(died, room.player(by) ?? null);
    return died;
  };
  /** Until the page's player is alive in the room and stands on its page: ACTION pressed now and then, as a waiting player does. */
  const alive = (p: Page): void => {
    for (let i = 0; i < 20 * TICK_HZ && !(room.player(p.id())?.alive && p.walk.sim); i++) step(1, (q) => (q === p && i % 40 === 20 ? { buttons: Button.Action } : {}));
    expect(room.player(p.id())?.alive, `${p.client.seatName}: alive in the room`).toBe(true);
    if (!p.walk.sim) { const s = room.player(p.id())!.sim.walker.state; p.walk.stand([s.x, s.y, s.z], s.yaw); }
    p.walk.locked = false;
  };
  /** The page's player walked at a wall for 1.5 s: how far past its middle he is, on the room and on his page. */
  const walkAt = (p: Page, w: Wall, way: Way): { room: number; page: number; apart: number } => {
    alive(p);
    p.yaw = way.yaw;
    const home = room.player(p.id())!.sim.walker.state, back: V3 = [home.x, home.y, home.z];
    step(90);                                                    // the look turned there
    for (const sim of [room.player(p.id())!.sim, p.walk.sim!]) { sim.allowSnap(); expect(sim.walker.place(...way.from)).toBe(true); }
    step(20);
    step(90, (q) => (q === p ? { forward: 1 } : {}));
    const r = room.player(p.id())!.sim.walker.state, own = p.walk.sim!.walker.state;
    const out = { room: along(w, way, r), page: along(w, way, own), apart: Math.hypot(r.x - own.x, r.y - own.y, r.z - own.z) };
    // Out of the next one's way: a man left at the wall is a body the next runs into.
    for (const sim of [room.player(p.id())!.sim, p.walk.sim!]) { sim.allowSnap(); expect(sim.walker.place(...back)).toBe(true); }
    step(2);
    return out;
  };
  const passes = (p: Page, w: Wall, who: string): void => {
    const way = ways.get(w.name);
    if (!way) throw new Error(`${w.name}: no way on foot`);
    const at = walkAt(p, w, way);
    expect(at.room, `${who}, ${w.name} open: the room lets him through`).toBeGreaterThan(6);
    expect(at.page, `${who}, ${w.name} open: his page lets him through`).toBeGreaterThan(6);
    expect(at.apart, `${who}, ${w.name} open: room and page agree`).toBeLessThan(1);
  };
  const stopped = (p: Page, w: Wall, who: string): void => {
    const way = ways.get(w.name);
    if (!way) throw new Error(`${w.name}: no way on foot`);
    const at = walkAt(p, w, way);
    expect(at.room, `${who}, ${w.name} standing: the room stops him`).toBeLessThan(0);
    expect(at.page, `${who}, ${w.name} standing: his page stops him`).toBeLessThan(0);
    expect(at.apart, `${who}, ${w.name} standing: room and page agree`).toBeLessThan(1);
  };
  /** The page has the walls as the room has them: the nodes, what its view was told, and every line of fire. */
  const agrees = (p: Page, open: readonly Wall[], who: string): void => {
    for (const w of walls) {
      const gone = open.includes(w);
      expect(room.world.isActive(w.target), `the room, ${w.name}`).toBe(!gone);
      expect(p.parts.world.isActive(w.target), `${who}, ${w.name}: his world`).toBe(!gone);
      const above = [...p.parts.shown].filter(([path]) => path === w.target || under(w.target, path));
      expect(above.some(([, on]) => !on), `${who}, ${w.name}: ${gone ? 'hidden' : 'drawn'} on his screen`).toBe(gone);
      const lines = linesThrough(p.parts.grid, w);
      expect(lines, `${who}, ${w.name}: a line of fire as in the room`).toEqual(linesThrough(room.map.grid, w));
      if (gone) expect(lines, `${who}, ${w.name}: open to a line of fire the wall stopped`).not.toEqual(standing.get(w.name));
      else expect(lines, `${who}, ${w.name}: stops a line of fire`).toEqual(standing.get(w.name));
    }
  };
  /** Nothing of what happened before he came was played for him, and no event of it was sent. */
  const silent = (p: Page, who: string): void => {
    const { told } = p.parts;
    expect([...told.sounds.slice(p.from.sounds), ...told.effects.slice(p.from.effects)].filter((n) => !quiet.has(n)), `${who}: no old sound or blast`).toEqual([]);
    expect(told.log.slice(p.from.log), `${who}: no old debris`).toEqual([]);
    expect(p.events.filter((t) => t === 'action' || t === 'sceneDeath' || t === 'detonate'), `${who}: no event of the old opening`).toEqual([]);
  };
  const scores = (): number[] => [1, 2].map((id) => room.player(id)?.score ?? NaN);
  return { room, map, walls, ways, quiet, pages, join, step, drop, blow, alive, passes, stopped, agrees, silent, scores };
}

const MAPS = [['MP51', 'Vigilance', 5], ['MP61', 'Sujo', 6], ['MP62', 'Enowapi', 2], ['MP73', 'Sandstorm', 3]] as const;

for (const [stem, name, blastable] of MAPS) {
  describe.skipIf(!have(stem))(`OT.R282: who comes after a wall fell, ${name}${have(stem) ? '' : ' (no dev disc -- skipped)'}`, () => {
    it('a new player, a held seat, a page loaded again and a watcher have the blown wall open and the others standing, in silence', async () => {
      const m = await match(stem);
      expect(m.walls.filter((w) => /^access/i.test(w.name))).toHaveLength(blastable);
      expect([...m.ways.keys()], 'every wall has a way on foot: no walk below is left out').toEqual(m.walls.map((w) => w.name));
      const there = m.join(1), other = m.join(2, { side: 'terrorist' }), held = m.join(3, { tab: 3 }), reload = m.join(4, { tab: 4 });
      m.step(60);
      for (const p of [there, other, held, reload]) m.alive(p);
      m.agrees(there, [], 'the one there');
      const first = m.walls.find((w) => m.ways.has(w.name))!;
      m.stopped(there, first, 'the one there');
      m.drop(held, true);
      m.drop(reload, false);
      const before = m.scores(), heard = (): number => [...there.parts.told.sounds, ...there.parts.told.effects, ...there.parts.told.log].filter((n) => !m.quiet.has(n)).length, quietSoFar = heard();
      const died = m.blow(first, 1);
      expect(died, `${first.name} falls`).toContain(first.id);
      const open = m.walls.filter((w) => died.includes(w.id));
      m.step(3 * TICK_HZ);
      m.agrees(there, open, 'the one there');
      expect(heard() - quietSoFar, 'the one there heard or saw it go').toBeGreaterThan(0);
      expect(held.parts.world.isActive(first.target), 'the held seat\'s old page still has the wall').toBe(true);
      const after = m.scores();
      expect(after.map((v, i) => v - before[i]!), 'the point').toEqual([open.filter((w) => w.points > 0).length, 0]);

      const late = m.join(5), watcher = m.join(6, { watch: true });
      const back = m.join(7, { tab: 3, parts: held.parts }), again = m.join(8, { tab: 4 });
      m.step(2 * TICK_HZ);
      expect(back.id(), 'the held seat is his again').toBe(3);
      for (const [p, who] of [[late, 'the new player'], [watcher, 'the watcher'], [back, 'the held seat'], [again, 'the page loaded again']] as const) {
        m.agrees(p, open, who);
        m.silent(p, who);
      }
      expect(m.scores(), 'no second point').toEqual(after);
      for (const [p, who] of [[late, 'the new player'], [back, 'the held seat'], [again, 'the page loaded again']] as const) m.passes(p, first, who);
      const still = m.walls.find((w) => !open.includes(w))!;
      expect(still, 'a wall left standing').toBeDefined();
      m.stopped(late, still, 'the new player');
      expect(m.scores(), 'still no second point').toEqual(after);
    }, 600_000);

    it('every wall blown: open to the round\'s end for a late player, one point each at most; the next round stands them all up again', async () => {
      const m = await match(stem, 150);
      const there = m.join(1); m.join(2, { side: 'terrorist' });
      m.step(60);
      m.alive(there);
      const before = m.scores();
      for (const w of m.walls) { if (m.room.world.isActive(w.target)) expect(m.blow(w, 1), `${w.name} falls`).toContain(w.id); m.step(10); }
      const after = m.scores();
      expect(after[0]! - before[0]!, 'the points').toBe(m.walls.filter((w) => w.points > 0).length);
      const late = m.join(3);
      m.step(2 * TICK_HZ);
      m.agrees(late, m.walls, 'the late player');
      m.silent(late, 'the late player');
      for (const w of m.walls) m.passes(late, w, 'the late player');
      for (const w of m.walls) expect(m.blow(w, 1), `${w.name} again: nothing left to fall`).toEqual([]);
      expect(m.scores(), 'no second point').toEqual(after);
      const epoch = late.client.roundEpoch();
      let seconds = 0;
      while (late.client.roundEpoch() === epoch && seconds < 260) {
        for (const w of m.walls) {
          expect(m.room.world.isActive(w.target), `${w.name} in the room, ${seconds} s on`).toBe(false);
          expect(late.parts.world.isActive(w.target), `${w.name} on his page, ${seconds} s on`).toBe(false);
        }
        for (let t = 0; t < TICK_HZ && late.client.roundEpoch() === epoch; t++) m.step();
        seconds++;
      }
      expect(late.client.roundEpoch(), 'the next round came').not.toBe(epoch);
      m.step(2 * TICK_HZ);
      m.agrees(late, [], 'the late player, next round');
      const newer = m.join(4);
      m.step(2 * TICK_HZ);
      m.agrees(newer, [], 'a new player in the next round');
      m.stopped(newer, m.walls.find((w) => m.ways.has(w.name))!, 'a new player in the next round');
    }, 600_000);
  });
}

for (const [stem, name] of [['MP51', 'Vigilance'], ['MP61', 'Sujo'], ['MP62', 'Enowapi'], ['MP73', 'Sandstorm']] as const) {
  describe.skipIf(!have(stem))(`OT.R282: the map's own sounds are no blast, ${name}${have(stem) ? '' : ' (no dev disc -- skipped)'}`, () => {
    it('five minutes with nobody touching anything play only what the map\'s data names', async () => {
      const { map, quiet } = await mapOf(stem), alone = pageParts(map);
      alone.world.autostartRandom = draws(7);
      alone.world.reset();                                       // every program again, from the first of these draws
      for (const list of Object.values(alone.told)) list.length = 0;
      for (let i = 0; i < 300 * TICK_HZ; i++) alone.world.step(1 / TICK_HZ);
      const heard = new Set([...alone.told.sounds, ...alone.told.effects]);
      console.log(`${stem}: named ${[...quiet].join(' ') || 'none'}; heard ${[...heard].join(' ') || 'none'}`);
      expect([...heard].filter((n) => !quiet.has(n)), 'heard and not named').toEqual([]);
      expect(alone.told.log, 'debris by itself').toEqual([]);
      if (stem === 'MP61') expect([...heard], 'the lightning fell').toContain('.LIGHTNING');
    }, 300_000);
    it('each wall\'s blast is heard as one, whatever the map plays; an old one in a new player\'s ears is still caught', async () => {
      const m = await match(stem);
      const there = m.join(1); m.join(2, { side: 'terrorist' });
      m.step(60);
      m.alive(there);
      const heard = (): string[] => [...there.parts.told.sounds, ...there.parts.told.effects].filter((n) => !m.quiet.has(n));
      for (const w of m.walls) {
        const before = heard().length;
        expect(m.blow(w, 1), `${w.name} falls`).not.toEqual([]);
        m.step(TICK_HZ);
        expect(heard().length, `${w.name}: a sound that is not the map's own`).toBeGreaterThan(before);
      }
      const late = m.join(3);
      m.step(2 * TICK_HZ);
      if (stem === 'MP61') {                                     // his page's weather goes on until the lightning falls
        const his = late.parts.told.sounds, fell = (): boolean => his.slice(late.from.sounds).includes('.LIGHTNING');
        late.parts.world.autostartRandom = draws(7);
        for (let i = 0; i < 1200 * TICK_HZ && !fell(); i++) late.parts.world.step(1 / TICK_HZ);
        expect(fell(), 'the lightning fell while he was there').toBe(true);
      }
      m.silent(late, 'the new player');
      late.parts.told.sounds.push(heard()[0]!);
      expect(() => m.silent(late, 'the new player'), 'an old blast put in his ears').toThrow(/no old sound or blast/);
    }, 600_000);
  });
}

describe.skipIf(!have('MP62'))(`OT.R282: Enowapi's gates by their levers${have('MP62') ? '' : ' (no dev disc -- skipped)'}`, () => {
  it.each([0, 1])('gate %i: raised, let down, raised again and blown -- each time a new player has it as the room has it', async (g) => {
    const m = await match('MP62');
    const there = m.join(1); m.join(2, { side: 'terrorist' });
    m.step(60);
    m.alive(there);
    const spec = m.map.gates![g]!, wall = m.walls.find((w) => w.target.startsWith(spec.path.split('/').slice(0, 2).join('/')))!;
    expect(wall, `the wall of ${spec.path}`).toBeDefined();
    expect(m.ways.has(wall.name), 'a way through it on foot').toBe(true);
    const pull = (): void => { expect(m.room.gates.use(spec.levers[0]!.action), 'the lever takes').toBe(true); };
    const same = (p: Page, up: number, who: string): void => {
      expect(m.room.gates.offset(g)[1], 'the room\'s gate').toBeCloseTo(up, 1);
      expect(p.parts.gates.offset(g)[1], `${who}: his gate`).toBeCloseTo(up, 1);
      expect(linesThrough(p.parts.grid, wall), `${who}: a line of fire as in the room`).toEqual(linesThrough(m.room.map.grid, wall));
      m.silent(p, who);
    };
    const score = m.scores();
    pull(); m.step(7 * TICK_HZ);
    const a = m.join(3); m.step(TICK_HZ);
    same(a, 35, 'gate up'); m.passes(a, wall, 'gate up');
    pull(); m.step(7 * TICK_HZ);
    const b = m.join(4); m.step(TICK_HZ);
    same(b, 0, 'gate down again'); m.stopped(b, wall, 'gate down again');
    pull();
    for (let i = 0; i < 6 * TICK_HZ && m.room.gates.offset(g)[1] < 10; i++) m.step();
    const c = m.join(5); m.step(6 * TICK_HZ);                    // he comes while it slides
    same(c, 35, 'gate sliding as he came'); m.passes(c, wall, 'gate sliding as he came');
    expect(m.scores(), 'a lever gives no point').toEqual(score);
    expect(m.blow({ ...wall, centre: [wall.centre[0], wall.centre[1] + 35, wall.centre[2]] }, 1).length + m.blow(wall, 1).length, 'the raised gate can be blown').toBeGreaterThan(0);
    m.step(2 * TICK_HZ);
    const d = m.join(6); m.step(TICK_HZ);
    m.agrees(d, [wall], 'raised, then blown'); m.silent(d, 'raised, then blown'); m.passes(d, wall, 'raised, then blown');
  }, 600_000);
});

describe.skipIf(!have('MP62') || !have('MP61'))(`OT.R282: a wall an air strike opened${have('MP61') ? '' : ' (no dev disc -- skipped)'}`, () => {
  // Sujo's Whiskey opens access2. Enowapi's Echo takes a piece of wall of its own, `wall_strike` (research 174 section 10.9),
  // and neither of its strikes a gate wall.
  it.each([['MP61', ['access2'], null], ['MP62', [], 'wall_strike']] as const)('%s: every strike flown, a new player has every wall and every line through it as the room has', async (stem, fall, piece) => {
    const m = await match(stem);
    const there = m.join(1); m.join(2, { side: 'terrorist' });
    m.step(60);
    m.alive(there);
    const strikes = m.map.meta!.actions.filter((a) => a.tcm && /strike/i.test(a.descriptor ?? ''));
    expect(strikes.length).toBeGreaterThan(0);
    const taken = piece === null ? null : m.map.meta!.instances.find((i) => i.path.toLowerCase().endsWith(piece))!;
    const shape = taken && shapeOf(m.map, taken.path), stood = shape && linesThrough(m.room.map.grid, shape);
    for (const a of strikes) { m.room.world.executeAction(a.valve); m.step(30 * TICK_HZ); }
    const open = m.walls.filter((w) => !m.room.world.isActive(w.target));
    console.log(`${stem}: ${strikes.map((a) => a.descriptor).join(', ')} -> ${open.map((w) => w.name).join(', ') || 'no wall'}`);
    expect(open.map((w) => w.name), 'the walls a strike opens').toEqual(fall);
    const late = m.join(3);
    m.step(2 * TICK_HZ);
    m.agrees(late, open, 'the new player');
    m.silent(late, 'the new player');
    for (const w of open) m.passes(late, w, 'the new player');
    if (taken && shape) {
      expect([m.room.world.isActive(taken.path), late.parts.world.isActive(taken.path)], `${taken.path}: gone in the room and for him`).toEqual([false, false]);
      const now = linesThrough(m.room.map.grid, shape);
      expect(now, 'the strike cleared a line through it').not.toEqual(stood);
      expect(linesThrough(late.parts.grid, shape), 'a line of fire where it stood, as in the room').toEqual(now);
    }
    // Everything the room has moved from its opening, the page has too (a ladder a strike took, a lamp).
    for (const s of m.room.world.states()) expect(late.parts.world.states().find((q) => q.id === s.id)?.active, s.path).toBe(s.active);
  }, 600_000);
});
