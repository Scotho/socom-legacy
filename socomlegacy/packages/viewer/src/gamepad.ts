/**
 * The controller (web sprint 2, W2.7; ruling W2.R5, the owner's word of 2026-09-28): a pad drives the fly camera and
 * the walk with one mapping, the game's own layout, through the one input structure the keys and the touch stick
 * already feed.
 *
 * - **The pad.** The Gamepad API's standard mapping (W3C Gamepad, "Remapping": buttons 0-3 the face buttons bottom,
 *   right, left, top; 4/5 the bumpers; 6/7 the triggers; 8/9 back and start; 10/11 the stick clicks; 12-15 the d-pad;
 *   axes 0/1 the left stick, 2/3 the right, y growing down) read as the PS2 pad the launcher maps it to -- by
 *   position, never by a family's letter (third_party/ps2recomp/ps2xShared/include/launcher/mapping.h:48-50, and its
 *   default table, ps2xShared/src/mapping.cpp:16-25: face down is Cross, face up Triangle, and so on).
 * - **The layout** is data, `PAD_LAYOUT`: each row a control, the action, and the source it rests on -- or `assumed`
 *   where the repository does not say what that button does in SOCOM II. Never an assumption presented as documented.
 * - **The input** is `Input`: the move and look pairs and the actions, which `padInput` reads off a pad through the
 *   table and `mergeInput` merges with the touch stick's. The pairs take the touch stick's shaping (`./touch`,
 *   `stickVector`'s dead zone and rescale) without its rim (`padStick`), so the walk can undo it (`padRaw`).
 * - **The presets** (OPT-14, web research 344): `padInput` with no layout reads the pad through the page's active
 *   `controller.rdr` config (`./controllerConfigs`, CONTROLLER PRESETS' `SetControllerConfig` and `UIStoreOptions`) --
 *   `padMapOf`, `padMapInput`; Default's map is `PAD_LAYOUT`'s, which stays the panel's table with its citations.
 * - **The watch** (`PadWatch`) says when a pad comes and goes, from the events and from the poll alike.
 */
import { COD_MODERN_FIXED, COD_MODERN_NAME } from './controllerModern';
import { GROUP_COMBAT, GROUP_GENERAL, GROUP_MOVE, GROUP_STANCE, GROUP_WEAPONS } from './controlsList';
import {
  CONTROLLER_RESULTS, controllerConfigs, STRAFE_DIGITAL_SIGN_READING, type ControllerConfigRecord, type ControllerResult, type StickSlot,
} from './controllerConfigs';
/** The standard mapping's buttons, named as the PS2 pad's (W3C Gamepad standard layout, by position). */
export const PAD_BUTTON = {
  Cross: 0, Circle: 1, Square: 2, Triangle: 3, L1: 4, R1: 5, L2: 6, R2: 7,
  Select: 8, Start: 9, L3: 10, R3: 11, Up: 12, Down: 13, Left: 14, Right: 15,
} as const;
export type PadButton = keyof typeof PAD_BUTTON;

/** The standard mapping's sticks: the axis pair of each, x then y, y growing down (W3C Gamepad standard layout). */
export const PAD_STICK = { 'L-stick': [0, 1], 'R-stick': [2, 3] } as const;
export type PadStick = keyof typeof PAD_STICK;

/**
 * The stick dead zone, radial: a push shorter than this reads as nothing, and past it the length is rescaled so the
 * zone's edge is 0 and the rim 1 (`./touch`, `stickVector`). 0.15 is the launcher's default (`padDeadZone`,
 * ps2xShared/include/launcher/launcher_config.h, `padDeadZone`) and the runtime's since 2026-09-16
 * (ps2xRuntime/include/runtime/host_gamepad_select.h:39-47). The runtime applies it per axis (`hostPadAxis`, :70-79);
 * radial here, so a diagonal is not pulled onto the axes. It is the shaping constant, no longer a new pad's default
 * (`PAD_DEAD_ZONE_DEFAULT_ADAPTATION`).
 */
export const PAD_DEAD_ZONE = 0.15;

/**
 * A new pad's default dead zone (0.05; WM-PAD-DEADZONE), re-exported beside the shaping constant it is not. It is
 * declared in `./startupSettings`, which must not import this module: this module reaches `./startupSettings` through
 * `./controllerModern`, whose stored key is built from `SETUP_KEY` as it loads.
 */
export { PAD_DEAD_ZONE_DEFAULT_ADAPTATION } from './startupSettings';

/**
 * An analogue button past this value counts as down when the browser does not say `pressed` itself. `pressed` is the
 * standard's own word and wins; the value is for a pad, or a test's fake, that reports only the value.
 */
export const PAD_PRESS = 0.5;

/** The actions that are on or off: each is one or more buttons. */
export type PadFlag = 'jump' | 'crouch' | 'prone' | 'stance' | 'boost' | 'fire' | 'zoom' | 'zoomOut' | 'fireMode' | 'action' | 'leanLeft' | 'leanRight' | 'mode' | 'swap1' | 'swap2' | 'inventory' | 'scoreboard' | 'reload';
export const PAD_FLAGS: readonly PadFlag[] = ['jump', 'crouch', 'prone', 'stance', 'boost', 'fire', 'zoom', 'zoomOut', 'fireMode', 'action', 'leanLeft', 'leanRight', 'mode', 'swap1', 'swap2', 'inventory', 'scoreboard', 'reload'];
export type PadAction = 'move' | 'look' | PadFlag;

/**
 * What the pad, the keys' lanes and the touch stick ask for in one frame. The pairs are in the unit disc but for a
 * pad's corner (`padStick`, up to 1.487 a side): `moveX`
 * right and `moveY` forward, the touch stick's frame (`./touch`, `stickVector`); `lookX` right and `lookY` up. The
 * actions mean the same button in both modes (W2.R5): `jump` is a jump on foot and up in the fly camera, `crouch` a
 * crouch on foot and down; `mode` is the walk/fly switch `G` is. `stance` is the game's stance button (Triangle): a tap
 * and a hold mean different things on foot (`./play`, `StanceButton`), and it is down in the fly camera like `crouch`.
 * `boost` is the fly camera's alone: the walk has no sprint. `zoom` and `zoomOut` are the zoom's steps in and out (d-pad
 * Up and Down) and `fireMode` the fire-mode switch (L3), one press a step (`pressedSince`; research 84). `action` is the
 * game's Action button (Cross: the climb, the ladder's slide) and `leanLeft` / `leanRight` its peek (the d-pad's left
 * and right, held; web research 86 section 7.4). All the walk's alone.
 */
export interface Input {
  /** Browser layout: one physical press carries reload/use; a menu consuming use also consumes its reload. */
  pairedReload?: boolean;
  /** Native pressure, 0..1 including release; absent for the digital tap/hold adaptation. Research 373. */
  stancePressure?: number;
  /** LATER 3598: the original's stance press decided on this frame (`./controllerInput` `StancePress`, `FUN_00594cf0` D:L453336-453425). */
  stancePress?: 'light' | 'full';
  /**
   * LATER 1059 (`./stanceButton` `STANCE_TOUCH_EVENT_TIME_ADAPTATION`; a browser adaptation): the stance lane's press
   * length by its input events' own times (pointerdown to pointerup), seconds -- set by the touch pad once the lift is
   * in and the button is still held for this frame's read. Absent: no such time (a pad, a key, a press still down);
   * the frame loop's time decides.
   */
  stanceLength?: number;
  /**
   * LATER 1059 (the same adaptation): the stance lane is held by the touch layer with its press time by its event, so a
   * lift may still be queued behind a stalled frame (`./stanceButton` `TOUCH_STALL_FRAME_S_ADAPTATION`). Absent: a pad, a key.
   */
  stanceTimed?: boolean;
  /** A synthetic USB neutral cancels a press; it is not a physical release. Nor is the R2 inventory's take of a held
   *  stance lane (`./inventoryMenu` `frame`, #702's review). */
  stanceCancelled?: boolean;
  /**
   * OT.R107 (the owner, 2026-11-06; a browser adaptation of SEPARATE, STM.R1 / OT.R67): `stance` is held only by a pad's
   * Triangle that the SEPARATE Prone bind's button drives (`./controllerInput` `poll`, the pad's `stanceOff`) -- Triangle's
   * action for every reader of `stance` as Triangle (the R2 inventory's close, the spectator's jump), none for the stance
   * lane (`stanceLane`).
   */
  stanceOff?: boolean;
  moveX: number; moveY: number;
  lookX: number; lookY: number;
  /**
   * PZG (finding 14; a browser adaptation's bookkeeping, no game value): the radial zone each pair was shaped with
   * (`padStick`) -- the pad's browser dead zone, `./controllerInput` `poll`'s `stickZone` -- so the walk undoes that
   * zone (`padRaw`) and the game reads the pad's push itself past it. Absent: `PAD_DEAD_ZONE` (the touch stick's, a
   * keyboard's, an agent's, a pad read without calibration).
   */
  moveZone?: number; lookZone?: number;
  jump: boolean; crouch: boolean; stance: boolean; boost: boolean; fire: boolean; zoom: boolean;
  /** PP-5 (OT.R67): the pad profile's Prone bind (`./setupPad` `GamePad.prone`; no row of the layout), walking only: the full press. */
  prone: boolean;
  zoomOut: boolean; fireMode: boolean;
  action: boolean; leanLeft: boolean; leanRight: boolean; mode: boolean;
  /** The game's `SwapWeapon1` (L1), `SwapWeapon2` (L2) and `Inventory` (R2): the kit's slots, walking only (`./grenade`). */
  swap1: boolean; swap2: boolean; inventory: boolean;
  /** The multiplayer round's SELECT, held: the scoreboard (socomlegacy/docs/research/87-hud.md §12), walking only. */
  scoreboard: boolean;
  /** The game's `Reload` (R3; `R` on the keys), walking only: a press asks for a reload (`./fire` `Fire.reload`). */
  reload: boolean;
}

/** The input at rest: every axis 0, every action off. */
export function noInput(): Input {
  return {
    moveX: 0, moveY: 0, lookX: 0, lookY: 0,
    jump: false, crouch: false, prone: false, stance: false, boost: false, fire: false, zoom: false, zoomOut: false,
    fireMode: false, action: false, leanLeft: false, leanRight: false, mode: false, swap1: false, swap2: false, inventory: false,
    scoreboard: false, reload: false,
  };
}

/**
 * One row of the layout: a stick and the pair it drives, or a button and the action it holds. `documented` is the
 * file and section the binding rests on, or `'assumed'` where the repository does not say what the control does in
 * SOCOM II; `note` says why, and names the game's own meaning where the repository gives one that differs.
 */
export type PadRow = { documented: string; note: string } & (
  | { control: PadStick; action: 'move' | 'look' }
  | { control: PadButton; action: PadFlag });

// The sources, as the table cites them (relative to the repository's root).
const MAPPING_H = 'third_party/ps2recomp/ps2xShared/include/launcher/mapping.h';
const HOST_INPUT = 'third_party/ps2recomp/ps2xRuntime/src/lib/socom2_host_input.cpp';
const CROUCH_H = 'third_party/ps2recomp/ps2xRuntime/include/runtime/host_crouch_shortcut.h';
const LAUNCHER = 'third_party/ps2recomp/ps2xShared/src/launcher_config.cpp';
const STICKS = `${MAPPING_H}:25-27; ${HOST_INPUT}:297, :336`;
/** The grenades workstream's note on the kit's slots and the controls that select them. */
const GRENADES = 'socomlegacy/docs/research/85-grenades.md §9';
/** The alive R2 inventory, `CWeaponSel`: its buttons, edges and exits. */
const INVENTORY_SOURCES = 'socomlegacy/docs/research/94-the-arsenal.md §4.3; socomlegacy/docs/research/188-c9-world-render-platform.md §1.2';
/** The disc's control map: `READERC.ZAR/controller.rdr`, `ControllerConfigs` `Default`. */
const CONTROLLER_RDR = 'READERC.ZAR controller.rdr (Default)';
/** A binding the owner stated in words (the play-test of walk mode), not one the repository documents on its own. */
export const OWNER = 'owner, 2026-09-28';

/**
 * SOCOM II's layout as the owner gave it on 2026-09-28 (Square jumps, R1 fires, Triangle is the stance, Start
 * is the walk/fly switch, d-pad Up zooms, the left stick moves and the right looks), with what the repository documents beside it
 * where it does, and the viewer's own bindings marked `assumed`. Cross is the action and the d-pad's left and right the
 * peek (web research 86, from the game's own `controller.rdr` and pad read); research 84 adds the d-pad's Down (zoom
 * out) and L3 (the fire mode); research 87 SELECT (held, the multiplayer scoreboard); R3 the reload (the owner, 2026-09-29,
 * and the game's own controller.rdr). Circle holds the fly camera's boost, which R3 held before.
 */
export const PAD_LAYOUT: readonly PadRow[] = [
  {
    control: 'L-stick', action: 'move', documented: STICKS,
    note: 'the game reads the two sticks as movement and aim (mapping.h), and WASD is the left stick '
      + '(socom2_host_input.cpp:336)',
  },
  {
    control: 'R-stick', action: 'look', documented: STICKS,
    note: 'the other stick, the aim: IJKL on the keyboard (socom2_host_input.cpp:336); the look turns at the arrow '
      + 'keys\' rate',
  },
  {
    control: 'Square', action: 'jump', documented: `${OWNER}; docs/KNOWN.md (R139 row)`,
    note: 'jump on foot and up in the fly camera. The owner\'s word, and the disc\'s control dictionary agrees '
      + '(KNOWN.md R139: "X is Action, Square is Jump, Circle is TeamCommand")',
  },
  {
    control: 'R1', action: 'fire', documented: OWNER,
    note: 'held, the rifle fires at its rate; let go, it stops -- the mouse button\'s trigger. The owner\'s word '
      + '(socom2_host_input.cpp:297 puts fire among the shoulder buttons without saying which)',
  },
  {
    control: 'Triangle', action: 'stance', documented: `${OWNER}; ${CROUCH_H}:4-7; docs/INSTALL.md §6`,
    note: 'the stance button. Tap: stand and crouch toggle; hold: prone; from prone a tap stands. The game reads '
      + 'Triangle\'s pressure (a light press toggles crouch at release, a full one goes prone: PlayerUpd, '
      + 'FUN_00594cf0), and a browser pad\'s button is on or off, so a hold stands in for the full press; the hold\'s '
      + 'length is a guess (`STANCE_HOLD_S_PLACEHOLDER`, ./play). Down in the fly camera',
  },
  {
    control: 'L1', action: 'swap1', documented: `${GRENADES}; ${CONTROLLER_RDR}`,
    note: 'the game\'s L1: SwapWeapon1, the primary\'s slot (controller.rdr\'s Default; CSealCtrl 0x598280) -- back to the '
      + 'rifle, until the R2 inventory puts another slot there (FUN_0021bda0 L72629-72644). SOCOM II has no held aim: the views are third person, first person and the scope, all on the zoom '
      + '(research 84; right click, d-pad Up; first person restored by the owner, 2026-10-01)',
  },
  {
    control: 'Up', action: 'zoom', documented: OWNER,
    note: 'the zoom in: third person, first person, then the scope\'s levels (FUN_005445b0, research 84 section 7; a '
      + 'weapon without a scope goes on to the binoculars, 9x), a step a press, on foot only, no wrap. '
      + 'The owner\'s word (2026-09-28, first person and the binoculars 2026-10-01); the right mouse button steps it too, and wraps',
  },
  {
    control: 'Down', action: 'zoomOut', documented: 'socomlegacy/docs/research/84-accuracy-and-recoil.md §7',
    note: 'the zoom out, a step a press: down the scope\'s levels or out of the binoculars, to first person, then third person. The game\'s own zoom-out '
      + 'handler (the input byte beside d-pad Up\'s, FUN_00594cf0)',
  },
  {
    control: 'Start', action: 'mode', documented: OWNER,
    note: 'the viewer\'s walk/fly switch, as G is. The owner\'s word; in the game START is the pause and the menus '
      + '(socom2_host_input.cpp:294-296), the one button that takes a player out of play, as the fly camera is out of it',
  },
  {
    control: 'L3', action: 'fireMode', documented: 'socomlegacy/docs/research/84-accuracy-and-recoil.md §6',
    note: 'the game\'s fire mode: semi, burst, automatic and round, not while scoped (FUN_005c4600, research 84 '
      + 'section 6). The launcher\'s crouch shortcut on L3 (launcher_config.cpp `crouchShortcutHint`, the l3 branch) is gone: the stance is Triangle',
  },
  {
    control: 'Cross', action: 'action', documented: 'socomlegacy/docs/research/86-traversal.md §3.4; docs/KNOWN.md (R139 row)',
    note: 'the action on foot: climbs what the climb icon offers (in the air too, after a jump), slides down a ladder. '
      + 'The game\'s own: controller.rdr\'s Default maps X to Action (FUN_00594cf0 -> FUN_00592d50, decomp 452182)',
  },
  {
    control: 'Left', action: 'leanLeft', documented: 'socomlegacy/docs/research/86-traversal.md §4.1',
    note: 'held, the peek left on foot, moving or not (the press stops the walk), never starting during a reload (r0004 FUN_0059a6e0, L50): FUN_00594cf0 (decomp 453431-453457) reads the d-pad\'s left as '
      + 'the peek, held, not toggled',
  },
  {
    control: 'Right', action: 'leanRight', documented: 'socomlegacy/docs/research/86-traversal.md §4.1',
    note: 'held, the peek right on foot, moving or not (the same read, the d-pad\'s right)',
  },
  {
    control: 'L2', action: 'swap2', documented: `${GRENADES}; ${CONTROLLER_RDR}`,
    note: 'the game\'s L2: SwapWeapon2, the second-weapon swap (controller.rdr\'s Default; launcher_config.cpp '
      + '`crouchShortcutHint`, the l2 branch; host_crouch_shortcut.h, the R139 paragraph) -- a press takes up the kit slot '
      + 'assigned to L2 (FUN_00594cf0 0x5957d4), the controller\'s default slot 1.0 (FUN_00598280, decomp 454786): the '
      + 'Mark 23, the kit\'s sidearm (the PC\'s 2). No toggle back: every L2 press asks for that same fixed slot '
      + '(FUN_00594cf0 453301-453310, `ctrl+0x228`), and FUN_005c4b10 (478806) swaps nothing when the slot asked for is '
      + 'the one in the hand (`+0x824`); L1 / 1 returns the rifle',
  },
  {
    control: 'R2', action: 'inventory', documented: `${GRENADES}; ${CONTROLLER_RDR}; ${INVENTORY_SOURCES}`,
    note: 'the game\'s R2: Inventory (controller.rdr\'s Default), the menu of the kit\'s slots (CWeaponSel, FUN_0021bda0; '
      + './inventoryMenu): R2 opens it on the item in the hand, d-pad Up / Down step it, L1 / L2 put the highlighted item on '
      + 'that shoulder (refused when it is the other\'s), Triangle closes it unchosen, Cross or a new R2 takes the item up; '
      + '5 s without a step closes it. Each a press\'s edge (FUN_002d9ff0). While it is open Triangle, Square and Cross do nothing else (ctrl+0x221)',
  },
  {
    control: 'Select', action: 'scoreboard', documented: `${CONTROLLER_RDR}; socomlegacy/docs/research/87-hud.md §12`,
    note: 'held, the scoreboard, walking only: controller.rdr maps Select to TACMAP, but in a multiplayer round the game '
      + 'makes no tactical map and SELECT holds the scoreboard instead (shown on the press, refreshed each second, hidden '
      + 'on the release: FUN_0022be20). The viewer\'s tactical map stays on M',
  },
  {
    control: 'R3', action: 'reload', documented: `${CONTROLLER_RDR}; ${GRENADES}.1`,
    note: 'the reload on foot, as R is (the owner\'s ruling, 2026-09-29), and the game\'s own: controller.rdr\'s Default '
      + 'binds R3 to Reload, the pad result the player update reads with FUN_002c64e0(6) to arm the kit\'s reload timer '
      + '(FUN_005c32b0; FUN_00594cf0, decomp 453459-453463; research 84 section 18). It held the fly boost before, which '
      + 'moved to Circle',
  },
  {
    control: 'Circle', action: 'boost', documented: 'assumed',
    note: 'the fly camera\'s boost, as a double-tapped W or the touch stick held at its rim, not a game control (the '
      + 'game\'s Circle is TeamCommand, controller.rdr\'s Default, which the viewer does not have). On R3 until R3 became '
      + 'the reload (2026-09-29). There is no sprint on foot (the owner, 2026-09-28)',
  },
];

/**
 * What each action is called on the panel, on foot and in the fly camera: one button, the same motion in both where
 * there is one. `null` is an action the mode does not have -- fire is the walk's alone, the boost the fly
 * camera's alone (no sprint on foot), the action and the peek the walk's -- and the panel leaves that row out of that mode's table.
 */
export const ACTION_WORDS: Record<PadAction, { walk: string | null; fly: string | null }> = {
  move: { walk: 'move', fly: 'fly along the look' },
  look: { walk: 'look', fly: 'look' },
  jump: { walk: 'jump', fly: 'up' },
  crouch: { walk: 'crouch (tap toggles)', fly: 'down' },
  prone: { walk: 'prone (its own button)', fly: null },
  stance: { walk: 'stance: tap crouch, hold prone', fly: 'down' },
  boost: { walk: null, fly: 'boost' },
  fire: { walk: 'fire (held)', fly: null },
  zoom: { walk: 'zoom (first person, binoculars, scope)', fly: null },
  zoomOut: { walk: 'zoom out', fly: null },
  fireMode: { walk: 'fire mode', fly: null },
  action: { walk: 'action (climb, ladder slide)', fly: null },
  leanLeft: { walk: 'peek left (held)', fly: null },
  leanRight: { walk: 'peek right (held)', fly: null },
  mode: { walk: 'fly (as G)', fly: 'walk (as G)' },
  swap1: { walk: 'weapon swap 1: the rifle (1)', fly: null },
  swap2: { walk: 'weapon swap 2: the Mark 23 (2)', fly: null },
  inventory: { walk: 'item menu: d-pad Up / Down choose, Cross or R2 take, L1 / L2 set, Triangle close', fly: null },
  scoreboard: { walk: 'scoreboard (held)', fly: null },
  reload: { walk: 'reload', fly: null },
};

/**
 * The group each action is listed under in the Controls popover (the same names as the keys' list, `./controlsList`):
 * on foot, movement, combat, stance and traversal, weapons; in the fly camera, the movement and the general ones alone.
 */
export function padGroup(action: PadAction, mode: 'walk' | 'fly'): string {
  if (action === 'mode' || action === 'boost' || action === 'scoreboard') return GROUP_GENERAL;
  if (mode === 'fly') return GROUP_MOVE;
  switch (action) {
    case 'fire': case 'zoom': case 'zoomOut': case 'fireMode': case 'reload': return GROUP_COMBAT;
    case 'stance': case 'crouch': case 'prone': case 'action': case 'leanLeft': case 'leanRight': return GROUP_STANCE;
    case 'swap1': case 'swap2': case 'inventory': return GROUP_WEAPONS;
    default: return GROUP_MOVE;
  }
}

/** The order the groups are listed in. */
export const GROUP_ORDER: readonly string[] = [GROUP_MOVE, GROUP_COMBAT, GROUP_STANCE, GROUP_WEAPONS, GROUP_GENERAL];

/** A citation with each path cut to its file's name, for the panel: `docs/INSTALL.md §6` is `INSTALL.md §6`. */
export function shortSource(documented: string): string {
  return documented.replace(/(?:[\w.-]+\/)+([\w.-]+)/g, '$1');
}

/** What `padInput` reads: the part of a `Gamepad` the mapping needs. A real `Gamepad` is one. */
export interface GamepadLike {
  /** Explicit per-device browser adaptation; never inferred from a device name or a fractional trigger. */
  readonly nativePressure?: boolean;
  readonly stanceCancelled?: boolean;
  /** OT.R107: the logical Triangle is Triangle's action only, never the stance (`Input.stanceOff`; `./controllerInput` `poll`). */
  readonly stanceOff?: boolean;
  /** LATER 3598: the stance's button is read by its pressure (`./controllerInput` `poll`): its lane is no timed press. */
  readonly stanceByPressure?: boolean;
  /** LATER 3598: the original's press decided on this frame (`Input.stancePress`). */
  readonly stancePress?: 'light' | 'full';
  /** Separate Prone supplies Triangle only for menu back, not a browser layout weapon binding. */
  readonly triangleFromProneOnly?: boolean;
  /** PZG: the browser dead zone the sticks were guarded with (`./controllerInput` `calibrateStick`); absent, the default. */
  readonly stickZone?: number;
  /** LATER 1962: each stick's zone, [left (axes 0/1), right (2/3)]; absent, both are `stickZone`. */
  readonly stickZones?: readonly [number, number];
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

/** LATER 1962: the pad's two sticks' zones, [left, right]: `stickZones`, else `stickZone` on both, else the default. */
export const stickZonesOf = (pad: GamepadLike): readonly [number, number] =>
  pad.stickZones ?? [pad.stickZone ?? PAD_DEAD_ZONE, pad.stickZone ?? PAD_DEAD_ZONE];

/** An axis, centred when the pad does not have it or reports something that is not a number. */
function axis(pad: GamepadLike, index: number): number {
  const v = pad.axes[index];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function down(button: { readonly pressed: boolean; readonly value: number } | undefined): boolean {
  return button !== undefined && (button.pressed || button.value >= PAD_PRESS);
}

/**
 * A pad stick's pair through the radial dead zone and its rescale (the zone's edge 0, a push of 1 still 1), y flipped
 * so up is positive -- and **not** clamped to the rim: a pad whose corner reads (1, -1) keeps its corner at 1.487 a
 * side, so the walk can undo the shaping exactly (`padRaw`) and read the push per axis as the console's pad reader
 * does (`FUN_002da930` clamps each axis, not the pair: web research 88 section 4). The fly camera clamps what it uses.
 */
export function padStick(x: number, y: number, zone: number = PAD_DEAD_ZONE): { x: number; y: number } {
  const d = Math.hypot(x, y);
  if (d <= zone) return { x: 0, y: 0 };
  const s = (d - zone) / (1 - zone) / d;
  return { x: x * s + 0, y: -y * s + 0 };
}

/**
 * `padStick` undone: the pad's own push per axis (x right, y up) from a shaped pair -- the touch stick's too, which is
 * shaped the same way (`./touch` `stickVector`, the same 0.15). What the walk's look and move read the game's law from.
 * `zone` is the one the pair was shaped with (`Input.moveZone` / `lookZone`, PZG): with the pad's browser zone the
 * game reads the push itself past that zone, and zero inside it -- a pure drift guard, no floor and no rescale.
 */
export function padRaw(x: number, y: number, zone: number = PAD_DEAD_ZONE): [number, number] {
  const push = Math.hypot(x, y);
  if (push === 0) return [0, 0];
  const k = (zone + (1 - zone) * push) / push;
  return [x * k, y * k];
}

/**
 * `controller.rdr`'s control names (`FUN_002c6670` D:L167011-167083 names the configurable ones) on the standard pad's
 * buttons, by position as the rest of this file reads the pad. The original configurable names exclude Triangle and the d-pad: the game's
 * player update reads those off the pad in every original config (research 344 §3). Triangle's entry below serves
 * only the explicitly selected COD Modern browser mapping.
 */
export const CONTROLLER_RDR_BUTTON: Readonly<Record<string, PadButton>> = {
  X: 'Cross', Circle: 'Circle', Square: 'Square', Triangle: 'Triangle', L1: 'L1', L2: 'L2', R1: 'R1', R2: 'R2', Select: 'Select', Pause: 'Start',
  LeftStickTap: 'L3', RightStickTap: 'R3',
};

/**
 * Each digital result's lane (research 344 §7): TACMAP is SELECT's, which in a multiplayer round holds the scoreboard
 * (research 87 §12; `PAD_LAYOUT`'s Select row). TeamCommand has no lane: the voice reads its button by the preset
 * (`./voice/talkInput`); AimMode and the two strafes act on the axes (`padMapInput`).
 */
export const CONTROLLER_RESULT_LANE: Readonly<Partial<Record<ControllerResult, PadFlag>>> = {
  Action: 'action', Jump: 'jump', Fire: 'fire', FireMode: 'fireMode', Inventory: 'inventory', Reload: 'reload',
  SwapWeapon1: 'swap1', SwapWeapon2: 'swap2', TACMAP: 'scoreboard',
};

/** `PAD_LAYOUT`'s lanes no config holds: the stance, the zoom's two steps, the peek, the walk/fly switch, the fly camera's boost. */
export const PAD_FIXED_FLAGS: readonly PadFlag[] = ['stance', 'zoom', 'zoomOut', 'leanLeft', 'leanRight', 'mode', 'boost'];

/** A config as the pad reads it: each button's lanes, the axes' record, AimMode's and the two strafes' buttons. */
export interface PadMap {
  record: Readonly<ControllerConfigRecord>;
  lanes: readonly (readonly [PadButton, PadFlag])[];
  aimMode: PadButton | null;
  strafeLeft: PadButton | null;
  strafeRight: PadButton | null;
}

/** A config's record as the pad's map: `PAD_LAYOUT`'s fixed rows, then each result's button on its lane. */
export function padMapOf(record: Readonly<ControllerConfigRecord>): PadMap {
  const button = (r: ControllerResult): PadButton | null => {
    const c = record.buttons[r];
    return c === null ? null : CONTROLLER_RDR_BUTTON[c] ?? null;
  };
  const lanes: (readonly [PadButton, PadFlag])[] = [];
  if (record.name === COD_MODERN_NAME) lanes.push(...COD_MODERN_FIXED);
  else for (const row of PAD_LAYOUT) {
    if (row.action !== 'move' && row.action !== 'look' && PAD_FIXED_FLAGS.includes(row.action)) lanes.push([row.control as PadButton, row.action]);
  }
  for (const r of CONTROLLER_RESULTS) {
    const lane = CONTROLLER_RESULT_LANE[r], b = button(r);
    if (lane && b) lanes.push([b, lane]);
  }
  return { record, lanes, aimMode: button('AimMode'), strafeLeft: button('StrafeLeft'), strafeRight: button('StrafeRight') };
}

/**
 * The pad through a config's map (research 344 §3, §7): MoveLong (`FUN_002c6290`) and Strafe (`FUN_002c6110`) the move
 * pair, Rotate (`FUN_002c6230`) and Pitch (`FUN_002c65b0`, its sticks summed and clamped) the look pair -- each read off
 * the axis its record names, then the pair through `padStick` as a stick's pair always went, so `padRaw` undoes it; with
 * no Strafe stick the strafes' buttons push the pair's x (`STRAFE_DIGITAL_SIGN_READING`); AimMode held cuts MoveLong
 * (+0x11) and pitches by its own sticks (+0x0f). A button holds each of its lanes.
 */
export function padMapInput(pad: GamepadLike | null | undefined, map: PadMap): Input {
  const out = noInput();
  if (!pad) return out;
  const held = (b: PadButton | null): boolean => b !== null && down(pad.buttons[PAD_BUTTON[b]]);
  const r = map.record, aim = held(map.aimMode);
  const horiz = (s: StickSlot): number => (s === 1 ? axis(pad, 0) : s === 2 ? axis(pad, 2) : 0);
  const vert = (s: StickSlot): number => (s === 1 ? axis(pad, 1) : s === 2 ? axis(pad, 3) : 0);
  const sum = (bits: number): number => Math.max(-1, Math.min(1, (bits & 1 ? axis(pad, 1) : 0) + (bits & 2 ? axis(pad, 3) : 0)));
  const strafe = r.strafe !== 0 ? horiz(r.strafe)
    : held(map.strafeLeft) ? STRAFE_DIGITAL_SIGN_READING.StrafeLeft : held(map.strafeRight) ? STRAFE_DIGITAL_SIGN_READING.StrafeRight : 0;
  // PZG: the pad's browser zone, carried so `padRaw` undoes it. The guard has already acted stick by stick
  // (`./controllerInput` `calibrateStick`); a pair read whole off one stick is shaped at that zone (the shaped values as
  // before PZG), and a pair of two sticks or of part of one (Config4, Goldeneye; MoveLong cut in aim) at 0 off the default,
  // so no second cut falls on a push the guard passed (the review's F1). At the default, as before PZG.
  // LATER 1962: each stick has its own zone. A pair read whole off one stick takes that stick's; a pair of two sticks or of
  // part of one takes PZG's rule on the zone both sticks share (at equal zones, as before the split), else 0 -- each stick's
  // guard has already acted, and no second cut falls on a push it passed.
  const [zl, zr] = stickZonesOf(pad), pitchBits = aim ? r.pitchAim : r.pitch, moveLongOff = r.moveLongOffInAim && aim;
  const stickZone = (s: StickSlot): number => (s === 2 ? zr : zl);
  const mixed = zl === zr && zl === PAD_DEAD_ZONE ? zl : 0;
  const moveZone = r.strafe !== 0 && r.strafe === r.moveLong && !moveLongOff ? stickZone(r.strafe) : mixed;
  const lookZone = r.rotate !== 0 && r.rotate === pitchBits ? stickZone(r.rotate) : mixed;
  const move = padStick(strafe, moveLongOff ? 0 : vert(r.moveLong), moveZone);
  const look = padStick(horiz(r.rotate), sum(pitchBits), lookZone);
  out.moveX = move.x; out.moveY = move.y; out.lookX = look.x; out.lookY = look.y;
  if (pad.stickZone !== undefined || pad.stickZones !== undefined) { out.moveZone = moveZone; out.lookZone = lookZone; }
  for (const [b, lane] of map.lanes) {
    if (held(b) && !(r.name === COD_MODERN_NAME && pad.triangleFromProneOnly && b === 'Triangle')) out[lane] = true;
  }
  if (r.name === COD_MODERN_NAME) {
    if (out.action && out.reload) out.pairedReload = true;
    // Separate Prone still backs out of the item menu; it never becomes a stance or weapon action.
    if (pad.triangleFromProneOnly) { out.stance = true; out.stanceOff = true; }
  }
  if (pad.stanceCancelled) out.stanceCancelled = true;
  if (pad.stancePress) out.stancePress = pad.stancePress;
  if (pad.stanceByPressure && out.stance) out.stanceOff = true;
  // OT.R107: the stance off only where Triangle alone holds it (a preset's other stance button is the stance as ever).
  if (pad.stanceOff && out.stance && (r.name === COD_MODERN_NAME || !map.lanes.some(([b, lane]) => lane === 'stance' && b !== 'Triangle' && held(b)))) out.stanceOff = true;
  if (pad.nativePressure) {
    const b = map.lanes.find(([, lane]) => lane === 'stance')?.[0];
    applyStancePressure(out, b ? pad.buttons[PAD_BUTTON[b]]?.value : 0);
  }
  return out;
}

let cachedMap: { version: number; map: PadMap } | null = null;
/** The page's active config as the pad's map (`./controllerConfigs` `controllerConfigs`), rebuilt when it changes. */
export function activePadMap(): PadMap {
  const v = controllerConfigs.version;
  if (!cachedMap || cachedMap.version !== v) cachedMap = { version: v, map: padMapOf(controllerConfigs.record()) };
  return cachedMap.map;
}

/**
 * Research 373: the stance button's pressure carried beside its press, 0..1, for a pad that gives it (`nativePressure`).
 * It does not decide the press: the reader does, in both stance modes (`./controllerInput` `StancePress`, `Input.stancePress`).
 */
function applyStancePressure(out: Input, value = 0): void {
  out.stancePressure = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** The lanes a standard button holds in a map (the active one by default): the touch layer's cancel reads them. */
export function padButtonLanes(index: number, map: PadMap = activePadMap()): PadFlag[] {
  return map.lanes.filter(([b]) => PAD_BUTTON[b] === index).map(([, lane]) => lane);
}

/**
 * The pad's input through a layout: pure, so it is pinned on a synthetic pad (`test/gamepad.test.ts`). A stick goes
 * through `padStick` (the radial dead zone and the rescale, no rim) with its y flipped, so up the stick is forward and
 * up; a button holds its action. `null` is the rest input.
 *
 * With no layout it is the page's active controller config (OPT-14, research 344: CONTROLLER PRESETS'
 * `SetControllerConfig` and `UIStoreOptions`, `./controllerConfigs`), through `padMapInput`; Default's map is
 * `PAD_LAYOUT`'s (`test/controllerConfigs.test.ts`). A preset changes the pad's map only: the development build's
 * keyboard (OT.R29, `docs/plans/2026-10-02-online-path-target.md`: "Controller support only; the keyboard a local
 * testing option") keeps its keys, whatever the preset.
 */
export function padInput(pad: GamepadLike | null | undefined, layout?: readonly PadRow[]): Input {
  if (!layout) return padMapInput(pad, activePadMap());
  const out = noInput();
  if (!pad) return out;
  for (const row of layout) {
    if (row.action === 'move' || row.action === 'look') {
      const [ax, ay] = PAD_STICK[row.control as PadStick];
      const zone = stickZonesOf(pad)[ax < 2 ? 0 : 1];   // LATER 1962: the row's own stick's zone
      const v = padStick(axis(pad, ax), axis(pad, ay), zone);
      if (row.action === 'move') { out.moveX = v.x; out.moveY = v.y; }
      else { out.lookX = v.x; out.lookY = v.y; }
      if (pad.stickZone !== undefined || pad.stickZones !== undefined) out[row.action === 'move' ? 'moveZone' : 'lookZone'] = zone;
    } else if (down(pad.buttons[PAD_BUTTON[row.control as PadButton]])) {
      out[row.action] = true;
    }
  }
  if (pad.stanceCancelled) out.stanceCancelled = true;
  if (pad.stancePress) out.stancePress = pad.stancePress;
  if (pad.stanceByPressure && out.stance) out.stanceOff = true;
  if (pad.stanceOff && out.stance && !layout.some((r) => r.action === 'stance' && r.control !== 'Triangle' && down(pad.buttons[PAD_BUTTON[r.control as PadButton]]))) out.stanceOff = true;   // OT.R107, as `padMapInput`
  if (pad.nativePressure) {
    const row = layout.find((r) => r.action === 'stance');
    applyStancePressure(out, row ? pad.buttons[PAD_BUTTON[row.control as PadButton]]?.value : 0);
  }
  return out;
}

/** The larger of two magnitudes, with its sign; the first on a tie. */
export function strongest(a: number, b: number): number {
  return Math.abs(b) > Math.abs(a) ? b : a;
}

/**
 * Several sources' input as one: on each axis the largest magnitude wins, and the actions OR together. The touch stick
 * and a pad pushed at once are not added into a push past the rim; a button held on either is held.
 */
export function mergeInput(...inputs: readonly Input[]): Input {
  const out = noInput();
  let stanceOn = false;                                // OT.R107: a source whose `stance` is the stance's own
  let stanceTimed = true, stanceLength: number | undefined;   // LATER 1059: only when every source holding the lane timed it
  let stanceAllTouch = true;                           // LATER 1059: every source holding the lane is the touch layer's, timed
  // PZG: each pair's zone is the one of the source whose pair is the larger (absent: the default's).
  let moveBest = -1, lookBest = -1, moveZone: number | undefined, lookZone: number | undefined;
  for (const i of inputs) {
    if (i.stance && !i.stanceOff) {
      stanceOn = true;
      if (i.stanceLength === undefined) stanceTimed = false; else stanceLength = Math.max(stanceLength ?? 0, i.stanceLength);
      if (!i.stanceTimed) stanceAllTouch = false;
    }
    const m = Math.hypot(i.moveX, i.moveY), l = Math.hypot(i.lookX, i.lookY);
    if (m > moveBest) { moveBest = m; moveZone = i.moveZone; }
    if (l > lookBest) { lookBest = l; lookZone = i.lookZone; }
    out.moveX = strongest(out.moveX, i.moveX);
    out.moveY = strongest(out.moveY, i.moveY);
    out.lookX = strongest(out.lookX, i.lookX);
    out.lookY = strongest(out.lookY, i.lookY);
    for (const f of PAD_FLAGS) out[f] ||= i[f];
    if (i.stanceCancelled) out.stanceCancelled = true;
    if (i.stancePress) out.stancePress = i.stancePress;
    if (i.pairedReload && i.action && i.reload) out.pairedReload = true;
    if (i.stancePressure !== undefined) out.stancePressure = Math.max(out.stancePressure ?? 0, i.stancePressure);
  }
  if (out.stance && !stanceOn) out.stanceOff = true;   // only when every source holding it holds it as Triangle's action alone
  if (stanceOn && stanceTimed && stanceLength !== undefined) out.stanceLength = stanceLength;
  if (stanceOn && stanceAllTouch) out.stanceTimed = true;
  if (moveZone !== undefined) out.moveZone = moveZone;
  if (lookZone !== undefined) out.lookZone = lookZone;
  return out;
}

/**
 * The stance lane's Triangle (OT.R107): `stance` held as the stance -- not a SEPARATE Prone bind's Triangle, which is
 * Triangle's action only (`Input.stanceOff`). The game's stance readers take this; Triangle's other readers, `stance`.
 */
export function stanceLane(i: Input): boolean { return i.stance && !i.stanceOff; }

/** The actions that went down between two frames: `mode` toggles on its press, as `G` does on its keydown. */
export function pressedSince(before: Input, after: Input): PadFlag[] {
  return PAD_FLAGS.filter((f) => after[f] && !before[f]);
}

/**
 * The actions that came up between two frames. The game's crouch acts on the release (docs/PLAYTEST.md step 8, and
 * host_crouch_shortcut.h:5-6: "acted on at release"), so a crouch that toggles reads this, not `pressedSince`.
 */
export function releasedSince(before: Input, after: Input): PadFlag[] {
  return PAD_FLAGS.filter((f) => before[f] && !after[f]);
}

/** A pad as `navigator.getGamepads()` lists it: the mapping's part and its identity. */
export interface PadLike extends GamepadLike {
  readonly id: string;
  readonly index: number;
  readonly connected: boolean;
  /** `'standard'` when the browser has put the pad's controls where the standard layout says. */
  readonly mapping: string;
}

/** What the page polls: `navigator`. `getGamepads` is absent in a browser without the API. */
export interface PadSource {
  getGamepads?(): ArrayLike<PadLike | null>;
}

/**
 * Which pads are connected, from the `gamepadconnected`/`gamepaddisconnected` events and from the poll alike, each
 * change said once. Chrome exposes no pad until one of its buttons is pressed and then fires the event; a pad already
 * exposed when the page loads is found by the poll. A pad that vanishes from the poll without its event (Firefox keeps
 * it listed with `connected` false) is lost there too.
 */
export class PadWatch {
  /** The connected pads' ids, by their index in `getGamepads()`. */
  private readonly known = new Map<number, string>();

  /**
   * `cancel` (XR-06; research 214 s4): called as a pad goes, before `disconnected` -- a Cross held on the lost pad is a
   * cancel (`./actionContext` `ActionLifecycle.cancel('padLost')`), never the release its vanished lanes would read as.
   */
  constructor(private readonly on: { connected(id: string): void; disconnected(id: string): void; cancel?(): void }) {}

  /** Listens for the two events on `target` (the window). An event that carries no pad is left to the poll. */
  attach(target: EventTarget): void {
    target.addEventListener('gamepadconnected', (e) => {
      const pad = (e as Partial<GamepadEvent>).gamepad as PadLike | undefined;
      if (pad) this.saw(pad);
    });
    target.addEventListener('gamepaddisconnected', (e) => {
      const pad = (e as Partial<GamepadEvent>).gamepad as PadLike | undefined;
      if (pad) this.lost(pad.index);
    });
  }

  /**
   * One frame's poll: reconciles the pads with what the source lists and returns the one to read -- the first with
   * the standard mapping, whose indices the layout is written in, else the first connected. With no `getGamepads`,
   * or one that throws (a permissions policy), nothing is read and nothing the events said is dropped.
   */
  poll(source: PadSource): PadLike | null {
    let pads: ArrayLike<PadLike | null>;
    try {
      if (typeof source.getGamepads !== 'function') return null;
      pads = source.getGamepads() ?? [];
    } catch {
      return null;
    }
    const present = new Set<number>();
    let chosen: PadLike | null = null;
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i];
      if (!pad || !pad.connected) continue;
      present.add(pad.index);
      this.saw(pad);
      if (!chosen || (chosen.mapping !== 'standard' && pad.mapping === 'standard')) chosen = pad;
    }
    for (const index of [...this.known.keys()]) if (!present.has(index)) this.lost(index);
    return chosen;
  }

  /** How many pads are connected. */
  count(): number {
    return this.known.size;
  }

  /** The first connected pad's id, or null. */
  id(): string | null {
    for (const id of this.known.values()) return id;
    return null;
  }

  private saw(pad: PadLike): void {
    const was = this.known.get(pad.index);
    if (was === pad.id) return;
    if (was !== undefined) this.lost(pad.index);        // another pad in the same slot: the first has gone
    this.known.set(pad.index, pad.id);
    this.on.connected(pad.id);
  }

  private lost(index: number): void {
    const was = this.known.get(index);
    if (was === undefined) return;
    this.known.delete(index);
    this.on.cancel?.();
    this.on.disconnected(was);
  }
}
