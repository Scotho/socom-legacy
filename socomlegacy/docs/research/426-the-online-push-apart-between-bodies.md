# 426 -- The push-apart between bodies, online and offline: FUN_0054f7e0 read a second time (LATER 711)

- Date: 2026-11-15. The MOVEMENT lane of the weekend mega sprint (seat "wm-move lane seat (weekend mega sprint)",
  Shadow PC 1), branch `agent/wm-move-711`, base `agent/next` 4d89ef980a; the main controller's brief (2026-11-15T06:45Z),
  task 1, step (a): the second reading LATER 711 owed (research 385 s3 and s8; `cluster-wall-slide-fix.md` s2.3; review
  G3-1 F2).
- Track: simulation. Status: **reading, pending review** (sections 1-5); a fresh review (2026-11-15, PASS WITH FINDINGS, high) re-read every citation, its findings folded the same day; a third seat's independent read (8f's, 2026-11-15, "sound with corrections", medium-high) folded the same day: the offline caller, the enemy fit limited to L10a, the walker's 14 u a candidate with the leg that decides it. This is the second reader's reading of the
  function the collision audit (seat 8a, 2026-11-13) and research 391 s2.10 read first; an independent read by a third
  seat is asked. The measurements in section 6 are the rig's on the original running (**proven within their stated
  spread**, the rig's own scoring: shadow-relay-1, 2026-11-15, `evidence/weekend-mega-2026-11-14/rig/RELAY1-push-apart-legs-answer-2026-11-15.md`;
  the Q22 files on Shadow PC 1 under `evidence/q10-hitreg/q22-push-apart/` and `.../standing/`). How they fit the code is
  **inferred** where section 6 says so. Step (1), the contact slide, is built (section 9).
- Evidence kinds, kept apart: **(D)** source inspection of the r0001 decompilation (`socom2_game.elf.decomp.c`, cited
  `FUN_<addr>` and `D:L<line>`); **(A)** the r0001 image's own instructions (`game/disc/socom2_game.elf`, read with
  capstone 5.0.7; cited by r0001 address `0x5.....`), where the decompilation hides an argument passed on the stack;
  **(W)** r0004's instructions (`game/overlays_r0004/socom2_game_r0004.elf`, cited `r4 0x.....`) against r0001's;
  **(O)** the rig's measurements on r0004 online. No decompiled or disassembled text is pasted.
- The reading was made by the seat and, independently, by a reader sub-agent of the seat; the seat re-read at the
  source every place where they disagreed and every load-bearing site (section 7 lists them).

## 0. Answers

1. **What stops a body against another is `FUN_0054f7e0`**, run once a frame for each moving body, ONLINE AND OFFLINE:
   online from the actor's update (`DAT_0045a0c1` set, D:L416574-416576), offline from the per-frame task
   "body_collide_tick" (`FUN_0054f570`, D:L417278-417314, registered at D:L50926; section 1). (The first draft of this note,
   and research 391 s2.10, said online only: corrected on the third seat's independent read, 2026-11-15.) Two mechanisms, each acting on the updated actor's own displacement
   and never on the other body's position, displacement or velocity (D:L417412-417668; the other's AI controller is
   given a bump stimulus, section 4):
   - **the contact slide** (any controller): inside the two bodies' combined radius, a swept test of the two cylinders
     over this frame's displacement; on a hit moving inward, the inward part of the displacement is removed (and of the
     velocity `+0x1350`). Head-on that stops the body; off-centre it slides round.
   - **the muzzle push** (the local human only, controller vtable `+0x2c`): the body's predicted muzzle point
     (`+0x14b0`, the "firepoint" node) is kept at least the other's radius from the other body's centre, horizontally,
     by adding the shortfall to this frame's displacement.
2. **Radius and height by posture** (`+0x174`): radius 6 standing, 7 crouched, 8 prone; height 19.1, 15, 6. The other
   body's radius is 8 in state 2 **or 8**. Both radii are x1.75 while that body's weapon-raised envelope (`+0x1160`) is
   over 0.05.
3. **Who is pushed:** only the body being updated, by its own console. A stationary body is never displaced by
   another's movement in the rig's legs (proven, S1/L1). In the code its own update early-outs only when it neither moves
   nor has `+0x23c` over 0.001 (an OR, D:L417418-417421; `+0x23c` unread): a still local human with `+0x23c` set would
   run the muzzle push, which acts whether or not the body moves. The mover's console places a remote body from the
   network, not by this function.
4. **There is no team test** on this path.
5. **r0004** keeps r0001's function and adds: a gate in front of r0001's climbing gate ("Step up", type 0x23), a flag
   for a prone body (or types 0x13 / 0x19) that changes who pushes it and how, a cap of 6 on the muzzle push's depth,
   and the `+0x1354` removal at the muzzle site (section 5; research 391 s2.10 read the same, with one word corrected).

## 1. When it runs (D, A)

- Two callers. ONLINE: the actor's update `FUN_0054d9a0`, when `DAT_0045a0c1` (a network game) is set,
  D:L416574-416576, after the frame's displacement `+0xf44` is formed and before the world collision takes it
  (D:L416520-416568, D:L416677-416687). OFFLINE (the byte clear): `FUN_0054f570` (D:L417278-417314), the per-frame task
  registered under the name "body_collide_tick" (D:L50926; the string at 0x3e1fb0 in the image), walks the object list
  and calls it for each SEAL (type byte 2) whose state is not 8, whose `+0xe0` bit 6 is set and whose displacement
  squared is at least `DAT_0064fcd0`; below that it clears bit 6 and writes bit 7 back unchanged (0x54f650-0x54f694; 8f's
  second read corrected an earlier "moves bit 7"). The call passes the body in `$a0`
  (0x54f5c4, 0x54f6a0 in the image; the decompilation's `param_1` there is the task's argument, a slip of the
  decompiler). r0004 keeps both callers (the third seat's read). So the build covers offline play and the test room too.
- **`+0xf44` is a per-frame displacement:** the frame's dt times the velocity `+0x64` (D:L416520, `FUN_00309180`), with
  `+0x1350` x dt added in some states (D:L416527-416530). So the sweep below covers one frame. `+0x1350` is per second.
- It returns at once unless the displacement's square exceeds 0.0002 or `FUN_001b3620(+0x23c)` exceeds 0.001
  (D:L417418-417421), and unless `+0xe1` bit 4 and `+0xe0` bit 6 are both set (0x54f8b8-0x54f8e4).
- The climbing gate (D:L417426-417437): in state 5, posture 5, or with type 0x2e on top it returns 0, unless 0x2e is on
  top and its flag-0x20 test lets it through; then a later inward hit hands the body to `FUN_0057f5b0` (the climb-off's
  reversal) and returns (D:L417610-417613).
- It clears `+0x21c`'s value 2 on entry (0x54f80c).

## 2. The two bodies' cylinders (D, A)

| | own (the updated actor) | other |
|---|---|---|
| radius | 8.0 in state 2, 7.0 in state 1, else 6.0 (0x54f99c-0x54f9cc; D:L417441-417449) | 8.0 in state 2 or 8, 7.0 in state 1, else 6.0 (0x54fbb8-0x54fc2c; D:L417490-417499); its height by state 2 / 1 / else, so a state-8 body takes radius 8 but height 19.1 |
| x1.75 | while `FUN_00286b80(own+0x1160)` > 0.05 (0x54fa18-0x54fa48; D:L417451-417454) | while `FUN_00286b80(other+0x1160)` > 0.05 (D:L417499-417502) |
| height | 6.0 / 15.0 / 19.1 (0x4198cccd) by state 2 / 1 / else (0x54f9d4-0x54fa10; passed on the stack, 0x55000c) | the same table by the other's state (0x550000-0x550058) |

The 1.75 scales the radius only, never the height. The neighbours are the actor's list `+0xd8` / `+0xd4` (0x30-byte
entries; entry word 4 the 3D distance squared between the two `+0x1c` positions, built by distance alone, D:L145874-145958).
Only SEAL objects (type byte 2) with body flag `+0x5c` bit 0 count, and the carrier pair (`+0xeac`) is skipped either way
(0x54fb10-0x54fb64; D:L417475-417480).

**The prone skip.** When the other is in state 2 or 8 and the own body is upright (not posture 8 on top, not state 2, 8
or 10: D:L417466-417470), the function sets `+0x21c`'s value 2 and does nothing else with that body (D:L417485-417489).
A mover whose own word is 8 or 10, or whose anim byte 0x2b is 8, does not skip a prone or state-8 other either; the port
has no such states.

**Candidates.** A body is looked at when its distance squared is under ((rA + rB)^2 + m) x 2.5, where m is the own
muzzle offset's horizontal length squared for the local human, else 0 (D:L417455-417465, D:L417503-417504).

## 3. The muzzle push: the local human only (D, A)

- The controller's vtable `+0x2c` answers 1 for `CSealCtrl` (the local human, vtable 0x6694b0; research 305, 325, 404)
  and 0 for `CRemoteCtrl` (vtable 0x669590; its slot function 0x5e6250) and `CSealCtrlAi` (vtable 0x6693f0; 0x575c30); `+0x30`
  answers 1 for `CSealCtrlAi` only: read in the image's vtables.
- **`+0x14b0` is the muzzle:** `FUN_005df450` (D:L493873-493890) looks up the body's model nodes named "aimpoint" and
  "firepoint" (the strings at 0x6603f0 and 0x660410, read in the image), caching the handles at `+0x14ac` / `+0x14bc`,
  and `FUN_005df930` writes their positions relative to the body, rotated by the body's matrix without translation, into
  `+0x14a0` (aimpoint) and `+0x14b0` (firepoint). It moves with the pose and the weapon each frame.
- For the local human, with the other's radius rB (not rA + rB): the predicted point is the body's position plus the
  muzzle offset plus this frame's displacement, its height replaced by the other's (0x54fd14-0x54fd24); if its
  horizontal distance to the other's centre is under rB (0x54fd58), the shortfall times the horizontal unit vector from
  the other's centre to the body's current position is added to the displacement (D:L417544-417573; 0x54fd64-0x54fe28).
  It is predictive: it acts on this frame's displacement before the move.
- For an AI body (`+0x30` answers 1): against a non-AI body only a bump sound is marked; against another AI body both
  radii are scaled by 0.65 (`DAT_0064fcc0`, read in the image) for the sweep below, after the contact gate is formed with
  the unscaled radii (0x54fe68-0x54fee8). A remote body (neither) takes neither.

## 4. The contact slide: any moving body (D, A)

- Only when the distance squared is under (rA + rB)^2 (D:L417582): a per-axis prefilter along the displacement
  (0x54fef0-0x54fffc), then `FUN_00550330` (D:L417669-417755) with the other's position, rB, its height, the own
  position, and on the stack rA, the own height and the displacement (0x550000-0x550070).
- `FUN_00550330`: the two height slabs must overlap over the frame (a fixed overlap test when the displacement has no
  vertical part, else the entry and exit times clamped to [0, 1]); then the horizontal circle of radius rA + rB swept
  over the displacement; a start already inside clamps the contact time to the slabs' entry time (0 when the slabs already
  overlap; D:L417738-417739). Out: the contact point (the own position
  plus the displacement at that time) and the normal, the horizontal unit vector from the other's centre to that point.
- On a hit whose displacement runs inward (its dot with the normal below 0): the climbing case goes to `FUN_0057f5b0`;
  otherwise the inward part is removed -- the displacement less its component along the normal (0x550074-0x550104; the
  dot by the COP1 multiply, add and multiply-add at 0x5500a0-0x5500ac, `FUN_00309180` scaling the normal, `FUN_00309200` subtracting). The same
  removal on `+0x1350` when its dot is below 0 (0x550108-0x550174).
- Unflagged (r0001 always; r0004 outside its prone flag, section 5), the slide never pushes a body back out once inside:
  it only stops further inward motion, and stops acting when the normal no longer opposes the displacement. Under
  r0004's flag it does push out (section 5.2). The muzzle push (section 3) pushes outward along the line of centres.
- A bump stimulus (`FUN_00558440`, 0.1 = `DAT_0064fcc8`; it writes slots of the record at the AI controller's `+0x324`,
  the other's controller when the other is AI -- what the AI does with it is unread, not a sound as first written) only
  when a push or a hit acted and an AI is involved (D:L417620-417647).

## 5. The weapon-raised envelope `+0x1160`, and r0004

**The envelope (D).** `FUN_00286b80` (D:L130775-130812) reads four floats (attack, sustain, release, remaining) and
returns a 0..1 level smoothed. The actor's are set by `FUN_005dffc0` (D:L494278-494287: attack 0.1 s, sustain 100000,
release 0.5 s, on the actor at `+0xee4..+0xef0`; `FUN_005dfe30(actor, 1)` copies them into the actor's `+0x1160` through
`FUN_00286d90`, D:L494264-494265, re-read by the fresh review) and zeroed by `FUN_005dfff0`; `FUN_005dfe30(actor, 1)` starts the rise and sets
`+0xf74` to 0x11, `(actor, 2)` the fall, 0x12 (D:L494233-494274). The local human starts it from `CSealCtrl`'s frame
method `FUN_00594cf0` on a pad button (the pad read at D:L453543; the rise started at D:L453520 (and D:L453600 / 453613 / 453634), the fall at D:L453488; which button is unread), AI states start it too (D:L422551, 422600,
424431), and a remote copy takes its owner's through the network byte `+0x7e` (D:L162311; the sender's `FUN_005e0010`,
D:L161978, D:L494304-494310). **Inferred: the weapon raised to fire.** It also gates the barrel-against-wall test at 0.5
(D:L414130). It is not a sprint, a bump or a stance change.

**r0004 against r0001 (W)**, r4 0x554730-0x555490 against 0x54f7e0-0x550330:
1. A gate is **added in front of** r0001's climbing gate (which r0004 keeps, r4 0x5548dc-0x554964): when climbing it
   returns 0 unless "Step up" is on top, and it returns 0 with type 0x23 on top (r4 0x554838-0x554884). Research 391
   s2.10 says r0004 "replaces" r0001's gate: it adds one.
2. A flag (r4 0x554888-0x5548cc) when the own state is 2 (prone) or type 0x13 or 0x19 is on top. Under it, a body not in
   state 2 or 8 is skipped (r4 0x554ba8-0x554bb4); the muzzle push survives only against the displacement (`+0xf44`, which r4 0x5547d8 puts in $s3 -- research 391's
   "velocity" is this displacement): when its dot with the push is below 0 the displacement is zeroed and the depth capped
   at 1, then the push added (r4 0x554df8-0x554e64, 0x554f10-0x554f3c); at the contact site the displacement is zeroed and
   the dot floored at -1 before the normal's part is taken off (r4 0x5551f0-0x555250). **So under the flag both sites
   replace the frame's motion with an outward step of up to 1 u along the normal: a push back out**, which the unflagged
   function never makes.
3. Unflagged, the muzzle push's depth is capped at **6** (r4 0x554e68-0x554e88).
4. The muzzle site also removes the push's component from `+0x1354` (r4 0x554ea8-0x554f0c).
5. Fields: `+0x1350` is `+0x1354` in r0004; `+0x14b0`, `+0x1160`, `+0x174`, `+0xf44`, `+0x21c` and the controller slots do
   not move. `FUN_00550330`'s twin (r4 0x555490) and the envelope reader's (r4 0x287f10) are the same instructions;
   0.65 and 0.1 are equal (r4 0x64e440, 0x64e448).
6. **Contact report (W14 B2 2026-11-28; reading; LEADS L91, rank 33, r4 0x554730, +520 bytes).** r0004's local push-out reports contact (and fires the hit event) only when the CAPPED push is positive; r0001 reported it whenever the bodies were inside the radius. **Naming trap:** r0004's climb-blend predicate sits at r4 0x5ad5b0, the same number as an unrelated r0001 function the port cites in `headLook.ts`.

The rig runs r0004: the measurements below are r0004's.

## 6. The rig's legs against the reading (O; fits inferred)

Positions on the mover's console (the mover a local human; the other a remote `CRemoteCtrl` copy). The remote copy is
placed toward the last network position with smoothing, teleported beyond about 31.6 u (`FUN_005e6400`, D:L497363,
D:L497409-497458): no velocity term on the receiver.

| Leg (proven, the rig's spread) | Fits the reading? |
|---|---|
| S1 a standing runner into a stationary standing teammate stops at 10.71-10.86 u; the teammate never moves | The teammate's not moving: **read** (sections 0.3, 3, 4). The 10.8: **inferred, two candidates** -- the contact slide at 12 less one frame's travel past it (the list's distance is the frame's start), or the muzzle push at 6 + a running muzzle reach of about 4.8. The tight spread favours the muzzle push. |
| S2 a walker stops at 14.05-14.26 and holds | **A candidate only:** the form rB + h is in the code (the muzzle push), h the muzzle's reach unread: 6 + a walking reach of about 8.1-8.3, held without overshoot (it is predictive). Alternatives the code allows: the teammate's envelope on (rB x 1.75), or the walker's own. Outside the plain contact radius (12). **The leg that decides it:** the mover walks BACKWARDS into a standing teammate -- a stop near 12 confirms the muzzle push, near 14 refutes it (added to the rig's Q22-T). |
| S11/S12 standing into crouched, crouched into standing: 12.0-13.0 | rB 7 (crouched other) or 6, with the posture's reach: fits either mechanism; no figure is taken. |
| L1 crouched runner 12.9-13.4; L2 crouched walker 18.1-19.2 | Contact 7 + 7 = 14 less a frame's travel; the walker 7 + a crouched-walk muzzle reach of about 11-12 (**inferred**). |
| S3/L3 head-on runners stall, then pass (1.5-2.2 u standing; 2.4-5.1 crouched, stepping to their own right) | **Inferred:** each console stops its own body against the other's lagging copy; the slide does not push out, so once the copies cross centres the inward test stops acting and both run on. After the
crossing the muzzle push may push forward only while d + h < rB (h the muzzle's reach, unread); otherwise nothing acts
(the third seat's read: the earlier "then pushes forward" was unconfirmed). The step to the right is unread. |
| S4 head-on walkers close to 12.1-12.7, then each is driven back 4-5 u to about 18 | **Inferred:** each muzzle push works against the other's lagging copy; a depth of up to 6 (r0004's cap) added in one frame drives the walker back, and the lag carries both further. |
| S5/L5 off-centre 2 or 4 u: blocked, then round | **Read:** both mechanisms act along the line of centres and leave the tangential part. Which side (3 right, 2 left at 4 u standing) follows the offset and the lag: not modelled. |
| L6 crossing walkers, L7 overtaking | Fit the same two mechanisms; no figure is taken. |
| **The enemy legs** (L10a about 23.4-24.0 u; L10b both freeze about 46.5-48 apart; S10a 21.09-21.94; S10b 18.2-18.8 then driven back 7-9 u) | **Not explained by a team rule: there is none.** Both bodies' weapon-raised envelopes on (x1.75 each) gives 7 x 1.75 x 2 = 24.5 crouched, which fits L10a (23.4-24.0, less a frame's travel) -- a candidate for L10a ONLY. It fails the others: standing it gives 21.0 and S10a's 21.09-21.94 lies outside it, where the slide does not act (it acts only inside rA + rB); L10b's freeze at 46.5-48 is beyond this function's reach; and nothing in the code raises an enemy's envelope while a teammate's is lowered. Another mechanism is at work (the third seat's read). Nothing is built to these (`PUSH_APART_ENEMY_PLACEHOLDER`, section 8). |
| Run 1 of S1, S11, S12 and S10a slid round after the block where the other four stopped | Not explained: an offset under the rig's placement spread would do it (section 4's slide), which the record does not separate. The tests pin the four. |

## 7. Sites re-read by the seat itself

D:L416516-416531 (`+0xf44` from `+0x64` by dt); D:L416574-416576; D:L417351-417668 whole; `FUN_00550330` D:L417669-417755
whole; 0x54f980-0x54fa1c and 0x550000-0x550104 in the image (the radii, the heights, the stack arguments, the removal);
the vtables' `+0x2c` / `+0x30` words (0x575c30, 0x575c40, 0x5e6250, 0x5499d0); `FUN_005df450` D:L493873-493890 and the
strings at 0x6603f0 / 0x660410 in the image; `FUN_005dffc0` D:L494278-494287. The rest of sections 5 and 6 is the reader
sub-agent's, checked against the seat's own reading where they overlap.

## 8. Placeholders and readings

| Name | What | Status | What settles it |
|---|---|---|---|
| `PUSH_APART_MUZZLE_REACH_READING` (*note only*) | The muzzle push's reach: `+0x14b0` by pose and weapon. The port has the firepoint only in its weapon line, not by locomotion pose. | note only: the mechanism is built (section 11, 2026-12-14; `contactSlide` takes the offset from its caller), the offset by pose unread -- the caller's nearest is `SEGMENT_FIREPOINT_READING` (each stance's idle first key) | a rig trace of `+0x14b0` and `+0xf44` per frame, standing and crouched, walking and running, on the mover's console |
| `PUSH_APART_ENEMY_PLACEHOLDER` (*note only*) | An enemy stops a runner about 10 u further than a teammate (the rig's L10a/L10b/S10a/S10b): no team rule exists in the code; the envelope x1.75 fits L10a only; S10a and L10b need another mechanism | note only: a placeholder, nothing built | a rig trace of both bodies' `+0x1160..+0x116c` and `+0xf74` on the mover's console in an enemy and a teammate run (Q22-E); which pad button starts the envelope (D:L453520 the rise, D:L453488 the fall); and a read for what holds L10b's pair 46.5-48 apart |
| `PUSH_APART_WALL_SIDE_PLACEHOLDER` (*note only*) | A body against a wall walked into, or walking along it into another: the code has no wall term, so it is the contact slide followed by the world collision, the still body never moved (section 10.3) | note only: a reading of the composition (2026-11-18), pinned by `viewer/test/pushApart.wallSide.test.ts`. MEASURED by the rig's W3 (section 10.4): the original never sinks gradually; the port's creep is a named divergence | step (2), the muzzle push, once its reach is read (Q22-T); W1 / W2 still owed |
| `PUSH_APART_PRONE_PLACEHOLDER` | An UPRIGHT body meeting a prone or state-8 one: skipped, the mover's `+0x21c` set to value 2 (section 2, the prone skip); what reads that value (LATER 711's "floor on prone bodies") is unread, so the port only skips (section 10.2) | placeholder (narrowed 2026-11-18: the prone MOVER's half is built, below) | the reader of `+0x21c`'s value 2; the rig's Q22-WP legs P1/P2 (a walk and a run into a prone teammate) |
| `PUSH_APART_PRONE_STEP_READING` | A PRONE mover (r0004's flag, section 5.2): it skips bodies not in state 2 or 8; against a prone one an inward hit replaces the move by an outward step of min(\|dot\|, 1) along the normal, no tangential part | reading, pending review (built 2026-11-18, section 10.2; r4 0x554888-0x5548cc, 0x554ba8-0x554bb4, 0x5551f0-0x555250 re-read by the bodies seat) | held by `viewer/test/pushApart.prone.test.ts`; the rig's Q22-WP legs P3/P4 |
| `PUSH_APART_RADIUS_READING` | The cylinder's radius by posture: 6 standing, 7 crouched, 8 prone (section 2) | reading, pending review | held by the bytes (r0001 0x54f99c-0x54f9cc, 0x54fbb8-0x54fc2c) and the rig's S1/S11/S12/L1 legs |
| `PUSH_APART_HEIGHT_READING` | The cylinder's height by posture: 19.1, 15, 6 (section 2) | reading, pending review | the bytes (0x54f9d4-0x54fa10) |
| `PUSH_APART_RAISED_PLACEHOLDER` | The x1.75 on a radius while the weapon-raised envelope is on: not applied (the port's bodies carry no envelope) | placeholder | Q22-T and Q22-E's envelope traces; which pad button raises it (D:L453520) |
| `PUSH_APART_AI_PAIR_SCALE_READING` | Two AI bodies: both radii x 0.65 (`DAT_0064fcc0`) for the sweep, the gate unscaled (section 3) | reading, pending review | the bytes (0x54fe68-0x54fee8); a bot pair's head-on stop on the rig |
| `PUSH_APART_REMOTE_STANCE_PLACEHOLDER` | The page's other bodies are taken by their drawn posture, where the original indexes the other's own stance word `+0x174` (r1 0x54fb68, 0x550000): a crouch-run copy gets 6 / 19.1 for 7 / 15 -- a gap in the port's wire | placeholder | the stance word on the wire, or the rig's crouch-run contact leg |
| `PUSH_APART_ORDER_READING` | The order of several bodies in contact: the list's sort order by its comparator, nearest first by 3-D distance squared, the original's neighbour list (`+0xd8`, `FUN_002a0a10` D:L145876-145985, sorted by `FUN_002a12e0`, comparator 0x2a1140; 8f's second read) | reading, pending review | held by `viewer/test/pushApart.order.test.ts` (non-orthogonal normals) |
| `PUSH_APART_ORDER_STALE_PLACEHOLDER` | The original's list is not kept sorted every frame: a full sort only on a rebuild (the object count changed, D:L145893-145899) and only with the 3-object window's argument set (`DAT_003de2e8` 3, D:L145749-145776); otherwise a re-sort only when an entry is nearer than its predecessor by more than 100 in distance squared (`DAT_003de2f0`) and inside `+0xcc` (D:L145935-145983). Two bodies both in contact differ by under 100, so an inversion between them can last until the next rebuild (the fold check, 2026-11-15). The port sorts fresh every call | placeholder | a trace of the list's order against the distances, frame by frame, with two bodies in contact |
| `HOSTAGE_ESCORT_PAIR_SKIP_PLACEHOLDER` | HOSTAGE-SOLID (2026-12-05, the owner's order; replaces the old hostage placeholder, whose ruling ended with the hostage lane's doorway work, closed 2026-11-19): the hostages now collide, both ways, at reading level, pending review -- a seat's walker against the living hostages (`Room.seatBodies`), a hostage's against the living seats and the other living hostages (`ExtractionAuthority`'s hook, an AI pair at 0.65), the page's own body against the living hostages (`pushApartPage.ts`); a dead or faded hostage against nobody; `glideAi`, the follower's grounded move, now takes the slide as `move` does. THE CAPTURE HOSTAGE-SOLID-r0004 (r0004, lone offline rounds on MP52 and MP71, every logic frame, horizontal centre to centre; relayed, not harness-scored; its reading.md) gives, a reading backed by a capture: no living hostage is passed through (waiting, held or following); a LEADER AND HIS OWN FOLLOWER COLLIDE (case 2: running he stops dead at 11.50 u, walking he is deflected round at 11.05-12 u; MP71 s4: his own followers stop him at 11.1-12.0 u); a dead hostage is walked over (closest 1.76 u at 26 u/s). So this constant is FALSE (it was true on 3471ca7811, taken from research 201 s26's guess): the escort link is no skip. STILL UNREAD, why it stays a placeholder: the `+0xeac` pair IS skipped either way (D:L417479-417480) and which pair it links is unread -- not the leader and his follower; and whether a live hostage's node carries the `+0x5c` bit 0 (D:L417479), consistent with the capture, not read. Not capturable in a lone round: another player's follower | placeholder (the `+0xeac` pair); the leader-follower collision a reading backed by a capture; the rest reading, pending review | a read of the writers of `+0xeac`, or a memory trace of it on a leader, his follower and a carried or mounted body; a two-player capture for another's follower |
| `PUSH_APART_HOSTAGE_SHOVE_PLACEHOLDER` | BUILT 2026-12-05 (round 3, the review's F1: a still hostage was a wall that could seal MP71's door), RESHAPED the same day to the capture HOSTAGE-PUSH-r0004 (reading backed by a capture: MP71 Fish Hook, LAN Extraction, two consoles, a WAITING hostage with no order, per LOGIC frame, counter 0x4a7cd0 about 30 a second, no memory writes; relayed, not harness-scored; the player's own step a logic frame 0.871 u walking, 2.175 u running). THE TABLE, by trial (first block / minimum distance / the hostage's shove steps / shove heading less the player's, `atan2(dx, dz)` / her net move / the player past her start): pb1 behind, walk: 11.76 / 11.76 / 1.269 then 0.483, 0.407, 0.346, 0.299, 0.260, 0.231 / +79 / 5.18 u / +27.4 u; pr1 behind, run: 14.37 / 11.66 / none over 0.5 u (she was turning, action 16) / - / 6.14 u / +13.1 u; ps1 side, walk: 14.34 / 11.71 / 10 frames 0.56-0.86 u / +63..+106 / 12.93 u / +18.5 u; pf1 front, walk: 14.22 / 11.77 / 7 frames of 1.074-1.076 u, 7 frames apart / +64..+86 / 14.07 u / +17.7 u; prs1 side, run: 11.99 / 11.99 / 5 frames 0.56-1.03 u / -153, +126, +107, +74, +72 / 5.96 u / +23.6 u; prf1 front, run: 11.42 / 11.41 / 0.596, 0.786 / -164, +64 / 6.12 u / +14.9 u. The walk pushes come in CYCLES 7 frames apart: 1.07 u in one frame, then 0.385, 0.31, 0.25, 0.20, 0.165 (x0.81 a frame from the second), about 2.4 u a cycle; the shove heads mostly +60..+90 deg by `atan2(dx, dz)` off the player's heading (toward +x for travel +z: the player's LEFT; the table's "clockwise" described a map drawn with +x to the right, settled 2026-12-05 from door3's stills -- the original's camera looking +z draws +x on the screen's left, as the page does; pf1's "to his right" was a misread of which body was which, its raw numbers stand) even with her dead ahead: SIDEWAYS, not along the contact normal; the player was never inside 11.4 u, stopped or crept at about 14.2-14.4 u, then slid round her and GOT PAST in every trial. stq1 (STAND): a creep at a quarter stick could not get within about 14 u (13.98 u); once he stood, she finished the last cycle's tail (0.41 -> 0.11 u), turned to face him, made a last move about 112 logic frames after he stopped and stood still for 18 s: NOTHING PUSHES HER WHILE THE PLAYER STANDS. wall1 (CHASE): a 12 s steered chase circled -- she stayed inside about 26 x 28 u and never reached a wall 26 u away; when he stopped she stood 16.1 u from him. Row (b), HOLD IN THE 14 u SOUTH DOORWAY (x 2067.5-2081.5 at z about 719): the held hostage was SNAPPED to the opening's centre line (her x jumped 4.9 u in one frame and never moved again), was NOT shoved sideways, and the player did NOT get through in 9 s (two tries): in the original a held hostage in a doorway BLOCKS it. The snap is NOT built (`HOSTAGE_DOORWAY_SNAP_PLACEHOLDER` below). door3 (the doorway, the pusher re-steering along the wall line; the capture seat's line, numbers its own): held first (she did not move at all for 70 frames of a straight push), then, his travel SIDEWAYS along the jamb line (heading +90), she was shoved at +73..+76 world, -14..-17 off his travel, in cycles 7 frames apart (0.587 then x0.80, 2.33 u a cycle), cleared the opening and he passed in 5.1 s; her x then snapped to a 10 u lattice point -- an along-the-wall shove at the doorway's node: NOT built. door7b (HOLD IN THE OPEN ROOM, over 55 u from any door; no x snap): A HELD HOSTAGE IS SHOVED like a waiting one -- A 0.9 u to her +x side walking +z (heading +2): every cycle's heading -62..-57, about -64 off his travel, toward -x, HIS RIGHT, the side she stood on; about 2.5 u a cycle (0.599, then 0.870 for two frames, 0.313, 0.254, 0.206, 0.167, 0.138), CYCLES 8 FRAMES APART in this trial against 7 in pf1, door1 and door3 (the port keeps 7); 10.67 u in 37 frames; then SHE WALKED BACK to her hold point (action 16, 0.6-0.93 u a frame) and stood 1.42 u from it -- the walk back is NOT built (`HOSTAGE_HOLD_RETURN_PLACEHOLDER` below). THE SIDE RULE, A CANDIDATE, NOT A READING (the capture seat's own arithmetic, approximate, on the four trials' raw numbers): she steps to the side of the pusher's line of travel she already stands on -- the sign of (travel x offset to her) equals that of (travel x her step) in pf1 (0.8 u to one side, about 64 deg off his travel), door1 (8.2 u to his left, +64), door7b (0.9 u to his right, -64) and door3 (the side he slid toward, about 16 deg off, at the node); BUILT as the candidate (2026-12-05, round 5). THE ANGLE is left at 75: prf1 +64, door1 +64 and door7b -64..-59 sit near 64, pb1 +79 and prs1 +72..+74 near 75, pf1 +64..+86 and ps1 +63..+106 straddle both, their single frames not given. THE MECHANISM READ IN OUTLINE (2026-12-05): `FUN_0054f7e0` writes only the mover (`+0xf44`, `+0x1350`; D:L417609-417626), runs only for a moving body (`FUN_0054f570` D:L417294-417308, `DAT_0064fcd0`), so a still body never separates itself; on a contact with an AI on either side (`+0x30`) it hands that AI's controller the other body (`FUN_00558440`, the record at controller `+0x324`, D:L417633-417648, D:L421737-421768); the obstacle tick sends a physical actor contact past its age gate to `FUN_00557190` (`FUN_00556370` D:L420744-420799), an avoidance steer from both bodies' `+0x38` and positions (D:L421006-421408) through the AI's own move -- its constants and command path NOT transcribed; the sideways heading fits an avoidance steer. WHAT IS BUILT (a stand-in, each number by its trial): when an upright seat MOVING into a still, living, visible hostage has an inward part taken off (`OtherBody.shove`, `ExtractionAuthority.seatPushBodies`; a standing seat begins nothing, stq1), a CYCLE begins for HER (one per hostage, not per seat), unless one began under 7 logic frames ago (`periodFrames` 7: pf1, the summary); one step a logic frame -- `first` 1.07 u (pf1), then `second` 0.385 u and x`decay` 0.81 (the summary) -- each `angleDeg` 75 deg off the heading of the seat that began it, OUTWARD ON THE SIDE OF HIS LINE SHE STANDS ON when it begins (+ toward +x for travel +z, his left; - his right; on his line, nearer than `onLine` 0.05 u, + as the named default, not captured; the side kept for the cycle) (the table's +60..+90; pf1, pb1); a step her walker's wall check refuses or slides to under `mirrorBelow` 0.25 of its length (no trial: the port's rule) is tried mirrored (the other side) in the same frame, and both refused she does not move. Each step goes through her own walker (`HostageFollow.shove`: `glideAi`'s hull, her own slide against the other bodies, refused where her floor drops more than a step at the target or at the slide's end); the cycle's tail runs out with no contact (`ExtractionAuthority.shoveTick`, each room tick). The logic frame against the room's tick: `TICK_HZ` 60 (viewer `src/net/protocol.ts:322`) over `GAME_FRAME_DT` 525/15734 s (scene `src/gameFrame.ts:29`), 2.002 ticks a frame. This REPLACES the round-3 stand-in (5.3 u per seat per 2.6 s along the contact normal), which the table contradicts in direction and shape. NOT BUILT: her turn to track a player within about 35 u (action 16, up to 7.6 deg a frame, the feet drifting 0.01-0.9 u a frame); the run trials' first BACKWARD frame (prs1 -153, prf1 -164 deg); pr1's turning instead of a cycle; the spread of the heading (+63..+106) and of the steps (ps1's 0.56-0.86 u frames); pb1's larger first step and x0.85; the original's first block at 14.2-14.4 u (`PUSH_APART_WALK_STOP_PLACEHOLDER`). Differences named: a walking hostage begins no cycle; the page never shoves (its own body is held a view delay, then corrected on). A shove is refused only for a drop over one step, so repeated cycles can walk her down a staircase a step at a time: unknown in the original. Pinned as built (not as the original's rule) by `central/test/hostageShove.test.ts`: a terrorist seat shoving a still hostage, last led by a SEAL, sideways into the zone scores the rescue for the SEAL; three seats move her no more than one cycle (about 2.5 u) in one cycle period; and in a 14 u doorway (the jambs in one plane) a WAITING hostage on the centre line is shoved aside past one jamb's end while the seat, sliding round her, is held by the other jamb out of her contact and does not get through in 10 s (the box's run of 180bf94efc: she at (7.31, 1.96), he at (-2.98, -5.11)) -- the original's held hostage blocked the doorway too, but by standing snapped on its centre line, not by being shoved aside | placeholder, built (reading of the mechanism in outline, pending review; shaped to a relayed capture) | `FUN_00557190` transcribed with its constants and the command it issues; a capture-scored spec on HOSTAGE-PUSH-r0004's numbers; its rows still to come: a player standing inside 12 u, the room's north wall (the mirror at a wall), several players at once, a stair; for the doorway, a WAITING hostage in a doorway and a HOLD hostage in the open room |
| `HOSTAGE_HOLD_RETURN_PLACEHOLDER` (*note only*) | Seen, not built (HOSTAGE-PUSH-r0004 door7b, 2026-12-05; relayed, not harness-scored): a hostage on HOLD in the open room, shoved 10.67 u off her hold point, WALKS BACK to it 21 frames later (action 16, 0.6-0.93 u a frame, her heading swinging 180 -> 90 -> 30 in a loop) and stands 1.42 u from it; the port's held hostage stays where the shove left her | note only: open, nothing built (evidence in hand: door7b) | the HOLD state's return path read (which code walks her back, and its arrival radius) |
| `HOSTAGE_DOORWAY_SNAP_PLACEHOLDER` (*note only*) | Seen, not built (HOSTAGE-PUSH-r0004 row (b), 2026-12-05; relayed, not harness-scored): a hostage on HOLD in MP71's 14 u south doorway is snapped to the opening's centre line (x jumps 4.9 u in one frame, then never moves), is not shoved sideways, and holds the player off (not through in 9 s, two tries). Which code snaps her (a door or portal rule of the HOLD state, or the AI map's cell geometry) is unread; the port's hostage keeps where she was put, and in the port's own doorway case (`central/test/hostageShove.test.ts`) a waiting one is shoved aside and the seat is still held, by the far jamb | note only: open, nothing built | the HOLD state's code path for a doorway cell read; a capture of a WAITING hostage in a doorway; a capture of a HOLD hostage in the open room |
| `HOSTAGE_DOOR_WALK_BLOCK_PLACEHOLDER` (*note only*) | The review's F2 (2026-12-05), not built: a hostage's door walk (`HostageFollow.doorMove`, the door program's `ai::MOVE`) now meets a seat standing within 12 u of the door point as a solid body and waits out its timeout (`DOOR_MOVE_TIMEOUT_READING`) where it once walked through | note only: open, nothing built | a capture of a hostage's door program with a seat standing at the door |
| `PUSH_APART_WALK_STOP_PLACEHOLDER` (*note only*) | A WALKING player is held off FARTHER than a running one: HOSTAGE-SOLID-r0004's walks stop at 14.15, 14.21 and 14.25 u (then creep and slide round, closest 11.55-11.65 u); its runs stop at 10.03 and 10.06 u (11.50 against a follower). HOSTAGE-PUSH-r0004 (2026-12-05) agrees: the first block at 14.22-14.37 u (pf1, ps1, pr1; 11.42-11.99 in prf1, prs1, pb1), the minimum while pressing 11.41-11.99 u, and stq1's quarter-stick creep could not get within about 14 u (13.98 u) in 12 s. THE PORT'S STOP (the reading question of 2026-12-05): the gate is the two standing radii's sum, 6 + 6 = 12 u (`PUSH_APART_RADIUS_READING`, section 2: the seat's stand 6, the hostage's stand 6 at her `HostageAi.stance` 0; the seat is no AI, so no 0.65), and a seat stops inside it by up to one 60 Hz tick of travel (the room's pin 10.71-10.86 u running; about 11.6 u walking); a creep stops at 12 -- about 2 u short of the original's 14, MORE than 1 u: owed, not changed. The port's slide has one contact (the radii's sum, 12 against a standing hostage) for any speed; 14.2 fits no radius sum of section 2 (not 6 + 6, nor x1.75 on one radius, 16.5). Perhaps the muzzle push of section 3 (the local human's firepoint, which reaches further at a walk's pose), not checked | note only: open, nothing built | Q22-T's muzzle reach by pose (`PUSH_APART_MUZZLE_REACH_READING`); a walk-into-hostage capture with `+0x14b0` traced |
| `PUSH_APART_HOSTAGE_OWN_STANCE_PLACEHOLDER` (*note only*) | A MOVING hostage's own radius and height take its walker's stance word, which the port's hostage walker never sets (stand: 6 / 19.1), where its AI's posture may be crouch or prone (`HostageAi.stance`); as a neighbour it is taken at its AI's posture. HOSTAGE-SOLID-r0004 saw only standing hostages (none tied or kneeling on MP52 or MP71) | note only: open, nothing built | the hostage body's `+0x174` traced through a crouch and a prone; a capture with a crouched or prone hostage met |

The note-only names stand until the build reaches them; the built ones are cited where they stand in.

## 9. What the port does, and the build's shape (S)

The port's movers have no push between bodies (research 391 s2.10; `viewer/src/mover.ts` `Walker` pushes out of walls
only; the room's movers the same). The build follows r0004 (the rig's build), in the one `Walker` for the page, the room
and offline play alike (the test room has no network; it gets the slide too): each moving body's
displacement tested against the other bodies' cylinders (sections 2 and 4) and, for a person's seat, the muzzle push
(section 3), on the frame's displacement before the world collision; posture radii and heights as section 2; a
stationary body never displaced. `roomR0004Jump.test.ts` asks only the contact and touching distance; its touching
distance follows the radii (12.5, was 7.5) once the slide stops a runner at 12.
LATER 1018 (the fir) is the general solver's and stays apart.

**Step (1), built on `agent/wm-move-711` (the main controller's order, 2026-11-15): the contact slide.** `viewer/src/pushApart.ts`
`contactSlide` (sections 2 and 4: r0004's prone flag built on 2026-11-18, section 10.2; the bodies taken nearest first; two AI bodies on 0.65 of the radii; the carried velocity clipped), called by `Walker.pushApart` on the displacement in
`move()` and `fall()` before the world collision, for every walker whose `bodies` hook names others: the room's seats
(`Room.seatBodies`, players and bots), the page's own body (the client's bodies at the view tick,
`viewer/src/pushApartPage.ts`), online and offline alike. The muzzle push is step (2), after Q22-T (`Walker.bodyPush` set,
read by nothing). Held by `viewer/test/pushApart.capture.test.ts` (S1, S11, S12, S5a, L1, L7 held; S2, L2 and S3 `it.fails`
under LATER 711), `central/test/roomPushApart.test.ts` (the room's two seats), `viewer/test/pushApart.lag.test.ts` (the page's correction
against a lagging copy: 2.167 u against a body walking at the mover, 0 against a still one), `viewer/test/pushApart.order.test.ts`
(nearest first, non-orthogonal normals) and `viewer/test/pushApartPage.test.ts` (the page's bodies: the living seats and, since HOSTAGE-SOLID, the living hostages). `central/test/roomR0004Jump.test.ts`'s touching distance follows the radii (12.5,
was 7.5).

**HOSTAGE-SOLID (2026-12-05; reading, pending review; section 8's `HOSTAGE_ESCORT_PAIR_SKIP_PLACEHOLDER`).** The hostages
join step (1): `Room.seatBodies` offers the living hostages (AI bodies at their AI's stance), the one following the
seat included; `ExtractionHost.pushBodies` and `ExtractionAuthority`'s per-hostage hook give a hostage's walker
(`HostageFollow`, `Walker.bodyAi` set) the living seats, its leader included, and the other living hostages;
`Walker.glideAi`'s grounded move takes the slide before its hull; the page keeps the living hostages (`bodiesOfStates`).
The leader and his own follower collide since the capture HOSTAGE-SOLID-r0004 (section 8; the escort skip was taken
true on 3471ca7811 and turned false on its evidence). Held by `central/test/roomPushApart.test.ts` (a seat into a
living, a dead, an own and another's hostage), `central/test/hostageSolid.test.ts` (a hostage walker into a hostage, a
dead one, a seat, its leader) and `viewer/test/pushApartPage.test.ts`.

*Against the capture* (2026-12-05, not tuned): the port's player-against-hostage contact is the radii's sum, 6 + 6 = 12
(section 2's reading; the human seat is no AI, so no 0.65), a runner stopping inside it by up to a tick's travel -- the
rig's S1 10.71-10.86 u at 60 Hz; the original moves a 30 Hz frame, 2.17 u at a run. The capture's running stops, 10.03
and 10.06 u (waiting, held) and 11.50 u (a follower), lie within one original frame of 12 (9.83-12): consistent, and
10.03 is about 0.7 u deeper than the port's 60 Hz stop. Its walking closest, 11.05-11.65 u, is within a walk's frame
(0.87 u) of 12 too; its walking FIRST stop at 14.15-14.25 u is not reproduced (`PUSH_APART_WALK_STOP_PLACEHOLDER`).
The shove is carried by a stand-in since round 3 (`PUSH_APART_HOSTAGE_SHOVE_PLACEHOLDER`, section 8), reshaped to
HOSTAGE-PUSH-r0004's sideways 7-frame cycles the same day; held by `central/test/hostageShove.test.ts` on the table's
rows: a front walk (pf1) and run (prf1), the cycle's steps, a 14 u door (the rig's south doorway), a wall across her
shove (the mirror, within the first cycle: a seat pressing on past it, wedged between her and that long slanted wall,
is carried inside the contact by his own wall slide, which runs after the contact slide -- 10.885 u on the box at
d942280874, a wedge of the wall's geometry, not of the shove; uncaptured; held by the case "pressed on past the
slanted wall": no deeper than `WEDGE_FLOOR` and not deepening over the run), a wall behind her, a ledge on her shove side, a dead one, two seats from opposite sides, a seat that
stands (stq1) and a steered chase (wall1). Two followers of one leader came no closer than 7.74 u (s4), beside
the AI pair's 7.8; whether by collision or by the follow spacing the capture cannot separate.

## 10. The successor seat's additions (the bodies seat, 2026-11-18)

Branch `agent/bodies-711` (worktree `wt-bodies-711`): `agent/next` a909613646 with `agent/wm-move-711` d50b2a0b33 merged
(c11d649cc1); the main controller's brief `handoffs/stage2/BRIEF-bodies-later711.md` (2026-11-18T05:46Z), plan approved.
Evidence kinds as above: (D), (W), and **(S)** the port's source read; no rig leg is new here.

### 10.1 Where the slide sits after LATER 1148 (S, by reading)

`Walker.move` calls `pushApart` on the tick's whole move first, before either path: the frame-end ground path
(`groundFrameMove`, LATER 1148) and the sub-step path. `fall` slides the tick's air move before `resolveSegments`. So the
slide runs once a tick, on the move before any wall, as `FUN_0054f7e0` runs before `FUN_00549f30` (section 1).

One difference is named, not fixed. Under 1148 a tick whose frame end would land over no floor is HELD
(`groundHeldX_/Z_`): the body stays, and the next tick's walls take held + own as one move from the body. That tick's
slide sees only its own move, from the body's un-advanced position. The slide's gate is the neighbour list's
(inside rA + rB at the start, D:L417582), so a move from outside the radii can end up to one move inside them, unslid.
For a held frame that move is the frame's move so far: the same unit the original slides (`+0xf44`, one game frame,
section 1). The port's per-tick slide otherwise lets at most a tick's travel inside, a half or a third of the original's frame (the port's frames are 2 or 3 ticks, `groundFrameMove`; the fresh review's finding 2). Neither
is a leak past the original's own depth (a frame's travel; the rig's S1 stop at 10.71-10.86 is 12 less about one
frame's run). No change is made. The port's per-tick application against the original's per-frame one stands as the
reason the capture tests' tolerance is a tick's travel (section 9).

### 10.2 A prone body (W, re-read; built)

The bodies seat re-read r0004's instructions (capstone 5.0.7, `socom2_game_r0004.elf`) at the three sites of s5.2.
They agree with it:
- **The flag.** r4 0x554888-0x5548cc: the own stance word `+0x174` == 2, or `FUN_0057d220(actor, 0x13)` or
  `(actor, 0x19)` non-zero (an action on top), sets a stack byte.
- **The skip.** r4 0x554b58-0x554bb4: `$a0` = the other's `+0x174` is 2 or 8. An upright mover meeting such a body
  takes r0001's prone skip (`+0x21c` bit value 2, r4 0x554b8c-0x554ba4). A flagged mover meeting a body that is not
  2 or 8 goes to the next body. Then, for a prone other, its radius is 8 (0x41000000, r4 0x554bc8).
- **The contact site.** r4 0x5551f0-0x555250: under the flag, -1.0 (0xbf80 high half) is loaded, the displacement's
  three words are stored zero, and the dot `$f12` is replaced by -1 when it is at or below -1. Then `FUN_00326520`
  scales the normal by it and `FUN_003265a0` subtracts that from the (zeroed) displacement. The move becomes
  min(|dot|, 1) along the outward normal, with no tangential and no vertical part. The `+0x1354` removal that follows
  (r4 0x555258 on) does not read the flag.

Built in `viewer/src/pushApart.ts` `contactSlide` (`PUSH_APART_PRONE_STEP_READING` = 1). The port flags the prone stance
only: actions 0x13 and 0x19 are unnamed in the port. The step is per game frame in the original and per 60 Hz tick
in the port. It binds at no crawl speed: `seal_prone_crawl`'s 11 u/s is 0.18 u a tick. A crawl into a still prone
teammate oscillates on the 16 u gate, within a tick's crawl of it. **A dive (the fresh review's finding 1, 2026-11-18):** the port's stance is
prone from a dive's start (viewer `traversal.ts`), and the dive's carry goes through `glide` -> `move` -> `pushApart`, so
the flag holds through the dive. A dive at a run's speed (about 1.08 u a tick) into a prone teammate meets the cap: the
port pushes back up to 1 u a tick (60 u/s) where the original's cap is 1 u per 30 Hz frame (30 u/s); and a diver passes
through a standing teammate (the flag's skip). Before f54fc132b9 a prone mover was not slid at all, so the dive into a
prone body is new with this step. Whether the original's diver holds the flag (`+0x174` 2, or 0x13 / 0x19 on top through
the dive) is unread; settled by the stance word and the actions on top during a dive on the rig, or the dive's state read. An upright body's skip of a prone one stays a skip
(`PUSH_APART_PRONE_PLACEHOLDER`, narrowed: what reads `+0x21c`'s value 2 is unread). Held by
`viewer/test/pushApart.prone.test.ts` (RED ac1d7b9858: 4 red, 4 pins green; green with the change).

### 10.3 A body against a wall (D, S; a reading of a composition)

`FUN_0054f7e0` has no wall term (D:L417351-417668 read whole, section 7). It slides the moving body's displacement and
never writes the other (section 0.3), and the world collision takes the slid displacement after it
(D:L416574-416576, then D:L416677-416687). So a teammate flat against a wall and walked into stops the walker at the
radii less a move and is not pushed into the wall. A walker meeting it at an angle slides round it as far as the
wall lets. A body running along the wall into a teammate stops the same way. The port composes the same way
(10.1). `viewer/test/pushApart.wallSide.test.ts` pins three invariants: no move ends inside the other's cylinder by
more than a move, no body passes the wall, the wall-side body never moves. They are green on arrival, and all three
red with the bodies hook emptied (the seat's mutation check, 2026-11-18). They pin the composition, not a figure of
the original; the rig's Q22-WP legs W1-W3 are asked of the shadow-coordinator (PC 1, 2026-11-18).

**With LATER 1164 (2026-11-18, the trunk merged at 567a1516dd).** The 45-degree case's first form asserted that no move
ends inside the teammate's cylinder by more than a move. With 1164's stick the runner reaches the sandwich and sinks
in: each tick the contact slide leaves a move tangent to the teammate's circle, the walls then take its into-wall part,
and the rest carries the runner along the wall into him (about 0.03 u a tick, growing; 5.83 u at the deepest in the
test's 4 s). That is the read order itself (`FUN_0054f7e0` before the walls), not a leak in the slide, and the reading
does not guarantee the invariant. The test keeps what the reading gives (the teammate never moves, the runner never
passes the wall), and holds the separation as `it.fails` under LATER 711 until the rig's W3 leg (moved up on PC 1, the
main controller's ruling, 2026-11-18). No second slide after the walls is invented.

### 10.4 The rig's W3: the original against a wall-side teammate (O; a capture scored by hand, not proven)

The rig's Q22-WP W3 (PC 1, 2026-11-18; r0004 online, MP2, three consoles; hub `rig/Q22-WP/W3/`, sha256 ad0cb23b): the
teammate C at (1068.5, 100, 604) with his back to a flat wall face (x about 1068-1069); the mover B from (1040.2, 100,
575.7) at yaw -135, 45 degrees into him; a run (W held 3 s) and a walk (held 7 s).
- RUN, 5 trials: contact at 12.9-14.2 u, then a stop at 10.6-11.8 u, then one of three: HOLD (run 4, 11.68 u); SLIDE
  ROUND along the wall and run on (runs 2, 3, 5); WEDGE into the corner by sliding along the wall face, within about
  1 s (run 1, 7.75-7.80 u). No gradual sink in any run.
- WALK, 4 valid (walk 2 void): holds at 14.05-14.3 u (closest 11.4-11.6 u), no sink.
- The teammate moves 0.000 u in every trial. The mover's `+0xf44` is small (x -0.08..0.19, z 0.04..0.23 u a frame);
  its `+0x21c` reads 0 in every row.

**Against the port.** The port sinks steadily into the teammate (5.83 u in the test's 4 s, section 10.3) and never
slides round: a real divergence, shipped NAMED (the main controller's ruling, 2026-11-18). `pushApart.wallSide.test.ts`
holds it as `it.fails` against the original's deepest separation (7.75 u, the wedge). **Inferred, not read:** the
missing piece is step (2), the local human's muzzle push (`FUN_0054f7e0`'s other site, D:L417544-417573, section 3),
which every frame keeps the predicted firepoint at least the teammate's radius from his centre by pushing outward,
so a tangent creep cannot accumulate; the walker's hold near 14 u (here and in S2) points the same way. Its reach by
pose is unread (`PUSH_APART_MUZZLE_REACH_READING`; the rig's Q22-T), so it is not built before the release. The next
patch takes it, with LATER 1194's frame-granular walls checked first (the main controller's ruling), since a per-frame
resolve may change the sandwich itself.

## 11. r0004's gates, the prone actions and the muzzle push, transcribed (R0004-GATES row 3, 2026-12-14)

The r0004 parity ledger's section 6 item 10 (CollidePlayers `r0004:0x00554730`, PARTIAL: the climb gate, the prone action
flags, the non-prone cap of 6 and the muzzle push). Read whole on the r0004 export (`FUN_00554730` D4:L455979-456357)
against r0001's `FUN_0054f7e0` (D:L417351-417668) by the lane's builder, beside sections 3-5 and research 391 s2.10,
which read the same instructions. **Reading, pending review**; evidence kind (D) of the r0004 export, cited `D4:L`.

### 11.1 The function, in r0004's order

1. **The entry.** `+0x21c`'s value 2 cleared (D4:L456047); it returns 0 unless the frame's displacement `+0xf44` has a
   squared length over 0.0002 or the turning word `+0x23c` is over 0.001 (D4:L456049-456052; the port's turning word is
   `PRONE_TURN_WORD_PLACEHOLDER`, 0), and unless `+0xe1` bit 4 and `+0xe0` bit 6 are set (D4:L456053-456054).
2. **The climb gate, new in r0004** (D4:L456055-456058). The climbing predicate `FUN_005ad5b0` (D4:L503515-503533;
   r0001's `FUN_005a78d0` D:L462449-462466, the same six) answers for six action types on top: 0x2a `Climb crate`,
   `Climb medium` (r4 0x409e60), 0x21 `Stand -> Hang`, `Climb over` (r4 0x409e70), `Step up` (r4 0x409e50), 0x2c
   `Stand -> Ladder` -- the six of viewer `net/placeGate.ts` `CANFIRE_CLIMB_CLIPS`. While one is on top the function
   returns 0 unless `Step up` is; and it returns 0 with type 0x23 (`Hang -> Climb`, viewer `traversal.ts` `hangUp`) on
   top. r0001 has neither test: its climbing bodies were pushed.
3. **The flag, new in r0004** (D4:L456059-456064): the stance word `+0x174` 2, or type 0x13 (`Crouch -> Prone`) or 0x19
   (`Stand -> Prone`) on top (the port's walker actions `crouchToProne`, `standToProne`; viewer `mover.ts`
   `TRANSITION_REFUSES`).
4. **r0001's ladder gate, kept** (D4:L456065-456078; r0001 D:L417424-417436): state 5, the top motion's kind 5, or type
   0x2e on top returns 0, unless 0x2e is on top and its flag 0x20 test lets it through; then an inward hit hands the body to
   `FUN_00584ad0` (the climb-off's reversal) and returns (D4:L456282-456285).
5. **The own radius** 8 / 7 / 6 by the stance word, x1.75 under the envelope (D4:L456083-456095); and for the local
   human (the controller's `+0x2c`) the muzzle offset's horizontal length squared `m` from `+0x14b0` / `+0x14b8`
   (D4:L456097-456106).
6. **The upright test** (D4:L456107-456113): the top motion's kind not 8 and the stance word not 2, 8 or 10. It reads the
   stance word only, never the flag's two actions.
7. **Each neighbour** (D4:L456114-456337): a SEAL object with `+0x5c` bit 0, not the `+0xeac` pair (D4:L456117-456123).
   The other prone (stance word 2 or 8) and the mover upright: `+0x21c`'s value 2, nothing else (D4:L456124-456131).
   Otherwise taken only when the mover is unflagged or the other is prone (D4:L456132). **So a flagged mover that is
   upright by its stance word -- one getting up from prone, `crouchToProne` or `standToProne` played back with the stance
   word already crouch or stand -- skips every body**: an upright other by the flag, a prone other by the upright test.
   The other's radius 8 / 7 / 6, x1.75 under its envelope (D4:L456133-456145); taken when its distance squared (the
   list's) is under ((rA + rB)^2 + m) x 2.5 (D4:L456146-456147).
8. **The muzzle push** (the local human only, D4:L456156-456187; an AI mover takes the 0.65 pair scale instead,
   D4:L456162-456185). The predicted point -- the body's position plus the muzzle offset `+0x14b0` plus the displacement
   -- at the other's height (D4:L456187-456193); its distance to the other's centre (D4:L456194-456196). Under rB the
   depth is rB less it (D4:L456197-456198) and the direction the horizontal unit vector from the other's centre to the
   body's position, zero when they share x and z (D4:L456199-456210). **Flagged** (D4:L456212-456224): when that
   direction dotted with the displacement (x, z) is under 0 the displacement is zeroed (all three words) and the depth
   capped at 1; else the depth is 0. **Unflagged** the depth is capped at **6** (D4:L456226-456228; r0001 has no cap,
   D:L417558-417572). With a depth over 0: the carried velocity `+0x1354` loses its part along the direction when that
   part runs inward (D4:L456229-456237; r0001 has no removal at this site), the depth times the direction is added to
   the displacement (D4:L456238-456241), and contact is reported (D4:L456242; r0001 reports it inside rB whatever the
   depth, D:L417573).
9. **The contact slide** (D4:L456252-456308): inside (rA + rB)^2 (the list's distance), the per-axis prefilter
   (D4:L456253-456266), the swept cylinders (`FUN_00555490`, D4:L456276-456277); an inward hit takes the ladder case's
   reversal (step 4), else -- flagged -- the displacement zeroed and the dot floored at -1 (D4:L456286-456293), then the
   normal's part removed (D4:L456294-456297); the carried velocity's inward part removed (D4:L456299-456306); contact
   reported (D4:L456307). The bump stimulus to an AI follows a reported contact (D4:L456313-456331).

### 11.2 Against the port

- **The climb gate.** The port's slide runs inside `Walker.move`, `glide` and `fall` (`Walker.pushApart`); a climb's
  run sets the body's position from its path directly (viewer `traversal.ts`, the climb advance's state write, ~:2482), so
  NO climb slides today -- r0004's answer for five of the six and for `Hang -> Climb`, and r0001's ladder gate. The one
  difference is **`Step up`**, which r0004 slides and the port does not: building it means the step-up's per-tick
  displacement passed through the slide in the climb advance (`traversal.ts`, seat-mover's file in this batch). The gate
  itself is transcribed in `contactSlide` (`PUSH_APART_CLIMB_GATE_READING`), so a caller that passes the action on top
  gets r0004's skips.
- **The flag.** The port flags the prone stance only; `contactSlide` now takes the action on top
  (`PUSH_APART_PRONE_ACTIONS_READING`) and keeps the upright test on the stance alone (step 6), so a body getting up skips
  every body as above. Live since step A (11.2a): `Walker.pushApart` passes the walker's action, or a door's push while
  it moves the body (11.2c).
- **The muzzle push and its caps.** `contactSlide` takes the local human's muzzle offset in world x, z and runs step 8
  before the slide, body by body, with the cap of 6 (`PUSH_APART_MUZZLE_CAP_READING`), the flagged branch (the cap of 1,
  `PUSH_APART_PRONE_STEP_READING`), the carried velocity's removal and the candidates' widened gate. What the offset is
  stays the caller's: the port's nearest is `SEGMENT_FIREPOINT_READING` (`mover.ts`: the M4 at each stance's idle first
  key), not the pose of a walk or a run (`PUSH_APART_MUZZLE_REACH_READING`, note only, below). Live once
  `Walker.pushApart` passes the offset for a person's seat (`Walker.bodyPush`) -- the same one-argument line. The entry's
  floor (step 1, `PUSH_APART_MOVE_FLOOR_READING`) holds in `contactSlide` when the caller passes `OwnBody` (corrected
  2026-12-14 on the row's fresh review, F1: the first build ran the floor before `own` was read and its doc said callers
  were unchanged, which was false). **Since step A (11.2a) every walker passes `OwnBody`, so the floor is LIVE for every
  walked body** -- the room's seats, the page's own body, the bots, the hostages' walkers -- judged on each move at the
  move's own span (11.2b: the original's 0.0002 is against a frame's displacement, D4:L456049-456052, r0001's too,
  D:L417418-417421, so the port scales it by (span / GAME_FRAME_DT)^2, `PUSH_APART_FLOOR_TICK_BRIDGE_READING`): a body
  inside the gate moving under 0.424 u/s keeps its whole move, its carried velocity unclipped and the hostage shove not
  handed off on those moves, as the original's does; at or over it the slide acts. *Was* (to 11.2b): judged on the
  port's tick displacement unscaled, a creep of up to about 0.85 u/s. The turning word's alternative (`+0x23c` over
  0.001) is never met (`PRONE_TURN_WORD_PLACEHOLDER`), so a still body overlapping another is never pushed apart, as the
  original's still body is not. A caller that passes no `OwnBody` (none today) gets no floor (the second guarded
  reader's text fix, 2026-12-14).
- **The floor for every caller -- settled by step A (11.2a).** The floor is r0001's too (D:L417418-417421); step A made it
  live for every walker, the controller's word. What stays named is its bridge to the port's moves (11.2b): a steady
  move gets the frame's own verdict at any span; only a move whose speed changes inside a frame (a start or a stop) can
  differ, the original judging the frame's sum.
- **The wiring step's condition** (the review's F2): when seat-mover passes `OwnBody` (the action and the muzzle offset),
  section 10.4's condition comes with it -- LATER 1194's frame-granular walls checked first, since a per-frame resolve
  may change the wall-side sandwich the muzzle push is expected to cure.
- **The turning word** (the review's F3): the entry's other term, `+0x23c` over 0.001, is taken as never true through
  `./mover`'s `PRONE_TURN_WORD_PLACEHOLDER` (0), whose doc names only its prone uses; this is a further use of that
  placeholder, recorded here (`mover.ts` is not this row's file).
- **Per tick, not per frame** (section 10.1): the port's per-tick displacement is a half or a third of a frame's, so the
  caps (6 and 1) bind per tick where the original's bind per 30 Hz frame. Named, not changed (section 10.1's reason
  stands). The floor is no longer among these: since 11.2b it is scaled to each move's own span, so the slide stops below
  0.424 u/s as the original's does (*was*: about 0.85 u/s on the port's tick).
- **Not built here:** the ladder case's reversal (`FUN_00584ad0`; no climb runs the slide), the contact report's change
  (r0004 reports a muzzle contact only for a positive capped depth; the port's only consumer of a contact is the
  hostage shove stand-in, on the slide's inward removal), the x1.75 (`PUSH_APART_RAISED_PLACEHOLDER`).
- **Settles to proven** (the two-player capture on the online rig): r0004, two consoles, a standing teammate; (a) the
  mover walks and runs straight into him (the stop distance and whether he holds near 14 u walking, the muzzle push);
  (b) the mover walks BACKWARDS into him (a stop near 12 says the muzzle push, as section 6 asked); (c) the mover does a
  `Step up` onto a crate beside him, his body across the step (pushed off or not); (d) the mover goes prone beside him and
  gets up while pressing into him (no contact while the get-up plays, the flag's skip). Log both bodies' positions,
  `+0xf44`, `+0x14b0` and the action on top per frame on the mover's console.

### 11.2a Step A built: the action on top through the walker (2026-12-14, the main controller's word)

`Walker.pushApart` now passes `OwnBody { onTop: the walker's action name }` (viewer `mover.ts`, that one call): the
entry floor, the climb gate and the prone transitions act on every walker -- the room's seats, the page's own body, the
hostages' walkers -- and the muzzle push (step B) is not passed. This settles 11.2's "floor for every caller" question
in the floor's favour for every walker (the controller's step A); its bridge to the port's moves is 11.2b's.
- **The legs.** Named before the build: none of S2, L2, S3 or W3 turns green with step A (S2 and L2 are walking holds at
  rB plus the muzzle reach; S3 is two runners at full stick, where the floor never applies; W3 is the wall-side sink at a
  run) -- all four wait for step B. Measured after: they stay `it.fails`, and S1, S11, S12, S5a, L1 and L7 pass unchanged
  (`pushApart.capture.test.ts`, `pushApart.wallSide.test.ts`).
- **Item (5), the Step up through the slide:** not needed for step A and not built. The port slides no climb, which is
  r0004's answer for the five other climbs and `Hang -> Climb`; `Step up`, which r0004 slides, stays the one named
  difference (`traversal.ts`, the climb advance).
- **Item (3):** the dead, dying and carried terms have no port state (`PUSH_APART_DEAD_CARRIED_READING`).
- **Item (4):** the climb gate list is held equal to `./net/fireCapability`'s `R4_TRAVERSAL_NOFIRE_READING` (less `Step
  up`, with `Hang -> Climb`) by `test/pushApart.stepA.test.ts`, which brought the pistol ladder mount in; not imported, to
  avoid a load cycle through `./mover`.
- **Step B (the muzzle push) is not built here:** it needs the firepoint's reach per pose as a table the room can read,
  being built for the weapon line's wall push (`viewer/src/weaponPoints.ts`, `agent/r4-posetable`); the running reach the
  rig implies is about 4.8 u against the idle table's 8.6 (section 6: S1 against S2).

### 11.2b The review of record of f5954203dc (2026-12-14): the floor at the frame's cadence, the get-up, the climb gate

- **F1, the floor's cadence (fixed).** Step A ran the original's frame floor (0.0002 against a FRAME's displacement,
  D4:L456049-456052; r0001 D:L417418-417421, re-read) on the port's TICK move, so the port stopped sliding below 0.849 u/s
  where the original stops below 0.424 u/s: a prone crawl at stick 0.035 to 0.077 crept up to 2.4 u into a prone teammate
  in 3 s (the reviewer's measurement; the base before step A held it). Now each tick is tested against the floor scaled to
  the tick, x (TICK / GAME_FRAME_DT)^2 (`PUSH_APART_FLOOR_TICK_BRIDGE_READING`): a steady move gets the frame's own verdict
  whether the port groups its ticks two or three to a frame; only a move whose speed changes inside a frame (a start or a
  stop) can differ. Held by `test/pushApart.stepA.test.ts`: a crawl at stick 0.05 is held at contact, one under 0.424 u/s
  creeps, as the original's under-floor move does.
- **G1 of the delta review (2026-12-14, promoted by the main controller to a root fix): the move's own span.** The
  bridge first scaled the floor to a 60 Hz tick, but a hostage's walker moves a whole game frame at a time (match
  `extraction.ts`'s `h.ai.step(GAME_FRAME_DT, ...)`, `hostageFollow.ts`'s `glideAi` and thrown `tick`), so its line fell
  to 0.212 u/s and a 0.3-0.4 u/s step into a body was stopped where the original lets it creep. Now each move carries
  its own duration (`OwnBody.span`, required, no default) and the floor is scaled by (span / GAME_FRAME_DT)^2. The callers
  and their spans: a walker's tick (`Walker.move`, `Walker.fall`, and `Walker.glide`'s dive carry from `traversal.ts`'s
  driver) passes the tick's `dt` (`clocked`, 1/60 s; `TICK` before the first tick); a hostage's walker passes the game
  frame (`Walker.moveSpan`, set by the follower's `step` and `physics` from their `dt`). Held by `pushApart.stepA.test.ts`
  (a frame's 0.3 u/s creeps, 0.5 u/s slides; a tick's 0.6 u/s slides, 0.3 u/s creeps) and `hostageMoveSpan.test.ts`.
- **F2, rising from prone (r0004's reading, now pinned through the walker).** A player getting up from prone plays the
  reversed transition with his stance word already the target, so he is flagged and upright at once and skips EVERY body
  while it plays (D4:L456059-456064, D4:L456107-456132): **a player rising from prone can end inside a teammate** -- the
  reviewer measured 1.2 u of carry to crouch (a standing mate 12.9 u along it ends 11.7 u off, inside 7 + 6) and 3.7 u to
  stand (a mate at 11.9 u ends at 8.2 u). Pinned by `test/pushApart.stepA.test.ts`. Settles to proven: the capture's leg
  (d) above -- on r0004, a SEAL prone with a teammate standing just behind his get-up's carry, rising to crouch and to
  stand; log both positions and the action on top per frame.
- **F3, the climb gate as wired.** `Walker.pushApart` passes the walker's action name, never a traversal clip, so
  `PUSH_APART_CLIMB_GATE_READING` never matches live; no climb slides (a climb's run sets the position directly). That is
  r0004 for the five climbs and `Hang -> Climb`, and a departure for `Step up`, now named
  (`PUSH_APART_STEP_UP_SLIDE_PLACEHOLDER`).

### 11.2c The third reader of 63b5b767d7 (2026-12-16): the door's push on top, the dead mover

Built on `agent/cx-pushapart` (batch B12 of the forward fixes); reading, pending review.
- **C89-1, the action on top under a door's push (fixed).** r0004's flag tests the top's type (`FUN_00554730`
  D4:L456059-456064 through `FUN_0057d220` D4:L478058-478065, the type word `+0x534`), and a door's `Open door` or
  kick is pushed on top of whatever plays (`FUN_00588bc0`, D:L487256-487260; research 92 s2, "The body under the door
  clip"). Step A passed the walker's action alone, so a SEAL rising from prone (the reversed `Stand -> Prone` or
  `Crouch -> Prone` still running under the push, his stance word already the target) who opened or kicked a door was
  flagged and skipped every upright body while the door's clip moved him: through a standing teammate, in the room, on
  the page and for the bots. Now `Walker.step60`'s door-hold branch lends its clip to `Walker.pushApart` for the move it
  supplies (`Walker.pushedMove_`), so the kick takes the teammate; the bare get-up keeps 11.2b's F2. Held by
  `viewer/test/pushApart.c89.test.ts` through the real walker tick (the kick over both reversed transitions, and its
  controls). Settles to proven: the capture's leg (d) with a door in the carry.
- **C89-2, the dead mover (fixed).** `PUSH_APART_DEAD_CARRIED_READING` said no dead mover slides; the room offers a dead
  seat and a dead hostage no body (match `room.ts` `seatBodies`, `extraction.ts` `pushBodiesOf`: the offline caller's
  skip of stance word 8, D:L417295), but both pages lend their own corpse the living bodies (`main.ts`, `matchMount.ts`
  `bodiesSource`) and its walker runs on (`walk.ts` `corpseFrame`), so a knocked corpse flying into a teammate stopped
  against him on the page alone. Now `Walker.pushApart` slides a dead walker (`Walker.dead`) against no body, the page's
  corpse landing where the room's does (`pushApart.c89.test.ts`). The online caller has no stance-8 skip of its own
  (D:L416574-416576); the function's entry asks `+0xe0` bit 6 (D4:L456053-456054), the bit the offline caller tests
  beside the stance, whose value on a dead body is unread: the port takes the offline caller's skip for both, the room's
  reading. Settled by `+0xe0` on a dead body online, or a capture of a corpse knocked into a living teammate.

### 11.3 Readings

| Name | What | Status | What settles it |
|---|---|---|---|
| `PUSH_APART_CLIMB_GATE_READING` | The action clips on top under which the function returns 0: the five climbs other than `Step up` and `Hang -> Climb`: the six rifle clips and the four pistol ones the port maps (viewer `traversal.ts` `PISTOL_CLIMB_CLIPS`) (D4:L456055-456058, D4:L503515-503533) | reading, pending review; built in viewer `pushApart.ts` `contactSlide` 2026-12-14, on the `OwnBody` path every walker takes since step A (11.2a), but never matched as wired: no caller passes a climb's clip (11.2b, F3) (11.1 step 2); the pistol clips taken as the same action types (the original tests the type, the port names the clip by hand) | the capture's leg (c) |
| `PUSH_APART_PRONE_ACTIONS_READING` | The two transitions that set the flag: `crouchToProne` (0x13), `standToProne` (0x19) (D4:L456059-456064) | reading, pending review; built in viewer `pushApart.ts` `contactSlide` 2026-12-14, live since step A (11.2a): the walker's action, or a door's push while it moves the body (11.2c, C89-1) (11.1 steps 3, 6, 7) | the capture's leg (d) |
| `PUSH_APART_MUZZLE_CAP_READING` | The unflagged muzzle push's depth cap, 6 (D4:L456226-456228) | reading, pending review; built in viewer `pushApart.ts` `contactSlide` 2026-12-14; dormant: the `OwnBody` every walker passes since step A carries no muzzle, which waits for step B (11.2a) (11.1 step 8) | the capture's legs (a), (b) |
| `PUSH_APART_FLOOR_TICK_BRIDGE_READING` | The move floor tested on each move at the move's own duration: the frame's 0.0002 scaled by (span / GAME_FRAME_DT)^2 -- a walker's tick (1/60 s: about 0.0000499) or a hostage's game frame (0.0002 itself): the frame's verdict for a steady move, a body sliding above 0.424 u/s as in the original (D4:L456049-456052) | reading, pending review (11.2b: F1 of the review of record, G1 of its delta review) | the capture's leg (d) and a slow prone crawl into a prone teammate on r0004 |
| `PUSH_APART_STEP_UP_SLIDE_PLACEHOLDER` | `'not slid'`: r0004 slides a body during `Step up` (D4:L456055-456058); the port's climb run never reaches the slide | placeholder (11.2b, F3) | the climb advance routing the step through the slide (`traversal.ts`), with the capture's leg (c) |
| `PUSH_APART_DEAD_CARRIED_READING` | The original's upright and other-prone tests also read a play pushed at posture 8 and stance words 8 (dead or dying) and 10 (carried) (D4:L456107-456113, D4:L456124-456128; research 368 s0, research 217 line 2636): the port's dead mover (`Walker.dead`) slides against no body (`Walker.pushApart`, 11.2c, C89-2), no carried mover exists, and no dead body is offered | reading, pending review; step A (11.2a), C89-2 (11.2c) | a dump of `+0x174` and the top play's `+0x2b` on a dying and a carried body; for the online path, `+0xe0` bit 6 on a dead body (11.2c) |
| `PUSH_APART_MOVE_FLOOR_READING` | The entry's floor on the displacement's squared length, 0.0002 (D4:L456049-456052; r0001's too, D:L417418-417421) | reading, pending review; built in viewer `pushApart.ts` `contactSlide` 2026-12-14 on the `OwnBody` path (the review's F1); LIVE for every walked body since step A (11.2a: `Walker.pushApart` always passes `OwnBody`), scaled to each move's own span (`PUSH_APART_FLOOR_TICK_BRIDGE_READING`, 11.2b: the slide stops below 0.424 u/s, as the original's); the turning word's alternative never met (`PRONE_TURN_WORD_PLACEHOLDER`) (11.1 step 1) | the bytes |

## 12. A jump beside a running teammate: who slides whom (LATER 2488; seat-bodies, 2026-12-18)

Written on the main controller's R3229 (2026-12-18T19:26:47Z) from two readings of the seat's: **reading A** (a reader
sub-agent, source only) and **reading B** (a fresh reader who did not write A, every claim re-read at the source: "read
with corrections"); their records are in the mail folder's `pilot/reads/L2488-SLIDE-READING-A-2026-12-18.md` and
`...-B-REVIEW-2026-12-18.md` (outside the repository). Evidence kinds as above: **(D)** r0001's decompilation, **(D4)**
r0004's (cited `D4:L`), **(S)** the port's source at `agent/next` 1cf9528fc7. No decompiled text is pasted. Status:
**reading** where A and B agree. B's own additions -- 12.1's offline floor and bit-6 writer, 12.2's r0004 prone flag
(0x13 / 0x19), 12.3's bump call, the snap of a copy more than 5 off its height, and the copy-side slide's sites -- were
re-read at the source by the fresh reviewer of this section (2026-12-18, PASS WITH FINDINGS), so they too are
**reading**; that the copy's `+0x24` slot is its next-position step is **inferred** from the call's shape (12.3), and
whether the copy-side slide moves a drawn copy is unsettled. Nothing here is measured: the question is
LATER 2488's (the page's jump parted from the room's after a contact slide with a teammate the page draws late).

### 12.1 It runs in the air (D, D4)

The actor update `FUN_0054d9a0` calls `FUN_0054f7e0` behind the online byte alone (D:L416574-416576), after the frame's
step is built. In a jump (types 8 and 9, D:L416501-416505), a knock-down fall (`FUN_00588030`), a dive or types 10 and 11
(`FUN_00587f10`), that step is the carried velocity `+0x1350`/`+0x1358` times the frame (D:L416524-416530). No gate in the
caller or the function tests a jump or a fall: the in-function gates are the move floor, `+0xe1` bit 4 with `+0xe0` bit 6,
and the ladder gate (D:L417418-417437; r0004 adds the climb predicate and type 0x23, D4:L456049-456066). The local
human's bit 6 is set every frame by `CSealCtrl::PreTick` (`FUN_00594cf0`, D:L453081) unless the body is on a ladder or a
climb (`FUN_0054f6e0`) or `+0xeb8` is set -- never a jump test (B's; pending review). The only airborne term is the two
bodies' height ranges overlapping over the frame (D:L417692-417719). The offline caller `FUN_0054f570` skips stance word
8, a clear bit 6, and a move under the floor, clearing bit 6 there (D:L417295-417306).

### 12.2 It clips the step and the carried velocity alike (D, D4)

On an inward contact the step `+0xf44` loses its component along the contact normal (D:L417608-417618), and the carried
velocity `+0x1350` loses its own (D:L417619-417626): the inward part is removed -- r0004 shows the factor is the dot
product (D4:L456279, D4:L456294) -- not zeroed, reflected or scaled. The normal's vertical part is zeroed (D:L417745), so
the vertical speed is untouched. The carry's per-frame decay is skipped in a jump or a fall (D:L416531), so a mid-air
clip lasts the rest of the flight. r0004 is the same (D4:L456278-456306), but for its prone flag (stance 2, or the
action types 0x13 and 0x19, D4:L456058-456062), whose step is replaced by an outward step of at most 1 (section 11).

### 12.3 Each console slides its own body against the copies it draws; nothing is sent (D, D4)

Neither function tests for a host. The slide writes the updated body only (D:L417572, D:L417617, D:L417625), and reads
the other body's place from its scene node (`FUN_0029ed20`, D:L417505-417509). A remote copy's node is written by
`FUN_005e6400` (r0004 `FUN_005edbd0`, D4:L539650-539706): eased toward the last network place with no velocity term,
teleported past sqrt(1000) (D:L497418-497460), snapped to the network place 0.25 up when more than 5 off its height
(D:L497423-497448), and in a copy's jump (types 8 and 9) its height taken straight from the network while its horizontal
place stays eased (`FUN_00587f50`, D:L497454-497457). The slide's other call, `FUN_00558440` with the other body
(D:L417636-417647), records a bump in a controller's slot and moves nothing (D:L421725). So the jumper's console slides
the jumper against the copies it draws, lagging as they are, and that slide is the jumper's path: nothing of it is sent,
and the other consoles place the jumper from what its console sends.

**The copies slide too (B's; a reading, its slot inferred).** This corrects section 0's answer 3, whose last sentence
says the mover's console places a remote body from the network and not by this function: the copy's place is the
network's eased (`FUN_005e6400`), and the slide below runs on it as well. The post-tick pass `FUN_0029f1a0` calls each entity's
next-position slot (vtable `+0x24`, then `+0x10`) on every entity of the global list (D:L145064-145071; `+0x24` named by
the call's shape and by r0004's CEntity version `FUN_002a3a60`, D4:L154877; the port names this pass at `mover.ts`
~:8714). `FUN_0054d9a0` has no exit for a remote copy, and both in-function gates pass for a live one (`+0xe1` bit 4 set at
build, D:L145030, cleared at death, D:L144775; `+0xe0` bit 6 set every frame by `CRemoteCtrl::PreTick`, D:L497403). So each
console also slides its copies against the bodies it draws, its own included. Whether that visibly moves a drawn copy
(the copy's step, and whether it survives the next frame's ease) is unsettled; the rig's S1 leg (section 6), where a
copy never moved, fits it being invisible.

### 12.4 The port's two divergences (S)

1. **The room slides the jumper a second time, and its slide decides.** The page slides its predicted body against its
   interpolated copies (`pushApartPage.ts` ~:13-36, `bodiesOfStates`); the room slides each seat against the other seats'
   simulated places (match `room.ts` ~:5576-5589, `seatBodies`) and is authoritative. The original has the first kind
   only, and it is final (12.3). LATER 2488's split -- the page altered by a copy 20 to 27 u off at the take-off, the room
   cutting the jump against the true place -- has no counterpart in the original: there, the jumper's own slide is the answer.
2. **The port never slides the copies it draws.** `contactSlide` is called only from the `Walker` (`mover.ts` ~:7983);
   the original's copy-side slide (12.3, pending review) has no port counterpart. Named, not built: whether it is visible
   is unsettled.

Points 1 and 2 of 12.1-12.2 match the port: `Walker.airTick` slides the air move before the walls (`mover.ts` ~:8695,
segment path only); `contactSlide` removes the inward part of the step and of the carried velocity (`pushApart.ts`
~:352-363; `mover.ts` ~:7978-7984), and the air velocity is reset from the clipped carry (`mover.ts` ~:8725). The port's
per-tick slide against the original's per-frame one is section 10.1's.

### 12.5 What settles the rest

A two-console r0004 capture of a jump beside a running teammate, recording each frame on the jumper's console its
`+0x1c`, `+0xf44` and `+0x1350`, and on the teammate's console its copy of the jumper's node and that copy's `+0xf44` and
`+0x1c` while it is pressed against the observer: it settles the mid-air clip of the carry as measured, that the observer
shows the jumper's own path, and whether the copy-side slide moves a drawn copy. A memory trace of `+0xe0` on the local
human through a jump settles the bit-6 writer as run. No constant is named here: nothing in this section is built.
