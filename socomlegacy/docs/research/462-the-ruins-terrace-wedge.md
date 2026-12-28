# 462 -- The Ruins' terrace wedge: the owner's departure (RUINS-TERRACE-WEDGE, HUMAN_TASKS H543)

> 2026-12-16, filed with the departure's branch (`agent/mp12-floor-gap`), before its landing. **Not parity**: the
> owner's departure from the original (HUMAN_TASKS H543; the owner, 2026-12-16, in seat-floorgap's seat, to the question
> "Keep the original's hole in the Ruins terrace (parity, the filed default), or patch it as a departure from the
> original?", his answer verbatim: "Patch the hole"). What the original does is kept here, at its level, so the
> departure stays visible. MISSION's ruling comes with the landing (none is cited here); two readers and his word at
> the landing are owed. Written blind (R589): no test and no typecheck was run on the host that wrote it; the
> instrument runs named below are read-only scripts of the port's own code on the disc's hull, never tests.

## 1. The report

The owner, 2026-12-16, on The Ruins (MP12): "falling through the floor". A body
crouched and at rest on the terrace falls to the water under it.

## 2. What the original does there (captures; a reading of why)

A FALL here is the body reaching the floor under the terrace (the bank and the water, y 37 to 43), never the first
airborne frame (HAZARDS, "captures").

- *The disc* (MP12_GEO.ZED through `worldCollision`).
  The terrace's collider `worldmodel/g403` holds, in surface order, a near-vertical wall face under the terrace --
  the triangle (1385.00, 73.49, 1730) (1385.65, 73.49, 1690) (1385.00, 43.37, 1690), ground-class, its own normal
  (-0.9996, 0.0214, -0.0161): pointing a little UP -- and, AFTER it, the terrace's top: the triangle
  (1350, 86.70, 1710) (1422.25, 86.76, 1710) (1422.25, 86.76, 1619.92). North of z 1710 another top precedes the wall.
- *The reading* (research 281 s8; `scene/src/probe.ts` `firstHit`, `selectFloor`). The ground probe's column is cast
  from the top and takes a model's FIRST hit in surface order (`FUN_002d3030`'s surface loop); a face is a candidate
  when its own normal points up, however little. So over the wall's footprint under that top -- a wedge about half a
  unit wide, x 1385.00 to 1385.65 at z 1690 narrowing to 1385.32 at z 1710 -- `g403` answers the wall (its plane there
  is y 43.4 to 73.5: 13 to 43 u under the feet, by its corners), and never the terrace, and `FUN_005b5d40` picks a
  floor far under the feet. Reading, pending review: the cause is read from the port's transcription of the probe run
  on the disc's hull, not traced in the original at this spot.
- *The captures* (the original running, r0004 on the online pair, one machine, read by the capture rig and re-measured
  from its rows; capture comparisons, unscored by the harness, so observations and not proven; the records
  FLOORGAP-PC1 and FLOORGAP2-PC1 are private, agent-mail `pilot/reads/`):

| The original's body at the wedge | What it did | Runs |
|---|---|---|
| written still into it, standing, heading 270 (facing +x), at (1385.2, 86.73, 1700) | fell to the bank and the water | 1 of 1 |
| a prone crawl across it, 0.025 u a frame | fell | 4 of 4 |
| a standing walk ALONG it (+z at x 1385.10, .20, .30), a full stick | fell (lowest y 37.4 to 37.7) | 9 of 9 |
| a standing walk ACROSS it, 0.87 u a frame | stayed: at most 1 frame in the wedge, no dip | 10 of 10 |
| a standing walk across it, 0.146 u a frame | stayed: 3 to 4 frames in the wedge, a dip of 0.4 to 1.15 u, the terrace again at x 1385.5 to 1385.65 | 10 of 10 |
| a crouched walk across it, 0.466 u a frame | stayed: 1 to 2 frames in the wedge; one of the three dipped, 1.33 u | 3 of 3 |
| a run across it, the stick released and crouch pressed inside it | carried across, 2 frames in the wedge | 3 of 3 |

So across the 23 walks the largest dip on the record is 1.33 u (a crouched one) and the longest stay in the wedge 4
frames. What would settle it as proven: the same legs scored by the harness against a pinned expectation, on more
than one machine.

## 3. The departure

In `worldmodel/g403` each ground-class top face the wall hides gets a face on the top's own plane over the wall's
footprint, put in the collider's run just BEFORE the wall, so the model's first hit in the wedge is the terrace
(`scene/src/ruinsTerraceWedge.ts` `ruinsTerraceWedgePatch`; `RUINS_TERRACE_WEDGE_OWNER`, `RUINS_TERRACE_WEDGE`). On
the disc that is ONE face, four corners, x 1384.99 to 1385.66, z 1689.99 to 1710.00, y 86.73, carrying the hidden
top's surface fields (STONE): MP12's hull is 7970 faces as read and 7971 with it. The wall stays a wall, the added
face lies inside the hidden top's own footprint, no other face on MP12 changes and no other map gains one. The
selection is the departure's, not values of the game's: the collider's name, a box round the wall and one round the
top, a wall as a ground-class face whose own normal's y is over 0 and under 0.1, a top as one whose normal's y is
over 0.99, and a margin of 0.01 u round the wall's footprint.

Where it is applied: `mapCollision` (`scene/src/clutterCollision.ts`: the page's `loadMap` and the room's
`simMapFromBytes`, so the page, the room, the replay viewer, the Xbox Lite page and the bots' graph builder hold one
hull: the review's read of every hull builder, by source, and its probe of the room's) and the room's Forge reading
of an archive's own hull (`match/src/forgeSimMap.ts` `archiveParts`), beside CROSSROADS-ARCH-UNDERSIDE (research 171
s11). `divergences: false` builds the hull as read, the original's.

## 4. What the port now does, and what it costs

| At the wedge | As read (the original's hull) | With the departure | Held by |
|---|---|---|---|
| the floor pick at a column of the wedge | 13 u or more under the terrace (the wall, or a floor above it) | the terrace, 86.73 | `scene/test/ruinsTerraceWedge.test.ts` (the disc's decoded faces), another test |
| a body left still in it, standing or crouched | falls at some facings (s5) | stays, never airborne (a prone one too: the departure's side alone is held) | the disc test |
| a body crouched and at rest | falls | stays | the disc test |
| a prone crawl across it at a slow stick | falls | crosses, never airborne | the disc test |
| a walk along it | falls | reaches the far end | the disc test |
| a standing walk across it | does not fall and gets across | crosses with NO dip and no airborne tick | the disc test |
| a walk beside it, off the wedge | -- | unchanged | the disc test |

On the hull as read the disc test holds only that the standing walk across does not fall and gets across. How long
it is airborne there is an instrument's count, held by no test: this seat's runs saw up to 11 airborne ticks at a
slow stick, the review's probe up to 23 airborne ticks and a dip of 2.615 u over standing and crouched crossings
that did not fall.

**The cost against the original**: the walker's dip and snap back across the wedge (s2's 23 walks: up to 4 frames in
it, up to 1.33 u) is gone with the fall, and nothing can drop to the water through it. The owner's ruling takes both.

What else meets the face, by kind of evidence. The censuses that count it (dev-disc tests): the blast census's hull
count + 1, a STONE face and not see-through (`central/test/blastSeeThroughCensus.devdisc.test.ts`); the down-face
census's ground count + 1, a face wound up, no AI cell's or spawn slot's pick moved
(`viewer/test/downFaceCensus.devdisc.test.ts`); the library join's hull pin + 1
(`viewer/test/libraryModelJoin.test.ts`). The fresh review's own probes on the disc (instrument runs, not tests;
its record is private, agent-mail `pilot/reads/review-mp12-floor-gap-ce3dcdebb7.md`): over 2,375,961 columns of the
map at 1 u the picks differ at 17, all inside the wedge; 576 rounds fired into the strip stop at the same point on
both hulls. By source only, not probed: the camera, a jump's headroom, sight and a grenade from BELOW are shielded
by the down-facing ceiling face at y 73.49 under the slab, so they are taken as unchanged. Not checked: ladders, and
the added face against the drawn mesh.

## 5. Where the port, as read, parts from the original at this wedge (not this change; the mover's lane)

Instrument runs of the real `Walker` on the disc's hull as read (`divergences: false`), and the review's probes:

- **The still body: a difference.** A standing or crouched body left still in the wedge falls at facings 0 to 135
  and is MOVED OUT of it, about 3.8 u west in one tick, at facings 180 to 315; a prone one is moved out 4.5 to 5.2 u
  at every facing. The original's body, at heading 270, fell. The move is the steep-floor contact push
  (`viewer/src/mover.ts` `slideOrMove`, `STEEP_FLOOR_CONTACT_READING` and `STEEP_FLOOR_CONTACT_PRONE_READING`): the
  tick's pick is the wall, steeper than the walker's slope.
- **The prone crawl: the same, where the capture reaches.** At the capture's speed (0.025 u a frame; the disc test's
  stick 0.067 matches it) the port as read falls, as the original did 4 of 4 (this seat's runs: sticks 0.04 to 0.15
  fall 9 of 9 each; the review's probe: its 14 crawls at 0.067 fell). At sticks 0.3 and over the port crosses; the
  capture has no crawl that fast, so that is NOT scored.
- **The crouched walk: NOT scored.** The port's crouched walk across it falls 14 of 28 at stick 0.067 (the review's
  probe) and crosses at sticks 0.5 and 1; the original's three crouched walks were at 0.466 u a frame and crossed.
  The speeds do not match, so the 14 are no difference on this record.

With the departure none of these arises at this wedge; the still body's push stays live on any other steep
ground-class pick, and its LATER row is the merge seat's to file.

## 6. Left as the original has it: the east mirror strip

The same collider has a mirror on the terrace's east side: a strip x 1419.60 to 1420.22, z 1690 to 1709.5, where
another wall-like ground-class face precedes a top. It is NOT patched. In the port a still body written straight
into it falls at some facings (this seat's instrument: standing, yaw 90) and is pushed out at yaw 270 (the review's
probe, at (1419.9, 1700): standing and crouched to x 1416.13, prone to 1414.73); a prone body written in at
(1419.9, 1712) and crawled south falls (the review's). No approach on foot that was tried reaches it (the review's
probes: a parapet rising to y 97 from x 1422.5 stops a standing or crouched body at x 1419.07 or less and a prone
one at 1417.17 or less, and a walk off the parapet lands at x 1409.5 to 1417.4). Not tried: dives, knock-backs,
being pushed, a slow step off the parapet, climbing onto it; so "not reachable" holds for what was tried and is not
proven. What the original does there is not captured.

## 7. Beyond this wedge

The owner's word is for this hole alone. A count by geometry of like strips -- a wall-like ground-class face before a
top in one collider's order, with a way in -- gives 1,128 on the 34 maps (this seat's instrument, held by no test and
checked by no reviewer): it is NOT a count of holes, none was walked, and nothing is built on it.

## 8. Owed

The whole suites and the workspace typecheck on a box at the cured head; the two readers; the owner's word at the
landing and MISSION's ruling with it; H543's row closed by the merge seat with the landing, pointing here; a scored
capture of s2's legs.
