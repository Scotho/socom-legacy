import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '../src/net/protocol';
import { HOLD, page, roundOver, roundStart, waiting, welcome } from './helpers/joinLeaveLinePage';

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
