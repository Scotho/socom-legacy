import { UNITS_PER_METRE } from '@s2u/scene';
import type { ReplayPlayer, ReplayRecord } from '../../../../match/src/replay/format';
import { OURS_WORD } from '../../console/render/browse';
import type { ServerEvent, Team } from '../../net/protocol';
import { pageSettings } from '../../pageStore';
import type { FeedSide } from './hud';
import { watchedRosterTick } from './opening';
import { clockText, type TransportClient } from './transport';

/**
 * LUI-18 (`docs/plans/2026-12-09-launcher-submenus.md`, "Round summary", row LUI-18: "The round summary card and its
 * replay-only pause setting (OT.R221)"): at each round end of a recording, a card over the replay world -- the winner,
 * how the round ended, the score after it, and that round kills with the weapon, the head shot and the distance -- with
 * Next round, Replay round and Match report (drawn only where the caller gives a report). A
 * browser adaptation (OT.R53, product track), labelled as one: SOCOM II plays no recording back, and its own ROUND
 * COMPLETE screen is the framed world's (`../../roundScreens.ts`), untouched; this card is read from the recording's own
 * events and changes nothing the world does. Its figures wear the Ours mark (LCM.R12, LUI.R3).
 *
 * **What it reads** (pure, `roundSummaries`): the recording's `event` records (`../../net/protocol` `ServerEvent`) --
 * `roundStart` opens a round; its kills (`kill`, a hostage's left out as the HUD feed leaves it, `./hud`); how it ended
 * (`eliminated` and its `reason`, `timedOut`, `timeExpired`, an `escort` line telling a VIP round from a hostage one);
 * `roundOver` closes it with its winner and the wins after it; `abandoned` drops the open round. A kill's distance is
 * shown only when the recording certainly holds the round that killed (`killOf`): a firearm's death cause; a `shot` of the
 * killer's that struck that victim (`shot.id` the shooter, `shot.body` the struck player) recorded at the kill's own
 * tick; its rays agreeing to the metre; and no flight of the killer's in the round (a launched or thrown round kills by
 * the same cause, its kill named by a display name where a `shot` names an item id, so the two weapons cannot be proved
 * one). Its value is that shot's `from` to its `to`, in whole metres (`UNITS_PER_METRE`, the game's tenths of a metre,
 * `@s2u/scene`). Otherwise no distance is drawn, never a guess. Every name is the roster played by then (the last
 * `players` record).
 *
 * **When it shows** (`summaryAt`): from a round's `roundOver` to the next `roundStart` (the last round's to the
 * recording's end), whatever brought the playhead there; hidden while the recording is not open or the engine holds it.
 *
 * **The pause, a replay-only setting (OT.R221, the owner 2026-12-08: "no replay setting should bleed outside replays")**:
 * kept in this browser under its own replay key (`REPLAY_ROUND_PAUSE_KEY`, through `../../pageStore` `pageSettings` as
 * the camera choice is, `./cameraChoice`), never a setting of play or of the profile card, never in the Settings rail or
 * the settings file; off by default (`REPLAY_ROUND_PAUSE_DEFAULT_ADAPTATION`). On, playing across a round end pauses
 * there once (a seek across it never does); the card's own toggle shows and keeps it.
 *
 * **Its presses** (the wiring round: it sits with LUI-17 pad map, never over it): the card takes no pad button of its own.
 * START stays play and pause (held, the replay menu), L2 / R2 the rounds -- which already go to this round start and the
 * next one -- and Triangle the world own. Its actions are ordinary buttons of the viewer, which the console D-pad walks
 * and Cross presses (`../../console/adapters/replays`, the walk), and the pointer clicks. The coordinator ruling after the
 * render (2026-12-09): the card never takes the focus while the replay plays. It takes it in one case only: its own setting
 * (Pause at round end) has just paused playback at a boundary reached by play, and the focus is at rest -- on the viewer
 * box, the seek bar or a transport button, with no drag on the band -- then Next round is focused (the player asked to stop
 * there; going on is the next act). The setting off, a boundary reached paused or by a seek, or a player on any other
 * control (a typed field, the keys list, the replay menu, the world itself): the focus stays put, and the card is reached
 * by the walk or the pointer (R2 / L2 on the bar already go to the next round and this one). When the card goes with the
 * focus in it, the focus goes back to the seek bar; a focus elsewhere stays where it is. The viewer
 * mounts it beside the HUD (`./view`). On the phone and the short landscape the sheet draws it compact: the winner, the
 * score and the actions (`../../console/replay.css`, the LUI-18 block).
 *
 * Every string from a recording -- a name, a weapon -- is set as text, never as markup.
 */

/** The one key the pause at a round end is kept under: a replay key (OT.R221), never a setting of play. */
export const REPLAY_ROUND_PAUSE_KEY = 's2u.replay.roundPause.v1';

/** Nothing kept: no pause, so a recording plays through as before the card (the seat call, for the owner to flip). */
export const REPLAY_ROUND_PAUSE_DEFAULT_ADAPTATION = false;

/** Where the setting is kept: the page settings (`pageSettings`), or a test store. */
export interface RoundPauseStore {
  get(key: string): string | null;
  set(key: string, value: string): unknown;
}

/** The kept setting: `'1'` on, `'0'` off; nothing kept, a value it does not know or a storage that throws, the default. */
export function readRoundPause(store: RoundPauseStore = pageSettings): boolean {
  try {
    const v = store.get(REPLAY_ROUND_PAUSE_KEY);
    return v === '1' ? true : v === '0' ? false : REPLAY_ROUND_PAUSE_DEFAULT_ADAPTATION;
  } catch {
    return REPLAY_ROUND_PAUSE_DEFAULT_ADAPTATION;
  }
}

/** Keeps the setting; a failing write is dropped (the settings report their own), and the choice lasts this watch. */
export function keepRoundPause(on: boolean, store: RoundPauseStore = pageSettings): void {
  try {
    store.set(REPLAY_ROUND_PAUSE_KEY, on ? '1' : '0');
  } catch {
    // the settings report their own failures
  }
}

/** How a round ended, as the recording tells it; null where it tells nothing (a bomb's round, a draw at the clock). */
export type RoundEnding = 'elimination' | 'rescue' | 'hostageKills' | 'vipExtracted' | 'vipsKilled' | 'timedOut' | 'timeExpired';

export interface RoundKill {
  tick: number;
  /** Seconds into the round; null in a round the recording joined in progress (no `roundStart` recorded for it). */
  at: number | null;
  /** Null for a fall, a suicide or a world kill: the victim alone (as the HUD feed). */
  killer: FeedSide | null;
  victim: FeedSide;
  weapon: string;
  hs: boolean;
  /** The killing round's length in whole metres; null unless the recording certainly holds that round (`killOf`). */
  metres: number | null;
  /** By or of the persona. */
  mine: boolean;
}

export interface RoundSummary {
  round: number;
  /** The match's round count (`roundStart.rounds`), or null. */
  rounds: number | null;
  /**
   * The bundle review F2: the recording opened inside this round (no `roundStart` recorded for it), so `start` is the
   * recording's first tick, not the round's, and its kills carry no time into the round.
   */
  joined: boolean;
  /** The round's first tick (its `roundStart`, or the recording's start for a round in play from it). */
  start: number;
  /** Its `roundOver`'s tick. */
  over: number;
  /** The next round's start, or null for the last. */
  next: number | null;
  /** Where the card stops: the next round's start, else the recording's end. */
  until: number;
  winner: Team | null;
  wins: { seal: number; terrorist: number };
  matchOver: boolean;
  ending: RoundEnding | null;
  kills: RoundKill[];
}

/** The sides as research 91 names them (`./view` `SIDE_WORDS`). */
const SIDE_WORDS: Readonly<Record<Team, string>> = { seal: 'SEALs', terrorist: 'Terrorists' };
const OTHER: Readonly<Record<Team, Team>> = { seal: 'terrorist', terrorist: 'seal' };
/** The kill's death cause for the head (`../../net/protocol` `kill.cause`: 3). */
const HEAD_CAUSE = 3;

type Kill = Extract<ServerEvent, { type: 'kill' }>;
type Shot = Extract<ServerEvent, { type: 'shot' }>;

/**
 * The rounds of `records` that ended (each its `roundOver`), over the client's `span`, at `tickHz`; `persona` the
 * watcher's name (its kills and deaths `mine`). Pure.
 */
export function roundSummaries(records: readonly ReplayRecord[], span: { start: number; end: number }, tickHz: number, persona: string | null): RoundSummary[] {
  const hz = tickHz > 0 ? tickHz : 1;
  const out: Omit<RoundSummary, 'next' | 'until'>[] = [];
  const starts: number[] = [];
  let roster = new Map<number, ReplayPlayer>();
  const side = (id: number): FeedSide => {
    const p = roster.get(id);
    return { name: p?.name ?? `Player ${id}`, team: p?.team ?? null, you: persona !== null && p !== undefined && p.name === persona };
  };
  // what the round open since the last boundary has told
  // (`joined`: no `roundStart` opened it -- the recording's start, or the wait after an abandon or a round's end)
  let open = { start: span.start, rounds: null as number | null, kills: [] as RoundKill[], ending: null as RoundEnding | null, escort: false, joined: true, flights: new Set<number>() };
  // the bundle review F1: the shots of the tick being read only (a killing round shares its kill's tick, `killOf`)
  let shots: { tick: number; list: Shot[] } = { tick: Number.NaN, list: [] };
  const reset = (start: number, rounds: number | null, joined: boolean): void => {
    open = { start, rounds, kills: [], ending: null, escort: false, joined, flights: new Set<number>() };
  };
  let rounds: number | null = null;
  for (const r of records) {
    if (r.kind === 'players') { roster = new Map(r.players.map((p) => [p.id, p])); continue; }
    if (r.kind !== 'event') continue;
    const e = r.event;
    switch (e.type) {
      case 'roundStart': rounds = e.rounds; starts.push(r.tick); reset(r.tick, e.rounds, false); break;
      case 'abandoned': reset(r.tick, rounds, true); break;
      case 'shot':
        if (shots.tick !== r.tick) shots = { tick: r.tick, list: [] };
        shots.list.push(e);
        break;
      case 'escort': open.escort = true; break;
      // LUI-20 (the second reviewer F1): a flight of this shooter's in the round (a launched or thrown round, its `pid`; a
      // Detonator's fire names none): a later kill of theirs by the bullet cause may be that round's (`killOf`)
      case 'grenade': if (e.pid !== undefined) open.flights.add(e.id); break;
      case 'eliminated': {
        const why = e.reason ?? 'elimination';
        open.ending = why === 'rescue' ? (open.escort ? 'vipExtracted' : 'rescue')
          : why === 'hostageKills' ? (open.escort ? 'vipsKilled' : 'hostageKills') : 'elimination';
        break;
      }
      case 'timedOut': open.ending = 'timedOut'; break;
      case 'timeExpired': if (open.ending === null) open.ending = 'timeExpired'; break;
      case 'kill':
        if (e.victimKind !== 'hostage') {
          const now = shots.tick === r.tick ? shots.list : [];
          open.kills.push(killOf(e, r.tick, open.joined ? null : (r.tick - open.start) / hz, side, now, persona, e.killer !== null && open.flights.has(e.killer)));
        }
        break;
      case 'roundOver':
        out.push({
          round: e.round, rounds: open.rounds ?? rounds, joined: open.joined, start: open.start, over: r.tick, winner: e.winner,
          wins: { ...e.wins }, matchOver: e.matchOver, ending: open.ending, kills: open.kills,
        });
        reset(r.tick, rounds, true);
        break;
      default: break;
    }
  }
  return out.map((s) => {
    const next = starts.find((t) => t > s.over) ?? null;
    return { ...s, next, until: next ?? Math.max(span.end, s.over) };
  });
}

/** The death causes of a round from a firearm (`../../net/protocol` `kill.cause`: 5 a bullet, 3 its head). */
const ROUND_CAUSES: ReadonlySet<number> = new Set([5, HEAD_CAUSE]);

/**
 * One kill's line. The bundle review F1: its distance is shown only when the recording certainly holds the round that
 * killed -- otherwise none, never a guess:
 * - the kill is a firearm's (`cause` 5 or 3; a blast's 4, a fall's 7 and a kill with no cause, an older room's, have none)
 *   by a seat (`how` 'weapon', or 'teamkill': the room renames any teammate kill so, a grenade's too, which its cause
 *   then tells apart -- match `room.ts` `kill`, the `line = 'teamkill'` branch);
 * - and a `shot` of the killer's whose `body` is the victim was recorded at the kill's own tick: the room judges a round,
 *   broadcasts its `shot` and then applies its hits, whose death broadcasts the `kill`, in the one call of the one tick
 *   (match `room.ts` the fire handler: its `this.broadcast({ ...shot, ...})` before its `bulletHit` loop; `bulletHit`'s
 *   `this.kill(...)`). A shot of an earlier tick is another round. A round through two bodies names the first only
 *   (`shot.body`, `SHOT_EVENT_BODIES_READING`), so a second body's kill finds none and shows none;
 * - a volley's rays at that tick on that body give one distance when they agree to the metre, else none;
 * - and the killer has no flight in the round (`flown`; the second reviewer F1 on 4802c5be79): a launched or thrown round
 *   that strikes a body kills by the same bullet cause (match `room.ts`, a flight's body hit: `deathCause('bullet', ...)`,
 *   the kill named by `weaponName` of the round's record) and lands after every command of its tick, so a rifle shot of
 *   the same killer on the same victim earlier in that tick is no proof. The kill names its weapon by its display name, a
 *   `shot` by its item id (`shot.weapon`), and the recording holds no table between them: the weapons cannot be compared,
 *   so no distance rather than a guess.
 */
function killOf(e: Kill, tick: number, at: number | null, side: (id: number) => FeedSide, tickShots: readonly Shot[], persona: string | null, flown = false): RoundKill {
  const victim = side(e.victim);
  const kept = (e as { killerName?: unknown }).killerName;
  const killer = e.how === 'suicide' || e.how === 'fall' || e.killer === e.victim ? null
    : e.killer !== null ? side(e.killer)
      : typeof kept === 'string' ? { name: kept, team: null, you: persona !== null && kept === persona } : null;
  let metres: number | null = null;
  if (killer && e.killer !== null && !flown && (e.how === 'weapon' || e.how === 'teamkill') && e.cause !== undefined && ROUND_CAUSES.has(e.cause)) {
    const each = new Set(tickShots.filter((s) => s.id === e.killer && s.body === e.victim)
      .map((s) => Math.round(Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1], s.to[2] - s.from[2]) / UNITS_PER_METRE)));
    if (each.size === 1) metres = [...each][0]!;
  }
  return {
    tick, at, killer, victim, weapon: e.weapon ?? (e.how === 'fall' ? 'Fall' : ''), hs: e.cause === HEAD_CAUSE, metres,
    mine: victim.you || killer?.you === true,
  };
}

/** The round whose card stands at `tick`: from its end to its `until` (the last round's end included). */
export function summaryAt(list: readonly RoundSummary[], tick: number): RoundSummary | null {
  for (const s of list) if (tick >= s.over && (tick < s.until || (s.next === null && tick <= s.until))) return s;
  return null;
}

/** The card's title: the side that won the round, or "No winner". */
export function winnerWords(s: RoundSummary): string {
  return s.winner ? `${SIDE_WORDS[s.winner]} win the round` : 'No winner';
}

/** How the round ended, in plain words (ours: the original has no such line); null where the recording does not tell. */
export function endingWords(s: RoundSummary): string | null {
  switch (s.ending) {
    case 'elimination': return s.winner ? `${SIDE_WORDS[OTHER[s.winner]]} eliminated` : 'A side eliminated';
    case 'rescue': return 'Hostages rescued';
    case 'vipExtracted': return 'VIP extracted';
    case 'hostageKills': return 'Hostages killed';
    case 'vipsKilled': return 'VIPs killed';
    case 'timedOut': return 'Time ran out';
    case 'timeExpired': return 'Time expired';
    default: return null;
  }
}

/** The Ours mark's reason here: the card is read from the recording by this port. */
const OURS_TITLE = 'Read from the recording by this port: the original game did not show this card';

export interface RoundCardOptions {
  /** The watcher's name (the session's player name), read at each draw; absent or null, no kill is the watcher's. */
  persona?: () => string | null;
  /** The match report, Triangle and its button; absent, neither is drawn or taken (the report is LUI-19's). */
  onReport?: () => void;
  /** During clip capture the recorder owns playback. Still draw the card and consume crossings. */
  recording?: () => boolean;
  /** Where the pause setting is kept; absent, the page settings. */
  store?: RoundPauseStore;
}

export interface RoundCard {
  readonly el: HTMLElement;
  /** Draws the client's state (once a frame, beside the HUD): shows, hides, and pauses at a round end. */
  render(): void;
  /** The round the card shows now, or null. */
  shown(): RoundSummary | null;
  dispose(): void;
}

/** The card in `host` (the viewer's world box), over the framed world and its HUD, reading `client`. */
export function mountRoundCard(host: HTMLElement, client: TransportClient, o: RoundCardOptions = {}): RoundCard {
  const doc = host.ownerDocument;
  const store = o.store ?? pageSettings;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const root = el('section', 'cx-replay-round');
  root.dataset['roundCard'] = '';
  root.setAttribute('aria-label', 'Round summary');
  root.hidden = true;

  const top = el('div', 'cx-replay-round__top');
  const roundWord = el('p', 'cx-replay-round__round');
  roundWord.dataset['field'] = 'round';
  const ours = el('span', 'cx-ours', OURS_WORD);
  ours.title = OURS_TITLE;
  const pause = el('button', 'cx-replay-round__pause', 'Pause at round end');
  pause.type = 'button';
  pause.dataset['roundPause'] = '';
  pause.title = 'Pause the replay at each round end (replays only)';
  top.append(roundWord, ours, pause);

  const title = el('h3', 'cx-replay-round__title');
  title.dataset['field'] = 'winner';
  const line = el('p', 'cx-replay-round__line');
  const ending = el('span', 'cx-replay-round__ending');
  ending.dataset['field'] = 'ending';
  const score = el('span', 'cx-replay-round__score');
  score.dataset['field'] = 'score';
  const count = (team: Team): HTMLElement => {
    const c = el('span', 'cx-replay-round__count');
    c.dataset['score'] = team;
    return c;
  };
  const sealCount = count('seal');
  const tangoCount = count('terrorist');
  score.append(`${SIDE_WORDS.seal} `, sealCount, ' – ', tangoCount, ` ${SIDE_WORDS.terrorist}`);
  line.append(ending, score);

  const kills = el('ol', 'cx-replay-round__kills');
  kills.setAttribute('aria-label', 'Kills this round');
  const none = el('p', 'cx-replay-round__none', 'No kills this round');
  none.dataset['roundKillsNone'] = '';

  const actions = el('div', 'cx-replay-round__actions');
  const act = (id: string, words: string, run: () => void): HTMLButtonElement => {
    const b = el('button', 'cx-replay-round__act', words);
    b.type = 'button';
    b.dataset['roundAct'] = id;
    b.addEventListener('mousedown', (e) => { e.preventDefault(); });   // a mouse press leaves the focus where it was
    b.addEventListener('click', run);
    return b;
  };
  const nextBtn = act('next', 'Next round', () => { goNext(); });
  const replayBtn = act('replay', 'Replay round', () => { goReplay(); });
  actions.append(nextBtn, replayBtn);
  if (o.onReport) actions.append(act('report', 'Match report', () => { o.onReport?.(); }));

  root.append(top, title, line, kills, none, actions);
  host.append(root);

  pause.addEventListener('mousedown', (e) => { e.preventDefault(); });
  pause.addEventListener('click', () => {
    keepRoundPause(!readRoundPause(store), store);
    drawPause();
  });
  const drawPause = (): void => {
    const on = String(readRoundPause(store));
    if (pause.getAttribute('aria-pressed') !== on) pause.setAttribute('aria-pressed', on);
  };
  drawPause();

  let list: RoundSummary[] = [];
  let listKey = '';
  let current: RoundSummary | null = null;
  let drawnKey = '';
  let lastTick: number | null = null;
  let seeked = false;
  let disposed = false;
  const offSeek = client.onSeek(() => { seeked = true; });

  const hz = (): number => client.segment?.header.tickHz ?? 1;

  function summaries(): RoundSummary[] {
    const records = client.segment?.records ?? [];
    const span = client.span();
    const persona = o.persona?.() ?? null;
    const key = `${records.length}|${span.start}|${span.end}|${persona ?? ''}`;
    if (key !== listKey) { listKey = key; list = roundSummaries(records, span, hz(), persona); }
    return list;
  }

  function draw(s: RoundSummary): void {
    const key = `${s.over}|${listKey}`;
    if (key === drawnKey) return;
    drawnKey = '';                                              // kept only once the whole card is drawn (below)
    roundWord.textContent = s.rounds !== null ? `Round ${s.round} of ${s.rounds}` : `Round ${s.round}`;
    title.textContent = winnerWords(s);
    if (s.winner) title.dataset['side'] = s.winner; else delete title.dataset['side'];
    const how = endingWords(s);
    ending.textContent = how ?? '';
    ending.hidden = how === null;
    sealCount.textContent = String(s.wins.seal);
    tangoCount.textContent = String(s.wins.terrorist);
    kills.replaceChildren(...s.kills.map((k) => {
      const row = el('li', 'cx-replay-round__kill');
      row.dataset['roundKill'] = '';
      if (k.mine) row.dataset['mine'] = '';
      // the bundle review F2: a round the recording joined in progress draws no time (its start is not the round's)
      if (k.at !== null) row.append(el('span', 'cx-replay-round__time', clockText(Math.round(k.at * hz()), hz())));
      const name = (sd: FeedSide, hook: string): HTMLElement => {
        const n = el('span', 'cx-replay-round__name', sd.name);
        n.dataset[hook] = '';
        n.dataset['side'] = sd.team ?? 'none';
        if (sd.you) n.dataset['you'] = '';
        return n;
      };
      if (k.killer) row.append(name(k.killer, 'killer'));
      const w = el('span', 'cx-replay-round__weapon', k.hs ? `${k.weapon} · HS` : k.weapon);
      w.dataset['weapon'] = '';
      row.append(w, name(k.victim, 'victim'));
      if (k.metres !== null) {
        const m = el('span', 'cx-replay-round__metres', `${k.metres} m`);
        m.dataset['metres'] = '';
        row.append(m);
      }
      return row;
    }));
    // the render notes (2026-12-09): the list and the empty line are decided by the one count, the rows drawn now
    const rows = kills.childElementCount;
    kills.hidden = rows === 0;
    none.hidden = rows > 0;
    nextBtn.hidden = s.next === null;
    drawnKey = key;
  }

  /** The focus inside the card when it hides goes to the seek bar, else the viewer's box, never lost with the card. */
  function hide(): void {
    if (root.hidden) return;
    const inside = root.contains(doc.activeElement);
    root.hidden = true;
    if (!inside) return;
    const viewer = host.closest<HTMLElement>('.cx-replay');
    const seek = viewer?.querySelector<HTMLInputElement>('[data-seek] input[type="range"]');
    (seek ?? viewer)?.focus({ preventScroll: true });
  }

  /**
   * The focus at rest in the viewer (`.cx-replay`): on its box, the seek bar or a transport button, no drag on the band.
   * Anything else -- a typed field, the keys list, the replay menu (outside the box), the world -- is mid-interaction.
   */
  function atRest(): boolean {
    const viewer = host.closest<HTMLElement>('.cx-replay');
    const a = doc.activeElement as HTMLElement | null;
    if (!viewer || !a || !viewer.contains(a)) return false;
    if (viewer.querySelector('[data-motion="drag"]')) return false;
    return a === viewer || a.matches('[data-transport] input[type="range"], [data-transport] button');
  }

  function render(): void {
    if (disposed) return;
    const open = client.state === 'open' && !(client.held?.() ?? false);
    if (!open) { lastTick = null; seeked = false; current = null; hide(); return; }
    const all = summaries();
    // C98-1: at a linked stop the clock reads the exclusive Out while the world holds Out - 1 (its records wait for
    // Resume, `ReplayClient.advance`): the card reads the tick the world shows, as the roster does (`./opening`)
    const tick = watchedRosterTick(client, client.serverTick());
    // a round end crossed by play (no seek since the last frame); with the setting on, it pauses there once
    const crossed = !seeked && lastTick !== null && tick > lastTick ? all.find((s) => lastTick! < s.over && s.over <= tick) ?? null : null;
    // the coordinator ruling (2026-12-09, after the render): the card takes the focus only here -- its own setting has just
    // paused the replay at the boundary -- and only from a focus at rest; never while the replay plays
    let pausedHere = false;
    if (crossed && !o.recording?.() && client.playing() && readRoundPause(store)) {
      client.toggle();
      pausedHere = !client.playing();
      if (tick >= crossed.until) client.seek(crossed.over);   // played past its whole window in one frame: back to its end
    }
    const now = watchedRosterTick(client, client.serverTick());
    lastTick = now;
    seeked = false;
    const s = summaryAt(all, now);
    current = s;
    drawPause();
    if (!s) { hide(); return; }
    draw(s);
    if (!root.hidden) return;
    const focus = pausedHere && crossed === s && atRest();
    root.hidden = false;
    if (focus) (nextBtn.hidden ? replayBtn : nextBtn).focus({ preventScroll: true });
  }

  /** Seeks to `tick` and plays from there, then draws at once. */
  function playFrom(tick: number): void {
    client.seek(tick);
    if (!client.playing()) client.toggle();
    render();
  }
  function goNext(): void {
    if (current && current.next !== null) playFrom(current.next);
  }
  function goReplay(): void {
    if (current) playFrom(current.start);
  }

  const card: RoundCard = {
    el: root,
    render,
    shown: () => (root.hidden ? null : current),
    dispose(): void {
      if (disposed) return;
      disposed = true;
      offSeek();
      root.remove();
    },
  };
  return card;
}
