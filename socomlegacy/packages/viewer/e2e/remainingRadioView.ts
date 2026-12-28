import type { Page } from '@playwright/test';
import type { InstancedMesh, Mesh, Object3D, Scene, WebGLRenderer } from 'three';
import type { SceneProjectileWire, ServerEvent } from '../src/net/protocol';

/** Read-only browser instrument: Three's built-in devtools observation reports scenes without changing a render. */
export async function observeRadioScenes(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const state = window as Window & { __THREE_DEVTOOLS__?: EventTarget; __radioScenes?: Scene[]; __radioRenderers?: WebGLRenderer[] };
    state.__radioScenes = [];
    state.__radioRenderers = [];
    state.__THREE_DEVTOOLS__ = new EventTarget();
    state.__THREE_DEVTOOLS__.addEventListener('observe', (event) => {
      const object = (event as CustomEvent).detail as { isScene?: boolean; isWebGLRenderer?: boolean };
      if (object.isScene) state.__radioScenes!.push(object as Scene);
      if (object.isWebGLRenderer) state.__radioRenderers!.push(object as WebGLRenderer);
    });
  });
}

/** Read actual observed renderers; creates no probe context and changes no renderer state. */
export async function radioEnvironment(page: Page): Promise<object> {
  return page.evaluate(() => {
    const state = window as Window & { __radioRenderers?: WebGLRenderer[] };
    return { userAgent: navigator.userAgent, backend: window.__viewer.stats().backend,
      renderers: (state.__radioRenderers ?? []).map((renderer) => {
        const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
        return { renderer: String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
          vendor: String(gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR)), version: String(gl.getParameter(gl.VERSION)) };
      }) };
  });
}

export interface AircraftDraw { key: string; path: string; visible: boolean; at: [number, number, number] }

/**
 * Actual mesh/instance matrices as the last render left them; no updateMatrixWorld, transform or visibility writes.
 * The geometry's sphere centre makes a baked mesh's placement comparable with an instanced one. This is a rendered
 * object observation, not proof of unoccluded pixels or an original-console comparison; the aimed screenshots follow.
 */
export const aircraftDraws = (page: Page): Promise<AircraftDraw[]> => nodeDraws(page, '^worldmodel/chopper[12](?:/|=|$)');
/** The airstrike radio's housing (`radio_parts`) and its lit parts (`radio_on`), where the map has them: the last segments drawn. */
export const radioDrawn = async (page: Page): Promise<string[]> =>
  [...new Set((await nodeDraws(page, '=radio(?:_control|_portable)?/radio_(?:parts|on)$')).filter((d) => d.visible).map((d) => d.path.split('/').pop()!))].sort();
/** The meshes under a path the pattern matches, as `aircraftDraws` says. */
async function nodeDraws(page: Page, pattern: string): Promise<AircraftDraw[]> {
  return page.evaluate((pattern) => {
    const state = window as Window & { __radioScenes?: Scene[] };
    const draws: AircraftDraw[] = [];
    const wanted = new RegExp(pattern);
    const visible = (object: Object3D): boolean => {
      for (let at: Object3D | null = object; at; at = at.parent) if (!at.visible) return false;
      return true;
    };
    const point = (m: ArrayLike<number>, p: readonly number[]): [number, number, number] => [
      m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]!,
      m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]!,
      m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]!,
    ];
    for (const scene of state.__radioScenes ?? []) scene.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
      const sphere = mesh.geometry.boundingSphere;
      const centre = sphere ? [sphere.center.x, sphere.center.y, sphere.center.z] : [0, 0, 0];
      const instances = mesh as InstancedMesh;
      if (instances.isInstancedMesh) {
        const paths = instances.userData.nodePaths as string[] | undefined;
        paths?.forEach((path, i) => {
          if (!wanted.test(path)) return;
          const m = instances.instanceMatrix.array.subarray(i * 16, i * 16 + 16);
          // world.ts ZERO_MATRIX keeps the homogeneous component at 1 and collapses its whole linear transform.
          const hidden = [0, 1, 2, 4, 5, 6, 8, 9, 10].every((j) => m[j] === 0);
          draws.push({ key: `${mesh.uuid}:${i}`, path, visible: visible(mesh) && !hidden, at: point(mesh.matrixWorld.elements, point(m, centre)) });
        });
      } else {
        const path = mesh.userData.nodePath as string | undefined;
        if (path && wanted.test(path)) draws.push({ key: mesh.uuid, path, visible: visible(mesh), at: point(mesh.matrixWorld.elements, centre) });
      }
    });
    return draws;
  }, pattern);
}

/** Whether some visible aircraft mesh stands elsewhere 200 ms later: the node MOVES on this page (one mesh compared with itself). */
export async function aircraftMoves(page: Page): Promise<boolean> {
  const before = await aircraftDraws(page);
  await page.waitForTimeout(200);
  const after = await aircraftDraws(page);
  return after.some((d) => d.visible && before.some((b) => b.key === d.key && b.visible && Math.hypot(...d.at.map((x, k) => x - b.at[k]!)) > 0.1));
}

/** What the Xbox Lite page drew of a strike, sampled once a frame from its read-only hook (`xboxPrototypeStrike`). */
export interface LiteStrike { shown: number; places: number; rocketFrames: number; explosions: number; now: { on: boolean | null; rockets: number } | null }
type LiteWindow = Window & { xboxPrototypeStrike(path: string): { on: boolean | null; at: number[] | null; rockets: number; explosions: number } | null; __liteStrike?: LiteStrike & { last: string; run: number } };
/** Starts counting afresh: frames with the node shown, the different places it was drawn at, frames with a rocket, bursts. */
export async function startLiteStrike(page: Page, path: string): Promise<void> {
  await page.evaluate((path) => {
    const w = window as unknown as LiteWindow, base = w.xboxPrototypeStrike(path)?.explosions ?? 0, run = (w.__liteStrike?.run ?? 0) + 1;
    const s = w.__liteStrike = { shown: 0, places: 0, rocketFrames: 0, explosions: 0, now: null, last: '', run } as NonNullable<LiteWindow['__liteStrike']>;
    const sample = (): void => {
      if (w.__liteStrike?.run !== run) return;
      const r = w.xboxPrototypeStrike(path);
      if (r) {
        s.now = { on: r.on, rockets: r.rockets };
        if (r.on) { s.shown++; const at = JSON.stringify(r.at); if (r.at && at !== s.last) { s.last = at; s.places++; } }
        if (r.rockets) s.rocketFrames++;
        s.explosions = r.explosions - base;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, path);
}
export const liteStrike = (page: Page): Promise<LiteStrike> => page.evaluate(() => (window as unknown as LiteWindow).__liteStrike!);

/** Frame an actual visible aircraft mesh; this fly camera is a test instrument, and does not move the player's body. */
export async function frameAircraft(page: Page, draws: AircraftDraw[]): Promise<void> {
  const body = draws.find((d) => d.visible && /chopper/.test(d.path));
  if (!body) throw new Error('no visible aircraft mesh to frame');
  await page.evaluate((at) => {
    window.__viewer.setMode('fly');
    window.__viewer.setCamera({ x: at[0] + 180, y: at[1] + 70, z: at[2] + 180, yaw: 45, pitch: -15.38 });
  }, body.at);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

export interface ProjectileDrawFrame {
  time: number; pid: number; age: number; state: string; pos: [number, number, number];
  segmentFrom: { age: number; pos: [number, number, number] };
  key: string; model: string; at: [number, number, number]; visibleMeshes: number;
}
export interface ProjectileWelcomeCapture {
  count: number;
  first?: { time: number; wallTimeMs: number; timeOrigin: number; tick: number; role: string;
    flights: Pick<SceneProjectileWire, 'pid' | 'frame' | 'age' | 'pos'>[] };
  closes: { time: number; wallTimeMs: number; code: number; reason: string }[];
}

/**
 * MRP-15 passive test observer, installed only for the pending spectator. The native constructor receives its
 * original arguments; application callbacks, send, close and event propagation are untouched. This listener is
 * registered before the application can register its welcome handler, so the actual wire phase can seed the
 * observer's first interpolation segment. It never seeds game state or manufactures a transport event.
 */
export async function observeProjectileWelcome(page: Page, matchUrl: string): Promise<void> {
  await page.addInitScript((matchUrl) => {
    const state = window as Window & { __radioProjectileWelcome?: ProjectileWelcomeCapture };
    const capture: ProjectileWelcomeCapture = { count: 0, closes: [] };
    state.__radioProjectileWelcome = capture;
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        if (this.url !== matchUrl) return;
        this.addEventListener('message', (message) => {
          if (typeof message.data !== 'string') return;
          let event: ServerEvent;
          try { event = JSON.parse(message.data) as ServerEvent; } catch { return; }
          if (event.type !== 'welcome') return;
          capture.count = Math.min(4, capture.count + 1);
          capture.first ??= { time: performance.now(), wallTimeMs: Date.now(), timeOrigin: performance.timeOrigin,
            tick: event.tick, role: event.role,
            flights: (event.join?.sceneProjectiles ?? []).filter((p) => p.state === 'flight').slice(0, 64)
              .map((p) => ({ pid: p.pid, frame: p.frame, age: p.age, pos: [...p.pos] as [number, number, number] })) };
        });
        this.addEventListener('close', (event) => {
          if (capture.closes.length < 8) capture.closes.push({ time: performance.now(), wallTimeMs: Date.now(), code: event.code, reason: event.reason });
        });
      }
    };
  }, matchUrl);
}

export interface ProjectileSampleSnapshot {
  time: number; role: string | null; loadingBlocked: boolean; livePids: number[]; observedBursts: number;
  explosions: ReturnType<Window['__viewer']['grenade']>['explosions'];
}
export interface ProjectileDiagnostic {
  time: number; loadingBlocked: boolean; scenes: number;
  live: { pid?: number; state: string; age: number; pos: number[]; previous?: { age: number; pos: number[] } }[];
  drawings: { key: string; local: number[]; world: number[]; visible: boolean; visibleMeshes: number;
    worldReady: boolean; candidates: number[]; boundPid?: number; result: string }[];
}
export interface ProjectileObservation {
  started: boolean; frames: ProjectileDrawFrame[]; livePids: number[]; models: string[];
  bursts: { item: string; pos: [number, number, number] }[]; error?: string;
  beforeWelcome?: ProjectileSampleSnapshot; firstAdmitted?: ProjectileSampleSnapshot;
  firstDraw?: ProjectileSampleSnapshot & { pid: number; key: string };
  diagnostics: ProjectileDiagnostic[];
  welcome?: ProjectileWelcomeCapture;
}

/**
 * MRP-15 read-only render observation plus a labelled spectator test camera. The actual grenade hook identifies
 * a live pid; an actual RPGrenade group's interpolated local position uniquely binds its drawing, and its last
 * rendered world matrix/UUID supplies the observation. No model, visibility, matrix, projectile or actor is written. The sampler
 * is bounded and stopped explicitly. RPGrenade is the actual MP73 scene round's model, observed in its wire record.
 */
export async function startProjectileObservation(page: Page): Promise<void> {
  await page.evaluate(() => {
    type State = Window & { __radioScenes?: Scene[]; __radioProjectileWelcome?: ProjectileWelcomeCapture;
      __radioProjectileObservation?: ProjectileObservation & { running: boolean } };
    const state = window as State, observation: ProjectileObservation & { running: boolean } = {
      running: true, started: true, frames: [], livePids: [], models: [], bursts: [], diagnostics: [] };
    state.__radioProjectileObservation = observation;
    let calls = 0, focused = false, seededWelcome = false;
    type Point = { age: number; pos: [number, number, number] };
    const history = new Map<number, { previous?: Point; current: Point }>();
    const boundPid = new Map<string, number>(), boundDrawing = new Map<number, string>();
    const visible = (object: Object3D): boolean => {
      for (let at: Object3D | null = object; at; at = at.parent) if (!at.visible) return false;
      return true;
    };
    const snapshot = (): ProjectileSampleSnapshot => {
      const grenade = window.__viewer.grenade();
      return { time: performance.now(), role: window.__viewer.net?.()?.role ?? null,
        loadingBlocked: window.__viewer.loading().blocked,
        livePids: grenade.live.flatMap((p) => p.pid !== undefined && p.state === 'flight' ? [p.pid] : []),
        observedBursts: observation.bursts.length, explosions: structuredClone(grenade.explosions) };
    };
    observation.beforeWelcome = snapshot();
    const onSegment = (position: number[], from: number[], to: number[]): boolean => {
      const delta = to.map((v, i) => v - from[i]!), length2 = delta.reduce((sum, v) => sum + v * v, 0);
      const t = length2 ? Math.max(0, Math.min(1, position.reduce((sum, v, i) => sum + (v - from[i]!) * delta[i]!, 0) / length2)) : 0;
      return Math.hypot(...position.map((v, i) => v - (from[i]! + t * delta[i]!))) < 0.01;
    };
    const sample = (): void => {
      if (!observation.running || ++calls > 40_000) { observation.running = false; return; }
      try {
        const hook = window.__viewer;
        const grenade = hook?.grenade(), live = grenade?.live.filter((p) => p.pid !== undefined && p.state === 'flight') ?? [];
        const welcome = state.__radioProjectileWelcome;
        if (!seededWelcome && welcome?.first && live.length) {
          // Only the test's position history is seeded, from the real received welcome. The game has already
          // applied that same event normally. Its first draw may already be between this phase and its next step.
          for (const p of welcome.first.flights) history.set(p.pid, { current: { age: p.age, pos: [...p.pos] } });
          seededWelcome = true;
        }
        for (const pid of history.keys()) if (!live.some((p) => p.pid === pid)) history.delete(pid);
        for (const p of live) {
          if (!observation.livePids.includes(p.pid!) && observation.livePids.length < 64) observation.livePids.push(p.pid!);
          const prior = history.get(p.pid!), current: Point = { age: p.age, pos: [...p.pos] as [number, number, number] };
          // Raw simulation positions are distinct only when flight steps. Repeated RAF samples must not replace
          // the previous point with the current point. Missed simulation frames can leave a draw unmatched; no
          // tolerance is widened and no simulation/drawing method is intercepted to make the observation pass.
          history.set(p.pid!, { previous: prior && p.pos.some((v, i) => v !== prior.current.pos[i]) ? prior.current : prior?.previous, current });
        }
        for (const burst of grenade?.explosions ?? []) if (observation.bursts.length < 64
          && !observation.bursts.some((b) => b.item === burst.item && b.pos.every((v, i) => v === burst.pos[i]))) {
          observation.bursts.push({ item: burst.item, pos: [...burst.pos] as [number, number, number] });
        }
        if (!observation.firstAdmitted && live.length && hook.net?.()?.role === 'spectator') observation.firstAdmitted = snapshot();
        // Read-only diagnosis of the first admitted two seconds, at most 120 RAF samples and 16 objects each.
        // Keep rejected bindings as evidence; this never changes the strict segment/visibility acceptance below.
        const diagnostic: ProjectileDiagnostic | null = observation.firstAdmitted
          && performance.now() - observation.firstAdmitted.time <= 2000 && observation.diagnostics.length < 120 ? {
            time: performance.now(), loadingBlocked: hook.loading().blocked, scenes: state.__radioScenes?.length ?? 0,
            live: (grenade?.live ?? []).slice(0, 16).map((p) => ({ pid: p.pid, state: p.state, age: p.age, pos: [...p.pos],
              previous: p.pid === undefined ? undefined : history.get(p.pid)?.previous })), drawings: [] } : null;
        const found: ProjectileDrawFrame[] = [];
        const drawings = new Map<string, Object3D>();
        if (live.length) for (const scene of state.__radioScenes ?? []) scene.traverse((object) => {
          if (/RPG/i.test(object.name) && !observation.models.includes(object.name) && observation.models.length < 32) observation.models.push(object.name);
          if (object.name === 'RPGrenade') drawings.set(object.uuid, object);
        });
        for (const [key, pid] of boundPid) if (!drawings.has(key) || !live.some((p) => p.pid === pid)) {
          boundPid.delete(key); boundDrawing.delete(pid);
        }
        for (const object of drawings.values()) {
          const local = [object.position.x, object.position.y, object.position.z];
          const m = object.matrixWorld.elements, at: [number, number, number] = [m[12]!, m[13]!, m[14]!];
          const isVisible = visible(object), worldReady = Math.hypot(...at.map((v, i) => v - local[i]!)) < 0.01;
          let visibleMeshes = 0;
          object.traverse((child) => { if ((child as Mesh).isMesh && visible(child)) visibleMeshes++; });
          const candidates = live.filter((p) => {
            const points = history.get(p.pid!)!;
            return onSegment(local, (points.previous ?? points.current).pos, points.current.pos);
          });
          const detail = { key: object.uuid, local, world: at, visible: isVisible, visibleMeshes, worldReady,
            candidates: candidates.map((p) => p.pid!), boundPid: boundPid.get(object.uuid), result: 'unbound' };
          if (diagnostic && diagnostic.drawings.length < 16) diagnostic.drawings.push(detail);
          if (!isVisible) { detail.result = 'hidden'; continue; }
          // The grenade group is attached directly to the identity scene group. Exclude a newly inserted clone
          // whose world matrix has not yet been updated by a render; never force that update from this observer.
          if (!worldReady) { detail.result = 'world-pending'; continue; }
          if (!visibleMeshes) { detail.result = 'meshless'; continue; }
          let pid = boundPid.get(object.uuid);
          if (pid === undefined) {
            // grenade.ts drawLive lerps the previous/current physics positions. A unique segment match binds
            // the actual UUID once; coincident rockets remain ambiguous. One pid owns at most one live drawing.
            if (candidates.length !== 1) { detail.result = 'no-unique-segment'; continue; }
            if (boundDrawing.has(candidates[0]!.pid!)) { detail.result = 'pid-already-bound'; continue; }
            pid = candidates[0]!.pid!; boundPid.set(object.uuid, pid); boundDrawing.set(pid, object.uuid);
          }
          detail.result = 'bound'; detail.boundPid = pid;
          const flight = live.find((p) => p.pid === pid)!, points = history.get(pid)!;
          found.push({ time: performance.now(), pid: flight.pid!, age: flight.age, state: flight.state,
            pos: [...flight.pos] as [number, number, number], segmentFrom: points.previous ?? points.current,
            key: object.uuid, model: object.name, at, visibleMeshes });
          if (!observation.firstDraw) observation.firstDraw = { ...snapshot(), pid, key: object.uuid };
        }
        if (diagnostic) observation.diagnostics.push(diagnostic);
        observation.frames.push(...found);
        if (observation.frames.length > 2048) observation.frames.splice(0, observation.frames.length - 2048);
        // Only the actual admitted spectator's camera is moved. Follow the youngest live rocket so the screenshot
        // can show its short flight. These offsets are test framing choices, not gameplay or original camera values.
        const target = found.sort((a, b) => a.age - b.age)[0];
        if (target && hook.net?.()?.role === 'spectator') {
          if (!focused) { hook.setMode('fly'); focused = true; }
          hook.setCamera({ x: target.at[0] + 35, y: target.at[1] + 8, z: target.at[2] + 35,
            yaw: 45, pitch: -Math.atan2(8, Math.hypot(35, 35)) * 180 / Math.PI });
        }
      } catch (error) {
        state.__radioProjectileObservation!.error = String(error); observation.running = false;
      }
      if (observation.running) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

export async function projectileObservation(page: Page, stop = false): Promise<ProjectileObservation> {
  return page.evaluate((stop) => {
    const state = window as Window & { __radioProjectileObservation?: ProjectileObservation & { running: boolean };
      __radioProjectileWelcome?: ProjectileWelcomeCapture };
    const observation = state.__radioProjectileObservation;
    if (observation && stop) observation.running = false;
    return { started: observation?.started ?? false, frames: observation?.frames ?? [], livePids: observation?.livePids ?? [],
      models: observation?.models ?? [], bursts: observation?.bursts ?? [], beforeWelcome: observation?.beforeWelcome,
      firstAdmitted: observation?.firstAdmitted, firstDraw: observation?.firstDraw, diagnostics: observation?.diagnostics ?? [],
      welcome: state.__radioProjectileWelcome,
      ...(observation?.error ? { error: observation.error } : {}) };
  }, stop);
}
