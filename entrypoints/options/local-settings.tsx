import { useEffect, useState } from 'preact/hooks';
import { requestLocal } from '../../src/local/review';
import type { LocalRequest } from '../../src/local/messages';
import {
  dictionaryWord,
  localPreferencesKey,
  pastedReviewKey,
  parseLocalPreferences,
  type LocalPreferences,
} from '../../src/settings/local';

export function LocalSettings() {
  const [preferences, setPreferences] = useState<LocalPreferences>();
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pastedReview, setPastedReview] = useState<boolean>();

  async function update(request: LocalRequest) {
    setError('');
    setBusy(true);
    try {
      const response = await requestLocal(request);
      if (response?.type !== 'local-preferences')
        throw new Error('Could not save the offline settings. Try again.');
      setPreferences(response.payload);
      return true;
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Offline settings are unavailable.',
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void update({ version: 1, type: 'local-preferences', payload: null });
    void chrome.storage.local.get(pastedReviewKey).then(
      (stored) => setPastedReview(stored[pastedReviewKey] === true),
      () => setError('Could not load pasted-text review settings.'),
    );
    function onChanged(
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) {
      if (area !== 'local') return;
      if (Object.hasOwn(changes, pastedReviewKey))
        setPastedReview(changes[pastedReviewKey]?.newValue === true);
      const next = parseLocalPreferences(
        changes[localPreferencesKey]?.newValue,
      );
      if (next) setPreferences(next);
    }
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);

  return (
    <section class="settings-panel" aria-labelledby="offline-heading">
      <h2 id="offline-heading">Offline checking</h2>
      <label class="setting">
        English dialect
        <select
          value={preferences?.dialect}
          disabled={!preferences || busy}
          onChange={(event) => {
            const dialect =
              event.currentTarget.value === 'en-GB' ? 'en-GB' : 'en-US';
            void update({
              version: 1,
              type: 'local-dialect',
              payload: { dialect },
            });
          }}
        >
          <option value="en-US">English (US)</option>
          <option value="en-GB">English (UK)</option>
        </select>
      </label>
      <label class="setting">
        <span>
          <input
            type="checkbox"
            checked={pastedReview ?? false}
            disabled={pastedReview === undefined}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setPastedReview(checked);
              void chrome.storage.local
                .set({ [pastedReviewKey]: checked })
                .catch(() => {
                  setPastedReview(!checked);
                  setError('Could not save pasted-text review settings.');
                });
            }}
          />
          {' Enable pasted-text review in the panel'}
        </span>
      </label>
      <h3>Personal dictionary</h3>
      <form
        class="settings-actions"
        onSubmit={async (event) => {
          event.preventDefault();
          const normalized = dictionaryWord(word);
          if (!normalized) {
            setError('Enter one word using letters, apostrophes or hyphens.');
            return;
          }
          if (
            await update({
              version: 1,
              type: 'dictionary-word',
              payload: { word: normalized, add: true },
            })
          )
            setWord('');
        }}
      >
        <label class="setting">
          New dictionary word
          <input
            value={word}
            maxLength={64}
            onInput={(event) => setWord(event.currentTarget.value)}
          />
        </label>
        <button disabled={!preferences || busy || !word.trim()}>
          Add word
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {preferences?.dictionary.length ? (
        <ul class="settings-list">
          {preferences.dictionary.map((item) => (
            <li key={item}>
              <span>{item}</span>
              <button
                type="button"
                aria-label={`Remove ${item}`}
                disabled={busy}
                onClick={() =>
                  void update({
                    version: 1,
                    type: 'dictionary-word',
                    payload: { word: item, add: false },
                  })
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="subtle">
          Words you add are accepted by the spelling checker.
        </p>
      )}
    </section>
  );
}
