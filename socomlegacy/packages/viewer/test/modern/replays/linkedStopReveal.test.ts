// @vitest-environment jsdom
// C98-1 (batch B5a; a browser adaptation, product track: the replay viewer, nothing of a live match). At a linked clip's
// stop -- a once range paused at its exclusive Out -- the real ReplayClient holds the world at Out - 1 and keeps Out's
// records for Resume (`restorePlayback`, `advance`). The round card and the HUD over that world read the same tick, so
// neither tells a result the world has not been told. Generated records only; nothing of the disc.
import { afterEach, describe, expect, it } from 'vitest';
import type { ReplayRecord } from '../../../../match/src/replay/format';
import type { ServerEvent } from '../../../src/net/protocol';
import { ReplayClient } from '../../../src/replay/replayClient';
import { mountRoundCard, type RoundCard } from '../../../src/modern/replays/roundCard';
import { mountReplayHud, type ReplayHud } from '../../../src/modern/replays/hud';
import { ALPHA, BRAVO, body, eventRecord, header, roundOverRecord, roundStartRecord } from '../../replayFixture';

const HZ = 30;
const OUT = 300;

/** Round 1 from tick 10; at OUT a kill and the round's end in the same tick; a snapshot every 2 ticks to 400. */
function recording(): ReplayRecord[] {
  const h = header({ tickHz: HZ, snapshotHz: HZ / 2 });
  const out: ReplayRecord[] = [{ kind: 'header', header: h }];
  for (let tick = 0; tick <= 400; tick++) {
    if (tick === 0) out.push({ kind: 'players', tick, players: [ALPHA, BRAVO] });
    if (tick === 10) out.push(roundStartRecord(tick, 1));
    if (tick === OUT) {
      out.push(eventRecord(tick, { type: 'kill', killer: ALPHA.id, victim: BRAVO.id, weapon: 'M4A1', how: 'weapon', clip: null }));
      out.push(roundOverRecord(tick, 1));
    }
    if (tick % 2 === 0) out.push({ kind: 'snap', tick, bodies: [body(1, tick), body(2, -tick)] });
  }
  out.push({ kind: 'end', tick: 400, reason: 'closed' });
  return out;
}

let card: RoundCard | null = null;
let hud: ReplayHud | null = null;
afterEach(() => { card?.dispose(); card = null; hud?.dispose(); hud = null; document.body.replaceChildren(); });

async function atLinkedStop() {
  let wall = 0;
  const records = recording();
  const client = new ReplayClient(Promise.resolve({ header: records[0]!.kind === 'header' ? records[0]!.header : header(), records, truncated: false }),
    { map: 'MP2', name: 'Watcher', now: () => wall });
  await client.ready;
  const told: ServerEvent['type'][] = [];
  client.on((e) => { told.push(e.type); });
  client.beginPlayback({ start: 200, end: OUT, once: true });
  client.advance();
  wall += ((OUT - 200 + 5) * 1000) / HZ;                       // past Out: the clip stops there
  client.advance();
  return { client, told };
}

describe('C98-1: the round card and the HUD at a linked stop whose Out is a round end', () => {
  it('the world is held before Out: the stop is paused at Out and its roundOver and kill wait for Resume', async () => {
    const { client, told } = await atLinkedStop();
    expect([client.playing(), client.serverTick()]).toEqual([false, OUT]);
    expect(told).not.toContain('roundOver');
    expect(told).not.toContain('kill');
  });

  it('the card shows no result before Resume, and the round end after it', async () => {
    const { client, told } = await atLinkedStop();
    const host = document.createElement('div');
    document.body.append(host);
    card = mountRoundCard(host, client, { persona: () => null });
    card.render();
    expect(card.shown()).toBeNull();
    client.toggle();                                            // Resume: Out's records are told now
    client.advance();
    expect(told).toContain('roundOver');
    card.render();
    expect(card.shown()?.over).toBe(OUT);
  });

  it('the HUD shows the score and kill feed of the held world before Resume, and the round end after it', async () => {
    const { client } = await atLinkedStop();
    const host = document.createElement('div');
    document.body.append(host);
    hud = mountReplayHud(host, client);
    hud.render();
    const seal = (): string | null => host.querySelector('[data-score="seal"]')!.textContent;
    expect(seal()).toBe('0');
    expect(host.querySelectorAll('[data-kill]')).toHaveLength(0);
    client.toggle();
    client.advance();
    hud.render();
    expect(seal()).toBe('1');
    expect(host.querySelectorAll('[data-kill]')).toHaveLength(1);
  });
});
