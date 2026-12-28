import { Skeleton, type MotionClip } from '@s2u/scene';
import { HELD_ITEM, heldSkeleton, restHolds } from '../heldItem';
import { Animator, type MoverSnapshot } from '../animator';
import type { AnimSet } from '../locomotion';
import { TICK } from '../mover';
import type { PlayClips } from '../play';
import { pushFlinch, pushOver, stepFlinch, type OneShotSlot } from '../remotePoseRules';
import type { MotionTable } from '../motionTable';
import { WeaponPose } from '../weaponPose';
import { ThrowPose } from '../throwPose';

/**
 * CAMERA-ROOT (2026-12-19; the main controller's choice between readings, logged for the owner; reading, pending
 * review): the clock of the skeleton root the camera stands on. The original poses the body once a game frame and its
 * camera reads that pose's root (`FUN_0029a950` through `FUN_002869d0` on the actor's root node, D:L142448-142487; the
 * view from the head through `FUN_0029ae50`, D:L142565-142624). The port's page drew its pose once a DRAWN frame and its
 * camera took that root (`../play` `setPosedRoot`), while the room posed its copy once a ROOM tick (`./hitPose`
 * `HitPoser`): through a blend the two roots part by how the blend integrates over a 7 ms, a 17 ms or a 50 ms step
 * (measured against the same clips: up to 0.06 u at 144 frames a second, 0.15 u at 20, and a tick's offset 0.05 to
 * 0.16 u), where the room's rebuild of the page's eye beside a shallow surface needs the root right to about 0.01 u
 * (an unpublished note).
 *
 * 'command': one pose a command, on the mover's own body as it stands after that command's tick, at the tick's length
 * -- the same class on the page (`../walk` `WalkMode`, its camera's root) and in the room (the seat's aim frame's root,
 * `./shotCone` `aimRoot`), so the two are one number wherever the two movers agree. What both ends hold at the command
 * is posed: the anim set in use (the pistol's clip versions, the launcher's rows: `CameraRoot.step`'s `set`), the crouch
 * idle's draw (`../locomotion` `CROUCH_IDLE_DRAW_ADAPTATION`), and the Fire versions and the aim's twist at the raise's
 * weight replayed from the command's `raised` bit. A flinch or a door's push is laid by each end when it knows
 * (`CAMERA_ROOT_FLINCH_READING`), and a throw's or a placing's clip from the mover's hold, which both ends hold at
 * the command. Not posed: a reload (LATER 3089; an unpublished note).
 */
export const CAMERA_ROOT_CLOCK_READING: 'command' | 'drawn-frame' = 'command';

/**
 * CAMERA-ROOT, the one-shots laid over the body (2026-12-19; the main controller's ruling; reading, pending review):
 * whether the pose plays a flinch and a door's push, whole-body, as the drawn body does. The original plays the flinch
 * as an action on the body's stack (`FUN_005a54d0` -> `FUN_005a2690` -> `FUN_00588bc0`) and its camera reads the posed
 * root, so the view moves with a hit -- by up to 1.4 u standing and 1.6 u crouched over about half a second on the
 * clips' own roots; a door's push by up to 1.5 u (`seal_open_door`). 'both-ends': each end lays it into its own camera
 * root when it knows -- the room at its hit (`room.ts` `flinch`, `doorMotion`), the page when it hears, from the clip's
 * start as its drawn body plays it (`../walk` `cameraFlinchHeard`), so the page's camera stands on its drawn body as on
 * v0.4.44, and the room's root leads the page's by the hearing delay through the clip (the paired test, a 100 ms delay:
 * 0.49 u at most through a flinch, 1.20 u through a door's push; inside the eye rule's slack). Laid at the room's phase
 * instead, the two roots were no nearer and the camera stood off the drawn body. Run on by the shared rule
 * (`../remotePoseRules` `stepFlinch`, as the room's hit pose and a page's copy), a command a step.
 * 'none': the bare play alone -- the two roots equal always, and the view no longer moves with a hit.
 */
export const CAMERA_ROOT_FLINCH_READING: 'both-ends' | 'none' = 'both-ends';

/**
 * CAMERA-ROOT: a body's skeleton root over its feet, posed once a command (`CAMERA_ROOT_CLOCK_READING`). Headless: its
 * own instance of the skeleton, the body's clips and anim set, the page's `Animator` with no layer. `step` once for each
 * command the mover ran, after its tick, with the mover's own snapshot (`../mover` `moverSnapshot`); never for a tick
 * with no command. A new life is a new one.
 */
export class CameraRoot {
  private readonly animator: Animator;
  // Network prediction state. The live skeleton keeps its last pose across restore, even before command one.
  private posedHeight: number | null = null;
  private readonly own: Skeleton;
  /**
   * The Fire versions over the body's play (`../weaponPose` `WeaponPose.fireLayer`, as `../play` and the room's hit pose
   * lay them), at the raise's weight: every Fire version carries the root (`seal_fp_stand` 10.797 under `seal_stand`'s
   * 11.484; `seal_fp_crouch` 5.504 over the alert idles' 5.031 and 4.707), and the original's posed root follows it -- a
   * capture of the original (seat-shadow's crouch-idle leg D, 2026-12-19: memory reads, free-run, unscored): crouched in
   * `seal_crouch_alert01`, each shot raised the root 5.03 -> 5.50 within two frames and it eased back about 5 s on.
   */
  private readonly fire: WeaponPose;
  /**
   * The kit's hold clip over the body -- a throw's or a placing's (`../throwPose` `ThrowPose`, as the room's hit pose
   * and a page's copy lay it), following the mover's own hold (`MoverSnapshot`'s `hold`, `holdSerial`), which both ends
   * hold at the command (`../walk` `hold` rides it on the command; the room's mover takes it there). Their clips move the
   * root: a claymore's placing kneels a standing body from 11.17 to 6.01, a crouched throw stands it 1.09 u over the
   * crouch's (the main controller's word, 2026-12-19). A still reload's hold plays no clip here (LATER 3089).
   */
  private readonly hands: ThrowPose;
  /** The one-shot over the body (`CAMERA_ROOT_FLINCH_READING`): the slot `stepFlinch` runs, and the clips it reads. */
  private readonly slot: OneShotSlot = { flinch: null, under: null, coverLand: null };
  /**
   * PAR-65, PAR-71 (an unpublished note, "A flinch pushed in the air"; the owner's choice "A: parity cure",
   * 2026-12-21; reading, pending review): the one-shot covered by the fall (`AirCover`), or null. Each end's own flinch
   * state says it as its window does (`room.ts` `flinchState`, `flinchLanding`; `../walk` `flinchAir`, `flinchDown`):
   * the root laid in the air or heard there, and stepped on the mover's own body after.
   */
  private cover: AirCover | null = null;
  /** The body after the last step: in the air, and the mover action's serial (for a NEW landing clip, `step`). */
  private lastAir = false;
  private lastSerial: number | null = null;
  private readonly playClips: PlayClips;
  /** The clips and motions every state shares by reference (`save`, `restore`: never copied). */
  private readonly shared = new Set<object>();

  constructor(skeleton: Skeleton, clips: Iterable<MotionClip>, private readonly table: MotionTable | null, private readonly anims?: AnimSet) {
    // The play skeleton, the same on both ends whatever is handed in: the body's own parts and the held nodes after them
    // (`rifle`, `pistol`, `launcher` under `rhand`: `../heldItem` `heldSkeleton` -- the page's drawn skeleton has them,
    // the room's body skeleton the 26 bones alone), on its own copy of every part's rest, the two firearms' rest the
    // stand clips' hold (`restHolds`, as `../play` holds the drawn body's). The held nodes are leaves: no root moves.
    const all = [...clips];
    const base = skeleton.indexOf(HELD_ITEM.name) >= 0 ? skeleton : heldSkeleton(skeleton);
    const own = new Skeleton(base.model, base.modelMatrix, base.parts.map((p) => ({ ...p, bindLocal: Float32Array.from(p.bindLocal) })));
    restHolds(own, all);
    this.own = own;
    this.playClips = { clips: all, table: table ? [...table.entries()] : null };
    // `random`: the head look's turns alone, which the root does not read (a fixed 0, as the room's hit pose); the
    // crouch idle's draw is the command's (`step`, CROUCH-IDLE-DRAW), never this.
    this.animator = new Animator(own, all, table, { random: () => 0, ...(anims ? { anims } : {}) });
    const byName = new Map(all.map((c) => [c.name, c]));
    this.fire = new WeaponPose(byName, table);
    this.animator.addPoseLayer(this.fire.fireLayer);
    const source = { clips: byName, table };
    this.hands = new ThrowPose(() => source);
    this.animator.addPoseLayer(this.hands.layer);
    for (const c of all) this.shared.add(c);
    for (const m of (this.animator as unknown as { motions: Map<string, { clip?: object }> }).motions.values()) {
      this.shared.add(m);
      if (m.clip) this.shared.add(m.clip);
    }
  }

  /**
   * The pose's state after the last step, to lay back later (`restore`): the walk keeps one with each command it keeps,
   * as it keeps the walker's (`../walk` `KeptCommand.walker`), so that a re-run of the walker (`rerunFrom`: a posture
   * the room reported and the page adopted, a victory dance, a knock, a refused take) re-steps this root from the
   * command before the re-run, as the room's was stepped -- the main controller's second reader of agent/look-root, F1.
   * Every field the animator, its head look, the Fire layer, the hold layer and the one-shot slot change as they step,
   * copied; the clips and motions shared, never copied.
   */
  save(): CameraRootState {
    return {
      owner: this,
      posedHeight: this.posedHeight,
      animator: saveFields(this.animator, ANIMATOR_FIXED, this.shared),
      look: saveFields(this.animator.look, ['random'], this.shared),
      fire: saveFields(this.fire, ['clips', 'table', 'fireLayer', 'reloadLayer'], this.shared),
      hands: saveFields(this.hands, ['source', 'layer'], this.shared),
      slot: copyValue(this.slot, this.shared, new Map()) as CameraRootState['slot'],
      air: { cover: this.cover ? { ...this.cover } : null, lastAir: this.lastAir, lastSerial: this.lastSerial },
    };
  }

  /** A state `save` made of this root laid back (a copy: the state stays as saved). False for another root's state. */
  restore(s: CameraRootState): boolean {
    if (s.owner !== this) return false;
    this.posedHeight = s.posedHeight;
    restoreFields(this.animator, s.animator, this.shared);
    restoreFields(this.animator.look, s.look, this.shared);
    restoreFields(this.fire, s.fire, this.shared);
    restoreFields(this.hands, s.hands, this.shared);
    const slot = copyValue(s.slot, this.shared, new Map()) as CameraRootState['slot'];
    this.slot.flinch = slot.flinch; this.slot.under = slot.under ?? null; this.slot.coverLand = slot.coverLand ?? null;
    this.cover = s.air.cover ? { ...s.air.cover } : null; this.lastAir = s.air.lastAir; this.lastSerial = s.air.lastSerial;
    return true;
  }

  /**
   * A second root of the same body, in the state this one now has (`rootY` too) and stepped apart from it (JUMP-POP's
   * hearing window: `room.ts` `Room.stepUnpopped`, the body whose page has not heard its jump ended). As after `restore`,
   * its `skeleton` is posed by its first step, not before. The clips and the motions are this root's own, shared as `save`
   * shares them; every field a step changes is a copy.
   */
  fork(): CameraRoot {
    const c = new CameraRoot(this.own, this.playClips.clips as readonly MotionClip[], this.table, this.anims);
    const mine = this.animator as unknown as Record<'motions' | 'sets', unknown>, its = c.animator as unknown as Record<'motions' | 'sets', unknown>;
    its.motions = mine.motions; its.sets = mine.sets;
    for (const o of this.shared) c.shared.add(o);
    c.restore({ ...this.save(), owner: c });
    return c;
  }

  /**
   * One command run: the body after its tick, and the command's number (`../mover` `Walker.commandSeq`, the room's and
   * the page's alike). CROUCH-IDLE-DRAW (`../locomotion` `CROUCH_IDLE_DRAW_ADAPTATION`): a crouch idle that starts on
   * this command is drawn from its number; one already on screen keeps the number it started on. `set`: the anim set
   * the body's clips are drawn from after the command (`../mover` `Walker.animSetInUse`): the pistol's versions of the
   * clips and the launcher's rows move the root (`seal_p_run_bw` 0.293 u under `seal_run_bw`, `seal_p_crouch` 0.121 u
   * over `seal_crouch`, `seal_launcher` 0.57 to 1.36 u over the crouch's three idles), and the page's drawn body plays
   * them (`../play` `setItem`, `setLauncherSet`), so the camera's root must too. `set.raise`: the raise's eased weight
   * after the command (the walker's envelope on the command's `raised` bit), the Fire layer's and the aim twist's, as
   * `../play` `frame` lays its own (0 and 1 under the launcher's set).
   */
  step(body: MoverSnapshot & { holdSerial?: number }, seq: number, set: { item: 'rifle' | 'pistol'; launcher: boolean; raise: number }): void {
    this.animator.setWeapon(set.item);
    this.animator.setLauncherSet(set.launcher);
    this.fire.item = set.item;
    this.fire.fireWeight = set.launcher ? 0 : set.raise;
    this.hands.follow(body.hold ?? null, set.item === 'pistol', body.holdSerial ?? 0);
    this.hands.step(TICK);
    const snap = { ...body, idleSeq: this.animator.idleSeq() ?? seq, alive: true, aimWeight: set.launcher ? 1 : set.raise };
    // The flinch or the push on top, run on one command and written as the snapshot's play (`stepFlinch`), or dropped by
    // the shared rule's own refusals and cuts on this command's body -- unless the fall covers it (`airCover`).
    if (CAMERA_ROOT_FLINCH_READING === 'both-ends' && this.slot.flinch && this.airCover(body)) stepFlinch(this.slot, snap as Parameters<typeof stepFlinch>[1], TICK, this.playClips);
    this.lastAir = body.airborne;
    this.lastSerial = body.action?.serial ?? null;
    this.animator.step(TICK, snap);
    const height = this.animator.rootY();
    this.posedHeight = height !== null && Number.isFinite(height) ? height : null;
  }

  /**
   * A flinch starts on the body (`CAMERA_ROOT_FLINCH_READING`): its clip, `at` seconds in -- 0 in the room at its hit
   * (the next command the body runs poses it one command in) and on the page at its hearing (`../walk`
   * `cameraFlinchHeard`). A flinch pops what was on top (`FUN_0058a4d0`): nothing stays under it.
   */
  startFlinch(clip: string, at = 0, cover?: AirCoverLaid): void {
    pushFlinch(this.slot, clip, at);
    this.layCover(cover);
  }

  /**
   * PAR-65 (`cover`): a one-shot laid while the body is in the air is covered by the fall from the next command. `laid`
   * unset, this root's own last step says it (the room, laying at its hit after the command before the window: `room.ts`
   * `flinchState`'s `airborne`), and a landing on that next command pops it (`../net/flinchReload` `flinchLanded`: the
   * push's own first command). Laid by the page as it heard it (`../walk` `cameraFlinchHeard`): `'whole'` pushed in the
   * air (its `flinchAir` at the window's start), `'kept'` covered later at the phase `at` it had reached (PAR-71); `null`
   * not covered.
   */
  private layCover(laid: AirCoverLaid | undefined): void {
    if (laid === undefined) this.cover = this.lastAir ? { whole: true, first: true, serial: this.lastSerial } : null;
    else this.cover = laid === null ? null : { whole: laid === 'whole', first: false, serial: this.lastSerial };
  }

  /**
   * PAR-65, PAR-71 (an unpublished note; research 230 section 5.2.4; PTW.R3 with `room.ts` `flinchLanding` and
   * `../walk` `flinchStep`): whether the one-shot runs on this step, on the mover's body after its command. In the air
   * the fall is pushed over the action on top (`FUN_005af930`'s airborne branch, D:L466956-466970 -> `FUN_0057e050`),
   * so a one-shot laid there, or one the body walks off the floor under (`../net/flinchReload` `flinchCovered`), is held
   * at the phase it reached and not run (only the top advances, `FUN_0057a330` D:L438708). Back on the floor: a landing
   * that plays a clip (a NEW mover action on the landing's command, as `room.ts` `flinchLanding` reads the walker's
   * `landing.clip`) pops the stack to its base (`FUN_0058a5e0` D:L466897), the one-shot with it; one with no clip hands
   * it back (`FUN_00589aa0` D:L466900-466901) -- whole, from this command, when it was pushed in the air, else at the
   * phase it reached (`FUN_0028da00` D:L135104-135107) -- unless the landing is the push's own first command
   * (`flinchLanded`), which pops it. The landing's command runs it.
   */
  private airCover(body: MoverSnapshot): boolean {
    const c = this.cover;
    if (!c) {
      if (!body.airborne) return true;
      this.cover = { whole: false, first: false, serial: body.action?.serial ?? null };   // PAR-71: walked off under it
      return false;
    }
    if (body.airborne) { c.first = false; c.serial = body.action?.serial ?? null; return false; }
    this.cover = null;
    const serial = body.action?.serial ?? null;
    const clip = body.action !== null && serial !== c.serial;   // the landing's clip: a new action on this command
    if (clip || c.first) { this.clearFlinch(); return false; }
    if (c.whole && this.slot.flinch) this.slot.flinch.t = 0;      // handed back whole: its window starts again here
    return true;
  }

  /**
   * A map program's push starts on the body (a door's `Open door`; `../remotePoseRules` `pushOver`): over a flinch it
   * covers it, to hand it back at its own end. `coverLand`: the landing clip's action serial playing at the push, or null.
   */
  push(clip: string, at = 0, coverLand: number | null = null, cover?: AirCoverLaid): void {
    pushOver(this.slot, clip, coverLand);
    if (this.slot.flinch) this.slot.flinch.t = at;
    this.layCover(cover);                                         // pushed in the air: covered as the flinch is (`room.ts` `doorMotion`)
  }

  /** The one-shot off the body (a turret's take pops every play; `FUN_0058c350`). */
  clearFlinch(): void {
    this.slot.flinch = null;
    this.slot.under = null;
    this.slot.coverLand = null;
    this.cover = null;
  }

  /** The clip of the flinch or push the pose plays now, or null. */
  oneShot(): string | null {
    return this.slot.flinch?.clip ?? null;
  }

  /**
   * The body's skeleton as the last `step` posed it (to read, not to write): the same instance layout and the same
   * per-command clock as `rootY` on both ends -- the body's own play in the anim set in use, the held nodes on the
   * clips' own tracks (the firearm's node by name, `rifle` or `pistol`, for `../heldItem` `muzzleOf`), the Fire
   * versions and the spine's aim twist at the raise's weight replayed from the command's `raised` bit, a throw's or a
   * placing's hold clip from the mover's own hold (`hold`, `holdSerial`: `hands`), and a flinch or a door's push as this
   * end knows it (`CAMERA_ROOT_FLINCH_READING`). No reload is posed (LATER 3089: the two ends time a reload apart).
   */
  skeleton(): Skeleton {
    return this.own;
  }

  /** The crouch idle the pose plays (its clip's name), or null while it plays anything else. */
  idle(): string | null {
    return this.animator.idleClip();
  }

  /**
   * CROUCH-IDLE-DRAW: the command number the idle on screen was drawn from, for the body's other pose of the same
   * machine (the page's drawn body, `../walk` `WalkMode.snapshot`); null while no idle plays.
   */
  idleSeq(): number | null {
    return this.animator.idleSeq();
  }

  /** The root's height over the feet as the last step posed it; null before the first step or for a skeleton with no root. */
  rootY(): number | null {
    return this.posedHeight;
  }
}

/** A `CameraRoot`'s state (`save`), laid back by the same root alone (`restore`). */
export interface CameraRootState {
  readonly owner: CameraRoot;
  readonly posedHeight: number | null;
  readonly animator: Record<string, unknown>;
  readonly look: Record<string, unknown>;
  readonly fire: Record<string, unknown>;
  readonly hands: Record<string, unknown>;
  readonly slot: OneShotSlot;
  readonly air: { readonly cover: AirCover | null; readonly lastAir: boolean; readonly lastSerial: number | null };
}

/**
 * PAR-65's cover of the root's one-shot by the fall (`CameraRoot` `airCover`): `whole`, pushed in the air (handed back
 * from its start); `first`, laid in the air and not yet stepped (a landing on its first command pops it); `serial`, the
 * mover action's serial in the air, against which a landing's clip is a new one.
 */
export interface AirCover { whole: boolean; first: boolean; serial: number | null }

/** How an end lays a one-shot it knows is under the fall (`CameraRoot.startFlinch`, `push`): see `layCover`. */
export type AirCoverLaid = 'whole' | 'kept' | null;

/** The animator's fields made once and never changed by a step (its clips, its skeleton, its listeners): never saved. */
const ANIMATOR_FIXED: readonly string[] = ['skeleton', 'motions', 'sets', 'anims', 'bind', 'root', 'table', 'random', 'listeners',
  'poseLayers', 'clipTranslation', 'heldIdx', 'rifleIdx', 'launcherIdx', 'look'];

/** `obj`'s own fields but `fixed`, each copied (`copyValue`). */
function saveFields(obj: object, fixed: readonly string[], shared: ReadonlySet<object>): Record<string, unknown> {
  const out: Record<string, unknown> = {}, seen = new Map<object, unknown>();
  for (const k of Object.keys(obj)) if (!fixed.includes(k)) out[k] = copyValue((obj as Record<string, unknown>)[k], shared, seen);
  return out;
}

/** The saved fields laid back on `obj`, copied again so the saved state stays as it was. */
function restoreFields(obj: object, saved: Record<string, unknown>, shared: ReadonlySet<object>): void {
  const seen = new Map<object, unknown>();
  for (const k of Object.keys(saved)) (obj as Record<string, unknown>)[k] = copyValue(saved[k], shared, seen);
}

/**
 * A deep copy of plain data -- arrays, typed arrays, maps, sets and plain objects, their sharing kept (`seen`) -- with
 * the `shared` objects (the clips, the motions) and every other class instance kept by reference, functions as they are.
 */
function copyValue(v: unknown, shared: ReadonlySet<object>, seen: Map<object, unknown>): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (shared.has(v)) return v;
  const done = seen.get(v);
  if (done !== undefined) return done;
  if (ArrayBuffer.isView(v)) { const c = (v as unknown as { slice(): unknown }).slice(); seen.set(v, c); return c; }
  if (Array.isArray(v)) { const c: unknown[] = []; seen.set(v, c); for (const x of v) c.push(copyValue(x, shared, seen)); return c; }
  if (v instanceof Map) { const c = new Map(); seen.set(v, c); for (const [k, x] of v) c.set(k, copyValue(x, shared, seen)); return c; }
  if (v instanceof Set) { const c = new Set(); seen.set(v, c); for (const x of v) c.add(copyValue(x, shared, seen)); return c; }
  const proto = Object.getPrototypeOf(v) as unknown;
  if (proto !== Object.prototype && proto !== null) return v;
  const c: Record<string, unknown> = {};
  seen.set(v, c);
  for (const k of Object.keys(v)) c[k] = copyValue((v as Record<string, unknown>)[k], shared, seen);
  return c;
}
