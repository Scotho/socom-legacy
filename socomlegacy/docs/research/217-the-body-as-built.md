# 217 -- The body as built: stance gates, probes, the peek, the bodies (web sprint 28)

- Date: 2026-10-05 (web sprint 28). PF-15 writes §1, §5 and §6; PF-16 (§2), PF-20 (§3, its §6 rows) and PF-21 (§4, its §6 rows) add theirs.
  PRONE-TILT (2026-10-31, the gameplay lane) adds §7, its §6 rows and a note in §2.5.
  SEGMENT-BODY (2026-11-02, the gameplay lane) adds §2.9 and its §6 rows, and resolves `WALL_DEEP_REVERT_READING`.
  LEAN-HIT (2026-11-08, issue #752) adds §3.6 and its §6 row.
- Status: **reading, pending review.** Every value below is a read of the decompilation (`D:L<n>` of
  `socom2_game.elf.decomp.c` r0001) or of the disc through the port's own parsers; nothing here is a capture. Research
  180 grades several of these PROVEN or STRONG; under AGENTS.md a source read is a reading until reviewed (research 206).
- Sources: research [180](180-c2-movement-body-camera.md) §1.3, §1.5, §1.9, §4 item 2 and V1 §8.3 (the gates, the
  headroom's foot); [86](86-traversal.md) §7.2 (the port's names before this sprint); [79](79-weapon-table-and-fire-point.md)
  §3 (the M4's `firepoint`); [193](193-m2-mp-net-replication.md) (the controller's vtable +0x34 is `IsRemote`);
  [211](211-the-weapon-swap-by-state.md) §6, §7 C3, §9 and [206](206-verification-overrides-and-the-waves-close.md)
  §1.2-§1.3 (PF-39).
- Code: `packages/viewer/src/mover.ts` (`Walker.changeStance`, `stanceRefused`, `proneRefused`, `crouchRefused`,
  `headroom`), `packages/viewer/src/net/moverSim.ts` (the dive's comment); the shared gate table
  `packages/viewer/test/helpers/gateTable.ts` with its two runners, `packages/viewer/test/bodyGates.test.ts` (the
  page) and `packages/central/test/roomGates.test.ts` (the room) -- ruling PF.R35.

## 0. The answers

| question | answer | source |
|---|---|---|
| Which gates `FUN_00552ec0` applies | prone from stand or crouch: an obstacle near refuses it; crouch from stand or prone: an obstacle near refuses it, and from prone the headroom to the feet + 12; stand from crouch or prone: the headroom to the feet + 19 | D:L418914-419016 |
| Who is gated | every body but a remote one: the controller's vtable +0x34 (`IsRemote`) skips the casts and passes the headroom (D:L418970-418986, D:L418997-419006; `FUN_0054d620` D:L416260-416266) | research 193 |
| The crouch gate's reach | `FUN_0054d620(|v| x 1.2, 7.0, step_height x 1.2)`, from prone `|v| + 0.5`; `|v|` is the horizontal length of `actor+0x14b0`, the `firepoint`'s offset from the feet -- not a speed | D:L418958-418964; D:L493889 |
| The headroom ray | from the hips (`actor+0x304`) + 2 straight up to the feet + 19 (mode 0) or + 12 (mode 1) | `FUN_0057efe0` D:L441190-441245 |
| The ray's foot in the port | the stance's idle hips + 2 on both ends: 7.504 crouched, 4.168 prone (`HEADROOM_HIPS_READING`) | 180 §1.5, §8.3 |
| The dive | asks no gate: the full press runs `FUN_0057e540` itself | `FUN_00594cf0` D:L453386-453390 |
| The wall probes (PF-16) | the class's level probe at the feet + 6.5 (r 3.5) standing and crouched, + 3.0 (r 8.0) prone along the travel, and the head line at the head + 2 | `FUN_0054aa30` D:L415110-415459 (§2) |
| A refused request | headroom refusals drop it (`actor+0x374` back to the stance); obstacle refusals keep it and ask again each tick; the port drops both | D:L418991, D:L419011; `FUN_00552d60` D:L418875 |
| PF-39 | closed in sprint 25; two questions stay, note only | 211 §6, §9 |

## 1. The stance gates and the headroom (PF-15)

### 1.1 `FUN_00552ec0`, transcribed

`FUN_00552d60` (D:L418867-418912), the per-tick applier, asks `FUN_00552ec0(actor, actor+0x374)` -- the requested
stance -- and on a yes plays the change: `FUN_00581660` (prone; or the dive `FUN_0057e540` when the controller's +0x30
says so and `FUN_00584b00` passes), `FUN_00581990` (crouch), `FUN_00581dc0` (stand). The gate (D:L418914-419016), after
its entry tests (an action flag 0x40 or `FUN_00588080`, not `FUN_00579ea0`, the state word `+0x174` not 7), by the
request:

- **2, prone** (D:L418930-418946): refused while action 0x11 plays (`FUN_00577e40`); from a state other than 2,
  `FUN_0054d620(11.2, 8.0, step_height x 0.5)` finding an obstacle refuses it and clears the contact
  (`FUN_005b0bb0(actor, 0)`); then a local body in water over 2 is refused (`FUN_00584c10`); yes from stand or crouch.
  The port: `PRONE_GATE_READING` (PF-05, research 86 §7.2), `Walker.proneRefused`.
- **1, crouch** (D:L418948-418993): refused while action 0x19 plays; from stand (0) or prone (2),
  `FUN_0054d620(reach, 7.0, step_height x 1.2)` must be clear, with `reach = |v| x 1.2` from stand and `|v| + 0.5` from
  prone (D:L418958-418964); then `FUN_005857e0` (the held item's class and water over 8.5) must pass; yes from stand;
  from prone, yes when `FUN_0057efe0(actor, 1)` -- the headroom to the feet + 12 -- is clear (D:L418987), else the
  request is dropped (`actor+0x374 = actor+0x174`, D:L418991). The port: `CROUCH_GATE_READING`,
  `CROUCH_GATE_REACH_READING`, `Walker.crouchRefused` and `headroom('crouch')`.
- **0, stand** (D:L418995-419013): refused while action 0x13 plays; from crouch or prone, yes when
  `FUN_0057efe0(actor, 0)` -- the headroom to the feet + 19 -- is clear (D:L419007), else the request is dropped
  (D:L419011). No obstacle cast. The port: `headroom('stand')`.

`FUN_0054d620` (D:L416194-416363) is one caster for both obstacle gates: from the feet + its third argument, a segment
`ahead` along the facing (the actor matrix's row +0x20 negated) and one `behind` against it, cast together by
`FUN_005ab590` (D:L464473). The port's `Walker.obstacleNear` is that, level and against the mover's walls that
`FUN_005ab590`'s material filter counts (LATER 2134, `stanceGateMeets`, D:L464532-464548), as `PRONE_GATE_READING` already was. The action refusals (0x11, 0x19, 0x13) and `FUN_005857e0`'s item class are not
modelled (the port's water fallback, `Traversal.stanceFor`, stands for the water halves).

### 1.1a The filter's penetration clause, not applied (`STANCE_GATE_PENETRATION_PASS_PLACEHOLDER`, 2026-12-05)

- **The conflict.** `FUN_005ab590`'s filter as transcribed (D:L464532-464553) passes over three kinds of hit: VOLUMETRIC,
  LIQUID, and PENETRATION (`+0x24`) exactly 1.0 without PICKUP (the clause at D:L464552). LATER 2134 (bf4b085ac7) built
  all three. That turned §2.9's fence row red ("The fence behind the feet", ac's capture of M51 g15582, proven): the
  original refuses the prone press at 7.00-7.75 u and the port took it. The only gate in `FUN_00552ec0`'s prone branch
  that depends on distance is `FUN_0054d620(11.2, 8.0, ...)` (D:L418937); the two others, `FUN_00577e40(actor, 0x11)` and
  `FUN_00584c10` (D:L444022-444031, `+0x105e` bit 7 and `+0xf88` > 2.0), do not. The 7.75 / 8.00 bracket is its 8.0
  behind.
- **The probe** (`viewer/test/stanceGateFaces.probe.test.ts`, a047ebd0e5; run on box-prb1, a dev-disc read on a box --
  not a capture). M51 g15582's ten polygons are material 3, INVISIBLE_DI: flags 0, PENETRATION 1. At 7.00 / 7.50 / 7.75 u
  the behind cast meets them at 7.001 / 7.501 / 7.751; from 8.00 it meets nothing. MP72's planters: the plants are
  `worldmodel/planter1` LEAFY_TREE (VOLUMETRIC, PENETRATION 0.8), the railing `worldmodel/b4_wc02` CHAINLINK_FENCE
  (flags 0, 0.98, counted either way); every verdict of STANCE-PLANTER-r0004 holds with the VOLUMETRIC clause alone. MP72's
  turret 1 (roomMountWord RED 14's place): the crouch's ahead cast meets `mp72_turret01/RMG_turret`, INVISIBLE_DI.
- **The ruling** (the main controller, between two readings of the original; a capture is the higher evidence): the
  penetration clause is not applied. VOLUMETRIC and LIQUID stand; the casts, their lengths and the transitions are
  unchanged.
- **The named unknown**: `STANCE_GATE_PENETRATION_PASS_PLACEHOLDER` (false), which is what the original's `+0x24` test
  really does at that loop. Settled by a trace of `FUN_005ab590`'s loop at the fence in the original (the entry read and
  its `+0x24` for material 3), or the runtime value of material 3's `+0x24`; and a capture of a stance press beside an
  ACTION-material face. Research 101 lists it.
- **Where the choice decides a player-visible behaviour with no capture** (seat-door's finding on the read of
  69b8f0e0e9). The clause's removal reaches every INVISIBLE_DI and ACTION face on every map, for the crouch gate as well
  as prone. The first place seen is MP72's turret 1: a crouch pressed facing `mp72_turret01/RMG_turret` 9.33 u ahead
  (the ahead cast reaches 10.84 u) is REFUSED with the clause off and taken with it on (box-prb1's D at a047ebd0e5:
  refused=false; box-prb2's D at 788a2cba0b: refused=true; both a dev-disc read on a box, not a capture). No capture of
  the original says either way there. Refused is what every head before LATER 2134 did (the gate counted every wall
  surface; bf4b085ac7 never reached `main`), and it is the staging roomMountWord 'RED 14' and roomTurrets' pending-crouch
  cases rest on. Settled by a capture of a crouch press facing turret 1 on MP72, which also settles the placeholder for
  INVISIBLE_DI at a second place.

### 1.2 The headroom ray's foot (`HEADROOM_HIPS_READING`)

`FUN_0057efe0` (D:L441190-441245) takes `FUN_002869d0` of the node at `actor+0x304` -- the hips (`CZSealBody`'s
constructor D:L419618-419619 stores `FindPart("hips")`, the ELF string at 0x65c4f8) -- adds 2 to its height
(D:L441218), and casts from there, in actor space, to the feet + 19 or + 12 (D:L441208-441215); a polygon of the
material class `(byte 10 & 0xf) >> 2 == 1` does not count. The hips are posed, so the foot moves with the clip: the
crouch idle's 5.504 gives 7.504, the crouch walk's 9.328 gives 11.33, the prone idle's 2.168 (555/256) gives 4.168
(180 §1.5; V1 §8.3 confirmed the dumps' hips on the root, 0.0231 / 0.0 off it).

The room has no posed skeleton. Both take the stance's **idle** hips: 7.504 crouched, 4.168 prone, 13.484 standing (unused: a standing body asks no
headroom). The consequence: a crouch-walking SEAL's ray starts 3.8 lower than the original's, so a lintel between
7.5 and 11.3 over the feet stops the crouch's run on the port and not on the console. Owed: a capture of a crouch-run
under a 12-unit lintel. `HEADROOM_FROM_READING` (14, the crouch column's top) is retired.

The crouch's run (`FUN_00584c60`) asks the same ray, mode 0 (D:L444147); its test at full stick under a 17 ceiling
stays as it was (17 is inside 7.504-19 as it was inside 14-19).

### 1.3 The crouch gate's reach (`CROUCH_GATE_REACH_READING`)

`|v|` (D:L418958-418959) is `sqrt(+0x14b8^2 + +0x14b0^2)`. Nothing in the movement writes `actor+0x14b0`: it is the
vector `FUN_005df450` refreshes with `FUN_005df930(actor, actor+0x14bc, actor+0x14b0, 0)` (D:L493889), `+0x14bc` the
`firepoint` node looked up by name (0x660410; also set by the swap, `FUN_005a64c0` D:L461844), and the result the
node's position turned by the actor's rotation -- the offset `GetPutativeFirePointW` 0x57fa70 adds to the position
(D:L441633-441636; `fire.ts`'s header). So the crouch gate reaches as far ahead as the muzzle sticks out, x 1.2 (from
prone, + 0.5): the rifle's muzzle must not go into a wall as the body folds. It is a distance in units, not a speed;
research 180 §4.2's "`|v|`" read as a velocity in the dispatch.

The port poses no weapon in the room, so the reach is a reading taken once: the M4's `firepoint` (research 79 §3,
(7.7854, 0.8338, 0) in the rifle node) on `seal_A_scuba`'s `rhand` through `./heldItem` (`heldSkeleton`, `muzzleOf`),
the skeleton at the first key of each idle (MP2's `CLIB_GEO.ZED`, `MOTION_P.ZAR`; a throwaway probe, not kept):

| pose | muzzle (x, y, z) from the feet | horizontal |
|---|---|---|
| `seal_stand` | (-2.750, 12.728, -8.599) | **9.03** |
| `seal_crouch` | (1.341, 7.090, -11.438) | 11.52 (the gate does not run from crouch) |
| `seal_prone` | (-1.728, 0.074, -14.490) | **14.59** |
| `seal_fp_stand` (aimed) | (1.615, 15.102, -15.066) | 15.15 |
| `seal_run` | (-6.729, 14.510, -8.348) | 10.72 |

So the crouch gate reaches 9.03 x 1.2 = **10.84** ahead from a stand and 14.59 + 0.5 = **15.09** from prone, 7.0
behind, at the feet + 7.8. Not followed: the posed clip (an aimed SEAL's 15.15 would reach 18.2), the pistol's shorter
muzzle, the other character models. Owed: an RDRAM read of `actor+0x14b0` standing idle, aimed and prone.

### 1.4 What a refusal does to the request (`STANCE_REQUEST_RETRY_READING`, note only)

A headroom refusal writes the request back to the stance (D:L418991, D:L419011): the press is gone. An obstacle
refusal (`FUN_0054d620`, prone or crouch) returns 0 and leaves `actor+0x374` as asked, so `FUN_00552d60` asks again on
every tick (D:L418875; the player update calls it each tick, D:L418609) -- a SEAL that pressed prone against a wall
goes prone once he steps clear, unless a new press changes the request first. The port drops every refused press
(`Walker.changeStance` is one call). Owed: a request word on the shared `Walker`, retried each tick on both ends, and
a capture to confirm it (prone pressed facing a wall, then a step back).

### 1.5 The dive asks no gate

The full press (pressure 0.3 or more, `FUN_00594cf0` D:L453380-453392) from stand or crouch dives at once when
`FUN_00584b00` passes (moving 30 a second or more, water no deeper than 2, no swap, no action): `FUN_0057e540`
(D:L440868-440927) sets the request to 2 itself and starts the dive -- `FUN_00552ec0` is never asked. What `FUN_0057e540`
writes to the applier's state word (`+0x174`) during the dive is unread; if the applier re-enters with request 2 its
prone probe's refusal only calls `FUN_005b0bb0(actor, 0)`, which cannot stop a dive already running (the review of PF-15). So the Log's "the dive into prone skips the prone
gate" (2026-10-04) is the original's behaviour, and the port keeps it: an obstacle 11.2 ahead refuses a still prone
press, not a running dive (`walk.test.ts`, "the dive into prone asks no gate ..."). The dispatch's
"the dive asks the prone gate" was not built; the applier's own dive (`FUN_00552d60` D:L418885-418890, a prone request
taken while the body has come up to speed) is gated, and the port has no pending request to take it from (§1.4).

### 1.6 The shared gate table (ruling PF.R35)

`packages/viewer/test/helpers/gateTable.ts` holds `GATE_ROWS`, each `{ name, world, body, motion, input, expect, why? }`:
`world` the obstacles over a 2000-square floor (`GATE_FLOOR`, `GATE_PARAMS`, the room tests' flat map's grid),
`body` `{ at: [x, z], yaw, stance }`, `motion` `{ forward, right, ticks }` or null, `input` a union by `kind` (PF-15:
`{ kind: 'stance', to }`), `expect` `'taken' | 'refused'`, `why` the room's `dropped(kind, why)` for a gate the room
applies itself. The page's runner (`bodyGates.test.ts`) plays a row on `WalkMode` (its `Walker` and `Traversal`, the
press through `setStance`); the room's (`roomGates.test.ts`) on a `Room` fed `Command`s through the codec. Both run
`it.each` under the title `'%s: the page and the room agree (%s)'` (the row's name and its expect). PF-15's rows:
`prone refused 11.2 ahead` (refused), `stand under a 10 roof crouched` (refused), `prone to crouch under 16` (taken),
`crouch into a 7.8-high slot` (refused). A later task appends one block of rows, and for a new kind of press one
`GateInput` member with its branch in both runners (research 218 §4 for the permission's rows).

## 2. The probes (PF-16)

Ruling PF.R44 (the owner's H92: "a standing SEAL under a low overhang **yes**"). The column (`bodyLow` 6 to `bodyHigh`
20 / 14 / 9) is gone; the walls meet the original's probes. One finding changes the brief: the controlled body casts a
**second height**, its head + 2 (§2.2), which research 180 §1.6 believed absent and left owed.

### 2.1 `FUN_0054aa30`, transcribed (D:L414515-416190)

- **The class** (`FUN_0058a720(actor, 1)`, D:L415110-415133): class 0 or default (r 3.5, h 19.1); 1 (3.5, 15.0); 2 with
  `bVar5` (8.0, 6.0), without it (3.5, 19.1). `bVar5` is prone (state `+0x174` 2) or one of the actions 0x1a / 0x1b /
  `DAT_003dec58` / `DAT_003decc0..d0` (D:L415088-415111; `WALL_PROBE_ACTIONS_READING`, note only).
  **SWAPFIRE-CROUCH (2026-11-22):** `FUN_0058a720(actor, 1)` is the STANCE IN USE (D:L446829-446870): while `Stand ->
  Crouch` (action 0x11) is the top played forward it answers the action's clip flag 0x20, stand (D:L446846-446850; the
  flag's meaning a reading; the stand row's use by the kit PROVEN by atlas's r0004 capture, agent/spc-atlas 899c79b16a
  `docs/atlas/captures/nade-swap-reticle-r0004-desert-glory.md`: 1.668 a frame and a 1.000 hold through action 17).
  The port's `Walker.stanceInUse` gives it, and the kit's and the cone's row read it (`PlaySnapshot.stanceInUse` ->
  `matchFirearm`; `AimMover.stanceInUse` -> `net/shotCone`). **Not built:** this class here reads the same function,
  so the original's probe class during the crouched stop is the STAND's (r 3.5, h 19.1) where the port's probes follow
  the posture (crouch) -- a departure named for its own LATER row, not changed for Sunday. The other five arms of the same
  function are departures named, not built (the fresh review of SWAPFIRE-CROUCH-FIX, F2): 0x11 reversed (the original
  keeps the crouch row for the clip; the port gives stand at once), 0x13 forward and reversed (crouch / prone; the port
  prone / crouch), 0x19 forward and reversed (stand / prone; the port prone / stand) -- with the probe class, one LATER
  row. r0004 twins: 0x58fd20 (the function), 0x57d220 (the action test), 0x5c9bec (the kit's read), 0x54fd4c (the probe
  class's read). The stop's length matches: a one-shot ends at the first frame where its phase plus half the frame's
  step is strictly past the stop (`FUN_0028c6e0` D:L134298-134300, as `reloadPlayedOut` in `mover.ts` reads it; r0004
  0x28da70) on the measured dt -- the nearest whole frame to its length -- so 18 frames here as in the port; its feet's
  steps are LATER 1376.
- **The direction** `fStack_10`: the velocity `+0xf44` normalised (the actor matrix's row +0x20 negated when still or under `bVar4`, the actions `DAT_003decc0..d0`:
  D:L415135-415161), times `r x 1.4` (D:L415166). **The side** `fStack_20`: that direction turned a quarter
  (D:L415171-415181), times r; `uStack_30` = side x 0.3 (D:L415184 / 415210), `uStack_40` = side x 1.2 (D:L415194 /
  415220; x 1.3 more under `bVar4`, D:L415197). **The centre's reach** `uStack_60` = `fStack_10` x 1.1 (D:L415235).
- **The height** `fVar22`: step_height `DAT_0044c26c` (6.5; 4.0 static, 6.5 from boot, 180 V1 8.4 (c)), or the class
  height x 0.5 when `bVar5` (D:L415231-415233): 6.5 standing and crouched, 3.0 prone.
- **The segments the controlled body casts** (the branch at D:L415341: the controller's vtable +0x2c answers -- read as the local
  player, research 179's `RemoteRespawn` taking the body whose controller answers 0; each registered by `FUN_0054f410` D:L417251-417272, which returns 0 once 50 are queued):
  1. the centre: the feet to the feet + `uStack_60` + the velocity, at `fVar22` (D:L415341-415433), its end lifted by the
     body's matrix when `bVar5` (`FUN_0054ecd0`, D:L415426-415431);
  2. **the head line**: from the feet at the head node's y + 2 to the feet + `fStack_10` + the velocity at the same y
     (D:L415441-415459 -- `FUN_002869d0(skeleton, actor[0xc2], ...)`, `fStack_1dc + 2.0`);
  3. standing and crouched (`!bVar5`) two side segments: from the feet + `uStack_30` to the feet + `uStack_40` +
     `fStack_10` + the velocity, at `fVar22` (D:L415549-415577), and mirrored (D:L415789-415817): 0.3 r to 1.2 r off the
     axis, `r x 1.4` ahead -- the fan;
  4. prone (`bVar5`, not `bVar4`, `cVar11` clear) two side lines: from the feet + `uStack_30` x 1.3 - `fStack_10` to the
     feet + `uStack_30` x 1.3 + `fStack_10` + the velocity, at `fVar22` with the matrix lift split over both ends
     (D:L415582-415621), and mirrored (D:L415822-415861): **0.39 r = 3.12 off the axis, from 11.2 behind to 11.2 ahead**.
  A body the branch does not take (a remote one) casts the centre segment alone, reaching `fStack_10` = 1.4 r plus the
  velocity, not the local centre's 1.1 x 1.4 r (D:L416025-416044).
- **The resolution** (`FUN_005483d0` D:L413380-413560): a contact's normal takes the velocity's part into it away; the
  segments' ends are what touches, so the original's stand-off is about their reach.

- **The centre moving** (D:L415354-415371): while the stance `+0x174` is 0 or 1 (standing, crouched) and the forward
  speed `+0x34` is over 0.01 (or crouched backing with a flag of `+0x21c` clear), `uStack_60` is scaled again by
  `DAT_0064fce8` = **1.75** (the ELF's `.data`, read 2026-10-05): a moving standing or crouched body's centre reaches
  1.75 x 1.1 x 1.4 x 3.5 = **9.43** ahead, 5.39 when still.
- **Turning prone** (`bVar5` and `actor+0x48` != 0 set `cVar11`, D:L415110-415112): the 0.39 r side lines (cast only
  when `cVar11` is clear, D:L415585, D:L415825) are **not** cast; one 0.3 r to 1.2 r line is, on the side the turn's
  sign (`+0x264`) picks, its end turned through `+0x98` (D:L415701-415788, D:L415941-416023); the centre's and the head
  line's ends are turned the same way (D:L415420-415425).
- **A still body** (`bVar7`, the velocity under 0.0005 a component, D:L415135-415149) casts its segments along the
  facing (the matrix row +0x20 negated), not nowhere.
- *Note (PAR-21a, 2026-10-17; research 281 s4.1; reading, pending review; not built):* the still body's casts are the
  local player's: a body the controller's vtable +0x2c does not answer for, still, with `bVar6` clear and the timer at
  `+0x1160` at 0, casts nothing (D:L415036-415055; the segment list emptied at D:L415068-415071). And the head line's
  end is `fStack_10` plus the velocity only while `+0x14bc` is 0 (D:L415441-415456); with it set (D:L415457-415523) the
  end runs along the facing row +0x20, scaled by 1.1 times `+0x14b0..+0x14b8` dotted with the facing, when the facing is
  against the travel (under 0, or -0.2 under `bVar4`) or the body is still and one of a few states holds -- `+0x14b0` and
  `+0x14bc` are not identified here.

So the prone "fan", moving straight, is three segments along the travel (`PRONE_FAN_READING`: count 3, the centre 1.1 x
1.4 r = 12.32 ahead, the two side lines 0.39 r across) plus the head line -- a body-length box 6.24 wide, not a disc;
the standing fan is three at 6.5 (the centre 5.39 ahead still, **9.43 moving**, the sides 1.05 to 4.2 across, 4.9
ahead) plus the head line.

### 2.2 The head line (`WALL_HEAD_LINE_READING`)

`actor[0xc2]` is `+0x308`, the `head` node (`CZSealBody` constructor D:L419620-419621; research 180 §1.3's table). The
line stands at the head as posed + 2 over the feet. The port's forward kinematics of each idle's first key
(`MOTION_P.ZAR`, `seal_A_scuba`'s tree, research 180 §1.4's method) gives the head at 17.394 standing, 10.138
crouched, 3.637 prone: **the lines at 19.394, 12.138 and 5.637** at rest. The room has no posed skeleton; until
2026-11-06 both ends took the idle for every state (as PF-15's `HEADROOM_HIPS_READING`), and the posed head moves with
the clip (§2.3 gives the error). Since the crouch-run head line (2026-11-06, `WALL_HEAD_LINE_READING` `'posed'`;
reading, pending review) a body moving on the ground takes the head the clip its ground state plays poses, at its
greatest over the cycle (`POSED_HEAD_READING`, §2.3); at rest and under a one-shot on the ground it keeps the idle head;
in the air, since 2026-11-13, the jump clip's posed head at its key (below). Owed a capture. The port gives the line the
body's footprint (the disc, or prone the fan's), not one segment ahead.

**The airborne line (AIR-HEAD-LINE, 2026-11-13; reading, pending review).** Re-read at the source: `FUN_0054aa30`'s
controlled-body branch builds the head line from the actor's root (`*(actor+0x28)` +0x30 to +0x38) plus
`FUN_002869d0(actor+0x170, actor[0xc2])` -- the `head` node as posed -- + 2.0 (D:L415437-415446; the other arm, `+0x52f`
set, the same at D:L415459-415461), and nothing there asks whether the body is in the air; the same routine casts the
airborne segments (§2.10: D:L415157-415166, D:L415401-415410). So in the air the line is the jump clip's posed head + 2.
The port had kept the idle head there (19.394 over the feet), an approximation this section stated. The report: players
cannot jump through the windows of Desert Glory's (MP6) SEAL building, "an invisible wall". The window probe (agent-mail
evidence window-probe, 2026-11-13, and this task's sweep) reads `building_wc2/mp6_window_wide` at (1234.5, 1768) as an
open frame 4 deep (sill 11.5, lintel 24.5, over the floor at 0 on both sides) whose walls (`fl1_extwall1`,
`fl1_intwall3`) leave the walk's level segments a clear band from y 11.25 to 24.75 (within 0.25). The two lines -- 6.5
and 19.394 over the feet, 12.894 apart -- fit it only with the feet between 4.75 and 5.36, and no tick of the running
jump's arc (the feet at 3.76, 5.64, 7.26 rising, 7.81, 6.29, 4.51 falling) puts them there as the body reaches the wall:
no press distance from 6 to 44 passed, either way.

Measured on the port's animator (`AIR_POSED_HEAD_READING`: each key held through the traversal seam on a fresh animator,
`seal_A_scuba` from `MP2.ZDB`, `MOTION_P.ZAR`, `READERC.ZAR`, as `POSED_HEAD_READING` was; re-measured by
`airHeadLineDisc.test.ts`): `seal_runningjump_launch` (25 keys, playback 2.4, its keys run in 2.212 s by
`oneShotSeconds`) puts the head at 16.950 at key 0, 16.674 at key 4, 15.947 at key 11, 16.737 at key 17 and 16.328 at
its last -- the line 17.95 to 18.95; `seal_runningjump_in_air`, the fall (14 keys, playback 5, 4.311 s), 14.567 (key 2)
to 16.328 (key 6) -- the line 16.57 to 18.33. The standing jump `seal_jump` lifts the head to 22.191 (key 12), but it
plays on the floor (the feet never leave it, research 80), so it is a one-shot on the ground and the port keeps the idle
head under it -- a known deviation, older than this task: `FUN_0054aa30` reads the posed head of any body, so in the
original the standing jump would lift the line to about 24.19 where the port's stands at 19.394. Against the animator's
own play of each action, tick by tick past its cross-fade, the rule below bounds the drawn head within a tick of the
clock (the same test).

The rule: the walker knows the airborne clip's phase -- its action's clock, `launch` from the take-off and `fall` from
its push, which the animator plays the clip by -- so the line follows the key: the clock x (n - 1) over
`oneShotSeconds`, held at the last key, the greater of the two keys about it, as the ground table took the greater of
two stick samples (§2.3; interpolated since LATER 1169 (B), §2.3a). The clip's greatest head over its whole run, the ground case's rule (the launch's 16.950 + 2 =
18.95), was weighed and not taken: the walker tracks the phase, the original reads each frame's pose, and the greatest
stands the take-off's key 0 over the whole flight -- at the window it passes no press distance from 6 to 44 (the sweep).
Standing only (the fresh review's F1, 2026-11-13): a crouched or prone body in the air -- a crouch walk or a crawl off a
ledge, `fall` pushing the action -- keeps its idle head (12.138, 5.637), as unread: whether the original plays the
standing in-air clips for those stances is not read. A one-shot owning the body on the ground (the standing jump, a
landing, a stance change) keeps the idle head, and so does a blast's `Fall forward` / `Fall backwards` in the air (not
measured). The cross-fades into the clips are not followed: the launch's own keys stand over the run's lower head
through its first 0.2 s (BlendTime), and the fall's first keys stand under the launch's last pose (16.15 to 16.33)
through its 0.75 s, by up to 0.5.

What it gives: pressed 44 out (the take-off 43.2 from the window's middle) the arc reaches the wall on its way down with
the feet at 6.29 about the launch's key 6.7 (the line 18.32): both lines inside the band, the body steps onto the sill
at 11.5 and drops inside -- both ways (`airHeadLineDisc.test.ts`). The sweep, kept as a pinned test: of the presses from
8 to 54 in half units exactly 43.5 and 44 pass, from both sides, on the way down; the others still meet the wall over
the lintel or below the sill. That is the port's own arithmetic, not the original running. The investigation had
predicted presses 11 to 17 (the rising tick at feet 5.64 inside the band); there the head segment, reaching ahead of the
body along the move, meets the wall over the lintel on the next tick (the feet 7.26) while the body is still about 3.3
short of the face. So the window passes from one take-off tick of the run-up, not a range: the feet must stand between
about 4.75 and 6.43 while the head segment crosses the frame's 4 of depth, one or two 60 Hz ticks. The per-key rule is
not what narrows it (under 0.25 at the launch's keys 6-7); whether the original's head segment reaches that far ahead in
the air is LATER 994. The control stays: pressed 28 out the body meets the wall near the arc's top and its head line
stops it. Every standing airborne lintel and ceiling now has 0.44 to 2.83 more room; crouched and prone, none.

The dead stop after an air hit is the original's rule, not a fault to fix: on an airborne hit the carried velocity loses
only its part into the face (`mover.ts` `resolveSegments`, the carry's `into < 0` cut; the original `+0x1350`,
D:L413588-413594, the v.n < 0 test; §2.9), and a square jump into a wall has all of its forward speed into the face, so
it loses all of it, as the original's does. The walk hash `bridgeWedge.test.ts` pins (MP2, 144 walkers, jumps now and
then) moved with this change: 4 of the 144 walkers meet walls differently in the air, the launches and stands unchanged
(383, 116), and with the airborne line patched back to the idle head the walk gives the old digest exactly (measured
headless on the seat box; the review re-checked it), so the hash was re-measured. Not in this change: the dive in the
air (`canDive`) and Abandoned's (MP5) windows. Owed: a capture, a SEAL jumped through this window from a run (the rig's
Q3, LATER 994).

What it changes against the brief: H92's "yes" was asked as "a standing SEAL walks under an overhang lower than his
head". In the original a standing SEAL passes anything between 6.5 and 19.394 that does not reach either line (the
brief's 10-high slot, a bar from 7 to 10: passed), but a lintel that comes down to 19.394 or lower and stands up past
it stops him (the old `walk.test.ts` "a crouch passes under a lintel at 16 that stops a standing SEAL" stays true,
retitled to the head line). Prone, a bar from 5 to 7 meets the head line at 5.637: the brief's "prone passes under it
at 3.0" is not the original's. The owner's row (§6) asks whether this is the yes he meant.

### 2.2a The head line under the owner's switch (H110, `WALL_HEAD_LINE_OWNER`, 2026-12-15)

The owner answered H110 on 2026-12-13 (R2503): "DROP THE HEAD LINE (the head-height wall check; prone stops at stairs
and kerbs)". The row he answered said the original casts the line (§2.2) and offered "drop the head line (anything above
6.5 walked under) and/or put the prone foot back at 6 (stairs crawled as before)". It did not say that the same line's
other arm holds a body off a wall. So on 2026-12-15 the main controller put the choice back to him with three values,
built behind one switch, and the switch ships the original's until his word. This is an owner's departure from the
original when he chooses one, not a reading.

**The line, at the source** (r0001 `FUN_0054aa30`; r0004's twin 0x0054f700 has no decompiled body, D4:L454785-454786).
The controlled body casts ONE head segment, D:L415437-415537 (registered at D:L415537 by `FUN_0054f410`). It starts at
the head node as posed + 2 (D:L415443; D:L415459 when `+0x52f` is set). Its END takes one of two arms (D:L415471-415483):

- along the travel (the default);
- along the facing by 1.1 x the firepoint's forward part (D:L415472), when the frame is still or forward and the body
  is raised (the top play's looped bit 0x40, D:L415475-415476, with `FUN_00286c90(+0x458)` over 0, D:L415477-415479), prone
  (the stance word 2), or
  in 0x11 / 0x13 / 0x19 (D:L415480-415482). This is `HEAD_LINE_MUZZLE_READING`; its raise arm is built, switched off
  (2026-12-15, LATER 1578's lane: `WALL_HEAD_LINE_OWNER` 'raised' on the walker's cached firepoint,
  `HEAD_LINE_RAISED_ARM_READING`, research 391 s11.14).

The muzzle arm is what holds a body off a wall in three captured cases:

- prone, rifle forward: 16.04 off (r0004, §2.9 checkpoint 4);
- the crouch run let go: 5.85 -> 12.88 (r0004, §2.9, LATER 678);
- the raised rifle at a wall over the head: 13.31 / 11.77 / 8.66 at three yaws, as LATER 1578's lane reported its rig's
  reads on 2026-12-15 (research 391 s11). The port builds this one behind the switch's fourth value, `'raised'`,
  switched off (research 391 s11.12 and s11.14); under the three values below it is not taken.

**The three values** (`mover.ts` `WALL_HEAD_LINE_OWNER`, `HeadLineOwner`):

- `'cast'`, SHIPPED: the line whole, as the original and as before H110.
- `'dropped'`: no head segment at all, his words taken literally.
- `'stand-off-only'`: the segment is cast only when its end takes the muzzle arm. The split is the original's own
  test; nothing is invented.

Under 'dropped' and 'stand-off-only', the port's disc paths meet the walls at the low line alone (`Walker.probeHeights`:
`pushOut`'s `slide`, the wedge's `penetration`, the crossing guard `crosses`). Their head height is the travel arm's
lintel check, which neither value keeps.

A fourth variant was weighed and not built: keeping the line but exempting steps or lintels by a face's slope or height.
It has no counterpart in the original: the segment meets any face it crosses, whatever its height. It would be a rule
tuned by feel.

**Not the head line's, under any value: prone's stops at kerbs and stairs.** A prone body stops at a kerb over 3 and at
a stair whose next riser crosses the feet + 3.0 within the centre's reach. Both are the prone LOW line's: the feet + 3.0,
the prone size class's height 6.0 x 0.5 (D:L415231-415233; `WALL_PROBE_READING`, PF-16; §2.5). The prone head line (the
head + 2, 5.6 to 7) passes over a kerb, and meets a 3/6 stair's riser later than the low line does. To let prone crawl
over kerbs and stairs is the row's OTHER option ("put the prone foot back at 6"), a departure on the low line. He did not
choose it.

**What each value does** (the port's own numbers, on the loaded clips as the room installs them; unit tests on synthetic
walls, `viewer/test/headLineOwner.test.ts`, and two dev-disc cases; feet to the face's plane):

| case | `'cast'` (shipped) | `'dropped'` | `'stand-off-only'` | the original's evidence |
|---|---|---|---|---|
| lintel from 10, standing, the stick 0.3 and 1 | stops | walks under | walks under | head line 18.7 / 17.76 (§2.3) |
| lintel from 7, crouch-walking | stops | walks under | walks under | head line 15.12 |
| lintel from 13, crouch-running | stops, 6.71 short | runs under | runs under | the row's owed capture |
| bar from 5 to 7, prone | stops, 16.08 short | crawls under | stops | head line 6.996, muzzle arm |
| wall from the floor, prone | 16.083 off | 12.417 off | 16.083 off | captured 16.04 |
| crouch run let go at a wall (SEPARATE) | rest 5.971, end 13.694 | rest 5.971, end 8.475 (no push: the clip's root only) | rest 5.971, end 13.694 | captured 5.85 -> 12.88 |
| still standing body 2 in front of a lintel from 10 | put out | stays | stays | -- |
| wall from the floor, standing run | 6.712 off | 6.712 off | 6.712 off | none of the three takes the raise arm: built 2026-12-15, it is `'raised'`'s alone (`HEAD_LINE_RAISED_ARM_READING`, switched off; research 391 §11.14) |
| kerb 3.1, prone | 12.583 off | 12.583 off | 12.583 off | the low line's |
| 3/6 stair, prone | 12.583 off its first riser | the same | the same | the low line's |
| the jump's ray under a roof at 37 / 38.5 | refused / taken | the same | the same | `FUN_0057f150` (`jumpClear` reads `Walker.headLine`) |
| MP72's warehouse doorway, a 0.3 walk (dev-disc) | stops | passes | passes | §2.3 |
| a bot in the room toward a face from 10 to 60 | held at -4.11 | passes | passes | -- |
| DOOR-PIN, MP51 `door_ft_2`, a still body at yaw 0 | walks out in 6 of 8 headings | 0 of 8 | 0 of 8 | unmeasured |

The DOOR-PIN row is a cost found while building (a scratch trace, not a pinned test). Under 'cast' the swinging leaf
meets the still body's head line too, the hits pass the resolve's jam count, and the body stays where it stood. Without
the head line the leaf's depth push carries the body into the angle between the open leaf and the stairwell's west wall
(953.45, 923.84). There every heading meets the leaf or the wall while the leaf stands open, as `segmentBody.test.ts`
already records for a body facing away under 'cast'. Flipping the switch to 'dropped' or 'stand-off-only' turns that
file's yaw-0 case red.

Under 'stand-off-only' a body still stops where the muzzle arm meets a face at the head's height: prone at a bar from
about 5.6 to 7; a body in a stance transition under a lintel. A raised body at a lintel is not among them: the raise
arm, built 2026-12-15 (`HEAD_LINE_RAISED_ARM_READING`), is `'raised'`'s alone and is not offered with this value.

**For the room, the bots and the hostages.** Page and room run the one walker: players, bots and a hostage's airborne
move. A value applies to all of them alike. The walker keeps no state for it. Its test-only seam `Walker.headLineHold`
is null in every walker the page and the room make, so a rewind, a respawn or a reconnect cannot set it.
`headLineOwner.test.ts` refuses any source but `mover.ts` that names the seam.

**Moved by a flip, not measured here** (with 'cast' shipped nothing moves):

- the walk hashes that pin a mover's trace (`bridgeWedge.test.ts` and its kind): a guarded re-record at the flip;
- the 12.88 cases of `crouchRunRelease.test.ts` (under 'dropped');
- the DOOR-PIN case above.

**Owed:**

- the row's capture: a crouch run under a 13 lintel on r0004, and a prone crawl up a 3/6 stair;
- for the raise arm, LATER 1578's rig.

### 2.3 What the port builds (`mover.ts` `slide`, `crosses`)

The slide keeps its shape (push out of each wall's footprint to the radius, take the velocity's part into it away) on
two lines (`wallProbeHeights`: the low probe and the head line; `PRONE_PROBE_TILT_READING = 'root'`, so prone the low
line ahead rises with the root's tilt, §7.8, and the head line stays level) instead of a band. Standing and crouched
the radius is 3.5 every way. Prone it is the fan's: 3.12 every way, and a line 8.0 ahead along the travel -- a wall it
meets nearer pushes the body back along the wall's normal by (8 - t) x cos, so a crawl straight in stops 8.0 off and
one aslant slides along the wall `8 cos` off. The stand-off is the class radius `r`, not the segments' reach
(`WALL_PROBE_READING`, a reading: `BODY_RADIUS` 3.5 is pinned by the walk's tests and the room's shot geometry). The
13-wide doorway, the 7.5-wide corridor and PF-05's 6-wide corridor still pass. The wall cache is unchanged (the lines
are cut from the same walls). The shared gate table has two rows: `a 10-high slot standing` (passed) and `prone into a
wall at 8` (stopped at 8), a new press kind `walk` (no press, the motion alone).

Where the port departs from §2.1, each a reading:
- **The stand-off.** The port stops a body `r` off a wall (3.5; prone 8.0 along the travel); the original's segments
  touch at their reach -- standing or crouched still 4.9 to 5.39, moving **9.43** (the centre's 1.75), prone 11.2 to
  12.32. A walking SEAL in the original stays about 9.4 off a wall it walks into, the port's 3.5 (`WALL_PROBE_READING`).
- **A still body** casts nothing ahead in the port (`ahead = 0` with no travel); the original casts along the facing.
  Only the prone line ahead depends on it: a still prone body facing a wall is not pushed back to 8.0.
- **Turning prone** the port keeps the 0.39 r fan; the original swaps it for one turned 0.3-1.2 r line (§2.1). Not built.
- **The head line's height.** Was idle on both ends; the posed head moves with the clip. The port's forward kinematics
  over each clip's keys: crouch-walking (`seal_crouchwalk`) the head stands 12.84 to 13.09, so the idle 12.138 line was
  2.7 to 3.0 low; running (`seal_run`) 15.39 to 15.74, so the 19.394 line was 1.7 to 2.0 high (standing idle it is
  exact). A running SEAL in the original meets a lintel lower, about 17.4 to 17.7, than the idle's 19.4 -- and passes
  one between: seat b6's finding (2026-11-06), MP72's warehouse doorway at (569.28, 13.81, 1459.43) facing 184.8, whose
  lintel slab's underside stands 18.23 over the feet 4 ahead, stopped a crouch run (the stick at 0.838 or over,
  `FUN_00584c60`: it stands and runs the standing blend) where the crouch walk (12.138) and the crawl pass.
  **Built 2026-11-06 (the crouch-run head line, `agent/crouch-headline`; reading, pending review):**
  `WALL_HEAD_LINE_READING` `'posed'` -- moving on the ground (`Walker.ground` `stand`, `crouch`, `prone` with the
  posture its own) the line is the posed head + 2 from `POSED_HEAD_READING`: the head node's greatest height over a
  held cycle, measured on the port's animator (`Animator` over `MOTION_P.ZAR`, `READERC.ZAR`'s `motion.rdr`,
  `seal_A_scuba` from `MP2.ZDB`; `crouchRunHeadLineDisc.test.ts` re-measures it). Standing (and the crouch run) the row
  of the stick's class (`moveClass`), each the greatest of the class's direction and its two diagonals, at the stick's
  length in steps of 0.1 (between two, the greater): forward the walk 16.705-16.891 (to 0.4), the jog to 17.383 (0.6),
  the run 16.530 (0.8), 16.006 (0.9), **15.761 (1.0; the line 17.761)**; back 16.58-17.14; right 16.06-16.58; left
  16.15-16.68. Crouch-walking by the held class, its own set with no blend (`FUN_00582d10`; review F1, 2026-11-07):
  forward 13.122 (the line 15.122), back 13.114, right 12.990, left 13.274 (15.274); crawling 4.996 (6.996). *Superseded 2026-11-18 by LATER 1169 (B), §2.3a: the samples are interpolated and the 0.86 crouch run passes (16.216).*
  *Was:* **A
  partial-push crouch run still stops at the MP72 doorway** (review F3): a stick in (0.8, 0.9] takes the greater of the
  0.8 and 0.9 samples, 16.530, a line of 18.53 over the lintel's 18.23, so only a push of 0.9 or over (16.006, the line
  18.006) clears it (`crouchRunHeadLineDisc.test.ts` pins 0.86 stopped, 0.9 through). The animator's own head between
  the samples falls near-linearly (0.82 16.424, 0.84 16.319, 0.86 16.215, 0.88 16.112): taken straight it would stop
  0.84 (18.32) and pass 0.86 (18.215, by 0.015), so the greater over-stops 0.85-0.9; it is kept, being the bound the
  samples give -- nothing in the original says the head is linear in the stick (the jog's 0.5-0.7 is not: 17.138,
  17.383, 17.024), and a 0.015 margin is inside what the unfollowed cycle phase decides. At rest, in the air and
  while a one-shot owns the body (`action`), the idle head as before (standing idle 19.394 unchanged). The measured
  spots (dev-disc, `crouchRunHeadLineDisc.test.ts`): the MP72 doorway's crouch run now passes (z over 1490 in 4 s;
  before, it never left 1459.43); the crouch walk at 0.83 and the crawl pass as before. OBF-21's canopy band (MP72 --
  the brief's "MP2" has no floor there -- at (1284.78, 56.87, 1545.75), y 75.8-76.9): the run and the crouch run facing
  0 (and 315) were held (1.0, 1.3 moved in 3 s) and now pass (184, 181), the run's line at 74.63; the jog (0.5) is
  still held there (its cycle's top + 2, 19.383, meets the band at 76.25 -- the cycle's phase is not followed, so the
  original may slip under it on the low half of the cycle); the crouch walk and the crawl unchanged. What changed in
  the synthetic tests (re-judged, `walk.test.ts`, `wallProbes.test.ts`): a lintel at 18 is now run under (the run's
  17.761) and one at 17.5 meets it; a standing walk (0.3) is stopped by a lintel at 18.23 that the run and the crouch
  run pass; the crawl's line 6.996 still meets a bar from 5 to 7, and down a 20-degree slope the lifted crawl line now
  passes under a bar from 7.5 (was 6). Not followed: the cycle's phase (its top stands for every phase), the blend's
  cross-fade between clips (the ramped stick's table at once), the sticks between the 0.1 samples (the greater of the
  two), and whether the original's posed head is the port's animator's (the engine's blend as the animator transcribes
  it). Owed: a capture, a SEAL walked, run and crouch-run under a lintel (this doorway, the canopy band).
- **The probe's tilt** (`PRONE_PROBE_TILT_READING = 'root'`, PRONE-TILT-2 (3), §7.8; ruling PF.R44 for the level
  tread): the prone low line ahead rises with the root's tilt; the 3.12 disc and the crossing guard stay level; on a
  level tread the tilt is none, so stairs read as §2.5.
- **A face's end** (`WALL_END_CONTACT_READING = 'face-normal'`; MV-PARITY (b2), 2026-10-31; reading, pending review).
  Where the disc meets a face at one of its ends (the band's nearest point is an end, not a point on the face), the
  slide used to push the body out along the direction from that corner and take the velocity's part along it. The
  original has no such direction: its hit is a segment of the fan crossing the polygon inside its edges, with the
  polygon's own normal (research 281 §4.3), and `FUN_005483d0` takes each hit in its list's order -- the frame
  displacement `+0xf44` (the port's move and its `vx`/`vz`) loses its whole part along the levelled normal
  (D:L413538-413541, D:L413557-413567); the carried velocity `+0x1350` loses only its part into it (D:L413588-413594).
  The list's order is the segments' until a filtered hit's slot is refilled from its end (D:L413428-413457). The port
  now takes, for a face's end: no push; after the pass's face hits (the centre segment's, cast first, D:L415341 on), the
  move's remainder -- the move from where it began less its parts along those faces' normals, in order -- loses its part
  into the end's face along that face's own normal, and the velocity its part into it -- the parts INTO the face only
  (`moved < 0`, `into < 0`), where the original removes the whole part along the normal: its segments, cast along the
  travel, hold no hit on a face the move leaves, while the port's disc can touch an end it moves away from. An end met
  from behind its face's own normal counts for nothing (the hull's hit is one-sided, research 281 §4.3, micro 288-333;
  the port's face contacts stay two-sided, as before), nor does an end behind the feet across the move: the fan's
  segments run from the feet forward (D:L415549-415577, mirrored D:L415789-415817). A move out of the face keeps its
  part, as the original's segments, cast along the travel, cross no face behind them. What the port cannot read on its
  disc contacts: which ends the fan's 0.3 r to 1.2 r side lines meet (the disc meets any end within `r`), and the hits'
  order among the walls (the original's is its segments', the port's its walls' within each class). Measured (dev-disc
  tests, not captures): M51's ditch (`m51DitchBlock.disc.test.ts`, the EPH replays 20261031T154035Z, 154148Z, 154254Z
  and the live run 014055Z at 17.6-23.4 s) now holds a body pushed -x into the far step, sliding -z and under
  `RUNNING_JUMP_SPEED`; the corner push had carried it +z at about 30 a second, out to where the step is low. MP72's
  step-down (`mp72StepDown.test.ts`) runs on along its start's z 1574 (the corner push had pulled it to the neighbouring
  face's end, z 1572.58 -- the value the test pinned, the port's own output). Frostfire's tunnel ramp foot
  (`tunnelRampDisc.test.ts`, LATER 412's case): at x 384, 1 off the end of `tun1_4`'s face (x 383), the walk +z now
  stops at the face, standing and crouched alike, where the corner push slid it to the opening and up the ramp (the
  port's own output); a line clear of the corner (x 387.5) climbs. `traversal.test.ts`'s PAR-21a C1 crate (synthetic)
  has its +x side wound to face out, as a hull face is: `box` winds it in, and its end, met from in front of that inward
  normal, stopped the walk past the crate's corner at x 9.88. A body walking past a face's end with less than `r` to
  spare (the review's F1, `wallEndContact.test.ts`): nothing moves it sideways while the end is nearest, and once its
  centre is past the end the face's interior puts it out to `r` in one tick (1.5 at a clearance of 2; the corner push
  spread it over three ticks). The original walks on at the clearance it had: the pop is the disc stand-off's
  (`WALL_PROBE_READING`'s row). A stand-off taken along the end's normal was tried in the fold and smoothed it, but left
  M51's ditch jittering in and out of contact with the velocity unclipped (65) every third tick, so it was not kept. The
  mix is the port's: its face contacts stay two-sided while an end is one-sided, so a wall wound away from the walkable
  side still blocks along its face but not at its end -- `botHeadOn.test.ts`'s synthetic corridor had its +x walls so
  wound, and a bot's aside probe slipped past the mouth's corner (its walls now face the corridor). A disc wall wound
  that way would do the same; the original sees such a face from neither part. One-sided ends are 6d's lane decision
  under 5d's MV-PARITY (b2) dispatch, on the ditch capture (research 281 §4.3's note; the plan's Log).
  `WALL_END_CONTACT_READING` is a switch: `'radial'` restores the corner push. Owed: a capture of a SEAL pushed into a
  face's end and along a convex joint (Frostfire's big tanks), and LATER 283's segment probe.
- **The deep contact: read, not built** (`WALL_DEEP_REVERT_READING`, *note only*; PR #408 taken over, closed
  2026-10-22 by the controller's decision (c); LATER 283). Reading, pending review.
  - *The read* (`FUN_005483d0`). The move's hits `iVar25` are the body's segments that hit something, one entry each
    (D:L413406-413425: a segment's single hit, or the one `FUN_002d4cc0` picks of several), less those whose normal's y
    is over `DAT_0044c268` (0.643, `AI_HULL_READING.slope`) and those of a material flagged in bit 0 or 1
    (D:L413426-413457). So it counts segments, not polygons: the centre segment and the head line meeting one wall
    are two hits. For each hit (D:L413533-413597) the normal is levelled and normalised (D:L413538-413541) and the
    velocity's part along it taken off; the depth is |the segment's end less the hit point, along that normal|, and
    the largest is kept with its normal (D:L413571-413585) -- only for a body whose controller answers the vtable
    +0x2c (D:L413571), the local player's: the AI's (`00575c30`, `Walker.glideAi`'s note) answers 0, so an AI body is
    never put back. `bVar6` (D:L413487-413502) is the action 0x1a (Prone), 0x1b (Prone crawl) or 0x1c current, or
    `bVar5` (D:L413481-413486: `DAT_003decc0` / `DAT_003decd0`, the prone strafes, research 80), or the stance
    `+0x174` 2. Then (D:L413602-413614): when the deepest is over 1.0 and `bVar6 || 2 < iVar25`, `+0xf44..+0xf4c`,
    the frame displacement, is set to `DAT_003f64c0` = (0, 0, 0) (D:L413608-413610; research 179); otherwise
    `depth - 1` along the deepest normal is added to it (D:L413613-413614). In the turret anim set (`+0x528` =
    `DAT_0044d410`, research 215 T81-4) the displacement from before the contacts is written back after all this
    (D:L413908-413912), so a body put back there keeps it.
  - *Why it is not built: measured on the port.* The branch was ported on the port's contacts (a probe
    hit one wall a line meets at the wished point -- the low probe and the head line each, prone the line ahead too
    -- its depth how far the wished point is inside the stand-off) and run, one file at a time, on the disc and the
    fixtures (2026-10-22, scratch, never in the tree):
    1. **MP72's step-down sticks.** Walking +x from (2156, 89.25, 1574), the body steps down to 82.62 and from tick 12
       every move is put back at (2163.04, 1574.00): three `worldmodel/emb01` hits on the low probe, 2.019, 2.201 and
       2.554 deep, all **behind** the feet's line across the travel (by 0.59, 0.41, 0.40) -- the disc meeting the
       faces the line dropped into. The walk ends 7.04 in; main walks 24.99 to the radius off the next wall
       (`mp72StepDown.test.ts`).
    2. **A fall hangs.** Walking off Frostfire's 142 deck east of A's spawn, the airborne step at y 130.23 (falling at
       70.57) meets six `worldmodel/pipeworks` hits, the deepest 1.632, all ahead; put back with `vy` zeroed, the fall
       restarts from rest every tick and the body is at 119.50 after 120 ticks, still airborne (main lands on 100).
       **This one is our review's error, not the original's branch:** the measured draft zeroed the port's `vy`
       (the fall speed `+0x133c`) on the put-back, as our review asked, where the original zeroes only the frame
       displacement `+0xf44..+0xf4c` (below); the branch keeping `vy` was not run on Frostfire. The decision stands
       on 1, 3 and M71's 0.993 (#408's close review, finding 1).
    3. **A body placed deep is frozen.** Placed at (2670, 187.5, 1280) on M71, 2.73 inside a face with three hits
       ahead, every move is put back (229 of 229) and it never moves; main pushes it out. The same for any spawn,
       placing or door leaf that leaves a body more than 1 deep against three or more contacts.
  - *M71's pocket, on the disc's own hull* (`RUN/M71.ZDB` through `loadMap`): from the stand-off (2676.46, 187.5,
    1280.15) on 16 headings, 60 ticks each, the deepest contact of any move is 0.993 and the most hits 3; nothing is
    put back and each heading moves 0.01-0.02. The branch would not run there even if built: the pocket is the port's
    disc contacts meeting at one point (`WALL_PROBE_READING`), pinned as main holds it (`walk.test.ts`, LATER 283).
  - *Option (b), read and not taken.* Standing and crouched, every segment starts on the feet's line across the
    travel (the centre and the head line at the feet, D:L415341-415433, D:L415441-415459; the side lines 0.3 r
    across the travel turned a quarter, D:L415171-415184, D:L415549-415577, D:L415789-415817) and runs ahead; a still
    body casts along its facing (D:L415135-415149); prone, the side lines start 1.4 r behind (D:L415582-415621). So a
    hit the original counts lies ahead of that line: a reading. Testing the port's disc contact by its nearest point
    is the port's own stand-in, not the original: a slanted face whose nearest point is behind can still cross a
    segment ahead, and a face ahead can fall between the fan's lines. Measured, it frees MP72 (no move over 1 deep;
    the walk ends at 2180.99 as main's) but not Frostfire (its hits are ahead), not M71's pocket and not a body placed
    deep against contacts ahead. LATER 283 is the root: the original's segments as the wall probe.
  - *Our review's errors* (the merge controller's reviews of #408, 2026-10-20/21). "Zero `vy` too" was wrong for the
    port: D:L413608-413610 zeroes `+0xf44..+0xf4c`, the frame displacement the port's `vx` / `vz` stand for
    (`mover.ts` `slideOrMove`, research 201 §3); the port's `vy` is the fall speed `+0x133c` (`mover.ts`, the airborne
    law, `FUN_0059b440`), which the branch does not touch -- this note's earlier "horizontal" was right, and zeroing
    `vy` is what hung the fall in (2). And our direction that porting the branch would free M71 could not reach it:
    on the port's disc contacts its deepest is under 1 there. Fuse's cage rules (the surround scan, `intoFace`, `kept`,
    the still-body exception, the crosses fallback, `WALL_CAGE_MARGIN_PLACEHOLDER`) had no source and are reverted
    with the rest of #408's `mover.ts`; its tests keep the angled press (each face at 30 degrees holds 3.5), the M71
    pin, and the branch's prone and hit-count cases skipped under LATER 283.
  - Owed (LATER 283): a capture of a body walked into M71's ramp-foot pocket and out of it, and of MP72's emb01
    step-down walked +x from (2156, 89.25, 1574).

### 2.3a The head line follows the raise; the stick samples interpolated (LATER 1201 + LATER 1169 (B), 2026-11-18)

Level: **reading, pending review** -- the tables are the port's animator; the check against the original is a **memory
trace of the original** (relay-2, PC 2, r0004; the head chain composed offline by coreB with `FUN_002869d0`'s rule,
D:L130725; `agent-mail/evidence/later1169-headchain-pc2/HEADCHAIN-READ.md`). The main controller's ruling (B), amended,
2026-11-18.
- **The rule.** The head line's height is the head node as the frame's pose puts it (`FUN_0054aa30` D:L415441-415443), and a
  raised rifle's pose is the Fire set at the raise weight (`FUN_0057a330` D:L438828-438860; §3.6c). So the raise
  (`Command.raised`, ER-2: the original's +0xf74, 1 up, 2 down; laid on the walker by `MoverSim.prepare` on the page and
  the room alike) picks the table: `POSED_HEAD_AIMED_READING` (the same animator with the Fire set at weight 1:
  `seal_fp_stand` 15.806 at rest, `seal_fp_crouch` 9.298, the run rows, the crouch's forward and back rows) or
  `POSED_HEAD_READING`. The RIFLE's Fire set: a raised pistol (`seal_pfp_*`) takes the same table, unmeasured on its own.
  Bots' and AI seats' raise rides their commands too (`matchBots` sets `Command.raised` from `botRaise`), so the room's
  walker takes the same table for them. The strafes, the crawl and the jumps have no Fire version (§3.6c): those rows are the lowered
  ones. The prone idle stays the lowered 3.637 (`seal_fp_prone` 3.307 and the original's resting prone 4.264 fit neither).
  The raise envelope's ease between the two tables is not followed: the command's state picks one whole.
- **Between two stick samples the table is interpolated** (was: the greater of the two, which over-stopped a partial
  push; review F3 of 2026-11-07): the 0.86 crouch run now passes MP72's 18.23 lintel on 16.216 (the animator's own
  16.215).
- **The check (the lowered table against the capture).** The original's lowered run, greatest head over the feet: at the
  stick word 0.75 (MP62, in 9.5 u of water: the water's floor, LATER 1212) 16.775-16.782, the table interpolated 16.777;
  at 1.0 (dry, spot B, l1169-dry) 15.751-15.758, the table 15.761. The cycle's least matches too (16.119 / 16.12 at 0.75,
  15.397 / 15.395 at 1.0). Held by `viewer/test/headLineRaise.test.ts`.
- **The residual (`AIMED_HEAD_RESIDUAL_READING`).** The port's Fire-set head stands over the original's aimed head: at
  rest 15.806 against 15.54-15.57, crouched 9.298 against 8.89; at the 0.75 run 15.774 (the table) / 15.708 (straight
  forward) against 15.45-15.51; at a full run the table's 15.706 against 15.68-15.72 (a match). Unread: the aim's twist
  and pitch (`FUN_005aca70`, the animator's `aimWeight`) or the Fire blend's weights. It cuts the head line's error for a
  raised SEAL from about 1.27 (the lowered table) to about 0.24-0.32.
- **The phase, not followed.** The head moves with the stride: the aimed full run 14.66-15.72 (about 1.03), the lowered
  0.34-0.36 at 1.0 and 0.66 at 0.75; the table holds the cycle's greatest -- a named divergence of up to 1.03 u (LATER
  1211, un-parked at medium priority: the head line following the phase).

### 2.4 The eye kept off a wall (`HEAD_EYE_WALL_BACK_PLACEHOLDER`, kept)

The dispatch retired it on the premise that the prone probe keeps the eye (4.9 ahead) inside the body. It does when
the body crawls straight in (8.0 > 4.9), but the fan is cast along the travel, not the facing: crawled in aslant (8 cos
60 = 4.0 off), strafing along a wall (3.12) or peeking, the port's eye stands past the face. Whether the original's
does is not settled by this read: the stand-off differs (§2.3), and turning prone to face the wall it casts the
turned 0.3-1.2 r line instead of the fan (§2.1), which the port does not build. So `headEye` and its 0.1 stay, page and
room, as the port's own guard; the page's PF-05 test (`walk.test.ts`, "the view from the head never passes a wall")
and the room's (`room.test.ts`, `roomEquipment.test.ts`) now reach the wall 60 degrees aslant and then face it (the
head 0.9 past the face), so taking `headEye` out turns them red.

### 2.5 What changes in play

A standing or crouched SEAL walks through anything that misses both of its lines (a rail at waist height, from 7 up to
under the head line); a crouched one passes under a lintel at 13; prone keeps 8.0 off a wall it crawls into (was 3.5)
and passes gaps over 6.24. The camera's view through what the body passes is the original's (H92).

**Prone at stairs and kerbs (a regression against the column, named).** The prone probe at the feet + 3.0 meets any
wall face standing over it within 8.0 ahead, where the old column's foot (6) let the step take it. Measured
(`wallProbes.test.ts`, "prone at stairs ..."): stairs of rise/run 2/4, 3/6 and 4/8 stop a crawl at their foot (the
next riser stands over 3.0 within 8 ahead: steeper than about 20.6 degrees); 1/4, 2/8 and a 2.9 kerb are crawled; a
3.1 kerb stops it 8.0 short. The tilt does not explain it away: `FUN_0054ecd0` (D:L416972-417027) turns the segment's
direction (the travel in the body's frame, `fStack_190`, D:L415342-415352) through the body's matrix (vtable +0x88,
`+0xc`) and lifts the end by the result's y -- the line follows the **body's** pitch, and nothing read here pitches a
prone body on a flat tread (the only ground normal kept, `+0x1344..+0x134c`, is the one hit under the feet,
D:L456531-456533). So by this read the original's prone stops at the same stairs, and building the tilt (PF.R44 kept it
level) would change ramps, not treads. Not settled: how the prone body's matrix is made (owed a read of vtable +0x88's
matrix writer and a capture: a prone crawl up a 3/6 stair and at a 4-high kerb).

**Read 2026-10-31 (PRONE-TILT, §7; reading, pending review):** the matrix writer is `FUN_00548090` -- vtable +0x88 returns
`skel_root` (`actor+0x2e8`), and that rule writes the root's quaternion from the floor hit's normal `actor+0x410` (not
`+0x1344`) and rebuilds the root's matrix each tick. On a flat tread the normal is up, so the read above stands: the tilt
changes ramps, not treads. The probe through the body's matrix (`PRONE_PROBE_TILT_READING`) is built by PRONE-TILT-2
(3), §7.8: the low line ahead rises with the root's tilt. The maps have such faces: walls 3.0
to 6.5 tall, 264 of 2422 on Frostfire (MP2), 196 of 3362 on MP6, 688 of 7390 on MP72 (polygons, some of them parts of
taller faces; `groundPolygons`, `isWallSurface`).

### 2.6 The pocket beside Crossroads' stair: no rise rule on the ground (issue #111, 2026-10-09)

*Reading, reviewed 2026-10-09* (a fresh review, PASS WITH FINDINGS; the gameplay lane's read for issue #111; a disc-backed headless measurement of the port, and
the decompilation read again; nothing measured on the original running).

**The report.** `menuCrossroads.spec.ts:107` failed intermittently on every tree tried (the controller's bisect was
non-monotonic). In the failing runs the Terrorist's walk down MP72's stair left it at about x 737 (`walk 737,58,830`)
and stood on the road at (736-737, 42.5, 841-842) with the stick pushed; the harness's reroute then gave up.

**The pocket, off the disc** (`RUN/MP72.ZDB` through `loadMap` and `groundGrid`): the stair `worldmodel/wc13/di_stair`
is one sloped polygon (n_y 0.83, 34 degrees: a floor, not a wall) from y 42.5 at z 852.6 to 68.2 at z 814, its west
edge running from x 736.7 to x 736.3; the stringer `worldmodel/wc13/di_ext16_19` beside it is a block x 733.1..736.3
whose top rises 47.7 -> 71.2 over z 850 -> 814 (3.3 over the stair) and whose east face, the plane x 736.3, is a wall
strip from 42.5 -> 65.5 to 47.7 -> 71.2 (47.9 to 53.25 at z 841.5); the road `di_road13` at 42.5 runs on under the
stair's west part to an edge at x 739.48 (z 841.5). So between the stringer's face and the stair's edge there is a
crack 0 to 0.4 wide (736.3 to 736.585 at z 841.5) with only the road under it. Walking down the stair, the low probe
line (the feet + 6.5) passes over the stringer's face and the head line over everything, so nothing holds the body off
the edge; a tick whose centre lands in the crack finds the road 15 below (`FUN_005b5d40`'s vertical probe,
D:L470163-470290, finds it there as the port's `selectFloor` does) and the body falls into it. That fall is the
original's rule as read (a point probe) and is not changed.

**The measurement** (`packages/viewer/test/crossroadsStairPocket.test.ts`, disc tier; a standing `Walker` placed at
(736.5, 42.5, 841.5), full stick 120 ticks in each of eight headings):

| heading | before the fix | after |
|---|---|---|
| N (-z) | 0.00 | 73.08, up the stair to (739.81, 68.19, 768.50) |
| NW | 0.00 | 65.18, to (683.50, 42.50, 803.56) |
| W (-x) | 0.00 | 53.00, to (683.50, 42.50, 841.50) |
| SW | 0.00 | 120.22, to (656.43, 45.88, 931.18) |
| S (+z) | 0.00 | 124.09, to (739.81, 41.44, 965.54) |
| SE | 0.00 | 126.36, to (827.46, 41.44, 929.21) |
| E (+x) | 0.00 | 22.00, onto the stair at (758.50, 49.87, 841.50) |
| NE | 0.00 | 76.25, to (758.50, 68.19, 768.50) |

What held it: the stringer's face is met by the low probe line (49.0 at the pocket; the head line at 61.894 is over the
face's top), so every sub-step's position is pushed to the stand-off x 739.8 (`WALL_PROBE_READING` r 3.5). There the road
has ended and the only floor is the stair at 49.87, **7.37 over the feet** -- over `step_height` 6.5, inside
`FUN_005b5d40`'s window of 20 -- and the port's grounded step refused any floor more than `step_height` over the feet.
West, the push away from the face would carry the body through it and `crosses` refuses it. So no direction was open.

**The decision: (b), the port trapped where the original does not, by this read.** The original compares no floor rise
with `step_height` in the walk (research 86 s6.5): `step_height` (`DAT_0044c26c`) lifts both ends of the segment query
the move solver makes from the actor's position to the moved one (`FUN_005483d0` D:L413711-413731, the query
`FUN_0031e1d0`), and a polygon that line meets steeper than `max_slope` (`+0x14 <= DAT_0044c268`, D:L413736; 0.6428,
research 201) and not VOLUMETRIC or LIQUID stops the move (review, 2026-10-09: that query runs only in the contact branch, once a wall
contact exists, D:L413673-413678, and it does not end at the moved position: it looks ahead along the velocity by
its length plus the speed along it, at least 5.25, 10.5 standing, or 11.46, D:L413686-413711; the face a body meets
first is `FUN_0054aa30`'s probes at `step_height`, D:L415167, section 2.1, which the port's low probe line stands for);
the floor is `FUN_005b5d40`'s pick, refused only when more
than 20 over the feet (D:L470232-470274) -- the airborne sub-step's rule since OWNER-5 (research 86 s6.3). The rise
rule was the port's own from W2.2b (`fbc82b31a`), cited to `dynamics.rdr`'s field, not to a function. The stair's
surface (n_y 0.83) is no polygon the query stops at, and nothing else stands between the pocket and the stair, so the
original's body is not held there. **The fix** (`mover.ts` `Walker.step`): the rise rule is gone; the probe line at the
feet + 6.5 (`wallProbeHeights`, `crosses`) is what stops a body at a face taller than 6.5, and the pick's window bounds
the rest. Every map: a floor 6.5 to 20 over the feet with no wall face in the way (a stair's side edge, a face-less
ledge) is now stepped onto **where no floor lies at or under the feet + 6.5 at the new point** -- `selectFloor` takes
the highest floor at or under the origin + 1 whenever one exists, so the old rule could only fire on its "else the
lowest" pick (a table 10 high over open ground is walked under, as before); one with its face is stopped as before (`walk.test.ts`: a 7-unit face stops the mover; a
face-less 7 and 19.5 are stepped onto, 21 is refused). The harness's route (`e2e/menuMatch.ts` `route()`) and the spec
are unchanged.

**Not the commit.** No commit between `23bfefbf` and main made the pocket: the rule is from W2.2b, and whether a run's
tick lands in the 0.2-0.4-wide crack depends on the frame and look timing (the bisect's non-monotonic result).

**Not settled (owed).** West leaves only through the port's stand-off (pushed onto the stair, over the stringer's top
53.25 and off its far face); the original removes the velocity into a contact (`FUN_005483d0`
D:L413541-413560) and pushes by the contact's depth less 1 (D:L413602-413614), so its way west is not read. A capture would settle the whole: on the original, a
SEAL walked down the west edge of MP72's stair at about x 737, and one walked into a face-less 7-20 rise. The
review's disc sweep (about 6,000 walks on MP72, MP6 and MP2, old rule against new) found one other divergence, a new
reachable spot to capture too: on MP6, a walk from (743.2, -30, 2007.2) heading +z now steps 12.36 up onto
`worldmodel/tank` (a truck's fuel tank) at (720.0, -17.64, 2029.5), where the ground `g73` ends at x 720; the old rule
stopped the body at that edge. The browser
spec (`menuCrossroads.spec.ts`) passed with this change (the playtest batch's Log, 13:08Z and 13:52Z: test 1 five of
five, the file's four tests).

### 2.7 The steep-rise refusal: removed (LATER 590, closed 2026-11-05; bounded 2026-10-31, `STEEP_RISE_FACE_MIN_READING` retired)

*Reading, pending review* (segment-body-2 task S, `agent/sb2-590`, 2026-11-05: the refusal removed on the reads below;
measured off the disc headless; nothing measured on the original running). The interim bound that stood from 2026-10-31
to 2026-11-05 is kept below as it was filed.

**Closed: no rise is refused for a floor's slope.** Re-read at the source for this close:
- the walk compares no rise: `FUN_005b5d40` (D:L470163-470290) keeps the highest floor at or under the origin + 1, else
  the lowest, and drops it only when it is more than 20 over the feet (D:L470272-470274); no normal is read;
- a steep face stops a body only where `FUN_0054aa30`'s records at the feet + `step_height` 6.5 meet it (`DAT_0044c26c`,
  D:L415167) and `FUN_005483d0` resolves the hit -- a normal under `max_slope` levelled, the move's part along it taken
  away (D:L413533-413567) -- or where the contact branch's look-ahead, lifted by `step_height`, meets a steep unflagged face
  and zeroes the displacement (D:L413711-413736);
- steep ground under the feet slides only where `FUN_0054f330` makes it eligible (research 201 s3).
The interim stood in for the segment body; with the segment body on `main` (B203, §2.9) the refusal is removed, with
`STEEP_RISE_FACE_MIN_READING` and `faceHeight`. Held by `viewer/test/steepRise.test.ts` (it replaces
`steepRiseBounded.test.ts`).

**What it frees** (the disc, headless):
- MP9's trunk crease at `land_04/congo2_tree4`'s west-north-west foot, (1794.86, 127.00, 1747.50) (LATER 687's sweep; 24 of
  its 276 ground routes ended there): standing and crouched every heading now leaves it, 6.3-56.8 in 2 s (was
  0.00-0.18); the 276 routes re-run end stuck in 0 (was 24). Prone, the rest still moves 0.00 in every heading, with or
  without the refusal (the prone jam, D:L413602-413611); a stand press frees it.
- MP7's `g537` trough (1242.1, 118.22, 1569.5): headings 90, 135 and 180 leave it (were 0.00). Heading 90 crosses the
  faces (8.70 and 10.28 tall, n_y 0.50 and 0.61) on a grade near 0.25, rising 6.87: no record meets a `g537` face on the
  way -- the centre record at the feet + 6.5 passes over them -- so it is the source's walk, not a regression. (The interim
  record read `g537` as "still refused"; that was the refusal, not the segments.) The crossing also rests on
  `SLIDE_SPAN_MEASURE_READING` 'column' (`./steepSlide`): the faces' column span under the feet is under `SLIDE_SPAN_MIN`
  4, so `FUN_0054f330` (D:L417237) does not make them slide; under 'vertices' (the polygons' 8.70 and 10.28) they would
  slide the body and it would not cross. The capture below settles the two together.
- Vigilance's pocket (the owner's report): still free in every heading.
- MP51's bridge sides (§2.8, BOT-STRAND-S53): from (629.76, 24.78, 936.11) headings 218 and 234 now walk off (71.5, 88.8;
  were 6.2, 15.5); 202 and 282 still stop within 4 (another cause).
- MP51's bot graph: 3 edges gained, none lost (`match/test/navigationGraphIdentity.test.ts`); MP2's unchanged.

**What a tall steep face does now** (synthetic, `steepRise.test.ts`, `walk.test.ts`, `steepSlide.test.ts`):
- walked at from a flat floor, a face wound with its normal up (n_y 0.62, 0.50, 54 degrees) holds the body off by the
  segments at every heading tried, the same with the refusal or without -- the refusal never acted there;
- a face the segments do not test -- ditype 1 (bit 1 clear), or wound with its front down (research 281 s4.3) -- is
  stepped onto, and the slide's entry speed (the uphill velocity's part along the fall line, `FUN_0054edf0`, research 201
  s3) carries the body up a little before it turns back: never a `step_height` up (5.70 on a 55-degree ramp, 6.11 on a
  54-degree face);
- pressed straight up a sliding face, the body treads in place (each uphill step taken, the slide bringing it back).

**The six-map sweep** (scratch, main's one line restored against none in one process; MP9, MP51, MP72, MP7, MP73, MP1;
up to 200 spots 2 off the foot of a steep face at least 6.5 tall, 100 on such faces, 100 on walkable ground; stand, crouch
and prone; 8 headings, 60 ticks; a stall is under 1 moved): 54,240 runs, stalls 10,129 -> 9,897, 244 freed, 12 new (3
spots x 1 heading, stand and crouch, each a body laid on a steep sliding face -- MP9 `land_20`, MP51 `wc18/ground_wc18`,
MP72 `sandbags2` -- and pressed up it: under the refusal it slid off, 1.69, 1.78 and 46.06, now it treads where it was;
each of the three keeps 7 of its 8 headings out); spots stuck in all eight headings 317 -> 310 (7 freed), none new. 141 runs climb at least `step_height` in
total on faces the refusal held; in none did the walker's own records meet the polygon it climbed (on MP7's `g125_2` the
side line met a neighbouring polygon of the same face, and the resolution carried the body along it). The
tallest, by a body's rise over its start: placements on near-vertical faces (n_y 0.09-0.21) pushed by a neighbour's
records during the slide (MP9 `congo2_tree2`, MP51 `wc06A`), an oblique walk along MP7's `g125_2` (n_y 0.59-0.64) with
the side line's hit resolving the move along it, and MP1's dredge, where no floor lies at or under the feet + 6.5 and the
pick takes the lowest, 13.5 up (§2.6). The report is agent-mail `segment-body/sb2/S-REPORT.md`.

**Untested (LATER 713).** Bodies placed on near-vertical floor polygons (n_y 0.09-0.21: MP9 `congo2_tree2`, MP51
`wc06A`) are now lifted by a neighbour's records during the slide; no walk in the sweep reaches them, and whether a jump
or a fall can land a body on them is not swept.

**Owed (a capture, not a blocker).** A SEAL on the original walked at MP7's `g537` from its trough on heading 90, pressed
up a sliding face (MP9 `land_20` at (1352.92, 34.79, 1107.93), yaw 90), and run at a steep face over flat ground: the
slide's entry speed and the treading are the port's model of `FUN_0054edf0` (research 201 s3).

*The interim, as filed 2026-10-31:*

**The rule as it stood.** `Walker.groundEndpoint` refused a grounded step onto a floor that rises and is steeper than
`max_slope` 50 degrees (`if (rise > 0 && floor.normal[1] < MAX_SLOPE_COS) return false;`). The rule came with W2.2b
citing no function, and section 2.6 removed its sibling for the same want of a source: the walk (`FUN_005b5d40`
D:L470163-470290) compares no rise, and a steep face stops a body only where `FUN_0054aa30`'s probes at `step_height` 6.5
meet it or the move solver's segment query lifted by it does (`FUN_005483d0` D:L413711-413736). LATER 590 records the
rule's want of a source and OBF-21's measurements: lifting it everywhere freed 23 of the ledge sweep's pinned walks and
pinned 11 new ones (MP10's jungle trees among them); keeping it only where the face would slide the body freed 5 and
pinned 9.

**The reported spot** (the owner, nightly v0.3.32, read with the page's hook): Vigilance (MP51), feet
(711.610, 65.773, 1150.560), yaw 29.206 -- on the low side of `wc18/ground_wc18`'s rounded cap, a bevel of n_y 0.455 whose
polygon is 5.5 tall (y 64.3-69.8), with the original's wall-only collision `wc18/di_walls_wc18` (ditype 2, camera type 0)
3.5 ahead, a vertical quad y 61.5-99.4 that the original's column probe tests and so is kept.

**The bound.** The refusal holds only where the floor polygon's own height is at least `step_height`
(`STEEP_RISE_FACE_MIN_READING` = `SEAL_TUNING.stepHeight`, 6.5) -- the height of the original's own segment query over the
feet -- and a shorter steep lip is walked over. The measure is the polygon's own height (top minus bottom), the port's
choice: it is not the face's top over the feet, so a tall polygon whose top is under the feet + 6.5 (MP7's `g537`, 8.7
tall, its top 4.5 over the feet at the sweep's spot) is still refused; "top over the feet at least `step_height`" is the
alternative a capture may choose.

**Measured** (the disc, `ledgeCase.probe.test.ts` and `ledgeSweep.probe.test.ts`: the code as built with no override,
against `OBF21_NO_STEEP_RISE=unbounded`, the rule as it stood): at the reported spot, eight headings from the reported yaw -- the unbounded rule moved
0.0-0.07 in five of them (standing and crouched), the bound moves 6-102 in every one (out over the cap, and up the hill
in the two headings back); prone was never fully held (2-10). The 22-map ledge sweep (OBF-21's, 40 edges a class a map): its
stuck walks unchanged (145 before and after; MP10's jungle trees not newly pinned), its walks stopped short of the edge
with no wall hit 335 -> 325 -- ten freed (MP73 nine, LATER 590's rim `g5788`, 1.53 tall, among them; MP61 one), none
new (the sweep walks off edges, so it reaches no pocket like Vigilance's). LATER 590's other named spots: MP72's Charlie
lip `table_slanted` (1.84 tall) -- the prone crawl at yaw 0 now goes 21.6, down onto the road (was 0); MP7's `g537`
(8.70 / 10.28 / 8.82 tall) still refused (the review's walks, 2026-10-31). Held by `viewer/test/steepRiseBounded.test.ts`, removed 2026-11-05 (the spot, eight headings,
standing and crouched; disc-backed).

**Not settled (owed)** *(as filed; closed 2026-11-05 above)*. LATER 590 stays open: the rule's source-faithful removal, after a capture on the original of a
SEAL walked over MP73's `g5788` rim and MP7's `g537`, and up a long steep face (the slide-back that would replace the
refusal is the port's own model of `FUN_0054edf0`, research 201 section 3).

### 2.8 The near-vertical floor: r0004's push off it (`STEEP_FLOOR_CONTACT_READING`; MP51-FLOOR-TRAP, 2026-11-02)

*Reading, pending review* (6d's implementer; source inspection of r0001's decompilation and of r0004's code by
disassembly -- the r0004 investigation's `mipsdump` / `ndiff`, OT.R97; headless disc probes of the port; nothing
measured on either original running).

**The report.** BCMP MP51 s41 (BOT-DOOR-PRESS): bot 227 stood from t20070 at (1506.609, -68.455, 678.891), stick about
0.85, velocity 0, no wall hit, slide speed 0 -- MP51's long-known stair hotspot @1520,-50,660 (LATER 612 step (a), on
its own branch) and s37's bot 232 on `agent/stair-giveway`, so no one branch's.

**The spot, off the disc** (`RUN/MP51.ZDB` through `simMapFromBytes`, `groundGrid`, `groundPolygons`): the stair
`worldmodel/wc11` (n_y 0.833) ends at the canal; its right side is a triangle of the same model, (1504.148, -68.187,
684.603), (1512.515, -69.098, 665.182), (1512.128, -54.386, 665.416), normal (0.919, 0.018, 0.395) -- a stringer
face 1.5 degrees off vertical whose xz shadow is a sliver about 0.09 wide at z 678.6. Between that face's foot and
`canal_wc11`'s edge (1505.385, 682.106)-(1512.515, 665.182) is a hole in the collision about 0.13 wide (no polygon a
vertical line meets; the bot's own rounded point is in it). In the sliver the face is the only floor: the probe
(`FUN_002d3030`'s surface loop and `FUN_002dd150`'s edge test, desktop research 23 section 1.1 items 6-7) has no
normal test, and `FUN_005b5d40` (D:L470163-470290) picks it, as the port's `probeGround` / `selectFloor` do.

**Why the port's body froze** (a standing `Walker` at (1506.714, -68.454, 678.646), the face's own height there; every
one of eight headings, 120 ticks at 0.85: moved 0.00 -- `main` eb5a8d987 unchanged). The face is steeper than
`max_slope` and its column span 4.59 is over `SLIDE_SPAN_MIN`, so the slide runs (`FUN_0054f330` D:L417208-417246) and
its step replaces the stick's (`FUN_0054edf0` D:L417156-417160, `+0xf44` / `+0xf4c`): `speed dt n_y (n_x, n_z)`, about
0.001 a tick at n_y 0.018. That step ends over the hole, no floor is under it, and the move is not taken; the speed
clears (`slideOrMove`'s stuck rule) and the next tick starts again from 0. The jump is refused on that floor
(`actor+0x1348` under cos `max_slope`). No input moves the body.

**r0001 holds it too, as read.** The slide's downward search walks 1.0 to 10.0 times the step (D:L417164-417179,
`FUN_005b4f30`), at most 0.01 here, inside the hole; the move is taken and the tick's probe misses, which with
`DAT_003df1c8` set (1 in the ELF) puts the actor back at its last hit and zeroes the slide speed `+0x1340`
(`FUN_005b0420` D:L467091-467103, the zero at D:L467098). So r0001's body re-enters the same tick forever.

**r0004 pushes it off** (OT.R97: r0004 is the spec). `FUN_0054f330`'s twin (r4 0x554180-0x554354; 56 words grown by
62) keeps r0001's test and adds two blocks after a successful extent read:
- standing or crouched, span at least 4 (the slide runs): when `+0x1340` is 0 (r4 0x554248-0x554258), `n_y` under 0.1
  (`0x3dcccccd`, r4 0x554260-0x554278) and the actor matrix's third row -- the back axis (research 86 section 3.8) --
  dotted with the floor's (n_x, n_z) is over 0 (r4 0x554280-0x5542a0, `mula.s` / `madd.s`): the body faces into the
  face. Then three zeroes into r4 `+0x1354..+0x135c` (r0001 `+0x1350..+0x1358`, the carried velocity; r4 0x5542a4-
  0x5542d0) and `FUN_005b0c10`'s twin (r4 0x5b6a60; r0001 D:L467321-467340) with the floor: the contact record
  `+0x1100..+0x111c`, which r0004's twin keeps only for a face steeper than `max_slope` (its 8 new words).
- prone: when `+0x1340` is 0, the same zeroes and record, with no `n_y` or facing test (r4 0x5542e0-0x554328).
The driver already pushes off a set record after `FUN_0054edf0` (D:L416578-416613; r0001's only writer of the record on
this path is the walk-off's `FUN_0054a8b0`, D:L414474-414512, which the port does not model): `FUN_0054a6d0`
(D:L414410-414469) with 6.0 standing (`0x40c00000`, D:L416613) -- prone `max(7, |8 x the back axis . n|)` -- takes the
moved feet P (the position plus the frame's displacement), the plane of the record's point and normal (`FUN_00286e20`),
and `t` = the plane's crossing along P - 6 n with P's own y (`FUN_00286db0`): `t` = n . (P - X0) / (6 |n_xz|^2). Under
1 it raises each axis of the displacement to `n 6 (1 - t) 0.7` in that axis's sign. A standing body's record goes at the
tick's own probe: `FUN_0059afd0` sets `+0x1061` bit 0 on a grounded tick (D:L456356-456361) and the hit clears the
record for any stance but prone (D:L467106-467121); a miss clears it too (D:L467101). **The frame's order** puts that
take after the push: the task list runs `entity_tick` (4.6, D:L50925) before `entity_post_tick` (6.0, D:L50929);
`entity_tick` calls each object's slot +0x18 (D:L145096-145108), the SEAL's driver `FUN_00550ef0`, whose +0x28 call
(D:L418458) is `FUN_0054d9a0` with the slide, the record and the push (research 313; 230 §5.2.2); `entity_post_tick`
calls every object's +0x20, then every object's +0x24 (D:L145065-145071) -- the SEAL's `FUN_005506a0` (the move
`FUN_005483d0`, which clears bit 0 and sets it again through `FUN_0059afd0`, D:L413942-413945, then the probe's queue
`FUN_005b0840`) and `FUN_00550570` (the take, D:L417771; the words at 0x6691c0 and 0x6691c4, research 251 §12.5). So in
r0001's frame the push is one tick's: at the spot, 4.2 along (0.919, 0.395), over the hole onto `canal_wc11`.
*Two readings, per parity clause 7* (the frame order is r0001's; r0004's `FUN_005483d0` changed, +113 words, and its
bit-0 write is not re-read there): (a), built -- the record cleared in the push's frame, one push; (b) -- the record
outlives the frame and tick N+1 pushes again at `t` about 0.7, about 1.26 more along the normal (`n 6 0.3 0.7`). Owed:
r0004's `FUN_005483d0` bit-0 write re-read, or a capture of the push's distance on r0004.
(W14 B1 2026-11-28; reading) Pointer: atlas lead L399 -- r0004's Climb (r4 0x00586110) clears `+0x111c` through SetFloorContact(body, 0) (r4 0x5b6a60, D4:L482957) on every path that does not refuse, a bound on how long reading (b)'s record can outlive a climb.

**Built** (`mover.ts` `slideOrMove`, `STEEP_FLOOR_CONTACT_READING` `{ normalY: 0.1, distance: 6, gain: 0.7 }`): the
standing and crouched block, its one-tick push over the slide's step, the carried velocity zeroed. Its readings: the
back axis is the port's `(sin yaw, cos yaw)` (the climb's facing reads the same row, `climb.ts` `CLIMB_FACING`); the
record's point is the floor's hit under the feet (the probe's, `+0x400`) and P's y the feet's (the port writes no
`+0xf48`, so the slide's downward search is not in `t`; n_y 0.1 or less makes that term at most a tenth of the height).
Held by `viewer/test/steepFloorContact.test.ts` (disc-backed): facing into the face (on its normal and 40 degrees
either side) the body is off it and on the canal (n_y over 0.9) in one tick; facing away it is held as before (r0004
pushes nothing); the bot's own case -- held facing its patrol leg (1529.8, 696.1), freed the tick it faces its
recovery leg (1492.3, 686.1).

**Built, the prone block (R4P-107, 2026-11-24; reading, pending review)** (`mover.ts` `slideOrMove`,
`STEEP_FLOOR_CONTACT_PRONE_READING` `{ min: 7, scale: 8 }`): a prone body whose slide has not started takes the same
zeroes and push on any face steeper than `max_slope` (a sliding floor: `slideEligible`'s prone case), with no `n_y` test
and no facing test (r4 0x5542e0-0x554328), at the driver's prone distance `max(7, |8 x back . n|)` in place of 6
(D:L416578-416613), the same 0.7 and `t`. *Was*: prone exempt, so a prone body could lie on a face too steep to stand on.
Held by `viewer/test/r4p107ProneSteepPush.test.ts` (synthetic, a steep band of n_y 0.24 between two floors): the standing
control is not pushed (over 0.1); prone at three facings is pushed `n_x d 0.7` in one tick onto the low floor, facing
up and down the face alike (the fabs), side on less; mid-way up a 200-tall face the body is held one game frame, then
pushed once, takes off and falls (the re-review's merge condition). Owed to raise it: a capture of a prone body on a steep face on r0004.

> **Second read (patches-contrib, 2026-11-24, non-author; pilot/walls/r4p107-prone-push.second-read.md):** the prone push itself is upheld (r4 0x5542e0-0x554328: stance 2, slide speed 0, no span / n_y / facing test; the record only at n_y <= 0.6428; the distance and the 0.7 push; r0004-only). CORRECTED: the push is NOT one push for prone. The take clears the record on a grounded hit for every stance EXCEPT prone, in both builds (r0001 D:L467119-467120, r0004 D4:L508340-508341: `if (stance != 2) record = 0`), so the original keeps the prone record and (inferred; the plane / t functions not reached) keeps pushing against the old plane until t >= 1, a probe miss or a landing. The port pushes once, when the slide has not started, and stops once the slide speed is non-zero: a NAMED DEPARTURE (LATER, owner seat-walls). Also: the record is written only when the floor's material class is not 1 and the extent read succeeds (r4 0x5541c8-0x5541d8, 0x554204; the port checks the extent, not the class); and the original's back . n is 3D (the matrix's back row against the full normal) where the port's is (sin yaw, cos yaw) -- a prone matrix tilted with the slope would give ~7 at every facing (the tilt not traced). The +0x1340 at line 751 is r0004's +0x1344.

**The push is a displacement, never a velocity (LATER 833, 2026-11-10).** *Reading, pending review* (seat 00's research
workflow: two readers -- r0001 by its decompilation, r0004 by disassembly -- and two independent re-readers at the
source who tried to refute them and could not; the fix's fresh review re-reads it again; nothing measured on the
original running). **The report:** server recordings of 2026-11-09/10 (80 matches, build 8882b74b5) hold 15 launches of
250.5-251.7 u/s from 18-65 u/s in one snapshot, every one a human body at a floor under n_y 0.1: 10 a one-tick 3-5 u
step, 5 walk-offs that flew 46-282 u (Night Stalker's ledge at (2167, 150, 1554): 209 u of flight and 72 u of skid,
82 down). The built push wrote `s.vx = dx / dt`: 4.2 u in a 1/60 s tick is 252 u/s, which the walk-off's `takeOff`
(`this.carried = [vx, vz]`) or a running jump on the next command carried into the air. **What the original does**, in
both builds:
- The driver `FUN_0054d9a0` fixes the velocity first: `+0x64` = the clip's local velocity `+0x2c` turned by the
  orientation `+0x70` (`FUN_00306fd0`, D:L416515) plus the controller's `+0x1a4` (D:L416516-416519), and only then the
  frame's displacement from it, `+0xf44` = dt `+0x64` (`FUN_00309180`, D:L416520). The slide (D:L416558-416561;
  `FUN_0054edf0` writes `+0x1340`, `+0xf44`, `+0xf4c` and `+0x2e4`, never `+0x64` or `+0x38`, D:L417052-417186) and the
  push (`FUN_0054a6d0` from D:L416580-416614, its stores `+0xf44` / `+0xf4c` alone, D:L414441-414462) come after.
- The move `FUN_005483d0` takes the displacement (wall-cut, D:L413532-413611) and, at its tail, copies `+0x38..+0x40` =
  `+0x64..+0x6c` (D:L413963-413965), the frame's last write of the velocity: the clip's, from before the slide, the
  push and the walls (section 2.9's r0004 ditch capture holds the same, proven: a jammed body moving 0 with `+0x38` =
  `+0x64` = (-65, 0, 0)).
- The walk-off -- `FUN_005af930` (entity tick, D:L418169, before the driver), its else branch -- copies
  `+0x1350..+0x1358` = `+0x38..+0x40` (D:L466972-466974; `FUN_0057e050` D:L440729-440731 the same), so the carry is the
  push frame's clip velocity, never the push over dt (which would be about 126 u/s at the 30 Hz frame, 252 only in the
  port's 60 Hz tick). Whether a 4.2 u step over an edge is a walk-off at all is `FUN_0059ad30`'s 3.0 (`DAT_0044c264`,
  D:L328372; r4 0x44f5f4, stored at r4 0x42d9a8-0x42d9b0).
- r0004 keeps the order and the copies: the velocity and its displacement r4 0x552b00-0x552b50 (`FUN_0054d9a0`'s twin
  0x552790), the airborne carry r4 0x552bb8-0x552bc4 (r0004's carry is at `+0x1354..+0x135c`), the pushes after them
  (jal 0x54f3a0 at r4 0x552ed8 and 0x552f04; `FUN_0054a6d0`'s twin, word for word, its actor stores `+0xf44` /
  `+0xf4c` at 0x54f4d8, 0x54f4fc, 0x54f52c, 0x54f54c), the move's tail r4 0x54e644-0x54e65c, the walk-off's copy r4
  0x5b5a28-0x5b5a40 (`FUN_005af930`'s twin 0x5b5660). r0004's contact block zeroing the carry does not reach a walk-off,
  which writes the carry anew from `+0x38`.
- New in r0004 and not modelled: the `Jump fall` start's twin (r4 0x5832ec-0x583344) zeroes `+0x2c..+0x34` and
  `+0x38..+0x40` before the carry when `+0x105f` bit 2 is set (the turn and step actions, whose velocity is a root
  delta over dt) -- a further guard against carrying a positional delta; moot in the port, which gives those actions
  no such velocity.

**Built** (LATER 833): a pushed tick keeps the clip's velocity -- `slideOrMove` writes `s.vx` / `s.vz` (and the slide
reading's `bodyVelocity_`) from `dx / dt` only when no push was taken (`t` < 1). A contact tick whose push is not
taken (`t` >= 1) keeps the slide's `dx / dt` as every slide tick does: the original keeps the clip's there too, but
that is LATER 841's, not changed here (the fresh review's finding, 2026-11-10). Held by `viewer/test/steepPushCarry.test.ts`
(disc-backed): four reported walk-offs (MP72's medical crates, MP7's ledge and its +x lip, MP51's lip at (1302, 721)),
each from its recording's row, are pushed (3 u or more in a grounded tick) and walk off with every speed and carry
under 70; and The Ruins' (MP12) jump pressed after a grounded push carries the clip's velocity and lands within 30 u
(the push's 252 flew it 113). RED on `agent/mega` ef502986c: all five at 251.2-251.7. `steepFloorContact.test.ts`
unchanged (the MP51 sliver's push still frees the bot). **Readings on this:** (a) `+0x1a4`'s writer is unread (likely 0
for a player); (b) on a push frame that ends in a walk-off, `FUN_0059ad30` clears bit 0 before the take tests it, so
the record outlives the frame and the next frame's driver can push once more, as a displacement only (r0001 and r0004
alike) -- the port's one push does not model that second push (a further 1.26 u at most); (c) the port's slide frames
still write `s.vx = dx / dt` and its walls cut `s.vx`, where the original's `+0x38` is the clip's on every frame --
LATER 841, not changed here. Owed for **proven**: an r0004 capture of a SEAL pushed off a near-vertical lip and walking
off it, `+0x38`, `+0x64`, `+0x1354` and the position over the push frame and the next two (MP7 (2167, 150, 1554) +z).

**Not built (owed).** (1) The prone block: it needs the persisting contact record (a prone body's is not cleared by the
probe, D:L467119-467121) and the driver's prone distance, and changes every prone body on every slide; with it, the
walk-off's `FUN_0054a8b0` record, which the port lacks in r0001 too. (2) r0004's other changes to `FUN_0054edf0` (r4
0x553be0, +25 words): the downward search's hit on walkable ground clears the slide speed (r4 0x553fb0-0x553fec), and
the slide's exit landing (`FUN_005af590`) is skipped for stances 8-10 (r0001 9-10) and when the top action's byte
`+0x2b` is 8 (r4 0x5540c4-0x5540f0). (3) A capture on the original (r0004) of a SEAL in that sliver, facing each way.
**What a bot does** (OT.R81, not this note's): a bot facing its route away from the face stays held until it turns
into it; its stall recovery's leg back up the stair does that.

**Bot 235 (BOT-STRAND-S53), a different cause.** Its bin @640,24,940 is not the canal pocket under the bridge (a body
placed there from y 24-28 drops to the canal at 11.56, wedged under `di_bridge_wc13_*` -- `crosses` refuses every way;
a placement artefact). Walked from the bridge node at (629.76, 24.78, 936.11), headings 202-350 degrees stop within 5
on `worldmodel/wc13A/di_bridge_wc13_sides` at y 23.4-26.1 (n_y 0.518-0.533, column span 0.27-0.49, so no slide):
every step, whole and split by axis, rises onto the next `_sides` polygon (n_y 0.518, taller than 6.5) and is refused
by the interim steep-rise rule (section 2.7, `STEEP_RISE_FACE_MIN_READING`; LATER 590, which has no source in the
original). That is LATER 590's, not this push's (no floor there is under n_y 0.1); not changed here. (LATER 590 closed
2026-11-05: headings 218 and 234 now walk off; section 2.7.)
### 2.9 The segment body (SEGMENT-BODY, 2026-11-02; `WALL_BODY_READING`; LATER 283, LATER 620)

*Reading, pending review* (the gameplay lane, on 5d's decision between readings, OT.R53: "the port's disc body with
two-sided faces is the departure; the original's segment body with front-face-only hits is the reading"; the owner's
"Fix this", Q4's default "from the reading, no interim escape"). Transcribed from r0001 (`socom2_game.elf.decomp.c`) and
checked against r0004, the spec (OT.R97), by the parallel reader's `agent-mail/evidence/segment-body/R0004-SEGMENTS.md`
(itself a reading, pending review); measured headless on the fixtures and the disc. Nothing here is a capture.

**The body.** `FUN_0054aa30`, the controlled body's branch (the controller's vtable +0x2c answers, D:L415341 on):
- *The class* (D:L415113-415133): standing and crouched r 3.5, prone (`bVar5`) r 8.0; the height `fVar22` the feet +
  `step_height` 6.5 (`DAT_0044c26c`), prone the class height x 0.5 = 3.0 (D:L415231-415233).
- *The direction* `fStack_10` (D:L415134-415166): the frame displacement `+0xf44` normalised in three axes, or the
  facing (the matrix row +0x20 negated) when every component is under 0.0005 (`bVar7`, D:L415135-415150); times r x 1.4.
- *The side* `fStack_20` (D:L415171-415220): (-dz, 0, dx) of the displacement (of `fStack_10` when still), normalised,
  times r; `uStack_30` 0.3 of it, `uStack_40` 1.2 of it.
- *The records, in order* (each `FUN_0054f410`, D:L417251-417272):
  1. the centre: the feet + h to the feet + 1.1 `fStack_10` (`uStack_60`, D:L415235) + the displacement + h
     (D:L415401-415433); x 1.75 more (`DAT_0064fce8`) while the stance word is 0 or 1 and the body-frame velocity's z
     `+0x34` is over 0.01, or crouched and under 0 with `+0x21c` bit 2 clear (D:L415354-415371). **Forward is -z in that
     frame** (`FUN_0057a330` D:L438978-438984: `+0x34 = -stick x speed`): the 1.75 is a standing body BACKING and a
     crouched one moving either way -- §2.1's "a moving standing body's centre reaches 9.43" read +0x34 as forward;
     standing and running forward the centre reaches 5.39;
  2. the head line: the feet + the head node's y + 2 (D:L415441-415443) to `fStack_10` + the displacement while the
     `firepoint` node `+0x14bc` is clear (D:L415444-415456); with it set (D:L415457-415523), when the row +0x20 (the
     BACK) dotted with the direction is under 0 -- the body moving FORWARD -- or the body is still, and the top play's
     looped bit with `FUN_00286c90(+0x458)` over 0 and the stance word not 5, or prone, or the actions 0x11 / 0x13 /
     0x19, the end is the row x (the row . 1.1 x `+0x14b0`): along the facing by 1.1 x the muzzle's forward part --
     9.46 standing, 12.58 crouched, 15.94 prone (`SEGMENT_FIREPOINT_READING`, §1.3's table) -- plus the displacement;
     §2.1's note had the condition the other way round (the row taken for the facing);
  3. standing and crouched, the side lines: the feet + `uStack_30` + h to the feet + `uStack_40` + `fStack_10` + the
     displacement + h (D:L415549-415577), mirrored (D:L415789-415817);
  4. prone (not turning, not strafing) the side lines: the feet + 1.3 `uStack_30` - `fStack_10` to the feet + 1.3
     `uStack_30` + `fStack_10` + the displacement, at h (D:L415582-415621), mirrored (D:L415822-415861).
  Prone, each record's end is lifted through the root (`FUN_0054ecd0`, D:L416972-417027): the centre (D:L415426-415431),
  **the head line too** (D:L415531-415535; `PRONE_PROBE_TILT_READING`'s doc and `wallProbes.test.ts` had it level), and
  the side lines split over both ends (D:L415617-415620).

**A hit.** Each record's hits are the hull's one-sided crossings (research 281 §4.3: a start in front of the polygon's
own normal and an end behind it), over the movement's surfaces (bit 1 set, bit 18 clear). r0001 keeps a record's
nearest hit (`FUN_002d4cc0`) and drops the record when that hit's normal y is over `max_slope` or its material is flagged
in bit 0 or 1 (D:L413406-413457); **r0004 keeps the nearest hit that passes** (R0004-SEGMENTS (A)), and in the knock's
falls (`FUN_00588030`) skips the slope drop (B). Built: r0004's (`SEGMENT_HIT_PICK_READING` `'nearest-passing'`).

**The resolution** (`FUN_005483d0`, every tick, airborne or not, D:L417822-417826): in the list's order, each hit's normal
levelled (y under `max_slope` made 0) and normalised (D:L413538-413541); in the jump's and the knock's actions (`FUN_00587f50`
8 / 9, `FUN_00587f10` 10 / 11, `FUN_00588030`) the displacement is put out by the record end's depth behind the face
(D:L413543-413556), otherwise it loses its whole part along the normal (D:L413557-413567); the carried velocity
`+0x1350` its part into it (D:L413588-413594). The depth |(end - hit) . n| of the controlled body's hits, the deepest kept
(D:L413571-413585). **The jam** (D:L413602-413611): the deepest over 1 with the body prone (the actions 0x1a / 0x1b /
0x1c, the prone strafes, or the stance word 2) or with more than two hits puts it back where the tick began (the
displacement zeroed; the copy is the orientation, §2.11); otherwise the depth less 1 is added along the deepest's normal
(D:L413612-413614). **The look-ahead** (D:L413673-413800), with a hit and no slide speed: prone and turning (`+0x23c`)
jams; else from the feet + `step_height` along the resolved displacement, its horizontal length plus 11.46 prone, or plus
the larger of 5.25 (crouched 10.5) and the `firepoint` offset dotted with the direction; a steep unflagged hit zeroes the
displacement; then from each hit 0.1 of the way back to its record's start (`FUN_00308fc0`), along the displacement made 2
long when its horizontal length is under 2, the same. **The look-ahead's hit is ONE hit** (B2-7, LATER 1672; reading,
pending review -- atlas-parity's r0004 read, Opus; the Fable review PASS WITH FINDINGS, reviews/lookahead/REVIEW.md sha256 18c32c30...): the nearest `GetIntersect`
(r0004 0x0033b7e0 D4:L241215-241235; r0001 `FUN_0031e1d0`) returns -- its collector keeps every crossing of a polygon
with bit 1 set and bit 18 clear (0x002ef7a0, D4:L195241-195405; D4:L195336, D4:L195339), and the pick takes the nearest
to the cast's start with a strict compare, an equally near one the later in append order (0x002f1bd0,
D4:L196397-196453; read) -- and it zeroes the displacement only when
THAT hit passes the slope and material test, with no IsFallBlend bypass (D4:L453966-453999, D4:L454019-454050 =
D:L413712-413820) -- r0004 changed only the records' per-part pick (`SEGMENT_HIT_PICK_READING`), not the look-ahead's.
The port's `Walker.lookAheadHit` since; was the records' `segmentHit` (the nearest PASSING hit, the knock falls' slope
bypass). LOOKAHEAD-STOP-r0004 (MP5; sha256 fd8e5630...) does not discriminate the two in the port: 0 disagreements in 706
look-ahead calls on its run lines, and its knock falls never reach the look-ahead (their air records, after LATER 622).
"The nearest" is per collider FIRST (LATER 1712, built 2026-11-28; reading, pending review -- atlas-parity's read `w-later1712-firstcrossing/reading.md` sha256 bd37009a...): every node's
constructor sets `+0x80` bit 0 (r0004 `FUN_003343d0` D4:L236898-236899; r0001 `FUN_00316e30` D:L215827-215828), and the
collector stops a collider's polygon loop at its first recorded crossing while it is set (r0004 `FUN_002ef7a0`
D4:L195332, D4:L195381); r0004 clears it on five MP1 nodes only (land49, land58, invis25, invis29, land59; `FUN_002dcdc0`
D4:L186515-186531). Census: r0001 8,745 of 8,745 MP collision owners set, r0004 8,740 (the five), 8,390 with two or
more polygons. The port: `CollisionOwner.stopAtFirstHit` (false only where the node cleared it), `SegmentHit.index`
(the polygon's place in its collider), and `Walker.lookAheadHit` keeps each set collider's lowest-index hit, then the
nearest across colliders, then the slope and material test. It cuts both ways: an earlier-ordered steep face stops the
original where the nearest-crossing pick walked on, an earlier-ordered floor-like polygon lets it walk on where that
pick stopped. The collector's 0x100-record cap is a NON-CASE (with bit 0 one record a collider; the most collision atoms
in any MP 2x2 cell block is 242, MP83). The polygon order is READ (the Fable review on ATLAS, 2026-11-28): the original appends each polygon as
the reader walks the DI chunk in file order (r0001 `FUN_00313d60` D:L212414-212430) and the collector walks ascending; the
port keeps that order through `sceneGraph.ts`, `grid.ts` and `segment.ts`'s `index`. NOT YET (LATER 1712's remainder): the
body's per-part records take their hits from the type-2 batch collector (r0004 `FUN_00554360` -> `FUN_002f0c00` ->
`FUN_002eff40`), which has the same first-crossing stop (D4:L195767, D4:L195786, D4:L195863; r0001 D:L175276, D:L175295,
D:L175372), and the weapon line goes through `FUN_002ef7a0` too (via `FUN_0033b770`); the port's `Walker.segmentHit` and
`Walker.weaponLine` still take every crossing. Named, not traced: the look-ahead drops the slide's floor polygon before the
pick, where the original's call site shows no such exclusion (D4:L453958-453968); the 242 bound counts hull and clutter atoms. The slope's limit `max_slope` is the RAM value 0.6427876 (research 201); the static
initialiser `DAT_0044f5f8` reads 0x3f248d3b = 0.6427800 (likely cos 50 degrees computed at run time over it; not
re-measured).

**How it maps onto the walker** (`mover.ts`, `WALL_BODY_READING` `'segments'`): `Walker.move` resolves the tick's whole
move once (`resolveSegments` over `bodySegments`), then walks what is left in sub-steps for the floors; `fall` builds the
airborne tick's displacement (the carried move across and the game frames' fall) and resolves it before its floor pick.
Every `Walker` body is the controlled body's -- the page's, the room's players and bots (bots are the port's own seats):
the depth, the jam and the look-ahead run for all; `glideAi` (the hostages, an AI controller answering 0) keeps its
centre line. The port's tick is 60 Hz (PF.R8): the records add the tick's displacement, half a 30 Hz frame's.

**What replaces the disc for walls**: nothing of `r`: the stand-off is where a record first crosses a face -- head on
standing 9.46 to 9.46 + the move, at a face under the head line 5.39 to 5.39 + the move, crouched 9.43 or 12.58, prone
15.94 (the head line) or 12.32. **The floors and steps keep their own rules** (`step`, `groundEndpoint`, `selectFloor`, the
`[dx, 0] / [0, dz]` retry; the steep-rise bound of §2.7 until its removal, 2026-11-05): `FUN_005b0840`'s pick is not the wall pass, and none of them
reads a wall. **What replaces `crosses`**: the look-ahead (`SEGMENT_LOOK_AHEAD_READING`) and the records' own reach past the
move; `pushOut` is gone with it -- a still body is resolved by its records along its facing. **b2's end clip** has no place:
a face's end is met by a record crossing the face inside its edges, with the face's own normal, as any hit
(`WALL_END_CONTACT_READING`, `AIR_WALL_HEIGHTS_READING`, `PRONE_FAN_READING` and `WALL_PROBE_READING`'s `r` serve the
`'disc'` arm only). **The running jump and the stored contact (proven, 2026-11-04; `JUMP_CONTACT_PROVEN` 'none'):** the
running jump launches on its speed alone (225 or more squared, `FUN_0057e1b0` D:L440812-440814); the stored contact
refuses nothing. ac's jump-near-wall capture (r0004, PCSX2, offline, 2026-11-04 11:30-11:50Z,
`segment-body/jump-near-wall/RESULTS.md`, two identical trials a case) ran square at M51 g19733's face at full stick:
pressed 17.43 from the plane with `+0x10ac` set and CLIMB offered (`+0xed0` 4) it launched type 8 and carried 64.5 u at
62.3 u/s over the 14-u top (a standing jump carries nothing); pressed 6.95 out, contact set, type 8; pressed 28 out
(contact clear) and the parallel control, type 8. Held by `weaponLine.test.ts` (capture-scored on M51; a synthetic twin).
**The rejected reading**, kept with its evidence: "the running jump wants no stored contact besides its speed
(`FUN_0057e1b0` D:L440815-440819: while `+0x10ac` is set it takes `DAT_003deae8`'s standing jump;
`JUMP_CONTACT_READING` 'stored-contact')" -- a transcription of the r0001 decompilation, whose addresses are r0001's:
on r0004 the word at 0x3deae8 is code (`0x00431023`, the capture's RDRAM read), so the branch is an older build's, and
the r0004 capture overrides it. The r0004 code agrees (reading, re-read 2026-11-04 by fresh review 2 and its fold):
r0004's jump, 0x583490 (the desktop recompilation's r0004 output, `sub_00583490_0x583490.cpp`), loads no `+0x10ac`
at all, where r0001's (its r0001 output, `sub_0057E1B0_0x57e1b0.cpp`, the load at 0x57e348) does -- the test is
deleted (the r0004 investigation's G3, `cluster-wall-slide-fix.md` s2.1); LATER 614 closed by it.
**The speed the test reads (proven, 2026-11-04; LATER 676 closed as faithful):** `FUN_0057e1b0` squares the clip's
velocity `+0x2c..+0x34` (D:L440812-440814; r0004 0x583668-0x583694, `0x43610000` = 225.0), which `FUN_0057a330` writes
from the top clip's root velocity (`FUN_0028c250` D:L438908, the projection D:L438911-438958, the scale D:L438985); the
wall cut `FUN_005483d0` touches only `+0xf44` and `+0x1350` (D:L413533-413597), never `+0x2c`. So a body blocked at
full stick is offered the running jump. ac's r0004 ditch capture (PCSX2, offline, 2026-11-04 14:08-14:30Z,
`segment-body/ditch-capture/RESULTS.md`, case 1 x3 at M51 (990, -140, 841.5) facing 180 held right; case 2 x2 square at
g19733): blocked at (982.40, -150.84, 841.50), the body moving 0.00 a second against a clip velocity of 65 and
`+0x10ac` set, every press gave type 8 (then 10, 2, 1), never the standing jump's 178 (the halfword at 0x409cb8). The port
reads the tick's velocity before the walls (`Walker.jump`, `bodyVelocity_`, written at the start of `slideOrMove`): M51's
ditch offers it on 70 of 70 ticks (`m51DitchBlock.disc.test.ts`; 49 before), a body pushed square into a wall launches
(`walk.test.ts`). The carry was the cut velocity (`+0x1350 = +0x38`, D:L440826-440828; `takeOff`) until LATER 690, below. *The rejected
reading*, kept with its evidence: MV-PARITY (b2)'s ditch block -- "every jump there leaves it where it was" -- rested on
the EPH replays 20261031T154035Z, 154148Z, 154254Z and the live run 014055Z, whose `record.json` files read `build`
r0001 (and `revision.detected` r0001); r0001's stored-contact branch (D:L440815-440819) makes the jump standing there,
so they say nothing of r0004. Where the capture's jump lands -- back in the ditch, +13.17 up, at x 984.03 -- the port
does not on 25 of the 70 ticks (LATER 690). **The carry on a jam (proven, 2026-11-04; LATER 690, no code):** ac's
second r0004 ditch capture (offline, M51 slot 5, from (990, -146.02, 841.5) at yaw 180, held right, Square once; two
trials, `agent-mail/evidence/eph-hunt-2026-11-01/segment-body/ditch-capture-2/RESULTS.md`, every guest frame). At the
press the body is jammed at (982.405, -150.844, 841.5), moving 0, with `+0x38` = `+0x64` = (-65, 0, 0). The first air
frame (type 8) does not move horizontally, `+0x38` still (-65, 0, 0). On the next, `+0x38` and `+0x64`'s level part
become (-4.3026, 0, -16.1603) (|v| 16.72), and the body snaps 4.0 out of the wall (+x) and 1.76 along -z; the flight
carries that vector (-0.144 x, -0.539 z a frame), its vertical starting 72.06 and falling 7.841 a frame (235 u/s^2), to
land back in the ditch at (983.98-984.03, -145.6, 830.2-830.6). Where (-4.30, -16.16) comes from is unread (`+0x1350`'s
y holds -4.3026 from the first air frame; the z is unexplained; `+0x64`'s writer needs a debugger write watch). The
rule planned as `JUMP_CARRY_READING` (the carry the clip velocity less its into-face part) is NOT supported: neither
-65 nor the clip velocity nor the jammed displacement (0) is carried. READ 2026-11-28 (LATER 690; atlas-parity's read, non-author Opus,
`w-later690-jump/reading.md` sha256 8fdc3ddd...; reading, pending review), and the rule SUPPORTED after all: the take-off
copies `+0x38..+0x40` into `+0x1354..+0x135c` (D4:L481403-481405), `+0x38` from `+0x64` = the clip velocity `+0x2c` in the
world at the resolution's tail (D4:L454198-454200), the walls and the jam touching only the displacement `+0xf44`; the
first air solve removes the carry's into-face part (D4:L453823-453828), which leaves (-4.3026, 0, -16.1603). The "NOT
supported" above rested on ditch capture 2's column, r0001's `+0x1350` logged on an r0004 run. The port's running jump and
walk-off now carry `bodyVelocity_` (`Walker.takeOff`); from the capture's stall the carry after air frame 1 is
(-4.303, -16.160) and the jump lands back in the ditch (`m51DitchBlock.disc.test.ts`). Owed (the AIR-WALLS-PER-FRAME step; atlas-parity's follow-up read w-later690-followup/reading.md sha256 42b5c4db...): the port pops out on air
frame 1 where the capture holds it and pops on air frame 2 -- the take-off frame's move, built from the uncut carry, is
put back by the three-hit jam (D4:L453837-453846), and the port meets the air walls each 60 Hz tick, so the cut carry
pops it on air tick 2 -- the pop being 2|d| - 1 of the mirrored side line (D4:L453784-453788 + D4:L453847-453849); and its
apex is +13.377 against the capture's +13.17, the impulse frame's lift column (D4:L497338-497347) 0.28 u further up the
bank. Not modelled (the Fable review on ATLAS, 2026-11-28, F2/F3): `+0x105f` bit 2 zeroing `+0x38` before the walk-off (D4:L481273-481280);
the one-frame push `node+0x1a4` (D4:L455111) and the cut's y word (D4:L453823-453824). A `glideAi` walk-off takes the follower's velocity (its F1). The slide's case is `JUMP_SPEED_SLIDE_READING` (the readings table). Under it
(SEGMENT-BODY part 2) a running jump within the weapon line's reach of a face
was the standing jump: MP2's walk launches fell from 312 to 217, the Frostfire rail-ramp jump was refused (LATER 682),
the bots' 40-tall app-4 climb failed (LATER 683). The move's stored contact stays built for the climb's offer
(`Walker.storeContact`). The standing jump's own type on r0004 is unread (r0004's twin of `DAT_003deae8`); the port's
standing jump is unchanged for a press under the speed.

**r0004.** The build, its constants, the resolution and the jam are unchanged (R0004-SEGMENTS); (A) and (B) are built;
(C) -- no records during Stand -> Turret without flag 0x20, the prone peek's shape and strafe flag, a prone body moving
mostly sideways taken as strafing (and its `+0x2c` written) -- is not: the port models neither the turret mount nor the
prone strafe's records (`bVar4`'s branch, D:L415640-415790), LATER 622. The prone side lines are the same in r0001 and r0004
(R0004-SEGMENTS, its follow-up): the x 1.3 is at D:L415582 (mirrored D:L415822) -- 0.39 r = 3.12 across -- from S - 11.2
dir to S + 11.2 dir + the frame's displacement, dir normalised in three axes, at the feet + 3.0 with the start lowered and
the end raised by half `FUN_0054ecd0`'s lift (D:L415616-415620; the lift is `PRONE_PROBE_TILT_READING`'s, its size
unread), cast by a still local body along its facing too; the port's `bodySegments` builds exactly that. Not settled
there: the body-vs-body lines (D:L417619-417626) and the turning-prone single line's reach (D:L415701-415788).

**LATER 622, the prone strafe's own records (2026-11-28; reading, pending review; `PRONE_STRAFE_RECORDS_READING`).**
`bodySegments` builds the `bVar4` arm in its r0004 form: a prone move strictly more sideways than forward in the body's
frame is a strafe (r4 0x54fc90-0x54fd1c; the port has no prone strafe action, so this derived test is its only way in);
the direction is the facing and the side its quarter turn; the centre runs 5.0 to the strafe side (D:L415376-415390); the
fan's 0.39 r lines are not cast, and two lines on the strafe side are, 0.3 r to 0.39 r across, 22.4 along the facing,
one each way (D:L415626-415699, D:L415866-415939); the side is the sign of the move's body-local x (r0004; r0001's
`+0x2c`). Measured, dev-disc (`proneStrafeRecords.test.ts`, `RUN/MP6.ZDB`, scored against the r0004 trace's relayed
stops, `agent-mail/evidence/weekend-mega-2026-11-14/bugs/SKILLED-PLAYER-BATCH-2026-11-16.md` "P4, the capture"): from
the trace's start (1667.755, 90.004, 1388.043), the port stops at z 1392.993 toward the rail (r0004 1392.884) and
1383.276 toward the building (r0004 1383.140), never past z 1380, along z only (the capture's right strafe drifts 0.68
along x, not scored); both within one frame's move of the strafe (0.183), not within the row's 0.1. The residual is
the stop's quantisation, not the wall rate: the walls already run once a 30 Hz frame here (`GROUND_WALLS_PER_TICK_READING`
'per-frame'), so port and original each rest in [reach, reach + one frame's move) -- 3.12 plus up to a frame's move from
the wall's plane z 1380 ([1383.12, 1383.303)), 5.0 plus up to a frame's move from the rail's plane z 1398
((1392.817, 1393.0]); both r0004 stops lie in those windows, which the test asserts. Before it: 0.00 toward the rail,
through the doorway toward the building. The square-on sideways dive (LATER 1310) now rests about 5.0 from the face
(5.02; a no-data unit test, `proneStrafeRecords.test.ts`; 12.32 before), as B-40's capture's 5.0 square on; the
30 deg case (7.5 in the capture) is unscored. Not built (no path): the prone peek as a strafe, the Stand -> Turret exit. OPEN: r0004's write to
`actor+0x2c` (r4 0x54fd10-0x54fd1c). Owed: the rig's rows (`p4-prone/cases/A-*.csv`).

**Measured** (headless; dev-disc and fixture tests, `segmentBody.test.ts`, `segmentBridgeWedge.test.ts` -- named `bridgeWedge.test.ts` before the merge of main):
- Crossroads' slot (LATER 620): placed where the playtest's body stood (1675.8, 57.6, 1422.8), it walks out +x and -z
  through the fin's back. The fall itself (§2.11) no longer lands in the slot: over the slot dia's face, met from in
  front, puts the airborne displacement out by its depth (D:L413543-413556) and back through the fin's back; it lands at
  (1667.5, 57.48, 1418.1), before the fin.
- M71's ramp-foot pocket (LATER 283) on the disc's hull: 7 of 16 headings walk out (the disc held all 16).
- DOOR-PIN, MP51 `door_ft_2` (the investigator's case): facing -x, -z or +z the swing never wedges the body and it walks
  out in 6 of 8 headings; **facing +x (away from the leaf) the leaf crosses the body's +z side line from its front and
  carries it by the depth less 1 into the angle between the open leaf and `wc17A/di_intbasement_hint_01` at (953.97,
  925.15), where it is held while the leaf is open** -- the investigator expected "no segment meets the leaf" there. That
  the leaf's polygons are in the records' query at all is the reading (they are hull colliders the grid holds); a capture
  of a body in a door's arc settles both.
- The sweep's cases (BRIDGE-WEDGE's review): MP9 (1081.96, 1206.1), MP1 (2140.72, 1968.24) and MP51 (1349.15, 409.6)
  walk-offs come free (6 of 8 headings or more; the disc: 0); the rim at 10 caught in a fall lands on it from feet 6 up,
  and from feet 4 at 2.9 short the slanted record's end crosses the rim's face and the body falls short of it.
- M51's ditch (EPH replays): held 2 to 5 off the log's foot (x 981-986, the replays'), sliding -z; but on 5 of 70 ticks
  the stored contact is dropped and the running jump is offered (LATER 676). *2026-11-04:* the r0004 ditch capture offers
  it on every frame (§2.9, the speed the test reads): the port on 70 of 70; LATER 676 closed as faithful, the landing
  LATER 690.
- Prone stops at any flight whose riser spans the feet + 3.0 within 12.32 (1/4 and 2/8 now too); MP2's 142 deck's east
  edge is a pipeworks rail at the feet + 6.5 and is no longer walked off; brushing a side face fires the look-ahead short
  of a crate (Frostfire's 11.9 crate from x 938: no offer -- LATER 680; from 939.3, offered). These are the reading's
  consequences, owed captures.
- **The oblique climb, settled against the capture** (2026-11-04; research 86 s3.8; the weapon line built by SEGMENT-BODY
  part 2, reading, pending review): the original offers CLIMB walked in at up to about 62 degrees and standing still
  15 out (ac's r0004 capture, `climb-angle/RESULTS.md`), because the stored contact has a second source -- the weapon
  line's slot `+0x1140`, cast each tick along the facing 2 x the held model's x extent (the M4A1 SD's 22.930, proven)
  and copied into the contact when no record hits (`FUN_0054d9a0` D:L416630-416687, `FUN_0054e8f0` D:L416858-416910,
  `FUN_005483d0` D:L413618-413671; ac's RDRAM read: the slot and the contact identical word for word). **The rejected
  reading, kept with its evidence:** "a climb is offered only where the centre or the head line meets the face first --
  walked in at 45 degrees the side line meets it first and the body slides along it" (the side lines' geometry,
  D:L413823-413848, and the whole into-face part removed, D:L413557-413567): the side lines do take the move and give
  the capture's stop distances (6.4 at 30, 6.2 at 60), but "no offer" is contradicted. The square walk-in's stand-off
  (LATER 681; was owed at 5.66 against the original's 5.34-5.40) is SETTLED AS THE INSTRUMENT'S, at the level of a reading,
  pending review (2026-11-28; atlas-parity's walls read `w-walls681/reading.md`, sha256 1d3c377d..., on ATLAS): the
  original's rule is the port's
  once-a-frame walls (`GROUND_WALLS_PER_TICK_READING` 'per-frame', LATER 1194), which from each trial's own first row
  meets ca-0-t1 / t2 frame by frame (the last step to 5.412 / 5.364, held from frame 13) and sweeps the rule's tooth
  [5.389, 6.255) on the exact plane; the capture's rounded plane lies 0.0525 u in front of g19733's exact face at the
  walk-in z (the disc's polygon). Held by `weaponLine.test.ts`'s two (iii) square cases (every frame end 1-13 of both
  trials but t1's torn row 9 and t2's repeated rows 2 and 10, within the file's 0.1; 2026-11-29); the old 31-of-61 GAP
  retired. The trials hold the capture's frames but DO NOT TELL THE TWO RULES APART (per-tick gives the same worst
  frames, 0.018 / 0.017): the square claim for the once-a-frame rule rests on the read and on LATER 1194's +-30 / +-60
  sweeps of the original, the square sweep scored against the rule's own tooth (it fails per-tick: 5.807 for 6.255). NOT traced:
  the sweep's nearest, 5.345 (LATER 1194B's review, finding 6), the port's own, 0.044 under the rule's floor 5.389; and
  the square sweep is scored against the rule, not a capture (the original's square sweep was not run).
- The bots' graphs: nodes unchanged; MP2 57790 -> 59851 edges (+5227, -3166), MP51 104147 -> 104248 (+3650, -3549); no
  node leaves its map's largest component (`navigationGraphIdentity.test.ts`). 25 match tests (bot synthetic worlds) are
  red and not re-judged at this checkpoint.

**Checkpoint 3 (the 22-map ledge sweep at 12e700ca4, f9's run; `agent-mail/evidence/gameplay/segment-body-cp2/`).**
- *"hung" (81 walks, 0 at base): a defect, fixed.* Falling fast over a face steeper than `max_slope` (MP5's (671.33,
  1531.46): `worldmodel/rdb3_1`), the records along the steep 3D displacement crossed it deep with more than two hits and
  the jam zeroed the displacement -- the port took the height from it, so the fall stopped each frame while the fall
  speed grew. The height is not the displacement's: `FUN_0059b440` steps the altitude `+0x2e4` by the fall speed itself
  (D:L456496-456498) and `FUN_0059ad30` lands it on the floor's hit (D:L456313-456322); the jam stops the move across only
  (`AIR_HEIGHT_READING` `'altitude'`). All 81 sweep cases replayed headless: none hangs 10 ticks, none ends airborne.
- *Prone, 155 newly pinned (15 freed), classified* by the last move's hits after 120 ticks of the sweep's prone walk:
  116 the side lines alone (e.g. MP1 (1360.21, 1368.16) on `bucket`, MP1 (1976.56, 1215.42) on `base`, MP1 (2226.02,
  3242.22) on `di`); 17 the head line alone (MP1 (2308.92, 3294.78) `whats_left`, MP12 (772.41, 1350.8) `g365_1`, MP12
  (1440, 1367.61) `g404_1`); 13 the low line on a face taller than 6.5 (MP1 (1637.63, 1328.07) `invisdi`, MP11 (1255.7,
  708.14) `di2_8`, MP2 (493.66, 1123.44) `rmp2`); 6 a low face under 6.5 with no floor at its top (MP6 (1201.44, 1478.17) a
  tire, MP62 (1623.74, 1393.36) `basedi`, MP64 (433.68, 693.66) sandbags); 1 a stair or kerb step (MP73 (1138.74, 1005.85)
  `tower01`); 2 no wall hit (MP6 (1879.71, 1876.9), MP72 (563.77, 1548.16), unclassified). Prone, every hit over 1 deep is
  the jam (bVar6, D:L413602-413611). The side-line class is the reading's at its scalar: the prone side lines run 22.4
  long (11.2 behind to 11.2 ahead) at 0.3 x 1.3 r = 3.12 across (D:L415582-415621), and a face that crosses either --
  clutter beside the body, or behind it facing away -- jams the crawl. The scalar is settled (the x 1.3 at D:L415582,
  mirrored D:L415822, the same in r0001 and r0004: R0004-SEGMENTS's follow-up), so the class is the reading's; only a
  capture can overturn it (ac's prone-near-clutter case). A prone body moving mostly sideways takes r0004's strafe records
  instead, which cast no side lines (its hunk C3, LATER 622); the sweep's prone walks run forward, so C3 does not reach them.
- *The segment pass's cost:* `segmentHits` rejects a static polygon whose box misses the segment's before its plane test
  (the same hits in the same order: a headless bench of 12000 ticks on MP2 and 60 sweep walks on MP10 give byte-identical
  positions); MP2 241 -> 143 ms (the disc 302), MP10 1010 -> 601 ms (the disc 780).
- *Synthetic floors:* the tests' `floor` quads are wound with their own normal down; a record rising through one from
  below meets it as a ceiling (walk.test's ledge jump, re-wound). A disc floor faces up.

**Open: the centre line's reach, against a capture (2026-11-02).** ac's first capture (capture comparison, PCSX2 r0004,
3 trials; `agent-mail/evidence/eph-hunt-2026-11-01/segment-body/results/SEGMENT-BODY.md`): a SEAL standing, full stick,
head on into `worldmodel/log1`'s face on M51 (centre (969.4, -141.8, 818.1), normal (-0.973, 0.054, 0.222), 12.2 tall --
its top about 11.8 over the feet, so the head line passes over it and the centre line at the feet + 6.5 is what meets it)
stands off **5.22-5.32** from the face's plane: about 5.21-5.31 across the ground at the line's height. The reading's
centre reaches 1.1 x 1.4 x 3.5 = **5.39** (`SEGMENT_BODY_READING` `centre` x `ahead` x r; no 1.75 moving forward), and
neither the frame's move (it can only stop the body further out) nor the depth push (it puts the body out, about 6.56
under a held 30 Hz push) brings a stop inside it; the port, headless at the same face, stops at 5.43 walking and 5.70
running (5.39 and part of a 60 Hz tick's move) -- the page's 5.5-5.9 in the capture. **The segments' origin is ruled
out** (ac's PCSX2 read, at rest only: row +0x30 of the caster's matrix `*(actor+0x28)` equals `actor+0x1c` exactly,
(938.226, -145.547, 858.236), and row +0x20 is (-0.089, 0, -0.996), the facing negated at yaw 185). So the gap points at
the centre line's reach or another part of its geometry (`uStack_60`, D:L415235, and the 1.75's condition,
D:L415354-415371). Not settled: no frame mid-run yet; the flat-wall stand-off (the head line along the facing, 9.46,
`HEAD_LINE_MUZZLE_READING`), crouched into the log (the 1.75 crouched: 9.43) and backing into it (the 1.75 standing: 9.43)
are queued on M51 (the village house, the church) and discriminate. Nothing is tuned meanwhile.

**Checkpoint 4: the flat wall (ac's capture of M51 house2's west wall, `worldmodel/noreg_343344/g160_1`, plane x 5425;
PCSX2 r0004, 3 trials, 2 and 3 equal to 0.01; 5d's decision).** The original: standing 6.78 (1.9 degrees off square),
crouch-walking 9.48, the crouch's run 5.85, prone 16.04, backing 9.66, and going prone beside the wall moves the body
about 3 out (3.10 -> 6.16, 4.50 -> 7.38). Read against it:
- *The muzzle head line is prone's (and a transition's) only* (`HEAD_LINE_MUZZLE_READING` `'prone-or-transition'`,
  D:L415457-415523): standing and crouched the head line runs along the travel (4.9 + the move, shorter than the centre),
  so the centre line stops the body -- the envelope `FUN_00286c90(+0x458)` is taken at 0 or under in the locomotion
  (reading, pending review). Standing 6.78 and crouch-walking 9.48 are the centre's (5.39, and 9.43 with the 1.75);
  prone 16.04 the muzzle's 15.94. Checkpoints 1-3 took the muzzle reach on every looped play (9.46 standing, 12.58
  crouched).
- *The crouch's run takes no 1.75* (`CROUCH_RUN_FLAG_READING` `'set-while-running'`): the crouched forward 1.75 wants
  `+0x21c` bit 2 clear (D:L415356-415358), so the bit is read set while the crouch runs (the stance word crouched, the
  standing run playing) and clear crouch-walking.
- *Backing confirms the 1.75 standing* (D:L415354-415355, the body-frame z over 0.01).
- *The settle is the 30 Hz frame's, which R8 does not give* (not built; HUMAN_TASKS H404): with the depth push the
  original settles at the reach plus a 30 Hz frame's move less 1 -- standing 5.39 + 2.17 - 1 = 6.56, backing 9.43 + 1.23
  - 1 = 9.66 exactly. Under MISSION's owner ruling R8 (movement continuous at the page's rate) the port's 60 Hz move is
  under 1, the push never runs, and the port stops anywhere from the reach to the reach plus one 60 Hz move.
- The port, headless, on the same faces (feet to the plane):

> **Correction (2026-11-24; the tester's item 1; pilot/kill/keyjob-side-standoff-read.md, seat-kill's Fable read; reading, pending review):** on a WIDE, tall face the "depth less 1" push does not run: a depth over 1 always comes with 3-4 hits, which zero the displacement (r0004 0x54d894-0x54d8ec; r0001 `FUN_005483d0` D:L413601-413614: a depth over 1 with the jam or more than 2 hits returns the body to the tick's start, else pushes it out by depth less 1). So the rest is the FIRST HIT, anywhere in [5.39, 5.39 + v), v one frame's move (2.17 at 65 u/s), by the start distance modulo that move: 5.39-7.56 at the run, sideways and forward alike (the fan is built on the frame's move, 0x54f700). "5.39 + 2.17 - 1 = 6.56" holds only where the push arm runs (a backing case: 8.43 + 1.23). IQ-152 capture 2 (r0004, unscored, its record on the hub, not in the tree: 5.684 strafing right into MP51 wc23A from 12.18 u off), the port's 7.392 at the same face from the same start and this note's 6.78 are points of the band. The port meets walls once per 30 Hz frame on the frame's move (`GROUND_WALLS_PER_TICK_READING` 'per-frame', LATER 1194), so its band is the 30 Hz one too; the line above on the 60 Hz move predates that and is superseded here. Held by `viewer/test/standoffBand.test.ts` (the port's band, strafe = forward) and `viewer/test/standoffWc23aDisc.test.ts` (the port's rest at wc23A inside it).

| case | the original | the port, checkpoint 4 | checkpoints 1-3 |
|---|---|---|---|
| house2 standing, full | 6.78 | 5.64 | 9.97 |
| house2 crouch walk, half | 9.48 | 9.61 | 12.64 |
| house2 crouch run, full | 5.85 | 5.81 | 10.14 |
| house2 prone crawl | 16.04 | 16.10 | 16.10 |
| house2 backing | 9.66 | 9.96 | 9.96 |
| log1 standing, full | 5.22-5.32 | 5.70 (walking 5.43) | 5.70 |
| log1 crouch walk / backing / prone | not captured | 9.18 / 9.57 / 15.79 | -- |

- *Still open:* the residuals under the reach plus the push -- the log's 5.22-5.32 and the crouch run's 5.85 -- and the
  prone drop's ~3 sideways (independent of the wall's distance, so not a wall rule by these numbers: most likely the
  stand-to-prone clip's root; owed the same drop with the wall on the body's other side). The 116 side-line prone pins
  stand until ac's prone-beside-clutter capture.

**Checkpoint 4's sweep (f9's fixed starts, base `71f8789fb` against `42c2ed2d9`, the same 12,736 starts;
`agent-mail/evidence/gameplay/segment-body-cp4/DIFF.txt`; reading, pending review).** Stuck 370 -> 410: 331 freed (stand
run 106, walk 103, crouch 93, prone 29), 371 new, 361 of them prone. Replayed headless (a throwaway copy of the sweep's
walk dumping each record and its hit; nothing kept): MP2 (381.99, 823.3), MP73 (1163.13, 1023.24), MP64 (910.13,
2560.81), MP8 (965.21, 790) and MP2 (584.37, 1193.95). **Every one is the side-line class above, the rear half**: the
prone side lines start 11.2 behind the feet (`FUN_0054aa30` D:L415586-415589 and D:L415599-415605: the feet + 1.3
`uStack_30` `FUN_00309200` -- a subtract -- `fStack_10`, the travel x 1.4 r, D:L415162-415166), so a face within 11.2
behind the body that faces AWAY from it -- the far side of a solid the body lies against or crawled off -- is crossed
from its front (research 281 §4.3), at the record's first ~15 % (t 0.07-0.24); its depth |(end - hit) . n|
(D:L413571-413585, `FUN_001b3620` a fabs) is the line's length past it, 12-15, and prone the jam holds the crawl every
tick (D:L413602-413611). One or both side lines hit, the centre and the head line none. The faces:
`worldmodel/twintanks2` (MP2), `mp73turret_2/RMG_turret`, `mossylog03` (MP64, a diagonal log beside), `land34/di_g3213`
(MP8, a kerb 7.5 deep, its far face at x 972.7) and `barrel_single` (MP2). The candidates are gathered along the
record's own two ends (`FUN_002d4780` -> `FUN_002d6800(.., start/end, 2, 1)`, D:L175760), so a face behind the body is
in the original's query too. Nothing in the records' build departs from the decompilation (re-read here: the class
D:L415113-415133, the direction and side D:L415134-415230, the prone records D:L415582-415625, the turning line
D:L415701-415788 and `FUN_0054ecd0` D:L416974-417027); no constant is changed or added.
- *Two shapes*, over the 325 distinct new prone pins (DIFF's 361 counts repeated starts; 12 more stop short of the edge,
  not replayed). 151 never leave the start (past -6 to the edge, 120 wall ticks; three replayed): the sweep's fixed
  starts are walked without its `startStuck` filter (`OBF21_STARTS`), so a start the head would itself skip is walked,
  and the probe sets the stance without the prone gate -- the port's `proneRefused` (`FUN_00552ec0` D:L418935-418940,
  `PRONE_GATE_READING` 8.0 behind) refuses four of the six such starts asked (both MP2 ones, MP73, MP51; MP64, the log
  beside the body, and MP12 pass; MP12's and MP51's hits not dumped). 162 walk off the edge and are held past it (most
  0-3 past, at its foot; two replayed): the solid they crawled off (a kerb, a barrel) is under 11.2 deep, so its far
  face lies within the rear half once the feet are below its top.
- *'short' on MP71 (11 -> 51) and MP81 (0 -> 8)* is not this: every stance, with no wall tick; the disc stopped 2-7
  short on its own contact and the segments reach the edge (past about 0), where the floor's step rule holds the body.
  Not re-judged here.
- Pinned (the reading, not a capture): `segmentBody.test.ts` "the prone side lines start 11.2 behind the feet" (a face 9
  behind facing away holds the crawl; 12 behind, or facing the body, does not) and "MP8's kerb" (dev-disc). A temporary
  build starting the lines at the feet turns both held cases red (the crawl goes 22.0 and 15.99). Owed with ac's
  prone-beside-clutter capture: a prone SEAL crawled off a kerb under 11.2 deep, and one crawling away from a crate
  behind its feet.

**The fence behind the feet (ac's capture of M51's `worldmodel/noreg_343344/g15582`, 2026-11-03T01:36-03:03Z; capture comparison,
PCSX2 r0004, 3 trials each, all identical; `agent-mail/evidence/eph-hunt-2026-11-01/segment-body/results/SEGMENT-BODY.md`,
"For 6d", "01:36Z" and "02:56-03:03Z").** The fence is two faces in the plane x 5401.0, wound opposite ways (polygons
0-2 facing -x, toward a body west of it; 3-5 facing +x, away); a slanted slab that at z 2330 spans y -113.6..-94.6 over
feet at -107.9. The body stands west of it facing -x (yaw 90), away from it.
- *The prone gate is proven at 8.0 behind.* Standing 7.00 / 7.50 / 7.75 u from the plane (measured the frame before
  the press) the press is refused (posture 0, action 1, no stand2prone); at 8.00 / 8.25 / 8.50 u it is taken. The limit
  lies between 7.75 and 8.00: `PRONE_GATE_READING`'s 8.0 behind (`FUN_00552ec0` D:L418935-418940 through `FUN_0054d620`)
  is **proven** on this fence. The 11.2 ahead and the feet + 3.25 were not varied and stay a reading. The port, headless:
  refused at 7.00-7.99, taken from 8.00 (`segmentBody.test.ts`, "M51's fence g15582" (a)).
- *The back-crawl stops at 12.47.* Prone at 13.20 u, the stick full back 4 s: the original moves 0.73 u and holds at
  **12.47 u** for the rest (action 27, no movement). Backward the travel `fStack_10` points at the fence and the prone
  centre line reaches 1.1 x 1.4 x 8.0 = 12.32 along it (D:L415113-415166, D:L415401-415433); it meets the -x face from
  its front, deeper than 1, and prone the jam keeps the body where the tick began (D:L413602-413611). The port,
  headless, the same start: moves 0.733 u within its first 11 ticks and holds at **12.467 u**, one hit, the centre line on
  g15582's -x face -- the capture to 0.003 (`segmentBody.test.ts` (b), ±0.3).
- *The forward crawl is free from every start the original allows.* From 12.47 u the original crawls 33.01 u in 3 s
  (to 45.48); the port 32.82 u (to 45.28). Forward, the prone side lines' rear half starts 11.2 behind the feet
  (D:L415586-415605), 1.27 short of the plane. Every reachable start is past 11.2: the gate refuses below 8.0, the drop
  from 8.0 leaves 11.52 (8.25: 11.79, 8.50: 12.04; 9.5: 13.20), and the back-crawl stops at 12.47.
- *The held-forward case is unreachable on this fence.* A prone body 9-10 u in front of the fence's +x (away) face --
  the side lines' rear half crossing it and the jam holding the forward crawl (the reading above, "Checkpoint 4's
  sweep") -- cannot be set up from standing or by crawling; this capture neither confirms nor refutes it. Owed still:
  a prone SEAL crawled off a kerb under 11.2 deep (MP8's case).
- *The stand-to-prone drop's root travel, against the port (not changed here).* The original's drop is the clip's own
  travel: at the fence (from 9.5 u) |3.924| (dx -3.705, dz +1.293), on open ground (house2, facing +x) |3.865|, the
  mirror; the path about 0.6 back and to one side over the first 4 game frames, about 3 forward (the largest steps
  0.6-1.1 a frame), then sideways drifting back, 26 game frames. The port with `MOTION_P.ZAR`'s `seal_stand2prone` keys
  (`Walker.actionRoots`), headless: on open ground (house2's spot, and 30 u from the fence) |3.697| (3.352 forward, 1.561
  sideways), the same shape over 28 game frames (back 0.75, the peak sideways 4.35 at frame 15, the capture's 4.31 at
  frame 11; the largest step 0.78). At the fence the port's drop is **|4.325|** (4.069 forward): the stance word is prone
  from the press (`changeStance`), and the body does not move for its first 8 ticks -- the clip's back steps, toward the
  fence, which the prone centre line's 12.32 crosses from 9.5 (the likely cause, not traced here) -- where the original
  takes them (+0.59 toward the fence) -- so the port's drop leaves the feet about
  0.47 further out than the original's: 12.01 / 12.26 / 12.51 from 8.00 / 8.25 / 8.50 (the original 11.52 / 11.79 /
  12.04) and 13.57 from 9.5 (13.20). Two departures, reported, not changed: the open-ground total (3.70 against 3.87)
  and the records cast during action 25 (the original's records in a transition, D:L415457-415523's transition arm,
  and which stance word they read during stand2prone are not settled here).

**The crouch run's release (LATER 678; `CROUCH_RUN_RETURN_READING`, research 101; capture comparison of ac's r0004
house2 capture, `agent-mail/evidence/eph-hunt-2026-11-01/segment-body/cases/out/house/probe.csv`, case house-crouch,
trials 2 and 3, identical; `results/SEGMENT-BODY.md`; reading, pending review).** Feet to the plane x 5425: the crouch
run rests at 5.85 (action 2, the stick full, to 6605 ms); the stick is let go at 6638 ms and 0x11 (`Stand -> Crouch`)
plays: 5.85 held for 4 frames (6638, 6671, 6705, 6738 ms), then 5.85 -> 10.85 in one 33 ms frame (6738 -> 6771 ms; an
intermediate sample of the 6738 frame reads 10.46), while the velocity logged that frame is (-4.87, -10.70, -1.62), under
0.4 u a frame -- a depth push-out, not a move; then about 2 u more to 12.80 (6905 ms) and 12.88 (7005 ms), held there to
7188 ms while the logged x velocity reads -0.3 to -4.2, and 0x12 (crouch idle) from 7238 ms.
- *The reading taken (B).* On a full-stick release the original's idle branch plays 0x11 then 0x12 (`FUN_00584c60`,
  the branch from D:L444195: a turn axis `+0x23c` (D:L444116) past 0.025 takes the turn instead, the run's bit cleared
  (D:L444196-444198); else 0x12 pushed at D:L444282, then 0x11 on top at D:L444316-444317 when `+0x21c` bit 2 is set --
  set in the run branch, D:L444145-444172, cleared in the walk branch, D:L444150, and after the push, D:L444325). During 0x11 the head line takes the muzzle
  reach (`FUN_0054aa30` D:L415457-415523, the transition clause at D:L415480 -- the 0x11 clause the branch already
  grants, `HEAD_LINE_MUZZLE_READING` 'prone-or-transition'), which reaches past the wall from 5.85, and the deep-hit
  rule (`FUN_005483d0` D:L413602-413614: two hits or fewer, the depth less 1 along the normal) puts the body out in one
  frame; the clip's root carries the last 2 u. The port's fixed crouched muzzle reach gives 12.58 (checkpoints 1-3),
  0.3 short of the 12.88.
- *Rejected: A, the clip's root carry alone.* `Stand -> Crouch`'s root moves the body about 2 u over the clip (10.85 ->
  12.80 above); it explains about 2 of the 7, not the 5.0 in one frame.
- *Rejected: B's variant on a still body* (the muzzle head line and the push-out on any still crouched or standing body,
  not only during 0x11). It would put the standing body at 8.46 and the crouch walk at 11.58 against the wall; the
  captures hold them at 6.78 and 9.48 (checkpoint 4 above). So the muzzle reach is the transition's, as
  `HEAD_LINE_MUZZLE_READING` reads.
- *The port*, headless (`viewer/test/crouchRunRelease.test.ts`, a synthetic flat wall 40 tall), before LATER 678: the
  crouch run rested at 5.81 and on the release went to crouch idle at once (`CROUCH_RUN_RETURN_READING` 'not ported'),
  no `Stand -> Crouch`, the body left at 5.81 (held as `it.fails`, "GAP (LATER 678)").
- *Built (LATER 678, 2026-11-04; reading, pending review).* `CROUCH_RUN_RETURN_READING` 'stand-to-crouch': the crouch
  run let go (the port's crouch with its posture stand: the bit), not turning past 0.025, starts `standToCrouch`
  forward at the idle branch (`Walker.locomote`) -- in SEPARATE only. The function reads no stance-button mode (the
  original has one), but OT.R93 keeps COMBINED and the bots as main has them (`stanceCutSeparate.test.ts` pins the
  bots' trace byte for byte, and built for every mode it moved from row 190), as MOVE-1 and MOVE-4 were kept (H392):
  COMBINED's and the bots' release is the owner's question. The same test, now `it` in SEPARATE: rest 5.806; on the
  release tick the transition's head line
  reaches past the wall and the body goes out to 11.58 at once; the clip's root carries it to 12.846, held after the
  clip ends (capture 12.88, within the test's 1). Two departures, named (`CROUCH_RUN_RELEASE_PUSH_READING`
  'first-tick'): the port pushes on 0x11's first tick at the crouched firepoint's fixed reach, where the capture holds
  5.85 for 4 frames and pushes to 10.85 -- the firepoint node moving through the clip; neither the delay nor the final
  value is read (owed: `actor+0x14b0` through 0x11, RDRAM). Not ported still: the run's posture word 1 (the port's
  `posture` stand through the run).

**Owed.** A capture of a SEAL walked head on into a wall (the stand-off), backing into one (the 1.75), pressed to a crate
at 45 degrees and squarely (the climb offer), crawled at a 1/4 stair, in a door's arc facing away from the leaf, in
Crossroads' slot (research 213 §3 item 2, H94), and an RDRAM read of `+0x14b0`, `+0x14bc`, `+0x458` and `+0x10ac` while
walking.
### 2.10 HF2-slim: the freeze in Crossroads' blown bridge (HOTFIX BRIDGE-WEDGE, 2026-11-03)

*Reading, pending capture, and one adaptation* (the gameplay lane's implementer; the owner's word in the controller's
seat 5d on 2026-11-02 at about 18:00Z -- the freeze hurts playtests, the fix now, ahead of the captures -- and his
"just don't want somebody running into the exploded bridge being stuck", relayed with 5d's ruling for this slim build
on 2026-11-03; Trello c22ltqhr). Transcribed and measured headless on the fixture and the disc; nothing measured on the
original running. The fuller build and its folds are `agent/hotfix-bridge-wedge` (B201: its §2.10 there records the
air push-out, the from-behind reach for MP64's log hulls and the pinned counter, none of which is here); §2.8 there
(BRIDGE-WEDGE, `agent/bridge-wedge` 040ba4de6) reads the case, §2.9 (SEGMENT-BODY, `agent/segment-body` afffacd21) the
segment body that supersedes the adaptation below.

**The case.** With `terrorist_demo_1` destroyed, a fall off the deck at (1676.4, 84.3, 1419.3), v (8.9, -84.8, 64.4)
comes over the rubble's fin (`arch=arch/destroyed`, one face on z 1422.31, its own normal toward -z, top 80.39, under the
feet where the fall crosses it) into the slot before `destroyed/dia`'s face at z 1425.33 (own normal -z), 3.02 wide,
the floor 57.6 on both sides of the fin, and on main stands at (1675.87, 57.60, 1422.82) for good: the 3.5 disc fits
nowhere in 3.02, every push out of one face crosses the other and the crossing guard (`crosses`, PF-05) refuses each.

**What is built** (`viewer/src/mover.ts`):
1. *The fall's walls at the feet the tick leaves* (`AIR_WALL_HEIGHTS_READING` `'start-and-end'`, `fall` -> `airWalls`):
   the original's frame displacement carries the fall (`FUN_0054d9a0` D:L416501-416530), `FUN_0054aa30` casts the
   segments along it (D:L415157-415166, D:L415401-415410) and `FUN_005483d0` resolves them every tick in the air
   (`FUN_005506a0` D:L417822-417826). After the tick's game frames, a move from where the tick began that crosses a face
   at the lines over the feet the tick leaves (or over the floor the tick's pick lands them on, `FUN_0059ad30`
   D:L456313-456322) is not taken -- the whole move undone, the jam branch's outcome (the body where the tick began,
   D:L413602-413611 with D:L413918), where the cited hit itself takes only the displacement's part along its normal
   (D:L413557-413567) -- and only for a face met from in front of
   its own normal, judged in three axes at the line's height (the hull's hit is one-sided, research 281 §4.3,
   `FUN_002d2890` micro 288-333); a moving owner (a door leaf) stays two-sided. Clip only: the original also pushes in
   the same tick, (depth - 1) along the deepest hit's normal when that depth is over 1.0, `bVar6` is clear (set by any
   of three action checks, actions 0x1a-0x1c, two other actions, or the stance word at 2, prone; D:L413481-413502) and
   there are at most two hits (D:L413612-413614; the depth gathered for hits the controller's vtable +0x2c accepts, D:L413569-413587), which
   the port does not build (`WALL_DEEP_REVERT_READING`, LATER 283), and the port's own radius push here fought the next
   sub-step and dropped MP61 through the world on the fuller build (its fold, 2026-11-02). The airborne sub-step's
   tick-start lines and the ground stay two-sided, as on main (LATER 620). On its own the clip does **not** free the
   slot: the fin's top is under the feet where the fall crosses it, so the body lands in the slot as on main (4 of the 6
   slot trajectories and the still drop stay wedged with the clip alone, measured 2026-11-03).
2. *The wedged body's push-out* (`WEDGE_PUSH_OUT_ADAPTATION`, `unwedge`; **an adaptation**, no line of the original
   behind it): a body on the ground within 30 ticks of a landing, already inside geometry -- its disc deeper than
   `WEDGE_CLEAR` (0.001, a tolerance) into a face at a probe line -- whose ordinary push-out (`pushOut`), or every try of
   a ground sub-step, the crossing guard refuses (never a floor refusal: no floor, a steep rise), is put once at the
   nearest free point: rings 0.25 apart up to the deepest penetration plus the radius, 16 headings
   from +x; the disc clear at both lines; reached from where the tick began and from where it stands crossing no face
   from in front of its own normal (a face crossed from behind holds nothing in the original, research 281 §4.3; a
   room's two-sided walls still hold); onto a floor the walk takes **at the body's own level**, no lower than
   `ground_touch_distance` under the feet. This is what frees the slot (all 6 trajectories and both still drops walk
   out). The own-level rule has a cost: a real wedge whose only way out is downhill or onto a lower stair tread is refused
   it and stays wedged, as on main. It stands in for the segment body's resolution (§2.9 on `agent/segment-body`) until SEGMENT-BODY lands.

**The bound** (5d's requirement, 2026-11-03). The push-out acts only on a body already inside geometry, never on a
healthy one: a body with no penetration is untouched -- held by `bridgeWedge.test.ts`'s bound blocks, value for value
identical with the push-out on and off (`on: false` is main's resolution) at every tick: spawn-slot walks on MP2, MP6
and MP72 in every stance and eight headings with a jump, and bodies dropped beside MP6's `worldmodel/g156` (polygon 1053)
and MP9's `worldmodel/land_36` (polygon 861), both sides, 0.5 to 7 off, three stances, from the floor and from 7 above,
pressed toward the face -- and a body set inside the walls by a placing (no landing) is left as on main. The review of
20c326dfb found the first slim build asking the push-out from `step` on floor refusals too: a standing body landing on
g156's hillside at a depth of 0.012 was moved 0.25 sideways and 0.39 down on its first ground tick (main stands 6 ticks
and walks on), a crouched one pressing into land_36's steep terrain at 0.089 was pushed three times; now only a crossing
refusal asks it. It never pushes a body off its floor: the review of 1c594ffa4 found MP51's `wc06/window_frame` body
(standing 0.5 off polygon 1358, on the floor at 62.83 above the face's top) pushed 4.8 off its floor into a 106 fall to
y -43; that push is now refused and the body stays at its start, as on main.

**Measured** (`viewer/test/bridgeWedge.test.ts`, 36 tests; synthetic, the MP2, MP6 and MP72 fixtures, the disc's MP1,
MP5, MP9, MP51, MP61): the slot's six trajectories and two still drops end clear and walk out in at least 6 of 8 headings; the fin and
rim synthetics; MP61 prone, MP1 prone, MP5 crouch and stand-run (the fuller build's sweep falls) land as on main; MP9's
back-face guard does not pin; MP72's `b2_wc03` prone drops stay at z 1223.07 (from rest) and never pass z 1224.5 (from
30 above with the stick held at yaw 90), as on main; the review's face drops end as on main -- MP9
`land_04/congo2_tree4` prone at (1801.22, 114.30, 1737.03), MP1 `land27/invis27` stand at (2228.66, 117.48, 2671.49) and
prone at (2227.14, 116.40, 2673.63), MP51 `wc06/window_frame` at its start. The fuller build's MP9 and MP1 regressions
came from its air push-out, which is not here; MP51's from the push-out, bounded above.

**The review's probe** (agent-mail evidence gameplay/hotfix-bridge-wedge5/probe, 2,080 starts beside tall faces on
MP72, MP9, MP1, MP61, MP5, MP64 and MP51, five scenarios each, main c15928e75 against this build from the same starts).
At 20c326dfb: at the scenarios' last tick main 58 airborne, 58 floorless, 197 more than 60 under the start; that build
68, 65 and 200, with 13 ends bad there and not on main. After the crossing-only fold (2026-11-03T02:44Z): 63, 63 and
199; 767 of the 10,400 ends differ from main (178 of the 2,080 starts); 5 ends are bad here and not on main, all at
MP9 fi 5313 (polygon 12898) side 1, bodies main leaves pinned against the face which the push-out frees while the stick
is held: prone 1.2 (push, held, high) is still falling when the scenario stops and lands on a floor given time (y
108-120); stand 0.5 (push, held) never lands while the stick is held -- it flickers on the ledge at (1810.16, 162.21,
1736.8), as main's bodies do from that ledge -- and released, it rests at y 162.21. MP64 fi 6666 side -1, stand 0.5
and 1.2 (held) are not bad ends: they fall more than 60 and end on floors (y 36.33, 42.12) (the review of f9ffb6828,
2026-11-03: 21,842 normal-play cases with no free body touched; all 338 at-rest differences from main are bodies deep
inside a face, overlap 1.62-3.5). Four of 20c326dfb's 13 finish in sealed space and are **sealed on main too, not a
regression** (main's own ends there are sealed; recorded for B201's probe baseline): MP1 fi 416, polygon 1484
`worldmodel/land42/invis42`, side -1, stand, offsets 1.2, 2.0 and 3.2, scenario push (that build's end (1438.28, 66.59,
1933.99)); MP5 fi 1048, polygon 2251 `worldmodel/g667_13`, side 1, 3.2 off, prone, scenario held (a pocket about 7
wide). None is airborne, floorless or under the map at rest.

**The cost cut** (2026-11-03, a26433f5f; f9's MP2 cells on 20c326dfb: bot step p99 9.17 -> 9.41 ms, +2.6%, 10 of 10
seeds up, the simulation bit-identical). Counted per walker-tick on MP2 walks (144 walkers x 3,000 ticks): `airWalls`
ran on 0.1065 of them and each run made its own floor pick, so floor probes (`probeGround` + `selectFloor`) went from
about 1.39 a walker-tick (main) to about 1.50 (f9ffb6828), `crosses` from 1.4743 to 1.5800. Now `airWalls` makes the
airborne tick's one floor pick and hands it to `fall`, which reuses it when the body stays put, and a still airborne
body skips the crossing test: floor probes about 1.39 again, `crosses` 1.5775 (the clip's own test). No state change:
pinned by `bridgeWedge.test.ts`'s MP2 walk hash, 813cf01c0e66e8796fa772bea2cfe9308b0741905b7a4029cbfd54e9505275bd (144
walkers, MP2's spawn slots in three stances, 1,000 ticks, hashed every 50); the review of c67092be6 re-derived that hash
on f9ffb6828's mover and, in lockstep against f9ffb6828 -- every spawn slot on 9 maps, the MP72 slot cases with
`terrorist_strike1`, and 92,736 synthetic fin falls -- found no difference.

**Freeze fixed:** MP72 with `terrorist_strike1` applied, every slot trajectory and both still drops land clear and walk
out (`bridgeWedge.test.ts`).

**Owed.** The captures of §2.11 (research 213 §3 item 2, extended; H94): a SEAL jumped into the slot behind the fin, where
it lands and whether it walks out along x and back -z through the fin, and a SEAL dropped past a face's top edge. Then
SEGMENT-BODY retires `WEDGE_PUSH_OUT_ADAPTATION`. f9's fixed-start sweep on this head.

**On the merge with SEGMENT-BODY** (main 9eba0b195 into `agent/segment-body`, 2026-11-03; the lane's ruling, 6d; an
adaptation's scope, not a reading). Which arm each map's walkers run: `WALL_BODY_READING` is one constant, `'segments'`,
for every `Walker` on every map -- the players' and the bots' (the match's `matchBots.ts` imports it) alike; no map
selects the `'disc'` arm, which is kept only as the switch's other arm for measurement (§2.9). On the segment path the
segment body's one-sided hull hits carry the bridge case (research 281 §4.3: in the slot the segments along x meet
nothing, and -z they cross the fin from behind, no hit; §2.9's Crossroads rows): `fall` resolves the tick's whole
displacement through the segments and does not call `airWalls`, and `move` / `step` never consult `crosses` or
`pushOut`, so neither the air clip (item 1) nor the push-out (item 2) acts there. HF2-slim -- `AIR_WALL_HEIGHTS_READING`'s
`airWalls` (this section's version, main's, not BRIDGE-WEDGE's earlier one of §2.11) and `WEDGE_PUSH_OUT_ADAPTATION`'s
`unwedge` -- acts only on the `'disc'` arm. `WEDGE_PUSH_OUT_ADAPTATION` stays defined and is not retired here; its
retirement is its own reviewed step. The owner's condition (nobody running into the exploded bridge stuck) is held on
the segment path by main's `bridgeWedge.test.ts` slot cases, run against the merged mover; SEGMENT-BODY's own
bridge cases are `segmentBridgeWedge.test.ts`.

### 2.11 The walls in the air, and Crossroads' rubble slot (`AIR_WALL_HEIGHTS_READING`; BRIDGE-WEDGE, 2026-11-02)

*Superseded in the code by §2.10's HF2-slim* (the merge of main into `agent/segment-body`, 2026-11-03): this was
§2.8 on `agent/bridge-wedge` and on this branch before the merge (main's §2.8 is the near-vertical floor). Its
reading of the case and of the jam rule stands; its "What is built" -- the two-sided slide and push in `airWalls` --
is not in the tree: the disc arm runs main's front-face clip (§2.10), the segment arm no `airWalls` (§2.9).

*Reading, pending review* (the gameplay lane, on Trello c22ltqhr; transcribed from the decompilation and measured on
the fixture's MP72 headless; nothing measured on the original running).

**The case** (a playtest's replay, read
with the match package's replay reader): `terrorist_demo_1`'s arch destroyed, a running jump off the deck at y 89.5
comes down at (1676.4, 84.3, 1419.3), v (8.9, -84.8, 64.4), and from there on stands at (1675.8, 57.6, 1422.8) for
the next 150 s, jumping in place. The port's `Walker` on the fixture reproduces it to the hundredth (1675.87, 57.60,
1422.82). The place is a slot along x (about 1658 to 1694) between the rubble's fin (`arch=arch/destroyed`, a single face
on the plane z 1422.31, its own normal toward -z, no floor on its top, its top 80.5 at x 1676.8) and `destroyed/dia`'s
face at z 1425.33 (normal -z), 3.02 apart, the floor 57.6 on both sides of the fin.

**The reading.**
- *The displacement carries the fall.* In `Jump launch` / `Jump fall` (actions 8, 9), or `FUN_00588030`, or the action
  `DAT_003def08`, `FUN_0054d9a0` sets the body's local velocity to (0, -`+0x133c`, 0) -- the fall speed, up as positive
  (D:L416501-416514) -- turns it to the world through the orientation `+0x70` (D:L416515), and writes the frame
  displacement `+0xf44..+0xf4c` as it times dt (D:L416520); airborne, the carried velocity `+0x1350`/`+0x1358` times dt
  is added across (D:L416524-416530). So `+0xf48` is the fall's vertical step.
- *The segments run along it, from the feet as they are.* `FUN_0054aa30` normalises `+0xf44` in three axes for the
  direction (D:L415157-415166) and casts the centre from the feet + `step_height` to the feet + the reach along that
  direction + `+0xf44`, the same lift at its end (D:L415401-415410 and the lift at the two `fVar22` adds after them);
  the head line and the fan alike (§2.1). A falling body's lines slant down along its path; a steep fall shortens their
  reach across (the direction's horizontal part).
- *Every tick, in the air too.* `FUN_005506a0` runs `FUN_005483d0` and then the ground probe `FUN_005b0840` on every
  tick of a body (D:L417822-417826), with no airborne exception; the new position is the matrix's translation plus
  the resolved displacement (D:L413918).
- *The jam rule* (D:L413602-413611). When the deepest hit is over 1.0 and the body is in a prone action or has more than
  two hits, `+0x70..+0x7c` is copied back from `+0x50..+0x5c` and the displacement zeroed. `+0x70` is the orientation
  quaternion, not the position: `FUN_0054d9a0` starts it from `+0x50` and composes the tick's turn into it
  (D:L416479-416490: the turn `+0x44` times dt / 2 made a quaternion and multiplied in), `FUN_00307170` makes the matrix from it (D:L413956), and `+0x50` is saved from it at the end of
  each solve (D:L413959-413962). So the jam leaves the body where the tick began (translation + 0, D:L413918) with
  the last tick's facing: the saved position that wins is the tick's start. Otherwise the displacement takes the
  deepest hit's depth less 1 along its normal (D:L413613-413614). (§2.3's deep-contact bullet calls the copy "the
  position saved at the end of the last solve"; read here, it is the orientation, and the position is unmoved because
  the displacement is zero. The outcome is the same.)

**What the reading says of the case.** The fall crosses the fin's plane on the tick its feet go 84.3 -> 81.2 (lines
90.8 -> 87.7): the fin's top, 80.5, is under the feet, so no segment meets it (they start at the feet + 6.5) -- the
original comes over the fin too and lands in the slot, at this reading. What differs is the slot: the original's
body is its segments and a hull hit is one-sided (research 281 §4.3), so in the slot its lines along x meet nothing
(or dia's face from in front, which takes only the move's z), and -z its lines cross the fin from behind, no hit;
it walks out. The port's disc of 3.5 cannot stand in 3.02, every push out of one face carries the centre across the
other, and the crossing guard (`crosses`) refuses each: it stands. That is LATER 283's (the segments as the wall
probe) and the port's two-sided face contacts (LATER 620), not the airborne heights.

**What is built** (`mover.ts` `fall` -> `airWalls`, `AIR_WALL_HEIGHTS_READING = 'start-and-end'`): every airborne tick,
after the tick's game frames, the walls again at the lines over the feet as the frames left them: the tick's move from
where the tick began that crosses a wall at those lines is not taken (the airborne sub-step's guard), then the body is
pushed out as `slide` pushes, from where the tick began, unless that push crosses a wall or leaves the floor the tick's
pick would find. A still airborne body is resolved too (`pushOut` still returns in the air; `airWalls` stands in). The
crossing guard is kept: the jam rule's trigger is the segments' depth and hit count, which the port's disc does not
have (§2.3; LATER 283, measured 2026-10-22: the branch on the disc stuck MP72's emb01 step-down and froze a body placed
deep). Its outcome where it fires -- the body where the tick began -- is what the guard's refusal gives.

**Measured** (`viewer/test/bridgeWedge.test.ts` on this branch then, `segmentBridgeWedge.test.ts` since the merge; synthetic and the MP72 fixture): a fin 20 tall crossed on the tick a
frame drops the low line from 21.5 to 18.24 -- the body stays on its side and lands 3.5 off (was: 0.5 past the plane,
landed behind); a fin 8 tall, under both lines, is passed over (both); a still airborne body 1 off a fin is put out to
3.5 in the air on the tick its line drops under the top (was: at its landing). Crossroads: unchanged -- the fall still
lands in the slot (1675.97, 57.60, 1422.82), as the reading says the original's does; the walk out of it is held
skipped under LATER 283.

**Not changed by r0004** (OT.R97; the r0004 investigation's movement-constants cluster, items and §2): `FUN_0054d9a0`
and `FUN_0059b440` change by the struct's 4-byte shift only; `FUN_005483d0`'s hit filter skips walkable normals and the
two material bits as r0001 does, with one exception added (a knocked-down body keeps walkable hits, item 14) -- the
jam rule is not listed as changed; `FUN_0054aa30` adds a turret-mount flag clear and re-orders its segment code, its
constants the same, **not read in full** there (a gap: whether the segments' build differs is not settled). r0004's
MP72 collision patch adds 16 polygons, none at the slot (the nearest a floor at y 121 over x 1686-1706, z 1356-1446,
above the deck; `scratch/pmc/transcription.json`).

**Owed.** A capture (research 213 §3 item 2, extended; H94): on the original, with `terrorist_demo_1` destroyed, jump
off the deck's railing into the slot behind the fin (from about (1667, 89.5, 1354) running +z), record where the SEAL
lands and whether it walks out along x and back -z through the fin; and a SEAL dropped past a face's top edge (the
synthetic fin's case). LATER 63 (the bridge's blast damage) is unchanged and still open.


## 3. The peek and the room's order (PF-20)

Ruling PF.R39. Sources: research [180](180-c2-movement-body-camera.md) §1.12-§1.13, [181](181-c3-combat-hud-effects.md)
§2.10, [201](201-r2-c2-movement.md) §10, [211](211-the-weapon-swap-by-state.md) §2 (the owed order). Code:
`packages/viewer/src/traversal.ts` (`stanceButton`'s peek branch, `leanTick`, `leanClipOn`), `net/moverSim.ts`
(`prepare`'s order, `stance`), `walk.ts` (`setStance`), `grenade.ts` (`stance`), `mover.ts` (`TraversalHooks.leanClipOn`,
the snapshot's `leanClip` -- nothing in `changeStance`).

### 3.1 A stance press under a held peek

The three presses -- prone `FUN_00581660` D:L442436-442477, crouch D:L442540-442575 -> `FUN_005817d0`
D:L442479-442524, stand -> `FUN_00581c10` D:L442605-442648 -- each pop the stack to depth 1, set the peek byte
`+0x375 = 2` and call the transition with the state taken before the pop, 3. Their cases are 4/0/1 (`FUN_00581540`),
4/0/2 (`FUN_005817d0`) and 7/4/2/1 (`FUN_00581c10`): none has 3, so no transition clip plays and the SEAL is left in the
stance under the peek (research 180 §1.12). As built: under a held peek the press goes to the peek
(`WalkMode.setStance` and `MoverSim.stance` ask `TraversalHooks.stanceButton` when `peeking()` is set, as they do for a
hang), which pops the lean, keeps its clock and clears the lean's read (`+0x375 = 2`); `Walker.changeStance` is never
asked, so the stance and the action slot are as they were (`PEEK_STANCE_ENDS_PEEK_READING`, re-documented: until now
the transition played first).

With the d-pad still held, the next frame's gate (`FUN_005b4340`) takes the peek again at once (research 180 §1.12):
in the original a stance press while holding the peek flickers the lean. The port keeps the pop and the re-push one
tick apart -- the press's own tick takes no lean, the next re-peeks -- and draws the press's tick from the held key, the
camera's eased peek (`cam_peek_decay_rate` 6) kept on its side and the mover held as the peek holds it (the stick
zeroed on that tick: no step between the pop and the re-push), so nothing visibly flickers (PF.R39). The re-push is the
same peek's and asks no start-from-still test (`FUN_0057d810` has none; the port's still test is for a new peek). Two
stance presses in one tick on the page are both the peek's (`WalkMode.setStance`): the room takes the command's one. The re-peek
resumes the lean clip at the key it was held on (`PEEK_REPUSH_KEY_READING = 'held'`); whether `FUN_0057d810`'s re-push
replays the rise (key 0) is the original's possible flicker, owed the capture 180 §1.12 names (PINE: `actor+0x174`,
`+0x375`, `actor+0x534` per frame during a prone press with the d-pad held). A released d-pad drops the popped lean;
the same press then changes the stance as ever. Tests: `traversal.test.ts` "a stance press during a held peek ends the
peek and plays no transition, the stance unchanged (...)"; the gate rows of §3.5.

### 3.2 A still reload mid-peek: it plays over the lean

`FUN_005b4340`'s code-3 path (D:L469305-469520) has no posture-3 refusal (3 is refused for code 4, the swap, only;
research 201 §10), so the reload is accepted. `FUN_005a82e0` D:L462925-462928 pops to the base only
`if (bVar3 && cVar1 == cVar7) FUN_0058a4d0(actor, 0)`: `cVar1` is the SEAL's `+0x174` (D:L462833), 3 while peeking, and
`cVar7` is `FUN_0057dc20` (D:L440540), which walks down the stack and returns the first posture that is **not** 3 -- so
mid-peek the two never match, nothing is popped, and the reload is pushed over the lean in posture 3
(`FUN_00588bc0(actor, clip, cVar1, 0, 0)`): the SEAL stays in state 3 with the reload played over the lean. Research
180 §1.13 read it backwards (retracted there by PF-20's review, 2026-10-05; the controller's ruling: the decompilation
wins over the brief and PF.R39's reload clause). As built: a reload, still or not, runs over the held peek as the
lean's toss does (`PEEK_HOLD_CONTINUES_READING`, restored in full); the peek, its key and the camera hold through it.
Not read: whether `FUN_00588bc0`'s mapped-type pops (D:L446070-446240) catch a reload's type. Test:
`traversal.test.ts` "a still reload taken mid-peek plays over the lean: the peek continues, state 3 kept (...)". Owed: a
capture of R pressed mid-peek, crouched (`+0x174` and the top anim id per frame).

### 3.3 The lean toss

`GetThrowAnim` (D:L441773-441796): with `body+0x174 == 3` the side comes from the clip playing -- 0x1e / 0x20 (`Peek
right`, `Crouch peek right`) the right toss, released at 0.55 (0x3f0ccccd); 0x1d / 0x1f the left, at 0.87 (0x3f5eb852);
neither playing returns 0 and there is no throw. No magnitude is tested (research 181 §2.10). As built:
`GrenadeThrower.stance` reads the body's peek (`snap.peek`, `Traversal.peeking`: state 3) and its lean clip
(`snap.leanClip`, `TraversalHooks.leanClipOn`), never the camera's eased value (the source's `peek()`, still wired by
`main.ts`, is no longer read for the throw); state 3 with no lean clip, or a prone lean (0xe9 / 0xea, neither of
0x1d-0x20), throws nothing and draws no arc. `PEEK_THROW_READING` (0.5) is retired. Test: `grenade.test.ts` "the lean
toss is thrown when the body is in state 3 with its lean clip playing (...)". `AIM_FRAME_BODY_PEEK_READING` (*note only*).

### 3.4 The room's press order: the lean after the stance

The update reads the d-pad (`FUN_00594cf0` D:L453431-453458: `+0x375 = 2`, then 1 / 0xff by the held side and the side
ray `FUN_00596d60`) after the stance (D:L453331-453430), research 211 §2's owed item. The press's pop of the peek is not
the update's: the per-tick applier `FUN_00552d60` (D:L418875) runs the stance function after the read, and the re-push
waits for the next frame (corrected by PF-20's review: the first text had the pop clear the lean before the read). As built: `MoverSim.prepare` reads
a command's lean after its stance (`ROOM_LEAN_ORDER_READING = 'after'`; it read it first, before the jump), so a
stance and a lean on one command end the peek before the lean is read again; the page's `WalkMode.setStance` reads its
held lean after a stance press under a peek the same way. Without it the pop's cleared read would last through the
press's tick and the re-peek would replay the rise -- the mutation `moverSim.test.ts` and the room's gate row catch.
Test: `moverSim.test.ts` "the room's press order is the jump, the Action, the swap, the zoom, the stance, then the
lean (...)".

### 3.5 The gate rows (ruling PF.R35)

One `GateInput` member, `{ kind: 'peekStance', side, to, observe }` (the lean held `PEEK_LEAD` = 60 ticks, then the
press with the lean still held), with `peekOutcome`; two rows, run by `bodyGates.test.ts` (the page: `WalkMode.lean`,
`setStance`) and `roomGates.test.ts` (the room: `LeanLeft` / `LeanRight` on every command, `Stance` on one):
`stance press under a peek` (standing, right, to crouch: `peek ended, stance kept` -- at the press's tick the peek is
off and the stance standing) and `lean after stance in one tick` (crouched, left, to prone: `lean next tick` -- the
peek back the tick after, from the held key, the stance crouched). A mover rule: no room code of its own (PF.R35).

### 3.6 The hit body under the lean (LEAN-HIT, 2026-11-08)

Issue #752, LATER 775 (a player's report on MP51's roofs: a leaner behind the chimney hits while rounds at his visible
head do not land). **Reading, pending review.** The lean is a full-body clip `FUN_0057d810` (D:L440437-440510) pushes
on the stack, twice at each side and stance (D:L440476-440505): first `FUN_00588bc0(actor, clip, stance, 1, 0)` --
stance 0 standing, 1 crouched, 2 prone -- then `FUN_00588bc0(actor, clip, 3, 0, 0)` in posture 3, the clip 0x1e / 0x1d
standing, 0x20 / 0x1f crouched, `DAT_003deb08` / `DAT_003deb00` prone, right / left ("Peek left/right", "Crouch peek
left/right", "Prone peek left/right"; research 86 §1, §4). It holds on its last key, a one-shot not looped in
`motion.rdr`. A round hits the skeleton node its collision meets (`FUN_005abbc0` D:L464672-464803, the nodes bound
in `FUN_00553ea0` D:L419606-419652; research 91 §1.3): the actor's live nodes. So under a held peek the original's hit
body is the skeleton at the lean clip's key. The port judged every body at its stance's idle key: the leaner's head
was judged behind his cover while his eye (`scopePeekShift`, 4.35 right, 3.3 left; `FUN_0029ae50`
D:L142613-142617) and his drawn body were out of it.

As built: `simMap.ts` reads the six lean clips with the idles (`SimSkeleton.leans`, the names `traversal.ts`
`leanClip` gives; a hostage's none); `hitVolumes.ts` `stanceVolumes` builds each posture's left and right capsule set
at the clip's held key (`leanHeldKey`: `frameCount - 1`, the key `Traversal.pose` holds the lean on, `clipShape`
dropping the closing key) and the root posed there (`leanPivot`, what PRONE-TILT's tilt turns the set about);
`bodyVolumes(feet, yaw, posture, volumes, tilt, peek)` takes the body's held peek (`TraversalHooks.peeking`, -1 / 0 /
1 -- never the camera's eased `peek()`), 0 the idle's capsules byte for byte. The room's rewind history (`Past.peek`,
written each command from `moves.peeking()`) carries it to `rewoundBodies`; the page's `aimDistance` and
`aimBodies` pass the snapshot's peek (the wire quantises it to -1 / 0 / 1, `net/body.ts`), the in-page loopback's
bodies carry the page's lean clips (`teamBody.ts` `hitBodiesOfPage`).

What the clips give, `seal_A_scuba` on the fixture disc's MP2 (`hitVolumes.test.ts`, the `head` bone's capsule
centre, body frame, x right):

| clip | held key | head centre move from the idle's | source |
|---|---|---|---|
| `seal_stand2rlean` | 17 | x +3.736 (right), y 17.864 -> 14.701 | `MOTION_P.ZAR` through `clipsFromPack` |
| `seal_stand2llean` | 22 | x -3.384 (left), y 17.864 -> 14.620 | the same |
| `seal_crouch2llean` / `rlean`, `seal_prone2llean` / `rlean` | the clip's `frameCount - 1` | each a set of 13 capsules unlike the idle's, every capsule's length and radius within 25% of its idle twin's | the same |

The standing right lean's head stands 4.33 right of the feet (the idle's 0.60), where the peek's eye goes (4.35;
`roomLeanHit.test.ts` holds it within 1 of `scopePeekShift(1)`). The page's drawn head (the animator at the held key) and the room's head capsule agree over the
posed root to under 0.1 u, closer than the two posers agree at the idle (0.21; `hitVolumes.test.ts` "A = B"). The
prone peek's own shape (§3, an open item here) is carried as the clip gives it; nothing new is named for it.

**Not built** (`LEAN_HIT_POSE_READING` 'held', §6): the clip's rise -- 0.4 s standing, 0.5 crouched, 0.8 / 0.65
prone -- is judged at the held key from the press, where the original meets the clip's key of the moment; a second
commit may sample the clip at the room's lean clock. Left at the idle, read and not changed by this task: the room's
live-body cast `bodyCast` (a launched round's body test -- LATER 778), the
bots' aim point (`botAim.ts` `torsoPoint`, a bot adaptation -- LATER 779), and a lean a stance press popped and still
draws (`Traversal.pose`'s `popped`, `PEEK_REPUSH_KEY_READING`), for which `peeking()` is 0.
The hostage order's pick (`orderPick`, Codex P2 on PR #761, 2026-11-08; reading, pending review) casts each player on
its held peek's lean set (`moves.peeking()`), as the page's `aimBodies` does: the original's pick is the camera's ray
query over the scene's live nodes (`FUN_005aa6e0` D:L464118-464122 -> `FUN_0031e160`, the issuer's own node switched
off around it; research 199), the nodes a round meets, so a leaner who leans off the line exposes the hostage behind
him on both sides and one in it blocks the order on both.
Tests: `hitVolumes.test.ts` "LEAN-HIT: the hit body under the held lean", `roomLeanHit.test.ts` (the order pick
blocked on the leaned head's line and open on the upright head's while leaning, the converse upright; a round at the
leaner's head hits HEAD, at his upright head's place misses, the same round on an upright body misses, and a round rewound to a lean since stood up from hits the leaned head), `remoteAim.test.ts` "LEAN-HIT". Owed to reach
proven: a capture of a hit on a leaning target (PCSX2 r0004, two clients on our Horizon: a leaner behind an edge, shots
at the leaned head and at the covered body; OT.R103).

### 3.6a The live hit body (HIT-POSE, 2026-11-10; reading, pending review)

The owner's priority (players' reports: a sniper's round on a moving target "off"). §3.6's own reading said it: the
original's round meets the actor's live skeleton nodes (`FUN_005abbc0` D:L464672-464803, bound in `FUN_00553ea0`
D:L419606-419652) as the animation left them that frame. The room judged every body at its stance's idle key
(`stanceVolumes`) while the shooter's page drew it playing its locomotion. Measured with the port's own code on
`seal_A_scuba` (the fixture disc's MP2, `MOTION_P.ZAR`; a probe over every key of each clip, then held by
`hitPoseRewind.test.ts`): crouch-walking (`seal_crouchwalk`) the drawn head sat 2.8-3.0 u above the hit head -- a
round through the drawn head missed from the front and the side on every key, one at the drawn chest scored HEAD on
63-100% of them; running (`seal_run`) the drawn head sat 1.6-2.0 u lower and 2.4-2.9 u ahead -- BODY from the front,
a miss from the side. Standing still was exact (both posers at the idle's key 0).

As built: the room runs, per living player, the page's own `Animator` (`animator.ts`: what a remote copy plays) on
the player's own instance of its type's skeleton (`net/hitPose.ts` `HitPoser`; a skeleton is never shared: the
animator writes its matrices), stepped once a room tick by `1 / TICK_HZ` on the snapshot the room sends of the body
(`hitPoseSnapshot`: `net/body.ts` `snapshotOf` of the room's `BodyState`, the same `PlaySnapshot` a page's copy
plays, with the walker's root tilt), and keeps the pose it leaves for the tick's rewind entry (since the perf fold
below: the damage bones' matrices in the poser's ring, `HitPoser.keep`, `room.ts` `Past.pose` / `poseAt`; the
capsules -- `hitVolumes.ts` `posedVolumes`' fit, the same damage bones and fit as `skeletonVolumes` read off the
current matrices without posing -- fitted from them only for a body a round's ray reaches, `capsulesAt`). `rewoundBodies`
(the round's and NCW-1's twin's one read) places the tick's set at its feet and yaw (`placedVolumes`); `bodyCast` (a
launched round) and `orderPick` (the hostage order) place the last tick's (`Player.hitAt`, `liveVolumes`). A new seat `sim` (a spawn) or a new hit body makes a new poser, as the page
rebuilds its copy (`REMOTE_RESPAWN_REBUILD_READING`); a dead or away player has none. The server's skeleton reader
(`simMap.ts`) reads the motion (`SimSkeleton.motion`: `HIT_POSE_CLIPS`, the page's plays and the traversal moves,
and `motion.rdr`'s table) once a map, shared by its skeletons; without the table or the pack the room keeps the idle
sets, without a skeleton the placeholder capsules. The page aims on its copy's drawn skeleton (`play.ts`
`drawnCapsules`, `remotePlayers.ts` `aimDistance` / `aimBodies`), a hostage on its idle set.

The tilt and the lean are not applied twice: the animator writes `MoverSnapshot.rootTilt` on the root after the
cross-fade (`FUN_00548090`'s write) and plays the lean's traversal clip (`Traversal.pose`), so the posed set carries
both and `placedVolumes` turns neither again; `bodyVolumes`' tilt and peek apply only to the idle sets.
`LEAN_HIT_POSE_READING` 'held' stands: the poser feeds a peek's clip at its held key from the press (`HitPoser.step`),
as the idle sets' lean was, where the page draws the rise. A lean a stance press popped (`Traversal.pose`'s `popped`,
§3.6's "Left at the idle") is now posed as drawn, at its held key.

What is not the page's, each named: the two clocks' phase (`HIT_POSE_CLOCK_READING`), the animator's random draws
(`HIT_POSE_RANDOM_READING`), and what the page's `Play` lays over its animator that the room does not feed
(`HIT_POSE_LAYERS_READING`). A body on a turret (`HIT_POSE_MOUNT_READING` 'idle'): the page draws it on the turret
anim set's mount or hold clip (`turretPage.ts` `turretPose`), which the room's poser is not fed, so the room meets a
mounted gunner on its stance's idle set and the page's aim does the same (`remotePlayers.ts` `aimCapsules`), as both did
before HIT-POSE; the poser steps on through the mount. Hostages stay on their idle sets (LATER 831), and so do the
in-page loopback room's bodies (LATER 832).

The wire's quantisation (the fold of 2026-11-10, the review's MAJOR): the page's copy plays the body as the codec
carries it (`net/codec.ts`: the yaw to 1/65536 turn, the stick to 1/127, the speeds, the clip seconds, the feet to
`FEET_STEP`), so the room's poser plays the same numbers -- `hitPoseSnapshot` took the room's `BodyState` through
`encodeSnapshot` / `decodeSnapshot` (`hitPose.ts` `wireBody`) before `snapshotOf`, and since the perf fold rounds it in
place to the same numbers (`codec.ts` `quantiseBody`); a gait blend near a threshold is then picked from the same
quantised stick and speed on both. The A = B test feeds the page's copy the room's body
encoded on the room's `feetOrigin` and decoded as a page decodes it. What stays outside A = B is the page's frame
clock: it receives every second tick's body (`SNAPSHOT_HZ` 30 against `TICK_HZ` 60), draws `INTERP_DELAY_MS` behind
between two of them and steps per drawn frame (`HIT_POSE_CLOCK_READING`).

A still body's capsules move (recorded for the controller, the review's minor): the animator's idle -- its loop
running, the head look, the aim's twist, the root's x and z zeroed -- stands up to 0.574 u from the idle set's key 0
on an endpoint, so a still target's hit body is the idle the page draws, no longer key 0; the test holds it under
0.75 u. That moved the committed two-round recording: `test-fixtures/replay/mp2-classic-two-rounds.s2r`
(`e2e/roomRecordings.ts` `twoRoundsRecording`) shoots a still victim at its feet plus 12, and the six `shot` events'
impact points moved (the first, tick 624, its `to` by about 0.19 u) -- the record count (2836), the events' count by
kind, the shots', flinches', kills' and rounds' ticks and clips unchanged. Re-recorded at the fold's head (seat box job
hitpose-fold-fix, 2026-11-10), its protocol-13 copy remade from it (the header record re-encoded at 13; `MANIFEST.json`).

Tests (unit-test evidence; the fixture disc): `hitPoseRewind.test.ts` (a round through the head the page's animator
draws for the same snapshots is HEAD from the front and the side, crouch-walking and running, a round at the drawn
crouch-walker's chest is not HEAD; a round named at an earlier tick meets that tick's crouch-walk, not the standing body
now, and the converse); `hitPoseAnimated.test.ts` (A = B: the room's stored set equals the page's animator's drawn
skeleton fed the body as a page receives it -- encoded by the codec on the room's `feetOrigin`, decoded, `snapshotOf`
-- within 1e-6 u, idle, crouch-walk and run: 0 over 210 ticks (seat box job hitpose-fold-fix; before the room posed
`wireBody`, 3.3e-6 u at the crouch-walk's second tick, job hitpose-fold-red); a mounted seat keeps no posed set while
its poser steps on (`HIT_POSE_MOUNT_READING`); a
still body against today's idle set, the two posers' difference -- the root's x and z zeroed by the animator
(`FUN_0057a330` D:L439147-439148), the idle's loop, the head look: at most 0.574 u on any endpoint, a ray from behind
at the head, chest and thigh meeting the same part on both; the cost: 16 bodies' steps and capsules 0.38-0.45 ms a
tick on the seat box, 0.024-0.028 ms a body, against the 16.67 ms of a tick at `TICK_HZ` 60 -- seat box job
hitpose-green, 2026-11-10; 0.371 ms at the fold, job hitpose-fold-fix, the codec's round trip outside the bench);
`remoteAim.test.ts`
"HIT-POSE" (and "HIT-POSE: a body on a turret": aimed on its idle set). Owed to reach proven: a capture of hits on a crouch-walking and a running target (PCSX2 r0004, two
clients on our Horizon; OT.R103), the drawn body's phase on both consoles beside it.

**The perf fold (2026-11-10; the merging controller's condition; no new reading).** Measured by the controller on a
2 vCPU c7a.large (MP2, 16 bots, 4 x 300 s) at 76b1eac24: the room's step mean 0.80 -> 1.74 ms, worst 5.9 -> 16.38 ms
(98% of the 16.67 ms tick), a core's 8.5% -> 15.6%, the heap's peak +55-60 MB -- on a host that runs up to four rooms.
Three changes, none to what is judged:
- *The wire's numbers without the frame.* `hitPoseSnapshot` no longer encodes and decodes a snapshot frame per player
  per tick: `codec.ts` `quantiseBody` writes each field through `writeBody`'s quantiser and the width it is written at,
  read back as `readBody` reads it, into a `BodyState` the poser keeps (`HitPoser.stepBody`). `quantiseBody.test.ts`
  holds it equal to the round trip, number for number (-0, NaN and the widths' wraps included), over 5000 bodies in
  range and past it; A = B stays 0 over the 210 ticks.
- *Capsules only where a ray reaches.* The animator still steps every living player every tick (the clock stays
  continuous, `HIT_POSE_CLOCK_READING`); what a tick keeps is the 13 damage bones' world matrices and next-joint
  translations (`hitVolumes.ts` `capturePose`, 247 float32s, exact copies of the skeleton's float32 matrices) in a ring
  of `HISTORY` + 1 poses allocated once per poser. `capsulesAt` fits a kept tick's capsules (`capturedVolumes`:
  `posedVolumes`' fit and `transformPoint`'s arithmetic in its order) when `rewoundBodies` (and NCW-1's twin) has passed
  `nearRay` for that body, and `liveVolumes` for `bodyCast` and `orderPick`. `hitPoseAnimated.test.ts` "lazy = eager"
  holds every kept tick's capsules equal, to the bit, to fitting them at that tick, over the 210 ticks; a tick the ring
  has written over answers null, never another tick's pose. The rewind test stands.
- *No per-tick capsule arrays.* A rewind entry carries the poser and its stamp (one shape for every entry), not a fresh
  13-capsule array; `Player.hitCaps` became `hitAt`.
The judgement is unchanged: the replay fixture (`twoRoundsFixture`) is byte-for-byte HIT-POSE's (`twoRoundsFixture.test.ts` 4 of 4 at the fold's head, seat box job hpperf-green2).
Measured on the seat box (unit-test evidence, the fixture disc; each run's numbers that host's, compared within one
run): a full room (`hitPoseRoomCost.test.ts`, 16 seats moving every tick, 1800 ticks, two rounds each) -- at 76b1eac24
(job hpperf-red) the step's mean 0.840-0.895 ms posed against 0.342-0.373 ms on the idle sets, p99 2.18-2.23 against
1.16-1.17, worst 2.65-4.86 against 1.88-2.11, the heap's rise 1258-1282 kB a tick against 391-422, 35-37 collections
(26-33 ms) against 11-12; at the fold (job hpperf-green2) posed 0.716-0.738 ms, p99 1.95, worst 2.43-2.44, 947-962 kB a
tick, 27-28 collections (20-22 ms), the idle sets 0.342-0.382 ms, 389-421 kB. The poses alone (`hitPoseAnimated.test.ts`
"the cost", 16 bodies, 600 ticks, job hpperf-green2): 76b1eac24's tick 0.449 ms and 916 kB, the fold's 0.300 ms and 552
kB; by part, the codec's round trip and `snapshotOf` 0.060 ms and 57 kB against `quantiseBody` and `snapshotOf`
0.019 ms and 12 kB, fitting the capsules every tick 0.081 ms and 271 kB against `keep` 0.011 ms and 2 kB -- and the
animator's step itself 0.278 ms and 539 kB a tick (~34 kB a body: its per-node `sampleClip`, the per-part rotation
lists and target locals), now what dominates the posed room's cost and its collections. That allocation is the page's
animator's (`animator.ts`, its drawn frame's code too), not this fold's to change; it is the controller's to schedule.

*The review's fold (2026-11-10; no new reading).* The room's whole rewind history is pinned
(`hitPoseAnimated.test.ts` "the room's whole rewind history answers"): past `REWIND_HISTORY_TICKS` ticks every entry
holds a stamp whose capsules fit, each the page's drawn skeleton's at its tick (A = B, 1e-6 u) -- red with the ring cut
to `HISTORY` - 1 (seat box job hpperf-fold4: "tick 112: the ring no longer holds its pose"), green at the head. And the
bots bench re-run headless on the seat box (job hpperf-fold2; product-track instrument `tools/bot-soak.ts`, MP2, 15
bots and a static host, 4 x 300 s, seeds 7-10, the room handed the map's skeletons with their motion by a job-local
edit, not committed, else it poses nobody): `room.step()` mean 0.52-0.54 ms at a76722c04 (before HIT-POSE), 1.37-1.41
at 76b1eac24, 1.16-1.20 at the fold; its worst 9.36-9.46, 18.01-18.16 and 17.24-17.32 ms. The worst is one step in the
process's first second, the same at 1, 5, 30 and 300 s of play (job hpperf-fold3: 17.42, 17.43, 17.24 ms at the fold,
9.31-9.43 at a76722c04): the cold process's first room, not the steady state, whose p95 is 1.76-1.81 ms. The room cost
test now logs that step apart (the spawn step and the next 180 ticks; job hpperf-fold4): 7.85 ms posed and 11.15 ms on
the idle sets in the process's first room, 2.90 against 1.92 ms in its second -- 16 posers built at a warm spawn cost
about 1 ms. Owed (the controller's): its own bench on the 2 vCPU c7a.large at this head; the steady state's remaining
cost is the shared `Animator`'s step (above).

*HIT-ALLOC (2026-11-10; a product-track adaptation, no new reading, no value, operation order or rounding changed).*
Why the fold: the controller's bench on the 2 vCPU c7a.large (MP2, 16 bots) at HIT-POSE's head measured the room's step
mean 0.98 ms before HIT-POSE against 1.76 at its head, and with two rooms in one central process the step's p99 8.9 ->
14.3 ms and its worst 16.65 ms -- at the bots' leave, against the 16.667 ms of a tick at `TICK_HZ` 60 -- with 5-9 ms
incremental collections inside the step: the shared `Animator`'s ~539 kB a tick for 16 bodies (above) is what the
collector was paying for. The cut (`animator.ts`, `motion.ts` `sampleClipInto`): the step runs on scratch the
`Animator` owns -- a clip sample per node into reused parts, the slerp, Hamilton product, rotation and matrix-to-quaternion
written into owned quaternions, the per-part rotation entries pooled, the merge without closures, the pose built and
the held locals owned, `aim`'s temporaries owned; the pose shown is copied from the pose built instead of aliasing it.
`test/animatorBitPin.test.ts` holds every output bit for bit against digests recorded at dd00e82c6 (before the cut): a
scripted run plus every clip of the SEAL's motion through the traversal seam, each step every part's local and world
matrix, the held locals, `rootY`, `stats()` and the events -- 42 segments, 1674 steps, 109 clips, 1814000 words hashed.
Unit-test evidence, the fixture disc, seat box job halloc-verify at 37328f70e: the pin 2 of 2; red under three
mutations each run on the box and checked out again (a 1e-6 added to `copy4`'s w: segment 0 "stand idle, the look"; to
`sampleClipInto`'s slerp w: segment 0; the animator's slerp threshold 0.95 -> 0.9499: segment 21 "fall"); A = B 0 u
over 210 ticks, `hitPoseAnimated.test.ts` 7 of 7 (lazy = eager and the whole rewind history among them),
`twoRoundsFixture.test.ts` green. The cost, before (job halloc-before at 8990c22c6, dd00e82c6's sources) -> after (job
halloc-verify), one host, separate runs: the animator's step alone 0.270 ms and 539.2 kB a tick -> 0.207 ms and
112.0 kB (16 bodies); `stepBody` and `keep` 0.290 ms and 550.9 kB -> 0.228 ms and 125.5 kB; the full room
(`hitPoseRoomCost.test.ts`, posed) step mean 0.694 / 0.681 ms -> 0.627 / 0.619, heap rise 962 / 947 kB a tick -> 542 /
529, collections 28 / 27 (19.8 / 18.4 ms) -> 16 / 16 (12.6 / 11.9 ms); its p99 1.66 / 1.66 -> 1.78 / 1.87 ms and worst
2.21 / 1.99 -> 2.68 / 2.37 ms, within the runs' spread (the idle sets' p99 and worst moved alike, 1.08 -> 1.24 and 1.44
-> 1.85 ms, with nothing of theirs changed). Owed (the controller's): the two-room bench on the c7a.large at this head.

**The Fire layer on the original (Q10-T, 2026-11-13; the feet's nodes and the rounds' impact points MEASURED by the
rig, the rest a reading, pending review; LATER 1025).**

The rig (r0004, two PCSX2 consoles, MP2; the shadow seat's Q10-T, the box store's
`gate-runner/shadow/out/2026-11-13/q10-hitreg/`) stood al_gman01 still at two spots. At match 4's corridor spot his top
play was type 1 (Stand) and his spinehi node matched the port's `seal_stand` at the same phase to about 0.002 (axes and
height). At the open spot c1 the same type 1 in the DEFAULT mode (+0x1336 = 0 for 90 s, +0x43c 0) stood otherwise. Read
live (his foot nodes): the left foot 6.21 u and the left toe 7.46 u forward of his root, the right foot 1.63 u behind
and 1.64 out; his root height 10.80. Measured as the rounds' impact points (the crosshair's +0x3c0 at the trigger, not
nodes): rounds aimed at 15.3 struck 7-9 u forward at about 13.5 up, about 2.35-2.85 to his right (3/3: RARM twice, then
BODY), and rounds aimed at 16.2 struck about 10.7 u forward at 13.7 up, about 2.06 to his right (3 blood with no damage,
1 RARM). Which bones those were is inferred from the six healths and the blood, not read.

**Correction (2026-11-23, atlas-parity via the main controller; a reading, pending review):** the +0x1336 values in
this paragraph come from the WRONG FIELD. r0004's anim mode word is at +0x133a (FUN_005828f0, D4:L480935); +0x1336
is always 0 on r0004. No conclusion is drawn from the mode readings here until IQ-088 re-captures +0x133a (LATER

**Settled (2026-11-23):** u16 +0x133a stayed 0 through a full Terrorist and a full SEAL game, ~5,370 frames each,
every posture (agent-mail/evidence/weekend-mega-2026-11-14/shadow/L1024-133A-PC2/SUMMARY.md; a capture of the
original, not yet reviewed by a second reader), so the DEFAULT-mode reading above stands at the corrected field
(LATER 1024 point 2).
1024).

**The feet match the Fire stand; the arm and hand contacts do not, at key 0.** `FUN_005e3c20` takes (set, type, mode)
and no weapon (D:L495800 on), so the c1 stance is not another Stand clip. The Fire version is a separate blend (reading,
re-read by a fresh reviewer): `FUN_0057a330` maps the playing type to its base (`FUN_0058c820`) and on to its Fire
version by the hand byte +0xf79 (`FUN_0058c970`, D:L438833-438834) and blends it in at the rifle's raise weight, EASED
(`FUN_00286b80`, D:L438828; D:L130777-130811); only a play flagged 0x40 takes a Fire version (`FUN_005551a0(..., 0x40)`,
D:L438710); the launcher set is excluded (D:L438829); its one caller is the per-actor update (D:L418454), with no
player-or-AI test, so a human Terrorist is blended. The port's own `seal_fp_stand` on al_gman01 at key 0 (the pose dump,
`tools/pose-dump.ts`, "terrorist stand Fire"; the boxes' extents in the body frame) holds lfoot 4.66-7.00 and ltoe
5.60-8.36 forward and rfoot 1.17-3.33 behind and 0.48-2.97 out: the three foot reads fall inside. But its right arm
stops short: rbicep 1.7-5.1 and rforearm 2.7-6.7 forward, rhand 5.2-8.0 -- the RARM contacts at 7-9 u lie in front of
every right-arm box (a contact at 7-8 forward, 13.5 up and about 2.4 right would sit inside rhand, a no-part box, yet
those rounds took RARM), and the 10.7 u contact in front of rhand. At key 0 the only boxes that far forward on his right
are the LEFT arm's, which the Fire stand carries across under the fore-end: lforearm 6.6-9.9 and lbicep 4.6-8.9 forward
(x to 1.9 and 0.6 right), lhand 8.2-11.1 forward at 14.0-15.8 up and 0.4-3.1 right -- the 10.7 u contact sits just below
lhand, yet the four rounds there gave RARM once, not LARM. A weight below 1 pulls the arms back, not out. Unexplained:
other keys of the Fire stand (the dump's ranges are key 0's), the depth offset between the rig's root and the port's
feet (about 0.5 u, the original's skeleton nearer the shooter; its meaning not read), or another pose. The rig's rhand,
lhand and rforearm box reads at c1 should say which hand. (The root's 10.80 and the hips box's top 11.76 are different
quantities and are not compared.)

So, as far as it is read: on the original a still Terrorist at c1 stood with his feet in the Fire stand and met rounds
at his arm and a hand 7-11 u in front of him; the port's room lays no Fire set (`HIT_POSE_LAYERS_READING` 'none') and
hit-tests him in `seal_stand`, his arms down, while the page draws the raised rifle. The box posing the hit walk meets
is not traced at the source (`FUN_005abbc0` only matches the struck node against the actor's slots), so that the
original's hit volumes stand in the Fire stand rests on the rig's measurement, not a reading of the walk. The raise's
state (+0xf74) and envelope (+0x1160) at c1 were not read; why his rifle was up is not read.

**The Fire set is proposed as the first layer the room feeds (v0.4.22).** Its weight is the raise's, eased
(`FUN_00286b80`), from what the room already holds (the hold code, the trigger's countdown, `weaponRaise.ts`), on a play
flagged 0x40, never the launcher set, its clip the playing type's Fire version (`FIRE_VERSIONS`). The test, RED first,
holds the port to its own transcription, not to the rig's numbers: a standing body with its rifle raised and held (eased
weight 1) in the room's `HitPoser`, its posed boxes against the same skeleton posed on `seal_fp_stand` at the same key
(the page's pose) -- equal to the bit, where today the room's are `seal_stand`'s; a level round at 14 up along the
body's facing line through the left hand's place in that pose -- today BODY (seal_stand's spinehi stands on that line:
x -2.7..3.3, y 11.2-16.9), with the layer a `NO_PART` record at the left hand first; the
same body with its rifle lowered (weight 0) keeping today's boxes to the bit. Whether the original's arm and hand stand
where the port's Fire stand puts them waits on the rig's hand and forearm box reads. Each other layer (the reloads, the
binoculars, the throw, the flinch) follows against its own capture.

**FL-1, 2026-11-14: built** (FIRE-LAYER, `docs/plans/2026-11-14-fire-layer.md`, FL.R1-R3; reading, pending review). The
room's `HitPoser` lays the Fire set as the page lays it on a remote copy, by the page's own code: `play.ts` `rebuild`'s
layers (`WeaponPose.fireLayer` and `reloadLayer` on the poser's `Animator`, the rifle's item) and its frame's raise
(`WeaponRaise.frame` on `RaiseFeed.input` with the body's `raised`, the room's `BodyFlag.Raised`; the copy's times
`RAISE_TIMES`, as a remote copy never calls `setRaiseTimes`), the weight 0 with a rocket launcher in the hand
(`launcherInHand`, `remotePlayers.ts` `remoteLauncherInHand` transcribed and held equal by the test, as the copy stows its
rifle) and on the pistol's slot; `HIT_POSE_CLIPS` carries `FIRE_VERSIONS`' clips, so the server's motion does. The
original's gates: the eased weight is `WeaponRaise`'s (`Envelope.weight`, `FUN_00286b80`); only a play with a Fire
version blends (`WeaponPose.sampleFire` over `FIRE_VERSIONS`, per node, `FUN_0057a330` D:L438828-438860 -- the 0x40
flag as the table's membership); the launcher's exclusion (D:L438829) is the page's `play.ts` `frame`, not `WeaponPose`'s,
and is applied in the poser. The rewind reads the ring's kept pose for the rewound tick (`keep` / `boxesAt`), so the
raise is that tick's (FL.R2). `room.ts` is unchanged: its `body` already carries `raised`, the slot and the item.
The raise's times: every body eases on `RAISE_TIMES` (`FUN_005dffc0`), as a remote copy does -- only the own body calls `setRaiseTimes` (`matchFirearm.ts:1288`), with `ZERO_RAISE_TIMES` under a mount or with an item up; how the original's copy times its raise there is unread. `hitPoseFireLayer.test.ts` (unit-test evidence, the fixture disc's MP2, SEAL and
terrorist): raised and held, the poser's boxes equal the page copy's with the layer to the bit -- A = B with the page's copy to the bit only against a copy at `aimWeight`'s placeholder 1 -- a steadily raised body (`hitPoseFireLayer.test.ts`); the real page passes `aimWeight` = the raise's weight (`play.ts:634`, `:644`), so two differences stand, both `aimWeight`'s, unfed under FL.R3: through the 0.1 s raise and the 0.5 s lower a pitched body's spine twist is whole in the room and scaled by the weight on the page (`animator.ts:1474`), and a lowered body's head look runs on the page at weight 0 (`animator.ts:1450`) and not in the poser; lowered, a launcher in the hand and a play with no Fire version
keep the boxes without it to the bit; the ring gives the raised pose at t and the kept weight at t + 12. One difference
against the design above: at 14 up on the facing line through the left hand's middle the first record is the left
forearm (LARM), not a `NO_PART` record at the hand -- the hand's middle stands about 15 up (14.90 terrorist, 15.02 SEAL),
and on the same line at that height the first record is the hand's (`NO_PART`); lowered, BODY (spinehi) at 14 as foreseen.
Not built (FL.R3, `HIT_POSE_LAYERS_READING`): the pistol's Fire versions and plays (and a swap clip, where the copy
already holds the pistol), the binoculars, the flinch, the victory dance, the launcher set's rows, `aimWeight`. The
throw's hands were built after (PRONE-THROW-HITBOX, 2026-11-25; reading, pending review: the throw layer laid from the
wire's hold, `HIT_POSE_LAYERS_READING` 'fire-throw', `hitPoseThrowLayer.test.ts`), then the reload (RELOAD-HITPOSE,
2026-11-25; reading, pending review: started at the room's take with what its `reloadSound` tells the pages, ended by
the flinch and the death as the page's copy is, `HIT_POSE_LAYERS_READING` 'fire-throw-reload',
`hitPoseReloadLayer.test.ts`), then the flinch (LATER 1883 HIT-POSE-FLINCH, 2026-11-29; reading, pending review: started
at the room's hit tick with the clip its `flinch` event tells the pages, run by the page's own `stepFlinch`,
`HIT_POSE_LAYERS_READING` 'fire-throw-reload-flinch', `HIT_POSE_FLINCH_DELAY_READING`, `hitPoseFlinch.test.ts`), then
`aimWeight` (HIT-POSE-AIM-WEIGHT, 2026-12-13, from a player's report; reading, pending review, and outside FL.R3's
one-capture-each until the owner rules: no capture was taken). The poser passes the raise's weight it already eases to
the animator, as `play.ts` `frame` does (1.0 under the launcher set), so a pitched body's twist is scaled and a lowered
body's head look runs as on the page's copy. The earlier text above understated the difference: it was not only the
raise and the lower. A lowered body pitched 60 deg up held its head 2.52 u off the page's copy's in the room, and every
load-ramp bot stands so (`tools/loadtest`: pitch 60, never `BodyFlag.Raised`). A player's round aimed at the drawn head
passed over the room's (a local bot game, 2026-12-13: 57 of 58 point-blank rounds struck nothing). After the change the
two heads match (0.00 u), lowered, firing and raised (`viewer/test/hitPoseAimWeight.test.ts`). Not measured: whether the original's arms stand where the port's Fire stand puts them.

**The side picture (LATER 1025, 2026-11-14; the original MEASURED, a capture; the port's side a unit test, reported).**
The rig (r0004, MP2 c1, al_gman01 standing still side-on to the shooter A at about 15 u, unscoped; the box store's
`gate-runner/shadow/out/2026-11-14/q10-hitreg/side-picture-3/` and `-4/` `times.txt`, the healths read off memory before
and after each round, B's root (+0x1c) and yaw, A's eye (cam +0x2c) and the crosshair ray's world point (+0x3c0, past
the body) at each trigger): every line crosses B's centreline at 13.1-13.9 u up within 0.05 u of his root's z, and on
one root, line and range his FACING decides -- yaw 0 took no damage in 4 rounds, yaw 180 BODY in 3 (body -18.5, each
limb capped to -11.1, the head untouched; D = 36 at P = 3), A standing or crouched. The port separates neither
(`match/test/q10Replay.test.ts` SIDE, tallied over all 72 cases a row, 24 phases at three roundings): on the standing
idle every case applies at both yaws -- at the logged yaws the four yaw-0 rows BODY at 282 of 288 cases and LARM+BODY at
6, the three yaw-180 rows BODY, RARM+BODY (the crouched shooter's line, all 72, where the original took BODY alone) and
BODY; on the Fire stand alone (`seal_fp_stand`) no record at either yaw in any case.

**The yaw's sense, pinned (Q19, 2026-11-14; MEASURED, memory reads, no shot; the rig's
`q10-hitreg/q19-facing-nodes/q19-reads.jsonl`).** The port's forward is (-sin, -cos) of the yaw (`hitVolumes.ts`
`toWorld`; `actorToWorld` takes the skeleton's frame, z behind): at yaw 0 he faces world -z and A, at -x, sees his left
side; at 180 his right. The Q10 rows before pinned only yaw 90. Q19 read the original's hips and spinehi world origins
(node +0x00 chained through parent +0x64 up to *(actor+0x28), research 421 s11; hips *(*(actor+0x304)+0xc), spinehi
*(*(actor+0x310)+0xc)) with al_gman01 standing (posture 0) on the side picture's root (855.5, 100.004, 690), four reads
0.4 s apart at each yaw (his sway about 0.1 u): from the root, yaw 0 hips (-0.91, +10.63, -2.65) and spinehi (-0.27,
+12.69, -3.50); yaw 180 hips (+0.98, +10.63, +2.66) and spinehi (+0.33, +12.69, +3.52). The body leans forward of the
root and the offset turns with the yaw, to -z at 0 and +z at 180: the port's sense. The 'neither' result never depended
on the sense (the mirrored rows); an offset's sign does, and is now pinned.

**The first candidate WITHDRAWN.** This paragraph's first version (2026-11-14, `agent/q10-side` 1824d917c5) named a body
placed 1-2 u to world -z of +0x1c, not turned by the yaw, as what would split the two facings. Q19 contradicts it: the
offset turns with the yaw. **The port's Fire stand against Q19:** at key 0, yaw 0, hips (-1.06, 10.63, -2.16) and
spinehi (-0.42, 12.70, -2.97) from the root -- the same side, a rigid 0.54 u short along the facing: spinehi laid on the
original's (yaw 0 by (0.14, -0.54) in x and z, yaw 180 by (-0.09, +0.56)) leaves hips within 0.06 u. That is the 0.537 u
the c1 LOW rows found at yaw 90 (`q10Replay.test.ts`, the 'L' rows), now seen at three yaws as body-local. The "0.75 u"
of the first version is not a node origin: it is where the side line, B's root moved across it, first meets spinehi's
box; spinehi's origin stands 2.97 u forward in the port and 3.50 in the original. **So placed** (the port's stand moved
by those 0.54 u, the Q19 case), the side line meets no box at either yaw -- no damaging box and no `NO_PART` record; the
first box across it is spinehi (BODY), 1.25 u further toward his front, the same at both yaws. Nothing of the port's box
set stands where the original's round met BODY from his right side, nor where it met whatever took no damage from his
left (blood unknown in side-picture-3 and -4). Q19 also read him RAISED standing still with A 12 u off (+0xf74 = 1) and
+0x1160 = 0.1; crouched, as spawned, also raised, the hips within 0.25 u of the root.

**The next candidate (not a reading): the first contact** (the main controller's reading, 67, 2026-11-14). In the body's
own frame both lines pass the same point, travelling opposite ways; a line test is blind to the direction, a first
contact is not -- from his left the round may meet first a box that takes no damage (the red-mist reads' blood with no
damage near the forward hands, LATER 1025), from his right BODY first. For it the original's boxes must reach about 1.25
u behind where the port's spinehi box ends, at 13.1-13.9 u up on his root's vertical (a deeper torso box, the weapon's,
or an arm or hand box of the raised stance). It settles with the original's boxes read at that pose (each node's six
floats at +0x40, as F79 read spinehi's) and the round's first contact at each yaw.

**The caveats.** (a) The yaw's sense: pinned above. (b) The pose: the Fire rows write `seal_fp_stand` whole at full
weight (`writePose`), not the room's `HitPoser`, where `WeaponPose.fireLayer` blends the Fire version over the idle per
node at the eased raise weight (`weaponPose.ts` `sampleFire`) with the head look and the pitch twist; at a steady full
raise the two should agree, which this test does not check, and a partial blend is not covered. +0x1160 = 0.1 equals
`RAISE_TIMES.in` (`weaponRaise.ts`, the raise's 0.1 s ease-in); that the field is that time is unread.

### 3.6b The bone boxes (BONE-BOXES, 2026-11-10; reading, pending review)

The owner's ruling OT.R119 (2026-11-10: "players are used to the original game ... follow the source"); the main
controller's order the same day: a post-mega task on HIT-POSE's head (stacked on HIT-ALLOC d50c2601e) moving the room's
and the page's hit volumes to the original's oriented bone boxes and building research 398's rule with them, tests
first. Research 398 ("One bullet across several parts of one body"; on PR #778's branch `agent/fable-findings`,
9ac55e9c8, not in this tree when this was written) is the source; each line below that it gives was re-read at the
decompilation for this build. It retires `BODY_ONE_SURFACE_READING` (one surface a body, its nearest capsule) and
`SPINELO_RADIUS_PLACEHOLDER`, and builds research 398 s12.3 (the volume is the box) with the rule.

**The boxes** (reading: the code, and the disc's bboxes through the repository's reader). The actor's constructor
`FUN_00553ea0` calls `FUN_0058b960` (D:L419726), which gives every bone whose index is under the bone count less four
one collision polygon of the box class on that bone's node pointing at the node's own bounding box, its material
`PERSON` (`FUN_0058b960` D:L447559-447593; `FUN_0031aec0` D:L218167-218192, the box pointer the node's `+0x40` while
its `+0x5f` bit 6 is clear, which it still is at D:L419726), and then holds `spinehi`'s box's fourth float (its maximum
x) to 3.01 (D:L447580-447591; the word 0x4040a3d7). The index rule leaves out the weapon slots (28-32) and keeps the
root and every named bone (`FUN_0058cc30` D:L448354-448403, `FUN_0058cb30` D:L448317-448349; research 398 s1). In the
port (`viewer/src/net/hitVolumes.ts` `boneTable`): the mesh skeleton's 25 nodes from `skel_root` down (research 78
s3.1: `character.rdr`'s `body_items`), each its `nparams` bbox (`scene/src/skeleton.ts` `nparamsOf`, research 78 s3),
in the bone's frame, posed by the skeleton's world matrix and placed at the body's feet and yaw; `body`, the model's
sibling slot, is not a bone; the gear nodes are not in the mesh skeleton (`BONE_BOX_GEAR_READING`). On the fixture
disc's MP2 `seal_A_scuba` (`match/test/boneBoxes.test.ts` logs all 26): `spinehi`'s maximum x is 3.0108, held to
3.01; `skel_root`, `aimnodes` and `spinelo` carry all-zero bboxes (they move no vertex most), boxes nothing enters
(`entry`: the original's rectangle test would pass only a line through that one point, measure zero); the other 21
are the live boxes, the thirteen damage bones and the root's chain's others (feet, toes, hands, scapulas, shoulder
weights).

**`spinelo`'s band** (SPINELO-FALLBACK, 2026-11-11; **retired 2026-11-12** by SPINELO-EMPTY, the reason "The
shooting legs on the original" below: a round through the standing scuba SEAL's band takes the arm and no BODY on the
original, so `boneTable` keeps an all-zero box all zero again and the band box is gone -- this paragraph and the next
are the record of what stood in the code from v0.4.19; was a placeholder for an unmeasured outcome,
`SPINELO_BAND_PLACEHOLDER`; the main controller's ruling, 2026-11-11: it ships in v0.4.19 as that). What is proven and
what is not is "The scuba SEALs' belly band" below: the SEAL's live `spinelo` PERSON polygon keeps `node+0x40` with six
zero floats (shadow's live node read of the original, PCSX2 r0004, PINE, 2026-11-11 -- near, and on the shooter's
console for a remote SEAL at 59 u and 300 u), and the terrorist's (`al_gman01`) box is real and equals the disc's
decode; whether a rifle round through that standing band takes trunk health on the original is NOT measured (the
shooting legs so far had unreliable heights -- a written pitch reverted within 250 ms -- and settle nothing). Read as
the disc and the live node have it, the standing idle's trunk has a band -- the hips' box tops near y 11.9, `spinehi`'s
starts near 13.1 -- where a level round meets a forearm (an arm's damage, the round not remembered), a hand (nothing)
or nothing at all: the v0.4.19 hit-registration review's probe (a 0.1 grid of level lines on the fixture SEAL's idles
against v0.4.18's capsules) measured about 6% of v0.4.18's front BODY area and about 15% from the side and behind no
longer damaging the trunk; the crouch no gap, the prone a narrow side-on slit. The placeholder stands in for that
unmeasured outcome; it is not a reading that the original strikes the trunk there. `boneTable` gives an all-zero box of
a BODY bone with a next joint (on the SEAL `spinelo` alone, as the worker sends the parts' boxes) a band box in the
bone's own frame: along the largest axis of the next joint's bind translation from the joint to it, across the segment
grown by 2.0 each way (v0.4.18's spinelo capsule, joint to joint, its radius the retired `SPINELO_RADIUS_PLACEHOLDER`),
BODY, `spinelo`'s index -- so research 398's rule (nearest first, a strict tie, a BODY record remembers the round) takes
it unchanged, the body's cull bounds (`boxBounds`) widen to it, and every other box is the disc's
(`viewer/test/spineloBand.test.ts`: a line off the band makes the base's records to the bit, every idle and lean set;
the kept bounds hold the band's eight corners, computed apart from `boxBounds`). The rule is not "spinelo alone" by
construction: a page body whose parts arrive without boxes (viewer `play.ts` `bodySkeleton` fills six zeros) would give
`spinehi` (next joint `neck`) a band box too; today the worker sends the boxes, so that case does not arise, but nothing
guarantees it.

**The band's width** (retired with the band 2026-11-12, "The shooting legs on the original"; was: the main controller,
2f, 2026-11-11: the +-2.0 square cross-section is kept; the shape is his to weigh). The band stands between two of the
original's own boxes whose cross-sections are that size or larger --
`hips` x -2.003..2.001, `spinehi` x -0.695..3.010 and z about +-2.07, by shadow's live read -- so a +-2.0 band continues
the boxes around it, corners and all, where a narrower one would leave a waist the original's neighbours do not have.
Of the two errors open to a placeholder for an unmeasured outcome, a body hit up to 0.8 u outside v0.4.18's round
capsule at the corners (the square's corners about 2.83 from the axis against the capsule's 2.0) is the smaller one,
beside centre-mass rounds that do nothing. It does go beyond v0.4.18's area, in every stance: the review counted, on the
0.1 grid of level lines on the fixture SEAL's idles, the lines v0.4.18's capsules missed that now record BODY, from 0,
45, 90, 180 and 270 degrees -- stand 29/114/192/29/192, crouch 151/136/179/151/179, prone 43/188/284/59/284 -- so the
crouch and the prone change too, not only the standing band. It settles with the same-team / first-person shooting
legs on the original, which settle both the band and its width: a rifle round with recorded aim points, near and far, a
scuba SEAL the target and a terrorist the control. If the original leaves the band, the placeholder goes and
`spinelo`'s box is empty again.

**The box's test** (reading of research 398 s1, its E1 evidence: the box class's slot `+0x14`, r0001 0x2dcda0-0x2dd01c,
and the VU0 microprogram's entry 0x30; not in the decompilation, not re-read here at the machine code). The line in the
box's frame; the faces tried in the order +y, +z, +x, -z, -x, -y, each only when the line's start lies strictly outside
its plane (a bone node is one-sided: `FUN_00316e30` clears `+0x80` bit 1, D:L215828); the first face whose crossing
lies in its rectangle (edges included) within the reach is the record. So a start outside gives one record at the entry
face; a start inside none; no exit record (`hitVolumes.ts` `entry`, `rayBox`; `viewer/test/boneBox.test.ts`). The line
is put in the bone's frame by the bone's matrix inverted (its 3x3 by its adjugate), so a distance along it is the
world's.

**The body's cull** (reading). `FUN_00553ea0` gives the node above the skeleton's root one fixed box, min (-12, 0, -14),
max (12, 20, 14) -- the words 0xc1400000, 0, 0xc1600000, 0x41400000, 0x41a00000, 0x41600000 at D:L419737-419742 --
after `FUN_00314100` (D:L214104-214161, called D:L419728) has set `+0x5f` bit 6 on the root and every node under it
and D:L419730 has cleared it on that one node; `FUN_003124f0` (D:L213172-213244) refuses a line whose two ends lie
outside one face of a node's box and never refuses a node with bit 6 set (D:L213184), so a body is culled once, by
this box, and never bone by bone. What it is in the port's units and frame (`BODY_CULL_FRAME_READING` 'feet and yaw,
widened to the posed boxes'; the widening below):
y from 0 to 20 over the soles stands on the standing body's 19.6 (`stature.ts` `STANDING_HEIGHT`; the bind pose's
crown 19.431, research 78 s3.2) -- the world's units, the origin at the soles, y up; x across (24) and z along (28: a
prone body's length) -- the body frame the skeleton hangs in, placed at the feet and the yaw. The node's own matrix is
not read. The test is `FUN_003124f0`'s (both ends past one face), not an intersection: a line wide of the box but
across two of its planes passes the cull and meets no bone (`hitVolumes.ts` `bodyCulled`). It replaces the room's
`nearRay` (a 12-unit cylinder of the port's own) in the round's read, the order pick and the launched round's cast.

**The cull, widened** (the review's finding 1, 2026-11-10; reading, pending review). Measured
(`viewer/test/boneBoxCull.test.ts`, unit-test evidence on the fixture disc, seat box jobs bb-fold-probe3 and
bb-fold-red1): the room's own poser (`HitPoser`, stepped on the room's `BodyState` of a walker driven through the
traversal moves on synthetic hulls -- every climb height from 10.5 to 31.5, the hang held, pulled up and let go, the
ladder up and off its top, down from its top, the slide; 2848 poses with the idle and lean sets) puts boxes outside this
box: the hands over its top by up to 8.16 on the ladder, 7.57 pulling up a 27.5 ledge, 5.08 hanging from 31.5 and 10.14
letting go of it, and a toe, a foot or a thigh under the soles by up to 3.23 (a 10.5 climb's toe; the crouch's thigh
0.95, the crouched right lean's 1.54, the prone's 1.39); across and along, every pose inside (x -6.78 to 11.08, z
-10.68 to 12.11). At 1cf34048a every one of 7694 level lines through a box centred outside the box was refused, and a
level shot through a hanging body's raised hand met nothing. The port's feet are the mover's and its root over them
the traversal's (`clipPath.ts` `ClipPath.at`, `traversal.ts` `ladderRoot`, `hangRootY`); the original's box is on its
own node, whose matrix is not read, and the original never refuses a bone by its own box (`FUN_00314100`). So the frame
is in doubt where the pose leaves the box, and the port keeps every bone the line enters: the cull refuses a line only
when it lies past one face of this box and past one face of the posed boxes' own bounds (`hitVolumes.ts` `boxBounds`,
body frame, every non-empty box, grown by 0.001; `bodyCulled`'s `posed`, `rayRecords`) -- for a pose inside the box,
the box alone, as read. The bounds are kept where the matrices are made: each idle and lean set once
(`skeletonVolumes`), each poser ring slot at its `keep` (`keepBounds`, no allocation); a set kept nowhere has them made
into a scratch only for a line the box refuses. Settles with the node's matrix read off a live actor climbing a ladder
and hanging, or a capture of a shot through a hanging body's raised hands.

**The walk** (reading, research 398 s0-s5, s13). The room (`match/src/room.ts` `rewoundBodies`) gives every record of
every body -- the damage bones' and the others' (`NO_PART`) alike -- and returns them nearest first, a record at
exactly the distance of the one before it dropped (`match/src/bodyWalk.ts` `walkOrder`: `FUN_003c9b70`
D:L319966-320014, the strict test D:L319990, the shooter's own skipped D:L319997-320008;
`BODY_RECORD_TIE_READING`). Each record is a PERSON surface the round's walk (`viewer/src/round.ts` `roundPath`)
cuts the range at, `min(range, (range + range x piercing x 0.1) x 0.97)` (`FUN_003c8920` D:L319506-319517; the
0.97 is the table's PERSON, `BODY_PENETRATION`), and goes on past. The damage (`bodyWalk.ts` `bodyApplications`): the
handler runs for every record (D:L319417-319418); `FUN_005ab850` returns at once when the victim remembers this round
(`+0x1048`, D:L464597); `FUN_005abbc0`'s branch damages the bone's part and remembers the round after the head pair
(D:L464741-464743) or the trunk three (D:L464755-464757), never after a limb (D:L464740-464766); a bone with no branch
damages and remembers nothing. The shotgun's 'Q' branch (D:L464703-464737) applies on a body's first record whatever
the bone and remembers -- one application a body a ray, the port's volley set and `shotgunGuard` as they were. The
damage number of each application stays the port's own (`bulletDamage` / `quantiseHit` at the struck distance; research
398 s12.5 is a question, not built). What is not built: the bounce hand-off of a firearm whose `+0x68` is above 0
(`FUN_003d2030` D:L324588-324593; D:L319439-319471 hands the record to `FUN_003c8f50`; `BULLET_BOUNCE_HANDOFF_READING`
'never'); a tie between a body record and a world polygon (`BODY_RECORD_TIE_READING`).

**The launched round** (research 398 s13.1). A round that goes off leaves the walk at its first record
(D:L319477-319485: its range 0, the result 4): `bodyCast` gives each body its nearest box, any bone's, and the flight
takes the nearest of all -- one body hit, as before. Its direct hit on a bone with no damage part gives nothing
(`IMPACT_NO_PART_READING` 'nothing': `FUN_005ab850` sends an exploding round to `FUN_005ac070`, D:L464600-464620,
not read).

**The placeholder.** Without a skeleton the hand-laid capsules stay (HIT_VOLUMES_PLACEHOLDER): a stand-in with no
bones gives one record a body, its nearest capsule -- so a skeleton-less room meets a body as it did.

**The consumers moved together.** The room: `rewoundBodies` (the round's read and NCW-1's twin probe), `liveVolumes`
(the order pick, `bodyCast`), the hostages' rays (their own skeleton's boxes, `hostageVolumes`), `pastBoxes` and the
poser (`HitPoser.keep` copies every boxed bone's float32 matrix into the ring; `boxesAt` answers the slot's boxes,
views made once over the ring -- no allocation a read; HIT-ALLOC's per-tick cut untouched). The page (prediction only;
the room decides): `Play.drawnBody` (the drawn copy's boxes), `RemotePlayers.aimBody` / `aimDistance` / `aimBodies`
(the nearest box, any bone's) and `aimRecords` (every record, the page's own walk of its round past the bodies through
`matchFirearm.ts` `bodyDistances`, as the room cuts its range at each). The bots: `botAim.ts` `torsoPoint` keeps the
point it aimed at (the mean of the BODY bones' middles as the capsules were fitted, `StanceVolumes.torso`; a browser
adaptation, no original); `bots/shot.ts`' ally check keeps the placeholder's widened capsules (an AI decision).

**The cost** (unit-test evidence, seat box job bb-green1 at 4f46b7bd6, one run): `hitPoseAnimated.test.ts`'s 16 posers,
`stepBody` and `keep` (now every boxed bone's matrix, 25 a pose) 0.242 ms and 125.5 kB of heap rise a tick -- HIT-ALLOC's
0.228 ms and 125.5 kB (job halloc-verify): the keep's wider copy, no new allocation; a body's boxes are read from the
ring as views (`boxesAt`), so the round's read allocates only its records.

**The review's fold** (2026-11-10). Beside the cull's widening above: (2) the combat report (INT.R5, a playtest
instrument with no original; nothing the round does changes) writes, for a body the round met whose every record was a
bone that takes nothing (a hand, a foot, a scapula alone), one `miss` on that body, reason 'no damage', at its first
record -- before, no part routine ran and the round was not a miss, so the log had no entry (`room.ts` `fire`;
`boneBoxes.test.ts`, "a hand only"). (3) The room's idle-set path (`rewoundBodies` without a live pose: a knocked or
prone body's tilted set, a hostage) reads through `hitVolumes.ts` `bodyRecords`: the cull first -- for a tilted set
against the set's kept bounds turned about the pivot, their eight corners' bounds -- and only past it each bone's
tilted matrix, built into one owned scratch (`tiltInto`, `rotateByQuat`'s operations in its order: the same doubles),
where `bodyVolumes` built 25 new matrices a ray, culled or not. `boneBoxCull.test.ts` pins the records equal to
`bodyVolumes`' over 3 postures x 3 peeks x 217 rays and no `Float64Array` made on the lazy path, culled or not.

**The two-round recording** (`test-fixtures/replay/mp2-classic-two-rounds.s2r`, `e2e/roomRecordings.ts`
`twoRoundsRecording`) shoots a still victim at its feet plus 12: each shot's first record is now the first box on its
line (a hand's or a forearm's before the chest), so the six `shot` events' `to` moved nearer the shooter (the first,
tick 624, by about 1.5 u) -- the record count (2836), the events' count by kind and their ticks unchanged. Re-recorded
at BONE-BOXES' head (seat box jobs bb-rerec2, bb-rerec3) and its protocol-13 copy remade the same way HIT-POSE's fold
remade it (the way checked first: it gives the replaced files' copy from their protocol-14 file); `MANIFEST.json`.

**What changes in play.** A round through a limb into the trunk damages both (research 398 s7 A: RARM 30 -> 10, then
BODY 50 -> 30 and every limb capped at 18); through the trunk into an arm, the trunk only (B); along one arm, that arm
twice (C: 30 -> 10 -> 0, its armour 25 -> 20 -> 16); through the head into the trunk, the head only (D); through both
thighs, both legs (E); a hand, a foot or a scapula alone is a record that damages nothing but cuts the range; a muzzle
inside a limb's box makes no record of that limb. Above a piercing of 0.31 the range cuts change nothing.

Tests (unit-test evidence on the fixture disc's MP2, `MOTION_P.ZAR`, `READERC.ZAR`; no capture, no rendered run):
`match/test/boneBoxes.test.ts` (research 398 s7's A-E with its worked numbers, D = 40 and P = 2; point blank; a hand
alone; a no-damage bone before the trunk -- each ray found on the posed boxes by the test's own transcription,
`helpers/boneRays.ts`, and judged by the room's own read and damage), `match/test/bodyWalk.test.ts` (the order, the
strict tie, the memory rule, pure), `viewer/test/boneBox.test.ts` (the box's test, the cull, the box list, pure);
`hitVolumes.test.ts`, `remoteAim.test.ts`, `hitPoseAnimated.test.ts`, `simMap.test.ts`, central `room.test.ts` and
`helpers/boundsProbe.ts` moved from the capsules to the boxes, each saying so. RED at f36331926 (seat box job bb-red1:
15 failed, 2 passed of 17 -- the point-blank case and the box list passed there, the old capsule also leaving the
muzzle's own limb unmet); GREEN at this section's head (the jobs named in the pull request).

**The scuba SEALs' belly band (2026-11-11; the box PROVEN, the shot's outcome reading).** `spinelo` is a BODY bone (`FUN_005abbc0` D:L464740-464766), and its box is its node's nparams bbox (`FUN_0058b960` D:L447559-447593 makes each bone's PERSON polygon through `FUN_0031aec0` (D:L218167-218192), which takes the node's own `+0x40` while `+0x5f` bit 6 (use-parent) is clear, else the parent's through `FUN_00262550` (D:L218184-218187); the loaders copy that bit from the disc (D:L212629, D:L216097) and `FUN_00314100` sets it on every bone only after, D:L419726 then D:L419728 -- so the box is the node's own wherever the disc leaves the bit clear, which the decode shows for every `spinelo` on MP2 and MP6 (flags bit 30 clear; the other maps' bits not printed); the loaders copy nparams verbatim, `FUN_00311520` D:L212622-212629, `FUN_00311880` D:L212689-212700, `FUN_00317060` D:L215970-215983; no recompute runs on the person's path). Where that box is all zero, the standing body has no trunk box between `hips`' top (about y 11.9) and `spinehi`'s bottom (about 13.1): a level round there meets an arm, or a no-damage record, and no BODY. **Proven by shadow's live node read of the original** (PCSX2, r0004, PINE, 2026-11-11; the gate-runner `shadow/out/2026-11-11/` evidence): the SEAL (`seal_A_scuba`) body's spinelo PERSON polygon keeps `node+0x40` with six zero floats -- its own body near, and the same node and polygon on the shooter's console for a remote SEAL at 59 u and at 300 u (no LOD swap for the hit test, though `seal_A_scuba_1`/`_2` carry real spinelo boxes); the terrorist (`al_gman01`) body's is a real box, `[-0.912, 0.000, -2.153, 2.122, 2.422, 2.157]`, equal to the port's decode of its nparams (so the live box is the disc's, on both sides). The room and the page test each body on its own model's boxes (`room.ts` `volumesOf`, `hitBodyOf`; viewer `teamBody.ts`), pinned by `match/test/perModelBoxes.test.ts` (al_gman01's box against the live read; seal_A_scuba's zero; RED when `volumesOf` hands every body the SEAL's). **Which models (the port's decode, reading; jobs belly-2 and belly-3 at agent/v0419 558e6d47f, every multiplayer map on the disc, 22 maps, the room's own stand-idle volumes, level rays through the axis at the bots' torso height, front, side and behind):** no BODY at that height ONLY on the scuba SEALs -- MP2's `seal_A_scuba`, `seal_E_scuba`, `seal_D_scuba` (spinelo box zero) and `seal_C_scuba` (a thin one), and MP81's `seal_A_scuba` and `seal_E_scuba`; every other SEAL (arctic, jungle, desert, woodland, tiger-jungle, `SAS_01`, `Spetsnaz`, `rus_specialist`, `seal_Marcela`) and every terrorist model (the `al_`, `alg_`, `afg_`, `alban_`, `braz_`, `con_`, `rus_`, `thai_` sets) is struck in the BODY there. **Not measured** (on 2026-11-11; measured 2026-11-12, "The shooting legs on the original" below): whether a round through the band takes trunk health on the original (the same-team shooting leg, a scuba SEAL the target and a terrorist the control), and whether the original's box test can strike a zero-extent box at all (the test itself is not in the decompilation). Until those legs are run, this head's `SPINELO_BAND_PLACEHOLDER` ("`spinelo`'s band" above) covers the band with a BODY box: a placeholder for the unmeasured outcome, not a reading that the original strikes the trunk there; the band itself, as the disc and the live node have it, has no trunk box.
(The legs ran 2026-11-12 and the placeholder is retired: "The shooting legs on the original" and "The port's replay"
below.)

**The shooting legs on the original (2026-11-12; the outcome measured, the port's replay owed).** The shadow seat's
BELLY runs, relayed by seats 65 and cc: r0004, two PCSX2 consoles on our local Horizon, MP2, the shooter and the target
at a known spot (the shooter at (838.02, 100, 613.36), the target 38.7-41.2 u along +x, standing at its idle, lateral
within 0.18 of the axis), set-up writes only with read-backs -- positions, yaws, the zoom -- never a health or armour
write, one round on a fresh round. `hB` is the crosshair's hit point (`A+0x3c0`) less the target's root y, the hit
point's height on the target; the round is fired zoomed (first person), the shooter's eye read from the r0004 camera
struct (`*(0x004429b0)+0x2c`, its target `+0x38`). Records on the Shadow PC (`D:/s2u/evidence/limb-trunk/capture/`:
`limb-2026-11-12T075948439Z` .. `T082618235Z.csv`, `T103513374Z.csv`, `T122319997Z.csv`, `writes.log` with its
read-backs, `view-*.png` from the shooter's view), not yet uploaded (the session's login expired at 08:27Z). Parts
struck, from the moved healths and armours (each struck part -14.5 / -4.4 from the terrorist's rifle, -18.5 / -4.4 from
the SEAL's; the rest of a body hit is the limbs' cap); "line logged" rows carry the eye, the camera's target and the hit
point:

| target | facing | hB | parts struck | n | line logged |
|---|---|---|---|---|---|
| scuba SEAL (MP2's) | front | 11.94, 12.02, 12.06, 12.15, 12.15, 12.31, 12.37 | **LARM only, no BODY** | 7 | 4 of 7 (12.02, 12.06, 12.31, 12.37) |
| scuba SEAL | front | 12.65, 12.73, 12.73, 12.88 | LARM, BODY | 4 | no |
| scuba SEAL, C0a (unplaced: its spawn position, its yaw written only) | front | 12.63 | LARM, BODY | 1 | yes |
| scuba SEAL | right flank to the shooter | 12.11 | **RARM only, no BODY** | 1 | yes |
| scuba SEAL | right flank to the shooter | 12.84, 12.88 | RARM, BODY | 2 | no |
| scuba SEAL | left flank to the shooter | 13.10 | BODY | 1 | no |
| scuba SEAL | front | 13.94; 10.92 | BODY; BODY (the hips) | 1 + 1 | no |
| scuba SEAL, F1 (unplaced) | front | not read (12.4-12.5 on the pitch line, which runs 0.4-0.8 above `hB`) | BODY, no arm | 1 | no |
| terrorist (the control) | front | 12.06, 12.12, 12.28 | LARM, BODY | 3 | yes |
| terrorist | front | 12.29, 12.37, 12.41 | LARM, BODY | 3 | no |

**What it shows.** At the same heights from the front -- 11.94-12.37 on the scuba SEAL, 12.06-12.28 on the terrorist --
the round met the left arm on both, and only the terrorist's trunk behind it: a limb record does not remember the round
(research 398), so on the scuba SEAL that line went through the trunk where no trunk box stands, and on the terrorist it
met one. The control discriminates (same placement, the same shooter's eye, (840.519, 109.904, 613.28) on both, the same
arm in the line), so the gap is the scuba SEAL's own and not the rig's; from the side the near arm alone takes the round
at 12.11 too. That is the band "as the disc and the live node have it" above -- `spinelo`'s box empty -- and not
`SPINELO_BAND_PLACEHOLDER`'s, which strikes BODY across the whole band; no round anywhere struck nothing. From the front
the gap's top edge lies between `hB` 12.37 and 12.63 (C0a, the pad-placed round of research 398 s8.1 -- B never placed,
its line logged -- struck LARM and BODY at 12.63; before it, 12.65), below the axis figure's 13.1, and from the side
BODY is struck at 12.84-12.88 on the right flank and 13.10 on the left (`spinehi`'s box sits in its tilted bone's frame,
so its lower edge lies below its 13.1 at the axis -- the port's replay is to show it); 12.4-12.6 is not shot. F1, the
first run's round before the void fix, is the one row that does not fit: BODY with no arm. Its height was the pitch
line's, not `hB`, and its line was not logged, so it is unplaced -- at an `hB` of 11.9 or below it would be the hips'
box, which these rows do not contradict -- and it is not counted. Measured on the original (set-up capture): which parts
each round struck, at these hit points. **Not yet** (when this was written; done 2026-11-12, "The port's replay" below):
the port's replay of the logged lines with `spinelo`'s box empty, row for row (each line from the eye through the
camera's target; e.g. TC1 (840.519, 109.904, 613.281) -> hit (872.127, 112.056, 612.275), a line rising about 2.2 over
31.6 u). The terrorist's model is not read (its screenshot shows black cap, goggles, a black jacket with red trim, grey
urban camouflage); every terrorist model's `spinelo` box is real (the decode above), so the control stands whichever it
is.

**The verdict** (seat f7, the hit-registration lane, under the delegation; the main controller accepted it 2026-11-12):
the original leaves the band, so `SPINELO_BAND_PLACEHOLDER` goes and `spinelo`'s box is empty again, as "`spinelo`'s
band" above provides -- with `agent/scuba-band`'s bot aim (21fca6b9f8) -- for v0.4.21 (task SPINELO-EMPTY), once the
port replays the logged lines and matches every row above, and after the owner's read of H446. Until that lands the
placeholder stands in the code and the ledger, now a placeholder the original is measured against. Built 2026-11-12 on
`agent/spinelo-empty` (SPINELO-EMPTY, seat f7; reading, pending review): `SPINELO_BAND_PLACEHOLDER` and its band box are
gone from `boneTable` (viewer `net/hitVolumes.ts`), an all-zero box stays empty (`entry`), the body's cull bounds are
the disc boxes' own (viewer `test/spineloBand.test.ts`), and the replay below matches every logged front line at every
phase and OS12, the logged flank line, at most phases; where it does not, and every unlogged row it does not match at
every phase, is "The port's replay".

**The port's replay** (2026-11-12, SPINELO-EMPTY; unit-test evidence on fixture data compared with the capture's rows,
match `test/bellyBandReplay.test.ts`, seat box job spe-2 at 545638ab80). Each row's line is built in the target's body
frame: the direction normalize(target - eye) of its logged line (the rows without one take O119a's from the front and
the left, OS12's from the right), through the point where it first meets the target's boxes at the row's `hB` and its
lateral offset `lat` across the line (the logged one, both signs, its sign not logged; 0 where not logged), solved on
the port's own boxes, started 60 u in front; the target at its standing idle sampled at 24 phases across the clip (the
original's phase at the shot is not logged), on the room's own hit body (`Room.hitBodyOf`), `posedBoxes`,
`rayRecords` and the room's walk (`bodyWalk.ts` `walkOrder`, `bodyApplications`: research 398's rule), consecutive
repeats of one part taken as one. The three zero-box scuba SEALs (`seal_A_scuba`, `seal_E_scuba`, `seal_D_scuba`) give
the same results:

| row (facing, `hB`) | the original | the port: phases that match (of 24), by `lat` sign | the port where it differs |
|---|---|---|---|
| O119b, O119a, O1235, O1225 (front, 12.02-12.37, logged) | LARM only | all 24, both signs | -- |
| OS12 (right flank, 12.11, logged) | RARM only | + 11-22; - 0-2, 8-23 | RARM then the far LARM (lbicep): + 0-10, 23; - 3-7 |
| F12.65 (front, not logged) | LARM, BODY | none | LARM only |
| F12.73 (front, not logged) | LARM, BODY | 0-1, 9-23 | LARM only at 2-8 |
| F12.88 (front, not logged) | LARM, BODY | all 24 | -- |
| R12.84 (right flank, not logged) | RARM, BODY | 0-2, 22-23 | RARM then LARM at 3-11; RARM only at 12-21 |
| R12.88 (right flank, not logged) | RARM, BODY | 0-11, 17-23 | RARM only at 12-16 |
| L13.10 (left flank, not logged) | BODY | 0-1, 9-23 | LARM (lbicep) then BODY at 2-8 |
| F13.94 (front, not logged) | BODY | all 24 (`spinehi`) | -- |
| F10.92 (front, not logged) | BODY (the hips) | all 24 (`hips`) | -- |

The control: `al_gman01` matches TC1, TC2 and TC3 (LARM then BODY) at all 24 phases for both signs, and so do
`al_gman02` and `al_leader`; `al_captain` (its `spinelo` box a thin sliver, [-0.613, 2.445, 0.275, -0.610, 2.515,
0.989]) gives BODY (`spinehi`) with no arm at nearly every phase (TC2 with `lat` negative at phases 14-15 only), so the
port matches the control on three of MP2's four terrorist models and not on `al_captain`. `seal_C_scuba` (a thin
`spinelo` box, reported, not asserted) matches the four front lines only for `lat` negative, and gives nothing at most
phases for `lat` positive. So every logged front line is matched at every phase (OS12, the logged flank line, at most
phases, for either sign: its five phases 3-7 match neither), and the port with `spinelo` empty leaves the band as the
original does. What still disagrees, recorded and not tuned (pinned in the test's `KNOWN_DISAGREEMENTS`): from the front
the port's trunk edge on that line lies between 12.65 and 12.88, phase-dependent, above the original's (between 12.37
and 12.63: C0a struck BODY at 12.63, F12.65 at 12.65) -- though on C0a's own logged line the port strikes `lforearm`
then `spinehi`, LARM then BODY, at every phase (research 398 s8.1, match `test/limbTrunkShot2Replay.test.ts`), so its
higher edge shows on the unlogged lines; from the right flank the port's line at 12.84-12.88 misses `spinehi` at some
phases and at others crosses the empty band to the far arm. Those rows' lines were not logged (their direction and `lat`
are the neighbours'), so they are the weaker comparisons; a logged line at 12.4-12.9 from the front and the side, with
the idle's phase read beside it, settles them.

### 3.6c The Fire version per node, at its node's phase (FIRE-LAYER FL-0 and FL-0b, 2026-11-14; reading, pending review)

Written 2026-11-14T02:48Z on `agent/fire-layer-0` (base `agent/fire-layer` f092749317). Seat 8a's findings 16 (the
raised diagonal's hips) and 18 (the raised turn in place's jitter); the original's rows are AH-4's (b0's box run of the
move harness at 67da2ffeb, `agent-mail/evidence/diag-slide/ah4-67da2ffeb/keep/out/q16/`).

**Read (r0001).** `FUN_0057a330`, for a play flagged 0x40 (D:L438775-438868), chains on each node first its hand
variant at weight 1.0 (`FUN_0058c9e0` with the hand byte, D:L438802-438826) and then, when the eased raise
(`FUN_00286b80(actor+0x458)`, D:L438828) is over 0 and the launcher set is not on (D:L438829), its type's Fire version
(`FUN_0058c820` -> `FUN_0058c970`, D:L438833-438835) at that weight. `FUN_0028bdd0` (D:L133955-133964) does no
arithmetic: it hangs the sub-node on the node's `+0x10`, sets its weight `+0x8` and copies the node's `+0x18` and
`+0x24`. The blend is `FUN_00577ea0` (D:L437436-437455): each node sampled (`FUN_005777d0`), then each sub-node on its
chain sampled and folded into it by `FUN_00576bb0(weight)`, and only then the nodes merged (`FUN_00577000`). The fold,
part by part (D:L436709-436783): only the parts the sub-node carries; at 0.999 or more the sub-node's turn and place,
over 0.001 the engine's slerp of the turn and a lerp of the place, at 0.001 or less the node's own. The place is folded
only where either slot's `+0x0e` is 0 (D:L436732-436733); that the set is the parts the port's `clipTranslation` takes
from the clip (`SAMPLED_TRANSLATIONS` and the props) is the port's existing reading of `FUN_005777d0`, not re-read in
this range. A part the node lacks (corrected 2026-11-14 at FL-0's review, F1; the first writing said it takes the
sub-node's turn at any weight, from D:L436756-436763): the fold's first loop writes the node slot's bone index from the
sub-node's for every part the sub-node carries, inside its condition and before the `+0x0e` test (D:L436732), so the
second loop's "node lacks it" copy (D:L436756-436763) never runs. Such a part follows the ordinary rule from whatever
its slot held before (`FUN_005777d0` marks it `+0x0c` -1 and `+0x0e` 1 and writes no turn): copied at 0.999 or more,
slerped from that leftover between, the leftover kept at 0.001 or less; it counts as present in the merge either way.
The clock: `FUN_0028c380` (D:L134196-134219) gives each node the play's phase plus its offset and every sub-node on its
chain the same phase (D:L134213-134216); `FUN_0028d670` (D:L134881-134903) samples each at that phase times its own key
count; the actor update calls it on every branch (D:L438875, D:L438891, D:L438909). The play's rate (`FUN_0028c4f0`
D:L134242-134254) and its root travel (`FUN_0028c250` D:L134164-134176) walk the top nodes only: a sub-node moves
neither.

**What the port did.** `weaponPose.ts` `sampleFire` merged the nodes' Fire versions among themselves and laid them as
one layer over the merged body at the raise weight times their nodes' share, after the merge -- which halves the lateral
clip's share with the rifle raised (AH-4 `st-full45`, hips minus the actor's yaw: the original -54.7 (-59.2..-50.8),
the port -31.0; `st-half45` -45.7 against -28.8); and it ran a still Fire clip (`seal_fp_stand`, `seal_fp_step`,
`seal_fp_crouch_step`: `max_velocity` under 0 in motion.rdr) on its own clock at its own `playback` -- `seal_fp_step` at
its full rate under a turn crawling at about 0.08 cycles a second (AH-4 `stand-turnL`, table (iii) medians: hips 31.5
degrees a second against the original's 6.3, the feet 104 / 89 against 6.6 / 3.7; `crouch-turnL` hips 132 against 7.7).

**What is built.** `PoseLayer.nodes` (`animator.ts`): a layer's sub-node per weighted play node, which the animator
folds into its node (`foldSub`, `FUN_00576bb0`'s rules above) before the merge (`addNode`); `WeaponPose.fireLayer` lays
its Fire versions that way and nothing over the merged body, each at its node's phase (`PHASE_SHARED`, now every Fire
version's); the Fire clock is gone -- nothing in the original clocks the Fire version separately. A node with no Fire
version (the strafes, the 90-degree runs) keeps its whole share. Still and raised the body stands in `seal_fp_stand`
(hips -60.14), now at `seal_stand`'s phase rather than a clock of its own. The room's `HitPoser` takes it through the
shared `WeaponPose.fireLayer` (FL-1). The hand variant's place in the chain is the pistol's (`pistolOf`, laid before
the Fire fold, as the chain orders them). Not reproduced: a part the sub-node carries and its node lacks -- the port takes
the sub-node's part whole, not the slot's leftover (`FIRE_SUB_MISSING_BONE_READING`, `'whole'`, §6). Measured on the
disc (b0's box run of `fireSubNode.disc.test.ts`, fl0 at 5b99c2d3ce; corrected 2026-11-14 -- the first writing expected
no such part): every one of the 46 `FIRE_VERSIONS` and `PISTOL_FIRE_VERSIONS` pairs is in MOTION_P.ZAR, and 39 of them
have Fire clips with parts their node clips lack -- only two names, `pistol` and `do_not_use` (the held item's `weapon`
read as `rifle`). What it changes: `do_not_use` (a prop track, research 77 §4) is no node of the play skeleton (the
body's 26 parts and the two held items, `heldItem.ts` `heldSkeleton`), so neither the fold nor the pose meets it.
`pistol` is the sidearm's held node: with the rifle in hand (`seal_fp_step` is the one rifle Fire clip carrying it) the
node is posed by its mount (holster or spawn), not its track, and is no hit box (`BONE_BOX_GEAR_READING`); with the
pistol drawn the node's clip is first the pistol's version (`PISTOL_ANIMS`, laid as the chain's hand variant at 1.0 is,
D:L438802-438826), which carries `pistol` (the test holds it), so the fold is the ordinary one -- except under a base clip
`PISTOL_ANIMS` gives no pistol version (the alert idles, `seal_walk`, `seal_walk_alert02`, `seal_jog`,
`seal_alert_step`, `seal_crouch_alert01`/`02`, `seal_crouchwalk_bw`), where the Fire version's `pistol` is taken whole.
At a weight of 0.999 or more the original copies it too, so the two differ only on that node, only while the raise
eases. (Whether the original's hand variant, picked by anim type through `FUN_0058c9e0`, covers those base clips --
which would make `PISTOL_ANIMS`'s gap the port's own, outside FL-0 -- is not read here.)

**Tests.** `viewer/test/fireSubNode.disc.test.ts` (fixtures, else `SOCOM_DISC`): FL-0's hips at 45 degrees raised,
full and half stick, against AH-4's original (`st-full45` -54.7, its range's swing 8.4; `st-half45` -45.7); the Fire
clips' parts beyond their node clips' only `pistol` and `do_not_use` (the reading above); the lowered run's -49.8, the
raised still -60.14 and a lowered crouch walk equal to the bare animator as guards; FL-0b's raised turns in place under 2
x the original's + 5 degrees a second (the nodes' turns read in the actor's frame, not the world's). The move harness's
two gaps (`moveParity.disc.test.ts`, findings 16 and 18) are plain tests since; finding 18's asserts the hips on every
raised turn and the feet on the crouched ones, the standing turns' feet printed and owed to AH-5.2 (b0's box run at
5b99c2d3ce: stand-turnL rfoot 16.2 over its 12.4 bound, stand-tapZ lfoot 19.6 over 17.1, stand-turnR within; the
port's turn clip at about half the original's phase rate, table (vi), inferred the cause). b0's box run at 5b99c2d3ce
(unit-test and dev-disc evidence, no capture of the port): full45 -54.61 (swing 8.70), half45 -44.20, raised still
-60.14; the raised turns' hips 5.2 standing (original 6.3) and 5.6 crouched (7.7), the crouched feet 4.9 / 4.3.

### 3.6d The rewound body is the drawn one (LATER 891, 2026-11-18; the port's own netcode, no original)

This part isn't published.

## 4. The bodies (PF-21)

Ruling PF.R45. Seven small facts research 179 C1-E and 180 §1 read; each built on the page and in the room, the room
by the same headless code (`net/deaths.ts`, `equipment.ts`, the shared `Walker`).

### 4.1 The crawl deaths (`DEATH_NAME_PLACEHOLDER`, retired)

`damanim.rdr`'s BODY_DEATH_ANIMATIONS STAND list names "Die", "Death02", "Crawl death01" and "Crawl death02", which
no clip carries by name; `animset.rdr`'s `GLOBAL` set (the Seal anim set includes it) maps them to
`death_stand_chest01`, `death_stand_chest02`, **`death_stand_groin02`** and **`death_stand_groin01`** (research 179
§11.2, disc data). The port's list read the last two in the clips' order, so the 7th and 8th entries were swapped:
`deaths.ts` `BODY.stand` now ends `groin02, groin01`. The uniform draw's spread is unchanged; a seeded draw (the room's)
now plays the clip the original's index would. Pinned against the fixture: `remoteDeath.test.ts`, "damanim's STAND BODY
list: ...", which resolves each name through `GLOBAL` and reads the room's draw at each eighth. Not changed here: the
disc's CROUCH list has three entries (`back01`, `chest01`, `chest02`), the port's two -- outside PF-21's row, said.

### 4.2 The launcher's raise (`LAUNCHER_RAISE_READING`, resolved)

`FUN_005a6d30` (D:L462097-462133) takes the launcher anim set (`DAT_0044d408`) and pushes "Rifle -> Launcher"
(`seal_rifle2launcher`, 35 keys) from the rifle or "Pistol -> Launcher" (`seal_pistol2launcher`, 24 keys) from the
pistol; `FUN_005a6b70` (D:L462045-462092) lowers with the same clip reversed. `motion.rdr`: playback 1.5, `NoFire`,
`NoInterrupt`. By the one-shot's law (`oneShotSeconds`, `FUN_0028c4f0`): **1.5 x (34/35)^2 = 1.4155 s** and **1.5 x
(23/24)^2 = 1.3776 s** (research 179 §11.15). Built: `equipment.ts` `LAUNCHER_RAISE_CLIPS`, `launcherRaiseSeconds(from)`,
`launcherLowerSeconds(from)` and `launcherRaiseFrom(table, clips, from)` (the disc's), pinned to `motion.rdr` and
`MOTION_P.ZAR` by `equipment.test.ts`; the room's `raiseLauncher` takes the firearm in hand (`p.sim.weapon`) and
`lowerLauncher` the firearm named (`p.records[0]` the rifle); the page's `RocketLauncher.selectSlot(slot, from)` (the
rifle by default). The rocket is held for the whole clip (its `NoFire` bare; the one step 179 names). The old name stays
as the rifle's length, an alias, because the held `main.ts` reads it (`firearmReadyAt` after a lower, `main.ts:607`) --
wiring owed (§4.8).

### 4.3 A corpse lands `Land forward`

`FUN_005af590` D:L466658-466660 forces the landing class to 3 when the body's alive bit (`+0xe1` bit 4: set by the node
constructor `FUN_0029ee10` D:L145030, cleared by the death `FUN_00547af0` D:L413024) is clear, and class 3 over the hard
rate `DAT_0044c260` (115) pushes `Land forward` (D:L495332) -- so a corpse never draws the heavy coin and never lands
`Hit` (research 180 §1.8). The port's `Walker.land` gave a corpse `Hit` (a fixed draw both ends could hold, review 3
A2); it now gives it `landDeath` over the hard rate whatever the speed's class, on both ends (the page's locked walk and
the room's `Room.corpse` tick the same `Walker`), and holds it at its last key (`Walker.dead`). The `landing.cls` record
stays the speed's class (the page's "falls to their death" line reads class 3 of the living). Under the hard rate the
corpse lands as the living do. `LANDING_HIT_DRAW_READING` re-documented: the coin is newlib `rand()` per console, the
original shares none, the command's seq is the port's adaptation, the living's alone. `DEATH_LANDING_GETUP_PLACEHOLDER`
is kept by name, re-documented as the page's own (the free walk's get-up; the original always dies in that landing).

### 4.4 The prone root (`PRONE_ROOT_READING`, retired)

`seal_prone`'s `skel_root` y is **2.1680 = 555/256** at every key (`seal_fp_prone`, `seal_p_prone`,
`seal_headlooks_prone` the same), the convention checked on the standing and crouched idles against the console dump;
`FUN_0029a950`'s ramp floor 2.169155 sits 0.001 over it (research 180 §1.2). `mover.ts` `PRONE_ROOT` (was 1.8). With no
posed root -- the page before the pack and the room's shot cone (`rootY(posture)`) -- the prone camera's target is now
2.168 + 5.5 = 7.668 (the ramp's least: the root is under its floor), the value the posed root already gave
(`movement.stance.prone-root`, drift -> reading). Both ends move together: `headPoint` and the page's camera read the
same `rootY`.

**The camera fallback's rate (`ROOT_RATE_READING`).** Research 180 §1.10 proposes `seal_stand2crouch`'s 0.900 s (27 keys
at 30 a second): 6.64 a second. That leaves out the clip's `motion.rdr` playback (0.65); the port plays the clip in
0.65 x (26/27)^2 = 0.603 s (`ACTION_SECONDS.standToCrouch`, pinned to the disc). The fallback takes the port's own
length: (11.484 - 5.504) / 0.603 = **9.92 a second** (was the estimate's 29.9). A fallback with no original
counterpart, kept a reading; the dispatch's 6.64 not taken. **Recorded as PF.R45's note (the controller, 2026-10-06,
on PF-21's review, the reviewer agreeing): the camera's fallback root rate is 9.92 a second**, not research 180
§1.10's 6.64.

### 4.5 The prone volumes and the body box (`PRONE_HEIGHT_READING`, resolved)

The original has no prone height (research 180 §1.4): its prone body is the size class `FUN_0058a720(actor, 1)` = 2
with `bVar5`, radius 8.0 and height **6.0** (`FUN_0054aa30` D:L415119-415122), the posed skeleton under it (rshoulder
3.891, head 3.637), the posed capsules the room already builds (`skeletonVolumes`). Built: `stature.ts` `PRONE_HEIGHT`
= 6; the placeholder prone capsules (`hitVolumes.ts`, the fallback without a skeleton) laid at the class's half, 3.0
(where its probe stands, D:L415231-415233), every one within 0..6; `traversal.ts` `BODY_TOP.prone` 6.0 (the water
ripple's box). The old name is an alias of `PRONE_HEIGHT` so the held `main.ts` (`:95`, `:2272`, the water effect's
height) reads 6.0 with no edit there.

### 4.6 The flinch gate (`FLINCH_GATE_READING`, re-documented)

`FUN_005a2690` (D:L459887-460017; research 179 §11.4) refuses a flinch while `Fall forward` / `Fall backwards` play, in
states 5 (the ladder), 8, 9 and 10, during the three long hits, during a weapon switch (`FUN_005a7980(actor, 1)`: the
swaps 0x35-0x37, the launcher raises, the turret mounts, a pending `+0x1e4`), on a turret, over a motion flagged 0x40,
with the alive bit clear -- and **not** over a jump, a climb or a landing (it pops the stack to its base kind and
pushes itself). The port's "ground play only" refused all of those. Built: `deaths.ts` `flinchRefused(body)`, one
predicate on three call sites -- the room's `flinch` (at the start, with the launcher's raise and lower on the player's
clock: `heldReadyAt` / `firearmReadyAt`), the page's own body (`WalkMode.snapshot`) and the others' (`stepFlinch`), each
frame. Refused: dead; a ladder or a hang (the traversal clips naming `ladder` or `hang`); the knock's falls and
landings (`fallForward`, `fallBackwards`, `landBackwards`, and `landDeath` -- a living body online plays it only as the
forward knock's landing); the heavy landing's `hit` and `hitStomach` (they are the long hits `Hit01` and `Hit stomach01`
-- so of "the landings" the soft and hard ones take a flinch, the heavy one's hits do not); a swap, full-body or the
moving overlay; a launcher raise. Allowed: the jump, the launch, the fall, `land` and `landHard`, the get-ups, the stance
transitions, the climbs and the step-up, the peek. Over a transition the flinch is drawn whole-body
(`FLINCH_LAYER_PLACEHOLDER`) and, since HS-064 part 4, the transition is ended by it (research 179 §11.6; *was*: its clock
ran on under the flinch). A page does not know another's launcher raise; the room
gates the start, so no such flinch reaches it.

**R4P-227 (2026-11-24; reading, pending review; an unscored capture (FLINCH-PC3, `agent-mail/evidence/weekend-mega-2026-11-14/shadow/FLINCH-PC3/SUMMARY.md`) agrees).** "Over a motion flagged 0x40" and "on a turret" were
named above and not built: a running, crouch-walking or crawling body flinched, and so did a mounted one. Built now as the
room's START gate only, `flinchStartRefused` (`flinchRefused`, or a looped locomotion on top, or a mounted gun), asked by
the room's `flinchRefusedOn`: the looped top, `FUN_005551a0(top + 0x28, 0x40)` D:L460011 outside types 1 / 0x12 / 0x1a
D:L460033-460035 (`FLINCH_LOOPED_GATE_READING`; the port's stand-in `flinchLoopedTop`: the ground state not `idle`, no
one-shot on top, no traversal clip, on the floor -- in the air the fall is on top, research 230 §5.2.4); the mounted gun, `+0xeb8` D:L460017 and D:L460040 (`FLINCH_MOUNTED_READING`,
`Player.mounted`). The per-frame predicate the page asks of a flinch already playing (`WalkMode.snapshot`, `stepFlinch`)
is unchanged: the original asks once, at the hit, and a step under a flinch does not end it (the stick's cut does,
`flinchCut`). Pinned by `central/test/roomFlinchMoving.test.ts` and `viewer/test/flinch.test.ts`. The turn in
place refuses it too and the stop after a crouch run does not (`FLINCH_STEP_TOP_READING`, HS-064 part 1, 179 §11.4). The review's F1: the
stand-in also reads the room's own one-shots on top (`Walker.oneShotOnTop`: the flinch's slot, a still reload or
after-shot clip), so a second hit under them is pushed again with the stick under the cut. Owed: the hostage's flinch
(`room.ts` `hostageFlinch`) still asks `flinchRefused` alone, so a following hostage flinches (LATER 1569).

**Owed (PF-21's review, 2026-10-06):** (1) a pin that a REFUSED flinch sets no reload window -- `roomReloadLock.test.ts`: a hit during `swapStand`, then `flinchUntil` unchanged and the reload taken (the room's `flinch()` gates before `flinchState`; nothing pins the order) -- *Done 2026-10-10 (`ccr-ef8214e9-7mkm9s`, pending review): pinned in `roomReloadLock.test.ts`.* (2) `FLINCH_REFUSING_ACTIONS` does not list PF-19's `proneCover`, so a nonlethal hit during Prone cover's 3.78 s plays a flinch over it on both ends and PF-18 holds a window for it; `FUN_005a2690` does not name Prone cover and whether it carries motion flag 0x40 is unread -- harmless (the cover already refuses the reload and the round), a read owed.

### 4.7 The flinch's stance row (`FLINCH_STANCE_READING`, re-documented)

`FUN_005a0270` (D:L458733-458785; research 179 §11.6): the row is the state's stance, but while one of the stance-change
motions 0x11 (stand / crouch), 0x13 (crouch / prone) or 0x19 (stand / prone) plays in the first half of its play
(phase under 0.5, or over 0.5 reversed) it is the change's origin (L458746-458775); the `+0x1060` bit 4 forces prone
(L458777). Built: `deaths.ts` `flinchBodyOf(walker)` (the posture and, from `Walker.action`, the transition's ends and
phase: a reversed clip's runs 1 to 0, its origin the forward clip's end) and `flinchStance(body)`; `flinchClip(part,
body, random)` takes a stance or a body; the room's `flinch` passes the victim's mover. The stance word is the new one
at the press (`Walker.changeStance`), so a hit 0.1 s into Stand -> Crouch drew the crouch row; it now draws the stand row
until 0.30 s (half of 0.603). Not built: the `+0x1060` bit (no port counterpart), states 7-10.
HS-064 part 4 (2026-12-22; reading, pending review): the hit also writes that row to the wanted stance, the flinch taken
or refused, and the flinch taken ends the change's clip (research 179 §11.6).

### 4.7a A stance press inside a long action (a capture note, pre-existing)

Found by PF-21's review, not changed here: `Walker.changeStance` sets the stance word at once and starts a transition
clip only when no action holds the mover (`this.action_` null or the fall) and the body is on the ground. A press
taken while a long action plays -- the heavy landing's `hit` / `hitStomach` (up to 3.4 s), a get-up, a swap -- changes
the stance with no transition: the body is in the new stance when the action ends, never seen getting down. What the
original does then is unread (`FUN_00552d60`'s request is kept while an action holds, §1.4's
`STANCE_REQUEST_RETRY_READING`, and may run the transition after it); owed a capture: a stance press during `Hit01`
after a heavy fall and during the standing swap. The flinch's row (§4.7) reads such a change as no transition (the
posture at once).

### 4.8 Wiring owed in the held `main.ts`

Nothing in `main.ts` must change for PF-21 to hold: `PRONE_HEIGHT_READING` and `LAUNCHER_RAISE_READING` stay exported
as aliases (6.0; the rifle's 1.4155 s). Owed when `main.ts` is open: `main.ts:95` and `:2272` take `PRONE_HEIGHT`;
`main.ts:607` takes `launcherLowerSeconds(<the firearm taken back>)`; `main.ts:1045`'s `rocket.selectSlot(slot)` passes
the firearm in hand (`walk.weapon()` or its equivalent) so a raise from the pistol waits 1.3776 s on the page as the room
does (today the page waits the rifle's 1.4155 s). Then both aliases go.
*Wired (sprint 28 wave 4, 2026-10-06): the firearm in hand is the kit's item (`kitItem`, 'pistol' -> 1), for the raise
and the lower; both aliases removed (the server tests drive `launcherRaiseSeconds(0)`). PF-20's dead `peek` wiring into
`GrenadeThrower` (§3.3) deleted the same day.*

### 4.9 The gate rows (ruling PF.R35)

One `GateInput` member, `{ kind: 'flinchDuring', press, after }` (PF-18's `flinch` is the reload-in-a-flinch kind) (a stance press or a swap to the pistol, then a flinch asked
`after` ticks in), with `flinchRowOf(clip)`; three rows, run by `bodyGates.test.ts` (the page: `WalkMode.setFlinchPose`
drawn or not, its row by `flinchStance(flinchBodyOf(walker))`) and `roomGates.test.ts` (the room's `flinch`, the event's
clip's row): `flinch 0.1 s into stand -> crouch` (`flinch from stand`), `flinch past half of stand -> crouch` (`flinch
from crouch`), `flinch during a swap` (`no flinch`).

## 5. PF-39 closed (ruling PF.R46)

The swap asked during a stance change landed in sprint 25 with the swap layering (research 211 §6 G4/T5): nothing
refuses it, the stance word is already the new one (`Walker.changeStance`), and the selector reads it
(`mover.ts` `swapWeapon`; `room.test.ts`, "a swap asked during a stance change is taken: the new stance's clip (206 A27;
the plan's PF-39)"). Its point was spent there; sprint 28 builds nothing for it. Two questions remain, note only:
which of the swap clips 0x35 / 0x36 / 0x37 the original plays while `+0x174` is mid-transition
(`SWAP_IN_TRANSITION_CLIP_READING`: the port plays the new stance's; capture C3, research 211 §7), and whether a throw
under way refuses a swap (`FUN_005a7de0(actor, 1, 1)`, research 206 §1.2, 211 §9; the port does not refuse it).

## 6. Readings and placeholders

| name | value | source | status |
|---|---|---|---|
| `STANCE_GATE_PENETRATION_PASS_PLACEHOLDER` (`mover.ts`) | `false`: `stanceGateMeets` passes nothing over by PENETRATION exactly 1.0 without PICKUP | `FUN_005ab590` D:L464552 as transcribed, contradicted by M51's fence capture (§2.9) on an INVISIBLE_DI face (box-prb1's probe, §1.1a) | a placeholder (the controller's ruling, 2026-12-05): owed a trace of `FUN_005ab590`'s loop at the fence or material 3's runtime `+0x24`, and a capture beside an ACTION face |
| `CROUCH_GATE_READING` (`mover.ts`) | `{ scale: 1.2, pronePad: 0.5, behind: 7, lift: 1.2 }`: ahead `|v| x 1.2` (prone `|v| + 0.5`), 7.0 behind, at the feet + 7.8 | `FUN_00552ec0` D:L418952-418966 through `FUN_0054d620` D:L416194-416363 (§1.1) | a reading: the segments level (`FUN_00306d40` on `actor+0x410` taken as none) and `FUN_005ab590`'s material filter (LATER 2134: `stanceGateMeets`, VOLUMETRIC / LIQUID passed over, the PENETRATION clause not applied, §1.1a's `STANCE_GATE_PENETRATION_PASS_PLACEHOLDER`; backed by the captures STANCE-PLANTER-r0004 and M51's fence, §2.9), as `PRONE_GATE_READING`'s |
| `CROUCH_GATE_REACH_READING` (`mover.ts`) | stand 9.03, prone 14.59 | `actor+0x14b0`, the `firepoint`'s offset (`FUN_005df450` D:L493889, its call to `FUN_005df930`), measured on the port's pose (§1.3) | a reading: the port's pose, the idles' first keys, the M4 on `seal_A_scuba`; owed an RDRAM read of `+0x14b0` |
| `HEADROOM_HIPS_READING` (`mover.ts`) | `'idle'`: the foot at the stance's idle hips + 2 (7.504 crouched, 4.168 prone) on both ends | `FUN_0057efe0` D:L441190-441245 (§1.2) | a reading: the original's foot is the posed hips (11.33 crouch-walking); owed a capture, a crouch-run under a 12-unit lintel |
| `HEADROOM_FROM_READING` (`mover.ts`, a comment) | was 14 | §1.2 | retired 2026-10-05 (PF-15): the foot is the hips + 2, `HEADROOM_HIPS_READING` |
| `STANCE_REQUEST_RETRY_READING` | the port drops a refused press; the original keeps an obstacle-refused request and asks again each tick | D:L418991, D:L419011, `FUN_00552d60` D:L418875 (§1.4) | *note only*: owed a request word on the shared mover and a capture |
| `SWAP_IN_TRANSITION_CLIP_READING` | the new stance's swap clip, the stance word changing at once | 211 §6, §7 C3 (§5) | *note only*: owed capture C3 |
| `STEEP_RISE_FACE_MIN_READING` (`mover.ts`, retired 2026-11-05) | was 6.5 (`SEAL_TUNING.stepHeight`): the grounded step's steep-rise refusal held only on a floor polygon at least this tall; removed with the refusal (LATER 590 closed, §2.7) | the owner's interim ruling on LATER 590 (2026-10-31); `step_height` (`dynamics.rdr` +0x1c), `FUN_005483d0` D:L413724-413725 (§2.7) | a reading, pending review: the refusal has no source; a capture owed (LATER 590) |
| `STEEP_FLOOR_CONTACT_READING` (`mover.ts`) | `{ normalY: 0.1, distance: 6, gain: 0.7 }`: a standing or crouched body facing into a sliding floor under n_y 0.1, its slide not started, is pushed off it along the normal for one tick | r0004's `FUN_0054f330` twin r4 0x554248-0x5542d0, `FUN_005b0c10`'s twin r4 0x5b6a60; the driver D:L416578-416613, `FUN_0054a6d0` D:L414410-414469 (§2.8) | a reading, pending review (MP51-FLOOR-TRAP, 2026-11-02): the back axis, the record's point and P's y the port's; one push a frame by r0001's frame order (D:L145065-145071), a second at tick N+1 (about 1.26) the other reading until r0004's `FUN_005483d0` bit-0 write is re-read or a capture; the prone block owed; a capture owed |
| `STEEP_FLOOR_CONTACT_PRONE_READING` (`mover.ts`) | `{ min: 7, scale: 8 }`: a prone body whose slide has not started is pushed off a face steeper than `max_slope` (the floor's material class not 1, unchecked here), with no `n_y` or facing test, at `max(7, |8 x back . n|)` x 0.7; ONCE here, where r0004 keeps the prone record (second read) | r0004's `FUN_0054f330` twin r4 0x5542e0-0x554328 (the prone block); the driver's prone distance D:L416578-416613, `FUN_0054a6d0` D:L414410-414469 (§2.8) | a reading, pending review (R4P-107, 2026-11-24): the back axis the port's `(sin yaw, cos yaw)`; owed to raise it, a capture of a prone body on a steep face on r0004 |
| `WALL_PROBE_READING` (`mover.ts`) | stand / crouch `{ h: 6.5, r: 3.5 }`, prone `{ h: 3.0, r: 8.0 }` (h = `SEAL_TUNING.stepHeight`, prone the class height 6.0 x 0.5) | `FUN_0054aa30` D:L415110-415133, D:L415231-415233, D:L415418-415419 (§2.1) | a reading: the stand-off is `r`, the original's about its segments' reach (`r x 1.4`); owed a capture of a SEAL pressed to a wall |
| `PRONE_FAN_READING` (`mover.ts`) | `{ count: 3, ahead: 1.4, centre: 1.1, across: 0.39 }`: built as 3.12 every way and 8.0 ahead along the travel | D:L415166, D:L415235, D:L415582-415621, D:L415822-415861 (§2.1) | a reading: the segments' lengths are not the stand-off; the standing fan's side lines taken as the disc; owed a capture, prone crawled in head-on and aslant |
| `PRONE_PROBE_TILT_READING` (`mover.ts`) | `'root'` (was `'level'`): the prone low line ahead rises `(q d).y` a unit along the travel, `q` the root's tilt as the last tick left it | `FUN_0054ecd0` D:L416972-417027, called for each prone segment of `FUN_0054aa30` (D:L415426-415431 the centre; D:L415533-416013), the travel `fStack_190` D:L415341-415352 (§7.8) | a reading, pending review: the port's 3.12 disc (the side lines, also lifted in the original) and the crossing guard stay level, and the line is the port's 8.0, not the segments' reach; `'level'` the alternative; owed a capture of a prone crawl up M51's incline to a kerb |
| `WALL_END_CONTACT_READING` (`mover.ts`) | a switch, `'face-normal'` (built) or `'radial'` (the corner push before b2). `'face-normal'`: at a face's end no push along the corner's direction; after the pass's face hits, the move's remainder (less its parts along those faces' normals) and the velocity lose their parts into the face along its own normal; an end met from behind its face's own normal, or behind the feet across the move, is no hit; the parts INTO the face only, where the original removes the whole part along the normal from `+0xf44` | `FUN_005483d0` D:L413538-413541, D:L413557-413567 (the list D:L413406-413425, refilled D:L413428-413457; D:L413588-413594 is the carried velocity `+0x1350`, not the port's); research 281 §4.3 (the polygon's own normal, one-sided); `FUN_0054aa30` D:L415341, D:L415549-415577 (§2.1, §2.3) | a reading, pending review (MV-PARITY b2, 2026-10-31): the port's disc meets any end within `r`, the original's fan only what its side lines cross; the order among walls is the port's; owed a capture of a SEAL pushed into a face's end and along a convex joint, and LATER 283 |
| `AIR_WALL_HEIGHTS_READING` (`mover.ts`) | a switch, `'start-and-end'` (built) or `'start'` (main before HF2-slim). `'start-and-end'`: every airborne tick, after its game frames, a move from where the tick began that crosses a face at the lines over the feet the tick leaves (or over the floor the tick's pick lands them on) is not taken -- only a face met from in front of its own normal (three axes, at the line's height; a moving owner two-sided); clip only, no stand-off push | `FUN_0054d9a0` D:L416501-416530, `FUN_0054aa30` D:L415157-415166, D:L415401-415410, `FUN_005506a0` D:L417822-417826, `FUN_005483d0` D:L413557-413567 and the jam D:L413602-413611 with D:L413918 (the (depth - 1) push D:L413612-413614 not built); research 281 §4.3 (one-sided); §2.10 | a reading, pending capture (HF2-slim, 2026-11-03): the original's segment is one slanted line, the port's disc two level cuts; the ground's contacts stay two-sided (LATER 620); the `'disc'` arm only -- on the segment path (`WALL_BODY_READING` 'segments', every map) `fall` does not call `airWalls` (§2.10's merge note); owed: a capture of a SEAL dropped past a face's top edge and of Crossroads' rubble slot (research 213 §3 item 2, H94) |
| `WEDGE_PUSH_OUT_ADAPTATION` (`mover.ts`) | `{ on: true, headings: 16, step: 0.25, ticks: 30 }`: a body on the ground within 30 ticks of a landing, already inside geometry (deeper than `WEDGE_CLEAR` into a face at a probe line), whose push-out, or every try of a ground sub-step, the crossing guard refuses (never a floor refusal), put once at the nearest free point within the deepest penetration plus the radius, crossing no face from in front of its own normal, onto a floor at its own level. The bound: a body with no penetration is never touched (`bridgeWedge.test.ts`, identical on and off) | none: an adaptation (§2.10) | *note only*: not a reading of the original; on the segment path SEGMENT-BODY's reading (§2.9) carries the case and the adaptation does not act -- it acts only on the `'disc'` arm, kept defined, not retired (§2.10's merge note; LATER 283, LATER 620) |
| `WALL_BODY_READING` (`mover.ts`) | a switch, `'segments'` (built) or `'disc'` (the port before SEGMENT-BODY: `slide`, `crosses`, `pushOut`, `airWalls`) | `FUN_0054aa30` D:L415134-415861, `FUN_005483d0` D:L413406-413800 with D:L413918; research 281 §4.3 (one-sided) (§2.9) | a reading, pending review (SEGMENT-BODY, 2026-11-02); owed the captures of §2.9 |
| `SEGMENT_BODY_READING` (`mover.ts`) | `{ ahead: 1.4, centre: 1.1, backing: 1.75, sideNear: 0.3, sideFar: 1.2, proneAcross: 1.3, still: 0.0005, depth: 1, jamHits: 2 }` | D:L415135-415235, D:L415354-415371, D:L415549-415621; the jam D:L413602-413614; `+0x34` forward is -z, `FUN_0057a330` D:L438978-438984 (§2.9) | a reading, pending review: `+0x21c` bit 2 taken clear; the prone x 1.3 at D:L415582 (mirrored D:L415822), the same in r0004 (R0004-SEGMENTS's follow-up); owed a capture of a SEAL walked and backed into a wall |
| `PRONE_STRAFE_RECORDS_READING` (`mover.ts`) | `{ centre: 5, near: 0.3, far: 0.39, side: 'body-local' }` | `FUN_0054aa30`'s `bVar4` arm: the facing D:L415150-415155, the side D:L415171-415186, the centre 5.0 D:L415376-415390, the two lines D:L415626-415699 / D:L415866-415939 (0.39 = `0x3fa66666` D:L415582), the lift's travel D:L415348-415350; r0004 (0x0054f700, no decompiled body D4:L454785-454786) the atlas's machine-code read `docs/atlas/reviews/r0004-drift/r4-54aa30-bytes-claude.md`: the derived strafe (r4 0x54fc90-0x54fd1c, |local x| > |local z|) and the side from the body-local x (r4 0x550da4 / 0x551650 / 0x551e40) (§2.9, LATER 622) | a reading, pending review; the MP6 west balcony's stops held by a dev-disc test against the r0004 trace's relayed stops, along z, within one frame's move of the strafe (the stop's quantisation: [reach, reach + a frame's move), 3.12 / 5.0 plus up to a frame's move); the square-on sideways dive's ~5.0 stop a no-data unit test (LATER 1310); not built, no path: the prone peek as a strafe, Stand -> Turret's exit; OPEN: r0004's `actor+0x2c` write; owed the rig's rows `p4-prone/cases/A-*.csv` |
| `SEGMENT_LOOK_AHEAD_READING` (`mover.ts`) | `{ stand: 5.25, crouch: 10.5, prone: 11.46, from: 0.1, least: 2 }` | `FUN_005483d0` D:L413673-413800 (§2.9) | a reading, pending review: `FUN_0031e1d0`'s query taken as the hull's one-sided segment test with the records' pick; owed a capture of a SEAL sliding along a wall into a corner and walking past a crate's side |
| `SEGMENT_FIREPOINT_READING` (`mover.ts`) | body-frame (x, z): stand (-2.750, -8.599), crouch (1.341, -11.438), prone (-1.728, -14.490) | `actor+0x14b0` (`FUN_005df450` D:L493889, its call `FUN_005df930(actor, actor+0x14bc, actor+0x14b0, 0)`), §1.3's table; used at D:L413699-413711 and D:L415457-415523 (§2.9) | a reading, pending review: the port's pose of the M4 at each idle's first key, as `CROUCH_GATE_REACH_READING`; owed an RDRAM read of `+0x14b0` walking |
| `HEAD_LINE_MUZZLE_READING` (`mover.ts`) | `'prone-or-transition'` (checkpoint 4; was `'held'`): the head line along the facing by 1.1 x the muzzle's forward part only prone or in a transition; standing and crouched along the travel | `FUN_0054aa30` D:L415457-415523 (§2.9) | a reading, pending review: `FUN_00286c90(+0x458)` taken at 0 or under in the locomotion on ac's capture of M51 house2 (standing 6.78, crouch-walking 9.48 the centre's; prone 16.04 the muzzle's); `+0x458` not identified; `'held'` and `'none'` the alternatives. H110 (§2.2a, 2026-12-15): under `WALL_HEAD_LINE_OWNER` 'stand-off-only' this test decides whether the head line is cast at all; under 'dropped' it acts on nothing; 'cast' ships |
| `CROUCH_RUN_FLAG_READING` (`mover.ts`) | `'set-while-running'`: `+0x21c` bit 2 set while the crouch runs, so no crouched forward 1.75 then; clear crouch-walking | `FUN_0054aa30` D:L415354-415371 (§2.9) | a reading, pending review: the bit's writer not read; on ac's capture (the crouch's run 5.85, crouch-walking 9.48); `'clear'` the alternative |
| `CROUCH_RUN_RELEASE_PUSH_READING` (`mover.ts`) | `'first-tick'`: a crouch run let go plays 0x11 (`CROUCH_RUN_RETURN_READING` 'stand-to-crouch', LATER 678) and its head line's push off a wall comes on the clip's first tick at the crouched firepoint's fixed reach (1.1 x 11.438 = 12.58): the port's body out to 11.58 at once, 12.846 at the clip's end | `FUN_0054aa30` D:L415480 (the 0x11 clause), `FUN_005483d0` D:L413602-413614; ac's r0004 capture house-crouch t2/t3 (§2.9, "The crouch run's release") | a reading, pending review: the capture holds 5.85 for 4 frames, then 10.85, then 12.88 -- neither the delay nor the final value read; owed `actor+0x14b0` through 0x11 (RDRAM) |
| `PRONE_TURN_WORD_PLACEHOLDER` (`mover.ts`) | 0: never turning -- the look-ahead's prone-turning jam (D:L413678-413684) and the turned prone line (D:L415701-415788) not built | `+0x23c`, `actor+0x48` (§2.9) | placeholder: owed a read of `+0x23c`'s writer |
| `SEGMENT_HIT_PICK_READING` (`mover.ts`) | `'nearest-passing'` (r0004, built) or `'nearest-then-drop'` (r0001); the knock's falls skip the slope drop | r0004 `FUN_005483d0` 0x54cf30 (R0004-SEGMENTS (A), (B)); r0001 D:L413406-413457 (§2.9) | a reading, pending review (OT.R97: r0004 the spec) |
| `JUMP_CONTACT_READING` (`mover.ts`) | `'stored-contact'`: the running jump refused while the move's stored contact stands | `FUN_0057e1b0` D:L440815-440819 (r0001) | replaced 2026-11-04 by `JUMP_CONTACT_PROVEN` 'none' (`mover.ts`; proven, the r0004 jump-near-wall capture: the running jump launched with `+0x10ac` set, §2.9); the r0001 branch kept there as the rejected reading |
| `JUMP_SPEED_SLIDE_READING` (`mover.ts`) | `'clip'` (built): on a sliding floor the jump's speed test reads the tick's velocity before the slide replaced it (the stick's), so a body sliding with the stick idle gets the standing jump; `'slide'`: the slide's displacement velocity, so a slide over 15 a second launches (the port before LATER 676's fix) | `FUN_0057e1b0` D:L440812-440814 reads `+0x2c..+0x34`, the top clip's root velocity (`FUN_0057a330` D:L438908-438985); whether the slide clip `FUN_0054f330` plays (research 201 s3) carries a root velocity there is unread; unreachable on the disc's surfaces (kind 4 slides only past `max_slope`, where the jump's slope test refuses first: `steepSlide.test.ts`) | open, a reading; a read of the slide clip's root channel, or an r0004 capture of `+0x2c..+0x34` on a steep slide with the stick idle LATER 690 (2026-11-29): the WALK-OFF's carry reads the same clip velocity (`Walker.takeOff(bodyVelocity_)`), so a body sliding with the stick held across the slope walks off carrying the stick's velocity, not the slide's (`slideWalkOff.test.ts`; LATER 841 partly met) |
| `AIR_HEIGHT_READING` (`mover.ts`) | `'altitude'` (built) or `'displacement'` (checkpoints 1 and 2): an airborne body's height is the game frames' own step, not the resolved displacement's y | `FUN_0059b440` D:L456496-456498 (`+0x2e4`), `FUN_0059ad30` D:L456313-456322; the jam D:L413602-413611 (§2.9) | a reading, pending review: how the translation's y follows `+0x2e4` is not read (D:L459729 copies `+0x20` into it); owed a capture of a SEAL falling past a steep face |
| `AIR_WALLS_PER_TICK_READING` (`mover.ts`) | `'per-frame'` (built, LATER 1713) or `'per-tick'` (before): in the air the walls met once a game frame on the frame's asked moves from the frame's start (`Walker.airFrameWalls`), the carry cut once a frame at its end; a tick between two frame ends meets the frame's move predicted and shows its share, the contact not stored; a frame whose resolve meets no wall ends at its start plus its moves (a between tick's provisional hold undone: cx-1713 F1); the next frame starts where the tick left the body after its floor corrections, a body moved in x, y or z starting a new frame (`airFrameEnd`; cx-1713 F2, the Fable review's F1) -- the air twin of `GROUND_WALLS_PER_TICK_READING` (research 444 s10) | the original's one displacement a frame (`FUN_0054d9a0` D:L416501-416530); the take-off frame built from the uncut carry and put back by the three-hit jam, the pop on air frame 2 (r0004 D4:L453837-453846; the mirrored side line D:L415790-415817, D4:L453784-453788, D4:L453847-453849); atlas-parity's follow-up read w-later690-followup/reading.md sha256 42b5c4db53c5ad778ef22785365081dc9407bc706cd8a0d0d3ea6a57ff02f752 | reading, pending review; held by viewer `m51DitchBlock.disc.test.ts` against the r0004 ditch capture ditch-c1-t1 (air frame 1 held; apex 13.17 +- 0.1; the pop 4.32 +- 0.3 by air 2); the port's own re-pins traced at D:/s2u-records/AIR-WALLS-PORTLOG-hub (round 2, after the folds: trace2-per-tick.txt 6f43b50d..., trace2-per-frame.txt 1b330c8d...; round 1 trace-per-*.txt kept); unit `airFrameWalls.test.ts` (F1, F2); owed: a capture of a fall straight at a wall (H94) |
| `AIR_FRAME_CAST_READING` (`mover.ts`) | `'frame-dt'` (built; was the ticks summed, 5dc8d8f320): at `AIR_WALLS_PER_TICK_READING` 'per-frame' the air frame's walls are cast on ONE game frame's displacement -- the frame's ticks' moves scaled to `GAME_FRAME_DT` (525/15734 s) -- and the resolve bridged to the ticks the port's frame spans (`AIR_FRAME_BRIDGE_READING`) (two, 2/60 s; three on the flight's first frame, the air clock reset at the take-off: `GROUND_FRAME_TICKS_READING`'s declared deviation, in the air) | the original's one displacement a frame of the frame's dt (`FUN_0054d9a0` D:L416501-416530); the Codex second read cx-1713 F3 and the Fable review's F2 (2026-11-29): summed, the first frame asked 3.25 u at 65 u/s against the original's 2.169 | reading, pending review: the scale is the port's own bridge between its 60 Hz ticks and the original's frame; settled by a capture of a take-off at a face's jam threshold (the depth over 1 with more than two hits). NAMED (the Fable re-review's N1): the scale back by 1/k scales the put-outs too -- 1.5 x on the first frame (D4:L453784-453788, D4:L453848-453849); the other bridge (asked + the correction once) fails the ditch capture's held take-off frame (3 of 6 red) and gives MP64's respawn 181 the same rest (trace: D:/s2u-records/AIR-WALLS-PORTLOG-hub/n1-bridges.txt); held by `airFrameWalls.test.ts`'s cast case. R87 (the main controller, provisional) chose the scale-back; R93 replaced it with `AIR_FRAME_BRIDGE_READING` 'once-slide' (the next row): the cast stays one game frame |
| `AIR_FRAME_BRIDGE_READING` (`mover.ts`) | `'once-slide'` (built, R93; was `'scale-back'`, 84d3ce97ae, R87): the bridge between the cast's one game frame (`AIR_FRAME_CAST_READING`) and the port's ticks applies the frame's resolve ONCE, its put-outs as they are, and adds the asked move's excess beyond the cast slid along the faces the resolve kept (their into-face part removed); a stopped resolve (the jam, a look-ahead stop) holds the frame. `resolveSegments` records the kept faces' normals and the stop for it (its return unchanged, the ground unaffected) | `FUN_0054cf30` applies the put-out once, as a distance (D4:L453784-453788, D4:L453837-453849): the second fresh Fable review (pilot/review-1713-second-fable.md, PASS WITH FINDINGS) and the Codex re-read cx-1713-fix found the scale-back's 1.5 x first-frame put-out a DEVIATION; the excess beyond one frame is the port's own time | reading, pending review (the Fable delta re-read PASS WITH FINDINGS); held by `airFrameWalls.test.ts` (the side contact put out once, 2.400 u as per-tick; the excess added once); the excess is projected off every kept face, up to four passes (the delta re-read's D1); if it still goes into a face after them, only its part along a crease of two kept faces that goes into none is kept, else it is dropped (cx-1713-d15 F1: the travel neither face blocks is not lost; the port's own convergence policy, no counterpart in `FUN_0054cf30`; a kept normal keeps its y in two cases only -- a knock's fall (`fallForward` / `fallBackwards`: segmentHit keeps a floor-like face, `fallOver`) and a face EXACTLY at the slope (segmentHit admits ny <= slope, resolveSegments zeroes y only when ny < slope); every other is levelled, so its creases are vertical and the fallback moves no x or z, while with either of the two a crease can tilt; LATER 1887, its reviews' F1 / N1 and Codex cx-1887's F2) and has no cast of its own (D2, named) and the ditch capture's six (m51DitchBlock.disc); traced D:/s2u-records/AIR-WALLS-PORTLOG-hub/trace3-once-slide.txt. Settled by a capture of a first-frame NON-jamming side contact (H509; queued with seat-shadow as L1713-SIDE-CONTACT-r0004) |
| `PRONE_TILT_EASE_BASIS_READING` (`rootTilt.ts`) | `'root-up'`: `DAT_0066acd0` the root's up as the last game frame left it, the prone body closing 0.2 of the remaining angle a 30 Hz game frame to the full slope | `FUN_005483d0` D:L413948-413952 copies the matrix of vtable +0x88's node (`skel_root`, `FUN_00553ea0` D:L419599-419607), the matrix `FUN_00548090` rebuilds (D:L413280-413282) (§7.3, §7.11) | **proven** (capture, 2026-10-31: the original's settling root is an exponential to the full slope, tiltOverSlope 1.00, closing 0.200 ± 0.0005 of the remaining angle a guest frame (`ease2.py`'s three-decimal figures; n = 4 runs × 13 frames after the transition, 52 frames, every one 0.200; re-derived 2026-10-31 by the implementer and the reviewer); runs 20261031T162022Z, 162058Z, 162130Z, 162310Z; `agent-mail/evidence/eph-tilt-measured-2026-10-31/FINDINGS.md` Q2); the ease's 0.2 (D:L413267) and its rate, once a game frame, proven with it; no harness spec or golden trace holds it yet -- `rootTilt.test.ts` and `remoteTiltClock.test.ts` hold the transcription |
| `STAND_CROUCH_TILT_READING` (`rootTilt.ts`) | `'by-span'`: the rule as read, the clip's window decides -- no stand or crouch clip has a `Normalize` (the loader's (1, 1)), so none tilts | `FUN_00548090` D:L413225-413255 tests no stance; `FUN_00287620` D:L131523-131527; `motion.rdr` 345 of 398 records without (§7.2) | a reading, pending review: `'never'` the alternative; settled by the PCSX2 read of §7.5 standing on the incline |
| `ROOT_TILT_UNWRITTEN_READING` (`rootTilt.ts`) | `'clip'`: on a tick the rule writes nothing the root is the clip's (identity on every clip but three, none windowed) | `FUN_005777d0` D:L437231-437289 samples the root with every tracked node; `FUN_0057a330` D:L439116-439124 writes the root's `+0x20` after the pass (§7.3) | a reading, pending review: `'held'` the alternative (the last tilt kept); settled by the PCSX2 read of §7.5 during a prone throw (`seal_prone_throwgrenade` has no `Normalize`) |
| `PRONE_AIM_LEAN_READING` (`look.ts`) | `'saved-floor'`: the prone aim limits moved by `pi/2 - acos|d|` (negated for `d` over 0), `d` the saved floor normal `actor+0x1344` dotted with the facing; the port's `Walker.floorNormal`, written where the mover stands on a floor and held in the air | `FUN_00594600` D:L452839-452884; `+0x1344` written by `FUN_0059b440` D:L456525-456533 (from `FUN_005af930` D:L466809), up at creation D:L419834-419836 (§7.6) | a reading, pending review: the original writes `+0x1344` once a grounded tick from the floor record (outside a list of actions, D:L466760-466788, D:L466808, and the dive, D:L456503), the port where its mover stands on a floor; `'level'` the alternative (no lean); settled by the PINE read of §7.6 |
| `PRONE_EYE_LOOK_READING` (`cameraRig.ts`) | `'same-command'`: q = sin(look down), the same command's pitch on page and room | `FUN_0029ae50` D:L142591-142602 / r0004 0x29c4d0-0x29c594 (`cam+0xb4` -> `+0x24` = the camera's row 2 y, x 6, floored at 0) (§7.7) | reading, pending review (PRONE_EYE_LOOK: patches-contrib's read, seat-kill's re-read); the original's q is one camera update old (LATER 1438); unread: the prone actor matrix's ground tilt (F7), the camera blend / parent (F8); was `PRONE_EYE_LOOK_PLACEHOLDER` (0, a level look), before it `PRONE_EYE_TERMS_PLACEHOLDER`'s `look` |
| `PRONE_EYE_LOOK_PLACEHOLDER` (`cameraRig.ts`) | 0: a level look | (§7.7) | replaced 2026-11-23 by `PRONE_EYE_LOOK_READING` (retired) |
| `CORPSE_TILT_READING` (`rootTilt.ts`) | `'by-span'`: a dead body runs the rule on its top play's window (the walker's `dead`); in the air its top is the dead's posture word 8 (0.8 / 0.99) | `FUN_00548090` D:L413207-413214; `FUN_005807d0` D:L442094-442102; `FUN_005a2490` D:L459804; `FUN_0059b440` D:L456563-456565 (§7.9) | a reading, pending review: `FUN_00550ef0` skips the pass and the rule for an actor in state 8 (D:L418070, D:L418112-418114, D:L418460; `FUN_005506a0` D:L417822) and where `+0x174` becomes 8 for the dead is not read; the page's death poses are not the walker's top and stay level (not built); `'level'` the alternative; settled by a PCSX2 read of the root and `+0x174` on a SEAL killed on M51's incline |
| `HOSTAGE_PRONE_TILT_READING` (`remotePlayers.ts`) | `'unprone'`: a knocked hostage's tilt takes no prone ease on the page, as the room's `HostageFollow` walker (never prone) | `FUN_0058a4d0` D:L442089; `FUN_005807d0` D:L442094-442102; research 189 #13 (§7.10) | a reading, pending review (PRONE-TILT-2 review F1): whether the hostage's AI controller answers vtable +0x34 (`CRemoteCtrl::IsRemote`, research 193 §9) false where the room runs it, and whether `+0x174` follows the stack's top word, are not read; `'ai-stance'` the alternative (the AI's stance as the posture), not built for the room; settled by a PCSX2 read of a get-down hostage through a blast on a slope |
| `TILT_HIT_TEST_READING` (`rootTilt.ts`) | `'posed'`: the room's capsules (and the page's copies of them) turn with the root's tilt about the posed root | `FUN_005abbc0` hits the skeleton's nodes (research 91 §1.3); whether after this rule's write is not read (§7.4) | a reading, pending review: `'level'` the alternative; settled by a capture of a shot along a prone body on a slope |
| `POSED_HEAD_AIMED_READING` (`mover.ts`) | the head node's greatest height over a held cycle with the Fire set at weight 1 (the port's animator): idle stand 15.806, crouch 9.298, prone 3.637 (the lowered); stand rows by class and stick 0.1-1.0; crouch forward 13.025, back 12.909, right 12.990, left 13.274; prone 4.996 | `FUN_0057a330` D:L438828-438860 (the Fire set at the raise weight); `FUN_0054aa30` D:L415441-415443 (§2.3a) | a reading, pending review: re-measured by `crouchRunHeadLineDisc.test.ts`; against the capture it stands about 0.24-0.32 high at rest and at 0.75, a match at 1.0 (`AIMED_HEAD_RESIDUAL_READING`); the raise envelope's ease not followed; the rifle's Fire set, a raised pistol takes it too (unmeasured) |
| `AIMED_HEAD_RESIDUAL_READING` (`mover.ts`) | `'unread: standing 0.24-0.32 high, crouched 0.41 high; prone rest 0.63 low'`: the port's Fire-set head over the original's aimed head (15.806 / 15.54-15.57 at rest; 15.774 / 15.45-15.51 at 0.75; 9.298 / 8.89 crouched; prone rest 3.637 kept / 4.264) | the capture (`HEADCHAIN-READ.md`, §2.3a) | owed: a capture of the aimed node chain beside the port's, per node -- the aim's twist and pitch or the Fire blend's weights |
| `WALL_HEAD_LINE_READING` (`mover.ts`) | `'posed'` (2026-11-06, the crouch-run head line): moving on the ground the line at the posed head + 2 of the clip the ground state plays (`POSED_HEAD_READING`); at rest and under a one-shot on the ground the stance's idle head + 2 (19.394, 12.138, 5.637); in the air (since 2026-11-13, AIR-HEAD-LINE), standing, the launch's or the fall's posed head + 2 at the clip's key (`AIR_POSED_HEAD_READING`), a crouched or prone body in the air and a blast's fall the idle head; `'idle'` (the idle head for every state) the switch's other arm, as before | D:L415441-415459 (§2.2); D:L415437-415446 and the airborne segments D:L415157-415166, D:L415401-415410 (§2.2, §2.10); `FUN_00584c60` (the crouch run plays the standing blend) | a reading, pending review: in the air (2026-11-13) a running jump passes MP6's SEAL-building window (`mp6_window_wide`, (1234.5, 1768)) from one take-off tick, 43.2 out, where the idle head passed none (dev-disc, `airHeadLineDisc.test.ts`; §2.2; the port's own arithmetic, not the original running; LATER 994 the head segment's look-ahead); crouched and prone in the air the idle head, as unread (whether the original plays the standing in-air clips for those stances); a known deviation, older than 2026-11-13: the standing jump plays on the floor and the port keeps the idle head under it, where `FUN_0054aa30` reads any body's posed head (about 24.19 at its peak); the cycle's phase and the blend's cross-fade are not followed (§2.3); MP72's warehouse doorway (a crouch run stopped under the 18.23 lintel) and the canopy band below now pass the run (dev-disc, `crouchRunHeadLineDisc.test.ts`); a partial push of 0.84 still stops at the doorway and 0.86 passes on the interpolated head (§2.3a; was 0.84-0.9 stopped on the greater of two samples); the crouch-walk and crawl lines rose (15.0-15.3, 7.0) and only MP72's two spots were measured -- LATER 723, a dev-disc sweep of every map for wall faces whose underside sits in those bands over a walkable floor; owed a capture, a SEAL walked, run and crouch-run under a lintel. H110 (§2.2a, 2026-12-15): whether the line is cast at all is `WALL_HEAD_LINE_OWNER`'s ('cast' ships; 'dropped', 'stand-off-only' the owner's to choose); the jump's ray reads this head under every value. Before 2026-11-06 the idle head for every state. A reachable spot (OBF-21, 2026-10-30, `viewer/test/ledgeCase.probe.test.ts`, the disc's MP72): Crossroads' Charlie, where `worldmodel/tent_beige`'s canopy band (y 75.8-76.9, z 1541.6-1550.0, a wall by `isWallSurface`) hangs over the lip of `g1212/table_slanted` above the road -- a standing SEAL run -z down the grass is turned along the lip and held at (1284.78, 56.87, 1545.75) between the band (met by the idle line at 76.26, 19.39 over the feet) and the tent's pole; the run's posed head + 2 (17.4-17.7, §2.3) would pass under the band's 18.93 -- and since 2026-11-06 does (§2.3) |
| `POSED_HEAD_READING` (`mover.ts`) | the head node's greatest height over a held cycle: standing by the stick's class and length (0.1 to 1.0; forward the walk 16.705 to the run's 15.761), crouch-walking by class 12.990-13.274 (forward 13.122), crawling 4.996 | the port's `Animator` over `MOTION_P.ZAR` / `READERC.ZAR` on `seal_A_scuba` (§2.3), re-measured by `crouchRunHeadLineDisc.test.ts` | a reading, pending review: measured on the port's animator, not the original's; the 0.1 samples and the samples interpolated since LATER 1169 (B) (§2.3a; was the greater of two); checked against the capture at 0.75 and 1.0 (§2.3a) |
| `AIR_POSED_HEAD_READING` (`mover.ts`) | the head node's height over the feet at each key of the airborne clips: `seal_runningjump_launch` (the action `launch`; 25 keys, playback 2.4) 15.947 to 16.950, `seal_runningjump_in_air` (`fall`; 14 keys, playback 5) 14.567 to 16.328; the line takes the key at the action's clock, the greater of the two about it (`airPosedHead`); standing only -- a crouched or prone body in the air keeps its idle head | the port's `Animator` over `MOTION_P.ZAR` / `READERC.ZAR` on `seal_A_scuba`, each key held through the traversal seam (§2.2), re-measured by `airHeadLineDisc.test.ts`; the line `FUN_0054aa30` D:L415437-415446 | a reading, pending review (AIR-HEAD-LINE, 2026-11-13): measured on the port's animator, not the original's; the cross-fades into the clips are not followed (the fall's first 0.75 s under the launch's last pose by up to 0.5); whether the original plays these standing clips for a crouched or prone body in the air is unread (the review's F1); owed with `WALL_HEAD_LINE_READING`'s capture, a SEAL jumped through MP6's SEAL-building window |
| `WALL_PROBE_ACTIONS_READING` | the actions that set `bVar5` standing or crouched (heights 9.55 / 7.5) | D:L415088-415111 (§2.1) | *note only*: none of 0x1a / 0x1b / `DAT_003dec58` / `DAT_003decc0..d0` is a port action yet; owed a read |
| `WALL_DEEP_REVERT_READING` | when the deepest contact is over 1.0 and `bVar6 || 2 < iVar25`, the displacement is zeroed (the body where the tick began); otherwise `depth - 1` along the deepest normal | `FUN_005483d0` D:L413406-413614, saved D:L413959-413962 (§2.3, §2.8) | resolved 2026-11-02 (SEGMENT-BODY, §2.9): built on the original's segments (`SEGMENT_BODY_READING` `depth`, `jamHits`); was *note only* on the disc, where it stuck MP72's emb01 step-down and froze a body placed deep (§2.3) |
| `CROUCH_TOP_READING` (`mover.ts`) | was 14 | §2 | retired 2026-10-05 (PF-16): no column; `WALL_PROBE_READING` and the head line |
| `PRONE_TOP_READING` (`mover.ts`) | was 9 | §2 | retired 2026-10-05 (PF-16): no column; `WALL_PROBE_READING`, `PRONE_FAN_READING` |
| `PEEK_STANCE_ENDS_PEEK_READING` (`traversal.ts`) | true: a stance press under a held peek ends it, no transition, the stance kept | `FUN_00581660` D:L442436-442477, `FUN_005817d0` D:L442479-442524, `FUN_00581c10` D:L442605-442648: no case for 3 (180 §1.12; §3.1) | a reading, re-documented by PF-20 (was: the transition played first); owed the PINE capture of 180 §1.12 |
| `PEEK_REPUSH_KEY_READING` (`traversal.ts`) | `'held'`: the re-peek the tick after the press resumes the lean clip at its held key; the press's tick drawn from it | `FUN_00594cf0` D:L453431-453458, `FUN_005b4340` (180 §1.12; §3.1) | a reading: whether the original's re-push replays the rise (the flicker) is owed the capture of 180 §1.12 |
| `PEEK_HOLD_CONTINUES_READING` (`traversal.ts`) | *superseded 2026-12-22 by HS-059 part 1 (`'until the kit timer'`, research 86 s7.2); was:* true: the lean's toss and a reload, still or not, play over the held peek, state 3 kept | `FUN_005b4340` 469345; `GetThrowAnim` D:L441773-441796; `FUN_005a82e0` D:L462925-462928 with `FUN_0057dc20` D:L440540 (cVar7 never 3: no pop) (§3.2) | a reading, restored by PF-20's review (2026-10-05); not read: whether `FUN_00588bc0`'s mapped-type pops (D:L446070-446240) catch a reload's type; owed a capture of R mid-peek, crouched |
| `LEAN_HIT_POSE_READING` (`net/hitVolumes.ts`) | `'held'`: under a held peek the hit body is the lean clip's held key (`frameCount - 1`) from the press, the rise included; `'clip'` (the clip's key of the moment) not built | `FUN_0057d810` D:L440437-440510, the pushes D:L440476-440505 (the clip pushed and held), `FUN_005abbc0` D:L464672-464803 with `FUN_00553ea0` D:L419606-419652 (the live nodes) (§3.6) | a reading, pending review (LEAN-HIT, 2026-11-08): the rise (0.4 / 0.5 / 0.8 / 0.65 s) is judged at the held pose; settles with a sample of the clip at the room's lean clock and a capture of a hit on a leaning target |
| `BONE_BOX_GEAR_READING` (`net/hitVolumes.ts`) | `'none'`: the port boxes the mesh skeleton's 25 bones from `skel_root` down and no gear node; the original's list may give `character.rdr`'s gear nodes the last of its 27 names, each a no-damage box | `FUN_0058cb30` D:L448317-448349, `FUN_0058cc30` D:L448354-448403 (§3.6b; research 398 s10) | a reading, pending review: owed the order `FUN_0058cb30` meets the names in on a live actor and the gear nodes' bboxes |
| `BODY_CULL_FRAME_READING` (`net/hitVolumes.ts`) | `'feet and yaw, widened to the posed boxes'`: the 24 x 20 x 28 cull box in the body frame (x right, y up, z behind, the soles at the origin), the world's units, at the feet and yaw; the line the caller's (`reach`); a line is refused only when the posed boxes' own bounds refuse it too (the room's ladder, climb and hang poses raise the hands up to 10.14 over its top, a toe dips 3.23 under the soles: measured, `boneBoxCull.test.ts`) | `FUN_00553ea0` D:L419737-419742, `FUN_003124f0` D:L213172-213244, `FUN_00314100` D:L214104-214161 (§3.6b) | a reading, pending review: its height 0-20 against the standing 19.6; owed a memory read of the node above a live actor's root (its matrix) climbing a ladder and hanging, or a capture of a shot through a hanging body's raised hands |
| `BODY_RECORD_TIE_READING` (`match/src/bodyWalk.ts`) | `'bodies only, list order'`: a body record at the distance of the one before it dropped (the players' order, then the hostages', each body's bones in its skeleton's order); a body record tied with a world polygon both kept | `FUN_003c9b70` D:L319990 (§3.6b; research 398 s13.3) | a reading, pending review: owed the query's list order for two actors in one cell, or a capture of two coincident entries |
| `BULLET_BOUNCE_HANDOFF_READING` (`match/src/bodyWalk.ts`) | `'never'`: every firearm's body record goes through the range cut and the handler | `FUN_003c8920` D:L319439-319471, `FUN_003d2030` D:L324588-324593 (§3.6b; research 398 s13.2) | a reading, pending review: owed `+0x68` read off every firearm record of `ZWEAPON.ZAR`, and `FUN_003c8f50` read for a PERSON record |
| `IMPACT_NO_PART_READING` (`match/src/room.ts`) | `'nothing'`: a launched round's first record on a no-damage bone gives no direct hit (it still goes off there) | `FUN_003c8920` D:L319477-319485, `FUN_005ab850` D:L464600-464620 -> `FUN_005ac070` (§3.6b; research 398 s13.1) | a reading, pending review: owed `FUN_005ac070` read for a record whose node is none of the thirteen |
| `BODY_ONE_SURFACE_READING` (`room.ts`, retired 2026-11-10) | was `'per body'`: one PERSON surface a body at its nearest capsule, the range cut once, a body damaged once a round | research 398; §3.6b | retired by BONE-BOXES: a record a bone box, research 398's memory rule |
| `SPINELO_BAND_PLACEHOLDER` (`net/hitVolumes.ts`, retired 2026-11-12) | was 2.0: an all-zero disc box of a BODY bone with a next joint (the SEAL's `spinelo`) is a band box in the bone's frame, its joint to `spinehi`'s bind translation along the larger axis, the segment +-2.0 across (v0.4.18's spinelo capsule), BODY; every other box the disc's | `FUN_005abbc0` D:L464740-464766 (BODY), `FUN_0031aec0` D:L218167-218192 (the node's `+0x40` box), `FUN_0058b960` D:L447559-447593; shadow's live node read, 2026-11-11 (§3.6b, "`spinelo`'s band", "The scuba SEALs' belly band") | placeholder, the outcome measured against it (2026-11-12; the main controller's ruling of 2026-11-11 made it a placeholder for the then unmeasured outcome): the box is PROVEN empty live -- `FUN_0031aec0` D:L218167-218192 takes `node+0x40` unless `node+0x5f` bit 6 is set, in which case the box is `FUN_00262550(*(node+100))`, the parent's; shadow's live read (2026-11-11) found the SEAL's polygon at `node+0x40` itself, six zeros, near and for a remote SEAL at 59 u and 300 u -- and whether a round there takes trunk health was not measured until 2026-11-12; owed: a rifle-round shooting leg with recorded aim points, near and far, a scuba SEAL the target and a terrorist the control (it settles the band and its +-2.0 width); if the original leaves the band, `spinelo`'s box is empty again. **Measured 2026-11-12: the original leaves it** (the scuba SEAL from the front at hB 11.94-12.37 and the side at 12.11: the arm only, no BODY; the terrorist at 12.06-12.28: the arm and BODY; "The shooting legs on the original"); retired 2026-11-12 by SPINELO-EMPTY ("The shooting legs on the original", "The port's replay"): `spinelo`'s box empty again, nothing enters it, and the replay matches every logged front line (OS12, the flank's, at most phases) |
| `SPINELO_RADIUS_PLACEHOLDER` (`net/hitVolumes.ts`, retired 2026-11-10) | was 2.0: `spinelo`'s capsule radius, its bbox empty | §3.6b | retired by BONE-BOXES: the volume is the bone's box, `spinelo`'s an empty one nothing enters |
| `HIT_POSE_CLOCK_READING` (`net/hitPose.ts`) | `'tick'`: the room's animator steps once a room tick by `1 / TICK_HZ` on that tick's snapshot of the body; a shooter's page steps its copy each drawn frame on snapshots at `SNAPSHOT_HZ`, `INTERP_DELAY_MS` behind, its copy built at its first snapshot -- nothing aligns the two loops' phases | `FUN_005abbc0` D:L464672-464803 meets the shooter console's own copy (its phase that console's); one judge here (§3.6a) | a reading, pending review (HIT-POSE, 2026-11-10): settles with a capture of the drawn body's phase on two consoles at once, or the room's phase sent to the pages (a wire change, not made) |
| `HIT_POSE_RANDOM_READING` (`net/hitPose.ts`) | `0`: every random number the room's animator draws (the crouch's three idles, the first at 0; the head look's turns); a page's copy draws `Math.random` | each console's copy draws its own; nothing on the wire aligns them (§3.6a) | a reading, pending review (HIT-POSE, 2026-11-10): a still crouched body's idle and a looking head can differ between the room and a page |
| `HIT_POSE_LAYERS_READING` (`net/hitPose.ts`) | `'fire-throw-reload-flinch'` (LATER 1883 HIT-POSE-FLINCH, 2026-11-29; reading, pending review): the room's poser also plays the flinch as the page lays it on a remote copy, by the page's own code -- the room's accepted flinch (`room.ts` `flinch`, the step that sends `flinch` with its clip) starts the poser's flinch slot (`HitPoser.startFlinch`: `RemotePlayers.flinch`'s `{ clip, t: 0 }`, the covered flinch dropped), each step runs the page's `remotePoseRules.ts` `stepFlinch` on the snapshot before the animator (whole-body through the traversal seam, `motionPose.ts` `flinchPose`; dropped at its end, by `FUN_005a2690`'s refusals or the victim's stick cut, as the page drops it); `HIT_POSE_CLIPS` holds the page's `FLINCH_CLIPS`; a death drops the poser, a spawn makes it anew; what the page is told and the poser is not, each a residual: a door's push (`pushOver`; the poser plays no door clip), a hit on a life's first tick (no poser yet); fold 1 (2026-11-29) feeds the mount's take (`HitPoser.clearFlinch` each mounted tick, as the page clears its slot) and a hostage's flinch (`room.ts` `hostageFlinch` starts its poser's), and starts the page's flinch clip on the drawn clock (`HIT_POSE_FLINCH_DELAY_READING`); the original's: the flinch replaces the whole skeleton (no flinch row of `motion.rdr` BlendOverlay, `FUN_0058e160` D4:L486733-486736) and the per-round test places each bone box by the node's current matrix (`FUN_002eff40` D4:L195484; matrices `FUN_0057d280` -> `FUN_0057cae0` D4:L478125, D4:L477796-477826; the boxes registered once, not per round: r0004 `FUN_00590f60` D4:L488224-488260, the unchanged twin of r0001 `FUN_0058b960` D:L447559-447593 (the atlas's revision map; "The boxes" above, called by the constructor D:L419726)); MEASURED gap before it (a seat-ak rebuild of a replay): the room's hips ~2.9 u and spinehi ~3.8 u off the drawn body through `seal_flinch_larm`, two rounds that met the drawn body missed the room's; on the fixture disc 108 of 176 lines through the drawn flinched body judged otherwise (`hitPoseFlinch.test.ts`, red), 0 after; when: `HIT_POSE_FLINCH_DELAY_READING`; was `'fire-throw-reload'` (RELOAD-HITPOSE, 2026-11-25; was `'fire-throw'`, PRONE-THROW-HITBOX, 2026-11-25; before it `'fire'`, FL-1, 2026-11-14; first `'none'`): the room's poser plays the reload as the page lays it on a remote copy -- the room's take (`room.ts` `reload`, the step that sends `reloadSound` with its posture, moving, family and seconds) starts the poser's `WeaponPose.startReload` with those four (`HitPoser.startReload`: `RemotePlayers.reload`'s guard, `Play.remoteReload`), a take the pages are not told (`late`) none; the clip runs on the tick with the page's stick cut (`hitPoseReloadCut`, `play.ts` `reloadCut` transcribed) and `airborne`; the room's flinch ends a crouched or prone still clip (`HitPoser.stopReload('flinch')`, `Play.stopRemoteReload`), a death drops the poser, a spawn makes it anew; the room's own ends of the lock the pages are not told (a knock, a mount's take, a swap, a cancel) end neither clip; the original's (r0001 lines (D:L), r0004 twins per the atlas; the read of 2026-11-25, reading, pending review): a still reload on the action stack's top (`CZSealBody::Reload` `FUN_005a82e0` D:L462815-462941, r0004 0x5ae000 unchanged; from `CZKit::Reload` `FUN_005c2a90` D:L477479, r0004 0x5c9f60, CHANGED per the atlas: a constant, lbu 220 -> 224), the moving reload, the pump and the swap on the second channel (`+0x1e4`; the moving reload routed there by `FUN_00588bc0` D:L446083-446086), the pose pass drawing the stack then that channel (`FUN_00577ea0` D:L437415-437470, the channel D:L437456-437461; r0004 0x57d280 unchanged); MEASURED gap before it (the pilot's hit-pose audit, 2026-11-25, a rendered run): the drawn body up to 8.6 u from the room's boxes through a still reload standing, 5.8 crouched, 7.6 prone, 7.2 through the moving overlay (`hitPoseReloadLayer.test.ts`); the review's F1 (ONE-CLOCK) fixed (a BROWSER ADAPTATION -- the page's interpolation delay has no original; not a reading): the page's copy started the clip when the room's event arrived, about six ticks before it draws the body at the take, so its drawn reload led the poser judged at the shooter's drawn tick (`room.ts` `drawnPastOf`) by 4.3-4.9 ticks (a rendered run, the bone gap up to 3.4 u); now the page's remote reload starts on the drawn clock -- the event marked with `NetClient.heardTick`, released once `NetClient.shownTick` passes the mark and run on by the ticks past it (`RemotePlayers.frame`), the flinch's and the kill's ends of it likewise, in order -- its start and end edges aligned with the room's poser at the drawn tick and its phase within about -1 to +2 ticks, a mean lead of about half a tick (the room's whole-snapshot staircase against the page's continuous drawn clock; the delta review, 2026-11-25) (`remoteReloadDrawnClock.test.ts`); two known residuals of it, each unmeasured / for a v0.4.33 row (the hits-owner review of 1ef0409da3, F4, F7): (F4) only the START is on the drawn clock -- after it the page's clip runs on the frame's `dt`, never re-tied, so a hitch drifts it; (F7) the reload SOUND still plays at the event, about 100 ms before the drawn motion, where the original starts both together; not fed under it: a pistol's reload plays over the rifle's set beneath (FL.R3), the after-shot clip sends no take (LATER 810); and the throw layer as the page lays it on a remote copy (`ThrowPose.follow` on the wire's hold code and serial, stepped by the tick, laid after the Fire and reload layers: a throw's, a toss's or a placing's clip the action stack's top alone at weight 1 from push to pop, eased in over its `BlendTime`, `FUN_0028dc90` D:L135215-135220; the original hit-tests the thrower in the posed clip (r0001 lines (D:L), r0004 twins per the atlas; the read of 2026-11-25, reading, pending review): BeginThrowItem `FUN_005802b0` D:L441882-441905 (r0004 0x585850) -> `FUN_00588bc0` D:L446083-446086, D:L446292 (r0004 0x58e160, CHANGED: +0x1336 -> +0x133a, the anim-kind field, not the push) on the stack's top, the pose pass `FUN_00577ea0` D:L437415-437470, the bone boxes `FUN_0058b960` D:L447557-447593 (r0004 0x590f60, unchanged); `hitPoseThrowLayer.test.ts`) and the Fire set as the page lays it on a remote copy, by the page's own code -- a `WeaponRaise` fed the body's `raised` through `RaiseFeed` at the copy's `RAISE_TIMES`, its eased weight on `WeaponPose.fireLayer`, 0 with a rocket launcher in the hand (`launcherInHand`) or the pistol's slot; every body eases on `RAISE_TIMES` (`FUN_005dffc0`), as a remote copy does -- only the own body calls `setRaiseTimes` (`matchFirearm.ts:1288`), with `ZERO_RAISE_TIMES` under a mount or with an item up; how the original's copy times its raise there is unread; not fed: the pistol's Fire versions and plays, the binoculars, the flinch (fed since LATER 1883), the victory dance, the launcher set's rows, `aimWeight` (the animator's `AIM_WEIGHT_PLACEHOLDER`) | the page's `Play` lays them over its copy's animator (`play.ts`, `remotePlayers.ts`) (§3.6a); the Fire set's blend `FUN_0057a330` D:L438828-438860, `FUN_005551a0(..., 0x40)` D:L438710, the launcher excluded D:L438829, the weight eased `FUN_00286b80` (FL.R1); MEASURED gap (2026-11-13, the rig's Q10-T, LATER 1025): a still Terrorist at c1 stands with his feet in the Fire stand on the original (INFERRED from the dump comparison; only the foot nodes are measured) and rounds met his arm and a hand 7-11 u in front of him (which hand unread; in front of the port's Fire-stand right arm at key 0) | a reading, pending review (HIT-POSE, 2026-11-10; FL-1, 2026-11-14): the Fire set A = B with the page's copy to the bit only against a copy at `aimWeight`'s placeholder 1 -- a steadily raised body (`hitPoseFireLayer.test.ts`); the real page passes `aimWeight` = the raise's weight (`play.ts:634`, `:644`), so two differences stand, both `aimWeight`'s, unfed under FL.R3: through the 0.1 s raise and the 0.5 s lower a pitched body's spine twist is whole in the room and scaled by the weight on the page (`animator.ts:1474`), and a lowered body's head look runs on the page at weight 0 (`animator.ts:1450`) and not in the poser; whether the original's arm and hand stand where the port's Fire stand puts them waits on the rig's hand and forearm box reads; each other layer settles fed from what the room holds, one at a time, each against its capture |
| `FIRE_SUB_MISSING_BONE_READING` (`animator.ts`) | `'whole'`: a part a sub-node (the Fire version, FL-0) carries and its node's clip lacks is taken from the sub-node whole, at any weight; `'leftover'` (the original's fold from the pose slot's leftover) not built | `FUN_00576bb0` D:L436732 (the node slot's bone index set before the `+0x0e` test, so D:L436756-436763 never runs), `FUN_005777d0` (no turn written for an untracked part) (§3.6c) | a reading, pending review (FL-0's review F1, 2026-11-14; measured on the disc by b0's box run at 5b99c2d3ce): the case arises on the disc only for `do_not_use` (no node of the play skeleton: never posed) and `pistol` (the sidearm's held node: with the rifle posed by its mount; with the pistol drawn covered by the pistol's version laid first, but under the base clips `PISTOL_ANIMS` lacks, where it differs from the original only while the raise eases); `fireSubNode.disc.test.ts` holds that the extras are only those two; the leftover blend is owed only if a pose of the drawn pistol during the raise's ease is ever compared |
| `HIT_POSE_FLINCH_DELAY_READING` (`net/hitPose.ts`) | `'hit tick'`: the room's poser starts a body's flinch at the room's tick that judged the hit and sent `flinch` (`room.ts` `flinch` -> `HitPoser.startFlinch`), run on by the poser's tick; since fold 1 (the reviews' F1 and F2, 2026-11-29; a BROWSER ADAPTATION -- the page's interpolation delay has no original; not a reading) the shooter's page starts another body's flinch CLIP on the drawn clock too (`remotePlayers.ts` FLINCH_LAYER_PLACEHOLDER, ONE-CLOCK: the event marked with `NetClient.heardTick`, released once `NetClient.shownTick` passes the mark, run on by the ticks past it; a marked death ends it at the drawn death), so the drawn flinch comes about one round trip plus the interpolation delay after the shot and the pose judged is the poser's at the shooter's drawn tick; fold 2 (2026-11-30; the design read `pilot/kill/DESIGN-1883-page-clock.md`; Codex delta 1 and 2, Fable delta N1; the same BROWSER ADAPTATION): the page's phase is DERIVED every frame from the drawn tick, `(drawn - (mark - FLINCH_DRAWN_ORIGIN_ADAPTATION)) / TICK_HZ`, never run on by the frame's dt (fold 1 seeded it and integrated dt: it played on through a snapshot gap and took each clamped or slewed frame's dt), and each heard event carries its life (the seat's `spawn` events heard before it, `NetClient.spawnCount`, the counter of the drawn body's `spawns`) so an older life's is dropped and a newer one's waits for its body (fold 1 told lives apart by the mark alone), the door push queued with it in the order heard -- the drawn clip's start edge the judged one's and its phase and end within +/-1.5 ticks of the pose the room judges at the drawn tick (its whole-snapshot staircase, `drawnPastOf`), at 30, 60 or 144 fps, through a clamped hitch and through a 120-frame snapshot gap (`remoteFlinchDrawnClock.test.ts`, `remoteHeardLife.test.ts`; unit evidence; a served run owed); the residual +/-1.5 ticks are the event's missing tick (the hit is the mark plus 1 or 2) and the room's staircase, removable only by a tick on the `flinch` event (a wire change, the owner's); beside the band, not in it, a hit judged after the tick's keep on an EVEN (snapshot) tick: for one snapshot interval the page draws the flinch while the room judges the body bare (residual (1); the design note's review A3); the original's copy (r0004, the design note's review `pilot/kill/review-1883-design-note.md` 1a/1b; reading, pending review): started at the 0xf message's receipt from time zero (`FUN_002bd720` D4:L169546-169561 -> `FUN_0058d710` 0xf D4:L486577-486579 -> `FUN_005a7f00` -> `FUN_0058e160` D4:L500788 -> `FUN_0028f020` -> `FUN_0028dfa0` D4:L142955, the clock zeroed D4:L142237; inherited only when both plays carry flag 0x40, D4:L142909-142910, D4:L142975-142977), advanced each body tick by that console's frame dt (`FUN_00557080` stores it, D4:L457192, and the body tick `FUN_00556050` (D4:L456727-457167) calls `FUN_0057f580`, D4:L457158; `FUN_0028d880` D4:L141992-142044, the add D4:L142018-142026, clamped D4:L142027-142033, the first tick's advance suppressed D4:L142008, D4:L142022-142023), the victim's and the shooter's copy the same code (D4:L501055-501062 = D4:L500787-500794), so through a stall it plays on on local frame time; no queue and no life -- the id is the record's current body (`FUN_002bf110`, called D4:L169554, defined D4:L170562), dropped while dead and played from zero on a new life (the gates D4:L500782-500786); unread: the dt's producer and cap (research 208), `FUN_00556050`'s early return (D4:L456767-456769), the dispatch point in the frame, whether the id is kept across a respawn (`FUN_0062a108`), the channel's ordering (`FUN_0032a420` flag 0x40); so the page's HOLD through a snapshot gap and its LIFE rule are BROWSER ADAPTATIONS that DEPART from the original's copy on purpose (the port's judge is the room's rewind at the drawn tick); the base play under the flinch still runs on by dt in a gap (pre-existing); fold 1 (-1..+2 ticks at 60 fps, about +3 at 30 fps, unbounded under starvation) and before it the clip at the event's arrival, about the interpolation delay (~6-7.5 ticks, 1.7-3.6 u) ahead of the judged pose; named residuals: (1) Codex F4, a hit judged after the tick's keep (a surviving direct projectile hit, `flyGrenades` after `remember`) starts the poser's flinch one tick on (`startFlinch`'s `at`) so every later keep is at a bullet's phase, but that hit tick's own kept pose is unflinched (one tick, 1/60 s); (2) a door's push (`pushOver`: the poser plays no door clip; on the page, since fold 2, queued with the flinch on the same drawn clock, the covered flinch frozen at the push's origin); (3) a hit on a life's first tick (`p.poser` null at `room.ts` `flinch`: that poser plays no flinch); the mount (cleared each mounted tick, `HitPoser.clearFlinch`) and the hostage (`hostageFlinch` starts its poser's) fed since fold 1; unread (Fable F3, under FLINCH_LAYER_PLACEHOLDER): `FUN_0057d280`'s branch D4:L478118-478124 -- on the anim set `DAT_00450790` with the top play's `+0x28` bit 4 set (the flinch's start sets it, `FUN_005a7f00` D4:L500791) it pushes `DAT_0040a030` overlaid at weight 1 -- so 'replaces the whole skeleton' is unread for that set | r0004 (the pilot's read `pilot/kill/READ-1883-0xf-receive.md`): the shooter's console starts its copy's flinch when the victim's kind-0xf message arrives (the dispatcher `FUN_0058d710` case 0xf D4:L486577-486579 -> `FUN_005a7f00` D4:L500771-500801), the message's own clip from time zero; the 8-byte message carries no tick (`FUN_002bd790` D4:L169566-169590); nothing earlier flinches the copy (`FUN_005ab5f0` D4:L502650-502664; UpdateHealth's same gate D4:L502419-502443) -- so one round trip after the hit plus the victim's send-queue flush and the shooter's dispatch wait, both unread (the read's unknowns 3 and 4); no flinch row of `motion.rdr` is BlendOverlay (`FUN_0058e160` D4:L486733-486736; pinned on the fixture, `hitPoseFlinch.test.ts`) | a reading, pending review (LATER 1883 HIT-POSE-FLINCH, 2026-11-29; fold 1 the same day): the start's place in the port matches the original's order (the hit, then the copy's flinch about a round trip later); the original's queue and frame waits are unread and its lag in milliseconds unmeasured; settles with the two-console capture PLAT-36 (the flinch's lag on the shooter's console after its hit) |
| `FLINCH_DRAWN_ORIGIN_ADAPTATION` (`remotePlayers.ts`) | 0.5 tick: a marked flinch's or door push's origin on the page's drawn-tick axis stands this far before the mark it was heard under, its phase `(drawn - origin) / TICK_HZ` (LATER 1883 fold 2) | an adaptation, no original: the page's interpolation delay has none; not tuned -- the `flinch` event carries no tick (`FUN_002bd790` D4:L169566-169590), so the hit is the mark plus 1 or 2 (mean 1.5), the room's pose at the hit tick one tick in and its staircase a mean tick more (`drawnPastOf`), so the mean judged phase at drawn d is `d - mark + 0.5` ticks (the design read `pilot/kill/DESIGN-1883-page-clock.md` section A) | an adaptation (a BROWSER ADAPTATION, LATER 1883 fold 2, 2026-11-30): the band page minus room is [-0.5, +1.5] ticks for an even hit tick, [-1.5, +0.5] for an odd one (0 would give [-2, +1]); the served run's hitbox trace replaces the band stated from the formulas; only a tick on the `flinch` event removes the residual (a wire change, the owner's) |
| `HIT_POSE_MOUNT_READING` (`net/hitPose.ts`) | `'idle'`: a seat holding a turret (`Player.mounted`) is met on its stance's idle set in the room (`Room.hitPose` keeps no posed set) and in the page's aim (`remotePlayers.ts` `aimCapsules`), where the page draws the turret anim set's mount or hold clip; `'posed'` (the poser fed the turret clip at the seat's steer frame) not built | the page's mount pose, `turretPage.ts` `turretPose` (MAP-10b, research 215 s7); the live nodes `FUN_005abbc0` D:L464672-464803 (§3.6a) | a reading, pending review (HIT-POSE's fold, 2026-11-10): page and room agree (both idle), the drawn mount pose is not judged; settles with the turret clip fed to the poser and its A = B test against the page's mount pose |
| `PRONE_POP_RISE_S_ADAPTATION` (`animator.ts`) | 0.26 s: the prone-pop's rise, the cross-fade from the prone pose into the standing play in place of the get-up clip the pop skips (`stanceButton.ts` `PRONE_POP_ADAPTATION`) | an adaptation, no original: OT.R67 (the owner's word, 2026-10-20), Benny's playtest's 0.26 s (`playtests/prone-pop/client.js`) | an adaptation (OT.R67); since HIT-POSE (§3.6a) the room's animator runs it too, so the room's hit body rises as the page draws it -- listed here since the animator joined the shared sim's closure (`simMap.ts` -> `net/hitPose.ts`) |
| `AIM_FRAME_BODY_PEEK_READING` | (none) | `AimFrame.peek` is the camera's eased value (§3.3) | *note only* (PF.R36's area) |
| `ROOM_LEAN_ORDER_READING` (`net/moverSim.ts`) | `'after'`: a command's lean read after its stance, the page's the same | `FUN_00594cf0` D:L453331-453430 then D:L453431-453458 (211 §2; §3.4) | a reading of the update's order |
| `PEEK_THROW_READING` (`grenade.ts`) | was 0.5 | `GetThrowAnim` D:L441773-441796 (181 §2.10; §3.3) | retired 2026-10-05 (PF-20): state 3 and the lean clip playing, no magnitude |
| `DEATH_NAME_PLACEHOLDER` (`net/deaths.ts`) | was: the crawls in the clips' order | `animset.rdr` GLOBAL (179 §11.2; §4.1) | retired 2026-10-05 (PF-21): Crawl death01 `death_stand_groin02`, Crawl death02 `death_stand_groin01` |
| `LAUNCHER_RAISE_READING` (`equipment.ts`) | the rifle's raise, 1.4155 s (was 1.2388) | `FUN_005a6d30` D:L462097-462133, `FUN_005a6b70` D:L462045-462092 (179 §11.15; §4.2) | resolved 2026-10-05 (PF-21): `launcherRaiseSeconds` / `launcherLowerSeconds` per firearm; the name an alias for the held `main.ts` until its wiring (removed, wave 4, 2026-10-06) |
| `PRONE_ROOT_READING` (`mover.ts`) | was 1.8 | `seal_prone` `skel_root` (180 §1.2; §4.4) | retired 2026-10-05 (PF-21): `PRONE_ROOT` = 555/256 |
| `PRONE_HEIGHT_READING` (`stature.ts`) | 6.0 (was 3) | `FUN_0054aa30` D:L415119-415122 (180 §1.4; §4.5) | resolved 2026-10-05 (PF-21): `PRONE_HEIGHT`, the size class's height; the name an alias for the held `main.ts` until its wiring (removed, wave 4, 2026-10-06) |
| `ROOT_RATE_READING` (`playerCamera.ts`) | 9.92 a second (was 29.9) | `seal_stand2crouch` playback 0.65, 27 keys (180 §1.10; §4.4) | a reading: a fallback with no original counterpart; 180 §1.10's 6.64 leaves out the playback |
| `LANDING_HIT_DRAW_READING` (`mover.ts`) | the command's seq, the living's alone | `FUN_005af590` D:L466658-466669, `FUN_00197740` (180 §1.8; §4.3) | a reading, re-documented by PF-21: a corpse draws none (`Land forward`) |
| `DEATH_LANDING_GETUP_PLACEHOLDER` (`mover.ts`) | true | 180 §1.8 (§4.3) | the page's own (the free walk), re-documented by PF-21; no original counterpart |
| `FLINCH_GATE_READING` (`net/deaths.ts`) | `flinchRefused` | `FUN_005a2690` D:L459887-460017 (179 §11.4; §4.6) | a reading, re-documented by PF-21: owed a read of states 8, 9, 10 by name and of the hang's state |
| `FLINCH_LOOPED_GATE_READING` (`net/deaths.ts`) | `flinchLoopedTop`, `flinchStartRefused` | `FUN_005a2690` D:L460011, D:L460033-460035 (179 §11.4; §4.6) | a reading, pending review (R4P-227, 2026-11-24); an unscored capture (FLINCH-PC3, `agent-mail/evidence/weekend-mega-2026-11-14/shadow/FLINCH-PC3/SUMMARY.md`) agrees: a looped top other than the three idles refuses the start; the port's stand-in the ground state not `idle` with nothing on top, on the floor |
| `FLINCH_MOUNTED_READING` (`net/deaths.ts`) | `Player.mounted` | `FUN_005a2690` D:L460017, D:L460040 (`+0xeb8`; 179 §11.4; §4.6) | a reading, pending review (R4P-227, 2026-11-24); an unscored capture (FLINCH-PC3, `agent-mail/evidence/weekend-mega-2026-11-14/shadow/FLINCH-PC3/SUMMARY.md`) agrees (its leg 5); the mount and dismount edges and the turret anim set (`+0x528`) not built (LATER 1570) |
| `FLINCH_STEP_TOP_READING` (`net/deaths.ts`) | `'the turn in place is a looped top: no flinch'` | `FUN_005a8200` D4:L501048, D4:L501070-501072; the turn's plays D4:L485328-485343, D4:L484861-484877, D4:L484571-484586 (179 §11.4; §4.6) | a reading, pending review (HS-064 part 1, 2026-12-22; was `'the turn in place flinches'`): 0x10, 0x15 and 0x1c are looped on the disc and none of the three idles; the stop after a crouch run (0x11, a one-shot) flinches; owed: capture (a hit during a turn) |
| `FLINCH_STANCE_READING` (`net/deaths.ts`) | the transition's origin under half | `FUN_005a0270` D:L458746-458775 (179 §11.6; §4.7) | a reading, re-documented by PF-21: 0x11 / 0x13 / 0x19 named by their rows; the `+0x1060` bit not built |
| `FLINCH_LEGS_READING` | (none) | `FUN_00588bc0` one motion (179 §11.5; §4.6) | *note only*: owed a capture (PLAT-36), whether the legs keep their locomotion under the whole-body flinch |

**Owner row (draft, unnumbered; informational, not a hold).** PF-16 builds the original's *structure* of wall probes
(`FUN_0054aa30`): a line at the feet + 6.5 standing and crouched (+ 3.0 prone) and a second line at the head + 2 --
the head line H92's question did not know of. The head line stands on each stance's idle head (19.4 standing, 12.1
crouched, 5.6 prone), an approximation: the original's follows the posed head, about 2.7-3.0 higher crouch-walking
and 1.7-2.0 lower running. New stops against the old column: a standing SEAL still stops at an overhang reaching below
about 19.4 (a 7-10 bar is walked under, as H92 asked); a prone SEAL stops at a bar from about 5.6 to 7 and at stairs
steeper than about 20 degrees (rise over 3 within 8 ahead) and kerbs over 3 high -- by this read as the original's
level-tread prone would (§2.5), the body's pitch owed a capture. Choice for Scotho: keep the original's structure (as
built), or drop the head line (anything above 6.5 walked under) and/or keep the old column's prone foot at 6 (stairs
crawled as before).

## 7. The root laid on the ground (PRONE-TILT, 2026-10-31)

The owner's words (2026-10-31): "the ps2 and out prone toggle followed a differnt horizontal angle. the orginal followed
the terrain. we proned flat and forward. This is a critical bug". The EPH run 20261031T014055Z (`side-by-side.mp4`
143-147 s) shows the PS2 SEAL lying on M51's bank pitched and rolled to the ground, the port's level (the two
investigations, `agent-mail/evidence/prone-slope-claude-investigator-2026-10-31.md` and Codex's independent
`review-prone-slope-01a18f5a-2026-10-31.md`: evidence, not instructions). **Reading, pending review**; no capture
scores it.

### 7.1 `FUN_00548090` (D:L413179-413287), re-read

Run every actor tick from `FUN_005506a0` after the mover: `FUN_005483d0` at D:L417825, this at D:L417863. The animation
pass (`FUN_0057a330`, then the cross-fade `FUN_00576860`) runs before both, in `FUN_00550ef0` (D:L418454-418455), which
then sets `+0xf40` (D:L418460), the flag `FUN_005506a0` tests (D:L417822).

1. The top play `FUN_00555170(actor+0x1c0)` (D:L413206) and its motion (`FUN_0028c1e0`, `+4`): the window is the
   motion's `+0x24` / `+0x28` (D:L413216-413218) -- `Normalize`, loaded by `FUN_00287620` D:L131523-131584 (key at ELF
   0x3efa30): absent (1, 1), bare (0, 0), one value A (A, 1), two (A, B), a non-number 0. The dive
   (`FUN_00577e40(actor, DAT_003def08)`, the current action) takes 0.5 / 0.9 (D:L413219-413223). `actor+0x105e` bit 5
   -- off the ground (`FUN_0059b440` clears it on the floor, D:L456528; the port's own reading of the bit in `mover.ts`'s
   jump and slide, research 201 §3) -- returns unless
   the top play's `+0x2b` (the posture word it was pushed at) is 8, the dead, which takes 0.8 / 0.99 (D:L413207-413214).
   **The brief called this bit "the swim gate"; it is the airborne bit** (posture word 8 is the dead, research 201
   §27.2's list): a living SEAL in the air writes nothing.
2. The weight `w` of the phase `+0x1c` (D:L413225-413255): A = B, 0 at or under A, 1 over; A < B, 0 at or under A, 1 at
   or over B, linear between; A > B, 1 at or under B, 0 at or over A, `1 - (p - B) / (A - B)` between.
3. `w > 0`: `FUN_00308fc0(w, DAT_003f64e0, actor+0x410, out)` (D:L413259) -- a component-wise lerp (D:L207390-207417:
   `a` at 0, `b` at 1, else `a(1 - w) + b w`, not normalised) from the reference up (`DAT_003f64e0`, (0, 1, 0) in RAM,
   research 215:864-870; zero in the ELF) toward the floor hit's normal `actor+0x410`; then turned by the conjugate of the actor's
   quaternion `+0x50..+0x5c` (`FUN_00306fd0` with x, y and z negated, D:L413260-413264): the yaw undone.
4. Posture `+0x174` 2 and neither 0x13 nor 0x19 the current action (D:L413265-413266): `FUN_00308fc0(0.2,
   DAT_0066acd0, v, out)` (D:L413267, the call and its `0x3e4ccccd` on the one line); otherwise `v` as it is (the else,
   D:L413269-413273).
5. `FUN_00306d40(q, DAT_003f64e0, out)` (D:L413274; D:L206003-206095): the half vector `h = |u + t|` (`FUN_00309240` is
   an add, D:L207508-207514; `FUN_00309110` normalises, D:L207441-207456), `q = (u x h, u . h)` (`FUN_001bfc78` the VU0
   outer product, D:L40450-40463); `u + t` zero, or `u x h` zero with `u . t < 0`: the half turn (1, 0, 0, 0) for `u`
   up. `t` is not normalised: a short `t` turns less than its angle. `q` is written whole to `*(actor+0x2e8)+0x20..+0x2c`
   (D:L413275-413279) and the root's matrix rebuilt from it with its dirty bit (`FUN_00315790`, D:L413280-413282,
   D:L215052-215060). No clamp, no dt, no turn of the heading: the axis `u x h` is horizontal.

**Where `+0x410` comes from.** `FUN_005b0420` copies the floor pick's record into `+0x400..+0x41c`: the position, `+0xc`,
the normal (the hit's `+0x10..+0x18`) and the owner `+0x1c` (D:L467124-467134) only when `FUN_0059acd0(hit+0x1c)` is 0
(D:L467123); otherwise the position alone, the old normal kept (D:L467136-467140); and on a miss the normal kept
(D:L467049-467070). `FUN_0059acd0` answers 0 for no owner, and otherwise dynamic-casts the owner's `+0x94` node
(`FUN_001821d0(..., 0x65c238, 0x65c220, 0)`, D:L456241-456258) and answers the cast's `+4` -- the type descriptors name, at ELF 0x65c238,
`CSealEx` and, at 0x65c220, `zdb::CNodeEx` (read off `game/overlays/socom2_game.elf` 2026-10-31: each descriptor's first
word points at its name string; `CSealEx`'s next word, 0x65c228, its base). So the normal is held only on a floor owned
by a `CSealEx` whose `+4` is set. The port's floor picks meet only the map's collision polygons -- `groundGrid` is built
from the map's `worldmodel` scene nodes (`collisionOwners`, `@s2u/scene` `grid.ts`) and the moving doors, gates and cranes
among them; no actor is a floor in the port -- so the held branch cannot arise and no reading is named for it (pinned:
every owner of MP2's fixture ground is a `worldmodel` node, `rootTilt.test.ts`). What a `CSealEx` floor is in the
original (another body underfoot) is not read.

The port: `packages/viewer/src/rootTilt.ts` (`tiltWeight`, `shortestArc`, `stepRootTilt`), run once a tick by the
`Walker` after its move (`Walker.tiltTick`: the page's own body and the room's seats alike, one Walker), by the page for
the others' bodies from its own floor (`remotePlayers.ts` `remoteTilt`, on the walker's 60 Hz tick), laid on the
skeleton root after the cross-fade (`animator.ts`, `MoverSnapshot.rootTilt`), and the room's capsules turned with it
(`net/hitVolumes.ts` `bodyVolumes`; `room.ts`'s three hit tests and its rewind's `Past.tilt`).

### 7.2 The windows on the disc

`motion.rdr` (`RUN/READERC.ZAR`, through `motionTable.ts` `MotionEntry.normalize`, all 398 records; pinned in
`motionTable.test.ts`): 345 without (1, 1); 22 bare (0, 0) -- every prone idle, crawl, turn, strafe and lean, the prone
reload, toss and swap, `guard_prone_cover`; `seal_crouch2prone`, `seal_stand2prone`, `seal_p_stand2prone` (0, 1); the
knock's `seal_fallforward01` / `seal_fallbackwards01` (0.55, 0.95) and `seal_landforward01` / `seal_landbackwards01`
(0.5, 0.9); 18 deaths (0.2, 0.8), `guard_restrained_death` (0.3, 0.8), three buddy deaths (0, 0.4), one (0, 0.5);
`seal_buddycarried_pickup` (1, 0.5). No record has one value. `seal_dive2prone` has none (the code's 0.5 / 0.9).
Without a window: every stand and crouch clip, `seal_prone_throwgrenade`, `seal_prone_recoil`, the prone shotgun's pump
and reload. Codex's private list (`prone-slope-01a18f5a-motion-fields.txt`) agrees on every clip it printed.

**Stand and crouch (`STAND_CROUCH_TILT_READING`).** The rule tests no stance but the ease, so a window would tilt a
standing body. None has one: (1, 1) weighs 0 at every phase up to 1, and a play's phase never passes 1 (a loop wraps
below it; a one-shot holds at (n - 1) / n, `FUN_0028c4f0`). By the evidence the standing and crouched body stays level;
the knock's falls and landings and the deaths tilt by their windows (the port's corpses are not given it: a follow-up).

### 7.3 The readings the rule leaves

- (a) `PRONE_TILT_EASE_BASIS_READING` `'root-up'` (**proven** 2026-10-31 by the EPH capture, §7.11). `FUN_005483d0` copies `DAT_0066acd0..d8` from `+0x10..+0x18` of the
  matrix at `+0xc` of the node vtable +0x88 returns (D:L413948-413952). Re-read: the actor's vtable is 0x6691a0
  (D:L419421), and `FUN_00553ea0` stores the node named `skel_root` (ELF 0x65c4c0) at `actor+0x2e8`
  (D:L419599-419607); that slot +0x88 is 0x553db0 (`jr ra; lw v0,0x2e8(a0)`, a load of `actor+0x2e8`; `skel_root` at
  ELF 0x65c4c0) was Codex's ELF read, confirmed at the ELF by the fresh review (2026-10-31). The
  matrix is the root's local one, rebuilt from the root's quaternion by `FUN_00315790` -- so the copy is the root's last
  up, and the prone body eases to the full slope at 0.2 a game frame. The alternative (the animation pass rebuilding the
  root's matrix from the clip's quaternion before the copy: the level up, a fixed 20% tilt) is ruled out by the capture
  (§7.11); the 180's write (D:L439116-439124) rebuilds nothing.
- (b) `STAND_CROUCH_TILT_READING` `'by-span'` (§7.2).
- (d) `ROOT_TILT_UNWRITTEN_READING` `'clip'`. The pose writer `FUN_005777d0` samples every tracked node, the root's
  record marked first (D:L437231-437236, D:L437262-437289), and `FUN_0057a330` writes the root's `+0x20` for the 180
  after the pass (D:L439116-439124): the pass owns the root's rotation each tick, and `FUN_00548090` writes over it only
  when `w > 0` -- it overwrites, it does not compose (`+0x20..+0x2c` stored whole, D:L413275-413279). Every clip's root
  rotation is the identity but `seal_180`'s, `guard_susp_look_back`'s and `seal_walk_alert02`'s (`MOTION_P.ZAR`, 285
  clips track the root; `rootTilt.test.ts`), so on such a tick the body is level -- a prone throw on a slope
  (`seal_prone_throwgrenade`, no window) lies level for its run. Open: whether the pass's pose lands on the node before
  this rule in the same frame; `'held'` keeps the last tilt.
- (c) `TILT_HIT_TEST_READING` `'posed'`: §7.4.
- Not modelled: a fresh looped play's one tick at phase 0 (bare weighs 0 there, D:L413227): the port's ground plays
  carry no phase (`GROUND_PLAY_PHASE`), and the hold's clock is not on the wire, so the page's copies take a hold's
  phase past 0 too. The floor pick's order in the original's frame (`FUN_00550570` D:L417771 calls `FUN_005b0420`) is not
  read: the port picks the floor the tick's move ended on, and only on a tick the rule writes (`w > 0`, the one read of
  `+0x410`, D:L413259; a tick that writes nothing never reads it, so a standing body pays no pick -- the cost fold,
  `rootTilt.test.ts`). The mover's own pick in `slideOrMove` (`mover.ts`, the steep-slide test) is at the tick's start
  position, before the move, so it is not `+0x410`'s post-move record and is not reused. One divergence the laziness
  admits: on a writing tick whose pick misses, the normal kept is the last writing tick's, not the last tick's (a miss
  under feet on the floor does not arise on the maps' walked ground). The tilt changes no movement state: a walker
  with the rule switched off takes the same positions, velocities and postures over 900 ticks on a slope with no wall
  (`rootTilt.test.ts`; since PRONE-TILT-2 (3) the tilt moves a prone body whose low line meets a wall on a slope, §7.8). Whether `FUN_005506a0` runs for a remote actor is not read:
  the page runs the rule for every living SEAL it draws, from its own floor, on the walker's tick (the room's seats are
  Walkers and run it in `tick`), so a body takes the same pose on the page that owns it, in the room, and on the
  others' pages where their floors agree (A = B) -- the room's and a page's Walker on the same commands give the same
  quaternion every command (`match/test/roomProneTilt.test.ts`). The page's copy of another body can differ for a few
  ticks: its ease starts from level when the body is first drawn living, and a hold's clock is not on the wire. That
  moves only what the page aims at (`aimDistance`, `aimBodies`: the aim distance and the target list), never who is hit:
  the room judges hits on its own seat's tilt.

### 7.4 What moves with it

- **The room's capsules** (`TILT_HIT_TEST_READING`): turned by the root's quaternion about the posed root
  (`hitVolumes.ts` `rootPivot`, `tiltBodyPoint`). Facing up a 20-degree slope the prone head capsule's lowest point
  clears the ground by 2.35, where the level one cleared 0.46 (`hitVolumes.test.ts`, MP2's `seal_A_scuba`). The page's
  aim at the others' bodies (`aimDistance`, `aimBodies`) takes the same tilt. The placeholder capsules (no skeleton) and
  the hostages' stay level; the bots' torso aim (`net/botAim.ts`) and their ally ray (`bots/shot.ts`, the placeholder)
  are unchanged.
- **Follow-ups, named and not built here** (each a rule of its own):
  - the prone wall probe through the body's matrix (`PRONE_PROBE_TILT_READING`, `FUN_0054ecd0` D:L416972-417027;
    §2.5): built by PRONE-TILT-2 (3), §7.8;
  - the prone aim limits leaned by the slope (`FUN_00594600` D:L452839-452884): they read the floor normal saved at
    `actor+0x1344..+0x134c`, written by `FUN_0059b440` at D:L456531-456533 (the floor hit's `+0x10..+0x18`) and at the
    body's creation to `DAT_003f64e0` (D:L419834-419835) -- a different field from `+0x410`; built by PRONE-TILT-2 (1),
    §7.6;
  - `PRONE_EYE_TERMS_PLACEHOLDER.groundNormalY` (`cameraRig.ts`) fed the real normal (`FUN_0029ae50` D:L142591-142602):
    built by PRONE-TILT-2 (2), §7.7;
  - the corpses and the knock's falls on their windows (the page's death poses are not the walker's top play): read and
    built by PRONE-TILT-2 (4), §7.9.

### 7.5 What would settle the readings

One PCSX2 / PINE run on the owner's host with the sampler extended to read, each frame, the root quaternion
`*(actor+0x2e8)+0x20..+0x2c`, the floor normal `actor+0x410..+0x418`, `DAT_0066acd0..d8` and the top play's motion id,
through the scripted climb-and-prone on M51's incline, a prone on flat ground, standing still on the incline, and a
prone throw on it: (a) is settled by whether the root's up reaches the slope at 0.2 a frame or holds at a fifth of it;
(b) by whether the standing root's quaternion stays the identity on the incline; (d) by whether the root goes level for
the throw. A shot along a prone body on a slope settles (c).

At the EPH spot (861.78, -122.64, 879.08) the floor the room's map gives is 8.90 degrees off level (normal 0.1409,
0.9880, 0.0639), and a Walker laid prone there settles its root's up on it (`rootTiltDisc.test.ts`, dev-disc).

### 7.6 The prone aim limits lean with the slope (PRONE-TILT-2 (1), 2026-10-31)

**Reading, pending review**; no capture scores it.

`FUN_00594600` (the pitch, D:L452781-452958), prone (`+0x174` 2: `bVar3` clear, D:L452817, D:L452839), turns the model's
forward `DAT_003f6500` ((0, 0, -1) at run time, research 181) by the rotation rows of the actor's matrix
(`*(actor+0x28)`, D:L452840-452865: the facing, yaw only), dots it with the floor normal saved at `actor+0x1344..+0x134c`
(D:L452866-452867), takes `|d|` (`FUN_001b3620`, the sign bit cleared), its `acos` (`FUN_001b38b0` -> `FUN_001aed50`,
fdlibm's `acosf`; 0 at or past 1, pi at or under -1, D:L452868-452877), the term `pi/2 - acos|d|` negated when `d` is over
0 (D:L452878-452881), and adds it to both prone limits (`+0x68` the lower, `+0x64` the upper; D:L452882-452883) before
the stick's step and the return clamp against them. Facing up a 20-degree slope the term is +20 degrees (the pair -20..25
becomes 0..45); facing down it, -20 (-40..5); across it, 0. The recentre mode (`DAT_0066b3d8` 2, D:L452818-452830) takes
the lean too; the port has no recentre mode.

**Where `+0x1344` is written** (the brief's first question). Three writers, no other in the decompilation (every
store at `+0x1344` / `+0x1348` / `+0x134c` and at the words `0x4d1..0x4d3` searched; the slope slide reads it,
D:L417108-417160): the body's creation, `DAT_003f64e0` (up; D:L419834-419836, words
`0x4d1..0x4d3`); and `FUN_0059b440` (D:L456525-456533), which copies the floor record's normal (`hit+0x10..+0x18`) when
the body stands on the floor (`+0x1340` over 0.001, or the feet at or under the floor + the touch distance and not
rising) and `FUN_0059acd0` answers 0 for the floor's owner (D:L456529-456530; research 217 s7.1 for that test) -- outside
the dive (D:L456503). `FUN_0059b440`'s one caller is `FUN_005af930` (D:L466809), each tick, with the record at
`actor+0x400` (D:L466759: the same record `FUN_005b0420` fills, whose `+0x10` is `+0x410`), unless the action is one of
0x2e, 0x2a, `DAT_003dec90`, 0x23, `DAT_003dec80`, 0x2d or the posture word 4 (D:L466760-466788), or `DAT_003deca0`
(D:L466808). So it **updates every grounded tick, prone included**, not only on landing, and holds through the air.
The port already kept its y (`+0x1348`) as the jump's slope test (`Walker.floorNormalY`); PRONE-TILT-2 keeps the whole
vector (`Walker.floorNormal`), written at the same places -- the placing, each ground sub-step's end, the landing -- and
held in the air (`PRONE_AIM_LEAN_READING`: a still body on a moving floor keeps the normal its last step stood on, and the
skipped actions are not mapped to the port's).

The port: `look.ts` `proneAimLean`, added by `net/lookGate.ts` `aimPitchLimitsOf` (prone and not diving:
`Walker.aimProne`) -- the room's gate (`net/moverSim.ts`), the page's gate and camera (`walk.ts`), the forge's NPCs and
the bots' pitch clamp (`match` `bots/matchBots.ts`, "a player's aim limits: a bot asks for no more") make the one call,
so the room and the page lean alike (`match/test/roomProneTilt.test.ts`: the same limits and the same pitch every
command, uphill 0..45, downhill -40..5). Tests: `viewer/test/proneAimLean.test.ts`.

The original has no snap at all: `FUN_00594600` brings a pitch outside the limits back at `param_1 * 0.5` (0.5 rad/s,
D:L452908-452919), whatever moved them, a stance change included. This part isn't published.

**The dive (review F2, LATER 597).** The lean is taken only prone and not diving (`Walker.aimProne`), as the original's
posture word 6 through the dive (`FUN_0057e540` D:L440898) fails `FUN_00594600`'s prone test (D:L452817). But with word 6
the original takes the standing pair (-70..60, D:L452837-452838) and `FUN_0029ae50` the standing eye (D:L142591), where
the port, whose walker is `prone` through the dive, keeps the prone pair (unleaned) and the prone eye -- a gap older than
this branch, filed as LATER 597, not changed here.

Settled by a PINE read of `actor+0x1344..+0x134c` and `ctrl+0x130` (the pitch) prone on M51's incline, facing up, down
and across it, with the stick held up and down: the pitch's stops against the term.

### 7.7 The prone eye takes the saved normal (PRONE-TILT-2 (2), 2026-10-31)

**Reading, pending review.** `FUN_0029ae50` (the view from the head's eye, D:L142565-142624), prone (`+0x174` 2 of the
camera's body `cam+0xbc`, D:L142591), reads the floor normal's y at the body's **`+0x1348`** (D:L142596): the y of the
saved normal `+0x1344..+0x134c` (§7.6) -- not the tilt's `+0x410`. It floors it at 0.5 (D:L142597-142599) and places the
eye `(max(6q, 0) + 1.8) x 2 / n` over the root and `n x 0.7 x -7` ahead (D:L142592-142601). The look term q
(`*(cam+0xb4)+0x24`, D:L142592) was then left a level look, `PRONE_EYE_LOOK_PLACEHOLDER` (0) -- the old
`PRONE_EYE_TERMS_PLACEHOLDER` split, its `groundNormalY` retired (it was 1 because the room's frame carried no normal and
the two had to place the same eye). **Since PRONE_EYE_LOOK (2026-11-23; reading, pending review):** q is the camera's
row 2 y = sin(look DOWN) (r0001 D:L143129-143131's look-at writer negates the forward; r0004 0x29d278-0x29d294; r0004's
`FUN_0029c3e0` reads the same field, 0x29c3e0 by the bytes), floored
by a branch on 6q, so looking down the eye rises and level or up it does not; it is one camera update old (the view reads
the node at r0004 0x29b080, before this update's write at 0x29b114; r0001 D:L142025 -- LATER 1438), and the aim pick
leaves from that raised eye (r0004 0x29b14c jal 0x5b0370 with a1 = cam+0xd8; r0001 D:L142025-142028). The port: page and
room take the same command's pitch (`PRONE_EYE_LOOK_READING`).

The port: `cameraRig.ts` `proneEyeTerms(n)`; the room's frame carries `AimFrame.groundNormalY` (the room's walker's
`floorNormal[1]` after the command), `net/shotCone.ts` `headPoint` takes it, and the
page takes its own walker's for its first-person eye (`walk.ts`). On a 20-degree slope the eye stands
3.831 over the root (3.6 flat) and 4.604 ahead (4.9 flat). The room's head and the page's from the same walker agree every
command (`match/test/roomProneTilt.test.ts`); `viewer/test/proneEyeNormal.test.ts` holds the transcription. The bots' own
eye height (`match` `bots/matchBots.ts` `scopeEyeHeight`, the stance's) reads no normal, as before: their sight is the
port's adaptation, not this view.

### 7.8 The prone low line through the root's tilt (PRONE-TILT-2 (3), 2026-10-31)

**Reading, pending review; this changes movement.** `FUN_0054aa30` (the controlled body's wall segments), prone
(`bVar5`), builds the travel in the body's frame `fStack_190` -- the frame displacement `+0xf44` turned by the conjugate
of the actor's quaternion, its y zeroed, its z set to -1 when it is short or `bVar4`, normalised (D:L415341-415352) -- and for
each low-line segment it casts (the centre, D:L415426-415431; the side and turned lines, D:L415533-416013) calls
`FUN_0054ecd0(root matrix, fStack_190, start, end)` (D:L416972-417027): the segment's length times `fStack_190`
(`FUN_00309180`), turned by the three rotation rows of the matrix at `+0xc` of the node vtable `+0x88` returns
(`skel_root`, §7.3), whose y it returns; the caller adds it to the segment end's y. The start stays at the feet + 3.0
(D:L415231-415233): the line rises `(R d).y` a unit of its length along the travel. The head line (D:L415441-415459)
starts at the posed head + 2 and is not lifted. The matrix read is the one `FUN_00548090` rebuilt at the last tick's end
(the mover runs before the rule, `FUN_005506a0` D:L417825, D:L417863), the same one `PRONE_TILT_EASE_BASIS_READING`
reads.

Settled prone facing up a 20-degree slope, `(R d).y` = sin 20 = 0.342 a unit; the ground rises tan 20 = 0.364, so 8.0 ahead
the line stands 2.82 over the ground (level, 0.09). So a level line stopped a crawl 8 short of any fin taller than 0.09 on
such a slope; the tilted one meets only what stands over about 2.8 (as on flat ground, 3.0). Downhill the line falls 0.342
a unit where the ground falls 0.364.

The port: `mover.ts` `slide` takes `lift = (q d).y` (`rotateByQuat` of the root's last tilt on the travel in the body's
frame, `worldToBody`; 0 under the `'world-up'` basis and when the rule wrote nothing) and casts the line ahead
(`PRONE_FAN_READING`'s 8.0) as a 3D line against each wall's polygon (`rayToWallTilted`), its push the level line's; with
`lift` 0 the old path runs untouched. Kept level, named in `PRONE_PROBE_TILT_READING`: the 3.12 disc (the port's stand-in
for the side lines, which the original lifts too) and the crossing guard. Tests: `wallProbes.test.ts` (a 1.5 fin on the
slope crawled over, a 2.9 fin stops the crawl 8 short, the rule off stops at the 1.5; flat ground as before), the 900-tick
identity re-scoped in `rootTilt.test.ts` (identical with no wall on the slope; with a fin the two part where the line meets
it), and the room against the page (`match/test/roomProneTilt.test.ts`: the same position every command over the fin).

**The bots.** The room's bots are seats whose commands run the same `MoverSim` -> `Walker.tick` -> `slide`
(`match` `bots/matchBots.ts` sends commands; the AI's ground step's deferred floor, `step`'s `deferFloor`, still slides), so
a prone bot on a slope meets walls through the tilted line too. Bots go prone by `chooseBotStance`; a prone bot on level
ground is unchanged (no tilt). No bot-specific path was added.

### 7.9 The knock's falls and the corpses (PRONE-TILT-2 (4), 2026-10-31)

**Reading, pending review.** Who is pushed at posture word 8, the rule's air branch (D:L413207-413214, window 0.8 / 0.99):

- **The knock's falls.** `FUN_005807d0` (D:L442057 on) pushes `Fall forward` / `Fall backwards` (`DAT_003deed0` /
  `DAT_003deed8`, D:L442103-442118) at a posture word set at D:L442094-442102: when the controller (`+0xc0`) is not remote
  (its vtable +0x34, `CRemoteCtrl::IsRemote`, research 193 §9, false, or no controller) 0, or 8 when `+0xe1` bit 4 is
  clear; when it is remote, 8 when the bit is clear, else the caller's word (`FUN_0057e770`
  passes `+0x174`'s low byte, D:L440999). `+0xe1` bit 4 clear is the dead actor (research 225 s6, reviewed; the corpse's
  landing class 3 tests the same bit, D:L466658-466660). So **a dead body's knock fall is pushed at 8, a living one's not**:
  the living knocked body writes nothing in the air (as built by PRONE-TILT), the dead one leans past its fall's phase 0.8.
  (A first draft of this item read the bit the other way; research 114's "a flag set (reCOM `!m_isAlive`)" describes the
  same test from reCOM's side.)
- **The death** pushes its play at 8 (`FUN_005a2490` D:L459804); and `FUN_0059b440` marks a dead body's top at 8 on its
  floor step (D:L456563-456565).
- **The fall's phase.** The port's knock fall runs with no `seconds` (till the landing), and its phase was taken as 0, so
  the 0.8 / 0.99 window never opened. The phase is now its clip's own length (`ACTION_SECONDS`, `Walker.tiltTop` and
  `tiltTopOfSnapshot`'s `seconds`): `seal_fallforward01` 15 keys at playback 2, 1.742 s, so the dead knocked body leans
  from 1.39 s of its flight.

**Does a corpse run the rule at all** (`CORPSE_TILT_READING`)? For: the air branch above exists for the dead's word, the
eighteen death clips carry `Normalize` (0.2, 0.8) and the knock's landings theirs, and `FUN_005af930`'s floor step, which
marks the dead's top at 8, is called from `FUN_00550ef0` (D:L418169) past its state-8 return -- so a dead body whose
`+0x174` is not 8 runs the mover, and `FUN_005506a0` runs the rule. Against, from a point not read: `FUN_00550ef0` clears
`+0xf40` (D:L418070) and returns for state 8 (D:L418112-418114) before setting it (D:L418460); once a dead body's `+0x174`
is 8 neither the pass nor the rule runs and its root holds. The writer of `+0x174` = 8 is not found. Default
`'by-span'`, the walker's `dead` body running the rule as built (the room's dead seat, the page's own); `'level'` the
alternative. The page's death poses for other bodies (`net/deaths.ts`, the animator's) are not the walker's top and stay
level; the page's copies of other bodies run the rule only living (`remotePlayers.ts`), as before -- not built for either
reading.

Tests: `viewer/test/rootTiltKnock.test.ts` (the dead knocked body's air lean by its phase, the living one's none and its
landing's lean, the corpse on its window, the page's snapshot path equal to the walker's for both); the room against the
page for a dead knocked body in the air (`match/test/roomProneTilt.test.ts`).

### 7.10 The hostages and the bots' torso aim (PRONE-TILT-2 (5), 2026-10-31)

**Reading, pending review.**

- **Does `FUN_005506a0` run for a hostage?** Yes, by the class. `FUN_005506a0` is in one vtable only, the actor's at
  0x6691a0 (its slot +0x20, ELF 0x6691c0; the same table copied in the `zsealetc` overlay, read 2026-10-31: no other word
  in the ELF or the overlays holds 0x5506a0), stored by the `CSealEx` constructor `FUN_00553ea0` (D:L419421). A hostage is
  an AI controller on that body (research 189 #1, #12: the SEAL's 26-part skeleton; its body's death `FUN_00547af0`); the
  bodies are made by `FUN_005999e0` -> `FUN_00553ea0` (D:L455567), whose callers include an AI-controller builder
  (`FUN_00599690`, D:L455446-455449). Which builder the hostage's spawn takes is not traced; no other body class holds
  the rule. So the rule runs for it under the same gates (reading).
- **What it writes.** The No_weapon set's clips (`civ_*`, research 189 #13) carry no `Normalize` (`motion.rdr`, pinned in
  `viewer/test/hostageTilt.test.ts`), so a living hostage's weight is 0 and its body lies level -- the port's level hostage
  stands. A prone hostage has no prone clip in its set (the push of a missing motion keeps the prior top,
  `FUN_00588bc0` D:L446077-446094), so it is level too. The exception is the knock (LATER 354): its `GLOBAL` clips are the
  SEAL's -- `Land forward` / `Land backwards` (0.5, 0.9), `Prone cover` bare -- so a knocked hostage's landing leans on a
  slope. Built: the room's `HostageFollow.rootTilt` (its walker's root while `thrown`), the hostage capsules turned by it in
  the room's three hostage hit tests (the round's rewind through `HostagePast.tilt`, the order pick, the live ray), and the
  page's copy tilted while its snapshot carries a knock (`remotePlayers.ts` `escorteeTilts`, the same `remoteTilt`). Room
  and page agree tick for tick on a synthetic slope (`match/test/hostageProneTilt.test.ts`), a get-down (prone) hostage
  included: review F1 found the page easing it (the AI's stance prone) where the room's walker, never prone, wrote the full
  tilt at once; both now take no prone ease (`HOSTAGE_PRONE_TILT_READING` `'unprone'`; `remotePlayers.ts`
  `remoteTiltStep`). Review F2: the room's order pick (`Room.orderPick`) misses a hostage's capsule the tilt swung off the
  ray and meets it level (the same test), so the room's tilt argument is held by a test. A dead hostage's death poses
  (the buddy deaths, windows (0, 0.4) and (0, 0.5)) are the page's and stay level, as every corpse's (§7.9).
- **The bots' torso aim and ally ray.** Neither reads a root matrix in the port. The bots aim at a target's feet plus a
  stance height (`match` `bots/matchBots.ts`: 12 standing, 8 crouched, 3 prone), and their ally ray tests the placeholder
  capsules (`bots/shot.ts` `friendlyOnRay`, `bodyVolumes` with no skeleton: `placeholderVolumes`, no pivot, so a tilt would
  not apply); the forge NPCs' `torsoPoint` (`net/botAim.ts`) is called with no skeleton volumes either. Both are the port's
  bot adaptations, not the original's AI, so the rule does not reach them: unchanged, **no bot-visible change**.

### 7.11 Measured against the original (the EPH pass, 2026-10-31)

**Proven** (capture: the original running in PCSX2, sampled over PINE, unscored; runs 20261031T162022Z, 162058Z, 162130Z, 162310Z; `agent-mail/evidence/eph-tilt-measured-2026-10-31/FINDINGS.md` Q2). The settling prone body's root
on M51's incline closes 0.200 ± 0.0005 of the remaining angle a guest frame (`ease2.py`'s three-decimal figures; n = 4 runs × 13 frames after the transition, 52 frames, every one 0.200; re-derived 2026-10-31 by the implementer and the reviewer) (1/30 s), exponentially, after the `Stand ->
Prone` transition (0x19) ends, in all four runs, to the full slope (tiltOverSlope 1.00): so `PRONE_TILT_EASE_BASIS_READING`
`'root-up'` and the 0.2 (`0x3e4ccccd`, D:L413267) are the original's, and the rule runs once a game frame -- `FUN_005506a0`
calls `FUN_00548090` once an actor tick (D:L417863). The port stepped it every 60 Hz walk tick and eased twice as fast; it
now steps on a `GameFrameAccumulator` (`mover.ts` `Walker.tiltClock`, reset at the placing; `remotePlayers.ts`
`remoteTilt` on `GAME_FRAME_DT`; the room's hostage walker and the knock through the same `Walker.tick`), the 0.2 kept
(`rootTilt.test.ts`: 29 or 30 steps a second, each 0.8 of the last). The PS2's "5 s settle" in the run's report is the
analyser's (it keeps the first read of each guest frame, often before the write); on the last read it settles within a
degree in 0.87-0.90 s.
What holds it: no harness spec or golden trace holds it yet -- `rootTilt.test.ts` and `remoteTiltClock.test.ts` hold the transcription.

**The two clocks' boundaries** (review F5). `Walker.tiltClock`'s game-frame boundary is set at the placing, the air's
`airClock` at each take-off, so during a knock's flight the rule can read the airborne flag and the fall's phase one
60 Hz tick off the flight's own frames. The page and the room run the same walker and agree; no code change.

**The pitch is not a sign error** (FINDINGS Q1). The two sides lay on different floor triangles (the page's slide crossed
a crease at z 858.7); on the shared triangle the root quaternions agree exactly (x / z 0.37257 both sides), and the
quaternion convention reads right (tiltUpNormal 0.00). **Untested: the actor-frame turn's direction** (`worldToBody`'s
sign, `FUN_00306fd0` with the conjugate, D:L413260-413264): every run faced yaw 180, a half turn that is its own
inverse. A run at yaw 90 or 270 with both sides on one triangle settles it.

**Cost.** The game-frame step halves the rule's calls; f9's bot check measured the room's `room.step` at +6-8% with the
tilt before it (recorded here as the figure the gameplay lane was given, not re-measured on this branch).
