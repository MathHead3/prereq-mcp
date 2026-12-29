import { z } from 'zod';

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

export const normalize = text => text.replace(/\s+/gu, ' ').trim();
export const key = text => normalize(text.normalize('NFKC')).toLowerCase();

// Do not request files, paths or credentials. This catches common accidental
// pastes. It cannot recognize every form of sensitive information.
const unsafe = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|(?:^|\s)(?:\/(?:Users|home|private|var|tmp)\/|[A-Za-z]:[\\/]|~\/)|(?:https?|file):\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}|-----BEGIN .*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{10,}|(?:passw(?:or)?d|secret|api[\s_-]*key|auth[\s_-]*token)\s*[=:]\s*\S+/iu;
export const short = max => z.string().max(max).transform(normalize).refine(v => v && !unsafe.test(v),
  'Keep it brief and remove paths, contact details, links and secrets.');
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
  topic: subject(100).optional().describe('One short topic. Use a concept rather than a full request.'),
  project: project.optional().describe('Restrict to this project. Omit for transfer between projects.'),
  mode: z.enum(['explain', 'check', 'recall']).optional().describe('Default explain. Use check only for requested practice and recall for a memory question.'),
}).refine(x => x.topic || x.project, 'Name one topic or project.');

const stop = new Set('a an and are at by for from how i in is it me my of on or our the this to we what when why with you your'.split(' '));
function words(text) {
  return new Set((key(text).match(/[\p{L}\p{N}]+[+#]*/gu) ?? []).filter(w => !stop.has(w)));
}

function relevance(note, topic) {
  if (!topic) return 1;
  if (key(note.concept) === key(topic)) return 5;
  if (key(note.project) === key(topic)) return 4;
  const terms = [...words(topic)];
  if (terms.length === 0) return 0;
  // Require all the topic words. A shared word like "order" alone is weak
  // evidence that a note about arithmetic relates to request order.
  for (const [value, score] of [[note.concept, 3], [note.project, 2], [note.observation, 1]]) {
    const tokens = words(value);
    if (terms.every(t => tokens.has(t))) return score;
  }
  return 0;
}

export function findNotes(notes, { topic, project }) {
  return notes
    .filter(n => !project || key(n.project) === key(project))
    .map(note => ({ note, score: relevance(note, topic) }))
    .filter(row => row.score)
    .sort((a, b) => b.score - a.score || b.note.at - a.note.at)
    .slice(0, 3).map(row => row.note);
}

export function brief(notes, query) {
  const mode = query.mode ?? 'explain';
  const matches = findNotes(notes, query);
  const guide = {
    explain: 'Answer directly in the current project. Give the reason and one concrete consequence. Skip setup, quizzes and automatic note suggestions.',
    check: 'Ask one short prediction about the current work and wait. If stuck, give one hint or a simpler example. Give feedback, then stop unless asked for more.',
    recall: 'Summarize only what these notes support, including any help. If none match, say so. Do not start a quiz.',
  }[mode];
  return {
    mode, guide,
    ...(mode === 'check' && matches.length ? { nextPractice: evidence[matches[0].basis][1] } : {}),
    notes: matches.map(({ id, concept, project, observation, basis, question, at }) => ({
      id, concept, project, observation, basis, date: new Date(at).toISOString().slice(0, 10),
      ...(mode === 'check' && question ? { question } : {}),
    })),
  };
}

export function summary(note) {
  return [note.project + ' / ' + note.concept, note.observation, evidence[note.basis][0],
    note.question && 'Next time — ' + note.question].filter(Boolean).join(' · ');
}
