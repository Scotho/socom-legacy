import { CAM_HOLD, CAM_MARGIN } from '../src/cameraRig';

/** What a page's `camera()` and `pose()` say of its view at one moment, beside the reading before it. */
export interface ViewReading {
  /** The yaw the camera is set to, and the one asked for, degrees. */
  yaw: number; want: number;
  eye: readonly number[]; target: readonly number[];
  /** The eye at the reading before (`REST_GAP_MS` earlier). */
  before: readonly number[];
  /** `pass.hold`, seconds. */
  hold: number;
}

/** Between two readings of the eye: a page at a few frames a second must have drawn in between. */
export const REST_GAP_MS = 400;
/** The most a view may be off the turn with nothing beside the camera, degrees. */
export const TURN_OFF_DEG = 0.5;

const gap = (x: number, y: number): number => { const g = Math.abs(x - y) % 360; return g > 180 ? 360 - g : g; };

/** The hold renewed on this tick or just before: a surface stands in the camera's way (`cameraPass`). */
export const wallHeld = (hold: number): boolean => hold > CAM_HOLD - 0.1;

/**
 * How far a wall can turn the line of sight, degrees. The camera's side probes reach `CAM_MARGIN` from the eye and put it
 * aside by what they find, at most that, while its target stays (`cameraPass`); so the look rests this far off the turn at
 * the most, for as long as the player stands there (LATER 1280 measured 1.7 to 4.3 degrees).
 */
export function wallTurn(eye: readonly number[], target: readonly number[]): number {
  const level = Math.hypot(target[0]! - eye[0]!, target[2]! - eye[2]!);
  return (Math.asin(Math.min(1, CAM_MARGIN / Math.max(level, 1e-6))) * 180) / Math.PI;
}

/** Whether the view is at rest on the turn; `seen` says what was read, for a failure's message. */
export function viewRest(r: ViewReading): { rest: boolean; seen: string } {
  const look = (Math.atan2(-(r.target[0]! - r.eye[0]!), -(r.target[2]! - r.eye[2]!)) * 180) / Math.PI;
  const off = gap(look, r.want), set = gap(r.yaw, r.want), held = wallHeld(r.hold);
  const moved = Math.hypot(r.eye[0]! - r.before[0]!, r.eye[1]! - r.before[1]!, r.eye[2]! - r.before[2]!);
  const limit = TURN_OFF_DEG + (held ? wallTurn(r.eye, r.target) : 0);
  return {
    rest: set <= TURN_OFF_DEG && off <= limit && moved < 0.05 && (r.hold <= 0 || held),
    seen: `the camera ${set.toFixed(2)} degrees off the turn, the look ${off.toFixed(2)} (at most ${limit.toFixed(2)}), the eye moved ${moved.toFixed(3)}, the hold ${r.hold.toFixed(2)} s`,
  };
}
