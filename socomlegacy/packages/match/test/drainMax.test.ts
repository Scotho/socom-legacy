import { describe, expect, it } from 'vitest';
import { DRAIN_MAX_MS_PLACEHOLDER, parseDrainMaxMs } from '../src/server';

/**
 * CHT drain cap (product track, an adaptation). Trusted hosts leave `DRAIN_MAX_MS` unset and keep
 * `DRAIN_MAX_MS_PLACEHOLDER` (21 minutes). A community panel whose stop wait is 10 minutes sets a shorter cap.
 * At the cap the drain ends `bound`: results already queued are flushed, the unfinished round is not scored
 * and not dead-lettered, and the game closes `drain`.
 */

describe('DRAIN_MAX_MS', () => {
  it('defaults to the 21-minute placeholder and accepts 540000', () => {
    expect(DRAIN_MAX_MS_PLACEHOLDER).toBe(1_260_000);
    expect(parseDrainMaxMs(undefined)).toBe(1_260_000);
    expect(parseDrainMaxMs('')).toBe(1_260_000);
    expect(parseDrainMaxMs('540000')).toBe(540_000);
    expect(parseDrainMaxMs(String(DRAIN_MAX_MS_PLACEHOLDER))).toBe(1_260_000);
  });

  it('refuses zero, a fraction, a word, and a cap past the placeholder', () => {
    for (const bad of ['0', '-1', '1.5', '9m', '1260001']) {
      const got = parseDrainMaxMs(bad);
      expect(got, bad).toMatchObject({ error: expect.stringMatching(/DRAIN_MAX_MS/) });
    }
  });
});
