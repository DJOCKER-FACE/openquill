import type { TagEdit } from './edits';

export type EditContext = {
  word: string;
  previous?: string;
  next?: string;
  confidence: number;
  /** Nothing follows the word, so the writer may still be typing. */
  last: boolean;
};

const words = (list: string) => new Set(list.split(' '));
const prepositions = words(
  'about after against among around as at before between by during for from in into of off on onto over through to toward towards under until upon with within without',
);
const articles = words('a an the');
const connectives = words(
  'and but or nor because unless until if though although',
);
const quantities = words(
  'one two three four five six seven eight nine ten eleven twelve hundred thousand million all some none most many few every each any',
);
const subjects = words('i you he she it we they this that these those');
const dates =
  /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$|^(?:january|february|march|april|may|june|july|august|september|october|november|december|today|tomorrow|tonight|noon|midnight)$|^\d/iu;
const negated =
  /^(?:ai|are|ca|could|did|does|do|had|has|have|is|might|must|need|should|was|were|wo|would)n['’]?t$/iu;

function isNegative(word: string) {
  return (
    negated.test(word) ||
    /^(?:not|no|never|none|nothing|nobody|cannot|without|n't)$/iu.test(word)
  );
}

/** Reject edits that could change what the writer means, and ask for more confidence on risky ones. */
export function acceptsEdit(edit: TagEdit, context: EditContext): boolean {
  const { word, previous, next, confidence, last } = context;
  const lower = word.toLowerCase();
  if (edit.kind === 'delete') {
    if (previous?.toLowerCase() === lower) return true;
    if (
      isNegative(word) ||
      connectives.has(lower) ||
      quantities.has(lower) ||
      /\p{N}/u.test(word)
    )
      return false;
    return (
      confidence >= (prepositions.has(lower) || lower === 'am' ? 0.6 : 0.75)
    );
  }
  if (edit.kind === 'append') {
    const added = edit.text.toLowerCase();
    if (isNegative(added) || quantities.has(added)) return false;
    if (/^[^\p{L}]+$/u.test(added)) {
      if (added === ',') return confidence >= 0.6;
      return added === "'" && confidence >= 0.8;
    }
    if (last && !next && !/^(?:it|them)$/u.test(added)) return false;
    if (articles.has(added)) return confidence >= 0.6;
    if (prepositions.has(added)) return confidence >= 0.75;
    return confidence >= (subjects.has(added) ? 0.75 : 0.7);
  }
  if (edit.kind === 'replace') {
    const changed = edit.text.toLowerCase();
    if (isNegative(word) !== isNegative(changed)) return false;
    if (/\p{N}/u.test(word)) return false;
    if (/^[^\p{L}]+$/u.test(word))
      return (edit.text === '?' || edit.text === ',') && confidence >= 0.8;
    if (quantities.has(lower) || quantities.has(changed))
      return confidence >= 0.9;
    if (articles.has(lower) && articles.has(changed))
      return confidence >= (lower === 'the' || changed === 'the' ? 0.85 : 0.5);
    if (prepositions.has(lower) && prepositions.has(changed))
      return confidence >= 0.75 && !(next && dates.test(next));
    if (subjects.has(lower) && subjects.has(changed)) return confidence >= 0.9;
    // "to effect a change" is a correct, if formal, use of the verb.
    if (lower === 'effect' && previous?.toLowerCase() === 'to') return false;
  }
  return true;
}
