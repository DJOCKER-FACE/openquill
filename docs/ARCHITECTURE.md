# Architecture

OpenQuill uses WXT, TypeScript, and Preact. The same Manifest V3 codebase builds for Chromium and Firefox.

- The popup controls per-site access. Options configure local preferences and model profiles. The review view opens in the Chromium side panel or Firefox sidebar and also accepts pasted text.
- The background grants and removes content-script registrations for permitted origins. Content scripts map editable text and selection ranges, display suggestions, and guard replacements against draft changes.
- Harper runs locally in the extension background using bundled WebAssembly. Its English checks and personal dictionary work offline.
- The provider broker validates extension messages, permissions, and live-check consent before sending text. It supports Chat Completions and Anthropic Messages, validates returned JSON, and grounds edits against the original text. It cancels eligible work when access or the document changes.
- Only trusted extension code can access saved keys. Chromium restricts extension storage access to trusted contexts. Firefox keeps remembered credentials in extension-origin IndexedDB and session credentials in session storage. Keys are bound to a saved preset, base URL, and API format.
- Live checks require consent for both the top-level site and the editable frame's origin. Explicit model actions use the configured endpoint when the user invokes them.

The evaluation runner uses the same local checker, model adapters, and edit validation as the extension. Its corpus contains synthetic drafts.
