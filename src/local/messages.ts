import { isRecord, type Envelope } from '../messages';
import { dictionaryWord, type LocalPreferences } from '../settings/local';
import type { SuggestionCandidate } from '../suggestions/model';

export const localChunkLimit = 1200;

export type LocalRequest =
  | Envelope<'local-preferences', null>
  | Envelope<'local-dialect', { dialect: LocalPreferences['dialect'] }>
  | Envelope<'dictionary-word', { word: string; add: boolean }>
  | Envelope<'local-check' | 'pasted-check', { text: string }>;

export type LocalResponse =
  | Envelope<'local-preferences', LocalPreferences>
  | Envelope<'local-result', SuggestionCandidate[]>;

export function parseLocalRequest(message: unknown): LocalRequest | undefined {
  if (!isRecord(message) || message.version !== 1) return;
  const { type, payload } = message;
  if (type === 'local-preferences' && payload === null)
    return { version: 1, type, payload };
  if (!isRecord(payload)) return;
  if (
    type === 'local-dialect' &&
    (payload.dialect === 'en-US' || payload.dialect === 'en-GB')
  )
    return { version: 1, type, payload: { dialect: payload.dialect } };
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
    (type === 'local-check' || type === 'pasted-check') &&
    typeof payload.text === 'string' &&
    payload.text.length <= localChunkLimit
  )
    return { version: 1, type, payload: { text: payload.text } };
}
