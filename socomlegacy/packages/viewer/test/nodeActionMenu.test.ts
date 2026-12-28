import { describe, expect, it } from 'vitest';
import { noInput, type PadButton } from '../src/gamepad';
import {
  NODEACTION_HELP_PLACEHOLDER, NODEACTION_ROOT, PLAYER_TREE_ORDER, ROOT_ORDER, ROOTS, rootEnabled, TauntMenu, type NodeActionRow,
} from '../src/tauntMenu';
import { tauntLayout } from '../src/tauntLayout';
import { TalkInput, VOICE_TALK_LOCKOUT_READING, type TalkOptions } from '../src/voice/talkInput';
import { mountTaunts } from '../src/matchTaunts';
import type { SoundData } from '../src/soundData';
import {
  ACTION_TEAM_GATE_READING, ACTION_TEAM_MASK_ALL, ACTION_TEAM_SWAP_PLACEHOLDER, ACTION_TEAM_WORDS, actionRecordsOf, actionTeamAllows,
  actionTeamMask, NODEACTION_ROWS, TCM_ROW_TYPE_PLACEHOLDER, tcmRows, VALVE_LOCKED, type MapAction,
} from '../src/mapActions';
import { ACTION_ICONS, ACTION_PROMPT_COLOUR, actionCaptionOf, Hud, MAP_ACTION_PROMPTS, promptOfBitmap } from '../src/hud';

/**
 * Lane SJ cards R3 and R9 (research 174 section 10; reading, pending review, and SUJO-RADIO-r0004 as reported): the radio
 * is a menu. A press on a tcm action record opens the command menu on its NODEACTION root (`FUN_00592d50` D:L452013-452014
 * sets the ask; `FUN_002359a0` D:L84223-84265 opens and enters the root), whose rows are the map tcm records in load order,
 * at most eight, labelled by their descriptors (`FUN_00236260` D:L84483-84512), each enabled by `FUN_0022ef10`
 * (D:L81181-81211); a row picked runs ITS record (`FUN_0022f000` D:L81226-81238). The prompt is the record icon
 * (`action_helo.tif`) and the map root name, greyed and UNAVAILABLE for a player the team mask refuses (`FUN_0021f210`
 * D:L73955-73959, `FUN_00220350` D:L74401-74403).
 */

/** A tcm radio record as `readMapActions` makes it (Sujo `radio_call_1/2`: SWITCH, team 0, range 30, `action_helo.tif`). */
const radio = (node: string, descriptor: string, o: Partial<MapAction> = {}): MapAction => ({
  node, path: `worldmodel/radio_strike/radio_call/${node}`, type: 'SWITCH', typeCode: 2, valve: `v_${node}`, anims: [`anim_${node}`], team: 0, teams: [0],
  range: 30, elevation: -1, points: 0, bitmap: 'action_helo.tif', descriptor, tcm: true, at: [0, 0, 0], ...o,
});
const door: MapAction = {
  node: 'door', path: 'worldmodel/door', type: 'DOOR', typeCode: 0, valve: 'door', anims: ['swing'], team: null, range: 30, elevation: -1,
  points: 0, bitmap: 'action_door_open.tif', descriptor: '', at: [0, 0, 0],
};
const WHISKEY = radio('radio_call_1', 'AIRSTRIKE ON WHISKEY');
const FOXTROT = radio('radio_call_2', 'AIRSTRIKE ON FOXTROT');
const free = { refusal: () => null, valve: () => 0 };

describe('the team mask (FUN_00533c10 D:L400723-400762; FUN_002b49f0 D:L157059; FUN_00592d50 D:L452008)', () => {
  it('no team entry is every bit; each entry sets its bit; a value out of 0..31 is returned as the mask', () => {
    expect(ACTION_TEAM_MASK_ALL).toBe(0xffffffff);
    expect(actionTeamMask({})).toBe(0xffffffff);
    expect(actionTeamMask({ teams: [0] })).toBe(1);
    expect(actionTeamMask({ teams: [8] })).toBe(0x100);
    expect(actionTeamMask({ teams: [0, 8] })).toBe(0x101);
    expect(actionTeamMask({ teams: [31] })).toBe(0x80000000);
    expect(actionTeamMask({ teams: [] })).toBe(0);
    expect(actionTeamMask({ teams: [0, 40, 8] })).toBe(40);
    expect(actionTeamMask({ teams: [0, -1] })).toBe(0xffffffff);
    expect(ACTION_TEAM_SWAP_PLACEHOLDER).toBe('unswapped');
  });

  it('the gate is the mask AND the player team word, non-zero; the words are the seats words; no team is never held', () => {
    expect(ACTION_TEAM_WORDS).toEqual({ seal: 0x40000001, terrorist: 0x80000100 });
    expect([actionTeamAllows({ teams: [0] }, 'seal'), actionTeamAllows({ teams: [0] }, 'terrorist')]).toEqual([true, false]);
    expect([actionTeamAllows({ teams: [8] }, 'seal'), actionTeamAllows({ teams: [8] }, 'terrorist')]).toEqual([false, true]);
    expect([actionTeamAllows({}, 'seal'), actionTeamAllows({}, 'terrorist')]).toEqual([true, true]);
    expect([actionTeamAllows({ teams: [30] }, 'seal'), actionTeamAllows({ teams: [31] }, 'terrorist')]).toEqual([true, true]);
    expect([actionTeamAllows({ teams: [0] }, null), actionTeamAllows({ teams: [8] }, undefined)]).toEqual([true, true]);
    expect(ACTION_TEAM_GATE_READING).toMatch(/mask/);
  });

  it('the reader keeps every team entry in file order, an absent key none (the first value still on team)', () => {
    const records = actionRecordsOf([['actions', [
      ['node', ['a'], 'type', ['SWITCH'], 'team', ['0', '8'], 'tcm', ['1'], 'descriptor', ['AIRSTRIKE ON WHISKEY']],
      ['node', ['b'], 'type', ['SWITCH'], 'team', ['8']],
      ['node', ['c'], 'type', ['SWITCH']],
    ]]]);
    expect(records.map((r) => [r.node, r.team, r.teams ?? null])).toEqual([['a', 0, [0, 8]], ['b', 8, [8]], ['c', null, null]]);
    expect('teams' in records[2]!).toBe(false);
  });
});

describe('the NODEACTION rows (FUN_002b4cd0 D:L157147-157162; FUN_00236260 D:L84483-84512; FUN_0022ef10 D:L81181-81211)', () => {
  it('the tcm records in load order, labelled by their descriptors, other records left out', () => {
    const rows = tcmRows([door, WHISKEY, FOXTROT], { current: WHISKEY, team: 'seal', ...free });
    expect(rows).toEqual([
      { action: 1, label: 'AIRSTRIKE ON WHISKEY', enabled: true },
      { action: 2, label: 'AIRSTRIKE ON FOXTROT', enabled: true },
    ]);
    expect(tcmRows([door], { current: door, team: 'seal', ...free })).toEqual([]);
  });

  it('at most eight rows, the first eight tcm records', () => {
    expect(NODEACTION_ROWS).toBe(8);
    const many = Array.from({ length: 10 }, (_, i) => radio(`r${i}`, `ROW ${i}`));
    const rows = tcmRows(many, { current: many[0]!, team: 'seal', ...free });
    expect(rows.map((r) => r.action)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('enabled only while the current action is a tcm record; refused by the mask, a running program, a spent one shot, valve 99', () => {
    const list = [door, WHISKEY, FOXTROT];
    const on = (o: Partial<Parameters<typeof tcmRows>[1]>) => tcmRows(list, { current: WHISKEY, team: 'seal', ...free, ...o }).map((r) => r.enabled);
    expect(on({})).toEqual([true, true]);
    expect(on({ current: null })).toEqual([false, false]);                      // nothing under the reticle
    expect(on({ current: door })).toEqual([false, false]);                      // a current action that is not tcm
    expect(on({ current: FOXTROT })).toEqual([true, true]);                     // either radio offers both rows
    expect(on({ team: 'terrorist' })).toEqual([false, false]);                  // team 0: the mask refuses the Terrorist
    expect(on({ refusal: (i) => (i === 1 ? 'busy' : null) })).toEqual([false, true]);
    expect(on({ refusal: (i) => (i === 2 ? 'used' : null) })).toEqual([true, false]);
    expect(on({ valve: (v) => (v === 'v_radio_call_1' ? VALVE_LOCKED : 0) })).toEqual([false, true]);
    expect(on({ valve: (v) => (v === 'v_radio_call_1' ? 1 : 0) })).toEqual([true, true]);
  });

  it('the type test of FUN_00594350 (D:L452696-452734): ACT_BREACH refused, MPBOMB and SATCHEL held off as not read, the rest pass', () => {
    const typed = (typeCode: number) => tcmRows([radio('t', 'T', { typeCode })], { current: WHISKEY, team: 'seal', ...free })[0]!.enabled;
    expect([0, 1, 2, 3, 7, 8].map(typed)).toEqual([true, true, true, true, true, true]);
    expect([4, 5, 6].map(typed)).toEqual([false, false, false]);
    expect(TCM_ROW_TYPE_PLACEHOLDER).toMatch(/refused/);
  });
});

describe('the NODEACTION root in the command menu (FUN_00232bc0 D:L83577-83585; FUN_002344e0 D:L83757-83765)', () => {
  /** A menu with the node-action rows `rows` (null: the map has none), the map root name `name`, and the ask flag. */
  const rig = (o: { rows: NodeActionRow[] | null; name?: string | null }) => {
    const picked: number[] = [], sounds: string[] = [];
    const state = { rows: o.rows, name: o.name === undefined ? 'CALL AIRSTRIKE' : o.name, asked: false };
    const m = new TauntMenu({
      send: () => {}, custom: () => [], sound: (s) => { sounds.push(s); }, unsupported: () => {},
      nodeAction: () => (state.rows ? { root: state.name, rows: state.rows } : null),
      takeNodeActionAsk: () => { const a = state.asked; state.asked = false; return a; },
    });
    let t = 0;
    const step = (held: PadButton[]) => m.frame(t += .25, new Set(held), true);
    const press = (b: PadButton) => { step([b]); step([]); };
    return { m, step, press, picked, sounds, state, at: () => t };
  };
  const row = (picked: number[], action: number, label: string, enabled = true): NodeActionRow => ({ label, enabled, key: `nodeaction:${action}`, pick: () => { picked.push(action); } });

  it('the root is the tree first, bound to the actor enable, its literal NODEACTION ROOT; the peers after it as before', () => {
    expect(NODEACTION_ROOT).toBe(6);
    expect(ROOTS[NODEACTION_ROOT]).toBe('NODEACTION ROOT');
    expect(PLAYER_TREE_ORDER).toEqual([NODEACTION_ROOT, ...ROOT_ORDER]);
    expect([rootEnabled(NODEACTION_ROOT, { alive: true, spectator: false }), rootEnabled(NODEACTION_ROOT, { alive: false, spectator: false })]).toEqual([true, false]);
  });

  it('drawn only while one of its rows is enabled: none on a map without tcm records, none away from a radio', () => {
    const none = rig({ rows: null });
    none.press('Circle');
    expect([none.m.state().roots, none.m.state().root]).toEqual([[0, 1, 2, 4], 0]);
    const away = rig({ rows: [row([], 1, 'AIRSTRIKE ON WHISKEY', false), row([], 2, 'AIRSTRIKE ON FOXTROT', false)] });
    away.press('Circle');
    expect(away.m.state().roots).toEqual([0, 1, 2, 4]);
  });

  it('at a radio a Circle tap opens on it first, labelled with the map root name; its help line is the label too', () => {
    const r = rig({ rows: [row([], 1, 'AIRSTRIKE ON WHISKEY'), row([], 2, 'AIRSTRIKE ON FOXTROT')] });
    r.press('Circle');
    expect([r.m.state().roots, r.m.state().root, r.m.state().nodeActionLabel]).toEqual([[NODEACTION_ROOT, 0, 1, 2, 4], NODEACTION_ROOT, 'CALL AIRSTRIKE']);
    const items = tauntLayout(r.m.state(), [], 0).filter((i) => i.kind === 'text').map((i) => (i as { text: string }).text);
    expect(items[0]).toBe('CALL AIRSTRIKE');
    expect(items.at(-1)).toBe('CALL AIRSTRIKE');
    expect(NODEACTION_HELP_PLACEHOLDER).toBe('the label');
    // Without a root name in mission.rdr the node keeps its own text (D:L83648-83651 skip the rewrite).
    const bare = rig({ rows: [row([], 1, 'ROW')], name: null });
    bare.press('Circle');
    expect(bare.m.state().nodeActionLabel).toBe('NODEACTION ROOT');
  });

  it('a tcm press asks: the next frame opens the menu with the cursor on the root and enters it, the first row selected; nothing picked', () => {
    const picked: number[] = [];
    const r = rig({ rows: [row(picked, 1, 'AIRSTRIKE ON WHISKEY'), row(picked, 2, 'AIRSTRIKE ON FOXTROT')] });
    r.state.asked = true;
    r.step([]);
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth, r.m.state().row]).toEqual([true, NODEACTION_ROOT, 1, 0]);
    expect(r.m.state().columns.map((c) => c.rows.map((x) => x.label))).toEqual([['AIRSTRIKE ON WHISKEY', 'AIRSTRIKE ON FOXTROT']]);
    expect(r.sounds).toEqual(['.TCM_SELECT']);
    expect(picked).toEqual([]);
    expect(r.state.asked).toBe(false);
  });

  it('a pick runs the row own record, not the one under the reticle, and closes the menu', () => {
    const picked: number[] = [];
    const r = rig({ rows: [row(picked, 1, 'AIRSTRIKE ON WHISKEY'), row(picked, 2, 'AIRSTRIKE ON FOXTROT')] });
    r.state.asked = true;
    r.step([]);
    r.press('Down');
    r.press('Cross');
    expect([picked, r.m.isOpen()]).toEqual([[2], false]);
  });

  it('a disabled row is not drawn (FUN_00230870 D:L82151), the enabled ones keep their order', () => {
    const picked: number[] = [];
    const r = rig({ rows: [row(picked, 1, 'AIRSTRIKE ON WHISKEY', false), row(picked, 2, 'AIRSTRIKE ON FOXTROT')] });
    r.state.asked = true;
    r.step([]);
    expect(r.m.state().columns[0]!.rows.map((x) => x.label)).toEqual(['AIRSTRIKE ON FOXTROT']);
    r.press('Cross');
    expect(picked).toEqual([2]);
  });

  it('the ask waits out the close hold (the timer at D:L84222) and is not lost', () => {
    const r = rig({ rows: [row([], 1, 'AIRSTRIKE ON WHISKEY')] });
    r.press('Circle'); r.press('Triangle');
    expect(r.m.isOpen()).toBe(false);
    r.state.asked = true;
    r.m.frame(r.at() + .05, new Set(), true);
    expect([r.m.isOpen(), r.state.asked]).toEqual([false, true]);
    r.m.frame(r.at() + .5, new Set(), true);
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth]).toEqual([true, NODEACTION_ROOT, 1]);
  });

  /**
   * LANE SJ-CARRY round 6 (the second reader's r5 item 1): `FUN_002360d0` hands the menu's tick to `FUN_002359a0`, the
   * only reader of the ask, in its idle state 4 alone (D:L84402-84417; an open menu is state 1, `FUN_00235d40`,
   * D:L84403-84405). The ask's bit 0x4 of `DAT_004365dc` is set only by the press (`FUN_00592d50` D:L452014) and cleared
   * only by that reader (D:L84265), so an ask made while another submenu is open leaves that menu alone, stays set, and
   * is taken on the first idle frame with the timers out -- kept even when the radio is let go meanwhile.
   */
  const openTaunts = (r: ReturnType<typeof rig>) => {
    r.press('Circle');                                                         // opens on NODEACTION, at the top
    r.press('Down'); r.press('Down');                                          // TACTICAL ORDERS, then TAUNTS
    r.press('Cross');                                                          // TAUNTS entered
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth]).toEqual([true, 1, 1]);
  };

  it('an ask while another submenu is open leaves it open and stays pending; taken on the first idle frame past the close hold', () => {
    const r = rig({ rows: [row([], 1, 'AIRSTRIKE ON WHISKEY'), row([], 2, 'AIRSTRIKE ON FOXTROT')] });
    openTaunts(r);
    r.state.asked = true;
    r.step([]); r.step([]);
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth, r.state.asked]).toEqual([true, 1, 1, true]);
    r.press('Triangle');                                                       // back to the top
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth, r.state.asked]).toEqual([true, 1, 0, true]);
    r.press('Triangle');                                                       // closed: the 0.3 s hold
    expect([r.m.isOpen(), r.state.asked]).toEqual([false, true]);
    r.step([]);                                                                // +0.25 s: inside the hold
    expect([r.m.isOpen(), r.state.asked]).toEqual([false, true]);
    r.step([]);                                                                // +0.5 s: idle, the hold out
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth, r.m.state().row, r.state.asked]).toEqual([true, NODEACTION_ROOT, 1, 0, false]);
  });

  it('the radio let go while the submenu is open: the ask is still kept (cleared only at D:L84265) and taken at idle', () => {
    const r = rig({ rows: [row([], 1, 'AIRSTRIKE ON WHISKEY'), row([], 2, 'AIRSTRIKE ON FOXTROT')] });
    openTaunts(r);
    r.state.asked = true;
    r.step([]);
    r.state.rows = [row([], 1, 'AIRSTRIKE ON WHISKEY', false), row([], 2, 'AIRSTRIKE ON FOXTROT', false)];   // walked away
    r.step([]);
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth, r.state.asked]).toEqual([true, 1, 1, true]);
    r.press('Triangle'); r.press('Triangle');
    r.step([]); r.step([]);
    // Taken: the menu opens (`FUN_00235440`), its NODEACTION root not drawn, so the cursor stays on the opening's root.
    expect([r.m.isOpen(), r.m.state().roots.includes(NODEACTION_ROOT), r.state.asked]).toEqual([true, false, false]);
  });

  /**
   * LANE SJ-CARRY round 5 (the second reader's r4 item 1): the ask is read only by `FUN_002359a0`, which the menu's tick
   * runs in its idle state 4 alone (`FUN_002360d0` D:L84415-84416; route A's talk is state 5, D:L84418-84436), and which
   * reads the ask only with the SHARED TeamCommand timer +0xdb4 out (D:L84222-84223) -- the port's `TalkInput` `lockUntil`,
   * set by a talk's end to 1.3 s (D:L84430-84432). The ask's flag is cleared only inside that branch (D:L84265), so an
   * ask made inside the timer stays set: kept pending, then taken. The talk input's real menu, 60 frames a second.
   */
  const talkRig = () => {
    const state = { asked: false };
    const input = new TalkInput({
      send: () => {}, custom: () => [], sound: () => {}, unsupported: () => {},
      nodeAction: () => ({ root: 'CALL AIRSTRIKE', rows: [row([], 1, 'AIRSTRIKE ON WHISKEY'), row([], 2, 'AIRSTRIKE ON FOXTROT')] }),
      takeNodeActionAsk: () => { const a = state.asked; state.asked = false; return a; },
    });
    const o: TalkOptions = { phase: 'round', preset: 'Default', runAndTalk: false, menuAllowed: true, talkAllowed: true, lateJoiner: false, padPresent: true, focused: true };
    let i = 0;
    const hold = (buttons: PadButton[], seconds: number) => {
      const out: { t: number; talk: boolean; open: boolean; asked: boolean }[] = [];
      for (let n = Math.max(1, Math.round(seconds * 60)); n > 0; n--) {
        i++;
        const t = i / 60;
        const f = input.frame(t, new Set(buttons), o);
        out.push({ t, talk: f.talk, open: input.menu.isOpen(), asked: state.asked });
      }
      return out;
    };
    return { menu: input.menu, state, hold };
  };

  it('a radio press right after a talk waits out the shared TeamCommand timer (1.3 s), kept pending, then opens on NODEACTION', () => {
    const r = talkRig();
    expect(r.hold(['Circle'], .5).some((f) => f.talk)).toBe(true);
    const end = r.hold([], 1 / 60)[0]!;                                        // the release: the talk ends, +0xdb4 = 1.3 s
    expect([end.talk, end.open]).toEqual([false, false]);
    r.state.asked = true;                                                      // the radio pressed the next frame
    const inLock = r.hold([], VOICE_TALK_LOCKOUT_READING.teamCommand - 2 / 60);
    expect(inLock.filter((f) => f.open || !f.asked).map((f) => +(f.t - end.t).toFixed(3))).toEqual([]);
    const after = r.hold([], 4 / 60);
    const opened = after.find((f) => f.open)!;
    expect(opened.t - end.t).toBeGreaterThan(VOICE_TALK_LOCKOUT_READING.teamCommand - 1 / 120);
    expect(opened.t - end.t).toBeLessThan(VOICE_TALK_LOCKOUT_READING.teamCommand + 2 / 60);
    expect([r.menu.state().root, r.menu.state().depth, r.menu.state().row, r.state.asked]).toEqual([NODEACTION_ROOT, 1, 0, false]);
  });

  it('a radio press while TeamCommand talks is not read (state 5) and does not end the talk; it waits for the end and the timer', () => {
    const r = talkRig();
    r.hold(['Circle'], .5);
    r.state.asked = true;
    const during = r.hold(['Circle'], .5);
    expect(during.filter((f) => !f.talk || f.open || !f.asked).map((f) => f.t)).toEqual([]);
    const end = r.hold([], 1 / 60)[0]!;
    const inLock = r.hold([], VOICE_TALK_LOCKOUT_READING.teamCommand - 2 / 60);
    expect([end.open, inLock.some((f) => f.open), inLock.every((f) => f.asked)]).toEqual([false, false, true]);
    r.hold([], 4 / 60);
    expect([r.menu.isOpen(), r.menu.state().root, r.menu.state().depth, r.state.asked]).toEqual([true, NODEACTION_ROOT, 1, false]);
  });

  /**
   * LANE SJ-CARRY round 7 (the second reader's r6 item 1; `RADIO_ASK_KEPT_READING`): the ask's bit is cleared only by its
   * reader (`FUN_002359a0` D:L84265), so a refused frame -- another screen over the menu (the inventory, the ARMORY,
   * WEAPON EXCHANGE, the loading hold), the round's screens -- reads nothing and clears nothing: the ask waits for the
   * first allowed idle frame with the timers out. Was: 'a refused gate drops the ask'.
   */
  it('a refused gate keeps the ask, taken on the first allowed idle frame; a spectator tree holds no NODEACTION root', () => {
    const r = rig({ rows: [row([], 1, 'AIRSTRIKE ON WHISKEY')] });
    r.state.asked = true;                                                      // eligible at once: idle, no hold
    for (const t of [1, 1.1, 1.2]) r.m.frame(t, new Set(), false);             // a screen over the menu
    expect([r.m.isOpen(), r.state.asked]).toEqual([false, true]);
    r.m.frame(1.3, new Set(), true);                                           // the screen closed
    expect([r.m.isOpen(), r.m.state().root, r.m.state().depth, r.state.asked]).toEqual([true, NODEACTION_ROOT, 1, false]);
    const watcher = new TauntMenu({
      send: () => {}, custom: () => [], sound: () => {}, unsupported: () => {}, role: () => ({ alive: false, spectator: true }),
      nodeAction: () => ({ root: 'CALL AIRSTRIKE', rows: [row([], 1, 'AIRSTRIKE ON WHISKEY')] }),
    });
    watcher.frame(0, new Set(['Circle']), true); watcher.frame(.1, new Set(), true);
    expect(watcher.state().roots).toEqual([2]);
  });
});

describe('LANE SJ-CARRY round 7: a pending radio ask survives a temporary refusal; the match\'s end clears it (RADIO_ASK_KEPT_READING)', () => {
  const row = (action: number, label: string): NodeActionRow => ({ label, enabled: true, key: `nodeaction:${action}`, pick: () => {} });

  it('an ask inside the close hold, a screen over the menu past the hold\'s end: kept, and taken on the first allowed idle frame', () => {
    const state = { asked: false };
    const m = new TauntMenu({
      send: () => {}, custom: () => [], sound: () => {}, unsupported: () => {},
      nodeAction: () => ({ root: 'CALL AIRSTRIKE', rows: [row(1, 'AIRSTRIKE ON WHISKEY')] }),
      takeNodeActionAsk: () => { const a = state.asked; state.asked = false; return a; },
    });
    m.frame(0, new Set(['Circle']), true); m.frame(.1, new Set(), true);    // a tap: open
    m.frame(.2, new Set(['Triangle']), true); m.frame(.3, new Set(), true);  // closed at 0.3: held to 0.6
    expect(m.isOpen()).toBe(false);
    state.asked = true;                                                      // the radio pressed inside the hold
    for (const t of [.35, .4, .5, .7, .9]) m.frame(t, new Set(), false);     // the inventory opens, over the hold's end
    expect([m.isOpen(), state.asked]).toEqual([false, true]);
    m.frame(1, new Set(), true);                                             // the inventory closed
    expect([m.isOpen(), m.state().root, m.state().depth, state.asked]).toEqual([true, NODEACTION_ROOT, 1, false]);
  });

  /** The match's taunts part (`../src/matchTaunts`) with the radio's hooks, a screen over the menu and the round's screens. */
  const match = () => {
    let now = 0;
    const flags = { other: false, screen: false, asked: false };
    const gate = { inMatch: true, alive: true, cameraOnSelf: true, spectator: false };
    const net = { client: { id: 2, send: () => {} }, gate: () => gate, screenUp: () => flags.screen };
    const t = mountTaunts({
      net: () => net as never, hud: { postMessage: () => {} }, audio: { play: () => null, playStream: () => null } as never,
      custom: () => [], otherMenu: () => flags.other, release: () => {}, clock: () => now,
      nodeAction: () => ({ root: 'CALL AIRSTRIKE', rows: [row(1, 'AIRSTRIKE ON WHISKEY')] }),
      takeNodeActionAsk: () => { const a = flags.asked; flags.asked = false; return a; },
    });
    t.setData({ taunts: { defaults: ['a', 'b', 'c', 'd', 'e'], captions: {}, vocals: { seal: [], terrorist: [] } } } as unknown as SoundData);
    const idle = (s: number): void => { for (let i = 0; i < Math.max(1, Math.round(s * 60)); i++) { now += 1 / 60; t.pad(new Set(), noInput()); } };
    idle(.5);
    return { t, flags, idle };
  };

  it('in a match: the ask under another screen (otherMenu) and under the round\'s screens is kept, then taken once they close', () => {
    const a = match();
    a.flags.other = true; a.flags.asked = true;
    a.idle(.5);
    expect([a.t.menu.isOpen(), a.flags.asked]).toEqual([false, true]);
    a.flags.other = false;
    a.idle(2 / 60);
    expect([a.t.menu.isOpen(), a.t.menu.state().root, a.t.menu.state().depth, a.flags.asked]).toEqual([true, NODEACTION_ROOT, 1, false]);
    // The round's screens refuse the menu but not the talk (`../src/matchTaunts` OBF-31): the ask is not taken there either.
    const b = match();
    b.flags.screen = true; b.flags.asked = true;
    b.idle(.5);
    expect([b.t.menu.isOpen(), b.flags.asked]).toEqual([false, true]);
    b.flags.screen = false;
    b.idle(2 / 60);
    expect([b.t.menu.isOpen(), b.t.menu.state().root, b.flags.asked]).toEqual([true, NODEACTION_ROOT, false]);
  });

  it('the end of the match clears it (the port\'s housekeeping): the part disposed, or its map\'s data dropped', () => {
    const a = match();
    a.flags.other = true; a.flags.asked = true;
    a.idle(.2);
    expect(a.flags.asked).toBe(true);
    a.t.dispose();
    expect(a.flags.asked).toBe(false);
    const b = match();
    b.flags.other = true; b.flags.asked = true;
    b.idle(.2);
    expect(b.flags.asked).toBe(true);
    b.t.setData(null);
    expect(b.flags.asked).toBe(false);
  });
});

describe('the radio prompt (card R9: FUN_002209c0 D:L74562-74581; FUN_0021f210 D:L73955-73959; FUN_00220350 D:L74401-74416)', () => {
  it('the record bitmap action_helo.tif is the helo prompt, green, a map action record the mask may grey', () => {
    expect(ACTION_ICONS.helo).toBe('action_helo.tif');
    expect(promptOfBitmap('Action_Helo.tif')).toBe('helo');
    expect(ACTION_PROMPT_COLOUR.helo).toBe('green');
    expect(MAP_ACTION_PROMPTS.has('helo')).toBe(true);
  });

  it('captioned with the map root name; UNAVAILABLE and grey for a player the mask refuses', () => {
    expect(actionCaptionOf({ prompt: 'helo', caption: 'CALL AIRSTRIKE' }, null)).toBe('CALL AIRSTRIKE');
    expect(actionCaptionOf({ prompt: 'helo', caption: 'CALL AIRSTRIKE', allowed: false }, null)).toBe('UNAVAILABLE');
    const hud = new Hud();
    hud.setNearbyAction([{ prompt: 'helo', caption: 'CALL AIRSTRIKE', allowed: actionTeamAllows({ teams: [0] }, 'terrorist') }]);
    expect(hud.state().model).toMatchObject({ action: 'helo', actionColour: 'grey', actionCaption: 'UNAVAILABLE' });
    hud.setNearbyAction([{ prompt: 'helo', caption: 'CALL AIRSTRIKE', allowed: actionTeamAllows({ teams: [0] }, 'seal') }]);
    expect(hud.state().model).toMatchObject({ action: 'helo', actionColour: 'green', actionCaption: 'CALL AIRSTRIKE' });
  });
});
