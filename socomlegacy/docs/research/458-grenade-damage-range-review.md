# 458 -- GRENADE-DAMAGE-RANGE-REVIEW: the hand grenade's damage, radius, occlusion, body contact and range (LATER 1619)

Draft of 2026-11-27, seat-kill (PC 5), on `agent/next` 01822b49e2. Simulation track; the findings page LATER 1619 asks
for before any fix. The report it answers: Discord #bug-reports item 9 (West, 2026-11-26T22:16Z) -- "nades kill people
from galaxies away, yet also land on peoples head and do nothing". The owner asked for ONE larger review.

Evidence kinds, kept apart: **source inspection** of the port; **reading** of the original (r0001 decompilation, cited
`FUN_<addr>` / `D:L<line>`; `.data` words from `game/disc/socom2_game.elf`); **memory reads of r0004 running** filed
elsewhere (research 400 s10, unscored); captures named by their record. Nothing here was measured anew by this page.
Every original-side line that this page itself reads is **reading, pending review** until a reviewer who did not write
it re-reads it at the source. Two read-only helper reads (throw range; body contact) were spot-checked by the author at
the cited lines (`FUN_003c9b70` D:L319972-320042, `FUN_003cb1a0` D:L320735).

## 1. Summary

| # | item | port | original | verdict | level |
|---|---|---|---|---|---|
| 1 | damage falloff | full to r/2, linear to 0 at r (`net/damage.ts` `fragmentDamage`) | the same (`FUN_003c7600` D:L318719-318736) | SAME | reading; r0004 ladder to 75 u agrees (research 400 s10) |
| 2 | radius | M67 150 u, HE 100 u (`scene/src/projectile.ts` :150, :164) | `Explosion_Radius` x `CWorld::m_scale` 10 (research 85 s1; `MetersPerUnit` 0.1 on all 34 maps, research 188 U9) | SAME | reading (disc), reading scale (was: "proven scale") |
| 3 | damage scale | x14 (`DAMAGE_SCALE`) | `FUN_003c5950` at the end of GetDamage (D:L318763-318767) | SAME | reading |
| 4 | fragment count | `fragmentCount` (8 within 30 u; the draw; x 900/d^2 past 30) | `FUN_005a18b0` D:L459396-459474 | SAME | reading; r0004 ladder 30-75 u agrees (research 400 s10, night two) |
| 5 | reach factor, ring, knock | `resolveBlast`, `blastKnock` | `FUN_005a0e70` D:L459207-459281, `FUN_0057e770` | SAME | reading |
| 6 | part table | head 30 %, body 30 %, limbs 10 % | `DAT_006508e0` / `DAT_006508d0` (D:L459240-459252) | SAME | reading (.data) |
| 7 | occlusion: line 2 (to the head) | `blastExposed`, hull only; bodies are not cover | `FUN_005a0e70` D:L459119-459181: own body skipped, a PERSON hit is not cover | SAME | reading |
| 8 | occlusion: line 1 (the walk) | `blastLine1`, hull only | `FUN_003c80e0` D:L319096-319143: whether another body is in its query (x 0.97) is unread | UNSURE, small | -- |
| 9 | the 1.0 lift of the blast point | `blastPoint` | D:L319266; r0004 memory read (research 400 s10) | SAME | reading + r0004 read |
| 10 | **a grenade meeting a body in flight** | **passes through: the hand grenade flies the hull alone** (room `flyFrame` casts bodies only for `record.impact`, `match/src/room.ts` ~:10577 and `bodyCast`'s own note; the page's flight `viewer/src/grenadeCore.ts` ~:2572 `gridCast`) | **bounces off it**: `HandleIntersections` `FUN_003c9b70` takes a hit on an owned node unless the owner chain holds the projectile's `+0x24` (the thrower, set by `SetProjectile` `FUN_003cb1a0` D:L320735) (D:L319996-320004); PERSON's PENETRATION 0.97 != 1 so it is kept (D:L320028-320030); category `'y'` goes to `HandleBounce` `FUN_003c8f50` (D:L320031-320042): reflected, PERSON's ELASTICITY_COEFF, never at rest on a body (the 5 u/s branch, D:L319669-319679) | **SAME since 043e8ab9ef** (FIX (A), LATER 1619: page and room both bounce off a body; was: **DIFFERENT**, the port's hand grenade passing through bodies) | reading, pending review; PC 3's GRENADE-RANGE-r0004 logs the contact |
| 11 | contact damage of a hand grenade on a body | none (no body cast) | none (the SEAL's `+0x94` handler drops a thrown grenade's contact, research 179 s8.8) | SAME | reading (179) |
| 12 | one blast at a time per body | each blast resolved on each body | `FUN_005ac070` queues only when `+0x1050 == -1` (D:L464837): a second blast while the first's ray is pending is not queued for that body | DIFFERENT, minor (two blasts in one frame on one body) | reading |
| 13 | throw power, rise / fall / release | 3/s, 1.5/s, 0.15 (`projectile.ts` :534-536) | `DAT_006505e0` 3.0, `DAT_006505d8` 1.5, `DAT_00650668` 0.15 (`FUN_00594cf0` D:L453508-453516) | SAME | reading |
| 14 | max range | 600 u standing, 300 u otherwise; `ComputeMaxVel` (98, cos 45); +10..12 deg; aim 0..55 deg; 5 %..100 % of max | `FUN_005c1970` D:L477069-477124, `FUN_005976e0` D:L454322, `FUN_005976a0` D:L454313, `.data` 0x6505a8-0x6505c8, 0x65e630/8 | SAME (max ~596 u standing, ~298 crouched / prone, flat ground) | reading |
| 15 | **power's first frames** | **power rises from the first held frame** (`heldPower(0.1)` = 0.271; `scene/test/projectile.test.ts` :490/:496 still `it.fails`) | **the first two held frames add nothing** (`1 - 0.9^(N-2)` per frame); a 75 ms tap aborts | **DIFFERENT** (LATER 1302) | measured on r0004 captures, unscored (KILL-FEETFRAG, PADR1-PC2, IQ-160 3A); one of the two frames read (r0001 D:L453564, D:L453637, D:L453478; r0004 `FUN_0059a6e0` alike: the chase arm D4:L494421-494423, the edge 0 -> 2 D4:L494507, bit 0x40 D4:L494580 (atlas-waves, reading, pending review)), the second not; the second frame read since in r0004 (`CPad::UpdateButton` `FUN_002f7020` D4:L199683-199699, atlas-waves READ 17d, reading, pending review). LATER 1302 merged into `agent/next` 68f2fb218a; LATER 1625 runs the hold clock from the press in the air, a climb and a NoFire top too, measured on an unscored capture, L1625-AIRFIRE-r0004 (a9895c77: pressed mid-jump, 0.1001, 0.1902, 0.2712, 0.3442 from the first ground frame, no dead frame on the landing) |
| 16 | the room's launch slack | accepts a launch within 10 % over max (`THROW_SLACK_READING`) | no such check (a browser adaptation, anti-forgery) | n/a: an honest page never uses it | -- |
| 17 | first-person throw's re-pitch reaching the body | the look gate's law, ~1-5 ticks (`FP_REPITCH_ROOM_LAG_DEPARTURE_PLACEHOLDER`, retired by D23) | at once on the switch's pass (`FUN_0029a3f0` D:L142317-142320) | DIFFERENT, named (LATER 1582; the owner's D23 "yes on the first person throw") | reading + r0004 captures (LATER 1582) |
| 18 | FP-REPITCH's other parts (LATER 1583) | entries into third person other than 3 -> 2; the +0x1458 overrides; mode 1 | read first (LATER 1583) | OPEN, read-first; not built here | -- |

## 2. What the report's two halves come to

**"Kill from galaxies away."** The blast's numbers are the original's (rows 1-9): every fragment does 140 out to 75 u
(any one kills a SEAL there -- the r0004 ladder: 30 u killed 3 of 3, 75 u a head fragment killed), 70 at 112.5 u, 0 at
150 u, with the count thinning as 900 / d^2 past 30 u. A kill at 100-140 u is the original's too, rarely: at 140 u the
count gives one fragment about one throw in five and a head part (30 %) takes 18.7 against the head's 8. Nothing in
the blast reaches farther than the original. What **does** reach farther is the throw at short and medium holds
(row 15): the port's power starts two frames early, so a 0.25 s level throw lands ~116 u where r0004's lands ~80 u, and a
0.25 s throw at 30 deg ~465 u against ~241 u (the throw-range read's arithmetic over flat ground; not measured). The
full-power range is the original's (row 14). The tail of the damage curve on r0004, measured (captures of the original
running, unscored): GRENADE-RANGE-r0004 (hub 932b9b73) killed to 44.9 u but found nothing at 51.7-101.8 u -- its victim
was the thrower TELEPORTED into place; GRENADE-RANGE-C-r0004 (PC 2, record 6035cdf7, MP6 slot 32, the victim RUN into
place) killed at every distance from 50 to 111 u, standing and crouched (crouched 78.5 u and 122.3 u took 0.1546 and
lived), so the empty band was the teleport's artefact. Its part health: at 50-60 u every part to 0 (body fragments and
the head); at 77-110 u the head alone (8 -> 0) -- one fragment to the head kills, as the count rule's thinned tail and
the 30 % head share above say. Repeats of one release are deterministic on the console (the same inputs, within 0.1 u,
the same outcome), so the fragment draw shows across distances, not between repeats. The port's tail is the same rule
(rows 1-6); no difference found.

**"Land on people's heads and do nothing."** In the port a grenade that meets a body passes through it and lands at the
feet (row 10); the original bounces it off the body at PERSON's elasticity and it goes off where it then lies. Contact
itself does nothing in both (row 11). So "on the head and nothing" is not a damage rule; the port's grenade simply is
not where the original's would be. Whether this explains the player's sight of a grenade on a head that hurt no one is
not shown: a grenade that falls to a body's feet still goes off at full damage there. Lag (the victim's copy drawn
`INTERP_DELAY_MS` behind the room) is the other candidate and is not this page's measurement.

## 3. The fixes this page owes (one per real difference, each RED first)

1. **LATER 1302, the power's first two frames** (row 15) -- **BUILT 2026-11-27 on `agent/kill-nade-review` (reading, pending review): `THROW_POWER_DEAD_FRAMES_READING` = 2, `stepHeldThrowPower`; the page's hold counts them from a fresh press, a re-armed wind-up (GRENADE-RETHROW) starts past them (its own read two frames already hold them); the r0004 capture cells that were `it.fails` (IQ-084 MAIN at both latches, IQ-152 capture 1 B +x, A -x, MAIN +x: six cells) or right for the wrong reason (IQ-152 B -x, A +x, now asked the toss class) pass, and PADR1-PC2's 45-frame hold gives the capture's launch pitch from the port's own hold.** Was: the two frames added to `stepThrowPower` / `heldPower` and the
   page's hold (`grenadeCore.ts` ~:1733-1739); RED: `projectile.test.ts` :490 / :496 `it.fails` turned to `it`;
   cited to the captures (measured), the code site named as unread.
2. **GRENADE-BODY-BOUNCE** (row 10): the hand grenade's flight casts the living bodies (the thrower's own skipped) as
   PERSON, bounced by `HandleBounce`, never resting on one, no contact damage -- in the room (`flyFrame` / `bodyCast`)
   and in the page's own flight (`grenadeCore.ts`), or the page's copy differs from the room's. Needs the controller's
   OK (a grenade hunk in `room.ts`). RED: a room test of a grenade dropped onto a standing body that today lands at its
   feet.
   **Page side BUILT 2026-11-27 on `agent/kill-nade-review` (reading, pending review):** `hitVolumes.ts` `rayBodyFace`
   (the nearest record and the world normal of the box face it enters: the struck face, not the ray reversed -- capture
   GRENADE-RANGE-r0004's first contact is no mirror of -dir); `grenadeCore.ts` `GrenadeSource.bodies` and the flight's
   `bodyCast` (a hand grenade only, class 'y' -- since the room review's F1 fold not a launched bouncing smoke round, whose body contact is unread; not a placed charge, not an impact round; the thrower's body passed over -- the
   page's own for its own throw, the `grenade` event's thrower id for another's); `RemotePlayers.grenadeBodies` (the
   bodies as `aimDistance` casts them) and the own SEAL's `Play.drawnBody`, wired in `matchThrow.ts` (and one line each in
   `main.ts` / `matchMount.ts`, the controller's OK owed: hot files). RED `test/grenadeBodyBounce.test.ts` (7 of its first 9 red; 12 since the review folds: a joiner's copy, the own-id skip, the page's own throw),
   `test/remoteGrenadeBodies.test.ts` (2 of 2). r0004: HandleBounce `FUN_003eb0e0` D4:L345466-345479; OnWeaponHit
   `FUN_005b2360` D4:L506112-506115 (no contact damage); the DiIntersect ctor D4:L201043, the character bit
   D4:L195737-195738 (atlas-waves READ 17b, reading, pending review). **Room side built** (the controller's GO, 2026-11-27 16:55Z, with the `main.ts` / `matchMount.ts` lines): `flyFrame`
   casts bodies for a hand grenade too (`handThrown`: class 'y', `handGrenade(id)`, ids 121-140 -- the page's `weaponCategory` 0x79; the review's F1 fold), `bodyCast` takes
   `rayBodyFace`'s entered-face normal for it, and its contact skips `directHit` / `hostageDirectHit` (the M67's
   `ImpactDamage` 0.2 is over 0, so `directHit` would have dealt it). RED `packages/match/test/roomGrenadeBodyBounce.test.ts`
   (1 of 3 red; its no-damage guard mutation-checked red with `directHit` let through). The normal per contact is
   GRENADE-CONTACT-NORMAL(-B)-r0004 (s4). The page and the room merge together.
3. **D23 / LATER 1582, the switch's wire field** (row 17): **BUILT 2026-11-27** on agent/kill-d23 (the controller's BUILD
   GO 16:55Z; its merge HELD until the controller says the owner has seen it; RED `viewer/test/fpRepitchWire.test.ts`).
   As first built, the gate's switch test was the crossing between third person (0) and any view from the head (1-12),
   the page's own re-pitch crossing (`walk.ts` `setScoped`); the controller's ruling on review F3 (below) made it 1-2
   only, and his ruling on review 2 (1) widened it back to 1-12 (still bounded): a wrap from a scope, the binoculars or
   the night vision straight to third (the mouse cycle, `zoom.ts` `cycle`, on a kbm page) is an entry to third, which
   the original re-pitches on (r0001 `FUN_00299ed0`, the dispatcher's case 2, D:L141991-141998; r0004 twin `FUN_0029b460` D4:L150013-150084, the dispatcher's case 2 D4:L149879-149880 -- the atlas's label row, an unchanged twin, not re-read on PC 5; `FUN_0029a3f0` is the other way, third -> head). The
   switch's first command carries the word and the whole re-pitch at any frame length (review F1: first built on the
   frame's last tick, which missed it at real timings). **For the controller (review F3):** a crafted client toggling the
   view 0 / 1 with the bit on every command lays any pitch within the stance's limits each tick (the yaw stays on the law);
   each toggle is a real switch in the original too, where the game computes the pitch -- here the client names it.
   **The controller's ruling (b), 2026-11-27: bounded.** A re-pitch is laid as given only on a real change, third person
   (0) to or from a view from the head (1-12; first ruled 1-2, widened by ruling (1) on review 2), and at most once in `REPITCH_MIN_TICKS_ADAPTATION` ticks
   (`viewer/src/net/lookGate.ts`; an adaptation, the port's own). First set at 2 (one 30 Hz game frame, the original's
   fastest read of a press, `CGame::Tick` `FUN_001E7040`); the controller's ruling (i) the same day: **6 ticks (100 ms)** --
   thirty snaps a second is still an aim bot. An honest switch inside the bound is not refused: its re-pitch reaches the
   body through the law over ~1-5 ticks, no command dropped (a gate test: every command steps toward its pitch and the body converges once the view holds --
   the gate alone, on given pitches; the page's own second re-pitch inside the bound reads the body before it has caught
   up, so two switches within 100 ms can leave the camera's pitch some degrees off -- review 2's finding 2: ~6 degrees at
   2-tick gaps, none at 6 or more, page = room; ACCEPTED for v0.4.33 by the controller's ruling (2), the page's
   camera-pitch basis filed under LATER 1632). The size check
   (the re-pitch against the switch's camera change) is LATER 1632, after v0.4.33. The design as named -- an additive field: the WIRE-16 view byte carries 0-12 in its low bits; one high bit set on the
   command whose pitch is the view switch's re-pitch; the room's look gate lays that one command's pitch as given
   (`LookGate.allowSnap`'s path) only when the command's view state changes between third (0) and first (1-2) [as designed; as built 0 <-> 1-12, above], bounded
   by the stance's pitch limits; an older room reads the whole byte, so a marked command reads as view 0 there for its one tick (its
   watchers see that player flicker to third person for the tick; checked in `codec.ts` at `REPITCH_BIT`, so the page and
   its room ship together), and an older page never sets it.
4. Row 12 (one blast at a time per body) is filed as a minor difference, not fixed in v0.4.33 unless the controller asks.

## 4. Placeholders and readings

- `REPITCH_TOLERANCE_DEG_ADAPTATION` (`viewer/src/net/shotCone.ts`; LATER 1632, the COMPUTED bound; an ADAPTATION, the
  room's own anti-cheat check, no original) = 2 deg, with `REPITCH_EYE_SLACK_ADAPTATION` = 0.5 u (its angle at the point
  joins the tolerance). The owner approved D23 "with the bound" (2026-11-28); the controller ruled it computed after the
  fresh review's F1 (a flat 17 rested on one geometry, d 21-30) and FP-NEARPOINT-PC2 (honest switches at d 4 / d 8 are
  34-59 deg, laid at once, unclamped). The room computes the original's re-pitch itself (`ShotCone.expectRepitch`,
  `expectRepitchFrom`: the eye of the view being left, the nearest kept hull hit along its look within the weapon's reach
  capped at 550, the head eye or the tether's target, `repitchToward`) and lays a switch's named re-pitch only within the
  tolerance of it; else the ROOM'S value, counted 'look: repitch size' (a crafted client gains at most the room's range's edge -- the tolerance (2 deg + the eye slack's angle, about 6.6 at eye-to-wall 4 and uncapped right at the vertex, LATER 1753's neighbour) plus the stick's reach either side, which with the range's own spread is about 2.7-3.8 deg (the re-check's N2; the law's tick 1.874 deg) -- past the original's value, once per 6 ticks, re-anchored each switch: about 5.5-5.9 deg in the open, 7.2 at d 25, 7.3 at d 21, 8.8 at eye-to-wall 8, 9.3 at eye-to-wall 4 (the re-check's HAND estimates, not measured -- the delta glance's D2; F5); ACCEPTED by the controller (2026-11-28, under the owner's "with the bound"): that extra stays UNDER what the look law already allows an honest stick over the same 6 ticks (11.2 deg), so a crafted re-pitch gains no more than moving the stick would.). Pinned against
  r0004's measured switches at d 4 / 8 / 21 / 25 (third -> first +49.86 / +27.12 / +7.10 / +4.24; first -> third -5.61 /
  -7.25): the room's values 49.94 / 27.20 / 7.44 / 4.50 and -5.56 / -7.22 (viewer `repitchExpect.test.ts`; FP-NEARPOINT's
  d is eye to wall, the head eye 2.5 u ahead of the feet). Named limit: the cast is the hull alone; r0004 keeps the nearest
  hull OR body (LATER 1583), so a switch toward a body nearer than the wall differs on page and room alike.
  **At a silhouette edge (LATER 1753, D23 review F3):** the cast's first kept hit switches from a near surface to a far
  one between two close pitches of the view being left, so the room's value jumps there (a 15 u wall 30 u ahead of a far
  wall: -1.85 -> -9.68 between -12.90 and -12.85, ~7.8 deg) -- the original's own rule, the point being the nearest
  hit. The gate's range (the expectation at the last command's pitch and the stick's reach either side, the review F1)
  spans both surfaces whenever the edge lies within that reach, so an honest switch at the edge is laid as named
  whichever surface the page's camera met; with the edge past it only the surface the look is on counts, and the other's
  value is laid at the room's, counted 'size' -- a claim the law alone reaches is not judged (F2). A crafted client gains
  at most the jump, only on a look already at an edge. Pinned by viewer `repitchExpect.test.ts` (LATER 1753); unit tests
  on a built geometry, no capture. **A named limit (the 1753 Fable review's F1, 2026-11-29):** the spanning holds for one
  edge; a THIN occluder lying wholly between two of the three samples is seen by none of them, so an honest switch the
  page's camera made against it is laid at the room's value, counted 'size' (the reviewer's probe: a 0.4 u bar 30 u
  ahead of a far wall, 3.6-5.1 deg outside the range; a 0.3 u bar at 12 u leaving first person, 18.6 deg) -- the
  three-sample rule's behaviour as this fold found it; FILED AND BUILT as LATER 1808 THIN-OCCLUDER (product track on
  C3, R55): the range now samples at most `REPITCH_SAMPLE_STEP_DEG_ADAPTATION` (0.25 deg) apart, up to
  `REPITCH_SAMPLES_MAX_ADAPTATION` (64) pitches (`repitchSamplePitches`, s4 below).
  **The cast's reach, room against page (LATER 1754, D23 review F4 and its re-check N4):** the page's point lies within
  its eye ray's reach, `min(max(range, 600), MID + the view's extension)` (`fireCore.ts` `aimReach`, `cameraAimCap`;
  `FUN_005aa6e0` D:L464097-464114), or with an item up the item's own (`throwAim.ts` `throwAimReach`, floored at 600, no
  cap); the room, with no map camera, casts 550 (`AT_OPEN_REACH_ADAPTATION`, the smallest page reach: MP5 / MP82's MID).
  Every one of the 44 records of `RUN/ZWEAPON.ZAR` reaches at least 60 m = 600 u (the repository's reader over the
  fixture), so the floor never makes a page's reach shorter than the room's, the item-up case included. The two then
  differ only where nothing stands within 550 and the page's point lies farther along the same ray; swept over every
  pitch (-60..60), stance and longer reach (600 to endless), both directions, the room's value stands at most 0.78 deg
  off -- under half its tolerance. BOUNDED, not aligned (the row's second remedy): carrying the map's MID to the room
  would remove a difference already inside the bound. Pinned by viewer `repitchExpect.test.ts` and
  `repitchReachRecords.test.ts`; unit tests on built geometry and the disc's records, no capture.
- `REPITCH_MAX_DEG_ADAPTATION` (`viewer/src/net/lookGate.ts`; LATER 1632; an ADAPTATION) = 17 deg, now the FALLBACK only:
  a gate stepped with no expectation (a gate with no map: unit tests; never a match's room, which always passes its map's
  grid, pinned by match `roomRepitchBound.test.ts`'s 'look: repitch fallback' count 0) clamps a re-pitch at 17 deg.
  **A new life's first command (LATER 1755, D23 review F6):** the life's gate and cone are both new (match `room.ts`
  `spawn` -> `newSim`, `new ShotCone`), so the cone holds no frame and `ShotCone.expectRepitch` answers null on that one
  command. That command is the spawn grace's (LATER 14, `LookGate.step`): laid as given when its yaw is within the law's
  reach of the set facing -- its pitch included, whatever its re-pitch bit (an honest page's camera carries
  `init_aim_pitch`) -- else held where the mover stands; nothing is judged or counted there, and the fallback is never
  reached. From the second command the cone holds a frame and the computed bound judges. A crafted client's one free
  pitch at a spawn is LATER 14's, not the re-pitch's. Pinned by `roomRepitchBound.test.ts` (LATER 1755); unit tests only.
- `REPITCH_SAMPLE_STEP_DEG_ADAPTATION` (`viewer/src/net/lookGate.ts`; LATER 1808 THIN-OCCLUDER-REPITCH-SAMPLES, the
  1753 review's F1; an ADAPTATION, the room's own check, no original) = 0.25 deg, with `REPITCH_SAMPLES_MAX_ADAPTATION`
  = 64: the gate samples the room's expectation across the stick's reach either side of a switch at most 0.25 deg apart
  (`repitchSamplePitches`), not at the reach's two ends and its middle alone. Three points missed an occluder lying
  wholly between two of them (a 0.4 u bar 30 u ahead, met over 0.8 deg of pitch: an honest switch against it laid at
  the room's value, counted 'size'); now an occluder spanning a quarter of a degree from the eye of the view being left
  is seen (0.4 u at ~90 u, 0.1 u at ~23 u). Named residuals: a thinner or farther one can still fall between two
  samples; and the cap (always odd: at most 63 samples) holds the 0.25 only while the stick's reach is at most 7.75
  deg -- about 4 ticks at the law's 1.874 -- so a command covering 5 or more ticks (a lagging seat) samples wider, 0.30
  deg at 5 ticks and 0.79 at 13, where the 0.8 deg bar of the red can be missed again (the Fable review's F1). Not
  reproduced: a seat covering ticks also has the law's wider reach, and a claim the law alone reaches is not judged
  (F2), so the probes (0.2 u at 30 u; 0.1 u at 8 u, a 37 deg re-pitch) refused no honest switch at 0, 3, 7, 11 or 15
  covered ticks -- a named limit, not a seen refusal. **Track (the controller's R55, 2026-11-29): PRODUCT, on
  condition C3** -- `repitchExpect.test.ts`'s R55 block shows an honest switch against a 0.2 u bar laid as named at
  each of those covered counts (logged on OWNER-REVIEW as a C3 use). Cost: one
  eye cast a sample, 17 for one tick, at most 63, a switch laid at most once in 6 ticks. Pinned by viewer
  `repitchExpect.test.ts` (LATER 1808; red at 39d8e870d8, three honest switches counted 'size'); unit tests on a built
  geometry, no capture, reading, pending review.
- `REPITCH_MIN_TICKS_ADAPTATION` (`viewer/src/net/lookGate.ts`; D23, s3 item 3; an ADAPTATION, the port's own bound with
  no original) = 6 ticks (100 ms; the controller's rulings on review F3, (b) then (i), 2026-11-27): a switch's re-pitch
  (`Command.repitch`) is laid as given at most once in this many ticks, only on a change between third person and a view
  from the head (0 <-> 1-12, review 2's ruling (1)); a repeat inside it keeps the look gate's law, so an honest switch at the original's fastest (one a
  30 Hz game frame, `CGame::Tick` `FUN_001E7040`) still reaches the body over ~1-5 ticks, nothing refused.
- `GRENADE_BODY_NORMAL_READING` (`viewer/src/net/hitVolumes.ts`; FIX A, s3 item 2): the normal a hand grenade's bounce
  off a body reflects about -- 'entered-face' (the face of the bone box the segment enters, `rayBodyFace`) or
  'reversed-ray' (the segment reversed, the room's `bodyCast` today). HandleBounce (`FUN_003eb0e0` r0004, `FUN_003c8f50`
  r0001) reflects about the struck node's normal; which normal a character's hit hands it is unread. GRENADE-RANGE-r0004's
  first contact (v (-6.43,-18.62,-130.7) -> (-27.89,-9.30,-5.25); speed x0.226 = PERSON 0.3 x the first bounce's 0.75)
  is no mirror of the reversed ray. Settles it: GRENADE-CONTACT-NORMAL-r0004, each contact's normal solved from v before
  / after and set against the posed boxes; or the character node's intersect read in r0004.
  **GRENADE-CONTACT-NORMAL-r0004** (PC 2, record 34bed4c5; a capture of the original running, unscored; Fish Hook slot
  49, hostage H1 at (932.4, 44.004, 1029.3); this page's arithmetic on its logged velocities): the hostage turned to face
  the thrower before every throw, so all three head contacts came from its front (the side / behind legs were not
  reached; a facing write was not made). Solving `v' = e (v - 2 (v.n) n)`: FRONT t1 (17.65 u over the feet) |v'|/|v| =
  0.220 and BEHIND t2 (16.92 u) 0.226 -- PERSON 0.3 x the first bounce's 0.75 = 0.225, and |v - v'/e| = 2|v.n| holds
  to 1 % on both, so each is one pure reflection; the normals, facing the grenade, are (-0.80, -0.08, 0.60) for FRONT
  t1, 57 degrees off the reversed ray, and (0.11, -0.04, -0.99) for BEHIND t2, 14 degrees off it. So 'reversed-ray'
  is refuted (FRONT t1); 'entered-face' is not, and is not yet proven: the posed head box at each contact frame is
  not set against these normals here (the hostage was walking; its pose is not in the record). Two observations
  for this ledger, not acted on: SIDE t1's ratio is 0.070 = 0.225 x 0.3, two body contacts inside one logged frame,
  where the port bounces once a frame (`stepGrenade`, `HandleIntersections` as read in r0001); and every throw met a
  uniform x0.25 of its whole velocity at y 48.5-51.0 (4-7 u over the ground) with no body within 14 u, which the record
  does not identify. After every head contact the grenade fell to the ground and rested there, never on the body
  (rests at 44.18-44.20), as FIX A's flight does.
  **GRENADE-CONTACT-NORMAL-B-r0004** (PC 2, record 9ee39066; a capture of the original running with an offline rebuild of
  the hostage's bone chain from `*(H1+0x308)`, walked as `FUN_002869d0`, turned by `H1+0x50`; unscored; 9 throws, 11 body
  contacts): FRONT t1 at frame 30170, v (-6.169, -18.626, -130.798) -> (-28.113, -8.988, -4.599), |v'|/|v| = 0.2258; the
  solved normal facing the grenade (-0.725, -0.130, 0.677) is the head bone's own -z axis (quad (-0.6597, -0.6494,
  -0.3170, -0.2063)) to 3.2 degrees, and the grenade (932.703, 61.654, 1038.054) lies at head-local (0.64, 0.58, -2.25),
  past that face; the head's centre gives a normal 23 degrees off. So on this contact the original reflects about the
  face of the bone box the grenade meets -- 'entered-face'. All eleven contacts (seat-shadow's rows from the record's
  tables/summary.txt and bones.txt), solved the same way against the head and neck bones' axes:
  - the six FIRST contacts whose speed ratio is one pure reflection (0.226-0.237; |v - v'/e| = 2|v.n| within 1 % on five,
    8 % on one): each normal lies along one of the head bone's own axes -- FRONT t1 -z 3.3 deg, SIDE t2 +y 4.6, SIDE t3
    -z 3.2, BEHIND t1 +y 4.1, BEHIND t2 -z 7.6, SIDE t1 +y 14.5 -- the grenade past that face in the head's frame; the
    neck's axes fit worse on every one (12-28 deg);
  - the three SECOND contacts in the next frames (FRONT t1, SIDE t3, BEHIND t2): the normal is the head's or the neck's +x
    axis -- which points up -- within 2-11 deg: the grenade dropping onto the top of the box; their ratios (0.29-0.31) fit
    PERSON's 0.3 only loosely (14-21 % off a single reflection: gravity inside the logged frame is not separated);
  - BEHIND t1's and BEHIND t2's later rows (frames 30174, 30178) span more than one frame and are not solved.
  So the original's bounce off a body reflects about a face of a posed bone box, as `GRENADE_BODY_NORMAL_READING`'s
  'entered-face' takes it: an unscored capture supports the reading; it stays a reading until scored. Not checked here:
  whether the port's posed head box (the hostage's, and a SEAL's) is placed and turned as the original's at the same
  pose, which a scored capture against the port's boxes would settle.

Named elsewhere and touched by it: `BLAST_LINE1_END_PLACEHOLDER`, `BLAST_HEAD_PRONE_PLACEHOLDER`
(blast.ts), `FP_REPITCH_ROOM_LAG_DEPARTURE_PLACEHOLDER` (headRepitch.ts; retired 2026-11-27 by D23), `THROW_SLACK_READING` (room.ts).
