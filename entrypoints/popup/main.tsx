import { render } from 'preact';
import { openReviewPanel } from '../../src/panel/open';
import { useEffect, useState } from 'preact/hooks';
import type { Response, UiRequest } from '../../src/messages';
import type { SiteStatus } from '../../src/sites/policy';
import { sendProviderRequest } from '../../src/providers/client';
import type { SiteProviderState } from '../../src/providers/messages';
import '../../src/ui.css';

function Popup() {
  const [tabId, setTabId] = useState<number | undefined>();
  const [state, setState] = useState<SiteStatus>();
  const [provider, setProvider] = useState<SiteProviderState>();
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

  function report(error: unknown) {
    setError(
      error instanceof Error ? error.message : 'Could not change site access.',
    );
  }

  useEffect(() => {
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
        !(await chrome.permissions.request({ origins: [pattern] }))
      ) {
        setError('Chrome site access was declined.');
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

  return (
    <main>
      <h1>OpenQuill</h1>
      {state && (
        <>
          <p role="status">
            {state.site
              ? `${state.site.host} · ${state.enabled ? 'Enabled' : 'Disabled'}`
              : 'Site access is unavailable on this page.'}
            {state.paused && ' · Paused globally'}
          </p>
          {state.site && (
            <button disabled={busy} onClick={() => void setSite()}>
              {state.enabled ? 'Disable on this site' : 'Enable on this site'}
            </button>
          )}
          <button disabled={busy} onClick={() => void setPaused()}>
            {state.paused ? 'Resume globally' : 'Pause globally'}
          </button>
        </>
      )}
      {state?.site &&
        provider?.origin === state.site.origin &&
        provider.profile && (
          <section class="popup-provider" aria-label="Live model checks">
            <p>
              <strong>
                Live model checks {provider.live ? 'allowed' : 'off'}
              </strong>
            </p>
            <p>
              Send eligible draft text from {provider.origin} to{' '}
              <code>{provider.profile.baseUrl}</code>.
            </p>
            <button
              disabled={
                busy || (!provider.live && (!state.enabled || state.paused))
              }
              onClick={() => void setLiveChecks()}
            >
              {provider.live ? 'Turn off live checks' : 'Allow live checks'}
            </button>
          </section>
        )}
      {error && <p role="alert">{error}</p>}
      <button
        disabled={tabId === undefined}
        onClick={() => {
          if (tabId !== undefined)
            void openReviewPanel({ tabId }).then(() => window.close(), report);
        }}
      >
        Open review
      </button>
      <button onClick={() => void chrome.runtime.openOptionsPage()}>
        Open options
      </button>
    </main>
  );
}

render(<Popup />, document.getElementById('app')!);
