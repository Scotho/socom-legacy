import { describe, expect, it } from 'vitest';
import {
  CLAN_CLOSED_WATCH_READING, CLAN_SIDE_MEMBERSHIP_READING, CLAN_SWAP_FLAG_PER_GAME_READING, CLAN_SWITCH_CLOSED_READING,
  clanAffiliation, clanSide, gameClanId, hostClanSide, switchTeamsOk,
} from '../src/gameLobby';

/**
 * CLAN-JOIN (web sprint 19; research 308 §4.2, §9 item 1): the host's side rule for a clan game, server-side, as one pure
 * function over the game's GenericField3 and the joiner's standing clan. The original's host (`FUN_002bc620`, the join
 * request's handler) reads the game's affiliation (`FUN_002e99e0`) and its clan id (`FUN_002e9b30`: non-zero) and the
 * request's mask 2 ("a member", D:L161258); affiliation 1 the members TERRORISTS and the rest SEALS, 2 the reverse,
 * 3 members only (an outsider refused, reason 4 "Closed clan game"), 4 the members SEALS while the swap flag is 0
 * (D:L161256-161300). The host itself: TERRORISTS in affiliation 1, else SEALS (`FUN_002c5450` D:L166240-166258).
 * Clan ids invented.
 */

const CLAN = 12;
/** `FUN_002e99f0` (D:L188256-188282): 0 for affiliation 0, else the clan id | 0xA..0xD0000000 (int32, as the wire holds it). */
const gf3 = (affiliation: number, clan = CLAN): number => (affiliation === 0 ? 0 : (((0xa + affiliation - 1) << 28) | clan) | 0);

describe('the GenericField3 decoded as a joiner decodes it (FUN_002e9ab0 D:L188285-188307)', () => {
  it('the top nibble 0xA..0xD is the affiliation 1..4, anything else 0; the low 28 bits the clan id', () => {
    expect([0, 1, 2, 3, 4].map((a) => clanAffiliation(gf3(a)))).toEqual([0, 1, 2, 3, 4]);
    expect(clanAffiliation(0x7000000c)).toBe(0);
    expect(clanAffiliation(-1)).toBe(0);                          // 0xffffffff: top nibble 0xF
    expect(gameClanId(gf3(3))).toBe(CLAN);
    expect(gameClanId(gf3(1, 0x0abcdef1))).toBe(0x0abcdef1);
    expect(gameClanId(0)).toBe(0);
  });
});

describe('a joiner\'s side by the game\'s clan option (FUN_002bc620 D:L161256-161300, D:L161355-161395)', () => {
  it('the 5 x 2 table: a member and an outsider under each affiliation', () => {
    const table = [0, 1, 2, 3, 4].map((a) => [clanSide(gf3(a), CLAN, false), clanSide(gf3(a), 13, false)]);
    expect(table).toEqual([
      [{ side: null }, { side: null }],                           // 0: the balance for both
      [{ side: 'terrorist' }, { side: 'seal' }],                  // 1: "Terrorist team"
      [{ side: 'seal' }, { side: 'terrorist' }],                  // 2: "SEAL team"
      [{ side: null }, { refused: 'closed' }],                    // 3: "Members only" -- reason 4 (D:L161274)
      [{ side: 'seal' }, { side: 'terrorist' }],                  // 4: "Alternate teams", unswapped (DAT_004412d8 0)
    ]);
  });

  it('an account in no clan is an outsider (mask 2 never set: FUN_002e9820 compares with -1, D:L209952-209955)', () => {
    expect([1, 2, 3, 4].map((a) => clanSide(gf3(a), null, false))).toEqual([
      { side: 'seal' }, { side: 'terrorist' }, { refused: 'closed' }, { side: 'terrorist' },
    ]);
  });

  it('a watch is never refused or placed: the clan block runs for a player\'s join only (D:L161257, `bVar1`)', () => {
    for (const a of [0, 1, 2, 3, 4]) {
      expect(clanSide(gf3(a), 13, true)).toEqual({ side: null });
      expect(clanSide(gf3(a), CLAN, true)).toEqual({ side: null });
    }
    expect(CLAN_CLOSED_WATCH_READING).toMatch(/watch is admitted by the room/);
  });

  it('GF3 0 has no rule, and a clan id of 0 has none either (FUN_002e9b30: the game\'s clan id non-zero, D:L161256)', () => {
    expect(clanSide(0, CLAN, false)).toEqual({ side: null });
    expect(clanSide(0, null, false)).toEqual({ side: null });
    for (const a of [1, 2, 3, 4]) expect(clanSide(gf3(a, 0), null, false)).toEqual({ side: null });
  });

  it('the swap flag 0 unless given (a new game unswapped, CLAN-SWAP\'s CLAN_SWAP_FLAG_PER_GAME_READING) -- and the membership is the store\'s', () => {
    expect(clanSide(gf3(4), CLAN, false)).toEqual(clanSide(gf3(4), CLAN, false, false));
    expect(CLAN_SWAP_FLAG_PER_GAME_READING).toBe('a new game starts unswapped');
    expect(CLAN_SIDE_MEMBERSHIP_READING).toMatch(/standing clan in the server's store when the seat is taken/);
  });
});

describe('the host\'s own side (FUN_002c5450 D:L166240-166258)', () => {
  it('TERRORISTS in affiliation 1 (with a clan id), else SEALS', () => {
    expect([0, 1, 2, 3, 4].map((a) => hostClanSide(gf3(a)))).toEqual(['seal', 'terrorist', 'seal', 'seal', 'seal']);
    expect(hostClanSide(gf3(1, 0))).toBe('seal');                 // no clan id: FUN_002e9b30 0 (D:L166241)
  });
});

describe('IsSwitchTeamsOK as the room keeps it (FUN_002f8ce0 D:L197459-197476)', () => {
  it('0 for affiliations 1, 2 and 4; 1 for 0 and 3', () => {
    expect([0, 1, 2, 3, 4].map((a) => switchTeamsOk(a))).toEqual([true, false, false, true, false]);
    expect(CLAN_SWITCH_CLOSED_READING).toBe('refused for affiliations 1, 2 and 4');
  });
});
