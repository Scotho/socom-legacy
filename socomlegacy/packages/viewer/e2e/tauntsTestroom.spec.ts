/**
 * Chris's `/testroom` taunts spec (his `e2e/taunts.spec.ts` on `chris/all-map-validation` at 18e3cc21, kept as he wrote
 * it below this comment), beside main's menu-flow `taunts.spec.ts`: main's walks LOGIN, ONLINE > OPTIONS > SETUP TAUNTS
 * and the lobby-launched match; this one plays `/testroom` from the ISO, on the run's validation map (`S2U_VALIDATION_MAP`),
 * with his corrections -- the selected vocal checked against the disc's character mapping and its stream, the native
 * repeat gate before a cancel pulse, legal damaging equipment prepared through the original Armory, dry test ground
 * before a grenade death. Both exist because the two pages are to be equivalent (OT.R43, the owner 2026-10-09 00:15Z:
 * `docs/plans/2026-10-02-online-path-target.md`, landing on main after 5091553d): the taunts are checked on each.
 * Taken onto main by the all-map integration (2026-10-08, `agent/chris-integration`); not yet run against main.
 */
import {test} from './independentClients';
import { controllerPulseScript, EDITOR_PULSE_MS, type ControllerPulse } from './controllerPulse';
import { CHAT_REPEAT_SECONDS } from '../src/tauntMenu';
import { VOICE_TALK_LOCKOUT_READING } from '../src/voice/talkInput';
import {validationMap} from './validationMaps';
const validationMapId=validationMap();
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import type {} from '../src/hook';
import { localPort } from './ports';
import { FsAssetSource } from '@s2u/archive/node';
import { parseRdr, readZarMembers } from '@s2u/archive';
import { missionSoundBlocks, parseStreamEntries, streamFor } from '@s2u/sound';
import { readTauntData, type TauntData } from '../src/tauntData';
import { readTacticalSoundGroups, type TacticalGroupDefinition } from '../src/tacticalSounds';
import { damagingEquipmentSlot, prepareDamagingEquipment } from './weaponExchangeSetup';
import { crouchedRoomSelfKill } from './roomOwnFrag';
const iso = process.env.SOCOM_ISO, disc = process.env.SOCOM_DISC;
let server: ChildProcess;
let originalTaunts: TauntData, originalGroups: TacticalGroupDefinition[];
let originalStreams: ReturnType<typeof parseStreamEntries>;
test.skip(!iso || !disc || !existsSync(iso), 'requires the locally supplied ISO and extracted RUN');
test.beforeAll(async () => {
  const source = new FsAssetSource(disc!);
  originalTaunts = await readTauntData(source, `RUN/${validationMapId}.ZDB`);
  const script = (await readZarMembers(source, 'RUN/SOUNDRDR.ZAR', ['sounds.rdr'])).get('sounds.rdr');
  expect(script).toBeDefined();
  const root = parseRdr(script!);
  originalStreams = parseStreamEntries(root);
  const names = Object.values(originalTaunts.vocals).flat(2).flatMap(v => v ? [v.sound] : []);
  originalGroups = readTacticalSoundGroups(root, names, n => !!streamFor(originalStreams, missionSoundBlocks(validationMapId), n));
  server = spawn(process.execPath, ['--import', 'tsx', 'packages/viewer/e2e/weaponExchangeServer.ts'], {
    cwd: fileURLToPath(new URL('../../..', import.meta.url)),
    env: { ...process.env, SOCOM_DISC: disc, HOST: '127.0.0.1', PORT: String(localPort()), MAPS: validationMapId, ROUND_SECONDS: '120' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('taunt test server startup timed out')), 60000);
    server.stdout!.on('data', b => { if (String(b).includes('"listening"')) { clearTimeout(timer); resolve(); } });
    server.stderr!.on('data', b => console.error(String(b)));
    server.once('exit', n => { clearTimeout(timer); reject(Error(`taunt server exited ${n}`)); });
  });
});
test.afterAll(async () => { if (server?.exitCode === null) { server.kill(); await new Promise<void>(r => server.once('exit', () => r())); } });

type GrenadePlacement = { request: number; ok: true; actor: number; team: 'seal' | 'terrorist'; char: number; nextChar: number;
  source: 'current' | 'original-spawn' | 'original-respawn' | 'fixture-ground'; candidateSide: 0 | 1 | null; candidatePool: 'slots' | 'respawns' | null;
  slotIndex: number | null; placedAt: [number, number, number]; kit: number[] };
let placementRequest = 0;
function prepareGrenadePlacement(actor: number): Promise<GrenadePlacement> {
  const request = ++placementRequest;
  return new Promise((resolve, reject) => {
    const receive = (message: GrenadePlacement | { request: number; error: string }) => {
      if (message.request !== request) return;
      clearTimeout(timer); server.off('message', receive);
      if ('error' in message) reject(Error(message.error)); else resolve(message);
    };
    const timer = setTimeout(() => { server.off('message', receive); reject(Error('taunt grenade placement timed out')); }, 15000);
    server.on('message', receive); server.send({ actor, request });
  });
}
type TestWindow = Window & { tauntPad: { buttons: { pressed: boolean; value: number; touched: boolean }[] }; tauntPulse: number | null; tauntPulseGate: ControllerPulse | null; __s2uCreateControllerPulse: (holdMs: number) => ControllerPulse; tauntWire: { direction: string; message: Record<string, unknown> }[] };
async function buttons(p: Page, down: number[]) {
  await p.bringToFront();
  await p.evaluate(async indices => {
    (window as unknown as TestWindow).tauntPad.buttons.forEach((b, i) => { b.pressed = indices.includes(i); b.value = b.pressed ? 1 : 0; b.touched = b.pressed; });
    await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  }, down);
}
async function press(p: Page, button: number) {
  await p.bringToFront();
  await expect.poll(() => p.evaluate(() => window.__viewer.loading().blocked), { timeout: 120000 }).toBe(false);
  if (await p.evaluate(() => window.__viewer.armory().open)) await expect.poll(() => p.evaluate(() => window.__viewer.armory().taking)).toBe(true);
  if ((await state(p)).editor) await expect.poll(() => state(p).then(s => s.editorTaking)).toBe(true);
  if (button === 1 || (await state(p)).open || (await state(p)).editorTaking) {
    // R295(a) (a browser instrument, product track): an opening tap made inside the shared TeamCommand timer is kept
    // from the menu and, released inside it, opens nothing (`./voice/talkInput` routeA) -- so a closed menu's tap waits
    // the timer out by its own reading (`teamCommandHold`, R182), never by a fixed wall-clock guess.
    if (button === 1 && !(await state(p)).open) await expect.poll(() => state(p).then(s => s.teamCommandHold), { timeout: 20000 }).toBe(0);
    await p.evaluate(async ({ index, editorHoldMs }) => {
      const w = window as unknown as TestWindow, b = w.tauntPad.buttons[index]!;
      b.pressed = b.touched = true; b.value = 1;
      w.tauntPulseGate = w.__s2uCreateControllerPulse(window.__viewer.taunts().editorTaking ? editorHoldMs : 0);
      w.tauntPulse = index;
      await new Promise<void>((done, fail) => {
        const timer = setTimeout(() => fail(Error('controller pulse was not polled')), 5000);
        const check = (): void => { if (w.tauntPulse === null) { clearTimeout(timer); done(); } else requestAnimationFrame(check); };
        requestAnimationFrame(check);
      });
    }, { index: button, editorHoldMs: EDITOR_PULSE_MS });
    // Triangle closes on release. Let the real polling loop observe that release
    // before waiting out the native .3-second reopen delay (slow rendered frames).
    // R295(a): the 350 ms stays as a floor (it also outlasts the open menu's .2 s navigation delay, which the page does
    // not expose); the close's 0.3 s itself is then waited out by its reading -- every open->closed edge locks the
    // shared timer (`./voice/talkInput` routeA), which ends with or after the menu's own reopen hold, and forced closes
    // stack it -- so a slow frame or a stacked hold cannot outlast a fixed wait (a guard only: not the cause of R220's hub red; see the pulse below).
    await p.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await p.waitForTimeout(350);
    await expect.poll(() => state(p).then(s => s.teamCommandHold), { timeout: 20000 }).toBe(0);
    return;
  }
  await buttons(p, [button]); if (button !== 1) await p.waitForTimeout(65);
  await buttons(p, []); await p.waitForTimeout(250); // Native TCM navigation input delay is .2s.
}
const state = (p: Page) => p.evaluate(() => window.__viewer.taunts());
const gameplay = (p: Page) => p.evaluate(() => (window as unknown as TestWindow).tauntWire.filter(e => e.direction === 'out' && ['fire', 'throw'].includes(String(e.message.type))).length);

test(`${validationMapId}: ISO two clients: original taunts, saved editor, recipient audio and input ownership`, async ({ clientContext }, info) => {
  test.setTimeout(600000);
  const errors: string[] = [];
  const open = async (name: string) => {
    const context = await clientContext({ viewport: { width: 640, height: 448 } });
    await context.addInitScript({ content: controllerPulseScript() });
    await context.addInitScript(n => {
      localStorage.setItem('s2u.mp.name', n); localStorage.setItem('s2u.viewer.online', 'off'); localStorage.setItem('s2u.viewer.panelOpen', '1');
      const w = window as unknown as TestWindow;
      const pad = { id: 'Simulated controller', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })) };
      w.tauntPad = pad; w.tauntWire = []; w.tauntPulse = null; w.tauntPulseGate = null;
      let releasing = false;
      Object.defineProperty(Navigator.prototype, 'getGamepads', { value: () => {
        if (w.tauntPulse !== null && !releasing && w.tauntPulseGate!.sample(performance.now())) {
          const index = w.tauntPulse; releasing = true;
          // Release after the real polling frame finishes, never before that frame observes the tap.
          // R295(a): a TASK, not a microtask -- the page has more than one poller per frame (`?devmode`'s
          // `pressFrameSwitch` runs its own animation-frame loop, LATER 1219), and a microtask after the first poll
          // released the tap before the game's own poll later in the same frame saw it (hub d3d11, 3 of 3 at the first opening tap of the ownership loop;
          // the consuming stack was PressFrameSwitch.poll). A frame's animation-frame callbacks run in one rendering
          // step, so every poller in it sees the tap; it is normally gone by the next frame (a starved thread may show it one frame more, far under the 0.3 s hold).
          setTimeout(() => { const b = pad.buttons[index]!; b.pressed = b.touched = false; b.value = 0; w.tauntPulse = null; releasing = false; }, 0);
        }
        return [pad, null, null, null];
      } });
      const Socket = window.WebSocket;
      window.WebSocket = class extends Socket {
        constructor(...args: ConstructorParameters<typeof WebSocket>) { super(...args); this.addEventListener('message', e => { try { const m = JSON.parse(e.data); if (['taunt', 'roundStart', 'spawn'].includes(m.type)) w.tauntWire.push({ direction: 'in', message: m }); } catch { /* snapshot */ } }); }
        override send(data: string | ArrayBufferLike | Blob | ArrayBufferView) { if (typeof data === 'string') { try { const m = JSON.parse(data); if (['taunt', 'fire', 'throw'].includes(m.type)) w.tauntWire.push({ direction: 'out', message: m }); } catch { /* snapshot */ } } super.send(data); }
      };
    }, name);
    const p = await context.newPage(); p.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    await p.goto(`/testroom?mode=play&map=${validationMapId}&devmode`); await p.waitForFunction(() => !!window.__viewer);
    await p.locator('#disc-page-file').setInputFiles(iso!);
    await expect.poll(() => p.evaluate(() => window.__viewer.audio().map), { timeout: 120000 }).toBe(validationMapId);
    await expect.poll(() => p.evaluate(() => window.__viewer.loading().blocked), { timeout: 120000 }).toBe(false);
    await expect.poll(() => p.evaluate(() => window.__viewer.armory().taking), { timeout: 120000 }).toBe(true);
    await expect.poll(() => state(p).then(s => s.defaults.length), { timeout: 120000 }).toBe(5);
    await expect.poll(() => p.evaluate(() => window.__viewer.loading().blocked), { timeout: 120000 }).toBe(false);
    console.log(`${name}: ISO ready`); return p;
  };
  const preparedKits = new Map<Page, number[]>();
  const finishArmory = async (p: Page) => {
    await press(p, 0); await expect.poll(() => p.evaluate(() => window.__viewer.armory().screen)).toBe('row');
    const before = await p.evaluate(() => { const a = window.__viewer.armory(); return a.kits[a.committed!]!; });
    // Test preparation through original team/map-constrained Armory inputs.
    // Preserve the selected firearms; this taunt test does not request M14.
    const prepared = await prepareDamagingEquipment({ read: () => p.evaluate(() => window.__viewer.armory()), press: n => press(p, n) });
    expect(prepared.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(damagingEquipmentSlot(prepared)).toBeGreaterThanOrEqual(2);
    // Draft readiness only: an unchanged default kit has no pending override.
    // The body may still carry the offline kit until the server's first spawn.
    await expect.poll(() => p.evaluate(original => {
      const pending = window.__viewer.loadout().pending, a = window.__viewer.armory();
      return { pendingOrOriginal: pending ?? original, committed: a.kits[a.committed!] };
    }, before)).toEqual({ pendingOrOriginal: prepared, committed: prepared });
    preparedKits.set(p, prepared);
    await press(p, 12); await press(p, 0); await expect.poll(() => p.evaluate(() => window.__viewer.armory().open)).toBe(false);
  };
  const a = await open('TAUNT A'), b = await open('TAUNT B');
  for (const p of [a, b]) {
    await finishArmory(p); await p.locator('#online [data-online="local"]').click();
    await expect.poll(() => p.evaluate(() => window.__viewer.armory().taking)).toBe(true); await finishArmory(p);
    await p.locator('#panel-toggle').click();
  }
  // Finish the original launch countdown: its spawn correctly resets Chat, so menu assertions start afterward.
  for (const p of [a, b]) await expect.poll(() => p.evaluate(() => ({ state: window.__viewer.net!()?.state, waiting: window.__viewer.net!()?.waiting })), { timeout: 90000 }).toEqual({ state: 'open', waiting: false });
  for (const p of [a, b]) await expect.poll(() => p.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 60000 }).toBe(true);
  for (const p of [a, b]) {
    const prepared = preparedKits.get(p)!;
    await expect.poll(() => p.evaluate(() => window.__viewer.loadout().loadout)).toEqual(prepared);
    const id = await p.evaluate(() => window.__viewer.net!()!.id);
    // The server's own spawn is acceptance evidence, independently of the
    // local Armory draft or its pending kit. Check the entire equipped kit.
    await expect.poll(() => p.evaluate(player => (window as unknown as TestWindow).tauntWire
      .filter(e => e.direction === 'in' && e.message.type === 'spawn' && e.message.id === player).at(-1)?.message.kit, id)).toEqual(prepared);
    const equipment = await p.evaluate(() => window.__viewer.equipment().slots);
    const slot = damagingEquipmentSlot(prepared), item = equipment[slot - 2]!;
    expect(item.id).toBe(prepared[slot]); expect(['M67', 'HE']).toContain(item.name);
  }
  expect(await a.evaluate(() => window.__viewer.net!()!.team)).not.toBe(await b.evaluate(() => window.__viewer.net!()!.team));
  for (const [p, peer] of [[a, b], [b, a]]) {
    console.log(`Controller ownership and vocal: ${p === a ? 'A' : 'B'}`);
    // Hold BEFORE opening: cancelling a latched automatic trigger must not leave Fire ticking.
    const firingBefore = await gameplay(p!);
    await buttons(p!, [5]); await expect.poll(() => gameplay(p!), { timeout: 20000 }).toBeGreaterThan(firingBefore);
    await press(p!, 1); expect((await state(p!)).open).toBe(true);
    await expect(p!.locator('#panel')).toBeHidden(); await expect(p!.locator('#fullscreen')).toBeHidden();
    const stopped = await gameplay(p!); await p!.waitForTimeout(400); expect(await gameplay(p!)).toBe(stopped);
    await buttons(p!, [3, 5]); await p!.waitForTimeout(80); await buttons(p!, [5]);
    await p!.waitForTimeout(400); expect((await state(p!)).open).toBe(false); expect(await gameplay(p!)).toBe(stopped);
    await buttons(p!, []);
    // Test setup selects only an actual grenade already present in the equipped, server-accepted kit.
    expect(await p!.evaluate(() => {
      const item = window.__viewer.equipment().slots.find(s => s.name === 'M67' || s.name === 'HE')?.name;
      return item ? window.__viewer.selectItem(item as 'M67' | 'HE') : false;
    })).toBe(true);
    const grenades = await p!.evaluate(() => window.__viewer.grenade().left);
    await buttons(p!, [5]); await expect.poll(() => p!.evaluate(() => window.__viewer.grenade().phase)).toBe('holding');
    await press(p!, 1); expect((await state(p!)).open).toBe(true);
    await buttons(p!, [3, 5]); await p!.waitForTimeout(80); await buttons(p!, [5]); await p!.waitForTimeout(400); await buttons(p!, []);
    expect(await p!.evaluate(() => window.__viewer.grenade().phase)).toBe('ready');
    expect(await p!.evaluate(() => window.__viewer.grenade().left)).toBe(grenades); expect(await gameplay(p!)).toBe(stopped);
    expect(await p!.evaluate(() => window.__viewer.selectItem('rifle'))).toBe(true);
    await buttons(p!, [1]); await p!.waitForTimeout(400); await buttons(p!, []); expect((await state(p!)).open).toBe(false);
    // Circle held past 0.3 s was a talk (route A, `../src/voice/talkInput`): its end sets the TeamCommand timer to 1.3 s
    // (`VOICE_TALK_LOCKOUT_READING.teamCommand`, FUN_00236a50 D:L84677-84690), and a tap released inside it opens nothing.
    await p!.waitForTimeout(VOICE_TALK_LOCKOUT_READING.teamCommand * 1000 + 100);
    await press(p!, 1); expect((await state(p!)).open).toBe(true);
    await buttons(p!, [13]); await p!.waitForTimeout(450); await buttons(p!, []);
    expect((await state(p!)).root).toBeGreaterThan(1);
    // Held navigation can leave the original repeat gate active. Triangle's
    // release inside that gate is discarded, so issue this new tap after it.
    await p!.waitForTimeout(CHAT_REPEAT_SECONDS * 1000);
    await press(p!, 3); expect((await state(p!)).open).toBe(false); await p!.waitForTimeout(80);
    await press(p!, 1); await expect.poll(() => state(p!).then(s => s.open)).toBe(true);
    await press(p!, 13); await expect.poll(() => state(p!).then(s => s.root)).toBe(1);
    await press(p!, 0); await expect.poll(() => state(p!).then(s => s.depth)).toBe(1);
    await p!.screenshot({ path: info.outputPath(`taunts-${p === a ? 'a' : 'b'}.png`) });
    const count = (await state(peer!)).received.length, shots = await gameplay(p!);
    const beforeAudio = await Promise.all([p!, peer!].map(client => client.evaluate(() => window.__viewer.audio())));
    await buttons(p!, [0, 5]); await p!.waitForTimeout(350); await buttons(p!, [5]); await p!.waitForTimeout(350); await buttons(p!, []);
    await expect.poll(() => state(peer!).then(s => s.received.length)).toBe(count + 1);
    expect(await gameplay(p!)).toBe(shots);
    const echo = (await state(p!)).received.at(-1)!, remote = (await state(peer!)).received.at(-1)!;
    const event = await p!.evaluate(({ sender, request }) => (window as unknown as TestWindow).tauntWire
      .find(e => e.direction === 'in' && e.message.type === 'taunt' && e.message.sender === sender && e.message.request === request)?.message,
    { sender: echo.sender, request: echo.request });
    const player = await p!.evaluate(() => window.__viewer.net!()!);
    expect(event).toMatchObject({ sender: player.id, team: player.team, text: null });
    expect(['seal', 'terrorist']).toContain(event!.team);
    expect(Number.isInteger(event!.char)).toBe(true); expect(event!.char).toBeGreaterThanOrEqual(0); expect(event!.char).toBeLessThan(4);
    expect(Number.isInteger(event!.vocal)).toBe(true); expect(event!.vocal).toBeGreaterThanOrEqual(0); expect(event!.vocal).toBeLessThan(7);
    // READERM.ZAR/chartype.rdr selects character.rdr's CMD_MP_TAUNTn row.
    // Some rows name literal starred streams (MP51 mp51_terror1 TAUNT2 is
    // ^*PT_0124), so spelling alone establishes neither validity nor a group.
    const expected = originalTaunts.vocals[event!.team as 'seal' | 'terrorist'][event!.char as number]![event!.vocal as number];
    expect(expected).toBeTruthy();
    expect(echo.sound).toBe(expected!.sound); expect(remote.sound).toBe(echo.sound);
    expect(echo.result).toBe('played'); expect(remote.result).toBe('played');
    expect(remote.text).toContain(p === a ? 'TAUNT A' : 'TAUNT B');
    expect(echo.sender).toBe(player.id); expect(remote.sender).toBe(player.id); expect(remote.request).toBe(echo.request);
    const leaves = originalGroups.find(g => g.name === expected!.sound)?.members.map(m => m.name) ?? [expected!.sound];
    expect(leaves.length).toBeGreaterThan(0);
    for (const [index, client] of [p!, peer!].entries()) {
      const audio = await client.evaluate(() => window.__viewer.audio());
      // A group's native random leaf is local to each client. Verify each leaf
      // independently against the disc, without forcing matching random choices.
      expect(leaves).toContain(audio.streams.voice);
      expect(streamFor(originalStreams, missionSoundBlocks(validationMapId), audio.streams.voice!)).not.toBeNull();
      expect(audio.streams.available).toContain(audio.streams.voice);
      expect(audio.byName[audio.streams.voice!]).toBe((beforeAudio[index]!.byName[audio.streams.voice!] ?? 0) + 1);
      expect(audio.events.voice).toBe(beforeAudio[index]!.events.voice + 1);
    }
    expect((await state(peer!)).received).toHaveLength(count + 1);
    expect(await gameplay(p!)).toBe(shots);
  }
  console.log('Editor: open, save, cancel');
  await a.locator('#panel-toggle').click(); await a.locator('#setup-taunts').click();
  await expect.poll(() => state(a).then(s => s.editorReady)).toBe(true);
  await expect.poll(() => state(a).then(s => s.editorFocus)).toBe('SetTAUNT1');
  await expect.poll(() => state(a).then(s => s.editorTaking)).toBe(true);
  expect((await state(a)).editorAudio?.unlocked).toBe(true);
  await press(a, 0); await expect.poll(() => state(a).then(s => s.keyboardOpen)).toBe(true);
  for (let n = 0; n < 45; n++) await a.keyboard.press('Backspace');
  await a.keyboard.down('Shift'); await a.keyboard.type('CUSTOM TAUNT TEST'); await a.keyboard.up('Shift'); await a.keyboard.press('Enter');
  await expect.poll(() => state(a).then(s => s.keyboardOpen)).toBe(false);
  await expect.poll(() => state(a).then(s => s.editorTaking)).toBe(true);
  await press(a, 0); await expect.poll(() => state(a).then(s => s.keyboardOpen)).toBe(true);
  await a.keyboard.type('cancelled draft'); await press(a, 3);
  await expect.poll(() => state(a).then(s => s.keyboardOpen)).toBe(false);
  await a.screenshot({ path: info.outputPath('setup-taunts.png') });
  // Original Return button: cycle Up from Taunt1 to Return, then Cross. Triangle cancels keyboard editing.
  await press(a, 12); await expect.poll(() => state(a).then(s => s.editorFocus)).toBe('return'); await press(a, 0);
  await expect.poll(() => state(a).then(s => s.editor)).toBe(false);
  // On main the five are the card's, written when RETURN closes the editor (`../src/tauntEditor` `frame` -> `save`;
  // `../src/main` `saved` re-reads them): the committed text saved, the cancelled draft not.
  await expect.poll(() => state(a).then(s => s.custom[0])).toBe('CUSTOM TAUNT TEST');
  const count = (await state(b)).received.length;
  await press(a, 1); expect((await state(a)).open).toBe(true);
  await press(a, 13); expect((await state(a)).root).toBe(1);
  await press(a, 0); expect((await state(a)).depth).toBe(1);
  await press(a, 13); expect((await state(a)).row).toBe(1); await press(a, 0);
  console.log('Custom confirmation', await state(a));
  await expect.poll(() => state(b).then(s => s.received.length)).toBe(count + 1);
  expect((await state(b)).received.at(-1)).toMatchObject({ text: 'TAUNT A : CUSTOM TAUNT TEST', sound: null, result: 'text' });
  // Browser test arrangement: retain the current dry floor, then check original
  // same-team start/respawn coordinates, then other-side coordinates as fixture
  // ground only. This is not a native spawn or controller movement and never
  // changes the player's team, character, spent ammo/HP, kit or water rules.
  const preserved = () => a.evaluate(() => ({ kit: window.__viewer.loadout().loadout, health: window.__viewer.hud().model.health,
    magazine: window.__viewer.fire().magazine, grenades: window.__viewer.grenade().leftByItem,
    team: window.__viewer.net!()!.team, char: window.__viewer.loadout().bodyType, nextChar: window.__viewer.loadout().type, yaw: window.__viewer.look().bodyYaw }));
  const beforePlacement = await preserved(), actor = await a.evaluate(() => window.__viewer.net!()!.id);
  const placement = await prepareGrenadePlacement(actor!);
  await info.attach('taunt-grenade-placement.json', { body: JSON.stringify(placement, null, 2), contentType: 'application/json' });
  expect(placement.ok).toBe(true); expect(placement.actor).toBe(actor);
  expect(['current', 'original-spawn', 'original-respawn', 'fixture-ground']).toContain(placement.source);
  expect(placement.team).toBe(beforePlacement.team); expect(placement.char).toBe(beforePlacement.char); expect(placement.nextChar).toBe(beforePlacement.nextChar);
  if (placement.source === 'current') {
    expect(placement.candidateSide).toBeNull(); expect(placement.candidatePool).toBeNull(); expect(placement.slotIndex).toBeNull();
  } else {
    const ownSide = placement.team === 'seal' ? 0 : 1;
    expect(placement.candidateSide).toBe(placement.source === 'fixture-ground' ? 1 - ownSide : ownSide);
    expect(placement.slotIndex).toBeGreaterThanOrEqual(0);
    if (placement.source === 'fixture-ground') expect(['slots', 'respawns']).toContain(placement.candidatePool);
    else expect(placement.candidatePool).toBe(placement.source === 'original-spawn' ? 'slots' : 'respawns');
  }
  expect(placement.kit).toEqual(beforePlacement.kit);
  // Both hooks expose walk.feet() (main.ts), not raw snapshots. Compare both sides at the exact float32 precision of net/codec.ts.
  await expect.poll(() => a.evaluate(() => window.__viewer.net!()!.feet?.map(Math.fround))).toEqual(placement.placedAt.map(Math.fround));
  await expect.poll(() => a.evaluate(() => window.__viewer.feet()?.map(Math.fround))).toEqual(placement.placedAt.map(Math.fround));
  expect(await preserved()).toEqual(beforePlacement);
  // A real server-validated self grenade exercises death and the next classic-round spawn.
  // Four game frames' hold, 0.134 s (power .19; LATER 1302: was four 60 Hz ticks, .185, before the two dead frames): the weakest lob the release request takes (PAR-20 D10, research 256 s1).
  // B-06 (merge 7967d16bee) refuses a weak STANDING lob at some MP2 start slots and latches the aim origin at the select
  // (LATER 1357): the self-kill is WXO-OWNFRAG's crouched toss (`./roomOwnFrag`, from SELFKILL-CROUCH's crouch-and-settle):
  // crouched and settled before the frag is taken up, at OWN_FRAG_PITCH, each frag asserted to have left the hand (a
  // ThrowInfo; a refusal faces 90 deg on), and a frag thrown that does not kill named "thrown, no death within N s".
  await crouchedRoomSelfKill(a, 'tauntsTestroom A', {
    alive: () => a.evaluate(() => window.__viewer.weaponSelect().gate.alive), frags: 5, deathMs: 5000,
    // The old loop's full 5 s after each throw, kept: the death poll returns at the gate's flip, but the Chat menu's dead
    // state follows a beat later -- pressed at the flip it opens a living menu (root 0, box/release-reds-c699334b3).
    afterThrow: async () => { if (!(await state(a)).open) await press(a, 1); await a.waitForTimeout(5000); },
  });
  expect(await a.evaluate(() => window.__viewer.weaponSelect().gate.alive)).toBe(false);
  // AD-10 (research 227 §2.9): the dead open the Chat menu online, on TEAMMATES; a and b are on opposite sides (above),
  // so a has no teammate, TEAMMATES is not drawn and the menu opened on it closes the frame after (FUN_00231690 case 1).
  // That it opened: the hook's `root` is set at each opening (`TauntMenu`'s cursor, kept through a close) -- not
  // TEAMMATES (3) before the press (a living player's menu opens on TACTICAL ORDERS), TEAMMATES after it.
  const deadBefore = await state(a);
  expect([deadBefore.open, deadBefore.root === 3]).toEqual([false, false]);
  await press(a, 1);
  await expect.poll(() => state(a).then((s) => [s.open, s.roots, s.root])).toEqual([false, [], 3]);
  await expect.poll(() => a.evaluate(() => window.__viewer.weaponSelect().gate.alive), { timeout: 150000 }).toBe(true);
  expect((await state(a)).open).toBe(false); expect((await state(a)).custom[0]).toBe('CUSTOM TAUNT TEST');
  const before = (await state(a)).custom;
  await a.reload(); await a.waitForFunction(() => !!window.__viewer); await a.locator('#disc-page-file').setInputFiles(iso!);
  await expect.poll(() => a.evaluate(() => window.__viewer.audio().map), { timeout: 120000 }).toBe(validationMapId);
  await expect.poll(() => state(a).then(s => s.defaults.length), { timeout: 120000 }).toBe(5);
  expect((await state(a)).custom).toEqual(before);
  expect(errors).toEqual([]);
  await info.attach('taunt-checks.json', { body: JSON.stringify({ a: await state(a), b: await state(b), physicalControllers: 'not tested', errors }, null, 2), contentType: 'application/json' });
  await a.context().close(); await b.context().close();
});
