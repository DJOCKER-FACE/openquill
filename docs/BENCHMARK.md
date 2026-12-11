# Benchmark

The versioned corpus has 160 synthetic US and UK English examples, split into 60 development items and 100 held-out items. It covers corrections, contextual alternatives, clean passages, and selected-text rewrites.

Exact scores match the annotated span and accepted replacement. Lenient scores also accept a single edit that produces the same text. F₀.₅ weights precision more than recall. The clean-item false-positive rate counts clean drafts that received at least one suggestion. Warm latencies exclude extension messaging, debounce, and rendering.

## Harper-only results

Harper 3.2.0 used the extension's default rules and an empty personal dictionary.

| Split   | Exact TP / FP / FN | Precision | Recall | Exact F₀.₅ | Lenient F₀.₅ | Clean items flagged | Warm p50 / p95 |
| ------- | -----------------: | --------: | -----: | ---------: | -----------: | ------------------: | -------------: |
| Dev     |         6 / 4 / 18 |     60.0% |  25.0% |      46.9% |        54.7% |       0 / 19 (0.0%) |      8 / 16 ms |
| Holdout |        15 / 8 / 25 |     65.2% |  37.5% |      56.8% |        64.4% |       3 / 31 (9.7%) |      5 / 14 ms |

These are headless baseline measurements. Model quality and latency depend on the endpoint and model you test.

## Run the benchmark

```sh
bun run eval --split dev --mode harper-only
bun run eval --split holdout --mode harper-only
```

To compare Harper-only, model-only, and hybrid runs, set the variables below and run `bun run eval --split dev --mode all`. Use `bun run eval --probe` to test the connection first.

| Variable                  | Value                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `OPENQUILL_EVAL_BASE_URL` | HTTPS API base URL or loopback HTTP API base URL                                    |
| `OPENQUILL_EVAL_FORMAT`   | `openai-compatible` or `anthropic`                                                  |
| `OPENQUILL_EVAL_MODEL`    | Model ID                                                                            |
| `OPENQUILL_EVAL_API_KEY`  | Optional key if the endpoint requires authentication                                |
| `OPENQUILL_EVAL_KEY_FILE` | Optional UTF-8 key file outside the repo, read in preference to the environment key |

Use dev to choose a configuration and holdout to measure the selected version. Reports go to `eval/results/`. The harness stores successful synthetic responses and human-review packets under `eval/.cache/`. Reports distinguish live requests from replays.
