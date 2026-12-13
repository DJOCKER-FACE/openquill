# Architecture

OpenQuill uses WXT, TypeScript, and Preact. The same Manifest V3 codebase builds for Chromium and Firefox.

- The popup turns checking off for one site or for all of them. Options configure local preferences and model profiles. The review view opens in the Chromium side panel or Firefox sidebar and also accepts pasted text.
- The background registers one content script for every website except those the user turned off, and adds it to open tabs when the extension is installed or reloaded. The script connects to the background only once an editable field has focus. Content scripts map editable text and selection ranges, display suggestions, and guard replacements against draft changes.
- Phrase rules for the chosen writing style and Harper run in the extension background. The rules are a plain table in `src/local/style-rules.ts`. Harper uses bundled WebAssembly.
- A GECToR sentence tagger (`src/grammar`) runs in a worker through ONNX Runtime Web. Chromium hosts the worker in an offscreen document and Firefox in the background page. The model proposes one edit per word, guards reject edits that could change the meaning, and results are cached per sentence, so typing rechecks only the sentence that changed. The worker stops after five idle minutes.
- Checks wait for a pause in typing (`src/local/review.ts`): 0.4 seconds for words and finished sentences, 1.2 seconds for the sentence at the caret. Both checkers work sentence by sentence and remember their results. The overlay redraws once typing pauses, unless an edit could move an underline.
- Sentences the tagger doubts but cannot fix are marked uncertain. With live checks on, only those go to the connected model unless the user chooses to send every paragraph. If the tagger cannot run, live checks fall back to paragraphs.
- `scripts/model.ts` downloads the model files at build time, checks their pinned SHA-256 hashes, and prepares them in `.model/`. The packaged extension downloads nothing.
- The provider broker validates extension messages, permissions, and live-check consent before sending text. It supports Chat Completions and Anthropic Messages, validates returned JSON, and grounds edits against the original text. It cancels eligible work when access or the document changes.
- Only trusted extension code can access saved keys. Chromium restricts extension storage access to trusted contexts. Firefox keeps remembered credentials in extension-origin IndexedDB and session credentials in session storage. Keys are bound to a saved preset, base URL, and API format.
- Live checks require consent for both the top-level site and the editable frame's origin. Explicit model actions use the configured endpoint when the user invokes them.

The evaluation runner uses the same local checker, model adapters, and edit validation as the extension. Its corpus contains synthetic drafts.
