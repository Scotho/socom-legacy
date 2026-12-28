// XBOX-ARMORY (the Xbox lightweight fork, imbennyhim's; product track): "can't switch armory in game" / "no loadout change"
// (players' reports, 2026-11-18 / 11-22). In a match the in-match loadout change is WEAPON EXCHANGE -- R2 while dead --
// never the ARMORY (the owner's INT.R3, 2026-10-02; `../src/armoryGlue`). The fork now mounts the production part
// (`../src/matchExchange` `mountExchange`) over its own client (`../src/xboxPrototype/walkingExchange`), and its menus
// hand WEAPON EXCHANGE the pad as the standard match does (`../src/matchMount`: START, the Chat menu, then the exchange).
import { describe, expect, it, vi } from 'vitest';
import type { RdrNode } from '@s2u/archive';
import { arsenalOf, selectable, type KitTable, type Loadout } from '@s2u/scene';
import { BAKED_LOADOUT } from '../src/loadout';
import type { ClientEvent, ServerEvent } from '../src/net/protocol';
import type { PadButton } from '../src/gamepad';
import { HudState } from '../src/hudState';
import { walkingExchange } from '../src/xboxPrototype/walkingExchange';
import { walkingMenus } from '../src/xboxPrototype/walkingMenus';
import type { MatchExchange } from '../src/matchExchange';

/** A concrete HudState (HudState is abstract), as `./xboxWalkingHud.test.ts`'s: the shared state, no drawing. */
class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return { white: { width: 1, height: 1 } }; }
}

function client(team: 'seal' | 'terrorist' = 'seal') {
  const sent: ClientEvent[] = [];
  return { sent, c: { id: 3, state: 'open', role: 'player', team, send: (event: ClientEvent) => { sent.push(event); } } };
}

describe('the lightweight match: WEAPON EXCHANGE over the fork\'s client', () => {
  it('its gate is the standard one: in the match, a player, dead', () => {
    const { c } = client(); let alive = true;
    const x = walkingExchange({ map: {}, client: () => c as never, alive: () => alive, walking: () => true });
    expect(x.exchange.gate()).toEqual({ inMatch: true, alive: true, cameraOnSelf: true, spectator: false });
    alive = false;
    expect(x.exchange.gate()).toMatchObject({ inMatch: true, alive: false, spectator: false });
    x.dispose();
  });

  it('starts from the room\'s held kit (kitHeld), sends the side\'s whole list without a type, and takes the room\'s answer', () => {
    const { c, sent } = client();
    const x = walkingExchange({ map: {}, client: () => c as never, alive: () => false, walking: () => true });
    const answered = vi.spyOn(x.exchange, 'answer');
    const kit = [...BAKED_LOADOUT];
    x.event({ type: 'kitHeld', team: 'seal', char: 0, picks: [{ slot: 2, id: 121 }], kit } as ServerEvent);
    expect(x.loadouts.picks('seal')).toEqual([{ slot: 2, id: 121 }]);   // the lobby's picks kept (KIT-HELD)
    x.net.requestLoadout([{ slot: 2, id: 121 }, { slot: 3, id: 122 }]);
    // No `char`: the room keeps the type it holds (`Room.loadout`), so a mid-round change is never refused `round`.
    expect(sent).toEqual([{ type: 'loadout', picks: [{ slot: 2, id: 121 }, { slot: 3, id: 122 }] }]);
    x.event({ type: 'loadout', kit, refused: null, char: 0 } as ServerEvent);
    expect(answered).toHaveBeenCalledTimes(1);
    expect(x.loadouts.pending('seal')).toEqual(kit);
    x.dispose();
  });

  it('review F3: a demotion drops the requests in flight (the room drops them), so the next kitHeld is taken', () => {
    const { c } = client();
    const x = walkingExchange({ map: {}, client: () => c as never, alive: () => false, walking: () => true });
    x.net.requestLoadout([{ slot: 2, id: 121 }]);
    x.event({ type: 'demoted', position: 1 } as ServerEvent);
    x.event({ type: 'kitHeld', team: 'seal', char: 0, picks: [{ slot: 3, id: 122 }], kit: [...BAKED_LOADOUT] } as ServerEvent);
    expect(x.loadouts.picks('seal')).toEqual([{ slot: 3, id: 122 }]);
    x.dispose();
  });

  it('sends nothing for a spectator or a closed socket', () => {
    const { c, sent } = client();
    const x = walkingExchange({ map: {}, client: () => c as never, alive: () => false, walking: () => true });
    c.role = 'spectator'; x.net.requestLoadout([]);
    c.role = 'player'; c.state = 'closed'; x.net.requestLoadout([]);
    expect(sent).toEqual([]);
    x.dispose();
  });

  it('the own spawn puts the room\'s kit on the body and closes the menu', () => {
    const { c } = client();
    const x = walkingExchange({ map: {}, client: () => c as never, alive: () => true, walking: () => true });
    const reset = vi.spyOn(x.exchange, 'reset');
    const kit = [...BAKED_LOADOUT]; kit[2] = 122;
    x.event({ type: 'spawn', id: 3, at: [0, 0, 0], yaw: 0, after: 0, kit } as ServerEvent);
    expect([...x.loadouts.loadout()]).toEqual(kit);
    x.event({ type: 'spawn', id: 4, at: [0, 0, 0], yaw: 0, after: 0, kit } as ServerEvent);   // another seat's: not ours
    expect(reset).not.toHaveBeenCalled();
    // Review F2: the menu closes when the body stands (`spawned`, the runtime's own and held spawns alike), never at a
    // held spawn's arrival, as `../src/netPage` resets it only once the held spawn stands.
    x.spawned();
    expect(reset).toHaveBeenCalledTimes(1);
    x.dispose();
  });
});

describe('ROOM-BANS on the lightweight match: its WEAPON EXCHANGE refuses a banned weapon, as the full page\'s', () => {
  // The full page hands the room's bans to the shared loadout at the welcome and each staging push (`../src/netPage`,
  // netPageJoin.test.ts's ROOM-BANS case), and the shared exchange closes their valves (`../src/matchExchange` `context`).
  // The fork mounts the same exchange over its own client and loadout, so the bans must reach that loadout too.
  const rec = (...pairs: [string, RdrNode][]): RdrNode[] => pairs.flatMap(([k, v]) => [k, Array.isArray(v) ? v : [v]]);
  const item = (name: string, id: number): RdrNode[] => rec(['InternalName', name], ['DisplayName', name.toUpperCase()], ['ID', String(id)], ['AMMO_TYPES', []], ['IconTextureName', `${name}_icon.tif`]);
  const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [item('Mark 23', 15), item('M4A1', 54), item('M4A1 SD', 62), item('M67', 121)]] as RdrNode);
  const valves = new Map([['Enable_Mark23', 1], ['Enable_m4Acarbine', 1], ['Enable_M4A1_SD', 1], ['Enable_frag', 9]]);
  const KIT = [62, 15, 121, 255, 255] as unknown as Loadout;
  const M4A1 = 54;

  it('a welcome naming the M4A1 banned: the Lite\'s exchange closes its valve and refuses it; the next staging push with none opens it', () => {
    const { c } = client();
    const x = walkingExchange({ map: { arsenal: { table: { arsenal }, map: { valves } } } as never, client: () => c as never, alive: () => false, walking: () => true });
    x.event({ type: 'welcome', id: 3, role: 'player', team: 'seal', bans: { items: [M4A1], grenades: 9 } } as unknown as ServerEvent);
    x.exchange.refresh();
    const ctx = x.exchange.menu.context()!;
    expect(ctx.valves.get('Enable_m4Acarbine')).toBe(0);
    expect(selectable(ctx.valves, 'seal', KIT, 0, M4A1)).toBe(false);
    expect(selectable(ctx.valves, 'seal', KIT, 0, 62)).toBe(true);           // the rest stays open
    x.event({ type: 'gameLobby', seats: [], countdown: null, launched: false } as ServerEvent);
    x.exchange.refresh();
    expect(selectable(x.exchange.menu.context()!.valves, 'seal', KIT, 0, M4A1)).toBe(true);
    x.dispose();
  });

  // LATER 2834 (3): the room's equipment preset (EQlimit, the welcome's and the push's `eqLimit`), as `../src/netPage` hands it.
  it('a welcome naming SHOTGUNS ONLY: the Lite\'s exchange closes the M4A1\'s valve and refuses it; the next staging push with none opens it', () => {
    const { c } = client();
    const x = walkingExchange({ map: { arsenal: { table: { arsenal }, map: { valves } } } as never, client: () => c as never, alive: () => false, walking: () => true });
    x.event({ type: 'welcome', id: 3, role: 'player', team: 'seal', eqLimit: 2 } as unknown as ServerEvent);
    x.exchange.refresh();
    expect(x.exchange.menu.context()!.valves.get('Enable_m4Acarbine')).toBe(0);
    expect(selectable(x.exchange.menu.context()!.valves, 'seal', KIT, 0, M4A1)).toBe(false);
    expect(x.loadouts.equipmentLimit()).toBe(2);
    x.event({ type: 'gameLobby', seats: [], countdown: null, launched: false } as ServerEvent);   // absent: no preset
    x.exchange.refresh();
    expect(selectable(x.exchange.menu.context()!.valves, 'seal', KIT, 0, M4A1)).toBe(true);
    x.event({ type: 'gameLobby', seats: [], countdown: null, launched: false, eqLimit: 1 } as unknown as ServerEvent);
    x.exchange.refresh();
    expect(selectable(x.exchange.menu.context()!.valves, 'seal', KIT, 0, M4A1)).toBe(false);
    x.dispose();
  });

  it('the preset before the bans, and both before the seat, as the full page\'s welcome', () => {
    const { c } = client();
    const x = walkingExchange({ map: {}, client: () => c as never, alive: () => false, walking: () => true });
    const calls: string[] = [];
    for (const name of ['setEquipmentLimit', 'setRoomBans', 'seated'] as const) vi.spyOn(x.loadouts, name).mockImplementation((...a: unknown[]) => { calls.push(`${name} ${JSON.stringify(a[0] ?? null)}`); });
    x.event({ type: 'welcome', id: 3, role: 'player', team: 'seal', eqLimit: 4, bans: { items: [M4A1], grenades: 9 } } as unknown as ServerEvent);
    expect(calls).toEqual(['setEquipmentLimit 4', `setRoomBans {"items":[${M4A1}],"grenades":9}`, 'seated "seal"']);
    calls.length = 0;
    x.event({ type: 'gameLobby', seats: [], countdown: null, launched: false, eqLimit: 3 } as unknown as ServerEvent);
    expect(calls).toEqual(['setEquipmentLimit 3', 'setRoomBans null']);
    x.dispose();
  });
});

describe('the lightweight match\'s menus: WEAPON EXCHANGE holds the pad as the standard match\'s', () => {
  const mount = (exchange: Pick<MatchExchange, 'edges' | 'pad' | 'isOpen' | 'overlay' | 'input'>) => {
    const hud = new TestHud();
    const menus = walkingMenus({ hud: hud as never, table: null as KitTable | null, loadout: () => BAKED_LOADOUT,
      walking: () => true, alive: () => false, inMatch: () => true, spectator: () => false,
      firearm: { kitChangeGate: () => true, select: () => true, hand: () => 0, records: () => [] as never, magazineOf: () => ({ rounds: 0, capacity: 0, spare: 0 }) },
      items: { takeable: () => null, hasDetonator: () => false, heldSlot: () => null, held: () => null, phase: () => 'idle', magazineOf: () => null, left: () => 0,
        selectEquipment: () => false, selectDetonator: () => false, putAway: () => {}, launcherRounds: () => 0, wadingDepth: () => 0, launcherSlot: () => null },
      caption: () => null, title: () => null, sound: () => {}, exchange: exchange as MatchExchange });
    return { hud, menus };
  };
  const idle = { moveX: 0.5, moveY: 0, lookX: 0, lookY: 0, fire: false, inventory: true } as never;

  it('R2 while dead: the exchange takes the press and holds the pad; the game\'s lanes take nothing; START stays shut', () => {
    let open = false;
    const seen: ReadonlySet<PadButton>[] = [];
    const exchange = {
      edges: (down: ReadonlySet<PadButton>) => down, isOpen: () => open,
      pad: (edges: ReadonlySet<PadButton>) => { seen.push(edges); if (edges.has('R2' as PadButton)) open = true; return open; },
      overlay: () => ({ quads: [{ element: 'weaponSelect' } as never], tris: [] }),
      input: { frame: (input: never, menu: boolean) => (menu ? { ...(input as object), moveX: 0, inventory: false } : input) as never },
    };
    const { hud, menus } = mount(exchange as never);
    const out = menus.pad(new Set(['R2' as PadButton]), idle, idle, 1 / 30, 1 / 30);
    expect(seen.at(-1)!.has('R2' as PadButton)).toBe(true);
    expect(out.owns).toBe(true);
    expect(out.input).toMatchObject({ moveX: 0, inventory: false });
    expect(menus.report().exchange).toBe(true);
    // Its quads are drawn with the others (`../src/matchMount`'s overlay order).
    const drawn = (hud as unknown as { overlay: ((f: unknown, s: unknown) => { quads: { element?: string }[] } | null) | null }).overlay;
    expect(drawn?.({ width: 640, height: 448 }, {})?.quads.some(q => q.element === 'weaponSelect')).toBe(true);
    // START refused while it is open (`../src/matchMount`'s `allowed`).
    menus.pad(new Set(['Start' as PadButton]), idle, idle, 1 / 30, 1 / 30);
    expect(menus.startMenu.isOpen()).toBe(false);
    menus.dispose();
  });

  it("review F1: the Chat menu's walk under it (OT.R130, `stickWalk`) keeps the sticks past the exchange's mask, as `../src/matchMount`", () => {
    const exchange = {
      edges: (down: ReadonlySet<PadButton>) => down, isOpen: () => false, pad: () => false, overlay: () => null,
      input: { frame: (input: never, menu: boolean) => (menu ? { ...(input as object), moveX: 0, moveY: 0, lookX: 0, lookY: 0 } : input) as never },
    };
    const { menus } = mount(exchange as never);
    const moving = { moveX: 0.5, moveY: -1, lookX: 0.25, lookY: 0, fire: false, inventory: false } as never;
    const out = menus.pad(new Set(), moving, moving, 1 / 30, 1 / 30, (_held, input) => ({ owns: true, walk: true, input }));
    expect(out.owns).toBe(true);
    expect(out.input).toMatchObject({ moveX: 0.5, moveY: -1, lookX: 0.25 });
    const still = menus.pad(new Set(), moving, moving, 1 / 30, 1 / 30, (_held, input) => ({ owns: true, input }));   // no walk: masked
    expect(still.input).toMatchObject({ moveX: 0, moveY: 0, lookX: 0 });
    menus.dispose();
  });
});

