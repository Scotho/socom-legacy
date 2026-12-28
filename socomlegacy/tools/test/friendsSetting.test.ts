import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The friends' way in (product track, an adaptation; guarded: who a visitor is, and who may sign up): the web server's setting
 * files under `friends/`, read as text. What a real Caddy makes of them is `friendsCaddy.test.ts`, which needs the program.
 */
const FRIENDS = join(import.meta.dirname, '../../friends');
/** A file without its comments and with one space for any gap: what the program reads. */
const said = (file: string): string => readFileSync(join(FRIENDS, file), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n').replace(/[ \t]+/g, ' ');
const routes = said('routes.caddy'), domain = said('Caddyfile.domain'), tunnel = said('Caddyfile.tunnel'), example = said('friends.env.example');

describe('the friends\' setting: who a visitor is', () => {
  it('one address goes to the game server, set and never added to, with the word', () => {
    expect(routes.match(/header_up .*/g)).toEqual([
      'header_up X-Forwarded-For {args[0]}', 'header_up X-S2u-Page-Server "{$S2U_PAGE_SERVER_WORD}"', 'header_up -Forwarded', 'header_up -Via', 'header_up -X-Real-Ip',
    ]);
    expect(routes.match(/reverse_proxy .*/g), 'one way in, so /ws goes by the same lines').toEqual(['reverse_proxy 127.0.0.1:{$PORT} {']);
    for (const f of [routes, domain, tunnel]) expect(f).not.toMatch(/trusted_proxies|client_ip/);
  });

  it('with a name of one\'s own: whoever is connected, and nobody behind another server', () => {
    expect(domain.match(/import .*/g)).toEqual(['import routes.caddy {remote_host}']);
    const asked = [...domain.matchAll(/header\(\{'([^']+)': '\*'\}\)/g)].map((m) => m[1]);
    expect(asked).toEqual(['X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto', 'X-Real-Ip', 'Forwarded', 'Via', 'Cf-Connecting-Ip', 'True-Client-Ip']);
    expect(domain).toMatch(/handle @between \{\n respond ".*" 403\n \}\n\n handle \{\n import /);
    expect(domain).toContain('\nhttps://{$S2U_NAME} {');
  });

  it('by a tunnel: the one address it names, on a port of this computer alone', () => {
    expect(tunnel.match(/import .*/g)).toEqual(['import routes.caddy {http.request.header.Cf-Connecting-Ip}']);
    expect(tunnel).toContain('\nhttp://:5344 {\n bind 127.0.0.1\n');
    const rule = /\.matches\('(.+)'\)/.exec(tunnel)![1]!;
    for (const [value, good] of [['203.0.113.7', true], ['2001:db8::7', true], ['', false], ['203.0.113.7,198.51.100.9', false], ['203.0.113.7, 198.51.100.9', false], ['localhost', false], ['{x}', false]] as const) {
      expect(new RegExp(rule).test(value), value).toBe(good);
    }
    expect(tunnel).toMatch(/@unknown not expression .*\n handle @unknown \{\n respond ".*" 403\n \}/);
    expect(tunnel).toMatch(/@elsewhere not host \{\$S2U_NAME\}\n handle @elsewhere \{\n respond ".*" 403\n \}/);
  });
});

describe('the friends\' setting: what is reachable', () => {
  it('the game server\'s routes by name, none of them a host\'s or the operator\'s', () => {
    const paths = /@server path (.*)/.exec(routes)![1]!.split(' ');
    expect(paths).toEqual(['/account', '/account/*', '/lobby', '/lobby/*', '/modern', '/modern/*', '/rooms', '/rooms/*', '/health', '/texts', '/texts/*',
      '/replays', '/replays/*', '/api', '/api/*', '/clan', '/clan/*', '/maps', '/ws']);
  });

  it('no disc file: that is asked before any file is looked for', () => {
    expect(routes).toContain('@disc path /maps/* *.zdb *.zar *.zed *.rdr *.pss *.mps *.m2v *.iso\n handle @disc {\n respond "not found" 404\n }');
    expect(routes.indexOf('handle @disc')).toBeLessThan(routes.indexOf('file_server'));
    for (const f of [domain, tunnel]) expect(f.match(/root .*/g)).toEqual(['root * dist/viewer']);
  });

  it('a player\'s and a match\'s link open their own document, whatever the name ends in', () => {
    for (const what of ['player', 'match']) {
      const block = `@${what} path /${what}/*\n handle @${what} {\n header Cache-Control "no-cache"\n rewrite * /leaderboard/${what}/index.html\n file_server {\n disable_canonical_uris\n }\n }`;
      expect(routes).toContain(block);
      expect(routes.indexOf(block)).toBeLessThan(routes.indexOf('@named'));
      expect(readFileSync(join(FRIENDS, `../packages/viewer/leaderboard/${what}/index.html`), 'utf8')).toContain('<script type="module"');
    }
  });

  it('neither has a door for the operator open', () => {
    for (const f of [domain, tunnel]) expect(f).toMatch(/^\s*\{\n admin off\n/);
  });
});

describe('the friends\' example', () => {
  const lines = new Map(example.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  it('lets friends sign up, comes without a word, and listens to this computer alone', () => {
    expect(Object.fromEntries(lines)).toEqual({
      S2U_NAME: 'play.example.com', ALLOWED_ORIGINS: 'https://play.example.com', S2U_PAGE_SERVER_WORD: '', S2U_SIGN_UP: 'open',
      SOCOM_DISC: '', DATA_DIR: '', HOST: '127.0.0.1', PORT: '8787', TRUST_PROXY: '1',
    });
  });

  it('names every setting the files ask for, and git keeps the filled one out', () => {
    for (const f of [routes, domain, tunnel]) for (const [, name] of f.matchAll(/\{\$(\w+)[:}]/g)) expect([...lines.keys()]).toContain(name);
    expect(readFileSync(join(FRIENDS, '../../.gitignore'), 'utf8').split(/\r?\n/)).toContain('/socomlegacy/friends/friends.env');
  });
});
