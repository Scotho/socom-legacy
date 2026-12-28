# 281 -- MP6's X-braced scaffold: a render-only brace over a climbable face (PB-3, issue #80, H160)

- Date: 2026-10-11. PARITY-2's row PB-3 (the playtest batch's PB-3; [brief](../plans/briefs/2026-10-11-pb3-mp6-scaffold.md),
  re-cut 03:30Z). Base `92c38d0ec` on `agent/pb3`.
- Status throughout: **reading, pending review**. The disc's data was read through the repository's readers (the
  fixture `test-fixtures/RUN/MP6.ZDB`, byte-identical to the disc's `RUN/MP6.ZDB`, compared 2026-10-11), and the
  decompilation (`socom2_game.elf.decomp.c` on the owner's host, `D:L<n>`) was re-read at every line cited here.
  The port's outcomes are measured runs of the port, labelled as the port's. No capture of the original was made:
  nothing here is proven.
- The probe: `packages/viewer/test/parity/mp6Scaffold.parity.test.ts` (fixture tier; skips naming the cause without
  `MP6.ZDB`, `MOTION_P.ZAR` or `READERC.ZAR`).
- **PB-3b (2026-10-16; issue #80, PAR-21; [brief](../plans/briefs/2026-10-16-pb3b-the-climb-contact-from-the-walks-hit.md)):**
  s4.1 and s4.2 built on `agent/pb3b` (base `2b080126f`), s4.3 the read behind them. **Reading, pending review**:
  source inspection of the decompilation and of the game ELF's bytes (`game/disc/socom2_game.elf`, read only: its
  vtables and its VU0 microprogram, disassembled by the implementer's throwaway scripts outside the tree, named in
  s4.3), and unit and fixture-tier tests of the port. No capture; nothing here is proven.
- **PAR-21a (2026-10-17; PAR-21; [brief](../plans/briefs/2026-10-17-par21a-the-climb-contacts-rules.md)):** s4.1's
  first two departures built (any hit replaces the contact; the corner drop), the rest re-read and named (the weapon
  line's slot, the moving tick's drop check, the reach), and s4.3's census of the one-sided walk (no build). **Reading,
  pending review**: source inspection of the decompilation, unit and fixture-tier tests of the port, and a scratch
  census of the port's hull (not committed). No capture; nothing here is proven.

## 0. The answers

- **The brace has no collision of its own.** The crossed bars under the deck's north edge are render geometry; what
  collides there is two flat invisible quads: `worldmodel/deck_climbers` (appflags 4, a climb face) on the outside and
  `worldmodel/noclimb_invis` (appflags 0) behind it (s1).
- **Walking in does not climb.** The page's walker, stick ahead and no press, stops 3.5 off the face on either side
  and slides along it at an angle; nothing rises at the brace (s3, the port's runs).
- **The climb is an offer and a press.** From the +z side the face is an appflags-4 face at h 29.99: the original's
  offer `FUN_005b3ce0` offers the climb there (s2), the table gives the hang (`seal_stand2hang`), and the climb ends on
  the deck at 30. The owner's "climbed it by walking in" is most likely this offer taken with the press.
- **H160, restated:** does the original offer the hang on `deck_climbers`? The reading's answer is **yes, from the +z
  side**; a capture of the original at the brace (the icon, then the press) would prove it (s5).
- **Two port divergences, built by PB-3b (2026-10-16; reading, pending review):** the port takes the climb contact from
  the walk's own wall hit, as the original takes it from the move solver's, so it offers the hang mid-face too (s4.1,
  the probe's case now an `it`); and the contact is one-sided, the hit's own normal, as the original's segment query
  makes it (s4.2, read in s4.3). Was: "Two port divergences, named, handed to PAR-21 (no walker change here): walking
  or running in standing, the port offers the hang only near the face's ends, because its touch reach is shorter than
  its stand-off from this leaning face at the standing head line (s4.1, the probe's `it.fails`; crouch-walking it does
  offer mid-face); and the port's climb contact is two-sided where the original's may be one-sided (s4.2)."

## 1. The hull, off the disc

Read through `loadMap(FsAssetSource, 'RUN/MP6.ZDB')`, `groundPolygons(map.ground)` (`mover.ts`; the fields are
`m_ditype`, `m_material`, `m_cameratype`, `m_appflags` of each `worldCollision` polygon, `collision.ts` `WorldPoly`).
MP6 has 5,872 collision polygons under 398 owners; `deck_climbers` and `noclimb_invis` each own exactly one.

| polygon | owner path | ditype | appflags | material | cameratype | points (x, y, z) | normal (`polygonNormal`) |
|---|---|---|---|---|---|---|---|
| 2280 | `worldmodel/deck_climbers` | 2 | 4 | 3 | 0 | (1673.34, -0.01, 1440.80) (1709.32, -0.01, 1439.82) (1709.34, 29.99, 1440.31) (1673.35, 29.99, 1441.29) | (0.027, -0.016, 0.999): facing +z, out from under the deck |
| 2281 | `worldmodel/noclimb_invis` | 3 | 0 | 3 | 0 | (1670.71, 29.99, 1439.86) (1711.55, 29.99, 1438.75) (1710.54, 0.00, 1438.29) (1671.19, 0.00, 1439.36) | (-0.027, 0.016, -0.999): facing -z, under the deck |

- **Material 3** is `INVISIBLE_DI`: the hull's byte `i >= 2` is `materials.rdr`'s SOILS entry `i - 2`
  (`packages/scene/src/projectile.ts` `BUILTIN_MATERIALS` / `SOILS`), and SOILS[1] is `INVISIBLE_DI`. Its
  `FOOT_STEP_OFFSET` is 0 (only GRASS, BROKEN GLASS, LEAVES, ICE, SNOW and GRAVEL carry -0.8; `climb.ts`
  `footStepOffset`, research 86 s3.3).
- **Both faces lean.** `deck_climbers`' top edge stands 0.49 further out (+z) than its bottom, and the quad is turned
  0.98 in z over its 36 in x; `noclimb_invis` leans the other way. So at the walk's head line (feet + 19.394, research
  217 s2.2) `deck_climbers` stands 0.32 further out than at its foot.
- **The deck above** (the catwalk): `worldmodel/di_top1`, ditype 3, material 20 (`WOOD_THIN`), flat at y 30 over x
  1598-1830, z 1378-1440 at the brace (polygons 2284-2292, 2294, 2295, 2300). Its other polygons are not the flat top:
  2293 is the stair's ramp (below), 2297 a ramp at the west end (n_y 0.826, 30 to 50.45), 2296 a landing at 50.45 and
  2298 / 2299 the sides of that end (ditype 2). Its underside `di_bas1` at 29.5 (ditype 2); its rail
  walls `deck_dis_outside` / `deck_dis_inside` (material 3, ditype 2) from 29.5 to 43.3 along the deck's edges. The
  ground under and in front is `g346_3` / `g346_4` at 0 (material 5, `SAND`).
- **Beside it:** the deck's posts `worldmodel/di_post1` (x 1597.8-1633.6) and `di_post2` (x 1748.9-1796.9), 2.25-square
  wooden posts (material 20) from 0 to 29.5, some faces ditype 3 with n_y 0.04-0.08. They stop the walk as walls (s3).
  The deck's own way up is its stair, `di_top1`'s ramp polygon 2293 (n_y 0.837, x 1794.7-1815.7, from -0.05 at z
  1611.0 to 30 at z 1565.1).
- **MP6's climb faces**: 89 polygons with appflags 4 and 8 with appflags 5 (research 86 s3.6's counts; the probe
  re-counts them).

**The brace is render geometry.** In `LoadedMap.world`, the chunk textured `mp6_woodstairs.tif` holds two crossed bars
at x 1672.2-1709.9, z 1438.8-1440.8: one rising from y 0-1.8 at x 1672.6 to 27.0-28.8 at x 1709.9 (about 36 degrees),
the other falling across it, drawn in two halves that meet at x about 1691, y about 14-16. Over them the deck's rim
beam runs at y 26.5-29.5, z 1438-1439. No collision polygon follows a bar: the bars' sloped faces are not in the
hull, so no bar is stood on, in the original or the port. What the body meets at the brace is the two quads.

## 2. The climb offer in the original (reading, pending review)

`FUN_005b3ce0` (D:L469088), the offer, asked each frame for a type:
- it takes the kept contact (`+0x1090`, valid while `+0x10ac` is set) and its polygon's appflags, `(byte[poly + 10] &
  0x7f) >> 4` (D:L469131);
- for any type but the ladder it refuses when the facing -- the actor matrix's row `+0x20` (D:L469213) dotted with the
  contact's stored normal `+0x10..+0x18` (D:L469216) -- is under 0.3 (D:L469243);
- it runs the obstacle ray `FUN_0054e430` (D:L469246, research 86 s3.3), whose polygon replaces the contact's for the
  height;
- for appflags 4 (D:L469251) it takes h = that polygon's top + the material's `+0x38` (`FOOT_STEP_OFFSET`) - the
  actor's y (D:L469261), and returns 1 at h <= 5 (D:L469263); between 5 and 10 (D:L469266) it steps the actor itself
  (`FUN_005b2620`, D:L469274) and returns 0; above 32 it returns 0 (D:L469280); otherwise 1.

So at the brace, h = 29.99 + 0 - 0 = 29.99: the offer stands, and `FUN_00580b70`'s table (research 86 s3.3) gives
28..32 "Stand -> Hang", then "Hang", then "Hang -> Climb" onto the top. The press is needed (h is over 10). This agrees
with research 86 s3.1 / s3.3 and with the port's `climbClass` (`climb.ts`): `climbClass(29.99, 4)` is `high` /
`seal_stand2hang`, pinned by the probe. From under the deck the polygon behind is `noclimb_invis`, appflags 0: never a
climb (research 86 s3.1's table).

**The contact is dropped** (`FUN_005b3890`, D:L468959): when the actor is more than 24 from it across the ground
(D:L468986), behind its stored normal (D:L468988), or faced away from it (D:L468991). `FUN_005b0d30` (D:L467394)
stores the contact by copying a 32-byte hit slot as it is, its normal with it (the slot and its normal: s4.3).

**The floor pick takes no slope** (`FUN_005b5d40`, D:L470165): the highest candidate at or under the origin + 1
(D:L470233), refused more than 20 over the feet (D:L470273), by height alone -- as the port's `selectFloor`. It does
not bear on the brace: no bar is in the hull, and the quads are met as walls first (s3).

## 3. The port's outcomes (measured runs of the port)

Runs of the page's `Walker` (`walk.ts`) on `groundGrid` with a `Traversal` (`traversal.ts`) carrying the clips of
`MOTION_P.ZAR` / `READERC.ZAR`, on the fixture.

**Where the numbers come from.** The probe asserts the hull's facts (s1: the two quads, their fields and heights, the
89 / 8 climb-face counts, `climbClass` at 29.99), the offer and climb near the west end, the mid-face `it.fails`, the
crouch-walk's mid-face offer, the walk's stop without a press, and nothing offered from under the deck. Every other
count here -- the 5,872 polygons and 398 owners, the sweep's 24,872 walks, the offer map's 1,620 walks / 707 icons
and its per-x counts, the posts' and rubble walks -- comes from the implementer's **uncommitted throwaway scripts**
(2026-10-11, outside the tree), measured once and not held by any test. To reproduce one: load the fixture with
`loadMap(new FsAssetSource(<test-fixtures>), 'RUN/MP6.ZDB')`, build `groundGrid` / `groundPolygons`, and for each
start `place` a `Walker` with a `Traversal` driver (clips from `simClipsFromBytes`), set its yaw, tick it with the
stated stick for the stated ticks, and record its feet, `climbPrompt()` and `state().kind` -- the probe's `walkIn` /
`climbFrom` are the same loop.

The runs:

- **Straight in, no press** (x 1680, 1690, 1700; 240 ticks): from +z (yaw 0) the body stops at z 1443.7-1444.3, 3.5
  off `deck_climbers` at its head line; from under the deck (yaw 180) at z 1435.4-1435.9, 3.5 off `noclimb_invis`. The
  feet stay at 0. At +-30 degrees the body slides along the face and leaves past its ends (to the ground beyond, or a
  rubble pile `pile2` at about 5 to 7, away from the brace).
- **A sweep** of 24,872 walks (every ground point within 1 of 0 on a 4-unit grid over x 1592-1840, z 1372-1616, eight
  headings, 180 ticks, no press): no climb started anywhere, and no walk rose on `deck_climbers`, `noclimb_invis`, the
  posts or the sand walls `g373` / `g375` / `g376`. Walks rose over 6.6 only on the rubble `pile2` / `pile4`, the
  crater rim `crater1`, and the deck's stair (`di_top1` polygon 2293, 31 walks from about (1788-1800, 1612-1616) heading
  north or north-west), which ends on the deck at 30.
- **The offer** (1,620 walks from z 1450, x 1665-1718, yaw -70..70, 150 ticks, the stick full ahead, half of them
  after a crouch press -- which at a full stick is the crouch-run, `FUN_00584c60` as `mover.ts` `locomote` builds it:
  push >= 12.4 / 14.8 runs in the standing posture, so those walks held the standing head line too): the icon
  (`climbPrompt`, class `high`) showed in 707 of them, every one near the face's ends -- at x 1669.5 to 1713.2 with
  none between 1675 and 1708 (rounded x: 1670 345 times, 1671 9, 1712 92, 1713 261), z 1441.4-1443.9 -- never
  mid-face. From x 1671 straight in (yaw 0) it shows at (1670.09, 0, 1443.10)
  after 12 ticks; the press hangs the body and the stick ahead pulls it onto the deck at y 30, past the edge (the
  probe's case (a)).
- **Crouch-walking** (crouched, the stick at 0.6 or 0.8, under the crouch-run's 0.838, so the posture stays crouched;
  x 1680, 1690, 1700 straight in): the icon shows mid-face after 38-41 ticks (at x 1690, z 1444.05, 3.70 off the
  face's plane there), and the press climbs onto the deck at 30. The probe pins x 1690 as the port's.
- **From under the deck** (yaw 180, 180 +- 30): nothing is offered, and a press starts nothing. The body stops 3.5 off
  `noclimb_invis` (straight in at (1686.83, 0, 1435.54)), which puts it 4.28 short of `deck_climbers`' footprint box
  (its z starts at 1439.82): `touchClimbable`'s box reject (`climb.ts`, the `bx * bx + bz * bz > reach * reach`
  test) refuses the face at `TOUCH` 3.75, no contact is kept, and `planClimb` / `topFloor` never run. The probe asserts
  that no contact is kept there. (Were a contact kept, `topFloor` would look 4 past the edge toward +z and find only
  the ground at 0: s4.2.)

## 4. Where the port departs from the reading (named; handed to PAR-21)

### 4.1 The mid-face offer: the touch reach against the stand-off

**Built (PB-3b, 2026-10-16; reading, pending review).** The walk's slide records each wall a probe line met on the move
(`mover.ts` `WallHit`, `Walker.wallHits`: the polygon, the line -- 0 the low probe at the feet + `step_height`, 1 the
head line -- and the nearest point of the wall's cut at that line), emptied as the next tick's move begins, after the
traversal has read them. `traversal.ts` `keepContact` takes its contact from them (`climb.ts` `contactFromHits`), not
from `touchClimbable` at `TOUCH`, which is gone (`TOUCH` stays the ladder's, `touchLadder`): each line's nearest
climbable hit, then the low line's (the centre segment's), or the head line's when it is nearer and higher -- the
original's choice among the hits of its first two segment records, the centre's and the head line's (`FUN_0054aa30`
D:L415433 and D:L415537 register them in that order; `FUN_005483d0` D:L413823-413848 keeps the first and replaces it
only by a nearer hit with a higher y; each record's hit is its nearest, `FUN_002d4cc0` D:L175906-175960). The contact's
point is the hit's, not the plane at y 0. At the brace the head line's hit is the contact, 3.5 off at 19.394, and the
icon shows mid-face: the probe's case is an `it` and passes (was the `it.fails` "walked straight in mid-face, the
original offers the hang"; its RED on the base: `mid-face: expected null to be 'high'`). Its (b) pin `midFace.prompt`
null is gone (now `high`, held by that case), and (c) is re-pinned to the walk's hits: from under the deck the walk
meets `noclimb_invis` alone, so no contact (was: `touchClimbable`'s box reject at `TOUCH`). Every other climb test
of the page and the room kept its pins (the list in the PB-3b report).

What the port still departs in, named (reading, pending review). PAR-21a (2026-10-17;
[brief](../plans/briefs/2026-10-17-par21a-the-climb-contacts-rules.md)) built the first two and re-read the rest; each
item says which:
- **Any hit replaces the contact -- built (PAR-21a C1).** `FUN_005483d0` first keeps only the steep hits: a hit whose
  polygon's own normal has y over `max_slope` (`DAT_0044c268`, 0.6428; signed, so an overhang counts) or whose material
  is VOLUMETRIC or LIQUID is struck from the list (D:L413426-413457). Of the centre's and the head line's records
  (D:L413834) it stores the best hit whether or not its polygon climbs (D:L413866). The port now stores the best hit
  the walk met from its front, climbable or not (`climb.ts` `contactFromHits`, filtered by `moveHit`); a plain wall's
  contact offers nothing, as `FUN_005b3ce0` asks the contact's own appflags first (D:L469131-469132), so its obstacle ray
  is not cast; the ray's polygon serves the offer only, a named departure (the next item). RED: `traversal.test.ts` "PAR-21a C1: a crate face met, then a coplanar plain wall ..." (`expected {
  visible: true, kind: 'low', ... } to be null` on the base). [Not mirrored: a material byte of 0 is the map's
  `DefaultMaterial`, which the climb does not know; it is taken as `UNKNOWN`, no flags.] *Was:* "`FUN_005483d0` stores
  the best hit whether or not its polygon climbs (D:L413866; with no steep hit at all, the branch at D:L413618-413669
  keeps the old contact unless the new is climbable, the old is not, or the old is over 24 away -- research 86 s3.1's
  rule, which is that branch's). The port keeps its own rule that only a climbable wall the walk met replaces the
  contact: walking from a crate into a plain wall keeps the crate's contact in the port, not in the original."
- **The obstacle ray's hit is stored in the original -- a named departure (PAR-21a F1).** `FUN_0054e430`, whose one
  caller is the offer (D:L469246), casts at the contact's top + 0.5 (cast only under the feet + 19.1 + 2.0,
  D:L416744-416748) a level segment to 1.1 of the way past the contact (D:L416750-416767) through `FUN_0031e1d0`
  (D:L416772), which returns the segment's nearest hit only (`FUN_002d4cc0`, D:L220141-220143). When that hit's normal y
  is at or under `max_slope` and its material is neither VOLUMETRIC nor LIQUID (D:L416775-416791), and its collider
  (the slot's `+0x1c`) is not the stored contact's (`+0x10ac`, D:L416792), `FUN_005b0d30` stores it at
  `+0x1090..+0x10ac` (D:L416793; D:L467394-467420), keeping the stored vectors (`+0x10b0`, `+0x10bc`), and the offer goes
  on with it (D:L416794-416797). So in the original the ray's polygon replaces the contact. The port's ray serves the
  offer only (`traversal.ts` `keepContact`; was, before PAR-21a: it replaced the kept contact): under C1 a stored plain
  wall behind a ledge would end a still body's offer, since the port's still body casts nothing to re-hit the face,
  where the original's local still body casts its records along the facing (research 217 s2.1) and its move stores the
  face again. It closes with the segment records (PAR-21, `WALL_PROBE_READING`, the reach below). Also not as the
  original: the port's `obstacleRay` passes over a hit on the contact's own owner or a rejected one to the next
  (`climb.ts`), where `FUN_0054e430` asks the nearest hit alone -- among them a downward face steeper than about 44
  degrees (normal y under -0.714), which passes the original's filter and is stored there, but which the port's
  `contactOf` refuses as no wall (its horizontal part under 0.7), so the port's ray looks past it (PAR-21a N1); and when the contact polygon gives no top
  (`FUN_002dbfb0` returns 0) the original casts the ray at the head's height instead -- the head node's y
  (`FUN_002869d0` on `+0x308`) over the feet -- if the stored hit point's y is under it less 0.1 (D:L416735-416743),
  a branch the port does not model (named only; PAR-21a's re-review). The ray's filter is the original's since the
  re-review: a hit's own normal y at or under `max_slope`, signed, and no VOLUMETRIC or LIQUID material
  (D:L416775-416791, `moveHit`; was `|n_y|` and water only), held by `traversal.test.ts`'s foliage case (a BUSH_VOL
  wall at the ledge's top is refused, the crate's climb offered) and overhang case (a face at normal y -0.68 behind the
  ledge is admitted, no plan) -- PAR-21a F6, each red on the old filter.
- **The branch with no steep hit is the weapon line's, not the move's wall -- built 2026-11-04 on the segment arm
  (SEGMENT-BODY part 2, `agent/segment-body`; reading, pending review; research 86 s3.8).** *Was:* "named, not built".
  With no steep hit
  (D:L413618-413671) the candidate is the slot at `actor+0x1140`, which `FUN_005b0c70` writes (D:L467345-467365):
  `FUN_0054d9a0` clears it as the tick begins (D:L416434) and, for the local player while `+0x1340` is 0, fills it with
  the nearest non-VOLUMETRIC, non-LIQUID polygon of any slope on `FUN_0054e8f0`'s segment -- along the facing, twice the
  held weapon's length, plus the velocity (D:L416858-416910) -- through `FUN_0031e160` (D:L416630-416687). That slot
  replaces the contact when it climbs (or is a ladder, D:L413634-413636), when the old contact does not, or when the old
  is more than 24 away across the ground (D:L413644-413668); with no slot, a moving tick runs the drop check
  (D:L413624). Built: `Walker.weaponLine` casts the slot before the records, on the tick's unresolved displacement --
  from the feet at the stance's root (the `skel_root` part's height, `*(+0x2e8)+4`, D:L416877-416880: the capture's
  point 11.486 over the feet, the stand's root 11.484), along the facing (D:L416886-416891), `WEAPON_LINE_LENGTH_READING`
  long by the held model (D:L416892-416902; the M4A1 SD's 22.930 proven by ac's RDRAM read), plus the displacement
  (D:L416904), level (D:L416905), the nearest non-VOLUMETRIC, non-LIQUID polygon at any slope; `Walker.storeContact`
  takes it by the three rules (D:L413627-413668), and the climb's offer reads the Walker's one stored contact
  (`Traversal.keepContact`). Named: `WEAPON_LINE_ONE_SIDED_READING` and `WEAPON_LINE_POLYGON_SET_READING` (placeholders until 2026-11-23),
  `WEAPON_LINE_ITEM_MODEL_READING` (a placeholder until 2026-11-23) and `WEAPON_LINE_BOTS_READING` (was `WEAPON_LINE_BOTS_PLACEHOLDER`; research 86
  s7.2). *Was:* "The port has no weapon line: a tick with no wall hit keeps the contact under `contactHolds`."
- **The corner drop -- built (PAR-21a C2).** When the stored hit is climbable (`FUN_0059d9f0`: appflags 1, 3, 4, 5,
  D:L457424-457426), any other hit of the move -- of every record, the side segments too (the loop at D:L413880) -- on
  a different polygon (the slot's polygon word `+0xc`, D:L413884) whose horizontal normal (y zeroed, renormalised,
  D:L413869-413893) dotted with the stored one's is under 0.9 (the literal at D:L413894, about 25.84 degrees; not an
  absolute value, so a face turned the other way drops it too) clears the contact (`FUN_005b0d30(actor, 0)` ->
  `FUN_005b3890(actor, 1)`, D:L413895, D:L467399-467400, D:L468981-468982): at an inside corner nothing is offered. The
  port's `climb.ts` `cornerDrop`: the walk's other hits met from their front -- the front test stands for the one-sided
  query (s4.3); without it the slide's hit on `noclimb_invis` from behind (dot -1) would clear `deck_climbers`' contact
  near its ends. RED: `traversal.test.ts` "PAR-21a C2: an inside corner of two crate faces ..." (30 and 90 degrees:
  `expected 'low' to be null` on the base) and `climbFacing.test.ts` "(e2) PAR-21a C2: held in the inside corner with
  prop01 ..." (`yaw 30, right 0: nothing offered in the corner: expected 'low' to be null` on the base). **Named
  departures:** the port's other hits are those of its two probe lines (the slide's disc at the stand-off 3.5), not
  the original's four segment records (the centre, the head line and the side segments 0.3 r to 1.2 r across,
  `FUN_0054aa30` D:L415433-415577); so walked straight into Frostfire's inside corner at 0 degrees the port's slide
  grazes `prop01` on its first tick only and then meets `prop02` alone, and still offers `prop02` (pinned as the
  port's own in "(e2)"). Whether the original's left side segment keeps meeting `prop01` there depends on its stand-off,
  which is its reach (the next items, C3), unread: at the port's resting spot (x 937.9, z 781.6), still, that segment
  (from 1.05 to 4.2 left, 4.9 ahead) meets `prop02`'s south face first (t 0.714) and crosses `prop01`'s plane at about
  z 777.2-777.8, outside its span (778.1-795.2), so only a body standing about 0.3 or more further back meets `prop01`
  (PAR-21a F4). And of the other hits only a face the walker stands within the span of counts (`CORNER_HITS_READING`
  `'span'`, s6) -- **two readings, unsettled (parity clause 7; HUMAN_TASKS H229)**. At an outside corner the port's
  disc meets both faces at their shared end. At Frostfire's `prop02` north-west corner at -120 (from (919.75, 759.22)):
  with no velocity the side segments end at (926.09, 758.03) and (921.89, 765.31), short of both faces' spans, and only
  the centre meets the corner -- `'span'`'s outcome, the climb offered. But the side records add the velocity to their
  ends (D:L415566, D:L415806; the per-tick displacement, D:L413918): at about 1.05 a tick or more (a full run is about
  2.17) the left record's end, 921.89 + 0.866 v, crosses the west face's plane (x 922.8) at about z 765, inside its span
  (761-778.1); the moving centre meets the north face first, so the west face is another hit at dot 0 and the original
  clears the contact -- `'any'`'s outcome (PAR-21a F2). Where the original's body stands when it meets the corner is its
  stand-off, its reach (C3), unread. `'span'` is the controller's choice between the two, kept because it keeps the
  existing pin (`climbFacing.test.ts` (e) at -120 climbs), pending a capture (H229); the faithful rule, the side records
  cast for the corner's other hits, goes to PAR-21 with C3. *Was:* "When the stored hit is climbable (`FUN_0059d9f0`), any other hit of the move on a
  different polygon whose horizontal normal is off by more than about 25.8 degrees (dot < 0.9) drops the contact
  (D:L413867-413897, `FUN_005b0d30(actor, 0)` -> `FUN_005b3890(actor, 1)`): at an inside corner the original offers no
  climb. The port asks no other hit (climbFacing's inside-corner case with `prop01` climbs; the port's, measured)."
  **On the segment arm (SEGMENT-BODY part 2, 2026-11-04; reading, pending review):** the corner drop is the Walker's,
  over its own segment records' hits (`Walker.storeContact`, D:L413864-413901) -- the faithful rule this item handed
  to PAR-21 -- and a side record's hit is a crossing of the other face's polygon, inside its span by construction, so
  `CORNER_HITS_READING` (and `cornerDrop`) stays the disc arm's alone. Walked in on a synthetic crate's outside corner
  the moving side record crosses the end face and the contact is cleared (`traversal.test.ts`); in an inside corner
  where only the side records meet the faces no record hit is stored, so no corner drop runs and the weapon line's
  contact holds (D:L413859-413862). H229's capture still settles Frostfire's -120 corner.
- **The drop check on a moving tick only -- named, not built.** The original runs `FUN_005b3890(actor, 0)` (24 across
  the ground, behind the stored normal, faced away) only on a moving tick (`bVar7`: the velocity's square over 2e-5,
  D:L413459-413461) with no steep hit and no weapon-line slot (D:L413624) or with steep hits but none from the first two
  records (D:L413860); the port runs `contactHolds` every tick. Not built: other per-tick paths drop the contact
  regardless of the motion -- `FUN_0054a3d0`, run each tick by `FUN_0054d9a0` (D:L416616-416628) while the prone gate's
  obstacle slot `+0x1120` (`FUN_005b0bb0`, written at D:L416352) is set, clears it whenever its push changes the
  velocity (D:L414380); and `FUN_00582540` at the end of clip 0x2c (D:L443005) and the climb's end handler
  `FUN_00589aa0` (D:L446721, D:L446724) run the check too. The other callers clear it unconditionally on a climb's start
  or a state change (D:L431148, D:L431251, D:L431617, D:L446556, D:L469275, D:L469665, D:L514584, D:L514589).
  **Its reach since SEGMENT-BODY part 2** (fresh review 1's F6, 2026-11-04; named, the code unchanged): the stored
  contact is now the Walker's one (`Walker.storedContact`), and this every-tick drop (`Walker.holdContact`, asked by
  `Traversal.keepContact`) runs after `storeContact`'s slot branch, on ticks where the source runs no drop check
  (D:L413618-413671): a moving tick with no record hit and the slot set but not climbable, an older climbable contact
  within 24 kept by the source, is dropped by the port when its facing or side test fails, and the climb's offer goes
  with it. The capture's "`+0x10ac` clear whenever the offer is off" (r0004, ac, 2026-11-04) makes this mostly
  harmless. The review also found it governing the running jump's contact (`JUMP_CONTACT_READING`); the jump-near-wall
  capture (r0004, ac, 2026-11-04 11:30-11:50Z) then proved the running jump reads no contact (`JUMP_CONTACT_PROVEN`
  'none', research 217 s2.9), so that half no longer applies.
- **The reach -- not built (handed to PAR-21 with `WALL_PROBE_READING`).** The original's segments meet a wall before
  the body does (the centre 5.39 ahead still, 9.43 moving, the head line `r x 1.4` = 4.9 plus the velocity, research 217
  s2.1), and a record's hit is the slide itself: every steep hit's horizontalised normal takes the velocity's part along
  it away (D:L413538-413568), and for the local player the deepest segment end more than 1 past its plane pushes the
  velocity back by the depth less 1 (D:L413573-413615). So the contact's reach and the stand-off are one thing; casting
  the contact at the records' reach while the port's slide still holds the body 3.5 off would part them. The port's
  slide meets a wall at the stand-off 3.5, so the icon shows when the body touches, not up to a few units sooner; a
  still body casts nothing in the port (the local player's still body casts along the facing, D:L415135-415150).
- **The distance gate** is the original's: none but `FUN_005b3890`'s 24 across the ground (D:L468986), as before.

Was (the section as PB-3 wrote it):

Mid-face, the walk holds the body 3.5 off the face at its head line (19.394), where `deck_climbers` stands 0.32
further out than at its foot. The port's contact (`climb.ts` `contactOf`) is measured to the plane through the quad's
first point, at y 0, so the body is 3.82 from it -- past `traversal.ts`'s `TOUCH` (`BODY_RADIUS` + 0.25 = 3.75), and
`touchClimbable` keeps no contact: no icon. Crouch-walking, the head line is at 12.138, where the face stands only
0.198 out: the body stops 3.70 off, inside the reach, and the icon shows mid-face (s3) -- the cause is the head line's
height against the lean, so it bites standing and running (and the crouch-run, which takes the standing posture),
not crouch-walking. Near the ends the walk's slide brings the body within 3.75 of the corner,
and the offer shows. The original keeps the contact from the move solver's own hit (`FUN_005483d0`, research 86 s3.1),
with no such reach, so by the reading it offers the hang mid-face too. The probe holds this as an `it.fails` ("walked
straight in mid-face, the original offers the hang"). What settles it: the port taking its contact from the walk's
own wall hit, as the original does (PAR-21), or a capture of the original walked straight into the brace (the icon or
not).

### 4.2 The contact's side (open)

**Built (PB-3b, 2026-10-16; reading, pending review):** the hit's normal is the polygon's own and the hull's segment
query is one-sided (s4.3), so `contactOf` no longer turns the normal: a wall seen from behind its own normal is no
contact (null), and `obstacleRay` passes over such a hit to the next. A synthetic test holds it (`traversal.test.ts`,
"a climb face met from behind its own normal offers nothing; wound to face the walker, the same face offers the
climb": the box's far side wound into the box, walked into from outside -- RED on the two-sided base `expected 'low'
to be null`; wound outward, `low`). At MP6 the outcome does not change (s3: nothing from under the deck). Was (the
section as PB-3 wrote it, the side open):

`FUN_005b3890` drops the contact when the actor is behind its stored normal (D:L468988), and `FUN_005b0d30` copies the
hit slot's normal as stored (D:L467394). Whether that normal is the polygon's own (a one-sided climb face) or turned
toward the actor by the segment query is the query's hit slot, not read here. The port's `contactOf` turns the normal
toward the walker (`climb.ts`, `if (side < 0)`), which makes every climb face two-sided. At MP6's brace the outcome
does not change -- from under the deck no contact is kept at all (s3, the box reject), and were one kept `topFloor`
would find only ground past the edge -- but on other maps a face
whose far side has a floor at its top would be offered from behind in the port. What settles it: a read of where the
hit slot `FUN_005b0d30` copies is filled -- the move solver's segment query (`FUN_0031e1d0` per research 217 s2.6, not
re-read here) and whether it turns the normal -- or a capture from behind a one-sided climb face.

### 4.3 The read behind 4.1 and 4.2 (PB-3b, 2026-10-16; reading, pending review)

**The stored vectors.** `FUN_005b0d30` (D:L467394-467419) copies the 32-byte hit slot to `+0x1090..+0x10ac` and two
vectors: `+0x10b0` = `param_3` and `+0x10bc` = `param_4`. In `FUN_005483d0` these are `iStack_38` and `uStack_48`
(the callers D:L413645, :413657, :413667, :413866): `iStack_38` is the actor matrix's translation (`piVar15[10]` + 0x30,
D:L413504-413507: the position as the tick began) and `uStack_48` that plus the velocity `+0xf44` (`FUN_00309240`, an
add, D:L413508-413516; `piVar15 + 0x3d1`): the position the move was headed for. The slot is the query's: word 0-2 the hit
point, word 3 (`+0xc`) the polygon, words 4-6 (`+0x10..+0x18`) the normal, word 7 (`+0x1c`) the collider (the
contact's "set" word `+0x10ac`), as `FUN_002d2890` writes it (D:L174872-174889).

**Where the hit's normal comes from.** `FUN_005483d0`'s list `DAT_0066aad0` is the hits of the actor's segment records
(`PTR_DAT_003de940[piVar15[0x3bd] ..]`, registered by `FUN_0054f410` D:L417251-417272, which queues each in the world's
batch through `FUN_0031dd90`; the record: `+4` the start, `+0x10` the end, `+0x34` the hit count, `+0x48` the hits).
The batch runs `FUN_002d4780` (D:L175736) -> `FUN_002d2890` (D:L174750) for each collider, which loads the segment into
the local frame (`FUN_003085c0`), then the polygon's plane (`FUN_002dd130`, D:L180769: its first three points into
VU0, `vcallms` 0x70) and calls the polygon's vtable `+0x14` (D:L174870-174871). For the hull's polygon (vtable
`0x406690`, set at D:L180578-180648; the ELF's word at `0x4066a4` is `0x2dd150`) that is `0x2dd150`, which Ghidra did
not decompile: a VU0 macro routine (from `0x2dd150` to `0x2dd20c`) that runs the microprogram uploaded by the MPG at
the ELF's file offset `0x2c6b4c` (virtual `0x3d754c`; its jump table at micro 0-17: `0x10` -> 288, `0x20` -> 336,
`0x70` -> 279, `0x80` -> 364). Read from those instructions:
- micro 279-285 (`0x70`): the plane's normal `(p2 - p1) x (p0 - p1)` -- the sign `polygonNormal` (Newell's) gives;
- micro 288-333 (`0x10`, the segment against the plane, `vf2` the start, `vf1` the end, as `FUN_002dd210`
  D:L180785-180798 loads them): the signed distances of both ends, a sign flag each (`fmand` 0x30, micro 315); no
  crossing (both in front, both behind) is no hit, and a crossing whose flags equal the start's `w` (micro 297
  `mtir`, micro 318-321) is no hit either. The start's `w` is `DAT_003df270`, which `FUN_002d2890` sets to 0x30 when the
  collider's `+0x80` bit 1 is set and 0x20 otherwise (D:L174831-174837): **with 0x20 only a start in front of the
  normal and an end behind it hits** -- a one-sided test; with 0x30 both ways;
- micro 336-361 (`0x20`, each edge): inside the edge or no hit; and, only for a crossing from behind (the 0x30
  case), the normal is multiplied by -1 (micro 356-358) at each edge passed;
- micro 364-377 (`0x80`): `FUN_002d2890`'s transform of the slot's point and normal to the world, the normal
  renormalised, its sign kept.
The hull's colliders are made by `FUN_00316e30` (vtable `0x4067b0`), which sets `+0x80` bit 0 and clears bit 1
(D:L215827-215828); the writers found that set bit 1 are D:L227611 (`FUN_0032ad20`'s collider) and D:L419731 (the
SEAL's own body), none the hull's (LATER 250's review adds D:L59846, `FUN_001ff8a0`: a structure worked with the camera's
direction and HUD-range positions, most likely a HUD element rather than a collider -- not the hull's either). So **the hull's hit normal is the polygon's own, and a face is hit only from its
front**: the move solver keeps no contact on a face approached from behind. (Not read: a hull collider whose `+0x80`
bit 1 is set by a path not found here.)

**Correction (LATER 1087's decode review, F1, 2026-11-19):** a line queued through `FUN_0031dd90` (the blast's lines, a
round's segment) is drained by `FUN_002d3cf0` into the BATCHED `FUN_002d3030` (D:L175276-175282), not `FUN_002d4780` ->
`FUN_002d2890`, which serve the synchronous `+0x14c` queries (D:L220096-220167); both twins take the same bit-1 -> 0x30 /
0x20 rule, so the conclusion above (one-sided on the hull) stands.

**Built for the throw clearance (LATER 250, 2026-10-21; reading, reviewed: its fresh review decoded micro 279-363 from the ELF):** the release request's clearance
(`FUN_005499e0` through `FUN_0031e250`, research 256 §5) runs the same per-collider `FUN_002d2890`, so on the hull it
counts a face only entered from its front. Scene `segment.ts`' `segmentHits` takes a `frontOnly` flag (`crossing`:
`n . d < 0`, a start in front of the polygon's own normal and an end behind it), which viewer `throwCommit.ts`
`throwClear` alone passes; every other caller (the mover, fire, doors, the camera, climb, traversal, the rocket,
effects, the room's queries) stays two-sided as before. (Since then the walk's segment body, the overhead casts
below and the third-person camera's pass, LATER 1057 below, ask it too. The camera's lead probe does not: viewer
`playerCamera.ts` ~:541, `FUN_0029cbb0` -> `FUN_0031e0a0` D:L143688 -> `FUN_002d4780` -> `FUN_002d2890`, the same path,
stays two-sided -- LATER 1066.) The one-sided test takes the micro's own sides (micro 290-321: the raw normal, an end behind only below -1e-5), so an end exactly on a face is no hit (the review's F1); its review
decoded micro 279-363 from the ELF's bytes and confirmed the normal's sign, the front-only mode and that the edge
test cannot turn a rejected crossing into a hit (the EE routine at 0x2dd150 returns before it). Pinned: `segment.test.ts` and `grenade.test.ts` ("LATER 250",
RED first at a wall wound so the clearance enters it from behind); Frostfire's yaw-90 container (a front entry) still
refuses. *Was:* "Not read: what `FUN_0032ad20`'s two-sided collider (D:L227611) makes, and whether any is in the
port's grid." **Read since (LATER 1057, 2026-11-15; a reading from the decompilation, re-read at the source by its
fresh re-review at 80478ffe5d):** `FUN_0032ad20` sets bit 1 on a node it names by the string at 0x3f6fe0 (D:L227596,
"PARTICLE DI NODE"): a particle effect's node only. Every node the level reader builds goes through `FUN_00316e30`
(`FUN_00311520`: types 1 and 5 D:L212597-212602; type 2 D:L212604-212608 via `FUN_00310da0` -> `FUN_00317d90`
D:L212356; types 8 and 9 call it first, D:L214771, D:L222316; the other branch D:L212652), and the `& 0xfd | 2`
writers of `+0x80` are exactly three (D:L227610-227611, the SEAL's body D:L419731, `FUN_001ff8a0` D:L59846 above).
Still not settled: an instance's node is copied by `FUN_00316e10` (D:L216411 -> D:L215801), a virtual call through
the prototype's vtable `+0xc` the decompilation does not resolve (the instance below, MP51's `access1`, captured at
0x41); clutter nodes and r0004's nodes are not covered. Research 382 s8 holds the whole reading.

**Built for the overhead casts (INV-WATER-CROUCH, 2026-11-07; reading, pending review):** the stand's headroom
(`FUN_0057efe0` D:L441190-441245: the stance's hips + 2 to the feet + 19, or + 12 from prone) and the jump's
(`FUN_0057f150` D:L441263-441285) both cast through `FUN_0031e1d0` -> `FUN_002d4780` -> the same per-collider
`FUN_002d2890`, so on the hull they too count a face only entered from its front. Viewer `mover.ts` `cameraClassClear`
now asks `segmentHits(.., isCameraClassSurface, ALL_LAYERS, true)`; it was `segmentHit`, two-sided, since PF-15
(37feb5aa4) and PAR-50. The finding it closes: water polygons are wound facing up (MP12's 127, MP7's 61, all ditype 3,
cameratype 0, passing the camera-class filter), so in water 7.5-8.5 deep -- over the crouched ray's start, the feet +
7.504, and under the 8.5 crouch limit (`FUN_005857e0` D:L444334-444355) -- the two-sided up-ray met the water from
below and the port refused a crouched SEAL his stand (`placeGate` 'reset', the press forgotten) and his crouch run (the
crouch walk at 10.5 instead), on MP12 and MP7 among 15 maps (seat b6's investigation,
`agent-mail/evidence/water-crouch/REPORT.md`). The callers: `Walker.headroom` (`placeGate`, `stanceRefused`,
`stanceGate`, `popStand`, `Traversal.cancelDive`, the crouch run's branch) and `Walker.jumpClear` (the bots' dodge in
match `matchBots.ts`; the jump itself still does not ask it, D13). A down-facing ceiling still refuses; an up-facing face
over the head (a roof's top seen from under it, a floor above) no longer does. The same flip opens non-water places on
every map (the census, `agent-mail/evidence/water-crouch/census.md`: 73,992 water and 37,327 other flips over 3.66
million crouched floor samples of the 34 maps; 36,757 of the other flips meet an up-facing face, and 35,064 of all 37,327 other flips sit under
the stood head, 17.394 -- under tables, consoles, crates, pipes, a raised shack's floor, a dredge's deck; M62's are
mostly a terrain sheet stacked 10 under another); no capture yet of the original standing up under an up-facing face,
the evidence that would move this from reading to proven. Pinned: viewer `waterCrouchStand.test.ts` (unit), `waterCrouchDisc.test.ts`
(MP12 (1532, 35.5, 1892) and MP7 (1484, 39.4, 1724), the dev disc), `crouchSlope.test.ts`'s low ceiling re-wound
facing down. Re-pinned: `bridgeWedge.test.ts`'s LATER 687 case (MP9's `congo2_tree4` rest, a synthetic placement no
player's route reaches): the up-ray met the trunk's own leaning faces from behind, so the stand press there is now taken
and the body walks out at 0, 90 and 270 (was: forgotten, stuck). The bot graphs' hashes (`navigationGraphIdentity`) are
unchanged. No constant added or renamed.

**Built for the third-person camera's pass (LATER 1057, issue #812, 2026-11-15; reading, pending review):** this note
left the camera two-sided "as before", with no reading of its own. Its pass (`FUN_0029bf70`) runs the same per-collider
tests: the main probe through `FUN_0031e0a0` (D:L143385; D:L220080-220099) -> `FUN_002d4780` (D:L220094) ->
`FUN_002d2890` (D:L175777-175788), the four side probes through `FUN_0031de90` (D:L143549; D:L219994-219999) ->
`FUN_002d3cf0` (D:L219997) -> `FUN_002d3030` (D:L175698-175710), whose own start word is set the same way (0x30 when
`+0x80` bit 1 is set, 0x20 otherwise; type 2's D:L175277-175282). So on the hull the pass too counts a face
only entered from its front. Viewer `cameraRig.ts` `cameraPass` now asks `segmentHits(.., accept, ALL_LAYERS, true)`
for the main probe and the side probes; the room's reproduction of the pass (`net/shotCone.ts` `reproducedEye`) calls
the same function. The finding it closes: MP72's gray tent valance (one-sided, facing out, camera-class), met from
inside by a standing SEAL's boom, pulled it 26.80 -> 0.75 in one tick and held it 1.5 s (the playtest
PT-20261115-4a3a-1; the investigation's dev-disc simulation, `agent-mail/evidence/pt-tent-eave/camera/`). The hold, the
let-out and the drawn camera's own two-sided adaptations (H309) are unchanged. The reading and what is unsettled:
research 382 s8. Pinned: viewer `cameraPassFrontOnly.test.ts` (unit), `cameraPassTentDisc.test.ts` (the dev disc); the camera tests' synthetic walls re-wound to face
the boom they stop (research 382 s8).

**The behind test.** `FUN_005b3890` D:L468985-468989: `FUN_00309200` (a subtract) of the actor's position `+0x1c` and
the stored hit point `+0x1090`, its y zeroed, dotted with the stored normal `+0x10a0..+0x10a8` (the slot's
`+0x10..+0x18`, not `+0x10b0` or `+0x10bc`); 0 or under drops the contact. D:L468990-468993: the actor matrix's row
`+0x20` against the same normal, 0 or under drops it too.

**The contact's distance at the walk's stand-off.** The hit is the segment's crossing of the face at its line's height:
the head line's at the head + 2, the centre's at the feet + `step_height` (research 217 s2.1); nothing gates its
distance but `FUN_005b3890`'s 24 across the ground (D:L468986). With the port's stand-off the hit lies 3.5 off the body
at the line that met it, the head line's at the brace (s4.1).

**Also read, not built (the walk):** the walk's own wall query is the same one-sided test, so in the original a body
walking into the back of a hull polygon is not stopped by it; the port's slide pushes from either side. Back-to-back
pairs such as `deck_climbers` / `noclimb_invis` give each side its own face, so the brace's walk is the same either way
-- over their overlap: `noclimb_invis` (x 1670.71-1711.55) is wider than `deck_climbers` (x 1673.34-1709.32), and over
its two end strips, about 2.6 and 2.2 wide, nothing faces a body coming from +z (PAR-21a's census, below). For PAR-21.

**The census (PAR-21a C4, 2026-10-17; a heuristic over the port's hull, no body walked; no build).** A throwaway
script outside the tree (not committed) over the 22 served maps (`public/maps/index.json`, read from the disc through
`loadMap` / `groundPolygons` / `groundGrid`): of the slide's walls (`isWallSurface`; the MP2, MP6 and MP72 counts equal
research 217 s2.5's 2422, 3362 and 7390), the columns along each wall every 2 (at most 12), a spot 4 behind its plane,
each walkable floor there (`probeGround`, n_y >= 0.6428) and its lines at + 6.5, + 12.138 and + 19.394 that cross the
wall from behind. A test has **no partner** when no steep polygon faces the walker at or before 1.0 past the wall; its
spot is **reachable** when, of 16 level rays 400 long from it at the floor + 6.5, at most 8 first hits are faces seen
from behind (inside a closed solid every one is); **pass-through** when nothing faces the walker within 30 past the
wall. A wall counts once if any of its tests does; "unique" drops instanced copies with identical points (the `X` and
`X=X` pairs). Totals over the 22 maps: 112,126 walls, 43,150 tested from behind, 27,024 with no partner, **6,823 also
reachable (5,760 unique)**, 5,876 pass-through, **3,016 unique pass-through on the low line** (the feet + 6.5), 114 of
the reachable ones climb faces. Per map (walls / no partner and reachable / unique / low-line pass-through, unique):
MP1 3842 / 286 / 252 / 135, MP2 2422 / 129 / 94 / 50, MP5 4240 / 157 / 154 / 108, MP6 3362 / 248 / 184 / 69, MP7 3981 /
58 / 58 / 42, MP8 7769 / 434 / 434 / 151, MP9 8326 / 483 / 407 / 235, MP10 7242 / 530 / 311 / 111, MP11 2191 / 88 / 84 /
49, MP12 5217 / 264 / 259 / 164, MP51 4953 / 214 / 194 / 98, MP52 2864 / 498 / 490 / 396, MP53 2937 / 145 / 145 / 76,
MP61 2565 / 301 / 293 / 173, MP62 3548 / 212 / 210 / 135, MP64 9119 / 290 / 201 / 51, MP71 5132 / 285 / 176 / 64, MP72
7390 / 628 / 489 / 292, MP73 5105 / 103 / 84 / 48, MP81 2912 / 395 / 365 / 203, MP82 7831 / 521 / 475 / 158, MP83 9178 /
554 / 401 / 208. MP6's largest groups are its window quads (`mp6_window_med`, `mp6_window_wide`, each a coincident pair
facing one way), the truck bodies and `jwall06`. Not tested: the prone lines, moving owners (doors), and whether a
spot is reached from the map's play area (the rays only refuse a closed solid). So the one-sided walk would open
thousands of faces on every map: it is not built without a capture first (a body walked into the back of one of
these, MP6's window quads the first), PAR-21's call (D16's owner) on the controller's word.

*SEGMENT-BODY part 11, 2026-11-04 (proven, on one barrier): captured.* The capture this census asked for was made, on
MP51's `access1` rather than MP6's windows: r0004 on PCSX2 against our local Horizon copy, Scotho's word of 2026-11-04,
ac (`agent-mail/evidence/eph-hunt-2026-11-01/segment-body/mp51-barricade/RESULTS.md`, two trials each way, a memory
trace of every guest frame). Every wall of `access1=access1/good_parts/di_good` faces +z. Walked out of wc16 (+z,
from (1493.1, 48, 1036.6)) into the intact planks, the original passes them at full speed (z 1046.4 -> 1050.7 at
65 u/s, no contact stored). Walked in (-z, from (1493.1, 43.26, 1065)), it stops at z 1054.375-1054.417, 5.8 off the
1048.6 plank, the contact on the plank with normal +z. The collider the stored contact names reads `+0x80` = 0x41:
bit 0 set, bit 1 clear, the one-sided start word under `FUN_002d2890` D:L174831-174837 (the slot-to-collider mapping
and the r0004 offset are the capture's own UNVERIFIED note). So the segment body's one-sided hit is the original's on
this face; the port stops the walk in at 1054.708 (the residue is LATER 681). Held by `accessBarriers.test.ts` (disc)
and `c4Barricades.spec.ts`. Caveat: the walking client joined and switched teams, so it may have been a terrorist,
not the SEAL asked for; a SEAL's walk is not separately captured. The census's wider count (3,016 faces) is not
re-scored by one barrier.

*MV-PARITY (b2), 2026-10-31 (reading, pending review):* the one-sided test is now built for a face's END only (viewer
`WALL_END_CONTACT_READING`, research 217 §2.3): an end met from behind its face's own normal is no hit. Backed by the
emulator parity harness's capture of M51's ditch (EPH runs 20261031T154035Z, 154148Z, 154254Z and the live run 014055Z,
the investigation's gap (b), `agent-mail/evidence/eph-divergence-2026-10-31/`), 6d's lane decision under 5d's MV-PARITY
(b2) dispatch (the plan's Log, 2026-10-31). Faces stay two-sided, still owed the capture above; a face wound away from
the walkable side now blocks along its length but not at its end.

## 5. H160 restated

The owner's question (H160) was whether the original stops the SEAL at the scaffold or lets him climb. With the brace
render-only and its collision a climb face, the question becomes: **does the original offer the hang on
`deck_climbers`?** The reading (s2) answers **yes, from the +z side** (the icon at h 29.99, the press, "Stand -> Hang",
the pull onto the deck at 30), and **no climb from under the deck** (`noclimb_invis`, appflags 0). Walking in without
the press, the original's walk is stopped at the face by its probes as read (research 217 s2), as the port's is. A
capture of the original at the brace -- straight in from +z mid-face and near an end (the icon or not), the press, and
from under the deck -- would prove it, and settle s4.1.

## 6. Readings and placeholders

PB-3 and PB-3b added no constant. PAR-21a (2026-10-17) adds one reading and one plain value:
- `CORNER_HITS_READING` (viewer `climb.ts`, read by `cornerDrop`, which takes it as its mode; `'span'`): which of the
  walk's other hits the corner drop asks -- a face the walker stands within the horizontal span of, not one the slide's
  disc meets only at its end (s4.1, the outside corner). `'any'` asks every front-met hit. Two readings, unsettled
  (parity clause 7): a still body's side records give `'span'`'s outcome at Frostfire's -120 corner, a moving one's
  (from about 1.05 a tick) `'any'`'s; the original's stand-off there is its reach (C3), unread. `'span'` is the
  controller's choice, kept for the existing pin pending a capture: HUMAN_TASKS H229 (walk, then run, into that outside
  corner; CLIMB offered or not). The faithful rule (the side records cast for the other hits) is PAR-21's, with C3.
- `CORNER_DOT` (viewer `climb.ts`, 0.9) is the decompilation's literal (D:L413894), a reading, not a stand-in.
- `GRAPHLESS_OWNER_SIDES_ADAPTATION` (scene `probe.ts`, read by `firstHit`; MP61-SLIDE-FALL, 2026-12-14; its retirement LATER 2594; a port
  adaptation with no original, kept on the main controller's ruling of 2026-12-14: it reaches no collider of the
  game's, and re-winding the port's floors the night before a release is risk with no parity gain): an owner the port
  made without a node of a
  scene graph (`CollisionOwner.flags` absent: `collisionRuns`' inferred owners, the Forge's blank floor, its authored
  solids and copies, a content map's regions, a hand-built floor) is met by the down probe from either side, as
  every owner was before s8's fix -- the original's two-sided collider mode (0x30), given to owners with no collider
  byte. Why it exists: the port's hand-made floors are written in the corner order the original's convention reads as
  face-down (the Forge's `floorGround`; most of the tests' synthetic floors). It reaches no collider of the game's:
  every owner of the disc's 34 maps carries its node's flags and is one-sided (the census, s8, which asserts the
  count: none without). What it costs: the Forge's floors and solids and a content map's regions are met from either
  side, so a content map can still stand a body on the back of its own geometry. What would retire it: the port's own
  floors re-wound to face up and the Forge's copies of disc pieces given their nodes' flags.

The values pinned by the probe are readings of the disc through the repository's readers (s1) and the port's measured
behaviour (s3); the original's offer is the reading of s2, pending review. s4.1 and s4.2 are built (PB-3b, reading,
pending review); of the departures s4.1 names, any hit replacing the contact and the corner drop are built (PAR-21a,
reading, pending review); the weapon line's slot is built (SEGMENT-BODY part 2, 2026-11-04; reading, pending review; its
constants `WEAPON_LINE_LENGTH_READING`, `WEAPON_LINE_ONE_SIDED_READING`, `WEAPON_LINE_POLYGON_SET_READING`,
`WEAPON_LINE_ITEM_MODEL_READING` (a placeholder until 2026-11-23) and `WEAPON_LINE_BOTS_READING` are listed in research 86 s7.2), the moving tick's drop check is named, not built, and the reach and s4.3's one-sided walk are
PAR-21's. *Was:* "the weapon line's slot, the moving tick's drop check and the reach are named, not built". Was: "No constant is added (PB-3b adds none either). ... the
departures s4.1 names (any hit replacing the contact, the corner drop, the reach) and s4.3's one-sided walk are
PAR-21's."

## 7. The wall beside the brace (2026-10-21; the port, on the fixture)

The playtest names a second spot, a wall beside the brace. It is not another climb face. Measured with the page's
`Walker` and `Traversal` on the fixture `RUN/MP6.ZDB` (the bytes s1 compared with the disc; this run had no disc and
no decompilation, so nothing here is a new reading of `FUN_005b3ce0`):

- The rails `deck_dis_outside` and `deck_dis_inside` are ditype 2, appflags 0, material 3, from about 29.5 to 43.3.
  Along the brace's edge they stop at x 1672.5 and resume at x 1710.5: the gap is `deck_climbers`. From the deck at
  (1660, 30, 1428), yaw 180, the walk meets `deck_dis_inside`, stops short of its plane at z 1439, and the feet stay
  at 30. Nothing is offered. Appflags 0 is the offer's own gate (`FUN_005b3ce0` D:L469131-469132; `keepContact` asks
  `CLIMBABLE` before `planClimb`).
- The sand berm `g373` (appflags 0, along z 1380-1404) walked from (1700, 0, 1412), yaw 0: the feet stay at 0, the
  walk meets `g373`, and nothing is offered.
- The deck's stair, `di_top1` polygon 2293, walked from (1800, 0, 1616), yaw 0, still ends on the deck at 30. That
  ramp is the deck's own way up (s1), and it stays.

No walker change follows. `deck_climbers` remains the class-4 hang of s2: a press from the +z side, feet on the ground
until the press. What a capture still has to show is s5.

## 8. The down probe is the same one-sided test, cast top-down (MP61-SLIDE-FALL, 2026-12-14; reading, pending review)

Read for a live field bug (a player standing still at a ledge's
north edge dies of a "fall"; the evidence and the real `Walker`'s run of it are with the main controller). Simulation
track, guarded (movement and damage). Read by this section's first author in both exports and re-read at the source by
its second (the lane's third builder, the paragraphs so marked); no reviewer outside the lane has re-read it. Since
then a capture of the original at that ledge measures it there (below: proven on one face, a reading everywhere else).
**Built 2026-12-14** (`scene/src/probe.ts` `firstHit`; the last paragraphs of this section): reading, pending review.

**The down probe.** The body's floor is asked of the world as a column: `r0004:0x005bb370` (D4:L511083-511109; r0001
`FUN_005b4f30`) hands the feet's (x, z) to `r0004:0x0033b4b0` (D4:L241094-241114; r0001 `FUN_0031dea0`,
D:L220002-220024), which runs `r0004:0x002f18d0` (r0001 `FUN_002d49c0`). That function makes the column a SEGMENT from
y +50000 to y -50000 at (x, z) (D4:L196304-196309; D:L175813-175818), sets the side word to 0x20 (D4:L196310;
D:L175819) and walks the colliders with the segment loop §4.3 read (`r0004:0x002ef7a0`; r0001 `FUN_002d2890`), which
sets the word again for each collider: 0x30 when its `+0x80` bit 1 is set, else 0x20 (D4:L195322-195327;
D:L174831-174837). By §4.3's read of the polygon test, under 0x20 only a segment that STARTS in front of the polygon's
own normal and ends behind it hits. The start is the top. **So the down probe takes a polygon as a floor candidate
only when its own normal's y is positive** (a two-sided collider excepted); a face whose own normal tilts down, however
little, is a back face from above and is never the floor.

**Two column queries, both one-sided** (the third builder's re-read, 2026-12-14; reading, pending review; it corrects
this section's r0001 lines for `FUN_002d49c0`, first written ten early). The chain above is the SLIDE's own look-ahead:
the slide's frame (`FUN_0054edf0`) asks it for the floor under the place the slide is taking the body to
(D:L417164-417180), and it takes the surfaces of the segment class (bit 1; `FUN_002d2890` D:L174845). The floor record
the slide's TEST reads (the paragraph below) is the body's per-tick one, filled by `FUN_005b0420` (D:L467030; its pick
`FUN_005b5d40` at D:L467055) from the actor's batched type-1 record, which `FUN_002d3030` walks -- research 23 s1.1's
chain, `probe.ts`' own. Its type-1 branch builds the same segment, top first (y +50000, then y -50000:
D:L175113-175123; r0004 `FUN_002eff40` D4:L195604-195614), sets the side word by the same rule (D:L175151-175158;
D4:L195642-195649) and calls the same polygon test on the ground class (bit 0; D:L175326-175328; D4:L195817), stopping
at the model's first hit. The polygon test is one routine for both: r0004's export decompiles it (`FUN_002fa140`,
D4:L201417-201459; r0001's 0x2dd150 is not decompiled) -- program 0x10, then 0x20 for each edge, and no read of the
record's type. Research 80 (L208, 2026-11-23) read the same routine instruction by instruction for the floor query and
says the same: the line must enter the face from its front. The polygon class's other test, the altitude slot `+0x18`
(`FUN_002dd8e0`, D:L181053-181120; not on the floor query's path, research 80), takes one winding too: it refuses a
normal whose y is 0 (D:L181084) and any column for which one edge's ground-plane cross is at or under -1e-5
(D:L181093-181098), which for a convex polygon is every column of a face whose own normal's y is negative.

**The two-sided bit is on no ground collider** (read at the source by the third builder, 2026-12-14; reading, pending
review). `+0x80` is written by code, never read off the disc: a node's parameters are 96 bytes (`+0x00..+0x5f`,
`sceneGraph.ts` `NPARAMS_SIZE`) and the constructor sets bit 0 and clears bit 1 (r0001 `FUN_00316e30` D:L215827-215828;
r0004 `FUN_003343d0` D4:L236898-236899). Bit 1 is set at three places in each export and nowhere else: a particle
effect's node (`FUN_0032ad20` D:L227610-227611, named by the string at 0x3f6fe0; r0004 `FUN_00348330`
D4:L248795-248796), the SEAL's own body (D:L419731; r0004 D4:L458523) and `FUN_001ff8a0`'s structure, not a node of the
hull (D:L59846; D4:L65167). r0004's patch builds every node it adds with the constructor (MP61's D4:L187933-187936,
MP1's D4:L186320-186323, MP83's D4:L183425-183428), copies the byte from one disc node to another (D4:L183837,
D4:L183881, D4:L183913, D4:L183945, D4:L185495, D4:L185700) and clears bit 0 on five MP1 nodes (D4:L186515-186531,
`CollisionOwner.stopAtFirstHit`); it sets bit 1 nowhere. The port's grid holds none of the three two-sided kinds, so
**the fix needs no two-sided exception and `CollisionOwner` no new bit**. Still not settled, as §4.3 says: a placed
instance's node, copied through a virtual call the decompilation does not resolve (the one instance captured read
0x41, bit 1 clear).

**The slide's ground.** The slide's test asks only the floor record the down probe left (`r0004:0x00554180`,
D4:L455812-455872; r0001 `FUN_0054f330`): it slides when the record's normal's y is under cos `max_slope`, the
polygon's kind is not 1 and, for a body not prone, the polygon's extent is 4.0 or more high. There is no lower bound:
a floor record at n_y 0.02 slides. Each sliding frame adds `(1 - n_y) x g x dt` to the slide's speed with no cap and
no test of progress (D4:L455754; r0001 D:L417156); the exit hands that speed to the landing (D4:L455699-455702; r0001
D:L417102-417104), whose damage reads it.

**The face.** r0004's map patch adds node 0x2e0b80 to MP61 (`scene/src/r0004MapPatchTable.ts`). Its first polygon, as
the patch code writes it (D4:L187944-187954; the table's three points in the same order): (896.0, -29.804, 1866.571),
(826.625, -29.804, 1866.571), (826.656, -48.725, 1866.223) -- flush with the ledge's top edge, leaning 1.06 degrees
under it. Its own normal, by the polygon test's convention `(p2 - p1) x (p0 - p1)` (§4.3), is **(0, -0.0184,
+0.9998)**: its y is negative. The code that makes the node sets no two-sided bit (D4:L187932-187969: the polygons
added, `+0x5d` bit 4 through `r0004:0x00330650`, D4:L234654-234674, the node linked). So in the original a top-down
probe never meets it: a body off that edge has the ground 17 u lower as its floor and falls to it (the port's own run
lands there at 94.1 u/s, under the hurt speed).

**The port.** `scene/src/probe.ts` `firstHit` turns every polygon's normal up (`upNormal`) and takes either winding
(`lineCrosses`; its note says the polygon test was not decoded far enough to say more -- §4.3 has decoded it since).
So the port's column probe is two-sided: over a 0.13 u strip at that edge it returns the patch face as a floor at n_y
+0.0184, the mover slides on it (`viewer/src/mover.ts` `slideOrMove`), the body is held against the ledge while the
speed grows by the original's own law, and back on the ledge's top the slide exits into a landing of 430-630 u/s: a
death. **The root is the probe's side, not the slide's law.**

**How wide.** Of the 230 polygons r0004's patch table adds, 18 are near-vertical with a down-tilted own normal (a
static read of the table, by parent node: mp51 3, mp6 3, mp61 5, mp72 4, mp8 2, mp82 1), and 15 more face down more
steeply. The disc's own hulls: the census below.

**The capture (2026-12-14; proven on this ledge -- a memory trace of the original running, the rig's private record
MP61-SLIDE-PC1; relayed by the main controller, not read by this section's authors).** r0004 on PCSX2, Sujo, three
trials each. (a) Walked slowly to the ledge's north edge and left standing: 3 of 3 stood 10 s at z 1865.88 / 1866.11 /
1866.11, the feet at y -30.60, the floor record's normal (0, 1, 0), no air bit, both speed words 0, health 1.0; a
fourth trial coasted to z 1866.58 and fell as (b). (b) Stepped off at a walk, 3 of 3 alike: the feet leave at z 1865.88,
y -30.60; **the floor record's normal goes from (0, 1, 0) to the slope's (-0.26, 0.949, 0.178) on that frame or the
next and is never the face's on any frame**; a free fall of 12 frames, the fall speed (`+0x1340`) stepping 7.84 a frame
to 86.25; the feet -30.60 -> -48.50, **17.9 down**, the landing at z 1871.47; the slide's speed (`+0x1344`) 0 on every
frame of every trial; health 1.0 throughout. The geometry as the rig read it off the disc: the ledge's top at y -29.80
(x 826.6-896, z 1796-1866.6); the patch face from z 1866.2 to 1866.6, y -48.73 to -29.80, its normal as wound (0,
-0.0184, 0.9998); beyond it two slope triangles, normals (-0.260, 0.949, 0.178) and (-0.357, 0.933, 0.054). So the
original never takes that face as its floor, never slides there and takes no damage: the reading above, measured on
one face. It is not a measurement of every down-wound face of every map.

**The census (2026-12-14; a measurement of the port's hulls, `viewer/test/downFaceCensus.devdisc.test.ts`; the dev
disc's 34 maps through `loadSimMap`; its rows are asserted there).** Two rules written out beside each other
(`viewer/test/helpers/downProbeRules.ts`): the port's (every normal turned up) and this reading's (the own normal's y
over 0); `probeGround` agrees with the first at all 1,201,817 columns asked. Of 192,369 ground-class polygons that are
not vertical, 3,574 have an own normal pointing down, and the port's probe returns 2,106 of them as a model's first hit
somewhere; by the turned-up n_y, at or over cos `max_slope` / under it to 0.1 / under 0.1: 876 / 780 / 450 (the 22
online maps: 30 / 106 / 96, of 116,403). Eleven online maps and four campaign ones have no down-wound ground polygon at
all. **Not one of the 2,106 belongs to a map's own hull as the disc has it**: every one is a clutter instance's
(`CLUTTER.ZAR`'s props, closed solids with undersides) or a face r0004's patch adds.
- *Floors (at or over cos `max_slope`)*: 776 are the pick of a prone body with its feet at the face's height (594 of a
  standing one). 765 are clutter undersides -- 747 on five campaign maps (`palmtree1`'s canopy, `m53_winecask`, `cart1`,
  the benches, the light fittings, `m82_pipes2`), 18 online (MP61's eight `light_round_nosource` lamps, 10 u2 each,
  17 to 87 over the floor; MP82's ten `military_phone`, 6 u2 each). 11 are faces of six nodes r0004's patch adds, wound
  down and never two-sided (above) -- what a one-sided engine needs for a CEILING: MP1's 0x2dce0c (80 x 60 at y 122.72,
  7.68 under the dredge's deck `floor4` and 8.28 over the floor of `tnt_dredge_group`); MP72's 0x2d7478 (1.46 over
  `b2_wc06/di_roof_b2_wc06` at (1739.8, 1016.1), 27.66 over `b2_wc06` at (1720, 1024)), 0x2d78d4 (24.66 over
  `tower/di_top`), 0x2d7f28 and 0x2d8a80; MP83's 0x2d52e0 under `c1` (two ramps and a platform, 35,128 u2, 3.0 under
  `wc13/floor13` at (900, 1700), where `c1`'s own floor is 42 lower).
- *Slide ground (under cos `max_slope`)*: 1,230 returned (online 202): tree trunks (`palmtree`, `palmtree2`,
  `bananatree1` on MP5, 98; `palmtree01`, `palmtree02`, `tree_brazilian_nut2` on MP61, 77), barrels, lamps and a pole,
  and r0004's near-vertical patch faces (MP61's four nodes, MP51's three, MP72's two, MP6, MP8, MP52 and MP82 one each).
  Each is a face the port can take as slide ground today, as at the ledge.
- *The disc's own evidence of where bodies are.* All 4,591 spawn and respawn slots of the 22 online maps find the same
  polygon under both rules (the slot's own pick and a standing body's). Of the 946,155 AI cells of the online maps,
  647,010 have a floor under a standing body and 21 picks move: 12 under MP1's patch face (cells of the floor at
  114.44, their own height 114.36), 1 at MP72's lid (124.37, the roof's 124.52), 1 at an MP82 telephone, 4 beside MP5's
  palm trunks and 3 at MP83's ceiling (one a cell of `c1`'s floor, 70.82; two stored at their sub-map's lowest height
  over the stairs). **Where the two rules part, the cell's own height (`aiCellY`) is within 0.5 of this reading's pick
  at 18 of the 21 and of the port's pick at none** (it is 8.36 off under MP1's face). Over the campaign maps whose
  `AIMAPS.MPS` the reader parses (M61, M63, M71, M82; the other eight are said in the test's output, with no cell and no
  slot asked): 88 more cells move, all at clutter; 58 have their height at this reading's pick (one of them at the
  port's too); the other 30 stand at a prop on the floor (22 at M82's floor pipes, the cell mostly at the floor 0.6 to
  0.7 under the pipe's underside and 5.7 to 5.8 under its top; 8 at M71's barrels, a cart and a chair), where neither
  pick is the cell's height.
- *No mirrored frame* (a scratch measure over the 34 maps, not committed): no node of any scene graph has a matrix of
  negative determinant, and a clutter instance's is a turn and a positive scale (`clutter.ts`), so the winding the port
  reads in world space is the winding the original tests in the collider's own space.

**What the port does today at those ceilings (the real `Walker`, idle, a scratch run at bd3d3baf17; not committed).**
On MP1 a body placed on `tnt_dredge_group`'s floor at (1400.9, 114.44, 1398.8) is stood on the patch ceiling at 122.72
and, five ticks on, on the dredge's deck at 130.40: carried 15.96 up through the deck standing still, each face in turn
the highest candidate within the standing probe's reach. On MP72 a body on the roof at (1739.8, 124.51, 1016.1) is
stood on the lid at 125.97. Under this reading the original stands a body on neither. The same root as the ledge.

**The clutter faces, seated (the census's `seat`; the main controller's question: is any a TOP a body is meant to
stand on, wound down by a quirk of the data?).** Each of the 765 clutter faces above is placed among the other faces
of its own prop at its column: 480 have a face of the prop over them (an underside or an inner face: the bed of
`cart1` under its top 1.3 higher, `tabel1`'s top 0.6 over its underside, `m53_winecask`'s lower flanks, `stall1`'s
canopy underside 2.2 under its top, `palmtree1`'s canopy), 275 are alone at their column (a sheet seen from below:
the lamps' discs, `kitchen_no_light`'s and `ceiling_no_light`'s panels, `m82_pipes2`'s overhead sheet 35 over the
silo's floor, which has no up-wound face at all, the benches' backrests, `fallen_tree`'s invisible leaning slab's
bottom edge) and 10 are their prop's highest face there: two `m53_toilet` cistern bottoms, two chair slivers under
1 u2 and six rim faces of two `palmtree1` canopies 59 over the ground. Every top a body would stand on -- a crate's, a
table's, a cart's bed, a bench's seat, the sandbags' -- is wound up, and is a floor under both rules or becomes one.
None is a floor lost.

**The port's own floors are another matter (found building the fix, 2026-12-14).** A floor the PORT writes by hand,
corner by corner in the natural order (x0 z0, x1 z0, x1 z1, x0 z1), is face-DOWN by the original's convention: the
Forge's blank floor (`viewer/src/forge/ground.ts` `floorGround`), and most of the synthetic floors of the unit tests
(of 55 test files with such a literal, the rule with no exception reds 29, and `viewer/test/walk.test.ts` loses 39
tests and then loops without end). The Forge's floor, a content map's regions and most of those test floors are owners
made without a node of a scene graph and carry no flag word (`CollisionOwner.flags` absent), which is how `modelGate`
already tells them. *Was:* "These owners ... carry no flag word": not so for every test floor (below). They are kept
two-sided, as before:
`GRAPHLESS_OWNER_SIDES_ADAPTATION` (s6) -- a port adaptation with no original, **kept on the main controller's ruling
(2026-12-14)**. It reaches no collider of the game's: the census counts every collider of the 34 maps by whose it is
(16,583 hull nodes, 103 patch nodes, 2,353 clutter instances) and asserts that none lacks its node's flag word, and
with the adaptation `probeGround` is the one-sided rule at all 1,201,817 columns. What it leaves as it was: the
Forge's floor, its authored solids and its copies of disc pieces (their owners are built without flags), a content
map's regions, a hand-built floor made without flags -- a content map can still stand a body on the back of its own
geometry. One port-built hull does carry a node's flags and is one-sided: the hull the Forge's Build makes for a
reshaped disc node takes that node's owner, flags included (`viewer/src/forge/geometry/world.ts` `reshapedHull`), its
faces wound as the edit mesh draws them (not run; the review's F7, LATER 2606). `scene/test/probe.test.ts`'
model-gate test (its `slab()` was face-down under flagged owners) has its slab wound up on the controller's word and
keeps a face-down control that asserts no hit under a live node and a hit under an owner made without one. *Was:* "The
one existing test it reddened" -- it was not the only one. The whole viewer suite at 94eaab4746 (a box) failed 204
tests and 2 suites in 13 files, each re-run singly and read (lane-mp61-b, 2026-12-14): in twelve a hand-built floor
or slope under an owner given a node's flag word (`flags: 0x1001` in `viewer/test/parity/world.ts` `scene`, a region
shift in `probeLayerMask` and `cameraPassLayers`, a clutter prototype's in `forge/clutterPiece`) was wound face-down
-- a stand-in for a disc floor, which is wound up -- and is now wound up, its first corner kept, no assertion changed
(`parity/world.ts` keeps the face-down slab as `overhead()`: `parity/movement.test.ts`' headroom and jump rays are
one-sided casts and meet a ceiling only from below). The thirteenth, `cameraWallClip.test.ts`' sweep of
`RUN/MP72.ZDB` (a dev-disc measurement), counts 75 feet-axis rows, not 73: two-sided, the sweep's column topped out on
r0004's face-down ceilings 0x2d78d4 (243.91) and 0x2d8a80 (120.97) -- it stood two starts on 0x2d78d4 at (1540, 1300)
and (1540, 1340) and left out (1580, 1340), (1700, 1380) and (1700, 1420); one-sided they stand on `tower/di_top` at
219.25 and `wc18/di_ext16_5` at 42.50, the original's floor (the camera's column, `FUN_0031dfd0` -> `FUN_002d49c0`,
side 0x20, D:L220067, D:L175819), and the point (1580, 219.25, 1340) adds the two rows, yaw 225 and 315, pitch -20,
past `tower/di_railing` from the feet's axis only (the check's own artefact), which the test now holds by name.

**The fix (built 2026-12-14, `scene/src/probe.ts` `firstHit`; reading, pending review; simulation track, guarded).** A
node's polygon is a floor candidate only when its own normal's y is over 0 (`turned`, kept as `upNormal` computes);
one whose own normal points down is skipped before the footprint test, so it is never the model's first hit and hides
no polygon after it. No node is excepted. What it changes, by the census: a body is no longer stood or slid on any of
the 2,106 faces above -- r0004's ceilings (MP1, MP72, MP83), the props' undersides, the trunks' and the patch's
near-walls -- and a prop's top that an underside earlier in its model's order hid becomes a floor (a body steps onto
M82's floor pipes instead of walking at their underside; M71's cart beds, 1.3 higher; online only at one MP82
`military_phone`, (896.0, 1445.0)). Nothing a player spawns on changes: all 4,591 spawn and respawn slots of the 22
online maps keep their polygon and their loaded height. Of the 21 online AI cells whose standing pick moved, 20 moved
LOWER (MP1's twelve, 8.28, off the ceiling to `tnt_dredge_group`'s floor; MP5's four, 2.85 to 11.37, off a palm trunk
to the ground; MP72's, 1.46, off the lid to the roof; MP83's three, 8.12 and 41.1 and 41.6, off the lower level's
ceiling) and one HIGHER (MP82's, 5.00, from a `military_phone`'s underside to its top, where the cell's own height
is). Held by: `scene/test/probeSides.test.ts` (unit: the two side modes); another test
(the ledge, to the capture's numbers: off at a walk of 13.0 u/s the port's body is last on the ledge at z 1866.07,
falls 18.00 to (833.63, -48.61, 1871.92) on the slope whose normal is (-0.260, 0.949, 0.178), lands at 94.10 u/s --
twelve of the capture's 7.84 steps -- and stands; the capture: z 1865.88, 17.9, z 1871.47, 86.25 on its last traced
frame); `mp1DredgeCeiling.disc.test.ts` and `mp72RoofLid.disc.test.ts` (the two other symptoms);
`r0004PatchBackFaces.devdisc.test.ts` (all 31 down-wound patch faces on ten maps, 267 columns: a body seeded over each
is never on the ground where the one-sided rule offers no floor -- 143 fall past to a floor below, 116 stand on a
floor over the face's plane that the pick reaches, 8 columns hold no other face); and the census, which holds
`probeGround` to the one-sided rule and every slot to its floor on every map. Each was committed failing first.

**The moved AI picks, read (the main controller's question: is a body standing there today in the wrong place?).**
MP1's twelve: yes -- a body on `tnt_dredge_group`'s floor is stood on the invisible ceiling and carried through the
deck; the cell's own height is the floor's. MP72's one: yes -- stood on the invisible lid 1.46 over the roof the cell
is on. MP5's four: yes -- the cell's centre column falls in a palm trunk's near-vertical back face (own n_y -0.061),
the ledge's family; the new pick is the ground at the cell's own height within 0.45 at three, and at the fourth the
tree's own roots 6.3 over it. MP83's `Cats` cell: yes -- on the lower level's floor, lifted 8.12 onto its ceiling.
MP82's one, the only pick that moves HIGHER: yes by the disc's own height -- today 4.85 under the cell's height at a
`military_phone`'s underside, in the air 13 over the floor, now on the prop's top at the cell's height. MP83's two
`base` cells want the second look: they are stored at their sub-map's lowest height (38.00) over the stair, where
neither rule has a floor -- the pick was the stair's ceiling 2 to 8 over the cell, and is now the stair 33 to 39 under
it; nothing stands there under either. The bots' graph takes every candidate of a cell's column that has headroom, not
the pick; the graphs public rooms play on (MP2, MP51) come out byte for byte (`navigationGraphIdentity`).

**The region words at the moved picks (the fix's review, F2; 2026-12-14; a measurement of the port's hulls, the
census's `Words`, dev disc, every map through `loadSimMap`).** A region word is the first word of the stood-on
polygon's params (`WorldPoly.region`); the walker's next record masks its layers with it (`regionMask`, LATER 1005) and
the page's region cull writes it (`viewer/src/regionCull.ts`: the shown body's floor, 0 writing nothing; each body's
zone). The census asks it at every pick that MOVES between the two rules -- to another polygon or to none -- at each
stood down face's sample columns, prone and standing, every bucket, and at each AI cell's standing pick: 25,282 picks
move on the 34 maps and 12,771 of them change word; online 2,248 and 841. The spawn and respawn slots' floors, and so
their words, do not move (above); no online AI cell's pick changes its word.
- *Online, two maps change a word a body stands on, each from word 0 (a patch face or a clutter face, which the
  two-sided pick stood the body on) to the disc floor's own word under it, where the original's one-sided pick stands
  it:* MP61, 813 of 1,178 moved picks, in 36 pairs of owners -- r0004's patch faces 0x2e0b80 (the ledge: 0 to `g1913`'s
  0x78), 0x2df210, 0x2e3680 and 0x2e2d20, the `light_round_nosource` lamps, the `palmtree01`/`palmtree02` trunks and
  four `barrel_open` -- to words 0xe, 0x1e, 0x78, 0x7c, 0x7e and 0xf8 (MP61's ground carries 8 words); MP52, 12 of 18,
  patch face 0x2ea910 (a near-vertical wall of r0004's, x 3165.5-3196.8, z 2857.2-2888.8, y 91.0-115.4) to `g1065_21`'s
  0x4da (MP52's ground carries 17 words). MP51's 12 (the crack's near-wall 0x2e8600) and MP72's 4 (0x2d78d4's west
  corners) go from 0 to no floor, which the walker's mask and the cull take as they take 0. MP1 (21 moved), MP5 (563),
  MP6 (29), MP8 (32), MP82 (210) and MP83 (68) stand their bodies on word 0 alone: no word moves; the other twelve
  online maps have no moved pick.
- *Campaign (measured, no action):* M53 1,102 of 1,667; M61 519 of 769; M71 1,430 of 3,974; M72 3,163 of 6,866; M73
  4,589 of 7,501; M81 47 of 201; M82 1,080 of 2,038; M52 none of 18; M51, M62, M63 and M83 none moved. Seven are AI cells:
  M61's one (a palm trunk's 0 to `wc26`'s 0x60), M71's four (`cafe01`'s 0x2 to a `table_wood_old` top's 0 at two
  cells; a `garbagecan1`'s 0 to `g733`'s 0x20; `g24159/g25209`'s 0x10 to a `cart1` bed's 0), M82's two (an
  `m82_curvypipe`'s 0 to a silo floor's 0xc00, at two cells).
- *A gap, named:* whether the page draws other bodies and team tags differently for a player standing at those floors
  depends on the floor it came from (word 0 kept the last floor's word in the camera's `+0x2a0`; the new word is
  written). At MP61's ledge the floor a player comes from, the ledge top `g1913` at -29.80, carries 0x78 as the slope
  under the face does, and at MP52 the floors about the wall (`g1065_21`, `g5808`) carry 0x4da, the barrel stack beside
  it (`barrels_tons/g22`, 103.06) word 0 -- so no change is expected there, but none is measured. The eye's floor
  (`cameraFloor`, the same probe) is not counted. What would settle it: a rendered round on a GPU machine with a
  second body in view, the player standing at MP61's ledge top (850.0, -29.80, 1860.0) and stepping north off it onto
  the slope (849.8, -42.44, 1866.5; the port's landing (833.6, -48.6, 1871.9)), and at MP52 on `g1065_21` at (3167.8,
  90.46, 2881.5) beside the wall, coming from `g5808` (3167.8, 90.48, 2875.0) and dropping from the barrels (3175.0,
  103.06, 2881.5): the bodies and tags drawn compared with the page before the fix. Asserted:
  `downFaceCensus.devdisc.test.ts`'s `RECORDED_WORDS` per map and the totals.

**The eight columns with no other face (`r0004PatchBackFaces.devdisc.test.ts`'s `refused`).** Six are on MP51, in a
crack some 0.3 wide in the ground's own hull at (400.4, 849.3) and (402.8, 840.3), between the ground at 51 to 53 and
a bank at 56 to 77, inside the play area (an AI cell of the ground covers each). The patch's near-wall 0x2e8600 was
the one face in the crack and the port stood a body on it; now the crack is floorless, as it is to the original's
probe, and the walk's own rule for a floorless crack carries the body over it or holds it: the test walks a standing
body at each column from every floor 2 and 4 units about it, both ways (96 walks, the nearest passing 0.06 to 0.16
from the column), and none ends in the air or goes more than 2 under the lowest floor there. Two are on MP72: the west
corners of the ceiling 0x2d78d4, 24.66 over the level of the tower's top and outside its footprint, with no floor
within 4. From the tower's height the pick there was already none before the fix (a face more than 20 over the feet is
refused), so nothing changes for a body on the tower.

**The callers (step 4).** `firstHit` serves `probeGround` alone; 92 call sites of `probeGround`, `probeFloor` and
`selectFloor` in 35 source files are reached, the 5 of `probeWater` and the 2 of `upNormal` are not (its values are
unchanged). The reached ones are the body's floor in every state (the mover's place, seed, ground and air ticks, the
slide, the wedge push-out, the prone tilt; the traversal's ladder, climb settle and hand-off; a turret seat's height),
what reads that floor (the footstep's surface, the footprint, the indoors test, the region under the feet, the uphill
stick), the spawn slots' floors, a dropped weapon's rest, and the port's own readers (the bots' graph and walk tests,
the hostage's shove, the Forge's and the creator's checks, the dev and e2e hooks). In the original each of the game's
own is the one-sided column: the per-tick record (`FUN_005b0420` over `FUN_002d3030`'s type-1 walk) or the synchronous
column (`FUN_002d49c0`: the slide's look-ahead through `FUN_0031dea0`; the camera's floor through `FUN_0031dfd0`, its
call at D:L220067, asked at D:L140038; `FUN_0031df50` likewise, D:L220041). Two things seen on the way and NOT
changed, each its own row: `probeWater` still takes either winding where the original's water candidates come off the
same one-sided record (it parts from it nowhere on the disc: none of the 2,375 water-line polygons of the 34 maps is
wound down, which the census asserts); and the synchronous column takes the SEGMENT class (bit 1, `FUN_002d2890`
D:L174845) where the port's slide look-ahead and camera floor ask the ground class (bit 0). The segment queries
(`gridCast`, `segmentHits`, `segmentHit`: rounds, grenades, the blast, the camera's pass, the walls) do not pass
through the probe.

Owed: the whole suites and the workspace typecheck (a box); the rendered round at MP61's ledge and MP52's wall (the
region words, above); the ruling on the port's own floors (above); a capture of
the original under MP1's patch face (a body on `tnt_dredge_group` at (1400.9, 114.44, 1398.8), standing still: its
feet's y each frame -- 114.44 by this reading; queued on the rig); reviewers.
