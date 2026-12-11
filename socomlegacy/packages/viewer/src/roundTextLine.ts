import type { UsbKey } from '@s2u/ui';
import { MESSAGE_SCALE, TEXT_LINE_LAYOUT } from './hudLayout';
import type { Hud } from './hud';
import { textWidth } from './hudFont';
import { messageLine } from './matchMessages';
import { devKeysHeld } from './devKeyHolds';
import { holdRoundLineKeys } from './roundLineKeys';
import { HID_BY_CODE } from './softKeyboardKeys';
import { detectDeviceClass, pageDeviceSignals, type DeviceClass, type DeviceSignals } from './deviceClass';
import { wantsTouchControls } from './touch';
import { featureKeys, keyMatches, storedFeatureBinds, type KeyTrigger } from './padExtras';

/**
 * KEYBOARD-WHISPER (OT.R48, the owner 2026-10-12: "keyboard in round is acceptable"; web research 266 §3.9, its spec §7):
 * the online round's USB-keyboard text line, the original's own -- a player's text entry, not a testing keyboard path
 * (OT.R29's `./keyboardTesting` sites are untouched, and none is added: `test/build_keyboard.test.ts`).
 *
 * The round's frame, online (`DAT_0045a0c1`) with the `ComeFromLan` valve (S:0x3f6328, `FUN_003045b0(0x44fe10)`) at 0,
 * calls `FUN_002c6c70` (`FUN_001f7ff0` D:L56828-56830), which pops every pending USB key (`FUN_002dbd90`) and acts on each
 * against the HUD's text line 0x437540 (D:L167242-167320): a printing key appends (`FUN_002c9d90`), ENTER (0x28) runs
 * `FUN_002c9b80`, 0x29 (Escape) `FUN_002c9cc0`, 0x2a (Backspace) `FUN_002c9d00`. The line is shown on the living HUD
 * (`FUN_001f7a90` D:L56424), the dead's (`FUN_001f9f20` D:L57179) and a spectator's (`FUN_001f9160` D:L56879): its
 * vtable's +0x1c (0x364e30), the draw bit (research 266 §3.6). Its place, font and fade are the HUD's
 * (`./hud` `TEXT_LINE_LAYOUT`).
 *
 * The page's equivalent of "online, `ComeFromLan` 0" is the caller's `online()`: the front end's match (`./matchMount`),
 * launched from the online lobby, reads the session's `ComeFromLan` valve (0 on the online path, `worldOfSocomCommands`'
 * PERM table; the LAN game is parked, `createGameCommands` `HostLANGame`); `/testroom`'s offline match (its own
 * `LoopbackMatch`) is never online.
 */

/** `FUN_002c6c70`'s three commands' keys (D:L167307-167314). */
export const ROUND_LINE_KEY = { enter: 0x28, escape: 0x29, backspace: 0x2a } as const;

/** The digit row, plain (0x3f2b30) and shifted (0x3f2b20), HID 0x1e-0x27 (read off the ELF through `tools/elfImage.ts`). */
const DIGITS = '1234567890', DIGITS_SHIFT = '!@#$%^&*()';
/** HID 0x2d-0x38, plain (0x3f2b10) and shifted (0x3f2b00), read off the ELF: 0x32 (the non-US #) types `]` and `}`. */
const SYMBOLS = '-=[]\\];\'`,./', SYMBOLS_SHIFT = '_+{}|}:"~<>?';
/**
 * The keypad's 1-9, 0 and point, HID 0x59-0x63: `s_LeftStickVert_003f2d18[hid + 7]` (D:L167280), the bytes at 0x3f2d78 --
 * past the valve names the decompiler labels the table by -- read off the ELF.
 */
const KEYPAD = '1234567890.';
/** The keypad's operators (D:L167260-167276). */
const KEYPAD_OPS: Readonly<Record<number, string>> = { 0x57: '+', 0x56: '-', 0x55: '*', 0x54: '/' };

/** What one USB key does to the line. */
export type RoundKey = { kind: 'char'; char: string } | { kind: 'enter' } | { kind: 'escape' } | { kind: 'backspace' } | null;

/**
 * `FUN_002c6c70`'s map for one key (D:L167256-167318): letters 4-0x1d (`+0x5d`, upper by `+0x3d` when the shift, the
 * record's +4, differs from the caps lamp, its +0x14), the digit row and the symbols from their tables by the shift, the
 * keypad's digits and point and its four operators whatever the shift, space; then ENTER, 0x29, 0x2a. Any other key
 * (Tab, the arrows, the keypad's Enter 0x58, the function keys) does nothing. Unlike the soft keyboard's
 * (`@s2u/ui` `usbKeyAction`, `FUN_0038c630`), the keypad's digits type here.
 */
export function roundKey(k: UsbKey): RoundKey {
  const h = k.hid;
  if (h >= 0x04 && h <= 0x1d) return { kind: 'char', char: String.fromCharCode(k.shift !== k.capsLamp ? h + 0x3d : h + 0x5d) };
  if (h >= 0x1e && h <= 0x27) return { kind: 'char', char: (k.shift ? DIGITS_SHIFT : DIGITS)[h - 0x1e]! };
  if (h >= 0x2d && h <= 0x38) return { kind: 'char', char: (k.shift ? SYMBOLS_SHIFT : SYMBOLS)[h - 0x2d]! };
  if (h >= 0x59 && h <= 0x63) return { kind: 'char', char: KEYPAD[h - 0x59]! };
  if (KEYPAD_OPS[h]) return { kind: 'char', char: KEYPAD_OPS[h]! };
  if (h === 0x2c) return { kind: 'char', char: ' ' };
  if (h === ROUND_LINE_KEY.enter) return { kind: 'enter' };
  if (h === ROUND_LINE_KEY.escape) return { kind: 'escape' };
  if (h === ROUND_LINE_KEY.backspace) return { kind: 'backspace' };
  return null;
}

/**
 * The line's cap: `FUN_002c9960(0x437540, 0x80)` (D:L57430) stores 0x80 clamped to 5..100 (D:L168984-168997) at +0x140,
 * so 100; `FUN_002c9d90` appends while the line is shorter than the cap less 2 (D:L169187-169188): 98 characters at most.
 */
export const ROUND_TEXT_LINE_CAP = 100;

/** The command word `FUN_002c9b80` compares (S:0x3f2f10, read off the ELF), case-blind (`FUN_00198b80`). */
export const WHISPER_WORD = 'w';
/** The word's buffer before the copy (`DAT_003de7e8`, 8 bytes, read off the ELF: "xxxx" and four NULs). */
const WORD_FILL = 'xxxx\0\0\0\0';

/**
 * ENTER's parse (`FUN_002c9b80` D:L169081-169131, then `FUN_002c9990` D:L169000-169077): the line opens on `/`; the word
 * after it is copied into an 8-byte buffer (`DAT_003de7e8`'s "xxxx") until a space or 7 characters -- the end of the line
 * leaves the buffer's own bytes after it, so `/w` alone is "wxxx" -- and must be `w`, case-blind. The rest, from the
 * space, must be longer than one character and open on that space; after it, a name in double quotes (to the next
 * quote) or bare (to the next space, a name empty there -- two spaces -- found never, D:L169042-169053), then the message from the first
 * character that is not a space to the end. No name or no message: nothing. Null when no whisper is sent.
 */
export function parseRoundWhisper(line: string): { name: string; message: string } | null {
  if (!line.startsWith('/')) return null;
  let word = '', i = 1, ended = false;
  while (i < line.length && !ended) {
    const c = line[i]!;
    if (c === ' ' || word.length > 6) ended = true;
    else { word += c; i++; }
  }
  if (!ended) word += WORD_FILL.slice(word.length);                 // the loop ran out: the buffer's own bytes follow
  word = word.split('\0')[0]!;
  if (word.length === 0 || word.toLowerCase() !== WHISPER_WORD) return null;
  const rest = line.slice(i);
  if (rest.length <= 1 || rest[0] !== ' ') return null;
  const s = rest.slice(1);
  let name: string, j: number;
  if (s[0] === '"') {
    const close = s.indexOf('"', 1);
    if (close < 0) return null;
    name = s.slice(1, close);
    j = close + 1;
  } else {
    const space = s.indexOf(' ');
    if (space <= 0) return null;                                       // none, or an empty name (D:L169042-169053)
    name = s.slice(0, space);
    j = space + 1;
  }
  while (j < s.length && s[j] === ' ') j++;
  if (j >= s.length) return null;
  return { name, message: s.slice(j) };
}

/**
 * ROUND_CHAT_SEND_ADAPTATION (a browser adaptation beside OT.R48; V21.R15a, the owner's words in HUMAN_TASKS H452; the
 * round-chat plan's RC-2, RC.R1-R2): the original's ENTER sends only the `/w` whisper and clears any other line unsent
 * (`FUN_002c9b80`; research 266 §3.1, §3.9). The owner's open round chat sends the rest on the game socket as the page's
 * `chat` request (`net/protocol.ts`: `{ type: 'chat'; text; team? }`): a plain line as it is ("no prefix at all
 * required"), a `/<text>` line (or its alias `/team <text>`) with `team` set (TEAM-SLASH, the owner 2026-11-27); the
 * server decides who hears it (RC.R1) and cuts it. `/w name msg` stays
 * the original's whisper, untouched, and a line that is the whisper's command word but no whole whisper (`/w`, `/w kilo`)
 * is still cleared unsent -- never broadcast, never a team line. Not the original's; the whisper path is.
 */
export const ROUND_CHAT_SEND_ADAPTATION = 'a non-whisper line sent on the game socket as chat, a / line with team set; /w the original whisper' as const;

/**
 * ROUND_CHAT_TEAM_PREFIX_ADAPTATION (a browser adaptation; V21.R15a; H452: "when prefixing /team, you ONLY message team";
 * H452's item (c): how a team line is typed stays the owner's to change, and he changed it -- the owner, 2026-11-27, in
 * the controller's seat: "Any chance when you want to speak only to team to type "/" instead of "/team""): a line that
 * opens on this prefix and is not the whisper (`/w` then a space or the end) is a team line; the text after the prefix
 * and any run of spaces is the line (`/hello`, `/ hello`: "hello"). `/` alone or with spaces only sends nothing.
 */
export const ROUND_CHAT_TEAM_PREFIX_ADAPTATION = '/';

/**
 * ROUND_CHAT_TEAM_ALIAS_ADAPTATION (a browser adaptation; the owner's earlier `/team` prefix, V21.R15a, kept as an alias
 * at TEAM-SLASH, 2026-11-27): matched case-blind and followed by a space or the end; the text after it and any run of
 * spaces is the line (`/team hello`: "hello", never "team hello"); `/team` with no text sends nothing.
 */
export const ROUND_CHAT_TEAM_ALIAS_ADAPTATION = '/team';

/** The whisper's command word alone, `/w` then a space or the end, case-blind (`parseRoundWhisper`'s word, `WHISPER_WORD`). */
function whisperCommand(line: string): boolean {
  if (line[0] !== '/' || line.slice(1, 1 + WHISPER_WORD.length).toLowerCase() !== WHISPER_WORD) return false;
  const after = line[1 + WHISPER_WORD.length];
  return after === undefined || after === ' ';
}

/**
 * What ENTER sends on the game socket for a line that is no whole whisper (`ROUND_CHAT_SEND_ADAPTATION`): the plain line,
 * or a `/` line's text (`/team ` the alias) with `team`; null for an empty or spaces-only line, a `/` or `/team` with no
 * text, or the whisper's command word (`/w`, `/w kilo`: the original's clear -- never a team line). Leading spaces are
 * stripped before these rules (TEAM-SLASH review F1): ` /hello` is a team line, and ` /w kilo hi` -- the whisper's word
 * that the original's parse (`parseRoundWhisper`, unchanged) refused for its leading space -- is cleared unsent, never
 * broadcast. A plain line is sent as typed, its spaces kept.
 */
export function roundChatLine(line: string): { text: string; team: boolean } | null {
  const t = line.replace(/^ +/, '');
  if (t.length === 0 || line.trim().length === 0 || whisperCommand(t)) return null;
  const a = ROUND_CHAT_TEAM_ALIAS_ADAPTATION;
  const p = ROUND_CHAT_TEAM_PREFIX_ADAPTATION;
  let rest: string | null = null;
  if (t.slice(0, a.length).toLowerCase() === a && (t.length === a.length || t[a.length] === ' ')) rest = t.slice(a.length);
  else if (t.startsWith(p)) rest = t.slice(p.length);
  if (rest !== null) {
    const text = rest.replace(/^ +/, '');
    return text.trim().length === 0 ? null : { text, team: true };
  }
  return { text: line, team: false };
}

/**
 * ROUND_CHAT_KBM_CONTROLS_ADAPTATION (a browser adaptation; V21.R15a, H452: "If kb/m controls are detected, require tilde
 * to bring up the chat. but for just normal games any press of a lettered key should bring up the window"): where
 * keyboard-and-mouse controls are in use the line is closed until tilde (Backquote, `~` with Shift; `ROUND_CHAT_TILDE_HID`)
 * or ENTER (`ROUND_CHAT_ENTER_OPENS_ADAPTATION`, which since 2026-11-23 restores the development build's earlier ENTER-opens
 * rule beside tilde, `ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION`) opens it, neither ever typed into the line. Where the pad is the controls the line has no open state: a letter (any key
 * the line types) brings it up at once, the original's own line. "Keyboard-and-mouse controls are in use" is settled by
 * the build: an online round's keyboard controls are the keyboard testing layer (`./keyboardTesting`, every site under
 * a literal `import.meta.env.DEV`; OT.R29), so a development build; a release build's online round is controller-only
 * (OT.R29, OT.R48; OT.R114's keyboard-and-mouse pages, `./kbmScope` `kbmAllowed`, are never an online room).
 */
export const ROUND_CHAT_KBM_CONTROLS_ADAPTATION = 'keyboard-and-mouse controls (a development build): the line opens on tilde or ENTER, untyped; elsewhere on its page binds (OT.R192)' as const;

/**
 * ROUND_CHAT_BOUND_OPENERS_ADAPTATION (LATER 2020; product track, a browser adaptation, OT.R28 / OT.R169; MISSION OT.R192,
 * the owner's DIVERGENCE, 2026-12-04, in the main controller's seat: "open text chat (defaults to enter), open team chat
 * (defaults to / - and make sure / does that) - and once those two are added, remove any regular keypress from opening the
 * chat ui"; asked whether for every player or a setting, his choice "Every player"). It SUPERSEDES his H452 rule above
 * ("any press of a lettered key should bring up the window") and departs from the original's USB keyboard, whose line
 * has no open state (OT.R48, `FUN_002c6c70`): in an online round a keyboard page's line starts CLOSED in every build; the
 * page bind "Open text chat" (`./padExtras` `chatAll`, Enter by default; Numpad Enter with Enter) opens it empty, "Open
 * team chat" (`chatTeam`, Slash by default) opens it with the team prefix in (`ROUND_CHAT_TEAM_PREFIX_ADAPTATION`), the
 * opening key never typed; an ordinary key on a closed line passes on. Open, the line is the same: ENTER sends and
 * closes, ESC clears and closes, a typed `/text` is still a team line. A closed line's openers yield to a repeat, a menu
 * holding the pad's keys and a page control, as the development line's do. One rule, no setting. Touch and the Xbox
 * class keep the original's line unchanged (`ROUND_CHAT_READ_ONLY_ADAPTATION`: no open state, a letter types at once);
 * a development build's tilde and ENTER (`ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION`) open it as before. Not the original's.
 * CHAT-OPEN-VISIBLE (the owner on v0.4.40: Enter to open chat looked dead): an open line is shown while empty -- the HUD
 * fades the original's box in while the line is open as it does for a line holding text, and out once it is closed and
 * empty (`./hudState` `setTextLine`'s `open`); the box alone, no caret (research 266 s3.9 names none). Touch and the Xbox
 * class never open, so they draw as the original does.
 */
export const ROUND_CHAT_BOUND_OPENERS_ADAPTATION = 'an online keyboard page\'s line opens only on Open text chat (Enter) or Open team chat (Slash, the prefix in); touch and the Xbox class unchanged' as const;

/**
 * ROUND_CHAT_ENTER_OPENS_ADAPTATION (a browser adaptation, product track; no original -- the console's line has no open
 * state; the owner's words, relayed by the controller on 2026-11-23: "also make enter open chat" / "while in a match even
 * with keyboard on"): with keyboard-and-mouse controls a closed line is opened by ENTER as well as tilde, untyped, the same
 * keydown sending nothing; open, ENTER keeps `FUN_002c9b80` (send, clear, close). It partly reverses V21.R15a's
 * "tilde replaced ENTER" on the owner's word; tilde is unchanged. Numpad ENTER (HID 0x58, `HID_BY_CODE`) opens too and is
 * no line command once open (`roundKey` is null for it). Like tilde it yields to a repeat, a chord, a page control, a held
 * dev editor and an open menu (`attachRoundTextKeys`); no game action in a match uses ENTER (`./controlsList`), and the
 * menus that do (ARMORY, R2 inventory, WEAPON EXCHANGE, START, TAUNTS) hold it through `menu()`.
 */
export const ROUND_CHAT_ENTER_OPENS_ADAPTATION = 'a closed line on keyboard-and-mouse controls also opens on ENTER, untyped (the owner, 2026-11-23: "also make enter open chat" / "while in a match even with keyboard on")' as const;

/** ENTER's key: HID 0x28 (`./softKeyboardKeys` `HID_BY_CODE`), `ROUND_CHAT_ENTER_OPENS_ADAPTATION`. */
export const ROUND_CHAT_ENTER_HID = 0x28;

/** Numpad ENTER's key: HID 0x58 (`HID_BY_CODE` `NumpadEnter`); an opener only (`ROUND_CHAT_ENTER_OPENS_ADAPTATION`). */
const ROUND_CHAT_NUMPAD_ENTER_HID = 0x58;

/** Tilde's key, Backquote: HID 0x35 (`./softKeyboardKeys` `HID_BY_CODE`), `~` with Shift (`ROUND_CHAT_KBM_CONTROLS_ADAPTATION`). */
export const ROUND_CHAT_TILDE_HID = 0x35;

/** ENTER or numpad ENTER: the closed line's second open key (`ROUND_CHAT_ENTER_OPENS_ADAPTATION`). */
const isEnterOpener = (hid: number): boolean => hid === ROUND_CHAT_ENTER_HID || hid === ROUND_CHAT_NUMPAD_ENTER_HID;

/** Whether keyboard-and-mouse controls are in use (`ROUND_CHAT_KBM_CONTROLS_ADAPTATION`): the keyboard testing layer's build. */
export function roundChatKbmControls(): boolean { return import.meta.env.DEV; }

/**
 * ROUND_CHAT_READ_ONLY_ADAPTATION (a browser adaptation; V21.R15a, H452: pad, touch and Xbox players "read and do not
 * type" at first): on a touch device (`./touch` `wantsTouchControls`, or the `touch` device class) or the Xbox device
 * class (`roundChatDeviceClass`: the device's own, review F2) the line stays the original's -- a `/w` whisper sends, any
 * other line is cleared unsent (review F2: the whisper kept, as before V21.R15a) -- the lines are still drawn for them
 * (RC-3). A desktop with a pad beside its keyboard is still a keyboard. The original has no soft keyboard in a round.
 */
export const ROUND_CHAT_READ_ONLY_ADAPTATION = 'on a touch device or a real Xbox the round line stays the original\'s: a /w whisper sends, any other line is cleared unsent' as const;

/** `ROUND_CHAT_READ_ONLY_ADAPTATION` for a device class and the touch layer's flag. */
export function roundChatReadOnly(cls: DeviceClass, touch: boolean): boolean {
  return touch || cls === 'touch' || cls === 'xbox';
}

/**
 * The review's F2: the device's own class for `ROUND_CHAT_READ_ONLY_ADAPTATION` -- the page's signals with the saved Xbox
 * graphics preset left out (`DeviceSignals.xboxPick`), so a desktop keyboard player who picked that preset still types,
 * while a real Xbox (its agent token or its driver) still reads only.
 */
export function roundChatDeviceClass(s: DeviceSignals): DeviceClass {
  return detectDeviceClass({ ...s, xboxPick: false });
}

/** One actor of the round as the page holds it (`ROUND_ACTOR_NAMES_READING`, `./roundChat`): a score row. */
export interface RoundActor { readonly id: number; readonly name: string; readonly team: string; readonly alive: boolean }
/** The sending seat: its id, and whether it watches as a spectator (no actor of the round: no score row). */
export interface RoundSender { readonly id: number; readonly spectator: boolean }

/**
 * `FUN_002c9810`'s target rule (D:L168944-168982): the name looked up among the round's actors (`FUN_0029e590` over
 * 0x4362e0, case-blind); none bears it, the whisper goes. An actor passes only when it is not the sender
 * (`FUN_002b3580`), shares a team flag with the sender (+200), has the +0xe1 bit 4 (the actor in play) as the sender has
 * it, and is a spectator exactly when the sender is (`FUN_002c2fd0`). The page's actors are the score's rows
 * (`ROUND_ACTOR_NAMES_READING`): a team for the flags, `alive` for the bit, and no spectator among them -- so a spectator
 * sender passes only a name no actor bears.
 */
export function whisperPasses(name: string, actors: readonly RoundActor[], sender: RoundSender | null): boolean {
  const n = name.toLowerCase();
  const target = actors.find((a) => a.name.toLowerCase() === n);
  if (!target) return true;
  const me = sender && !sender.spectator ? actors.find((a) => a.id === sender.id) : undefined;
  if (!me) return false;
  return target.id !== me.id && target.team === me.team && target.alive === me.alive;
}

/** `:: Player "%s" is unavailable` (S:0x3f2ef0, read off the ELF), formatted by `FUN_001988d0` (D:L168972). */
export const UNAVAILABLE_FORMAT = ':: Player "%s" is unavailable';
export function unavailableLine(name: string): string { return UNAVAILABLE_FORMAT.replace('%s', name); }
/** The refusal's colour and the echo's (`FUN_002b6530(0, 0x4366a0, ..., 2 / 0, 0, 0)`, D:L168973 and D:L168978; the scale 0 at 0x2c98e8 / 0x2c9920). */
export const UNAVAILABLE_COLOUR = 2;
export const WHISPER_ECHO_COLOUR = 0;

/**
 * ROUND_TEXT_LINE_DRAW_READING (research 266 §3.9, §6): what the page chooses in drawing the line, where the reading
 * stops. (1) The width `FUN_002c9d90` tests (the line's +0xe0, its text object's +0x3c) is taken as the page's
 * `hudFont` `textWidth` of the line at 0.8 -- the field's writer is not read. (2) The line is hidden with the whole HUD
 * where `FUN_001f71c0` hides it (its +0x18 at D:L56190, beside the main window's; the page's tactical map, `hudPass`,
 * keeps only the fader, its comment citing `FUN_001f71c0`), and by none of the scoreboard's, the round
 * screens' or a spectator view's hides -- whether the scoreboard's or the round screens' parts hide it is not read (the
 * round screen is drawn over it). (3) The text object's set text runs the text through the string table
 * (`FUN_003631f0` D:L260982-: `FUN_003a3700(0x49e9d0, text)`, a typed line equal to a string's key drawn as that
 * string); the page draws the line as typed. (4) The line is anchored on the centre line, as the message window is.
 * Settled by ONL-32's two-instance round with a USB keyboard: the line's frames against the page's. [reading]
 */
export const ROUND_TEXT_LINE_DRAW_READING = 'the width by hudFont at 0.8; hidden with the HUD by the tactical map only; drawn as typed; centre-anchored' as const;

/**
 * ROUND_TEXT_KEYS_READING (research 266 §3.9, §6; `./softKeyboardKeys` `PHYSICAL_TYPING_READING`'s form): the page's
 * physical keyboard as the USB keyboard `FUN_002dbd90` pops in an online round -- `KeyboardEvent.code` to the HID usage
 * (`HID_BY_CODE`: the US characters whatever the visitor's layout), the case Shift XOR CapsLock
 * (`getModifierState('CapsLock')` for the lamp), the browser's key repeat typed (the USB library's repeat not read), a
 * chord with Ctrl, Alt or Meta left to the browser. A key the line takes (`RoundTextLine.takes`) is the line's alone: it
 * goes no further than the window's capture phase, so the testing keys it shares (`./keyboardTesting`'s walk, fire, net
 * page, scoreboard and the page's hotkeys, on the window's bubble phase or the document) never move or fire while it
 * takes them -- in a release build always online (no key is a control there, OT.R29), in a development build only while
 * the line is open (`ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION`). The voice's talk key (`./voice/headset`, V, on the window's
 * capture phase and attached before the line) asks `./roundLineKeys` first and leaves a key the line takes alone (the
 * review's finding 4). Every other key passes on, and the line's keyup too. [reading]
 */
export const ROUND_TEXT_KEYS_READING = 'USB keys in an online round: HID by code, US characters, Shift XOR CapsLock, repeat typed; the line takes its keys alone' as const;

export interface RoundTextLineDeps {
  /**
   * The HUD: the line shown and held (`setTextLine`, `textLineText` -- the HUD holds the line's text, as 0x437540 is
   * the HUD's, so its round start clears it, `Hud.startRound`), the refusal and the echo on the main window.
   */
  hud: Pick<Hud, 'postMessage' | 'setTextLine' | 'textLineText' | 'roundStarts'>;
  /** `FUN_002f4860(0x44f370, message, name)`: the lobby server's whisper (the front end's `BriefingRoomChat.mediusChat`). */
  whisper(message: string, name: string): void;
  /**
   * RC-2 (`ROUND_CHAT_SEND_ADAPTATION`): the page's `chat` request on the game socket, `{ type: 'chat', text }` with
   * `team: true` for a `/` (or `/team`) line; absent, a non-whisper line is cleared unsent (the original's).
   */
  sendChat?(text: string, team: boolean): void;
  /** The round's actors (`ROUND_ACTOR_NAMES_READING`). */
  actors(): readonly RoundActor[];
  /** The sending seat, null before the room has seated it. */
  sender(): RoundSender | null;
  /** The line's drawn width (`ROUND_TEXT_LINE_DRAW_READING`); absent, `hudFont`'s at the line's scale. */
  width?(text: string): number;
  /**
   * Whether keyboard-and-mouse controls are in use (`ROUND_CHAT_KBM_CONTROLS_ADAPTATION`: the line closed until tilde or ENTER,
   * `ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION`); absent, `roundChatKbmControls()` (a development build's).
   */
  kbmControls?: boolean;
  /** Whether the page only reads (`ROUND_CHAT_READ_ONLY_ADAPTATION`); absent, the page's device class and touch flag. */
  readOnly?: boolean;
  /**
   * The line's openers (`ROUND_CHAT_BOUND_OPENERS_ADAPTATION`): the keys of "Open text chat" (`all`) and "Open team chat"
   * (`team`), read at each press; absent, the page binds this browser holds (`./padExtras` `storedFeatureBinds`).
   */
  chatKeys?(): { all: readonly KeyTrigger[]; team: readonly KeyTrigger[] };
}

/** The stored page binds' openers (`ROUND_CHAT_BOUND_OPENERS_ADAPTATION`). */
function storedChatKeys(): { all: readonly KeyTrigger[]; team: readonly KeyTrigger[] } {
  const b = storedFeatureBinds();
  return { all: featureKeys(b, 'chatAll'), team: featureKeys(b, 'chatTeam') };
}
/** A key event an opener's: its key and exactly its modifiers; Numpad Enter as Enter. */
const opens = (ts: readonly KeyTrigger[], e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): boolean =>
  ts.some((t) => keyMatches(t, e) || (t.code === 'Enter' && e.code === 'NumpadEnter'
    && keyMatches(t, { code: 'Enter', ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey })));

/**
 * ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION (a browser adaptation, a development build's only; research 266 §3.9, §6; the
 * Online seat's ruling at KEYBOARD-WHISPER's second review, for the owner's local playtests on the DEV keyboard layer,
 * OT.R29): with the keyboard testing layer (`./keyboardTesting`, every site under `import.meta.env.DEV`) the line is
 * closed until tilde or ENTER opens it (V21.R15a, RC-2: the owner's tilde where keyboard-and-mouse controls are in use,
 * `ROUND_CHAT_KBM_CONTROLS_ADAPTATION`, replaced the ENTER that opened it before; the owner restored ENTER beside it on
 * 2026-11-23, `ROUND_CHAT_ENTER_OPENS_ADAPTATION`), so WASD and the layer's other keys keep working through an online
 * round; neither opener is ever typed. Open, it takes every key `FUN_002c6c70` acts on,
 * the voice's talk key V included (`./roundLineKeys`); ENTER runs `FUN_002c9b80` and closes it, ESC runs `FUN_002c9cc0`
 * and closes it, and every round's start (`Hud.startRound`, `FUN_002ca0b0`) closes it, empty or not. Closed, every key
 * but tilde and ENTER goes on to the testing layer -- and those two too when each is the browser's repeat of a held one (ROUND-LINE-YIELDS,
 * issue #260), or while a menu holds the pad's keys (`ROUND_LINE_MENU_YIELD_ADAPTATION`). A release build -- no keyboard
 * controls -- keeps the original's line exactly: no open state, the keys taken whenever the round is online, a menu open
 * or not. Not the original's (the console's line has no open state; it needs none, its keyboard being no game control).
 * LATER 2020 (MISSION OT.R192): a release build's keyboard page is closed too now, opened by its page binds
 * (`ROUND_CHAT_BOUND_OPENERS_ADAPTATION`); touch and the Xbox class keep the original's line.
 */
export const ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION = 'a development build: the line closed until a fresh tilde or ENTER (untyped), ENTER or ESC closing it; a release build: its page binds (OT.R192)' as const;

/**
 * ROUND_LINE_MENU_YIELD_ADAPTATION (a browser adaptation, a development build's only; ROUND-LINE-YIELDS, issue #260;
 * research 266 §3.9, §6): a dev-keyboard adaptation over OT.R29's shared keys. The original's line is live under the
 * menus, on its own device (`ROUND_LINE_UNDER_MENU_READING`: the USB keyboard the line's, the pad the menu's); the
 * page's development keyboard is both the line's and the pad's stand-in (the testing layer gives the ARMORY, WEAPON
 * EXCHANGE and the R2 inventory the keyboard's keys, ENTER among them), so while a menu holds the pad's keys a closed
 * DEV line takes no key and does not open -- tilde (its open key since V21.R15a) and ENTER (an open key too since 2026-11-23) go on to the menu, and
 * `./roundLineKeys` answers false. An open
 * line keeps its keys under a menu (the original's), and a release build -- no open state, no keyboard control -- is the
 * original's under every menu. Nothing of the original's line is changed by it. LATER 2020 (MISSION OT.R192): a release
 * build's closed keyboard line (`ROUND_CHAT_BOUND_OPENERS_ADAPTATION`) yields its openers to a menu the same way.
 */
export const ROUND_LINE_MENU_YIELD_ADAPTATION = 'a closed line takes no key while a menu holds the pad\'s keys (every build since OT.R192); an open line the original' as const;

/**
 * ROUND_LINE_UNDER_MENU_READING (ROUND-LINE-YIELDS, issue #260; research 266 §3.9, §6): whether the original's line is
 * live while a menu is open. Read: the round's frame ticks the R2 inventory (`CWeaponSel`, `FUN_00219c80`, D:L56657)
 * and WEAPON EXCHANGE (`FUN_00240600`, D:L56660) from the pad (`DAT_0044f108`), then calls `FUN_002c6c70`
 * (D:L56828-56830) with no test of the HUD mode (the controller's +0x221, read at D:L56538: 1 while either menu is
 * open, research 94, 188) nor of a menu or a life, and neither menu pops a USB key
 * (`FUN_002dbd90`'s other callers are the front end's screen update `FUN_00368650`, the soft keyboard's `FUN_0038c990`
 * and `FUN_00395540`) -- so the line is live under both. Not read: the ARMORY, the original's being the game lobby's
 * screen, where no round's frame runs (the page's seat ARMORY a stand-in, `ARMORY_SEAT_READING`), which the page
 * treats as the two HUD menus. Settled by ONL-32's two-instance round with a USB keyboard: ENTER and a letter typed with
 * WEAPON EXCHANGE and the R2 inventory open. [reading]
 */
export const ROUND_LINE_UNDER_MENU_READING = 'the line live under WEAPON EXCHANGE and the R2 inventory (no menu test before FUN_002c6c70); the seat ARMORY treated as they are' as const;

/** The HUD's text line 0x437540 and what its keys do. */
export class RoundTextLine {
  /**
   * Keyboard-and-mouse controls: `ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION`'s tilde and ENTER open the line (fixed at the
   * line's making). Every other keyboard page's line opens on its page binds (`ROUND_CHAT_BOUND_OPENERS_ADAPTATION`).
   */
  private readonly gated: boolean;
  /** `ROUND_CHAT_READ_ONLY_ADAPTATION`, the deps' or read once at the first key (`readOnly`). */
  private readOnlyKnown: boolean | null;
  private opened = false;
  /** The HUD's round starts when the line was opened: a later round's start closes it (`Hud.roundStarts`). */
  private openedAt = 0;
  constructor(private readonly d: RoundTextLineDeps) {
    this.gated = d.kbmControls ?? roundChatKbmControls();
    this.readOnlyKnown = d.readOnly ?? null;
  }

  /**
   * `ROUND_CHAT_READ_ONLY_ADAPTATION`: a touch device or the Xbox class -- the line never opens. Read at the first key, not
   * at the line's making: by then the page has made its one renderer probe (`./softwareRenderer` `pageSoftwareProbe`,
   * memoised), so this never makes a throwaway WebGL context beside the match's live one (GM-XBOX1).
   */
  private get readOnly(): boolean {
    return (this.readOnlyKnown ??= roundChatReadOnly(roundChatDeviceClass(pageDeviceSignals()), wantsTouchControls()));
  }

  /**
   * `ROUND_CHAT_BOUND_OPENERS_ADAPTATION`: touch and the Xbox class keep the original's line, with no open state (never
   * with keyboard-and-mouse controls). Asked at a key only: it reads `readOnly` (the page's one renderer probe, GM-XBOX1).
   */
  private ungated(): boolean { return !this.gated && this.readOnly; }

  /** The opened state, a round's start closing it. */
  private get openedNow(): boolean {
    if (this.opened && this.d.hud.roundStarts() !== this.openedAt) this.opened = false;   // a round's start closes it
    return this.opened;
  }

  /**
   * Whether the line takes its keys now (`live`): opened by its page binds (`ROUND_CHAT_BOUND_OPENERS_ADAPTATION`) or,
   * with keyboard-and-mouse controls, by tilde or ENTER; on touch or the Xbox class always (the original's).
   */
  get live(): boolean { return this.ungated() || this.openedNow; }

  /**
   * Whether the player is in the line (the match's reader, `./controllerInput` `typing`, reads it once at the hand-over):
   * opened; on touch or the Xbox class -- the original's line, no open state -- while it holds text. Never reads the
   * device class before a key has (closed until then).
   */
  get open(): boolean {
    if (!this.gated && this.readOnlyKnown === true) return this.text !== '';
    return this.openedNow;
  }

  /** `ROUND_CHAT_BOUND_OPENERS_ADAPTATION`: which opener `e` is for a closed line -- 'all', 'team' -- or null. */
  opener(e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): 'all' | 'team' | null {
    if (this.live) return null;
    const k = (this.d.chatKeys ?? storedChatKeys)();
    return opens(k.all, e) ? 'all' : opens(k.team, e) ? 'team' : null;
  }

  /** `ROUND_CHAT_BOUND_OPENERS_ADAPTATION`: a closed line opened -- empty, or with the team prefix in (`team`). */
  openChat(team: boolean): void {
    if (this.live) return;
    this.opened = true; this.openedAt = this.d.hud.roundStarts();
    this.set(team ? ROUND_CHAT_TEAM_PREFIX_ADAPTATION : '');                 // CHAT-OPEN-VISIBLE: shown open, empty or not
  }

  /** A closed line opened untyped (tilde, ENTER): its text kept, the HUD told it is open (CHAT-OPEN-VISIBLE). */
  private openUntyped(): void {
    this.opened = true; this.openedAt = this.d.hud.roundStarts();
    this.set(this.value);
  }

  /** Whether the line takes this key now (`roundKey`'s keys; a closed line tilde, ENTER and numpad ENTER, to open; open, tilde taken untyped). */
  takes(k: UsbKey): boolean {
    if (this.gated && k.hid === ROUND_CHAT_TILDE_HID) return true;          // ROUND_CHAT_KBM_CONTROLS_ADAPTATION
    if (this.gated && !this.live && isEnterOpener(k.hid)) return true;      // ROUND_CHAT_ENTER_OPENS_ADAPTATION
    return this.live && roundKey(k) !== null;
  }

  /** The line's text: the HUD's (cleared by a round's start, `FUN_001fb420` D:L57631 -> `FUN_002ca0b0`). */
  get text(): string { return this.d.hud.textLineText(); }
  private get value(): string { return this.d.hud.textLineText(); }

  /**
   * The text set on the HUD with the line's open state beside it (CHAT-OPEN-VISIBLE, `ROUND_CHAT_BOUND_OPENERS_ADAPTATION`:
   * the HUD draws an open line's box while it is empty too). Touch and the Xbox class never open: always false there.
   */
  private set(text: string): void { this.d.hud.setTextLine(text, this.opened); }

  /** One key popped (`FUN_002c6c70`'s loop body); a closed line opens on tilde or ENTER and takes nothing else; neither is typed. */
  key(k: UsbKey): void {
    if (this.gated && k.hid === ROUND_CHAT_TILDE_HID) {                      // ROUND_CHAT_KBM_CONTROLS_ADAPTATION: the open key, untyped
      if (!this.live) this.openUntyped();
      return;
    }
    if (this.gated && !this.live && isEnterOpener(k.hid)) {                  // ROUND_CHAT_ENTER_OPENS_ADAPTATION: opens untyped; this keydown sends nothing
      this.openUntyped();
      return;
    }
    const a = roundKey(k);
    if (a === null || !this.live) return;                                     // closed (ROUND_CHAT_BOUND_OPENERS_ADAPTATION): nothing else
    if (a.kind === 'char') this.append(a.char);
    else if (a.kind === 'escape') { this.opened = false; this.set(''); }      // FUN_002c9cc0: the text set to none (closed first: the HUD fades it out)
    else if (a.kind === 'backspace') { if (this.value.length > 0) this.set(this.value.slice(0, -1)); }   // FUN_002c9d00
    else { this.opened = false; this.enter(); }                               // closed first: enter's clear tells the HUD it is closed
  }

  /** `FUN_002c9d90` (D:L169171-169198): the character appended while the line is narrower than 578 and under 98. */
  private append(c: string): void {
    const width = this.d.width ? this.d.width(this.value) : textWidth(this.value, TEXT_LINE_LAYOUT.text.scale);
    if (width < TEXT_LINE_LAYOUT.widthLimit && this.value.length < ROUND_TEXT_LINE_CAP - 2) this.set(this.value + c);
  }

  /**
   * `FUN_002c9b80`: a `/w` sent by `FUN_002c9810`'s rule; the line cleared, sent or not (D:L169128-169129). Any other line
   * goes on the game socket (`ROUND_CHAT_SEND_ADAPTATION`, `roundChatLine`), a browser adaptation beside OT.R48.
   */
  private enter(): void {
    const w = parseRoundWhisper(this.value);
    if (w) {
      if (whisperPasses(w.name, this.d.actors(), this.d.sender())) {
        this.d.whisper(w.message, w.name);
        this.d.hud.postMessage([messageLine(w.message, WHISPER_ECHO_COLOUR, MESSAGE_SCALE)]);
      } else {
        this.d.hud.postMessage([messageLine(unavailableLine(w.name), UNAVAILABLE_COLOUR, MESSAGE_SCALE)]);
      }
    } else {
      const c = roundChatLine(this.value);                                    // ROUND_CHAT_SEND_ADAPTATION (V21.R15a)
      if (c && !this.readOnly) this.d.sendChat?.(c.text, c.team);           // ROUND_CHAT_READ_ONLY_ADAPTATION: cleared unsent
    }
    this.set('');
  }
}

/**
 * ROUND_TEXT_LINE_FORM_CONTROL_ADAPTATION (a browser adaptation, every build; research 266 §3.9, §6; KEYBOARD-WHISPER's
 * second review): a key aimed at one of the page's own controls -- an input, a select, a textarea, a button, an editable
 * element (`/testroom`'s map bar and `#maps` among them) -- is left to that control, never the line's, and the line does
 * not open on it. The original's screen has no such controls, so nothing of its line is changed by this.
 */
export const ROUND_TEXT_LINE_FORM_CONTROL_ADAPTATION = 'a key aimed at an input, select, textarea, button or editable element of the page goes to that control' as const;

/** Whether a key's target is one of the page's own controls (`ROUND_TEXT_LINE_FORM_CONTROL_ADAPTATION`). */
export function pageControl(target: EventTarget | null): boolean {
  const el = target as { tagName?: unknown; isContentEditable?: unknown } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(el.tagName.toUpperCase()) || el.isContentEditable === true;
}

/** Where the keys are heard: the page's window (the match's `MatchWindow` among them). */
export interface RoundKeyTarget {
  addEventListener(type: string, fn: EventListener, capture?: boolean): void;
  removeEventListener(type: string, fn: EventListener, capture?: boolean): void;
}

/**
 * The page's keys into the line (`ROUND_TEXT_KEYS_READING`), on the window's capture phase ahead of every other key
 * listener, while `online()` holds; a player's text entry in every build (OT.R48), as the soft keyboard's
 * (`./softKeyboardKeys`, research 301 §6) -- `test/keyboardGate.test.ts` lists it. `menu()`, whether a menu holds the
 * pad's keys (the page's ARMORY, WEAPON EXCHANGE, R2 inventory; absent, none ever does): a browser adaptation, a
 * dev-keyboard one over OT.R29's shared keys (`ROUND_LINE_MENU_YIELD_ADAPTATION`; the original's line is live under the
 * menus, on its own device) -- a closed development line then leaves its open keys, tilde and ENTER, to the menu, as it leaves a
 * repeated one (`ROUND_TEXT_LINE_DEV_OPEN_ADAPTATION`, V21.R15a). Answers the detach.
 */
export function attachRoundTextKeys(target: RoundKeyTarget, line: RoundTextLine, online: () => boolean, menu: () => boolean = () => false): () => void {
  /**
   * The key as the line's USB key when the line takes it now, or a closed line's opener (`ROUND_CHAT_BOUND_OPENERS_ADAPTATION`,
   * its modifiers as bound), else null.
   */
  const taken = (e: KeyboardEvent): UsbKey | { open: 'all' | 'team' } | null => {
    // LATER 190: a development editor over the page holds the keys (`./devKeyHolds`): an open line yields to it until it closes.
    if (!online() || pageControl(e.target) || devKeysHeld()) return null;
    if (!line.live) {
      if (e.repeat || menu()) return null;                           // a closed line yields (ROUND_LINE_MENU_YIELD_ADAPTATION, issue #260)
      const o = line.opener(e);
      if (o) return { open: o };
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return null;
    const hid = HID_BY_CODE[e.code];
    if (hid === undefined) return null;
    const k: UsbKey = { hid, shift: e.shiftKey === true, capsLamp: e.getModifierState?.('CapsLock') ?? false };
    return line.takes(k) ? k : null;
  };
  const down = (ev: Event): void => {
    const e = ev as KeyboardEvent;
    const k = taken(e);
    if (k === null) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if ('open' in k) line.openChat(k.open === 'team');
    else line.key(k);
  };
  const release = holdRoundLineKeys((e) => taken(e) !== null);     // a listener ahead of this one asks (`./roundLineKeys`)
  target.addEventListener('keydown', down, true);                    // OT.R48: the round's text line, every build
  return () => { target.removeEventListener('keydown', down, true); release(); };
}

/**
 * The line mounted on a match: its HUD, its keys on `win` (`menu`, whether a menu holds the pad's keys: the page's own
 * state, `attachRoundTextKeys`; absent, none ever does), and their release.
 */
export function mountRoundTextLine(d: RoundTextLineDeps & { win: RoundKeyTarget; online(): boolean; menu?(): boolean }): { line: RoundTextLine; dispose(): void } {
  const line = new RoundTextLine(d);
  const detach = attachRoundTextKeys(d.win, line, () => d.online(), () => d.menu?.() ?? false);
  return { line, dispose: () => { detach(); d.hud.setTextLine(''); } };
}
