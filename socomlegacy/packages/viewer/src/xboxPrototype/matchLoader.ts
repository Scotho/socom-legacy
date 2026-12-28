import { lightweightMatchChosen } from '../lightweightMatchOptIn';
import { pageDeviceClass, type DeviceClass } from '../deviceClass';
import { readGraphicsBackend } from '../graphicsBackend';
import type { ServerEvent } from '../net/protocol';
import type { NetClient } from '../net/client';
import { loadKeeps, missionMapPath } from '../lobbyMatch';
import type { MatchLoader, MatchMountOptions, MountedMatch } from '../matchMount';
import type { SceneRenderer } from './sceneFrame';
import type { walkingRuntime } from './walkingRuntime';
import type { WalkingSound } from './sound';
import { typedModels, walkingAssets } from './runtimeAssets';
import { MATCH_ABORT_DIALOG_ID } from '../matchAbort';
import { PROTOTYPE_BONE_LIMIT_ADAPTATION } from './model';
import { frameCapGate } from '../frameCap';
import { pageSettings } from '../pageStore';
import { observeHudPreferences, readHudPreferences } from '../hudPreferences';
import type { HudState } from '../hudState';

/** Browser adaptation. Only a mounted match follows the player's saved layout. */
export function bindMatchHudLayout(hud: Pick<HudState, 'customize'>): () => void {
  hud.customize(readHudPreferences());
  return observeHudPreferences(prefs => hud.customize(prefs));
}

/**
 * The lightweight match behind the real front end (a browser adaptation for the Xbox class, opt-in; no original).
 *
 * The real menus, lobby, launch, return and map change stay the real client's (`../frontEnd`, `../lobbyMatch`): this
 * wraps the page's own `MatchLoader` and replaces only what a mount builds. Loading -- the worker, the decode, what is
 * kept and let go -- is the inner loader's, untouched. A mount takes the mission's decoded assets from it and stands
 * the experiment's numeric runtime and raw WebGL2 renderer on them (`./walkingRuntime`, `./raw`) instead of the
 * production scene graph and renderer, with the lobby's own client adopted (`PrototypeOnline.adopt`) and handed back at
 * the match's end. The game's rules, movement, firearms and wire are the shared modules the production match uses.
 *
 * What the lightweight match does not draw or mount yet is the experiment's own list (`./model` PROTOTYPE_OMISSIONS).
 * Nothing here is reached unless the page's engine is the lightweight one (`lightweightMatchWanted`, the front end's one
 * decision: `../lightweightMatchOptIn` `pageLightweightMatch`).
 */

/** The engine's key: '1' the lightweight match, '0' the standard engine, else the class's default (`../lightweightMatchOptIn`). */
export { LIGHTWEIGHT_MATCH_KEY } from '../lightweightMatchOptIn';

/**
 * Whether this page's engine is the lightweight match: the front end's decision (`../lightweightMatchOptIn`
 * `lightweightMatchChosen`) -- on the Xbox class or pick, `?lightweightmatch=1` / `=0`, else the saved choice (`read`, the
 * page's storage door), else the class's default. `on` names the class and pick; absent, the page's.
 */
export function lightweightMatchWanted(win: { location?: { search: string } } | undefined, read?: (key: string) => string | null, on?: { deviceClass: DeviceClass; pick: boolean }): boolean {
  const pick = (): boolean => { try { return readGraphicsBackend() === 'xbox'; } catch { return false; } };
  return lightweightMatchChosen({ search: win?.location?.search, ...(read ? { read } : {}), ...(on ?? { deviceClass: pageDeviceClass, pick: pick() }) });
}

/**
 * The lightweight match's frame rate: the original's 30 a second (research 179 §2, R116.14: the game frame cap
 * `DAT_003e1400` = 30, `FUN_003aff30`). Not a preference here: on the console (Developer Mode, 2026-11-19) the same room
 * held about 590 MiB at 30 a second and its GPU process grew past the app's limit uncapped. A divergence from the
 * production frame cap (VS-4, `../frameCap`, which steps the game on a skipped draw): this loop steps the game and polls
 * the pad on its drawn frames only, about 30 a second -- production's envelope on a 30 Hz display (XBOX-INTEGRATE's review F4).
 */
const LIGHTWEIGHT_FRAME_CAP = 30;

/** An instrument's allocation refusal threshold for the raw renderer's payload, as the experiment page's; not a console limit. */
const PAYLOAD_LIMIT_BYTES = 96 * 1024 * 1024;
/** The lobby's events kept while the mount builds (the production mount's own bound, `LOBBY_MATCH_EVENTS_ADAPTATION`'s order of size). */
export const PENDING_EVENTS = 4096;
/**
 * A development build's test switch (a browser adaptation, no original): '1' draws no hostages on the Xbox Lite page; anything
 * else, nothing there or a storage that cannot be read draws them. Read through the page's one storage door (`../pageStore`).
 */
export const NO_HOSTAGES_TEST_KEY = 's2u.xbtest.noHostages';

/** The renderer's CPU clocks and counts for an instrument (`./raw` stats), when it carries them. */
function renderCost(renderer: { stats: object } | null): Record<string, number> | null {
  const s = renderer?.stats as Record<string, unknown> | undefined; if (!s) return null;
  const out: Record<string, number> = {};
  for (const key of ['cpuSetupMs', 'cpuWorldMs', 'cpuEffectsMs', 'cpuHudMs', 'cpuFenceMs', 'hudDrawCalls', 'cpuErrorCheckMs', 'heldFrames', 'drawCalls', 'batches', 'triangles', 'particles']) if (typeof s[key] === 'number') out[key] = s[key] as number;
  return out;
}

/** A test's and an instrument's read of the mounted lightweight match; never the game's state. */
export interface LightweightMatchReport { stage: string; error: string; frames: number; players: number; map: string; /** Particles the effects have emitted so far; null with no effect data. */ emitted: number | null; /** The throwables' counts (`./walkingGrenades` `report`); null before the runtime. */ grenades: { thrown: number; launched: number; explosions: number; held: string | null; left: number; blinds: number; arcSegments: number } | null; /** The menus over the game (`./walkingMenus` `report`); null before the runtime or without a HUD. */ menus: { start: boolean; inventory: boolean; aborting: boolean; gate: { walking: boolean; alive: boolean; canChange: boolean; current: number; count: number } } | null; /** The Chat menu and the voice (`./walkingTalk` `report`). */ talk: { menu: boolean; voice: { channel: number | null; holder: number | null; talking: boolean } | null; heard: number } | null; cost: { frames: number; step: number; laps: Record<string, number>; render: Record<string, number> | null } | null }
type Reported = { __lightweightMatch?: () => LightweightMatchReport; /** A development build's instrument: the flashbang's blind started as the room's blast starts it. */ __lightweightBlind?: (level: 1 | 2 | 3) => void; /** A development build's instrument: ABORT confirmed, as the START menu's row. */ __lightweightAbort?: () => void };

export function lightweightMatchLoader(inner: MatchLoader, doc: Document = document): MatchLoader {
  return {
    load: (mission, variant) => inner.load(mission, variant),   // DAY-8: the told variant passed through
    // The production prepare builds the production world and renderer ahead of the launch; the lightweight mount uses
    // neither, so a prepare is the mission's decode alone (the inner loader keeps it for the mount).
    prepare: (mission, variant) => inner.load(mission, variant).then(() => undefined, () => undefined),
    holds: () => null,
    dropPrepared: () => { inner.dropPrepared(); },
    reseat: () => { inner.reseat(); },
    dispose: () => { inner.dispose(); },
    mount: (target, o) => {
      if (resumesOwnSeat(o, o.events)) return inner.mount(target, o);
      let current: MountedMatch = mountLightweight(inner, target, o, doc, (events) => { current = inner.mount(target, { ...o, events }); });
      return {
        get canvas() { return current.canvas; },
        net: () => current.net(),
        ended: () => current.ended(),
        lobbyLine: (line) => { current.lobbyLine(line); },
        release: () => current.release(),
        close: () => { current.close(); },
      };
    },
  };
}

/** The room's stem of a mission's map, as its welcome names it. */
const stemOf = (mission: string): string => /([^/]+)\.ZDB$/i.exec(missionMapPath(mission) ?? '')?.[1] ?? '';

/**
 * HS-178 (a browser adaptation, no original): `events` hold the room's `resume` of this client's own seat -- the player is
 * back in the body the room kept. The lightweight match cannot stand him in it (`./walkingRuntime` ends the match on it),
 * so the page's own full match is mounted in its place, on the same open client and with every event: no new hello, no
 * goodbye, one seat. One way and once: the full match never comes back here. A watcher, and a room on another map, are
 * left to the runtime's own refusals.
 */
function resumesOwnSeat(o: Pick<MatchMountOptions, 'client' | 'handOff'>, events: readonly ServerEvent[]): boolean {
  return o.client.role === 'player' && events.some((e) => e.type === 'resume' && e.id === o.client.id)
    && !events.some((e) => e.type === 'welcome' && e.map !== stemOf(o.handOff.mission));
}

/** `full` mounts the page's full match in this one's place, given the room's events so far (`resumesOwnSeat`). */
function mountLightweight(inner: MatchLoader, target: HTMLElement, o: Omit<MatchMountOptions, 'assets'>, doc: Document, full: (events: ServerEvent[]) => void): MountedMatch {
  const win = doc.defaultView ?? window;
  const canvas = doc.createElement('canvas');
  canvas.width = 640; canvas.height = 448;                 // the PS2 frame, as the experiment page's
  canvas.className = 's2u-lightweight-match';
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', objectFit: 'contain', background: '#000', outline: 'none' });
  target.append(canvas);

  const stem = stemOf(o.handOff.mission);
  let runtime: ReturnType<typeof walkingRuntime> | null = null, renderer: (SceneRenderer & { dispose(): unknown }) | null = null;
  let stopLayout: (() => void) | undefined;
  let sound: WalkingSound | null = null, raf = 0, gone = false, frames = 0, stage = 'loading', error = '', loadOver = false, owed = false;
  // The room's events between this mount and the runtime's adoption, after the lobby's own (`o.events`). Kept BY REFERENCE
  // (`../net/keptEvents` `noteHeard`: a copy loses its receipt stamp): the object the client handed on, never a copy; the
  // adoption's `[...o.events, ...pending]` copies the array, not the events. What it keeps is the full page's queues' one rule
  // (`../lobbyMatch` `loadKeeps`: no system notice, no presentation alone, which no door takes when kept), so a load's shots
  // never spend the bound a later plant or turret release needs.
  const pending: ServerEvent[] = [];
  let hear: (() => void) | null = o.client.on((event) => { if (loadKeeps(event) && pending.length < PENDING_EVENTS) pending.push(event); });
  const fail = (reason: unknown): void => {
    if (gone || error) return;
    error = reason instanceof Error ? reason.message : String(reason); stage = 'failed';
    win.cancelAnimationFrame(raf);
    sound?.heartbeat(null);                                // HS-074: no frame runs after this to stop it
    console.error('lightweight match:', error);
  };
  (win as unknown as Reported).__lightweightMatch = () => ({ stage, error, frames, players: runtime ? 1 + runtime.frame.others.length : 0, map: stem, emitted: runtime?.effectsEmitted() ?? null,
    grenades: runtime ? (({ thrown, launched, explosions, held, left, blinds, arcSegments }) => ({ thrown, launched, explosions, held, left, blinds, arcSegments }))(runtime.grenadeStats()) : null,
    menus: runtime ? (m => m ? { start: m.start, inventory: m.inventory, aborting: m.aborting, gate: m.gate } : null)(runtime.menuStats()) : null, talk: runtime?.talkStats() ?? null,
    cost: runtime ? { ...runtime.costStats(), render: renderCost(renderer) } : null });
  if (import.meta.env.DEV) (win as unknown as Reported).__lightweightBlind = (level) => { runtime?.blindNow(level); };
  if (import.meta.env.DEV) (win as unknown as Reported).__lightweightAbort = () => { runtime?.abortNow(); };
  // A development build's instrument: the runtime's whole report (the HUD's board, the hostages drawn).
  if (import.meta.env.DEV) (win as unknown as { __lightweightReport?: () => unknown }).__lightweightReport = () => runtime?.report() ?? null;

  /**
   * HS-178: the player's own `resume` came while this match was loading: this mount let go -- its client open and its audio
   * unspent, both the full match's now -- and the full match mounted. True when it did; the caller then stops. A full
   * match that will not mount ends as a load that failed does (`ended`).
   */
  const handOver = (): boolean => {
    const events = [...o.events, ...pending];
    if (!resumesOwnSeat(o, events)) return false;
    teardown(true);
    try { full(events); } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
      console.error('lightweight match, the full match in its place:', error);
      o.audio?.release();
      owed = true;                                         // nobody took the client: `release` or `close` below still does
    }
    return true;
  };

  void (async () => {
    const assets = await inner.load(o.handOff.mission, o.handOff.welcome?.variant);   // DAY-8: the welcome's variant
    if (gone || handOver()) return;
    if (!assets?.map.body || !assets.clips?.clips.length) throw new Error('The mission did not decode a map, a body and its motions');
    const map = assets.map, typed = typedModels(map, PROTOTYPE_BONE_LIMIT_ADAPTATION, !(import.meta.env.DEV && pageSettings.get(NO_HOSTAGES_TEST_KEY) === '1')), models = typed.models;
    stage = 'building renderer';
    const built = await (await import('./raw')).rawPrototype(canvas, map, models, PAYLOAD_LIMIT_BYTES, Object.keys(map.weapons ?? {}), true);
    if (gone) { await built.dispose(); return; }
    renderer = built as SceneRenderer & { dispose(): unknown };
    if (built.hud) stopLayout = bindMatchHudLayout(built.hud);
    const [{ walkingRuntime: mountWalking }, { walkingSound }] = await Promise.all([import('./walkingRuntime'), import('./sound')]);
    if (gone || handOver()) return;                        // the last look: from here to the runtime's adoption nothing yields
    const rig = walkingAssets(map, models, typed.types);
    stage = 'mounting';
    hear?.(); hear = null;
    runtime = mountWalking(canvas, rig.map, assets.clips, rig.models,
      { url: o.client.url, map: stem, name: '', adopt: { client: o.client, events: [...o.events, ...pending] } }, built.hud, assets.effects ?? null,
      { startMenuOptions: o.startMenuOptions, captions: () => assets.sound?.data?.taunts?.captions ?? null, title: map.name ?? null,
        taunts: o.taunts, messages: o.messages, talk: o.handOff.talk, soundData: () => assets.sound?.data ?? null, gameVars: o.gameVars,
        // The match's own audio on the menus' context (`../frontEnd` `frontEndMatchSound`), made by the mount's call and in
        // `../matchMount`'s order: the map's data, then its loops (`soundLines`), before the kept events are replayed (`join`,
        // `net.replayAdopted`). Lent after the mount, its round audio folded none of them and a decided round played a second
        // result (X1); the data any later, a kept round start's intro would play as a live round's late one (`../roundAudio`
        // `setCues`). Held in `sound` from here, so a mount that then fails is let go with it (`teardown`).
        sound: (walk, fly) => {
          if (!o.audio) return null;
          sound = walkingSound(o.audio.game, walk, fly);
          sound.setData(assets.sound?.data ?? null, assets.map.snowFootsteps);
          if (assets.sound) sound.setLoops(assets.sound.loops);
          return sound;
        } });
    pending.length = 0;
    canvas.focus();
    let last = win.performance.now();
    const gate = frameCapGate(LIGHTWEIGHT_FRAME_CAP);
    const frame = (stamp: number): void => {
      if (gone || error) return;
      // A frame not due is not stepped either: the next one takes the whole interval (the experiment page's cap, as run).
      if (!gate.shouldDraw(stamp) || built.ready() === false) { raf = win.requestAnimationFrame(frame); return; }
      try {
        const now = win.performance.now(), real = (now - last) / 1000, dt = Math.min(real, 0.1); last = now;
        const current = runtime!.step(dt, now, real);
        current.realDeltaSeconds = frames === 0 ? 0 : real;
        built.render(current);
        frames++;
        if (!loadOver) { loadOver = true; stage = 'rendering'; runtime!.loaded(); o.audio?.game.endLoad(); o.firstFrame?.(); }
        raf = win.requestAnimationFrame(frame);
      } catch (reason) { fail(reason); }
    };
    raf = win.requestAnimationFrame(frame);
  })().catch(fail);

  const teardown = (keepAudio = false): void => {
    gone = true; win.cancelAnimationFrame(raf);
    hear?.(); hear = null;
    // Each part on its own: one that throws must not keep the next (the sound's worker, the context, the canvas).
    const part = (run: () => void): void => { try { run(); } catch (reason) { console.error('lightweight match teardown:', reason); } };
    part(() => { runtime?.setSound(null); });
    part(() => { sound?.dispose(); }); sound = null;
    part(() => { runtime?.dispose(); }); runtime = null;
    part(() => stopLayout?.()); stopLayout = undefined;
    if (!keepAudio) part(() => { o.audio?.release(); });
    const owned = renderer; renderer = null;
    part(() => { void Promise.resolve(owned?.dispose()).catch(() => undefined); });
    canvas.remove();
    if ((win as unknown as Reported).__lightweightMatch) delete (win as unknown as Reported).__lightweightMatch;
    delete (win as unknown as { __lightweightReport?: unknown }).__lightweightReport;
    delete (win as unknown as Reported).__lightweightBlind; delete (win as unknown as Reported).__lightweightAbort;
  };
  return {
    canvas,
    net: () => null,
    // The START menu's ABORT, run out: the page ends the match back to the game's lobby (`LobbyMatch` polls it).
    // A match that failed (a lost context, a thrown frame) draws nothing more: it ends as an abort does, back to the
    // game's lobby; a closed connection ends it as the production page's does (#365).
    ended: () => runtime?.aborted() ?? (error ? MATCH_ABORT_DIALOG_ID : o.client.state === 'closed' ? 365 : null),
    lobbyLine: () => { /* the round's queue lines are not drawn by the lightweight HUD yet */ },
    /** The match's end: the client back to the game's lobby, open (`LobbyMatch.matchOver`); null when there is none. */
    release: (): NetClient | null => {
      if (gone && !owed) return null;
      owed = false;
      const client = runtime ? runtime.release() : o.client.state === 'open' ? o.client : (o.client.close(), null);
      if (!gone) teardown();
      return client;
    },
    close: (): void => {
      if (gone) { if (owed) { owed = false; o.client.close(); } return; }
      const mounted = runtime !== null;
      teardown();                                           // a mounted runtime's dispose closes its client
      if (!mounted) o.client.close();
    },
  };
}
