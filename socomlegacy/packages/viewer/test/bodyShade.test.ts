// BODY-SHADE (R1824 (1)(b); research 200; reading, pending review): the AI map's shade on a body's DIRECTIONAL light
// (`FUN_003b6d10` D:L308333-308357), the ambient untouched (`FUN_003b6680` D:L308114-308124). The rig's own TSL graph
// (`../src/rigShading`) evaluated here on the CPU in single precision -- the nodes three builds, not a copy of them.
import { describe, expect, it } from 'vitest';
import { Group, Mesh, PerspectiveCamera, Scene, Vector3, type Material } from 'three';
import { AiBodyShade, locateAiCell, type AiMaps, type AiSubMap, type GlobalLighting } from '@s2u/scene';
import type { LoadedBody } from '../src/body';
import { bodyShadeContact, VIEW_GAP_TICKS_ADAPTATION, ViewFrames } from '../src/bodyShade';
import { buildBody } from '../src/bodyView';
import { DEFAULT_LIGHTING } from '../src/lighting';
import type { LoadedMap } from '../src/loadMap';
import { throttleFrameEnds } from '../src/mover';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { RemotePlayers } from '../src/remotePlayers';
import { rigShading } from '../src/rigShading';
import { Play } from '../src/play';
import type { BodyView as FullBodyView } from '../src/bodyView';

const f = Math.fround;
type V = number | number[];
interface N { isNode?: boolean; constructor: { name: string }; node?: N; aNode?: N; bNode?: N; op?: string; method?: string; name?: string; value?: unknown }

/** Evaluates the rig's graph: the node types it holds (a new type throws, so a changed graph is seen, not passed). */
function evaluate(n: N, normal: [number, number, number]): V {
  const kind = n.constructor.name;
  const map2 = (a: V, b: V, op: (x: number, y: number) => number): V => {
    if (typeof a === 'number' && typeof b === 'number') return f(op(a, b));
    const aa = typeof a === 'number' ? [a, a, a] : a, bb = typeof b === 'number' ? [b, b, b] : b;
    return aa.map((x, i) => f(op(x, bb[i]!)));
  };
  switch (kind) {
    case 'VarNode': return n.name === 'normalWorld' ? normal.map(f) : evaluate(n.node!, normal);
    case 'VaryingNode': case 'SubBuildNode': case 'ConvertNode': return evaluate(n.node!, normal);
    case 'UniformNode': { const v = n.value; return v instanceof Vector3 ? [f(v.x), f(v.y), f(v.z)] : f(v as number); }
    case 'ConstNode': return f(n.value as number);
    case 'OperatorNode': {
      const a = evaluate(n.aNode!, normal), b = evaluate(n.bNode!, normal);
      if (n.op === '+') return map2(a, b, (x, y) => x + y);
      if (n.op === '*') return map2(a, b, (x, y) => x * y);
      throw new Error(`operator ${n.op}`);
    }
    case 'MathNode': {
      const a = evaluate(n.aNode!, normal), b = evaluate(n.bNode!, normal);
      if (n.method === 'dot') { const x = a as number[], y = b as number[]; return f(f(f(f(x[0]! * y[0]!) + f(x[1]! * y[1]!))) + f(x[2]! * y[2]!)); }
      if (n.method === 'max') return map2(a, b, Math.max);
      throw new Error(`math ${n.method}`);
    }
    default: throw new Error(`node ${kind}`);
  }
}
/** Today's formula, the same single-precision steps without the shade: ambient + sum_k C_k * max(dot(D_k, N), 0). */
function today(rig: GlobalLighting, normal: [number, number, number]): number[] {
  const dot = (d: readonly number[]) => f(f(f(f(d[0]! * normal[0]) + f(d[1]! * normal[1]))) + f(d[2]! * normal[2]));
  let sum = rig.ambient.map(f);
  for (let k = 0; k < 3; k++) { const m = Math.max(dot(rig.directions[k]!.map(f)), 0); sum = sum.map((s, i) => f(s + f(f(rig.colours[k]![i]!) * m))); }
  return sum;
}
const rig: GlobalLighting = {
  directions: [[0.6, -0.48, 0.64], [-0.8, 0, 0.6], [0, 1, 0]],
  colours: [[0.71, 0.66, 0.52], [0.23, 0.27, 0.35], [0.11, 0.1, 0.09]],
  ambient: [0.31, 0.33, 0.36],
} as unknown as GlobalLighting;
/** Eight facings in the ground plane, and up and down. */
const facings: [number, number, number][] = [...Array.from({ length: 8 }, (_, i) => [Math.sin((i * Math.PI) / 4), 0, Math.cos((i * Math.PI) / 4)] as [number, number, number]), [0, 1, 0], [0, -1, 0]];

describe('BODY-SHADE (3): the rig\'s lit colour under the shade scale', () => {
  it('at scale 0 the lit colour is the ambient alone, at every facing (RED before: the port lit every body as in the open)', () => {
    const r = rigShading(rig);
    r.setShade(0);
    for (const n of facings) expect(evaluate(r.lit as unknown as N, n), `facing ${n.join(',')}`).toEqual(rig.ambient.map(f));
  });
  it('at scale 1 the lit colour is today\'s, bit for bit (and 1 is the default)', () => {
    const r = rigShading(rig);
    for (const n of facings) expect(evaluate(r.lit as unknown as N, n)).toEqual(today(rig, n));
    r.setShade(1);
    for (const n of facings) expect(evaluate(r.lit as unknown as N, n)).toEqual(today(rig, n));
  });
  it('a part scale dims the directional sum only: lit - ambient scales with it', () => {
    const r = rigShading(rig);
    r.setShade(f(45 / 127));
    const n = facings[1]!, full = today(rig, n), at = evaluate(r.lit as unknown as N, n) as number[];
    at.forEach((v, i) => expect(v - rig.ambient[i]!).toBeCloseTo((full[i]! - rig.ambient[i]!) * (45 / 127), 5));
  });
});

/** The smallest body `buildBody` takes (as `bodyViewDispose.test.ts`). */
function tinyBody(): { body: LoadedBody; map: Parameters<typeof buildBody>[1] } {
  const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const sub = (textureName: string | null) => ({
    textureName, fog: false,
    positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array(6), indices: Uint32Array.from([0, 1, 2]),
    skinIndex: new Uint16Array(12), skinWeight: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
  });
  const body = {
    character: null, model: 'tiny', dressedBy: 'test', parts: [{ name: 'root', parent: -1, bindLocal: identity, bindWorld: identity }],
    subMeshes: [sub(null), sub('skin')], fittings: [], missing: [], at: null, height: 1, eye: null,
    stats: { vertices: 3, triangles: 1, parts: 1, subMeshes: 2, batches: 2, maxInfluences: 1, droppedWeight: 0, fittings: 0 },
  } as unknown as LoadedBody;
  const map = { textures: { skin: { width: 1, height: 1, data: new Uint8ClampedArray([128, 128, 128, 255]) } }, textureFlags: {} };
  return { body, map };
}
/** Every `rigShade` uniform the body's drawn materials read. */
function shadeUniforms(group: import('three').Object3D): Set<{ value: number }> {
  const found = new Set<{ value: number }>();
  const walk = (n: N | undefined, seen: Set<unknown>): void => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (n.constructor.name === 'UniformNode' && n.name === 'rigShade') found.add(n as unknown as { value: number });
    for (const v of Object.values(n)) for (const c of Array.isArray(v) ? v : [v]) if (c && typeof c === 'object' && (c as N).isNode) walk(c as N, seen);
  };
  group.traverse((o) => { if (o instanceof Mesh) for (const m of ([] as Material[]).concat(o.material)) walk((m as unknown as { colorNode?: N }).colorNode, new Set()); });
  return found;
}

describe('BODY-SHADE (4): two bodies on one map hold their own scales (the trap: the rig\'s uniforms are a render group)', () => {
  it('each body\'s materials read its own shade uniform; setting one leaves the other', () => {
    const a = tinyBody(), b = tinyBody();
    const va = buildBody(a.body, a.map as never, DEFAULT_LIGHTING), vb = buildBody(b.body, b.map as never, DEFAULT_LIGHTING);
    va.setShade(0); vb.setShade(f(45 / 127));
    const ua = shadeUniforms(va.group), ub = shadeUniforms(vb.group);
    expect(ua.size).toBe(1); expect(ub.size).toBe(1);
    const [sa] = [...ua], [sb] = [...ub];
    expect(sa).not.toBe(sb);
    expect(sa!.value).toBe(0); expect(sb!.value).toBe(f(45 / 127));
    expect([va.shade, vb.shade]).toEqual([0, f(45 / 127)]);
    va.dispose(); vb.dispose();
  });
  it('a body never shaded is at 1 (no AI map: a menu\'s, the armoury\'s -- as before)', () => {
    const a = tinyBody();
    const v = buildBody(a.body, a.map as never, DEFAULT_LIGHTING);
    expect([...shadeUniforms(v.group)].map((u) => u.value)).toEqual([1]);
    expect(v.shade).toBe(1);
    v.dispose();
  });
});

describe('BODY-SHADE: when the byte is written (BODY_SHADE_CONTACT_READING)', () => {
  it('every snapshot writes: a live body, a dead one and one on a ladder (the original running, SHADE-TRACE-r0004 (b), (c))', () => {
    expect(bodyShadeContact({})).toBe(true);
    expect(bodyShadeContact({ dead: true })).toBe(true);
    expect(bodyShadeContact({ traversal: { clip: 'seal_ladder_up', frame: 0, loop: true, rootY: null } })).toBe(true);
  });
});

// ---- Play: the order in the tick and the skipped write (BODY_SHADE_TICK_ORDER_READING, BODY_SHADE_CONTACT_READING) ----
/** One 10-unit sub-map, 4 x 1 cells from (`at`, 0): its first two cells shade 3, the other two none. */
function shadeMaps(at = 0): AiMaps {
  const words = [3, 3, 0, 0].map((v) => (0x80000001 | (v << 22)) >>> 0);
  const sub = { index: 0, name: 't', id: 0, flags: 0, min: [at, 0, 0], max: [at + 40, 10, 10], cellsX: 4, cellsZ: 1, cellSize: [10, 10], param: 0.5, stamp: 0,
    rows: [{ x0: 0, x1: 4, first: 0 }], cells: new Uint32Array(words), cellsB: new Uint32Array(4), points: [], markers: [], links: [], zones: [], spawns: [], lines: [] } as unknown as AiSubMap;
  return { version: 2, maps: [sub], links: { words: 0, records: 0 }, spawns: [] };
}
const snapAt = (x: number, extra: Record<string, unknown> = {}) => ({
  feet: [x, 0, 5], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0,
  ground: { state: 'idle' }, action: null, turnRate: 0, dead: false, traversal: null, ...extra,
});
function shadedPlay(): { play: Play; shades: number[]; step: (snap: ReturnType<typeof snapAt>) => void } {
  const shades: number[] = [];
  const view = {
    group: new Group(), setVisible(on: boolean) { this.group.visible = on; }, place: () => undefined,
    setPose: () => undefined, setGearVisible: () => false, addProp: () => new Group(), setShade: (s: number) => { shades.push(s); },
  };
  const play = new Play();
  play.setBody(view as unknown as FullBodyView, null);
  play.setShadeMap(shadeMaps());
  shades.length = 0;                                                // the map's own reset told the view 1: the writes from here
  const camera = new PerspectiveCamera();
  const step = (snap: ReturnType<typeof snapAt>): void => {
    play.frame(0.033, { snapshot: () => snap as never, view: () => 'third' as const, isDead: () => false, corpseSnapshot: () => null } as never, camera, 0.033);
  };
  return { play, shades, step };
}

describe('BODY-SHADE in Play: every body it places', () => {
  for (const dead of [false, true]) {
    it(`a view with no tick (its frames counted on its seconds)${dead ? ', a dead body too (the trace: thrown, its byte followed it)' : ''}: the first write at its own feet, then, a tick after each game frame's end, the place at that end`, () => {
      const { shades, step } = shadedPlay();
      step(snapAt(5, { dead }));  // the first snapshot: its own feet, full shade -- 0
      step(snapAt(35, { dead })); // moved into the light: a game frame ended part of the way there; its write is a tick later
      expect(shades).toEqual([0]);
      step(snapAt(35, { dead })); // the place part of the way, though the body is drawn past it
      step(snapAt(35, { dead })); // there since: 1
      expect(shades).toHaveLength(3);
      expect([shades[0], shades[2]]).toEqual([0, 1]);
      expect(shades[1]).toBeGreaterThan(0);
      expect(shades[1]).toBeLessThan(1);
    });
  }
  it('no AI maps (setShadeMap(null)): full light, as before', () => {
    const { play, shades, step } = shadedPlay();
    play.setShadeMap(null);
    step(snapAt(5)); step(snapAt(5)); step(snapAt(5));
    expect(new Set(shades)).toEqual(new Set([1]));
    expect(play.shadeScale()).toBe(1);
  });
  it('a map set to none after a dark one: full light at once, the old byte gone', () => {
    const { play, shades, step } = shadedPlay();
    step(snapAt(5)); step(snapAt(5));
    expect(shades.at(-1)).toBe(0);
    play.setShadeMap(null);
    expect([shades.at(-1), play.shadeScale()]).toEqual([1, 1]);     // the view told now, not at the next frame
    step(snapAt(5)); step(snapAt(5)); step(snapAt(5));
    expect([shades.at(-1), play.shadeScale()]).toEqual([1, 1]);
  });
  it('another map: no byte and no cell of the old one -- a body off every cell of the new grid is at full light', () => {
    const { play, shades, step } = shadedPlay();
    step(snapAt(5)); step(snapAt(5));
    play.setShadeMap(shadeMaps(1000));                              // its cells begin at x 1000: none under x 5
    expect([shades.at(-1), play.shadeScale()]).toEqual([1, 1]);
    for (let i = 0; i < 4; i++) step(snapAt(5));                    // the old cell kept would be sampled on the new grid here
    expect([shades.at(-1), play.shadeScale()]).toEqual([1, 1]);
  });
  it('the same maps set again change nothing', () => {
    const { play, shades, step } = shadedPlay();
    const maps = shadeMaps();
    play.setShadeMap(maps);
    step(snapAt(5)); step(snapAt(5));
    const told = shades.length;
    play.setShadeMap(maps);
    expect([shades.length, play.shadeScale()]).toEqual([told, 0]);
  });
});

// ---- The bodies drawn from a view: one write a game frame of the room's tick they are drawn at (BODY_SHADE_TICK_ORDER_READING) ----
/** The smallest map `RemotePlayers` draws a player and a hostage on, with AI maps. */
function remoteMap(ai: AiMaps): LoadedMap {
  const { map } = tinyBody();
  const one = (): LoadedBody => {
    const { body } = tinyBody();
    return { ...body, carries: { rifle: null, pistol: null }, parts: body.parts.map((p) => ({ ...p, bbox: Float32Array.of(-1, -1, -1, 1, 1, 1) })) } as unknown as LoadedBody;
  };
  const seal = one();
  return { body: seal, terrorist: null, types: { seal: [seal], terrorist: [], escortees: [one()] }, textures: map.textures, textureFlags: {}, ai } as unknown as LoadedMap;
}
const bodyAt = (id: number, x: number): BodyState => ({
  id, feet: [x, 0, 5], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: BodyFlag.Alive, stance: 0, landing: 0, jumps: 0,
  ground: 0, groundForward: 0, groundRight: 0, groundCls: -1, stickSnaps: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
  overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0, trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0,
  peek: 0, weapon: 255, slot: 0,
});

/** The room's snapshots, every second tick: a walk along x over the shade's edge at 20 and back, never at one speed. */
const roomX = (tick: number): number => 20 + 14 * Math.sin((tick - 100) / 9);
/** The place at any tick as the clients have it: the line between the two snapshots around it. */
const roomAt = (tick: number): number => {
  const a = Math.floor(tick / 2) * 2, f = (tick - a) / 2;
  return roomX(a) + (roomX(a + 2) - roomX(a)) * f;
};
/** The scale after each of `feet` in order, one new term over them. */
const scaleAfter = (ai: AiMaps, feet: readonly (readonly [number, number, number])[]): number[] => {
  const term = new AiBodyShade();
  return feet.map((at) => term.update(ai, locateAiCell(ai, at), at, true));
};
const endsIn = (from: number, to: number): number[] => {
  const out: number[] = [];
  for (let k = from + 1; k <= to; k++) if (throttleFrameEnds(k)) out.push(k);
  return out;
};

describe('BODY-SHADE: a body drawn from a view writes for every game frame its drawn tick crosses', () => {
  it('ViewFrames: a write is due on the tick after a game frame\'s end, never on the end itself', () => {
    const v = new ViewFrames();
    v.step(0, 102);                                                 // 103, 105 and 107 end a game frame
    expect(endsIn(102, 107)).toEqual([103, 105, 107]);
    expect([103, 103.5, 104, 104.5, 105, 106, 108].map((t) => [...v.step(0, t)!])).toEqual([[], [], [103], [], [], [105], [107]]);
    const late = new ViewFrames();
    late.step(0, 103.5);                                            // begun after that end: nothing from before it
    expect(late.step(0, 104)).toEqual([]);
  });
  it('ViewFrames: the ticks that ended a game frame, the same at any rate; none where the tick stands; no chain back or over a gap', () => {
    const run = (rate: number): number[] => {
      const v = new ViewFrames(), out: number[] = [];
      expect(v.step(1 / rate, 100)).toBeNull();                     // the first: no chain
      for (let i = 1; i <= rate; i++) out.push(...v.step(1 / rate, 100 + (i * 60) / rate)!);
      return out;
    };
    expect(run(60)).toEqual(endsIn(100, 160));
    expect(run(30)).toEqual(run(60));
    expect(run(144)).toEqual(run(60));
    expect(run(7)).toEqual(run(60));                                // several game frames in each drawn one
    const v = new ViewFrames();
    v.step(0, 200);
    expect(v.step(0, 200)).toEqual([]);                             // a paused replay
    expect(v.step(0, 150), 'a seek back').toBeNull();
    expect(v.step(0, 150 + VIEW_GAP_TICKS_ADAPTATION + 1), 'a jump on').toBeNull();
    expect(v.step(0, 150 + VIEW_GAP_TICKS_ADAPTATION + 5)).not.toBeNull();
    const bySeconds = new ViewFrames();
    let timed = 0;
    bySeconds.step(0, null);
    for (let i = 0; i < 240; i++) timed += bySeconds.step(1 / 240, null)!.length;
    expect(timed).toBe(endsIn(0, 60).length);
  });
  for (const [what, id] of [['another player', 3], ['a hostage', 7]] as const) {
    const drawn = () => {
      const scene = new Scene(), remote = new RemotePlayers(scene), camera = new PerspectiveCamera(), ai = shadeMaps();
      remote.setMap(remoteMap(ai), DEFAULT_LIGHTING, null);
      if (id === 7) remote.setEscortee(7, 0);
      const at = (x: number, tick: number, dt = 1 / 60, alive = true): number => {
        remote.frame(dt, [{ ...bodyAt(id, x), flags: alive ? BodyFlag.Alive : 0 }], camera, dt, tick);
        const group = scene.children.find((c) => c.name.startsWith('body '))!;
        return [...shadeUniforms(group)][0]!.value;
      };
      return { remote, ai, at };
    };
    it(`${what}, through the real RemotePlayers and Play: one walk over the edge at 30, 60 and 144 frames a second, one byte a game frame`, () => {
      const runs = [30, 60, 144].map((rate) => {
        const r = drawn(), byEnd = new Map<number, number>();
        r.remote.setBodyTicks({ tickOf: () => null, placeAt: (b, t) => (b === id ? [roomAt(t), 0, 5] : null) });
        for (let i = 0; i <= rate; i++) {
          const tick = 100 + (i * 60) / rate, scale = r.at(roomAt(tick), tick, 1 / rate);
          byEnd.set(endsIn(100, Math.floor(tick + 1e-6) - 1).at(-1) ?? 100, scale);  // the game frame the picture shows
        }
        return { byEnd, ai: r.ai };
      });
      const ends = endsIn(100, 160), want = scaleAfter(runs[0]!.ai, [100, ...ends].map((k) => [roomAt(k), 0, 5] as const));
      expect(new Set(want).size, 'the walk crosses the ramp').toBeGreaterThan(8);
      for (const { byEnd } of runs) expect([...byEnd.entries()]).toEqual([100, ...ends].map((k, i) => [k, want[i]]));
    });
    it(`${what} hidden and shown again elsewhere: its present place at once, never the old one nor its cell`, () => {
      const r = drawn();
      /** A frame it is not drawn in: a rescued hostage faded out; a player's ghost (dead, unseen until alive). */
      const hidden = (x: number, tick: number): void => {
        if (id === 7) r.remote.setOpacity(7, 0); else r.remote.markGhost(3);
        r.at(x, tick, 1 / 60, id === 7);
        if (id === 7) r.remote.setOpacity(7, 1);
      };
      expect(r.at(5, 100)).toBe(0);
      hidden(5, 101); hidden(35, 104);
      expect(r.at(35, 106), 'in the light: no line drawn from the old place').toBe(1);
      expect(r.at(5, 112)).toBeLessThan(1);
      hidden(5, 114);
      expect(r.at(500, 116), 'off every cell: the old cell gone').toBe(1);
    });
  }
});

describe('BODY-SHADE: a viewed body in Play, its writes one by one', () => {
  function viewed() {
    const shades: number[] = [], play = new Play(), ai = shadeMaps(), camera = new PerspectiveCamera();
    const view = { group: new Group(), setVisible: () => undefined, place: () => undefined, setPose: () => undefined, setGearVisible: () => false,
      addProp: () => new Group(), setShade: (v: number) => { shades.push(v); } };
    play.setBody(view as unknown as FullBodyView, null);
    play.setShadeMap(ai);
    shades.length = 0;
    type Places = ((t: number) => readonly [number, number, number] | null) | null;
    let tick = 0, x: number | null = 0, places = null as Places;
    const walk = { snapshot: () => (x === null ? null : snapAt(x)) as never, view: () => 'third' as const, drawnTick: () => tick, placeAt: (t: number) => places?.(t) ?? null };
    const draw = (at: number | null, t: number): number[] => { x = at; tick = t; const n = shades.length; play.frame(1 / 60, walk, camera, 1 / 60); return shades.slice(n); };
    return { play, ai, draw, shades, from: (p: Places) => { places = p; } };
  }
  it('one drawn frame over several game frames: a write for each, in order, at the place on each', () => {
    const v = viewed(), ends = endsIn(100, 112);
    expect(ends.length).toBeGreaterThanOrEqual(5);
    v.from((t) => [roomAt(t), 0, 5]);
    expect(v.draw(roomAt(100), 100)).toHaveLength(1);
    expect(v.draw(roomAt(112), 112)).toEqual(scaleAfter(v.ai, [100, ...ends].map((k) => [roomAt(k), 0, 5] as const)).slice(1));
  });
  it('a source with no places: the line between the two drawn ones', () => {
    const v = viewed(), ends = endsIn(100, 112);
    v.draw(5, 100);
    const got = v.draw(35, 112), want = scaleAfter(v.ai, [100, ...ends].map((k) => [5 + (30 * (k - 100)) / 12, 0, 5] as const)).slice(1);
    expect(got).toHaveLength(ends.length);
    got.forEach((s, i) => expect(s).toBeCloseTo(want[i]!, 6));
    expect(got[0]).toBeLessThan(got.at(-1)!);
  });
  it('a tick drawn again writes nothing; a seek back, or a jump on, writes once, at the present place', () => {
    const v = viewed();
    v.draw(5, 100);
    expect(v.draw(5, 100)).toEqual([]);
    expect(v.draw(35, 40)).toEqual([1]);                            // back: a chain would hold places between
    expect(v.draw(5, 40 + VIEW_GAP_TICKS_ADAPTATION + 2)).toEqual([0]);
    expect(v.draw(500, 20), 'off every cell: the old cell gone').toEqual([1]);
  });
  it('a respawn starts the term again: full light until the new place is sampled, with no cell of the old one', () => {
    const v = viewed();
    v.draw(5, 100);
    expect(v.play.shadeScale()).toBe(0);
    v.play.respawn();
    expect([v.play.shadeScale(), v.shades.at(-1)]).toEqual([1, 1]);
    expect(v.draw(500, 102), 'the search fails there').toEqual([1]);
    v.draw(5, 104);
    v.play.respawn();
    expect(v.draw(35, 106)).toEqual([1]);                           // one write, its own place: not the line from x 5
  });
  it('a frame with no snapshot (the walk left): nothing written, the body kept as it stood; then the present place', () => {
    const v = viewed();
    v.draw(5, 100);
    expect(v.draw(null, 102)).toEqual([]);
    expect(v.draw(500, 104)).toEqual([1]);
  });
});
