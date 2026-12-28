// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { arsenalOf, buildGrid, ITEM, type CollisionOwner, type GridParams, type KitTable, type Loadout, type WorldPoly } from '@s2u/scene';
import { KitRounds } from '../src/firearms';
import { mountActions, type MatchActionsDeps } from '../src/matchActions';
import { Walker, type WalkInput } from '../src/mover';
import { RocketLauncher } from '../src/rocket';
import {
  actionInputs, CHARGE_OFFER_LAUNCHER_READING, pageSources, type ActionSources, type SourcePages,
} from '../src/actionWiring';

/**
 * R0004-GATES (the owner's second batch, R2488; the r0004 ledger's section 6 item 18; lead L60; research 389 s10; reading,
 * pending review): r0004's PerformProximityActions `FUN_00599050` offers the charge placement (action 0x12) only when the
 * hand word `+0xf79` is not 4, a rocket launcher in the hand (D4:L493267), beside r0001's terms (`FUN_005937c0`
 * D:L452383-452409, whose gate at D:L452393 has no such test). Unit tier: synthetic sources, no game data.
 */

/** Sources with only C4's target offered; `launcherUp` as given (absent: the source not lent). */
const sources = (launcherUp?: boolean): ActionSources => ({
  canAct: () => true, mounted: () => false, locked: () => false, door: () => false, switch: () => false,
  bombPrompt: () => null, c4: () => true, turret: () => false, traversal: () => false,
  ...(launcherUp === undefined ? {} : { launcherUp: () => launcherUp }),
});

describe('R0004-GATES: the charge offer refused with a launcher in the hand (PerformProximityActions r0004:0x00599050)', () => {
  it('pins the readings', () => {
    expect(CHARGE_OFFER_LAUNCHER_READING).toBe('refused with the launcher in the hand');
  });

  it('a C4 target under the reticle with the launcher up: no charge offer (D4:L493267)', () => {
    expect(actionInputs(sources(true)).c4).toBe(false);
  });

  it('the same with the launcher down: offered, as r0001 offered it (D:L452383-452409)', () => {
    expect(actionInputs(sources(false)).c4).toBe(true);
  });

  it('a page that lends no launcher source keeps the offer (the Xbox prototype, a test page)', () => {
    expect(actionInputs(sources()).c4).toBe(true);
  });

  it('pageSources carries the launcher\'s set into the sources (`SourcePages.launcherUp`)', () => {
    const page = (up: boolean): SourcePages => ({
      walk: { mode: () => 'walk', isDead: () => false, isLocked: () => false }, doors: { target: () => null }, actions: { target: () => null },
      bomb: null, grenade: { c4Target: () => 7 }, turrets: { mounted: () => null, prompt: () => null },
      traversal: { hudClimb: () => null, traversal: () => null }, launcherUp: () => up,
    });
    expect(actionInputs(pageSources(page(true))).c4).toBe(false);
    expect(actionInputs(pageSources(page(false))).c4).toBe(true);
  });
});

/**
 * Codex's review C62, the charge offer's F1 (fix before landing): the offer must read the HAND, as the original does
 * (`FUN_00599050` D4:L493267; the word set on the raise, `FUN_005ac8f0` D4:L503162, rewritten on the lower,
 * `FUN_005ac730` D4:L503129) -- the page's `RocketLauncher.up()`, raised at `selectSlot` and down at `lower`'s start and
 * a spawn's `setKit` -- not the launcher's animation set, which outlasts it through a still lower (`./walk`). Driven
 * through the mounted actions with a real launcher, and the two mounts' binding lines pinned.
 *
 * C89-3 (the third reader of R0004-GATES at 63b5b767d7): the offer is past the common gate too (CanFire,
 * D4:L493257-493266; `./actionWiring` `gateShut`), and the page's still lower plays the raise's clip reversed on the body
 * (`./walk` `launcherLowered` -> `Walker.launcherClip`), which the gate takes as a swap (`Walker.gateTop`). So the hand
 * clearing and the offer coming back are two events: the hand down at the lower's start, the offer at the clip's end.
 * The fixture's gate is the walker term of `WalkMode.actionGateShut` on a real walker, and the kit holds the C4 whose
 * target it lends.
 */
describe('C62: the charge offer reads the launcher in the hand, through the mounted actions', () => {
  const row = (name: string, id: number, capacity = 1, mags = 1): unknown[] =>
    ['InternalName', [name], 'ID', [String(id)], 'Ammo_Capacity', [String(capacity)], 'NumMags', [String(mags)], 'AMMO_TYPES', [[]]];
  const table = {
    arsenal: arsenalOf(['ZAMMO', [], 'ZWEAPON', [row('LAW', ITEM.LAW), row('LAW HEAT', ITEM.LAW_HEAT, 1, 1)] as never]),
    records: new Map(), rounds: new Map(), throwables: new Map(),
  } as unknown as KitTable;
  const loadout = [54, 15, ITEM.LAW, ITEM.LAW_HEAT, ITEM.C4] as unknown as Loadout;   // C4 in the kit: its target is lent
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 2000, cellsX: 4, cellsZ: 4, originX: -4000, originZ: -4000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-4000, 0, 4000, 4000, 0, 4000, 4000, 0, -4000, -4000, 0, -4000]),
  };
  const owners: CollisionOwner[] = [{ modelName: floor.modelName, path: floor.path, first: 0, count: 1 }];
  const GRID = buildGrid(params, [], [], [floor], owners);
  const STILL: WalkInput = { forward: 0, right: 0, boost: false };

  function mounted(setOn: () => boolean) {
    const rocket = new RocketLauncher({ snapshot: () => null, grid: () => null, aim: () => null, wadingDepth: () => 0 });
    rocket.setKit(table, loadout, new KitRounds(table, loadout));
    const walker = new Walker(GRID);
    walker.place(0, 20, 0);
    for (let i = 0; i < 30; i++) walker.tick(STILL);
    const d = {
      walk: {
        mode: () => 'walk', isDead: () => false, isLocked: () => false, feet: () => null, fireAim: () => null, lookAim: () => null,
        setCamera: () => true, setLocked: () => {}, setActionFilter: () => {}, setNetTap: () => {},
        syncVictoryMotion: () => {}, stopVictoryMotionAfter: () => {}, victoryMotionActive: () => false, launcherSetOn: setOn,
        actionGateShut: () => walker.gateTop(false) !== null,       // `WalkMode.actionGateShut`'s walker term (no reload lock, no stick lower)
      },
      fly: { pose: () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }) },
      doors: { target: () => null, action: () => false },
      traversal: { cancelAction: () => {}, padLanes: () => {}, hudClimb: () => null, traversal: () => null, holdAllowed: () => true },
      grenade: { c4Target: () => 7, plantC4: () => false, cancelMenuHold: () => {} },
      play: { startVictory: () => true, stopVictory: () => {}, resetVictory: () => {}, victoryActive: () => false, victoryState: () => null },
      firearm: { held: () => {}, fire: { subscribe: () => () => {} } },
      net: () => null, map: () => null, view: () => null, world: () => null,
      remote: { teamOf: () => null, feet: () => null }, bombView: {}, win: new EventTarget(),
      launcherUp: () => rocket.up(),                                // the production binding's shape (both mounts)
    } as unknown as MatchActionsDeps;
    return { acts: mountActions(d), rocket, walker };
  }

  /** Ticks until the walker's gate opens (the clip on the body ends); the count, or -1 if it never does. */
  const untilOpen = (w: Walker): number => {
    for (let n = 1; n <= 600; n++) { w.tick(STILL); if (w.gateTop(false) === null) return n; }
    return -1;
  };

  it('the LAW raised: no charge offer; lowered: the hand clears at the lower\'s start, the offer comes back at its clip\'s end; a spawn\'s kit: offered', () => {
    let setOn = false;
    const { acts, rocket, walker } = mounted(() => setOn);
    expect(acts.pick(), 'nothing up: the charge offered').toBe('c4');
    expect(rocket.selectSlot(1)).toBe(true);                      // the raise: the hand word 4 (D4:L503162)
    expect(walker.launcherClip('rifleToLauncher', false)).toBe(true);   // its clip on the body (`./walk` `launcherRaised`)
    setOn = true;
    expect(acts.pick(), 'raising: no charge offer').not.toBe('c4');
    expect(untilOpen(walker), 'the raise\'s clip ends').toBeGreaterThan(1);
    expect(acts.pick(), 'the launcher in the hand, the gate open: no charge offer (D4:L493267)').not.toBe('c4');

    rocket.lower();                                               // the lower's start: the word rewritten (D4:L503129)
    expect(walker.launcherClip('rifleToLauncher', true)).toBe(true);    // the still lower (`./walk` `launcherLowered`)
    expect(rocket.up(), 'event 1: the hand clears at the lower\'s start').toBe(false);
    expect(walker.gateTop(false), 'the still lower on the body: the common gate shut (a swap)').toBe('swap');
    expect(acts.pick(), 'the hand down, the still lower playing: not yet offered (the common gate, D4:L493257-493266)').not.toBe('c4');
    expect(untilOpen(walker), 'the still lower\'s clip ends').toBeGreaterThan(1);
    setOn = false;
    expect(acts.pick(), 'event 2: the clip off the body, the charge offered').toBe('c4');

    expect(rocket.selectSlot(1)).toBe(true);
    expect(acts.pick()).not.toBe('c4');
    rocket.setKit(table, loadout, new KitRounds(table, loadout)); // a spawn's kit: the launcher let go
    expect(acts.pick(), 'after a spawn the charge offered').toBe('c4');
  });

  it('both mounts bind the launcher in the hand into the actions (main.ts and matchMount.ts, one line each)', () => {
    const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf8');
    expect(src('main.ts')).toMatch(/const acts = mountActions\(\{[\s\S]*?launcherUp: \(\) => rocket\.up\(\)/);
    expect(src('matchMount.ts')).toMatch(/const acts = mountActions\(\{[\s\S]*?launcherUp: \(\) => throws\.rocket\.up\(\)/);
  });
});
