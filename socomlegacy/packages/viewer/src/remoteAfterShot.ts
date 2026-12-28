import { GAME_FRAME_DT, itemClass, type WeaponRecord } from '@s2u/scene';
import { afterShotLock } from './firearms';
import { reloadFamily, type ReloadItem } from './reloadClip';

/**
 * REMOTE_AFTER_SHOT_READING (LATER 810, HS-012, 2026-12-22; reading, pending review; research 91 §22.6): another player's
 * bolt or pump is shown and heard, from the shot alone. A peer's shot runs the fire step on this console's copy of the
 * actor's kit (r0004: the remote controller's PreTick `FUN_005edbd0` D4:L539728-539742, `FUN_005cdc20` D4:L521636-521643,
 * `FUN_005cc9d0`; `FUN_002c3400` is the thrown and launched items' road, not a gun's), which arms the one kit
 * timer `+0x820` with the fired record's `ReloadDelayAfterShot` when it is 0 and more than one round is left
 * (D4:L521408-521414). That path takes no round off the copy's count (the owner's own does, D4:L517318ff), so on the copy
 * a round is always left: the after-shot runs there after the owner's last round too, and the automatic reload
 * (D4:L521391, no round left) does not -- but for one case, REMOTE_COPY_EMPTY_PLACEHOLDER. The kit's frame runs the timer down and, below 0, starts the after-shot clip and
 * plays the held weapon's `+0xa0` sound at the actor (D4:L518305-518324, `FUN_005ca4d0` D4:L519558-519652). Only the 870's
 * record names such a sound (`.SHOTGUN_COCK`, research 94 §C1.1); a bolt rifle's is drawn and silent, as the page's own.
 * A still reload begun since the shot (not a bolt player's moving one, which IsReloading doesn't count) refuses the clip, the sound still played (D4:L519646-519652, D4:L510795;
 * `./weaponPose` `reloadBegunWithin`). Not modelled: the other body states that refuse it (AFTER_SHOT_REFUSED_STATES_READING:
 * a dive, a climb), and the launcher
 * rounds' after-shot (the room tells those as throws, not shots).
 */
export const REMOTE_AFTER_SHOT_READING = 'the copy\'s own timer, from the shot' as const;

/**
 * REMOTE_AFTER_SHOT_HITPOSE_PLACEHOLDER (named; research 91 §22.6): the room's hit test does not lay the after-shot clip on
 * the body it judges a round against (`./net/hitPose` lays the fire, the throw and the reload), so while a body works its
 * bolt or pump the arms drawn and the arms judged differ. Settles it: `room.ts` starting the poser's clip at its own
 * after-shot pick.
 */
export const REMOTE_AFTER_SHOT_HITPOSE_PLACEHOLDER = 'not laid on the judged body' as const;

/**
 * REMOTE_COPY_EMPTY_PLACEHOLDER (named, not built; research 91 §22.6): the one case found where a copy does read empty. Its
 * player swaps a weapon never fired for one on the ground: the copy's rounds of that ammunition are cleared (D4:L498973-498977)
 * and the picked-up ones poured into every magazine but the loaded one (D4:L514320-514322), so his next shot arms the
 * automatic reload on the copy (D4:L521389-521391): one `ReloadSound` heard, and no pump for that shot. The port plays the
 * pump. Settles it: the copy's magazines kept on the page.
 */
export const REMOTE_COPY_EMPTY_PLACEHOLDER = 'a copy always has a round' as const;

/** More than one round left: what the copy's kit reads (REMOTE_AFTER_SHOT_READING, REMOTE_COPY_EMPTY_PLACEHOLDER). */
const COPY_ROUNDS_LEFT = 2;

/** What a copy does when its timer has run out: `weapon`'s after-shot clip and sound, `since` seconds after the shot. */
export interface AfterShotDue { id: number; weapon: WeaponRecord; family: ReloadItem; since: number }

/** The after-shot timers of the other players' copies, one a body (the kit's `+0x820`), run a game frame at a time. */
export class RemoteAfterShots {
  private readonly timers = new Map<number, { weapon: WeaponRecord; left: number; frames: number }>();
  /** Each copy's last ray and the game frame it came in: a pull's rays share their start, and may straddle a frame. */
  private readonly rays = new Map<number, { weapon: number; from: string; frame: number }>();
  private frames = 0;

  /** `id`'s copy fired `weapon` (a pull, or each of its rays, then with its start `from`): its timer armed when the record has an after-shot and none runs. */
  shot(id: number, weapon: WeaponRecord, from?: readonly number[]): void {
    if (from) {
      const at = from.join(), last = this.rays.get(id);
      this.rays.set(id, { weapon: weapon.id, from: at, frame: this.frames });
      if (last && last.weapon === weapon.id && last.from === at && this.frames - last.frame <= 1) return;   // the same pull's
    }
    if (this.timers.has(id)) return;
    const left = afterShotLock(weapon.id, weapon, COPY_ROUNDS_LEFT, weapon.id);
    if (left !== null) this.timers.set(id, { weapon, left: Math.fround(left), frames: 0 });
  }

  /** One game frame: each timer run down, those below 0 ended and answered. */
  frame(): AfterShotDue[] {
    const due: AfterShotDue[] = [];
    this.frames++;
    for (const [id, t] of this.timers) {
      t.left = Math.fround(t.left - Math.fround(GAME_FRAME_DT));
      t.frames++;
      if (t.left >= 0) continue;
      this.timers.delete(id);
      const item = itemClass(t.weapon.id) === 'pistol' ? 'pistol' : 'rifle';
      due.push({ id, weapon: t.weapon, family: reloadFamily({ item, id: t.weapon.id, afterShot: true }), since: t.frames * GAME_FRAME_DT });
    }
    return due;
  }

  /** `id` left: nothing of its body is owed (a dead body's is refused where it is played). */
  drop(id: number): void { this.timers.delete(id); this.rays.delete(id); }
  clear(): void { this.timers.clear(); this.rays.clear(); }
}
