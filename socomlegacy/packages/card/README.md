# @s2u/card

The memory card, simulated in the browser's storage. The page has no PS2 card, so this package keeps two virtual slots
as JSON records in a key-value `Storage`, answers the game's card commands over them with the result codes and
free-space arithmetic of the desktop recompilation's card stub (`MemoryCard.cpp`, cited in the files), and holds the
two things the online path saves there: the persona records and the network configuration. It knows nothing of the
PS2's card byte formats. It imports no other package and names no browser global: a `Storage`, an `IDBFactory` or a
`StorageManager` comes in as a parameter.

## Where to start reading
`src/index.ts` is the one export; its header says what each part is for. Follow a save from the game's call to storage:

1. `src/cardSlots.ts` -- `CardSlots` and `CardSlot`: one record per slot under `CARD_SLOT_KEYS`, its files and folders
   with the original's nominal sizes counted in clusters (`clustersFor`, `CARD_TOTAL_CLUSTERS`), and a revision that
   refuses another tab's stale save. Every operation reads the record afresh; nothing is cached.
2. `src/libmc.ts` -- `Libmc`: the card commands (GetInfo, Open, Read, Write, Mkdir, GetDir, Delete, Format ...) over
   those slots, with `MC_RESULT`'s codes. Port 0 is slot 1, port 1 is slot 2.
3. `src/persona.ts` -- `PersonaCard`: the persona records saved and loaded through `Libmc` in the original's command
   order. The password is kept as its length only, never the password.
4. `src/netcnf.ts` -- the saved network configuration: `ensureNetCnf` writes it, `netCnfOpen` reads the rows back.

## The files that matter most
- `src/store.ts` -- `ByteStore`, the storage interface, with `MemoryStore`, `StoreError` and the failure kinds
  (`quota`, `unavailable`, `failed`) every other file reports with.
- `src/settings.ts` -- `Settings`: the page's own guarded settings on the browser's storage. A read that throws reads
  as nothing there; a write that throws is reported and returned, never silent.
- `src/migrate.ts` -- `migrateOnce` and `migrateOnceSync`: an old storage key moved to its new home once, the old key
  left in place. `CardExtStore` is the store a migration writes on the card.
- `src/idbStore.ts` -- `IdbStore`, an IndexedDB `ByteStore`. Built and tested, but the card does not use it.

## What depends on it

Only `@s2u/viewer` imports it in source: the viewer passes the real `localStorage` and draws the screens. One test in
`@s2u/ui` and several in `socomlegacy/tools` use it. Nothing on the server side imports it.

## Tests

From `socomlegacy/`: `npx vitest run packages/card/`, or one file, `npx vitest run packages/card/test/libmc.test.ts`.
No test here needs game data: every test runs on any machine, over an in-memory stand-in for the storage.
`test/storeContract.ts`, `test/mcReplay.ts` and `test/personaReference.ts` are shared helpers, not suites. Files share
a module graph per worker (`vitest.config.ts`): keep no shared state.

## What not to touch
- The stored shapes are players' saved data: `CARD_SLOT_KEYS`, the `CardSlotV1` record, the persona file's JSON.
  Changing a key or a field loses or misreads what a browser already holds.
- Never store a password or a sign-in token on the card. `src/persona.ts` keeps the length for the masked row only.
- Keep it free of browser globals and of `@s2u/viewer`: `tools/test/packageBoundaries.test.ts` refuses both, and
  `test/headless.test.ts` loads the index under Node with no DOM.
- Do not import `tools/cardFile.ts` (the reader of a game-written save, a dev tool) from this or any package.
- Sizes, result codes and command order cite the original, the desktop's stub or a research note. Do not tune one; a
  new `*_READING` or `*_PLACEHOLDER` must be listed in its research note, or `tools/test/placeholderLedger.test.ts`
  fails.
