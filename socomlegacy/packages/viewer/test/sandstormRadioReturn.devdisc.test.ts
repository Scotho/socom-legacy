import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { surfaceMaterial } from '@s2u/scene';
import { ActionPage } from '../src/actionPage';
import { actionRayDetail } from '../src/equipment';
import { forkGround } from '../src/worldState';
import { groundGrid, simMapFromBytes, WorldState } from '../src/sim';

/**
 * MP73's radio between two strikes (research 174 section 11.8), on the disc's own programs. `airstrike_1/2` turn the node
 * both radios hang on off, wait 3 s, call `airstrike` with flag 0x200 -- the caller held until the helicopter's program
 * ends (`FUN_0025d5c0`'s tick `FUN_0025d550`, D:L107466-107480) -- then wait 7 s and turn the node on, and 20 s more
 * before they end. MEASURED on the original (r0004, Shadow PC 3, 2026-12-22): the prompt back 35.4-36.4 s after a DUNES
 * call (one, watched about once a second); after each of three CLIFFS calls absent at 31-33 s and there at the next look, 41-42 s; the first rocket 241-243, 258
 * and 273 frames after the three calls of one round; DUNES after three CLIFFS calls, and the first call of a new round,
 * on the first pattern again.
 */
const DISC = process.env.SOCOM_DISC, FILE = DISC ? resolve(DISC, 'RUN/MP73.ZDB') : '';
const HAVE = FILE !== '' && existsSync(FILE);
const DT = 1 / 60, PARENT = 'worldmodel/radio_control=radio_control/radio_call';
type Row = 'radio_call_1' | 'radio_call_2';

describe.skipIf(!HAVE)(`MP73's radio comes back when the helicopter's program has ended${HAVE ? '' : ' (SKIPPED: SOCOM_DISC with RUN/MP73.ZDB)'}`, () => {
  let loaded: ReturnType<typeof simMapFromBytes>;
  beforeAll(() => { loaded = simMapFromBytes(new Uint8Array(readFileSync(FILE)), 'RUN/MP73.ZDB'); }, 60_000);
  const setUp = (plate: Row = 'radio_call_1') => {
    const ground = forkGround(loaded.ground), grid = groundGrid(ground), rockets: number[] = [];
    let t = 0;
    const room = new WorldState(loaded.meta!, ground, grid, { fire: () => { rockets.push(t); } });
    // The page: its own world, told the room's node flags and, at a call, the room's journal.
    const pageGround = forkGround(loaded.ground), pageGrid = groundGrid(pageGround), page = new WorldState(loaded.meta!, pageGround, pageGrid, {});
    room.applyInitial(); page.applyInitial();
    // The crosshair: over `radio_call_1` as before; for the other plate the first look, at its own polygons' middle, that names it.
    const at = loaded.meta!.actions.find((a) => a.node === plate)!.at, one = plate === 'radio_call_1';
    const middle = (): number[] => {
      const g = loaded.ground, sum = [0, 0, 0];
      let n = 0;
      for (const w of g.owners.filter((o) => o.path.includes(plate))) for (let k = 0, o = 0; k < w.first + w.count; o += g.fields[k * 6]! * 3, k++) if (k >= w.first) {
        for (let j = 0; j < g.fields[k * 6]!; j++, n++) for (let c = 0; c < 3; c++) sum[c]! += g.points[o + j * 3 + c]!;
      }
      return sum.map((v) => v / n);
    };
    const to = one ? at : middle();
    const look = (dx: number, dz: number) => { const e = [to[0]! + dx, to[1]! + 6, to[2]! + dz] as const; return { eye: e, far: [0, 1, 2].map((k) => e[k]! + (to[k]! - e[k]!) * 3) }; };
    const names = (l: ReturnType<typeof look>): string => actionRayDetail(pageGrid, l.eye, l.far, loaded.meta!.actions, (n) => surfaceMaterial(n, '')).pick?.path ?? '';
    const looks = one ? [look(-12, -14)] : [[-12, -14], [-14, -12], [-12, 14], [12, -14], [12, 14], [-18, 0], [0, -18], [18, 0], [0, 18]].map(([x, z]) => look(x!, z!));
    const { eye, far } = looks.find((l) => names(l).endsWith(plate)) ?? looks[0]!;
    const actions = new ActionPage({ world: () => page, feet: () => [eye[0], to[1]! - 12, eye[2]], aim: () => ({ eye, far }), net: () => null, team: () => 'terrorist' });
    const index = (row: Row): number => loaded.meta!.actions.findIndex((a) => a.node === row);
    const step = (seconds: number): void => {
      for (let i = 0; i < Math.round(seconds / DT); i++) { t += DT; room.step(DT); page.step(DT); for (const s of [PARENT]) if (page.isActive(s) !== room.isActive(s)) page.setActive(s, room.isActive(s)); }
    };
    const call = (row: Row): boolean => {
      const took = room.executeAction(loaded.meta!.actions[index(row)]!.valve, true);
      if (took) actions.event({ type: 'action', action: index(row), by: 1, presentation: room.presentationState() });
      return took;
    };
    /** Steps until the radio's node is on again; seconds from now. */
    const back = (): number => { const from = t; for (let i = 0; i < 70 / DT; i++) { step(DT); if (room.isActive(PARENT)) break; } return t - from; };
    /** To `seconds` after the start (the call, when it was the first thing done). */
    const until = (seconds: number): void => { while (t < seconds - DT / 2) step(DT); };
    /** Cross on the plate: null when no menu opens (the press taken all the same), else the rows the menu draws, by their record's node. */
    const cross = (): string[] | null => {
      expect(actions.action(), 'the button is the radio\'s').toBe(true);
      return actions.takeNodeActionAsk() ? drawn() : null;
    };
    /** The rows a menu opened by its own button draws (`tauntMenu` draws the enabled ones alone). */
    const drawn = (): string[] => actions.nodeAction()!.rows.filter((r) => r.enabled).map((r) => loaded.meta!.actions[Number(r.key.split(':')[1])]!.node);
    return { room, page, actions, index, step, until, cross, drawn, call, back, rockets, now: () => t, pick: () => actionRayDetail(pageGrid, eye, far, loaded.meta!.actions, (n) => surfaceMaterial(n, '')).pick };
  };

  // CLIFFS is watched every 9 to 11 s only, so its bounds are wide; DUNES' are the measurement's.
  it.each([['radio_call_1', 33, 41], ['radio_call_2', 35.4, 36.4]] as const)('%s: no prompt for either target until the original\'s time (%d to %d s), then the prompt', (row, after, before) => {
    const g = setUp();
    expect(g.pick()?.path, 'the crosshair is on the radio').toContain(PARENT);
    expect(g.actions.prompt()).toBe('helo');
    expect(g.call(row)).toBe(true);
    for (const s of [1, 10, 9, 13]) {                            // 1, 11, 20, 33 s after the call
      g.step(s);
      expect(g.room.isActive(PARENT), `${g.now().toFixed(0)} s: the room's radios are off, both of them`).toBe(false);
      expect(g.actions.prompt(), `${g.now().toFixed(0)} s: no prompt on the page`).toBeNull();
    }
    const at = g.now() + g.back();
    expect(at).toBeGreaterThan(after);
    expect(at).toBeLessThan(before);
    expect(g.actions.prompt(), 'the radio is back: the prompt with it, its program still running (FUN_005937c0 asks no run)').toBe('helo');
  }, 60_000);

  /**
   * MEASURED on the original (r0004, Shadow PC 3, 2026-12-22, one call each, n = 1; the crosshair on `radio_call_1`'s
   * plate, CLIFFS' own record): after CLIFFS Cross opened no menu at 41.2, 46.4 and 51.5 s, the prompt on the screen, and
   * at 56.6 s opened it with both targets; after DUNES it opened at 41.0 s and listed CLIFFS alone. The rule (a reading):
   * the press asks `FUN_002b46f0` of the plate's own record, each row of its own.
   */
  it('the measured cases, on the page: after CLIFFS the prompt without a menu at 41.2, 46.4 and 51.5 s, and both targets at 56.6 s', () => {
    const g = setUp();
    expect(g.pick()?.path).toMatch(/radio_call_1$/);
    expect(g.cross(), 'before any call').toEqual(['radio_call_1', 'radio_call_2']);
    expect(g.call('radio_call_1')).toBe(true);
    for (const s of [41.2, 46.4, 51.5]) {
      g.until(s);
      expect(g.actions.prompt(), `${s} s`).toBe('helo');
      expect(g.cross(), `${s} s`).toBeNull();
    }
    g.until(56.6);
    expect(g.actions.prompt()).toBe('helo');
    expect(g.cross()).toEqual(['radio_call_1', 'radio_call_2']);
  }, 60_000);

  it('the measured case, on the page: after DUNES the menu opens at 41.0 s and lists CLIFFS alone', () => {
    const g = setUp();
    expect(g.pick()?.path).toMatch(/radio_call_1$/);
    expect(g.call('radio_call_2')).toBe(true);
    g.until(41);
    expect(g.actions.prompt()).toBe('helo');
    expect(g.cross()).toEqual(['radio_call_1']);
  }, 60_000);

  it('a reading, not measured: with the crosshair on radio_call_2\'s plate the two change places', () => {
    const dunes = setUp('radio_call_2');
    expect(dunes.pick()?.path).toMatch(/radio_call_2$/);
    expect(dunes.call('radio_call_2')).toBe(true);
    dunes.until(41);
    expect(dunes.actions.prompt()).toBe('helo');
    expect(dunes.cross(), 'after DUNES the press is refused').toBeNull();
    const cliffs = setUp('radio_call_2');
    expect(cliffs.call('radio_call_1')).toBe(true);
    cliffs.until(41);
    expect(cliffs.cross(), 'after CLIFFS the menu lists DUNES').toEqual(['radio_call_2']);
  }, 60_000);

  it('a reading, not measured: the menu opened by its own button on the busy plate lists the free target', () => {
    const g = setUp();
    g.call('radio_call_1');
    g.until(41);
    expect(g.cross()).toBeNull();
    expect(g.drawn()).toEqual(['radio_call_2']);
  }, 60_000);

  // RADIO_SAME_ROW_BUSY_READING: 55.5 s by the disc (3 + 25.5 + 7 + 20). The recording brackets it: shut at 51.5 s, open at 56.6 s.
  it('the row called is refused while its own program runs, the other row is not; the page refuses as the room does', () => {
    const g = setUp();
    g.call('radio_call_1');
    g.back();
    expect(g.room.actionRefusal(g.index('radio_call_1'))).toBe('busy');
    expect(g.page.actionRefusal(g.index('radio_call_1')), 'the page refuses as the room does').toBe('busy');
    expect(g.room.actionRefusal(g.index('radio_call_2'))).toBeNull();
    for (let i = 0; i < 40 / DT && g.room.actionRefusal(g.index('radio_call_1')) !== null; i++) g.step(DT);
    expect(g.now(), 'CLIFFS is taken again 55.5 s after its call').toBeGreaterThan(55.3);
    expect(g.now()).toBeLessThan(55.9);
    expect(g.room.actionRefusal(g.index('radio_call_1'))).toBeNull();
    expect(g.page.actionRefusal(g.index('radio_call_1'))).toBeNull();
  }, 60_000);

  it('the three patterns take turns in the disc\'s order, each target on its own count, a new round from the first', () => {
    const g = setUp();
    const strike = (row: Row): [number, number] => {
      g.rockets.length = 0;
      const from = g.now();
      expect(g.call(row)).toBe(true);
      g.step(70);
      // The page's own valves follow the room's (its helicopter's program branches on them).
      for (const v of ['strikecliffs', 'strikedunes']) expect(new Map(g.page.presentationState().valves).get(v) ?? 0, v).toBe(g.room.valve(v));
      return [Math.round((g.rockets[0]! - from) * 10) / 10, g.rockets.length];
    };
    const first = strike('radio_call_1');
    expect([first, strike('radio_call_1'), strike('radio_call_1')]).toEqual([[8, 12], [8.5, 11], [9, 13]]);
    expect(strike('radio_call_2'), 'DUNES after three CLIFFS: its own count').toEqual([8, 12]);
    expect(strike('radio_call_1'), 'CLIFFS again: the first pattern after the third').toEqual([8, 12]);
    expect(strike('radio_call_1')).toEqual([8.5, 11]);
    g.room.reset(); g.page.reset();
    expect(strike('radio_call_1'), 'a new round').toEqual([8, 12]);
  }, 120_000);
});
