/**
 * The order trace (`escortHarness.ts`'s `orders` op; a test instrument, product track): on a room, every `hostageOrder`
 * it is sent (`text`), every order its extraction judges and the result (`extraction.order`), every refusal it tallies
 * (`dropped`) -- recorded beside the call, the call itself made with exactly the arguments it was given and its result
 * returned unchanged, so the room behaves as without it. Installed once a room; a room torn down takes it with it.
 */
export interface OrderTrace { sent: unknown[]; judged: unknown[]; dropped: unknown[] }

const CAP = 50;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function installOrderTrace(r: any): OrderTrace {
  if (r.__orderTrace) return r.__orderTrace as OrderTrace;
  const t: OrderTrace = { sent: [], judged: [], dropped: [] };
  r.__orderTrace = t;
  const text = r.text.bind(r);
  r.text = (...a: unknown[]) => {
    const [id, raw] = a as [number, { type?: string; hostage?: number; cmd?: number; seq?: number } | undefined];
    if (raw?.type === 'hostageOrder' && t.sent.length < CAP) t.sent.push({ tick: r.tick, id, hostage: raw.hostage, cmd: raw.cmd, seq: raw.seq });
    return text(...a);
  };
  const dropped = r.dropped.bind(r);
  // Every argument through: `Room.dropped(kind, why, p?, logOnly = false, seq?)` (item 7's review F1).
  r.dropped = (...a: unknown[]) => {
    const [kind, why, , logOnly] = a as [string, string, unknown, boolean | undefined];
    if (t.dropped.length < CAP) t.dropped.push({ tick: r.tick, kind, why, ...(logOnly ? { logOnly: true } : {}) });
    return dropped(...a);
  };
  if (r.extraction) {
    const order = r.extraction.order.bind(r.extraction);
    r.extraction.order = (...a: unknown[]) => {
      const res = order(...a);
      const [id, ev] = a as [number, { hostage: number; cmd: number }];
      if (t.judged.length < CAP) t.judged.push({ tick: r.tick, id, hostage: ev?.hostage, cmd: ev?.cmd, res });
      return res;
    };
  }
  return t;
}

/**
 * The walk's fall recorder as read back off the SEAL's page (`escortWalk.spec.ts`'s `__ew`): the frames, the last error and
 * the count of frames that threw (`-1` where the read itself failed). `fallThroughs` over no frames finds no fall, so a
 * walk whose recorder failed or recorded nothing has no fall evidence at all (the escort3 second reader's finding 2): this
 * names the fault, null only for an error-free, non-empty recording. A test instrument's check; the game is not touched.
 */
export interface WalkRecording { rec: readonly unknown[]; err: string | null; errs: number }

export function recordingFault(got: WalkRecording): string | null {
  if (got.errs < 0) return `the recorder could not be read (${got.err ?? 'no error given'})`;
  if (got.errs > 0 || got.err !== null) return `the recorder threw on ${got.errs} frame(s) (last: ${got.err ?? 'none given'})`;
  if (got.rec.length === 0) return 'the recorder holds no frames: no fall evidence';
  return null;
}
