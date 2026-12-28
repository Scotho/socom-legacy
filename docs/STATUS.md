# Where SOCOM Legacy stands

[Back to the README](../README.md)

As of v0.4.46:

- **Maps:** 18 of the 22 multiplayer maps on the disc can be played online. Not in yet: Bitter Jungle, Blood Lake,
  Enowapi and Guidance. Abandoned and Rat's Nest can also be played by day.
- **Modes:** each map with its own mission, or as a respawn match. Respawn on every map is our own addition; the original
  had it on Suppression maps only.
- **The r0004 patch**, a later online update of the original: we compared its code with the first release, function by
  function. At least 279 of the changes are ones a player can notice and that apply here. Of those 279, 204 are in, 49 are
  partly in, 23 are still missing, and 3 we can't judge yet. We leave 9 more out on purpose. One change can be a whole
  rule or a single number, so this isn't a share of the features.
- **Not in yet:** playing the campaign, and languages other than US English.
- **How sure we are:** most of this is read from the game's code and data and held by tests. Only part of it has been
  measured against the original running.
- **What is public:** about 96 % of our own source code, not counting tests, is in this repository. Staff tools and anti-cheat stay private.

## The Forge and Mods today

Open any multiplayer or campaign map, place props, set the time of day and the fog, and play it with friends. You can
also reshape its geometry; such a map plays on your own machine only. Every player can bring in GLB models as part of a
custom map, added through Mods. They play on your own machine, not online yet.

## Current focus

Multiplayer comes first: SOCOM II online, played on our own servers and the community's hosts. What the team is on
right now:

- **The online servers:** ours and the community's, steady under full lobbies and reaching more regions.
- **The r0004 patch:** our reference for gameplay and the front end. The changes still missing come in one at a time.
- **Netcode stability:** rounds that hold together on real connections, from the briefing room to the last kill.
- **Performance optimization:** a steady frame on ordinary GPUs, then the HD packs switched on.
- **Finishing the maps:** the last four of the 22, and on every map its objectives, its moving parts, its effects.
