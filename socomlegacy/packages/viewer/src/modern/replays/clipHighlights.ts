/** REPLAY-CLIPS: browser editing aids; reads recorded events, never changes match rules. */
import type { ReplayPlayer, ReplayRecord } from '../../../../match/src/replay/format';
import { roundSpans } from '../../replay/rounds';

export interface ClipRange { start: number; end: number }
export interface KillHighlight extends ClipRange {
  id: number; tick: number; round: number | null; roundTick: number;
  killer: string | null; victim: string | null; killerId: number; victimId: number; weapon: string | null;
  killerTeam: ReplayPlayer['team']; victimTeam: ReplayPlayer['team'];
}
/** Adaptation: a useful editable starting selection, five seconds before and three after a kill. */
export const KILL_CLIP_LEAD_SECONDS_ADAPTATION = 5;
export const KILL_CLIP_TAIL_SECONDS_ADAPTATION = 3;

export function clipHighlights(records: readonly ReplayRecord[], span: ClipRange): KillHighlight[] {
  const rounds = roundSpans(records, span), out: KillHighlight[] = [];
  let roster = new Map<number, ReplayPlayer>();
  for (let id = 0; id < records.length; id++) {
    const r = records[id]!;
    if (r.kind === 'players') roster = new Map(r.players.map(p => [p.id, p]));
    // C98-4: an older recording holds a side switch only as `left` then `joined`: the side is the `joined`'s, a member
    // the roster does not hold is not added (REPLAY-TEAM-SWAP, as `../../replay/replayClient` `rosterAt` reads it)
    if (r.kind === 'event' && r.event.type === 'joined') {
      const { id, team } = r.event, p = roster.get(id);
      if (p && p.team !== team) roster = new Map(roster).set(id, { ...p, team });
    }
    if (r.kind !== 'event' || r.event.type !== 'kill') continue;
    const e = r.event;
    // Both event pickers create half-open loops. A final-tick mark can never play in one.
    if (e.killer === null || e.killer === e.victim || r.tick < span.start || r.tick >= span.end) continue;
    const round = rounds.find((s, i) => r.tick >= s.start && (r.tick < s.end || (i === rounds.length - 1 && r.tick <= s.end)));
    out.push({ id, tick: r.tick, round: round?.round ?? null, roundTick: r.tick - (round?.start ?? span.start),
      start: round?.start ?? span.start, end: round?.end ?? span.end,
      killerTeam: roster.get(e.killer)?.team ?? null, victimTeam: roster.get(e.victim)?.team ?? null,
      killer: roster.get(e.killer)?.name ?? null, victim: roster.get(e.victim)?.name ?? null,
      killerId: e.killer, victimId: e.victim, weapon: e.weapon });
  }
  return out;
}
export function killClip(k: KillHighlight, hz: number): ClipRange {
  return { start: Math.max(k.start, k.tick - KILL_CLIP_LEAD_SECONDS_ADAPTATION * hz), end: Math.min(k.end, k.tick + KILL_CLIP_TAIL_SECONDS_ADAPTATION * hz) };
}
export function validateClipRange(r: ClipRange, span: ClipRange): string | null {
  if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) return 'Choose a valid start and end time.';
  if (r.end <= r.start) return 'The end must be after the start.';
  if (r.start < span.start || r.end > span.end) return 'Keep the clip within the available recording.';
  return null;
}
export function mergeClipRanges(ranges: readonly ClipRange[]): ClipRange[] {
  const out: ClipRange[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}
