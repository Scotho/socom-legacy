// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_LADDER, findLadders, polygonNormal, segmentHits, surfaceWord, SURFACE_SIDE, SURFACE_SKIP, type Grid, type Ladder, type WorldPoly } from '@s2u/scene';
import { simClipsFromBytes, simMapFromBytes } from '../src/simMap';
import { motionTableFromArchive } from '../src/motionTable';
import { groundPolygons, Walker, type WalkInput } from '../src/walk';
import { LADDER_STANDOFF, Traversal } from '../src/traversal';

/**
 * HS-077 on the disc (research 86 s2.11; reading, pending review): the head test against the two recorded ladders, and a
 * census of every ladder of the disc's maps.
 *
 * 1. `seal_climboffladder`'s `refPt` y, 8.824, off `RUN/READERC.ZAR`'s `motion.rdr` (`motionTableFromArchive`).
 * 2. The recorded brackets, the original's body `+0x20` in the last frame that did not clear and the first that did,
 *    less the 4.093 the port's feet are under it: MP71 ladder1 (LADDER-PC3, six runs) and MP5 (BLAST-LADDER-EXIT-r0004).
 *    The records are read by hand, not by the harness.
 * 3. The census: from the foot at a full stick every climber leaves the rungs on the first tick over the span's top,
 *    stands on the deck, and none hangs or climbs past; each ladder's span faces the climber and its cap faces away; a
 *    mount from the head with the stick then up climbs off -- on the first tick where the press left the ray over the
 *    span, else within a tick's climb over it (a press more than 0.491 under the span's top: MP6 `g40`). One ladder clears
 *    lower from the foot, at an eave before its rungs (`EAVE`). A ladder
 *    whose foot the walk does not reach is mounted where it stands (`forced`, said); three have no floor within 10 under
 *    their bottom and are mounted from the head alone (`NO_FOOT`; the same before HS-077, its red run's census).
 * 4. Said, not held: the height of each head's press, and every pass-through face (`isMoveSurface` refuses it) a
 *    climber's head ray met before a surface that counts -- what the ray would have cleared at with no surface filter.
 *
 * `SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`; skipped without either (said). `LH_MAPS`: a comma list of stems.
 */

const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT, 'game', 'disc') : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const HAVE = RUN !== '' && existsSync(join(RUN, 'MOTION_P.ZAR')) && existsSync(join(RUN, 'READERC.ZAR'));
const ONLY = (process.env.LH_MAPS ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
const STEMS = HAVE
  ? readdirSync(RUN).filter((f) => /^MP\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '').toUpperCase())
    .filter((s) => ONLY.length === 0 || ONLY.includes(s)).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))
  : [];

const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
/** The ladders with no foot mount, before HS-077 and since: no floor to stand on within 10 under the bottom. */
const NO_FOOT: ReadonlySet<string> = new Set(['MP10 (1352.2, 1211.0)', 'MP62 (1692.2, 1901.9)', 'MP62 (1349.0, 1395.6)']);
/**
 * The ladder whose upper rungs stand behind an eave: MP53's `basillica_model/g122` (appflags 0, ditype 2, its face to the
 * climber, 155.817..165.817) hangs 0.99 before the span over its last 10. The ray's NEAREST hit there is no ladder, so it is
 * clear from the eave's foot (r0004 `FUN_005b6d60` D4:L508693-508783): the height the ray clears at, for the span's top.
 */
const EAVE: ReadonlyMap<string, number> = new Map([['MP53 (3009.5, 3246.5)', 155.817]]);
/** `../src/traversal` `isMoveSurface`, re-stated: the surfaces the head ray meets. */
const counts = (p: WorldPoly): boolean => (surfaceWord(p) & (SURFACE_SIDE | SURFACE_SKIP)) === SURFACE_SIDE;
const UNDER = 15.58 - 11.487, HEAD_UP = 15.58 + 8.824 - 1, TICK_RISE = 13.5 / 60;
/** The clip's own key-0 root is 15.58 to the note's two decimals: the heights here are held to this. */
const ROOT_TOLERANCE = 0.01;

const read = (f: string): Uint8Array => new Uint8Array(readFileSync(join(RUN, f)));
let clips: ReturnType<typeof simClipsFromBytes> | null = null;
const theClips = (): ReturnType<typeof simClipsFromBytes> => (clips ??= simClipsFromBytes(read('MOTION_P.ZAR'), read('READERC.ZAR')));

interface Hull { grid: Grid; polys: ReturnType<typeof groundPolygons>; ladders: Ladder[] }
function hullOf(stem: string): Hull {
  const sim = simMapFromBytes(read(`${stem}.ZDB`), `RUN/${stem}.ZDB`), polys = groundPolygons(sim.ground);
  return { grid: sim.grid, polys, ladders: findLadders(polys, sim.grid) };
}
function mover(h: Hull): { w: Walker; t: Traversal } {
  const w = new Walker(h.grid), t = new Traversal(h.grid, h.polys);
  t.setClips(theClips().clips, theClips().table);
  w.driver = t;
  return { w, t };
}

/** On the rungs of `l` from the foot (or the deck): walked and pressed, else mounted where it stands. */
function mount(h: Hull, l: Ladder, from: 'foot' | 'deck'): { w: Walker; t: Traversal; forced: boolean; press: number } | null {
  const yaw = Math.atan2(l.nx, l.nz) * 180 / Math.PI, side = from === 'foot' ? 1 : -1;
  const at = (out: number, y: number): [number, number, number] => [l.x + l.nx * out * side, y, l.z + l.nz * out * side];
  const y = from === 'foot' ? l.bottom : l.top, reach = from === 'foot' ? 10 : 5;   // MP53's foot floor is 5.003 under the span
  const { w, t } = mover(h);
  if (w.place(...at(15, y + 1)) && Math.abs(w.state.y - y) < reach) {
    w.state.yaw = from === 'foot' ? yaw : yaw + 180;
    for (let i = 0; i < 300 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
    if (t.climbPrompt()?.kind === 'ladder') {
      const press = w.state.y;
      t.action(); w.tick(FORWARD);
      for (let i = 0; i < 400 && t.state().kind !== 'ladder' && t.state().kind !== 'none'; i++) w.tick(STILL);
      if (t.state().kind === 'ladder' && Math.hypot(w.state.x - l.x, w.state.z - l.z) < LADDER_STANDOFF + 1) return { w, t, forced: false, press };
    }
  }
  const f = mover(h);
  if (!f.w.place(...at(LADDER_STANDOFF, y + 1)) || Math.abs(f.w.state.y - y) > reach) return null;
  const press = f.w.state.y;
  const own = f.t.ladders.find((o) => Math.hypot(o.x - l.x, o.z - l.z) < 0.01 && o.top === l.top)!;
  (f.t as unknown as Record<string, (w: Walker, l: Ladder, facing?: boolean) => void>)[from === 'foot' ? 'mountBottom' : 'mountTop']!(f.w, own, true);
  for (let i = 0; i < 400 && f.t.state().kind !== 'ladder' && f.t.state().kind !== 'none'; i++) f.w.tick(STILL);
  return f.t.state().kind === 'ladder' ? { ...f, forced: true, press } : null;
}

/** The pass-through faces a head ray from here meets, front side, before any surface that counts. */
function passedBy(h: Hull, l: Ladder, w: Walker, into: Set<string>): void {
  const s = w.state, y = s.y + HEAD_UP;
  for (const hit of segmentHits(h.grid, [s.x, y, s.z], [s.x - l.nx * 11, y, s.z - l.nz * 11], undefined, undefined, true)) {
    if (counts(hit.poly)) return;
    into.add(`${hit.poly.path} (ditype ${hit.poly.ditype}, cameratype ${hit.poly.cameratype}, material ${hit.poly.material})`);
  }
}

/** Up at a full stick: the last height on the rungs and where the body ends; `passed`: the pass-through faces its ray met. */
function climb(m: { w: Walker; t: Traversal }, h: Hull, l: Ladder): { last: number; ticks: number; left: string; end: number; passed: Set<string> } {
  let last = m.w.state.y, ticks = 0;
  const passed = new Set<string>();
  for (; ticks < 3000 && m.t.state().kind === 'ladder'; ticks++) { last = m.w.state.y; passedBy(h, l, m.w, passed); m.w.tick(FORWARD); }
  const left = m.t.state().kind;
  for (let i = 0; i < 400 && m.t.state().kind !== 'none' && left !== 'ladder'; i++) m.w.tick(STILL);
  return { last, ticks, left, end: m.w.state.y, passed };
}

/** `n` of the climber's side: a quad's normal along the ladder's, +1 facing the climber, -1 facing the deck. */
function windings(h: Hull, l: Ladder): { span: number[]; cap: number[] } {
  const span: number[] = [], cap: number[] = [];
  for (const p of h.polys) {
    if ((p.appflags ?? 0) !== APP_LADDER) continue;
    const q = p.points, n = polygonNormal(q);
    let cx = 0, cz = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < q.length; i += 3) { cx += q[i]! * 3 / q.length; cz += q[i + 2]! * 3 / q.length; lo = Math.min(lo, q[i + 1]!); hi = Math.max(hi, q[i + 1]!); }
    if (!n || Math.hypot(cx - l.x, cz - l.z) > 1.5 || hi > l.capTop + 0.5 || lo < l.bottom - 0.5) continue;
    (hi - lo > 15 ? span : cap).push(Math.sign(n[0] * l.nx + n[2] * l.nz));
  }
  return { span, cap };
}

describe.skipIf(!HAVE)(`HS-077 on the disc${HAVE ? '' : ' (no dev disc: SOCOM_DISC / SOCOM_PC_ROOT unset; SKIPPED)'}`, () => {
  it("reads the climb off's refPt y, 8.824, off motion.rdr", () => {
    expect(motionTableFromArchive(read('READERC.ZAR'))!.get('seal_climboffladder')!.refPt![1]).toBeCloseTo(8.824, 4);
  });

  it.each([
    ['MP71', 179.2, 159.889, 160.34],
    ['MP5', 86.2, 66.889, 67.34],
  ] as const)('%s: from the foot the climb off starts inside the recorded bracket', (stem, top, shut, clear) => {
    const h = hullOf(stem), ladders = h.ladders.filter((l) => Math.abs(l.top - top) < 0.05);
    expect(ladders.length).toBeGreaterThan(0);
    for (const l of ladders) {
      const m = mount(h, l, 'foot')!;
      expect(m, l.path).not.toBeNull();
      const { last, left } = climb(m, h, l);
      expect(left).toBe('ladderOffTop');
      console.log(`[ladderHead] ${stem} ${l.path} (${l.x.toFixed(1)}, ${l.z.toFixed(1)}): feet ${last.toFixed(3)}, the original's body ${(last + UNDER).toFixed(3)} in (${shut}, ${clear}]`);
      expect(last + UNDER).toBeGreaterThan(shut - ROOT_TOLERANCE);
      expect(last + UNDER).toBeLessThanOrEqual(clear + ROOT_TOLERANCE);
    }
  }, 120_000);

  let count = 0;
  const passing: string[] = [];
  it.each(STEMS)('%s: every ladder is climbed from its foot onto its deck, and left from its head as the ray clears', (stem) => {
    const h = hullOf(stem), bad: string[] = [];
    for (const l of h.ladders) {
      count++;
      const name = `${stem} ${l.path} (${l.x.toFixed(1)}, ${l.z.toFixed(1)}) ${l.bottom.toFixed(1)}..${l.top.toFixed(1)}`;
      const n = windings(h, l), foot = mount(h, l, 'foot'), deck = mount(h, l, 'deck');
      const at = foot?.w.state.y;
      const up = foot && climb(foot, h, l), noFoot = NO_FOOT.has(`${stem} (${l.x.toFixed(1)}, ${l.z.toFixed(1)})`);
      const start = deck ? deck.w.state.y + HEAD_UP - l.top : NaN;   // the ray over the span as the head's mount ends
      const off = deck && climb(deck, h, l);
      const clears = EAVE.get(`${stem} (${l.x.toFixed(1)}, ${l.z.toFixed(1)})`) ?? l.top;
      const over = up ? up.last + HEAD_UP - clears : NaN, headOver = off ? off.last + HEAD_UP - l.top : NaN;
      const passed = [...new Set([...(up?.passed ?? []), ...(off?.passed ?? [])])];
      if (passed.length) passing.push(`${name}: ${passed.join('; ')}`);
      const why = [
        n.span.length > 0 && n.span.every((s) => s === 1) ? '' : 'span winding',
        n.cap.length > 0 && n.cap.every((s) => s === -1) ? '' : 'cap winding',
        !up && !noFoot ? 'no foot mount' : '',
        up && noFoot ? 'a foot mount NO_FOOT says there is none of' : '',
        up && up.left !== 'ladderOffTop' ? `left by ${up.left}` : '',
        up && !(over > -ROOT_TOLERANCE && over <= TICK_RISE + ROOT_TOLERANCE) ? 'cleared elsewhere' : '',
        up && Math.abs(up.end - l.top) > 1.5 ? 'not on the deck' : '',
        off && off.left !== 'ladderOffTop' ? `head: left by ${off.left}` : '',
        off && start > ROOT_TOLERANCE && off.ticks !== 1 ? `head: over the span at once, left after ${off.ticks}` : '',
        off && start <= ROOT_TOLERANCE && !(headOver > -ROOT_TOLERANCE && headOver <= TICK_RISE + ROOT_TOLERANCE) ? 'head: cleared elsewhere' : '',
        off && Math.abs(off.end - l.top) > 1.5 ? 'head: not on the deck' : '',
        deck ? '' : 'no head mount',
      ].filter(Boolean);
      console.log(`[ladderHead] ${name}: span ${n.span} cap ${n.cap}; foot ${foot ? (foot.forced ? 'forced' : 'walked') : '-'} at ${at?.toFixed(3)}, ray ${over.toFixed(3)} over ${clears === l.top ? 'the span' : `the eave's foot ${clears}`} after ${up?.ticks}, ${up?.left}, ends ${up?.end.toFixed(3)}; head ${deck ? (deck.forced ? 'forced' : 'walked') : '-'} press ${deck?.press.toFixed(3)}, ray ${start.toFixed(3)} over at the start, ${off?.left} after ${off?.ticks} at ${headOver.toFixed(3)}${why.length ? ` BAD ${why.join(', ')}` : ''}`);
      if (why.length) bad.push(`${name}: ${why.join(', ')}`);
    }
    expect(bad).toEqual([]);
  }, 180_000);

  it('counts the 39 ladders, and says the pass-through faces their head rays met', () => {
    console.log(`[ladderHead] PASS-THROUGH before a surface that counts: ${passing.length} of ${count} ladders`);
    for (const p of passing) console.log(`[ladderHead] PASS-THROUGH ${p}`);
    if (ONLY.length === 0) expect(count).toBe(39);
  });
});
