import { describe, expect, it } from 'vitest';
import * as hostageAi from '../src/hostageAi';
import { AI_STACK_MASKS_READING, ESCORTEE_UNIT, HOSTAGE_SHOT_COUNTER_READING, HostageAi, type AiSignal } from '../src/hostageAi';
import { hold, type OrderedHostage } from '../src/hostageOrders';

/**
 * r0004's CAiSRescued CanPushAiState (OT.R97; reading, pending review; research 199 s13): r0004 replaces the vtable
 * slot +0x1c of CAiSRescued (r0001 vt 0x00669260, r0004 vt 0x00668be0; the atlas row `vtable:r0001:0x00669260`) with
 * `FUN_0055e8a0` (D4:L461366-461371), yes only when the online byte `DAT_0045d481` is zero -- so online, 0x11 on top
 * refuses every push. The gate `FUN_005fd4b0` (D4:L548153-548217) asks that slot last (D4:L548212), after its own
 * early yes for 0x12 (D4:L548165-548166); the push `FUN_005fd3e0` (D4:L548096-548108) and the replace `FUN_005fd380`
 * (D4:L548079-548091) both go through it. r0001's slot was `FUN_00555390`, `return 1` (199 s1, s12.2): superseded.
 */

const bits = (m: number) => [...Array(32).keys()].filter((b) => ((m >>> b) & 1) === 1);

/** A fresh hostage rescued: [0x11] alone (the rescue's Replace over 0x17). */
function rescuedAlone(signals?: [number, AiSignal][]): HostageAi {
  const ai = new HostageAi({ id: 240, random: () => 0.5, signal: signals ? (s, sig) => signals.push([s.id, sig]) : undefined });
  expect(ai.rescue(1)).toBe(true);
  expect(ai.stack.ids).toEqual([0x11]);
  return ai;
}

/** A hostage rescued while following: [0x11, 0x17] (the Replace took 9). */
function rescuedOverHostage(): HostageAi {
  const ai = new HostageAi({ id: 241, random: () => 0.5 });
  expect(ai.follow(3)).toBe(true);
  expect(ai.rescue(3)).toBe(true);
  expect(ai.stack.ids).toEqual([0x11, 0x17]);
  return ai;
}

describe('r0004: a rescued hostage (0x11 on top) refuses every push online (FUN_0055e8a0 D4:L461366-461371)', () => {
  it('names the reading: CAiSRescued answers no online (RESCUED_PUSH_ONLINE_R0004_READING)', () => {
    expect((hostageAi as Record<string, unknown>).RESCUED_PUSH_ONLINE_R0004_READING).toBe(false);
  });

  it("every id 0x11's own mask admits is refused, with the mask skipped too (flag 2); 0x12 keeps the gate's early yes (D4:L548165-548166)", () => {
    const admitted = bits(AI_STACK_MASKS_READING[0x11]);
    expect(admitted).toEqual([1, 2, 6, 7, 11, 14, 18, 19, 24, 27, 28]);
    for (const ai of [rescuedAlone(), rescuedOverHostage()]) {
      for (const id of admitted) {
        if (id === 0x12) continue;
        expect(ai.stack.canPush(id), `canPush(0x${id.toString(16)})`).toBe(false);
        expect(ai.stack.canPush(id, 2), `canPush(0x${id.toString(16)}, 2)`).toBe(false);
      }
      expect(ai.stack.canPush(0x12)).toBe(true);
    }
  });

  it('the push and the replace both ask the slot: neither moves the stack nor signals 0x11 (FUN_005fd3e0, FUN_005fd380 -> FUN_005fd4b0)', () => {
    const signals: [number, AiSignal][] = [];
    const ai = rescuedAlone(signals);
    signals.length = 0;
    for (const id of [2, 0x13, 0x1b, 0x1c] as const) {
      expect(ai.stack.push(id)).toBe(false);
      expect(ai.stack.replace(id)).toBe(false);
    }
    expect(ai.stack.ids).toEqual([0x11]);
    expect(signals).toEqual([]);
  });

  it("HOLD on a lone 0x11: ClearStack(0), 0x17 refused, no 6 to unwind to, the Replace by 2 refused (D4:L491268-491313) -- 0x11 stays; YES and the escortee unit still follow (D4:L491323-491339)", () => {
    const ai = rescuedAlone();
    expect(ai.hold(7)).toBeNull();
    expect(ai.stack.ids).toEqual([0x11]);
    const h: OrderedHostage = { id: 242, ai: rescuedAlone(), leader: null, lastLeader: null };
    h.ai.unit = 5;
    const out = hold(h, 7);
    expect(out).toEqual({ yes: true, top: 0x11, unit: ESCORTEE_UNIT });
    expect(h.ai.stack.ids).toEqual([0x11]);
  });

  it("HOLD on a hostage rescued WHILE FOLLOWING ([0x11, 0x17]): 0x17 on the stack skips the gate (r0004 FUN_0055ac20 D4:L459222-459226) and is unwound to (D4:L459241), so 0x11 comes off as at r0001 -- a pin, unchanged by this reading", () => {
    // Not the lone 0x11's case: the present-mask bit of 0x17 (+0x42c & 0x800000) answers before CanPushAiState is ever
    // asked, in both builds (r0001 `FUN_00555900` D:L420232-420253). The port: `enterHostage`'s `stack.has(0x17)`.
    const ai = rescuedOverHostage();
    expect(ai.hold(7)).toBe(0x17);
    expect(ai.stack.ids).toEqual([0x17]);
    expect(ai.stack.top!.owner).toBe(7);
    expect(ai.stack.top!.sub).toBe(2);
  });

  it('the shot reaction: the 0x13 push refused, the alert 3 and the counter zeroed (D4:L473763-473778)', () => {
    const ai = rescuedAlone();
    ai.shotCounter = HOSTAGE_SHOT_COUNTER_READING.push + 1;
    ai.controllerUpdate();
    expect(ai.stack.ids).toEqual([0x11]);
    expect([ai.alert, ai.shotCounter]).toEqual([3, 0]);
  });

  it('the flashbang cower: the 0x1c push refused after the coin, nothing else (D4:L474613-474614, D4:L474669-474670)', () => {
    let draws = 0;
    const ai = new HostageAi({ id: 243, random: () => { draws++; return 0.5; } });
    expect(ai.rescue(1)).toBe(true);
    const before = draws;
    expect(ai.cower()).toBe(false);
    expect(draws).toBe(before + 1);
    expect(ai.cowerSerial).toBe(0);
    expect(ai.stack.ids).toEqual([0x11]);
  });

  it("the danger scan: the gate refuses 0x1b (D4:L525127-525128), so the flight never starts", () => {
    const ai = rescuedAlone();
    expect(ai.canFlee).toBe(false);
    expect(ai.flee(9)).toBe(false);
    expect(ai.stack.ids).toEqual([0x11]);
  });
});
