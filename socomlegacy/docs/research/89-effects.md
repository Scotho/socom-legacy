# 89 — The gunplay's effects: the zAnim effect commands, the casing, the particles, the impacts and the marks (2026-09-28)

The EFFECTS workstream of the walk mode (the owner: "1:1 feel of SOCOM 2"). Everything a round shows around the
rifle: the muzzle effect a weapon record names (`FireAnimName`), the ejected casing, the smoke, the bullet's impact
per surface and its mark. Read-only on the disc (`game/disc/RUN/`, the owner's extraction under `socomlegacy/public/maps/RUN`)
and on the decomp (`game/analysis/socom2_game.elf.decomp.c`, cited as `decomp <line>` with the `FUN_` address);
reCOM (`research/recom/src/gamez/zAnim/zanim.h`) for the structures' names. No game run. The disc bytes stay out of
the tree; `npx tsx tools/dump-effects.ts MP2 <animation> [--mission] [--decoded]` prints what this note reads.

## 0. The answers

- **The command numbers are the registration order** (§1). `FUN_0025bc20` (decomp 106863) registers the zAnim base
  set one command after another; a command's number in the data is its place, from 1: `IF` 2 … `OBJECT_MOTION` 21,
  `OBJECT_MOTION_FROM_TO` 22, `PARTICLE_SOURCE` 27, `SOUND` 30, `LIGHT` 32, `CALL_ANIMATION` 45, `STOP_SEQUENCE` 51;
  `VALVE` (61) comes from a later module. SOCOM 1's numbers (reCOM's `DATATYPE_*`) are not these.
- **The M4A1 SD's round** (§4): `muzzle_m4SD` calls `shell_eject` and `shell_smoke_med` -- no flash. The casing flies
  to the rifle's right and up at 25-35 units a second (LATER 1952 M2: 18.6-26.1 before 2026-12-02), falls at -98, tumbles, bounces on the hull by its
  material's coefficient with its material's sound (`.BUL_CASE_METAL` on metal …), and **vanishes at rest or at 1.2 s**.
  At most four casings at once take the bouncing flight (the `bullet_ejecting` valve); the rest fly 0.7 s through
  everything. In the aim view (`muzzle_m4SD_zoom`) the casing is `shell_eject_first_person`, **hidden** (it still
  bounces and sounds).
- **The smoke is switched off** (§3). `shell_smoke_med` -- the rifles' and pistols' muzzle smoke -- carries a whole
  particle configuration with flag A `0x1` set and `0x2` clear: "set the source's state to off". It never emits.
  The retail game draws no smoke from the M4A1 SD; the viewer draws none either. `shell_smoke_big` (the shotgun's) is on.
- **The M4A1's flash** (§4): `flash_fire_hider` shows the `muzzle_flash_hider` model at the muzzle along the barrel,
  turned about the barrel by one of eight angles, scaled from 0.1 to 0.9-1.3 over 0.05 s, gone a frame later; a
  dynamic light beside it. **No tracer** for the M4A1 SD: tracers are every fourth round of the SMGs, rifles and MGs,
  the suppressed ones excluded (§4).
- **The impacts are the map's** (§5). A bullet's hit plays `<HitAnimName>_<material>` -- `bullet_hit_metal_thick`,
  `bullet_hit_stone` … -- which live in each map's **`MZANIM.ZAR`** (only the glass ones are in `CZANIM`): sparks and a
  flame linger on metal, dust spurts and spinning chunks on stone, dirt and gravel, a splash and a ring on water, each
  with its sound (`.BUL_METAL`, `.BUL_STONE` …). No C code draws an impact.
- **The marks are per material with no default** (§5): the weapon's `DecalSet` row for the polygon's material, none
  when the material has no row (METAL_GRATE, GRAVEL, WATER, MUD, LEAVES …); square to the round, projected along it onto
  the surface, no turn; 150 kept, oldest recycled; no fade. A polygon whose material byte is 0 takes the map's
  `DefaultMaterial` (Frostfire `METAL_THICK`).
- **A mark is as dark as the wall under it** (§13). The game draws a mark with the world vertices' own colours: the GS
  modulates its texel by the wall's baked light. The viewer drew the bitmap bare (texel x 1.0) on walls lit at
  0.1-0.5 of unity, so its marks were light grey smudges, two to eight times lighter than the game's.

## 1. The zAnim command set

**Numbering** (`FUN_0025bc20`, decomp 106863-106924; `FUN_0026a8e0(0x414bb0, name, parser, begin, tick, end)`):

| # | name | begin / tick | # | name | begin / tick |
|---|---|---|---|---|---|
| 1 | QUAD_ALIGN | – / 0x2679e0 | 19 | OBJECT_ROTATE_STATE | – / 0x263730 |
| 2 | IF | – / 0x25e7a0 | 20 | OBJECT_AIM | 0x2634a0 / 0x2633a0 |
| 3 | ELSEIF | – / 0x25e6d0 | 21 | OBJECT_MOTION | 0x262690 / 0x261370 |
| 4 | ELSE | – / 0x25e6d0 | 22 | OBJECT_MOTION_FROM_TO | 0x25fe70 / 0x25f9b0 |
| 5 | ENDIF | – / 0x25e6a0 | 25 | OBJECT_OPACITY_FROM_TO | 0x25f960 / 0x25f880 |
| 9 | RANGE_TEST | – / 0x25de90 | 27 | PARTICLE_SOURCE | – / 0x266830 |
| 10 | RANDOM_WEIGHT | – / 0x25dcf0 | 30 | SOUND | – / 0x2659c0 |
| 11 | FAIL | – / 0x25dce0 | 32 | LIGHT | – / 0x264cb0 |
| 14 | LOOP | – / 0x25ede0 | 43 | EXPRESSION | – |
| 15 | WAIT | 0x25ed50 / 0x25ec50 | 45 | CALL_ANIMATION | 0x25d5c0 / 0x25d550 |
| 17 | OBJECT_ACTIVE_STATE | – / 0x263aa0 | 51 | STOP_SEQUENCE | – / 0x25d230 |
| 18 | OBJECT_TRANSLATE_STATE | – / 0x263890 | 61 | VALVE | – / 0x353d00 |

The full list is `ZANIM_COMMAND_NAMES` in `@s2u/scene`'s `effects.ts`. 59-60 are `RESET_BODY_PARTS` and
`BODY_FALL_ON_MATERIAL_SOUND` (`FUN_0059ac60`), 61-63 `VALVE`, `VBIT`, `VWATCH` (`FUN_00354470`, decomp 252347).

**Control flow.**
- `IF`/`ELSEIF` carry a u32 count, then their conditions as whole sub-commands.
- `RANDOM_WEIGHT` holds when `rand()·2⁻³¹ <= p` (the f32 at +4; decomp 107783). The flash's eight turns chain them at
  1/8, 1/7, 1/6, 1/5, 1/4: each branch one eighth.
- `RANGE_TEST` compares the squared distance between two points against +0x24 (flags 0x40-0x800 pick the
  comparison, 0x100 "farther than"; decomp 107820). The whole decode (0x40 `<`, 0x80 `<=`, 0x100 `>`, 0x200 `>=`, 0x400
  `==`, 0x800 `!=`; the points by 0x01-0x20) and `bullet_hit_person`'s close and far blood: research 238 §8 (2026-10-07).
- `VALVE` (tick `FUN_00353fd0`, decomp 252128): a valve reference (+4; flag 2 at +13 makes it a name index), an
  operand (+8) and an operation (+12): 0 true, 1 !=, 2 ==, 3 >, 4 <, 5 >=, 6 <=, 0x0b set, 0x0c add, 0x0d subtract
  (floored at 0), 0x0e multiply.
- `WAIT` (begin `FUN_0025ed50`): seconds in the f32 at +8, or frames with flag 0x10; flag 0x20 adds a random range; its
  tick and the shared runner's form: §1.1 (LATER 1426).
- `LOOP` (`FUN_0025ede0`): back to the sequence's start until a count (flag 1; -1 never) or a time (flag 2).
- `FAIL` returns 0 from its tick, which stops the animation.
- A sequence's word (`_zsequence`): bits 1-7 its activation. 1 runs at the start. 2 is the activation gate
  `Anim_Params`' second offset names (`FUN_002734b0`, decomp 120743): `shell_eject`'s is "if the camera is more than
  100 units from the caller, FAIL", so no casing is thrown out of sight.

### 1.1 The WAIT's tick in the shared runner (LATER 1426, 2026-11-23; reading, pending review)

The shared program runner (viewer `effectRunner.ts`; effects, the world's programs, the doors, the gates, the Forge's
wait ops) took the WAIT in the original's form. Sources (two non-author reads of r0004 -- the lever-timing review's and
seat-kill's, pilot/kill/keyjob-later1426-wait-read.md -- and research 106's of r0001, which agree):

- **r0004:** the WAIT's tick 0x25f7c0-0x25f8bc, its begin 0x25f8c0-0x25f948, its registration 0x25c4b8-0x25c4dc; the
  dispatcher 0x26b2b0 (0x26b32c-0x26b3c0) begins a command and calls its tick in the same call, with the dt the stepper
  still holds; the stepper 0x26a970 (0x26aad8-0x26abe8); LOOP 0x25f950 and END_WHILE 0x25f170 end their tick.
- **r0001:** the begin `FUN_0025ed50` D:L108436-108447; the dispatcher `FUN_0026a6e0` D:L115199-115211; the stepper
  `FUN_00269da0` D:L114884-114903; the tick at 0x25ec50-0x25ed4c, by address only (the export holds no function there;
  research 106 calls it `zAnimWaitTick`, the menus' copy `ui/src/zanimRuntime.ts`).
- **The rule.** Timed (flag 8): held while dt + elapsed <= seconds -- equality holds -- the whole dt spent; once past,
  done with dt - max(0, seconds - elapsed) handed on to the next command in the same tick. Counted (flag 0x10): the
  begin zeroes the count, each tick adds one (the begin's tick the first), done once the count passes its limit; dt is
  never touched. Random (flag 0x20): base + range x one draw at the begin, as before.
- **What changed in the port** (the read's D1-D3): the begin now ticks in its own call (it accrued nothing before); the
  leftover is handed on (it was dropped); equality holds (a 1e-9 slack ended it); a counted wait leaves dt whole.
- **The arithmetic** (`WAIT_EQUALITY_HOLD_READING`, §16): a compensated (Neumaier) sum in double, held while
  elapsed + dt <= seconds + 1e-9. Measured over the disc's 256 non-looping plain WAIT sequences against the original's
  rule in exact rational arithmetic on the stored f32 seconds (each chain ends on floor(60 x the sum) + 1 on the room's
  grid): 256 of 256 (`effectWaitCensus.devdisc.test.ts`). The margin sits ~1,300x above the sum's largest error (7.4e-13,
  MP62 `destroy_strike_1`'s 961 ticks, the first 16 s WAIT; sequence #0 as a whole ends on tick 1081) and ~6x under the
  smallest stored gap below a k/60 (5.96e-9 over every timed WAIT value on the disc, the 0.35 s wait). The port holds
  one tick past the original if the exact sum lands in (s, s+1e-9]; the 6x margin was measured on the PLAIN chains,
  and the 1,137 non-plain sequences (a host's timed command sets the phase) are not covered by the census.
  **Refused, measured:** the f32 sum and compare (98 later / 130 same / 28 earlier against the port before; ~61% of
  the k/60 waits ended at tick k, before the original could); a plain double sum with a 1e-6 margin (243 of 256: 13
  stored values just below a k/60 -- `cigarette_flame`'s 0.35 s, `vomits`' 0.45 s, the impacts' 2.1 and 3.1 s, the
  bases' destruction -- held as equality, a tick late). Against the port before, the 256 end 168 later, 70 the same,
  18 earlier (information).
- **The counted wait's frame** (`COUNTED_WAIT_FRAME_READING`, §16): the original's game frame, by the owner's ruling
  H494 (2026-12-13, R2503: "scripted WAIT timing in the ORIGINAL's game frames"; built 2026-12-14; reading, pending
  review). Before it the port counted its own tick (1/60 s in the room, the display's frame on the page: 100 frames
  1.67 s in the room, a two-frame muzzle flash 14 ms on a 144 Hz page). Now the begin's tick is the first (as the
  original's begin zeroes the count and its tick adds the first) and each game frame (`GAME_FRAME_DT`, 525/15734 s) of
  the runner's time after it adds one, through `@s2u/scene`'s `GameFrameAccumulator` (a frame due on its boundary
  counted; at most `GAME_FRAME_MAX_STEPS` a tick, a stall stretched as the console stretches a frame); dt untouched. On
  the game frame's grid it ends N ticks after its begin, as the original; at 60 Hz 100 frames end on tick 201 (200.2
  ticks, 3.34 s). The reading left is the begin's alignment (the original's begin falls on its frame grid, the port's
  within its tick). The sources of the count: the begin zeroes it (`FUN_0025ed50` D:L108436-108438; r0004
  `FUN_0025f8c0` D4:L114865-114867); the tick adds one and passes on a count strictly greater than the limit at r0004
  0x25f868-0x25f8b0 (r0001 0x25ecf8-0x25ed44), read from the ELF's bytes (pilot/kill/keyjob-later1426-wait-read.md):
  neither decompiled export holds a function there (r0001's text runs `FUN_0025e960`, the IF's evaluator, to
  D:L108428, then `FUN_0025ed50` at D:L108430; r0004's `FUN_0025f4d0` to D4:L114855, then `FUN_0025f8c0` at
  D4:L114857). Reach (a census of every map file's `CZANIM` / `MZANIM`, 2026-12-14): 1,705 counted WAITs in 228
  distinct sequences -- 1,088 in the common effects (`CZANIM`, the pages' alone: the room's world skips the effects),
  617 in the maps' own sets: the muzzle flashes, fire flashes and streaks (1-2 frames), impacts and grenades (2-5), the
  campaign maps' objective and tutorial markers (1), MP1's `toilet_flypart` and MP9's `bbox_part_fly` /
  `gcrate_part_fly` (100 and 80), M62's flood bezels, M83's monitors. **The room** (corrected 2026-12-14, the review:
  the first wording named only the gate and crane runners) runs the shared runner in its doors (`DoorSet`), its world
  (`WorldState`, `skip_effects` reading 1) and its lever gates (`GateSet`); its cranes read their programs unrun. On
  the multiplayer maps through the room's loader: no counted WAIT in a door, lever or crane program; the world can
  reach 18 (MP1's `toilet_flypart1/2`, MP6's `gastank_explode`, MP62's `destroy_aklite`, MP7's `destroy_lamp`,
  `shoot_firepit` and `stick_hit1-3`, MP73's `blowout_fire1/2`, MP9's `bbox_part_fly` and `gcrate_part_fly`), through a
  death or a CALL from one, never an action -- by program identity: a CALL takes the first program of its name, a death
  its own bound program (MP7 holds two definitions of each table program; MP9 nine of `bbox_destroy`). *(Corrected
  2026-12-14 on the review's findings: the first census kept the last program of a name and took every reached WAIT as
  started.)* Whether one STARTS in the room: the room's host draws 0.5 for a run that is not an autostart (`WorldState`'s
  `sceneHost.random`) and an IF's `RANDOM_WEIGHT` holds at a draw at or under its p (`EffectRun.holds`), so MP1's four
  `toilet_flypart` WAITs (100 and 80 frames, under p 0.25) NEVER start there -- the room's part runs end at tick 121, on
  their own 1 s wait and 1 s fade -- nor do MP9's two 80-frame ones (p 0.25); MP9's `bbox_part_fly` and
  `gcrate_part_fly` 100-frame WAITs (p 0.5) do: 3.35 s (tick 201) where they ran 1.67 s. Every one of the 18 is the last
  command of its sequence and holds only the particle source before it: no node, valve, weapon or call waits on one (the
  parts' throw, fade and switch-off are their own sequences), so nothing a player can hit or stand on moves by it. What
  lengthens is the run's life, which the room reads only through the instance limit a CALL meets
  (`WorldState.instanceFree`, asked by `callAnimation` alone; a death's own run meets none): MP6's `gastank_explode` and
  MP73's `blowout_fire1/2` (limit 1) refuse a second CALL inside the run for N game frames, the original's, where it was
  N room ticks (`blowout_fire1`: 9 room ticks, was 4); MP7's `destroy_lamp` invalidates itself before its WAIT, so a
  second start is refused for the round either way. Held by viewer `test/effectRunnerWait.test.ts` (unit tests) and match
  `test/countedWaitRoom.devdisc.test.ts` (dev disc: the census and the room host's gate on MP1's and MP9's deaths).
- **Consequences:** the lever's slide moves from room tick 51 to 50 (0.833 s, inside the capture LEVER-1381-PC3b's
  0.817-0.834 s; research 174 s5); a timed command after a WAIT begins with the leftover (MP62 `on_lablights`).
- **Out of this row:** the dt <= 0 rule (the timeless bit, header bit 17: a reader change); WAIT flags 2 and 4 (on no
  disc command); the 63 of the 80 looping WAIT sequences that never repeat in the port (LATER 1435; since LATER 2025 (2)
  a conditional WHILE enters while its condition holds, `FUN_0025e630`, and the 63 stand because their hosts answer every
  test false); the runners that are not this one (the menus' runtime already has the form; `uiScript.ts`, the
  round's cues, the sound delays).

**The context** (`FUN_00272bb0`, typed arguments; `FUN_00272720` reads them):
- Type 3 is the caller's node: the commands' node byte 0xFA (-6). 0xF9 (-7) is the animation's own instance (its root
  model, copied per play: `create_instance`, `Anim_Params` flags bit 7).
- Type 5 is a position, 6 a velocity, 7 a direction.
- Type 2 is the animation's root node (2026-12-13; reading, pending review; research 91 section 23.2): `FUN_00272c30`
  hands the node to `FUN_00270460` (D:L120442-120465), which puts it in the animation's root slot (D:L118724), and a
  named node is then found under it first; the world after only where the reference's search mode (bits 19-21) is not
  1, or the animation has no root reference (D:L118199-118203; PR 1103's review, 2026-12-14). A body's clip callback
  starts its animation so (`FUN_0028c9e0` D:L134436); a node that goes stops the animations using it (`FUN_00270570`).
- The round's muzzle animation (`FUN_005c5340`, decomp 479430-479480) gets
  `(3, the weapon's node, 5, firepoint+0x30, 6, the fire direction)`. `firepoint+0x30` is the firepoint's place in the
  weapon: `OBJECT_TRANSLATE_STATE` with flag 2 adds it and carries it through the reference node's matrix
  (`FUN_00310980`), which puts the flash at the muzzle.
- A hit (`FUN_003c8920`, decomp 319339) gets `(5, the hit, 7, the surface normal, 6, the round's velocity)`.

**Node state.**
- `OBJECT_ACTIVE_STATE` (+4 u16 1 shows, else hides; node u16 +6).
- `OBJECT_TRANSLATE_STATE` / `OBJECT_ROTATE_STATE`: node +6, reference node +7 (whose world place or rotation the node
  takes), flags +4 (1 set, 2 add, 4 keep), xyz or euler at +8.
- `OBJECT_MOTION_FROM_TO` as the flashes use it (flags 0x300): the time at +0x34, from at +0x38, to at +0x44, the rate
  at +0x50. On all three of `flash_fire_hider`'s the rate is exactly (to − from) / time, which pins the reading.
- `LIGHT`: an RGB in 0..255 at +0x20 and a radius at +0x2c (`zoom_flash_fire`'s muzzle light: 204, 173, 120; 51.2).
- `CALL_ANIMATION`: the name index in the byte at +7.
- `SOUND`: the name index in the u16 at +6 (research 81 §6).

## 2. `OBJECT_MOTION` (21): the thrown node

Begin `FUN_00262690` (decomp 110463), tick `FUN_00261370` (decomp 109820). Offsets from the command's start.

| Off | Type | Meaning |
|---|---|---|
| +4 | u32 | flags (below) |
| +8 | u8 | the node moved (0xF9 the instance, 0xFA the caller) |
| +9 | u8 | the launch frame's node; 0 the world |
| +0xa / +0xb | u8 | a sequence / sound name index for a bounce whose material names none |
| +0xc | f32 | the impact speed at full volume (0: always full) |
| +0x10 | f32 | gravity scale, times the main gravity (-98: `Anim_Main_Params`, 77 §9) |
| +0x14 | f32 | the terminal-velocity k (flag 0x2) |
| +0x18 | f32 | times the caller's velocity (type 6, flag 0x800) |
| +0x1d / +0x1e | s8 / s16 | the material table's count and self-relative offset (12 bytes an entry) |
| +0x20 / +0x22 | s16 | block A `[azimuth°, zenith°, speed, accel]`, block B their random ranges |
| +0x24 / +0x30 | f32×3 | the fixed launch's own velocity / acceleration (flag 0x8; below) |
| +0x54 | f32×3 | the stored launch direction |
| +0x60 | f32 | the default bounce coefficient |
| +0x64 | f32 | the ground tolerance, a fraction of the object's height |
| +0x74 / +0x76 / +0x78 / +0x7a | s16 | the tumble block, the angular velocity block, the scale-rate block, an extra random block |
| +0x7c | f32 | lifetime, seconds (flag 0x1) |

Flags: 0x1 lifetime, 0x2 terminal velocity, 0x8 fixed launch, 0x10 random launch, 0x20 impact sound, 0x40 floor probe,
0x80 swept line probe, 0x100 angular velocity, 0x200 roll, 0x400 tumble, 0x800 add the caller's velocity, 0x1000 /
0x2000 the direction from the caller's type 7 / 6.

**LATER 1952's launch** (r0004 begin `FUN_00263200`, tick `FUN_00261ee0`, = r0001's above with the addresses masked;
reading, pending review; `effectMotion.ts` `fixedVelocity` / `fixedAccel` / `extra` / `sequence`, flown by
`launchMotion` since batch 2; the +0xa sequence not yet started):
- A fixed launch (0x8) copies +0x24 / +0x30 to v / a (D4:L117346-117347); they are first overwritten with a frame node
  at +9 (+0x54 rotated into its world frame and normalised, times block A's speed / acceleration, plus the +0x7a block's
  direction and amounts when there is one: D4:L117092-117153), under 0x1000 (the caller's type-7 vector,
  D4:L117282-117344) and under 0x2000 / 0x4000 (type 6, 0x4000 composing type 7: D4:L117157-117279). On MP2's
  `FRAG_sparks` (frame 0) the file's +0x30 is +0x54 times block A's acceleration and +0x24 is 0
  (`test/golden/effectsFrostfire.json`), so flying the file's bytes changed no number there. The 0x1000 / 0x2000 /
  0x4000 branches skip the framed one (D4:L117093-117094); the page does not build the caller's type-6 / type-7
  vectors and flies the file's bytes there (`MOTION_CALLER_DIRECTION_PLACEHOLDER`, research 101 DEBRIS-2A): no
  command 21 of the census's 648 over 33 maps and none of MP2's pinned effects carries those flags. The census's 27
  frame-0 fixed launches (MP6's cups, plates, ashtrays and lights, MP7 / MP12's dishes and spinners, M62's
  `destroy_plane`, MP73's `tower_fall`) are faded by the world today, not flown (`worldState.ts` 'motion'), so the
  change reaches them with the map debris (LATER 1952 batch 5).
- The +0x7a block, when its s16 is > 0: four bases `[azimuth°, zenith°, speed, accel]` at +0, their ranges at +0x10,
  drawn before every other draw (D4:L117076-117089). None of MP2's pinned programs has one.
- +0xa: a bounce whose material entry names no sequence starts this one (D4:L116747-116750), through `FUN_0026fc70`,
  the lookup the entry's own sequence (bits 18-25) takes. The decompiler drops that call's second argument here; the
  byte as the index is read from the gate (D4:L116748) and the explicit two-argument call at D4:L115589.

**The launch.**
- The direction is `FUN_0025cb00` (decomp 107097): `(−sin az·(1−|e|), e, −cos az·(1−|e|))` with `e = zenith/90`,
  **not normalised** -- but with a frame node at +9 (the casing's is its caller, -6) `FUN_00269d40` turns it by that
  node's world matrix and normalises it (D4:L120856-120891, through `FUN_003264b0`; LATER 1952 M2, reading, pending
  review), so the casing leaves at block A's 25-35 units a second; only a frame-0 random launch keeps the length.
- The velocity is that direction times the speed (with the +0x7a block: the direction plus its direction, the speed
  plus its speed, D4:L117385-117421), plus the caller's velocity times +0x18. Gravity (+0x10 times the main gravity)
  joins the acceleration only under flag 0x2 (D4:L117426-117429; M1). A fixed launch (0x8) with frame 0 flies the
  file's own +0x24 / +0x30 (M3; above).
- A material entry is a u32 code, then the reference speed at +4 and the bounce coefficient at +8. The code: bit 0
  uses the reference speed, bit 1 the bounce coefficient; bits 2-9 the material, bits 10-17 the sound's name index,
  bits 18-25 a sequence's. The first match wins.

**The tick.**
- The step is explicit Euler: the position moves `v·dt`, then `v += a·dt`. While falling with flag 0x2, `v.y`'s step
  is scaled by the terminal table `1 − (e^(x) − 1)/(e^10 − 1)`, `x = 0.25·clamp(int(40·v.y·k), 0, 40)`.
- **As r0004 ticks it** (`FUN_00261ee0`; LATER 1952 batch 3, reading, pending review): while more than 0.01 s is left
  (D4:L116475) a pass runs the floor probe when 0x40 is set, the stored `v.y` is below 0 and the line probe is not
  preferred -- it is preferred with 0x80 when the displacement rises, moves mostly sideways (`d.y² < d.x² + d.z²`) or
  sideways more than `√0.1` (D4:L116479-116483). Then, with 0x80, the line probe runs whatever was chosen -- after a
  floor bounce too -- unless the floor probe ended the pass (no floor, a non-colliding material, or not reached) or the
  command is done (D4:L116615); a lifetime-clipped tick still probes the floor but not the line. A pass where neither
  ran ends the loop.
- The floor probe (0x40) reflects `v` and scales it by `1 − (1 − e)|v̂·n|` (`e ≥ 1`: a factor the decompilation loses,
  D4:L116572-116577; `MOTION_FLOOR_BOUNCE_E_GE_1_PLACEHOLDER`), puts the object at the hit plus the tolerance, then
  sets `a.y` back to gravity and the velocity step's time to the time left. Found below the floor, it is put on it plus
  the tolerance and done (D4:L116527-116539).
- **How far it looks for the floor** (2026-12-22, a review of the Ruins' tower; reading, pending review): the whole column.
  `FUN_002a43b0` -> `FUN_0033b5e0` -> `FUN_002f18d0` casts from +50000 to -50000 at the object's x and z
  (D4:L196302-196309) and `FUN_002f1b30` keeps the highest hit at or below its place plus half its height
  (D4:L196371-196388). None: the lowest hit of the column (`FUN_0033b4b0` D4:L241094-241114, called with a place 100 higher
  but reading only its x and z; D4:L116493-116514), so an object under every floor is put on the lowest one. That pick
  passes over an owner whose +0xa1 bit 2 is set; the page's hull has no such mark. Before both, the AI map's cell may
  answer: `MOTION_FLOOR_AI_MAP_PLACEHOLDER`. Until this date the page looked 1 unit plus one tick's fall below, so a piece
  whose tolerance is more than that (the Ruins' tower's 4.2 to 4.5) met the floor late, was lifted to its tolerance and
  bounced on the spot until its lifetime ended.
- **A fast screen** (2026-12-22; a browser adaptation, `PROBE_TICK_ADAPTATION`). The probes run only while more than 0.01 s of the
  tick is left (D4:L116475), and a frame of a screen of 100 or more a second is shorter, so a piece there met no floor or wall
  and fell for its whole lifetime: casings too. A probing motion now saves such frames up and steps once they come to more
  than 0.01 s; no time is lost. At 99 frames a second or fewer nothing changes. At 144 it moves every second picture, at 240 every
  third.
- The line probe (0x80) reflects `v` and scales it by `e`, backs off half the height along the way, and rests when the
  surface's `n.y > 0.3`, the `v.y` BEFORE the bounce is at most 0 and the new speed is under `0.08·|a|`
  (D4:L116694-116700); a bounce on such ground that does not rest resets `a.y` and the step time as the floor does
  (D4:L116711-116715); a wall changes neither.
- A material with no entry keeps the tick's last entry of its kind (D4:L116550, L116649); `e` is the entry's (bit 1)
  or the default at +0x60.
- **One event a tick** (D4:L116743-116781), at the final place, from the last floor bounce's entry else the last line
  bounce's: the entry's sequence or the default at +0xa starts whether or not 0x20 is set (the page does not start it
  yet: no casing has one; LATER 1952 batch 5); with 0x20 the entry's sound or the default at +0xb at volume
  `min(1, speed/ref)` (ref the entry's, bit 0, else +0xc; full at 0 or below), `speed` the speed before the last
  bounce. Before batch 3 the page played a sound at each bounce, at the hit.
- The command is done when the lifetime runs out, when a bounce leaves the speed under `0.08·|a|` (7.84 at -98), or
  when the object is found below the floor.
- **The rotation** (LATER 1952 batch 4, reading, pending review): the euler angles at +0x68 start as the command's own
  bytes -- begin seeds them from the node's rotation only under 0x100 (`FUN_00332c40`, D4:L117431-117435) -- and the
  tick writes them to the node only under roll or tumble (`FUN_00332d00`, D4:L116819, L116831): a plain flight keeps the
  node's rotation. The angles are three's YXZ: the write builds its matrix by `FUN_00325760` (D4:L227825-227857) and the
  seed reads them back by its inverse `FUN_003253c0` (D4:L227664). The block runs after the flight and whether or not anything launched (D4:L116798-116833). Roll
  (0x200): `euler += rate·(d.z, 0, −d.x)`, `d` the tick's final displacement (0 at rest), no dt, no acceleration
  (D4:L116813-116820). Tumble (0x400): `euler += dt·rate·(n̂z, 0, −n̂x)` on the stepped velocity, then the rate gains its
  acceleration. Both read the current rate, which begin sets from the block's first float under either flag
  (D4:L117436-117439). Before batch 4 the page started the euler at 0, wrote it on every flight and had no roll. The
  command's own bytes are right for a first run only: the tick turns +0x68 in the block itself, and a run is a pooled
  instance (reused as it stands, or cloned from a busy one's live bytes: batch 5b's read), so a re-run starts where the
  last left it (`MOTION_RERUN_EULER_PLACEHOLDER`). An effect run's flight does not turn its 0x100 spin
  (`EFFECT_RUN_SPIN_PLACEHOLDER`; the world's runs do, `spinBegin`). The frozen Xbox page (`xboxPrototype/walkingEffects.ts`)
  shares the flight but passes no node euler and writes the rotation on every flight: a divergence of the frozen fork, not
  of the page.
- **A placed map node's flight** (LATER 1952 batch 5, R366 (a); reading, pending review): a death's flight on a placed
  node flies on a page's presentation run (viewer `worldState.ts` `flightBegin`) through the same begin and tick (the tick
  writes the node's local translation back by `FUN_00332d70`, D4:L116742): from the node's world place (a part-fly reparents it to the world root first, by its own commands 54 / 53:
  `DEBRIS_WORLD_CHILD_READING`; its starting rotation is its own 3x3 or its reference's,
  `DEBRIS_SETUP_ROTATION_READING`), probing
  the page's hull less the node's own polygons (the tick switches the node off around each probe, D4:L116490-116491,
  L116515, L116626-116630),
  the height the node's box through its 3x3 each tick (`DEBRIS_BOX_READING`), a bounce's sound under 0x20, the rotation
  under roll or tumble, a 0x100 spin alone turned in the node's own frame (D4:L116798-116812), the bounce's sequence not
  started (`MOTION_BOUNCE_SEQUENCE_PLACEHOLDER`), the killing hit's velocity not added under 0x800
  (`SCENE_HIT_VELOCITY_PLACEHOLDER`), the sequence held until the tick is done. Its collision stays where it stood and the room does
  not fly it (`SCENE_NODE_MOTION_PLACEHOLDER`, research 386 §8). Before batch 5 the page faded the node over the
  lifetime instead.

**`shell_eject`** (both flights; `effects.test.ts` pins them):

| | the full flight (flags 0x0cf3) | the cheap flight (flags 0x0c13) |
|---|---|---|
| launch | az 170-190°, zenith 30°, speed 25-35 in the caller's frame | the same |
| gravity | 1 × -98 | the same |
| terminal k | -1/980 | the same |
| bounce | 0.30 default; the table below | none: no probes |
| lifetime | 1.2 s | 0.7 s |
| tumble | 30°/s, -5°/s² | the same |

The full flight's material table:

| material | sound | coefficient |
|---|---|---|
| 25-26 metal | `.BUL_CASE_METAL` | 0.35 |
| 7 stone, 22 asphalt | `.BUL_CAS_STONE` | 0.25 |
| 4 grass | `.BUL_CAS_DIRT` | 0.10 |
| 8 dirt | `.BUL_CAS_DIRT` | 0.15 |
| 5 sand | `.BUL_CAS_SAND` | 0.15 |
| 19-20 wood | `.BUL_CAS_WOOD` | 0.27 |

Its sequence: `bullet_ejecting += 1`; show the instance; place and turn it at the caller; if `bullet_ejecting < 5`
the full flight, else the cheap one; `bullet_ejecting -= 1`; hide the instance. So the casing is gone the moment it
stops. The casing model is `EFFE_GEO`'s `bullet_shell_9m`, 0.45 units long (4.5 cm at ten units to the metre),
`shell_gold.tif`. `shell_eject_first_person` (the aim view's) launches at zenith 50° ±20° at 15-20 a second for
0.75 s, and shows nothing: its `OBJECT_ACTIVE_STATE` is 0 at both ends.

## 3. `PARTICLE_SOURCE` (27): the emitters

Tick `FUN_00266830` (decomp 112759); the manager: `FUN_00329b40` emission (226782), `FUN_00327cd0` spawn,
`FUN_003282b0` step, `FUN_003251b0` sprite draw (223925), `FUN_00326350` streak draw (224624). Every field is an
override applied when its bit of flags A (+4) is set; the source's defaults are `FUN_0032ab20`'s (227362).

**Fields.**

| Off | Flag | Meaning |
|---|---|---|
| +0x0c | – | the source's name index (one source per animation and name, `FUN_0026ea20`) |
| +0x0d | A 0x10 / 0x20 | its node (0xFA the caller); 0x10 follows the node, 0x20 adds its origin |
| +0x0e | A 0x10000 | particles per emission event |
| +0x10-0x12 | – | the counts of textures, colour keys, scale keys |
| +0x13 | – | type (low nibble): 0 sprite, 1 rotated, 2 xz, 3 streaked, 4 unchanged |
| +0x14 | A 0x4 | position offset |
| +0x20 | A 0x40 / B | the base velocity in the node's frame; or its f32 scales a context vector (B 0x2 the normal; B 0x40 the velocity; B 0x100 that reflected about the normal; B 0x400 the velocity made a unit) |
| +0x2c | A 0x80 / B | a world velocity, the same with B 0x4 / 0x80 / 0x200 / 0x800 |
| +0x38-0x4c | A 0x100-0x400 | the random velocity box per axis (world; local with B 0x80000) |
| +0x50-0x64 | A 0x800-0x2000 | the random spawn box per axis |
| +0x80 | A 0x8000 / 0x4000 | the emission interval, per second / per unit moved |
| +0x84 | A 0x20000 | acceleration |
| +0x90 | A 0x40000 | friction k |
| +0x9c / +0xa4 / +0xac | A 0x100000 / 0x200000 / 0x400000 | the size (a half-width, units), the starting age, the lifetime (s): min, max |
| +0xb4 / +0xbc | A 0x800000 / 0x1000000 | the near and far fades (distances; compared squared) |
| +0xc4 | B 0x8 | offset of a random position block (base xyz, range xyz) |
| +0xc6 | B 0x1 | the emission events allowed (-1 unlimited) |
| +0xc8 | A 0x4000000 / 0x8000000 | offset of the texture list (`u16` name, f32 t): one at random, or stepped through the life |
| +0xca | A 0x10000000 | offset of the colour keys (t, r, g, b, a) |
| +0xcc | A 0x20000000 | offset of the scale keys (t, multiplier) |
| +0xd0 | type 3 | offset of the streak's two numbers (default 1.0, 0.3) |

Flag A 0x1 sets the source active to A 0x2 (`FUN_00329ac0`); A 0x8 places it at the context's position (type 5).

**Running.**
- The first tick after activation records the source's place and emits nothing.
- Then an accumulator counts events (`int(acc × rate)`), each of `perEvent` particles spread over the frame, until
  the events allowed are spent or the animation ends.
- The accumulator gains the frame's time (D:L226897) -- or, for a per-distance source (flag A 0x4000 without 0x8000,
  the manager's `+0x1b`: `FUN_00266830` D:L113156-113167, the later flag winning), the distance its place moved since
  the last tick (D:L226899-226904), counted only for a move under 200 (squared under 40000). The place is its node's
  matrix times `+0x54` while it has a node, else `+0x54` (D:L226869-226878); the tick's end records it (`+4`,
  D:L227152-227156). Both counts are times `DAT_004884c8`, which `FUN_00324b20` sets to 1.0 (D:L223720; its only
  write in the decomp). The port: `particles.ts` `PER_DISTANCE_MOVE_LIMIT`, `PARTICLE_RATE_SCALE` (2026-11-06, the
  water wading trail fix; reading, pending review). Not ported: the engine places a tick's several particles along
  the place's move within the frame (D:L226987-226990, D:L227094-227099); the port spreads them in time at the
  frame's end place.
- A particle's size, lifetime and starting age are drawn from their ranges. Its velocity is `Node·base + world +
  U(box)`.
- Each tick: `pos += v·dt`, then `v += a·dt`, then the friction `v = w + (v − w)/P(k·dt)`, where
  `P(x) = 1 + x/2 + x²/3 + … + x⁶`, halved and squared back (about `e^(−k dt/2)`); `w` is the world's wind times the
  source's weight (+0x94 under flag A 0x80000, else 1.0) -- since PARTICLE-WIND, §25; until then the port had `w` = 0.
  It dies at its lifetime.

**Drawing.**
- A particle is a GS **sprite**: a screen-aligned square `2·size·scale(t)` across (PRIM 0x0F6, decomp 224013).
- Its colour keys times 128 are the vertex colour, so `MODULATE` leaves the texel at 1.0 and the alpha may go over 1.
  With no keys it is white with alpha `1 − t`.
- The alpha is times the camera fade, linear in d² across the far pair. The particles draw back to front, depth-tested
  with no depth write.
- The blend is the texture's own bind packet: `cloudpuff01.tif` and `effect_dustpuff01.tif` source alpha,
  `effect_spark01.tif`, `explosion2.tif` and `effect_muzzle01.tif` additive.
- A streaked particle (type 3) is a band from where it was a tick ago to where it is. The head is pushed `size` on,
  the tail `size × streak[0]` back, and the tail's alpha is times `streak[1]`. The metal sparks' streak is 10 and 0.7.

**`shell_smoke_med`**: `IF RANDOM_WEIGHT(0.5)`, then source `blue_smoke01` with flags A `0x37ffbfd1`, then `WAIT
0.25`. Bit 1 set with bit 2 clear switches it off (decomp 112833-112838). The configuration it would have run is two
puffs of `cloudpuff01.tif`: 60 units a second along the caller's +x, 0.5-1 s, grey-blue 0.4/0.4/0.5, a half-width of
2-3 growing ×20, out to a 40-60 unit cloud. It looks abandoned. `shell_smoke_big` (the shotgun's `muzzle_shotgun`) is
the same role switched on: `effect_dustpuff01.tif` every 0.03 s for 0.2 s, 1 s each, rising at 20.

## 4. The muzzle and the tracer

**The muzzle effect.** `FUN_005c5340` (decomp 479059, gated on `DAT_003e1538`) plays the weapon's `FireAnimName` per
round, or `<name>_zoom` when the view mode `char+0x200` is above 0 (the aim view; the names are built by
`FUN_003c4700` with `%s_zoom`, and a turret's `%s_zoom_TT`). The M4A1 family:

| animation | calls |
|---|---|
| `muzzle_m4SD` | `shell_eject`, `shell_smoke_med` |
| `muzzle_m4SD_zoom` | `zoom_fire_silent` (= `shell_eject_first_person`), `shell_smoke_med` |
| `muzzle_m4` | `shell_eject`, `flash_fire_hider`, `shell_smoke_med` |
| `muzzle_m4_zoom` | `zoom_flash_fire` (a `LIGHT`), `shell_smoke_med` |

**`flash_fire_hider`** runs four sequences side by side:
- `fire_fix` holds the instance at the caller, turned as the weapon and shown, once a tick (a `LOOP` forever).
- `fire_rotate` turns the `rotate` node about the barrel by ±45°, ±22.5°, 77.5° or 0 (the chained random weights).
- `fire_scale` scales the `scale` node from 0.1 to 1.2, 0.9 or 1.3 (weights 0.33, 0.5, the rest) over 0.05 s, waits
  one frame, stops `fire_fix` and hides the instance.
- `light_at_muzzle` lights the muzzle.

The model, `EFFE_GEO`'s `muzzle_flash_hider`, is five `effect_muzzle01.tif` quads (additive), 6.16 units along +x: an
end-on star and four fins.

**The tracer.**
- The tracer weapons are the SMGs (ids 31-50), assault rifles (51-80), MGs (91-100), heavy (141-144) and turrets
  (205-229) (`FUN_003cb1a0`, decomp 320657).
- The suppressed ids 16, 33, **62 (M4A1 SD)**, 67 and 105 are excluded (`FUN_003c5ac0`, 317147).
- Of the tracer weapons, a round draws one when the shooter's round count is a multiple of 4 (`FUN_003cabe0`, 320545).
- The tracer flies from the muzzle to the hit, accelerating: 400/s², pool 100 (`FUN_003d5030`, 327160).

## 5. The impacts and the marks

**The hit path.**
- `FUN_003c9b70` (decomp 319920) walks a round's hits nearest first. It skips the shooter's own nodes and the materials
  whose `PENETRATION` is 1.0 (ACTION, INVISIBLE_DI, ITEM, the `*_VOL`s), whose hits pass without effect or mark.
- `FUN_003c8920` takes each remaining hit:
  - beyond the remaining range the round stops;
  - the node's damage callback runs;
  - **the mark** (`FUN_003d0ba0`, decomp 323789);
  - an AI noise;
  - **the impact**: the weapon's hit animation for the material, played at the hit with the normal and the round's
    velocity (gated on `DAT_003e1540`, 1 on the disc);
  - the penetration: the range shrinks by the material's `PENETRATION`, and a round through glass goes on to the wall
    behind.
- `RICOCHET` is read and never used; nothing on the disc makes a ricochet.

**The names** (`FUN_003c4700`, decomp 316255): `sprintf("%s_%s", HitAnimName, material)` for every material, looked
up without regard to case in every animation set (`FUN_0026a250`). Every gun's `HitAnimName` is `bullet_hit`
(`zweapon.rdr`), so the M4A1 SD's hits are the map's `bullet_hit_<material>`.

**The mark.**
- The weapon's `DecalSet` (`BULLET_MARK_SMALL`) row for the raw material index; a row without a texture is no mark.
  There is **no default**.
- The size is `min + rand·(max − min)` units across.
- The square is square to the round's direction, its up the world axis least aligned with the normal
  (`FUN_00307810`, decomp 206429): **no random turn**. It is projected along the round onto the surface and clipped
  to the triangles facing the round.
- It goes to the temporary pool: `TEMP_DECAL_POOL` base 150, overflow 50, trimmed back to 150 oldest-first each frame
  (`FUN_003bf110`). A set flagged `PERMENANT` (the grenade's blast) goes to the permanent one. No timed fade was found.
- The permanent pool is `PERM_DECAL_POOL` base 30, overflow 0 (`decals.rdr`; read into `0x4b5050`, decomp
  324141-324148). `FUN_003b3800` takes one entry per kept world triangle (306401-306417); `FUN_003bf1a0` refuses once
  the count reaches base + overflow (313254-313262); `FUN_003bf110` trims the temporary pool only (218207, 219048,
  236776) and `FUN_003bf050` empties both at the level's teardown (`FUN_0031af70` 218218-218219) and at each MP
  round's end (CMPExitState `FUN_00223970` L76084 -> `FUN_0031c880` 219059-219060). The page clears both (`newRound`,
  `netPage.ts`) on the next `roundStart`, under the round screens, and on `abandoned` (protocol 7: an abandoned round
  leaves the level in the original, so the waiting room starts clean). So a round keeps its first 30 scorch
  triangles, the one that only partly fits partly drawn, and refuses the rest; nothing is recycled
  (`PERM_DECAL_TRIANGLES`, `viewer/test/grenadeScorchPool.test.ts`). [Reading, the viewer's: a scorch with nothing
  drawn under it yet stands in as the bare square and charges the pool its **2** entries (`grenade.ts`
  `squareEntries`) until the late clip (`clipLate`) swaps them for the clipped count; the game would take no entry for
  a mark over no triangle. The candidates' order in the clip is the viewer's walk, not the game's list.]
- Its colour is the colour of the world vertices it is clipped to, per vertex (§13).

**The material table** (SOILS index = the polygon's `material` byte, research 81 §4; 0 takes the map's
`DefaultMaterial` from `READERM.ZAR/<map>.rdr`'s `world_params` -- `FUN_002dc1d0` reads `DAT_0044f310`, `FUN_002ddc30`
sets it at the load: the name's index from `FUN_002de9e0` at D:L152110, the call at D:L152112, the store at D:L181196
-- the index kept as given even when it is out of range and the table read falls back to entry 0, D:L181190-181192):

| # | material | mark (BULLET_MARK_SMALL) | impact | its sound | its particles |
|---|---|---|---|---|---|
| 4 | GRASS | sand 1-1.5 | bullet_hit_grass | .BUL_GRASS | firepuff, spinning grass, grass spurts |
| 5 | SAND | sand 1-1.5 | bullet_hit_sand | .BUL_SAND | firepuff, droplets, vapour, streak |
| 6 | MUD | -- | bullet_hit_mud | .BUL_MUD | firepuff, dirt pieces, streaks |
| 7 | STONE | stone 1-1.8 | bullet_hit_stone | .BUL_STONE | firepuff, sparks, spinning rocks ×3, dust spurts |
| 8 | DIRT | sand 1-1.5 | bullet_hit_dirt | .BUL_DIRT | firepuff, dirt pieces, dirt spurts, streaks |
| 9-10, 44-45 | GLASS … | glass 1.1-1.3 | bullet_hit_glass (CZANIM) | .BUL_GLASS | -- |
| 11 | WATER | -- | bullet_hit_water | .BUL_WATER | droplets, vapour, streak, the ripple |
| 13 | PERSON | blood 2-3 | bullet_hit_person | .BUL_INTO_BODY | red flashes and streaks |
| 15 | LEAVES | -- | bullet_hit_leaves | .BUL_LEAVES | grass pieces and spurts |
| 16 | ICE | glass 1.8-3.3 | bullet_hit_ice | .BUL_ICE | ice spurts |
| 17 | SNOW | sand 1-1.8 | bullet_hit_snow | .BUL_SNOW | firepuff, dirt pieces and spurts |
| 18 | GRAVEL | -- | bullet_hit_gravel | .BUL_GRAVEL | as stone |
| 19 / 20 | WOOD_THICK / THIN | wood 2-3.4 | bullet_hit_wood_* | .BUL_WOOD_L_SPL / .BUL_WOOD_SMALL | firepuff, puff, pieces, dirt spurts |
| 21 | RUBBER | -- | bullet_hit_rubber | .BUL_RUBBER | sand spurts |
| 22 | ASPHALT | stone 0.75-1.5 | bullet_hit_asphalt → stone | .BUL_STONE | as stone |
| 23 | LEAFY_TREE | -- | bullet_hit_leafy_tree | .BUL_LEAVES | pieces, grass |
| 25 / 26 | METAL_THICK / THIN | metal 0.75-1.8 | bullet_hit_metal_* | .BUL_METAL / .BUL_TIN | firepuff, sparks ×2-3 (streaked), flame linger |
| 30 | FABRIC_HEAVY | metal 0.75-1.2 | bullet_hit_fabric_heavy | .BUL_FABRIC | blue_smoke01 |
| 31 / 32 | PIPE_STEAM / GASTANK | metal 1.2-1.7 | bullet_hit_pipe_steam / gastank | .BUL_BARREL | steam / gas squirt |
| 35 | THATCH | -- | bullet_hit_thatch | .BUL_WOOD_L_SPL | firepuff, puff, pieces |
| 37 | LEATHER | metal 0.75-1.2 | bullet_hit_leather | .BUL_WOOD_SMALL | puff, pieces |
| 38 | BARREL | metal 0.75-1.8 | bullet_hit_barrel | .BUL_BARREL | as metal |
| 39 / 40 | PLASTER / CARPET | wood 1.2-2.2 / sand 1-1.8 | bullet_hit_plaster / carpet → stone | .BUL_PLASTER + .BUL_STONE | as stone |
| 12, 14, 24, 27-29, 34, 36 | UNDERWATER, BROKEN GLASS, SNOWY_TREE, METAL_RAILING, METAL_GRATE(_THIN), CAMO_NET, CHAINLINK_FENCE | -- | -- | -- | nothing |

The metal, stone, dirt and grass impacts carry a leading `lensfx == 5` gate (the NVG view) for an `NVGPUFF` sprite.
The flash they open with (`fire_flash`: `firepuff`, `explosion2.tif`) is additive.

## 6. In the viewer

- **`@s2u/scene`**:
  - `effects.ts`: the numbering, `decodeEffectProgram` (every command of an animation to an `EffectOp`),
    `decalSetRows`, `tracerRound`;
  - `effectMotion.ts`: `decodeObjectMotion`, `launchMotion`, `stepMotion`, the terminal table;
  - `effectParticles.ts`: `decodeParticleSource`, the keys, the fade, the friction, the context velocities;
  - `effectModels.ts`: the `EFFE_GEO`/`EFFE_MDL` models, each chunk in the position form whose vertices fill its
    node's box -- the casings in the weapons' `0x70` form, the flat quads in the world's `0x68` form;
  - `zanim.ts`: each command now carries its bytes.
- **The viewer**:
  - `effectData.ts` (the worker): both zAnim archives' programs, the effect models, the `EFFE`/`ALPH` textures with
    their GS state, the SOILS names, the `DefaultMaterial`, the `BULLET_MARK_SMALL` rows, the `HitAnimName`s;
  - `effectRunner.ts`: the sequencer (§1's control flow);
  - `effects.ts`: `Effects` -- `onRound`, `play(name, place)`, `marks()`, the casings' flight on the walk's hull;
  - `particles.ts`: the particle manager;
  - `effectMaterials.ts`: the GS arithmetic, `(texel × vertex) clamped × (1 + FIX/128)`, blended by the texture's
    packet.
  - `fire.ts` takes the per-material marks (`setMarks`: the row, the projected square, 150 kept) and the tracer rule
    (`setTracerRule`: none for the M4A1 SD). `main.ts` wires `Fire.subscribe` to `effects.onRound`.
- **The grenades' door**: `effects.play(name, { node?, position?, velocity?, normal? })` runs any animation of the
  map's zAnim archives -- `frag_grenade_stone`, `he_grenade`, `grenade_hit_snow`, `dust_explode_med` -- and answers
  false for a name the map lacks. `impactAnimation(hitAnim, material)` builds the per-material name, and
  `effects.materialName(byte)` resolves a polygon's byte (0 → `DefaultMaterial`).
- **Readings and placeholders**:
  - `MARK_GRAZE_FLOOR` (0.2) bounds a slanting mark's stretch where the game clips to the polygon.
  - The casing's floor probe is the walk's segment test straight down, standing in for `FUN_002a2eb0`'s terrain query.
  - `LIGHT` is drawn as the engine's second pass over the lit world (§10); the body is not re-drawn.
  - The zoom mode is read as the first-person view.
  - The rotated (1) and flat (2) particle types are drawn as the engine draws them (§11).
  - A tracer, where one is due and the map holds the kind's zAnim (`tracer_ally_anim` / `tracer_enemy_anim`, §19), is
    that zAnim on an object the flight carries from a little down the shot toward its end; no model is drawn for it.
    Without the zAnim, `Fire` still draws the one-frame line.

## 7. Verification

- `scene/test/effects.test.ts`: the numbering; the small commands from their bytes; the launch direction, the terminal
  table, a casing's flight and bounces on a synthetic floor; the keys, fades, friction and context velocities; the
  tracer rule. On Frostfire's archives: the M4A1 family's calls, `shell_eject`'s every number and table,
  `shell_smoke_med` switched off, the metal sparks' streak.
- `scene/test/effectModels.test.ts`: the form choice (a collapsed point fills nothing), the casing 0.45 long, the
  flash hider's five quads.
- `viewer/test/effectRunner.test.ts`: branches, nesting, waits, loops, timed commands, `FAIL`.
- `viewer/test/effects.test.ts`: on the game's data end to end. A round's casing goes right and up, bounces on a
  metal deck with `.BUL_CASE_METAL` and is gone by 1.2 s. The smoke emits nothing. The flash is at the muzzle along
  the barrel and hides. `bullet_hit_metal_thick` and `BULLET_HIT_STONE` (any case) emit with their sounds.
- `scene/test/tracerFlight.test.ts`: the launch (none under 70 units, the start roll, speed 0, the range) and the
  flight a game frame at a time (`dt x 400`, steps of `speed + 1`, the snap at the end, the retirement past the range,
  the steer back from a start past the end); the anims by kind (§19).
- `viewer/test/tracers.test.ts`: the zAnim launched only where the map holds it (the model never drawn), the start,
  the stepping at whole game frames, one frame at the end, a full pool launching none, the default range, `tracerhold`,
  and the round's weapon range in world units against the disc's M4A1 record. No disc data beyond the pinned records.
  `viewer/test/turretTracerCount.test.ts`: the mount's count runs across pulls.
- `viewer/test/fire.test.ts`: the pool of 150; the one-frame line, and none when the effects take the streak.
- `e2e/effects.spec.ts` (Playwright, `?redotcom`, walk mode):
  - Frostfire at spawn A: a casing in the air, a burst's casings bouncing and gone, the sparks and the metal marks on
    the container (`test-fixtures/screens/effects/frostfire-*.png`).
  - Desert Glory at spawn A: the stone wall's dust, sparks and grey marks against the sand's puff and mark, and the
    M4A1's flash held for its picture (`desert-glory-*.png`).

## 8. Open

- The tracer (§19): the roll of its object about the shot (`TRACER_ORIENTATION_READING`), whether a retired tracer's
  follow source still emits (`TRACER_RETIRED_ANIM_READING`), and whether another console sees the shooter's round
  number (`TRACER_REMOTE_COUNT_READING`). `redpuffs` is the particle source inside `tracer_ally_anim` and
  `tracer_enemy_anim`; whether a followed source's particles scale with its object's 7.5 is unread.
- Whether a mark's or a footprint's 100.0 lifetime is ever counted down.
- The body (skinned) under a light's pass; the lit visuals' own gate (visual flags 0x4000 and 0x10).
- Closed 2026-12-04 (LATER 1347 / 2025 (2); reading, pending review): a `WHILE` with conditions. The shared runner
  tests a disc program's as a Forge script's (`effectRunner.ts`): `FUN_0025e630` D:L108131-108146 (r0004 `FUN_0025f1a0`
  D4:L114560-114575, the same text) evaluates its tokens with the IF's evaluator and tests no kind of program; PR #5
  B1's Forge-only gate is gone. The census (pilot/reads/while-census-2026-12-04, reviewed once): on the 22 MP maps it
  changes MP81's `sound_hook_1/2/3` alone (`objectives` is run by no `EffectRun`; the camera-state scripts' operand is
  unread on the world's host and stays false); no released map changes. Still open beside it: the stepper's dt <= 0
  rule (`ZANIM_TIMELESS_STEP_READING`, §16; `FUN_00269da0` D:L114884-114891), seven campaign WHILEs whose token list ends
  on an operator, and `BREAK` undecoded (campaign `objectives` only).
- Why the owner's 2026-10-07 Desert Glory session drew its particles without their bitmaps (§17): not reproduced.
- A source with neither texture flag (A 0x4000000, 0x8000000): whether its particle holds the first bitmap at the
  spawn or asks `FUN_00328a50` each frame (the viewer keeps the first).
- Closed since: the round's own path. `Fire` walks it with `round.ts` `roundPath` (research 84 section 13, the walk the
  match server re-runs): the `PENETRATION` 1.0 materials passed over, a second surface struck when the piercing beats
  the first.

## 9. The grenades' explosions and bounces (round two)

- **The explosion** runs the material's variant, `frag_grenade_<material>`: its own 0.05 s puff, then a call to
  `frag_grenade`. That fires the parts: `FRAG_sparks` (a bare root node thrown by a fixed launch with streaked sparks
  hung on it), `dust_explode_long`, `light_flash_large` (§10), `bsmoke_explode_large`, `dust_ground_roll` and
  `.GREN_MED`. The HE runs `HE_grenade`.
- The grenade's page (`grenade.ts`) emits `explode` and `bounce`. `main.ts` plays their `anim` through `effects.play`
  with a node at the point; the `EXPLOSION_READING` sprites stay only for a map without effect data.
- **`OBJECT_MOTION`'s fixed launch** (flag 0x8, decomp 110654-110911) is block A's speed and pull along the stored
  direction at +0x54. That direction is `FUN_0025cb00` of the block's angles: `FRAG_sparks`' (0, 0.556, -0.444) is
  azimuth 0, zenith 50, pulled at -200 against it.
- An animation rooted at no model still has an instance node (`NODE_ROOT`), which the viewer makes empty. A particle
  source with flag A 0x10 follows its node every tick.

## 10. The lights (`LIGHT`, 32; tick `FUN_00264cb0`, decomp 111906-112214)

**The fields.**

| Off | Flag | Meaning |
|---|---|---|
| +4 | – | flags (u16) |
| +6 | – | the light's node |
| +8 | 0x2 | the node it sits at (0xFA the caller) |
| – | 0x8 | at the context's position |
| +9 | 0x100 | the GS ALPHA selector (default 0x44) |
| +0xc / +0x10 | 0x10 | a static min/max range |
| +0x14 | 0x4 | an offset |
| +0x20 | 0x40 | RGB, 0..255 |
| +0x2c | 0x80 | the pass's opacity, over 128 (default 64); **not a radius** |
| +0x34 / +0x36 | 0x20 | the count and offset of `(t, min, max)` keys, linear, the last held |
| +0x3c | – | the command's length |
| – | 0x400 | on the world's light list |

**The lights on the disc.**

| Light | Colour | Blend | Ranges |
|---|---|---|---|
| `light_flash_large` (frag) | 214, 242, 217 | 0x48, additive | 100/190 shrinking to nothing at 0.5 s |
| `HE_light_flash_large` | 230, 217, 166 | additive | to nothing at 0.7 s |
| `zoom_flash_fire` (a muzzle, at the caller) | 204, 173, 120 | 0x44 | 5/12 -> 15/60 -> 0 in 0.1 s |
| `flash_fire_hider`'s `light_at_muzzle` | the same | 0x44 | 6/26 -> 50/100 |

The M4A1 SD's own muzzle has none.

**How the engine draws a light.** It does not light the vertex colours. It draws a **second pass of every lit
visual in reach**, world, characters and weapons alike:
- `FUN_00339660` gives a node the lights whose sphere meets its own, at most six. `FUN_003b5b90` emits VU1 command
  0x3a once a light.
- The handler at 0x23d8 re-draws the triangles with `light_map.tif` (`EFFE_TXR`: white, alpha 0.94 at the centre
  to 0 at the rim) projected on the surface.
- `L = light - P`, `h = max(L.N, 0)`, `f = 0.5 clamp((max - h)/(max - min))`, `gate = min(h, 1)`, and
  `uv = 0.5 + (L.T, L.B)/max`: a spot `max/2` in radius under the light.
- The colour is `min(1, 2 rgb/255 f)` and the alpha `At opacity f gate / 128`. The blend is the light's:
  `dst += Cs As` for the explosions.
- None of the grenade or muzzle animations uses `BLUR3D`, `IRIS_EFFECT` or `TRUE_COLOR_SCALE`. The flashbang's
  blinding is code (`FUN_00597c00`).

**The viewer** (`effectLights.ts`) draws the pass as overlays sharing the world's, the held weapon's and the SEAL's
geometry (the body on its own skeleton), per fragment, with the face's normal. The overlays are pooled (§12).

**Under the lens** (LATER 1544, 2026-11-24; reading, pending review). The pass's packet is VuLightMap's:
`FUN_003b5b90` calls `FUN_003b54e0` with command 0x3a (D:L307746; 0x38 at D:L307788), which packs each light's colour
quad -- `+0xd8`, `+0xdc`, `+0xe0` and the opacity `+0xd4` (D:L307478-307481) -- and, while the lens flag `0x4b4a68`
is up (D:L307483), folds it on the EE through a lens row (D:L307484-307498): row 2 (`0x4b4c90`) when the lit visual's
type byte `+0x4` is 1 -- a `CMesh`, the character's skinned mesh (`FUN_003b9760` D:L309959; research 78 s2.5) --
else row 0 (`0x4b4c70`). Read from the bytes (r0001 0x3b568c-0x3b569c, the same five words at r0004
0x3d77dc-0x3d77ec): `vmulax.xyz ACC, vf4, vf7x; vmadday.xyz ACC, vf4, vf7y; vmaddaz.xyz ACC, vf4, vf7z;
vmaddz.xyz vf7, vf4, vf4z` with `vf4` the row and `vf7` the quad, so

  `c'.xyz = row.rgb x (R + G + B + row.z)`, the opacity kept.

The constant term is the row's z (the lens's blue x 0.33, 0.066 under the goggles), not command 0x5c's w (research 84
s14): under a colour sum of 0..765 it is below one unit either way. The same five words sit at r0004 0x3d77dc-0x3d77ec,
its rows at 0x4b84b0 / 0x4b84d0 and its flag at 0x4b82a8 (the review's byte read). The fold never reads the wash row
`0x4b4d30` (only `FUN_003b59a0` / `FUN_003b5a10` do), so the flashbang's wash does not enter this pass. The goggles set
the four rows alike, so the row choice shows only under a lens that sets them apart with the flag up. [Q245-PC2 (§24,
R4P-245's section, which lands first) saw the flag down under a scope, while the viewer's thermal lens raises it
(`nightVision.ts` `setLensRows`): a question older than this fold, for its own LATER row; under it the viewer now folds
the lights too.] The viewer (`nightVision.ts` `lightMapColour` / `nightLightRgb`, `effectLights.ts`): the light's
colour goes through the row before the `MODULATE`; the skinned body's overlays take row 2 (`LIGHT_MAP_ROW`), every other
receiver row 0 (`LIGHT_MAP_RECEIVER_ROW_READING`, §16). Before this an explosion's or a muzzle's spot kept its own colour
under the goggles; the original's is lens-green. Owed for proven: a capture of a spot under the goggles (IQ-203 is a
rendered check of the page, not of the original).

## 11. Particle types, water, footprints, sounds, the pre-warm

**Particle types.**
- **Rotated** (type 1, `FUN_00325580`): a screen square turned by its angle, its half-diagonal the size.
  - Its corner i is at `C + size (cos(t + i pi/2) right + sin(t + i pi/2) down)`.
  - The angle is spun by the source's spin block (+0xce: spin and acceleration min/max). The spin is stopped where it
    would change sign.
  - The starting angle is the pool slot's stale one, random here.
  - The fire, smoke and explosion dust, and the dirt, stone and wood impacts, are this type.
- **Flat** (type 2, `FUN_00325cc0`): a square in the world XZ plane at the particle's height, `2 size` across, u along
  +z. The ripples, the splash's rings and `bullet_hit_water`'s ring are this type.
- **`WHILE`/`END_WHILE`** (39/40): the ripples loop forever until the engine stops them.

**Water** (`FUN_005b52b0`, decomp 469808-469920). The SEAL's ground probe calls it over LIQUID water:
- With the water line across the body, `big_ripple_anim[_walk|_run]` plays by speed class (`|v|^2` at 0.25 and 400).
  With it up to 10 over the top, `small_ripple_anim*`.
- The ripples play on a node moved each frame to the water under the SEAL: the actor's `+0x1380`, its translation set
  to the water point (`FUN_003157d0` D:L469859), handed as type 3 (D:L469881, D:L469895). Their three sources follow
  it; two of them (`rain_ripple2` every 3.5 units, `rain_ripple3` every 0.4) emit by the distance moved, so a wading
  SEAL leaves a trail and a still one only rings (research 86 s5.4; `TraversalPage`'s node since 2026-11-06).
- The first frame in the water in the air plays `seal_fall_in_water` at the water point: the traversal's `waterLand`.
- Walking into water splashes nothing.
- A round on water is `bullet_hit_water` (its flat `theripple`), nothing special.
- The viewer stops the ripples when the SEAL leaves the water. The game's loops ran on where they were: its call
  comes only over water.

**Footfalls.**
- `FUN_005a49f0` looks up `seal_footfall_<MATERIAL>` for every material. **None exists on any map**, so a footfall
  plays no effect.
- `FUN_005a3280` (decomp 460186) prints `decals.rdr`'s `FOOTSTEP_DECALS` (SAND `stamp_footprint01.tif`, SNOW
  `stamp_footprint_snow.tif`) at each footfall, not prone. It is 3.5 across, flat along the ground's normal, and runs
  along the SEAL's forward, in the temporary pool.

**Sounds.** The game resolves a sound by its name's CRC among the loaded banks' sounds: a binary search over one sorted
table (`FUN_00344f30` -> `FUN_00344bf0`), with no fallback bank and no alias. So two effect sounds are silent on the
console. The viewer departs from it deliberately (`SOUND_NAME_FIXES`, `SOUND_FALLBACKS`, `soundFor` in
`@s2u/sound`'s `catalog.ts`, for every path: §12):
- The casings' metal bounce is named `.BUL_CASE_METAL` in `shell_eject`, `shell_eject_60` and
  `shell_eject_first_person`. No bank and no `sounds.rdr` entry carries it, while `.BUL_CAS_METAL` sits in 16 banks,
  Frostfire's among them. The viewer plays the latter.
- Grass and dirt casings ask for `.BUL_CAS_DIRT`, which Blood Lake's banks lack beside their own `.BUL_CAS_GRASS`.
  The viewer plays the first of `.BUL_CAS_GROUND`, `.BUL_CAS_GRASS`, `.BUL_CAS_SAND` the map holds.
- Night Stalker's `.BUL_STONE` is in `MP7_am` and plays: 4 of 4 stone hits heard at spawn A.

**The pre-warm** (research 90 item 16). When the map's effect data arrives, every effect's program is compiled and
its bitmaps uploaded (`Effects.warmUp`, `renderer.compileAsync`): the models, a particle group per texture, the marks'
and footprints' materials, and the light pass's two programs (its colour and opacity are uniforms). A software-rendered
headless browser measured the first frag's first frame at 127 ms warmed against 400 ms cold on Desert Glory. The
blast's overdraw, not its first use, is the rest there.

## 12. Round three: the smoke screen, the characters lit, the ambient effects, the light pool, the casing names

**The smoke grenade.** `smoke_grenade` runs `smoke_stream` on the canister's node: two sources, 2.5 puffs a second
each, a puff living 5-7 s and growing about tenfold, for 20 s of emission. Played through `effects.play` with the
grenade's node (`grenadePlace`), it stands as a grey wall: dense at 6 and 12 s, thinning from about 22 s
(`e2e/effects.spec.ts`: `desert-glory-smoke-screen.png`, `desert-glory-smoke-inside.png`). The game's Timer2 is 40 s.
Whether that re-runs the zAnim was not traced. The grenade workstream's `SMOKE_ALWAYS_PLACEHOLDER` can go.

**The characters take the lights.** The receivers are the world, the held weapon and the SEAL's body. A skinned mesh
is re-drawn as a `SkinnedMesh` bound to the body's own skeleton, beside it, so the pass bends with the pose. The body
has no bounds that follow the pose, so every light reaches it.

**The `_zoom` muzzles.** Every `muzzle_*_zoom` (the turrets, the LAW and the M203 aside) calls only
`shell_smoke_med`, `zoom_fire_silent` or `zoom_flash_fire`. The aim view shows no flash model: it shows a light
(`zoom_flash_fire`, 0x44) and a hidden casing. The M4A1's zoomed round starts one light and shows nothing
(`test/effects.test.ts`).

**Commands 46, 47, 50.**
- `STOP_ANIMATION` (46) and `PAUSE_ANIMATION` (47) name an animation at +4, a name index. Index 0 (`NA`) is the
  running animation itself.
- A paused animation stays alive: its sources keep emitting and its nodes stay. The torches' `loop_torch*` pause
  themselves once lit.
- `CALL_SEQUENCE` (50) starts the animation's own sequence named at +4 -- the first of that name not running; a running
  one is left alone (`FUN_00269b00` D:L114714-114760, research 106 §5). *(Corrected 2026-10-19 by LATER 138: this line
  said "restarts".)*
- **The activation rule** [reading]: a sequence of activation 2 waits when its own animation's `CALL_SEQUENCE` names
  it. Frostfire's `firey_flames` switches its vent lights on and off that way. A sequence of activation 2 that no
  call names runs from the start, as the activation gate does (`shell_eject`'s range test).
  *(Corrected 2026-11-18 by research 448, reading, pending review: the second sentence is wrong. The start runs the
  activation-1 sequences only (`FUN_0026ae20` D:L115457-115509); a sequence of activation 2 runs only when a start by
  name reaches it (`FUN_00269b00` D:L114701-114760). One nothing names never runs. `shell_eject`'s 0x104 sequence is its
  `Anim_Params` activation guard (offset +0x12), run by its offset, which is not this rule. The old rule lit Desert Glory's
  burn barrel.)*

**The ambient effects.**
- The mission's ambient effects are the `MZANIM` animations that start themselves (`params.flags & 3 == 1`) and
  draw something: a particle source or a light, directly or through a call.
- They start with the map (`EffectData.ambient`). Their nodes are the scene graph's (`<ARCHIVE>_GEO.ZED`,
  `flattenScene`: `EffectData.sceneNodes`). The node `camera` is the camera: the snow and the rain fall around it.
- Their looping (`~`) sounds are left to the audio's emitters.
- The textures come from the effect libraries, the map's own, `CLIB` and `FLIB`: the snow and the butterflies live in
  the map's.
- A source that follows its node keeps its offset and its box in the node's local space.
- Seen: Frostfire's tower flames (`firey_flames` at `r_tower_flames`: `frostfire-tower-flames.png`), Blizzard's snow,
  Shadow Falls' 30 (torches, bugs, drips) and The Ruins' 9 (rain; the streaks are faint by the data).

**The light pool** (research 90 item 19: a 500-850 ms frame about 0.6 s after every blast, on every map).
- **The cause, measured.** Every `LIGHT` made a new material and an overlay for every receiver mesh in reach (about
  170 on Frostfire), and the light's end disposed them. The frame that first drew them built their programs in the
  frame. Headless Chromium (ANGLE D3D11, WebGL2) measured a 285-300 ms `render` on every blast, not only the first.
- **Now.** Six fixed light slots of shared-group uniforms feed two materials a map: the additive pass (0x48) and the
  lerped one (0x44).
  - Each pass sums its blend's slots in one draw. The additive pass is `C = Σ Cs As`, `A = min(Σ As, 1)`.
  - The lerped pass folds its slots in turn: `C = C (1 − As) + Cs As`, `keep = keep (1 − As)`, `A = 1 − keep`.
  - Both output `C / A` at alpha `A` under `SrcAlpha`, so one light is the single pass of §10 exactly.
- **Overlays.** A receiver mesh gets its two overlays once and keeps them. A light only sets its slot's uniforms and
  shows the overlays in its reach.
- **The pre-warm.** The map's effects pre-warm rides the world's own warm-up after the props are in
  (`ViewerRenderer.warm`: the PS2 frame's target, stand-ins for the hidden meshes). It makes the overlays and shows
  them for the compile call's synchronous projection.
- **Taken out of the scene at once.** The overlays and the warm-up group then leave the scene: a frame drawn while
  the programs built would otherwise build them itself, synchronously. On Desert Glory that was a 2.2 s frame, because
  three keys an instanced mesh's program by its uuid (about 45 receivers there).
- **Measured after** (a headless blast probe, 4 blasts a map, and `tools/playtest.ts`'s grenade scenario): no frame
  over 45 ms at any blast on Frostfire, Desert Glory or Sujo. Desert Glory's six ambient lights were live throughout.
  The load then shows no frame over 125 ms after the reveal on Desert Glory and Frostfire.

**The casing names everywhere** (research 90 item 18).
- The audio's list of wanted names took `shell_eject`'s names raw, so `.BUL_CASE_METAL` was asked for and reported
  missing on every map.
- One table (`@s2u/sound`'s `catalog.ts`: `SOUND_NAME_FIXES`, `SOUND_FALLBACKS`, `soundFor`) now serves the effects'
  plays, the audio's callback plays and the wanted list:
  `.BUL_CASE_METAL` is `.BUL_CAS_METAL`.
- `.SG_SHELL_TIN` is in MP8's and MP61's banks only. On Frostfire the borrowing's six-bank limit does not reach it, so
  it stands in as the map's `.SG_SHELL_METAL`.
- `.SG_SHELL_SAND` (MP6, MP7, MP73) stands in as `.BUL_CAS_SAND`, else `.SG_SHELL_STONE`, which every `_am` bank
  holds.
- A name whose stand-in the map holds is not reported missing. Frostfire, Desert Glory and every map in the audio
  sweep now miss none.

## 13. Round four: the marks' colour (the owner's 2026-09-29 report)

The owner, after playing: the bullet marks show up much lighter and fainter than in the game.

**The cause: the viewer drew a mark's bitmap bare; the game modulates it by the wall's vertex colour.**
- `FUN_003d0ba0` (decomp 323789) hands the hit node to `FUN_003139e0` (213891). It walks every visual of the node
  flagged `0x10000` and clips the mark to each through `FUN_003b3950` → `FUN_003b3ab0` (306470).
- For each world triangle facing the round, `FUN_003b3ab0` keeps its three vertices only if each projects within
  **4.8 units** of the mark's plane (`fabs(z) <= 4.8`). With each vertex it stores a pointer to the world vertex's own
  32-bit colour: the vertex walk's `+0x3c` (`FUN_003ba9a0`, 310593: the colour array plus the index times 4).
- `FUN_003b3800` (306384) takes a pool entry and `FUN_003beca0` (313065) writes the mark's VIF packet. `STCYCL 1,3`,
  then `UNPACK V4-8` (`0x6e038006 | 0x4000`) of the three colour words: RGBA bytes, 0x80 unity. Then the `GIFtag`
  (`PRIM` triangle, `TME`, `FGE`, `ABE` from the texture's flag; `REGS` ST, RGBAQ, XYZF2), the positions and uvs, the
  normal (`V3-16`, `0x6901800e`), and `MSCNT`: the visual's own VU program finishes the draw.
- So `RGBAQ` for every mark vertex is the wall vertex's baked colour, lit as the wall is lit. The GS modulates:
  `C = (Ct x Cv) >> 7`, alpha the same product, blended source alpha over (the `bullet_mark_*.tif` bind packets).
- The same packet draws a footprint (`FUN_005a3280` calls `FUN_003139e0`, decomp 460209) and the grenade's scorch
  (`FUN_003d0ba0`, the permanent pool).

**What was right.**
- The texture's alpha: `@s2u/gs` rescales 0..0x80 to 0..255 (`PS2_ALPHA_FULL`). `bullet_mark_stone.tif`'s alpha
  peaks at 0x52 (163/255): 0.64, as the GS reads it.
- The blend: source alpha on all six `bullet_mark_*.tif`, read off their bind packets.
- The depth offset, the fog (`FGE` is set), the frame's brighten (1.0 in multiplayer). No fade: none in the game.

**What was wrong, with numbers.**
- `markMaterial` drew `texel.rgb x brighten`: no vertex colour. The bitmaps are light grey: stone mean RGB 160, metal
  183, sand 119, wood 208/197/181.
- World vertex colours are well under unity, mean luminance per vertex:
  - Frostfire 0.29, Desert Glory 0.25 (no world vertex is above 128 on any map, `@s2u/mesh`);
  - measured under the marks: Frostfire's container 0x41 (0.508), Desert Glory's stone wall at spawn A 0x10 (0.126),
    Bitter Jungle's dirt 0.25 and its wooden stairs 0.29-0.32, Vigilance's cobbles and rock walls 0.13-0.53.
- A stone mark on Desert Glory's wall drew at grey 160 where the game draws 160 x 0.126 = 20: eight times lighter. On
  Frostfire's container, twice. Every surface was wrong the same way.

**The fix (one rule, every surface).**
- `effectMaterials.markMaterial` is the effects' GS graph, `clamp(texel x vertex colour) x brighten`, alpha the same
  product.
- Each mark and footprint carries its own four-corner `color` attribute (`fire.markGeometry`, `paintMark`).
- `surfaceShade.ts` fills it from the drawn world, which holds the game's colour in each draw's `color` attribute
  (`applyLighting`). A probe runs along the surface normal, `MARK_DEPTH` (4.8, the game's clip depth) either side of
  the hit, over the visible draws. It takes:
  - the drawn surface nearest the hit, skipping the blended draws where a solid one is met;
  - of its coplanar layers, the most opaque. On Vigilance, `ground_grassy.tif` fades out by vertex alpha over
    `cobble_road.tif`; the game puts a copy of the mark on each visual, so the one that shows is the opaque layer's.
  - its triangle's colours, interpolated at the hit.
- `Fire.setShade` and `Effects.setShade` take it (`main.ts`, per map).
- A mark that lands before its wall is drawn (the props stream in after the map shows) is asked again each frame,
  four a frame, until the wall is drawn.
- `FireState.lastShade` reports the colour the last mark took.

**Readings.**
- One colour for the whole mark stands in for the game's per-vertex colours over the clipped triangles. A mark is
  0.75-3.4 units across, and a world triangle's colour barely changes over that.
- The collision hull and the drawn world are separate meshes. The probe's 4.8 units cover the gap between them.
- The grenade's scorch (`grenade.ts`, the grenades' file) still draws bare. It should take `surfaceShade` the same
  way.
- A viewer mark was not clipped to its polygon, so on a stair's edge it hung past the step. Closed in §14.

**Evidence.**
- Pictures, in `test-fixtures/screens/effects/` (git-ignored, game data):
  - `marks-before-*.png`: the tree before the fix;
  - `marks-after-*.png`: after it;
  - `marks-pair-*.png`: the two side by side, for Frostfire's metal container, Desert Glory's stone wall, Bitter
    Jungle's dirt and Bitter Jungle's wooden stairs.
- Before, every mark is a light grey smudge with a pale rim. After, the holes are dark and the rim is the wall's own
  tone.
- No console frame of a mark was found. `logs/parity/s4_pcsx2` is two clients idle in a round (30/30 throughout).
  The evidence is the packet above.

**Verification.**
- `viewer/test/markShade.test.ts` pins:
  - the colour under a point, interpolated;
  - hidden draws ignored;
  - the solid base under a blended overlay;
  - the 4.8-unit reach;
  - the most opaque coplanar layer;
  - `markMaterial`'s graph reading the vertex colour, blended source alpha over, with no depth write;
  - a round's mark painted with the colour under it;
  - a late wall painted a frame later;
  - unity without a shade.
- `e2e/effects.spec.ts` ("the marks take the colour of the wall they are on"): Frostfire's container marks take
  (0.508, 0.508, 0.523, 1) and Desert Glory's stone marks (0.126, 0.123, 0.110, 1), with their pictures.

## 14. Round five: the mark clipped to the world, shaded per vertex (2026-09-29)

**The game's build, read whole** (`FUN_003b3ab0`, decomp 306491-306670). For each visual of the hit node flagged
`0x10000` (`FUN_003139e0` 213893), each triangle of the visual:
- **faces the round**: its stored normal (the visual's normal stream, `+0x40`, s16/32768) dotted with the round's
  direction brought into the node's frame (`FUN_003b3950` 306426) is below **-0.01** (306534); else it is skipped;
- **lies within 4.8** of the mark's plane: all three vertices, projected by the mark's matrix (`FUN_00307810` 206431:
  a look-at along the round, x and y scaled by `(w - 1) / (size * w)` and offset 0.5 -- the bitmap's u and v -- z the
  depth along the round), have `fabs(z) <= 4.8` (306632);
- **meets the square**: `FUN_003bf290` (313290) -- the projected triangle's u range and v range each overlap the
  square's (`DAT_004b5070`..`DAT_004b5068`; not initialised in the decomp, 0 and 1 by the matrix's offset).
- The triangle then goes **whole** to `FUN_003b3800` (306386) with its three vertices' colour words -- one pool entry a
  triangle (`iVar11 == 1`, 306654) -- and the GS draws it with the bitmap clamped.

**The budget.** None per mark: the loop has no cap. The cap is the pool's, and the pool counts **triangles**:
`FUN_003b3800` takes one entry from `FUN_003bf1a0` (313254: refused past `base + overflow`) for each triangle, and
`FUN_003bf110` (313233) trims whole entries back to the base, oldest first, each frame. `TEMP_DECAL_POOL` `BASE 150`,
`OVERFLOW 50`: 150 world triangles of bullet marks and footprints together. A mark over 1-5 triangles leaves 30-150
marks standing, not 150.

**In the viewer** (`viewer/src/markClip.ts`):
- `MarkClipper` walks the drawn world (the map group `surfaceShade` reads: visible meshes with a `color` attribute,
  less the detail and reflection passes and the flares), takes the triangles in the square's box, `MARK_DEPTH` either
  side along the round, and applies the three tests above. The facing normal is the winding's (CCW front, mesh
  SEMANTICS §6), turned by a mirroring placement.
- Each kept triangle is clipped to the square (Sutherland-Hodgman on u and v in [0, 1]); each output vertex takes the
  triangle's colour interpolated there, which is the gouraud colour the GS gives that pixel. The same pixels as the
  game's whole triangle under a clamped bitmap, drawn with less fill.
- **The node.** The game marks the hit node's visuals only. The viewer's world is one mesh per texture over the whole
  map, and a prop a mesh or instance per placement; so the node is "the world" or one prop placement, the one whose
  triangle lies nearest the hit under the square's centre (solid before blended). A mark on the ground by a crate stays
  off the crate.
- Every layer of the node takes its copy, as the game's per-visual copies do; a fading terrain layer's copy fades
  with its vertex alpha. `lastShade` is the most opaque layer's colour under the centre.
- One small mesh a mark, in world space, its buffers made once (`MARK_CLIP_MAX_TRIANGLES_READING` 32 world triangles, a
  buffer bound and not the game's). Nothing drawn under it yet: the bare square at unity, clipped again four a frame.
- Fire's temporary pool counts triangles (`TEMP_DECAL_TRIANGLES` 150), oldest marks hidden first. The footprints keep
  their own pool of meshes [the game shares one; not joined here]. The grenade's scorch (permanent pool) is clipped
  the same way, framed on the probed ground's normal negated (research 85 section 7.3; since 8a4e853e, §15).

**Readings.**
- The `(w - 1) / w` texel-centre scale of the uv is not applied (a 16-texel bitmap: 6 %).
- The viewer's node rule stands in for the game's node: a world chunk in the game can be smaller than "the world".
- A big triangle sloping away along the round is dropped whole, as the game drops it: at a grazing angle the far
  vertices pass 4.8.

**Cost** (`viewer/test/markClip.bench.ts`, a 1024 x 1024 world of 131k triangles in 96 world meshes plus 300 props,
512 random hits, 5.4 world triangles kept a mark): **0.08-0.12 ms a mark** mean (p99 0.2-0.4 ms) on the host under a
game run's load. Each geometry's cell index is built on the first mark that reaches it: 60 ms for that whole world,
once.

**Verification.** `viewer/test/markClip.test.ts`: a mark on a stair's edge stops at the edge; a lower step within reach
takes the part past it on its own surface; a mark in a corner covers both faces, each with its own colour; each clipped
vertex's colour equals the world's interpolated at that point; the facing and 4.8 tests; instanced props through each
instance's matrix, hidden draws skipped; the lift and the reused buffers; `Fire.setClip` (the clip, `lastShade`, a wall
drawn late); the pool counting triangles; a footprint and a scorch over a step's edge.

## 15. Round six: the clipped mark never clipped in the page (2026-09-29)

**The report.** Controller, the integration head: on Frostfire, walk, `setCamera({ yaw: 100, pitch: -3 })`, every
round on the container (material 25) left `lastShade` null and a light bare square -- `squareInto`, nothing kept;
`e2e/effects.spec.ts` "the marks take the colour of the wall they are on" timed out on it; the MP71 release sweep's
magazine at the nearest wall left no mark (not this cause: see the end of this section).

**Not the streaming.** `MarkClipper` walks the live group on every clip; nothing is snapshotted. With every world and
prop draw revealed, as `main.ts` builds it, the clip still kept nothing (`viewer/test/markClipMaps.test.ts`, RED).

**The cause: the frame looked along the round.** The container side the round meets is two triangles 20 x 15 units
(`container_blue01`, from (786.5, 115, 599.7) to (783.1, 130, 619.4)). The round comes in about 13 degrees off the
wall's normal; along it, one vertex lies 4.88 units from the plane through the hit, past 4.8, and the 4.8 test drops
the triangle whole. Every wall of the maps' size hit at any slant went the same way; the synthetic tests' small
triangles square to the round never did. §14's reading "a big triangle sloping away along the round is dropped whole,
as the game drops it" is **retracted**: the game shows these marks.

**The game's vector is the hit's normal.** `FUN_003d0ba0` (323919) hands `FUN_003139e0` `&uStack_20`, the hit
record's +0x10 scaled by -1 (`FUN_00309180(-1.0, record + 0x10)`, 323891); the record is `point, t, normal, node`
(+0x1c the node, 323818; 0x20 a record, `FUN_002d4c20`). `FUN_00307810` looks along that one vector and picks its up by it
(206461-206476), and `FUN_003b3950` tests facing against it: a triangle is kept when its normal is within 90 degrees
of the hit's (`n . -N < -0.01`). So the square lies flat on the hit surface, and a flat wall is at depth 0 whatever its
size and whatever the round's slant. [Reading: +0x10 as the normal rests on the record's layout and on the facing test
making sense only so; the round's direction there would keep back faces.]

**The fix.** `Fire.placeClipped` builds the frame along the hit normal negated (`markFrame(point, n, -n, side)`); the
footprints already did (`Effects.footfall`). Verified: `markClipMaps.test.ts`, Frostfire's container four rounds at
yaw 96.25-103.75 (0.508, 0.508, 0.523) and Desert Glory's stone at 36.25-43.75 (0.126, 0.124, 0.110), each equal to
the probe's colour there to 5 places and the mark's own vertices that colour.

**The grenade's scorch: done 2026-09-29 (8a4e853e).** `grenade.ts` `groundUnder` probes the game's column under the
blast (`FUN_003c7af0` 318876 -> `FUN_002d4c20`) and `scorchClipped` frames the scorch on that record's normal negated
(`FUN_003d0ba0` 323891), as the marks are; pinned by `viewer/test/grenadeScorchSlope.test.ts` (MP6's hillside `g157`).

**The MP71 "no mark" was not this.** The release sweep chose its heading by the least walk reach (yaw 135 from spawn
(1199, 45.7, 1450)); a level round from the eye along it meets only `INVISIBLE_DI` (72.1, 124.1, 147.4 units) to the
M4A1's range, and `INVISIBLE_DI`'s `PENETRATION` is 1, which `HandleIntersections` passes over by rule (`FUN_003c9b70`
320028-320030: `if (fVar15 != 1.0)`), so nothing was struck and no mark is the game's answer. The sweep's heading was
the defect: `tools/sweepHeading.ts` now picks the nearest first strikable surface (`PENETRATION` != 1) and records
`noSurface` when there is none (launch fix PL-1; `tools/test/sweepHeading.test.ts` pins the MP71 numbers).

## 16. Readings (named in the code, 2026-09-30)

| name | value | the game |
|---|---|---|
| `MARK_CLIP_MAX_TRIANGLES_READING` (`markClip.ts`) | 32 world triangles a mark | `FUN_003b3ab0` has no cap per mark (306654-306659): each kept triangle is a pool entry; 32 bounds the mesh's buffers (a mark is at most 3.4 units across) |
| `CANDIDATE_MAX_READING` (`markClip.ts`) | 256 candidates a clip | a buffer bound of the viewer's; the game walks the node's visuals (306470-306483) |
| `LIGHT_MAP_RECEIVER_ROW_READING` (`effectLights.ts`; LATER 1544, 2026-11-24, §10; reading, pending review) | `'skinnedBodyOnly'` | which receivers VuLightMap folds through lens row 2: a `CMesh` (visual type 1, `FUN_003b54e0` D:L307483-307488; `FUN_003b9760` D:L309959). The SEAL's skinned body is the model node's `vtype` 1 visual (research 78 s2.5); the held weapon and the gear are taken as not one (row 0), the weapon models' own `vtype` not read. Equal rows under the goggles, so nothing changes there. Settled by reading the `vtype` key of `WEAP_GEO`'s visuals off the disc |
| `SCORCH_PARTIAL_ORDER_READING` (`grenade.ts` `scorchClipped`) | the clipper's candidate order | a scorch that only partly fits the permanent pool keeps its first triangles in the viewer's order (oversized list, then the cell walk), not the game's visual walk (`FUN_003b3800` 306401-306417) |
| `WAIT_EQUALITY_HOLD_READING` (`effectRunner.ts`; LATER 1426, 2026-11-23, §1.1; reading, pending review) | 1e-9 | a timed WAIT's hold: a compensated sum in double held while elapsed + dt <= seconds + it, so a sum within rounding of the seconds counts as the original's equality (r0004 0x25f810-0x25f864). The original's dt is its game frame and never meets a disc wait's seconds; on the room's 1/60 grid it does, and this margin decides it as exact arithmetic would (256 of 256 plain sequences). Settled by a capture of a whole-sixtieth wait's end against a 60 Hz grid |
| `ZANIM_TIMELESS_STEP_READING` (`effectRunner.ts`; the while-census review's finding 2, 2026-12-04, §8; reading, pending review) | `'every command runs at dt 0'` | the stepper `FUN_00269da0` D:L114884-114891 (r0004 0x26a970) runs a command with no dt left only when its header carries the timeless bit (bit 17, `ZAnimCommand.timeless`) and ends the tick before one without it; the menus' runtime models it, this runner does not (the op carries no bit). MP81's `track_sound` commands all carry it (`sceneSoundMp81.devdisc.test.ts`), so the crane's start / stop cadence stands; `crane_onoff_N`'s valve writes do not. Settled by carrying the bit on the op and a census of what moves |
| `COUNTED_WAIT_FRAME_READING` (`effectRunner.ts`; LATER 1426, 2026-11-23, §1.1; re-valued by H494, 2026-12-14; reading, pending review) | the original's game frame, counted from the begin tick | a counted WAIT (flag 0x10) counts the original's game frames (525/15734 s) by the owner's ruling H494: the begin's tick the first, each `GAME_FRAME_DT` of the runner's time after it one more (`GameFrameAccumulator`); was the runner's ticks. Left: the begin's alignment within a tick (the original's falls on its frame grid). Settled by a capture of a counted wait's end (MP9's 100-frame part flight) against the room's grid |
| `ZANIM_UNREAD_OPERAND_PLACEHOLDER` (`effectRunner.ts`; LATER 310, ruling R2 as narrowed by the review's F1, 2026-10-22; narrowed by INV-RAIN F3, 2026-11-07, §21) | `'decidedElseFalse'` | an IF / ELSEIF holding an operand the reader keeps undecoded (`EffectCondition` `other`) and no host answers is folded with every answer of those operands: one result stands (the sourced operands decide it); a result the unread answer turns keeps the pre-fold false. Unread now: set 0 command 70, set 1's command 1, set 2's; set 0's 66 (`CAMERA_INDOORS`) and 72 (`PLAYER_INDOORS`) are answered from the floor since INV-RAIN F3 (§21) by the effect runner's host only (`EffectHost.answersIndoors`, `effects.ts`); on the world's display runs (`worldState.ts`), the doors' and the gates' hosts, which do not answer them, they stay unread (FIX-SOUND, 2026-11-07: asked there, the hosts' false took Frostfire's camera-state scripts' outdoor branch every pass, beside the audio's own layers). Their ticks' own acts are not modelled: settled by reading command 70's registering module and tick, and sets 1 and 2 (§18) |
| `STREAK_TICK_READING` (`particles.ts`; INV-RAIN F2, 2026-11-07, §21; reading, pending review) | `'oneGameTickBack'` | a streaked particle (type 3) is drawn from its place one game tick ago (`+0x10`) to its place now (`+0x20`): `FUN_00326350` projects both (D:L224670-224699), `FUN_00327cd0` writes the spawn place to `+0x10` (D:L225673); the step that copies the old place to `+0x10` is `FUN_003282b0` (0x3282b0), outside the decompilation, so "one tick" (`GAME_FRAME_DT`) is read from the two ends. The port's tail is one `GAME_FRAME_DT` of its own step back (`tickBack`), never past the spawn. Settled by a memory trace of `+0x10` / `+0x20` over two ticks, or a read of 0x3282b0 in the ELF |
| `PLAYER_INDOORS_FEET_READING` (`effects.ts`; INV-RAIN F3, 2026-11-07, §21; reading, pending review) | `'feetFloorInside'` | `PLAYER_INDOORS` (set 0 command 72)'s tick (0x2b3880, research 81 §10) answers bit 2 of the player's byte `+0x1060`, 0 with no player; what sets the bit is not traced, and the `m_inside` of the floor the ground probe picks under the player's feet stands in for it. No player (`setPlayer(null)`) answers false; a player whose feet the walk does not give (fly mode, a dead page watching) keeps the last answer, as the bit keeps its value while the player object lives (the review's F4, 2026-11-07). Settled by tracing the writes of `+0x1060` bit 2 |
| `UNTEXTURED_PARTICLE_BLEND_READING` (`effectMaterials.ts`) | source alpha | `FUN_003251b0`'s untextured branch (D:L223980-223983) sends PRIM 0xE6 (a sprite, `ABE` on, no texture) and no bind packet, so the `ALPHA_1` in force is the last bind's; which bitmap drew before is the frame's sort (§17) |
| `PARTICLE_LENS_ROW_READING` (`particleTint.ts`; R4P-245, 2026-11-24, §24; reading, pending review) | row 0 | which of the four lens rows (`0x4b4c70`) a particle draw folds through: the caller passes `FUN_003b7590(row, i)` the word `+0x10` of the particle's source (record `+0x10` the emitter, D:L225597; emitter `+0x4` its source, `FUN_00327cd0` D:L225646), not traced. The goggles set all four rows alike, so it changes nothing under them; under a lens that sets them apart it is read as the world's row 0 (which lens, if any: the setter's caller `FUN_00264580` writes rows by a 4-bit mask from the lens data, not traced; the lens flag is 0 under the thermal scope, Q245-PC2, so the fold never runs there). Settled by tracing what writes the source's `+0x10` (the `PARTICLE_SOURCE` handler) and the lens data's row mask |
| `TRACER_START_ROLL_READING` (`tracerFlight.ts`) | the page's effects generator | the start's roll is `rand() % 990` (`FUN_00197740`, D:L327213-327214; the start `(roll + 1) / 10` units down the shot, D:L327214-327223). The page rolls it with its effects' own generator (`Math.random` in the match pages), not the console's `rand()`: a cosmetic offset no other page or the room needs to share (#425's takeover, the merge controller's note) |
| `TRACER_SIDE_READING` (`tracerFlight.ts`) | `viewer-team` | ally is the viewer's own side, enemy the other; the anim is the ally's (`DAT_004b5340`) unless the round's model is the enemy's (`DAT_004b5330`), then the enemy's (`DAT_004b5348`) (D:L327204-327207), the round setting its model by `+0xb4` (D:L320544-320548). Confirmed against D:L479356-479360 by #425's first review |
| `TRACER_ORIENTATION_READING` (`effects.ts`) | x along the shot, rolled to the world up | the round builds the object's matrix -- an identity scaled by 7.5 (`TRACER_OBJECT_SCALE`, D:L320498-320502) times a rotation taking +x to the shot (`FUN_00306d40`, `FUN_00307170`, D:L320508-320514) -- and the launch sets it (`FUN_00315820`, D:L327256-327257); the roll about the shot (`FUN_00306d40`'s construction) is unread, the port's the world's up. Was: "the launch writes the place only" (#425's second review, finding 1) |
| `TRACER_RETIRED_ANIM_READING` (`effects.ts`) | runs out | the launch keeps the anim's handle in the slot's `+4` (D:L327210) and then writes 0 there (D:L327224), so the slot's free (`FUN_003d4ed0`, which stops a non-zero `+4`, D:L327136-327137) never stops a tracer's anim: it plays to its end (the `redpuffs`, the 0.3 s wait). Whether a follow source on the freed object still emits is unread; the port keeps the object where the flight left it until the run ends (#425's second review, finding 2) |
| `TRACER_REMOTE_COUNT_READING` (`netPage.ts`) | the shots this page saw this round | another player's every-fourth round is counted on the shots of that player this page has seen this round; the original counts the shooter's own `+0xb8` (`FUN_003cabe0`), and whether another console sees that number or counts its own is unread |
| `EFFECT_PARTICLE_DRAIN_READING` (`effects.ts`; R4P-255 EFFECT-CAP, 2026-11-24, §23; reading, pending review) | `'lastParticle'` | an ended instance whose particle sources drain is busy until the last particle they emitted has died (`ParticleGeometry.holds`), the lifetimes the disc's. The original hands a finished instance's sources that are active at the end (+0x38 count, +0x4c array; made only by `PARTICLE_SOURCE`) to `FUN_00329ab0` to drain (D:L118555-118567) and `GetAvailable` (`FUN_00270ef0` D:L119142-119214) counts it busy while one points at a live source; a drained source emits nothing and resets once its live count +0x130 reaches 0 (D:L226850-226862, 227390, 225624, 227145; read by the fresh review, 2026-11-24). Settled by capture Q-255 (the instance's state +3 and slot count +0x38 per frame) |
| `MOTION_CALLER_DIRECTION_PLACEHOLDER` (`effectMotion.ts`; LATER 1952 batch 2, 2026-12-02, §2; reading, pending review) | `"the file's bytes"` | a fixed launch (0x8) under 0x1000 / 0x2000 / 0x4000: r0004 `FUN_00263200` skips the framed branch (D4:L117093-117094) and builds v / a from the caller's type-7 / type-6 vectors (D4:L117157-117344), which the page's runs do not hold; the page flies the file's +0x24 / +0x30; no census or pinned program carries the flags; owed: a read of that context should one |
| `MOTION_FLOOR_AI_MAP_PLACEHOLDER` (`effectMotion.ts`; 2026-12-22, §2; reading, pending review) | `'the polygons alone'` | the floor probe's first answer in the original, the AI map's cell height (`FUN_002a43b0` D4:L155378-155427, `useAiMaps` 1 in both builds' data) | whether an online page of the original holds the AI map; then the cell read | open |
| `SCENE_HIT_VELOCITY_PLACEHOLDER` (viewer `worldState.ts`; 2026-12-22, §2; reading, pending review) | `'none'` | the killing hit's velocity a flight under 0x800 adds (`FUN_00274960` D4:L127650-127697, D4:L117440-117460): the round's, or a blast's push | the velocity told with `sceneDeath` (the wire) | open |
| `MOTION_FLOOR_BOUNCE_E_GE_1_PLACEHOLDER` (`effectMotion.ts`; LATER 1952 batch 3, 2026-12-02, §2; reading, pending review) | `'the e < 1 factor'` | a floor bounce with a coefficient of 1 or more: r0004 `FUN_00261ee0` scales v by a scalar the decompilation drops (`FUN_00326520(v, v)` D4:L116576, the `e < 1` branch's `1 - (1 - e)|v̂.n|` at D4:L116572-116574); the page applies that factor there too; owed: the instruction words at that address |
| `PROBE_PASSES_ADAPTATION` (`effectMotion.ts`; LATER 1952 batch 3, 2026-12-02, §2; a browser adaptation) | 64 passes | a bound of the page's on command 21's probe loop, which r0004 `FUN_00261ee0` runs while more than 0.01 s is left (D4:L116475) with no count; a piece wedged in a corner with a high coefficient can take many bouncing passes, and past the bound the page stops the tick's probes early (it was 4 before batch 3) |
| `PROBE_TICK_ADAPTATION` (`effectMotion.ts`; 2026-12-22, §2; a browser adaptation) | 0.01 s | the shortest step of a probing motion: the original's own bound (D4:L116475), which its ticks always pass and a fast screen's single frame does not; shorter frames are saved up |
| `DEBRIS_WORLD_CHILD_READING` (viewer `worldState.ts`; LATER 1952 batch 5, its review's F1 and the fresh read pilot/reads/debris-reparent-read-fable.md, 2026-12-02, §2; reading, pending review) | `'flownInTheWorld'` | a part-fly reparents its node to the world root before the flight -- its own `OBJECT_DELETE_CHILD` (54, `FUN_0025fa30` D4:L114913-114917) and `OBJECT_ADD_CHILD` (53, `FUN_0025fab0` D4:L114934-114951) to the reference named as the map (`FUN_00269e00` D4:L120906-120912), after a flag-2 translate put its translation at its world place (D4:L114049-114073, L117745-117763); `destroy_*` through `OBJECT_MAKE_WORLDCHILD` -- so the tick's local translation (D4:L116467-116469, L116742) is its world place; the page flies the world place and writes back through the parent it keeps; the save-parent bit only records the parent (`FUN_0026c1b0` D4:L122285-122293) for the reset (`FUN_0026c000` D4:L122224-122236); commands 53 / 54 run on a page's run since batch 5c (`DEBRIS_SETUP_ROTATION_READING`); MP12's `m17` renamed `mp12` at load (D4:L123538-123557); pending the H421 capture |
| `DEBRIS_SETUP_ROTATION_READING` (viewer `worldState.ts`; LATER 1952 batch 5c, 2026-12-02, §2; reading, pending review) | `'theSetUpRotation'` | a part-fly's set-up runs on a page's run: 54 starts the node's record, 19 with flags 0 records its reference's world 3x3 (`FUN_002642a0` D4:L117671-117677; the reference framed by `mapMeta.ts`), 53 to the map's root (`mapRootName`) makes it a world child; its flight then takes that 3x3 (else its own local 3x3) as its world rotation -- the euler seed, the height and the drawn rotation (parent^-1 x it, the page keeping the tree); every part-fly on MP12 / MP6 rolls (0x200, euler 0, no 0x100), so the roll overwrites that 3x3 from its first tick (D4:L116813-116820) and only the first tick's height reads it (D4:L116423-116455): the euler is drawn as the world rotation (before 5c, as the own one: MP6's `beer1` parts ~95 degrees off under their turned parent; `worldFlightDisc.test.ts`); `OBJECT_MAKE_WORLDCHILD` (`destroy_*`) records its node a world child with the world 3x3 it had; the height reads the node's LOCAL 3x3 (D4:L116432-116434: the last written, else its own -- the review's F1); not run: 19's flags 1 / 2 / 4, an add to another parent, and a second flight of the same world child in a round seeding from its world 3x3 (it seeds from the drawn one; no disc program seen) |
| `DEBRIS_BOX_READING` (viewer `worldState.ts`; LATER 1952 batch 5, 2026-12-02, §2; reading, pending review) | `'theNodesOwn'` | the flight's height is the node's own box (+0x40 min, +0x4c max; the disc's `tag_NODE_PARAMS` bbox) through its 3x3, each tick (D4:L116423-116455); where the node's +0x5f bit 6 is set r0004 takes another object's box (`FUN_002630c0` of the handle at +0x64, D4:L116425-116428), not read; a node with no box flies with height 0 |
| `MOTION_RERUN_EULER_PLACEHOLDER` (`effectMotion.ts`; LATER 1952 batch 4's review and batch 5b's read, 2026-12-02, §2) | `'theFileEachRun'` | each run starts its euler (+0x68) at the file's bytes; the original's runs are POOLED instances of the program (the fresh read pilot/reads/zanim-block-per-run-read-fable.md; reading, pending review): the runner hands begin and tick a pointer into the instance's own buffer (`FUN_0026b2b0` D4:L121717-121732; `FUN_0026a970` D4:L121402; `FUN_0026a960` D4:L121351-121357); a start takes the FIRST IDLE instance as it stands (`FUN_00271e00`, via `FUN_0025e130` D4:L114193-114197), else, under the `Anim_Params` flags' 0x80 and below the cap (flags & 0x7ffff) >> 13 (0: none), CLONES the last busy instance's live bytes (`FUN_0026e850` D4:L123899-123902, `FUN_00195800` memcpy D4:L13511), else starts nothing (D4:L125822-125832; the 0x80 read from the chain's tail instance, the cap from its head; and nothing at once when the head's +0x34 bit 0 is set, D4:L125762); a restart resets only the sequence headers (`FUN_0026b9f0` D4:L121977). So a roll or tumble without 0x100 starts from the instance's last euler -- or a busy one's live euler -- not the file's: `shell_eject` / `shell_eject_60` (0x2a2: clone, no cap) and every map part-fly (0xa2) on MP2 / MP6 / MP12, common `chunk_gray_small_mf`, `flybits_claymore` (0x2a2) and `crate_party` (0xa2), all clonable with no cap; MP6's `tincup1-6` (0x33), `lights_outdoor1-9` (0x23) and MP12's `spinner_hit` (0x32) roll without 0x100 and are NOT clonable, so a start while one runs starts nothing (disc census, 2026-12-02, and its review); the caps the port does not hold: `HE_firestreak` 20, `flyparts` / `flybaseparts` 15, `flytankparts` 10, `bullet_hit_person` 5, `50gallon_fuel_explosion` 2, `breakapane` 2 / 4, `c4` 1. v / a are recopied under 0x8 / 0x10 and gravity added after (D4:L117423-117429): unaffected. Owed: the instance pool built (LATER 1952 batch 5d, the controller's word) and a capture of the carried euler |
| `EFFECT_RUN_SPIN_PLACEHOLDER` (viewer `effects.ts`; LATER 1952 batch 4's review, 2026-12-02, §2; pre-existing) | `'notTurned'` | an effect run's flight does not turn its 0x100 spin (D4:L116798-116812); under 0x200 / 0x400 the euler write overwrites it each tick, so only a spin alone differs; no pinned motion carries 0x100; owed: the spin in `Effects.motion` as `spinBegin` runs it |
| `MOTION_BOUNCE_SEQUENCE_PLACEHOLDER` (viewer `effects.ts`; LATER 1952 batch 3's review B1, 2026-12-02, §2; reading, pending review) | `'not started'` | a bounce event's sequence (its material entry's, else +0xa), which r0004 `FUN_00261ee0` starts with or without 0x20 (D4:L116747-116756): the page counts it (`stats().unstartedSequences`) and does not start it, nor does a placed node's flight (`worldState.ts` `flightBegin`, batch 5a's review F4) -- on the disc only common `drop_cigarette` names one (`bounce_sparks`, +0x0a, all 34 maps; batch 5b's census, research 448 s3), inert while no smoking guard plays; its start (the first idle sequence of the name) is LATER 1195's; no pinned casing names one; owed: batch 5 starts it as the program's sequence by name |

## 17. Round seven: the particles' bitmaps (the owner's Desert Glory report, 2026-10-07)

The owner's playtest frame of Desert Glory (main `003477bc`, an online match) showed the rubble's smoke as flat
opaque grey squares stacked into steps, and a dark square at the burn barrel. Every block pixel is `(102, 102, 102)`
out to its edge: the rubble smoke's colour key 0.4 times 255, fully opaque, unfogged and unbrightened. That is exactly
the viewer's untextured effect material (vertex colour, alpha 1, no blend, depth written) drawing
`smoldering_rubble`'s particles, so in that session the particles were drawn **without their bitmap**, and the
fallback drew each one as an opaque block.

**What the original draws** (`FUN_00327910`, D:L225440-225608, the per-particle draw record; `FUN_003251b0`, D:L223927):
- The record's bitmap is the particle's own (`+8`, set at the spawn for a random-mode source, flag A 0x4000000), or,
  when it holds none, `FUN_00328a50(t)` (D:L225586-225589): the entry of the source's list whose `t` is the last at
  or under the life fraction, clamped to the list (D:L226050-226083). A life-stepped source (flag A 0x8000000) changes
  bitmap through each particle's life.
- No bitmap (`uVar7 = 0`, D:L225590-225591) is not "skip": `FUN_003251b0` draws the untextured sprite, PRIM 0xE6 --
  `ABE` on, no texture (D:L223980-223983) -- blended by its RGBA's alpha. The colour is the key times 128
  (D:L225585) as the GS's own 8-bit value, so a key of 1.0 is 128 of 255 untextured, and 1.0 of the texel textured.

**The port deviated twice.**
1. The untextured fallback was opaque (`effectMaterial(null)`: blend none, alpha 1, depth write) where the game's is
   a blended sprite. Now a particle with no bitmap is the GS's untextured sprite (`effectMaterial`'s `vertexAlpha`):
   its colour the key times 128/255, its alpha the key, blended (`UNTEXTURED_PARTICLE_BLEND_READING`), no depth
   write. A bitmap no library holds is real on every map: `fire_very_large`'s `fire101.tif` and `fire102.tif`.
2. A life-stepped source drew only its first bitmap. Frostfire's tower flames (`firey_flames` at `r_tower_flames`,
   both sources flags A `0x3a7fbfd3`) step `fire_hardedge.tif` (additive) from 0, `cloudpuff01.tif` (source alpha)
   from 0.4 and `effect_mist.tif` from 0.8; the viewer drew additive fire for the whole life, a bright blob with no
   smoke. Now `particleTextureAt` picks the bitmap each frame (`@s2u/scene`; `particles.ts` groups by it).

**The release maps.** Frostfire (MP2): its one ambient effect is `firey_flames` -- deviation 2 applies (fixed);
the before/after pictures are in the change's report. Vigilance (MP51): `water_drain`'s spray
(`waterspray.tif`, random mode, source alpha) -- neither applies. Crossroads (MP72): no ambient particle source.
Desert Glory's smoke (`fire_smoker1`, `smoldering_rubble`, `cig_smoke`) is random mode, one `cloudpuff01.tif`,
source alpha, and the libraries hold it on the served tree and the disc image alike (`test/particleTextures.test.ts`).

**Not reproduced.** Why the owner's session drew those particles without their bitmap was not found. On this host
the bitmaps load and the smoke draws soft in every run tried (headless, WebGL2 and WebGPU): `/testroom` offline in fly
and walk mode, `/testroom` online with two pages and the match server, the front end's match on Frostfire, and the
effect data read through the served tree, the extracted disc and the `.iso`. With the fallback fixed, a particle that
loses its bitmap is a translucent sprite, not an opaque block; the cause in the owner's session is open (§8).

## 18. The IF's condition: the effects fold it as the menus do (LATER 310, 2026-10-22; reading, pending review)

**The function.** The effects' `IF` is the menus' `IF`: one zAnim command table, registered once into the context at
0x414bb0 (`FUN_0025bc20`, D:L106866: `IF`'s tick 0x25e7a0; `ELSEIF` and `ELSE` 0x25e6d0, D:L106867-106868; §1), one
dispatcher reading that table (`FUN_0026a6e0`, the table at the context's +0x30, D:L115192), and the instance tick that
steps every sequence of every animation with that context (`FUN_00270220`, D:L118642; research 106 §2). `IF`'s tick
`FUN_0025e7a0` puts the pc on the condition's first token (+8, D:L108217) and evaluates it with `FUN_0025e960`
(D:L108218), the evaluator research 106 §3 reads for the menus and the round's cues use (`viewer/src/roundCues.ts`
`evaluateCondition`); a `WHILE` the same (`FUN_0025e630`, D:L108140). So the effect runner's rule is research 106 §3's:

- the operands left to right, each folded into the value by the operator pending before it -- 3 OR, 2 AND
  (D:L108339-108351 for a group, D:L108398-108409 for an operand); a pending 0 or any other byte gives false
  (D:L108335-108337, D:L108394-108396); the first operand is the value. **No precedence, no short circuit**: every
  operand reached runs (D:L108380, D:L108389), so a `RANDOM_WEIGHT` draws whatever the value so far;
- 1 NOT flags the next operand or group (D:L108369-108372, D:L108329-108332, D:L108383-108386);
- 4 `(` evaluates up to its 5 `)` as one operand (D:L108325-108327); `)` returns the value (D:L108366-108368);
- **the end**: an operand met with a value and no operator pending puts the pc back on the token before it and returns
  the value, before running it (D:L108375-108379). That is how every condition ends -- on the command after the IF --
  and it is the edge: two operands with no operator between them end the condition at the first. The second is not
  asked; when the condition holds, `FUN_0025e7a0` returns done (D:L108276-108280) with the pc on the first, the step
  moves past it, and the second and every token after it run as statements before the branch.

**The port.** `EffectRun.holds` (`viewer/src/effectRunner.ts`) folds through `evaluateCondition` (the cherry-pick of
PR #427's 44ad46966, d7c2ca898). Before, it asked every token -- an operator answered false by every host (the world's,
the doors', the effects') -- so a condition with an operator always took its else branch, and two operands with no
operator between them were both required. Two rulings of the seat (2026-10-22, endorsed by the merge controller under
OT.R53 as a choice between readings; reading, pending review) bound it:

- **R1: the adjacent pair is recorded, not modelled.** The disc holds one: MP64's `bugs_flying`, sequence `NA`, IF @1,
  `set 0 cmd 66 set 0 cmd 72` -- M51's copy of the same program reads `set 0 cmd 66 OR set 0 cmd 72`, so MP64's lost its
  OR. In the original, when cmd 66 holds the condition is true and cmd 72 runs as a statement before the branch
  (D:L108375-108379); the port's condition is cmd 66's value, the second never asked (`effectRunner.test.ts`), and the
  statement run is not modelled. Unreachable today: cmd 66 is an unread operand (R2), so the IF reads false before and
  now. What settles it: M51's copy against MP64's (the pair is MP64's data, not a second form), and cmd 66's host read
  -- what it answers on MP64's bugs.
- **R2: an unread operand decides nothing on its own** (`ZANIM_UNREAD_OPERAND_PLACEHOLDER`, `effectRunner.ts`; narrowed
  by the review's F1, the seat's ruling, 2026-10-22). An operand the reader keeps as an undecoded command
  (`EffectCondition` `other`) has no host that answers it from a source: every host (the world's, the doors', the
  effects') answers it false, unread. Before LATER 310 that guess was masked -- a condition with an operator read false
  whatever it held -- and the fold's `NOT` would make it a taken branch. So a condition holding one is folded with every
  answer of its unread operands, true and false, its sourced operands asked once each, in order, as the fold reaches
  them. **Where every answer gives one result, the sourced operands decide it and it stands** -- `Corpse_Found`'s
  `set 2 cmd 33 OR valve_aware == 1` holds at `valve_aware` 1 whatever cmd 33 answers (D:L108398-108402). **Where the
  unread answer turns it, the condition keeps the runner's pre-fold result, false.** A condition with more than 8 unread
  operands is not tried and reads false (a bound of the port's; the disc's conditions stay under it, the dev-disc test).
  **A caveat neither form models:** the original runs every operand (D:L108380, D:L108389), so an unread command's tick
  may act -- set a value, start something -- whatever its answer; the port runs none of them. What settles it: the hosts
  of set 0 commands 66, 70 and 72 (their registering module and ticks; numbered past `FUN_0025bc20`'s base set,
  `ZANIM_COMMAND_NAMES` ends at 61), and of set 1's command 1 and set 2's commands below. The conditions R2 keeps at the
  pre-fold false (38 of the 463 rows that changed before it; the operand, why no host answers it, where):

  | unread operand | why the hosts cannot answer it | rows | programs (archive) | maps |
  |---|---|---|---|---|
  | set 0 cmd 70 | registered past the base set, its module and tick unread | 1 | `shell_smoke_med` (CZANIM; `IF NOT set 0 cmd 70` -> `FAIL`, called by every muzzle) | all 34 |
  | set 0 cmd 72 | the same | 1 + 24 | `check_camera_inside_state1` (CZANIM, all 34; MZANIM, 16 maps), `badhelo_anims` (M62), `helo_anims` (M82): `ELSEIF NOT set 0 cmd 72` | 17 + all |
  | set 0 cmd 66 | the same | 2 | `check_camera_inside_state` (MZANIM): `ELSEIF NOT set 0 cmd 66` | MP1, MP2 |
  | set 1 cmd 1 | the UI set's bound function (`ui::UI_COMMAND`, research 106 §4): the menu's host, not the effect runner's | 3 | `exit_load_screen`, `intro_onstart` (LDZANIM, the loading screen's; not the effect runner's) | all 34 |
  | set 2 cmd 22 | a third registered set, unread | 5 + 2 | `SE_Soldier2_start`, `SE_Soldier3_start` (M71: `NOT set 2 cmd 22`), `moreobj` (M51: `alarm >= 3 AND NOT set 2 cmd 22`); the round script on M51, M81 | 3 |

  Given back to the fold by F1 (36 rows): `Dead_Guy_1` and `Dead_Guy_2`'s `Corpse_Found` (`set 2 cmd 33 OR
  valve_aware == 1`, `== 3`) on M61, M62, M63, M71, MP64 and MP82 (24), and 12 of the round script's (set 2 commands 11,
  18 and 22 beside a sourced operand that decides). The table is the sweep's (`tools/effectConditionSweep.ts`): a row
  LATER 310 changed before R2 and leaves unchanged after it, by its `set N cmd M` tokens (each sub-command's header,
  `conditionHeaders`).

The other edges the sweep counts are unreachable by the runner today: seven trailing operators, all campaign `WHILE`s
(`NOT set 2 cmd 22 AND NOT` on M51's `TurretComment`, M52's `Stealthover`, M83's `bottom1_start` / `bottom2_start`
`ambient`; a bare `NOT` on M63's `VO_Call19`, M71's `AIRSTRIKE`, M83's `Cargo_Hold`), where the original reads the body's
first command as the last operand and the runner reads a conditional `WHILE` as false (§8); and ten empty `()` groups,
all round scripts (`( set 2 cmd 22 ) OR ( )` on MP6's, MP10's and MP11's `Rescue1-3`; `POBJ5 != 1 AND ( )` on M63's
`VO_Call13`), where the original returns its saved register (research 190 U9) and roundCues' fold false. No leading
operator, operator byte outside 1..5, unbalanced group, or condition followed by an `EXPRESSION` or by nothing.

**The sweep** (`tools/effectConditionSweep.ts`, printed by `tools/sweep-effect-conditions.ts`, held by
`tools/test/effectConditionSweepDisc.test.ts`): every zAnim archive of every map archive of the disc's `RUN` (34),
read through `@s2u/archive` and `@s2u/scene` (`parseAnimSets`, `decodeEffectProgram`) and the viewer's
`readActionRecords`; each IF and ELSEIF whose tokens carry an operator, or two operands and more, run through the
viewer's `EffectRun` before (the base's every-token truth) and now, at the initial state (every valve 0: the world and
the doors clear their valves at the round's reset) and at every state of the valves it names (each test's operand and
its neighbours, and every value a program of the map sets), a draw or a range test either way. "Who runs it" is the
data's: the `actions.rdr` record that names it, a destructible, an autostart, the program that calls it.

**What it found** (2026-10-22, the dev-disc test's run, R2 as narrowed in): 15,183 IF / ELSEIF conditions on the 34
maps' zAnim archives; the ones the change can reach -- an operator, or two operands and more -- make **617 grouped rows**
(a condition per map, the identical ones grouped across maps; the common `CZANIM.ZAR` and `LDZANIM.ZAR` on all 34).
LATER 310 changed 463 of them before R2, 389 after its first form, **425 after F1** (76 at the initial state, 349 at a
state a valve reaches); 3 more are **not enumerated** -- M51's round-script `FailRecon` @1, `PRIMARY_5` @19 and
`PRIMARY_2b` @12, past the sweep's 256-state cap, which likely change and are counted apart -- and 189 never change. Of
the 425: **393 in the round script `objectives`**, which the effect runner does not run (roundCues' reading; the room
owns the round), counted, not pinned -- `LDZANIM.ZAR`'s four rows are all unchanged; **32 where the runner can reach
them**, pinned (`CHANGED`): the 24 `Corpse_Found` checks R2's F1 gave back (above; each now takes its branch at
`valve_aware` 1 or 3, where it ran else) and these 8, what changes visibly first:

| map | program, sequence, op | who runs it (the data's) | condition (our reader's tokens) | before | now | its branch / else |
|---|---|---|---|---|---|---|
| MP62 | `gate_openclose2`, `NA`, IF @0 | SWITCH `epanel_di2` (valve `woodgate`), SWITCH `epanel_di3` (valve `woodgate2`) | `woodgate == 0 OR woodgate2 == 0` | else at every state | its branch at the initial state and with either valve 0; else with both off 0 | sets both valves 1, `.SWITCH_SMALL`, `relatedopen`, the handle's motion, `gateopen` when `set_access2 == 0` / the same with 0 and `relatedclose`, `gateclose`: **Enowapi's wood gate takes its open branch on the first pull** (research 174: up 35 over 3 s) where it took `gateclose` |
| M51 | `moreobj`, `Sleeper4`, IF @1 | autostart (campaign) | `Patrol1_valve_alive == 0 OR Patrol2_valve_alive == 0 OR Patrol3_valve_alive == 0 OR Roadwatch2_valve_alive == 0` | else | its branch while any is 0 (the initial state) | `set 2 cmd 1`, `stopSequence Sleeper4` / an ELSEIF on `set 2 cmd 22` (R2: false) |
| MP53 | `chopper_rescue1`, `start`, IF @1 | called by the round script | `mp_round_count == 1 OR mp_round_count == 3 OR mp_round_count == 5` | else | its branch on rounds 1, 3, 5 | `OBJECT_MOTION_SI_SCRIPT`, `call chop_hover` on both sides (the scripts differ by their payload) |
| MP53 | `chopper_rescue2`, `start`, IF @1 | the same | the same | else | the same | the same |
| M63 | `int_low7_start`, `on_aware4`, IF @2 | named by no data (the C code's, by name) | `Int_Main_Amb == 1 OR Int_Main_Amb == 2` | else | its branch at 1, 2 | `set 2 cmd 28`, `set 2 cmd 10`, wait 3 s / nothing |
| M63 | `int_main1_start`, `on_aware4`, IF @2 | the same | `Int_Main_Amb == 1 OR Int_Main_Amb == 3` | else | its branch at 1, 3 | the same |
| M63 | `int_main2_start`, `on_aware4`, IF @2 | the same | `Int_Main_Amb == 1 OR Int_Main_Amb == 3` | else | its branch at 1, 3 | the same |
| M63 | `int_main6_start`, `on_aware4`, IF @2 | the same | `Int_Main_Amb == 1 OR Int_Main_Amb == 2` | else | its branch at 1, 2 | the same |

Of the 32 only the first is a program today's port runs: an action's animation through the world
(`WorldState.executeAction`), the gate's motion PR #427's to draw; the campaign maps' programs, the AI's `Corpse_Found`
(named by no data; the C code's, by name) and the round script's calls are not run. The whole table, every row and state, is the tool's
output (`SOCOM_PC_ROOT=<desktop tree> npx tsx tools/sweep-effect-conditions.ts`).

## 19. The tracer: the zAnim on a flying object (2026-10-21; rewritten 2026-10-23, #425's takeover; reading, pending review)

**Which round.** The round's tracer branch (`FUN_003cabe0` D:L320537-320553) draws one when the weapon's round count
(`+0xb8`) is a multiple of 4 (§4's `tracerRound`). It sets the round's model by its kind `+0xb4` -- 0 the ally's
(`DAT_004b5338`), 1 the enemy's (`DAT_004b5330`); the turret's round is 1 (D:L300350, research 215 §7.6) -- launches it
(`FUN_003d5030`, acceleration `DAT_003e1570` = 400, the pool `0x4b5260` of 100), and puts the model back
(`DAT_004b5328`).

**The launch** (`FUN_003d5030`, D:L327184-327240). No free slot: nothing (D:L327184-327185). A shot shorter than 70
units: nothing (D:L327195-327196). Then, with `DAT_003e1568` set -- it is 1 in the disc's ELF -- the object's model is
cleared (`FUN_003178a0(obj, 0)`) and the zAnim is started on the object (`FUN_00272bb0(anim, 1, 3, obj, 0)`): the ally's
`DAT_004b5340` unless the model is the enemy's, then the enemy's `DAT_004b5348` (D:L327199-327211). So the original draws
no line-strip model for a tracer at all; what is seen is `tracer_ally_anim` or `tracer_enemy_anim` (each a `redpuffs`
source, `effect_spark01.tif`, then a 0.3 s wait: `scene/test/effects.test.ts`), the turret's round the enemy's. The
object starts `(rand() % 990 + 1) / 10` units -- 0.1 to 99.0 -- down the shot from its origin (D:L327213-327223;
`TRACER_START_ROLL_READING`), at speed 0 (D:L327231), its end the round's end, its range the weapon's
(`FUN_003d27f0`: the record's `+0x3c`, Maximum_Range in world units, research 91) or 300 without one (D:L327232-327236).

**The flight** (`FUN_003d4bf0`, D:L327055-327093), once a game frame from the world's projectile tick (`FUN_003d1f90` ->
`FUN_003cc990`): the speed grows by `dt x 400`; past the range the tracer retires where it is; otherwise it steps
`speed + 1` units toward its end -- the direction taken afresh (`FUN_003090a0`), the step not scaled by `dt` -- and a step
that would pass the end puts it there and retires it. A retired one is freed on the next frame (`FUN_003d4ed0`,
D:L327043), so it is drawn at its end for a frame.

**The object.** The round builds the tracer object's matrix -- an identity scaled by 7.5 times a rotation taking +x to
the shot (`FUN_003cabe0` D:L320498-320514) -- and the launch sets it (D:L327256-327257). A retired tracer's zAnim is
never stopped: the launch zeroes the slot's anim handle after starting it (D:L327210, D:L327224), so the free
(`FUN_003d4ed0` D:L327136-327137) has nothing to stop and the anim runs out (`TRACER_RETIRED_ANIM_READING`).

**The port.** `scene/src/tracerFlight.ts` is that launch and flight; `viewer/src/effects.ts` starts the kind's zAnim on
the flight's object and steps the flight in whole game frames of the page's time, freeing the retired ones first; the
object is turned along the shot and scaled 7.5 (`TRACER_ORIENTATION_READING`, `TRACER_OBJECT_SCALE`); a retired one's
anim runs out where the flight left it. The round's weapon carries its range
(`FireWeapon.range`, `Maximum_Range x UNITS_PER_METRE`). A map without the kind's zAnim draws no tracer from the
effects, and `Fire` keeps its one-frame line. `?devmode&tracerhold` (`tracerHold`) is a dev instrument, not the
original's: a tracer is put at its end and kept, off unless that URL flag is set.

**Was (#425 as filed, refuted by its review, 2026-10-23).** The map's line-strip model (`tracer`, `tracer_ally`,
`tracer_enemy`: one 30-unit strip, `white8x8.tif`, alpha only at the tip) cloned and flown from the muzzle at `½·a·t²`
per page frame, the turret on `tracer` and an absent `tracer_anim`, no 70-unit minimum, no start offset, a full pool
evicting its oldest, with a near-plane clip and a tip clearance for the line. The model decoding (`effectModels.ts`'s
line strips) stays: the strips are the disc's, though no tracer draws them.

**The turret's count across pulls.** The port's tracer number is `TurretPage.fired`, from 1 at the mount, passed as
`round().count` into `tracerRound`. It is zeroed in `setHeld` when the held turret changes, and not when the trigger
is released (turret `+0x2b0`, D:L300351-300353, research 215 §7.6; whether a release clears it is unread).

**Who sees which.** The page's own round is ally (`tracerKindFor` with the viewer's side). A turret weapon, ids
205-229, is the turret's kind, another player's included. A remote shot uses the same every-fourth rule, counted on the
shots this page has seen of that player this round (`netPage`), ally when that player's team is the viewer's
(`TRACER_REMOTE_COUNT_READING`: the original counts the shooter's own `+0xb8`; whether another console sees that number
or counts its own is unread). A through-surface copy of the round plays the impact only.

## 20. Smoke visibility: original distance fade and sorting (2026-10-27)

The reported see-through smoke prompted a current-main investigation at `b21f4c2b2`; the record and rendered
diagnostic limits are in [the investigation plan](../plans/2026-10-27-smoke-visibility-investigation.md).

**Distance fade is original behavior [reading].** Re-read from the original game ELF's decompilation:
`FUN_00266830` squares the command's near/far endpoint fields and stores their reciprocal spans
(D:L113213-113243). `FUN_00327910` computes the particle's camera-relative distance squared
(D:L225490-225494), passes it directly to `FUN_003286d0` (D:L225506), and multiplies the sampled particle alpha
by that fade before GS colour conversion (D:L225579-225585). `FUN_003286d0` returns zero outside its endpoint
limits, a linear-in-squared-distance fade across each transition, and one between them (D:L225901-225919).
The caller does not draw when the multiplier is at most 0.01 (D:L225507). There is no explicit zoom multiplier
in this per-particle fade call; this does not establish every scope path's complete rendered result.

The disc reader decoded the MP2 and MP6 `smoke_stream` large-puff sources with near `[0,0]` and far `[100,500]`.
For those fields, the far multiplier is one through 100 units, `(250000 - distanceSquared) / 240000` between
100 and 500, and zero from 500 onward. This is not the puff's final opacity: texture alpha, lifetime colour keys,
overlap and camera position also matter. Source-alpha blending and these fade rules do not specify a completely
opaque wall at every distance. The earlier investigation's distance-dependent visibility is therefore not, on
its own, a demonstrated departure from the original. Removing this fade would need an explicit adaptation decision.

**A near pair whose end is below its start culls at the start [reading, pending review] (LATER 1249, 2026-11-19).**
`FUN_00266830` stores the near pair squared as the disc writes it (D:L113213-113226), and `FUN_003286d0` tests, in
order: 0 at or past the far end or at or inside the near start; the far ramp alone past the far start; the near ramp
inside the near end; else 1 (D:L225901-225919). A pair [100, 0] therefore hides the particle within 100 u of the camera
and never ramps; [0, 0] -- and no near pair, the constructor's default (`FUN_00328e90`, D:L226252-226275) -- hides only a particle at the eye. The page had skipped a near pair whose end is 0 and multiplied the two ramps
where both held; `particleFade` now follows the original's order (`scene/test/effects.test.ts`,
`viewer/test/sparkNearFadeDisc.test.ts`, which pins MP73's set). Six sources carry such a cut -- `spark_streak`
[100, 0] and [30, 0], `spark_streak1` [50, 0], `spark_streak2` [100, 0], `grenade_water_spray` [100, 0], `BigRing`
[100, 0] -- on every map by the weather seat's census of 2026-11-19 over the 22 maps' programs through the repository's
readers (a run not recorded in the tree; only MP73's set is held by a test). PC 3's isolation renders (agent-mail
`evidence/weekend-mega-2026-11-14/l1248-iso`, a rendered browser run judged by eye, before this fix) showed FRAG_sparks'
`spark_streak` alone drawing the M67's white "shard" discs, which the original's capture lacks. **Whether the cut
removes them there is not shown**: the page's burst was placed by eye ~112 u from the frag9 eye, so sparks flying
sideways or away stay past 100 u and are drawn under the original's rule too; a render after the fix settles it, and
if discs remain, their look -- grey 0.5 at alpha 0.3 to 0 (the colour keys), drawn as wide white lenses -- is the next
read (the review of 85c86e990d, F1). Still unread after those renders (LATER 1248/1249, named, not guessed): the C4's fireball reads as a
ring with a grey core where `bsmoke_explode_large`'s puff lies over `fire_explode_small` (the one-list distance sort,
`FUN_00326a00`: read 2026-11-19 -- `bsmoke_explode_large`'s `firepuff` is `fire_explode_small`'s source with only its
texture swapped, two identical clouds at one spot, which the page's per-texture batches draw one over the other where
the original's one list interleaves them; LATER 1264, its cost measured before any build); the M67's round puff against the original's tall column
(`bsmoke_explode_large`, `dust_explode_long`); the original's long left-drifting ground trail, which no child of
`frag_grenade` draws on the page (a capture may be needed); the original's white flash ball at ~0.07 s (none of the
five children draws a sprite; `frag_grenade_stone`'s `firepuffStone` is the page's small orange speck).

**The M67's three open looks, read at the source (LATER 1248 #3-#5; the weather seat, 2026-11-20; reading, pending
review).** MP73's `frag_grenade_stone` tree was read through the repository's readers. **None of the three is settled by
the data or the code**, so nothing is built; the capture that would settle them is the Shadow job
`agent-mail/handoffs/stage2/JOB-weather-1248-m67-look-capture.md`.
- **The flash ball (#5).** The only sprite alive at f2 is `firepuffStone`:
  - explosion2.tif, additive;
  - keys white (1, 1, 1) to (1, 0.8, 0.6) to (1, 0.2, 0), alpha 0.3 to 0;
  - size 1.4-1.9, scale 1 to 6 at 0.4 of its life;
  - life 0.16-0.25 s.

  Its type is 4, which writes no type: `FUN_00266830` skips the store when the nibble is 4 (D:L112843). A fresh source's
  type byte is 0: `FUN_0026ea20` makes it with `FUN_0032b120` -> `FUN_0032a800` -> `FUN_0032ab20`, which zeroes +0x3c
  (D:L227381). `FUN_00324c70` draws type 0 with `FUN_003251b0` (D:L223768-223769).

  So the page's square sprite is the original's path, and the ball's cause lies elsewhere: `light_flash_large`'s pass
  (§10), the texel, or a draw the page lacks. The capture's GS dump of f1-f3 names the draw.
- **The column (#3).** `firepuff` (`bsmoke_explode_large`):
  - random y velocity 0..240, accel +400, friction 30, life 2.2-3 s.

  The page integrates it in the original's order. That order was read from the ELF's disassembly at 0x3282b0, a
  function outside the decompilation (the review of 1b23ad325e): age, then position += v dt, then v += accel dt, then
  the friction (`k dt` halved to at most 0.5, `1/P(x)`, squared back; `frictionFactor`), then the wind (the friction
  stage's pull toward it, r0004 `FUN_003458c0` D4:L246993-247021 -- r0004's export holds the step: §25.2).

  At the game frame's step (`GAME_FRAME_DT`, 525/15734 s) the friction is 0.57 a step and the terminal rise ~18 u/s. A
  particle starting at the mean 120 u/s is then ~15 u up at f12 and ~36 u at f48: the page's column, there only by
  f36-f48. These figures hold at that step only. The page steps its particles at the display's frame time
  (`matchMount.ts`: `Math.min(frameTime.frame(now), 0.1)` to `effects.update`), so the rise moves with the display, and
  not monotonically. The position and accel terms are first-order steps, and the friction jumps wherever `k dt`
  crosses 0.5 x 2^n, where the halving starts. For `firepuff`, k dt is exactly 0.5 at dt = 1/60:
  - at dt <= 1/60, ~16.8 u/s and ~33 u at f48;
  - just above 1/60, ~20.5 u/s and ~40 u;
  - at exactly 30 Hz, ~14 u/s and ~30 u;
  - at 144 Hz, ~22.9 u/s and ~43 u.

  So a 60 Hz display swings between ~33 and ~40 u (the delta review of 283b2662c0, N1). The step is LATER 1274: a
  game-frame accumulator, ruled 2026-11-20.

  Which source carries the original's fast column is not read; the capture's per-frame particle trace, each particle's
  source named, is what settles it.
- **The trail (#4).** `dust_ground_roll`'s `grenade_dust_ground` is the frag tree's only ground source:
  - its base velocity is the context's normal times the f32 at +0x20 (`FUN_00266830`, D:L113024-113037), which is 0 on
    the disc;
  - its random velocity is +-140 in x and z, symmetric;
  - but its accel is [-10, -20, -10] (friction 2, life 2.6-3 s): about 16-20 u of drift toward -x and -z over its life.

  Other terms in the tree are lopsided too:
  - `spark_streak` accel [-560, -1000, -560];
  - `grenade_dust01` random x and z [-50, 30];
  - `grenade_dust02` random z [-50, 40];
  - `frag_grenade`'s motion launches the `FRAG_sparks` node one way, along (0, 0.556, -0.444) or (-0.444, 0.556, 0).

  The dust roll's accel is the only one-way term in the ground source, and the data argue against it as the trail:
  - **The size.** By f12 and f24 the accel alone moves a particle -0.64 u and -2.35 u an axis, against the random
    140 u/s's reach of ~47 u and ~78 u (the page's integrator at the game step).
  - **What the runs show.** Two observations, two kinds. The page's sheet, with the same accel, is gone by f24 with no
    visible drift: a rendered browser run (`l1248-iso` run 4; c4frag-visual's `page-frag.mp4`). The original's trail
    is about a third of the frame long by f12-f24: the capture, judged by eye (c4frag-visual's `orig-frag.mp4`,
    `SUMMARY.md`).
  - **The direction.** Under the original's frag9 camera (c4frag-visual's `cam-frag9.csv`), right = up x back =
    (-1.00, 0, -0.01). That assumes a right-handed view basis; the right axis itself is not recorded. It is borne out by
    `cameras.txt`: the page set to the same eye and yaw (right = -x) matches the original's grass clumps within ~10 px,
    which a mirrored view would not. So -x is screen RIGHT and -z points toward the eye, and the accel would carry the
    sheet right, against the original's leftward trail.

  Still open: another program, wind, or the thrown grenade's velocity. The capture's second camera, particle trace and
  the grenade's velocity settle which. *(2026-12-15, §25.2: L1248-PC2's trace answers the wind's part -- `DustRoll`'s
  weight is 0, so the wind does not move the trail; the sources that drift are the lingering dust and the two clouds.)*

**Sorting [reading].** The original constructs a single particle pointer list and sorts it by each particle's
distance (`FUN_00326a00`, D:L224884-224922; comparator `FUN_00325080`, D:L223890-223893).
`FUN_00336cb0` interleaves particle drawing with its other render list (D:L235146-235180), draining particles
through `FUN_00324c70`/`FUN_003250b0`. The exact interleave threshold call requires disassembly: the callee
declares two floats (D:L223751) while the decompiler prints only one argument at D:L235152. This note does
not settle that missing argument.

The browser instead groups puffs by texture and sorts within each group (`ParticleSystem.draw`). At the investigated
baseline, its cached geometry bounding sphere included unused capacity and was not refreshed as particles moved. The investigation
reproduced a fully visible transparent test target behind otherwise dense smoke when the cached sorting centre
fell behind the target. That browser diagnostic establishes a sorting defect in the tested path, not the exact
conditions of the user's player report. The default MP2/MP6 SEAL body materials sampled were opaque.

**Browser correction (2026-10-27; a browser adaptation: three's per-object transparent sort; the original sorts per particle (§20)).** `ParticleSystem.draw` now refreshes each visible batch's bounding sphere from
only the vertices actually drawn that frame. This supplies Three's transparent sorter with the current cloud's
location, excluding unused and retired slots. It preserves source alpha, depth testing, distance fade, emission
and lifetime. Four regression tests failed on baseline and pass with this correction. A rendered WebGL2 probe
using MP2/MP6 smoke data verifies background concealment and foreground visibility in the reproduced setup;
the investigation plan records the measurements. One texture remains one batch: clouds spanning other transparent
objects still cannot interleave particle by particle as in the original. This correction does not settle that
separate architectural limitation or establish original-console visual parity.

**Evidence level.** Independent source review passed for the fade arithmetic, absence of an explicit zoom factor
in that call, and the sorting structure above. The reviewer did not independently decode the disc values or run
the rendering probe. No original-console smoke capture was compared; visual parity, complete concealment of
players in a live match, and exact scope behavior remain unmeasured. One small boundary difference was found:
the original returns zero at exactly zero camera-to-particle distance with near `[0,0]`, whereas the browser skips
that near-fade branch. This single-point case does not explain broad see-through smoke.

### 20.1 The marks against the alpha pass (OBF-32, 2026-10-31; reading, pending review)

Scotho's playtest (2026-10-31, MP2 at night): bullet holes stayed sharp inside a smoke grenade's cloud. #566 had fixed
only the smoke batch's sorting sphere (above); the marks were outside its scope.

**The original [reading, pending review].** Re-read at the decompilation for OBF-32:
- `FUN_003b3800` links each mark packet `FUN_003beca0` writes (§13) into the struck visual's own chain: the list at
  `*(visual+0x2c)` indexed by the instance context, appended at its tail (D:L306396-306413).
- A visual is drawn through its table's slot `+0xc` (`FUN_003b5340`, D:L307371-307380; research 318 §1.1) from the walk's
  `FUN_003374c0` (D:L235435), or handed to the alpha list (`FUN_003371b0`, D:L235438) and drawn from the alpha pass
  `FUN_00336cb0` (D:L235172). Both reach `FUN_003b4580`.
- `FUN_003b4580` first builds each part's command list with `FUN_003b5f20` (D:L306946, D:L306993, D:L307040,
  D:L307083); that list carries the reflection (`FUN_003b5b90`, D:L307913, D:L307973; research 330 R330.2) and the
  detail pass. Then, for a visual whose byte `+4` is not 1, it walks the chain
  `FUN_003b52b0(visual+0x24, context)` = `*(visual+0x2c) + context*4` (D:L307165-307190; the context is the top of
  `0x4b4a40`, `FUN_003b52c0`) -- the list `FUN_003b3800` fills. So a mark goes out right after its visual's base,
  reflection and detail pass, in the same pass as its visual.
- **The outer branch (D:L307119-307127).** A visual whose byte `+4` is 1 takes the other branch: it ships the list at
  `visual+0x6c`, and only when the context's entry in `visual+0x38` is LOD 0's geometry (`FUN_003b9480(visual, 0)`,
  `*(visual+0x80)+8`; D:L307125-307127). Byte `+4` is the visual's kind: `FUN_003c4190` reads it from the data
  (D:L316022-316045): 2 builds the skinned visual (`FUN_003b8cd0`, `+4` = 2 at D:L309636), 1 the LOD visual
  (`FUN_003b9760`, `+4` = 1 at D:L309959; its distance table at `+0x80`), 0 the plain one (`FUN_003c4390`), and an
  absent key (-1) the plain one too (D:L316045-316050). The decal walk sends kind 2 to
  `FUN_003b8680` (D:L213925-213928), not to `FUN_003b3800`; kind 1 does reach `FUN_003b3800` through `FUN_003b3950`, but
  its `+0x2c` list is not walked by this function, which walks `+0x6c` instead. So a world wall of kind 0 (or with no
  key) always takes the chain path. Whether a mark on a kind-1 visual is drawn is open: what the `+0x6c` list holds is
  not read, nor which map visuals are kind 1 (below). In no branch is a mark drawn after the particles of its own pass.
- The particles drain in the alpha pass `FUN_00336cb0` (D:L235146-235180), called at the end of RenderWorld
  (`FUN_00339de0` D:L237235), with `ZMSK` 1 (no depth write) from D:L235137 to D:L235185 (research 82 D9).
- So a mark on a wall drawn in the walk goes out before every particle, and the smoke blends over it exactly as over
  the wall under it. The rule is the walk's, not a map's: it holds for every map.

**The port.** Two named orders in three's transparent list, between the walk and the world's alpha pass:
`viewer/src/fire.ts` `WALK_DECAL_RENDER_ORDER` (0.875) for the bullet marks (`Fire.place`), the footprints
(`Effects.footfall`) and the grenade's scorch (`GrenadeThrower.keepScorch`, the clipped and the bare square), and
`viewer/src/particles.ts` `PARTICLE_BATCH_RENDER_ORDER` (0.9375) for every particle batch. In three's order (the default,
`world.ts` `engineOn` false) the world's transparent draws are: a blended walk draw at `order * 2^-24`
(`REST_WALK_SCALE`, `restOrder`), its detail pass at +0.5 and its env pass at +0.75 (`detailRenderOrder(base, true)`,
`addDetail`, `addEnv`), the alpha pass and the shadows at 1 (`ALPHA_PASS_REST_ORDER`), their detail and env passes at
1.5 and 1.75. So: walk base < detail < env < decal < particles < alpha pass and shadows -- the original's base,
reflection, detail, then mark (above), then the particles after the walk. The gap holds while a walk order stays under
2^21: a placement rank under 8192 (`loadMap.ts` `orderOf`, rank * 256 + 255; the `REST_WALK_SCALE` comment says a few
hundred, and the parity-2 review compared 18,342 placements over 34 maps); `walkDecalOrder.test.ts` pins an env pass at
rank 8191. The polygon offsets and blends are unchanged; the wall's depth still hides a mark behind it.

Was: the marks and footprints at 1 (W2.5, uncited), the scorch and the batches at 0 -- every mark after every puff, at
any distance. OBF-32's first cut (-1, under the batches at 0) drew a mark under its own wall's blended packet, detail
and reflection -- a mark on reflective glass, ice or a car panel washed by the env pass, a footprint on a vertex ramp
(research 82 D8) faded by its own packet; the review's F1, folded here.

**What moved.** Both sides moved, so that every relation the original orders the same way holds:
- **Decals against the walk's blended draws and their passes**: after them, as at 1. For a mark on its own visual that
  is the walk's order. One case stays off it, as it was at 1: a blended draw of a later visual (an overlay laid over a
  marked base) goes out after the mark in the walk, and sorts before it here.
- **Decals against the alpha pass and the shadows**: were z-sorted with them at 1, now always before -- the original's
  order for a mark on a walk visual.
- **Particles against the walk's blended draws and their passes**: were before them (0), now after -- the original
  drains the particles after the whole walk.
- **Particles against the alpha pass, the shadows and their passes** (1, 1.5, 1.75): before, as at 0 (LATER 593).
- **The viewer's other transparent draws left at 0** (the tracer, the effect models): were z-sorted with the batches
  (both at 0) and before the marks; now before both -- a tracer crossing in front of a dense cloud has the cloud blended
  over it (LATER 593). The original draws a tracer or an effect model as a visual, in the walk or on the
  alpha list (research 318 §1.1's rule) -- in the walk it goes before the particles and before or after the mark by
  the walk; on the alpha list it interleaves with the particles by distance. Which list each one takes is not read
  here, so neither the old order nor the new is shown to be the original's for them.
- **The engine order on** (`setEngineOrder`): the walk is in the opaque list and the alpha pass at `base + i`, above
  both values, so the decals and the particles stay before the alpha pass. The walk's env passes (always transparent)
  sit at `i + 0.75`: after the decals and the particles for every walk index past 0, as they were after the marks at 1
  -- the engine order's own numbering, unchanged here.
A mark on a visual of the alpha list (a window) goes out with that visual inside the alpha pass, interleaved with the
particles by distance; the port draws it before them. That is LATER 593's case too.

`viewer/test/walkDecalOrder.test.ts`: the first cut's RED 5 of 5 then GREEN 5 of 5; the fold's RED 5 failed, 7 passed of
12 (the decals at -1 before a vertex ramp at 256 * 2^-24; the batches at 0 before it), GREEN 12 of 12.

**Evidence.** Source inspection and a unit test of the sort (three's `reversePainterSortStable`). Not run on this host
(the owner's playtest): the viewer's typecheck and a rendered check -- #566's harness, the mark's contrast behind dense
MP2 smoke under 1% -- owed off it. No console capture compared.

**Open.** For a kind-1 (LOD) visual `FUN_003b4580` walks `+0x6c`, not the `+0x2c` list `FUN_003b3800` fills
(D:L307119-307127); what `+0x6c` holds is not read, so whether a mark on one is drawn is not settled. Which disc visuals
are kind 1 is not read either (`FUN_003c4190`'s key at `0x3fc4e8`, over every map's visuals); the `+0x6c` list's writer
read, or a frame of the original with a round fired into one, would settle it. The port draws a mark on whatever the clipper finds.

## 21. The rain on The Ruins (INV-RAIN, 2026-11-07; reading, pending review)

Seat b6's investigation (`agent/inv-rain`, the report in the controller's evidence folder `rain-mp12/REPORT.md`) found
three causes behind The Ruins' (MP12) rain drawn as short dashes hanging over the player. All three are fixed here
(seat b6's implementer). Every value below is a reading, pending review. The fourth finding, the streak's shading, is
LATER 729.

**F1: a `PARTICLE_SOURCE` command writes only the velocities its flags name.** `FUN_00266830` writes the source's base
velocity (`+0x90`) from the context's normal (flag B 0x2), its velocity (B 0x40, reflected with B 0x100) or its
velocity reflected (B 0x100), else the fixed xyz with flag A 0x40 (D:L112949-113039). It writes the world velocity
(`+0x9c`) the same way with B 0x4 / 0x80 / 0x200 and flag A 0x80 (D:L113041-113119). A context form whose operand
the context lacks writes nothing (each branch's `lVar != 0` guard). A new source's two velocities are zero
(`FUN_0032ab20` D:L227450-227473). The port's `ParticleSystem.emit` re-resolved both on every command, so the WHILE
loop's on / off commands (flags A 0x1 / 0x3) zeroed them after the first switch. MP12's rain then fell from rest under
(0,-95,0): -28 u/s at 0.3 s instead of -70, and 13.5 u in a drop's life instead of 36.7, so it died above eye level.
Now `commandVelocities` returns null where a command writes nothing, and the old value stands.
- [dev-disc] `rainDisc.test.ts`: 194 flagless re-commands of a moving source over every map keep their velocities
  (RED: all 194 changed). MP12's `rain_falling1` keeps (0,-45,0) through the loop, its drops at -67 u/s at a mean age
  of 0.27 s. The probe (`rainMp12.probe.test.ts`, camera only) reads -70.0 u/s at 0.30 s.
- What else moves, from the probe's list (every source re-commanded without its velocity flag):
  - rain on MP52 and MP61 (world (0,-100,0)) and on M52;
  - snow on MP1, MP82 and M82 (`snow_flakes`, base (0,-4,0), world (0,-12,0));
  - MP2's `firey_flames` (`flames` base (-180,150,0) world (-30,0,0), `smallconstantflame` base (-100,90,0) world
    (-20,0,0)): the vent flames now keep their throw after the first switch;
  - MP64's `butterflies1` (base (0,10,0));
  - MP12's `fog_mist` (world (30,-40,0)), which has alpha 0 at every key and is not seen.
  `knife_blood_squirt` (every map) and the common `cigarette_flame` are re-commanded only to switch off: their
  particles keep their own velocities, and nothing they draw changes.

**F2: a streak runs from one game tick back (`STREAK_TICK_READING`).** A type-3 particle is drawn from its place a
tick ago (`+0x10`) to its place now (`+0x20`) (`FUN_00326350` D:L224670-224699; `FUN_00327cd0` D:L225673 writes the
spawn place to `+0x10`). The write that moves `+0x10` each step sits in `FUN_003282b0` (0x3282b0), outside the
decompilation, so the tick is a reading: `GAME_FRAME_DT`, the core's 30 Hz. The port took the place one browser frame
ago, so the band shrank with the refresh rate (MP12, with F1 present: 1.67 u at 30 Hz, 1.28 u at 60 Hz, 1.03 u at
144 Hz). Of the two forms the brief offered -- a previous position sampled at the game tick, or `position - velocity x
GAME_FRAME_DT` -- the second is taken, refined: `tickBack` undoes one `GAME_FRAME_DT` step of the port's own
integrator (`pos += v dt`, `v += a dt`, then the friction), so a falling drop's tail sits where that step started and
not 0.1 u off under (0,-95,0). It never reaches past the spawn place: a particle younger than a tick draws from where
it spawned. A sampled position would have made the band's length jump between one and two ticks within a tick.
- [unit] `particlesRain.test.ts`: one drop's band, the same at 30, 60 and 144 Hz within 3% (RED: 36% at 60 Hz); a
  steady (0,-45,0) drop draws 45 x `GAME_FRAME_DT` plus its head and tail at every rate.
- [dev-disc] `rainDisc.test.ts`: MP12's mean travel a tick 2.15 / 2.19 / 2.23 u at 30 / 60 / 144 Hz, each within 1%
  of one tick of its own speed. The spread is the drops' speed: a sub-frame spawn leaves a new drop's velocity at the
  frame's start, up to 95 x dt slower at 30 Hz. With F1 the probe's band reads 3.07 / 3.08 / 3.09 u.

**F3: `CAMERA_INDOORS` (66) and `PLAYER_INDOORS` (72) answered from the floor.** Both are set 0 commands past the base
set's registrations, numbered by `FUN_002ad290`'s registration order (research 81 §10; `@s2u/sound` `catalog.ts`).
The effect runner held both unread (`ZANIM_UNREAD_OPERAND_PLACEHOLDER`): MP12's `rain_falling` (`IF set 0 cmd 72`)
ran its near source under every roof and its far curtain (offset (0,25,-250), far fade 350-450) never.
`EffectCondition` `other` now carries its set, and `indoorsOperand` names set 0's 66 and 72; the placeholder narrows
to the rest. The page's effects answer them as `WalkSounds.frame` feeds `setEnvironment` (research 81 §10):
- **66**: the byte the camera's floor probe writes from the polygon's `m_inside` (`FUN_002dc180`). `FUN_00295b00`
  probes under the camera node's world origin (`FUN_00310980`, D:L140037-140038) and writes the byte only when it finds
  a floor (D:L140039, D:L140053-140055). So: the camera's own pick under its place (`cameraFloor`, below), the last
  answer kept where none is found; false before any camera. A page off the walk (a spectator, the free camera) probes the map's own
  hull (`Effects.setHull`: `Walk.gridOfGround`), since the original's camera probes every frame, player or none.
- **72**: bit 2 of the player's `+0x1060` (0x2b3880), 0 with no player. What sets the bit is not traced; the floor under
  the local player's feet stands in (`PLAYER_INDOORS_FEET_READING`). No player (`setPlayer(null)`) answers false, the
  tick's 0. A player whose feet the walk does not give (`Walk.feet` null: fly mode, a dead page watching) or whose
  feet find no floor keeps the last answer: the bit keeps its value while the player object lives (the review's F4);
  a new map (`Effects.reset`) answers false again. Whether a spectating console has a player object behind its camera
  is not read; a page that spectates from the map's start answers false.
- [unit] `effectsIndoors.test.ts` (the probe stubbed): 72 runs the far source and stops the near one indoors, the
  reverse outdoors, false with no player; 66 the camera's floor, kept where none is found, and the map's hull off the
  walk; set 0's 70 still unread.
- [dev-disc] `rainDisc.test.ts`: under `worldmodel/g372_1` at (719,106,1930), an `m_inside` floor, `rain_falling2`
  runs and `rain_falling1` stops; at spawn A (2063,68,1114), in the open, the reverse.
- What else moves (every program that tests 66 or 72; the effect runner runs a map's activation-1 programs that draw):
  - `wind_effect` (MP12, `IF 66`): `fog_mist` off with the camera indoors (unseen: alpha 0).
  - `rain_falling` on M52 and MP52 (`66 OR 72`) and MP61 (`66`), `snow_falling` on M82, MP1 and MP82 (`66`): the near
    source off indoors.
  - `bugs_flying` (M51 `66 OR 72`; MP64 `66 72`, the adjacent pair, where 66 now decides: R1, §18).
  - `hide_dustfollow` (MP52), `hide_rain_follow` (M52), `hide_water_inside` (M83) (`66 OR 72`).
  - `lightning_flash_bright` (`inside_check`, `66 OR 72`, on all 34 maps' `MZANIM`): its `flash` sequence is now
    called only with both camera and player outdoors. Before, the unread pair kept the pre-fold false and the ELSE
    called it everywhere. The flash is `SCALE_COLOR` commands the effect host does not draw, so nothing seen moves.
    On MP12 nothing starts it; on MP52 and MP61 `lightning_flashes` calls it.
  - The camera-state scripts (`check_camera_inside_state1`, `check_camera_inside_state`, `helo_anims`,
    `badhelo_anims`): they draw nothing, so the effect runner does not run them; their sounds are `@s2u/sound`'s
    `ambienceLayers` (research 81 §10), unchanged. **FIX-SOUND (2026-11-07):** the world's display run of the
    autostarts (`worldState.ts` `startAutostarts`, AS-1) does run them, and its host answers only valves; with 66 and
    72 no longer unread for every host, it was asked, answered false, took the outdoor branch on every pass and played
    Frostfire's `~OUTDOOR_AMB`, `SND_OUTDOOR_WIND_GUST_LOOP` and `.OUTDR_WND_GST2`/`_GST3` about 15 times a second
    beside the layers -- flooding `audio().recent` (the v0.4.12 shards' `doors.spec.ts:45` and `remoteCombat.spec.ts:375`
    reds). 66 and 72 are answered only by a host that says so (`EffectHost.answersIndoors`: the effect runner's); on the
    world's, the doors' and the gates' hosts they stay unread, as before F3. [unit] `effectRunner.test.ts` (per host);
    [dev-disc] `worldAutostart.test.ts` (MP2: no bed or gust from the world's autostarts over 20 s).
  - `cold_breath` (`set 0 cmd 70 AND NOT ( 66 )`): 70 is still unread and turns it -- unchanged.
  The sweep (`tools/effectConditionSweep.ts`) enumerates 66 and 72 as flags. `effectConditionSweepDisc.test.ts` pins the
  68 grouped rows they change apart from LATER 310's 32, by program, each running its own branch at exactly the indoors
  states its tokens name.

**The review's fold (2026-11-07; reading, pending review).** The review (PASS WITH FINDINGS) found 66 on the actor's
floor rule; findings 1, 2 and 4 are folded:
- **F1: 66 takes the camera's own pick, `cameraFloor`.** `FUN_00295b00` calls `FUN_0031dfd0` (D:L140038), which runs
  the world column at the camera's x and z (`FUN_002d49c0`) and hands it to `FUN_002d4c20` (D:L175859-175900): the
  highest hit at or below `pos.y + param_1` (D:L175882), the first of equal heights (D:L175888), none (0) when no hit
  is at or below. There is no lowest-hit fallback and no 20-over cut-off; with no hit nothing is written
  (D:L140039), so the last answer stands. Ghidra shows `param_1` as the call's leading 0; it is a float argument in
  `$f12`, read off the ELF's code (`socom2_game.elf`): `mtc1 $zero, $f12` at 0x295e40 before the call at 0x295e44,
  and `FUN_0031dfd0` keeps `$f12` in `$f20` (0x31e004) and hands it back in `$f12` to `FUN_002d4c20` (0x31e05c). So
  `CAMERA_FLOOR_ABOVE` is 0: settled from the code, a cited constant, no ledger row. The port had used the actor's
  pick (`probeFloor`, `FUN_005b5d40`: the highest at or below the point + 6, else the lowest, nothing over 20 above),
  so a camera less than 6 under a roof's walkable top answered outdoors, and the rain ran under that roof (MP61, MP52,
  MP1, MP82, MP12 -- every map whose program tests 66). `regionCull.ts`'s `regionUnder` (LATER 415) already read the
  same pick for the eye's region.
  - **Sound and effects share one probe** (2026-11-07, the follow-up; reading, pending review). `FUN_00295b00` probes
    once (D:L140038) and from that one hit writes the camera's `+0x2b8` (`m_inside`, `FUN_002dc180`, D:L140054-140055)
    and `+0x2bc` (the reverb zone, `FUN_002dc150`, D:L140056-140057), only for a hit with params (D:L140053) and
    nothing with no hit (D:L140039). 66's tick reads `+0x2b8`; the reverb (`FUN_00341a60`) reads `+0x2bc` and `+0x2b8`
    (D:L241520-241521) -- one flag, not two (72's `+0x1060` bit 2 is the player's, apart). So the pick is one
    transcription, viewer `src/floorPick.ts` (`cameraFloor`, `CAMERA_FLOOR_ABOVE`; `effects.ts` re-exports both), read by
    `Effects.indoors` (66), `WalkSounds.frame` (the reverb's depth and the beds, `setEnvironment`) and `regionUnder` (the
    eye's region, LATER 415: the same comparisons, `h.y <= y` and a strictly higher hit replacing, null with none --
    identical at `CAMERA_FLOOR_ABOVE` 0, so it now calls the pick). `WalkSounds.frame` had the actor's pick
    (`probeFloor`): a camera under 6 of a roof's walkable top heard outdoors while the rain knew indoors. With no floor
    at or below it writes nothing, and the last answer stands (`GameAudio` keeps its environment).
    - [unit] `walkSoundsIndoors.test.ts` (the probe stubbed, `effectsIndoors.test.ts`'s shapes): a camera 3 under a
      roof's top over an `m_inside` floor sets indoors; the open outdoors; a floor only over the camera writes nothing
      (RED at e0c4ab505: the roof's outdoors, and the over floor's outdoors written).
    - [dev-disc] `rainDisc.test.ts`: MP12's (563, 1554), the camera 3 under the roof's top at 100.46 over the
      `m_inside` floor at 41.82, sets indoors, then spawn A's open outdoors (RED at e0c4ab505: outdoors under the roof).
- **F2: the cases.** [unit] `effectsIndoors.test.ts`: a camera 2 under a roof's top (outdoors) over an inside floor is
  indoors; a floor 0.5 over the camera with none under it is not taken and the last answer stands, indoors or out
  (RED at ceb288de7: both answered the roof's or the over floor's outdoors). [dev-disc] `rainDisc.test.ts`: MP12's
  column at (563, 1554) -- a roof's top at 100.46, not `m_inside`, over an `m_inside` floor at 41.82 -- with the
  camera 3 under the roof's top: `wind_effect`'s `fog_mist` (`IF 66`) off; in the open, on (RED at ceb288de7: on).
  The same column shape (a roof over an `m_inside` floor, the actor's pick answering outdoors 3 under the roof) was
  found on MP61 (483, 1709), MP52 (2284, 3088), MP1 (2272, 3253) and MP82 (770, 2893) by a probe not kept.
- **F4: 72 keeps its value while the player lives** (above, and `PLAYER_INDOORS_FEET_READING`'s row). [unit]
  `effectsIndoors.test.ts`: feet gone null after an indoors answer keep it; `setPlayer(null)` answers false (RED at
  ceb288de7: the null feet answered false).
- **F3 (frame rate), no change:** the after-render pictures ran at about 43 frames a second against 60 before, on a
  busy host, so the change's frame cost is unmeasured until a re-run on a quiet host.

**Not done.** The render check (the brief's re-render of MP12, MP1 and MP2) is the report's, not this note's. No
console capture is compared. The captures owed are the report's list: a still frame at spawn A over several frames (F1,
F2), under the roof looking out (F3), and a memory trace of `+0x10` / `+0x20` over two ticks (`STREAK_TICK_READING`).

## 22. The cutout particle's alpha test (MP64-CREATURES, 2026-11-22; reading, pending review)

The owner's playtest on Shadow Falls (MP64): the ambient creatures drew with a yellow, white or black background. A
particle's own packet (`FUN_003251b0`, D:L224000-224010; r0004 0x34296c-0x342978) chains the texture's bind packet into
the draw and then its own GIF tag (sprite, TME, FGE, ABE; ST, RGBAQ, XYZF2) with no TEST, ALPHA or ZBUF of its own, so the
texture's GS state -- for a cutout, `TEST.ATE` with `AREF` 64 (`@s2u/gs` `decodeTest`: `GsState.alphaTest` 0.5) -- is what
the particle draws with. The viewer's `effectMaterial` (`packages/viewer/src/effectMaterials.ts`) computed it into
`spec.alphaTest` but never set it on the material, so a cutout particle drew as an opaque quad, its alpha-0 texels' colours
showing; it now applies it, as the world does (`world.ts`). On the disc only MP64's four effect textures are alpha-tested
(`dragonfly01`, `dragonfly02`, `monarch01`, `monarch02`: the `bugs_flying` creatures at the camera); every `EFFE` / `ALPH`
texture is blended with no alpha test, so no other effect changes. A served check (Shadow PC 4, a rendered browser run):
the base drew the dragonflies as solid rectangles, the fix as silhouettes. Open, named (the fresh review, LATER rows asked):
the original draws particles inside the alpha pass with `ZBUF` ZMSK 1, so a cutout particle writes no depth -- the
port's writes it (older than this change); `decodeTest` reads ATE and AREF but not ATST / AFAIL (right for the disc's single
value `0x5040d`); the lightweight engine's particle shader still ignores the alpha test (frozen; on the owner's queue).


## 23. A world effect's instances: GetAvailable (R4P-255 EFFECT-CAP, 2026-11-24; reading, pending review)

Source: atlas-parity's queue row 69 (`origin/agent/spc-atlas` a7650518f7, `docs/atlas/handover/r0004-parity-ready-queue.md`
R4P-255; its read static, both exports, the disc counted). An r0001 behaviour r0004 keeps (r0004's twin 0x00271e00,
D4:L125747-125838, identical with its calls mapped), not r0004-driven.

**The rule.** Every start of a world effect asks `CZAnim::GetAvailable` (`FUN_00270ef0`, D:L119142-119214) for a free
instance of its animation: an instance is busy while its state runs (`FUN_00269d10`), or while one of its particle
slots points at a live source (`EFFECT_PARTICLE_DRAIN_READING`, §16). With every instance busy a copy is made only when
`Anim_Params`' flags carry the copy bit 0x80 and the chain is under the head's limit `(flags & 0x7ffff) >> 13` (0 none);
else the start is refused and nothing draws. Activate sets a started instance's state 2 (D:L120741) and only queues the
update (D:L120754; `FUN_0034e6b0` D:L248823-248846) in which its sequences start (D:L118636-118637), so an instance is
busy from its start to the frame's update whatever its sequences do. The port: `effects.ts` `effectInstanceLimit` and
`start` (every play, run, spawn, tracer and `CALL_ANIMATION` of the effect player goes through it, as every caller of
Activate does, D:L107764, 107768); a run started since the last `update` is busy (`fresh`); a refused start's run is
handed back ended, never stepped, and counted in `stats().refused`. A map's ambient runs (its animations' heads, started
with the map through Activate, D:L119328-119330) are never refused but are entered, so a later start finds a running
head busy.

**On the disc** (the fixtures' MP2 and MP6, `effectData` `effectsFromDisc`): `bullet_hit_person` 0xa0a2 (limit 5),
`c4` 0x20a2 (limit 1), `50gallon_fuel_explosion` 0x50a2 (limit 2); the muzzle flashes, the impacts and the grenades 0xa2
or 0x10a2 (copies, no limit). MP2 holds 360 programs, 33 with no copy bit: the camera states (`camera_shake`,
`to_scope_lens_fx` ...), the wind and room noises, `door_slab`, `bullet_scroll`, and `muzzle_mp5`, `muzzle_mp5sd`,
`muzzle_uzi` (0x22). The three muzzles' own runs are three `CALL_ANIMATION`s with no wait, ended by the frame's update:
a second start of one in the SAME frame (two MP5s fired in one frame) is refused, one a frame later plays. The flash,
casing and smoke are runs of their own programs, which copy.

**Two findings from the transcription** (unit / dev-disc, `effectCap.test.ts`):
- **c4's limit of 1 bites only within one frame.** `c4`'s activation-1 sequences are its `CALL_ANIMATION` of
  `he_grenade` (flag 0x1, not the blocking 0x200) and its sound; its particle sequences are activation-2 and nothing in
  it starts them, so under research 448's start rule a `c4` run ends in the update after its start and holds no
  particle. A second `c4` in the same frame is refused; one a frame or more later finds the instance free. The queue
  row's "two c4 within the run of c4 give 1" assumed the run lives; it would only if research 448's rule is wrong for
  `c4` (capture Q-255's second leg settles both).
- **The blood's drain adds nothing at the disc's lifetimes.** `bullet_hit_person`'s sources fire one event at its start
  and live 0.4-1.1 s while its run waits past 1.1 s, so its particles are gone before it ends; the five instances are
  held by their runs alone (about 1.13 s each). Under sustained fire into bodies, at most five puffs start inside that
  window and a sixth hit draws none, as the queue row says.

**Tests.** [unit] the limit from the flags; six starts of a limit-5 animation give five runs, the sixth refused; a
limit-1 and a no-copy animation one run; the copy bit with no limit every start; an ended or stopped instance free
again; a `CALL_ANIMATION` asks too; a new map forgets the instances; a no-copy run that ends at once refused a second
time in its frame, free the next; a running ambient head busy. [dev-disc, the fixtures] MP2's flags; six
`bullet_hit_person` give five; `c4` as above; the drain on MP2's `red_streak01` source in a run that ends first (held
until its last particle dies, about 1 s, then free), and the same source switched off before the end (holds nothing).
RED at db7564063d (10 of 14), GREEN at 1e8e668c78; the review's F1-F3 RED at 2693c88afb (4 of 17), GREEN after.

**Fresh review** (Fable, 2026-11-24; `agent-mail/planning/mega-2026-11-21/pilot/kill/review-r4p255-effectcap.md`):
PASS WITH FINDINGS. Re-read at the source and upheld: the limit and the copy bit (the chain counted with the head as 1,
D:L119145-119175; the copy D:L119201-119203), busy (state 2-4, D:L114791; a slot's live source, D:L119151-119169), the
callers. Folded: F1 (busy until the frame's update), F2 (only active sources drain), F3 (ambient heads entered). The
r0004 twin was not re-read (no r0004 export on the reviewer's host).

**Open, named (note only).** The opening guard: `GetAvailable` first tests +0x34 bit 0, set from the flags' bit 0x80000
(D:L119142-119144, 116341-116343); not transcribed -- no MP2 or MP6 program sets 0x80000; a census over the disc and a
read of what the bit means settle it.

**Not done.** `worldState.ts` `callAnimation` (the scene's own runs: doors, destructibles, mission objects; the queue
row's second half) is not changed here: its particle sources go out through hooks, so it has no drain of its own, and
whether a room runs the same programs is to be read first. No capture compared (Q-255 queued with the row).

## 24. The particles under the lens and the wash (R4P-245 PARTICLE-LENS-TINT, 2026-11-24; reading, pending review)

Source: the atlas queue's row R4P-245 (`origin/agent/next`, `socomlegacy/docs/atlas/handover/r0004-parity-ready-queue.md`
"### R4P-245"; lead L390). An r0001 behaviour r0004 keeps (its twin `0x003d7af0`, D4:L333224-333244, the flag at
`0x4b82a8` and the wash row at `0x4b8570`).

**The original** (reading, pending review). Every particle's colour passes one function, `FUN_003b59a0`
(D:L307585-307611), before the four particle draws write it to the GS packet, one call in each: `FUN_003251b0` (D:L223968),
`FUN_00325580` (D:L224250), `FUN_00325cc0` (D:L224548) and `FUN_00326350` (D:L224751). Its inputs: the particle's colour, the key times 128 (`FUN_001bfe68(128.0, ...)`, D:L225585),
so in the GS's 0..255 units; a lens row the caller copies out of the four at `0x4b4c70` (`FUN_003b7590`, D:L223967;
which row, `PARTICLE_LENS_ROW_READING`, §16); and the TRUE_COLOR_SCALE row `_DAT_004b4d30`. In order:
- **The lens fold**, only while the lens flag `DAT_004b4a68` is set (D:L307592, the branch D:L307600-307611):
  ACC = row x c.x, ACC += row x c.y, ACC += row x c.z, then c = ACC + row x row.**z** (D:L307604-307607), all on
  .xyz: `c'.rgb = row.rgb x (R + G + B + row.z)`, alpha untouched -- the colour folded to the lens's monochrome at
  about its brightness. The decompilation drops the VU0 macros' broadcast fields and masks; they are read off the
  instruction words of the disc's `socom2_game.elf` at `0x003b59c0`-`0x003b59d4` (VMULAbc.x, VMADDAbc.y, VMADDAbc.z of
  the colour; VMADDbc.z with the row as both operands; VMUL; VADDbc.w; every one dest .xyz), the same words in r0004 at
  `0x003d7b10`-`0x003d7b24`. So the particles' constant term is the row's **z** (`0.33 x` the lens's blue; a row holds
  0.33 r, 0.33 g, 0.33 b, 3.030303 a, written by the setter `FUN_003b76b0`, D:L308664-308677). The port's world fold
  (`viewer/src/nightVision.ts`) takes the row's w (`3.03 x` the lens's alpha), read as the world's VU1 command `0x5c`:
  that is NOT traced against the microcode, and a second CPU fold, `FUN_003b54e0` (D:L307482-307494), uses the same
  row.z, so the z term is not unique to particles -- the world's fold is a LEAD to re-read (patches-contrib's second
  read). Read as written for the particles, not corrected toward the world's (under `LensFX_NVG` the z term is 0.066
  against the w term's 0.727, on a sum of up to 765). [A decode by hand of the COP2 words (fields per the EE's VU0 macro encoding), no
  repository reader; the reviewer re-reads the words.]
- **The wash**, always, after the fold: `c.rgb = c.rgb x wash.rgb + wash.w` (VMUL then VADDbc.w, .xyz; D:L307595-307596
  with the flag down, D:L307608-307609 with it up).

**Captured (Q245-PC2, IQ-137, 2026-11-23; proven for the inputs only).** The flag `0x4b82a8` is 1 exactly while the
goggles are on (not the scope, not first person) and stays 1 through a flashbang's wash; the wash row `0x4b8570` rests at
(1, 1, 1, 0.5) and a flashbang sets (0.75, 0.75, 0.75, 60.5), the first three rising back to 1 over ~250-300 frames.
Under the goggles the flash and smoke draw green-tinted. The per-particle fold itself is shown by those pictures only:
reading, pending review.

**The port.** One colour step, `particleTint` / `particleTintInto` (`viewer/src/particleTint.ts`), run on the CPU once
per particle where the shared particle core writes the keyed colour into its vertex buffer
(`viewer/src/particleGeometry.ts` `fill`: the camera-facing, rotated, flat and streaked quads alike). Both render
paths draw that buffer: three's path (`ParticleSystem`, `viewer/src/particles.ts`, with `effectMaterial`'s particle
material, which multiplies the vertex colour as before) and the raw path (`RawParticles`,
`viewer/src/xboxPrototype/rawParticles.ts`, which stages the same geometry's `color` attribute; its `ParticleGeometry`
from `walkingEffects.ts`). The step's rows are the page's own: `setLensRows` (`viewer/src/nightVision.ts`) hands the
four lens colours to `setParticleLens` as it sets the world's uniforms, `setTrueColourScale`
(`viewer/src/trueColourScale.ts`) hands the wash row to `setParticleWash`; the step reads the row
`PARTICLE_LENS_ROW_READING` and, in the page's units (1 = 128), divides the constants (`row.z`, `wash.w`) by 128. With
no wash set the wash is the identity, as `./trueColourScale` reads the resting row's `+ 0.5` (the console's rounding).
`effectMaterials.ts` is unchanged: its colour arrives stepped.

**Tests.** [unit] `viewer/test/particleTint.test.ts`: no lens and no wash, the keyed colour unchanged; the goggles on,
the lens fold (two colours of one sum alike, alpha kept); a wash, the colour scaled, lens off and after the fold with
it on; a lens with its rows apart, the row `PARTICLE_LENS_ROW_READING`; and the same three through the shared core's
colour buffer (`ParticleGeometry`). RED at 74bbf94a75 (6 of 8, the step an identity seam), GREEN at 325f11fca3.

**Open.** `PARTICLE_LENS_ROW_READING` (§16). No capture compared (Q-245's particle colours read under the goggles and
in a wash would prove the fold). The effect models (`buildEffectModel`: the muzzle flash's mesh) are model packets, not
particles, and are not touched here.

### The r0004 twins the crane sound's code cites (LATER 2025 (2); added at its landing, 2026-12-05)

Reading, pending review. These three addresses are cited in the code's comments beside the functions above and were in
no note; the lines are the code's own citations, gathered here by the merge seat and NOT re-read at the source by it --
the crane sound's reviewers re-read them.

- r0004 `FUN_00266530` D4:L118755-118949: the twin of `FUN_002659c0` (D:L112489-112509), the same text -- it acts on its
  name slot: the held slot's voice stopped or faded and the slot's voice word zeroed (scene `effects.ts`, viewer
  `worldState.ts`).
- r0004 `FUN_00270c20` D4:L125047-125095: the twin of `FUN_0026fd20` (D:L118430-118478) -- the animation's end, which
  stops the program's held slots before its cleanup sequence (viewer `effectRunner.ts`, `worldState.ts`
  `EffectHost.ended`).
- r0001 `FUN_0026a870` D:L115229-115237 (NOT an r0004 twin; reworded 2026-12-05 on seat-door's re-read): sets the pc to an
  offset from the sequence's head; WHILE (`FUN_0025e630`) calls it with its u16 at +6, its END_WHILE's offset, when its
  condition is false, and the step moves past it (research 106 s3).

seat-door re-read all three at the decompilation on 2026-12-05: the two r0004 twins' line ranges are exact (the stop
tail and the whole end function match r0001's); the third bullet's words were wrong and are corrected above.

## 25. The world's wind on the particles (PARTICLE-WIND, LATER 2517, 2026-12-15; reading, pending review; the step's pull capture-scored)

The owner (2026-12-13, another seat of his): "Look into the hang time of grenade smoke from the m67, I do feel like it
takes longer to dissipate." The lives were the disc's all along; what the port lacked was the wind. In the original
each particle's friction stage pulls its velocity toward the world's wind times its source's weight, so the M67's
lingering dust drifts off downwind and thins as it parts; in the port it stood stacked on the blast point until its
lives ran out. The scope: `agent-mail/handoffs/SCOPE-particle-wind-2026-12-13.md`. The evidence kinds below are kept
apart: source inspection (the two decompilations, r0001 cited D:L, r0004 D4:L, and the atlas's matched source by path
and line); the disc through the repository's readers; and a capture of the original running (L1248-PC2, another seat's).

### 25.1 The source's wind weight (`PARTICLE_SOURCE` +0x94)

- **The field.** With flag A 0x80000 the command's f32 at +0x94 is the source's wind weight (the matched source's
  `gamez/zanim/zanim_cmd_tick.cpp:402`, set at `:642-643`); with the flag clear the source keeps its default, 1.0 (the
  source's constructor sets +0x40 to 1.0: `FUN_00328e90` D:L226262; the matched source's `gamez/zparticle/zparticle.h:403`).
  So a source with a friction and no flag drifts at the full wind: right at the source. `@s2u/scene`
  `decodeParticleSource` writes `wind`; a source built by hand without it takes the same default.
- **One simplification, the friction's own.** A later command of the same source with the flag clear decodes 1.0 where
  the original keeps the value an earlier command set; the port replaces a source's whole configuration only when the
  command carries a rate (`ParticleGeometry.emit`), as it already does for the friction.
- **Every map** (`scene/test/windDisc.test.ts`, the dev disc): every `PARTICLE_SOURCE` of every map's `CZANIM.ZAR` and
  `MZANIM.ZAR` decodes the weight its bytes hold, read apart from the decoder (over 10,000 commands; over 9,000
  flagged). Frostfire (MP2), the scope's table: `grenade_dust_linger` and `grenade_dust_lingerL` (`dust_explode_long`)
  1.0; `grenade_dust02` 0.7 and `grenade_dust01` 0.3 (`bsmoke_explode_large`); `firepuff` and `grenade_dust_ground` 0;
  the smoke grenade's `smoke_stream` `large_smoke1` / `large_smoke2` 0.5 and `small_smoke2` 1.5. Of MP2's 316 commands,
  74 flagged ones weigh anything; 32 have the flag clear, and 31 of those have no friction, so their weight is never read
  -- only `med_fire_stay`'s `med_smoke1` (friction 0.3) drifts at the default 1.0.
- **Where the default is read.** Over the whole disc 37 flag-clear commands have a friction, and every one is a fire's
  smoke: `med_fire_stay`'s `med_smoke1` on 34 maps, and on MP73 also `med_fire`'s `med_smoke1` and `window_fire`'s
  `window_smoke1` and `window_smoke2`. No muzzle smoke, blood or spark takes it. (Corrected 2026-12-15 on the review's
  finding 2: the first count, "32 more take 1.0 -- 106 in all", counted the flag-clear commands whose weight is never read.)
- **The simplification's reach, pinned.** Over every map, no later rate-bearing flag-clear command follows a flagged
  weight other than 1 for the same source, and no later flagged command comes without a rate (both 0;
  `windDisc.test.ts`): the port's taking a later command's weight only with a rate (above) is never met on the disc.
- **The pinned sources.** `scene/test/golden/effectsFrostfire.json`'s ten particle sources gained their `wind` by a
  re-record on the main controller's word (2026-12-15): nine weigh 0 (the muzzle smokes, `firepuffStone`, the metal
  hit's six), `FRAG_sparks`' `spark_streak` 0.1; each agrees with the disc's bytes; none is flag-clear.

### 25.2 The step's pull toward the wind (capture-scored)

- **The code.** r0004's export holds the particle step, `FUN_003458c0` (D4:L246943-247024), which r0001's export does
  not (its 0x3282b0 is outside it; the step's order was read from r0001's disassembly before, §20). Age; a rotated
  particle's spin or a streak's tail (D4:L246960-246973); the place by the velocity; the velocity by the acceleration;
  then, only with a friction (D4:L246993), the factor `1/P(k dt)` (`frictionFactor`) and the pull (D4:L246993-247021):
  `w` = the world's wind (`DAT_0045f750` + 0xc0) times the source's weight (its +0x40), `v = w + (v − w) f`. The matched
  source's `gamez/zparticle/zparticle_instance.cpp:80-115` has the same form. The debris step does the same with its
  drag (r0001 `FUN_003271d0` D:L225244-225247; r0004 D4:L246345-246346). `@s2u/scene` `pullTowardWind`, `stepParticle`.
- **The capture.** L1248-PC2 (r0004 under PCSX2 2.8.2, MP73, 2026-11-21, one machine; its summary is
  `agent-mail/evidence/weekend-mega-2026-11-14/l1248-pc2/SUMMARY.md`): a memory trace of every live particle's place and
  velocity each game frame (`pool-<throw>.csv`), the wind at `*(0x45f750) + 0xc0` each frame (`cam-<throw>.csv`), and each
  source's instance (`sources-<throw>.json`). One step of `stepParticle` at `GAME_FRAME_DT` from a particle's velocity at
  frame k, with the wind the trace read on frame k's row, against its velocity at k + 1:

  | throw | weight 1.0 (`dust_explode_long`) | 0.7 (GreyDustCloudUp) | 0.3 (BlackDustCloudUp) | the largest miss |
  |---|---|---|---|---|
  | A1 | 288 steps | 25 | 625 | 9.1e-5 |
  | A2 | 288 | 25 | 615 | 9.7e-5 (one 0.7 step apart: below) |
  | A3 | 342 | 29 | 695 | 9.6e-5 |
  | B2 | 306 | 25 | 635 | 9.6e-5 |

  Every miss is within the trace's own print (4 decimals) but one: 3,897 of 3,898 steps. Still air misses the weighted
  steps by 0.44 to 1.75 (the median step of each source and throw); the wind of row k + 1 by 3e-3 to 1.1e-2 (the same
  medians) -- so the original's particles step before its wind ticks in a frame, and the page does the same (§25.4). The
  decompilation does not show that order (the world's update ticks the wind, r0004 D4:L241634, and the particle list's
  step is reached through a call outside the export): the capture does.
- **Set apart, by one objective rule** (restated 2026-12-15 on the review's finding 4): a step from a row whose wind
  column repeats the row before it exactly -- A2's k8, A3's k13 and k21, B2's k20 (none in A1); 152 steps. On each such
  row every weighted particle misses by one common offset (B2: 3.1e-3 to 3.4e-3, its single 0.7 particle 7.7e-3; A2 2.6e-3
  to 6.4e-3; A3 4.9e-3 to 1.9e-2), and the wind the steps imply is one vector, 0.07 to 0.16 off the row's (B2 about
  0.08): the row's wind was read before that frame's tick wrote it. **Said, not explained:** A2's single 0.7 particle's
  step from k19 misses by 0.091 on a row that does not repeat. The sparks' instance was dumped after its reuse in A2, A3
  and B2 (the capture's summary; B2's reads friction 0, weight 1.0); every dust, cloud and lingering-dust instance of the
  four throws read cleanly. *(The first account, "A1 and B2, whose every instance read cleanly", was wrong: its A2 / A3
  misses were a scratch script's `exp(-k dt)` for the original's `1/P(k dt)`.)* `scene/test/particleWindCapture.test.ts`
  holds 61 of the four throws' steps (weights 0, 0.3, 0.7, 1.0), a source's first step in each ten frames off the rows set
  apart, at 2e-4.
- **Its level.** The step's pull is **proven** in the sense of this project's levels: a trace of the original running,
  compared value for value within a stated tolerance (1e-4 a component over 3,897 of the 3,898 steps above; 2e-4 in
  the test),
  on one machine and one map; it is not harness-scored. The wind's own tick (§25.3) is a reading.
- **The port's step is double precision**, once a browser frame (`ParticleGeometry.update`); the law per step is the
  one scored. A streak's tail taken back one game tick (`tickBack`) undoes the pull too.

### 25.3 The world's wind (a reading, pending review)

- **Where it lives.** The world's +0xc0, 0x68 bytes (the matched source's `gamez/znode/znode.h:1519-1574`). Made with
  the world (its constructor's reset: r0001 `FUN_0031b130` D:L218276-218298, called at D:L221283; r0004 `FUN_00338740`
  D4:L239364-239388, called at D4:L242384); ticked once a world update with the frame's time (r0001 `FUN_0031b350`
  D:L218362-218466 from D:L220544; r0004 `FUN_00338960` D4:L239450-239554 from D4:L241634), its goals first (r0001
  `FUN_0031b1b0` D:L218304-218357; r0004 `FUN_003387c0` D4:L239392-239446). **r0004's three are r0001's line for line**
  (their addresses aside; compared whole with the names and addresses normalised), so r0001's lines are the target's.
- **The default.** Azimuth and zenith 0, speed 8; three offsets, each wandered every tick by `dt x rate x (2r − 1)`
  (`r` one `rand()` draw, three a tick: azimuth, zenith, speed) and held in its range: the azimuth's in ±0.7853982 at
  0.2617994 a second, the zenith's in the same range at 0.0872665, the speed's 3 in −7.5..9 at 3. The vector is
  `(−sin az, zenith / 90, −cos az)`, its horizontal part scaled by `1 − |zenith / 90|`, all times the speed; a speed
  below 0 is turned (its size, the azimuth half a turn on). So by default it blows toward −z within ±45°, at 0.5 to 17
  units a second (11 at the start), all but level (the zenith's offset is in "degrees" here: at most ±0.0087 of the
  speed upward). The capture's two games fit it: (−3.2..−7.1, 0, −13.1..−14.8) and (−0.0..−0.9, 0, −8.0..−9.1).
- **Its arithmetic** is single precision in the matched source's order (byte-exact; the decompilation's printing does
  not show the products' grouping), `Math.fround` for each step (`WIND_F32_ROUNDING_READING`, §25.6).
- **`WIND`, set 0 command 75.** `CMission::Init` registers, after the player's three (72-74: `PLAYER_INDOORS` 72 read off
  the disc), `CWind::RegisterAnimCommands`'s one, then the HUD's eleven (76-86) and `EXECUTE_ACTION` (87, read off the
  disc) -- the matched source's `gamez/zfts/fts_mission.cpp:2297-2313` and `gamez/znode/node_world.cpp:1368-1371`; its
  68 bytes are the matched command's 0x44 (`node_world.cpp:1376-1393`). **It is used**: M51's and MP64's `MZANIM`
  `bugs_flying`, one each, flags 0x1ff: azimuth 50° (0.872665 rad), zenith 0 and speed 5, each over 0.5 s; the azimuth's
  offset in ±90 at 10 a second, the zenith's in ±10 (MP64) or 0..0 (M51) at 100, the speed's in ±2 at 4 (the offsets'
  ranges as the script gave them, not made radians). Its tick (r0001 0x31b770, r0004 0x338d80) is outside both
  decompilations: read from the matched source alone (`node_world.cpp:1478-1534`): a goal with a time over 0.01 s is
  moved toward at (goal − now) / time, else taken at once; the ranges and rates set at once. So on MP64 and M51, once
  `bugs_flying` runs, the wind swings to 50° at 5 ± 2 u/s and its direction then wanders freely (a step of up to 0.33
  rad a frame). `@s2u/scene` `decodeWindCommand`, `applyWindCommand`; `EffectOp` `wind`.
- **Nothing else writes it.** The decompilations read the world's +0xc0..+0x127 only in the two steps (r0004
  D4:L246345-246346, D4:L247012; r0001 D:L225244-225245), and no network message carries it: each console's wind was
  its own (not proof of none: the WIND tick is outside both exports).

### 25.4 On the page

- **One wind a world** (`viewer/src/effects.ts`): `Effects` makes it with itself and again at each new map (`reset`),
  hands it to the particles before each of their steps (`ParticleGeometry.setWind`), and ticks it on a game-frame clock
  of its own (`GameFrameAccumulator`, `GAME_FRAME_DT`) after they step -- the trace's order (§25.2). The particles step
  at the display's rate (LATER 1888, the game-frame particle step, has not landed); the wind's offsets wander once a
  game frame whatever the display's rate.
- **A wind a page** (the owner's second question; the parity default, built): each page's own newlib stream
  (`windStreamForPage`), seeded by one word of the page's `crypto.getRandomValues` -- `WIND_RAND_PLACEHOLDER` -- so two
  players see different gusts, as two consoles did. **Not** a draw of the page's `Math.random` (the review's finding 6:
  the first build took one at the making, shifting every later draw of a page that seeds `Math.random` by one, a frame
  hashed against a base build then differing wherever a particle stood); the page's draws keep the base's count and
  order -- 24 at the making (three's object ids), none over a held frame (`particleWind.test.ts`). One wind a match is
  not built; the stream is `Effects`' third argument, so a match-seeded one could be handed in later without a rewrite.
- **The still-air seam**: `Effects`' third argument null: the wind never ticks and every particle is in still air, as
  before. Only the unit tests use it: no page path, hook or URL switch reaches it (a spec that wanted it would need a
  devmode hook, in the hot `main.ts` / `hook.ts`, not added here). A `ParticleGeometry` built alone is in still air (every existing particle test, unmoved). The Xbox prototype's
  `xboxPrototype/walkingEffects.ts` builds one alone and **is wired** as `Effects` is (LATER 2718, 2026-12-16; pending review): its
  own wind made with its host (one a map: a map change mounts a new host, as `Effects.reset` makes it afresh), `WIND` applied,
  `setWind` before the step (only when dt > 0, as the full page (C115-2)) and the tick after it; its own stream by `windStreamForPage`'s rule, `deps.windRand` null its seam. The
  Forge preview (`forge/previewAssets.ts`) has the wind through its `Effects`, with no change there. The devmode reseed
  (`Effects.reseed`, LATER 1198) restarts the wind from its making on a stream seeded from the seed: the same drift each
  run.
- **The glass fragments** (`scene/src/glassFragments.ts`): `GlassFragments.step` hands the world's wind to each
  fragment's drag (still air when none is handed); the named placeholder that stood for it (0, 0, 0) is retired. No
  visible change: no command 29 on the disc has a drag (research 210 s6.1).

### 25.5 What a player sees, and what reads a particle's place

The wind's part of a particle's travel over its life, from rest, at one game frame a step (`stepParticle`), at a steady
wind of 8.5 to 14 u/s (the capture's two games) and at 17 (the default's strongest); 10 units a metre:

| source | friction, weight, life | at 8.5-14 u/s | at 17 u/s |
|---|---|---|---|
| M67 `grenade_dust_linger` | 3, 1.0, 8.5-9.5 s | 67-124 u (7-12 m) | 134-151 u |
| M67 `grenade_dust_lingerL` | 3, 1.0, 6.5-7.5 s | 50-96 u (5-10 m) | 99-116 u |
| M67 `grenade_dust02` | 10, 0.7, 6.5-7.5 s | 38-72 u (4-7 m) | 75-87 u |
| M67 `grenade_dust01` | 10, 0.3, 9.5-10.5 s | 24-43 u (2-4 m) | 48-53 u |
| M67 `grenade_dust_ground`, `firepuff` | -, 0 | none | none |
| AN-M8 `smoke_stream` `large_smoke1/2` | 1, 0.5, 5-7 s | 13-36 u (1.3-3.6 m) | 27-43 u |
| AN-M8 `small_smoke2` | 1, 1.5, 0.8-0.9 s | 2-4 u | 3-4 u |
| a fire's `FlamesToSmoke` | 1, 1.5, 4.8-7.1 s | 38-109 u (4-11 m) | 76-132 u |
| a fire's `flames` | 1.5, 0.5, 7.8-11.1 s | 28-69 u (3-7 m) | 55-83 u |

So the M67's lingering clouds move off downwind and apart (the 1.0 and the 0.3 parts by 40-80 u over their lives), and
the smoke grenade's screen leans a metre or three downwind of its canister -- the owner's first question: the
original's, by this reading; built. On MP64 and M51 the wind's direction wanders once `bugs_flying` runs (§25.3).

- **The bots' smoke sight cylinder** (LATER 398; not in scope): the room's `matchBots.ts` stands an upright cylinder
  over the canister (radius about 69 u, from `SMOKE_PLACEHOLDER`) and models no wind. With the wind the drawn AN-M8 puffs
  part from it downwind: a puff at the end of its life stands 13-36 u (1.3-3.6 m) downwind of where it stood in still air
  at the capture's winds, up to 43 u at 17 u/s; the cloud's downwind edge passes the cylinder's by that, its upwind side
  thins inside it. Different on every page (a wind a page).
- **Nothing else reads a particle's place.** The room (`packages/match`, `packages/central`) steps no particles; the
  bots' sight is the cylinder above; no hit or sight rule reads a particle.
- **The e2e specs that picture smoke** read counts and take pictures, never a particle's place: `effects.spec.ts` (the
  smoke screen, more than 25 particles; the ambient flames, more than 20), `replayEngine.spec.ts` MU2-14f (the laid
  smoke's runs and particles), `grenade.spec.ts` and `remoteCombat.spec.ts` (particle counts), and the screenshots of
  `grenade*`, `fire`, `equipment`, `botsLand` and others, which compare no pixels. None changes, and **no spec uses the
  still-air seam** (none can: no hook reaches it, §25.4). `zz-frame-identity.spec.ts` seeds `Math.random` and holds the
  page's clock (the dev panel's Pause before the map is built, then `holdFrame`), so the wind never ticks there and its
  frames stand in still air; the page's `Math.random` draws are the base's (§25.4). A spec that wanted the drift fixed
  rather than absent has `__viewer.reseedEffects(seed)` (devmode): the wind restarts on a stream seeded from the seed.

### 25.6 Readings and placeholders

| name | value | what it stands for | what settles it |
|---|---|---|---|
| `WIND_F32_ROUNDING_READING` (`scene/src/wind.ts`) | `'nearest'`: each single-precision step by `Math.fround`; `sinf` / `cosf` by `Math.sin` / `Math.cos` rounded | the EE's toward-zero rounding of each step, the int-to-float of `rand()` included, and the game's own `sinf` / `cosf` | the steps chopped as `ui/src/text/f32.ts` does, pinned against a trace of the wind at `*(0x45f750) + 0xc0` |
| `WIND_RAND_PLACEHOLDER` (`scene/src/wind.ts`) | `'pageStream'`: each page's own newlib stream, seeded by one word of its `crypto.getRandomValues`, never its `Math.random` (`viewer/src/effects.ts` `windStreamForPage`) | the state of the game's one shared `rand()` (r0001 `FUN_00197740` D:L14524-14536) when the wind draws: every draw before it moves it | none a capture settles (it shows the wind's walk, not the state); the draws' rule is read |
| `GLASS_FRAGMENT_WIND_PLACEHOLDER` (was `scene/src/glassFragments.ts`) | (0, 0, 0) | the world's +0xc0..+0xc8 a fragment's drag pulls toward | replaced 2026-12-15 (PARTICLE-WIND): the world's wind, `scene/src/wind.ts`, handed in by `GlassFragments.step` |

Not done, said: no rendered browser run, no capture on Frostfire, no side-by-side of the M67's linger phase; the bots'
cylinder does not follow the drift (LATER 398); the Xbox prototype's wind (LATER 2718) is unit-tested only, never rendered. Settled by: a capture of an
M67's linger and an AN-M8 on Frostfire with the wind logged (the scope's "Shadow row").
