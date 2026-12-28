/**
 * BOP-2 (`docs/plans/2026-10-28-bot-performance.md`, BOP.R2): the fixed-seed bot trace. A product-track instrument (no
 * original: the game had no bots); it changes nothing the game or the bots do. From socomlegacy/:
 *   npx tsx tools/bot-trace.ts --map MP2 --bots 15 --ticks 3600 --seed 7 [--dump every:600] [--root test-fixtures] [--nav public/maps/nav/MP2.json]
 *
 * A headless Frostfire respawn Room with the lobby's CPUs seated as the FF lobby seats them (`MatchBots.prepare` with the
 * Frostfire opening profile and the room's kits, the roster split as `ffSides` splits an empty lobby: the short side the
 * Terrorists), stepped `bots.step(); room.step()` with no wall clock. Every command a bot hands the room (`Room.binary`,
 * wrapped on the instance) is decoded with the room's own decoder and fed, with its bot id and the room tick, into one
 * running SHA-256 -- as `tracePlay` gives it (`packages/match/src/bots/tracePlay.ts`): without the three fields protocol
 * 16 carries for a watcher's picture (`view`, `swayX`, `swayY`), which the room runs nothing from, so the hash is the
 * same before and after that bump. Same hash before and after a change: the bots asked for exactly the same thing (a pure performance
 * change); a different hash: a play change.
 *
 * Why the decoded command, not the bot's built `Command` before encode: the decoded batch is what the room runs (the wire
 * quantises the stick and the look), so a change below the wire's resolution in a bot's own arithmetic -- what a pure
 * refactor of float order can do -- is not mistaken for a play change, and the hash needs no hook inside the bots' code.
 *
 * Determinism: the room's `now` and `random` and MatchBots' `random` are injected (one Park-Miller stream from the seed,
 * as `botSoak.ts`); the clock advances 1000/60 ms a tick. No human host, no connection: the room's rate limiter
 * (`limits.ts`, `performance.now`) guards connections only. The FF path's `setImmediate` yields (`roomBots.ts`) are
 * replaced by an immediate `yieldWork` passed to the same `MatchBots.prepare`: it only yields, it computes nothing.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FsAssetSource } from '@s2u/archive/node';
import { loadKitSource, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ } from '../packages/viewer/src/sim';
import { decodeCommands, frameKind } from '../packages/viewer/src/net/codec';
import { Frame } from '../packages/viewer/src/net/protocol';
import { Room } from '../packages/match/src/room';
import { MatchBots } from '../packages/match/src/bots/matchBots';
import { validateBotNavigation } from '../packages/match/src/bots/navigation';
import { frostfireOpeningProfile } from '../packages/match/src/bots/frostfireOpenings';
import { tracePlay } from '../packages/match/src/bots/tracePlay';

export interface TraceOptions {
  /** The map stem; Frostfire (MP2) is the one with a prepared graph and an opening profile today. */
  map: string;
  bots: number;
  ticks: number;
  seed: number;
  /** The extracted fixtures directory holding `RUN/`. */
  root: string;
  /** The prepared navigation file. */
  navPath: string;
  /** Record a sample of the decoded commands every k ticks. */
  dumpEvery?: number;
}

export interface TraceRecord {
  hash: string;
  ticks: number;
  perBot: { id: number; team: string; commands: number }[];
  dump: { tick: number; id: number; command: unknown }[];
}

export async function runTrace(o: TraceOptions): Promise<TraceRecord> {
  const bytes = (rel: string): Uint8Array => new Uint8Array(readFileSync(join(o.root, rel)));
  const source = await loadKitSource(new FsAssetSource(o.root));
  const zdb = `RUN/${o.map}.ZDB`, mapBytes = bytes(zdb);
  const map = simMapFromBytes(mapBytes, zdb, source);
  const navigation = validateBotNavigation(map, JSON.parse(readFileSync(o.navPath, 'utf8')));
  if (!navigation) throw new Error(`bot trace: ${o.navPath} is not a valid navigation file for ${map.stem}`);
  const kits = simKitsFromBytes(source!, mapBytes);
  const clips = simClipsFromBytes(bytes('RUN/MOTION_P.ZAR'), bytes('RUN/READERC.ZAR'));

  let now = 0, seed = o.seed >>> 0 || 1;
  const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const room = new Room(map, clips, { rules: 'respawn', heldLaunch: true, now: () => now, random }, null, kits);

  const hash = createHash('sha256'), counts = new Map<number, number>(), dump: TraceRecord['dump'] = [];
  const binary = room.binary.bind(room);
  room.binary = (id: number, frame: Uint8Array): boolean => {
    if (frameKind(frame) === Frame.Commands) {
      const batch = decodeCommands(frame);
      hash.update(JSON.stringify([room.tick, id, tracePlay(batch)]));   // PV-trace: the view's three fields set aside (no play)
      counts.set(id, (counts.get(id) ?? 0) + batch.commands.length);
      if (o.dumpEvery && room.tick % o.dumpEvery === 0) dump.push({ tick: room.tick, id, command: batch });
    }
    return binary(id, frame);
  };

  const bots = await MatchBots.prepare(room, { random, kits: room.botKits, navigation, teamProfile: frostfireOpeningProfile(map, navigation) }, async () => {});
  const terrorist = Math.floor(o.bots / 2);
  bots.setRoster({ seal: o.bots - terrorist, terrorist });
  room.launch(0);
  for (let t = 0; t < o.ticks; t++) {
    now += 1000 / TICK_HZ;
    bots.step();
    room.step();
  }
  const teams = new Map(bots.metadata().map((b) => [b.id, b.team as string]));
  bots.dispose();
  const perBot = [...new Set([...teams.keys(), ...counts.keys()])].sort((a, b) => a - b)
    .map((id) => ({ id, team: teams.get(id) ?? '?', commands: counts.get(id) ?? 0 }));
  return { hash: hash.digest('hex'), ticks: o.ticks, perBot, dump };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const web = resolve(import.meta.dirname, '..');
  const arg = (name: string, fallback: string): string => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 1 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
  };
  const int = (name: string, fallback: number): number => {
    const n = Number(arg(name, String(fallback)));
    if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
    return n;
  };
  const dumpArg = arg('dump', '');
  const dumpEvery = dumpArg ? Number(/^every:(\d+)$/.exec(dumpArg)?.[1] ?? NaN) : undefined;
  if (dumpArg && !(dumpEvery! > 0)) throw new Error('--dump takes every:<k>, k a positive integer');
  const mapStem = arg('map', 'MP2');
  const o: TraceOptions = {
    map: mapStem, bots: int('bots', 15), ticks: int('ticks', 3600), seed: int('seed', 7),
    root: resolve(arg('root', resolve(web, 'test-fixtures'))),
    navPath: resolve(arg('nav', resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(web, 'public/maps/nav'), `${mapStem}.json`))),
    ...(dumpEvery ? { dumpEvery } : {}),
  };
  const r = await runTrace(o);
  console.log(`bot trace: ${o.map}, ${o.bots} bots, ${o.ticks} ticks, seed ${o.seed}`);
  for (const b of r.perBot) console.log(`  bot ${String(b.id).padStart(3)} ${b.team.padEnd(9)} ${b.commands} commands`);
  for (const d of r.dump) console.log(`  dump tick ${d.tick} bot ${d.id} ${JSON.stringify(d.command)}`);
  console.log(`sha256 ${r.hash}`);
}
