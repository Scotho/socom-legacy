import { describe, expect, it } from 'vitest';
import { ValveStore, type ZAnimUiCommand } from '../../src/index';
import { Popup, POPUP_BUTTON_SLOTS, POPUP_COMMAND_SIZE, POPUP_LOBBY_TALK_END_ANIM, POPUP_LOBBY_TALK_MENU, POPUP_RECORD_AT, type PopupHost } from '../../src/popup/index';
import { textFace } from '../text/fixtures';

/**
 * LATER 1777 LOBBY-TALK-STICKS (simulation track; reading, pending review; atlas-parity's L378 read of the r0004 export,
 * agent-mail V0435-READS/xa/V0435-L378-L138/l378-popup-voice-4a.md). r0004's popup command (`CPopUpDialog::TickZAnimCmd`
 * r0004:0x0038bd20) runs three menu-name tests after the record's offsets and flags and before the buttons
 * (D4:L289277-289320). LATER 1768 ports the first and the third (+0xbe8, +0xbe9). The second (D4:L289293-289304): when
 * the running menu (`r0004:0x003884e0`, its name compared case-insensitively by `FUN_00198b80`) is `dlgGameLobby.rdr`
 * (0x424f00) and the voice object's talk flag (`CZNetVoice` +0x4a, `DAT_0045eae8`) is set, the lobby's
 * `do_team_button_up` (0x424f20) is run (`FUN_0026ae20(0x441570, ..., 0)`, `FUN_002743c0(that, 0)`): `VCButton(0T)` and
 * `ChatIconReset`, the talk ended as CIRCLE's release ends it. Any popup, whatever its animation. r0001's command goes
 * from the flags straight to the buttons (D:L266854-266859): no such step. The record is built by hand in the disc's
 * shape, as `popupCrossNetError.test.ts` builds it.
 */

const NAMES = ['NA', 'popupOp.tif', 'active_back.tif', 'pop_butt.tif', 'AreYouSure'];
const N = (s: string): number => NAMES.indexOf(s);

function popupCmd(anim: string, keep = true): ZAnimUiCommand {
  const bytes = new Uint8Array(POPUP_COMMAND_SIZE);
  const dv = new DataView(bytes.buffer);
  const at = POPUP_RECORD_AT;
  bytes[4] = 1;
  dv.setInt16(at + 2, 793, true);
  bytes[at + 4] = N('popupOp.tif');
  dv.setInt32(at + 8, 150, true); dv.setInt32(at + 12, 180, true); dv.setInt32(at + 16, 130, true); dv.setInt32(at + 20, 340, true);
  dv.setInt32(at + 24, 45, true); dv.setInt32(at + 28, 25, true); dv.setFloat32(at + 32, 1, true);
  [128, 128, 128].forEach((c, i) => dv.setInt32(at + 36 + 4 * i, c, true));
  bytes[at + 65] = keep ? 1 : 0; bytes[at + 66] = 1; bytes[at + 67] = N('AreYouSure');
  POPUP_BUTTON_SLOTS.forEach((b, k) => {
    const o = at + b;
    bytes[o] = N('active_back.tif'); bytes[o + 1] = N('pop_butt.tif'); bytes[o + 2] = N('pop_butt.tif');
    dv.setInt32(o + 4, k === 0 ? 225 : 65, true); dv.setInt32(o + 8, 90, true); dv.setInt32(o + 12, 50, true); dv.setInt32(o + 16, 25, true);
    bytes[o + 20] = 255; dv.setInt16(o + 22, k === 0 ? 246 : 253, true);
    dv.setFloat32(o + 72, Math.fround(0.9), true);
  });
  return { anim, sequence: 'NA', nodeIndex: 1, node: 'POPUP', opcodeByte: 0, fn: null, arg: 'NA', loc: 0, bytes };
}

const host: PopupHost = { sound: () => undefined };

/** A popup on `dialog` with the voice's talk flag `talking`; `ran` the animations it asked for, each with what stood at that moment. */
const make = (dialog: string | null, talking: boolean, hooks = true) => {
  const face = textFace(), valves = new ValveStore();
  const ran: { name: string; argument: string | null; keep: boolean; valve: boolean }[] = [];
  let popup!: Popup;
  popup = new Popup({
    face: (n) => (n === 'font_t' ? face : null), font: 'font_t', captions: null, uiVars: null, valves,
    locText: (id) => ({ 793: 'A B C', 246: 'A', 253: 'B' } as Record<number, string>)[id] ?? null, name: (_c, i) => NAMES[i] ?? null,
    hasTexture: () => true, dialog: () => dialog,
    ...(hooks ? {
      talkFlag: () => talking,
      animation: (name: string, argument: string | null) => { ran.push({ name, argument, keep: popup.keep, valve: valves.find('AreYouSure') !== undefined }); return true; },
    } : {}),
  });
  popup.show(host);
  return { popup, ran };
};

describe('LATER 1777: a popup over the GAME LOBBY ends a talk under way (r0004 TickZAnimCmd D4:L289293-289304)', () => {
  it('the constants are the strings at 0x424f00 and 0x424f20', () => {
    expect([POPUP_LOBBY_TALK_MENU, POPUP_LOBBY_TALK_END_ANIM]).toEqual(['dlgGameLobby.rdr', 'do_team_button_up']);
  });

  it('RED: dlgGameLobby.rdr with the talk flag set -- do_team_button_up runs once, after the flags and before the buttons, whatever the popup', () => {
    for (const anim of ['OnNetError', 'leave_game_anim', 'Enable_SM_Launch']) {
      const { popup, ran } = make('dlgGameLobby.rdr', true);
      popup.command(popupCmd(anim));
      expect(ran, anim).toEqual([{ name: 'do_team_button_up', argument: null, keep: true, valve: false }]);
    }
  });

  it('the menu name is compared without case (FUN_00198b80)', () => {
    const { popup, ran } = make('DLGGAMELOBBY.RDR', true);
    popup.command(popupCmd('leave_game_anim'));
    expect(ran.map((r) => r.name)).toEqual(['do_team_button_up']);
  });

  it('nothing with the talk flag clear, on another menu (the ARMORY too), or with no running menu', () => {
    for (const [dialog, talking] of [['dlgGameLobby.rdr', false], ['dlg_equipment_mp.rdr', true], ['dlgMPBriefingRoom.rdr', true], [null, true]] as const) {
      const { popup, ran } = make(dialog, talking);
      popup.command(popupCmd('OnNetError'));
      expect(ran, `${dialog} ${talking}`).toEqual([]);
    }
  });

  it('a context with neither hook (a tool, the boot popup) applies the record as before', () => {
    const { popup } = make('dlgGameLobby.rdr', true, false);
    expect(popup.command(popupCmd('leave_game_anim'))).toEqual({ answer: true });
    expect(popup.keep).toBe(true);
  });

  it('each command asks again: a second popup command while the flag stays set runs it again (the original tests at every command)', () => {
    const { popup, ran } = make('dlgGameLobby.rdr', true);
    popup.command(popupCmd('a'));
    popup.command(popupCmd('b'));
    expect(ran.length).toBe(2);
  });
});
