# 85 — The frag grenade: the hold, the throw, the flight, the fuse and the explosion (2026-09-28)

The grenades workstream (the owner's "if time, grenades can be added"). Everything the viewer's M67 does is read here
from the game: the weapon record on the disc, the throw's code and `.data` in the SOCOM II ELF, the materials table,
the motion clips and the effect scripts. The decompilation is reference only: functions are cited by address and
`socom2_game.elf.decomp.c` line (`decomp :n`), never copied; the `.data` values were read out of
`game/disc/socom2_game.elf` by virtual address; short hex constants are quoted as the instructions load them. Names
in quotes after an address are the SOCOM 1 demo's symbol for the function's twin (`SCUS_972.05`, research 44) or
`recomp/socom2_names.csv`'s. No game run, no PCSX2.

Code: `@s2u/scene`'s `packages/scene/src/projectile.ts` (pure, tested in `test/projectile.test.ts`), the viewer's
`packages/viewer/src/grenade.ts` and `grenadeAssets.ts`, the e2e `packages/viewer/e2e/grenade.spec.ts`.

## 0. The answers

- **The throw's power is the fire button's pressure, not a timer** — but a held digital button is pressure 1, so it
  becomes how long it was held (§2). The player controller's update chases the pressure with the power at 3/s rising,
  1.5/s falling, and throws when the pressure falls under 0.15 of the power. Held 0.25 s: power 0.54; 0.5 s: 0.78;
  1 s: 0.95.
- **The aim pitch picks the clip and lifts the arc** (§3, §4): power under 0.6 with `sin(aim)` under 0.3 is the
  underhand toss; the launch pitch is the aim clamped to 0..55 degrees plus 10..12 degrees by power; the speed runs
  from 5 % to 100 % of `ComputeMaxVel`, the speed that carries a 45-degree throw 600 units standing (300 otherwise).
- **The flight is a point under gravity 98 u/s^2 against the hull** (§5): each frame one segment; the nearest hit
  that is not a penetrable material reflects the velocity about the normal and scales it by the material's
  `ELASTICITY_COEFF` (x0.75 more on the first bounce); slower than 5 u/s after a bounce that turned a fall upward, it
  stops. There is **no rolling and no friction term**: a grenade on the ground skids to rest in ever-smaller hops.
- **The fuse is `Timer1` = 3 s from the release** (the grenade cannot be cooked); `Timer2` = 3.1 s removes it (§6).
- **The explosion** (§7): `Explosion_Damage` 10 in full to half of `Explosion_Radius` 15 m = 150 units, falling
  linearly to 0 at 150. Its picture is the zAnim `frag_grenade`: sparks, a long dust, a light flash (radius 100 -> 190
  over 0.5 s), black smoke with a fireball, a ground dust roll, the sound `.GREN_MED`; the scorch `grenade_mark.tif`.
- **The model** is `WEAP_GEO`'s `grenade` (81 vertices, 82 triangles, `G11b.tif` + `m79.tif`), held on the right
  hand's item node through the throw clip, released from the posed hand (§8).
- **The slots** (§9.1): SOCOM II selects a grenade with R2's inventory, or with L1/L2 (`SwapWeapon1/2`) swapping to the
  slot assigned to them. Every hand grenade -- the M67, the HE, the AN-M8 smoke, the Mark141 flashbang -- bounces
  (§9.2); the smoke screens for 40 s (§9.6), the flashbang whites the screen out by distance and facing (§9.5), the
  claymore is set down and waits (§9.7).
- **The claymore is remote** (§9.7.1): no tripwire, no proximity (only the PMN mine has `ProximityDistance`), no fuse.
  R1 plays `seal_place_claymore`; 1.3 s in it is down under the right hand and the kit's **Detonator** (ID 193) comes
  up; R1 with the Detonator sets off the SEAL's claymores within 500 units. Four down at most.
- **The yellow arc** (§11) is the player controller's draw `FUN_005970b0`: from the fire press to the let-go, with a
  hand grenade, outside the 9x view and the scopes, the throw's own parabola from `GetThrowAnim`'s table point at the
  power of the moment -- 100 steps from 1 s before the hand to twice the fall to the feet, (0.78, 0.78, 0) fading from
  alpha 0.75 to 0.1 ((1, 1, 0.8) in the night vision); no collision, no bounce, no impact marker.
- **The bounce materials** (§9.9) resolve on all 22 maps with the archive's own names; the silent metal and asphalt
  bounces are the game's data (MP2's banks have no `.GREN_METAL`; no bank has `.GREN_ASPHALT`).

## 1. The record: `RUN/ZWEAPON.ZAR/zweapon.rdr`

The M67's `ZWEAPON` record and its `ZAMMO` round (`M67 Ammo`, `ID 11`), and what the weapon loader (decomp
322395-322700; the key strings at 0x3fc9f0.. 0x3fcd00) does with each field. `DAT_003dfe10` is `CWorld::m_scale` =
1 / the map's `MetersPerUnit` (set at decomp 217166) = **10**: the loader multiplies the distance fields by it.

| key | M67 | loaded as | where it lands / what reads it |
|---|---|---|---|
| `ID` | 121 (`0x79`, `'y'`) | the type byte `weapon+0x7c` | `HandleIntersections` sends type `'y'` (and 0x97, 0xac, 0xad, 0xb2, 0xb9, 0xba; r0004 also 0xb6, the F2000's smoke round -- R4P-218, D4:L345838-345844, proven by the capture Q218C-PC2) to `HandleBounce`, every other type to `HandleImpact` (decomp 320032-320041) |
| `Timer1` | 3 | seconds, absent -> 9999999 (never) | `SetProjectile` puts it at the projectile's `+0x8c` (decomp 0x3cb1a0) |
| `Timer2` | 3.1 | seconds | `+0x90` |
| `Muzzle_Velocity` | 0.1 | x10 = **1** (`weapon+0x44`) | `SetProjectile`: `vel = velscale x this + vel` -- the throw's velocity passes unchanged |
| `Gravity_Acceleration` | absent | **9.8 x10 = 98** (decomp 322410-322415) | `weapon+0x48`; `PreTick` subtracts it from `vel.y` each frame |
| `ImpactRadius` | 45 | x10 = 450 (`+0x4c`) | `HandleImpact`'s alert sphere (times the material's `IMPACT_RADIUS_MOD`); not a bounce term |
| `Effective_Range` | 40 | x10 = 400 (`+0x40`) | -- |
| `Maximum_Range` | 10000 | x10 = 100000 (`+0x3c`) | the projectile's `+0x94`: hits beyond it are ignored |
| `Ammo_Capacity` / `NumMags` | 3 / 1 | | three grenades |
| `Sound_Radius` | 700 | raw | -- |
| `ModelName` | `grenade` | | §8 |
| `FireAnimName` | `frag_start` | zAnim | `CZANIM.ZAR` `frag_start`: the sound `.THROW_OBJECT` |
| `HitAnimName` | `grenade_hit` | zAnim stem | `grenade_hit_<material>`: the bounce sounds (§5.4) |
| `DefaultSpecialAnimName` | `frag_grenade` | zAnim | the explosion (§7) |
| `DecalSet` | `GRENADE_BLAST` | | `decals.rdr` (§7.3) |
| `M67 Ammo` `Explosion_Damage` | 10 | raw (`ammo+0x18`) | §7.1 |
| `M67 Ammo` `Explosion_Radius` | 15 | x10 = **150** (`ammo+0x1c`) | §7.1 |
| `M67 Ammo` `ImpactDamage`, `Piercing` | 0.2, 4 | | every contact's hit on the struck node (§5.2, LATER 851); `Piercing` the scene's armour step |

The record's `Reticule_Modifiers` and `FireWait 0.1` are the rifles' shape carried along; nothing in the throw reads
them. The HE grenade (`HE`, `ID 126`, `Explosion_Radius 10`, `Explosion_Damage 11`, model `HEgrenade`) is not in
`HandleIntersections`' bounce list -- it takes `HandleImpact` [reading: not followed further].

`test/projectile.test.ts` proves `M67` (the transcription) equals `throwableRecord` of the fixture's `ZWEAPON.ZAR`.

## 2. The power: the player controller's update `FUN_00594cf0`

`FUN_00594cf0` is the player controller's per-frame update (research 21 names it the `PlayerUpd` dispatch target);
its float argument is the frame's `dt` (`mov.s $f20, $f12` at 0x594d40). While a throw is held (0x595ea0-0x595f28):

1. `pressure = FUN_002c6350(pad) x DAT_00650660`: the pad's **pressure byte** for the fire button (0..255; 0x2c6350
   reads byte 0x1d or 0x1a of the pad buffer by the controller config) times `1/255` (`0x3b808081`).
2. **The release**: if `pressure <= power x DAT_00650668` (0.15, `0x3e19999a`) the throw goes (`FUN_005dfe30(body,
   1)` at 0x595f34, the weapon state set to fire; the power is kept).
3. Otherwise the power chases the pressure: `rate = pressure <= power ? DAT_006505d8 (1.5) : DAT_006505e0 (3.0)`,
   `f = dt x rate`, `power = power x (1 - f) + pressure x f` (`MULA.S`/`MADD.S` at 0x595f18-0x595f1c), stored at
   the controller's `+0x11c`.

The power starts at 0 (0x596020 zeroes `+0x11c`, as does `FUN_00592d40`). `CZKit_TickExplosives` reads it back
from `body->controller+0x11c` (decomp 477024). The SOCOM 1 demo did it differently -- `GetThrowAverage__9CSealCtrlFv`
(demo 0x2844a0) returns the peak of the last pressure samples over 255 -- so SOCOM II replaced the peak with this lag.

**What it means for a key or a mouse button**: pressure 1 while held, 0 let go. At 60 Hz the power after n frames is
`1 - 0.95^n`: 0.265 at 0.1 s, 0.537 at 0.25 s, 0.785 at 0.5 s, 0.954 at 1 s, 0.998 at 2 s (was: the 60 Hz Euler step; since LATER 1027, research 437 s1, the port chases at the original's per-game-frame law: 0.271, 0.546, 0.794, 0.958, 0.998; `grenade.parity.test.ts` holds the re-worked rows). On a PS2 pad a light
press holds the power low however long it is held.

`THROW_PARAMS`' `abort_threshold` (0.15) is loaded but its reader was not found by offset; the release's 0.15 is the
`.data` constant above, not the dynamics field [reading]. *Found since (OBF-8, §4.1): the release request `FUN_005be9a0` reads it at
D:L475497 -- a power under it is refused and zeroed (D:L475498).* The flag-bit path at 0x595fc0 (the `+0x170` bit 7 case)
zeroes the power and calls `FUN_005dfe30(body, 2)` -- read as the throw's cancel; not modelled.

## 3. The clip: `GetThrowAnim` (0x57fce0; demo `GetThrowAnim__10CZSealBodyFfR8AnimTypeRfRfR6CPnt3D`)

Arguments: the power, the body; out: the animset type, the release fraction, a zeroed float, the hand's point in
the actor frame. The toss test (decomp 441723-441726): `power < dynamics+0x1a4` and `body+0x1450 < dynamics+0x1a8`, i.e.
`toss_power_threshold` and `toss_aim_threshold` (§3.1). `body+0x1450` is the aim's **sine**: `CZKit_TickExplosives`
takes `asinf` of it (`FUN_001b38c8` -> `FUN_001af178`, a fdlibm `asinf`), and a loaded `toss_aim_threshold` passes
through `sinf` (`FUN_001b3720`) at load.

The body's state short `+0x174` selects the row. The types (`DAT_003deb20`..`DAT_003debe8`) are set at run time from
the animset names (decomp 495211-495236), which fixes the states' meaning: **0 stand, 1 crouch, 2 prone, 3 peek**.

| state | condition | animset type | clip (`MOTION_P.ZAR`) | frames | `motion.rdr` playback | release | hand (x right, y up, z behind) | `.data` |
|---|---|---|---|---|---|---|---|---|
| 0 stand | throw | Throw grenade | `seal_throwgrenade` | 28 | 1.6 | 0.46 | (3.3438, 19.3478, 3.9138) | 0x66b310 |
| 0 stand | toss | Toss grenade | `seal_tossgrenade` | 30 | 1.6 | 0.69 | (3.13, 13.8, -10.5) | 0x66b328 |
| 1 crouch | still (speed^2 <= 225) | Crouch throw grenade | `seal_crouch_throwgrenade` | 19 | 1.1 | 0.70 | (6.05, 15.59, 1.96) | 0x66b340 |
| 1 crouch | moving | Throw grenade | `seal_throwgrenade` | 28 | 1.6 | 0.46 | the standing throw's | 0x66b310 |
| 2 prone | throw | Prone throw grenade | `seal_prone_throwgrenade` | 27 | 1.6 | 0.66 | (6.29, 15.05, -0.97) | 0x66b358 |
| 2 prone | toss | Prone toss grenade | `seal_prone_tossgrenade` | 27 | 1.1 | 0.56 | (2.39, 7.87, -8.53) | 0x66b370 |
| 3 peek | right lean | Peek right toss | `seal_toss_rlean` | 35 | 1.25 | 0.55 | (7.8, 10.13, -5.31) | 0x66b388 |
| 3 peek | left lean | Peek left toss | `seal_toss_llean` | 28 | 1.2 | 0.87 | (-8.83, 11.47, -6.48) | 0x66b3a0 |

The crouch's moving test is `|m_velM|^2 <= DAT_00650578` (225, `0x43610000`: 15 u/s). The peek row tests which lean
clip is playing (`FUN_00577e40` with 0x1d/0x1f and 0x1e/0x20). Clips run at 30 frames a second (research 77).

**The release time.** `FUN_005802b0` returns `0 + fraction x clip(+0x10) x FUN_0028ada0(clip)`. The motion
workstream read both factors (research 80, `viewer/src/locomotion.ts`): a one-shot's `+0x10` is `motion.rdr`'s
`playback` (`FUN_00287620`), `FUN_0028ada0` is `(n - 1) / n`, and the phase runs at `1 / (playback (n - 1) / n)` a
second (`FUN_0028c4f0`) -- so the release is the moment the clip's own phase reaches the fraction:
`release x playback x (n - 1) / n`. The standing throw lets go **0.71 s** after the button (0.46 x 1.6 x 27/28), the
toss 1.07 s, the crouched throw 0.73 s; the whole clip plays in `playback ((n - 1) / n)^2` (1.49 s standing).
`motion.rdr`'s `throw_whoosh` callback (the grunt `.MALE_GRUNT`) at phase 0.45 fires one frame before the 0.46.
`NoInterrupt` (0.49 on the throw, 0.75 on the toss) is not modelled.

`FUN_005499e0` is a line-of-sight check from the hand to a second point per row (e.g. (1.155, 13.354, -15.75)
standing) through the hull (`FUN_0031e250`). *Was: "its caller was not traced, so the viewer does not refuse a blocked
throw".* Its caller is the release request `FUN_005be9a0` (D:L475491-475494, asked only when `FUN_0059d830` answers):
a blocked hand is refused and the power zeroed as a short tap is (D:L475497-475498). The port has built that refusal
since PAR-20 D12 (`throwCommit.ts` `throwClear`, `grenade.ts` `startThrow`'s `'clear'`; the query's surfaces
`THROW_CLEARANCE_QUERY_PLACEHOLDER`; OBF-8's review, §4.1).

### 3.1 `THROW_PARAMS`

`CharacterDynamics_Load` (0x59ba80) reads a `THROW_PARAMS` list (key at 0x65ecb0) into the dynamics block at
`+0x198..+0x1a8` (decomp 456874-456884). The shipped `READERC.ZAR/dynamics.rdr` **has no `THROW_PARAMS`**, so the
defaults the static constructor (decomp 328441) sets through `FUN_002ce1a0` stand:

| key (string) | default | bits |
|---|---|---|
| `abort_threshold` (0x65ecc0) | 0.15 | `0x3e19999a` |
| `max_distance_stand` (0x65ecd0) | 600 | `0x44160000` |
| `max_distance_crouch` (0x65ecf0) | 300 | `0x43960000` |
| `toss_power_threshold` (0x65ed10) | 0.6 | `0x3f19999a` |
| `toss_aim_threshold` (0x65ed30) | 0.3 (a sine; loaded values are degrees through `sinf`) | `0x3e99999a` |

The dynamics block is the global at 0x44c250 (`FUN_0058ce60` returns it); `CAMERA_WIGGLE`'s defaults beside it
(`FUN_002ce1e0`: 22, 0.6, 0.1) equal the file's values, which checks the mapping.

## 4. The launch: `CZKit_TickExplosives` (0x5c1970) and `CDynGrenade`

At the release frame (decomp 477024-477130; instructions 0x5c20f8-0x5c22f4):

1. **The hand's point**: `FUN_002869d0(body+0x170, bone, (2, 0, 0), &out, 0)` carries the point (2, 0, 0) in the hand
   bone's frame (`body+0x300`; `+0x2f8` for the left-lean toss) up the skeleton into the actor frame. The yellow arc
   the held throw shows (`FUN_005970b0`, §11 -- not a debug draw: `DAT_003df1b0` is the player's control flag, 1 in
   `.data`) uses `GetThrowAnim`'s table point instead.
2. **The farthest distance**: `max_distance_stand` when the state is 0, `max_distance_crouch` otherwise.
3. **`ComputeMaxVel`** (0x5976e0, demo `ComputeMaxVel__11CDynGrenadeFffPf`): `t = sqrt(2 (h + 1 x d) / 98)`,
   `speed = d / (0.707107 t)` with `h` the hand's height; `DAT_006505b8` = 1, `DAT_006505c0` = 0.707107. It is the
   speed a 45-degree throw needs to land `d` away from `h` up. Standing (hand 19.35): **238.66 u/s**; crouched (15.59):
   167.2.
4. **The pitch**: `asinf(body+0x1450)` clamped to [0, 0.959931] (0x65e630/0x65e638: 0 and 55 degrees, `FUN_00539b70`),
   plus **`ComputeElevOfs`** (0x5976a0): `(12 power + 10 (1 - power))` degrees (`DAT_006505b0` = 12, `DAT_006505a8` = 10).
5. **The power's speed**: `lerp(0.05 max, max, power)` (`FUN_00597630`, the 0.05 is `0x3d4ccccd`).
6. **`ComputeTimeToImpact`** (0x5975d0): the later root of `-49 t^2 + vy t + h = 0` (`FUN_0050de20` with `0xc2440000`,
   `FUN_00575c50` the max), times `vh`: the range over the ground from the hand.
7. **The aimed correction** (`DAT_006505c8` = 1 in `.data`, never written): the target is the range straight ahead of
   the actor's **origin**, `(0, -range)`; the ground-plane direction turns from the hand to it (`FUN_00309110`
   normalise, `FUN_0050df10` puts `sin p` in y and scales x, z by `cos p`); **the speed becomes the hand's distance to
   that target**, `sqrt(range^2 + 2 range z + x^2 + z^2)` (`ADDA.S`/`MADD.S` at 0x5c220c/0x5c221c), clamped to
   [0, max]. (Branch 0, unused: direction `(0, sin p, -cos p)` at the power's speed.)
8. The direction goes through the body node's rotation (`FUN_00597530`), the hand through its matrix
   (`FUN_003085c0`), and `FUN_005c5340` fires the weapon with them; `SetProjectile` (0x3cb1a0) takes the velocity x
   `Muzzle_Velocity` (1).

**Step 7's consequence** (a faithful port, worth confirming on a console): the speed is a distance, so the landing
point matches the power's prediction only when the flight lasts about a second -- at low pitch it nearly does. Some
standing throws, the hand's height 19.35 (`throwVelocity`, `impactRange`):

| held | power | aim | launch pitch | speed | power's range | where it lands |
|---|---|---|---|---|---|---|
| tap | 0.000 | 0 | 10.0 | 12.0 | 7.6 | 7.7 |
| 0.1 s | 0.265 | 0 | 10.5 | 59.0 | 55.0 | 43.4 |
| 0.25 s | 0.537 | 0 | 11.1 | 127.6 | 123.6 | 116.0 |
| 0.5 s | 0.785 | 0 | 11.6 | 213.9 | 209.9 | 252.2 |
| 1 s | 0.954 | 0 | 11.9 | 238.7 | 284.0 | 305.3 |
| 1 s | 0.954 | 30 deg | 41.9 | 238.7 | 549.1 | 598.7 |
| 2 s | 0.998 | 30 deg | 42.0 | 238.7 | 596.5 | 598.8 |

A level full throw lands about 305 units out; aimed 30 degrees up it reaches the 600 of `max_distance_stand`. At
mid power and a high aim the speed reaches the max early (0.25 s held, 30 degrees: 443 units; was -- the table above is the 60 Hz Euler step's, and since LATER 1027, research 437 s1, the 0.1 / 0.25 / 0.5 s rows read 60.3 / 130.4 / 217.4 u/s landing 44.5 / 119.6 / 259.0, and this throw 468).

### 4.1 The crouch-run quick throw (OBF-8, 2026-10-30)

The report (plan `2026-10-30-overnight-bugfix`, OBF-8; Trello xNAdEL9i, a player's clip of the original on an emulator,
not reachable from this seat): stand throws "~99% close", crouched "~70%"; the crouch-run quick throw -- "crouch, but
running, and then lightly pressing it and releasing quick ... kinda like throwing it behind you as long as you keep
running forward" -- is "missing 1 sec". Status: **reading, pending review**. Source inspection only: the decompilation
(`D:L` of `socom2_game.elf.decomp.c`) and the ELF's bytes at 0x3f64c0, 0x650578, 0x650668, 0x6505d8, 0x6505e0 (read by
virtual address through the program headers, a scratch script); the port's code read; one vitest file run
(`viewer/test/crouchRunThrow.test.ts`). No clip was measured, no game, emulator, recompilation or browser was run.

Each step of the throw, the original against the port:

| step | the original | cite | the port |
|---|---|---|---|
| the power while held | `power = power (1 - f) + pressure f`, `f = dt x` 3 rising / 1.5 falling; the release when `pressure <= 0.15 power` | `FUN_00594cf0` D:L453481-453541; ELF 0x6505e0 = 3.0, 0x6505d8 = 1.5, 0x650668 = 0.15 | `stepThrowPower`: agrees |
| the tap | the release request refuses, and zeroes the power, when the power is under `abort_threshold` (dynamics `+0x198`, 0.15) **or** the hand's clearance fails (`cVar4`, `FUN_005499e0`'s line from the hand, run only when `FUN_0059d830` answers, D:L475491-475494): nothing is pushed or spent. *This is the reader §2 did not find by offset.* A digital tap of three 60 Hz frames (0.143) is refused, four (0.185) throws | `FUN_005be9a0` D:L475490-475498 | both tests: `releasePowerClears` and `throwClear` (`grenade.ts` `startThrow`, refused `'power'` / `'clear'`), the clearance's world query under `THROW_CLEARANCE_QUERY_PLACEHOLDER`: agrees. *Was: "`releasePowerClears`: agrees" -- the clearance half was left out (OBF-8's review)* |
| the clip, crouched | state 1 reads the body's velocity `+0x2c..+0x34` squared against 225 (ELF 0x650578): moving, the standing `Throw grenade` (fraction 0.46, the standing table point) whatever the power -- no toss crouched | `FUN_0057fce0` D:L441827-441843 | `throwAnim` (`CROUCH_MOVING_SPEED_SQ`): agrees; the port reads the ground's two axes, `vy` 0 on the floor (research 251 §12.6). *Was wrong at its caller (OBF-23, §4.2): the port handed it the drawn posture, 'stand' through the crouch-run, so a tap tossed* |
| the hand opens | the kit's timer `fraction x playback x (n - 1) / n` = **0.710 s** (the crouched still throw's 0.729 s: 0.020 s apart), counted down by the frame's dt | `FUN_005802b0` D:L441904; `FUN_005c1970` D:L476883-476886 | `releaseSeconds`: agrees. *Was wrong at its input (OBF-23, §4.2): the port's clip was the standing toss, its hand at 1.067 s* |
| the body | the throw on the stack, its root one key: the SEAL stops; the held stick cuts it at `NoInterrupt` 0.49 (the 48th command, 0.80 s), the run resuming at its kept phase | research 251 §12.5, §12.6, §12.9 | the hold and `holdCut` (PAR-70, PAR-85): agrees. *Was wrong at its input (OBF-23, §4.2): the toss's hold, cut at 0.75, the stop 0.36 s longer* |
| the reach | `max_distance_crouch` 300, the state being 1 at the hand-open | `FUN_005c1970` D:L477069-477075 | `maxThrowDistance(releaseStance)`: agrees. *Was wrong (OBF-23, §4.2): `releaseStance` read the posture, the standing 600* |
| the run's velocity | **not carried**: the hand-open fires with the vector at 0x3f64c0 (D:L477133), whose 12 bytes are zero in the ELF; `SetProjectile` adds that vector to `Muzzle_Velocity x dir` (`FUN_003cb1a0` D:L320727-320731), passed through `FUN_003d2d70` D:L325643 (its seventh argument from the caller's sixth); the call is the weapon's vtable slot `+0xc` (D:L479493, D:L479502), and the ELF's word at 0x4083bc and at 0x4083ec -- slot `+0xc` of the vtables at 0x4083b0 and 0x4083e0, which the constructors store at D:L316989, D:L317878 and D:L326109, D:L326200 -- is 0x003d2d70. *Was: "one step of inference" (OBF-8's review)* | as cited | `launchOf` adds nothing: agrees |

**So the second is not traced to the source**: no step of the throw differs, and the clip switch is 0.020 s. *Corrected
by §4.2 (OBF-23): the port's throw read the drawn posture, so its crouch-run tap was the standing toss -- the clip, the
hand-open, the hold and the reach all differed; 0.357 s of the second is that.* What the
player's "behind you" describes the read also gives -- a low-power throw lands a few tens of units ahead of the stopped
SEAL, with none of the run in it, and the stick resumes the run 0.09 s after the hand opens. The second is named,
`CROUCH_RUN_QUICK_THROW_READING` (`@s2u/scene` `projectile.ts`: the clip, the 0.710 s, the 300, no thrower velocity,
and the reported second, applied nowhere), pinned by `viewer/test/crouchRunThrow.test.ts`. Not read here: a light
press's pressure byte on the emulator's pad (`FUN_002c6350`) against the browser's digital 1 -- a lighter press holds
the power lower, never later; the crouch-run's speed (OBF.R7: out of this sprint). Settles: the clip measured frame
by frame (the press, the let-go, the hand opening, the landing, the SEAL's travel) beside the port on the same input.

**Prone, checked the same way** (no report: "prone untested"): state 2 reads the power and the aim, never the speed --
the toss (`Prone toss grenade`, fraction 0.56, release 0.593 s) under power 0.6 at an aim's sine under 0.3, else the
throw (`Prone throw grenade`, 0.66, 1.017 s), the reach 300 (`FUN_0057fce0` D:L441797-441825; D:L477069-477075). The
port's `throwAnim` and `releaseSeconds` agree; pinned in the same file.

### 4.2 The crouch-run tap's throw: the state, not the posture (OBF-23, 2026-10-30)

The report (the owner, 2026-10-30, seat 0b): "in the original client, it seemed to do a short overhand grenade. in ours
we do a short lob and stop" -- "a running crouch quick nade". Status: **reading, pending review**. Source inspection
(`socom2_game.elf.decomp.c`) and one vitest file (`viewer/test/crouchRunThrow.test.ts`); no game, emulator or browser
was run.

- **The crouch-run is the crouched state.** The body's ground state switches on `actor+0x174` (`FUN_005870e0`
  D:L445162-445168: 1 runs `FUN_00584c60`). There a stick past 12.4 / 14.8 (`153.76 <= |s|^2 x 219.04`, D:L444145),
  with the headroom, sets `+0x21c` bit 2 and pushes the standing run's motion (type 2) with the stance argument
  `+0x174` itself (D:L444172-444192, `FUN_00588bc0(.., 2, +0x174, ..)`, then `FUN_00583030`, the standing blend); no
  write to `+0x174` in the branch. The state stays 1; only the body runs.
- **Every throw read takes that state.** `GetThrowAnim` switches on `+0x174` (`FUN_0057fce0` D:L441773): 1 and moving
  past 15 u/s, the standing `Throw grenade` (fraction 0.46, the standing table point), never the toss
  (D:L441827-441843); the release request's clearance takes the crouched end (`FUN_005499e0` D:L414024-414034); the
  hand-open's reach is `max_distance_crouch` (`FUN_005c1970` D:L477069-477075).
- **The port read the posture.** The snapshot's `stance` is `Walker.posture` (`mover.ts` `moverSnapshot`), which is
  'stand' through the crouch-run (`locomote`: "headroom: stands and runs the standing blend"); the throw took it for
  the state, so a tap (power under 0.6, a level aim) was the standing **toss** -- `Toss grenade`, the underhand lob,
  the hand at 0.69 x 1.6 x 29/30 = 1.067 s, the stick's cut at `NoInterrupt` 0.75 -- from the standing reach 600, and
  the clearance asked the toss's end. The original: the overhand `Throw grenade`, the hand at 0.710 s, the cut at 0.49,
  the reach 300. That is the owner's "lob" against "overhand", and his "stop": the throw holds the SEAL in both (§4.1,
  research 251 §12.5), the toss 0.36 s longer. It is also 0.357 s of OBF-8's "missing 1 sec" (§4.1, which took the
  port's clip as agreeing: it was the caller that differed).
- **The fix** (every throwable: the choice is the body's, not the item's): the snapshot carries the state where it
  differs from the posture (`PlaySnapshot.stanceState`, present only then), and the throw reads it (`throwCommit.ts`
  `releaseStance`, `grenade.ts` `GrenadeThrower.stance`): the clip, the clearance, the arc and the reach. The drawn body, the
  room's posture and the wire are unchanged. Pinned by `viewer/test/crouchRunThrow.test.ts` (OBF-23: a crouch-run
  Walker's snapshot, its clearance, and a six-frame tap for the M67, HE, AN-M8 and Mark141).
- **Not settled here:** whether the rest of OBF-8's second is elsewhere (the reading `CROUCH_RUN_QUICK_THROW_READING`
  stands); the original's crouch-run speed against the port's (OBF.R7). Settles both: the emulator harness (EPH) on
  the same input -- crouch, stick full forward, a six-frame tap -- sampling `+0x174`, the pushed type at the request,
  the kit's timer and the grenade's first position.

### 4.3 A hit cancels a release not yet out (R4P-248, 2026-11-23; r0004 first; legs 1-3 PROVEN 2026-11-24 by IQ-141)

- **Proven, legs 1-3** (2026-11-24; a memory trace of the original running, compared value for value: r0004 "SOCOM 2 r0004
  10:14:38 Nov 3 2004" on two PCSX2 consoles over LAN, console A read every game frame through PINE, MP5 Suppression;
  record `D:/s2u-records/Q248-PC3/Q248-PC3.zip`, sha256 `731308a19a1d1356c59c0cf90de81be90eed361d5a078cc6686d1f5dfa186509`,
  its `RESULT.md`; capture IQ-141 / Q-248, Shadow PC 3): after a standing M67's release the kit's `+1` byte goes 0x80 ->
  0x82 and `+0x87c` counts down from 0.709 for **22 game frames** undisturbed, then 0x02 clears, the count drops by one
  and the grenade flies. (1) A non-lethal hit inside that window (health 1.0 -> 0.9803) CANCELS it, **5 of 5 counted** (9 hit trials; 4 not counted: 2 hits landed 5 and 4 frames after
  the window, 2 missed): on the
  hit's frame 0x02 = 0 and `+0x87c` = 0 with 0.309-0.543 still left, the count unchanged, the M67 still in the hand, A
  alive; the hit and the clear land in the SAME game frame. (2) Control, no hit: thrown 5 of 5, the window 22 frames.
  (3) A hit during the held wind-up (before the let-go): thrown 3 of 3, the window 22 frames after. So the rule below
  holds at the proven level for the grenade's release. **Not run** (they stay reading): (4) C4's pending plant and its
  hand switch (`+0x828` / first primary; no C4 in that kit), (5) the r0001 control (no r0001 bench; r0001's absence of
  the call rests on the reading below), (6) a health rise and an armour-only hit (no source on that rig). The port's
  behaviour for legs 1-3 is held by `viewer/test/hitCancelsThrow.test.ts` (unit test; the capture is not replayed
  against the port frame for frame).

- **r0004** (the rule; for a grenade's release PROVEN by IQ-141, the block above; the C4 hand switch and the rest of
  it reading, pending review -- lead L258, found by the ledger's second read of `r0001:0x005477a0`,
  its own non-author second read CONFIRMED WITH CORRECTIONS, the r0004 parity ready queue's row 62): SetHealth (the twin
  `0x0054c300`) calls `0x5bf4f0` on the kit (body `+0x5e0`) at D4:L453015 on every health change that leaves a live
  SEAL above 0 (`UpdateHealth` D4:L502433; damage types 0/3/4/5/7, those that skip the hurt reaction included). It clears
  the kit's pending bit (`+1` 0x02) and timer (`+0x87c`, D4:L513359-513361): a throw, placing or plant released and not
  yet out is cancelled -- never launched or set down, never spent, the item kept selected. For C4 (0x97) and the bomb
  (0x9a) only, it also clears the plant's target `+0x81c` and switches the hand: first to the kit's remembered slot
  `+0x828` when it holds one (`0x5bf57c..98`; the slot an Action plant stored before it took the charge, `0x5c6c38`,
  research 211 and 326 -- the same return a completed plant takes, `0x5bf4a0..b8`), and only when `+0x828` is -1 (a
  charge selected by hand) to the kit's first primary, else its first secondary (`0x5bf5a0..670`; D4:L513365-513393).
  The new health must differ from `+0x1044` (`0x54c30c..14`: an unchanged health returns first), and the test is `!=`,
  so a rise above 0 cancels too. A held wind-up (cocked, not let go) sets no kit bit and is untouched; a throw already
  out flies on; a lethal change is the death's path (THROW-INTERRUPT's drop, research 326 §2.4).
- **r0001** has no such call: its only clears of that bit are D:L471752, D:L475503, D:L476897 and D:L480877, so in
  r0001 a SEAL shot after letting go still threw (the port's THROW-INTERRUPT reading, research 326 §2.4, which now
  holds only for a knock that takes no health: `KNOCKED_THROW_POWER_READING`).
- **The port** (under OT.R97, r0004's): the page's moment is the room's `hurt` that leaves its own body alive with less
  health (`NetPage.ownHurts`, the same drop as the hurt rumble's), read by the thrower at its next update before the
  clocks (`GrenadeSource.hurts` -> `GrenadeCore.hitCancel`): the pending throw or placing goes, nothing spent, the item
  still up; a C4 plant by Action goes back to the item it remembered (`actionReturn`, the port's `+0x828`), a C4
  selected by hand to the firearm (`HIT_CANCEL_FIREARM_PLACEHOLDER`: the firearm the page holds, not yet the first
  primary). A count below the one seen (a new page under a living thrower) resyncs and cancels nothing. The clip is left to play out (`HIT_CANCEL_CLIP_PLACEHOLDER`: the hurt call that follows,
  vtable `+0x54`, is unread for it). The room, at every health drop that leaves a player alive (`Room.hitCancels`, from
  `hurtVoice` before its gate), forgets the release request so a later death drops nothing for it (`deathDrop`), and
  ends the bomb's placement unplanted, the bomb still carried (`BombAuthority.hitCancel`). Pinned by
  `viewer/test/hitCancelsThrow.test.ts`, `match/test/roomHitCancelsThrow.test.ts` and `central/test/roomBomb.test.ts`.
- **Read, not open:** a hit the armour wholly takes cancels nothing -- SetHealth returns at `0x54c30c..14` when the
  new health equals `+0x1044` (the health without armour, §4.3's reading of it); the port's `overall` sums `hp` only,
  so it agrees (reading).
- **Named differences:** r0004 cancels on a RISE too (`!=` at `0x54c310`); the port counts drops only. The port has no
  in-round heal (its raises are spawn and resume, when nothing can be pending), so no player sees it.  The victim's console alone decides: the death's release of a pending throw is
  gated on the kit's pending bit -- read in **r0001** (`FUN_00547af0` D:L413023 -> `FUN_005b8920`, the gate at
  D:L471751) and in **r0004** (`FUN_0054c650` D4:L453205 -> `FUN_005beef0`, the same gate at D4:L513216; its machine
  code at 0x5bef80 matches r0001 word for word -- patches-contrib's second read, 2026-11-24); r0004's SetHealth clears
  that bit (above) and spends nothing, so the death launches nothing for that release -- the page is the faithful side.
  Untraced: that nothing re-arms the bit between the cancel and the death (a NEW let-go does re-set it: a new throw). **Not gated on the bit:** OnDeath's ordinary drops -- the death pickups
  (`FUN_005a0040` via the +0x1061 bit, D:L413052; `FUN_00547350` D:L412694) and the carried bomb (`FUN_0059dd30`,
  called at D:L413112) -- so a bomb placement a hit cancelled is still DROPPED at the death, as the port's room does. 
- **Not settled:** the clip, and the C4's firearm with no remembered slot, above (IQ-141 ran neither); the order within one frame of the
  hit's packet and the pad's release (the page reads `hurts` at the top of its update, so a release pressed later
  in the same update survives). Q-248 (IQ-141) ran and did not settle them: no C4 in its kit, no r0001 bench, and a per-frame sample cannot show the
  order of the hit and the clear within one game frame (they land in the same frame). Settles them: a C4-kit run of the
  same rig (the plant pending, `+0x828` / `+0x81c` logged), an r0001 bench control, and a sub-frame trace (a call or
  memory-write trace) for the order.

#### 4.3.1 The C4's firearm with no remembered slot: what building it needs (R0004-GATES row 2, 2026-12-14)

The r0004 parity ledger's section 6 item 15 (SetHealth `r0004:0x0054c300`, CancelPendingFire `r0004:0x005bf4f0`, both
PARTIAL on `HIT_CANCEL_FIREARM_PLACEHOLDER`). **Reading, pending review**: re-read on the r0004 export by the lane's
builder; nothing is built yet, for the reason below.

- **The reselect, as read.** CancelPendingFire (D4:L513350-513407) acts only with the kit's pending bit set
  (D4:L513359), clears it and the timer (D4:L513360-513361), and only when the current slot's (`+0x824`) item is the
  bomb 0x9a or C4 0x97 (D4:L513362-513366) zeroes `+0x81c` (D4:L513368) and switches. With `+0x828` below 0 (a C4 or the
  bomb selected by hand) it walks the kit's slots below its count for the first whose record's class is a primary's
  (`FUN_003f3f60`: the classes 0x1f, 0x33, 0x51, 0x5b, 0x8d, 0x65 -- the port's `slotKindOf` 'primary'), else the first
  a pistol's (`FUN_003f3f30`: class 0x04), else -1 (D4:L513369-513396), and hands it to SetCurItemByIndex
  `FUN_005cc160` (D4:L513398; r0001's `FUN_005c4b10`, the kit's slot switch: the model, the weapon wait, the zoom and
  the reticle -- no firearm swap clip). Otherwise it switches to `+0x828` and sets it to -1 (D4:L513401-513402). r0001
  has no such function (its SetHealth `FUN_005477a0` makes no kit call, above). In the port's kit the walk answers slot
  0 when it holds a firearm and slot 1 otherwise (a primary class elsewhere is the M203 item, which only rides an M203
  rifle in slot 0).
- **Why it is not built here.** The page could lay that firearm in the hand at the cancel (`MatchFirearm.place`, the
  turret release's ungated switch with no swap clip, which sets the commands' `weapon`). But the room's mover changes
  its weapon only on a command carrying `Button.Swap` (viewer `net/moverSim.ts` ~:217-222, through the walker's swap
  clip) or by the room's own choice (`room.ts` `releaseTurret`), so after a page-only switch the room would go on
  holding the sidearm while the page fires the rifle. The faithful build is three parts together: the core's rule
  (`grenadeCore.ts` `hitCancel`, a hand-selected C4), the page's switch (`matchThrow.ts`'s wiring to
  `MatchFirearm.place`), and the room's own switch at its cancel (`room.ts` `hitCancels`: the seat's mover weapon to
  the same slot). The room keeps no record of whether a placing's C4 came up by the Action plant or by hand
  (`Player.placeStart` keeps the hand item `held`, and the page's Action plant raises C4 into the hand by the same
  `equip` event a hand selection sends, `GrenadeCore.plantC4`; the order of its arrival against the placing is unread), so the
  room's part needs either a reading that tells them apart from what the room already has, or a wire field from the
  page -- a guarded class of its own. `room.ts` belongs to another lane in this batch; the row stays PARTIAL and goes to
  the controller. The bomb's reselect (0x9a, the same branch) is not the page's (`BombAuthority`), and is in the same
  position.
- **Parked (the main controller's ruling, 2026-12-14): the port's behaviour is unchanged.** A C4 selected by hand whose
  placing a hit cancels still goes back to the firearm the page holds (`HIT_CANCEL_FIREARM_PLACEHOLDER`, as before),
  because the room cannot tell a hand-selected C4 from the Action plant without a new wire field, and a page-only switch
  would leave the room holding the sidearm while the page fires the primary. No wire field in this release: the wire
  is a guarded class, and a new field is a protocol step for every host and page, which rides with protocol 23. The
  build waits for that step: one wire field (a hand-selected C4 against the Action plant) and the room's `hitCancels`
  setting the seat's mover weapon, with the page's rule and switch beside it.
- **Settles to proven** (the capture the controller has queued, Q-248's C4 leg): on r0004, a kit with a primary and a
  sidearm, the sidearm up, C4 selected by hand, its placing hit before the set-down -- the reading says the primary comes
  up; the same with the Action plant from the sidearm -- the sidearm comes back. Log `+0x824` and `+0x828` across the hit.

### 4.4 A hand-open that throws nothing, and a hit while a turret's take waits (HS-127, 2026-12-22; r0004; reading, pending review -- source inspection)

**The hand opens on a wall.** `FUN_005c8860` clears the pending bit and the timer `+0x87c` first (D4:L518738-518742), then
casts 25 units from the stance's table point along the aim (D4:L518977-518986, `HAND_OPEN_CAST_READING`); the whole launch block stands inside "nothing hit" (D4:L519021-519022). A hit
therefore leaves the count, the clip and the controller alone: the clip plays to its end, the hand is free when a thrown
one's would be, a trigger pressed again under it and held winds up at the pop, and the power is cleared at the clip's end
(`FUN_0059a6e0` D4:L494427-494434). `GrenadeCore.openedOnNothing`; before, the hand was free at once and the held trigger was forgotten.
The port's own two endings, the jail-doorway line (OT.R170) and a spend that finds no round, have no original; they end the
same way by analogy.

**A hit during a turret take's wait.** The cancel `FUN_005bf4f0` asks only the pending bit (D4:L513359-513361). Online the
original's take runs nothing until it is granted (research 215 s8.7), so a throw asked for before it is still on its way at
the hit and is cancelled, its clip playing on. The page, which mounts ahead of the room, keeps that throw
(`GrenadeCore.takeKept`) and hands it back at a refusal; a hit in between now cancels it when its hand would not yet have
opened, and only the clip is handed back. A wind-up sets no pending bit and is not cancelled. A trigger pressed again
under the clip and still held at the refusal winds up at the clip's end (LATER 790), as it does with no take at all. Not
covered: such a press under the tail of a grenade that had already left the hand at the take.

**Open.** A throw knocked off the body before its hand opens and then blocked keeps the page's hand busy for the rest of a
clip that no longer plays, as one that leaves already did; the original's is free once no throw is on top
(D4:L494427-494434). The room is not told of a hand-open that threw nothing, so a death soon after it can still drop and
spend that grenade (`Room.deathDrop`), whose pending bit the original has cleared; older than this change.

Tests: `viewer/test/handStates.test.ts`.

### 4.5 The moment the hand opens (LATER 1428's page half, 2026-12-24)

**The original** (the timer a reading, pending review; the frames and the hands recorded, *The recordings* below). The kit's tick runs once a game frame, takes
that frame's measured length off the timer `+0x87c` and opens the hand on the first frame it reaches 0 (r0004
`FUN_005c8860` D4:L518713-518742; r0001 D:L476883-476901), reading the hand as that frame posed it. Standing the bare time
is 0.710 s, so the hand opens on the 22nd frame, 0.734 s: recorded in 14 throws, the hand (3.97, 21.86, -10.21) right, up
and behind. In 8 others one frame of the 22 was a single field long (16.6 ms): the same rule opens the hand at 0.716 s, at
(4.31, 23.16, -6.75). Crouched: 22 frames, (5.59, 16.42, -0.81); with a short frame 23, (5.50, 16.96, -3.32). So the second
place is not a second rule but where a short frame shifts the first. Why a frame is short now and then, in the game or in
the emulator, is not known. The port's clock has whole frames only, so it takes the first place; the second is not built.

**The recordings.** r0004 in PCSX2 2.8.2, Desert Glory, taken on Shadow PC 3 on 2026-12-23, a row a game frame with the
hand's matrix and the game's clock; kept outside the repository on the owner's host (`D:/s2u-arc/capture-1`):
`arc-a-b.zip` (sha256 f70cb4944a63d81a..., standing and crouched), `arc-c-and-dumps.zip` (a6c59532673b9351..., prone),
`arc-lean.zip` (2e63b0b29882d2fd..., the leans). Read by the lane, not scored by the harness. With whole frames only, the frame
the hand opens on is the port's in every clip that has such a throw, and the hand stands as near:

| clip | frames, the original's and the port's | game clock, ms | the hand | from the port's |
|---|---|---|---|---|
| standing throw | 22, 22 | 733 to 734 | 3.97, 21.86, -10.21 | 0.20 |
| standing toss (1 throw) | 32, 32 | 1066 | 3.51, 13.26, -10.49 | 0.21 |
| crouched throw | 22, 22 | 733 | 5.59, 16.42, -0.81 | 0.20 |
| prone throw (3 throws) | 31, 31 | 1033 | 3.78, 9.84, 8.39 | 0.18 |
| prone toss (3 throws) | 18, 18 | 600 | 2.02, 6.80, -9.00 | 0.16 |
| right lean (1 throw) | 21, 21 | 700 | 8.57, 10.65, -5.50 | 0.20 |
| left lean (2 throws, each with a short frame) | 31, 31 | 1016 | -7.81, 11.53, -6.12 | 0.21 |

The right lean's bare time is 20.015 game frames, so its 21st rests on half a millisecond: the one throw with whole frames
opened on the 21st. Its second, with a short frame, opened at 683 ms, (8.98, 10.11, -5.05).
The short frame's place of the others: the standing toss (3.30, 13.96, -10.48) at 1084 ms, on its 33rd frame; the prone
throw (2.78, 8.06, 8.99) at 1016 ms, the prone toss (1.38, 5.77, -9.14) at 617 ms.

**Two kinds of body** (measured on the port, 2026-12-24). The 176 soldiers of the disc's 22 multiplayer maps, four a side a
map, posed by the page's animator at the frame each clip's hand opens: 13 skeletons, whose hands open at one of two places a
clip. 88 soldiers open at the recorded place, to 0.05 (Desert Glory's among them), 88 at `POSED_RELEASE_HAND_READING`'s
release frame, to 0.001 (Frostfire's first SEAL, the test's, among them), 0.2 apart. The script and its output, soldier by
soldier: `D:/s2u-arc/bodies/bodies.test.ts` and `bodies.out` (sha256 2eb92570c093e365...), beside the recordings.
`gameFrameHand.disc.test.ts` holds one soldier of each kind, to 0.06 (the left lean, recorded with a short frame, stands 0.052 off). In a browser on Desert Glory (Shadow PC 1,
2026-12-24; one throw a case at seven picture rates, `docs/records/hand-rates` on `agent/spc-results-pc1`) the standing throw
opened within 0.01 of the recorded place at every rate, the crouched one within 0.24.

**The page did not.** The clip started with the timer, but the picture the release came in was charged to the timer alone,
so the posed hand stood one drawn picture behind it; and the hand opened on the first picture past the bare time. A steady
60 pictures a second threw from (6.32, 22.05, -2.23), 144 from (5.51, 22.81, -4.47): too early in the swing, elsewhere for
every player.

**Now** (reading, pending review). The timer counts `releaseFrameSeconds`, the whole frames, from the request, with nothing
charged for the picture it came in. The first picture at or past that frame opens the hand. On its way there the body is
posed at the frame itself and its hands kept (`ThrowPose.openAt`, `Play.setPoseMoment`), so the grenade leaves the same
place at every picture rate; the feet, the facing and the aim are the page's as they stand in that picture. The round
starts its flight there too: up to one picture later than the frame. The Lightweight page (frozen, OT.R148) keeps its own
moment and hand. Bots throw from the table's point on their own timer, unchanged.

**One place** (2026-12-24). The recorded hand does not move from throw to throw: standing, out of a run and turning, every
throw with whole frames opened at (3.97, 21.86, -10.21), and the other clips' as steadily. The page's did, by up to 0.15
standing, 0.22 out of a run, 0.29 crouched and 0.37 in a toss (three throws a case on each kind of body, in the test page), and
0.13 to 0.22 in a browser on Frostfire (Shadow PC 1): its body glances aside every 4 to 7 s (`headLook.ts`, research 80 §6c),
and the look turns the spine with the head. Prone and at a lean there is no look, and the hand stood still. With the look
off, every throw opened at one place; no other part of the arm moved. The original's own player gets no such glance: the
block sits behind a byte nothing is seen to write (research 201 §27.5, research 211 §3.4; LATER 1733, for which these recordings
are evidence). So the frame the hand opens on is posed with the head ahead (`MoverSnapshot.headAhead`); the picture drawn
keeps the glance until LATER 1733 decides it, so the grenade leaves up to 0.37 (about 4 cm) beside the drawn hand. The arc
starts at the clip's table point, as the original's (§11), and never moved.

**The left lean** throws with the left hand. `POSED_RELEASE_HAND_READING.peekLeftToss` was (-3.940, 12.096, -1.445), a
wrong reading: its test posed the right hand. It is (-7.721, 11.677, -6.005); recorded in the original: (-7.8, 11.5, -6.1).

**The room** has bounds of its own (research 256 §5.2).
Its two rates (`THROW_REPEAT_S`, `THROW_TAIL_S`) did not have to move.

Tests: `viewer/test/gameFrameHand.disc.test.ts` (every clip at 30 to 240 pictures a second and at uneven ones; twenty throws at one place),
`match/test/gameFrameThrow.disc.test.ts` (the same page against a room, on a quick and a slow line),
`viewer/test/posedReleaseHand.disc.test.ts`, `central/test/roomThrowInterrupt.test.ts` (a life or a round that ends in the
last frames before the hand opens).

## 5. The flight: `CZProjectile`

The projectile methods, matched by order and shape to the demo's `CZProjectile` (demo 0x318230-0x319ff0):
`HandleImpact` 0x3c8920, `HandleBounce` 0x3c8f50, `HandleTimers` 0x3c99a0, `HandleIntersections` 0x3c9b70,
`PostTick` 0x3c9fb0 (names.csv), `PreTick` 0x3ca5a0, `SetProjectile` 0x3cb1a0. Fields: `+0x48` the frame's start,
`+0x54` its end, `+0x60` the velocity, `+8` the grenade state, `+10` the projectile state (reCOM's
`PROJECTILE_STATE`: 1 flying, 2 at rest, 3 to be detonated ...), `+0xb` the resting flag, `+4` bit 1 "first bounce".

### 5.1 A frame

1. **`PreTick`** (flying states 1 and 6, a normal shot type): `vel.y -= gravity x dt`; start = the last end; end =
   start + `vel x dt` (`FUN_00309180` scale, `FUN_00309240` add): symplectic Euler. The segment is registered as the
   projectile's intersection query (`FUN_0031dd90`). At rest (state 2) nothing moves.
2. **`PostTick`**: both timers lose `dt`; then `HandleIntersections`.
3. **`HandleIntersections`**: over the query's hits nearest first, beyond the last one handled; a hit on a material
   with PENETRATION exactly 1 is passed over (`fVar15 != 1.0`). The M67's type goes to `HandleBounce`; its answer 1
   ends the frame there, 2 (passed through) searches on; no hit, `FUN_003c9530` takes the segment's end.
4. **`HandleTimers`**: `Timer1 <= 0` sets state 3 (to be detonated, grenade state 2); then `Timer2 <= 0` removal.

**The query is one-sided** (GRENADE-ONE-SIDED, 2026-11-25, the main controller's order; `GRENADE_FLIGHT_ONE_SIDED_READING`;
reading, captured -- the reads below and an unscored capture, pending review). The segment `FUN_0031dd90` registers
(D:L219868-219903, called at D:L320432; r0004 0x3ecd34 -> 0x33b3a0) is a type-2 record with layer mask -1 and no mode
word; the node routine takes the crossing mode from the node -- a hull collider's `+0x80` bit 1 is cleared by its
constructor (`FUN_00316e30` D:L215827-215828), so mode 0x20 (`FUN_002d3030` D:L175276-175282; r0004
0x2f0268-0x2f02a8) -- under which the VU0 plane test hits only a start in front of the face and an end behind (research
281 §4.3); and the type-2 branch of the surface loop leaves a surface whose side bit (`m_ditype` bit 1, byte +8) is
clear (D:L175350-175352; r0004 0x2f08c0-0x2f08cc), after the gate's bit-18 skip (D:L175299-175312). So a grenade meets
a MAP face only entered from its front, and only a side-bit face; a face met from behind does not exist for it. The
reads: seat-kill's two independent reads and the atlas's (r0004 from the ELF's bytes, r0001 from the decompilation),
and the earlier VIGI-THROW read (outside the repository, agent-mail `pilot/kill/keyjob-vigi-throw-read.md`,
`grenade-ceiling-read-1.md`, `-read-2.md`, `-read-atlas.md`). **The capture** (r0004 on Shadow PC 2,
GRENADE-CEILING-C-PC2, 2026-11-25; a per-frame PINE logger of the projectile pool, unscored; its record outside the
repository): a flashbang thrown at three single-sided MP51 faces from behind (face 3008 `wc09/di_extwalls_h02_1`, 4517
`wc13A/di_bridge_wc13_sides`, 776 `wc03`) crossed each plane with its velocity unchanged, 3 of 3; a throw at face 3008's
plane from its front bounced at k 0.375. The port's flight flies those four releases over MP51's hull and lands its first
contact within 0.03 u of the original's bounce placement each time (`viewer/test/grenadeBackFace.disc.test.ts`, a
dev-disc test; scene `test/grenadeOneSided.test.ts` the synthetic cases). **What the capture discriminates** (the
review's F4): only t2 and t3. Before this the port's flight was two-sided with no side-bit test: t2 and t3 bounced off
the face from behind on their first frame (t3 then fell out of the world; the page side by side, PBACK-PAGE-PC4); t1
already passed face 3008 on the two-sided flight (PBACK-PAGE-PC4 (a)), so it agrees with both rules. Face 3008 on the
disc (the port's MP51 reader): surface word 0xc0e (`m_ditype` 2, the side bit; material 3; a triangle), x
603.11..642.27, y 116.55..162.58, in the plane z 444.16 (RESULT.md's 444.2 is rounded). The front control does not
land on face 3008: its placement (y 98.75) is on the coplanar `wc09/di_wall_wc09` below it (face 3016, word 0x1c12, y
71.62..118.09, z 444.16; PBACK-PAGE-PC4 names 3016 for the page's own front throw), so it shows a front contact in
that plane, not on 3008 itself. **BACKFACE-FAR-PC2** (Shadow PC 2 on r0004, 2026-11-25, unscored; its record outside
the repository, `s2u-records/BACKFACE-FAR-PC2/`): face 623 (`wc02A`, n (-1, 0, 0)) crossed from behind mid-flight 128.4
u from the release, 3 of 3, v unchanged and no contact to the log's end; a front control on face 4515
(`wc13A/di_bridge_wc13_sides`) bounced. The same dev-disc test flies those releases: the passes (no contact in the
logged frames, v unchanged at the plane, the original's rows either side of it within 2 u of the port's flown path --
the original ran one half-length frame early in those flights, so its rows sit half a frame along the path from the
port's fixed-step frame points) and 4515's first contact,
and the two set-aside throws aimed at face 6159, which met something else short of it (near `wc13/di_roof_b07`),
flown for their first contact. The port: `gridCast` marks each hull hit `recorded` (`projectileAdmits`: side
bit set, bit 18 clear; and `segment.ts` `entersFront`, on a map hull node, taken on the crossing's own Newell plane since the drop sweep below; a patch or clutter node from either side) and `stepGrenade`
passes an unrecorded one (`flightMeets`); the world's vertical line (`net/placing.ts` `worldColumn`, the placing and the
scorch) still takes every hit, being another query. **MP51's six tunnel owners keep OT.R140's labelled rule, as MISSION
words it** (`VIGI_TUNNEL_CEILING_OWNERS_ADAPTATION`, §10; seat-kill's ruling on the review's F3): only a THROWN
grenade's contact (categories 0x79 / 0x97, not a dud) with a listed owner's CEILING met from below (the turned normal's
n_y <= -0.5, `VIGI_TUNNEL_CEILING_MIN_DOWN_ADAPTATION`, the bounce's own test) is met whatever the winding
[adaptation, OT.R140]. A listed owner's walls, floors and roofs met from behind, and every launched round, follow the
one-sided rule. **A known divergence: one hit per node** (the review's F5; reading, pending review). The hull
collider's constructor sets `+0x80` bit 0 (`FUN_00316e30` D:L215827). The node routine reads it (`FUN_002d3030`
D:L175276) and, after a recorded hit, carries it into the flag that ends the node's surface loop (D:L175293-175295,
D:L175372-175378). So the original records at most ONE hit per hull node, the first recorded in the node's surface
order. The port's `gridCast` lists every recorded hit and the flight takes the nearest: where one node holds two faces
the frame's segment enters from the front, the two can choose different faces. On the five MP1 nodes r0004 clears
bit 0 on (`land49`, `land58`, `invis25`, `invis29`, `land59`; research 383, the table of §9) the original records every
hit, as the port does.
LATER NNN (for seat-merge to number): the first recorded hit per hull node, in surface order, for the projectile's
query. Left unread: which of several recorded slots `HandleIntersections` takes.

**The real-map drop sweep and what it narrowed** (seat-kill, 2026-11-25; `viewer/test/grenadeDropSweep{A,B,C,D}.devdisc
.test.ts` over `helpers/grenadeDropSweep.ts`, a dev-disc measurement of the port's flight on all 22 multiplayer hulls:
drops, fast drops and short throws onto every floor the mover stands on, the bar no pass-through). Its first run found
5,123 pass-throughs on 18 maps, four causes:
- **A, r0004's added nodes** (3,521: MP72 `worldmodel/r0004@0x2d78d4`, MP83 `worldmodel/c1/r0004@0x2d52e0`, floors wound
  face-down) and **C, clutter instances' nodes** (44: MP61 `light_round_nosource*` `dilite`, MP82 `military_phone`, tops
  wound face-down). **The reading is one-sided for both; the port departs from it** (seat-kill's ruling, 2026-11-25,
  logged to the controller, which may overturn it; the re-review of e00ef8d1f8's F1). The patch's reading (reading,
  pending review): the r4 0x3343d0 constructor the patch builds its added nodes with is `FUN_00316e30`
  (`zdb::CNode::__ct`, the base node constructor), an unchanged masked twin (research 383 §3, "ctor r4 0x3343d0 (= r1
  `FUN_00316e30`)"; research 398, "the two flag writes at r4 0x334468, 0x334478"): it sets `+0x80` bit 0 (D:L215827) and
  clears bit 1 (D:L215828), so `FUN_002d3030` takes mode 0x20 (D:L175276-175282). Research 383's census of every patch
  store to `+0x80` (§2, 11 stores; the table of §9, on MP1, MP51 and MP62 only) has none on an added node of MP72 or
  MP83, and the atlas's builders (r0004:0x2d52a0 `BuildMP83Collision`, r0004:0x2d7050 `PatchMP72SceneCollision`) list
  no `+0x80` write -- the MP83 one calls the constructor; MP72's quad is face-down as transcribed
  (`r0004MapPatchTable.ts`, pcs 0x2d78d4). So the original, read, passes a grenade from above through both (the atlas
  calls MP83's faces "beneath c1", possibly undersides). Clutter's reading is the same shape, weaker: research 422 §2.5
  files "clutter nodes keep the constructor's `+0x80`, bit 1 clear (inferred)", and its §0 finding 6 keeps clutter's
  per-query facing. **The departure**: the port meets both from either side, the flight it had before the one-sided
  rule -- `GRENADE_PATCH_NODE_SIDES_READING`, `GRENADE_INSTANCE_NODE_SIDES_READING` (§10, `'two-sided'`; a departure
  from the reading, pending a capture) -- because one-sided there drops grenades through 3,521 + 44 sweep points on
  floors and tops players stand on, on a reading no capture has checked. Settles it: an r0004 capture of a grenade
  dropped or thrown from above onto MP72 (about 1572.4, 243.91, 1314.3, the patch quad's centre; the sweep's sample (1534.68, 243.91, 1274.0) sits 0.11 u inside its z edge) and MP83 (783.01, 79.0, 1632.89), and onto one MP61
  `light_round_nosource*` `dilite` or MP82 `military_phone` top -- does it pass through or bounce? The port tells them
  from the hull by the owner's path, the mark every owner carries to the hit: a segment beginning
  `R0004_NODE_NAME_PREFIX` (`r0004MapPatch.ts` names each added node so) or a path under `CLUTTER_PATH_ROOT`
  (`clutterCollision.ts`, CLT.R3); `projectile.ts` `projectileNodeSides`; the sweep's `hullOwnersMarked` (a dev-disc
  case per map) holds that no disc hull node, read without the patch and the clutter, carries either mark. Polygons
  the patch adds to an existing node (`addPolys`) are that node's. The side-bit test, the surface loop's, holds on every
  node. The back-face capture's faces (3008, 4517, 776, 623) are all hull faces, so the capture's behaviour holds.
- **B, warped faces, a port bug** (1,534 throws, about 120 faces warped 0.05-0.38 u off their first three vertices'
  plane). Two parts, both fixed: (1) the flight's side test (`segment.ts` `entersFront`) took the micro's plane
  (`frontSides`, `(p2 - p1) x (p0 - p1)` through p1) while the crossing is found on the Newell plane through p0, so a
  frame ending in the sliver between the two met the face in neither frame -- the side is now taken on the crossing's
  own plane (`n . d < 0`), so every hit the two-sided cast lists is front or back; the micro's "an end exactly on the
  face is not behind" (1e-5) is left on that plane, where it would reopen a 1e-5 u sliver: an end within it is met that
  frame, at the same point. (2) `segmentHits`' per-polygon box reject (SEGMENT-BODY's) took the points' box, which the
  Newell plane through p0 leaves on a warped polygon (a 0.2 u warp: 0.08 u under every vertex), dropping hits the
  uncached code finds; the box now bounds that plane at the corners (`polyBox`). (2) changes `segmentHits` for every
  caller back to the uncached code's hits (the adaptation's own contract, `segmentCache.test.ts`); `crossing(.., true)`,
  the hull's one-sided test for the throw clearance, is unchanged. LATER NNN (for seat-merge to number): `crossing(..,
  true)` still takes the side by the micro's `frontSides` (`segment.ts` `crossing`, the `frontOnly` line), so the
  sliver of (1) remains for its frame-stepped front-only callers (the walk's segment body, the camera's pass) -- pre-
  existing, not this rule's; the fix is (1)'s, the side on the crossing's own plane.
- **D, open hull edges** (24 in the first run): out of the world with NO face crossed and not met -- the flight left
  through an opening of the hull, which the one-sided rule never touched (the two-sided flight flies it alike). Not
  this rule: the sweep counts them as `open` beside the bar and prints them. LATER NNN (for seat-merge to number): the
  open hull edges the drop sweep's `open` column names (22 on the re-run, throws only: MP1 3, MP51 1, MP71 1, MP72 12, MP83 5) -- whether the original's hull is
  open there too (a capture of a throw at one) or the port's reader drops a face.
The re-run after the fixes (2026-11-25, obfrun on Scotho's host, one file a call; a dev-disc run): no pass-through on any
of the 22 maps (hull, column and void all 0), 22 `open` beside the bar, the material passes (`INVISIBLE_DI`, glass)
counted beside it as before; `grenadeBackFace.disc.test.ts` (the capture's releases, BACKFACE-FAR and the 6159
set-asides) unchanged. Two more counts beside the bar (the same re-run's table, all 22 maps; a dev-disc run): **steep
faces crossed unmet**, 67 (`steepX`, `grenadeDropSweep.ts` `steepCrossed`: a ground face steeper than the wall line,
n_y under `WALL_NY`, crossed from its up side ahead of the contact and not met -- not a floor the mover stands on, so not
the bar's; MP10 33, MP1 10, MP72 8, the rest 16), and **flights with no contact**, 860 (`noContact`: no bounce, impact
or pass within the sweep's 60 frames, still in the world -- the instrument's horizon, not a pass; MP81 725, the rest
135).

The 25 u throw cancel still answers
before the flight (capture C8 of the same record: r0004 cancels between 21 and 20 u from a wall's plane, the release
then ~12 u in front of it), so a throw met head-on is released in front of the face.

Online, a copy started late is flown these frames, not moved along its arc: the room's late hand throw (§6.1, 2.) and,
since LATER 643, every page's copy of another's throw started at the room's age (§6.1, 4.; `GrenadeThrower.startAged`,
one `stepLive` a frame, the step `fly` takes).

### 5.2 The bounce (`HandleBounce` 0x3c8f50)

The material is the table's entry for the polygon's byte (`FUN_002dc1d0`, §5.3). If it is **not LIQUID and its
PENETRATION is under 0.99**:

- `r = v - 2 (v.n) n` (`FUN_00308ef0`, the normal from the intersect record; zero if already resting);
- `v = r x ELASTICITY_COEFF`, and **x 0.75 more on the first bounce** (flag bit 1 of `+4`, set by `SetProjectile`,
  cleared here);
- faster than 10 after it (`10.0 < fVar15`) and not UNDERWATER: the material's hit zAnim plays at the point
  (`FUN_003d22e0` then `FUN_00272bb0`);
- slower than **5** and not already at rest: on PERSON (`DAT_003e14f8`, looked up by name) the damping is undone;
  otherwise, **if the fall was downward before and the new velocity is upward, it stops**: `v = 0`, state 2, `+0xb = 1`;
- the new position is the hit point plus the unit normal x **0.1** (`0x3dcccccd`).

Otherwise (LIQUID, or PENETRATION >= 0.99): `v x= ELASTICITY_COEFF`, and the position is the point plus `v x 0.0001`
(`0x38d1b717`); the search continues along the segment.

No other term touches the velocity: **there is no friction and no rolling**. A grenade on flat ground loses
`1 - e` of its speed at every hop; the hops shorten until one ends under 5 going up. The viewer's normal comes from
the hull polygon; it is turned to face the grenade [reading: the engine's intersect record's normal] -- since
GRENADE-ONE-SIDED (§5.1) a recorded hit already faces it, and only an OT.R140 tunnel CEILING met from behind (a thrown grenade from below) is turned.

**IQ-160 3B (2026-11-24; capture, UNSCORED; r0004, Shadow PC 4, record IQ160-ORIG-PC4; B-46 ruling (a): parity).** M67
full throws' first bounce kept 0.3749-0.3756 of the speed on STONE, 0.2250 on WOOD (square and at 45 degrees), 0.3375 on
ASPHALT (at 45 degrees; no square trial), mirrored within 0.48-1.11 degrees of the ideal mirror (the port's reflection
is the exact mirror; the capture's residual is not attributed), the whole vector scaled -- ELASTICITY_COEFF x 0.75 as above. Pinned in
scene `test/projectile.test.ts` ('B-46 (a)': the port's bounce on its own SOILS records, within 0.005 and 1 degree;
the second bounce without the 0.75).

**Every contact is a hit on the struck node** (LATER 851, 2026-11-10; reading, pending review). Both branches -- the
bounce (answer 1) and the pass (answer 2) -- end by calling the `+0x94` handler of the intersect record's node (`+0x1c`)
when both are set: `handler->vtable[+8](handler, node, intersect, projectile)` (`FUN_003c8f50` D:L319747-319750). A
scene destructible's handler is `FUN_00273a50` (vtable 0x406090 slot +8, research 209): it takes the node's bounds
midpoint (D:L120968-120976) and calls `FUN_003c7490` with the projectile (D:L120978). The projectile is in flight
(state 1, `SetProjectile` D:L320744) or just stopped (2, D:L319683), never the blast's 5 or 6, so the impact branch
runs: the ammo's `ImpactDamage` (`FUN_003d4530`; the M67's, the HE's, the AN-M8's and the Mark141's 0.2, the smoke
rounds' 0.5, the charges' 0) plus the weapon's `Damage_Modifier` (none on these) against the shield (D:L318606-318622),
then `FUN_003c7600`'s range falloff (D:L318737-318760: `Effective_Range` 400, `Maximum_Range` 100000) and x14
(`FUN_003c5950`, D:L318767): **2.8**, then the armour step with `Piercing` 4 (D:L318624-318638). A health-1 shield-0 pane
(Frostfire's `door_slab`, Fish Hook's `wframe`) dies and `breakapane` runs (`FUN_00273a50` D:L120980-120990); an HP-0
block (Fish Hook's planks, Blizzard's windows) dies at any contact. So a frag thrown through a window breaks it as it
passes and flies on; the blast does not wait for it. The port: `gridCast` hands each hit its polygon's collision owner
(`HullHit.owner`), `stepGrenade`'s `bounce` and `pass` events carry it, and the room's `flyFrame` hands every such
contact, in order, to `world.health.hitAt` (`Room.sceneContact`; the thrower scores a death's action points as the
blast's does). Open: `GRENADE_CONTACT_NODE_READING` (which hits carry no node), `GRENADE_CONTACT_RANGE_READING` (where
the projectile's node stands at the call: the frame's start, by `FUN_003c9fb0`'s order -- the contact inside
`FUN_003c9b70`, D:L320162, before the `+0x54` write-back, D:L320059-320061). Not built: a launched round's contact
(`HandleImpact` `FUN_003c8920`) calls the struck node's `+0x94` handler too (D:L319417-319418), and that scene hit is
LATER 872. The page's own copy offline does the same (`viewer/src/grenade.ts`
`contact`); online, and for another's copy, the room applies it (as `explode`'s blast, LATER 102).
The panes' polygons read GLASS through the repository's reader on both maps (`materialsOn` in
`match/test/roomGrenadeContact.test.ts`: Frostfire's `pane1` and Fish Hook's `wglass`, each witness line two GLASS hits).

### 5.3 The materials

The table (`DAT_0044f358`, `DAT_0044f354` entries) is built by `FUN_002dde40` from `READERC.ZAR/materials.rdr`'s
`SOILS`: first `FUN_002de4b0` adds **`UNKNOWN`** (ELASTICITY 0.3) and **`PARTICLE_SYSTEM`** (PENETRATION 1,
VOLUMETRIC), then the 44 SOILS in file order -- so a polygon's material byte `i >= 2` is SOILS entry `i - 2`. The fields
(decomp 181349-181420): `+0x20` OPACITY, `+0x24` PENETRATION, `+0x28` RICOCHET, `+0x2c` ELASTICITY_COEFF, `+0x30`
IMPACT_RADIUS_MOD, `+0x34` STEALTH_FACTOR, `+0x38` FOOT_STEP_OFFSET, `+0x3c` bit 0 VOLUMETRIC, bit 1 LIQUID, bit 2
UNDERWATER; the constructor `FUN_002deb30` defaults PENETRATION and ELASTICITY to 0. **Byte 0** is the map's
default (`DAT_0044f310`, set by `FUN_002ddc30` from a name looked up by `FUN_002de9e0`): the world root's
`DefaultMaterial` (`MP*.ZED`, decomp 217160; `METAL_THICK` on Frostfire). The hull's bytes bear it out: Frostfire's
3,318 polygons are 936 byte 0, 1,357 byte 25 (METAL_THICK), 326 byte 7 (STONE), 242 byte 3 (INVISIBLE_DI)...;
Crossroads' 22 is ASPHALT (1,262) and 19 WOOD_THICK.

What a grenade does on each (ELASTICITY / PENETRATION): STONE, METAL_THICK, PLASTER, CARPET, BARREL 0.5; ASPHALT
0.45; DIRT, WOOD 0.3; GRASS 0.2; SAND, MUD 0.1; SNOW, ICE, GRAVEL, LEAVES 0.15; GLASS_THICK, GLASS_OPAQUE 0.8.
Through it goes only WATER (LIQUID, x0.25) and GLASS (PENETRATION 0.99, x0.8); everything under 0.99 bounces, even
GLASS_MEDIUM (0.985), CAMO_NET and CHAINLINK_FENCE (0.98) and METAL_RAILING (0.95); and it never sees the PENETRATION-1
ones (ACTION, INVISIBLE_DI, ITEM, the `*_VOL` vegetation, PARTICLE_SYSTEM). `SOILS` in `projectile.ts` is tested equal to the file's.

### 5.4 The bounce sounds

`CZANIM.ZAR` holds `grenade_hit_<material>` per surface, each one sound: `.GREN_STONE`, `.GREN_SAND`, `.GREN_DIRT`,
`.GREN_GRAVEL`, `.GREN_GRASS`, `.GREN_ICE`, `.GREN_SNOW` (plus effects), `.GREN_TIN` (metal thin), `.GREN_METAL`
(thick, grate), `.GREN_WOOD`, `.GREN_LEAVES`, `.GREN_WATER` (a ripple, spray), `.GREN_CARPET`, `.GREN_ASPHALT`,
`.GREN_PLASTER` (a puff), `.GREN_GRATING`; person, fabric, leather, barrel, rubber borrow bullet sounds. The event
`bounce` carries `anim: grenade_hit_<material>` and `sound` (faster than 10).

## 6. The fuse

`Timer1` 3 s is set at `SetProjectile` -- **the release** -- and counted down in `PostTick`; `HandleTimers`
detonates at 0 wherever the grenade is, in the air or at rest. There is no cooking: the hold only builds power.
`Timer2` 3.1 s removes it. (reCOM's `CZProjectile` layout agrees: `m_time`, `m_removaltime`,
`zWeapon/zweapon.h:588-660`.)

### 6.1 Online: the room's fuse on the bodies' clock (HOTFIX grenade fuse, 2026-11-02)

*Reading, pending review* (the original's clock is a source read; the room's two constants are network adaptations,
no original). The owner's report online: a player's own M67 bursts on his page, he walks toward it, and the room kills
him about a second **after** the blast he saw. The original has one clock: the projectile tick (`FUN_003c9fb0`, §5.1)
and the bodies run on the same frame's dt, and the blast is judged at the detonation's frame against the bodies as
they stand then (`FUN_005a0e70` D:L459070; the reach D:L459207-459227). The page keeps that: it flies and bursts its
own copy on its wall time (`GrenadeThrower.fly`, release + `Timer1`). The room did not:

- its bodies are credited a stall's wall time (`Room.creditStep`, LOW-12, research 223 §2.2: counted once, at the
  stall's first step), but its flight took one tick a step (`flyGrenades`: `advance(1 / TICK_HZ)`), so a step the server
  loop dropped (`MatchServer.loop` drops a stall past five periods) or a loop slower than 60 steps a second left the fuse
  behind the bodies for good -- 1 s after a 1 s stall;
- a throw that reached it late (its line held) was flown from the room's decision, not from the page's release; the
  rounds and locks are dated back by their command's lateness (`eventClock`), the throw's flight was not.

The room now (`packages/match/src/room.ts`):

1. **Both the fuse and the flight keep wall time.** `flyGrenades` advances the game-frame accumulator by the step's
   credit (`creditStep / TICK_HZ`), not a tick; every projectile it steps -- the hand throws, the launched rounds and
   rockets, the charges (C4's `Timer1`, the claymore's and PMN's held fuses, their proximity), the backblast. Not the
   fuse alone: `PostTick` counts the timers by the dt the flight steps by (§5.1), and the page flies both on its wall
   time, so a fuse ahead of a lagging flight would go off where no page's grenade is. The stall is counted once: the
   steps after a stall's first in one loop callback carry no credit and fly nothing. At most
   `ROOM_FLIGHT_MAX_FRAMES_ADAPTATION` (300 frames: the queue's 10 s, `QUEUE_MAX`) a step.
2. **A late hand throw is flown its own age.** Its fuse runs from the release. 
3. **Every projectile the room creates is flown its own age** (the re-review's gap, Codex, 2026-11-02: a rocket fired
   on the last command of a 1 s stall's burst was flown the step's whole second, including time before it left). Every
   creation site stamps its projectile through one helper (`Room.born`), its age the command it left on
    and whether it was made
   inside a step's credit (`creditOpen`); `flyGrenades` flies it as item 2 flies the throw (`roomBarriers.test.ts`' C4, planted on a command run half a second before, keeps its 6 s). The sites: the hand throw
   (`throwGrenade`); the launched round (`launchRound`, the M203's and the MGL's, decided at its arrival); the rocket
   (`launchRocket`, decided at its command) and its backblast (the rocket's command and age); the turret's launched round
   (`turretLaunch`, the MGL FRAG TURRET's, at its round's command); a charge set down (`placeCharge`: C4 at its command,
   its `Timer1` counted on the flight's frames; the claymore and the PMN at their arrival, the PMN's arming on its fuse);
   and a death's dropped grenade (`deathDrop`), which leaves on no command of its own -- age 0, flown from the step it
   was made in (inside a stall's burst, none of that step's earlier credit); one made while another projectile is
   flown its own age (that projectile's kill, Codex P2 on PR #646) is flown beside it the own frames after its birth,
   then as that projectile is -- not the step's whole credit, time before the death. The Detonator and a chain make no
   projectile (they set `trigger` on one at rest). A healthy room is unchanged: a trace of each kind made in a step and
   between steps (an M67, a LAW HEAT, an M203 FRAG named on a command run and on one still to run, C4), hashed position,
   state and fuse a tick for 3-4 s, matches the base (`main` c15928e75) hash for hash.
4. **The release instant on the wire** (LATER 643, 2026-11-02; *reading, pending review*). The room judges a throw at
   its command's frame , so the page's `throw`
   `seq` already names the release tick: no new field on the throw. The room's `grenade` event (the others' pages; the
   thrower is skipped) gains `age` (additive, `PROTOCOL_VERSION` kept): the throw's age at its decision on the room's
   clock, whole ticks, as the room flies it (`Room.throwAge`, from `dateBack` and `dateBackFrames`, the rule
   `flyGrenades` flies by) -- decided between steps, the date-back alone (the next step's credit is time still to
   come); inside a step, the date-back and that step's credit, or its age alone (`alone`). It is made from the room's
   frame count (`round(frames x TICK_HZ x GAME_FRAME_DT)`), so the page's `round(age / TICK_HZ / GAME_FRAME_DT)` is that
   count exactly (the review's F1: rounding the fractional age to ticks first left the page a frame behind for an age in
   (2k + 1.03, 2k + 1.5) ticks); exact between steps and when flown alone, within a frame inside a step not alone (the
   step's own accumulator can give a frame more or less than its credit rounds to). At most 300 frames
   (`ROOM_FLIGHT_MAX_FRAMES_ADAPTATION`; the review's F3: only past a stall of about 9.5 s can the room fly more, when
   every hand fuse has burst). Absent under a game frame (a healthy throw: a tick's credit), so a healthy room's event
   is as before. Every page starts its copy `age` ticks into its flight (`GrenadeThrower.launchRemote`'s `ageTicks`,
   `startAged`): `round(age / TICK_HZ / GAME_FRAME_DT)` game frames, each the step `fly` takes on the hull
   (`stepLive`: a bounce, a rest, a burst; a PMN's trip), at most `REMOTE_AGE_MAX_FRAMES_ADAPTATION` (the room's own
   300); the page's frame clock is not moved.
   A bounce or a burst on the way is handled as in flight, heard at the copy's start. An older page ignores `age` and
   starts its copy at the event. The thrower's own page is unchanged: it flies its copy from its own release (the
   broadcast skips it). So the room and every page share one release instant; what is left between their blasts is
   each page's line latency (the event's one-way trip, and the thrower's line to the room), filed below.
5. **A refused hand throw, told** (LATER 1407, 2026-11-24; the controller's rulings 1-2; *reading, pending review*;
   an ADAPTATION, the network's). The original never refuses a launched grenade: the thrower's console decides alone
   (each net object is its maker's console's, research 193), and the receivers' create handler (r0004 `FUN_002c3400`
   D4:L172495-172530; r0001 `FUN_002c17b0` D:L163738-163771, registered by `FUN_002c1850` D:L163776-163795) sends nothing
   back -- it fires a local copy, or SKIPS it silently (no net object or data, D:L163753-163754; the shooter not found,
   `FUN_002bd4d0` D:L163757-163758; no weapon in the receiver's view of the shooter's kit, `FUN_005bd030`
   D:L474169-474170; and r0004 only: the copy made only while the game state `*(DAT_004446f8+0x117)` is 3, in play,
   D4:L172522) -- the thrower never told either way (patches-contrib's second read, 2026-11-24);
   every refusal is local and before the launch (the fire gate `FUN_005c0ae0`, the online cap D:L476470-476491; the
   release clearance, research 256 s5), and once `FUN_005c1970` spends it (+0x818 up, +0x1d4 down, D:L477024-477042) and launches it (`FUN_005c5340`,
   D:L477094-477095, D:L477133) nothing takes it back. The
   room's refusals of a released hand throw are the port's, and each is told to the thrower alone by
   the EXISTING `{ type: 'stale', request: 'throw', seq }` (`Room.tellRefusedThrow`; no wire change, the same fields
   `decide`'s stale bound, LATER 206's mount, LATER 929's charges and LATER 503's rockets send). The page (`GrenadeThrower.giveBack` -> `takeBackThrown`) retires its
   OLDEST own copy of that thrown kind with no pid -- in the air or at rest, not gone off; never one `tagOwn` tagged
   (the room took it) -- and refunds the item by its own state, the message carrying no reason: none while its SEAL is
   dead (the room's `not alive`: the original's console spends it either way), none for a copy thrown under an older
   kit (`kitEpoch`, one more at each `refill`, the spawn's), else one as before. Held by match
   `test/roomNetHardening.test.ts` 'LATER 1407' and viewer `test/grenade.test.ts` 'LATER 1407'. Left: a `stale` heard
   after the own spawn never reaches `giveBack` (`net/throwWire.ts` `clearPending` drops the journal at `NetPage`'s
   `ownSpawn` and `resume`), so that copy flies on -- the wiring of a retire-only callback (`ThrowWire` -> `NetPage` ->
   `matchThrow`) is owed.  

Held by `packages/central/test/roomGrenadeFuse.test.ts`: a 1 s stall of the room mid-fuse, and a throw whose line held
it 1 s -- the room's blast 3.017 s after the release in both (was 4.000 s and 4.017 s), B walking at it 180 units out
and unhurt (he was inside and hurt); and a throw named on the first and on the last command of a 250, 500 and 1000 ms
stall's step -- 3.000 s after the release (2.983 s on the last command at 500 and 1000 ms), where the hotfix's first
head flew it 2.767 / 2.767, 2.533 / 2.517 and 2.033 / 2.017 s and the base 3.233 / 3.000, 3.483 / 3.000 and
3.983 / 3.000 s (the review's probe); and a LAW HEAT fired on the first and on the last command of a 1 s stall's step,
an M203 FRAG launched and a C4 planted on its last -- each its own age after that step (0.983 s and about none), the
rocket and the round still at the muzzle, where the three on the last command had flown 0.968 s before item 3; and a
LAW HEAT fired 0.4 s before a 1 s stall step's end killing a thrower mid-throw inside that age -- his dropped M67 flown
only since the death, where before it had flown 0.968 s. LATER 643's cases in the same file: a healthy throw's event carries no `age`; a
throw whose line held it 0.5 s carries about 30; one named on a 500 ms stall step's first command
about 30, on its last none, on a 1000 ms step's first about 60; and (the review's F1) the page's copy at the room's
own frame count, no tolerance, for a line held 0.5 and 1.5 s, the stall cases, and fractional ages (3.2, 12.6, 29.17,
41.4, 59.3 ticks between steps; 3.2, 29.17, 41.4, 57.3 inside a 1000 ms stall's step, flown alone);
`REMOTE_AGE_MAX_FRAMES_ADAPTATION` pinned to `ROOM_FLIGHT_MAX_FRAMES_ADAPTATION`. The page's half:
`packages/viewer/test/grenade.test.ts` 'LATER 643' (a copy told 30 stands where the flight is 15 game frames on, two
bounces off the floor on the way; it bursts 15 game frames (29-31 page frames at 60 Hz) sooner than one told none, at
the same point), `netPageRound.test.ts` (the event's `age` reaches `remoteGrenade`, a malformed one is none). What it
leaves:

- (LATER 643's half 2, filed as LATER 648; CLOSED by LATER 1965, §6.2: online a hand grenade's copy bursts on the
  room's word) every page still bursts its copy on its own fuse: the thrower's at its
  release + `Timer1`, ahead of a room that runs behind by its line's latency, and the others' by the `grenade` event's
  one-way trip after the room's; the page does not hold its burst for the room's blast as it holds C4's
  (`C4_SERVER_DETONATE_GRACE_S_ADAPTATION`);
- the review's F3: for a room stall between 1 and 10 s the flight runs the whole stall in one step so a blast in that step is judged against bodies
  up to the stall less 1 s behind their pages; and the proximity's `origins` (the living bodies' feet, `flyGrenades`)
  are taken once a step and stay fixed across its catch-up frames;
- a launched round, a rocket or a charge set down that reaches the room late (its line held) is not dated back past
  its step's credit (item 3): it runs late by its line's hold, as before the hotfix (the page's `ageTicks` would start a
  launched round's copy too, but the room tells none); the doors, gates, cranes, the world's step, the bomb and the
  round's clock still step a tick a step (LATER 643, left open for these).

### 6.2 Online: every copy follows the room's grenade (LATER 1965, 2026-12-02; reading, pending review)

**Why.** An owner-reported death (R393; Crossroads): a player's
own M67 killed him while his page drew it over a roof. The room flies the authoritative grenade and, since LATER 1619
FIX A, bounces it off the bodies where it holds them now; each page flew its own copy, bounced off the bodies as drawn
(~100 ms in the past), and was never corrected -- the room's broadcast skipped the thrower and the blast carried no
point. In the match the second of three throws (pid 11) passed 2.3 u from a teammate's axis at head height at the top
of his jump; the drawn body stood ~2.5 u lower. Inferred, medium-high (agent-mail pilot/reads/1965-grenade-design.md
s7; the re-fly since done, §6.3).

**The original** (a fresh read at the source, r0001 with the r0004 twins compared, and re-read by the 2026-12-02 review;
research 193 s2.3, s2.4, s4.3, s12 (a); research 206 s1 row 23):
- A grenade is a net object (GrenadeState / KProjectileObject, 0x24 bytes) OWNED BY THE THROWER's console. The owner
  packs its live projectile every PostTick (`FUN_002c1420` D:L163600-163640; r0004 0x002c3070 D4:L172355-172401,
  unchanged): the position from +0x48, the velocity from +0x60 (so 193's BELIEVED second vec3 is the velocity: a
  reading), the state = max(report, stored).
- The DME sends a field when its interval has run and its change test passes against the last value sent
  (`FUN_0061a488` D:L526642-526706). The fields register through the selectors `FUN_002bd060` / `FUN_002bd020` / `FUN_002bd0a0`
  (`FUN_002c1850` D:L163785-163790), which pick by `ComeFromLan` (`FUN_003045b0`; D:L161503-161556, D:L80988-80994): ONLINE
  the position 0x440d30 (a vec3 distance past 5.0, at most every 50 ms), the velocity 0x440d40 (past 0.1, at most every
  50 ms), the state 0x440d20 (on any change, every pass); the LAN set 0x440dd0 / 0x440de0 / 0x440dc0 is 100 / 100 /
  50 ms; a field's interval has run when last + interval < now, strictly (D:L526672-526674). The values are the static initialiser's at 0x400400 (r0001), decoded by the review; r0004's online records
  0x44d750 / 0x44d760 / 0x44d740 hold 50 / 50 / 0 ms, its LAN set 0x44d7f0 / 0x44d800 / 0x44d7e0 100 / 100 / 50 ms.
  (Draft 1 of this section cited the LAN set as online: corrected.)
- Every other console flies its own copy on its own physics (PreTick, no online gate) but online never goes off on its
  fuse (`FUN_003c99a0` D:L319885-319886) or on impact (`FUN_003c8920` D:L319477-319478), never sets itself at rest
  after a bounce (`FUN_003c8f50` D:L319680-319684: the velocity is zeroed ungated, only the state write is gated) and
  never removes itself (`FUN_003c9fb0` D:L320113-320116): each is gated on the owner's bits.
- Each update OVERWRITES the fields it carries on the copy as it stands (`FUN_002c16a0` D:L163703-163735; r0004 0x002c32f0
  D4:L172458-172492, unchanged): the position to both frame positions (`FUN_003c70e0`), the velocity (`FUN_003c7060`;
  an exact zero puts a flying copy at rest), then the state (`FUN_003c6f60` D:L318419-318439): 2 = burst now, at the
  copy's (just overwritten) position. The owner's come-to-rest reaches the copies as the velocity's exact zero, under the
  velocity's own test. r0004 differs in one place: the create fires the copy only in the game's major state 3 (play).

**The port** (R400, the main controller's ruling: A(ii)). The room is the owner (as MINES-ROOM moved the trip, research
235 s8), so every page's copy -- the thrower's own included -- is a non-owner copy:
- The room (`match/src/room.ts` `ownerUpdates`, `GRENADE_SEND_POLICY_READING`) tells every page, the thrower's
  included, `projectile {pid, frame, pos?, velocity?}` for each flying or resting HAND grenade by the online policy above (a
  come-to-rest as the velocity's exact zero, under the velocity's test), and the burst (`flyFrame`, `state: 'detonated'`)
  with its point at once (the state field, every pass). `frame` is the room's flight frame count.
- The page (`viewer/src/grenadeCore.ts` `correct`, `followsRoom`, `keepFrame`) keeps its hand grenade copy's whole state at
  each of its last frames (at most `REMOTE_AGE_MAX_FRAMES_ADAPTATION` + 1). On an update it takes ITS OWN state at the room's
  frame -- the bounces, the first bounce, the age, the fuse, the removal, the tumble with it -- overwrites the fields the
  room sent (the original's overwrite; a state 'rest' sent alone is an exact-zero velocity), and flies that on to its own
  frame (`GRENADE_CORRECT_REFLY_ADAPTATION`, ours: the thrower's copy runs ahead of the room by his line latency, so the
  original's overwrite as it arrives would pull it back along its arc at each update). A frame older than those kept, or
  ahead of the copy, is overwritten in place with no re-fly. 'detonated' bursts it at the room's point.
- The copy's fuse is held for the room's word only once the room has told it an update (`Live.roomTold`) and only where
  its source says `roomOwnsGrenades` (the main page's `matchThrow.ts`): a room build that tells none, or a recording
  made before it (`replay/replayClient.ts` plays a recording's events forward; `replay/fold.ts` classes `projectile`
  transient), leaves the copy its own fuse; so does the frozen Xbox page (`xboxPrototype/walkingGrenades.ts`, no
  `roomOwnsGrenades` and no `correct` wiring: its owner's fork, left as it is, its copies bursting on their own fuse as
  before). A copy told once whose room then goes quiet (a lost line) keeps holding, as the original's non-owner copy never
  removes itself; the rejoin hydrates anew.
- KNOWN COST (told to the owner, a playtest note): the thrower sees his own burst later than before, by his line
  latency; his grenade may jump once onto the room's path when the room met something his page did not.
- LEFT: the launched rounds, rockets and charges are not told (the original's object for them is not read); the
  copy's own come-to-rest is kept (the original's copy leaves the state to the owner; the room's exact zero overwrites
  it, and a pos-only update re-flown from a frame before it rests it again by its own physics); the re-fly plays no
  event but the rest, so a bounce the copy reaches only by a correction (the room's body bounce its page never drew --
  the reported death's case) is not heard and its contact is not run on the page; a copy that joins already at rest (a
  joiner, a rejoin) is told nothing until the burst (its position and velocity no longer change), so it keeps its own
  fuse as before 1965 and the room's later burst finds it gone; a rest told as the velocity's zero carries no position
  when the grenade moved under 5.0 since the last sent (the original's own policy), so a parted copy may rest up to
  0.5 m off the room's until the burst brings the point; the additive event is v0.4.36's protocol step.
- Tests: `packages/match/test/roomGrenadeOwnerUpdates.test.ts` (the bounce to every page within 50 ms; the online policy's
  50 ms, not 100, and 5.0; one exact-zero rest with no state; the burst with the room's point to all),
  `packages/viewer/test/grenadeFollowsRoom.test.ts` (an agreeing copy unmoved, across its first bounce and told twice, its
  bounces and timers kept; a parted copy on the room's path; a velocity-only and a position-only update from the copy's
  own frame; a state-only rest; no own burst once told, the burst at the room's point; the thrower's own once named; an
  untold copy, the Xbox page and offline keep the fuse; an unknown pid), `netPageRoomGrenades.test.ts` (the dispatch),
  `replayFold.test.ts` (the kind classed).

### 6.3 The bodies a thrown grenade meets: the thrower's picture (LATER 2000, 2026-12-03; a network adaptation, pending review)

**Why.** LATER 1965 (§6.2) makes every page follow the room's grenade; the room still met the other bodies at its present,
while the thrower's page draws them about 100 ms and the line's latency in the past. A grenade that cleared a teammate on
the thrower's screen could turn back off them in the room and kill the thrower. In the original the thrower's console owns and flies
its own grenade (research 193 s2.3, s4.3). That it meets the other bodies where that console has them, hence as it draws
them, is an inference from that ownership: not read in the code, and no capture shows it.

**The port.** The room (`match/src/room.ts` `throwSeen`, `seenTick`, `bodyCast`) meets each other body where the thrower's page drew it on the same frame of the flight.
The room still decides; the contact deals no damage, and the blast is judged on the bodies' present, unchanged. A death's drop and a launched round or rocket meet the present, as before. The
cost: on the struck or passed body's own screen a grenade can pass through, or bounce off where it stood a moment before.

**Evidence** (a re-fly, not a capture of the original): the throw on Crossroads, through the room's
own flight on MP72's hull with the recorded bodies posed. No tick named: it turns back off the jumping teammate 2 ticks after the throw
and bursts 18 u from the thrower 180 ticks after it (the recorded death: 178). The bodies 6 to 12 ticks back: it clears them and bursts 679 u away
(`D:/s2u-records/kill-1965/refly-8b/roomfly.mjs`, its output `roomfly-output-2026-12-03.txt` beside it, on the owner's host).
Held by match `test/roomGrenadeSeenBodies.test.ts` and viewer `test/throwWire.test.ts`.

### 6.4 r0004: a remote grenade is made only in play, major state 3 (lead L117, brief A04, 2026-12-19; reading, pending review)

*Reading, pending review* (a source read of the r0004 export "D4" beside r0001's "D"; no capture; nothing built). Filed
here, beside §6.1 item 5 and §6.2, because it is a rule of the online grenade's copy; the major state's own readings
stay where they are (research 203 §5, 166 §3, 191, 214 §6, 315) and are cited, not moved. r0004 is the specification
(OT.R97); r0001's behaviour is recorded as superseded.

**Q1. What the test guards.** The create callback of the grenade's net object (GrenadeState / KProjectileObject),
registered with its update and two more callbacks by r0004 `FUN_002c34c0` (D4:L172553; r0001 `FUN_002c1850`
D:L163785-163790). r0004 `FUN_002c3400` (D4:L172497-172530) does as r0001's `FUN_002c17b0` (D:L163740-163771) up to the
fire: it looks the object up, clears the copy's projectile handle and thrower slots (D4:L172512-172513), resolves the
thrower (`FUN_002bf110`, D4:L172514; r0001 `FUN_002bd4d0`) and takes the launch's position and velocity off the object's
data (D4:L172516-172521). Only then the test: the game object's major state byte (`DAT_004446f8` + 0x117; r0001's
+0x113) against 3 (D4:L172522). Inside it, and only inside it, the thrower is recorded and the copy fired through the
thrower's kit (`FUN_005c3be0` at kit +0x5e0, D4:L172523-172525; r0001 D:L163765-163767, unconditional). Outside it the
function returns (void) with both slots left zero. Nothing is kept for later: the update callback (r0004 0x002c32f0,
D4:L172458-172492) acts only when the projectile handle and the thrower slot are both set (D4:L172473-172474), so its
position, velocity and state updates (§6.2) find nothing and make nothing; no other path re-runs the create (the create
runs once per net object; the other two callbacks, 0x2c32c0 and 0x2c3230, were not read). **A grenade whose net object
reaches a console outside state 3 is lost for good on that console** -- including one thrown just before the state
turns 3 there. r0001 (superseded, OT.R97): made in any state.

**Q2. The thrower's own console, and who decides the damage.** The rule is the RECEIVING console's: the create
callback runs only for a net object another console made; the thrower's own grenade is his kit's projectile, launched
by the kit tick (r0001 `FUN_005c1970` -> `FUN_005c5340`, §6.1 item 5) and never passes through it. CanThrowGrenade
(r0004 `FUN_005a3350`, D4:L498362-498393) tests the body's alive bit (+0xe1), two kit queries (`FUN_005ad9f0`,
`FUN_005adae0`), a body flag (+0x105e) and the body state 6 -- not the major state. A search of the whole D4 export for
the byte +0x117 finds its readers only in the game's net and state code (0x1f5e70, 0x223680, 0x223970, 0x2a8c40-0x2ab990,
0x2bcf70-0x2c61d0, 0x2d4280, 0x2d4790, 0x30c6c0, 0x311470, 0x320b20, 0x3212e0) and none in the kit or the controller
(0x59xxxx-0x5cxxxx): no DIRECT state test on the local throw. An indirect one (a flag set from the state that freezes
the controls) is not excluded by that search and was not read. So far as read: outside state 3 the thrower's console
throws, flies and bursts its own grenade, and no other console makes it. Who it can hurt: in MP each console resolves
the blast on its own SEAL alone (`FUN_005ac070` D:L464806-464850, §12's table, "who is reached") -- the victim's console
decides -- and a console that made no copy resolves no blast; so outside state 3 such a grenade can hurt only its
thrower (a reading by composition, not traced running).

**Q3. The major state and the port's phases.** The values (research 203 §5, from the same enum; D:L55633,
D:L150662-150665): 0 none, 1 lobby, 2 load, 3 in play, 4 round over, 5 new round, 6 game over. The r0004 writers: the
setter `FUN_002a8c40` (D4:L157633-157636); 0 at the object's init and reset (`FUN_002a8da0` D4:L157733, `FUN_002a8e80`
D4:L157790, `FUN_002ab990` D4:L159384, `FUN_002c2290` D4:L171930); 1, the lobby (`FUN_0027dc00` D4:L132653,
`FUN_002baca0` D4:L168057); 2, the launch and the load (`FUN_002c5960` D4:L174158, `FUN_001f5e70` D4:L60747,
`FUN_001f6660` D4:L60978); **3, written by the host alone at the level's start** (`FUN_002a94f0` D4:L158053-158055, under
the host byte `DAT_0045d480`; r0001 `FUN_002a7d40` D:L149762: the core state's init, which starts the round, research
166 §3); 4 or 6 by the host when its 3.0 s wait after the round's end runs out (`FUN_002ab5d0` D4:L159200-159232; r0001
`FUN_002a9b30` D:L150629-150668); 5, the new round, by the host (`FUN_00281350` D4:L134688, `FUN_00282d80` D4:L135730). A
client takes the host's value from the game object's packed byte (`FUN_002c2440` D4:L172099), so its own state turns 3
(and leaves 3) a line's latency after the host's.

| port phase (`match/src/room.ts` `RoundState`, `wirePhase`) | original major state | cite | settled? |
|---|---|---|---|
| `'waiting'`, no `launchAt`, no `hold` (a classic room before both sides are seated; a dedicated room's walk) | 1, the lobby -- but the original has NO body in its lobby; the port's walk there is `CLASSIC_WAITING_PLACEHOLDER` ("owed: the game lobby in its place", research 101) | lobby writers above; research 159 §9.1 (state 1 the lobby, D:L165373-165386) | **NO**: the state is 1, but what a body that the original never has in state 1 stands for is no reading |
| `'waiting'` with `launchAt` (the owner's launch countdown, `OWNER_LAUNCH_COUNTDOWN_S`) | 1 (the lobby's `CountDown`; `check_loop` waits for 2, research 165) | research 165 R165.9; 128 | **NO**, as above: a body in the countdown is the same placeholder |
| `'waiting'` with `hold` (the welcome's `'loading'`; ONL-18b's barrier and ROUND1-COUNT's 0.5 s) | 2 (the load; the host's 0.5 s count runs before the core state writes 3) | `FUN_001f5e70` D4:L60747; research 166 §3, 221 | yes; no body is alive there (`roomLateSeatLoad.test.ts`: a seat awaiting its load has no actor, its throw refused 'not alive') |
| `'play'` | 3 | `FUN_002a94f0` D4:L158055 | yes |
| `'expired'` (TIME EXPIRED, the world on until `resultAt`) | 3 (the timeout's end state is turned to 4/6 only 3.0 s after it) | `FUN_002ab5d0` D4:L159200-159232; research 191 (`FUN_002aa490`'s valves) | yes, the state; whether the room's `resultAt` hold equals the original's window is not this read's |
| `'decided'` (a side eliminated, the bomb, a rescue) | 3 through the hold | match `src/bomb.ts` `DECIDED_HOLD_BOMB_READING` (research 214 §6) | yes (a reading, pending review there) |
| `'over'` (the results; the next round's start) | 4 or 6, then 5 at the new round | `FUN_002ab5d0`; `FUN_00281350`, `FUN_00282d80` | yes; the room already refuses there |

**Q4. In the port.** A throw IS taken outside the phases that stand for 3: the classic waiting room's bodies are alive
and armed (`central/test/room.test.ts` 'the countdown: a side emptied during it' -- "the waiting room's walk goes on";
'a frag thrown in the countdown is cleared at the round's start': the room flies it and `ROUND_START_PROJECTILES_READING`
clears it at round 1), and the room broadcasts it as a `grenade` to every other page. The page draws it: viewer `src/netPage.ts`'s `'grenade'` case (:3565 on) and the welcome's projectiles
(`joinSinks`' `projectile`, :2743 on) start a copy with no state test. No test holds a throw in `'waiting'` from the other pages' side either way.
A throw in the load hold cannot be made (no body). So the r0004 rule changes the port only in the waiting room and the
countdown -- the two placeholder lines -- and at the 3 -> 4 edge, which the port has no counterpart for (one state for
every seat; the original's clients turn 4 a latency apart).

**Why no build (phase 2 stopped).** (1) The table's two `'waiting'` lines are not settled by a reading: the original's
major state there is 1, but the port's living body in it is a placeholder with no original, so which rule a grenade
thrown in it follows is the waiting room's own question (CLASSIC_WAITING_PLACEHOLDER's, the game lobby owed in its
place), not this lead's. (2) Q2 says the r0004 rule is the RECEIVER's: the thrower keeps, flies and bursts his own
grenade, and only he can be hurt by it. The room's equivalent is to fly the throw for the thrower, tell no other page
and hurt no other body -- the broadcast and the blast's targets -- which is not the phase test at the top of
`throwGrenade`; refusing there (as `'over'` does) would retire and refund the thrower's own copy (§6.1 item 5), which the
original never does. (3) Whether a placed charge (C4, claymore, PMN) and a launched round go through this same net
object and callback is not read (§6.2, "LEFT": their object is not read), so `placeCharge` and `launchRound` have no
reading under this lead. (4) The thrower's own console: no direct test found (Q2); an indirect one is not excluded.

**What would settle it.** The lead's capture: on r0004 online, a grenade thrown in the waiting room (if the original's
lobby ever has a body -- it is believed not to) and one thrown during the 3.0 s after a round's end on a client whose
state has turned 4 before the thrower's, read on the other console whether it is drawn and whether it hurts. A read of
the controller's pre-tick for an indirect state gate, and of the launched round's and the charge's net objects (their
create callbacks). Until then the port keeps r0001's behaviour in the waiting room, recorded here as the deviation: the
others' pages draw, and the room's blast reaches, a grenade thrown in `'waiting'`. The port comments that say the
original "never refuses a launched grenade" (§6.1 item 5 above; match `src/room.ts` near `tellRefusedThrow`,
`test/roomNetHardening.test.ts`, viewer `test/grenade.test.ts`, per lead L117) hold for the thrower's console at r0004
too (it is never refused); their receiver half holds at r0001 only. Not changed here.

## 7. The explosion

### 7.1 The damage (`CZProjectile::GetDamage`, 0x3c7600, decomp 318700-318760)

For an exploded projectile (states 5, 6): `damage = ammo+0x18 (Explosion_Damage) + weapon+0x64`; `r = distance /
ammo+0x1c (Explosion_Radius)`; `r > 1` -> 0; `r > 0.5` -> `damage x (1 - (r - 0.5) x 2)`; else full. For the M67:
10 out to 75 units, 5 at 112.5, 0 at 150. (`weapon+0x64` is a key not in the M67's record; 0.) The query is a sphere
of the explosion radius registered at the point in `PreTick` state 3 (`FUN_0031dc90` with `FUN_003d4500(ammo)`).
The page's own `explode` event carries the damage at the player's feet for its looks; the damage itself is the room's
(the match server's, and offline the same room in the page): section 12.

**A hit after death (LATER 1707's parity half, 2026-11-28, seat-kill; reading, pending review; atlas-parity w-frag-50u, sha256 7f1bd167...8d06):** r0004's part-damage applier `FUN_005ab3a0` (D4:L502504-502583; the r0001 twin `FUN_005a5830` D:L461469-461547) has no "already dead" return, and its BODY case runs only while BODY is above 0 (D4:L502530). Its fragment and pellet loops do not stop at death (D4:L500582-500600, D4:L505771-505790), so a fragment or pellet on a dead body still writes. The kill and its credit are the first lethal hit's; the death's cause and clip are the LAST hit's part: a volley's last pellet (`FUN_005ab040` after the loops, D4:L500602-500604, D4:L505793-505795; the fresh review's F1, 2026-11-28) and a blast's last fragment (D4:L500312), as `volleyHit`'s own note and research 216 (PF.R21) have it. So a volley whose first pellet kills on the HEAD and whose last strikes a leg is a plain bullet death, not a headshot: shotgun headshot counts change (a patch-notes line). The port follows at every site: viewer `net/damage.ts` `applyHit` (it returns whether THIS hit killed), and match `room.ts`'s hostage volley (`hostageBulletHit`) and player volley (`volleyHit`, the CPS deathless copy alike). Tests: viewer `hitAfterDeath`, match `roomHostagePelletsAfterDeath` and `roomPlayerPelletsAfterDeath` (each red at its parent). `resolveBlast` reports the last fragment's part, as the original does (D4:L500312; with cause 4 it names nothing more). A browser adaptation beside it (the review F3, the controller's ruling): the room's damage observer counts only the health removed while the victim lived (`Health.atDeath`, set by the killing hit; `Room.combat`), so a kill's figure does not grow with the hits after it; and a hit on a body already dead before it books nothing (no last hurt, no observer, no damage-board row: `damagePoints` would book the bar left; the controller's correction, from seat-dmg). Named (the fresh re-check, 2026-11-28): FF1, `FUN_005a7660` makes a SECOND `FUN_005ab040(actor, the packet's part, 5)` after the pellet branch (about D4:L500629 / D4:L500647); the cause cannot change, but whether it re-picks the death clip from the ray's part is UNREAD (a read owed). FF2, the playtest combat report's healthAfter / damageApplied / totalBodyPartHealthChange (`combatHealth.ts`) still show the parts the after-death hits wrote: an instrument, named, not capped. Owed: FRAG-PARTS-50U-r0004 (agent-mail SHADOW-IDLE-QUEUE IQ-242, via TWO-INSTANCE G1), which would score this reading on the original. The change moves no P(dead) at 50 u (LATER 1707's death rate stays open).

### 7.2 The picture: the zAnim `frag_grenade` (`RUN/CZANIM.ZAR`, the set `common`)

`frag_grenade` calls `FRAG_sparks`, `dust_explode_long`, `light_flash_large`, `bsmoke_explode_large`,
`dust_ground_roll` and plays `.GREN_MED`. Per material there are `frag_grenade_<material>` variants (stone: a flash
and `firepuffStone` with `explosion2.tif`; dirt, grass: dirt thrown up; snow: snow puffs; underwater: `.EXP_WTR` and a
water column), most calling `frag_grenade` or `frag_grenade_stone`.

The particle emitters are set-0 command 0x27 (~300 bytes each), **not decoded field by field**. Read from the floats
that stand out (the viewer's `EXPLOSION_READING`, labelled a reading):

| part | bitmaps (`ALPH_TXR.ZED`) | velocity x / y / z | size | life | grey |
|---|---|---|---|---|---|
| `light_flash_large` (command 0x32) | -- | -- | radius 100 -> 190 | 0.5 s | (214.2, 242.25, 216.75), 64 |
| `bsmoke_explode_large` fire | `explosion2.tif` | +-70 / 0..240 / +-70 | 8-10 | -- | -- |
| its `GreyDustCloudUp`, `BlackDustCloudUp` | `effect_dustpuff01.tif` | -40..40 / 50..100 | 10-12 | 6.5-7.5, 9.5-10.5 | 0.5 -> 0.2 |
| `dust_explode_long` | `effect_dustcloud.tif` | +-15 | 5-10 | 6.5-9.5 | 0.6 |
| `FRAG_sparks` `spark_streak` | `effect_spark01.tif` | +-200 / 110..180 / +-200, pulled by (-560, -1000, -560) | 0.5-0.8 | 0.63-0.65 | -- |
| `dust_ground_roll` `DustRoll` | `cloudpuff01.tif` | +-140 along the ground | 12-15 | 2.6-3.0 | 0.4 |

The flash is a light in the game; the world's materials take no three.js light, so the viewer draws a glow a fifth
of the radius across instead [placeholder].

### 7.3 The scorch: `decals.rdr` `GRENADE_BLAST`

`grenade_mark.tif` (`EFFE_TXR.ZED`) per material, `MIN_SIZE`-`MAX_SIZE` across: SAND 30-50; DIRT, STONE 20.2-30.9;
SNOW, METAL_THICK, METAL_THIN, WOOD_THICK 10.2-20.9; WOOD_THIN, ASPHALT 10.2-16; GLASS 10-13. The viewer lays one
under a grenade that went off at rest (STONE's size for an unlisted material). Its colour: a `FUN_003139e0` decal like a bullet mark (`FUN_003d0ba0`, the permanent pool), so the GS
modulates its texel by the vertex colour of the world triangles under it (research 89 §13, `FUN_003b3ab0` /
`FUN_003beca0`). The viewer draws it with the marks' material (`markMaterial`: texel x vertex colour, brightened) and
paints its corners with `surfaceShade`'s colour straight down under the blast (the 4.8-unit window), asking again each
frame while the ground there is not drawn yet (`GrenadeThrower.setShade`, `stats().scorchShade`).

**The placement (traced 2026-09-29).** `FUN_003c7af0` (decomp 318876, the explosion's damage query, when
`Explosion_Radius` > 0) probes a vertical column at the blast's x and z, `FUN_0031df50(10.0, world, pos)` (a type-2
`DiIntersect`, research 23 §1.3), and `FUN_002d4c20` takes the **highest** candidate whose y is no more than **10**
over the blast's (no floor below). That candidate record -- `point, t, normal, node` -- is `FUN_003d0ba0`'s `param_3`:
the decal set by the candidate surface's material (`FUN_002dc1d0`, the record's `+0xc0` table), the square centred on
the candidate's point, framed along its normal negated (323891, `FUN_00307810`), the node its walk. So the scorch lies
flat on the ground under the blast whatever the slope, as a bullet mark lies on its wall (research 89 §15). The viewer
(`GrenadeThrower.groundUnder`) casts the throw's hull from 10 over the blast to 10 under it, takes the first solid
hit, and frames the clipped scorch on its point along its normal negated; its random turn about the normal is kept
[reading: `FUN_00307810` takes none]. Straight down, as before, Desert Glory's `g157` hillside (39.9 degrees at z
1700) dropped every scorch whole at the 4.8 test (`viewer/test/grenadeScorchSlope.test.ts`). Not followed: the game
marks under a blast in the air too (the column has no floor) and takes the probed surface's material for the size;
the viewer still marks at rest only, sized by the material it lay on.

## 8. The model and the hold

`WEAP_GEO.ZED`'s `grenade` (every map carries it with the weapons, research 79 §2's form): 81 vertices, 82 triangles,
`G11b.tif` and `m79.tif`, bbox (-0.60, -0.80, -0.52)-(0.67, 1.03, 0.52). `character.rdr`'s `body_items` list a
`grenade` attachment part beside `rifle` and `pistol` (research 78 §3.1); the skeleton's hands are `rhand` (17) and
`lhand` (24). The throw clips animate the held item's node `rifle` under `rhand` (`seal_throwgrenade` and the rest
carry a `rifle` track; the crouched and prone ones SOCOM 1's `weapon`), so the viewer hangs the grenade on that node
(`Play.heldNode`, the weapon workstream's `rifle` node) while it is up -- the rifle stowed -- and it rides the hand
through the clip. The release point is the **posed** right hand's (2, 0, 0) (`Play.partPoint('rhand', ...)`; the left
hand's for the left lean), carried into the actor frame for `throwVelocity`: standing, about 23 over the feet at the
release frame, against the table's 19.35. Without a posed body the table's point stands in (`HAND_PLACEHOLDER` for the
hold).

The HE (`HEgrenade`: 56 vertices, 50 triangles, `HEgrenade.tif`, `smoke_grenade02.tif`) is decoded beside it.

### 8.1 The equipment's hand pass (2026-10-07, the owner's playtest of 2026-10-06)

The owner: "We appear to be missing animations for equipment ... grenades and mines and claymores etc, do the same pass
for animations relating to those as we have accurately done for mainhand and offhand." The method is the swap's
(research 211): read which type the original pushes and which hand it plays in, then pin each clip to the disc. All
readings, **pending review** (the author's; not re-read by a second reader yet).

1. **The firearm stays in the hand while an item is up.** `FUN_005a64c0` from a firearm (class 1 or 2) to an item (class
   3: the hand grenades 0x79, the charges 0x97) or class 0 (the Detonator) takes the `bVar6` branch: the body's 0.3 s
   snapshot cross-fade and nothing else -- no re-parent, `+0xf79` unchanged (D:L461887-461920); the branch that stores
   the target class in `+0xf79` (D:L462010) is reached only for class 1 or 2 (`bVar6` is false only then). Measured on `MOTION_P.ZAR` (the `rifle` / `weapon` node in the posed
   clip's frame): in `seal_crouch_throwgrenade` the `weapon` node keeps the left hand at (-1.1, -0.2, -0.6) in its frame
   on every key while the right hand travels 7 units -- the rifle passes into the left hand; in the standing throw, the
   toss, `seal_place_claymore` and `seal_put_onwall` the `rifle` node leaves the right hand by 4-7 units mid-clip and
   is back on its grip (-1.2, -0.2, 0.4) at the end, as `seal_stand`'s (-1.3, -0.2, 0.2). The clips carry the firearm
   apart from the throwing hand: the port's stow (the rifle hidden, the grenade on the `rifle` node) put the grenade in
   the left hand through the crouched throw. Now `./matchThrow` stows only for the launcher.
2. **The item rides a `grenade` node under `rhand`.** `FUN_00553290` (D:L419019-419052) builds the body's attachment
   nodes: class 3 is a node named `grenade` (0x65c4a8) under body `+0x300` (`rhand`; research 80's offsets), class 2
   `pistol` and class 1 `rifle` under the hand or their carry. No clip has a `grenade` track: the node sits at the
   hand's origin (`ITEM_NODE`, `Play.itemNode`; its local matrix `ITEM_NODE_LOCAL_READING`). Open: `FUN_005c6980`
   (D:L479740-479760, called from `FUN_005c50b0` at the take-up, D:L478994) looks a node up by the name `aimnodes` and
   adds a kit model to it; which model and for how long is not traced.
3. **The pistol's versions.** `FUN_00588bc0` pushes every one-shot through the hand pass (D:L446077); `FUN_005e1cf0`
   registers each throw and placing type's pair (D:L494720-494721, 494735, 494741, 494747-494752, 494772; D:L494718-494719
   are the prone peeks'): `Throw grenade` -> `Pistol throw grenade`
   (`seal_p_throwgrenade`), `Toss grenade` -> `Pistol toss grenade` (`seal_p_tossgrenade`, playback 2.0), the two lean
   tosses -> `seal_p_toss_rlean` / `seal_p_toss_llean`, `Place claymore` -> `seal_p_place_claymore`, type 0x3e `Put on
   wall` -> 0x83 `Pistol put on wall` (`seal_p_put_onwall`; the ELF's type table at 0x661060). **Which pair is taken
   (LATER 1442; reading, pending review):** with the sidearm in the hand (`+0xf79` 2) `FUN_0058c960` (D:L448200 on;
   r0004 the hand pass 0x592050 -> 0x591f10) takes the pair only where `FUN_005e3ac0` (D:L495755-495768; r0004 0x591fec
   -> 0x5eb290 / 0x5eb2c8) finds byte +5 bit 1 of the type's anim-set record, and the fixed list that sets that bit
   (`FUN_005e0690` D:L494815-494950; r0004 0x5e89a0-0x5e9154) holds, among the throw and placing types, only `Peek
   right toss` and `Peek left toss` (D:L494910-494919, `DAT_003deb20` / `DAT_003deb30`, named at D:L495211 / D:L495213).
   So only the lean tosses play the pistol's clip; the standing throw and toss, the crouched and prone throws, the
   claymore's placing and C4's plant keep the rifle's. Captures of the original (unscored): ZOOMF1-PC2 and ZOOMF1B-PC2,
   no `Pistol throw grenade` in 24 throws (standing 49, crouched 243); WFEEL-C7-PC2, the peek tosses switch (240 /
   241). The placings are not captured (the reading alone). `FUN_005802b0` times the release on the pushed motion
   (the pistol toss's record would let go at 0.69 x 2.0 x 29/30 = 1.334 s, but it is not played: the sidearm's toss is
   the rifle's, 1.067 s); `GetThrowAnim`'s fraction and hand point stand. `@s2u/scene` `PISTOL_HAND_ANIMS` (the pairs,
   records), `PISTOL_HAND_SWAP_CLIPS` (the two taken), `handAnim`. Three of the pistol clips are upper-body only (16,
   15 and 16 parts): the layer lays the parts a pistol one-shot carries (`PISTOL_ONESHOT_PARTS_READING`). *Was: every
   registered pair taken where the Seal anim set held the pistol type, so the sidearm's standing throw and toss, the
   claymore and C4 played the pistol's clips, the toss let go at 1.334 s.*
4. **C4's own clip.** `FUN_005be9a0`'s C4 branch (type -0x69) pushes action 0x3e, `Put on wall` (D:L475420), with the
   charge down at its trigger phase 0.45 (D:L475444): `seal_put_onwall`, 42 keys, playback 2.5, `NoInterrupt ()` bare.
   The claymore (-0x67), the PMN (-0x62) and types -0x68, -0x66 push `Place claymore` (D:L475322, 475354, 475371,
   475481): the PMN's clip was right. The port played the claymore's clip for C4 (research 210 s9's owed item).
5. **The others see them.** SOCOM II's remote console runs the owner's weapon state (research 193 s4.1, offset 0x7e) and
   pushes the clip itself; the port's room carries the mover's hold instead: the hold's `HOLD_CODES` index in
   `BodyState.flags` bits 11-14 (`BODY_HOLD_SHIFT`, additive, the version kept), and the others' bodies start the
   throw's or the placing's clip when it appears (`ThrowPose.follow`, `./remotePlayers`) -- the pistol's version when
   that body holds the sidearm. A reload's hold starts nothing there.
6. **The mover's holds.** Three codes appended, the first twelve unchanged: `seal_put_onwall` (its root's 1.8 along
   z), `seal_p_tossgrenade` (2.0, `NoInterrupt` 0.8) and `seal_p_put_onwall` (no root: in place). The pistol's other
   versions hold on their rifle type's code: the same playback, keys, `NoInterrupt` and travel on the disc
   (`test/equipmentAnim.test.ts`). The four bits are now full (15 codes).

Not done in this pass (the report's scope items): the others' item model in the hand, the remote throw's grunt
(`throw_whoosh` on another body), the first person (the page's own body is not drawn there; SOCOM II draws no hands),
the Detonator's own node, `Return throw grenade` / `Kick grenade` (no player path found), the mines' arming.

## 9. What the viewer does, and asks

### 9.1 How SOCOM II selects a grenade

`READERC.ZAR/controller.rdr`'s `ControllerConfigs` `Default` (and `Reverse`) bind **L1 `SwapWeapon1`, L2
`SwapWeapon2`, R2 `Inventory`**, R1 `Fire`, X `Action`, Square `Jump`, Circle `TeamCommand`, Select `TACMAP`, L3
`FireMode`, R3 `Reload`. The digital results are indexed in the order of the name table at 0x3f2bdc (0 `Action`, 1
`AimMode`, 2 `Fire`, 3 `FireMode`, 4 `Inventory`, 5 `Jump`, 6 `Reload`, 7/8 the strafes, 9 `SwapWeapon1`, 10
`SwapWeapon2`, 11 `TeamCommand`, 12 `TACMAP`); `FUN_002c64e0(result, pad)` answers a result's button state through
the config's byte at `+0x12 + result`.

- **L1 / L2** (the player update `FUN_00594cf0`, 0x595728 and 0x5957d4): a press of result 9 or 10 takes the kit slot
  the controller keeps at `+0x224` (L1) or `+0x228` (L2) -- `FUN_005bdc30` (the slot holds an item), `FUN_005c4fd0`
  (a change is allowed), `FUN_005c4b10(kit, slot)` (the change) -- or plays `FUN_003419c0`'s refusal. `CSealCtrl`'s
  constructor (0x598280) sets them to **slot 0 (the primary) and slot 1 (the sidearm)**.
- **R2** opens the inventory (`FUN_0021bda0`, reached from result 4 in the UI code at 0x219ce4/0x21c2cc): the kit's
  slots listed; in it, the pad's button 0xd assigns the highlighted slot to L1 (`+0x224`), 0xe to L2 (`+0x228`) --
  refused when it is the other's -- and 7 takes it up. So a grenade is selected from the inventory, or put on L1 or
  L2 there and swapped to with one press.
- The kit (`character.rdr` `mp_seal1`): 0 M4A1, 1 Mark 23, 2 M67, 3 HE, 4 Double Ammo Load.

**The viewer** (since the WEAPON workstream's round 3, the owner 2026-09-29): **L1** is the game's `SwapWeapon1`, the
rifle, and **L2** its `SwapWeapon2`, the sidearm (the controller's default slots 0 and 1; `./kit`); R2 was the inventory
as one press a step -- rifle, M67, HE, AN-M8, Mark141, claymore, Detonator (only while a claymore is down) -- in place
of the menu, until 2026-10-04: R2 now opens the menu itself (`inventoryMenu.ts`, research 94 §4.6). The PC's number keys: `1` the main weapon, `2` the sidearm, `3` and `4` the kit's first and
second equipment slots in kit order (`equipmentSlots`: the M67 and the HE for `mp_seal1`); the rest of the pouch
(AN-M8, Mark141, claymore, Detonator) is reached through R2's inventory only. The HUD's box shows the item's
HUDW icon (`IconTextureName`: `grenade_frag_icon.tif`, `grenade_he_icon.tif`) and its count.

### 9.2 The HE

**Corrected in round 3.** `HandleIntersections` does not test the ID itself but its **category**: `FUN_003d1e10`
passes the weapon's `+0x7c` through `FUN_003d1a60`, which maps an ID to the first ID of its range (121-140 -> 0x79, the
hand grenades; 151-170 -> 0x97, the charges; `weaponCategory`). So the HE (126), the AN-M8 (122) and the Mark141 (123)
bounce exactly as the M67 does; `HandleImpact` (0x3c8920) -- which does set an explosive round to detonate at its first
non-liquid hit -- is the launched rounds' (0xab-0xb8 but 0xac, 0xad, 0xb2, and in r0004 0xb6 -- R4P-218) and the bullets'. Round 2's "the HE goes
off where it lands" was wrong. The HE: `Explosion_Radius` 10 (100 units), `Explosion_Damage` 11, its zAnims `HE_start`
(`.THROW_OBJECT`) and `HE_grenade`.

**Which zAnim goes off** (`HandleDetonateExplosion`, 0x3c8330, decomp 319195-319290): for the AN-M8, 0x7d, 0x7f-0x80,
0xac-0xad, 0xb2, 0xb6 and the claymore, the record's `DefaultSpecialAnimName` on the projectile's own node (the smoke
stays with its canister); for the others a vertical probe under the point (`FUN_0031df50`): with ground less than 10
under it, the material's variant (`FUN_003d2320`: `SpecialMaterialAnimName_<material>`, `frag_grenade_stone` ...), else
the default -- the viewer takes the material the grenade came to rest on [reading]. Then the damage query
(`FUN_003c7af0`, when `Explosion_Radius` > 0), the claymore's model hidden, state 5.

**Since round 3 the explosions run through the EFFECTS workstream's zAnim runner** (`effects.play`: the game's own
particles and models); `GrenadeThrower.setEffectPlayer` takes the door, and a run it starts replaces this file's
placeholder sprites (`ExplosionInfo.byEffects`). The placeholders stay for a map or name the effects cannot play.

### 9.3 The sounds on Frostfire

- `.THROW_OBJECT` is `MP2_am.bnk`'s `.THROW_OBJECT ` -- with a trailing blank the zAnims' name lacks; the audio's
  lookup now finds a bank name by its trimmed form too (`audio.ts`).
- `grenade_hit_metal_thick` (and `_metal_grate`) play `.GREN_METAL`, which **no MP2 bank holds** (`MP2_am` has
  `.GREN_TIN`, `.GREN_STONE`, `.GREN_SNOW`, `.GREN_WOOD`): silent on the console too, where `FUN_00344f30` answers no
  handle. Frostfire's default material is METAL_THICK, so most of its bounces are silent.
- The material explosions (`frag_grenade_metal_thick` ...) reach `.GREN_MED` through a call (set 0 command 0x45) to
  `frag_grenade_stone` and on to `frag_grenade`; the audio's zAnim map lists direct sounds only, so the page falls back
  to the base zAnim (`ExplosionInfo.baseAnim`). Following the calls in `@s2u/sound`'s `callbackSounds` would be the
  audio workstream's fix.
- `MP2_fx.bnk` also holds `.GREN_PIN_PULL1`, `.GREN_NEAR`, `.GREN_FAR`; no zAnim on the disc names them (the ELF may,
  by a computed name): not played.

### 9.5 The flashbang: the white-out's rule

The Mark141 (`FLASHBANG`, ID 123): `Timer1` 1.5 s, `Timer2` 1.6, six carried, no damage, `Explosion_Radius` 15 (150
units), its zAnim `flashcrash_grenade` (`.MARK_141_FLASH`, a dust puff, `explosion_light`, `PhosExplode.tif`). No MP
default kit (`character.rdr`) carries it.

The player controller's flash reaction (vtable slot at 0x669500 -> `FUN_00597c00`, decomp 454528-454585):

- only inside `d^2 < 22500` (150 units); a falloff of 1 to 80 units (`d^2 <= 6400`), `1 - (d^2 - 6400) x 6.2e-5` past;
- `facing` = the actor node's z row against the unit body-to-flash difference -- the SEAL's forward against the
  direction to the flash; `s = 1 - facing x falloff`;
- facing away (`facing <= DAT_0065e640` = 0, or a flag in the body's `+0x104c` object) is level 1; else `s < 0.3`
  level 3, `s < 0.6` level 2, level 1 past it (`flashLevel`);
- it starts the map's `MZANIM.ZAR` animation `blindplayer0<level>` (`FUN_001988d0` with 0x65e668, `FUN_0026a250` on
  the zAnim main at 0x414bb0).

The three animations' `blinded` command (set 0, 0x24) reads [reading of its floats]: a start colour (1, 1, 1), then
keys of (seconds, grey, strength): level 1 (0, 0.9, 25) -> (2, 1, 0); level 2 (0, 0.75, 60), (1.5, 0.75, 60) -> (4, 1,
0); level 3 (0, 0.75, 60), (8, 0.75, 60) -> (10, 1, 0) (`BLIND_KEYS`); their `fadein` (0x21) rises over 0.2 s. The
viewer (`./flash`, `WhiteOut`) draws a white layer over the frame: 60 as full white, 25 as 25/60 [reading], 0.2 s in,
held, back by 2 / 4 / 10 s. The AI's cower (`Flashbang cower` clips, `CAiSStunResponse`) is not the viewer's.

**Who is whited out (P2, the online-parity sweep's TB-1/DHD-1, 2026-11-02; reading, pending review).** The reaction is
reached only inside the queued blast. `FUN_00597c00` is the controller's `+0x50`, which `FUN_005a5250` calls with slot 0
for the flashbang's weapon class `{` alone (D:L461271-461278; the smoke's `z`/`0x7f` take slot 3, `}` slot 1, anything
else slot 4). `FUN_005a5250` has three callers: `FUN_005a0b60` with `}` (D:L458970), `FUN_005a0bb0` with `z`
(D:L458981), and `FUN_005a0e70` with the queued round's class (D:L459228) -- so a flashbang's white-out comes only from
`FUN_005a0e70`, which returns at once with no round queued at `+0x104c` (D:L459113-459115), drops it when the ray to
the head meets a blocker the round does not pass (D:L459192-459193) and when the reach factor is 0 (D:L459207-459227).
The queue is filled by `FUN_005ac070` (D:L464808-464861: a flashbang queued with no damage, `{` at D:L464839), whose
only caller is `FUN_005ab850` (D:L464620), reached only from `CZSealBody::OnWeaponHit` (`FUN_005ac670`, not in the
decompilation; research 179 s8.2 read it by disassembly: friendly fire off, a live owner sharing a team bit -- no
blast queued); the explosion's walk reaches each body through that handler (`FUN_003c7dd0` calls the node's `+0x94`
handler, D:L318991-318993). So a flash behind a wall whites out no one, and with friendly fire off a teammate's flash
whites out no one -- the second half resting on 179 s8.2's call graph, filed as `FLASH_FRIENDLY_FIRE_READING`
(section 12.1). The port: the room resolves the flash with every blast (`blastPlayers`) and sends the level on the
victim's `blast` event (`flash`, `net/blast.ts` `blastFlashLevel`: this section's rule from the feet and the facing;
additive, no protocol bump); `NetPage` starts `WhiteOut` from it; the page's own `explode` reckons a level only with
no room (the `&nomatch` free walk, an instrument); the bots blind on their own `blast` (`MatchBots.flashed`). Was
(LATER 399, 2026-10-24 to 2026-11-02): the page's ungated rule on screens and bots, the room's gate on its blast.

### 9.6 The smoke

The AN-M8 (`SMOKE`, ID 122, `mp_seal2`/`mp_seal4`): `Timer1` 3, `Timer2` 40, no explosion. At 3 s `smoke_grenade`
plays on the canister (sparks, a flash, `!SMK_CANISTER`, and a call to `smoke_stream`), whose two `large_smoke`
particle sources (`cloudpuff01.tif`) throw puffs +-20 across and 0-17 up, 3-4.5 across, living 5-7 s, grey 0.6 and 0.4,
for 20 s twice over -- the 40 s of `Timer2` [reading of the 0x1b commands]. The effects run it; its puffs do not yet
read as a screen there, so the viewer also draws `SMOKE_PLACEHOLDER` (the same numbers, x10 in size, a puff every 0.2 s)
until the EFFECTS workstream's does (`SMOKE_ALWAYS_PLACEHOLDER`). What the smoke hides from the AI (a sight query) is not
the viewer's.

**A smoke whose fuse ends in the air falls on (HS-049, 2026-12-22; r0004; reading, pending review -- source inspection by
four readers, each alone; not measured running).** The burst writes no velocity: `FUN_003ebb30` (D4:L345685-345727) marks
the round burst (state 3), `FUN_003ea4b0` (D4:L344968-345075) starts the effect on the round's own node (D4:L345012-345018).
States 3, 4 and 5 return before the step (`FUN_003ec740` D4:L346216-346226, `FUN_003ec150` D4:L345899-345913), and from
state 6 the pre-step integrates by the very branch of state 1 (`FUN_003ec740` D4:L346024-346227): the same gravity, sweep,
bounces (list D4:L345838-345844) and rest (D4:L345466-345489), with no second burst. A round already at rest at its burst
never moves. It goes at `Timer2`, which the held states do not count. So the canister stands `BURST_STILL_FRAMES_READING`
(two) game frames where its fuse ended, flies on with the velocity it had, lands, and lies there.

- **The smoke goes with it.** The three sources of `smoke_stream` (and the two of `red_smoke_stream`) follow the caller's node:
  the follow flag is set and the node is the caller's in every one, read once off all 34 maps'
  archives (a test runs MP2's two; the others are held by none). That node `FUN_003ec150` puts at
  the round's place each frame (D4:L345970-345979); a puff already out stays where it was born. That the emitter reads the
  node afresh each tick was read in r0001 (D:L226873-226877), not in r0004's twin.
- **Online** the owner goes on telling position and velocity in state 6 (D4:L345997-346002), and a zero velocity lays the
  copy down (D4:L344244-344257).
- **Which rounds:** `Explosion_Radius` 0, all alike: the AN-M8, the red smoke, the blue chem light and the launched smokes
  (M203, GL, F2000). A frag, an HE and a flash also move on in the original, but for 0.1 s with their effect at a fixed
  point (D4:L345022-345050): nothing of it is seen, and the port leaves them standing.
- **Contacts after the burst deal nothing:** a burst round's hit is its explosion damage and the record's
  `Damage_Modifier` (r0001 `FUN_003c7490` D:L318596-318640), a smoke's 0; that no smoke record carries a modifier is not checked.
- **The port:** `@s2u/scene` `stepGrenade` (`fliesOnAfterBurst`, `airborne`); the room's burst word carries the velocity and
  `ownerUpdates` goes on until the canister lies, with no new wire field; `GrenadeCore.correct`, `settleOne` and
  `hydrateLive` take it, and `carrySmoke` moves the effect's node. An older page keeps the canister at the burst as before;
  an older room's burst says zero and the page leaves it there. The two versions beside each other differ for a launched smoke
  (M203), which the room never tells: a new page's falls while an older room's bots see it at the burst point; and an older
  page shows the cloud in the air while a new room's bots see it on the ground. A bot's smoke wall (`SMOKE_SIGHT_ADAPTATION`) is centred on
  the canister as it falls; the puffs left above it are not in the wall. Tests: `scene/test/smokeFalls.test.ts`,
  `viewer/test/smokeFalls.test.ts`, `match/test/roomSmokeFalls.test.ts`.
- **A stall:** a page whose copy went off by its own fuse, no word of it having come, keeps it burst until the room's burst
  word places it; its one effect goes along.
- **Open.** Online the page's copy goes back to the room's burst point and falls from there, so for the time the word took
  (about 30 units at 150 ms and 200 units a second) the fall is seen again; the jump back is older than this change.
  A scene program's round (`Room.flySceneFrame`) has no guard on its contacts after a burst; no scene round of
  `Explosion_Radius` 0 is known. LATER 1849 is not settled by this.
- **Would settle it:** r0004, an AN-M8 thrown at full power about 45 degrees up on an open map: the round's state (`+0x0a`),
  `+0x48`, `+0x60`, `+0x8c` and `+0x90` each frame from the throw to the removal, and a film of the cloud.

### 9.7 The claymore (and the C4)

The claymore (`mp_seal4`'s kit; ID 153, category 0x97): `Muzzle_Velocity` 0 -- placed, not thrown: `CZKit_TickExplosives`'
branch for 0x98-0x9a and 0x9e calls `FUN_005c2430` (the right hand's point through the vertical probe: the highest
ground at or under it, not VOLUMETRIC) and `FUN_005bc730` (`SetProjectile` there, still, the SEAL's facing); `c4_start`
(`.PLACE_CHARGE`); four carried; no `Timer1`; `Explosion_Damage` 16 to `Explosion_Radius` 25 (250 units), and
`GetDamage` divides it by 32 outside its cone (`FUN_003c7280` with `0x3fbc7edd`: ahead within `along x tan 1.47261`,
84.4 degrees, to the radius; `claymoreCone`). Its zAnim `claymore` (`.M18_CLAYMORE`, sparks, dust, fire, flying bits).

#### 9.7.1 Its trigger: the Detonator (round 4)

The claymore has **no trigger of its own** -- no tripwire, no proximity, no fuse. It is **remote**: the kit's
**Detonator** (`zweapon.rdr` ID 193 = 0xc1, `ModelName detonator`, `IconTextureName detonator_icon.tif`,
`MaxFireMode` 1, no ammo), fired with the fire button (R1).

- **No proximity.** `ProximityDistance` (0x3fcd70) is read by the weapon loader into the ammo's `+0x3c` as its square
  (`FUN_003d4440`, getter `FUN_003d4430`); only `PMN Ammo` carries it (1, i.e. 10 units). The proximity list 0x4b5238
  that the actor tick `FUN_00543930` walks (decomp 410280-410310: an actor within the distance sets `+0xc4` through
  `FUN_003c5730`) gets only type 0x9e (the PMN, `FUN_005bc730` at decomp 474105).
- **No fuse.** `FUN_005bc730` sets the placed charge's `+0xc5` (`FUN_003c51c0`) to `type == 0x99` and `+0xc6`
  (`FUN_003c51a0`) to "has a proximity"; the placed-explosive tick (0x3c5310, decomp 316893-316900) counts `Timer1`
  down and sets `+0xc4` (go off) only when both are clear. The claymore's `Timer1` is 9999999 anyway.
- **The kit.** `FUN_005c74e0` (decomp 480165-480200) appends the Detonator (`FUN_005bdfb0(..., 0xc1)`) to a kit that
  carries a claymore. `FUN_005bdc30` (decomp 474637) makes it selectable only while `FUN_003cc1f0(0x4b5220, owner)`
  -- the SEAL's claymores down (the entries marked `+0xc5`, the claymore's alone, decomp 474101; research 256 §8.1,
  PAR-96, 2026-10-16) -- is not 0. *(Was: "the SEAL's charges down".)*
- **The Detonator is KEPT** (LATER 1129, R142 head B, 2026-11-18; reading, pending review; the main controller's ruling
  between readings, logged for the owner): `FUN_005c74e0` (D:L480156-480202) only ADDS 0xc1 -- when the owner's list
  (`+0x830` -> `+0x6c4`, count `+0xe0c`) holds 0x99 and the kit (`+0xe4`, count `+0x82c`) holds no 0xc1 -- and never
  removes it; it runs at the end of a take's pour (`FUN_005ba3d0` D:L472771) and from the kit's re-init (`FUN_005c7840`
  D:L480388; its direct callers the spawn's `FUN_00599b60` D:L455675 and `FUN_00553e60` D:L419394, no per-frame caller cited). 0xc1 is one of the ten kept ids a bundle's install never overwrites (`PICKUP_SPENT_EXEMPT_IDS_READING`, was `LAUNCHER_SLOT_KEPT_READING`, D:L473266-473269).
  So a SEAL whose spent claymore slot takes a body's HE (`FUN_005bb000` D:L473239-473285, `FUN_005bc410`
  D:L473823-473829) still holds the Detonator and still sets off the claymores he has down. The room keeps it as
  `Player.detonator` (set at a spawn whose kit holds a claymore and by a take that brings one; `detonate` asks it) and
  tells the page in the taker's `kit` and a `resume` (`detonator`); the page keeps its own (`GrenadeThrower`
  `detonatorKept`). Whether the owner's list at `+0x830` is the character's template or the live kit is not read
  (`DETONATOR_KEPT_READING`, §12.1); either way the Detonator stays once added. **Rejected alternative** (the 11-16
  close review of head A, M1): "the room's rule matches the original" -- the Detonator the kit's only while a claymore is
  in a slot, so the page should drop it with the slot and the placed claymores rest (to be shot, PF-36). Rejected
  because `FUN_005c74e0` has no removing branch and `FUN_005bdc30`'s 0xc1 gate asks claymores down alone; the room's
  `no claymore` slot test and the page's `kit.includes('Claymore')` were readings of "has the Detonator" as "has a
  claymore slot", equal until a take could rewrite a slot.
- **Placing** (the fire handler `FUN_005be9a0`, type -0x67 = 0x99, decomp 475306-475337): with 4 or more of the SEAL's
  claymores down (`FUN_003cc1f0(...) < 4`; PAR-96: a PMN or C4 down never counts, research 256 §8; *was:* "the SEAL's
  charges down") it shows `Unable To Deploy: Max Equipment Items Placed (4)` (0x65f880) with a
  2 s hold (`+0x8` = 2.0); while moving faster than `DAT_003dfe10 x 0.32` (3.2 units/s; `+0xf88`) it does nothing; else
  `FUN_0057d540(actor, DAT_003deb48)` -- the action `Place claymore` (0x661628, resolved at decomp 495216; the pistol's
  `Pistol place claymore` is 0x661640) -- and the timer `+0x87c` = 0x3fa66666 = **1.3 s**. When it runs out (decomp
  476883-477015) `FUN_005c2430` takes the right hand's node (`+0x300`, the one the throw releases from) and the grid
  column's surfaces under it (the highest at or below the hand), and if that ground is above the feet (`+0x404`) less
  `DAT_003dfe10` (10), `FUN_005bc730` sets the charge there with the SEAL's orientation (`+0x50`), counts one off the
  slot, and **selects the Detonator** (`FUN_005c8a20(param_1, 0xc1)`, decomp 474129).
- **Firing the Detonator** (type -0x3f, decomp 475477): `CZKit_DetonateRemoteExplosives` (0x5c0130) walks the placed
  list 0x4b5220 and, for each charge of this SEAL's (`+0xac` = the actor's id) with `+0xc5` up (a claymore) within
  **500 units** of the SEAL (`FUN_003c71d0(0x43fa0000, charge, actor + 0x1c)`), sets `+0xc4` (`FUN_003c5730`): the
  next tick detonates it (`FUN_003c8740`). Then `FUN_005c8a20(param_1, 0x99)` selects the claymore slot again.
- **No `FireWait` between its fires** (P38, the online-parity sweep's TB-13, 2026-11-02; reading, pending review). The
  fire hands `FUN_005be9a0` the record's wait, by fire mode (`FUN_005c09f0` D:L476323-476340: the record's `FireWait`
  `+0x50`, 0.1 with no record, scaled by the slot's mode `+0x6fc` -- mode 0 1.0 s, 1 the `FireWait`, 2-3 x0.8, 4 and up
  x0.2), but its branch (type -0x3f, D:L475477-475478) calls `FUN_005c0130` alone and never sets the kit's fire timer
  `+0x81c` -- only the 0x9a branch (D:L475488) and a firearm's round (D:L475517) do -- nor does `FUN_005c0130`
  (D:L476006-476032: the walk, the claymore slot `FUN_005c8a20(0x99)` D:L476031, the shot count `+0x818` D:L476032).
  That timer is the gate `FUN_005c0ae0`'s only *timed* refusal (D:L476446). The original's actual limit between presses
  is the per-press count: the gate refuses while `+0x818 >= FUN_005c0940` (rounds a pull, D:L476439), the count raised
  by `FUN_005c0130` and reset only when the trigger is let go (state 0 or 3, D:L476382, D:L476400) -- one fire a press.
  So a press straight after a fire is the claymore's (the Detonator is down), and the Detonator taken up again fires at
  once. The switch's timing: no timer (read: `FUN_005c8a20` -> `FUN_005c50b0` / `FUN_005c6980` sets none, and `+0x820`
  is set only through `FUN_005c32b0` from `FUN_005c5340`, a branch that excludes -0x3f); the gate's animation checks
  (`FUN_00286b80(+0x1160) < 1.0` behind `FUN_003d1e20`, D:L476424, D:L476434) unread. The page holds this
  (`GrenadeThrower.pull` -> `detonateCharges`, no wait; `viewer/test/grenade.test.ts` "P38"). 
- **The clip**: `motion.rdr`'s `seal_place_claymore` -- 55 keys (`MOTION_P.ZAR`), `playback` 2.7, `NoInterrupt` 0.9,
  `NoFire` -- so 2.60 s in all (`playback ((n - 1) / n)^2`), the charge down at 1.3 s (phase 0.49).

`DAT_003dfe10` is not a constant: the world root's load (decomp 217163-217170) sets it to `1 / <key 0x3f6c70>`; its
static 10 is what every MP map gives (the viewer's units are the game's).

**The viewer** (`CLAYMORE_RULES`, `PLACE_CLAYMORE_ANIM` in `projectile.ts`; `grenade.ts`): R2's inventory takes the
claymore up (the number keys reach only the kit's first two equipment slots, §9.1); the trigger starts the placing --
`throwStart` with `PLACE_CLAYMORE_ANIM`, so the page's throw pose layer plays `seal_place_claymore` on the body -- and 1.3 s in the charge goes down under the posed right hand (the
hull cast from the hand to the feet less 10; none there, nothing is placed) and the Detonator comes up (its model on
the held node, its HUDW icon); the trigger with the Detonator sets off the SEAL's claymores within 500 units and puts
the claymore back up (its empty slot when none is left, as the game; the paragraph below when no slot holds one). Four down at most:
the fifth is refused with the game's message (the `refuse` event; both pages post it on the HUD's message window, the
game's message line, through `./matchMessages` `refusalLine` -- `/testroom` since PARITY-2 PAR-36 (c)); not while moving. R2's inventory offers the Detonator while a claymore is down. `detonateCharges()` (the
hook) is the Detonator's fire.

The C4 (ID 151, `Timer1` 6, `Explosion_Radius` 5, `IgnoreExplosionDI`) is in no MP SEAL kit: not in the viewer.

**The Detonator stays in the hand when no slot holds a claymore any more** (HS-127, 2026-12-22; r0004; reading, pending
review -- three readers, each alone; not a fault, nothing built). The Detonator's fire `FUN_005c6d20` (D4:L517715-517739)
sets off the owner's claymores within 500 units, then calls `FUN_005d0130(kit, 0x99)` (D4:L523421 on) and ignores its
answer. That search starts at index -1 and writes nothing when no slot holds 0x99, so after another item was installed over
the spent claymore the Detonator stays up, and every further press is the same. Nothing takes it away later: the selected
slot changes at a weapon press, the inventory, a pickup into that slot, a death, a turret and the plants
(`FUN_005cc160`), none of which asks whether the Detonator still has a use. While it is up with none of the owner's
claymores standing, climbs, step-ups and ladders are not offered (`FUN_00598d30` D4:L493145-493177, `FUN_005c47e0`
D4:L516299-516360); with one standing, even beyond the 500 units, they are, and with the rifle up they are. A slot that is
spent and not overwritten still holds 0x99, so there the empty claymore comes to the hand. r0001's search is the same
(`FUN_005c8a20`); it has no hand test before the climb. The page does all of this; `viewer/test/handStates.test.ts` holds
the hand's part.

#### 9.7.2 Online: the ground under a charge, the Detonator's owner, the cone's point (2026-10-02, INT-NET-1)

Ported from Chris's browser-beta-v5 (`chris/browser-beta-integration` d578f347, his `room.ts` `placeCharge` and
`grenade.ts` `placeRemote`/`detonateRemote`), onto web sprint 4 M7's wire (a charge is the `throw` of its item; his
`placeCharge` / `detonateCharges` / `chargePlaced` / `chargeDetonated` messages are not taken, and his charge list,
keyed by the numeric owner id and kept across a leave, does not replace the room's -- the room's keys them by the
player object, `DEPARTED_CHARGES_READING`).

- **The ground under a charge.** This part isn't published. The original's column skips VOLUMETRIC and LIQUID
  faces (`FUN_005c2430`, research 202 §2.2); it takes the highest surface at or under the **hand** (`FUN_005c2430`, D:L477163-477250,
  `fVar14 <= fVar4`), so a ledge or a crate top under the hand is a placing the original makes.
- **The Detonator's owner.** `CZKit_DetonateRemoteExplosives` (0x5c0130) sets off the charges whose `+0xac` is the
  firing actor's id. The room did so already (`detonate`, by the player); the page did not: another player's
  Detonator set off every remote claymore within 500 units of him, a third player's included -- drawn exploding and
  removed while the room kept it live. The page's copy now keeps the thrower's id (the `grenade` event's `id`,
  `GrenadeThrower.launchRemote`'s `owner`) and a Detonator sets off its owner's only (`viewer/test/equipmentPage.test.ts`,
  `netPageRound.test.ts`; the room's own scoping pinned in `roomEquipment.test.ts`). Left open: a session takeover
  (`TAKEOVER_ROW_READING`) reaches the other pages as a `left` and a `joined` under a new id, so their copies of the
  old seat's claymores keep the old id and its new Detonator does not set them off there, while the room does.
- **The cone's point** (`CLAYMORE_CONE_POINT_READING`, open; no value changed). The room tests a victim against the
  claymore's cone at the feet (`room.ts` `blast`, with the record's `Explosion_Radius`); the page's own blast at the
  feet + 10 (`grenade.ts` `damageAt`, with the baked `CLAYMORE` radius), and Chris's room at the feet + 10. Neither
  side cites the 10. `GetDamage` (`FUN_003c7600`, D:L318646) hands its `param_3` to the cone test (`FUN_003c7280`,
  D:L318779); its damage callers pass the actor's `+0x1c` (D:L459241, L459270, L461587, L461612, L464712), the actor's
  position (research 79's table, `+0x1c..+0x24`) -- which leans to the feet, the room's. To settle: that `+0x1c` is
  the feet (not a raised root) on the SEAL; then the page's preview follows the room's point and radius.

### 9.8 The page's API

- **Input**: the fire trigger (left button captured, the touch fire button, R1) holds and throws while a grenade is
  up. R1's analog value is not read (a browser pad's R1 is on or off): the pressure is 1 while held.
- **Events** (`GrenadeThrower.on`): `equip(equipped, item)` -- the rifle stowed while true (`Play.setRifleStowed`);
  `throwStart({ anim, power, releaseIn })` -- the throw clip on the body (`./throwPose`, a pose layer the page adds
  with `Play.addPoseLayer`);
  `place({ item, pos, yaw, fireAnim })` -- the claymore down (audio `c4_start`: `.PLACE_CHARGE`);
  `refuse({ item, text, seconds })` -- the claymore's `Max Equipment Items Placed (4)` (the HUD's message window on both pages);
  `detonate({ count, from })` -- the Detonator fired;
  `throw(info)` -- audio `.THROW_OBJECT`; `bounce({ material, pos, speed, sound, anim })` -- audio
  `grenade_hit_<material>` when `sound`; `explode({ pos, radius, anim, material, damageToPlayer, distanceToPlayer })`
  -- audio `.GREN_MED`, and the look workstream's shake by distance (a marked `MERGE(look)` call in `main.ts`).
- **Hook**: `grenade()` (the slot, `held` -- what is in the hand, `'Detonator'` included -- `placed`, `placing`,
  `message`, phase, power, left, the grenades in the air, the last throw, bounces, explosions,
  the M67's numbers, `arc` -- the held throw's yellow arc, §11), `throwGrenade(holdSeconds = 1, immediate = true)` (`immediate` false: the clip plays and the
  hand lets go at its release), `equipGrenade(on?)`, `selectItem(item)` (`'rifle'`, a throwable, `'Detonator'`),
  `detonateCharges()` (the Detonator's fire), `throwClip()`, `grenadeTrail(on)` (a debug
  line along each flight), `resetGrenades()`.
- **Asks**: the peek state, for the lean tosses (the table and clips are in; the walk has no lean yet); the particle
  command 0x27's layout, to replace `EXPLOSION_READING`; ~~`SetModelOrientation` (0x3cabe0) for the grenade's spin in
  flight~~ (answered: the free-flight step `FUN_003c9530` tumbles it, research 202 §2.6; PF-07a retired the 14 rad/s
  stand-in); the inventory menu's own picture.

### 9.9 The bounce materials on all 22 maps (round 4)

`tools/grenade-materials.ts` runs every `RUN/MP*.ZDB`: each material byte of the hull (`worldCollision`) resolved as
`gridCast` does, the zAnim names built from it, whether the map's `CZANIM.ZAR` holds them, the sounds those play and
whether the map's banks hold them. The game builds the names exactly so: the weapon loader (decomp 316340-316355)
formats `"%s_%s"` (0x3fc540) of `HitAnimName` and each material's name (`FUN_002de440`, which would follow a
`WEAPONANIM` redirect -- `materials.rdr` has none) and looks it up in the zAnim registry (0x414bb0); the bounce plays
the one for the hit's material (`FUN_003d22e0`), none when the lookup failed. The fixture maps (MP2, MP6, MP72) are
tested: every hull byte in the table, byte 0 their `DefaultMaterial`, every `grenade_hit_*` of the archive a name the
code builds (but `grenade_hit_grating`, which no material names).

What it found:

- **The strings match.** Every material the hulls use resolves (no byte past the table), and `grenade_hit_<material>`
  / `frag_grenade_<material>` are the archive's names wherever the archive has them.
- **The silent bounces are the game's own data**, not a name mismatch:
  - **metal**: `grenade_hit_metal_thick` / `_metal_grate` play `.GREN_METAL`, which MP2 (Frostfire, `DefaultMaterial`
    METAL_THICK: 2 293 of its polygons), MP5-MP12, MP62, MP73 and MP83 do not have in their banks (`MP2_am.bnk`
    has `.GREN_TIN` and `.GREN_STONE` only). The maps whose banks have it (MP1, MP51-53, MP61, MP71-72, MP81-82)
    sound it.
  - **asphalt**: `grenade_hit_asphalt` names `.GREN_ASPHALT` with command 45 (0x2d), not the play-sound command 30 the
    audio's `callbackSounds` reads -- and no bank of `BNKSTORE.ZAR`'s 115 holds `.GREN_ASPHALT`. Silent in the game.
  - likewise `.GREN_DIRT`, `.GREN_SAND`, `.GREN_GRASS`, `.GREN_PLASTER`, `.BUL_FABRIC`, `.GREN_LEAVES`, `.GREN_SNOW`
    are missing from some maps' banks (the tool lists each).
- **No anim at all** for ACTION, INVISIBLE_DI (PENETRATION 1: never hit), UNDERWATER (LIQUID: passed through), GLASS,
  GLASS_THICK, GLASS_MEDIUM, GLASS_OPAQUE, METAL_RAILING, METAL_GRATE_THIN, CHAINLINK_FENCE, MUD, SNOWY_TREE, GASTANK: the game
  looks up `grenade_hit_glass` etc., finds none, and plays nothing; so does the viewer.
- **MP11**'s world root says `DefaultMaterial none` and **MP64**'s `stone` (lower case). The table's keys are `materials.rdr`'s names as
  written and the lookup is a byte compare (`FUN_002de9e0` -> `FUN_002ded30` -> `FUN_002dee30` -> `FUN_00195768`,
  memcmp), so the game finds neither, leaves slot 0 UNKNOWN (`FUN_002ddc30(0)`), and byte-0 polygons there (69 and 80)
  bounce as UNKNOWN (ELASTICITY_COEFF 0.3) with no anim. `surfaceMaterial` does the same [reading: `FUN_002396f0`, the string's constructor, was
  not read for a case fold].

## 10. The placeholders and readings, by name

| name | value | stands for |
|---|---|---|
| `THROW_POWER_DEAD_FRAMES_READING` (LATER 1302, 2026-11-27; reading, pending review) | 2 game frames | the frames from the press in which the throw power's chase adds nothing (`scene/src/projectile.ts` `stepHeldThrowPower`; §2): r0004 captures IQ-160 3A, KILL-FEETFRAG, PADR1-PC2, IQ-084 / IQ-152 (research 458 row 15); one frame read (r0001 D:L453564, D:L453637, D:L453478: the press's update only sets the wind-up bit; r0004 `FUN_0059a6e0` alike: the chase arm D4:L494421-494423, the edge 0 -> 2 D4:L494507, bit 0x40 D4:L494580 (atlas-waves, reading, pending review)), the second unread |
| `HAND_PLACEHOLDER` | (3.5, 12.5, -4) | the hold, only without a posed body |
| release point | `GetThrowAnim`'s table | the posed hand, only without a posed body |
| `L2_SLOT_PLACEHOLDER` (retired) | was the M67 | L2 is sourced: the controller's default slot 1.0, the Mark 23 (`FUN_00598280` 454786; `kit.ts`, `gamepad.ts`) |
| R2 (resolved 2026-10-04) | was one press a step | the inventory menu, built: `inventoryMenu.ts` (research 94 §4.6, research 188 §1.2) |
| the throw clip's blend out | 0.4 s | the play after a throw |
| `SMOKE_PLACEHOLDER` / `SMOKE_ALWAYS_PLACEHOLDER` | §9.6 | the effects' `large_smoke` as a screen |
| the white-out's scale (`BLIND_FULL_READING`, `flash.ts`; retired, PF-07b) | was 60 = a full white DOM overlay | resolved: `blinded` is the `TRUE_COLOR_SCALE` wash `c x 0.75 + 60.5` of the lit colours and the fog under a `BLUR3D` glow of 2-3 additive half-size passes, FIX to 255, from 0.2 s after the flash (research 181 §3.7, V1 #10; 202 §3.9, V7 §8.2; 206 §1.2); `flash.ts`, `trueColourScale.ts`, `renderer.ts` `setGlow` |
| the glow's buffer in the native picture (`renderer.ts`, PF-07b) | half the canvas | the console's 320 x 224 of its 640 x 448 (the PS2 picture keeps it): at a high resolution the native blur is narrower on screen than the console's -- owed: a playtest look at a level-3 flash beside a PCSX2 frame (research 202 §3.9's owed capture) |
| `PEEK_THROW_READING` (retired, PF-20) | was 0.5, the peek value past which a throw was the lean's toss | retired 2026-10-05 (web sprint 28, PF-20): `GetThrowAnim` (D:L441773-441796) tests state 3 and the lean clip playing, no magnitude -- the right toss from 0x1e / 0x20 at 0.55, the left from 0x1d / 0x1f at 0.87, neither: no throw (research 181 §2.10; 217 §3.3; `grenade.ts` `stance`) |
| `SCORCH_PROBE_READING` (retired, AD-4) | was 10 over, 10 under, through the placement's material filter, a flat scorch at the blast on none | resolved 2026-10-16 (web sprint 40 AD-4; reading, research 202 §3.4): the world column at the blast's x and z, +50000 to -50000 (`FUN_002d49c0` D:L175812-175818), the highest surface no more than 10 over the blast, the first of equal heights, no lower bound, no material test (`FUN_002d4c20` D:L175857-175892), the decal on a hit only (`FUN_003c7af0` D:L318876-318880); `grenade.ts` `SCORCH_ABOVE`, `scorchHit` |
| the Detonator after the last claymore (retired; HS-127) | was the rifle | the empty claymore slot, as the game; the Detonator itself when no slot holds a claymore any more (§9.7.1) |
| the refusal's message | the HUD's message window on both pages (`./matchMessages` `refusalLine`; `/testroom` since PARITY-2 PAR-36 (c), 2026-10-11) | the game's message line (0x65f880, colour 2) |
| `FLIGHT_TICK_READING` (retired, PF-04) | was 1/60; now `GAME_FRAME_DT` = 525/15734 s, page and room (research 208; 179 §9.13, 181 §6.4 X4) | resolved: the projectile tick `FUN_003c9fb0` runs once per game frame at its dt |
| `SPIN_PLACEHOLDER` (retired, PF-07a) | was 14 rad/s about a random axis | resolved: the free-flight step `FUN_003c9530` tumbles a hand grenade by its step's distance, up to 50 half-turns a second (research 202 §2.6 item 20, V5 §7.2; research 206 §1.1); `@s2u/scene` `grenadeSpinRates`, `tumbleQuaternion`. Research 202 §2.6's suggested test "d = 15.5 gives (0.5, 0.5, 0.5)" is wrong: the code's test is `15.0 < d`, so any step past 15 takes the most, (10, 2.5, 50) -- `grenadeTumble.test.ts` holds the code's rule (202 is kept as imported) |
| `TUMBLE_START_PLACEHOLDER` (`projectile.ts`) | (0, 0, 0) | the tumble's angles `+0x9c..+0xa4` at the release: `SetProjectile` (0x3cb1a0) writes none of them; the pool's leftover and the hand's turn before the first free step are not read (PF-07a) |
| `EXPLOSION_READING` | §7.2 | the particle commands |
| the flash glow | a fifth of 100 -> 190 | the light |
| the scorch | at rest only, the rest material's size; STONE's for a material `GRENADE_BLAST` does not list (`decals.rdr` has no row for it; `GrenadeThrower.scorch`, review 4) | the column under any blast, its surface's material (§7.3); what the game draws for a material with no row is not traced |
| `GRENADE_FLIGHT_ONE_SIDED_READING` (`projectile.ts`; reading, captured, pending review) | the flight meets a hull face only entered from its front and only with the side bit (`projectileAdmits`: bit 1 set, bit 18 clear; `segment.ts` `entersFront`); OT.R140's narrow carve-out: a THROWN grenade (0x79 / 0x97, not a dud) meeting one of MP51's six listed owners' CEILINGS from below (turned n_y <= -0.5) is met whatever the winding; their walls, floors and roofs from behind, and every launched round, are one-sided [adaptation, OT.R140] | the projectile query's class and sides (§5.1): `FUN_0031dd90` -> `FUN_002d3030`, mode 0x20, the side-bit test (D:L175276-175282, D:L175350-175352; r0004 0x2f0268-0x2f02a8, 0x2f08c0-0x2f08cc); captured on r0004 (GRENADE-CEILING-C-PC2, unscored: 3 of 3 back-face throws pass, of which only t2 and t3 discriminate (t1 passed face 3008 on the two-sided flight too); the front control lands on the coplanar `wc09/di_wall_wc09`, face 3016, not 3008; BACKFACE-FAR-PC2, unscored: face 623 passed mid-flight 3 of 3, face 4515's front control bounces). A known divergence: the original records one hit per hull node, the first in surface order (`FUN_00316e30` D:L215827 sets `+0x80` bit 0; `FUN_002d3030` D:L175276, D:L175293-175295, D:L175372-175378 stop the node's loop after it), where the port takes the nearest recorded hit (LATER NNN, for seat-merge to number). Narrowed by the drop sweep (seat-kill, 2026-11-25; §5.1): one-sided on the map hull's own nodes only -- r0004's added nodes and clutter instances' nodes, read one-sided too, are met from both sides as a departure from the reading pending a capture (the two rows below); the side test is taken on the crossing's own Newell plane (the sweep's cause B). Open: the consumer's slot choice. Settles it as proven: the capture scored by the harness |
| `GRENADE_PATCH_NODE_SIDES_READING` (`projectile.ts`; a departure from the reading, pending a capture -- seat-kill's ruling 2026-11-25) | `'two-sided'`: a polygon of a node the r0004 map patch ADDS (`applyR0004MapPatch` `addNode`, an owner path with a segment beginning `R0004_NODE_NAME_PREFIX`, `projectileNodeSides`) is met by the flight from either side (the side bit still asked) | the reading (reading, pending review; §5.1): ONE-SIDED -- the r4 0x3343d0 constructor is `FUN_00316e30` (research 383 §3; research 398, the flag writes at r4 0x334468, 0x334478), `+0x80` bit 1 cleared (D:L215828), mode 0x20 (`FUN_002d3030` D:L175276-175282); research 383's `+0x80` census has no store on an added node of MP72 or MP83. The port departs because one-sided drops grenades through 3,521 sweep points on MP72 `worldmodel/r0004@0x2d78d4` and MP83 `worldmodel/c1/r0004@0x2d52e0` floors (cause A) on a reading no capture has checked. Settles it: an r0004 capture of a grenade dropped or thrown from above onto MP72 (about 1572.4, 243.91, 1314.3, the patch quad's centre; the sweep's sample (1534.68, 243.91, 1274.0) sits 0.11 u inside its z edge) and MP83 (783.01, 79.0, 1632.89) -- through or bounce |
| `GRENADE_INSTANCE_NODE_SIDES_READING` (`projectile.ts`; a departure from the reading, pending a capture -- seat-kill's ruling 2026-11-25) | `'two-sided'`: a polygon of a clutter instance's node (`clutterCollision`, an owner path under `CLUTTER_PATH_ROOT`, `projectileNodeSides`) is met by the flight from either side (the side bit still asked) | the reading (inferred; §5.1): ONE-SIDED -- research 422 §2.5, clutter nodes keep the constructor's `+0x80`, bit 1 clear (`FUN_00316e30` D:L215827-215828), and §0 finding 6 keeps clutter's per-query facing. The port departs because one-sided drops grenades through 44 sweep points on MP61 `light_round_nosource*` `dilite` and MP82 `military_phone` tops (cause C) on an inference no capture has checked. Settles it: an r0004 capture of a grenade dropped from above onto one MP61 `light_round_nosource*` `dilite` or MP82 `military_phone` top -- through or bounce |
| `ARC_MIN_PIXEL_ADAPTATION` (`viewer/src/throwArcRow.ts`) | 1: the held arc is never thinner than one pixel of the picture | a browser adaptation: a picture of fewer than 448 rows has no original (§11, *How thick*) |
| `ARC_DEPTH_TEST_PLACEHOLDER` | true | the translucent line list's (`FUN_003373b0`) Z test (§11) |
| `PLACE_CAST_LIFT_READING` (retired, AD-4) | was 1: the page's cast started over the hand | resolved 2026-10-16 (web sprint 40 AD-4; reading, research 202 §2.2): no lift -- `FUN_005c2430` keeps, of the world column's accepted surfaces (+/-50000 at the hand's x and z), the highest at or under the hand, else the lowest, the later of equal heights (D:L477228-477249); `net/placing.ts` `placeGround`, the page's `placeCharge` |
| `PLACE_REST_LIFT_READING` (retired, AD-4) | was 0.1: the charge set over the surface found, the page's own | resolved 2026-10-16 (web sprint 40 AD-4; reading, research 202 §2.2): 0 -- `FUN_005bc730` sets the charge on the column entry's point (D:L477007-477010, D:L473998-474004) |
| `CHARGE_GROUND_SLACK_PLACEHOLDER` (`net/placing.ts`) | -- | no original (§9.7.2) |
| `CLAYMORE_CONE_POINT_READING` (`room.ts`, `grenade.ts`) | feet (room), feet + 10 (page) | the point `GetDamage` tests the claymore's cone at, and the radius (§9.7.2) |
| `GRENADE_CONTACT_NODE_READING` (`projectile.ts`) | `'polygon-owner'`: every hull hit names its polygon's collision owner (`HullHit.owner`) | the intersect record's `+0x1c`, whose `+0x94` handler a contact calls (`FUN_003c8f50` D:L319747-319750); `HandleIntersections` reads a record with `+0x1c` 0 as a hit with no node (D:L319983-319985), so some hits carry none -- which (where the projectile's query fills `+0x1c`) is not traced (§5.2, LATER 851; reading, pending review). Settles: the query's record fill traced, or an RDRAM read of a pane contact's record |
| `GRENADE_CONTACT_RANGE_READING` (`sceneHealth.ts`) | `'frame-start'`: a contact's range falloff measured from where the frame began | the projectile node's position `FUN_003c7600` measures from (`+0x20`'s `+0x30..+0x38`, D:L318741-318749) while `HandleIntersections` runs: the projectile tick `FUN_003c9fb0` runs `HandleIntersections` (`FUN_003c9b70`, D:L320162), whose contact loop calls the handler before the frame's end is written back (`+0x54..+0x5c`, D:L320059-320061) and before `FUN_003c63d0` (D:L320062), and only then hands `+0x54` on (`FUN_003cabe0`, D:L320164-320174) -- that order is the source of 'frame-start'; what `FUN_003c63d0`'s callbacks and `FUN_003cabe0` do to the node's `+0x30..+0x38` is not traced -- one frame's travel either way, far under the M67's `Effective_Range` 400 (§5.2, LATER 851; reading, pending review) |
| `ITEM_NODE_LOCAL_READING` (`heldItem.ts`) | identity | the `grenade` node's local matrix under `rhand`: `FUN_00553290`'s new node is given none before it is hung (D:L419019-419052); the node class's default and `FUN_005c6980`'s `aimnodes` model are not traced (§8.1) |
| `PISTOL_ONESHOT_PARTS_READING` (`throwPose.ts`) | beneath (*since PAR-85: `{ throw: 'push', place: 'beneath' }`, research 251 §7*) | the parts an upper-body pistol one-shot (`seal_p_throwgrenade`, `seal_p_tossgrenade`, `seal_p_put_onwall`) does not carry keep the pose beneath it; how the action stack fills them is not traced (§8.1) |
| `BURST_STILL_FRAMES_READING` (`@s2u/scene` `projectile.ts`) | 2 game frames | the frames a burst round stands, its removal's timer with it, before it flies on (§9.6, HS-049): states 3 to 5; an object with a hit handler inside the zero-radius query would hold state 5 longer (D4:L344847-344863) |
| `HIT_CANCEL_CLIP_PLACEHOLDER` (`grenadeCore.ts`) | `'plays out'` | the clip of a throw or placing a non-lethal hit cancels: left to the body with nothing leaving the hand; the hurt call after `0x5bf4f0` (vtable `+0x54`) is unread for it (§4.3); settles: that read, or capture Q-248 |
| `HIT_CANCEL_FIREARM_PLACEHOLDER` (`grenadeCore.ts`) | `'the firearm the page holds'` | the firearm a cancelled C4 placing with no remembered slot (+0x828 below 0, a C4 selected by hand) goes to; r0004 takes the first primary, else the first secondary (`0x5bf5a0..670`; §4.3); an Action plant returns to `+0x828` first, built |
| `CROUCH_RUN_QUICK_THROW_READING` (`projectile.ts`) | the standing throw, 0.710 s, reach 300, no thrower velocity; the reported second applied nowhere | the crouch-run quick throw's "missing 1 sec" (Trello xNAdEL9i): every step read at the source agrees with the port (§4.1); settles: the clip measured frame by frame beside the port (OBF-8, reading, pending review) |
| `THROW_DATE_BACK_TICKS_ADAPTATION` (`match/src/room.ts`) | -- | a network adaptation, no original (§6.1) |
| `ROOM_FLIGHT_MAX_FRAMES_ADAPTATION` (`match/src/room.ts`) | 300 game frames (the queue's 10 s, `QUEUE_MAX`) | a server guard, no original (§6.1): the most frames the room's flight runs in one step on its credit; a longer stall's surplus is dropped, as the page's accumulator drops a stalled tab's (`GAME_FRAME_MAX_STEPS`) |
| `GRENADE_SEND_POLICY_READING` (`match/src/room.ts`; LATER 1965, reading, pending review) | position past 5.0, velocity past 0.1, each at most every 50 ms; the state (the burst) every pass | the original owner's ONLINE DME policy for its grenade (§6.2; records 0x440d30 / 0x440d40 / 0x440d20, r0001, r0004 0x44d750 / 760 / 740 the same; the LAN set 0x440dd0.. is 100 / 100 / 50 ms); settles: a capture of the original's grenade traffic online |
| `GRENADE_CORRECT_REFLY_ADAPTATION` (`viewer/src/grenadeCore.ts`; LATER 1965) | the copy's own whole state at the room's frame, the sent fields overwritten, flown to the copy's frame | a network adaptation (§6.2): the original's copy overwrites the sent fields as each update arrives (`FUN_002c16a0`); the port overwrites them at the room's frame and flies on, so a copy ahead of the room by its line is not pulled back; at most `REMOTE_AGE_MAX_FRAMES_ADAPTATION` frames kept, an older frame overwritten in place |
| `THROW_SEEN_BODIES_ADAPTATION` (`match/src/room.ts`; LATER 2000, reviewed 2026-12-03: a fresh review PASS WITH FINDINGS + Codex PASS at 8a32ad20d8; MISSION OT.R190) | a thrown hand grenade meets the other bodies at the thrower's displayed tick | a network adaptation: the original's thrower's console owns and flies its grenade (research 193 s2.3, s4.3), so by inference against the bodies as it has them (§6.3); the room flies it here, so it takes that picture |
| `REMOTE_AGE_MAX_FRAMES_ADAPTATION` (`viewer/src/grenade.ts`) | 300 game frames | a browser guard, no original (§6.1, 4.; LATER 643): the most frames a page starts another's copy into its flight at once from the `grenade` event's `age`; the room's own bound, pinned equal by `roomGrenadeFuse.test.ts` |
| `VIGI_TUNNEL_CEILING_OWNERS_ADAPTATION` (`projectile.ts`; MISSION OT.R140, an intentional divergence, the owner's) | MP51's six tunnel owners (`worldmodel/wc11/di_tunnel_wc11`, `wc12A/di_tunnels_wc12`, `wc12A/di_tunnels_wc12a`, `wc13/di_tunnel_wc13`, `wc13/di_tunnel_wc13a`, `wc14A/di_tunnels_wc14`); the collision census finds none on another multiplayer map; the dev-disc test `vigiCeiling.disc.test.ts` asserts it over every archive, the campaign's included | no original: Scotho's "Soften the ceiling bounce" -- the faces whose ceiling contact keeps its forward speed |
| `VIGI_TUNNEL_CEILING_MIN_DOWN_ADAPTATION` (OT.R140) | 0.5: the contact's normal turned toward the grenade has n_y <= -0.5 (met from below, the face within 60 degrees of level; a wall's n_y is about 0). Not 0.7: wc12A's vault is an arch and a tester's throw meets its sloped face at n_y -0.55 (Shadow run 233) | no original: what counts as a ceiling contact on those owners; walls, floors, a roof met from above and every launched round (its dud; the live bounce-typed smoke rounds 0xac, 0xad, 0xb2 and 0xb6) keep `HandleBounce`: thrown grenades only, categories 0x79 / 0x97 (the v0.4.31 release-head review's F1) |
| `VIGI_TUNNEL_CEILING_KEPT_SPEED_ADAPTATION` (OT.R140) | 0.9 of the velocity along the ceiling, in place of ELASTICITY_COEFF (x0.75 on the first bounce); the part off the ceiling keeps the original's damping | no original: the original keeps ~37% of the whole on a tester's throw (STONE 0.5 x 0.75; an r0004 capture on a Shadow PC, the Shadow ledger's IQ-084, outside the repository; the port matched it on Shadow run 213); the factor is the owner's to judge from the dev-disc run |

## 11. The yellow arc (round 5)

The owner's request: while a grenade is held, a yellow arc shows where it will go. It is the player controller's own
draw, not a debug aid, and it is the throw's parabola, not a trace.

**Who draws it.** `FUN_005970b0` is a slot of `CSealCtrl`'s vtable (the pointer at 0x6694ec, beside the flash
reaction's 0x669500; also at 0x40630c and 0x669a2c), the per-frame draw of the player's controller. Its gate
`DAT_003df1b0` is **1 in `.data`**; `FUN_00598840` writes it, cleared when a scripted camera takes the player's
control (decomp 78454) and set back after (78609, `FUN_005cf800`) -- the same flag gates `FUN_00596f10` beside it. The
draw proper is `FUN_00598860`, the SOCOM 1 demo's `ai::DrawFunc<CDynGrenade>(LINE_TYPE, float, float, uint,
CDynGrenade)` (research 44's matches); its lines go through `FUN_005fff40` (the running point `DAT_0066bac8`, the colour
`DAT_0066bae0`, the alpha `DAT_00650d48`) to `FUN_0033b5f0`, the renderer's line (clipped to the view by
`FUN_0035f9c0`; an alpha under 0.992 goes to the translucent line list `FUN_003373b0` at 0x488df8, else
`FUN_00360030`'s packet: `PRIM` 0x49 -- a Gouraud line, blended, no fog -- and `TEST_1` 0x5000c, the Z test on).

**When.** Every frame, if all hold (the instructions 0x5970d4-0x597130, 0x597424):

- `DAT_003df1b0` (the player has control) and `DAT_006505f0` (the segment count, 100) are not 0;
- the controller's `+0x170` **bit 6 is set and bit 7 is clear**. Bit 6 is set in the player update (`FUN_00594cf0`,
  decomp 453627) on the fire button's press (the fire state 2) when the item is a hand grenade (category `'y'` = 0x79,
  §9.2) with one left (`FUN_005bdb00`); bit 7 is set at the release (decomp 453534, where the pressure falls under
  0.15 of the power and `FUN_005dfe30(body, 1)` fires); a weapon switch clears bit 6 (decomp 473853, 478914, 481592).
  So **the arc shows from the press to the let-go** -- through the whole power build-up, and gone as the throw clip
  starts, before the hand opens. The claymore (0x97) and the Detonator never show it; there is no cooking (§6).
- the view mode (`body+0x200`, research 83 §4) is **under 4** (`FUN_005b90f0`: not 4; `FUN_005b9990`: not above 4):
  third person and first person, not the 9x view nor a scope.

**What.** The throw the release would make now, worked out as `CZKit_TickExplosives` does (§4, instruction for
instruction: `GetThrowAnim` at 0x597178, `ComputeMaxVel` 0x597194, the aim's `asinf` clamped and `ComputeElevOfs`,
`lerp(0.05 max, max, power)`, `ComputeTimeToImpact`, the aimed correction under `DAT_006505c8`), from the controller's
power `+0x11c` as it is this frame -- **except the point**: `GetThrowAnim`'s table point (§3) through the body node's
matrix, where the release takes the hand bone's (2, 0, 0). Then (0x59732c-0x5974b0):

- `t_fall` = the later root of `-49 t^2 + vy t + h = 0` (`FUN_0050de20` with `0xc2440000`, `FUN_00575c50`), with
  `vy` the world velocity's y (sp+0x70) and `h` the table point's height: the time to fall to the feet's level.
- The impact point `p + v t_fall + (0, -49 t_fall^2, 0)` is worked out (sp+0xb0) and **never read**: no marker.
- `FUN_00598860(-1.0, 2 t_fall, 0, 100, {p, v})`: the curve `p + v t + (0, -49 t^2, 0)` from **t = -1 s** (the
  `lui 0xbf80` at 0x597498) to **`DAT_00650608` (2) x t_fall**, in `DAT_006505f0` = **100** steps. It is the analytic
  parabola: **no hull query, no bounce, no stop at the first collision**; it runs on under the ground to twice the
  fall, and starts a second back down the curve, behind and below the SEAL -- the Z test hides what is underground.
- The step is a float added up while under 1 (`add.s` 0x598a9c, `c.lt.s` 0x598aac): 100 steps of 0.01 reach
  0.99999934, and a closing segment ends on `t1` -- 101 segments. Each segment takes the alpha of its far end,
  `FUN_006000a0(f)` = `0.1 f + 0.75 (1 - f)` (`FUN_006000f0(DAT_006505f8 0.75, DAT_00650600 0.1)`), clamped to 0..1:
  **0.75 at the start fading to 0.1 at the end**.
- **The colour** (0x59742c-0x59747c): **(0.78, 0.78, 0)** -- `0x3f47ae14` twice and 0: the yellow -- or **(1, 1,
  0.8)** when the view mode is 3, the night vision (`FUN_005c80f0`). The colour is pushed (`FUN_00600190`) and popped
  (`FUN_00600150`) around the draw.

**The viewer** (`@s2u/scene` `throwArc.ts`: `THROW_ARC`, `throwArcTime`, `arcPoint`, `throwArc`; `viewer/src/grenade.ts`
`drawArc`): the same gate (holding, a thrown throwable with one left, `GrenadeSource.viewState` -- `./zoom`'s state --
under 4, pale in 3), the same launch as the release's through one function (`launchOf`, which `letGo` now uses too)
with the table point, and the strip as a `LineSegments` of 101 segments with per-vertex RGBA, blended, depth-tested,
unfogged, one pixel wide as the GS draws a line in the PS2 picture (*How thick*, below). The hook's `grenade().arc` gives its colour, segments, launch and ends.

**Does the toss follow it?** `test/throwArc.test.ts` flies `stepGrenade` from the arc's launch over an empty hull: every
frame's x and z are the arc's to 1e-6, and y sits exactly `g t dt / 2` under it (the flight is symplectic Euler, the
arc the closed form -- 0.8 units a second into the flight at 60 Hz, as in the game); the drawn strip is within 1.5
units of every frame to the fall. Without a posed body the throw that follows the let-go leaves from the arc's point at
its velocity (`test/grenade.test.ts`). With the posed body the release is the hand bone's, as in the game, so the toss
starts a few units off the arc's start (about 23 over the feet at the release frame against the table's 19.35, §8) --
the game's own mismatch, kept.

**Not found / not traced**: no console frame of the arc is in `scripts/parity/refs/` or `logs/parity/` (no grenade
frame at all); reCOM has no `CDynGrenade` or arc code. The translucent line list's own Z test (`FUN_003373b0`'s
renderer) is taken from the opaque path's (`ARC_DEPTH_TEST_PLACEHOLDER`). The line is one pixel of the PS2's 640x448
frame (r0001 `FUN_003b1200` D:L305270-305280; *was* written 512x448), which reads thinner on a large canvas; WebGL lines are one pixel wide, so the viewer's was thinner still at
high resolution until *How thick*, below. `FUN_005c9b30`, called first in the draw, was not read (it does not touch the arc's inputs).

*LANE-KILL B-06 (2026-11-21; reading of r0004, one reader, agent-mail `pilot/kill/item-1-arc-read.md`, pending review).*
r0004's arc `0x59cbb0` (the twin of `FUN_005970b0`) takes `asinf` of the body's aim y `actor+0x1450` (0x59cca4), clamped
0 to 55 degrees, plus the power's term -- the launch's own sequence (0x5c9640-0x5c9680) -- and the toss test through
`0x585280` (0x5852b8); the aim's x and z are not read, and nothing in it reads the camera's pitch. No world query: the
arc is drawn through walls, whether or not the release will be refused or the hand-open's cast skip the launch. The
page's `drawArc` now feeds the body's aim y (`viewer/src/throwAim.ts`, research 256 s5.3), live each drawn frame, to
`throwAnim` and `launchOf`, in place of the pitch's sine; no hull stop.

**How thick** (2026-12-24, the owner's word: "The yellow arc gets as thick as the original's"; the thickness a reading,
pending review; the drawing a browser adaptation). The packet is a GS line (`PRIM` 0x49, no antialiasing), so a segment
is one row of the 448-row frame, and the frame is stretched over the whole screen: a 448th of the picture's height, 2.4
pixels at 1080, 3.2 at 1440, 4.8 at 2160. The page's line was one pixel of its drawing buffer at every size. In every
picture but the PS2's the arc is now a strip of flat quads that thick (`viewer/src/throwArcRow.ts`,
`GrenadeSource.arcCamera`), laid out each frame for that frame's camera, with the line's colour, fade, points and depth
test. As a GS line steps, a segment nearer the horizontal is thick up the screen and one nearer the vertical across it;
a steep one's width is the same 448th, where the original's is one column of its frame. A picture of fewer than 448 rows has no
original: there the arc is one of its own pixels thick, never less (`ARC_MIN_PIXEL_ADAPTATION`, 1). The PS2 picture draws its 448 rows itself and keeps the line. The
Lightweight page is unchanged (its own ribbon, 1.5 rows). Held by `viewer/test/throwArcRow.test.ts`.

## 12. The blast on the player: damage, the thrower, the wall, the knock, the ears (2026-09-29)

The owner, playing offline: "should grenades be doing damage? they do not appear to be to myself, nor are they knocking
me." They were not. **Before this round:** offline, the page had no health at all -- `GrenadeThrower.explode` computed
`damageToPlayer` and nothing read it; the HUD's bar stayed full. Online, the match server's room applied the fragments to
every living SEAL in the radius with a line to its head, the thrower included and its team spared (friendly fire off),
and the page showed it (`hurt` -> the bar, `kill` -> the death); nothing moved the body, anywhere. The screen shake by
distance (research 83, `explosionShake`) was the only reaction, offline and on.

**The game's rules**, per actor a blast reaches (all in `socom2_game.elf.decomp.c`; the `.data` words read from
`game/disc/socom2_game.elf`, file offset = va - 0x4c5380 + 0x2f7a80):

| rule | value | source |
|---|---|---|
| who is reached | every actor whose `GetDamage` at its origin is over 0 (or any, for the flashbang `{`), with the line from the blast to its head node clear; in MP each client resolves its own SEAL (controller `+0x34`) -- **nothing asks who threw it: the thrower is hurt as anyone** | `FUN_005ac070` L464806-464850 |
| occlusion | the ray query from the projectile's point to the head node's world position (`FUN_0031dd90`); a hit on a blocker ends it unless `FUN_003c8310` lets the round through | `FUN_005ac070`; `FUN_005a0e70` L459110-459158 |
| the reach factor | `f = 1 - d^2 / r^2`, `d` from the actor's origin (the feet), `r` the ammo's `Explosion_Radius`; nothing at f <= 0 | `FUN_005a0e70` L459207-459224 (the factor L459221) |
| the effect timer | a frag sets the actor's slot-4 effect timer to `5 f` s (decaying at `recovery_factor` 2 a second, `FUN_005a50a0`); the flashbang slot 0 (2 s), the smoke `z` and `0x7f` slot 3, `}` slot 1; each is handed to the controller's `+0x50` -- the player's (`FUN_00597c00`) acts on slot 0 only (the white-out, section 9.5): **a frag's timer has no player effect** | `FUN_005a5250` L461250-461292; vtable 0x6694b0 + 0x50 = 0x597c00 |
| the ringing ears | the player (controller `+0x2c`: `FUN_005431f0` returns 1), any weapon but the shotguns `Q`-`T`: `.RINGING_EARS` played from the banks (`FUN_00344f30(0x65f160)`, not a zAnim) and channels 0-3, 5 and 6 (4 untouched) at **0.35 for 5 s**, then a linear 5 s return to full (`FUN_003410d0` L241137-241172: `t += dt/5`) | gate L459194-459206, ring L459229-459235, `FUN_003412f0(0x40a00000, 0x3eb33333, 0,2,1,3,5,6,-1)` L241197 |
| the fragments | `FUN_005a18b0`'s count (research 91 section 5); each `GetDamage` at the feet (full to r/2, 0 at r, x 14) at the round's piercing | L459236-459256 |
| the part a fragment strikes | the first of `DAT_006508e0` = 0.3, 0.6, 0.7, 0.8, 0.9, 1.0 over a draw names `DAT_006508d0` = bytes 00 03 02 01 05 04: **head 30 %, body 30 %, left arm, right arm, left leg, right leg 10 % each** (was `FRAGMENT_PART_PLACEHOLDER`) | L459240-459252; `.data` |
| the push, stored | when fragments struck and `GetDamage` at the feet is over 0: the blast point, `dmg / 14`, `r` (`FUN_0057ed10`; stored for the player: its controller's `+0x34` is `FUN_00544200`, returning 0) | L459261-459281; `FUN_0057ed10` L441094-441127 |
| the push, applied | from the root (the origin plus the y of `actor+0x2e8` = `skel_root`, bound at L419606): inside the radius (or dead), `f = clamp(1 - len^2 / r^2)`; **prone: no push, the `Prone cover` action in place**; standing or crouched: `Fall forward` or `Fall backwards` (`FUN_005807d0`) and the velocity `min(100, f x (DAT_0044c250 / 98.1) x (dmg/14) x DAT_0044c254 / mass)` -- the two scales are CharacterDynamics +0x0 / +0x4 (r0004 `DAT_0044f5e0` / `DAT_0044f5e4`), loaded from `dynamics.rdr` (`gravity` 235, `DamageToNewtons` 360: r0001 `FUN_0059ba80` D:L456657-456658, r0004 `FUN_005a15a0` D4:L497681-497682) over the constructor's 98.1 / 120 (LATER 1690, 2026-11-28; was built on the defaults, 7.187x short along the line; BLAST-LADDER-EXIT-r0004's bottom rounds agree) -- along the unit line, its y at least `50 f`; `DAT_0044c250` = 98.1, `DAT_0044c254` = 120 (L328368-328369), mass `actor+0xf84` = 90 (L419803) | `FUN_0057e770` L440940-441092 |
| the root's height | `skel_root` y at key 0 of `seal_stand` 11.48, `seal_crouch` 5.50, `seal_prone` 2.17 (`MOTION_P.ZAR`) | the clips |
| the knock's clips | on the ground in `Fall forward` / `Fall backwards`, `Land forward` / `Land backwards` (`FUN_005805b0`, via L441960-441985); at its end, alive, `Get up forward` / `Get up backwards` (L446653-446700); dead, state 8. The get-up leaves the SEAL standing whatever the stance: `FUN_00589aa0` pops the stack to its bottom (action 1, state 0) before it pushes the get-up (L446653-446677), and the get-up's pop writes `actor+0x174` from the top's state (`FUN_0028da00` L135104, vtable 0x406100 +0x14 = `FUN_0028dfb0`) -- stand (`mover.ts` `endAction`, review 2 m-1) | as cited; `animset.rdr` `Seal anim set`: `seal_fallforward01`, `seal_landforward01`, `seal_getupforward01`, `seal_fallbackwards01`, `seal_landbackwards01`, `seal_getupbackwards01` |
| the other throwables | the smoke (AN-M8): `Explosion_Damage` 0 -- nothing (not queued); the flashbang: reached without damage, the white-out (section 9.5) and the ringing, no fragments, no push -- the white-out only through this queue, past the line and the friendly-fire gate (P2, section 9.5: `FUN_005a5250`'s slot 0 from D:L459228 alone) | `FUN_005ac070` D:L464837-464840; `FUN_005a0e70` D:L459228; zweapon.rdr |
| camera shake, blur | the shake by distance is research 83's (kept); no blur or other screen effect in these functions | `FUN_005a0e70` |

For an M67 standing 20 units off: `f` from the root (11.48 up) is 0.976, the push 13.0 u/s away and **48.8 u/s up** --
the knock is mostly a hop (about 0.4 s in the air) and the fall clip, not a throw across the map.

The residual after LATER 1690's scale (reading, pending capture; LATER 1764): against BLAST-LADDER-EXIT-r0004's bottom-exit
rounds the room's own geometry is within 0.25 u/s an axis, not 2e-3. Two named unknowns hold it: the root height in the
bottom-exit pose (11.62-11.72 back-solved from the rise, against `ROOT_HEIGHT` 11.48) and the node GetDamage measures
from (BX120-4's p 5.329 in the port against the captured 5.3775). `knockSpeed.test.ts`'s 2e-3 holds on x/z; its y holds
only with the root back-solved.

**What the viewer does now** (`packages/viewer/src/net/blast.ts`, behind the shared sim; `packages/match/src/room.ts`
`blast`):
- `resolveBlast`: the reach, the line (the room's `segmentHit` to the head, as before), the factor, the ringing, the
  fragments on `fragmentPart`'s table, the knock. `blastKnock`: `FUN_0057e770` as above. `applyKnock`: lays it on a
  `Walker` (`Walker.knock` in `mover.ts`: off the ground at the velocity in the fall clip; the landing plays `Land
  forward` / `Land backwards`, then the get-up; `ACTION_CLIPS` and `SEAL_ANIMS` carry the four new clips, pinned to the
  disc's `motion.rdr`, `MOTION_P.ZAR` and `animset.rdr` by `test/locomotion.test.ts`).
- The room resolves each blast on every living SEAL (the thrower too; the thrower's team spared: friendly fire off,
  W3.R11), lays the knock on its own mover and sends the victim `blast` (the ring, the knock, the command it followed);
  the page's `NetClient` lays the same knock on its prediction (`WalkMode.knock`), and `NetPage` rings the ears
  (`../src/ringingEars.ts`: `.RINGING_EARS` played from the banks, the whole mix at 0.35 for 5 s, then faded back to full
  over `RING_FADE_SECONDS` = 5, `FUN_003410d0` L241137-241172).
- **Offline** the page now runs the same room in the page (`net/loopback.ts`, research 91 section 20): a grenade hurts,
  knocks and kills the player through exactly this path.

Tests: `test/netBlast.test.ts` (an M67 at 2, 5, 10, 20 units: 9-15 fragments of 140, dead; 50 and 100 units; the HE;
out of reach; the wall; the ringing; the knock's numbers and sides; prone), `test/knock.test.ts` (the mover's knock and
its clips, two movers agreeing), `match/test/roomBlast.test.ts` (a survivor knocked in the room, the thrower killed by
its own, the wall), `test/netDamage.test.ts` (the part table), `test/ringingEars.test.ts`.

**The ladder, capture-scored (layer (b), 2026-11-28, seat-kill; LATER 1619's owed item):** viewer `test/grenadeLadder.capture.test.ts` scores `resolveBlast` against GRENADE-BLAST-LADDER-r0004 (measured: the original running, a PCSX2 PC run, the thrower its own victim RUN into place, MP5, an M67; 98 rounds, 77 random states; zip sha256 04208c5d...38ba; the record EXTERNAL, read through `S2U_GRENADE_BLAST_LADDER_RECORD`, and the file SKIPS without it). Each round goes in at its own stance and its own dist_A (the lifted point: the factor and the count) and dist_B (the node: GetDamage). Rounds of one cell that share a random state count once. In each of the record's 22 groups (21 cells and the off-cell rounds), the dead, hit (a fragment landed) and reached counts lie inside the port's central 99% Poisson-binomial interval (4000 seeded draws a round). No cell is a named miss. The 50 u band (LATER 1707), standing and crouched pooled, died 10 of 10 against a port P(all dead) of 0.015: inside [3, 10], a named tension, still open for the two-console leg. Two port mutations turn the file red: a radius of 130 through the reach counts, and a damage of 4 through the band test only (with it all 66 per-cell lines still pass). PROVEN, capture-scored within the stated interval (the fresh review on ATLAS, 2026-11-28, PASS WITH FINDINGS): the REACH EDGE and the band's count. The per-cell dead and hit outcomes are 1-12 draws a cell: consistent with the port, not discriminating, so they are not filed as proven one by one. Named: the port counts a hit when a fragment is thrown, the record when a part word falls; they differ for a fragment on an armoured part under 15 damage (dist_B past about 142 u: standing 150 u only; no line changes). The 50 u death rate stays open.

### 12.1 Placeholders and readings (named in the code)

- `DETONATOR_KEPT_READING` (LATER 1129, 2026-11-18; `match/src/worldDrops.ts`; §9.7.1): the kit's Detonator is added
  when a claymore is in the kit and kept until the next kit is built. `FUN_005c74e0`'s owner list (`+0x830` ->
  `+0x6c4`, count `+0xe0c`, D:L480166-480177) is the live kit: the owner's kit embedded at body+0x5e0 (its count
  `+0x82c`, its items `+0xe4`): the kit's `+0x830` is its body (the body's constructor `FUN_00553ea0` hands the
  embedded kit its body, D:L419567-419568; `FUN_005be020` stores it, D:L474741), and `FUN_005c91b0` reads the same
  list as body+0x5e0's (D:L481634-481641; note-corrections-4, reading). The port's add at a take that brings a
  claymore (`worldDrops.ts` `walk`) rests on the live-kit reading: were the list the template, a taker who spawned
  without a claymore would get no Detonator from one he picks up (the fresh review's F2). Settles it: a capture of the
  original -- a SEAL with claymores down whose spent claymore slot takes a body's HE, then fires the Detonator (the
  read of `+0x6c4` is done: it is the embedded kit's own items).

- `FLASH_FRIENDLY_FIRE_READING` (P2, 2026-11-02; `viewer/src/net/blast.ts`; research 101 s4): 'spared' -- friendly
  fire off, a teammate's flashbang whites out no one: the room's PF-22 gate (`ffRefuses`) for the flash as for any
  blast, the page and the bots following the room (`blast.flash`). Rests on research 179 s8.2's disassembly and call
  graph (`OnWeaponHit`'s gate before `FUN_005ab850` -> `FUN_005ac070`, the only filler of the queue the white-out is
  reached from; section 9.5). Owed: a two-console capture of a teammate's Mark141 with friendly fire off.
- `KNOCK_TOP_MOUNT_CAP_READING` (LATER 1644 KNOCK-TOP-MOUNT-R4, 2026-11-28; `viewer/src/net/blast.ts`
  `topMountKnock`; reading, pending review): r0004's blast reaction (r0004 0x00583ad0, "ApplyBlastReaction" the atlas's proposed name, not r0004's; the twin of r0001
  `FUN_0057e770`) adds a clause r0001 lacks. It applies to a body that is not prone, whose current blend is type 46
  (`FUN_0057d220(.., 0x2e)`) with flag 0x20 on its top blend entry (D4:L481563-481569), read before the stack's pop
  (D4:L481585). Dead, or a push over 30 u/s (v^2 > 900): v = +10 x row 2 of the body's matrix, no rise (base (0,0,-1),
  D4:L363925, D4:L363935-363936), `Fall backwards` (D4:L481651-481679, D4:L481687-481688). Otherwise a push over 5 u/s
  is scaled to 5, its direction kept (D4:L481680-481685). The capture BLAST-LADDER-EXIT-r0004 (measured, one console,
  a PC run; external, zip sha256 0d945469fb506727338d58b4c162d590a9fdbdb8b07f399838fd989f9ef953f2) puts blend 46 at the
  ladder's head both ways, with flag 0x20 set only going DOWN. So the state is the TOP MOUNT (deck to ladder), the port's
  `ladderMountTop` (`KNOCK_TOP_MOUNT_STATE`). Its 11 valid rounds (52.9-67.9 u, dead and alive; 10 independent draws, TM-dev2 = TM-4) MEASURE the
  replace branch's speed, level, fall and branch: 10.0, level, `Fall backwards` (the fresh review, 2026-11-28, PASS WITH
  FINDINGS). NOT measured: the 30 u/s boundary -- all 4 alive rounds pushed 36-37.5 u/s from the rise floor alone, so the
  900.0 literal (D4:L481651) is a READING; and the direction -- the capture test carries the yaw from the record's own
  row 2, while the port uses the ladder lock (room.ts `layKnock`) and the record's row 2 drifts about 1.2-3.4 deg, so
  "along +row 2 (opposite the view yaw)" is a reading too. `viewer/test/knockTopMount.test.ts`
  (layer (a), no data) and `knockTopMount.capture.test.ts` (layer (b), `S2U_BLAST_LADDER_EXIT_RECORD`, skips without it)
  hold it; the room applies it in `layKnock` and on hostages, and the page lays the room's knock as sent. 'capped':
  the 5 u/s branch is built as read; no round reached it. Owed: a top-mount round alive with a push of 5-30 u/s (and
  the exit off the top under a blast, which one console could not reach, the record's "not settled" 2).
- `KNOCK_SIDE_READING`: which of the two fall clips -- the game puts the line through a VU0 matrix routine
  (`FUN_00306fd0`) on a stack copy of the actor's negated first row (L441044-441051) and takes `Fall backwards` for a
  positive third component; read as "pushed against the facing falls backwards".
- `PRONE_COVER_PLACEHOLDER` -- **retired 2026-10-05** (web sprint 28, PF-19): the clip is on the disc -- `GLOBAL` maps
  `Prone cover` (`DAT_003dece0`) to `guard_prone_cover` (research 179 §11.9); a living prone SEAL plays it in place and
  the others are sent it as an action code (`proneCover`, research 218 §3.2). Before: nothing played.
- `KNOCK_IN_MOVE_PLACEHOLDER` -- **retired 2026-10-05** (web sprint 28, PF-19; ruling PF.R38): r0001's `FUN_0057e770` has no
  state gate (r0004's twin has one, the top mount: `KNOCK_TOP_MOUNT_CAP_READING` above); the knock now releases the move, completes a pending swap and leaves a turret before the reaction
  (`KNOCK_LADDER_STATE_READING`, research 179 §11.7, 218 §3.1). Before: the viewer skipped the knock while a traversal
  move held the mover.
- `CORPSE_KNOCK_PLACEHOLDER` -- **retired 2026-09-29**: the game pushes the dead too (`FUN_0057e770` L440981: inside the radius *or dead*; state 8 at L441001; prone dead, `FUN_005a0950(actor, 3, 2)` L441013-441015), and so does the viewer now: `blastKnock(..., dead)` throws the SEAL the blast kills (the room sends the knock before the `kill`), the corpse lands in `Land forward` / `Land backwards` and stays down (`Walker.dead`), and a prone one plays the BODY list's prone death clip (`deathClip('blast', ...)`). Tests: `test/localDeath.test.ts`, `match/test/roomBlast.test.ts`.
- `KNOCK_REPLAY_PLACEHOLDER` -- **retired 2026-10-22**: the page replays from the mover it kept after command `after`
  (`WalkMode.replayKnock` / `rerunFrom`), the knock laid by `applyKnock` (`FUN_0057e770` D:L440981-441027) and the commands
  since run again. The same tick, and a command no longer kept, are still laid on arrival. Was: laid when the event came,
  the ticks between left to reconciliation.
- `RING_VOLUME_READING`: **retired 2026-10-24**. Research 202 sections 10–11 resolves group selection and the
  pre-square-law master curve. The implementation now leaves ring group 4, headset 7 and UI 14 untouched and keeps
  output volume/mute independent. The residual mixed-PCM quantization approximation has its own named reading there.
