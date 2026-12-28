/**
 * HS-041 (product track, OT.R53; an adaptation -- the original keeps no match history): a match's rounds won and lost by one
 * side, the ONE rule a result is read by: central's boards and the clans' W/L (`central/src/stats/boards.ts`), its match card,
 * history line and match page's head (`central/src/cards/postMatchCard.ts`), and the site's match page
 * (`viewer/src/matchPage.ts`), match report (`viewer/src/console/render/report.ts`) and replay page (`replayPublic.ts` beside
 * it). Kept here, where both packages import from, and importing nothing itself, so a page loads no more than this file. A
 * respawn match (its score totals) and an open one (its ended rounds, no seats passed) are the callers' to tell apart.
 *
 * The stored rounds' winners (`match_rounds.winner`) decide. A round's report can be lost on its way to central, and then a
 * 6-5 win read as a draw or a loss; each seat's own rounds won and lost (`match_players.rounds_won`, `rounds_lost`, the
 * host's count at the match's close) still hold it. So:
 * - **When**: only when some seat's own won + lost is MORE than the decided rounds stored. A seat's rounds are each a decided
 *   round of the match, once, so with every round stored no seat's can be more: such a match never changes, a leaver's or a
 *   late joiner's short tally included. No round stored at all (an older host's) is the same case.
 * - **Whose**: the seats with the most rounds (there the longest; one that came late or left early has fewer). A tally counts
 *   by the seat's own side as stored, the other side's its mirror, so one side's win is always the other's loss.
 * - **When they disagree**: the score the most of THOSE seats give, a tie the lower seat index. A seat that left and sat
 *   again on the other side holds rounds of both sides (`room.ts` `matchSeats` adds them; no seat changes side in a match
 *   otherwise): among seats with as many rounds it is outvoted.
 * - **Passed over**: a tally with fewer of either side's rounds than are stored (not this match's), and one longer than any
 *   match can have (`SIDE_ROUNDS_MAX_ADAPTATION`). None left, the stored rounds stand.
 * A seat with no side has no say. What it cannot put right: with several reports lost and no seat there throughout, the
 * longest tally is itself short, and its score can still name the side that lost.
 */
export const SIDE_ROUNDS_ADAPTATION = 'a side\'s rounds: the stored rounds\' winners; when a seat\'s own won + lost is more than the decided rounds stored, the score most of the seats with the most rounds give, a tie the lower seat index' as const;

/**
 * The most rounds a match is taken to have, an adaptation: a seat's tally above it is passed over, the match's record is
 * refused with a count above it (`central/src/stats/matchRecords.ts` `roundsOf`), and the card draws no more dots a side. A
 * game's ROUND COUNT is one byte of its GameStats ('D'[1]; `central/src/opLobby.ts` `OP_GAME_STATS_BYTE_MAX`), so 255 at
 * most -- CREATE GAME offers 3 to 11 (research 163 §1), the forge 1 to 11 (`SETTINGS_BOUNDS`). The 45 above it are the
 * margin for the rounds played on when the last leaves the sides level (`viewer/src/net/rules.ts` `isMatchOver`). A test
 * server's own MAX_ROUNDS has no bound and may pass it: its stored rounds then decide.
 */
export const SIDE_ROUNDS_MAX_ADAPTATION = 300;

/** A seat as the rule reads it: its side and its own rounds. */
export interface SideRoundsSeat { side?: number | null; roundsWon?: number; roundsLost?: number }

/** `SIDE_ROUNDS_ADAPTATION`: the rounds `side` won and lost; `winners` the stored rounds' (null a drawn one), `seats` in the match's order. */
export function sideRounds(side: number, winners: readonly (number | null)[], seats: readonly SideRoundsSeat[]): { won: number; lost: number } {
  let won = 0;
  let lost = 0;
  for (const w of winners) {
    if (w === side) won += 1;
    else if (w !== null) lost += 1;
  }
  let most = won + lost;
  let scores: { won: number; lost: number; seats: number }[] = [];
  for (const s of seats) {
    if (s.side === undefined || s.side === null) continue;
    const own = s.roundsWon ?? 0;
    const other = s.roundsLost ?? 0;
    if (!(own + other <= SIDE_ROUNDS_MAX_ADAPTATION)) continue;        // longer than any match (or no number)
    if (own + other < most || own + other <= won + lost) continue;
    const [a, b] = s.side === side ? [own, other] : [other, own];
    if (a < won || b < lost) continue;                                 // lacks a stored round
    if (own + other > most) { most = own + other; scores = []; }
    const same = scores.find((x) => x.won === a);
    if (same) same.seats += 1; else scores.push({ won: a, lost: b, seats: 1 });
  }
  let top: { won: number; lost: number; seats: number } | null = null;
  for (const x of scores) if (top === null || x.seats > top.seats) top = x;   // a tie keeps the lower index
  return top === null ? { won, lost } : { won: top.won, lost: top.lost };
}
