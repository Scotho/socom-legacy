/**
 * FBA developer preparation, outside the match tick. From socomlegacy/:
 *   npx tsx tools/prepare-bot-navigation.ts [extracted-disc-directory] [map] | [--maps MP2,MP7 | --maps all]
 * Defaults to SOCOM_DISC, then public/maps; main's maps (`BOT_MAPS`, Frostfire and Vigilance) unless a map or `--maps`
 * names others -- any disc map on demand (PR #537; `--maps all`, every disc map), never by default (P537-L1,
 * `botNavigationArgs.ts`). A map that fails is said and the rest are still built (exit 1). Output is ignored local game
 * data, never a Git asset.
 */
import { join, resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import { buildMapNavigation, discMapStems } from '../packages/match/src/bots/buildNavigation';
import { parseNavigationArgs } from './botNavigationArgs';

const request = parseNavigationArgs(process.argv.slice(2));
const web = resolve(import.meta.dirname, '..');
const source = new FsAssetSource(resolve(request.disc ?? process.env.SOCOM_DISC ?? join(web, 'public/maps')));
const dir = process.env.S2U_BOT_NAV_DIR ?? join(web, 'public/maps/nav');
const stems = request.maps === 'all' ? await discMapStems(source) : request.maps;
if (!stems.length) throw new Error('no RUN/MP<n>.ZDB under that directory');
console.log(`Preparing walking routes for ${stems.join(', ')} with the current player collision rules...`);
let failed = 0;
for (const stem of stems) {
  const started = performance.now();
  try {
    // LATER 389: the hosts' builder writes through the same function (`match/src/navigationProcess.ts`), so both make the same file
    const w = await buildMapNavigation(source, dir, stem);
    console.log(`${stem}: ${w.nodes} nodes, ${w.edges} edges, ${((performance.now() - started) / 1000).toFixed(1)}s, sha256 ${w.sha256}`);
  } catch (e) {
    failed++;
    console.error(`${stem}: NOT BUILT -- ${e instanceof Error ? e.message : String(e)}`);
  }
}
console.log(`${stems.length - failed} of ${stems.length} maps ready in ${dir}.`);
process.exitCode = failed ? 1 : 0;
