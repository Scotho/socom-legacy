// Browser adaptation. The interaction study stores travel within the frame, independent of pixel density.
import type { HudRect } from './hudLayout';
import type { HudPreferences, HudGroup } from './hudPreferences';

type Frame = { width: number; height: number };
type Placement = NonNullable<HudPreferences['groups'][HudGroup]>;
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max));

export function positionOf(rect: HudRect, frame: Frame, local: Placement): Placement {
  // When a temporary fit removes all travel, there is no new position to learn on that axis.
  const save = (at: number, full: number, size: number, previous = .5) => {
    const room = full - size;
    // A fitted axis can differ from the frame by a rounding error after multiplying by the fit ratio.
    return room > Number.EPSILON * full ? clamp(at / room, 1) : previous;
  };
  return { s: local.s, x: save(rect.x, frame.width, rect.w, local.x), y: save(rect.y, frame.height, rect.h, local.y) };
}

/** Project the handle displacement onto the diagonal before rounding to the study's 5% steps. */
export function resizeHudGroup(base: HudRect, local: number, dx: number, dy: number): number {
  const delta = (base.w * dx + base.h * dy) / (base.w ** 2 + base.h ** 2 || 1);
  return Math.min(2, Math.max(.5, Math.round((local + delta) * 20) / 20));
}

export function moveHudRect(rect: HudRect, frame: Frame, peers: HudRect[], limitX: number, limitY = limitX) {
  function axis(k: 'x' | 'y', size: 'w' | 'h', full: number, limit: number) {
    const span = rect[size], room = full - span, start = clamp(rect[k], room);
    let at = start, line: number | undefined, best = Infinity;
    function candidate(mark: number, offset: number) {
      const pos = mark - offset, distance = Math.abs(start - pos);
      if (pos < 0 || pos > room || distance > limit || distance >= best) return;
      best = distance; at = pos; line = mark;
    }
    if (limit > 0) {
      candidate(0, 0); candidate(full, span); candidate(full / 2, span / 2);
      for (const peer of peers) {
        for (const edge of [peer[k], peer[k] + peer[size]]) { candidate(edge, 0); candidate(edge, span); }
        candidate(peer[k] + peer[size] / 2, span / 2);
      }
    }
    return { at, line };
  }
  const x = axis('x', 'w', frame.width, limitX), y = axis('y', 'h', frame.height, limitY);
  return { ...rect, x: x.at, y: y.at, guideX: x.line, guideY: y.line };
}
