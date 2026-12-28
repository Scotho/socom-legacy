// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { ActionPage } from '../src/actionPage';
import { noInput, type PadButton } from '../src/gamepad';
import { EYE_HEIGHT } from '../src/mover';
import type { ClientEvent } from '../src/net/protocol';
import { simMapFromBytes } from '../src/simMap';
import type { SoundData } from '../src/soundData';
import { NODEACTION_ROOT, TauntMenu } from '../src/tauntMenu';
import type { Traversal } from '../src/traversal';
import { Walker, type GroundData, type TraversalHooks, type WalkMode } from '../src/walk';
import { WorldState } from '../src/worldState';
import { walkingObjectives, type WalkingObjectivesDeps } from '../src/xboxPrototype/walkingObjectives';
import { walkingTalk } from '../src/xboxPrototype/walkingTalk';

/**
 * LITE-BREACH part 2 (LATER 3007 (b); simulation track; reading, pending review): the radio's air-strike menu on the Lite.
 * The full page mounts its taunts with the action part's `nodeAction` and `takeNodeActionAsk` (`../src/matchMount`'s
 * `mountTaunts` call, lane SJ R3: the radio menu), and its action page knows the seat's team for the action gate
 * (`../src/matchActions` `team`, lane SJ R2/R9, `ACTION_TEAM_GATE_READING`). The original: a tcm press runs nothing and
 * asks for the menu (`FUN_00592d50` D:L452013-452014), the command menu opens on its NODEACTION root and enters it
 * (`FUN_002359a0` D:L84223-84265), the rows are the map's tcm records (`FUN_00236260` D:L84483-84512) enabled by
 * `FUN_0022ef10` (D:L81181-81211), and a pick runs THAT row's record (`FUN_0022f000` D:L81226-81238); research 174
 * section 10.1.
 *
 * The map is the fixture stand-in `actionPage.test.ts` uses: Crossroads' two levers given Sujo's radio fields
 * (`radio_call_1/2`: team 0, tcm, `action_helo.tif`, AIRSTRIKE ON WHISKEY / FOXTROT; section 4) and the map's root name
 * CALL AIRSTRIKE (`mission.rdr` Tcm NODEACTION_ROOTNAME).
 */

const MP72 = fixture('RUN/MP72.ZDB');
type V3 = [number, number, number];
/** The SEAL switch's south face (research 213 s4), the WHISKEY radio here. */
const FACE: V3 = [1089.5, 100.27, 1831.6];
const FEET: V3 = [1089.5, 90.3, 1851.6];
const aim = () => {
  const eye: V3 = [FEET[0], FEET[1] + EYE_HEIGHT, FEET[2]];
  const d = FACE.map((v, k) => v - eye[k]!), l = Math.hypot(...d);
  return { eye, far: eye.map((v, k) => v + (d[k]! / l) * 200) as V3 };
};

function radios() {
  const map = simMapFromBytes(MP72!, 'RUN/MP72.ZDB');
  const whiskey = map.meta!.actions.findIndex((x) => x.node === 'seal_callstrike_1');
  const foxtrot = map.meta!.actions.findIndex((x) => x.node === 'terrorist_callstrike_1');
  const fields = (descriptor: string) => ({ team: 0, teams: [0], tcm: true, bitmap: 'action_helo.tif', descriptor });
  const actions = map.meta!.actions.map((x, i) => (i === whiskey ? { ...x, ...fields('AIRSTRIKE ON WHISKEY') } : i === foxtrot ? { ...x, ...fields('AIRSTRIKE ON FOXTROT') } : x));
  const world = new WorldState({ ...map.meta!, actions, tcmName: 'CALL AIRSTRIKE' }, map.ground, map.grid, {});
  world.applyInitial();
  return { map, world, whiskey, foxtrot };
}

const DATA = { taunts: { defaults: ['a', 'b', 'c', 'd', 'e'], captions: {}, vocals: { seal: [], terrorist: [] } } } as unknown as SoundData;

/** The Lite's action lane and its Chat menu over one client, as `../src/xboxPrototype/walkingRuntime` mounts them. */
function lite(team: 'seal' | 'terrorist') {
  const { map, world, whiskey, foxtrot } = radios();
  const sent: ClientEvent[] = [];
  const client = { id: 7, team, role: 'player', state: 'open', serverTick: () => 1000, lastSeq: () => 7,
    send: (ev: ClientEvent) => { sent.push(ev); }, on: () => () => {}, onVoice: () => () => {}, clans: { of: () => null } };
  const walker = new Walker(map.grid);
  let moves: Traversal | null = null, filter: (() => boolean) | null = null;
  const walk = {
    useTraversal(factory: ((w: Walker, ground: GroundData) => TraversalHooks) | null) { moves = factory?.(walker, map.ground) as Traversal | undefined ?? null; walker.driver = moves; },
    traversal: () => moves, mode: () => 'walk', isLocked: () => false, isDead: () => false,
    actionGateShut: () => false, lean: vi.fn(), feet: () => FEET, drawnFeet: () => FEET, lookAim: aim,
    posture: () => 'stand', hold: vi.fn(() => true), pickupClaimed: vi.fn(), cancelAction: () => moves?.holdAction?.(false),
    setActionFilter: (next: typeof filter) => { filter = next; }, action: () => { if (filter?.()) return true; moves?.action(); return true; },
    setNetTap() {},
  } as unknown as WalkMode;
  const hud = { setExtraMarks: vi.fn(), setDefuseTimer: vi.fn(), setHoldBar: vi.fn(), setBombCarrier: vi.fn(),
    postMessage: vi.fn(), setAction: vi.fn(), setClimbPrompt: vi.fn(), setNearbyAction: vi.fn(),
    setVoice: vi.fn(), setTalkMarks: vi.fn(), setCommandMenu: vi.fn() };
  const objectives = walkingObjectives({ walk, client: () => client as never, enabled: () => true, respawnInputActive: () => false,
    world: { world: () => world, doors: { target: () => null, action: () => false }, gates: { press: () => false, present: () => {} },
      supportsSwitch: () => true, setActionPressure: () => {} },
    hands: { start: vi.fn() }, pistol: () => false, sound: () => null, hud,
    setGearVisible: () => {}, teamOf: () => team, bodyAt: () => FEET, clips: null,
  } as unknown as WalkingObjectivesDeps);
  objectives.follow();
  const talk = walkingTalk({ hud: hud as never, client: () => client as never, audio: () => null, rows: () => [], spectators: () => 0,
    alive: () => true, screenUp: () => false, side: () => team, character: () => 0, custom: () => [], messages: () => [],
    otherMenu: () => false, release: () => {}, runAndTalk: () => false, aborting: () => false, feetOf: () => null, ownFeet: () => FEET,
    without: { voice: true, hud: true },
    nodeAction: () => objectives.nodeAction(), takeNodeActionAsk: () => objectives.takeNodeActionAsk() } as never);
  talk.setData(DATA);
  const menus = vi.spyOn(TauntMenu.prototype, 'frame');
  const pad = (held: PadButton[] = []) => { now += 1000 / 60; talk.pad(new Set(held), noInput(), true); };
  const idle = (seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) pad(); };
  const tap = (button: PadButton) => { pad([button]); pad(); };
  const menu = () => menus.mock.contexts.at(-1) as TauntMenu;
  const press = () => { objectives.frame(); objectives.input({ ...noInput(), action: true }, 1 / 60); objectives.input(noInput(), 1 / 60); };
  idle(0.5);
  return { world, whiskey, foxtrot, objectives, talk, sent, pad, idle, tap, menu, press,
    dispose: () => { talk.dispose(); objectives.dispose(); } };
}

/** The full page's action page on its own copy of the world (`../src/matchActions`' deps: world, feet, the look's aim, net, team). */
function fullPage(team: 'seal' | 'terrorist') {
  const { world } = radios();
  const sent: ClientEvent[] = [];
  const page = new ActionPage({ world: () => world, feet: () => FEET, aim, net: () => ({ role: 'player', send: (ev) => sent.push(ev), lastSeq: () => 7 }), team: () => team });
  return { page, sent };
}

let now = 0;
afterEach(() => { vi.restoreAllMocks(); });

describe.skipIf(!MP72)(`LITE-BREACH part 2: the radio's air-strike menu on the Lite (LATER 3007 (b))${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('a SEAL\'s press at the radio opens the Chat menu on the NODEACTION root, entered on its rows; a pick sends the full page\'s request', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const l = lite('seal'), f = fullPage('seal');
    l.press();
    expect(l.sent).toEqual([]);                                      // FUN_00592d50 D:L452013-452014: the press runs nothing, sends nothing
    l.pad();
    expect(l.talk.isOpen()).toBe(true);
    const s = l.menu().state();
    expect([s.root, s.depth, s.row, s.nodeActionLabel]).toEqual([NODEACTION_ROOT, 1, 0, 'CALL AIRSTRIKE']);
    expect(s.columns.map((c) => c.rows.map((r) => r.label))).toEqual([['AIRSTRIKE ON WHISKEY', 'AIRSTRIKE ON FOXTROT']]);
    l.tap('Cross');                                                  // the first row: WHISKEY
    expect(l.talk.isOpen()).toBe(false);
    expect(f.page.action()).toBe(true);
    expect(f.page.takeNodeActionAsk()).toBe(true);
    f.page.nodeAction()!.rows[0]!.pick();
    expect(f.sent).toHaveLength(1);
    expect(l.sent).toEqual(f.sent);
    expect(l.sent[0]).toMatchObject({ type: 'action', seq: 7, action: l.whiskey, surface: { path: 'worldmodel/seal_callstrike_1' } });
    l.dispose();
  });

  it('a Terrorist at the SEAL radio (team 0): the press is taken and asks nothing, and the menu holds no NODEACTION root, as on the full page', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const l = lite('terrorist'), f = fullPage('terrorist');
    l.press();
    l.idle(0.1);
    expect(l.talk.isOpen()).toBe(false);                             // no ask: ACTION_TEAM_GATE_READING (FUN_00592d50 D:L452008-452012)
    expect([f.page.action(), f.page.takeNodeActionAsk()]).toEqual([true, false]);
    l.tap('Circle');
    expect(l.talk.isOpen()).toBe(true);
    expect(l.menu().state().roots).not.toContain(NODEACTION_ROOT);   // every row disabled (FUN_0022ef10 D:L81201), the root not drawn
    expect(f.page.nodeAction()!.rows.map((r) => r.enabled)).toEqual([false, false]);
    expect(l.objectives.nodeAction()!.rows.map((r) => r.enabled)).toEqual([false, false]);
    expect(l.sent).toEqual([]);
    l.dispose();
  });

  it('a SEAL\'s Circle tap at the radio opens on the NODEACTION root first, labelled with the map\'s root name', () => {
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const l = lite('seal');
    l.objectives.frame();
    l.tap('Circle');
    const s = l.menu().state();
    expect([s.roots[0], s.root, s.nodeActionLabel]).toEqual([NODEACTION_ROOT, NODEACTION_ROOT, 'CALL AIRSTRIKE']);
    l.dispose();
  });
});
