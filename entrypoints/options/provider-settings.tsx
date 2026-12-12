import { useEffect, useState } from 'preact/hooks';
import { providerPermissions } from '../../src/providers/permissions';
import {
  providerErrorMessage,
  sendProviderRequest,
} from '../../src/providers/client';
import type { ProviderError } from '../../src/providers/provider';
import {
  apiFormats,
  parseDestination,
  parseProfileDraft,
  presets,
  sameDestination,
  type ApiFormat,
  type Preset,
  type ProfileDraft,
  type ProfileState,
  type ProfileView,
} from '../../src/providers/profiles';

function newProfile(preset: Preset = 'openai'): ProfileDraft {
  const { name, baseUrl, apiFormat, model } = presets[preset];
  return { name, preset, baseUrl, apiFormat, model, rememberKey: true };
}

function editProfile(profile: ProfileView): ProfileDraft {
  const { id, name, preset, apiFormat, baseUrl, model, rememberKey } = profile;
  return { id, name, preset, apiFormat, baseUrl, model, rememberKey };
}

function describeError(error: ProviderError) {
  return error === 'refusal'
    ? 'The model declined the test request. Try a different model.'
    : providerErrorMessage[error];
}

export function ProviderSettings() {
  const [state, setState] = useState<ProfileState>({ profiles: [] });
  const [draft, setDraft] = useState<ProfileDraft>(newProfile);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<'baseUrl' | 'model' | 'apiKey'>();
  const destination = parseDestination(draft.baseUrl);
  const previous = state.profiles.find(({ id }) => id === draft.id);
  const keepKey = Boolean(
    destination &&
    previous?.hasKey &&
    sameDestination(previous, { ...draft, baseUrl: destination.baseUrl }),
  );

  function load(profile?: ProfileView) {
    setDraft(profile ? editProfile(profile) : newProfile());
    setStatus('');
    setError('');
    setInvalid(undefined);
  }

  function change(update: Partial<ProfileDraft>) {
    setDraft({ ...draft, ...update });
    setStatus('');
    setError('');
    setInvalid(undefined);
  }

  useEffect(() => {
    void sendProviderRequest({
      version: 1,
      type: 'provider-profiles',
      payload: null,
    })
      .then(
        (response) => {
          if (response.type !== 'provider-profiles') return;
          setState(response.payload);
          load(
            response.payload.profiles.find(
              ({ id }) => id === response.payload.activeId,
            ) ?? response.payload.profiles[0],
          );
        },
        () => setError('Could not load provider profiles.'),
      )
      .finally(() => setBusy(false));
  }, []);

  function validate() {
    function invalidField(field: typeof invalid, message: string) {
      setInvalid(field);
      setError(message);
    }
    if (!destination)
      return invalidField(
        'baseUrl',
        'Enter an HTTPS base URL or an HTTP loopback URL without credentials, query or fragment.',
      );
    if (!draft.model.trim()) return invalidField('model', 'Enter a model ID.');
    if (
      presets[draft.preset].keyRequired &&
      !(draft.apiKey ?? (keepKey ? 'saved' : '')).trim()
    )
      return invalidField('apiKey', 'Enter an API key for this provider.');
    const valid = parseProfileDraft(draft);
    if (!valid) {
      setError('Check the URL, model ID and API key format.');
      return;
    }
    return valid;
  }

  async function operate(type: 'provider-save' | 'provider-probe') {
    if (busy) return;
    setStatus('');
    setError('');
    const valid = validate();
    if (!valid || !destination) return;
    setBusy(true);
    try {
      const granted = await chrome.permissions.request(
        providerPermissions(
          destination.pattern,
          type === 'provider-save',
          valid.apiKey === undefined ? keepKey : Boolean(valid.apiKey),
        ),
      );
      if (!granted) throw new Error(providerErrorMessage.permission);
      const response = await sendProviderRequest({
        version: 1,
        type,
        payload: valid,
      });
      if (response.type === 'provider-profiles') {
        setState(response.payload);
        const saved =
          response.payload.profiles.find(({ id }) => id === valid.id) ??
          response.payload.profiles.at(-1);
        if (saved) load(saved);
        setStatus('Provider profile saved.');
      } else if (response.type === 'provider-probe') {
        if (!response.payload.ok)
          throw new Error(describeError(response.payload.error));
        const authorization =
          valid.apiKey || (valid.apiKey === undefined && keepKey)
            ? 'Authentication accepted.'
            : 'No API key was sent.';
        setStatus(
          `Connected. ${authorization} The model responded successfully.`,
        );
        const refreshed = await sendProviderRequest({
          version: 1,
          type: 'provider-profiles',
          payload: null,
        });
        if (refreshed.type === 'provider-profiles') setState(refreshed.payload);
      }
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'The provider request failed.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function updateProfile(type: 'provider-active' | 'provider-remove') {
    if (!previous || busy) return;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const response = await sendProviderRequest({
        version: 1,
        type,
        payload: { id: previous.id },
      });
      if (response.type !== 'provider-profiles') return;
      setState(response.payload);
      if (type === 'provider-remove') load();
      setStatus(
        type === 'provider-active'
          ? 'Active profile updated.'
          : 'Profile removed.',
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Could not update the profile.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="settings-panel" aria-labelledby="providers-heading">
      <div class="panel-heading">
        <h2 id="providers-heading">Your model</h2>
        <p class="muted">
          Optional. Connect one to rewrite selected text and to get a second
          opinion on tricky sentences.
        </p>
      </div>
      {state.profiles.length > 0 && (
        <div class="settings-actions">
          {state.profiles.length > 1 || !previous ? (
            <label class="setting">
              Saved profiles
              <select
                value={draft.id ?? ''}
                disabled={busy}
                onChange={(event) =>
                  load(
                    state.profiles.find(
                      ({ id }) => id === event.currentTarget.value,
                    ),
                  )
                }
              >
                <option value="">New profile</option>
                {state.profiles.map(({ id, name, model }) => (
                  <option key={id} value={id}>
                    {name} &middot; {model}
                    {id === state.activeId ? ' (active)' : ''}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <button disabled={busy} onClick={() => load()}>
              New profile
            </button>
          )}
          {previous && previous.id !== state.activeId && (
            <button
              disabled={busy}
              onClick={() => void updateProfile('provider-active')}
            >
              Use this profile
            </button>
          )}
        </div>
      )}
      <form
        noValidate
        class="provider-form"
        onSubmit={(event) => {
          event.preventDefault();
          void operate('provider-save');
        }}
      >
        <fieldset disabled={busy}>
          <div class="provider-fields">
            <label class="setting">
              Provider preset
              <select
                value={draft.preset}
                onChange={(event) => {
                  const next = newProfile(event.currentTarget.value as Preset);
                  change({
                    ...next,
                    rememberKey: draft.rememberKey,
                    apiKey: undefined,
                  });
                }}
              >
                {Object.entries(presets).map(([id, preset]) => (
                  <option value={id} key={id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </label>
            {draft.preset === 'custom' && (
              <label class="setting">
                API format
                <select
                  value={draft.apiFormat}
                  onChange={(event) =>
                    change({
                      apiFormat: event.currentTarget.value as ApiFormat,
                      apiKey: undefined,
                    })
                  }
                >
                  {Object.entries(apiFormats).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label class="setting provider-wide">
              API base URL
              <input
                type="url"
                value={draft.baseUrl}
                maxLength={2048}
                placeholder="https://api.example.com/v1"
                aria-invalid={invalid === 'baseUrl'}
                onInput={(event) =>
                  change({ baseUrl: event.currentTarget.value })
                }
              />
            </label>
            <label class="setting provider-wide">
              Model ID
              <input
                value={draft.model}
                maxLength={200}
                aria-invalid={invalid === 'model'}
                onInput={(event) =>
                  change({ model: event.currentTarget.value })
                }
              />
            </label>
            <label class="setting provider-wide">
              API key {presets[draft.preset].keyRequired ? '' : '(optional)'}
              <input
                type="password"
                autoComplete="new-password"
                maxLength={2048}
                value={draft.apiKey ?? ''}
                placeholder={
                  keepKey && draft.apiKey === undefined
                    ? 'Saved key ••••••••'
                    : undefined
                }
                aria-invalid={invalid === 'apiKey'}
                onInput={(event) =>
                  change({ apiKey: event.currentTarget.value || undefined })
                }
              />
            </label>
          </div>
          {keepKey &&
            !presets[draft.preset].keyRequired &&
            draft.apiKey !== '' && (
              <button
                type="button"
                class="link"
                onClick={() => change({ apiKey: '' })}
              >
                Clear saved key
              </button>
            )}
          {keepKey && draft.apiKey === '' && (
            <p class="muted">The saved key will be cleared when you save.</p>
          )}
          {destination && (
            <p class="destination">
              Requests go to <code>{destination.baseUrl}</code>. Connection
              tests send a sample sentence.
            </p>
          )}
          {draft.preset === 'custom' && (
            <p class="muted">
              For a local server such as Ollama or LM Studio, choose
              OpenAI-compatible and enter its loopback API URL, including /v1 if
              the server uses it.
            </p>
          )}
          <div class="settings-actions">
            <button class="primary" type="submit">
              Save profile
            </button>
            <button
              type="button"
              onClick={() => void operate('provider-probe')}
            >
              Test connection
            </button>
            {previous && (
              <button
                type="button"
                class="quiet danger"
                onClick={() => void updateProfile('provider-remove')}
              >
                Remove profile
              </button>
            )}
          </div>
        </fieldset>
      </form>
      {busy && <p role="status">Working…</p>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
