/** Fixture-only host. Never imported by the game or launcher; IPC is private to
 * the test process. Gameplay, native map modes and server validation are unchanged. */
import {FsAssetSource} from '@s2u/archive/node';
import {MatchServer} from '../../match/src/server';
import type {Room} from '../../match/src/room';
import {offeredRules, parseRules} from '../src/sim';
import {validationMap} from './validationMaps';
import {arrangeExchangePlacement} from './weaponExchangePlacement';

const num = (key: string, fallback: number) => {
  const value = Number(process.env[key]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const server = new MatchServer({source: new FsAssetSource(process.env.SOCOM_DISC!), host: '127.0.0.1',
  port: Number(process.env.PORT), maps: [validationMap()],
  room: {idleKickMs: num('IDLE_KICK_MS', 240000), roundSeconds: num('ROUND_SECONDS', 120),
    maxRounds: num('MAX_ROUNDS', 11), combatReport: process.env.COMBAT_REPORT === '1'},
  rules: offeredRules(parseRules(process.env.RULES) ?? 'classic'), log: e => console.log(JSON.stringify(e))});
// Same per-second rate reset as production main.ts, not lifetime request counters.
setInterval(() => server.resetRates(), 1000).unref();
await server.start();
process.on('message', (message: {actor: number; request: number}) => {
  try {
    if (!Number.isSafeInteger(message.actor) || !Number.isSafeInteger(message.request)) throw Error('Invalid fixture request');
    const rooms = (server as unknown as {rooms: Map<string, Room>}).rooms;
    const room = [...rooms.values()].find(r => r.player(message.actor));
    if (!room) throw Error('Exchange fixture room unavailable');
    process.send?.({request: message.request, ok: true, ...arrangeExchangePlacement(room, message.actor)});
  } catch (e) {process.send?.({request: message.request, error: String(e)});}
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => {void server.stop().then(() => process.exit(0));});
