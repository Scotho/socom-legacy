/**
 * LATER 1578 B, THE POSE TABLE (reading, pending review; research 391 s13): the held weapon's two points -- its
 * `aimpoint` and its `firepoint` -- as offsets from the feet, computed from what the page and the room BOTH hold: the
 * hand, the stance, the eased raise weight, the held model's `WEAP_GEO` name and the body's yaw. No skeleton, no three.js:
 * the room's walker has no drawn body, and the page's prediction replays movement without posing.
 *
 * **What the original keeps.** UpdateAimParams (r0004 `FUN_005e6c20`, D4:L536056-536073; r0001 `FUN_005df450`,
 * D:L493889) runs at PrePostTick's end, after the resolve (D4:L456516, D4:L456595), and caches the held part's
 * `aimpoint` and `firepoint` nodes (looked up by those names when the weapon is drawn, `FUN_005a60d0`) through the posed
 * skeleton, turned by the body's 3x3 (r0004 `FUN_005e7100`, D4:L536222-536296): `+0x14a0` and `+0x14b0`, offsets from the
 * feet in world axes. The weapon line's wall push (r0004 `FUN_0054ebf0` / `FUN_0054e8d0`; research 391 s11) reads them
 * the frame after, so frame N pushes on frame N-1's pose.
 *
 * **What this holds.** `WEAPON_POINTS_READING`: the PORT's own pose -- per hand and stance, at five raise weights, the
 * held node's frame in the body frame and the three origins the aim twist needs; and every `WEAP_GEO` model's own two
 * points in the model's frame. `weaponPointsBody` lerps the rows at the weight and puts the model's points through the
 * frame; `weaponPoints` turns them by the yaw into world axes, the cache's terms. The aim twist (PitchAnim, r0004
 * `FUN_005b2790`) is NOT applied here: it is laid by the caller, about `twistPivots`' two origins (LATER 1578's twist read,
 * `pilot/walls/L1578-STEP2-twist-read.md` s2.2). The prone rows need none (PitchAnim does not run prone, D:L465123).
 *
 * THE GAIT (`WEAPON_POINTS_GAIT_READING`, `./weaponPointsGait`; research 391 s13.8): a body moving with the rifle up
 * takes the walk's and run's own pose through its cycle, by stick and phase (`Gait`; `gaitRowAt`).
 *
 * Pure and allocation-light; one import for the page's walker and the room's.
 */
import { WEAPON_POINTS_GAIT_READING } from './weaponPointsGait';

export { WEAPON_POINTS_GAIT_READING };

/** The hand the held weapon is drawn in: the rifle's node (`FUN_00553290` slot 1) or the pistol's (slot 2). */
export type PoseHand = 'rifle' | 'pistol';
/** The body's stance (the mover's `Stance`). */
export type PoseStance = 'stand' | 'crouch' | 'prone';
export type Vec3 = readonly [number, number, number];

/**
 * A node's frame in the body frame -- origin the feet, x right, y up, z BEHIND (the forward reach is -z), yaw 0 (the play
 * skeleton's model matrix is the identity, `./play` `bodySkeleton`): `x`, `y`, `z` the images of the node's own axes,
 * `t` its origin. A point `p` of the node's frame lands at `x p0 + y p1 + z p2 + t`.
 */
export interface NodeFrame { readonly x: Vec3; readonly y: Vec3; readonly z: Vec3; readonly t: Vec3 }

/**
 * One posed body: the held node's frame (`node`, the weapon model's frame as the page draws it: `./heldItem` `mountMatrix`
 * 'hand' with `Animator.heldLocal`), and the origins of `spinelo` and `spinehi` (the aim twist's two pivots, body `+0x2fc`
 * and `+0x310`) and `skel_root` (body `+0x2e8`: the height PitchAnim raises the feet by), all in the body frame.
 */
export interface PoseRow { readonly node: NodeFrame; readonly spinelo: Vec3; readonly spinehi: Vec3; readonly root: Vec3 }

/** A weapon model's `aimpoint` and `firepoint` in its own frame (the barrel along +x), or null where it names none. */
export interface ModelPoints { readonly aim: Vec3 | null; readonly fire: Vec3 | null }

export interface WeaponPointsTable {
  /** The raise weights the rows are taken at, rising from 0 to 1. */
  readonly weights: readonly number[];
  /** Per hand and stance, one row per weight. */
  readonly poses: Readonly<Record<PoseHand, Readonly<Record<PoseStance, readonly PoseRow[]>>>>;
  /** Every `WEAP_GEO` model by its name as the graph spells it. */
  readonly models: Readonly<Record<string, ModelPoints>>;
}

/**
 * THE GAIT: a body moving with the rifle up. `stick` the locomotion's stick magnitude (the `Walker`'s `ground.forward`
 * size, what the animator picks the gait's clips by: `./locomotion` `standPlay`'s `m`); `phase` the play's shared phase
 * (0 to 1, `Animator.drawnPlay`'s), or null for the cycle's mean (`WEAPON_POINTS_GAIT_READING`).
 */
export interface Gait { readonly stick: number; readonly phase?: number | null }

/**
 * One gait's cycle: the held node's frame at each of the table's `phases` (phase k / K; each frame its 12 numbers, the
 * images of the node's x, y, z axes and its origin, body frame), and the pivots and the root as their means over it.
 */
export interface GaitRow {
  readonly stick: number;
  readonly frames: readonly (readonly number[])[];
  readonly spinelo: Vec3; readonly spinehi: Vec3; readonly root: Vec3;
}

export interface WeaponPointsGaitTable {
  /** The raise weights the cycles are taken at, rising from 0 to 1. */
  readonly weights: readonly number[];
  /** The phases a cycle holds, evenly from 0. */
  readonly phases: number;
  /** Per hand and stance, per weight, the rows by stick (rising). */
  readonly gaits: Readonly<Record<PoseHand, Readonly<Record<PoseStance, readonly (readonly GaitRow[])[]>>>>;
}

/** A stored gait frame's 12 numbers as a `NodeFrame`. */
export function frameOf(f: readonly number[]): NodeFrame {
  return { x: [f[0]!, f[1]!, f[2]!], y: [f[3]!, f[4]!, f[5]!], z: [f[6]!, f[7]!, f[8]!], t: [f[9]!, f[10]!, f[11]!] };
}

/**
 * The stick under which a body is still for the table (the still rows, not the gait's): `./locomotion` `AXIS_DEAD`, the
 * 0.03 `FUN_00583350` counts a forward axis within as 0.
 */
export const GAIT_STILL_STICK = 0.03;

/**
 * LATER 1578 B: the port's pose table [reading: the PORT's pose, generated from the disc, not the console's; pending
 * review]. Generated, and regenerated by `test/weaponPoints.devdisc.test.ts` (which fails when this differs, to 5 places):
 * - **The body**: MP2's (`RUN/MP2.ZDB`, `seal_A_scuba`, `CLIB_GEO`) as `Play.setBody` builds it
 *   (`heldSkeleton(bodySkeleton(body))`), `RUN/MOTION_P.ZAR`'s clips and `RUN/READERC.ZAR`'s `motion.rdr`, the page's
 *   `Animator` with its draws at 0 (as the room's poser, `./net/hitPose` `HIT_POSE_RANDOM_READING`) and the Fire layer
 *   (`./weaponPose` `WeaponPose.fireLayer`) at `fireWeight` = `aimWeight` = the row's weight, as `Play.frame` feeds them.
 * - **The pose**: still, pitch 0 (the twist's direction is the model's forward: no turn), at the stance's idle's FIRST KEY
 *   (`seal_stand`, `seal_crouch`, `seal_prone`, the Fire version over it at its node's phase), taken as the sample of least
 *   frame over one whole cycle after a 3 s settle, 60 Hz steps (so within one step of the key: 0.044 frame standing). The
 *   idle's sway over its cycle is left out (the test states its range).
 * - **The weights**: 0, 0.25, 0.5, 0.75, 1. The Fire blend slerps each node, so the points do not move linearly with the
 *   weight: a 0-1 lerp would miss the posed points by up to 0.99 u (the 9mm pistol standing at 0.375); between these five
 *   rows the lerp misses by at most `WEAPON_POINTS_BLEND_ERROR_READING` (0.19 u under 0.25, 0.08 from it).
 * - **The models**: every one of `WEAP_GEO.ZED`'s 59 (`@s2u/scene` `weaponLibrary(...).decode`'s points), the node names
 *   exact as the original's lookup takes them (the strings "aimpoint" and "firepoint", `FUN_005a60d0`): the RPG-7's
 *   `firepont` is no firepoint (`./weaponLine` `WEAPON_LINE_NO_FIREPOINT`). The same on every map archive that holds
 *   `WEAP_GEO.ZED` (the test reads them all).
 * Against the console (the test's disc-free half; research 391 s13.4; a comparison with logged words, unscored): the
 * prone M4A1 row is PRONE-WALL's logged `+0x14a0`/`+0x14b0` to the words' own 0.005 -- the clip, the Fire blend, the
 * chain, the held node and `WEAP_GEO`'s points agree where no twist is laid. Standing and crouched the console's
 * firepoint reaches 0.13-0.29 u further than these rows (its barrel 3.5-5.8 deg further down standing); one turn of the
 * twist's shape about these rows' own pivots takes the table to each standing row to 0.011-0.059 u rms (the test's
 * diagnostic). Where the look was logged (PC 1's holds, research 391 s13.8) that turn is the read's size toward the
 * look's own pitch, to 0.002-0.022 u; which point the original aims at by a wall stays open (s13.4).
 */
export const WEAPON_POINTS_READING: WeaponPointsTable = {
  weights: [0, 0.25, 0.5, 0.75, 1],
  poses: {
    rifle: {
      stand: [
        { node: { x: [-0.46558, -0.04207, -0.884], y: [-0.27338, 0.95685, 0.09845], z: [0.84172, 0.28751, -0.457], t: [1.28651, 12.23628, -2.27198] }, spinelo: [0.00174, 11.53436, 0.00163], spinehi: [-0.0024, 13.80589, 0.04175], root: [0, 11.48438, 0] },
        { node: { x: [-0.36351, -0.02471, -0.93126], y: [-0.23328, 0.97021, 0.06531], z: [0.90191, 0.24098, -0.35844], t: [1.36691, 12.8142, -3.7594] }, spinelo: [-0.26578, 11.31948, -0.67306], spinehi: [-0.16908, 13.58331, -0.83804], root: [0, 11.3125, 0] },
        { node: { x: [-0.23959, -0.0133, -0.97078], y: [-0.18263, 0.98267, 0.03161], z: [0.95354, 0.18486, -0.23786], t: [1.52482, 13.39846, -5.14177] }, spinelo: [-0.53329, 11.10457, -1.34788], spinehi: [-0.31943, 13.33712, -1.7105], root: [0, 11.14063, 0] },
        { node: { x: [-0.12772, -0.00834, -0.99177], y: [-0.12089, 0.99264, 0.00722], z: [0.98441, 0.12082, -0.12779], t: [1.66176, 13.95114, -6.45979] }, spinelo: [-0.80076, 10.88964, -2.02283], spinehi: [-0.4524, 13.06787, -2.56635], root: [0, 10.96875, 0] },
        { node: { x: [-0.032, -0.01217, -0.99941], y: [-0.05251, 0.99857, -0.01048], z: [0.99811, 0.05215, -0.03259], t: [1.75527, 14.43733, -7.71535] }, spinelo: [-1.06818, 10.67469, -2.69789], spinehi: [-0.57235, 12.77759, -3.40032], root: [0, 10.79688, 0] },
      ],
      crouch: [
        { node: { x: [-0.12125, 0.00997, -0.99257], y: [-0.27192, 0.96136, 0.04288], z: [0.95465, 0.2751, -0.11386], t: [2.69822, 6.23518, -4.0889] }, spinelo: [-0.00357, 5.55047, 0.01786], spinehi: [0.47773, 7.50984, -1.0265], root: [0, 5.50391, 0] },
        { node: { x: [-0.09872, 0.01669, -0.99497], y: [-0.29413, 0.9547, 0.04519], z: [0.95065, 0.29711, -0.08934], t: [2.87444, 6.65978, -4.70807] }, spinelo: [-0.06279, 5.44965, 0.00289], spinehi: [0.42096, 7.37376, -1.10403], root: [0, 5.50391, 0] },
        { node: { x: [-0.06344, 0.02204, -0.99774], y: [-0.31972, 0.94661, 0.04124], z: [0.94538, 0.32162, -0.05301], t: [2.97128, 7.16508, -5.20371] }, spinelo: [-0.12202, 5.34883, -0.01209], spinehi: [0.35927, 7.23535, -1.18293], root: [0, 5.50391, 0] },
        { node: { x: [-0.04169, 0.0294, -0.9987], y: [-0.33435, 0.94153, 0.04167], z: [0.94153, 0.33565, -0.02942], t: [2.90064, 7.68583, -5.62125] }, spinelo: [-0.18124, 5.24799, -0.02708], spinehi: [0.29729, 7.09488, -1.26058], root: [0, 5.50391, 0] },
        { node: { x: [-0.03266, 0.03305, -0.99892], y: [-0.34219, 0.93868, 0.04224], z: [0.93906, 0.3432, -0.01935], t: [2.68521, 8.1753, -5.94939] }, spinelo: [-0.24046, 5.14715, -0.04207], spinehi: [0.23501, 6.9524, -1.33686], root: [0, 5.50391, 0] },
      ],
      prone: [
        { node: { x: [-0.38331, -0.125, -0.91512], y: [-0.29556, 0.9553, -0.00669], z: [0.87505, 0.26791, -0.40312], t: [1.40282, 0.39484, -7.85788] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.20915, 2.93058, -2.17811], root: [0, 2.16797, 0] },
        { node: { x: [-0.25233, -0.07064, -0.96506], y: [-0.25044, 0.96812, -0.00538], z: [0.93467, 0.24034, -0.26198], t: [1.55942, 0.83189, -8.24598] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.18498, 2.88502, -2.19608], root: [0, 2.16797, 0] },
        { node: { x: [-0.14252, -0.02092, -0.98957], y: [-0.1736, 0.98481, 0.00419], z: [0.97445, 0.17238, -0.14399], t: [1.64135, 1.26756, -8.46761] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.16028, 2.83925, -2.21279], root: [0, 2.16797, 0] },
        { node: { x: [-0.0593, 0.00924, -0.9982], y: [-0.07217, 0.9973, 0.01352], z: [0.99563, 0.07285, -0.05848], t: [1.66009, 1.64677, -8.53663] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.13507, 2.79329, -2.22822], root: [0, 2.16797, 0] },
        { node: { x: [-0.00622, 0.01111, -0.99992], y: [0.04471, 0.99894, 0.01083], z: [0.99898, -0.04463, -0.00671], t: [1.63247, 1.9278, -8.48049] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.10939, 2.74721, -2.24235], root: [0, 2.16797, 0] },
      ],
    },
    pistol: {
      stand: [
        { node: { x: [-0.0744, 0.01948, -0.99704], y: [-0.16335, 0.98607, 0.03145], z: [0.98376, 0.16521, -0.07019], t: [1.55321, 12.47896, -2.68726] }, spinelo: [0.00174, 11.53436, 0.00163], spinehi: [-0.00241, 13.80589, 0.04174], root: [0, 11.48438, 0] },
        { node: { x: [-0.13388, -0.03463, -0.99039], y: [-0.18437, 0.98281, -0.00944], z: [0.9737, 0.18134, -0.13797], t: [1.48838, 12.78317, -4.17981] }, spinelo: [0.00105, 11.42401, 0.00107], spinehi: [-0.00841, 13.69541, -0.04521], root: [0, 11.37402, 0] },
        { node: { x: [-0.11051, -0.06293, -0.99188], y: [-0.19207, 0.98053, -0.04081], z: [0.97514, 0.186, -0.12045], t: [1.47706, 13.48267, -5.59424] }, spinelo: [0.00035, 11.31366, 0.0005], spinehi: [-0.01888, 13.58141, -0.13514], root: [0, 11.26367, 0] },
        { node: { x: [-0.05409, -0.05607, -0.99696], y: [-0.16049, 0.98593, -0.04674], z: [0.98555, 0.15747, -0.06233], t: [1.39027, 14.56051, -6.83256] }, spinelo: [-0.00034, 11.20331, -0.00006], spinehi: [-0.02946, 13.46386, -0.22484], root: [0, 11.15332, 0] },
        { node: { x: [0.01459, -0.01849, -0.99972], y: [-0.07624, 0.9969, -0.01955], z: [0.99698, 0.07651, 0.01314], t: [1.21295, 15.92641, -7.74972] }, spinelo: [-0.00103, 11.09295, -0.00062], spinehi: [-0.04013, 13.34277, -0.31411], root: [0, 11.04297, 0] },
      ],
      crouch: [
        { node: { x: [-0.10663, 0.41866, -0.90186], y: [-0.14815, 0.89022, 0.43077], z: [0.9832, 0.17954, -0.0329], t: [1.30899, 8.13145, -6.81044] }, spinelo: [-0.00162, 5.67009, 0.02155], spinehi: [0.15529, 7.79651, -0.76281], root: [0, 5.625, 0] },
        { node: { x: [-0.14327, 0.33009, -0.93301], y: [-0.08785, 0.93478, 0.3442], z: [0.98578, 0.13128, -0.10493], t: [1.27777, 8.59041, -7.57078] }, spinelo: [-0.00162, 5.67009, 0.02155], spinehi: [0.21612, 7.7879, -0.7715], root: [0, 5.625, 0] },
        { node: { x: [-0.13406, 0.22692, -0.96464], y: [-0.06999, 0.96883, 0.23763], z: [0.9885, 0.09937, -0.11401], t: [1.45065, 9.04694, -8.2202] }, spinelo: [-0.00162, 5.67009, 0.02155], spinehi: [0.27241, 7.7783, -0.7796], root: [0, 5.625, 0] },
        { node: { x: [-0.09654, 0.12462, -0.9875], y: [-0.05431, 0.98999, 0.13024], z: [0.99385, 0.0662, -0.08881], t: [1.64374, 9.49753, -8.76706] }, spinelo: [-0.00162, 5.67009, 0.02155], spinehi: [0.32889, 7.76805, -0.78517], root: [0, 5.625, 0] },
        { node: { x: [-0.03694, 0.03277, -0.99878], y: [-0.02793, 0.99904, 0.03381], z: [0.99893, 0.02915, -0.03599], t: [1.82554, 9.92661, -9.19774] }, spinelo: [-0.00162, 5.67009, 0.02155], spinehi: [0.38538, 7.7572, -0.7882], root: [0, 5.625, 0] },
      ],
      prone: [
        { node: { x: [-0.40002, 0.07913, -0.91308], y: [-0.27101, 0.9415, 0.20032], z: [0.87552, 0.32759, -0.35517], t: [1.54177, 1.2781, -7.84201] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.20915, 2.93058, -2.17811], root: [0, 2.16797, 0] },
        { node: { x: [-0.312, 0.06929, -0.94755], y: [-0.23434, 0.96091, 0.14743], z: [0.92073, 0.26805, -0.28356], t: [1.4754, 1.25121, -8.74115] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.18402, 2.84551, -2.20881], root: [0, 2.16797, 0] },
        { node: { x: [-0.21002, 0.06217, -0.97572], y: [-0.17529, 0.97941, 0.10013], z: [0.96186, 0.19206, -0.1948], t: [1.39892, 1.35859, -9.5707] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.15615, 2.75993, -2.23585], root: [0, 2.16797, 0] },
        { node: { x: [-0.09807, 0.05323, -0.99376], y: [-0.08922, 0.99408, 0.06205], z: [0.99117, 0.09475, -0.09274], t: [1.33402, 1.59098, -10.29436] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.12563, 2.67415, -2.25911], root: [0, 2.16797, 0] },
        { node: { x: [0.01749, 0.03661, -0.99918], y: [0.02584, 0.99898, 0.03705], z: [0.99951, -0.02647, 0.01653], t: [1.30074, 1.92797, -10.87951] }, spinelo: [-0.0151, 2.17585, -0.04701], spinehi: [0.09258, 2.58846, -2.27852], root: [0, 2.16797, 0] },
      ],
    },
  },
  models: {
    "artillery_shell": { aim: null, fire: null },
    "grenade": { aim: null, fire: null },
    "HEgrenade": { aim: null, fire: null },
    "m4Acarbine_203": { aim: [-2.4896, 0.83376, 0], fire: [5.5104, 0.83376, 0] },
    "M203": { aim: null, fire: null },
    "mp5sd": { aim: [-3.30813, 0.70014, -0.00084], fire: [4.69187, 0.70014, -0.00084] },
    "flashbang": { aim: null, fire: null },
    "m4Acarbine": { aim: [-2.4896, 0.83376, 0], fire: [5.5104, 0.83376, 0] },
    "m4Acarbine_sd": { aim: [-0.21463, 0.83376, 0], fire: [7.78537, 0.83376, 0] },
    "ak47": { aim: [-2.09767, 0.64603, 0], fire: [5.90233, 0.64603, 0] },
    "a_mark23sd": { aim: [-5.54788, 0.5569, -0.00445], fire: [1.45212, 0.5569, -0.00445] },
    "baretta_m9": { aim: [-5.60412, 0.58309, 0], fire: [1.39588, 0.58309, 0] },
    "a_smoke_grenade": { aim: null, fire: null },
    "m16a2": { aim: [-1.28588, 0.79131, 0], fire: [6.71412, 0.79131, 0] },
    "aks74": { aim: [-1.35832, 0.69981, 0], fire: [6.64168, 0.69981, 0] },
    "c4": { aim: null, fire: null },
    "a_mark23": { aim: [-5.52774, 0.56467, -0.00445], fire: [1.47226, 0.56467, -0.00445] },
    "sig226": { aim: [-5.73349, 0.61417, 0], fire: [1.26651, 0.61417, 0] },
    "desert_eagle": { aim: [-4.91165, 0.6148, 0], fire: [2.08835, 0.6148, 0] },
    "glock18": { aim: [-5.55075, 0.40686, 0], fire: [1.61007, 0.37811, 0] },
    "hkp9s": { aim: [-3.53957, 0.46815, 0.00282], fire: [3.5147, 0.46815, 0] },
    "jackhammer": { aim: [-3.70959, 0.89369, -0.05], fire: [4.29041, 0.89369, 0] },
    "sig_commando": { aim: [-2.81929, 0.73918, 0], fire: [5.18071, 0.73918, 0] },
    "mp5": { aim: [-4.32996, 0.76534, -0.00084], fire: [3.67004, 0.76534, -0.00084] },
    "fnp90": { aim: [-4.36432, 0.72111, 0.00008], fire: [3.63568, 0.72111, 0.00008] },
    "uzi": { aim: [-4.59354, 0.72563, -0.00656], fire: [3.40646, 0.72563, -0.00656] },
    "m60e": { aim: [-0.84416, 1.08292, 0], fire: [7.15584, 1.08292, 0] },
    "stoner_m63a": { aim: [-0.03438, 0.91108, 0], fire: [7.96562, 0.91108, 0] },
    "claymore": { aim: null, fire: null },
    "fiftycal_box": { aim: null, fire: null },
    "barretm82A1": { aim: [2.467, 0.79361, 0], fire: [10.49505, 0.79361, 0] },
    "detonator": { aim: null, fire: null },
    "mcmillanM87": { aim: [1.15546, 0.89491, 0], fire: [9.15546, 0.89491, 0.00253] },
    "stoner_sr25": { aim: [-0.87788, 0.76513, 0], fire: [7.15016, 0.76513, 0] },
    "footbomb": { aim: null, fire: null },
    "fiveseven": { aim: [-5.52782, 0.59261, 0], fire: [1.57218, 0.19261, 0] },
    "m16_M203": { aim: [-1.28588, 0.79131, 0], fire: [6.71412, 0.79131, 0] },
    "m79": { aim: [-3.45724, 0.84805, -0.00084], fire: [4.54276, 0.84805, -0.00084] },
    "mglmk1": { aim: [-2.83493, 0.72627, -0.05], fire: [5.16507, 0.72627, 0] },
    "m14_gun": { aim: [-1.54988, 0.92087, 0], fire: [6.45012, 0.92087, 0] },
    "AT4": { aim: [-4.839, -0.0283, 0], fire: [3.83856, -0.0283, 0] },
    "remington870": { aim: [-0.59936, 1.09632, -0.05], fire: [5.71829, 1.03028, 0.05] },
    "spas12": { aim: [-0.51518, 0.55604, 0], fire: [6.05839, 0.62033, 0.05] },
    "RPGrenade": { aim: null, fire: null },
    "RPG7": { aim: [-3.123, 0.00529, -0.00685], fire: null },
    "AT4_Heat": { aim: null, fire: null },
    "remington700": { aim: [-0.03666, 0.87646, 0.00253], fire: [7.99138, 0.87646, 0.00253] },
    "PMN_mine": { aim: null, fire: null },
    "steyr_aug9": { aim: [-6.728, 0.62296, -0.00449], fire: [2.72769, 0.62296, -0.00506] },
    "Dragunov": { aim: [1.945, 0.37867, -0.00157], fire: [9.94546, 0.37867, -0.00157] },
    "ak105": { aim: [-1.35832, 0.69981, 0], fire: [6.64168, 0.69981, 0] },
    "M11_p228": { aim: [-5.60412, 0.58309, 0], fire: [1.39588, 0.58309, 0] },
    "SP10_gyuraz": { aim: [-5.60412, 0.58309, 0], fire: [1.39588, 0.58309, 0] },
    "BMMG_f2k": { aim: [-6.228, 0.62296, -0.00449], fire: [3.694, -0.10869, -0.00506] },
    "RA14_groza": { aim: [-4.32588, 0.0269, -0.00084], fire: [3.64297, 0.52852, -0.00008] },
    "hk5k": { aim: [-4.32996, 0.76534, -0.00084], fire: [2.59263, 0.92661, -0.00008] },
    "iw80a2": { aim: [-4.32588, 0.0269, -0.00084], fire: [3.64297, 0.52852, -0.00008] },
    "laser_designator": { aim: [-5.38151, 0.60218, -0.00445], fire: [1.61849, 0.60218, -0.00445] },
    "bleu_chem": { aim: null, fire: null },
  },
};

/**
 * LATER 1578 B: how far the table's lerp between two neighbouring rows stands from the posed skeleton's own point, units
 * [reading: a bound on the port's pose, measured by `test/weaponPoints.devdisc.test.ts` at the four midpoints, every
 * model the hand holds (the pistol's node a pistol's, the rifle's every other firearm's, by the kit table's classes), both
 * points, both hands, three stances]. `low` between the rows at 0 and 0.25 (measured 0.183, the M82A1A standing at
 * 0.125: the raise moves the pose fastest at its start), `high` from 0.25 to 1 (measured 0.073, the rifle prone) -- the
 * whole range the weapon line's pushes act in (the eased weight at least 0.5, D4:L454534, D4:L454389). A two-row lerp
 * (0 and 1 only) would miss by up to 0.99 u (the 9mm pistol standing at 0.375).
 */
export const WEAPON_POINTS_BLEND_ERROR_READING = Object.freeze({ low: 0.19, high: 0.08 });

function lerp3(a: Vec3, b: Vec3, f: number): Vec3 {
  const g = 1 - f;
  return [a[0] * g + b[0] * f, a[1] * g + b[1] * f, a[2] * g + b[2] * f];
}

/**
 * The row at `weight`: the table's own at one of its weights, else the straight lerp of the two rows around it (each
 * number; the frame lerped is not orthonormal); clamped to [0, 1] (a weight not over 0, NaN included, is the first row).
 */
export function poseRowAt(hand: PoseHand, stance: PoseStance, weight: number, table: WeaponPointsTable = WEAPON_POINTS_READING): PoseRow {
  const rows = table.poses[hand][stance], ws = table.weights;
  if (!(weight > ws[0]!)) return rows[0]!;
  const last = ws.length - 1;
  if (weight >= ws[last]!) return rows[last]!;
  let k = 0;
  while (ws[k + 1]! <= weight) k++;
  if (weight === ws[k]) return rows[k]!;
  const a = rows[k]!, b = rows[k + 1]!, f = (weight - ws[k]!) / (ws[k + 1]! - ws[k]!);
  return {
    node: { x: lerp3(a.node.x, b.node.x, f), y: lerp3(a.node.y, b.node.y, f), z: lerp3(a.node.z, b.node.z, f), t: lerp3(a.node.t, b.node.t, f) },
    spinelo: lerp3(a.spinelo, b.spinelo, f), spinehi: lerp3(a.spinehi, b.spinehi, f), root: lerp3(a.root, b.root, f),
  };
}

/** The aim twist's two pivots and the root's origin at `weight` (and `gait`), in the body frame (the rows' lerp). */
export function twistPivots(hand: PoseHand, stance: PoseStance, weight: number, gait: Gait | null = null, table: WeaponPointsTable = WEAPON_POINTS_READING, gaitTable: WeaponPointsGaitTable = WEAPON_POINTS_GAIT_READING): { spinelo: Vec3; spinehi: Vec3; root: Vec3 } {
  const r = rowFor(hand, stance, weight, gait, table, gaitTable);
  return { spinelo: r.spinelo, spinehi: r.spinehi, root: r.root };
}

/**
 * LATER 1578 B, THE GAIT: how far `gaitRowAt` stands from the walking skeleton's own point, units [reading: a bound on
 * the port's pose, measured by `test/weaponPoints.devdisc.test.ts` over every model the hand holds, both hands; research
 * 391 s13.8]: `phase` halfway between two stored phases, every row (measured 0.432; `phaseRaised` at W 0.5 and over,
 * 0.322; the M4A1 SD at W 1, 0.21), `stick` between the stand's rows at W 1 (0.210; the capture's 0.376 among them),
 * `weight` at 0.25 and 0.75 with sticks 0.4 and 1 (0.377; `weightRaised` at 0.75, 0.289). The worst each the M82A1A
 * (the longest lever) at a slow walk or the run, or the 9mm pistol. The cycle's mean (no phase) strays from the instant
 * pose by up to 3.0 u (2.0 raised; the M4A1 SD at W 1, 1.8: the crawl): not bounded, stated.
 */
export const WEAPON_POINTS_GAIT_ERROR_READING = Object.freeze({ phase: 0.44, phaseRaised: 0.33, stick: 0.22, weight: 0.38, weightRaised: 0.3 });

function lerpN(a: readonly number[], b: readonly number[], f: number): number[] {
  const g = 1 - f;
  return a.map((v, i) => v * g + b[i]! * f);
}

/**
 * A row's frame at `phase`, wrapped: the periodic Catmull-Rom curve through the stored phases (it passes through each);
 * or the mean of its cycle for null.
 */
function cycleAt(r: GaitRow, phase: number | null | undefined, k: number): number[] {
  if (phase === null || phase === undefined || !Number.isFinite(phase)) {
    const out = new Array<number>(12).fill(0);
    for (const f of r.frames) for (let i = 0; i < 12; i++) out[i]! += f[i]! / r.frames.length;
    return out;
  }
  const u = (((phase % 1) + 1) % 1) * k, j = Math.floor(u) % k, t = u - Math.floor(u);
  const p0 = r.frames[(j + k - 1) % k]!, p1 = r.frames[j]!, p2 = r.frames[(j + 1) % k]!, p3 = r.frames[(j + 2) % k]!;
  const t2 = t * t, t3 = t2 * t;
  return p1.map((v, i) => 0.5 * (2 * v + (-p0[i]! + p2[i]!) * t + (2 * p0[i]! - 5 * v + 4 * p2[i]! - p3[i]!) * t2 + (-p0[i]! + 3 * v - 3 * p2[i]! + p3[i]!) * t3));
}

interface GaitPart { f: number[]; lo: Vec3; hi: Vec3; root: Vec3 }

function partAt(r: GaitRow, phase: number | null | undefined, k: number): GaitPart {
  return { f: cycleAt(r, phase, k), lo: r.spinelo, hi: r.spinehi, root: r.root };
}

function mixPart(a: GaitPart, b: GaitPart, f: number): GaitPart {
  return { f: lerpN(a.f, b.f, f), lo: lerp3(a.lo, b.lo, f), hi: lerp3(a.hi, b.hi, f), root: lerp3(a.root, b.root, f) };
}

/** The rows by stick at `stick`: the nearest end outside them, else the lerp of the two around it. */
function atStick(rows: readonly GaitRow[], stick: number, phase: number | null | undefined, k: number): GaitPart {
  const m = Math.abs(stick);
  if (rows.length === 1 || !(m > rows[0]!.stick)) return partAt(rows[0]!, phase, k);
  const last = rows.length - 1;
  if (m >= rows[last]!.stick) return partAt(rows[last]!, phase, k);
  let i = 0;
  while (rows[i + 1]!.stick <= m) i++;
  if (m === rows[i]!.stick) return partAt(rows[i]!, phase, k);
  return mixPart(partAt(rows[i]!, phase, k), partAt(rows[i + 1]!, phase, k), (m - rows[i]!.stick) / (rows[i + 1]!.stick - rows[i]!.stick));
}

/**
 * THE GAIT's row for `hand` up at `weight`, moving in `stance` at `gait`: the stored cycles through the weights' Lagrange
 * polynomial (clamped to [0, 1]; it passes through each stored weight), the straight lerp between the two sticks around
 * the stick, and each cycle at the phase (`cycleAt`) or its mean, as a `PoseRow` (its pivots and root the cycles' means).
 * The clip is the straight-ahead gait's whatever the direction (`WEAPON_POINTS_GAIT_READING`).
 */
export function gaitRowAt(hand: PoseHand, stance: PoseStance, weight: number, gait: Gait, table: WeaponPointsGaitTable = WEAPON_POINTS_GAIT_READING): PoseRow {
  const ws = table.weights, byW = table.gaits[hand][stance], k = table.phases;
  const w = !(weight > ws[0]!) ? ws[0]! : Math.min(weight, ws[ws.length - 1]!);
  let acc: GaitPart | null = null;
  for (let i = 0; i < ws.length; i++) {
    let l = 1;
    for (let j = 0; j < ws.length; j++) if (j !== i) l *= (w - ws[j]!) / (ws[i]! - ws[j]!);
    if (l === 0) continue;
    const p = atStick(byW[i]!, gait.stick, gait.phase, k);
    acc = acc === null ? scalePart(p, l) : addPart(acc, scalePart(p, l));
  }
  const p = acc!;
  return { node: frameOf(p.f), spinelo: p.lo, spinehi: p.hi, root: p.root };
}

function scalePart(a: GaitPart, l: number): GaitPart {
  const s3 = (v: Vec3): Vec3 => [v[0] * l, v[1] * l, v[2] * l];
  return { f: a.f.map((v) => v * l), lo: s3(a.lo), hi: s3(a.hi), root: s3(a.root) };
}

function addPart(a: GaitPart, b: GaitPart): GaitPart {
  const a3 = (u: Vec3, v: Vec3): Vec3 => [u[0] + v[0], u[1] + v[1], u[2] + v[2]];
  return { f: a.f.map((v, i) => v + b.f[i]!), lo: a3(a.lo, b.lo), hi: a3(a.hi, b.hi), root: a3(a.root, b.root) };
}

/** The row a body takes: the gait's while `gait` moves it past `GAIT_STILL_STICK`, else the still table's. */
function rowFor(hand: PoseHand, stance: PoseStance, weight: number, gait: Gait | null, table: WeaponPointsTable, gaitTable: WeaponPointsGaitTable): PoseRow {
  return gait && Math.abs(gait.stick) > GAIT_STILL_STICK ? gaitRowAt(hand, stance, weight, gait, gaitTable) : poseRowAt(hand, stance, weight, table);
}

const byLowerName = new WeakMap<WeaponPointsTable, Map<string, ModelPoints>>();

/** A model's own two points by its name, case aside (a kit's `ModelName` and the graph's spelling differ: `IW80A2`). */
export function modelPointsOf(model: string, table: WeaponPointsTable = WEAPON_POINTS_READING): ModelPoints | null {
  let map = byLowerName.get(table);
  if (!map) {
    map = new Map(Object.entries(table.models).map(([n, p]) => [n.toLowerCase(), p]));
    byLowerName.set(table, map);
  }
  return map.get(model.toLowerCase()) ?? null;
}

function through(n: NodeFrame, p: Vec3 | null): Vec3 | null {
  if (!p) return null;
  return [
    n.x[0] * p[0] + n.y[0] * p[1] + n.z[0] * p[2] + n.t[0],
    n.x[1] * p[0] + n.y[1] * p[1] + n.z[1] * p[2] + n.t[1],
    n.x[2] * p[0] + n.y[2] * p[1] + n.z[2] * p[2] + n.t[2],
  ];
}

/**
 * The held `model`'s `aimpoint` and `firepoint` in the BODY frame (x right, y up, z behind; from the feet), `hand` up at
 * the eased raise `weight` in `stance`, untwisted; null when the table holds no such model, a point null where the model
 * names none.
 */
export function weaponPointsBody(hand: PoseHand, stance: PoseStance, weight: number, model: string, gait: Gait | null = null, table: WeaponPointsTable = WEAPON_POINTS_READING, gaitTable: WeaponPointsGaitTable = WEAPON_POINTS_GAIT_READING): ModelPoints | null {
  const m = modelPointsOf(model, table);
  if (!m) return null;
  const n = rowFor(hand, stance, weight, gait, table, gaitTable).node;
  return { aim: through(n, m.aim), fire: through(n, m.fire) };
}

/** A body-frame vector in world axes at `yawDeg` (`./play` `actorToWorld` with the feet at the origin). */
export function toWorldAxes(yawDeg: number, v: Vec3): Vec3 {
  const r = (yawDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** `toWorldAxes` undone: a world-axes offset (a logged `+0x14a0` / `+0x14b0`) in the body frame at `yawDeg`. */
export function fromWorldAxes(yawDeg: number, v: Vec3): Vec3 {
  const r = (yawDeg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c];
}

/**
 * LATER 1578 B: the held `model`'s `aimpoint` and `firepoint` as the original caches them (`+0x14a0`, `+0x14b0`): offsets
 * from the feet in WORLD axes, the body at `yawDeg`, `hand` up at the eased raise `weight` in `stance` -- untwisted (the
 * caller lays the aim twist about `twistPivots`). Null when the table holds no such model; a point null where the model
 * names none (the RPG-7's firepoint).
 */
export function weaponPoints(hand: PoseHand, stance: PoseStance, weight: number, model: string, yawDeg: number, gait: Gait | null = null, table: WeaponPointsTable = WEAPON_POINTS_READING, gaitTable: WeaponPointsGaitTable = WEAPON_POINTS_GAIT_READING): ModelPoints | null {
  const b = weaponPointsBody(hand, stance, weight, model, gait, table, gaitTable);
  if (!b) return null;
  return { aim: b.aim ? toWorldAxes(yawDeg, b.aim) : null, fire: b.fire ? toWorldAxes(yawDeg, b.fire) : null };
}
