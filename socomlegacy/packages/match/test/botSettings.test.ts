import { describe, expect, it } from 'vitest';
import { BotLobby } from '../src/botLobby';

const host = { requester: 1, host: 1, launched: false, countdown: null };

describe('authoritative per-team bot settings', () => {
  it('starts OFF and only accepts a host choice before launch', () => {
    const bots = new BotLobby();
    expect(bots.settings()).toEqual({ seal: 'off', terrorist: 'off' });
    expect(bots.request({ ...host, requester: 2 }, 'terrorist', 'fill')).toBe(false);
    expect(bots.request({ ...host, countdown: 11 }, 'terrorist', 'fill')).toBe(false);
    expect(bots.request({ ...host, launched: true }, 'terrorist', 'fill')).toBe(false);
    for (const setting of [-1, 0, 9, 1.5, '8', null, {}, Infinity]) expect(bots.request(host, 'seal', setting)).toBe(false);
    expect(bots.request(host, 'spectator', 3)).toBe(false);
    expect(bots.request(host, 'terrorist', 'fill')).toBe(true);
    expect(bots.settings()).toEqual({ seal: 'off', terrorist: 'fill' });
  });

  it('fills one human and fifteen bots, then yields places to human players', () => {
    const bots = new BotLobby();
    bots.request(host, 'seal', 'fill');
    bots.request(host, 'terrorist', 'fill');
    expect(bots.counts({ seal: 1, terrorist: 0 })).toEqual({ seal: 7, terrorist: 8 });
    expect(bots.counts({ seal: 8, terrorist: 7 })).toEqual({ seal: 0, terrorist: 1 });
    expect(bots.counts({ seal: 8, terrorist: 8 })).toEqual({ seal: 0, terrorist: 0 });
  });

  it('keeps a numbered target across a temporary lack of room and allows uneven sides', () => {
    const bots = new BotLobby();
    bots.request(host, 'seal', 3);
    bots.request(host, 'terrorist', 8);
    expect(bots.counts({ seal: 7, terrorist: 0 })).toEqual({ seal: 1, terrorist: 8 });
    expect(bots.counts({ seal: 1, terrorist: 0 })).toEqual({ seal: 3, terrorist: 8 });
    bots.request(host, 'seal', 'off');
    expect(bots.counts({ seal: 1, terrorist: 0 })).toEqual({ seal: 0, terrorist: 8 });
  });

  it('respects a smaller configured room as well as each team limit', () => {
    const bots = new BotLobby(4);
    bots.request(host, 'seal', 'fill');
    bots.request(host, 'terrorist', 'fill');
    expect(bots.counts({ seal: 1, terrorist: 0 })).toEqual({ seal: 1, terrorist: 2 });
  });

  it('keeps a whole match unranked after bots leave and resets only at the next match', () => {
    const bots = new BotLobby();
    bots.request(host, 'terrorist', 'fill');
    bots.roundStarted(8);
    bots.roundStarted(0);
    expect(bots.unranked).toBe(true);
    bots.nextMatch();
    expect(bots.unranked).toBe(false);
    expect(bots.settings()).toEqual({ seal: 'off', terrorist: 'fill' });
  });

  it.each([
    ['seal', 'fill'], ['terrorist', 'fill'], ['seal', 1], ['terrorist', 1],
  ] as const)('keeps round one unranked with %s set to %s even when humans occupy every CPU place', (team, setting) => {
    const bots = new BotLobby();
    expect(bots.request(host, team, setting)).toBe(true);
    expect(bots.counts({ seal: 8, terrorist: 8 })).toEqual({ seal: 0, terrorist: 0 });
    expect(bots.unranked).toBe(false);                         // the setting alone does not start a match
    bots.roundStarted(0);
    expect(bots.unranked).toBe(true);                          // no ranked round may precede a later CPU refill
    const humans = { seal: 8, terrorist: 8 };
    humans[team]--;
    const refill = bots.counts(humans);
    expect(refill[team]).toBe(1);
    bots.roundStarted(refill.seal + refill.terrorist);
    expect(bots.unranked).toBe(true);
    bots.roundStarted(0);
    expect(bots.unranked).toBe(true);
  });

  it('allows an OFF/OFF match to count after a pre-launch choice is cancelled', () => {
    const bots = new BotLobby();
    bots.roundStarted(0);
    expect(bots.unranked).toBe(false);
    bots.nextMatch();
    bots.request(host, 'seal', 'fill');
    bots.request(host, 'seal', 'off');
    bots.roundStarted(0);
    expect(bots.unranked).toBe(false);
  });

  it('re-evaluates retained choices at the next match and permits ranking only after both are OFF', () => {
    const bots = new BotLobby();
    bots.request(host, 'terrorist', 'fill');
    bots.roundStarted(1);
    bots.nextMatch();
    expect(bots.unranked).toBe(false);
    bots.roundStarted(0);
    expect(bots.unranked).toBe(true);
    bots.nextMatch();
    bots.request(host, 'terrorist', 'off');
    bots.roundStarted(0);
    expect(bots.unranked).toBe(false);
  });
});
