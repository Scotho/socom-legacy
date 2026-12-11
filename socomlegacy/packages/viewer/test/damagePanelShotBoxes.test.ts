import { describe, expect, it } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { DAMAGE_PANEL_COLOURS_ADAPTATION, DAMAGE_PANEL_WORDS_ADAPTATION, DAMAGE_POPOVER_ADAPTATION, damagePanelRows } from '../src/damagePanel';
import { Hud } from '../src/hud';
import { NetPage, type DamageReport, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import type { DamageShotWire, ScoreRow, ServerEvent } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { DamageBoardReport } from '../src/scoreboard';
import { SPECTATOR_LINES } from '../src/scoreboard';
import type { WalkMode } from '../src/walk';

/**
 * LATER 1915 (the owner's R239: "1 shot = 1 hit, and each bone box that shot hits still gets the damage detail breakdown
 * per bone box but the number of tracked hits only relates to each shot in the ui"; R240 (1): `hits` counts SHOTS on the
 * same wire field, `boxes` additive and optional at protocol 19). PRODUCT TRACK, part of `DAMAGE_REPORT_ADAPTATION` /
 * `DAMAGE_POPOVER_ADAPTATION` -- a browser adaptation, the original shows no damage numbers. The page keeps a shot's
 * `boxes` (`NetPage.damageReports`); the list draws a shot of many boxes as its own line (the no-part word, the shot's
 * DMG) with each box indented under it (the part, ` xN` for more than one, its DMG), a one-box shot as one line (its
 * count beside its part), and a shot without boxes -- an older room's, or a shot of one part once -- as today.
 */

function page() {
  let socket: WebSocketLike | null = null;
  const hud = new Hud();
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true,
    mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined,
    respawned: () => undefined, newRound: () => undefined,
    roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => {
      socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike;
      return socket;
    },
  };
  const net = new NetPage(deps, 'ws://test/ws', 'MP2', 'Tester', undefined, false, 'classic');
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  server({
    type: 'welcome', id: 1, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
  } as ServerEvent);
  const row = (id: number, name: string, team: 'seal' | 'terrorist'): ScoreRow => ({ id, name, team, kills: 0, deaths: 0, score: 0, alive: true, ping: 0 });
  server({ type: 'score', rows: [row(1, 'Tester', 'seal'), row(2, 'Bravo', 'terrorist'), row(3, 'Charlie', 'terrorist')], timeLeft: null, spectators: [], wins: { seal: 0, terrorist: 0 } });
  return { net, server };
}

const W = DAMAGE_PANEL_WORDS_ADAPTATION, P = DAMAGE_POPOVER_ADAPTATION, ink = DAMAGE_PANEL_COLOURS_ADAPTATION.ink;
const texts = (b: DamageBoardReport): string[][] => b.popover!.lines.map((l) => l.cells.map((c) => c.text));
const xs = (b: DamageBoardReport): number[] => b.popover!.lines.map((l) => l.cells[0]!.x);
/** A rifle round through the left arm and the trunk: one shot, two boxes. */
const limbTrunk: DamageShotWire = { part: null, dmg: 30, weapon: 'M4A1', boxes: [{ part: 2, dmg: 10 }, { part: 3, dmg: 20 }] };
/** A shotgun pull: four parts, two of them struck twice. */
const pull: DamageShotWire = { part: null, dmg: 26, weapon: '870', boxes: [{ part: 3, dmg: 6 }, { part: 0, dmg: 12, n: 2 }, { part: 2, dmg: 5, n: 2 }, { part: 4, dmg: 3 }] };
const plain = (part: number | null, dmg: number): DamageShotWire => ({ part, dmg, weapon: 'M4A1' });
const report = (hits: number, shots: DamageShotWire[]): DamageReport => ({
  round: 1, life: false, taken: [], dealt: [{ id: 3, name: 'Charlie', hits, health: shots.reduce((n, s) => n + s.dmg, 0), shots }],
});

describe('LATER 1915: the page keeps a shot\'s boxes (NetPage.damageReports)', () => {
  it('boxes reach the panel\'s line as the room sent them, copied; a shot without boxes leaves the key out', () => {
    const { net, server } = page();
    const shots = [limbTrunk, pull, plain(0, 8)];
    server({ type: 'damageReport', round: 1, taken: [{ from: 2, hits: 3, health: 64, shots }], dealt: [] });
    const r = net.damageReports().round!;
    expect(r.taken[0]!.shots).toEqual(shots);
    expect('boxes' in r.taken[0]!.shots![2]!).toBe(false);
    r.taken[0]!.shots![0]!.boxes![0]!.dmg = 0;                     // a copy: the page's report stays whole
    r.taken[0]!.shots![1]!.boxes!.length = 0;
    expect(net.damageReports().round!.taken[0]!.shots).toEqual(shots);
  });

  it('a box with an unknown key from a later room is not copied: part, dmg and n only', () => {
    const { net, server } = page();
    const odd = { part: null, dmg: 3, weapon: 'w', boxes: [{ part: 1, dmg: 1, n: 2, extra: 'x' }, { part: 2, dmg: 2 }] } as unknown as DamageShotWire;
    server({ type: 'damageReport', round: 1, taken: [{ from: 2, hits: 1, health: 3, shots: [odd] }], dealt: [] });
    expect(net.damageReports().round!.taken[0]!.shots![0]!.boxes).toEqual([{ part: 1, dmg: 1, n: 2 }, { part: 2, dmg: 2 }]);
  });
});

describe('LATER 1915: the list draws a shot\'s boxes under it (damagePanelRows)', () => {
  it('a shot of many boxes: its line (the no-part word, the shot\'s DMG), then each box indented, with its count past one', () => {
    const b = damagePanelRows(report(2, [limbTrunk, pull]), 0);
    expect(texts(b)).toEqual([
      [W.noPart, '30'], ['LEFT ARM', '10'], ['BODY', '20'],
      [W.noPart, '26'], ['BODY', '6'], ['HEAD x2', '12'], ['LEFT ARM x2', '5'], ['RIGHT LEG', '3'],
    ]);
    const indented = xs(b).filter((x) => x !== SPECTATOR_LINES.x);
    expect(indented).toHaveLength(6);
    expect(new Set(indented).size).toBe(1);
    expect(indented[0]!).toBeGreaterThan(SPECTATOR_LINES.x);
    for (const l of b.popover!.lines) {
      expect(l.cells[1]!).toMatchObject({ x: P.dmgRight, align: 'right', rgba: ink });
      expect(l.cells[0]!).toMatchObject({ align: 'left', rgba: ink });
    }
  });

  it('a shot of one box with a count is one line, the count beside its part', () => {
    const b = damagePanelRows(report(1, [{ part: 0, dmg: 40, weapon: '870', boxes: [{ part: 0, dmg: 40, n: 12 }] }]), 0);
    expect(texts(b)).toEqual([['HEAD x12', '40']]);
    expect(xs(b)).toEqual([SPECTATOR_LINES.x]);
  });

  it('shots without boxes (an older room, or one part once) draw as today: one line a shot', () => {
    const b = damagePanelRows(report(2, [plain(0, 40), plain(null, 20)]), 0);
    expect(texts(b)).toEqual([['HEAD', '40'], [W.noPart, '20']]);
    expect(xs(b)).toEqual([SPECTATOR_LINES.x, SPECTATOR_LINES.x]);
  });

  it(`more lines than the box's ${SPECTATOR_LINES.max}: the latest whole shots that fit after a "+N" line, N the shots unlisted`, () => {
    const b = damagePanelRows(report(3, [plain(4, 1), limbTrunk, pull]), 0);
    // 1 + 3 + 5 lines: the pull alone fits under the "+N" line (7 lines), the two shots before it unlisted
    expect(texts(b)).toEqual([[`${W.more}2`], [W.noPart, '26'], ['BODY', '6'], ['HEAD x2', '12'], ['LEFT ARM x2', '5'], ['RIGHT LEG', '3']]);
    expect(b.popover!.lines.length).toBeLessThanOrEqual(SPECTATOR_LINES.max);
  });

  it('the hits a line counts past the shots it carries (the room\'s cap) still count in the "+N" line', () => {
    const b = damagePanelRows(report(40, [limbTrunk]), 0);
    expect(texts(b)).toEqual([[`${W.more}39`], [W.noPart, '30'], ['LEFT ARM', '10'], ['BODY', '20']]);
  });
});
