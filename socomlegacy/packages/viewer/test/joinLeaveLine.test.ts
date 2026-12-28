import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Settings } from '@s2u/card';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import {
  JOIN_LEAVE_LINE_ADAPTATION, JOIN_LEAVE_LINE_DEFAULT_ADAPTATION, JOIN_LEAVE_LINE_KEY, JOIN_LEAVE_LINE_VALUES, JOIN_LEAVE_LINE_WORDS,
  JoinLeaveLines, joinLine, leaveLine, readJoinLeaveLine, saveJoinLeaveLine, type JoinLeaveSeat,
} from '../src/joinLeaveLine';

/**
 * JOIN-LEAVE-LINE (a BROWSER ADAPTATION, product track; no original -- `../src/joinLeaveLine`): the line the match page
 * posts on the message window when a human player joins or leaves the game. The room tells every page `joined` and
 * `left` for more than a join and a leave -- a team switch, a trade, "Alternate teams" are `left` then `joined` for the
 * same seat (match `src/room.ts` `switchTeam`, `tradeTeams`, `swapSides`) -- so a leave's line waits a moment for the
 * same seat's `joined`, and a pair is no line at all.
 */

const HOLD = JOIN_LEAVE_LINE_ADAPTATION.reseatHoldS;
/** The match on (its first round started) and not yet on (the room waiting, loading, or between matches). */
const ON = true, WAITING = false;
const FRAME = 1 / 60;

function lines() {
  const posted: string[] = [];
  const l = new JoinLeaveLines((text) => { posted.push(text); });
  /** Frames of 1/60 s for `seconds`. */
  const run = (seconds: number): void => { for (let i = 0; i < Math.ceil(seconds / FRAME); i++) l.frame(FRAME); };
  return { l, posted, run };
}

const seat = (id: number, name: string, over: Partial<JoinLeaveSeat> = {}): JoinLeaveSeat =>
  ({ id, name, bot: false, self: false, seated: false, ...over });
/** The seat as the page holds it when the room says it left: seated. */
const held = (id: number, name: string, over: Partial<JoinLeaveSeat> = {}): JoinLeaveSeat => seat(id, name, { seated: true, ...over });

describe('JOIN-LEAVE-LINE: the lines', () => {
  it('the two texts, the name as the room gave it', () => {
    expect([joinLine('Machete'), leaveLine('Machete')]).toEqual(['Machete has joined the game.', 'Machete has left the game.']);
    expect(joinLine('-KiLL-')).toBe('-KiLL- has joined the game.');
  });

  it('a join posts at once', () => {
    const { l, posted } = lines();
    l.joined(seat(2, 'Machete'), ON);
    expect(posted).toEqual(['Machete has joined the game.']);
  });

  it('a leave posts once its hold has run, not before, and once only', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    expect(posted).toEqual([]);
    run(HOLD / 2);
    expect(posted).toEqual([]);
    run(HOLD);
    expect(posted).toEqual(['Machete has left the game.']);
    run(HOLD * 4);
    expect(posted).toEqual(['Machete has left the game.']);
  });

  it('one long frame does not run a hold out: the hold takes several frames', () => {
    const { l, posted } = lines();
    l.left(held(2, 'Machete'));
    l.frame(HOLD * 10);                                  // a hitch between the room's `left` and its `joined`
    expect(posted).toEqual([]);
    l.joined(seat(2, 'Machete'), ON);
    expect(posted).toEqual([]);
  });
});

describe('JOIN-LEAVE-LINE: only a join into a match that has begun', () => {
  it('a join before the match starts posts nothing: he was in the game when it began', () => {
    const { l, posted, run } = lines();
    l.joined(seat(2, 'Machete'), WAITING);
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a leave before the match starts still posts', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    run(HOLD * 2);
    expect(posted).toEqual(['Machete has left the game.']);
  });

  it('a team switch before the match starts posts nothing, as during one', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(2, 'Machete'), WAITING);
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('another player on a leaver\'s id before the match starts: the leave posts, the join does not', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(2, 'Vandal'), WAITING);
    run(HOLD * 4);
    expect(posted).toEqual(['Machete has left the game.']);
  });
});

describe('JOIN-LEAVE-LINE: a seat moved is no join and no leave', () => {
  it('SWITCH TEAMS: `left` then `joined` for the same seat posts nothing, then or later', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(2, 'Machete'), ON);
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a trade and "Alternate teams": every `left` first, then every `joined` -- nothing', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete')); l.left(held(3, 'Wardog')); l.left(held(4, 'Sabre'));
    run(FRAME * 3);                                      // a few frames between the two runs of messages
    l.joined(seat(2, 'Machete'), ON); l.joined(seat(3, 'Wardog'), ON); l.joined(seat(4, 'Sabre'), ON);
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('another player on the leaver\'s id inside the hold is a leave and a join, in that order', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(2, 'Vandal'), ON);                         // the room hands a freed id to the next seat
    expect(posted).toEqual(['Machete has left the game.', 'Vandal has joined the game.']);
    run(HOLD * 4);
    expect(posted).toHaveLength(2);
  });

  it('a seat that left and came back after the hold is a leave, then a join', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    run(HOLD * 2);
    l.joined(seat(2, 'Machete'), ON);
    expect(posted).toEqual(['Machete has left the game.', 'Machete has joined the game.']);
  });
});

describe('JOIN-LEAVE-LINE: who gets no line', () => {
  it('a CPU player: neither its join nor its leave', () => {
    const { l, posted, run } = lines();
    l.joined(seat(5, 'JESTER', { bot: true }), ON);
    l.left(held(5, 'JESTER', { bot: true }));
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a CPU player seated on a leaver\'s id inside the hold: the leaver\'s line still posts, the CPU\'s never', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(2, 'Machete', { bot: true }), ON);         // even under the leaver's name
    expect(posted).toEqual(['Machete has left the game.']);
    run(HOLD * 4);
    expect(posted).toHaveLength(1);
  });

  it('the page\'s own seat', () => {
    const { l, posted, run } = lines();
    l.joined(seat(1, 'Tester', { self: true }), ON);
    l.left(held(1, 'Tester', { self: true }));
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a `left` for a seat the page does not hold (a watcher\'s leave, the second `left` of a demotion)', () => {
    const { l, posted, run } = lines();
    l.left(seat(7, 'Watcher'));
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a `left` whose name the page never had', () => {
    const { l, posted, run } = lines();
    l.left(held(7, ''));
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a `joined` for a seat the page already holds under that name', () => {
    const { l, posted } = lines();
    l.joined(held(2, 'Machete'), ON);
    expect(posted).toEqual([]);
  });

  it('a new welcome drops the held leaves: its roster replaces the page\'s', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.clear();
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });
});

function memory(): { settings: Settings; data: Map<string, string> } {
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } };
  return { settings: new Settings(() => storage as unknown as Storage, { report: () => {} } as never), data };
}

// PRS-888 (product track, a browser adaptation): the lines are a This-browser setting (s2u.viewer.joinLeaveLine), ON by
// default -- the owner's ruling (tracker D7, 2026-11-24 08:13Z: "Yes, on by default"); the original posts no such line,
// so Off is the game's own behaviour and stays one press away (modelled on `../src/rangeReadout`).
describe('JOIN-LEAVE-LINE: a browser setting (s2u.viewer.joinLeaveLine), on by default (the owner, D7)', () => {
  it('the key is one of the page keys; Off / On, On by default', () => {
    expect(JOIN_LEAVE_LINE_KEY).toBe('s2u.viewer.joinLeaveLine');
    expect(PAGE_SETTING_KEYS).toContain(JOIN_LEAVE_LINE_KEY);
    expect(JOIN_LEAVE_LINE_VALUES).toEqual(['off', 'on']);
    expect(JOIN_LEAVE_LINE_VALUES.map((v) => JOIN_LEAVE_LINE_WORDS[v])).toEqual(['Off', 'On']);
    expect(JOIN_LEAVE_LINE_DEFAULT_ADAPTATION).toBe('on');
  });

  it('reads On unset or unknown, and what was saved', () => {
    const { settings, data } = memory();
    expect(readJoinLeaveLine(settings)).toBe('on');
    data.set(JOIN_LEAVE_LINE_KEY, 'bogus');
    expect(readJoinLeaveLine(settings)).toBe('on');
    saveJoinLeaveLine('off', settings);
    expect(data.get(JOIN_LEAVE_LINE_KEY)).toBe('off');
    expect(readJoinLeaveLine(settings)).toBe('off');
  });

  it('is labelled a browser adaptation, on by the owner ruling though the original posts no such line', () => {
    const doc = readFileSync(resolve(import.meta.dirname, '../src/joinLeaveLine.ts'), 'utf8');
    expect(doc).toMatch(/BROWSER ADAPTATION/);
    expect(doc).toContain('MATCH_ABORT_OTHERS_READING');
    expect(doc).toMatch(/ON by default/);
    expect(doc).toMatch(/D7/);
  });

  it('both pages read it at the mount into the net page\'s deps', () => {
    for (const f of ['main.ts', 'matchMount.ts']) {
      const text = readFileSync(resolve(import.meta.dirname, '../src', f), 'utf8');
      expect(text, f).toContain("joinLeaveLines: readJoinLeaveLine() === 'on',");
    }
  });
});

/**
 * RECONNECT (Mike's playtest, 2026-11-28: "joined" and "left" lines for a player whose connection dropped and came back
 * within seconds). A reconnect the room does not resume -- a seat dead or a ghost at its drop, a guest's, or back after
 * the body's 20 s -- is its takeover: the same player seated afresh under the new connection's id (match `src/room.ts`
 * `takeOver` -> `Lobby.rekey`), told to the others as `left` of the old id, then `joined` of the new one carrying
 * `from`, the old id -- the room's own word that it is a takeover (a browser adaptation, additive). The name is no proof
 * (the review of #967): a takeover may come back under a new name (`Lobby.renameIfFree`), and another player may join
 * under a freed name on another id inside the hold.
 */
describe('JOIN-LEAVE-LINE: a reconnect seated afresh under a new id is no leave and no join', () => {
  it('the room\'s takeover: `left` of the old id, then `joined` of a new id `from` it, the same name -- nothing, then or later', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(7, 'Machete', { from: 2 }), ON);             // `Lobby.rekey`: the id the new connection was given
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a takeover under a NEW name (`Lobby.renameIfFree`) posts nothing either: the room said `from`', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(7, 'Sabre', { from: 2 }), ON);
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('before the match too: the takeover\'s leave is not posted', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(7, 'Machete', { from: 2 }), WAITING);
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a takeover whose leave already posted (or was never held) posts no join', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    run(HOLD * 2);
    l.joined(seat(7, 'Machete', { from: 2 }), ON);
    l.joined(seat(8, 'Wardog', { from: 3 }), ON);              // no leave held for 3
    run(HOLD * 4);
    expect(posted).toEqual(['Machete has left the game.']);
  });

  it('a takeover closes the held leave of its own `from` only: another held leave still posts', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete')); l.left(held(3, 'Wardog'));
    l.joined(seat(7, 'Machete', { from: 2 }), ON);
    run(HOLD * 2);
    expect(posted).toEqual(['Wardog has left the game.']);
  });

  it('ANOTHER player under the freed name on another id inside the hold (no `from`): his join at once, the leave after its hold', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(7, 'Machete'), ON);                          // a fresh join, the name free again
    expect(posted).toEqual(['Machete has joined the game.']);
    run(HOLD * 2);
    expect(posted).toEqual(['Machete has joined the game.', 'Machete has left the game.']);
  });

  it('an older room (it sends no `from`): a takeover reads as what it was told -- a join, and the leave after its hold', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(7, 'Machete'), WAITING);                     // before the match: the leave alone
    run(HOLD * 2);
    expect(posted).toEqual(['Machete has left the game.']);
  });

  it('another player under a new id inside the hold: the join at once, the leave once its hold has run', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(7, 'Vandal'), ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
    run(HOLD * 2);
    expect(posted).toEqual(['Vandal has joined the game.', 'Machete has left the game.']);
  });

  it('a CPU player under the leaver\'s name on a new id is no reconnect: the leave still posts', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    l.joined(seat(7, 'Machete', { bot: true }), ON);
    run(HOLD * 2);
    expect(posted).toEqual(['Machete has left the game.']);
  });

  it('back after the hold (a reload: a real leave, then a fresh join) is still a leave, then a join', () => {
    const { l, posted, run } = lines();
    l.left(held(2, 'Machete'));
    run(HOLD * 2);
    l.joined(seat(7, 'Machete'), ON);
    expect(posted).toEqual(['Machete has left the game.', 'Machete has joined the game.']);
  });
});

describe("JOIN-LINE-IN-GAME: a seat in the game's lobby, not loaded, is not in the game (the developer's report, 2026-12-08)", () => {
  const marked = (id: number, name: string): JoinLeaveSeat => seat(id, name, { awaitingLoad: true });

  it('a marked join posts nothing until a score lists the seat unmarked (its load); then its line, once', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.score([{ id: 5, awaitingLoad: true }], ON);
    run(HOLD * 4);
    expect(posted).toEqual([]);
    l.score([{ id: 5 }], ON);
    l.score([{ id: 5 }], ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
  });

  it('a marked join that leaves before its load: neither line', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.score([{ id: 5, awaitingLoad: true }], ON);
    l.left(held(5, 'Vandal'));
    run(HOLD * 4);
    l.score([], ON);
    expect(posted).toEqual([]);
  });

  it('a seat the welcome listed still marked (a score row alone): its leave posts nothing, its load no join', () => {
    const { l, posted, run } = lines();
    l.score([{ id: 5, awaitingLoad: true }, { id: 6, awaitingLoad: true }, { id: 7 }], ON);
    l.left(held(5, 'Vandal'));
    run(HOLD * 4);
    l.score([{ id: 6 }, { id: 7 }], ON);
    expect(posted).toEqual([]);
    l.left(held(6, 'Sabre'));                                         // loaded since: in the game, his leave is named
    run(HOLD * 2);
    expect(posted).toEqual(['Sabre has left the game.']);
  });

  it('loaded once the match is over: no join line', () => {
    const { l, posted } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.score([{ id: 5 }], WAITING);
    l.score([{ id: 5 }], ON);
    expect(posted).toEqual([]);
  });

  it("an unmarked join (a watcher seated from the queue, already loaded; an older room) posts at once, as before", () => {
    const { l, posted } = lines();
    l.joined(seat(5, 'Vandal'), ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
  });

  it("a takeover (`from`) of a seat not in the game keeps it not in the game under the new id: the line at its load", () => {
    const { l, posted } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.left(held(5, 'Vandal'));
    l.joined(marked(9, 'Vandal'), ON);
    expect(posted).toEqual([]);
    const t = lines();
    t.l.joined(marked(5, 'Vandal'), ON);
    t.l.joined(seat(9, 'Vandal', { from: 5 }), ON);
    t.l.score([{ id: 9 }], ON);
    expect(t.posted).toEqual(['Vandal has joined the game.']);
  });
});

/**
 * The review of #1057 (both readers, 2026-12-10; FIX BEFORE LANDING 1): a takeover while loading lost the join line for
 * good. The room's takeover is `left` of the old id, then `joined` of the new one carrying `from` (net `src/net/lobby.ts`
 * `Lobby.rekey`), and the `left` came first: it forgot the seat not in the game, so the `joined` `from` it had nothing to
 * hand on and the load posted no line. The PR's own case left the `left` out.
 */
describe("JOIN-LINE-IN-GAME: a takeover while loading, as the room sends it (`left` of the old id first)", () => {
  const marked = (id: number, name: string, over: Partial<JoinLeaveSeat> = {}): JoinLeaveSeat => seat(id, name, { awaitingLoad: true, ...over });

  it('`left` of the old id, then `joined` `from` it: the seat is still not in the game under the new id -- the line at its load, once', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.left(held(5, 'Vandal'));
    l.joined(marked(9, 'Vandal', { from: 5, seated: false }), ON);
    run(HOLD * 4);
    expect(posted).toEqual([]);
    l.score([{ id: 9, awaitingLoad: true }], ON);
    expect(posted).toEqual([]);
    l.score([{ id: 9 }], ON);
    l.score([{ id: 9 }], ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
  });

  it('the takeover\'s `joined` unmarked (an older room\'s): the seat handed on all the same, its line at the load', () => {
    const { l, posted } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.left(held(5, 'Vandal'));
    l.joined(seat(9, 'Vandal', { from: 5 }), ON);
    expect(posted).toEqual([]);
    l.score([{ id: 9 }], ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
  });

  it('a seat not in the game that leaves and is not taken over inside the hold: neither line, and a later `from` it hands on nothing', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.left(held(5, 'Vandal'));
    run(HOLD * 4);
    l.joined(seat(9, 'Vandal', { from: 5 }), ON);
    l.score([{ id: 9 }], ON);
    run(HOLD * 4);
    expect(posted).toEqual([]);
  });

  it('a new welcome drops a seat not in the game that has left: a `from` it after the welcome hands on nothing', () => {
    const { l, posted } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.left(held(5, 'Vandal'));
    l.clear();
    l.joined(seat(9, 'Vandal', { from: 5 }), ON);
    l.score([{ id: 9 }], ON);
    expect(posted).toEqual([]);
  });

  // The review of land-1057 (both readers, 2026-12-11; FIX BEFORE LANDING): the takeover may rename the seat (match
  // `src/room.ts` `takeOver` -> `Lobby.renameIfFree`), and its `joined` carries the member's name after it
  // (`broadcastChanges`): the line at the load is the incoming seat's name, not the old one.
  it('a takeover under a NEW name while loading: one line at the load, under the new name', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.left(held(5, 'Vandal'));
    l.joined(marked(9, 'Sabre', { from: 5 }), ON);
    run(HOLD * 4);
    expect(posted).toEqual([]);
    l.score([{ id: 9 }], ON);
    l.score([{ id: 9 }], ON);
    expect(posted).toEqual(['Sabre has joined the game.']);
  });

  it("a replay of it: the takeover under the new name, the roster's unmarked repeat of the new seat, then the load -- the line once, new name", () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.joined(held(5, 'Vandal'), ON);                                   // the roster record after the marked `joined`
    l.left(held(5, 'Vandal'));
    l.joined(marked(9, 'Sabre', { from: 5 }), ON);
    l.left(seat(5, 'Vandal'));                                         // the next roster record: the old id gone (not held)
    l.joined(held(9, 'Sabre'), ON);                                    // ... and the new seat, unmarked, held under its name
    run(HOLD * 4);
    expect(posted).toEqual([]);
    l.score([{ id: 9 }], ON);
    l.score([{ id: 9 }], ON);
    expect(posted).toEqual(['Sabre has joined the game.']);
  });
});

/**
 * The review of land-1057 (both readers, 2026-12-11; FIX BEFORE LANDING): a seat still waiting for its load may be renamed
 * (the room's `renamed`: a rename, or a takeover's `Lobby.renameIfFree`). The page tells the lines (`renamed`), so the
 * line at the load carries the name the seat has then. A rename posts nothing by itself.
 */
describe("JOIN-LINE-IN-GAME: a seat waiting for its load, renamed, is named at the load by its new name", () => {
  const marked = (id: number, name: string): JoinLeaveSeat => seat(id, name, { awaitingLoad: true });

  it('a `renamed` of a seat not in the game: nothing then, and its line at the load under the new name, once', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.renamed(5, 'Sabre');
    run(HOLD * 4);
    expect(posted).toEqual([]);
    l.score([{ id: 5 }], ON);
    l.score([{ id: 5 }], ON);
    expect(posted).toEqual(['Sabre has joined the game.']);
  });

  it('a `renamed` of a seat that is not waiting changes nothing: no line, no seat held for a load, a held leave as it was', () => {
    const { l, posted, run } = lines();
    l.joined(seat(2, 'Machete'), ON);                                  // in the game: named at once
    l.renamed(2, 'Wardog');
    l.renamed(6, 'Orion');                                             // a seat the lines never heard of
    l.score([{ id: 2 }, { id: 6 }], ON);
    run(HOLD * 4);
    expect(posted).toEqual(['Machete has joined the game.']);
    l.left(held(3, 'Kahuna'));
    l.renamed(3, 'Orion');
    run(HOLD * 2);
    expect(posted).toEqual(['Machete has joined the game.', 'Kahuna has left the game.']);
  });
});

/**
 * The review of #1057 (both readers, 2026-12-10; FIX BEFORE LANDING 2): a replay dropped the held join line. A recording
 * holds the room's marked `joined` and, after it, the roster record the room writes at the same change; the replay
 * client tells the page that roster again as `joined` (`../src/replay/replayClient` `rosterTo`), with no mark. The page
 * already holds the seat, under that name: the repeat is no load, and the line still waits for the score's.
 */
describe("JOIN-LINE-IN-GAME: a repeat of a seat not in the game, with no mark, is no load (a replay's roster record)", () => {
  const marked = (id: number, name: string): JoinLeaveSeat => seat(id, name, { awaitingLoad: true });

  it('the marked `joined`, then the same seat told again unmarked (held, the same name): the line at the load, once', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.joined(held(5, 'Vandal'), ON);
    run(HOLD * 4);
    l.score([{ id: 5, awaitingLoad: true }], ON);
    expect(posted).toEqual([]);
    l.score([{ id: 5 }], ON);
    l.score([{ id: 5 }], ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
  });

  it('a seat moved while not in the game (`left`, then `joined` again with the mark) still waits for the load', () => {
    const { l, posted, run } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.left(held(5, 'Vandal'));
    l.joined(marked(5, 'Vandal'), ON);
    l.joined(held(5, 'Vandal'), ON);                                   // the replay's roster record, after the move
    run(HOLD * 4);
    expect(posted).toEqual([]);
    l.score([{ id: 5 }], ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
  });

  it('a seat the page did not hold (not seated, or another name) told unmarked is a join, as before', () => {
    const { l, posted } = lines();
    l.joined(marked(5, 'Vandal'), ON);
    l.joined(seat(5, 'Vandal'), ON);                                   // not held: the room's own unmarked join
    expect(posted).toEqual(['Vandal has joined the game.']);
    l.score([{ id: 5 }], ON);
    expect(posted).toEqual(['Vandal has joined the game.']);
  });
});
