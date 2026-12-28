import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { isUnexpectedToolEvent, killTree, launchChild } from './client';
import { withIsolatedProfile } from './isolation';

it('returns the real nonzero child result and flags structured child failures without retaining raw output', async () => {
  await withIsolatedProfile(async directory => {
    const result = await launchChild({ executable: process.execPath, args: ['-e', 'console.log(JSON.stringify({type:"error",message:"synthetic-secret"})); process.exitCode=7'],
      directory, env: process.env, prompt: '', timeoutMs: 5000 });
    expect(result).toMatchObject({ exitCode: 7, timedOut: false, outputError: true, outputErrorReason: 'CLIENT_ERROR_EVENT' });
    expect(JSON.stringify(result)).not.toContain('synthetic-secret');
  });
});
it('kills a timed-out child and its descendants before cleaning the private profile', async () => {
  let location = '';
  await withIsolatedProfile(async directory => {
    location = directory;
    const marker = join(directory, 'alive');
    const grandchild = `require('node:fs').appendFileSync(${JSON.stringify(marker)},'.');setInterval(()=>require('node:fs').appendFileSync(${JSON.stringify(marker)},'.'),30)`;
    const script = join(directory, 'child.cjs');
    writeFileSync(script, `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(grandchild)}],{stdio:'ignore'});setInterval(()=>{},1000)`);
    const result = await launchChild({ executable: process.execPath, args: [script], directory, env: process.env, prompt: '', timeoutMs: 700 });
    expect(result.timedOut).toBe(true); expect(result.exitCode).not.toBe(0);
    expect(existsSync(marker)).toBe(true);
    const stopped = readFileSync(marker, 'utf8'); await delay(200);
    expect(readFileSync(marker, 'utf8')).toBe(stopped);
  });
  expect(existsSync(location)).toBe(false);
  // Budget includes the 700ms child deadline, taskkill's existing 10s bound, ACL setup and rm retries.
}, 30_000);
it('rejects observed builtin tools in either actual-client event shape', () => {
  for (const type of ['command_execution', 'file_change', 'web_search', 'collab_tool_call', 'future_unknown_tool']) {
    expect(isUnexpectedToolEvent({ type: 'item.started', item: { type } })).toBe(true);
  }
  expect(isUnexpectedToolEvent({ type: 'item.started', item: { type: 'mcp_tool_call', server: 'unrelated', tool: 'agent_request' } })).toBe(true);
  expect(isUnexpectedToolEvent({ type: 'item.started', item: { type: 'mcp_tool_call', server: 'socom2legacy', tool: 'agent_request' } })).toBe(false);
  expect(isUnexpectedToolEvent({ type: 'item.completed', item: { type: 'agent_message', text: 'normal response' } })).toBe(false);
  expect(isUnexpectedToolEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } })).toBe(true);
  expect(isUnexpectedToolEvent({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__socom2legacy__agent_request' }] } })).toBe(false);
});
it('fails a synthetic child that emits a builtin event even if it would otherwise exit successfully', async () => {
  await withIsolatedProfile(async directory => {
    const result = await launchChild({ executable: process.execPath, args: ['-e', 'console.log(JSON.stringify({type:"item.completed",item:{type:"error",message:"synthetic warning"}}));console.log(JSON.stringify({type:"item.started",item:{type:"command_execution"}}))'],
      directory, env: process.env, prompt: '', timeoutMs: 5000 });
    expect(result.outputError).toBe(true); expect(result.outputErrorReason).toBe('NON_MCP_TOOL');
    expect(result.clientEvents?.firstUnexpected).toEqual({ kind: 'COMMAND_EXECUTION' });
    expect(result.clientEvents?.warningEvents).toBe(1);
    expect(result.clientEvents?.jsonLines).toBeGreaterThan(0);
  });
});
it('keeps nonfatal Codex warning bookkeeping separate from later allowed MCP execution', async () => {
  await withIsolatedProfile(async directory => {
    const script = 'console.log(JSON.stringify({type:"item.completed",item:{type:"error",message:"synthetic warning"}}));console.log(JSON.stringify({type:"item.completed",item:{type:"mcp_tool_call",server:"socom2legacy",tool:"agent_capabilities"}}));';
    const result = await launchChild({ executable: process.execPath, args: ['-e', script], directory, env: process.env, prompt: '', timeoutMs: 5000 });
    // LATER 3005: the reason first, so a red names the path that set the flag.
    expect(result.exitCode).toBe(0); expect(result.outputErrorReason).toBeUndefined(); expect(result.outputError).toBe(false); expect(result.nonMcpTool).toBeUndefined();
    expect(result.clientEvents?.warningEvents).toBe(1); expect(result.clientEvents?.unexpectedEvents).toBe(0);
    expect(isUnexpectedToolEvent({ type: 'item.completed', item: { type: 'error' } })).toBe(false);
  });
});
it('still fails a top-level fatal client error after warning bookkeeping', async () => {
  await withIsolatedProfile(async directory => {
    const script = 'console.log(JSON.stringify({type:"item.completed",item:{type:"error",message:"synthetic warning"}}));console.log(JSON.stringify({type:"turn.failed",error:{message:"synthetic fatal"}}));';
    const result = await launchChild({ executable: process.execPath, args: ['-e', script], directory, env: process.env, prompt: '', timeoutMs: 5000 });
    expect(result.outputError).toBe(true); expect(result.outputErrorReason).toBe('CLIENT_ERROR_EVENT'); expect(result.clientError).toBe(true); expect(result.nonMcpTool).toBeUndefined();
  });
});
it('delivers private interactive callback input and observes JSON events without retaining either', async () => {
  await withIsolatedProfile(async directory => {
    let observed = 0; const messages: string[] = [];
    const script = 'console.log("authorize-synthetic");process.stdin.once("data",b=>{console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:String(b)}}));process.exit(0)})';
    const result = await launchChild({ executable: process.execPath, args: ['-e', script], directory, env: process.env, prompt: '', timeoutMs: 5000,
      dialogue: async line => line === 'authorize-synthetic' ? 'private-callback' : undefined, onEvent: () => { observed++; }, onMessage: message => { messages.push(message.text); } });
    expect(result.exitCode).toBe(0); expect(observed).toBe(1); expect(JSON.stringify(result)).not.toContain('private-callback');
    expect(messages.join()).toContain('private-callback');
  });
});
it('LATER 3005: names the first path that set outputError, by a fixed name and never the child\'s text', async () => {
  // Each child waits, so the path's own stop() ends it and the order is the run's, not a race with its exit.
  const wait = 'setInterval(()=>{},1000);';
  const cases: { reason: string; script: string; dialogue?: () => Promise<string | undefined>; onEvent?: () => void }[] = [
    { reason: 'DIALOGUE_FAILED', script: `console.log("ask-synthetic");${wait}`, dialogue: async () => { throw Error('synthetic-dialogue'); } },
    { reason: 'EVENT_CALLBACK_FAILED', script: `console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"synthetic"}}));${wait}`,
      onEvent: () => { throw Error('synthetic-callback'); } },
    { reason: 'STDOUT_LIMIT', script: `process.stdout.write("x".repeat(9*1024*1024));${wait}` },
    { reason: 'STDERR_LIMIT', script: `process.stderr.write("x".repeat(9*1024*1024));${wait}` },
  ];
  for (const { reason, script, dialogue, onEvent } of cases) {
    await withIsolatedProfile(async directory => {
      const result = await launchChild({ executable: process.execPath, args: ['-e', script], directory, env: process.env, prompt: '', timeoutMs: 15_000, dialogue, onEvent });
      expect({ reason: result.outputErrorReason, outputError: result.outputError, timedOut: result.timedOut }, reason).toEqual({ reason, outputError: true, timedOut: false });
      expect(JSON.stringify(result), reason).not.toMatch(/synthetic|xxxx/);
    });
  }
}, 60_000);

// LATER 3005: the flaky case's own two lines, and a child that says when it is done.
const WARNING_THEN_MCP = ['{type:"item.completed",item:{type:"error",message:"synthetic warning"}}',
  '{type:"item.completed",item:{type:"mcp_tool_call",server:"socom2legacy",tool:"agent_capabilities"}}'];
const printLines = WARNING_THEN_MCP.map(line => `console.log(JSON.stringify(${line}));`).join('');
const markDone = (marker: string): string => `require("node:fs").writeFileSync(${JSON.stringify(marker + '.part')},String(process.pid));`
  + `require("node:fs").renameSync(${JSON.stringify(marker + '.part')},${JSON.stringify(marker)});`;
/** Holds this thread, as a descheduled worker or a long pause does under a whole gate's load, from inside launchChild's
 * set-up -- its signal listener is added after spawn() and before the prompt is written -- until the child has exited.
 * It waits on the child's own exit, not on a guessed delay: the child writes its pid as its last act; Windows then
 * reports an exited process as gone, Linux shows an unreaped one as a zombie (its files already closed). */
function holdAfterSpawnUntilChildExits(marker: string): AbortSignal {
  const signal = new AbortController().signal;
  const add = signal.addEventListener.bind(signal);
  signal.addEventListener = ((...args: Parameters<typeof add>) => { holdUntilExited(marker); add(...args); }) as typeof signal.addEventListener;
  return signal;
}
function holdUntilExited(marker: string): void {
  const sleep = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
  const deadline = Date.now() + 20_000;
  const gone = (pid: number): boolean => {
    if (process.platform === 'linux') {
      try { const stat = readFileSync(`/proc/${pid}/stat`, 'utf8'); return /^[ZX]/.test(stat.slice(stat.lastIndexOf(')') + 2)); } catch { return true; }
    }
    if (process.platform !== 'win32') return true; // no exact reading here: the margin below stands in for it
    try { process.kill(pid, 0); return false; } catch { return true; }
  };
  let pid = 0;
  for (;;) {
    if (Date.now() > deadline) throw Error('LATER 3005 hold: the child never finished');
    if (!pid && existsSync(marker)) pid = Number(readFileSync(marker, 'utf8'));
    if (pid && gone(pid)) break;
    sleep(10);
  }
  sleep(250); // the exited process's teardown (its handles closed) after its exit is observable
}
it('LATER 3005: a thread held past the child\'s exit before the empty prompt is written still reads a clean run', async () => {
  await withIsolatedProfile(async directory => {
    const marker = join(directory, 'done');
    const result = await launchChild({ executable: process.execPath, args: ['-e', printLines + markDone(marker)], directory, env: process.env, prompt: '',
      timeoutMs: 5000, signal: holdAfterSpawnUntilChildExits(marker) });
    expect(result.exitCode).toBe(0); expect(result.timedOut).toBe(false);
    expect(result.outputErrorReason).toBeUndefined(); expect(result.outputError).toBe(false);
    expect(result.clientEvents).toMatchObject({ jsonLines: 2, nonJsonLines: 0, warningEvents: 1, unexpectedEvents: 0 });
  });
}, 60_000);
it('LATER 3005: a prompt that cannot be delivered (the child gone first) stays an output error, named STDIN_ERROR', async () => {
  await withIsolatedProfile(async directory => {
    const marker = join(directory, 'done');
    const result = await launchChild({ executable: process.execPath, args: ['-e', printLines + markDone(marker)], directory, env: process.env, prompt: 'synthetic prompt',
      timeoutMs: 5000, signal: holdAfterSpawnUntilChildExits(marker) });
    expect(result.exitCode).toBe(0); expect(result.timedOut).toBe(false);
    expect(result.outputErrorReason).toBe('STDIN_ERROR'); expect(result.outputError).toBe(true);
  });
}, 60_000);
it('LATER 3005 guards: a line split across chunks, a last line with no newline and stderr between lines read clean', async () => {
  const [first, second] = WARNING_THEN_MCP.map(line => `JSON.stringify(${line})`);
  const scripts = {
    split: `const a=${first};process.stdout.write(a.slice(0,20));setTimeout(()=>process.stdout.write(a.slice(20)+"\\n"+${second}+"\\n"),300);`,
    noFinalNewline: `process.stdout.write(${first}+"\\n"+${second});`,
    stderrBetween: `console.log(${first});console.error(JSON.stringify({type:"error",message:"synthetic"}));console.log(${second});`,
  };
  for (const [name, script] of Object.entries(scripts)) {
    await withIsolatedProfile(async directory => {
      const result = await launchChild({ executable: process.execPath, args: ['-e', script], directory, env: process.env, prompt: '', timeoutMs: 5000 });
      expect({ exitCode: result.exitCode, reason: result.outputErrorReason, outputError: result.outputError }, name).toEqual({ exitCode: 0, reason: undefined, outputError: false });
      expect(result.clientEvents, name).toMatchObject({ jsonLines: 2, nonJsonLines: 0, warningEvents: 1, unexpectedEvents: 0 });
    });
  }
}, 60_000);

it('LATER 450: one process-tree kill serves the probe; ptyLogin and launchChild share it', () => {
  const sources = readdirSync(__dirname).filter(name => name.endsWith('.ts') && !name.endsWith('.test.ts'));
  expect(sources.filter(name => readFileSync(join(__dirname, name), 'utf8').includes('taskkill'))).toEqual(['client.ts']);
  expect(sources.filter(name => /process\.kill\(-/.test(readFileSync(join(__dirname, name), 'utf8')))).toEqual(['client.ts']);
  expect(readFileSync(join(__dirname, 'ptyLogin.ts'), 'utf8')).toMatch(/import \{[^}]*\bkillTree\b[^}]*\} from '\.\/client'/);
});
it.skipIf(process.platform === 'win32')('LATER 450: the shared kill ends a POSIX process group and rejects for a group already gone', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  const closed = new Promise(done => child.once('exit', done));
  await killTree(child.pid!); await closed;
  expect(child.signalCode).toBe('SIGKILL');
  await expect(killTree(child.pid!)).rejects.toThrow();
});
