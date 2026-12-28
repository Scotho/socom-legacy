import type { CompassMark } from '../hudLayout';
import { HostagePage } from '../hostagePage';
import { extractionPoints, hostageMarks } from '../hostageMarks';
import type { NetClient } from '../net/client';
import { orderCellOf, pickSurfaces, type PickBody } from '../net/hostageOrder';
import type { HostageStateWire, HostageWire, ServerEvent } from '../net/protocol';
import { escorteeWord, seatWord } from '../reticle';
import type { WalkMode } from '../walk';
import type { WalkingMap } from './runtimeAssets';

type V3 = [number, number, number];

export interface WalkingHostagesDeps {
  map: Pick<WalkingMap, 'ai' | 'defaultMaterial'>;
  walk: Pick<WalkMode, 'feet' | 'fireAim' | 'grid' | 'mode' | 'isDead'>;
  client(): NetClient | null;
  /** The drawn bodies' aim volumes (`./targets`): a hostage's among the others'. */
  targets: { bodies(eye: V3, dir: V3, reach: number): readonly PickBody[]; feet(id: number): readonly number[] | null };
}

/**
 * XBOX-HOSTAGES, the orders: `../matchMount`'s ACT-5 lines over this fork's seat -- the room's hostages as told
 * (`../netPage`'s `hostageMap`: the welcome's list, each `hostageState`), the shared `HostagePage` (the offer is the
 * room's own test on the page's ray, FOLLOW! / HOLD POSITION), the send (`../netPage` `hostageOrder`) and the compass
 * marks (`../netPage` `hostageMarks`). No rule of the order is implemented here.
 */
export function walkingHostages(d: WalkingHostagesDeps) {
  const states = new Map<number, HostageWire | HostageStateWire>(), rescued = new Set<number>();
  const zones = extractionPoints(d.map.ai);
  const page = new HostagePage({
    self: () => {
      const client = d.client(), feet = d.walk.feet();
      return client && feet ? { id: client.id, alive: d.walk.mode() === 'walk' && !d.walk.isDead(), spectator: client.role !== 'player', side: client.team ?? 'seal', feet } : null;
    },
    hostages: () => states.values(),
    feet: id => d.targets.feet(id),
    aim: () => d.walk.fireAim(),
    bodies: (eye, dir, reach) => d.targets.bodies(eye, dir, reach),
    surfaces: (eye, far) => { const grid = d.walk.grid(); return grid ? pickSurfaces(grid, eye, far, d.map.defaultMaterial ?? '') : []; },
    cellOf: feet => orderCellOf(d.map.ai, feet),
    order: (hostage, cmd) => {
      const client = d.client(), aim = d.walk.fireAim();
      if (!client || client.state !== 'open' || client.role !== 'player' || !aim) return false;
      const x = aim.far[0] - aim.eye[0], y = aim.far[1] - aim.eye[1], z = aim.far[2] - aim.eye[2], length = Math.hypot(x, y, z);
      if (!(length > 0)) return false;
      client.send({ type: 'hostageOrder', seq: client.lastSeq(), hostage, cmd,
        eye: [aim.eye[0], aim.eye[1], aim.eye[2]], dir: [x / length, y / length, z / length], viewTick: client.viewTick() });
      return true;
    },
  });
  return {
    /** The action lane's `escortee` input and fire (`../actionWiring`). */
    page,
    event(event: ServerEvent) {
      if (event.type === 'welcome') {
        states.clear(); rescued.clear(); page.reset();
        for (const hostage of event.hostages ?? []) states.set(hostage.id, { ...hostage });
      } else if (event.type === 'hostageState') {
        const state: HostageStateWire = { id: event.id, alive: event.alive, ai: event.ai, leader: event.leader, rescuer: event.rescuer, opacity: event.opacity, unit: event.unit };
        states.set(event.id, { ...states.get(event.id), ...state });
        if (event.ai === 0x11 && event.alive) rescued.add(event.id);   // `../netPage` `hostageSaid.rescued`: its mark stays off for the round
        page.state(event);
      } else if (event.type === 'roundStart') { rescued.clear(); page.reset(); }
    },
    /** A new frame: the offer is asked afresh (`HostagePage.frame`). */
    frame() { page.frame(); },
    /**
     * EXTRACTION's compass marks: each living hostage not rescued, then each zone's centre; none before a welcome's hostages.
     * LATER 2681 (LITE-ESCORT-VIP-MARKS): the hostages only for a seat whose team word shares a bit with the escortee's, as
     * `../netPage` `hostageMarks` tests it (ESCORT-VIP-MARKS, `../hostageMarks` `HOSTAGE_MARK_READING`:
     * `CZSealBody::CreateCompassAnchor` 0x5434B0) -- ESCORT's VIPs the SEALs' alone, EXTRACTION's hostages both sides'; a
     * page with no seat has no word to test and keeps them. The zones take no team test there, nor here.
     */
    marks(): CompassMark[] {
      if (!states.size) return [];
      const client = d.client(), team = client?.role === 'player' ? client.team : null;
      const marked = !client || team === null || (seatWord(team) & escorteeWord(client.gameType())) !== 0;
      return hostageMarks(!marked ? [] : [...states.values()].flatMap(hostage => {
        const at = d.targets.feet(hostage.id) ?? ('at' in hostage ? hostage.at : null);
        return at ? [{ at, alive: hostage.alive, rescued: hostage.ai === 0x11 || rescued.has(hostage.id) }] : [];
      }), zones);
    },
    report() { return { hostages: [...states.values()].map(({ id, alive, ai, leader, unit, opacity }) => ({ id, alive, ai, leader, unit, opacity })), offer: page.offer(), why: page.why() }; },
    dispose() { states.clear(); rescued.clear(); page.reset(); },
  };
}
