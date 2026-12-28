import type { ReplayPlayer, ReplayRecord } from '../../../../match/src/replay/format';
import { replayLinkRange, replayStartTick, type ReplayStart } from '../../replay/linkTime';
import type { ReplayEntry } from './data';
import type { TransportClient } from './transport';

type Roster = Extract<ReplayRecord, { kind: 'players' }>;
const rosters = new WeakMap<readonly ReplayRecord[], Roster[]>();

/**
 * Browser adaptation. A direct clip may share only a recording's seat, never a name or account.
 * Verify continuous occupancy between the watched tick and In. A new player can reuse the same id.
 * The download panel may ask again every frame, so keep only the sparse roster index per segment.
 */
export function linkedPlayer(records: readonly ReplayRecord[], now: number, at: number, id: number | null): number | null {
  if (id === null || !Number.isSafeInteger(id) || id < 0) return null;
  let rows = rosters.get(records);
  if (!rows) {
    rows = records.filter((r): r is Roster => r.kind === 'players');
    rosters.set(records, rows);
  }
  const first = Math.min(now, at), last = Math.max(now, at);
  let player: ReplayPlayer | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.tick > last) continue;
    const matches = row.players.filter(p => p.id === id);
    const p = matches[0];
    if (!p || matches.length !== 1 || p.role !== 'player' || (player && (p.name !== player.name || p.bot !== player.bot))) return null;
    if (row.tick <= first) return id;
    player = p;
  }
  return null;
}

/** At a linked stop the clock reads Out while the roster still belongs to the last included tick.
 * A manual seek to Out disarms the range and reads the actual occupant there. */
export function watchedRosterTick(client: TransportClient, tick: number): number {
  const range = client.playbackRange;
  return range?.once && tick === range.end && !client.playing() ? tick - 1 : tick;
}

/** Play a half-open clip from In. A client with only a basic seek retains its previous fallback. */
export function beginReplayRange(client: TransportClient, range: { start: number; end: number }): void {
  const once = { ...range, once: true as const };
  if (client.beginPlayback) client.beginPlayback(once);
  else { client.seek(range.start); client.setReplayLoop?.(once); }
}

/** Both the held world and the lightweight viewer seek once, before choosing a camera from the restored roster. */
export function seekReplayLink(client: TransportClient, start: ReplayStart): number | null {
  const span = client.span(), hz = client.segment?.header.tickHz ?? 1;
  const tick = replayStartTick(start, span, hz);
  if (tick === null) return null;
  const range = replayLinkRange(start, span, hz);
  if (range) beginReplayRange(client, range);
  else client.seek(tick);                                       // preserve the legacy clamped tick/time seek
  const id = start.follow;
  if (id === undefined || !Number.isSafeInteger(id) || id < 0 || tick < span.start || tick > span.end) return null;
  // A bounded link must name one occupant for its entire playthrough, including after round resets.
  if (range && client.segment && linkedPlayer(client.segment.records, range.start, range.end - 1, id) === null) return null;
  const matches = client.roster().filter(p => p.id === id);
  return matches.length === 1 && matches[0]?.role === 'player' ? id : null;
}

/**
 * BXR-3, browser adaptation. The private listing names the participating profiles. Only a legacy mine=1 row
 * without that field uses the signed-in name alone. These names are camera hints, never authorization.
 */
export function participantNames(entry: ReplayEntry, active: string | undefined): string[] {
  if (!entry.profiles) return active && entry.players.filter((p) => p.name === active).length === 1 ? [active] : [];
  const names = entry.profiles.map((p) => p.name);
  return active && names.includes(active) ? [active, ...names.filter((name) => name !== active)] : names;
}

/** Offer each target once in priority order. The spectator can reject a body even if a snapshot still has it. */
export function openingPlayer(roster: readonly ReplayPlayer[], names: readonly string[], accept: (id: number) => boolean): number | null {
  const candidates = new Set<number>();
  for (const name of names) {
    const match = roster.filter((p) => p.name === name);
    const player = match[0];
    if (name && match.length === 1 && player?.role === 'player' && !player.bot) candidates.add(player.id);
  }
  for (const p of roster) if (p.role === 'player' && p.team === 'seal') candidates.add(p.id);
  for (const p of roster) if (p.role === 'player') candidates.add(p.id);
  for (const id of candidates) if (accept(id)) return id;
  return null;
}
