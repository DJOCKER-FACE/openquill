# OpenQuill

An open-source writing assistant for your browser. It checks your writing on your own device for free, and you can connect your own model for rewrites and second opinions.

![An OpenQuill suggestion card correcting a sentence in a text editor](docs/images/review.png)

- ✍️ Catches spelling, grammar, punctuation, and wordy phrases as you type. No account, no tokens.
- Matches your writing style: Natural, Professional, Friendly, Concise, or Academic.
- Shows suggestions inline or in the browser's review panel.
- Improves, shortens, expands, or changes the tone of selected text with your own model.
- Runs only on the sites you turn on. Live model checks are a separate choice for each site.

## How checking works

1. **When you pause for a moment** — phrase rules for your writing style and the [Harper](https://github.com/Automattic/harper) checker read the sentences you changed.
2. **Right after that** — a grammar model bundled with the extension reads each finished sentence. The one you are still writing waits for a longer pause. It uses no network and no tokens. It is loaded when you start writing and unloaded after five quiet minutes.
3. **Only if you connect a model** — sentences the bundled model is unsure about go to your model, one at a time. You can switch this to every paragraph in the options.

The bundled model makes the download about 100 MB.

## Install (no store)

1. Download [openquill-chrome.zip](https://github.com/DJOCKER-FACE/openquill/releases/latest/download/openquill-chrome.zip) or [openquill-firefox.zip](https://github.com/DJOCKER-FACE/openquill/releases/latest/download/openquill-firefox.zip) from the latest GitHub release and extract it.
2. **Chrome, Edge, or Brave** — Open the browser's extensions page (`chrome://extensions`, `edge://extensions`, or `brave://extensions`). Turn on **Developer mode**, click **Load unpacked**, and choose the extracted folder containing `manifest.json`.
3. **Firefox** — Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose `manifest.json` in the extracted folder. Repeat this step after restarting Firefox.
4. Open the OpenQuill toolbar menu on a site, turn on the switch next to the site name, and pick a writing style.

## Set up your model (optional)

1. Open the options from the OpenQuill toolbar menu and pick a provider preset.
2. Paste your API key and edit the base URL or model if needed. For **Custom**, choose the API format your endpoint supports.
3. Click **Test connection**, approve browser access if prompted, then **Save profile**.
4. Select text on an enabled site to rewrite it. For automatic second opinions while you write, also turn on **Ask** _your model_ for that site in the toolbar menu.

| Preset    | Base URL                         | Default model       |
| --------- | -------------------------------- | ------------------- |
| OpenAI    | `https://api.openai.com/v1`      | `gpt-5.4-mini`      |
| Anthropic | `https://api.anthropic.com`      | `claude-haiku-5-5`  |
| DeepSeek  | `https://api.deepseek.com`       | `deepseek-flash`    |
| Custom    | Enter your server's API base URL | Enter your model ID |

For a local server such as Ollama or LM Studio, choose **Custom → OpenAI-compatible** and enter the loopback API base URL, including `/v1` if required. Leave the API key blank when the server accepts unauthenticated requests.

## Privacy

Spelling, grammar, and style checks run on your device. OpenQuill sends draft text to your configured endpoint when you request a model action or enable live checks for the site. Connection tests send a sample sentence. The extension background handles network requests and saved API keys. Web pages cannot read the keys.

## Benchmark

<details>
<summary>On-device results and how to run your own model</summary>

Results on 100 held-out examples that were not used for tuning:

| Checks                      | Precision | Recall | Exact F₀.₅ | Clean items flagged | Warm p50 / p95 |
| --------------------------- | --------: | -----: | ---------: | ------------------: | -------------: |
| Harper alone                |     65.2% |  37.5% |      56.8% |       3 / 31 (9.7%) |      5 / 14 ms |
| OpenQuill on-device default |     73.9% |  85.0% |      75.9% |       2 / 31 (6.5%) |    95 / 183 ms |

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
