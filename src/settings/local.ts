import type { Dialect } from '../providers/provider';
import { isRecord } from '../messages';

export type LocalPreferences = { dialect: Dialect; dictionary: string[] };

export const defaultLocalPreferences: LocalPreferences = {
  dialect: 'en-US',
  dictionary: [],
};
export const localPreferencesKey = 'localPreferences';
export const pastedReviewKey = 'pastedReview';

export function parseLocalPreferences(
  value: unknown,
): LocalPreferences | undefined {
  if (
    isRecord(value) &&
    (value.dialect === 'en-US' || value.dialect === 'en-GB') &&
    Array.isArray(value.dictionary) &&
    value.dictionary.every((entry: unknown) => typeof entry === 'string')
  )
    return { dialect: value.dialect, dictionary: value.dictionary };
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
