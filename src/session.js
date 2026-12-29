import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { brief, key, lookupSchema, noteSchema, NoteError, short, summary } from './learning.js';
import { Notebook } from './store.js';

export const forgetSchema = z.strictObject({
  id: z.uuid().describe('The exact ID of the note the learner asked to forget, from recall.'),
});

export const resolveSchema = z.strictObject({
  draftId: z.uuid().describe('Use the ID of the draft shown to the learner.'),
  decision: z.enum(['save', 'revise', 'discard', 'forget']),
  changes: noteSchema.partial().extend({
    question: short(200).nullable().optional(),
  }).optional().describe('For revise only. Supply changed fields. Use null to clear a question.'),
}).refine(input => input.decision === 'revise' ? !!input.changes && Object.keys(input.changes).length > 0 : !input.changes,
  'Supply edits only when revising. Saving always uses the exact preview.');

const TTL = 30 * 60 * 1000;
const fields = ['project', 'concept', 'observation', 'basis', 'question'];
const same = (a, b) => fields.every(field => a[field] === b[field]);

// A draft belongs to this server process only. Opaque IDs bind a decision to a
// specific preview, including the previous version of a note being replaced.
export class Session {
  constructor(book = new Notebook(), now = Date.now) {
    this.book = book;
    this.now = now;
    this.pending = new Map();
  }

  recall(query) { return brief(this.book.all(), lookupSchema.parse(query)); }

  stage(before, after) {
    if (before && after && same(before, after)) return { status: 'unchanged', preview: summary(before) };
    if (this.pending.size >= 16) this.drop(this.pending.keys().next().value);
    const draftId = randomUUID();
    const action = !after ? 'forget' : before ? 'replace' : 'add';
    const timer = setTimeout(() => this.drop(draftId), TTL);
    timer.unref();
    this.pending.set(draftId, { before, after, timer, expires: this.now() + TTL });
    return {
      status: 'pending', draftId, action, preview: summary(after ?? before),
      ...(before && after ? { previous: summary(before) } : {}),
      next: after
        ? 'Show this suggestion and any replacement in plain language. Wait for the learner to save, edit or skip. Never resolve in this turn.'
        : 'Show exactly which note would be forgotten and wait for the learner to confirm. Never resolve in this turn.',
    };
  }

  propose(input) {
    const after = noteSchema.parse({ ...input, project: input.project ?? 'General' });
    return this.stage(this.book.match(after), after);
  }

  forget(input) {
    const before = this.book.get(forgetSchema.parse(input).id);
    if (!before) throw new NoteError('That note is no longer available.');
    return this.stage(before, null);
  }

  drop(id) {
    clearTimeout(this.pending.get(id)?.timer);
    this.pending.delete(id);
  }

  resolve(input) {
    const { draftId, decision, changes } = resolveSchema.parse(input);
    const draft = this.pending.get(draftId);
    if (!draft || draft.expires <= this.now()) {
      this.drop(draftId);
      throw new NoteError('Draft unavailable. Show a fresh suggestion and wait for approval.');
    }
    if (decision === 'discard') {
      this.drop(draftId);
      return { status: 'discarded' };
    }
    if (decision === 'revise' && draft.after) {
      // Revising is also sensitive to changes in another process. Otherwise
      // a forgotten note could look like a brand-new suggestion after an edit.
      if (this.book.match(draft.after)?.version !== draft.before?.version) {
        this.drop(draftId);
        throw new NoteError('This note changed in another chat. Review it before suggesting an edit.');
      }
      const edited = { ...draft.after, ...changes };
      if (edited.question === null) delete edited.question;
      const sameTarget = key(edited.project) === key(draft.after.project) && key(edited.concept) === key(draft.after.concept);
      const result = sameTarget ? this.stage(draft.before, noteSchema.parse(edited)) : this.propose(edited);
      this.drop(draftId);
      return result;
    }
    if (decision !== (draft.after ? 'save' : 'forget')) {
      throw new NoteError('That choice does not match this suggestion.');
    }
    this.drop(draftId);
    const saved = this.book.commit(draft);
    return saved ? { status: 'saved', id: saved.id, preview: summary(saved) } : { status: 'forgotten' };
  }

  // Only the host's form response can supply this edit. Keep the original
  // version predicate so an edit made during the form cannot be lost.
  acceptForm(draftId, observation) {
    const draft = this.pending.get(draftId);
    if (draft?.after && observation !== undefined) {
      draft.after = noteSchema.parse({ ...draft.after, observation });
    }
    return this.resolve({ draftId, decision: draft?.after ? 'save' : 'forget' });
  }

  clear() {
    for (const id of this.pending.keys()) this.drop(id);
  }
}
