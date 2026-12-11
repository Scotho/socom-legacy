# 460. The Guard anim set: a Terrorist's body on its own animation set (GUARD-ANIM-SET, LATER 1024, PR #1033)

*Simulation track. Written 2026-12-05 by the guard-rel implementer (Claude Opus 5.5), after the pull request merged into
`agent/guard-rel` (c5c1142cb7, over the release head fe7085496c); the pull request itself carried no note. Every value
here is **reading, pending review** unless it says otherwise. Written blind (R589): nothing was run on the host that
wrote it. The decompilation is `socom2_game.elf.decomp.c`, cited `FUN_<addr>` / `D:L<line>`, nothing pasted.*

## 1. What the original does (reading, pending review)

- **The set is the character type's.** When a body is set up, the original takes its character type's first `anim_set`
  name, finds that set by name and binds it to the body, keeping it as the body's default set (`FUN_0058c600`,
  D:L448114-448144; the default kept at D:L448124-448126).
- **Each action plays out of the body's set.** An action's clip is looked up in the bound set by the action and the
  set's mode (`FUN_005e3c20`, D:L495814-495837); where the asked mode has no row, the caller retries mode 0, the default
  mode (`FUN_0057d710`, D:L440411-440423).
- **Which set a multiplayer side binds** (the disc, through the repository's readers; reading): `character.rdr` gives
  `mp_terror` the `Guard anim set` and `mp_seal` the `Seal anim set`, and every `mp*_terror*` / `mp*_seal*` type inherits
  its side's set through its bases (`packages/viewer/test/guardAnimSet.test.ts`, on the fixture).
- **What the Guard set holds** (`animset.rdr`; reading): it includes `GLOBAL` and `SOLDIER` as the Seal set does, and its
  default-mode rows are the Seal set's but four: Walk `seal_walk` (the Seal set's `seal_walk_alert`), Jog `seal_jog`
  (`seal_jog_alert`), the Crouch idle `seal_crouch` alone (the Seal set draws among three) and `dive_to_prone`
  `guard_dive2prone` (`seal_dive2prone`). It has no multiplayer signal rows (`suspicious_signal` `guard_susp_signal` exists; the port draws signals for nobody).
- **The walk and jog bands are the clips' own**, already transcribed before this change in scene `src/tuning.ts`
  `SEAL_LOCOMOTION` (`seal_walk` 0-26, `seal_jog` 19-50, against the alert clips' 0-40 and 20-61.5), so a Terrorist's body
  jogs at a stick where a SEAL's walks (the room's sim test pins the jog at 0.376 on the disc's motion).
- **Captured** (L1024-PC2: a PINE memory trace of 7 games on MP2 on the original, **not harness-scored**, so not
  proven under PROCESS's definition): a human Terrorist plays exactly these rows. That a human's body stays in the
  default mode throughout rests on that trace alone (section 5, `GUARD_SET_DEFAULT_MODE_READING`).

## 2. What the port does (source inspection, `git diff fe7085496c c5c1142cb7`)

- viewer `src/locomotion.ts`: `GUARD_SETS` (the Seal set's with forward `seal_walk`, `seal_jog`, `seal_run`),
  `GUARD_CROUCH_IDLES` (`seal_crouch` alone), `GUARD_ANIM_SET`, and `animSetOf(team)` (a Terrorist the Guard set, every
  other side the Seal set); `AnimSet` gains `dive`; `PISTOL_ANIMS` maps `seal_walk` / `seal_jog` to `seal_p_walk` /
  `seal_p_jog` (the same `Pistol walk` / `Pistol jog` rows as the Seal set's); `MOTION_CLIPS` gains the Guard set's clips.
- viewer `src/traversal.ts`: `TRAVERSAL_CLIP.guardDive` = `guard_dive2prone`, appended last so every earlier move clip
  keeps its wire code (code 25, `net/body.ts` `travCode`: the list's index + 1); its `FALLBACK` row read off `MOTION_P.ZAR`
  and `motion.rdr` (2 s, 22 keys); `Traversal.setAnimSet` picks the dive's drawn clip; the dive's pose and its drawn root
  (`diveRoot`) come from that clip. The dive's carry and its end stay the original's timers on every set.
- viewer `src/rootTilt.ts`: `DIVE_KEYS_OF` (`seal_dive2prone` 16 keys, `guard_dive2prone` 22) and `DIVE_CLIPS`; the
  tilt's dive phase is the drawn key over the drawn clip's own key count. viewer `src/mover.ts` passes the drawn clip to
  `traversalPhase`.
- viewer `src/animator.ts`: the Guard set's walk and jog count as locomotion cycles (`isCycle`); `showsPronePop` takes
  either set's dive.
- viewer `src/main.ts`, `src/matchMount.ts`, `src/traversalPage.ts`: the page's own body and walker take its side's set
  (`ownAnimSet`, `TraversalPage.setAnimSet`); viewer `src/remotePlayers.ts`: a body drawn off the wire takes its side's.
- match `src/room.ts`: each seat's mover gets its side's set for the dive (`newSim(ai, team)`), and the hit poser poses a
  Terrorist on the Guard set (`hitPose`, `HitPoser(..., animSetOf(p.team))`).
- Tests: viewer `test/guardAnimSet.test.ts` (new), match `test/roomGuardAnimSet.test.ts` (new), and small updates to
  `animator`, `locomotion` and the remote-body tests' stand-ins.

**The room's movement is unchanged.** The walker's speeds and the dive's carry do not read the anim set; only the clip
drawn, the pose the room judges hits on, and the dive's drawn root (which the hit volume and the eye follow) change.

## 3. The wire: protocol 21

PROTOCOL_VERSION 20 -> 21 (the owner's ruling of 2026-12-05 ~23:31Z, in the controller's seat, "forced reload call is
made, bring it in"; viewer `src/net/protocol.ts`; research 91, "Protocol 21"). A protocol-20 page would be admitted to a
21 room, would not know code 25 (it draws the dive as no move) and would draw a Terrorist on the Seal set while the room
judges hits on the Guard set; so a 20 page is refused at the hello ("protocol 20, this server speaks 21"); the page
shows the original's abort ("ABORTING MISSION / RETURNING TO SOCOM II ONLINE"), no reload words (LATER 1976). No
frame's layout changes: a 20 recording decodes and plays on the live decoders (match `src/replay/format.ts`;
a 20 room never wrote code 25). A 20 recording played on a 21 page draws its Terrorists on the Guard set, as the page now
draws every Terrorist. This section is a product-track record of the port's version.

## 4. Not built, not read

- The modes other than the default (an alert state's rows): not built; the port draws mode 0 always (section 5).
- The single-player guards' sets: outside this change. A seat's side decides its set, a bot's seat included (the room's
  `newSim` takes the side for every seat; `remotePlayers.ts` draws by side), so a Terrorist bot plays the Guard set too,
  and `GUARD_SET_DEFAULT_MODE_READING` (traced on human seats) stands for it as well.

## 5. Readings (named in the code)

| Name | What it holds | Level | What settles it |
|---|---|---|---|
| `GUARD_SET_DEFAULT_MODE_READING` | a human Terrorist's body plays the Guard set's default mode (mode 0) throughout; the mode switch's gate is not read (`FUN_005e3c20` D:L495814-495837 looks up by mode, `FUN_0057d710` D:L440411-440423 retries mode 0); viewer `src/locomotion.ts` beside `GUARD_SETS` | reading, pending review (the L1024-PC2 PINE trace of 7 games on MP2, not harness-scored) | a capture of a Terrorist in an alert state on the original, or the mode switch's gating condition traced in the decompilation |
