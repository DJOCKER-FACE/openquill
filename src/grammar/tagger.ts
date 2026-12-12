import type { TextRange } from '../fields/adapter';
import { createBytePairEncoder, type TokenizerData } from './byte-pairs';
import { readTag, type VerbForms } from './edits';
import { acceptsEdit } from './guards';

export type GrammarData = TokenizerData & {
  labels: string[];
  verbs: VerbForms;
  /** Token that stands for the position before the first word. */
  startToken: number;
};

/** Run the model over one sentence. Scores hold one row of labels per token. */
export type RunModel = (tokens: readonly number[]) => Promise<Float32Array>;

export type GrammarEdit = TextRange & { replacement: string };
export type SentenceResult = {
  edits: GrammarEdit[];
  /** The model suspects an error that it could not fix with confidence. */
  uncertain: boolean;
};

const passLimit = 3;
const tokenLimit = 256;
const contraction = /(?<=\p{L})(?:n't|'(?:s|m|re|ve|ll|d))$/iu;
const droppedApostrophe =
  /^(?:(do|does|did|is|are|was|were|has|have|had|could|would|should|ca|wo)(nt)|(i)(m|ve)|(you|they)(re|ve)|(that|what|there)(s))$/iu;
const wordPattern =
  /[\p{L}\p{M}\p{N}_]+(?:['-][\p{L}\p{M}\p{N}_]+)*|[^\s\p{L}\p{M}\p{N}_]/gu;

type Slot = TextRange & { text: string; original: string };

/** Split text into words, separating contractions the way the training data did. */
export function splitWords(text: string): Slot[] {
  return [...text.matchAll(wordPattern)].flatMap(({ 0: word, index }) => {
    const slot = (value: string, start: number, fixed = value): Slot => ({
      start,
      end: start + value.length,
      text: fixed,
      original: value,
    });
    // Restore a dropped apostrophe first ("didnt"), so the model reads the intended word.
    const [head, tail] =
      word.match(droppedApostrophe)?.slice(1).filter(Boolean) ?? [];
    if (head && tail)
      return [
        slot(head, index, head === 'i' ? 'I' : head),
        slot(
          tail,
          index + head.length,
          tail.toLowerCase() === 'nt' ? "n't" : `'${tail}`,
        ),
      ];
    const suffix = word.match(contraction)?.[0] ?? '';
    const stem = word.slice(0, word.length - suffix.length);
    return suffix
      ? [slot(stem, index), slot(suffix, index + stem.length)]
      : [slot(word, index)];
  });
}

function pick(scores: Float32Array, row: number, size: number, bias: number) {
  const from = row * size;
  let best = 0;
  let top = -Infinity;
  for (let index = 0; index < size; index++) {
    const score = scores[from + index]!;
    if (score > top) {
      top = score;
      best = index;
    }
  }
  let total = 0;
  for (let index = 0; index < size; index++)
    total += Math.exp(scores[from + index]! - top);
  const keep = Math.exp(scores[from]! - top) / total;
  const confidence = 1 / total;
  return { best: keep + bias > confidence ? 0 : best, confidence, keep };
}

/** Find grammar edits in one sentence by tagging words, applying the tags, and tagging again. */
export function createTagger(
  data: GrammarData,
  run: RunModel,
  { confidence: minimum = 0.5, keepBias = 0.2, doubt = 0.5 } = {},
) {
  const encode = createBytePairEncoder(data);
  const { labels, verbs, startToken } = data;

  return async (sentence: string): Promise<SentenceResult> => {
    const plain = sentence.replace(/[’‘]/gu, "'");
    let slots: Slot[] = splitWords(plain);
    const first = slots[0]?.start ?? 0;
    const removed: Slot[] = [];
    let uncertain = false;
    for (let pass = 0; pass < passLimit && slots.length; pass++) {
      const tokens = [startToken];
      const rows = [0];
      for (const { text } of slots) {
        rows.push(tokens.length);
        tokens.push(...encode(text));
      }
      if (tokens.length > tokenLimit) break;
      const scores = await run(tokens);
      let changed = false;
      uncertain = false;
      const next: Slot[] = [];
      const sequence: (Slot | undefined)[] = [undefined, ...slots];
      for (let index = 0; index < sequence.length; index++) {
        const slot = sequence[index];
        const { best, confidence, keep } = pick(
          scores,
          rows[index]!,
          labels.length,
          keepBias,
        );
        const trusted = best !== 0 && confidence >= minimum;
        const proposed = trusted
          ? readTag(labels[best]!, slot?.text ?? '', verbs)
          : undefined;
        const following = sequence[index + 1];
        const edit =
          proposed &&
          proposed.kind !== 'unknown' &&
          acceptsEdit(proposed, {
            word: slot?.text ?? '',
            previous: next.at(-1)?.text,
            next: following?.text,
            confidence,
            last: !following,
          })
            ? proposed
            : undefined;
        if (trusted ? !edit : keep < doubt) uncertain = true;
        if (edit?.kind === 'append') {
          changed = true;
          const at = slot?.end ?? first;
          if (slot) next.push(slot);
          next.push({ start: at, end: at, text: edit.text, original: '' });
          continue;
        }
        if (!slot) continue;
        if (edit?.kind === 'delete') {
          changed = true;
          if (slot.original) removed.push(slot);
          continue;
        }
        if (edit?.kind === 'merge' && following) {
          changed = true;
          next.push({
            start: slot.start,
            end: following.end,
            text: slot.text + edit.text + following.text,
            original: plain.slice(slot.start, following.end),
          });
          index++;
          continue;
        }
        if (edit?.kind === 'replace') {
          changed = true;
          slot.text = edit.text;
        }
        next.push(slot);
      }
      slots = next;
      if (!changed) break;
    }
    return { edits: collectEdits(plain, slots, removed, first), uncertain };
  };
}

function collectEdits(
  text: string,
  slots: readonly Slot[],
  removed: readonly Slot[],
  first: number,
): GrammarEdit[] {
  const changes = [
    ...slots.filter(
      (slot, index) =>
        slot.text !== slot.original ||
        // Keep the stem of a repaired contraction, so the whole word is replaced.
        (slots[index + 1]?.start === slot.end &&
          /^(?:nt|m|ve|re|s)$/iu.test(slots[index + 1]!.original)),
    ),
    ...removed.map((slot) => ({ ...slot, text: '' })),
  ].sort((a, b) => a.start - b.start || a.end - b.end);
  // Edit a whole contraction at once instead of its separate halves.
  const grouped: (TextRange & { text: string })[] = [];
  for (const { start, end, text: value } of changes) {
    const last = grouped.at(-1);
    const joined = last?.end === start && last.start < last.end;
    if (joined && start < end) {
      last.end = end;
      last.text += value;
    } else if (joined && last.text) {
      // A word added right after a changed one belongs to the same correction.
      last.text += /^[\p{L}\p{N}]/u.test(value) ? ` ${value}` : value;
    } else grouped.push({ start, end, text: value });
  }
  return grouped.map(({ start, end, text: value }) => {
    const spaced = /^[\p{L}\p{N}]/u.test(value);
    if (start === end)
      return {
        start,
        end,
        replacement: !spaced
          ? value
          : start === first
            ? `${value} `
            : ` ${value}`,
      };
    if (value) return { start, end, replacement: value };
    const before = start === 0 || text[start - 1] === ' ';
    const after = end === text.length || text[end] === ' ';
    if (!before || !after) return { start, end, replacement: '' };
    return start
      ? { start: start - 1, end, replacement: '' }
      : { start, end: Math.min(end + 1, text.length), replacement: '' };
  });
}
