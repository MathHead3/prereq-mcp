import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { key, noteSchema, NoteError, privateText } from './learning.js';

export function dataHome() {
  const dir = process.env.PREREQ_HOME || join(homedir(), '.prereq');
  if (!isAbsolute(dir)) throw new NoteError('PREREQ_HOME must be an absolute directory.');
  return dir;
}

const fields = 'id, version, at, project, concept, observation, basis, question';
const schema = `CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, version TEXT NOT NULL, at INTEGER NOT NULL,
  project TEXT NOT NULL, concept TEXT NOT NULL, observation TEXT NOT NULL,
  basis TEXT NOT NULL, question TEXT, scope TEXT NOT NULL, subject TEXT NOT NULL,
  UNIQUE(scope, subject)
) STRICT`;
const conflict = () => new NoteError('This note changed in another chat. Review the current version before proposing another change.');

function openFile(dir, write) {
  const path = join(dir, 'notes.sqlite');
  if (!write && !existsSync(path)) return null;
  if (write) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw new NoteError('The data directory must be a real directory.');
  if (write) {
    try { closeSync(openSync(path, 'wx', 0o600)); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1) throw new NoteError('Expected a private, regular notes file.');
  const db = new DatabaseSync(path, { readOnly: !write });
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF');
    if (write) db.exec('PRAGMA secure_delete=ON');
    return db;
  } catch (error) { db.close(); throw error; }
}

function unpack(row) {
  if (!row) return null;
  const { id, version, at, project, concept, observation, basis, question } = row;
  // Older versions accepted some accidental pastes. Mask those fields only
  // in the response. Reading must never migrate or change an approved note.
  const input = { project, concept, observation, basis, question: question ?? undefined };
  let checked = noteSchema.safeParse(input);
  if (!checked.success) {
    for (const field of ['project', 'concept', 'observation', 'question']) {
      if (privateText(input[field])) input[field] = field === 'question' ? undefined : '[Private text hidden]';
    }
    checked = noteSchema.safeParse(input);
  }
  if (!checked.success || !Number.isFinite(new Date(at).getTime())) {
    throw new NoteError('A stored note is invalid. Your notes were left untouched.');
  }
  return { id, version, at, ...checked.data };
}

// No file or schema is created by initialization, lookups or pending drafts.
// Each operation closes its connection. Other clients see a commit immediately.
export class Notebook {
  constructor(dir = dataHome()) {
    if (!isAbsolute(dir)) throw new NoteError('Use an absolute notes directory.');
    this.dir = dir;
  }

  read(sql, args = []) {
    const db = openFile(this.dir, false);
    if (!db) return [];
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='notes'").get()) return [];
      return db.prepare(sql).all(...args).map(unpack);
    } finally { db.close(); }
  }

  all() { return this.read(`SELECT ${fields} FROM notes ORDER BY at DESC, rowid DESC`); }
  get(id) { return this.read(`SELECT ${fields} FROM notes WHERE id=?`, [id])[0] ?? null; }
  match(note) {
    return this.read(`SELECT ${fields} FROM notes WHERE scope=? AND subject=?`,
      [key(note.project), key(note.concept)])[0] ?? null;
  }

  // The version shown at proposal time must still be current. A stale tab or
  // chat cannot silently overwrite, duplicate or resurrect another user's edit.
  commit({ before, after }) {
    if (!before && !after) throw new NoteError('No note selected.');
    const draft = after && noteSchema.parse(after);
    const db = openFile(this.dir, true);
    try {
      db.exec('BEGIN IMMEDIATE');
      db.exec(schema);
      const current = before && db.prepare('SELECT version FROM notes WHERE id=?').get(before.id);
      if (before && current?.version !== before.version) throw conflict();
      if (before) db.prepare('DELETE FROM notes WHERE id=?').run(before.id);
      let saved = null;
      if (draft) {
        const scope = key(draft.project), subject = key(draft.concept);
        if (db.prepare('SELECT id FROM notes WHERE scope=? AND subject=?').get(scope, subject)) throw conflict();
        const id = before?.id ?? randomUUID();
        const version = randomUUID(), at = Date.now();
        db.prepare(`INSERT INTO notes (${fields}, scope, subject) VALUES (?,?,?,?,?,?,?,?,?,?)`)
          .run(id, version, at, draft.project, draft.concept, draft.observation, draft.basis, draft.question ?? null, scope, subject);
        saved = { id, version, at, ...draft };
      }
      db.exec('COMMIT');
      return saved;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    } finally { db.close(); }
  }
}
