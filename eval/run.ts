import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
import { checkSchemaVersion } from '../src/providers/output';
import { checkPromptVersion } from '../src/providers/prompts/check';
import { rewritePromptVersion } from '../src/providers/prompts/rewrite';
import { createProvider } from '../src/providers/transport';
import { ConfigError, options, providerSettings, type Mode } from './config';
import { corpusVersion, loadCorpus } from './corpus';
import {
  runHarper,
  runOnDevice,
  runLanguageTool,
  runModel,
  scoreInline,
  type Target,
} from './engine';
import {
  createLanguageTool,
  languageToolServer,
  languageToolVersion,
} from './languagetool';
import { loadGrammarEngine } from './grammar';
import { defaultWritingStyle } from '../src/settings/style';
import { markdown, summarize, type Result, type Summary } from './report';

const root = new URL('../', import.meta.url);
const results = new URL('./results/', import.meta.url);
const git = (...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'safe.directory=' +
        fileURLToPath(root).replaceAll('\\', '/').replace(/\/$/u, ''),
      ...args,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  ).trim();

function revision() {
  try {
    return {
      commit: git('rev-parse', 'HEAD'),
      dirty: Boolean(
        git(
          'status',
          '--porcelain',
          '--',
          'src',
          'eval',
          'package.json',
          'bun.lock',
          ':(exclude)eval/results',
        ),
      ),
    };
  } catch {
    return { commit: 'unavailable', dirty: null };
  }
}

async function connect(
  settings: NonNullable<Awaited<ReturnType<typeof providerSettings>>>,
) {
  const { profile, key } = settings;
  const result = await createProvider(profile, key).probe(
    new AbortController().signal,
  );
  if (!result.ok)
    throw new ConfigError(`Connection test failed (${result.error}).`);
  return {
    profile: { ...profile, format: result.value.format },
    key,
  } satisfies Target;
}

async function main() {
  const config = options();
  if (config.help) {
    console.log(
      'bun run eval [--split dev|holdout] [--mode harper-only|on-device|model-only|hybrid|languagetool|all] [--style natural|professional|friendly|concise|academic] [--label NAME] [--repeat 1-3] [--probe] [--skip-missing-key]',
    );
    return;
  }
  let target: Target | undefined;
  const languageToolOrigin = config.modes.includes('languagetool')
    ? languageToolServer(
        process.env.OPENQUILL_EVAL_LT_URL ?? 'http://127.0.0.1:18081',
      )
    : undefined;
  if (languageToolOrigin && (config.probe || config.skipMissingKey))
    throw new ConfigError(
      'LanguageTool mode takes no provider probe or credential options.',
    );
  const languageTool = languageToolOrigin
    ? createLanguageTool(languageToolOrigin)
    : undefined;
  if (
    config.probe ||
    config.modes.some((mode) => mode === 'model-only' || mode === 'hybrid')
  ) {
    const settings = await providerSettings(config.skipMissingKey ?? false);
    if (!settings) {
      console.log('Hosted evaluation skipped because the API key is unset.');
      return;
    }
    target = await connect(settings);
    if (config.probe) {
      if (target)
        console.log(
          `${target.profile.model} accepted at ${target.profile.baseUrl} (${target.profile.format}).`,
        );
      return;
    }
  }
  const grammar = config.modes.some(
    (mode) => mode === 'on-device' || mode === 'hybrid',
  )
    ? await loadGrammarEngine()
    : undefined;
  const { items, sha256 } = await loadCorpus(config.split);
  const label =
    config.label ??
    [
      config.split,
      languageTool
        ? `languagetool-${languageToolVersion.replaceAll('.', '-')}`
        : (target?.profile.apiFormat ?? (grammar ? 'on-device' : 'harper')),
      config.style === defaultWritingStyle ? undefined : config.style,
      target?.profile.model.toLowerCase().replace(/[^a-z\d-]+/gu, '-'),
      `p${checkPromptVersion}`,
    ]
      .filter(Boolean)
      .join('-');
  if (target?.key && label.includes(target.key))
    throw new ConfigError(
      'The run label contains protected credential material.',
    );
  const { version: harper } = await Bun.file(
    new URL('node_modules/harper.js/package.json', root),
  ).json();
  const report = {
    configuration: {
      split: config.split,
      dataset: corpusVersion,
      sha256,
      ...revision(),
      runtime: `Bun ${Bun.version}`,
      harper,
      languageTool: languageTool ? languageToolVersion : undefined,
      apiFormat: target?.profile.apiFormat,
      model: target?.profile.model,
      destination: languageToolOrigin ?? target?.profile.baseUrl,
      format: target?.profile.format,
      checkPrompt: checkPromptVersion,
      checkSchema: checkSchemaVersion,
      rewritePrompt: rewritePromptVersion,
      localDictionarySize: 0,
      requestConcurrency: 1,
      categories: 'all',
      style: config.style,
    },
    runs: [] as {
      round: number;
      summaries: Summary[];
      transport?: Awaited<
        ReturnType<ReturnType<typeof createLanguageTool>['transportLatency']>
      >;
      multilingual?: { language: string; matched: boolean }[];
    }[],
  };
  for (let round = 1; round <= config.repeats; round++) {
    const rows = new Map<Mode, Result[]>(
      config.modes.map((mode) => [mode, []]),
    );
    const draftResults = [];
    for (const item of items) {
      const harper =
        !item.rewrite && rows.has('harper-only')
          ? await runHarper(item)
          : undefined;
      const onDevice =
        !item.rewrite && grammar
          ? await runOnDevice(item, grammar, config.style)
          : undefined;
      const rules =
        !item.rewrite && languageTool
          ? await runLanguageTool(item, languageTool)
          : undefined;
      const model = target
        ? await runModel(item, target, round, config.style)
        : undefined;
      if (model?.error === 'auth' || model?.error === 'model-unavailable')
        throw new ConfigError(
          `Provider rejected the evaluation request (${model.error}).`,
        );
      for (const [mode, results] of rows) {
        const local =
          mode === 'harper-only'
            ? harper
            : mode === 'model-only'
              ? undefined
              : onDevice;
        const includedModel =
          mode === 'model-only' || mode === 'hybrid' ? model : undefined;
        const inline = item.rewrite
          ? undefined
          : scoreInline(
              item,
              rules?.candidates ?? local?.candidates ?? [],
              includedModel?.candidates ?? [],
            );
        results.push({
          item,
          localMs: local?.ms,
          uncertain: onDevice?.uncertain.length,
          languageToolMs: rules?.ms,
          model: includedModel,
          inline,
        });
      }
      if (target && item.rewrite) {
        draftResults.push({
          id: item.id,
          original: item.text.slice(
            item.rewrite.selection.start,
            item.rewrite.selection.end,
          ),
          operation: item.rewrite.operation,
          tone: item.rewrite.tone,
          invariants: item.rewrite.invariants,
          criterion: item.rewrite.criterion,
          replacement: model?.rewrite?.usable
            ? model.rewrite.replacement
            : undefined,
        });
      } else if (target && config.split === 'dev' && model) {
        draftResults.push({
          id: item.id,
          predictions: model.candidates.map(
            ({ start, end, replacement, category }) => ({
              start,
              end,
              replacement,
              category,
            }),
          ),
        });
      }
    }
    report.runs.push({
      round,
      transport: await languageTool?.transportLatency(),
      multilingual:
        languageTool && config.split === 'dev'
          ? await Promise.all(
              [
                {
                  language: 'de-DE',
                  text: 'Das ist ein Beispil.',
                  original: 'Beispil',
                  replacement: 'Beispiel',
                },
                {
                  language: 'fr',
                  text: 'Nous avon terminé.',
                  original: 'avon',
                  replacement: 'avons',
                },
                {
                  language: 'es',
                  text: 'El arbol es alto.',
                  original: 'arbol',
                  replacement: 'árbol',
                },
              ].map(async ({ language, text, original, replacement }) => ({
                language,
                matched: (await languageTool.check(text, language)).some(
                  (edit) =>
                    edit.original === original &&
                    edit.replacement === replacement,
                ),
              })),
            )
          : undefined,
      summaries: [...rows].map(([mode, cases]) =>
        summarize(
          mode,
          cases,
          mode === 'harper-only' ? undefined : rows.get('harper-only'),
        ),
      ),
    });
    if (target) {
      const packet = JSON.stringify(draftResults, null, 2);
      if (!target.key || !packet.includes(target.key)) {
        const cache = new URL('./.cache/', import.meta.url);
        await mkdir(cache, { recursive: true });
        await Bun.write(
          new URL(`review-${label}-${round}.json`, cache),
          packet + '\n',
        );
      }
    }
    console.log(
      `Scored ${items.length} ${config.split} items (round ${round}).`,
    );
  }
  const json = JSON.stringify(report, null, 2);
  if (target?.key && json.includes(target.key))
    throw new ConfigError('The report contains protected credential material.');
  await mkdir(results, { recursive: true });
  await Bun.write(new URL(label + '.json', results), json + '\n');
  await Bun.write(
    new URL(label + '.md', results),
    await format(markdown(report), { parser: 'markdown' }),
  );
  console.log(`Reports written to eval/results/${label}.json and .md.`);
}

try {
  await main();
} catch (error) {
  const message =
    error instanceof ConfigError
      ? error.message
      : 'Evaluation failed. Check the CLI arguments, corpus and local dependencies.';
  const key = process.env.OPENQUILL_EVAL_API_KEY?.trim();
  console.error(key ? message.replaceAll(key, '[redacted]') : message);
  process.exitCode = 1;
}
