// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { detectDeviceClass, readDeviceSignals, type DeviceSignals } from '../src/deviceClass';
import { GRAPHICS_BACKEND_KEY } from '../src/graphicsBackend';

/**
 * VS-7 (the video settings plan, product track; VS.R1, the owner's word 2026-11-07: Automatic may detect an Xbox "when
 * certain"): the device class Automatic starts from -- a browser adaptation, no original. The Xbox bar: the user
 * agent's `Xbox` token and a Direct3D11 WebGL renderer string, or the token with no renderer string at all
 * (XBOX-TOKEN-NOSTRING, 2026-11-11), or the `SraKmd_` driver alone (XBOX-SRAKMD, 2026-11-10).
 */

const SERIES_X_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox One) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.6723.70 Safari/537.36 Edg/130.0.2849.56';
const EDGE_WINDOWS_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.59 Safari/537.36 Edg/142.0.3595.53';
const D3D11 = 'ANGLE (AMD, AMD Custom GPU 0405 Direct3D11 vs_5_0 ps_5_0, D3D11)';
const METAL = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)';
const RTX = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const IGPU = 'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)';

const signals = (s: Partial<DeviceSignals>): DeviceSignals => ({ userAgent: EDGE_WINDOWS_AGENT, renderer: IGPU, software: false, touch: false, xboxPick: false, ...s });

afterEach(() => { localStorage.clear(); });

describe('VS-7: the device class (VS.R1: the Xbox only when certain)', () => {
  it('the Series X agent with an ANGLE Direct3D11 renderer is xbox', () => {
    expect(detectDeviceClass(signals({ userAgent: SERIES_X_AGENT, renderer: D3D11 }))).toBe('xbox');
  });

  it('the Xbox token with a renderer string that is not Direct3D11 is not xbox: the same agent with a Metal renderer is a Mac', () => {
    expect(detectDeviceClass(signals({ userAgent: SERIES_X_AGENT, renderer: METAL }))).toBe('high');
  });

  it('XBOX-TOKEN-NOSTRING (VS.R1 under the main controller\'s call, 2026-11-11): the Xbox token with NO renderer string is xbox -- no string contradicts nothing', () => {
    expect(detectDeviceClass(signals({ userAgent: SERIES_X_AGENT, renderer: null }))).toBe('xbox');
    expect(detectDeviceClass(signals({ userAgent: SERIES_X_AGENT, renderer: '' }))).toBe('xbox');
    expect(detectDeviceClass(signals({ renderer: null }))).not.toBe('xbox');                  // no token, no string: not an Xbox
  });

  it('Direct3D11 alone is not xbox: a Windows Edge agent with D3D11 is standard', () => {
    expect(detectDeviceClass(signals({ userAgent: EDGE_WINDOWS_AGENT, renderer: D3D11 }))).toBe('standard');
    expect(detectDeviceClass(signals({ userAgent: 'Mozilla/5.0 (XboxLike) Edg/130', renderer: D3D11 }))).toBe('standard');   // the token as a word only
  });

  it('XBOX-SRAKMD: the console\'s own driver in the renderer string is xbox on its own, whatever the agent', () => {
    // b0's read of central's client_errors (2026-11-10): v0.4.18 pages on this renderer string drew WebGPU on Automatic and
    // lost the device, so their agent carried no `Xbox` token. The Series S's name is the same driver's (an assumption).
    const ARDEN = 'ANGLE (Microsoft, SraKmd_arden (0x0000D000) Direct3D11 vs_5_0 ps_5_0, D3D11)';
    expect(detectDeviceClass(signals({ userAgent: EDGE_WINDOWS_AGENT, renderer: ARDEN }))).toBe('xbox');
    expect(detectDeviceClass(signals({ userAgent: SERIES_X_AGENT, renderer: ARDEN }))).toBe('xbox');
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (Microsoft, SraKmd_lockhart (0x0000D001) Direct3D11 vs_5_0 ps_5_0, D3D11)' }))).toBe('xbox');
    expect(detectDeviceClass(signals({ renderer: ARDEN, software: true, touch: true, deviceMemory: 2 }))).toBe('xbox');   // before the rest
    // Only the driver's name as a word with its underscore: another part's string is not an Xbox.
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (Microsoft, NotSraKmd_x Direct3D11, D3D11)' }))).toBe('standard');
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (Microsoft, SraKmd Direct3D11, D3D11)' }))).toBe('standard');
  });

  it('XBOX-SRAKMD: the driver named with no chip after it, but with its device number, is xbox on its own too', () => {
    // The second spelling seen in the perf reports (2026-12-23); the number here is made up.
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (Microsoft, SraKmd (0x0000D002) Direct3D11 vs_4_1 ps_4_1, D3D11)' }))).toBe('xbox');
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (Microsoft, NotSraKmd (0x0000D002) Direct3D11 vs_4_1 ps_4_1, D3D11)' }))).toBe('standard');
  });

  it('the saved Xbox pick alone is xbox, whatever the agent and the renderer', () => {
    expect(detectDeviceClass(signals({ xboxPick: true }))).toBe('xbox');
    expect(detectDeviceClass(signals({ xboxPick: true, software: true, touch: true, deviceMemory: 2 }))).toBe('xbox');
  });

  it('software, touch and low memory, in that order', () => {
    expect(detectDeviceClass(signals({ software: true, touch: true, deviceMemory: 2 }))).toBe('software');
    expect(detectDeviceClass(signals({ touch: true, deviceMemory: 2 }))).toBe('touch');
    expect(detectDeviceClass(signals({ deviceMemory: 2 }))).toBe('lowMemory');
    expect(detectDeviceClass(signals({ deviceMemory: 3.5 }))).toBe('lowMemory');
    expect(detectDeviceClass(signals({ deviceMemory: 4 }))).toBe('standard');
  });

  it('high: a discrete desktop part named (RTX, GTX, Radeon RX, Arc) and deviceMemory 8; else standard', () => {
    expect(detectDeviceClass(signals({ renderer: RTX, deviceMemory: 8 }))).toBe('high');
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1080 Direct3D11 vs_5_0 ps_5_0, D3D11)', deviceMemory: 8 }))).toBe('high');
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (AMD, AMD Radeon RX 7800 XT Direct3D11 vs_5_0 ps_5_0, D3D11)', deviceMemory: 8 }))).toBe('high');
    expect(detectDeviceClass(signals({ renderer: 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', deviceMemory: 8 }))).toBe('high');
    expect(detectDeviceClass(signals({ renderer: RTX, deviceMemory: 4 }))).toBe('standard');
    expect(detectDeviceClass(signals({ renderer: RTX }))).toBe('standard');                  // memory unknown
    expect(detectDeviceClass(signals({ renderer: IGPU, deviceMemory: 8 }))).toBe('standard');
    expect(detectDeviceClass(signals({}))).toBe('standard');
  });

  it('MAC-SHARP: a Mac whose Apple chip is named starts high (Chrome, Edge and Firefox); touch, low memory, software and a masked name do not', () => {
    const of = (renderer: string, s: Partial<DeviceSignals> = {}) => detectDeviceClass(signals({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', renderer, ...s }));
    for (const chip of ['M1', 'M1 Pro', 'M2', 'M3 Max', 'M4', 'M10 Ultra']) expect(of(`ANGLE (Apple, ANGLE Metal Renderer: Apple ${chip}, Unspecified Version)`, { deviceMemory: 8 }), chip).toBe('high');
    expect(of('Apple M1, or similar')).toBe('high');                                      // Firefox: no device memory told; every such Mac has 8 GB or more
    expect(of(METAL, { touch: true, deviceMemory: 8 })).toBe('touch');                    // a tablet's chip is not meant
    expect(of(METAL, { deviceMemory: 2 })).toBe('lowMemory');
    expect(of(METAL, { software: true, deviceMemory: 8 })).toBe('software');
    expect(of(METAL, { xboxPick: true, deviceMemory: 8 })).toBe('xbox');
    // Safari names every Mac 'Apple GPU', an Intel one too; a phone's part and a virtual machine's are not a Mac's chip.
    for (const other of ['Apple GPU', 'Apple A17 Pro GPU', 'ANGLE (Apple, ANGLE Metal Renderer: Apple Paravirtual device, Unspecified Version)', 'ANGLE (Intel Inc., ANGLE Metal Renderer: Intel(R) Iris(TM) Plus Graphics, Unspecified Version)']) expect(of(other, { deviceMemory: 8 }), other).toBe('standard');
  });

  it('review F3: the Xbox class takes the Xbox measures beside the pick -- the worker let go after the load, the match released at the return', () => {
    const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf8');
    expect(src('matchMount.ts')).toMatch(/releaseWorkerAfterLoad = options\.releaseWorkerAfterLoad \?\? \(readGraphicsBackend\(\) === 'xbox' \|\| pageDeviceClass\(\) === 'xbox'\)/);
    expect(src('frontEnd.ts')).toMatch(/if \(releasesMatchOnReturn\(readGraphicsBackend\(\)\) \|\| pageDeviceClass\(\) === 'xbox'\) matchLoading\?\.release\(\)/);
  });

  it('PR #790 piece 2 (review F4): the Xbox class takes the loader\'s two new measures beside the pick -- requests one decoder at a time, a replaced mission cancelled', () => {
    const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf8');
    expect(src('matchMount.ts')).toMatch(/serialWorkerRequests = options\.serialWorkerRequests \?\? \(readGraphicsBackend\(\) === 'xbox' \|\| pageDeviceClass\(\) === 'xbox'\)/);
    expect(src('matchMount.ts')).toMatch(/cancelSupersededLoads = options\.cancelSupersededLoads \?\? \(readGraphicsBackend\(\) === 'xbox' \|\| pageDeviceClass\(\) === 'xbox'\)/);
  });

  it('readDeviceSignals: the agent, the probe\'s string and verdict, the memory and the saved Xbox pick', () => {
    const win = { navigator: { userAgent: SERIES_X_AGENT, deviceMemory: 8 } };
    expect(readDeviceSignals(win, () => ({ renderer: D3D11, software: false }))).toEqual({
      userAgent: SERIES_X_AGENT, renderer: D3D11, software: false, touch: false, deviceMemory: 8, xboxPick: false,
    });
    expect(readDeviceSignals(win, () => ({ renderer: 'SwiftShader', software: true })).software).toBe(true);
    // a browser that made no WebGL context at all: no string to class it by (the no-GPU notice still tells the player)
    expect(readDeviceSignals(win, () => ({ renderer: null, software: true })).software).toBe(false);
    expect(readDeviceSignals(win, () => { throw new Error('probe'); }).renderer).toBeNull();
    expect('deviceMemory' in readDeviceSignals({ navigator: { userAgent: '' } }, () => ({ renderer: null, software: false }))).toBe(false);
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    expect(readDeviceSignals(win, () => ({ renderer: METAL, software: false })).xboxPick).toBe(true);
  });
});
