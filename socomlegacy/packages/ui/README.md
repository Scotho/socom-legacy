# @s2u/ui

The game's menus as pure TypeScript: everything in front of a round. It loads a screen's layout from the disc's
dialog files, runs the animation scripts that move and fade its parts, keeps the menu system's named values, answers
the scripts' commands, takes pad input, lays out text, and turns all of it each frame into a list of things to draw.
It draws nothing and opens no socket: the viewer draws the list and fills the interfaces declared here. The sources
import `@s2u/archive`, `@s2u/scene`, `@s2u/sound` and each other -- no three.js, no DOM, no `node:`.

## Where to start reading
`src/index.ts` is the main export; its header states the boundary. Follow one screen from the disc to a frame:

1. `src/dialog.ts` -- `loadDialog` turns a parsed dialog file into a `DialogDesign` (`src/rdrLookup.ts`: its lookups).
2. `src/valves.ts` and `src/uiVars.ts` -- `ValveStore` and `UiVarManager`: the named values the scripts read and write.
3. `src/zanimRuntime.ts` -- `ZAnimRuntime` runs a dialog's animation scripts over its node tree.
4. `src/uiCommands.ts` -- `UI_COMMAND_TABLE` and `UiCommandHost`: a script's command goes to a handler a screen set.
5. `src/compositor/dialogScreen.ts` (`buildDialogScreen`), then `src/compositor/drawList.ts` (`composeScreen`) -- the
   node tree and the frame's draw list, in the 640 x 448 frame's pixels.
6. `src/screens/frontEndMachine.ts` -- `FrontEndMachine` assembles the queue, the dialog host and the game states.

## The files that matter most
- `src/screens/menuShell.ts`, `src/screens/menuQueue.ts`, `src/screens/menuState.ts` -- the dialog host, the queue
  of screen switches with its history, and the menu, load and shutdown states.
- `src/screens/*Commands.ts` -- one module per screen (`createGameCommands.ts`, `gameLobbyCommands.ts`, ...): the
  handlers that screen registers. `src/screens/lobbyClient.ts` is the lobby session those screens talk through.
- `src/input/menuInput.ts`, `src/widgets/` -- pad input and focus; buttons, sliders, list boxes and the rest.
- `src/text/layout.ts`, `src/text/f32.ts` -- a line of text as glyph quads, in the original's single-precision steps.
- `src/clock/uiClock.ts` -- the fixed menu tick. `src/popup/popup.ts`, `src/keyboard/softKeyboard.ts` -- overlays.
- `src/sounds/uiSoundCues.ts`, `src/movie/movieCommands.ts` -- the menus' sounds and movies, as calls on a host.
- `src/loading.ts` -- the loading screen's readers, exported only as `@s2u/ui/loading`.
- `src/routes/menuRoutes.ts`, `src/desktopScreen/` -- browser adaptations: the address's path; a notice popup.

## What depends on it

`@s2u/viewer` is the user: it draws the draw list (`uiCompositorView.ts` there) and fills the sound, movie and input
hosts. `@s2u/central` and `@s2u/match` each import one value from it, and `socomlegacy/tools` a few.

## Tests

From `socomlegacy/`: `npx vitest run packages/ui/`, or one folder or file, `npx vitest run packages/ui/test/text/`.
Tests that need game data read `socomlegacy/test-fixtures/` (or `S2U_TEST_FIXTURES`), `SOCOM_DISC` or `SOCOM_PC_ROOT`, and
skip without it: a skip is not a pass. Files share a module graph per worker (`vitest.config.ts`): keep no shared state.

## What not to touch
- `test/golden/*.json` are pinned data, each naming its source. Do not edit one to make a test pass.
- `src/index.ts` must not load `@s2u/scene`: `test/headless.test.ts` checks it. Scene readers go in `src/loading.ts`.
- Keep it free of browser globals and of `@s2u/viewer`: `tools/test/packageBoundaries.test.ts` refuses both.
- The rows of `UI_COMMAND_TABLE` are the game's own table; `tools/test/uiCommandTableDisc.test.ts` holds them to it.
- Values cite the original (`FUN_...`, `D:L...`, a research note). Do not tune one or the float steps of `text/f32.ts`;
  a new `*_READING` or `*_PLACEHOLDER` must be in its research note, or `tools/test/placeholderLedger.test.ts` fails.
- A file or constant labelled an adaptation has no original, and `src/screens/clanBandAlign.ts` departs from it on
  the owner's word. Neither is a bug to correct.
