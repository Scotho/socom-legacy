# 235 -- The explosives as built (web sprint 30, PF-35 / PF-36)

- Date: 2026-10-06 (web sprint 30). PF-35: a round's `IgnoreExplosionDI` (C4's) reaches the room's two blast
  consumers -- the player's queued blast ray and the scene destructible's line -- and nothing else (§1-§2). PF-36:
  `Volitile` -- damage on a resting claymore or PMN queues one detonation, a round's or a blast's, the chain a frame a
  link, its kills its owner's (§3-§5).
- Status: **reading, pending review.** Every value below is a read of the decompilation (`D:L<n>` of
  `socom2_game.elf.decomp.c` r0001) as research 194 §7 A11 gives it (194 is itself "reading, pending review -- not
  adopted", its L6; its PROVEN/STRONG maps to reading, research 206), or of the disc's `RUN/ZWEAPON.ZAR` `zweapon.rdr`
  (the fixture). Nothing here is a capture: the original's boundary cases are capture B's (owner list 5; §7).
- Sources: research [194](194-w2-a-combat-actor-gaps.md) §7 A11 (the bit, its two consumers, the data inventory, the
  script producer, the acceptance) and §8 (`IGNORE_EXPLOSION_DI_READING`'s disposition); [94](94-the-arsenal.md)
  L1038, L1309-1310 (C4's record) and its readings table (`IGNORE_EXPLOSION_DI_READING`, note only until now);
  [209](209-the-mutable-world.md) §13-§14 (the scene's health, `SceneHealth.blastAt`, `SCENE_BLAST_REACH_PLACEHOLDER`,
  ruling PF.R11); [213](213-crossroads-as-built.md) §5 (XR-08's bases: `bombBlast`, MPBOMB's record);
  [198](198-wave-2-review-and-implementation-plan.md) §4.1 WP10, §4.4 (the acceptance row). Ruling PF.R55 (proposed by
  the sprint's dispatch, the controller's to adopt). PF-36: 194 §9 A21 (the field, the bind, the callback's gates, the
  two dispatches, the acceptance and the owed gates, L209) and 94 L1330-1331, L1339, L1544 (`VOLATILE_READING`, note only
  until now); 198 §4.1 WP11, §4.3 step 9; [231](231-the-join-as-built.md) §2 (the pids, the envelope); ruling PF.R56.
- Code: `packages/scene/src/projectile.ts` (`ThrowableRecord.ignoreExplosionDI`, `throwableRecord`'s line,
  `IGNORE_EXPLOSION_DI_READING`); `packages/match/src/room.ts` (`blast()`'s `seen`, `sceneBlast()`'s clear line, both
  JSDocs); `packages/viewer/src/sceneHealth.ts` (`SCENE_BLAST_REACH_PLACEHOLDER`'s JSDoc). The tests:
  `packages/scene/test/projectile.test.ts`, `packages/match/test/roomBlast.test.ts`, `roomBarriers.test.ts`,
  `roomJoin.test.ts`. PF-36: `projectile.ts` (`ThrowableRecord.volatile`, its parser line, `CLAYMORE.volatile`,
  `volatileQueues`, `raySphere` and the readings of §6), `room.ts` (`fire`'s charges, `blast`'s charges, `chargeHit`,
  `flyGrenades`'s queue, `placed` from `throwGrenade`/`placeCharge`), `viewer/src/net/protocol.ts` (`placed`,
  `detonate`), `viewer/src/grenade.ts` (`tagOwn`, `detonateRemote`, `OWN_PID_READING`); the tests `projectile.test.ts`,
  `match/test/roomVolatile.test.ts`, `viewer/test/grenade.test.ts`. No game or emulator was run; no server but the
  tests' own was contacted.

## 0. The answers

| question | answer | source |
|---|---|---|
| Which rounds carry it? | `C4 Ammo` (ID 18) alone of the disc's 39 `ZAMMO` rows, a bare field | the fixture's `zweapon.rdr`; 194 §7 (`ammo-flags.json`) |
| Where does it live? | ammo `+0x28 & 2` (`FUN_003d43c0`), copied to projectile byte `+5 & 2` at construction | `FUN_003cb1a0` D:L320755-320756 |
| What does it change? | the actor's queued blast ray is not vetoed by a blocking hit; the world target's material loop is skipped | `FUN_005a0e70` D:L459192-459193; `FUN_003c80e0` D:L319096-319143 |
| What does it not change? | the radius, the fragments, the friendly-fire gate, the health and shield rules, the cones, the direct hit, movement collision, penetration | 194 §7 A11 |
| Which rounds carry `Volitile`? (PF-36) | `Claymore Ammo` (17) and `PMN Ammo` (44) alone of the 39 rows, a bare field (ammo `+0x28 & 1`) | `FUN_003d4400` D:L326522-326525; the fixture; 194 §9 A21 |
| What does it do? | damage on the charge at rest -- a round's or a blast's, nonzero at GetDamage's 1.0 minimum, the charge not already going off -- queues its detonation | `FUN_003c69c0` L318206-318216; `FUN_003c7600` D:L318763-318767 (§3) |
| What does the port leave open? | the hit geometry (a 5-unit sphere), the queue-to-explosion timing (the next frame), the chain's credit (the charge's owner), the online sender gates | §4, §6, §7 |

## 1. `IgnoreExplosionDI` and its two consumers

**The field.** The projectile constructor `FUN_003cb1a0`, D:L320755-320756, copies `FUN_003d43c0(ammo)` -- the ammo's
`+0x28 & 2`, set by the loader for a bare `IgnoreExplosionDI` -- into the projectile's byte `+5`, mask 2 (194 §7 A11;
94 L1309-1310). It is the **round's** (`ZAMMO`), not the weapon's: the port reads it off the `AMMO_TYPES` round as
`throwableRecord` reads `AccelerationFactor` and `ProximityDistance`, a presence test as `HasBackblast`'s
(`ThrowableRecord.ignoreExplosionDI?: true`). On the fixture (`projectile.test.ts`, "IgnoreExplosionDI is read as a
bare field: ..."): the 39 `ZAMMO` rows, `C4 Ammo` (18) the one with the field; `C4`'s record carries it, the M67's,
the claymore's and the PMN's do not. A data inventory, not proof that only C4 can acquire the bit (§2's script
producer).

**Consumer 1, the actor's queued blast ray** (`FUN_005a0e70` D:L459192-459193). The queued body ray (`FUN_005ac070`
D:L464837-464858 queues it -- "a queued ray is not itself proof it was unobstructed") is vetoed by a blocking hit only
when `FUN_003c8310(projectile)` -- the getter of the same bit, D:L319159-319162 -- is false; the radius and fraction
checks continue afterwards (D:L459208-459224). The port: `room.ts` `blast()`'s `seen` (the line from the blast,
lifted by `sightFrom`, to the head, `FUN_005ac070`'s stand-in) is true for a flagged record:

```ts
const seen = record.ignoreExplosionDI === true || !segmentHit(this.map.grid, sightFrom(point, head), head);
```

`resolveBlast` (`viewer/src/net/blast.ts`, unchanged) refuses only `!seen` (and no damage, no flash); the combat
report's `'occluded'` miss reads `seen` and so is never told of a flagged blast. Held by `roomBlast.test.ts` ("a C4
going off behind a wall hurts the SEAL whose head the blast cannot see ...": the charge 10 short of a 60-high wall,
the SEAL's feet 18 behind it, his head's line meeting the wall about 10 up; hurt with the bit, and the M67 from the
same feet at the same SEAL occluded as before).

**Consumer 2, the world target** (`FUN_003c80e0` D:L319096-319143). With the bit the collision-material attenuation
loop is skipped and the target returns eligible; without it the materials at `+0x24` can veto or reduce the squared
reach. The caller `FUN_003c7dd0` D:L318978-318992 invokes the target's damage interface only after it passes. Since
AD-5 (2026-10-16, 209 §13) the port has the loop: `sceneHealth.ts` `blastLine` / `reachGate`, on the line from the blast
to the target's bounds midpoint, the radius squared times each other surface's material PENETRATION against the line's
length squared, the first surface per owner in surface order (`REACH_HITS_READING`); the room's `sceneBlast` takes it with the map's materials
as `blastAt`'s `clear`, and the flag skips it:

```ts
r.ignoreExplosionDI === true || blastLine(this.map.grid, sightFrom(point, to), to, target, r.explosionRadius, penetration)
```

The cones are `GetDamage`'s factor after x14 now (the claymore's 1/32, the backblast's 0: `blastAt`'s `cone`).
*Was* (PF-35 to AD-5): no material loop -- PF.R11's stand-in, a segment from the blast to the nearest point of the
target's bounds meeting nothing but the target, skipped by the flag after the cones (`reaches(to) &&
(r.ignoreExplosionDI === true || segmentHits(...).every((h) => under(h.owner.path, target)))`, the claymore's 1/32 taken
as no reach). Held by `roomBarriers.test.ts` ("a C4's blast reaches a destructible whose line from the blast is blocked
by another surface ..."): a 10-high METAL_THICK kerb (PENETRATION 0) between the charge and a shield-10 barrier; C4
opens it, an M67 at the same point (rating 10, eligible on the shield) does not, and without the kerb the same M67 does;
since AD-5 an M67 opens it through a WOOD_THIN kerb (0.25). `MATERIAL_ATTENUATION_PLACEHOLDER` (note only, §6):
resolved by AD-5 (*was*: the port had no per-material reduction to skip).

## 2. What does not change, and the script producer

**Unchanged** (194 §7 A11: "This does **not** turn off projectile movement collision, bullet penetration, friendly
fire, radius, target-health eligibility, C4 shielding ..."; "replacing every check with a global `seen || isC4`
shortcut is insufficient"): the explosion radius, the fragments' law and the knock (`resolveBlast`), the friendly-fire
gate (`ffRefuses`, PF-22), the scene's shield and health (`blastAt`, `c4TargetAt`), the backblast's and the claymore's
cones (`reaches`), the direct hit (`directHit`), the flight's collision (`stepGrenade`). The flag is read by name at
the two lines above (`blast()`'s `seen`, now in `blastPlayers`, and `sceneBlast`), at two more in the room -- the
hostages' line (`blastHostages`) and a resting charge's (`blastCharges`, below) -- and at one on the page (below);
nowhere else. Held by `roomBlast.test.ts` ("the bit changes nothing else: ..."): a flagged C4 hurts no one outside its
radius behind the wall, spares the planter's mate behind the wall with friendly fire off, and in the open gives the
same `blast` and `hurt` events and health, to the draw, as the unflagged record. This test holds an invariance: it was
green before the change as after.

**The page.** `viewer/src/grenade.ts`'s own blast look (`damageAt`, the ring on the local body) runs no sight test (no
`segmentHit` or `seen` in the file), so it carries nothing; the page's offline blast on the scene's health
(`viewer/src/grenadeCore.ts`, `blastAt`'s `clear`) skips its line for the flag, as the room's `sceneBlast` does;
`resolveBlast`'s signature is unchanged (PF-23's parked branch edits `blast.ts`).

**The planted bomb.** `bombBlast` (XR-08, 213 §5) is a *scene* blast of MPBOMB's record (MPBOMB Ammo, 19): that round has
no `IgnoreExplosionDI` on the disc, so its line test stands for every destructible, the two demolition bases included:
`FUN_003c80e0` has no branch by target kind (D:L319096-319143). On MP12 the comm tower's `di3`, and after the tower's
death `di2`, refuses the SEAL base from a bomb planted behind the mast (213 §5, reading, pending review); the round is
still the planters', by the bomb's state 5. Player damage has since been built (research 332); this sentence's "no
player path" was PF.R32, retired 2026-10-16. *Was* (PR #405 as opened, never on `main`): a by-name exemption for the
two bases, `BASE_BLAST_LINE_PLACEHOLDER`, dropped 2026-10-22.

**The joiner.** A resting C4 rides the join envelope (PF-28, research 231 §2) as any charge: the flag is the record's,
which the room flies and the joiner's page reads from its own kit table, not the wire's -- nothing is added to
`JoinWire` (protocol 10; `roomJoin.test.ts`, "a joiner's envelope carries a resting C4 as any charge ..."). The
acceptance row's "reset/rejoin of a live flagged projectile" (194 §7; 198 §4.4).

**The script producer** (`EXPLOSION_SCRIPT_FLAG_READING`, note only). `FUN_003c82f0` sets the same bit, from
`FUN_0025ccb0` D:L107319: a script-created explosion (a FIRE_WEAPON command) can carry it -- "their flags should be
represented explicitly rather than inferred from an ammo label" (194 §7). The port's scene-run explosions (`bombBlast`,
the bridges' FIRE_WEAPON under PF.R32) carry no flag; owed: the writers of that call's argument.

## 3. `Volitile`'s callback and its gates

PF-36 (ruling PF.R56; research 194 §9 A21, with W2-B's cross-review folded in there). Every line below was re-read at
the decompilation (`socom2_game.elf.decomp.c` r0001) for this note; the grade stays **reading**.

**The field.** `FUN_003d4400` D:L326522-326525 reads ammo `+0x28 & 1`, the loader's bit for a bare `Volitile` (the
disc's spelling). Of the 39 `ZAMMO` rows only **`Claymore Ammo` (17)** and **`PMN Ammo` (44)** carry it -- the fixture's
`zweapon.rdr`, `projectile.test.ts` ("Volitile is read as a bare field: ..."); C4's, the M67's, the HE's, the AN-M8's
and the Mark141's rounds do not. The port reads it off the `AMMO_TYPES` round as PF-35's `IgnoreExplosionDI`, a presence
test (`ThrowableRecord.volatile?: true`, `throwableRecord`'s line after `IgnoreExplosionDI`'s); the baked `CLAYMORE`
transcription carries it, since it must equal the file's record.

**The bind.** `FUN_003caf60` L320625-320646 uses the bit to configure the model and bind the projectile at the model's
damage-interface field through `FUN_003158b0` (the node's `+0x94`, L215134); the bind's third argument is 0 -- "not a
demonstrated blanket recursive bind to every child" (194 §9). That is the projectile's bind; a scene destructible's
node is bound by `FUN_002740e0` D:L121213 with the third argument 1, which walks the node's subtree (D:L215135-215166;
213 §5). `FUN_003cb8a0` L320887-320891 constructs the interface with
the projectile as its owner: vtable 0x4083f0 (`CProjectileNodeEx`), whose `+8` hit callback `FUN_003d4b80` forwards to
`FUN_003c69c0` (L326966-326970).

**The callback** (`FUN_003c69c0`, D:L318195-318227; the target `param_1`, the incoming projectile `param_3`):

| gate | source | the port |
|---|---|---|
| `GetDamage(1.0, incoming, target+0x54)` nonzero | L318206-318207 | `volatileQueues(base)` on the base at the charge (below) |
| the target's state `+0x0a` not 5 or 6 (going off) | L318208-318214 | `VOLATILE_STATE_GATE_READING`: not `'detonated'`/`'removed'`, no `trigger`, not already queued |
| offline, or the target's `+4` bit 3 (the local owner; writers D:L474035-474037, L479350-479364) | L318214 | the room is the one authority (`VOLATILE_SENDER_GATE_READING`, note only) |
| state `+0x0a = 3`, stage `+8 = 2` | L318215-318216 | the room's queue (`Flying.queued`), `trigger` at the next frame |
| online, `002c1420` when `+4` has 0x08 and 0x04 and not 0x10 and subtype `+9` is not 1 or 2 (unsigned: 0 passes) | L318217-318221 | the `detonate` event to every page (the room's broadcast; `VOLATILE_SENDER_GATE_READING`) |

**GetDamage's 1.0** (`FUN_003c7600`, D:L318644-318830; the brief's transcription). The function first takes the
incoming's state: 5 or 6 (going off, D:L318701-318708) is the explosion branch -- `Explosion_Damage` (`FUN_003d4510`) +
the weapon's `Damage_Modifier`, by the distance over `Explosion_Radius`: 0 past it, linear from half of it
(D:L318708-318736); else the round's branch -- `ImpactDamage` (`FUN_003d4530`) + `Damage_Modifier`, full to
`Effective_Range` and linear to 0 at `Maximum_Range` (D:L318737-318762). Then **`if (base == 0.0 || base < param_1)
base = 0; else base = FUN_003c5950(base)`** (D:L318763-318767; `FUN_003c5950` L317012-317016 is `x 14.0`): the first
argument is a **minimum on the base before its x14**, not a test of any nonzero raw damage (194 §9: "keep its
returned-nonzero predicate rather than substituting final damage >= 1"). After it, a claymore's (type 0x99) damage is a
32nd outside its cone (D:L318770-318781) -- which leaves it nonzero -- and a backblast's (0x9f) is 0 offline and 0
outside its cone online (D:L318784-318828). So `VOLATILE_MIN_DAMAGE_READING = 1` and the port's predicate
`volatileQueues(base) = base !== 0 && base >= 1`, `base` the port's damage law at the charge over `DAMAGE_SCALE`:
`bulletDamage(record, distance) / 14` for a round (null past `Maximum_Range` is 0), `fragmentDamage(Explosion_Damage +
Damage_Modifier, Explosion_Radius, distance) / 14` for a blast. The M4A1 (2.3 + 0.3, full to 6000 units, 0 at 10000) queues
a claymore to about 8460 units, where its base falls to 1.0; a round whose base falls under 1.0 queues nothing (`roomVolatile.test.ts`, the zero-damage test, on
a 100-unit test rifle: 0.6 at ~88 units).

**A finding against the dispatch.** The dispatch's blast test read "one outside a claymore's cone does not". By
`FUN_003c7600` the claymore's 32nd follows the 1.0 minimum (D:L318770-318781 after D:L318763-318767): a PMN 100 units
behind a claymore takes 16 / 32 x 14 = 7, nonzero, and **is** queued. The port follows the source: the cone does not
bind a charge (the backblast's still does, `backblastReaches`), and the test's title says so ("one behind a claymore's
back still does ..."). Unlike `sceneBlast`'s PF.R11 stand-in, where "the claymore's 1/32 is taken as no reach" stays.

## 4. The port's dispatch and the chain

**The two dispatches.** Both the direct impact (`FUN_003c8920` D:L319417-319418) and the explosion's target walk
(`FUN_003c7dd0`, raw 0x3c7e74-0x3c7e8c, after `FUN_003c80e0`'s visibility; the decomp's `(**(code **)(*piVar2 + 8))()`
on node `+0x94` at its `+0x1c` target) call the interface with the incoming projectile. The room's two are:

- **A round** (`Room.fire`): once the round's walk is done (the bodies, the world, a scene destructible that takes it,
  MAP-06), each resting volatile charge whose sphere of **`CHARGE_HIT_RADIUS_PLACEHOLDER` = 5 units** (`raySphere`,
  `@s2u/scene`) the round enters **before where the walk stopped** -- the surface it stopped at, else the range spent --
  is struck, nearest first: `chargeHit(f, bulletDamage(record, distance) / 14, shooter)`. A muzzle inside the sphere
  strikes it only facing it (the direction's dot with centre minus muzzle at or over 0): a prone shooter at his charge
  firing away does not set it off. **The charge is no surface of the walk** (`CHARGE_ROUND_PASS_READING = 'passes
  untouched'`): it neither cuts the round's range (`penetrate`'s 0.97 for a body) nor stops it, so the round ends at
  the next real surface and the `shot` event's `to` names that surface, never the charge (the fix round of the review
  of d76fc4ac: as an extra surface of the walk at `BODY_PENETRATION`, a range cut short past the charge made it the
  path's `hit` -- a bodiless shot ending on the charge with no material). `roomVolatile.test.ts`: "a round that hits a
  charge continues to the wall behind it; ...". A charge is no body: not in `bodies`, no `shot.body`, no hit counted (`countShot`, PF.R20), no combat
  report. Where the charge is now -- a resting charge does not move, so the rewind does not apply.
- **A blast** (`Room.blast`), after the players' loop and before `sceneBlast`: each other resting volatile charge
  within `Explosion_Radius` of the point, the backblast's cone applied (`backblastReaches`), the line from the blast's
  lift (`sightFrom(point, charge)`) to the charge clear of the hull -- skipped for IgnoreExplosionDI, as the players'
  `seen` is (PF-35, §1) -- is `chargeHit(f2, fragmentDamage(...) / 14, owner)`. The distance is to the charge's centre
  (the bounds owed with the sphere). No friendly-fire gate: the callback has none, the charge is no body.

**`chargeHit`** (`room.ts`): `volatileQueues(base)`, the charge volatile, at rest, not triggered and not queued -- else
nothing; then `queued` and **`{ type: 'detonate', pid, by }`** to every page (`by` the shooter, or the blast's owner,
null for a departed one).

**The chain's timing** (`VOLATILE_CHAIN_TIMING_READING = 'next game frame'`). `flyGrenades` turns every `queued` into
`trigger` (`+0xc4`, the Detonator's and the proximity trip's queue: `FUN_003c8740` "the next tick detonates it") at the
**start** of each game frame, and `stepGrenade` explodes it in that frame. So a charge hit by a round goes off on the
next frame (`fire` is decided before `flyGrenades` in the room's step), and a chain moves **one frame a link whatever
the flying list's order** -- setting `trigger` inside `blast()` would let a later list entry go off in the same frame
and an earlier one a frame later. `chargeHit` only marks: the chain's blast runs from `flyGrenades`, never inside
`blast()` (no re-entrancy). The source's own state-3-to-explosion timing and chain order are owed (§7).

**The credit** (`VOLATILE_CREDIT_READING = 'charge owner'`). The queued charge's blast is its own `blast(f, point)`,
with its own `thrower(f)`: its kills are its owner's, as a Detonator's are; the shooter and the first blast's owner get
nothing; a departed owner's charge kills as `'orphan'` with his name (m-13 of review 2). The original's credit for a
chained detonation is unread.

**Once** (`VOLATILE_STATE_GATE_READING`). A charge queued, triggered (a Detonator, a proximity trip), detonated or
removed is refused: a round and a blast on the same frame, a Detonator plus a round, a proximity trip plus a blast each
give one `blast` (a spy on `Room.blast` in `roomVolatile.test.ts`). The queue is per flying entry: a new round's
`clearAir` takes it with the air.

**The page.** `GrenadeThrower.tagOwn(kind, from, pid)` names the page's own copy (the room's `grenade` broadcast skips
the thrower, so its copy has no pid until the room's **`{ type: 'placed', pid, kind, from }`** to the thrower alone,
sent by `throwGrenade` and `placeCharge` after the broadcast: `OWN_PID_READING`, a port rule); `detonateRemote(pid)`
sets a resting copy's `trigger`, so its next frame's step explodes it through `explode` -- the sound, the scorch, the
smoke and the explode listener (a live event, not a hydrate); an unknown pid is ignored. `joinState.ts` needs nothing:
a queued charge is a resting one for one frame; a joiner at that frame sees it detonated the next. `OWN_PID_READING`
also gives the owner's page a pid for its own projectiles, which PF-28's "a rejoin's own projectiles" gap (research 231
§2, `ownProjectiles`) could use -- not built on here.

## 5. The wiring (LANDED: sprint 30 wave 4, on ONE-WIRE's shared modules)

PF-35 owes none (no held file is touched). **PF-36's is LANDED**, once: the `netPage.ts` page side first (the commit
`feat(web/net): netPage -- the drop/taken/kit and placed/detonate cases`), the page wiring in sprint 30's wave 4 (the
commit `feat(web/viewer): sprint 30 wave 4 -- PF-34/36/37's hooks in PART_DEPS and the test room's deps; takeKit in
MatchFirearm`) on ONE-WIRE's modules (research 222). The twin this section first owed (`main.ts` plus a
`matchMount.ts` copy of empty stand-ins, PF.R53) is gone with ONE-WIRE: the two hooks are the throwables' part's,
listed once, and the front end's switch (`./matchCore` `FRONT_END_CAPABILITIES.throwables` false) refuses them -- no
stand-in, `NetPage`'s own `?.` skipping the dep it was not handed. The gap this section recorded (the owner's copy of a
claymore not going off, the others' copies ignoring `detonate`) is closed on `/testroom`. Line numbers are the wave 4
commit's.

| owed line | where it landed |
|---|---|
| `NetPageDeps.tagOwnProjectile?(kind, from, pid)` and `detonateProjectile?(pid)` | `netPage.ts` L66, L68 (the page side's commit) |
| the event switch's `case 'placed'` and `case 'detonate'` | `netPage.ts` L1158-1159 (the page side's commit) |
| the two hooks owned by the part -- one line | `matchNet.ts` L64 `PART_DEPS.throwables: ['remoteGrenade', 'ownProjectiles', 'tagOwnProjectile', 'detonateProjectile']`: owed by a page whose switch has the throwables on, refused at run time and in the typecheck (`PageDeps<C>`) from one that has them off; nothing in `PART_DEFAULTS` or the shared literal |
| `main.ts`'s deps after `ownProjectiles` | `main.ts` L1940 `tagOwnProjectile: (kind, from, pid) => grenade.tagOwn(kind, from, pid),` and L1941 `detonateProjectile: (pid) => grenade.detonateRemote(pid),`, in `connectNet`'s `matchNetDeps` call |
| ~~`matchMount.ts`: `tagOwnProjectile: () => {}`, `detonateProjectile: () => {}` (asymmetric)~~ | **not needed**: the front end's switch has the throwables off; it hands neither and is refused both (a late joiner's projectiles go through `remoteGrenade`'s empty default, as before; there is no separate late-join capability) |
| ~~`matchMount.test.ts`'s pins of the twin~~ | in ONE-WIRE's shape (below) |

**The tests.** The page's (landed with `netPage.ts`): `netPageRound.test.ts` "placed and detonate reach the deps
(tagOwnProjectile, detonateProjectile); an older room sends neither and nothing changes", beside "a page built without
tagOwnProjectile or detonateProjectile ignores placed and detonate (each dep optional)". Wave 4's: `matchNet.test.ts`
"sprint 30 wave 4: PF-36's tagOwnProjectile and detonateProjectile are the throwables', PF-34's drops and kitChanged
the world drops' -- owed by /testroom and handed on, refused from the front end", its typecheck line (the front end
handing `detonateProjectile` is an error) and "sprint 30 wave 4: /testroom hands PF-36's two charge hooks and PF-34's
drops and kit; the front end none (its switch has both parts off)" (the two `main.ts` lines as text);
`matchMount.test.ts` "PF-34 / PF-36: the front end mounts no throwables and no world drops (its switch), so no hook of
its own; /testroom hands all four". PF-28's pin (`matchMount.ts` names no `ownProjectiles`) still holds. The dep is
`tagOwnProjectile`, not `ownProjectile` (the dispatch's name): one letter from PF-28's `ownProjectiles` was a trap (the
review of d76fc4ac).

## 6. Readings and placeholders

| name | where | status |
|---|---|---|
| `IGNORE_EXPLOSION_DI_READING` | scene `projectile.ts` (`room.ts` `blastPlayers`, `blastHostages`, `blastCharges`, `sceneBlast`; viewer `grenadeCore.ts`'s offline `blastAt`) | `'both blast consumers'`: `FUN_005a0e70` D:L459192-459193's veto and `FUN_003c80e0` D:L319096-319143's material loop, nothing else (§1-§2; was research 94's *note only* row). Owed: capture B (C4 on a barrier with a SEAL behind it: projectile `+5`, the queued ray's hits and the damage recorded) |
| `EXPLOSION_SCRIPT_FLAG_READING` (*note only*) | -- | a FIRE_WEAPON's explosion may set the bit through `FUN_003c82f0` (caller `FUN_0025ccb0` D:L107319); the port's scene-run explosions carry none. Owed: read (the writers of the call's argument) |
| `MATERIAL_ATTENUATION_PLACEHOLDER` (*note only*; named in viewer `sceneHealth.ts`'s doc) | -- | resolved 2026-10-16 (AD-5, 209 §13-§14): the collision-material loop of `FUN_003c80e0` is read (D:L319096-319143; the target node and its `+0x94` object's nodes skipped, D:L319104-319108) and built as `blastLine` / `reachGate`, which the room's `sceneBlast` takes; the flag skips it. *Was*: the port did not have it, `SCENE_BLAST_REACH_PLACEHOLDER`'s clear line stood in for it |
| `VOLATILE_READING` | scene `projectile.ts` (`room.ts` `fire`, `blast`, `chargeHit`) | `'damage queues a detonation'`: ammo `+0x28 & 1` (`FUN_003d4400` D:L326522-326525; Claymore Ammo 17, PMN Ammo 44), the interface bound (`FUN_003caf60` L320625-320646), its callback `FUN_003c69c0` reached by a round and a blast (§3-§4; was research 94's *note only* row, resolved there). Owed: capture B (a claymore shot, a PMN in a blast) |
| `VOLATILE_MIN_DAMAGE_READING` | scene `projectile.ts` (`volatileQueues`; `room.ts` `chargeHit`) | `1`: GetDamage's minimum on the base before its x14 (`FUN_003c7600` D:L318763-318767; §3); the base by the port's `bulletDamage` / `fragmentDamage` over 14. Owed: the incoming point the original measures from (the projectile node's) |
| `VOLATILE_STATE_GATE_READING` | scene `projectile.ts` (`room.ts` `chargeHit`) | `'not detonated, not triggered'`: states 5/6 refused (L318208-318214) as `'detonated'`, `'removed'`, `trigger` or the room's queue. Owed: capture B (a simultaneous fuse, hit and Detonator) |
| `VOLATILE_CHAIN_TIMING_READING` | scene `projectile.ts` (`room.ts` `flyGrenades`) | `'next game frame'`: the queue becomes `trigger` (`+0xc4`) at the next frame's start, whatever the list's order (§4). Owed: the source's state-3-to-explosion timing and chain order (194 §9 L209; 198 §4.1 WP11) |
| `VOLATILE_CREDIT_READING` | scene `projectile.ts` (`room.ts` `blast`) | `'charge owner'`: the chained blast is the charge's own, its owner's kills; the shooter nothing; a departed owner's 'orphan' (§4). Owed: read or capture B (the original's credit for a chained detonation) |
| `VOLATILE_SENDER_GATE_READING` (*note only*; named in server `room.ts` `chargeHit`'s doc) | -- | the online local-owner gate (`+4` bit 3, L318214) and the sender gates (`FUN_002c1420` on `+4` 0x08 and 0x04 set, 0x10 clear, subtype `+9` not 1 or 2, L318217-318221): the room is the one authority and tells every page (§3). Owed: capture B (online replication of a chained detonation) |
| `CHARGE_HIT_RADIUS_PLACEHOLDER` | scene `projectile.ts` (`room.ts` `fire`) | `5` units: the sphere about a resting charge a round must enter; a muzzle inside it strikes only facing the charge (§4). Owed: the claymore's and the PMN's model bounds and the original's collision surfaces that reach the interface ("geometry reach owed"; capture B) |
| `CHARGE_ROUND_PASS_READING` | scene `projectile.ts` (`room.ts` `fire`) | `'passes untouched'`: the charge is no surface of the round's walk -- no range cut, no stop; the round ends at the next real surface (`shot.to`), no hit counted (§4). Owed: read (whether `FUN_003c8920` stops at, or is slowed by, the charge's node) |
| `OWN_PID_READING` | viewer `grenade.ts` (`tagOwn`; `room.ts` `throwGrenade`, `placeCharge`) | `'placed event'`: the room tells the thrower or placer alone its pid; the page tags its own copy by kind and launch point -- a port rule, no original counterpart (§4); the wiring owed (§5) |

## 7. Owed

- Capture B (owner list 5, an addition): a C4 on a Vigilance barrier with a SEAL behind it and a wall-adjacent target
  -- the body's `+5` byte, the queued ray's hits and the damage recorded (194 §7's runtime certification).
- The blast ray's hit record (`FUN_0031dd90` D:L319056): which surfaces it holds, one per model or node
  (`REACH_HITS_READING`, 209 §14). *Was*: the material loop's order and exclusions, owed until the port grew the loop
  (AD-5 read them: `blastLine`, 209 §13).
- The script producer's writers (`EXPLOSION_SCRIPT_FLAG_READING`).
- PF-36, capture B (owner list 5, additions): a claymore left by a quitter and shot by another (the owner departure);
  two claymores side by side, one shot (the chain's order and its frame gap); a PMN in a grenade's blast; a fuse, a
  round and a Detonator on the same frame -- each recording the target's state `+0x0a` and stage `+8`, its `+4` owner
  flags and the hit callback (194 §9's original sequence). They settle `VOLATILE_CHAIN_TIMING_READING`,
  `VOLATILE_CREDIT_READING`, `VOLATILE_STATE_GATE_READING` and `VOLATILE_SENDER_GATE_READING`.
- PF-36, the geometry reach (`CHARGE_HIT_RADIUS_PLACEHOLDER`): the claymore's and the PMN's model bounds and which of
  their collision surfaces reach the interface (`FUN_003caf60`'s bind, third argument 0: not every child) -- a disc
  read of the models the fixture lacks; and whether a round stops at the charge (`CHARGE_ROUND_PASS_READING`).
- ~~PF-36, the wiring (§5)~~ LANDED in wave 4, once, in ONE-WIRE's modules (§5); still owed: the gate's browser run of
  a claymore shot in the room going off on its owner's page and the others'.

**The regression (sprint 30's browser gate, `remoteCombat.spec.ts:422`, 2026-10-06).** Test 3 failed twice, the same
way: on ALPHA's page BRAVO's claymore went off when CHARLIE fired his Detonator. **Root cause: not an ownership fault but
PF-36's chain** -- the spec sets the two SEALs' claymores down 20-40 units apart (CHARLIE stands in BRAVO's clear view,
`meet()`), each facing away from the other; CHARLIE's Detonator sets off his own only (`Room.detonate`, by owner, held),
and its blast meets BRAVO's charge inside its 250 with the line clear: behind the claymore's back the damage is a 32nd,
which follows GetDamage's 1.0 minimum (§3, D:L318763-318781) and stays nonzero, so the room queues BRAVO's charge and
tells every page `detonate`, by CHARLIE (§4) -- exactly ruling PF.R56's "two claymores side by side chain". The spec
was written before PF-36, when no blast reached a charge; the dispatch's own reading ("outside a claymore's cone does
not") would have kept it green, the source's does not (§3's finding). Neither the room nor the page was at fault: a
`pid` is the room's one serial per round across every owner (PF-28), `tagOwn` touches only the page's own pid-less
copies (`!remote`), and the Detonator path never calls `chargeHit`; NET-FIX2/3's stale give-back and backlog replay
touch neither (a charge and the Detonator are not timed requests: never `stale`, never replayed). **What the unit tests
missed:** a third player -- every PF-36 room test had one owner's charges or a shot, never another seat's Detonator with
its own claymore going off beside them. Now held: `roomVolatile.test.ts` "three seats: CHARLIE's Detonator sets off his
own claymore only ..." (the owner scope, his charge beyond the chain's reach) and "three seats, the gate's layout: ..."
(the chain reproduced, by CHARLIE); `grenade.test.ts` "a detonate for one pid fires only that copy; tagOwn never tags
another owner's copy ...". The spec's test 3 now holds what is true under PF.R56: BRAVO and CHARLIE each lay one
claymore (the review's finding: BRAVO's second placement never landed because his FIRST claymore, set off about 5 u in front of him, killed him -- the port's `resolveBlast` with the 1/32 rear-arc record kills an unarmoured SEAL just behind his claymore in ~90% of draws (12-13 fragments x 7 against an 8 HP head) and `matchFirearm` drops a dead SEAL's trigger, while `selectEquipment` and the `ready` poll have no alive check; the pouch holds four claymores, so it was never a count. Whether the original's 1/32 leaves the placer dead that often is a parity question for capture B), CHARLIE's Detonator sets off his own on every
page (the others' through `launchRemote`'s owner test) and its blast sets off BRAVO's by the room's chain (`detonate`
by CHARLIE on every socket, once; each claymore one blast on every page); another player's Detonator alone leaving a
charge is held by the unit tests above. For the controller: if the owner rules the claymore's back is no reach for a
charge (the dispatch's reading), that is a one-line change in `Room.blast` (`claymoreCone` before `chargeHit`) and
§3's finding retracted -- not made here.

## 8. The PMN's trip told to every page (MINES-ROOM, 2026-11-12)

- Status: **reading, pending review.** The finding is source inspection of this tree and a unit probe; the parity is a
  read of the decompilation (r0001). No capture, no browser run, no two-client run; no game or emulator was run.
- Sources: the mines investigation of 2026-11-12 (`agent-mail/evidence/mines-investigation-2026-11-12/REPORT.md`, its
  H1 and Fix A; outside the repository); research [85](85-grenades.md) §9.7 (the PMN),
  [181](181-c3-combat-hud-effects.md) §2.4 (`PMN_FRIENDLY_READING`); this note's §3-§4 (`chargeHit`'s `detonate`). The release
  controller's ruling (2f, ~00:27Z): the room half only in v0.4.20, the page half deferred (LATER 930).

**H1, the finding (source inspection).** The room trips an armed PMN in `flyFrame` (match `src/room.ts`) against the
living players' origins (`proximityTripped`, scene `projectile.ts`) and blasts it, but until this change it broadcast
`detonate` on an explosion for C4 alone; `chargeHit` (§4) was the only other sender. The pages trip their own copies in
`fly` (viewer `src/grenade.ts`) against their own feet and the snapshot bodies with Alive set, and the room kills the
victim before that tick's snapshot is built (`flyGrenades` runs before the snapshots), so another player, a spectator
and a replay mostly saw no explosion and a ghost mine stayed drawn and armed on their pages until the air was cleared.

**The unit probe** (a scratch vitest file against the real `Room`, outside the repository; NOT a capture): 240 trips,
every one lethal; **0** `detonate` sent; in 186 of the 240 (**77.5 %**) no snapshot showed the victim alive within 10 u
of the mine, so no page could trip its copy at all. The remaining 54 were reasoned about, not run.

**What the original does (reading).** One authority per mine: a PMN joins the proximity list only offline or on its
owner's console (`FUN_005bc730` D:L474105-474108), whose actor tick tests it (`FUN_00543930` D:L410281-410305: the 3D
squared distance against `ProximityDistance` squared, no team test), and that console sends the trip on the wire
(`FUN_003c7170` D:L318487-318496); the other consoles advance their copies from what they receive.

**The change (the room half).** `flyFrame` keeps `proximityTripped`'s answer and, on the frame's explosion of a PMN it
tripped on that frame (the trip and the explosion are one frame: `stepGrenade` turns a set trigger into the explosion
the same step), broadcasts `detonate {pid, by: null}` -- C4's message, to every page, the spectators and the recorder,
no `except`. An existing message sent in one more case: no protocol change (V20.R11). A PMN a blast or a round queued
is told once, by `chargeHit` with its `by` -- also when the same frame then trips it by proximity: the trip's
`detonate` skips a PMN already `queued` (`tripped && !f.queued`). The first build (3ff6e742aa) told such a PMN twice,
`{by}` then `{by: null}`, when `chargeHit` ran earlier in that frame's walk (a claymore laid before the PMN, or the
first of two PMNs one walk-in trips); its fresh review found it and the MINES-ROOM fold made it so, no timing change
(`queued` stays set until the next frame's start). The room as the mine's one authority is a
port's adaptation of WHERE the test runs (the original's is the owner's console), labelled at the change.

**The page, unchanged.** It still trips its own copy (LATER 930 for the half that stops it, which needs the page to know
its room announces trips). Either order ends in one explosion: `detonateRemote` sets the trigger of a copy at rest only
(a copy already `detonated` is passed over), and `proximityTripped` passes over a copy whose trigger is already set.
The placer's OWN copy takes the room's `detonate` only once `tagOwn` has given it the room's pid (its launch point
matched within 0.01, `OWN_PID_READING`); if it does not match, the room's message is ignored and the page's own trip
still sets the copy off, as today.

**The page half, built (LATER 930, 2026-11-20; reading, pending review).** Online the page no longer trips any PMN copy
itself: `GrenadeCore`'s `fly` and `startAged` (viewer `grenadeCore.ts`, under both `GrenadeThrower` and the Xbox page's
`walkingGrenades`) skip `proximityTripped` while `online()` (`roomTrips`), so the room's
`detonate` is the one trip; offline (no room) the page still trips its copies. The page knows its room announces trips
without a welcome field: every host runs v0.4.27 (the main controller, 2026-11-20; central's version check refuses an
older host), and MINES-ROOM shipped in v0.4.20. The false trips it ends: the page's own corpse's feet (the original's dead
never trip, `FUN_00550ef0` D:L418112-418114) and any snapshot body the room does not test. The room's trip origins are
the living players and the targetable hostages (`room.ts` `flyGrenades`' `living()`, `PMN_HOSTAGE_TRIP_READING`), so a
hostage still trips a PMN online, through the room. A consequence: the placer's own copy left untagged (no `placed`
matched within 0.01) is set off by nothing online. Held by: viewer `test/grenade.test.ts` "RED: LATER 930" (two) and
"LATER 930 -- offline"; `test/xboxWalkingGrenades.test.ts` "RED: LATER 930" (the Xbox page). Not covered (the review's F1): a replay's page is online (its NetPage) with no room, so a recording made
before v0.4.20 -- no `detonate` recorded for a PMN's trip -- no longer shows its PMNs go off while it plays; the fold's
snapshot trip (`REPLAY_PMN_TRIP_READING`) serves a seek only. Its own row is owed.
Also not covered (the mines re-cut review's A-F1, 2026-11-22): the Xbox page's source answers `online: () => true`
unconditionally (`xboxPrototype/walkingGrenades.ts` ~:129) while its runtime can mount with no room
(`walkingRuntime.ts` ~:73-79), so there no PMN copy is tripped by anyone. Moot if no charge can be placed on that
page without a client (`ThrowWire`'s `client()` throws with none, `walkingGrenades.ts` ~:159); not established. The
page is frozen (ENGINE-CONVERGENCE): named here, not changed.

**A refused placement, told (LATER 929, 2026-11-20; product track: the telling only).** The room's refusals of a placed
claymore or PMN that an honest page reaches after it drew and spent the charge (net cap, charges down, wading, ground,
charge far, charge walled -- `hand far`, `hand walled` before HAND-WALLED-KEYS, 2026-11-28) now send `stale` (request 'throw', its seq), as `launchRocket`'s do (LATER 503). The page's
`giveBack` takes back the oldest pid-less own copy of that kind and, with no claymore of its own left down, lowers the
Detonator. The refusals' rules are unchanged (`START_REACH_PLACEHOLDER`, `CHARGE_HAND_HEIGHT_PLACEHOLDER` stand); C4's
refusals stay untold, and so does 'not alive' (a page dead with its placement in flight keeps its drawn copy; the
review's F4, a dead page's drawing only). Two races are left (the review's F3): an accepted copy that `placed` never tags
(its point off by more than 0.01) is the oldest pid-less copy and would be taken in place of the refused one; and a
refused copy already set off on the page is not taken back. Held by: match `test/roomEquipment.test.ts` "LATER 929" (two); viewer `test/grenade.test.ts`
"LATER 929" (two) and `test/xboxWalkingGrenades.test.ts` "RED: LATER 929" (the Xbox page's `staleThrow` -> `giveBack`).
The replay folds the recorded `detonate` (`fold.ts` `foldCharge`: a charge's set-off at its tick, once) and a replay
played on sets its copy off at the event; `REPLAY_PMN_TRIP_READING` (the fold's trip off the snapshots, for a recording
made before this change) stands.

Held by: match `test/roomEquipment.test.ts` "the PMN's trip is broadcast as `detonate`" (a lethal and a non-lethal
walk-in: both players, a spectator and the recorder get it once, before the kill; a claymore is no proximity trip),
`test/roomVolatile.test.ts` (a proximity trip plus a blast: one `detonate`, the room's; was `[]`; and the fold's two
cases -- the claymore laid first, two PMNs one walk-in trips: one `detonate` per pid, `chargeHit`'s with its `by`);
viewer `test/grenade.test.ts` "a PMN tripped by the page and by the room's `detonate`" (either order: one explosion, no
throw, no copy left at rest; the placer's own copy, tagged and untagged), `test/replayAir.test.ts` "the PMN's trip in a replay". Owed: a two-client run with a
spectator (A places, B walks on, C watches: A and C see the explosion), and the H2-H4 rows (LATER 929-931).

## 9. A reloaded page's own charges, and a recycled id (LATER 931, 2026-11-22)

- Status: **reading, pending review** (the first build's fresh review FAILED on B-F1; this is its fix). Source
  inspection and unit tests; no capture, no browser run, no two-client run; no game or emulator was run.
- Sources: the mines investigation of 2026-11-12 (`agent-mail/evidence/mines-investigation-2026-11-12/REPORT.md`, H4,
  Fix C; outside the repository); the mines re-cut's fresh review, part (B) (`agent-mail/planning/mega-2026-11-21/pilot/kill/keyjob-mines-review.md`,
  outside the repository); match `room.ts` (`DEPARTED_CHARGES_READING`, `TAKEOVER_ROW_READING`, `thrower`, `seat`,
  `handBack`), `server.ts` `freeId`.

**The page's half (the first build, unchanged).** A page's welcome lays the join envelope's projectiles
(`applyJoinState`); `netPage.joinSinks` now tells the hydrate `own` when the entry's owner is the page's own id, and
`GrenadeCore.hydrateLive` lays such a copy `remote: !own`. So after a reload the seat's own claymores are its own again:
`claymoresDown()` counts them and the Detonator can be taken up and sets them off -- the original keeps the Detonator
while its owner has a claymore down (`FUN_003cc1f0` D:L321194-321210, `FUN_005bdc30` D:L474637-474641). Every own
projectile so named is the page's own, not the claymore alone, with these side effects, each the same as a page that
never reloaded: the copies count toward the net cap (`netCapRefused`, `NET_CAP_READING`), an own C4 shows its fuse bar
(`C4_FUSE_BAR_SELECTION_ADAPTATION`), and an own rocket's fly-by is skipped (`rocketPast`).

**The recycled id (B-F1, the fix).** An id is not a person: the server hands ids lowest-first (`server.ts` `freeId`), so
the id a leaver frees is the next joiner's likeliest, and a departed player's charges stay in the room, no one's
(`DEPARTED_CHARGES_READING`). The first build compared the envelope's owner id with the page's own, so a new page handed
a leaver's id took his claymores as its own: its cap of four spent, and its Detonator setting off its copies while the
room, counting none for it, set nothing off -- the room's claymores left armed and unseen. The room now names an owner
in the envelope only while the projectile's thrower is that live seat (`Room.joinWire` through `thrower`, the room's own
rule for a kill's credit); otherwise the owner is `JOIN_ORPHAN_OWNER` (match `joinState.ts`; the field stays a number, no shape change, no
protocol bump). Its value is -2, a value no page ever holds as its own id: the server hands members 1..`MEMBER_ID_CAP`
(`server.ts` `freeId`), a page's id is 0 before its welcome (viewer `net/client.ts` `NetClient.id`) and the replay
page's is -1 (`replay/replayClient.ts` `REPLAY_WATCHER_ID`, which runs the same `joinSinks(id)`). The first build's -1
was the watcher's id (the re-review's F1); match `test/joinState.test.ts` "LATER 931 F1" pins the value against all
three. The replay fold builds its own envelope from the recorded `grenade` events (`replay/fold.ts`, `owner: ev.id`),
so a replay names a departed thrower's recorded id where the room names -2; no reader is affected today, the watcher
being neither (the re-review's F6). The room's seats keep their charges as follows, and the
envelope now agrees with each: a takeover (`takeOver` -> `seat`) re-points the seat's projectiles to its new body before
the welcome, so they name the new id; a parked seat resumed (`handBack`, OT.R59) is the same player, so they name it; a
leave and a later hello (a clean close outside the park, or a new page on the id) gets nothing back -- the charges are no
one's in the room and now on the page. The same rule covers the PF-28 `ownHeld` skip (`netPage.joinSinks`): an orphan's
entry no longer carries a reused id the page could mistake for its own and drop. The page itself is unchanged by the fix.

**Left as it stands.** (B-F3) After a reload the page holds its own again (`ownLive()` true), so a later in-page
reconnect's envelope skips the seat's own entries rather than replacing them by pid: an own charge the room removed while
the page was away stays drawn. That is PF-28's standing behaviour for a page that never reloaded, not a regression
against it. (B-F4) `own` cannot be lost to a missing state: `applyJoinState` gives every entry its phase with a state.
(B-F5) The Xbox page gets none of this: it has no join catch-up (`walkingGrenades.ts` reports projectiles in the air at a
join unsupported, and its welcome clears the air). A related pre-existing gap, not this change's, and real (traced on
both sides by the re-review, its answer 3): a page that was already in the room when a player left keeps the leaver's
copies under his id (the `left` event, `netPage.ts` ~2192, forgets his body, team and votes but none of his grenades);
if a later joiner is handed that id, takes a claymore and fires a Detonator, the room triggers only its own owner's
(`f.owner === p`, none for him) yet tells every page the Detonator unconditionally (`room.ts` `detonate` ~9327), and that
page's `launchRemote('Detonator')` sets off every remote claymore at rest under that owner id within reach
(`grenadeCore.ts` ~2109): the leaver's copies go off on that page while the room's stay armed, unseen there. The replay
fold has the same rule (`fold.ts` ~479, `c.owner === ev.id`). Its twin after a takeover: the pages already in the room
hold the seat's copies under its old id, so the seat's Detonator under its new id matches none of them there, and a later
joiner handed the old id matches them instead. Not 931's (it needs no reload and no hydrate; it is the M7 Detonator's
id-keyed telling); 931's fix narrows it, a page joining after the leave holding the copies under -2. Filed as its own
LATER row (the re-review's F2, numbered by the merge seat).

Held by: match `test/roomEquipment.test.ts` "LATER 931 B-F1" (a recycled id's welcome names no owner for the departed's
claymore and PMN; the takeover control names the new id; the resumed seat's control, F4, names its own id; "B-F1
joined", F3, lays the room's real welcome through the page's `NetPage` into a `GrenadeThrower`: none counted down, the
Detonator refused); match `test/joinState.test.ts` "LATER 931 F1" (the value is no page's id); viewer `test/netPageJoin.test.ts` "LATER 931" (the reloaded
page's own claymore counted and fired; an orphan's four claymores counted none, the Detonator refused; the `ownHeld` skip
passing an orphan's; the own hydrate's state) and `test/grenade.test.ts` "RED: LATER 931".

## 10. Placed charges: a deactivated node, the PMN's support check, a dead owner's mines (R4P-224, 2026-11-24)

R4P-224 of the r0004 parity sprint (R4-EXP-PLACED; leads L131 and L148 of `../atlas/LEADS.md`; simulation track).
Status: **reading, pending review** -- the r0001 lines re-read at the source by the implementer; the r0004 lines are the
brief's and the leads' (the r0004 export is not on the implementer's host). Nothing here is a capture. Lead L132 (a
placed charge's model darkened by the AI map's shadow) is the same item's third row and is not built here: it is the
page's drawing, not the room's (§10.3).

### 10.1 A dead owner's claymores and PMNs (L148)

r0001's dead controller `FUN_00592560`, online (`DAT_0045a0c1`), takes the death's age as the game clock less the body's
`+0xfb4` and, when it is strictly over 5.0 with the game's respawn byte `+0xdc` set, calls `FUN_005b88c0` on the kit
every frame (D:L451696-451697). That calls the placed list's clear `FUN_003cceb0` twice on the list whose pointer is
held at 0x4b5220 (`DAT_004b5220`), for item 0x99 (the claymore) and item 0x9e (the PMN), by the kit owner's word
(`*(kit + 0x830) + 4`; D:L471683-471696); the clear matches each listed projectile's owner word `+0xac` and its record's
item byte `+0x7c`, writes state 3, calls `FUN_003c7170` (D:L321674) and frees it -- no blast (D:L321661-321679).
`FUN_003c7170` is gated on the entry's own bits: it goes on to `FUN_002c1420` only with `+4` bit 0x04 set, `+4` bit 0x10
clear and the subtype `+9` neither 1 nor 2 (D:L318487-318496; the gate `VOLATILE_SENDER_GATE_READING` names, §6). And
at state 3 `FUN_002c1420` sends no data: it frees the entry's net object (`FUN_00623470`, the net layer's object free --
NetFreeObject by the second read; D:L163633-163635). That the other consoles' copies then vanish is INFERRED from the
net object's free, not read on their side and not captured. r0004: the callee `0x005bee90` unchanged (masked), the
caller `0x00597d90` reading the respawn byte at 224 for 220; not compared.

**The game clock the age is taken on (LATER 1859, 2026-11-29; reading, pending review; pending capture
L1807-MISSION-CLOCK-WORD).** The clock is the mission's float32 `+0xe0`, which `CMission::Tick` (r0004 `FUN_002abf30`
D4:L159631; r0001 `FUN_002aa490` D:L151067) adds the frame's dt to each game frame; r0004's death's age is
`FUN_0054cbb0` D4:L453342-453356 (r0001 `FUN_00548050` D:L413160-413174). It is zeroed only at a map load
(`CMission::Open` r0004 `FUN_002addd0` D4:L160647) and at exit; a round change goes through `CMission::OnMissionStart`
(D4:L82057), which resets `+0xe4`, not `+0xe0`, and under the round-end screen the clock stands (only `CCoreState::Tick`'s
scheduler `FUN_0036b720` runs, D4:L55604) -- in-play time summed since the map's load, across rounds
(pilot/kill/READ-1807-ROUND-RESTART.md; LATER 1807's audit). A float32 clock gains less than dt a frame once its ulp
nears dt, so from 512 s of in-play time a 5 s age takes one game frame more. The room (`room.ts` `MissionClock`,
`deathAgeS`) now keeps that clock -- `MISSION_CLOCK_DT_READING`, `MISSION_CLOCK_PAUSE_READING`,
`MISSION_CLOCK_ROUNDING_READING` (s10.4) -- and the mines' 5 s age reads it, so the removal lands on a game frame (room
tick 299-301 by phase, no longer exactly 300). The room zeroes it at each match load (`resetMatch`, the controller's R85 (2): `CMission::Open` zeroes it at
every map load; a room-lifetime clock would hold a long-lived room past 512 s for good) and on an abandon (the level
left), and when the first seat enters an EMPTY room -- no seat at all, a bot or a resumed-away body counting as one (the fresh
review's F2: the original has no mission open with nobody in it; a lone seat's side change reseats it and zeroes the
clock too, only in the waiting room, where the launch zeroes it anyway), never at a round change. Named limits (the review's F3 / F5): the original's clock is PER CONSOLE -- the mines'
clear runs on the dead owner's own console (`CSealCtrl::PostMortemPreTick`), whose `+0xe0` began at his own load -- where
the room keeps ONE (the host's), so a mid-match joiner's age can differ by one frame from 512 s on; and `since` chops the
exact difference where the EE's no-guard rule would cut the stamp first (no effect at the 5.0 threshold; LATER 1857).
The mines' pins are EXACT (the review's ruling: the phase is deterministic): live through 149 game frames after the
stamp, gone on the 150th (150 x dt = 5.005 s; 149 x dt = 4.972 s). The page's clocks (the abort's 3 s, `remotePlayers` `deathAge`) are not on it yet: their
own v0.4.35 row (the room authoritative meanwhile).

The only caller of `FUN_005b88c0` is the human seat's dead controller (`FUN_00592560`, `CSealCtrl::PostMortemPreTick`
by the second read), so in the original an AI seal's mines never clear this way.

The room: `clearDeadOwnersMines` (`match/src/room.ts`), each tick before the flight, in a respawn room
(`rules === 'respawn'`, the room's `+0xdc`, as `RoundOverReport.respawn`), takes every seated player dead (`diedAt`)
strictly more than 5.0 s and removes his claymores and PMNs from the flight list (by the player object, as
`claymoresDown`). C4, the satchel and every other projectile stay. A classic room keeps them all (its byte clear). Every
room is a network game (`NET_CAP_READING`), so the online test holds. **CPU seats cleared as human seats (an
adaptation):** the room makes no seat distinction, so a CPU seat's mines clear too. The original has no CPU seats
online; a CPU seat is the port's stand-in for an online human player, so its mines clear as a human's would -- the
port's choice, not the original's AI-seal behaviour (which never clears, above). Whether a CPU seat ever plants a
claymore or a PMN is unchecked.

**The second read** (patches-contrib, non-author, `pilot/shots/r4p224-mines.second-read.md`, 2026-11-24) upheld the
behaviour: the strict 5.0 s (r0004 0x597ec0-0x597ecc; r0001 0x592690); the age as the mission timer less the body's
`+0xfb4`, which the death writes (`OnDeath`, D:L413049) and the body's PreTick reads (D:L418511-418514); and the respawn
gate `+0xdc` (r0004 `+0xe0`). Its three corrections are folded above (the wire gate and the inferred vanish, the human
seat's caller, the list's pointer) and in §10.3.

### 10.2 A deactivated node; the PMN's support check (L131)

r0001's PostTick `FUN_003c5310`, for a projectile in state 1 with a node at `+0xcc`, no detonation request (`+0xc4`) and
a record id of 153 (the claymore) or 151 (C4), walks from that node up its parents (`+100`) and sets the request at the
first node whose active bit (`+0x5c` bit 0) is clear (D:L316834-316843). State 1 is `SetProjectile`'s (D:L320744); only a
bounce writes 2 (D:L319683), so a charge laid with no speed keeps 1. `+0xcc` is the node the plant `FUN_005bc730` hands
`SetWord` `FUN_003c5200` (D:L474023): the target ray's hit node for C4 (D:L476985), the column entry's node for the
claymore and the PMN (D:L477010). r0004's `0x003e7490` adds the PMN (158) to the walk (D4:L342618-342628; the drift audit
of 2026-11-23, Codex's read and the Claude (Opus) check): the PMN's support check. The satchel is never in it.

The room: each placed charge keeps its node (`Flying.node`, `chargeNode`): C4 the throw's `surface.path`, the claymore and
the PMN the collision owner of the world column's accepted surface nearest their point within
`CHARGE_GROUND_SLACK_PLACEHOLDER`. At each game frame's start (`nodeWalk`, after the `Volitile` queue), a claymore, C4 or
PMN at rest with no trigger whose node or an ancestor is inactive (`WorldState.isActive`) has its trigger set and goes off
in that frame's step; the pages are told by the existing `detonate {pid, by: null}` (their `detonateRemote`), except C4,
whose blast `flyFrame` tells already.

### 10.3 Owed

- **The pages' copies of a dead owner's mines -- built (2026-11-24, the coordinator's word for the page half; reading,
  pending review).** The original's clear calls `FUN_003c7170` (D:L321674), gated on the entry's `+4` and `+9` bits
  (§10.1); at state 3 its `FUN_002c1420` sends no data but frees the net object (`FUN_00623470`, D:L163633-163635), and
  the other consoles' copies vanishing is inferred from that. The port's `chargeGone` models that effect -- an
  adaptation of transport: the port's own wire, `PROTOCOL_VERSION` unchanged. The room
  broadcasts the new optional event `chargeGone {pid}` (`viewer/src/net/protocol.ts`) for each charge
  `clearDeadOwnersMines` removes -- every page, the spectators and the recorder. The page hands it to the optional dep
  `removeProjectile` (`NetPage.event`, one case), which `matchThrow.ts` wires to `GrenadeCore.removeRemote`: the copy
  leaves the live list with no blast, no sound and no mark, so it is neither drawn nor tripped (the owner's own page
  included); the Xbox prototype's walking grenades the same. A late joiner's welcome (`joinWire`, from the flight list)
  lists none, and the replay fold deletes the charge (`foldEvent`; `EVENT_CLASS.chargeGone` transient, as `detonate`), so a
  seek's welcome lays none and no trip is folded after it. Additive wire: `PROTOCOL_VERSION` stays 19 (its history's rule:
  an event an older page ignores keeps the version, as `roundRefused`); an older page reaches its switch's default and
  ignores it, its copy then drawn as before. `removeProjectile` is not in `PART_DEPS.throwables` (an optional dep: a page
  that does not hand it ignores the event); listing it there makes every throwables page owe it, a fixture change in
  five tests -- left to the controller.
- **L132's shadow** (`FUN_003c5310` D:L316844-316849): the page's drawing; not built.
- **Captures** (the brief's proof): r0004, charges planted on a node a script then deactivates (a C4, a claymore, a PMN
  and a satchel), the frame each goes off; r0004 online in a respawn game, a claymore and a PMN planted, the owner dead,
  watched past 5 s dead.

Held by: match `test/roomPlacedChargesR4P224.test.ts` (the respawn removal at 5.0 s and a tick, the classic control, the
claymore's and the PMN's node, the floor control; `chargeGone` told to every page at the removal and never before, no
`detonate`; a late joiner's welcome without the removed charges -- a CONTROL, not a red: committed among the page half's
reds (6b7a30898b), it was already satisfied by the room's removal (22b71774da), the welcome being built from the flight
list the removal leaves; the review's F2); viewer `test/chargeGoneR4P224.test.ts` (`removeRemote`:
no explosion, no sound, a PMN not tripped after it; the fold) and `test/netPageRound.test.ts` "R4P-224" (the dispatch, an
unknown type ignored), `test/matchThrow.test.ts` "R4P-224" (the mount's real `netDeps().removeProjectile` onto
`removeRemote`; the review's F3).

### 10.4 Readings

| name | where | status |
|---|---|---|
| `DEAD_OWNER_MINES_CLEAR_READING` | match `room.ts` (`clearDeadOwnersMines`) | reading, pending review: `{ afterS: 5.0, items: [153, 158] }` -- in a respawn room a player dead strictly over 5.0 s loses his placed claymores and PMNs, removed with no blast; told to every page as `chargeGone {pid}`, an adaptation of transport modelling the inferred effect of the original's gated `FUN_003c7170` (D:L321674), whose `FUN_002c1420` at state 3 sends no data and frees the net object (`FUN_00623470`, D:L163633-163635); CPU seats cleared as human seats (an adaptation: the original clears the human seat's alone, `FUN_00592560`; whether a CPU seat plants one is unchecked) (§10.1, §10.3; `FUN_00592560` D:L451696-451697, `FUN_005b88c0` D:L471683-471696, `FUN_003cceb0` D:L321661-321679). Upheld by the second read (2026-11-24). Owed: the r0004 capture (§10.3) |
| `MISSION_CLOCK_DT_READING` | match `room.ts` (`MissionClock`; LATER 1859) | reading, pending review: `GAME_FRAME_DT` added once a game frame (a `GameFrameAccumulator` fed the room's 1/60 s tick), as `CMission::Tick` r0004 `FUN_002abf30` D4:L159631 adds the frame's dt -- added as the double 525/15734, not a float32 word (`0x3d08ac13` / `14`, unread; the low bits can differ, the 150 / 151 counts do not; the review's F4); settled by L1807-MISSION-CLOCK-WORD (the word per frame) |
| `MISSION_CLOCK_PAUSE_READING` | match `room.ts` (`MissionClock`; LATER 1859) | reading, pending review: `'over'` -- the room's round-end phase stands the clock, as only `CCoreState::Tick`'s scheduler runs under the round-end screen (D4:L55604; `FUN_0036b720`'s stepping unread); settled by the same capture across a round change KNOWN DIFFERENCE (reading, pending review; the Fable design read of LATER 1946, agent-mail pilot/kill/READ-1946-design-fable.md; the main controller's R351): the room's mission clock pauses on the phase 'over', 3 s early. The original adds through the 3.0 s wait after the result and stops only once the round screens are up (r0004 FUN_002ab5d0 D4:L159197-159200, CMPExitState pushed D4:L159237; the port's equivalent is roundScreensUp()). Fixed by LATER 1946 (v0.4.36). |
| `MISSION_CLOCK_ROUNDING_READING` | match `room.ts` (`MissionClock`; LATER 1859) | reading, pending review: `'toward zero, each add'` -- the EE's rounding (`EE_FPU_ROUNDING_READING`, ui `text/f32.ts`; a like-sign add is untouched by the no-guard rule, LATER 1856); to nearest the late frame disappears; settled by the capture's words from 512 s on (the controller to confirm against its 'Math.fround' wording) |
| `CHARGE_NODE_DEACTIVATION_READING` | match `room.ts` (`nodeWalk`) | reading, pending review: `[153, 151, 158]` -- the placed charges an inactive node or ancestor sets off; r0001's 153 and 151 (`FUN_003c5310` D:L316834-316843), r0004's 158 (`0x003e7490` D4:L342618-342628, not re-read here); state 1 as the port's placed charge at rest (§10.2). Owed: the r0004 capture (§10.3) |
| `CHARGE_NODE_PATH_READING` | match `room.ts` (`chargeNode`, `placeCharge`) | reading, pending review: C4's node the struck surface (D:L476985), the claymore's and the PMN's the column entry they sit on (D:L477010), as the hull polygon's collision owner (`GRENADE_CONTACT_NODE_READING`) within `CHARGE_GROUND_SLACK_PLACEHOLDER`. Owed: the original's own node for a charge on a multi-node surface |
