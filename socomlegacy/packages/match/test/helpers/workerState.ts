import { setTurnStepClips } from '../../../viewer/src/footPlant';

/**
 * What one test file can leave behind for the next in its worker. The match and central packages run their files in shared
 * workers (`isolate: false`), so a module's state outlives the file that set it. A started match server loads the turn-step
 * clips for its process and never clears them (`../../src/server.ts` `boot`): every room of every later file then ran with
 * the foot plant on, and `hitPoseFlinch` and `roomOwnPostureIdentity` failed or passed by the order.
 *
 * `../setup.ts` calls it, the setup file of both packages (`vitest.config.ts`): vitest runs that again before each test file,
 * also in a shared worker. A file that wants the clips sets them itself, or starts a server.
 */
export function clearWorkerState(): void {
  setTurnStepClips(null);
}
