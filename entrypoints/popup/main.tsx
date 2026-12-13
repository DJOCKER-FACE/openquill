import { render } from 'preact';
import { openReviewPanel } from '../../src/panel/open';
import { useEffect, useState } from 'preact/hooks';
import type { Response, UiRequest } from '../../src/messages';
import { everySite, type SiteStatus } from '../../src/sites/policy';
import { sendProviderRequest } from '../../src/providers/client';
import type { SiteProviderState } from '../../src/providers/messages';
import { requestLocal } from '../../src/local/review';
import type { LocalRequest } from '../../src/local/messages';
import type { LocalPreferences } from '../../src/settings/local';
import { Icon } from '../../src/ui/icons';
import { Toggle } from '../../src/ui/toggle';
import { WritingStylePicker } from '../../src/ui/writing-style';
import '../../src/ui.css';
import '../../src/ui/writing-style.css';
import './popup.css';

function Popup() {
  const [tabId, setTabId] = useState<number | undefined>();
  const [state, setState] = useState<SiteStatus>();
  const [provider, setProvider] = useState<SiteProviderState>();
  const [preferences, setPreferences] = useState<LocalPreferences>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(request: UiRequest) {
    const response: Response | undefined =
      await chrome.runtime.sendMessage(request);
    if (response?.type === 'site-state') {
      setState(response.payload);
      const settings = await sendProviderRequest({
        version: 1,
        type: 'provider-site',
        payload: { tabId: request.payload.tabId },
      });
      if (settings.type === 'provider-site')
        setProvider(settings.payload ?? undefined);
    } else
      throw new Error(
        response?.type === 'error'
          ? response.payload.message
          : 'OpenQuill could not read site access.',
      );
  }

  async function local(request: LocalRequest) {
    const response = await requestLocal(request);
    if (response?.type !== 'local-preferences')
      throw new Error('Could not save your writing style. Try again.');
    setPreferences(response.payload);
  }

  function report(error: unknown) {
    setError(
      error instanceof Error ? error.message : 'Could not change site access.',
    );
  }

  useEffect(() => {
    void local({ version: 1, type: 'local-preferences', payload: null }).catch(
      report,
    );
    void (async () => {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (tab?.id === undefined) return;
      setTabId(tab.id);
      await send({
        version: 1,
        type: 'site-status',
        payload: { tabId: tab.id },
      });
    })().catch(report);
  }, []);

  async function setSite() {
    if (tabId === undefined || !state?.site) return;
    const { pattern } = state.site;
    const enabled = !state.enabled;
    setBusy(true);
    setError('');
    try {
      if (
        enabled &&
        !state.granted &&
        !(await chrome.permissions.request({ origins: everySite }))
      ) {
        setError('Your browser did not allow access to websites.');
        return;
      }
      await send({
        version: 1,
        type: 'set-site',
        payload: { tabId, pattern, enabled },
      });
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function setPaused() {
    if (tabId === undefined || !state) return;
    setBusy(true);
    setError('');
    try {
      await send({
        version: 1,
        type: 'set-paused',
        payload: { tabId, paused: !state.paused },
      });
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function setLiveChecks() {
    if (tabId === undefined || !provider?.profile) return;
    setBusy(true);
    setError('');
    try {
      const response = await sendProviderRequest({
        version: 1,
        type: 'provider-consent',
        payload: {
          tabId,
          origin: provider.origin,
          profileId: provider.profile.id,
          baseUrl: provider.profile.baseUrl,
          enabled: !provider.live,
        },
      });
      if (response.type === 'provider-site')
        setProvider(response.payload ?? undefined);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  const destination =
    provider?.profile && new URL(provider.profile.baseUrl).host;
  return (
    <main>
      <header>
        <div class="brand">
          <img src="/icon/48.png" alt="" />
          <h1>OpenQuill</h1>
        </div>
        <button
          class="quiet icon"
          title="Open options"
          aria-label="Open options"
          onClick={() => void chrome.runtime.openOptionsPage()}
        >
          <Icon name="settings" size={20} />
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      {state && (
        <section class="card" aria-label="Where to check">
          <div class="row">
            <div>
              <strong>Check my writing</strong>
              <p class="muted">{state.paused ? 'Off' : 'On all websites'}</p>
            </div>
            <Toggle
              on={!state.paused}
              label={state.paused ? 'Enable everywhere' : 'Disable everywhere'}
              disabled={busy}
              onClick={() => void setPaused()}
            />
          </div>
          <div class="row site">
            <div>
              <strong>{state.site?.host ?? 'This page'}</strong>
              <p class="muted" role="status">
                {!state.site
                  ? 'Browsers do not allow extensions on this page.'
                  : state.paused
                    ? 'Off everywhere'
                    : state.enabled
                      ? 'Checking as you write'
                      : state.granted
                        ? 'Turned off on this site'
                        : 'Needs your permission to read websites'}
              </p>
            </div>
            {state.site && (
              <Toggle
                on={state.enabled && !state.paused}
                label={
                  state.enabled ? 'Disable on this site' : 'Enable on this site'
                }
                disabled={busy || state.paused}
                onClick={() => void setSite()}
              />
            )}
          </div>
        </section>
      )}
      <section class="card">
        <WritingStylePicker
          value={preferences?.style}
          disabled={!preferences}
          onPick={(style) =>
            void local({
              version: 1,
              type: 'local-settings',
              payload: { style },
            }).catch(report)
          }
        />
      </section>
      {state?.site &&
        provider?.origin === state.site.origin &&
        (provider.profile ? (
          <section class="card" aria-label="Live model checks">
            <div class="row">
              <strong>Ask {provider.profile.name}</strong>
              <Toggle
                on={provider.live}
                label={
                  provider.live ? 'Turn off live checks' : 'Allow live checks'
                }
                disabled={
                  busy || (!provider.live && (!state.enabled || state.paused))
                }
                onClick={() => void setLiveChecks()}
              />
            </div>
            <p class="muted">
              {preferences?.modelChecks === 'all'
                ? 'Sends the text you write on this site to '
                : 'Sends a sentence only when the on-device check is unsure, to '}
              <code>{destination}</code>.
            </p>
          </section>
        ) : (
          <section class="card" aria-label="Live model checks">
            <p class="muted">
              Checking is free and stays on this device. Connect a model to
              rewrite text and get a second opinion.
            </p>
            <button
              class="link"
              onClick={() => void chrome.runtime.openOptionsPage()}
            >
              Connect a model
            </button>
          </section>
        ))}
      <footer>
        <button
          class="primary"
          disabled={tabId === undefined}
          onClick={() => {
            if (tabId !== undefined)
              void openReviewPanel({ tabId }).then(
                () => window.close(),
                report,
              );
          }}
        >
          Open review
        </button>
      </footer>
    </main>
  );
}

render(<Popup />, document.getElementById('app')!);
