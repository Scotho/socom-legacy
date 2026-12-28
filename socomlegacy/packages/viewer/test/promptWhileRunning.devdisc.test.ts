import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ClientEvent } from '../src/net/protocol';
import { ActionPage } from '../src/actionPage';
import { isGateLeverProgram } from '../src/gates';
import { ACTION_TYPE_CODES } from '../src/mapActions';
import { simMapFromBytes, WorldState } from '../src/sim';

/**
 * PROMPT_WHILE_RUNNING_READING (research 174 section 11.8) off Sandstorm: MP11's first gate lever. The original offers an
 * action by its type and reach (`FUN_005937c0`), and asks whether its program runs only at the press (`FUN_00592d50`
 * D:L452009). So the lever's prompt stays for the 3.8 s its program runs, and a press in that time sends nothing.
 */
const DISC = process.env.SOCOM_DISC;
const bytes = (stem: string): Uint8Array | null => { const f = DISC ? resolve(DISC, `RUN/${stem}.ZDB`) : ''; return f && existsSync(f) ? new Uint8Array(readFileSync(f)) : null; };
const HAVE = bytes('MP11') !== null;
const STEMS = ['MP1', 'MP2', 'MP5', 'MP6', 'MP7', 'MP8', 'MP9', 'MP10', 'MP11', 'MP12', 'MP51', 'MP52', 'MP53', 'MP61', 'MP62', 'MP64', 'MP71', 'MP72', 'MP73', 'MP81', 'MP82', 'MP83'];

describe.skipIf(!HAVE)(`a disc switch keeps its prompt while its program runs${HAVE ? '' : ' (SKIPPED: SOCOM_DISC with RUN/MP11.ZDB)'}`, () => {
  it("MP11's gate lever: the prompt all through the pull, and a second press sends nothing", () => {
    const map = simMapFromBytes(bytes('MP11')!, 'RUN/MP11.ZDB'), meta = map.meta!;
    const world = new WorldState(meta, map.ground, map.grid, {});
    world.applyInitial();
    const i = meta.actions.findIndex((a) => a.valve === 'gate1'), record = meta.actions[i]!;
    expect(isGateLeverProgram(world.program(record.anims[0]!)!.program)).toBe(true);
    const sent: ClientEvent[] = [];
    // The point looked at: the middle of the lever's own collision polygons.
    const g = map.ground, starts: number[] = [], pts: number[][] = [];
    for (let k = 0, o = 0; k < g.fields.length / 6; k++) { starts.push(o); o += g.fields[k * 6]! * 3; }
    for (const w of g.owners.filter((x) => x.path === record.path || x.path.startsWith(`${record.path}/`))) for (let k = w.first; k < w.first + w.count; k++) {
      for (let j = 0, o = starts[k]!; j < g.fields[k * 6]!; j++) pts.push([g.points[o + j * 3]!, g.points[o + j * 3 + 1]!, g.points[o + j * 3 + 2]!]);
    }
    expect(pts.length, "the lever's collision").toBeGreaterThan(0);
    const at = [0, 1, 2].map((k) => pts.reduce((t, q) => t + q[k]!, 0) / pts.length);
    let eye: [number, number, number] = [0, 0, 0];
    const page = new ActionPage({
      world: () => world, feet: () => [eye[0], eye[1] - 10, eye[2]], team: () => 'seal',
      aim: () => ({ eye, far: [0, 1, 2].map((k) => eye[k]! + (at[k]! - eye[k]!) * 4) as [number, number, number] }),
      net: () => ({ role: 'player', send: (ev: ClientEvent) => { sent.push(ev); }, lastSeq: () => 7 }),
    });
    // From whichever side of the lever shows one of its faces first.
    look: for (const r of [12, 8, 16, 5]) for (const up of [2, 6, -4]) for (let d = 0; d < 360; d += 10) {
      eye = [at[0]! + r * Math.sin(d * Math.PI / 180), at[1]! + up, at[2]! + r * Math.cos(d * Math.PI / 180)];
      if (page.target()?.action === i) break look;
    }
    expect(page.target()?.action, 'the lever under the crosshair').toBe(i);
    const shown = page.prompt();
    expect(shown).not.toBeNull();
    expect(world.executeAction(record.valve, false, true)).toBe(true);
    let held = 0;
    while (world.actionRefusal(i) === 'busy' && held < 10) {
      expect(page.prompt(), `${held.toFixed(2)} s into the pull`).toBe(shown);
      page.action();
      world.step(1 / 60); held += 1 / 60;
    }
    expect(held).toBeGreaterThan(3.5);
    expect(held).toBeLessThan(4.1);
    expect(sent, 'nothing was sent while it ran').toEqual([]);
    page.action();
    expect(sent.map((e) => e.type)).toEqual(['action']);
  }, 60_000);

  it("every multiplayer switch whose node is on while its program runs: MP11's and MP62's gate levers and Sandstorm's radios", () => {
    const shown: string[] = [];
    for (const stem of STEMS) {
      const b = bytes(stem);
      if (!b) continue;
      const map = simMapFromBytes(b, `RUN/${stem}.ZDB`), meta = map.meta;
      for (const [i, a] of (meta?.actions ?? []).entries()) {
        if (a.typeCode !== ACTION_TYPE_CODES['SWITCH']) continue;
        const world = new WorldState(meta!, map.ground, map.grid, {});
        world.applyInitial();
        world.executeAction(a.valve, true);
        let both = 0;
        for (let k = 0; k < 60 * 60; k++) { world.step(1 / 60); if (world.isActive(a.path) && world.actionRefusal(i) !== null) both++; }
        if (both) { shown.push(`${stem} ${a.node}`); console.log(`PROMPT_WHILE_RUNNING ${stem} ${a.node} ${(both / 60).toFixed(1)} s`); }
      }
    }
    expect(shown).toEqual(['MP11 epanel_di1', 'MP11 epanel_di2', 'MP62 epanel_di1', 'MP62 epanel_di2', 'MP62 epanel_di3', 'MP73 radio_call_1', 'MP73 radio_call_2']
      .filter((s) => bytes(s.split(' ')[0]!)));
  }, 300_000);
});
