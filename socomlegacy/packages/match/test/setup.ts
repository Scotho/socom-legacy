// Runs before every test file of the match and central packages (their `vitest.config.ts`): see `./helpers/workerState`.
import { clearWorkerState } from './helpers/workerState';

clearWorkerState();
