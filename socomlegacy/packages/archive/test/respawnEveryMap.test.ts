import { describe, expect, it } from 'vitest';
import { FIRST_RELEASE_MAPS, MAP_TABLE, MAP_VARIANTS } from '../src/mapNames';
import { authoredRespawnMap, ownerRespawnMap, ownerRespawnRoom, playedGameType, RESPAWN_EVERY_MAP_ADAPTATION } from '../src/respawnMaps';

/**
 * MISSION OT.R282 (the owner, 2026-12-23: "allow ALL maps as respawn matches, disabling VIPS/HOSTAGES/BOMBS throughout"):
 * the one rule, over the one map table -- every map and every version of it, none named by hand. An owner's divergence:
 * the original keeps respawn on SUPPRESSION alone (`FUN_002a7560` D:L149405-149431; `FUN_00274940` D:L121528-121530).
 */
const versions = MAP_TABLE.flatMap((m) => [undefined, ...MAP_VARIANTS.filter((v) => v.level === m.level).map((v) => v.variant)]
  .map((variant) => ({ ...m, variant })));

describe('OT.R282: every map may be played as a respawn match', () => {
  it('the table holds every map CREATE GAME lists, so none is left out below', () => {
    for (const n of FIRST_RELEASE_MAPS) expect(MAP_TABLE.some((m) => m.level === n), `MP${n}`).toBe(true);
    expect(versions.length).toBe(MAP_TABLE.length + MAP_VARIANTS.length);
  });

  it.each(versions)('$stem $variant (type $type) plays SUPPRESSION with respawn on, its own type with it off', ({ stem, type, variant }) => {
    expect(playedGameType('respawn', type, stem, variant)).toBe(5);
    expect(playedGameType('respawn', type, stem.toLowerCase(), variant)).toBe(5);
    expect(playedGameType('classic', type, stem, variant)).toBe(type);
    expect(ownerRespawnMap(stem, type, variant)).toBe(type !== 5);          // SUPPRESSION needs no exception: the original's own
  });

  it.each(versions)('$stem $variant: the page drops the mission\'s briefing in a respawn room, and only a mission\'s', ({ stem, type, variant }) => {
    expect(ownerRespawnRoom(`RUN/${stem}.ZDB`, 'respawn', variant, type)).toBe(type !== 5);
    expect(ownerRespawnRoom(stem, 'classic', variant, type)).toBe(false);
  });

  it('a map with no type read, no stem or a stem that is no multiplayer map is not the owner\'s', () => {
    expect(ownerRespawnMap('MP72', undefined)).toBe(false);
    expect(ownerRespawnMap('MP72', 0)).toBe(false);
    expect(ownerRespawnMap('MP72', 6)).toBe(false);
    expect(ownerRespawnMap('M63', 2)).toBe(false);
    expect(playedGameType('respawn', 2)).toBe(2);
    expect(ownerRespawnRoom('MP72', 'respawn')).toBe(false);
  });

  it('the switch, on; off, the rule before it: Desert Glory by day and the Christmas Crossroads alone', () => {
    expect({ ...RESPAWN_EVERY_MAP_ADAPTATION }).toEqual({ on: true });
    const table = RESPAWN_EVERY_MAP_ADAPTATION as { on: boolean };
    table.on = false;
    try {
      expect(versions.filter((v) => ownerRespawnMap(v.stem, v.type, v.variant)).map((v) => `${v.stem} ${v.variant ?? 'own'}`).sort())
        .toEqual(['MP6 own', 'MP72 xmas']);
    } finally { table.on = true; }
  });

  it('an authored (Forge) layout keeps the rule it had: Desert Glory\'s hostages alone give way, an author\'s bomb stays', () => {
    expect(authoredRespawnMap('MP6', 4)).toBe(true);
    for (const m of MAP_TABLE) if (m.level !== 6) expect(authoredRespawnMap(m.stem, m.type), m.stem).toBe(false);
    expect(authoredRespawnMap('MP6', 2)).toBe(false);
  });
});
