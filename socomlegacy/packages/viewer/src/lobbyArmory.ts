import { hasBans, NO_BANS, sameBans, type RoomBans } from './roomBans';
import type { Side, Loadout, Pick as KitPick } from '@s2u/scene';
import {
  MenuStick, NO_PAD, STICK, VALVE_TYPE, type ArmoryProfileCommands, type PadSlotName, type PadSnapshot, type UiDrawItem, type UiModelGeometry, type ValveStore,
} from '@s2u/ui';
import { Armory, type ArmoryCue, type ArmoryQuickButton, type ArmoryWorld } from './armory';
import type { ArmoryData } from './armoryData';
import { ARMORY_WHITE, WHITE_TEXEL } from './armoryLayout';
import { armorySend, type ArmorySend } from './armorySend';
import { armoryDrawList, armoryTextures } from './armoryRaster';
import { charSetOf, kitUnder, uiOf, type ArmoryExit, type ArmoryInput, type ArmorySound } from './armoryState';
import type { TipStore } from './mobileTip';
import { pageQuickStore } from './quickSlotsStore';
import type { UiTextures } from './uiCompositorView';

/**
 * The game lobby's ARMORY as the shared screen (the owner's playtest of 2026-10-06: "the armory is not working
 * correctly within the lobby. no images, the one that is currently before the testroom is much closer visually -- adopt
 * what you can from it ... and make them a shared component that both use in the ways they need").
 *
 * **Why the lobby's drew no images.** It was `dlg_equipment_mp.rdr` on the generic dialog runtime, which has none of
 * the screen's data: its bitmaps are in the map archive's `WSMP` / `WSLC` banks and the character portraits in the map's
 * `EMnn` bank (`./frontEndAssets` `FRONT_END_BANKS_NOT_LOADED`: "elsewhere ... by armoryData.ts"), its `UIVAR`s (the
 * portraits, the panes' item names) are answered by no front-end row, and its selection rows (`Choose*`,
 * `ChangeCharacterType`, `UpdateSelItemValves`) are the table's stand-ins (research 167 §7, PLAT-34) -- so the columns drew
 * empty and the models stayed off. The test room's screen (`./armory`) has all of it from `./armoryData`.
 *
 * **What this module does.** When the front end's machine has built `dlg_equipment_mp.rdr` (the lobby's weaponselect
 * CROSS: `goto_eq_mp_set_return_valve`, research 167 §1), the shared `Armory` takes the screen -- its draw list (through
 * `./armoryRaster`, on the menus' rasteriser) replaces the dialog's, the pad's presses are its, the dialog's own sounds
 * are muted (the session's) -- over the mission's data (`armoryFromDisc` with the world, read in the lobby before the
 * ARMORY is chosen). The disc's dialog stays built underneath and keeps its lobby work: `UiBackToLobby` (the launch
 * count's pull-out, research 95 R95.7, 167 R167.3), `force_new_db`, the network and disk errors. The shared screen:
 * - **its world**: the map's arsenal and `mission.rdr` valves (`ENABLE_VALVE_DEFAULTS_READING`, as the test room's),
 *   the side `player_team` (0 the SEALs, 8 the terrorists; a spectator's ARMORY stays the dialog's), `EQlimit` the game's;
 * - **its choices** go to the lobby's valves as the disc's rows leave them -- `MpCharSet`, `primsel` .. `equip3sel` (the
 *   UI indices, `FUN_003d3230`) -- and are held for its next opening in the session (the test room's page holds its
 *   own the same way); it opens on them and on the account's record (CUSTOM);
 * - **its stores** are the account's records (SVC-24): Square `CharacterProfile` 1 then 3 (`StoringLoadout` ->
 *   `SaveCharacterProfile`), Circle 7 then 3 (`returnto_Defaults`), the record read back as its stored profile;
 * - **its ways out**: DONE (`OnEquipDoneBtnPress`) and Triangle on character select (`returnto_lobby`) switch to
 *   `dlgGameLobby.rdr` as the disc's scripts do; the dialog leaving (the pull-out's `SWITCHMENU`, an error's) closes it;
 * - **the pull-out**: the dialog's `UiBackToLobby` popup (#47, once the clock it waits on has ticked) is the shared
 *   screen's popup 47 (`Armory.pullOut`), which then takes every press and does nothing with it (a shown popup takes
 *   everything, `FUN_00368650`, research 182 §2.4) until the dialog's `SWITCHMENU` 5 s later; any other popup of the
 *   dialog (an error) hands the screen back to the dialog until it is left.
 * - **its sounds** are its scripts' and steps' (`ARMORY_SCRIPT_SOUNDS`), on the menus' cues; its opening `.DINK` is the
 *   lobby's script's (`goto_eq_mp_set_return_valve`), which already played it, so it is not played again.
 *
 * - **its choices reach the room** (ARMORY-SAVE, the owner: "match the original"; research 167 §7): each change goes to
 *   the seat as its `loadout` request (the `loadout` port: the game socket's, `GameSocketHost.loadout`), through the
 *   live send's debounce (`./armorySend`), flushed when the screen closes or the pull-out shows -- on the console the
 *   ARMORY's choice is the console's own kit (`OnMp{Seal,Terr}BtnPress` sets `IDFromBriefing` 1, research 95 §3.2) and
 *   the match plays it; STORE LOADOUT alone keeps it on the account. The room keeps it over the stored record at the
 *   launch (`Room` `lobbyChoice`).
 * - **what it holds for the session** (the type and kit chosen, by mission and side) is the console's `IDFromBriefing`:
 *   forgotten when the seat's side changes (`switch_teams_anim` re-arms from the record, P:L7596-7615) and when the
 *   front end leaves the game lobby and its ARMORY (the match's load drops the TEMP valve, research 309 §2.3; the
 *   BRIEFING ROOM's start zeroes it, P:L4293). While it holds one, a stored record only captions its column "CUSTOM"
 *   at the opening (`UiEquipSwitch`, `openArmory`'s `chosen`).
 * - **the stick** (AM-2, research 340 §2): the screen is a dialog of the menu framework in the original, so the left
 *   stick's flick reaches it as it reaches every dialog -- one d-pad press as an axis passes 0.6, re-armed within 0.2,
 *   no repeat (`ArmoryStick`).
 *
 * - **its rules as they stand** (LATER 2834; an adaptation, as the room's bans are): the bans or the `EQlimit` valve changed
 *   while the screen is open are taken by it in place, the player where he stood (`renew`), and a kept choice they
 *   refuse is given up for its type's own kit (`allowed`). The bans are the room's own word, its socket's. **The preset is
 *   not**: it is the front end's valve, written by every join with the game's other settings -- a listed join and CREATE
 *   GAME (`@s2u/ui` `GameLobbyCommands.enterGameLobby`), a random or an invite join (`randomGameFound`, as r0004's random
 *   join writes it, research 265 §2.7; LATER 1539's valve half, the root of LATER 2989) -- so the screen opens on the
 *   joined room's preset. The host's in-session refresh of it is not ported (LATER 3010).
 *
 * Not done here: the screen's labels are the pad's glyphs (the menus' device), never the keyboard's.
 */

/** The dialog the shared screen takes over. */
export const LOBBY_ARMORY_DIALOG = 'dlg_equipment_mp.rdr' as const;

/**
 * LOBBY_CHOICE_ABANDON_READING (ARMORY-SAVE, research 167 §6): the session's choice -- the console's `IDFromBriefing`,
 * a TEMP valve -- is gone with the match's load in every case, an abandoned match's too: the map's load drops the TEMP
 * valves (`FUN_002abd40` D:L151842 -> `FUN_00351cb0`, research 309 §2.3), so the lobby an abandoned match falls back to
 * re-arms from the record as after GAME COMPLETE. Here the page forgets it when the front end leaves the lobby and its
 * ARMORY (the match's load screen) and the room at the match's load (`Room.firstRound`). Settled by a capture of a
 * lobby choice across an abandoned match. [reading]
 */
export const LOBBY_CHOICE_ABANDON_READING = 'the choice gone with the match load, an abandoned match too' as const;
/** The game lobby, where the mission's data is read ahead. */
export const LOBBY_DIALOG = 'dlgGameLobby.rdr' as const;

/** The lobby's valves the disc's `Choose*` / `ChangeCharacterType` rows leave a choice in (research 167 R167.4), in the record's order. */
const CHOICE_VALVES = ['MpCharSet', 'primsel', 'secsel', 'equip1sel', 'equip2sel', 'equip3sel'] as const;

/** The pad's slots the screen reads (its controls' `BUTTON` bindings). */
const PAD_INPUT: Partial<Record<PadSlotName, ArmoryInput>> = {
  UP: 'up', DOWN: 'down', LEFT: 'left', RIGHT: 'right', CROSS: 'cross', CIRCLE: 'circle', SQUARE: 'square', TRIANGLE: 'triangle',
};

/**
 * LOBBY_QUICK_PAD_ADAPTATION (QSP.R1, `./inventoryMenu` `QUICK_SLOTS_PRESET_ADAPTATION`; the test room's
 * `ARMORY_QUICK_PAD_ADAPTATION`): the menus' L1 / L2 slots on the shared screen, the quick slots' buttons. The front end's
 * keys reach them as PageUp / PageDown (`./menuInput` `MENU_KEYS_READING`). No binding of the dialog's reads them
 * (`PAD_INPUT`), and the lobby's machine reads no pad while the screen is up (`./frontEnd` `menuFrame`), so they collide
 * with nothing (VC-9). A press of one is no press of the screen's own: it leaves the stick's flick as it was
 * (`ARMORY_STICK_SAME_FRAME_READING`), so with the switch off the screen reads as before.
 */
export const LOBBY_QUICK_PAD_ADAPTATION: Readonly<Partial<Record<PadSlotName, ArmoryQuickButton>>> = { TRIGGER_L1: 'l1', TRIGGER_L2: 'l2' };

/**
 * The map's stem the quick slots' pair is stored under (QSP.R7, `./quickSlotsStore`) for a mission: the stem of the
 * archive the match loads for it (`./lobbyMatch` `missionMapPath`: `mp<n>` -> `RUN/MP<n>.ZDB`), cut as the match's
 * part cuts it (`./matchArmory` `world`), which reads the pair at the seat's first spawn. Another name is upper-cased.
 */
export function lobbyQuickMap(mission: string): string {
  const m = /^mp(\d{1,3})$/i.exec(mission);
  const path = m ? `RUN/MP${Number(m[1])}.ZDB` : mission;
  return path.replace(/^.*\//, '').replace(/\.ZDB$/i, '').toUpperCase();
}

/** `FUN_0036a060`'s answer (`STICK`) to the d-pad press it stands for at a BUTTON control (`FUN_00377040` D:L271900-271915). */
const STICK_INPUT: Readonly<Record<number, ArmoryInput>> = { [STICK.UP]: 'up', [STICK.DOWN]: 'down', [STICK.LEFT]: 'left', [STICK.RIGHT]: 'right' };

/**
 * ARMORY_STICK_ARMING_READING (research 340 §2.3): the stick's arming (`DAT_003e0368`, one global of the menu framework)
 * runs at the top of every dispatch (`FUN_00368650` D:L263829-263849), and the dispatch runs only on a frame that is not
 * suspended (`FUN_003654c0` D:L262264-262269, R116.9). While the shared screen is open its own suspension stands for
 * the dispatch's (`Armory.taking`); before it opens -- the lobby's frames -- the arming runs at every read, where the
 * original's runs at the lobby's unsuspended dispatches only (the session's own stick, `MenuInput.stick`, is the
 * lobby's, and this one is not shared with it). So a stick held from the lobby into the screen is no flick, as a button
 * held from it is no press. [reading]
 */
export const ARMORY_STICK_ARMING_READING = 'armed at every read before the screen; at each unsuspended read while it is open' as const;

/**
 * ARMORY_STICK_SAME_FRAME_READING (research 340 §2.3): a frame with a button pressed hands the screen no flick. The
 * original's focused BUTTON control fires the first of its bindings, in the file's order, that matches the frame's
 * button bytes or the flick (`FUN_00377040` D:L271888-271930), one a frame. A flick the same way as the d-pad press is
 * the one binding either way; a flick another way with a button pressed is the binding that comes first in the file in
 * the original (`EquipWeaponBtn` binds SQUARE, UP, DOWN, LEFT, CIRCLE, RIGHT, TRIANGLE in that order) and the press here.
 * And CROSS (the review's F3): the control takes it through its vtable +0x74 before the binding loop (D:L271883-271885),
 * so CROSS with a flick does both in the original; here the CROSS, and no flick. [reading]
 */
export const ARMORY_STICK_SAME_FRAME_READING = 'a frame with a press takes no flick' as const;

/**
 * The left stick on the ARMORY (AM-2, research 340 §2): `dlg_equipment_mp.rdr` is a dialog of the menu framework, run
 * by its dispatch `FUN_00368650` (D:L263804-264248) like every front-end dialog. Its d-pad bindings are its BUTTON
 * controls' (`EquipMpSealBtn` / `EquipMpTerrBtn` and `EquipWeaponBtn` UP, DOWN, LEFT and RIGHT; `EquipMPDoneBtn` UP and
 * DOWN), and none carries a `STATE` -- every one is FALLING, the press (the disc's layout, research 340 §2.2). A focused BUTTON
 * control fires a FALLING UP / DOWN / LEFT / RIGHT binding on the stick's flick as on the press (`FUN_00377040`
 * D:L271900-271915, `FUN_0036a060` D:L264743-264799; research 116 R116.10). So a flick is that d-pad press here: one
 * step as an axis passes 0.6 from an armed stick, re-armed once both axes are back within 0.2, never a held repeat; the
 * diagonals settle as `MenuStick.direction` does (research 116 §7). The stick is in the game's signs (x positive left,
 * y positive up: `PadSnapshot`, `./menuInput` `MENU_STICK_READING`).
 */
export class ArmoryStick {
  private readonly stick = new MenuStick();

  /**
   * One read: armed when the dispatch would run (`dispatching`, `ARMORY_STICK_ARMING_READING`); the d-pad input the flick
   * stands for, or null.
   */
  read(x: number, y: number, dispatching: boolean): ArmoryInput | null {
    if (!dispatching) return null;
    this.stick.arm(x, y);
    return STICK_INPUT[this.stick.direction()] ?? null;
  }
}

export interface LobbyArmoryPorts {
  /** The mission's data with its world (`armoryFromDisc(source, missionMapPath(m), M, { models: false, world: true })`); null when it will not read. */
  load(mission: string): Promise<ArmoryData | null>;
  /** The UI models' geometry and textures, as the menus read them (`./menuArt`). */
  model(name: string): UiModelGeometry | null;
  modelTextures: UiTextures;
  /** The front end's valves (the lobby's `player_team`, `EQlimit`, the choice valves). */
  valves(): ValveStore;
  /** A UI variable's string (`GAMENAMEVAR`, `MEDIUS_LOBBY_NAME`), or null. */
  uiVar(name: string): string | null;
  /** The account's records (`@s2u/ui`'s `ArmoryProfileCommands`, the lobby's). */
  profile: Pick<ArmoryProfileCommands, 'record' | 'mode'>;
  /** The game's mission (`GameLobbyCommands.missionName`), '' with none. */
  mission(): string;
  /** A sound of the screen, on the menus' cues: a script's `SOUND` with its own volume, pan and pitch (`cue`). */
  sound(name: ArmorySound, cue?: ArmoryCue): void;
  /** DONE or Triangle: `SWITCHMENU(dlgGameLobby.rdr)` on the front end's queue. */
  back(): void;
  /**
   * ARMORY-SAVE: a choice to the room as the seat's next type and kit (`char` the column within the side, `picks` the
   * steps that reach its kit): the game socket's `loadout` request. Absent, the choice stays on the page.
   */
  loadout?(side: Side, choice: { char: number; picks: readonly { slot: number; id: number }[] }): void;
  /** ROOM-BANS: the bans of the room the game's socket is in (`GameSocketHost.bans`: none before a game's first welcome); read each frame. Absent: none. */
  bans?(): RoomBans;
  /** WM.R25: the screen stays live under popup 47 (`ARMORY_PULLOUT_LIVE_OWNER`, the default); false is the original's modal popup. */
  pulloutLive?: boolean;
  /**
   * QSP.R7: the quick slots' pair's store -- this browser's own key (`./quickSlotsStore`), never the account's records
   * (SVC-24); absent, the page's `localStorage` (`pageQuickStore`).
   */
  quickStore?: TipStore;
  /** The switch (`QUICK_SLOTS_PRESET_ADAPTATION`); absent, the constant's (the tests' seam). */
  quickOn?: boolean;
}

/**
 * ARMORY_PULLOUT_LIVE_OWNER (WM.R25, a departure from the original on the owner's word, INTAKE 98, 2026-11-16: "the 5 sec
 * countdown should let you finish picking your weapon not freeze you"; product track: input under a notice, not the room,
 * the bridge or the count). The original's pull-out is the disc's `dlg_equipment_mp.rdr` `UiBackToLobby`: on the launch
 * count's first tick popup 47 ("taken back to the game lobby in 5 seconds"), WAIT 5, `SWITCHMENU` to the lobby (research
 * 95 R95.7, 167 R167.3), and a shown popup takes every press (`FUN_00368650`, research 182 §2.4) -- so for those 5 s the
 * ARMORY did not move (a reading of the disc's script; no capture). With this on, the script's timing and its popup stand
 * but the popup is a notice over a screen that still takes the pad and the taps: every change goes on to the room as before
 * (`loadout`, flushed when the SWITCHMENU closes the screen), and DONE (or Triangle on character select; on a weapon row
 * Triangle opens its confirm as ever) returns to the lobby at once -- but in the wait's last `PULLOUT_BACK_CUTOFF_S`, where
 * the page's own switch would race the script's (the old dialog's scripts tick on under the fader, `menuShell.ts` A3/A4,
 * and the script's SWITCHMENU would then push a second lobby onto the history), the screen closes and the script's
 * SWITCHMENU, at most half a second away, takes the player back. Off (a port's `pulloutLive: false`): the original's modal
 * popup.
 */
export const ARMORY_PULLOUT_LIVE_OWNER = true;

/**
 * WM.R25's last window, s: the script's WAIT 5 (`UiBackToLobby`, research 95 §4.1) less the fader's longest close -- its
 * opacity climbs 2 a second from 0 to full (`menuShell.ts` A4, D:L262277-262286), 0.5 s. A DONE or Triangle at or past it
 * leaves the switch to the script.
 */
export const PULLOUT_BACK_CUTOFF_S = 4.5;

type Phase = 'idle' | 'open' | 'left' | 'yielded';

/** The room's two rules on a kit, as the page has them: its bans and its equipment preset (`EQlimit`). */
interface RoomRules { bans: RoomBans; eqLimit: number }

/** The rules as the screen's world names them (`ArmoryWorld`): no bans, none named. */
const worldRules = (r: RoomRules): Pick<ArmoryWorld, 'eqLimit' | 'bans'> => ({ eqLimit: r.eqLimit, ...(hasBans(r.bans) ? { bans: r.bans } : {}) });

/** A choice kept for the session: the type, its kit, the picks that reach it, and the rules it was made under. */
interface HeldChoice { type: number; kit: Loadout; picks: readonly KitPick[]; rules: RoomRules }

export class LobbyArmory {
  readonly armory: Armory;
  /** The textures the draw list names (`./armoryRaster`). */
  readonly textures: UiTextures;
  private phase: Phase = 'idle';
  private time = 0;
  private data: { mission: string; got: ArmoryData | null; done: boolean } | null = null;
  private bitmaps = new Map<string, { width: number; height: number; data: Uint8ClampedArray }>();
  private sizes: Record<string, { width: number; height: number }> = {};
  private prev: ReadonlySet<PadSlotName> | null = null;
  /** The left stick's flick (`ArmoryStick`), armed across the lobby's reads and the screen's. */
  private readonly stick = new ArmoryStick();
  /** The type and kit chosen in this session, by `MISSION:side` (what `Armory.open` takes as the page's). */
  private readonly held = new Map<string, HeldChoice>();
  /** The rules the screen stands on: those it was opened with, or took since (`renew`). */
  private rules: RoomRules = { bans: NO_BANS, eqLimit: 0 };
  private pulled = false;
  /** When popup 47 was seen (the screen's clock), for `PULLOUT_BACK_CUTOFF_S`. */
  private pulledTime = 0;
  private opening = false;
  private leaving = false;
  /** The screen's last frame, kept up after DONE or Triangle until the dialog is left (`left`). */
  private shown: UiDrawItem[] = [];
  /** ARMORY-SAVE: the changes on their way to the room (`loadout`), the last one in the debounce taken. */
  private readonly send: ArmorySend<{ exit: ArmoryExit; side: Side }>;
  /** The seat's side the session's choices were held for: another side forgets them (SWITCH TEAMS). */
  private heldSide: Side | null = null;

  constructor(private readonly o: LobbyArmoryPorts) {
    this.armory = new Armory({
      clock: () => this.time,
      change: (exit, side) => { this.choose(exit, side); },
      closed: () => { this.closed(); },
      sound: (name, cue) => { if (!(this.opening && name === '.DINK')) o.sound(name, cue); },
      store: {
        // The account's record of the game's mission and the seat's side (the key the screen asks by is the test room's).
        get: () => { const p = o.profile.record(); return p ? JSON.stringify(p) : null; },
        set: (_key, value) => { this.store(value); },
      },
      names: () => ({ game: o.uiVar('GAMENAMEVAR') ?? '', room: o.uiVar('MEDIUS_LOBBY_NAME') ?? '' }),
      device: () => 'pad',
      modelParts: (m) => o.model(m)?.parts.map((p) => p.node) ?? null,
      // QSP.R7: the quick slots' pair in this browser's key; no body in the lobby, so none set live (the match's first
      // spawn takes it, `InventoryMenu.firstSpawn`).
      quickStore: o.quickStore ?? pageQuickStore,
      ...(o.quickOn === undefined ? {} : { quickOn: o.quickOn }),
    });
    this.textures = armoryTextures(this.bitmaps, o.modelTextures);
    this.send = armorySend((c) => { o.loadout?.(c.side, { char: c.exit.type, picks: c.exit.picks }); });
  }

  /** A lobby valve's value, read without making or promoting it (`find`, not `acquire`); null when it is not held. */
  private valve(name: string): number | null { return this.o.valves().find(name)?.value ?? null; }
  private setValve(name: string, value: number): void {
    const v = this.o.valves();
    v.acquire(name, VALVE_TYPE.PERM);
    if (v.find(name)?.value !== value) v.set(name, value, VALVE_TYPE.PERM);
  }

  private side(): Side | null {
    const team = this.valve('player_team');
    return team === 0 ? 'seal' : team === 8 ? 'terrorist' : null;
  }

  /** The mission's data read once (a new mission, read again). */
  private want(mission: string): void {
    if (mission === '' || this.data?.mission === mission) return;
    const entry: { mission: string; got: ArmoryData | null; done: boolean } = { mission, got: null, done: false };
    this.data = entry;
    this.o.load(mission).then((d) => { entry.got = d; }, () => { entry.got = null; }).finally(() => { entry.done = true; });
  }

  /** The data for the game's mission, when in and whole (a layout, a roster, a world). */
  private ready(): ArmoryData | null {
    const d = this.data, mission = this.o.mission();
    if (!d || d.mission !== mission || !d.done || !d.got?.layout || !d.got.roster || !d.got.world) return null;
    return d.got;
  }

  /**
   * Whether the shared screen has `dialog` now or takes it on this frame: open, or the ARMORY built with its data in for
   * a seat of a side. The session mutes the dialog's own sounds while it does.
   */
  owns(dialog: string | null): boolean {
    if (this.phase === 'open' || (this.phase === 'left' && dialog === LOBBY_ARMORY_DIALOG)) return true;
    return this.phase === 'idle' && dialog === LOBBY_ARMORY_DIALOG && this.ready() !== null && this.side() !== null;
  }

  /**
   * Whether the shared screen is up (it draws, it takes the pad): open, or closed by DONE or Triangle with the dialog
   * not yet left -- its last frame stays up and the pad reaches nothing (the dialog underneath never shows, the
   * generic runtime's without the images, for the frames before `SWITCHMENU` builds the lobby).
   */
  hosting(): boolean { return this.phase === 'open' || this.phase === 'left'; }

  /**
   * One front-end frame, after the machine's: `dialog` the shell's current dialog, `popupShown` whether its popup shows.
   * Reads the mission's data in the lobby; opens over the ARMORY's dialog; closes when the dialog is left; the pull-out.
   * `switching`: the shell has a switch in flight. `dialog` is named from the asking on, while the lobby still fades to
   * black; the menus take no input until the dialog is built (`r0004:0x003836a0`, D4:L284427-284434) and drop a request
   * made before (`r0004:0x00383c30`), so the screen opens at the build: opened sooner, a Triangle closed it for good (B327).
   */
  frame(dt: number, dialog: string | null, popupShown: boolean, switching = false): void {
    this.time += dt;
    // ARMORY-SAVE: the session's choices are the console's IDFromBriefing -- gone with the game lobby (a dialog that is
    // neither it nor its ARMORY: the match's load screen, the BRIEFING ROOM) and with a change of side.
    const side = this.side();
    if ((dialog !== null && dialog !== LOBBY_DIALOG && dialog !== LOBBY_ARMORY_DIALOG) || (side !== null && this.heldSide !== null && side !== this.heldSide)) {
      this.send.flush();
      this.held.clear();
    }
    if (side !== null) this.heldSide = side;
    if (dialog === LOBBY_DIALOG || dialog === LOBBY_ARMORY_DIALOG) this.want(this.o.mission());
    if (dialog !== LOBBY_ARMORY_DIALOG) {
      if (this.phase === 'open') { this.leaving = true; this.armory.close(); this.leaving = false; }
      this.phase = 'idle';
      this.shown = [];
      return;
    }
    if (this.phase === 'idle' && !switching && this.owns(dialog)) this.open();
    if (this.phase !== 'open') return;
    this.renew();
    if (popupShown && !this.pulled) {
      // `UiBackToLobby` shows popup 47 once the clock it copied into ArmoryClock has ticked; any other popup is an error's.
      const clock = this.valve('ArmoryClock');
      if (clock !== null && clock !== this.valve('mp_x_sec_clock')) { this.pulled = true; this.pulledTime = this.time; this.armory.pullOut(); this.send.flush(); }
      else { this.leaving = true; this.armory.close(); this.leaving = false; this.phase = 'yielded'; return; }
    }
    this.armory.frame(dt);
  }

  /**
   * LATER 2834: whether the rules are no longer those the open screen stands on. Bans gone to none are no change: a room's
   * are fixed when it is made (`match/src/room.ts` `setRoomBans`) and its reconnects keep them (`GameSocketHost.bans`), so
   * under an open screen none means no room to name any -- the seat ended, the client let go -- and the screen is left as
   * it is for the frames until its dialog is.
   */
  private rulesChanged(): boolean {
    if ((this.valve('EQlimit') ?? 0) !== this.rules.eqLimit) return true;
    const bans = this.o.bans?.();
    return bans !== undefined && hasBans(bans) && !sameBans(bans, this.rules.bans);
  }

  /** The rules as the page has them now. */
  private rulesNow(): RoomRules { return { bans: this.o.bans?.() ?? NO_BANS, eqLimit: this.valve('EQlimit') ?? 0 }; }

  /**
   * LATER 2834, 2992: the open screen on the room's rules as they stand -- when they changed (`rulesChanged`), taken by it in
   * place (`Armory.setRules`). Not `Armory.setWorld`, the match's way: that closes the screen, and here a close is the
   * player's leaving (`closed`: `back`, SWITCHMENU to the lobby), while opening it again stood him on the first type, so that
   * his next CROSS chose and sent one he did not mean, and played the opening's sounds over. The player stays where he stood,
   * on the same row and under the same popup; nothing closes or sounds, and the opening is not run again (a row whose item
   * the rules replaced shows the new one: `Armory.reshow`). The kept choice goes in as the new rules allow it (`allowed`),
   * which alone may send: a refused one's replacement, in the place of the refused one where that still waits in the
   * debounce. Looked at before a press and a tap too, so neither steps onto what the new rules took away.
   */
  private renew(): void {
    if (!this.rulesChanged()) return;
    this.rules = this.rulesNow();
    const side = this.side(), kept = side === null ? undefined : this.held.get(`${this.o.mission().toUpperCase()}:${side}`);
    this.armory.setRules(worldRules(this.rules), () => (kept && side ? this.allowed(kept, side) : null));
  }

  /**
   * LATER 2834: the kept choice as the room takes it under the rules the screen stands on. Made under the same rules, it
   * stands; made under others (the bans not named yet, another room's), it is what they leave of it (`kitUnder`): the same
   * kit where the room's own replay still reaches it, else the type's own. Anything but the same kit by the same picks is
   * handed on as a choice is, so the room, the lobby's valves and the next opening have it too.
   */
  private allowed(held: HeldChoice, side: Side): HeldChoice {
    const ctx = this.armory.context();
    if (!ctx?.kits[held.type] || (held.rules.eqLimit === this.rules.eqLimit && sameBans(held.rules.bans, this.rules.bans))) return held;
    const { kit, picks } = kitUnder(ctx, held.type, held.kit, held.picks);
    const same = kit.every((id, i) => id === held.kit[i])
      && picks.length === held.picks.length && picks.every((p, i) => p.slot === held.picks[i]!.slot && p.id === held.picks[i]!.id);
    return same ? held : this.choose({ type: held.type, kit, picks }, side);
  }

  private open(): void {
    const data = this.ready(), side = this.side();
    if (!data || !side || !data.world) return;
    const mission = this.o.mission().toUpperCase();
    for (const [n, rgba] of data.bitmaps) this.bitmaps.set(n.toLowerCase(), rgba);
    this.sizes = { [ARMORY_WHITE]: { width: WHITE_TEXEL.width, height: WHITE_TEXEL.height } };
    for (const [n, rgba] of this.bitmaps) this.sizes[n] = { width: rgba.width, height: rgba.height };
    this.armory.setData(data);
    this.rules = this.rulesNow();                                     // ROOM-BANS: the room's, as its socket heard them
    // The map named as the match names it (`lobbyQuickMap`: `mp2` -> MP2, the quick slots' key the first spawn reads).
    this.armory.setWorld({ arsenal: data.world.arsenal, valves: data.world.valves, side, map: lobbyQuickMap(this.o.mission()), archive: data.archive, ...worldRules(this.rules) });
    this.pulled = false;
    this.opening = true;
    const kept = this.held.get(`${mission}:${side}`);
    const held = kept ? this.allowed(kept, side) : null;
    const opened = this.armory.open(held, { chosen: held !== null });   // ARMORY-SAVE: a choice since the lobby's entry stands
    this.opening = false;
    this.phase = opened ? 'open' : 'yielded';
  }

  /**
   * A change made (live): held for the screen's next opening on this mission and side (the type and kit the session
   * holds, as the original's characters keep a choice in memory for the session), and the lobby's valves as the disc's
   * rows leave them.
   */
  private choose(exit: ArmoryExit, side: Side): HeldChoice {
    const held: HeldChoice = { ...exit, rules: this.rules };
    this.held.set(`${this.o.mission().toUpperCase()}:${side}`, held);
    this.send.push({ exit, side });                                          // ARMORY-SAVE: to the room, as the seat's own
    const values = [charSetOf(side, exit.type), ...exit.kit.map((id) => uiOf(id))];
    CHOICE_VALVES.forEach((n, i) => { this.setValve(n, values[i]!); });
    return held;
  }

  /** The screen's store: a record (Square: modes 1 and 3) or its valid byte cleared (Circle: 7 and 3). */
  private store(value: string): void {
    let p: { charSet?: unknown; items?: unknown; valid?: unknown };
    try { p = JSON.parse(value) as typeof p; } catch { return; }
    if (p.valid === false) { this.o.profile.mode(7); this.o.profile.mode(3); return; }
    if (typeof p.charSet === 'number' && Array.isArray(p.items)) {
      [p.charSet, ...(p.items as number[])].forEach((v, i) => { if (CHOICE_VALVES[i]) this.setValve(CHOICE_VALVES[i]!, v); });
    }
    this.o.profile.mode(1);
    this.o.profile.mode(3);
  }

  /** Popup 47 takes the input: the pull-out shown and WM.R25 off (the original's modal popup). */
  private frozen(): boolean { return this.pulled && !(this.o.pulloutLive ?? ARMORY_PULLOUT_LIVE_OWNER); }

  private closed(): void {
    this.send.flush();                                                       // ARMORY-SAVE: the screen left: the last change now
    if (this.phase !== 'open') return;
    this.phase = 'left';
    // WM.R25: in the pull-out's last window the script's own SWITCHMENU takes the player back (PULLOUT_BACK_CUTOFF_S).
    const late = this.pulled && this.time - this.pulledTime >= PULLOUT_BACK_CUTOFF_S - 1e-9;
    if (!this.leaving && !late) this.o.back();
  }

  /**
   * The pad read for this frame, every frame (the session hands it each read, so a button held into the screen from
   * the lobby -- the CROSS that chose the ARMORY -- is no press): a slot down now and not at the read before is one step,
   * while the screen is up; while popup 47 shows, only under WM.R25 (`ARMORY_PULLOUT_LIVE_OWNER`). The left stick's flick is the d-pad press it stands for
   * (`ArmoryStick`): armed at every read but a suspended one of the open screen (`ARMORY_STICK_ARMING_READING`), handed
   * on in a frame with no press (`ARMORY_STICK_SAME_FRAME_READING`).
   */
  pad(snap: PadSnapshot = NO_PAD): void {
    if (this.phase === 'open') this.renew();                          // LATER 2992: a press steps under the rules as they stand
    const was = this.prev;
    this.prev = new Set(snap.down);
    const flick = this.stick.read(snap.stickX, snap.stickY, this.phase !== 'open' || this.armory.taking());
    if (this.phase !== 'open' || was === null || this.frozen()) return;
    let pressed = false;
    for (const b of snap.down) {
      const input = PAD_INPUT[b];
      if (input && !was.has(b)) { pressed = true; this.armory.input(input); }
      const quick = LOBBY_QUICK_PAD_ADAPTATION[b];
      if (quick && !was.has(b)) this.armory.input(quick);              // QSP.R1: the quick slots', no press of the screen's
    }
    if (flick && !pressed) this.armory.input(flick);
  }

  /** A tap at a frame point (640 x 448): the presses under it (`armoryTap`); while popup 47 shows, only under WM.R25. */
  tap(x: number, y: number): boolean {
    if (this.phase !== 'open' || this.frozen()) return false;
    this.renew();                                                     // LATER 2992: as a press
    return this.armory.tap(x, y);
  }

  /** The screen's frame as the front end's draw list (`./armoryRaster`); its last one while it is `left`. */
  drawList(): UiDrawItem[] {
    if (this.phase === 'left') return this.shown;
    if (this.phase !== 'open') return [];
    return (this.shown = armoryDrawList(this.armory.quads(this.sizes), this.armory.models(), this.sizes, (n) => this.o.model(n)));
  }
}
