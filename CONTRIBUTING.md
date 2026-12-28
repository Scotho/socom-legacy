# Contributing to SOCOM Legacy

**Only want to report a bug?** Use the [bug form](https://github.com/Scotho/socom-legacy/issues/new/choose). You don't need
the rest of this page.

SOCOM Legacy ports SOCOM U.S. Navy SEALs II to the browser one to one. Parity with the original is the bar, and
validation is how sure we are of it. This page is what a contributor needs; the first rule decides most reviews.

## Where to send a change

A pull request to this repository, from your fork; one feature or fix per pull request. **Base
it on the latest release tag**: the newest `v*` tag (the first line of `git tag --sort=-v:refname`), not `main`, which can sit
ahead of the tag after a merged pull request. If a release lands while yours is open, rebase onto the new tag
before the review, so the review reads your change against the code it will land on. Questions before you start, or
an area you want to work on: ask on [Discord](https://discord.gg/RrtTEdvECV).

## The parity rule

The whole rule is [`socomlegacy/docs/MISSION.md#the-parity-rule`](socomlegacy/docs/MISSION.md#the-parity-rule). In short:

- **The original is the specification.** Nothing is invented, tuned by feel or "improved"; if the original does it,
  the port does it, quirks included.
- **Every value and behaviour in the game's own path names its source**: the disc's data through the repository's
  readers (the file and the field); the game's code cited as `FUN_<addr>` and `D:L<line>` of your own decompilation
  of your own disc -- **cited, never pasted**; or a capture or trace of the original running. "Copied from a disc
  map" is a fine source, but show it: read it through the repository's readers in a test, don't paste the numbers.
- **An unknown is named, never guessed**: a `*_READING` or `*_PLACEHOLDER` constant, listed in its research note
  (`socomlegacy/docs/research/`). The placeholder ledger that refuses an unlisted name runs in the working repository
  when your pull request is imported, so list every name you add.
- **Say how sure you are**: **proven** (measured against the original running), **reading** (transcribed from the
  code or the disc, re-read by a reviewer) or **placeholder** (not read yet), for each value you add.
- **A browser adaptation** with no original (keyboard, mouse, touch, an editor, a developer switch) is labelled as one
  and never changes what the game does. A preference the original does not support goes in the pull request for the
  maintainers, not into the code.

## The Forge

The Forge's interface belongs to one contributor: editor keys, docks, tabs, gizmos and looks are theirs to shape (ask on
[Discord](https://discord.gg/RrtTEdvECV)), and a change there is reviewed as an adaptation. What a placed object
does in Play -- a door, a spawn, an objective, a rule -- is game behaviour under the parity rule, with its source.

## Local setup

The [setup guide](socomlegacy/docs/SETUP.md) covers the client, Central, Host and Match. For a multiplayer change,
include the mode you ran, what each player saw and any checks you skipped.

## Quick checks while you work

From `socomlegacy/`, cheapest first; none of them needs a disc (a test that needs one skips and says so):

| Command | What it runs |
|---|---|
| `npx vitest run packages/scene/test/weapons.test.ts` | one test file |
| `npx vitest run --project @s2u/gs` | one package's tests (its package.json name) |
| `npx tsc --noEmit -p tools` | one part's typecheck |

The whole of it is `npm run typecheck`, `npm test` and `npm run build` from the root. With no disc the
disc-backed tests skip and say so; a skip is never a pass.

On a smaller or busy PC, `npm test` can end with `Timeout calling "onTaskUpdate"`. That's an error of the test runner, not a failing
test: the summary lists it as an error and doesn't count it under the failed tests. The run isn't complete, though: the last three
test files and the `shared` tests may not have started. Run them from the root:

```bash
npm test -w @s2u/socomlegacy -- packages/match/test/blastBroadPhaseBench.devdisc.test.ts packages/match/test/replaySweepBound.test.ts packages/viewer/test/console/unifiedController.test.ts
npm test -w shared
```

Central's own tests aren't in this repository yet. We run Central's tests after a contribution is merged here and before it goes into a release: see
[the note](NOTE.md).

## What review checks

- `npm run typecheck` clean, and `npm test` and `npm run build` green **on the final commit** of the pull request,
  not an earlier one -- paste the runs; a skipped test is said, never a pass. The browser specs cannot be run from
  this repository (it carries only some of the specs, and not their main Playwright configuration): the maintainers run them when your
  pull request is imported.
- A failing test first: the red run and the green run in the description.
- No `any`. Forge tests that mount the real page take a 90 s timeout (their cold import is slow).
- A test that pins source text sits beside the code it pins, and moves with it.
- Every new value with its citation and level.
- The tests a feature needs: a round trip (save, load, equal) for every new layout field; the online path's refusals
  for anything a client sends; and "a disc map plays exactly as before" for anything that touches a map's load or Play.

## How a pull request lands

This repository is published from the project's private working repository, one release at a time. Your pull request
is reviewed here and merged once accepted. It is then imported onto a private branch with your authorship
intact (a pull request that holds merge commits comes in as one commit; each commit gains an `Imported-From: <repo> <sha>` trailer), checked with the project's hosted services
and landed after the full typecheck, tests, build and browser specs. Maintainers add any fixes under their own
names. The next release brings the final version back here.

## Never in a pull request

A file of the disc, an extracted map, game data of any kind, a capture, decompiled text, pack art (HD textures,
models, sounds from a pack), a credential, a token, a key, an environment file, or personal data (a home path, an
e-mail address). Code from elsewhere only from licence-compatible projects (GPL-3.0, LGPL, permissive), with its
credit and notice kept.

## Your first contribution

Follow the README's Quickstart, load your disc, then open `http://localhost:5173/testroom?mode=play` to walk any
map alone and see it under its diagnostic views. Then pick an open issue, or a `_PLACEHOLDER` in an area you like: its
research note says what is known and what would settle it. Read the value from the original, write the test that
fails with today's value, make the change with its citation, and open the pull request; the template asks for the
source, the level and the runs. Stuck? Ask on [Discord](https://discord.gg/RrtTEdvECV).

## Licence

Contributions are accepted under GPL-3.0 ([`LICENSE`](LICENSE)). Everyone here follows the
[code of conduct](CODE_OF_CONDUCT.md).
