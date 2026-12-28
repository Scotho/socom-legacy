import { expect, it } from 'vitest';
import { GrenadeThrower } from '../src/grenade';
import { GRENADE_TRACE_MODES, grenadeCoreTrace, grenadeTraceSummary } from './helpers/grenadeCoreTrace';

// Captured against d78be426a6, before grenade.ts changes; `hold` re-captured at the merge of main 009b7cb2ab from
// main's own unsplit GrenadeThrower through this harness (the other five were unchanged by main). Synthetic
// code-behavior evidence only; these traces do not establish console parity.
const GRENADE_BASELINE = {
  // LANE-KILL B-06 re-pin (the latch, THROW_AIM_ORIGIN_LATCH_READING; the pin was 4f58535c...): the branch's base trace
  // hashes 87fcc769..., so the old pin was likely red since c5629fb494 (the review of 4e26b9ad0e, finding 1). The re-pin
  // absorbs two moves: the bare sine's replacement by the body's aim vector, and the origin 8.808 up + 0.453 ahead ->
  // the standing select's 13.11. All three throws' sines moved (the first 0.1058 -> -0.0370), with their launches, arcs
  // and landings; the event and state counts unchanged, one bounce lands before the third throwStart instead of after.
  // Unmoved by the fold of that review (the latch at each change of the held item); the other five pins unmoved too.
  // LATER 1407 re-pin (was 19fc9733...): the script's `giveBack('M67', 3)` (`refund-exact-slot`) comes 90 frames after its
  // throw, the copy still flying -- it is now retired (`takeBackThrown`: the oldest untagged own copy of a refused hand
  // throw). With that retire switched off the trace gives 19fc9733... again, so the move is that alone.
  // LATER 1302 re-pin (was cc24d612...): the hold's first two game frames add no power (THROW_POWER_DEAD_FRAMES_READING,
  // `stepHeldThrowPower`; the constant's own note in scene `projectile.ts` holds its evidence: a capture reading, one of the
  // two frames read at the code), so each throw leaves with less power.
  // With THROW_POWER_DEAD_FRAMES_READING set to 0, or with 727a7dcfe0's projectile.ts and grenadeCore.ts, the trace gives
  // cc24d612... again, so the move is that alone.
  hold: '0fe78712811af251b83e81abe7f11ce9b9ce2ed4425392204ed9afd993e5dbfe',
  // HS-049 re-pin of the three below (were 1f8d6d41..., f558e80f..., 4275db9a...): the script lays four rounds at tick 0 and all
  // four burst on its floor; one number of one round moves. In the original a burst smoke stands two game frames, its removal
  // timer with it (states 3 -> 4 -> 5 -> 6: r0004 `FUN_003ec740` D4:L346216-346226, `FUN_003ec150` D4:L345899-345913;
  // BURST_STILL_FRAMES_READING). With `fliesOnAfterBurst` false for every round (scene `projectile.ts`) the traces give the three
  // old values again, so the move is that alone; the calls, the events and every other state are equal, the smoke being at rest
  // before it bursts. A smoke that falls after its burst is `smokeFalls.test.ts`'s, not this script's.
  // fallback: the AN-M8, burst at tick 181, keeps `removal` 36.9969 from tick 183 (was 36.9636), then runs two frames later.
  fallback: '2b91b9e012a3716cd9fab62bb60ba950c83f1e95c85530f21dcc5df16d544677',
  // effects: the same AN-M8, the same `removal` from tick 183; its effect is played at the same call and place.
  effects: '6fbc4e5586a37502093321b73e99b5e8b260624a31e4ceb8b33fc82f3b4978fe',
  // effect-fallback: the same AN-M8, the same `removal` from tick 183; the refused effect and its stand-in puffs are unmoved.
  'effect-fallback': 'dc3a14a433be1a77d6c84a267a8b75eecb61fa87e93a63575611e051109ca52f',
  // XBOX-INTEGRATE re-pin: was 961459b5..., #835's base. agent/next's own C4 and blast rules moved since (LATER 1139's hip
  // gate, C4-GLASS, LATER 1087 (b) and 1252's one-sided scene blast line): with the base's sceneHealth.ts and equipment.ts
  // the trace gives 961459b5... again, so the change is theirs, not the extraction's.
  charges: '23ef50f8fa6c1cc78a0d76cad226f27fc73504692b732e7f6c67f50c1ff8e810',
  hydrate: '54fffa5c4bbeb223cf8dcbe6a351a7ef280d5b82d5841f956b6e8c3c96f587f0',
};
it.each(GRENADE_TRACE_MODES)('preserves the pre-extraction grenade state/event/callback trace: %s', mode => {
  const trace = grenadeCoreTrace((source, random) => new GrenadeThrower(source, undefined, random), mode);
  const summary = grenadeTraceSummary(trace);
  expect(summary.digest).toBe(GRENADE_BASELINE[mode]);
  expect(trace.states.length).toBeGreaterThan(20);
  if (mode === 'hold') expect(summary.events.throw).toBeGreaterThan(0);
  // XBOX-INTEGRATE: 2 under agent/next's C4 rules (the script's C4 plant is refused; 3 with the base's equipment.ts).
  else if (mode === 'charges') expect(summary.events.place).toBe(2);
  else if (mode === 'hydrate') expect(summary.events.remoteRelease).toBeGreaterThan(0);
  else expect(summary.events.explode).toBe(4);
});
