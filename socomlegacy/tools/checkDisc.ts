/** Local development adaptation. Check required maps and report missing optional data. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function checkDisc(disc: string, maps: readonly string[] | null): { missing: string[]; warnings: string[] } {
  const run = join(disc, 'RUN');
  if (!existsSync(run)) return { missing: ['RUN/'], warnings: [] };
  const names = new Set(readdirSync(run).map((n) => n.toUpperCase()));
  const missing = maps === null
    ? ([...names].some((n) => /^MP\d{1,2}\.ZDB$/.test(n)) ? [] : ['RUN/MP*.ZDB'])
    : maps.filter((m) => !names.has(`${m}.ZDB`)).map((m) => `RUN/${m}.ZDB`);
  const warnings: string[] = [];
  if (!names.has('MOTION_P.ZAR')) warnings.push('no RUN/MOTION_P.ZAR: the server\'s movers run without the clips\' root motion');
  if (!names.has('ZWEAPON.ZAR') || !names.has('READERC.ZAR')) {
    warnings.push('no RUN/ZWEAPON.ZAR or RUN/READERC.ZAR: every player carries the baked M4A1 SD and Mark 23');
  }
  return { missing, warnings };
}
