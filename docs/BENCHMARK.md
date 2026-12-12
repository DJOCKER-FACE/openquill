# Benchmark

The versioned corpus has 160 synthetic US and UK English examples, split into 60 development items and 100 held-out items. It covers corrections, contextual alternatives, clean passages, and selected-text rewrites.

Exact scores match the annotated span and accepted replacement. Lenient scores also accept a single edit that produces the same text. F₀.₅ weights precision more than recall. The clean-item false-positive rate counts clean drafts that received at least one suggestion. Warm latencies exclude extension messaging, debounce, and rendering.

## On-device results

`on-device` is what a new install runs: the phrase rules, Harper 3.2.0, and the bundled GECToR model, with the Natural style and an empty personal dictionary. `harper-only` is the OpenQuill 0.1.0 baseline.

| Split   | Mode        | Exact TP / FP / FN | Precision | Recall | Exact F₀.₅ | Lenient F₀.₅ | Clean items flagged | Warm p50 / p95 |
| ------- | ----------- | -----------------: | --------: | -----: | ---------: | -----------: | ------------------: | -------------: |
| Dev     | harper-only |         6 / 4 / 18 |     60.0% |  25.0% |      46.9% |        54.7% |       0 / 19 (0.0%) |      8 / 16 ms |
| Dev     | on-device   |         18 / 2 / 6 |     90.0% |  75.0% |      86.5% |        91.3% |       0 / 19 (0.0%) |    81 / 144 ms |
| Holdout | harper-only |        15 / 8 / 25 |     65.2% |  37.5% |      56.8% |        64.4% |       3 / 31 (9.7%) |      5 / 14 ms |
| Holdout | on-device   |        34 / 12 / 6 |     73.9% |  85.0% |      75.9% |        80.4% |       2 / 31 (6.5%) |    95 / 183 ms |

The rules were tuned on dev, so the holdout row is the fair one. Its 95% bootstrap interval for F₀.₅ is 62.8% to 87.6%. On holdout the bundled model was unsure about 14 of 84 drafts, which is what it would pass on to a connected model. It matched only 3 of 16 optional style edits. Broader rewording is still a job for a connected model.

These are headless measurements on one desktop CPU thread. Loading the model adds about 1.3 seconds to the first check.

## Processor time while writing

`bun run bench` types the same 180-word draft at a human pace into the built extension and reads the processor time of the browser's processes. The page figure is what remains after subtracting a session with the extension turned off for the site.

| Processor time           |  0.2.0 | Current | Change |
| ------------------------ | -----: | ------: | -----: |
| Word checks and messages |  5.6 s |   1.2 s |   −79% |
| Grammar model            |  1.9 s |   1.4 s |   −23% |
| Work in the page         |  2.9 s |   0.6 s |   −78% |
| Total                    | 10.3 s |   3.2 s |   −69% |

Each column is one run of about three minutes on a desktop with an AMD Ryzen 9 8945HS. Opening a long draft (1.3 s), loading the model (2.6 s) and memory (about 640 MB) did not change. An idle editor uses next to nothing.

Run `bun run build` first. `BENCH_EXTENSION` measures another unpacked build, `BENCH_LABEL` names the report, `BENCH_PARAGRAPHS=1` makes a shorter run, and `BENCH_REPEAT` averages several.

## Run the benchmark

```sh
bun run eval --split dev --mode harper-only
bun run eval --split holdout --mode harper-only
```

Use `--mode on-device` for the default checks, and `--style` to try another writing style. To compare every mode, including a connected model, set the variables below and run `bun run eval --split dev --mode all`. Use `bun run eval --probe` to test the connection first.

| Variable                  | Value                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `OPENQUILL_EVAL_BASE_URL` | HTTPS API base URL or loopback HTTP API base URL                                    |
| `OPENQUILL_EVAL_FORMAT`   | `openai-compatible` or `anthropic`                                                  |
| `OPENQUILL_EVAL_MODEL`    | Model ID                                                                            |
| `OPENQUILL_EVAL_API_KEY`  | Optional key if the endpoint requires authentication                                |
| `OPENQUILL_EVAL_KEY_FILE` | Optional UTF-8 key file outside the repo, read in preference to the environment key |

Use dev to choose a configuration and holdout to measure the selected version. Reports go to `eval/results/`. The harness stores successful synthetic responses and human-review packets under `eval/.cache/`. Reports distinguish live requests from replays.
