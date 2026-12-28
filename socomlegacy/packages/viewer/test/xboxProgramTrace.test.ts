// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkLog, setLinkWatcher } from '../src/linkLog';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { installXboxDiagnostics } from '../src/xboxDiagnostics';
import { noteXboxMemory } from '../src/xboxMemoryTrace';
import { programRunLines, XboxProgramTrace, XBOX_PROGRAMS_CURRENT_KEY, XBOX_PROGRAMS_HISTORY_KEY, type ProgramRun } from '../src/xboxProgramTrace';

/**
 * FRAMES, the ten-minute console test (product track, an instrument with no original, only under `?xboxdiag=1`): each
 * drawing program is written down BEFORE it is built, so a page that dies in one still names it; each freeze is split
 * into programs, pictures, the page's other work and time the page can't see. Nothing leaves the console.
 */
let stop: (() => void) | undefined;
beforeEach(() => { localStorage.clear(); });
afterEach(() => { stop?.(); stop = undefined; setLinkWatcher(null); localStorage.clear(); document.body.innerHTML = ''; });

const trace = (saved: string[] = []): XboxProgramTrace => new XboxProgramTrace({ startedAt: () => '2026-12-23T12:00:00.000Z', save: (t) => { saved.push(t); } });

describe('the program trace', () => {
  it('a program is saved before it is built, and marked done after', () => {
    const saved: string[] = [], t = trace(saved);
    t.match('MP6', 1000);
    t.begin('link', 'crate < world', 'basic', 3000);
    expect((JSON.parse(saved.at(-1)!) as ProgramRun).last.at(-1)).toMatchObject({ name: 'crate < world', material: 'basic', at: 2, ms: null });
    t.end(120);
    expect((JSON.parse(saved.at(-1)!) as ProgramRun).last.at(-1)!.ms).toBe(120);   // saved: a page that dies next does not blame it
    expect(t.report().last.at(-1)!.ms).toBe(120);
    expect(t.report().programs).toBe(1);
  });

  it('a freeze is split: programs, pictures, the page\'s other work, and the rest', () => {
    const t = trace();
    t.match('MP6', 0);
    t.frame(1000);
    t.begin('link', 'a', 'm', 1100); t.end(1500);
    t.begin('texture', 'b', 'texture', 2700); t.end(200);
    t.frame(5000);
    t.busy(1000, 3000);                                                    // one long task, the builds inside it
    expect(t.report().freezes).toEqual([{ at: 5, ms: 4000, programs: 1, programMs: 1500, pictureMs: 200, otherMs: 1300, unseenMs: 1000 }]);
  });

  it('a long task told before the frame that ends the freeze is the page\'s own work too', () => {
    const t = trace();
    t.match('MP6', 0);
    t.frame(1000);
    t.busy(1000, 3000);
    t.frame(5000);
    expect(t.report().freezes[0]).toMatchObject({ ms: 4000, otherMs: 3000, unseenMs: 1000 });
  });

  it('a program the driver still builds is not finished until it says so', async () => {
    const saved: string[] = [], t = trace(saved);
    const stored = (): ProgramRun => JSON.parse(saved.at(-1)!) as ProgramRun;
    t.match('MP6', 0);
    let done = (): void => {};
    t.begin('link', 'crate', 'basic', 1000);
    t.end(3, new Promise<void>((r) => { done = r; }));
    expect(stored()).toMatchObject({ waiting: 1 });
    expect(programRunLines(stored()).join('\n')).toContain('crate: NOT FINISHED');
    done();
    await new Promise((r) => { setTimeout(r, 0); });
    expect(stored()).toMatchObject({ waiting: 0 });
    expect(programRunLines(stored()).join('\n')).toContain('crate: 3 ms');
  });

  it('one still being built keeps its name however many follow, and stands first', () => {
    const t = trace();
    t.match('MP6', 0);
    t.begin('link', 'the culprit', 'm', 1000); t.end(1, new Promise(() => {}));
    for (let i = 0; i < 40; i++) { t.begin('texture', `p${i}`, 'texture', 1100 + i); t.end(1); }
    const lines = programRunLines(t.report());
    expect(t.report().last).toHaveLength(12);
    expect(lines[lines.indexOf('Last programs and pictures:') + 1]).toContain('the culprit: NOT FINISHED');
    expect(lines.join('\n')).toContain('p39: 1 ms');
  });

  it('a page ended in the background says so; back in front, no longer; a program moves "last alive"', () => {
    const saved: string[] = [], t = trace(saved);
    const said = (): string => programRunLines(JSON.parse(saved.at(-1)!) as ProgramRun).join('\n');
    t.match('MP6', 0); t.frame(0);
    t.hidden();
    expect(said()).toContain('without a goodbye in the background');
    t.frame(500);
    expect(said()).toContain('without a goodbye, last alive');
    t.begin('link', 'a', 'm', 65_000);
    expect(said()).toContain('last alive 1:05');
  });

  it('nothing after the match\'s end is counted as its own', () => {
    const t = trace();
    t.match('MP6', 0); t.ended('left the match', 1000);
    t.begin('link', 'a menu', 'm', 9000); t.end(5);
    expect(t.report()).toMatchObject({ programs: 0, alive: 0 });
  });

  it('ordinary frames, a hidden page\'s pause and time before the match are no freeze', () => {
    const t = trace();
    t.frame(0); t.frame(9000);
    t.match('MP6', 9000);
    t.frame(9016); t.frame(9033);
    t.hidden(); t.frame(60_000);
    expect(t.report().freezes).toEqual([]);
  });

  it('it stays bounded: the last programs and the longest freezes', () => {
    const t = trace();
    t.match('MP6', 0); t.frame(0);
    let now = 0;
    for (let i = 0; i < 200; i++) { t.begin('link', 'x'.repeat(400), 'm', now); t.end(1); now += 300 + i; t.frame(now); }
    const r = t.report();
    expect(r.programs).toBe(200);
    expect(r.last.length).toBeLessThanOrEqual(12);
    expect(r.freezes).toHaveLength(6);
    expect(r.freezes[0]!.ms).toBe(499);
    expect(JSON.stringify(r).length).toBeLessThan(4096);
  });

  it('the report in plain words: how the page ended, the freezes, the program it was building', () => {
    const t = trace();
    t.match('MP6', 0); t.frame(0);
    t.begin('link', 'hostage < world', 'skin', 61_000);
    const died = programRunLines(t.report()).join('\n');
    expect(died).toContain('Desert Glory');
    expect(died).toContain('stopped without a goodbye');
    expect(died).toContain('hostage < world: NOT FINISHED');
    t.ended('graphics lost');
    expect(programRunLines(t.report()).join('\n')).toContain('graphics lost');
  });
});

describe('the link log tells a watcher, and only then', () => {
  it('begin before the backend\'s own call, end after it with its time', () => {
    const calls: string[] = [];
    let now = 0;
    const backend = { createRenderPipeline: () => { calls.push('build'); now += 40; return 'made'; }, updateTexture: () => { calls.push('upload'); now += 5; } };
    new LinkLog(() => now).watch(backend);
    setLinkWatcher({ begin: (kind, name) => { calls.push(`begin ${kind} ${name}`); }, end: (ms) => { calls.push(`end ${ms}`); } });
    expect((backend.createRenderPipeline as (...a: unknown[]) => unknown)({ object: { name: 'crate' }, material: { name: 'm' } }, null)).toBe('made');
    (backend.updateTexture as (...a: unknown[]) => unknown)({ name: 'wood' }, {});
    expect(calls).toEqual(['begin link crate', 'build', 'end 40', 'begin texture wood ?', 'upload', 'end 5']);
  });
  it('a link handed to the driver ends with its promise; a picture uploaded again is told once', async () => {
    const ends: (Promise<unknown> | undefined)[] = [], begins: string[] = [];
    const backend = {
      createRenderPipeline: (_r: unknown, promises: Promise<unknown>[] | null) => { promises?.push(Promise.resolve()); return 'made'; },
      updateTexture: () => {},
    };
    new LinkLog(() => 0).watch(backend);
    setLinkWatcher({ begin: (_k, name) => { begins.push(name); }, end: (_ms, later) => { ends.push(later); } });
    backend.createRenderPipeline({ object: { name: 'a' } }, []);
    backend.createRenderPipeline({ object: { name: 'b' } }, null);
    const grain = { name: 'grain' }, upload = backend.updateTexture as (...a: unknown[]) => void;
    upload(grain, {}); upload(grain, {});
    expect(ends[0]).toBeInstanceOf(Promise);
    expect(ends.slice(1)).toEqual([undefined, undefined]);
    expect(begins).toEqual(['a', 'b', 'grain ?']);
    await ends[0];
  });
  it('a watcher that throws never stops a draw', () => {
    const backend = { createRenderPipeline: () => 'made' };
    new LinkLog(() => 0).watch(backend);
    setLinkWatcher({ begin: () => { throw new Error('x'); }, end: () => { throw new Error('x'); } });
    expect((backend.createRenderPipeline as (...a: unknown[]) => unknown)({}, null)).toBe('made');
  });
});

describe('on the page, under ?xboxdiag=1', () => {
  it('both keys are in the page storage inventory', () => {
    expect(PAGE_SETTING_KEYS).toContain(XBOX_PROGRAMS_CURRENT_KEY);
    expect(PAGE_SETTING_KEYS).toContain(XBOX_PROGRAMS_HISTORY_KEY);
  });

  it('a page that died is shown, large and open, by the next one, and kept behind the run after', () => {
    const first = installXboxDiagnostics(window, '?xboxdiag=1')!;
    noteXboxMemory('match-load', { map: 'MP6' });
    noteXboxMemory('match-first-frame', { worldPresent: true });
    expect(document.querySelector<HTMLElement>('[data-xbox-programs]')!.hidden).toBe(true);
    const kept = localStorage.getItem(XBOX_PROGRAMS_CURRENT_KEY)!;
    first.dispose();
    localStorage.setItem(XBOX_PROGRAMS_CURRENT_KEY, kept);                 // a killed page disposes nothing
    const second = installXboxDiagnostics(window, '?xboxdiag=1')!;
    stop = second.dispose;
    const shown = document.querySelector<HTMLElement>('[data-xbox-programs]')!;
    expect(shown.hidden).toBe(false);
    expect(shown.textContent).toContain('Desert Glory');
    expect(shown.textContent).toContain('stopped without a goodbye');
    expect(second.exportText()).toContain('"programs"');
    const button = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close the last matches')!;
    button.click();
    expect(shown.hidden).toBe(true);
    expect(button.textContent).toBe('Show the last matches');
    button.click();
    expect(shown.hidden).toBe(false);
  });

  it('without the flag: no watcher, no key, no panel', () => {
    expect(installXboxDiagnostics(window, '')).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(document.querySelector('[data-xbox-programs]')).toBeNull();
  });

  it('a frame loop that is let go with the session', () => {
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    installXboxDiagnostics(window, '?xboxdiag=1')!.dispose();
    expect(cancel).toHaveBeenCalled();
    cancel.mockRestore();
  });
});
