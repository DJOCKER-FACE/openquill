/** Verb inflections keyed by word, then by the model's `FROM_TO` tag pair. */
export type VerbForms = Record<string, Record<string, string>>;

export type TagEdit =
  | { kind: 'keep' | 'delete' | 'unknown' }
  | { kind: 'append' | 'replace' | 'merge'; text: string };

const keep: TagEdit = { kind: 'keep' };

function replace(word: string, text: string | undefined): TagEdit {
  return text && text !== word ? { kind: 'replace', text } : keep;
}

/** Turn one predicted tag into an edit of the word it was predicted for. */
export function readTag(tag: string, word: string, verbs: VerbForms): TagEdit {
  if (tag.startsWith('$APPEND_')) return { kind: 'append', text: tag.slice(8) };
  if (tag.startsWith('$REPLACE_')) return replace(word, tag.slice(9));
  if (tag.startsWith('$TRANSFORM_VERB_')) {
    const text = Object.hasOwn(verbs, word)
      ? verbs[word]![tag.slice(16)]
      : undefined;
    return text ? replace(word, text) : { kind: 'unknown' };
  }
  switch (tag) {
    case '$DELETE':
      return { kind: 'delete' };
    case '$MERGE_SPACE':
      return { kind: 'merge', text: '' };
    case '$MERGE_HYPHEN':
      return { kind: 'merge', text: '-' };
    case '$TRANSFORM_CASE_CAPITAL':
      return replace(word, word.charAt(0).toUpperCase() + word.slice(1));
    case '$TRANSFORM_CASE_CAPITAL_1':
      return replace(
        word,
        word.charAt(0) + word.charAt(1).toUpperCase() + word.slice(2),
      );
    case '$TRANSFORM_CASE_LOWER':
      return replace(word, word.toLowerCase());
    case '$TRANSFORM_CASE_UPPER':
      return replace(word, word.toUpperCase());
    case '$TRANSFORM_AGREEMENT_PLURAL':
      return replace(word, `${word}s`);
    case '$TRANSFORM_AGREEMENT_SINGULAR':
      return word.endsWith('s') ? replace(word, word.slice(0, -1)) : keep;
    case '$TRANSFORM_SPLIT_HYPHEN':
      return replace(word, word.replaceAll('-', ' '));
    case '$KEEP':
      return keep;
    default:
      return { kind: 'unknown' };
  }
}
