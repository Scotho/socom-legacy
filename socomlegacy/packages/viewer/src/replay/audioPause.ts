/** Browser replay adaptation: gate only the game output, never a shared AudioContext or saved sound preference. */
interface ReplayAudioClock {
  state: string;
  playing?(): boolean;
  held?(): boolean;
  serverTick?(): number;
  span?(): { start: number; end: number };
}
export function replayAudioPaused(replay: boolean, client: ReplayAudioClock | null, held: boolean): boolean {
  if (!replay) return false;
  if (held || !client || client.state !== 'open' || client.held?.() || !client.playing?.()) return true;
  const span = client.span?.(), tick = client.serverTick?.();
  // The clock may still say playing at the clamped end, including a recording with no end record.
  return !span || !Number.isFinite(span.end) || tick === undefined || !Number.isFinite(tick) || tick >= span.end;
}
