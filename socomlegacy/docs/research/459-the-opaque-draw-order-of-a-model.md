# 459 -- The opaque draw order of a model's pieces

> 2026-12-04. Level: **reading** -- the decompilation (`socom2_game.elf.decomp.c`, cited `FUN_<addr>` / `D:L<line>`,
> nothing pasted) and the research notes named; re-read at the source by a fresh reviewer who did not write it
> (`pilot/reads/draw-order-reread-2026-12-04.md`, the controller's R559). **Not measured** on the running original.
> Found while reviewing the CPU frame budget lane's weapon fold (plan `2026-11-30-cpu-frame-budget`, H4b; R556-R559).

## 1. The question

When the original draws a model made of several pieces -- a held weapon is the case that raised it -- in what order are
its opaque pieces submitted, and which one is seen where two pieces are coplanar?

## 2. What the original does (reading)

1. **Opaque visuals in stored node order, unsorted.** `FUN_003374c0` (CPipe::RenderVisual) walks a node's visual array
   in order (D:L235396-235397, D:L235475-235476) and draws an opaque visual at once (D:L235435). `FUN_003389c0`
   (CPipe::RenderNode) draws the node's visuals (D:L236186-236192), then its children in array order
   (D:L236209-236220). Nothing on this path sorts by depth or texture.
2. **Only the alpha list is sorted.** A visual whose flags mark it translucent (bit 0 set, 0x100 clear, D:L235424), and
   in general a visual of a fading node, goes to `FUN_003371b0` (CAlpha::Add, D:L235437-235438) instead; that list is
   ordered far to near by range (key D:L235314-235317; `FUN_00336f60` D:L235220-235255) and drawn with depth writes off
   (`FUN_00336cb0`, D:L235137-235185). Not every fading visual takes that path: the same lines (D:L235422-235438) hold
   immediate-draw overrides -- among them the node's `+0x5f` bit 0 -- and a fade threshold below which no alpha entry
   is added at all. Those conditions are named here, not read through; they bear on fading and translucent visuals
   only, not on the opaque order this note is about. (Codex's review of the note, 2026-12-04, P3.)
3. **The later draw wins on a coplanar pair.** The depth test is GEQUAL with depth written (research 330 s1.2; a live
   trace shows it on 1748 of 1755 submits, research 26 s3.2), so a fragment at equal Z passes and the piece drawn
   later is seen. The depth buffer is 16-bit (Z16S): near-coplanar pieces tie more often, and also go to the later
   draw.
4. **A held weapon takes the same node draw.** `FUN_005a70f0` (ChangeToRifleMode) moves the rifle node under the hand
   (D:L462214-462222). If the hand is a bone of the body's skinned mesh, `FUN_00338480` parks the weapon in the delayed
   list (`FUN_003381f0`, D:L235981-235984), which `FUN_00337f40` draws later through `FUN_003389c0` in the order nodes
   were added, unsorted (D:L235708-235756). Either way, the weapon's own pieces keep their node order.
5. **Children before a node's own visuals only under a skinned mesh.** `FUN_00338480` walks bone children first when
   the node's first visual is a skinned mesh (type 1, D:L235978-235998); bit 0 of node `+0x5f` marks such a node
   (D:L215531, D:L215695, D:L215720, D:L215740; recomputed D:L215489-215494). Nothing found shows a weapon node holding a
   type-1 visual (the port decodes weapon visuals as rigid chains).
6. **An instance keeps its model's child order.** AddChild appends (D:L215358-215359); `_Copy` copies children in source
   order (D:L215765-215788). (Research 101 A11: reCOM's AddChild inserts at the front; SOCOM II's appends.)

## 3. What the port does today (source inspection, `origin/agent/next` 6c830ba6b0)

- The pieces are **created** in node order: `scene/src/buildScene.ts` `flattenScene` (a node, then its children in
  stored order), `scene/src/weapon.ts` (visuals in index order, meshes in chain order), `viewer/src/loadMap.ts`, and
  `viewer/src/world.ts` `held` (one `Mesh` a part, no `renderOrder`).
- They are **drawn** in three.js's opaque order (`three/src/renderers/common/RenderList.js`): group order, `renderOrder`,
  then the clip-space z of each mesh's bounding-sphere centre, front to back, and only then creation order. Nothing in
  the viewer sets `sortObjects` or an opaque sort.
- So on a coplanar pair the port shows the piece whose **centre is farther** from the camera; the original shows the
  piece **stored later**. That is a parity difference for every model drawn as separate meshes, on every page and both
  renderers. On Frostfire's held weapons it is visible on the jackhammer (268 px, up to 33 levels, one view) and
  smaller on the IW80A2 and the AK-105 (R556, AWS SwiftShader WebGL2; a rendered browser run).
- An experiment of the CPU frame budget lane (the weapon fold, H4b; on the lane's review branch only, in neither
  `agent/next` nor the branch that carries this note) draws a weapon's pieces as one mesh in build order, which by this
  reading is the original's order: drawn unmerged but forced into build order, the pieces give 0 px against the fold on
  all 86 disc views (R557).

## 4. Not read, and what would settle each

| unread | what settles it |
|---|---|
| that the ZED loader builds a model's children in file order (in-memory order = file order is inferred) | the ZED node reader: that it calls AddChild in file order |
| which draw path the weapon takes (the hand a skinned-mesh bone, or a plain node) and the weapon visuals' type byte (visual `+4`) | one weapon's geometry file read through the repository's readers |
| the weapon textures' own TEST_1 (the cited value is the world's reset packet and other models') | the bind packets of the weapon textures in one map's texture archive |
| the running game | a GS dump of one held weapon (the jackhammer) on the emulator: the order of its submits and the Z of a coplanar pair -- **proven** |

## 5. What follows

A LATER row (simulation track: what the game draws), **after v0.4.40**: "opaque pieces of a model draw in the model's
stored order" -- every model, every page, both renderers, its own red-first test and review. The weapon fold (H4b) lands
with that fix, not before it, so the folded and unfolded paths draw the same picture. The thermal scope's ruling
(R508 (2), kit nodes unslotted) was made against the port's own picture; it goes back to the owner with this evidence.

## 6. Readings

| name | what stands in | what settles it | status |
|---|---|---|---|
| `HELD_ORDER_OWN_MODEL_READING` | viewer `bodyNodeOrder.ts` (XBOX-PERF piece 1, 2026-12-12): a held weapon's opaque pieces sort as their own model -- at the weapon group's depth, by stored index (section 2.1-2.4), never interleaved with another root -- and nothing places the weapon in its holder's body's order (section 2.4: the delayed list or the bone children; section 4, row 2, unread). Left untagged and unmerged: the thermal scope by the owner's ruling R508 (2) ("the thermal scope's kit nodes stay unslotted, the scope exact"); the silencer by the controller's choice for this head, carried from the prior work's last state (R508 (2) does not name it) -- the alternative, tagged and its own run (stored order, the reading of section 2.4; the earlier review measured 2 pixels at its seam), is logged for the owner. For both, among themselves their pieces keep three's own order as on the base; against the rest of their weapon the order is mixed (three's depth key for the kit piece, its own centre, against the weapon group's depth for the tagged rest), neither the base's order nor stored order -- measured 0 differing pixels in the views of e2e/heldOrder.spec.ts of every weapon that carries one (a rendered run). A piece whose material can blend (either spec's blend not 'none', `heldCanBlend`) is untagged too (section 2.2: translucent visuals go to the alpha list); an opaque piece refused for a merge for any other reason (a mip chain, min != mag) stays tagged | a GS dump of a held weapon drawn with its body (section 4, last row): the order of the weapon's submits against the body's | reading, pending review |
