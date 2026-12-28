# @s2u/host

The supervisor a game host runs: one Node process that keeps a control link open to central, starts one match process
for each game central places on it, and puts one public listener, the door, in front of them. It is a service of this
project with no counterpart in the original game, and it changes nothing the game does (the product track). It has no
`index.ts` and no package exports: it is run, not imported. It imports the sources of `@s2u/match`
(`../../match/src/...`) and a little of `@s2u/archive`, declares neither, and imports nothing of central's.

## Where to start reading
`src/hostMain.ts` is the process's shared body; its header lists the commands and the trusted tier's main environment
variables. The file that is started hands it its edition's parts (`src/edition.ts`); `src/publicMain.ts` is the public one.
`HOST_TIER` is not in it: `community` selects the other tier, whose variables `src/community.ts` reads. The door's own
are read by `doorEnv` in `src/door.ts`. Follow a placed game:

1. `src/hostMain.ts` -- refuses a bad start (exit 2), else calls `startSupervisor`; or runs `keygen`, `results`, `notice`.
2. `src/supervisor.ts` -- the supervisor: it owns the link, the door and the table of match processes, and answers
   central's `place`. Its header lists each refusal and what happens when a process ends.
3. `src/link.ts` -- the control link: `HostLink`, a state machine with no socket in it; `connectHostLink`, the adapter.
4. `src/games.ts` -- `forkMatch` starts a match process (`entriesFor`: the edition's own entry); `childEnv` is the restricted environment
   it gets. The pipe's messages are `@s2u/match`'s `src/pipe.ts`, imported.
5. `src/door.ts` -- the door: a page's socket at `/g/<gameId>` is spliced to that game's process on the loopback.
   It also serves `/health`, `/metrics`, `/ping` and the kept replays. `src/doorAddress.ts` reads the client's address.

## The files that matter most
- `src/keys.ts` -- `NodeKey`, the host's Ed25519 key pair: it signs the hello and the results.
- `src/outbox.ts` -- the results outbox: every round result is kept on disk until central acknowledges it.
- `src/discDigest.ts` -- the SHA-256 of each disc file the match server reads, reported so central can compare.
- `src/keysDocument.ts`, `src/forgeLayout.ts` -- what the host fetches from central: the token keys, a forge layout.
- `src/replays.ts` -- the kept replays and their retention. `src/navigation.ts` -- builds the bots' navigation graph.
- `src/watchdog.ts` -- asks each match process's `/health` and reports a hung one; it never ends a process.
- `src/tunnelReady.ts`, `src/community.ts` -- the tunnel guard; the community tier's checks. `src/cli/` -- commands.

## What depends on it

No source imports it. `tools/local-stack.ts` runs `src/publicMain.ts` on your machine. The other end of the link is
`packages/central/src/controlLink.ts`.

## Tests

From `socomlegacy/`: `npx vitest run packages/host/`, or one file, `npx vitest run packages/host/test/link.test.ts`.
The tests start real child processes and loopback servers (`test/helpers/`), so the suite takes minutes, not seconds.
No test needs game data. Run it as an ordinary user: the tests assume the runner is not root, and as root some skip
and some fail. Others skip without POSIX `bash`, `flock` or `perl`, or on Windows: a skip is not a pass.

## What not to touch
- The wire is written twice: `CONTROL_PROTOCOL_VERSION` and the link's other constants are repeated in central, and
  central's `test/controlLink.test.ts` and `test/hostConstants.test.ts` pin them equal. Change both ends together.
- Keep `export const CONTROL_PROTOCOL_VERSION = <n>;` on one line in that form: the release script reads it with `sed`.
- The private key is never logged, never handed to a child process and never in git or a fixture.
- The outbox and aside files are data on a running host: a change must still read what an older supervisor wrote.
- `childEnv` copies the environment to a match process minus the host's own variables. Do not widen it.
- The door's address rule, the key and the outbox fall in AGENTS.md's guarded classes ("How to work", 8).
