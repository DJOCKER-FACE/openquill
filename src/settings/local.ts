import type { Dialect } from '../providers/provider';
import { isRecord } from '../messages';
import {
  defaultWritingStyle,
  isWritingStyle,
  type WritingStyle,
} from './style';

/** When a connected model may check text on its own: only where the bundled model is unsure, or always. */
export type ModelChecks = 'uncertain' | 'all';

export type LocalPreferences = {
  dialect: Dialect;
  style: WritingStyle;
  modelChecks: ModelChecks;
  dictionary: string[];
};
export type LocalSettings = Partial<Omit<LocalPreferences, 'dictionary'>>;

export const defaultLocalPreferences: LocalPreferences = {
  dialect: 'en-US',
  style: defaultWritingStyle,
  modelChecks: 'uncertain',
  dictionary: [],
};
export const localPreferencesKey = 'localPreferences';
export const pastedReviewKey = 'pastedReview';

/** Keep the settings that are valid and ignore everything else. */
export function parseLocalSettings(
  value: Record<string, unknown>,
): LocalSettings {
  const { dialect, style, modelChecks } = value;
  return {
    ...((dialect === 'en-US' || dialect === 'en-GB') && { dialect }),
    ...(isWritingStyle(style) && { style }),
    ...((modelChecks === 'uncertain' || modelChecks === 'all') && {
      modelChecks,
    }),
  };
}

export function parseLocalPreferences(
  value: unknown,
): LocalPreferences | undefined {
  if (
    isRecord(value) &&
    Array.isArray(value.dictionary) &&
    value.dictionary.every((entry: unknown) => typeof entry === 'string')
  )
    return {
      ...defaultLocalPreferences,
      ...parseLocalSettings(value),
      dictionary: value.dictionary,
    };
}

export function dictionaryWord(value: string): string | undefined {
  const word = value.trim().normalize('NFC').replaceAll('’', "'").toLowerCase();
  if (
    word.length <= 64 &&
    /^\p{L}[\p{L}\p{M}]*(?:['-]\p{L}[\p{L}\p{M}]*)*$/u.test(word)
  )
    return word;
}

export async function readLocalPreferences(): Promise<LocalPreferences> {
  const { [localPreferencesKey]: preferences } =
    await chrome.storage.local.get(localPreferencesKey);
  return (
    parseLocalPreferences(preferences) ?? {
      ...defaultLocalPreferences,
      dictionary: [],
    }
  );
}
