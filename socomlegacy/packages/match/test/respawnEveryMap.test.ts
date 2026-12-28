import { describe, expect, it } from 'vitest';
import { MAP_TABLE } from '@s2u/archive/mapNames';
import { authoredRules, playedRules } from '../../viewer/src/net/rules';

/** What `playedRules` answered before OT.R282, by type and stem (OT.R137): respawn on SUPPRESSION, a type not read, and Desert Glory. */
const before = (type: number, stem: string) => (type === 5 || type === 0 || (type === 4 && stem === 'MP6') ? 'respawn' : 'classic');

describe('OT.R282: the rules a room plays', () => {
  it.each(MAP_TABLE)('$stem (type $type): respawn stays respawn, classic stays classic', ({ stem, type }) => {
    expect(playedRules('respawn', type, stem)).toBe('respawn');
    expect(playedRules('classic', type, stem)).toBe('classic');
  });

  it('a Forge room\'s rules are what they were for every layout type on every map, and the room keeps them', () => {
    for (const { stem } of MAP_TABLE) for (const type of [undefined, 0, 1, 2, 3, 4, 5]) {
      const rules = authoredRules('respawn', type, stem);
      expect(rules, `${stem} type ${type}`).toBe(before(type ?? 0, stem));
      expect(playedRules(rules, type, stem)).toBe(rules);
      expect(authoredRules('classic', type, stem)).toBe('classic');
    }
  });
});
