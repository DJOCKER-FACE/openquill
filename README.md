# OpenQuill

An open-source writing assistant for your browser. It checks your writing on your own device for free, and you can connect your own model for rewrites and second opinions.

![An OpenQuill suggestion card correcting a sentence in a text editor](docs/images/review.png)

- ✍️ Catches spelling, grammar, punctuation, and wordy phrases as you type. No account, no tokens.
- Switches between English and French automatically, including within the same draft.
- Matches your writing style: Natural, Professional, Friendly, Concise, or Academic.
- Shows suggestions inline or in the browser's review panel.
- Polishes several wordy phrases in a selection using on-device rules.
- Improves, shortens, expands, or changes the tone of selected text with your own model.
- Works on every website. Turn it off for one site, or everywhere, from the toolbar menu. Live model checks are a separate choice for each site.

## How checking works

1. **When you pause for a moment** — OpenQuill detects the language of each sentence. English goes through the [Harper](https://github.com/Automattic/harper) checker and writing-style rules. French uses a bundled dictionary and rules for spelling, accents, conjugation, agreement, and punctuation. Short fragments can borrow the language of nearby sentences.
2. **Right after that** — the bundled English grammar model checks each finished English sentence. The one you are still writing waits for a longer pause. The model runs on your device and unloads after five quiet minutes.
3. **If you enable live checks with your own model** — it can review English text the bundled model is unsure about. You can expand this to English paragraphs in the options. The automatic check skips detected French text.

The bundled model makes the download about 100 MB. English dialect and writing-style settings apply to the English checker. **Add to dictionary** works in both languages and saves the word on your device.

## Install (no store)

1. Download [openquill-chrome.zip](https://github.com/DJOCKER-FACE/openquill/releases/latest/download/openquill-chrome.zip) or [openquill-firefox.zip](https://github.com/DJOCKER-FACE/openquill/releases/latest/download/openquill-firefox.zip) from the latest GitHub release and extract it.
2. **Chrome, Edge, or Brave** — Open the browser's extensions page (`chrome://extensions`, `edge://extensions`, or `brave://extensions`). Turn on **Developer mode**, click **Load unpacked**, and choose the extracted folder containing `manifest.json`.
3. **Firefox** — Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose `manifest.json` in the extracted folder. Repeat this step after restarting Firefox.
4. Start writing on any website. Open the OpenQuill toolbar menu to pick a writing style or turn off checking for a site.

To update, replace the files in the same folder and click the reload icon on the extensions page.

## Keyboard shortcuts

Point at underlined text, then click the proposed wording to apply it. If you open a suggestion card with the keyboard, press Enter again to apply the fix.

Select a sentence or paragraph and choose **Polish on device** when OpenQuill finds wording it can simplify. Click the proposed rewrite to apply it in one edit. With your own model connected, you can also ask for a broader rewrite, a shorter or longer version, or a change in tone.

| Action                               | Windows and Linux | Mac              |
| ------------------------------------ | ----------------- | ---------------- |
| Open the review panel                | Ctrl+Alt+Shift+G  | Ctrl+Cmd+Shift+G |
| Close the panel or a suggestion      | Esc               | Esc              |
| Next or previous button              | Tab or Shift+Tab  | Tab or Shift+Tab |
| Use the selected button              | Enter or Space    | Enter or Space   |
| Go to the suggestions for this field | Alt+↓, then Enter | Option+↓, Enter  |
| Go to the selected-text tools        | Alt+↑             | Option+↑         |

Alt+Shift+O also opens the review panel. Firefox only supports that one.

## Set up your model (optional)

1. Open the options from the OpenQuill toolbar menu and pick a provider preset.
2. Paste your API key and edit the base URL or model if needed. For **Custom**, choose the API format your endpoint supports.
3. Click **Test connection**, approve browser access if prompted, then **Save profile**.
4. Select text in any editor to rewrite it. For automatic second opinions while you write, also turn on **Ask** _your model_ for that site in the toolbar menu.

| Preset    | Base URL                         | Default model       |
| --------- | -------------------------------- | ------------------- |
| OpenAI    | `https://api.openai.com/v1`      | `gpt-5.4-mini`      |
| Anthropic | `https://api.anthropic.com`      | `claude-haiku-5-5`  |
| DeepSeek  | `https://api.deepseek.com`       | `deepseek-flash`    |
| Custom    | Enter your server's API base URL | Enter your model ID |

For a local server such as Ollama or LM Studio, choose **Custom → OpenAI-compatible** and enter the loopback API base URL, including `/v1` if required. Leave the API key blank when the server accepts unauthenticated requests.

## Privacy

OpenQuill asks for access to all websites so it can check whatever you write. Spelling, grammar, and style checks run on your device. OpenQuill sends draft text to your configured endpoint when you request a model action or enable live checks for the site. Connection tests send a sample sentence. The extension background handles network requests and saved API keys. Web pages cannot read the keys.

## Benchmark

<details>
<summary>On-device results and how to run your own model</summary>

Results on 100 held-out examples that were not used for tuning:

| Checks                      | Precision | Recall | Exact F₀.₅ | Clean items flagged | Warm p50 / p95 |
| --------------------------- | --------: | -----: | ---------: | ------------------: | -------------: |
| Harper alone                |     65.2% |  37.5% |      56.8% |       3 / 31 (9.7%) |      5 / 14 ms |
| OpenQuill on-device default |     73.9% |  85.0% |      75.9% |       2 / 31 (6.5%) |   103 / 244 ms |

Recall is the share of mistakes found with the expected fix. The clean-item flag rate is the share of correct drafts that received a suggestion. The corpus is small and synthetic, so treat the numbers as a guide.

Set `OPENQUILL_EVAL_BASE_URL`, `OPENQUILL_EVAL_FORMAT` (`openai-compatible` or `anthropic`), `OPENQUILL_EVAL_MODEL`, and `OPENQUILL_EVAL_API_KEY` or `OPENQUILL_EVAL_KEY_FILE` if required. Then run:

```sh
bun run eval --split dev --mode all
```

[Benchmark method and commands](docs/BENCHMARK.md)

</details>

## Build from source

Install Bun 1.3.6 and Node.js 22.13 or later for the extension tooling.

```sh
bun install
bun run build
bun run build:firefox
```

Load `.output/chrome-mv3` in Chromium or select `.output/firefox-mv3/manifest.json` in Firefox. Use `bun run dev` for Chromium development and `bun run zip` or `bun run zip:firefox` to create archives.

## Contributing

Run the checks before opening a pull request.

```sh
bun run typecheck
bun run lint
bun run test
bun run build
bun run playwright install chromium
bun run test:e2e
```

See the [architecture](docs/ARCHITECTURE.md) and [site compatibility checklist](docs/COMPATIBILITY.md).

## License

[MIT](LICENSE). Bundled dependency notices are in [public/licenses](public/licenses).
