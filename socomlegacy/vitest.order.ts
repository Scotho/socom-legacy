import { BaseSequencer, type TestSpecification } from 'vitest/node';

// vitest starts the largest files first when it has no timings of an earlier run, which is every run on a fresh box. A
// long test whose file is a few lines (the menu corpus's parts, LATER 2129) would start last and hold up the whole run
// with the other cores idle: those start first. Everything else keeps vitest's own order.
export const LONG = /\/packages\/viewer\/test\/(uiFramePlan|uiGpuTwin)\.disc\.(part\d+\.)?test\.ts$/;

export const longFirst = <T extends { moduleId: string }>(files: readonly T[]): T[] => {
  const long = (f: T): boolean => LONG.test(f.moduleId.replace(/\\/g, '/'));
  return [...files.filter(long), ...files.filter((f) => !long(f))];
};

export class LongFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> { return longFirst(await super.sort(files)); }
}
