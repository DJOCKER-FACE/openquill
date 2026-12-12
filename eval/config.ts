import { parseArgs } from 'node:util';
import { isApiFormat, parseDestination } from '../src/providers/profiles';
import {
  defaultWritingStyle,
  isWritingStyle,
  writingStyles,
} from '../src/settings/style';
import type { Split } from './corpus';

const standardModes = [
  'harper-only',
  'on-device',
  'model-only',
  'hybrid',
] as const;
const modes = [...standardModes, 'languagetool'] as const;
export type Mode = (typeof modes)[number];

export class ConfigError extends Error {}

export function options() {
  const { values } = parseArgs({
    options: {
      split: { type: 'string', default: 'dev' },
      mode: { type: 'string', default: 'harper-only' },
      style: { type: 'string', default: defaultWritingStyle },
      label: { type: 'string' },
      repeat: { type: 'string', default: '1' },
      probe: { type: 'boolean' },
      'skip-missing-key': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.split !== 'dev' && values.split !== 'holdout')
    throw new ConfigError('Choose --split dev or --split holdout.');
  if (values.mode !== 'all' && !modes.some((mode) => mode === values.mode))
    throw new ConfigError(
      'Choose --mode harper-only, on-device, model-only, hybrid, languagetool, or all.',
    );
  if (!isWritingStyle(values.style))
    throw new ConfigError(
      `Choose --style ${Object.keys(writingStyles).join(', ')}.`,
    );
  if (
    values.label !== undefined &&
    !/^[a-z0-9][a-z0-9-]{0,79}$/u.test(values.label)
  )
    throw new ConfigError(
      'Use a --label of up to 80 lowercase letters, digits, and hyphens.',
    );
  if (!/^[1-3]$/u.test(values.repeat))
    throw new ConfigError('Choose --repeat 1, 2, or 3.');
  const selectedModes: readonly Mode[] =
    values.mode === 'all' ? standardModes : [values.mode as Mode];
  return {
    split: values.split as Split,
    modes: selectedModes,
    style: values.style,
    label: values.label,
    repeats: Number(values.repeat),
    probe: values.probe,
    skipMissingKey: values['skip-missing-key'],
    help: values.help,
  };
}

export async function providerSettings(
  skipMissingKey: boolean,
  env: NodeJS.ProcessEnv = process.env,
) {
  const keyFile = env.OPENQUILL_EVAL_KEY_FILE;
  let key = env.OPENQUILL_EVAL_API_KEY?.trim();
  if (keyFile) {
    try {
      key = (await Bun.file(keyFile).text()).trim();
    } catch {
      throw new ConfigError('Cannot read OPENQUILL_EVAL_KEY_FILE.');
    }
    if (!key) throw new ConfigError('OPENQUILL_EVAL_KEY_FILE is empty.');
  }
  if (!key && skipMissingKey) return;
  if (key && !/^[\x21-\x7e]{1,2048}$/u.test(key))
    throw new ConfigError('The evaluation API key has an invalid format.');

  const destination = parseDestination(env.OPENQUILL_EVAL_BASE_URL ?? '');
  if (!destination)
    throw new ConfigError(
      'Set OPENQUILL_EVAL_BASE_URL to an HTTPS or loopback HTTP API base URL.',
    );
  const apiFormat = env.OPENQUILL_EVAL_FORMAT?.trim();
  if (!isApiFormat(apiFormat))
    throw new ConfigError(
      'Set OPENQUILL_EVAL_FORMAT to openai-compatible or anthropic.',
    );
  const model = env.OPENQUILL_EVAL_MODEL?.trim();
  if (!model || model.length > 200 || /\p{Cc}/u.test(model))
    throw new ConfigError('Set OPENQUILL_EVAL_MODEL to a valid model ID.');
  if (key && (model.includes(key) || destination.baseUrl.includes(key)))
    throw new ConfigError(
      'Remove credential material from model IDs and destination URLs.',
    );
  return {
    key,
    profile: { baseUrl: destination.baseUrl, apiFormat, model },
  };
}
