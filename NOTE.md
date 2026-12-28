# A note on Central's tests

Central is the service that signs players in, lists the briefing rooms, places games and records results. The source
of its public version is here, in [`socomlegacy/packages/central`](socomlegacy/packages/central). **Its own tests aren't in this repository yet.
They will follow.** Some tests of the match server and the host use the same helpers, so they are missing for now too.

Until then:

- You can change Central and send a pull request like any other. Say what you tried and what you saw.
- We run Central's tests after a contribution is merged here and before it goes into a release.
- `npm run typecheck`, `npm test` and `npm run build` still work here. A green `npm test` doesn't cover Central.

Some notes are shortened and some tests aren't published.

Questions? Ask on [Discord](https://discord.gg/RrtTEdvECV).
