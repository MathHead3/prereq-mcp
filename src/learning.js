import { z } from 'zod';
import { normalize, selectNotes } from './retrieval.js';
export { findNotes, key } from './retrieval.js';

// Human-readable labels distinguish exposure from evidence. No grades or
// confidence estimates are inferred from a project or from an agent's output.
export const evidence = {
  seen:      ['Not checked yet', 'Start with one concrete prediction.'],
  self:      ['Self-assessment', 'Use the learner’s estimate as a starting point.'],
  helped:    ['With a hint', 'Try a similar example before giving a hint.'],
  choice:    ['Recognized an answer', 'Ask for the reason without showing choices.'],
  explained: ['Explained independently', 'Change the setting and ask what carries over.'],
  applied:   ['Applied independently', 'Try a boundary case where the approach could fail.'],
};

export class NoteError extends Error {}

// Do not request files, paths or credentials. This catches common accidental
// pastes. It cannot recognize every form of sensitive information.
const privatePatterns = [
  /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u,
  /\/(?:Users|home|private|var|tmp|root|Volumes|Library|mnt|etc)\/|~\/|(?:^|[^\p{L}\p{N}])[a-z]:[\\/]|\\\\[^\\]+\\/iu,
  /(?:https?|file):\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/iu,
  /-----BEGIN .*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{10,}/iu,
  /(?:passw(?:or)?d|secret|api[\s_-]*key|(?:access|auth|refresh)[\s_-]*token)\s*[=:]\s*\S+/iu,
  /\b(?:user|learner|assistant|system)\s*:.*\b(?:user|learner|assistant|system)\s*:/iu,
];

export function privateText(value) {
  if (typeof value !== 'string') return false;
  const candidate = value.normalize('NFKC');
  return privatePatterns.some(pattern => pattern.test(candidate));
}

export const short = max => z.string().max(max)
  .refine(v => v.length <= max && v.trim() && !privateText(v),
    'Use one short line without transcripts, paths, contact details, links or secrets.')
  .transform(normalize);
export const subject = max => short(max).refine(v => /[\p{L}\p{N}]/u.test(v), 'Use a topic or a project name.');
export const concept = subject(80);
export const project = subject(64);
export const observation = short(240);
export const basis = z.enum(Object.keys(evidence));

export const noteSchema = z.strictObject({
  concept: concept.describe('One reusable idea, such as request ordering.'),
  project: project.optional().describe('Short project label only. Omit for general knowledge.'),
  observation: observation.describe('One sentence about the learner’s own reasoning and any help. No transcripts.'),
  basis: basis.describe('seen for exposure, self for a claim, helped for hints, choice for recognition. Use explained or applied only for independent work.'),
  question: short(200).optional().describe('Optional fresh question for a future review, without the answer.'),
});

export const lookupSchema = z.strictObject({
  topic: subject(100).optional().describe('One short topic. Name the concept in a few words.'),
  project: project.optional().describe('Restrict to this project. Omit for transfer between projects.'),
  prerequisites: z.array(subject(80)).max(2).optional().describe('Optional background for a new topic. For example, a self-attention explanation could use dot product and softmax. Never include for a memory lookup.'),
  mode: z.enum(['explain', 'check', 'recall']).optional().describe('Default explain. Use check only for requested practice and recall for a memory question.'),
}).refine(x => x.topic || x.project, 'Name one topic or project.')
  .refine(x => !x.prerequisites?.length || (x.topic && x.mode !== 'recall'),
    'Use prerequisites only when explaining or practicing a named topic.');

export function brief(notes, query) {
  const mode = query.mode ?? 'explain';
  const { matches, hasMore } = selectNotes(notes, query);
  const background = matches.some(m => m.prerequisite);
  const direct = matches.find(m => !m.prerequisite)?.note;
  const guide = {
    explain: 'Answer directly in the current project. Give the reason and one concrete consequence. Skip setup, quizzes and automatic note suggestions.',
    check: 'Ask one short prediction about the current work and wait. If stuck, give one hint or a simpler example. Give feedback, then stop unless asked for more.',
    recall: 'Summarize only what these notes support, including any help. If none match, say so. Do not start a quiz.',
  }[mode];
  return {
    mode,
    guide: guide + (background ? ' Use prerequisite notes as background only. They do not establish knowledge of the new topic.' : ''),
    ...(hasMore ? { hasMore: true } : {}),
    ...(mode === 'check' && direct ? { nextPractice: evidence[direct.basis][1] } : {}),
    notes: matches.map(({ note, prerequisite }) => {
      const { id, concept, project, observation, basis, question, at } = note;
      return {
        id, concept, project, observation, basis, date: new Date(at).toISOString().slice(0, 10),
        ...(prerequisite ? { prerequisite } : {}),
        ...(mode === 'check' && !prerequisite && question ? { question } : {}),
      };
    }),
  };
}

export function summary(note) {
  const label = note.project === 'General' ? note.concept : note.project + ' / ' + note.concept;
  return [label, note.observation, evidence[note.basis][0],
    note.question && 'Next time — ' + note.question].filter(Boolean).join(' · ');
}
