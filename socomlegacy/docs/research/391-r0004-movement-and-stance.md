# 391 -- r0004's movement and stance, parts A-D: eleven items read, none ported; the contact model held (R4B-13, G4)

- Date: 2026-11-09. Task R4B-13 (parts A+B+C, then part D) of the [r0004 plan](../plans/r0004-option-b.md), under the
  owner's ruling OT.R97 (MISSION: r0004 is the specification for gameplay). Branch `agent/r4b-13` (base d3af57e31:
  JUMP-AIR's `agent/jump-air` ff0f41f6d merged with `agent/v0416-bundle` 52138bf61).
- Track: simulation. **It changes nothing the game does.** Items 3, 4, 5, 6, 8, 10, 11 and 16 (parts A+B+C) and items
  7, 9 and 15 (part D, the room's side) are read and filed here with the gap that keeps each one out. Two of item 15's
  three halves are r0004's outcome in the port already, with no change (§6). A draft of item 11's state-8 half and two
  change-free pins (items 6 and 16) were backed out at the first review's fold (§2.6-§2.8 say why). No code and no test
  changes, and no constant is named, so research 101 takes no row and the placeholder ledger is unchanged.
- Amended 2026-11-24 (R4P-104; reading, pending review): item 15's AI half is ported (the escortees' landing clip,
  §2.11) and the mission's wait read (§6.1: no grace online, the queue's claim corrected). The rest of this note stands.
- Amended 2026-12-14 (lane R0004-MOVER, row 1; the owner took the held rows at his r0004 sitting, R2487; reading,
  pending review): the obstacle slot and its wall push are built in `viewer/src/mover.ts` -- item 2 (the limit, 1.3 ->
  1.2) and item 13's obstacle half (flat contacts not kept), with the slot's clears in the stance gate (§4's finding).
  §8 holds the reading, the build and what the captures R4P-203 and R4P-201 say of it; §7 lists its five names. Items 1,
  12, 14 and item 13's floor half stay as §3 has them until their own rows.
- Amended 2026-12-14 (lane R0004-MOVER, row 2's part (e), on the main controller's ruling R2551; reading, pending
  review): the prone step-down's push is built (`viewer/src/mover.ts`, `PRONE_STEP_DOWN_READING`): §9.5, against the
  rig's capture (e) and the scan B90. Row 2's (d) needs nothing; its (c), the record through a fall, waits on a capture
  (§9.4); the 3.9 u at going prone is the Stand -> Prone clip's own travel, not this push (§9.5).
- Amended 2026-12-14 (Codex C88, four before landing; reading, pending review): the body contact before the push, the
  fall measured from the frame's start, the page's correction reconciling the contact, and the transition's endpoints
  re-read as the port's with the loaded root samples: §9.7.
- Amended 2026-12-14 (lane R0004-MOVER, row 3a; reading, pending review): the crouched step-up's unit is built
  (`viewer/src/traversal.ts`, `STEP_UP_CROUCH_REF_READING`; LATER 1720): §12, with the capture R4P-101 and its three
  open questions.
- Amended 2026-12-14 (the main controller's ruling R2548 (4) on §8.10): **row 1's push is HELD** -- not applied
  (`OBSTACLE_PUSH_READING` 'held', `viewer/src/mover.ts`): the slot is still stored and cleared as r0004's gate has it,
  and nothing is displaced by it. The push returns when it is rebuilt behind the weapon line's wall push (LATER 1578),
  with the second reader's five findings §8.10 lists as owed. Row 4 (§10) lands without it.
- Amended 2026-12-14 (lane R0004-MOVER, the rig's captures (a) and (b) of row 1; reading): **§8.10 -- the transcription
  of the slot stands, and row 1's BUILD gives the wrong outcome at a tall face met square with the rifle up**: there the
  original's body is already held about 16 u out by the weapon line's wall push (LATER 1578, not built in the port), so
  the slot's push never runs and the crouch is never taken while the rifle is up; the port shoves the body 6.2 -> 11.07
  and crouches it. §8.8 (a)'s expectation is withdrawn there. §8.1 also takes three source corrections (the set word,
  the making's zeroing, the slope's two values) and the machine-code check of who writes the slot.
- Amended 2026-12-14 (lane R0004-MOVER, HandleSliding `r0004:0x00553be0`; reading, pending review): **item 10 is
  built** -- the slide's floor search, and r0004's stop on a walkable floor found above its point (`viewer/src/steepSlide.ts`
  `slideFloorSearch`, called from `Walker.slideOrMove`): a slide that runs onto walkable ground now ends with no landing.
  §16 holds the re-read, the build, what it changes for the room, the bots and the hostages, and what would settle it; §7
  lists its one name. **Item 11 stays not built** (§16.4: posture 8 has more pushers than the death landing).
- Amended 2026-12-14 (lane R0004-MOVER, row 4; reading, pending review): §4's finding is built -- a stance request the
  gate's obstacle caster refuses is written back to the stance, dropped, as r0004 has it and the capture R4P-201 shows
  it (`viewer/src/mover.ts` `Walker.placeGate`). §10 holds the reading, the build and the capture; §7 lists its two
  names. The gate's two online water refusals are read there and named, not built.
- Amended 2026-12-14 (LATER 1578 piece A, lane-twist-a for lane-mover-8; reading, pending review): **§13 -- the aim's
  twist**, r0004's PitchAnim `r0004:0x005b2790`, read whole and built as pure functions, NOT wired
  (`viewer/src/aimTwist.ts`; §7 names `AIM_TWIST_READING`): the replacements of the aim's target at a wall (last
  frame's point, then a point straight ahead at the root's height) and a floor, the direction from the aimpoint, the two
  spine turns -- their sense settled at reading and their pivots in closed form -- and what the rig's stations must show.
- The owner's bar for this task (Scotho, 2026-11-09T01:45Z): "Do not fudge things you are not confident in. If you don't
  have a very high confidence in the change (that it is original and won't break our other systems, leave it as not in
  until that gap is closed)". An item is ported only when its r4 site and its r0001 counterpart read unambiguously, and
  the port's path for it is clear and cannot plausibly break another system (room authority, replays, bots, the Forge,
  the test room, JUMP-AIR's airborne readings, other maps). Everything short of that is in §2, with the gap and the
  evidence that would close it.
- Status: **reading** (R4B.R3; re-read by its fresh reviews, `agent-mail/evidence/r4b-w2/VERDICTS.md`, and the r0004 wave 2 lane batch review, `agent-mail/evidence/mega/REVIEW-R4B-AND-THREAT-BATCH.md`, PASS WITH FINDINGS (high), 2026-11-09; items 1, 2 and 12-14 held, below). Nothing here is measured running. This note's author re-read every r4
  site below with capstone 5.0.7 in `game/overlays_r0004/socom2_game_r0004.elf` (the PINE dump) **and** the served
  decrypt `game/r0004/served/socom2_game_served.elf`. No word differs over 0x586c00-0x587000, 0x558080-0x558600,
  0x54fa00-0x54fe00, 0x584d00-0x585100, 0x553b00-0x554200, 0x5ad600-0x5ad700, 0x5b5a00-0x5b5f80, 0x5b6b80-0x5b6c80 and
  the data 0x409cc0-0x409ce0. None of those ranges holds the dump's contaminated words (0x1e70cc, 0x2cc670/674). The
  r0001 counterparts were read in `game/disc/socom2_game.elf` and are cited as `FUN_<addr>` / `D:L<line>` of
  `game/analysis/socom2_game.elf.decomp.c`. No decompiled or disassembled text is pasted. Each site counts as a reading
  only once a reviewer who did not write it has re-read it (R4B.R4). The first review re-read item 11's site
  (r4 0x554090-0x554108 in both images; r0001 0x54f260-0x54f2c0, D:L417095-417108) and agreed with §2.6's reading.
  Part D (items 7, 9, 15) was read the same way, at 2026-11-09T04:35Z: no word differs between the two r4 images over
  0x554700-0x554f00, 0x5b2000-0x5b2400, 0x5b5200-0x5b5400 and 0x5b7200-0x5b7900; its r0001 sites were disassembled in
  `game/disc/socom2_game.elf` beside the decomp (0x5ac4a0-0x5ac5f0, 0x5af590-0x5af610). Its twins: r4 0x5b1e80 =
  `FUN_005ac1f0` (the call r4 0x5b5310 stands where r0001 0x5af5dc calls it), 0x54c600 = `FUN_00547aa0`, 0x54c5f0 =
  `FUN_00547a90` and 0x2b4f90 = `FUN_002b3580` (each aligned here against r0001 0x5ac5c0-0x5ac5e0); and, through the
  deep read's call map only, 0x5ad5b0 = `FUN_005a78d0`, 0x584cf0 = `FUN_0057f7d0`, 0x584f20 = `FUN_0057f9c0`, 0x2bbb30 =
  `FUN_002b9f60`, 0x2aaa00 = `FUN_002a9210`, 0x29f9e0 = `FUN_0029e4e0` and 0x5b7f80 = `FUN_005b1c80`.
  The second review of part D (2026-11-09) re-read item 9's whole function; its fold re-read r4 0x5547e0-0x555490 in
  both images (no line of the disassembly differs) beside r0001 0x54f7e0-0x550330, and §2.10 now holds every change
  found there. Review 3 (PASS, high; VERDICTS.md) re-read the folded §2.10, so item 9 is a reading.
- Sources: `C:/Projects/agent-mail/evidence/r0004-investigation/cluster-movement-constants.md`. Its §0 gives the
  actor's +4 shift from `+0x133c` and the dynamics table at r4 0x44f5e0 (r0001 0x44c250). Its §1 table supplies the item
  numbers used below, and `scratch/movement-constants/d2_*.txt` holds the diffs. Also REPORT.md's row G4 and its
  corrections: dot corroborated G4 at the 5.0 -> 3.5 instruction level only, and the gameplay review gave "no verdict
  on all 16 items". Every r4 `jal` below is named by its r0001 twin through the deep read's call map, `fd2.py`
  (`code-diff/bmap.py`). The twins used are r4 0x57d220 = `FUN_00577e40` (is this type on the stack's top), 0x582e60 =
  `FUN_0057dc80` (leave the peek), 0x58a240 = `FUN_00584c10`, 0x58fd20 = `FUN_0058a720`, 0x5ad660 = `FUN_005a7980`,
  0x5bb370 = `FUN_005b4f30`, 0x5b52b0 = `FUN_005af590` and 0x5b69e0 = `FUN_005b0bb0`.
- **Where this note corrects the deep read** (the cluster note's wording, not its addresses):
  - item 4 is a per-frame rule, not a stance press's handling (§2.2);
  - item 8's refusal is wider than a weapon swap (§2.4);
  - item 11's posture 8 is the death landing's posture, not "carried" (§2.6);
  - item 16's `*(+0x2e8)+4` is the skeleton root's height over the feet, not a ground record (§2.8).

## 0. The answers

| # | r0004 (reading) | the port | this task | level |
|---|---|---|---|---|
| 3 | `FUN_005817d0`'s twin gains a default case: a state not 4/0/2 calls the actor's vtable +0x90 with 0, then takes the "from stand" case | r0001: a crouch press while peeking ends the peek, no transition (`PEEK_STANCE_ENDS_PEEK_READING`) | **nothing to port** (§2.1, 2026-12-22) | reading, pending review |
| 4 | where `FUN_00552ec0`'s outer gate refuses, the obstacle slot is cleared, and a SEAL in a prone peek is made to leave it (water over 2 deep; or when the controller's vtable +0x34 answers non-zero -- "a non-local controller" is an inference, not a reading: +0x34 is not read, §2.2) | r0001's: returns 0 | **not ported** (§2.2) | reading |
| 5 | `FUN_0054aa30`: a prone peek counts as prone; `FUN_0058a720`'s 3 is mapped to 2 under it (the prone size class) | the peek holds the mover: no segment pass runs during a peek | **not ported** (§2.3): no path | reading |
| 6 | the climb-contact store keeps no SEAL (research 385 §3) | the grid holds no body, so no SEAL is climbed | **not ported**: no change made, the pin backed out (§2.7) | reading |
| 8 | the two class-2 (ladder) climb starts refuse while `FUN_005a7980(actor, 1)` answers, and while type 0x2c is on top | a move holds the mover (the 0x2c half's outcome); `FUN_005a7980` not asked | **not ported** (§2.4) | reading |
| 10 | the slide's floor search: a walkable floor hit above the probe's bottom clears the slide speed | the port's slide had no forward search (its move snaps) | **ported** 2026-12-14 (§16; `slideFloorSearch`) | reading, pending review |
| 11 | the slide exit plays no landing in states 8, 9, 10 (r0001: 9, 10), nor with posture 8 on top; the slide speed is handed over in `$f12` (both builds) | a dead SEAL's exit plays `Land forward` again; the speed is handed over already | **not ported**: the draft backed out (§2.6); re-read 2026-12-14, still not built (§16.4) | reading |
| 16 | the knock-down landing completes when the skeleton root's height is at most `min(20, 4 / n_y)` (20 when `n_y <= 0`), two copies | the port's knock lands on the floor's contact, with neither build's root gate | **not ported**: the pin backed out (§2.8) | reading |
| 1, 2, 12, 13, 14 | the contact model (ledge probe 5.0 -> 3.5, stand-off 13 -> 12, anti-perch, steep-only contacts, resolve skips) | -- | **held by the owner** for a capture (OWNER-WORDS 2026-11-09): not touched | -- |
| 7 | the host's climbable-object handler (`FUN_005b1350`'s twin) gains a release request (type 4) and clears an occupant that no longer stands for a live actor before it grants; the client (`FUN_005b1570`'s twin) re-asks the two ladder starts when the grant arrives and sends the release when they refuse | the port has no climbable-object occupancy at all: each mover mounts a ladder on its own commands (`Traversal.touchLadder`), with no ask, no grant and no holder | **not ported** (§2.9): nothing to attach it to | reading |
| 9 | the online push-apart between SEALs (`FUN_0054f7e0`'s twin) skips a climbing SEAL unless "Step up" is on top, skips type 0x23 on top, and when the state `+0x174` is 2 (prone) or type 0x13 or 0x19 is on top, is pushed only by a prone or state-8 body, keeps a push only against the velocity `+0xf44` (the velocity zeroed, the depth capped at 1) and drops one along it, and floors the second site's velocity dot at -1 with the velocity zeroed; unflagged, the first site's depth is capped at 6 (new at that site); both cases remove the push's component from `+0x1354` at the first site (r0001: the second site only) | the port has no push-apart between SEALs in either build's form: its bodies pass through each other (LATER 711) | **not ported** (§2.10): the push-apart itself is not built | reading |
| 15 (landing) | `FUN_005af590`'s twin lands when its timer is out **or** in a network game | the port's mover lands every time; nothing reads the timer | **already r0004's** online, no change (§6.1) | reading |
| 15 (AI) | `FUN_005ac1f0`'s twin: in a network game an AI controller (vtable +0x30) returns class 0 after the sound: no damage, and the landing's clip is class 0's | the port's hostages take no fall damage (they never reach `fallDamage`); since R4P-104 their landing clip is class 0's (`Walker.onlineAi`); the port's CPU seats (an adaptation, `MATCH_BOT_FALL_ADAPTATION`) take fall damage as players | **ported by R4P-104** (2026-11-24, the clip half; §2.11) | reading, pending review |
| 15 (credit) | `FUN_005ac1f0`'s twin: a fall death's killer online is the faller (`actor+4`); offline still the local player | the room counts a fall death the faller's own: `kill(p, null, ...)`, the faller's -2 and a suicide | **already r0004's**, no change (§6.2) | reading |

## 1. What changed

Nothing in the game. The branch holds this note, PROCESS's research range, and the HANDOFF claim and its release
(parts A+B+C). Part D changed this note only: it touched no hot file, so it took no HANDOFF claim. r0001's readings
stand as filed (`PEEK_STANCE_ENDS_PEEK_READING`, research 86, research 217 §3.1, research 201 §27.3).
Nothing is replaced, so R4B.R6 asks for no re-filing.

## 2. Not ported -- each gap and what would close it

### 2.1 Item 3: a crouch press while peeking

r4 0x586da8-0x586dd4 in the twin of `FUN_005817d0` (r0001 D:L442479-442524, cases 4, 0 and 2 only): a state not 4, 0 or
2 calls the actor's vtable +0x90 with 0 (0x586dc0-0x586dcc), sets the argument to 0 (0x586dd0) and falls into the
"from stand" case (0x586de4 -> 0x586e38: clip 0x12, then 2 or 0x14 by speed with vtable +0x90 again, or 0x11). The
reading of the new case itself is unambiguous. It is not ported because:
1. **The path that hands `FUN_005817d0` the peek's state 3 is not established.** The crouch press (`FUN_00594cf0`,
   D:L453351-453425) writes the request `+0x374` only; the per-frame applier `FUN_00552d60` (D:L418867-418912, called
   D:L418606-418611) asks `FUN_00552ec0(actor, +0x374)` first, whose crouch branch (D:L418952-418994) returns 1 only
   from state 0, or from 2 under its own tests, and returns 0 from state 3 (r4's twin keeps that: its additions in
   that branch, 0x5583a4-0x5583d8, are for states 0 and 2 online). `FUN_00581990` has six other callers (D:L438418,
   D:L442473, D:L442708, D:L442765, D:L442875, D:L443491, D:L443870); which one a crouch press mid-peek reaches is not
   read. This also bears on the r0001 reading the port holds: research 217 §3.1 has the crouch press reach
   `FUN_005817d0` with state 3; this read could not find that path through `FUN_00552ec0` (a finding for its reviewer,
   not a change: `PEEK_STANCE_ENDS_PEEK_READING` stays as filed; the doubt is filed beside that name in research 101's
   ledger row, DOCS-A1 2026-11-10).
0. *(2026-12-22, two readers, source only; reading, pending review; this settles points 1, 2 and 4.)* **No crouch press
   reaches the default case.** The applier's gate answers yes to a crouch only from 0 or 2 (D4:L457695-457769). In a prone
   peek it ends the peek first only in deep water or for a remote player (D4:L457638-457662), and the pops then put the
   state back to the prone base's 2 (D4:L142874) before Crouch reads it; otherwise it refuses and the peek stays. The prone ticks run in state 2 only. The one caller found that can pass another state is the
   offline PICKUP BODY (D4:L478950-478954), which the port does not have (LATER 494): whoever builds it uses r0004's
   step. vtable +0x90 is BodySetState, a write of `+0x174`.
2. *(Superseded by point 0: BodySetState writes `+0x174`; r0001's `FUN_0058a6b0` tells the controller, then stores.)*
   ~~**vtable +0x90's effect is not read.**~~ `FUN_00581ed0` calls it with the asked stance and then still branches on the
   old `+0x174` (D:L442696-442697), so it is not a plain write of `+0x174`; the cluster's "set stance 0" is an
   inference.
3. **The default catches every state but 0, 1, 2 and 4** (the press's caller already excludes 1, D:L442560): not the
   peek alone.
4. In a crouched peek it would play a stand-to-crouch transition from a crouched body (clip 0x12 first); whether that
   is what the original shows is unmeasured.
5. (W14 B1 2026-11-28; reading) The posture word is 6 through a dive, so if any caller runs the crouch handler mid-dive, r0004 would play stand-to-crouch where r0001 played nothing. Callers NOT checked.
Closes it: the r0004 call chain from the crouch press to `FUN_005817d0` with state 3 traced (r4 twins of `FUN_00594cf0`,
`FUN_00552d60`, `FUN_00581990`), vtable +0x90 named, and a PCSX2 `--build r0004` capture of a crouch press mid-peek,
standing and crouched (`+0x174`, `+0x375`, the top type `+0x534` per frame). R4B.R6: nothing replaced, so
`PEEK_STANCE_ENDS_PEEK_READING` (research 86, research 217 §3.1) stays r0001's, filed.

### 2.2 Item 4: the prone peek where the stance applier's gate refuses

r4 0x5580c0-0x558184 in the twin of `FUN_00552ec0` (r0001 D:L418914-418930: where the outer gate -- the top entry's flag
0x40 or `FUN_00588080` -- refuses, return 0). r0004 there: clears the obstacle slot (`FUN_005b0bb0(actor, 0)`'s twin,
0x5580c4), and when `+0x174` is 3 and the top is "Prone peek left" or "right" (anim ids at r4 0x409cd0/0x409cd8, r0001
`DAT_003deb00/08`): if the controller's vtable +0x34 answers 0 and `FUN_00584c10` answers 0 -- the SEAL in water over 2
deep (`FUN_00584c10` D:L444022-444031: the in-water bit `+0x105e` bit 7 and `+0xf88 > 2`) -- it writes the request
`+0x374 = 1`, leaves the peek (`FUN_0057dc80`'s twin) and returns 1, so `FUN_00552d60` then applies a crouch; if vtable
+0x34 answers non-zero it leaves the peek unless `+0x374` is 2, and returns 1. `FUN_00552d60` runs every frame
(D:L418606- 418611, unless the top's posture is 8), so this is **not a stance press's handling** (the cluster's reading)
but a per-frame rule. Not ported: vtable +0x34's meaning (it also gates `FUN_0057f7d0`, D:L441506-441509) is not read -- §0 row 4's and §6.2's
"non-local controller" for it is an inference from where it gates (here, and the queued blast ray's online return in
`FUN_005ac070`, D:L464826-464834), not a reading;
whether a prone peek's top fails the outer gate is not read (its type's flag 0x40, `FUN_00588080`); the obstacle-slot
clear runs on every frame the gate refuses, in every state -- a contact-model effect beside the owner's held items 13
and 14; and the port's peek has no water-forced stance. Closes it: vtable +0x34 named; the prone peek types' flags read
off motion.rdr; a PCSX2 `--build r0004` prone peek held as the water rises past 2 (or a remote SEAL's prone peek, if +0x34 is what the
inference takes it for),
`+0x174`, `+0x374`, `+0x1120` per frame.

### 2.3 Item 5: the prone peek's size class

r4 0x54fc4c-0x54fc7c in the twin of `FUN_0054aa30` (r0001 D:L415100-415133): the "prone" flag (r0001 `bVar5`: ... or
state 2, D:L415108-415109) is also set when "Prone peek left" or "right" is on top, and 0x54fd48-0x54fd6c maps
`FUN_0058a720(actor, 1)`'s answer 3 to 2 under it, so the class is the prone (8.0, 6.0) (r0001's answer 3 fell to the
default 3.5 / 19.1, D:L415116-415118). The same flag also skips the block at 0x54fc90-0x54fd1c and sets the prone turn's
flag when `+0x48` is not 0 (0x54fd20-0x54fd40). Not ported: **no path** -- the port's peek owns the walker's tick
(`Traversal.owns`: the peek held), so no segment pass runs during a peek in which the size class could act; and the rest
of r4's `FUN_0054aa30` (+89/-19 instructions) is unread in full (the cluster's §2; B2-9, 2026-11-28: the r0004 export
has no body for 0x0054f700, D4:L454785-454786, and the atlas's machine-code read finds four changes, all in segment-pass
branches the port does not build: LATER 622). Closes it: the twin read whole, a
segment pass during a held peek built (its own task), and a capture of a prone peek beside a wall on r0004.

### 2.4 Item 8: the ladder starts' refusals

r4 0x584d50-0x584db8 and 0x584f80-0x584fe8, the twins of `FUN_0057f7d0` (D:L441495-441530) and `FUN_0057f9c0`
(D:L441576-441607) -- the class-2 (ladder, appflags `>> 4 == 2`) starts `FUN_005b2620` asks by the climb's height
(D:L468440, D:L468447; the cluster's "climb starts" are these ladder starts): each adds a refusal while
`FUN_005a7980(actor, 1)` answers (0x584d50-0x584d68; 0x584f80-0x584f98) and while type 0x2c is on top
(0x584da0-0x584db8; 0x584fd0-0x584fe8). 0x2c is the ladder's own clip (`FUN_0057f880` pushes 0x2d then 0x2c in state 5,
D:L441545-441548), so that half refuses a ladder start during a ladder climb; the port reaches its ladder touch
(`Traversal.touchLadder`) only when no move holds the mover (`step`'s switch returns first), so the port seems to have
that outcome already (source inspection only; not pinned, not reviewed). The other half was not ported before LATER 1787; since it the port carries part of it (the addendum below; the parity ledger's row 32 PARTIAL; the terms still uncarried are LATER 1860):
`FUN_005a7980(actor, 1)` (D:L462471-462508) answers for `+0x5e1` bit 4, for types 0x35, 0x36, 0x37 and four named types
on top (`DAT_003df0e0`, `0e8`, `108` "Stand -> Turret", `110`), and for three upper-body types in the slot `+0x1e4` --
wider than "a weapon swap" (the cluster's label). The page's `Traversal` answered none of it before LATER 1787 (now the swap and the lock, through `climbOffered`); the room holds some of its
terms (match `room.ts`'s swap and launcher gates), so a port needs one answer shared by page and room, and it touches
the ladder start R4B-14's reservation changes. Closes it: `FUN_005a7980`'s terms mapped onto the port's actions (each
type named off motion.rdr), the answer built once for page and room, and a PCSX2 `--build r0004` ladder pushed into
mid-swap. **LATER 1787 (2026-11-29; reading, pending review; atlas-waves' read ATLAS second/ladder-top-mount-READ.md; re-read by the Fable review and the Codex second read):** the offer asks the same predicate -- `FUN_005b3ce0` -> `FUN_005b4340(actor, 2)` (D:L469160) -> `FUN_005a7980(actor, 1)` (D:L469412); r0004 `FUN_005b9ff0` -> `FUN_005ba680` -> `FUN_005ad660` (D4:L510791) -- so a mount at the head (the press on an offered CLIMB) is refused with it, on the terms the port carries of it (`climbOffered`: `Walker.swapping`, `Walker.climbLock`; pinned in viewer `traversal.test.ts` 'LATER 1787'). NOT carried: DAT_003df108 / 110, the slot's DAT_003df0f0 / 0f8, and `+0x5e1` bit 0x10 where no swap clip follows it, so the ledger row is PARTIAL. On ONE command, r0004 takes the Action (`FUN_0059a6e0` D4:L494127-494168) before the item select (D4:L494210-494234), whose flag (`FUN_005cc730` D4:L521058-521077) the kit's pre-tick turns into the swap (`FUN_005c84c0` D4:L518537), so the mount's re-ask (`FUN_00584cf0` D4:L482145) refuses and nothing mounts -- the port agrees (reading, pending a second read; not measured running). The 0x2c half stays unpinned (above). The grant-time re-ask is rows 62 / 64 (L83).
**R4-LADDER head 1 (2026-12-15, lane-action; reading, pending review).** The 0x2c half is now pinned through the room
(`match/test/roomLadderJumpMount.test.ts`): an Action on every command of the foot's mount (0x2c pushed, D:L441545-441548)
and of the step-off (0x2c played backwards) mounts nothing more, the room and the page on the same commands, and once off
the press mounts on the same command on both; asking the ladder's offer before `step`'s running move turns it red. The
swap half is pinned there too, a standing swap (`swapStand`, the offer's `Walker.swapping`) and a moving one (the overlay
`seal_mv_rifle2pistol`, r4 0x409e38 `Moving rifle -> Pistol` in 0x5ad660's slot test, D4:L503558-503561; refused by both
`Walker.swapping` and the second channel's term, `climbOffered`'s last line, D:L462681). The other terms LATER 1860 names:
`Stand -> Turret` / `Pistol stand -> Turret` (r4 0x40a2d8 / 0x40a2e0, D4:L503556-503557) -- a body in them is mounted or
releasing, whose commands carry no Action (room `onTurret`, the release's span; the page's `climbLocked`'s `mountPose`);
the slot's `moving_rifle_to_launcher` / `moving_pistol_to_launcher` (r4 0x40a2c0 / 0x40a2c8, D4:L503560-503561) -- the
stick's moving lower, `climbLock`'s `movingLowerUntil` (room) and `launcherMovingUntil` (page); and `+0x5e1` bit 0x10, set by
the item select (D4:L521061-521077) and by PickupItem r4 0x5a4b70 (D4:L499311) and cleared at the end of every kit
pre-tick (r4 0x5c84c0, D4:L518550): it lives within one frame, after the body's PreTick has taken the frame's Action
(D4:L494127-494168, before the select at D4:L494210-494234), so it meets a mount only at the DELAYED grant's re-ask in
TickLadderRequest (r4 0x5b76d0 D4:L509028-509029, called from the body's pre-tick at D4:L457236, after the controller's
PreTick at D4:L457228) -- R4-LADDER head 2's, with the wait it needs.

### 2.5 Item 10: the slide stops on a walkable floor ahead

r4 0x553fb0-0x553fe8, after the slide's floor search in the twin of `FUN_0054edf0` (r0001 D:L417164-417194: the search
from the feet along the frame's displacement times k, k from 1.0 by 0.1 under 10, `FUN_005b4f30` each step; r4 the loop
0x553e60-0x553f1c): with a hit (`$s4`), the floor's y `$f23` (the hit's +4 plus the per-type +0x38, 0x553f54-0x553f68,
as r0001 D:L417186) above the value at `($s2)` (the probe's bottom y, written at 0x553ebc-0x553ed4), and the hit's +0x14
over 0 and over the dynamics table's cos(max_slope) (r4 0x44f5f8): the slide speed `+0x1344` is set to 0. Not ported:
the port's slide has **no forward floor search** (`slideOrMove` moves and snaps, standing in for `FUN_005b4f30`,
research 201 §27.3), so there is no hit to test; the hit record's +4 and +0x14 are read as the floor's y and normal y by
inference (`FUN_005b4f30` not read); and the effect is not small -- the speed cleared on the frame the search meets a
walkable floor leaves the next frame's exit (§2.6) at speed 0, so the exit landing steepSlide.test.ts pins ("leaving
onto gentler ground faster than land_fall_rate is a landing") would mostly not play from a slide onto walkable ground.
Closes it: `FUN_005b4f30`'s record read; the search built into the port's slide (its own task, with the exit's tests); a
PCSX2 `--build r0004` slide onto flat ground, `+0x1344` per frame and whether `Jump land` plays.
*Built 2026-12-14 (§16)*: the search is in the port's slide (`slideFloorSearch`), the record's +0x14 is read as the slot's
normal (research 23 s1.3), and the exit's tests are re-pinned; the capture is still owed (§16.5).

### 2.6 Item 11: the slide exit's landing skips (state 8 and posture 8)

**The reading.** The slide exit sits in the twin of `FUN_0054edf0`, at r4 0x5540a8-0x5540fc (r0001 0x54f278-0x54f2b4,
D:L417102-417105). The exit runs when the floor no longer slides (r4 `FUN_0054f330`'s twin answers 0) and the slide
speed `+0x1344` is over the dynamics table's +0xc. The speed's r0001 offset is `+0x1340` (the +4 shift); the threshold
is r4 0x44f5ec, r0001 `DAT_0044c25c`, which is the port's `land_fall_rate`. There:

- r0001 calls `FUN_005af590` unless `state - 9 < 2` unsigned, that is unless the state is 9 or 10 (0x54f294-0x54f29c).
- r0004 skips the call when `state - 8 < 3`, that is in states 8, 9 and 10 (0x5540c4-0x5540cc). It also skips it when
  the top entry's posture byte `+0x2b` is 8 (0x5540d4-0x5540e4).
- Either way the speed is cleared (0x5540fc; r0001 0x54f2b4).
- Posture 8 is the death landing's: `FUN_005af590` pushes `Land forward` with posture 8 and then sets state 8,
  D:L466690-466699. The cluster's "carried" label does not fit.
- **The speed handed over** (the cluster's "passes the speed") is not an r0004 change. r0004 loads the slide speed into
  `$f12` before the call (0x5540ec). r0001 loads it into `$f12` for the compare (0x54f27c) and writes nothing to `$f12`
  before the call (0x54f2a4). So both builds hand `FUN_005af590` the slide speed, and the port's `land` already passes
  it (`slideExit`).

**The draft, backed out.** The draft made `Walker.slideOrMove` (viewer `mover.ts`) skip `land` when the walker is dead
(`Walker.dead`). Its viewer test showed a dead body sliding off a steep face playing no `Land forward`, with an alive
control. The first review re-read the site in both r0004 images and found the reading holds. It kept the change out of
this task for the owner's bar:

1. **That the port's `dead` is r0004's state 8 and nothing else is not established.** `FUN_005af590`'s state-8 branch
   (D:L466696) suggests it, but nobody has traced which other paths set state 8, or whether a SEAL the port does not
   mark dead (the offline fall death that gets up, `DEATH_LANDING_GETUP_PLACEHOLDER`; a knock) can be in state 8.
2. **The effect on the room, replays and bots is not shown.** Page and room run the one `Walker`. A dead body's slide is
   folded into replays (`REPLAY_CORPSE_LANDING_READING`, research 276 §5) and seen by bots. No test showed the change
   leaves those paths unchanged.
3. The posture-8 half has no path at all: the port's actions carry no posture byte, and which of its actions (an
   offline `landDeath`, a blast's falls) stand for posture 8 is not mapped one to one.

**What would close it:**
- r0004's state-8 writers traced and mapped onto the port's `dead`;
- the posture-8 types listed off motion.rdr and mapped onto the port's actions;
- the change run through the room's and the replay fold's tests with a dead body on a steep face;
- best of all, a PCSX2 `--build r0004` capture of a SEAL killed on a steep face, showing whether `Land forward` plays
  twice.
*Re-read 2026-12-14 (§16.4)*: the reading stands; one more obstacle to the posture-8 half is found (its pushers), and
item 10's build narrows what the gap leaves.

### 2.7 Item 6: no climb onto a SEAL

**The reading.** r4 0x5b6bc4-0x5b6bd4 is the twin of `FUN_005b0d30` (D:L467394-467420; research 385 §3 read it at the
same site, and it was served-checked here over 0x5b6b80-0x5b6c80). It casts the hit's node to `CSealEx` and stores no
contact for a SEAL. The climb planner reads that contact, so r0004 plans no climb on a SEAL, where r0001 stored any hit.

**The port.** Its collision grid holds the map's polygons alone (research 217 §7.1), so a body is never a contact. That
matches r0004's outcome with no change; the bodies passing through each other is the port's own (LATER 711).

**Why it is not filed as already r0004's.** A room test was drafted to pin the outcome: a SEAL standing, then prone, in
the walk's path with the action button pressed on every command, with roomClimb.test.ts's 12-high crate as the control.
It was never run, because the host's one test slot stayed held, and it was backed out at the fold. The first review
also did not re-read the r4 site.

**What would close it:** a reviewer's re-read of r4 0x5b6bc4-0x5b6bd4 against `FUN_005b0d30`, and the pin committed
and run green.

### 2.8 Item 16: the knocked-down landing's gate on a slope

**The reading.** r4 0x5b5ac8-0x5b5b24 and its copy 0x5b5ec8-0x5b5f24 are the twins of r0001 `FUN_005af930` (D:L466839
and D:L466932).

- r0001 completes the knock landing when `*(actor+0x2e8)+4 <= 4.0`. `actor+0x2e8` is the skeleton root node, and `+4`
  is its height over the feet (mover.ts's `actor+0x2e8 -> +0x04`; the cluster called it a ground record).
- r0004 compares that height with `4 / n_y`, capped at 20 (0x5b5b04-0x5b5b1c), and uses 20 when `n_y <= 0` (0x5b5afc).
  `n_y` is the slide normal's y at r4 `+0x134c` (r0001 `+0x1348`, the +4 shift; the slide's own `1 - n_y` reads the same
  field at r4 0x553de4).
- So on a slope the gate opens with the root higher.

**The port.** Its knock (`Walker.knock`) is airborne and lands on the floor's contact (`land`: `Fall forward` ->
`landDeath`, `Fall backwards` -> `landBackwards`). It has neither build's root-height gate, flat or sloped. Its
landing's timing is therefore not r0004's on either kind of ground, and calling its slope outcome "r0004's" would
overstate it. The drafted pin (a knock onto a 40-degree slope lands `landDeath`) was never run and was backed out at the
fold. The first review did not re-read either site.

**What would close it:**
- the gate itself built: the skeleton root's height over the feet in the port's knock, and both builds' compare;
- its own task, with a reviewer's re-read of the two sites;
- a PCSX2 `--build r0004` knock onto a slope, with the root height and the landing's frame per frame.
- **r0004's form, for whoever builds it** (W1 item 3 of ATLAS's r0004 triage, 2026-11-28; reading, pending review;
  agent-mail pilot/W1-TRIAGE-RESULTS.md): the gate is `min(20, 4 / n_y)` at both copies (D:L466839 against
  D4:L508034-508045; D:L466932 against D4:L508139-508150), so the builder transcribes r0004's form, not r0001's 4.0.
- **Reading (reviewed at r0004, W5 B8 2026-11-28):** at both r0004 copies the landing completes when `*(+0x2e8)+4 <= min(20, 4/n_y)`, with 20 when `n_y <= 0` (`n_y` = `+0x134c`) (D4:L508035-508046, D4:L508139-508150; identical words 0x5b5ac8-0x5b5b24 and 0x5b5ec8-0x5b5f24). r0001 has a fixed 4.0. NOT BUILT. Proven only on flat ground and indirectly; the slope division is unmeasured.

### 2.9 Item 7: the climbable object's holder freed, and the release request

**The reading.** The host's handler is r4 0x5b7200-0x5b763c, the twin of `FUN_005b1350` (D:L467638-467688). Its object
is looked up by id (`FUN_002a9210`'s twin over the table at r4 0x4446f4); the object's `+0x1c` is a count and its
`+0x20` the holder's id; the actor's `+0x1062` names the object it holds.

- r0001 has one path: when the actor already names this object in `+0x1062` (D:L467655), or names none (the float
  compare with `DAT_003f3438`, D:L467660) and the object's count is under 1 -- with the AI controller's extra test
  (vtable +0x30, then +0x38's `+0x3f4 == 7` and `+0x448 & 7`) -- and the holder is empty (`DAT_003effb0`, D:L467681), it
  takes the holder and grants (`FUN_002b9e50`, D:L467683).
- r0004 adds a request type 4 first (r4 0x5b723c-0x5b7334): when the object resolves and its holder is this actor's id
  (0x5b7258-0x5b7260): when `+0x1062` already holds the empty value (the float at r4 0x41eb18, the compare at
  0x5b729c-0x5b72a8) the next two steps are skipped; otherwise the object `+0x1062` names is looked up again
  (0x5b72b8) and, when found, that object's count is lowered by 1 (0x5b72c8-0x5b72d0) -- no ownership test -- and
  `+0x1062` is set to the empty value (0x5b72d8-0x5b7320); either way the holder is set empty
  (r4 0x41b360, 0x5b7328-0x5b7334). Nothing is granted on that request.
- r0004 also clears a stale holder before its grant (r4 0x5b7450-0x5b74c4), under the same eligibility r0001's grant
  asks (0x5b7340-0x5b744c): a holder that is not empty is looked up (`FUN_0029e4e0`'s twin over r4 0x442ce8) and kept
  only when it is this actor, or when its `+0xf7a` is 1; anything else -- a holder found with `+0x10` not 2, or one not
  found at all -- is cleared, and r0001's grant follows unchanged (0x5b74c8-0x5b7618). The cluster's wording ("flagged
  gone (`+0xf7a`)") reads the byte the other way: a holder is **kept** while its `+0xf7a` is 1. With a holder that is
  not found, r4 0x5b74a8 reads `+0xf7a` off a null base; what that read gives on the console is not read.
- The client's side is r4 0x5b76d0-0x5b79e8, the twin of `FUN_005b1570` (D:L467709-467775). Where r0001's grant mounts
  the ladder at once (`FUN_005b1c80`, D:L467724), r4 first asks the two ladder starts again (`FUN_0057f7d0`'s twin at
  0x5b789c, `FUN_0057f9c0`'s at 0x5b78bc, chosen by the request's byte 9) and mounts (`FUN_005b1c80`'s twin, 0x5b78ec)
  only when the start answers; else it falls to 0x5b7900, which drops the actor's own hold (count down, `+0x1062`
  emptied) and calls `FUN_002b9f60`'s twin (0x5b79c0). A send of type 4 is r4 0x5b785c (`FUN_002b9f60`'s twin with
  `$a1 = 4`).

**The port.** It has no climbable-object holder at all. Each mover mounts a ladder on its own commands
(`Traversal.touchLadder`, viewer `traversal.ts`: the contact, the facing and the stick, then `mountBottom` /
`mountTop`); the room runs the same `Traversal` per player and asks nothing of a holder; there is no request, no grant
and no protocol message for one. The hostages' entry says so too (`Traversal.tickAi`: "Ladders require
mode7/reservation and are not started by this normal-mode entry"). Two SEALs can take one ladder at once in the port --
the r0001 grant's refusal is the gap, before r0004's freeing has anything to free.

**Not ported.** No base: r0004's change is a refinement of r0001's ask-and-grant, which the port has not built. Building
it means a holder per climbable object in the room, an ask before every ladder mount on the page and in the room (the
mount waits for the grant), the release, and the protocol to carry them -- a change to the room's authority, the page's
prediction, replays (a mount's timing) and the hostages' entry, far wider than this item. **What would close it:** a
task building r0001's holder first (`FUN_005b1350`, `FUN_005b14e0` D:L467690-467707, `FUN_005b1570`, the request's
sender and its bytes, the `+0x1330` / `+0x132c` fields) with the room's protocol additive; then r0004's type 4 and the
stale-holder clear on it, with `+0xf7a` and the null-base read settled (`+0xf7a` named; a PCSX2 `--build r0004` game: a
SEAL killed on a ladder and a second SEAL mounting it, `+0x1062` and the object's `+0x1c` / `+0x20` per frame). R4B-14's
plan row names "the room's ladder reservation" as a file to touch: no such reservation exists in the port (this read).

### 2.10 Item 9: the online push-apart's skips

**The reading.** r4 0x554808-0x5548d0, 0x554b58-0x554bb4, 0x554df8-0x554f0c and 0x5551c8-0x555224, in the twin of `FUN_0054f7e0` (D:L417351-417668, which
r0001 calls only in a network game, `DAT_0045a0c1`, D:L416574-416576). r0001's function pushes this SEAL off the other
SEALs near it (a radius of 6, 7 in state 1, 8 in state 2, x1.75 while `FUN_00286b80(+0x1160)` is over 0.05,
D:L417441-417453), the push laid on the body's velocity `+0xf44` (D:L417572); its climbing gate returns 0 in state 5,
posture 5 or with type 0x2e on top unless 0x2e's flag 0x20 test lets it through (D:L417426-417437).

- r0004 replaces that gate (0x554838-0x554884): when climbing (`FUN_005a78d0`'s twin, 0x554838) it returns 0 unless
  "Step up" is on top (r4 0x409e50, r0001 `DAT_003dec80` by the anim-id table's constant offset 0x2b1d0, which also
  maps r4 0x409cd0 / 0x40a2d8 to r0001 0x3deb00 / 0x3df108; research 251 names `DAT_003dec80` "Step up"); it returns 0
  with type 0x23 on top.
- It sets a flag (0x554888-0x5548cc) when the state `+0x174` is 2 (prone; 0x554894 branches straight to the store
  that sets it), **or** type 0x13 is on top, **or** type 0x19 is on top. The push is the horizontal direction to the
  other SEAL (its y zeroed at 0x554da4, normalised at 0x554ddc-0x554df0), scaled by the depth `$f20` (0x554d70).
  - Without the flag (0x554e68-0x554e88) the depth is capped at 6. That cap is **r0004's addition at this site**:
    r0001's first site goes from the depth (`sub.s` at 0x54fd68) through the normalise (0x54fdcc-0x54fdf0) to the
    scale and add (0x54fdf8-0x54fe28) with no compare against 6 between them (review of part D's fold, P2;
    `d2_0054f7e0.txt` marks 0x554e68 as added). An r0001-against-r0004 test pins no cap on r0001's side here.
  - Under the flag (0x554df8-0x554e64) the push direction is dotted with the velocity `$s3 = actor+0xf44` (set at
    0x5547d8; its x and z words, 0x554e04-0x554e1c). When the dot is below 0 -- the push runs against the velocity --
    the velocity is zeroed (0x554e38-0x554e48) and the depth capped at 1, and the push is then added to the velocity
    (0x554f10-0x554f3c). When the dot is 0 or more, the depth is set to 0 (0x554e64, the branch's delay slot) and
    0x554e98 skips the push altogether.
  - An earlier draft of this note (and the cluster's wording) had this the other way round: the flag excluding prone,
    the push compared with the body's facing, and the opposing push zeroed. The bytes above are the reading
    (review of part D, 2026-11-09).
- The flag is read at two more places, and the first site gains a third change (second review of part D, P2; each
  re-read in both images):
  - **Which bodies push a flagged SEAL** (0x554ba8-0x554bb4). For each other body the function first sets `$a0` to 1
    when that body's state `+0x174` is 2 or 8 (0x554b58-0x554b74, the same test as r0001 0x54fb68-0x54fb84). When the
    flag is set and `$a0` is 0, r0004 skips that body (to 0x5553f0). r0001 has no flag and no such skip: at 0x54fbb8
    `$a0` only picks the radius. A prone SEAL, or one under type 0x13 or 0x19, is therefore pushed only by a prone or
    state-8 body.
  - **The second push site** (0x5551c8-0x555224). When the velocity's dot with that site's direction is below 0
    (0x5551c8) and the byte `sp+0x120` is clear (r0001's `sp+0x110`, read at 0x5500bc, with its call and return; r4
    0x5551d4-0x5551ec), r0004 adds a flagged branch: under the flag the velocity's three words are zeroed
    (0x555208-0x555218) and the dot `$f12` is floored at -1 (0x5551fc-0x555224) before the scale. r0001's second site
    goes from that byte's test straight to the scale (0x5500d8).
  - **The first site removes the push's component from `+0x1354`** (0x554ea8-0x554f0c; r0001 `+0x1350`, §0's +4
    shift): after the depth test at 0x554e98, the push direction is dotted with `+0x1354..+0x135c`, and when the dot
    is below 0 the direction is scaled (`0x326520`) and taken off that vector (`0x3265a0`). r0001 does this at its
    second site only (0x550110-0x550158); its first site has no such step. This runs flagged or not.

**The port.** It has no push-apart between SEALs. The walker's `pushOut` (viewer `mover.ts`) pushes a body out of walls
only; the movers' grid holds the map's polygons alone, so one SEAL passes through another (LATER 711; research 385 §3).
Nothing in the room or the page runs `FUN_0054f7e0`'s push in either build's form (`git grep` for the function, for a
body-vs-body push or separation, 2026-11-09: none).

**Not ported, not moot.** In the port a climbing SEAL, or one under type 0x23, is never shoved -- r0004's outcome in
those two cases -- but only because no SEAL is ever shoved; and a prone SEAL, or one under type 0x13 or 0x19, is shoved
in r0004 by a push against its velocity, which the port never does. The push both builds make online is missing, and
r0004's skips and its flagged case have nothing to attach to. Filing the item as already r0004's would hide that gap.
**What would close it:** a task building
`FUN_0054f7e0` itself online (the radius, the push and its fraction, `FUN_00550330`'s test D:L417605, the sounds at
D:L417637-417647) on the page and in the room, in r0004's form with all of §2.10's changes (the gate, the flag and its body skip, the flagged velocity cases at both
sites, the first site's 6 cap and its `+0x1354` removal); types 0x13, 0x19 and 0x23 named off
motion.rdr; a PCSX2 `--build r0004` online pair: one SEAL climbing, one prone, one getting up, each walked into by the
other, with `+0xf44` per frame.

### 2.11 Item 15's AI half: no fall damage for an AI online

**The reading.** r4 0x5b2168-0x5b21a4 in the twin of `FUN_005ac1f0` (r4 0x5b1e80; r0001 D:L464866-464960). After the
landing's sound (both builds) and r0001's remote-controller return (vtable +0x34, D:L464932; r4 0x5b2138-0x5b2164),
r0004 adds: in a network game (the flag byte r4 0x45d481, r0001 `DAT_0045a0c1`) with an AI controller (vtable +0x30,
`IsAi`: `CSealCtrlAi`'s answers 1, research 193 §12.8), return class 0 (0x5b21a0-0x5b21a4) -- no exertion, no damage
loop, no reaction, no death, and the class `FUN_005af590` chooses its clip by is 0. Online, the original's AI bodies are
the hostages (research 193 §12.8).

**The port.** The hostages' bodies (match `hostageFollow.ts`, one `Walker` each) never reach the room's `fallDamage`
(it runs over the players' landings alone), so a hostage takes no fall damage already (source inspection). But the
shared `Walker.land` classes every landing by `landingClass(speed)` for its clip (`hit` / `hitStomach` / `landDeath`
over `land_hard_fall_rate`), where r0004's class 0 online would leave an AI the `Jump land hard` or no clip. The port's
CPU seats are an adaptation (the original has no online bots, `VOTE_HUMAN_SEATS_ADAPTATION`); they take fall damage as
players do. Whether r0004's AI rule binds them is not settled: the OT.R93 mapping of a CPU seat to `IsAi` (COMBINED-CUT,
`MoverSim.ai`) and `WEAPON_LINE_BOTS_READING` are each ruled for their own rule.

**Ported, the clip half (R4P-104, 2026-11-24; reading, pending review).** seat-kill's r0004 re-read confirmed the rule
keys on nothing but the controller's class (vtable slot +0x30: 1 for `CSealCtrlAi` alone, 0 for `CSealCtrl`,
`CSealCtrlSquirm` and `CRemoteCtrl`) and "online" on nothing but the byte r4 0x45d481: it covers ANY AI-controlled body
on the console that runs it, in a network game. The port's flag stands for "is an escortee": match `hostageFollow.ts`
sets `Walker.onlineAi` on each follower's walker (Extraction's hostages; Escort's VIPs are the same followers) -- an
inference that the original's online AI bodies are exactly those (the `vehicles.rdr` NPCs, research 175 / 193; no other
online AI spawn checked; R4P-104's fold of the non-author second read, "PARTLY") -- and `Walker.land` then picks the living landing's clip over the hard rate by class 0
(`AI_ONLINE_LANDING_CLASS`, viewer `net/damage.ts`): `landHard`, never `hit` / `hitStomach` / `landDeath`; the landing's
`cls`, the sound's, stays the real class (r4 0x5b1ff0-0x5b2134 plays the sounds before the spare). A dead body is still
class 3 (D:L466658-466660). Held by match `test/hostageFall.test.ts`: the clip on the follower's walker, and (since the
second read's fold) the damage half -- a hostage dropped 130 units in a running Extraction room lands alive, its health
unchanged, the room's `fallDamage` running over players alone. **The CPU seats are ruled out** by the owner's
AS-09 note: they keep fall damage, a browser adaptation (`MATCH_BOT_FALL_ADAPTATION`, research 151 §5) -- the spare
never keys on `sim.ai` -- pinned by match `test/roomFall.test.ts` ("a match bot (sim.ai) takes fall damage as a
player"). Still owed: capture Q-104 / IQ-073 (a) (research 151 §6), a hostage or VIP led off a drop over 120 units on
r0004 online: its clip, its health, its sound.

**R4-LADDER head 2 (2026-12-15, lane-ladder-2; reading, pending review; the owner's "yes on new wire field" for the
wire, said in the main controller's seat).** *A protocol-23 change* (its review F2; the main controller's ruling): a page
and a room built on two sides of it part at every ladder (an older page mounts on its press while this room waits for a
take; this page waits for a grant an older room never sends), so it lands only in the same landing step as
`agent/proto23` (PROTOCOL_VERSION 23), with no deploy, test box or preview built from a tree that has one and not the
other; the number said at the hello is what keeps two builds apart (match `roomLadderProtocol.test.ts`). The review's
F1 and F3 are folded: the grant reaches the walk through the shared client on every page (`NetClient`, the Xbox Lite
page's too: viewer `climbGrantClient.test.ts`), and the room's drop paths lay a dropped take and run the countdown over
every dropped or lost command (match `roomLadderDrops.test.ts`). *Named, not built*: a take command lost past the
redundancy cannot be laid -- the room never saw it; the page mounts and the room
waits out the countdown; a cure that repeats the take bit over the mount's commands changes the wire's meaning and waits
for the main controller's word. Built: r0001's ask-and-grant with r0004's countdown, release and stale
clear, the room the host. *The record* (viewer `ladderRequest.ts`; `Traversal` keeps it with the hold `+0x1062`):
ImpactFront's ladder branch (r4 0x5b8920 D4:L509797-509842) writes it at the press -- offline (no console, every mover
but a page's and the room's seats) with the grant at once and the mount on the press, as before; online the record
(kind 1, the ladder, state 1, head or foot, 150, and the port's `seq`, the ask's command) and the ask. TickLadderRequest
(r4 0x5b76d0 D4:L509016-509119) after the step (the body's pre-tick after the controller's, D4:L457228 -> :457236): state
3 re-asks the start and mounts (`step`'s top, where a mount owns the tick) or drops the hold and sends type 4; state 1
counts down once a game frame (`throttleFrameEnds` of the command before: 150 frames, 300 commands) while eligible and
at under 1 clears and sends type 4. The arrival (r4 0x5b6fe0 D4:L508820-508883) rides a command (`Command.climbTake`,
`MoverSim.prepare` -> `Traversal.ladderTake`, before the presses and the tick), so the page, its re-runs and the room
take it on one command. The reset (r4 0x5b7640 D4:L508993-509008) at `Traversal.reset` (a death, a knock) and at the
room's takeover (`releaseLadderRequest`). *The pending refusals*, online while `+0x1334` is 1 or more: the jump
(`Walker.jump`, D4:L481365), the dive to prone (`Traversal.canDive`, D4:L484650), the door (the page's source and the
room's 'door: climb asked', D4:L493577); the bomb drop's (r4 0x599cd0 D4:L493637) stays with research 389 s3
(`BOMB_DROP_LADDER_R0004_READING`). *The host* (match `room.ts` `ladderHost`, `ladderMessage`): each ladder's holder, its
count every seat's hold; GrantLadderRequest (r4 0x5b7200 D4:L508885-508989: type 4, the stale clear, the grant) on the
room's records; a grant to a page's seat told to it alone, `{type:'climbOk', ladder, seq}` (never recorded), a refusal
nothing. *The wire*: `Command.climbTake` is bit 5 of
the command's view byte (`CLIMB_TAKE_BIT` 0x20), which no writer set before it (`viewer/test/climbTakeWire.test.ts`: the
byte's every reader and writer in viewer, match, central and host; a protocol-22 command and a recording's command
record read back with no take); no frame changes, so a recording plays as before. *The holder, the plain rule*: the room
holds it from the grant to the take (the arrival empties it) or the countdown's type 4, and frees it when its seat
cannot take it -- a death (the reset's release; the stale clear's `+0xf7a` made at once), a leave, a respawn or a
round's new mover (`freeLadderHolders`, once a step), a takeover. One SEAL a ladder rests on the host's count at the
grant. *Who counts*: every seat the room runs, a bot's among them (a CPU seat is the host's own body, granted within its
ask, `LADDER_HOST_SELF_GRANT_READING`; so is the solo room's player, the host's SEAL, `offlineRoomSolo`); a hostage
starts no ladder (`Traversal.tickAi`) and holds none. *What ends a page's wait* (proof ii): TickLadderRequest's
time-out (D4:L509087-509098), 150 frames, on the page and the room on the same command; a lost or refused grant, a
reconnect (the room's record reset with the old connection), a respawn (a new mover asks nothing) or a re-run over the
take (the bit rides the command) never mounts without the grant and never waits past it. As the original's guest, a
page mounts a round trip after its press.
*Retired 2026-12-16 (review F4, below): `LADDER_HOLDER_KEPT_READING` and `LADDER_GUEST_COUNT_READING`.* Was, *named,
not built*: `LADDER_HOLDER_KEPT_READING` (note only, §7): r0004 as read keeps a guest who climbed as the
host's holder while it lives (the arrival empties `+0x20` on the asker's console only, D4:L508853; the host frees it by
a type 4 from it, D4:L508899-508914, sent only at the countdown's end or a refused re-ask, D4:L509042, D4:L509097, by the
stale clear when the holder is not alive, D4:L508944-508952, or by the reset on a console whose record asks, D4:L508993-
509008), so the ladder would be refused to all, the climber too (the grant needs `+0x20` empty, D4:L508981); ClimbOK's
delivery (r4 0x2bba20) unread. The rig leg that settles it: r0004, two consoles, one ladder -- A (a guest) climbs and
steps off, then B presses CLIMB at its foot; then A dies and B presses again; log the host's `+0x1c`, `+0x20`, A's
`+0xf7a`, B's `+0x1330` and `+0x1334` per frame, and whether B mounts. `LADDER_GUEST_COUNT_READING` and
`LADDER_HOST_SELF_GRANT_READING` (§7, in `ladderRequest.ts`). The start's re-ask carries the port's terms (no move
holding the mover, `climbOffered`, not prone, not in the air): `FUN_0058eea0`'s and the controller's `+0x34` are unread.
The AI controller's eligibility term (vtable `+0x30` / `+0x38`) is not modelled.
*The functions the sources cite, by their r0004 names* (D4 the r0004 export): `FUN_005b8920` ImpactFront (D4:L509797-509842),
`FUN_005b6fe0` the grant's arrival (D4:L508820-508883), `FUN_005b7200` GrantLadderRequest (D4:L508885-508989),
`FUN_005b7640` the record reset (D4:L508993-509008), `FUN_005b76d0` TickLadderRequest (D4:L509016-509119),
`FUN_005b7f80` the mount it calls (D4:L509045), `FUN_00584cf0` / `FUN_00584f20` the head's and the foot's start tests it
re-asks (D4:L509028-509029), `FUN_005a3270` the hold dropped (D4:L498339-498357), `FUN_002bbb30` the message to the host
(D4:L509042, :509097, :509833-509839), `FUN_002bba20` ClimbOK (D4:L508982-508984), and the pending tests' readers
`FUN_00583490` TryJump (D4:L481365), `FUN_0058a100` CanDiveToProne (D4:L484650), `FUN_00599b40` CanPerformAction
(D4:L493577).
*Tests*: viewer `ladderRequest.test.ts` (the record, the countdown, the take, the re-run; the pending refusals),
`ladderTakePage.test.ts` (the live page), `climbTakeWire.test.ts` (proof i); match `roomLadderRequest.test.ts` (one SEAL
per ladder, the grant, the refusal, the lost grant, the reconnect, proof iii: death, leave, respawn, round); head 1's
ladder pins, central `room.test.ts` M-4 and `hitPoseClimbRewind.test.ts` take the grant a command after the press.

**Head 2's review F4 -- the occupied ladder (2026-12-16, lane-ladder-3; reading, pending review; the main controller's
R2836: no new wire, the room counts from its body history at the batch's `viewTick` with the page's own rule, measured
first).** *The source*: the take's mount (`FUN_005b7f80`) reaches the foot's or the head's mount (`FUN_00584de0`,
`FUN_00584bb0`; the calls D4:L509547, D4:L509576), each of which, online and on the console that runs the body, sends
the mount to every console (`FUN_002bd790`, D4:L482212, D4:L482119; the send D4:L169587, its destination every console,
an 8-byte message naming the body, the ladder and the case). Its type is registered to `FUN_002bd720` at D4:L167788 (in
`FUN_002ba1b0`; the review's untraced link), which, in play (D4:L169545-169562), runs `FUN_0058d710`'s case 5 (the
foot) or 6 (the head) (D4:L486465-486470): the mount on that console's copy of the climber, which counts it on the ladder,
sets its hold and empties the holder (D4:L509617-509624). So every console counts every climber from the mount's frame
plus the message's delivery; the offer refuses at a count of 1 (`FUN_005b9ff0` D4:L510524-510531, r0001 `FUN_005b3ce0`
D:L469166-469172 the same -- the citation at D4:L510555-510557 is the claymore's blend test after it); a guest's ask
made before the message lands is refused by the host, and its own tick clears it once the climber is counted (the
not-eligible branch, D4:L509100-509106) -- no 150-frame wait. The same message reaching the host runs the mount on the
host's copy, which empties the host's holder (D4:L509624): `LADDER_HOLDER_KEPT_READING` is contradicted and the plain
rule built is the original's. ClimbOK (`FUN_002bba20`, D4:L168408-168440) sends to the asker's connection alone for a
body not the host's own (D4:L168430-168432) and runs the arrival in place for the host's own (D4:L168434-168436):
`LADDER_HOST_SELF_GRANT_READING` read. *Built*: the offer's one-SEAL test (viewer `traversal.ts` `offerLadder`); the
body's console counts its own hold plus the other bodies' (`ladderRequest.ts` `ownConsole`'s `others`, `Traversal.
setLadderSight`) for the offer, the ask, the tick and the arrival; a page counts the climbers it draws
(`SEEN_LADDER_HOLD_ADAPTATION`, viewer `ladderSight.ts`: a body whose snapshot traversal clip is a ladder's holds the
ladder nearest its feet, in the snapshot the command's view stands on -- `NetClient.ladderSeen`, the view tick fixed at
its first read and carried by that command's batch; the main page's and the Xbox Lite page's `WalkMode` alike, its own
solo room too); the room's mirror of a page counts the same snapshot of its history (match `room.ts` `seenLadders`:
`Past.seen` at each snapshot tick, each command's batch `viewTick`, the run and the drop paths); a CPU seat (the host's
own body) counts every other seat's hold. *Measured* (match `roomLadderSight.test.ts`; a real room and a real page
client over the test rig's TCP-like line each way, the fixtures' clips): page and room counts compared on every command
of ~650 -- parted on 0 at 50 +- 10, 100 +- 20 and 200 +- 40 ms each way (the ruling's bar: about one snapshot interval);
the page's count follows the room's hold by 134/166/267 ms at the mount and 133/167/267 ms at the drop (one way, the
100 ms interpolation delay, less up to a snapshot interval; the original's guest: the message's delivery alone); an ask
made in that window stands 7 commands at 50 ms, 15 at 200 ms on both sides, then clears; no grant. *Named*: a command
whose own batch was lost takes the view tick of the batch that first carried it; a command the room never got runs the
countdown at the last known view; the fog of war's placeless bodies would hide a climber from a
page and must be read the same way by `seenLadders` when it lands; in the solo room the page's grant is the press's own
(the host's SEAL) while the room's host count is exact, so a press inside the view's lag at a ladder a bot has just taken
mounts on the page and not in the room (the window of the drawn delay; before F4 it was every press at an occupied
ladder). *Tests*: viewer `climbSightClient.test.ts`; match `roomLadderSight.test.ts`, `roomLadderRequest.test.ts` (the
occupied foot re-pinned: no CLIMB, the press asks nothing, the jump taken), `botLadder.test.ts` (a bot at a held ladder).

**Head 2's second review (2026-12-16, lane-ladder-3; reading, pending review; two readers, both confirming F4 at the
source and the measurement).** *Folded*: FB1, a client adopted from the game lobby (`NetClient.rebind`, the usual way
into a match on both pages) now hands the match's walk its sight and takes it from the old walk (viewer
`climbSightClient.test.ts`); FB2, the Xbox Lite page's two door sources (`xboxPrototype/walkingObjectives.ts`,
`walkingWorld.ts`) refuse while a ladder request waits, as the room and the main page do (D4:L493577; viewer
`xboxLadderDoor.test.ts`); FB3, the take bit is pinned to protocol 23 or later (match `roomLadderProtocol.test.ts`) and
`agent/proto23` is merged into this row's branch, so it cannot land without the number; L1, the command's view tick is
kept as the 32-bit value its batch carries and the room reads (viewer `ladderSeenView.test.ts`); L2, the head mount's
"180" (`Traversal.mountTop`, the only move that plays it) is among the counted clips, the hold being the take's (viewer
`ladderSight.test.ts`); L3, the count reads the view of the command being run -- made, or run again in a replay or a
re-run -- its own batch's (`ladderSeenView.test.ts`). *Named, not built* (rows filed 2026-12-16 as LATER 2861 to 2865, in this order): (a) (not published); (b) (not published); (c) (Not published.) (LATER 2863);
(d) the nearest-ladder rule (`SEEN_LADDER_HOLD_ADAPTATION`) is owed a check over the shipped maps; (e) R4-LADDER head 2's review F5,
the hit pose's climb phase (match `hitPoseClimbRewind.test.ts` :236-240), older than this head and filed as its own row (LATER 2865).

## 3. Held by the owner (not touched)

Items 1 (the ledge-contact probe 5.0 -> 3.5, R4B.R5), 2 (the stand-off 13 -> 12), 12 (anti-perch), 13 (steep-only
contacts) and 14 (the contact resolve's skips): held for a capture (OWNER-WORDS 2026-11-09). Nothing here changes them.
The port already carries part of item 12 from an earlier task (`STEEP_FLOOR_CONTACT_READING`, research 217 §2.8,
MP51-FLOOR-TRAP); untouched.

Amended 2026-12-14 (R0004-MOVER; the owner took these rows, R2487): item 2 and item 13's obstacle half are built, §8.
Item 2's name here, "the stand-off 13 -> 12", is corrected there: it is where a refused crouch's push lets go of the
body, not where a walker comes to rest against a wall (§8.7).

## 4. Found beside the items

- r4's `FUN_00552ec0` twin also writes the request `+0x374` back to the current state online when a crouch or prone
  request is refused (0x5583a4-0x5583d8, 0x558524-0x558558, gated on the network flag), and clears the obstacle slot
  where r0001 called `FUN_005b0bb0` (0x558334-0x558364, 0x5584d0-0x5584e4): G20's "refused stance resets" (R4B-20b),
  not this part's. (Amended 2026-12-14, R0004-MOVER row 4: re-read whole in the r0004 export, §10.1. The two
  write-backs named here are the water refusals', gated on the network flag and answered 1; the export shows one more
  beside each of the slot's two clears (D4:L457675, D4:L457711), under no flag -- the ones R4P-201 measures, built in
  §10.)

## 5. Tests

None. Nothing is ported, so there is no test to write or run. The drafted viewer `test/r0004Movement.test.ts` (items 11
and 16) and central `test/roomR0004Climb.test.ts` (item 6) were never run and were backed out at the fold (§2.6-§2.8).
Part D wrote no test either: no item is ported, so there is no red to show. Item 15's credit half (§6.2) is held by pins
that were already there: central `test/round.parity.test.ts` ("a fall of 120 units or more kills, and counts a suicide":
-2, a death, the line's killer null and how `fall`) and match `test/roomFall.test.ts` (the deadly landing "a suicide's
-2"). They were not changed; the part D report records whether they were run on this tree.

## 6. Already r0004's outcome in the port (item 15: two of its three halves)

### 6.1 Every landing lands online

r4 0x5b52d8-0x5b5300, the head of `FUN_005af590`'s twin (r4 0x5b52b0): the landing runs when the timer at r4 0x442ff8
is at most 0 (r0001 `DAT_004365e8`, D:L466654, r0004 D4:L507846 (B3-29; corrected W5 B8 2026-11-28, was D4:L507844); the same instructions at r0001
0x5af5b8-0x5af5d0), **or** when the
network flag byte r4 0x45d481 is set (0x5b52f0-0x5b52fc: r0001 has only the timer's branch, 0x5af5d0 to the end);
offline the timer still gates. `FUN_001ecb10` sets the timer to 10.0 (D:L51045). **What counts it down, read (R4P-104,
2026-11-24; reading, pending review):** the timer is the mission object's `+0x108` (r4 0x442ff8); the mission's tick
r4 0x2abf30 (r0001 `FUN_002aa490` D:L151051-151069) adds dt to `+0xe0` and, while `+0x108 > 0`, takes dt off it
(0x2abf54-0x2abf68), no clamp at 0; it is set to 10.0 at the core state's re-entry (`FUN_001ecb10`) and at the mission's
open and re-open (r4 0x2ad720, 0x2addfc; r0001 `FUN_002abd40` D:L151838, `FUN_002ac410` D:L152044). Offline it gates
the ordinary landing alone (r4 0x5b52b0): a knock's, a dive's and state 9's landings do not pass it. **So the queue's
R4P-104 claim of "no fall damage in a mission's first 10 s" is offline only**: r0004 online lands from the first frame,
and the room must not grow a grace (pinned by match `test/roomFall.test.ts`, "no grace online"). The
port's mover lands every time (`Walker.land`, viewer `mover.ts`); nothing in the page or the room reads the timer (`git
grep` 2026-11-09: no reader; research 230 §5 lists it unread). Online -- the room and its pages -- that is r0004's
outcome, with no change. Offline (the test room) both builds gate on the timer and the port does not: r0001's gap,
unchanged by r0004, already listed (research 230, the landing's first test), not this item's.

**Reading (reviewed at r0004, W5 B8 2026-11-28):** r0004's landing 0x5b52b0 runs when the mission wait (0x442ef0 `+0x108`, 10.0, counted by r4 0x2abf30) is <= 0 OR the network byte 0x45d481 is set (words 0x5b52c4-0x5b52fc): no fall grace online. Pinned by `roomFall.test.ts`. Not proven.

### 6.2 A fall death online is the faller's own

r4 0x5b228c-0x5b22c8 in `FUN_005ac1f0`'s twin: a death the fall caused sets the killer (`FUN_00547aa0`'s twin) to the
faller's own id (`actor+4`, 0x5b229c) in a network game, and to the local player's (`FUN_002b3580`'s twin +4,
0x5b22b8-0x5b22c0) offline; r0001 always the local player (r0001 0x5ac5c0-0x5ac5d4, D:L464957-464958). Then the cause
0xfd (`FUN_00547a90`) in both. Online in r0001 the damage runs only on a console whose controller is local (vtable
+0x34, D:L464932) -- for a player, the faller's own console, where the local player is the faller -- so the two builds
differ online only for a body whose console is not its own player's, the AI on the host, which r0004 now spares
altogether (§2.11). The room counts every fall death the faller's own: `kill(p, null, null, 'fall', DEATH_CAUSE.FALL)`
(match `room.ts` `fallDamage`), which charges the victim -2 and a suicide (`kill`: no killer, or the killer the
victim), the line "%s falls to their death" naming the faller alone, the combat report naming the player its own
attacker (research 151 §2.5, §3.2-§3.3). Central's stats read the room's counters (`suicides`, `deaths`, `score`), not
a killer id, so they agree. That is r0004's outcome, with no change; the wire's `killer: null` for a fall is the port's
own message, not the original's.

## 7. Readings

| name | value | what it holds | level |
|---|---|---|---|
| `KNOCK_LAND_GATE_READING` (`mover.ts`) | `{ limit: 4.0, cap: 20.0, rate: 3.0 }` | item 16, ported (KNOCK-LAND-GATE-R4, LATER 1691): a knocked body's fall is held on the ground under its fall blend; r0004 `FUN_005b5660` (PostCheckDIDown; r0001 `FUN_005af930`) pushes `Land` (`FUN_00585a80`) when the posed root's height `*(+0x2e8) + 4` is at or under `limit` / the ground normal's y (`+0x134c`), capped at `cap` (and `cap` when that y is not over 0) (D4:L508140-508158; r0001 a fixed 4.0, D:L466839), else zeroes the knock `+0x1354..+0x135c` and sets the fall clip's play record `+0x18` to `rate` (D4:L508159-508169), so nothing moves the body across (`FUN_00552790` under the fall blend). The port: `Walker.holdKnockFall` at the touchdown, `knockGate` each tick (the fall clip's root at its phase, `actionRoots`), the clip at `rate` while held, the touchdown's contact speed kept for the landing's damage. Held by LOOKAHEAD-STOP-r0004 (KB-1 under the flat top's 4.0, KF-1 under the ramp's 4.128: `viewer/test/knockLandGate.test.ts`'s record layer). Named, not built: the original's actor falls on under the floor through the hold (KB to ~4 u under it) where the port keeps the feet on the floor (the contact speed is stored ONCE, as the port keeps it: the fall's start writes -1.0, D4:L482790, and the gate stores only while it is negative; the review's F1); on the ramp the original's body shifts about +3.5 u in x through the hold (KF-1 rows 143-145), the port holding x and z (F4); the port asks the gate each 60 Hz tick, the original once a game frame; the original's touchdown comes later than the port's on MP5's ramp (its altitude contact `FUN_005a0f60`, the read's open question 1) | reading, pending review (atlas-parity's read, non-author Opus, `w-knockfall-lookahead/reading.md` sha256 a648fbb2...; its Fable re-read on ATLAS owed); the rate 3.0 a code literal (0x40400000 to the play's `+0x18`, D4:L508060, D4:L508165; the capture's step agrees); the Fable review on ATLAS, 2026-11-28, PASS WITH FINDINGS, F1-F5 folded |
| `OBSTACLE_SLOT_READING` (`mover.ts`) | `{ lift: 5, reach: 10, limit: 1.2, gain: 0.6, spent: 0.01 }` | §8.1: ResolveWallContact `r0004:0x0054f0a0` (D4:L454584-454675) -- the level segment `lift` over the moved feet and `reach` against the stored normal, the push `(limit - t) x reach x gain` along it while the plane's place `t` is under `limit`, the slot cleared after a push whose square is under `spent` or at `t` >= `limit`. `limit` is r0004's (D4:L454622, D4:L454626); r0001's 1.3 (D:L414352, D:L414356) is `OBSTACLE_SLOT_LIMIT_R0001`, superseded (OT.R97) | reading, pending review |
| `OBSTACLE_SLOT_CROUCH_KEEP_READING` (`mover.ts`) | `'rifle-up'` | §8.3: which refusals of the stance gate `r0004:0x00558080` leave the slot standing -- a refused crouch with the raise envelope's weight not exactly 0 (D4:L457707-457714); a refused prone (D4:L457674-457677), a refused crouch with the rifle fully down, and the outer gate's refusal (D4:L457634-457636) clear it. The envelope is the walker's own (`FootPlant.raiseWeight`: the command's raise state, the rifle's times for every hand) | reading, pending review; owed the capture of §8.8 (a) |
| `OBSTACLE_PUSH_READING` (`mover.ts`) | `'held'` | §8.10: whether the slot's push is applied to the frame's displacement. Held by the main controller's ruling R2548 (4), 2026-12-14: the rig's capture (a) shows a rifle-up body at a tall face already about 16 u out, by the weapon line's wall push (LATER 1578, not built), where the applied push shoved it 6.2 -> 11.07 u and crouched it. `'applied'` is row 1's build (`7723d692c6`). Held, the slot's store and clears run -- the resolve's limit and spent-push clears once a frame included (Codex C59 (3)) -- and its push is withheld; the per-frame share stays in the code, unreached | reading; the hold is a ruling, to be lifted with LATER 1578's build and §8.10's owed findings |
| `OBSTACLE_PUSH_LOWERS_RIFLE_READING` (`mover.ts`) | `'not-built'` | §8.4: every push asks the rifle down (`r0004:0x005e7600` with 2, D4:L454652) and writes the controller's countdown (D4:L454653-454664); the mover holds neither, so a pushed body's rifle stays as the page has it and a push that cannot clear the gate does not end after the lower's 0.5 s | reading, pending review: named, not built |
| `OBSTACLE_PUSH_TICKS_READING` (`mover.ts`) | `'frame-share'` | §8.5: the original pushes once a game frame; the port makes the frame's push on the frame's first 60 Hz tick and each tick of the frame takes its share (a declared deviation of the 60 Hz tick, MISSION R8) | reading, pending review: the port's own bridge |
| `OBSTACLE_PUSH_PATHS_READING` (`mover.ts`) | `'ground'` | §8.6: the push is built on the ground paths (`slideOrMove`); not in the air, not under a traversal that owns the tick | reading, pending review: named, not built there |
| `WEAPON_LINE_PUSH_READING` (`mover.ts`) | `'held'` | §11.9: whether the weapon line's wall push (`r0004:0x0054ebf0` then `r0004:0x0054e8d0`, D4:L455272-455281) is applied to the frame's displacement. Held: at a wall taller than the look the aim twist's target has two self-keeping states and a body walking in is not captured (one line: the original stops 9.84 out, the rifle up; the port holds 11.59), and the head line's raised reach, which PC 2's yawed rests show, is not switched. At the two captured walls a still body, and at the low one a walking body, are on the captures through the seam | reading, pending review: built, held; LATER 1578 |
| `WEAPON_CACHE_READING` (`mover.ts`) | `'frame-end'` | §11.9: how the walker keeps the cached weapon points (`./weaponCache`): stepped once a game frame at its end; the gait the cycle's mean at the ramped stick; the aim's cast the walker's hull query over the movement's surfaces; kept only for a body that casts the weapon line, while a reader is on and the raise's weight is over 0; kept, not stepped, over a frame end whose mount has no aimpoint or firepoint node, as the original's writer writes nothing through a null node (§11.14, the firepoint node) (a declared deviation of the 60 Hz tick, MISSION R8) | reading, pending review: the port's own bridge |
| `CROUCH_GATE_CACHE_READING` (`mover.ts`) | `'cached'` | §11.9: the crouch gate's reach is 1.2 x the CACHED firepoint's level length while the raise's weight is over 0 (`r0004:0x00558080`, D4:L457701-457707); fully down, and for a body that keeps no cache, `CROUCH_GATE_REACH_READING` as before; with a mount that has no firepoint node (the RPG-7) the kept point, the previous weapon's -- the gate tests no node (§11.14, the firepoint node). ON: right against PC 1's L1 by itself (refused while the rifle is up, taken 8 frames into the lower; the capture 7); near a wall taller than the look the reach follows the twist's regime, unscored | reading, pending review; agrees with one capture of r0004 (unscored) |
| `WEAPON_CACHE_LOOK_PITCH_READING` (`mover.ts`) | `'command'`, then `'accepted'` | §11.10: was the command's own pitch (2026-12-15) | replaced 2026-12-16 |
| `HEAD_LINE_RAISED_ARM_READING` (`mover.ts`) | `{ gain: 1.1, aiBodies: 'as-cast' }` | §11.14: the head line's raise arm under `WALL_HEAD_LINE_OWNER` 'raised' (switched off: 'cast' ships) -- along the facing by 1.1 x the cached firepoint's forward part while the raise's weight is over 0 and the top is looped (r0001 `FUN_0054aa30` D:L415471-415485, D:L415168-415170); a body that keeps no cache keeps the line as 'cast' (`aiBodies`, read by `Walker.bodySegments` with `gain`); named gaps: the stepping with the gait, the yawed rests, the look-ahead (the cache in the original, the lowered table here), the prone and transition arms (the same 1.1 x cached firepoint in the original, D:L415472, D:L415483; the lowered table here) | reading, pending review; beside PC 1's walk-in at a tall wall, three legs in the capture's range and the look-up leg 0.76 u out (12.14 against 11.38, named: 11.46 with the push on as well); the mount's firepoint node asked first (D:L415441-415456, §11.14); agrees with P2's rest-and-shot, 16.571 against 16.572 on a synthetic wall (unscored) |
| `WEAPON_CACHE_LOOK_LINE_PLACEHOLDER` (`weaponCache.ts`) | `'look-target'` | the cache's target is cast from the port's look-at target (`cameraRig` `localCamera`) along the pitched straight ahead, no peek, not from the camera's eye after its pass; the original's camera cast (D4:L505336) is not read; scored at the pitches the rig's stations REACHED: the target found is the capture's to 0.05 u at the 29 stations read, 20 u and 16.57 u from a tall wall, from -39.45 to +40.28 degrees (§11.11; 15 of them held by a case), and the capture's target lies on its camera's own ray from the cast's eye at the three stations where the eye was logged. [WITHDRAWN 2026-12-16: "a known departure 16.57 u out at +40" -- a scoring error of this note's, the port set at the nominal 40 beside a station that reached 38.88; §11.11.] Unshown, and why it keeps its name: a face between the eye and the look-at target, a peek, a first-person body | placeholder |
| `HAND_BACK_KEEPS_ADAPTATION` (`mover.ts`) | each name `Walker.reset` writes itself, with why | §11.13, RECONNECT-GHOST (OT.R59): what a seat handed back KEEPS of its mover where its page's placing starts a body afresh -- the place, the fall and its landing, every clip, a slope slide; everything else a placing writes is `Walker.startAfresh`, which `Walker.handBack` runs too; `test/weaponLinePushMover.test.ts` fails on a name `reset` writes and this does not list | adaptation: the port's own netcode (a reconnect has no original) |
| `HAND_BACK_RUN_RESTARTS_ADAPTATION` (`mover.ts`) | a body handed back mid-run starts its run again from rest | §11.13, RECONNECT-GHOST (OT.R59): the stick's ramp, the ground speed and the ground state start afresh at a hand-back, as the page's placed body's do; before, 5.46 u apart in the open after a silent link (a full-stick run), now 0 (`match/test/roomCrouchReachTwin.test.ts`); what the other pages see: no step back, 5.46 u short of a run that never stopped | adaptation: the port's own netcode (the main controller's word, 2026-12-15) |
| `WEAPON_CACHE_CAST_REACH_PLACEHOLDER` (`weaponCache.ts`) | `1000` | how far the look cast reaches (`CAM_FAR`); past it the target is the far end and the normal null; the camera cast's own length is not read (§14.6 took 600) | placeholder |
| `WEAPON_CACHE_OBSTRUCTION_PLACEHOLDER` (`weaponCache.ts`) | `'not-built'` | the muzzle line's obstruction cast, which writes the normal `+0x1470` and bit 1 of `+0x105f` while keeping `+0x1464` (D4:L505405; §14.5): not built, the normal is always the look cast's own; settled by building it and scoring L3 | placeholder |
| `WEAPON_CACHE_TWIST_YAW_READING` (`weaponCache.ts`) | `'frame-before'` | the twist's body quaternion and back row are taken from the yaw at the end of the frame before (where its feet are); which yaw PitchAnim reads in a turning frame is open (§14.5); the cache is turned by the frame's own yaw (D4:L456595) | reading, pending review |
| `WEAPON_CACHE_LOOK_ROOT_READING` (`weaponCache.ts`) | `'posed'` | the look-at target stands on the pose's root (`twistPivots`), as the original reads the posed root (LATER 661, D:L142448-142487); the port's camera stands a standing body on `rootY` 11.484, 0.69 u higher raised and still | reading, pending review |
| `WEAPON_CACHE_POSE_FRAME_READING` (`weaponCache.ts`) | `'frame-end'` | the pose that is twisted and cached takes the stance, the eased weight and the gait at the frame's end; which of the frame's values the original's pose takes (D4:L479716-479718) is not read; the raise's first frame is where it shows (§11.9) | reading, pending review |
| `WEAPON_CACHE_CONTROLLER_READING` (`weaponCache.ts`) | `{ local: true, slot30: false, slot34: false }` | the walker's body answers PitchAnim as the local player (vtable +0x2c, D4:L506355-506359) and answers neither +0x30 nor +0x34 (D4:L506325-506334); which bodies answer those two is not read (§14.5) | reading, pending review |
| `WEAPON_LINE_PUSH_TICKS_READING` (`mover.ts`) | `'frame-share'` | §11.5: the original pushes once a game frame from points cached the frame before; the port makes the push on the frame's first 60 Hz tick, keeps that frame's points for the next, and each tick of the frame adds its share (a declared deviation of the 60 Hz tick, MISSION R8) | reading, pending review: the port's own bridge |
| `WEAPON_LINE_PUSH_GRENADE_READING` (`mover.ts`) | `'no-push'` | §11.5: a hand grenade up takes no push -- by the source through the raise weight (D4:L454534-454538, D4:L454387-454389), and the push reads `Walker.handGrenadeUp` as well, the walker's envelope following the command's raise state (LATER 1578's caution; PC 2's L1578-PROBE-WEAPONS, unscored) | reading, pending review |
| `WEAPON_LINE_PUSH_GATES_READING` (`mover.ts`) | `'looped-top'` | §11.2: of the two functions' gates the walker asks the looped top (D4:L454496-454498, D4:L454370-454374); not asked, named: `+0x178` (D4:L454494), the actions at r4 0x40a0d8 and 0x409e28, the states 4 and 5, the byte r4 0x66a980, the owner test, and the bodies' slide before the push (row 1's F1) | reading, pending review: named, not built |
| `WEAPON_LINE_PUSH_LAW_READING` (`weaponLinePush.ts`) | `{ clearance: 0.3, gain: 0.85, weight: 0.5, unit: 1e-4 }` | §11.2: the two functions' numbers (D4:L454517, D4:L454524, D4:L454555, D4:L454416, D4:L454535, D4:L454389); `unit`, the normal's length test, carried from the 2026-11-25 read of the words at r4 0x64e470..0x64e488 | reading, pending review; the law agrees with frames logged from r0004 (PC 2, unscored) |
| `WEAPON_POINTS_PROVISIONAL_READING` (`weaponLinePush.ts`) | the `rifle` node's frame per stance at the raise weights 0, 0.5, 1; 42 models' `aimpoint` and `firepoint` | §11.4: what stands for the cached points `+0x14a0` / `+0x14b0` -- the PORT's pose, still, untwisted, generated and held by `test/weaponLinePushPoints.devdisc.test.ts`; the rifle node's frame for every model, the pistol's hand and a moving body's pose not followed | reading of the port's pose, pending review; prone it equals PC 2's logged words to 0.01; **replaced 2026-12-15** by `./weaponPoints` and `./weaponCache` (§11.9), named now in a comment only |
| `WEAPON_POINTS_TWIST_PLACEHOLDER` (`weaponLinePush.ts`) | `'none'` | §11.4: the aim twist (`r0004:0x005b2790`) and its target's wall rule (D4:L506378-506414) are not in the points; settled by its build scored on the rig's legs L1 to L4 (§11.6) | placeholder: what holds `WEAPON_LINE_PUSH_READING`; **replaced 2026-12-15**: the twist is built (§14) and wired (§11.9) |
| `STANCE_REFUSED_REQUEST_READING` (`mover.ts`) | `{ prone: 'dropped', crouchRifleDown: 'dropped', crouchRifleUp: 'kept' }` | §10.1: what CanChangeStance `r0004:0x00558080` does to the request `+0x374` when its obstacle caster refuses the stance -- written back to the stance for a prone (D4:L457673-457677) and for a crouch with the raise envelope's weight exactly 0 (D4:L457707-457713), left with the obstacle slot for a crouch with the rifle up (D4:L457714). r0001 left it in both branches (D:L418936-418940, D:L418964-418967): `STANCE_REFUSED_REQUEST_R0001`, superseded (OT.R97) | reading, pending review; the two rifle-down drops agree with the capture R4P-201 (unscored, §10.5); the rifle-up keep is owed the capture of §8.8 (a) |
| `PRONE_STEP_DOWN_READING` (`mover.ts`) | `{ margin: 3, lower: 2.5, scale: -1.5, still: 5, stillSquare: 0.1 }` | §9.5: at the frame's take a grounded prone body whose floor's own height plus `margin` is under its feet (`r0004:0x005a0850`, D4:L497327-497332) runs the walk-off probe (`r0004:0x0054f580`, D4:L454758-454779): a level segment `lower` under the frame's START feet (the actor's `+0x1c`, synced only after the take, D4:L153159-153160), from them plus the frame's move after the walls (D4:L453834-453836; made `still` long when its square is under `stillSquare`) to there plus `scale` x it; a hit steeper than `max_slope` is kept as the floor contact while the body is prone (D4:L508340-508341), and the builder pushes off it (`STEEP_FLOOR_CONTACT_PRONE_READING`, `STEEP_FLOOR_CONTACT_READING`'s 0.7; D4:L455172-455210). Named in it, not built: the record through a fall, the probe's two gates (vtable +0x34, `r0004:0x005806f0`), the steep floor's own writes of the record. Built: the take's miss clears it at the put-back (D4:L508322, in the branch the image's `DAT_0040a390` runs, D4:L508312-508323; `groundFrameMove`); the miss branch with the byte zero (D4:L508278-508311) writes no clear (re-read for mail 10559's LATER, reading, pending review) | reading, pending review; agrees with the rig's capture (e) within 0.15 u and with B90's three steps within the lip's phase (both unscored) |
| `FLOOR_CONTACT_PUSH_TICKS_READING` (`mover.ts`) | `'frame-share'` | §9.6 (L4): the floor contact's push made once a game frame on the frame's first 60 Hz tick and shared over its ticks, each share spent once in order (`Walker.floorContactPushed`; `Walker.frameWalls` holds it level) -- the bridge of `OBSTACLE_PUSH_TICKS_READING`, a declared deviation of the 60 Hz tick (MISSION R8): a three-tick push frame's first step 5.422 u against 5.474 | reading, pending review: the port's own bridge |
| `PRONE_STEP_DOWN_BODIES_READING` (`mover.ts`) | `'every-walked-body'` | §9.6: which bodies run the walk-off probe and take the push -- in the port every body whose frame ends on the walk's path, the room's bots included. r0004 queues the down probe (`r0004:0x005b6620`, D4:L508420-508436) only for a controller whose +0x2c, `IsPlayer` (the atlas's r0001 table: `CSealCtrlAi` 0), answers, unless `+0xe1` bit 0 is set (its writers not traced); with none queued the take does nothing (D4:L508274) | the port's choice, the original's unread; owed: LATER 2633's capture of an offline AI crawling prone off a 3-8 u face, and `+0xe1` bit 0's writers read |
| `STEP_UP_CROUCH_REF_READING` (`traversal.ts`) | `1.0` | §12: AlignForClimb `r0004:0x005b7cc0` adds it to the "Step up"'s stored `refPt` z when the stance request reads crouch (D4:L509257-509260; r0001 `FUN_005b1a10` has no such term, D:L467904-467906): the aligned start 7 back from the edge's target, the end 1.0 further onto the top | reading, pending review; the unit agrees with three captures of r0004 (LATER 1720's two; R4P-101: 1.000, 1.000 and 1.255 u crouched against standing, exact in 2 of 3), unscored |
| `STANCE_WATER_REFUSAL_ONLINE_READING` (`mover.ts`) | `'not-built'` | §10.4: in a network game a local body's prone the water refuses (over 2 deep) and crouch `r0004:0x0058ae10` refuses (the set's rows, or water over 8.5) are written back to the stance and answered 1 (D4:L457683-457690, D4:L457721-457728); the port rewrites a deep request instead (`TickDriver.stanceFor`, LATER 492) | reading, pending review: named, not built |
| `LADDER_GUEST_COUNT_READING` (retired 2026-12-16; was `ladderRequest.ts`) | was `'own hold'` | **retired, contradicted** (§2.9, head 2's review F4: every console counts every climber, D4:L169587 -> D4:L486465-486470 -> D4:L509617-509624; replaced by the count and `SEEN_LADDER_HOLD_ADAPTATION`). Was: §2.9 (R4-LADDER head 2): what a guest's console counts in a ladder's `+0x1c` for a body it does not run (ClimbOK's reach, r4 0x2bba20, unread): the page's record judged on its own hold, the room's mirror alike, one SEAL a ladder resting on the host's count at the grant; a guest at an occupied ladder is offered CLIMB and waits out the countdown | reading, pending review; settled by r4 0x2bba20 read or a two-console capture |
| `LADDER_HOST_SELF_GRANT_READING` (`ladderRequest.ts`) | `'within the ask'` | §2.9: the host's ClimbOK to its own body arrives within the ask -- read 2026-12-16 (review F4): `FUN_002bba20` sends to the asker's connection for a body not the host's own (D4:L168430-168432) and runs the arrival in place for the host's own (D4:L168434-168436); a bot and the solo room's player mount on the press | reading, pending review; a capture of the host's SEAL pressing CLIMB would measure it |
| `LADDER_HOLDER_KEPT_READING` (*note only*; retired 2026-12-16) | was `'not built'` | §2.9: **retired, contradicted** (review F4): the guest's mount message runs the mount on the host's copy too, emptying the host's holder (D4:L486465-486470 -> D4:L509624) -- the plain rule built is the original's. Was: r0004 read as keeping a guest who climbed as the host's holder while it lives | retired |
| `SEEN_LADDER_HOLD_ADAPTATION` (`ladderSight.ts`) | `'the drawn ladder clip at the ladder nearest the feet'` | §2.9 (review F4; R2836, no new wire): how a page learns another body's hold, which the original's mount message (`FUN_002bd790`, D4:L169587) names -- a body whose snapshot traversal clip is a ladder's (the head mount's "180" among them, the second review's L2) holds the ladder nearest its feet, in the snapshot the command's view stands on; the room's mirror reads the same snapshot of its history at the batch's `viewTick`. Measured under a live link's delay: page and room part on no command; the count follows the room's hold by 134-267 ms at 50-200 ms one way | adaptation (the transport); the count it feeds is the original's, reading, pending review |
| `AIM_TWIST_READING` (`aimTwist.ts`) | `{ prone: 2, near: 900, ahead: 1, reach: f32(1.06), behind: f32(0.7), shareLo: f32(0.1), shareHi: f32(0.4), forward: (0, 0, -1) }` | §14 (LATER 1578 piece A): PitchAnim `r0004:0x005b2790`'s words -- the stance word that skips it (prone, D4:L506312); the near square and the ahead margin of the replacements (D4:L506367-506368); the wall rule's factor on the firepoint's reach (D4:L506386); the floor rule's margin behind the muzzle (D4:L506418); the wall word is NOT among them since 2026-12-16 -- it is the caller's, the slope cosine the game RUNS with (cos 50 degrees, 0.6427876: §8.1), handed in as `wallCos` by the mover as the push takes it; the table's start-up word 0x3f248d3b (0.6427800, D4:L363366) stood here until the second reader's finding (3) on C112; `spinelo`'s and `spinehi`'s shares (D4:L506491, D4:L506512; the animator's `TWIST_SHARE` holds the same two); the model's forward at 0x4220c0. Each held as the f32 of its word in the r0004 image | reading, pending review; built and WIRED since 2026-12-15 (`weaponCache.ts` `stepWeaponCache`, the walker's cache: §11.9); scored at the rig's stations (§11.11; §14.6 says what they must show) |
| `SLIDE_SEARCH_READING` (`steepSlide.ts`) | `{ rise: 'plant', step: 'tick' }` | §16.1-§16.2: the two inputs of HandleSliding's floor search `r0004:0x00553be0` the port has no value of its own for. `rise`, the y of the displacement the search steps along (`+0xf48`, read at D4:L455763): the caller writes the vector as the velocity `+0x64..+0x6c` x dt (D4:L455115), the velocity the clip's root velocity turned by the orientation plus a carry (D4:L455110-455111); the port's ground velocity has no y, so 0 -- the probe point is the feet's height less the frame's distance; the original's is not 0 with `Jump launch` / `Jump fall`, the knock's falls or `dive_to_prone` on top (the velocity (0, -fall, 0), D4:L455096-455109), of which only the knock's fall held on the ground reaches the port's slide driver; and the foot plant writes it too (`0x00553870`, D4:L455116-455118, D4:L455545-455547, D4:L455556-455558) for a standing, rifle-down body turning in place below g/4, about the drop since its anchor was latched -- BUILT (`'plant'`, §16.11): the plant keeps its anchor's height and its y is the search's rise where it wrote the step and no `Slide` is on top, else 0. `step`: the search runs on each 60 Hz slide step with the tick's displacement and distance, where the original runs it once a 30 Hz game frame on the frame's (D4:L455105-455115, D4:L455756-455777): vertically a window half a frame's; horizontally columns at half a frame's step, so a walkable floor narrower than a frame's horizontal step (60 degrees: 0.578 u at 40 u/s, 0.849 u at g/4) can stop the port and not the original, and a steep face narrower than it at a slope's foot can be reached past by the original's probe, which stops beyond it where the port lands (§16.2) | reading, pending review; `rise` owed a read of the root velocity of the clips played on steep ground (LATER 676's slide case), of the carry `+0x1a4`, and the foot point's live height (`FOOT_PLANT_HEIGHT_READING`, §16.11); `step` the port's own bridge, a label no code switches on |
| `CAN_PITCH_READING` (`weaponCache.ts`) | `{ dead: 8, carrying: 9, carried: 10, ladder: 5, hang: 4 }` | §14.9: CanPitch `r0004:0x0058d060` (D4:L486109-486138; r0001 `FUN_00587a30`, D:L445447-445476, the same tests), asked by Tick_0 before PitchAnim (D4:L479716-479718): false for the stance word `+0x174` or the top's posture byte `+0x2b` 8; the word 9 or 10; the word or the byte 5; the word or the byte 4; else bit 3 of `+0x4a` of the last node's motion of the stack top's list (none: false) | reading, pending review |
| `CAN_PITCH_STATE_READING` (`weaponCache.ts`) | the hang's four kinds (4), the ladder's seven (5) -- not the "180" (C112 fold #4) -- the death landing `seal_landforward01` (byte 8) | §14.9: the walker's state as CanPitch reads it -- the dead the word 8 (research 423), the moves by `NOFIRE_STATE_READING`'s two lists less the "180" (that reading's per-move state), else the stance; the byte 8 for `Land forward`, pushed with posture 8 (D:L466690-466699, §2.6), else the word; 9 and 10 never (no carry, LATER 494). The "180" before a top mount: pushed at byte 0 over the mount's byte-5 plays, no word setter on its path -- it twists (§14.9, "The folds") | reading, pending review |
| `NO_PITCHTWIST_TOPS_READING` (`weaponCache.ts`) | 78 clips: the walk's flagged actions, every hold, the door's pushes, the seven dances, the ladder's, hang's and climbs' clips, the dives, the prone leans; since C112 fold #1 the seven flagged still reloads and after-shots and the six flinches | §14.9: the clips the walker can put on its stack's top that `motion.rdr` flags `NoPitchtwist` (`+0x4a` bit 3 clear, research 201 s26); read through `motionTable.ts` `noPitchtwist` off `RUN/READERC.ZAR` and held both ways by `canPitch.test.ts`, each pistol twin the same | reading, pending review |
| `CAN_PITCH_TOP_READING` (`weaponCache.ts`) | `'walker-top'` | §14.9: the last node of the stack's top is the walker's top clip (`Walker.pitchTop`: action, hold, the one-shot its owner names, door's push, dance, move, ground play). C112 fold #1: the flinch's slot and the still reload's or after-shot's clip come by NAME from the page's walk and the room's record (`Walker.oneShotClip`); fold #2: a door push the tick's stick cut is not the top at that tick's frame end. Still taken as twisting: the peek's two lean steps, which `motion.rdr` does not name; settled by the flag byte of an unnamed clip read at the load | reading, pending review |
| `WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER` (`weaponCache.ts`) | `'still-table'` | §14.9, C112 fold #3: a refused frame's cache is the stance's still (or gait) row of `weaponPoints.ts`, where the original samples the POSED weapon nodes (`r0004:0x005e6c20`, D4:L536056-536073) -- the placing's, the get-up's, any flagged clip's at its phase; the walker poses no clip's weapon nodes. Bound: every refused frame under a flagged clip, by an amount not measured. Settled by posing the clip's weapon nodes in the walker (page and room alike) or by the rig logging `+0x14b0` through a placing and a get-up | placeholder |

## 8. The obstacle slot and its wall push (R0004-MOVER row 1, 2026-12-14; reading, pending review)

Lane R0004-MOVER (simulation track, guarded: movement), the parity ledger's rows SetObstacleHit `r0004:0x005b69e0` and
ResolveWallContact `r0004:0x0054f0a0` (`docs/atlas/r0004/PARITY-LEDGER.md` section 6, items 1 and 4; leads L119 and
L103). Read by this section's author in the r0004 export (`D4:L`) beside the r0001 export (`D:L`), each function in
both; nobody has re-read it: **reading, pending review** throughout. (Since: row 1's two readers re-read the
transcription and confirmed it at the source; their findings on the BUILD, and the rig's captures, are §8.10 -- by
which the push is held, `OBSTACLE_PUSH_READING`. What §8.2-§8.6 say the push does is what it does when applied.)
Nothing here is measured running but §8.7. Under
OT.R97 the port follows r0004 in every mode -- single player, the bots and online alike; there is no revision switch,
and r0001's values are kept as "superseded" names only.

### 8.1 What r0004 does

- **The slot.** `actor+0x1120..+0x1138` holds one hit record (its point at +0x1120, its normal at +0x1130) and
  `+0x113c` the set flag: the hit record's `+0x1c`, its COLLIDER word (D4:L508545; the query writes the polygon to the
  record's `+0xc` and the collider to `+0x1c`, `r0004:0x002ef7a0` D4:L195378-195379 -- the polygon is not kept).
  SetObstacleHit `r0004:0x005b69e0` (D4:L508526-508548) is the one function that stores a hit: no hit clears the flag;
  **a hit whose normal's y is over the dynamics table's `+0x18`** (r4 0x44f5f8, cos `max_slope`) **clears it too**
  (D4:L508535-508537); any other hit is stored. r0001's `FUN_005b0bb0` (D:L467297-467316) has no normal test: it stores
  every hit. The body's making is a second writer, of zero only: it zeroes `+0x113c` directly (D4:L458287) before it
  calls the setter with none (D4:L458549).
- **The slope's value.** The table's static initializer is the float word 0x3f248d3b, 0.6427800 (D4:L363366); the
  value the game runs with is 0.6427876 (cos 50 degrees), the RAM value research 201 records (§27.3; research 217 §2.9),
  not this row's reading. **What writes it over the static word is not read**: research 217 calls a cos 50 computed at
  run time "likely" (an inference, not re-measured), and `dynamics.rdr`'s `max_slope` as its source is this note's
  inference too (Codex C59, F6; corrected 2026-12-14). The port compares against cos(`max_slope`) (`MAX_SLOPE_COS`),
  the RAM value.
- **Who writes the slot, checked in the machine code** (the export holds no body for the segment pass's twin at
  0x0054f700, so a text search of it is not enough). Both r0004 images (the PINE dump and the served decrypt) hold
  exactly seven jumps to 0x5b69e0 and no data word naming it: r4 0x54f360 and 0x54f374 (ResolveWallContact's two
  clears), 0x552730 (the caster), 0x5580c4, 0x558360 and 0x5584e0 (the stance gate's three clears) and 0x559d10 (the
  making). Scanned by row 1's fresh reviewer in the served image and again by this section's second author in both
  (2026-12-14); the same review found no store to `+0x1120..+0x113c` in actor code outside SetObstacleHit and the
  making's zeroing.
- **Who stores a hit.** One caller only passes a hit, in both builds: the stance gate's caster (`r0004:0x00552410`,
  D4:L454789-454957; r0001 `FUN_0054d620` D:L416196-416364 -- the two bodies are the same line for line), which casts
  the gate's two segments together (`r0004:0x005b1220`, D4:L505538-505628; r0001 `FUN_005ab590`, the same) and hands the
  AHEAD segment's hit, or none, to SetObstacleHit (D4:L454944-454945), then answers "an obstacle" when either segment
  met one (D4:L454946-454950) -- so a flatter face still refuses the stance; it is only not kept. Every other caller
  passes none: ResolveWallContact (below), the stance gate (§8.3) and the body's making (D4:L458549; r0001 D:L419757).
- **The push.** The displacement builder (`r0004:0x00552790`; r0001 `FUN_0054d9a0`), after it has made the frame's
  displacement `+0xf44` from the velocity (D4:L455115), run the foot plant's overwrite (D4:L455116-455118), the slope
  slide (D4:L455153-455155), the bodies' push-apart online (D4:L455169-455170) and the floor contact's push
  (D4:L455171-455210), calls ResolveWallContact while the slot is set, with the feet as the displacement would leave
  them (D4:L455211-455224). ResolveWallContact `r0004:0x0054f0a0` (D4:L454584-454675):
  1. a level segment starts 5.0 over those feet (D4:L454611) and ends 10 along the stored normal's back (the scale
     -10.0, D4:L454617), its end put back on the start's height (D4:L454619);
  2. the stored plane (the normal through the hit point, D4:L454620) is met with it: `t`, the plane's place on the
     segment, 0 at the feet and 1 ten units in (D4:L454621) -- for a vertical face the feet's distance over 10;
  3. `t` under **1.2** (D4:L454622; r0001 1.3, D:L414352): the push is the stored normal x `(1.2 - t) x 10 x 0.6`
     (D4:L454626; r0001 1.3, D:L414356), and the displacement's x and z are each raised to it by the push's sign -- a
     push of 0 or more takes the greater, a negative one the lesser (D4:L454628-454648; so an axis the normal has no
     part on cannot move negatively while the slot pushes); a push that changed either axis drops the stored climb
     contact (D4:L454649-454651); every push asks the rifle down (D4:L454652) and writes the controller's idle
     countdown (D4:L454653-454664); a push whose square (x, y and z) is under 0.01 clears the slot after it
     (D4:L454665-454667);
  4. `t` at 1.2 or more: nothing is pushed and the slot is cleared (D4:L454670).
  So a vertical kept face pushes the feet 0.6 x (12 - d) a game frame along its normal and lets go 12 u out, or once
  the push is under 0.1 (11.83 u); r0001 let go at 13.
- Beside r0001, the two functions differ only in the normal test and the two 1.2s; the builder's call is unchanged
  (the two builders differ by the actor band's +4 shift alone, here).

### 8.2 The stored face in the port

`Walker.obstacleNear` is the caster (research 217 §1.1). On the applier's ask alone (`retryStance`; a query of the gate
stores nothing) it now stores the ahead segment's hit in `Walker.obstacle_` when `obstacleKept` passes (the normal's y
not over cos `max_slope`) and clears it otherwise. **Both segments meet a face only from its front** (Codex C59 (1),
row 1's second reader's F4; 2026-12-14, reading, pending review): the caster's cast `r0004:0x005b1220` runs the batched
query (`r0004:0x0033b4a0` -> `r0004:0x002f0c00`), which tests each collider through `r0004:0x002eff40`; for a segment
record (type 2, D4:L195737) that sets the side word 0x20 on a collider whose `+0x80` bit 1 is clear -- every hull's --
before the polygon test (D4:L195766-195774), as the single query `r0004:0x002ef7a0` does (D4:L195322-195327), and under
0x20 only a segment that starts in front of the polygon's own normal and ends behind it hits (research 281 s4.3, micro
288-333). So a face met from behind refuses nothing -- it can neither drop a request (§10) nor be stored -- and the
stored normal is the polygon's own, which faces the segment's start by that test. The port asks the shared one-sided
crossing (`segmentHits(.., true)`) for both segments. *Was* (row 1's build): the two-sided `segmentHit`, the nearest hit
of either side, its normal turned to face the start. One thing is still the port's: its nearest front hit stands for
the first passing hit of the original's list -- `r0004:0x005b1220` keeps the first hit its material filter passes (its
"nearer" test compares a sum of squares with 0, D4:L505602, and never holds) in the list's order, the hull query's,
not read. A two-sided collider (`+0x80` bit 1: a SEAL's body, D:L419731) is not in the port's grid. The port's gate meets only walls (`|n_y| < 0.7`,
`stanceGateMeets`), so the faces r0004 stops keeping are, in the port, the band 0.6428 < n_y < 0.7 (45.6 to 50
degrees); whether the original's gate segments meet flatter faces at all (a ramp's floor ahead) is the caster's
filter, not re-read here (research 217 §1.1 holds it).

### 8.3 Where the stance gate clears it (`OBSTACLE_SLOT_CROUCH_KEEP_READING`)

The applier (`r0004:0x00557f20`, D4:L457571-457615) asks the gate (`r0004:0x00558080`) every frame with the request
`+0x374`, pending or not (D4:L457579). In the gate:
- the outer refusal -- the top neither looped nor a stance transition -- clears the slot first (D4:L457634-457636;
  r0001 `FUN_00552ec0` returned 0 there and touched nothing, D:L418927-418930; §2.2), then answers 0 bar the prone
  peek's two paths that answer 1 (§10.1's first row);
- a refused PRONE clears it (D4:L457674-457677), as r0001 did (D:L418935-418940);
- a refused CROUCH reads the raise envelope's eased weight (`r0004:0x00287f10` on `+0x1160`): exactly 0, the rifle
  fully down, and the slot is cleared (D4:L457709-457713); otherwise it stands, the request with it (D4:L457714), so
  the builder pushes and the gate is asked again next frame. r0001 kept it on every refused crouch (D:L418958-418966);
- a granted prone or crouch has just run the caster with no hit, which cleared it (D4:L454945); a stand asks no caster.
The port: `Walker.retryStance` (the outer clear, for a body owner that is no transition or the flinch's slot) and
`Walker.placeGate` (the two refusals). The envelope is the walker's own (`FootPlant.raiseWeight`: the command's raise
state, the rifle's times for every hand, `TURN_SLIDE_RIFLE_UP_READING`). **Not this row's**: where r0004 clears the
slot it also writes the request back to the stance (D4:L457675, D4:L457711) -- the request's fate is the stance gate's
row (CanChangeStance, R4P-201); until it lands the port keeps the request pending and asks again, as before. (Landed
2026-12-14 as row 4: §10.)

### 8.4 Not built: the rifle's lower (`OBSTACLE_PUSH_LOWERS_RIFLE_READING`)

Each push asks the rifle down, so in the original the envelope runs out 0.5 s after the first push and the next
refused crouch drops the request and the slot. The mover holds no raise of its own to lower (the state is the
command's, laid by the page's `./weaponRaise`), so a body whose push cannot clear the gate (a second wall behind it) is
pushed for as long as the page keeps the rifle up. Square to one wall the push clears the gate in two frames (6.2 ->
9.68 -> 11.07 u against the crouch gate's 10.84), well inside the 0.5 s. The controller's countdown write is not
followed either. Settled by carrying the lower to the page's and the room's raise (its own task), or §8.8 (b).

### 8.5 The 60 Hz bridge (`OBSTACLE_PUSH_TICKS_READING`)

The original pushes once a game frame on the frame's displacement. The port makes the frame's push on the frame's
first tick (`Walker.startsGameFrame`), from the feet as that tick's move continued over the frame's ticks would leave
them, and each tick of the frame raises its own move to its share (one over the frame's ticks: two, three about once
in 500 and on the first frame after a placing). The merge is homogeneous, so a steady frame's ticks sum to the
original's one merge. A slot stored on a later tick first pushes on the next frame; one cleared mid-frame leaves that
frame's push whole. The gate itself is still asked every 60 Hz tick (`PENDING_STANCE_RETRY_READING`), so a crouch can
be granted on the tick after the frame's first share has cleared it, a tick before the original's next frame.

### 8.6 Where the push runs (`OBSTACLE_PUSH_PATHS_READING`)

On the ground paths (`Walker.slideOrMove`): after the walk's or the plant's displacement, and after the floor
contact's push on a sliding floor -- the builder's order. Not in the air (the fall, the jump and the launch are
one-shots on top, so the outer gate has cleared the slot; a body airborne under no action is the gap), and not under a
traversal that owns the tick. The push is a displacement, never a velocity (as LATER 833 has the floor contact's).
A kept state (`saveState`) carries the slot and the frame's push; the wire carries neither, as it carries no other
private contact of the mover.

### 8.7 Against the captures (readings of r0004 on PCSX2, unscored; one machine each)

- **R4P-203** (PC 1, the guardwall on M51 slot 18, a vertical kept face; rifle word `+0xf74` 2, 3 trials a case).
  Square on and 30 degrees either way, a crouch or a prone pressed 6.18-6.72 u from the plane is refused and nothing
  moves. **Agrees**: with the rifle down both refusals clear the slot, so no push (held by `test/obstacleSlot.test.ts`'s
  capture block). 60 degrees either way both are granted. **Agrees** with the gate's reaches (11.2 and 9.03 x 1.2:
  the ahead segment passes the face at those distances), and a granted gate leaves the slot clear.
- **Not explained by this row**: after those grants the feet moved -- prone 5.9 -> 8.0 u (peak 9.2) and 6.26 -> 5.75 u;
  crouch 6.15 -> 7.7 u and 6.20 -> 9.37 u (peak 9.70). By the transcription the slot is clear there, so the push is not
  ResolveWallContact's; the transition clips' roots, the prone size class's segments and the weapon line are the
  candidates, none read here. **One coincidence is recorded and not relied on**: the last case's peak, 9.70 u from
  6.20, is within 0.02 u of ONE frame of the slot's push from 6.20 (6.20 + 0.6 x 5.80 = 9.68) -- what a crouch refused
  with the envelope not at 0, a little under 60 degrees, would show before its grant. The capture read neither the slot
  nor the envelope, so it settles nothing either way: §8.8 (a). **Settled against the coincidence by the rig's capture
  (b), 2026-12-14 (§8.10)**: in the same -60 degree crouch `+0x113c`, the normal at `+0x1130` and the envelope
  `+0x1160..+0x116c` read 0 in every frame, 3 of 3 -- the slot is never set there, so that travel is not its push.
- **R4P-203's 37 degree bank** (normal y about 0.80; rifle word 1): prone granted with no extra push, 3 of 3. It does
  not test the flat-contact rule (the press landed about 12 u short of the bank's foot, outside the ahead segment; a
  refused prone clears the slot in both builds anyway). A crouch pressed rifle up at the foot of a 46-50 degree face
  would.
- **R4P-201** (PC 4, M51 slot 5's rock face; 2 trials a case): a blocked prone and a blocked crouch, rifle down, are
  dropped and never granted later. **Agrees** with §8.3's cleared slot; the drop itself is the stance gate's row.
- **The walk-into numbers are not this row's.** R4P-203's rest distance (6.18 u square on) and slide speeds, and lead
  L103's stand-offs (5.5-8.0 u), are a WALKER's: the slot is written only by the stance gate's caster, so a walker
  who presses no stance has no stored plane and ResolveWallContact does not run for it. Item 2's "stand-off 13 -> 12"
  and L103's "a SEAL's push off a wall ahead engages over a shorter span" are, as read here, the distance at which a
  refused crouch's push lets go. What holds a walker 6.18 u off a face is the segment pass and the weapon line
  (research 217 s2, research 281), outside this row.

### 8.8 What would settle it

(a) On r0004, the guardwall, per frame: `+0x113c`, the normal at `+0x1130`, the envelope `+0x1160..+0x116c`, `+0xf74`,
`+0x374`, `+0x174` and the feet -- a crouch pressed square on with the rifle UP (after a shot, inside its hold), and
the R4P-203 -60 degree crouch again. Expected by this reading, rifle up and square from 6.2 u: the slot set at the
press, the feet at 9.68 then 11.07 u on the next two frames, the rifle word 0x12 from the first push, the crouch
granted once the ahead segment clears. **(a) was captured on 2026-12-14 and this expectation is WITHDRAWN for a tall
face: §8.10 -- the body is not at 6.2 u when a crouch can be pressed with the rifle up.** (b) The same press with a second wall under 5 u behind the body: the push held,
the request dropped when the envelope reaches 0, about 0.5 s in. (c) A crouch pressed rifle up at the foot of a face
between 46 and 50 degrees: refused, no push (r0001 would push).

### 8.9 Tests

Viewer `test/obstacleSlot.test.ts`: a transcription unit test of the two functions (7 cases), the mover on a synthetic
wall and bank (8 cases: the push's frames 9.68 and 11.072 u and the grant, the stored normal, the prone and flat
clears, the outer gate, a placing, a query, a kept state's replay), and the R4P-203 rifle-down cases (2). 16 of 17 red
at `72e6e863f5`, 17 green with the build. Since: the push held (§8.10), the mover cases pin the store and the clears;
Codex C59 (1) added the one-sided face (the first FRONT face stored, a back face alone storing nothing: 2 of 2 red at
`7eb0386e2e`) and C59 (3) the resolve's clears under the hold (12.5 and 11.9 u cleared, 11 u kept: red at
`b3f609d5c1`, green with `505083b1ee`), C67 (3) the clear held to the frame's end (asserted at every multi-tick frame's
closing tick: red at `f12d398707`, green with `2834e5705c`). Source-contract and capture-reading tests; no capture is
scored.

### 8.10 The rig's captures (a) and (b), and what they say of this row (2026-12-14; reading; unscored)

PC 1, r0004 on one console, M51 slot 18 (the guardwall, its normal (0.983, 0, -0.184)), per frame, 3 trials alike a
case; a side poller read `+0x113c`, the normal at `+0x1130`, the envelope `+0x1160..+0x116c`, `+0xf74` and `+0x374`
beside the probe's own columns (the two readers are not atomic within a frame). Readings from a capture of the
original; nothing scored; the record is private on the rig, read here through the rig's line.

**(a) Rifle up (a shot), square at the wall, then a crouch press.**
- The shot's frames: `+0xf74` 0x02 -> 0x11 for 3 frames -> 0x01 held (never 0x12); the envelope words become 0.1 /
  1e5 / 0.5 and the time left; **the feet leave the wall with no stance asked**: 6.18 -> 10.57 -> 14.08 -> 15.77 ->
  16.06 u over 4 frames.
- The crouch press, about 4 frames after the shot: the request `+0x374` reads 1 from then to the case's end, 2.4 s on;
  the posture stays 0 (action 1); the normal at `+0x1130` holds the wall's from the press on; `+0x113c` reads the hit's
  collider word and 0 in alternate frames.

**What moves the feet is not the slot.** Nothing on the raise's path writes the request or the slot (the raise request
`r0004:0x005e7600`, D4:L536416-536458, writes the state `+0xf74` and the envelope alone), and the applier's ask of a
request equal to the stance runs no caster (§10.1). The displacement builder's last block is the weapon line
(D4:L455225-455284): for a body whose controller's vtable +0x2c answers (the port reads it as a local human's,
research 426 s3), with no slide speed and off the turret's set, it casts the held weapon's line, and on a hit calls
`r0004:0x0054ebf0` then `r0004:0x0054e8d0` (D4:L455275-455281; r0001 `FUN_00549f30`, `FUN_00549c30`). Both read the
weapon's two points over the moved feet, `+0x14a0` and the firepoint `+0x14b0` (D4:L454507-454508,
D4:L454385-454386), and both do nothing while the raise envelope's eased weight is under 0.5 (D4:L454534-454538,
D4:L454387-454389). Over 0.5, on a face steeper than `max_slope`: the first takes the part of the weapon that lies
past the hit's plane, plus 0.3 along the weapon, and adds the plane's normal x 0.85 x that part's depth along the
normal to the frame's displacement (D4:L454522-454557); the second adds the normal x 0.85 x the depth of the
firepoint, then of the other point, while each is still behind the plane (D4:L454392-454418). The fixed point is the firepoint 0.3 u in front of the wall: the body held where its raised
muzzle just clears. **That is LATER 1578 (the weapon line's wall push), read there in outline and captured there
(IQ-241C: a still, rifle-up body pushed out to rest 14.05-14.15 u from a face on MP2); it is not built in the port**,
whose body does not move when the rifle comes up at a wall (LATER 1578's probe, LATER 681's page run). (Since: built
and HELD, §11.5 -- the port's body still does not move.)

**The slot behaves as transcribed.** It is first written in the crouch press's frame, by the gate's caster (§8.1) --
the capture's normal appears one sample before the request reads 1, which two readers that are not atomic within a
frame allow; the record's row order would confirm it. With the feet 16.06 u out the plane lies past the push's limit:
ResolveWallContact pushes nothing and clears the slot (`t` >= 1.2, D4:L454669-454671); the next frame's caster stores
it again. So the flag alternates as the poller catches it before or after the builder, **no push is made, and so no
rifle-lower is asked** -- `+0xf74` never reads 0x12, as captured.

**Why the crouch is not taken.** The outer gate passes (read whole: `r0004:0x0055a4d0`, D4:L458780-458786, is a mask
test of the top entry's flag word against 0x40, and `r0004:0x0058d6b0`, D4:L486378-486397, asks for 0x11, 0x13 or 0x19
on top; action 1 is the looped stand). The refusal is the caster's: its reach ahead is 1.2 x the level length of the
SAME firepoint offset (`+0x14b0`, `+0x14b8`; D4:L457701-457707). With the rifle up that offset is about the rest
distance less 0.3, 15.8 u, so the reach is about 18.9 u, past the 16.06 u the body rests at: the caster meets the
wall every frame, the rifle is up, the request is kept (row 4's keep, §10.1). By the reading it is dropped when the
envelope reaches 0. **Inferred, not measured**: the capture did not read `+0x14b0`; the port's
`CROUCH_GATE_REACH_READING.stand` is 9.03, measured on the port's rifle-down pose, a reach of 10.84 at every weight.

**(b) Rifle down, 60 degrees off the wall, a crouch press: granted** (posture 1 and action 17, then 18), the feet 6.13
-> 8.09 -> 9.65-9.70 -> 9.37 u, `+0xf74` 0x02 throughout, the slot, its normal and the envelope 0 throughout. Agrees:
a granted gate clears the slot and nothing of this row moves the body (§8.7's coincidence is settled against).

**What follows for the build.** In the captured case the port's row 1 does what the original does not: from 6.2 u it
stores the face, pushes the body to 9.68 and 11.07 u and crouches it (`test/obstacleSlot.test.ts`'s first mover case),
where the original's body stands 16.06 u out with the request pending. The push's arithmetic is right and its place is
wrong without two things the port lacks: the weapon line's wall push (LATER 1578), which decides where a rifle-up body
is when the gate is asked, and the caster's reach read from the firepoint as posed. Where the slot's push can run in
the original at all -- the plane within 12 u of the feet with the envelope over 0 -- is a face the weapon line does
not hold the body off: one lower than the weapon's line and higher than the gate's segment (7.8 u over the feet), an
oblique one, or the frames while the weight is under 0.5. None of those is captured. So this section's author
recommends the push stay out of `next` until LATER 1578's push, the posed reach and the rifle's lower (§8.4) are
built, and the request's drop (§10) land without it; the main controller rules.

**The ruling (the main controller, R2548 (4), 2026-12-14).** Row 1's build does not land: the push is held
(`OBSTACLE_PUSH_READING` 'held' -- `Walker.slideOrMove` applies none of it; the slot is still stored by the applier's
caster and cleared by the gate, read by nothing that moves the body), the transcription stays here as a reading, and
row 4 lands without it. **The resolve's clears are not held** (Codex C59 (3) and C67 (3), 2026-12-14; reading, pending review):
ResolveWallContact clears the slot at `t` >= 1.2 (D4:L454669-454671) and after a push whose square is under 0.01
(D4:L454665-454667) whatever becomes of the displacement, so the port runs it once a frame on both ground paths and
withholds only its push (`Walker.obstaclePushed`). *Was*: under the hold the call was skipped, so a face the feet are
12 u or more from -- reachable by a prone body asking to crouch with the rifle up, whose reach is 15.09 -- stayed stored
for good (`test/obstacleSlot.test.ts`, "the push held, ResolveWallContact still clears ..."). **And a clear stands to
the frame's end**: the applier's caster runs once a frame, in the SEAL's PreTick (`CZSealBody` vtable +0x14, r0001
`FUN_00551ec0`, which calls the applier `FUN_00552d60` at D:L418609; r0004's twin `0x00557080` calls `0x00557f20` at
D4:L457313), and the builder in the Tick after it (+0x18 `FUN_00550ef0`, whose +0x28 call at D:L418458 is
`FUN_0054d9a0`): the frame's task list calls every object's +0x14 at priority 1.0 (D:L50922; D:L145122-145124) before
every +0x18 at 4.6 (D:L50925; D:L145103-145105), and r0004's list has the same priorities (D4:L55738, D4:L55741). So
nothing stores the slot again until the next frame's PreTick. The port asks the gate on every 60 Hz tick
(`PENDING_STANCE_RETRY_READING`), so it marks a frame whose resolve cleared the slot (`Walker.obstacleResolved_`) and
its later ticks store nothing (C67 (3)). *Was* (C59 (3)'s build): the next tick's ask stored the face again and a
multi-tick frame's closing tick left it set. The source settles the call order only (stored in PreTick, cleared in
Tick); the capture (a)'s alternating flag is CONSISTENT WITH it -- a poller sampling between the two in some frames and
after both in others -- but the poller's phase within a frame was not measured (the two readers are not atomic, above),
so the capture does not show it (Codex C75). **Owed when the push is rebuilt behind LATER 1578** -- row 1's second reader's findings (Codex
C55, 2026-12-14), none built now:
- F1, the order: the builder slides the displacement against the other bodies first (D4:L455169-455171; r0001
  D:L416574-416576) and merges the slot's push last (D4:L455211-455224); the applied push ran before `Walker.move`'s
  own slide, so a body close behind could take it away.
- F3, the rifle's lower: every push asks the rifle down (`r0004:0x005e7600` with 2, D4:L454652; read whole,
  D4:L536416-536458: the fall from where the envelope is, its linear weight under 0.99 times the slot's out time) and
  re-seeds then zeroes the controller's lowering countdown unless it is the "no timer" -1.0 (D4:L454653-454664; the
  float at r4 0x659358 reads -1.0 in both images). §8.4's "0.5 s" holds only from a full raise. It needs the page's
  raise told (`Play`'s `WeaponRaise`), not the mover alone: the mover's envelope follows the command's raise state.
  The capture (a) agrees in the negative: no push, no 0x12.
- F4, the stored face: the hull's hit is one-sided (research 281 s4.3), so the face handed to SetObstacleHit is one
  met from in front of its own normal; the build stored the nearest hit of either side with its normal turned.
  **Built since** (Codex C59 (1), 2026-12-14; §8.2): both segments take the one-sided crossing, which also keeps a
  back face from refusing -- and so from dropping -- a request (`test/stanceRefusal.test.ts`, `test/obstacleSlot.test.ts`).
- F5, the cached share: a frame's push kept for its later ticks must die with its frame -- the room's dropped backlog
  (`Walker.elapse`) and the page's victory catch-up (`Walker.advanceVictory`) both pass a frame with no movement tick
  of the ordinary kind.
- F7, the kept-state test: built with this hold's re-pin (the slot read back before any tick). **It cannot check
  nonzero travel while the push is held**: nothing moves the body off the slot, so the replay of a pushed body is owed
  with the push's rebuild, not shown here; and the R4P-203 60-degree grant case ends at the press -- the capture's travel
  after those grants (§8.7) is not this row's and is not measured by it (Codex C59, F7; 2026-12-14).
(F2, the request left pending under a refusal, is row 4, §10; F6, the three source claims, is in §8.1.)

Wanted from the rig, case (a) again: the two weapon points `+0x14a0..+0x14a8` and `+0x14b0..+0x14b8`, the weapon
line's slot `+0x1140..+0x115c`, and `+0x258` per frame (expected: the firepoint's level length rising to about 15.8
over the raise; each frame's step 0.85-corrections of its depth past the wall; `+0x258` bit 1 set while the line
meets the wall); and a crouch pressed rifle up at a face 8 to 10 u tall (expected: the slot set and steady, pushes of
0.6 x (12 - d), `+0xf74` 0x12 from the first, the crouch taken as the rifle comes down). (Since: run as the legs L1
and L3, §11.8 -- with the pistol, whose weapon line rests under 12 u, the slot's push is seen on two frames at this
section's values.)

## 9. The ground path: the floor contact and the walk-off probe (R0004-MOVER row 2, 2026-12-14; reading, pending review; part (e) built, §9.5)

The ledger's rows SetFloorContact `r0004:0x005b6a60` and UpdateAirborneFromFloorHit `r0004:0x005a0850` (items 13 and 1
of §3; lead L69). Read in both exports by this section's author; nobody has re-read it. **Nothing was built: the row
was stopped under parity clause 7** (§9.3), and no constant named -- until the main controller's ruling R2551 took part
(e), the prone step-down's push, which is built (§9.5, re-read at the source by its builder); (c) waits, (d) needs
nothing.

### 9.1 What r0004 does

- **The record.** `actor+0x1100..+0x1118` with the set flag `+0x111c`, written by SetFloorContact `r0004:0x005b6a60`
  (D4:L508553-508575) exactly as the obstacle slot is (§8.1): no hit clears it, and so does a hit whose normal's y is
  over cos `max_slope` (D4:L508562-508564); r0001's `FUN_005b0c10` (D:L467321-467340) stored every hit.
- **Who stores a hit.** Two callers: the steep floor's block (D4:L455848, D4:L455861; the port's
  `STEEP_FLOOR_CONTACT_READING`, research 217 §2.8) and **the walk-off probe** `r0004:0x0054f580` (D4:L454744-454782;
  r0001 `FUN_0054a8b0`, D:L414474 on, the same line for line): from the feet lowered 2.5 (D4:L454760) it takes the
  frame's displacement across the ground (D4:L454761-454762; a displacement whose square is under 0.1 is made 5 long,
  D4:L454764-454766), and casts one level segment from the feet + that displacement back to the feet - half of it
  (the scale -1.5, D4:L454769; the cast D4:L454775), with the body's own collision switched off for the cast; a hit goes
  to SetFloorContact (D4:L454779). It is the face under the lip the body has just crossed, met from outside.
- **Who runs the probe.** UpdateAirborneFromFloorHit `r0004:0x005a0850` (D4:L497287-497349), called with the down
  probe's floor hit by the probe's handler (`r0004:0x005b6200`, D4:L508326). For a body not yet airborne
  (D4:L497304), neither remote (the controller's vtable +0x34, D4:L497312, D4:L497324) nor in the state
  `r0004:0x005806f0` answers for (not read):
  1. the floor `ground_touch_distance` (the dynamics table's `+0x14`) or more under the feet: the body goes airborne,
     the snap flag (`+0x1061` bit 0) is cleared, and the probe runs (D4:L497305-497317);
  2. else, the floor more than a margin under the feet -- **3.5, prone 3.0** (D4:L497327-497329; r0001 5.0 and 3.0,
     D:L456303-456305): the probe runs (D4:L497331-497332). This is the twin's one change.
  A landing clears the record (D4:L497338-497347).
- **The handler's clear.** Straight after that call the handler, when the snap flag is set, puts the feet on the floor
  and, **for a body that is not prone, clears the record** (D4:L508328-508341); its miss branch clears it too
  (D4:L508322). The snap flag is set on every ordinary grounded frame by the altitude function (r0001 `FUN_0059afd0`
  D:L456356-456361; research 217 §2.8 holds that read and the frame's order).
- **What reads the record.** The displacement builder's floor push (D4:L455171-455210; the port's steep-floor push):
  the builder picks `distance` -- prone `max(7, |8 x the back axis . n|)` (D4:L455187-455201), else 6 (D4:L455205-455208)
  -- and hands it to `r0004:0x0054f3a0`, which makes `t` (D4:L454712-454713) and raises the displacement to the face's
  normal x `distance x (1 - t) x 0.7` while `t` is under 1 (D4:L454714-454734): the gain is the callee's, not the
  builder's (Codex C59 (4); corrected 2026-12-14).

### 9.2 What follows from it (inferred from the reading; nothing measured)

- (a) **A walk-off** (case 1): the face under the lip is stored on the take-off frame and nothing clears it until the
  landing, so through the fall the builder pushes the body out to 6 u from that face's plane. r0004 stores it only when
  the face is steeper than `max_slope`. The port has none of this: `Walker.groundEndpoint` takes off and `Walker.fall`
  meets walls only by its segments.
- (b) **A step down** (case 2), standing or crouched: the probe's hit is stored and then cleared by the same handler
  call, on every frame the snap flag is set. So, as read, **the margin's change from 5.0 to 3.5 moves nothing a
  standing or crouched walker meets on an ordinary grounded frame**; it would matter only on a frame whose snap flag
  is clear (the altitude function's other exits, not read).
- (c) **A step down, prone**: the record stands (the handler's clear skips posture 2), so a prone body stepping down
  more than 3.0 is pushed off the lip's face out to 7-8 u; the margin is 3.0 in both builds. Lead L69's capture (prone
  off MP6's 7.9 u shelf: the feet on the lower floor the next frame, no airborne bit, 3 of 3) read no push.

### 9.3 Why the row is stopped (parity clause 7: two readings)

The ledger has the row as "the walk-off probe on the ground path with the 3.5 margin". As read here the margin is the
inert part for a standing body ((b)), and what a player would meet is (a) and (c): the record carried through a fall,
and a prone body pushed off a lip -- both in r0001 as well, with r0004 narrowing them to steep faces. The two readings
ask for different builds, and no capture tells them apart: none reads the record (`+0x111c`) or the body's distance
from the lip's face through a walk-off. (a) also lands in `Walker.fall`, whose walls are held by capture-scored specs
(`test/m51DitchBlock.disc.test.ts`, `test/weaponLine.test.ts`); a push added there without its own capture would be a
guess beside them. Settled by, on r0004, per frame `+0x111c`, the normal at `+0x1110`, `+0x1061`, `+0x105e` and the
feet: (1) a standing walk off a ledge of 8 u or more with a vertical face (expected by (a): the record set on the
take-off frame, the feet leaving the face toward 6 u through the fall, the record cleared at the landing); (2) a
standing walk down a 4 u step and a 6 u step (expected by (b): the record never set at a frame's end, no push -- and
the same on r0001, where the ledger's reading expects a difference between 3.5 and 5.0); (3) a prone crawl off a 4-8 u
step (expected by (c): the record set and kept, the body pushed out to 7-8 u from the face).

### 9.4 The rig's captures (c), (d) and (e), and the port beside them (2026-12-14; readings; unscored)

PC 1, r0004 on one console, M51, per frame, 3 trials alike a case; the record `+0x111c`, its normal at `+0x1110`,
`+0x1061` and `+0x105e` read beside the feet. Readings from a capture of the original; read here through the rig's
line. The port's side is one run of the `Walker` at a synthetic geometry of the same heights (a flat top, a vertical
face, a flat floor; a throwaway unit run, 2026-12-14, not kept as a test).

| the case | the original | by §9.2 | the port today |
|---|---|---|---|
| (c) a standing walk off a 10.8 u ledge | at the edge frame the record set, its normal the face's (0, 0, -1), `+0x105e` 0x09 -> 0x29; next frame `+0x1061` 0 -> 0x02; a fall of about 9 frames; at the landing the record cleared, `+0x1061` 0x04, `+0x105e` 0x09 | **(a) agrees**: stored on the take-off frame (D4:L497305-497317), cleared at the landing (D4:L497338-497347) | takes off on the edge's tick and falls 21 ticks; it keeps no record, and nothing pushes it off the face through the fall |
| (d) a standing walk down a 5.0 u and a 6.43 u step | the body drops in ONE frame; the record never reads set, `+0x1061` stays 0, `+0x105e` stays 0x09; only the normal at `+0x1110` changes, on the drop frame | **(b) agrees**: the probe runs and writes the record, the same handler call clears its flag (D4:L508328-508341); no push, never airborne | the same outcome: the feet on the lower floor in one tick, never airborne |
| (e) a prone crawl off a 5.0 u face | the record set with the face's normal on the drop frame or one before; the 5 u drop in one frame WITH a forward push of 5.6-7.1 u; the body 7.2-7.6 u clear of the face within 2-3 frames; the record stays set; never airborne | **(c) agrees**: the handler's clear skips a prone body, and the floor contact's push takes it out to `max(7, abs(8 x back . n))` (D4:L455180-455201) | the 5 u drop in one tick with NO push: the body crosses the face at its crawl's 0.18 u a tick |

**So the three captures fit this section's reading, each in its own case, and none fits the ledger's** ("the walk-off
probe on the ground path with the 3.5 margin" as what a standing walker meets): at a standing step of 5.0 u and of
6.43 u -- both over 3.5 -- the record is not left set and nothing is pushed, (d). What the captures leave for a build:
1. **(e), the prone step-down's push** -- the record kept for a prone body and the floor contact's push out to 7-8 u.
   It is in both builds; r0004 keeps it for steep faces only (§9.1). The port has the push's arithmetic for a steep
   floor under the feet (`STEEP_FLOOR_CONTACT_PRONE_READING`) and no record from the walk-off probe. This is the part
   a player meets, and it is measured: 7.2-7.6 u, 3 of 3.
2. **(c), the record through a fall** -- stored and cleared as read; whether the falling body leaves the face toward
   6 u is still unmeasured (the rig's line gives no level track through the fall), and the port's fall is held by
   capture-scored specs (§9.3).
3. **(d)**: nothing to build; the port's outcome is the original's.
The capture adds one thing nothing here reads: going prone at (e)'s spot moved the feet about 3.9 u before any crawl.
Whether row 2 is built, and which part, is the main controller's ruling (§9.3's stop stands until it). *Ruled (R2551):
(e) is built, §9.5; (c) waits on a capture of the feet's level track through the fall; (d) needs nothing.*

### 9.5 The prone step-down's push (row 2's part (e); built 2026-12-14 on the ruling R2551; reading, pending review)

A second builder's uncommitted draft (a stash on `agent/r4-mover`) was taken as unreviewed and re-read line by line at
the source; two of its choices did not hold there and are corrected below (the probe's origin, the margin's height).

**What r0004 does** (each line re-read at the source for this build; r0001's twins where named):
1. *The frame's order.* The post-tick loop runs every object's slot +0x20, then, object by object, its slot +0x24 and
   its slot +0x10 (D4:L153155-153160; r0001 D:L145065-145071). The SEAL's +0x20 is the move (r0004 `0x00555800`, the
   move `0x0054cf30` at D4:L456516, the down probe queued at the moved feet), its +0x24 the take (r0004 `0x005556d0`,
   the handler `0x005b6200` at D4:L456462), its +0x10 the sync of the actor's feet `+0x1c..+0x24` from its node
   (`r0004:0x002a0120`, D4:L152924-152932; r0001's table holds `FUN_0029ec20` at +0x10, research 251 §12.5 -- not in
   the r0001 export, but 0x130 after `FUN_0029eaf0` as r0004's sync is after its twin `0x0029fff0`). The move sets the
   node only (D4:L454188-454193; no +0x10 call in D4:L453471-454212). **So at the take the actor's `+0x1c` still holds
   the frame's start**: where the last take snapped the feet.
2. *When the probe runs.* In the take, UpdateAirborneFromFloorHit `r0004:0x005a0850` compares the floor the probe found
   -- its own height, `param_2 + 4` -- plus a margin, **3.5, prone 3.0**, with the feet `+0x2e4`, which the last take's
   snap wrote as the floor plus its soil's offset (D4:L508337-508339): under them, the walk-off probe runs
   (D4:L497318-497332), unless the controller's vtable +0x34, `IsRemote`, answers (D4:L497324) or `r0004:0x005806f0`
   does -- the top motion's `UseVelY` (§9.6: carried by no stance transition or prone clip). r0001 the same with 5.0 and 3.0
   (`FUN_0059ad30`, D:L456296-456310). A floor of the ground touch or more under the feet takes the other branch
   (D4:L497305-497317: airborne, the probe run there too) -- (c), not built.
3. *The probe* `r0004:0x0054f580` (D4:L454758-454779; r0001 `FUN_0054a8b0`, the same): from `+0x1c..+0x24` lowered
   2.5 (D4:L454758-454760) -- the frame's start, by 1. -- it takes the frame's displacement `+0xf44`/`+0xf4c`
   (D4:L454761-454762), which the move wrote back after the walls (D4:L453834-453836; zero for a stuck move,
   D4:L453843-453845), made 5 long along itself when its square is under 0.1 (D4:L454764-454766; a zero one stays zero,
   `0x003264b0` D4:L228423), and casts ONE level segment from the start plus it to there plus -1.5 x it
   (D4:L454768-454770): **from the frame's end back to half a frame behind its start**, so it spans the frame's lip
   crossing at any speed. The cast is GetIntersect on the look-ahead's record (`DAT_0045f750`, D4:L454775; the
   look-ahead's at D4:L453966) with the body's own collision off (D4:L454771-454777); a hit goes to SetFloorContact
   (D4:L454778-454779), a miss writes nothing.
4. *What is kept.* SetFloorContact `r0004:0x005b6a60` (D4:L508553-508575) stores the hit unless its normal's y is over
   the dynamics table's `+0x18`, cos `max_slope` (0.6428, §8.1), when it clears the record (D4:L508562-508563):
   **"steep" is a face 50 degrees or more from level.** r0001's `FUN_005b0c10` (D:L467321-467340) stores every hit.
5. *The take's clear.* Straight after, on a frame whose snap flag is set, the take puts the feet on the floor plus its
   soil's offset, writes that to `+0x2e4`, and clears the record **unless `+0x174` is 2, prone** (D4:L508328-508341;
   r0001 `FUN_005b0420`, D:L467106-467120). The take's miss clears it in the branch with `DAT_0040a390` set
   (D4:L508312-508322, the clear D4:L508322) -- the port's put-back: the byte is 1 in the image and running (IQ-120,
   Q108-PC2; research 86, L253 / R4P-240, LATER 1437), so the put-back clears the contact (`groundFrameMove`; Codex's
   read of `agent/correction-converges`, the fifth: kept, it pushed a prone body put back at a strip's end on every
   frame). Research 382's "the first branch" predates that reading.
6. *The push.* While the record stands the displacement builder (D4:L455172-455210; r0001 D:L416577-416614) takes the
   feet plus the frame's displacement so far (D4:L455177) and a distance -- prone `max(7, abs(8 x the back axis . n))`
   (D4:L455180-455201, the back axis the actor matrix's third row normalised), else 6 (D4:L455208) -- and calls
   `r0004:0x0054f3a0` (D4:L454698-454734): a level segment from those feet to `distance` x the normal back
   (D4:L454703-454711), `t` the record's plane's place on it, unclamped (D4:L454712-454713: `FUN_002881b0` (r0004,
   D4:L138664) gives the plane's offset, minus the normal . the record's point; `FUN_00288140` (r0004, D4:L138653-138655)
   gives the segment's parameter at that plane, (-offset - n . start) / n . (end - start), with no clamp and no test of
   the denominator -- read for `floorContactPush`'s `t`, which a moved body behind the plane takes under 0);
   under 1 the displacement is raised on x and on z, by sign, to the normal x `distance x (1 - t) x 0.7`
   (D4:L454714-454734). Nothing there clears the record.
So a prone body that crawls off a face over 3.0 u high (and under the ground touch) keeps that face, and every frame
after is pushed out of it toward 7-8 u: 0.7 of what is left of the distance each frame. The record goes when the body
stops being prone (the next take), at a landing (D4:L497338-497347), at the body's making (D4:L458548), or when a later
probe's hit replaces it.

**The build** (`viewer/src/mover.ts`, `PRONE_STEP_DOWN_READING` `{ margin: 3, lower: 2.5, scale: -1.5, still: 5,
stillSquare: 0.1 }`). `Walker.stepDownProbe` is the take, asked at a walked frame's end (`groundFrameMove`'s frame-end
decision, a floor taken and the body still grounded) with the frame's start (`groundFrom_`, where the last frame end
left the feet: the port's `+0x1c` and `+0x2e4`) and the frame end's floor pick's own height (`groundEndpoint` keeps it):
not prone, the record is cleared; prone and that floor plus 3.0 under the frame's start, the probe is cast from the
frame's start with the frame's move as it ended (the walls already met, as `+0xf44` is written back) and its hit kept
when steep (`obstacleKept`, the same test) or the record cleared when flatter. `Walker.walkOffHit` is GetIntersect's
pick as `lookAheadHit` makes it (LATER 1712's first crossing; the nearest, a tie the later), before that function's
slope and material tests and with no floor left out -- a copy, so `lookAheadHit` (another lane's part tonight) is not
edited (LATER 2634). `Walker.floorContactPushed` makes the frame's push on the frame's first tick from the feet as the
frame's displacement would leave them and gives each tick its share, a share spent once on its own frame's ticks in
order (the 60 Hz bridge of `OBSTACLE_PUSH_TICKS_READING`); `floorContactPush` is the transcribed arithmetic. It runs on
the ground path that is not sliding, after the body contact and before the obstacle slot's (held) push, as the
builder orders them (§9.7). One change
outside the record and its push: `frameWalls`' prediction of the frame's move (the walls met once a frame, LATER 1194)
ran each tick's change since the last tick on to the frame's end -- the speed ramp's -- and the push's share falls by
0.7 from one frame to the next, so on a frame's first tick it predicted a move back into the face just left, met it
within the prone fan's 8 u, and showed the tick standing (a frame of 1.57 u became 0.78). The ramp's change is now
taken on the walk's own move (`floorTickPush_`, the tick's share of the floor push, held level over the frame); with
no record nothing there changes (LATER 2634 for the obstacle's push). The record, the
share and the floor's height are plain fields of the walker, so a kept state (`saveState`) carries them; the wire
carries none. Cleared at a placing (the body's making) and at a take-off (below).

**Named, not built** (in `PRONE_STEP_DOWN_READING`'s row): the record through a FALL (§9.2 (a), the capture (c):
the port clears it at the take-off, so a landing finds none, as r0004's landing would leave none); the probe's gates
and the queue's player gate as §9.6 reads them (the port runs the probe for every body whose frame ends on the walk's
path); the climb's clear (§9.6); the steep floor's own writes
of the same record (D4:L455848, D4:L455861) -- the port's sliding push (`STEEP_FLOOR_CONTACT_PRONE_READING`) keeps no
record, so a prone body with a step-down record that reaches a sliding floor keeps the step-down face, and the push
does not run while it slides; the back axis's tilt (the port takes it level from the yaw, as the steep floor's push
does); the probe on paths that end no walked frame (an AI's corrected step, a glide, a traversal that owns the tick).

**Against the captures** (readings of captures of r0004 on PCSX2, one machine each, unscored).
- *(e)*, the rig's slot 25 (§9.4; M51 `basillica_model/g119`, a 5.0 u face at z 3400, 3 of 3): standing 7.0 u from the
  face, going prone, crawling about 0.15 u a frame; the first reading after the drop 5.6-7.1 u out, 7.2-7.6 u within
  2-3 frames, the record still set, never airborne. By the arithmetic, square on (distance 8), with `c` the crawl a
  frame and `p` where the lip falls in the drop's frame (0 to `c`): 0.7 (8 - c) + 0.3 p clear a frame on (5.50-5.54),
  then 0.91 (8 - c) + 0.09 p (7.15), then 0.973 (8 - c) + 0.027 p (7.64) -- one push frame or two in the rig's first
  sample, as its 5.6-7.1 says. The port on a synthetic top, face and floor, set up as the capture was (7.0 u out, the clip
  leaving the feet 3.63 u from the face): 0.03 u clear at the drop's frame end, then 5.51, 7.15 and 7.64, then the crawl
  (7.79, 7.94) -- inside 5.6-7.1 a frame on and 7.2-7.6 two and three frames on within 0.15 u (one frame of the crawl:
  the rig's samples are not the game's frames), the face kept with its normal, never airborne
  (`test/proneStepDown.test.ts`).
- *B90* (scan B90-L392-PC3, r0004 asserted, MP6, a 7.9 u shelf, the full crawl about 0.37 u a frame; read per frame in
  the atlas's feel-movement recheck, MV-B08: shelf 1's z steps -0.36, -5.19, -1.56, -0.47, then 0.37 a frame; shelves
  2 and 6 -5.32, -1.60, -0.48; 3 of 3). The arithmetic gives 0.7 (8 - c - p), 0.21 (8 - c - p), 0.063 (8 - c - p):
  5.09-5.34, 1.53-1.60, 0.46-0.48 for `p` 0 to `c` -- shelf 1 is `p` about 0.21, shelves 2 and 6 about 0.03. The port,
  from four starts a quarter of a frame's crawl apart (`p` 0.167, 0.077, 0.354, 0.264): 5.226 / 1.568 / 0.470,
  5.289 / 1.587 / 0.476, 5.096 / 1.529 / 0.459, 5.159 / 1.548 / 0.464, then 0.367 a frame -- each inside B90's within
  0.7 c, 0.21 c and 0.063 c (the lip's phase, which the reading leaves free).
- **What B90 settles that (e) cannot: the probe's origin.** At (e)'s crawl the displacement's square is under 0.1, so the
  cast is 7.5 u long and meets the face from either end of the frame. At B90's (0.137) it is cast on its own length:
  from the frame's START (1. above) it spans the lip every frame; from the frame's END (the draft's choice) it would
  meet the face only when the lip falls in the frame's last half -- about half the crossings, where B90 has 3 of 3. The
  source and B90 agree on the start.

**Going prone at (e)'s spot moved the feet 3.9 u before any crawl** ((1890, 3407) -> (1888.49, 3403.43)): **not this
push.** The push reads the record and nothing else (D4:L455172-455176), and the rig reads the record first set on the
drop's frame or one before -- clear when the body went prone, 7 u from the face; the steep floor's block, the record's
other writer, needs a floor steeper than `max_slope` under the feet, and the top is flat. It fits `Stand -> Prone`'s
own root travel: `ACTION_CLIPS.standToProne.travel` is (-1.59, -3.41) in the body's frame (the disc's `MOTION_P.ZAR`
keys), 3.76 u, against the capture's (-1.51, -3.57), 3.88 u, facing -z. The port plays it (the test's set-up does, and
the crawl starts where the clip leaves the feet). Nothing to build; the 0.12 u between them is not looked into.

**What it reaches, and the room.** Any prone body that crawls off a drop over 3.0 u (its floor's own height) and under
the ground touch whose face under the lip is 50 degrees or steeper -- a kerb or a stair's riser over 3 u, a crate's or a
low wall's edge, a roof's or a ledge's lip under 8 u -- is put about 7.6 u out over the next three frames instead of
creeping off at the crawl; while the record stands (until it stops being prone) that face keeps pushing a prone body
that comes back within 7-8 u of its plane. Untouched: flat ground, a drop of 3.0 u or less, every standing or crouched
body (the capture (d)), a lip whose face is flatter than 50 degrees. Page and room run the one `Walker`: the room's
players and its bots (they crawl through the same tick) take the push -- the bots as the player does, which r0004's AI
may not (§9.6: the down probe's queue asks `IsPlayer`); a hostage moves by `glideAi` (a corrected step outside the
walk's frame) and never runs the probe, so none is pushed (whether r0004's hostage body does is not read). No wire
change.

**Tests.** Viewer `test/proneStepDown.test.ts`: the names and the push's arithmetic (transcription); the capture (e)'s
set-up and B90's four starts against their readings (capture-reading tests on a synthetic geometry; nothing scored); the
record's life (standing up, a placing, a kept state); and the controls -- flat ground, kerbs of 3.0 and 2.0 u, a
3.4 u grass kerb (the margin on the floor's own height), the capture (d)'s standing and crouched steps, a face flatter
than `max_slope` -- which hold without the build too. Red at `5a11766a30` (9 of 14: 4 by behaviour, 5 on the missing
names), the 5 controls green there; 14 green with the build. Since §9.6: going prone at an edge (pinned), the 8.0 u
boundary (red at `a7360814f5`, green at `00bf36ab67`) and the 7.99 u control; `test/proneUseVelY.devdisc.test.ts`.

### 9.6 The fresh review of `cd7373fbad` (PASS WITH FINDINGS) and what was done with its later findings (2026-12-14)

The review (`reads/review-r4-prone-cd7373fbad.md` in the planning mail; a fresh session, both exports re-read) held
the seven claims of §9.5. The main controller promoted L1 and L2 to this head; L3-L6 and the nit are filed here.

**L2 -- going prone at an edge: the original pushes there, as read; no code changed.** The probe's second gate
`r0004:0x005806f0` (D4:L479737-479748, read whole): the action stack at `+0x1c0` (`r0004:0x0055a4a0`), its top
(`r0004:0x0028d570`), that entry's motion record (`+4`), its `+0x4a` bit 4 -- which the `motion.rdr` loader sets from
the flag `UseVelY` (r0004 D4:L139152-139157, the string at 0x41ada0; r0001 D:L131390-131396, 0x3ef9f0). The altitude
function branches on the same gate (`r0004:0x005a0af0` D4:L497380-497386: without it, the snap flag on a grounded
frame). Read off the disc's `RUN/READERC.ZAR` `motion.rdr` through the repository's readers (`@s2u/archive`
`parseRdr`; `test/proneUseVelY.devdisc.test.ts`, a dev-disc test): `UseVelY` is ABSENT on `seal_stand2prone`,
`seal_p_stand2prone`, `seal_crouch2prone`, `seal_stand2crouch`, `seal_p_stand2crouch`, `seal_prone`, `seal_p_prone`,
`seal_prone_crawl`, `seal_prone_turn`, `seal_prone_lstrafe` and `seal_prone_rstrafe` -- on none of the 34 prone records
of the 398 (the loader `FUN_002889b0` sets bit 4 from the field's presence, an empty list; the gate reads it at
D4:L479745-479747); the reverses (prone to crouch or stand) are no records of their own, the forward clips played
back. Present on 28 records: the climbs, hangs and
ladders (`seal_step_up`, `seal_climb_over`, `seal_stand2ladder`, `seal_stand2hang`, ...), which the port plays under a
traversal that owns the tick, where no walked frame ends; and the two knock falls (`seal_fallforward01`,
`seal_fallbackwards01`), under which r0004 neither probes nor snaps -- the port's knock hold is not checked against this
gate (LATER 2633). So under `Stand -> Prone` r0004 probes and pushes as on any walked frame -- that is what the gate
supports, as read; the ENDPOINTS are the port's (Codex C88 (4)): the walker as the page and the room build it, with the
disc's per-frame root samples (`loadSimClips`), standing 1, 2 or 3 u from a 5 u face, facing it, then prone ends 8.149,
8.141 and 8.000 u out, the face kept, never airborne (`proneStepDown.test.ts`). These are PORT results pending a
measurement of the original (LATER 2633's capture); the first pin's 9.680, 8.598 and 8.000 came from a walker with no
root samples, the clip's travel spread evenly, and were wrong as evidence. The
stance word reads prone from the frame the request is taken: r0004's request handler `r0004:0x00557f20` gives a prone
request the prone push (`r0004:0x00586c10`, D4:L457589, D4:L457594) and then `r0004:0x005874d0(actor, 2)`
(D4:L457600), whose first act is the actor's vtable +0x90 with 2 (D4:L483359); r0001 the same (D:L418875-418896,
D:L442697), its +0x90 `FUN_0058a6b0` (research 251's table), which writes `+0x174` (D:L446814-446824 through
`FUN_0028dfb0`, D:L135230-135235) -- so every take under `Stand -> Prone` reads `+0x174` 2: the margin 3.0, the record
kept. That r0004's +0x90 is r0001's `FUN_0058a6b0` is UNVERIFIED (the r0004 export has no vtable data). The disc's file
is what the readers read; whether r0004's update replaced `READERC.ZAR` is not checked here.

**The queue's player gate (found beside L2).** The down probe's queue `r0004:0x005b6620` returns before queuing a probe
when `+0x1061` bit 3 is set, and when `+0xe1` bit 0 is clear unless the controller's +0x2c answers (D4:L508422-508436).
The atlas's r0001 table names +0x2c `IsPlayer`: `CSealCtrl` and `CSealCtrlSquirm` 1, `CSealCtrlAi` and `CRemoteCtrl`
0 (`docs/atlas/data/r0001/data/vtables-OVL2-p1.jsonl`; research 199 §12). So an AI SEAL's take, and its walk-off
probe, runs only on a frame something set `+0xe1` bit 0 (ten writers, not traced): whether r0004's AI is pushed off a
lip is NOT read. The port's bots crawl through the player's tick and are pushed as a player is (the room's bots stand
in for players): a choice the original does not settle, named `PRONE_STEP_DOWN_BODIES_READING` `'every-walked-body'`
(§7; declared, read by no code, the behaviour unchanged), its evidence LATER 2633's capture of an offline AI.

**L1 -- the ground touch's boundary: fixed.** r0004's take goes airborne at `floor + ground_touch_distance <= feet`
(D4:L497305), only its other branch reaching the margin's probe. The port took off only past it (`groundEndpoint`,
`rise < -8`), so a drop of exactly 8.0 u stayed a step down and was pushed 5.51 / 7.15 / 7.64 u. Now `<=`, and with it
the in-between tick's hold (`groundFrameMove`'s `drop`: else the tick takes the lower floor mid-frame and the frame end
never sees the drop) and the unwedge's no-fall test (an adaptation that never pushes off an edge into a fall). Red at
`bfe85d6489`, green at `00bf36ab67`; no existing pin moved (walk 186, fallLedge, fallDrop, physics, airFloorProbe,
bridgeWedge 40, the dev-disc ground and edge tests).

**L3 -- the climb's clear.** `r0004:0x00586110` (the climb's start) ends in SetFloorContact(body, 0) on every path
that does not return early (D4:L482957; research 217 points at it). The port has no clear there and needs none today:
a prone body is offered no climb or ladder, and a body that is not prone has its record cleared at its next frame
end. Named (LATER 2633), so a later prone climb does not inherit a record.

**L4 -- the 60 Hz share is named**: `FLOOR_CONTACT_PUSH_TICKS_READING` `'frame-share'` (§7), with the review's
measure of its cost (a three-tick push frame's first step 5.422 u against 5.474; three frames' total 7.591-7.638
against 7.642).

**L5 -- vtable +0x34 is `IsRemote`** in the atlas's r0001 table (`CRemoteCtrl` r0001:0x005e6260; `CSealCtrl`,
`CSealCtrlAi` and `CSealCtrlSquirm` share r0001:0x00544200, which answers 0: research 181); r0004's table not checked.
The port runs no `Walker` for a remote body (the page shows others from snapshots), so the gate has nothing to miss.

**L6 -- the kept face's plane is unbounded.** `floorContactPush` has no bound, as `r0004:0x0054f3a0` has none
(D4:L454712-454714): the record is a plane. Scenario (the review's): after the push a prone body crawls 64 u past the
face's END, where the lower floor is open, turns toward the plane, and is held 8.2-8.4 u short of it for 200 frames;
stood up for two frames it crosses. As read that is the original's too, and it is the push's most visible effect, but
no capture covers it. Owed (LATER 2633): a capture of a prone body, after a step-down push, crawling back toward the
face's plane beside the face's end (per frame the feet and `+0x111c`).

**Nit.** The probe's still threshold is the float 0.099999994 (D4:L454764); the port's 0.1 differs by 6e-9 in a squared
length, noted in `FLOOR_CONTACT_PUSH_TICKS_READING`'s doc, not modelled.

### 9.7 Codex C88 on `ff9013bd20` (FAIL, four before landing) and what was done (2026-12-14; reading, pending review); the third delta of `8abc30cf08` (items 6-10, 2026-12-15)

1. **The body contact before the push.** r0004's builder `r0004:0x00552790` runs the floor search `0x00553be0`
   (D4:L455155), the body contact `0x00554730` on the frame's displacement (D4:L455169-455170, under `DAT_0045d481`),
   the floor contact's push (D4:L455172-455210), then the obstacle slot (D4:L455211-455224). The port pushed first and
   slid after (`Walker.move`'s `pushApart`), so a prone body lying in the way replaced the push with an outward step
   (two prone bodies at a lip: 0.036 u clear where 5.6-7.1 is read). Now the walk's ground tail slides first, pushes,
   and `move` does not slide again (`parted`); every other caller of `move` is unchanged. That order is r0004's ONLINE
   one: D4:L455169 runs the body contact only while `DAT_0045d481`, the network game's byte, is set. Offline r0004 runs
   it from the task `body_collide_tick` (`r0004:0x005544c0`, under the byte clear, D4:L455912), registered at 4.65
   after `entity_tick` at 4.6 (D4:L55741-55742; the post-tick move at 6.0), so offline the push comes first and the body
   contact acts on the pushed displacement (`FUN_005544c0`, D4:L455912-455934; registered by `FUN_001ec480`,
   D4:L55741-55742). The port takes the online order: right for the room and for the page that predicts it (network
   games; a reading -- that `entity_tick` reaches this builder is inferred, not traced); a disconnected page has no
   other bodies, so the order is moot there; an offline two-body run of this walker is not the original's order and
   claims no parity (Codex C88b). The steep floor's branch of `slideOrMove` still pushes first and slides after
   (LATER 2633).
2. **The fall from the frame's start.** r0004's take compares the floor plus 8 with `+0x2e4`, the feet the LAST take
   wrote (D4:L497305; the margin D4:L497331), never a mid-frame position. The port's frame end compared with where a
   tick between frame ends had snapped the feet: a frame stepping 1 u down on its first tick and 7 more on its closing
   tick stayed grounded. `groundFrameMove` now keeps what this frame's own snaps did to the feet (`groundFrameDrop_`),
   and the frame end's take-off (`groundEndpoint`'s `fromY`), the held tick's drop test and the walk-off probe measure
   from the frame's start; a writer outside the walk (a correction's `dy`, a test's lift) moves the start with the body.
3. **The page's correction** (a browser adaptation, OT.R27; no original). The contact and its frame's pending push are
   not on the wire. `Walker.reconcileFloorContact`, called by `WalkMode.nudge` and the replay's `rerunFrom` after
   their shift, keeps both only while the corrected feet stand in front of the contact's plane -- where r0004's body
   that keeps one always stands -- and drops both behind it. Tested: the nudge back onto the top (no push after it),
   a small correction past the lip (kept), a respawn and a reconnect's resume (cleared by the walker's reset);
   placements and reseats reset too; the replay of sent commands takes the same call, held by its own test since (a
   Prone cover knock re-running the kept crawl after the room's nudge back onto the top). Codex C88b (3) found the
   rest: the net client spreads a correction under 24 u over six ticks, and the pending push could drive the feet out
   between the installments; and a replay laid only the SUMMED shifts, so opposite corrections could revive a contact
   the first dropped. Now the client tells the walk the whole correction when it hears it (`NetWalk.correctionHeard`,
   before its first installment), which judges the contact at the feet the whole correction will leave
   (`reconcileFloorContact`'s `ahead`); and a correction that drops the contact marks every kept command
   (`contactDropped`), so a replay from any of them lays the contact back dropped (*superseded by items 8 and 9 below:
   the contact is set aside, not dropped; the client tells the pending correction at every change*). Tested: six installments no longer
   push the prone body off (the contact dropped); two opposite corrections then a replay keep the contact dropped; the
   client tells it whole. *Corrected (the second delta of 183b433128, FBL-1):* this item said a smoothed correction's
   RISE onto a higher floor, taken back between its installments by the walk's own floor, "waits on the room's next
   corrections". It does not: the next corrections are taken back the same way and the page never rises (the reviewer's
   runs: 240 ticks, 119 corrections, a prone page under a 5 u top never at y 5; on next's sources too, so older than
   this row; under a 12 u top a crouched page too). Now the walk tells the client when a correction's rise is one its
   floor pick would take back (`Walker.riseTakenBack`: the destination's floor, picked from the whole correction's
   height, lies above what the pick reaches from a frame's share of the rise, two of six installments), and the client
   lays THAT correction whole, every other correction spread as before (*superseded by item 9: the rise is held*); whole rather than stood (a reseat) because a
   nudge is a translation that keeps the clip, stance and speed. Held through a real NetClient and WalkMode
   (`test/proneStepDownNet.test.ts`): under a 5 u and a 12 u top, prone, crouched and standing, the room's acks 0 and 6
   behind, the page at the room's height within 24 ticks and kept there (red on next's sources for prone and, under
   12 u, crouched); the six-installment case's height restored.
4. **The transition's endpoints are the port's.** §9.6's 9.680 / 8.598 / 8.000 u came from a walker with no root
   samples (the clip's travel spread evenly). With the disc's per-frame root samples, as the page and the room load
   them (`loadSimClips`), going prone 1, 2 and 3 u from a 5 u face ends 8.149, 8.141 and 8.000 u out: PORT results,
   pending a measurement of the original (LATER 2633). The comment that `UseVelY` is on the climbs and ladders only
   is corrected: 28 of the 398 records carry it, the climbs, hangs, ladders and both knock falls, and none of the 34
   prone records (`FUN_002889b0` D4:L139152-139157 sets bit 4 from the field's presence; `FUN_005806f0`
   D4:L479745-479747 reads it).
5. **The frame start through corrections and placings** (Codex C88b (2)). A correction that moved the body's x or z
   made the next ground tick restart the frame and zero the frame's own snaps, so a sideways nudge landing after a
   1 u step measured the rest of the descent (7 u) from the snapped feet and stayed grounded where the room falls 8;
   and a placing on the same column kept the old frame's snaps. Now the snaps stay counted through the frame's restart
   at a moved body (a correction carries the frame's start with the body) and are zeroed at the frame's end, at a
   placing (`reset`) and at a take-off. Tested: the sideways correction mid-frame falls; the same-column placing steps
   down 7 u. *Then (the second delta of 183b433128, FBL-2):* a knock put the body in the air without a take-off, so the
   frame's drop rode the flight and, the frame's restart now keeping it, a landing read a 1 u kerb as 8 u (16 of 1,120
   knocks after a 7 u step); a traversal's hand-back (`setAirborne(false)`) carried it too. r0004 rewrites the feet
   `+0x2e4` all through its air states and at a landing (D4:L497522-497583), so no reference outlives a flight. Now the
   drop ends wherever the body leaves the walk's ground path: a take-off and a knock's flight (`leaveWalkedGround`, the
   floor contact with it), a traversal's hand-back, a mount, a death, a placing. Tested: the pinned knock (K 6, vz
   -17.5), the 1,120-knock sweep at 0, the hand-back on the step.
6. **A death keeps no floor contact** (the third delta of 8abc30cf08, B2). A death ended the frame's drop but kept the
   contact, so a prone body killed one tick into its push slid 5.2 u further as a corpse, page and room. r0004's take
   clears the record for any stance word but prone (`r0004:0x005b6200`, D4:L508340-508341) and a death writes 8 there
   (research 368 s0), so the record goes at the take after the death; the port clears it at the death itself, through
   `leaveWalkedGround` (the drop, the contact, its frame's push) -- at most one frame earlier than the take (`set dead`).
   Whether r0004 pushes a body dying mid-push for one more frame is UNREAD: its builder `r0004:0x00552790` (D4:L454964)
   is reached only through a pointer, so the frame between the death and the take is not traced (LATER 2633). And a
   corpse keeps the port's prone stance word where r0004's is 8, so the take itself clears for a corpse too
   (`stepDownProbe`; the second reader of `d2af430fb1`, (3): a body killed before it crosses, carried over the lip by its
   transition's root, stored a fresh contact and was pushed to 8.0-8.1 u). Tested: the corpse moves < 0.01 u; the corpse
   carried over the lip stores none.
7. **A correction's rise is no descent** (B3; a browser adaptation, OT.R27). A correction laid mid-frame moved the
   body and so the frame's start (`groundFrameDrop_` measured the frame's own snaps only from the feet), so a +1 y
   correction laid on a 1 u step counted the step twice: the page alone fell 7.2 u with a 'hard' landing, its sound and
   54-73 ticks apart from the room at 100-250 ms (the reviewer's hand-laid L2-A). Now the walker counts, AT EACH LIFT a
   correction lays (`shiftGroundHit`), the part of it that undoes the frame's own descent still standing then
   (`groundFrameUndone_`; mail 10559 (5): the order kept -- totals of the lifts and the snaps read a lift to 15 then the
   frame's own snap to 14 as undone and measured from 14), and the frame's start is the feet less its own snaps less
   that part (`frameStartY`): a lift that undoes a step the frame took never adds to a fall, a lift beyond it is the room's real height (the other
   second reader of `d2af430fb1`, (A): a correction or a replay's shift standing the body on a top, then a walk off its
   far edge, falls from there; before, the page read 0 u and stood 15 u lower), and a lowering one carries the start
   down with the body. It ends where the drop ends (the frame end, a placing, leaving the walked ground, and a LANDING:
   `forgetFrameHeight`; r0004 rewrites the feet the take measures from at a landing, `+0x2e4` D4:L497338-497347 -- the
   second reader of `d2af430fb1`, (2): a +1 u correction laid in flight was kept as the first grounded frame's lift, so
   9 of 40 landing points ran off an 8 u top with no take-off). The replay lays the kept state back with the corrections since through the same call
   (`rerunFrom`, `shiftGroundHit`): before, it shifted the body and the air path's last hit but not the ground path's,
   so a replay read the same lift as a descent and a missed frame end put the body back under the correction. Tested:
   the reviewer's spawn sweep (24 spawns) with the lift laid live and through a replay: no case falls.
8. **A contact set aside comes back** (B4, B5; OT.R27). A correction that put the feet behind the contact's plane
   dropped it, and C88b (3)'s marks kept it dropped for every kept command, so when a later correction stood the feet
   in front again (the room crossed after all) the room pushed and the page did not (17 of 27 ticks, 6.1 u). Now the
   contact belongs to the body's state: behind its plane it is SET ASIDE (`floorContactAside_`, pushing nothing), in
   front it is in force, judged again at every correction and every pending change (`reconcileFloorContact`, at the
   feet the whole pending correction will leave), and every kept state carries its own, so a replay judges each kept
   command's contact at its own shifted feet (`rerunFrom`; the marks `contactDropped` are gone). Any write by the walk
   itself (the walk-off probe, a stance word other than prone, a placing, leaving the walked ground) clears the one set
   aside (`setFloorContact`). Tested: back onto the top then the opposite (the contact back, the page pushed out with the
   room, kept through a replay); a replay whose summed shift puts the KEPT feet behind the plane while the current feet
   stay in front sets the kept contact aside and does not throw the body out (B5: the replay's reconcile, red on its
   mutant). **Judged at the acknowledged command too** (the second reader of `d2af430fb1`, (1)): the client's error is
   the acknowledged command's, while the feet now have moved on since (the push among it), so the client tells the walk,
   at every ack heard and before it lays a correction, the room's feet at the ack and its own prediction there
   (`NetWalk.correctionRoomAt`, `Walker.judgeFloorContactAt`): the page in front of the contact's plane there and the
   room behind it -- the room had no contact there -- sets it ASIDE, marked as the ack's (`floorContactAckAside_`): the
   page's own feet do not lay it back, a later ack with both in front does (the blind reader of `00d4c01446`: dropped
   outright, a room crossing a few commands later held a contact the page, down on the lower floor already, never
   stored again); the ordinary lag (the page crossed after the ack) keeps it in force. Mail 10559 and its fix read: only
   the NEWEST ack heard judges (an older one overtaken on the line says nothing against it); the page's side is its
   walker's own feet as the command was sent (`Sent.body`, never shifted by later corrections); a mark is lifted only
   with the face itself behind the room's feet (`faceBehind`, the probe's cast back to the plane: a room round a finite
   face's end never met it), while a contact in force stays in force with the room anywhere in front of the plane (the
   push is the plane's); and the newest ack's decision is kept page-level (`floorContactAckJudged_`) and laid on a
   rewind's restored contact of the same face (`layAckJudgement`). Tested: the reader's case (the
   ack's feet 0.1 u past the lip, the room 1 u inside, the page pushed out since: kept and pushed on before), the lag's
   control, and the mirror (the page 0.3 u ahead, the room crossing a frame after the ack: the contact differed on
   554 / 545 ticks at lags 6 / 15 before, none now). Not driven: the reader's later crawl back toward the face -- a prone
   body at rest does not crawl back in the test harness.
9. **The rise is held, not laid whole** (B1; OT.R27; the approved cut). FBL-1 laid a correction whole when the walk's
   floor pick would take its rise back from a frame's share; the threshold missed a band just under it (prone 4-4.5 u,
   crouched 9-9.5, standing 17-17.5: 20 of the reviewer's 273 runs never at the room's height in 300 ticks), and its
   opposite laid a walkable ramp's rise whole (a pop; 1 of 968 prone runs on MP72). Now the client tells the walk the
   correction it has yet to lay whenever it changes (`NetWalk.correctionPending`: heard, before each installment,
   merged, and zero wherever the client drops it -- a respawn, a placing, a resume, a reseat, LATER 528's replay drop,
   told by a rewind BEFORE its ticks (`rerunFrom`, the blast's knock included; the second reader of `d2af430fb1`, (4):
   told after them, every replayed tick held for the correction the client then discarded) -- or gives the walk back), the walker keeps it page-level (`correctionAhead_`, out of kept states, `KEPT_SHARED`; the
   walker never writes it, the room never tells one), and its floor pick asks the question the walk will answer: if the
   floor the pending correction will stand the feet on (picked at its destination from the feet plus its rise) lies
   above the feet while the walk's own pick here would lower them or find none, the feet are HELD at their height that
   tick (`correctionHold`): moved across at it (walls taken there), grounded, no step down, no take-off, no drop
   counted, on the room's floor's normal and polygon word, and the take reads that floor. The installments carry the
   feet up; a rise with no floor above it holds nothing. `riseTakenBack`, the whole lay and the `share` argument are
   gone. Tested (`test/proneStepDownNetSweep.test.ts`, `test/proneStepDownPending.test.ts`, through a real NetClient and
   WalkMode against a twin room mover): the reviewer's edge sweep (273 runs) and the integer sweep (300) with no run never
   at the room's height; converged and stays; the field following the client at every change and drop and through a
   2,000-tick random walk; the held tick grounded, a jump in it from the held height, the reviewer's L2-A and L2-B under
   the cut; the face stopping the body at the held height and the far edge ending the hold; no hold over 8 ticks (six
   installments and the next snapshot); a field-0 walker stepping tick for tick as one with the hold cut out (the room).
10. **What a correction or a rewind can leave behind: the walk's state, piece by piece** (the third delta's table).
   "Kept" is whether `saveState` carries it (every field not in `KEPT_SHARED`); "nudged" is what `WalkMode.nudge` does to
   it (and the replay's shift, `rerunFrom`, does the same since item 7).

| State | Kept | Nudged | Cleared where | Held by |
|---|---|---|---|---|
| The frame's own snaps (`groundFrameDrop_`) | yes | no (a height change, not a place) | the frame end, a placing (`reset`), leaving the walked ground (take-off, knock flight, death), a mount (`mountTake`), a traversal's hand-back (`setAirborne(false)`), a landing (`land`): `forgetFrameHeight` | C88 (2), C88b (2), FBL-2's knock sweep and hand-back |
| The part of the frame's correction lifts that undid its own descent (`groundFrameUndone_`, item 7) | yes | taken at each lift, up to the descent standing then (`shiftGroundHit`; the replay's shift too); a lowering leaves it | with the drop (`forgetFrameHeight`; a landing too, item 7) | B3's live sweep and replay sweep; the second readers' (2) and (A) |
| The ground path's last hit (`groundHit_`) | yes | shifted (`shiftGroundHit`; the replay's since item 7) | reset at a moved body's next ground tick (`groundFrameMove`), a landing, a placing | CORRECTION-UNDER-FLOOR's tests; B3's replay sweep |
| The kept state's shift at a replay (`rerunFrom`: the corrections laid since the kept command) | -- | laid on the body, the air path's last hit and, since item 7, the ground path's last hit and the lift (`shiftGroundHit`); before, not the ground path's: the replay read the corrections since as a descent | -- | B3's replay sweep (red at 6a0b63e6b3) |
| The frame's start on the ground (`groundFrom_`) | yes | no: an x/z correction restarts the frame at the next ground tick (its x/z only are read; its height is `frameStartY`'s) | the frame end, a take-off | C88b (2)'s sideways correction |
| The held move between frame ends (`groundHeldX_/Z_`, `groundLastMove_`, the raw sums) | yes | no: an x/z correction's restart throws it away (the reviewer's L-c, older than this row) | the frame end, the restart | **gap**: L-c, LATER 2633 |
| The step-down's floor (`endFloorY_`, which the take's margin reads) | yes | no (the floor's own height, rewritten at every frame end; a held frame end writes the room's floor) | rewritten each frame end | the prone step-down's cases (§9.5); (3)'s held tick |
| The floor contact (`floorContact_`) and the one set aside (`floorContactAside_`, item 8) | yes | judged, not moved (`reconcileFloorContact`): in force in front of its plane, aside behind | `setFloorContact`: the walk-off probe, a stance word other than prone, a placing, leaving the walked ground, a death (item 6), a corpse at the take (item 6), a frame end's put-back (item 5); and an ack the room stood behind it at sets it aside, marked (`floorContactAckAside_`, kept; a later ack the room crossed by lifts it; `judgeFloorContactAt`, item 8) | B2, B4, B5, C88 (3), C88b (3); the second readers' (1), (3), the fifth |
| The contact's frame push (`floorFrame_`, `floorTickPush_`) | yes | dropped when the contact is set aside | its frame's end or a tick out of turn; with the contact | C88b (3)'s six installments |
| The contact at a traversal's hand-back and a turret take | -- | -- | **not cleared** there (`setAirborne(false)`, `mountTake`) | **gap**: the reviewer's L-b (unreachable today: no prone body climbs or mounts), LATER 2633 |
| The airborne bit and the air path (`inAir`, `airFrom_`, the air hit) | yes | the air hit shifted in x/z (`shiftAirHit`); a moved body restarts the air frame | a landing, a placing, a reseat | LATER 890's tests; (3): the hold never sets it |
| The stance and its transition | yes | no (not a place) | the stance's own paths | the stance suites (a correction touches neither) |
| The client's pending correction (`correctionAhead_`, item 9) | **no** (`KEPT_SHARED`: during a replay's ticks and after, the one pending now) | told by the client at every change, never written by the walker | zero wherever the client drops it or gives the walk back | `proneStepDownPending.test.ts` |
| The hold's flag (`heldForCorrection`) | yes (a record of the last tick) | no | each ground tick, leaving the walked ground, a placing | the sweeps' hold bound |

11. **The rise the walk takes itself** (the hub run at `fc7629e346`; OT.R27). The hold kept a rise the walk would take
   back, but a rise the walk takes ITSELF -- its own pick standing the feet on the floor the correction carries them to,
   within its step -- was then laid again by the client's later installments: an overshoot the walk took back and, with
   the room's acks 12 behind, a lasting cycle of small height corrections (stand 5: the page at 5.091, then 0.1-0.3 u
   corrections at every snapshot; crouch 12 alike). Now the walk counts min(that raise, the pending rise less what it
   took) (`Walker.riseTaken_`, page-level) and hands it over once (`NetWalk.correctionRiseTaken`); the client takes it off
   the correction still being spread before it records the command's prediction (`absorbRise`) and tells the walk the
   rest. The pending rise has TWO holders, the client's remainder and the walk's taken-not-yet-handed; their invariant,
   at every command: the rise as heard = what the client still owes + what it laid + what the walk took (nothing laid
   twice, nothing lost), held by the 2,000-tick property in `test/proneStepDownPending.test.ts`; a replay keeps its own
   takings out (`rerunFrom`, tested). The cycle is named in `test/proneStepDownNetSweep.test.ts` (after the page reaches
   the room no height correction over 0.02 u for 300 ticks).
12. **What this row does NOT cure: a still page's spread its own walls take back** (OT.R27; the main controller's split
   after the fourth delta of `f207e91d8f`). Removing FBL-1's whole lay left the cases where the WALK, not the floor pick,
   takes a still page's spread back: on MP72 a railing pushes a crouched or standing spread's x back every tick, so the
   page rocks between two places 2.6-2.9 u short of the room and stays there while it stands still. That is the port's
   netcode on next's sources too (a page told nothing behaves the same), and its cure is game-wide -- how every still
   page's blocked correction resolves, on every map and stance -- so it is its own row, CORRECTION-BLOCKED-CONVERGES
   (`agent/correction-converges`): two designs of a guarantee were built here and withdrawn (a walk estimate that fired in
   ordinary walking; the room's next snapshot judged against the page's newest feet, which laid a fall or a knock's flight
   back up its path: the fourth delta's G1). This row claims what B1 claims: every still RISE correction reaches the room
   and never pops (the ramp and the reviewer's MP72, MP2 and MP6 candidates), and of the eight cases behind the nine
   reds the hub run at `fc7629e346` named (MP6's prone case both missed and popped), each ends exactly where a page told
   nothing ends and pops no more than it -- pinned to where next's own sources leave it (the fifth read: the six railing
   cases stuck 2.58-2.92 u off) -- or at the room and staying (MP6's prone case, where LATER 2666's platform pop is laid
   down by the room's later corrections; MP6's crouched start is restless: the walls rock it 0.5 u every tick before any
   correction, the walk's own), so it makes none worse (`test/proneStepDownHoldMaps.test.ts`).

13. **The harness, and what it did to the reviewer's numbers** (the hub runs at `0c333e7fef` and `18fbd69a62`). The twin
   room ticked with no command number, so its game frames ran a tick out of phase with the page's (the room's mover numbers
   each tick, `net/moverSim.ts:185`): through it the room stored a floor contact a tick after the page and left a step a
   tick apart. `Twin.follow` numbers its ticks now. The reviewer's L2-A and L2-B through both twins (ticks more than
   0.25 u apart after the hand-laid correction; acks 6 and 15 behind):

   | Sources | Twin | L2-A | L2-B |
   |---|---|---|---|
   | `8abc30cf08` (before B3, B4) | numbered | the page FALLS (15 / 17 ticks airborne, 7.2 u); 18 / 35 ticks apart | 18 / 26 ticks apart, 6.1 u |
   | `8abc30cf08` | old (unnumbered) | falls (13 / 17 ticks); 49 / 37 apart after the correction, and 18 apart before it | 17 / 27 apart |
   | head | numbered | no fall; 0 / 0 | 0 / 0 |
   | head | old | no fall; 37 / 11 apart (the phase alone) | 11 / 11 apart (the phase alone) |

   So B3 and B4 were real: through the numbered twin the previous head falls 7.2 u and lags 6.1 u behind the room's push;
   the old twin's phase added to the reviewer's counts (L2-A's old twin was 18 ticks apart before any correction) and is
   all that remains of them at the head.

| More state (items 11-13) | Kept | Nudged | Cleared where | Held by |
|---|---|---|---|---|
| The rise the walk took itself, not yet handed (`riseTaken_`) -- the pending rise's second holder | no (`KEPT_SHARED`; a replay's own kept out) | no | handed to the client at every command (`takeCorrectionRise`) | the ledger property; the rewind test |
| The stored wall and climb contact (`contact_`, `StoredContact`) | yes | no (a world point: a correction or a replay leaves it where it was stored) | dropped by `holdContact` past 24 u, behind its normal or faced away (D:L468957-469005), at a placing, when a store replaces or clears it (`storeContact`) | **gap**: no test after a correction; the climb's offer reads it (`storeContact`'s slot branch); a correction or a whole lay of up to 24 u leaves it behind (the fourth delta's T1) |
| The ground retry counters (`groundRefusals_`, `groundIdle_`) | yes | no (counts of refused frame ends) | a frame end that finds a floor; the idle frame after `GROUND_RETRY_REFUSALS_READING.refused` refusals | **gap**: no test after a correction (a corrected body's refused frame ends count on; the fourth delta's T1) |
| A descent the walk takes back (a lowering lifted back onto the floor it left) | -- | -- | **not covered**: no hold and no take-back count for it | **gap**: the reviewer's sweep turned downward (destination floors 0.2-8 u under the feet) would find one |

Its later comment, the walk-off and look-ahead casts' duplicated first-hit and tie selection, is LATER 2634.

## 10. A refused stance request is dropped (R0004-MOVER row 4, 2026-12-14; reading, pending review)

The parity ledger's row CanChangeStance `r0004:0x00558080` (PARTIAL; lead L56; §4's finding). Read whole by this
section's author in the r0004 export (D4:L457618-457770) beside r0001's `FUN_00552ec0` (D:L418914-419016), with the
applier that calls each (`r0004:0x00557f20`, D4:L457571-457615; r0001 `FUN_00552d60`, D:L418867-418911); nobody has
re-read it: **reading, pending review**. One capture of the original bears on it, R4P-201 (§10.5), unscored. Under
OT.R97 the port follows r0004 in every mode; r0001's rule is kept as a "superseded" name only.

### 10.1 What r0004 does

The applier asks the gate every frame with the request `+0x374`, pending or not (D4:L457579), and on 1 runs the
handler of the request **as the gate left it** (it reads `+0x374` again, D4:L457581). The gate, branch by branch:

| the branch | r0004 | r0001 |
|---|---|---|
| the outer test: the top neither looped (the play's flag 0x40) nor a stance transition | the slot cleared (D4:L457636); then the prone peek's rule (§2.2): posture 3 under "Prone peek left" or "right" (D4:L457638-457645) -- a body whose controller's vtable +0x34 answers 0 and that is IN WATER OVER 2 DEEP (`r0004:0x0058a240` answering 0: it answers 1 out of water or at 2 or less, D4:L484689-484693) has **the request written crouch** (`+0x374` = 1), the peek left (`r0004:0x00582e60`) and **1** returned (D4:L457646-457657); a body whose vtable +0x34 answers NON-ZERO and whose request is not prone, the peek left and **1** (D4:L457659-457662); otherwise 0, the request untouched (D4:L457769). *Was*: "0, the request untouched" for the whole branch (Codex C59 (4)), then the water condition reversed (Codex C67 (4)) | 0, nothing touched (D:L418927-418930, D:L419015) |
| the inner test: `r0004:0x0057f0f0` answers, or the state is 7 | 0, nothing touched (D4:L457666-457667) | the same, as part of the outer test (D:L418930) |
| prone, `Stand -> Crouch` (0x11) on top | 0, untouched (D4:L457669-457672) | the same (D:L418932-418935) |
| prone from stand or crouch, the caster (11.2, 8.0, `step_height` x 0.5) meets a face | **the request written back to the stance** (D4:L457675), the slot cleared (D4:L457676), 0 | the slot cleared, 0; the request untouched (D:L418936-418940) |
| prone, a local body the water refuses (`r0004:0x0058a240`, D4:L484684-484694: in water over 2 deep) | in a network game, from stand or crouch: the request written back, **1** (D4:L457683-457688); else 0, untouched (D4:L457689) | 0, untouched (D:L418945-418947) |
| prone from stand or crouch otherwise | 1 (D4:L457691-457693) | 1 (D:L418948-418950) |
| crouch, `Stand -> Prone` (0x19) on top | 0, untouched (D4:L457696-457699) | the same (D:L418953-418956) |
| crouch from stand or prone, the caster (the firepoint's reach x 1.2, or + 0.5 from prone; 7.0; `step_height` x 1.2) meets a face | the raise envelope's eased weight (`r0004:0x00287f10` on `+0x1160`) exactly 0: **the request written back** (D4:L457711) and the slot cleared (D4:L457712); 0 either way (D4:L457714) | 0, the request and the slot untouched (D:L418964-418967) |
| crouch, a local body `r0004:0x0058ae10` refuses (D4:L484996-485022: the set lacks `Crouch` or `Pistol crouch`, or water over 8.5) | in a network game, from stand or prone: the request written back, **1** (D4:L457721-457726); else 0, untouched (D4:L457727) | 0, untouched (D:L418973-418975) |
| crouch from stand | 1 (D4:L457729-457731) | 1 (D:L418976-418978) |
| crouch from prone | a remote body 1; headroom to the feet + 12, 1; else the request written back, 0 (D4:L457732-457745) | the same (D:L418979-418992) |
| stand | `Crouch -> Prone` (0x13) on top 0; from crouch or prone: a remote body 1; headroom to the feet + 19, 1; else the request written back, 0 (D4:L457747-457766) | the same (D:L418994-419012) |

So r0004 changes the request's fate in three places. (1) A prone the obstacle caster refuses is written back. (2) A
crouch the caster refuses is written back when the rifle is fully down, in the same branch that clears the slot; with
the envelope over 0 neither is written. (3) The two refusals of a local body in a network game are written back and
answered 1. (1) and (2) hold in every mode: neither is under the network flag (the byte r4 0x45d481 is read only at
D4:L457684 and D4:L457722, in (3); §4 named (3)'s two and the slot's clears, not (1) and (2)). The machine words
agree with the export, read here in both r0004 images (the PINE dump and the served decrypt, the same words): at r4
0x5584d4-0x5584e4 (the prone's branch, straight after the caster's answer) and at r4 0x558354-0x558364 (the crouch's,
after the envelope's compare with 0.0 at 0x558338-0x55834c) the state `+0x174` is loaded and stored as the byte
`+0x374` in the delay slot of the slot-clearing call, with no read of the network byte between. A request written back
is gone: the
next frame's ask is of the stance held, which every branch answers 0 for; nothing takes the stance later, and the
stance button's next press toggles from the stance held, since the press reads `+0x374` (r0001 `FUN_00594cf0`
D:L453351-453354, D:L453380-453384).

### 10.2 The build

`Walker.placeGate` (`viewer/src/mover.ts`) answers `reset` -- the request written back -- for a prone the caster
refuses and for a crouch it refuses while `FootPlant.raiseWeight()` is exactly 0, and `kept` for a crouch refused with
the envelope over 0. `Walker.retryStance` is unchanged in shape: `kept` returns with the request standing; any other
answer clears it. `StanceGate`'s `reset` now names both write-backs (no headroom, in both builds; an obstacle, r0004's)
and `kept` the one branch that is left. The gate's query (`Walker.stanceGate`) answers as the applier would and writes
nothing. The name is `STANCE_REFUSED_REQUEST_READING`; `STANCE_REFUSED_REQUEST_R0001` keeps r0001's rule, read by no
code.

What a player meets: a prone or a crouch pressed at a face with the rifle down does nothing, then or later -- the body
stays up after it walks clear, and the next press starts from the stance held. **In every stance-button mode**:
`Walker.placeGate` and `retryStance` read no `stanceSeparate`, so COMBINED (the second developer's mode) and the bots
drop the request exactly as SEPARATE does -- the original's gate reads no button mode (OT.R97: r0004 the specification;
H392's "Always the original's" for the stance push in every mode). Before, the port kept the request and
took the stance on the first tick the face was out of the caster's reach.

Who runs it: the page's walker and the room's (one `Walker`; the envelope on both is fed the command's raise state,
`TURN_SLIDE_RIFLE_UP_READING`), so a prediction and its room agree; a CPU seat presses on every command its stance
differs from the one it wants (`match/src/bots/matchBots.ts`), so a dropped request costs it nothing; the escortees
have their own gate (`match/src/hostageStanceGate.ts`). No state is added: the request (`pending_`) and the envelope
are in the kept state already (`Walker.saveState` copies every field), and the wire carries neither, as before.

### 10.3 The rifle-up crouch: kept, as captured; and row 1's push, held

A crouch the caster refuses with the envelope over 0 returns 0 before either write -- the write-back and the slot's
clear are both inside the weight test (D4:L457709-457713), the return after it (D4:L457714). So the request and the
slot stand and the applier asks again on the next frame (D4:L457579); once the caster misses -- which clears the slot
(D4:L454945) -- the gate falls through to "from stand: 1" (D4:L457729-457731) and the applier runs the crouch's
handler (D4:L457602-457605). **Measured (the rig's capture (a), §8.10; unscored): with the rifle up and the body
facing the guardwall, the request reads 1 and the posture 0 from the press to the case's end, 2.4 s on.** The port
does the same (`test/stanceRefusal.test.ts`, "a crouch refused with the rifle up keeps the request ..."), and takes the
crouch on the applier's first ask after the caster misses.

When the kept request ends without a grant: when the envelope reaches 0 while the caster still meets a face
(D4:L457709-457713) -- by the reading; the capture's 2.4 s is inside the raise's hold and does not reach it. In the
port that is the applier's first ask after the page's raise comes down (the command's raise state feeds the walker's
envelope, `TURN_SLIDE_RIFLE_UP_READING`).

**Row 1's push is held** (`OBSTACLE_PUSH_READING` 'held'; the ruling, §8.10): the slot the kept crouch leaves standing
moves nobody. Where the push could run in the original, it also asks the rifle down, which brings the kept request to
its drop or its grant; that returns with the push's rebuild (§8.10's owed list). **Where the port still differs from
the capture (a)**: the body's place -- the original's is held about 16 u out by the weapon line's push (LATER 1578),
the port's stands where it was -- and so which presses the caster refuses at all: the original's reach follows the
firepoint as posed (§8.10), the port's is the rifle-down 10.84. (Since: LATER 1578's push is built and held, §11.5; with
it applied on the provisional points the port's body rests 15.8 u out and its caster then MISSES, taking the crouch the
capture keeps refused -- `test/weaponLinePushMover.test.ts` pins it. Row 1's push stays held.)

### 10.4 Not built, named: the two online water refusals (`STANCE_WATER_REFUSAL_ONLINE_READING`)

r0004, a local body (the controller's vtable +0x34 answering 0) in a network game: a prone the water refuses, asked
from stand or crouch, and a crouch `r0004:0x0058ae10` refuses, asked from stand or prone, write the request back to
the stance and return 1. The applier then runs the handler of the stance the body already holds -- as read, the
stand's does nothing for a standing body (`r0004:0x005873c0`, D4:L483323-483324) and the crouch's nothing for a
crouched body it allows (`r0004:0x00586f90`, D4:L483220-483222); a prone body whose crouch was refused goes on through
the prone handler's own water rule (`r0004:0x00586c10`, D4:L483105-483132) -- raises the stance word's one-time bit
`+0x105f` bit 0 (D4:L457583, D4:L457603, D4:L457608; the port's `stanceTaken_`, LATER 414) and calls
`r0004:0x005874d0` with that stance (its vtable +0x90 call is not read, §2.1). Offline, and in r0001, 0 is returned and
the request stands, asked again each frame.

The port does neither. `Walker.retryStance` first asks `TickDriver.stanceFor`, which rewrites a deep prone to crouch
and a deep crouch to stand -- a remote body's path through the handlers (LATER 492) -- and the page's own press never
asks a deep request (`./stanceButton` `pressInWater`, the press's own table, r0001 `FUN_00594cf0`). Not built here
because which of the two bodies the port's one mover stands for at this test turns on vtable +0x34, which is not read
(§2.2), and LATER 492's standing reading already rules it the other way; and because the two differ only for a request
made before the water deepened or by a command the page's table did not make. Settled by naming vtable +0x34, and a
capture of r0004 online: a prone asked under a still reload as the water passes 2 deep, `+0x374`, `+0x174`, `+0x105f`
and `+0xf88` per frame.

### 10.5 Against the capture R4P-201 (r0004 on PCSX2, unscored; one machine)

PC 4, M51 slot 5's rock face, the body walked into it and at rest at (992.06, -146.53, 954.30); the rifle down by the
state's look (the envelope was not read); `+0x374` and `+0x174` read per sample; 2 counted trials a case (a third of
each ended in water and is not counted), the control 3.
- **A blocked prone** (the full press): the request and the posture read 0 in every row to the end, about 7 s after
  the press. **Agrees**: the write-back is in the press's own frame, so no sample shows the request at 2.
- **A blocked prone, then the stick back off the face** (about 0.8 s, clear of it): still 0 to 12.3 s. **Agrees**, and
  tells the builds apart: r0001's kept request would go prone as the caster cleared, as the port did before this row.
- **A blocked crouch** (the light press): 0 to the end. **Agrees** with the weight-0 branch. It says nothing of the
  rifle-up branch.
- **The control**, the same light press on open ground: the request and the posture 1, 3 of 3. **Agrees**.
- The earlier record STANCE-REFUSE-1675-r0004 (2026-12-03, a blocked prone with a 2.5 s tail) reads the same.
- **Limits.** One machine, two trials a case. The face's normal and the body's distance from it are not in the record,
  so the port's side is held on a synthetic vertical face at R4P-203's walk-into rest, 6.18 u square on
  (`test/stanceRefusal.test.ts`'s third block), not on M51's own face. The void trials' "prone becomes crouch" in
  water is the press's own table (LATER 492), not this gate.

### 10.6 What would settle it

(a) §8.8 (a), with `+0x374` read: a crouch pressed square on with the rifle up -- expected the request 1 through the
push's frames, then the posture 1. (b) §8.8 (b): the same with a second wall behind -- expected the request back to 0
when the envelope reaches 0, about 0.5 s in, the posture never 1. (c) A crouch pressed rifle up at a face between 46
and 50 degrees -- expected the request 1 and no push until the rifle comes down. (d) §10.4's online water case.

### 10.7 Tests

Viewer `test/stanceRefusal.test.ts`: the gate's answers transcribed (5 cases), the mover on a synthetic wall and bank
(9: the prone and crouch drops, the rifle-up keep for the capture (a)'s 2.4 s and its grant once the caster misses,
the drop when the envelope reaches 0, from prone, the ask at a one-shot's end, a kept state's replay), the R4P-201 cases (4), and two through the command
path (`MoverSim.apply`: a later raise takes and pushes nothing -- row 1's second reader's F2). 13 of 16 red at
`180561538b`, 15 of 18 at `3e94f2b47d`, 18 green with the build. Source-contract and capture-reading tests; no capture
is scored. Re-pinned from r0001's keep, each with its cite: viewer `test/effectiveAction.test.ts` ("an obstacle drops
the request") and its row of the parity registry (`character.action.stance-request-life`); `test/bridgeWedge.test.ts`
(LATER 1349's drop rests standing with no request); `test/throwAimCapture.disc.test.ts` case (iii) (the refused press
is written back -- what its capture binds, the body standing and the select's latch, is unchanged); match
another test (its pending crouch is now pressed with the rifle up, where the gate still keeps it).
Codex C59 (1) (2026-12-14): a block of the one-sided crossing (the windings; a back face alone ahead, and behind with
its front-wound control, refusing nothing; a nearer back face hiding nothing): 2 of 4 red at `7eb0386e2e`, green with
`2f647d0c7c`; viewer `test/walk.test.ts`'s PF-15 reach case re-pinned (its behind bar was a back face). Match
another test's LATER 140 check (no stance asked inside a release's cut) re-pinned on the mover's own ask,
`Walker.changeStance` counted: under this row a rifle-down press refused there is written back at once, and inside the
span the release holds the envelope at 0, so the request alone could not show a laid press; its control presses past
the span and is counted rifle up or down (`a2252b6bf7`).

## 11. The weapon line's wall push (LATER 1578; read in both builds, 2026-12-14; reading, pending review; built and HELD)

The main controller's next build for this lane (R2548 (4)): what puts a rifle-up body back from a wall (§8.10's
capture (a); LATER 1578's IQ-241C). Read whole by this section's author in the r0004 export and in r0001's; nobody has
re-read it. *Was* (this section's first filing): "nothing is built and no constant is named: the build stops at one
input the mover does not hold". **Since (lane-mover-8, 2026-12-14; reading, pending review): the law and its wiring are
built and the push is HELD** (`WEAPON_LINE_PUSH_READING` 'held', §11.5) -- the input the mover does not hold is still
not the original's (§11.4), and the hold is what that costs. The section was also behind the project's own evidence:
the law was read, second-read and compared with frames logged from the original on 2026-11-25 (agent-mail
`pilot/walls/L1578-snap-law-read-atlas.md`, `-review-atlas.md`, `L1578-STEP2-twist-read.md`, `-review.md`: where each
fact below marked "2026-11-25" was first read), none of which had reached a note; it is brought in here at this
note's level -- the rig's records are private and were read through its lines, not re-read.
**Since (2026-12-15): §11.9** -- the walker now keeps the weapon points' cache (the pose table, the gait, the aim twist
and its target), the mover is scored at both captured walls from the disc, the crouch gate's cached reach is ON, and
the push is still held, for the one reason §11.9 names. Where §11.4's point 4 and §11.5 speak of the "provisional"
points they are the record of 2026-12-14.

### 11.1 Where it runs

The displacement builder's last block (r0004 D4:L455225-455284; r0001 `FUN_0054d9a0` D:L416630-416689), after the
obstacle slot's push:
- for a body whose controller's vtable +0x2c answers (D4:L455226-455228), with no slide speed (`+0x1344`,
  D4:L455229) and off the turret's set (D4:L455230), the weapon's line is built (`r0004:0x005536e0`, D4:L455231; r0001
  `FUN_0054e8f0`, the port's `./weaponLine`) and cast with the body's own collision switched off (D4:L455232-455237,
  D4:L455269-455270);
- of its hits the one nearest the line's start whose material is neither VOLUMETRIC nor LIQUID is kept
  (D4:L455239-455267);
- with one: the first push on the moved feet, its answer written to `+0x258` bit 1 (D4:L455272-455276); then the
  second push (D4:L455277-455281 -- the caller adds the feet and the displacement again between the two; the export
  shows only the copy's z re-made, **and the machine words do not**: r4 0x553170-0x5531cc refill x, y and z, in
  r0001 0x54e3a0-0x54e3dc the same (the 2026-11-25 second read, a decompiler's trap; not re-read here, the image is not
  on this host) -- so the second call is handed the feet as the first push left them, on every axis; the logged frames
  agree, §11.3); the hit stored in the weapon line's slot (`r0004:0x005b6ae0`, D4:L455282; the port's stored contact reads it, research 281 s4.1).

### 11.2 The two pushes

Both read the weapon's two points over the feet, `+0x14a0` and the firepoint `+0x14b0`, added to the moved feet.

**The first** (`r0004:0x0054ebf0`, the r0004 export's `FUN_0054ebf0`, D4:L454441-454579; r0001 `FUN_00549f30`, D:L414176-414310). It answers 0 and does
nothing unless: the hit has a collider (D4:L454474); the hit's owner test `r0004:0x005a07f0` answers 0 (D4:L454478; r0004
only -- LATER 1578 has it as "no push off a SEAL's node"; the test itself, D4:L497267-497282, is not read further);
the normal is of unit length (D4:L454480-454483); both points exist (D4:L454489); `+0x178` is at most 0 (D4:L454494);
the top is looped or the type at r4 0x40a0d8 (D4:L454496-454498); the state is neither 5 nor 4 (D4:L454501); a switch
byte is clear (D4:L454506). Then, with A and B the two points, `u` the unit vector from A to B and `L` its length
(D4:L454507-454512), and only when A or B stands at most 0.3 over the hit's plane (D4:L454513-454521): `t` is the
plane's place on A -> B and the limit is `1 + 0.3 / L` (D4:L454522-454524). With `t` under the limit and the type at
r4 0x409e28 not on top (D4:L454525-454527):
- prone, `t` under 0, the face not flat: the frame's displacement is zeroed (D4:L454528, D4:L454560-454564);
- prone at a flat face with the eased raise weight under 1: nothing (D4:L454529-454533);
- **the eased raise weight under 0.5, and not 0x40a0d8 on top: nothing** (D4:L454534-454538);
- a flat face (its normal's y over cos `max_slope`): with `t` under 1 the raise's capability bit `+0x258` bit 0 is
  cleared (D4:L454539-454543; `RAISE_CAPABILITY_GATE_READING`) and nothing moves;
- else the part of the weapon past the plane, `u x L x (limit - t)`, is taken along the normal, and when that is
  negative the displacement gains the normal x 0.85 x its size (D4:L454545-454557).
It answers 1 once the plane test passed (D4:L454566).

**The second** (`r0004:0x0054e8d0`, the r0004 export's `FUN_0054e8d0`, D4:L454324-454434; r0001 `FUN_00549c30`, D:L414067-414174). The same gates bar
`+0x178`, with the top looped only (D4:L454370-454372), the state none of 2, 5 and 4 (D4:L454376-454381) and **the
eased weight at least 0.5** (D4:L454387-454389). For the firepoint and then the other point (D4:L454391-454401), each
as computed from the feet handed in: its signed height `h` over the plane; at 0 or more the function returns
(D4:L454402-454408); at a flat face the capability bit is cleared (D4:L454409-454411); else the displacement gains the
normal x 0.85 x `-h` (D4:L454412-454418).

**r0001 beside r0004**: the two functions are the same line for line but for r0004's owner test in each.

### 11.3 What the law gives, and the two measures

Square to a vertical face, with the firepoint `F` ahead of the feet and the other point behind the plane's reach: the
first push takes the feet from `d` to `d + 0.85 x (F + 0.3 - d)`, the second adds 0.85 x what the firepoint still has
behind the plane (taking it as handed the feet the first push moved, §11.1's open point). The fixed point is
`d = F + 0.3`: the muzzle 0.3 u in front of the wall. With the weight under 0.5
neither runs: a lowered rifle, and a hand grenade up (which holds the rifle down, `GRENADE_LOWERS_OWNER`; LATER 1578's
L1578-PROBE-WEAPONS: no push with a grenade in the hand), take no push by the weight's gate.
- **The capture (a)** (§8.10; r0004, M51's guardwall, a shot raising the rifle): 6.18 -> 10.57 -> 14.08 -> 15.77 ->
  16.06 u over the raise's frames. The rest gives `F` about 15.76 along the face's normal.
- **IQ-241C** (LATER 1578; r0004, MP2 face 454, a still body with the rifle up placed 6, 9 and 11 u out): the first
  frame at 12.682, 12.749 and 12.794 u, then an ease to 14.050, 14.108 and 14.150 u. The rest gives `F` about 13.8.
- **Neither is the law on fixed points.** With `F` fixed at 13.76 the two corrections put the first frame at 13.62,
  13.69 and 13.74 u from 6, 9 and 11; the capture has all three about 0.9 u short of that and within 0.11 u of each
  other, then creeping out. And the two rests differ by 2 u for what LATER 1578 and the slot's kit name as the same
  rifle. So the points move: the firepoint as POSED -- through the raise's blend and, by LATER 1578's read, the aim's
  twist toward the camera's wall point -- is what the push follows, frame by frame.

**The law against frames logged with the two points** (r0004 on PCSX2, PC 2, 2026-11-25; MP2 face 454, the plane z 740,
the body facing it; readings of captures, unscored, one machine, two trials alike a leg; `test/weaponLinePush.test.ts`
holds each from the logged points to 0.01 u, the rig's two decimals, with no fitted number):
- **L1578-SNAP-TICKS** (record fa5b3348; standing, parked level, set 6 u out): the frame's `+0x14a0` (-1.77, 15.22,
  5.48) and `+0x14b0` (-1.24, 14.64, 13.45); `+0xf44` z -6.582 after the first function and -7.316 after the second, the
  feet at 13.316; the next frame, the pose turned (c 0.874, the firepoint 13.72 ahead), one step of -0.566 to 13.882
  and no second correction; then -0.022, -0.079, -0.003, -0.074 to 14.060. The word r4 0x44f5f8 read 0.642788 running.
- **L1578-SNAP-MORE** (record 4959104f): crouched, set 6 u out: -4.915 then -0.483 (the firepoint 11.48 ahead), rest
  12.06. `+0xf44` x and y read 0 at every stop: the push is along the face's normal.
- **L1578-PRONE-WALL** (record c2217c84): prone, set 11.3 u out: -2.534 with the two reads equal (no second correction:
  it refuses the state 2), then -0.380, -0.057, -0.009, -0.001 to rest 14.281; the settled points (-1.69, 2.73, 5.98)
  and (-1.64, 2.82, 13.98). A prone crawl in from 25 u is stopped dead at 13.44 by the RESOLVE's tail, not by the first
  function's zeroing, then pushed out to 14.32, and the cycle repeats while the rifle is up.
- **Yawed, the rest is not the weapon line's** (L1578-SNAP-MORE, -SNAP-YAW-TICKS b98cae7e, -SNAP-YAW2 7af93763): rests
  13.31, 11.77 and 8.66 at 15.7, 30.7 and 45.8 degrees off square, each past the line's own fixed point (12.91, 11.20,
  5.88): the resolve's tail adds to `+0xf44` there, which probe is not read. Not built, not held by any test.
  **Since (2026-12-15; arithmetic on the logged words, nothing fitted; a reading): it is the HEAD LINE under the
  raise.** The head line runs along the facing by 1.1 x the cached firepoint's forward part while the raise's linear
  weight is over 0 (the section the readers' lane wrote on `origin/agent/r4-readers` `25326f8f6e`, its reader 2:
  r0001 D:L415457-415523 with `+0x458` of the `int *` being the byte `+0x1160`; the r0004 words r4 0x5510a8-0x55112c),
  and the resolve puts a segment more than 1 deep out to 1 (`SEGMENT_BODY_READING`'s depth). So a still body rests where
  1.1 x (F . facing) x cos(yaw) - 1 = d: from each leg's own settled `+0x14b0` that is **13.28, 11.77 and 8.66**
  against the captured 13.31, 11.77 and 8.66. Square on the same rule gives 14.09 from the logged 13.72, beside the
  weapon line's 14.06: the two nearly coincide there, which is why the yaw was needed to tell them apart. At M51's
  guardwall (§11.8) the head line passes over the wall (its top is 14.8 u over the feet) and the weapon line alone
  holds the body. The port's head line takes the muzzle only prone or in a transition (`HEAD_LINE_MUZZLE_READING`):
  **switching it to the raise is required with the push at any wall taller than the head** (§11.9); not built here.
- **IQ-241C's frame 0** fits the law with ONE firepoint, 12.797 ahead, for all three distances to 0.001 u: the pose
  the rig's body held before the set-feet (from a level park the same placing snaps to 13.316). So that capture's snap
  tests the law, not a mover, and only its rests (14.05-14.15) say where a body ends.
- **The 2 u between the two rests is, by inference, the rifle.** WEAP_GEO's `firepoint` sits 5.510 along the M4A1's
  barrel and 7.785 along the M4A1 SD's (the disc, through the readers); 2.275 x the rest's c 0.874 is 1.99, and the
  rests are 14.06 and 16.06. Neither capture logged the item. PRONE-WALL's settled points are the port's own prone
  pose with the M4A1's nodes to the rig's two decimals (`test/weaponLinePushPoints.devdisc.test.ts`), so PC 2 held the
  M4A1 that day.
- The then controller filed "PROVEN for the captured set-ups" on 2026-11-25 from these lines. This note does not take
  that up: the records were not re-read here and nothing scored them. Reading, pending review.

### 11.4 The input the walker does not hold: the two points are a cache of the pose

1. **The cache.** `+0x14a0` and `+0x14b0` are written once a frame by `r0004:0x005e6c20` (D4:L536056-536074; r0001
   `FUN_005df450`): for the held part's `aimpoint` and `firepoint` nodes (found once into `+0x14ac` and `+0x14bc`),
   `r0004:0x005e7100` (D4:L536222-536296; r0001 `FUN_005df930`) carries the node's offset through the POSED skeleton
   (`r0004:0x00287d60`) and turns it by the body's 3x3 -- an offset from the feet in world axes. Its caller is the
   frame's last actor pass (`r0004:0x00555800`), AFTER the resolve (D4:L456516) and after last frame's aim point is
   saved (`+0x1494` from `+0x1464`, D4:L456589-456591), at D4:L456595. So the builder of frame N reads the pose of
   frame N-1. Read here in r0004; the order was first read in r0001 on 2026-11-25.
2. **What is in that pose**: the stance's clip, the raise's blend, and the aim twist. The twist
   (`r0004:0x005b2790`, D4:L506208-506525) turns the two spine nodes toward the aim point `+0x1464` by the eased raise
   weight, for every state but 2 (D4:L506312); for a local body with a firepoint node whose aim point is within 30 u
   and more than 1 ahead (D4:L506367-506368), a WALL's aim point (its normal's y under cos `max_slope`) nearer than
   1.06 x the cached firepoint's reach is replaced by last frame's, and if still nearer by a point straight ahead at
   the root's height, clearing `+0x258` bit 0 (D4:L506378-506414); a floor's aim point more than 0.7 behind the muzzle
   is replaced by last frame's (D4:L506416-506428). The target's rules are re-read here in r0004; the turn itself
   (shares 0.1 and 0.4 of the cross product for the two nodes: a turn of the raise weight x the sine of the angle) is
   the 2026-11-25 read of r0001 and its second read, not re-read here. Its effect is not small: at rest against a wall
   the raised rifle stands about 29 degrees off the normal (c 0.874, SNAP-TICKS), and a walk-in was seen with the rifle
   "turned up" and a reach about 8.5 (the rig's line; one number).
3. **What the walker holds**: the weapon line's hit (`Walker.weaponLine`: the hull, one-sided), the eased weight (its
   own envelope, fed the command's raise state, on the page and in the room), the yaw, the look's pitch, the stance,
   the held models' names, `Walker.handGrenadeUp`, the game frame's first tick. **What it does not**: any pose; last
   frame's aim point; `+0x178`. The page draws a body and could read its own (`./heldItem` `muzzleOf`); the room, which
   decides the movement, has no drawn body, and its hit poser is not replayable in a page's prediction. So nothing
   drawn can be the feed: the walker must compute the points from what both seats hold.
4. **What stands for them now** (`WEAPON_POINTS_PROVISIONAL_READING`, `./weaponLinePush`): the port's own pose, with no
   twist -- the `rifle` node's frame on `seal_A_scuba`, still, per stance, at the raise weights 0, 0.5 and 1, times the
   held model's own `aimpoint` and `firepoint` nodes, taken linearly in the eased weight of the frame before
   (generated and held by a dev-disc test; a reading of the PORT's pose). Beside the console: prone it is the logged
   words to 0.01 (no twist runs prone); standing, parked level, the port's firepoint is (1.54, 15.20, 13.23 ahead)
   where SNAP-TICKS logged (1.24, 14.64, 13.45), and at rest on the wall the console's reaches 13.72-13.80.
   `WEAPON_POINTS_TWIST_PLACEHOLDER` names the twist as not built.
5. It also re-times the crouch gate (§8.10: its reach is 1.2 x the same cached firepoint's level offset) and unlocks
   row 1's push (§8.10's owed list); the head line's 1.1 x reach and the look-ahead read the same cache
   (`SEGMENT_FIREPOINT_READING`, the rifle-down 8.60).

### 11.5 The build, and the hold (`WEAPON_LINE_PUSH_READING` 'held')

- **The law** (`viewer/src/weaponLinePush.ts` `weaponLinePush`, `WEAPON_LINE_PUSH_LAW_READING`): the two functions as
  §11.2 has them, pure. Taken from the unmerged `agent/later-1578` `89ba1dac78` (2026-11-25): the function's body,
  re-read at the source; not its wall cosine (the start-up literal: this tree compares the running value, §8.1).
- **The wiring** (`Walker.weaponLinePushed`, called last in both ground merges of `Walker.slideOrMove`, after the
  obstacle slot's -- the builder's order, D4:L455211-455284): on the frame's first 60 Hz tick the line is cast on the
  frame's displacement, the gates asked (`WEAPON_LINE_PUSH_GATES_READING`: a body that casts at all, no slide speed, the
  top looped; `WEAPON_LINE_PUSH_GRENADE_READING`: none with a hand grenade up), the law run on the points kept from the
  frame before, and each tick of the frame adds its share (`WEAPON_LINE_PUSH_TICKS_READING`). A displacement, never a
  velocity; it drops no stored contact. A kept state carries the points and the share; the wire carries neither.
- **Held.** Under `'held'` `weaponLinePushed` returns the displacement as handed and reads, casts and keeps nothing:
  the build moves as the base does, by construction. The reason is §11.4's point 4 made into numbers by the mover's own
  run on the provisional points (`test/weaponLinePushMover.test.ts`, its third block, through the seam
  `Walker.wallPushHold`, which no source names): a still body rests **0.52 to 0.62 u short** of IQ-241C's rests and
  **0.25 u short** of the guardwall's 16.06; its first frame from a full raise is 0.42 u past IQ-241C's (one constant
  at 6, 9 and 11 u: the law's shape holds, the pose's reach differs); and a crouch pressed at the rest is TAKEN, where
  the capture (a) holds it refused for 2.4 s -- the caster's reach is still the rifle-down 10.84. **And a body WALKING
  in is held 1.7 u (full stick) and 2.9 u (half stick) too far out** (§11.8: the original's raised rifle reaches less
  while it walks; the table holds still poses only). That is every player's case. So the push is not applied, and row
  1's push stays held behind it.
- **What moves when it is applied** (an experiment on this tree, 2026-12-14: the constant set to 'applied' in the
  working tree, thirteen existing viewer files run, the constant put back; nothing of it committed). Unmoved:
  `weaponLine.test.ts` (the guardwall capture spec), `segmentBody.test.ts` (M51's fence capture), `peekRefusals`,
  `peekWhileMoving`, `grenadeLowers`, `dgJailDoorwayThrow`, `r4p107ProneSteepPush`, `effectiveAction`. Moved, as
  expected: `obstacleSlot.test.ts` (11 of 21) and `stanceRefusal.test.ts` (6 of 22) -- their rifle-up bodies set at a
  wall are pushed off it, which is the capture (a) itself; `bridgeWedge.test.ts`'s MP2 walk hash (1 of 40). **Moved, and
  not expected: three PRONE, rifle-down cases** -- `wallProbes.test.ts`'s crawl at stairs and its low line up a slope
  (2 of 7) and `rootTilt.test.ts`'s PRONE-TILT-2 (3) (1 of 25). The only thing of this push that acts under half the
  weight is the first function's zeroing of the frame's displacement for a prone body whose aimpoint is past the hit's
  plane (D4:L454528, D4:L454560-454564), and the weapon line, cast at the root's height (2.17 prone), meets any riser
  or kerb taller than that: as transcribed, a prone crawl is stopped dead about 6 u short of such a face, moving
  forward or back. No capture shows that branch (PC 2's prone crawl at a tall wall was stopped by the resolve's tail,
  §11.3), and the three specs it moves are readings too. It is a second reason for the hold, and its own leg in §11.6.
- **Who would run it, applied**: every human's walker, the page's prediction and the room's alike, from inputs both
  hold. An AI seat, an escortee and a bot's probe cast no weapon line (`WEAPON_LINE_BOTS_READING`): no push, and no
  points kept. Held, nothing changes for any of them.

### 11.6 What would settle it

The rig's capture (ordered 2026-12-14; PC 1, M51's guardwall unless said; per game frame, by breakpoint): the item in
hand (`+0xf79`, and the bounds at its model's `+0x40`); `+0x14a0..+0x14b8`; the twist's words (`+0x1464`, `+0x1494`,
`+0x1470` with `+0x105f` bit 1, `+0x1458`, the root's translation, the look's pitch); the envelope and `+0xf74`,
`+0x178`; `+0xf44` after each function and at the resolve's return; the feet, the velocity, `+0x1120..+0x115c`,
`+0x258`, `+0x374`, `+0x174`. Legs: L1 the capture (a) again per rifle; L2 crouched and prone; L3 a walk-in at full and
half stick, level and looking 20 degrees up and down; L4 the look held at stations from -40 to +40 at the rest and 30 u
from any face; L5 30 degrees off square; L6 a door frame hugged, rifle up, then with a hand grenade; L7 the crouch
press held until the rifle lowers; L8 a crouch pressed rifle up at a face 8 to 10 u tall (row 1's push); L9 IQ-241C
again, parked level; L10 (added by §11.5's experiment) a prone crawl, rifle down and then up, at a kerb 2.3 to 2.9 u tall
and at a stair: does the first function zero the displacement there. (L3 and L1 were run the same night: §11.8; L6 could not be staged in that slot, which holds no hand
grenade; L7 is answered by L1.) Then, in this order: the twist built pure and the pose table -- WITH THE GAIT, which
§11.8 shows it needs (scored on L1, L2, L9, L4); both
wired into the walker with the target's cast and last frame's point (L3); the cache's three other readers switched to
it, each scored spec that moves re-scored (L5, L6); the drawn rifle on the sim's direction; row 1's push with its owed
list (L7, L8). `WEAPON_LINE_PUSH_READING` goes to 'applied' on the head where the mover's third test block is
re-pinned to the captures themselves.

### 11.7 Tests

Viewer `test/weaponLinePush.test.ts`: the law transcribed (11 cases) and against the logged frames (5). 16 of 16 red
at `05f4246e08` (no module), green with `20be677cef`. `test/weaponLinePushPoints.devdisc.test.ts` (dev disc, MP2;
skipped without it): the table regenerated and compared, and the prone words. 2 of 2 red at `f7fd793a7a`, green with
`9559f36f09`. `test/weaponLinePushMover.test.ts`: the hold (3 cases: the constants, a still body unmoved with nothing
kept, the seam named by no source), the wiring through the seam on a synthetic wall (11: the fixed point, the first
frame's two corrections, the frame's share, the frame's lag, the weight, the grenade, an AI seat, a flat face,
crouched, a kept state, a placing) and beside the captures (4: the departures above, as bands). 14 of 18 red at
`c18c48c343` -- the four green there are controls true of a mover that pushes nothing -- green with `0069d2987e`. A
fifth capture case, the rig's L3 walk-in (§11.8), was added after it and passed at once: it pins a departure, it was
not red first. Source-contract and capture-reading tests; no capture is scored.

### 11.8 The rig's legs L3 and L1 (2026-12-14; a capture of the original running; unscored; one machine)

PC 1, r0004 on PCSX2, M51 slot 18 at the guardwall (normal (0.983, 0, -0.184)), in lockstep -- one read a game frame,
none missed -- with breakpoints after each of the two functions and at the resolve's return; three trials alike a leg.
The record is private on the rig; read here through the rig's lines (the mail of 2026-12-14T05:59Z and 06:19Z).
Readings; nothing scored. **The item in hand was read: the M4A1 SD** (`+0xf79` 1; its model's x extent 11.4652), so
§11.3's inference is measured for this wall; IQ-241C's rifle is still inferred. The slot holds no plain M4A1 and no
hand grenade.

**L3, the walk-in** (the rifle raised by a shot 40.9 u out, the stick held; `+0xf74` 0x01, the envelope in its hold):
| the leg | the hold, mean [range] | the velocity `+0x64` | after the lower, at rest |
|---|---|---|---|
| full stick, the look -9.2 degrees (the slot's rest look) | 13.79 [13.57-13.96] | (-60.80, 0, 13.57): 62.3 u/s | 6.48 |
| half stick (0.376) | 12.76 [12.68-12.83] | (-24.33, 0, 5.43): 24.9 u/s | 5.68 |
| full stick, the look +20.3 | 12.01 [11.83-12.24] | not in the line | 5.83 |
| full stick, the look -20.5 | 13.62 [13.39-13.80] | not in the line | 6.43 |
- **The hold is the weapon line's.** `+0x113c` and the obstacle slot read 0 on every frame; the weapon line's slot
  holds the wall's hit throughout; `+0xf44` x after the first function averages -0.04 (the walk's -2.03 a frame gone),
  with one-frame excursions to -0.47; at the resolve's return it is (0.015, 0, 0.071). `+0x178` reads 0 in the hold.
- **The law's steady state fits, and gives the walking pose's reach.** A walk of `s` a frame into the face is cancelled
  where 0.85 x (R - (d - s)) = s: d = R - 0.176 s, R the firepoint along the normal + 0.3 c. From the logged
  velocities (2.08 and 0.83 u a frame): R is 14.16 at full stick and 12.91 at half; by the same arithmetic 12.38 looking
  20 degrees up and 13.99 looking 20 down (their velocities taken as the full stick's: inferred). Standing still the
  same rifle rests at R = 16.08 (L1). So the raised rifle reaches **1.9 to 3.2 u less while the body walks** -- the
  gait's own clip, the lower root (10.02 over the feet at full stick, 10.37 at half) and the twist; the split is not
  read: the hold's `+0x14a0` / `+0x14b0` are in the rig's record and not in its lines (asked for).
- **The port, through the seam** (2026-12-14, on the still pose's points): it held the same walk at 15.49 (its walk
  65.0 u/s on a synthetic flat floor against the capture's 62.3) and the half stick at 15.66: **1.70 and 2.90 u too far
  out**. *Since (2026-12-15, §11.9): on the cached points, on the disc's own wall, 13.75 and 12.76 -- and the walk there
  is 62.3 u/s, the capture's.*
- **What ends the hold** is not the envelope (its hold is 100000 s and reads so throughout): 144 game frames after the
  shot `+0xf74` goes 0x12 and the envelope runs out over 14 frames -- the controller's idle countdown, 5.0 s from the
  trigger's last edge, which the port's raise already follows (`./weaponRaise`). Under half the weight both functions
  stop and the body walks in to its rifle-down rest.
- The twist's target reads as §11.4 has it: at the rest look `+0x1470` holds the wall's normal with its valid bit
  set; looking 20 up the bit is clear (the words read (0.965, 0, 0.263)); looking 20 down a floor's (0, 1, 0), the bit
  set.

**L1, the capture (a) again**, per weapon:
- **The M4A1 SD**: after the shot 6.186 -> 10.35, 14.05, 15.78, 16.04, 16.07, 16.08. The crouch press 11 frames
  after the shot: `+0x1130` takes the wall's normal, the request reads 1, **`+0x113c` reads 0 at every frame's end** --
  stored by the applier's caster and cleared by the resolve's limit inside the one frame, as §8.10 transcribed (the
  earlier "alternating" flag was the two pollers); the crouch is NOT taken for the 135 frames the rifle stays up; then
  `+0xf74` 0x12, **and the crouch is TAKEN 7 frames into the lower**, not dropped: the caster's reach shrinks with the
  lowering firepoint until it misses the wall 16.08 u off (§10.3's grant; the drop at weight 0 needs a face still in
  reach then). The feet then go 15.49, 17.86, 17.44 (what moves them through the transition is not read).
- **The MARK 23 SD pistol** (x extent 9.3211): the rifle-down walk-in rests at 5.42; after the shot 8.25, 9.68, 9.89
  -- a rest under 12 u, so here **row 1's push runs, captured for the first time**: with the press `+0x113c` reads the
  collider on exactly two frame ends, `+0x1130` the wall's normal, and the feet go 9.89 -> 11.14 -> 11.63, where
  ResolveWallContact's 0.6 x (12 - d) gives 11.16 and 11.65 (§8.1; within 0.03 u, two frames, one machine);
  `+0xf74` reads 0x12 from the first of them -- as read, the push's own request (D4:L454652; the rig's line takes it
  for a short pistol hold: the same leg without the press would tell them apart); the crouch is taken on the next
  frame.
- The port beside it: the M4A1 SD rests 15.81 through the seam, 0.27 u short of 16.08; the pistol's hand is not in the
  table (§11.4).

### 11.9 The cache wired, the two walls scored, the crouch reach on, the push held (2026-12-15; reading, pending review)

**The law was never the fault.** Fed the rig's own logged mean points of each hold (§11.8's mail lines; nothing
fitted) and stepped a game frame at a time, the law holds the logged walk at 13.78, 12.81, 11.99 and 13.61 u against the
captured 13.79, 12.76, 12.01 and 13.62, and rests at 16.12 against 16.08 (`test/weaponLinePush.test.ts`, its last
block). Every departure of 2026-12-14 was the port's POINTS.

**The cache** (`viewer/src/weaponCache.ts`, pure; built by this lane's sub-agent to its brief, read whole;
`Walker.weaponCacheFrameEnd`, `WEAPON_CACHE_READING`). Once a game frame, at its end, in the original's order (§11.4;
§14.2): this frame's untwisted points and pivots from the pose table and the gait (§13; the cycle's mean at the
walker's ramped stick); the aim twist (§14) on them with the target, last target, normal, feet and cached points of
the frame before; the twisted points turned by the yaw become the cache; last frame's target is saved; and the next
target is cast along the look from the look-at target (`./cameraRig` `localCamera`) over the walker's own hull query.
Kept only for a body that casts the weapon line, only while a reader is on, only while the raise's weight is over 0;
a kept state carries it; the wire does not. What is not the original's is named: the seven `WEAPON_CACHE_*` rows of
§7 and `WEAPON_CACHE_READING`.

**Scored on the disc's own walls, through the seams** (dev-disc tests; capture readings, unscored, one machine each;
each expectation the capture's number):

| the case | the original | the port | |
|---|---|---|---|
| M51's guardwall (LOWER than the look), the M4A1 SD: the walk-in held, full stick | 13.79 [13.57-13.96] | 13.75 | in the capture's range |
| ... half stick | 12.76 [12.68-12.83] | 12.76 | in range |
| ... full stick, the look 20.3 up | 12.01 [11.83-12.24] | 11.96 | in range |
| ... full stick, the look 20.5 down | 13.62 [13.39-13.80] | 13.59 | in range |
| ... standing still, the rifle raised | 14.05, 15.78, 16.04, 16.07, rest 16.08 | 13.95, 15.78, 16.03, 16.07, rest 16.080 | within 0.11 u a frame |
| ... the FIRST frame of that raise | 10.35 | no move: the port starts one game frame later | a departure, pinned |
| ... a crouch pressed at that rest | refused 135 frames; taken 7 frames into the lower | refused; taken 8 frames in | within a frame |
| MP2's face 454 (TALLER than the look), the plain M4A1: still, set 6 / 9 / 11 u out | 14.050 / 14.108 / 14.150 | 14.075 / 14.101 / 14.103 | within 0.05 u |
| ... prone, set 11.3 u out | 13.834, rest 14.281 | 13.834, rest 14.281 | to 0.01 u |
| ... crouched, set 6 u out | rest 12.06 | 12.20 | 0.14 u long, pinned |
| ... yawed 15.7 / 30.7 / 45.8 degrees (set-feet) | 13.31 / 11.77 / 8.66 | 13.80 / 12.92 / 11.28 | **0.5 / 1.2 / 2.6 u out: a departure** |
| ... WALKING IN, full stick | one line: stops 9.84, the rifle turned up | reaches 9.3, flips, holds 11.59 | **unscored; 1.75 u apart** |

At the guardwall the cached firepoint itself is the logged mean to about 0.1 u in all five holds -- the look 20.5 down
included, where the disc's own geometry gives the floor-like face the twist's floor rule keeps (the synthetic wall of
the cache's unit test could not: its residual there is 3.4 u, the real wall's 0.06). The walk's speed on the disc's
ground is 62.3 u/s at full stick and 24.9 at half: the capture's. The raise's first frame is the 60 Hz bridge's: the
port's envelope reads 0.469 on the frame's first tick where the original's frame is past half, so the body starts 33 ms
late and is on the capture from the next frame (`WEAPON_LINE_PUSH_TICKS_READING`; which weight the original's frame
tests is not read, and nothing is fitted to that frame).

**The crouch gate's cached reach is ON** (`CROUCH_GATE_CACHE_READING` 'cached'; §8.10's "reach read from the firepoint
as posed", reader 1 of the three): right against L1 by itself -- with NO push, a rifle-up body standing where the
original's stands is refused for as long as the rifle is up and takes the crouch as the reach falls past it -- and no
capture on file contradicts it. Rifle fully down, and for a body that keeps no cache, the gate is as before. Run with
it on, none moved: viewer `stanceRefusal` 22, `obstacleSlot` 21, `effectiveAction` 36, `walk` 186, `tunnelRampDisc`
3, `throwAimCapture.disc` 38, `bridgeWedge` 40 (its walk hash), `grenadeLowers` 11; match `roomMountWord` 21,
`roomTurrets` 74, `roomGrenadeLowers` 3. What it inherits unscored is the next paragraph's unknown, bounded: near a
wall taller than the look the reach lies between about 12 and 16.5 u (the M4A1) by the twist's regime.

**What holds the push** (`WEAPON_LINE_PUSH_READING` 'held'): at a wall TALLER than the look -- most walls -- the
twist's wall rule has two self-keeping states (§14.6): the rifle turned UP at the wall point with a short reach, or
held level by last frame's point with a long one. Which a body is in depends on how it came there. Still and square
the port lands in the captured one. Yawed from the rig's set-feet it lands in the other, and the capture's rests there
are the head line's (§11.3), which the port has not switched to the raise. Walking in, the port's body turns the rifle
up as it nears, comes to 9.3 u, then flips to the level state and is pushed out to 11.59; the one line on file has the
original stopping at 9.84 with the rifle still up. By the law alone a full-stick hold always lies inside the flip's
threshold (the hold is the firepoint + 0.3 c - 0.38 out, the threshold 1.06 x the firepoint), so something else holds
the original's body at 9.84 with the rifle up -- by inference the head line under the raise; not captured, not built.
**Released by**: the rig's brief (agent-mail `pilot/walls/L1578-RIG-BRIEF-2026-12-15.md`) P1 -- a walk-in at a wall
taller than the look with the twist's words and its stores logged -- and the head line switched to the raise
(`HEAD_LINE_MUZZLE_READING`; lane H110 has the same lines), scored on PC 2's three yawed rests and on P1; then the
look-ahead (reader 3, no capture at all); then row 1's push behind it (its lower, F3; its order against the bodies,
F1, is built on `agent/r4-prone`; its frame's share, F5, is as this push keeps its own).

**The prone zeroing** (§11.5's experiment) is the transcription's own, not a fault of the flip: prone, with the
aimpoint past the hit's plane, the first function zeroes the frame's displacement before it reads the weight
(D4:L454528, D4:L454560-454564), and the level weapon line 2.17 u up meets any riser, kerb or fin taller than that
which the prone gate's 3.25 passes. No capture shows it; the three specs it moves are readings too. It stays behind
the push's hold; the rig's brief P4 isolates it without a kerb (a prone body set 4.5 u from a wall, the stick back).

**Tests** (2026-12-15): `test/weaponCache.test.ts` (19; red `b54435c22a`, green `1ca0b0dcca`);
`test/weaponLinePushGuardwall.devdisc.test.ts` (M51; 11 cases; red `ba540aaf34` 7 of 8, green `429d959188`; the crouch reach
red `a145197fd2` 4 of 27 in the two files, green `0c82302912`); `test/weaponLinePushTallWall.devdisc.test.ts` (MP2;
5, capture-reading, not red first); `test/weaponLinePushMover.test.ts` rewritten for the cache (16); the law's five
cases on PC 1's logged points (not red first). Retired with the provisional table:
`test/weaponLinePushPoints.devdisc.test.ts` (the pose table's own test holds the prone anchor).

### 11.10 The review's blocker: one pitch on the page and in the room (2026-12-15; reading, pending review)

The hub review of `b1511e639d` (agent-mail `pilot/reads/review-r4-wallpush-b1511e639d.md`): the held push is held
and the crouch reach is right at the source, and ONE blocker -- §11.9 made the look's PITCH an input of a stance
decision (the cache's target is cast along it), and the page and the room do not always hold one pitch.

This part isn't published.

**The cure, at the root** (`WEAPON_CACHE_LOOK_PITCH_READING` 'command'): the cache's target is cast along THE
COMMAND'S OWN pitch (`Walker.lookPitch`, handed over by `MoverSim.prepare` in the room and in the page's replays and
by `WalkMode`'s own tick: the camera's pitch, quantised as the wire carries it). It
is one number on both sides by construction -- it is in the command's bytes -- and it is the original's input: the
target is the CAMERA's cast (D4:L505336).  With it the twin takes the crouch on one command and holds one reach (3 of 3; 2 of 3 red at
`b1511e639d`'s sources). A split of any OTHER cause (the feet's prediction error at a reach's edge, as before this
row) is the stance report's to heal (`origin/agent/stance-report`); this row no longer needs it.

The stance's aim limits are -70 to 60 degrees standing or crouched; the prone pair is leaned by the floor. The rest isn't published.

**The second reader's findings on the cache (Codex, 2026-12-16, at `673de53696`), each reproduced through the walker's
or the room's own tick and cured on `agent/r4-wallpush`.** (2) *The gait*: `Walker.weaponCacheInput` took the cache's
gait from the stick's length, and the mover's idle branch keeps the raw stick -- with both axes at 0.025 the body stood
and the cached firepoint's forward part read 11.66 where a stick at rest gives 15.04 (a crouch reach of 14.0 against
18.05); the gait is now the ground state's (r0001 `FUN_00586570`, D:L444861-444869). (3) *The twist's wall word*:
`aimTwist` compared a normal with the table's start-up 0.6427800 while the mover and the push compare the running
0.6427876; a face between the two took the floor rule; the cosine is now the caller's (§14.2). (4) *The page*: a
walk released from the network kept the last pitch a command laid on its mover; a tick with no tap now clears it.

(1) *The pitching permission* (the caller asks `r0004:0x0058d060` before PitchAnim, D4:L479716-479718,
D4:L486110-486137; the cache does not): confirmed by reading, NOT cured here -- a fresh builder's. LATER, taken: the
raise weight handed to the cache and the push is the envelope's own float32 ease (`weaponRaise.ts` `easeF32`).


**The review's other items.** (2) PRONE asking a crouch with the rifle up is NOT as before: the cached prone
firepoint + 0.5 is 16.84 u for the M4A1 SD and 14.58 for the plain M4A1 (15.09 for both before) -- the transcription
(D4:L457704-457707), now pinned (`test/weaponLinePushMover.test.ts`). (3) The one-frame lag is a NAMED DEPARTURE,
pinned: the port takes L1's kept crouch 8 game frames into the lower, the capture 7 (`CROUCH_GATE_CACHE_READING`). (4)
L1's PISTOL leg is pinned on the disc's guardwall: the capture refuses the crouch 11.14 and 11.63 u out and takes it
the frame after, so the console's pistol reach there is just over 11.63; the port's MARK 23 SD reach at that spot is
11.67 (refused at 11.14, taken at 12.5; the body is put there -- what moved the original's is row 1's push, held).
(5) THE COST, measured (a scratch dev-disc run on M51, the hub under load, three passes each; not a test): a still,
rifle-up body's game frame takes 85 to 121 microseconds with no cache and 138 to 179 with it -- **about 55
microseconds a game frame for each rifle-up player**, 1.7 ms a second; sixteen rifle-up players, 2.7 % of one core.
It cannot be cast only when a crouch is asked without changing results: the cache is HISTORY (last frame's target; the
twist settles over six to eight frames from where it stood), and the original caches the points every frame for
every body and casts its camera every frame (D4:L456595; §14.2) -- kept. With the rifle down nothing is cast.

This part isn't published.

**Tests of this round**: match `test/roomCrouchReachTwin.test.ts` (red `09ea199360`, 2 of 3; green `086f567004`); the pins
of (2), (3) and (4), capture readings and transcription pins added to the files of §11.9, not red first --
`test/weaponLinePushMover.test.ts` now 17 cases, `test/weaponLinePushGuardwall.devdisc.test.ts` 12 (16 and a todo with
§11.11's).

### 11.11 PC 1's L4 and its check at a tall wall (2026-12-15; a capture of the original running; unscored; one machine)

PC 1, r0004 on PCSX2, M51, lockstep with no frame missed, three trials; read through the Shadow seat's mail line of
2026-12-15T19:54Z (the records are on the rig). Readings; nothing scored.

- **L4, the look at stations.** At the guardwall after L1's walk-in and a shot, the M4A1 SD: the body holds 16.11 u
  at every look held (-38.6, -20.1, -1.4, +18.9, +39.3 degrees), the obstacle slot 0 throughout: the look never moves a
  body at rest. In the open, 40.94 u at every station. **Consistent with a reach that follows the look**: the push only
  pushes out, looking up shortens the reach, and nothing draws a body in; L3's hold at 12.01 looking 20 up is where a
  WALK is cancelled on the shorter reach. The port, through the seam, holds 16.08 at all five in either order
  (`test/weaponLinePushGuardwall.devdisc.test.ts`). The crouch gate that is on reads the same cached points: at that
  rest the port refuses at the four lower looks and grants looking 39.3 up -- the transcription (D4:L457701-457707), and
  unscored at a moved look: the rig is asked for one press there (its brief's N4; an `it.todo` waits on it).
- **Who writes the target.** The rig broke on every store to `+0x1464`: the one that fires, once a game frame, is in
  the aim-point setter `r0004:0x005e6cb0` (D4:L536098-536100: written when its keep flag is 0), called from the
  camera's cast `r0004:0x005b0370` (D4:L505336), after last frame's target is saved -- the camera's hit, which is what
  `./weaponCache` casts (§11.9). The store in `r0004:0x005e6690` (D4:L535972-535981) is the still prone body's restore
  and did not fire. The three inside the twist `r0004:0x005b2790` (D4:L506389-506391, D4:L506406-506408,
  D4:L506421-506423) did not fire in about 830 frames, and the target read the same at its entry and its return: they
  are REPLACEMENTS, wanted only when the target lies nearer than 1.06 x the firepoint's reach (§14.2), and the frames
  captured were all outside that -- the check stood 20 u out, and at the guardwall the look passes over the wall. The
  rig's next leg, a walk-in at the tall wall, is where they can fire.
- **The tall wall, and the look line scored.** M51's `worldmodel/noreg_343344/g160_1`, the plane x = 5425 facing -x,
  about 94 u tall at z 2444; the floor there is y -126.37. Standing 20 u out, rifle up, the stations "-20 / -10 / 0 /
  +10 / +20" REACHED -19.73 / -10.04 / -1.02 / +10.23 / +19.73 degrees in the trial read here (trial 2; 18.70 for "+20"
  in trial 1): the target as the twist enters lies on the wall 14.565 / 17.48 / 20.44 / 24.46 / 28.325 u over the feet
  (27.89 at 18.70). The port's look line (`WEAPON_CACHE_LOOK_LINE_PLACEHOLDER`) at those pitches puts it at 14.59 /
  17.50 / 20.44 / 24.50 / 28.33 (27.89): within 0.05 u at every one. [CORRECTED 2026-12-16: this bullet first set the
  port at the NOMINAL looks and reported "within 0.02 to 0.55 u"; the 0.55 was the 1.3 degrees between +20 and the
  18.70 reached. The rule this note now keeps is the next bullet's.] The root's
  local translation `*(+0x2e8)` reads (0, 10.797, 0) every frame: the port's raised still root to three places, which
  settles §13.4's open 2 u (the older line's 12.80 was not the root).
- **HOW A STATION IS SCORED (2026-12-16; binds every case and number in this note from now).** The rig steers the
  look to a nominal angle and stops near it. A station is scored AT THE PITCH IT REACHED, READ FROM THE RECORD (the
  `reached` of its mark, or the per-vsync pitch), NEVER AT ITS NOMINAL ANGLE; and the original's target is read as the
  twist ENTERS (`+0x1464` at the stop on `r0004:0x005b2790`), not from a per-vsync word, which shows whichever of the
  frame's two writes came last. Two findings of this note broke that rule and are withdrawn below.
- **P2: the cache close to that wall** (the records WALLPUSH-T-PC1 of 2026-12-15 and WALLPUSH-T3-PC1 of 2026-12-16,
  on the rig; unscored, one machine). Walked in rifle down to rest, one shot puts the body out to 16.572 (16.577 in
  some trials), where it holds (the head line's raise arm: §11.12; the port as it ships does not put it out). The
  rifle lowers itself; a second shot there; then five stations, a fresh shot before each. They REACHED -39.45, -20.88,
  -0.50, +19.47 and +38.88 in the first record (all three trials) and, in T3, +38.52 in one trial and +40.14 in two.
  - **Up to +38.88 the cache does not move**: `+0x14a0` (8.48, 13.71, 1.19) and `+0x14b0` (15.90, 11.04, -0.13) at
    every station, where in the open (75 u out) they follow the look; `*(+0x2e8)` reads (0, 10.80, 0). The twist's
    three sites (§14.2; `aimTwist.ts` `aimTarget`), by the record's own stops: the look's point enters the twist on
    the wall 16.57 u ahead -- 11.31 / 15.55 / 20.62 / 27.00 / 35.63 over the feet -- nearer than 1.06 x the cached
    firepoint's forward part (16.90), so last frame's target is taken on EVERY twist frame (the stop at 0x5b2c34,
    15 of 15 at each station), and that is the straight-ahead point at the root's own height, x 5425.33 (the feet +
    16.90). [The per-vsync word reads that pin or the look's point by which write came last -- "flickers" and
    "pinned on 13 of 30 frames" in the relays are that, not the twist.] The port, a body put there still with the
    rifle up, AS IT SHIPS, at the reached pitches: the cached points (8.49, 13.73, 1.13) and (15.94, 11.10, -0.10) at
    all five -- the capture's to 0.1 u; the target found 11.34 / 15.56 / 20.65 / 27.01 / 35.68 -- the capture's to
    0.05 u; the crouch gate's reach 19.13 beside 19.08 (refused). The "2.0 u above the root" of an older line was
    PC 2's parked 12.80 (§13.4, §14.6's soft numbers, the twist test's made-up root): no constant of the port's.
  - **At a reached +40.14 and +40.28 the cache FOLLOWS the look, in the original and in the port alike.** There the
    look's point (36.36, 36.48 over the feet) is 30.46 and 30.57 u from P -- past the near test's 30
    (`AIM_TWIST_READING.near` 900, D4:L506367); at 38.52, 38.87 and 38.88 it is 29.70 to 29.89. Outside, none of the
    replacements runs (no stop of the three in the record), the target stays the look's, and the cache is of that
    pose: `+0x14a0` (4.13, 17.65, 1.63), `+0x14b0` (9.60, 23.43, 0.78). The port: at 40.14 the target 36.40 over the
    feet, 30.50 u from P, the rule `far`, the points (4.11, 17.64, 1.53) and (9.54, 23.47, 0.79); at 40.28 36.48,
    30.57, (4.10, 17.64, 1.53) and (9.53, 23.48, 0.79) -- within 0.10 u. Its own switch lies between 39.0 and 39.3
    degrees (29.95 and 30.09 u); the capture's between 38.88 and 40.14.
  - **WITHDRAWN: "at +40 the port DEPARTS".** This note set the port at the nominal 40.0 (its target 30.43 u from P,
    its cache following the look, its reach 11.50) beside the first record's "+40" station, whose cache had not
    moved (reach 19.08) -- and that station had REACHED 38.88, inside the near test. It called the difference a
    departure of the port caused by the look line's start, and an `it.fails` held it. There is no departure: at
    38.88 the port is pinned as the capture is, and at 40.14 the capture follows as the port does. The expected
    failure is replaced by passing cases at the reached pitches and its register line is gone. The same error made
    "the capture's 20.62 and 27.00 are 0.18 and 0.20 u under the port's": at the reached -0.50 and +19.47 the port
    finds 20.65 and 27.01.
  - **The look-following state 16.57 u out is the original's too** (this note called it "the port's own, not
    captured"). 16.57 u out the twist has two self-consistent states: PINNED as above (the firepoint's forward part
    15.94, so 1.06 x it reaches the wall) and FOLLOWING THE LOOK (the rifle raised at the rest look -9.17: the forward
    part is 14.77, 1.06 x it is 15.66, short of the wall, and nothing replaces the target). T3's P2 shows the original
    in the second: after the rifle lowered 16.58 u out, the second shot at the rest look raises it with the target
    kept and no store, the cache moving with the look -- (7.20, 16.02, 1.27) / (14.99, 17.30, -0.03) as the look
    passes -11.87, the port's (7.21, 15.99, 1.20) / (15.01, 17.27, -0.05) there -- and steering down trips the pin
    between -20.7 and -26.2 (the look moving 0.9 degrees a vsync; the port, held at each look, by -20). In the
    following state the port's reach is 17.72 at the rest look (refused) and 13.78 at +20 (a crouch taken at once);
    from the rest look UP is not in the capture.
- **T3, the tall-wall adds** (WALLPUSH-T3-PC1, 2026-12-16; unscored, one machine; the rig's set-up write now on a
  game frame's first vsync, logged).
  - **A crouch pressed with the rifle up, 16.58 u out: at a reached +40.28 it is taken at once; at +20.30 it waits
    for the rifle to come down** (three trials each). ONE gate at both looks -- a wall inside 1.2 x the cached
    firepoint's level length, and a refusal with the rifle up leaves the request standing (D4:L457701-457714;
    `CROUCH_GATE_CACHE_READING`); what differs is the cache, by the near test above. At 40.28 the cached firepoint is
    (9.59, 23.42, 0.85): reach 11.56, short of the wall: the stance word `+0x174` is 1 within a game frame of the
    press's release. At 20.30 the look's point (27.30 over the feet) is 23.4 u from P, the cache stays at (15.97,
    12.03, 0.35): reach 19.17: the request byte `+0x374` goes to 1 at once and stands, the stance stays 0 until the
    rifle lowers by itself (the top's word 0x12, 219 vsyncs on) and is 1 eight vsyncs into the lower. The port, the
    real room and its page at a synthetic wall (`match/test/roomCrouchReachTwin.test.ts`) and a walker on the disc's
    wall (`test/weaponLinePushGuardwall.devdisc.test.ts`): at 40.28 the target 36.48 over the feet, 30.57 u from P,
    `far`, reach 11.47, the crouch on the press's own command, room and page together; at 20.30 the target 27.31,
    pinned, reach 19.13, refused for as long as the rifle is up and taken 9 commands into the lower, room and page on
    one command; the crouched rests 17.84 and 17.88 beside the capture's 17.77 to 17.92 and 17.86. This is the
    answer the transcription expected (the `it.todo` N4 above, asked at the low wall, answered at the tall one).
  - **With no fresh shot** (the leg A2: +20.30, then a "+40" that reached 38.87): the cache stays at both, as it
    must inside the near test. Its points there, (8.31, 14.14, 1.32) and (15.97, 12.03, 0.35), are the PUT-OUT's:
    the pin `+0x1494` is (5429.65, 10.80), 21.23 u ahead of the feet, made by the twist's third stage on a frame of
    the put-out -- the feet 10.394 u out, the cached firepoint's forward part 14.19: 5414.606 + 1.06 x 14.19 =
    5429.647, §14.2's formula to the thousandth. A body put 16.57 u out still (this build's cases) holds the
    standing pin's cache instead, as the capture's own does after its second shot; the two reaches are 19.17 and
    19.13. "Path-dependent" in the relay is the reached pitch: 38.87 inside the near test, 40.28 outside.
  - **The frame's order and the stores, by the record's stops**: the twist (the target enters as the camera left
    it; returns as last frame's on a pinned frame -- the stop at 0x5b2c34 on every one; at 0x5b2cfc on the two
    frames of the put-out that make the pin; at 0x5b2b44 never), the resolve, PrePostTick's save
    (`r0004:0x00555800`, D4:L456589-456591), then the camera's cast and its write (`r0004:0x005e6cb0`): §14.2 and
    §14.3 as written. After the crouch press at +20 the target still enters at the look's 27.31 and returns the pin
    on every frame: no new rule.
  - **The camera's eye beside the target** (what `WEAPON_CACHE_LOOK_LINE_PLACEHOLDER` asked for): the cast's start
    reads (5391.46, -118.30, 2444.0) at 40.28, (5391.0, -118.09) at 38.87 and (5384.97, -113.85) at 20.30, and the
    target lies on the ray from it at the reached pitch at all three (the slopes give 40.28, 38.86 and 20.28
    degrees). The port's stand-in line finds the same points to 0.05 u.
  - **The rest before the shot depends on the vsync the set-up write lands on**: 6.052 to 6.058 on a game frame's
    first (7 runs), 6.408 to 6.419 on its second (5 runs; the first record's 6.413 is of that kind). The port's rest
    depends on its start's phase in the same way and by more (a dev-disc run, 2026-12-16: 6.045 walking from the
    placing; 7.128 one tick later; 5.545 and 7.212 from starts 0.5 and 1 u nearer the wall): a walk-in's rest is the
    stop's reach plus up to one game frame's move, by where in a frame the walk began. SO A REST COMPARES WITH A
    CAPTURE'S ONLY AS "INSIDE THAT WINDOW", never to a few hundredths; the holds (16.572 / 16.577 from either rest),
    the cached points and the reaches are not phase-bound.

### 11.12 PC 1's P1: the walk-in at a wall taller than the look is held by the HEAD LINE (2026-12-15; a capture; unscored; one machine)

PC 1, r0004 on PCSX2, M51's `g160_1` (§11.11), the M4A1 SD, lockstep with no frame missed, 12 runs, three a leg
(the second and third alike in every leg); read through the Shadow seat's mail line of 2026-12-15T20:42Z (the records
are on the rig). The feet 45 u out facing the wall, one shot, the stick two frames later, held through the rifle's own
lower (about 152 frames on). Readings; nothing scored.

| the leg | the hold, rifle up | the cached aimpoint, firepoint in the hold (forward, up, side) | the rest after the lower |
|---|---|---|---|
| full stick, the look -9.17 | mean 15.15-15.35, range 14.01-15.80: it STEPS, 14.4-14.7 to 15.6-15.8 with each step of the gait | (5.09, 15.70, 0.92), (12.98, 16.77, 0.12) | 6.18 / 5.60 / 5.60 |
| half stick (0.376) | ONE distance, 12.74 (12.70-13.13) | (3.72, 16.09, 1.49), (11.34, 18.07, 0.06) | 5.76 |
| full stick, the look +19.45 | ONE distance, 11.38 | (3.07, 17.25, 0.99), (9.69, 21.66, 0.22) | 6.37 / 6.37 / 6.45 |
| full stick, the look about -19 | mean 15.86-15.89, range 14.78-16.38, stepping | (5.62, 14.97, 0.91), (13.57, 14.80, 0.11) | 5.65 / 6.02 / 6.02 |

In every leg: the weapon line's slot `+0x1140` holds the wall from 21.1-22.7 u out (the line is 22.93 long); the
obstacle slot `+0x113c` reads 0 throughout (no stance is asked: row 1 has no part in it); the target is written by the
camera's cast alone, ON the wall on every frame, its height following the look and the gait; the twist's three
replacements never fire; the root reads 10.02 over the feet in the hold. **This replaces the one older line** ("stops
9.84 out, the reach about 8.5"), which no leg here shows for this rifle.

**What holds the body is not the weapon line's push.** In each hold the cached firepoint stands 1.3 to 2.4 u IN FRONT
of the wall, and both functions want a point within 0.3 of the plane (§11.2): the law on these points would hold the
walk at 12.9, 11.5, 9.6 and 13.5 u. **It is the head line under the raise** (§11.3; the readers' section on
`origin/agent/r4-readers`, its reader 2): the line runs along the facing by 1.1 x the cached firepoint's forward part --
14.28, 12.47, 10.66 and 14.93 u for the four legs -- and the resolve takes away a move that would carry it into the
wall, so the body stops in the game frame's window above that (a full-stick frame is 2.08 u, a half-stick one 0.83):
each hold lies in it. At the run the instant firepoint swings with the gait, so the body is put out by the resolve's
"depth less 1" as the reach swells and creeps in as it falls: the stepping. And because 1.1 x the reach holds the body
outside 1.06 x the reach, the twist's wall rule never has a target to replace in a walk-in: it is for a body put
inside (PC 2's set-feet, §11.9's still rests) or one whose rifle comes up while it stands close (the rig's next leg).
At M51's guardwall the head line passes over the wall, and there the weapon line's push is what holds (§11.8, §11.9).

**The port, through the push's seam** (`test/weaponLinePushGuardwall.devdisc.test.ts`, its P1 block):
| the leg | the capture | the port AS BUILT | with the head line's raised arm (an experiment, not committed) |
|---|---|---|---|
| full | 15.15-15.35, stepping | 13.73, steady, the wall rule, the rifle DOWN (firepoint y 10.1) | 15.80, steady, 'wall-kept', the points (5.13, 15.64, 0.94), (13.02, 16.64, 0.16) |
| half | 12.74 | 12.92, the wall rule, the rifle down | 12.73, the points (3.72, 16.09, 1.49), (11.33, 18.09, 0.07) |
| look up | 11.38 | 13.78 | 11.46, the points (3.07, 17.25, 1.00), (9.70, 21.66, 0.22) |
| look down | 15.86-15.89, stepping | 13.72 | 16.13, steady, the points (5.64, 14.92, 0.92), (13.60, 14.66, 0.13) |
As built the port's head line takes the muzzle only prone or in a transition (`HEAD_LINE_MUZZLE_READING`), so the body
walks on inside the wall rule's range and ends 1.4 to 2.4 u from the capture in three legs, in the wrong pose in all
four: pinned as `it.fails`, each a named departure. The experiment gave the head line 1.1 x the CACHED firepoint's
forward part while the raise's weight is over 0 and the top is looped, through the push's seam alone, in the working
tree, and was put back: with it the port's cached points are the rig's to 0.15 u in all four legs -- the pose table,
the gait, the twist and the look line are right at this wall -- and its holds are the capture's to 0.01 and 0.08 u at
the walk and looking up, and inside the capture's range at the run, 0.25 to 0.65 u over its mean and NOT stepping
(the cache is the cycle's mean). The same experiment leaves the guardwall's cases as they were; at MP2's face 454 it
puts the still rests at 14.16 / 14.19 / 14.21 (0.06 to 0.11 u long), leaves prone exact and the crouched rest 0.16
long, and does NOT bring the yawed rests in (13.78 / 12.86 / 11.16 against 13.31 / 11.77 / 8.66): there the port's
own weapon line pushes too far in the first frames, unread.

**So the push cannot be turned on by itself.** What must ride with it: the head line's raised arm on the cached
firepoint (lane H110 has the same lines; the owner's word is awaited there). What is still unread after P1: the
stepping (a phase for the gait in the walker, scored on the rig's per-frame records); the yawed rests; an AI's body --
the head line reads the cache for every body and the port keeps none for an AI; the look-ahead; the prone zeroing. And
found beside it, not this row's: at rest after the walk-in the rifle-DOWN cached firepoint's level length reads 10.40
and 9.86 u (the M4A1 SD), where the port's rifle-down crouch reach rests on 9.03 -- the original's rifle-down reach
there is 12.5 and 11.8 u against the port's 10.84.

### 11.13 The raise's frame is the command's (2026-12-15; the finding on C112; reading, pending review)

**The finding** (found by the review of the head line's raise arm, `agent/r4-headraise` fe6af4e364, as a 5.53 u split
of page and room under the switched-off `'raised'`; then measured through the real room as it ships): with the crouch
gate's cached reach ON (§11.9), a crouch pressed as the rifle comes up could be TAKEN by one mover and REFUSED by the
other for as long as the rifle stayed up. The reach reads the mover's raise envelope (`FootPlant.raiseWeight`: over 0
the cached firepoint's reach, at 0 the table's), and through a raise the cached reach climbs from the table's 10.84 u
to the level rifle's 18.7. The twin (`match/test/roomCrouchReachTwin.test.ts`, the real `Room` beside a page-side
`MoverSim`), the rifle down, the raise on command R, a crouch pressed on R + j:

| the wall ahead | j | before the cure |
|---|---|---|
| 12 u | 1 | the room crouched at once, the page refused: 59 of 59 commands apart (R one command later: the sides swapped) |
| 14 and 16 u | 3, 4 | the room crouched, the page refused: 57 and 56 apart |
| 18 u | 5, 6 | the room crouched, the page refused: 55 and 54 apart |
| 14 and 16 u, a crouch waiting on a lowering rifle | -- | taken 2 commands apart (the page first) |

**The cause.** Not the order the raise input is laid in: both sides lay `Walker.raised` in `MoverSim.prepare` before the
tick. The envelope a mover reads (`./footPlant`, the plant's own `WeaponRaise`) stepped once a game frame on a
`GameFrameAccumulator` of its OWN, counted from the mover's placing -- where every other frame end of a mover is
stateless in the command's number (`throttleFrameEnds`: the throttle's frames, the push's frame, the cache's). Two
movers whose tick counts since their placings differed by an odd number stepped the weight on opposite ticks of a game
frame; the cache, taken on the frame's end, then began a frame apart.

**Who runs a tick the other does not** (each read at its source, and driven in the twin):
- nobody at a record spawn: the room's seeded mover runs its first frame at once (`Walker.runSeedFrame`, three ticks) and
  the page's respawn seeds at the told point, runs the same frame and replays the commands after the spawn's `after`
  (`WalkMode.respawn`, `NetClient.spawned`) -- in step, heard one or two commands late alike;
- a page that ADOPTS the room's body where it stands (`Walker.adopt`: a resume on a new walk, `NetClient`'s `resume`; a
  spawn the room did not seed) -- out of step when the room's mover had run an even number of commands on it, its seed
  frame's three ticks before them (a reconnect before the first command is that case);
- a dropped socket: the page's walk goes on running commands the room never has -- until the RESUME, which places the
  page's mover afresh (below): there is no walk that runs on past them unplaced;
- This part isn't published.
- not a rewind (`WalkMode.rerunFrom` lays the kept state back, the plant and its envelope with it, `Walker.saveState`,
  and runs the same commands), and not a correction (`NetWalk.nudge` moves the feet and runs no tick).

**The original** runs the raise's tick once in the body's frame function (`FUN_00551ec0`: `FUN_005dfc80` at D:L418611,
under the bit the controller's tick answered, D:L418526-418531, before the stick is copied for the driver,
D:L418613-418615): once a game frame, on the frame's one clock -- the raise, the move and the cached points share it.

**The cure** (`Walker.plantTick`, `FootPlantTick.frames`): the envelope still steps once a game frame, on the tick that
ENDS the walker's game frame -- `throttleFrameEnds` of the tick's own number, the tick the cache is taken on (a tick
about a game frame long is its own frame, as the cache's). The rule is the one the port had; only its PHASE changed
hands, from the plant's count to the command's number. For a mover ticked from its placing with no numbers nothing
moves (the plant's count from its reset and the walker's frames from tick 0 are the same law, the same boundary guard:
pinned). For a numbered mover whose placing fell on the other tick of the numbering's frame, the weight's steps move by
ONE 60 Hz tick, the page's and the room's alike. `./weaponRaise` is not edited: its clock is fed whole game frames.

**The resume** (the delta review of `e4a8a64916`, its finding 1; cured on the same branch). A page's resume PLACES its
mover where the room's body stands, in its posture (`WalkMode.resume`): its envelope starts at 0 and it keeps no cache,
whatever the rifle was doing. The room's mover kept its own. Through the real room's park and hand-back (`Room.leave`,
the neutral steps, `Room.hello`; a respawn room in play), the rifle up and kept up, a crouch pressed 0 to 8 commands
after the resume at a wall 11 to 18 u ahead:

| the outage | the room's weight at the resume | presses split, of 64 |
|---|---|---|
| the seat PARKED 0, 6, 12, 18, 24 ticks (its body stepped with neutral commands, `PARKED_BODY_NEUTRAL_ADAPTATION`) | 1.000, 0.790, 0.590, 0.389, 0.189 | 24, 24, 22, 19, 17 |
| parked 30 ticks or more | 0 | 0 |
| a SILENT link, its old socket still open (the body is not stepped), 0, 60, 240 ticks | 1.000 | 24, whatever its length |

Each split: the page took the crouch and the room refused it for as long as the rifle stayed up. Who reaches it: any
resume inside the body's 20 s hold whose rifle is still commanded up -- a silent link needs no timing at all (the page
gives the link up after 4 s, `LINK_SILENCE_MS_ADAPTATION`, and resumes); a close the page sees is retried AT ONCE
(`netPage` `retryDelayMs(0, reached)` is 0, once in 10 s), the resume then costing a re-token and a socket's handshake
with no timer in it -- under half a second on a near server (read in the code; no live link was timed).

**The hand-back** (`Room.handBack`, `Walker.handBack`; the delta reviews of `e4a8a64916` and `ad25dab8c8`; the port's
own netcode, RECONNECT-GHOST, OT.R59: a labelled adaptation with no original). The page's placing starts a body
afresh; the `resume` event tells only the place, the facing, the posture, the firearm in the hand, the launcher held
and a turret -- no clip, no waiting stance, no raise, no stick. So the room's mover starts afresh what its commands
write again, BY THE PLACING'S OWN LIST: `Walker.reset` is in two parts -- what it writes itself is the body, which a
hand-back KEEPS, each name with its reason in `HAND_BACK_KEEPS_ADAPTATION`; the rest is `Walker.startAfresh`, which the
placing and the hand-back both run. Two tests hold the lists together (`viewer/test/weaponLinePushMover.test.ts`): the
states' -- one mover state, handed back and placed: the two WHOLE kept states, `state` field by field, may differ on
kept names only; it cannot miss a field however it is written -- and the source's (a name `reset` writes itself that
the keeps do not list fails: plain, compound, indexed and nested writes and calls; it cannot see what a called method
writes, and refuses `this` handed to a helper). The queue is empty and the seat no longer parked
after the hand-back, so nothing runs on that mover before the resumed page's first command.

| started afresh at a hand-back | can keeping it part the room's body and the page's placed one, on a later command? |
|---|---|
| the WAITING stance request | yes: with the raise back at 0 the room's retry took a crouch that had waited, on the first resumed command (4 outages, 6 walls: every run at `ad25dab8c8`); the press is now forgotten on both sides alike |
| the raise envelope and the plant; the weapon cache and the frame's push | yes: the table above |
| the stored contact | yes: the climb's offer reads it (`./traversal` `keepContact`, `Walker.storedContact`; `FUN_005b3ce0` reads `+0x10ac`, D:L469121-469127) -- a climb asked on the first resumed command; not the running jump (`JUMP_CONTACT_PROVEN` ships 'none') |
| the obstacle slot | not today: the obstacle's push ships held and its other readers only keep or clear it; started afresh so it cannot when the push is on |
| the prone tilt's clock | yes: the reviewer's probe, the root tilt's quaternion up to 1.69e-3 apart; both now count from the hand-back (the clock is still counted, not numbered: the class stays, LATER) |
| the last floor hit | yes, where two floors' regions overlap: the page's first pick reads every layer |
| the ground state | yes, at a take-off on the first command (the state the feet left the floor in) |
| the stick's ramp and the ground speed (`HAND_BACK_RUN_RESTARTS_ADAPTATION`) | yes: 5.46 u in the open after a silent link (measured); now one place command for command |
| the walked frame's height (`forgetFrameHeight`), the floor contact with its frame's push, the correction's hold -- §9.5's records, with the merge of r4-prone (2026-12-15) | yes for the first two: a drop left from the frame's first tick would measure the frame's fall from other feet than the placed page's, and a kept floor contact would go on pushing a prone body off a face the page's body does not hold; the hold is the page's own (the room takes no correction: its flag is never set). In the air all three are already clear (`leaveWalkedGround`). A prone body crawling over a 5 u step-down through a silent link's resume is one stance and one place on every command after, wherever the link dropped (pinned at seven points: two on the top, the step-down's own command, and one, two, five and twelve commands after it). **Measured, a probe of 2026-12-15, one line moved back at a time**: with the floor contact and its frame's push KEPT at the hand-back, the room pushes on off the face and its page, placed afresh, does not -- 6.16 u apart for a link dropped on the step-down's command, 3.73, 1.30, 0.70, 0.10 and 0.05 u on the five commands after, nothing from the sixth. The hold kept parts nothing (the room's flag is never set). The frame's height kept parts nothing in those cases, nor through the real room at all (at a command boundary the drop is never still on the books: the review of `945040306d`, 71 drop points x 2 frame parities x 3 outages); at the mover's level it does -- a hand-back on the step-down's own tick, mid-frame, the drop still recorded, parts the two by up to 5.65 u crawling on and 7.85 u lying still (the review's probe over ledges of 3.4, 5 and 7 u, 720 hand-backs; 0 at every one started afresh; the floor contact kept, 5.81 and 7.67 u there). So all of the first two are in the list on a measured case; the hold on its reason |

KEPT, the room's authority or told to the page: the place; the posture and the stance word; the firearm; THE FALL and
its landing (a dropped link must not end a fall: its landing is judged from where it began); EVERY CLIP on the body;
a slope slide. The health is the room's own, not the mover's.

**What the other pages see of a runner handed back**: his body never steps back. Held where the outage left it, it
starts its run from rest and ends 5.46 u short of a run that never stopped -- the ramp's whole cost, within a quarter
of a second, and the same 5.46 u his own page used to be corrected by. **What a shot or a hit reads**: nothing of it
is the hand-back's. A seat's rewind history (`Player.history`, cleared only at a spawn) and its hit poser (rebuilt only with a new mover) are not touched by `Room.handBack` or by the mover: a round fired
before the drop and judged after the hand-back meets the same records at the same distances (pinned, through the
room's rewind). From the hand-back on the body's snapshots are a standing body's, posed as every page draws it; a
round rewound to the one snapshot interval that brackets the hand-back takes the newer snapshot's pose, as the
drawn-past rule always has.

**Named, not cured** (the page would have to be told them; LATER 2714 and 2715; the numbers beside this lane's own
are the delta review of `6dbfaf6e69`'s probes):

- **A body IN THE AIR or UNDER A CLIP at the hand-back** still differs from its page's placed body until it lands or
  the clip ends. Off a 60 u drop the page's placed body stands on the floor below at once while the room's keeps
  falling: 54 to 60 u apart until the room lands (it lands once, on the command it would have; a dropped link ends no
  fall). Mid-jump: 12.7 u. Under a crouch's transition clip, taken during a park, the room's root travels and the feet
  stand 1.26 u apart (pinned here; up to 1.74 u in the review's probe), with no stance split.
- **A CROUCH RUN at the hand-back splits the stance WORD** (older than this row, and not the cached reach's: the same
  with the rifle down and with no hand-back reset). `resume` tells the page the POSTURE (`Room.resumeEvent`), which the
  page lays as its stance; in a crouch run the posture is standing while the word is crouched. The page is laid
  standing; the room keeps the word: the words differ on every command after the resume, and once the stick is let go
  the room crouches and the page stands -- 59 of the next 60 commands in the review's probe -- until the next stance
  press. Pinned: an `it.fails` expecting one word and one posture (registered), and a plain case holding what the port
  does. Its cure is the resume's: the event telling the stance WORD -- the page already lays what it is told as its
  word (`WalkMode.resume`), and the ground tick makes the run's standing posture from the word and the stick on both
  sides -- no new field on the wire.
- **After a PARK** the room's stick was last read at rest (the neutral commands) and the page's was held: the idle
  frame's read is no placing's to reset, and the room's run starts one command late, a stride (1.08 u; 0.44 u at a
  0.4 stick) apart, as before (pinned). The same class PRONE, at a step-down (the review of `945040306d`; its probe,
  not a case here): parked 6 ticks and resumed, with the frame's parity against it (11 of 24 drop points) the room
  trails its page by one game frame of crawl -- 5.04 u at the step-down's push, then 0.36 u a harness with no
  correction never closes (the page's reconcile would); a silent link: 0. And under `'raised'` (the review of
  `6907427df3`): a body held 14.715 u off a tall wall, parked 6, 12 or 40 ticks, resumed with the stick held, walks
  in 1.08 to 2.35 u and is put back out, the room one command behind its page (0.68 to 0.77 u; 0.016 to 0.024 u still
  after 90 commands with no correction); the stick at rest, or a silent link: 0 (§11.14).
- This part isn't published.

**What reads that envelope** (every reader, by a search of the four packages): the plant's own gate (the weight
exactly 0, `footPlant.ts` `FootPlant.tick`); the obstacle slot kept or cleared at a refused crouch (`placeGate`,
`OBSTACLE_SLOT_CROUCH_KEEP_READING`); the crouch gate's cached reach (`crouchRefused`); the weapon line's push (held)
and the weapon cache (`weaponLinePushed`, `weaponCacheOn`, `weaponCacheInput`). NOT the drawn raise (`./play`), NOT
the hit pose (`./net/hitPose`): each has a `WeaponRaise` of its own on its own clock, untouched; no shot's timing
reads the mover's.

**Held by**: the twin's 64 cases (30 red before their cures: the frame's 17 -- the eight presses above, the four
drops, the adopted page, the lost command, the lowering's end -- the resume's 9 and the waiting crouch's 4; the rest
controls, the even counts, the prone body's seven and the named gaps), and the mover's six (`weaponLinePushMover.test.ts`: two movers numbered alike step the weight on the same
commands whatever each ran before; it steps on a frame's end and no other tick; an un-numbered mover as before;
`Walker.handBack`'s lists and states). No pinned hash moved (the six,
the hit pose's ten files, the replay pins). A recording replays as recorded: it holds the room's snapshots, not the
movers (`match/src/replay/format.ts`).

**Still open, named** (the first two measured by the delta review's own probes, not by this lane's tests):

(a) This part isn't published.

(b) **The prone tilt's clock** (`Walker.tiltClock`, counted from the placing; another lane's) splits page and room
TODAY, on `agent/next` as on this branch: prone on a 0.2 slope, a page placed or adopted 3 ticks off the room tilts on
the other tick, the root-tilt quaternion differing by up to 1.69e-3 from the first command; the feet stayed identical
in all 8 runs; an even offset, and a seeded page, gave 0. The plant's idle phase (`FootPlant.phase`) does NOT split:
0 in 10 runs -- it restarts at every still start.

(c) **Which tick of the frame**, re-filed as read. "Once a game frame" is the source's. "On the tick that ENDS the
frame" is the PORT's choice, a declared deviation of the 60 Hz tick (MISSION R8), the same on the page and in the
room: the original steps the weight BEFORE its frame's move (`FUN_00551ec0`: the controller's tick and its bit,
D:L418526-418531; `FUN_005dfc80` at D:L418611, skipped while the top's word is 8, a dead body, D:L418606-418608; then
the stick is copied, D:L418613-418615, and the body moves), so the frame a press is read in already moves under its
first step. In the port a frame's first tick reads the weight from before that frame's step: a press's frame moves one
60 Hz tick later under its raise than the original's. Stepping on the frame's first tick instead would move every
mover, numbered or not (the pinned hashes): not made here.

### 11.14 The head line's raise arm, built and switched off (2026-12-15, branch `agent/r4-headraise`; reading, pending review)

On the main controller's word, after §11.12: the arm is the original's, P1 scores it, and both of the owner's stuck
rows wait on it; what turns it on is the owner's choice (HUMAN_TASKS H110), so it ships OFF.

**The source** (read here in r0001; `FUN_0054aa30`): the pass copies the cached firepoint `+0x14b0..+0x14b8` as it
begins (D:L415168-415170); the head segment's end takes the muzzle arm when the frame is still or forward (D:L415471)
and the top is looped with the raise envelope's LINEAR weight over 0 and the state not 5 (D:L415475-415478: `+0x458`
of the `int *` there is the byte `+0x1160`), or the state is 2, or a stance transition is on top (D:L415479-415482); on
that arm the end is the head's point + the facing x (the facing . 1.1 x the firepoint) (D:L415472, the float
0x3f8ccccd; D:L415483-415485). r0004's twin `r0004:0x0054f700` has no body in the export; the readers' lane read the
same in its machine words (`origin/agent/r4-readers`), not re-read here. The port had built the prone and transition
arms on a lowered table (`HEAD_LINE_MUZZLE_READING`) and not the raise.

**The build** (`viewer/src/mover.ts`, `Walker.bodySegments`; `HEAD_LINE_RAISED_ARM_READING`): the fourth value of the
owner's switch `WALL_HEAD_LINE_OWNER` (lane H110's, merged in at `a3c0453d17`: 'cast' ships; 'dropped';
'stand-off-only'), **'raised'** = 'cast' with the raise arm: for a body that keeps the cache (§11.9), the frame still or
forward, the top looped, the walker's raise weight over 0 and no hand grenade up, the head line runs along the facing by
1.1 x the CACHED firepoint's forward part. The cache is kept under 'raised' as under its other readers. With the
switch at 'cast' nothing is read and nothing moves.

**Scored on PC 1's P1**, through H110's test-only seam, the weapon line's push HELD as it ships
(`test/weaponLinePushGuardwall.devdisc.test.ts`; red `34724d1f95`, 5 of 25; green `905452d16e`):
| the leg | the capture | 'raised', the push held | 'raised' and the push both on (two seams) |
|---|---|---|---|
| full stick | 15.15-15.35, range 14.01-15.80 | 15.80, in range; the points within 0.3 u | 15.80 |
| half stick | 12.74 | 12.73; the points within 0.1 u | 12.73 |
| the look 19.45 up | 11.38 | **12.14**: 0.76 u out, inside the head line's frame window 10.66 to 12.74; the points within 0.2 u | 11.46 |
| the look about 19 down | 15.86-15.89, range 14.78-16.38 | 16.13, in range; the points within 0.3 u | 16.13 |
The twist's rule is 'wall-kept' in every leg, as the rig saw no replacement fire; the rests after the lower are in the
centre line's window. Through the real room (match `test/roomCrouchReachTwin.test.ts`) the room's body and the page's
prediction are held at one distance command for command -- on the walk-in raised 45 u out, and (the review's F2,
cured by §11.13) with the rifle raised CLOSE TO the wall: before that cure the page was put out on the raise's command
and the room later, 5.53 u apart with the stick held and 4.00 u standing still, and a raise in mid-walk left 0.0009 u
for good (the two caches, first taken a game frame apart, still differed by 0.0008 u in the firepoint's forward part
at first contact; the head line stopped each body at 1.1 x its own, and a body it has stopped stays where it was
stopped -- the hold is a window, not a point: that walk-in rests at 14.716 where the raise at the wall rests at
14.521).

**PC 1's P2 and T3, the rest and the shot** (2026-12-15 and 2026-12-16; captures of the original, unscored, one
machine; §11.11): walked in rifle down to rest, one shot puts the body out to 16.572 (16.577 in some trials), where it
holds. On the disc's own wall (M51's `g160_1`, `test/weaponLinePushGuardwall.devdisc.test.ts`), under `'raised'`: the
shot puts the port out 10.60 / 10.60 / 14.60 / 16.51 a frame to 16.571, where it holds (16.570 with the weapon line's
push on as well); as the build ships the shot moves nobody. **The cache on that path is the capture's** -- one shot
at the rest and no fresh one (T3's A2 and A3-20): the capture reads (8.31, 14.14, 1.32) and (15.97, 12.03, 0.35), the
port (8.31, 14.11, 1.27) and (15.97, 12.03, 0.26), within 0.09 u; and it STAYS in both with the look steered on to
+20.30 and +38.87 (the look's point 27.30 / 35.66 over the feet; the port's 27.31 / 35.67). Straight to +40.28
(A3-40) both FOLLOW the look -- (4.12, 17.65, 1.63) and (9.59, 23.42, 0.85) beside (4.10, 17.64, 1.53) and (9.53,
23.48, 0.79) -- and a crouch pressed there is taken at once in both, the body ending 17.92 / 17.77 by the trial and
17.83. The pinned target itself: the capture's `+0x1494` is 21.23 u ahead of the feet, made by the twist's third
stage on a frame of the put-out (the feet 10.394 u out, the firepoint's forward part 14.19; §11.11); the port's is
21.00 ahead, 0.22 short, because its put-out's frame stood 10.60 u out.
[WITHDRAWN 2026-12-16: "the firepoint 0.99 u HIGH". This paragraph set the port's cache after its FIRST shot beside
the first record's (8.48, 13.71, 1.19) / (15.90, 11.04, -0.13), which is the capture's cache after its SECOND shot,
fired standing 16.57 u out with the pin made there (16.90 ahead); a body put there still holds that one to 0.1 u,
§11.11. On its own path the firepoint's height is 12.03 beside 12.03. Also withdrawn: "the rest before the shot is
6.045 against the capture's 6.413, pinned as differences" -- a rest compares with a capture's only as inside the
stop's reach plus one game frame's move (§11.11: the capture's own rests are 6.052 to 6.058 and 6.408 to 6.419 by
the vsync its set-up write landed on).]
**Named, not built, of this path**: the put-out's frames (the capture's 8.74 / 10.39 / 14.14 / 15.91 / 16.21 / 16.26 /
16.27 / 16.58 from a rest of 6.058: eight frames where the port takes five) and the crouch's transient at +40.28 (the
capture goes IN to 15.94 over 8 vsyncs, OUT to 18.45 by the 22nd and back to its rest; the port goes straight out
0.07 u a frame). The twin's standing case (a synthetic vertical wall, both movers): 16.571 on both, on one command;
with the stick held, 14.521.

**A resume under `'raised'`** (the delta review of `e4a8a64916`, finding 5; §11.13's hand-back, measured through the
real room's park and hand-back). Both movers start their raise from 0 -- the page's placing, the room's hand-back --
so the raise arm lets go until the weight is over 0 again. The stick at REST: nothing moves -- the room's body and the
page's stand at the hold through the resume, command for command (a silent link of 60 ticks, parked 12 and 0 ticks).
The stick HELD through a silent link's resume, or a park of 0 ticks: both start from rest, walk in 1.58 u over five
commands (14.52 to 12.94) while the arm is let go, and are put back out to the hold as the raise returns -- ONE
distance command for command. After a park of 12 ticks the room's run starts one command after the page's (the idle
frame's read, §11.13's named gap): up to 0.77 u apart, both back in the hold's window.

**Named, not built** (each in `HEAD_LINE_RAISED_ARM_READING`, with what would settle it): an AI's body and an
escortee's keep no cache and so keep the line as 'cast' has it (pinned) -- the original's head line reads the cache of
every body; the hold STEPS with the gait at the run and the port stands still (`it.fails`: a phase for the gait, the
rig's per-frame records); the look-up leg's 0.76 u with the push held (`it.fails`); PC 2's yawed rests (§11.9); the
look-ahead, which reads the same cache in the original and the lowered table here; the prone and transition arms,
which the original takes on the SAME 1.1 x cached firepoint (one expression for the three conditions, D:L415472,
D:L415483) and the port keeps on the lowered table (`SEGMENT_FIREPOINT_READING`: 15.94 prone, the transitions'
stance's). 'stand-off-only' is not offered with the raise arm.

**The ladder** (the original's condition: the top looped, the raise's weight over 0 AND the state not 5,
D:L415475-415478; state 5 is the ladder, research 203): the port needs no such test. On a ladder the traversal has
the tick (`Traversal.tick` answers true for the ladder's kinds and `Walker.step60` returns before the ground move), the
climb writes the feet itself, and the segment pass (`resolveSegments`, `bodySegments`) is never cast there.

**The current firepoint node** (2026-12-16, the review of C116, finding (1), and the main controller's word on its
neighbour; branch `agent/headraise-cure`; reading, pending review; `test/weaponCacheFirepointNode.test.ts`, red
`a6c481eaa0`, 3 of 9). The original keeps two things apart: the picked mount's NODES, `+0x14ac` (the aimpoint) and
`+0x14bc` (`m_curr_firept`), looked up afresh at every mount switch (r0001 `FUN_005a60d0` D:L461842-461845,
`FUN_005a64c0` D:L462012-462015, `FUN_005a6b70` D:L462087-462090, and D:L462128-462131), and the cached POINTS
`+0x14a0` / `+0x14b0`, written once a frame only through those nodes (`FUN_005df450` D:L493880-493889, whose writer
`FUN_005df930` writes nothing for a null node, D:L494057-494058; r0004 `FUN_005e6c20` D4:L536063-536072 and
`FUN_005e7100` D4:L536240-536241). The readers part on it: the head line asks the NODE first and runs along the travel
with none (D:L415441-415456), whatever the cache holds; the weapon line's two pushes answer nothing without both nodes
(D4:L454365-454367, D4:L454489-454491); the crouch gate reads the cached point with NO node test (D:L418958-418963;
D4:L457701-457707). The port had one thing for both: `Walker.weaponCacheNow` returned the kept cache before it looked
at the mount, and the frame end dropped the cache when the mount had no node. So, with the RPG-7 (its model names no
firepoint) taken up between two cache samples: (a) under `'raised'` the head line ran on the RIFLE's cached firepoint
until the frame end (16.29 u along the facing where the travel arm's is 4.9) -- the reviewer's finding, only under the
switched-off value; (b) AS IT SHIPS, the crouch gate read the rifle's kept point until the frame end -- the original's
own behaviour, not a fault -- and then fell to the rifle-down reach (1.2 x 10.84) where the original keeps waiting on
the rifle's last cached point: a departure in the gate that ships ON. The cure (`0902a6e839`): `Walker.weaponNodesNow`
reads the picked mount's model's points in the points table; the head line asks its firepoint node, the push both;
the frame end KEEPS the cached points, not stepped, over a mount with a null node, and the next frame end with both
nodes seeds afresh (as it did when the cache was dropped). What changes for a player: with the rifle up near a wall,
taking up the RPG-7 while the raise is still on, a crouch waits on the rifle's last reach (16.46 u for the M4A1 SD
standing at the rest look) for as long as the raise stays on, as the original's, instead of on 13.0; once the raise is
let down the port keeps no cache (`WEAPON_CACHE_READING`) and the gate reads the rifle-down reach, as before. The push
was already answered for the RPG-7 by the weapon line's own node test (no line without a firepoint, `weaponLineLength`;
the original's `FUN_0054e8f0` D:L416882): pinned green. NAMED, not built: (1) the original's aimpoint is written through
the RPG-7's own aimpoint node while its firepoint is kept; the port keeps both points, which only the push reads, and
the push is answered off there; (2) the frame end that finds the nodes again seeds the cache from the untwisted pose,
where the original's twist steps from the kept firepoint; (3) the empty mount (`WEAPON_LINE_MOUNT_NONE_PLACEHOLDER`,
not wired) takes the same path.

Research 217 section 2.2a (lane H110's): its two sentences that said the raise arm was not built are corrected on this
branch, by part, on the main controller's word; the rest of that account is that lane's.

### 11.15 PC 1's P3: the crouched gait at both walls (2026-12-15; a capture; unscored; one machine)

PC 1, r0004 on PCSX2, the M4A1 SD, 18 trials, three a leg, the crouch a light-Triangle tap (`+0x174` = 1 in every
trial); read through the Shadow seat's mail line of 2026-12-15T22:32Z (the records are on the rig). Three legs at each
wall: FULL (the crouch run: the stance word crouched, the body standing and running), HALF (the crouch walk), STILL
(walked in rifle down, then one shot). The port is run in the SEPARATE stance mode, the one OT.R93 holds to the
original (in COMBINED it makes no release push), its commands numbered
(`test/weaponLinePushGuardwall.devdisc.test.ts`). A dev-disc run beside a capture: nothing here is scored.

**RE-RUN ON THE ROOM'S CLIP SETUP (2026-12-16, the review of C116, finding (2); branch `agent/headraise-cure`, red
`4731ca17f2`, 8 of 43).** The table below as first written ran the port's walkers with no clips and no root tracks,
where the room installs both (match `room.ts` `newSim`), and without the roots an action's travel is its mean. The
release of a crouch run is such an action (the stance transition), so its numbers were not what ships. Every number
below is now the room's setup's; the mean travel's are kept in one test case labelled FALLBACK, NOT WHAT SHIPS, and in
square brackets here where they differ. What moved: the release's push-out, 12.79 -> 13.64 at the low wall (+0.85) and
12.85 -> 13.69 at the tall (+0.85), which puts it 0.84 / 0.79 u PAST the capture's 12.8 / about 12.9 where the note had
it on them; and so the STILL legs, which start where the release leaves the body: there the aim twist keeps the wall
point (`'wall-kept'`) and turns the rifle up (the firepoint 13.14 u high where the capture's is 6.45 / 6.31), the raise
arm's 1.1 x its forward part falls short of the body, and the shot puts it out nowhere (14.482 / 14.534 on the mean
travel, the capture's 14.48 / 14.53); the rests by about 0.03 u; the crouch-walk holds by 0.03. The L-legs, P1, P2 and
the tall wall's CHECK are unmoved by the clips (no transition in them).

| leg | the capture | the port as it ships | with the raise arm (`'raised'`) | with the push on as well |
|---|---|---|---|---|
| LOW, crouch run: the hold | 13.5-13.9, stepping, mean 13.7 | not held: 7.06 [7.03] | not held: 7.06 [7.03] | **13.71** |
| ... the rest after the lower | 6.86 | 7.062 [7.033] | 7.062 [7.033] | 6.373 |
| ... on release | pushed back OUT to 12.8 in 30 frames | **13.64** [12.79] | 13.64 [12.79] | 13.64 [12.79] |
| LOW, crouch walk: the hold | 16.03, one distance | not held: 9.67 [9.63] | 16.37 (0.34 far) [16.34] | 16.37 |
| ... the rest; on release | 9.785; stays | 9.668; stays [9.629] | 9.668; stays [9.629] | 9.763; stays |
| LOW, still: the rest | 7.033 | 7.062 [7.033] | 7.062 [7.033] | 7.062 |
| ... "the shot pushes out to 12.82, then 14.48" | 12.82, 14.48, stays | 13.64, then nothing [12.79, nothing] | **13.64, then nothing** [12.79, 14.482] | the same |
| TALL, crouch run: the hold | 14.25-15.79, mean 15.06-15.16 | not held: 6.25 [6.23] | 15.57, one distance | 15.46 |
| ... the rest at the lower | 5.60 / 6.97 / 6.04 | 6.254 [6.226] | 5.438 | 6.006 |
| ... on release | pushed out to about 12.9 | **13.69** [12.85] | 13.69 [12.85] | 13.69 [12.85] |
| TALL, crouch walk: the hold | 14.97 / 14.63 / 14.95 (14.53-14.99) | not held: 9.59 [9.56] | 15.19 (0.20 past) [15.16] | 15.19 |
| ... the rest | 9.56 / 9.64 / 9.63 | 9.593 [9.564] | 9.549 [9.608] | 9.549 |
| TALL, still: the rest | 6.261-6.317 | 6.254 [6.226] | 6.254 [6.226] | 6.254 |
| ... the shot's two steps | 12.97, 14.53, stays | 13.69, then nothing [12.85, nothing] | **13.69, then nothing** [12.85, 14.534] | the same |

The cached points while held, the capture's beside the port's under `'raised'` (the aimpoint, then the firepoint):
LOW run (-6.08, 13.83, -0.26), (-13.74, 12.39, 1.34) / (-6.10, 14.02, -0.28), (-13.78, 12.39, 1.25); LOW walk (-7.25,
11.71, -2.27), (-14.97, 10.77, -0.43) / (-7.28, 11.80, -2.36), (-15.00, 10.84, -0.49); LOW still (-6.43, 7.87,
-0.42), (-13.66, 6.45, 2.61) / (-5.26, 10.37, -0.68), (-12.17, 13.14, 2.27) [on the mean travel (-6.58, 7.93,
-0.41), (-13.90, 6.57, 2.51)]; TALL run (5.08, 15.71, 0.92), (12.96,
16.81, 0.11) / (5.11, 15.67, 0.93), (13.00, 16.70, 0.14); TALL walk (6.27, 14.23, 2.35), (13.47, 16.83, 0.04) /
(6.29, 14.19, 2.38), (13.53, 16.72, 0.11); TALL still (6.25, 7.85, 1.58), (13.91, 6.31, -0.05) / (5.05, 10.37, 1.64),
(12.37, 13.14, 0.01) [on the mean travel (6.42, 7.81, 1.61), (14.12, 6.27, 0.09)] -- every moving leg's point within
0.25 u on the room's clips; the still legs' 6.7 to 6.8 u high there (the twist's other state, above). At the low wall the port's target lies over the top on the far
ground, 77 u under the feet, through the crouch run's hold, as the rig's.

**What P3 says of the port** (on the room's clip setup, 2026-12-16). (1) With the raise arm, and the push at the low
wall's crouch run, every MOVING crouched leg is the capture's to within half a unit. At a wall lower than the look the
crouch run's hold is the weapon line's PUSH, not the raise arm: its head line passes over the top (as L3's standing
walk-in, §11.9). (2) As it ships no crouched rifle-up leg is held (5 to 9 u nearer than the original stands): the
owner's H110 switch and the held push, nothing new. (3) The release's push-out (the crouch run let go:
`CROUCH_RUN_RELEASE_PUSH_READING`, research 217) is NOT the capture's at M51: 13.64 / 13.69 against 12.8 / about 12.9,
0.84 / 0.79 u further (registered expected failure). The first write of this section called it the capture's (12.79 /
12.85) on the mean travel; withdrawn. Unread: whether the transition's root travel, the head line's muzzle arm through
it or the segment push's frame makes the 0.8 u (H405's synthetic tall wall, on the clips, ends 12.85 against house2's
captured 12.88: a different wall and approach, LATER 2629); settled on the rig's per-frame records of a release. (4)
The STILL legs follow the release: 0.8 u further out the twist keeps the wall point and turns the rifle up, and the shot
moves nothing (registered, both walls) -- the capture's "the shot pushes out to 12.82, then 14.48" is the release's push
and then the raise arm, which the port shows only on the mean travel. (5) Pinned as expected failures (registered): the
crouch WALK's hold, 0.34 u far at the low wall and 0.20 to 0.56 u at the tall -- unread which of the crouch walk's pose,
the head line's height or the frame's window makes the tenths. Pinned as measured, not this row's: the rest after the
lower with the push's seam on at the low wall (6.37 against 6.86), the centre line's window.

**The rests in this table are compared no closer than a game frame's move** (2026-12-16, by WALLPUSH-T3-PC1's vsync
finding, §11.11). These legs were captured before the rig fixed the vsync of its set-up write, and a walk-in's rest
is the stop's reach plus up to one frame's move, by the phase the walk began in: the capture's own three trials of
ONE leg rest 5.60 / 6.97 / 6.04 (the tall wall's crouch run). So the port's 5.438 there under `'raised'` -- which a
review called the one number further from the capture than today's build (6.226) -- is no departure, and a line
that held the still leg's rest within 0.05 u of the capture's 6.261 is withdrawn from the test; each rest stays
pinned as the port's own number. Where a rest agrees to the hundredth (7.033 at the low wall's still leg) the phase
happened to; nothing is claimed from it.

## 12. The crouched step-up's unit (R0004-MOVER row 3a, 2026-12-14; reading, pending review)

The parity ledger's row AlignForClimb `r0004:0x005b7cc0` (MISSING; lead L82; LATER 1720; research 313's R313.9). Read
whole by this section's author in the r0004 export (D4:L509204-509300) beside r0001's `FUN_005b1a10`
(D:L467857-467943); the unit itself was read before (W5 B2, 2026-11-28; LATER 1720).

### 12.1 What r0004 does

AlignForClimb writes the steer's record on the climb's pushed play (research 313 s8.6 has the record and its law). The
two builds are the same line for line but for two things:
- **In the "Step up" branch**, after the `refPt` y's + 1 that both builds add (D4:L509257; D:L467905), r0004 adds
  **1.0 to the `refPt`'s z when the stance request `+0x374` reads crouch** (D4:L509258-509260). The stored z is the
  clip's own -8 (the edge 8 ahead of the root at the clip's start); + 1 makes it -7, so the aligned start sits 7 back
  from the edge's target and everything the clip then does -- its end with it -- lies 1.0 further on, along the
  recorded facing. No other kind takes it (the hang D4:L509243, D4:L509278-509281; the medium's blend
  D4:L509268-509276; the climb over D4:L509263-509266; type 0x2a D4:L509251).
- **At the record's end** r0004 clears `+0x1061` bit 1 and sets bit 2 (D4:L509296-509297), for every kind that
  reaches it; r0001 touches neither.
The request reads crouch at the align for a SEAL crouched at the push: the push writes it (r0001 `FUN_00588bc0`
D:L446244-446274: for a SEAL not standing, on "Step up", type 0x2a and "Climb medium"), before AlignForClimb is called
(r0001 `FUN_005b2620`, D:L468433-468504). **And for a STANDING SEAL whose request is crouch** (Codex C59 (2), read whole
in r0004 by this section's second author, 2026-12-14; reading, pending review): the climb's start `r0004:0x005b8920`
calls, for the step's kind (4), `r0004:0x00586110` and then AlignForClimb (D4:L509856-509865); `r0004:0x00586110` pops
the stack to index 1 for posture 0 and to 2 otherwise, touching only `+0x375` (D4:L482843-482872), and pushes the Step up
for posture 0 or 1 alike (D4:L482873-482889; only a prone body's branch writes `+0x374`, D4:L482875-482879); the push
`r0004:0x0058e160` writes `+0x374` = 1 on Step up, 0x2a and Climb medium only for a body whose `+0x174` is not 0
(D4:L486894-486924), and leaves it for a standing one. So a standing body that holds a crouch request into the step --
a crouch the step's own face refused with the rifle up and kept (§10.3; the gate's ahead segment, 7.8 over the feet,
meets a face of 8.47) -- is aligned 1.0 further by the same term. At the climb's end the pop reveals the stand base
(index 1); its state write `r0004:0x0058fcb0` writes `+0x174` alone (D4:L487477-487481, through `r0004:0x0028f340`
D4:L143003), so the request is still crouch, and the applier's next ask takes it through the gate (D4:L457579; crouch
from stand, D4:L457729-457731), as any kept crouch is taken: **the body ends the climb standing and then crouches by the
Stand -> Crouch handler**, where a body crouched at the push ends on its crouch base with no transition
(`CLIMB_CROUCH_END_READING`). This matches Codex's reading; the source does not refute it. [HS-059, 2026-12-22: a body
crouched at the push ends the same way -- standing a frame, then the handler; the pop writes the clip's own posture 0
(`FUN_0058c710` D4:L485780-485811), research 313 section 8.4.]

### 12.2 The build

`viewer/src/traversal.ts`: `STEP_UP_CROUCH_REF_READING` 1.0, taken through one helper (`refAhead`) in the four places
LATER 1720 names -- the aligned start (`Traversal.startClimb`), the steer's stored `refPt` z (`climbClip`'s tilt
record), the end's floor pick (`uncutPast`), and the owner's no-floor guard (`stepUpEndFloor`, the seat's and the AI's
start alike). **The condition is the request as the align reads it** (`stepUpCrouchAsked`, Codex C59 (2)): crouch for a
crouched body, and for a standing body whose request is crouch, sampled BEFORE `startClimb` stands the mover (the port's
stance writer clears the request; the original's start does not, §12.1). *Was* (row 3a's build): the stance alone
(`crouched`), so a standing body with a kept crouch was aligned at the standing distance, its end and the guard asked
there, and its request dropped. No Walker state is added: the climb's record (`crouched` for the base the end reveals,
`crouchAsked`, new here, and `request`) lives on the moves, outside the walker's kept state, as before. A crouched step-up's body, and
a standing one keeping a crouch, now end 1.0 u further onto the top; a standing one with no request is unchanged, and
so are the crate, the medium, the hang and the climb over (no term there, D4:L509243-509281).

**The end, for a standing body keeping a crouch**: the climb's record carries the request (`request` 'crouch', for the
step-up, the crate and the medium, whose end reveals the base), so the body ends standing with it pending and the
applier's next tick takes the crouch through the gate (`Walker.retryStance`; in the port the end's tick is the
traversal's, the gate asked on the next). Not carried, named in `startClimb`: the same request into the hang or the
climb over -- no branch of the push writes it for a standing body (the hang's 0x22 and 0x21, D4:L486755-486769,
D4:L486864-486878), but what the hang and the climb over then do with it is not read.

[HS-059, 2026-12-22: now carried through the hang and the climb over as well, research 313 section 8.4.]

**A narrow top** (the controller's word, 2026-12-14): the end's floor is now looked for 1 u further on for a body whose
request is crouch, so where the top's floor ends within that unit -- none within 1.5 u of the top at the farther
point -- the owner's floor guard (`STEP_UP_FLOOR_GUARD_OWNER`, DG-GUARD) refuses the automatic step-up that a standing
body with no request would take. That refusal is the owner's ruling, not the original's: r0004 asks no floor of the top
(`CLIMB_TOP_FLOOR_READING` 'dropped') and starts the step-up there.

**The two bits**: the port's walker carries `+0x1061` bit 1 as the walk-off's fall flag (`FALL_FLAG_READING`) and has no
bit 2. `startClimb` already ends a flagged fall at every climb's start (`Walker.setAirborne(false)`), which is r0004's
outcome for bit 1 where r0001 left it set through the climb. What bit 2, set at a climb's start, changes afterwards is
not read (its readers are the altitude functions, D4:L497338-497339, D4:L497530-497531, D4:L497569-497574). No change.

### 12.3 Against the capture R4P-101 (r0004 on PCSX2, the online rig, MP73; unscored; one machine)

`worldmodel/g5789/climb2`, an appflags-4 face of 8.47 u (62 floor -> 70.47 top), the host's body walked into it; both
stances step up with no press, as action 186 for 18 frames, 3 trials a stance.
- **The unit**: at the last frame of the action the crouched body is 1.000 u further onto the top than the standing
  one (exact in 2 of 3 crouched trials, 1.255 in the third; the standing three identical). **Agrees** -- as LATER
  1720's two earlier captures do (+1.000 u along the face normal; +1.000 and +0.999 at two edges and +1.255 at a
  sloped one). The port's side: `test/traversal.test.ts`, "R4P-101: ... 1.000 u further", on a synthetic face of the
  same height.
- **Three things the capture shows that this row does not explain. They are OPEN; no cause is offered:**
  1. **The one-frame stand.** The crouched body comes out of the step-up STANDING for one frame (posture 0, action 2)
     and is crouched again the next (posture 1, action 20), 3 of 3. The port's climb ends crouched on its end's own
     tick (`Traversal.endClimb`: the pop reveals the crouch base, `CLIMB_CROUCH_END_READING`), with no standing frame.
     **Closed at a reading by HS-059 (2026-12-22, research 313 section 8.4):** the port now stands on the end's tick and
     crouches on the next, for every class of climb.
  2. **The z the line-up picks.** Through the line-up the body's level coordinate across the face moves differently
     by stance: standing 822.64 -> 820.376, crouched 823.75 -> 826.37 (3 of 3 each). Which point of the edge the
     original takes as its target for each is not read; the port's is `planClimb`'s.
  3. **Where the step-up begins.** Crouched, action 186 begins about 17 u out, still on the lower floor; standing,
     about 6 u out. The port starts both at the walk's contact with the face.
  4. And the 1.255 of one crouched trial here and of LATER 1720's sloped edge ("one update of 0.251 more") is unread.
Settles them: the capture again with the request `+0x374`, the posture, the top type and the steer record's target
(`+0x8c` of the play) and `refPt` (`+0x6c`) per frame, both stances.

### 12.4 Tests

Viewer `test/traversal.test.ts`, "R0004-MOVER row 3a": the name; the 8.47 u face, crouched against standing (1.000 u,
the stances at the end, the same height and line); the crate's and the medium's control. 2 of 3 red at `58f3c9c995`,
3 green with the build. Codex C59 (2): a standing body keeping a crouch (rifle up, refused by the step's face) through
the climb -- 1.0 u further, the stand base with the request at the end, the crouch taken on the next tick; and the
owner's guard on a top that ends between the standing end and 1.0 further (refused for it, taken with no request):
2 of 2 red at `e5733f032c`, 5 green with `8a1d95cd3f`. Source-contract and capture-reading tests through `Traversal`;
no capture is scored.

## 13. The weapon points' pose table (LATER 1578 B, 2026-12-14; reading, pending review; not wired)

LATER 1578's piece B (lane-pose-b, for lane-mover-8's build of §11): the one input §11.4 (1) names -- the two points
the weapon line's pushes read -- computed from what the page's walker and the room's both hold. Nothing here is wired
into the mover; `viewer/src/weaponPoints.ts` is new and touches no other source.

### 13.1 What the original keeps, and why a table

UpdateAimParams (r0004 `FUN_005e6c20`, D4:L536056-536073; r0001 `FUN_005df450`, D:L493889) runs at PrePostTick's end,
after the resolve (D4:L456516, D4:L456595), and caches the held part's `aimpoint` and `firepoint` nodes (looked up by
those names when the weapon is drawn, `FUN_005a60d0`) through the posed skeleton, turned by the body's 3x3 (r0004
`FUN_005e7100`, D4:L536222-536296): `+0x14a0` and `+0x14b0`, offsets from the feet in world axes, read by the next
frame's pushes (§11.2). The page draws a body and could read them off it; the room's walker has no drawn body, and the
page's prediction replays movement without posing. So both compute them from the hand, the stance, the eased raise
weight, the held model's `WEAP_GEO` name and the yaw, by a table of the port's pose.

### 13.2 What the table holds, and how it is generated

`WEAPON_POINTS_READING` (`viewer/src/weaponPoints.ts`), regenerated by `viewer/test/weaponPoints.devdisc.test.ts`,
which fails when the committed table differs from the disc's by more than its stored 5 places:
- **Rows**: per hand (the `rifle` node, the `pistol` node) x stance (stand, crouch, prone) x raise weight (0, 0.25,
  0.5, 0.75, 1): the held node's frame in the body frame (origin the feet, x right, y up, z behind, yaw 0) as the page
  draws it (`heldItem.ts` `mountMatrix` 'hand' with `Animator.heldLocal`), and the origins of `spinelo` and `spinehi`
  (the aim twist's pivots, body `+0x2fc`, `+0x310`) and `skel_root` (`+0x2e8`).
- **The pose**: MP2's body (`seal_A_scuba`) as `Play.setBody` builds it, `MOTION_P.ZAR`'s clips, `READERC.ZAR`'s
  `motion.rdr`, the page's `Animator` with its draws at 0 and the Fire layer at `fireWeight` = `aimWeight` = the row's
  weight (as `Play.frame` feeds them); still, pitch 0 (no twist), at the stance idle's first key (`seal_stand`,
  `seal_crouch`, `seal_prone`; the sample of least frame over one cycle after a 3 s settle, within one 60 Hz step).
- **Models**: all 59 of `WEAP_GEO.ZED`, each one's `aimpoint` and `firepoint` in its own frame by the port's reader
  (`weaponLibrary(...).decode`), the names exact as the original looks them up: the RPG-7's `firepont` is no firepoint
  (`WEAPON_LINE_NO_FIREPOINT`). Every one of the 34 map archives' `WEAP_GEO.ZED` gives the same points (the test reads
  them all). The firearms' two points are 8.0 apart along the barrel in the rifles (the M4A1 (5.5104, 0.8338, 0) and
  (-2.4896, 0.8338, 0); the M4A1 SD's 2.275 further out).
- **Five weights, not two**: the Fire blend slerps each node, so the points are not linear in the weight. A 0-1 lerp
  misses the posed points by up to 0.99 u (the 9mm pistol standing at 0.375); between the five rows the lerp misses by
  0.183 u at most under 0.25 (the M82A1A standing at 0.125) and 0.073 from 0.25 to 1 -- where the pushes act (the eased
  weight at least 0.5) -- over every model the hand holds (`WEAPON_POINTS_BLEND_ERROR_READING`).

### 13.3 The function

`weaponPoints(hand, stance, weight, model, yawDeg)` -> `{ aim, fire }`: the two points as the cache holds them
(offsets from the feet in world axes, `play.ts` `actorToWorld`'s turn), untwisted; null for a model the table does not
hold (case aside: `IW80A2`), a point null where the model names none. Beside it: `weaponPointsBody` (the same in the
body frame, for the twist), `twistPivots` (the two pivots and the root at the weight), `poseRowAt` (the rows' lerp,
clamped to [0, 1]), `toWorldAxes` / `fromWorldAxes`. The aim twist (PitchAnim, r0004 `FUN_005b2790`) is laid by the
caller about `twistPivots` (LATER 1578's twist read, the closed form of its s2.2); PitchAnim does not run prone
(D:L465123), so the prone rows are the cache's whole answer.

### 13.4 Against the console's logged words (a comparison, unscored; nothing fitted)

The words are r0004 on PCSX2 (PC 2, PC 4), quoted in the pilot's `walls/L1578-snap-law-read-atlas.md` and
`walls/L1578-PREDICTIONS-seat-walls.md`; the records themselves are on the PCs. Turned into the body frame by the
heading each was logged at (the square legs 180; the port's yaw and the logged heading are the same angle -- inferred:
so turned, the square, 15.7 and 30.7 deg rows land their aimpoints 1.77-1.90 u to the body's right, the table's 1.79). None logged the item: the prone row fits
the M4A1 (`m4Acarbine`) and not the SD (its firepoint 2.3 u further), so every row is compared with the M4A1 at W 1.
Differences are logged minus table, body frame (-z ahead); "reach" is the forward part, + further:

| row | stance, heading | firepoint | reach | aimpoint | barrel pitch / yaw, logged v table (deg) |
|---|---|---|---|---|---|
| PRONE-WALL p2 rest | prone, 180 | (0.005, -0.002, 0.001), 0.005 | -0.001 | (0.005, -0.003, 0.002), 0.006 | 0.64 v 0.64 / 0.36 v 0.36 |
| SNAP-TICKS f0 (parked) | stand, 180 | (-0.295, -0.563, -0.219), 0.672 | +0.219 | (-0.021, -0.080, -0.244), 0.258 | -4.15 v -0.70 / 3.80 v 1.83 |
| SNAP-YAW2 y15.7 rest | stand, 164.3 | (-0.194, -1.019, -0.251), 1.067 | +0.251 | (0.105, -0.217, -0.316), 0.398 | -6.45 v -0.70 / 4.01 v 1.83 |
| SNAP-YAW-TICKS y30.7 f36 | stand, 149.3 | (-0.214, -1.000, -0.267), 1.057 | +0.267 | (-0.021, -0.213, -0.324), 0.389 | -6.34 v -0.70 / 3.24 v 1.83 |
| SNAP-YAW2 y45.8 rest | stand, 134.2 | (2.721, -1.507, 0.641), 3.176 | -0.641 | (0.579, -0.257, 0.303), 0.702 | -9.69 v -0.70 / -13.84 v 1.83 |
| MIRROR f0 | stand, 150 | (-0.590, -0.353, -0.132), 0.700 | +0.132 | -- | -- |
| MIRROR f0 | stand, 210 | (0.192, -1.313, -0.240), 1.348 | +0.240 | -- | -- |
| PULLIN (b) D30 (turned up) | stand, 180 | (-0.645, 0.247, -0.029), 0.691 | +0.029 | -- | -- |
| PULLIN (b) D15 (turned up) | stand, 180 | (-1.415, 2.457, 0.851), 2.961 | -0.851 | -- | -- |
| WEAPONLINE-PUSH f0 (reach only) | stand, 180 | -- | +0.269..+0.289 | -- | -- |
| WEAPONLINE-PUSH f0 (reach only) | crouch, 180 | -- | +0.231 | -- | -- |

- **Prone agrees to the words' own rounding (0.005).** There no twist is laid on either side, so the clip, the Fire
  blend at W 1, the chain to the hand, the held node and `WEAP_GEO`'s points are the console's. This is the anchor.
- **Standing and crouched the console reaches 0.13-0.29 u further, and its barrel points 3.5-5.8 deg further down**
  (and, in the square and near-square rows, 1.4-2.2 deg further left). Not the clip, the blend or the root, which the
  prone row clears; and not the idle's frame, whose whole sway standing is 0.09 u of reach (13.193-13.283 at W 1).
- **The difference has the aim twist's shape** (the test's diagnostic; arithmetic on the table, no table value changed).
  The twist's closed form (LATER 1578's twist read s2.2, re-read in r0004 by lane-twist-a: `X' = p_lo + R(0.2 s)(p_hi -
  p_lo) + R(s)(X - p_hi)` about `forward x dir`, `s = W sin(theta)`, the forward turned toward `dir`), at W 1 about the
  stand row's own `spinelo` and `spinehi`, with the direction's two angles solved per row, takes the table to each
  standing row with both points logged:

  | row | rms untwisted | rms after one turn | the turn | its direction (pitch + up, yaw + left) |
  |---|---|---|---|---|
  | SNAP-TICKS f0 | 0.294 | 0.023 | 3.61 deg | -3.20, +1.67 |
  | SNAP-YAW2 y15.7 rest | 0.465 | 0.059 | 5.82 deg | -5.76, +0.91 |
  | SNAP-YAW-TICKS y30.7 f36 | 0.460 | 0.011 | 5.78 deg | -5.67, +1.17 |
  | SNAP-YAW2 y45.8 rest | 1.328 | 0.034 | 18.34 deg | -8.97, -16.44 |

  So the table is the console's standing pose up to one turn of the upper body about the table's own pivots, to
  0.011-0.059 u: what the stand-off needs from the table is there, and the rest is the twist's.
- **The twist's SIZE is not explained -- an open difference.** By the read the direction is to the point `T` from the
  aimpoint, not the look's pitch (lane-twist-a, finding 4), and none of these rows logged `T`. With the `T` each set-up
  implies, the read's turn is too large:
  - SNAP-TICKS f0 (parked, rifle up, no wall near): if `T` was the ground point a rest look reaches (PC 4's
    L1578-AIMPOINT row: the ground 130.1 ahead at the feet's level before its set-feet; the rig's rest look reads
    -9.2 deg, seat-shadow 05:15:50Z), the direction is 7.03 deg below the forward from the table's aimpoint and the
    turn 7.01 deg (the barrel -7.66 deg), where the row shows 3.61 (-4.15). Twice the size. (The port's animator, which
    twists by the look's pitch, would turn 9.16 deg at -9.2.)
  - The wall rests (y15.7, y30.7): at rest by a wall the read's second stage pins `T` straight ahead at the root's
    height, `feet + *(+0x2e8) + facing x 1.06 x reach` -- from the table's aimpoint 28.3 deg off the forward with the
    table's root (10.797: a turn of 27.1 deg, the barrel 25.0 deg further down and 11.0 further left), 18.8 with a root
    at 12.80 (a turn of 18.5 deg, 14.9 down and 11.1 left) -- where the rows show a turn of 5.8 deg, the barrel 5.6-5.8
    further down and 1.4-2.2 further left.
  Either the twist's input or size differs from the read, or the console's untwisted standing pose differs from the
  table's by an opposite turn (the two compose into one turn, so these words cannot tell them apart). Settled by rows
  that log `T` beside the points: lane-mover-8's L4 stations (the look at -40 to +40, away from any face) and the twist's
  own words at PitchAnim's entry and return (`+0x1464`, `+0x1494`, the spine nodes). Until then the standing rows,
  used UNTWISTED, rest the push 0.22-0.27 u short of the console's (`F + 0.3` with reach 13.231 against 13.45-13.50).
  **PC 1's holds, which logged the look, answer most of it (§13.8):** there one turn of the read's size (`W sin theta`)
  about the table's own pivots takes the table to the console to 0.002-0.022 u rms, and its direction's pitch is the
  LOOK's within 0.5 deg (the look -9.2 and +20.3 deg, `T` on or over the wall; the still hold at -9.2 too). So the
  size is the read's and the direction, in those rows, the camera's pitch; f0's 3.6 deg and the wall rests' 5.8 deg would
  be those set-ups' looks (not logged). The read's `T` rules above do not give that direction at a wall: which point the
  original aims at there stays OPEN, for the twist's piece.
- Not compared: the law's derived reaches (SNAP-MORE's crouched 11.48 / 11.76, capture (a)'s 15.76, IQ-241C's ~13.8)
  are not logged words. Beside capture (a) and PC 1's L1 (the M4A1 SD, rest d 16.08, so `F` about 15.78): the table's
  M4A1 SD stand reach at W 1 is 15.505, 0.27 short -- the M4A1 rows' size.
- The root AGREES: the table's raised standing `skel_root` stands 10.79688 over the feet (11.48438 lowered), and PC 1's
  L1 hold (the M4A1 SD raised, still, at the M51 guardwall; seat-shadow's means, 06:29:18Z) reads `*(+0x2e8)`
  (0, 10.7969, 0). (PC 2's (c2) parked aim point sat 12.80 over the floor's y 100, by the twist read's rule the feet
  raised by that root: the row's feet height was not logged, so that 2.00 u is not a root difference.) Walking in, the
  same capture reads 10.0195 at full stick and 10.3702 at half: the gait's, for the gait rows.

### 13.5 Readings of the pose table

| name | value | what it holds | level |
|---|---|---|---|
| `WEAPON_POINTS_READING` (`weaponPoints.ts`) | 30 rows (2 hands x 3 stances x weights 0, 0.25, 0.5, 0.75, 1) and 59 models | §13.2: the PORT's pose, generated from the disc by `weaponPoints.devdisc.test.ts`; the idle's first key, untwisted, MP2's body; the console's prone row agrees to 0.005 (§13.4) | reading, pending review: the port's pose, not the console's; standing and crouched owed the twist (§13.3) and the capture of §13.6 |
| `WEAPON_POINTS_BLEND_ERROR_READING` (`weaponPoints.ts`) | `{ low: 0.19, high: 0.08 }` | §13.2: the lerp's worst miss from the posed skeleton between neighbouring rows, under W 0.25 and from it, every model the hand holds | reading: a bound on the port's pose, measured by the same test |
| `WEAPON_POINTS_GAIT_READING` (`weaponPointsGait.ts`) | 2 hands x 3 stances x weights 0, 0.5, 1 x sticks (stand 0.1-1.0 by 0.1; the crouch walk, the crawl) x 12 phases | §13.8: the PORT's walking pose, the held node's frame through the gait's cycle, generated from the disc through the port's `Walker` and `Animator`; straight ahead only | reading, pending review: the port's pose; its root agrees with PC 1's walking words (§13.8) |
| `WEAPON_POINTS_GAIT_ERROR_READING` (`weaponPoints.ts`) | `{ phase: 0.44, phaseRaised: 0.33, stick: 0.22, weight: 0.38, weightRaised: 0.3 }` | §13.8: `gaitRowAt`'s worst miss from the walking skeleton between stored phases, sticks and weights, every model the hand holds ("raised" at W 0.5 and over) | reading: a bound on the port's pose, measured by the same test |
| `GAIT_STILL_STICK` (`weaponPoints.ts`) | 0.03 | §13.8: the stick under which the still rows are used, `locomotion.ts` `AXIS_DEAD` (`FUN_00583350`'s dead zone) | note only: a cited constant, not a reading |

### 13.6 What would settle it

The capture lane-mover-8 asked for (LATER 1578 CAPTURE 4/4): `+0x14a0..+0x14b8` per game frame with the item in hand
(`+0xf79` and its model), the twist's words (`+0x1464`, `+0x1494`, the camera's pitch), the eased weight -- standing,
crouched and prone, the M4A1, the SD and a pistol, through a raise. It scores the rows at W 1 and through the blend,
and with the twist built (another piece), the standing rows at the wall.

### 13.7 Tests

Viewer `test/weaponPoints.devdisc.test.ts` (11): disc-free -- the table's shape, the rows' lerp and its clamp, the
world-axes turn against `actorToWorld`, the names case aside and the null points, the comparison of §13.4 (asserting
only prone within 0.006), the twist-shape diagnostic (each standing row within 0.07 rms after one solved turn); dev disc -- the table regenerated (rows and models), the 34 maps' `WEAP_GEO` points, the
function against the posed skeleton at every row (every model, 2e-4 u), the blend bound at the four midpoints, the
idle's sway stated. Red at `f3bfc9ecc8` (the module absent), 10 green with the build, 11 with the diagnostic. The gait
(§13.8), red at `d37b74bb1e` (the gait table absent): disc-free -- its shape, the stored frames at their phases, the
wrap, the mean, the still rows under the dead zone, PC 1's five holds scored (asserting only the root: 0.001 on a row's
stick, 0.02 between); dev disc -- the gait table regenerated (rows, posture, clips), the function against the walking
skeleton at every stored phase (every model the hand holds, 2e-3 u), the lerp's bounds. 17 green; skipped without the
dev disc (the disc-free nine still run).

### 13.8 The gait: the raised walk and run (2026-12-14; reading, pending review; not wired)

PC 1's walk-in (r0004 on PCSX2, M51's guardwall, the M4A1 SD; L3, L1; lane-mover-8's read, mail line 8951, and
seat-shadow's means, line 8956) showed the push's law right and the still points wrong for a WALKING body: on the still
raised pose a walk-in would hold 1.6-2.9 u too far out. The gait's own pose closes it.

**Why a cycle.** The pushes read the points the frame before cached, every frame (§13.1: UpdateAimParams at
PrePostTick's end; the pushes read the cache, D4:L454507-454512, D4:L454391-454401): the INSTANT pose, which moves
through the gait's cycle (the capture's one-word spread in a hold 0.7-1.1 u). So `WEAPON_POINTS_GAIT_READING`
(`viewer/src/weaponPointsGait.ts`) keeps the cycle: per hand, stance and weight (0, 0.5, 1), per stick (standing 0.1 to
1.0 by 0.1, the forward set's walk, jog and run and their blends; the crouch walk; the crawl), the held node's frame at
12 phases of the play's shared phase, and the pivots and root as means. `gaitRowAt(hand, stance, weight, { stick,
phase })` takes the Catmull-Rom curve over the phases, the straight lerp between sticks and the Lagrange polynomial over
the three weights; `phase` null gives the cycle's mean, for a mover with no locomotion clock (the play's phase rate is
`locomotion.ts` `phaseRate` over `standPlay`'s nodes, both pure). `weaponPointsBody` / `weaponPoints` / `twistPivots`
take the gait as an argument; under `GAIT_STILL_STICK` the still rows. Straight ahead only: a back walk or a strafe takes
the forward rows by its stick (named, not generated).

**Generation.** The page's own chain: the port's `Walker` on a flat floor driven straight ahead at the row's stick
(`raised` with a weight), its `moverSnapshot` stepping the `Animator` with the Fire layer at the row's weight (pitch 0:
no twist); after 4 s still and 2 s moving, the held node's frame (as drawn) at each phase k/12, the lerp of the two 60 Hz
ticks around it. Regenerated by `weaponPoints.devdisc.test.ts` to 4 places. The rows play what the walk plays: sticks
0.1-0.4 `seal_walk_alert` (6.5-26 u/s), 0.5-0.7 `seal_jog_alert`, 0.8-1.0 `seal_run` (65 u/s at 1.0; PC 1's full stick
moved 62.3), the crouch walk `seal_crouchwalk`, the crawl `seal_prone_crawl`.

**Against PC 1's means** (table minus logged, the M4A1 SD at W 1, the gait's cycle mean, untwisted; body frame at the
heading 102.58 deg INFERRED from the walk's `+0x64` (-60.80, 0, 13.57), the quat's mean not posted; -z ahead, reach +
the table further; "one turn" is §13.4's diagnostic, the twist's closed form about the gait's own mean pivots, its
direction solved):

| hold | look (`T`) | firepoint | reach | aimpoint | barrel pitch, table v logged | root, table v logged | one turn: size; direction (pitch + up, yaw + left); rms before -> after |
|---|---|---|---|---|---|---|---|
| L3 full stick | -9.2 (on the guardwall) | (0.031, 1.965, 0.208), 1.976 | -0.208 | (0.013, 0.766, 0.375), 0.853 | -3.54 v -12.22 | 10.0195 v 10.0195 | 8.71 deg; -8.75, +0.14; 0.879 -> 0.002 |
| L3 half stick (0.376) | -9.2 (on the guardwall) | (0.050, 1.831, 0.342), 1.863 | -0.342 | (0.023, 0.630, 0.441), 0.770 | -0.40 v -9.03 | 10.3755 v 10.3702 | 8.75 deg; -8.78, +0.26; 0.823 -> 0.008 |
| L3 full stick | +20.3 (over the wall, bit 1 clear) | (0.016, -4.314, -1.571), 4.591 | +1.571 | (0.007, -1.529, -1.251), 1.975 | -3.54 v +16.64 | 10.0195 v 10.0195 | 20.21 deg; +20.65, +0.08; 2.040 -> 0.003 |
| L3 full stick | -20.5 (on the floor) | (1.058, 0.062, 0.077), 1.062 | -0.077 | (0.404, 0.020, 0.115), 0.421 | -3.54 v -3.84 (yaw 0.69 v 5.40) | 10.0195 v 10.0195 | 4.72 deg; -0.28, +4.72; 0.466 -> 0.004 |
| L1 still (rest d 16.08) | -9.2 | (-0.040, 1.938, 0.276), 1.958 | -0.276 | (-0.071, 0.682, 0.392), 0.790 | -0.70 v -9.75 | 10.7969 v 10.7969 | 8.95 deg; -8.99, -0.28; 0.862 -> 0.022 |

- **The gait is the 1.6-2.9 u.** The port's raised run reaches 13.60 (the cycle's mean, the SD), the still pose 15.505;
  the logged hold 13.82. The root agrees with the words: 10.0195 running (exact), 10.3755 against 10.3702 at the half
  stick (a lerp between the 0.3 and 0.4 rows; the walking skeleton at 0.376 reads 10.3772), 10.7969 still.
- **What is left is one twist-shaped turn, to 0.002-0.008 u walking (0.022 still)** -- inside the capture's own spread
  by two orders. What the twist must explain, per hold: a turn of 8.7-9.0 deg down at the look -9.2, 20.2 deg up at
  +20.3, and at -20.5 a level turn of 4.7 deg to the left. With `T` on or over the wall the direction's pitch is the
  look's within 0.5 deg; with `T` on the floor it is level (the read's floor rule keeps last frame's point; which one is
  not logged). The size is the read's (`W sin theta`) in every row. lane-twist-a's function can be checked against
  these five rows.
- **No difference of the port's own pose is left to name** for the raised run, walk or still stand at the size these
  words resolve: clip, Fire blend, root and chain agree once the turn is laid. Not compared here: crouched and prone
  gaits (no walking words yet: L2), the pistol (L1's pistol leg was a still rest, crouched), the instant against the
  mean (the words are means; the per-frame rows would score the phase).
- **The lerp's error** (`WEAPON_POINTS_GAIT_ERROR_READING`, every model the hand holds): between stored phases 0.43 u
  (0.32 at W 0.5 and over; the M4A1 SD at W 1 0.21), between sticks 0.21, between weights 0.38 (0.29 raised), the worst
  each the M82A1A at a slow walk or the run. The cycle's mean strays from the instant pose by up to 3.0 u (2.0 raised;
  the M4A1 SD at W 1 1.8, the crawl): a mover that takes the mean takes that.

## 14. The aim's twist, PitchAnim (LATER 1578 piece A, 2026-12-14; reading, pending review; built, not wired)

*(Numbered 14 at its merge into `agent/r4-wallpush`, 2026-12-15: written as "section 13" on `agent/r4-twist`, where the
pose table's section 13 was not; nothing else of it is changed.)*

The turn of the upper body and the held weapon toward the aim, r0004's PitchAnim `r0004:0x005b2790` (r0001
`FUN_005aca70`): where the weapon's two points that §11's push reads stand depends on it (§11.3, §11.4 1.). Built as
pure functions with everything passed in, `viewer/src/aimTwist.ts`, held by `viewer/test/aimTwist.test.ts`; **nothing
calls them** (lane-mover-8 wires them into the mover and the animator; no existing source is touched). This note is its
home because §11 is its consumer: the twist decides the points §11.4 lacks.

### 14.1 Sources and level

- Read whole by this section's author in the r0004 export, D4:L506208-506525, with every helper it calls (below), and
  its immediates checked at the words of the r0004 image (`game/disc_r0004/socom2_game.elf`, sha256 08be8ce7940a...):
  900 (0x44610000 at 0x5b2a44), 1.0, 0.7 (0x3f333333), 1.06 (0x3f87ae14), 0.1 (0x3dcccccd), 0.4 (0x3ecccccd); the
  model's forward (0, 0, -1) at 0x4220c0; the zero vector at 0x422080. r0001's twin (`FUN_005aca70`, D:L465019-465333)
  differs only in call targets and global addresses (the word comparison of the 2026-11-25 second read, below).
- The earlier read of this function (`agent-mail/planning/mega-2026-11-21/pilot/walls/L1578-STEP2-twist-read.md`,
  2026-11-25, r0001 only: no r0004 export was on its host) and its non-author second read (`.../L1578-STEP2-twist-review.md`,
  PASS WITH FINDINGS) are evidence, not truth: §14.5 says where this read agrees and where it differs.
- **Level: reading, pending review.** Nothing here is measured running; §14.6 says what the capture must show. The
  source settles every branch of PitchAnim itself: nothing here stops at parity clause 7. What it leaves to its caller
  (§14.5's open points) are inputs of the functions, not readings of them.

### 14.2 What r0004 does

Its caller, Tick_0 `r0004:0x0057f580`, calls it with the goal vector `+0x144c` when the frame's weight is over 0 and
CanPitch `r0004:0x0058d060` answers (D4:L479716-479718). Then:
1. **Gates.** Nothing for the stance word `+0x174` = 2, prone (D4:L506312; research 211's codes). W is the raise
   envelope's eased weight (`r0004:0x00287f10` over `+0x1160`, D4:L506313), **taken as 1 when `+0x528` is the "launcher
   anim set" record** (`DAT_00450798`, D4:L506314-506316: written at D4:L538264 in `r0004:0x005eb7c0` for the anim set
   whose name compares equal to the string at 0x6626d0, "launcher anim set"); nothing unless W > 0 (D4:L506317).
2. **The direction starts as the goal vector** `+0x144c` (D4:L506318-506320), used as it is (not normalised) and in the
   frame the computed one is (the body's).
3. **A body that may measure one** -- its controller not answering vtable `+0x30`, or answering it with the aim-valid
   bit 2 of `+0x105c` set (D4:L506325-506329), and not answering `+0x34` (D4:L506330-506334) -- takes the aimpoint
   (`r0004:0x005e6bb0`: feet + the cached `+0x14a0`), else the firepoint (`r0004:0x005e6b40`) or the node
   "firepoint_203" (`r0004:0x005e7340`, string 0x65f6d8) as `r0004:0x005c45b0` over `+0x5e0` decides (D4:L506335-506350).
   With one (D4:L506351) it reads T = `+0x1464` (D4:L506352-506354), and for the local player (vtable `+0x2c`) whose
   firepoint node `+0x14bc` is cached (D4:L506355-506359) runs the replacements (4.). Then the direction is the unit
   vector to T from that point, turned into the body's frame by the conjugate of `+0x50..+0x5c` (D4:L506431-506442;
   `r0004:0x003264b0` leaves a zero vector zero).
4. **The replacements** (D4:L506360-506427). P = the feet raised by the y of the vector at `*(+0x2e8)` (`skel_root`'s
   local translation, research 180); f = the matrix `*(+0x28)`'s row `+0x20` (the back axis) . (P - T), how far T is
   ahead of P. Only when |P - T|^2 < 900 and f > 1.0 (D4:L506367-506368), with M = the feet + the cached firepoint
   `+0x14b0`:
   - **no normal** (bit 1 of `+0x105f` clear): T is kept (D4:L506377-506379);
   - **a wall** (the normal's y `+0x1474` under the word `DAT_0044f5f8` -- the dynamics table's slope cosine, whose
     RUNNING value is cos 50 degrees, 0.6427876 (§8.1), which the port hands in as `wallCos`; its static initializer
     is 0x3f248d3b = 0.6427800, set at D4:L363366 -- not cos 50's own word, 0x3f248dbb -- and this note read the
     initializer as the comparison's value until 2026-12-16): reach = 1.06 x (`+0x14b0` . the facing), the facing the back row's negative
     (D4:L506380-506387). **Stage 1:** f at or over the reach -- T kept. **Stage 2:** f under it -- T := last frame's
     `+0x1494`, written to `+0x1464` (D4:L506388-506394). **Stage 3:** f measured again to the new T (D4:L506395-506403)
     and still under the reach -- T := the feet + the root's whole vector + the facing x the reach, written to
     `+0x1464`, and bit 0 of `+0x258` cleared (D4:L506404-506412; the raise's capability bit,
     `RAISE_CAPABILITY_GATE_READING`). With T kept at stage 1 the second test cannot pass.
   - **a floor** (the y at or over the word): T := last frame's when (T - M) . the back row > 0.7 -- T more than 0.7
     behind the muzzle -- written to `+0x1464` (D4:L506416-506426).
   What is written to `+0x1464` is next frame's `+0x1494`: PrePostTick `r0004:0x00555800` copies `+0x1464` to
   `+0x1494` (D4:L456589-456591) after the resolve, before the camera's task writes `+0x1464` again.
5. **The behind rule** (D4:L506444-506455): a slot-`+0x30` body whose direction does not point ahead (direction .
   forward <= 0) takes the goal vector. A local body keeps a point behind (and then turns by sin(theta), which is 0 straight behind).
6. **The turn** (D4:L506458-506519). Both spine nodes' model rotations are read first (`r0004:0x00287d60` on `spinelo`
   `+0x2fc` and `spinehi` `+0x310`, D4:L506458-506464); the model's forward and the direction are carried into each
   node's frame by its conjugate (D4:L506466-506467, D4:L506478, D4:L506499), crossed (forward x direction,
   `r0004:0x001bfc78`), scaled by W x 0.1 (`spinelo`, D4:L506491) and W x 0.4 (`spinehi`, D4:L506512), made a rotation
   vector's quaternion (`r0004:0x00323b50`: (v sin|v| / |v|, cos|v|), sinf and cosf by `r0004:0x001b3720` and
   `0x001b3548`; the identity for 0) and **post-multiplied** onto the node's local rotation, local x turn
   (`r0004:0x00324460`, D4:L506493, D4:L506514). Each node turns by 2|v|: `spinelo` 0.2 W sin(theta), `spinehi`
   0.8 W sin(theta), theta the angle from the forward to the direction (W sin(theta) radians in all, not W theta).

The helpers, read here at D4: Apply `r0004:0x00324370` is a VU0 microprogram (entry 0x50), decoded from PCSX2's VU0
micro memory in research 179 s11.8 as v(2w^2 - 1) + 2q(q.v) + 2w(q x v) = q v q*; Mul `r0004:0x00324460` is
Hamilton's product (cross(a, b) + b.w a + a.w b, a.w b.w - a.b; D4:L227120-227135); Exp `r0004:0x00323b50`
(D4:L226789-226815); `r0004:0x00287d60` (D4:L138481-138531) carries a point up the chain by Apply(parent) + its offset
and composes the rotation as Mul(parent, rotation) -- the parent on the left, at the words r0004 0x287e70-0x287e94
(a0 the parent's quaternion, a1 a copy of the running rotation, a2 the running rotation), which the export truncates.

### 14.3 The branches, as `aimTwist.ts` names them

| `rule` | when | T aimed at | `+0x1464` written | `+0x258` bit 0 | r0004 store that fires |
|---|---|---|---|---|---|
| `goal` | slot `+0x30` with bit 2 of `+0x105c` clear; slot `+0x34`; no aimpoint nor stand-in | none: the goal vector | no | -- | -- |
| `not-local` / `no-firepoint` | not vtable `+0x2c`; or no `+0x14bc` | `+0x1464` | no | -- | -- |
| `far` / `not-ahead` | \|P - T\|^2 >= 900; f <= 1 | `+0x1464` | no | -- | -- |
| `no-normal` | bit 1 of `+0x105f` clear | `+0x1464` | no | -- | -- |
| `wall-kept` | n.y < the running slope cosine (0.6427876), f >= reach | `+0x1464` | no | -- | -- |
| `wall-last` | f < reach; last frame's point not | `+0x1494` | `+0x1494` | -- | 0x5b2c34 |
| `wall-ahead` | f < reach and last frame's too | feet + root + facing x reach | that point | cleared | 0x5b2c34, then 0x5b2cfc |
| `floor-kept` / `floor-last` | n.y >= the running slope cosine; T within 0.7 of / beyond the muzzle | `+0x1464` / `+0x1494` | no / `+0x1494` | -- | -- / 0x5b2b44 |

The three stores were found in this author's disassembly of the r0004 image (the `swc1` to `+0x1464` at 0x5b2b44,
0x5b2c34 and 0x5b2cfc, each after its own branch); they are the breakpoints of the 2026-11-25 predictions.

### 14.4 The sense and the pivots of the turn

- **The sense is settled at reading:** with Apply = q v q*, Mul Hamilton's, and the chain composed parent-on-the-left,
  `spinelo`'s turn in its own frame is, in the body's, a right-handed turn of 0.2 W sin(theta) about n = unit(forward x
  direction), and `spinehi`'s 0.8 W sin(theta) about the same n (the cross product turns with the frame). A positive
  turn about forward x direction carries the forward toward the direction: **the body turns toward the point** -- a
  point above turns about +x (the weapon up, `spinehi`'s joint back), one to +x about -y.
- **The pivots.** Both turns being about one body-frame axis, a point X held below `spinehi` (the aimpoint and the
  firepoint: weapon, hand, arm, `spinehi`) goes to
  `X' = p_lo + R(a)(p_hi - p_lo) + R(a + b)(X - p_hi)`, a = 0.2 W sin(theta), b = 0.8 W sin(theta),
  with p_lo and p_hi the two joints' origins and X as posed before the twist, all in the body frame (origin the feet).
  `aimTwist.test.ts` holds it against a four-node chain (root, `spinelo`, one node between, `spinehi`) with turned
  joints, composed as `r0004:0x00287d60` does and each spine node post-multiplied by its `spineTurn`, to 1e-9.
- The pivots and the untwisted points are **inputs**, not constants: they are the pose's (the clip, its phase and the
  raise's blend; the head look and the cross-fade before and after, the second read's F6), to be produced from the
  port's skeleton by a dev-disc table (lane-mover-8's plan) or read off the console at PitchAnim's entry.
- **The drawn body differs in two ways** (found, not changed here: `animator.ts` is not this piece's): the port turns
  the spine toward the camera's pitch, `(0, sin p, -cos p)` (`animator.ts`, `aimWrites`), where the original turns it
  toward the POINT T from the aimpoint; and it lays the turn on the left, `qmulInto(twist, built)` (`lay`), where the
  original post-multiplies, local x turn -- the second read's point 4, now on settled conventions. They agree only
  where the node's clip rotation is the identity or shares the turn's axis. `spineTurn` gives the original's turn for
  the animator to post-multiply.

### 14.5 Against the 2026-11-25 read and its second read

Agreed, re-read here in r0004: T is `+0x1464`; the gates; P, f, 900 and 1.0; the wall rule's three stages and the
straight-ahead point with the root's whole vector; the floor rule's 0.7; no normal, no replacement; the direction from
the aimpoint through the body's conjugate; the shares, the post-multiplication, both rotations read before either
write; the closed form term for term (the read's s2.2, the second read's point 2); the wall word's static initializer
0x3f248d3b, not cos 50's word (the second read's F3) -- the value the comparison runs with is cos 50, 0.6427876 (§8.1),
the caller's `wallCos` since 2026-12-16 (§14's wall rule); the goal-vector paths as the second read corrected them.

Different, or new here:
1. **The weight's forcing id is the "launcher anim set" record** (`DAT_00450798`, D4:L538264). The read's
   `AIM_TWIST_SET_ID_PLACEHOLDER` (not in the repository) closes: a body on the launcher's anim set twists at W = 1.
2. **The sense is settled at reading** (§14.4). The read left it open (its finding 6); the second read inferred it from
   `PartInSpace`, with the export's truncated arguments -- confirmed here at the machine words and with the VU0
   decode of research 179 s11.8.
3. **The second read's F1 holds in r0004**: SetAimPointW `r0004:0x005e6cb0` (D4:L536079-536113) writes the normal and
   sets bit 1 of `+0x105f` whatever its keep flag; CheckDIShoot calls it with the keep flag set for the muzzle line's
   obstruction (D4:L505405) after the camera hit (D4:L505336). So the normal the rules test is the obstruction hit's when
   that cast fired. The function takes the normal as it stands; which cast wrote it is the caller's.
4. **PitchAnim reads no pitch.** The direction is to a POINT from the aimpoint (about 5.8 u under the look line and 5.5
   ahead of the feet in the parked words): the camera's pitch reaches the twist only through T (the camera's cast) and
   through the goal vector. So a body facing a wall it is not yet held at turns UP toward the wall point at the look's
   height (at 20 u with the look level, about 22 degrees), and one held by the wall rule turns toward the
   straight-ahead point at the root's height (about 15 degrees DOWN with the parked words, §14.6), whatever the look.
5. The read's `+0x1494` "saved from `+0x1464` before the camera writes" is r0004's D4:L456589-456591 (PrePostTick),
   before UpdateAimParams (D4:L456595).

Open, outside the function (each an input):
- the body's quaternion `+0x50..+0x5c` (the direction) and its matrix row `*(+0x28)+0x20` (P's f, the facing) may not
  agree in a frame the yaw changes (the matrix is rebuilt in the 6.0 task's second pass, the second read's point 3):
  both are passed in, and `yawBody` makes the pair for a body turned only by its yaw;
- the goal vector's own making (UpdateAimDir `r0004:0x005e6690`, not re-read): PitchAnim uses it in the body's frame;
- which bodies answer vtable `+0x30` and `+0x34`;
- T, the normal, the pivots and the untwisted points: the camera's cast (the earlier read's s1.4 'target-line'
  proposal) and the pose's table.

### 14.6 What the capture must show (the rig's stations)

The rig captures **stations**: the look held at about -40, -20, 0, +20 and +40 degrees, at rest by a wall and again
30+ u from any face, every frame logging `+0x1464..+0x146c`, `+0x1494..+0x149c`, `+0x1470..+0x1478` with bit 1 of
`+0x105f`, `+0x1458..+0x1460`, the vector at `*(+0x2e8)`, the camera's pitch, the feet, `+0x50..+0x5c`,
`+0x14a0..+0x14b8` and `+0x258`. **The score, exact:** feed frame N's words to `pitchAnim` (target = `+0x1464` and
last = `+0x1494` as they stand at PitchAnim's entry, i.e. as logged at the end of frame N-1 for `+0x1464` and in frame
N for `+0x1494`); its `write ?? target` must be frame N+1's `+0x1494` to the log's precision; its `rule` must match the
stores that fire (§14.3); its `clearsRaiseBit` bit 0 of `+0x258`. **The score, pivot-free:** the weapon's line in the
body frame, u = conj(`+0x50`)(`+0x14b0` - `+0x14a0`) one frame late, is the untwisted line turned by W sin(theta)
about the axis -- so between two stations of one pose u's angle in the y-z plane (atan2(u.y, -u.z)) changes by the
difference of their signed totals when the axis is near x.

The numbers below are **soft**: they take the parked words of SNAP-TICKS f0 (firepoint (1.24, 14.64, 13.45), aimpoint
(1.77, 15.22, 5.48), body frame; the root's y 12.80, PC 2's parked point), W = 1 (the rifle fully up), a square vertical
wall 14.1 u ahead (the level state's rest, PC 2's leg (e)), a flat floor, and T on the look from 21.0 u over the feet
(the earlier read's three r0004 rows), the cast's far end 600 u. `aimTwist.test.ts` runs the same ten stations (with
its fixture's root, x 0.5 and z -0.25 beside the y).

| station | T (from the camera) | rule; stores | next `+0x1494` | `+0x258` bit 0 | direction (body) | turn W sin(theta): total, `spinelo`, `spinehi` |
|---|---|---|---|---|---|---|
| wall, -40 | on the wall, 9.2 over the feet; \|P-T\|^2 212 | `wall-last`; 0x5b2c34 | A, the straight-ahead point | as below | toward A: 15.1 down, 11.4 toward +x | 18.5 deg (0.323 rad); 3.7; 14.8 |
| wall, -20 | 15.9 over; 208 | the same | A | | the same | the same |
| wall, 0 | 21.0 over; 266 | the same | A | | the same | the same |
| wall, +20 | 26.1 over; 377 | the same | A | | the same | the same |
| wall, +40 | 32.8 over; 600 | the same | A | | the same | the same |
| open, -40 | the floor 25.0 ahead; 790 | `floor-kept`; none | = `+0x1464` | kept | 37.8 down | 35.3 deg (0.617); 7.1; 28.3 |
| open, -20 | the floor 57.7 ahead | `far`; none | = `+0x1464` | kept | 16.2 down | 16.1 deg (0.282); 3.2; 12.9 |
| open, 0 | the far end | `far`; none | = `+0x1464` | kept | 0.56 up (the aimpoint under the look) | 0.6 deg (0.010); 0.1; 0.5 |
| open, +20 | the far end | `far`; none | = `+0x1464` | kept | 20.7 up | 20.3 deg (0.354); 4.1; 16.2 |
| open, +40 | the far end | `far`; none | = `+0x1464` | kept | 40.8 up | 37.4 deg (0.653); 7.5; 29.9 |

- **By the wall, every look the same.** At the rest the push leaves (§11.3: the muzzle 0.3 in front, f = F + 0.3 < 1.06 F
  for any F over 5 u) the wall rule fires every frame at every station whose T lies within 30 u of P (all five here, if
  the wall stands 33 u over the feet; a lower wall lets the +40 look pass over it, and that station is then the open
  one's). The frame the regime is entered makes A = the feet + the root + the facing x 1.06 x (`+0x14b0` . facing),
  0x5b2cfc, bit 0 of `+0x258` cleared; each frame after keeps it by 0x5b2c34 while the feet do not come nearer (a body
  pushed back, as the captures (c2) and (e) were, holds it: "0x5b2cfc once, 0x5b2c34 every frame"). If the root lies
  behind the feet along the facing, 0x5b2cfc fires every frame and remakes the same point. `+0x1494` differs from the
  previous frame's logged `+0x1464` at every station, and **u is the same at all five** (to the idle's sway).
- **In the open, the twist follows the look** but not by the look's own angle: from the aimpoint, 5.8 u under the look
  line, a floor point (-40, -20) is seen shallower, a far point a little steeper. Relative to the 0 station u turns by
  about -35.9, -16.7, +19.7 and +36.8 degrees (-40, -20, +20, +40; the axis within 7 degrees of x). No store fires;
  `+0x1494` at N+1 is the camera's `+0x1464`. A floor point nearer than the muzzle (a look steeper than about -57
  degrees here) would take the floor rule.
- What would show the reading wrong: by a wall, u moving with the look, or `+0x1494` following `+0x1464`; in the open,
  u turning the other way from the look (the sense), or by the look's angle exactly (no parallax: the pitch, not the
  point); W sin(theta) against W theta tells at +40 (37.4 against 40.8 degrees).
- Walking in (not a station; LATER 1578's two stand-offs): by this function the body approaching a wall with T on it at
  the look's height is turned up toward T until f falls under 1.06 x the turned-up firepoint's reach, then held to the
  straight-ahead point, turned down -- two different firepoints, so two different rests for §11's push. Which stand-off
  each capture shows needs the pivots and the push; nothing here is fitted to it.

**The rig's slot 18 (M51's guardwall), as its first legs found it** (seat-shadow, 2026-12-14T05:15Z and 06:19Z, PC 1,
r0004 on PCSX2, lockstep; unscored here). Its pitch sign is this section's: negative looks down; the rest look in slot
18 is -9.2 degrees. At the hold of L3's walk-in the logged `+0x1470..+0x1478` is the guardwall's normal (0.983, 0,
-0.184) with bit 1 of `+0x105f` set: a wall to the rule (y 0 under 0.64278). For **L4** (L1's rest, the look swept to
+40 and -40), by this function:
- With the M4A1 SD at L1's rest, d 16.08 (so F about 15.78 by §11.3's rest, the reach 16.73): every look from -40 to
  +40 puts T on the wall within 30 u of P (|P - T|^2 287, 264, 290, 326, 456 and 729 at -40, -20, -9.2, 0, +20 and
  +40) if the guardwall stands 34.5 u over the feet. Then all six are in the wall regime: `+0x1494` pinned at A (16.73
  ahead at the root's height), 0x5b2c34 every frame, `+0x14a0`/`+0x14b0` not moved by the look, the twist 14.8 degrees
  in all toward A (12.0 down, 8.9 toward +x; 2.95 `spinelo`, 11.81 `spinehi`; the aimpoint taken as the M4A1's parked
  words, the SD's not logged) -- and **the body does not move**. The Mk23 SD's rest (12.93: F about 12.63, the reach
  13.39) is in the regime too.
- A look whose T leaves the wall (over its top: T far, `far`) lets the twist follow the look and shortens F (the reach
  forward is near its longest at the straight-ahead point's small down turn). Back on the wall the regime returns only
  if d is under 1.06 x F as then cached: with F turned up (13.5 -> about 12.1 on file for the plain M4A1; the SD's not
  measured) it does not, and the twist follows the wall point from the aimpoint -- the second rest state, a hysteresis.
  The body still does not move: a shorter F draws nothing in, and the push only pushes out (inferred from this function
  and §11.2's law; the pivots would size it).
- L3's hold (full stick, d 13.6-13.95) against L1's rest (16.08): both in the wall regime by these words, the target
  the straight-ahead point in both (remade each frame while the feet advance), so the twist's TARGET does not tell them
  apart. If the logged `+0x14b0` along the facing is the same at the two, the 2.2 u is not the twist's; the walk's clip
  under the twist (walk against idle) and the walk's step against the push's 0.85 are the candidates left (inferred,
  unscored).

### 14.7 The signature, for its wiring

```ts
pitchAnim(i: PitchAnimInput): PitchAnim                 // the gates, the replacements, the direction, the two turns
aimTwist(i: AimTwistInput): AimTwistResult              // the same + i.pivots {lo, hi}, i.points {aim, fire} -> twisted aim, fire
aimTarget(i: AimTargetInput): AimTarget                 // the replacements alone
spineTurn(nodeQuat: Quat, dir: Vec3, k: number): Quat   // the drawn spine: local := local x spineTurn(model q, dir, W x share)
twistPoint(x: Vec3, pivots: AimTwistPivots, t: { axis, lo, hi }): Vec3
rotate(q: Quat, v: Vec3): Vec3;  yawBody(yawDeg: number): { bodyQuat, bodyBack }
```

`PitchAnimInput`: `stanceWord`, `weight` (eased), `launcherSet`, `controller {local, slot30, slot34}`, `aimValid`,
`goal`, `aimOrigin` (world, or null), `firepointNode`, `target` (`+0x1464`), `last` (`+0x1494`), `normal` (or null),
`feet`, `bodyQuat`, `bodyBack`, `root`, `fireOffset` (`+0x14b0`, world axes). The state a walker holds per body: the
camera's T of the frame before; last = the previous call's `write ?? target`; the cached offsets, one frame late
(the twisted points turned by the body's yaw after the resolve, as `r0004:0x005e6c20` makes them, D4:L456595). Prone
and W = 0 return `gate` `prone` / `no-weight` with no turn and no write.

### 14.8 Tests

Viewer `test/aimTwist.test.ts`, 34 cases: the readings against their words; each replacement branch (far at exactly
900, not ahead at exactly 1, P on the root's y, no normal, the wall's three stages with the root's whole vector and the
raise bit, the reach along the facing only, the wall word's strict edge, the floor's two); the gates (prone, W 0, the
launcher set, W's scaling); the direction (30 degrees up, a body at yaw 90, a turn to +x about -y, the replaced point
aimed at, the goal paths, the unnormalised goal, a slot-`+0x30` body behind, a local body's point behind, no firepoint
node, the zero vector); each node's turn in its own frame; the closed form's sense and pivots and its equality with the
chain; the ten stations. Red at `374fe22b72` (the module absent), 34 green with the build. Unit tests against the
transcription; no capture is scored.

### 14.9 The twist's permission, CanPitch (2026-12-16; the second reader's finding on C112; reading, pending review)

**The finding.** The cache (`weaponCache.ts` `stepWeaponCache`) twisted every pose of eligible weight: it ran the twist
on every frame its weight was over 0, the twist's own gates being prone and the weight. The original asks a permission
first. On a frame it refuses, the port could replace the remembered target and hand the crouch gate the wrong reach
(the cache's firepoint gives the crouch gate its reach while the rifle is up, `CROUCH_GATE_CACHE_READING`, on).

**What r0004 does** (re-read whole here at D4; r0001's twin read beside it):
- Tick_0 `r0004:0x0057f580` calls PitchAnim only when the frame's weight is over 0 AND CanPitch `r0004:0x0058d060`
  answers (D4:L479716-479718). The weight is the raise envelope's, taken as 1 on the launcher's set (D4:L479676-479679).
- CanPitch (D4:L486109-486138; r0001 `FUN_00587a30`, D:L445447-445476 -- the same tests; the atlas matches the two
  exactly) takes the stack's top (`FUN_0055a4a0(actor + 0x1c0)`, the twin of r0001's `FUN_00555170`, the same body) and
  answers false, in this order, when the stance word `+0x174` or the top's byte `+0x2b` is 8 (D4:L486119); when the word
  is 9 or 10 (D4:L486122; the byte is not tested there); when the word or the byte is 5 (D4:L486125); when the word or
  the byte is 4 (D4:L486128). Otherwise it walks the top's node list (`FUN_0057d4c0(top + 0x30)` sets the cursor and
  answers the first entry; each next at `+0x10`) and answers bit 3 of the flag byte `+0x4a` of the LAST entry's motion
  (`*(entry + 4)`; D4:L486133-486134); an empty list answers false.
- Refused, nothing of PitchAnim runs: no write to `+0x1464`; the frame's cache (UpdateAimParams, D4:L456595) is the
  untwisted pose's; PrePostTick saves the camera's `+0x1464` into `+0x1494` (D4:L456589-456591).

**The three unknowns, settled at reading.**
1. *The words.* 4 the hang, 5 the ladder (research 86: `seal+0x174` 5 on a ladder), 8 dead, 9 carrying, 10 carried
   (research 203 s8, the demo's `SEAL_STATE`). In the port: the dead is `Walker.dead` (its death is laid in state 8,
   research 423); the hang's and the ladder's moves are `NOFIRE_STATE_READING`'s two lists (the "180" at the ladder among
   the ladder's), whose per-move state is that reading's; no carry is ported (LATER 494), so 9 and 10 never arise.
2. *The top's byte `+0x2b`* is the posture word its play was pushed at (research 251, the throw's: the state at the push;
   research 389: 5 on the ladder's plays). 8 is the death landing's: `FUN_005af590` pushes `Land forward` with posture 8
   and then sets the state 8 (D:L466690-466699; §2.6). The port's `Land forward` is `landDeath` (`seal_landforward01`). A
   move's plays carry its word. Every other play was pushed at a word CanPitch does not refuse.
3. *Bit 3 of `+0x4a`* is the `motion.rdr` loader's: set unless the record says `NoPitchtwist` (research 201 s26,
   D:L131341-131396; research 150 s3.6 read r0001's CanPitch as "the last node's flag"). The repository's reader already
   carries it (`motionTable.ts` `noPitchtwist`). Through it, off `RUN/READERC.ZAR`: 154 `seal_` clips are flagged and 103
   are not. Every ground play's clip (the idles of both hands and every locomotion clip but the ladder's climb and the
   buddy carry's) twists; so do the standing jump's three, the "180", the peek's leans and the AI's two hits. Flagged:
   the stance transitions, both landings, the swaps, every kit hold, the door's pushes, every victory dance, the ladder's,
   hang's and climbs' clips, the dives, the knock's falls, landings and get-ups.

**The build.** `weaponCache.ts`: `canPitch` (`CAN_PITCH_READING`) transcribes the function on its three words;
`canPitchOf` lays the walker's state on it (`CAN_PITCH_STATE_READING`); `NO_PITCHTWIST_TOPS_READING` is the flag for every
clip the walker can put on its top; `WeaponCacheInput.pitchAllowed` carries the answer; `stepWeaponCache` refused gives
the untwisted points, `last` := the camera's target, the rule `'cannot-pitch'`. `mover.ts`: one field laid in
`Walker.weaponCacheInput`, and `Walker.pitchTop`, the top's clip -- the walk's action, else the kit's hold, else a door's
push, else the dance, else a move's clip, else the posture's ground play (`CAN_PITCH_TOP_READING`). The page's mover
and the room's run the same walker: both refuse on the same frames.

**The folds (2026-12-16, the third reader's four findings on the pitch gate; reading, pending review).**
1. *The one-shot on top, by name.* The walker read the top's clip from its own record only; the flinch and the standing
   still reload (`seal_reload`), which the page's walk and the room hold, reached it as a bool (`oneShotOnTop`), so the top
   fell back to the ground play and the cache twisted where CanPitch refuses. Now each owner names the clip on the command
   being run (`Walker.oneShotClip`; the page's `WalkMode.oneShotTopClip`, its flinch's clip told with the room's event; the
   room's `watchMoves` from `Player.flinchTop` and `reloadLife`), a re-run's command included. Off `RUN/READERC.ZAR`: the
   four standing limb flinches, the crouched and prone flinch, the standing rifle and pistol reloads, the shotgun's three
   still reloads, the prone pump and `Rifle m203 reload` are flagged; the standing and crouched pumps and the three guard
   hits are not (they twist). The Xbox Lite page lays its own flinch with its clip too (`xboxPrototype/walkingMatch.ts`;
   the two readers of 1731e99187, F1); its door push and its still reload were named already.
   *The still reload's start edge* (LATER; the readers' L1): the room lays a reload's life only when it decides the
   reload, after the command named in the page's message has run (`lockLife`; room.ts, its CUT_LOG note), so on the
   life's first commands -- those it ran before the message reached it -- its cache twists where the page's, which laid
   its life on time, refuses. Bound: from the life's first command to the first game frame the room runs with the life
   known (at least one frame: two commands in `roomCanPitchOneShot.test.ts`, `known >= 2`; in a match the message's
   round trip), inside the life; the next refused frames heal it.
2. *The door push's cut.* The command whose stick cuts a door push pops it first (`FUN_00550ef0` D:L418180-418185, the
   pop D:L418203) and its ground state runs; the owner closes the window after the command, so that frame's end now skips
   the cut push (`Walker.pushCutClip_`) and samples the top that survived.
3. *The refused frame's pose* is named, not built: `WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER` (the row above).
   `weaponCachePitchGate.test.ts` pins that stand-in, not the original's reach during a placing or a get-up.
4. *The "180" before a top mount* (`turn180`): r0001 `FUN_005b1c80` pushes the mount's two plays at byte 5
   (`FUN_0057f690`, D:L468218; D:L441478, D:L441480) and then the turn at byte 0 (D:L468245: the third argument lands in
   `+0x2b`, D:L446292 -> `FUN_0028dc90` D:L135204; r0004 `FUN_005b7f80` D4:L509604 the same). No word setter -- the actor's
   `+0x90`, `FUN_0058a6b0` (D:L446814-446826) -- runs on that path: a push sets the word only for the ladder's slide
   (D:L446304-446305 -> D:L446405), a pop sets it from the revealed top's byte (`FUN_005870e0` D:L445115, D:L445147), and the
   turn's end asks the word 5 OR the byte 5 (`FUN_0057f7d0` D:L441515). So through the turn the word is the stance's and
   the top's byte 0, and `seal_180` is not flagged: it twists. `NOFIRE_STATE_READING` still counts the turn in state 5
   (the fire gate's reading, not this section's).
   Left for LATER: Tick_0's extra outer permission bit (`FUN_0057f580` D4:L479674-479675), whose effect on the port's
   reachable frames is not read.

**What changes for a player as shipped** (the push is held; only the crouch gate reads the cache). With the rifle up
or on its way, a crouch asked from standing near a wall is decided on the cache of the frame before. Where that frame
had a flagged clip on top -- getting up from a crouch (`Stand -> Crouch` played backwards), a landing, a swap, a throw or
a placing, a door, a knock, and since fold #1 a still reload (the standing rifle and pistol reloads, the shotgun's, the
prone pump, `Rifle m203 reload`) or a flinch -- or a ladder or hang move, the reach is now the UNTWISTED firepoint's as
the port stands it in (`WEAPON_CACHE_REFUSED_POSE_PLACEHOLDER`: the stance's still row, not the clip's posed nodes): 15.98 u
for the plain M4A1 standing (1.2 x 13.32), 18.69 u for the M4A1 SD, where the twisted one at a wall 13 to 22 u ahead measured
13.3 to 14.7 u (plain) and 16.2 to 17.3 u (SD). So walls about 13.4 to 16.0 u ahead (plain M4A1; 16.6 to 18.7 u for the
SD) now refuse that crouch -- kept, as every rifle-up refusal is, and taken on the next frame whose cache is twisted
again: one game frame after the clip comes off (the twist's `wall-kept` regime does not read `+0x1494`). A crouch
pressed while getting up is refused for the rest of the get-up. Nearer walls (the `wall-last` regime, under about 12 u)
refuse either way (the twisted reach 16.5 u is the longer there). The first allowed frame after a refused stretch at a
near wall now runs the wall rule's third stage (`wall-ahead`): `+0x1494` is the camera's point on the wall, no longer the
straight-ahead point; the cache settles back to `wall-last` within a few frames. Nothing changes with the rifle down, in
the open (no wall within 30 u of the look's point), or prone (PitchAnim's own gate).

**Open, beside it** (not this row's; for the controller): the whole block that holds the PitchAnim call in Tick_0 sits
under bit 7 of `+0x105f` and the top's byte not 8 (D4:L479674-479675), which the port's cache does not ask; its meaning is
not read here.

**Tests.** Viewer `test/weaponCachePitchGate.test.ts` (8, through the real tick on a synthetic wall: the control; the
standing placing's frames untwisted with `+0x1494` the camera's, and the crouch query refused 15 u out; a crouch pressed
under it kept and taken one frame after; at 10 u the target not replaced and the third stage after; the get-up from
crouch; the ladder's and the hang's words with nothing flagged on top; the dead) and `test/canPitch.test.ts` (13: the
function's tests in its order; the walker's state against `NOFIRE_STATE_READING`; the set both ways against the
fixture's `motion.rdr` with the pistol twins; every ground play's clip twisting; a refused step). 19 red at `636e4a13ef`
before the cure (the control and the pistol twins' agreement green), 21 of 21 green with it; `weaponCache.test.ts`'s 19
unchanged. Unit and walker tests against the transcription; no capture is scored.

## 15. Adaptations: the room's own posture report and the page's adoption (lane-stance, 2026-12-15; browser adaptations; the report is GUARDED, the wire)

**The fault.** Online, the page predicts its own body and the room is authoritative; the two can come to disagree on the
body's stance word (stand, crouch, prone), and before this nothing corrected it: the page laid the room's posture only at
a resume (`NetClient.resumed` -> `WalkMode.resume`). Five ways were known on the release branch (`agent/next`
ccfd3af369): a stance pressed while turning near a wall's end; a press pending across a spawn (`WalkMode.respawn`'s `restart` keeps the press, which then rides
the new body's first command); a rebind or a resume (a new walk stood standing, or a press dropped by `setNetTap`); a
rewind between a press and its tick (the re-run erases the press applied at once while its bit still rides); and the
round screens (the room freezes about a round trip before the page). The cure built here is the design's alternative
order (DESIGN-stance-effective-command 2026-12-15, section 7; its review's 5.2): the room reports, the page adopts, with
the review's guards. The design's steps 1, 2, 4, 5 and 6 (the shared mask, the shared stance step, the press moved to
the tick, the seat timeline) are not built: they wait for a second reading of the design.

**The original has nothing comparable.** Each console runs its own SEAL, and nothing predicts or corrects one's own body
(the design's section 4; its review's section 3). So both values below are adaptations of the port's own client-server
netcode, labelled as such, beside CORRECTION-UNDER-FLOOR's reseat; neither is a reading of the original.

| name | where | value | what it does |
|---|---|---|---|
| `OWN_POSTURE_REPORTS_PER_SECOND_ADAPTATION` | `viewer/src/net/protocol.ts` | 2 a second | the owner's choice, 2026-12-15 ("agreed on 2/s", relayed by the main controller in its seat): the room repeats the seat's own posture report this often when it has not changed; a change goes at once (`room.ts` `tellOwnPosture`). Was: every 8 ticks, 7.5 a second (the design's proposal) |
| `OWN_POSTURE_REPORT_TICKS_ADAPTATION` | `viewer/src/net/protocol.ts` | 30 ticks | that rate in the room's 60 Hz ticks (`TICK_HZ`), the period the room reads |
| `POSTURE_RECONCILE_ADAPTATION` | `viewer/src/walk.ts` | `{ reports: 2, perSecond: 4 }` | the page adopts after two differing reports with increasing command numbers (the debounce), at most four adoptions a second (the cap) (`WalkMode.reconcilePosture`) |

### 15.1 What the room reports (PART 2)

**Status:** built. The identity pin ran twice on the release branch's room before room.ts was touched (the same hashes),
then room.ts's half was applied; the pin holds with it -- every snapshot byte and every other JSON event as before, the
reports added. What it does:

A new additive JSON event, `ownPosture {seq, stance, pending, clip}`, to the seat's OWN connection alone; no
PROTOCOL_VERSION change, since an older page's `NetClient` drops an unknown type at its switch's `default` and its
listeners act on none (held by `viewer/test/ownPostureOldClient.test.ts`). Captured inside `run` right after the command is
applied (and after a command counted under the round screens, whose mover is not stepped) by `ownPostureOf`, the one
capture function the page uses too: the command's number, the stance WORD (`Walker.stance`, not `posture`), the request
still pending, and whether a clip holds the body -- the stance gate's own waiting test (`Walker.stanceGate` answers
'owned' for some stance exactly when a full-body owner is on the body, `Walker.bodyOwner`: a walk action, a hold, the
dance, a move's clip -- every stance transition refuses one target, `TRANSITION_REFUSES` -- or the one-shot slot is on
top, `oneShotOnTop`). It was three transition names until the review of record of 8eb8652866 (its finding 4: a hold or
a knock's fall and get-up on one side then let an adoption lay a request the other body takes at once; the report
generator's seed 12 built it through the room). Never read at the send, so a knock laid after
the last command run is not in that command's report. Not sent to a CPU's connection, a watcher, or a dead seat; sent with
`send`, never `broadcast`, so the recorder (and the replay viewer, which reads recordings) never holds it. The lightweight
(Xbox) page is the same `NetClient` and `WalkMode` (`xboxPrototype/walkingRuntime.ts`): it hears and adopts it as the
browser page does, and, like it, adopts nothing while the round is over (15.2). The room only reports what it already holds: `match/test/roomOwnPostureIdentity.test.ts` pins every
snapshot byte (and every other JSON event) of one recorded stream to the release branch's output.

### 15.2 How the page adopts it (PART 3)

`WalkMode.reconcilePosture` compares the report after command A with the page's own after the same A (the kept command,
rewritten by every re-run), so a press with a later number, still in flight, can never make them differ. When they
differ, it lays the room's posture at A (`Walker.adoptPosture`: the word and the request at once, the page's own stance
transition ended) and re-runs every command since (`rerunFrom`, relogged, the net client told), so a press already sent is
applied again. A press the page acted at once and has not yet sent (`setStance`, a swap, a hold, a jump: on this base they
act on the walker between ticks and ride the next command) lives only in the walker until its tick, and the re-run replays
sent commands alone, so the adoption waits for it ('press waiting'; the debounce keeps its count, and the next report after
the press is sent adopts with it re-run). Without that guard the adoption erased the press on the page while its bit rode
on to the room (the review of record of 8eb8652866, finding 1: a 62-tick split through the real room, a swap lost on
both sides; the twin's named case is its construction, a rebind split then the Prone bind on a fast page in the adopting
report's frame). The adoption is recorded per command and laid again by every later re-run that passes A, and
the kept command at A is rewritten (the review's change 4). Its guards (the review's changes 1-3, 7 and section 5.2):
dead (the live flag); no kept command for A (never the body mark, which moves every grounded tick); the stance word
decides, the request only when neither body holds a clip; a room clip is waited out, never ended; no rewind through a
traversal move under way or held by any kept command since A (a page is never dropped off a ladder the room is on); none
while a turret take's command M follows A; none when no replay reaches A (a knock laid at once) -- a report naming the
page's latest command (a link faster than a tick, heard before the next) needs no look record after A and adopts on the
live body with nothing re-run (C103-1; was 'no replay' before the debounce, so on such a link no report ever corrected a
split); none while a press waits (above); the debounce; the cap. The page's own clip at A, which decides whether the
request is compared, is sampled at A itself after its step and before its pops, as the room's capture is (C103-3,
`WalkMode.oneShotAt`; was the next command's slot, after the pops). And the net client passes no report to the walk while
the round is over on its own knowledge (a `roundOver` heard, or a welcome under the round screens, `phase: 'over'`; the
next `roundStart` or an `abandoned` not yet: `NetClient.roundIsOver`; C103-2): the next round's spawn stands
both bodies anyway, and a page that lays no round hold (the lightweight page on this base) would otherwise snap its body,
hidden under the screens, up to the cap (the review's finding 7). The skip begins at the `roundOver` the client hears, so
it also covers the few seconds of live play between a round's result and its screens (`ENGINE_READ_S`): a stance split
that arises in that window is not adopted and lasts until the next round's spawn, or the match's end. That is accepted
because the round is already decided and the spawn replaces the body anyway. Skipping only once the page's screens are up
(not from the `roundOver` itself) would narrow it; it is named for LATER (the delta of the review of record of 8eb8652866). The playtest report carries the counts
(`playtestReport.ts` `postureCorrections`, the overlay's line), and the netcode measure asserts it adopted none.
`NetClient.postureCorrections {adopted, capped}` counts them, beside `corrections` (whose exact shape six match tests
pin, as `reseats` sits beside it).

**What the player sees when it fires.** The own body's posture snaps to the room's: no transition clip; the camera's root
height jumps between the stances' heights; the pitch limits change with it; the body's clip set switches; the HUD's
stance icon flips. It comes about a round trip, and up to two report periods, after the split began. No camera ease is
built (a camera-only ease of the drawn root would be product polish, and must never touch the mover).

### 15.3 The bound, and the harness that holds it

The stance twin (`viewer/test/support/stanceTwin.ts`, PART 1, product track): the real `Room` through `LoopbackMatch`,
the real `NetClient` and `WalkMode`, on a synthetic map with the yaw split's wall end, a synthetic turret and a ladder; a
seeded generator of presses, turns, sticks, jumps, actions, swaps, takes, releases, knocks, deaths, respawns, spawn
retries, rebinds, resumes, round holds, link delays of 0-12 ticks each way, the `?lag=` injector's unordered jitter, drops
and gaps; a greedy shrinker; failing seeds pinned as named cases (`viewer/test/stanceTwin.cases.ts`). P-BOUND: every
split ends within N ticks of its start or of the end of the last skip state inside it, with
N = up + down + F + 3R + 1 (F = 3, a frame's ticks; R = 30, two reports a second; the generator's largest delays, 12 each
way, give 118 ticks, 1.97 s; a page with no delay 94 ticks, 1.57 s; at the design's R = 8 they were 52 and 28):
the split's command reaching the room, the first report back, the debounce's second, one more period for the jitter's
crossing or a knock's deferral, and the sample after. The skip states are either body dead, a traversal move on the
page, the room's body under a clip (the report's own clip; on the release branch's room, which sends no report, the
narrower transition clip the acceptance's ways were pinned under), the round over on the page's knowledge (with the report
only: on the release branch's room the round screens' split is the known way the acceptance finds), and (the walk's own
answer) a take in flight, no replay, or the cap.

**The adoption property** (the review's finding 2: P-BOUND's skip states absorbed finding 1's split): at an adoption's
tick and the next, the page's stance word and its traversal's state (busy, posed or peeking; the oracle carries the room's)
agree with the room's after the same command. A sample is not compared there when its command follows a spawn or a knock
the room laid after A that the page has not heard yet: the page adopts what the room said of A and cannot know of a later
event in flight (the report generator's seed 43: a placed spawn after A stood the room four ticks before the page heard
it; P-BOUND bounds that split). It holds on every pinned and named case and over the 40 fixed seeds of three generators:
the first, the aimed, and the report generator, which weights presses into the frames reports are read in (`reportPress`)
and raises rebinds, gaps, takes, turrets, placed spawns, knocks, jitter and ladders. Over the code before the cures it
found 14 disagreements at adoptions over those seeds. **The guards' coverage** over the report generator's seeds 1-120:
agree, debounce, adopted, no kept entry, room clip, moving, no replay and press waiting each answer some report. Three never
do by chance: a take in flight (met by the named turret cases), the cap (an adoption needs two differing reports with rising
numbers; four in a second need the posture to change about every eight ticks, held by the walk's unit case) and dead (the
room sends no report to a dead seat and the client passes none while it is dead; held by the unit case).

**Where each guard is reached** (2026-12-15, hub, each guard removed in the source and reverted, never committed; and the
delta of the review of record of 8eb8652866, at 5a25505186, its scratch through the real room):

- **The take guard** (a turret take's command M after A, the design review's 5.2) is live and protective. Without it, two
  adoptions re-run across M with no take's pop, and a new split opens (the reviewer's scan: 18 of 24 delay and timing
  variants, 3 P-BOUND violations). Its named twin case is the reviewer's variant, delay 6 with the take at tick 74: a new
  split at 94-105, page crouch and room stand, without the guard, and none with it. The first turret case (delay 4) only
  meets the guard's answer, with no adoption either way, so it does not show the guard is needed.
- **The durable re-lay** (change 4) is not reached by any real sequence on the ordered socket on this base. Every source
  of a rewind (a knock, a door push holding the flinch slot, a dance) holds the room's clip over any report captured after
  it. Every such event, and a refusal, is sent before any later report on the one ordered stream. So no rewind from below
  A can follow an adoption at A. It is reached only under the `?lag=` injector's reordering: its named case (seed 1) relies on the case's jitter (j = 1) delivering a report before the knock that preceded it.
  Even there, removing it changed nothing, because that re-run passes through a knock that lays the posture itself. It
  is kept, named, and held by its unit case (4). It would be reached by any later step that adds a rewind arriving out of
  order (the design's later steps).
- **The traversal guard** (change 1) is not reached through a ladder: the mount ends the word split, so page and room
  both stand on the rungs. A lone dive is helped by the reset, which moves the page toward the room (the dive case's split
  ends at 73 without the guard, 121 with it). A peek is not reached either: the room's lean clip is a clip, and a peek on
  the page alone peeks again the next tick. By reading, the one route left is a hang entered with a word split. The hang's
  loop has no body owner on the room (`topOneShot` counts only the lean clip and a climb's one-shot), and the twin cannot
  stage a hang (its map has no ledge, and its climb op asks only for the ladder). It is kept, named, and held by its unit
  case (1). A ledge on the twin's map, or a later step that rewinds through a move, would make it reachable.
- Removing either the re-lay or the traversal guard gave the same adoption property, P-BOUND and split lengths, seed for
  seed, over every named case and 280 generated seeds (160 report, 60 first, 60 aimed). The re-lay's first named case
  (review 3.3b: a knock about a command below A heard after the adoption) is closed by finding 4's clip: a knock's fall
  holds every report the room sends after it until its get-up ends, which is past any link delay (the reviewer measured a
  forward fall at 165 ticks).

### 15.3a Which ways any page meets, and which only a fast page (the twin's probes, 2026-12-15; unit tests through the real room, no capture)

The real page acts its input lanes at the top of each frame, before `walk.frame` runs that frame's ticks (`main.ts`,
`matchMount.ts`), and reads the socket between frames. So a press is normally sent by the same frame that acted it, and a
frame of the room's cannot fall between the two. Measured on the twin, with no report heard (the release branch's
behaviour):

- **Any page** meets three ways. The yaw at a wall's end (the twin reproduces the hub reviewer's sweep exactly: 7, 6 and 6
  of 25 start yaws for a touch tap, a pad tap and the Prone bind, when the press acts four 1/30 s frames into a 90 degree
  a second turn). A rebind (the new walk is stood standing while the room's body is down). The round screens (a press
  after the room froze and before the page's own hold).
- **Only a page drawing above 60 Hz** meets the respawn way: it needs a frame that runs no tick between the press and the
  room's frame, so the press has acted on the page but rides no command yet when the spawn is read (120 and 144 Hz
  displays give such frames all the time). On a page whose every frame runs a tick the press is already in the history the
  spawn replays, and both bodies agree. The same holds for the rewind between a press and its tick in the hub reviewer's
  form (a bare `rerunFrom` with nothing laid).
- **The rewind through a knock agrees.** Through the room's own knock path the replay erases the page's press while the
  room holds the request, but the knock's clip then drops the room's request, so the stance words never part
  (`viewer/test/stanceTwin.cases.ts` `AGREE_CASES`). Its other live sources, a door's push (`pushHeard`) and a victory
  dance's replay, cannot be staged on the twin map without the disc: the room's push lays its window from the `Open door`
  clip (`room.ts` `doorMotion`; no clips, no window). They are named as todos. P-BOUND, with the report on, covers that
  way whatever its cause.
- **Not reproduced**, named as notes: a respawn by the next round's spawn under the `?lag=` jitter (`roundStart` read
  before `spawn` in 6 of 8 seeds, the press acting between, no split), and a resume read during the room's stand-up clip
  (6 timings, no split). The rebind meets the third way.
- **Beyond the five**, found by a seed (237), worked out by the review of record of 8eb8652866 (its section 5): not a new
  way but the rebind's error kept. The rebind stands the new walk while the room's body is down, and every kept state the
  new walk saves after it holds that standing body. A second press then toggles the new walk down at once, so page and
  room agree again by accident; the room's knock, read a few ticks later, re-runs from a command inside that range, restores
  the standing body kept there, and re-runs the press under the knock's clip, which drops the request. The page stands and
  the room crouches to the end. A kept state is only as right as the page was when it saved it. With the report heard the
  split lasts eight ticks.

The twin's oracle compares the page and the room by seat and command number: a reconnected client numbers its commands
from 1 until its resume, and the room never runs those, so a comparison by number alone found false splits (the first
discovery's "resume" at seed 21).

### 15.3b The report's rate: two a second (the owner's question and choice, 2026-12-15; the twin through the real room)

The owner asked why 7.5 a second. The interval is the correction's latency: a split only the page's prediction made (the
room has no reason to think the page differs) ends only when a report reaches the page, so a later report means a later
fix, and the bound grows by three periods (N above). Nothing else in the design needs 8 ticks: no guard keys on the period
(the debounce counts reports, the cap counts adoptions a second, the clip waits on the body), so 8 was the design's choice,
not a requirement. Measured on the twin (hub 2026-12-15T18:35-18:38Z; a scratch rule, never committed; the twin's own
seat; bytes are the JSON text plus the frame's 2-byte header; the ways are the four pinned cases' longest split, at 60 ticks
a second; the medians and the 90th percentile over every split of the three generators' 40 fixed seeds, most of them ended
by the page's own next press):

| interval | reports a second, quiet / busy | bytes a second, quiet / busy | splits: median, 90th, worst (ticks) | the four ways (yaw, respawn, rebind; ticks) | what broke |
|---|---|---|---|---|---|
| 8 ticks (7.5/s) | 7.49 / 6.34 | 583 / 493 | 8, 38, 224 | 55, 54, 62 (0.9-1.0 s) | P-BOUND on two aimed seeds (21, 25), both after a resume |
| 15 ticks (4/s) | 4.02 / 3.77 | 313 / 293 | 8, 38, 177 | 61, 63, 69 | P-BOUND on one aimed seed |
| 30 ticks (2/s) | 2.05 / 2.52 | 160 / 196 | 7, 39, 187 | 77, 75, 84 (1.25-1.4 s) | nothing; four named cases no longer reach their states (below) |
| 60 ticks (1/s) | 1.02 / 1.86 | 80 / 145 | 6, 32, 197 | 107, 105, 114 (1.8-1.9 s) | nothing; six named cases no longer reach their states |
| 120 ticks (0.5/s) | 0.55 / 1.67 | 43 / 130 | 8, 38, 197 | 139, 141, 149 (2.3-2.5 s) | nothing; as at 60 |

The worst split (177-224 ticks) is the round screens' or a death's, which no rate shortens. **Sent only when the room has a
reason** (a stance request refused or reset, a lost command, a knock, a spawn, a reconnection) plus a slow repeat: at a
60-tick repeat 1.61 a second busy, at 120 1.39; but the rebind way is page-only (the room sees nothing) and waits for the
repeat (116 and 149 ticks), and the yaw way only half the time shows the room a refusal. A steady repeat stays the simplest
honest form. **Shipped: two a second** -- about a quarter of the bytes in a quiet round (160 against 583 a second a seat,
about 0.16 KB/s) and two fifths in a busy one; what a player sees: a wrong stance the room did not take ends about 1.25 to
1.4 s after it began (was 0.9 to 1.0 s), at worst N, about 2 s with a 200 ms round trip and jitter.

What moved with the rate (hub 2026-12-15T18:39-18:50Z): four named cases built at 8 ticks no longer reach their states --
the ladder case (the mount ends the split about 25 ticks in, before a report lands), the first turret case at delay 4, a
report heard ahead of a knock, and the reports crossing (two reports 30 ticks apart are never within the jitter's few ticks)
-- each kept for its properties and pinned as not reached (`atEightOnly`); the take guard's case was re-found (delay 6, the
take at 107; without the guard a new split at 130-160, with it none); finding 1's case now arms its press on the adopting
report itself; the adoption property also excuses a command after A the room never ran (the crossing case's seeds: the
re-run replays a lost press the page cannot know was lost). The release branch's fault test keeps the design's 8-tick N
(`TWIN_FAULT_PERIOD_TICKS`), so the acceptance's four ways are found at the same lengths. Re-pinned: `hitboxTraceOutputs`'
whole streams (64 reports a drive, was 236; the filtered streams still give the base's hashes exactly), NCW-3's three
300 ms rows; `rewindCurve`'s cell holds at 16.

### 15.4 Status, and what is left

Written 2026-12-15 by reading and building, then run on the hub the same day (unit and page tests through the real room;
no rendered run, no capture). What holds, by test: the room's report (its content, cadence and recipients:
`match/test/roomOwnPosture.test.ts`, red on the old room, green with it; its capture case was rewritten in its GREEN commit,
585fe17f4b, to lay the stance directly -- the review's finding 5); the room's simulation unchanged (the identity
pin); an older page ignores it (`viewer/test/ownPostureOldClient.test.ts`); each adoption guard
(`viewer/test/postureReconcile.test.ts`); the twin's four pinned known ways, each a split of 45-246 ticks before and
ending within N with the report; P-BOUND over 40 fixed seeds; seven named cases, each reaching the state it names (on a
ladder, mid-clip, mid-dive, on a turret, a report crossing a knock, a re-run from below an adoption, reports crossing, an
adoption in an at-once press's frame, a rebound walk meeting the room's get-up, the take guard at a delay of 6); the adoption property over three
generators' seeds; the guards' coverage. The review of record of 8eb8652866 (FAIL: findings 1 and 2 before landing) is
answered by the press-waiting guard, the property and the cases above, the gate's clip (finding 4), the round-over skip and
the playtest counter (finding 7). Its delta at 5a25505186 (PASS WITH FINDINGS, none before landing) is answered by the
take guard's named case and by where each guard is reached (15.3). One room suite was re-pinned on the coordinator's word: `match/test/netcode.test.ts` NCW-3 Case A, four rows
of the port's own output under its seeded latency injector, which draws one random per inbound message, so the added
reports move every later draw; a case there runs the same measure with the report dropped and holds the earlier pins.
Earlier: NOT RUN when first written (no test capacity: the boxes waited on the owner's
sign-in, the hub on its memory floor). The runs owed are named in the lane's final line. Left for LATER rows: the design's
steps 1, 2, 4, 5 and 6 (they make the report rarely fire); option B (the posture as one byte of every snapshot's own
state, at the next planned protocol bump: N drops by about two periods); the release window a page without the mount
clips does not see (the review's 2.1(d)); the take released before its refusal is heard (the review's 2.1(b)); the
camera-only ease.

## 16. HandleSliding: the slide stops on a walkable floor ahead (R0004-MOVER, item 10; 2026-12-14; reading, pending review)

The parity ledger's row HandleSliding `r0004:0x00553be0` (r0001 `FUN_0054edf0`; MISSING; lead L384): "Sliding stops on
walkable hit; more states skip landing". Re-read whole by this section's author in the r0004 export (D4:L455629-455805)
beside r0001's (D:L417032-417203), with the search's pick in both (r4 `FUN_005bc180` D4:L511564-511690; r0001
`FUN_005b5d40` D:L470165-470298) and the caller's writes before the driver (D4:L455106-455156). Item 10 (§2.5) is built
here; item 11 (§2.6) is not (§16.4). Nothing is measured running.

### 16.1 What r0004 does

The two builds' drivers are the same line for line but in two places: the exit's skips (item 11, §2.6) and the stop
(item 10). On a frame whose slide test answers 1 (`FUN_00554180`, D4:L455690):
- the speed `+0x1344` is entered or grown, the frame's distance is the new speed x dt, and the displacement's x
  and z are written (`+0xf44`, `+0xf4c`; D4:L455753-455758) -- the port's `steepGroundFrame`, as before;
- **the floor search** (D4:L455759-455778): for k = 1, 1.1, ... while under 10 (in single precision, 90 steps) and nothing
  is found, the point is the feet (`+0x1c..+0x24`) plus k x the vector `+0xf44..+0xf4c` (`FUN_00326520` scales,
  `FUN_003265e0` adds), its y less the distance (D4:L455774). `FUN_005bb370` (r0001 `FUN_005b4f30`) queries
  the column under it, and its pick takes the window |distance| (`FUN_001b3620` is a fabs, r0001 D:L32992-32996): the
  highest candidate at or under the point's y + the window, else the lowest, none over the actor matrix's y + 20
  (D4:L511631-511674, the same as r0001's D:L470232-470274). So in practice k is 1 unless the column under the frame's
  destination holds no floor at all;
- with a hit, the floor's y is the hit's +4 plus the material entry's +0x38 (`FOOT_STEP_OFFSET`, D4:L455784), and
  `+0xf48` and, within the distance, the ground record are written from it (D4:L455785-455791), as r0001 does;
- **new in r0004** (D4:L455792-455795): when that floor's y is above the point and the hit's +0x14 is over 0 and over
  `DAT_0044f5f8` (the r4 dynamics table's +0x18, `max_slope`'s cosine), the speed is zeroed;
- the clip's push then asks the speed (D4:L455797-455801), so a stopped frame pushes no `Slide`.

What it changes: the frame's displacement is already written, so the stopped frame still moves; the next frame, on the
floor the search found, the slide test answers 0 and the exit (D4:L455699-455703) finds the speed 0 -- **no landing**.
r0001 lands there whenever the speed is over `land_fall_rate` (D:L417102-417103). In r0004 the exit still lands where
the search found no walkable floor above its point the frame before: a steep face under `SLIDE_SPAN_MIN` tall at a slope's
foot (the search's hit is steep; the next frame's slide test refuses it) -- when the face is wider than a frame's
horizontal slide step; a narrower one can be reached past by the frame's probe, which then stops on the floor beyond
(§16.2) -- or a lip whose floor is more than the frame's distance under the feet (the hit is under the point).

Two things read beyond §2.5:
- The hit's +0x14 is the 0x20-byte candidate slot's normal y: the slot is the record the actor copies whole into
  `+0x400..+0x41c` (hit point, surface, normal at +0x10..+0x18, owner at +0x1c; research 23 s1.3; research 366's U6).
  §2.5 inferred it.
- The y of the vector the search steps along, `+0xf48`, is not the driver's: the caller writes `+0xf44..+0xf4c` as the
  velocity `+0x64..+0x6c` x dt every frame before it calls the driver (D4:L455115), the velocity being the clip's root
  velocity turned by the body's orientation plus a carry (D4:L455110-455111). The driver writes only x and z before the
  search. -> `SLIDE_SEARCH_READING.rise`.

### 16.2 The build

`viewer/src/steepSlide.ts` `slideFloorSearch`: the loop (k in single precision), the pick (`selectFloor` with its origin
put a window under the point -- its own window is 1, `SELECT_ABOVE` -- and its reject over the feet + 20), the floor's
y with its soil's offset (`footStepOffset`, byte 0 the map's default soil), and the stop's three compares.
`viewer/src/mover.ts` `Walker.slideOrMove` asks it on every sliding tick with the tick's starting feet, the slide's own
displacement (`steepGroundFrame`'s dx and dz, before the floor contact's push, which the original takes after the
driver, D:L416578-416613), the distance `frame.speed x dt`, EVERY layer (`ALL_LAYERS`: the column query runs through the
world object's own record, `DAT_0045f750 + 0x14c`, D4:L511094-511107, `0x0033b4b0` D4:L241092-241112 setting its type,
point and flags but not its mask, which stays the constructor's all-ones, D4:L201046, no SetMask caller targeting it; the
body's region mask goes on its own down-probe record only, D4:L508510-508511 -- *was* the walker's mask, `layers()`, a
review lens on 43be8fe26c) and `MAX_SLOPE_COS`. Not carried: the body's `+0x21c` bit 1, which `0x005bb370` copies into
the record's flag bit 1 for the query (D4:L511101-511103), as no pick of the port carries it. A stop zeroes `slideSpeed_` and leaves `slideClip_` as the last tick left it (a
stopped frame pushes no `Slide` -- the push is asked after the stop, D4:L455797-455801, even on the frame the speed first
passes g/4, a case a test now holds; the original pops it only at the exit, D4:L455693-455698, or in the air). The stopped
tick keeps its displacement and its velocity as written. **The movement tail's clear** (`0x0054cf30` D4:L454150-454152;
r0001 D:L413912-413917) zeroes the speed alone when the frame's vertical travel is in [0, 0.01); the port's matching
clear in `slideOrMove` now does the same -- *was* `stopSlide`, which took the clip off on that tick too (Codex C84 (2)).

`SLIDE_SEARCH_READING` (§7) names the two inputs the port has no value of its own for: `rise` 0 (the port's ground
velocity has no y: its root motion is flat; the cases where the original's is not 0 are below) and `step` 'tick' (the
search runs on each 60 Hz slide step with that step's displacement and distance, where the original runs it once a 30 Hz
frame on the frame's: `0x00552790` D4:L455105-455115, `0x00553be0` D4:L455756-455777). The cadence differs two ways
(Codex C84 (3); a review lens on 43be8fe26c). **Vertically**: the window and the point's drop are half a frame's, so a
walkable floor between half a frame's and a frame's distance under the feet stops the original and not the port.
**Horizontally**: the columns are k x half a frame's step, the frame's columns and the midpoints between them, so (a) a
walkable floor narrower than a frame's horizontal slide step -- on 60 degrees 0.578 u at `land_fall_rate`, 0.849 u at
g/4, pinned in `slideWalkableStop.test.ts` with a strip the tick cadence stops on and the frame cadence passes -- can be
met by the port's midpoint and missed by the original; and (b) a steep face narrower than a frame's horizontal step at a
slope's foot can be reached past by the original's probe, which then stops on the walkable floor beyond and lands
nothing, where every port probe meets the face and the exit lands (a 3-tall 55-degree step, 2.10 u wide, met at about
160 u/s where a frame's step is about 2.5 u: about one phase in six). An empty column is stepped past in half a frame's
increments. `'tick'` is the one built arm, a label: no code switches on it.

**Its place among the driver's other statements** (the merge with R0004-MOVER row 1's slot, 2026-12-14): r0004's
displacement builder `r0004:0x00552790` calls HandleSliding (D4:L455155), then pushes off the floor contact `+0x1100`
(`0x0054f3a0`, D4:L455201, D4:L455208), then resolves the obstacle slot `+0x1120` (`0x0054f0a0`, D4:L455223); r0001's
`FUN_0054d9a0` the same (the push D:L416578-416613, the slot D:L416616-416628). `slideOrMove` keeps that order: the
search, the contact push, then `obstaclePushed` with its clears (held to the frame's end, `obstacleResolved_`). The search
reads only the slide's own displacement, so neither later statement changes what it finds.

**Where the original's rise is not 0** (D4:L455096-455109; r0001 D:L416501-416514, research 217): with `Jump launch` /
`Jump fall` (8, 9), the knock's falls (`0x0058d660`, r0001 `FUN_00588030`) or `dive_to_prone` (0x40a0d8) on top, the
velocity is (0, -the fall speed `+0x1340`, 0), so `+0xf48` is -fall x dt. Of these, **the knock's fall held on the ground**
(LATER 1691, `KNOCK_LAND_GATE_READING`: the original's actor falls on under the floor through the hold) is the one the
port's slide driver is reached under (a held `Fall forward` / `Fall backwards` runs the ground path into `slideOrMove`).
There the original's point and window top sit k x fall x dt lower: a floor between that and the feet's height drops out
of the pick's window (a single floor in the column is still taken, as the lowest), and a walkable floor up to that much
deeper than the frame's distance still stops the slide. The port keeps no running fall speed under that hold (its feet
held on the floor, `KNOCK_LAND_GATE_READING`'s named limit), so `rise` is 0 there too: named, not built. Not reached:
the dive (a glide in the port, never the slide driver); `Jump launch` / `Jump fall` (the landing ends them before a
grounded tick, `land`); a slide over a lip (the step down is the ground's, the velocity the clip's) or off one (airborne:
the air branch runs no search); a slide begun from a fall (the landing frame's driver runs airborne; the frame after
takes the landing clip's root velocity, whose y is the unread part above).

**The foot plant writes the rise too** (a review lens on 43be8fe26c, re-read here): the builder calls the plant
`0x00553870` after the velocity's write and before the driver (D4:L455116-455118, D4:L455155), and the plant writes the
whole vector, `+0xf44..+0xf4c` = the anchor less the turned foot point less the feet (D4:L455545-455547,
D4:L455556-455558), when its gate holds: a looped play on top (D4:L455526; the play's 0x40 bit is copied from the clip's
loop bit at the push, D4:L142957-142959; `motionTable.ts`'s `looped`), `+0x105e` bit 4, the stance word 0, `+0x133a` 0 and
the raise weight 0 (D4:L455524-455531). On a slide its y is about the drop since the anchor was latched, so the
original's point and window sit that much higher: once the drop reaches the frame's distance no floor at or under the
feet stops the slide, and an exit over `land_fall_rate` lands where the port stops. It reaches a standing, rifle-down
body turning in place that slides below g/4 -- so between 40 and 58.75 u/s for a landing to differ; above g/4 `Slide` is
pushed (D4:L455797-455801), a one-shot (`seal_slide`, research 201 s3), and the plant's gate fails. The port's plant keeps
its anchors' x and z only (`viewer/src/footPlant.ts`; the foot point's height is unread), so `rise` is 0 there too:
named, not built (LATER, below).

Not taken: the ground record the original writes from the same hit (D4:L455785-455791) -- the port's `move` places the
feet, as before (research 201 s27.3); and the full pick's own side effects on the body, since the search runs
`FUN_005bc180` on the column ahead (the review of 947abdac24, L4): its flag writes (D4:L511588-511600), the two looping
sounds' handles it releases (D4:L511661-511668), the local player's region call (D4:L511681) and its `+0xa1` / `+0xe1`
writes (D4:L511690-511693). The normal's `> 0` half: the port's ground hits carry the normal turned up
(`upNormal`), so it holds of every hit; which faces the column answers at all is the probe's (`probeGround`, whose
sidedness is the MP61 lane's).

### 16.3 What changes

- **A player**: a SEAL sliding down a steep face that runs onto walkable ground stops sliding there with no landing clip
  (`Jump land`, `Jump land hard`, a hit) and no landing's stance write; its last slide tick still carries it onto the
  floor. Where r0004 still lands (a short steep face, a lip deeper than the tick's distance) nothing changes.
- **The room**: page and room run the one `Walker` (`packages/match` through `MoverSim`), so every live player's body
  and every CPU seat's (its commands through `MoverSim.apply`) take the stop on both sides alike: `steepSlide.test.ts`,
  "the room sim and a direct tick stop the slide on the same tick" (positions and speed equal each tick, the stop on the
  same tick, no landing on either; *was* cited to "the room sim and a direct tick take the same slide", whose ramp has
  no walkable floor for the search to find -- a review lens on 43be8fe26c). Not covered: the same across a rewind
  (LATER: a row asked of the merge seat, 2026-12-16). A corpse (`Room.corpse` ticks
  a dead body's walker) sliding onto walkable ground no longer lands `Land forward` a second time there -- §2.6's symptom,
  gone in that case by the stop alone; over a short face or a lip it is still there (item 11). Replays fold the room's
  walker, so they carry the stop.
- **Bots**: their bodies as above; their navigation probe (`Walker.glide`, `glideAi`) runs no slide driver: unchanged.
- **Hostages**: they follow by `Walker.glideAi`, which runs no slide driver: unchanged; a thrown hostage, whose body
  `hostageFollow.ts` ticks, takes the stop.
- **Found, named, not changed: the foot plant's draw-back now shows at a slope's foot.** A standing body turning in
  place with the rifle down (its own walker only, `TURN_SLIDE_BODIES_READING`) that slides onto level ground is drawn
  back on each exit tick toward the anchor the plant latched while the slide moved it, onto the ramp's foot; it
  re-slides and stops again, and again: in the synthetic case (a 55-degree ramp met at about 160 u/s, 400 ticks of the
  full turn) 15 stops, the first draw-back the slide's last move (1.256 u), the later ones up to 1.162 u, and the body
  ENDS ON THE RAMP (measured; corrected after a review lens on 43be8fe26c -- this section said "stops again", and the
  test counted only the first exit tick). Player-visible: such a player bounces between ramp and floor while turning.
  The cause is the port's plant, run through the slide with its anchor kept (`FOOT_PLANT_SLIDE_READING`, the R4P-301
  review's F3); before this build the exit's landing clip closed its gate. **The controller's ruling on H2: a fix before
  landing. STOPPED on the source** (2026-12-14), read as far as this:
  - r0004's plant runs only under a looped play (`0x00553870` D4:L455524-455531; the play's 0x40 bit is the clip's loop
    bit, D4:L142957-142959) and `seal_slide` is a one-shot: it does not run while `Slide` is on top, so it writes no
    displacement and touches no latch there;
  - its latches (`+0x1060` bits 6, 7, the anchors `+0xf8c` / `+0xf9c`) are written only by the plant (D4:L455542-455554)
    and by TurnSetup `0x005be840` (D4:L512899-512900), which StandTurning `0x0058b680` calls only when it pushes a NEW
    Step, the Step (type 0x10) not being on top (D4:L485327-485354); otherwise StandTurning only sets `+0x105e` bit 4
    (D4:L485358);
  - the exit pops one play (`0x0058f040`, D4:L455693-455698).
  Unread, and each decides the outcome: (U1) whether the `Slide` push removes the Step beneath -- `0x0058e160` pops to a
  base first only for listed types (D4:L486755-486941), and `Slide`'s id is looked up by name at load (r0001 D:L495203),
  its value not read; (U2) if the Step stays, whether its phase moves while `Slide` is on top; (U3) so whether the first
  foot planted after the pop has its bit still set -- the anchor latched before `Slide` reused, a longer draw-back than
  the port's -- or latches afresh, with none. U1 removing the Step gives a fresh Step and TurnSetup after the pop: no
  draw-back. Below g/4 no `Slide` is pushed, the plant runs throughout, and on the exit frame the driver writes no
  displacement, so the original too draws back toward its last latch (at most what was slid since the last foot swap).
  The port's plant is not changed; `turnSlide.test.ts` no longer pins the bounce (a named `it.todo`), and the slide waits
  for the capture of §16.5. Separately, a draw-back of about 1.23-1.26 u during the exit LANDING over a short face or a lip of a ditype-3
  (wall-capable) face wound up is the walk's once-a-frame ground move (`groundFrameMove`), not the plant: the same with
  the turn at 0, and with or without the stop (measured on the synthetic scenes, 2026-12-14).

Re-pinned to r0004 (`ae481dc380`; their comments and controls `28d1bcd954`), each saying what it pinned, why r0004 drops
it (D4:L455792-455795 against r0001's D:L417102-417103) and keeping a control that still lands: viewer
`test/steepSlide.test.ts`'s two exit-landing cases pin no landing where the slope meets the floor at its foot and keep
their landing's properties over a 2-tall lip (was: the foot alone, faces wound down, landing); `test/turnSlide.test.ts`'s
F1 case keeps its ramp and pins no landing at the foot and no tick but an exit tick drawing back 0.5 or more -- the
bounce above is not pinned (the controller's ruling on H2; a named `it.todo`) -- and its control -- the ramp ending on a 3-tall step, ground only, met at about 87 u/s so that
a frame's horizontal step (about 1.36 u) is under the step's 2.10 u and r0004's probe meets it in every phase too --
lands with every landing tick under 0.5 back (was: a landing at the foot, its ticks under 0.5).

### 16.4 Not built: item 11's skips (state 8, posture 8)

Re-read 2026-12-14 at D4:L455699-455701 (r0001 D:L417102): §2.6's reading stands, and it stays out for §2.6's three
reasons plus one found here. **Posture 8 has more pushers than the death landing's** (r0004 D4:L507883): r0004 pushes an
action with posture 8 from at least eight more sites (D4:L450891, D4:L474271, D4:L478747, D4:L481799, D4:L482602,
D4:L500751, D4:L500841, D4:L508083), and the knock's landings take it for a body that is not alive (r0001 `FUN_005805b0`
D:L442004-442018; r0004 D4:L482677-482775). Which types those sites push, and whether every one is a dead body's, is not
read; so the top's posture 8 maps onto a set of the port's actions that only a census of those sites and their types
(motion.rdr) can name. And `+0x174` follows the stack (the pop's state write; the vtable +0x90 call after the pop,
D4:L455697, takes the top's +0x2b; `FUN_005af590` calls it with 0 after pushing `Land forward` with 8, D:L466693-466697,
not followed), so where state 8 and "posture 8 on top" differ is open. With item 10 built the gap is narrower: a dead
body's slide onto walkable ground plays no landing already; what is left is a dead body's exit over a short steep face
or a lip, where the port plays `Land forward` again and r0004 does not.

### 16.5 What would settle it

The level is **reading, pending review**: a non-author re-read of D4:L455753-455795 and D4:L511631-511674 beside the
transcription. A capture would make it proven: PCSX2 `--build r0004`, a SEAL left idle (and once turning in place,
rifle down) on steep ground at least 4 u tall (`n_y` under 0.643) whose foot meets walkable ground -- one disc spot is
known: MP8's respawn 0/326 (1065.85, 102.86, 484.24), where a body placed idle slides off `land35/g3341`, lands on that
face lower down (y 38.47) and slides again onto `land36/g3344` (normal y 0.982), which this build stops it on at 88.8
u/s (`viewer/test/probeOrigin.test.ts`; the port's values: no landing, rest (1067.787, 19.129, 479.931); r0001's exit
landed `Jump land` at 92.4 u/s and rested at z 479.988); per frame `+0x1c..+0x24`, `+0x1344`, `+0xf44..+0xf4c`, the top
action with its `+0x2b`, and `+0x174`. Expected (this reading): `+0x1344` falls from its peak to 0 on the frame whose
displacement first ends over the walkable floor, and no `Jump land*` follows. Its control: the same slope over a short
(< 4 u) steep step or a lip deeper than a frame's distance -- the exit lands. Item 11's capture is §2.6's.

**The capture at MP8's respawn 0/326** (PC 1, r0004 on two consoles, 2026-12-14T22:43Z, two trials frame for frame; a
set-up write of the feet, yaw 0, the turn held full, rifle down, stick idle; the rig's record SLIDE-PC1): the point
offered above was the WRONG one for a slope-onto-floor case. The port's reader agrees with the capture on the floor --
`probeGround` there gives `land35/g3341`, normal (-0.929, 0.054, -0.366), mat 19, the capture's frame-1 floor, a rock
column's near-vertical face -- and the original slides on it too (`+0x1344` up 7.42 a frame = (1 - 0.054) x 235 x
525/15734, the slide's gain, D4:L455754). Then the two part: the original's body goes UP 8.2 and OUT of the column (to
(1067.56, 111.04, 481.11) by frame 9) and falls clear from y 110.92 at (1069.53, 475.63) 91 u to `land36/g3344`, health
1.0 -> 0.327 (trial 2, from 0.327: death); the port's leaves the face at tick 13 still inside the column, falls inside it,
lands on g3341 at y 38.47 (180.3 u/s, about 0.856 left) and slides onto g3344. Scored: the slide's gain HOLDS; gravity
holds (7.841 a frame); the damage curve holds at 215.64 u/s (= the last logged fall speed 207.8 + one g dt; the port's
`fallDamageFraction` gives 0.3271) -- the same one-g-dt-more as `fallDrop.test.ts`'s kept red (R145), here with the
speed logged per frame; the TRAJECTORY does not hold. The up-and-out is unread; the first candidate is the search's own
ground record (`+0x2e4` from its hit, D4:L455785-455791), which the port does not take (§16.2). At a spawn: the port
places a respawn there by `Walker.place` at the record + 1 and the player survives (about 0.856); the original's body set
at the same feet takes 0.673 -- whether the original's own respawn ever places a player there as set is unread (its
placement write and the respawn chooser). `probeOrigin.test.ts`'s MP8 pin is therefore the port's, not the original's.

**The points given the rig instead** (a census of MP8's steep ground in the port: 288 faces with a clear start column,
59 that slide onto walkable ground and stop with no fall, no landing and no near-vertical face in any column crossed):
`land36/g3344` (n_y 0.45, 11.6 tall), feet (1032.22, 32.10, 402.35), yaw 0, idle -- the port slides along +z to 45.6
u/s, stops on tick 21 with no landing and rests at (1031.99, 25.22, 405.96) on g3344's flat (n_y 0.94); r0001's rule would
land there, so the point tells the two builds apart; and `land35/g3343` (n_y 0.49), feet (1067.48, 12.28, 562.02): 42.0
u/s, stop on tick 21, rest (1064.06, 5.92, 560.90) on `land35/g3340`.

**The slow points, captured and scored** (PC 1, r0004 on two consoles, 2026-12-14T23:09Z, each 3 of 3 identical to the
frame; the records SLIDE-PC1/prim-idle, sec-idle, prim-turn, private to the rig; the scorer
`viewer/test/slideCapturePc1.devdisc.test.ts`, the capture's values transcribed from the rig's two summary lines, the
records' own re-score owed). **The rig's bodies were CROUCHED**: every trial logs the stance word `+0x174` = 1 and the
crouch play 0x12 over the stand base 0x1; the port is scored crouched.
- **(a) The stop frame: a start offset, not an early stop.** The rig's f0 is the set-up write; at f1 the face's normal
  appears with `+0x1344` still 0; f2 is the first frame of gain. The port slides from its first tick. Shifted by those
  two frames, the speed matches frame for frame -- PRIMARY f2..f11 (4.31 a frame at n_y 0.450, then 4.43 at 0.435, to
  43.46) against the port's frames 0..9 at their ends (4.31 ... 43.36): within 0.10 u/s every frame. Both stop in their
  11th frame of gain: the original's f12 takes the gain and the zeroing in one driver call, so its last logged speed is
  the 10th frame's; the port shows that frame's first tick (45.57) and stops on its second (tick 21). Rest: the port
  (1031.989, 25.221, 405.955) against the original's (1031.972, 25.184, 406.118), 0.16 u.
- **(b) SECOND: nothing over-speeds.** The face's n_y 0.489 gives (1 - 0.489) x 235 x 525/15734 = 4.003 a frame, the
  original's constant 4.00 and the port's (2.00 a tick). My predicted peak 42.0 was the port's first tick of the
  stopping frame (as in (a)); the comparable value, the port's speed at its 10th frame's end, is 39.99 against the
  original's 40.03. Rest: (1064.059, 5.916, 560.903) against (1063.903, 5.898, 560.852), 0.16 u.
- **(c) The turning case was CROUCHED** (0x15 over 0x12: the crouched turn's step), so it cannot rule on the bounce,
  which is the STANDING plant's (the port's runs at posture 0 only, as the original's gate asks `+0x174` == 0,
  D4:L455529). Crouched, the port agrees: the same gain (the turn leaves it alone, as captured), the same stop, no
  draw-back and no re-slide, then a drift on with the turn of (-0.11, -0.59, +2.33) by frame 74 against the original's
  (-0.17, -0.53, +2.15) to its record's end, the end points 0.085 u apart (the drift's timing unscored). Run standing,
  the port draws the body back 0.31 u up the ramp on the tick after the stop and re-slides twice: the standing turning
  capture at PRIMARY, and the fast points (`land52/g3387` feet (716.76, 169.06, 937.50), where the port bounces three
  times; `land37/g3044` feet (1097.15, 61.44, 313.02), where it drifts on downhill), are asked of the rig with the body
  STOOD first.

**Where the row stands, with these captures.** Compared against the original running (capture-scored, the tolerance
each holds to): the slide's gain on three faces (n_y 0.450, 0.435, 0.489; 0.15 u/s a frame, 0.10 met) and on the
near-vertical g3341 (7.42 a frame, the 0/326 capture); item 10's walkable stop with NO landing at both slow points,
where r0001 would land (43.46 and 40.03 are over 40), in the 11th frame of gain; the rest point (0.2 u, 0.16 met); the
crouched turn's slide and its drift (0.25 u, 0.085 met). Still a reading: the search's parts no capture exercised (k
past 1, the soil offset, every layer, the window's two cadence limits), the tail's speed-only clear and the clip's
timing, the plant's rise, item 11 (not built), the equal-height tie (`it.todo`, research 281 s9), the near-vertical
face's up-and-out (LATER 2653) and the MP8 respawn (LATER 2654; both rows reserved, their texts sent to the merge seat
2026-12-16). To build before review: nothing new unless the
STANDING turning capture shows no draw-back -- then the port's plant, which keeps its anchor through a slide, is wrong
there, and its fix is built red-first against that capture's frames; the records re-scored once they are on the hub.

**The turning case, which the slide waits on** (§16.3, U1-U3): the same rig, a standing SEAL, rifle down, stick idle,
the turn held full, on steep ground long enough to pass g/4 (`Slide` pushed) and running onto level ground; once more
started low, so its peak is under g/4 (no `Slide`). Per frame: the action stack (the top's type and the play beneath it,
each one's phase), `+0x1060` bits 6 and 7, the anchors `+0xf8c..+0xf94` and `+0xf9c..+0xfa4`, `+0xf44..+0xf4c`,
`+0x1c..+0x24`, `+0x1344`, `+0x105e` bit 4 and `+0x174`. It settles U1 (is the Step still on the stack under `Slide`),
U2 (does its phase move), U3 (is the first plant after the pop a reuse or a fresh latch) and the draw-back's size in
both cases.

### 16.6 Tests

Viewer `test/slideWalkableStop.test.ts` (new; synthetic `Walker` scenes, every face wound up): the slope onto level
ground (the stop from over `land_fall_rate`, the stopped tick still moving, no landing), the slope onto a 3-tall step
(the exit lands, in both builds), the reading's value, and seven transcription cases of `slideFloorSearch` (k = 1; a
floor at or under the point; steep and exactly-`max_slope` floors; the soil's offset; k stepping over an empty column;
no floor at any k; the pick's window, its fallback and its reject). Red at `4c13125a1a` (9 of 11 by the run; by
inspection two of the eleven are controls that hold in both builds: the face-winding guard and the 3-tall step), 11
green with the build. Added on the review of 43be8fe26c, each red first where it guards a change: the tail's clear keeps
the clip (red `5f2d2239e4`, green `95b2ad155b`); the cadence's horizontal widths and a strip the two cadences disagree on;
a frame the search stops pushes no `Slide`, even as the speed passes g/4 (fails with the guard removed, checked
locally); the two equal-height cases (§16.7, named `it.todo`); and `test/slideSearchLayers.test.ts`, the search asked with
every layer (red `e46de975dc`, green `b20f482ba9`). `test/steepSlide.test.ts`: page and room stop on the same tick.
The dev-disc case is MP8's respawn 0/326 in `test/probeOrigin.test.ts` (a regression pin of the port's own values,
re-pinned by this build: rest z 479.988 -> 479.931, the derivation in its comment; the box of 43be8fe26c's first red),
skipped without the disc. The search's local `window` was renamed (`pickWindow`): the shared sim's headless scan
(`test/simBoundary.test.ts`) reads the bare word as the browser global (the box's other red).

### 16.7 Equal heights in the search's column: the original's later, in the original's order

The search's pick `r0004:0x005bc180` replaces its candidate with each later one unless the later one is strictly lower,
in the window (D4:L511631-511635) and for the lowest (D4:L511636-511639, taken when none is in the window,
D4:L511658-511659): of equal heights the LATER wins -- later in the original's walk order (a cell's clutter first, the
world's nodes newest first), which is not the port's candidate order (research 281 s9.2, lane-tie on `agent/r4-tie`
d29b57ddc1). So neither the port's first nor its last is the original's; lane-tie closed with no build (R2600, R2603),
both readings named (research 281 s9.4; LATER 2601 FLOOR-TIE-ORDER). The slide's stop takes whatever the one picker
`selectFloor` takes, as the original's one function serves both -- no private pick here. Where it shows in a slide: a
column on a shared edge of a walkable floor and a steep face at the same height. `slideWalkableStop.test.ts` holds the
scene (a live precondition: the exact tie, the two scenes' opposite orders) and the two list orders as named `it.todo`
(was: `it.fails` asserting the port's last, withdrawn); they wait for the original's order (281 s9.4's capture) and then
assert the stop it gives.

### 16.8 SLIDE-PC1's standing trials (PC 1, 2026-12-15), as first read -- SUPERSEDED IN PART by 16.9 and 16.10
PC 1 (r0004 PINE PCSX2 on the online pair, lockstep every vsync; three trials a point; a capture of the original, one
machine, not scored by the harness; the record SLIDE-PC1.zip, now on the hub). That set-up wrote the feet but NOT the
foot plant's anchors, and its standing trials at PRIMARY and FAST-B TURNED (0x10 over 0x1). What it showed and what
stands of it: at PRIMARY turning standing, 0xa (`Jump land`) on top on the frame after the stop and the body drawn back up
the ramp about 6.3 u, then 2.0 and 0.6 -- CONFIRMED under the corrected set-up as the turning cycle (16.10); at FAST-B
(turning) a pop and a pull-back of about 7.3 u, the peak 62.3 with Slide (0xb3) pushed, as the branch's; at FAST-A
turning a peak of 55.51 with no Slide, a +2.5 u lurch at f17 (LATER 2704). RETRACTED: FAST-A IDLE's "jump of about 6 u
forward" was the body drawn to anchors left from before the set-up write (a 7 u jump at f3, 6 u at f13, to the stale
`+0xf8c` / `+0xf9c` pair): a rig artefact, its held case retired; and this section's first reading that a POSTURE rule
separates a standing stop from a crouched one -- the separating thing is the TURN and its foot plant, not the stance
(16.9, 16.10). The landing clip is not what moves the body: `seal_land_soft` and `seal_land_hard` travel 2.09 u at most
(20 keys, 0.667 s; the disc's pack).

### 16.9 SLIDE2-PC1: the IDLE stop, standing as crouched (PC 1, 2026-12-16)
The corrected set-up (the write on a game frame's first vsync, the foot anchors written with the feet; idle; no
breakpoints; a capture of the original, one machine, not scored by the harness; decoded from the record SLIDE2-PC1.zip,
private to the rig and the hub). THE FRAME CONVENTION, once for every case of this section: f0 is the write's frame; a
zero written in the update that ends frame k is first logged at f(k + 1).
- **What the original does**: STANDING x3 and CROUCHED x3 IDENTICAL frame for frame -- f1 +0.013 u; the slide speed
  `+0x1344` +4.311 a frame f2-f8 (n_y 0.450), +4.427 f9-f11 (0.435), 43.461 at f11; 0 at f12 with the feet at (1031.972,
  25.184, 406.118), still for the 61 frames logged after; nothing pushed (0x1 standing, 0x12 over 0x1 crouched); `+0x21c`
  0 and `+0xe1` bit 0 0 throughout. So a standing body that slides idle to the foot of a steep ramp stops exactly as a
  crouched one does, with no landing action.
- **The writer, by the record's values and the source**: HandleSliding's floor search (r0004 `FUN_00553be0`). On the stop
  frame the frame began on the steep face (n_y 0.435), nothing was pushed, the body was not airborne, and `+0xf48` reads
  -0.539 = the flat's 25.184 less the feet's 25.723: the search's hit block's UNCONDITIONAL write of the floor's y less the
  feet's (D4:L455785); its `+0x2e4` / `+0xe1` bit 0 write is conditional on its own test (D4:L455786-455790), and the
  record cannot tell whether it ran (`+0x2e4` equals `+0x404` on every vsync and steps 25.723 -> 25.184 on that frame, as
  that write would give, |-0.539| being within the frame's 1.45; and a bit clear at a vsync does not show it was never
  set within the frame); the zero's own test and store, D4:L455791-455794 (the store at 0x553fe8 by the order of the function's five
  `+0x1344` stores: INFERRED, the export carrying no addresses). The move's tail zero (0x54e430, `+0xf48` in [0, 0.01))
  and the airborne pop (`+0x105e` bit 5) are ruled out by the same values.
- **The branch** (this mover; agent/next has no slide floor search): standing and crouched identical; the speeds frame by
  frame within 0.11 of the capture's, the stop in the 11th frame of gain (f12), no action pushed, the rest 0.168 u from
  the capture's, still after (`slideCapturePc1.devdisc.test.ts`, SLIDE2's cases). Its differences have ONE cause, the
  port's 60 Hz slide step (`steepGroundFrame`, on next, with `SLIDE_SEARCH_READING.step`): two 1/60 s ticks are 0.033333 s
  against the game frame's 525/15734 = 0.033367 s (0.99898), so on the face of n_y 0.45019 the gain is 4.307 a frame where
  the game frame gives 4.3112 (the capture's 4.311); the branch crosses onto the 0.435 face at its frame 7's second tick
  where the original's f9 is on 0.435 whole; and its stop tick moves 0.311 u where the original's stop frame moves 0.624
  (`+0xf4c`): the rest's 0.168 u (0.163 along z). (*Was* put down to the face's normal: wrong -- the review of 947abdac24,
  F1, the normal probed on the disc.) The slide's own step cadence has NO reading of its own: a named departure
  (SLIDE-STEP-CADENCE, its row's text sent to the merge seat 2026-12-16). **agent/next** at the same
  point, standing or crouched: peaks 47.78, stops a tick later and PLAYS `Jump land` (the exit's landing, there being no
  search), resting 0.400 u from the capture's point: the player-visible change this branch makes.

### 16.10 SLIDE3-PC1: the TURNING slide (PC 1, 2026-12-16), and the writers of the stop corrected in full
The same set-up, the turn (RRight) held from before the write; a capture of the original, one machine, not scored by the
harness; decoded from the record.
- **Crouched turning** (0x15 over 0x12): t2 and t3 as the idle stop (43.461, f12, nothing pushed), the turn then stepping
  the body on to (1031.87, 24.64, 408.28) by f76; t1 began with a -1.475 u step at f1 and stopped at f11 at 39.27. The
  branch: the same, its end 0.006 u from the capture's (a passing case).
- **Standing turning** (0x10 over 0x1): the turn step's FIRST frame moves the feet despite the written anchors (t1, t2
  (-1.68, +3.11, -1.64); t3 (+1.54, -4.97, +2.59)) and the plant's anchor `+0xf8c` is rewritten; then the slide; it REACHES
  THE FLAT WITH THE SPEED KEPT (t2: 53.13 at f27, n_y 0.941, `+0xf48` -0.516 = the floor's 26.10 less the feet's 26.62: the
  search's hit block ran, and its zero did not); the next frame pushes 0xa (the exit's landing), zeroes the speed, and the
  FEET ARE DRAWN BACK UP THE RAMP (+7.72 in `+0xf48`, y 26.10 -> 31.59); it slides again; and so on: t1 9 stops, t2 8, t3 6,
  the pull-backs of the first five +0.83 u or more (+7.7 to +8.0 at the first, +5.5 to +6.0 at the second in t1 and t2),
  every stop over 40 u/s with 0xa (t1 50.92, 44.27, 42.07; t2 53.13, 44.27, 46.49). A player standing on that ramp and
  turning in place slides down, is pulled back up, and repeats six to nine times before settling (1.5 to 3.7 s).
- **The pull-back is the foot plant**: r0004 `FUN_00553870` (D4:L455508-455563; r0001 `FUN_0054ea80` D:L416913-416969;
  research 457) overwrites the frame's displacement with the anchor less the rotated foot's point less the position,
  only at posture 0 with the turn's `+0x105e` bit 4 (crouched never). Its anchor, written by the turn step, is not touched
  on the slide's own path, so the first walk frame after each stop draws the feet back to it.
- **The writers of the stop, CORRECTED IN FULL** (my 2026-12-16 01:34Z table for PC 1 had two faults): per site, on the
  frame the speed turns 0 -- the AIRBORNE POP (0x554138, by order): `+0x105e` bit 5 set; the MOVE TAIL (0x54e430, the one
  store of `FUN_0054cf30`, D4:L454151): `+0xf48` in [0, 0.01); the EXIT (0x5540fc): the frame began on a walkable floor; it
  zeroes WHATEVER the speed (D4:L455703) and, only when the speed was over `land_fall_rate` 40 (the state not 8-10, the
  top's posture byte not 8), calls the landing first (D4:L455699-455702), which pushes 0xa for a slow or stick-idle body --
  so two cases, with and without 0xa (the table gave only the first: SLIDE3's stops at 40 or under, nothing pushed,
  `+0xf48` positive -- the plant's draw-back -- are the exit's zero without the landing); the SEARCH's WALKABLE ZERO
  (0x553fe8, by order): the frame began on the steep face, the hit block's unconditional `+0xf48` write (D4:L455785), the
  zero D4:L455791-455794 (the table took the conditional `+0x2e4` / `+0xe1` write, D4:L455786-455790, for its mark: wrong).
  The placement (0x5b6454, `FUN_005b6200`) and the initialiser (0x55a1b8, `FUN_005591c0`) are not slide paths.
- **Why the search's zero does not fire on the standing turn's arrival: the plant's RISE, the LEADING READING** (the
  review of 947abdac24, F2; *was* filed as unread with a rising root ruled out on `+0xf48` going in, -1.32 -- that word is
  the previous frame's own search rewrite, D4:L455785, and cannot show it). The caller writes the frame's vector fresh
  (D4:L455115) and, for a standing body turning in place, the foot plant overwrites the whole of it, y included
  (D4:L455116-455118 -> D4:L455545-455547, D4:L455556-455558), before the driver; HandleSliding rewrites only its x and z
  (D4:L455757-455758), so the search steps along the plant's y: s16.2's own reading ("the foot plant writes the rise
  too"). CHECKED AGAINST SLIDE3's LOGGED ANCHORS (no breakpoint): on each standing-turning arrival the search's point --
  the feet's height when the anchor `+0xf8c` was latched (the anchor sits -0.18 to +0.88 over them), less the frame's
  distance -- is over the flat in 22 of the 23 arrivals (+0.33 to +8.25 u), and 0.04 under it in one (t2's f79), within
  the estimate's own slack (the foot point's live height is not logged; on the anchor's own y all 23 are over). Every
  stop peaks under g/4 (58.75) with 0x10 on top and `+0x105e` 0x13 (bit 4 set); crouched (no plant) and idle (no turn
  bit) stop. Unread now: the foot point's height itself.
- **The branch, standing turning** (*now* s16.11, built): ONE stop at the idle's point, no pull-back, no landing, then
  three re-slides under 4.5 u/s -- HELD (`it.fails`, LATER 2725 SLIDE-TURN-PLANT; 2703, 2704 and 2725 are filed on the
  docs branch, `agent/merge-docs-v0441q`, and land with it). THE CURE, re-sized on the plant's rise: (1) the search
  takes the frame's vector as the plant has written it -- `rise` from the plant's y, which needs the plant to keep its
  anchor's height (the branch's keeps x and z only; s16.2) -- a few lines in `slideFloorSearch`'s caller and the plant;
  (2) the plant's pull-back after the stop (the branch's kept anchor draws back about 0 here: why, unread); (3) the
  exit's landing over 40 does NOT follow by itself (the review of 9084104851, D3; *was*: "then follows by itself"): the
  branch's exit lands over `land_fall_rate` and returns before the plant's step is applied (`Walker.slideOrMove`, its
  `land` branch), so on exactly the stops that land the pull-back is lost; in the original the plant writes the frame's
  vector before the driver (D4:L455116-455118; the driver at D4:L455155) and the exit writes no displacement
  (D4:L455693-455703; the landing pick `FUN_005b52b0`, D4:L507831-507919, writes none in its own lines), so the landing
  frame both pushes the landing (0xa) and moves the body by the plant's vector: the cure makes the landing frame take
  the plant's step; (4) the turn step's first-frame move is most likely the set-up's own: the rig wrote the anchors AT
  the feet, and the plant's first frame moves the body by the foot point's offset from them (not read). Its own branch,
  red first from SLIDE3's numbers.
- **`SLIDE_STOP_STANDING_LANDING_READING`** (*note only*), re-read against all three records: IDLE, no landing at a
  walkable stop, standing as crouched (SLIDE2) -- the branch's `'none at a walkable stop'` is right; TURNING STANDING, the
  exit's landing on every stop over 40 (SLIDE3) -- the branch has none (held above). Its level: a reading supported by
  captures of the original (SLIDE2, SLIDE3: one machine, not scored by the harness); `slideCapturePc1.devdisc.test.ts`
  compares the branch with the decoded values within stated bounds -- what PROCESS's confidence rule then makes of it is
  the reviewer's to say. *Now* (s16.11): the standing turn's landings built on `agent/r4-slide-turn`.

### 16.11 THE STANDING-TURN CURE, built (`agent/r4-slide-turn`, 2026-12-16; reading, pending review)
- **The start, as the rig reached it** (the test's `runRecord`): t2's feet after f1 (1030.542, 35.207, 400.713) and no
  anchor -- the rig's two (both at the f0 feet) are replaced before any arrival (t2: the left at f2, the right at f19;
  t1: f15, f31). The facing decoded from `+0x50` (yaw = 2 atan2(qy, qw)), the same in all six trials: RRight, the yaw
  falling 0.6817 a frame, then 0.3408 more each frame, to the full 4.2748 (2.2360 rad/s) from f11. A right turn LOWERS
  the port's yaw (research 457); the file's earlier runner turned LEFT (+turn, the yaw rising): its crouched case now
  turns right (still within 0.25 of the capture's end), and the old FAST cases still turn left and say so. On the
  reached facing the branch's first Step latches its left anchor 0.03 u from t2's f2 latch, and its turn step walks the
  body on to the 0.435 face where the capture's slide starts (0.19 u from t1 and t2's midpoint).
- **Part (1), the search's rise**: `FootPlant` keeps its anchor's height, the feet's at the latch
  (`FOOT_PLANT_HEIGHT_READING`: the vector's y is the feet's drop since then; the foot point's own height cancels -- t2:
  0.15 under the feet at the f19 latch, 0.16 at the f28 write). `Walker.slideOrMove` passes that y WHOLE to
  `slideFloorSearch` where the plant wrote the step and no `Slide` has been pushed since the slide began
  (`slidePushed_`, cleared by `stopSlide`: r0004's `Slide` stays on top until the exit pops it, D4:L455693-455698, and
  the plant's gate fails under it, D4:L455524-455531) -- never to the slide's move (D4:L455785). It transcribes
  D4:L455115-455118, D4:L455545-455547, D4:L455556-455558 and D4:L455757-455758.
- **Part (2), the pull-back, READ**: the branch drew back about 0 because its walk's ground move took the plant's x and
  z only -- the floor picked within `probeLift` over the feet, the walls cast at the feet's height (a 64-degree face is
  a wall to the walk): the step up the face was
  refused, the body held, then the refusals' idle frame. The original moves the body by the whole vector: `FUN_0054aa30`
  casts the body's segments along the displacement, its y included (the port's `bodySegments` already does), the new
  position is the translation plus the resolved displacement (D:L413918), and the ground's probe seats the feet from
  there (D:L417822-417826; within the disc's `ground_touch_distance`, 8). The port: `move`'s `lift` (the plant's y) --
  the walls cast with it (`frameWalls`, the frame keeping the height it climbed to its end), the floor's pick and its
  drop rule from the lifted feet (since C112's merge, the fall measured from the frame's start) -- and the plant's step,
  the lift on a slide's exit tick only: the tick after a
  sliding tick, with or without the landing, the draw-back SLIDE3-PC1 evidences (each of the cycle's draw-backs is made
  in that one tick; its frame keeps the climb to its end).
- **Part (3), the landing frame takes the plant's step** (the review of 9084104851, D3): after `land`, the plant's step
  through the same move. Only where the plant wrote: under `Slide` -- still on top when the plant runs on the exit frame
  -- the port keeps its x and z step with no lift, and an anchor latched or kept under `Slide` carries no height
  (`FootPlantTick.slide`); which anchor r0004 plants after the pop is unread (`FOOT_PLANT_SLIDE_READING`; `turnSlide`'s
  it.todo).
- **The Step after the landing** (`STEP_PUSH_AFTER_LANDING_READING`; a reading, read at the source and supported by
  SLIDE4-PC1 and SLIDE3-PC1, WITH TWO UNMODELLED BRANCHES NAMED at the end of this item; *was* a named placeholder --
  the popped Step's phase carried on under the landing -- retired by SLIDE4-PC1, and before it a reading with no new
  push, removed). SLIDE4-PC1 (PC 1, 2026-12-16; standing turning at PRIMARY x3 under the SLIDE3 set-up, every stack
  play's `+0x1c`, `+0x28`, `+0x2b`, `+0x2c` and `+0x14cc` logged per vsync; one machine, unscored) shows, in t3: the
  base play 0x1 HOLDS its phase while covered (0.8605 from the write to the first landing) -- this rests on the record;
  the source fits it without settling it: the body's per-frame step reads the next phase of the one play `FUN_0058c710`
  resolves from the top action (D4:L456986-456997, D4:L485771), through `FUN_0028d880` with its store flag clear, and
  the stores are `FUN_0057f580`'s (D4:L479406-479436), on a play that function resolves earlier and which is not read to
  its end; at each Jump land it takes the popped Step's phase after that frame's advance (f28's 0.6667 + 0.0308 =
  0.6975; f39's 0.7772 + 0.0308 = 0.8080) and holds it; the new 0x10 goes into the Step's slot two frames on, at 0.5308
  after land 1 (0.5 + a frame: snapped, `+0x14cc` 2 -> 0x20) and 0.8388 after land 2 (the base's 0.8080 + a frame:
  copied, 0x20 -> 2). READ: the landing's pop is the play list's pop `FUN_0028ed90` (D4:L142793-142886), which hands the
  popped play's `+0x1c` to the new top when both carry the loop flag 0x40 (D4:L142875, D4:L142880), else sets the new
  top's flag bit 3 (D4:L142876-142877) (the record's base 0x41 -> 0x49 when the unlooped Jump land is popped, f31);
  StandTurning (`0x0058b680`, D4:L485313-485365) takes the count of the top at entry -- the base, Jump land already gone
  (its count, 3 to 6, could not have snapped land 1) -- trunc(its phase x 60) (`FUN_0028d5b0`, D4:L141903-141912): 41
  and 48; pops to the base, pushes a NEW 0x10, which PushBlend starts at the old top's (the base's) phase when both loop
  (D4:L142905-142910, D4:L142975-142978); 0.5 when the count lies in 17..47, `+0x14cc` 0x20 for it and 2 otherwise
  (D4:L485347-485353); TurnSetup clears both latch bits (D4:L512893-512902). SLIDE3's six re-pushes read the same at the
  record's 0.0308 a frame: t2's landing at f28 counts 40-42 and snaps; f39 counts 48 and copies 0.808, the swap at f43
  as recorded; f79 counts 0 and copies (0.040; recorded about 0.05); t1's f41 snaps; f52 copies, the swap at f56 as
  recorded; f99 counts 13 and copies (0.256; recorded about 0.26) -- six of six, the swaps after them within 1.5 frames.
  THE SOURCE-ORDER READING named before (the review of 59e0f235cc, F3: the copy from the base after the pops) is this
  rule; tried then with an assumed base phase it fit nothing, because the base's phase is not free: the pop sets it to
  the Step's. The port: the phase held while the landing covers the Step (`FootPlant.landed`, the tick-end plant tick's
  `covered`), then the push branch's snap or the held phase. The port's landing action is cut by the turn after two
  ticks, a game frame sooner than the record's two frames of Jump land: the held phase does not depend on it. NOT
  MODELLED: (a) StandTurning RETURNS right after the push when `+0x105d` bit 2 is clear (D4:L485344-485346), skipping
  the snap, TurnSetup and its `+0x105e` bit 4 set; both records show bit 2 set on every frame and the port ASSUMES it
  (settles it: a record with bit 2 clear); (b) the pop's NON-LOOP branch sets the new top's flag bit 3
  (D4:L142876-142877), which makes that play skip its next advance once (`FUN_0028d880`, D4:L142008, D4:L142024): under
  cover in the cycle it changes no push; it would hold the base's first advance after the turn ends
  (`STEP_START_PHASE_READING`; settles it: a record of the base's first advance after the turn). ON AN EDGE (named, as
  the marginal arrivals are): the port's second landing holds 0.8077, count 48 -- 0.0077 over the snap window's edge
  (count 47 ends at 0.8000), inside half of one 60 Hz tick's advance (0.0154): the port's tick timing could flip that
  copy into a snap where the original's per-frame step does not.
- **Part (4), the turn step's first-frame move: NOT BUILT** -- the rig's set-up (the anchors written at the feet; the
  plant's first frame then moves the body by the foot point's offset), not the game's; the test starts after it.
- **Scored** (the branch's runs against SLIDE3-PC1 and SLIDE4-PC1 standing turning; captures of the original, one
  machine, not scored by the harness; `slideCapturePc1.devdisc.test.ts`; a stop is the slide speed falling to 0,
  SLIDE4's 'zero-stops'). THE RUN'S SHAPE HANGS ON THE RIG'S FIRST-FRAME TURN STEP: where it lifts the feet UP the ramp
  (SLIDE3 t1 and t2, SLIDE4 t3, all from the same reached state) the cycle follows; where it drops them DOWN (SLIDE3 t3,
  SLIDE4 t1 and t2) the slide reaches the flat and stops with no landing. THE UP CASE (the standing turn's cycle): the
  slide starts 0.19 u from the capture's, the feet on the ramp through it; the first arrival on the flat with its speed
  kept, 50.86 (t1 50.92, t2 53.13, SLIDE4 t3 53.13), Jump land, the feet drawn back +5.99 (+6.34, +5.49, +5.46); the
  second 44.23 (44.27 in all three), Jump land, +3.31 (+3.96, +3.46, +3.34) -- passing pins. HELD (it.fails, LATER
  2725): the cycle's length -- then 33.17 drawn back +4.76, then 39.81 with no pull-back, then a 2.21 tail: 5 stops, the
  last at f58, against 9 (f111), 8 (f89) and 11 (f105), whose third to seventh stops each draw back 2.5 u or more; the
  landings, 2, as SLIDE4 t3's (SLIDE3's 3: the third landing is not pinned). THE DOWN CASE (SLIDE4 t1, t2; a second
  control): 3 stops with no landing (26.56 / 26.33 first, drawn back +1.75 / +1.64); the branch from that reached state:
  26.36 drawn back +1.50, then 19.90, 6.63 and 2.21, no landing, every pull-back under 2 u (4 stops to 3, not pinned).
  The 2 u bound is SLIDE4 t1 and t2's, not the DOWN case's: SLIDE3 t3 began with the same first-frame step ((+1.54,
  -4.97, +2.59)) and played out differently (6 stops: a 4.43 stop at f10, then a 29.70 arrival; pull-backs up to +2.68).
  FAST-B under the corrected set-up (SLIDE4-PC1 x3): a 54.04 peak, 3 stops, NO Slide and NO landing -- SLIDE-PC1's Slide
  at FAST-B (62.3) was the stale anchors': its old cases and FAST-A's (the same old set-up) are retired, and no capture
  now shows a turning slide that pushes `Slide` (`FOOT_PLANT_SLIDE_READING`; LATER 2725 (b)); the rise's gate keeps the
  branch's own control at FAST-B's write point, with no capture behind it. Not compared: the branch from SLIDE4 FAST-B's
  state after f1 peaks 57.24 and lands, where the record stops at 54.04 without one -- the record's Step stayed in the
  right foot's window from the write (0.505) to f14 (0.890), so its plant kept the RIG's right anchor, written 13 u up
  the slope, through the slide; a start seeding the plant's reached phase and anchors would be needed. Unmoved: the idle
  (SLIDE2), the crouched turns (SLIDE3; the 14th's, turned right), and the six pinned-hash files. What it changes for a player against the idle row alone (C117: one stop, no
  pull-back): on the UP case the first two arrivals land and draw the body back up the ramp as the original's do.

## 17. SLIDE-NEAR-VERTICAL-PATH (LATER 2653, reserved, its text sent to the merge seat 2026-12-16; read, not built, 2026-12-15)

**What the original does** (the capture of §16.5, MP8's record 0/326, PC 1, three trials): a body set on `land35/g3341`
-- a rock column's face, normal (-0.929, 0.054, -0.366), 87 degrees -- slides (`+0x1344` up 7.42 a frame, the slide's
gain at n_y 0.054, D4:L455754); over frames 1-9 it goes UP 8.2 and OUT, (1065.85, 102.86, 484.24) -> (1067.56, 111.04,
481.11); `Slide` (0xb3, posture 6) is pushed at frame 9, when the speed passes g/4 (8 x 7.42 = 59.4, D4:L455797-455801);
at frame 11 the speed is 0, a fall on top and the stance word 1 -> 0; from frame 13 a straight fall from y 110.92 at
(1069.53, 475.63), clear of the column's footprint (z 480.7-494), 91 u to `land36/g3344`.
**What the port does** (traced at 9444ad80aa): the same gain; the body moves +0.22 x, -0.76 z and DOWN 1.1 over 13
ticks, leaves the face at tick 13 still inside the column (z 483.4), falls inside it and lands on g3341 at y 38.47
(180.3 u/s), then slides onto g3344.
**Unread: what lifts and pushes the original's body.** The slide's own displacement on that face is about 0.1 u a frame
along (-0.93, -0.37) and downhill, neither up nor toward +x. Candidates, each with what would show it:
1. The slide search's write from its hit (D4:L455785-455791): `+0xf48` set to the found floor's height less the feet's
   (the move then takes that y), and the ground record `+0x2e4` with `+0xe1` bit 0 set when that is within the frame's
   distance. The port does not take either (§16.2, `move`'s snap places the feet). A hit picked above the feet -- the
   pick's fallback to the lowest candidate when none is under the window, D4:L511658-511660 -- would lift the body.
2. The movement's wall resolve (`r0004:0x0054cf30`, the segments of `0x0054aa30`'s twin) meeting the column's other
   faces from inside; the port's walls are one-sided and a body inside a closed column is behind every face.
3. The near-vertical floor push (r0004 `0x554180`, `STEEP_FLOOR_CONTACT_READING`) applies only before the slide starts
   (`+0x1344` 0), so at most on frame 1.
**What would be built** once one of these is read: for 1, the search's `+0xf48` and ground-record writes taken into the
port's slide (the move's y and the floor record), with their entry paths (a correction mid-slide, a rewind, a respawn
or a knock onto such a face, a bot and a hostage on it) and page and room agreeing tick for tick.
**The capture owed**: the same record, idle, body STANDING, per frame: `+0xf44..+0xf4c` before and after the driver,
`+0x2e4` and `+0xe1` bit 0, the search's hit (the `+0x400..+0x41c` record), the movement tail's resolved displacement,
`+0x1c..+0x24`, `+0x1344`.

## 18. MP8-RESPAWN-326 (LATER 2654, reserved, its text sent to the merge seat 2026-12-16; read, not built, 2026-12-15)

**What the original does** at MP8 side 0's respawn record 326 (1065.85, 102.86, 484.24), as the rig placed a body there
(a set-up write of the feet, not the game's own respawn): the §17 path, and a fall of 91 u that takes 0.673 of each
health (1.0 -> 0.327, the damage curve at 215.64 u/s; the idle case three of three); a hurt body dies of it.
**What the port does**: a respawn there is `Walker.place` at the record lifted a unit (`FUN_002b8100` D:L158793; the
room's `pick`, `respawn` kind, research 353's blocks of count / 24 records per connection, `FUN_002b9a70` /
`FUN_002b9c90`), and the body slides, falls inside the column onto its own face at y 38.47 (180.3 u/s: 0.144 of each
health) and rests on g3344 -- it survives at about 0.856. So at this record the port is the kinder build, not the
reverse: no player is killed by the port where the original would spare him.
**Unread**: whether the original's own respawn places a body at this record as set (its placement write and the frame
after), and whether its chooser ever gives a player record 326 (the block that holds it, by client index).
**What would be built**: nothing of the respawn's own; the port's outcome here follows §17's path once that is built.
**The capture owed**: the original's own respawn at MP8 side 0 record 326 (the chooser driven there, or a client whose
block covers it), its placement write and its first 40 frames, beside the same record placed by hand.
