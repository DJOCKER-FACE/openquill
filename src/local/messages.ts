import type { GrammarResult } from '../grammar/engine';
import { isRecord, type Envelope } from '../messages';
import {
  dictionaryWord,
  parseLocalSettings,
  type LocalPreferences,
  type LocalSettings,
} from '../settings/local';
import type { SuggestionCandidate } from '../suggestions/model';
import type { LocalLanguage } from './language';

export const localChunkLimit = 1200;

export type LocalRequest =
  | Envelope<'local-preferences', null>
  | Envelope<'local-settings', LocalSettings>
  | Envelope<'dictionary-word', { word: string; add: boolean }>
  | Envelope<
      'local-check' | 'grammar-check' | 'pasted-check',
      { text: string; language?: LocalLanguage }
    >;

export type LocalResponse =
  | Envelope<'local-preferences', LocalPreferences>
  | Envelope<'local-result', SuggestionCandidate[]>
  | Envelope<'grammar-result', GrammarResult>;

export function parseLocalRequest(message: unknown): LocalRequest | undefined {
  if (!isRecord(message) || message.version !== 1) return;
  const { type, payload } = message;
  if (type === 'local-preferences' && payload === null)
    return { version: 1, type, payload };
  if (!isRecord(payload)) return;
  if (type === 'local-settings') {
    const settings = parseLocalSettings(payload);
    if (Object.keys(settings).length)
      return { version: 1, type, payload: settings };
  }
  if (
    type === 'dictionary-word' &&
    typeof payload.word === 'string' &&
    payload.word.length <= 128 &&
    typeof payload.add === 'boolean'
  ) {
    const word = dictionaryWord(payload.word);
    if (word) return { version: 1, type, payload: { word, add: payload.add } };
  }
  if (
    (type === 'local-check' ||
      type === 'grammar-check' ||
      type === 'pasted-check') &&
    typeof payload.text === 'string' &&
    payload.text.length <= localChunkLimit
  )
    return {
      version: 1,
      type,
      payload: {
        text: payload.text,
        ...((payload.language === 'en' ||
          payload.language === 'fr' ||
          payload.language === 'other') && { language: payload.language }),
      },
    };
}
