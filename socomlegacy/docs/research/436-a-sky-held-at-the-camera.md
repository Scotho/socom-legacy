# 436 -- A sky a scene program holds at the camera (LATER 951)

- Date: 2026-11-15. Branch `agent/wm-effects-sky` (worktree `wt-wm-effects-sky`), base `origin/agent/next`
  fe5e110f94; the weekend mega sprint's effects lane, at the main controller's word (15:30Z), from LATER 951.
- Track: simulation (what the game draws). Status: **reading, pending review** -- section 1 is transcribed from the r0001
  decompilation (`socom2_game.elf.decomp.c`, cited `FUN_<addr>` and `D:L<line>`, never pasted) by the author; a fresh
  reviewer who re-reads it at the source is owed (section 7). **Nothing here is measured on the original running**; one look
  at its frames by eye, MP51 at two places (section 5).
- Evidence kinds, kept apart: **(D)** source inspection of the decompilation; **(M)** the disc's data through the
  repository's readers (`test/skyFollow.devdisc.test.ts`, which reads `SOCOM_DISC` and skips without it); **(U)** unit
  tests of the port (`test/skyFollow.test.ts`); **(O)** the original running -- by eye alone, MP51 (section 5); **(B)** a rendered browser run --
  owed (section 5).
- New names: `CAMERA_NODE_READING`, `SCENE_TRANSLATE_TICK_ORDER_READING`, `SCENE_TRANSLATE_OFFSET_FRAME_READING` (LATER 1183; was `_PLACEHOLDER`)
  (section 6). Narrowed: `SCENE_NODE_TRANSFORM_PLACEHOLDER` (research 237 s6) -- `OBJECT_TRANSLATE_STATE` at the camera
  leaves it; its other cases stay. Unchanged: `SCENE_SOUND_CAMERA_NODE_PLACEHOLDER` (a sound at such a node still plays
  unplaced; LATER 894 is its owed build).

## 0. The answer

1. **The original stands each of these skies at the camera every tick** (D; section 1): a looped autostart's
   `OBJECT_TRANSLATE_STATE` (command 18) whose reference node is `camera` sets the sky node's translation to the camera's
   world place (plus the command's vector, where it has one), an axis kept where flag 0x10 says so.
2. **The port ran nothing** (`worldState.ts`: `case 'translate': ... return`): every such sky stood where the map placed
   it, so walking toward its edge, or far from the map's middle, showed a dome off-centre, its rim or its seam.
3. **Which maps** (M; section 3): 26 commands on 13 multiplayer maps (MP6, MP8, MP9, MP12, MP51, MP52, MP53, MP71, MP72,
   MP73, MP81, MP82, MP83) and 8 campaign maps (M51, M52, M53, M62, M63, M71, M72, M81) -- the row's list, confirmed.
   Not only domes: MP52's dust and M52's rain follow the camera the same way, and MP73's flashes, MP53's sun, M71's
   moon reflection and MP8's stars.
4. **The fix, for every map** (U): the page tells the world the camera's place each frame; the world runs the command
   when its reference is the camera; the drawing moves the node's placements by the change from their rest -- a prop by
   `WorldView.moveNode` as a door's leaf is moved, a world chunk drawn apart for it (`LoadedMesh.movePath`) and moved
   the same way. No map is named in the code.

## 1. The tick, read (D)

`FUN_00263890` (D:L111263-111350) is command 18's tick:

- D:L111288-111289: the target (+6) and the reference (+7) from the run's node slots (`FUN_0026f4e0(.., 0)`: with its
  third argument 0 it only reads the slot, D:L118145ff; the lookup happened at the run's start).
- With a target (D:L111290): a vector `v` = 0. Flag 4 (D:L111302-111307): `v` = the target's own translation (+0x30,
  +0x34, +0x38) + the record's vector (+8), by `FUN_00309240` (D:L207508-207515, a three-float add). Otherwise flag 1
  (D:L111297-111300): `v` = 0 + the vector. Flag 2 (D:L111309-111328): `v` += the place of the context's type-5 entry
  (`FUN_00272720(ctx, 5)`) when there is one; with none, nothing is added and the tick goes on.
- D:L111329-111332: with a reference, `FUN_00310980(ref, &v)` (D:L212139-212147): for the node and each parent (+0x64)
  up to a node of type 6, `FUN_00308640(node, v, 1)` (D:L206996-207030), a full 4x4 point transform by the node's own
  matrix. So `v` becomes the point `v` in the reference's frame, carried to the world. With no reference and nothing
  set, nothing is written.
- D:L111333-111345: the new translation is `v` on each axis, except where flag 8 (X), 0x10 (Y) or 0x20 (Z) keeps the
  target's own; `FUN_003157d0` (called at D:L111346; D:L215063-215074) writes +0x30..+0x38, calls the node's update and marks it changed
  (+0xa1 bit 1).
- It returns 1 on every path: the command ends in the tick it runs. The programs loop it (an endless `LOOP`), which the
  port's runner runs once a tick (`effectRunner.ts`, `case 'loop'`).

**The camera** (`CAMERA_NODE_READING`): the world makes its camera object (`FUN_0031fd20` D:L221095-221122: a 0x570-byte
object kept at the world's +0x128 and in `DAT_004b4810`) and names it `camera` (`FUN_00314ee0` D:L214567ff writes the
name at +0x90; the string at 0x3f6e70). At the level's start the camera is placed (`FUN_001f4860`, D:L54811-54817).
The scene's name lookup, `FUN_00269230` (D:L114366-114405), compares the world's own name, then calls the world's
find-by-name (vtable +0x24), then walks the other roots at +0x6ba0. Read elsewhere: the camera's +0x30 is the eye's place
(D:L307417-307419). Not read: that the world's find-by-name reaches the object at +0x128.

**The vector's frame** (`SCENE_TRANSLATE_OFFSET_FRAME_READING`, LATER 1183): through `FUN_00308640` the vector turns with the
camera node's 3x3. **Read since (LATER 1172, 2026-11-18, section 8; reading, pending review):** that 3x3 is the view's
whole turn, yaw and pitch -- the game builds its view matrix from it every frame -- with the node's local -Z ahead and
+Y up, as a three.js camera's world matrix. So the original's frame is `'cameraTurn'`; the port still adds the vector
unturned (`'cameraPositionOnly'`) until LATER 1183 changes what MP81's and M72's sky planes do (a player-visible
change of its own, not LATER 1172's).

## 2. The port before (U)

`WorldState`'s host (`worldState.ts`) returned at `case 'translate'` (SCENE_NODE_TRANSFORM_PLACEHOLDER, research 237 s6).
`cameraFollowers` already found these nodes from the data, for the sound rule only. The effect runner (`effects.ts`)
runs command 18 on an effect's own nodes (the muzzle, a hit), not on map nodes, and is not changed here.

## 3. The disc (M)

Every `RUN/M*.ZDB` and `RUN/MP*.ZDB`'s `MZANIM.ZAR`, every program decoded (`@s2u/scene` `decodeEffectProgram`, command
18 at +4 flags, +6 node, +7 reference, +8 vector -- the tick's offsets above). Held by `test/skyFollow.devdisc.test.ts`:

| Map | Program | Node | Flags | Vector | Drawn as |
| --- | --- | --- | --- | --- | --- |
| MP6, MP71, MP83 | `translate_sky` | `mp6_skydome` / `skydome` | 0 | -- | world chunks; MP71's sun under its dome a facade prop (`worldmodel/skydome/flare`) |
| MP8 | `translate_sky` | `skydome`, `stars` | 0x10 | -- | world chunks |
| MP9, MP12 | `translate_sky` | `sky` | 0x10 | -- | world chunks |
| MP51 | `translate_sky` | `mp51_skydome` | 0 | -- | world chunks |
| MP52 | `translate_dustfollow` | `mp52_dustfollow` | 0 | -- | prop |
| MP53 | `translate_sky` | `sky`, `thesun` | 0x10 | -- | `sky`: a prop since LIBRARY-MODEL-JOIN (`SP53 : sky`, its `mist1`, `mist2`; s4); `thesun`: a facade prop (`worldmodel/thesun/flare`, `sunglow.tif`) |
| MP72 | `translate_sky` | `mp72_sky`, `dust` | 0x10 | -- | `mp72_sky`: a prop since LIBRARY-MODEL-JOIN (`ZM72 : mp72_sky`; s4); `dust`: no node (nothing to draw) |
| MP73 | `translate_sky` | `skydome`, `flashes` | 0x10 | -- | world chunks |
| MP81 | `translate_sky` | `skyplane` | 1 | (0, -220, 0) | prop (`sky_follow`) |
| MP82 | `move_sky` | `sky` | 0 | -- | world chunks |
| M51, M53 | `translate_sky` | `sky` | 0 | -- | prop |
| M52 | `translate_rainfollow` | `m52_rain_follow` | 0 | -- | prop |
| M62 | `translate_sky` | `horizon` | 0x10 | -- | prop (`sky`) |
| M63 | `translate_sky` | `skydome` | 0 | -- | world chunk |
| M71 | `translate_sky` | `skydome`, `moonreflect` | 0x10 | -- | world chunks |
| M72 | `translate_sky` | `sky_m72` | 1 | (0, 550, 0) | prop |
| M81 | `translate_sky` | `skydome` | 0x10 | -- | world chunk |

Every one is in a looped autostart (program flags 0x21). None sets flag 2 or flag 4; only MP81 and M72 carry a vector.
"Drawn as" is the port's placement of the node's visuals (`placeInstances`: under `worldmodel`, a world chunk; another
model, a prop). Other command-18 uses on map nodes, NOT taken up here (section 6): M61's `reset_blinds` and
`down_blinds` (no reference, flag 1, the blinds' `blind_cinema` props), M52's `m52obj5..8` (references
`savestate01..03`), M61's own `translate_sky` (reference `player`, flags 0) and the campaign's orbit and crane cameras
(their nodes not placed).

## 4. The build (U)

- `MapMeta.motion.translated` (`mapMeta.ts`): every placement of a node a program's command 18 holds at the camera,
  framed (`motion.frames`, its own and world matrices).
- `LoadedMesh.movePath` (`loadMap.ts`): a world chunk under such a node, the deepest such path; the merge keeps those
  chunks apart by it (as `switchPath` and `scrollPath` do) and the level pieces leave them in the disc's draw.
- `WorldView` (`world.ts`): those chunks join `moveNode`'s list, their base the identity (their vertices are already in
  world space), so `moveNode(path, delta)` carries them as it carries a prop. A facade placement under such a node -- a
  world-model node with facade bits goes to the facade props (`loadMap.ts` `place`): MP53's and MP71's suns -- joins it
  too, as a crane's facade does (the fresh review's F1: without it MP71's dome slid away from its own sun, and MP53's sun
  stood still). Every other prop placement was already in the list.
- `WorldState` (`worldState.ts`): `setCamera(eye)` each frame; `translateTick` runs the tick when the reference is the
  camera -- flag 4's sum or flag 1's vector (or none), plus the camera's place, the kept axes -- keeps the translation
  (`nodeTranslation`) and hands the drawing the change from rest through the node's frame (`WorldHooks.translate`).
- The pages (`main.ts`, `matchMount.ts`, `matchWorld.ts`): the camera's place set before the world's step; the hook
  wired to `moveNode`.

Not changed: a placed node's other transforms (rotate, from-to flights), any other reference, the effect runner's own
command 18, the sound rule, any value of the disc's.

**Settled 2026-11-28 (LIBRARY-MODEL-JOIN, LATER 1238; reading, pending review): MP72's and MP53's sky.** Was left open:
no placement the port drew lay under `mp72_sky` (MP72) or `sky` (MP53). The cause (M, the loader over the disc): both are
instance nodes whose model is in no map graph but an embedded asset library -- `ZM72_GEO.ZED : mp72_sky` (one visual,
its chunk `N000_I000_V00` in `ZM72_MDL.ZED`; the node at (1000, 0, 1500)) and `SP53_GEO.ZED : sky` (three meshes, `mist1`
and `mist2` among them; at (2816, 0, 3072)); the hull joined the libraries (LATER 1003, `hullModels`), the draw only a
turret's parts, so neither had a drawn placement. The original resolves an instance's model through its registered
libraries (`FUN_00310da0` D:L212317-212372 -> `FUN_0031fd10` D:L221084-221088 -> `FUN_00320f10(0x45c3c0, name)`
D:L221752-221773: the last hit cached at +0xc and reused while its name at +0x90 matches, else the list walked in order,
each library asked by `FUN_00312120` D:L213014-213036, a case-insensitive compare `FUN_00198b80`, the first hit kept) and
copies the model whole (`FUN_00317d90`): drawn and collided alike. The libraries are registered at the map's load
(`FUN_00318da0` D:L217209-217215 calls `FUN_00320d70` per entry of the world root's key at 0x3f6cd0 -> `FUN_00320ea0`
D:L221731-221747, inserting into the list at 0x45c3c0); *note only*: the key's string at 0x3f6cd0 is unread, `assetlibs`
inferred from the port's own reader of that list (`assetLibStems`), and nothing in the build depends on the name. The
order is `LIBRARY_REGISTRY_READING` (research 215, s9; reading, pending review): no archive names a model twice, so it
decides nothing on the disc. It now decides the DRAW too, not the hull only: the draw's library parts come from the same
joined set. Its comment (`scene/src/turrets.ts` :314-322) and research 215 s9's row still say the hull only; both lie
outside this task's claim and are left for their owner (the fresh review's J4). D4 not read for the registry (its r0004
twins `0x0033e520` / `0x0033d320` unopened; the atlas says unchanged); the copy and a damage node's resolution are read
at D4 by LATER 1805's fresh review (below, the five targets).

The fix (`loadMap.ts` `place`): the libraries are joined once (`joinedModels` -> `hullModels`) and the one set feeds the
hull and the draw (`libraryParts`: every placement whose model is a library's, its chunks under the key its library's
buffer holds -- the instance-context key when the buffer has it, as `ZM72`, `SP53`, `BM52` and `PAVE` do, else the
fallback naming, as `TURR`'s turrets). The opening switches (`alternate`) are resolved over the same JOINED set (the
fresh review's J1, folded 2026-11-28; reading, pending review): `place` reads zAnim's initial state a second time over
the joined graph (`readMapMeta(..., joined).initial`) for the draw's `alternate`, as the original's references resolve
over the world the libraries' models are copied into -- read off the own graph, a reference to a node inside a library
model reached no placement, so a part off at the start (bit 31) was drawn. Now off at the start: M83's wreck's
`fuse_back`, `fuse_front`, `bad_parts` (`no_broken_bell430`); M71's seven lamps' `bulboff` (`break_lite01`..`07`; the
`bulb` on); M71's and M72's tanks' `destroyed` and `parts` (the `healthy` on); the pavehawk's `mainrotorstill` and `tailrotorstill`
on MP52, MP53 and MP82 (latent there: `chopper1` is off as a whole). The own graph's paths open exactly as before on all
34 maps (the joined reading restricted to them equals the own one, initial and autostart alike: the join adds only the
library parts' entries: nine maps gain entries, six of them off entries -- M71 9, M72 4, M83 3, MP52, MP53 and MP82 2
each -- and M62, M63 and M82 entries that are on only). `turretScopeHidden` is unchanged.

**The run-time switch (LATER 1805, 2026-11-30; reading, pending review).** A program that names a node inside a library
model switches it at run time in the original: the model is copied whole into the world (`FUN_00320f10`
D:L221752-221773 via `FUN_0031fd10` D:L221084-221088; `FUN_00317d90` D:L216395-216438), a reference's bit 31 sets that
node's own active flag and bit 28 saves it (`FUN_0026b5e0` D:L115740-115750; r0004 `FUN_0026c1b0` D4:L122258, the flags at
D4:L122273-122279, re-read by the fresh review), and the round's reset restores what was saved (`FUN_002ac0e0` D:L151976-151991 ->
`FUN_0026b430` D:L115690-115721; `WORLD_RESET_SAVED_READING`). The build: `readMapMeta(..., anims, joined)`
(`mapMeta.ts`) takes the joined graph and APPENDS every node of its walk whose path the own walk does not hold, in the
joined walk's order, as instances from `MapMeta.libraryFrom` (the own walk's length) on -- PF.R15 as the owner ruled
(2026-11-29T23:45:06Z, "Append + bump to 20"): every own id is unchanged, and protocol 20 carries the append
(`net/protocol.ts`; a Forge piece's id moves up by the map's library count). The page reads its meta once so
(`loadMap.ts` `place`: the opening is `meta.initial`, the second joined read gone; `libraryOff` is the off entries with
an id past `libraryFrom`, the same set as before); the room's `simMapFromBytes` (`simMap.ts`) gives the SAME joined set
to its hull and its meta. So the world's state (`./worldState`: path-keyed, no code changed) reaches the library parts:
a shot M71 lamp turns its library `bulb` off and its `bulboff` on, on the wire under ids past `libraryFrom`; the reset
restores a saved library flag; and both hulls switch the collision owners under the opening-off library paths (M71 1
owner, M72 2, M83 3 -- the gap below, closed). Destructibles keep their ids (`destructiblesOf` order, PF.R15: any placed
on a library part would be renumbered after the own ones, `ownFirst`; none is, on the disc). Measured over all 34 maps
off the disc with two throwaway scripts outside the tree (2026-11-30): the appended read's `initial`, `autostart` and
every destructible's `nodes` and `targetPath` equal a read over the whole joined graph; its own entries equal the own
read's; no library node's name meets an own node's under one scope (so no `LIBRARY_REF_SCOPE_READING`); no destructible
lies on a library instance. Since the fresh review's F1 (2026-11-30) a test holds it on every map: `librarySwitchRuntime.test.ts`'s
"every map" case reads all 34 off the disc in one pass each (about 1.5 s) -- the own part equals the own read (instances,
`initial` and `autostart` own entries, destructibles' ids, keys, roots and targets bar the five below, and every reference
the own read resolved; one it left unresolved may now reach a library part, M63's and M82's cameras' `gun` and
`lighton`), and `initial`, `autostart` and the destructibles (key, root, target, nodes) equal a read over the joined graph.
Its census pins `EnvWire`'s ids (`net/protocol.ts`): the largest id MP83's 1696 (1672 own + 25 library), then M63's 1639,
M83's 1612, M82's 1542; M71 holds the most library parts, 237. Held too by the MP72 and MP11 fixtures' cases, M71's, M72's
and M83's, and `libraryModelJoin.test.ts` (unchanged).

*Own first is the port's order, not the original's* (the fresh review's F4; reading, pending review): where a referenced
name sits on both an own and a library node, `placeRefs` (`sceneHealth.ts`) takes the own instances (ids below
`libraryFrom`) before the library's. It decides nothing on the disc: 28 referenced names sit on both an own and a library
node (M72 14, M83 9, M62 `ah6`, M71 `flare`, MP53 `sky`, MP72 `mp72_sky`, MP73 `invdi`; for 22 the library node comes
first in the joined walk), and 0 of 6,631 placements resolve differently from a read over the joined walk (the review's
probe: every program, with no scope and at every root placement). The original searches the live graph, and its FindChild
looks at a node's immediate children before descending (r0004 `zdb::CNode::FindChild` `FUN_003332a0` D4:L236314-236349)
-- not the pre-order walk the port's `beneath` makes (which predates LATER 1805). A Forge or creator layout, or a later
patch, that places a second node of a referenced name may resolve to another node than the original's.

*A campaign-map gameplay change* (the controller's decision (a), 2026-11-30; reading, pending review): five
destructibles' damage node now resolves inside its library model, as the original's does over the world the model is
copied into; read over the own graph it found no such node and fell back to the placed root. So which polygons count as
the prop's (`SceneHealth`: those at or under the target), and when (`SceneHealth.at`: the target active), changes on
these five: M62 `destroy_badhelo` (`worldmodel/badhelo` -> `.../ah6=ah6/turret/gun/di_target`), M71 and M72 `tank_exp1`
(`worldmodel/tank1` -> `.../t72_tankyellow=t72_tankyellow/healthy`), M82 `destroy_ka50` (`worldmodel/chopper1` ->
`.../ka50ig=ka50ig/rot/di_target`), M83 `broken_bell430` (`worldmodel/broken_bell430` ->
`.../bell430_destroyed=bell430_destroyed/good_parts/hitme_node`). The target moves more than `at()`'s active test (the
second reader, 2026-11-30): everything `SceneHealth` keys on `targetPath` moves with it -- the prop's polygons and so
their bounds (`SceneHealth.polys`), the damage falloff measured off them, a C4 charge's proximity, a blast's eligibility
(`blastAt`: the target active) and the blast-skip selection (`blastSkipPath`, `blastLine`'s skipped owners).
`librarySwitchRuntime.test.ts` pins the five targets' paths and, since the fresh review's F3, their hull polygons (the
owners at or under the target, `SceneHealth`'s constructor), root -> target: M62 22 -> 22, M82 22 -> 22, M71 83 -> 56,
M72 91 -> 56, M83 162 -> 23; the falloff, C4 and blast outcomes are not pinned. On M83 a round on any of the wreck's
other 139 polygons no longer damages `broken_bell430`; only `hitme_node`'s 23 do -- the original's behaviour at reading
(the resolution below), not measured; a capture or a playtest of M83's wreck would lift it. The resolution, read at D4 by
the fresh review (2026-11-30; reading, pending review): CZAnim::OnWeaponHitInit (r0004 `FUN_00274ff0`
D4:L127786-127794; r0001 `FUN_002740e0` D:L121149-121158) takes the damage node from the animation's node table (GetNode,
resolve flag 0) and falls back to the root only when that entry is null; CZAnim::GetNode (`FUN_002703f0`
D4:L124806-124848) searches by name beneath the root node through its find (FindChild, `FUN_003332a0`), then the world;
CreateInstance (`FUN_00335330` D4:L237466-237509) copies the library model into the live node's children (CNode::Copy,
`FUN_003343b0`), so the search reaches the copy; each of the five names occurs once beneath its root. Unread: the virtual
`_Copy`'s body (r0004 0x00333dc0) and the load order that puts the copy under the placement before the table resolves. Their ids,
keys and roots hold; their programs' node
references now reach the library parts (M71's lamps, M63's and M82's cameras' `gun` and `lighton`, the tanks' parts).
M62's `ah6` is held out of the DRAW (`LIBRARY_JOIN_HELD_OUT_PLACEHOLDER`) but has world ids: a `badhelo_*` switch reaches
no drawn mesh there, correct for the held-out state. The sound places (`MapMeta.worlds`) gain the library parts'
entries (adds only).

*The motion lists, LATER 1903 (2026-11-30; reading, pending review):* held out of LATER 1805, the motion lists
(`MapMeta.motion`) now take the library parts too: `readMapMeta` fills `scrolled`, `translated` and `frames` over the
joined walk, the own entries first and exactly as the own walk gave them (paths, order, frames), then the library parts'
past `libraryFrom`. The source (r0004): a motion command takes its nodes from `CZAnim::GetNode` (`FUN_002703f0`) --
`SCROLL_MOTION`'s begin `FUN_00261b20` (+6 scrolled, +7 mover; D4:L116121-116123) and `OBJECT_TRANSLATE_STATE`'s tick
`FUN_00264400` (D4:L117724-117725) -- each reference resolved at the program's start (`CZAnim::GetNodes`, `FUN_00270120`
D4:L124718-124729); `FUN_002703f0` finds the name beneath the root's node through its deep find (D4:L124815), else over
the world (D4:L124833, `CZAnimMain::GetDatabaseNode` `FUN_00269e00` D4:L120897-120942, the world model's own deep find
D4:L120914). `zdb::CNode::CreateInstance` (`FUN_00335330` D4:L237466-237509) copies the library model and names the copy;
its attach under the placement is not re-read here, so that the name finds the copy stays a reading. The command-26 and from-to targets were not re-read at D4 for this
(their nodes framed as before, by name). Added on the disc (all maps): M71 `tank1`'s and M72 `tank1`'s and `tank2`'s
`t72_tankyellow=t72_tankyellow/healthy/left_tread` and `right_tread`, scrolled and framed; MP53's `worldmodel/sky=sky` and
MP72's `worldmodel/mp72_sky=mp72_sky`, translated and framed; the pavehawk's `rot` (MP10, MP11, MP52, MP53, MP82),
framed; M62's `worldmodel/badhelo/ah6=ah6` (the `badhelo_path1` / `badhelo_path2` siScripts name `ah6`), framed after the
own `worldmodel/badhelo/ah6`, as the row's probe listed (the first write here said none; the fix round's dev-disc probe
and the review's both read it). It changes no draw: a program's reference resolves own first (the own `ah6`), and the
library model is held out of the draw (`LIBRARY_JOIN_HELD_OUT_PLACEHOLDER`). The draw: a scrolled library part is a PROP (not a world chunk), so `./world`'s prop
loop now gives a placement under a scrolled path its path's material (`materialFor`'s `scrollPath`), a mesh per
placement, and `setNodeUvOffset` reaches it as it reaches a scrolled world chunk. The scroll's begin (r0004 `FUN_00261b20`,
D4:L116130) registers the node's visuals and then its children's through `FUN_00330a60` (D4:L234834-234850), which
returns at the first visual of type 1, a `CMesh` (D4:L234837), before the later visuals and the children (the earlier cite,
`FUN_003134c0`, was the r0001 twin; in r0004 that address is a container teardown). Read off the disc (`T72Y_GEO.ZED`, the
same in M71 and M72, through `@s2u/archive`'s Zar): each tank's `healthy/left_tread` and `right_tread` holds two visuals,
neither with a `vtype` key, and no children; the visual factory (`FUN_003e62e0`, reading `vtype` with -1 as its default,
D4:L341798 presets -1, :341799 reads the key) builds a plain `CVisual` for -1, whose type byte is 0xff (`FUN_003e64e0` D4:L341965; a `CMesh` sets 1,
`FUN_003db8b0` D4:L335700), so both visuals of each tread are registered: the four parts the port draws per tread (eight per tank). One step is unread (the 1903 re-review's G4): the built visual's own read method (vtable +0x18, called at the end of `FUN_003e62e0`), so that the type byte stays 0xff after the read rests on the constructor alone -- reading, pending review. The draws move on M72 only: its two tanks' tread
groups (4 parts each, two placements) were one instanced draw per part (8) and are a mesh per placement (16), +8
(`lodDrawsDisc.test.ts`'s `SCROLL_SPLIT`); M71's one tank drew a mesh per part already; `effectLightPrograms.test.ts`
unchanged. The skies' library roots change no draw: a program's `sky` / `mp72_sky` reference resolves own first (the
own instance node, an ancestor of the library root, `placeRefs`), and `moveNode` on it already carried the library
prop beneath. No own path's list, frame or draw moved (`libraryMotionLists.test.ts`: the own lists pinned on MP53,
MP52, MP1, MP72, M71, M72; each own scrolled path on M71 and MP71 reaching its one world chunk as before; the library
scrolled paths counted, M71 2, M72 4, MP71 0, and M72's two tanks' tread draws holding no shared offset). Wired; the
offset stays zero until the travel is measured in the mover's moving frame: `tank_wheels` names the tread as its own
mover (flags 0), and the port's travel is the mover's own translation in a static frame (viewer `worldState.ts`
`scroll` case, `frame.place(this.translations.get(mover) ?? frame.rest)`), which `tank1`'s motion never changes -- so M72
pays +8 draws for an offset of (0, 0) today (`SCROLL_MOTION_PLACEHOLDER`'s item 3). Not rendered, not captured. The opening holds across an ancestor's switch (the re-review's L1, folded 2026-11-29; reading,
pending review): the original's bit 31 sets the library node's OWN active flag (`FUN_0026b5e0` D:L115740-115750), so
an own ancestor switched on (MP52's, MP53's and MP82's `chopper1`) or put back on by the round's reset (M83's
`broken_bell430`, M71's `tank1`) leaves it hidden; the view's `setNodeActive` had drawn every placement under the path,
and the world state's `sync` re-hides own paths only. The loaded map carries the six maps' joined-only bit-31 paths
(`LoadedMap.libraryOff`) and the view holds a placement under one off while its own flag is (`./world`) -- the flag
as last drawn, set by a switch of the part or of an ancestor, the world state then hiding each node still off under it
(LATER 1805's second reader, F1: a part switched on beneath an off ancestor had stayed hidden once the ancestor came
back; `libraryModelJoin.test.ts`'s F1 case, M71's `break_lite01` / `bulboff`); that fold
changed no instance id and no wire (LATER 1805 since appends the ids, above). The hull gap that fold left -- the page's
AND the room's hull kept the collision owners under an opening-off library path active (M71 1 owner / 27 polygons, M72
2 / 54, M83 3 / 82; the hull's join, LATER 1003) -- is closed by LATER 1805 (above): both hulls switch them. Held by
`test/libraryModelJoin.test.ts` (the MP72 fixture; every map off the disc): the hull and the merged world unchanged on all
34 maps, the prop groups as before plus the join's -- MP72's sky, MP53's sky and mist, MP52's seven cars, the pavehawk on
MP10, MP11, MP52, MP53 and MP82 (off at the start on MP52, MP53, MP82 by zAnim; on at MP10's and MP11's node, both at
y = 239: on at the start in the original too -- no bit 31 on `chopper1` -- with an autostart hover loop, `mp10copter` /
`chop_hover` / `mp11copter`, flags 0x21, `chop_hover.anm` on the node `rot`, 40 frames at 1/30 s, so standing at its node
is the original's state in kind; the hover waits for command 26's `rot` (research 237 s6); the rotor nodes are read in
research 237 s8 (2026-11-29): the original draws the still and the spinning rotors together on MP10 and MP11 too, all
turning by command 21, MP10's four at opacity 0.5 by command 25; the port draws them together, static, at 1:
`mainrotorstill` beside `mainrotor`), and ten campaign maps' library props (M51, M53, M61, M62, M63, M71 -- 71 groups --, M72's second tank, M82,
M83). A drawn sky prop now under a held node is carried by `moveNode` as every prop is (section 4); not seen rendered.
MP51's `sky` (`RM51 : mp51_sky`) has no visuals: nothing to draw (the map draws its own dome). MP72's `dust` resolves to no
node under `worldmodel` and MP52's `mp52_terrainx1` is in no library: both unresolved, as before.

The join's draw cost per map (2026-11-29; reading, pending review; the draws figure is `revealWorld + revealProps`, measured
off the disc against the same loader without the join, `96decfbf8f`'s `loadMap`, on all 14 maps that join a model): the
draws without the join equal research 439's pinned `BUILT` on every one, the hull and the merged world are unchanged, no
placement is lost, and none is drawn twice -- no added placement shares a model, path and position with an old one, and no
two added placements share a model, path and position (two may share a model and a position on sibling nodes --
M71's `light_round` `bulb` / `bulboff`, MP53's `sky` `mist1` / `mist2` -- distinct parts, not one drawn twice). Per map: M51 +40 (car_benz_black x12), M53 +87 (ivy x3, ivy2 x2,
m53_benz_red x3, m53_benz_blue x3), M61 +237 (truck_blue_old x18 105, car_komet_broke1 x3 132), M63 +45
(truck_foodservice x2 41, security_camera x6 4), M71 +318 (27 models: wall_lamp_lite x34 113, car_smashed_rusted x3 72,
car_burntout x2 42, fishnet_hang02 x8 20, light_round x21 4, signs, crates, kitchen pieces), M72 +9 (tank2 joins tank1's
groups), M82 +66 (ka50ig x8 62, security_camera x9 4), M83 +31 (bell430_destroyed x9), MP10, MP11 and MP82 +40 each
(pavehawk x5), MP52 +222 (mp52_car_smashed01 x7 182, pavehawk x5 40), MP53 +63 (sky x3 23, pavehawk x5 40), MP72 +24
(mp72_sky; 16 of the effect lights' overlay passes: 1686 -> 1702). M62's AH-6 is held out, so M62 stays at its base. A
model's draws are the map's with that model held out of the join (re-derived 2026-11-29 for LATER 1238's fold J2, the
same loader with each model put in the hold-out list in turn): on M51 its one model gives the whole 40; on M53 the four give
ivy 6, ivy2 4, m53_benz_red 38, m53_benz_blue 38 -- 86 of the 87, because the one line-strip draw the join adds
(`mb_side_blk.tif`; `world.ts` draws one `LineSegments` per strip group, a group per texture and fog) is held by both
benz models, so holding out either leaves it. Was: "within one of the total on M51 and M53 (an instanced group shared
with an old placement)" -- the reason did not fit (the fresh check's J2), and M51 is exact. The two pins are `lodDrawsDisc.test.ts` and
`effectLightPrograms.test.ts`.

A sky drawn in the alpha pass is keyed by its centroid where it stands now (LATER 1919, 2026-11-30; reading, pending
review). Was: keyed by its rest centroid (`Drawn.centre`, set once at build), which `moveNode` moved the mesh past
without re-keying. Suspected from the owner's playtest of v0.4.34 (R221, "these windows cut through the fog on the north
side of the map"): MP52's 14 `mp52_effect_dusty` sheets (`worldmodel/mp52_dustfollow`, near and far rain rings) could
sort behind the north windows they stand in front of. NOT REPRODUCED: a rendered browser run of the port (the hub, RTX
4070 SUPER, webgl2; `D:/s2u-records/MP52-NORTH-WINDOWS`, 2026-11-30) at five north-facing fly poses shows the windows hazed
behind the rain both before and after this change, the frames within noise (mean abs RGB 0.5-1.5); his view stays open
as its own row. This change is the PARITY of the key, not a proven cure. (D) The original keys each alpha visual by the range from the
camera to its centroid through the matrix it is drawn with, the drawn node's current world matrix (`CPipe::CAlpha::Add`
r0001 `FUN_003371b0` D:L235314, the range `FUN_00290aa0` D:L235316, inserted by range `FUN_00336f60` D:L235322; the r0004
twin `FUN_00354750` D4:L256488, `FUN_00291e30` D4:L256490, `FUN_00354500` D4:L256496 -- the same shape). The build: every
draw `moveNode` / `spinLocalX` moves (`world.ts` `movableMesh`) carries its rest key through the move from rest
(`m x inverse(base)`), paid per move -- per frame for a node held at the camera, which is moved each frame the camera
moves; a draw never moved keeps its key exactly; an instanced draw of
several placements keeps its one key (`ALPHA_INSTANCED_KEY_ADAPTATION`, unchanged). (U, M) `test/alphaKeyMoved.test.ts`:
a synthetic prop sheet and world chunk, MP52's north sheet `near_rain_follow/g26` against the `mp52_window_under01.tif`
window at ~(2608, 106, 1356), and MP2's never-moved pass; every map's held alpha draws are lone meshes (0 of 222 instanced alpha draws on 34 maps
lies under a held path), and a rotated move re-keys too. IT REACHES every alpha draw a program holds at the camera, not
only MP52's -- held lone alpha draws on M51 6, M52 12, M63 5, M71 8, MP51 2, MP52 14, MP53 7, MP6 7, MP71 3, MP73 16,
MP8 16, MP82 6, MP83 3, MP9 17 -- the same keying as the original for each. (B) the same rendered run: MP2 0.00, MP72
0.18 and MP8's sky (stars, clouds) at four facings 0.00-0.05 before vs after -- no visible change. (O) No capture of the
original resolves this view: MAPS-SINGLE-MP52-r0004 (`D:/s2u-records/MAPS-SINGLE-MP52-r0004`, 2026-11-29) is shot from
spawn S1, ~1,300 u south of the windows, and does not resolve them.

## 5. Owed

- (B) a rendered run on Shadow PC 3's GPU: Desert Glory (MP6) from two places far apart, the dome centred over the
  camera at both, with screenshots; and one prop sky (M72 or MP81).
- (U) the viewer suite whole and the workspace typecheck, by box through the main controller.
- (O) "proven" would need a capture of the original's sky from two camera places (Shadow PC 1's rig).
- (O) by eye, 2026-12-22 (#1290), the first look at the original for MP51: a **reading**, compared by eye and with a ruler,
  not scored and not "proven". Two places on this one map, the capture mp51-two-spots (r0004, PCSX2, 2026-11-19): T1a, feet
  (742.52, 82.26, 337.26), and T2a, (817.27, 34.91, 680.20), both at yaw -91.8. The original has a dark band under the
  clouds and above the roofs. The port has it with the dome at the camera; before `071d7c8061` it had only a thin one. At T2a the bright line
  under the clouds stands about 11 px over the left roof's ridge (of 480) in the original and about 11 in the port now;
  before, about 25 under it. THE CAMERAS DIFFER: the port's was set level, the original's looks down behind the player, so the
  port's whole picture, houses and sky alike, lies about 73 px (of 480) lower; the sky is compared with the roofs of its own
  picture. Still owed: a scored one.
- (U) `turretSky.spec.ts`'s MP51 picture is the port's own, taken again with the dome at the camera (#1290); it holds the port
  still and is no evidence about the original. It frames sky alone, on purpose: a turret drawn wrong covers it. All on
  SwiftShader, Windows, the picture and the ten starts at `ec493b7a71`: ten starts on PC 3 and one on PC 4 0.000 % each; a turret drawn
  wrong on purpose (`db00a207e5`) 59.3 %; the dome at its old place (`2b5b20bddb`, else the same code) 10.9 to 13.5 %, seven of
  seven starts red (one on Shadow PC 3, six on PC 4).
  THE LIMIT of 3 % has little room above it all the same: the stored picture before this one (2026-10-07, the dome at its old place)
  differs from this one by 4.8 %, and ten starts of 2026-12-22 against it read 1.2 to 3.8 % (LATER 1885), seven of them under
  the limit: which code and which moment of the clouds' drift is compared moves the figure. A real card was not run.

## 6. Placeholders and readings

| Name | Value | What it stands for | What settles it |
| --- | --- | --- | --- |
| `CAMERA_NODE_READING` | `'theGameCamera'` | A program's node `camera` is the game's camera object (`FUN_0031fd20` names it; `FUN_00269230` searches the world by name); the page's camera place is taken for it. Reading, pending review. | A read of the world's find-by-name (its vtable +0x24) reaching +0x128. |
| `SCENE_TRANSLATE_TICK_ORDER_READING` | `'cameraOfThisFrame'` | The page sets the camera before the world's step each frame, so a sky stands at this frame's eye; the game's order of the scene tick against the camera's update is not read. Reading, pending review. | A read of the frame loop's order, or a capture of a sky's seam while the camera moves fast. |
| `SCENE_TRANSLATE_OFFSET_FRAME_READING` | `'cameraTurn'` | LATER 1183: MP81's (0, -220, 0) and M72's (0, 550, 0) are turned by the camera's 3x3 -- the view's whole turn (section 8: `FUN_00294070` builds the view from it; PC 1's capture logged it pitching with the view) -- and added at the eye; the page hands its camera's matrix (`WorldState.setCamera(eye, matrixWorld)`). Only the translation is written: the plane slides and rises, never tilts. PROVEN (a memory read of the original, section 8): reviewed (PASS WITH FINDINGS, high, `reviews/later-1183-review-0cdc14203b.md`), then measured -- the original's skyplane node stands at eye - 220 x the camera's row 1 within 0.002 u at three pitches. | Settled. The camera's parent (+0x64) read 0 at every pose, so its own matrix is its world matrix (the dependency the review named). |
| Flag 2 at the camera | -- | *note only*: the context's type-5 place is added when the run has that entry (D:L111309-111328); the port's world runs give none -- whether an autostart's run has one in the game is not read -- so the port adds nothing and goes on, as the game does with no entry (D:L111315). No disc command at the camera sets the flag (section 3). | A read of which runs give an autostart a type-5 entry, if a map ever sets it. |
| `LIBRARY_JOIN_HELD_OUT_PLACEHOLDER` | `[{ map: 'M62', model: 'ah6' }]` | The owner's word (2026-11-29, relayed verbatim): "actually i should say, the m62 helicopter blades don't look right. mp11 looks great". M62's AH-6 (`AH6_MDL`) is held out of the join's draw (the port's draw before the join drew none of it; its hull is the join's, unchanged): its `mainrotor`, `mainrotor/mr_blur`, `tailrotor` and `tailrotor/tr_blur` are drawn on and still at once. Was expected to be switched by commands 25 / 26; READ 2026-11-29 (research 237 s8; reading, pending review): no script on M62 names `mr_blur` or `tr_blur`, no command 25 or 26 switches a blade against its blur on the six helicopter maps' rotor nodes (the comparison: M62's own drug plane, `brazil_islander`, HAS the switch -- `set_drugplane` starts `lpblur` / `rpblur` off by bit 31, `drugplane_engines` turns each on by command 17 and fades it 0 -> 1 over 4 s by command 25 while command 21 spins its prop, `left_prop` 0x80840051 holding `lpblur` 0x80040451 as its child, built like the AH-6's: the pattern is on the map and was not given to the AH-6), and the original's opening draws the AH-6's blades and blur on at once, still (it turns them by command 21 only once it takes off) -- the wrong look is not a switching rule (`ROTOR_BLUR_DRAW_PLACEHOLDER`, below). MP10's and MP11's Pave Hawk (`PAVE_MDL`) draws its still and spinning rotors together, as the original does (both turning there), and stays in by the owner's eye. | `ROTOR_BLUR_DRAW_PLACEHOLDER` settled -- what the original's AH-6 rotor looks like at the start, beside the port's -- then the hold-out lifted and M62 and MP11 re-shot side by side (LATER 1238). |
| MP72's and MP53's sky drawn nowhere | -- | *settled* 2026-11-28 (section 4, LIBRARY-MODEL-JOIN): library instances the draw did not join; drawn now from the hull's join. `LIBRARY_REGISTRY_READING` (research 215) holds the libraries' order for the draw too. | Owed: a frame of MP72's sky (rendered run). MP53's: **(B) done 2026-11-29** (SEAT-MAPS item 2b, MP53-SKY-FOLLOW, ATLAS, installed Chrome on WebGPU, origin/agent/next 67632b3eae (the served commit is recorded only in the sprint's pilot state files, not in the record; LATER 1901); `D:/s2u-records/MP53-SKY-FOLLOW/MP53-SKY-FOLLOW.zip`, sha256 e3af25207f7350fe86513445354e6d3b771496d8f053729c0ff967613d22bbe4): drawn, and held at the camera -- 150 u either side at one height, the top-40 % mean absolute RGB difference 1.21 / 1.02 against 5.72 for a turn of 30 in the rig's yaw units (run.cjs:52 adds 30 to 3.614), no slide over a 41-frame flight; raised 60 u, the sky sat 14 px lower (its own Y kept, flag 0x10). Not checked: the sun (none in view at that yaw). A rendered run of the port, not the original. |
| `ROTOR_BLUR_DRAW_PLACEHOLDER` (*note only*) | -- | *note only* (LATER 1238 ROTOR-BLADES-BLUR, 2026-11-29; research 237 s8): what the original draws of M62's AH-6 rotor -- at the start its `mainrotor` (2 visuals) and the two-sided `mr_blur` under it (1 visual, `vparams` 0x9c0f2), and the tail's pair, all on at opacity 1 (`FUN_00316e30` D:L215844), not turning -- and so why the port's draw of the same nodes "doesn't look right" while the Pave Hawk's looks right. Read 2026-11-29 (research 237 s8, the review's R2 and R3; reading, pending review): the flag 0x800000 is structural (on `ah6`, `turret`, `gun`, the `afbvol*` nodes, the Pave Hawk's root and `rot`, the drug plane's props); 0x400 is on the `pavehawk` root and its spinning pair and on the drug plane's `lpblur` / `rpblur` and ABSENT from the AH-6's blurs -- the one flag that differs between a scripted, translucent blur and the AH-6's (its meaning unread); no rotor visual's `vparams` has bit 0 (none in the alpha pass by flag: 0x9c0f2 / 0x9c0fa, the drug plane's blurs 0x9c000). The blur textures: the AH-6's `mr_blur` / `tr_blur` bind `alphagrad8x8.tif` (`ALPH`; 8 x 8 PSMT8, every texel one CT32 entry, white at full alpha) on vertices at unity alpha, so the port draws them opaque (blend none, depth written); the Pave Hawk's spinning pair (`ah6chrome.tif`) and the drug plane's blurs (`islander_skin.tif`) are opaque textures on vertex-alpha ramps (0 to 0.586 / 0.938, 0 to 0.703), which the port blends -- so no texture's alpha is mis-drawn, and the AH-6's blur alone carries no translucency the port reads. Unread: whether the original draws it so, or takes its alpha from what the port does not read (bit 0x400, the rest of `vparams`, a run-time write to the texture), and command 21's spin on a library node (`SCENE_NODE_MOTION_PLACEHOLDER`; LATER 1805). Nothing in code stands for it: the AH-6 is not drawn (`LIBRARY_JOIN_HELD_OUT_PLACEHOLDER`). | *note only* (no constant): a capture of M62's AH-6 at the start and after its take-off, beside a port render of it with the hold-out lifted; then, on D4, the twins of the visual draw's alpha gate and of command 21's tick on a node (and command 25's, r0004 0x002604d0 / 0x002603f0, masked unchanged by the atlas). |
| `SCENE_NODE_TRANSFORM_PLACEHOLDER` | `'drawsNothing'` | Narrowed (research 237 s6 holds its row): command 18 at the camera leaves it; M61's blinds, M52's objective items, M61's `player`-referenced sky, rotations and flights stay. | As research 237 s6 says, for what stays. |
| `SCENE_REGION_GATE_SCOPE_READING` | `'the nodes a program holds at the camera'` | Section 10 (LATER 2538; reading, pending review): the original's scene walk makes its region test on EVERY node it reaches; the port makes it on the nodes a program holds at the camera alone (`MapMeta.motion.regionGated`), each through its chain from the world's root. On the disc that is one node of one map -- MP81's `skyplane`, under `sky_follow` of zone 2; the other 6,541 enabled nodes of a zone other than 0 (17 maps, section 10's table) are still drawn from every floor. | The widening: how a merged world draw (several nodes, possibly of several zones) takes the test; each map's picture against captures of the original from floors of different region words; the draw counts it saves. |
| `SCENE_REGION_UNFRAMED_READING` | `'every node drawn'` | Section 10: on a frame whose page framed no camera mask the scene gate refuses nothing, as under the every-bit word the original gives a spectator's eye. The pages frame the mask only for a live body walking in a match (`net && walk.grid()`), the offline loopback match included. Xbox Lite's adapter frames it the same way (`xboxPrototype/walkingWorld`; its eye is the adapter's camera). Ungated so: the fly camera (no original), a spectator, the Forge and the replay viewer (no `RegionCull`); and, different from the original, a dead page watching a teammate (the original's shown body is the watched one) and the `&nomatch` free walk (a body, but framing it would turn MP62's fog-zero, LATER 1669, live offline: the main controller's ruling, 2026-12-14). | The watched body's floor framed for a dead watcher; the free walk's and a replay's framing decided together with MP62's fog-zero. |
| The frustum test's plane mask (*note only*) | -- | *note only* (section 10): the node bit that enables the zone test (bit 31) also picks the camera's `+0x564`, the sides the frustum test culls by -- all six for a node with the bit (0x3f3f), all but the clip judgment's +z side for a node without (0x3f2f; `FUN_0033b110` D:L237270-237275, `FUN_00290c30` D:L137149-137179, `FUN_00294ac0` D:L139210-139250). The port culls by three's own six planes on the page's far; nothing in code stands for the mask. On the disc 74 nodes on seven maps lack the bit (M72 14, M73 2, MP6 14, MP52 4, MP53 2, MP61 13, MP72 25). | *note only* (no constant): which plane the +z side is (the matrix at the camera's `+0x330` read), and a capture of one of those nodes past the original's far plane -- drawn or not. |

## 7. Reviews

- The fresh review of this task (a reviewer agent of this lane, at 071d7c8061, 2026-11-15 about 15:50Z; source
  inspection only, nothing run): **FAIL** on F1 (a facade sun under a held node never moved: MP71's sun left behind by
  its dome, MP53's sun still), with F2 (the tick's inner line numbers off by 2-6, corrected above), F3 (flag 2 dropped the
  whole command where the game goes on; now followed), F4 and F5 (stale comment, a JSDoc misplaced). Every other
  citation held at the source. All folded in the next commit; the re-review of the fold is owed.

## 8. The camera node's 3x3, and a particle source's spawn box (LATER 1172, 2026-11-18)

Branch `agent/later-1172`, base `origin/agent/next` a909613646; the weather seat, at the main controller's word (X5:
the owner's "sparse rain on Ruins", snow on Blizzard). Simulation track. **Reading, pending review** (D) by the author;
(U) `packages/viewer/test/particlesSpawnBox.test.ts`; (O) none yet -- Shadow PC 1's capture of Ruins and Blizzard,
level, down and up (`evidence/bugs-2026-11-18/x5-weather-capture/`), is the owed comparison.

**The camera node's 3x3** (D). `FUN_00294070` (called from the frame loop at D:L50817 with the camera `DAT_00488de8`;
also at the level's start, D:L54814) copies the camera node's row 0 (+0x00) to +0x2f0 (`FUN_001bfeb0`), writes -row 1
and -row 2 (+0x10, +0x20; `FUN_001bfe68` by -1.0) to +0x300 and +0x310, the eye (+0x30) to +0x320, inverts that in place
(`FUN_001bfd48`) and multiplies it by its projections into the draw's matrices (`FUN_001bfc30`, the `+0x3f0` packet's +0x20
and +0x60). It turns the frustum's normals (+0x420..+0x46c, the near one local (0, 0, -1)) by the same node matrix
(`FUN_001bfc00`). So the view is the inverse of the node's matrix, Y and Z flipped to the screen's axes: the node's 3x3
is the view's whole turn, its local -Z ahead and +Y up. A vector carried by it (`FUN_003085c0`: x row 0 + y row 1 +
z row 2 + row 3) is the same point a three.js camera's `matrixWorld` gives -- which is what the port's particles already
did with the offset.

**A source's spawn box** (D). `FUN_00329b40`: with a node at +0x50, `FUN_003109f0` (D:L212153ff) builds the node's world
matrix (its parents at +100 up to the type-6 root) and `FUN_003085c0` carries the source's offset (+0x54) through it
(D:L226869-226877); the tick's end keeps the result as the place (+4..+0xc, D:L227152-227156). Each particle spawns at
the place plus a uniform draw in [+0x60, +0x64], [+0x68, +0x6c], [+0x70, +0x74] on the world's x, y, z, plus the tick's
sub-step share of the source's move (D:L227084-227100). No matrix touches the box (copied from the command's +0x50..+0x64
by `FUN_00266830` D:L113141-113155).

**The port before** (U, red kept): `ParticleSystem.spawn` carried the place AND the box through the followed node's
matrix, so the box turned with the camera's yaw and pitch: MP12's `rain_falling1` (box +-70 / +-10 / +-70) at 15 deg
down spread +-28 instead of +-10 vertically, the half ahead spawning ~18 lower, under the floor for most of its fall.
The red: 10 of 11 cases failed (every pitch, both sources; even level, the 35 deg yaw turned the box on x and z).
**After:** the place through the node's matrix (`placeOf`), the box added on the world's axes -- every source that follows
its node, on every map (the rule is the source's, not a map's). The context's random position block (`positionBlock`)
is added to the offset before the node's matrix, as the game adds +0xc4's block into the offset before it stores +0x54,
and only when a place was set (D:L112933-112946; the review's re-read) -- the port already matches.

**Left open (note only):** (a) the sub-step place. The game spawns from +4 while it still holds the LAST tick's place
(the new one is stored at D:L227152) and adds `fVar13` times the source's move per tick plus its velocity terms
(D:L226886-226888, D:L227094-227099); the port spawns from this tick's place and adds the particle's `velocity * sub`
only, with no share of the source's move. A camera moving within a tick puts the port's later sub-step drops up to one
tick's camera travel ahead of the game's -- small beside a +-70 box; older than this task; unchanged here. (b) The
particle tick carries the offset by `FUN_003109f0`'s WORLD matrix (the node's own times its parents' at +100), while
`FUN_00294070` builds the view from the camera object's OWN matrix; they are the same 3x3 only if the camera's parent
is the type-6 root or none, which is not read -- the "view's whole turn" reading for the particles rests on it.
(c) That `FUN_001ebed0`, `FUN_00294070`'s caller at D:L50817, runs every frame is inferred (it takes the frame's dt and
draws; no direct caller in the decompilation, a pointer call).

**What it does and does not settle.** The offset still turns with the view (the original's too): looking 45 deg down,
MP12's rain place is 10.6 below the eye, so the count of drops on screen looking down need not equal level's in the
original either; the capture decides the counts. Blizzard's snow is sparse in the disc's own numbers (~58 alive).

**The original running (O), PC 1's capture, 2026-11-18 05:52-06:51Z** (shadow-relay-1; PCSX2 r0004, online through our
local server, no memory writes, inputs as posted keys; `evidence/bugs-2026-11-18/x5-weather-capture/`, NOTE.md and
summary.csv; agent-mail, not this repository). Two findings:
- *The camera's 3x3 carries the view's pitch.* The camera object (r0004: `*(*(0x45f750)+0x128)`, r0001's world+0x128)
  read every game-clock value: at level its row 2 is (0, 0.03, -1.00) and its row 1 (0, 1.00, 0.03); pitched down to the
  70-degree clamp, row 2 (0, 0.94, -0.34) and row 1 (0, 0.34, 0.94); up 58 degrees, row 2 (-0.02, -0.85, -0.53). So the
  matrix the offset goes through turns with the view's pitch, rows as the camera's axes, -Z ahead -- measured on one
  build (r0004) and three poses at four spawns; the yaw part is consistent (Blizzard A faces +z: row 0 (-1, 0, 0)).
  Not yet a value-for-value comparison against the page's camera at the same pose (the comparison job below).
- *The original's own precipitation thins looking down.* Visible moving drops per frame (`count_drops.py`: blobs of
  frame-to-frame brightening, >= 2 px, HUD / minimap / soldier masked; a count of drops on screen, not the engine's
  particle count), LEVEL / DOWN (70 degrees) / UP (58-60 degrees): The Ruins, SEAL spawn 19.1 / 1.5 / 11.8; Blizzard
  spawn A 18.9 / 0 / 10.3; spawn B 23.2 / 0 / 13.8 (the Ruins terrorist spawn is under a roof: 0.1 / 0 / 0, not
  evidence). This is what the reading predicts: the place pitches with the view (at 70 degrees down MP12's rain place is
  29 below the eye, so its drops start under the floor); the world-axes box does not change that.
- *Owed:* the port at the same nine poses, scored by the same script (the runner's job
  `handoffs/stage2/JOB-weather-1172-port-blobcount.md`, build 91d9aa4985, the 'ps2' presentation) -- the comparison,
  at LEVEL first (the pose the owner judges by), then DOWN and UP.

**The comparison (capture comparison, 2026-11-18 07:57-08:00Z):** the port at agent/later-1183 35b2efbf7c (LATER 1172's
world-axes box; 1190 at s = 1 in the 'ps2' view), a rendered browser run on Shadow PC 2 (Playwright Chromium, ANGLE
D3D11, an RTX A4500; relay-2), at PC 1's nine poses (read back within 0.01 u / 0.1 degree), a clean context with every
overlay hidden, the canvas box 640 x 480 scaled to the native 640 x 448, a CDP screencast (16.7 ms frames) resampled to
30 fps by timestamp (no slot repeated), scored by the capture's own `count_drops.py` unchanged
(`evidence/bugs-2026-11-18/x5-weather-capture/port-35b2efbf7-r2.zip`, sha256 64c09b2be4a3...). Drops per frame, port /
original, LEVEL -- DOWN -- UP:
- Blizzard spawn A: 20.3 / 18.9 -- 0.4 / 0.0 -- 10.7 / 10.3;
- Blizzard spawn B: 23.5 / 23.2 -- 0.0 / 0.0 -- 15.1 / 13.8;
- The Ruins SEAL spawn: 25.4 / 19.1 -- 1.5 / 1.5 -- 9.7 / 11.8.
Blizzard's snow follows the original within 10% at every pose (the largest, up at B, +9%): with LATER 1172 the port's
snow matches the original's on screen, level, down and up. The Ruins' rain matches looking down and is within 18% looking
up, and at level reads 25.4 against PC 1's one take of 19.1 (+33%). **Settled by two more takes of the original** (Shadow
PC 2, relay-2, 2026-11-18 ~08:20Z; a capture of the original running, scored by `count_drops.py` as is;
`ruins-b-orig2-pc2.zip`, sha256 f27252b8456d...): 15.6 (round 2) and 25.2 (round 4, about 2.5 min later), both at the
Ruins SEAL spawn (2041.1, 42.6, 1117.2) and level (cam+0x24 0.029 and 0.024, 1.65 and 1.38 degrees down), the body and
pitch steady through each grab. The original's three level takes there span **15.6-25.2** (mean about 20.0): the port's
25.4 sits at the top of the original's own take-to-take spread -- noise between takes, not a difference shown. Its method
is NOT PC 1's, and is said so: one console (PCSX2 2.8.2, r0004) in a LAN game on The Ruins from a saved slot, its round
started alone by one memory write (the launch byte 0x00c2e5d8, 0 to 1) BEFORE the takes -- no write during them; the
window's client was 640 x 480 (the 640 x 448 picture at 4:3), scaled bilinear to 640 x 448 before the script (PC 1 grabbed
640 x 448 directly). Kept and not counted: a take that caught a round starting mid-grab (mean 44.1). Ruins up (9.7
against 11.8) rests on one original take each; not re-taken.

**MP81's skyplane, measured (O; a memory read of the original, Shadow PC 3, relay-3, 2026-11-18 08:46Z; `evidence/bugs-2026-11-18/x5-weather-capture/mp81-memread/`, sha256 c269c9e3...; held by `test/skyFollow.test.ts` "proven: MP81's skyplane ...", the three poses value for value):** PCSX2 2.8.2,
r0004 (guest clock 0x00442fd0 advancing), one console in a LAN round on Chain Reaction (MP81) started by the launch byte
(a write before the read; none during), the body standing at the SEAL spawn (1253.50, 246.15, 1231.57), pitch only by the
right stick, a savestate at each pose and its EE RAM read offline. The camera: the world `*0x0045f750` = 0x0167a8e0, the
camera `*(world+0x128)` = 0x017650b0; its parent (+0x64) **0** at every pose. The `skyplane` node at 0x01674240 (found by
its name pointer at +0x90; identity 3x3): its translation against eye - 220 x row 1 --
- level (the spawn's own pitch, about 9.2 degrees): eye (1253.495, 263.905, 1256.447), row 1 (0, 0.987227, -0.159319):
  predicted (1253.495, 46.715, 1291.497), the node (1253.4952, 46.7147, 1291.4967);
- up: eye (1253.495, 246.791, 1241.610), row 1 (0, 0.500737, 0.865599): predicted (1253.495, 136.628, 1051.178), the node
  (1253.4951, 136.6295, 1051.1776);
- down: eye (1253.495, 274.338, 1229.384), row 1 (0, 0.341233, -0.939979): predicted (1253.495, 199.267, 1436.179), the
  node (1253.4951, 199.2649, 1436.1785).
All within 0.002 u: the sky is held at eye + R x vector through the camera's own matrix, as LATER 1183 builds it --
proven, value for value. The parent 0 also settles LATER 1172's open point (b) above (own = world for the camera). (A first page run, with the dev panel over the canvas, the canvas squashed and 100-200 ms
frame gaps, read every count low -- a floor only, `port-35b2efbf7.zip`; superseded.) The owner judges at LEVEL: the snow
there is the original's; the rain is denser than the original's, not sparser.

**The camera-held sources (M, a census through the repository's readers, 2026-11-18; every RUN/*.ZDB's CZANIM and
MZANIM): twelve** PARTICLE_SOURCE commands follow node `camera` (flag A 0x10), all in ambient MZANIM programs --
`rain_falling`: MP12 `rain_falling1` and `rain_falling2` (box +-70 / +-10 / +-70), MP52 and M52 `rain_falling1` and MP61
`rain_drops` (+-90 / +-10 / +-90); `snow_falling`: `snow_flakes` on MP1, MP82 and M82 (+-50 / -15..5 / -25..15);
`wind_effect`: MP12 `fog_mist` (alpha 0 at every key -- invisible, research 89); `bugs_flying`: M51 `dragonflys1` and
`dragonflys2`, MP64 `dragonflys1`, `dragonflys2` and `butterflies1`. LATER 1172's world-axes box applies to all twelve;
LATER 1190's wide-view widening (a browser adaptation, product track) to all twelve as well -- the flying bugs included,
by the main controller's taste call of 2026-11-18 (anything spawned about the view fills a wide screen at the original's
drops per unit of ground), logged for the owner.

## 9. Xbox Lite's missing camera and translation forwarding (CHAIN-ROOF, 2026-12-10)

What this section is: a browser reproduction of a fault in the port's Xbox Lite adapter and its repair, not a measurement of the original; it adds no value at any level (PROCESS, "Confidence").

The Xbox `walkingWorld` adapter ran the same `WorldState` but neither supplied its camera nor forwarded
`WorldHooks.translate` into the render journal. Its `OBJECT_TRANSLATE_STATE` therefore left camera-held skies at
their authored positions. On MP81 that sky covered roof surfaces when looking up from terrorist spawn. Both the
raw Xbox renderer and its Three comparison showed the missing roof; the regular test room, which already wires
both ends, showed the roof. This is a browser reproduction, not a new measurement of the original.

The repair uses the existing rule above: pass the current camera position and updated world matrix before the
world's step, and forward `translate` to `worldFrame.move`. The original's offsets, flags, timing and node selection
are unchanged. No map-specific condition or new draw distance is introduced. The adapter uses the same path for
all camera-held scene nodes, including skies whose offset is zero. The numeric placement update also retires the
raw renderer's stale static bound through its existing `moved` flag.

The first independent review found that the raw adapter also dropped world chunks' `movePath` and gave standalone
facades no mutable placement. Those are part of the same repair: moving chunks own separate model matrices and
keep movement separate from visibility; standalone transforms are rebuilt from their authored base for each
journal move. Facade facing reads the translated position before turning, so a sky's sun moves with it and keeps
facing from its new origin. `xboxSkyDraws.test.ts` exercises the actual `prototypeDraws` output; `e2e/xboxSky.spec.ts`
checks GPU pixels as each shape moves out of view and returns. The existing facade GPU comparison also checks its
turns and pole recovery, with a fresh canvas for each renderer because disposal deliberately loses that context.

Evidence: `test/xboxSkyFollow.test.ts` first failed on absent move operations, then passed for synthetic zero/MP81
offsets and the disc's actual `worldmodel/sky_follow=sky_follow/skyplane`. Its checks cover camera movement and
pitch, the GPU instance matrix and disposal. The existing `skyFollow` tests retain the source readings and the
original's three captured MP81 transforms (section 8). No new original capture was taken. The rendered comparison
used desktop Chromium/ANGLE D3D11, the actual MP81 assets, feet (1445, 0.331691, 2370), yaw 10.2 degrees and pitches
0, 12, 25 and 45 degrees; the corrected Xbox view restored the roof, including the zoomed view. Physical Xbox
confirmation and a full release gate remain separate from this focused check.

## 10. MP81's sky inside the drydock hall: the scene walk's region gate (LATER 2538, 2026-12-14)

Branch `agent/roof-gate`, base `agent/next` 752917403e; lane ROOF, the main controller's R2518 and R2527. Simulation
track, guarded (what the page draws). Status: **reading, pending review** -- the code citations are the author's own
read of the r0001 decompilation (`FUN_<addr>`, `D:L<line>`, never pasted) and nobody has re-read them; the disc's data
is read through the repository's readers and held by a dev-disc test. Evidence kinds, kept apart: **(D)** source
inspection of the decompilation; **(M)** the disc through the repository's readers
(`test/sceneRegionGate.devdisc.test.ts`); **(U)** unit tests (`test/sceneRegionGate.test.ts`, `test/xboxRegionGate.test.ts`); **(O)** the original
running: GS dumps at two places (below), none from the place of the fault; **(B)** rendered runs of the port on a real
GPU, of the base only (below); the head's is owed.

**What is measured and what is read, said plainly.** MEASURED against the original: the hook-3 bay (no sky drawn) and
the roof spawn (sky drawn), the two places of the first GS dumps -- there the reading and the original agree. A
third place, the sub recess deck inside the pit's footprint (no sky drawn; below), agrees too: PROVEN on the capture
MP81-PIT-SKY-r0004 (below). NOT measured, and NOT measurable: the pit's own floor (y -76.5) and hook 1 cannot be
reached on foot in the original (the capture MP81-PIT-FLOOR-r0004, the main controller's R2709: walled on every side,
the one gap nine units wide, the body stopping six from each wall), so there is no view from that floor to compare.
That the original draws no sky there stays a READING (the rule below, and the pit floor's region word off the disc).
Whether the PORT can reach that floor where the original cannot is LATER 2651.

**What the owner saw** (2026-12-13, live in a match on Chain Reaction): inside the hangar, looking up, the roof's centre
span and the skylights' tips were cloudy sky, worse as he moved and looked up.

**Where the fault is, and is not (M, B).** The held sky (section 3: `skyplane`, at eye - 220 x the camera's up, proven
in section 8) is a dome whose underside is flat at 440 over its node out to a radius of about 1,000 and falls to between
200 and 235 at its rim, 2,600 to 2,800 out: at level its flat stands 220 over the eye, and 220 x (1 - cos pitch) higher
as the view pitches up. The
drydock hall (x 1066..1494, z 960..2411) has a roof sheet at y 194.6..244.6 (`m52_c_roof.tif`) with a raised skylight
monitor to 269.6, and two floors: the ledges and the hook-3 bay at y 0, and the dock's pit at y -76.5.
- *From the pit* (an eye about 18 over it) the dome's underside is at y 162 looking level and 213 at 40 degrees up:
  UNDER the roof. The port drew the sky there, depth-tested and depth-written, and the nearer sky hid the roof, the
  trusses, the pipes and the monitor behind it. A ray probe over the built world (the page's own view: fov 49, the
  map's aspect, the page's far; the sky placed by the page's own frame; each ray resolved as the renderer resolves it)
  counts, of 2,304 rays, the sky on top of depth-writing world geometry on 15% of them at 10 degrees up, 27% at 20, 44%
  at 30, 39% at 40, 24% at 50 and none at 60, looking up the hall (+z) from (1280, -58.5, 1418); from a modelled
  third-person eye (28 behind a pivot 21.5 over the feet) 51% at 40. A rendered run of the base on a real GPU (machine a cloud PC, 2026-12-14T01:03Z, WebGL2 and
  WebGPU headed, 960x540, the sky's material switched off for the comparison) measured the same: 24% to 52% of the
  frame at 20 to 40 degrees up at the two pit points, the fly camera and the walk camera alike, and 14% to 31% at 30
  degrees up looking the other way.
- *From the floors at y 0* the dome's underside is at 238 and over: at or above the roof sheet. The probe finds at most
  11 rays of 2,304 at any of the poses tried in the hook-3 bay ((1226, 18, 1077) and the third-person eye there; none
  on the roof sheet), and the same GPU found no sky over the roof at that eye. The place the earlier reading named
  ("under hook 3") is not where the fault is.
- It is a fact of the geometry, not of timing: the page places the sky from this frame's camera (`setCamera`, then the
  world's `step`, whose loop runs the translate once a step: `main.ts`, `matchMount.ts`). Placed instead from the frame
  before, while pitching at 180 degrees a second or running, the hook-3 bay's counts stay as they are and the pit's
  move by a tenth or so at 40 degrees and over: a lag does not make the fault, the place does.
- From the roof (eye over 200) and the catwalks nothing is hidden: the dome is far above everything there.

**What the original does (O).** GS dumps of the original running (capture MP81-SKY-DRAW-r0004, 2026-12-13, PCSX2,
r0004; the dumps stay on the rig, their record is `MP81-SKY-DRAW-r0004.zip`, sha256 0dfbcbad...; taken here as the
rig's seat reported them, 2026-12-13T06:25Z and 06:29Z, not re-read by this note's author): (i) from the hook-3 bay
(feet (1223.08, 0, 1080.38), three pitches: about level, 15 and 29 degrees up) it kicks NO sky draw in any frame (1,470
draws a frame at the level pitch), while the sky's node stands at eye - 220 x the camera's up as always; (ii) from the roof spawn it draws the sky FIRST, right after the depth clear;
(iii) WITH depth write and the same depth test as the roof (ZMSK 0, GEQUAL). It also draws `curtain` first and
`fan_backdrop` from the bay.

*A second capture, from inside the hall's pit area (O; PROVEN at the recess deck).* Capture MP81-PIT-SKY-r0004
(2026-12-14, r0004, GS dumps; its record is private, on ATLAS), compared draw for draw: FIVE poses -- the recess deck at
30 degrees up, 15 degrees up and level; the hook-3 bay (control); the roof spawn (control) -- and the tolerance a count
of sky primitives (the sky fans' primitive on the clouds palette), 0 in the original against 0 in the port at the
three deck views. Re-filed 2026-12-14 on the main controller's R2711 (it was PRELIMINARY, read from the rig's early
line of 02:24Z before the record landed). The body was WALKED from the
roof spawn down, no teleport and no memory write, to the sub recess deck at the west gangway's foot, feet (1204.6,
-20.0, 1298.9), facing +z -- inside the pit's footprint but NOT on the pit's floor (about 152 u from the pose asked,
(1280, -76.5, 1418), and 56.5 higher). The sky's signature (its fans' primitive on the clouds palette): none at 30
degrees up (1,175 draws a frame), none at 15, none level; none from the hook-3 bay (the control); 14 kicks at draws
74-100 from the roof spawn (the control: the method sees the sky when it is drawn). So the original draws no sky from
that deck. The port's floor there, through the readers: the deck at y -20.0, region word 0x2a (zones 1, 3, 5), under
the body and under a third-person eye at each of the three pitches -- a mask of 0x2b, no bit 2: the port gates the sky
at that pose too, so the dump speaks for the gate where the port applies it. Every dump, the hall's included, also
holds one draw of another primitive on the clouds palette: `worldmodel/fan_backdrop`, the map's one other user of
`clouds.tif` (2 triangles at x 1573.8, y 97.6..207.6, z 1572.9..1812.9, behind the fan), of zone 1, which every floor
word of the hall and the roof holds -- drawn from everywhere in both games; the port never hides it. The roof is
whole over the view at 30 degrees up. NOT captured, and not capturable on foot: the pit's own floor (y -76.5) and hook
1 (MP81-PIT-FLOOR-r0004, R2709: unreachable in the original; no view to compare); the gate's behaviour there stays a
READING, resting on the floor's region word read off the disc.

**Why the original skips it: the region gate (D).** The scene walk draws a node whose flag word (`node+0x5c`) has bit 31
(`+0x5f` bit 7) only while `FUN_00290b80` (D:L137103-137118) finds `1 << zone` in the camera's mask `+0x2a8`, the zone
index bits 13-17 of the same word; the switch `DAT_003de208` at 0 passes every node. Two sites make that test: the grid
walk's, on each node atom (`FUN_0033b110` D:L237264-237269, called from the world's draw `FUN_00339de0` at D:L236868
and D:L236932), and the node walk's (`FUN_003389c0` D:L236069-236073), which then walks the node's children itself
(D:L236209-236221): a node the gate refuses takes its subtree with it. The mask is the region word of the floor polygon
under the shown body (`FUN_005b5d40` D:L470276-470281 hands `FUN_002dc1b0`'s word, D:L180288-180300, to
`FUN_00290bd0`, D:L137123-137131), or-ed with 1 and with the eye's floor's word (`FUN_00295b00` D:L140037-140050,
`FUN_00290c00` D:L137136-137142). Both words are written on a HIT only -- no floor under the body or the eye, a floor
that is a body's own polygon (the eye's, D:L140040), or a floor whose word is 0 writes nothing -- so the mask keeps the
last floor's word until another floor rewrites it; the camera is made with the mask at 1 (`FUN_00293a80`
D:L138755-138757). Research 329 s1.2 read the same gate for the bodies (LATER 415, its review's findings folded), and the
port's `RegionCull` already keeps that mask each frame, written on a hit only as the original's; research 456 names
the switch (`m_do_region_test`, written by camera script command 67).

*A third site, not the same test (the fresh review's F2).* A node whose `+0x5f` has bit 0 (bit 24 of the word) is walked
by `FUN_00338480` instead (the grid walk and the children loop branch on it, D:L237277-237282, D:L236213-236218), and
there the zone test is made WITHOUT asking bit 31, whenever the node's first visual is a mesh (`FUN_00317f70`
D:L216484-216498: the visual's type byte 1) -- and not at all when it is not (D:L235893-235899). So `sceneNodeDrawn` is
the rule of the two plain sites, not of every node: "a node without bit 31 is drawn untested" holds for a node without
bit 24. No node on a held chain has bit 24 (MP81's: 0x80000051, 0x80804051, 0x80800051, 0x82040051), so nothing built
here meets the third site; a widening must take it.

*The pre-pass before the grid walk, which makes no zone test (the fresh review's F4): READ, and the sky is not on it.*
`FUN_00339de0` first draws a list of its own -- the world's `+0x56c` count and `+0x570` entries, each entry's node at
`+0x180` through `FUN_00337cd0` (D:L235618ff: the active bit and `+0x5e` bit 7, D:L235635) or `FUN_00337a00`
(D:L235552ff), neither of which calls the zone test (D:L236816-236846) -- right after the depth clear, which is where
the roof's dump shows the sky. What puts a node on
that list: `FUN_0031fac0` (D:L221000-221016) appends an entry for a node, and its one caller is the actor set-up
`FUN_00599f00` (D:L455857-455865): with a switch on (`DAT_003df138`), for an actor whose controller (`+0xc0`) answers
its vtable call at `+0x2c` (what that asks is unread: the local player's, by the look of it) and only while the list is
EMPTY, it sets the node's `+0xa1` bit 5 and appends it. The
world's add-child appends a type-2 node that already carries that bit (`FUN_0031f240` D:L220675-220687), its
remove-child takes one off (`FUN_0031f120` D:L220629-220633), and a node copy carries the bit over (`FUN_00312aa0`
D:L213424-213425). No other write of `+0xa1` bit 5 is in the decompilation (searched by its mask: those two). So the
list is one actor's body at most -- an off-screen pass of it, the "off-screen pass" the dumps name before the sky's
draws; what it is for (a shadow, most likely) is unread -- and a node of the map's graph cannot be on it: `sky_follow`
and `skyplane` are NOT. The original running agrees: no sky kick at all from the hook-3 bay nor from the recess deck
(below), where this pass would have drawn it ungated. The sky's place "first" in the roof's dump is then the grid walk's own first nodes, most likely -- a node
whose box covers every cell is met in the camera's own cell -- not this pre-pass; not read further.

**The same bit also picks the frustum test's planes (D; not transcribed, a note only).** Beside the zone test,
`FUN_0033b110` writes the camera's `+0x564` for each node atom: 0x3f3f for a node with bit 31, 0x3f2f for a node
without (D:L237270-237275). `+0x564` is the mask the frustum test `FUN_00290c30` (D:L137149-137179) lays over a box's
clip outcode before it decides: `FUN_00294ac0` (D:L139210-139250) carries the box's eight corners through the matrix at
the camera's `+0x330` and takes the VU's clip judgment of each -- its six low bits the sides EVERY corner is outside,
the six from bit 8 the sides ANY corner is outside; a box is culled when a masked low bit is left (D:L137162, :137176)
and tested further when only a masked high bit is (D:L137164-137172). So 0x3f3f culls by all six sides, and 0x3f2f
leaves one out of the cull: bit 4, the judgment's +z side by the VU's clipping-flag order as its manual gives it (+x,
-x, +y, -y, +z, -z from bit 0; taken from the manual, not re-derived here);
which plane that is under this matrix -- the far one, most likely -- is unread. The camera is made with 0x3f3f
(D:L138785); the world's draw writes 0x3f2f around its second list of roots and puts 0x3f3f back (D:L236958,
D:L236975), and `FUN_0033b230` writes 0x3f2f for a node with `+0x5c` bit 3 (D:L237302-237307). So a node WITHOUT bit 31
-- 74 nodes on seven maps, below -- is, in the original, neither zone-tested nor culled by that one side. The port
culls by three's own frustum test, six planes, on the page's far (larger than the map's own); the plane mask is not
ported and nothing in code stands for it (section 6's row).

**The disc (M).** MP81's sky hangs under four nodes: the world's root (flag word 0x80000051, zone 0), the instance node
`worldmodel/sky_follow` (0x80804051: **zone 2**, the test enabled), its realised model's root (0x80800051, zone 0) and
`skyplane` (0x82040051, zone 0). `curtain` and `fan_backdrop` are of zone 1. The hull's 4,204 polygons by region word
(all polygons / those the ground probe takes, `ditype` bit 0), bit 2 being the sky's zone:

| word | zones | polygons | ground | where | bit 2 |
| --- | --- | --- | --- | --- | --- |
| 0 | -- | 1546 | 268 | all over the map, y -26.5..276 | writes nothing: the last word stays |
| 0x3a | 1, 3, 4, 5 | 1036 | 264 | the pit and the ledges, z 1032..2080 | no |
| 0x2a | 1, 3, 5 | 1000 | 303 | the pit and the ledges further up the hall, z 1170..2240 | no |
| 0x20a | 1, 3, 9 | 159 | 60 | the terrorist spawn end, z 2240..2421 | no |
| 0x1a | 1, 3, 4 | 125 | 36 | the hook-3 bay's floor, y 0..120, z 960..1120 | no |
| 0x22a | 1, 3, 5, 9 | 8 | 2 | y 146.5..150, z 1859..2259 | no |
| 0x16 | 1, 2, 4 | 235 | 87 | the two stair towers at the hall's north corners (`region4a`, `region4b`: x about 1016..1053 and 1507..1544, z 1002..1120), y 0..249 | YES |
| 0x3e | 1, 2, 3, 4, 5 | 2 | 2 | the two ladder landings in the hook-3 bay, y 120 | YES |
| 0x1e | 1, 2, 3, 4 | 93 | 43 | the roof, y 246.1..267.2 | YES |

So the reading gives, at the two places captured, exactly what the dumps show -- no sky from the hook-3 bay's floor
(0x1a lacks bit 2), sky from the roof (0x1e holds it), `curtain` and `fan_backdrop` from both -- and it gives NO sky
from the pit, the ledges and the terrorist spawn end, where the port's fault is. It does NOT give "no sky anywhere
inside the hall" (the fresh review's F1; an earlier wording here said so): from the stair towers (0x16) and the two
ladder landings (0x3e) the mask holds bit 2 and the sky is drawn, in the original by the reading and in the port; and
from a floor of word 0 the mask is whatever the last floor left. By the reading the owner's fault is a parity fault of
the port: the original does not draw that sky where the port's hides the roof.

**The build.** `sceneNodeDrawn(flags, mask, gate)` and `sceneChainDrawn(chain, mask)` (`regionCull.ts`): the rule in
its general form, the chain every node from the world's root down. `MapMeta.motion.regionGated` (`mapMeta.ts`): each
held node (`translated`) whose chain holds an enabled node of a zone other than 0, with the chain's flag words.
`WorldView.setRegionMask(mask)` (`world.ts`): every placement under such a node -- a mesh of its own, a world chunk,
an instance of a shared draw -- is not drawn while the mask refuses its chain; a switch of its own beside the world's
state and the cut. `main.ts` and `matchMount.ts` hand it `RegionCull.mask` on a frame they framed the gate, else null.
No map is named: the data picks MP81's sky, and nothing else on the disc (below).

*Xbox Lite* (its own change, on the first): the Lite page held no `RegionCull`, and its own renderer
(`xboxPrototype/raw`) never builds the Three world -- it draws `prototypeDraws`' list through `worldPlacement`s fed by
the adapter's journal. The same gate along that path: `walkingWorld` keeps a `RegionCull`, frames it as the pages do
(a client and a walking body; the shown body's feet, the eye the adapter's camera) and journals the mask when it
changes (`worldFrame`'s `region` operation; null when it framed none); `prototypeDraws` gives each draw under a gated
held node that node's chain (`WorldPlacementSpec.gates`); `worldPlacement` hides a placement the mask refuses -- an
instance at the zero matrix, a standalone draw invisible -- beside the world's own switch, keeping its moves; and the
Three comparison path (`xboxPrototype/reference`) hands the journal's mask to `setRegionMask`. `raw.ts` is unchanged:
it already uploads what a placement's `apply` changes and skips an invisible draw. The eye differs from the pages' in
name only where the render camera is not the game's camera eye (`walk.lookAim().eye` on the pages); not measured.

**What changes, by the data (M).** Over the 34 maps the programs hold 32 placements at the camera (26 commands, section
3); only MP81's `skyplane` has an enabled node of a zone other than 0 on its chain, and no node under any held node has
one. M72's sky, the other one held off the eye by a vector, is `sky_m72` 0x80800451 over `m72_skydome` 0xa0040451: zone
0 throughout, never refused -- unchanged, and held by a test. On MP81 a body in the pit, on a ledge, on the hook-3
bay's floor or at the terrorist spawn end, its eye over the same floors, has a mask without bit 2 and the sky's nine
draws are not issued; on the roof (0x1f), in a stair tower (0x16) and on a ladder landing (0x3e) they are, and every
draw is as before. With no mask framed everything is as before everywhere.

**Scope and modes** (`SCENE_REGION_GATE_SCOPE_READING`, `SCENE_REGION_UNFRAMED_READING`, section 6). The original gates
every enabled node; the port gates the held skies only, for now. Enabled nodes of a zone other than 0 in each map's own
graph (the widening's size; the other 17 maps have none):

| map | nodes | enabled, zone not 0 | by zone (nodes) |
| --- | --- | --- | --- |
| M51 | 622 | 365 | 1: 48, 2: 10, 3: 8, 4: 3, 10: 296 |
| M53 | 1188 | 553 | 1: 30, 2: 41, 3: 44, 4: 20, 5: 62, 6: 28, 7: 59, 8: 17, 9: 153, 10: 35, 11: 5, 12: 9, 23: 10, 24: 8, 28: 5, 29: 27 |
| M61 | 1303 | 344 | 1: 58, 2: 56, 3: 40, 4: 35, 5: 47, 6: 74, 8: 34 |
| M63 | 1630 | 734 | 5: 255, 8: 13, 12: 309, 24: 86, 28: 71 |
| M71 | 810 | 491 | 1: 186, 2: 71, 3: 6, 4: 59, 5: 169 |
| M72 | 598 | 315 | 1: 9, 2: 4, 3: 8, 4: 20, 5: 32, 6: 20, 7: 29, 8: 78, 9: 14, 10: 5, 11: 96 |
| M73 | 752 | 403 | 1: 235, 2: 30, 3: 32, 4: 106 |
| M81 | 1389 | 661 | 1: 545, 3: 16, 5: 100 |
| M82 | 1516 | 508 | 1: 188, 2: 4, 9: 22, 10: 8, 11: 174, 12: 33, 13: 25, 14: 54 |
| M83 | 1592 | 710 | 2: 31, 5: 239, 6: 68, 10: 100, 12: 272 |
| MP2 | 956 | 100 | 1: 40, 5: 60 |
| MP11 | 374 | 104 | 1: 78, 2: 8, 3: 2, 4: 13, 5: 2, 6: 1 |
| MP52 | 694 | 520 | 1: 277, 2: 35, 3: 39, 4: 15, 5: 24, 6: 12, 7: 49, 8: 5, 9: 30, 10: 34 |
| MP61 | 582 | 235 | 1: 43, 2: 20, 3: 34, 4: 27, 5: 53, 6: 51, 7: 7 |
| MP62 | 563 | 89 | 1: 19, 2: 5, 3: 20, 4: 12, 5: 11, 6: 13, 7: 4, 8: 5 |
| MP81 | 670 | 405 | 1: 281, 2: 20, 3: 27, 4: 27, 5: 49, 9: 1 |
| MP82 | 679 | 5 | 1: 5 |

Seven maps also hold nodes with the enable bit clear (M72 14, M73 2, MP6 14, MP52 4, MP53 2, MP61 13, MP72 25): drawn
untested, as the rule gives. The modes: a live body walking in a match frames the mask (the test room's offline
loopback match included, `?mode=play` without `nomatch` and `fly`); everything else frames none and gates nothing.

**Unread, and what would settle each.**
- *The pit in the original* (the one place that matters): by the reading it draws no sky there; no capture shows it.
  Ordered by the main controller (2026-12-14): the original at feet (1280, -76.5, 1418) looking +z about 30 degrees up
  -- is the roof whole, and does a GS dump hold a `skyplane` kick -- with the hook-3 bay and the roof spawn as controls.
  A sky kick in the pit would overturn the reading there.
- *The disc's flag word against the word in memory (the fresh review's F3).* The rule is read on `node+0x5c`; the port
  takes bits 31 and 13-17 of the disc's `tag_NODE_PARAMS` word (`SceneNode.flags`) for the same bits there. The two
  are not one word bit for bit: `skyplane`'s 0x82040051 lacks bit 23 (`+0x5e` bit 7), which both walk sites and the
  pre-pass draw ask of a node they draw (D:L236069, D:L237264, D:L235635), yet the original draws the sky from the
  roof -- so the loader writes at least that bit. That bits 31 and 13-17 come over unchanged is NOT read: it rests on
  the two captured places (and on the collision layer test, which reads `m_region_shift` at bits 13-17 of the same
  disc word: research 23 s1.1). Settles it: the loader's write of `+0x5c` read, or the pit's capture.
- *Which nodes are the grid's atoms.* The walk reaches `skyplane` through `sky_follow` whether that node is the atom or
  a child of one; that the atom is not a node BELOW it rests on the dumps (the only zone on the chain is `sky_follow`'s,
  and the bay shows no sky). Settles it: the read of where nodes are linked into the grid's cells.
- *The switch on MP81.* `REGION_GATE_READING` (research 329 s6) holds it at 1 from one Frostfire snapshot; a camera
  script's command 67 can write it (research 456). The bay's dumps show the gate acting on MP81 in a round. Settles it:
  a read of MP81's camera scripts, or the byte traced through a round.
- *Floors whose word is 0* (1,546 of the hull's 4,204 polygons, 268 of them ground) write nothing, so the mask stays
  the last floor's: read (`FUN_00290bd0`, `FUN_00290c00`), not measured. A body that comes down from the roof keeps
  bit 2 until its first floor of another word; where the port's probes and the original's part on such a spot (a
  floor's pick, a body's polygon under the eye: `REGION_EYE_BODY_READING`) the two masks part for that stretch.
- *A round's start.* The port writes the camera's constructor words at each round's start (`REGION_ROUND_RESET_READING`,
  research 329 s6: unsourced; the original most likely keeps the last round's), so since this change the reset decides
  a draw: the sky's. A scratch census of MP81's 459 spawn and respawn slots (not landed): every one stands on a floor of
  a word other than 0 -- the 177 on the roof on 0x1e -- so the body's word is framed on the round's first frame and the
  sky is there from the roof at once; under 24 slots in the hall a third-person eye finds no floor, and under 8 a floor
  of word 0, where the eye's word is the last one written: the last round's in the original, none after the port's
  reset. A body that respawns in the hall after dying on the roof may so keep the roof's eye word, and the sky, a
  while longer in the original than in the port. Settles it with `REGION_ROUND_RESET_READING`: the round start's
  writers read, or the masks captured across one.
- *The eye's word* (`+0x2a4`, `FUN_00295b00`) is research 329's reading, not re-read here; nor are `+0x5e` bit 7 and the
  frustum test beside the gate (D:L236164), which the port does not transcribe.
- *The original's order where it does draw the sky* -- first, right after the depth clear -- is not the port's, which
  draws it where its walk reaches it; both write its depth. From the roof nothing stands behind the dome (the probe: no
  ray), so the picture is the same; not changed here.

**Not built: the owner's departure.** His ruling OT.R243 ("the hangar bug we will fix even if the original showed it
that way") is not exercised: by the reading the original does not show it that way. An earlier branch drew the held sky
behind the world on his word (`agent/mp81-roof-sky`, then `agent/roof-reach`: first of all draws, no depth write); it
never reached the sky, both readers failed it, and it is not landed. If the pit's capture shows the original drawing
the sky there, that is the fallback: first of the walk and writing no depth on MP81 alone, matching the original's order
and departing from its depth write.

**Tests.** (U) `test/sceneRegionGate.test.ts`: the rule against the transcription (the enable bit, the zone's five
bits, zone 31 in an unsigned mask, the switch at 0, a chain, no mask framed), the mask as `RegionCull` keeps it, and the
view on a synthetic map (a world chunk, a lone placement, two instances of a shared draw, the world's state and the cut
keeping their own). (M) `test/sceneRegionGate.devdisc.test.ts`: MP81's nodes' flag words and floors' region words; the
chain the loader hands over; a body in the pit (mask 0x3b: the nine draws not issued, nothing else hidden) and on the
roof (0x1f: the ungated picture); the fault at the two pit eyes resolved as the renderer resolves it, in three's order
and the engine order (ungated 257 of 576 rays at the first eye, 0 with the body's mask); M72 unchanged under every mask;
and all 34 maps: MP81's sky the only held node the gate can refuse. Red at 98731375ef (21 failed, the 2 data cases
passing), green at 6c0bb00c5b. (U, M) `test/xboxRegionGate.test.ts`, Xbox Lite: the journal's operation; a placement
refused and drawn again, its moves and the world's switch kept, no gate state on a draw under no gated node; the draws'
chains; the adapter's framing over a synthetic hull and over MP81's own (0x3b in the pit, 0x1f on the roof); and the raw
renderer's frame from the pit, resolved as `raw.ts` issues it (the list's order, LEQUAL, the depth mask): the sky on
top of the hall roof with no mask, no sky drawn with a body's. Red at e446152eb7 (10 failed, the 2 controls passing),
green at 11dec54423. (M) `test/sceneRegionGatePage.devdisc.test.ts`, the page's own route, added after the first head
(it would have been red at the base for the missing method; it was not a red first): a real `WalkMode`, `NetClient`
and offline room on MP81, one `RegionCull` kept across the frames, each frame in `main.ts`'s order -- the body on the
roof (0x1f, the sky drawn), then put in the pit, under hook 1 and in the bay by the dev teleport's own route (0x3b,
0x3b, 0x1b: not drawn; the roof's word is not carried), back on the roof (drawn); a start in the hall on a fresh mask;
and no match at all (nothing gated, the sky drawn in the pit).

**Owed.** (O) the pit's capture, above. (B) the head on a real GPU in the mode that frames the mask: the test room's
offline match WITH `&noarmory` (`?map=MP81&mode=play&devmode&noarmory&view=ps2`, no `nomatch`, no `fly`, the walk
camera) -- without it the pre-round ARMORY holds the offline room back (`main.ts`, W5.R1), no mask is framed and the
picture is the base's, which voided a first run. A probe of that mode at 6c0bb00c5b (machine a cloud PC, 2026-12-14, as
its seat reported it) read the roof at mask 0x1f with the sky's 9 draws, and the pit, hook 1 and the bay at 0x3b, 0x3b
and 0x1b with none, the mask following a dev teleport and a walk by keys; the arms of record (the fix against a fresh
base, both backends, then the 34 maps) were running when this was written. Wanted of them: no sky draw in the pit, on
the ledges, on the bay's floor and at the terrorist spawn end; the sky DRAWN from a stair tower, e.g. feet
(1038.5, 0, 1065.2) or (1028.1, 65, 1074.9), mask 0x17; the roof, the fly camera and the `nomatch` arms as the base;
every other map as the base; and Xbox Lite's page (raw and reference) in a match from the pit: not
rendered by this change, nor run on a console. A dead watcher, the replay viewer and the widening are LATER rows (the
report's).
