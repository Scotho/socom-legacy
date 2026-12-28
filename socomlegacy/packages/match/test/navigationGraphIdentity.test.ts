import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { buildMapNavigation } from '../src/bots/buildNavigation';
import { loadKitSource } from '../../viewer/src/loadout';
import { loadSimMap } from '../../viewer/src/simMap';
import { WalkingNavigation, type NavigationData, type Point } from '../src/bots/navigation';
import { frostfireOpeningProfile } from '../src/bots/frostfireOpenings';

/**
 * P537-L1 (product track: the per-map navigation build of PR #537 landed switched off; nothing the game does changes).
 * The graphs public rooms play on -- Frostfire's (MP2) and Vigilance's (MP51), `botGates.ts` `BOT_MAPS` -- must come out
 * of the builder byte for byte as they did on main before #537's build landed (the owner, 2026-10-31, relayed by 6d: "we
 * do not want to cause any degredation to those maps"). The graph is the map's alone (LATER 388: no clock, no random), so
 * its sha256 is a frozen record of main's builder.
 *
 * How each hash was produced: one run of main's builder at 81e17857d (`buildMapNavigation`, the same function the host's
 * `navigationProcess.ts` and `tools/prepare-bot-navigation.ts` write through), this file run on that commit with the hash
 * unrecorded, the hash it printed copied in.
 * - MP2: from `test-fixtures/` (the disc's `RUN/MP2.ZDB` and the archives it reads), on the owner's host, 2026-10-31.
 * - MP51: the fixtures do not hold it, so it reads the disc (`SOCOM_DISC`) and skips without it. Its hash is from f9's
 *   AWS BCMP run, 2026-10-31: `tools/prepare-bot-navigation.ts` per ref from the disc on one box -- main 81e17857d's
 *   builder and P537-L1 dc98ca42c's, each writing through `buildMapNavigation` -- the sha256 of the written
 *   `bcmp-nav/MP51.json`, equal on both sides (16611 nodes, 104061 edges; the run's `MP51/{base,head}/nav.sha256` and
 *   `HASHES.txt`, kept outside the tree in the lane's evidence). The same run's MP2 graph hash equals the fixture hash
 *   above.
 *
 * Re-pinned in B194 (2026-11-01; the builder unchanged, the walker it walks with changed by two simulation-track merges;
 * each bisected with only `viewer/src/mover.ts` swapped, every other file B194's 4f9165bbf; the counts the builder's own):
 * - LATER 590 interim (`agent/steep-rise`, cf331cec2; the owner's ruling 2026-10-31): the steep-rise refusal only on a
 *   face `step_height` tall (`STEEP_RISE_FACE_MIN_READING`; the walk `FUN_005b5d40` D:L470163-470290 compares no rise,
 *   the segment query is lifted by `step_height`, `FUN_005483d0` D:L413724-413725). MP2 unchanged; MP51 104061 -> 104070
 *   edges (+9, none lost): Vigilance's 5.5-tall cap bevel, the case the ruling names, walked over.
 * - MV-PARITY b2 (`agent/bot-corner`, 1ad42b6fd; `WALL_END_CONTACT_READING` [reading, pending review]): at a face's end
 *   the move loses only its part along the face's own normal, never a push from the corner (`FUN_005483d0`
 *   D:L413533-413597, the clip D:L413557-413567; the fan cast forward from the feet, `FUN_0054aa30` D:L415549-415577).
 *   MP2 57701 -> 57790 edges (+95, -6), MP51 104070 -> 104147 (+94, -17). Nodes unchanged on both (10044, 16611, the
 *   same positions). The edges lost are walks the corner push carried round a face's end, as b2's re-derived
 *   `tunnelRampDisc` case; no node leaves its map's largest component (MP2's grows 5957 -> 6260 nodes, MP51's 9219 ->
 *   9241; components 1216 -> 1178 and 1119 -> 1088), so no place a bot reached before is lost.
 * The hashes b2 left were this tree's (agent/b194-reds-b), MP2 from the fixtures and MP51 from the owner's host's disc;
 * main's were 93a0bcb4... (MP2) and 6525b93d... (MP51).
 *
 * Re-pinned in B195 (2026-11-02; BOT-DOOR merged onto b2-carry 71f8789fb, d722fee98; product track, OT.R81): BOT-DOOR's
 * doorway nodes (`BOT_DOORWAY_NODES_ADAPTATION`) and door edges (`doorEdgeAllowed`) on b2's graph. With those two
 * switched off the merged builder writes b2's hashes above byte for byte (39321b2f..., 99ed3c74...); with them on, MP2
 * 10044 -> 10059 nodes (+15) and 57790 -> 57979 edges (+189: 176 touching a doorway node, 13 door edges between b2's
 * nodes), MP51 16611 -> 16631 (+20) and 104147 -> 104419 (+272: 260 and 12); b2's nodes keep their positions and no
 * b2 edge is lost. BOT-DOOR alone on main was +15/+181 (MP2) and +20/+263 (MP51); the few more door edges here are the
 * same additions walked with b2's walker. Was 39321b2f... (MP2) and 99ed3c74... (MP51); both from this host.
 *
 * Re-pinned by SEGMENT-BODY (2026-11-02, `agent/segment-body`; simulation track, reading, pending review; research 217
 * s2.9): the walker meets walls with the original's segments, a face hit only from its front (`WALL_BODY_READING`
 * 'segments'; `FUN_0054aa30` D:L415341-415617, `FUN_005483d0` D:L413406-413800). Measured with only the switch flipped
 * (its 'disc' arm reproduces the counts above exactly): nodes unchanged on both (10044, 16611, the same positions); MP2
 * 57790 -> 59851 edges (+5227, -3166), MP51 104147 -> 104248 (+3650, -3549); no node leaves its map's largest component
 * (MP2's grows 6260 -> 7454 nodes, MP51's 9241 -> 10102; components 1178 -> 114 and 1088 -> 161). The edges lost are
 * walks the segments now stop short of a face (the stand-off is their reach, 5.39 to 9.46 ahead, not the disc's 3.5) or
 * the look-ahead holds; the edges gained, walks past faces met from behind and out of the disc's pockets. Was:
 * 39321b2f... (MP2) and 99ed3c74... (MP51). The lane's BCMP run weighs them (the brief's checkpoint).
 *
 * Re-pinned at SEGMENT-BODY checkpoint 4 (2026-11-02; reading, pending review; research 217 s2.9): the head line takes the
 * muzzle reach only prone or in a transition (`HEAD_LINE_MUZZLE_READING`) and the crouch's run no 1.75
 * (`CROUCH_RUN_FLAG_READING`), on ac's capture of M51 house2's west wall. The builder's own counts: nodes unchanged
 * (10044, 16611); MP2 59851 -> 60444 edges, MP51 104248 -> 104923 (the standing stand-off 5.39 against 9.46: more legs
 * pass). Was: b6dd764f... (MP2) and 61046c7a... (MP51).
 *
 * Re-measured on the merged tree (`agent/segment-body` with main 9eba0b195 and then 3bb5197aa merged, 2026-11-04, the
 * SEGMENT-BODY fix batch B203; this file run on the owner's host, MP2 from the fixtures, MP51 from the disc): the
 * merged builder walks with the segment body AND builds BOT-DOOR's doorway nodes and door edges. MP2 10059 nodes, 60654
 * edges; MP51 16631 nodes, 105221 edges (BOT-DOOR's +15 and +20 nodes on checkpoint 4's 10044 and 16611). The same
 * hashes the pin pass's gate printed on 9eba0b195's merge: main 3bb5197aa's merge moved neither. Not re-checked here:
 * "no node leaves its map's largest component" (not asserted; owed to the lane's BCMP run). Was: main's B195 hashes,
 * addeb2bc... (MP2) and 9083bfab... (MP51), the disc walker with BOT-DOOR.
 *
 * Re-pinned by LATER 590's close (2026-11-05, `agent/sb2-590`; simulation track, reading, pending review; research 217
 * s2.7): the steep-rise refusal removed from the walker the builder walks with -- the walk compares no rise
 * (`FUN_005b5d40` D:L470163-470290); a steep face stops a body where the segments at `step_height` meet it. MP2 unchanged
 * (0e3de995...). MP51 16631 nodes (the same positions), 105221 -> 105224 edges: 0 lost, 3 gained (from the nodes at
 * (1509.8, -49.2, 656.1), (719.8, 81.3, 1186.1) -- Vigilance's wc18 cap -- and (719.8, 138.4, 1286.1)). Measured on this
 * host: one process building MP51 with main's one line restored (it reproduced b3fc39f4... byte for byte) and without it,
 * the edges diffed. Was: b3fc39f4... (MP51).
 *
 * Re-pinned at the v0.4.10 integration (2026-11-06, `agent/v0410` after 783cd6ac2): #683 (`agent/sb2-g1`, R4B-09,
 * research 383; OT.R97) applies r0004's per-map table in `simMapFromBytes`, so the builder walks Vigilance's r0004 hull
 * (+112 polygons). #683's branch kept b3fc39f4 (MP51 not run with the disc there); #696's e65d805a was measured without
 * #683. Measured on this host, the builder unchanged: with `applyR0004MapPatch` stubbed to apply nothing the merged
 * tree writes e65d805a byte for byte (16631 nodes, 105224 edges), so the move is #683's table alone; with it, 16469
 * nodes and 104056 edges. MP2 unchanged (0e3de995...: r0004's three MP2 polygons move no node or edge). Of MP51's 205
 * nodes lost and 43 gained: 164 lost are the roof of `wc18/di_roof_h02_2` (x 742-934, y 141-173, z 1032-1224), whose
 * own nine polygons r0004's `m_di` overwrites drop (r4 0x2d63e4 ... 0x2d6b34; `R0004_DROPPED_DI_COLLIDES_PLACEHOLDER`,
 * false) -- an island of exactly those 164 nodes, never in the largest component; 32 beside the snaps on
 * `di_wall_wc09` and `ground_wc14` (x 390-560, z 596-616; the snaps' boxes x 487-505, z 590-598); 5 at (1340-1370,
 * 456-476), under `di_roof_h02_2`'s new list (`ground_wc06`'s polygons); 2 at the `wc11` / `ground_wc06` snaps by the
 * FLOOR-TRAP stair (x 1510). 34 of the lost were in the largest component (30 of the 32, 2 of the 5, the stair's 2); no
 * kept node leaves it (largest 10306 -> 10303 nodes, components 158 -> 156). Was: e65d805a... (MP51).
 *
 * Re-pinned by PROBE-ORIGIN (LATER 785, 2026-11-09, `agent/probe-origin`; simulation track, reading, pending review;
 * research 80 s7): the walker's floor probe lifts by r0004's floored root per stance word (11.48 standing, where the
 * builder walked with 5.5), so a standing body's pick window is the feet + 12.48. The lift alone moves it: the fresh
 * review rebuilt 2775f579... byte for byte with the base lift restored. MP2 unchanged (0e3de995...). MP51 16469 nodes
 * (unchanged), 104056 -> 104052 edges: 4 directed edges lost, none gained -- (739.8, 78.6, 416.1) -> (739.8, 79.0, 406.1);
 * (299.8, 165.6, 746.1) <-> (289.8, 160.5, 756.1), both ways; (639.8, 136.5, 1246.1) -> (639.8, 136.6, 1236.1). No node
 * leaves the largest component (10303 nodes before and after; 156 components). Measured on this host on the fold head
 * (stance-word keying included): eec82833..., the reviewer's hash. Was: 2775f579... (MP51).
 *
 * Re-pinned by WM-28 task 4 (2026-11-15, `agent/wm-botreds-builder`; a bot adaptation, OT.R81; LATER 1069): `prepare`
 * prunes every node that fails its stand test or that no kept node walks into (a slot's own node excepted). The walker
 * unchanged. Measured on the runner's box s1j (R4, node v24.22.1, record box/wm-botreds-builder-579ad9aff/), the old
 * graphs built at 66c9cead0d reproducing 0e3de995... and eec82833... byte for byte: MP2 10059 -> 9272 nodes (787
 * removed, 0 added), 60654 -> 58221 edges (removed by rounded y: 100: 337, 142: 136, 63: 49, 143: 28, 138: 17, 112: 12,
 * the rest fewer); MP51 16469 -> 14988 nodes (1481 removed), 104052 -> 99291 edges. Was: 0e3de995... (MP2) and
 * eec82833... (MP51).
 *
 * Re-pinned by FLE-2 (2026-11-19, `agent/fle-2`; simulation track, reading, pending review; research 151 s9.1,
 * `LANDING_FOOT_STEP_OFFSET_READING`): the walker stands a body at the floor + its soil's `FOOT_STEP_OFFSET`, 0.8 under a
 * GRASS floor (the rig measured -0.800 on MP12). The builder unchanged. Measured on this host with only the mover's
 * `soilOffset` forced to 0 in a scratch arm: it writes 88fdbe64... byte for byte. With it: MP2 unchanged (175a9192...);
 * MP51 14988 -> 14992 nodes (3 removed, 7 added), 99291 -> 99313 edges (22 lost, 44 gained); 85 components both; the
 * largest 8987 -> 8991 nodes. THREE NODES OF THE OLD LARGEST COMPONENT ARE GONE (the first re-pin to lose any):
 * (719.76, 82.97, 336.11) and (729.76, 82.88, 336.11), grass (material 4), each entered only from the other: a side
 * segment at the feet + 6.5 (88.58 / 88.67) meets `worldmodel/wc03`'s face (top 88.90), cleared bare (89.38 / 89.47); and
 * (819.76, 35.33, 676.11), grass, entered only from (809.76, 36.96, 676.11): the centre segment at 42.66 meets
 * `crate_wood02` (top 43.04), cleared bare at 43.46; its stand test is pushed 0.13 by the crate's side. Each face's top
 * lies inside the 0.8 band. The evidence, kept apart: the original's position y `+0x20` on grass is the floor - 0.800 (a
 * memory trace of the original, l-fle2-soil, MP12 spots A and B, four trials, spread 0); the segments ride at the feet +
 * `step_height` 6.5 (`FUN_0054aa30`: from the body matrix's translation, D:L415372-415375 and D:L415550-415560, `step_height` added at
 * D:L415418-415419 and D:L415574-415575; research 217 s2.9; a reading, re-read at the source by FLE-2's re-review); the faces' tops off
 * the disc through our readers. No capture at these MP51 spots. Was: 88fdbe64... (MP51).
 */

const MP2_GRAPH_SHA256_AT_MAIN = '175a9192a9c694bcddfaa8093f813721a2febf82db2767e6215db07ef61639fb';
const MP51_GRAPH_SHA256_AT_MAIN: string | null = '0f3960c870f22aa46f0e1733b7f0951c9b0d34014a0e0c684516e169e5b6a2c3';

const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const HAVE_MP2 = !!fixture('RUN/MP2.ZDB') && !!fixture('RUN/READERC.ZAR') && !!fixture('RUN/MOTION_P.ZAR');
const DISC = process.env.SOCOM_DISC;

const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function graphSha(root: string, stem: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'bot-nav-identity-'));
  dirs.push(dir);
  const started = performance.now();
  const w = await buildMapNavigation(new FsAssetSource(root), dir, stem);
  const seconds = ((performance.now() - started) / 1000).toFixed(1), peakMb = Math.round(process.resourceUsage().maxRSS / 1024);
  const sha = createHash('sha256').update(readFileSync(w.file)).digest('hex');
  // the worker's peak RSS so far (the test runner's own share included): a report figure, never asserted
  console.log(`${stem} graph: ${w.nodes} nodes, ${w.edges} edges, ${w.bytes} bytes, ${seconds} s, worker peak ${peakMb} MB, sha256 ${sha}`);
  expect(w.sha256).toBe(sha);
  await prunedGraphHolds(root, stem, JSON.parse(readFileSync(w.file, 'utf8')) as NavigationData);
  return sha;
}

/**
 * WM-28 task 4 (OT.R81; LATER 1069; the controller's ruling of 2026-11-15): the builder keeps a node only where a body
 * stands and some kept node walks into it, a start or respawn slot's own node excepted. Held on the graph just built:
 * every node with no incoming edge is a slot's own node; no slot lost its node (`spawnable`, the counts the graph
 * listed before the prune: MP2 48 start / 521 respawn, 0e3de995...; MP51 the same check, its counts printed); and on
 * MP2 every Frostfire opening lane survives with each point in both spawns' directed reach. The bot graph is read
 * by the bots alone: no objective and no hostage route reads it (the hostages walk the AI map's own cells).
 */
const SPAWNABLE_BEFORE_PRUNE: Record<string, { start: number; respawn: number } | null> = { MP2: { start: 48, respawn: 521 }, MP51: null };
async function prunedGraphHolds(root: string, stem: string, data: NavigationData): Promise<void> {
  const source = new FsAssetSource(root), map = await loadSimMap(source, `RUN/${stem}.ZDB`, await loadKitSource(source));
  const nav = new WalkingNavigation(map, data), entering = new Int32Array(data.nodes.length);
  for (const n of data.nodes) for (const to of n.edges) entering[to] = entering[to]! + 1;
  const own = new Set<number>();
  for (const s of [...map.slots, ...map.respawns]) { const id = s.onFloor ? nav.nearest([...s.position]) : null; if (id !== null) own.add(id); }
  const unentered = data.nodes.map((_, i) => i).filter((i) => entering[i] === 0);
  // `spawnable` is optional in the file's shape (navigationShape.ts); the builder always writes it, so a prepared graph
  // without it fails here, loudly, before anything reads it.
  const spawnable = data.spawnable;
  expect(spawnable, `${stem}'s prepared graph carries no spawnable lists`).toBeDefined();
  if (!spawnable) throw new Error(`${stem}'s prepared graph carries no spawnable lists`);
  console.log(`${stem} pruned graph: ${unentered.length} nodes with no incoming edge (${unentered.filter((i) => own.has(i)).length} of them a slot's own); spawnable ${spawnable.start.length} start, ${spawnable.respawn.length} respawn`);
  expect(unentered.filter((i) => !own.has(i)), "a node no body walks into that is not a slot's own").toEqual([]);
  const before = SPAWNABLE_BEFORE_PRUNE[stem];
  if (before) expect({ start: spawnable.start.length, respawn: spawnable.respawn.length }, 'a slot lost its node').toEqual(before);
  if (stem !== 'MP2') return;
  const profile = frostfireOpeningProfile(map, data)!;
  expect(profile.seal.length + profile.terrorist.length, 'every Frostfire opening lane survives').toBe(16);
  // WM-28 task 2's old via (botSpawnProgress, 795.7 100 743.6; 3353 on 0e3de995): a cell centre beside a wall, entered
  // only along z. The prune keeps it only as a node some kept node walks into -- never as a node no body can enter.
  const oldVia = data.nodes.findIndex((n) => Math.hypot(n.at[0] - 795.730224609375, n.at[1] - 100, n.at[2] - 743.5714111328125) < 0.001);
  console.log(`MP2 botSpawnProgress's old via: ${oldVia < 0 ? 'pruned' : `kept as node ${oldVia}, ${entering[oldVia]} incoming edges`}`);
  if (oldVia >= 0) expect(entering[oldVia], 'the old via kept with no incoming edge').toBeGreaterThan(0);
  // The snap already keeps each team's points in its own spawn node's directed reach (`frostfireOpeningProfile`); what
  // it does not hold is that the two teams' reaches are one area: every point of BOTH teams in the SEAL spawn's reach
  // and in the TERRORIST spawn's (the task's review, finding 2 -- the per-team check alone could not fail).
  const reachOf = (side: number): Set<number> => {
    const spawn = map.slots.find((s) => s.side === side && s.index === 0 && s.onFloor)!;
    const first = nav.nearest([...spawn.position])!, reach = new Set([first]), open = [first];
    while (open.length) for (const to of data.nodes[open.pop()!]!.edges) if (!reach.has(to)) { reach.add(to); open.push(to); }
    return reach;
  };
  const seal = reachOf(0), terrorist = reachOf(1);
  for (const team of ['seal', 'terrorist'] as const) for (const lane of profile[team]) for (const at of [...lane.via, ...lane.goals]) {
    const id = data.nodes.findIndex((n) => Math.hypot(n.at[0] - at[0], n.at[1] - at[1], n.at[2] - at[2]) < 0.001);
    expect([seal.has(id), terrorist.has(id)], `${team} ${lane.lane} ${(at as Point).join(',')} in the seal and the terrorist spawn's reach`).toEqual([true, true]);
  }
}

describe('P537-L1: the public maps\' bot graphs are byte-identical to main\'s builder', () => {
  it.skipIf(!HAVE_MP2)(`MP2 (Frostfire), from the fixtures${HAVE_MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, async () => {
    expect(await graphSha(FIXTURES, 'MP2')).toBe(MP2_GRAPH_SHA256_AT_MAIN);
  }, 300_000);

  const mp51Skip = !DISC ? 'SOCOM_DISC unset: MP51 is not in the fixtures' : MP51_GRAPH_SHA256_AT_MAIN === null ? 'MP51\'s hash at main not recorded yet' : '';
  it.skipIf(!!mp51Skip)(`MP51 (Vigilance), from the disc${mp51Skip ? ` (skipped: ${mp51Skip})` : ''}`, async () => {
    expect(await graphSha(DISC!, 'MP51')).toBe(MP51_GRAPH_SHA256_AT_MAIN);
  }, 300_000);
});
