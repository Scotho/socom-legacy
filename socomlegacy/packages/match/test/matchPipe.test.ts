import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { CLOSE_REASONS, DOWN_TYPES, PIPE_SYSTEM_TEXT_MAX, PIPE_VERSION, UP_TYPES, ipcPipe, parseDown, parseUp, syncPipe, type DownMessage, type UpMessage } from '../src/pipe';
import { NOTICE_LEAD_MAX_MS_ADAPTATION } from '../src/notices';
import { NO_SEAT_EXTENSION } from '../src/seatExtension';

/**
 * SA-7a (the server split; product track, an adaptation): the pipe between a match process and its supervisor -- every
 * message both ways read back as sent, a malformed one or one of another version refused (null), the synchronous link
 * delivering in order through JSON, and the IPC end over a process's `send` / `message` / `disconnect`.
 */

const RECORD = {
  game: 7, map: 'MP72', rulesSet: 1, rounds: 3, roundSeconds: 60, spectatorSlots: 2, weaponRestriction: 0, maxPlayers: 10, playerSeats: 8,
  host: 101, genericField3: 0, password: false, seats: [{ account: 101, name: 'Alpha', join: 0 as const }],
};

const DOWN: DownMessage[] = [
  { t: 'boot', record: RECORD, keys: { keys: [], maxAge: 60 }, iss: 's2u-central', host: 'H'.repeat(43) },   // SA-29: the host's own id
  { t: 'keys', keys: { keys: [], maxAge: 60 } },
  { t: 'admit', game: 7, account: 102, name: 'Bravo', join: 1, told: [{ account: 101, rating: 1000, medal: 5, factsSeq: 8 }] },
  { t: 'seatFreed', game: 7, account: 102, close: 4008 },
  { t: 'seatRefused', game: 7, account: 102, reason: 'held elsewhere' },
  { t: 'gameEnded', game: 7 },
  { t: 'toldRefresh', game: 7, account: 102, told: [{ account: 101, rating: 1000, medal: 5, factsSeq: 8 }] },
  { t: 'hostChanged', game: 7, host: 102 },
  { t: 'worldChanged', game: 7, genericField3: 5, gameStats: '44000102', weaponRestriction: 1 },
  { t: 'loadoutChanged', game: 7, account: 102, loadouts: [{ side: 'seal', profile: { a: 1 } }, { side: 'terrorist', profile: null }], factsSeq: 9 },
  { t: 'ignoreChanged', game: 7, account: 102, ignore: [101], factsSeq: 10 },
  { t: 'seatsTold', game: 7, match: { serial: 1, startedAt: 9_000 }, round: 2, told: [{ account: 101, rating: 1003, medal: 5, factsSeq: 11 }] },
  { t: 'drain' },
  { t: 'system', severity: 0, text: 'The server is restarting now.' },   // SA-43c Part 2: a host's restart told to its seats
  // SA-7h: a standing room's
  { t: 'bootStanding', room: 'MP2/classic', host: 'A'.repeat(43), keys: { keys: [], maxAge: 60 }, iss: 's2u-central' },
  { t: 'roomRefused', room: 'MP2/classic', account: 102, reason: 'held elsewhere' },
  { t: 'origins', origins: ['https://site.test'] },
  // SA-7i P3: a forge process's boot
  { t: 'bootForge', record: { game: 7, map: 'MP72', forge: { digest: 'a'.repeat(64), bytes: 2, archives: ['MP72'] } }, layout: '{}', keys: { keys: [], maxAge: 60 }, iss: 's2u-central', host: 'A'.repeat(43) },
  // SA-7i P5: central's kick and the host's LEAVE of a forge lobby
  { t: 'forgeKick', game: 7, req: 1, seat: 2, account: 102, own: [101] },             // the last review F2: judged by the host's driver
  { t: 'forgeLeave', game: 7 },
  { t: 'forgeHandOn', game: 7, seq: 1, seat: 2, account: 102 },
  { t: 'forgeActive', game: 7 },                                        // the whole row's N2: a password changed, activity
  { t: 'forgeLock', game: 7, rev: 1, locked: true, epoch: 1 },   // the last re-check: the lock, state pushed whole
  { t: 'updatePending', pending: true },                               // OBF-4: this host's update pending (its welcome's release)
  { t: 'matchRecords' },                                               // MS-3: central's hello takes the match records
  { t: 'seatClaims', on: true },                                       // SEAT_CLAIM_ADAPTATION: central's welcome takes `seatPlaying`
  { t: 'muteChanged', game: 7, account: 102, muted: true },             // MODERATION-CORE (LATER 1682): central's chat gate, additive
];

const UP: UpMessage[] = [
  { t: 'ready', game: 7, port: 5343 },
  { t: 'bootFailed', game: 7, reason: 'map failed to load' },
  { t: 'status', game: { game: 7, map: 'MP72', rules: 'classic', round: 1, players: 2, spectators: 0, launched: true, host: 101, seats: [101, 102] } },
  { t: 'seatHeld', game: 7, account: 101 },
  { t: 'seatReleased', game: 7, account: 101, left: true },
  { t: 'hostHandOver', game: 7, host: 102 },
  { t: 'voteBan', game: 7, account: 102 },
  { t: 'seatPlaying', game: 7, account: 103 },                       // SEAT_CLAIM_ADAPTATION: a queue's promotion
  {
    t: 'roundResult', game: 7, result: { kind: 'match', match: { room: 7, serial: 1, startedAt: 9_000 } } as never, info: { playersAtStart: 6, password: false },
    starts: { match: { seal: [101, 103], terrorist: [102] }, round: { seal: [101], terrorist: [102] } },   // SA-8b: the account lists by side
  },
  { t: 'gameClosed', game: 7, reason: 'empty' },
  { t: 'replay', game: 7, id: '0123456789abcdef' },
  { t: 'keysWanted', kid: 'k2' },
  // SA-7h: a standing room's
  { t: 'standingReady', room: 'MP2/classic', port: 5344 },
  { t: 'standing', room: { room: 'MP2/classic', map: 'MP2', rules: 'classic', round: 1, players: 2, spectators: 0, seats: [101] } },
  { t: 'roomHeld', room: 'MP2/classic', account: 101 },
  { t: 'roomReleased', room: 'MP2/classic', account: 101, left: false },
  // SA-7i P5: a forge lobby's state
  {
    t: 'forgeStatus', game: 7, players: 1, spectators: 0, launched: false,
    state: { seats: [{ id: 1, name: 'Kilo', team: 'seal', ready: false, host: true }], countdown: null, launched: false },
    seats: [{ id: 1, account: 101, creator: true, hostSeat: true }], pending: null, handed: 0,
  },
  // the review's re-check: the host gone or leaving, its seats for central's choice
  { t: 'forgeHostLeft', game: 7, seq: 1, why: 'leave', except: 1, seats: [{ id: 2, account: 102, name: 'Lima', creator: false, player: true }] },
  // the last review F2, F1: the host's judgment of a kick, the accounts seated at a lock
  { t: 'forgeKicked', game: 7, req: 1, answer: 'ok', account: 102 },
  { t: 'forgeLocked', game: 7, rev: 1, seated: [101, 102] },
  // MS-3: a match record's part (`./stats/matchRecord`)
  { t: 'matchRecord', part: 'close', game: 7, match: { room: '7', serial: 1, startedAt: 9_000 }, ended: 'abandoned', endedAt: 9_500, totals: [] },
];

describe('playlist transport', () => {
  it('keeps ordered maps and the cursor across boot and status, rejecting malformed cursors', () => {
    const record = { ...RECORD, playlist: ['MP72', 'MP2', 'MP72'], rotation: { index: 2, serial: 2 } };
    const boot = { v: PIPE_VERSION, t: 'boot', record, keys: { keys: [], maxAge: 60 }, iss: 's2u-central', host: 'H'.repeat(43) };
    expect(parseDown(boot)).toMatchObject({ record });
    for (const rotation of [{ index: 3, serial: 3 }, { index: 1, serial: 1 }, { index: 0, serial: -1 }]) {
      expect(parseDown({ ...boot, record: { ...record, rotation } })).toBeNull();
    }
    const game = { game: 7, map: 'MP72', rotation: record.rotation, rules: 'classic', round: 1, players: 0, spectators: 0, launched: false, host: 101, seats: [101] };
    expect(parseUp({ v: PIPE_VERSION, t: 'status', game })).toMatchObject({ game });
  });
});

describe('DAY-6 (DAY.R6; product track): the variant positions of a record', () => {
  const boot = (record: Record<string, unknown>) => ({ v: PIPE_VERSION, t: 'boot', record, keys: { keys: [], maxAge: 60 }, iss: 's2u-central', host: 'H'.repeat(43) });
  it('reads variants resolved against playlist ?? [map]', () => {
    const record = { ...RECORD, map: 'MP5', playlist: ['MP5', 'MP2', 'MP64'], variants: [0, 2] };
    expect(parseDown(boot(record))).toMatchObject({ record: { variants: [0, 2] } });
    expect(parseDown(boot({ ...RECORD, map: 'MP6', variants: [0] }))).toMatchObject({ record: { variants: [0] } });
  });
  it('refuses a position past the play list, one naming a map off the table, or a malformed list (the record null)', () => {
    const record = { ...RECORD, map: 'MP5', playlist: ['MP5', 'MP2'] };
    for (const variants of [[2], [1], [0, 0], [-1], [1.5], 'x', [], [32]] as unknown[]) {
      expect(parseDown(boot({ ...record, variants })), JSON.stringify(variants)).toBeNull();
    }
    expect(parseDown(boot({ ...RECORD, map: 'MP2', variants: [0] }))).toBeNull();   // MP2 alone: no variant on the table
    // MP72 is on the table since Frostroads' row (`MAP_VARIANTS`' xmas row, merge 4ed629d0dc, PR 1146; the pipe reads the
    // stem alone, whatever `accepted` says): a Frostroads game's record carries its position (central's `placement.ts`).
    expect(parseDown(boot({ ...RECORD, variants: [0] }))).toMatchObject({ record: { variants: [0] } });
  });
  it('an unflagged record carries no variants key', () => {
    expect((parseDown(boot(RECORD)) as { record: object }).record).not.toHaveProperty('variants');
  });
});

describe('ROOM-BANS: the bans of a record', () => {
  const boot = (record: Record<string, unknown>) => ({ v: PIPE_VERSION, t: 'boot', record, keys: { keys: [], maxAge: 60 }, iss: 's2u-central', host: 'H'.repeat(43) });
  // the pipe checks the shape alone (the host's supervisor reads it and loads no item tables); the room re-reads the
  // items through `roomBans`, which drops an unbannable one (roomLoadout.test.ts's ROOM-BANS)
  it('reads a record\'s bans; refuses a malformed one (the record null); none, no key', () => {
    expect(parseDown(boot({ ...RECORD, bans: { items: [54, 62], grenades: 3 } }))).toMatchObject({ record: { bans: { items: [54, 62], grenades: 3 } } });
    const malformed = [{ items: [62, 54], grenades: 9 }, { items: [54, 54], grenades: 9 }, { items: [1.5], grenades: 9 }, { items: [], grenades: 9 },
      { items: [54], grenades: 4 }, { items: [54] }, { items: [54], grenades: 9, more: 1 }, 'x'];
    for (const bans of malformed as unknown[]) {
      expect(parseDown(boot({ ...RECORD, bans })), JSON.stringify(bans)).toBeNull();
    }
    expect((parseDown(boot(RECORD)) as { record: object }).record).not.toHaveProperty('bans');
  });
});

describe('SA-7a: the pipe', () => {
  it('names every type each way and every close reason, at version 4 (SA-7h: the standing rooms; 3 SA-8b: roundResult.starts; 2 was SA-7c3\'s toldRefresh.account)', () => {
    expect(PIPE_VERSION).toBe(4);
    expect(DOWN.map((m) => m.t)).toEqual([...DOWN_TYPES]);
    expect(UP.map((m) => m.t)).toEqual([...UP_TYPES]);
    expect([...CLOSE_REASONS].sort()).toEqual(['abandoned', 'drain', 'empty', 'ended', 'failed', 'host-gone', 'idle', 'pipe', 'update']);   // OBF-4: 'update'
  });

  it('reads every message back as it was sent, through JSON', () => {
    for (const m of DOWN) expect(parseDown(JSON.parse(JSON.stringify({ v: PIPE_VERSION, ...m }))), m.t).toEqual(m);
    for (const m of UP) expect(parseUp(JSON.parse(JSON.stringify({ v: PIPE_VERSION, ...m }))), m.t).toEqual(m);
  });

  it('refuses another version, an unknown type and a malformed field', () => {
    expect(parseDown({ v: 1, t: 'drain' })).toBeNull();
    expect(parseDown({ v: 4, t: 'place' })).toBeNull();
    expect(parseUp({ v: 4, t: 'ready', game: 7, port: 70000 })).toBeNull();
    expect(parseDown({ v: 4, t: 'seatsTold', game: 7, match: { serial: 1 }, round: 1, told: [] })).toBeNull();
    expect(parseDown({ v: 4, t: 'seatsTold', game: 7, match: 3, round: 1, told: [] })).toBeNull();
    expect(parseDown({ v: 4, t: 'loadoutChanged', game: 7, account: 1, loadouts: [{ side: 'x' }], factsSeq: 1 })).toBeNull();
    expect(parseDown({ v: 4, t: 'ignoreChanged', game: 7, account: 1, ignore: [0], factsSeq: 1 })).toBeNull();
    expect(parseDown({ v: 4, t: 'boot', record: { ...RECORD, map: '../x' }, keys: {}, iss: 'i' })).toBeNull();
    expect(parseUp({ v: 4, t: 'gameClosed', game: 7, reason: 'whim' })).toBeNull();
    expect(parseUp({ v: 4, t: 'seatReleased', game: 7, account: 1 })).toBeNull();
    expect(parseUp('ready')).toBeNull();
    // SA-7c3: toldRefresh names the seat it is for (`isId`), the re-token's account
    expect(parseDown({ v: 4, t: 'toldRefresh', game: 7, told: [] })).toBeNull();
    expect(parseDown({ v: 4, t: 'toldRefresh', game: 7, account: 0, told: [] })).toBeNull();
    // SA-8b: a roundResult's account lists, when sent, are lists of account ids by side (a round's optional)
    const rr = { v: 4, t: 'roundResult', game: 7, result: { kind: 'round' }, info: {} };
    expect(parseUp({ ...rr, starts: { match: { seal: ['x'], terrorist: [] } } })).toBeNull();
    expect(parseUp({ ...rr, starts: { match: { seal: [1] } } })).toBeNull();
    expect(parseUp({ ...rr, starts: { round: { seal: [1], terrorist: [2] } } })).toBeNull();
    expect(parseUp({ ...rr, starts: { match: { seal: [1], terrorist: [2] }, round: 5 } })).toBeNull();
    expect(parseUp({ ...rr, starts: { match: { seal: [1], terrorist: [-2] } } })).toEqual({ ...rr, v: undefined, starts: { match: { seal: [1], terrorist: [-2] } } });
    // SA-43c Part 2: a system message's severity a byte (0..255, a whole number), its text a string of at most PIPE_SYSTEM_TEXT_MAX
    for (const severity of [-1, 256, 1.5, '0', null]) expect(parseDown({ v: 4, t: 'system', severity, text: 'x' }), String(severity)).toBeNull();
    for (const text of [7, null, undefined, 'x'.repeat(PIPE_SYSTEM_TEXT_MAX + 1)]) expect(parseDown({ v: 4, t: 'system', severity: 0, text }), String(text).slice(0, 8)).toBeNull();
    expect(parseDown({ v: 4, t: 'system', severity: 255, text: 'x'.repeat(PIPE_SYSTEM_TEXT_MAX) })).toEqual({ t: 'system', severity: 255, text: 'x'.repeat(PIPE_SYSTEM_TEXT_MAX) });
    expect(PIPE_SYSTEM_TEXT_MAX).toBe(1000);
    // LATER 261: `restartAt` (a lead's restart, epoch ms) absent or a positive safe integer; anything else refuses the message
    for (const restartAt of [0, -1, 1.5, '1760000000000', null, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseDown({ v: 4, t: 'system', severity: 0, text: 'x', restartAt }), String(restartAt)).toBeNull();
    }
  });

  it('OBF-4: updatePending reads a boolean only (additive under version 4)', () => {
    expect(parseDown({ v: PIPE_VERSION, t: 'updatePending', pending: false })).toEqual({ t: 'updatePending', pending: false });
    for (const pending of [1, 'true', null, undefined]) expect(parseDown({ v: PIPE_VERSION, t: 'updatePending', pending }), String(pending)).toBeNull();
    expect(parseUp({ v: PIPE_VERSION, t: 'gameClosed', game: 7, reason: 'update' })).toEqual({ t: 'gameClosed', game: 7, reason: 'update' });
  });

  it('LATER 261: system with and without restartAt reads back as sent (additive under version 4)', () => {
    const lead: DownMessage = { t: 'system', severity: 0, text: 'The server restarts in about 10 minutes.', restartAt: 1_760_000_600_000 };
    expect(parseDown(JSON.parse(JSON.stringify({ v: PIPE_VERSION, ...lead })))).toEqual(lead);
    const now = parseDown({ v: PIPE_VERSION, t: 'system', severity: 0, text: 'The server is restarting now.' });
    expect(now).toEqual({ t: 'system', severity: 0, text: 'The server is restarting now.' });
    expect(now && 'restartAt' in now).toBe(false);                     // absent, not undefined
    expect(PIPE_VERSION).toBe(4);
  });

  it('LATER 261 review L2: a restartAt more than NOTICE_LEAD_MAX_MS_ADAPTATION (the CLI\'s 1440 minutes) past the reader\'s now refuses the message', () => {
    const now = 1_760_000_000_000;
    const at = (restartAt: number): unknown => parseDown({ v: PIPE_VERSION, t: 'system', severity: 0, text: 'x', restartAt }, now);
    expect(at(now + NOTICE_LEAD_MAX_MS_ADAPTATION)).toEqual({ t: 'system', severity: 0, text: 'x', restartAt: now + NOTICE_LEAD_MAX_MS_ADAPTATION });
    expect(at(now - 1)).toEqual({ t: 'system', severity: 0, text: 'x', restartAt: now - 1 });   // a lead already past: read (and not held)
    expect(at(now + NOTICE_LEAD_MAX_MS_ADAPTATION + 1)).toBeNull();
    expect(at(Number.MAX_SAFE_INTEGER)).toBeNull();
    expect(parseDown({ v: PIPE_VERSION, t: 'system', severity: 0, text: 'x', restartAt: Date.now() + 2 * NOTICE_LEAD_MAX_MS_ADAPTATION })).toBeNull();   // the default: the clock
  });

  it('the synchronous link delivers each way at once, in order, and its close tells both ends', () => {
    const p = syncPipe();
    const atMatch: (DownMessage | null)[] = [], atSupervisor: (UpMessage | null)[] = [];
    p.match.onMessage((m) => atMatch.push(m));
    p.supervisor.onMessage((m) => atSupervisor.push(m));
    let closes = 0;
    p.match.onClose(() => closes++);
    p.supervisor.onClose(() => closes++);
    for (const m of DOWN) p.supervisor.send(m);
    expect(atMatch).toEqual(DOWN);
    for (const m of UP) p.match.send(m);
    expect(atSupervisor).toEqual(UP);
    p.close();
    p.close();
    expect(closes).toBe(2);
    p.match.send(UP[0]!);
    expect(atSupervisor).toHaveLength(UP.length);                     // closed: nothing more
  });

  it('the IPC end sends with the version and reads the channel; a process with no channel has none', () => {
    const sent: unknown[] = [];
    const handlers = new Map<string, (m?: unknown) => void>();
    const proc = { send: (m: unknown) => { sent.push(m); return true; }, on: (e: string, h: (m?: unknown) => void) => { handlers.set(e, h); return proc; } };
    const end = ipcPipe(proc as never, NO_SEAT_EXTENSION)!;
    const got: (DownMessage | null)[] = [];
    let gone = false;
    end.onMessage((m) => got.push(m));
    end.onClose(() => { gone = true; });
    end.send({ t: 'ready', game: 7, port: 1 });
    expect(sent).toEqual([{ v: 4, t: 'ready', game: 7, port: 1 }]);
    handlers.get('message')!({ v: 4, t: 'gameEnded', game: 7 });
    handlers.get('message')!({ v: 4, t: 'nonsense' });
    expect(got).toEqual([{ t: 'gameEnded', game: 7 }, null]);
    handlers.get('disconnect')!();
    expect(gone).toBe(true);
    expect(ipcPipe({ on: () => undefined } as never, NO_SEAT_EXTENSION)).toBeNull();
  });
});

describe('SA-35 (the release review\'s H1): a game\'s ready names a port the door can route', () => {
  it('ready { port: 0 } reads null, as the standing room\'s does; 1 and 65535 read', () => {
    expect(parseUp({ v: PIPE_VERSION, t: 'ready', game: 7, port: 0 })).toBeNull();
    expect(parseUp({ v: PIPE_VERSION, t: 'ready', game: 7, port: -1 })).toBeNull();
    expect(parseUp({ v: PIPE_VERSION, t: 'ready', game: 7, port: 1 })).toEqual({ t: 'ready', game: 7, port: 1 });
    expect(parseUp({ v: PIPE_VERSION, t: 'ready', game: 7, port: 65535 })).toEqual({ t: 'ready', game: 7, port: 65535 });
    expect(parseUp({ v: PIPE_VERSION, t: 'standingReady', room: 'MP2/classic', port: 0 })).toBeNull();
  });
});

/**
 * SA-36 (the release review's H2): Node's `process.send` on a closed channel does not throw -- it returns false and, on
 * the next tick, hands `ERR_IPC_CHANNEL_CLOSED` to the send's callback, or with none emits `error` on the process (no
 * listener: an `uncaughtException`, and `lastResort`'s exit 70 mid-stop). A write that fails on a channel still marked
 * connected goes the same way. The fake below does as Node's `target.send` does; an `error` with no listener is
 * recorded as escaped (where Node's would throw).
 */
describe('SA-36 (the release review\'s H2): a send after the supervisor went away is a no-op', () => {
  function fakeProc(o: { connected: boolean; failWrite?: boolean }) {
    const emitter = new EventEmitter();
    const escaped: unknown[] = [];
    let writes = 0;
    const fail = (callback: unknown, code: string): void => {
      const ex = Object.assign(new Error(code), { code });
      process.nextTick(() => {
        if (typeof callback === 'function') (callback as (e: Error) => void)(ex);
        else if (emitter.listenerCount('error') === 0) escaped.push(ex);   // Node's: thrown, an uncaughtException
        else emitter.emit('error', ex);
      });
    };
    const proc = {
      connected: o.connected,
      send(_m: unknown, _handle?: unknown, _options?: unknown, callback?: unknown): boolean {
        if (!proc.connected) { fail(callback, 'ERR_IPC_CHANNEL_CLOSED'); return false; }
        writes++;
        if (o.failWrite) { fail(callback, 'EPIPE'); return false; }
        return true;
      },
      on(e: string, h: (...a: unknown[]) => void) { emitter.on(e, h); return proc; },
    };
    return { proc, escaped, writes: () => writes, disconnect: () => { proc.connected = false; emitter.emit('disconnect'); } };
  }
  const tick = (): Promise<void> => new Promise((ok) => setImmediate(ok));

  it('a channel closed (connected false): nothing written, nothing escapes -- the game, standing and forge processes\' one ipcPipe', async () => {
    const f = fakeProc({ connected: true });
    const end = ipcPipe(f.proc as never, NO_SEAT_EXTENSION)!;
    let gone = false;
    end.onClose(() => { gone = true; });
    end.send({ t: 'ready', game: 7, port: 5343 });
    expect(f.writes()).toBe(1);
    f.disconnect();
    expect(gone).toBe(true);
    end.send({ t: 'gameClosed', game: 7, reason: 'pipe' });             // the stop's close, the supervisor gone
    end.send({ t: 'standing', room: { room: 'MP2/classic', map: 'MP2', rules: 'classic', round: 1, players: 0, spectators: 0, seats: [] } });
    end.send({ t: 'forgeLocked', game: 7, rev: 1, seated: [] });
    await tick();
    expect(f.escaped).toEqual([]);
    expect(f.writes()).toBe(1);
  });

  it('a write that fails on a channel still marked connected: its error swallowed, nothing escapes', async () => {
    const f = fakeProc({ connected: true, failWrite: true });
    const end = ipcPipe(f.proc as never, NO_SEAT_EXTENSION)!;
    end.send({ t: 'gameClosed', game: 7, reason: 'drain' });
    await tick();
    expect(f.writes()).toBe(1);
    expect(f.escaped).toEqual([]);
  });

  it('SA-35\'s L2 (SA-42): a failed write logs its code once -- diagnosis only; a send that succeeds logs nothing', async () => {
    const f = fakeProc({ connected: true, failWrite: true });
    const logs: Record<string, unknown>[] = [];
    const end = ipcPipe(f.proc as never, NO_SEAT_EXTENSION, (l) => logs.push(l))!;
    end.send({ t: 'gameClosed', game: 7, reason: 'drain' });
    end.send({ t: 'gameClosed', game: 7, reason: 'drain' });
    await tick();
    expect(f.escaped).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ level: 'warn', code: 'EPIPE' });
    // Node calls a send's callback with null when the write went: nothing to say
    const ok = { connected: true, send: (_m: unknown, _h?: unknown, _o?: unknown, cb?: (e: Error | null) => void) => { process.nextTick(() => cb?.(null)); return true; }, on: () => ok };
    const quiet: Record<string, unknown>[] = [];
    ipcPipe(ok as never, NO_SEAT_EXTENSION, (l) => quiet.push(l))!.send({ t: 'ready', game: 7, port: 1 });
    await tick();
    expect(quiet).toEqual([]);
  });

  it('SA-35\'s L2: with no log handed in, the failed write\'s line goes to stdout as the process\'s JSON lines do', async () => {
    const f = fakeProc({ connected: true, failWrite: true });
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((l: unknown) => { lines.push(String(l)); });
    try {
      ipcPipe(f.proc as never, NO_SEAT_EXTENSION)!.send({ t: 'gameClosed', game: 7, reason: 'drain' });
      await tick();
    } finally {
      spy.mockRestore();
    }
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 'warn', code: 'EPIPE' });
  });
});

describe('BOTS-LAND (OT.R81): a status report carries its CPU count and match', () => {
  const status = (extra: Record<string, unknown>) => ({ v: PIPE_VERSION, t: 'status', game: { game: 7, map: 'MP2', rules: 'respawn', round: 1, players: 16,
    spectators: 0, launched: true, host: 101, seats: [101], ...extra } });
  it('keeps bots and match when sent, and none when absent', () => {
    expect(parseUp(status({ bots: 14, match: 3 }))).toMatchObject({ game: { players: 16, bots: 14, match: 3 } });
    const plain = parseUp(status({})) as Extract<UpMessage, { t: 'status' }>;
    expect('bots' in plain.game || 'match' in plain.game).toBe(false);
  });
  it('refuses a CPU count over the players or below zero, and a match serial that is no count', () => {
    for (const bad of [{ bots: 17 }, { bots: -1 }, { bots: 1.5 }, { match: -1 }, { match: 'm' }]) expect(parseUp(status(bad)), JSON.stringify(bad)).toBeNull();
  });
});
