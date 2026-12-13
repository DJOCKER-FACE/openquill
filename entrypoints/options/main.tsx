import { render } from 'preact';
import '../../src/ui.css';
import '../../src/ui/writing-style.css';
import './options.css';
import { LocalSettings } from './local-settings';
import { ProviderSettings } from './provider-settings';

render(
  <main class="options">
    <div class="brand">
      <img src="/icon/128.png" alt="" />
      <h1>OpenQuill options</h1>
    </div>
    <LocalSettings model={<ProviderSettings />} />
    <section class="settings-panel" aria-labelledby="shortcut-heading">
      <div class="panel-heading">
        <h2 id="shortcut-heading">Review shortcut</h2>
        <p class="muted">
          {import.meta.env.FIREFOX
            ? 'To change it, open Add-ons and themes, then choose Manage Extension Shortcuts from the settings menu.'
            : 'Ctrl+Alt+Shift+G (Ctrl+Cmd+Shift+G on a Mac) opens the review panel while you are on a page. You can set a second shortcut in the browser.'}
        </p>
      </div>
      {!import.meta.env.FIREFOX && (
        <button
          class="link"
          onClick={() =>
            void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })
          }
        >
          Change shortcut
        </button>
      )}
    </section>
  </main>,
  document.getElementById('app')!,
);
