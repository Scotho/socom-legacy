import type { supervisorFor } from './supervisor';

/**
 * PSYNC-3 (product track, a service adaptation with no original): what a host takes from the edition it is started as. The
 * file that is started chooses it (`main.ts` ours, `publicMain.ts` the one people run themselves), never a setting. Types
 * only, every part required.
 */
export interface HostEdition {
  readonly name: 'hosted' | 'public';
  /** The match process it forks from the sources, by its entry's path from this directory; a build forks the one it holds (`games.ts` `forkEntries`). */
  readonly match: string;
  /** OT.R251: whether this host offers Frostroads, the seasonal map (`supervisor.ts` `crossroadsXmasOffered`); asked once, at the start. */
  offersSeasonalMap(): boolean;
  /** What its supervisor runs beside the games (`supervisor.ts` `supervisorFor`). */
  readonly service: Parameters<typeof supervisorFor>[0];
}
