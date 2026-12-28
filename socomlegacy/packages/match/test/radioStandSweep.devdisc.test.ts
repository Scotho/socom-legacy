// @vitest-environment jsdom
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { probeGround, surfaceMaterial } from '@s2u/scene';
import { FlyCamera } from '../../viewer/src/camera';
import { actionRayDetail } from '../../viewer/src/equipment';
import { actionAtPick } from '../../viewer/src/mapActions';
import { loadSimMap } from '../../viewer/src/simMap';
import { encodeCommands, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { WalkMode } from '../../viewer/src/walk';
import { Room, type Conn } from '../src/room';

/**
 * Sandstorm piece 7 (lane MAPS, 2026-12-19; `RADIO_ACTION_PICK_READING`; the main controller's ask): THE STAND SWEEP. For
 * every place around MP73's radio where the PAGE shows the CALL AIRSTRIKE prompt, does the ROOM take the row's press?
 *
 * The page is the real one: a `WalkMode` (jsdom) on the disc's MP73 hull, its own camera pass placing the third-person
 * eye (`lookAim`: the drawn eye and the reticle's far point), its commands tapped into the actual `Room` one a tick, so
 * the room's cone holds the frames a real page would have sent. At each stand (a grid of feet around the radio, each
 * settled on its floor) the page looks toward the radio over a fan of yaws and pitches; wherever the page's own action
 * query (`actionRayDetail`, as `ActionPage.pickAt`) names a tcm record in reach -- the prompt -- the row's request is
 * sent as `ActionPage.pickRow` sends it (the surface the ray names, the eye it left), and the room's answer read:
 * taken, or dropped with its word. `busy` (the strike already running) counts as admitted: it is refused after the pick.
 *
 * A measurement of the PORT AGAINST ITSELF (its page against its room), NOT of the original: where the original offers
 * and takes the press is not captured -- that needs a two-console capture of the original (the lane's C5), which a
 * one-console rig cannot take. Measured 2026-12-19T08:57Z at f58838a080 (the exact-path re-pick before the review's F2):
 * 475 stands, 429 settled, 116 with the prompt shown, 116 admitted (57 taken, 59 `busy`), 0 refused, 0 rig skips --
 * about three minutes on the hub. `RADIO_SWEEP=coarse` walks every 8 u instead of 4. It writes its table to SWEEP_OUT
 * when that is set.
 */
const disc = process.env.SOCOM_DISC;
const have = !!disc && existsSync(resolve(disc, 'RUN', 'MP73.ZDB'));
type V3 = [number, number, number];

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

describe.skipIf(!have)(`MP73's radio: every stand where the page shows the prompt, against the room${have ? '' : ' (SKIPPED: SOCOM_DISC with RUN/MP73.ZDB)'}`, () => {
  it('sweeps the stands and the looks, and counts the presses the room refuses', async () => {
    const map = await loadSimMap(new FsAssetSource(disc!), 'RUN/MP73.ZDB');
    let now = 0;
    const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 100_000 });   // one long round: a round's end is not this sweep's subject
    const clients = [new Client(), new Client()];
    clients.forEach((c, i) => room.hello(i + 1, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${i + 1}`, map: 'MP73' }, `192.0.2.${i + 1}`));
    room.step();
    const actor = [1, 2].find((id) => room.player(id)!.team === 'terrorist')!, other = 3 - actor;
    const p = room.player(actor)!;
    const actions = room.world.meta.actions;
    const row = actions.findIndex((a) => a.node === 'radio_call_1');
    const radio = actions[row]!;

    // The page: a real WalkMode on the same hull, its commands the room's.
    const canvas = document.createElement('canvas');
    canvas.setPointerCapture = () => undefined;
    canvas.releasePointerCapture = () => undefined;
    canvas.hasPointerCapture = () => false;
    const fly = new FlyCamera(canvas);
    const walk = new WalkMode(fly);
    walk.setGround(map.ground, [radio.at[0], radio.at[1], radio.at[2]], map.grid);
    fly.groundWish = () => ({ forward: 0, right: 0, boost: false });
    let seq = 0, otherSeq = 0, gone = false;
    const tick = (cmd: Omit<Command, 'seq'>): void => {
      room.binary(actor, encodeCommands({ viewTick: room.tick, commands: [{ ...cmd, seq: ++seq }] }));
      const o = room.player(other);
      if (!o && !gone) { gone = true; console.log(`RADIOSWEEP the other seat left at tick ${room.tick}: ${JSON.stringify(clients[other - 1]!.events.slice(-4))}`); }
      if (o) room.binary(other, encodeCommands({ viewTick: room.tick, commands: [{ seq: ++otherSeq, forward: 0, right: 0, yaw: (otherSeq % 360), pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }] }));   // it turns on the spot: an idle seat is kicked, and its side's emptying ends the round
      now += 1000 / TICK_HZ;
      room.step();
    };
    walk.setNetTap((cmd) => tick(cmd));
    type PageWalker = { state: { x: number; y: number; z: number; yaw: number }; place(x: number, y: number, z: number): void; airborne: boolean };
    const pageWalker = (): PageWalker | null => (walk as unknown as { walker: PageWalker | null }).walker;
    const frames = (n: number, yaw: number, pitch: number): void => { for (let f = 0; f < n; f++) { fly.setPose({ yaw, pitch }); walk.frame(1 / 60); } };

    const rows: { feet: V3; yaw: number; pitch: number; pick: string; eye: V3; answer: string }[] = [];
    const stands: V3[] = [];
    // The whole disc of the record's range and 8 u past it, every 4 u (RADIO_SWEEP=coarse: every 8 u).
    const R = radio.range + 8, STEP = process.env.RADIO_SWEEP === 'coarse' ? 8 : 4;
    for (let dx = -R; dx <= R; dx += STEP) for (let dz = -R; dz <= R; dz += STEP) {
      if (Math.hypot(dx, dz) > R) continue;
      const x = radio.at[0] + dx, z = radio.at[2] + dz;
      for (const floor of probeGround(map.grid, x, z)) {
        if (floor.normal[1] < 0.7 || Math.abs(floor.y - radio.at[1]) > 40) continue;
        stands.push([x, floor.y, z]);
      }
    }
    let settled = 0, shown = 0, rigSkips = 0;
    for (const stand of stands) {
      fly.setPose({ x: stand[0], y: stand[1] + 15, z: stand[2], yaw: 0, pitch: 0 });
      walk.setMode('fly'); walk.setMode('walk');
      const pw = pageWalker();
      if (!pw) continue;
      pw.place(stand[0], stand[1] + 2, stand[2]);
      p.sim.walker.place(stand[0], stand[1] + 2, stand[2]);
      frames(30, 0, 0);
      const feet = walk.feet();
      const rs = p.sim.walker.state;
      if (!feet || pw.airborne || Math.hypot(feet[0] - rs.x, feet[1] - rs.y, feet[2] - rs.z) > 0.5) continue;   // the two movers must stand together
      settled++;
      const base = Math.atan2(radio.at[0] - feet[0], radio.at[2] - feet[2]) * 180 / Math.PI;
      let pressedHere = false;
      for (const flip of [0, 180]) for (const dyaw of [0, -8, 8, -16, 16]) for (const pitch of [0, 10, -10, 20, -20, 30, -30]) {
        if (pressedHere) break;
        const yaw = base + flip + dyaw;
        frames(12, yaw, pitch);
        const aim = walk.lookAim();
        const at = walk.feet();
        if (!aim || !at) continue;
        const pick = actionRayDetail(map.grid, aim.eye, aim.far, actions, (n) => surfaceMaterial(n, '')).pick;
        if (!pick) continue;
        const current = actionAtPick(actions, pick, at, (v) => room.world.valve(v));
        if (!current?.tcm) continue;
        // The prompt shows. Press the row as the page does -- in a round in play, both seats in it and the actor alive
        // where the page stands (a rig check, not a verdict: a row outside these is not counted).
        const rf = p.sim.walker.state;
        const phase = (room as unknown as { state: { phase: string } }).state.phase;
        if (phase !== 'play' || !room.player(other) || !p.alive || Math.hypot(at[0] - rf.x, at[1] - rf.y, at[2] - rf.z) > 0.5) { rigSkips++; continue; }
        shown++; pressedHere = true;
        room.takeDrops();
        room.text(actor, { type: 'action', seq, action: row, surface: { path: pick.path, point: [pick.point[0], pick.point[1], pick.point[2]] }, eye: [aim.eye[0], aim.eye[1], aim.eye[2]] });
        frames(2, yaw, pitch);
        const drops = Object.keys(room.takeDrops() ?? {}).filter((k) => k.startsWith('action'));
        rows.push({ feet: [at[0], at[1], at[2]], yaw, pitch, pick: pick.path, eye: [aim.eye[0], aim.eye[1], aim.eye[2]], answer: drops.join(',') || 'taken' });
      }
    }
    const admitted = rows.filter((r) => r.answer === 'taken' || r.answer === 'action: busy');
    const refused = rows.filter((r) => !(r.answer === 'taken' || r.answer === 'action: busy'));
    const tally: Record<string, number> = {};
    for (const r of rows) tally[r.answer] = (tally[r.answer] ?? 0) + 1;
    const summary = { step: STEP, stands: stands.length, settled, shown, admitted: admitted.length, refused: refused.length, rigSkips, tally };
    console.log(`RADIOSWEEP ${JSON.stringify(summary)}`);
    for (const r of refused.slice(0, 40)) console.log(`RADIOSWEEP refused ${r.answer} feet ${r.feet.map((v) => v.toFixed(1)).join(',')} yaw ${r.yaw.toFixed(0)} pitch ${r.pitch} eye ${r.eye.map((v) => v.toFixed(1)).join(',')} pick ${r.pick}`);
    if (process.env.SWEEP_OUT) writeFileSync(process.env.SWEEP_OUT, JSON.stringify({ summary, rows }, null, 1));
    expect(shown, 'stands where the page shows the prompt').toBeGreaterThan(0);
    // The rig's own health: the other seat stayed, and no press was skipped for a rig reason (a round not in play, the
    // actor dead, the two movers apart). A skip would hide a stand from the count.
    expect(gone, 'the other seat stayed in the room').toBe(false);
    expect(rigSkips, 'presses skipped for a rig reason').toBe(0);
    expect(refused.map((r) => `${r.answer} @ ${r.feet.map((v) => v.toFixed(1)).join(',')}`)).toEqual([]);
  }, 600_000);
});
