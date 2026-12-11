import { describe, expect, it } from 'vitest';
import { ValveStore, type ZAnimUiCommand } from '../../src/index';
import { widgetPad } from '../../src/widgets/index';
import { Popup, POPUP_BUTTON_SLOTS, POPUP_COMMAND_SIZE, POPUP_NET_ERROR_SUSPEND_S, POPUP_RECORD_AT, type PopupHost, type PopupSound } from '../../src/popup/index';
import { textFace } from '../text/fixtures';
import { DialogPartsHost } from '../../src/screens/dialogParts';

/**
 * LATER 1768 POPUP-CROSS (simulation track; reading, pending review; the main controller's read from the r0004 bytes,
 * agent-mail/planning/mega-2026-11-28-reviews/1768-POPUP-READ.md, atlas lead L376). r0004's popup command
 * (`CPopUpDialog::TickZAnimCmd` r0004:0x0038bd20, D4:L289280-289320) sets two bytes from the current menu's name and the
 * running animation's: +0xbe8 when the menu is `dlgNetConnect.rdr` and the animation `OnNetError` (kept for the popup's life), +0xbe9
 * (cleared on every command) when the menu is `dlgGameLobby.rdr` or `dlg_equipment_mp.rdr` and the animation
 * `OnNetError`. Its input (`CPopUpDialog::HandlePad` r0004:0x0038ee40, D4:L290955-290965), CROSS on a popup with a valve:
 * with +0xbe8, `RebootAfterError` (r0004:0x0022ed10: the relaunch with `--menu_state dlgAfterErrorReboot.rdr`) and
 * return, no answer written; with +0xbe9, clear it, `SuspendMenuInput` 3.0 s on the menu (`FUN_001f3bb0`, research 116
 * R116.8-9), then the answer as before. r0001's HandlePad has neither (D:L268476-268549). The record is built by hand in
 * the disc's shape, as `popup.test.ts` builds it (its harness, trimmed).
 */

const NAMES = ['NA', 'popupOp.tif', 'active_back.tif', 'pop_butt.tif', 'AreYouSure'];
const N = (s: string): number => NAMES.indexOf(s);

function popupCmd(anim: string, buttons = true, keep = false): ZAnimUiCommand {
  const bytes = new Uint8Array(POPUP_COMMAND_SIZE);
  const dv = new DataView(bytes.buffer);
  const at = POPUP_RECORD_AT;
  bytes[4] = 1;
  dv.setInt16(at + 2, 793, true);
  bytes[at + 4] = N('popupOp.tif');
  dv.setInt32(at + 8, 150, true); dv.setInt32(at + 12, 180, true); dv.setInt32(at + 16, 130, true); dv.setInt32(at + 20, 340, true);
  dv.setInt32(at + 24, 45, true); dv.setInt32(at + 28, 25, true); dv.setFloat32(at + 32, 1, true);
  [128, 128, 128].forEach((c, i) => dv.setInt32(at + 36 + 4 * i, c, true));
  bytes[at + 65] = keep ? 1 : 0; bytes[at + 66] = buttons ? 1 : 0; bytes[at + 67] = buttons ? N('AreYouSure') : 0;
  POPUP_BUTTON_SLOTS.forEach((b, k) => {
    const o = at + b;
    bytes[o] = N('active_back.tif'); bytes[o + 1] = N('pop_butt.tif'); bytes[o + 2] = N('pop_butt.tif');
    dv.setInt32(o + 4, k === 0 ? 225 : 65, true); dv.setInt32(o + 8, 90, true); dv.setInt32(o + 12, 50, true); dv.setInt32(o + 16, 25, true);
    bytes[o + 20] = 255; dv.setInt16(o + 22, k === 0 ? 246 : 253, true);
    dv.setFloat32(o + 72, Math.fround(0.9), true);
  });
  return { anim, sequence: 'NA', nodeIndex: 1, node: 'POPUP', opcodeByte: 0, fn: null, arg: 'NA', loc: 0, bytes };
}

class Host implements PopupHost {
  readonly sounds: PopupSound[] = [];
  reboots = 0;
  readonly suspends: number[] = [];
  sound(name: PopupSound): void { this.sounds.push(name); }
  reboot(): void { this.reboots++; }
  suspendMenuInput(seconds: number): void { this.suspends.push(seconds); }
}

const make = (dialog: string | null) => {
  const face = textFace(), valves = new ValveStore();
  const popup = new Popup({
    face: (n) => (n === 'font_t' ? face : null), font: 'font_t', captions: null, uiVars: null, valves,
    locText: (id) => ({ 793: 'A B C', 246: 'A', 253: 'B' } as Record<number, string>)[id] ?? null, name: (_c, i) => NAMES[i] ?? null,
    hasTexture: () => true, dialog: () => dialog,
  });
  const host = new Host();
  popup.show(host);
  host.sounds.length = 0;                                                       // the show's .METAL, as popup.test.ts takes it
  return { popup, valves, host };
};
const cross = (p: Popup, h: Host): void => { p.input(widgetPad({ CROSS: 'FALLING' }), h); };

describe('LATER 1768: CROSS on a connect-error popup reboots (r0004 HandlePad +0xbe8)', () => {
  it('dlgNetConnect.rdr, OnNetError: CROSS relaunches after the error, writes no answer, plays nothing, stays up', () => {
    const { popup, valves, host } = make('dlgNetConnect.rdr');
    popup.command(popupCmd('OnNetError'));
    const before = valves.find('AreYouSure')!.value;
    cross(popup, host);
    expect(host.reboots).toBe(1);
    expect(valves.find('AreYouSure')!.value).toBe(before);
    expect(host.sounds).toEqual([]);
    expect(popup.visible).toBe(true);
    expect(host.suspends).toEqual([]);
  });

  it('dlgNetConnect.rdr under another animation, or OnNetError on another menu: CROSS answers as before', () => {
    for (const [dialog, anim] of [['dlgNetConnect.rdr', 'exit_lobby'], ['dlgWorldOfSOCOM.rdr', 'OnNetError']] as const) {
      const { popup, valves, host } = make(dialog);
      popup.command(popupCmd(anim));
      cross(popup, host);
      expect(host.reboots).toBe(0);
      expect(valves.find('AreYouSure')!.value).toBe(1);
      expect(host.sounds).toEqual(['SELECTION']);
    }
  });

  it('a popup with no buttons (no valve): CROSS only closes it, no reboot (the test sits in the valve branch)', () => {
    const { popup, host } = make('dlgNetConnect.rdr');
    popup.command(popupCmd('OnNetError', false));
    cross(popup, host);
    expect(host.reboots).toBe(0);
    expect(popup.visible).toBe(false);
  });

  it('the byte is kept for the popup\'s life: a later popup on the same dialog under another animation still reboots (the read)', () => {
    const { popup, host } = make('dlgNetConnect.rdr');
    popup.command(popupCmd('OnNetError'));
    popup.command(popupCmd('exit_lobby'));
    cross(popup, host);
    expect(host.reboots).toBe(1);
  });
});

describe('LATER 1768 review F3: a host with no reboot never swallows CROSS', () => {
  it('dlgNetConnect.rdr, OnNetError, a host without reboot(): CROSS answers as before (AreYouSure := 1, SELECTION, hidden)', () => {
    const face = textFace(), valves = new ValveStore();
    const popup = new Popup({
      face: (n) => (n === 'font_t' ? face : null), font: 'font_t', captions: null, uiVars: null, valves,
      locText: (id) => ({ 793: 'A B C', 246: 'A', 253: 'B' } as Record<number, string>)[id] ?? null, name: (_c, i) => NAMES[i] ?? null,
      hasTexture: () => true, dialog: () => 'dlgNetConnect.rdr',
    });
    const sounds: PopupSound[] = [];
    const host: PopupHost = { sound: (n) => { sounds.push(n); } };
    popup.show(host); sounds.length = 0;
    popup.command(popupCmd('OnNetError'));
    popup.input(widgetPad({ CROSS: 'FALLING' }), host);
    expect(valves.find('AreYouSure')!.value).toBe(1);
    expect(sounds).toEqual(['SELECTION']);
    expect(popup.visible).toBe(false);
  });
});

describe('Codex cx-1768-1777-v35 RED: F3 through the ASSEMBLED DialogPartsHost (no reboot option) never swallows CROSS', () => {
  it('dlgNetConnect.rdr, OnNetError, DialogPartsHost built without reboot: CROSS answers (AreYouSure := 1, hidden), not a no-op wrapper', () => {
    const face = textFace(), valves = new ValveStore();
    const popup = new Popup({
      face: (n) => (n === 'font_t' ? face : null), font: 'font_t', captions: null, uiVars: null, valves,
      locText: (id) => ({ 793: 'A B C', 246: 'A', 253: 'B' } as Record<number, string>)[id] ?? null, name: (_c, i) => NAMES[i] ?? null,
      hasTexture: () => true, dialog: () => 'dlgNetConnect.rdr',
    });
    const parts = new DialogPartsHost({ popupObject: () => null });   // the page's host with NO reboot (F3's case)
    popup.show(parts.popupHost);
    popup.command(popupCmd('OnNetError'));
    popup.input(widgetPad({ CROSS: 'FALLING' }), parts.popupHost);
    expect(valves.find('AreYouSure')!.value).toBe(1);
    expect(popup.visible).toBe(false);
  });
});

describe('LATER 1768: CROSS on a lobby or ARMORY error popup suspends menu input 3 s, then answers (r0004 +0xbe9)', () => {
  it('the pause is 3.0 s (0x40400000)', () => {
    expect(POPUP_NET_ERROR_SUSPEND_S).toBe(3);
  });

  it.each(['dlgGameLobby.rdr', 'dlg_equipment_mp.rdr'])('%s, OnNetError: suspend 3 s, then AreYouSure := 1 and SELECTION', (dialog) => {
    const { popup, valves, host } = make(dialog);
    popup.command(popupCmd('OnNetError'));
    cross(popup, host);
    expect(host.suspends).toEqual([3]);
    expect(valves.find('AreYouSure')!.value).toBe(1);
    expect(host.sounds).toEqual(['SELECTION']);
    expect(host.reboots).toBe(0);
  });

  it('cleared by the CROSS that used it: a kept popup\'s second CROSS answers with no pause', () => {
    const { popup, host } = make('dlgGameLobby.rdr');
    popup.command(popupCmd('OnNetError', true, true));
    cross(popup, host);
    cross(popup, host);
    expect(host.suspends).toEqual([3]);
  });

  it('cleared by every command: a later popup under another animation answers with no pause', () => {
    const { popup, host } = make('dlg_equipment_mp.rdr');
    popup.command(popupCmd('OnNetError'));
    popup.command(popupCmd('exit_lobby'));
    cross(popup, host);
    expect(host.suspends).toEqual([]);
  });
});
