import { describe, expect, it } from 'vitest';
import { GAME_PASSWORD_WINDOW_MS_PLACEHOLDER } from '../../packages/match/src/limits';
import { PASSWORD_TRIES_TEXT_ADAPTATION } from '../../packages/ui/src/screens/gameLobbyCommands';

/**
 * PW-TRIES-LINE: the page's line for central's password tries limiter names the wait, and the wait is the limiter's own
 * window (`limits.ts`), which the page's package does not import. A window changed there changes the line here.
 */
describe('PW-TRIES-LINE: the line\'s wait is the limiter\'s window', () => {
  it('names the window in whole minutes', () => {
    const minutes = GAME_PASSWORD_WINDOW_MS_PLACEHOLDER / 60_000;
    expect(Number.isInteger(minutes)).toBe(true);
    expect(PASSWORD_TRIES_TEXT_ADAPTATION).toContain(`Wait ${minutes} minutes`);
  });

  it('carries no colour or bright code the popup\'s text setter would read (#C, #B)', () => {
    expect(PASSWORD_TRIES_TEXT_ADAPTATION).not.toMatch(/#[CB]/);
  });
});
