import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { findNotes, lookupSchema, noteSchema } from '../src/learning.js';
import { Session } from '../src/session.js';
import { Notebook } from '../src/store.js';

const note = {
  project: 'Search', concept: 'Request order', basis: 'helped',
  observation: 'I needed a hint to see why a late response could overwrite results.',
  question: 'What if we submit the same query twice?',
};

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'prereq-test-'));
  const dir = join(root, 'notes');
  const book = new Notebook(dir);
  let now = 0;
  function open() {
    const session = new Session(new Notebook(dir), () => now);
    t.after(() => session.clear());
    return session;
  }
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, dir, db: join(dir, 'notes.sqlite'), book, open, tick: () => { now += 30 * 60 * 1000; } };
}

const apply = (session, draft, decision = 'save') => session.resolve({ draftId: draft.draftId, decision });
const save = (session, input = note) => apply(session, session.propose(input));

test('no file for reading, rejected suggestions, abandoned drafts or failed decisions', t => {
  const { dir, open, tick } = fixture(t);
  const a = open(), b = open();
  assert.deepEqual(a.recall({ topic: 'Request order' }).notes, []);
  const first = a.propose(note);
  assert.equal(first.status, 'pending');
  assert.throws(() => apply(b, first), /unavailable/);
  assert.throws(() => apply(a, first, 'forget'), /does not match/);
  assert.equal(apply(a, first, 'discard').status, 'discarded');
  assert.throws(() => apply(a, first), /unavailable/);
  const expiring = a.propose(note);
  tick();
  assert.throws(() => apply(a, expiring), /unavailable/);
  const abandoned = a.propose(note);
  a.clear();
  assert.throws(() => apply(a, abandoned), /unavailable/);
  assert.equal(existsSync(dir), false);
});

test('only the reviewed revision can be saved, once, and another host can recall it', t => {
  const { open, book, dir, db } = fixture(t);
  const a = open(), b = open();
  const first = a.propose(note);
  assert.throws(() => a.resolve({ draftId: first.draftId, decision: 'save', changes: { basis: 'applied' } }));
  const second = a.resolve({ draftId: first.draftId, decision: 'revise',
    changes: { observation: 'I recognized a stale response in a list of options.', basis: 'choice', question: null } });
  assert.notEqual(second.draftId, first.draftId);
  assert.throws(() => apply(a, first), /unavailable/);
  assert.deepEqual(book.all(), []);
  const kept = apply(a, second);
  assert.throws(() => apply(a, second), /unavailable/);
  assert.equal(kept.status, 'saved');
  const found = b.recall({ topic: 'REQUEST ORDER', mode: 'check' });
  assert.equal(found.notes[0].basis, 'choice');
  assert.equal(found.notes[0].id, kept.id);
  assert.equal(found.notes[0].question, undefined);
  assert.match(found.nextPractice, /without showing choices/);
  assert.equal(book.all().length, 1);
  if (process.platform !== 'win32') {
    assert.equal(statSync(dir).mode & 0o077, 0);
    assert.equal(statSync(db).mode & 0o077, 0);
  }
});

test('an explanation gives context first and never turns into an exercise', t => {
  const { open } = fixture(t);
  const a = open();
  save(a);
  const explanation = a.recall({ topic: 'request order' });
  assert.equal(explanation.mode, 'explain');
  assert.match(explanation.guide, /Answer directly/);
  assert.equal(explanation.nextPractice, undefined);
  assert.equal(explanation.notes[0].question, undefined);
  assert.equal(explanation.notes[0].version, undefined);
  const check = a.recall({ topic: 'request order', mode: 'check' });
  assert.equal(check.notes[0].question, note.question);
  assert.match(check.nextPractice, /before giving a hint/);
  assert.equal(a.recall({ project: 'Search', mode: 'recall' }).notes.length, 1);
});

test('cross-project retrieval is relevant, case-insensitive, limited and optionally scoped', t => {
  const { open } = fixture(t);
  const a = open();
  for (const project of ['Search', 'Catalog', 'Map', 'Reader']) save(a, { ...note, project });
  assert.equal(a.recall({ topic: 'REQUEST order' }).notes.length, 3);
  assert.equal(a.recall({ topic: 'request ORDER', project: '  cAtalog ' }).notes[0].project, 'Catalog');
  assert.deepEqual(a.recall({ topic: 'order of operations' }).notes, []);
  assert.deepEqual(a.recall({ topic: 'order', project: 'Other' }).notes, []);
  assert.equal(a.recall({ topic: 'requests' }).notes.length, 3);
  assert.deepEqual(a.recall({ topic: 'requester' }).notes, []);
  assert.equal(a.recall({ topic: 'late response' }).notes.length, 3);
  assert.equal(a.recall({ topic: 'the' }).notes.length, 0);
  assert.throws(() => a.recall({}));
  assert.throws(() => a.recall({ topic: '*' }));
});

test('topics preserve language names, symbols and distinctions between C, C++ and C#', () => {
  const items = ['C++', 'C#', 'C', '複素数', 'Séries'].map(concept => ({ ...note, concept }));
  for (const { concept } of items) assert.deepEqual(findNotes(items, { topic: concept }).map(n => n.concept), [concept]);
  assert.equal(findNotes(items, { topic: 'ＳéＲＩＥＳ' })[0].concept, 'Séries');
});

test('matching project and concept offer one replacement, with no hidden history', t => {
  const { open, book } = fixture(t);
  const a = open();
  const { id } = save(a);
  assert.equal(a.propose(note).status, 'unchanged');
  const next = { ...note, project: ' SEARCH ', concept: 'request   order', observation: 'I can give one example.', basis: 'self' };
  const draft = a.propose(next);
  assert.equal(draft.action, 'replace');
  assert.ok(draft.previous.includes(note.observation));
  assert.equal(book.get(id).observation, note.observation);
  assert.equal(apply(a, draft).id, id);
  assert.equal(book.get(id).observation, next.observation);
  assert.equal(book.all().length, 1);
  const general = save(a, { concept: 'Projections', observation: 'I remember the definition.', basis: 'self' });
  assert.equal(book.get(general.id).project, 'General');
});

test('concurrent approvals, replacements and deletion reject stale decisions', t => {
  const { open, book } = fixture(t);
  const a = open(), b = open();
  const oldDraft = a.propose(note);
  const { id } = save(b);
  assert.throws(() => apply(a, oldDraft), /another chat/);
  const deletion = b.forget({ id });
  const edit = b.propose({ ...note, observation: 'An older suggestion.' });
  save(a, { ...note, observation: 'A new example.' });
  assert.throws(() => apply(b, deletion, 'forget'), /another chat/);
  assert.throws(() => apply(b, edit), /another chat/);
  assert.equal(book.get(id).observation, 'A new example.');
  const outdated = b.propose(note);
  const forget = a.forget({ id });
  assert.throws(() => apply(a, forget, 'save'), /does not match/);
  assert.equal(apply(a, forget, 'forget').status, 'forgotten');
  assert.throws(() => apply(b, outdated), /another chat/);
  assert.deepEqual(book.all(), []);
  assert.throws(() => a.forget({ id }), /no longer available/);
});

test('bounded drafts, bounded input, no extra data or common private strings', t => {
  const { open } = fixture(t);
  const a = open();
  const evicted = a.propose(note);
  for (let i = 0; i < 16; i++) a.propose(note);
  assert.throws(() => apply(a, evicted), /unavailable/);
  for (const observation of ['', '  ', 'a'.repeat(241), 'look at /home/demo/file', 'at C:\\Users\\Example',
    'https://example.org', 'person@example.invalid', 'api_key=example', 'hello\u202eexample']) {
    assert.equal(noteSchema.safeParse({ ...note, observation }).success, false);
  }
  for (const extra of [{ transcript: 'hello' }, { basis: 'mastered' }, { project: 1 }, { question: '' }]) {
    assert.equal(noteSchema.safeParse({ ...note, ...extra }).success, false);
  }
  assert.equal(lookupSchema.safeParse({ topic: 'a', limit: 500 }).success, false);
});

test('a corrupt or linked notebook is never overwritten', { skip: process.platform === 'win32' }, t => {
  const { dir, db, root, book, open } = fixture(t);
  mkdirSync(dir);
  const other = join(root, 'other');
  writeFileSync(other, 'unrelated');
  symlinkSync(other, db);
  assert.throws(() => book.all(), /regular notes file/);
  assert.throws(() => save(open()), /regular notes file/);
  assert.equal(readFileSync(other, 'utf8'), 'unrelated');
  rmSync(db);
  writeFileSync(db, 'broken data');
  assert.throws(() => save(open()));
  assert.equal(readFileSync(db, 'utf8'), 'broken data');
});

test('private paths and pasted chat text are rejected before preview or revision', t => {
  const { open, dir } = fixture(t);
  const a = open();
  for (const text of [
    'I used a file (/home/sample/lesson) here.', 'Run “~/projects/example” in a terminal.',
    'I opened [C:\\Users\\Example\\exercise].', 'My workspace is at /Volumes/Sample/Project.',
    'Learner: test me.\nAssistant: Here we go.', 'User: teach me. Assistant: Start here.',
    'Here is my access_token=not-real.', 'Open a file (／home／example／demo).',
  ]) {
    assert.throws(() => a.propose({ ...note, observation: text }), undefined, text);
  }
  assert.equal(a.pending.size, 0);
  const draft = a.propose(note);
  assert.throws(() => a.resolve({ draftId: draft.draftId, decision: 'revise',
    changes: { observation: 'Change it to (/tmp/sample.txt)' } }));
  assert.equal(a.pending.size, 1);
  assert.equal(apply(a, draft, 'discard').status, 'discarded');
  assert.equal(existsSync(dir), false);
});

test('a legacy private field is hidden and can be forgotten without rewriting the original on read', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const { open, db } = fixture(t);
  const a = open();
  const old = save(a);
  const clean = save(a, { ...note, concept: 'Event loop', observation: 'I can explain microtasks.' });
  const legacy = new DatabaseSync(db);
  try {
    legacy.prepare('UPDATE notes SET observation=?, question=? WHERE id=?')
      .run('I wrote my notes in (/tmp/example).', 'What is (/tmp/example)?', old.id);
    const result = a.recall({ topic: 'Request order', mode: 'check' });
    assert.equal(result.notes[0].id, old.id);
    assert.equal(result.notes[0].question, undefined);
    assert.match(result.notes[0].observation, /hidden/i);
    assert.doesNotMatch(JSON.stringify(result), /tmp\/example/);
    assert.equal(a.recall({ topic: 'Event loop' }).notes[0].id, clean.id);
    assert.match(legacy.prepare('SELECT observation FROM notes WHERE id=?').get(old.id).observation, /tmp\/example/);
    const drop = a.forget({ id: old.id });
    assert.doesNotMatch(drop.preview, /tmp\/example/);
    assert.equal(apply(a, drop, 'forget').status, 'forgotten');
    assert.equal(a.recall({ topic: 'Event loop' }).notes[0].id, clean.id);
  } finally { legacy.close(); }
});

test('revising an outdated proposal cannot turn a forgotten note into a fresh addition', t => {
  const { open, book } = fixture(t);
  const a = open(), b = open();
  const { id } = save(a);
  const { draftId } = a.propose({ ...note, observation: 'I needed a worked example.' });
  apply(b, b.forget({ id }), 'forget');
  assert.throws(() => a.resolve({ draftId, decision: 'revise', changes: { basis: 'choice' } }), /another chat/);
  assert.equal(a.pending.size, 0);
  assert.deepEqual(book.all(), []);
});
