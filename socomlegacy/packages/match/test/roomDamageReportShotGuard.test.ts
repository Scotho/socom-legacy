import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '../../viewer/src/sim';
import { BONES_ABSENT, fight, SHOTGUN_KIT, type Fight } from './helpers/shotFights';

/**
 * LATER 1915's GUARD (the main controller's condition for the damage board's shot count; PRODUCT TRACK, part of
 * `DAMAGE_REPORT_ADAPTATION` -- a browser adaptation with no original): the board's `hits` counting trigger shots
 * (the owner's R239, R240) changes NO game rule and NO damage value. Representative fights, played through the room's
 * own paths (`fireAt` -> `bulletHit` / `volleyHit`, `directHit`, `blast` -> `blastPlayers`), pin BYTE-EQUAL (their JSON
 * text) what the game did: every player's health and armour after, every `kill` event (its credit: killer, weapon,
 * cause -- a head shot's is its own cause -- and the rest), the last `score` event, and each round-book entry's health
 * total (victim, attacker, health; its `hits` is what the change is for, so it is not pinned here).
 *
 * The expected texts were captured at the base, agent/next 35c87c14c4, before the change, and the change keeps them
 * green: a pin, not a test of the new behaviour (`roomDamageReportShotHits.test.ts`). The rifle round through a limb and
 * the trunk needs the bone boxes (BONE-BOXES), read from the committed fixtures' MP2 skeletons (`test-fixtures/RUN`).
 */

type V3 = [number, number, number];

/** What one fight pinned: the players' health and armour, the kills, the last score and the book's health totals. */
function pin(s: Fight): string {
  const ids = s.c.map((_, i) => i + 1);
  const bodies = ids.map((id) => { const h = s.room.player(id)!.health; return { id, hp: [...h.hp], armour: [...h.armour] }; });
  const kills = s.c[0]!.of('kill');
  const scores = s.c[0]!.of('score');
  const books: [number, number, number][] = [];
  for (const [victim, by] of s.book()) for (const [attacker, t] of by) books.push([victim, attacker, t.health]);
  books.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return JSON.stringify({ bodies, kills, score: scores[scores.length - 1] ?? null, books });
}

/** A rifle round through the near arm and then the trunk (LARM, BODY: two applications of one round). */
function limbTrunk(): Fight {
  const s = fight([[0, 0, 0], [200, 0, 0]], undefined, undefined, { bones: true });
  s.turn(2, 90);
  const at: V3 = [200, 13, 0];
  s.face(1, at); s.shoot(1, at);
  return s;
}
/** One pull of the synthetic shotgun: four rays at the one command, the shell's pellets on one victim. */
function shotgunPull(): Fight {
  const s = fight([[0, 0, 0], [100, 0, 0]], SHOTGUN_KIT);
  s.face(1, [100, 12, 0]); s.shoot(1, [100, 12, 0], 4);
  return s;
}
/** Three rifle rounds into one victim's leg, each its own fire event at the rifle's rate. */
function burst(): Fight {
  const s = fight([[0, 0, 0], [300, 0, 0]]);
  const at: V3 = [300, 3, 0];
  s.face(1, at);
  for (let i = 0; i < 3; i++) { s.shoot(1, at); s.drive(1, 0.5); }
  return s;
}
/** A LAW HEAT's direct impact on a body past its arming distance, and its own blast on the same body. */
function rocketImpactAndBlast(): Fight {
  const s = fight([[300, 0, 0], [0, 0, 0]]);
  s.raise(2);
  const at = s.feet(1);
  s.rocket(2, [at[0], at[1] + 10, at[2]]);
  s.run(3);
  return s;
}
/** An M67 dropped between two enemies, its thrower gone out of its reach: one explosion over two victims. */
function blastTwo(): Fight {
  const s = fight([[0, 0, 0], [40, 0, 0], [0, 0, 600], [-600, 0, 0], [0, 0, 40]]);
  s.drive(1, 0.2); s.drop(1);
  s.room.player(1)!.sim.walker.place(-600, 20, 300);
  s.run(3.3);
  return s;
}

/** The texts captured at the base, agent/next 35c87c14c4 (before LATER 1915's change). */
const BASE: Record<string, string> = {
  limbTrunk:
    "{\"bodies\":[{\"id\":1,\"hp\":[8,30,30,50,30,30],\"armour\":[0,25,25,25,25,25]},{\"id\":2,\"hp\":[8,18.9,11.5,31.5,18.9,18.9],\"armour\":[0,25,20.625,20.625,25,25]}],\"kills\":[],\"score\":{\"type\":\"score\",\"rows\":[{\"id\":1,\"name\":\"P1\",\"team\":\"terrorist\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0},{\"id\":2,\"name\":\"P2\",\"team\":\"seal\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0}],\"timeLeft\":1199.9833333333333,\"spectators\":[],\"wins\":{\"seal\":0,\"terrorist\":0},\"teamScore\":{\"seal\":0,\"terrorist\":0}},\"books\":[[2,1,36.23711340206185]]}",
  shotgunPull:
    "{\"bodies\":[{\"id\":1,\"hp\":[8,30,30,50,30,30],\"armour\":[0,25,25,25,25,25]},{\"id\":2,\"hp\":[3.0999999999999996,30,30,50,30,30],\"armour\":[0,25,23.775,24.3875,24.3875,25]}],\"kills\":[],\"score\":{\"type\":\"score\",\"rows\":[{\"id\":1,\"name\":\"P1\",\"team\":\"terrorist\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0},{\"id\":2,\"name\":\"P2\",\"team\":\"seal\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0}],\"timeLeft\":1199.9833333333333,\"spectators\":[],\"wins\":{\"seal\":0,\"terrorist\":0},\"teamScore\":{\"seal\":0,\"terrorist\":0}},\"books\":[[2,1,7.5773195876288595]]}",
  burst:
    "{\"bodies\":[{\"id\":1,\"hp\":[8,30,30,50,30,30],\"armour\":[0,25,25,25,25,25]},{\"id\":2,\"hp\":[8,23.52,23.52,39.2,0,23.52],\"armour\":[0,25,25,25,17.015625,25]}],\"kills\":[],\"score\":{\"type\":\"score\",\"rows\":[{\"id\":1,\"name\":\"P1\",\"team\":\"terrorist\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0},{\"id\":2,\"name\":\"P2\",\"team\":\"seal\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0}],\"timeLeft\":1199.9833333333333,\"spectators\":[],\"wins\":{\"seal\":0,\"terrorist\":0},\"teamScore\":{\"seal\":0,\"terrorist\":0}},\"books\":[[2,1,31.05154639175258]]}",
  rocketImpactAndBlast:
    "{\"bodies\":[{\"id\":1,\"hp\":[0,0,0,0,0,0],\"armour\":[0,25,25,14.0625,25,25]},{\"id\":2,\"hp\":[8,30,30,50,30,30],\"armour\":[0,25,25,25,25,25]}],\"kills\":[{\"type\":\"kill\",\"killer\":2,\"victim\":1,\"weapon\":\"LAW HEAT\",\"how\":\"weapon\",\"clip\":null,\"cause\":4,\"voiced\":true}],\"score\":{\"type\":\"score\",\"rows\":[{\"id\":1,\"name\":\"P1\",\"team\":\"terrorist\",\"kills\":0,\"deaths\":1,\"score\":0,\"alive\":false,\"ping\":0,\"roundKills\":0,\"roundDeaths\":1,\"roundScore\":0},{\"id\":2,\"name\":\"P2\",\"team\":\"seal\",\"kills\":1,\"deaths\":0,\"score\":2,\"alive\":true,\"ping\":0,\"roundKills\":1,\"roundDeaths\":0,\"roundScore\":2}],\"timeLeft\":1197.3,\"spectators\":[],\"wins\":{\"seal\":0,\"terrorist\":0},\"teamScore\":{\"seal\":0,\"terrorist\":0}},\"books\":[[1,2,100]]}",
  blastTwo:
    "{\"bodies\":[{\"id\":1,\"hp\":[8,30,30,50,30,30],\"armour\":[0,25,25,25,25,25]},{\"id\":2,\"hp\":[8,4.8,0,8,0,4.8],\"armour\":[0,25,21.25,25,21.25,25]},{\"id\":3,\"hp\":[8,30,30,50,30,30],\"armour\":[0,25,25,25,25,25]},{\"id\":4,\"hp\":[8,30,30,50,30,30],\"armour\":[0,25,25,25,25,25]},{\"id\":5,\"hp\":[0,30,30,50,30,0],\"armour\":[0,25,25,25,25,21.25]}],\"kills\":[{\"type\":\"kill\",\"killer\":1,\"victim\":5,\"weapon\":\"M67\",\"how\":\"weapon\",\"clip\":null,\"cause\":4,\"voiced\":true}],\"score\":{\"type\":\"score\",\"rows\":[{\"id\":1,\"name\":\"P1\",\"team\":\"terrorist\",\"kills\":1,\"deaths\":0,\"score\":2,\"alive\":true,\"ping\":0,\"roundKills\":1,\"roundDeaths\":0,\"roundScore\":2},{\"id\":2,\"name\":\"P2\",\"team\":\"seal\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0},{\"id\":3,\"name\":\"P3\",\"team\":\"seal\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0},{\"id\":4,\"name\":\"P4\",\"team\":\"terrorist\",\"kills\":0,\"deaths\":0,\"score\":0,\"alive\":true,\"ping\":0,\"roundKills\":0,\"roundDeaths\":0,\"roundScore\":0},{\"id\":5,\"name\":\"P5\",\"team\":\"seal\",\"kills\":0,\"deaths\":1,\"score\":0,\"alive\":false,\"ping\":0,\"roundKills\":0,\"roundDeaths\":1,\"roundScore\":0}],\"timeLeft\":1196.2666666666667,\"spectators\":[],\"wins\":{\"seal\":0,\"terrorist\":0},\"teamScore\":{\"seal\":0,\"terrorist\":0}},\"books\":[[2,1,78.55670103092784],[5,1,100]]}",
};

const FIGHTS: [string, () => Fight][] = [
  ['limbTrunk', limbTrunk], ['shotgunPull', shotgunPull], ['burst', burst], ['rocketImpactAndBlast', rocketImpactAndBlast], ['blastTwo', blastTwo],
];

describe('LATER 1915 THE GUARD: counting shots changes no game rule or damage value (pinned at the base)', () => {
  it('each fight played as described (the applied combat reports the room sent its attacker)', () => {
    const parts = (s: Fight, request?: string) => s.applied(s.c[0]!, request).map((e) => e.part);
    if (!BONES_ABSENT) expect(parts(limbTrunk(), 'fire')).toEqual([2, 3]);
    const pull = shotgunPull();
    expect(pull.applied(pull.c[0]!, 'fire')).toHaveLength(1);
    expect(pull.applied(pull.c[0]!, 'fire')[0]!.hitLocations!.length).toBeGreaterThan(1);
    const b3 = burst();
    expect(b3.applied(b3.c[0]!, 'fire')).toHaveLength(3);
    const r = rocketImpactAndBlast();
    expect(r.applied(r.c[1]!).map((e) => e.request)).toEqual(['impact', 'blast']);
    const two = blastTwo();
    expect(two.applied(two.c[0]!).map((e) => [e.request, e.target?.id])).toEqual([['blast', 2], ['blast', 5]]);
  }, 60_000);

  for (const [name, play] of FIGHTS) {
    it.skipIf(name === 'limbTrunk' && BONES_ABSENT)(`${name}: health, armour, kills, score and the book's health totals byte-equal to the base`, () => {
      const got = pin(play());
      if (!(name in BASE)) console.log(`BASE ${name}: ${JSON.stringify(got)}`);
      expect(got).toBe(BASE[name]);
    }, 60_000);
  }
});

export type { ServerEvent };
