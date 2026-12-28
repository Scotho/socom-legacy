// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM } from '@s2u/scene';
import { controllerConfigs } from '../src/controllerConfigs';
import { Hud, spectatorHudView } from '../src/hud';
import { PlayerLoadout } from '../src/loadout';
import { mountExchange } from '../src/matchExchange';
import { mountTouch, TOUCH_LAYER_MARKUP } from '../src/matchTouch';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { BODY_FADE_S, corpseShownS, RESPAWN_FADE_S, RESPAWN_PROMPT_S, SPAWN_FADE_IN_PER_S } from '../src/net/deaths';
import { RESPAWN_FADE_S as ROOM_FADE_S, RESPAWN_PRESS_S as ROOM_PRESS_S, SPAWN_FADE_IN_PER_S as ROOM_FADE_IN } from '../../match/src/room';
import type { Rules, ServerEvent } from '../src/net/protocol';
import { SNAPSHOT_HZ, TICK_HZ } from '../src/net/protocol';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';
import { respawnPrompt } from '../src/respawnPrompt';
import type { InputDevice } from '../src/weaponSelect';

/** RSP-6: socket event -> shared page state -> shared spectator view -> real HUD, without a browser or room. */
function page(rules: Rules = 'respawn', extra: Partial<NetPageDeps> = {}, welcomeTick = 0) {
  let socket: WebSocketLike | null = null, dead = false, corpseExpired = false, device: InputDevice = 'pad', last = 0;
  const hud = new Hud();
  hud.setVisible(true);
  const deathPoses: unknown[] = [], killers: unknown[] = [];
  let queued = 0;
  const walk = {
    setNetTap: () => {}, setLocked: () => {}, respawn: () => true, nudge: () => {},
    setTrigger: () => {}, setDead: (on: boolean) => { dead = on; },
    setDeathPose: (pose: unknown) => { deathPoses.push(pose); if (pose !== null) dead = true; },
    setDeathKiller: (killer: unknown) => { killers.push(killer); }, mode: () => 'walk', isDead: () => dead,
    queueRespawnAction: () => { queued++; return true; },
  } as unknown as WalkMode;
  const remote = {
    setTeam: () => {}, forget: () => {}, died: () => {}, clear: () => {}, frame: () => {},
  } as unknown as RemotePlayers;
  const net = new NetPage({
    walk, remote, hud, clips: () => null, remoteGrenade: () => {}, spectate: () => {}, respawned: () => {},
    ownCorpseExpired: () => corpseExpired,
    roundEffects: () => {}, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    socket: () => {
      socket = { binaryType: '', readyState: 1, send: () => {}, close: () => {} } as unknown as WebSocketLike;
      return socket;
    },
    ...extra,
  }, 'ws://test/ws', 'MP2', 'Tester', undefined, false, rules);
  socket!.onopen?.({} as Event);
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  server({
    type: 'welcome', id: 1, version: 4, map: 'MP2', tick: welcomeTick, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [], rules, round: 1, rounds: 11, ghost: false, epoch: 0, env: { revision: 0, epoch: 0, states: [] },
  });
  const die = (): void => {
    corpseExpired = false;
    server({ type: 'kill', killer: 3, victim: 1, weapon: '552', how: 'weapon', clip: 'death_stand_chest01' });
  };
  const spawn = (): void => { corpseExpired = false; server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 }); };
  const frame = (at: number): void => {
    vi.mocked(performance.now).mockReturnValue(at);
    // NET-RES-2d (NET-RES.R9): a live room speaks every tick (a snapshot each 33 ms, a pong each 2 s), so the fake
    // one speaks before each frame -- the link watch's 10 s bound kept.
    if (net.client.state === 'open') server({ type: 'pong', t: at, tick: 0 } as ServerEvent);
    net.frame(0, {} as never, false);
    hud.setSpectator(spectatorHudView(net, walk, undefined, device));
    hud.step((at - last) / 1000);
    last = at;
  };
  const prompts = (): string[] => hud.postsForDev().map((p) => p.text).filter((text) => text.includes('respawn'));
  const view = () => hud.state().model.spectator;
  /** The room's snapshot at its tick `tick` (no bodies): the room's clock as this page hears it. */
  const snapshot = (tick: number): void => { socket!.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [] }) } as unknown as MessageEvent); };
  return { net, walk, hud, server, die, spawn, frame, snapshot, prompts, view, deathPoses, killers, queued: () => queued,
    expireCorpse: () => { corpseExpired = true; }, device: (value: InputDevice) => { device = value; } };
}

beforeEach(() => {
  controllerConfigs.reset();
  vi.spyOn(performance, 'now').mockReturnValue(0);
});
afterEach(() => { vi.restoreAllMocks(); controllerConfigs.reset(); document.body.replaceChildren(); });

describe('respawn help (research 351)', () => {
  const CROSS = String.fromCharCode(166), CIRCLE = String.fromCharCode(183);
  const R2 = String.fromCharCode(190), R1 = String.fromCharCode(189);

  it('a late respawn load enters dead with no corpse pose or killer, then gets help and Action after five seconds (research 322 §5.3)', () => {
    const p = page();
    try {
      p.frame(20000); // The round was already running before this console loaded.
      p.server({ type: 'deadAtLoad', id: 1 } as ServerEvent);
      p.frame(20000);
      expect(p.walk.isDead()).toBe(true);
      expect(p.net.gate()).toMatchObject({ alive: false });
      expect(p.net.prompt()).toEqual({ ghost: false, sinceDeath: 0, respawnReady: false });
      expect(p.net.respawnInputActive()).toBe(true);
      expect(p.net.ghost(), 'the existing render seam hides its zero-alpha body').toBe(true);
      expect(p.net.pressRespawn()).toBe(false);
      expect(p.deathPoses.every((pose) => pose === null), 'no corpse death pose').toBe(true);
      expect(p.killers.every((killer) => killer === null), 'no killer camera').toBe(true);
      p.frame(25000);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      expect(p.net.pressRespawn()).toBe(false);
      p.frame(25001);
      expect(p.net.prompt()).toEqual({ ghost: false, sinceDeath: 5.001, respawnReady: true });
      expect(p.view()?.help?.[1]).toBe(`Press the ${CROSS} button to respawn.`);
      expect(p.net.pressRespawn()).toBe(true);
      expect(p.queued()).toBe(1);
      expect(p.hud.postsForDev().some((post) => /fragged|suicide|falls to/.test(post.text))).toBe(false);
      p.spawn(); p.frame(25016);
      expect(p.walk.isDead()).toBe(false);
      expect(p.net.ghost()).toBe(false);
      expect(p.net.prompt()).toBeNull();
      p.die(); p.frame(31017); // Ordinary death still needs its actual corpse expiry.
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
    } finally { p.net.close(); }
  });

  // B138 (BTL.R8's run 1: ready, one Cross, no spawn for 15 s): the room takes the press by its own ticks since the death
  // (`room.ts` `respawnReady`) and its loop drops a stall's ticks (`server.ts` `loop`), so a loaded room's 5 s outlast the
  // page's. The original's prompt and press are one controller on one clock (`FUN_00592560` D:L451699-451724): the page's
  // ready also waits for the room's ticks as heard (`NetClient.roomSecondsDead`), never ahead of the room.
  it('B138: a load death on a lagging room -- the page\'s 5 s alone never show ready before the room\'s 5 s as heard', () => {
    const p = page();
    try {
      p.snapshot(1000);
      p.server({ type: 'deadAtLoad', id: 1 } as ServerEvent);
      p.frame(6000);                                                   // six of the page's seconds ...
      p.snapshot(1000 + 3 * TICK_HZ);                                  // ... three of the room's (its loop dropped a stall's ticks)
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      expect(p.net.pressRespawn()).toBe(false);
      p.snapshot(1000 + RESPAWN_PROMPT_S * TICK_HZ);                   // the room's own gate is strict (> 5 s)
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      p.snapshot(1000 + RESPAWN_PROMPT_S * TICK_HZ + 1);
      expect(p.net.prompt()).toMatchObject({ respawnReady: true });
      expect(p.net.pressRespawn()).toBe(true);
    } finally { p.net.close(); }
  });

  // LATER 1843's review (finding 1): the room sends a kill inside its tick, before that tick's snapshot, and snapshots
  // only on even ticks (`room.ts` `stepRoom`), so the kill heard between 500 and 502 was the room's 501 or 502, and a
  // press the page sends on a snapshot at H runs at the room's H + 1 at the earliest. At H = 1100 a kill at 502 would
  // have 599 ticks at the press: short of the room's 10 s, so the page waits for 1102.
  it('B138: an ordinary death on a lagging room -- the corpse gone on the page, still unready until the room\'s 10 s as heard', () => {
    const p = page();
    try {
      p.snapshot(500);
      p.die();
      p.snapshot(502);                                                 // the room's next snapshot: the kill was 501 or 502
      p.expireCorpse();
      p.frame(12000);
      p.snapshot(500 + 6 * TICK_HZ);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      p.snapshot(500 + RESPAWN_FADE_S * TICK_HZ);                      // a press now runs at 1101: 599 ticks past a kill at 502
      expect(p.net.prompt(), 'a press the room may refuse is not offered').toMatchObject({ respawnReady: false });
      p.snapshot(502 + RESPAWN_FADE_S * TICK_HZ);                      // the room's: max(5, 10) s, not strict
      expect(p.net.prompt()).toMatchObject({ respawnReady: true });
    } finally { p.net.close(); }
  });

  // LATER 1843 (atlas LEADS L204; reading, pending review): the room's press waits > 5 s and the body's fade from the
  // alpha it died with (`room.ts` `respawnReady`); a spawn fades in at 4.0/s. The page's ready follows the same rule on
  // the room's ticks as heard. The kill and the spawn carry no tick: the spawn is dated by the last snapshot heard before
  // it, the kill by the first heard after it (LATER 1843's review, finding 1; until that one comes, the last before it
  // and one snapshot interval more): its alpha is never under the room's, its ready never early. The room's snapshots
  // are on even ticks (`room.ts` `stepRoom`), so the sequences below are ones a room can send.
  it('LATER 1843: killed the moment it spawned, the page is ready just past the room\'s 5 s, not at 10 s', () => {
    const p = page();
    try {
      p.snapshot(500);
      p.spawn();
      p.die();                                                         // no snapshot between: inside the 0.25 s fade-in
      expect(p.net.ownDeathAlpha()).toBeLessThan(0.25);
      p.snapshot(502);                                                 // the room's next snapshot, after the kill
      expect(p.net.ownDeathAlpha(), 'none lost: the same alpha').toBeLessThan(0.25);
      p.expireCorpse();
      p.frame(6000);
      p.snapshot(500 + RESPAWN_PROMPT_S * TICK_HZ);
      expect(p.net.prompt(), 'at 5 s: strict').toMatchObject({ respawnReady: false });
      p.snapshot(502 + RESPAWN_PROMPT_S * TICK_HZ);
      expect(p.net.prompt()).toMatchObject({ respawnReady: true });
    } finally { p.net.close(); }
  });

  it('LATER 1843: killed whole (a second after the spawn), the page still waits the room\'s 10 s', () => {
    const p = page();
    try {
      p.snapshot(500);
      p.spawn();
      p.snapshot(500 + TICK_HZ);
      p.die();
      p.snapshot(502 + TICK_HZ);
      expect(p.net.ownDeathAlpha()).toBe(1);
      p.expireCorpse();
      p.frame(12000);
      p.snapshot(500 + TICK_HZ + 9 * TICK_HZ);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      p.snapshot(502 + TICK_HZ + RESPAWN_FADE_S * TICK_HZ);
      expect(p.net.prompt()).toMatchObject({ respawnReady: true });
    } finally { p.net.close(); }
  });

  // LATER 1843's review (finding 1): the body outlives its 0.25 s fade-in while every snapshot between the spawn and the
  // kill is lost (or a sealed frame the page cannot open is dropped). The room's kill is at its tick K, sent before
  // K's snapshot, so the first snapshot heard after it is at K or later however many were lost; dating the kill by the
  // last one heard before it (500) put the page's alpha at 0.13 and its ready just past 5 s, a press the room refuses.
  it("LATER 1843's review (1): snapshots lost across the fade-in -- the kill dated by the first snapshot after it, the room's 10 s", () => {
    const p = page();
    try {
      p.snapshot(500);
      p.spawn();                                                       // the room's spawn at 501, before its snapshot 502
      // 502 to 530 lost: the room's body lives 0.5 s, past its fade-in, while this page hears nothing
      p.die();                                                         // the room's kill at 531, before its snapshot 532
      p.snapshot(532);
      expect(p.net.ownDeathAlpha(), 'the kill may be 0.5 s after the spawn: whole').toBe(1);
      p.expireCorpse();
      p.frame(12000);
      p.snapshot(532 + RESPAWN_PROMPT_S * TICK_HZ + 2);                // past the room's 5 s: a 0.13 alpha's fade has run out
      expect(p.net.prompt(), 'past 5 s: the room still wants its 10 s').toMatchObject({ respawnReady: false });
      p.snapshot(530 + RESPAWN_FADE_S * TICK_HZ);                      // a press now runs at 1131: 599 ticks past a kill at 532
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      p.snapshot(532 + RESPAWN_FADE_S * TICK_HZ);
      expect(p.net.prompt(), 'the room\'s 10 s at the press').toMatchObject({ respawnReady: true });
    } finally { p.net.close(); }
  });

  // The full page's twin of the Lite's kept own kill 11 s old (`xboxLiteKeptEvents.test.ts` (6b)): a kill heard after
  // the room's snapshot 60, then 720 (11 s on). With the room's next snapshot (62) heard the kill was its 61 or 62, and the
  // page is ready at 720; with none heard from 60 to 720 the kill could be the room's 719, so a press sent at 720 would
  // run under 10 s after it and the page waits for the room's 10 s from there (LATER 1843's review, finding 1).
  for (const [label, next, ready] of [['the room\'s next snapshot heard after the kill: ready at 11 s', true, true],
    ['no snapshot heard from 60 to 720: the kill may be the room\'s 719, not ready', false, false]] as const) {
    it(`a kill 11 s old as heard -- ${label}`, () => {
      const p = page();
      try {
        p.snapshot(60);
        p.die();
        if (next) p.snapshot(62);
        p.expireCorpse();
        p.frame(11000);
        p.snapshot(60 + 11 * TICK_HZ);
        expect(p.net.prompt()).toMatchObject({ respawnReady: ready });
        p.snapshot(720 + RESPAWN_FADE_S * TICK_HZ);
        expect(p.net.prompt(), 'the room\'s 10 s from the latest the kill can be').toMatchObject({ respawnReady: true });
      } finally { p.net.close(); }
    });
  }

  // LATER 1843's review (finding 2): a seat back from a hold whose body left alive is spawned, and the room lays the
  // kept kit on the new body with a `resume` sent in the same call (`room.ts` `spawn`, NET-RES.R11 (b)): its `seq` is
  // the spawn's `after` and no snapshot comes between. The room dates that body's fade-in from its spawn (`spawnedAt`),
  // so the page keeps the spawn's dating; clearing it held the page to 10 s while the room took the press past 5 s.
  const resume = (seq: number) => ({
    type: 'resume', id: 1, at: [0, 0, 0], yaw: 0, posture: 'stand', seq, health: [1, 1, 1, 1, 1, 1], armour: [0, 0, 0, 0, 0, 0],
    loadout: [], rounds: [[], []], pouch: {}, weapon: 0, held: null, turret: null,
  }) as unknown as ServerEvent;
  it("LATER 1843's review (2): a returning seat's kit laid on its fresh spawn keeps the spawn's fade-in -- ready past 5 s", () => {
    const p = page();
    try {
      p.snapshot(500);
      p.server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 7 });
      p.server(resume(7));                                             // the room's kit restoration, the same call
      p.die();                                                         // killed inside the fresh spawn's fade-in
      p.snapshot(502);
      expect(p.net.ownDeathAlpha(), 'the fresh spawn\'s fade-in, not a whole body').toBeLessThan(0.25);
      p.expireCorpse();
      p.frame(6000);
      p.snapshot(500 + RESPAWN_PROMPT_S * TICK_HZ);
      expect(p.net.prompt(), 'at 5 s: strict').toMatchObject({ respawnReady: false });
      p.snapshot(502 + RESPAWN_PROMPT_S * TICK_HZ);
      expect(p.net.prompt(), 'past 5 s, as the room').toMatchObject({ respawnReady: true });
    } finally { p.net.close(); }
  });

  // LATER 1843's review, its cure's review (finding 2 on the room's main return path): a rejoin is a new client, and the
  // room handles its hello in one call -- the welcome (its `tick`: the room's tick at the hello), then `start` spawns the
  // seat at that same tick and sends the kit's `resume` (`room.ts` `hello`, `start`, `spawn`); snapshots go out only at
  // the end of a step, so the page hears none before that spawn. Every spawn this socket is told is at the welcome's
  // tick or later, so with no snapshot heard the page dates the spawn by the welcome's tick, never after the room's.
  for (const [label, kit] of [['a returning seat, its kit laid by the resume', true], ['a fresh joiner\'s first spawn', false]] as const) {
    it(`LATER 1843's review (2): ${label}, spawned at its hello with no snapshot heard -- dated by the welcome's tick`, () => {
      const p = page('respawn', {}, 500);                              // the welcome at the room's tick 500
      try {
        p.server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 7 });   // `start`, the same call: the room's 500
        if (kit) p.server(resume(7));                                  // the kit's resume, the same call
        p.die();                                                       // killed before the room's next snapshot
        p.snapshot(502);
        expect(p.net.ownDeathAlpha(), 'killed inside the fade-in of a spawn at the welcome\'s tick').toBeLessThan(0.25);
        p.expireCorpse();
        p.frame(6000);
        p.snapshot(502 + RESPAWN_PROMPT_S * TICK_HZ);                  // B138: no snapshot heard at the kill, dated at 502
        expect(p.net.prompt(), 'at 5 s: strict').toMatchObject({ respawnReady: false });
        p.snapshot(504 + RESPAWN_PROMPT_S * TICK_HZ);
        expect(p.net.prompt(), 'just past 5 s, as the room').toMatchObject({ respawnReady: true });
      } finally { p.net.close(); }
    });
  }

  it("LATER 1843's review (2): a resume that stands an existing body (not the spawn's own) counts the body whole", () => {
    for (const [label, between] of [['a snapshot heard since the spawn', true], ['another command count', false]] as const) {
      const p = page();
      try {
        p.snapshot(500);
        p.server({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 7 });
        if (between) p.snapshot(502);
        p.server(resume(between ? 7 : 9));
        p.die();
        p.snapshot(504);
        expect(p.net.ownDeathAlpha(), label).toBe(1);
      } finally { p.net.close(); }
    }
  });

  it('LATER 1843: the page\'s alpha is never under the room\'s (one snapshot interval counted), and the own corpse fades from it', () => {
    const p = page();
    try {
      p.snapshot(500);
      p.spawn();
      p.snapshot(500 + 6);                                             // six ticks heard: 0.1 s, alpha 0.4 at the room at least
      p.die();
      const every = Math.round(TICK_HZ / SNAPSHOT_HZ);
      expect(p.net.ownDeathAlpha()).toBeCloseTo(SPAWN_FADE_IN_PER_S * (6 + every) / TICK_HZ, 9);
      p.snapshot(500 + 6 + every);                                     // LATER 1843's review (1): none lost, the same alpha
      expect(p.net.ownDeathAlpha()).toBeCloseTo(SPAWN_FADE_IN_PER_S * (6 + every) / TICK_HZ, 9);
    } finally { p.net.close(); }
    expect(corpseShownS('respawn', 'own', false, 0.5), 'half faded in: gone in half the fade').toBe(BODY_FADE_S / 2);
    expect(corpseShownS('respawn', 'own')).toBe(BODY_FADE_S);
    expect(corpseShownS('classic', 'own', false, 0)).toBe(Infinity);
    expect(corpseShownS('respawn', 'other', false, 0)).toBe(Infinity);
  });

  it("B138: the page's two gates are the room's numbers (`room.ts` RESPAWN_PRESS_S, RESPAWN_FADE_S)", () => {
    expect([RESPAWN_PROMPT_S, RESPAWN_FADE_S, SPAWN_FADE_IN_PER_S]).toEqual([ROOM_PRESS_S, ROOM_FADE_S, ROOM_FADE_IN]);
  });

  it('the launch hold round-start retells the same load death age, without restarting its prompt/input wait', () => {
    const p = page();
    try {
      p.server({ type: 'deadAtLoad', id: 1 });
      p.frame(4000);
      p.server({ type: 'roundStart', round: 1, rounds: 1, seconds: 120, wins: { seal: 0, terrorist: 0 }, epoch: 1, startTick: 0 });
      p.server({ type: 'deadAtLoad', id: 1, age: 4 * TICK_HZ });
      p.frame(5001);
      expect(p.net.prompt()).toEqual({ ghost: false, sinceDeath: 5.001, respawnReady: true });
      expect(p.net.pressRespawn()).toBe(true);
    } finally { p.net.close(); }
  });

  it.each(['Default', 'Reverse', 'Config4'] as const)('%s draws the Action Cross from the original special font', (config) => {
    controllerConfigs.select(config);
    expect(respawnPrompt()).toBe(`Press the ${CROSS} button to respawn.`);
  });

  it('Goldeneye draws Circle as Action; keyboard and touch retain their explicit browser controls', () => {
    controllerConfigs.select('Goldeneye');
    expect(respawnPrompt()).toBe(`Press the ${CIRCLE} button to respawn.`);
    expect(respawnPrompt('keyboard')).toBe('Press the [X] button to respawn.');
    expect(respawnPrompt('touch')).toBe('Press the Circle button to respawn.');
    controllerConfigs.select('Default');
    expect(respawnPrompt('touch')).toBe('Press the X button to respawn.');
  });

  it('death writes only its Inventory line and blanks the other five widgets before eligibility', () => {
    const p = page();
    try {
      p.die(); p.frame(0);
      expect(p.net.prompt()).toEqual({ ghost: false, sinceDeath: 0, respawnReady: false });
      expect(p.view()?.help).toEqual([`You have died.  ${R2} Select new weapons.`, ' ', ' ', ' ', ' ', ' ']);
      p.frame(5000);
      expect(p.view()?.help?.[1]).toBe(' ');
      expect(p.prompts()).toEqual([]);
    } finally { p.net.close(); }
  });

  it('the ready help waits for the rendered own-corpse expiry, then stays on the help widget every frame', () => {
    const p = page();
    try {
      p.die(); p.frame(0); p.frame(9999);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      expect(p.view()?.help?.[1]).toBe(' ');
      p.expireCorpse();
      p.frame(10000);
      expect(p.net.prompt()).toEqual({ ghost: false, sinceDeath: 10, respawnReady: true });
      expect(p.view()?.help).toEqual([`You have died.  ${R2} Select new weapons.`, `Press the ${CROSS} button to respawn.`, ' ', ' ', ' ', ' ']);
      p.frame(20000);
      expect(p.view()?.help?.[1]).toBe(`Press the ${CROSS} button to respawn.`);
      expect(p.prompts()).toEqual([]);             // no message-window post, including beyond its old five-second delay
    } finally { p.net.close(); }
  });

  it('a death older than ten seconds stays unready while the renderer still shows the corpse, then follows its expiry', () => {
    const p = page();
    try {
      p.die(); p.frame(0); p.frame(30000);
      expect(p.net.prompt()).toMatchObject({ sinceDeath: 30, respawnReady: false });
      expect(p.view()?.help?.[1]).toBe(' ');
      p.expireCorpse(); p.frame(30016);
      expect(p.net.prompt()).toMatchObject({ respawnReady: true });
      expect(p.view()?.help?.[1]).toBe(`Press the ${CROSS} button to respawn.`);
      p.spawn(); p.frame(30032);
      expect(p.net.prompt()).toBeNull(); expect(p.view()).toBeNull();
      p.die(); p.frame(50000);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
    } finally { p.net.close(); }
  });

  it('corpse expiry cannot skip the original strict greater-than-five-second minimum', () => {
    const p = page();
    try {
      p.die(); p.frame(0); p.expireCorpse(); p.frame(5000);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      p.frame(5001);
      expect(p.net.prompt()).toMatchObject({ respawnReady: true });
    } finally { p.net.close(); }
  });

  it('a non-rendering stand-in with no expiry reader stays unready instead of falling back to another body timer', () => {
    const p = page('respawn', { ownCorpseExpired: undefined });
    try {
      p.die(); p.frame(0); p.expireCorpse(); p.frame(30000);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      expect(p.view()?.help?.[1]).toBe(' ');
    } finally { p.net.close(); }
  });

  it('preset and input-device changes update both help lines after readiness on the next frame', () => {
    const p = page();
    try {
      p.die(); p.frame(0); p.expireCorpse(); p.frame(10000);
      controllerConfigs.select('Goldeneye'); p.frame(10016);
      expect(p.view()?.help?.slice(0, 2)).toEqual([`You have died.  ${R1} Select new weapons.`, `Press the ${CIRCLE} button to respawn.`]);
      p.device('keyboard'); p.frame(10032);
      expect(p.view()?.help?.slice(0, 2)).toEqual(['You have died.  [I] Select new weapons.', 'Press the [X] button to respawn.']);
      p.device('touch'); p.frame(10048);
      expect(p.view()?.help?.slice(0, 2)).toEqual(['You have died.  [INV] Select new weapons.', 'Press the Circle button to respawn.']);
      expect(p.prompts()).toEqual([]);
    } finally { p.net.close(); }
  });

  it('spawn and the next round clear the help; a later death starts a new eligibility schedule', () => {
    const p = page();
    try {
      p.die(); p.frame(0); p.expireCorpse(); p.frame(10000);
      p.spawn(); p.frame(10016);
      expect(p.net.prompt()).toBeNull(); expect(p.view()).toBeNull();
      p.die(); p.frame(10016); p.frame(20015);
      expect(p.net.prompt()).toMatchObject({ respawnReady: false });
      p.expireCorpse();
      p.frame(20016);
      expect(p.net.prompt()).toMatchObject({ respawnReady: true });
      p.server({ type: 'roundStart', round: 2, rounds: 2, seconds: 1200, wins: { seal: 0, terrorist: 1 }, epoch: 2, startTick: 0 });
      p.frame(20032);
      expect(p.net.prompt()).toBeNull(); expect(p.view()?.help).toBeUndefined();
      expect(p.net.gate().alive).toBe(false);      // a round's UI reset never substitutes for the server's spawn
    } finally { p.net.close(); }
  });

  it('closing clears an eligible help state rather than leaving it available to a later mount', () => {
    const p = page();
    p.die(); p.frame(0); p.expireCorpse(); p.frame(10000);
    p.net.close();
    expect(p.net.prompt()).toBeNull();
    expect(p.hud.state().model.spectator).toBeNull();
  });

  it('classic retains its three teammate-cycle lines and never acquires respawn help', () => {
    const p = page('classic');
    try {
      p.die(); p.frame(0); p.frame(20000);
      expect(p.view()?.help).toHaveLength(6);
      expect(p.view()?.help?.[1]).toContain('directional buttons');
      expect(p.net.prompt()).toEqual({ ghost: false, sinceDeath: 20 });
      expect(p.prompts()).toEqual([]);
    } finally { p.net.close(); }
  });

  it('the existing touch INV button follows the real respawn prompt through the shared exchange, before readiness too', () => {
    const p = page();
    const ex = mountExchange({ net: () => p.net, map: () => null, side: () => 'seal', loadouts: new PlayerLoadout(), walking: () => true, device: () => 'touch' });
    const root = document.createElement('div'); root.innerHTML = TOUCH_LAYER_MARKUP; document.body.append(root);
    let covered = false;
    const touch = mountTouch(root, { stance: () => {}, fire: () => {}, cancelAction: () => {}, exchange: ex, covered: () => covered });
    try {
      touch.weaponsFrame(); expect(touch.weaponsShown()).toBe(false);
      p.die(); p.frame(0); touch.weaponsFrame();
      expect(ex.prompt()).toMatchObject({ respawnReady: false, device: 'touch' });
      expect(touch.weaponsShown()).toBe(true);
      covered = true; touch.weaponsFrame(); expect(touch.weaponsShown()).toBe(false);
      covered = false; p.expireCorpse(); p.frame(10000); touch.weaponsFrame(); expect(touch.weaponsShown()).toBe(true);
      p.spawn(); touch.weaponsFrame(); expect(touch.weaponsShown()).toBe(false);
    } finally { touch.dispose(); ex.dispose(); p.net.close(); }
  });
});
