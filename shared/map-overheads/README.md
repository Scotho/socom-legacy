# Map overheads -- one picture of each map from straight above

One picture per first-release map, drawn from straight above with an orthographic camera, for the launcher's match
report: its kill map plots each kill and death on it (LUI-19, the plan
`socomlegacy/docs/plans/2026-12-09-launcher-submenus.md`, LUI.R8). Each map has three things here:

- `<map>.png` -- the picture (`MP2.png`), named by the map's stem as the recordings and central name it;
- `<map>.json` -- its projection: the world rectangle it covers, its scale, its size, the camera, the build it was drawn
  at, and the picture's bytes and sha256;
- `manifest.json` -- every picture written, with its sha256, as `shared/map-stills/manifest.json` lists the stills.

## The exception

**These pictures are game data.** Each one is rendered from the disc -- the map's own geometry and textures, read
through the repository's readers -- so it is held to the rules for disc data: RS.R8 for what git may hold, OT.R34
for what a build may host ("a build hosts no game data" but the owner's named exceptions).

They are kept in git, and may be served where a plan says, as **an exception the owner named under OT.R34, like the
leaderboard's map stills** (`shared/map-stills`, LCM.R6):

- LUI.R8 (2026-12-09, the owner in the frontend seat), verbatim: "an exception for the map overhead pictures, liike
  the leaderboard."
- 2026-12-09, the owner on his release board, his choice verbatim: **"Grant the exception and build it"** (the
  question: the map overhead pictures in the launcher).

The exception covers these overhead pictures and their JSON only. Like the stills they are **not** a build asset by
default: a build ships them only where the launcher plan (LUI-19) or a later plan says. Like the stills' PNGs they are
left out of the public export (H439's default for game imagery) -- `workflow/public-export.json` names the stills'
pattern; these need the same line (`shared/map-overheads/*.png`), the controller's to add. Their JSON, this README and
the manifest are our own text.

## How they are made

On a box that holds the disc -- never the hub; a browser run, so it waits for the host lock where there is one --
from `socomlegacy/`:

```
SOCOM_DISC=<the disc's directory, holding RUN/> npx tsx tools/map-overheads.ts
SOCOM_ISO=<the disc image> npx tsx tools/map-overheads.ts          (the same, from the image)
npx tsx tools/map-overheads.ts --list                              (the maps it draws; no disc needed)
npx tsx tools/map-overheads.ts --maps MP2,MP8                       (only these; the manifest keeps the others)
```

With no disc it refuses (exit 2) and writes nothing. It draws `@s2u/ui` `FIRST_RELEASE_MAPS`, the one list CREATE GAME
offers. It starts its own Vite server (port 5303 by default, `--port` to move it; the owner's ports are refused) and
Playwright's Chromium (the e2e renderer, `S2U_E2E_RENDERER`), loads each map with `loadMap` and builds it with
`buildWorld` as the test room does, draws it with the viewer's `createRenderer`, and screenshots the canvas at a device
scale of 1 so the PNG is the drawing buffer pixel for pixel. The tool is `socomlegacy/tools/map-overheads.ts`, its page
side `socomlegacy/tools/mapOverheadScene.ts`, the projection `socomlegacy/tools/mapOverheadProjection.ts`.

**Size policy.** The long side is 1024 pixels (`OVERHEAD_LONG_SIDE_ADAPTATION`); a picture over 4 MiB is refused for
its map and not written (`OVERHEAD_MAX_BYTES_ADAPTATION`). Sixteen maps at about 1-2 MiB each; the stills' 22 are about
13 MiB.

## The projection (each `<map>.json`)

Read it with `readOverheadRecord` (`socomlegacy/tools/mapOverheadProjection.ts`), which checks the record's format,
version and that its size agrees with its bounds and scale. Then:

- The picture looks down the world's -y. **World +x runs right, world +z runs down**; one scale on both axes. (No
  compass is claimed: which way is north on a map is not read here.)
- Pixel coordinates are continuous from the picture's top-left corner: `u = (x - bounds.minX) / unitsPerPixel`,
  `v = (z - bounds.minZ) / unitsPerPixel` (`worldToPixel`); the inverse is `pixelToWorld`. Pixel `(i, j)` covers
  `[i, i + 1) x [j, j + 1)`; `pixelOf` gives the pixel a world point lands on (null off the picture), `pixelCentre`
  the world point at a pixel's centre. A world point lands on its pixel and back within one pixel (the unit tests
  `socomlegacy/tools/test/mapOverheadProjection.test.ts`).
- `bounds` is the map's collision hull (`hull`: the walk's own `GroundData` points, where every body stands) centred,
  with a 16-pixel margin round it (`OVERHEAD_MARGIN_PX_ADAPTATION`), widened on its short side to whole pixels.
- `camera` is the orthographic camera that drew it; `clip` the world heights of its two clip planes.
- `build` is the repository commit it was drawn at (`sourceModified` true when the sources differed from it); `bytes`
  and `sha256` are the PNG's.
- A y coordinate does not change where a point lands: a kill on a roof and one on the floor under it land on the same
  pixel.

## What straight above shows -- an adaptation

The original has no overhead picture of a map; what this one shows is our choice, the simplest honest one, and a
browser adaptation that changes nothing the game draws:

- **Everything the map builds is drawn**: every world and prop draw of `buildWorld`, the map's own light rig, at the
  disc's poses (billboards are not turned to the camera). **Roofs are kept**: an interior under a roof is hidden by it,
  as the map is built.
- **No fog** (from straight above it would wash the whole map out), no bodies, effects or HUD.
- **The clip planes** sit 16 world units above the collision hull's top and below its bottom
  (`OVERHEAD_CLIP_CLEARANCE_ADAPTATION`): the sky dome above the map and anything under its floor are cut away; so is
  any drawn part higher than the hull's top by more than that.
- The background is black where nothing is drawn.

**What a first render must be checked for**, map by map, before its picture is committed:

1. The sky is gone: no sky dome or cloud layer over the map (raise nothing; if a sky part shows, it sits inside the
   hull's height and needs its own rule).
2. Nothing the map needs is cut: a tall roof, tower, crane or tree top that stands above the hull's top by more than
   the clearance shows as a hole.
3. Roofs over interiors: kills inside a building land on its roof. Whether a map whose fights are mostly indoors needs
   its roofs hidden is the owner's call (not done here).
4. The far LOD copies: the camera stands above the map, so each LOD pair draws the copy for its range from there; check
   no prop is missing or coarse where it matters.
5. Billboards (trees, flares) drawn at their disc pose: a flat quad seen edge-on from above may vanish.
6. The lighting: the map's own rig, no fog; a night map is dark by design.
7. The picture's orientation against the test room: walk +x and +z there (its fly camera's pose readout) and check
   the same landmark moves right and down here, and that the picture is not mirrored.
8. The size and bytes in the JSON match the PNG, and the PNG is under the cap.
