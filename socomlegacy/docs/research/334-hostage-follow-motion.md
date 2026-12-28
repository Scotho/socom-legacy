# 334 — Shared hostage follower motion

HF-FOLLOW, simulation track, 2026-10-17. **Reading (independently source-reviewed, 2026-10-17)** for the transcribed rules below;
Steering, persistent recovery, forward probes, AI hull and contact-climb/hang behavior have independent source review PASS (climb: 24913fe9). Automated physical and rendered evidence is recorded in the HF plan. No original runtime comparison or human playtest was run.
Research 189, 199, 200 and 206 supplied pointers; the listed ranges of `socom2_game.elf.decomp.c` were re-read.

## 1. Follow state and leader trail

`FUN_005fb1c0` (D:L508575-509081) checks the leader, then stays in its initial stance phase until the leader's
trail length reaches eight cells (D:L508635-508652). Length is Euclidean per adjacent same-submap pair,
not a point count or Manhattan length (`FUN_00527e70`, D:L393821-393860). The initial phase mirrors stance;
afterwards an escortee asks stand (`FUN_005fc590`, D:L509156-509211). The existing AI owns the stance delay.

`FUN_005fc970` (D:L509297-509347) starts a 75-cell leader trail, uses body-facing heading normally, and switches
to the velocity heading after speed squared exceeds 800, heading dot velocity exceeds 0.82, and accumulated
integer frame milliseconds exceed 2000. `FUN_00524d50` (D:L392372-392496) inserts newest first and removes loops
found through inclusive index five (six entries; D:L392414-392423 compares x/z without the map bits).
`logs/parity/spawn_pcsx2.rdram` at 0x650928 holds integer 5; `FUN_005b7ba0` D:L471324 supplies that bound.
This corrects research 200's loose wording "first 5 entries". Width comes from research 333's planner reader; see that note's correction
to research 200's width bound. Trails belong to each room and leader and are discarded when no follower remains.

`FUN_005fd790` (D:L509786-509897) selects the formation-depth trail point and walks the signed lateral offset
within the trail corridor while each new cell is walkable. This is a **candidate-only** soil check
(`FUN_005fd790` D:L509862-509875 calls `FUN_0052a090`, D:L394984-395016): missing cells and soils 0,8,9,10
(mask 0x701) are refused. It does not apply CanTravelLine's uphill-onto-soil11 refusal. The uphill-soil11 regression
holds this distinction and refuses the subsequent soil9 candidate. If no point exists, `FUN_005fb1c0` D:L508700-508715
uses the leader's position **plus** 0.65 times the leader's velocity, on all three axes, then adds the rotated slot
offset: `FUN_00309180` scales the leader's +0x38 by `DAT_00650c30` (0x3f266666, +0.65) and `FUN_00309240` adds it to the
leader position held at +0xa4 (copied from the leader's +0x1c, D:L508606-508610), D:L508700-508703 (the helpers
D:L207463-207469, D:L207510-207515); the slot offset follows (D:L508712-508718). The goal lands ahead of a moving
leader, not behind it. r0004's twin `FUN_006029a0` builds it the same way (D4:L551354-551357; its constant
`DAT_0064f3b0`'s value not read here) *(corrected 2026-11-24, NC-3 r11; the port's sign, match `hostageFollow.ts`, is
seat-shots')*. The original cell scale is ten world units.
Formation 1's eight slots are (2,2), (3,-2), (4,-3), (5,-2), (6,3), (7,5), (8,-4), (9,-5), read in
`FUN_005eb910` (D:L500124-500166). Individual FOLLOW assigns slot **zero**, explicitly, through
`FUN_005fd050` at D:L450398-450399, so the room does not invent a slot from spawn or recruitment order.

State transitions (`FUN_005fb1c0`, D:L508802-509081): 0 requests a route and enters 2, or enters 4 when arrived;
2 enters 3 on a nonempty completed route, otherwise 8; 8 waits 2.5 seconds then returns to 0.
3 tests shortcut and stale route, then throttle. Staleness uses end distance <=10 or moved goal distance >=15;
failed extension replans within seven cells. The shortcut compares Manhattan to goal +3 against Euclidean route
length **truncated to an integer** (`FUN_005fb1c0` D:L508918 casts GetLength's float result before comparing).
The fractional-route regression pins 5+3 < trunc(sqrt(10)+5) as false, preventing a repeated replan without movement.
The stale-route/end-distance predicates extract x/z only (D:L508840-508895, D:L508924-508937), as does idle restart
(`FUN_005fc7d0` D:L509239-509258). Different map IDs alone therefore do not create a distance or stale route.
The shortcut retains its explicit same-map gate (D:L508898); corridor and planner map gates remain separate.
Arrival is within 1.25 × radius 15; 3 enters 4 when arrived and either at route-end cell or leader speed
<10. State 4 remembers the leader cell, enters 7; 7 restarts after the leader moves more than one cell and the
follower is no longer arrived. The rear probe, turning state 5, and WAIT_UP/600-unit hold require a host-local
human controller. The dedicated room has remote players, so these branches are not synthesized for one seat.

## 2. Throttle, physical body and lifecycle

`FUN_005fb1c0` D:L508938-508948 uses throttle 1 outside 4.5 × radius 15. Inside, it clamps
1.2 × leader speed / **leader top speed** between min(leader controller cap,0.25) and 1. Human controller cap is
1; the room lends the actual stance's forward band from its shared mover. The existing `HOSTAGE_TOP_SPEED_READING`
supplies the hostage forward top, 65 units/s
(No_weapon anim set, research 199 §3 and §12.4; `FUN_00592880` / `FUN_00592910`, D:L451736-451773).
No fallback silently substitutes hostage speed for a missing leader speed table: legacy watch-only test bodies
without navigation fields do not move. LINK points use 0.35 (`FUN_00567900`, D:L429556-429566).

The shared `Walker` ground collision uses the room's grid, including the same live door-leaf polygons as players.
No position is copied from an AI waypoint: horizontal displacement passes through hull collision and floor
selection. Coincident link points are consumed without changing world position or height. An airborne
body uses the shared mover's fall independently of AI-location lookup, planning, idle or failure waits
(`FUN_0059b440` D:L456496-456512; `FUN_005af930` D:L466797-466803). HOLD or rescue stops navigation but
does not cancel existing fall momentum; the live physical body continues falling. Followers can run a marker's action, a
door's included: the path-follow tick `FUN_00567900` pushes CAiSAction (state 0xb, `FUN_005f5c00(param_2, 0xb, 0)`) for a bound marker of
any type but 4 whose action's valve reads 1 (`FUN_005f5c00(param_2, 0xb, 0)`, D:L429522-429535), and for a type-1
marker whose valve is 0 and whose `$s0` is nonzero (`FUN_005f5c00(actor, 0xb, 0 or 3)`, 0x567f04-0x567fb4; the type-1
row and `FOLLOW_ACTION_CELL_READING` below); research 200 §3.1 *(corrected 2026-11-24, NC-3 r24; was "Followers never
activate doors")*.
Actual displacement per game frame supplies snapshot vx/vy/vz, so existing civilian speed animation can read it.

Follow end/suspension, HOLD, leader release, rescue and death stop movement and clear the route. Reset constructs
new movers and clears trails; seat takeover rekeys both trail and mover leader without resetting progress.
Extraction admission stays game-type 4 plus authored escortee starts, shared across MP6, MP10, MP11 and MP71.
Escort (game type 3: MP52 The Mixer, MP53 Foxhunt, MP82 Guidance, research 192 §1) uses the same escortee starts and
the same follower. Until 2026-10-18 the room built no authority for those maps, so Foxhunt opened with no VIPs. It
now does. Scoring is research 175 §4, not Extraction's chain, on each map's script (`ESCORT_ZONES_READING`,
`ESCORT_COUNTDOWN_READING`; reading, pending review). RescueN latches a VIP in Safety or Safety2 (Guidance: Safety
only); SEALcheck waits 30 s (20 s on Guidance) and then promotes **both** Safety and Safety2 to kind 1 on all three
maps, unconditionally. The IF / ELSEIF before the promotions only chooses the helicopter's animation by which zone holds
a VIP (MP52 @5468 `chopper_rescue2`, @5596 `chopper_rescue1`); the promotions after it (MP52 @5656/@5676, MP53
@5688/@5708, MP82 @5196/@5216) run whichever branch was taken. (Until PR #331's review this note said the latched zones
alone promoted: wrong.) EndRescue1-3 then extract a living VIP in Safety OR Safety2 on The Mixer and Foxhunt (MP52
@4400, MP53 @4432) and in Safety only on Guidance (@4224), though Guidance promoted both. `INREGION` is positional
(`FUN_005ced60` D:L484773-484944): the cell's sub-map and the rectangle, never the zone's kind. One living VIP
extracted wins for the SEALs; three VIP kills win for the Terrorists. The helicopter's animation is not played.
A game-type-3 map that is none of the three plays The Mixer's and Foxhunt's shape (`ESCORT_UNREAD_MAP_PLACEHOLDER`).
A forge layout never reaches it (FG-51, PR #351, 2026-10-22; reading, pending review): `forge/objectives.ts`
`forgeTypeUnplayable` lets a layout name ESCORT only on a map whose own script is read (`ESCORT_ZONES_READING`,
`ESCORT_COUNTDOWN_READING`, the room's `escortScriptOf`) and that has escortees; on an Extraction base (MP6, MP10, MP11,
MP71 -- `Safety` there is kind 1 from the start, research 175 §5.1-5.4, so the generic rescue would come before any
staging) the base's own type plays.
EndRescue raises `truecount` and stops `start` before its WAIT 2 (MP52 @4528, MP53 @4560, MP82 @4300): from an
extraction on, neither an elimination nor `killcount >= 3` awards the round (`ExtractionAuthority.startStopped`).
Owed (LATER 125, PR #331's review F4): the page's end-of-round lines on the escort maps ("A VIP HAS BEEN EXTRACTED",
"THE TERRORISTS FAILED TO ELIMINATE THE VIPS.", "SEALS VICTORIOUS!", "THE VIPS HAVE BEEN ELIMINATED.") are not drawn
from the escort scripts yet.

## 3. Readings and placeholders

| Constant | Kind | What it means; evidence to settle it |
|---|---|---|
| `FOLLOW_RULES_READING` | reading | Numeric rules in §1–§2, re-read from the named functions and research 199's verified tables; independent source review PASS (HF-FOLLOW and combined review, 2026-10-17). |
| `FOLLOW_SLOTS_READING` | reading | Formation 1 table in §1; independent source review PASS (HF-FOLLOW and combined review, 2026-10-17). |
| `FOLLOW_FALLBACK_PULLBACK_READING` | reading, pending review | LATER 957: on the fallback arm (the leader's trail gives no usable cell) r0004 online pulls the target CELL back to the last acceptable cell on CAiMap::WalkLine from the leader's cell toward the goal point (0.2 of a cell a step; IsCommandCellUsable refuses classes 0 / 8 / 9 / 10, and a bit-0x20 cell only where an overlay on the list contains it -- r4 0x5952e0, r0001 `FUN_0058fa70` D:L450237-450275, CAiOverlay::Contains r4 0x515890 (the 957 review's F1: the port's bit 0x20 is also every body's actor stamp, which alone is usable); a first cell refused writes nothing; WalkLine itself adds a marker cell's offset to the start (`FUN_00537400` D:L403095-403105)); the point stands (r4 0x00594dd0 from r4 0x00602f34-0x00602f50; r0001's inline walk `FUN_0058f230` D:L450097-450108). Atlas-parity's read, 2026-11-29; `hostageFollowPullBack.test.ts`; not measured running. |
| `FOLLOW_PULLBACK_REFUSED_CLASSES` | reading, pending review | LATER 957: the classes the pull-back's walk refuses, 0 / 8 / 9 / 10 (IsCommandCellUsable; the overlay bit 0x20 tested apart). |
| `HOSTAGE_STEERING_READING` | reading; independently source-reviewed | Normal calm-alert heading cap, forward braking, command slew, lateral perturbation and point passage transcribed in §5; targeted unit tests, no runtime comparison. |
| `HOSTAGE_AVOIDANCE_READING` | reading, independently source-reviewed | Persistent hull/AI obstacle records and traversable-cell recovery in section6; HF-SPECIAL lifecycle/reentry additions below are independently source-reviewed readings. Unit-transcribed, no original runtime comparison. |
| `AI_HULL_READING` | reading, independently source-reviewed | Grounded AI centerline reach and retained-normal threshold, section9; synthetic hinge/wall/material tests. Its hit pick is r0004's since R0004-MOVER row 7 (2026-12-14; reading, pending review): the nearest PASSING hit with the knock falls' slope bypass, the player's records' rule (`SEGMENT_HIT_PICK_READING`; section9, "The pick, r0004's"), over the hull's one-sided crossings since the deep review's F-A (`FUN_002eff40` D4:L195766-195773). |
| `AI_LINE_PATCH_NODE_SIDES_READING` | reading, pending review | R0004-MOVER row 7, Codex C86 (3), 2026-12-15 (viewer `mover.ts`, `Walker.glideAi`): the sides the AI's centre line meets a polygon of a node the r0004 map patch ADDS. `'one-sided'` (built): the 76 export functions that add the 105 nodes hold exactly 105 calls of the node constructor `FUN_003343d0`, which clears `+0x80` bit 1 (D4:L236898-236899; MP82's `r0004@0x2e7850` at D4:L190741, MP6's `r0004@0x2db800` at D4:L185794), and none of the patch's eleven stores to `+0x80` sets it (five bit-0 clears, MP1, D4:L186515-186531; four whole-byte copies between level nodes, MP51, D4:L183837-183945; MP62's di2 from di3, `FUN_002db3d0` D4:L185700; g14_5's byte onto itself, D4:L185495), so `FUN_002eff40` gives the node the side word 0x20 (D4:L195766-195773); the node vtable's +0x40 (`FUN_003357d0`) and +0x18 `AddChild` (`FUN_003334e0`, MP82's D4:L190790-190791) and their callees store nothing to `+0x80`, read three calls deep (the fresh review of 520cb5dadd), and patch nodes are never instanced (research 382 s8's instance copy is the level reader's). `'two-sided'` the alternative only a bit-1 writer not of the `& 0xfd | 2` form would leave open. *Was* (dd89f353eb): "77 routines", "ten stores", the vtable calls "not traced". The grenade departs to two-sided for the same nodes (`GRENADE_PATCH_NODE_SIDES_READING`, its own ruling); the round takes one-sided (`BULLET_LINE_ONE_SIDED_READING`, the controller's ruling (a)). Settles it: an r0004 capture -- the MP82 VIP walked into `r0004@0x2e7850` from (2066, 27.54, 1370) heading -z (held: two-sided; drops about 32 u: one-sided), or a RAM read of that node's `+0x80` byte after the load. |
| `AI_LANDING_STICK_READING` | reading, pending review | R0004-MOVER row 7, the fresh review of 520cb5dadd's F1, 2026-12-15 (match `hostageFollow.ts` `physics`): the stick an escorted hostage's body ticks with in the air -- what the landing's still test reads. The original copies the controller's command into the body's stick each frame in PreTick (r0004 `FUN_00557080` D4:L457317-457319), and `FUN_005b5660` zeroes it while the body stays in the air (D4:L508006-508009) but not on the frame its probe finds the floor, where the landing (`FUN_005b52b0`, D4:L508117) tests it. `'last command'` (built): the follower's `steering` axes, the command its last frame decided -- a game frame stale, as the follower decides its command after the body's physics (`step`: `physics`, then `controlTick`); `'none'`: the zero stick of 7a8b171cef-3a1d8a496b, which pushed Jump land on every soft landing. A knock's clips on the floor still tick with none. Settles it: an r0004 capture of a hostage following a moving leader off a low step -- Jump land pushed or not on its touchdown, and the body's +0x240 / +0x244 on that frame. |
| `HOSTAGE_CLIMB_READING` | reading; independently source-reviewed | Six prerequisite motion types and NoTurn clip membership; contact-climb section below. |
| `ESCORT_COUNTDOWN_READING` | reading, pending review | SEALcheck's WAIT on each ESCORT map: 30 s on MP52 (@5644, @6060) and MP53 (@5676, @6092), 20 s on MP82 (@5184, @5472); `objectives` read with `tools/probe-npc-maps.ts --section commands`. Settles: a fresh reviewer's re-read of the three scripts; a capture of the countdown on one map. |
| `ESCORT_ZONES_READING` | reading, pending review | The zones by name each step tests (§2): stage MP52 @3764 / MP53 @3796 Safety or Safety2, MP82 @3696 Safety; promote both on all three (MP52 @5656/@5676, MP53 @5688/@5708, MP82 @5196/@5216); extract MP52 @4400 / MP53 @4432 Safety or Safety2, MP82 @4224 Safety. The script names each zone by its corner's location word; `escort.test.ts` holds on the disc that the named zones sit there. Settles: a reviewer's re-read; a capture of a Guidance VIP in Safety2 after the wait. |
| `ESCORT_RESCUE_HOLD_READING` | reading, pending review | 28 s from an extraction's decision to the round's end state on a SEAL host (the room's console, `ELIMINATION_PERSPECTIVE_READING`): `hostages_rescued` sets `mp_winner = 0` (MP52 @6348), `escort_success` WAIT 2 (@7208) and WAIT 5 (@7268), then `success`'s WAIT 20 and WAIT 1 (@7436, @7472); MP53 @7240/@7300, MP82 @6620/@6680. Was 21 (success alone) until PR #331's review. Settles: a capture of an escort extraction's round end on a SEAL host. |
| `ESCORT_KILLS_HOLD_READING` | reading, pending review | 21 s after the third VIP kill: `start`'s `killcount >= 3` branch calls `success` itself (MP52 @2192, MP53 @2224, MP82 @2140), WAIT 20 and WAIT 1. Settles: a capture. |
| `ESCORT_UNREAD_MAP_PLACEHOLDER` | placeholder | The script of a game-type-3 map that is none of MP52, MP53, MP82 (a test's; never a forge layout's since FG-51, which names ESCORT only where this is not the script, as above): The Mixer's and Foxhunt's shape, 30 s and Safety / Safety2 throughout; and Foxhunt's kill stops (LATER 131, `ESCORT_KILLS_STOPPED_READING`: the Terrorists' elimination win and the time-out, never a SEAL win), where the page reads that map's own `stopsKills`, so the room and the page can differ there. Not a game value. Settles: that map's own `objectives`, read. |
| `FOLLOW_STEERING_PLACEHOLDER` | placeholder | Special aim/strafe and alert-mode changes, actor-contact suppression, special action-marker controllers and ladder reservations remain outside the normal route transcription. Resolve original state transitions and compare framewise original motion before claiming complete parity. |

Formation 2 and the leader
heading-lock flag are not currently exposed by the room; ordinary online individual FOLLOW uses its default
formation 1. The planner's own limitations are research 333's. This is a functional, collision-bound follower,
not a claim that original steering or every traversal animation has been reproduced.

## 4. Verification

`packages/central/test/hostageFollow.test.ts`: trail capacity/loop removal, initial trail delay, leader-denominator
throttle, movement and velocity reset, retry timing and a falling body outside AI-map coverage; the MP6 fixture's real jail door blocks the follower while
closed and allows passage when opened. `extractionFollow.test.ts`: all four maps' binding and separation from
VIP scoring, HOLD/release/death/rescue velocity stopping, round reset and takeover. Fixture-backed tests skip
when fixtures are absent; a skip is not a pass. The four-map tests establish binding/lifecycle, not physical traversal
of all four maps. Unit and dev-disc evidence are separate from browser/capture proof.

## 5. Normal route steering (HF-STEER, independently source-reviewed)

The constructor `FUN_00574080` (D:L435149-435179) selects vtable 0x6693f0 and initializes alert to zero.
The spawn RAM vtable slot +0x9c (0x66948c) selects `FUN_0056c340` (D:L431368-431421), not the local
player's simpler turn helper. Its calm-alert turn cap is 2 times (0.35 times (1-throttle) plus throttle).
The dot threshold is 0.9396899938583374; above it, the signed planar cross times 1.25 is clamped to that cap;
otherwise the cap takes the cross's sign (zero chooses positive). Values are RAM 0x64fd98, 0x650100,
0x650108, 0x650118 and 0x650120. Higher-alert and special aim/strafe states remain the named steering gap.
The direction convention is forward (-sin(yaw), -cos(yaw)); positive turn is left. The body consumes the turn
axis through `FUN_00550ef0` D:L418340, times the existing shared turnMaxRate (research 83).

`FUN_00567900` D:L429551-429566 requests zero throttle for the final point in ordinary route mode3 or a
halt/action point; links request 0.35, otherwise FOLLOW's throttle. D:L429851-429874 permits forward input
when distance exceeds 30 or facing dot is at least 0.8659999966621399 (excluding actor subtype4). Zero requested
throttle uses proportional distance gain 15.753800392150879 and previous-forward damping64; a nonzero request
approaches it with gain8. Both clamp to FOLLOW's throttle. A negative heading dot further clamps to +/-0.25
(the spawn's 0x66b200 is zero). Constants: RAM 0x650130, 0x650134, 0x650138, 0x6501c8, 0x6501c0, 0x6501d0.

The result is a command, not immediately the body's axis. `FUN_0056c550` D:L431492-431606 slews increasing
forward magnitude at 0.44999998807907104 times the mode3 multiplier2, but decreasing magnitude immediately;
turn changes at4 times that multiplier, with near-target snap tolerance0.009999999776482582.
RAM addresses: 0x64ffb0, 0x64ffc0 (zero), 0x64ffb8/0x64ffc8, 0x6500ac, 0x64ffd0. Raw setter instructions
0x5678f0-0x5678fc write command slots starting +0x254. These replace instantaneous waypoint-facing and speed.

`FUN_00308b00` D:L207295-207373 projects only strictly between the segment's endpoints. The normal route
advances within five world units, or within the point's width and five-unit corridor, or when the previous
positive facing dot turns negative and the cell distance is below2 or the next point is directly travelable
(`FUN_00567900` D:L429692-429719; RAM 0x6501b0/0x6501b8). FOLLOW's width remains zero. Segment origins come
from the popped point, as `FUN_0056c080` D:L431293-431315 sets the segment after each pop.

Normal lateral correction is **not** a strafe command. Beyond5.5 units from that segment, D:L429876-429890
projects the nearest-point delta onto the local right vector, divides by frame delta, clamps the increment to
+/-5 and adds it to the previous local velocity perturbation. Slot+0x90 targets the omitted export function
at raw instructions0x558620-0x558638, which writes ctrl+0x78c. `FUN_0056fd00` D:L433131-433169 decays that
perturbation by (1-6*dt), resets squared magnitude below0.1, then supplies ctrl+0x198. `FUN_0054d9a0`
D:L416463-416467 adds it to local body velocity and clears that consumed copy. RAM0x650068=6, 0x64fda8=5;
0x66b100 is inverse frame delta, not a fixed gain. This correction passes through the shared collision hull.

Location update separates raw cell from last navigable cell: `FUN_005b7ba0` D:L471288-471318 retains body+0xe8
when the new raw body+0xe4 cell is blocked. A follower no longer stops forever because it briefly enters such a
stored cell. No position is snapped to an AI cell. The all-map physical harness remains a separate acceptance
check; these source-derived rules do not by themselves establish successful traversal or original runtime parity.

The route evaluator consumes passed/near points in the same frame, matching recursive calls at D:L429701-429702
and D:L429716-429717. A bounded loop replaces recursion; the unit regression pins no stationary frame at a
near intermediate point. The final-point extra radius ctrl+0x5dc is reset to zero when requesting the route
(D:L426920-426922), so the five-unit threshold dominates ordinary FOLLOW.

AI-map collision is enabled during ordinary AI setup by its virtual slot+0xb4 (D:L434856). The table at
0x6693f0+0xb4 points to raw function0x557ee0 (absent from the decompiler's function list): instructions
0x557ee0-0x557f24 clear the requested enable only in action mode7 and write ctrl+0x171 bit7. The body checks
that bit and ctrl+0x172 bit0 at D:L413920-413925. `FUN_005b7ba0` D:L471292-471306 sets the invalid bit for a
blocked raw cell only when either packed axis is more than one cell from the last navigable cell;
`FUN_00575cb0` D:L436206-436220 is the inclusive integer interval predicate. The follower requests the planner's
research335 correction only in its grounded normal route state and within that valid location range; the corrected
horizontal displacement first passes through the shared physical hull. The AI correction then runs before floor
selection, matching `FUN_005483d0` D:L413918-413955; no second hull projection follows it. A narrowly optional
shared `Walker.glide` callback resolves all hull substeps before its single correction and floor query, leaving existing player callers
unchanged. The fixture separates a wall from a raised correction destination and checks both ordering boundaries.

The shared mover now receives the current commanded horizontal body velocity before ground movement, so its
floor-exit transition carries it into the fall (`FUN_0054d9a0`, D:L416524-416530; shared mover research80/86).
The regression walks off a raised platform and requires horizontal progress during the next airborne frame;
previously the follower called `glide` with a displacement but left the body velocity zero. This is a unit
transcription check, not an original runtime comparison.

A positional AI correction does not become physical velocity: the follower supplies commanded body velocity
before `glide`, and a zero-command correction over a ledge falls without acquiring horizontal momentum.
Physical actor-priority type1 contact production remains in the named steering placeholder; probe events and ctrl+0x32c bit0 suppression are transcribed in section10. Ordinary initialization, persistent hull4/map2 transitions and forward-probe records are transcribed below.

The correction seam defers floor decisions during intermediate AI hull substeps. A ledge regression starts at
x9.5 on a platform ending at10, requests two units, and corrects back to9: correction runs once and the body
never leaves the floor. Without deferral, the first substep started a fall and skipped the final correction.
Negative forward commands use the civilian backward top11 rather than forward top65 (research199 section3,
`FUN_005e0450`; No_weapon animation bands). An isolated command-to-body regression pins that conversion.

## 6. Persistent obstacles and traversable-cell recovery

`FUN_00557f60` D:L421502-421548 gives obstacle priority: hull4 supersedes map2, a repeated type adds
weight and resets its frame counter, and type0 decay subtracts 0.44999998807907104 times frame delta.
`FUN_00556370` D:L420883-420893 invokes that decay only after five missed frames. These are separate from
elapsed game time since the event began. `FUN_005582c0` D:L421686-421725 stores the first physical hull
contact, resets when its horizontal displacement squared reaches100, and adds weight0.10000000149011612
per call (RAM0x64fd10). The current AI `glide` clears the public wall-hit list before its hull substeps;
ordinary player/traversal calls keep their previous API behavior. The first hit's actual xyz is located in
the AI map; neither body position nor velocity loss stands in for a contact.

The physical map-correction result now supplies the exact first obstructing cell (research335). Its type2
record (`FUN_00558030`, D:L421563-421638, physical param5=0) resets on a different cell unless its Manhattan difference is less than two. The event helper resets
the missed-frame counter before that comparison, so the subsequent less-than-two frame gate is already true. Probe-param5=1 records are transcribed below; physical actor contacts remain within `FOLLOW_STEERING_PLACEHOLDER`; probe-origin type1 records are now transcribed in section10.
The original actor-event priority type1 suppresses map correction; hull4 and map2 do not.

`FUN_00556370` D:L420651-420721 tests elapsed time strictly greater than3 for hull4. Type2 uses
1*max(forward,lateral)+3*(1-max(forward,lateral)), with signed normalized controller axes, and enters
recovery only within Manhattan distance less than2 of its stored cell; otherwise it clears the record.
RAM0x6504a0=100, 0x6504a8=2, 0x6504b0=2, 0x6504b8=5, 0x6504c0=0.44999998807907104,
0x6504e0=1, 0x6504e8=3, 0x6504f8=3, and integer0x650508=3 supply these constants.

Hull recovery marks the commanded-direction neighbor and recorded contact cell soil13 through the
room-private research335 API (`FUN_00556ee0`, D:L420925-421002). It never disables collision or invents
a sidestep. `FUN_00556370` D:L420870-420920 retains the first route point more than three cells beyond
contact and saves the previous navigable actor cell and next point. If no point exceeds the clearance, the route is
retained and the last scanned endpoint is saved; the previous actor cell is ctrl+0x624, updated only when
the navigable cell changes (D:L471307-471318), not the last route segment origin. For a raw cell equal to the retained navigable cell,
`FUN_00603950` D:L512765-512771 enters phase5; D:L512898-512928 registers the saved pair as one request, then
the next alone only when that registration is refused (D:L512917-512926); a search that fails later ends recovery
in phase6 (D:L512951). `FUN_0052c5c0` D:L396351 onward registers those points as one path's legs. Phase6 waits
while the request is queued or searching (D:L512950), then pushes the result's entries 0 to count-2 onto the route
stack in order (`FUN_00526c10` per entry, D:L512958-512971): the last entry, the request's start end, is never pushed
(the planner fill `FUN_00510ff0` appends from the found end back and its start cell last, D:L382797-382824,
D:L382846-382851; one leg read, a multi-leg request's order not read),
and the far end is dropped only by the push's own duplicate test, which skips a point equal to the stack's top
(D:L393282-393295) *(corrected 2026-11-24, NC-3 r56; was "all new points except the endpoint already retained")*;
then it returns to normal route mode3. The request goes through the room's sliced planner
queue (research 333 §6, HOSTAGE-PATH-SLICE, 2026-10-18; was: "The synchronous planner is still the existing
scheduling placeholder; separate controller phases preserve request versus adoption frames", and the fallback was
taken after a failed search too). Targeted tests pin contact priority/time/reset and route retention/fallback.

Remaining recovery scope is named, not silently approximated: unused state2/3 retry branches, actor encounters, and special action-marker dispatch. No-candidate ray selection remains unresolved
(the original indexes the selected entry even when its initial index remains negative); the port ends that
recovery request without inventing an escape point. The all-map physical routes remain independent acceptance
checks and are not original capture parity.

The obsolete authored-only occupancy placeholder is retired: extraction supplies live room actor stamps
through the planner (research335). The original vehicle footprint producer remains a distinct research335
residual; its disc audit found no relevant vehicles on these four hostage maps.


## 7. Blocked raw-cell direct recovery

Reading, independently source-reviewed. `FUN_00603950` D:L512765-512830 requests the retained navigable cell with
priority6 and radius3 if the invalid-navigation bit is clear, enters mode4/phase4, and requests an eight-ray
search otherwise. Phase4 proceeds to phase5 when raw and navigable x/z agree; an exhausted direct request
starts the ray search (D:L512859-512875). Case1 considers rays of distance less than10, choosing the nearer,
a larger actor-height-minus-cell-height on a tie, or a positive drop when the old drop was negative.
The scan initializes distance10000 and drop-999; a failed cell-height lookup supplies-999 (D:L512786-512821).
Its chosen endpoint gets priority6/radius5 and the recovery state exits immediately, leaving the direct
movement request active. The planner supplies the exact rays (research335); no nearest-cell guess is used.

`FUN_0056dba0` D:L432125-432158 installs the target and radius. `FUN_00567350` D:L429198-429283
bypasses its forward obstacle probe for priority6 and invokes `FUN_00566dc0` D:L429105-429154.
That controller independently applies forward PD gains15.753800392150879/64 and lateral gains5/20 to
local target displacement, clamps to the current throttle (side additionally to1), and clears the movement
request at distance less than or equal to its radius. It does not add a target-facing look request.
Mode4 uses slew multiplier1 (RAM0x6500b0), forward rise0.44999998807907104, side rise0.3499999940395355
(RAM0x64ffb4) and immediate side decreases (RAM0x64ffc4=0). Gains are RAM0x650128/12c/130/134;
`FUN_0056c550` D:L431492-431606 applies the slew. Body conversion retains the No_weapon bands65/11/8
(research199 and238); positional correction remains separate from commanded momentum.

Unit RED: missing directStep, adjacent blocked-cell never returned to its retained cell, and missing ray
selection. GREEN: the corresponding transcription/regression tests, alongside existing follower tests.
These are source readings and synthetic physics tests, not measured original traces.


Fresh review corrections: hull obstacle direction rotates both signed controller axes, local
[side,0,-forward], before planner normalization (`FUN_00556370` D:L420690-420718). A selected ray with
failed height/world-point lookup cannot install a direct target (`FUN_0056dba0` D:L432125-432158).

Fish Hook marker map0(217,65) is type1 with archive action ID0xffff (repository AI reader); the route
point(217,66) carries its successor action flag. Raw jump table RAM0x65c990 sends type1 to0x567ee8.
The resolved action valve test at0x567f0c-0x567f18 falls through ordinary movement when nonzero; no
waypoint pop or special bypass occurs for an already-open valve. The cached-cell closing branch
`FUN_00567900` D:L429517-429540 requires a cached cell from previous opening dispatch. Therefore the
observed open door hinge collision does not justify forcing a climb or inventing a door detour.


## 8. Online route forward probe

Reading, independently source-reviewed. `FUN_00567900` D:L429595-429624 asks `FUN_0056a130` to inspect up to30
units toward the next route cell before computing steering. The planner's exact ray visitor is research335.
`FUN_0056a2e0` D:L430383-430458 first records the dot of actor forward and normalized ray direction,
then stops before the target, at distance30, or at a link cell. Soil0/8/9/10 sets a map obstacle; otherwise
an action-bit cell or soil6 also blocks when the initial facing dot is less than0.9. Actor occupancy stops
the ray separately and is not misfiled as a map contact. Vehicle overlap remains within `FOLLOW_STEERING_PLACEHOLDER`; actor resolution is transcribed in section10, with its ordering limitation; the four-map vehicle audit is research335.

FOLLOW is state9 (`FUN_005fcf10` D:L509505-509507), but the slope-probe flag is copied only with
IsNetwork clear (`FUN_0056a130` D:L430343-430345). This server models online escort: that branch is
excluded by the original network gate, not by an assumption that FOLLOW has a different state ID.
Research91/107 identify DAT0x45a0c1 as IsNetwork. The map probe returns flags independently of the ray
iterator's boolean, matching D:L430346-430359.

`FUN_00558030` D:L421570-421628 distinguishes physical contact from probe contact. A probe leaves an
existing physical type2 record's weight and missed-frame counter unchanged; a repeated probe record clears;
a physical contact after a probe reseeds. New type2 probe records retain their probe flag. Regression tests
pin these transitions and the target/link/distance/facing gates. Section10 now supplies actor identity and probe events; physical collision-event production remains owed. A cell occupancy bit alone is not an actor handle.


Probe review correction: the signed shift by58 in `FUN_0056a2e0` D:L430421 selects occupancy bit5
(mask32), not bit6. A regression distinguishes actor occupancy from the independent width bit6.


## 9. Grounded AI hull: centerline, not player disc

Reading, independently source-reviewed. `FUN_0054aa30` D:L415021-415030 asks controller virtual+0x2c. AI vtable
RAM0x6693f0+0x2c points to `FUN_00575c30`, which returns0 (raw instructions0x575c30/34); +0x30
points to `FUN_00575c40`, which returns1. The ordinary grounded AI therefore reaches D:L416025-416044:
a single centerline from the current world position plus step height to current position plus commanded
displacement plus normalized displacement times radius*1.4. Radius is still3.5 from D:L415113-415133;
there is no civilian radius exception. Step height RAM0x44c26c is6.5. Player fan construction starts at
D:L415341 and is not selected for this controller.

`FUN_0054f410` D:L417263-417269 registers segment type2. The segment query admits side bit1 with
camera-skip bit18 clear (research23 and the scene segment reader). `FUN_002d4cc0` D:L175925-175961
selects the nearest hit; ties replace with the later record. Only then `FUN_005483d0` D:L413432-413457
rejects a normalY above RAM0x44c268=0.6427876353263855 or material VOLUMETRIC/LIQUID. Material byte0
uses the map's DefaultMaterial through `FUN_002dc1d0`; the follower receives the existing decoded field
at both spawn and round reset. The normal's Y is flattened strictly below that threshold, normalized,
and its displacement projection subtracted (D:L413527-413568). The AI skips the player's positional
stand-off adjustment (virtual+0x2c at D:L413569-413587). AI-map correction and the floor decision still
follow this hull result in their original order. The ordinary player mover retains its existing path.

**The pick, r0004's (R0004-MOVER row 7, 2026-12-14; reading, pending review; lane-mover-6, `agent/r4-glideai`).** The
pick in the paragraph above is r0001's. r0004's `ResolveBodyProbeHits` (`FUN_0054cf30`, r0001 `FUN_005483d0`) changed it,
and the change reaches the AI: ONE function resolves every body's records. The body's per-frame solve calls it under
the same gate for any `CZSealBody` (r0004 `FUN_00555800` D4:L456513-456516; r0001 `FUN_005506a0` D:L417822-417825), a
hostage is one (research 433), and the pick (D4:L453589-453693) reads only the body and the hit, never the controller;
the AI differs in the records it is given (this section's centre line) and after the pick (the stand-off asked of the
controller's vtable +0x2c, D4:L453804-453822). r0004's pick, inline where r0001 called `FUN_002d4cc0`: of a record's
several hits, the nearest (the squared distance from the record's start) that PASSES -- its material not flagged in bit
0 or 1 (`FUN_002f91c0`, the twin of `FUN_002dc1d0`, D4:L453623-453636) and, unless `FUN_0058d660` holds (the knock's
two falls, `Fall forward` and `Fall backwards`: D4:L486362-486373, asked at D4:L453592), its normalY at or under
`max_slope` (D4:L453622) -- an equally near passing one replacing it (the compare `<=`, D4:L453621), the record dropped
when none passes (D4:L453646-453648); a record's single hit is kept and then dropped by the same test, the fall's bypass
included, in the pass that follows (D4:L453662-453693). So a floor-like face or a bush's face nearer on the centre line
no longer hides a wall behind it, and a coincident later volumetric copy no longer replaces the wall listed before it.
**The record's hits are one-sided (the deep review's F-A, 2026-12-14; reading, pending review; re-read by the fresh
review of 239ba0f84e, reads/review-r4-glideai-239ba0f84e.md s1).** Every record `FUN_0054cf30` resolves is a type-2
record: `FUN_00554360` writes the type and queues the record (D4:L455887-455896), and nothing else in the export writes
the record table. The export cannot show all of its callers -- r0004's PostPreTick, `FUN_0054f700`, is a decompile
failure there -- so the fresh review read the image's own words: that function's 11,448 bytes hold 31 `jal 0x554360`
and no `lui`-formed address of the table 0x409b10 or of its counter 0x44e308 (r0001: `FUN_0054f410` is the table's one
writer, D:L417263-417266, and takes the AI's line, D:L416024, D:L416044). The records go into the world's batch
(`FUN_0033b3a0`) and are drained through `FUN_002f0c00` (D4:L240998) -> `FUN_002eff40`, whose type-2 branch sets the
side word 0x20 on a collider whose `+0x80` bit 1 is clear, 0x30 when it is set (D4:L195766-195773). Under 0x20 only a
segment starting in front of the polygon's own normal and ending behind it hits (research 281 s4.3, micro 288-333,
re-decoded by LATER 250's review; the microprogram and the EE polygon routine occur byte for byte in the r0004 ELF, the
fresh review's comparison; research 391 s8.2 for r0004's type-2 branch). The node constructor `FUN_003343d0` sets bit 0
and clears bit 1 (D4:L236898-236899). THREE writers in the r0004 export set bit 1 (the form `& 0xfd | 2`), none a level
collider by what is read: `FUN_00348330` (D4:L248795-248796), a six-polygon node it names "PARTICLE DI NODE" (a particle
effect's); `FUN_005591c0` (D4:L458523, the twin of r0001's D:L419731), the CZSealBody's own node -- every player, AI
soldier and hostage body is two-sided, and none is in the port's grid; and `FUN_001ff8a0` (D4:L65167), which sets it
when bits 0 and 2 are set, on a structure research 281 s4.3 reads as a HUD element, not a collider. So the level's
nodes the constructor builds are one-sided by this reading -- bounded as research 382 s8 ("Not settled") bounds it: an
instance's bit carried by the virtual copy (`FUN_00316e10`'s target unread), a writer not of that form, clutter's
`+0x80` (inferred, research 422 s2.5) and r0004's own patch nodes are not traced. Two r0004 patch nodes are among the
new walk-offs below (MP82 `r0004@0x2e7850`, MP6 `r0004@0x2db800`), and the capture below checks one. So the AI's centre
line is asked one-sided, as the player's records are. *Was* (6b07ba343d, the first build): two-sided, under which the new pick kept a
closed hull's far side met from inside after its floor-like deck (boats, traps, fallen trunks, chairs) -- the deep
review's proxy census counted 661 such lines moving AWAY from r0004 over six maps (502 on MP71, 70 on MP82).
*Built:* `Walker.glideAi` takes the records' pick (`SEGMENT_HIT_PICK_READING` 'nearest-passing', the player's records'
since SEGMENT-BODY 9c4154e32a) through `aiRecordHit`, with the falls' bypass, over the one-sided crossings
(`segmentHits(.., true)`). `glideAiProbePick.test.ts` holds it on synthetic hulls: one glide each (a floor-like plate,
then a bush's face, before a wall; the two falls; the jump's fall not one of them; a closed wedge's far side and a wall
met from its back, no hit; the nearer of two passing walls; the later of two coincident ones) and two escort walks at
the follower's game-frame move (65 u/s x 525/15734 s) -- up a 35-degree stair behind a 4-high lip beside a wall, where
r0001 let the hostage one frame (1.08) nearer the wall at the lip (1.75 off it, half its radius inside), and up a
45-degree ramp into a wall across its top, where r0001 took one more frame (2.17) toward it; `aiHull.test.ts`'s
coincident case is re-pinned to r0004.

**Codex C86's three (2026-12-15; reading, pending review; `agent/r4-glideai`, RED e41928a397, GREEN 3a1d8a496b).**
(a) *The response under the jump's and the knock's actions -- BUILT.* Under Jump launch and Jump fall (`FUN_0058d580`, ids
8 and 9, D4:L486308-486321), Jump land and Jump land hard (`FUN_0058d540`, ids 10 and 11, D4:L486290-486303) and the
knock's falls (`FUN_0058d660`) -- the flag at D4:L453705-453714 -- the original puts the displacement out by each kept
record's depth (`(end - hit) . n` under 0 added back along the levelled, normalised `n`, D4:L453773-453790) instead of
taking its part along the face's normal off (D4:L453791-453803). `glideAi` now does so under those actions
(`AI_PUT_OUT_ACTIONS`): a wall met head on holds the record's end on the face, so the body stops the line's reach short
of it. The follower glides on the floor under Jump land and Jump land hard after every touchdown (`match/src/
hostageFollow.ts` `step` -> `move` -> `Walker.glideAi`, and `shove`). *The landing's lifetime -- BUILT, with the
command's cut (the fresh review of 520cb5dadd, F1):* the body's Tick advances its action stack every frame (r0004
`FUN_00556050` -> `FUN_0057f580` at D4:L457158; r0001 `FUN_00550ef0` -> `FUN_0057a330` at D:L418454) for a body past its
returns -- `+0x105c` bit 6 clear (D4:L456765-456767), a controller (D4:L456775-456778), the controller's +0x10 answering
(D4:L456782-456785; `CSealCtrlAi`'s, r0001 `FUN_0056fd00`, only returns 1, D:L433519), not dead (posture 8,
D4:L456804-456806) -- so the follower's `physics` runs `Walker.clockAi` (the walker's clocks, nothing moved) each frame
the body is neither thrown nor in a traversal. And BEFORE that clock the Tick cuts the action on the body's stick: it
reads the stick (`FUN_005b5660`, D4:L456861) and, while the top action is the one the frame began with and CanInterrupt
allows (`FUN_0058d250`, D4:L486176-486238: past the clip's NoInterrupt; its AI branch, D4:L486197-486207, refuses only
ids 100, 99, 0x19, 0x13, 0x11 and one run-time id, so Jump land and Jump land hard stay cuttable), any axis past 0.1 cuts
it (D4:L456866-456895). An AI body's stick is its controller's command, copied in PreTick (r0004 `FUN_00557080`
D4:L457317-457319; r0001 `FUN_00551ec0` D:L418613-418615). So the follower's move asks `Walker.cutAi` with that frame's
command before its glide: the player's NoInterrupt table and phase test (`ACTION_CLIPS`, `pastNoInterrupt`, LATER 1710),
on the clock as the frame's `clockAi` left it -- Jump land (NoInterrupt 0) is cut on the first frame after the touchdown,
Jump land hard (0.35 of playback 1 x 19/20 = 0.95 s) once its clock passes 0.3325 s, the tenth game frame (the review's
"about 0.22 s" took 0.35 of Jump land's 0.632-s clip); the put-out then gives way to the projection. A STILL follower
(no command past 0.1) keeps the clip to its end. And the stick reaches the landing's own still test: `FUN_005b5660`
zeroes it while the body stays in the air (D4:L508006-508009) but not on the frame its probe finds the floor, where
the landing `FUN_005b52b0` (D4:L508117) tests it; the follower's airborne tick now carries its command
(`AI_LANDING_STICK_READING`, s3: the command its last frame decided, a game frame stale), so a soft landing while it
commands a move pushes no Jump land -- where the zero stick pushed it on every soft landing of a follower. *Was*
(7a8b171cef): always projected, and the landing stood on top at t 0 for the rest of the round (on the wire, and over
the cower clip, extraction.ts's cower gate); (3a1d8a496b): clocked to its clip's end but never cut, so a MOVING follower
put out for the whole clip (0.632 s, 0.9025 s) where the original cuts it and projects. Held: `hostageLandingGlide.test.ts`
(through the follower: a real touchdown from 130 u, Jump land hard, and from 2 u, Jump land; a shove into a wall stops
0.1 short where the projection stopped it dead; a still follower's landing off after its clip; a moving follower's Jump
land hard on top for nine frames, put out, then cut on the tenth and projected; Jump land cut on the first frame after
the touchdown; a soft landing while commanding a move pushes no clip). The knock's falls never reach the floor glide (a thrown body is ticked, a shove
refused), nor do Jump launch and Jump fall (airborne: `glideAi` hands the move to `move`). Not built: the carried
velocity's part into the face (`+0x1354`, D4:L453823-453829), which the follower sets itself each frame.
(b) *Built since F-A, above;* a node the r0004 patch ADDS takes `AI_LINE_PATCH_NODE_SIDES_READING` (s3): one-sided by
reading -- the 76 export functions that add the 105 nodes hold exactly 105 calls of `FUN_003343d0`, one a node (bit 1
cleared, D4:L236899; e.g. MP82's `r0004@0x2e7850` at D4:L190741, MP6's `r0004@0x2db800` at D4:L185794), and none of the
patch's eleven stores to `+0x80` sets it -- five bit-0 clears (MP1, D4:L186515-186531), four whole-byte copies between
level nodes (MP51, D4:L183837-183945), MP62's di2 from di3 (`FUN_002db3d0` D4:L185700) and g14_5's byte onto itself
(D4:L185495); the node vtable's +0x40 and +0x18 (`AddChild`, MP82's D4:L190790-190791) and their callees, read three
calls deep by the fresh review of 520cb5dadd, store nothing to `+0x80`; patch nodes are never instanced, so the instance
copy never reaches them. What stays open, and the capture that settles it, is the row's (s3). *Was* (dd89f353eb): "77
routines", "ten stores".
(c) *The collider's first crossing -- BUILT for the AI's line.* A collider whose node keeps `+0x80` bit 0 gives its
first crossing in its polygon order and no other (`FUN_002eff40` D4:L195767, D4:L195786, D4:L195863); `glideAi` now
reduces its one-sided crossings so (`collectorRecords`, shared with the look-ahead's `lookAheadHit`, which is unchanged)
before the pick. So a stair-like face first in a collider hides a wall later in the same collider, as in the original.
Held: `glideAiFirstCrossing.test.ts`. The player's own records still take every crossing (LATER 1712's remainder); the
player's body does not change here.
(d) the player's records read a polygon's material byte 0 as the table's first entry, the AI's as the map's
DefaultMaterial, where one function serves both; the bots' leg probe passes no DefaultMaterial (`navigation.ts` `clearBody`),
the follower passes the map's; (e) a lead, not read through: the look-ahead that follows the pick (D4:L453908-454057,
research 217 s2.9's) shows no controller test on its way in (only the slide speed `+0x1344` and a kept hit), and the
AI glide runs none -- whether an AI body takes it is owed a read (the jam before it, D4:L453837-453851, needs the depth
only the controller answering vtable +0x2c computes, so the AI never jams); (f) the whole pick runs only while
`+0x1061` bit 3 is clear (D4:L453590; r0001 D:L413402), which the AI controller sets while its goal is type 0x12
(D4:L472742-472748, D4:L472805) and PreTick clears in its else arm (D4:L457229); the port has no such suspended state,
so every glide picks (the deep review's F-D). *On the disc* -- two censuses, neither a test.

**The fresh review's census at 239ba0f84e** (its instrument: the head's own `segmentHits`, `surfaceMaterial` and
`Walker`, the maps' DefaultMaterial; reads/review-r4-glideai-239ba0f84e.md s2): every 4 u at one walkable floor per
traversable AI cell, 16 headings, the follower's game-frame line (65 x 525/15734 plus the reach 4.9). The base is the
lane base's glideAi (two-sided, r0001's pick), the head one-sided and nearest-passing, and r0004 is modelled as the
head's rule PLUS the per-collider first-crossing stop (item (c)). Against that model the head disagrees on 1,499 lines,
the base on 37,857.

| map | lines | changed | toward r0004 | away | neither | through a back face | back face -> its front twin, same t | new walk-offs |
|---|---|---|---|---|---|---|---|---|
| MP6 | 1,070,720 | 5,113 | 5,113 | 0 | 0 | 4,923 | 175 | 265 |
| MP52 | 3,187,296 | 10,799 | 10,799 | 0 | 0 | 7,330 | 3,425 | 1,100 |
| MP71 | 3,137,072 | 9,801 | 9,798 | 0 | 3 | 9,683 | 117 | 1,575 |
| MP82 | 3,898,240 | 6,296 | 6,292 | 2 | 2 | 6,060 | 227 | 253 |
| MP11 | 1,333,360 | 1,573 | 1,572 | 0 | 1 | 1,568 | 5 | 41 |
| MP53 | 6,786,096 | 2,787 | 2,786 | 0 | 1 | 2,777 | 0 | 83 |
| all six | 19,412,784 | 36,369 | 36,360 | 2 | 7 | 32,341 | 3,949 | 3,317 |

The 2 away and 7 neither are all the first-crossing class (item (c)). The 3,949 twin swaps are thin two-faced panels:
the front twin at the same t gives the same projection, so nothing changes. 64 lines newly stop and 15 lose a front
stop. 5,738 of the back-face lines start inside a closed owner (boats, crates, access boxes, MP82's bridges and fences):
mostly sample artefacts.

**The class a player meets: NEW WALK-OFFS at a raised floor's edge.** 3,317 of the 19.4 million sampled lines are new
walk-offs: a hostage glided straight at the face for 12 game frames now LEAVES ITS FLOOR, where the old pick slid it
along an outward-only lip, railing or wall at the edge of a raised floor (starts enclosed by the same owner excluded).
The largest: MP52 `g1116_16`, a raised block's outward-only side above its top at y 172 -- a drop of about 97 u (to y
75.6; up to 134 u in the sample); MP52 `wc1_1/g6009`, a walkway's side, 41 u (13.5 to -27.5); MP82's r0004 patch
barrier `r0004@0x2e7850`, 32 u; MP53's `basillica_model`, 85 u; MP6's second floor (`building_wc2/fl2di2`: the floor
ends about 4 u short of an outward-only wall, so the hostage leaves the floor and passes the wall's back to y 0); MP71's
rocking boats (`boat_rocker1`, `boat_rocker2`), their overhanging hulls met from beneath. NONE walks out of the playable
map: the out-of-map proxy lines inspected all drop to playable ground with traversable AI cells, and the three "void"
lines on MP52 meet a rising slope or a front wall behind the face. The port's player body already passes the same faces
on the same trajectories (the review's spot probes glided a player `Walker` from the same feet at `g1116_16`, the patch
barrier, MP6's second floor and MP53's basilica). This is the original's behaviour BY THE SIDE RULE AS READ -- NOT
CAPTURED: no capture shows an AI body passing a face from behind (LATER 1194's rig rows show r0004's own player body
passing a crate face from behind, the same type-2 path). It is the largest player-visible change of this row: an
escorted VIP on MP52 led along the block at y 172 now walks off its 97-u side where it slid along it before. The
walk-off flag glides one Walker with no AI-map correction, as the follower runs online (the follow tick writes the
correction bit 0); offline the correction may hold some of these.

**The lane's own census (f617356824):** every 4 u, 16 headings, each of a column's floors asked; its model the head's
own rule with no first-crossing stop, so "away" is nought by construction and it measures only the size of the change:
the base and the head differ on the traversable ground on 4,223 lines of 1.09 million on MP6, 15,249 of 3.23 million on
MP52, 10,948 of 3.18 million on MP71, 9,868 of 3.98 million on MP82, 1,853 of 1.36 million on MP11 and 3,588 of 6.90
million on MP53 (every walkable floor: 22,194, 75,017, 31,058, 30,901, 6,496 and 28,162). The pick's own share, the
first census (two-sided): 26, 6, 9, 21, 45 and 3 traversable lines with a one-sided list, 80, 31, 55, 47, 47 and 8 with
a two-sided one -- stairs' slopes (MP52's metal stairways, normal y 0.82; MP6's `building_wc2/di_stair_floor2`, 0.80)
before walls, steep ground (MP71's `g1124` before `building_really_small`; MP82's terrain), a fence top, water and boat
hulls.

**After Codex C86 (1), the lane's census at 3a1d8a496b** (a diagnostic, not a parity test -- since the fresh review of
520cb5dadd's F4 it is committed and re-runnable: `packages/match/test/hostageGlideCensus.devdisc.test.ts`, off unless
`S2U_GLIDE_CENSUS=1`, about 90 s for the six maps on the hub; re-run at 887881ee9a, after the landing's cut (F1), with the
same counts to the line, as F1 changes only a body under an action and the census glides fresh bodies: every 4 u, each of a
column's walkable floors whose AI cell is traversable, 16 headings, the follower's game-frame line; three glides replayed
on a Walker's own members -- the base (two-sided, r0001's pick), the head before C86 (1) (one-sided, every crossing) and
the head (one-sided, the collider's first crossing) -- the last checked against `Walker.glideAi` itself on 400 changed
lines a map, 2,400 in all, with no mismatch). Lines changed from the base: MP6 4,300, MP52 15,349, MP71 11,189, MP82
10,146, MP11 2,067, MP53 3,960 -- all toward r0004 as modelled, which is now the head's own rule, so "away" is nought by
construction. Lines C86 (1) moved: MP6 77, MP52 107, MP71 241, MP82 331, MP11 251, MP53 373, mostly a crossing at the
same point swapped for its collider's lower-indexed face. **The newly worse lines of the head before C86 (1)** (the base
and the model agree, that head did not): 30 in this sample, MP82 20 and MP11 10, none elsewhere -- each a terrain
collider whose first crossing in polygon order is floor-like and fails while a later face of the same collider passed,
so that head stopped the hostage where the original records nothing: MP82 (540, -23.67, 1840) heading 90, `terrain_46`
face 92 kept; MP82 (1140, 35.00, 1140) heading 315, `terrain_36` face 123; MP11 (804, 288.15, 1360) heading 90,
`land_52` face 19 (and its neighbours up that slope). They are the review's two "away" lines' class (counted there as
`newStopFirstCrossAway` on MP82, one floor per cell) -- settled: none at the head. **New walk-offs** (12 game frames
straight at the face from each line where a glide differs from the base, leaving the floor where the base did not;
starts inside a closed owner NOT excluded, so not the review's count): before C86 (1) 4,605, after it 4,642 -- MP6 297
to 306, MP52 1,440 to 1,457, MP71 1,599 to 1,604, MP82 998, MP11 109 to 115, MP53 162 -- 37 more, none fewer: a wall
later in a collider whose first crossing is a floor-like face no longer holds the hostage. What these counts are not
(Codex C86): proof that the original walks off -- they are port probes of twelve frames with no AI-map correction, and a
traversable landing cell is no route back to the escort, so where the reading is wrong a hostage could be stranded where
the original held it; nor bot falls -- the bots glide this line only in their scratch leg test, which refuses a leg
whose end is airborne (`navigation.ts` `clearBody`), so a walk-off there is a refused leg.

`hostageGlideStairs.devdisc.test.ts` holds two: MP6's indoor stair (the fixture) and MP52's `stairway_7` (the dev disc);
both faces are front faces at both spots and separate owners, so the cases hold under the one-sided query and the
first-crossing stop unchanged.

*Settles it running* -- three spots, the ledge first, as it is what a player meets:
1. **A ledge, MP52 `g1116_16`.** r0004, MP52 (an escort map): the VIP led so that it heads into the raised block's
   outward-only side from (3726, 172.46, 2522) on the block's top, direction (-0.71, 0.71) per frame in (x, z) (heading
   225 degrees from -z toward +x), its line meeting the face at about (3721.4, 179, 2526.6). By the reading the face is
   no hit: the move stays whole and the VIP walks off the edge and drops about 97 u (to y about 75.6). The base and the
   first build slid it along the side.
2. **An r0004 patch barrier, MP82 `r0004@0x2e7850`** (two quads facing out of a raised area; research 382's open item
   for r0004's own nodes): from (2066, 27.54, 1370), direction (0, -1), the face met at about (2066, 34, 1368.2). By the
   reading the VIP walks out and drops about 32 u. If the original holds it there, the patch node is two-sided (its
   `+0x80` bit 1 set) and the reading is wrong for r0004's patch nodes.
3. **The pick's own class, MP52 `stairway_7`** beside the wall `g2342_1`: the VIP heading about 45 degrees into the
   wall from (3592, -27.97, 2472); the wall kept on the frames whose record also crosses the stair's face nearer. MP6's
   indoor stair (`building_wc2`, from (1540, 40, 1656) heading 315) is its second spot.

Per frame, on the VIP's body: its position and whether it is in the air (`+0x105e` bit 5, as the jump's refusal reads
it); the frame displacement `+0xf44..+0xf4c` at `FUN_0054cf30`'s entry and return; the kept list at 0x66a450 after the
drop pass (its count, each entry's hit and record index); the record's own hits (`+0x34` the count, `+0x48` stride
0x20: the point, the polygon `+0xc`, the normal `+0x10..+0x18`, the collider `+0x1c`); each hit collider's `+0x80`
byte (bit 1: two-sided); the action id (`+0x534`, as `FUN_0057d220` reads it, research 404) and `FUN_0058d660`'s
answer. The reading holds at 1 and 2 if no record lists the outward face and the VIP leaves its floor at the edge; it
fails if a hit on the face is kept and the move projected along it. *Was:* a hostage beside a beached boat on MP71 (its
far side met from inside) -- withdrawn: it tests closed hulls met from inside, mostly the census's artefacts.

A synthetic open leaf begins0.8 units to one side of the centerline: the AI passes, while the player disc
is blocked. A wall spanning the line stops the AI through projection of its command; a coincident later
volumetric hit fails the test and leaves the wall listed before it kept (r0004, the paragraph above; *was* r0001's:
rejected after nearest selection, without substituting the earlier wall). These tests
hold the source distinction that was missing at Fish Hook's open hinge. The single physical Safety2
route now reaches extraction; all-map acceptance is recorded by the integration controller. Normal
orientation is the hull's one-sided test since row 7's F-A (above); model-level first-hit quirks still inherit the
scene segment reader's existing reading and are not claimed as an original running comparison. Non-grounded/special-animation body probes remain
outside this normal grounded controller tranche.


Hull review: AI collision is enabled by init `FUN_00573130` D:L434724-434725 setting ctrl+0x268
word to-1, with global RAM0x44d4d0=0xffffffff (gate D:L415042-415050). When all displacement components
are below0.0005, D:L415010-415018/415135-415149 uses actor facing rather than a tiny displacement's
direction. A regression covers this side-command case. Exactly stationary special animation/curve gates
at D:L415032-415055 remain within the existing special-body residual; this grounded movement API skips
an exactly zero command and does not claim those animation-dependent casts.

### AI contact-climb eligibility (reading, source-reviewed)

`FUN_00550ef0` D:L418119–418155 tests the current motion's looped flag0x40. For a looped ordinary
body (not hang/ladder), with no jump latch, `FUN_0057f2a0` D:L441293–441311 selects the AI branch
through controller virtual+0x30: AI vtable0x6693f0 points to `FUN_00575c40` (returns1). That branch
returns false when controller+0x172 bit1 is set, allowing `FUN_005b4b40`. The normal AI initializer
`FUN_00573130` D:L434754–434756 sets that bit; mode7 changes it according to its action flags at
D:L430842–430843, and leaving mode7 restores it at D:L431706. This is distinct from the player's
Action request at controller+0x170 bit2. Through `motionTableFromArchive`, `RUN/READERC.ZAR`'s
`motion.rdr` marks all three No_weapon locomotion clips (`civ_walk`, `civ_jog`, `civ_run`) looped.

The AI's virtual+0x34 points to `FUN_00544200`, whose RAM instructions return0. Thus contact dispatch
passes that gate at `FUN_005b4b40` D:L469655–469662, subject to the contact/facing tests, and calls
`FUN_005b2620` D:L468292–468514. The latter checks the required clips and contact's appflags; this is
not permission to climb an ordinary wall or mount every ladder. The ladder branch separately requires
AI action mode7 and a reservation (D:L468379–468409). Existing climb geometry/clip playback readings
are research313; the high-climb hang continues through the actual forward command (`FUN_00584390`
D:L443790–443811), not an invented Action press.

Physical diagnostic: Fish Hook Safety's remaining route meets the authored class4 surface
`worldmodel/climbwall/wall_climber_1` while grounded. Its top157.386 and body feet127.816 put it in
the high-climb band; it is not the automatic5..10 step-up. This observation identifies the missing
binding, but is not an original-game capture or proof of the full route.


The hang controller is distinct from ordinary route steering: `FUN_00567900` D:L429849 allows forward
acceleration for actor state4 even when the facing-dot gate fails. After command slew, `FUN_0056c550`
D:L431601–431607 clears side and turn and substitutes forward0.25 only when forward is exactly zero
(RAM0x6500e8). Transcription tests cover both the facing exception and the exact-zero fallback, preserving
nonzero negative commands. This is the original hang continuation, not a synthesized player action.

The room supplies its existing decoded SimClips through the extraction host at spawn and reset; missing
prerequisite clips leave contact climbing unavailable, rather than enabling fallback animation shapes.
The existing browser body snapshot fields carry the resulting traversal pose/blend. That transport is a
browser adaptation using the same encoding as player traversal and makes no original-wire parity claim.


`motion.rdr` raw record membership (Zar + parseRdr + rdrGet) gives NoTurn on `seal_climbcrate`,
`seal_climb_medium`, `seal_stand2hang`, `seal_hang2climbup`, and `seal_hang`; it is absent on
`seal_step_up` and `seal_climb_over`. Only those five suppress ordinary controller yaw during the
active clip. The explicit table is `HOSTAGE_CLIMB_READING`; it does not generalize the player's
older crate-only NoTurn reading to all climb clips. `FUN_00587e00` D:L445581–445593 reads the motion flag; its caller `FUN_00551ec0`
D:L418699–418702 clears turn when that check refuses it. The input-capture seam supplies the controller axes to the existing climb cut/resume
logic before each advance; normal player tick uses the same extracted assignment.


This entry covers normal grounded contact initiation. Airborne jump-grab entry, ladder reservations,
actor-contact suppression and special action-marker controllers remain in `FOLLOW_STEERING_PLACEHOLDER`.
HOLD clears navigation while an active body climb advances independently; the existing death path stops
stepping the body, and dead snapshots suppress traversal fields so the death animation is not overridden.
Round reset constructs a fresh driver and clears its pose. Unit tests cover HOLD body advancement and
snapshot death/reset lifecycle separately from the all-map physical route fixture.


The six entry motion types are0x21 Stand->Hang,0x2c Stand->Ladder,0x2e Climb off ladder,0x2a
Climb crate,0xbb Climb medium and0xba Step up (the last two read from RAM0x3dec90/0x3dec80;
research313 section1.2 maps the anim-set names). A separate **browser missing-data adaptation**
requires the hang, hang-up, hang-jump-down and climb-over playback roots/metadata before binding this AI driver.
This prevents the player's legacy fallback-shape facility from fabricating an AI continuation. It is
not an additional original gameplay eligibility rule: the original's missing-motion transition leaves
the prior top through `FUN_00588bc0` D:L446077–446094. Complete disc packs pass both checks.

Active climb advancement consumes this frame's controller commands before the body driver. Its allowed
turn reaches the existing `Walker.stickCut` test; NoTurn clips supply zero turn. When the climb's
NoInterrupt cut returns ownership to ordinary movement (`FUN_00550ef0` D:L418172–418203; research313),
the follower consumes the already computed movement command in that same frame, skipping a second
contact-climb dispatch from stale hits. Regressions pin command order, turn-only cut input and immediate
movement ownership handoff separately from clip playback.


Review corrections: when hang-jump-down releases body ownership to an airborne fall, gravity runs in
the same frame and continues while the fall pose remains active (existing Traversal hangDropFall / Walker
fall contract, research86). That path uses only hang-jump-down, not an additional traversal landing clip;
its root is included in the separate browser readiness guard. HOLD/rescue physics publishes the driver's
yaw as well as its feet, so an active climb's steer is not frozen in snapshots after navigation stops.
The same raw motion-record audit finds NoTurn absent on `seal_hang_jumpdown`; the controller's turn is
therefore not suppressed by that flag during the drop clip.


## 10. Occupied actor probes and short command suppression

HF-ACTOR, **reading, independently source-reviewed**. `FUN_00569aa0` D:L430132–430162 scans the existing neighbor
list for the first live class2 actor whose retained navigable x/z matches the occupied probe cell, ignoring
map bits. AI ctrl+0x265 bits0/1 exclude that candidate; player controllers do not use those flags.
`FUN_0056a130` D:L430347–430349 clears a missing/self resolution. A bit32 cell is never itself an actor handle.

The route consumer `FUN_00567900` D:L429617–429635 registers type1 only when no map obstacle was returned,
actor resolution succeeds, and `DAT_0066b2c8` is zero. The supplied `spawn_pcsx2.rdram` byte is zero;
`HOSTAGE_AVOIDANCE_READING.actorProbeDisabled=false` records that snapshot default. **Its mutable producer is
unread**, explicitly retained in `FOLLOW_STEERING_PLACEHOLDER`; it is not identified as a network flag.

`FUN_00602b20` D:L512274–512322 gates probe contacts. The caller passes25 (`RAM0x651028`) below225
(`RAM0x651030`). For non-AI targets either actor's full3D speed squared must be strictly greater than50
(`RAM0x651020`, helper `FUN_0050e3d0` D:L380666–380669), and source stance must be below2. AI targets
refuse when prone (stance2) or in Yield state3 targeting the source. Source body105c bit7 set with105d bit0
clear refuses either case. `FUN_00573130` D:L434883–434914 sets that refusal for team10000000, but sets it
for escortee team80000000 only offline. The normal online hostage teamC0020000 therefore does not acquire
it there. Section12 supplies live normal-route Yield identity. The ctrl265 exclusion producer remains absent; it does not become
an invented generic alert default. The read-only actor interface preserves those distinctions for source tests.

`FUN_00558440` D:L421737–421768 and `FUN_00557f60` D:L421509–421544 retain hull4 > map2 > actor1 priority.
Same-type contacts add weight and reset missed frames. Same actor physical contact clears the probe flag.
A changed actor identity explicitly resets type to0, replaces time/cell/identity/weight/probe, and does not
restore type1 in this branch (D:L421746–421755); the next accepted event can establish type1 again.
`FUN_00556370` D:L420724–420742 clears a dead/non-class2 target. Existing five-frame decay applies.
Actor records never enter the type2/4 map-recovery branch.

`FUN_00567900` D:L429626–429635 zeros all controller axes only while the actor event is fresh (missed
frames0) and accumulated weight is strictly below1. This is not an elapsed one-second timer. The follower
retains its route and resumes ordinary steering at weight1. `FUN_005483d0` D:L413930–413938 suppresses
AI-map correction and its map event while the event byte's low bit is set (type1); map2/hull4 do not suppress it.
Physical hull handling and body gravity remain active. Departed/dead actor identity releases the record.

Extraction supplies real player and hostage identities, velocity and last navigable cells on every game frame,
including a fresh binding after round reset. Missing player velocity is omitted rather than guessed. The
actor resolver consumes supplied order. **Exact original ordering is still a placeholder**: `FUN_002a0a10`
D:L145892–145987 maintains a global-roster-derived neighbor list, computes full3D distance squared, and
conditionally resorts a prefix on inversion/cutoff tests. `FUN_002a12e0` D:L146192–146307 uses insertion
sort below21 entries and a rotating-pivot quicksort above. The room currently supplies player then hostage
roster order. Multiple eligible actors in one cell can therefore select differently; no uniqueness filter or
unread nearest-actor rule is substituted. This remains in `FOLLOW_STEERING_PLACEHOLDER`.

Transcription tests cover identity/liveness/exclusion/map-bit handling, ordered selection, strict velocity,
stance/Yield/refusal gates, event priority/reset/decay, weight1 boundary and correction suppression. A synthetic
Extraction regression puts a moving player into an already planned route and removes it, exercising real
occupancy/identity binding. The four-map traversal fixture now stamps both physical bodies and provides their
live actor identities; its results are recorded separately by the controller.

**Still owed:** physical character sweep/contact production (`FUN_0054f7e0` D:L417415–417648), delayed
non-route Yield and physical actor response (`FUN_00557190`), exact neighbor ordering,
and the global disable producer. Short probe suppression is not a claim that actor avoidance is complete.


HF-ACTOR fresh-review corrections: the room roster includes the source body for eligibility data, but the
resolver excludes self **before** selecting a matching actor. Original neighbor construction excludes self
at `FUN_002a0a10` D:L145910; otherwise a source earlier in the roster could hide a valid same-cell target.
Zero controller axes do not zero or freeze an existing lateral velocity perturbation. `FUN_0056fd00`
D:L433132–433169 decays it and copies it to the body input, and `FUN_0054d9a0` D:L416463–416467 adds it
independently of the controller's movement axes. The short actor stop runs decay only (no new route correction),
then applies the remaining velocity physically. Regressions distinguish a blocked same-cell lookup and a
frozen perturbation from the original behavior, including decay to zero before normal route steering resumes.


## HF-SPECIAL: recovery lifecycle and endpoint replacement

**Reading, independently source-reviewed.** `FUN_005f6550` D:L506059-506068 constructs state16 with vtable
0x669ba0. Supplied spawn RAM binds +8 to `FUN_00604490`, +0x10 to `FUN_00603950`, and +0x38
to `FUN_005553d0` (instructions at 0x5553d0/4 return1, permitting obstacle handling).
`FUN_005f6fa0` D:L506385 dispatches the lifecycle callback; push sends event0
(`FUN_005f7ee0` D:L506856-506860), pop sends event1 (`FUN_005f7c40` D:L506750).

Entry clears the obstacle record, elapsed time and reentry count, and clears controller+172 bit1;
exit sets that bit (`FUN_00604490` D:L513029-513040). This suppresses new normal grounded contact
climbs during recovery, without cancelling an active body clip. Its `FUN_00567840` command reset
(D:L429347-429355) clears axes only; it does not clear the separately decaying lateral perturbation.

Obstacle handling precedes the state tick (`FUN_0056de10`, PreTick, calls `FUN_00556370` then `FUN_005f55e0`,
D:L432512-432513; `FUN_0056e9d0`, cited by the port, is an address inside it, not a function). A refused push of
state16 while that state is already top increments its counter (`FUN_00556370` D:L420831-420849). That branch jumps to
D:L420887 without clearing the contact record: a persistent qualifying event can increment on successive controller
ticks, not only on a new contact edge. Before dispatch, `FUN_00603950` D:L512758-512761 exits when the counter is
strictly greater than integer15 (RAM0x651010, recorded in `HOSTAGE_AVOIDANCE_READING.reentryLimit`). Exit preserves a
still-active direct movement request, as the existing case1 does; a new recovery entry starts a fresh budget.

Phase5 first requires a nonempty completed controller route and saves its original final destination
(`FUN_00603950` D:L512876-512885). Equal navigable actor/saved-endpoint x/z ends recovery without
requesting a path (D:L512894-512899). Otherwise a stored endpoint outside soil0/8/9/10 uses the
existing saved-pair request and single-endpoint fallback (D:L512908-512928). A missing or blocked
endpoint instead clears the old controller route and requests a replacement to the original final
destination (D:L512931-512945). `FUN_005628f0` D:L426989-427000 clears that route;
`FUN_005623b0` D:L426838-426848 succeeds without travel for equal x/z, otherwise requires a
traversable target and a successful request (D:L426850-426871). The replacement must not prepend
itself to the blocked old tail. The request is answered by the room's sliced planner queue, phase6 waiting while
it is pending (research 333 §6, 2026-10-18; was: "Request/adoption remain separate ticks under the existing
synchronous planner adaptation"); failed replacement leaves the old route cleared and exits recovery.

`hostageRecovery.test.ts` isolates source-state transitions: five initial failures and two passing
controls, then eight passing tests including fresh-entry reset/axis preservation. Combined focused
Follow/Avoidance/Actors/ExtractionFollow verification: 79 passed, zero skipped. These unit and dev-disc
checks are separate from the completed integration four-map physical rerun recorded in the HF plan; no original runtime capture
comparison is claimed. State2/3 reachability, special action dispatch and delayed actor yielding remain
outside this tranche. The full original controller's stance-transition scheduling is not added here.


HF-SPECIAL review correction: preserving the perturbation value alone froze body motion on recovery
entry/wait ticks and omitted it from direct movement. `FUN_0056fd00` D:L433132-433169 updates that
independent perturbation each controller tick; `FUN_0054d9a0` D:L416463-416467 adds it after command
movement. Control early returns now decay/apply it once; direct movement adds it to commanded strafe.
Normal route and actor-stop paths retain their existing single update. Active traversal retains body
ownership, including the existing same-tick release path. Three physical synthetic regressions pin
entry/wait/direct displacement (3 decays to2.4 at1/30s, moving0.08 units); the old preservation assertion
was corrected. RED: four failures/seven passes; GREEN combined focused suite:82 passes, zero skips.
This correction is reading, independently source-reviewed PASS (high) at 8b6f95f6d; the reviewer ran 90 tests (82 server and 8 viewer climb), zero skipped. No original-running comparison is claimed.


## 12. Delayed normal-route probe Yield (reading)

Fresh review of f9cd76206: PASS (high), 141 focused tests passed, zero skipped; source ranges and RAM constants independently re-read. Integration and browser acceptance are separate records in the HF plan.

`FUN_00556370` D:L420744–420819 distinguishes probe-origin type1 events from physical contact.
After the strict age>0.1 gate, a probe waits strictly past `1*max(forward,side)+3*(1-max(forward,side))`
before requesting state3; physical contacts retain their separate unresolved handler.
`FUN_00602270` D:L512098–512265 uses horizontal velocity dot>0.5 for a random [0,1) wait,
otherwise normal completed route mode3 requests a perpendicular detour. Success waits0.5;
failure waits U*1.5+0.5. Its rear/moving/aligned branch remains phase0 (RAM66bbb8=0).
`FUN_00601f80` D:L511932–512036 decrements phase4 on the entry tick and exits on dead target
or timer expiry. `FUN_00602d10` D:L512327–512365 clears the contact record on exit.
The entry contact selects movement mode4 for that tick only (`FUN_0056de10` D:L432512–432578; 0x56e9d0 is an address inside it). Subsequent phase4 ticks retain movement mode3: route steering executes the detour while FOLLOW decisions stay suspended. Independent body perturbation continues on the entry tick as section11 requires. Contact velocity is the incoming body velocity, before the browser physics wrapper can overwrite a grounded sample with zero.

`FUN_00524170` D:L391986–392119 drops a head matching the other actor's raw x/z,
then tries perpendicular world rays in positive/negative order with radius3*10.
`FUN_00524660` D:L392125–392158 accepts the first candidate with both travel legs valid,
and stops only when a failed sample's distance is above the limit, radius x 10 = 30 (the callback continues while
it is at most the limit, D:L392069, D:L392135-392148), so not at exactly 30 *(corrected 2026-11-24, NC-3 r108; was
"stops at failed distance>=30")*. `FUN_00537400` D:L403005–403307 supplies changed-cell sampling.
`FUN_00197728/00197740` D:L14514–14535 uses unsigned32 seed and 64-bit LCG
multiplier0x5851f42d4c957f2d, increment1, high31 output; the float transform uses2^-31.
The room shares one Yield stream; it does not claim the original global stream's call order.

Still in `FOLLOW_STEERING_PLACEHOLDER`: non-route Yield modes, physical actor collision/response, mutable phase0 default-wait producer, exact actor roster order.
No original-running trace was taken; focused transcription tests are not capture parity.

### Normal-route stationary-actor point advance

Reading, independently source-reviewed at f9cd76206: `FUN_00556370` D:L420744–420795 runs after strict age>0.1,
requires target full-vector speed squared<=25 (`FUN_0050e3d0`, RAM64ffa0), and
compares target retained navigable x/z with the current route head at Manhattan<=1
(RAM650500), ignoring map bits. `FUN_005fd620/005fd460` D:L509684–509770 resolves
that head and its world point. `FUN_00524d00` D:L392350–392366 pops exactly one;
`FUN_0056c080` D:L431277–431329 resets the segment start to the popped point and
projection progress. The mode3 branch leaves the response flag clear, so the later
probe Yield or physical response still runs. This is not final-goal arrival.

The Yield velocity is actor+0x38 (`FUN_00602270` D:L512091–512105), exposed from
Walker's physical velocity for self and hostage actor views. Snapshot displacement
includes positional AI-map correction and must not become this velocity. Tests
separate a moving body's zero snapshot from a correction-only nonzero snapshot.


The stationary-actor head advance also runs during an existing normal-route Yield wait:
`FUN_00556370` D:L420744–420795 has no state3 exclusion, while phase4 preserves
movement mode3. The stopped entry tick writes zero physical horizontal velocity when
its independent perturbation is zero (`FUN_0054d9a0` D:L416463–416467), without
moving or invoking correction. Airborne and active clip velocity remain body-owned.


## 13. Placeholders

| Name | Status | Evidence needed |
| --- | --- | --- |
| `HOSTAGE_YIELD_SEED_PLACEHOLDER` | placeholder | Explicit seed1 for the room's Yield-only stream. Read original room seeding and all shared RNG consumers; compare a call trace before claiming original random timing. |

## 14. Readings: the follower at an action cell (DF-10, 2026-11-08; reading, DF-10's review PASS WITH FINDINGS, medium)

**CORRECTED 2026-11-12 (research 418; the binding MEASURED, research 404 s30, n = 1):** this section's conclusion that
no marker binds an action on the EXTRACTION maps ("every marker id is 0xffff after the load",
`FOLLOW_ACTION_BIND_PLACEHOLDER`, retired 2026-11-18 by LATER 958) does not hold. The binder `FUN_002a8140` writes each door marker's action id AFTER
the reset, in a block the decompiled text lists as unreachable (read twice from the bytes, research 418 s22.10), and
on MP71 the six door markers were read on the running original holding ids 1, 3, 4, 0, 2, 5. So the placeholder
settles as BOUND; what a following hostage does at a shut door is still a reading (research 418 s22.11, s22.13; LATER
958). In r0004 the action object's id is at `+0x40`, where this section's `+0x3c` is r0001's (research 417 s20.8). The
text below is kept as it was written.

DF-10 asked what the original does when a FOLLOW hostage meets a shut door (DF-10's row; the readiness report's
Fish Hook nav-ai line). Read in `FUN_00567900` and, where the decompilation lost the jump, the retail ELF
(`game/disc/socom2_game.elf` under `SOCOM_PC_ROOT`) disassembled at the addresses below:

- **The dispatch.** When the route point's cell carries an action and is not the last point, the follower reads the
  cell's marker (`FUN_0052d8b0`) and jumps through the eight-entry table at 0x65c990 by the marker's type, its u16 at
  +6 bits 7-11 (the marker word's bits 23-27; D:L429545-429551, the jump at 0x567c40-0x567c54). The table reads
  `[0x5682c0, 0x567ee8, 0x5682c0, 0x5682c0, 0x567ce8, 0x5682c0, 0x5682c0, 0x567c60]`; a type of 8 or more branches to
  0x5682c0 before it (0x567c34-0x567c38). 0x5682c0 is the plain steering (research 200 §3.1, which named type 1
  WINDOW; MP71 places type 1 at its doors, below).
- **Type 1, 0x567ee8-0x567fb4.** The marker's action id (word bits 4-19) is looked up in the map's action list
  (`FUN_002b4d80` D:L157171-157185, matching each action's +0x3c, the action's load index: D:L157310). No action:
  plain steering (0x567efc). `$s0` zero: plain steering (0x567f04; its meaning not transcribed). The action's valve
  (+0x18, then its u16 at +4) nonzero: plain steering (0x567f0c-0x567f14). Zero: `FUN_005f5c00(actor, 0xb, 0 or 3)`
  (0x567fa8-0x567fb4; the 3 when the stack's top is a CAiSAction below sub-state 5 on another action, 0x567f1c-0x567fa0), a push of AI state 0xb. The factory
  `FUN_005f6550` builds 0xb at D:L506016-506025 with vtable 0x669660, whose type record (0x6628b0) names
  **CAiSAction** (string 0x662890); `FUN_005f0180` (D:L502697-502761) aims it at the action. The gate `FUN_005f5cd0`
  (D:L505594 on) admits it on a FOLLOW stack [9, 0x17]: the allowed-next masks' AND 0x1ffffdfe & 0x190f4bc0 = 0x190f49c0
  keeps bit 11 (`AI_STACK_MASKS_READING`).
- **The second push, D:L429523-429540** (DF-10's review F1, 2026-11-09, `agent-mail/evidence/mega/REVIEW-DF-TASKS-AND-BATCH.md`; filed, not yet built): before the table, for a marker of **any type but 4**, a bound
  action whose valve reads **1** pushes the same CAiSAction, `FUN_005f5c00(param_2, 0xb, 0)`. Live: the markers bind at
  load (the correction above), and this branch is the shut-behind block, research 428 s3 (`HOSTAGE_DOOR_SHUT_BEHIND_READING`,
  not built: its save gate three held on every recorded run, research 428 s1); `followActionDispatch` does not model it.
- **What MP71 carries** (the repository's AI reader over `RUN/MP71.ZDB` `AIMAPS.MPS`, dev disc): six markers, all type 1
  and all id 0xffff -- base map (238,45), (251,65), (223,83), (217,65); `tophost` (10,4), (15,24) -- one at each of the
  six `DOOR` records (`actions.rdr`: six of type code 0, then six of type 8 -- the three access points and three planks of research 175 §5.4). MP6 places one type-0 marker
  at cdoor1 (id 0xffff); MP10 and MP11 none.
- **The binding.** The AI maps' load sets every marker's id to DAT_0065ab30, which the ELF holds as 0xffff
  (`FUN_0052bb70` D:L395962); actions take ids 0, 1, ... as they load. So no action answers a marker and the type-1
  handler steers: **a FOLLOW hostage at a shut door neither presses nor waits on it; it walks its route into the
  leaf, whose collision stops it** [SUPERSEDED 2026-11-12/18: the binder writes the ids after this reset (the correction
  above); the port uses the door since LATER 958, research 428] -- the port's behaviour since HF (§2's former "Followers never activate doors", corrected NC-3 r24; the MP6 jail
  door case in `hostageFollow.test.ts`). No writer of an action id into a marker was found in this read, and the case
  that one exists is strong (the fresh review, 2026-11-08): `FUN_0052daa0` -> `FUN_00530bd0` (D:L398970) finds a marker
  **by action id** (word bits 4-19) and is called from eight sites -- D:L157540, 435268, 450957, 489120, 500391, 500463, 500548, 502723, the last inside
  `FUN_005f0180`, the function that aims CAiSAction -- beside `FUN_002b5760` (D:L157531-157546, a callback each action
  registers). If every marker stays 0xffff, the call sites still run but their success arms are dead in retail: the
  lookup `FUN_0052daa0` returns 0 when no sub-map answers (D:L397149-397150) and `FUN_002b5760` then skips its write
  (D:L157541-157545) *(corrected 2026-11-24, NC-3 r123; was "all of them are dead code")*. Hence `FOLLOW_ACTION_BIND_PLACEHOLDER` (retired
  2026-11-18: bound, the correction above), not a reading: the settling read is a writer outside the `& 0xfff0000f | x << 4` idiom this read searched (a u16 store
  at the marker's +4 or +6, say).

| Name | Kind | What it means; evidence to settle it |
|---|---|---|
| `FOLLOW_ACTION_CELL_READING` | reading (DF-10's review, `agent-mail/evidence/mega/REVIEW-DF-TASKS-AND-BATCH.md`) | `match/src/hostageFollow.ts` `followActionDispatch`: type 1 with a bound action whose valve is 0 pushes CAiSAction (0xb); any other table type, no bound action or a nonzero valve, plain steering; types 4 and 7 (0x567ce8, 0x567c60) unread. Disassembly 0x567c28-0x567c54 and 0x567ee8-0x567fb4, D:L429545-429551, D:L157171-157185, D:L506016-506025, D:L502697-502761. Unit-tested on synthetic words; dev-disc on MP6, MP10, MP11, MP71. Settles: the `$s0` test at 0x567f04 transcribed. |
| `FOLLOW_ACTION_BIND_PLACEHOLDER` (retired 2026-11-18, LATER 958) | retired | settled BOUND (research 418 s22.10, 404 s30); built in match `hostageDoors.ts` `bindDoorMarkers` (research 428 s4). The text that follows is this section's first reading, kept: `markerAction`: a marker binds the action whose load index equals its id; on the four EXTRACTION maps every marker id is 0xffff after the load (D:L395962), so none binds and the follower steers into a shut leaf. Against it: `FUN_0052daa0` -> `FUN_00530bd0` (D:L398970) finds a marker by action id from eight sites (D:L157540, 435268, 450957, 489120, 500391, 500463, 500548, 502723; the last in `FUN_005f0180`) beside `FUN_002b5760` (D:L157531-157546), all dead in retail if no marker binds. Settles: a writer of an action id into a marker outside the `& 0xfff0000f | x << 4` idiom (a u16 store at +4 or +6) found in the code, or a memory read of MP71's marker table (sub-map 0's list at +0x100, 40-byte records) on a running console after the map loads; a capture of a led hostage at MP71's door_ft_2 shut (H131's session). A settler also carries the second push (D:L429523-429540: any marker type but 4, the bound action's valve 1 -> `FUN_005f5c00(param_2, 0xb, 0)`; §14, DF-10's review F1), which `followActionDispatch` does not model. |

The room needs no change for it: on every retail Extraction map the dispatch answers plain steering, which the
follower already does. [SUPERSEDED: the markers bind at load; the room's follower uses the door since LATER 958, research 428.] DF-10's other cases pin readings already filed (research 175 §3/§5.4, 190, 237, 239) on MP71
and add no constant: the room's two zones (`roomExtraction.test.ts`, `extractionLayers.test.ts`: the shared edge
x 1299.579 under half-open membership -- column 133 Safety2's, 134 Safety's -- and **no** stored cell of `tophost` or
`topboat` over either rectangle, so 175 §5.4's top-floor lookalike cannot arise on the disc), the two type-6 marks at
the centre cells (197,177) = (1934.58, 49.26, 1721.81) and (122,139) = (1184.58, 45.58, 1341.81)
(`hostageMarks.test.ts`), `cuesOf('MP71')` with every id 7100-7113 it names filled from `mp71LOC`
(`roundCues.test.ts`; 7104 and 7106, the elimination lines, the page posts from `eliminationLines` in the same
words), and the eight emitters -- `doggy_ruff1-3` on `dog1-3` (`~DIST_DOGS`), `chimes_ring1-3` on `chime1-3`
(`~WIND_CHIMES`), `ocean_waves1-2` on `ocean1-2` (`~WATER_LAPPING`) -- on placed nodes, every bed and emitter sound in
`MP71_am.bnk` (`audio.test.ts`). Evidence: unit and dev-disc (the disc as `SOCOM_DISC`; MP71 is not a committed fixture
until DF-2), no browser run, no capture.

## 15. The leader's cell the follow tick reads (LEADER-CELL, 2026-11-25; reading, pending review)

`FUN_005fb1c0` copies the leader's body +0xe8 to the follow state's +0xc0 (D:L508620; the +0x4e8..+0x4f0 copied just
above it, D:L508615-508617, is a direction vector from `FUN_005fc970`, not a cell). +0xe8 is the field `FUN_005b7ba0`
(the body's AI-map update) writes only when the raw cell's soil is navigable (D:L471318; the raw cell goes to +0xe4,
D:L471283). So a follower reads its leader at his LAST NAVIGABLE cell. The port had located the leader's
feet raw each tick and ended the tick when that found no cell, so a leader standing on a spot with no cell (off the AI
map, mid-drop) froze his followers before the follow state machine and its 2.5 s retry (`FOLLOW_RULES_READING.retry`)
ran. Built in `match/src/hostageFollow.ts` (`leaderLocation`), held by `match/test/hostageLeaderCell.test.ts`. Named
differences: (a) the original keeps the field on the leader's body, updated every tick; that +0xe8 holds a cell from
his spawn on is an INFERENCE (no first write found), not a read. The port keeps it per follower, refreshed only on that
follower's ticks (stale after the leader moved unfollowed); BEFORE a follower's first navigable sighting the port reads
the leader's RAW cell, a port-only stand-in; and a leader with no cell at all (off the AI map) before that first sighting
still ends the tick, as before (the fresh delta review of a374410f02, 2026-11-27; LATER 1629 owes the raw-cell case a
named test); (b) the original rewrites +0xe8 only when x/z changed or the forced bit +0x1061 is set
(D:L471284-471286, D:L471309), the port on every navigable sighting (differs only for a same-x/z cell on another
sub-map). The call site of `FUN_005b7ba0` for a player body is not read (no direct caller in the export). Found by the
FISHHOOK-HOSTAGE-DROP read
(agent-mail pilot/shots/fishhook-hostage-drop-read.md).
