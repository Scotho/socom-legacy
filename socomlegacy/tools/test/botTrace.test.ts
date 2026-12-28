import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { runTrace } from '../bot-trace';

/**
 * BOP-2 (plan 2026-10-28-bot-performance.md, BOP.R2): the fixed-seed bot trace. A product-track instrument; the pin is
 * today's hash of what the bots asked the room for, and changes only with a play change (which says so and re-pins).
 * Data-backed: the MP2 fixtures (`test-fixtures/RUN`, or `S2U_TEST_FIXTURES`) and the prepared graph
 * (`npx tsx tools/prepare-bot-navigation.ts`, `public/maps/nav/MP2.json` or `S2U_BOT_NAV_DIR`).
 */
const web = resolve(import.meta.dirname, '../..');
const root = resolve(process.env.S2U_TEST_FIXTURES ?? resolve(web, 'test-fixtures'));
const navPath = resolve(process.env.S2U_BOT_NAV_DIR ?? resolve(web, 'public/maps/nav'), 'MP2.json');
const READY = ['RUN/MP2.ZDB', 'RUN/READERC.ZAR', 'RUN/ZWEAPON.ZAR', 'RUN/MOTION_P.ZAR'].every((f) => existsSync(resolve(root, f))) && existsSync(navPath);
const WHY = READY ? '' : ` (SKIPPED: no disc data -- the MP2 fixtures under ${root} or the prepared graph ${navPath} are missing)`;

/** Today's hash: 600 ticks, 4 bots, seed 7 (agent/bop-2). A play change re-pins it and says so. */
// BOT-DOOR (2026-11-01) moved it from `7b309951…ecee7`: the fold 75fd1d4f0 adds doorway nodes to the bots' navigation
// graph (MP2: 10,059 vs 10,044 nodes, BOT_DOORWAY_NODES_ADAPTATION) and door edges, which changes seeded MP2 play. The
// value is f9's run on the head's own prepared MP2 graph (agent-mail/evidence/bot-door-2/bdvt.log, the received hash).
// B195 (2026-11-02; BOT-DOOR merged onto b2-carry 71f8789fb, d722fee98) moved it from `6b8bbed8…2152`: b2's walker and
// BOT-CORNER under BOT-DOOR. b2-carry's own pin (`7b309951…`, main's) was stale: b2-carry's exact source on its prepared
// MP2 graph (39321b2f…) gives 94d7a692…, and the merged source with BOT-DOOR's doorway nodes, door edges and
// `wantsDoor` switched off gives the same 94d7a692…, so this move is BOT-DOOR's additions on b2 alone. The value is
// this host's run on the merged head's prepared MP2 graph (addeb2bc…, 10059 nodes, 57979 edges).
// WM-28 task 3 (2026-11-15; LATER 944; the controller's grant of the same day) moved it from `0adb5055...7b77`: the pin was
// never re-pinned after 2026-11-02 because every gate skipped this test (no prepared graph) until 2026-11-12. The 2x2
// bisect at main's SEGMENT-BODY merge (box R2, record box/wm-botreds-bisect-726d992ad/; P = 726d992ad2^1 c3f7d56f88,
// graph addeb2bc..., S = 726d992ad2, graph 0e3de995...), bot-trace 4 bots, 600 ticks, seed 7: P source + P graph 0adb5055 (this pin, exactly); P source + S graph e3dc7205;
// S source + P graph 6d587ce1; S source + S graph 5d6f58f3. So SEGMENT-BODY moved it through both its halves, the segment-body walker and the graph it builds; later merges moved it again (main c6a72241d printed 975962ef on 0e3de995). The value is WM-28's batch head's own (task 1's opening snap by
// directed reach and task 4's pruned graph, which change seeded MP2 play) on MP2's prepared graph sha256 175a9192...,
// built by `tools/prepare-bot-navigation.ts` from test-fixtures on that head (9272 nodes, 58221 edges).
// LATER 1164 + 1173 (2026-11-18): moved from `b5919dea...5f19` by the stick ramp read half a tick ahead (RAMP_LEAD,
// strafeRamp.test.ts) and the bots' waypoint and give-way changes (LATER 1173), on the same MP2 graph (175a9192...);
// the determinism and seed-difference tests in this file hold.
// LATER 1194B, the walls' landing (2026-11-22; agent/walls 1b946a8911 = cc283a0f79 + agent/next e8d738a753) moved it from
// `8fa71f37...1120` (agent/next's own): the walls meet every Walker's walls once a 30 Hz game frame (bots included;
// GROUND_WALLS_PER_TICK_READING 'per-frame', MISSION R8's amendment) and the bots' climb drive waits a game frame for the
// offer (CONTACT_OFFER_WAIT_TICKS), which changes seeded MP2 play. The value is the landing box's run on its prepared MP2
// graph (box/walls-landing-1b946a891, W-tools-whole.log, the received hash); the cause is checked by the same tree with the
// walls' two readings off and the climb wait at 1, which must give `8fa71f37...` back.
// R4P-208 (2026-11-24) moved it from `0c076737...7505`: its per-tick turn word (research 251, TURN_BAND_READING) changes every
// walker's turn, the bots' included. R4P-R3 moved it again but was reverted (OT.R156, 6de549133c), so the value is R4P-208's
// alone: box/nextbt-69a9c18c3 at agent/next 69a9c18c38 and box-nextcand-6de549133 at the revert candidate agree on it.
const PIN_600_4_7 = 'b32c5d669351cf94bcdac6e725ff36ff8f1f5fe056bbb684146285500595781b';

describe.skipIf(!READY)(`bot trace${WHY}`, () => {
  const run = (bots: number, ticks: number, seed: number) => runTrace({ map: 'MP2', bots, ticks, seed, root, navPath });

  it('the same seed gives the same hash, and every bot sends commands', async () => {
    const a = await run(4, 300, 7), b = await run(4, 300, 7);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(b.hash).toBe(a.hash);
    expect(a.perBot.length).toBe(4);
    for (const n of a.perBot) expect(n.commands).toBeGreaterThan(0);
  }, 120_000);

  it('a different seed or bot count gives a different hash', async () => {
    const base = await run(4, 300, 7);
    expect((await run(4, 300, 8)).hash).not.toBe(base.hash);
    expect((await run(3, 300, 7)).hash).not.toBe(base.hash);
  }, 180_000);

  it('the pin: 600 ticks, 4 bots, seed 7', async () => {
    expect((await run(4, 600, 7)).hash).toBe(PIN_600_4_7);
  }, 120_000);
});
