// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mapDisplayName } from '@s2u/archive/mapNames';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { gameDetail, gameRowOf } from '../../src/console/adapters/lobbies';
import { liveRooms } from '../../src/console/adapters/rooms';
import { drawerHtml } from '../../src/console/render/rooms';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, type Adapters } from '../../src/console/state';
import { gameListOf } from '../../src/briefingRoomHost';
import { fetchLobbySource, lobbyViewOf, membersOf } from '../../src/modern/lobbies/data';
import { channelListOf } from '../../src/worldOfSocomHost';
import { createSelection } from '../../src/modern/lobbies/selection';
import { BASE, fakeFetch, fakeLauncher, fakeSession, game, room, signedInRoutes, type Answer } from '../modern/lobbies/fixtures';
import { mountShell } from './shell';

/**
 * LATER 1799 (b) (REPLAY-MAP-VARIANT's live half; a browser adaptation: the original has no Day maps): a game on a Day
 * variant is named by its variant wherever the lobby list shows its map -- the data's `LobbyGame.variant` (the members
 * route's `variant`), the console's row, its aria-label, the drawer's Map fact and the picture's alt, and the lobby
 * screen's game row and its detail -- by `@s2u/archive`'s `variantTitle`; a plain or Night room keeps the plain name and
 * never reads "(Day)". Generated values only.
 */
let page: ConsolePage | null = null;
beforeEach(() => { vi.useFakeTimers(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; vi.useRealTimers(); });
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(10); };

/** The four rooms the owner named (each map Day and plain) and a Night word on a pair off the table. */
const CASES: { name: string; level: number; variant: 'day' | 'night' | 'xmas' | undefined; label: string }[] = [
  { name: 'Frostroads', level: 72, variant: 'xmas', label: 'Frostroads' },
  { name: 'Crossroads', level: 72, variant: undefined, label: 'Crossroads' },
  { name: "Rat's Nest (Day)", level: 8, variant: 'day', label: "Rat's Nest (Day)" },
  { name: "Rat's Nest (plain: the night map)", level: 8, variant: undefined, label: mapDisplayName(8) },
  { name: 'Abandoned (Day)', level: 5, variant: 'day', label: 'Abandoned (Day)' },
  { name: 'Abandoned (plain: the night map)', level: 5, variant: undefined, label: mapDisplayName(5) },
  { name: 'Abandoned (a Night word off the table)', level: 5, variant: 'night', label: mapDisplayName(5) },
];

/** A route's JSON body (`Answer` also holds 'reject' / 'hang'). */
function bodyOf(a: Answer | undefined): unknown {
  return typeof a === 'object' ? a.body : undefined;
}

/** A server whose list draws no room, so the game is a row of its own; the members route names its variant. */
function routes(level: number, variant: string | undefined) {
  const f = {
    channels: { entries: [{ ...room(101, 'Channel 2', 1), endOfList: true }] },
    games: { entries: [{ ...game(700, 'variant room', 100, 2, { level }), endOfList: true }] },
    members: { rooms: [], games: [{ mediusWorldId: 700, name: 'variant room', room: 100, ...(variant ? { variant } : {}), players: [{ name: 'Alpha' }] }] },
  };
  return signedInRoutes(f);
}

function boot(level: number, variant: string | undefined) {
  const f = fakeFetch(routes(level, variant));
  const session = fakeSession('signed-in');
  const rooms = liveRooms(document, () => { page?.render(); }, { source: fetchLobbySource(BASE, f.fetch), session, launcher: fakeLauncher('empty'), selection: createSelection() });
  const sample = sampleAdapters();
  const A: Adapters = { ...sample, data: 'live', states: undefined, rooms, session: { ...sample.session, signedIn: () => true } };
  page = bootConsole(document, window, A, { keymap: true });
  page.ctl.press('right');
  page.ctl.press('cross');
  return { A, ctl: page.ctl, rooms };
}

describe("LATER 1799 (b): the lobby data carries the members route's variant", () => {
  for (const c of CASES) {
    it(`${c.name}: LobbyGame.variant is ${c.variant ?? 'absent'}`, () => {
      const f = routes(c.level, c.variant);
      const v = lobbyViewOf(channelListOf(bodyOf(f['/lobby/channel-list'])), gameListOf(bodyOf(f['/lobby/game-list'])), membersOf(bodyOf(f['/modern/lobby-members'])));
      const g = v.games.find((x) => x.id === 700)!;
      if (c.variant) expect(g.variant).toBe(c.variant);
      else expect(g).not.toHaveProperty('variant');
    });
  }
  it('a variant that is not a word the server says is dropped, never carried to a name', () => {
    const f = routes(5, 'dusk');
    const v = lobbyViewOf(channelListOf(bodyOf(f['/lobby/channel-list'])), gameListOf(bodyOf(f['/lobby/game-list'])), membersOf(bodyOf(f['/modern/lobby-members'])));
    expect(v.games.find((x) => x.id === 700)!).not.toHaveProperty('variant');
  });
});

describe("LATER 1799 (b): the console's rooms list names a Day room's variant", () => {
  for (const c of CASES) {
    it(`${c.name}: the row's aria-label, the drawer's Map fact and the picture's alt read "${c.label}"`, async () => {
      const { A, ctl, rooms } = boot(c.level, c.variant);
      await flush();
      const row = document.querySelector('#stage .cx-room[data-fk="room-game:700"]')!;
      expect(row).not.toBeNull();
      expect(row.getAttribute('aria-label')).toContain(`, ${c.label}, `);
      ctl.press('down');
      const dts = [...document.querySelectorAll('#stage .cx-facts dt')].map((e) => e.textContent);
      const dds = [...document.querySelectorAll('#stage .cx-facts dd')].map((e) => e.textContent!.trim());
      expect(dds[dts.indexOf('Map')]).toBe(c.label);
      const r = rooms.list().find((x) => x.id === 'game:700')!;
      const html = drawerHtml({ ...r, i: 0, art: 'blob:disc-picture' }, createState(A), { ...A, disc: { ...A.disc, state: () => 'ready' } });
      expect(html.replace(/&#39;|&#x27;|&apos;/g, "'")).toContain(`alt="${c.label}"`);
      if (!c.variant || c.variant === 'night') expect(row.getAttribute('aria-label')).not.toContain('(Day)');
    });
  }
});

describe("LATER 1799 (b): the lobby screen's game row and detail name a Day room's variant", () => {
  for (const c of CASES) {
    it(`${c.name}: the row's line and the detail's Map fact read "${c.label}"`, () => {
      const f = routes(c.level, c.variant);
      const view = lobbyViewOf(channelListOf(bodyOf(f['/lobby/channel-list'])), gameListOf(bodyOf(f['/lobby/game-list'])), membersOf(bodyOf(f['/modern/lobby-members'])));
      const g = view.games.find((x) => x.id === 700)!;
      expect(gameRowOf(g, null).sub.startsWith(`${c.label} · `)).toBe(true);
      const d = gameDetail(view, 700, null);
      expect(d.kind).toBe('ok');
      const lines = (d as unknown as { details: { kind: string; label?: string; value?: string }[] }).details;
      expect(lines.find((l) => l.label === 'Map')?.value).toBe(c.label);
    });
  }
});
