import { Directory, DirectoryRefusal, HOST_CAP_DEFAULT_ADAPTATION, HOST_CAP_MAX_ADAPTATION, HOST_PRIORITY_MAX_ADAPTATION, HOST_REGIONS, REVOKE_DRAIN_MAX_MS_ADAPTATION, hostTierOf, packFreeOf, type HostRecord, type HostTier } from '../directory';
import { HOSTS_FILE_POLL_MS_ADAPTATION } from '../hostStore';

/**
 * SA-5 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R5): central's `host add | revoke | list`, the
 * owner's tool for the validated list -- pure functions over the {@link Directory} and an argv parser. The entry point
 * that calls them (`node central.mjs host add FIREHUGE --region us-east --operator <name> --key <public key>`) and the
 * SQLite store come after SA-3. **Product track, an adaptation.** Central holds public keys only, so nothing printed
 * here is a secret; a private key handed to `--key` by mistake is refused by its prefix and never repeated, and no
 * refusal echoes a `--key` value.
 */

/** SA-32 (the release review's B1): how soon a running central applies an edit of the list (its poll of hosts.json). */
const APPLIED = `a running central applies it within ${HOSTS_FILE_POLL_MS_ADAPTATION / 1_000} s (it polls hosts.json)`;

export const HOST_USAGE = [
  'usage:',
  '  host add <NAME> --region <region> --operator <name> --key <s2u-node-pub....> [--address <cidr>]... [--allow-private] [--cap <N>] [--priority <N>] [--tier trusted|community|modded [--pack-free]]',
  `  host set-cap <NAME | hostId> <N>     (central's maximum of games at once, 0-${HOST_CAP_MAX_ADAPTATION}; none set: ${HOST_CAP_DEFAULT_ADAPTATION})`,
  `  host set-priority <NAME | hostId> <N>     (placement order, higher first, 0-${HOST_PRIORITY_MAX_ADAPTATION}, none set 0, within the requested region; elsewhere the most free host, as before)`,
  '  host set-region <NAME | hostId> <region>     (WM-3: its validated region changed, one of the regions below; it ranks new placements -- the region of the room first -- and moves no running game)',
  '  host set-address <NAME | hostId> --address <cidr> [--address <cidr>]... [--allow-private] | --none     (its listed addresses replaced, or cleared)',
  '  host set-tier <NAME | hostId> trusted|community|modded [--pack-free]     (CMV-1: community and modded are unranked, their results counting nothing; modded takes pack-free Forge lobbies only with --pack-free; changing a live host\'s tier closes its link (so does changing its --pack-free alone), and until a host build can claim modded its placed games end when the gone grace runs out, so set-tier modded is for a host that is not serving)',
  '  host revoke <NAME | hostId> [--now]     (SA-28: drained first, revoked when its games end; --now at once, for a stolen or compromised key)',
  '  host update-drain off <NAME | hostId>     (RELEASE-DRAIN: new games go to it again before it runs central\'s release -- an update that failed; expires at the next release)',
  '  host list',
  `  (add, set-cap, set-priority, set-region, set-address, set-tier, revoke and update-drain edit hosts.json; ${APPLIED}, no restart: an added host's hello accepted, a cap, a priority or a region at the next placement, an address at the next connection, a tier closing its link so its next hello is judged against it, a revoke drained there, --now closing its link and ending its games)`,
  `regions: ${HOST_REGIONS.join(', ')}`,
].join('\n');

export type HostCommand =
  | { cmd: 'add'; name: string; region: string; operator: string; key: string; addresses?: string[]; allowPrivate?: true; cap?: number; priority?: number; tier?: HostTier; packFree?: true }
  | { cmd: 'set-cap'; target: string; cap: number }
  | { cmd: 'set-priority'; target: string; priority: number }
  | { cmd: 'set-region'; target: string; region: string }
  | { cmd: 'set-address'; target: string; addresses: string[]; allowPrivate?: true }
  | { cmd: 'set-tier'; target: string; tier: HostTier; packFree?: true }
  | { cmd: 'revoke'; target: string; now?: true }
  | { cmd: 'update-drain-off'; target: string }
  | { cmd: 'list' };

const ADD_FLAGS = new Set(['--region', '--operator', '--key']);

/** CMV-1: a tier `host add --tier` and `host set-tier` take. */
const isTier = (t: string | undefined): t is HostTier => t === 'trusted' || t === 'community' || t === 'modded';

/**
 * RELEASE-DRAIN's review F1: what the CLI knows of central from DATA_DIR's files -- the newest release central switched to
 * and its first start (`splitEnv.ts` `releaseSwitchOf`), or null with no record. Absent (the tests' directory alone): null.
 */
export interface HostCliContext { releaseSwitch?: { release: string; since: number } | null }

/** Reads `argv` (`['host', <sub>, ...]`); answers the command or an error naming what is wrong (never a key's value). */
export function parseHostArgs(argv: readonly string[]): HostCommand | { error: string } {
  if (argv[0] !== 'host') return { error: 'expected the command "host"' };
  const sub = argv[1];
  const rest = argv.slice(2);
  if (sub === 'list') return rest.length === 0 ? { cmd: 'list' } : { error: 'host list takes no arguments' };
  if (sub === 'set-cap') {                                       // SA-22: central's maximum for a host
    if (rest.length !== 2 || rest[0]!.length === 0 || rest[0]!.startsWith('--') || !/^\d{1,5}$/.test(rest[1]!)) return { error: 'host set-cap takes one host and a whole number' };
    return { cmd: 'set-cap', target: rest[0]!, cap: Number(rest[1]) };
  }
  if (sub === 'set-priority') {                                  // LATER 465: the host's placement priority, set-cap's shape
    if (rest.length !== 2 || rest[0]!.length === 0 || rest[0]!.startsWith('--') || !/^\d{1,5}$/.test(rest[1]!)) return { error: 'host set-priority takes one host and a whole number' };
    return { cmd: 'set-priority', target: rest[0]!, priority: Number(rest[1]) };
  }
  if (sub === 'set-region') {                                    // WM-3: the host's validated region, set-priority's shape
    if (rest.length !== 2 || rest[0]!.length === 0 || rest[0]!.startsWith('--') || rest[1]!.length === 0 || rest[1]!.startsWith('--')) return { error: 'host set-region takes one host and a region' };
    return { cmd: 'set-region', target: rest[0]!, region: rest[1]! };
  }
  if (sub === 'set-address') {                                   // LATER 439: a host's listed addresses replaced, or cleared
    let target: string | null = null;
    const addresses: string[] = [];
    let none = false, allowPrivate = false;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]!;
      if (a === '--address') {
        const value = rest[i + 1];
        if (value === undefined || value.startsWith('--')) return { error: '--address needs a value' };
        addresses.push(value);
        i += 1;
      } else if (a === '--none') {
        if (none) return { error: '--none is given twice' };
        none = true;
      } else if (a === '--allow-private') {
        allowPrivate = true;
      } else if (a.startsWith('--')) {
        return { error: `host set-address does not take ${a.slice(0, 24)}` };
      } else {
        if (target !== null) return { error: 'host set-address takes one host' };
        target = a;
      }
    }
    if (target === null || target.length === 0) return { error: 'host set-address needs the host: its name or its id' };
    if (none === (addresses.length > 0)) return { error: 'host set-address takes --address <cidr> (repeatable) or --none' };
    if (none && allowPrivate) return { error: '--allow-private goes with --address' };
    return { cmd: 'set-address', target, addresses, ...(allowPrivate ? { allowPrivate: true as const } : {}) };
  }
  if (sub === 'set-tier') {                                      // CMV-1: a host's tier, set-address's place in the file
    const [target, tier, flag, ...more] = rest;
    if (target === undefined || target.length === 0 || target.startsWith('--') || !isTier(tier) || more.length > 0 || (flag !== undefined && flag !== '--pack-free')) {
      return { error: 'host set-tier takes one host and trusted, community or modded' };
    }
    if (flag === '--pack-free' && tier !== 'modded') return { error: '--pack-free goes with modded' };
    return { cmd: 'set-tier', target, tier, ...(flag === '--pack-free' ? { packFree: true as const } : {}) };
  }
  if (sub === 'revoke') {
    // SA-28: `--now` revokes at once (a key known stolen); without it the host is drained first
    const now = rest.length === 2 && rest[1] === '--now';
    const target = rest[0];
    return (rest.length === 1 || now) && target !== undefined && target.length > 0 && !target.startsWith('--')
      ? { cmd: 'revoke', target, ...(now ? { now: true as const } : {}) } : { error: 'host revoke takes one host: its name or its id (and --now to revoke at once)' };
  }
  if (sub === 'update-drain') {                                  // RELEASE-DRAIN: the operator's clear of a host's update drain
    const target = rest[1];
    return rest.length === 2 && rest[0] === 'off' && target !== undefined && target.length > 0 && !target.startsWith('--')
      ? { cmd: 'update-drain-off', target } : { error: 'host update-drain takes off and one host: its name or its id' };
  }
  if (sub === 'add') {
    let name: string | null = null;
    const flags = new Map<string, string>();
    const addresses: string[] = [];
    let allowPrivate = false;
    let cap: number | undefined;
    let priority: number | undefined;
    let tier: HostTier | undefined;
    let packFree = false;
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]!;
      if (a === '--tier') {                                             // CHT-2: trusted (the default) or community (unranked); CMV-1: or modded
        const value = rest[i + 1];
        if (tier !== undefined) return { error: '--tier is given twice' };
        if (!isTier(value)) return { error: '--tier needs trusted, community or modded' };
        tier = value;
        i += 1;
      } else if (a === '--pack-free') {                                 // CMV-1 (CMV.R10): a modded host takes pack-free Forge lobbies
        if (packFree) return { error: '--pack-free is given twice' };
        packFree = true;
      } else if (a === '--priority') {                                  // LATER 465: the placement priority at the add
        const value = rest[i + 1];
        if (priority !== undefined) return { error: '--priority is given twice' };
        if (value === undefined || !/^\d{1,5}$/.test(value)) return { error: '--priority needs a whole number' };
        priority = Number(value);
        i += 1;
      } else if (a === '--cap') {                                       // SA-22: central's maximum at the add
        const value = rest[i + 1];
        if (cap !== undefined) return { error: '--cap is given twice' };
        if (value === undefined || !/^\d{1,5}$/.test(value)) return { error: '--cap needs a whole number' };
        cap = Number(value);
        i += 1;
      } else if (a === '--allow-private') {                    // SA-7f's review F1 c: a private range listed on purpose (the local stack)
        allowPrivate = true;
      } else if (a === '--address') {                          // SA-7f: the host's own addresses, the one repeatable flag
        const value = rest[i + 1];
        if (value === undefined || value.startsWith('--')) return { error: '--address needs a value' };
        addresses.push(value);
        i += 1;
      } else if (a.startsWith('--')) {
        if (!ADD_FLAGS.has(a)) return { error: `host add does not take ${a.slice(0, 24)}` };
        if (flags.has(a)) return { error: `${a} is given twice` };
        const value = rest[i + 1];
        if (value === undefined || value.startsWith('--')) return { error: `${a} needs a value` };
        flags.set(a, value);
        i += 1;
      } else {
        if (name !== null) return { error: 'host add takes one name' };
        name = a;
      }
    }
    if (name === null) return { error: 'host add needs the host\'s name' };
    for (const f of ADD_FLAGS) if (!flags.has(f)) return { error: `host add needs ${f}` };
    if (packFree && tier !== 'modded') return { error: '--pack-free goes with modded' };
    return {
      cmd: 'add', name, region: flags.get('--region')!, operator: flags.get('--operator')!, key: flags.get('--key')!,
      ...(addresses.length > 0 ? { addresses } : {}), ...(allowPrivate ? { allowPrivate: true as const } : {}),
      ...(cap !== undefined ? { cap } : {}), ...(priority !== undefined ? { priority } : {}),
      ...(tier !== undefined ? { tier } : {}), ...(packFree ? { packFree: true as const } : {}),
    };
  }
  return { error: sub === undefined ? 'host needs add, set-cap, set-priority, set-region, set-address, set-tier, revoke, update-drain or list' : `host has no command ${sub.slice(0, 24)}` };
}

const iso = (t: number): string => new Date(t).toISOString();

/** One record as `list` prints it: the public key is public, and printed whole so the operator can compare it. */
function row(r: HostRecord, ctx: HostCliContext = {}): string {
  const status = r.revoked !== undefined ? `revoked ${iso(r.revoked)}` : r.draining !== undefined ? `revoking since ${iso(r.draining)}` : 'active';
  const own = r.addresses && r.addresses.length > 0 ? `\t${r.addresses.join(',')}` : '';   // SA-7f: its listed addresses
  const cap = r.cap !== undefined ? `cap ${r.cap}` : `cap ${HOST_CAP_DEFAULT_ADAPTATION} (default)`;   // SA-22: central's maximum
  const priority = `priority ${r.priority ?? 0}`;   // LATER 465: none set reads 0; after the key, so the id stays the seventh column
  // CHT-2: a trusted row has no tier column, so it matches a host list from before this tier. CMV-1: the derived tier
  // (`hostTierOf`: community, modded or unknown), and pack-free beside a modded one whose operator set it
  const derived = hostTierOf(r);
  const tier = derived === 'trusted' ? '' : `\ttier ${derived}${packFreeOf(r) ? '\tpack-free' : ''}`;
  // RELEASE-DRAIN: the operator's clear, when written; after the key, as the tier. The review's F1: it holds for the release
  // central ran when it was written, so one older than central's newest switch (DATA_DIR's release record) is named expired
  const sw = ctx.releaseSwitch;
  const offWhen = r.updateDrainOff === undefined ? '' : sw && sw.since > r.updateDrainOff
    ? `(expired: central switched to ${sw.release} at ${iso(sw.since)})` : '(holds for the release then current)';
  const off = r.updateDrainOff !== undefined ? `\tupdate-drain off written ${iso(r.updateDrainOff)} ${offWhen}` : '';
  return `${r.name}\t${r.region}\t${r.operator}\t${cap}\t${status}\tcreated ${iso(r.created)}\t${r.hostId}\t${r.publicKey}${tier}${off}\t${priority}${own}`;
}

/** Runs a parsed command at `now`: the lines to print and the exit code. */
export function runHostCommand(dir: Directory, cmd: HostCommand, now: number, ctx: HostCliContext = {}): { code: 0 | 1; lines: string[] } {
  try {
    switch (cmd.cmd) {
      case 'add': {
        const r = dir.add({ name: cmd.name, operator: cmd.operator, region: cmd.region, publicKey: cmd.key, ...(cmd.addresses ? { addresses: cmd.addresses } : {}), ...(cmd.allowPrivate ? { allowPrivate: true } : {}), ...(cmd.cap !== undefined ? { cap: cmd.cap } : {}), ...(cmd.priority !== undefined ? { priority: cmd.priority } : {}), ...(cmd.tier !== undefined ? { tier: cmd.tier } : {}), ...(cmd.packFree ? { packFree: true } : {}) }, now);
        return { code: 0, lines: [`added ${r.name} (${r.region}, ${r.operator})`, `hostId ${r.hostId}`] };
      }
      case 'set-cap': {
        const r = dir.setCap(cmd.target, cmd.cap, now);
        return { code: 0, lines: [`${r.name}: central's maximum is ${r.cap} games at once`] };
      }
      case 'set-priority': {                                              // LATER 465
        const r = dir.setPriority(cmd.target, cmd.priority, now);
        return { code: 0, lines: [`${r.name}: placement priority ${r.priority} (higher first, within the requested region; elsewhere the most free host, as before)`] };
      }
      case 'set-region': {                                                // WM-3
        const was = dir.find(cmd.target)?.region;
        const r = dir.setRegion(cmd.target, cmd.region, now);
        return { code: 0, lines: [`${r.name}: region ${r.region}${was !== undefined ? ` (was ${was})` : ''} -- ${APPLIED}: new games are placed by it from then (the room's region first); no running game moves`] };
      }
      case 'set-address': {                                               // LATER 439
        const r = dir.setAddresses(cmd.target, cmd.addresses, now, cmd.allowPrivate === true);
        return { code: 0, lines: [r.addresses && r.addresses.length > 0 ? `${r.name}: listed addresses ${r.addresses.join(', ')}` : `${r.name}: no listed addresses`] };
      }
      case 'set-tier': {                                                  // CMV-1
        const r = dir.setTier(cmd.target, cmd.tier, cmd.packFree === true, now);
        const t = hostTierOf(r);
        const what = t === 'modded' ? `tier modded (unranked; its results count nothing), pack-free lobbies ${packFreeOf(r) ? 'yes' : 'no'}`
          : t === 'community' ? 'tier community (unranked; its results count nothing)' : 'tier trusted (ranked)';
        return { code: 0, lines: [`${r.name}: ${what} -- ${APPLIED}`] };
      }
      case 'revoke': {
        if (cmd.now) {
          const r = dir.revoke(cmd.target, now);
          return { code: 0, lines: [`revoked ${r.name} (${r.hostId}) at ${iso(r.revoked!)}: ${APPLIED} -- its link closed, its games ended`] };   // SA-32
        }
        // SA-28: a revoke is a drain first -- the host placed nothing, its games let end, then its key refused
        const r = dir.revokeDraining(cmd.target, now);
        const mins = Math.round(REVOKE_DRAIN_MAX_MS_ADAPTATION / 60_000);
        return { code: 0, lines: [`revoking ${r.name} (${r.hostId}) from ${iso(r.draining!)}: drained first -- placed nothing, its running games let end -- then its key refused (${APPLIED}; at most ${mins} minutes from then; --now revokes at once, for a stolen or compromised key)`] };
      }
      case 'update-drain-off': {                                          // RELEASE-DRAIN
        // the review's F1: said as what it is -- a clear written, for the release central switched to last; whether it takes
        // effect hangs on the host's release and central's grace, which no file the CLI reads holds, so the condition is said
        const sw = ctx.releaseSwitch ?? null;
        if (sw && now < sw.since) {
          throw new DirectoryRefusal(`the clock (${iso(now)}) is before central's switch to ${sw.release}: it would clear nothing (switched ${iso(sw.since)})`);
        }
        const r = dir.clearUpdateDrain(cmd.target, now);
        const holds = sw
          ? `it holds for central's release ${sw.release} (switched ${iso(sw.since)}; the newest in DATA_DIR's release record) and expires at the next release; it takes effect only while ${r.name} lags that release inside its release grace -- a host already on it has no drain, and a wire bump has no grace, so no drain to clear`
          : `central's current release is not known here (no release record under DATA_DIR); it takes effect only while ${r.name} lags central's release inside its release grace, and expires at the next release`;
        return { code: 0, lines: [`${r.name}: update drain clear written at ${iso(now)} -- ${holds} (${APPLIED})`] };
      }
      case 'list': {
        const all = dir.list();
        return { code: 0, lines: all.length === 0 ? ['no hosts'] : all.map((r) => row(r, ctx)) };
      }
    }
  } catch (e) {
    if (e instanceof DirectoryRefusal) return { code: 1, lines: [`refused: ${e.message}`] };
    throw e;
  }
}

/** Parses and runs: a parse error prints itself and the usage. */
export function hostsCli(dir: Directory, argv: readonly string[], now: number, ctx: HostCliContext = {}): { code: 0 | 1; lines: string[] } {
  const cmd = parseHostArgs(argv);
  if ('error' in cmd) return { code: 1, lines: [cmd.error, HOST_USAGE] };
  return runHostCommand(dir, cmd, now, ctx);
}
