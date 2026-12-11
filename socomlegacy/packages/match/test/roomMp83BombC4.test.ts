// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { segmentHits } from '@s2u/scene';
import { loadKitSource, simKitsFromBytes, type KitSource } from '../../viewer/src/loadout';
import { simMapFromBytes } from '../../viewer/src/simMap';
import { BOMB_STATE, plantSite } from '../../viewer/src/net/objective';
import { plantPickFrom } from '../../viewer/src/equipment';
import { localCamera, toWorld } from '../../viewer/src/cameraRig';
import { rootY } from '../../viewer/src/mover';
import { Button } from '../../viewer/src/net/protocol';
import { EYE_HEIGHT, PROTOCOL_VERSION, TICK_HZ, encodeCommands, type Command, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * LATER 2024 (2): C4 beside the carried bomb on Requiem (MP83, DEMOLITION: `missionlist.rdr` TYPE 2, archive
 * `src/mapNames.ts` row 83), in a room built as the server builds one (`MatchServer`, `src/server.ts`: `simMapFromBytes`
 * with the disc's kit source, `simKitsFromBytes` for the map's arsenal) on the disc's `RUN/MP83.ZDB`. MP83 is the first
 * Demolition map with C4 enabled (research 173:105).
 *
 * What each expectation rests on -- the values read off the disc through the repository's readers, but for three typed
 * in and said here: `gameType: 2` set by hand on the map (the server's `gameTypeOf` gives DEMOLITION, 2, for MP83:
 * `missionlist.rdr` TYPE 2); the C4's 6 s fuse in case (a)'s step counts (not read here from the charge's Timer1); and the
 * valve name `set_access1` (research 173:290, not read here). The rest:
 * - `Enable_c4`: `READERM.ZAR/mission.rdr` `Valves` through `readMapArsenal` / `missionValves` (scene `src/arsenal.ts`),
 *   9 (both sides) on MP83 and 0 on MP1, MP7, MP9, MP12 and MP72 (research 173:105); every MP83 kit carries C4 (151).
 * - The destructibles: `Anim_Health` through the map's scene (research 173 s4, :184): the two `destroy_*_base` HP 2,
 *   shield 21 (173:178), `access1` / `access2` HP 1, shield 17 (173:285-286).
 * - C4's damage: `ZWEAPON.ZAR`'s `C4` record's `Explosion_Damage` (18) and radius (50), through the room's kit table.
 * - The C4 eligibility: `SceneHealth.accepts` (viewer `src/sceneHealth.ts`; `FUN_002739b0`, health above 0 and the shield
 *   at most the amount supplied -- that the amount is C4's `Explosion_Damage` on the plant path is UNTRACED, the
 *   standing `C4_ACCEPT_DAMAGE_READING`; research 173:184; r0004 twin `FUN_002748c0` D4:L127531-127543) -- the bases "reject C4's raw damage 18"
 *   (173:178); and a blast's shield gate (`SceneHealth.blastAt`: no damage while the rating is under the shield,
 *   `FUN_003c7490` D:L318622).
 * - The bomb: `BombAuthority` (`src/bomb.ts`): StartBomb on `Cats` (viewer `simMap.test.ts`), the pickup, the 5 s hold and
 *   the 2.25 s placement, the 30 s fuse (`HOLD_S`, `PLACEMENT_S`, `FUSE_S`, viewer `src/net/objective.ts`).
 *
 * NOT READ IN THE ORIGINAL: cases (a) and (c) -- the carrier keeps the bomb through his own C4 plant, and a C4 blast
 * leaves a planted bomb as it was -- pin the PORT's behaviour; no read of the original and no capture backs them. They
 * guard the port against a change, not a parity claim.
 *
 * The poses are the test's instruments, not the game's: a C4 spot 6 u in front of `access_action1` on its floor, the head's
 * segment to the action's point giving the struck point on `di_good` (as `roomBarriers.test.ts` names its point); the bomb's
 * pick found by sweeping feet around the SEALs' plant site (`terrorist_tent`) for a camera ray `plantPickFrom` takes -- the
 * room then judges the plant itself. Two places use the room's private methods, said where they are: `blast` (the function
 * a C4's explosion runs, `flyGrenades` -> `blast(f, e.point)`) on a real planted charge moved to a chosen point, since no
 * C4 can be planted beside a base on MP83 (the bases refuse it, and the barriers stand over 800 u from either site: access_action1 to terrorist_tent ~845 u, access_action2 to seal_tent ~946 u); and
 * `SceneHealth`'s midpoints, read only. Action order (bomb plant ahead of C4) is decided page-side (viewer
 * `src/actionContext.ts` `pickContext`) and already pinned there (`actionContext.test.ts`): the room takes the bomb's hold
 * (`ActionHeld`) and a C4 `throw` as separate messages and orders neither.
 *
 * Dev-disc: `SOCOM_DISC`, else `<SOCOM_PC_ROOT>/game/disc`; skipped, said in the title, without it.
 */
const STEMS = ['MP83', 'MP1', 'MP7', 'MP9', 'MP12', 'MP72'];
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && STEMS.every((s) => existsSync(join(d, `RUN/${s}.ZDB`))) && existsSync(join(d, 'RUN/ZWEAPON.ZAR')));

type V3 = [number, number, number];
const ACCESS1_DI = 'worldmodel/access1/access_topgate=access_topgate/good_parts/di_good';
const ACCESS2_DI = 'worldmodel/access2/access_topgate=access_topgate/good_parts/di_good';
const TERRORIST_BASEDI = 'worldmodel/terrorist_base/terrorbase=terrorbase/healthy/basedi';
const SEAL_BASEDI = 'worldmodel/seal_base/sealbase=sealbase/healthy/basedi';

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}

let kitSource: Promise<KitSource | null> | null = null;
const kitsOnDisc = (): Promise<KitSource | null> => (kitSource ??= loadKitSource(new FsAssetSource(DISC!)));
const bytesOf = (stem: string): Uint8Array => new Uint8Array(readFileSync(join(DISC!, `RUN/${stem}.ZDB`)));

type BombWire = { state: number; pos: number[]; carrier: number | null; planter: number | null; plantingTeam: string | null; detonateTick: number | null };
type FlyingC4 = { kind: string };
type RoomInside = {
  bomb: { wire(): BombWire };
  flying: FlyingC4[];
  blast(f: FlyingC4, at: readonly number[]): void;
  takeDrops(): Record<string, number> | null;
};

/** A DEMOLITION room on MP83 as the server makes one; two seats (a Terrorist and a SEAL), every command a still one but the look and buttons `look` sets. */
async function requiem() {
  const ks = (await kitsOnDisc())!;
  const bytes = bytesOf('MP83');
  const map: SimMap = { ...simMapFromBytes(bytes, 'RUN/MP83.ZDB', ks), gameType: 2 };
  let now = 0;
  const kits = simKitsFromBytes(ks, bytes);
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, rules: 'classic', roundSeconds: 600 }, null, kits);
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP83' }, `10.0.0.${id}`);
  const look = new Map<number, { yaw: number; pitch: number; buttons: number }>();
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      for (const id of [1, 2]) {
        const p = room.player(id)!, l = look.get(id);
        const c: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: l?.yaw ?? p.sim.walker.state.yaw, pitch: l?.pitch ?? 0, turn: 0, buttons: l?.buttons ?? 0, stance: 0, weapon: 0 };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      }
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  step(10);
  const inside = room as unknown as RoomInside;
  const seal = room.player(1)!.team === 'seal' ? 1 : 2;
  const walker = room.player(seal)!.sim.walker;
  const health = room.world.health;
  /** A destructible's id by its target path, off the map's records (`SceneHealth.at` answers only while the target is active). */
  const idOf = (path: string): number => map.meta!.scene!.destructibles.find((d) => d.targetPath === path)!.id;
  const midpoint = (id: number): V3 => (health as unknown as { midpoint(id: number): V3 }).midpoint(id);   // read only

  /** The SEAL onto StartBomb: the bomb's pickup (`BombAuthority.step`, the lowest-id living player in reach). */
  const carry = (): void => {
    const s = map.bombStart!;
    expect(walker.place(s[0], s[1] + 20, s[2])).toBe(true);
    step(30);
  };
  /** The SEAL 6 u in front of `access_action1`, facing +z: its C4 on the struck point of `access1`'s di_good. */
  const plantC4OnAccess1 = (): { before: number; after: number; drops: Record<string, number> | null } => {
    const act = map.meta!.actions.find((a) => a.node === 'access_action1')!;
    look.set(seal, { yaw: 180, pitch: 0, buttons: 0 });
    expect(walker.place(act.at[0], act.at[1] + 10, act.at[2] - 6)).toBe(true);
    step(30);
    const s = walker.state, head: V3 = [s.x, s.y + EYE_HEIGHT, s.z];
    const hit = segmentHits(room.map.grid, head, [act.at[0], act.at[1], act.at[2] + 5])[0]!;
    expect(hit.owner.path).toBe(ACCESS1_DI);
    const p = room.player(seal)!;
    const before = p.grenades.C4!;
    inside.takeDrops();
    room.text(seal, { type: 'throw', seq: p.sim.seq, kind: 'C4', from: [s.x, s.y + 0.1, s.z + 2], velocity: [0, 0, 1], target: idOf(ACCESS1_DI), surface: { path: hit.owner.path, point: [hit.point[0], hit.point[1], hit.point[2]] } });
    step(2);
    return { before, after: p.grenades.C4!, drops: inside.takeDrops() };
  };
  /** The SEAL carrying, at the SEALs' site: feet around it until a camera ray `plantPickFrom` takes the site; then the held Action and the named pick until the bomb is planted. */
  const plantBomb = (): void => {
    const site = plantSite('seal', map.meta!.actions)!;
    let found: { feet: V3; yaw: number; pitch: number; pick: { path: string; point: V3 } } | null = null;
    for (const r of [4, 6, 8, 10]) for (let k = 0; k < 16 && !found; k++) {
      const a = (k * Math.PI) / 8, x = site.at[0] + r * Math.sin(a), z = site.at[2] + r * Math.cos(a);
      if (!walker.place(x, site.at[1] + 20, z)) continue;
      const feet: V3 = [x, walker.state.y, z];
      const yaw = (Math.atan2(-(site.at[0] - x), -(site.at[2] - z)) * 180) / Math.PI;
      for (let pitch = -60; pitch <= 20 && !found; pitch += 2) {
        const local = localCamera(rootY('stand'), pitch, 0);
        const eye = toWorld(feet, yaw, local.eye);
        const far = toWorld(feet, yaw, [local.target[0] + local.ahead[0] * 200, local.target[1] + local.ahead[1] * 200, local.target[2] + local.ahead[2] * 200]);
        const pick = plantPickFrom(room.map.grid, eye, far, { path: site.path, point: [0, 0, 0] }, map.meta!.actions, null);
        if (pick) found = { feet, yaw, pitch, pick };
      }
    }
    expect(found, 'a pose whose camera ray picks the site').not.toBeNull();
    expect(walker.place(found!.feet[0], found!.feet[1] + 10, found!.feet[2])).toBe(true);
    look.set(seal, { yaw: found!.yaw, pitch: found!.pitch, buttons: Button.ActionHeld });
    room.text(seal, { type: 'bombAction', action: 'aim', seq: room.player(seal)!.sim.seq, surface: found!.pick });
    for (let i = 0; i < 10 * TICK_HZ && inside.bomb.wire().state !== BOMB_STATE.planted; i++) step();
    look.set(seal, { yaw: found!.yaw, pitch: 0, buttons: 0 });
  };
  /** The C4 record of the kit table the room was given (`ZWEAPON.ZAR`'s `C4`). */
  const c4Record = () => {
    const throwables = kits.table.throwables;
    if (!throwables) throw new Error('no throwables table in the kits');
    return [...throwables.values()].find((t) => t.record.id === 151)!.record;
  };
  return { map, room, inside, seal, walker, health, idOf, midpoint, step, carry, plantC4OnAccess1, plantBomb, c4Record };
}

describe.skipIf(!DISC)(`MP83 REQUIEM: C4 beside the carried bomb in a DEMOLITION room (LATER 2024 (2); dev disc${DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT absent -- skipped'})`, () => {
  it('Enable_c4 reads 9 on MP83 and 0 on the other Demolition maps MP1, MP7, MP9, MP12, MP72; every MP83 kit carries C4 (151) in slot 4 (research 173:105)', async () => {
    const ks = (await kitsOnDisc())!;
    const valve = (stem: string) => simKitsFromBytes(ks, bytesOf(stem)).map!.valves.get('Enable_c4');
    expect(STEMS.map((s) => [s, valve(s)])).toEqual([['MP83', 9], ['MP1', 0], ['MP7', 0], ['MP9', 0], ['MP12', 0], ['MP72', 0]]);
    const kits = simKitsFromBytes(ks, bytesOf('MP83')).map!.kits;
    const loadouts = [...kits.seal, ...kits.terrorist].map((k) => k.loadout);
    expect(loadouts).toHaveLength(8);
    for (const l of loadouts) expect(l[4]).toBe(151);
  }, 120_000);

  it("the destructibles: the bases HP 2 shield 21 refuse C4's 18, the barriers HP 1 shield 17 take it (173:178, :285-286; FUN_002739b0)", async () => {
    const r = await requiem();
    const rows = r.map.meta!.scene!.destructibles.map((d) => [d.anim, d.targetPath, d.health, d.armor, d.shield]);
    expect(rows).toEqual([
      ['destroy_terrorist_base', TERRORIST_BASEDI, 2, 0, 21], ['destroy_seal_base', SEAL_BASEDI, 2, 0, 21],
      ['access1', ACCESS1_DI, 1, 0, 17], ['access2', ACCESS2_DI, 1, 0, 17],
    ]);
    const c4 = r.c4Record();
    expect([c4.name, c4.explosionDamage, c4.explosionRadius, c4.ignoreExplosionDI]).toEqual(['C4', 18, 50, true]);
    expect(r.health.c4TargetAt(TERRORIST_BASEDI, c4.explosionDamage)).toBeNull();
    expect(r.health.c4TargetAt(SEAL_BASEDI, c4.explosionDamage)).toBeNull();
    expect(r.health.c4TargetAt(ACCESS1_DI, c4.explosionDamage)).toBe(r.idOf(ACCESS1_DI));
    expect(r.health.c4TargetAt(ACCESS2_DI, c4.explosionDamage)).toBe(r.idOf(ACCESS2_DI));
  }, 120_000);

  it('(a) the bomb carrier plants C4 on access1: the charge is taken, the barrier opens at its fuse as on Vigilance, and the carrier still holds the bomb', async () => {
    const r = await requiem();
    r.carry();
    expect(r.inside.bomb.wire()).toMatchObject({ state: BOMB_STATE.carried, carrier: r.seal });
    const plant = r.plantC4OnAccess1();
    expect(plant.after).toBe(plant.before - 1);
    expect(Object.keys(plant.drops ?? {}).filter((k) => k.startsWith('throw'))).toEqual([]);
    expect(r.inside.bomb.wire()).toMatchObject({ state: BOMB_STATE.carried, carrier: r.seal });
    const act = r.map.meta!.actions.find((a) => a.node === 'access_action1')!;
    expect(r.walker.place(act.at[0], act.at[1] + 10, act.at[2] - 120)).toBe(true);   // out of the blast, still carrying
    r.step(Math.round(5.8 * TICK_HZ));
    expect(r.health.isSpent(r.idOf(ACCESS1_DI))).toBe(false);                         // not before the C4's 6 s fuse
    r.step(Math.round(0.5 * TICK_HZ));
    expect(r.health.isSpent(r.idOf(ACCESS1_DI))).toBe(true);
    expect(r.room.world.isActive(ACCESS1_DI)).toBe(false);
    expect(r.room.world.valve('set_access1')).toBe(1);
    expect(r.health.isSpent(r.idOf(ACCESS2_DI))).toBe(false);                         // the other gate stands
    expect(r.room.player(r.seal)!.alive).toBe(true);
    expect(r.inside.bomb.wire()).toMatchObject({ state: BOMB_STATE.carried, carrier: r.seal });
  }, 120_000);

  it('(b) C4 at a base: the plant is refused (no c4 target), the charge kept; a C4 blast at the base\'s midpoint leaves it whole, the same blast at access2\'s opens access2', async () => {
    const r = await requiem();
    r.carry();
    // The refusal: the base named as the target, its own basedi struck -- refused before any reach or line (`placeCharge`).
    const base = r.idOf(TERRORIST_BASEDI), mid = r.midpoint(base);
    const p = r.room.player(r.seal)!;
    const before = p.grenades.C4!;
    r.inside.takeDrops();
    r.room.text(r.seal, { type: 'throw', seq: p.sim.seq, kind: 'C4', from: [mid[0], mid[1], mid[2]], velocity: [0, 0, 1], target: base, surface: { path: TERRORIST_BASEDI, point: mid } });
    r.step(2);
    expect(p.grenades.C4).toBe(before);
    expect(r.inside.takeDrops()).toMatchObject({ 'throw: no c4 target': 1 });
    // A real charge (planted on access1), its blast run at the base's midpoint -- the room's own `blast`, a private
    // method: no C4 can be planted beside a base on MP83 (the bases refuse it; the barriers are the only targets).
    r.plantC4OnAccess1();
    const f = r.inside.flying.find((x) => x.kind === 'C4')!;
    expect(f).toBeDefined();
    r.inside.blast(f, mid);
    expect(r.health.hp(base)).toBe(2);
    expect(r.health.isSpent(base)).toBe(false);
    expect(r.room.world.isActive(TERRORIST_BASEDI)).toBe(true);
    // The same charge's blast at access2's midpoint opens access2 (shield 17 under 18): the call reaches the scene.
    r.inside.blast(f, r.midpoint(r.idOf(ACCESS2_DI)));
    expect(r.health.isSpent(r.idOf(ACCESS2_DI))).toBe(true);
    expect(r.health.hp(base)).toBe(2);
    expect(r.inside.bomb.wire()).toMatchObject({ state: BOMB_STATE.carried, carrier: r.seal });
  }, 120_000);

  it('(c) the bomb planted at the SEALs\' site: a C4 blast beside it, and a charge going off at access1, leave its state, place, planter and fuse; it goes off at its tick', async () => {
    const r = await requiem();
    r.carry();
    r.plantBomb();
    const planted = r.inside.bomb.wire();
    expect(planted).toMatchObject({ state: BOMB_STATE.planted, carrier: null, planter: r.seal, plantingTeam: 'seal' });
    expect(planted.detonateTick).not.toBeNull();
    const at = planted.pos as V3;
    const plant = r.plantC4OnAccess1();                                               // the planter, no longer carrying, plants C4
    expect(plant.after).toBe(plant.before - 1);
    expect(r.inside.bomb.wire()).toEqual(planted);
    // The charge's blast run beside the planted bomb (1 u over it; the room's private `blast`, as in (b)).
    const f = r.inside.flying.find((x) => x.kind === 'C4')!;
    r.inside.blast(f, [at[0], at[1] + 1, at[2]]);
    expect(r.inside.bomb.wire()).toEqual(planted);
    expect(r.health.hp(r.idOf(TERRORIST_BASEDI))).toBe(2);                            // the base beside it untouched by C4
    // The charge's own detonation at access1, at its fuse.
    const act = r.map.meta!.actions.find((a) => a.node === 'access_action1')!;
    expect(r.walker.place(act.at[0], act.at[1] + 10, act.at[2] - 120)).toBe(true);
    r.step(Math.round(6.3 * TICK_HZ));
    expect(r.health.isSpent(r.idOf(ACCESS1_DI))).toBe(true);
    expect(r.inside.bomb.wire()).toEqual(planted);
    // And the bomb goes off at the tick it was given at the plant.
    while (r.room.tick < planted.detonateTick! - 1) r.step();
    expect(r.inside.bomb.wire().state).toBe(BOMB_STATE.planted);
    r.step(1);                                                                        // the boundary: one tick, not two (Codex F3)
    expect(r.inside.bomb.wire().state).toBe(BOMB_STATE.detonated);
  }, 180_000);
});
