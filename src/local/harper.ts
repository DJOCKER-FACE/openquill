import {
  createBinaryModuleFromUrl,
  Dialect,
  LocalLinter,
  SuggestionKind,
  type BinaryModule,
} from 'harper.js';
import type { LocalPreferences } from '../settings/local';
import { convertHarperFindings, type HarperFinding } from './convert';
import { chooseSpelling } from './spelling';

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

export function createHarperChecker(loadBinary: () => BinaryModule) {
  const linters = new Map<Dialect, Promise<LocalLinter>>();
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
      linter = createLinter(binary, dialect);
      linters.set(dialect, linter);
      void linter.catch(() => linters.delete(dialect));
    }
    const lints = await (await linter).lint(text, { language: 'plaintext' });
    const findings: HarperFinding[] = [];
    try {
      for (const lint of lints) {
        const suggestions = lint.suggestions();
        const span = lint.span();
        try {
          const kind = lint.lint_kind();
          const original = lint.get_problem_text();
          const spelling =
            kind === 'Spelling' &&
            chooseSpelling(
              original,
              suggestions.map((item) => item.get_replacement_text()),
            );
          const [suggestion] =
            kind === 'Spelling'
              ? suggestions.filter(
                  (item) => item.get_replacement_text() === spelling,
                )
              : suggestions;
          if (suggestion) {
            findings.push({
              start: span.start,
              end: span.end,
              kind,
              original,
              reason: lint.message(),
              replacement: suggestion.get_replacement_text(),
              insertAfter: suggestion.kind() === SuggestionKind.InsertAfter,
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
