import { describe, expect, it } from 'vitest';
import { Group, PerspectiveCamera } from 'three';
import { Zar } from '@s2u/archive';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { simSkeletonsFromBytes } from '../src/simMap';
import { HIT_POSE_CLIPS, HitPoser } from '../src/net/hitPose';
import { PART } from '../src/net/damage';
import type { BoneBox } from '../src/net/hitVolumes';
import { snapshotOf } from '../src/net/body';
import { BodyFlag, type BodyState } from '../src/net/protocol';
import { animSetOf } from '../src/locomotion';
import { Play, type PlayBody, type PlayBodyView } from '../src/play';

/**
 * A player's report (2026-12-13, a local bot game on `main` 0d13ef0792, with a screen recording): point blank, the
 * reticle's centre on a bot's head, 57 of 58 rounds struck nothing. The room's recording of that game (game 643, round
 * 4) says each round passed about 2.5-3 u over the head and climbed about 19 deg into the sky: the page had aimed the
 * round at a head (`./remotePlayers` `aimDistance` on the copy's drawn body, `Play.drawnBody`) the room's poser
 * (`./net/hitPose` `HitPoser`) did not hold there.
 *
 * The bot's body as the room sent it (the recording's snapshot at tick 18172, the id and feet aside): standing, still,
 * its look pitched 60 deg up -- the ramp's shooters aim at the sky, `tools/loadtest` -- `BodyFlag.Alive` only (no
 * `Raised`: the ramp's bots never raise). Its copy on the shooter's page is the page's own `Play`, fed the snapshot as
 * `RemotePlayers` feeds it (`snapshotOf`, the weapon input `raised` from the snapshot); the room's pose is a
 * `HitPoser` made as `room.ts` `hitPose` makes a player's (its side's anim set, the hands), stepped on the same body.
 *
 * The suspect is named in `HIT_POSE_LAYERS_READING`'s note: the poser leaves `MoverSnapshot.aimWeight` absent, so the
 * animator twists the spine to the pitch at `AIM_WEIGHT_PLACEHOLDER` 1 always, where the page passes its raise's weight
 * (`play.ts` `frame`: "the same weight scales the aim's twist and lets the head look run when 0", `FUN_0057a330`
 * D:L439152-439193). A lowered body pitched far up is where the two part most.
 *
 * Unit-test evidence over the fixture disc's MP2, `MOTION_P.ZAR` and `READERC.ZAR`; nothing measured on the original.
 */

const MP2 = fixture('RUN/MP2.ZDB'), PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const HAVE = !!(MP2 && PACK && READERC);
/** How far apart the two heads may stand (box centre, body frame, units): a tenth of a head's height or so. */
const HEAD_TOLERANCE = 0.25;
const DT = 1 / 30;

/** The bot's body from the recording (game 643, tick 18172), at the origin facing its yaw. */
const bot = (over: Partial<BodyState> = {}): BodyState => ({
  id: 2, feet: [0, 0, 0], yaw: 166.7669677734375, pitch: 60, vx: 0, vy: 0, vz: 0, flags: BodyFlag.Alive, stance: 0,
  landing: 0, ground: 0, weapon: 57, slot: 0, stickSnaps: 0, jumps: 0, groundForward: 0, groundRight: 0, groundCls: -1,
  action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1, overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0,
  ...({ view: 0, clock: 8, swayX: 0, swayY: 0, hand: 0 } as object),
  ...over,
} as BodyState);

/** A box's centre in the body frame, through its bone's matrix. */
const centre = (b: BoneBox): [number, number, number] => {
  const p = [0, 1, 2].map((k) => (b.box[k]! + b.box[3 + k]!) / 2), w = b.w;
  return [0, 1, 2].map((r) => p[0]! * w[r]! + p[1]! * w[4 + r]! + p[2]! * w[8 + r]! + w[12 + r]!) as [number, number, number];
};
const headOf = (boxes: readonly BoneBox[]): [number, number, number] => {
  const heads = boxes.filter((b) => b.part === PART.HEAD);
  expect(heads.length).toBeGreaterThan(0);
  const cs = heads.map(centre);
  return [0, 1, 2].map((k) => cs.reduce((s, c) => s + c[k]!, 0) / cs.length) as [number, number, number];
};

describe.skipIf(!HAVE)(`a bot's head: the room's hit pose against the shooter's page's copy${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const names = new Set(HAVE ? Zar.parse(PACK!).root.children.map((k) => k.name) : []);
  const clips = HAVE ? clipsFromPack(PACK!, HIT_POSE_CLIPS.filter((n) => names.has(n))) : [];
  const table = HAVE ? motionTableFromArchive(READERC!) : null;
  const terrorist = HAVE ? simSkeletonsFromBytes(MP2!, READERC!, PACK!).terrorist[0]! : null;

  /** The head both sides pose for `body` after `ticks` room ticks: the room's `HitPoser`, the page's `Play` copy. */
  function heads(body: BodyState, ticks = 90): { room: [number, number, number]; page: [number, number, number] } {
    const sk = terrorist!.skeleton;
    const poser = new HitPoser(sk, { clips, table }, 1, animSetOf('terrorist'), true);
    const play = new Play();
    const view: PlayBodyView = {
      group: new Group(), setVisible: () => {}, setPose: () => {}, place: () => {},
      addProp: () => new Group(), setGearVisible: () => false,
    } as unknown as PlayBodyView;
    const loaded: PlayBody = {
      model: terrorist!.model, carries: [], fittings: [],
      parts: sk.parts.map((p) => ({ name: p.name, parent: p.parent, bindLocal: Array.from(p.bindLocal), bbox: Array.from(p.bbox) })),
    } as unknown as PlayBody;
    play.setBody(view, loaded);
    play.setFlyToggle(true);
    play.setAnimSet(animSetOf('terrorist'));
    play.setClips({ clips, table: [...table!] });
    let snap = snapshotOf(body);
    play.setWeaponInput(() => ({ trigger: snap.trigger, aiming: snap.aiming, raised: snap.raised }));
    const walk = { snapshot: () => snap, view: () => 'third' as const };
    const camera = new PerspectiveCamera();
    let stamp = 0;
    for (let i = 0; i < ticks; i++) {
      poser.stepBody(DT, body, null);
      stamp = poser.keep();
      snap = snapshotOf(body);
      play.frame(DT, walk as never, camera, DT);
    }
    const room = poser.boxesAt(stamp), page = play.drawnBody()?.boxes ?? null;
    expect(room).not.toBeNull();
    expect(page).not.toBeNull();
    return { room: headOf(room!), page: headOf(page!) };
  }
  const apart = (h: { room: number[]; page: number[] }): number => Math.hypot(...h.room.map((v, k) => v - h.page[k]!));
  const say = (what: string, h: { room: number[]; page: number[] }): void => {
    console.info(`${what}: room head [${h.room.map((v) => v.toFixed(2)).join(', ')}] page head [${h.page.map((v) => v.toFixed(2)).join(', ')}] apart ${apart(h).toFixed(2)} u`);
  };

  it(`control: the bot looking level, rifle down -- the two heads within ${HEAD_TOLERANCE} u`, () => {
    const h = heads(bot({ pitch: 0 }));
    say('level, lowered', h);
    expect(apart(h)).toBeLessThan(HEAD_TOLERANCE);
  });

  it(`the reported bot: looking 60 deg up, rifle down, standing still -- the two heads within ${HEAD_TOLERANCE} u`, () => {
    const h = heads(bot());
    say('pitched 60 up, lowered', h);
    expect(apart(h)).toBeLessThan(HEAD_TOLERANCE);
  });

  it(`the same bot firing (BodyFlag.Trigger, as in 21 of the missed rounds) -- the two heads within ${HEAD_TOLERANCE} u`, () => {
    const h = heads(bot({ flags: BodyFlag.Alive | BodyFlag.Trigger }));
    say('pitched 60 up, trigger held', h);
    expect(apart(h)).toBeLessThan(HEAD_TOLERANCE);
  });

  it(`a player raised and pitched 60 deg up (BodyFlag.Raised) -- the two heads within ${HEAD_TOLERANCE} u (the poser's placeholder 1 is the page's weight there)`, () => {
    const h = heads(bot({ flags: BodyFlag.Alive | BodyFlag.Raised }));
    say('pitched 60 up, raised', h);
    expect(apart(h)).toBeLessThan(HEAD_TOLERANCE);
  });
});
