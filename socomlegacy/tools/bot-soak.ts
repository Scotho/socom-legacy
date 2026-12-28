/**
 * NPB-1 baseline: the lobby bots on Frostfire, headless, seeded. From socomlegacy/:
 *   npx tsx tools/bot-soak.ts [--seconds 120] [--seed 7] [--seal 7] [--terrorist 8] [--root test-fixtures] [--nav public/maps/nav/MP2.json] [--out file.json]
 * Needs the MP2 fixtures and the navigation file `npx tsx tools/prepare-bot-navigation.ts` writes. A product-track instrument
 * (`tools/botSoak.ts` says what it records); the numbers go in the plan's Log, never in an assertion about where bodies end up.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runSoak, type SoakOptions } from './botSoak';

const web = resolve(import.meta.dirname, '..');
const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 1 && process.argv[i + 1] !== undefined ? process.argv[i + 1]! : fallback;
};
const num = (name: string, fallback: number): number => {
  const n = Number(arg(name, String(fallback)));
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a non-negative number`);
  return n;
};

const options: SoakOptions = {
  seconds: num('seconds', 120), seed: num('seed', 7), seal: num('seal', 7), terrorist: num('terrorist', 8),
  root: resolve(arg('root', resolve(web, 'test-fixtures'))), navPath: resolve(arg('nav', resolve(web, 'public/maps/nav/MP2.json'))),
};
console.log(`soak: ${options.seconds}s of match time, seed ${options.seed}, ${options.seal} SEAL + ${options.terrorist} terrorist bots, one static host`);
const r = await runSoak(options);
const f = (n: number, d = 1): string => n.toFixed(d);
console.log(`\nper bot (id team role | farthest from start | walked | stops>=12 ticks | longest stop | kills/deaths)`);
for (const b of r.bots) {
  console.log(`${String(b.id).padStart(3)} ${b.team.padEnd(9)} ${b.role.padEnd(9)} | ${f(b.maxDisplacement).padStart(7)} | ${f(b.pathLength).padStart(7)} | ${String(b.stops).padStart(3)} | ${String(b.longestStopTicks).padStart(4)} | ${b.kills}/${b.deaths}`);
}
console.log(`\nbarely moved (<8 units from start): ${r.barelyMoved} of ${r.bots.length}`);
console.log(`stops of 12+ ticks while routed and untargeted: ${r.stops} (crowd ${r.stopCauses.crowd}, open ${r.stopCauses.open})`);
console.log(`first sight ${r.firstSightS ?? 'never'} s, first round ${r.firstShotS ?? 'never'} s, first kill ${r.firstKillS ?? 'never'} s`);
console.log(`rounds sent: ${r.shots}; the room's verdicts: ${JSON.stringify(r.verdicts)}; kills SEAL ${r.kills.seal} / terrorist ${r.kills.terrorist}`);
const c = r.combat, pct = (n: number, d: number): string => d ? `${f((100 * n) / d)}%` : 'n/a';
console.log(`fights: targeted ${c.targetedTicks} bot-ticks; firing ${pct(c.firingTicks, c.targetedTicks)}, moving ${pct(c.movingTicks, c.targetedTicks)}, in cover ${pct(c.coverTicks, c.targetedTicks)}`);
console.log(`  while targeted, behaviour: ${Object.entries(c.targetedBehaviour).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v, c.targetedTicks)}`).join(', ') || 'none'}`);
console.log(`  firing share by behaviour: ${Object.entries(c.targetedBehaviour).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(c.firingByBehaviour[k] ?? 0, v)}`).join(', ') || 'none'}`);
console.log(`  cover phases: ${Object.entries(c.coverPhases).map(([k, v]) => `${k} ${v.ticks} ticks (firing ${pct(v.firing, v.ticks)})`).join(', ') || 'none'}`);
console.log(`  cover: arrived (within 2 units of the hide point) ${pct(c.coverArrivedTicks, c.coverTicks)} of cover ticks; mean distance to it ${c.coverTicks ? f(c.coverDistanceTotal / c.coverTicks) : 'n/a'} units; hide point changed ${c.coverSwitches} times`);
const ep = c.coverEpisodes;
console.log(`  cover episodes: ${ep.count}; reached ${ep.reached}; mean start distance ${ep.count ? f(ep.startDistance / ep.count) : 'n/a'} units, mean end distance ${ep.count ? f(ep.endDistance / ep.count) : 'n/a'} units; mean held ${ep.count ? f(ep.ticks / ep.count / 60) : 'n/a'} s`);
console.log(`  cover episodes ended by (behaviour/action the tick after): ${Object.entries(ep.endedBy).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
console.log(`  engaging but not firing, by fire policy: ${Object.entries(c.engageIdleReasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
console.log(`  damage taken ${f(c.damageTaken, 0)}; deaths ${c.deaths}; rounds per death ${c.deaths ? f(r.shots / c.deaths) : 'n/a'}; mean life under fire before death ${c.deaths ? f(c.underFireTicksTotal / c.deaths / 60) : 'n/a'} s`);
console.log(`step (bots + room): mean ${f(r.stepMeanMs, 2)} ms, p95 ${f(r.stepP95Ms, 2)} ms, max ${f(r.stepMaxMs, 2)} ms; ${f(r.realtimeFactor, 2)}x real time (a 60 Hz room needs under 16.7 ms and 1x or more)`);
console.log(`  bots.step():  mean ${f(r.botsMeanMs, 2)} ms, p95 ${f(r.botsP95Ms, 2)} ms, max ${f(r.botsMaxMs, 2)} ms`);
console.log(`  room.step():  mean ${f(r.roomMeanMs, 2)} ms, p95 ${f(r.roomP95Ms, 2)} ms, max ${f(r.roomMaxMs, 2)} ms`);
const out = arg('out', '');
if (out) { writeFileSync(resolve(out), JSON.stringify(r, null, 2)); console.log(`record written to ${resolve(out)}`); }
