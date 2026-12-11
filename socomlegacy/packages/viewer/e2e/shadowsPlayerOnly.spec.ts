import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
// `src/hook.ts` is types only; its `declare global` is what makes `window.__viewer` exist inside `page.evaluate`.
import type {} from '../src/hook';
import { TEST_ROOM } from './urls';
import { holdReleased } from './loadHold';

/**
 * LATER 1956 (R375) -- THE SHADOWS SETTING, THE PLAYER'S OWN SHADOW ONLY: a rendered-evidence probe. **Product track: a
 * browser-test instrument with no original; it changes nothing the page does** -- no file under `packages/*\/src` is
 * touched. A MEASUREMENT, not a check: it runs unchanged on the base (d269c4e393, where Shadows Off also hid the world's
 * drop shadows through `WorldView.setShadows`) and on the head (where it does not), and asserts only that the page
 * loaded and the values were read; the numbers and the frames are the evidence, compared by the reader.
 *
 * What it does, on FROSTFIRE (MP2) in the test room (`effects.spec.ts`'s opening, `?map=MP2&mode=play&fly&devmode`):
 * 1. Shadows OFF through the page's own keeper: the video settings' v2 value (`s2u.viewer.video2`, `../src/videoSettings.ts`
 *    `VIDEO_SETTINGS_KEY_V2`) seeded before the page loads, as `mobileScreenFit.spec.ts` seeds it -- the Performance preset
 *    by default (shadows Off, VS.R3), `S2U_SHADOWS_PRESET=lite` for Lite. The page reads it at boot; the panel's shadows
 *    toggle follows it and is announced to the built world (`main.ts` `ui.apply(applyToggle)`).
 * 2. Two FIXED VIEWS, derived from the map's data alone (so the base and the head stand in the same places): the drop
 *    shadows of props (a draw whose texture is a `shadow*` one, `world.ts` `SHADOW_TEXTURE`, on a prop placement --
 *    `userData.forgeBaseProp`), sorted by distance from spawn A (`SPAWN_A`, `effects.spec.ts`'s); the nearest, and the
 *    nearest at least `VIEW_SPREAD` units from it. The SEAL is stood `STAND_OFF` units short of each (toward spawn A),
 *    facing it, third person, `PITCH` down -- the prop's drop shadow and the player both in frame. `S2U_SHADOW_VIEWS`
 *    (`x,y,z,yaw;x,y,z,yaw`) overrides them. The poses used are written into the record.
 * 3. At each view, after the frames settle: a screenshot, and one JSON -- `sum.render.drawCalls` (`__viewer.renderStats()`,
 *    `../src/renderStats.ts`, a `?devmode` development build's) and the world's drop-shadow meshes: by name (`/shadow/i`,
 *    world chunks are named by texture, `world.ts` `mesh.name = part.textureName`) and by the decal pass's material
 *    (`polygonOffset` with factor and units -1, `world.ts`'s shadow decal state -- a prop's mesh is named by its model, so
 *    the name alone misses a prop's shadow), each as total / visible (the object and its ancestors) / visible in the
 *    camera's frustum, meshes and instances (an `InstancedMesh`'s members not at the zero matrix).
 *
 * The scene and camera are read through the instrument's own wrap of the page's `three` module (the dev server's module
 * instance, found in the resource timing as `fireCensus.spec.ts` finds its modules): `Scene.prototype.onBeforeRender`,
 * which the renderer calls on each render with the scene and camera, set to note them and call what it replaced. The
 * resource timing buffer is widened before the page's code runs (`fireCensus.spec.ts` `censusInit`'s line): at the
 * default 250 entries the dev server's hundreds of modules overflow it before three's dependency chunk is listed, the tap
 * finds no module and the pick finds nothing (the box's first two runs, shadev-4d1e6fc47: `candidates: 0`, no problem
 * named). When the pick finds nothing, what it saw at each stage is written into `summary.json`'s `problems`.
 *
 * Output: `S2U_SHADOWS_OUT`, else `socomlegacy/test-fixtures/screens/shadows-player-only/<S2U_SHADOWS_LABEL or 'run'>/`
 * (git-ignored): `view-1.png`, `view-1.json`, `view-2.png`, `view-2.json`, `summary.json`; each also attached to the test.
 */

const LABEL = process.env['S2U_SHADOWS_LABEL'] ?? 'run';
const OUT = process.env['S2U_SHADOWS_OUT'] ?? join(fileURLToPath(new URL('../../../test-fixtures/screens/shadows-player-only', import.meta.url)), LABEL);
const PRESET = process.env['S2U_SHADOWS_PRESET'] ?? 'performance';
/** Spawn A on Frostfire (`effects.spec.ts`, `accuracy.spec.ts`). */
const SPAWN_A: [number, number, number] = [796, 100, 614];
/** The instrument's own: how far short of the shadow the SEAL stands (units, 0.1 m), the views' spread, the look's pitch. */
const STAND_OFF = 45;
const VIEW_SPREAD = 150;
const PITCH = -18;

type View = { x: number; y: number; z: number; yaw: number };
type Candidate = { at: [number, number, number]; name: string; prop: boolean; texture: string | null };
/** What the pick saw at each stage, for a run that finds nothing to explain itself. */
type Stages = { tap: boolean; scenes: number; sceneChildren: string[]; world: string | null; meshes: number; instanced: number; named: number; decal: number; prop: number; hiddenMembers: number };

const settle = (page: Page, frames = 2): Promise<void> => page.evaluate((n) => new Promise<void>((done) => {
  let left = n;
  const step = (): void => { if (--left <= 0) done(); else requestAnimationFrame(step); };
  requestAnimationFrame(step);
}), frames);

/** The instrument's wrap: the page's `three` Scene noted with its camera at each render. Returns what it could not do. */
async function installSceneTap(p: Page): Promise<string | null> {
  return p.evaluate(async () => {
    const w = window as unknown as { __spoTap?: { scenes: Map<object, object>; three: Record<string, unknown> } };
    if (w.__spoTap) return null;
    const imp = new Function('u', 'return import(u)') as (u: string) => Promise<Record<string, unknown>>;
    const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /three/i.test(u) && /\.m?js(\?|$)/.test(u));
    const all = performance.getEntriesByType('resource').length;
    for (const u of urls) {
      let m: Record<string, unknown>;
      try { m = await imp(u); } catch { continue; }
      const Scene = m['Scene'] as (((...a: unknown[]) => unknown) & { prototype: Record<string, unknown> }) | undefined;
      if (typeof Scene !== 'function' || typeof m['Frustum'] !== 'function' || typeof m['Matrix4'] !== 'function') continue;
      const scenes = new Map<object, object>();
      const real = Scene.prototype['onBeforeRender'] as (...a: unknown[]) => unknown;
      Scene.prototype['onBeforeRender'] = function (this: object, ...a: unknown[]) { scenes.set(this, a[2] as object); return real.apply(this, a); };
      w.__spoTap = { scenes, three: m };
      return null;
    }
    return `no loaded module exported three's Scene (looked at ${urls.length} three URLs of ${all} resource entries)`;
  });
}

/** The world's drop-shadow draws, wherever drawn or hidden (the map's data alone): each placement's world centre. */
async function candidates(p: Page): Promise<{ list: Candidate[]; stages: Stages }> {
  return p.evaluate(() => {
    type O = { name: string; visible: boolean; parent: O | null; children: O[]; userData: Record<string, unknown>; isMesh?: boolean; isInstancedMesh?: boolean;
      count: number; matrixWorld: { elements: number[] }; geometry: { boundingSphere: { center: { x: number; y: number; z: number } } | null; computeBoundingSphere(): void };
      material: { polygonOffset?: boolean; polygonOffsetFactor?: number; polygonOffsetUnits?: number; map?: { name?: string } | null } | unknown[]; getMatrixAt(i: number, m: unknown): void };
    const tap = (window as unknown as { __spoTap?: { scenes: Map<O, unknown>; three: Record<string, new () => unknown> } }).__spoTap;
    const stages = { tap: !!tap, scenes: tap?.scenes.size ?? 0, sceneChildren: [] as string[], world: null as string | null, meshes: 0, instanced: 0, named: 0, decal: 0, prop: 0, hiddenMembers: 0 };
    if (!tap) return { list: [], stages };
    for (const s of tap.scenes.keys()) for (const c of s.children) if (stages.sceneChildren.length < 40) stages.sceneChildren.push(c.name || '(unnamed)');
    const world = [...tap.scenes.keys()].map((s) => s.children.find((c) => / worldmodel$/.test(c.name))).find((g) => !!g);
    if (!world) return { list: [], stages };
    stages.world = world.name;
    const M4 = tap.three['Matrix4'] as unknown as new () => { elements: number[]; multiplyMatrices(a: unknown, b: unknown): unknown };
    const V3 = tap.three['Vector3'] as unknown as new (x: number, y: number, z: number) => { x: number; y: number; z: number; applyMatrix4(m: unknown): unknown };
    const decal = (o: O): boolean => { const m = o.material as { polygonOffset?: boolean; polygonOffsetFactor?: number; polygonOffsetUnits?: number }; return !Array.isArray(o.material) && !!m.polygonOffset && m.polygonOffsetFactor === -1 && m.polygonOffsetUnits === -1; };
    const isProp = (o: O): boolean => { for (let q: O | null = o; q && q !== world; q = q.parent) if (q.userData['forgeBaseProp']) return true; return false; };
    const out: { at: [number, number, number]; name: string; prop: boolean; texture: string | null }[] = [];
    const walk = (o: O): void => {
      if (o.isMesh) { stages.meshes++; if (o.isInstancedMesh) stages.instanced++; }
      if (o.isMesh && (/shadow/i.test(o.name) || decal(o))) {
        if (/shadow/i.test(o.name)) stages.named++;
        if (decal(o)) stages.decal++;
        if (isProp(o)) stages.prop++;
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        const c = o.geometry.boundingSphere!.center;
        const texture = Array.isArray(o.material) ? null : (o.material as { map?: { name?: string } | null }).map?.name ?? null;
        if (o.isInstancedMesh) {
          const im = new M4(), wm = new M4();
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, im);
            if (im.elements[0] === 0 && im.elements[5] === 0 && im.elements[10] === 0) { stages.hiddenMembers++; continue; }   // `world.ts` ZERO_MATRIX: a hidden member
            wm.multiplyMatrices(o.matrixWorld, im);
            const v = new V3(c.x, c.y, c.z); v.applyMatrix4(wm);
            out.push({ at: [v.x, v.y, v.z], name: o.name, prop: isProp(o), texture });
          }
        } else {
          const v = new V3(c.x, c.y, c.z); v.applyMatrix4(o.matrixWorld);
          out.push({ at: [v.x, v.y, v.z], name: o.name, prop: isProp(o), texture });
        }
      }
      for (const k of o.children) walk(k);
    };
    walk(world);
    return { list: out, stages };
  });
}

/** The two fixed views: the nearest prop drop shadows to spawn A, `VIEW_SPREAD` apart, the SEAL short of each facing it. */
function viewsOf(list: Candidate[]): View[] {
  const own = process.env['S2U_SHADOW_VIEWS'];
  if (own) return own.split(';').map((s) => { const [x, y, z, yaw] = s.split(',').map(Number); return { x: x!, y: y!, z: z!, yaw: yaw! }; });
  const d2 = (a: [number, number, number], b: [number, number, number]): number => Math.hypot(a[0] - b[0], a[2] - b[2]);
  const props = list.filter((c) => c.prop);
  const pool = (props.length ? props : list).slice().sort((a, b) => d2(a.at, SPAWN_A) - d2(b.at, SPAWN_A) || a.at[0] - b.at[0] || a.at[2] - b.at[2]);
  const first = pool[0];
  if (!first) return [];
  const second = pool.find((c) => d2(c.at, first.at) >= VIEW_SPREAD) ?? pool[1];
  return [first, second].filter((c): c is Candidate => !!c).map((c) => {
    const dx = SPAWN_A[0] - c.at[0], dz = SPAWN_A[2] - c.at[2], len = Math.hypot(dx, dz) || 1;
    const x = c.at[0] + (dx / len) * STAND_OFF, z = c.at[2] + (dz / len) * STAND_OFF;
    // Facing the shadow: the walk's forward is (-sin yaw, -cos yaw) in x / z (`walk.ts`'s look).
    const yaw = (Math.atan2(-(c.at[0] - x), -(c.at[2] - z)) * 180) / Math.PI;
    return { x, y: c.at[1], z, yaw };
  });
}

/** What one view reads: the last frame's draw calls and the drop-shadow meshes, total / visible / in the frustum. */
async function readView(p: Page): Promise<Record<string, unknown>> {
  return p.evaluate(() => {
    type O = { name: string; visible: boolean; parent: O | null; children: O[]; userData: Record<string, unknown>; isMesh?: boolean; isInstancedMesh?: boolean;
      count: number; matrixWorld: unknown; geometry: { boundingSphere: { center: unknown; radius: number } | null; computeBoundingSphere(): void };
      material: unknown; getMatrixAt(i: number, m: unknown): void };
    type Tally = { meshes: number; meshesVisible: number; meshesInView: number; instances: number; instancesVisible: number; instancesInView: number };
    const tap = (window as unknown as { __spoTap?: { scenes: Map<O, { projectionMatrix: unknown; matrixWorldInverse: unknown }>; three: Record<string, unknown> } }).__spoTap;
    const v = window.__viewer;
    const rs = v.renderStats?.() ?? null;
    const base = { drawCalls: rs?.sum.render.drawCalls ?? null, triangles: rs?.sum.render.triangles ?? null, renderStats: rs, stats: { shadowDraws: v.stats().shadowDraws, backend: v.stats().backend, map: v.stats().map }, toggles: v.toggles(), video: v.video(), camera: v.camera() };
    if (!tap) return { ...base, missing: 'the scene tap was not installed' };
    let world: O | undefined, camera: { projectionMatrix: unknown; matrixWorldInverse: unknown } | undefined;
    for (const [s, c] of tap.scenes) { const g = s.children.find((k) => / worldmodel$/.test(k.name)); if (g) { world = g; camera = c; } }
    if (!world || !camera) return { ...base, missing: 'no rendered scene held the world group' };
    type Mat = { elements: number[]; multiplyMatrices(a: unknown, b: unknown): Mat };
    type Sph = { copy(s: unknown): Sph; applyMatrix4(m: unknown): Sph };
    const T = tap.three as unknown as { Frustum: new () => { setFromProjectionMatrix(m: Mat): unknown; intersectsSphere(s: Sph): boolean }; Matrix4: new () => Mat; Sphere: new () => Sph };
    const frustum = new T.Frustum(), pv = new T.Matrix4();
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    const shown = (o: O): boolean => { for (let q: O | null = o; q; q = q.parent) if (!q.visible) return false; return true; };
    const decal = (o: O): boolean => { const m = o.material as { polygonOffset?: boolean; polygonOffsetFactor?: number; polygonOffsetUnits?: number }; return !Array.isArray(o.material) && !!m.polygonOffset && m.polygonOffsetFactor === -1 && m.polygonOffsetUnits === -1; };
    const fresh = (): Tally => ({ meshes: 0, meshesVisible: 0, meshesInView: 0, instances: 0, instancesVisible: 0, instancesInView: 0 });
    const byName = fresh(), byDecal = fresh(), either = fresh();
    const names: Record<string, number> = {};
    const im = new T.Matrix4(), wm = new T.Matrix4(), sphere = new T.Sphere();
    const walk = (o: O): void => {
      const n = o.isMesh && /shadow/i.test(o.name), d = o.isMesh && decal(o);
      if (n || d) {
        const into = [n ? byName : null, d ? byDecal : null, either].filter((t): t is Tally => !!t);
        const vis = shown(o);
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        let inView = false;
        if (o.isInstancedMesh) {
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, im);
            if (im.elements[0] === 0 && im.elements[5] === 0 && im.elements[10] === 0) continue;   // a hidden member (`world.ts` ZERO_MATRIX)
            wm.multiplyMatrices(o.matrixWorld, im);
            sphere.copy(o.geometry.boundingSphere).applyMatrix4(wm);
            const iv = vis && frustum.intersectsSphere(sphere);
            inView ||= iv;
            for (const t of into) { t.instances++; if (vis) t.instancesVisible++; if (iv) t.instancesInView++; }
          }
        } else {
          sphere.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
          inView = vis && frustum.intersectsSphere(sphere);
          for (const t of into) { t.instances++; if (vis) t.instancesVisible++; if (inView) t.instancesInView++; }
        }
        for (const t of into) { t.meshes++; if (vis) t.meshesVisible++; if (inView) t.meshesInView++; }
        if (vis) names[o.name] = (names[o.name] ?? 0) + 1;
      }
      for (const k of o.children) walk(k);
    };
    walk(world);
    return { ...base, shadowByName: byName, shadowByDecalMaterial: byDecal, shadowEither: either, visibleShadowMeshNames: names };
  });
}

test('LATER 1956 evidence: Shadows Off on MP2 -- the drop shadows and the draw calls at two fixed views', async ({ page }, testInfo) => {
  // An evidence probe, run on demand only (Codex cx-evprobes): the gate's browser modes discover every spec, and this one
  // needs MP2's data and the scene's instruments -- so it runs only when S2U_SHADOWS_PROBE=1 is set.
  test.skip(process.env.S2U_SHADOWS_PROBE !== '1','the LATER 1956 evidence probe: set S2U_SHADOWS_PROBE=1 to run it');
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  // Before the page's code: the resource timing buffer widened, so three's module is still listed when the tap looks for it.
  await page.addInitScript(() => { try { performance.setResourceTimingBufferSize(1_000_000); } catch { /* an old browser: the default 250 */ } });
  await page.addInitScript((preset) => { try { localStorage.setItem('s2u.viewer.video2', JSON.stringify({ preset })); } catch { /* no store */ } }, PRESET);
  await page.goto(`${TEST_ROOM}?map=MP2&mode=play&fly&devmode&kit=62,15,121,126,255`);
  const status = page.locator('#status');
  await expect(status).toContainText('FROSTFIRE (MP2)');
  await expect(status).toContainText('triangles');
  await holdReleased(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await page.evaluate(() => window.__viewer.setMode('walk'))).toBe(true);
  await settle(page, 10);
  const tapMissing = await installSceneTap(page);
  if (tapMissing) problems.push(`scene tap: ${tapMissing}`);
  // The tap notes a scene at its next render: wait (up to ~120 frames) until one holding the world group is noted.
  let picked = await candidates(page);
  for (let tries = 0; tries < 24 && !tapMissing && picked.stages.world === null; tries++) { await settle(page, 5); picked = await candidates(page); }
  const list = picked.list;
  const views = viewsOf(list);
  if (views.length < 2) problems.push(`the pick found ${list.length} drop-shadow candidates (${list.filter((c) => c.prop).length} on props), ${views.length} views; stages: ${JSON.stringify(picked.stages)}`);
  const records: Record<string, unknown>[] = [];
  for (const [i, view] of views.entries()) {
    const stood = await page.evaluate(([x, y, z, yaw, pitch]) => {
      const ok = window.__viewer.teleport?.(x, y, z, yaw) ?? false;
      if (!ok) window.__viewer.setCamera({ x, y: y + 15.4, z, yaw, pitch });   // no floor at the feet: the pose as `accuracy.spec.ts` sets it
      window.__viewer.setCamera({ yaw, pitch });
      return ok;
    }, [view.x, view.y, view.z, view.yaw, PITCH] as const);
    await page.evaluate(() => window.__viewer.walkFor(0.3, { forward: 0 }));
    await page.waitForTimeout(1500);
    await settle(page, 20);
    const read = await readView(page);
    const shot = join(OUT, `view-${i + 1}.png`);
    await page.screenshot({ path: shot });
    const record = { label: LABEL, preset: PRESET, view: i + 1, pose: { ...view, pitch: PITCH }, teleported: stood, tapMissing, ...read };
    records.push(record);
    const json = join(OUT, `view-${i + 1}.json`);
    writeFileSync(json, JSON.stringify(record, null, 2));
    await testInfo.attach(`view-${i + 1}.json`, { path: json, contentType: 'application/json' });
    await testInfo.attach(`view-${i + 1}.png`, { path: shot, contentType: 'image/png' });
    console.log(`[${LABEL}] view ${i + 1}: drawCalls ${String(read['drawCalls'])}, shadows visible in view ${JSON.stringify((read['shadowEither'] as { meshesInView?: number } | undefined)?.meshesInView ?? null)}`);
  }
  const summary = { label: LABEL, preset: PRESET, candidates: list.length, propCandidates: list.filter((c) => c.prop).length, stages: picked.stages, tapMissing, views, problems, records: records.map((r) => ({ view: r['view'], drawCalls: r['drawCalls'], shadowByName: r['shadowByName'], shadowByDecalMaterial: r['shadowByDecalMaterial'] })) };
  writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  await testInfo.attach('summary.json', { path: join(OUT, 'summary.json'), contentType: 'application/json' });
  // A measurement: only that the page loaded and the values were read; the base and the head both pass.
  expect(views.length).toBe(2);
  for (const r of records) expect(typeof r['drawCalls']).toBe('number');
});
