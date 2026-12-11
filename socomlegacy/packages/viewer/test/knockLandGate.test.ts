import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildGrid, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadSimClips } from '../src/simMap';
import { KNOCK_LAND_GATE_READING, Walker, type WalkInput } from '../src/mover';

/**
 * KNOCK-LAND-GATE-R4 (LATER 1691; simulation track; reading, pending review -- atlas-parity's read, non-author Opus,
 * `w-knockfall-lookahead/reading.md` sha256 a648fbb200af5a583e481e154eb3fd313f092998a28c69833cd572d8f1bddc25, s2.2): a
 * knocked body does not land on its touchdown. r0004 `FUN_005b5660` (PostCheckDIDown; r0001 `FUN_005af930`) runs each
 * frame; with a fall blend ("Fall forward" / "Fall backwards") on top, on the landing frame and every grounded frame
 * after: when the posed root's height `*(+0x2e8) + 4` is at or under the LIMIT -- 4.0 / the ground normal's y `+0x134c`
 * when that is over 0, else 20.0, and at most 20.0 (D4:L508140-508149; r0001 a fixed 4.0, D:L466839) -- the `Land` push
 * (D4:L508150-508158); else the knock `+0x1354..+0x135c` is zeroed and the fall clip's play record `+0x18` set to 3.0
 * (D4:L508159-508169), the body moved across by nothing (`FUN_00552790` under the fall blend).
 *
 * The capture (LOOKAHEAD-STOP-r0004: a capture of the original running, r0004, MP5; zip sha256
 * fd8e5630233b95a2fd48fe4f1b160a550b3769ad067b18a683e2ec22640faa01; trials KB-1, KF-1): KB -- the contact on n 144 (k
 * +11) with knock_vec and vel_w (0, 0, 0) and x, z held (839.853, 902.131); root4 6.707, 5.485, 4.444, 3.545 on the
 * grounded rows under the flat top's limit 4.0; `Land backwards` on n 148, the row after 3.545. KF -- the contact on n
 * 143 on the ramp (n_y 0.96889, limit 4.128); root4 9.217 .. 4.303, 3.344; `Land forward` on n 149. Layer (a) holds the
 * rule on a built floor with the disc's clips (fixtures); layer (b) reads the record's own rows (env
 * `S2U_LOOKAHEAD_STOP_RECORD`, the unzipped record's directory, never committed) and skips without it.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const PACK = fixture('RUN/MOTION_P.ZAR');
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const quad = (pts: number[], ditype: number, path: string): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(pts) });
const floor = (y: number): WorldPoly => quad([-200, y, 200, 200, y, 200, 200, y, -200, -200, y, -200], 3, 'worldmodel/floor');
function world(polys: WorldPoly[]) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

/** KB's knock (the capture's knock_vec on the blast row), the body facing +x as KB's (yaw -90). */
const KB_KNOCK = [-87.289, 47.317, -2.12849];

describe.skipIf(!PACK)(`KNOCK-LAND-GATE-R4: a knocked body holds its fall on the ground until the root is under the limit (LATER 1691)${PACK ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("knocked backward onto a flat floor: at touchdown the fall stays on top (no Land), x and z held, then Land within the fall clip", async () => {
    const sim = await loadSimClips(new FsAssetSource(FIXTURES));
    const w = new Walker(world([floor(0)]));
    w.actionRoots = sim.roots;
    expect(w.place(0, 1, 0)).toBe(true);
    w.state.yaw = -90;
    for (let i = 0; i < 10; i++) w.tick(STILL);
    expect(w.knock(KB_KNOCK, 'fallBackwards')).toBe(true);
    let touchdown = -1, land = -1, wasAir = false;
    let held: [number, number] | null = null, drift = 0;
    for (let i = 0; i < 240 && land < 0; i++) {
      w.tick(STILL);
      const name = w.action?.name;
      if (w.airborne) wasAir = true;
      if (touchdown < 0 && wasAir && !w.airborne) {
        touchdown = i;
        expect(name, 'at touchdown: the fall stays on top').toBe('fallBackwards');
        held = [w.state.x, w.state.z];
      }
      if (touchdown >= 0 && name === 'fallBackwards' && held) drift = Math.max(drift, Math.hypot(w.state.x - held[0], w.state.z - held[1]));
      if (touchdown >= 0 && name === 'landBackwards') land = i;
    }
    expect(touchdown, 'a touchdown').toBeGreaterThan(0);
    expect(land - touchdown, 'the grounded fall holds at least one game frame').toBeGreaterThanOrEqual(2);
    expect(drift, 'x and z held under the zeroed knock').toBeLessThan(0.05);
  }, 60_000);

  // The review's F3 (the Fable review on ATLAS, 2026-11-28, and its follow-up): the hold is the first touchdown's. A second
  // blast during it starts a new fall in the air (`knock`), and the original's gate runs on grounded frames only (its fall's
  // start rewrites the contact store +0x1368 to -1.0, D4:L482790). So the new fall's clock runs at the clip's own rate in
  // the air (not the hold's 3.0), and the flight ends on the floor in the knock's own fall, never replaced in the air.
  it('a second blast during the hold: the new fall runs at its own rate in the air and lands as a knock, not replaced mid-air', async () => {
    const sim = await loadSimClips(new FsAssetSource(FIXTURES));
    const w = new Walker(world([floor(0)]));
    w.actionRoots = sim.roots;
    expect(w.place(0, 1, 0)).toBe(true);
    w.state.yaw = -90;
    for (let i = 0; i < 10; i++) w.tick(STILL);
    expect(w.knock(KB_KNOCK, 'fallBackwards')).toBe(true);
    let wasAir = false, held = false;
    for (let i = 0; i < 240 && !held; i++) { w.tick(STILL); if (w.airborne) wasAir = true; held = wasAir && !w.airborne && w.action?.name === 'fallBackwards'; }
    expect(held, 'held on the ground under the fall').toBe(true);
    expect(w.knock(KB_KNOCK, 'fallBackwards')).toBe(true);
    const steps: number[] = [], names = new Set<string>();
    for (let i = 0; i < 240 && w.airborne; i++) {
      const t0 = w.action?.name === 'fallBackwards' ? w.action.t : null;
      w.tick(STILL);
      names.add(w.action?.name ?? '-');
      if (t0 !== null && w.airborne && w.action?.name === 'fallBackwards') steps.push(w.action.t - t0);
    }
    expect(steps.length, 'the second flight ticks').toBeGreaterThan(4);
    expect(Math.max(...steps), 'the air ticks run the fall at its own rate (1/60), not 3.0').toBeLessThan(1.5 / 60);
    expect([...names], 'never replaced in the air').not.toContain('fall');
  }, 60_000);

  // The review's F2: each of the gate's values pinned by a case that fails when it changes. The limit, its divisor and the
  // cap are r0004 literals (4.0, 20.0; the ground normal's y `+0x134c`, D4:L508140-508149), the rate the literal 0x40400000
  // written to the play's `+0x18` (D4:L508060, D4:L508165), the contact speed stored once (the fall's start writes -1.0,
  // D4:L482790; the gate stores only while it is negative). Run on a real held body at its touchdown.
  type Held = { w: Walker; W: { knockHold_: { ny: number; contact: number } | null; knockGate(): boolean; knockFallRoot(a: unknown): number | null; action_: { t: number } | null } };
  const heldAtTouchdown = async (): Promise<Held> => {
    const sim = await loadSimClips(new FsAssetSource(FIXTURES));
    const w = new Walker(world([floor(0)]));
    w.actionRoots = sim.roots;
    expect(w.place(0, 1, 0)).toBe(true);
    w.state.yaw = -90;
    for (let i = 0; i < 10; i++) w.tick(STILL);
    expect(w.knock(KB_KNOCK, 'fallBackwards')).toBe(true);
    let wasAir = false;
    for (let i = 0; i < 240; i++) {
      w.tick(STILL);
      if (w.airborne) wasAir = true;
      if (wasAir && !w.airborne) break;
    }
    const W = w as unknown as Held['W'];
    expect(W.knockHold_, 'held at its touchdown').not.toBeNull();
    return { w, W };
  };

  it('the limit is 4.0 over the ground normal y: a normal putting the limit just over the root lands, just under holds', async () => {
    expect(KNOCK_LAND_GATE_READING).toEqual({ limit: 4.0, cap: 20.0, rate: 3.0 });
    const over = await heldAtTouchdown(), root = over.W.knockFallRoot(over.W.action_)!;
    expect(root, 'the touchdown root over the flat limit 4.0').toBeGreaterThan(4.0);
    over.W.knockHold_!.ny = 4.0 / (root + 0.01);                        // limit root + 0.01
    expect(over.W.knockGate(), 'limit just over the root: Land').toBe(true);
    const under = await heldAtTouchdown();
    under.W.knockHold_!.ny = 4.0 / (under.W.knockFallRoot(under.W.action_)! - 0.01);
    expect(under.W.knockGate(), 'limit just under the root: held').toBe(false);
  }, 60_000);

  it('a ground normal with no rise (n_y <= 0) takes the cap 20.0: the root under it lands', async () => {
    const h = await heldAtTouchdown();
    expect(h.W.knockFallRoot(h.W.action_)!).toBeLessThan(20.0);
    h.W.knockHold_!.ny = 0;
    expect(h.W.knockGate()).toBe(true);
  }, 60_000);

  it('held on the ground the fall clip runs at 3.0: its clock steps 3/60 a tick', async () => {
    const { w, W } = await heldAtTouchdown();
    const t0 = W.action_!.t;
    w.tick(STILL);
    expect(W.knockHold_, 'still held').not.toBeNull();
    expect(W.action_!.t - t0).toBeCloseTo(3 / 60, 9);
  }, 60_000);

  it("the touchdown's contact speed is kept through the hold and is the landing's", async () => {
    const { w, W } = await heldAtTouchdown();
    const contact = W.knockHold_!.contact;
    expect(contact, 'a fall speed at the touchdown').toBeGreaterThan(10);
    for (let i = 0; i < 240 && W.knockHold_; i++) w.tick(STILL);
    expect(w.landing?.speed).toBeCloseTo(contact, 9);
  }, 60_000);
});

const RECORD = process.env.S2U_LOOKAHEAD_STOP_RECORD;
const HAS_RECORD = !!RECORD && existsSync(join(RECORD, 'trials', 'KB-1.tsv.gz'));

describe.skipIf(!HAS_RECORD)(`KNOCK-LAND-GATE-R4 on the record: LOOKAHEAD-STOP-r0004's KB/KF rows obey the gate${HAS_RECORD ? '' : ' (SKIPPED: S2U_LOOKAHEAD_STOP_RECORD unset -- the record is local only, never committed)'}`, () => {
  const rows = (name: string): Record<string, string>[] => {
    const lines = gunzipSync(readFileSync(join(RECORD!, 'trials', `${name}.tsv.gz`))).toString('utf8').split('\n').filter((l) => l && !l.startsWith('#'));
    const head = lines[0]!.split('\t');
    return lines.slice(1).map((l) => Object.fromEntries(l.split('\t').map((v, i) => [head[i]!, v])));
  };
  for (const [name, landName] of [['KB-1', 'Land backwards'], ['KF-1', 'Land forward']] as const) {
    it(`${name}: the knock zeroed at the contact, Land on the first grounded row whose root4 <= min(20, 4 / n_y), the row before over it`, () => {
      const r = rows(name);
      const contact = r.findIndex((q, i) => i > 0 && r[i - 1]!.ground_bit === '1' && q.ground_bit === '0');
      expect(contact).toBeGreaterThan(0);
      expect((r[contact]!.knock_vec ?? '').split(' ').map(Number).every((v) => v === 0)).toBe(true);
      const landRow = r.findIndex((q, i) => i > contact && (q.blend_name ?? '').startsWith(landName));
      expect(landRow).toBeGreaterThan(contact);
      const limit = (q: Record<string, string>): number => { const ny = Number((q.ground_n ?? '').split(' ')[1]); return ny > 0 ? Math.min(20, 4 / ny) : 20; };
      const before = r[landRow - 1]!;
      expect(Number(before.root4)).toBeLessThanOrEqual(limit(before));        // the frame the gate saw under the limit
      expect(Number(r[landRow - 2]!.root4)).toBeGreaterThan(limit(r[landRow - 2]!));
      for (let i = contact; i < landRow - 1; i++) expect(Number(r[i]!.root4)).toBeGreaterThan(limit(r[i]!));
    });
  }
});
