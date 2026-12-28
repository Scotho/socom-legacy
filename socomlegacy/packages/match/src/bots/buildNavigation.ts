import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AssetSource } from '@s2u/archive';
import { loadKitSource } from '../../../viewer/src/loadout';
import { loadSimMap, type SimMap } from '../../../viewer/src/simMap';
import { prepareBotNavigation, validateBotNavigation } from './navigation';

/**
 * LATER 389 (product track, a deploy adaptation): the bot navigation graph written from a disc's own map -- by the
 * developer's `tools/prepare-bot-navigation.ts` and by each host at its start (`navigationProcess.ts`), so no file made
 * from the game's data is ever in git, an image or a release artifact. The graph is the map's alone (no clock, no random:
 * `navigation.ts`), so the same disc and release write the same bytes; its sha256 is told so two hosts can be compared
 * (LATER 388).
 */
export interface WrittenNavigation { file: string; nodes: number; edges: number; sha256: string; bytes: number }

/** The file a map's graph is read from (`roomBots.ts` `navigationPath`): `<dir>/<stem>.json`. */
export const navigationFile = (dir: string, stem: string): string => join(dir, `${stem}.json`);

/** The calls `writeWhole` makes (`node:fs`'s; a test's own). */
export interface WholeFileIo {
  open(path: string): number;
  write(fd: number, text: string): void;
  fsync(fd: number): void;
  close(fd: number): void;
  rename(from: string, to: string): void;
}
const IO_HERE: WholeFileIo = {
  // the re-check's finding 6: writeFileSync on a descriptor writes until the whole text is out (one writeSync may not)
  open: (path) => openSync(path, 'w'), write: (fd, text) => { writeFileSync(fd, text); }, fsync: fsyncSync, close: closeSync, rename: renameSync,
};

/**
 * `text` to `file` whole: written beside it, flushed to the disk, then renamed over it -- a reader (a game's start) never
 * sees a part, and a crash never leaves a short file under the graph's name (the review of 528119884, finding 4).
 */
export function writeWhole(file: string, text: string, io: WholeFileIo = IO_HERE): void {
  const part = `${file}.part`;
  const fd = io.open(part);
  try {
    io.write(fd, text);
    io.fsync(fd);
  } finally {
    io.close(fd);
  }
  io.rename(part, file);
}

/**
 * Prepares `map`'s graph and writes it to `<dir>/<stem>.json` (`writeWhole`) -- refused (a throw, nothing written)
 * unless it validates with nodes, as `RoomBots.for` would refuse it.
 */
export function writeBotNavigation(map: SimMap, dir: string): WrittenNavigation {
  const navigation = prepareBotNavigation(map);
  if (!navigation.nodes.length || !validateBotNavigation(map, navigation)) throw new Error(`no valid ${map.stem} navigation generated`);
  const text = JSON.stringify(navigation);
  mkdirSync(dir, { recursive: true });
  const file = navigationFile(dir, map.stem);
  writeWhole(file, text);
  return {
    file, nodes: navigation.nodes.length, edges: navigation.nodes.reduce((n, row) => n + row.edges.length, 0),
    sha256: createHash('sha256').update(text).digest('hex'), bytes: Buffer.byteLength(text),
  };
}

/**
 * Every disc map `source` holds, as stems (`RUN/MP<n>.ZDB` -> `MP<n>`), in number order: the maps a host builds a graph
 * for since H314 was lifted (the owner, 2026-10-25: "set them up for all the maps"). The stem is checked the way the room
 * checks one (`MP` and one or two digits), so a stray file never names a path.
 */
export async function discMapStems(source: AssetSource): Promise<string[]> {
  const stems = new Set<string>();
  for (const path of await source.list()) {
    const stem = /^RUN\/(MP\d{1,2})\.ZDB$/i.exec(path)?.[1];
    if (stem) stems.add(stem.toUpperCase());
  }
  return [...stems].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
}

/** `stem`'s graph from `source`'s `RUN/<stem>.ZDB`, into `dir` (`writeBotNavigation`). */
export async function buildMapNavigation(source: AssetSource, dir: string, stem: string): Promise<WrittenNavigation> {
  if (!/^MP\d{1,2}$/.test(stem)) throw new Error(`${stem} is not a map stem`);
  const map = await loadSimMap(source, `RUN/${stem}.ZDB`, await loadKitSource(source));
  return writeBotNavigation(map, dir);
}

/** Frostfire's graph from `source`'s `RUN/MP2.ZDB`, into `dir` (the one map bots played while H314 stood). */
export async function buildFrostfireNavigation(source: AssetSource, dir: string): Promise<WrittenNavigation> {
  return buildMapNavigation(source, dir, 'MP2');
}
