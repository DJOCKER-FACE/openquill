import { render } from 'preact';
import '../../src/ui.css';
import './options.css';
import { LocalSettings } from './local-settings';
import { ProviderSettings } from './provider-settings';

render(
  <main class="options">
    <h1>OpenQuill options</h1>
    <section aria-label="Review shortcut">
      {import.meta.env.FIREFOX ? (
        <p>
          To change the review shortcut, open Add-ons and themes, then choose
          Manage Extension Shortcuts from the settings menu.
        </p>
      ) : (
        <button
          onClick={() =>
            void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
          }
        >
          Configure the review shortcut
        </button>
      )}
    </section>
    <LocalSettings />
    <ProviderSettings />
  </main>,
  document.getElementById('app')!,
);
