import { describe, expect, it } from 'vitest';
import { decodeRecords, type ReplayPlayer, type ReplayRecord } from '../../match/src/replay/format';
import type { ServerEvent } from '../src/net/protocol';
import { ReplayClient } from '../src/replay/replayClient';
import { HOLD, page, roundOver, roundStart, waiting, welcome } from './helpers/joinLeaveLinePage';
import { ALPHA, BRAVO, fixtureBytes, fixtureRecords, msOf } from './replayFixture';

/**
 * JOIN-LEAVE-LINE (a BROWSER ADAPTATION, product track; no original -- `../src/joinLeaveLine`) through the page's own
 * handling: `NetPage`'s event switch hands the room's `joined` and `left` to the lines, its `frame` runs a leave's hold,
 * and a welcome's roster posts nothing. A fake socket stands in for the server; the HUD's posts are recorded.
 */

describe('JOIN-LEAVE-LINE through NetPage', () => {
  it('a welcome\'s roster posts no line: the players already there did not join', () => {
    const r = page(); r.server(welcome()); r.run(HOLD * 4);
    expect(r.lines()).toEqual([]);
    r.net.close();
  });

  it('a player who joins is named at once; one who leaves, once the hold has run', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal' });
    expect(r.lines()).toEqual(['Vandal has joined the game.']);
    r.server({ type: 'left', id: 2 });
    expect(r.lines()).toEqual(['Vandal has joined the game.']);
    r.run(HOLD * 2);
    expect(r.lines()).toEqual(['Vandal has joined the game.', 'Machete has left the game.']);
    r.net.close();
  });

  it('a team switch (`left`, then `joined` on the other side) posts nothing', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'left', id: 2 });
    r.server({ type: 'joined', id: 2, name: 'Machete', team: 'terrorist' });
    r.run(HOLD * 4);
    expect(r.lines()).toEqual([]);
    r.net.close();
  });

  it('a CPU player\'s join and leave post nothing; a player taking its place is named', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'left', id: 4 });
    r.server({ type: 'joined', id: 4, name: 'Vandal', team: 'terrorist' });
    r.server({ type: 'joined', id: 6, name: 'SABRE', team: 'seal', bot: true });
    r.run(HOLD * 4);
    expect(r.lines()).toEqual(['Vandal has joined the game.']);
    r.net.close();
  });

  it('a second `left` for a seat already gone (a demotion\'s, then the watcher\'s own leave) posts no second line', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'left', id: 3 }); r.run(HOLD * 2);
    r.server({ type: 'left', id: 3 }); r.run(HOLD * 2);
    expect(r.lines()).toEqual(['Wardog has left the game.']);
    r.net.close();
  });

  it('before the match starts nobody is named as joining -- waiting, the countdown, the load hold -- and from round 1 on they are', () => {
    for (const phase of ['waiting', 'loading'] as const) {
      const r = page(); r.server(waiting(phase));
      r.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal' });
      r.server({ type: 'countdown', seconds: 10 });
      r.server({ type: 'joined', id: 6, name: 'Sabre', team: 'terrorist' });
      r.run(HOLD * 4);
      expect(r.lines(), phase).toEqual([]);
      r.server(roundStart);
      r.server({ type: 'joined', id: 7, name: 'Orion', team: 'seal' });
      expect(r.lines(), phase).toEqual(['Orion has joined the game.']);
      r.net.close();
    }
  });

  it('an older room\'s welcome (no `phase`): its `startTick` says a round has started', () => {
    const on = page(); on.server(welcome({ phase: undefined, startTick: 120 }));
    on.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal' });
    expect(on.lines()).toEqual(['Vandal has joined the game.']);
    on.net.close();
    const off = page(); off.server(welcome({ phase: undefined, startTick: undefined }));
    off.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal' });
    expect(off.lines()).toEqual([]);
    off.net.close();
  });

  it('between rounds a join is named; once the match is over, or the room is abandoned or counts down again, it is not', () => {
    const r = page(); r.server(welcome());
    r.server(roundOver(false));
    r.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal' });
    expect(r.lines()).toEqual(['Vandal has joined the game.']);
    r.server(roundStart); r.server(roundOver(true));
    r.server({ type: 'joined', id: 6, name: 'Sabre', team: 'terrorist' });
    r.server(roundStart); r.server({ type: 'abandoned' } as ServerEvent);
    r.server({ type: 'joined', id: 7, name: 'Orion', team: 'seal' });
    r.server(roundStart); r.server({ type: 'countdown', seconds: null });
    r.server({ type: 'joined', id: 8, name: 'Kahuna', team: 'seal' });
    expect(r.lines()).toEqual(['Vandal has joined the game.']);
    r.net.close();
  });

  it('a leave before the match starts is still named', () => {
    const r = page(); r.server(waiting());
    r.server({ type: 'left', id: 2 }); r.run(HOLD * 2);
    expect(r.lines()).toEqual(['Machete has left the game.']);
    r.net.close();
  });

  it('PRS-888: off (the setting turned off, or no dep at all) posts no join and no leave line -- the game\'s own behaviour', () => {
    for (const lines of [false, undefined]) {
      const r = page({ lines }); r.server(welcome());
      r.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal' });
      r.server({ type: 'left', id: 2 }); r.run(HOLD * 4);
      expect(r.lines(), String(lines)).toEqual([]);
      r.net.close();
    }
  });

  it('PRS-888: a welcome on the end screens (phase `over`) posts no join line; the next round\'s start does', () => {
    const r = page(); r.server(welcome({ phase: 'over' }));
    r.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal' });
    expect(r.lines()).toEqual([]);
    r.server(roundStart);
    r.server({ type: 'joined', id: 6, name: 'Sabre', team: 'terrorist' });
    expect(r.lines()).toEqual(['Sabre has joined the game.']);
    r.net.close();
  });

  it('a new welcome inside a leave\'s hold drops it: the roster is the room\'s again', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'left', id: 2 });
    r.server(welcome({ resumed: true }));
    r.run(HOLD * 4);
    expect(r.lines()).toEqual([]);
    r.net.close();
  });
});

/**
 * The review of #967 (binding, FAIL high): a held leave is closed by the room's word that a `joined` is a takeover
 * (`from`, the old id: an additive field, a browser adaptation), never by the name -- a takeover may take a new name
 * (`Lobby.renameIfFree`), and another player may join under a freed name on another id inside the hold.
 */
describe('JOIN-LEAVE-LINE through NetPage: a takeover is the room\'s `from`, not the name', () => {
  it('a `joined` with `from` closes that id\'s held leave, whatever the name', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'left', id: 2 });
    r.server({ type: 'joined', id: 7, name: 'Bravo', team: 'seal', from: 2 });
    r.run(HOLD * 4);
    expect(r.lines()).toEqual([]);
    r.net.close();
  });

  it('another player under the freed name on another id inside the hold (no `from`): his join, then the leave', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'left', id: 2 });
    r.server({ type: 'joined', id: 7, name: 'Machete', team: 'seal' });
    expect(r.lines()).toEqual(['Machete has joined the game.']);
    r.run(HOLD * 2);
    expect(r.lines()).toEqual(['Machete has joined the game.', 'Machete has left the game.']);
    r.net.close();
  });
});

/**
 * JOIN-LINE-IN-GAME through the page (the review of #1057, both readers, 2026-12-10): the room's own order of events for
 * a late seat not loaded -- its marked `joined`, then (FIX 1) a takeover's `left` of the old id and `joined` `from` it,
 * or (FIX 2) a replay's roster record telling the seat's `joined` again without the mark -- and the score row unmarked
 * at its load. The line posts at the load, once.
 */
describe("JOIN-LINE-IN-GAME through NetPage: a late seat's line at its load", () => {
  const score = (rows: { id: number; name: string; awaitingLoad?: true }[]): ServerEvent => ({
    type: 'score', timeLeft: 100, spectators: [], wins: { seal: 0, terrorist: 0 },
    rows: rows.map((r) => ({ team: 'seal' as const, kills: 0, deaths: 0, score: 0, alive: true, ping: 0, ...r })),
  });

  it('a takeover while loading (`left` of the old id, then `joined` `from` it): the line at the load, once', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal', awaitingLoad: true });
    r.server({ type: 'left', id: 5 });
    r.server({ type: 'joined', id: 9, name: 'Vandal', team: 'seal', awaitingLoad: true, from: 5 });
    r.run(HOLD * 4);
    r.server(score([{ id: 9, name: 'Vandal', awaitingLoad: true }]));
    expect(r.lines()).toEqual([]);
    r.server(score([{ id: 9, name: 'Vandal' }]));
    r.server(score([{ id: 9, name: 'Vandal' }]));
    expect(r.lines()).toEqual(['Vandal has joined the game.']);
    r.net.close();
  });

  it("a replay (the review of #1057, FIX 2): the recording's marked `joined`, then its roster record told again unmarked -- the line at the load, once", async () => {
    // The room's order at a late seat (match `src/room.ts` `broadcastChanges`): the `joined` broadcast (recorded), then
    // `recordRoster` -- the replay client tells that roster to the page as its own `joined`, with no mark (`rosterTo`).
    const CHARLIE: ReplayPlayer = { id: 7, name: 'Charlie', team: 'seal', role: 'player', char: 0 };
    const records = fixtureRecords();
    const add = (r: Exclude<ReplayRecord, { kind: 'header' }>): void => {
      records.splice(records.findIndex((x) => x.kind !== 'header' && x.tick > r.tick), 0, r);
    };
    add({ kind: 'event', tick: 100, event: { type: 'joined', id: 7, name: 'Charlie', team: 'seal', awaitingLoad: true } });
    add({ kind: 'players', tick: 100, players: [ALPHA, BRAVO, CHARLIE] });
    add({ kind: 'event', tick: 120, event: score([{ id: 7, name: 'Charlie', awaitingLoad: true }]) });
    add({ kind: 'event', tick: 160, event: score([{ id: 7, name: 'Charlie' }]) });
    add({ kind: 'event', tick: 180, event: score([{ id: 7, name: 'Charlie' }]) });
    const { records: decoded, truncated } = decodeRecords(fixtureBytes(records));
    const h = decoded[0]!;
    if (h.kind !== 'header') throw new Error('no header');
    let now = 10_000;
    const c = new ReplayClient(Promise.resolve({ header: h.header, records: decoded, truncated }), { name: 'Watcher', map: 'MP2', now: () => now });
    const told: ServerEvent[] = [];
    c.on((ev) => { if (((ev.type === 'joined' || ev.type === 'left') && ev.id === 7) || ev.type === 'score') told.push(ev); });
    await c.ready;
    now += msOf(200); c.advance();
    // The replay's own order: the recorded marked `joined`, then the roster's unmarked one, then the three scores.
    expect(told.map((e) => (e.type === 'joined' ? `joined${e.awaitingLoad === true ? ':marked' : ''}` : e.type))).toEqual(['joined:marked', 'joined', 'score', 'score', 'score']);
    const r = page(); r.server(welcome());
    const seen: string[][] = [];
    for (const ev of told) {
      r.server(ev.type === 'score' ? { ...ev, rows: ev.rows.filter((row) => row.id === 7) } : ev);
      r.run(1 / 60);
      seen.push(r.lines());
    }
    r.run(HOLD * 4);
    expect(seen).toEqual([[], [], [], ['Charlie has joined the game.'], ['Charlie has joined the game.']]);
    expect(r.lines()).toEqual(['Charlie has joined the game.']);
    r.net.close();
  });

  it('a seat waiting for its load renamed (`renamed`, the review of land-1057): its line at the load under the new name; a rename in the game posts nothing', () => {
    const r = page(); r.server(welcome());
    r.server({ type: 'joined', id: 5, name: 'Vandal', team: 'seal', awaitingLoad: true });
    r.server({ type: 'renamed', id: 5, name: 'Sabre' });
    r.server({ type: 'renamed', id: 2, name: 'Orion' });               // Machete, in the game since the welcome
    r.run(HOLD * 4);
    expect(r.lines()).toEqual([]);
    r.server(score([{ id: 5, name: 'Sabre', awaitingLoad: true }]));
    expect(r.lines()).toEqual([]);
    r.server(score([{ id: 5, name: 'Sabre' }]));
    r.server(score([{ id: 5, name: 'Sabre' }]));
    expect(r.lines()).toEqual(['Sabre has joined the game.']);
    r.net.close();
  });

  it('a replay of a takeover under a NEW name while loading (the review of land-1057): the line at the load, once, under the new name', async () => {
    // The room's takeover (match `src/room.ts` `takeOver`): `Lobby.rekey`'s `left` of the old id and `joined` of the new
    // one `from` it, under the member's name after `Lobby.renameIfFree` (`broadcastChanges` reads `m.name`), then its
    // `renamed`, then `recordRoster` -- told to the page again as `left` of the old id and an unmarked `joined` (`rosterTo`).
    const CHARLIE: ReplayPlayer = { id: 7, name: 'Charlie', team: 'seal', role: 'player', char: 0 };
    const DELTA: ReplayPlayer = { id: 8, name: 'Delta', team: 'seal', role: 'player', char: 0 };
    const records = fixtureRecords();
    const add = (r: Exclude<ReplayRecord, { kind: 'header' }>): void => {
      records.splice(records.findIndex((x) => x.kind !== 'header' && x.tick > r.tick), 0, r);
    };
    add({ kind: 'event', tick: 100, event: { type: 'joined', id: 7, name: 'Charlie', team: 'seal', awaitingLoad: true } });
    add({ kind: 'players', tick: 100, players: [ALPHA, BRAVO, CHARLIE] });
    add({ kind: 'event', tick: 110, event: { type: 'left', id: 7 } });
    add({ kind: 'event', tick: 110, event: { type: 'joined', id: 8, name: 'Delta', team: 'seal', awaitingLoad: true, from: 7 } });
    add({ kind: 'event', tick: 110, event: { type: 'renamed', id: 8, name: 'Delta' } });
    add({ kind: 'players', tick: 110, players: [ALPHA, BRAVO, DELTA] });
    add({ kind: 'event', tick: 120, event: score([{ id: 8, name: 'Delta', awaitingLoad: true }]) });
    add({ kind: 'event', tick: 160, event: score([{ id: 8, name: 'Delta' }]) });
    add({ kind: 'event', tick: 180, event: score([{ id: 8, name: 'Delta' }]) });
    const { records: decoded, truncated } = decodeRecords(fixtureBytes(records));
    const h = decoded[0]!;
    if (h.kind !== 'header') throw new Error('no header');
    let now = 10_000;
    const c = new ReplayClient(Promise.resolve({ header: h.header, records: decoded, truncated }), { name: 'Watcher', map: 'MP2', now: () => now });
    const told: ServerEvent[] = [];
    c.on((ev) => { if (((ev.type === 'joined' || ev.type === 'left' || ev.type === 'renamed') && (ev.id === 7 || ev.id === 8)) || ev.type === 'score') told.push(ev); });
    await c.ready;
    now += msOf(200); c.advance();
    // The replay's own order: Charlie's marked `joined` and its roster repeat; the takeover's `left`, marked `joined` and
    // `renamed`; the roster's `left` of the old id and unmarked `joined` of the new one; then the three scores.
    expect(told.map((e) => (e.type === 'joined' ? `joined${e.awaitingLoad === true ? ':marked' : ''}` : e.type))).toEqual([
      'joined:marked', 'joined', 'left', 'joined:marked', 'renamed', 'left', 'joined', 'score', 'score', 'score',
    ]);
    const r = page(); r.server(welcome());
    const seen: string[][] = [];
    for (const ev of told) {
      r.server(ev.type === 'score' ? { ...ev, rows: ev.rows.filter((row) => row.id === 8) } : ev);
      r.run(1 / 60);
      seen.push(r.lines());
    }
    r.run(HOLD * 4);
    expect(seen.slice(0, 8)).toEqual([[], [], [], [], [], [], [], []]);
    expect(seen.slice(8)).toEqual([['Delta has joined the game.'], ['Delta has joined the game.']]);
    expect(r.lines()).toEqual(['Delta has joined the game.']);
    r.net.close();
  });
});
