import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ZAnimRtSet, ZAnimUiCommand } from '../../src/zanimRuntime';
import {
  CREATE_GAME, CREATE_GAME_DEFAULT_SETS_UNMATCHED, CREATE_GAME_FRIENDLY_FIRE_OWNER, CREATE_GAME_FRIENDLY_FIRE_READING, CREATE_GAME_RESTORE_FRIENDLY_FIRE_READING,
  CREATE_GAME_ROUND_MINUTES_OWNER, CREATE_GAME_ROUND_MINUTES_READING, CreateGameCommands, createGameDefaultSets, createGameDefaultSetsStatus, openCreateGame,
} from '../../src/screens/createGameCommands';
import { UiVarManager } from '../../src/uiVars';
import { ValveStore } from '../../src/valves';
import { createGameRig, discAnimSets, HAVE, WORLD } from './createGameRig';

/**
 * OT.R230 (the owner, 2026-12-09, in the main controller's seat: "accept this feature request <-- Can we have the default
 * for creating rooms set to 4 minute rounds and friendly fire enabled since this is the set norm for the community. Thank
 * you"): CREATE GAME's first arrival and its RESTORE DEFAULTS start at ROUND TIME 4 minutes and FRIENDLY FIRE on -- an
 * intentional departure from the original's defaults (6 minutes; friendly fire as `global_valves.rdr` leaves it, 0, on
 * the first arrival), which stay exported as readings and are held here against the disc's own set (research 163 R163.2).
 * Every row stays choosable as before; a later arrival restores the player's own saved settings as the original does.
 */

type Rig = ReturnType<typeof createGameRig>;
/** The zAnim VALVE command (0:61), its assignment op (`FUN_00353fd0` op 11) and its flags (+13): 2 named, 0x10 a valve operand. */
const VALVE_CMD = 61, OP_SET = 11, NAMED = 2, VALVE_OPERAND = 0x10;

/** The constant assignments (`VALVE name = n`) of one animation of `dlgCreateGame.rdr`, in the set order. */
function assigns(sets: readonly ZAnimRtSet[], anim: string): [string, number][] {
  const set = sets.find((s) => s.name.toLowerCase() === CREATE_GAME.toLowerCase())!;
  const a = set.anims.find((x) => x.name === anim)!;
  return a.sequences.flatMap((q) => q.commands.flatMap((c): [string, number][] => {
    if (c.set !== 0 || c.cmd !== VALVE_CMD || c.bytes.length < 16) return [];
    const v = new DataView(c.bytes.buffer, c.bytes.byteOffset, c.bytes.byteLength);
    const flags = v.getUint8(13);
    if ((flags & NAMED) === 0 || (flags & VALVE_OPERAND) !== 0 || v.getUint8(12) !== OP_SET) return [];
    return [[a.names[v.getUint32(4, true)] ?? '', v.getUint32(8, true)]];
  }));
}
const of = (list: [string, number][], name: string): number[] => list.filter(([n]) => n === name).map(([, n]) => n);

/** A made CREATE GAME set: each named animation holds one `VALVE RTimeValve = value` (named, op 11, a constant operand). */
function valveSet(animations: string[], value = 6): ZAnimRtSet {
  const command = () => {
    const bytes = new Uint8Array(16);
    const v = new DataView(bytes.buffer);
    v.setUint32(0, ((16 << 18) | VALVE_CMD) >>> 0, true);
    v.setUint32(4, 1, true);                                            // names[1]: RTimeValve
    v.setUint32(8, value, true);
    v.setUint8(12, OP_SET);
    v.setUint8(13, NAMED);
    return { offset: 28, set: 0, cmd: VALVE_CMD, timeless: false, size: 16, bytes };
  };
  const anims = animations.map((name) => ({
    name, params: { flags: 0, priority: 0, seqOffsets: [] }, names: ['NA', 'RTimeValve'], nodeRefs: [],
    sequences: [{ offset: 0, name: 'S', word: 0, size: 44, commands: [command()] }],
  }));
  return { name: CREATE_GAME, anims } as unknown as ZAnimRtSet;
}

/** `mp_friendly_fire` after `init_cg_screen`'s first SetMission, CREATE GAME's `ownerDefaults` reading `state` (0: not written). */
function firstArrivalFriendlyFire(state: ReturnType<typeof createGameDefaultSetsStatus>['state']): number {
  const valves = new ValveStore();
  const c = new CreateGameCommands({ uiVars: new UiVarManager(), valves: () => valves, event: () => {}, row: () => {}, ownerDefaults: () => state === 'applied' });
  const cmd: ZAnimUiCommand = { anim: 'init_cg_screen', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'SetMission', arg: 'NONE', loc: 0, bytes: new Uint8Array(16) };
  c.SetMission(cmd, null as never, undefined);
  return valves.find('mp_friendly_fire')?.value ?? 0;
}

/** Every row default a fresh CREATE GAME starts with (the valves `init_cg_screen` and `refresh_cg_screen` leave). */
const DEFAULT_VALVES = [
  'MaxPlayersValve', 'RTimeValve', 'mp_max_round_time', 'RCountValve', 'mp_max_rounds', 'mp_friendly_fire', 'EQlimit', 'MaxSpectatorsValve',
  'PasswordValve', 'mp_allow_respawn', 'mp_rank_restrictions', 'CreateClanAffiliation', 'CustomGameSettings',
] as const;
const defaults = (r: Rig): number[] => DEFAULT_VALVES.map((n) => r.valve(n) ?? 0);
/**
 * The owner defaults (OT.R230): ROUND TIME 4 minutes (240 s), FRIENDLY FIRE 1; every other row the original first
 * arrival (16 players, 11 rounds, no limit, 8 spectator slots, no password, respawn off, rank = `room_rank_bits`, no clan).
 */
const ownerDefaults = (r: Rig): number[] => [16, 4, 240, 11, 11, 1, 0, 8, 0, 0, r.valve('room_rank_bits') ?? 0, 0, 0];

async function screen(o: Parameters<typeof createGameRig>[0] = {}): Promise<Rig> {
  const r = createGameRig(o);
  await r.enter();
  expect(r.current()).toBe(r.dialog);
  return r;
}
/**
 * TRIANGLE back to the caller (create_game_exit saves the settings), waited for as `enter` waits for it the first time:
 * the switch to SOCOM II ONLINE accepted AND its dialog built (`currentName` changes when the switch is taken, before the
 * build, and a switch asked for while that one is still in flight is not the next one), then settled, its SERVER NEWS
 * closed if the arrival shows it again.
 */
async function back(r: Rig): Promise<void> {
  r.press('TRIANGLE', 10);
  for (let i = 0; i < 120 && !(r.current() === WORLD && r.builds.at(-1) === WORLD); i++) await r.settle(1);
  expect([r.current(), r.builds.at(-1)]).toEqual([WORLD, WORLD]);
  await r.settle(60);
  if (r.shown()) { r.press('CROSS', 10); await r.settle(10); }
}
/** CREATE GAME opened from the settled caller (`openCreateGame`, the briefing room's switch), run to its own build. */
async function again(r: Rig): Promise<void> {
  const built = r.builds.length;
  openCreateGame(r.host);
  for (let i = 0; i < 120 && !(r.builds.length > built && r.builds.at(-1) === r.dialog); i++) await r.settle(1);
  await r.settle(30);
  expect(r.current()).toBe(r.dialog);
}
/** TRIANGLE back to the caller, then CREATE GAME opened again. */
async function backAndAgain(r: Rig): Promise<void> {
  await back(r);
  await again(r);
}

describe('OT.R230: the original defaults kept as readings, the owner defaults beside them', () => {
  it('the readings: ROUND TIME 6 minutes, FRIENDLY FIRE 0 on the first arrival and 1 on RESTORE DEFAULTS; the owner: 4 minutes and 1', () => {
    expect([CREATE_GAME_ROUND_MINUTES_READING, CREATE_GAME_FRIENDLY_FIRE_READING, CREATE_GAME_RESTORE_FRIENDLY_FIRE_READING]).toEqual([6, 0, 1]);
    expect([CREATE_GAME_ROUND_MINUTES_OWNER, CREATE_GAME_FRIENDLY_FIRE_OWNER]).toEqual([4, 1]);
  });

  it('the first arrival friendly fire reading is global_valves.rdr mp_friendly_fire (the viewer golden read off the disc)', () => {
    const golden = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../viewer/test/golden/global-valves.json'), 'utf8')) as { valves: { name: string; value: number }[] };
    expect(golden.valves.filter((v) => v.name === 'mp_friendly_fire').map((v) => v.value)).toEqual([CREATE_GAME_FRIENDLY_FIRE_READING]);
  });

  it.skipIf(!HAVE)('the disc set: init_cg_screen and SetDefaultStatus write RTimeValve 6; only SetDefaultStatus writes mp_friendly_fire, 1; SetRT_valve cycles 4 to 10', () => {
    const disc = discAnimSets();
    expect(of(assigns(disc, 'init_cg_screen'), 'RTimeValve')).toEqual([CREATE_GAME_ROUND_MINUTES_READING]);
    expect(of(assigns(disc, 'SetDefaultStatus'), 'RTimeValve')).toEqual([CREATE_GAME_ROUND_MINUTES_READING]);
    expect(of(assigns(disc, 'init_cg_screen'), 'mp_friendly_fire')).toEqual([]);
    expect(of(assigns(disc, 'SetDefaultStatus'), 'mp_friendly_fire')).toEqual([CREATE_GAME_RESTORE_FRIENDLY_FIRE_READING]);
    // The owner value is one of the row values the original offers (SetRT_valve: 4 -> 5 ... -> 10 -> 4), not a new one.
    expect(of(assigns(disc, 'SetRT_valve'), 'RTimeValve').sort((a, b) => a - b)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(of(assigns(disc, 'SetRT_valve'), 'RTimeValve')).toContain(CREATE_GAME_ROUND_MINUTES_OWNER);
  });

  it.skipIf(!HAVE)('createGameDefaultSets: the two RTimeValve 6 writes become 4, one operand word each; every other byte and set as the disc has them', () => {
    const disc = discAnimSets();
    const before = JSON.stringify(of(assigns(disc, 'init_cg_screen'), 'RTimeValve'));
    const amended = createGameDefaultSets(disc);
    expect(of(assigns(amended, 'init_cg_screen'), 'RTimeValve')).toEqual([CREATE_GAME_ROUND_MINUTES_OWNER]);
    expect(of(assigns(amended, 'SetDefaultStatus'), 'RTimeValve')).toEqual([CREATE_GAME_ROUND_MINUTES_OWNER]);
    expect(of(assigns(amended, 'SetRT_valve'), 'RTimeValve')).toEqual(of(assigns(disc, 'SetRT_valve'), 'RTimeValve'));
    expect(of(assigns(amended, 'set_respawn_valve'), 'RTimeValve')).toEqual(of(assigns(disc, 'set_respawn_valve'), 'RTimeValve'));
    expect(JSON.stringify(of(assigns(disc, 'init_cg_screen'), 'RTimeValve'))).toBe(before);   // the sets handed in are not written
    expect(amended.length).toBe(disc.length);
    const changed: string[] = [];
    for (const [i, set] of disc.entries()) {
      for (const [j, anim] of set.anims.entries()) {
        for (const [k, q] of anim.sequences.entries()) {
          for (const [l, c] of q.commands.entries()) {
            const a = amended[i]!.anims[j]!.sequences[k]!.commands[l]!;
            for (let b = 0; b < c.bytes.length; b++) if (a.bytes[b] !== c.bytes[b]) changed.push(`${anim.name} +${b}`);
          }
        }
      }
    }
    expect(changed.sort()).toEqual(['SetDefaultStatus +8', 'init_cg_screen +8']);
    // Review D1: on the disc set the rewrite matches: the status says applied with exactly the two RTimeValve = 6
    // commands (one in each animation), each reading 4 afterwards.
    const status = createGameDefaultSetsStatus(disc);
    expect([status.state, [...status.matched].sort()]).toEqual(['applied', ['SetDefaultStatus', 'init_cg_screen']]);
    const commandsChanged = new Set(changed.map((c) => c.split(' ')[0]));
    expect([...commandsChanged].sort()).toEqual(['SetDefaultStatus', 'init_cg_screen']);
    expect([...of(assigns(amended, 'init_cg_screen'), 'RTimeValve'), ...of(assigns(amended, 'SetDefaultStatus'), 'RTimeValve')]).toEqual([4, 4]);
  });

  // Review D1, then the coordinator: never silent, never a failure for a player. A CREATE GAME set in which the rewrite
  // matches other than exactly its two writes (another release of the disc) comes back as given, the status says
  // unmatched, nothing throws -- and the friendly-fire default, tied to that status, is not applied either.
  it('a CREATE GAME set holding both RTimeValve = 6 writes: status applied, both rewritten to 4', () => {
    const st = createGameDefaultSetsStatus([valveSet(['init_cg_screen', 'SetDefaultStatus'])]);
    expect(st.state).toBe('applied');
    expect(['init_cg_screen', 'SetDefaultStatus'].flatMap((a) => of(assigns(st.sets, a), 'RTimeValve'))).toEqual([4, 4]);
  });

  it('each hand-built mismatch: the sets returned unchanged, status unmatched, no throw, the friendly-fire default not applied', () => {
    const mismatches: ZAnimRtSet[][] = [
      [valveSet(['init_cg_screen'])], [valveSet(['SetDefaultStatus'])], [{ name: CREATE_GAME, anims: [] }],
      [valveSet(['init_cg_screen', 'SetDefaultStatus'], 7)], [valveSet(['init_cg_screen', 'init_cg_screen', 'SetDefaultStatus'])],
      [{ name: 'dlgMenu.rdr', anims: [] }, valveSet(['init_cg_screen'])],
    ];
    for (const sets of mismatches) {
      const run = () => createGameDefaultSetsStatus(sets);
      expect(run).not.toThrow();
      const st = run();
      expect(st.state).toBe('unmatched');
      expect(st.sets.length).toBe(sets.length);
      st.sets.forEach((set, i) => { expect(set).toBe(sets[i]); });             // every set as given, the disc script runs
      expect(createGameDefaultSets(sets).every((set, i) => set === sets[i])).toBe(true);
      expect(firstArrivalFriendlyFire(st.state)).toBe(0);                      // the tie: no half-applied ruling
    }
    expect(CREATE_GAME_DEFAULT_SETS_UNMATCHED).toMatch(/not applied/);
  });

  it('the tie: the friendly-fire default is written on the first arrival only when the round time was applied', () => {
    expect(firstArrivalFriendlyFire('applied')).toBe(CREATE_GAME_FRIENDLY_FIRE_OWNER);
    for (const state of ['unmatched', 'absent', 'reading'] as const) expect(firstArrivalFriendlyFire(state)).toBe(0);
  });

  it('createGameDefaultSets: a set other than CREATE GAME is returned as it was (status absent); the reading value changes nothing', () => {
    expect(createGameDefaultSetsStatus([{ name: 'dlgMenu.rdr', anims: [] }]).state).toBe('absent');
    const sets: ZAnimRtSet[] = [{ name: 'dlgMenu.rdr', anims: [] }];
    expect(createGameDefaultSets(sets)[0]).toBe(sets[0]);
    const create: ZAnimRtSet[] = [{ name: CREATE_GAME, anims: [] }];
    expect(createGameDefaultSets(create, CREATE_GAME_ROUND_MINUTES_READING)[0]).toBe(create[0]);
  });
});

describe.skipIf(!HAVE)(`OT.R230 over the machine${HAVE ? '' : ' (no disc and no fixtures)'}`, () => {
  it('a fresh CREATE GAME shows ROUND TIME 4 minutes and FRIENDLY FIRE enabled; every other row default unchanged', async () => {
    const r = await screen();
    expect([r.m.createGameDefaults, r.warnings]).toEqual(['applied', []]);   // the disc or fixtures script matched; no warning
    expect(defaults(r)).toEqual(ownerDefaults(r));
    expect([r.text('RoundTimeVal'), r.text('FF_type_val')]).toEqual(['4 minutes', 'Friendly Fire is enabled.']);
    expect([r.text('NumPlayCountVal'), r.text('RoundCountVal'), r.text('passwd_toggle_val'), r.text('respawn_type_val'), r.text('EQ_limitsDesc')])
      .toEqual(['16', '11', 'NO', 'Respawn is disabled.', 'No limitations']);
  });

  it('every row stays choosable: ROUND TIME still cycles 4 to 10 and FRIENDLY FIRE still turns off', async () => {
    const r = await screen();
    r.go('RoundTime_btn');
    const seen: number[] = [];
    for (let i = 0; i < 7; i++) { r.press('CROSS', 4); seen.push(r.valve('RTimeValve') ?? -1); }
    expect(seen).toEqual([5, 6, 7, 8, 9, 10, 4]);
    r.go('FF_btn');
    r.press('CROSS', 4);
    expect([r.valve('mp_friendly_fire'), r.text('FF_type_val')]).toEqual([0, 'Friendly Fire is disabled.']);
  });

  it('the created room carries mp_max_round_time 240 and mp_friendly_fire 1 when the rows are left alone', async () => {
    const r = await screen({ reply: { status: 0, mediusWorldId: 7 } });
    r.go('gamename_btn');
    r.press('CROSS', 20);
    r.type('norm');
    await r.settle(10);
    r.go('SelectGames');
    r.press('CROSS', 10);
    r.press('CROSS', 8);                                                // row 0 at the opening: VIGILANCE
    r.press('SQUARE', 10);
    await r.settle(5);
    r.press('SQUARE', 10);
    for (let i = 0; i < 60 && r.created.length === 0; i++) await r.settle(1);
    expect(r.created.length).toBe(1);
    expect([r.created[0]!.valves['mp_max_round_time'], r.created[0]!.valves['mp_friendly_fire']]).toEqual([240, 1]);
    expect([r.created[0]!.valves['mp_max_rounds'], r.created[0]!.valves['mp_allow_respawn'], r.created[0]!.valves['EQlimit']]).toEqual([11, 0, 0]);
  });

  it('RESTORE DEFAULTS restores the owner defaults: 4 minutes and friendly fire on', async () => {
    const r = await screen();
    r.go('RoundTime_btn');
    r.press('CROSS', 4);                                                // 4 -> 5 minutes
    r.go('FF_btn');
    r.press('CROSS', 4);                                                // on -> off
    expect([r.valve('RTimeValve'), r.valve('mp_friendly_fire')]).toEqual([5, 0]);
    r.go('DefaultTourny');
    expect(r.focused()).toBe('DefaultTourny');
    r.press('CROSS', 6);
    expect(defaults(r)).toEqual(ownerDefaults(r));
    expect([r.text('RoundTimeVal'), r.text('FF_type_val'), r.text('DefaultStatusText')]).toEqual(['4 minutes', 'Friendly Fire is enabled.', 'Default']);
  });

  it('a player with saved settings keeps them on the next arrival (create_game_exit, init_cg_screen): no owner default over them', async () => {
    const r = await screen();
    r.go('RoundTime_btn');
    r.press('CROSS', 4);                                                // 4 -> 5 minutes
    r.go('FF_btn');
    r.press('CROSS', 4);                                                // on -> off
    await backAndAgain(r);
    expect([r.valve('CreateGameSettingsChanged'), r.valve('RTimeValve'), r.valve('mp_max_round_time'), r.valve('mp_friendly_fire')]).toEqual([1, 5, 300, 0]);
    expect([r.text('RoundTimeVal'), r.text('FF_type_val')]).toEqual(['5 minutes', 'Friendly Fire is disabled.']);
  });

  it('with the saved settings cleared (the briefing room join_game) the next arrival is a first arrival again: the owner defaults', async () => {
    const r = await screen();
    r.go('FF_btn');
    r.press('CROSS', 4);                                                // on -> off
    r.go('RoundTime_btn');
    r.press('CROSS', 4);                                                // 4 -> 5 minutes
    await back(r);
    expect(r.valve('CreateGameSettingsChanged')).toBe(1);                // saved by create_game_exit
    r.m.valves.set('CreateGameSettingsChanged', 0, r.m.valves.find('CreateGameSettingsChanged')!.type);   // as join_game clears it
    await again(r);
    expect(defaults(r)).toEqual(ownerDefaults(r));
  });
});
