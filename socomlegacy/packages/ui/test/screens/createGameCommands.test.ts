import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';
import { describe, expect, it } from 'vitest';
import { DIALOG_EVENTS } from '../../src/dialog';
import { UiVarManager, type UiVarValue } from '../../src/uiVars';
import { ValveStore, VALVE_TYPE } from '../../src/valves';
import { conditionTokens, type ZAnimRtSet, type ZAnimUiCommand } from '../../src/zanimRuntime';
import {
  CREATE_GAME_ENTRY_COMMANDS, CreateGameCommands, FIRST_RELEASE_MAPS, acceptedVariant, availableMissionRows, clanField, missionRecords, playListNumbers, playListSets,
  playListVariants, type CreateGameReply, type CreateGameRequest, type CreatedGame,
} from '../../src/screens/createGameCommands';
import { LOGOFF_COMMAND_ROWS } from '../../src/screens/logoffCommands';
import { MAP_VARIANTS, variantName } from '@s2u/archive';
import { createGameRig, discAnimSets, discMissions, HAVE } from './createGameRig';

/**
 * ONL-13 and ONL-14's rows off the machine (web research 163 §2-§4, 164 §2): `missionlist.rdr` as `FUN_002c9540`
 * reads it, `FUN_00274940`'s rows filtered to the first release's maps, CreateGame1's fields (`FUN_002edda0`), GF3
 * (`FUN_002e99f0`), `CreateMPGame`'s checks (`FUN_002f9410`) and cbCreateGame's events (`FUN_002ee090`).
 */
const cmd = (fn: string, arg = 'NA', anim = 'create_game'): ZAnimUiCommand => ({ anim, sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn, arg, loc: 0, bytes: new Uint8Array(16) });
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const S = (value: string) => ({ type: 'string' as const, value });

function rows(o: { reply?: CreateGameReply | null; room?: number; up?: boolean; clanId?: number; respawnRules?: boolean } = {}) {
  const uiVars = new UiVarManager(), valves = new ValveStore();
  const events: number[] = [], ran: string[] = [], sent: CreateGameRequest[] = [], created: CreatedGame[] = [];
  const pending: ((r: CreateGameReply) => void)[] = [];
  const c = new CreateGameCommands({
    uiVars, valves: () => valves, event: (k) => { events.push(k); }, row: (fn, arg) => { ran.push(`${fn}(${arg})`); },
    respawnRules: o.respawnRules,
    roomWorldId: () => o.room ?? 3, lobbyUp: () => o.up ?? true, created: (g) => { created.push(g); }, ...(o.clanId === undefined ? {} : { clanId: () => o.clanId! }),
    service: { createGame: (q) => { sent.push(q); return o.reply === null ? new Promise((res) => { pending.push(res); }) : Promise.resolve(o.reply ?? { status: 0, mediusWorldId: 9 }); } },
  });
  uiVars.set(uiVars.add('GAMENAMEVAR', null, 2), S('test'));
  uiVars.set(uiVars.add('MEDIUS_LOBBY_NAME', null, 2), S('Bravo'));
  for (const [n, v] of [['MaxPlayersValve', 16], ['MaxSpectatorsValve', 8], ['PasswordValve', 0], ['CreateClanAffiliation', 0]] as const) valves.set(n, v, VALVE_TYPE.TEMP);
  return { c, uiVars, valves, events, ran, sent, created, pending };
}

describe('the entry list (CREATE_GAME_ENTRY_COMMANDS)', () => {
  it("ONL-22 (research 315 §6 E5): LobbyBailout, OnMultiplayerDisconnect's first row, is the logoff module's body (row 84, FUN_0027dc90), not parked", () => {
    expect(CREATE_GAME_ENTRY_COMMANDS.find((e) => e.name === 'LobbyBailout')).toMatchObject({ state: 'existing', task: 'ONL-22' });
    expect(LOGOFF_COMMAND_ROWS.find((r) => r.name === 'LobbyBailout')).toMatchObject({ id: 84, fn: 0x27dc90, task: 'ONL-22' });
  });
});

describe('missionlist.rdr and the PLAY LIST\'s rows (FUN_002c9540, FUN_00274940)', () => {
  it.skipIf(!HAVE)('the disc\'s 22 multiplayer missions in their order, each with its type', () => {
    const m = discMissions();
    expect(m.length).toBe(22);
    expect(m.slice(0, 3)).toEqual([
      { number: 51, name: 'VIGILANCE', type: 5, multiplayer: true }, { number: 52, name: 'THE MIXER', type: 3, multiplayer: true },
      { number: 53, name: 'FOXHUNT', type: 3, multiplayer: true },
    ]);
    expect(m.filter((x) => (FIRST_RELEASE_MAPS as readonly number[]).includes(x.number)).map((x) => x.name)).toEqual([
      'VIGILANCE', 'THE MIXER', 'FOXHUNT', 'SUJO', 'SHADOW FALLS', 'FISH HOOK', 'CROSSROADS', 'SANDSTORM', 'CHAIN REACTION', 'REQUIEM', 'BLIZZARD',
      'FROSTFIRE', 'ABANDONED', 'DESERT GLORY', 'NIGHT STALKER', "RAT'S NEST", 'DEATH TRAP', 'THE RUINS',
    ]);
  });

  // SJ (the owner's word of 2026-12-09: "Let's bite off death trap and sujo, death trap planned for thursday and sujo planned
  // for sunday"; of 2026-12-13 in the main controller's seat: "we are going to build and have sujos list entry ready for
  // release, assuming it is ready"): SUJO (MP61) offered, BREACH -- missionlist.rdr's TYPE 1 off the disc (`FUN_002c9540`
  // D:L168877-168906; research 192 G2: BRE 61, 62, 73), the 4th of its 22 multiplayer records (after FOXHUNT, before
  // ENOWAPI; research 164's order), so with RESPAWN on it is left out at the source (`FUN_00274940` D:L121528-121530):
  // classic only, as DEATH TRAP.
  it.skipIf(!HAVE)('SJ: MP61 SUJO is the 4th multiplayer mission on the disc, TYPE 1 (BREACH), between FOXHUNT and ENOWAPI', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 61)).toBe(3);
    expect(m[2]!.number).toBe(53);
    expect(m[4]!.number).toBe(62);
    expect(m.find((x) => x.number === 61)).toEqual({ number: 61, name: 'SUJO', type: 1, multiplayer: true });
  });

  // SS (lane MAPS piece 10; the owner's word of 2026-12-19 in the main controller's seat: "Would like sandstorm next"; the main controller's ruling of the same day: built now, held out of every release host's MAPS line, the offer his own step): SANDSTORM (MP73) in the
  // list, BREACH -- missionlist.rdr's TYPE 1 off the disc (`FUN_002c9540` D:L168877-168906; research 192 G2: BRE 61, 62, 73),
  // the 9th of its 22 multiplayer records (after CROSSROADS, before CHAIN REACTION), so with RESPAWN on it is left out at
  // the source (`FUN_00274940` D:L121528-121530): classic only, as SUJO.
  it.skipIf(!HAVE)('SS: MP73 SANDSTORM is the 9th multiplayer mission on the disc, TYPE 1 (BREACH), between CROSSROADS and CHAIN REACTION', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 73)).toBe(8);
    expect(m[7]!.number).toBe(72);
    expect(m[9]!.number).toBe(81);
    expect(m.find((x) => x.number === 73)).toEqual({ number: 73, name: 'SANDSTORM', type: 1, multiplayer: true });
  });

  // DT (lane DT; the owner's word of 2026-12-09: "Let's bite off death trap and sujo, death trap planned for thursday and sujo
  // planned for sunday"): DEATH TRAP (MP11) offered, EXTRACTION -- missionlist.rdr's TYPE 4 off the disc (`FUN_002c9540`
  // D:L168877-168906; research 192 G2: EXT 6, 10, 11, 71), the 21st of its 22 multiplayer records (after BLOOD LAKE, before
  // THE RUINS; research 164's order), so with RESPAWN on it is left out at the source (`FUN_00274940` D:L121528-121530):
  // classic only, as FISH HOOK.
  it.skipIf(!HAVE)('DT: MP11 DEATH TRAP is the 21st multiplayer mission on the disc, TYPE 4 (EXTRACTION), between BLOOD LAKE and THE RUINS', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 11)).toBe(20);
    expect(m[19]!.number).toBe(10);
    expect(m[21]!.number).toBe(12);
    expect(m.find((x) => x.number === 11)).toEqual({ number: 11, name: 'DEATH TRAP', type: 4, multiplayer: true });
  });

  // R993 (the owner's word of 2026-12-06 in the main controller's seat: "ship it as a possible known issue, ill check later";
  // it replaces R522 A (1)'s wait on the crane's sound, LATER 2025 (2)): CHAIN REACTION (MP81) offered, SUPPRESSION --
  // missionlist.rdr's TYPE 5 off the disc (`FUN_002c9540`; research 192: SUPPRESSION 2, 5, 8, 51, 64, 81), the 10th of its
  // 22 multiplayer records (after SANDSTORM, before GUIDANCE; research 192's missionlist order), so it is listed with RESPAWN
  // on too, as RAT'S NEST.
  it.skipIf(!HAVE)('R993: MP81 CHAIN REACTION is the disc\'s 10th multiplayer mission, TYPE 5 (SUPPRESSION), between SANDSTORM and GUIDANCE', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 81)).toBe(9);
    expect(m[8]!.number).toBe(73);
    expect(m[10]!.number).toBe(82);
    expect(m.find((x) => x.number === 81)).toEqual({ number: 81, name: 'CHAIN REACTION', type: 5, multiplayer: true });
  });

  // OT.R193 (the owner, 2026-12-04, the main controller's R518; R529 / R532: MP83 alone for v0.4.40): REQUIEM (MP83) offered,
  // DEMOLITION -- missionlist.rdr's TYPE 2 off the disc (`FUN_002c9540` D:L168877-168906), the 12th of its 22 multiplayer
  // records (after GUIDANCE, before BLIZZARD; research 164 R164.3's order), so with RESPAWN on it is left out at the source
  // (`FUN_00274940` D:L121528-121530): classic only, as BLIZZARD and THE RUINS.
  it.skipIf(!HAVE)('OT.R193: MP83 REQUIEM is the disc\'s 12th multiplayer mission, TYPE 2 (DEMOLITION), between GUIDANCE and BLIZZARD', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 83)).toBe(11);
    expect(m[10]!.number).toBe(82);
    expect(m[12]!.number).toBe(1);
    expect(m.find((x) => x.number === 83)).toEqual({ number: 83, name: 'REQUIEM', type: 2, multiplayer: true });
  });

  // The owner's word of 2026-11-29 (the controller's R41: "yes on mixer and foxhunt tuesday"): THE MIXER (MP52) and FOXHUNT
  // (MP53) offered, ESCORT both -- missionlist.rdr's TYPE 3 off the disc (`FUN_002c9540` D:L168877-168906), the 2nd and the
  // 3rd of its 22 multiplayer records (right after VIGILANCE), so with RESPAWN on both are left out at the source
  // (`FUN_00274940` D:L121528-121530): classic only, as DF-14's EXTRACTION maps.
  it.skipIf(!HAVE)('R41: MP52 THE MIXER and MP53 FOXHUNT are the disc\'s 2nd and 3rd multiplayer missions, each TYPE 3 (ESCORT)', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 52)).toBe(1);
    expect(m.findIndex((x) => x.number === 53)).toBe(2);
    expect(m.filter((x) => x.number === 52 || x.number === 53)).toEqual([
      { number: 52, name: 'THE MIXER', type: 3, multiplayer: true }, { number: 53, name: 'FOXHUNT', type: 3, multiplayer: true },
    ]);
  });

  // RN-1 (the owner, 2026-11-24, relayed by the main controller: "we're including rats nest in the rotation"): RAT'S NEST
  // (MP8) offered, SUPPRESSION -- missionlist.rdr's TYPE 5 off the disc (`FUN_002c9540`; research 192: SUPPRESSION 2, 5, 8,
  // 51, 64, 81), the 18th of its 22 multiplayer records (after NIGHT STALKER; r0004's own respawn list shows it after
  // ABANDONED, atlas captures nade-swap-dg NOTES), so it is listed with RESPAWN on too.
  it.skipIf(!HAVE)("RN-1: MP8 RAT'S NEST is the disc's 18th multiplayer mission, TYPE 5 (SUPPRESSION)", () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 8)).toBe(17);
    expect(m.filter((x) => x.number === 8)).toEqual([{ number: 8, name: "RAT'S NEST", type: 5, multiplayer: true }]);
  });

  // The owner's B5 and S9 (2026-11-21): SHADOW FALLS (MP64) and ABANDONED (MP5) offered, SUPPRESSION both --
  // missionlist.rdr's TYPE 5 off the disc (`FUN_002c9540`; research 192: SUPPRESSION 2, 5, 8, 51, 64, 81), the 6th and the
  // 15th of its 22 multiplayer records (research 164 §7's order), so both are listed with RESPAWN on too.
  it.skipIf(!HAVE)('B5: MP64 SHADOW FALLS and MP5 ABANDONED are the disc\'s 6th and 15th multiplayer missions, each TYPE 5 (SUPPRESSION)', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 64)).toBe(5);
    expect(m.findIndex((x) => x.number === 5)).toBe(14);
    expect(m.filter((x) => x.number === 5 || x.number === 64)).toEqual([
      { number: 64, name: 'SHADOW FALLS', type: 5, multiplayer: true }, { number: 5, name: 'ABANDONED', type: 5, multiplayer: true },
    ]);
  });

  // DF-14 (DF.R1, DF.R2; OT.R58 amended a second time 2026-11-08): FISH HOOK (MP71) and DESERT GLORY (MP6) offered,
  // EXTRACTION both -- missionlist.rdr's TYPE 4 off the disc (`FUN_002c9540` D:L168877-168906; research 192 G2: EXT 6,
  // 10, 11, 71), the 7th and the 16th of its 22 multiplayer records (research 164 §7's order).
  it.skipIf(!HAVE)('DF-14: MP71 FISH HOOK and MP6 DESERT GLORY are the disc\'s 7th and 16th multiplayer missions, each TYPE 4 (EXTRACTION)', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 71)).toBe(6);
    expect(m.findIndex((x) => x.number === 6)).toBe(15);
    expect(m.filter((x) => x.number === 6 || x.number === 71)).toEqual([
      { number: 71, name: 'FISH HOOK', type: 4, multiplayer: true }, { number: 6, name: 'DESERT GLORY', type: 4, multiplayer: true },
    ]);
  });

  // V13-2, V13-3 (V13.R1, V13.R2; OT.R58 amended 2026-11-07): BLIZZARD (MP1) and THE RUINS (MP12) offered, DEMOLITION both --
  // missionlist.rdr's TYPE 2 off the disc (`FUN_002c9540`; `viewer/test/rules.test.ts` reads DEMOLITION as 1 7 9 12 72 83),
  // the 13th and the 22nd of its 22 multiplayer records (research 192 G16's order).
  it.skipIf(!HAVE)('V13-2: MP1 BLIZZARD and MP12 THE RUINS are the disc\'s 13th and 22nd multiplayer missions, each TYPE 2 (DEMOLITION)', () => {
    const m = discMissions();
    expect(m.findIndex((x) => x.number === 1)).toBe(12);
    expect(m.findIndex((x) => x.number === 12)).toBe(21);
    expect(m.filter((x) => x.number === 1 || x.number === 12)).toEqual([
      { number: 1, name: 'BLIZZARD', type: 2, multiplayer: true }, { number: 12, name: 'THE RUINS', type: 2, multiplayer: true },
    ]);
  });

  it.skipIf(!HAVE)('V13-2, DF-14 (DF.R2), B5, R41, OT.R193, R993, DT, SJ, SS: with RESPAWN on the disc\'s list is SUPPRESSION\'s alone -- VIGILANCE, SHADOW FALLS, CHAIN REACTION, FROSTFIRE, ABANDONED, RAT\'S NEST; REQUIEM, BLIZZARD and THE RUINS (DEMOLITION), DESERT GLORY, FISH HOOK and DEATH TRAP (EXTRACTION), THE MIXER and FOXHUNT (ESCORT), SUJO (BREACH) left out at the source, as CROSSROADS and NIGHT STALKER (FUN_00274940 D:L121528-121530)', () => {
    expect(playListNumbers({ type: 'array', value: availableMissionRows(discMissions(), { respawn: true }) })).toEqual([51, 64, 81, 2, 5, 8]);
  });

  it('a record with no NUMBER or no NAME is not a mission; TYPE outside the five is 0; MULTIPLAYER by its key', () => {
    expect(missionRecords([[['NAME', ['X'], 'NUMBER', ['9'], 'TYPE', ['CTF']], ['NAME', ['Y']], ['NUMBER', ['3'], 'NAME', ['Z'], 'MULTIPLAYER', []]]] as never))
      .toEqual([{ number: 9, name: 'X', type: 0, multiplayer: false }, { number: 3, name: 'Z', type: 0, multiplayer: true }]);
  });

  const missions = [
    { number: 51, name: 'VIGILANCE', type: 5, multiplayer: true }, { number: 52, name: 'THE MIXER', type: 3, multiplayer: true },
    { number: 61, name: 'SUJO', type: 1, multiplayer: true },
    { number: 71, name: 'FISH HOOK', type: 4, multiplayer: true }, { number: 72, name: 'CROSSROADS', type: 2, multiplayer: true },
    { number: 81, name: 'CHAIN REACTION', type: 5, multiplayer: true },
    { number: 82, name: 'GUIDANCE', type: 3, multiplayer: true }, { number: 83, name: 'REQUIEM', type: 2, multiplayer: true },
    { number: 1, name: 'BLIZZARD', type: 2, multiplayer: true }, { number: 2, name: 'FROSTFIRE', type: 5, multiplayer: true },
    { number: 6, name: 'DESERT GLORY', type: 4, multiplayer: true }, { number: 7, name: 'NIGHT STALKER', type: 2, multiplayer: true },
    { number: 11, name: 'DEATH TRAP', type: 4, multiplayer: true }, { number: 12, name: 'THE RUINS', type: 2, multiplayer: true },
    { number: 99, name: 'SINGLE', type: 0, multiplayer: false },
  ];

  it('respawn off: only the offered maps, plain [number, name] rows in missionlist.rdr order; no Medley, no Random (OT.R16, OT.R45, OT.R58 amended: the owner\'s list; R41: THE MIXER offered, GUIDANCE -- ESCORT too -- not; OT.R193: REQUIEM offered; R993: CHAIN REACTION offered; DT: DEATH TRAP offered; SJ: SUJO offered)', () => {
    const plain = (n: number, name: string) => ({ type: 'array', value: [{ type: 'int', value: n }, S(name)] });
    expect(availableMissionRows(missions, { respawn: false })).toEqual([
      plain(51, 'VIGILANCE'), plain(52, 'THE MIXER'), plain(61, 'SUJO'), plain(71, 'FISH HOOK'), plain(72, 'CROSSROADS'), plain(81, 'CHAIN REACTION'), plain(83, 'REQUIEM'),
      plain(1, 'BLIZZARD'), plain(2, 'FROSTFIRE'), plain(6, 'DESERT GLORY'), plain(7, 'NIGHT STALKER'), plain(11, 'DEATH TRAP'), plain(12, 'THE RUINS'),
    ]);
  });

  it.skipIf(!HAVE)('the disc\'s list: VIGILANCE, THE MIXER, FOXHUNT, SUJO, SHADOW FALLS, FISH HOOK, CROSSROADS, SANDSTORM, CHAIN REACTION, REQUIEM, BLIZZARD, FROSTFIRE, ABANDONED, DESERT GLORY, NIGHT STALKER, RAT\'S NEST, DEATH TRAP, THE RUINS -- the 22 multiplayer missions left out at the source but the eighteen (OT.R45; V13-2, V13-3, DF-14; B5; RN-1; R41; OT.R193; R993; DT; SJ; SS)', () => {
    expect(playListNumbers({ type: 'array', value: availableMissionRows(discMissions(), { respawn: false }) })).toEqual([51, 52, 53, 61, 64, 71, 72, 73, 81, 83, 1, 2, 5, 6, 7, 8, 11, 12]);
  });

  it('every map offered (the owner opening the rest): Medley and Random first, then every multiplayer mission, as FUN_00274940 lists them', () => {
    expect(playListNumbers({ type: 'array', value: availableMissionRows(missions, { respawn: false, offered: () => true }) })).toEqual([254, 255, 51, 52, 61, 71, 72, 81, 82, 83, 1, 2, 6, 7, 11, 12]);
  });

  it('respawn on: no Medley or Random, SUPPRESSION missions only -- CHAIN REACTION (SUPPRESSION, offered since R993) listed; THE MIXER (ESCORT, offered since R41), REQUIEM (DEMOLITION, offered since OT.R193), DEATH TRAP (EXTRACTION, offered since DT) and SUJO (BREACH, offered since SJ) left out (the default path keeps RESPAWN unselectable)', () => {
    expect(playListNumbers({ type: 'array', value: availableMissionRows(missions, { respawn: true }) })).toEqual([51, 81, 2]);
  });

  it('a mission whose archive is not present is not listed (FUN_002c94f0)', () => {
    expect(playListNumbers({ type: 'array', value: availableMissionRows(missions, { respawn: false, present: (n) => n !== 72 }) })).toEqual([51, 52, 61, 71, 81, 83, 1, 2, 6, 7, 11, 12]);
  });
});

describe('add_a_mission\'s Medley test with no Medley row (PLAY_LIST_NO_MEDLEY_ROW_READING)', () => {
  const addAMission = (sets: readonly ZAnimRtSet[]) => sets.find((x) => x.name.toLowerCase() === 'dlgcreategame.rdr')!.anims.find((a) => a.name === 'add_a_mission')!;
  /** The IF's tokens as [valve, op byte, operand] (a valve test) or the connective's cmd. */
  const tokens = (sets: readonly ZAnimRtSet[]) => addAMission(sets).sequences.flatMap((q) => q.commands).filter((c) => c.set === 0 && c.cmd === 2).map((c) => conditionTokens(c).map((t) => {
    if (t.cmd !== 61) return t.cmd;
    const v = new DataView(t.bytes.buffer, t.bytes.byteOffset, t.bytes.byteLength);
    return [addAMission(sets).names[v.getUint32(4, true)], v.getUint8(12), v.getUint32(8, true)];
  }));

  it.skipIf(!HAVE)('the disc\'s test reads row 0 as Medley with respawn off: IF tmp_idx == 0 AND mp_allow_respawn == 0', () => {
    expect(tokens(discAnimSets())).toEqual([[['num_missions', 4, 12]], [['tmp_idx', 2, 0], 43, ['mp_allow_respawn', 2, 0]], [['IsMedleyGame', 2, 1]]]);
  });

  it.skipIf(!HAVE)('playListSets: tmp_idx == 0 becomes tmp_idx < 0 (never), one byte; every other command and set as the disc\'s; the disc\'s own sets untouched', () => {
    const disc = discAnimSets();
    const before = JSON.stringify(tokens(disc));
    const amended = playListSets(disc);
    expect(tokens(amended)).toEqual([[['num_missions', 4, 12]], [['tmp_idx', 4, 0], 43, ['mp_allow_respawn', 2, 0]], [['IsMedleyGame', 2, 1]]]);
    expect(JSON.stringify(tokens(disc))).toBe(before);
    expect(amended.length).toBe(disc.length);
    let differing = 0;
    for (const [i, set] of disc.entries()) {
      for (const [j, anim] of set.anims.entries()) {
        for (const [k, q] of anim.sequences.entries()) {
          for (const [l, c] of q.commands.entries()) {
            const a = amended[i]!.anims[j]!.sequences[k]!.commands[l]!;
            for (let b = 0; b < c.bytes.length; b++) if (a.bytes[b] !== c.bytes[b]) differing++;
          }
        }
      }
    }
    expect(differing).toBe(1);
  });

  it('a set without the test is returned as it was', () => {
    const sets: ZAnimRtSet[] = [{ name: 'dlgMenu.rdr', anims: [] }];
    expect(playListSets(sets)[0]).toBe(sets[0]);
  });
});

describe('CREATE: CreateMPGame, CreateGame1 and cbCreateGame', () => {
  it('GF3: 0 with no affiliation; affiliation 1..4 the nibble 0xa..0xd over the clan id (-1 with no clan)', () => {
    expect(clanField(0, 1234)).toBe(0);
    expect(clanField(1, 0x123) >>> 0).toBe(0xa0000123);
    expect(clanField(4, 0x123) >>> 0).toBe(0xd0000123);
    expect(clanField(2, -1)).toBe(-1);
  });

  it('CLAN-ID-WIRE: a member\'s create sends GF3 over his clan id (DAT_0044f59c, FUN_002e8bd0 D:L187810-187812) for each affiliation; none, -1', () => {
    const gf3 = (affiliation: number, clanId?: number): number => {
      const t = rows(clanId === undefined ? {} : { clanId });
      t.valves.set('CreateClanAffiliation', affiliation, VALVE_TYPE.TEMP);
      expect(t.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined)).toBe(true);
      return t.sent[0]!.genericField3;
    };
    // FUN_002e99f0 (D:L188258-188282) after FUN_002e9840 (D:L188174-188201): clan 12 under affiliations 1..4.
    expect([1, 2, 3, 4].map((a) => gf3(a, 12) >>> 0)).toEqual([0xa000000c, 0xb000000c, 0xc000000c, 0xd000000c]);
    expect([1, 2, 3, 4].map((a) => gf3(a, 12))).toEqual([1, 2, 3, 4].map((a) => clanField(a, 12)));
    expect(gf3(0, 12)).toBe(0);                                                   // no affiliation: 0, a member or not
    expect([1, 2, 3, 4].map((a) => gf3(a, -1))).toEqual([-1, -1, -1, -1]);       // in no clan: the id -1 under the nibble
    expect([1, 2, 3, 4].map((a) => gf3(a))).toEqual([-1, -1, -1, -1]);           // no clan reader: as in no clan
  });

  it('CreateMPGame: the name with "$~" and the room, mp_persistent 0, sort order 127, the request, answer 1', async () => {
    const t = rows();
    expect(t.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined)).toBe(true);
    expect(t.sent).toEqual([{
      applicationId: 0x28e8, minPlayers: 2, maxPlayers: 24, gameLevel: 0, gameName: 'test$~Bravo', gamePassword: '', spectatorPassword: '',
      playerSkillLevel: 0, rulesSet: 0, genericField1: 3, genericField2: 65000, genericField3: 0, gameHostType: 0,
    }]);
    expect([t.valves.find('mp_persistent')!.value, t.valves.find('mp_game_sort_order')!.value]).toEqual([0, 127]);
    await flush();
    expect(t.created.map((g) => [g.mediusWorldId, g.gameName])).toEqual([[9, 'test$~Bravo']]);
    expect(t.ran).toEqual(['SwitchMenu(PREVIOUS_SCREEN)']);
  });

  it('not online: answer 0, nothing sent; no room id: MP_GAME_NAME_EXISTS and 0', () => {
    const off = rows({ up: false });
    expect(off.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined)).toBe(false);
    expect([off.sent, off.events]).toEqual([[], []]);
    const none = rows({ room: -1 });
    expect(none.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined)).toBe(false);
    expect([none.sent, none.events]).toEqual([[], [DIALOG_EVENTS.MP_GAME_NAME_EXISTS]]);
  });

  it('the reply: -975 MP_GAME_NAME_EXISTS; any other failure MP_MEDIUS_JOIN_GAME_FAILURE; neither hands off', async () => {
    for (const [status, ev] of [[-975, DIALOG_EVENTS.MP_GAME_NAME_EXISTS], [-966, DIALOG_EVENTS.MP_MEDIUS_JOIN_GAME_FAILURE], [-945, DIALOG_EVENTS.MP_MEDIUS_JOIN_GAME_FAILURE]] as const) {
      const t = rows({ reply: { status, mediusWorldId: -1 } });
      t.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined);
      await flush();
      expect([t.events, t.created, t.ran]).toEqual([[ev], [], []]);
    }
  });

  it('a password and spectators: the password sent with PasswordValve on; spectators off empty their password and add no seat', () => {
    const t = rows();
    t.valves.set('PasswordValve', 1, VALVE_TYPE.TEMP);
    t.valves.set('MaxSpectatorsValve', 0, VALVE_TYPE.TEMP);
    t.uiVars.set(t.uiVars.add('PlayerGamePassword', null, 2), S('pw'));
    t.uiVars.set(t.uiVars.add('SpectatorGamePassword', null, 2), S('spec'));
    const q = t.c.request('g$~Bravo');
    expect([q.gamePassword, q.spectatorPassword, q.maxPlayers]).toEqual(['pw', '', 16]);
    expect(t.uiVars.find('SpectatorGamePassword')!.value).toEqual(S(''));   // FUN_002edda0 empties it (D:L190545-190547)
  });

  it('a reply to an earlier create is dropped', async () => {
    const t = rows({ reply: null });
    t.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined);
    t.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined);
    t.pending[0]!({ status: -966, mediusWorldId: -1 });
    await flush();
    expect([t.sent.length, t.events]).toEqual([2, []]);
  });

  // OT.R71: RESPAWN is offered on every server that hosts games -- the original's own row, which init_cg_screen leaves
  // alone (research 163 section 3: nothing in the set disables it but OT.R21's adaptation). Was: "on init_cg_screen it
  // disables RESPAWN (RESPAWN_ROW_DISABLED_READING)", and an explicit development capability ran EnableButton.
  it('SetMission keeps the mission; on init_cg_screen RESPAWN is left as the original draws it, offered (OT.R71)', () => {
    for (const respawnRules of [undefined, true]) {
      const t = rows({ respawnRules });
      t.c.SetMission(cmd('SetMission', 'NONE', 'MissionShortcutSKB'), null as never, undefined);
      expect([t.c.mission(), t.ran]).toEqual(['NONE', []]);
      t.c.SetMission(cmd('SetMission', 'NONE', 'init_cg_screen'), null as never, undefined);
      expect(t.ran, String(respawnRules)).toEqual([]);
    }
  });
  it('respawnRules false (a test\'s; a page with respawn off) keeps OT.R21\'s disabled row (RESPAWN_ROW_DISABLED_READING)', () => {
    const t = rows({ respawnRules: false });
    t.c.SetMission(cmd('SetMission', 'NONE', 'init_cg_screen'), null as never, undefined);
    expect(t.ran).toEqual(['DisableButton(Respawn)']);
  });
  it('the request\'s native RulesSet stays 0 with respawn chosen: the host\'s world report carries it (research 159 section 3.4)', () => {
    const t = rows();
    t.c.SetMission(cmd('SetMission', 'NONE', 'init_cg_screen'), null as never, undefined);
    t.valves.set('mp_allow_respawn', 1, VALVE_TYPE.TEMP);
    expect(t.c.request('g$~Bravo').rulesSet).toBe(0); // CreateGame1's native field is independent of the later world report
  });
});

/**
 * DAY-4 (`docs/plans/2026-11-23-day-mode.md`; simulation track, DAY.R1; DAY.R5, DAY.R7): CREATE GAME's variant rows. A
 * variant's row keeps the original's row shape [number, name] (`missionRow`, `FUN_00274940` D:L121538-121547) --
 * `[5, 'ABANDONED (DAY)']` -- right after its map's row and under its map's filters (respawn D:L121528-121530, present
 * D:L121535, offered); it is listed when the table accepts it (`MAP_VARIANTS`' `accepted`, DAY-R1: MP5 day) or the
 * server's all-maps offer is on (BAM.R4). The variant is read back from the selected row's name (`playListVariants`);
 * the play list's numbers (`playListNumbers`, GameStats' bytes) are unchanged; the create request carries the
 * positions as `variants` only when there are any.
 */
describe('DAY-4: the variant rows in the PLAY LIST (DAY.R5, DAY.R7)', () => {
  const row = (n: number, name: string) => ({ type: 'array' as const, value: [{ type: 'int' as const, value: n }, S(name)] });
  const nameOf = (r: { type: string; value?: unknown }): string => {
    const v = (r as { value: { type: string; value: unknown }[] }).value;
    return Array.isArray(v) && v[1]?.type === 'string' ? String(v[1].value) : '';
  };
  const missions = [
    { number: 51, name: 'VIGILANCE', type: 5, multiplayer: true }, { number: 64, name: 'SHADOW FALLS', type: 5, multiplayer: true },
    { number: 5, name: 'ABANDONED', type: 5, multiplayer: true }, { number: 6, name: 'DESERT GLORY', type: 4, multiplayer: true },
  ];
  const all = () => true;

  it("the accepted variant's row follows its map's row, in the original's [number, name] shape: [5, ABANDONED (DAY)]", () => {
    expect(availableMissionRows(missions, { respawn: false, variantOffered: acceptedVariant })).toEqual([
      row(51, 'VIGILANCE'), row(64, 'SHADOW FALLS'), row(5, 'ABANDONED'), row(5, 'ABANDONED (DAY)'), row(6, 'DESERT GLORY'),
    ]);
    // with no variantOffered (a caller listing maps, not CREATE GAME's rows: the loadout editor) no variant row
    expect(availableMissionRows(missions, { respawn: false }).map(nameOf)).toEqual(['VIGILANCE', 'SHADOW FALLS', 'ABANDONED', 'DESERT GLORY']);
    expect([acceptedVariant(5, 'day'), acceptedVariant(64, 'day'), acceptedVariant(6, 'night'), acceptedVariant(5, 'night')]).toEqual([true, false, false, false]);
  });

  it('a variant not offered is absent: not accepted (MP64 day, MP6 night), or its map not offered or not present', () => {
    const names = (o: Parameters<typeof availableMissionRows>[1]) => availableMissionRows(missions, o).map(nameOf);
    expect(names({ respawn: false, variantOffered: acceptedVariant })).toEqual(['VIGILANCE', 'SHADOW FALLS', 'ABANDONED', 'ABANDONED (DAY)', 'DESERT GLORY']);
    expect(names({ respawn: false, offered: (n) => [51, 64, 6].includes(n), variantOffered: acceptedVariant })).toEqual(['VIGILANCE', 'SHADOW FALLS', 'DESERT GLORY']);
    expect(names({ respawn: false, present: (n) => n !== 5, variantOffered: all }))
      .toEqual(['VIGILANCE', 'SHADOW FALLS', 'SHADOW FALLS (DAY)', 'DESERT GLORY', 'DESERT GLORY (NIGHT)']);
  });

  it('the all-maps offer lists every variant, each after its map: MP64 day, MP5 day, MP6 night', () => {
    expect(availableMissionRows(missions, { respawn: false, variantOffered: all })).toEqual([
      row(51, 'VIGILANCE'), row(64, 'SHADOW FALLS'), row(64, 'SHADOW FALLS (DAY)'), row(5, 'ABANDONED'), row(5, 'ABANDONED (DAY)'),
      row(6, 'DESERT GLORY'), row(6, 'DESERT GLORY (NIGHT)'),
    ]);
  });

  it("MP6 (Night)'s row obeys MP6's respawn filter: with RESPAWN on neither DESERT GLORY row is listed (D:L121528-121530)", () => {
    expect(availableMissionRows(missions, { respawn: true, variantOffered: all })).toEqual([
      row(51, 'VIGILANCE'), row(64, 'SHADOW FALLS'), row(64, 'SHADOW FALLS (DAY)'), row(5, 'ABANDONED'), row(5, 'ABANDONED (DAY)'),
    ]);
  });

  it("GetAvailableMPMissions: the server's all-maps word (BAM.R4) lists the unaccepted variants; without it only MP5 day", () => {
    const listed = (allMaps: boolean): string[] => {
      const uiVars = new UiVarManager(), valves = new ValveStore();
      const c = new CreateGameCommands({
        uiVars, valves: () => valves, event: () => {}, row: () => {}, missions: () => missions,
        offered: () => [5, 6, 51, 64], allMaps: () => allMaps,
      });
      c.GetAvailableMPMissions(cmd('GetAvailableMPMissions', 'MISSIONLIST'), null as never, undefined);
      const v = uiVars.find('MISSIONLIST')!.value;
      return v.type === 'array' ? v.value.map(nameOf) : [];
    };
    expect(listed(false)).toEqual(['VIGILANCE', 'SHADOW FALLS', 'ABANDONED', 'ABANDONED (DAY)', 'DESERT GLORY']);
    expect(listed(true)).toEqual(['VIGILANCE', 'SHADOW FALLS', 'SHADOW FALLS (DAY)', 'ABANDONED', 'ABANDONED (DAY)', 'DESERT GLORY', 'DESERT GLORY (NIGHT)']);
  });

  it('playListVariants: the 0-based positions whose name is a variant name for their number; playListNumbers unchanged', () => {
    const list = { type: 'array' as const, value: [row(5, 'ABANDONED'), row(5, 'ABANDONED (DAY)')] };
    expect(playListVariants(list)).toEqual([1]);
    expect(playListNumbers(list)).toEqual([5, 5]);
    // a variant's name under another number is not that number's variant; a pair off the table is no variant
    expect(playListVariants({ type: 'array', value: [row(2, 'ABANDONED (DAY)'), row(5, 'ABANDONED (NIGHT)'), row(6, 'DESERT GLORY (NIGHT)')] })).toEqual([2]);
    expect(playListVariants(undefined)).toEqual([]);
  });

  it('the create request carries variants: [1] for [ABANDONED, ABANDONED (DAY)], and no variants key with none', () => {
    const t = rows();
    t.uiVars.set(t.uiVars.add('PLAYLISTVAR', null, 2), { type: 'array', value: [row(5, 'ABANDONED'), row(5, 'ABANDONED (DAY)')] });
    t.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined);
    expect(t.sent[0]!.variants).toEqual([1]);
    const plain = rows();
    plain.uiVars.set(plain.uiVars.add('PLAYLISTVAR', null, 2), { type: 'array', value: [row(5, 'ABANDONED')] });
    plain.c.CreateMPGame(cmd('CreateMPGame'), null as never, undefined);
    expect('variants' in plain.sent[0]!).toBe(false);
  });

  it.skipIf(!HAVE)("the disc: each variant's name is the disc's mission name and its word; ABANDONED (DAY) follows ABANDONED", () => {
    const disc = discMissions();
    // OT.R251: the fan map's name is its credited title, every time-of-day variant's the disc's mission name and its word
    for (const v of MAP_VARIANTS) expect(variantName(v.level, v.variant)).toBe(v.variant === 'xmas' ? CROSSROADS_XMAS.title.toUpperCase() : `${disc.find((m) => m.number === v.level)!.name} (${v.word})`);
    const names = availableMissionRows(disc, { respawn: false, variantOffered: acceptedVariant }).map(nameOf);
    const at = names.indexOf('ABANDONED');
    expect(names.slice(at, at + 2)).toEqual(['ABANDONED', 'ABANDONED (DAY)']);
  });

  it.skipIf(!HAVE)("the disc's dlgCreateGame set moves ABANDONED (DAY) to SELECTED MAPS and writes PLAYLISTVAR with the name intact; CREATE sends variants [1]", async () => {
    const r = createGameRig();
    await r.enter();
    r.go('gamename_btn');
    r.press('CROSS', 20);
    r.type('day');
    await r.settle(10);
    r.go('SelectGames');
    r.press('CROSS', 10);
    const items = r.list('AVAILABLE_MISSIONS').items.map((it) => it.captions.join(' '));
    const plain = items.indexOf('5 ABANDONED'), day = items.indexOf('5 ABANDONED (DAY)');
    expect([plain >= 0, day]).toEqual([true, plain + 1]);
    for (const i of [plain, day]) {
      for (let k = 0; k < 16 && r.list('AVAILABLE_MISSIONS').focus < i; k++) r.press('DOWN', 3);
      expect(r.list('AVAILABLE_MISSIONS').focus).toBe(i);
      r.press('CROSS', 8);
    }
    expect(r.list('SELECTED_MISSIONS').items.map((it) => it.captions.join(' '))).toEqual(['5 ABANDONED', '5 ABANDONED (DAY)']);
    r.press('SQUARE', 10);                                               // accept_play_list
    await r.settle(3);
    const v = r.uiVars.find('PLAYLISTVAR')!.value;
    expect(v).toEqual({ type: 'array', value: [row(5, 'ABANDONED'), row(5, 'ABANDONED (DAY)')] });
    expect([playListNumbers(v), playListVariants(v)]).toEqual([[5, 5], [1]]);
    r.press('SQUARE', 10);                                               // CREATE (the screen's SQUARE)
    await r.settle(3);
    expect(r.requests.map((q) => q.variants)).toEqual([[1]]);
  }, 30_000);
});

/**
 * DGR A2 (MISSION OT.R137, the owner's intentional divergence; his order of 2026-12-05: "i would like the next allowable
 * respawn map to be day desert glory ... as a selectable respawn map"): with RESPAWN on, CREATE GAME lists DESERT GLORY
 * (MP6, EXTRACTION) beside the SUPPRESSION maps -- the page hands `respawnAlso` from the one constant
 * (`@s2u/archive/respawnMaps` `DESERT_GLORY_RESPAWN_ADAPTATION`, `ownerRespawnMap`; viewer `frontEnd.ts`). This package
 * may not import the viewer, so the hook here is a local stub of the page's: MP6 of TYPE 4 only (the DGR fold, 2026-12-05);
 * the constant itself is pinned by central's `roomRespawnType.test.ts`. Without the hook the rows are the
 * original's (`FUN_00274940` D:L121528-121530: SUPPRESSION only). FISH HOOK (MP71, EXTRACTION too) stays out of this stub; DESERT
 * GLORY (NIGHT) and every other map since OT.R282, the page's hook naming them; `set_respawn_valve`'s prune keeps what the hook names.
 */
describe('DGR A2 (OT.R137): DESERT GLORY offered with RESPAWN on, the owner\'s respawn map', () => {
  const row = (n: number, name: string) => ({ type: 'array' as const, value: [{ type: 'int' as const, value: n }, S(name)] });
  const missions = [
    { number: 51, name: 'VIGILANCE', type: 5, multiplayer: true }, { number: 71, name: 'FISH HOOK', type: 4, multiplayer: true },
    { number: 2, name: 'FROSTFIRE', type: 5, multiplayer: true }, { number: 6, name: 'DESERT GLORY', type: 4, multiplayer: true },
    { number: 7, name: 'NIGHT STALKER', type: 2, multiplayer: true },
  ];
  /** The page's hook, stubbed: `ownerRespawnMap(`MP${n}`, type)` with the constant `{ MP6: true }`. */
  const respawnAlso = (n: number, type: number): boolean => n === 6 && type === 4;
  /** A row's name, or null (a row not [number, name]). */
  const nameOf = (r: UiVarValue): string | null => {
    if (r.type !== 'array') return null;
    const name = r.value[1];
    return name?.type === 'string' ? name.value : null;
  };

  it('respawn on with the owner\'s hook: VIGILANCE, FROSTFIRE, DESERT GLORY -- FISH HOOK and NIGHT STALKER left out', () => {
    expect(availableMissionRows(missions, { respawn: true, respawnAlso })).toEqual([row(51, 'VIGILANCE'), row(2, 'FROSTFIRE'), row(6, 'DESERT GLORY')]);
    expect(availableMissionRows(missions, { respawn: false, respawnAlso }).map((r) => playListNumbers({ type: 'array', value: [r] })[0]))
      .toEqual([51, 71, 2, 6, 7]);                                   // respawn off: unchanged
  });

  it('without the hook the rows are the original\'s: SUPPRESSION only (FUN_00274940 D:L121528-121530)', () => {
    expect(playListNumbers({ type: 'array', value: availableMissionRows(missions, { respawn: true }) })).toEqual([51, 2]);
  });

  it('OT.R282: every map and every version of it with RESPAWN on, the same rows as with it off', () => {
    const every = (_n: number, type: number): boolean => type >= 1 && type <= 4;   // the page's `ownerRespawnMap`
    const on = availableMissionRows(missions, { respawn: true, respawnAlso: every, variantOffered: () => true });
    expect(on).toEqual(availableMissionRows(missions, { respawn: false, variantOffered: () => true }));
    expect(on.map(nameOf)).toContain('DESERT GLORY (NIGHT)');
    expect(playListNumbers({ type: 'array', value: on })).toEqual([51, 71, 2, 6, 6, 7]);
  });

  it('the hook is asked for each version: one that names the plain map alone lists no other', () => {
    const plain = (n: number, type: number, variant?: string): boolean => respawnAlso(n, type) && variant === undefined;
    expect(availableMissionRows(missions, { respawn: true, respawnAlso: plain, variantOffered: () => true }).map(nameOf)).not.toContain('DESERT GLORY (NIGHT)');
  });

  it('GetAvailableMPMissions with the valve on lists DESERT GLORY when the page hands the hook; RemoveNonSuppressionMaps keeps it, drops FISH HOOK', () => {
    const uiVars = new UiVarManager(), valves = new ValveStore();
    const c = new CreateGameCommands({ uiVars, valves: () => valves, event: () => {}, row: () => {}, missions: () => missions, respawnAlso });
    valves.set('mp_allow_respawn', 1, VALVE_TYPE.TEMP);
    c.GetAvailableMPMissions(cmd('GetAvailableMPMissions', 'MISSIONLIST'), null as never, undefined);
    expect(playListNumbers(uiVars.find('MISSIONLIST')!.value)).toEqual([51, 2, 6]);
    uiVars.set(uiVars.add('SELECTED', null, 2), { type: 'array', value: [row(6, 'DESERT GLORY'), row(71, 'FISH HOOK'), row(2, 'FROSTFIRE')] });
    c.RemoveNonSuppressionMaps(cmd('RemoveNonSuppressionMaps', 'SELECTED'), null as never, undefined);
    expect(playListNumbers(uiVars.find('SELECTED')!.value)).toEqual([6, 2]);
  });

  it('F5: RemoveNonSuppressionMaps asks the hook for each version: one named plain alone drops DESERT GLORY (NIGHT), keeps its plain row', () => {
    const night = variantName(6, 'night')!;
    const uiVars = new UiVarManager(), valves = new ValveStore();
    const c = new CreateGameCommands({ uiVars, valves: () => valves, event: () => {}, row: () => {}, missions: () => missions, respawnAlso: (n, type, v) => respawnAlso(n, type) && v === undefined });
    uiVars.set(uiVars.add('SELECTED', null, 2), { type: 'array', value: [row(6, night), row(6, 'DESERT GLORY'), row(2, 'FROSTFIRE')] });
    c.RemoveNonSuppressionMaps(cmd('RemoveNonSuppressionMaps', 'SELECTED'), null as never, undefined);
    const kept = uiVars.find('SELECTED')!.value;
    expect(kept.type === 'array' ? kept.value.map(nameOf) : null).toEqual(['DESERT GLORY', 'FROSTFIRE']);
  });

  it("F5, without the hook: the prune is the original's, by number and type alone (no MP6 row kept)", () => {
    const uiVars = new UiVarManager(), valves = new ValveStore();
    const c = new CreateGameCommands({ uiVars, valves: () => valves, event: () => {}, row: () => {}, missions: () => missions });
    uiVars.set(uiVars.add('SELECTED', null, 2), { type: 'array', value: [row(6, variantName(6, 'night')!), row(6, 'DESERT GLORY'), row(2, 'FROSTFIRE')] });
    c.RemoveNonSuppressionMaps(cmd('RemoveNonSuppressionMaps', 'SELECTED'), null as never, undefined);
    expect(playListNumbers(uiVars.find('SELECTED')!.value)).toEqual([2]);
  });

  it("with the constant off the page's hook names nothing (stubbed false): the original's rows again", () => {
    expect(playListNumbers({ type: 'array', value: availableMissionRows(missions, { respawn: true, respawnAlso: () => false }) })).toEqual([51, 2]);
  });
});
