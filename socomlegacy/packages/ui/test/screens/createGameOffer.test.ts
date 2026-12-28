import { CROSSROADS_XMAS_OPEN, mapVariant, variantName } from '@s2u/archive/mapNames';
import { ownerRespawnMap } from '@s2u/archive/respawnMaps';
import { describe, expect, it } from 'vitest';
import { UiVarManager } from '../../src/uiVars';
import { ValveStore } from '../../src/valves';
import type { ZAnimUiCommand } from '../../src/zanimRuntime';
import { availableMissionRows, CreateGameCommands, playListNumbers, playListVariants, type MissionRecord } from '../../src/screens/createGameCommands';
import { createGameRig, HAVE, WORLD } from './createGameRig';

/**
 * NB-7 (OT.R50, the owner 2026-10-13: "The nightly build should have all of our features from main without the demo
 * considerations"): CREATE GAME's PLAY LIST follows the server's offer when the server names one (`GET /maps`'s
 * `offer: "served"`, every server's since LATER 66), and the compiled FIRST_RELEASE_MAPS where it names none.
 * `FUN_00274940`'s own rules are untouched (D:L121473-121555: respawn's SUPPRESSION filter, the archive present); Medley
 * and Random stay out (`PLAY_LIST_FIRST_RELEASE_READING`: the page answers no `SetMPMissionSeq`), whatever the offer.
 * OT.R58 (the owner 2026-10-16: "limit create match map list to 4 maps (frostfire/crossroads/vig/nightfire)"): the
 * server's offer narrows the four, never widens them -- CREATE GAME lists only FIRST_RELEASE_MAPS on every host. V13-2
 * (OT.R58 amended by the owner 2026-11-07, V13.R1): six -- BLIZZARD (MP1) and THE RUINS (MP12) join, DEMOLITION both.
 * DF-14 (OT.R58 amended a second time 2026-11-08, DF.R1): eight -- FISH HOOK (MP71) and DESERT GLORY (MP6) join, EXTRACTION
 * both; the map outside the offer these cases name is MP10 (BLOOD LAKE, EXTRACTION) or, since R41 offered MP52, MP82
 * (GUIDANCE, ESCORT). R41 (the owner's word of 2026-11-29, relayed by the controller: "yes on mixer and foxhunt
 * tuesday"): thirteen -- THE MIXER (MP52) and FOXHUNT (MP53) join, ESCORT both (`missionlist.rdr` TYPE 3), the 2nd and
 * 3rd records, right after VIGILANCE. OT.R193 (the owner, 2026-12-04, the main controller's R518; R529 / R532: MP83 alone
 * for v0.4.40): fourteen -- REQUIEM (MP83) joins, DEMOLITION (`missionlist.rdr` TYPE 2), the 12th record, after GUIDANCE
 * and before BLIZZARD; classic only, as BLIZZARD and THE RUINS. R993 (the owner's word of 2026-12-06 in the main
 * controller's seat: "ship it as a possible known issue, ill check later"): fifteen -- CHAIN REACTION (MP81) joins,
 * SUPPRESSION (`missionlist.rdr` TYPE 5), the 10th record, after SANDSTORM and before GUIDANCE; listed with RESPAWN on and
 * off, as RAT'S NEST. DT (lane DT; the owner's word of 2026-12-09: "Let's bite off death trap and sujo, death trap planned
 * for thursday and sujo planned for sunday"): sixteen -- DEATH TRAP (MP11) joins, EXTRACTION (`missionlist.rdr` TYPE 4),
 * the 21st record, after BLOOD LAKE and before THE RUINS; classic only, as FISH HOOK. SJ (the owner's word of 2026-12-09,
 * above, and of 2026-12-13 in the main controller's seat: "we are going to build and have sujos list entry ready for
 * release, assuming it is ready"): seventeen -- SUJO (MP61) joins, BREACH (`missionlist.rdr` TYPE 1), the 4th record,
 * after FOXHUNT and before ENOWAPI; classic only (not SUPPRESSION), as DEATH TRAP. SS (lane MAPS piece 10; the owner's
 * word of 2026-12-19 in the main controller's seat: "Would like sandstorm next"; held out of every release host's MAPS line,
 * the offer his own step): eighteen -- SANDSTORM (MP73) joins the list, BREACH (`missionlist.rdr` TYPE 1), the 9th record,
 * after CROSSROADS and before CHAIN REACTION; classic only, as SUJO.
 * DAY-4 (DAY.R5, DAY.R7; DAY-R1 accepted MP5 day): ABANDONED (DAY)'s row, [5, 'ABANDONED (DAY)'], follows ABANDONED's
 * wherever ABANDONED is listed, so its number 5 shows twice in these lists; OT.R158 (the owner accepted Rat's Nest (Day),
 * 2026-11-25): RAT'S NEST (DAY)'s row follows RAT'S NEST's the same way, so 8 shows twice.
 */

const cmd = (fn: string, arg = 'NA'): ZAnimUiCommand => ({ anim: 'init_cg_screen', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn, arg, loc: 0, bytes: new Uint8Array(16) });

const MISSIONS: MissionRecord[] = [
  { number: 51, name: 'VIGILANCE', type: 5, multiplayer: true }, { number: 52, name: 'THE MIXER', type: 3, multiplayer: true },
  { number: 53, name: 'FOXHUNT', type: 3, multiplayer: true }, { number: 61, name: 'SUJO', type: 1, multiplayer: true },
  { number: 62, name: 'ENOWAPI', type: 1, multiplayer: true }, { number: 64, name: 'SHADOW FALLS', type: 5, multiplayer: true }, { number: 71, name: 'FISH HOOK', type: 4, multiplayer: true },
  { number: 72, name: 'CROSSROADS', type: 2, multiplayer: true }, { number: 73, name: 'SANDSTORM', type: 1, multiplayer: true },
  { number: 81, name: 'CHAIN REACTION', type: 5, multiplayer: true },
  { number: 82, name: 'GUIDANCE', type: 3, multiplayer: true },
  { number: 83, name: 'REQUIEM', type: 2, multiplayer: true }, { number: 1, name: 'BLIZZARD', type: 2, multiplayer: true },
  { number: 2, name: 'FROSTFIRE', type: 5, multiplayer: true }, { number: 5, name: 'ABANDONED', type: 5, multiplayer: true },
  { number: 6, name: 'DESERT GLORY', type: 4, multiplayer: true }, { number: 7, name: 'NIGHT STALKER', type: 2, multiplayer: true },
  { number: 8, name: "RAT'S NEST", type: 5, multiplayer: true },
  { number: 10, name: 'BLOOD LAKE', type: 4, multiplayer: true }, { number: 11, name: 'DEATH TRAP', type: 4, multiplayer: true },
  { number: 12, name: 'THE RUINS', type: 2, multiplayer: true },
];

/** GetAvailableMPMissions' rows under an offer (`offered`; absent: the option not handed in). */
function rows(offered?: () => readonly number[] | null, o: { present?: (n: number) => boolean; allMaps?: () => boolean } = {}): number[] {
  const uiVars = new UiVarManager(), valves = new ValveStore();
  const c = new CreateGameCommands({
    uiVars, valves: () => valves, event: () => undefined, row: () => undefined, missions: () => MISSIONS,
    ...(offered ? { offered } : {}), ...(o.present ? { present: o.present } : {}), ...(o.allMaps ? { allMaps: o.allMaps } : {}),
  });
  expect(c.GetAvailableMPMissions(cmd('GetAvailableMPMissions', 'ROWS'), null as never, undefined)).toBe(true);
  return playListNumbers(uiVars.find('ROWS')?.value);
}

const crossroadsRows = CROSSROADS_XMAS_OPEN ? [72, 72] : [72];

describe("CREATE GAME lists the eighteen maps with the optional seasonal row (V13-2, V13-3, DF-14, B5, RN-1, R41, OT.R193, R993, DT, SJ, SS; DAY-4's ABANDONED (DAY) and OT.R158's RAT'S NEST (DAY) after their maps), narrowed by the server's offer when it names one, never widened (OT.R58)", () => {
  it("no offer handed in, or the server naming none (null): the twenty rows, twenty-one with the seasonal row while it is open (OT.R251, 16c7521984), in missionlist.rdr's order -- the release unchanged", () => {
    expect(rows()).toEqual([51, 52, 53, 61, 64, 71, ...crossroadsRows, 73, 81, 83, 1, 2, 5, 5, 6, 7, 8, 8, 11, 12]);
    expect(rows(() => null)).toEqual([51, 52, 53, 61, 64, 71, ...crossroadsRows, 73, 81, 83, 1, 2, 5, 5, 6, 7, 8, 8, 11, 12]);
  });

  it('the server\'s offer: the eighteen among it, in missionlist.rdr\'s order (not the answer\'s); a map outside the eighteen (MP10, MP82, MP62) never listed', () => {
    expect(rows(() => [72, 2, 10])).toEqual([...crossroadsRows, 2]);
    expect(rows(() => [10, 82, 51, 72, 2, 7])).toEqual([51, ...crossroadsRows, 2, 7]);
    expect(rows(() => [12, 10, 1, 82])).toEqual([1, 12]);             // V13-2, V13-3: BLIZZARD and THE RUINS served are listed
    expect(rows(() => [6, 10, 71, 82])).toEqual([71, 6]);             // DF-14: FISH HOOK and DESERT GLORY served are listed
    expect(rows(() => [5, 10, 64, 82])).toEqual([64, 5, 5]);          // B5: SHADOW FALLS and ABANDONED served are listed (DAY-4: and ABANDONED (DAY))
    expect(rows(() => [8, 10, 82])).toEqual([8, 8]);                  // RN-1: RAT'S NEST served is listed (OT.R158: and RAT'S NEST (DAY))
    expect(rows(() => [53, 10, 82, 52])).toEqual([52, 53]);           // R41: THE MIXER and FOXHUNT served are listed; GUIDANCE (ESCORT too) is not
    expect(rows(() => [1, 83, 10, 82, 72])).toEqual([...crossroadsRows, 83, 1]);     // OT.R193: REQUIEM served is listed, after CROSSROADS and before BLIZZARD
    expect(rows(() => [83, 82, 81, 10, 72])).toEqual([...crossroadsRows, 81, 83]);   // R993: CHAIN REACTION served is listed, after CROSSROADS and before REQUIEM; GUIDANCE is not
    expect(rows(() => [12, 11, 10, 82])).toEqual([11, 12]);           // DT: DEATH TRAP served is listed, after BLOOD LAKE (not offered) and before THE RUINS
    expect(rows(() => [64, 62, 61, 53, 82])).toEqual([53, 61, 64]);   // SJ: SUJO served is listed, after FOXHUNT and before SHADOW FALLS; ENOWAPI (BREACH too) is not
    expect(rows(() => [81, 73, 62, 72, 10])).toEqual([...crossroadsRows, 73, 81]);   // SS: SANDSTORM served is listed, after CROSSROADS and before CHAIN REACTION; ENOWAPI is not
  });

  it('an offer of none, or of none of the four, lists none; Medley and Random are never listed; a mission whose archive is absent stays out', () => {
    expect(rows(() => [])).toEqual([]);
    expect(rows(() => [10, 82])).toEqual([]);
    expect(rows(() => [254, 255, 10, 2])).toEqual([2]);
    expect(rows(() => [72, 2, 10], { present: (n) => n !== 2 })).toEqual([...crossroadsRows]);
  });

  it('the offer is read at each GetAvailableMPMissions: an answer that lands later is the one listed', () => {
    let offer: readonly number[] | null = null;
    expect(rows(() => offer)).toEqual([51, 52, 53, 61, 64, 71, ...crossroadsRows, 73, 81, 83, 1, 2, 5, 5, 6, 7, 8, 8, 11, 12]);
    offer = [7, 10];
    expect(rows(() => offer)).toEqual([7]);
  });

  it('BAM.R4 / P537 (an adaptation: a developer\'s test server): only the server\'s CREATE_GAME_ALL_MAPS word (allMaps true) lists its whole offer; false or absent, the four as above', () => {
    expect(rows(() => [72, 2, 10], { allMaps: () => true })).toEqual([...crossroadsRows, 2, 10]);
    expect(rows(() => [10, 82], { allMaps: () => true })).toEqual([82, 10]);
    expect(rows(() => [72, 2, 10], { allMaps: () => false })).toEqual([...crossroadsRows, 2]);
    expect(rows(() => null, { allMaps: () => true })).toEqual([51, 52, 53, 61, 64, 71, ...crossroadsRows, 73, 81, 83, 1, 2, 5, 5, 6, 7, 8, 8, 11, 12]);
  });
});

type Rig = ReturnType<typeof createGameRig>;
const listRows = (r: Rig, name: string): string[] => r.list(name).items.map((it) => it.captions.join(' '));

/** CREATE GAME entered over an offer of no map, the PLAY LIST opened on SelectGames' CROSS. */
async function emptyPlayList(): Promise<Rig> {
  const r = createGameRig({ offered: () => [] });
  await r.enter();
  expect(r.current()).toBe(r.dialog);
  r.go('SelectGames');
  expect(r.focused()).toBe('SelectGames');
  r.press('CROSS', 10);
  return r;
}

/**
 * LATER 66 (MAP-OFFER-RETIRE): with the served rule on every host, a central with no host up offers no map -- the empty
 * offer (`offer: "served"`, `maps: []`; the controller's condition, 2026-10-21: the page must not break, not soft-lock
 * the menu, and leave a way back). Over the disc's own `dlgCreateGame.rdr` (`./createGameRig`): the screen builds and its
 * PLAY LIST opens on no row; the popup's own rows (`accept_play_list`, `Back_out_from_play_list`, `add_a_mission`) are
 * the list's rows' handlers, so with none their buttons fall through to the screen's: SQUARE is CREATE, which the
 * script refuses with #303 (`TestUIVar(PLAYLISTVAR)`: no play list) and sends nothing; TRIANGLE is `create_game_exit`,
 * back to the caller with no #811 to answer. Pinned as the code does it today (it passed at RED: no code changed it).
 */
describe.skipIf(!HAVE)(`an offer of no map (no host up): the screen copes${HAVE ? '' : ' (no disc and no fixtures)'}`, () => {
  it('CREATE GAME builds; the PLAY LIST opens on no row, its focus on AVAILABLE MAPS; CROSS adds none', async () => {
    const r = await emptyPlayList();
    expect([r.node('pop_missionBack')!.visible, r.focused(), listRows(r, 'AVAILABLE_MISSIONS')]).toEqual([true, 'AVAILABLE_MISSIONS', []]);
    r.press('CROSS', 8);
    await r.settle(3);
    expect([r.current(), listRows(r, 'SELECTED_MISSIONS'), playListNumbers(r.uiVars.find('PLAYLISTVAR')?.value)]).toEqual([r.dialog, [], []]);
  });

  it('CREATE cannot start a game with no map: SQUARE (in the empty list, or after naming the game) asks #303 and sends nothing; CONTINUE closes it', async () => {
    const r = createGameRig({ offered: () => [] });
    await r.enter();
    r.go('gamename_btn');
    r.press('CROSS', 20);
    r.type('empty');
    await r.settle(10);
    r.go('SelectGames');
    r.press('CROSS', 10);
    expect(listRows(r, 'AVAILABLE_MISSIONS')).toEqual([]);
    r.press('SQUARE', 10);
    await r.settle(5);
    expect(r.popupText()).toContain('You must create a playlist before game creation can occur.');
    r.press('CROSS', 10);
    await r.settle(5);
    expect([r.shown(), r.current(), r.requests, r.created, r.events]).toEqual([false, r.dialog, [], [], []]);
  });

  it('BACK: TRIANGLE inside the empty PLAY LIST, or on the screen itself, returns to the caller (create_game_exit)', async () => {
    const inList = await emptyPlayList();
    inList.press('TRIANGLE', 10);
    for (let i = 0; i < 60 && inList.current() !== WORLD; i++) await inList.settle(1);
    expect([inList.current(), inList.requests]).toEqual([WORLD, []]);

    const onScreen = createGameRig({ offered: () => [] });
    await onScreen.enter();
    onScreen.press('TRIANGLE', 10);
    for (let i = 0; i < 60 && onScreen.current() !== WORLD; i++) await onScreen.settle(1);
    expect(onScreen.current()).toBe(WORLD);
  });
});


describe('The Crossroads Christmas slot in CREATE GAME', () => {
  const respawnAlso = (n: number, type: number, variant?: string) => ownerRespawnMap(`MP${n}`, type, variant);
  const mp72 = MISSIONS.filter((m) => m.number === 72);
  const offer = (respawn: boolean) => availableMissionRows(mp72, { respawn, respawnAlso, variantOffered: () => true });

  it('lists both its versions with respawn off and on (OT.R282), and the prune keeps repeated positions', () => {
    const both = offer(false);
    expect(playListNumbers({ type: 'array', value: both })).toEqual([72, 72]);
    const event = offer(true);
    expect(event).toEqual(both);
    expect(playListVariants({ type: 'array', value: event })).toEqual([1]);
    expect(JSON.stringify(event)).toContain(variantName(72, 'xmas'));
    const uiVars = new UiVarManager(), valves = new ValveStore();
    const c = new CreateGameCommands({
      uiVars, valves: () => valves, event: () => undefined, row: () => undefined, missions: () => mp72, respawnAlso,
    });
    uiVars.set(uiVars.add('SELECTED', null, 2), { type: 'array', value: [...both, ...both] });
    c.RemoveNonSuppressionMaps(cmd('RemoveNonSuppressionMaps', 'SELECTED'), null as never, undefined);
    const selected = uiVars.find('SELECTED')!.value;
    expect(playListNumbers(selected)).toEqual([72, 72, 72, 72]);
    expect(playListVariants(selected)).toEqual([1, 3]);
  });

  it('requires packaged data even when the server offers all development maps', () => {
    const accepted = mapVariant(72, 'xmas')!.accepted;
    expect(rows(() => [72], { allMaps: () => true })).toEqual(accepted ? [72, 72] : [72]);
  });
});
