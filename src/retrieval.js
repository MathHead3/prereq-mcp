// A lookup stays local. Match one complete idea within one approved note.
// Neither a hidden practice question nor another note can fill a missing word.
const stop = new Set('a an and are at by for from how i in is it me my of on or our the this to we what when why with you your'.split(' '));
const expansions = new Map([
  ['ai', 'artificial intelligence'], ['ml', 'machine learning'], ['nlp', 'natural language processing'],
  ['llm', 'large language model'], ['pca', 'principal component analysis'], ['svd', 'singular value decomposition'],
  ['lin alg', 'linear algebra'],
]);
const forms = new Map([
  ['indices', 'index'], ['matrices', 'matrix'], ['analyses', 'analysis'], ['ordering', 'order'],
  ['ids', 'id'], ['apis', 'api'],
]);

export const normalize = text => text.replace(/\s+/gu, ' ').trim();
export const key = text => normalize(text.normalize('NFKC')).toLowerCase();

function word(token) {
  if (forms.has(token)) return forms.get(token);
  // Keep technical terms such as HTTPS, CSS, calculus, basis and series intact.
  if (!/^[a-z]{3,}s$/.test(token) || /(?:ss|us|is|js|https|series|species|news|bias|ics)$/.test(token)) return token;
  if (token.endsWith('ies') && token.length > 4) return token.slice(0, -3) + 'y';
  if (/(?:ch|sh|ss|x|z)es$/.test(token)) return token.slice(0, -2);
  return token.slice(0, -1);
}

const splitCase = text => text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');

function tokens(value) {
  const words = key(splitCase(value)).match(/[\p{L}\p{N}]+[+#]*/gu) ?? [];
  return new Set(words.filter(w => !stop.has(w)).map(word));
}

function query(topic) {
  if (!topic) return null;
  const title = key(splitCase(topic))
    .replace(/^(?:(?:what (?:do|did) (?:i|we|you) (?:know|remember|learn)|what have (?:i|we) learned) about |(?:can you )?(?:review|explain|remind me about|quiz me on) |i took )/, '')
    .replace(/(?: with me)?[?!.]*$/, '');
  const terms = tokens(title);
  const expansion = expansions.get(title) ?? (terms.size === 1 && expansions.get([...terms][0]));
  return { original: key(topic), title, terms: [...terms], expanded: expansion && [...tokens(expansion)] };
}

function index(note) {
  const concept = tokens(note.concept), project = tokens(note.project), observation = tokens(note.observation);
  const all = new Set([...concept, ...project, ...observation]);
  return { note, concept, project, observation, all, conceptKey: key(note.concept), projectKey: key(note.project) };
}

function score(row, search) {
  if (!search) return 1;
  if (row.conceptKey === search.original) return 12;
  if (row.projectKey === search.original) return 11;
  if (row.conceptKey === search.title) return 10;
  if (row.projectKey === search.title) return 9;
  for (const terms of [search.terms, search.expanded]) {
    if (!terms?.length) continue;
    const matches = field => terms.every(t => field.has(t));
    if (!matches(row.all)) continue;
    const priority = terms === search.terms ? 4 : 0;
    return priority + (matches(row.concept) ? 4 : matches(row.project) ? 3 : matches(row.observation) ? 2 : 1);
  }
  return 0;
}

function ranked(rows, topic) {
  const search = query(topic);
  const results = rows.map(row => ({ note: row.note, score: score(row, search) }))
    .filter(row => row.score)
    .sort((a, b) => b.score - a.score || b.note.at - a.note.at);
  // Fall back to a spelled-out acronym only when there are no literal matches.
  return search?.expanded && results[0]?.score > 4 ? results.filter(row => row.score > 4) : results;
}

export function selectNotes(notes, { topic, project, prerequisites, mode }) {
  const scope = project && key(project);
  const rows = notes.filter(n => !scope || key(n.project) === scope).map(index);
  const primary = ranked(rows, topic);
  const matches = primary.slice(0, 3);
  if (topic && mode !== 'recall' && prerequisites) {
    // A related concept supplies background only. Direct matches get priority,
    // each prerequisite gets at most one note, and the total never exceeds three.
    for (const prerequisite of prerequisites) {
      if (matches.length >= 3) break;
      const best = ranked(rows, prerequisite)[0];
      if (best && !matches.some(m => m.note === best.note)) matches.push({ ...best, prerequisite });
    }
  }
  return { matches, hasMore: primary.length > 3 };
}

export function findNotes(notes, query) {
  return selectNotes(notes, query).matches.map(row => row.note);
}
