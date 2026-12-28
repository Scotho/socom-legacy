import { describe, expect, it } from 'vitest';
import { PreMatch, READY_GATE_MS_READING } from '../src/gameLobby';

/** Authored bot extension: bots occupy team places, while readiness belongs to the humans. */
describe('bots in an ordinary game lobby', () => {
  it('shows ready bot seats without letting them launch over an unready human', () => {
    const lobby = new PreMatch(1);
    lobby.seat(1, 'Player', 'seal', 0);
    expect(lobby.setBots([{ id: 100, name: 'Viper', team: 'terrorist' }], 0)).toBeNull();
    expect(lobby.view(0).seats).toContainEqual({ accountId: -100, name: 'Viper', team: 'terrorist', ready: true, host: false, readyIn: 0, bot: true });
    expect(lobby.view(0).countdown).toBeNull();
    expect(lobby.ready(1, READY_GATE_MS_READING)).toEqual({ ok: true, action: { kind: 'launch' } });
  });

  it('many ready bots do not turn one of two humans into an eighty-percent countdown', () => {
    const lobby = new PreMatch(1);
    lobby.seat(1, 'Host', 'seal', 0);
    lobby.seat(2, 'Guest', 'terrorist', 0);
    lobby.setBots(Array.from({ length: 14 }, (_, i) => ({ id: 100 + i, name: `CPU ${i + 1}`, team: i < 7 ? 'seal' as const : 'terrorist' as const })), 0);
    expect(lobby.ready(2, READY_GATE_MS_READING).action).toBeNull();
    expect(lobby.view(READY_GATE_MS_READING).countdown).toBeNull();
    expect(lobby.ready(1, READY_GATE_MS_READING).action).toEqual({ kind: 'launch' });
  });

  it('keeps bots ready when the same lobby returns for another game', () => {
    const lobby = new PreMatch(1);
    lobby.seat(1, 'Player', 'seal', 0);
    lobby.setBots([{ id: 100, name: 'Viper', team: 'terrorist' }], 0);
    lobby.markLaunched();
    lobby.matchReturned(100_000);
    const view = lobby.view(100_000);
    expect(view.seats.find((s) => s.bot)?.ready).toBe(true);
    expect(view.seats.find((s) => !s.bot)?.ready).toBe(false);
    expect(view.launched).toBe(false);
  });
});
