import { describe, expect, it } from 'vitest';
import { emptyLayout, type Layout } from '../../src/forge/layout';
import { floorGround } from '../../src/forge/ground';
import { checkMap } from '../../src/forge/validate';

/**
 * Check map on a Demolition layout (a browser adaptation, FG.R2): the bomb start and one site for each planting team
 * (`../../src/forge/objectives` `bombReady`, what Play needs to run the layout's bomb), each one missing said.
 */
const site = (team: 0 | 1) => ({ team, at: [0, 0, 0] as [number, number, number], yaw: 0, range: 15, elevation: 15 });
const layoutWith = (objectives: Layout['objectives']): Layout => ({ ...emptyLayout({ kind: 'blank', library: 'floor' }), objectives });
const bombIssues = (l: Layout) => checkMap(l, floorGround(2000), []).issues.filter((i) => i.kind === 'bomb-missing').map((i) => i.text);

describe('checkMap: the Demolition bomb', () => {
  it('names each of the start and the two sites missing', () => {
    expect(bombIssues(layoutWith({ gameType: 2 }))).toEqual([
      'Demolition has no bomb start: place one with the Bomb tool.',
      'Demolition has no SEAL site: place one with the Site SEAL tool.',
      'Demolition has no Terrorist site: place one with the Site Terrorist tool.',
    ]);
    expect(bombIssues(layoutWith({ gameType: 2, bomb: { start: [1, 0, 1], sites: [site(1)] } }))).toEqual([
      'Demolition has no SEAL site: place one with the Site SEAL tool.',
    ]);
  });

  it('a whole bomb, or another game type, is no issue', () => {
    expect(bombIssues(layoutWith({ gameType: 2, bomb: { start: [1, 0, 1], sites: [site(0), site(1)] } }))).toEqual([]);
    expect(bombIssues(layoutWith({ gameType: 5 }))).toEqual([]);
    expect(bombIssues(layoutWith(undefined))).toEqual([]);
  });
});

// FN-5 (a browser adaptation, FG.R2; FG-51 as kept, FN.R4): a Demolition layout with no bomb start of its own, on a base
// that plays its own bomb (`baseBomb`, the page's `../../src/forge/objectives` `usesBaseBomb`), is no problem -- a note
// says the map's own bomb and plant sites are used, and the placed sites not.
describe("checkMap: Demolition on the base map's bomb", () => {
  const base = { hostages: 0, zones: 0, bomb: { start: true, seal: true, terrorist: true }, baseBomb: true };
  const LINE = "No bomb start placed: the map's own bomb and plant sites are used.";
  it('says so in a note, the placed sites named unused, and no bomb issue', () => {
    const placed = checkMap(layoutWith({ gameType: 2, bomb: { sites: [site(0), site(1)] } }), floorGround(2000), [], undefined, undefined, base);
    expect(placed.notes).toContain(`${LINE} The plant sites placed here are not used.`);
    expect(placed.issues.filter((i) => i.kind === 'bomb-missing')).toEqual([]);
    const none = checkMap(layoutWith({ gameType: 2 }), floorGround(2000), [], undefined, undefined, base);
    expect(none.notes).toContain(LINE);
  });
  it('CONTROL: no note where the layout plays its own bomb, or the base does not play it', () => {
    const own = checkMap(layoutWith({ gameType: 2, bomb: { start: [1, 0, 1], sites: [site(0), site(1)] } }), floorGround(2000), [], undefined, undefined, { ...base, baseBomb: false });
    expect(own.notes.some((n) => n.includes('No bomb start placed'))).toBe(false);
    const notBase = checkMap(layoutWith({ gameType: 2 }), floorGround(2000), [], undefined, undefined, (({ baseBomb: _b, ...rest }) => rest)(base));
    expect(notBase.notes.some((n) => n.includes('No bomb start placed'))).toBe(false);
  });
});

/**
 * Row 46 of the Forge review of 2026-12-22 (a browser adaptation, FG.R2; product track, the editor's own Map check): the
 * check had rules for Demolition, Escort and Extraction and none for Breach, so a Breach layout on a base with no bomb of
 * its own, with spawns only, read "No problems" -- and Play then ran the base's own mode with no card. Breach plays on a
 * bomb start and the SEALs' site: the layout's own pair (`../../src/forge/objectives` `breachReady`) or the base's own
 * pair, never the base's start with a placed site (Play does not take that, `forgeTypeUnplayable`).
 */
describe('checkMap: the Breach bomb (row 46)', () => {
  const START = 'Breach has no bomb start: place one with the Bomb tool.';
  const SEAL = 'Breach has no SEAL site: place one with the Site SEAL tool.';
  const onBase = (l: Layout, bomb: { start: boolean; seal: boolean; terrorist: boolean }) =>
    checkMap(l, floorGround(2000), [], undefined, undefined, { hostages: 0, zones: 0, bomb }).issues.filter((i) => i.kind === 'bomb-missing').map((i) => i.text);

  it('a blank floor with nothing placed: the start and the SEAL site are each named missing', () => {
    expect(bombIssues(layoutWith({ gameType: 1 }))).toEqual([START, SEAL]);
  });

  it('a placed pair, or a base with its own pair, is no issue; the Terrorists\' site plays no part', () => {
    expect(bombIssues(layoutWith({ gameType: 1, bomb: { start: [1, 0, 1], sites: [site(0)] } }))).toEqual([]);
    expect(onBase(layoutWith({ gameType: 1 }), { start: true, seal: true, terrorist: false })).toEqual([]);
    expect(bombIssues(layoutWith({ gameType: 1, bomb: { start: [1, 0, 1], sites: [site(1)] } }))).toEqual([SEAL]);
  });

  it('one of the pair placed: the other is named', () => {
    expect(bombIssues(layoutWith({ gameType: 1, bomb: { start: [1, 0, 1], sites: [] } }))).toEqual([SEAL]);
    expect(bombIssues(layoutWith({ gameType: 1, bomb: { sites: [site(0)] } }))).toEqual([START]);
  });

  it('the base\'s start with a placed site is not a pair (Play does not take it): the start is named', () => {
    expect(onBase(layoutWith({ gameType: 1, bomb: { sites: [site(0)] } }), { start: true, seal: false, terrorist: false })).toEqual([START]);
    expect(onBase(layoutWith({ gameType: 1 }), { start: true, seal: false, terrorist: true })).toEqual([START, SEAL]);
  });

  it('CONTROL: no Breach line for another game type', () => {
    expect(bombIssues(layoutWith({ gameType: 5 })).filter((t) => t.startsWith('Breach'))).toEqual([]);
    expect(bombIssues(layoutWith({ gameType: 2 })).filter((t) => t.startsWith('Breach'))).toEqual([]);
  });
});

/**
 * Row 47 of the Forge review of 2026-12-22 (a browser adaptation, FG.R2; the editor's own Map check): on a map base
 * with no bomb of its own the page still passes a bomb record, every part false, and the check read that record in
 * place of the layout's placed sites -- so with both plant sites placed and the bomb start not yet, it listed three
 * problems, two of them saying the placed sites were missing. The base's parts count only where the base has a start.
 */
describe('checkMap: Demolition sites placed on a base with no bomb of its own (row 47)', () => {
  const none = { hostages: 0, zones: 0, bomb: { start: false, seal: false, terrorist: false } };
  const issuesOn = (l: Layout, base: typeof none) => checkMap(l, floorGround(2000), [], undefined, undefined, base).issues.filter((i) => i.kind === 'bomb-missing').map((i) => i.text);

  it('both sites placed, the start not yet: the start alone is named', () => {
    expect(issuesOn(layoutWith({ gameType: 2, bomb: { sites: [site(0), site(1)] } }), none)).toEqual(['Demolition has no bomb start: place one with the Bomb tool.']);
  });

  it('one site placed: the start and the other site are named, never the placed one', () => {
    expect(issuesOn(layoutWith({ gameType: 2, bomb: { sites: [site(0)] } }), none)).toEqual([
      'Demolition has no bomb start: place one with the Bomb tool.',
      'Demolition has no Terrorist site: place one with the Site Terrorist tool.',
    ]);
  });

  it('CONTROL: a base with its own start still counts its own sites where the layout places no start', () => {
    const base = { hostages: 0, zones: 0, bomb: { start: true, seal: true, terrorist: false } };
    expect(issuesOn(layoutWith({ gameType: 2, bomb: { sites: [site(1)] } }), base)).toEqual(['Demolition has no Terrorist site: place one with the Site Terrorist tool.']);
    expect(issuesOn(layoutWith({ gameType: 2 }), { hostages: 0, zones: 0, bomb: { start: true, seal: true, terrorist: true } })).toEqual([]);
  });
});
