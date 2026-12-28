import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLIMB_TAKE_BIT, decodeCommands, encodeCommands, MANUAL_STEP_UP_BIT, quantiseCommand, REPITCH_BIT } from '../src/net/codec';
import { decodeCommandsV15 } from '../src/net/codecV15';
import type { Command } from '../src/net/protocol';

/**
 * R4-LADDER head 2, proof (i) (the owner's "yes on new wire field", 2026-12-15, to ride protocol 23): `Command.climbTake`
 * is bit 5 of the command's view byte, which no writer set before it -- on protocol 22 and on 23 alike. Every reader and
 * writer of that byte in the four packages that carry the wire (viewer, match, central, host) is listed by a scan of
 * their sources; a command a protocol-22 writer made reads back with bit 5 as 0 (no take) and every other field as
 * before, and so does a recording's command record. No frame (snapshot) changes: recordings play their snapshots and
 * events as before; no consumer of a recording re-runs its commands.
 */

const ROOT = resolve(__dirname, '../..');
const PACKAGES = ['viewer', 'match', 'central', 'host'] as const;

/** Every `.ts` source under `packages/<p>/src`. */
function sources(): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p); continue; }
      if (p.endsWith('.ts')) out.push({ path: relative(ROOT, p).replace(/\\/g, '/'), text: readFileSync(p, 'utf8') });
    }
  };
  for (const pkg of PACKAGES) walk(join(ROOT, pkg, 'src'));
  return out;
}

/** The code of a source, its comments blanked (a doc naming a constant is no reader). */
const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const cmd = (over: Partial<Command>): Command => ({ seq: 1, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...over });
/** The view byte of a one-command frame (`encodeCommands`: kind, view tick, count, then 15 bytes before it). */
const viewByte = (bytes: Uint8Array): number => bytes[bytes.length - 3]!;

describe('R4-LADDER head 2, proof (i): bit 5 of the command view byte is free and climbTake rides it', () => {
  it('the bit is 0x20: apart from the view (0-12, bits 0-3), the manual step-up (0x40) and the re-pitch (0x80); bit 4 stays free', () => {
    expect(CLIMB_TAKE_BIT).toBe(0x20);
    expect(CLIMB_TAKE_BIT & (MANUAL_STEP_UP_BIT | REPITCH_BIT | 0x0f)).toBe(0);
    expect(12 & ~0x0f).toBe(0);
  });

  it("every reader and writer of the view byte in viewer, match, central and host: the bits written and read in codec.ts alone; climbTake set by the page's walk alone and read by the movers' prepare, the room's drop and the codec", () => {
    const all = sources();
    const bits = all.filter((f) => /\b(REPITCH_BIT|MANUAL_STEP_UP_BIT|CLIMB_TAKE_BIT|VIEW_FLAG_BITS)\b/.test(code(f.text))).map((f) => f.path);
    expect(bits, 'the view byte\'s flag bits in code').toEqual(['viewer/src/net/codec.ts']);
    const setters = all.filter((f) => /climbTake:\s*true/.test(code(f.text))).map((f) => f.path).sort();
    expect(setters, 'who sets climbTake').toEqual(['viewer/src/net/codec.ts', 'viewer/src/walk.ts']);
    const readers = all.filter((f) => /\.climbTake\b|\{[^}]*\bclimbTake\b[^}]*\}\s*=/.test(code(f.text))).map((f) => f.path).sort();
    // match room.ts: a dropped command's take laid as its presses are (`dropStretch`, head 2's review F3).
    expect(readers, 'who reads climbTake').toEqual(['match/src/room.ts', 'viewer/src/net/codec.ts', 'viewer/src/net/moverSim.ts']);
    // The command codec's callers: they encode and decode whole commands (`Command`), none touches the byte itself.
    const coders = all.filter((f) => /\b(encodeCommands|decodeCommands)\b/.test(code(f.text))).map((f) => f.path).sort();
    expect(coders).toEqual(['match/src/bots/matchBots.ts', 'match/src/replay/format.ts', 'match/src/room.ts', 'viewer/src/net/client.ts', 'viewer/src/net/codec.ts'].sort());
  });

  it("head 2's review F6: no file outside the codec indexes a command frame -- the frame's kind named in code by the codec, the room (its bytes handed whole to frameKind and decodeCommands) and the server's tally (its first byte alone)", () => {
    // A reader that masked the view byte with a literal 0x20 would name no constant the scan above looks for; it would have
    // to reach a command frame's bytes first, and only these three files dispatch on the frame's kind.
    const all = sources();
    const named = all.filter((f) => /\bFrame\.Commands\b/.test(code(f.text))).map((f) => f.path).sort();
    expect(named, 'who names a command frame in code').toEqual(['match/src/room.ts', 'match/src/server.ts', 'viewer/src/net/codec.ts']);
    /** The body of the function `sig` opens, its comments blanked: from the signature to its closing brace at `indent`. */
    const body = (path: string, sig: string, indent: string): string => {
      const text = code(all.find((f) => f.path === path)!.text);
      const at = text.indexOf(sig);
      expect(at, `${path}: ${sig}`).toBeGreaterThanOrEqual(0);
      return text.slice(at, text.indexOf(`\n${indent}}\n`, at));
    };
    const room = body('match/src/room.ts', 'binary(id: number, bytes: Uint8Array): boolean {', '  ');
    expect(room).toMatch(/frameKind\(bytes\)/);
    expect(room).toMatch(/decodeCommands\(bytes\)/);
    expect(room, "the room's intake indexes no byte of the frame").not.toMatch(/\bbytes\s*\[|\bbytes\.(subarray|slice|at|getUint8)\b|DataView\(\s*bytes/);
    const tally = body('match/src/server.ts', 'function binaryKind(data: unknown): string {', '');
    expect([...tally.matchAll(/\[(\d+)\]/g)].map((m) => m[1]), "the server's tally reads the first byte alone").toEqual(['0', '0']);
    expect(tally, 'no mask on it').not.toMatch(/&\s*(0x[0-9a-f]+|\d+)/i);
  });

  it('a protocol-22 command (no writer set bit 5) reads back with no take and every field as written; bit 5 set reads the take and the same view', () => {
    for (let view = 0; view <= 12; view++) {
      for (const repitch of [false, true]) {
        for (const manualStepUp of [false, true]) {
          const c = quantiseCommand(cmd({ seq: 9, forward: 0.5, yaw: 33, view, separate: true, swayX: 1.5, swayY: -2, ...(repitch ? { repitch: true } : {}), ...(manualStepUp ? { manualStepUp: true } : {}) }));
          const bytes = encodeCommands({ viewTick: 4, commands: [c] });
          expect(viewByte(bytes) & CLIMB_TAKE_BIT, `view ${view}`).toBe(0);
          const back = decodeCommands(bytes).commands[0]!;
          expect('climbTake' in back).toBe(false);
          expect(back).toEqual(c);
          const taken = quantiseCommand({ ...c, climbTake: true });
          const tb = encodeCommands({ viewTick: 4, commands: [taken] });
          expect(viewByte(tb)).toBe(viewByte(bytes) | CLIMB_TAKE_BIT);
          const tback = decodeCommands(tb).commands[0]!;
          expect(tback).toEqual(taken);
          expect(tback.view).toBe(view);
        }
      }
    }
  });

  it("a recording's command record made on 22 (the live decoder, replay/format.ts's 22) replays with no take; a 15-and-earlier one has no view byte at all", () => {
    const made = [cmd({ seq: 41, view: 12, swayX: 59.5, swayY: -0.5, separate: false }), cmd({ seq: 42, buttons: 0x10, separate: true, manualStepUp: true })].map(quantiseCommand);
    const back = decodeCommands(encodeCommands({ viewTick: 7, commands: made })).commands;
    expect(back).toEqual(made);
    expect(back.some((c) => 'climbTake' in c)).toBe(false);
    expect(typeof decodeCommandsV15).toBe('function');                // frozen, untouched: no view byte before protocol 16
  });
});
