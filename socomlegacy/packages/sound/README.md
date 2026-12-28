# @s2u/sound

The game's sound as pure TypeScript: bytes in, samples and decisions out. It reads the disc's sound banks and sound
scripts, decodes the SPU's ADPCM, renders one bank sound to a stereo buffer the way the console's sound driver would,
decodes the voice and music streams, and holds the rules for which sound plays when (a footstep, a landing, a round
heard near or far, a menu's click). It plays nothing: the sources import only `@s2u/archive` and each other -- no
`AudioContext`, no DOM, no `node:`. The page plays the buffers.

## Where to start reading
`src/index.ts` is the one export and lists the modules. Follow a footstep from the disc to a buffer:

1. `src/vag.ts` -- `decodeVag`, the ADPCM decode every sample and stream goes through.
2. `src/bank.ts` -- `parseBankFile`: one bank, its sounds, their grains and tones (`bankTone`).
3. `src/render.ts` -- `renderSound` runs a sound's grains and voices into PCM at `OUTPUT_RATE`; the pitch
   (`note2Pitch`), volume (`makeVolume`) and envelope (`Envelope`) arithmetic is here. The largest file.
4. `src/script.ts` -- `parseSoundScript` and `soundParams`: a sound's range and volume from `sounds.rdr`, found by
   `soundHash` of its name; `parseStreamEntries` for the streamed ones.
5. `src/materials.ts` -- `materialsFromArchive`: the surface a foot lands on names its step, crawl and land sounds.
6. `src/rules.ts` -- `footstepSound`, `FootfallClock`, `landingSounds`, `rangeGain`: when, which, and how loud.

## The files that matter most
- `src/catalog.ts` -- a weapon's sounds (`weaponSounds`) and the sounds the animation scripts play (`zanimSounds`).
- `src/uiSounds.ts` -- `UiSoundTable`: how a menu's sound name finds a bank sound, a stream or nothing.
- `src/vpk.ts`, `src/vagStream.ts` -- the music (`decodeVpk`) and voice (`decodeVagStream`) streams, decoded whole.
- `src/musicStream.ts` -- a stream's play words, group volumes and fades; `VpkStreamReader` decodes a buffer at a time.
- `src/spuReverb.ts` -- the reverb: `findReverbPresets` reads the presets from the disc, `reverbImpulse` runs them.
- `src/moviePcm.ts` -- a movie's PCM track. `src/headsetQueue.ts` -- the queue of headset lines played on the TV.
- `src/streamPcm.ts`, `src/voiceScratch.ts` -- how decoded samples are stored; both are browser storage adaptations.

## What depends on it

`@s2u/viewer` is the main user: it loads the banks, calls the renderers and plays the result. `@s2u/ui` uses the
menu sound table (`src/sounds/uiSoundCues.ts` there), and three scripts in `socomlegacy/tools` read banks and materials.
The match server does not import it.

## Tests

From `socomlegacy/`: `npx vitest run packages/sound/`, or one file, `npx vitest run packages/sound/test/sound.test.ts`.
Tests that need game data read `socomlegacy/test-fixtures/` (or `S2U_TEST_FIXTURES`), `SOCOM_DISC`, `SOCOM_ISO` or
`SOCOM_PC_ROOT`, and skip without it: a skip is not a pass. Files share a module graph per worker
(`vitest.config.ts`): keep no shared state.

## What not to touch
- `test/golden/*.json` are pinned data, each naming its source in `_source`. Do not edit one to make a test pass.
- `src/vag.ts` and `src/render.ts` are transcriptions; do not tidy arithmetic that looks odd. Their headers say why.
- Values cite the original (`FUN_...`, a decompilation line, a research note). Do not tune one; a new `*_READING` or
  `*_PLACEHOLDER` must be listed in its research note, or `tools/test/placeholderLedger.test.ts` fails.
- A `*_GUARD` constant (`src/vpk.ts`, `src/vagStream.ts`) bounds a malformed file, and an `*_ADAPTATION`
  (`SOUND_DECODE_CACHE_BYTES_ADAPTATION` in `src/render.ts`) is the browser's; neither is a game value.
- Keep it free of browser globals. No test holds this for `sound`: `tools/test/packageBoundaries.test.ts` only stops
  it importing the viewer or `tools/`.
