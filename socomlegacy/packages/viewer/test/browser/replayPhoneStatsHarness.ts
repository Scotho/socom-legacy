/** Browser-only picture surface (OT.R332): the real replay viewer over a made-up recording and a painted picture. No disc, no account. */
import '../../src/console/replay.css';
import { mountReplayViewer } from '../../src/modern/replays/view';
import { replaysOf } from '../../src/modern/replays/data';
import { ReplayClock } from '../../src/replay/clock';
import type { ReplayStageHandle } from '../../src/modern/replays/stage';
import type { ReplayRecord } from '../../../match/src/replay/format';
import type { ReplaySeek } from '../../src/replay/replayClient';

const host = document.createElement('div');
host.dataset['cxViewer'] = '';
host.style.cssText = 'position:fixed;inset:0';
document.body.style.cssText = 'margin:0;background:#101820';
document.body.append(host);
const END = 900;
const clock = new ReplayClock({ start: 0, end: END, tickHz: 30, snaps: Array.from({ length: END + 1 }, (_, i) => i), now: () => performance.now() });
const players = ['Sandpiper', 'Kingfisher', 'Nightjar', 'Lapwing'].map((name, i) => ({ id: i + 1, name, team: i % 2 ? 'terrorist' as const : 'seal' as const, role: 'player' as const, char: 0 }));
const records = [
  { kind: 'players', tick: 0, players },
  { kind: 'event', tick: 0, event: { type: 'roundStart', round: 1, rounds: 1, wins: { seal: 0, terrorist: 0 } } },
  { kind: 'event', tick: 300, event: { type: 'kill', killer: 1, victim: 2, weapon: null } },
] as unknown as ReplayRecord[];
const seekers = new Set<(seek: ReplaySeek) => void>();
const seek = (tick: number): number => { const from = clock.tick(), to = clock.seek(tick); for (const l of seekers) l({ from, to, folded: true }); return to; };
const client = {
  state: 'open', ready: Promise.resolve(), segment: { header: { tickHz: 30 }, records },
  toggle: () => clock.toggle(), step: (n: 1 | -1) => clock.step(n), slower: () => clock.slower(), faster: () => clock.faster(), speed: (n: number) => clock.speed(n),
  seek, seekStart: () => seek(0), seekEnd: () => seek(END), playing: () => clock.playing, rate: () => clock.rate,
  serverTick: () => clock.tick(), span: () => ({ start: 0, end: END }), partial: () => false, ended: () => clock.atEnd(), held: () => false,
  on: () => () => {}, onSeek: (l: (s: ReplaySeek) => void) => { seekers.add(l); return () => { seekers.delete(l); }; }, advance: () => {}, roster: () => players, close: () => { clock.pause(); },
};
/** What the stage was told of the stats panel, in order. */
const told: boolean[] = [];
const view = document.createElement('div');
view.style.cssText = 'position:absolute;inset:0;background:linear-gradient(#6d7f8c,#3c4a3a)';
// The world stage's own four cameras (`worldStage.ts` `CAMERA_MODES`), PLAYER in use with its row of player buttons: the menu's real height.
const modes = [
  { id: 'follow', label: 'Follow a player', icon: 'user' as const }, { id: 'pov', label: "Follow a player in the player's view", icon: 'armory' as const },
  { id: 'free', label: 'Free camera', icon: 'eye' as const }, { id: 'scenic', label: 'Scenic views', icon: 'display' as const },
];
let mode = 'follow';
const stage = {
  client, world: 'drawn', view, capture: () => Promise.reject(new Error('no capture here')), dispose: () => {},
  setStats: (on: boolean) => { told.push(on); }, setOverlay: () => {},
  spectator: { modes, current: () => mode, set: (id: string) => { mode = id; }, press: () => {} },
} as unknown as ReplayStageHandle;
const entry = replaysOf({ replays: [{ id: '0123456789abcdef', room: 'game/MP2/7', map: 'MP2', rules: 'classic', startedAt: '2026-10-08T20:00:00.000Z', seconds: 30, players: players.map(({ name, team }) => ({ name, team })) }] })[0]!;
mountReplayViewer(host, entry, { hudBack: 'Replays', keys: true, context: { base: location.origin, name: 'Tester', ticket: () => null }, stage: { open: async () => stage }, onClose: () => {}, formatDate: () => 'Today' });
(window as unknown as { phoneStats: { told: boolean[] } }).phoneStats = { told };
