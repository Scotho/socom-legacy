import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEDICATED_NEXT_MATCH_ADAPTATION, IDLE_KICK_ADAPTATION } from '../src/room';

/**
 * The online-parity sweep's P33 (RS-0; product track, a source pin, nothing in the room changes): the page's own room is
 * the match server's `Room` with `solo: true` (viewer `net/loopback.ts`), so every rule that parts the offline match from
 * the online one is a `this.opts.solo` branch of `room.ts`. Each branch names the row it stands on -- on its own line or
 * in the `//` comment lines directly above it -- so a new branch, or one whose row is dropped, goes red here. Ten
 * branches at P33 (2026-11-03): nine the solo room's one-player match (`SOLO_ROUND_PLACEHOLDER`, research 101) or the
 * idle kick's absence (`IDLE_KICK_ADAPTATION`, research 101 section 3 B13); one, the developer's `&kit=` (`soloKit`),
 * has no row -- named here and reported by P33, not given one. Twelve since PR #941 (SEAT_CLAIM_ADAPTATION, 2026-11-25):
 * its two seat-hold branches leave the solo room out as `abandonIfSideEmpty` does (`SOLO_ROUND_PLACEHOLDER`). Thirteen
 * since R4-LADDER head 2 (2026-12-15): the solo room's player is the host's SEAL, its ladder grant within its ask
 * (`hostsOwnBody`, `LADDER_HOST_SELF_GRANT_READING`, research 101's R4-LADDER group). Fifteen since reader C's M2 on
 * #1126 (2026-12-21): offline the charge's owner gate passes every round, the solo room's as fired (`CHARGE_JUDGE_READING`);
 * fourteen for some hours of 2026-12-22 (MINES-324: every room judged it so), fifteen again by the owner's OT.R266. Sixteen
 * since LATER 3498 (2026-12-23): a match its server cuts is reported so that the ante comes back, never in the solo room.
 */

const ROOM = readFileSync(resolve(import.meta.dirname, '../src/room.ts'), 'utf8').split(/\r?\n/);
const NOTE_101 = readFileSync(resolve(import.meta.dirname, '../../../docs/research/101-the-rounds-open-gaps.md'), 'utf8');
/** A branch on the solo room: `this.opts.solo` itself, not `soloSide` or `soloKit`. */
const SOLO = /this\.opts\.solo\b/;
const ROW = /\b[A-Z][A-Z0-9_]*_(?:PLACEHOLDER|READING|ADAPTATION)\b/g;

/** Each branch's line and the `//` comment lines directly above it, joined. */
function branches(): { line: number; text: string; cited: string }[] {
  const out: { line: number; text: string; cited: string }[] = [];
  ROOM.forEach((text, i) => {
    if (!SOLO.test(text)) return;
    const above: string[] = [];
    for (let j = i - 1; j >= 0 && ROOM[j]!.trim().startsWith('//'); j--) above.unshift(ROOM[j]!);
    out.push({ line: i + 1, text, cited: [...above, text].join('\n') });
  });
  return out;
}

/** The branches in file order: what each is, and the row it cites (null: none -- the one P33 reported). */
const EXPECTED: { what: RegExp; row: string | null }[] = [
  { what: /this\.lobby\.join\(id, ev\.name/, row: 'SOLO_ROUND_PLACEHOLDER' },     // hello: the solo seat's side
  { what: /this\.lobby\.join\(id, name/, row: 'SOLO_ROUND_PLACEHOLDER' },         // replace: the same
  // SEAT_CLAIM_ADAPTATION (PR #941): a held seat taken at once on an empty side -- not in the solo room, which never abandons
  { what: /rules === 'classic' && !this\.opts\.solo && !this\.sideSeated\(c\.team\)/, row: 'SOLO_ROUND_PLACEHOLDER' },   // broadcastChanges' `reserved`
  { what: /rules !== 'classic' \|\| this\.opts\.solo \|\| this\.claimDue\.size === 0/, row: 'SOLO_ROUND_PLACEHOLDER' },   // heldSeatsOnEmptySides
  { what: /rules !== 'classic' \|\| this\.opts\.solo\) return;/, row: 'SOLO_ROUND_PLACEHOLDER' },   // abandonIfSideEmpty
  { what: /this\.idle\(now\)/, row: 'IDLE_KICK_ADAPTATION' },                     // no idle kick
  { what: /soloKit\?\.\(\)/, row: null },                                         // typeKit: the developer's `&kit=`
  // S2U-285: the solo test room's instrument, the placer's own charge judged as another's (`fire`'s charge block)
  { what: /const copyOwn = this\.opts\.chargeCopyOwn === true && this\.opts\.solo === true;/, row: 'CHARGE_COPY_OWN_ADAPTATION' },
  // S2U-285 (reader C's M2 on #1126): offline the owner gate passes every round (D:L318214), so the solo room judges each as fired
  { what: /const offline = this\.opts\.solo === true && !copyOwn;/, row: 'CHARGE_JUDGE_READING' },
  // R4-LADDER head 2: the solo room's player is the host's SEAL, its ladder grant within its ask (hostsOwnBody)
  { what: /return p\.sim\.ai \|\| this\.opts\.solo === true;/, row: 'LADDER_HOST_SELF_GRANT_READING' },
  { what: /eliminationWinner\(this\.living\(\)/, row: 'SOLO_ROUND_PLACEHOLDER' }, // the empty side never eliminated
  { what: /phase !== 'waiting' \|\| this\.opts\.solo\) return false;/, row: 'SOLO_ROUND_PLACEHOLDER' },   // waitingWith
  { what: /launchCountdownS > 0/, row: 'SOLO_ROUND_PLACEHOLDER' },                // launchWaitS
  { what: /return this\.players\.size > 0;/, row: 'SOLO_ROUND_PLACEHOLDER' },     // sidesSeated
  { what: /if \(this\.opts\.solo\) return true;/, row: 'SOLO_ROUND_PLACEHOLDER' }, // sidesPresent
  // LATER 3498: a match cut by its server's deploy gives the ante back; the solo room is no server's game
  { what: /this\.cut \|\| this\.opts\.rules !== 'classic' \|\| this\.opts\.solo/, row: 'SOLO_ROUND_PLACEHOLDER' },   // reportCut
];

describe("P33 (RS-0): every `this.opts.solo` branch of the room names its row", () => {
  it('sixteen branches, in file order, each the one listed', () => {
    const found = branches();
    expect(found.map((b) => b.line)).toHaveLength(16);
    found.forEach((b, i) => expect(b.text, `line ${b.line}`).toMatch(EXPECTED[i]!.what));
  });

  it("each cites its row on its line or in the comment above it; the one with none says so (the developer's `&kit=`)", () => {
    branches().forEach((b, i) => {
      const want = EXPECTED[i]!.row;
      const names = [...b.cited.matchAll(ROW)].map((m) => m[0]);
      if (want === null) {
        expect(names, `line ${b.line}`).toEqual([]);
        expect(b.cited, `line ${b.line}`).toMatch(/no row names it/);
      } else {
        expect(names, `line ${b.line}`).toContain(want);
      }
    });
  });

  it("the rows cited are research 101's: SOLO_ROUND_PLACEHOLDER's ledger row, and the two P33 labels as section 3's B13 and B14", () => {
    expect(NOTE_101).toMatch(/^\| `SOLO_ROUND_PLACEHOLDER` \|/m);
    expect(NOTE_101).toMatch(/^\| B13 \| [^\n]*`IDLE_KICK_ADAPTATION`/m);
    expect(NOTE_101).toMatch(/^\| B14 \| [^\n]*`DEDICATED_NEXT_MATCH_ADAPTATION`/m);
    // Labels only: named values, read by nothing in the room.
    expect(IDLE_KICK_ADAPTATION).toBe('network-room');
    expect(DEDICATED_NEXT_MATCH_ADAPTATION).toBe('next-match');
  });
});
