/**
 * LATER 1122 step (1) (a diagnostic, product track; no original -- the game had no multiplayer bots): why opposing bots a
 * few units apart do not sight each other. It builds `b8baa709d4:socomlegacy/tools/bot-soak-stops.ts`'s room exactly (the same seeded random,
 * static host, roster, `bots.step(); room.step()` at 60 Hz) and records, through `MatchBotOptions.perceptionTrace`, every
 * enemy a bot's `perceive` did not sight and why (`PerceptionReason`), over a tick window, for the bots named; and the
 * sighted side: each watched bot's nearest enemy per tick, whether it is in the bot's `seen` and its `target`.
 * From socomlegacy/:
 *   npx tsx tools/bot-soak-perception.ts --nav <graph.json> [--zdb RUN/MP51.ZDB] [--root <disc>] [--seed 23] [--seconds 80]
 *     [--from 2895] [--to 4352] [--bots 227,231,235,239] [--near 30] [--out f.json]
 * `--near`: the per-tick rows keep only pairs nearer than this (the summary counts every drop in the window).
 * Ticks are numbered as `bot-soak-stops` numbers them (read after `room.step()`): the hook's `room.tick` + 1.
 * The scene (LATER 1122) was seen at agent/wm-move-cornerlock f2ffb36b84 with its MP51 graph: run the tool there (the
 * hook carried onto that head) for the scene's own ticks; at another head the same seed may send the bots elsewhere.
 * `perceive` runs once every `perceptionTicks` (6) per bot: a pair's `passes` counts those runs, not ticks.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { loadKitSource, PROTOCOL_VERSION, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ } from '../packages/viewer/src/sim';
import { Room } from '../packages/match/src/room';
import { MatchBots, type PerceptionDrop } from '../packages/match/src/bots/matchBots';
import { validateBotNavigation } from '../packages/match/src/bots/navigation';
import { frostfireOpeningProfile } from '../packages/match/src/bots/frostfireOpenings';

const web = resolve(import.meta.dirname, '..');
const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 1 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
};
const seconds = Number(arg('seconds', '80')), seedArg = Number(arg('seed', '23'));
const seal = Number(arg('seal', '7')), terrorist = Number(arg('terrorist', '8'));
const root = resolve(arg('root', resolve(web, 'test-fixtures'))), zdb = arg('zdb', 'RUN/MP51.ZDB');
const navPath = resolve(arg('nav', resolve(web, 'public/maps/nav/MP51.json')));
const from = Number(arg('from', '2895')), to = Number(arg('to', '4352')), near = Number(arg('near', '30'));
const watch = new Set(arg('bots', '227,231,235,239').split(',').filter(Boolean).map(Number));

const bytes = (rel: string): Uint8Array => new Uint8Array(readFileSync(join(root, rel)));
const source = await loadKitSource(new FsAssetSource(root));
const mapBytes = bytes(zdb);
const map = simMapFromBytes(mapBytes, zdb, source);
const navigation = validateBotNavigation(map, JSON.parse(readFileSync(navPath, 'utf8')));
if (!navigation) throw new Error(`perception: ${navPath} is not a valid navigation file for ${map.stem}`);
const kits = simKitsFromBytes(source!, mapBytes);
const clips = simClipsFromBytes(bytes('RUN/MOTION_P.ZAR'), bytes('RUN/READERC.ZAR'));

let now = 0, seed = seedArg;
const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);
if (!room.hello(1, { send: () => {}, close: () => {} }, { type: 'hello', version: PROTOCOL_VERSION, name: 'Static host', map: map.stem }, '', { host: true, side: 'seal' })) {
  throw new Error('perception: the room refused the host');
}
const drops: PerceptionDrop[] = [];
const bots = new MatchBots(room, { random, kits, navigation, teamProfile: frostfireOpeningProfile(map, navigation),
  perceptionTrace: (d) => { const tick = room.tick + 1; if (tick >= from && tick <= to && (watch.size === 0 || watch.has(d.bot))) drops.push({ ...d, tick }); } });
bots.setRoster({ seal, terrorist });
room.launch(0);

// The sighted side (the bot's own record, read as `bot-soak-stops` reads it -- a diagnostic's cast; it writes nothing): per
// tick in the window, each watched bot's nearest living enemy, and whether it is in the bot's `seen` and is its `target`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const priv = (id: number): any => (bots as any).actors.get(id);
interface Near { ticks: number; seen: number; target: number; nearest: number; enemies: Set<number> }
const nearBy = new Map<number, Near>();
for (let t = 0; t < seconds * TICK_HZ; t++) {
  now += 1000 / TICK_HZ; bots.step(); room.step();
  if (room.tick < from || room.tick > to) continue;
  for (const id of watch.size ? watch : new Set(bots.botIds())) {
    const me = room.player(id), b = priv(id);
    if (!me?.alive || !b) continue;
    let best: { id: number; d: number } | null = null;
    for (const m of room.lobby.players()) {
      const e = room.player(m.id);
      if (!e?.alive || e.team === me.team) continue;
      const d = Math.hypot(e.sim.walker.state.x - me.sim.walker.state.x, e.sim.walker.state.z - me.sim.walker.state.z);
      if (!best || d < best.d) best = { id: m.id, d };
    }
    if (!best || best.d >= near) continue;
    const n = nearBy.get(id) ?? { ticks: 0, seen: 0, target: 0, nearest: Infinity, enemies: new Set<number>() };
    n.ticks++;
    if ((b.seen as { id: number }[]).some((x) => x.id === best!.id)) n.seen++;
    if (b.target === best.id) n.target++;
    n.nearest = Math.min(n.nearest, best.d);
    n.enemies.add(best.id);
    nearBy.set(id, n);
  }
}

// The summary: per (bot, enemy) pair, the drops by reason over the window, and the nearest distance seen.
interface Pair { bot: number; enemy: number | null; reasons: Record<string, number>; nearest: number; passes: number }
const pairs = new Map<string, Pair>();
for (const d of drops) {
  if (d.enemy === null) continue;                                // flashed: no enemy, no pair
  const k = `${d.bot}>${d.enemy}`;
  const p = pairs.get(k) ?? { bot: d.bot, enemy: d.enemy, reasons: {}, nearest: Infinity, passes: 0 };
  p.reasons[d.reason] = (p.reasons[d.reason] ?? 0) + 1;
  p.nearest = Math.min(p.nearest, d.distance);
  p.passes++;
  pairs.set(k, p);
}
const byReason: Record<string, number> = {};
for (const d of drops) byReason[d.reason] = (byReason[d.reason] ?? 0) + 1;
const close = drops.filter((d) => d.enemy !== null && d.distance < near);
const closeByReason: Record<string, number> = {};
for (const d of close) closeByReason[d.reason] = (closeByReason[d.reason] ?? 0) + 1;
const sighted = [...nearBy].map(([bot, n]) => ({ bot, ticksEnemyNear: n.ticks, inSeen: n.seen, asTarget: n.target, nearest: +n.nearest.toFixed(2), enemies: [...n.enemies] }));
const summary = {
  sighted,
  map: map.stem, seed: seedArg, seconds, window: [from, to], bots: [...watch], near,
  drops: drops.length, byReason, closeDrops: close.length, closeByReason,
  pairs: [...pairs.values()].filter((p) => p.nearest < near).sort((a, b) => a.nearest - b.nearest)
    .map((p) => ({ ...p, nearest: +p.nearest.toFixed(2) })),
  rows: close.map((d) => ({ tick: d.tick, bot: d.bot, enemy: d.enemy, reason: d.reason, d: +d.distance.toFixed(2),
    bearing: +d.bearing.toFixed(1), elevation: +d.elevation.toFixed(1), pitch: +d.pitch.toFixed(1) })),
};
console.log(`perception ${map.stem} seed ${seedArg}: ${drops.length} drops in [${from}, ${to}] for ${[...watch].join(',')}; by reason ${JSON.stringify(byReason)}; nearer than ${near}: ${close.length} ${JSON.stringify(closeByReason)}`);
for (const n of sighted) console.log(`  sighted ${n.bot}: an enemy nearer than ${near} on ${n.ticksEnemyNear} ticks (nearest ${n.nearest}; ${n.enemies.join(',')}); in seen ${n.inSeen}, the target ${n.asTarget}`);
if (!sighted.length) console.log(`  sighted: no watched bot had a living enemy nearer than ${near} in the window`);
for (const p of summary.pairs.slice(0, 20)) console.log(`  ${p.bot} > ${p.enemy}: nearest ${p.nearest}, ${p.passes} perception passes dropped ${JSON.stringify(p.reasons)}`);
const out = arg('out', '');
if (out) writeFileSync(out, JSON.stringify(summary, null, 1));
