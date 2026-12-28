import type { KitTable } from '@s2u/scene';
import { AMMO_BUNDLE_MODEL_READING, WorldDrops, type DropObject } from '../drops';
import { ACTION_CAPTION_TEXT } from '../hudLayout';
import { PICKUP_SPEED_READING, type PickupKitSlot } from '../net/pickupRules';
import type { ServerEvent } from '../net/protocol';
import type { SceneObject } from './sceneFrame';

/** Xbox adapter for the base page's WorldDrops (research 234 sections 5–7,
 * 194 section 2). Its candidate, facing/occlusion and placement placeholders are
 * inherited unchanged: as matchMount, promptAt receives feet/yaw without stance.
 * Numeric poses own no decoded geometry; the renderer borrows its already
 * uploaded weapon models. Negative render IDs are adapter-only, separate from
 * the bomb (0), grenades (>0), and the authoritative room drop IDs.
 */
export function walkingDrops(d: {
  table: KitTable | null; models: readonly string[];
  ownId(): number | null; feet(): readonly number[] | null; yaw(): number;
  /** The body's 3D speed, units a second (`WalkMode.bodySpeed`). */
  speed(): number;
  kit(): readonly PickupKitSlot[] | null; ownDropped(item: number): void;
}) {
  const objects: SceneObject[] = [], placements = new Map<DropObject, SceneObject>();
  const models = new Set(d.models);
  let nextId = -1, disposed = false;
  const model = (name: string | null | undefined): DropObject | null => {
    if (!name || !models.has(name)) return null;
    const matrix = new Float32Array(16); matrix[0] = matrix[5] = matrix[10] = matrix[15] = 1;
    const placed = { id: nextId--, model: name, matrix };
    let yaw = 0;
    const object: DropObject = {
      position: { set(x, y, z) { matrix[12] = x; matrix[13] = y; matrix[14] = z; } },
      rotation: { get y() { return yaw; }, set y(value: number) {
        yaw = value; matrix[0] = matrix[10] = Math.cos(value); matrix[2] = -Math.sin(value); matrix[8] = Math.sin(value);
      } },
    };
    placements.set(object, placed); objects.push(placed); return object;
  };
  const drops = new WorldDrops({ model: item => model(d.table?.arsenal.items.get(item)?.model),
    bundle: () => model(AMMO_BUNDLE_MODEL_READING), kit: d.kit, ownDropped: d.ownDropped,
    remove(object) { const placed = placements.get(object); if (placed) objects.splice(objects.indexOf(placed), 1); placements.delete(object); },
  });
  /** The speed half of the offer's gate, as `../matchActions` `runningPast` (r0004 `FUN_005adef0` D4:L503832-503835, asked at D4:L493405). */
  const runningPast = (): boolean => d.speed() > PICKUP_SPEED_READING;
  return {
    objects,
    event(event: ServerEvent) {
      if (disposed) return;
      if (event.type === 'welcome') drops.replaceAll(event.join?.drops ?? []);
      else if (event.type === 'drop') drops.place(event, event.from === d.ownId());
      else if (event.type === 'taken') drops.remove(event.did);
      // `../matchMount` `roundClear` (run on `roundStart` and `abandoned` by `../matchNet`'s `newRound` / `abandoned`):
      // `drops.reset()` -- the drops go with the air (DROP_LIFETIME_READING, research 234).
      else if (event.type === 'roundStart' || event.type === 'abandoned') drops.reset();
    },
    /** `../netPage` `sweepDrops`: the result's sweep, `replaceAll([])` (DROP_SWEEP_AT_RESULT_READING); the match calls it. */
    sweep() { if (!disposed) drops.replaceAll([]); },
    ahead: () => runningPast() ? null : drops.promptAt(d.feet(), d.yaw()),
    second: () => runningPast() ? null : drops.promptAt(d.feet(), d.yaw(), 2),
    candidates: () => runningPast() ? 0 : drops.holdCandidatesAt(d.feet(), d.yaw()),
    name(did: number | null): string | undefined {
      const item = did === null ? undefined : drops.itemOf(did);
      return item == null ? undefined : d.table?.arsenal.items.get(item)?.displayName ?? ACTION_CAPTION_TEXT.unknown.text;
    },
    reset() { drops.reset(); },
    dispose() { disposed = true; drops.reset(); },
  };
}
