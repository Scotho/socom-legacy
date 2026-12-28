import { describe, expect, it } from 'vitest';
import { DOWN_TYPES, PIPE_VERSION, UP_TYPES, parseDown, parseUp } from '../src/pipe';

/**
 * SA-7i P3b (the server split, SA.R14; product track, an adaptation): the pipe's **forge boot** -- `bootForge`, a host's
 * forge process's first message: its placement record (the lobby's game id, its base's stem, the layout's sha256, length
 * and archives), the layout's JSON the supervisor fetched and checked (`host/src/forgeLayout.ts`), central's key
 * document, the issuer and the host's own id (the forge token's `host`). Pipe 4 (no bump: unreleased). The process's
 * answers are the game's own: `ready`, `bootFailed`, `gameClosed`, `keysWanted`.
 */

const v = (m: Record<string, unknown>): Record<string, unknown> => ({ v: PIPE_VERSION, ...m });
const HOST = 'A'.repeat(43);
const record = { game: 41, map: 'MP72', forge: { digest: 'a'.repeat(64), bytes: 120, archives: ['MP72'] } };
const LAYOUT = JSON.stringify({ forge: 1, base: { kind: 'map', archive: 'MP72' }, pieces: [], spawns: [] });

describe('SA-7i P3b: the pipe carries the forge boot', () => {
  it('names bootForge, still at version 4', () => {
    expect(PIPE_VERSION).toBe(4);
    expect(DOWN_TYPES).toContain('bootForge');
  });

  it('reads a bootForge whole; refuses a malformed record, a layout that is no string or past the bound, a bad host id', () => {
    const boot = { t: 'bootForge', record, layout: LAYOUT, keys: { keys: [] }, iss: 's2u-central', host: HOST };
    expect(parseDown(v(boot))).toEqual(boot);
    for (const bad of [
      { ...boot, record: { ...record, game: 0 } }, { ...boot, record: { ...record, map: '../x' } },
      { ...boot, record: { ...record, forge: { ...record.forge, digest: 'xyz' } } }, { ...boot, record: { ...record, forge: { ...record.forge, archives: ['../x'] } } },
      { ...boot, layout: 7 }, { ...boot, layout: 'x'.repeat(512 * 1024 + 1) }, { ...boot, host: 'short' }, { ...boot, keys: undefined },
    ]) expect(parseDown(v(bad)), JSON.stringify(bad).slice(0, 120)).toBeNull();
  });
});

/**
 * SA-7i P5, as the review's re-check left it (the seat's call: central decides every placed lobby's hand-on): the forge's
 * pushes and reports on the pipe -- down `forgeKick` (central's kick: the seat by its room id and the account it bars,
 * null for a ticketless seat), `forgeLeave` (the host's LEAVE) and `forgeHandOn` (central's successor by its room id, or
 * null: none to take it); up `forgeStatus` (the lobby's players, its launch, the pre-match's state, each seat's account,
 * creator and star, and the hand-on pending, if any) and `forgeHostLeft` (the host gone or leaving: the leaving seat and
 * every seat in join order with its account, name, creator mark and whether it plays -- what `forgeSuccessor` reads).
 */
describe("SA-7i P5: the forge's pushes and reports on the pipe", () => {
  const state = { seats: [{ id: 1, name: 'Kilo', team: 'seal', ready: false, host: true }], countdown: null, launched: false };
  const left = { seq: 4, why: 'leave', except: 1, seats: [{ id: 1, account: 7, name: 'Kilo', creator: true, player: true }, { id: 2, account: -3, name: 'Guest-3', creator: false, player: false }] };
  const status = { t: 'forgeStatus', game: 41, players: 1, spectators: 0, launched: false, state, seats: [{ id: 1, account: 7, creator: true, hostSeat: true }], pending: null, handed: 3 };
  it('names them, and reads each back whole', () => {
    for (const t of ['forgeKick', 'forgeLeave', 'forgeHandOn', 'forgeActive']) expect(DOWN_TYPES).toContain(t);
    expect(parseDown(v({ t: 'forgeActive', game: 41 }))).toEqual({ t: 'forgeActive', game: 41 });
    const lock = { t: 'forgeLock', game: 41, rev: 3, locked: true, epoch: 2 };
    expect(DOWN_TYPES).toContain('forgeLock');
    expect(parseDown(v(lock))).toEqual(lock);
    expect(parseDown(v({ ...lock, locked: 'yes' }))).toBeNull();
    expect(parseDown(v({ ...lock, rev: 0 }))).toBeNull();
    expect(parseDown(v({ ...lock, epoch: -1 }))).toBeNull();
    for (const t of ['forgeKicked', 'forgeLocked']) expect(UP_TYPES).toContain(t);
    expect(parseUp(v({ t: 'forgeKicked', game: 41, req: 2, answer: 'ok', account: -3 }))).toEqual({ t: 'forgeKicked', game: 41, req: 2, answer: 'ok', account: -3 });
    expect(parseUp(v({ t: 'forgeKicked', game: 41, req: 2, answer: 'seat', account: null }))).toEqual({ t: 'forgeKicked', game: 41, req: 2, answer: 'seat', account: null });
    expect(parseUp(v({ t: 'forgeKicked', game: 41, req: 2, answer: 'whim', account: null }))).toBeNull();
    expect(parseUp(v({ t: 'forgeLocked', game: 41, rev: 3, seated: [7, -2] }))).toEqual({ t: 'forgeLocked', game: 41, rev: 3, seated: [7, -2] });
    expect(parseUp(v({ t: 'forgeLocked', game: 41, rev: 3, seated: [0] }))).toBeNull();
    expect(parseUp(v({ t: 'forgeLocked', game: 41, at: 9_000, accounts: [7] }))).toBeNull();
    for (const t of ['forgeStatus', 'forgeHostLeft']) expect(UP_TYPES).toContain(t);
    for (const t of ['forgeHandedOn', 'forgeLeft', 'forgeMayHost', 'forgeRehand', 'forgeRehanded']) expect([...DOWN_TYPES, ...UP_TYPES]).not.toContain(t);
    expect(parseDown(v({ t: 'forgeKick', game: 41, req: 1, seat: 3, account: -2, own: [7, -2] }))).toEqual({ t: 'forgeKick', game: 41, req: 1, seat: 3, account: -2, own: [7, -2] });
    expect(parseDown(v({ t: 'forgeKick', game: 41, req: 1, seat: 3, account: null, own: [] }))).toEqual({ t: 'forgeKick', game: 41, req: 1, seat: 3, account: null, own: [] });
    expect(parseDown(v({ t: 'forgeKick', game: 41, req: 1, seat: 3, own: [] }))).toBeNull();   // the re-check: its target's account named
    expect(parseDown(v({ t: 'forgeLeave', game: 41 }))).toEqual({ t: 'forgeLeave', game: 41 });
    expect(parseDown(v({ t: 'forgeHandOn', game: 41, seq: 4, seat: 2, account: -3 }))).toEqual({ t: 'forgeHandOn', game: 41, seq: 4, seat: 2, account: -3 });
    expect(parseDown(v({ t: 'forgeHandOn', game: 41, seq: 4, seat: null, account: null }))).toEqual({ t: 'forgeHandOn', game: 41, seq: 4, seat: null, account: null });
    expect(parseUp(v(status))).toEqual(status);
    expect(parseUp(v({ ...status, pending: left }))).toEqual({ ...status, pending: left });
    expect(parseUp(v({ t: 'forgeHostLeft', game: 41, ...left }))).toEqual({ t: 'forgeHostLeft', game: 41, ...left });
    expect(parseUp(v({ t: 'forgeHostLeft', game: 41, ...left, why: 'left', except: null }))).toEqual({ t: 'forgeHostLeft', game: 41, ...left, why: 'left', except: null });
  });

  it('refuses malformed ones', () => {
    expect(parseDown(v({ t: 'forgeKick', game: 41, req: 1, seat: -1, account: null, own: [] }))).toBeNull();
    expect(parseDown(v({ t: 'forgeKick', game: 41, req: 1, seat: 3, account: null, own: [0] }))).toBeNull();
    expect(parseDown(v({ t: 'forgeKick', game: 41, req: 1, seat: 3, account: 0, own: [] }))).toBeNull();
    expect(parseDown(v({ t: 'forgeKick', game: 41, seat: 3, own: [] }))).toBeNull();
    expect(parseDown(v({ t: 'forgeHandOn', game: 41, seq: 4, seat: -1, account: 7 }))).toBeNull();
    expect(parseDown(v({ t: 'forgeHandOn', game: 41, seq: 4, seat: 2, account: null }))).toBeNull();   // a seat names its account
    expect(parseDown(v({ t: 'forgeHandOn', game: 41, seq: 4, seat: null, account: 7 }))).toBeNull();
    expect(parseDown(v({ t: 'forgeHandOn', game: 41, seq: 0, seat: null, account: null }))).toBeNull();
    expect(parseDown(v({ t: 'forgeHandOn', game: 41, seat: 2, account: 7 }))).toBeNull();
    expect(parseUp(v({ ...status, handed: -1 }))).toBeNull();
    expect(parseUp(v({ t: 'forgeHostLeft', game: 41, ...left, seq: 0 }))).toBeNull();
    expect(parseUp(v({ ...status, seats: [{ id: 1, account: 0, creator: true, hostSeat: true }] }))).toBeNull();
    expect(parseUp(v({ ...status, state: { ...state, seats: [{ ...state.seats[0], team: 'blue' }] } }))).toBeNull();
    expect(parseUp(v({ ...status, pending: { ...left, why: 'whim' } }))).toBeNull();
    expect(parseUp(v({ t: 'forgeHostLeft', game: 41, ...left, seats: [{ id: 1, account: 0, name: 'x', creator: false, player: true }] }))).toBeNull();
    expect(parseUp(v({ t: 'forgeHostLeft', game: 41, ...left, seats: [{ id: 1, account: 7, name: '', creator: false, player: true }] }))).toBeNull();
    expect(parseUp(v({ t: 'forgeHostLeft', game: 41, why: 'leave', seats: [] }))).toBeNull();
  });
});

/**
 * CMV-3 Part 5 (the community-mods plan; simulation track for process, the pipe is ours): `bootForge`'s record copies
 * `forge.packs` -- the packs the layout needs (`layoutPackNeeds`; central emits it in CMV-5) -- when present and
 * well-formed: a list of at most 64 (`DECLARED_PACKS_MAX_ADAPTATION`) `PackRef`s each `checkPackRef` takes. Absent stays
 * absent; anything else refuses the message as the record's other malformed members do. The child does nothing with it
 * yet (`forgeProcess.ts` still refuses a pack layout; CMV-9 reads it). Pack ids and hashes invented.
 */
describe('CMV-3: bootForge carries the packs the record names', () => {
  const ref = (id: string, c = 'a') => ({ id, version: '1.0.0', hash: c.repeat(64) });
  const boot = (forge: Record<string, unknown>) => ({ t: 'bootForge', record: { ...record, forge: { ...record.forge, ...forge } }, layout: LAYOUT, keys: { keys: [] }, iss: 's2u-central', host: HOST });
  const LONG = `texture.${'a'.repeat(64)}`;                                 // 72 characters, the longest pack id

  it('carried whole when valid (a 72-character id too, and an empty list); absent when absent', () => {
    const packs = [ref('alpha.content'), ref(LONG, 'b')];
    expect(LONG).toHaveLength(72);
    const withPacks = boot({ packs });
    expect(parseDown(v(withPacks))).toEqual(withPacks);
    expect((parseDown(v(boot({ packs: [] }))) as { record: { forge: Record<string, unknown> } }).record.forge.packs).toEqual([]);
    const without = parseDown(v(boot({}))) as { record: { forge: Record<string, unknown> } } | null;
    expect(without).not.toBeNull();
    expect(without!.record.forge).not.toHaveProperty('packs');
  });

  it('a malformed list refuses the message: not a list, more than 64, an entry checkPackRef refuses', () => {
    for (const packs of [
      'alpha.content', { 0: ref('alpha.content') }, null,
      Array.from({ length: 65 }, (_, i) => ref(`pack-${i}`)),
      [ref('alpha.content'), { ...ref('bravo.rules'), hash: 'z'.repeat(64) }],
      [{ ...ref('alpha.content'), sides: 'client' }],
      [ref(`texture.${'a'.repeat(65)}`)], [ref('Not A Pack')], [{ id: 'alpha.content', version: '1.0', hash: 'a'.repeat(64) }],
    ]) expect(parseDown(v(boot({ packs }))), JSON.stringify(packs).slice(0, 80)).toBeNull();
    expect(parseDown(v(boot({ packs: Array.from({ length: 64 }, (_, i) => ref(`pack-${i}`)) })))).not.toBeNull();   // 64 pass
  });
});
