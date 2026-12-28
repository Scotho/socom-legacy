// SA-7c2's tests: a stand-in for a match process (`packages/match/src/main.ts`), forked by the supervisor with an IPC
// channel, speaking the pipe (`packages/match/src/pipe.ts`, version 4) by hand. It prints every message it receives as
// one JSON line on stdout (`{"stub":"got",...}`), which the supervisor re-logs, and answers by its mode (`STUB_MODE`):
//   ok (default)   on `boot`: listens on 127.0.0.1 port 0, sends `status` then `ready { port }`
//   bootFailed     on `boot`: `bootFailed`, exit 0 (as main.ts after a map that will not load)
//   slow           on `boot`: never ready (the supervisor's ready wait kills it by its handle)
//   deaf           as slow, and deaf to `drain` too (the supervisor's stop wait kills it by its handle)
//   early          on `boot`: exit 1 before ready
//   playing        as ok, a round running: the first `drain` plays on, a second closes it (SA-28)
//   bots           as ok, its `status` a respawn round with CPUs: `bots: 2` among `players: 3`, `match: 3` (BOTS-LAND)
//   unranked       as ok, its `status` an all-human bot match: `bots: 0`, `match: 4`, `unranked: true` (P537-F1, BTL.R10)
// Once ready, the pushes it is relayed drive the up messages the tests need:
//   gameEnded            -> gameClosed 'ended', exit 0           drain        -> gameClosed 'drain', exit 0
//   admit {account}      -> seatHeld                            seatFreed    -> seatReleased (left)
//   hostChanged {host}   -> hostHandOver, voteBan(host)         worldChanged -> roundResult, replay, keysWanted
//                           (SA-8a: the result's round its genericField3, else 1; gameStats 'bad': a result with no match id)
//   loadoutChanged {account: 70} -> exit 70 with no gameClosed  {account: 3} -> exit 3 with no gameClosed
//   ignoreChanged        -> a message for another game, and a malformed one
// The channel gone: exit 0, as a match process does (ruling 9). It never outlives its parent.
// STUB_TRAP_TERM=1: SIGTERM trapped and ignored (a ready match process traps it as a drain, match/src/main.ts).
import { createServer } from 'node:http';

const V = 4;                                                        // the pipe's version (SA-7h: 4; SA-8b: 3)
const mode = process.env.STUB_MODE ?? 'ok';
let game = 0;
let server = null;
let drains = 0;
const up = (m) => { try { process.send({ v: V, ...m }); } catch { /* the channel is gone */ } };
const bye = (code) => { if (server) server.close(); setTimeout(() => process.exit(code), 20); };

process.on('message', (m) => {
  console.log(JSON.stringify({ stub: 'got', ...m }));
  if (m.t === 'boot') {
    game = m.record.game;
    if (mode === 'bootFailed') { up({ t: 'bootFailed', game, reason: 'map failed to load' }); bye(0); return; }
    if (mode === 'early') { bye(1); return; }
    if (mode === 'slow' || mode === 'deaf') return;
    server = createServer((_q, s) => { s.writeHead(404); s.end(); });
    server.listen(0, '127.0.0.1', () => {
      // BOTS-LAND: `bots` -- a respawn round running with two CPUs among three players, in its match 3
      // P537-F1 (BTL.R10): `unranked` -- an all-human bot match's round running: no CPU seated, `unranked: true`, match 4
      up({ t: 'status', game: mode === 'bots'
        ? { game, map: m.record.map, rules: 'respawn', round: 1, players: 3, spectators: 0, launched: true, host: m.record.host, seats: [m.record.host], bots: 2, match: 3 }
        : mode === 'unranked'
        ? { game, map: m.record.map, rules: 'respawn', round: 1, players: 2, spectators: 0, launched: true, host: m.record.host, seats: [m.record.host], bots: 0, match: 4, unranked: true }
        : { game, map: m.record.map, rules: 'classic', round: 0, players: 1, spectators: 0, launched: false, host: m.record.host, seats: [m.record.host] } });
      up({ t: 'ready', game, port: server.address().port });
    });
    return;
  }
  if (mode === 'deaf') return;
  // SA-28: `playing` -- a round running: the first drain lets it play on (the match server's NET-DRAIN), a second stops it
  if (mode === 'playing' && m.t === 'drain') { drains += 1; if (drains >= 2) { up({ t: 'gameClosed', game, reason: 'drain' }); bye(0); } return; }
  switch (m.t) {
    case 'gameEnded': up({ t: 'gameClosed', game, reason: 'ended' }); bye(0); return;
    case 'drain': up({ t: 'gameClosed', game, reason: 'drain' }); bye(0); return;
    case 'admit': up({ t: 'seatHeld', game, account: m.account }); return;
    case 'seatFreed': up({ t: 'seatReleased', game, account: m.account, left: true }); return;
    case 'hostChanged': up({ t: 'hostHandOver', game, host: m.host }); up({ t: 'voteBan', game, account: m.host }); return;
    case 'worldChanged':
      // SA-8a: a round's result of match 1 (its round `genericField3`, else 1); `gameStats: 'bad'` one with no match id
      up({
        t: 'roundResult', game, info: { playersAtStart: 2, password: false },
        result: m.gameStats === 'bad' ? { kind: 'round' } : { kind: 'round', match: { room: game, serial: 1, startedAt: 9000 }, round: m.genericField3 ?? 1 },
      });
      up({ t: 'replay', game, id: 'abc123' });
      up({ t: 'keysWanted', kid: 'kid-unknown' });
      return;
    case 'loadoutChanged':
      if (m.account === 70) { if (server) server.close(); process.exit(70); }
      if (m.account === 3) { if (server) server.close(); process.exit(3); }
      return;
    case 'ignoreChanged': up({ t: 'seatHeld', game: game + 1000, account: 5 }); try { process.send({ v: V, t: 'teleport' }); } catch { /* gone */ } return;
    default: return;
  }
});
process.on('disconnect', () => process.exit(0));
if (process.env.STUB_TRAP_TERM === '1') process.on('SIGTERM', () => { console.log(JSON.stringify({ stub: 'SIGTERM ignored' })); });
