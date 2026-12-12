/**
 * One tool over the viewport at a time (the Forge's owner (crispy, OT.R112), 2026-12-12: "If I press the measure tool,
 * the current active tool should be blocked/hidden/deactived ... I also noticed this the the workplane picking"). A
 * browser adaptation (FG.R2): the editor's own tools, no original behind them.
 *
 * Every viewport tool (Object mode's picking, the scatter brush, Geometry mode's tools, AI Navigation's brush) listens on
 * the input layer. While a tool that sits over them (the Measure tool, the workplane pick) holds the viewport, their
 * pointer input stops at the viewport, before it reaches the input layer -- the holder's own listeners, on the viewport,
 * still hear it, in the capture phase only: a holder listens with `capture` -- and on taking it they are told the pointer left, so their brushes and hovers hide. The camera's
 * buttons pass: a right or middle drag, Alt with the left (its orbit), and every let-go (a drag begun before ends).
 */
export class ViewportClaim {
  private held: { name: string; end: () => void } | null = null;

  constructor(viewport: HTMLElement, private readonly input: HTMLElement) {
    for (const type of ['pointerdown', 'pointermove', 'click', 'dblclick', 'auxclick']) {
      viewport.addEventListener(type, (e) => {
        if (!this.held || !this.inInput(e) || !claimStops(e as MouseEvent)) return;
        e.stopPropagation();                                    // the viewport's own listeners (the holder's) still run
      }, true);
    }
  }

  /** The tool holding the viewport, or null. */
  holder(): string | null { return this.held?.name ?? null; }

  /** `name` holds the viewport (`end` turns it off): the one holding it before ended, the others told the pointer left. */
  take(name: string, end: () => void): void {
    if (this.held?.name === name) { this.held.end = end; return; }
    const was = this.held;
    this.held = { name, end };
    if (was) was.end();
    const leave = new MouseEvent('pointerleave', { bubbles: false });
    this.input.dispatchEvent(leave);
  }

  /** `name` lets the viewport go (turned off); a name not holding it changes nothing. */
  letGo(name: string): void {
    if (this.held?.name === name) this.held = null;
  }

  /** Whoever holds the viewport turned off (another tool, or another mode, taken up). */
  end(): void {
    const was = this.held;
    this.held = null;
    was?.end();
  }

  private inInput(e: Event): boolean {
    const t = e.target as Node | null;
    return !!t && (t === this.input || this.input.contains(t));
  }
}

/** Whether a held viewport keeps `e` from the other tools: the left button and plain moves, not the camera's buttons. */
export function claimStops(e: MouseEvent): boolean {
  if (e.type === 'pointermove') return (e.buttons & 6) === 0 && !(e.altKey && (e.buttons & 1));
  return e.button === 0 && !e.altKey;
}
