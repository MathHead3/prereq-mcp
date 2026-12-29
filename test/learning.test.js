import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brief, findNotes, lookupSchema } from '../src/learning.js';

function note(concept, observation, project = 'General', basis = 'self', at = 0) {
  return { id: concept + project, concept, observation, project, basis, at };
}
const algebra = note('Linear algebra', 'I remember dot products, but projections are rusty.');
const search = note('Request order', 'I needed a hint to explain how stale responses replace newer results.', 'Search', 'helped');
const ml = note('Machine learning', 'I normalize vectors before comparing their cosine similarity.', 'Embeddings', 'explained');
const docs = note('HTTP status codes', 'I can tell a missing resource from a server error.', 'Docs');
const history = [algebra, search, ml, docs];
const matches = (topic, data = history) => findNotes(data, { topic }).map(n => n.concept);

test('recall understands natural questions, labels and a concept split across fields', () => {
  for (const topic of ['dot product', 'dot products', 'projection', 'What do I know about projections?',
    'what do you remember about linear algebra?', 'linear algebra projections', 'Review dot products with me']) {
    assert.deepEqual(matches(topic), ['Linear algebra'], topic);
  }
  for (const topic of ['request ordering', 'search request order', 'stale response', 'Search: stale responses']) {
    assert.deepEqual(matches(topic), ['Request order'], topic);
  }
  assert.deepEqual(matches('HTTP status code'), ['HTTP status codes']);
  assert.deepEqual(matches('cosine similarity'), ['Machine learning']);
  assert.deepEqual(matches('ML'), ['Machine learning']);
  assert.deepEqual(matches('cosine similarities'), ['Machine learning']);
});

test('all significant words must match one note and there is no substring or arbitrary acronym search', () => {
  for (const topic of ['order of operations', 'dot product derivatives', 'stale vectors', 'status request',
    'linear programming', 'pro', 'responsibility', 'art', 'IO', '++', 'the']) {
    assert.deepEqual(matches(topic), [], topic);
  }
  const extra = [...history, note('Memory layout', 'I can draw a stack frame.'), note('Artificial intelligence', 'I am reviewing agent design.')];
  assert.deepEqual(matches('ML', extra), ['Machine learning']);
  assert.deepEqual(matches('AI', extra), ['Artificial intelligence']);
  assert.deepEqual(matches('request order', [{ ...ml, question: 'What is request order?' }]), []);
});

test('exact meaning ranks ahead of broader word matches and aliases keep technical names distinct', () => {
  const data = [...history, note('Dot product', 'I can compute one.', 'Vectors'), note('ML', 'I am reading the language manual.', 'Programming')];
  assert.deepEqual(matches('Dot product', data), ['Dot product', 'Linear algebra']);
  assert.deepEqual(matches('ML', data), ['ML']);
  assert.deepEqual(matches('requestId', [note('Request IDs', 'I can match a response to a query.')]), ['Request IDs']);
  assert.deepEqual(matches('LLMs', [note('Large language models', 'I know about tokenization.')]), ['Large language models']);
  assert.equal(matches('C++', [note('C', 'I know pointers.')]).length, 0);
  assert.equal(matches('C#', [note('C++', 'I use vector types.')]).length, 0);
  assert.deepEqual(matches('HTTP', [note('HTTPS', 'I remember the basics.')]), []);
  assert.deepEqual(matches('stat', [docs]), []);
  assert.deepEqual(matches('series', [note('Series', 'I know how to test convergence.')]), ['Series']);
});

test('one explanation can reuse background without treating it as evidence about a new topic', () => {
  const query = lookupSchema.parse({ topic: 'Self-attention', prerequisites: ['dot product', 'projection'] });
  const result = brief([{ ...algebra, question: 'How do you project onto a line?' }, search], query);
  assert.equal(result.notes.length, 1);
  assert.equal(result.notes[0].concept, 'Linear algebra');
  assert.equal(result.notes[0].prerequisite, 'dot product');
  assert.equal(result.notes[0].question, undefined);
  assert.equal(result.nextPractice, undefined);
  assert.match(result.guide, /background/);
  const practice = brief([{ ...algebra, question: 'How do you project onto a line?' }], { ...query, mode: 'check' });
  assert.equal(practice.notes[0].question, undefined);
  assert.equal(practice.nextPractice, undefined);
  assert.deepEqual(brief(history, { ...query, project: 'Search' }).notes, []);
});

test('prerequisites never broaden an explicit memory lookup, bypass a project filter or flood a chat', () => {
  for (const query of [
    { topic: 'Attention', mode: 'recall', prerequisites: ['linear algebra'] },
    { project: 'Search', prerequisites: ['linear algebra'] },
    { topic: 'Attention', prerequisites: ['A', 'B', 'C'] },
    { topic: 'Attention', prerequisites: ['https://example.org'] },
  ]) assert.equal(lookupSchema.safeParse(query).success, false);
  const query = { topic: 'Request order', prerequisites: ['linear algebra', 'machine learning'] };
  const response = brief([search, ...history.filter(n => n !== search)], query);
  assert.equal(response.notes[0].concept, 'Request order');
  assert.equal(response.notes[0].prerequisite, undefined);
  assert.equal(response.notes.length, 3);
  const four = [1, 2, 3, 4].map(n => note('Request order', 'I worked through it.', 'Example ' + n, 'self', n));
  const crowded = brief([...four, ...history], query);
  assert.deepEqual(crowded.notes.map(n => n.project), ['Example 4', 'Example 3', 'Example 2']);
  assert.equal(crowded.hasMore, true);
});
