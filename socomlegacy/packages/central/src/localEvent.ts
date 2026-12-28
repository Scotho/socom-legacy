import type { Services } from './bridge';

/**
 * The seasonal map on a central that makes rooms itself (the single process, the local stack; a service adaptation,
 * product track). Production central makes none (`SPLIT_LOCAL_HOST=0`) and its release carries none of the map's files:
 * its hosts do. Where the local host is on, `verify` reads the pair this process would load, byte for byte
 * (`verifyCrossroadsXmasPair`); anything but the pinned pair and this process refuses such a game at once, in the words a
 * map not offered has, instead of making a room that cannot open. Under the split the validated hosts are still asked
 * first. Answers whether this process can run the map.
 */
export async function closeLocalEvent(services: Pick<Services, 'lobby' | 'split'>, verify: () => Promise<void>, log: (line: Record<string, unknown>) => void): Promise<boolean> {
  try {
    await verify();
    return true;
  } catch (e) {
    (services.split ? services.split.placement : services.lobby).localEventOff();
    log({ level: 'warn', msg: 'the seasonal map\'s files are not beside this server: a game of it is not made here', error: e instanceof Error ? e.message.slice(0, 160) : typeof e });
    return false;
  }
}
