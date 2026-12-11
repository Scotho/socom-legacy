// test/scoreboardLateSeat.test.ts -- SCOREBOARD-LATE-SEAT (simulation track: what the game draws; reading, pending review).
// The original's boards list actors: the SELECT board's `GetTeamMembers` (`FUN_0022de60` D:L80575-80625; research 179
// §6.13, research 87 §12) and the round lists' blocks (research 216 §8). A late console has no actor on any other console
// until its own load (`LATE_SEAT_ACTOR_READING`, LATER 85), so a late joiner still in the game lobby or loading has no
// row. The room marks that seat's row (`ScoreRow.awaitingLoad`, match `roomScoreLateSeat.test.ts`); the page hands the row
// on whole and the boards leave it out until the mark goes at its load.
import { describe, expect, it } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import type { WebSocketLike } from '../src/net/client';
import { PROTOCOL_VERSION, type ScoreRow, type ServerEvent } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { RemotePlayers } from '../src/remotePlayers';
import { roundScreenAt, type RoundPresentation } from '../src/roundPresentation';
import { scoreboardLayout, type ScoreRowInfo } from '../src/scoreboard';
import type { WalkMode } from '../src/walk';

const PS2 = { width: 640, height: 448 };
const SIZES: Record<string, { width: number; height: number }> = {
  'newweapnbkrnd.tif': { width: 128, height: 64 }, 'font_text_01.tif': { width: 512, height: 128 }, white: { width: 1, height: 1 },
};

const row = (id: number, name: string, team: ScoreRow['team'], score: number, extra: Partial<ScoreRow> = {}): ScoreRow =>
  ({ id, name, team, kills: score / 10, deaths: 0, score, alive: true, ping: 40, ...extra });
const KILO = row(1, 'Kilo', 'seal', 20), LIMA = row(2, 'Lima', 'terrorist', 10);
/** The late joiner: a SEAL row whose console is still in the game lobby, and a Terrorist one. */
const MIKE = row(3, 'Mike', 'seal', 0, { awaitingLoad: true }), NOVA = row(4, 'Nova', 'terrorist', 0, { awaitingLoad: true });
const info = (rows: ScoreRow[]): ScoreRowInfo[] => rows.map((r) => ({ ...r, self: r.id === 1 }));
const board = (rows: ScoreRowInfo[]) => scoreboardLayout(PS2, { player: 'Kilo', game: 'CROSSROADS', type: 'DEMOLITION', rows }, SIZES);
const unmarked = (r: ScoreRow): ScoreRow => { const { awaitingLoad: _, ...rest } = r; return rest; };

/** A live page over a fake socket: the rows its HUD is handed at each `score` (as `clanTagRound.test.ts`'s). */
function page(): { server: (ev: ServerEvent) => void; rows: () => ScoreRowInfo[] | null } {
  let handed: ScoreRowInfo[] | null = null;
  const hud: NetPageDeps['hud'] = {
    postMessage: () => undefined, setTimer: () => undefined, setHealth: () => undefined,
    setScoreRows: (rows) => { handed = rows; }, setRoundScreen: () => undefined, startRound: () => undefined,
  };
  const remote = {
    setTeam: () => undefined, setType: () => undefined, setKit: () => undefined, forget: () => undefined, died: () => undefined,
    hydrateCorpse: () => undefined, markGhost: () => undefined, clear: () => undefined, frame: () => undefined,
    setEscortee: () => undefined, setOpacity: () => undefined, feet: () => null, playerType: () => 0,
  } as unknown as RemotePlayers;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', setFlinchPose: () => undefined,
    feet: () => [0, 0, 0],
  } as unknown as WalkMode;
  let socket: WebSocketLike | null = null;
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    newRound: () => undefined, roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => { socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike; return socket; },
  };
  new NetPage(deps, 'ws://test/ws', 'MP72', 'Kilo', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  server({
    type: 'welcome', id: 1, version: PROTOCOL_VERSION, map: 'MP72', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Kilo',
    players: [{ id: 2, name: 'Lima', team: 'terrorist' }], rules: 'classic', round: 1, rounds: 2, ghost: false, epoch: 0,
    env: { revision: 0, epoch: 0, states: [] },
  } as ServerEvent);
  return { server, rows: () => handed };
}
const score = (rows: ScoreRow[]): ServerEvent => ({ type: 'score', rows, timeLeft: 100, spectators: [], wins: { seal: 0, terrorist: 0 } });

describe('SCOREBOARD-LATE-SEAT: a late joiner not yet in the game has no row on the boards', () => {
  it('the SELECT board: a marked row leaves no trace, on either side; the same row unmarked is drawn', () => {
    const without = board(info([KILO, LIMA]));
    expect(board(info([KILO, LIMA, MIKE, NOVA])), 'the marked rows: the board of the two in the game').toEqual(without);
    expect(board(info([KILO, LIMA, unmarked(MIKE)])), 'loaded, the same row is listed').not.toEqual(without);
  });

  it("the page hands the room's mark to the HUD whole, and the board it draws from the handed rows leaves the row out", () => {
    const p = page();
    p.server(score([KILO, LIMA, MIKE]));
    expect(p.rows()?.find((r) => r.id === 3)?.awaitingLoad, 'the mark reaches the HUD').toBe(true);
    expect(board(p.rows()!)).toEqual(board(info([KILO, LIMA])));
    p.server(score([KILO, LIMA, unmarked(MIKE)]));                // its `loaded`: the room's next score drops the mark
    expect(board(p.rows()!)).toEqual(board(info([KILO, LIMA, unmarked(MIKE)])));
    expect(board(p.rows()!)).not.toEqual(board(info([KILO, LIMA])));
  });

  it("the page's own row is listed though the room's last score still marks it: its load came before the room's next score", () => {
    const own = (rows: ScoreRow[]): ScoreRowInfo[] => rows.map((r) => ({ ...r, self: r.id === 3 }));
    expect(board(own([KILO, LIMA, MIKE]))).toEqual(board(own([KILO, LIMA, unmarked(MIKE)])));
    const screens: RoundPresentation = { start: 0, list: [{ screen: 'roundComplete', seconds: 5 }], winner: 'seal', wins: { seal: 1, terrorist: 0 } };
    expect(roundScreenAt(screens, 1, [KILO, LIMA, MIKE, NOVA], 3, 30)!.rows.map((r) => r.id)).toEqual([1, 2, 3]);
  });

  for (const kind of ['roundComplete', 'finalRound', 'gameComplete'] as const) {
    it(`${kind}: the round's lists leave the marked rows out`, () => {
      const screens: RoundPresentation = { start: 0, list: [{ screen: kind, seconds: 10 }], winner: 'seal', wins: { seal: 1, terrorist: 0 } };
      const screen = roundScreenAt(screens, 1, [KILO, LIMA, MIKE, NOVA], 1, 30);
      expect(screen?.kind).toBe(kind);
      expect(screen!.rows.map((r) => r.id)).toEqual([1, 2]);
      expect(roundScreenAt(screens, 1, [KILO, LIMA, unmarked(MIKE)], 1, 30)!.rows.map((r) => r.id), 'loaded: listed').toEqual([1, 2, 3]);
    });
  }
});
