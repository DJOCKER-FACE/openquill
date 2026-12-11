# OpenQuill

An open-source writing assistant for your browser. Check grammar offline and bring your own model for rewrites and contextual feedback.

- ✍️ Catch spelling, grammar, and punctuation issues as you type.
- Review suggestions inline or in the browser's review panel.
- Improve, shorten, expand, or change the tone of selected text with your own model.
- Enable OpenQuill site by site. Live model checks are opt-in for each site.

## Install (no store)

1. Download [openquill-chrome.zip](https://github.com/DJOCKER-FACE/openquill/releases/latest/download/openquill-chrome.zip) or [openquill-firefox.zip](https://github.com/DJOCKER-FACE/openquill/releases/latest/download/openquill-firefox.zip) from the latest GitHub release and extract it.
2. **Chrome, Edge, or Brave** — Open the browser's extensions page (`chrome://extensions`, `edge://extensions`, or `brave://extensions`). Turn on **Developer mode**, click **Load unpacked**, and choose the extracted folder containing `manifest.json`.
3. **Firefox** — Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose `manifest.json` in the extracted folder. Repeat this step after restarting Firefox.
4. Open the OpenQuill toolbar menu on a site and choose **Enable on this site** to start checking offline.

## Set up your model

1. Open **Options** from the OpenQuill toolbar menu and pick a provider preset.
2. Paste your API key and edit the base URL or model if needed. For **Custom**, choose the API format your endpoint supports.
3. Click **Test connection**, approve browser access if prompted, then **Save profile**.
4. On a site you want to check, select **Enable on this site**. Choose **Allow live checks** if you also want automatic model feedback while you write.

| Preset    | Base URL                         | Default model       |
| --------- | -------------------------------- | ------------------- |
| OpenAI    | `https://api.openai.com/v1`      | `gpt-5.4-mini`      |
| Anthropic | `https://api.anthropic.com`      | `claude-haiku-5-5`  |
| DeepSeek  | `https://api.deepseek.com`       | `deepseek-chat`     |
| Custom    | Enter your server's API base URL | Enter your model ID |

For a local server such as Ollama or LM Studio, choose **Custom → OpenAI-compatible** and enter the loopback API base URL, including `/v1` if required. Leave the API key blank when the server accepts unauthenticated requests.

## Privacy

Offline checks run on your device. OpenQuill sends draft text to your configured endpoint when you request a model action or enable live checks for the site. Connection tests send a sample sentence. The extension background handles network requests and saved API keys. Web pages cannot read the keys.

## Benchmark

<details>
<summary>Harper-only results and how to run your own model</summary>

| Split               | Precision | Recall | Exact F₀.₅ | Clean items flagged | Warm p50 / p95 |
| ------------------- | --------: | -----: | ---------: | ------------------: | -------------: |
| Dev (60 items)      |     60.0% |  25.0% |      46.9% |       0 / 19 (0.0%) |      8 / 16 ms |
| Holdout (100 items) |     65.2% |  37.5% |      56.8% |       3 / 31 (9.7%) |      5 / 14 ms |

The clean-item flag rate is the percentage of clean drafts that received an incorrect suggestion. Latencies are from headless Harper 3.2.0 runs.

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
