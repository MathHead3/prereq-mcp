import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from '../src/server.js';
import { Session } from '../src/session.js';
import { Notebook } from '../src/store.js';

const input = { concept: 'Projections', observation: 'I remember dot products.', basis: 'self' };
async function connect(t, confirmation = 'chat', response) {
  const dir = mkdtempSync(join(tmpdir(), 'prereq-protocol-'));
  const book = new Notebook(join(dir, 'data'));
  const session = new Session(book);
  const server = createServer({ session, confirmation });
  const client = new Client({ name: 'test', version: '1' },
    { capabilities: response ? { elicitation: { form: {} } } : {} });
  if (response) client.setRequestHandler(ElicitRequestSchema, response);
  const [a, b] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await server.connect(a);
  await client.connect(b);
  const call = (name, args) => client.callTool({ name, arguments: args });
  return { book, session, client, call };
}

test('lists strict schemas, optional prompts and a side-effect-free lookup', async t => {
  const { client, call, book } = await connect(t);
  const { tools } = await client.listTools();
  const byName = Object.fromEntries(tools.map(x => [x.name, x]));
  assert.equal(byName.recall.annotations.readOnlyHint, true);
  assert.equal(byName.resolve_note.annotations.destructiveHint, true);
  for (const tool of tools) {
    assert.equal(tool.annotations.openWorldHint, false);
    assert.equal(tool.inputSchema.additionalProperties, false);
  }
  assert.deepEqual(byName.propose_note.inputSchema.required.sort(), ['basis', 'concept', 'observation']);
  assert.match(client.getInstructions(), /ordinary project work/);
  assert.equal((await call('recall', { project: 'Search' })).structuredContent.mode, 'explain');
  assert.equal((await call('recall', {})).isError, true);
  assert.equal((await call('propose_note', { ...input, sourceCode: 'extra data' })).isError, true);
  const rejected = await call('propose_note', { ...input, observation: 'password=sample-value' });
  assert.equal(rejected.isError, true);
  assert.doesNotMatch(JSON.stringify(rejected), /sample-value/);
  assert.equal(existsSync(book.dir), false);
  const prompt = await client.getPrompt({ name: 'explain', arguments: { topic: 'Vectors' } });
  assert.match(prompt.messages[0].content.text, /Vectors/);
  assert.match((await client.getPrompt({ name: 'check' })).messages[0].content.text, /one prediction/);
  assert.match((await client.getPrompt({ name: 'remember' })).messages[0].content.text, /approval/);
});

test('chat mode does not prompt the host, even with support for forms', async t => {
  const { call, book } = await connect(t, 'chat', () => assert.fail('unwanted form'));
  const draft = (await call('propose_note', input)).structuredContent;
  assert.equal(draft.action, 'add');
  assert.equal(existsSync(book.dir), false);
  const discarded = await call('resolve_note', { draftId: draft.draftId, decision: 'discard' });
  assert.equal(discarded.structuredContent.status, 'discarded');
  assert.equal(existsSync(book.dir), false);
});

test('form mode exposes no chat save operation and requires a capable client', async t => {
  const { client, session, call, book } = await connect(t, 'form');
  assert.ok(!(await client.listTools()).tools.some(x => x.name === 'resolve_note'));
  const answer = await call('propose_note', input);
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /confirmation form/);
  assert.equal(session.pending.size, 0);
  assert.equal(existsSync(book.dir), false);
});

test('host forms allow exact human edits and respect cancellation for changes and deletion', async t => {
  const replies = [
    { action: 'decline' },
    { action: 'accept', content: { observation: 'I can compute a dot product.' } },
    { action: 'cancel' }, { action: 'decline' }, { action: 'accept', content: {} },
  ];
  const requests = [];
  const { call, session, book } = await connect(t, 'form', request => {
    requests.push(request.params);
    return replies.shift();
  });
  assert.equal((await call('propose_note', input)).structuredContent.status, 'discarded');
  assert.equal(existsSync(book.dir), false);
  const saved = (await call('propose_note', input)).structuredContent;
  assert.equal(saved.status, 'saved');
  assert.equal(book.get(saved.id).observation, 'I can compute a dot product.');
  assert.equal((await call('propose_note', input)).structuredContent.status, 'discarded');
  assert.ok(requests[2].message.includes('I can compute a dot product.'));
  assert.equal((await call('propose_forget', { id: saved.id })).structuredContent.status, 'discarded');
  assert.equal(book.all().length, 1);
  assert.equal((await call('propose_forget', { id: saved.id })).structuredContent.status, 'forgotten');
  assert.equal(book.all().length, 0);
  assert.equal(session.pending.size, 0);
  assert.equal(requests.length, 5);
});

test('a form cannot commit a changed draft after a concurrent update', async t => {
  const { call, session, book } = await connect(t, 'form', () => {
    const other = new Session(book);
    const { draftId } = other.propose({ ...input, observation: 'An independent update.' });
    other.resolve({ draftId, decision: 'save' });
    return { action: 'accept', content: { observation: 'An edit of the stale preview.' } };
  });
  const result = await call('propose_note', input);
  assert.equal(result.isError, true);
  assert.equal(book.all()[0].observation, 'An independent update.');
  assert.equal(session.pending.size, 0);
});
