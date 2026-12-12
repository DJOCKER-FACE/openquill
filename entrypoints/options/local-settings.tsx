import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { requestLocal } from '../../src/local/review';
import type { LocalRequest } from '../../src/local/messages';
import {
  dictionaryWord,
  localPreferencesKey,
  pastedReviewKey,
  parseLocalPreferences,
  type LocalPreferences,
  type LocalSettings as Settings,
  type ModelChecks,
} from '../../src/settings/local';
import { Icon } from '../../src/ui/icons';
import { WritingStylePicker } from '../../src/ui/writing-style';

const modelChecks: Record<ModelChecks, { label: string; detail: string }> = {
  uncertain: {
    label: 'Only when the on-device check is unsure',
    detail: 'Sends single sentences now and then. Uses very few tokens.',
  },
  all: {
    label: 'On everything I write',
    detail: 'Sends every paragraph you edit. More feedback, more tokens.',
  },
};

export function LocalSettings({ model }: { model: ComponentChildren }) {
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
        throw new Error('Could not save your settings. Try again.');
      setPreferences(response.payload);
      return true;
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Settings are unavailable.',
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  const save = (payload: Settings) =>
    void update({ version: 1, type: 'local-settings', payload });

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
    <>
      <section class="settings-panel" aria-labelledby="writing-heading">
        <div class="panel-heading">
          <h2 id="writing-heading">Writing</h2>
          <p class="muted">
            Checking runs on this device and costs nothing. Your text stays
            here.
          </p>
        </div>
        <WritingStylePicker
          detailed
          value={preferences?.style}
          disabled={!preferences || busy}
          onPick={(style) => save({ style })}
        />
        <label class="setting narrow">
          English dialect
          <select
            value={preferences?.dialect}
            disabled={!preferences || busy}
            onChange={(event) =>
              save({
                dialect:
                  event.currentTarget.value === 'en-GB' ? 'en-GB' : 'en-US',
              })
            }
          >
            <option value="en-US">English (US)</option>
            <option value="en-GB">English (UK)</option>
          </select>
        </label>
        <label class="choice">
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
          <span>
            <strong>Enable pasted-text review in the panel</strong>
            <span class="muted">
              Handy for editors OpenQuill cannot reach, such as Google Docs.
            </span>
          </span>
        </label>
        {error && <p role="alert">{error}</p>}
      </section>
      <section class="settings-panel" aria-labelledby="dictionary-heading">
        <div class="panel-heading">
          <h2 id="dictionary-heading">Personal dictionary</h2>
          <p class="muted">
            Words you add are accepted by the spelling checker.
          </p>
        </div>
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
        {Boolean(preferences?.dictionary.length) && (
          <ul class="settings-list">
            {preferences?.dictionary.map((item) => (
              <li key={item}>
                <span>{item}</span>
                <button
                  type="button"
                  class="quiet icon"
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
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {model}
      <section class="settings-panel" aria-labelledby="usage-heading">
        <div class="panel-heading">
          <h2 id="usage-heading">When your model checks text</h2>
          <p class="muted">
            This applies on sites where you allow live checks in the popup.
            Rewrites always wait for you to ask.
          </p>
        </div>
        <fieldset class="choices" disabled={!preferences || busy}>
          <legend class="hidden-label">When your model checks text</legend>
          {Object.entries(modelChecks).map(([id, { label, detail }]) => (
            <label class="choice" key={id}>
              <input
                type="radio"
                name="model-checks"
                checked={preferences?.modelChecks === id}
                onChange={() => save({ modelChecks: id as ModelChecks })}
              />
              <span>
                <strong>{label}</strong>
                <span class="muted">{detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </section>
    </>
  );
}
