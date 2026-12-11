// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { VoiceOutputKeeper, type KeptContext } from '../src/voice/outputKeeper';

/**
 * VOICE-SOUND-LOSS (LATER 1623; theory C, `VOICE_OUTPUT_KEEP_ADAPTATION`, a browser adaptation): the page's output
 * context resumed when the devices change or it is found suspended / interrupted, each event and resume counted for the
 * voicediag row. Fake contexts and a fake `navigator.mediaDevices` (node's EventTarget); unit tests only.
 */

class FakeOut extends EventTarget implements KeptContext {
  state = 'running';
  go(state: string): void { this.state = state; this.dispatchEvent(new Event('statechange')); }
  listeners(): number { return this.added - this.removed; }
  private added = 0; private removed = 0;
  override addEventListener(type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | AddEventListenerOptions): void { if (type === 'statechange') this.added++; super.addEventListener(type, fn, o); }
  override removeEventListener(type: string, fn: EventListenerOrEventListenerObject | null, o?: boolean | EventListenerOptions): void { if (type === 'statechange') this.removed++; super.removeEventListener(type, fn, o); }
}

function keeper(o: { ctx?: FakeOut | null; pressed?: () => boolean } = {}) {
  let ctx: FakeOut | null = o.ctx === undefined ? new FakeOut() : o.ctx;
  const devices = new EventTarget();
  const resumed: FakeOut[] = [];
  const k = new VoiceOutputKeeper({
    context: () => ctx,
    resume: (c) => { resumed.push(c as FakeOut); },
    devices,
    pressed: o.pressed ?? (() => false),
  });
  return { k, devices, resumed, ctx: () => ctx!, set: (c: FakeOut | null) => { ctx = c; }, change: () => { devices.dispatchEvent(new Event('devicechange')); } };
}

describe('VOICE-SOUND-LOSS (2): the output context kept running', () => {
  it('a statechange to suspended or interrupted asks a resume, counted; running asks nothing', () => {
    const t = keeper();
    t.ctx().go('suspended');
    expect(t.resumed).toHaveLength(1);
    t.ctx().go('running');
    expect(t.resumed).toHaveLength(1);
    t.ctx().go('interrupted');
    expect(t.resumed).toHaveLength(2);
    t.ctx().go('closed');
    expect(t.resumed, 'a closed context is never asked').toHaveLength(2);
    expect(t.k.counts()).toMatchObject({ statechanges: 4, resumeAsks: 2, devicechanges: 0, endState: 'closed' });
  });

  it('a devicechange asks a resume of a context not running; a running one is left alone; each devicechange counted', () => {
    const t = keeper();
    t.change();
    expect(t.resumed).toEqual([]);
    t.ctx().state = 'suspended';                     // a device change that suspended it without a statechange heard
    t.change();
    expect(t.resumed).toEqual([t.ctx()]);
    expect(t.k.counts()).toMatchObject({ devicechanges: 2, resumeAsks: 1, endState: 'suspended' });
  });

  it('suspended after a press: set only by a suspension seen once the talk was pressed', () => {
    let pressed = false;
    const t = keeper({ pressed: () => pressed });
    t.ctx().go('suspended'); t.ctx().go('running');
    expect(t.k.counts().suspendedAfterPress, 'before any press').toBe(false);
    pressed = true;
    t.ctx().go('interrupted');
    expect(t.k.counts().suspendedAfterPress).toBe(true);
    t.ctx().go('running');
    expect(t.k.counts().suspendedAfterPress, 'kept once seen').toBe(true);
  });

  it('a context that comes later (no output at the mount) is watched from the next watch(); a new one moves the listener', () => {
    const t = keeper({ ctx: null });
    expect(t.k.counts().endState).toBe('none');
    const a = new FakeOut();
    t.set(a); t.k.watch();
    expect(a.listeners()).toBe(1);
    t.k.watch();
    expect(a.listeners(), 'one listener, however often watched').toBe(1);
    const b = new FakeOut();
    t.set(b); t.k.watch();
    expect([a.listeners(), b.listeners()]).toEqual([0, 1]);
    b.go('suspended');
    expect(t.resumed).toEqual([b]);
  });

  it('dispose lets go of both listeners: nothing counted or resumed after', () => {
    const t = keeper();
    t.k.watch();
    t.k.dispose();
    expect(t.ctx().listeners()).toBe(0);
    t.ctx().go('suspended'); t.change();
    expect(t.resumed).toEqual([]);
    expect(t.k.counts()).toMatchObject({ statechanges: 0, devicechanges: 0, resumeAsks: 0 });
  });

  it('a throwing resume or context read never throws out of the keeper', () => {
    const devices = new EventTarget();
    const ctx = new FakeOut();
    const k = new VoiceOutputKeeper({ context: () => ctx, resume: () => { throw new Error('refused'); }, devices, pressed: () => true });
    expect(() => ctx.go('suspended')).not.toThrow();
    expect(k.counts().resumeAsks).toBe(1);
    const bad = new VoiceOutputKeeper({ context: () => { throw new Error('no audio'); }, resume: () => undefined, devices, pressed: () => true });
    expect(() => bad.watch()).not.toThrow();
    expect(bad.counts().endState).toBe('none');
  });
});
