import { Matrix4, type Object3D } from 'three';
import { launcherCarryMatrix } from './heldItem';

/**
 * LATER 2397 (lane SIM-LAUNCHERS; a reading, pending review): the one way a rocket launcher's model is hung on a body --
 * the page's own (`./rocket` `draw`) and another player's (`./remotePlayers` `placeLauncher`), each on its own body's
 * nodes (`./play` `Play.heldNode`, `Play.launcherNode`).
 *
 * - `hand`: raised, and through the still lower's clip to its end, on the launcher's own node under `rhand` at the node's
 *   identity -- the node itself is posed by the clip's `launcher` track (`./animator`; `FUN_005a6d30` D:L462120-462126,
 *   `FUN_0058acc0` D:L447185-447223).
 * - `carry`: on the `launcher` node under `spinehi`, which no pose moves, at the `launcher` gear's offset
 *   (`REMOTE_LAUNCHER_MOUNT_READING`, `./heldItem` `launcherCarryMatrix`; `FUN_005a60d0` D:L461769-461820 ->
 *   `FUN_0058b040` D:L447235-447264): the offset applied once, on the model.
 *
 * Was two ways: the own body's carried tube at the node's origin, inside the body (AT4-DRAW-r0004 difference (2), its
 * fix `agent/at4-carry` a2d84c4f1c, carried here), the raised one on the `rifle` prop; another's on the same prop.
 */
export type LauncherPlace = 'hand' | 'carry';

/**
 * [placeholder] The stick's moving lower (PAR-83): the original pushes `moving_rifle_to_launcher` /
 * `moving_pistol_to_launcher` on the second channel (`FUN_005a6b70` D:L462073, D:L462082; `./mover`
 * `LAUNCHER_MOVING_LOWER`), a clip with its own `launcher` track, and its launcher is on `spinehi` 44 ticks after the
 * stick (LAUNCHERS-3P-r0004). The port draws no moving-lower clip on either body -- the mover lays no overlay for it and
 * the wire carries none -- so the launcher goes on the back at the stick's command (the own body's `./rocket` `lower`
 * gives the set back at once, `WalkMode.launcherSetOn`; another's at the item's change, `./remotePoseRules`
 * `REMOTE_LAUNCHER_HAND_READING`), and the firearm is back in its kit's mount at once. Settled by drawing the moving
 * lower's overlay on the shared mover (room and page: a change of the wire) and the node's place through it.
 */
export const LAUNCHER_MOVING_LOWER_DRAW_PLACEHOLDER = "on spinehi at the stick's command, no moving-lower clip drawn" as const;

/**
 * [reading] Where the still lower ends -- the launcher back on `spinehi` and the firearm on its kit's mount -- as game
 * frames after the lower's press: ONE FRAME EARLY against the original, not capture-matched. The page ends it with its
 * walk's launcher set (`./walk` `launcherLowered`: `until` the press's last command + `./mover` `playedOutCommand`, the
 * 84th 60 Hz command from the rifle's clip and the 82nd from the pistol's, the driver's end test `swapPlayedOut`;
 * `FUN_00582540` D:L443057-443071 -> `FUN_005a60d0` D:L461769-461820; on while `flinchOnTop`'s inclusive `until` holds),
 * and the rocket's `inHand` and `Play`'s stow read that set: run on `WalkMode`'s own clock, two or three commands a game
 * frame (`GAME_FRAME_DT` x 60 = 2.002), the set is on through the 41st frame and off on the 42nd to the rifle (on through
 * the 40th, off on the 41st, to the pistol). The original (LAUNCHERS-3P-r0004, a capture): on `spinehi` at +43 to the
 * rifle and +42 to the pistol. Left as it is: the same end gives the stance back and lifts the jump's refusal on both
 * movers (PAR-81: `./walk` `launcherSetOn`, `match/src/room.ts`'s set at the same `playedOutCommand`), so moving it a
 * frame is a change of what the server decides, not of where a launcher is drawn. Settled by tracing how the original
 * counts the lower's clip to its end against its 30 Hz frame (the press's frame, the push's, the pop's), the raise's +43
 * beside it. `launcherShoulder.test.ts` runs the real clock and holds both counts.
 */
export const LAUNCHER_LOWER_END_READING = Object.freeze({
  ours: Object.freeze({ rifle: 42, pistol: 41 }),
  captured: Object.freeze({ rifle: 43, pistol: 42 }),
});

export function hangLauncher(object: Object3D, node: Object3D, place: LauncherPlace): void {
  node.add(object);
  (place === 'carry' ? new Matrix4().fromArray(launcherCarryMatrix()) : new Matrix4()).decompose(object.position, object.quaternion, object.scale);
}
