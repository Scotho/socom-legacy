import { describe, expect, it } from 'vitest';
import { Button, PROTOCOL_VERSION, simClipsFromBytes, type ServerEvent, type SimClips } from '../../viewer/src/sim';
import { CLIMB_TAKE_BIT } from '../../viewer/src/net/codec';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Room, type Conn } from '../src/room';
import { ladderPolys, roomPagePair, simMap } from './helpers/roomPagePair';

/**
 * R4-LADDER head 2's review F2 and the main controller's ruling (2026-12-15): head 2 is a PROTOCOL 23 change. A page and
 * a room built on two sides of it disagree at every ladder -- an older page mounts on its press while this room waits for
 * a take it never sends; this page waits for a `climbOk` an older room never sends -- and the only thing that keeps the
 * two apart is the number each says at the hello. So head 2 lands only in the same landing step as `agent/proto23`
 * (PROTOCOL_VERSION 23), with no deploy, test box or preview built from a tree that has one and not the other (the
 * landing order's condition; research 391 s2.9). What a test can hold of it: this room, at whatever number this tree
 * says, takes a hello at that number and refuses the numbers either side, so a page and a room of two builds never meet;
 * and it refuses nothing it should accept from a page at its own number -- a command without the take bit runs, its press
 * asks and, with no take, waits out the countdown (the very parting of a mixed pair, pinned so that the number is the
 * guard). The page-and-room pairs of this lane's tests say `PROTOCOL_VERSION` alone.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  closed: { code: number; reason: string } | null = null;
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(code: number, reason: string): void { this.closed = { code, reason }; }
}

describe('R4-LADDER head 2 is a protocol-23 change: the number keeps a page and a room of two builds apart', () => {
  it("this room takes a hello at this tree's number and refuses the numbers either side", () => {
    const room = new Room(simMap(ladderPolys()), null, { now: () => 0, random: () => 0.5 });
    const said = (version: number, id: number): Client => {
      const c = new Client();
      room.hello(id, c, { type: 'hello', version, name: `P${id}`, map: 'MP99', session: `tab${id}`.padEnd(22, '_') });
      return c;
    };
    const same = said(PROTOCOL_VERSION, 1), older = said(PROTOCOL_VERSION - 1, 2), newer = said(PROTOCOL_VERSION + 1, 3);
    expect(same.events.some((e) => e.type === 'welcome'), 'its own number: welcomed').toBe(true);
    expect(same.closed).toBeNull();
    for (const [c, n] of [[older, PROTOCOL_VERSION - 1], [newer, PROTOCOL_VERSION + 1]] as const) {
      expect(c.events.some((e) => e.type === 'welcome'), `number ${n}: no welcome`).toBe(false);
      expect(c.closed, `number ${n}: refused at the hello`).not.toBeNull();
    }
    expect(CLIMB_TAKE_BIT, 'the wire field this tree carries').toBe(0x20);
  });

  it("head 2's second review FB3: the tree that carries the take (Command.climbTake) says protocol 23 or later -- the row cannot land without the number", () => {
    expect(CLIMB_TAKE_BIT).toBe(0x20);
    expect(PROTOCOL_VERSION, 'the take bit rides protocol 23 (agent/proto23)').toBeGreaterThanOrEqual(23);
  });

  describe.skipIf(noData)(`at its own number it refuses nothing: a page that sends no take${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
    let loaded: SimClips | null = null;
    const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));

    it("runs every command; its press asks, is granted, and with no take never mounts -- the parting a mixed pair would see, kept out by the number", () => {
      const p = roomPagePair(simMap(ladderPolys()), clips(), [0, 10, 24], { ladderGuest: false });   // the page as a build without the take
      for (let i = 0; i < 400 && p.moves.climbPrompt()?.kind !== 'ladder'; i++) p.step({ forward: 1 });
      const press = p.step({ buttons: Button.Action });
      expect(p.heard, 'the room granted it').toEqual([{ id: 1, ladder: 0, seq: press.seq }]);
      expect(press.page.kind, 'such a page mounts on its press').toBe('ladderMount');
      for (let i = 0; i < 60; i++) {
        const e = p.step({});
        expect(e.room.kind, 'the room, with no take, never mounts').toBe('none');
      }
      expect(p.room.takeDrops()?.['command: ahead'] ?? 0, 'no command refused').toBe(0);
    });
  });
});
