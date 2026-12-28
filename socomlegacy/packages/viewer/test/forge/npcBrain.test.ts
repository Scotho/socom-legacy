import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import type { NavigationData } from '../../../match/src/bots/navigation';
import { LoopbackMatch } from '../../src/net/loopback';
import { groundGrid, packGround, type SimMap } from '../../src/sim';
import type { NpcMarker } from '../../src/forge/layout';
import { seatSlots } from '../../src/forge/matchMap';
import { ForgeNpcs, NPC_SEAT_BASE, soloSideOf } from '../../src/forge/npcs';
import { brainFor, fetchNpcNavigation, NpcBrain } from '../../src/forge/npcBrain';

/**
 * NPB-3 / NPB-5 (docs/plans/2026-10-24-forge-npc-brains.md): the forge's `patrol` NPCs are driven by the lobby bots' brain
 * (`MatchBots`), adopted onto the seats the NPCs' own clients hold; a `sentry` NPC stays today's driver. Browser
 * adaptation (the forge's instrument): the game had no bots, nothing here claims an original behaviour.
 */
const npc = (side: NpcMarker['side'], x: number, z = 0, yaw = 0): NpcMarker => ({ side, type: 0, p: [x, 0, z], yaw });

function flatMap(slots: SimMap['slots']): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: slots, notes: [] };
}
const NAV: NavigationData = { version: 2, map: 'MP99', nodes: [] };

/** A room with the markers' NPCs (no human client: the player's seat stays empty), the brain on `beforeStep`. */
async function room(markers: NpcMarker[], driven: boolean[]) {
  const map = flatMap(seatSlots([], markers, 'seal'));
  let brain: NpcBrain | null = null;
  const loop = new LoopbackMatch(map, null, { auto: false, soloSide: soloSideOf(markers), launchCountdownS: 0, beforeStep: () => brain?.step() });
  const npcs = new ForgeNpcs(loop, markers, map, () => 0.5);
  const made = await NpcBrain.create(loop.room, npcs.npcs.filter((_, i) => driven[i]), NAV, () => 0.5);
  brain = made;
  for (let i = 0; i < 4; i++) await Promise.resolve();
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { loop.step(); npcs.step(); await Promise.resolve(); await Promise.resolve(); } };
  const close = () => { made.close(); npcs.close(); loop.stop(); };
  return { loop, npcs, brain: made, tick, close };
}

describe('NPB-5: a patrol NPC is the lobby bots\' brain on the seat its own client holds', () => {
  it('adopts the seat when it is seated and fights as a bot does (the room kills one)', async () => {
    const { loop, npcs, brain, tick, close } = await room([npc('terrorist', 300, 0, Math.PI / 2), npc('seal', -300, 0, -Math.PI / 2)], [true, true]);
    const ids = npcs.npcs.map((n) => n.id);
    expect(ids).toEqual([NPC_SEAT_BASE, NPC_SEAT_BASE + 1]);
    const kills: number[] = [];
    npcs.npcs[0]!.client.on((ev) => { if (ev.type === 'kill') kills.push(ev.victim); });
    for (let t = 0; t < 60 * 40 && kills.length === 0; t++) await tick();
    expect(brain.driving().sort()).toEqual(ids);
    expect(kills.length, 'a bot killed the other').toBeGreaterThan(0);
    expect(ids).toContain(kills[0]);
    close();
  });

  it('leaves a sentry NPC on today\'s driver: it is never adopted and stays where it stood', async () => {
    const { loop, npcs, brain, tick, close } = await room([npc('terrorist', 300, 0, Math.PI / 2), npc('seal', -300, 0, -Math.PI / 2)], [false, true]);
    const [sentry, patrol] = npcs.npcs;
    const x0 = (): number => loop.room.player(sentry!.id)?.sim.walker.state.x ?? NaN;
    await tick(60 * 3);                                 // seated and spawned
    expect(loop.room.player(sentry!.id)?.alive, 'the sentry stands (so "stayed" is not "died")').toBe(true);
    const start = x0();
    await tick(60 * 20);
    expect(brain.driving()).toEqual([patrol!.id]);
    expect(Math.abs(x0() - start), 'the sentry did not walk').toBeLessThan(1);
    close();
  });

  it('is chosen only for `patrol` with a graph for this map: `sentry`, no graph, or another map\'s graph leave every NPC a sentry, and never throw', async () => {
    const markers = [npc('terrorist', 300), npc('seal', -300)];
    const map = flatMap(seatSlots([], markers, 'seal'));
    const loop = new LoopbackMatch(map, null, { auto: false, soloSide: soloSideOf(markers), launchCountdownS: 0 });
    const npcs = new ForgeNpcs(loop, markers, map, () => 0.5);
    const original = npcs.npcs.map((n) => n.step);
    expect(await brainFor('sentry', loop.room, npcs.npcs, NAV)).toBeNull();
    expect(await brainFor('patrol', loop.room, npcs.npcs, null)).toBeNull();
    expect(await brainFor('patrol', loop.room, npcs.npcs, { ...NAV, map: 'MP2' })).toBeNull();   // `MatchBots` refuses a graph of another map
    expect(npcs.npcs.map((n) => n.step), 'a refusal leaves the sentry drivers as they were').toEqual(original);
    expect(await brainFor('patrol', loop.room, [], NAV)).toBeNull();                              // nothing to drive
    const brain = await brainFor('patrol', loop.room, npcs.npcs, NAV);
    expect(brain).toBeInstanceOf(NpcBrain);
    brain!.close();
    expect(npcs.npcs.map((n) => n.step), 'closing puts them back').toEqual(original);
    npcs.close();
    loop.stop();
  });

  it('adopts nothing and drives nothing when it has no NPCs', async () => {
    const { brain, tick, close } = await room([npc('terrorist', 300), npc('seal', -300)], [false, false]);
    await tick(60);
    expect(brain.driving()).toEqual([]);
    close();
  });
});

describe('NPB-3: the navigation the page fetches', () => {
  const ok = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
  it('is the prebuilt graph for the stem under maps/nav, or null for anything else (a sentry fallback, never a throw)', async () => {
    const seen: string[] = [];
    const spy: typeof fetch = (async (url: RequestInfo | URL) => { seen.push(String(url)); return new Response(JSON.stringify(NAV), { status: 200 }); }) as typeof fetch;
    expect(await fetchNpcNavigation('/base/', 'MP99', spy)).toEqual(NAV);
    expect(seen).toEqual(['/base/maps/nav/MP99.json']);
    expect(await fetchNpcNavigation('/', 'MP99', (async () => new Response('nope', { status: 404 })) as typeof fetch)).toBeNull();
    expect(await fetchNpcNavigation('/', 'MP99', (async () => new Response('<html>', { status: 200 })) as typeof fetch)).toBeNull();   // the dev server's HTML fallback
    expect(await fetchNpcNavigation('/', 'MP99', (async () => { throw new Error('offline'); }) as typeof fetch)).toBeNull();
    expect(await fetchNpcNavigation('/', 'MP99', ok({ version: 1 }))).toBeNull();
    expect(await fetchNpcNavigation('/', '../x', ok(NAV))).toBeNull();                 // a stem is a name, not a path
  });
});

/** The runtime import closure of `file`: the files reached, and each `node:` edge found (`import type` and `typeof import()` load nothing). */
function closureOf(file: string): { seen: Set<string>; node: string[] } {
  const seen = new Set<string>(), node: string[] = [];
  const resolveTs = (from: string, spec: string): string | null => {
    const base = resolve(dirname(from), spec);
    for (const c of [`${base}.ts`, resolve(base, 'index.ts'), base]) if (existsSync(c) && /\.ts$/.test(c)) return c;
    return null;
  };
  const walk = (f: string): void => {
    if (seen.has(f)) return;
    seen.add(f);
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s(?!type\s)[^'"\n]*?from\s+['"]([^'"]+)['"]|(?:^|\n)\s*import\s+['"]([^'"]+)['"]|(?<!typeof\s)\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = (m[1] ?? m[2] ?? m[3])!;
      if (/^node:|^@s2u\/archive\/node/.test(spec)) node.push(`${f}: ${spec}`);
      else if (spec.startsWith('.')) { const next = resolveTs(f, spec); if (next) walk(next); }
    }
  };
  walk(file);
  return { seen, node };
}

describe('NPB-3: the page can hold the brain', () => {
  it('has no node: module in the import closure of forge/npcBrain.ts (the graph is fetched, never built in the page)', () => {
    const { seen, node } = closureOf(resolve(import.meta.dirname, '../../src/forge/npcBrain.ts'));
    expect(seen.size, 'the walk reached the brain').toBeGreaterThan(20);
    expect([...seen].some((f) => /bots[\\/]matchBots\.ts$/.test(f)), 'and MatchBots').toBe(true);
    expect(node).toEqual([]);
  });

  it('the walk is not blind: the graph builder, which writes files, does report its node: imports', () => {
    expect(closureOf(resolve(import.meta.dirname, '../../../match/src/bots/buildNavigation.ts')).node.some((e) => /node:fs/.test(e))).toBe(true);
  });
});
