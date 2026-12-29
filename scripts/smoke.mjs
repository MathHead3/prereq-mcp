// Exercise the same stdio transport used by real hosts. Always use an empty,
// disposable home, even when smoke-testing the installed executable.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import pkg from '../package.json' with { type: 'json' };

const command = process.argv[3] || process.execPath;
const entry = resolve(process.argv[2] || 'dist/pkg/prereq.cjs');
const root = mkdtempSync(join(tmpdir(), 'prereq-stdio-'));
const home = join(root, 'test data');
const clients = [];
async function connect(name) {
  const client = new Client({ name, version: '1' });
  const transport = new StdioClientTransport({
    command, args: [entry], env: { PREREQ_HOME: home, HOME: root, USERPROFILE: root },
  });
  clients.push(client);
  await client.connect(transport);
  assert.equal(client.getServerVersion().version, pkg.version);
  return client;
}
async function call(client, name, args, error = false) {
  const response = await client.callTool({ name, arguments: args });
  assert.equal(!!response.isError, error, response.content[0].text);
  if (!error) assert.deepEqual(response.structuredContent, JSON.parse(response.content[0].text));
  return response.structuredContent;
}
try {
  const first = await connect('first-host'), second = await connect('second-host');
  assert.deepEqual((await first.listTools()).tools.map(t => t.name),
    ['recall', 'propose_note', 'propose_forget', 'resolve_note']);
  assert.deepEqual((await first.listPrompts()).prompts.map(p => p.name), ['explain', 'check', 'remember']);
  const query = { topic: 'Request order' };
  const note = { project: 'Search', concept: query.topic, basis: 'helped',
    observation: 'After a hint, I explained why an old response could replace new results.',
    question: 'What if the same search runs twice?' };
  assert.deepEqual((await call(first, 'recall', query)).notes, []);
  const draft = await call(first, 'propose_note', note);
  assert.equal(draft.status, 'pending');
  const save = { draftId: draft.draftId, decision: 'save' };
  await call(second, 'resolve_note', save, true);
  assert.deepEqual((await call(second, 'recall', query)).notes, []);
  assert.equal(existsSync(home), false);
  const edited = await call(first, 'resolve_note', {
    draftId: draft.draftId, decision: 'revise', changes: { observation: 'I needed a hint about stale responses.' },
  });
  await call(first, 'resolve_note', save, true);
  const saved = await call(first, 'resolve_note', { draftId: edited.draftId, decision: 'save' });
  assert.equal(saved.status, 'saved');
  const match = await call(second, 'recall', { ...query, mode: 'check' });
  assert.equal(match.notes[0].question, note.question);
  assert.equal(match.notes[0].observation, 'I needed a hint about stale responses.');
  const transfer = await call(second, 'recall', {
    topic: 'Autocomplete', prerequisites: ['stale response', 'input events'],
  });
  assert.equal(transfer.notes.length, 1);
  assert.equal(transfer.notes[0].prerequisite, 'stale response');
  assert.equal(transfer.notes[0].question, undefined);
  assert.equal(transfer.nextPractice, undefined);
  assert.deepEqual((await call(second, 'recall', { topic: 'Autocomplete', mode: 'recall' })).notes, []);
  const replacement = await call(first, 'propose_note', note);
  assert.equal(replacement.action, 'replace');
  const forget = await call(second, 'propose_forget', { id: saved.id });
  assert.equal((await call(second, 'resolve_note', { draftId: forget.draftId, decision: 'forget' })).status, 'forgotten');
  await call(first, 'resolve_note', { draftId: replacement.draftId, decision: 'save' }, true);
  assert.deepEqual((await call(first, 'recall', query)).notes, []);
  console.log('Two stdio hosts passed — discovery, draft isolation, revision, approval, cross-topic recall, removal and stale writes.');
} finally {
  await Promise.all(clients.map(c => c.close()));
  rmSync(root, { recursive: true, force: true });
}
