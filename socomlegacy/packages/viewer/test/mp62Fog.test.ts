import { describe, expect, it } from 'vitest';
import type { FogSettings } from '../src/fog';
import type { LoadedMap } from '../src/loadMap';
import {
  CAMERA_PARAMS_SAVE_READING, CameraFog, MP62_FOG_AXIS_READING, MP62_FOG_REGION_MASK, MP62_FOG_ZERO_BELOW, MP62_PARAMS_TRACK_READING,
  MP62_SCRIPT_UNDER_LENS_READING, mp62FogZero, mp62IndoorsFog, mp62LensFog, NO_CAMERA_KEY_READING,
} from '../src/matchCore';
import * as core from '../src/matchCore';

/**
 * LATER 1669 MP62-FOG-ZERO (atlas lead L96; research 456 s4; reading, pending review): r0004's twin of
 * `zdb::CCamera::RestoreParams` (r0001 `FUN_002915f0`, which restores the saved colour +0x200..+0x20c into +0xd0..+0xdc
 * unconditionally, D:L137535-137538) writes 0,0,0,0 instead (D4:L145337-145359) when the region gate passes
 * (`DAT_004093c8` = `m_do_region_test` clear, or mask 4 of the camera's +0x2a0), the local body exists and its +0x24 is
 * below 1535.0, and the mission name's characters 2 and 3 are '6' and '2'.
 */

const camera = { fogEnabled: true, fogNear: 100, fogFar: 900, fogColor: [40, 50, 60], fogAltitude: false, fogTop: 0, fogBottom: 0 };
const map = (archive: string, fogColor = [40, 50, 60]): LoadedMap => ({ name: archive, archive, camera: { ...camera, fogColor } } as unknown as LoadedMap);
const fresh = (): FogSettings => ({ enabled: false, near: 0, far: 0, color: [0, 0, 0], altitude: null });
const below = MP62_FOG_ZERO_BELOW - 35;   // 1500
const above = MP62_FOG_ZERO_BELOW + 465;  // 2000

describe('the mp62 fog gate (r0004 RestoreParams, D4:L145337-145359)', () => {
  it('the cited constants: 1535.0, mask 4, the body position\'s third component', () => {
    expect(MP62_FOG_ZERO_BELOW).toBe(1535.0);
    expect(MP62_FOG_REGION_MASK).toBe(4);
    expect(MP62_FOG_AXIS_READING).toBe(2);
  });

  it('MP62_FOG_FRAME_READING is retired with the per-frame gate: RestoreParams has one caller, a 69\'s end (D4:L145687-145689)', () => {
    expect('MP62_FOG_FRAME_READING' in core).toBe(false);
    expect('RestoredFog' in core).toBe(false);
    expect('CameraFogLens' in core).toBe(false);
    expect('MP62_INDOORS_BLACK' in core).toBe(false);
  });

  it('on mp62 below 1535.0 on a floor with mask 4 (bit 2; the region test on) the colour is zeroed', () => {
    expect(mp62FogZero('mp62', [800, 4, below], 4, 1)).toBe(true);
  });

  it('above 1535.0, or exactly at it, the map colour stands', () => {
    expect(mp62FogZero('mp62', [800, 4, above], 4, 1)).toBe(false);
    expect(mp62FogZero('mp62', [800, 4, MP62_FOG_ZERO_BELOW], 4, 1)).toBe(false);
  });

  it('the test is on +0x24, the position\'s third component, not its height (+0x20)', () => {
    expect(mp62FogZero('mp62', [800, 2000, below], 4, 1)).toBe(true);
    expect(mp62FogZero('mp62', [800, 100, above], 4, 1)).toBe(false);
  });

  it('the region term: with the region test on, a floor region without mask 4 keeps the colour; with it off every region zeroes', () => {
    expect(mp62FogZero('mp62', [800, 4, below], 1, 1)).toBe(false);
    expect(mp62FogZero('mp62', [800, 4, below], 0, 1)).toBe(false);
    expect(mp62FogZero('mp62', [800, 4, below], 1 | 4 | 8, 1)).toBe(true);
    expect(mp62FogZero('mp62', [800, 4, below], 0, 0)).toBe(true);
  });

  it('the region test defaults to the port\'s region gate (REGION_GATE_READING, on)', () => {
    expect(mp62FogZero('mp62', [800, 4, below], 0)).toBe(false);
    expect(mp62FogZero('mp62', [800, 4, below], 4)).toBe(true);
  });

  it('no local body: the colour stands', () => {
    expect(mp62FogZero('mp62', null, 4, 1)).toBe(false);
  });

  it('another map is unchanged: only characters 2 and 3 equal to "62" pass', () => {
    for (const m of ['mp64', 'mp5', 'mp6', 'mp1', 'm62', '']) expect(mp62FogZero(m, [800, 4, below], 4, 0), m).toBe(false);
    expect(mp62FogZero('MP62', [800, 4, below], 4, 0)).toBe(true);   // the mission name is the stem lower-cased (MISSION_NAME_READING)
  });
});

describe('the camera term of the one predicate (fable review N4)', () => {
  it('an mp62 map with no camera key: the predicate stays off, and the lens writes', () => {
    expect(mp62FogZero('mp62', [800, 4, below], 4, 1, true)).toBe(true);
    expect(mp62FogZero('mp62', [800, 4, below], 4, 1, false)).toBe(false);
    expect(mp62LensFog([1, 2, 3], 'mp62', [800, 4, below], 4, 1, false)).toEqual({ lens: [1, 2, 3] });
    expect(mp62LensFog([1, 2, 3], 'mp62', [800, 4, below], 4, 1, true)).toBeNull();
  });
});

/**
 * MP62-LENS-FOG fold 3 (the design read's (B) and (C); research 456 s4): the camera's fog colour +0xd0..+0xd8 is ONE stored
 * colour on the world camera `*(DAT_0045f750 + 0x128)`, which every writer overwrites or leaves and the renderer reads
 * (`CPipe::RenderWorld` r4 `FUN_00357370` D4:L257935-257944). `CameraFog` holds it (`colour()`), the base r4 0x004b82f0
 * (written only by the load) and the saved +0x200 (written only by a 69 begin with the save flag). `G` is the four-term
 * test (`mp62FogZero`): in the lab south of +0x24 1535 on mp62 (region mask 4).
 */
const T = [0.2, 1.4, 0.3, 1] as const;
const B62 = [40, 50, 60], TB62 = [8, 70, 18], Z = [0, 0, 0];
const B5 = [90, 20, 70], TB5 = [18, 28, 21];
const LAB = 4;
const inLab = [1700, 174.9, below] as const, outdoors = [1700, 174.9, above] as const;
const G = (feet: readonly number[], region = LAB): boolean => mp62FogZero('MP62', feet, region, 1);
const round = (rgb: readonly number[]): number[] => rgb.map((c) => Math.round(c * 1000) / 1000);

/** One page's store, through the port's own answers: the load, the goggles' lens write, set 0's 66, RestoreParams. */
function page(start: readonly number[] = [1, 2, 3]) {
  const fog = fresh();
  const f = new CameraFog(start);
  let mission = '';
  return {
    f, fog,
    load: (m: LoadedMap) => { mission = m.archive; return f.load(fog, m); },
    lensOn: (feet: readonly number[], region = LAB) => f.lens(mp62LensFog(T, mission, feet, region, 1)),
    lensOff: (feet: readonly number[], region = LAB) => f.lens(mp62LensFog(null, mission, feet, region, 1)),
    /** 66's final answer: the camera's +0x2b8 (`indoors`), forced true under G (D4:L146405-146414). */
    cmd66: (indoors: boolean, feet: readonly number[], region = LAB) => f.indoors(mp62IndoorsFog(mission, indoors || mp62FogZero(mission, feet, region, 1))),
    restore: (feet: readonly number[], region = LAB) => f.restoreParams(mp62FogZero(mission, feet, region, 1)),
    colour: () => round(f.colour()),
  };
}

describe('the camera fog store: each writer alone (the design read (C), single writers)', () => {
  it('1 the load: store = base = the map\'s camera colour (W2, D4:L238271-238277)', () => {
    const p = page();
    expect(p.load(map('MP62'))).toBe(true);
    expect(p.colour()).toEqual(B62);
    expect([...p.f.base()]).toEqual(B62);
    expect(p.fog.color).toEqual(B62);   // `mapFog`'s copy: the page's fog settings
  });

  it('2 the lens on, !G, a tint: store = tint x base, multiplied at the write (W4, D4:L518606-518617)', () => {
    const p = page(); p.load(map('MP62'));
    expect(p.lensOn(outdoors)).toBe(true);
    expect(p.colour()).toEqual(TB62);
  });

  it('3 the lens on under G: the store unchanged (D4:L518578-518585, :518606)', () => {
    const p = page(); p.load(map('MP62'));
    expect(G(inLab)).toBe(true);
    expect(p.lensOn(inLab)).toBe(false);
    expect(p.colour()).toEqual(B62);
  });

  it('4 the lens off / SeeFarther off, !G: store = base (W3 D4:L518593-518601; W5 D4:L181901-181909)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors);
    expect(p.lensOff(outdoors)).toBe(true);
    expect(p.colour()).toEqual(B62);
  });

  it('5 the lens off under G: the store unchanged (D4:L518578-518585, :518593; SeeFarther D4:L181895-181899)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors);
    expect(p.lensOff(inLab)).toBe(false);
    expect(p.colour()).toEqual(TB62);
  });

  it('6 66 on mp62, !I, !G: store = base (W6, D4:L146415-146423)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors);
    expect(p.cmd66(false, outdoors)).toBe(true);
    expect(p.colour()).toEqual(B62);
  });

  it('7 66 on mp62, I or G: store = 0,0,0 (W6, D4:L146425-146430; the answer forced under G, D4:L146405-146414)', () => {
    const a = page(); a.load(map('MP62'));
    expect(a.cmd66(true, outdoors)).toBe(true);
    expect(a.colour()).toEqual(Z);
    const b = page(); b.load(map('MP62'));
    expect(b.cmd66(false, inLab)).toBe(true);
    expect(b.colour()).toEqual(Z);
  });

  it('8 66 off mp62: no write (D4:L146403-146404)', () => {
    const p = page(); p.load(map('MP5', B5)); p.lensOn(inLab);
    expect(p.cmd66(true, inLab)).toBe(false);
    expect(p.colour()).toEqual(TB5);
  });

  it('9 RestoreParams under G: store = 0,0,0 (W7, D4:L145348-145353)', () => {
    const p = page(); p.load(map('MP62')); p.f.saveParams();
    expect(p.restore(inLab)).toBe(true);
    expect(p.colour()).toEqual(Z);
  });

  it('10 RestoreParams, !G: store = the saved colour (W7, D4:L145354-145359)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors); p.f.saveParams(); p.lensOff(outdoors);
    expect(p.restore(outdoors)).toBe(true);
    expect(p.colour()).toEqual(TB62);
  });

  it('11 the round end, any state: store = base, ungated (W9, D4:L159790-159797; Q-234 / Q234C)', () => {
    const tinted = page(); tinted.load(map('MP62')); tinted.lensOn(outdoors);
    expect(tinted.f.roundEnd()).toBe(true);
    expect(tinted.colour()).toEqual(B62);
    const black = page(); black.load(map('MP62')); black.cmd66(false, inLab);
    expect(G(inLab)).toBe(true);
    expect(black.f.roundEnd()).toBe(true);   // no G test, no goggles test
    expect(black.colour()).toEqual(B62);
    const plain = page(); plain.load(map('MP62'));
    expect(plain.f.roundEnd()).toBe(false);  // written, the colour already the base's: no refresh owed
    expect(plain.colour()).toEqual(B62);
  });

  it('the store\'s colour has three words: the fourth (+0xdc) is dropped (research 456 s4 M8, s3 D9)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors);
    expect(p.f.colour()).toHaveLength(3);
  });

  it('the named unknowns the store stands on', () => {
    expect(MP62_PARAMS_TRACK_READING).toBe('not built');
    expect(CAMERA_PARAMS_SAVE_READING).toBe('the base at the load, for init_lens_fx');
    expect(NO_CAMERA_KEY_READING).toBe('the store and the base unchanged');
    expect(MP62_SCRIPT_UNDER_LENS_READING).toBe('the lens animations stop and restart it');   // D3, re-levelled by the carry (research 456 s5)
  });

  it('the load answers whether the map had a camera key, not whether the colour changed (fold 3b, X1; D4:L238263)', () => {
    const p = page();
    expect(p.load(map('MP62'))).toBe(true);
    expect(p.load(map('MP62'))).toBe(true);           // the same map reloaded: the same colour, still loaded
    expect(p.load(map('MP64'))).toBe(true);           // a second map of the same fog colour
    p.f.setBase(p.fog, [7, 8, 9]);                     // the slider moved
    p.fog.near = 5;
    expect(p.load(map('MP62'))).toBe(true);           // the same map after a slider change: the map's own again
    expect(p.colour()).toEqual(B62);
    expect(p.fog.near).toBe(100);
    expect(p.load({ name: 'MP5', archive: 'MP5', camera: null } as unknown as LoadedMap)).toBe(false);
  });
});

describe('the camera fog store: orders (the design read (C), O1-O11)', () => {
  it('O1 mp62 outdoors: load; lens on; 66 !I; load MP5 -> its base, NOT tinted (D4:L238271-238277); lens on (Codex 1)', () => {
    const p = page();
    p.load(map('MP62')); expect(p.colour()).toEqual(B62);
    p.lensOn(outdoors); expect(p.colour()).toEqual(TB62);
    p.cmd66(false, outdoors); expect(p.colour()).toEqual(B62);
    p.load(map('MP5', B5)); expect(p.colour()).toEqual(B5);
    p.lensOn(outdoors); expect(p.colour()).toEqual(TB5);
  });

  it('O2 mp62: 66 under G; G turns false, no writer; RestoreParams -> S, NOT 0,0,0 (Codex 2; D4:L145354-145359); or 66 !I -> base', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors); p.f.saveParams();
    p.cmd66(false, inLab); expect(p.colour()).toEqual(Z);
    expect(G(outdoors)).toBe(false); expect(p.colour()).toEqual(Z);
    p.restore(outdoors); expect(p.colour()).toEqual(TB62);
    const v = page(); v.load(map('MP62'));
    v.cmd66(false, inLab); expect(v.colour()).toEqual(Z);
    v.cmd66(false, outdoors); expect(v.colour()).toEqual(B62);
  });

  it('O3 mp62: 66 under G; load MP5 -> its base (D4:L238271-238277)', () => {
    const p = page(); p.load(map('MP62'));
    p.cmd66(false, inLab); expect(p.colour()).toEqual(Z);
    p.load(map('MP5', B5)); expect(p.colour()).toEqual(B5);
  });

  it('O4 the mp62 lab: 66; lens on and off under G write nothing (D4:L518578-518585); walk out, 66 !I; lens on', () => {
    const p = page(); p.load(map('MP62'));
    p.cmd66(false, inLab); expect(p.colour()).toEqual(Z);
    p.lensOn(inLab); expect(p.colour()).toEqual(Z);
    p.lensOff(inLab); expect(p.colour()).toEqual(Z);
    p.cmd66(false, outdoors); expect(p.colour()).toEqual(B62);
    p.lensOn(outdoors); expect(p.colour()).toEqual(TB62);
  });

  it('O5 mp62 outdoors: lens on; a lens-on write under G before any 66 leaves the tint; 66 under G -> 0,0,0', () => {
    const p = page(); p.load(map('MP62'));
    p.lensOn(outdoors); expect(p.colour()).toEqual(TB62);
    p.lensOn(inLab); expect(p.colour()).toEqual(TB62);
    p.cmd66(false, inLab); expect(p.colour()).toEqual(Z);
  });

  it('O6 the mp62 lab, goggles off: 66; the round end -> base, ungated (D4:L159790-159797); 66 -> 0,0,0', () => {
    const p = page(); p.load(map('MP62'));
    p.cmd66(false, inLab); expect(p.colour()).toEqual(Z);
    p.f.roundEnd(); expect(p.colour()).toEqual(B62);
    p.cmd66(false, inLab); expect(p.colour()).toEqual(Z);
  });

  it('O7 any map: lens on; the round end -> base; no lens write keeps it (ROUND_END_GOGGLES_READING); lens on', () => {
    const p = page(); p.load(map('MP5', B5));
    p.lensOn(outdoors); expect(p.colour()).toEqual(TB5);
    p.f.roundEnd(); expect(p.colour()).toEqual(B5);
    expect(p.colour()).toEqual(B5);
    p.lensOn(outdoors); expect(p.colour()).toEqual(TB5);
  });

  it('O8 mp62 outdoors: 66; lens on; 66; lens off (D4:L146415-146423, D4:L518593-518617)', () => {
    const p = page(); p.load(map('MP62'));
    p.cmd66(false, outdoors); expect(p.colour()).toEqual(B62);
    p.lensOn(outdoors); expect(p.colour()).toEqual(TB62);
    p.cmd66(false, outdoors); expect(p.colour()).toEqual(B62);
    p.lensOff(outdoors); expect(p.colour()).toEqual(B62);
  });

  it('O9 lens on; save (S = tint x base); lens off; RestoreParams !G -> the tint (rests on CAMERA_PARAMS_SAVE_READING)', () => {
    const p = page(); p.load(map('MP62'));
    p.lensOn(outdoors); p.f.saveParams();
    expect(round(p.f.saved())).toEqual(TB62);
    p.lensOff(outdoors); expect(p.colour()).toEqual(B62);
    p.restore(outdoors); expect(p.colour()).toEqual(TB62);
  });

  it('O10 load; RestoreParams !G -> the new map\'s base: the load fills S in the place of init_lens_fx\'s save (CAMERA_PARAMS_SAVE_READING)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors); p.f.saveParams();
    p.load(map('MP5', B5)); expect(p.colour()).toEqual(B5);
    expect(round(p.f.saved())).toEqual(B5);
    p.lensOn(outdoors); p.restore(outdoors); expect(p.colour()).toEqual(B5);
  });

  it('O11 a load with no camera section: the store and the base unchanged (D4:L238263; NO_CAMERA_KEY_READING)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors);
    const none = { name: 'MP5', archive: 'MP5', camera: null } as unknown as LoadedMap;
    expect(p.load(none)).toBe(false);
    expect(p.colour()).toEqual(TB62);
    expect([...p.f.base()]).toEqual(B62);
  });

  it('off mp62 the four terms never hold: below 1535.0 on a mask-4 floor the lens writes, RestoreParams restores S', () => {
    const p = page(); p.load(map('MP64'));
    expect(p.lensOn(inLab)).toBe(true);
    expect(p.colour()).toEqual(TB62);
    expect(p.restore(inLab)).toBe(true);   // S is the base from the load (CAMERA_PARAMS_SAVE_READING)
    expect(p.colour()).toEqual(B62);
  });
});

describe('the product adaptations that write the fog colour go through setBase (product track; no game value)', () => {
  it('setBase writes the page\'s fog colour, the base and the store at once; untinted when no lens write is in the store', () => {
    const p = page(); p.load(map('MP62'));
    expect(p.f.setBase(p.fog, [7, 8, 9])).toBe(true);
    expect(p.fog.color).toEqual([7, 8, 9]);
    expect([...p.f.base()]).toEqual([7, 8, 9]);
    expect(p.colour()).toEqual([7, 8, 9]);
    p.lensOn(outdoors);
    expect(p.colour()).toEqual([1.4, 11.2, 2.7]);
  });

  it('setBase while the store holds the goggles\' tint re-applies it (fold 3b, X2: a labelled adaptation; the fog keeps its tint)', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors);
    p.f.setBase(p.fog, [7, 8, 9]);
    expect([...p.f.base()]).toEqual([7, 8, 9]);
    expect(p.colour()).toEqual([1.4, 11.2, 2.7]);     // T x the new base
    p.lensOff(inLab);                                  // under G: no write, the tint stays in the store
    p.f.setBase(p.fog, [10, 10, 10]);
    expect(p.colour()).toEqual([2, 14, 3]);
    p.lensOff(outdoors);                               // the lens off: the base, untinted
    p.f.setBase(p.fog, [7, 8, 9]);
    expect(p.colour()).toEqual([7, 8, 9]);
    for (const clear of [() => p.f.roundEnd(), () => p.cmd66(false, outdoors), () => p.load(map('MP62'))]) {
      p.lensOn(outdoors); clear();                     // any other writer replaces the tinted colour
      p.f.setBase(p.fog, [7, 8, 9]);
      expect(p.colour()).toEqual([7, 8, 9]);
    }
  });

  it('setBase keeps a zero that 66 (W6) wrote: the store stays 0,0,0, the base moves; 66\'s next !I write gives the new base (fold 3b, Y2: an adaptation)', () => {
    const p = page(); p.load(map('MP62'));
    expect(p.cmd66(false, inLab)).toBe(true);          // under G: 66 writes 0,0,0 (the lab)
    expect(p.colour()).toEqual(Z);
    expect(p.f.setBase(p.fog, [7, 8, 9])).toBe(false); // the slider: no change shown
    expect(p.fog.color).toEqual([7, 8, 9]);
    expect([...p.f.base()]).toEqual([7, 8, 9]);
    expect(p.colour()).toEqual(Z);
    expect(p.cmd66(false, outdoors)).toBe(true);       // 66 !I: the base, the new one
    expect(p.colour()).toEqual([7, 8, 9]);
    p.f.setBase(p.fog, [10, 10, 10]);                  // no longer 66's zero: the slider writes the store
    expect(p.colour()).toEqual([10, 10, 10]);
    p.restore(inLab);                                  // RestoreParams' zero is not 66's: the slider writes over it
    p.f.setBase(p.fog, [7, 8, 9]);
    expect(p.colour()).toEqual([7, 8, 9]);
  });

  it('the lens write copies its tint: the caller\'s array mutated after the write does not change what setBase re-applies (fold 3b, Y3)', () => {
    const p = page(); p.load(map('MP62'));
    const tint = [0.2, 1.4, 0.3, 1];
    p.f.lens({ lens: tint });
    tint[0] = 9; tint[1] = 9; tint[2] = 9;
    p.f.setBase(p.fog, [10, 10, 10]);
    expect(p.colour()).toEqual([2, 14, 3]);
  });

  it('on(fog): the fog settings with the store\'s colour, the page\'s own settings untouched', () => {
    const p = page(); p.load(map('MP62')); p.lensOn(outdoors);
    const shown = p.f.on(p.fog);
    expect(round(shown.color)).toEqual(TB62);
    expect(shown.near).toBe(100);
    expect(p.fog.color).toEqual(B62);
  });
});
