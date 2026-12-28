# 456 -- The round's end puts the fog's own colour back over the goggles' tint (R4P-234)

- Date: 2026-11-23. Branch `agent/patches-r4p234-fog` (worktree `wt-patches-r4p234-fog`), base the trunk `agent/next`
  ed663a0ad9 (the v0.4.31 cut head; first built on 47c40d92f6); the claim PATCHES-R4P-234 (HANDOFF s3, made exact
  2026-11-23T11:33Z, widened to this note and its 101 rows 12:05Z). The task is the main controller's
  (seat-controller-q, through the atlas seat), the r0004 parity-ready queue's row 48 (R4P-234, R4-007-2).
- Track: simulation. Status: **reading, pending review**, held by forced captures (below).
- Evidence kinds, kept apart: **(D)** source inspection of the r0004 decompilation (`D4:L`) by this note's author; **(P)**
  atlas-parity's source read of the same function and the zoom module (reading, not yet reviewed by a non-author);
  **(C)** forced captures of the original running (r0004, PCSX2, PC 2): Q-234 / IQ-121 (Q234-PC2), Q234B, Q234C / IQ-126,
  filed in the atlas's ready queue row 48 (`agent/spc-atlas`, `socomlegacy/docs/atlas/handover/r0004-parity-ready-queue.md`).
  A forced capture enters the function by an instrumented call, not the game's own round end; the real round end played
  through is owed to a person's play (the queue's route 2, not blocking).

## 1. What the original does at a round's end (D, P, C)

r0004 `FUN_002ac270` (r0001 `FUN_002aa910`; research 397 measured it running at an online round's end, its projectile
calls) does, in its own body (D4:L159739-159800), after its other calls:
- D4:L159788: `FUN_0029c7f0(1.0, cam)` (r0001 `FUN_0029b2f0`, `CAppCamera::SetZoom`; research 84) on the app camera
  `*0x4429b0` (research 314): the camera object's field of view for a zoom of 1.0 (its `+0xb4` sub-object's `+0x470/+0x474`
  scaled by 1.0, `+0x2c8` = `+0x2cc` / 1.0; P).
- D4:L159789: the camera's `+0xe4` byte = 0 -- its zoomed / first-person view byte, which the zoom module's
  `FUN_001f1610` sets to 2 when a zoom leaves 1.0 and back to 0 at 1.0 (D4:L58227-58263; P; research 84 for r0001).
- D4:L159790-159797: the fog colour `+0xd0..+0xdc` of the WORLD camera `*(DAT_0045f750 + 0x128)` (a `zdb::CCamera`, loaded
  at D4:L159790; the object `FUN_001f1470` sets the fog's distances on, D4:L58181-58208) = the base colour at `0x4b82f0`
  (D4:L159794-159797). It is not the app camera `*0x4429b0` of the two lines above, but it is the camera the renderer
  draws from: the pipe's camera 0x0048c1b8 is set from it (D4:L55717, D4:L59866), and every fog colour writer of s4 writes
  the same `+0xd0` (corrected 2026-12-01; the earlier wording "a DIFFERENT object, the fog object" read as a second store,
  which there is not).
- **r0001 differs:** `FUN_002aa910` (D:L151203-151253) ends with `FUN_0029b2f0(1.0, *0x415ff0)` (D:L151250) and the
  `+0xe4` clear (D:L151251) and returns (D:L151252): it has NO colour write. The colour restore is r0004's addition; the port
  follows r0004 (OT.R97). Research 397's measurement of the function running at an online round's end is of its moment, not
  of the colour.

Captured (C):
- **The colour** -- Q-234 (3/3) and Q234C (4/4): with the goggles on, the fog object's `+0xd0..+0xdc` (the ready queue's row calls it the camera's) goes from the goggles'
  tint (0, 0.02, 0, 0) to the saved (0.2902, 0.2902, 0.2824, 0) -- the fog's own; with them off it is equal before and
  after (3/3).
- **The goggles stay on** -- Q234B: the actor's `+0x200` (0x103) and `+0x204` (1.01), the zoom `DAT_004074c0` (1.01), the
  active flag `0x435610` (1) and the saved byte `0x4074c8` (0) are unchanged at the return and 3 s later. The function
  touches none of the zoom module's own state (P); its callees are unread, and the capture shows none of them clears it.
- **The camera's field of view** -- Q234C (4/4): 1.0 at the return and still 1.0 3 s later, the zoom state kept. When the
  zoom's field of view comes back is unread.

## 2. The port (D)

The port's moment for this function is ROUND_END_EFFECTS' (research 283 s9-s10): `NetPageDeps.roundEndEffects` at the
engine's read, `ENGINE_READ_S` (3 s) after the `roundOver` (`netPage.ts`), wired in `matchThrow.ts`. There the firearm's
`roundEndFog` (`matchFirearm.ts`) asks the page's `fogRoundEnd`, which writes the base colour into the camera fog store
(`matchCore.ts` `CameraFog.roundEnd`) UNGATED -- no goggles test, no mp62 test, as D4:L159790-159797 has none (MP62-LENS-FOG
fold 3, 2026-12-01; until then the port wrote only while the goggles were on). With the goggles off the store already
holds the base on every map but mp62 after command 66's black (s4), so the capture's "equal before and after" (3/3) holds.
It leaves the view's state and the lit colours'
lens as they are, so the goggles stay on (`ROUND_END_GOGGLES_READING`), and the view's writer re-tints the fog only at the
next change of the view; it does not touch the field of view (R4P-234b's `roundEndView`, `zoom.ts` `ROUND_END_CAMERA_FOV_READING`, holds it at 1.0 at the same moment).
The port's camera keeps no separate view byte: it derives its scoped mode and its field of view from the zoom
every frame (`viewFrame`, `camera.ts` `setZoom`), so `+0xe4` has no counterpart to clear. Held by
`packages/viewer/test/roundEndFog.test.ts`.

The field of view's reset -- the camera at 1.0 from the round's end while the zoom stays -- is R4P-234b's (seat-bugs, merged;
`ROUND_END_CAMERA_FOV_READING`, research 84 s7.3), not this task; this note's `ROUND_END_CAMERA_FOV_PLACEHOLDER` is retired
(2026-11-24).

## 3. Readings and placeholders

| Name | Value | Basis | Level |
|---|---|---|---|
| `ROUND_END_GOGGLES_READING` | the goggles stay on | s1: Q234B (the actor's `+0x200`/`+0x204` and the zoom module's three globals unchanged at the return and 3 s later); the function's own body touches none of them (D4:L159739-159800) | reading (held by a forced capture), pending review |
| `ROUND_END_CAMERA_FOV_PLACEHOLDER` | not reset | s1: the camera object's field of view for 1.0 (D4:L159788), measured at the call by Q234C (4/4: 1.0 at the return and 3 s later, the zoom kept); the hold's end unread; the follow-up R4P-234b (seat-bugs) | retired (2026-11-24): R4P-234b's `ROUND_END_CAMERA_FOV_READING` holds it |
| `MP62_FOG_AXIS_READING` | `2`: the body's `+0x24` is the port's `feet[2]`, the position's third component, not its height | s4: the `CZSealBody` position is `+0x1c`, `+0x20`, `+0x24` (research 366's `pos.x/y/z`; `FUN_0054e8f0` D:L416877-416880 adds the root height to `+0x20`; `CZSealBody::InStateClimbLadder` `FUN_00584240` D:L443762 tests `+0x20` as the height); the port's `feet()` is that point (`throwAim.ts` `ThrowAimBody.feet`). The atlas rows' "height" / "player Y" is not checked at the body (reread2-001's own words). Settles it: a capture of r0004 on mp62 reading the camera's `+0xd0` while walking across `+0x24` = 1535.0 | reading, pending review |
| `MP62_FOG_FRAME_READING` | was `'every frame'`: the port evaluated RestoreParams' gate each frame (`RestoredFog`) | settled by source (the design read of 2026-11-30, MP62-LENS-FOG fold 3): r0004's RestoreParams (0x00292980) has ONE caller, the end of a 69 CAMERA_PARAMS with flag bit 1 (D4:L145687-145689); nothing evaluates it per frame, so 'every frame' has no source. The per-frame gate is deleted; `CameraFog.restoreParams` is built, and called since 2026-12-22 by a lens animation's 69 (s5); before, from no site (`MP62_PARAMS_TRACK_READING`) | retired (2026-12-01) |
| `MP62_LENS_BODY_READING` | `'the walk body'`: the lens site's and the CAMERA_INDOORS site's body is the port's walk body (`walk.feet()`), as RestoreParams' is | s4 (the night-vision part): r0004's lens (`FUN_005c8660` CZKit::Apply_LensEffects, D4:L518578-518585) reads `+0x24` of the kit's body (kit `+0x830`, set by `CZKit::SetBody` r4 0x005c4bd0), RestoreParams `ftsGetPlayer`'s (D4:L145337-145347), SeeFarther `DAT_00435618` (`CameraZoom::AttachSeal`, D4:L181895-181898); the field is the same (atlas-parity's v0.4.35 read (`l96-nightvision-1535.md`, sha256 fe91a871f4c69ffa376032c6419142c8a53aab98340b689f8d22e8ec2a05397b, a fresh non-author read; reading, pending review; the file is on the atlas host, not this one)). The same body while the local player is alive and shown (inferred); spectating or dead may differ (unread). Settles it: a capture of r0004 on mp62 toggling night vision while spectating | reading, pending review |
| `MP62_INDOORS_ELSE_COLOUR_READING` | `'the map colour, untinted'`: the base colour CAMERA_INDOORS writes on mp62 is, in the port, the store's base (`CameraFog.base`) | s4 (CAMERA_INDOORS; the Codex review's finding 1, re-read 2026-11-29): r0004 (CAMERA_INDOORS `FUN_00294b10`, D4:L146402-146433), on mp62 only (D4:L146403-146404), writes from its FINAL indoors answer (the camera's `+0x2b8`, D4:L146402, forced true under the four terms, D4:L146405-146414): the base colour r4 0x004b82f0 into `+0xd0..+0xdc` when false (D4:L146415-146423), 0,0,0,0 when true (D4:L146425-146430); built (`mp62IndoorsFog`, `CameraFog.indoors`). The base colour is the map's camera colour, by source: 0x4b82f0 is filled at the map's load from the camera block just read from the map's camera record (D4:L238271-238277, inside the cameras-section branch D4:L238263), its only other writer an initialiser to 1.0, 1.0, 1.0, 0 (D4:L364732-364735), and the lens site takes the same global as its base (D4:L518594-518597, D4:L518609-518614). The 69 that mp62's script runs right after 66 in both branches writes `+0xd0` from its fog-colour track (r4 0x00292d10, D4:L145540-145583; read 2026-11-30); its track is read off the disc (2026-12-04, `MP62_PARAMS_TRACK_READING`): the else branch's key is 100, 97, 98 / 255, mp62's own record colour, the base, so on the shipped disc the colour seen outside the lab is the same whichever of 66 and 69 wrote last (a base changed by the product adaptation `setBase` would differ: 69 writes the disc's literal colour). Settles it for proven: a capture of 0x4b82f0 and `+0xd0` on mp62 outside the lab | reading, pending review |
| `MP62_LENS_TRIGGER_READING` | RETIRED 2026-12-22 (r0004 parity A11): the pages' lens write runs at each view-state change, the zoom tick's own base write (D4:L57905, D4:L181894-181909), before the state's lens animation. Was `'at the goggles step'`: the port's narrower trigger | s4 (the lens): r0001's lens block runs on a view-state change, `DAT_003dc358 == 0`, or `DAT_00408cd0 == 0 && DAT_00408cf0 == 0` (D:L52911-52912, zoom tick `FUN_001f0750` from `FUN_001f0490` D:L52768); the port writes only at `matchFirearm.ts` ~:1382 (the goggles step). The round end is its own writer since 2026-12-01 (W9, `CameraFog.roundEnd`; was `'at the goggles step and the round end'`). Open too: whether case 3 writes at all (`FUN_005c1800(iVar10, 1)`, third argument dropped; `LENS_ON_COLOUR_ARG_READING` widens it). Settles it: the zoom tick's callers and a capture of `+0xd0` across a view-state change on mp62 | retired (2026-12-22); was a placeholder: the port's goggles-only trigger was a choice, not a transcription. The lens writer's rule (W3 / W4) stays a reading |
| `MP62_PARAMS_TRACK_READING` | `'not built'`: the port runs no 69's fog-colour track (W8); of a 69 it runs the RestoreParams at its end (W7), for a lens animation's alone, since 2026-12-22 (s5) | the design read's D1 (2026-11-30): 69's tick (r4 0x00292d10, r1 `FUN_002918b0`; registered D4:L146512) writes `+0xd0..+0xd8` from a fog-colour track (offset +0x18, count +0x1a; keys time, r, g, b) once the time reaches the first key -- the interpolated key (D4:L145570-145573) or the last (D4:L145577-145581), the fourth word 0 -- with no mp62 test; a 69 with duration <= 0 ends on its first tick (D4:L145410-145423); its end with flag bit 1 calls RestoreParams (D4:L145687-145689). mp62's `fog_color_indoors_mp62` runs a 69 right after 66 in both branches (s4). mp62's two 69s, read 2026-12-04 (the fresh review's S4, re-read by this fold through `@s2u/archive` `parseZdb` / `Zar` and `@s2u/scene` `parseAnimSets`, `RUN/MP62.ZDB` member `RUN\MP\MP62\MZANIM.ZAR`, byte-identical in r0001 and r0004): both size 56, flag +4 = 0 (no save, no RestoreParams at the end, D4:L145687-145689 needs bit 1), duration +8 = 0.1 s, no other track (+0xc, +0x1c zero), the fog-colour track at +0x18 = 0x28 with one key (+0x1a = 1) at t = 0.1 -- the IF (indoors) branch's 0, 0, 0, the ELSE branch's 0.3922, 0.3804, 0.3843 = 100, 97, 98 / 255, mp62's own record colour (`parseCameraParams`). With one key the tick writes the last key (D4:L145577-145581) once the time reaches it, and the time is clamped to the duration on the ending tick (D4:L145410-145423), so each 69 writes its key as it ends. This settles what the track holds: 69 writes the same two colours 66 does (W6). It does not settle the write's moment against 66's (69 lands 0.1 s after 66 at the earliest) nor build it; the port still runs neither of mp62's 69s. Settles the rest: a capture of `+0xd0` on mp62 outside the lab | placeholder (the write not built), the 69 tick and its track's data a reading, pending review |
| `CAMERA_PARAMS_SAVE_READING` | `'the base at the load, for init_lens_fx'` (2026-12-22, r0004 parity A11; reading, pending review; was `'called from no site'`): the self-starting `init_lens_fx` holds one 69 with the save bit (research 202 s8), so the saved colour is the map's own from its start; the port runs no self-starting 69 and `CameraFog.load` fills it with the base; a later save is built nowhere. Before: `CameraFog.saveParams` (saved = store) is built and unit-tested, never called; before any save the saved colour is the page's starting colour | the design read's D2: the saved colour `+0x200..+0x20c` is filled only by CmdBeginParams (r4 0x00293700, r1 0x002922a0; no body in either export; the atlas's label from the matched source) with flag bit 0; neither the load (D4:L238262-238281) nor the constructor (D4:L146580-146583) fills it; research 202:434-436 (init_lens_fx's flag-1 save, restore_lensfx's flag-2 restore). Settles it: a disassembly of 0x00293700..0x00293870 and a `+0x200` trace across a goggles toggle | reading, pending review, for the colour at the load; a later save stays a placeholder: built nowhere |
| `NO_CAMERA_KEY_READING` | `'the store and the base unchanged'`: a load with no camera section writes neither | the design read's D8: the load writes `+0xc0..+0x14f` and the base only inside its cameras-section branch (D4:L238263-238278); what a first load with none leaves (the constructor's 0.4, 0, 0, 1.0, D4:L146580-146583; the base's initialiser 1.0, 1.0, 1.0, 0, D4:L364732-364735) is not modelled: the port's store starts at the page's own starting colour. No shipped MP map lacks the key (the port's camera reader). Settles it: such a load on the original, `+0xd0` and 0x4b82f0 read | reading, pending review |
| `MP62_SCRIPT_UNDER_LENS_READING` | `'the lens animations stop and restart it'`: under the goggles (and the thermal) mp62's `fog_color_indoors_mp62` does not run, so no 66 writes over the lens's tint; the next other lens animation runs it again | the design read's D3 (constant added 2026-12-01, fold 3b, the Fable review's X3), the contradiction of s5 RESOLVED by MP62-LENS-FOG's carry (2026-12-04): the zoom tick's view-state switch (r0001 `FUN_001f0750` D:L52941-53172; r0004 D4:L57907-58138) starts `to_nvg_lens_fx` in state 3 (D:L53036; D4:L58002), whose activation-1 `NA` sequence stops the script (STOP_ANIMATION 46), as `to_thermal_lens_fx`'s does (research 202:439-440); `to_no_lens_fx` and the first / third person, binoculars and scope animations call it (CALL_ANIMATION 45) -- each outside any IF in an activation-1 sequence, read through the port's reader on both discs (`viewer/test/mp62FogScriptDisc.devdisc.test.ts`). The port runs those commands at a view-state change (`Effects.lensAnimation`, `LENS_ANIM_COMMANDS_READING`). Settles it for proven: a capture of +0xd0 outdoors on mp62 with the goggles on | reading, pending review (re-levelled 2026-12-04; was a placeholder contradicted by a reading) |
| `LENS_ANIM_COMMANDS_READING` | `'the start sequences' unconditional stops, calls of the map's self-starting animations, and the camera's fog colour'` (the fog colour added 2026-12-22, r0004 parity A11: s5) (was `'..., once'`: the once half split out 2026-12-04 into `LENS_ANIM_CALL_ONCE_PLACEHOLDER`, the fresh review's S1): of a view state's lens animation the port runs only its 46 / 45 outside any IF or WHILE in its activation-1 sequences; a stop stops every run of the name, a call starts one of the map's self-starting animations (`EffectData.ambient`); a state's own animation missing from the set falls back to `to_no_lens_fx` | MP62-LENS-FOG's carry (2026-12-04; viewer `effects.ts` `Effects.lensAnimation`, `sights.ts` `lensAnimationOf`, `matchFirearm.ts` `viewFrame`): the fallback is a pointer fallback and ONE start a case -- the handle set to `to_no_lens_fx`'s (`DAT_00408ca4`), the state's own put over it when the set holds it, then one `FUN_002734b0` start of that handle (D:L52952-52960; r0004 `DAT_00435664`, D4:L57918-57926), not two starts. Unread: whether a 66 already in its WAIT writes once more before the stop lands (`FOG_FRAME_ORDER_READING`); when the port starts the animation is `LENS_ANIM_TRIGGER_PLACEHOLDER`, not this reading. Not built: the rest of each lens animation (its colour rows are `lensFx.ts`'s), `lightning_flash_bright`'s stop (the port never starts that animation: its stop is a no-op), any call of an animation that is not self-starting. Settles it: a trace of the zanim list across a goggles toggle on mp62 | reading, pending review |
| `LENS_ANIM_CALL_ONCE_PLACEHOLDER` | `'none while a run of it is live'`: a lens animation's CALL_ANIMATION (45) of a self-starting animation starts no run while one of it is live (`Effects.lensAnimation`'s call branch) | split out of `LENS_ANIM_COMMANDS_READING` 2026-12-04 (the fresh review's S1, `agent-mail/reviews/review-lensfog-carry-15a29778ff-fresh.md`): the original is unread here. Its CALL_ANIMATION (`FUN_0025d5c0` D:L107487) starts through `FUN_002734b0` (D:L120717), whose instance comes from `FUN_00270ef0`; the lead is that lookup (D:L119126-119175), which walks past busy instances -- it reads more like "another instance when one is free" than "none while one runs", so on MP62 a 1 -> 5 -> 1 scope cycle may leave two or three copies of `fog_color_indoors_mp62` running (each writing 66 at its own WAIT). Settles it: a trace of r0004's zanim instance list over a 1 -> 5 -> 1 scope cycle on MP62 (and over a goggles toggle) | placeholder: not read (lead D:L119126-119175) |
| `LENS_ON_COLOUR_ARG_READING` | -- | the design read's D4 (widens `MP62_LENS_TRIGGER_READING`'s case 3): the a2 register (the tint) at each lens-on call, which the decompiler drops (D4:L57990, :58055, :67547, :67550, :70242, :70249, :84884, :84891); with none the lens-on site writes nothing (D4:L518605). Settles it: a disassembly at those calls | note only (no constant) |
| `LENS_ANIM_TRIGGER_PLACEHOLDER` | `"at a view-state change and at the map's effects"`: the port starts a view's lens animation at its view-state change and after a map's effects are set, nothing else (`matchFirearm.ts` `lensAnimStart`, `viewFrame`) | the carry's round 3 (2026-12-04, Codex's review of 15a29778ff, P2): re-read at the source -- the zoom tick (r0001 `FUN_001f0750`; r0004 D4:L57834-57877) runs its lens block only inside the body's `+0xe1` bit test (D:L52888; it narrows every trigger below), and there enters it on the body's state-change flag `+0x202` (D:L52868-52873, set by `FUN_005448a0` D:L410937-410941 only when the state differs), while the low bit of `+0x171` of the object at body `+0xc0` is set (D:L52874-52886, each tick), on lens state `DAT_003dc358 == 0`, or with no instance and no hold (`DAT_00408cd0 == 0 && DAT_00408cf0 == 0`, D:L52911-52912); `CameraZoom::LoadLensFx` (`FUN_001f0030`) starts the third person's handle at the load (D:L52696-52711). Answered at the source: every write of `DAT_00408cd0` is a direct assignment and nothing takes its address: `HoldLensFx` `FUN_001efa50` D:L52443, `ReleaseLensFx` `FUN_001efc30` D:L52510 / 52520, `SetLensFxAnim` `FUN_001efe80` D:L52571, `SetLensFx` `FUN_001efea0` D:L52595 / 52605, `ClearLensFx` `FUN_001eff90` D:L52637, `LoadLensFx` D:L52701 / 52711, the zoom tick's own starts (D:L52950-53177), `CameraZoom::Reset` `FUN_001f1880` D:L53365 / 53378; `SetLensFxAnim`'s one caller passes 0 at a match's exit (`CMPExitState::UnInit` `FUN_002232a0`, D:L75871), not a run-end callback -- so a finished run does NOT clear it and the original does not restart the state's animation each tick after it ends (the round-3 reviews' fold, 2026-12-04: reading, pending review). Two starts the port does not name: `CameraZoom::Reset` (D:L53338-53385) stops the held handle, starts the fallback (`DAT_00408cc0`'s when set) without keeping the instance, then sets `DAT_00408cd0 = 0` and `DAT_00408cf0 = 0` regardless, so the next tick's block runs and starts the body's state animation -- called from `CHUD::ReInit_Init` (`FUN_001fb420`, D:L57659, at the load) and `CHUD::__dt` (`FUN_001fbae0`, D:L57795); and `SetLensFx` (D:L52585-52613), a start keyed by the lens state it is given, called from `CZNewHudMap::SwitchToCompassMap` (D:L64728 / 64735), `CZHudMissionCams::PlayCamera` (D:L78522) and `::CleanupCamera` (D:L78620-78634), `CZSealBody::OnDeath` (D:L413073) and `CZSealBody::__dt` (D:L419118). Read, so the port's two triggers are a choice, not a transcription. Not read: what the `+0x171` and `+0xe1` bits are, and when each of the starts above lands in an MP62 match (so which of them the port's two triggers stand in for). The value stays a stand-in: the fresh reviewer's judgement (review of d227941e40) is that the port's first-frame start gives the same result for MP62's script -- a judgement, not a measurement. Settles it: a trace of r0004's `DAT_00435690` and the zanim list over the lens animation's starts on MP62 (the load, a view-state change, a death, a mission camera) | placeholder: not read |
| `LENS_SITES_READING` | -- | the design read's D5: lens / SeeFarther sites the port lacks -- the pause menu (D4:L67344, :67547, :67550), the map (:70242, :70249, :70337), the mission cameras (:84780, :84784, :84877, :84884, :84891), the body's death (:453251, :453254) and destructor (:457870, :457873), the kit's init (:522693), Hold / ReleaseLensFx (:57408, :57417, :57493), and SeeFarther off at every view-state change (D4:L57905). Settles it: each site placed in the port, or shown not to reach an MP match | note only (no constant) |
| `FOG_FRAME_ORDER_READING` | -- | the design read's D6: in `CCoreState::Tick` (r4 `FUN_001ebed0`) the game ticks (D4:L55598-55604), the zoom tick (D4:L55606-55608), `CCamera::Update` (D4:L55620), `RenderWorld` (D4:L55643); where the zanim tick (66's) falls among D4:L55598-55604 is not traced, so which of a same-frame lens write and 66 write is drawn is open (the port: whichever the page runs last). Settles it: the zanim tick's caller traced | note only (no constant) |
| `DIRECTIONAL_FOG_READING` | -- | the design read's D7: `zdb::CCamera::UpdateDirectionalFog` (r4 `FUN_00295450`, D4:L146671-146698) writes the fog colour per frame from `Update` (D4:L146968-146970) only with `+0x14f` bit 6 (the record's flags bit 30), zero on all 22 MP maps by the port's camera reader; outside them unread. Settles it: bit 30 over every shipped map's camera record | note only (no constant) |

The design read's D9 (no constant; fold 3b, the Fable review's X-D9, re-read 2026-12-01): the clear colour follows the store. `RenderWorld` (r4 `FUN_00357370`) puts `+0xd0..+0xd8` x 255 through the colour scale (`FUN_003d7b60`, D4:L333253-333265) into the GS fog colour (`FUN_003d3210(0x3d, ...)`, D4:L257944; its packet D4:L330845-330861) and the same three words into `FUN_003d28b0` (D4:L257945), which packs them with alpha 0x80 and Q 1.0 as a GS RGBAQ word through `zvid_clearColor` 0x004a7c04 (D4:L330567-330572), set once to 0x0040bc70 (D4:L330883), the RGBAQ word of the 7-qword clear packet at 0x0040bc40 that `FUN_003d32b0` (D4:L330866-330873, its kick D4:L330871) kicks each tick before RenderWorld (the frame's call D4:L55625, RenderWorld's D4:L55643; fold 3b review Y4's cites, re-read at r0004 by the fresh review of 2026-12-04, `agent-mail/reviews/review-lensfog-carry-0b9ec50f22-fresh.md`, the r0004 export being at `D:/s2u-decomp/r0004` on the owner's host; and earlier at the r0001 twins: the unchanged twin `FUN_003b1160` D:L305234-305241, called in the frame `FUN_001ebed0` at D:L50822, 18 lines before RenderWorld `FUN_00339de0` at D:L50840, the same spacing as D4:L55625 / D4:L55643); no fog-enable test in D4:L257930-257945. The fourth word `+0xdc` is sent to neither register. The writer and its source are a reading, pending review. The packet is a full-screen sprite, a reading (2026-12-04; the fresh review's S3, re-read by this fold from the two ELF images through their program headers): r0004 `socom2_game.elf` at 0x0040bc40 and r0001 `socom2_game.elf` at 0x003e0a00 hold the same seven qwords -- a GIF tag NLOOP 6, EOP, PACKED with one register A+D; TEST_1 (depth test on, always passing); PRIM 6 (a sprite, untextured, flat); RGBAQ at +0x30 (0x0040bc70, the word `zvid_clearColor` points at; 0 on the disc); two XYZF2 (register 0x04; the review's "XYZ2" is this) at (1728, 1824) and (2368, 2272), a 640 x 448 rectangle about the GS's 2048 offset; TEST_1 again (an alpha test GREATER, reference 0, and a depth test GEQUAL: the drawing state after the clear). The atlas's names (r4 `zvid_clearColor`, `k_zvid_clear_sprite_gs_packet`) agree. What this does not settle: whether that sprite is what shows behind MP51's and MP81's geometry on the PS2 (a sky dome may cover it) -- not determined. The port lifts the clear colour from the store whatever `fog.enabled` (`liftFog`; `liftForgeFog` the same). The base on a fog-off map is the map's own record colour, not `ELF_DEFAULT_FOGCOL`: the load copies the whole camera block, colour included, whatever the enable bit (D4:L238271), and the port's camera reader (`@s2u/scene` `parseCameraParams`, offset 0x10) reads it for every map -- MP51 (12, 16, 21) and MP81 (121, 123, 138), the two fog-off maps, pinned in `scene/test/cameraParamsDisc.test.ts` (dev disc) -- so no constant is owed. Settles it for proven: a GS register dump, and a capture on MP51 or MP81 with the goggles on.

## 4. mp62's fog colour zeroed (LATER 1669, atlas lead L96; reading, pending review)

- Track: simulation (what the game draws). Branch `agent/mp62-fog` (worktree `wt-mp62-fog`), base `agent/next`
  d8f2536095; seat-build's implementer, 2026-11-28. Evidence kinds, kept apart: **(D4)** the r0004 decompilation, cited as
  given by the agent-mail pilot's W1 triage item 8 and its second read SR-T08 and by the atlas's r0004 label rows
  (`changed-017.full.check.md`, `reread2-001.check.md`, `new-004.check.md`) -- not re-read at the time of writing (2026-11-28); the
  r0004 export is at `D:/s2u-decomp/r0004` on the owner's host, and the fresh review of 2026-12-04
  (`agent-mail/reviews/review-lensfog-carry-0b9ec50f22-fresh.md`, a non-author) re-read and CONFIRMED there: the mp62
  predicate D4:L145337-145347, RestoreParams' one caller D4:L145687-145689, the lens's mask-4 term D4:L144879-144895 and
  D4:L518578-518585, the lens writes D4:L518593-518617, command 66 D4:L146402-146433 / D4:L146509, the base's two writers
  D4:L238274-238277 and D4:L364732-364735, the load D4:L238264-238278, the round end D4:L159790-159797, SeeFarther off
  D4:L181894-181909, 69's colour track D4:L145548-145583 and the clear's path D4:L257936-257945, D4:L330567-330572,
  D4:L330866-330883, D4:L55625 / D4:L55643 (each a reading, pending review); **(D)** the r0001 decompilation, read here; **(A)** the atlas's labels and globals (`lookup.py`).
- **What r0004 does (D4).** Its twin of `zdb::CCamera::RestoreParams` (r0004 0x00292980; r0001 `FUN_002915f0`), at
  D4:L145337-145359, writes 0, 0, 0, 0 to the camera's fog colour `+0xd0..+0xdc` when (1) the byte r4 0x004093c8 is
  clear, or mask 4 (bit 2) of the world camera's `+0x2a0` is set (D4:L145337; the same test as `FUN_00291ec0(cam, 4)`,
  D4:L144889, SR-T08); (2) the pointer r4 0x00442f0c is non-null (D4:L145344) and its string holds '6' and '2' at
  characters 2 and 3; (3) the local body (r4 `FUN_002b4f90`) exists; (4) its `+0x24` is below 1535.0. Otherwise it
  restores the saved colour `+0x200..+0x20c`, as r0001 does.
- **r0001 lacks the hunk (D).** `FUN_002915f0` copies `+0x200..+0x20c` into `+0xd0..+0xdc` with no test
  (D:L137535-137538).
- **The terms named (A, D).** r4 0x004093c8 is r0001 0x003de208, s2d's `zdb::CCamera::m_do_region_test` (the atlas's
  globals table, same-body, 4 votes), the switch `PlayerCanSeeRegion` `FUN_00290b30` (D:L137091) and `CanSeeRegion` read
  and the camera script's `SET_CAMERA_REGION_TEST` (67; `CmdTickSetRegions` r0001 0x002935b0) writes: the port's
  `REGION_GATE_READING` (`regionCull.ts`, 1, a Frostfire RAM snapshot; LATER 415), reused. `+0x2a0` is the camera's
  player region mask, the region of the floor under the shown body, written through `SetPlayerCanSeeRegions`
  `FUN_00290bd0` (D:L137122-137130) by `CZSealBody::SealProcessAltitude` (D:L470276-470281): the port's
  `RegionCull.floor`, reused. The camera is the world's `+0x128` (r4 0x0045f750; r0001 `DAT_0045c380`), the same object
  research 456 s1's round end writes. r4 0x00442f0c is the mission name (`MISSION_NAME_READING`, research 376 s1; Harry62's
  "map name str ptr"), reused; r4 `FUN_002b4f90` is r0001 `ftsGetPlayer` `FUN_002b3580` (`DAT_00440c38`, the local
  `CZSealBody`). The axis of `+0x24` is `MP62_FOG_AXIS_READING` (s3).
- **The port.** `matchCore.ts` `mp62FogZero` (the four terms; the region test defaulting to `REGION_GATE_READING`), the
  one predicate every gated writer takes (below). Until 2026-12-01 a per-frame `RestoredFog` zeroed the colour under it;
  that is deleted (MP62-LENS-FOG fold 3, below): RestoreParams has one caller, a 69's end (D4:L145687-145689), and in
  the port the lab's black comes from command 66's write. Held by `packages/viewer/test/mp62Fog.test.ts`.
- **The one store (MP62-LENS-FOG fold 3, 2026-12-01; the design read of 2026-11-30; reading, pending review).** The
  camera's fog colour `+0xd0..+0xd8` is ONE stored colour on the world camera `*(DAT_0045f750 + 0x128)`, which each writer
  overwrites or leaves and `CPipe::RenderWorld` (r4 `FUN_00357370`, D4:L257935-257944) reads; beside it the base r4
  0x004b82f0 (written only by the load) and the saved colour `+0x200` (written only by a 69 begin with the save flag). The
  earlier port composed a goggles slot and a 66 slot and a per-frame restore over the fog's colour; no composition equals
  one overwritten field for every order (the Codex review cx-lens-fog-fix2's two findings: a tint resurrected by a map's
  load, and RestoreParams unable to overwrite 66's black). `matchCore.ts` `CameraFog` is the store; both pages
  (`main.ts`, `matchMount.ts`) route every writer the port has to it and lift the fog from its colour (`liftFog`, no lens):
  - W2 the load (`zdb::CSaveLoad::Load` r4 `FUN_00336340`, D4:L238262-238281): store = base = the map's camera colour
    (`CameraFog.load`, which calls `mapFog`); a map with no camera section writes neither (`NO_CAMERA_KEY_READING`).
  - W3 / W5 the lens off / SeeFarther off (D4:L518593-518601; r4 `FUN_002d2060` D4:L181901-181909): store = base, unless
    the four terms hold; W4 the lens on with a tint (D4:L518604-518620): store = tint x base, multiplied at the write,
    unless they hold (`CameraFog.lens` with `mp62LensFog`'s answer: null is "no write"). The port has no SeeFarther site
    (s3 `LENS_SITES_READING`).
  - W6 command 66 (D4:L146402-146433): on mp62 store = 0,0,0 when its final answer is indoors, the base otherwise; off
    mp62 no write (`CameraFog.indoors` with `mp62IndoorsFog`).
  - W7 RestoreParams (D4:L145337-145359): 0,0,0 under the four terms, else the saved colour; `saveParams` (saved = store).
    `restoreParams` runs since 2026-12-22 for a lens animation's 69 (s5); `saveParams` is called from no site, the load
    filling the saved colour (`CAMERA_PARAMS_SAVE_READING`). W8, 69's
    fog-colour track (D4:L145540-145583), is not built (`MP62_PARAMS_TRACK_READING`).
  - A lens animation's CAMERA (28), its end colour (D4:L119001-119007), with no map test (`CameraFog.command`; s5).
  - W9 the round end (D4:L159790-159797): store = base, UNGATED (s2).
  - A product adaptation, labelled, no game value: the test room's fog colour slider and the forge's time of day put
    their colour in the page's fog, the base and the store at once (`CameraFog.setBase`).
  - What the drawn result costs (inference): with no 69 run, nothing fires W7; on mp62 the script's 66 writes 0,0,0 under
    the four terms each tick, so the lab draws black as under the per-frame restore. W7-only cases wait on D1 / D2 (s3).
  Held by `test/mp62Fog.test.ts` (each writer alone, and the design read's orders O1-O11), `test/mp62Indoors.test.ts`,
  `test/mp62LensFog.test.ts`, `test/roundEndFog.test.ts`, and the pages' wiring by `test/mp62CallSites.test.ts`.
- **What the player sees.** On mp62 (Enowapi) only: where the floor under the shown body carries mask 4 (bit 2) of its region and the body's
  `+0x24` (`feet[2]`) is below 1535.0, the fog fades to black instead of the map's colour (the clear colour with it,
  `liftFog`); elsewhere on mp62, and on every other map (mp64's '6','4', mp5's '5',NUL), this zeroing does not apply. What the
  carried work does change on other maps is s5 (the clear colour on MP51 and MP81, the round end's ungated write). The region gate
  is framed only with a net client (`main.ts` / `matchMount.ts`), so with none `RegionCull.floor` stays 0 and the colour
  stands. Which mp62 floors carry region bit 2 is not surveyed here (a dev-disc read of mp62's `WorldPoly.region`).
- **Where the port may differ (the fable review's M2, M3, M7, M8; each open, none measured).**
  - *When (M2; settled 2026-12-01).* r0001 reaches RestoreParams only at the end of a camera script's `CAMERA_PARAMS`
    command with its restore bit (`FUN_002918b0` D:L137866-137867), and r0004 the same: one caller, D4:L145687-145689.
    The port's per-frame gate is deleted (s3, `MP62_FOG_FRAME_READING` retired); what mp62's 69s carry is
    `MP62_PARAMS_TRACK_READING`.
  - *The region test (M3).* `m_do_region_test` is script-writable: `SET_CAMERA_REGION_TEST`, script command 67,
    `CmdTickSetRegions` r0001 0x002935b0 (r4 0x00294a10). The port holds it at 1 (`REGION_GATE_READING`, one Frostfire
    RAM snapshot, LATER 415). If mp62's scripts clear it, the region term passes everywhere and the original zeroes the
    colour wherever `+0x24` is below 1535.0, on any floor. Owed: an mp62 region survey (`WorldPoly.region` bit 2) and a
    read of mp62's camera scripts.
  - *Whose region (M7).* The port's region is `RegionCull.floor`, the floor under the shown body, which goes stale while
    the region gate is not framed (dead, or the fly camera). The original pairs the camera's `+0x2a0` with the local
    body (`FUN_002b4f90`) for `+0x24`; the two agree only while the shown body is the local one.
  - *The fourth word (M8).* r0004 writes four zero words to `+0xd0..+0xdc`, and r0001 restores four from
    `+0x200..+0x20c`; the port's fog colour has three components, so the fourth word (`+0xdc`) is dropped. What it holds
    and whether anything reads it is unread.
- **The night-vision part and the other sites (v0.4.35, `agent/mp62-lens-fog`; reading, pending review).** One predicate,
  `mp62FogZero`, the four terms above, at every site the port has. The axis is read: every site reads `+0x24` of a
  `CZSealBody`, its position's third component (atlas-parity's v0.4.35 read (`l96-nightvision-1535.md`, sha256 fe91a871f4c69ffa376032c6419142c8a53aab98340b689f8d22e8ec2a05397b, a fresh non-author read; reading, pending review; the file is on the atlas host, not this one); r0001 D:L416877-416880), so `MP62_FOG_AXIS_READING`
  holds for each; only the body's path differs (`MP62_LENS_BODY_READING`). The region term is
  `zdb::CCamera::PlayerCanSeeRegion` (r4 `FUN_00291ec0`, r1 `FUN_00290b30`): it passes when `DAT_004093c8` is 0 or
  `(+0x2a0 | 1) & 4` is set -- for mask 4 the same as `MP62_FOG_REGION_MASK`'s test. On mp62 the region-bit-2 floors
  (region words 0x04 / 0x84 / 0x8c, 324 polygons) are one building, the drug lab with the Breach plant site (x 1595-1890,
  z 1092-1587, floor y 174.9; the same read), so in effect the four terms hold inside the lab south of `+0x24` 1535 (the
  outside strip z 1537-1587 drops out).
  - *RestoreParams* (r4 0x00292980): `CameraFog.restoreParams` takes `mp62FogZero`'s answer; since 2026-12-22 a lens
    animation's 69 calls it (s5).
  - *The lens* (`CZKit::Apply_LensEffects`, r4 0x005c8660, D4:L518578-518585, as the atlas's r0004 label row
    `changed-019` and its second read give it; re-read at the export 2026-12-01: the test D4:L518578-518585, the off
    write D4:L518593-518601, the on write D4:L518606-518617 only with a tint, D4:L518605). r0001's `FUN_005c1800` always
    writes the camera's fog colour `+0xd0..+0xdc`: with the lens off the plain fog colour `_DAT_004b4ab0/b8`
    (D:L476781-476787), with it on the lens times that colour, the fourth word 0 (D:L476794-476802). r0004 skips both
    writes under the test; the tints and the lens bit run as before. The port: the goggles' `refreshFog(lens)` on both
    pages writes `mp62LensFog(lens, ...)` to the store -- null under the test, NO write, the store as the last writer
    left it; otherwise the tint times the base (on) or the base (off). Held by `test/mp62LensFog.test.ts`. Since
    2026-12-22 the pages make only the base write here; the goggles' colour is their animation's (s5).
  - *CAMERA_INDOORS* (r4 0x00294b10, r0004 only, D4:L146402-146433, registered D4:L146509; it replaces r0001's
    `CmdTickIndoorsTest` 0x002936b0, which answers the camera's `+0x2b8`): it reads `+0x2b8` (D4:L146402); on mp62
    (D4:L146403-146404) it forces that answer true under the test (D4:L146405-146414) and then writes the fog colour from
    the FINAL answer -- 0,0,0,0 when indoors (D4:L146425-146430), the base colour r4 0x004b82f0 otherwise
    (D4:L146415-146423), so on the ordinary floor's indoors answer too, and over the goggles' tint outdoors (re-read
    2026-11-29 for the Codex review's finding 1); elsewhere `+0x2b8` as r0001, no write. The port:
    `Effects.setCameraIndoors(gate, write)`, set by both pages: `gate` is `mp62FogZero(...)`, answering set 0's 66 indoors
    while it holds, the floor's answer otherwise; `write` is handed the final answer at every execution and the page
    writes `mp62IndoorsFog`'s answer to the store -- 0,0,0 indoors, the base outdoors
    (`MP62_INDOORS_ELSE_COLOUR_READING`, s3), nothing off mp62. mp62's autostart asks 66 every 0.03 s, and the port runs it (the Fable delta's
    F2): `EffectData.ambient` takes a self-starting program that asks set 0's 66 and holds only control flow and commands
    the port does not run (`effectData.ts` `ambientOf`; the original starts every self-starting animation, `FUN_0026c600`
    D:L116351-116371), on the dev disc mp62's script alone; driven at the game rate it asks 66 once a game frame (30 in
    30; `test/mp62FogScriptDisc.devdisc.test.ts`), with the goggles off. Since MP62-LENS-FOG's carry (2026-12-04, s5) the goggles' lens animation stops the script, as
    the original's does (s3 `MP62_SCRIPT_UNDER_LENS_READING`), and the next other lens animation runs it again.
    The write goes to the one store, which a map's load overwrites from the new map's camera record (D4:L238271-238277):
    neither mp62's black nor a tint reaches the next map (the Fable delta's F1; the Codex review's finding 1). Held by `test/mp62Indoors.test.ts`. **The disc's mp62 asks it** (a probe
    over `MP62.ZDB`'s zAnim archives, outside the tree, 2026-11-29): `RUN\MP\MP62\MZANIM.ZAR` holds the autostart
    `fog_color_indoors_mp62` -- a forever WHILE, a 0.03 s WAIT, `IF set 0 cmd 66` with set 0's command 69 in both branches
    -- and `lightning_flash_bright`'s `inside_check` (`66 OR 72`: the flash runs only outdoors). Set 0's 69 is
    CAMERA_PARAMS (registered D4:L146512; its tick r4 0x00292d10 read 2026-11-30, D4:L145540-145583): it writes `+0xd0`
    from a fog-colour track when it carries one and, ending with flag bit 1, calls RestoreParams (D4:L145687-145689). What
    mp62's two 69s carry is `MP62_PARAMS_TRACK_READING` (s3), for `MP62_INDOORS_ELSE_COLOUR_READING` too. The port does
    not run 69 (an `other` command).
  - *SeeFarther* (`OffsetCameraClipAndFog`, r4 0x002d2060, D4:L181895-181898, L109): not built. r0001's
    `FUN_001f1470` with 0 writes the plain fog colour back (D:L53236-53242); r0004 skips that under the test. The port's
    counterpart (`fog.ts` `extendFog`) puts back the last `applyFog`'s settings, whose colour is the one the extension
    already shows, so skipping the colour there changes nothing the port draws: no red can be written on behaviour, and
    the site stays L109's.
  - *What the player sees with night vision on mp62.* In the lab south of `+0x24` 1535: the fog and the clear colour are
    black with the goggles on as off (before: lens times black, also black); toggling the goggles there no longer tints
    the fog; the store holds the last write (`MP62_LENS_TRIGGER_READING`: r0001's zoom tick
    `FUN_001f0750`, from `FUN_001f0490` D:L52768, runs its lens block on a view-state change, `DAT_003dc358 == 0` or
    `DAT_00408cd0 == 0 && DAT_00408cf0 == 0`, D:L52911-52912; lens off D:L52997 / 53163, on D:L53024 / 53089; since
    2026-12-22 the port writes the base at each view-state change and then the lens animation's colour, s5; the round end writes the base; held by `test/mp62LensFog.test.ts`'s sequence). Anywhere on mp62,
    CAMERA_INDOORS's write (every 0.03 s, with the goggles off) sets the colour from the camera's final indoors answer:
    black where the camera's floor is indoors or the test holds, the map's own fog colour, untinted, elsewhere;
    lightning flashes and the scripts' indoors branches take the indoors side under the test whatever the floor's
    `m_inside`. With the goggles on the script is stopped (s5, MP62-LENS-FOG's carry) and the fog is the goggles'
    own (0, 0.02, 0), outdoors and in the lab (corrected 2026-12-22, s5). What changes on
    other maps is s5.

## 5. What the player sees on other maps, and the open items (2026-12-04; the fresh and the Codex reviews of the carry)

Evidence kinds, kept apart: **(R)** the disc's data read by this fold through the repository's readers (scratch probes
outside the tree: `@s2u/archive` `parseZdb` / `zdbMember` / `Zar`, `@s2u/scene` `parseCameraParams` and
`parseAnimSets`, r0001 and r0004 disc images alike); **(E)** the two ELF images' bytes (s3, D9); **(D4)** the r0004
export, cited. Everything here is a reading at most: no capture of the original covers the clear colour, mp62 or the
tint.

**What changes on a map that is not mp62.** The earlier lines "on every other map, nothing changes" were wrong:
- **MP51 VIGILANCE and MP81 CHAIN REACTION, the two fog-off maps: the far background.** On the match page the clear
  colour follows the store whatever the fog's enable (D9; `liftFog` with `followsFog`, s6), and the store's base is the map's own camera record colour, copied by
  the load whatever the enable bit (D4:L238264-238278). So the far background, grey 100, 100, 100 before, is now the
  record's colour: MP51 12, 16, 21 (near black), MP81 121, 123, 138 (grey-blue) (R: `cameras/camera` +0x10, enable bit
  29 of +0x8C clear on both, r0001 and r0004 alike; pinned in `scene/test/cameraParamsDisc.test.ts`). With night vision
  on, the goggles' own (0, 0.02, 0) (corrected 2026-12-22, below). The fog itself stays off. A reading: whether the clear sprite is what shows behind
  their geometry on the PS2 (a sky dome may cover it) is NOT DETERMINED.
- **The 20 fog-on maps:** unchanged arithmetic; no mp62 term or command-66 write applies.
- **Any map, the round end:** the base is written whether or not the goggles are on (W9, D4:L159790-159797); with the
  goggles off the store already holds it, so nothing shows.
- **Any map, a load:** the store and the base are overwritten from the new map's record (D4:L238271-238277), so a tint
  no longer survives a map load.
- **The Forge editor** (product track, labelled): corrected at the merge with s6 (2026-12-04; the main controller's R542
  (1), the landed ruling): with fog off it keeps grey 100 (`ELF_DEFAULT_FOGCOL`, lifted) where the replaced override
  gave grey -- no time of day on a map base, or the kept custom fog colour (`keepColour`) -- and the time's colour where
  that override gave it (a time of day, no kept colour; `liftForgeFog` opts `liftFog`'s `followsFog` in only there). The
  Forge's Play and lobby match (`forgeMount`) likewise keep grey on a fog-off record, tinted by the goggles' lens when
  they are on (s6, "The port"; the editor has no goggles). An earlier line here said the
  editor's fog-off clears follow the map's or the layout's colour: no longer true. LATER 2053.
- **The test room** (an instrument): its fog toggle off clears to grey 100, as before (corrected at the merge with s6;
  it does not pass `followsFog`; LATER 2053), tinted by the goggles' lens when they are on (s6, "The port"); its slider goes through `setBase`.

**The goggles stop mp62's script: RESOLVED by MP62-LENS-FOG's carry (2026-12-04; R, D, D4; reading, pending review).**
Re-read by the carry's implementer. (D4, D) The zoom tick's switch on the view state (r0004 D4:L57907-58138; r0001
`FUN_001f0750` D:L52941-53172) stops the running lens animation and starts ONE animation: the handle is set to
`to_no_lens_fx`'s, the state's own is put over it when the set holds it, and that one handle is started -- a pointer
fallback, not two starts (D:L52952-52960; D4:L57918-57926; the fresh review of 15a29778ff corrected the earlier "sets
to_no_lens_fx, then the state's own"): 0 `to_third_person_lens_fx` (D:L52954), 1 `to_first_person_lens_fx`
(D:L52981), 2 `to_thermal_lens_fx` (D:L53008), 3 `to_nvg_lens_fx` (D:L53036; D4:L58002, the handle from 0x0040dd48, D4:L57655), 4 `to_binocs_lens_fx`
(D:L53061), 5-12 the scope's (D:L53100, :53123, :53146), any other `to_no_lens_fx` (D:L53172); (E) the names are the
strings at r0001 0x3e2888-0x3e2960 and r0004 0x40dd18-0x40dd80, read off both ELF images through their program headers.
The handles exist only when the lens animations are enabled: the load takes them only when r0001 `DAT_003dc360` != 0
(D:L52674-52695; r0004 `DAT_004074e0`, D4:L57640-57661; the r0004 loads D4:L57652-57660), else every handle is 0 and no
case starts anything; the ELF byte is 1 in both images (read by the fresh review of 15a29778ff, 2026-12-04, not by this
note's author), so the port does not model the gate.
(R) On mp62's `MZANIM.ZAR` (r0001 and r0004 discs alike, through `parseZdb` / `Zar` / `parseAnimSets` and the port's
`effectsFromDisc`): `to_nvg_lens_fx` and `to_thermal_lens_fx` hold STOP_ANIMATION (46) of `lightning_flash_bright` and of
`fog_color_indoors_mp62` in their activation-1 `NA` sequence; `to_no_lens_fx` (`reset_transition_animations`),
`to_scope_lens_fx`, `to_starlight_scope_lens_fx`, `to_first_person_lens_fx`, `to_third_person_lens_fx` and
`to_binocs_lens_fx` (`turnoniris`) each hold CALL_ANIMATION (45) of `fog_color_indoors_mp62` in an activation-1 sequence;
none of them under an IF. **Built:** `sights.ts` `lensAnimationOf` (the switch); `Effects.lensAnimation` runs the named
animation's (or `to_no_lens_fx`'s) unconditional 46 / 45 of its activation-1 sequences, a call only of the map's
self-starting animations (`LENS_ANIM_COMMANDS_READING`); `matchFirearm.ts` `viewFrame` calls it at each view-state change
and again after a map's effects (`LENS_ANIM_TRIGGER_PLACEHOLDER`, placeholder: the original's triggers are wider, s3).
**Whose state** (the carry's round 3, Codex's P1; D, D4): the zoom tick reads ONE body, `DAT_00408c58` (r0004
`DAT_00435618`), set only by `CameraZoom::AttachSeal` (`FUN_001f1870` D:L53330-53335; D4:L58296-58301) to `ftsGetPlayer`'s
(`FUN_002b3580`; r0004 `FUN_002b4f90`) at the core state's load and its pop (D:L50915-50916, D:L51050-51051;
D4:L55731-55732, D4:L55866-55867), and to none at its unload (D:L50612): the local player's own body. Its block keys on
that body's state-change flag `+0x202` (D:L52868-52873; D4:L57834-57839), which the state writer `FUN_005448a0` sets only
when the new state differs (D:L410937-410941; r0004 `FUN_005492c0` D4:L451197-451201); the animation's name is chosen
after the block is entered and keys nothing. A watched player's lens (PV-7b's player's view, research 402) has no
original, so its animation is a browser adaptation, `SUBJECT_LENS_ANIM_ADAPTATION` (`matchFirearm.ts`, `lensAnimStart`):
within one view -- the page's own, or one watched player -- the original's key, a state change; at a change of view (own
to watched, one watched player to another, back) a start only when that view's animation differs from the last started.
So a spectator moving from a thermal-scoped player to an ordinary-scoped one in the same state starts the scope's
animation (the script runs again under the ordinary lens), the reverse the thermal's (it stops), and a change of camera
with the same animation starts nothing, as the original starts nothing at a camera change. Held by
`viewer/test/mp62LensSubject.test.ts`. Left: a watched player with an item up while scoped gets the scope's animation
where his thermal would give the thermal's (the fresh review's N5; `PovLens.lens` hands no lens with an item up). Held by `viewer/test/mp62LensScript.test.ts` (unit) and
`viewer/test/mp62FogScriptDisc.devdisc.test.ts` (the commands pinned off the disc, and driven: the night vision's and the
thermal's animations stop 66's writes, every other state's restarts them). **What the player sees on MP62 now**
(rewritten 2026-12-22): with night vision on, the fog and the clear colour are the goggles' own near-black green, (0, 0.02,
0) of full, outdoors and in the lab alike; the thermal's are (0, 0, 0.01); taking either off to the first person puts the
map's colour back outdoors and black in the lab, and restarts the script. From the goggles straight to a plain scope in the
lab the green stays until the script's next tick, as r0004's base write is skipped there and that animation has no fog command.

**The lens animations' own fog colour, on every map (r0004 parity A11, 0x00292980; 2026-12-22; reading, pending review; the
goggles' colour seen in one forced capture of r0004).** At a view-state change r0004's zoom tick makes two writes, in this order:
1. its own base write, `FUN_002d2060(0, 0)` (D4:L57905; D4:L181894-181909), skipped on mp62 under the four terms;
2. the state's lens animation's commands. A CAMERA_PARAMS (69) with its restore bit ends in RestoreParams (D4:L145687-145689),
   which writes 0,0,0 under the four terms and the saved colour otherwise (D4:L145337-145359). A CAMERA (28) with bit 0x8000
   writes its end colour once its 0.001 s is up, with no map test (`FUN_00266a90` D4:L119001-119007).

| view state | animation | its fog commands, in the file's order |
|---|---|---|
| 0, 1, any other | `to_third_person_lens_fx`, `to_first_person_lens_fx`, `to_no_lens_fx` | the restore |
| 2, or 5-12 with the thermal fitted | `to_thermal_lens_fx` | the restore, then (0, 0, 0.01) |
| 3, the goggles | `to_nvg_lens_fx` | the restore, then (0, 0.02, 0) |
| 4, or 5-12 plain or starlight | the binoculars', the scopes' | none: only write 1 clears a colour |

The commands were read off the 22 multiplayer maps of the r0001 disc; the r0004 disc was not checked for all 22
(`viewer/test/lensFogCommandsDisc.devdisc.test.ts` reads whichever disc it is given). The goggles' two sit in one sequence,
so their order is certain. The thermal's sit in two, and the sequences tick in file order (`FUN_00271130`).
- **Seen in one forced capture** (r0004, Q-234, M51; the instrument set its night flag and forced the mission's end; goggles on
  3 of 3, and 3 of 3 with them off show the map's own colour): with the goggles on the camera's fog
  colour is (0, 0.02, 0, 0) over a base of (0.2902, 0.2902, 0.2824). That rules out the lens times the base, (0.058, 0.261,
  0.056), which this port drew until now. The thermal's colour is a reading: no capture was found.
- **Built:** `@s2u/scene` `CameraFogCommand` (the decoder), `Effects.lensAnimation` -> `setCameraFog`, `CameraFog.command` and
  `restoreParams`, `matchFirearm.ts` `viewFrame` (write 1, then the animation). The lens's lit colours are unchanged.
- **Adaptations, labelled:** an authored map whose data holds no lens set takes the same two colours
  (`LENS_FOG_NO_SET_ADAPTATION`); the rooms' fog-off grey keeps the goggles' tint (`CameraFog.setTint`); the fog slider moves
  the base and the saved colour and leaves an animation's colour in place.
- **Not built, or not read:** a 28 longer than a frame (no such command in the set); RestoreParams' fog far and clip planes
  (D4:L145326-145336, L145360-145362), which may undo the goggles' own +200 (D4:L58015); whether a frame is drawn between the
  two writes (`FOG_FRAME_ORDER_READING`); the automatic brightening (IRIS_EFFECT), without which far areas may look darker than
  the original's; and a lead: the goggles' animation sets the lit colours to (0.4, 1, 0.4, 0), where the port uses the map's
  (0.2, 0.898, 0.2, 0.24).

**Unread (still open):**
- whether a 66 already waiting in the script's WAIT writes once more before the stop lands (`FOG_FRAME_ORDER_READING`);
- whether CALL_ANIMATION of a running animation starts a second run or restarts it: the port starts none
  (`LENS_ANIM_CALL_ONCE_PLACEHOLDER`, placeholder: not read); the lead is `FUN_00270ef0`'s instance lookup
  (D:L119126-119175), which walks past busy instances, so the original may hold two or three copies over a 1 -> 5 -> 1
  scope cycle on MP62; settles it: a trace of r0004's zanim instance list over that cycle;
- in `turnoniris` (the first / third person and binoculars animations) the 45 follows a command 34 (unread) in each IF /
  ELSE branch: if 34 has a duration, the original's restart of the script lags the view-state change; the port restarts
  it at once.

**Not built** (each a site the original has, under `LENS_ANIM_COMMANDS_READING`):
- `lightning_flash_bright`'s stop (the port never starts that animation); on M52, MP52 and MP61 the original's goggles
  and thermal stop a running lightning flash (the fresh review's survey of the 34 maps carrying lens animations) -- not
  built;
- the zoom tick's other triggers (`LENS_ANIM_TRIGGER_PLACEHOLDER`, s3) and the rest of each lens animation;
- the pause hold with argument 1 starts `to_first_person_lens_fx` (D:L52452-52453, when `FUN_00270e40` answers 0;
  called from D:L78527), which calls the script even with the goggles on; the port starts nothing there;
- the hold's release restarts the saved state's animation (D:L52512-52520); the port starts nothing there;
- the zoom module's load starts the third-person animation (D:L52703-52711); the port starts the current state's after a
  map's effects (`matchFirearm.ts` `setEffects`).

The store-level tests that put a 66 write after the goggles' write (`mp62Fog.test.ts` O1, O5; `mp62Indoors.test.ts`'s
last) still hold the store's arithmetic for that order, which is the first unread case above. `mp62Indoors.test.ts`'s
`across` cases are driven through `Effects` (the fresh review's N5): the goggles' case fails without the stop.

**Open items.**
- A map with no camera record after mp62's lab keeps black: `CameraFog.load` writes nothing without the camera key
  (`NO_CAMERA_KEY_READING`, D4:L238264-238278); no shipped MP map lacks it, but a test-room or Forge map without one
  would show it until a goggles step or a round end (the fresh review's N2).
- One unlisted writer: r0004 keeps the old `FUN_001f1470` with an ungated base write to `+0xd0` (D4:L58201-58208, read
  by this fold); the export shows no direct caller (the fresh review's N3), so the list of `+0xd0` writers (s4) is not
  shown exhaustive.
- The Xbox Lite fork (`viewer/src/xboxPrototype/`) takes neither the mp62 lens / indoors fog nor the store: it answers
  CAMERA_INDOORS from the floor alone (`walkingEffects.ts` ~:109, ~:307) and clears and fogs from the map record
  (`raw.ts` ~:332). It now starts mp62's script from the shared ambient list (`effectData.ts` `ambientOf`), which there
  changes nothing drawn (its 69s are not run). A fault of the fork, fixed in the fork; the merge seat files its row.

## 6. The clear colour follows the fog colour whatever the enable (R542 (1); reading, pending review)

- Track: simulation (what the game draws). Branch `agent/clear-colour` (worktree `wt-clear-colour`), base `agent/next`
  717ab2e745; the merge seat's implementer, 2026-12-04. Evidence kinds, kept apart: **(D4)** the r0004 decompilation and
  **(D)** the r0001 decompilation, both re-read at the lines below by this section's author; **(R)** the disc's camera
  records through the repository's reader (`@s2u/scene` `parseCameraParams`), a dev-disc test. No capture.
- **What the original does (D4, D).** `CPipe::RenderWorld` (r4 `FUN_00357370`) takes the world camera's fog colour
  `+0xd0..+0xd8` x 255, sends it to the GS's FOGCOL (`FUN_003d3210(0x3d, ...)`) and hands the same three words to
  `FUN_003d28b0` (D4:L257936-257945), which packs them as the RGBAQ word of the clear packet through `zvid_clearColor`
  (D4:L330567-330572; the pointer set to the packet at D4:L330883). The packet is kicked each tick by `FUN_003d32b0`
  (D4:L330866-330873) from the frame at D4:L55625, before RenderWorld's call at D4:L55643; r0001's twin kick is
  `FUN_003b1160` (D:L305234-305241) from D:L50822. Nothing on that path tests the fog enable. The load copies the map's
  whole camera block and the base colour from it with no enable test either (D4:L238264-238278). So the background is
  the camera record's colour on every map, the fog-disabled ones included.
- **The clear packet's shape (the images' bytes, re-read in both ELFs).** Seven quadwords, identical in both images, at
  r0004 0x0040bc40 and r0001 0x003e0a00 (kicked as `(0x40bc40, 7, ...)`, D4:L330871, D4:L330459; r0001 `(0x3e0a00, 7,
  ...)`, D:L305239, D:L304827): a GIF tag (A+D, six registers, EOP), TEST_1 0x30000 (the depth test ALWAYS), PRIM 6 (a
  sprite, untextured), RGBAQ, XYZ2 (1728,1824) and XYZ2 (2368,2272) in 12.4 -- a full-screen 640 x 448 rectangle about
  the 2048 centre -- then TEST_1 0x5000d back. The colour word is the RGBAQ at +0x30 (r0004 0x0040bc70, the pointer
  `zvid_clearColor` writes, D4:L330883; r0001 0x003e0a30, D:L305251), zero in the image and written each frame.
- **The goggles over that colour (D4, D).** The lens writer -- r4 `FUN_005c8660` (D4:L518593-518617), r0001
  `FUN_005c1800` (D:L476774-476803) -- writes the camera's +0xd0..+0xd8: off, the base colour as it stands; on, the lens
  times the base colour, +0xdc zeroed. It tests no fog enable (r0004's only extra test is section 4's mp62 gate, which
  skips the write). The base colour (r4 0x004b82f0..fc, r0001 0x004b4ab0..bc) has two writers in each image: the load,
  from the record's colour (r4 `FUN_00336340` D4:L238274-238277; r0001 `FUN_00318da0` D:L217200-217203), and a start-up
  1.0,1.0,1.0,0 (r4 `FUN_00430e00` D4:L364732-364735; r0001 `FUN_00404570` D:L329446-329449). So on MP51 / MP81 with
  the goggles on the clear is the lens times the record colour, the port's arithmetic over it.
- **The two maps (R).** Of the 22 multiplayer records only MP51 VIGILANCE and MP81 CHAIN REACTION have the fog off, at
  12,16,21 and 121,123,138 (`packages/viewer/test/clearColourDisc.devdisc.test.ts`; the same records as
  `packages/scene/test/cameraParamsDisc.test.ts`'s DF-11). On every other map the fog is on and the clear was already
  the fog colour.
- **The port.** `matchCore.ts` `liftFog`'s fifth argument `followsFog` (`liftFog(scene, fog, lighting, setClearColor,
  followsFog = false)`; its sixth before the merge with MP62-LENS-FOG's carry, 2026-12-04, which took the lens argument
  out): the clear is the fog colour whatever `fog.enabled`. The goggles' tint is in the camera store's colour
  (`CameraFog.on(fog)`, s5), so with the goggles on the match page's clear is the store's colour, lens x record colour,
  tinted once. A page that does not opt in clears with the fog off to grey 100 times the store's current lens tint
  (`CameraFog.on`'s `tint`, the last lens write's; none with the goggles off or after another writer) times the brighten
  gain -- the tinted grey landed at 6c830ba6b0, kept at the merge by the controller's ruling (2026-12-04); a tint change
  alone owes the page a refresh (`CameraFog`'s writers answer it), so the grey follows the goggles live. The match page
  (`matchMount.ts`, when the mount is not the Forge's: `forgeMount` unset) passes it, so a match on MP51 / MP81 clears
  to the record's colour where it cleared to grey 100 (`ELF_DEFAULT_FOGCOL`). Held by
  `packages/viewer/test/clearColourFollowsFog.test.ts`, `clearColourForgeMount.test.ts` (the actual mount) and the
  dev-disc test above.
- **Not changed (adaptations).** The test room (`main.ts`, its fog toggle) and the Forge -- its editor (`liftForgeFog`)
  and its Play and lobby match, which mount with `forgeMount` (both starts in `forge/match.ts`) -- do not pass it: with
  the fog off they still clear to grey 100 on such a record. That holds for a Forge Play with its lighting "Original"
  (no time of day, so the mount takes `liftFog`'s path) and for a layout whose own fog is off
  (`forge/ownEnvironment.ts`); held by `clearColourForgeMount.test.ts` and `forge/matchForgeMount.test.ts`. So the test
  room and the Forge still show MP51 and MP81 on grey; giving the test room the rule needs the page to tell the record's
  own off from its toggle's (`main.ts`, a hot file), not done here.
- **Not determined.** Whether a sky dome or other geometry hides the clear colour on the PS2 on these two maps (no
  capture of the original covers the clear colour), and what `FUN_003d7b60` (D4:L257940) does to the colour between
  the store and the packet (the port applies the same colour to the fog and the clear, as before). Settles it: a capture
  of the original on MP51 and MP81 showing open sky.
