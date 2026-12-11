import { describe, expect, it } from 'vitest';
import {
  EXTRA_ADDRESSES, GUEST_ADDRESSES, PARITY_ADDRESSES, PARITY_EVIDENCE, PARITY_INFERRED, PCSX_PARITY_COLUMNS, Sampler,
  type PineReads, type Revision,
} from '../eph/sampler';

/**
 * The parity columns (rig A, 2026-12-04; the controller's ruling relayed by seat-shadow: the probe-column rows'
 * columns as ONE patch, red first). Each word is read only with the Sampler's `parity` option, each address cited
 * per build (PARITY_EVIDENCE) and marked when it rests on the layout alone (PARITY_INFERRED). Driven by a fake PINE.
 * The rows each column is for: +0x14a4 LATER 1318; the cone word and the reticle size LATER 874; the pitch velocity
 * LATER 1498; the foot-plant anchors and flags LATER 1724; the frame time LATER 1322; +0x3c LATER 1571; the teammates'
 * stance request, posture and velocity LATER 672.
 */
const bits = (f: number): number => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, f, true); return b.getUint32(0, true); };

class FakePine implements PineReads {
  readonly words = new Map<number, number>();
  readonly bytes = new Map<number, number>();
  readonly fail = new Set<number>();
  onByte: ((a: number) => void) | null = null;
  reads: number[] = [];
  async read32(a: number): Promise<number> {
    this.reads.push(a);
    if (this.fail.has(a)) throw new Error(`PINE refused 0x${a.toString(16)}`);
    return this.words.get(a) ?? 0;
  }
  async read8(a: number): Promise<number> {
    this.reads.push(a);
    if (this.fail.has(a)) throw new Error(`PINE refused 0x${a.toString(16)}`);
    this.onByte?.(a);
    return this.bytes.get(a) ?? 0;
  }
}

const ACTOR = 0x01a00000;
const NODE = 0x01b00000;
const MATE = 0x01d00000;
const LIST_NODE = 0x01c00000;

/** r0001's two words found by the review of d33c6afae2 (SHOULD-FIX 1), re-read at the source by its fold. */
const R0001_AIM_ORIGIN_EVIDENCE = "decompilation, reading, pending review: FUN_005df450 D:L493888 fills body+0x14a0..+0x14a8 through FUN_005df930's out pointer (the y, +0x14a4, written D:L494100), the aimpoint node over the actor; read FUN_005deec0 D:L493713-493715, FUN_005df3e0 D:L493861-493863 (the r0004 twin's offset)";
const R0001_CONE_EVIDENCE = "decompilation, reading, pending review: FUN_005bd100 D:L474247-474271 writes body+0x5dc through the kit's owner (kit+0x830, the body, set by FUN_005be020 D:L474741 from D:L419568); read FUN_00592260 D:L451561, D:L451571 and D:L464229, D:L464240";

/** r0004's two cites corrected by the review of d33c6afae2 (SHOULD-FIX 2), re-read at the source by its fold. */
const R0004_AIM_ORIGIN_EVIDENCE = "decompilation: r0004 FUN_005e6c20 D4:L536071 fills body+0x14a0..+0x14a8 through FUN_005e7100's out pointer (FUN_005e7100 D4:L536222, the y written D4:L536283), the aimpoint node over the actor; read FUN_005e6690 D4:L535896-535898 (research 256 s7, research 101 LANE-KILL B-06; KILL-LATCH-PC2 captured it)";
const R0004_FRAME_TIME_EVIDENCE = 'decompilation: r0004 FUN_0057bc40 D4:L477296 runs the +0x10d0 timer down by the frame time (+0x2e0), called D4:L457159 as its r0001 twin FUN_00576860 (D:L436638, called D:L418455)';

function console_(rev: Revision): FakePine {
  const c = GUEST_ADDRESSES[rev];
  const p = new FakePine();
  p.words.set(c.guestClock, bits(12.5));
  p.words.set(c.playerActor, ACTOR);
  p.words.set(ACTOR + c.actorPos, bits(100.5));
  p.words.set(ACTOR + c.actorPos + 4, bits(-2.25));
  p.words.set(ACTOR + c.actorPos + 8, bits(640));
  p.words.set(ACTOR + c.rootNode, NODE);
  p.words.set(NODE + 4, bits(5.5));
  p.words.set(ACTOR + c.moveScale, bits(1));
  return p;
}

/** The r0004 console with one teammate (type 2) 10 units from the player in the actor list, posture 2, request 2. */
function matesConsole(): FakePine {
  const p = console_('r0004');
  const e = EXTRA_ADDRESSES.r0004;
  const x = PARITY_ADDRESSES.r0004;
  p.words.set(e.actorList, 2);
  p.words.set(e.actorList + 8, LIST_NODE);
  p.words.set(LIST_NODE + 4, LIST_NODE + 0x10);
  p.words.set(LIST_NODE + 8, ACTOR);
  p.words.set(LIST_NODE + 0x10 + 4, e.actorList + 4);
  p.words.set(LIST_NODE + 0x10 + 8, MATE);
  p.bytes.set(MATE + e.actorType, 2);
  p.words.set(MATE + 0x1c, bits(100.5));
  p.words.set(MATE + 0x20, bits(-2.25));
  p.words.set(MATE + 0x24, bits(650));
  p.words.set(MATE + x.matePosture, 2);
  p.bytes.set(MATE + x.mateStanceRequest, 2);
  p.words.set(MATE + x.mateVelocity, bits(0));
  p.words.set(MATE + x.mateVelocity + 4, bits(0));
  p.words.set(MATE + x.mateVelocity + 8, bits(-65));
  return p;
}

describe('the parity columns (parity option)', () => {
  it('cites each r0004 offset: +0x14a4, +0x60, +0x5dc, +0xe2c/+0xe4c, +0x2e0, +0x3c, +0xf8c/+0xf9c, +0x1060', () => {
    expect(PARITY_ADDRESSES.r0004).toEqual({
      aimOriginHeight: 0x14a4, pitchVelocity: 0x60, coneWord: 0x5dc, reticleSize: 0xe2c, reticleGoal: 0xe4c,
      frameTime: 0x2e0, carriedY: 0x3c, footAnchorLeft: 0xf8c, footAnchorRight: 0xf9c, footFlags: 0x1060,
      matePosture: 0x174, mateStanceRequest: 0x374, mateVelocity: 0x2c,
    });
    expect(PCSX_PARITY_COLUMNS).toEqual([
      'aimOriginH', 'pitchVel', 'coneWord', 'reticleSize', 'reticleGoal', 'frameTime', 'carriedY',
      'footLX', 'footLY', 'footLZ', 'footRX', 'footRY', 'footRZ', 'footFlags', 'mates', 'parityTorn',
    ]);
  });

  it('r0004: +0x14a4 cites its write (FUN_005e7100 from FUN_005e6c20) apart from its read (FUN_005e6690); +0x2e0 read, not inferred', () => {
    expect(PARITY_EVIDENCE.r0004.aimOriginHeight).toBe(R0004_AIM_ORIGIN_EVIDENCE);
    expect(PARITY_EVIDENCE.r0004.frameTime).toBe(R0004_FRAME_TIME_EVIDENCE);
    expect(PARITY_INFERRED.r0004).toEqual(['matePosture', 'mateStanceRequest']);
  });

  it('pins the whole evidence table of each build and both inferred lists', () => {
    expect(PARITY_EVIDENCE).toEqual({
      r0001: {
        aimOriginHeight: R0001_AIM_ORIGIN_EVIDENCE,
        pitchVelocity: 'decompilation: TickAimPitch FUN_00594600 D:L452781-452956 (docs/atlas/data/r0001/labels/gamez-zseal-seal-control-cpp.jsonl: writes "+0x60 actor pitch velocity")',
        coneWord: R0001_CONE_EVIDENCE,
        reticleSize: 'layout: kit+0x84c (m_retsize, its writer r0001 0x5c2670, docs/atlas/data/r0001/data/structs-gamez-zkit-p1.jsonl) with the kit at body+0x5e0, below the +0x1334 word',
        reticleGoal: 'layout: kit+0x86c (m_retsizegoal, writers r0001 0x5c2670 / 0x5c8190) with the kit at body+0x5e0',
        frameTime: 'decompilation: FUN_00576860 D:L436638 runs the overlay cross-fade timer down by the frame time (+0x2e0) (docs/atlas/data/r0001/field-readings/CZSealBody.jsonl)',
        carriedY: 'decompilation: D:L440827, the launch copies +0x3c into the carried y (LATER 1571)',
        footAnchorLeft: 'decompilation: FUN_0054ea80 D:L416913-416969 (viewer footPlant.ts header)',
        footAnchorRight: 'decompilation: FUN_0054ea80 D:L416913-416969 (viewer footPlant.ts header)',
        footFlags: 'decompilation: FUN_0054ea80 D:L416913-416969, bits 6/7 (viewer footPlant.ts header)',
        matePosture: 'decompilation: D:L413265, (short)piVar4[0x5d] (as GUEST tilt posture)',
        mateStanceRequest: 'seal_speed_probe.py:40-41 (desktop@be5578311); FUN_00594cf0 D:L453360-453425 (as STANCE_REQUEST_EVIDENCE)',
        mateVelocity: 'decompilation: FUN_00581c10 D:L442633-442637 (as EXTRA_EVIDENCE velocity)',
      },
      r0004: {
        aimOriginHeight: R0004_AIM_ORIGIN_EVIDENCE,
        pitchVelocity: 'decompilation: r0004 TickAimPitch 0x00599ff0 D4:L493696-493871 writes "+0x60 actor pitch velocity" (docs/atlas/data/r0004/labels/changed-002.jsonl)',
        coneWord: 'decompilation: r0004 0x5c3cb0 writes body+0x5dc at 0x5c4094 (research 321, the weapon crosshairs)',
        reticleSize: 'r0004: CZSealBody+0xe2c "CurrentBloom" (docs/atlas/data/h62/objects.jsonl); kit+0x84c with three r0004 writers 0x5c9b40 / 0x5ca830 / 0x5cf8a0 (research 321), the kit at body+0x5e0',
        reticleGoal: 'r0004: CZSealBody+0xe4c "TargetBloom" (docs/atlas/data/h62/objects.jsonl); kit+0x86c m_retsizegoal',
        frameTime: R0004_FRAME_TIME_EVIDENCE,
        carriedY: 'decompilation: r0004 0x583490 stores +0x1358 = +0x3c at D4:L481404, FUN_0058d710 case 2 D4:L486446 (LATER 1571)',
        footAnchorLeft: 'decompilation: r0004 FUN_00553870 D4:L455508-455563, the latch D4:L455540-455544 (viewer footPlant.ts header)',
        footAnchorRight: 'decompilation: r0004 FUN_00553870 D4:L455508-455563, the latch D4:L455551-455555 (viewer footPlant.ts header)',
        footFlags: 'decompilation: r0004 FUN_00553870 D4:L455508-455563, +0x1060 bits 6/7 (viewer footPlant.ts header)',
        matePosture: 'r0004: +0x174 as the player tilt posture (TILT_ADDRESSES r0004, twin-checked in FUN_00548090)',
        mateStanceRequest: 'r0004: +0x374 as STANCE_REQUEST_EVIDENCE.r0004 (30 of 30 twinned sites)',
        mateVelocity: 'r0004: +0x2c as EXTRA_EVIDENCE.r0004 velocity (twin-checked, every +0x2c site unchanged)',
      },
    });
    expect(PARITY_INFERRED).toEqual({ r0001: ['reticleSize', 'reticleGoal'], r0004: ['matePosture', 'mateStanceRequest'] });
  });

  it('a failed read is null, never 0, and counted in parityErrors; the rest of the row stands', async () => {
    const p = console_('r0004');
    const x = PARITY_ADDRESSES.r0004;
    p.words.set(ACTOR + x.reticleSize, bits(6));
    p.fail.add(ACTOR + x.pitchVelocity);
    p.fail.add(ACTOR + x.footFlags);
    const s = new Sampler(p, 'r0004', { parity: true });
    const row = (await s.sample())!;
    expect(row.pitchVel).toBeNull();
    expect(row.footFlags).toBeNull();
    expect(row.reticleSize).toBe(6);
    expect(row.parityTorn).toBe(0);
    expect(s.parityErrors).toBe(2);
    expect(s.parityTornRows).toBe(0);
  });

  it('a clock that moves during the parity reads flags the row parityTorn 1 (kept, not nulled) and counts parityTornRows', async () => {
    const p = console_('r0004');
    const x = PARITY_ADDRESSES.r0004;
    p.words.set(ACTOR + x.reticleSize, bits(6));
    p.onByte = (a) => { if (a === ACTOR + x.footFlags) p.words.set(GUEST_ADDRESSES.r0004.guestClock, bits(12.5 + 1 / 60)); };
    const s = new Sampler(p, 'r0004', { parity: true });
    const row = (await s.sample())!;
    expect(row.parityTorn).toBe(1);
    expect(row.reticleSize).toBe(6);
    expect(s.parityTornRows).toBe(1);
    expect(s.parityErrors).toBe(0);
  });

  it('r0001 reads the same body words: +0x14a4 and the cone word +0x5dc at the r0004 offsets, each a reading, pending review', () => {
    expect(PARITY_ADDRESSES.r0001).toEqual({
      aimOriginHeight: 0x14a4, pitchVelocity: 0x60, coneWord: 0x5dc, reticleSize: 0xe2c, reticleGoal: 0xe4c,
      frameTime: 0x2e0, carriedY: 0x3c, footAnchorLeft: 0xf8c, footAnchorRight: 0xf9c, footFlags: 0x1060,
      matePosture: 0x174, mateStanceRequest: 0x374, mateVelocity: 0x2c,
    });
    expect(PARITY_EVIDENCE.r0001.aimOriginHeight).toBe(R0001_AIM_ORIGIN_EVIDENCE);
    expect(PARITY_EVIDENCE.r0001.coneWord).toBe(R0001_CONE_EVIDENCE);
  });

  it('off by default: a row carries none of them and reads none of their words', async () => {
    const p = console_('r0004');
    const row = (await new Sampler(p, 'r0004').sample())!;
    expect('aimOriginH' in row).toBe(false);
    expect(p.reads).not.toContain(ACTOR + 0x14a4);
  });

  it('r0004: reads each word off the player actor, the foot flags as a byte', async () => {
    const p = console_('r0004');
    const x = PARITY_ADDRESSES.r0004;
    p.words.set(ACTOR + x.aimOriginHeight!, bits(13.11));
    p.words.set(ACTOR + x.pitchVelocity, bits(-0.5));
    p.words.set(ACTOR + x.coneWord!, bits(0.0101));
    p.words.set(ACTOR + x.reticleSize, bits(6));
    p.words.set(ACTOR + x.reticleGoal, bits(7.5));
    p.words.set(ACTOR + x.frameTime, bits(1 / 30));
    p.words.set(ACTOR + x.carriedY, bits(-8.25));
    [1, 2, 3].forEach((v, i) => p.words.set(ACTOR + x.footAnchorLeft + 4 * i, bits(v)));
    [4, 5, 6].forEach((v, i) => p.words.set(ACTOR + x.footAnchorRight + 4 * i, bits(v)));
    p.bytes.set(ACTOR + x.footFlags, 0xc0);
    const row = (await new Sampler(p, 'r0004', { parity: true }).sample())!;
    expect(row.aimOriginH).toBeCloseTo(13.11, 4);
    expect(row.pitchVel).toBe(-0.5);
    expect(row.coneWord).toBeCloseTo(0.0101, 6);
    expect([row.reticleSize, row.reticleGoal]).toEqual([6, 7.5]);
    expect(row.frameTime).toBeCloseTo(1 / 30, 6);
    expect(row.carriedY).toBe(-8.25);
    expect([row.footLX, row.footLY, row.footLZ, row.footRX, row.footRY, row.footRZ]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(row.footFlags).toBe(0xc0);
    expect(row.parityTorn).toBe(0);
    expect(row.mates).toBe('');
  });

  it('r0001: reads +0x14a4 and the cone word off the player actor', async () => {
    const p = console_('r0001');
    p.words.set(ACTOR + 0x14a4, bits(13.11));
    p.words.set(ACTOR + 0x5dc, bits(0.0101));
    const row = (await new Sampler(p, 'r0001', { parity: true }).sample())!;
    expect(row.aimOriginH).toBeCloseTo(13.11, 4);
    expect(row.coneWord).toBeCloseTo(0.0101, 6);
  });

  it('with the extra walk on: each near character (type 2) gets its posture, stance request and velocity', async () => {
    const p = matesConsole();
    const row = (await new Sampler(p, 'r0004', { extra: true, parity: true, nearRadius: 30 }).sample())!;
    expect(row.mates).toBe(`0x${MATE.toString(16)}:2:2:0.00/0.00/-65.00`);
    expect(String(row.mates)).not.toContain(',');
  });

  it("mates re-reads each kept character's type byte every row: one no longer type 2 leaves the string (no stale pointer)", async () => {
    const p = matesConsole();
    const s = new Sampler(p, 'r0004', { extra: true, parity: true, nearRadius: 30, nearRefreshRows: 1_000_000 });
    expect((await s.sample())!.mates).toBe(`0x${MATE.toString(16)}:2:2:0.00/0.00/-65.00`);
    p.bytes.set(MATE + EXTRA_ADDRESSES.r0004.actorType, 0);
    expect((await s.sample())!.mates).toBe('');
  });

  it('mates applies the near radius every row, as near does: one walked out of it (or kept beyond it) leaves the string', async () => {
    const p = matesConsole();
    const s = new Sampler(p, 'r0004', { extra: true, parity: true, nearRadius: 30, nearRefreshRows: 1_000_000 });
    expect((await s.sample())!.mates).toBe(`0x${MATE.toString(16)}:2:2:0.00/0.00/-65.00`);
    p.words.set(MATE + 0x24, bits(680));   // 40 from the feet: inside the walk's 2 x radius, outside the radius
    const row = (await s.sample())!;
    expect(row.near).toBe('');
    expect(row.mates).toBe('');
    const q = matesConsole();
    q.words.set(MATE + 0x24, bits(680));
    expect((await new Sampler(q, 'r0004', { extra: true, parity: true, nearRadius: 30 }).sample())!.mates).toBe('');
  });

  it("a mate's posture is a signed short: 0xfffe (high half set too) reads -2", async () => {
    const p = matesConsole();
    p.words.set(MATE + PARITY_ADDRESSES.r0004.matePosture, 0x1234fffe);
    const row = (await new Sampler(p, 'r0004', { extra: true, parity: true, nearRadius: 30 }).sample())!;
    expect(row.mates).toBe(`0x${MATE.toString(16)}:-2:2:0.00/0.00/-65.00`);
  });
});
