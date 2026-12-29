// Exercise Prereq inside Codex's actual MCP client, with two ephemeral threads
// in separate projects. Never start a model turn or use a real client profile.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const entry = resolve(process.argv[2] || 'dist/pkg/prereq.cjs');
const command = process.argv[3] || process.execPath;
const root = mkdtempSync(join(tmpdir(), 'prereq-host-'));
const notes = join(root, 'private test notebook');
const env = {
  HOME: root, USERPROFILE: root, CODEX_HOME: join(root, '.codex'), PATH: process.env.PATH,
  ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
};
const projects = ['Search project', 'Reader project'].map(name => join(root, name));

function host() {
  const child = spawn('codex', ['app-server'], { env, cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.resume();
  const pending = new Map();
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  let id = 0;
  const fail = error => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  child.once('error', fail);
  child.once('exit', () => fail(new Error('Codex closed during a request.')));
  const input = createInterface({ input: child.stdout });
  input.on('line', line => {
    const event = JSON.parse(line);
    if (event.method && event.id !== undefined) {
      send({ id: event.id, error: { code: -32601, message: 'No interactive approvals in this test.' } });
      return;
    }
    const request = pending.get(event.id);
    if (!request) return;
    pending.delete(event.id);
    if (event.error) request.reject(new Error(event.error.message));
    else request.resolve(event.result);
  });
  function request(method, params) {
    return new Promise((resolve, reject) => {
      const ticket = ++id;
      const timeout = setTimeout(() => {
        pending.delete(ticket);
        reject(new Error('Timed out during ' + method));
      }, 15000);
      pending.set(ticket, {
        resolve: value => { clearTimeout(timeout); resolve(value); },
        reject: error => { clearTimeout(timeout); reject(error); },
      });
      send({ id: ticket, method, params });
    });
  }
  return {
    async start() {
      await request('initialize', {
        clientInfo: { name: 'prereq_check', version: '1' }, capabilities: { experimentalApi: true },
      });
      send({ method: 'initialized', params: {} });
    },
    async thread(cwd) {
      const { thread } = await request('thread/start', { cwd, ephemeral: true });
      const { data } = await request('mcpServerStatus/list', { threadId: thread.id, serverName: 'prereq', detail: 'toolsAndAuthOnly' });
      const server = data.find(s => s.name === 'prereq');
      assert.deepEqual(Object.keys(server?.tools ?? {}).sort(), ['propose_forget', 'propose_note', 'recall', 'resolve_note']);
      return async (tool, args, error = false) => {
        const response = await request('mcpServer/tool/call', { threadId: thread.id, server: 'prereq', tool, arguments: args });
        assert.equal(!!response.isError, error, response.content[0]?.text);
        if (!error) return response.structuredContent ?? JSON.parse(response.content[0].text);
      };
    },
    async stop() {
      input.close();
      if (child.exitCode !== null || child.signalCode) return;
      const exited = once(child, 'exit');
      child.stdin.end();
      child.kill();
      await exited;
    },
  };
}

async function withHost(action) {
  const app = host();
  try { await app.start(); await action(app); }
  finally { await app.stop(); }
}

try {
  for (const dir of [env.CODEX_HOME, ...projects]) mkdirSync(dir, { recursive: true });
  execFileSync('codex', [
    'mcp', 'add', 'prereq', '--env', 'PREREQ_HOME=' + notes, '--', command, entry,
  ], { cwd: root, env, stdio: 'pipe' });
  const query = { topic: 'request order' };
  const note = {
    project: 'Search', concept: 'Request order', basis: 'helped',
    observation: 'I needed a hint to explain why old search results can overwrite new ones.',
    question: 'What if you search for A, then B, then A again?',
  };
  let abandoned;
  await withHost(async app => {
    const search = await app.thread(projects[0]);
    const reader = await app.thread(projects[1]);
    const initial = await search('recall', query);
    assert.equal(initial.mode, 'explain');
    assert.equal(initial.nextPractice, undefined);
    assert.deepEqual(initial.notes, []);
    const draft = await search('propose_note', note);
    assert.equal(draft.status, 'pending');
    const revision = await search('resolve_note', {
      draftId: draft.draftId, decision: 'revise', changes: { observation: 'I needed one hint about stale responses.' },
    });
    assert.deepEqual((await reader('recall', query)).notes, []);
    assert.equal(existsSync(notes), false);
    await search('resolve_note', { draftId: draft.draftId, decision: 'save' }, true);
    const kept = await search('resolve_note', { draftId: revision.draftId, decision: 'save' });
    assert.equal(kept.status, 'saved');
    const review = await reader('recall', { topic: 'stale response', mode: 'check' });
    assert.equal(review.notes[0]?.id, kept.id);
    assert.equal(review.notes[0]?.question, note.question);
    assert.match(review.nextPractice, /hint/);
    assert.equal((await reader('recall', query)).notes[0].question, undefined);
    const related = await reader('recall', { topic: 'Infinite scrolling', prerequisites: ['request ordering'] });
    assert.equal(related.notes[0].prerequisite, 'request ordering');
    assert.equal(related.notes[0].question, undefined);
    assert.deepEqual((await reader('recall', { topic: 'Infinite scrolling', mode: 'recall' })).notes, []);
    assert.deepEqual((await reader('recall', { topic: 'order of operations' })).notes, []);
    const declined = await reader('propose_note', note);
    assert.equal(declined.action, 'replace');
    assert.equal((await reader('resolve_note', { draftId: declined.draftId, decision: 'discard' })).status, 'discarded');
    abandoned = await search('propose_note', { ...note, concept: 'Cancellation' });
  });
  await withHost(async app => {
    const review = await app.thread(projects[1]);
    assert.deepEqual((await review('recall', { topic: 'Cancellation' })).notes, []);
    await review('resolve_note', { draftId: abandoned.draftId, decision: 'save' }, true);
    const { notes: [saved] } = await review('recall', { ...query, mode: 'recall' });
    assert.equal(saved.observation, 'I needed one hint about stale responses.');
    const removal = await review('propose_forget', { id: saved.id });
    assert.equal((await review('recall', query)).notes.length, 1);
    const result = await review('resolve_note', { draftId: removal.draftId, decision: 'forget' });
    assert.equal(result.status, 'forgotten');
    assert.deepEqual((await review('recall', query)).notes, []);
  });
  console.log('Codex passed — two projects, edits, approval, practice, decline, restart, abandoned draft and removal.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
