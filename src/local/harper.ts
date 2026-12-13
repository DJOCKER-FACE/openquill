import {
  createBinaryModuleFromUrl,
  Dialect,
  LocalLinter,
  SuggestionKind,
  type BinaryModule,
} from 'harper.js';
import type { LocalPreferences } from '../settings/local';
import { convertHarperFindings, type HarperFinding } from './convert';
import { chooseSpelling, commonSlips, contractions } from './spelling';

async function createLinter(binary: BinaryModule, dialect: Dialect) {
  const linter = new LocalLinter({ binary, dialect });
  const defaults = await linter.getLintConfig();
  await linter.setLintConfig({
    ...defaults,
    CompoundNouns: false,
    NounVerbConfusion: false,
    OxfordComma: false,
  });
  return linter;
}

/** Keep the words the dictionary knows, asking about each word once. */
function createWordFilter(linter: LocalLinter) {
  const known = new Map<string, boolean>();
  return async (words: readonly string[]) => {
    if (known.size > 2000) known.clear();
    const asked = words.filter((word) => !known.has(word));
    if (asked.length) {
      const unknown = new Set<string>();
      const lints = await linter.lint(asked.join('\n\n'), {
        language: 'plaintext',
      });
      for (const lint of lints) {
        if (['Spelling', 'Typo'].includes(lint.lint_kind()))
          unknown.add(lint.get_problem_text());
        lint.free();
      }
      for (const word of asked) known.set(word, !unknown.has(word));
    }
    return words.filter((word) => known.get(word));
  };
}

async function createChecker(binary: BinaryModule, dialect: Dialect) {
  const linter = await createLinter(binary, dialect);
  return { linter, knownWords: createWordFilter(linter) };
}

export function createHarperChecker(loadBinary: () => BinaryModule) {
  const linters = new Map<Dialect, ReturnType<typeof createChecker>>();
  let binary: BinaryModule | undefined;

  return async (
    text: string,
    preferences: Pick<LocalPreferences, 'dialect' | 'dictionary'>,
  ) => {
    const dialect =
      preferences.dialect === 'en-GB' ? Dialect.British : Dialect.American;
    let linter = linters.get(dialect);
    if (!linter) {
      binary ??= loadBinary();
      linter = createChecker(binary, dialect);
      linters.set(dialect, linter);
      void linter.catch(() => linters.delete(dialect));
    }
    const { linter: harper, knownWords } = await linter;
    const lints = await harper.lint(text, { language: 'plaintext' });
    const findings: HarperFinding[] = [];
    try {
      for (const lint of lints) {
        const suggestions = lint.suggestions();
        const span = lint.span();
        try {
          const original = lint.get_problem_text();
          const options = suggestions.map((item) =>
            item.get_replacement_text(),
          );
          const contraction = contractions[original];
          // Harper offers to split some unknown words ("tiem" to "ti em"). Look for a typo instead.
          const split =
            lint.lint_kind() === 'Typo' &&
            options[0]?.replace(' ', '') === original;
          const kind = contraction || split ? 'Spelling' : lint.lint_kind();
          const replacement =
            contraction ??
            (kind === 'Spelling'
              ? chooseSpelling(original, [
                  ...(split ? [] : options),
                  ...(await knownWords(commonSlips(original))),
                ])
              : options[0]);
          if (replacement !== undefined) {
            findings.push({
              start: span.start,
              end: span.end,
              kind,
              original,
              reason: lint.message(),
              replacement,
              insertAfter:
                kind !== 'Spelling' &&
                suggestions[0]?.kind() === SuggestionKind.InsertAfter,
            });
          }
        } finally {
          span.free();
          for (const suggestion of suggestions) suggestion.free();
        }
      }
    } finally {
      for (const lint of lints) lint.free();
    }
    return convertHarperFindings(text, findings, preferences.dictionary).slice(
      0,
      12,
    );
  };
}

export const checkLocally = createHarperChecker(() =>
  createBinaryModuleFromUrl(
    chrome.runtime.getURL('harper_wasm_slim_bg.wasm'),
    'slim',
  ),
);
