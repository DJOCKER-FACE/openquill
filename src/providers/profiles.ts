import { isRecord } from '../messages';

export const presets = {
  openai: {
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    apiFormat: 'openai-compatible',
    model: 'gpt-5.4-mini',
    keyRequired: true,
  },
  anthropic: {
    name: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiFormat: 'anthropic',
    model: 'claude-haiku-5-5',
    keyRequired: true,
  },
  deepseek: {
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    apiFormat: 'openai-compatible',
    model: 'deepseek-flash',
    keyRequired: true,
  },
  custom: {
    name: 'Custom',
    baseUrl: '',
    apiFormat: 'openai-compatible',
    model: '',
    keyRequired: false,
  },
} as const;

export type Preset = keyof typeof presets;
export const apiFormats = {
  'openai-compatible': 'OpenAI-compatible',
  anthropic: 'Anthropic',
} as const;
export type ApiFormat = keyof typeof apiFormats;
export type OutputFormat = 'schema' | 'json' | 'plain';
export type Profile = {
  id: string;
  name: string;
  preset: Preset;
  apiFormat: ApiFormat;
  baseUrl: string;
  model: string;
  rememberKey: boolean;
  format?: OutputFormat;
};
export type ProfileDraft = Omit<Profile, 'id' | 'format'> & {
  id?: string;
  apiKey?: string;
};
export type ProfileView = Profile & { hasKey: boolean };
export type ProfileState = { activeId?: string; profiles: ProfileView[] };

export function isApiFormat(value: unknown): value is ApiFormat {
  return typeof value === 'string' && Object.hasOwn(apiFormats, value);
}

function isPreset(value: unknown): value is Preset {
  return typeof value === 'string' && Object.hasOwn(presets, value);
}

export function storedPreset(preset: string): Preset {
  return isPreset(preset) ? preset : 'custom';
}

export function isLoopback(hostname: string) {
  return (
    hostname === 'localhost' ||
    hostname === '[::1]' ||
    /^127\.(?:\d+\.){2}\d+$/.test(hostname)
  );
}

export function parseDestination(value: string) {
  const input = value.trim();
  if (!/^https?:\/\//i.test(input) || /[?#\\\s\p{Cc}]/u.test(input)) return;
  try {
    const url = new URL(input);
    if (
      url.username ||
      url.password ||
      (url.protocol !== 'https:' && !isLoopback(url.hostname))
    )
      return;
    return {
      baseUrl: url.origin + url.pathname.replace(/\/+$/, ''),
      origin: url.origin,
      pattern: `${url.protocol}//${url.hostname}/*`,
    };
  } catch {
    return undefined;
  }
}

export function isProfileId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
  );
}

export function parseProfileDraft(input: unknown): ProfileDraft | undefined {
  if (!isRecord(input)) return;
  const { id, name, preset, apiFormat, baseUrl, model, rememberKey, apiKey } =
    input;
  if (
    (id !== undefined && !isProfileId(id)) ||
    !isPreset(preset) ||
    !isApiFormat(apiFormat) ||
    (preset !== 'custom' && apiFormat !== presets[preset].apiFormat) ||
    typeof name !== 'string' ||
    name.length > 80 ||
    typeof baseUrl !== 'string' ||
    baseUrl.length > 2048 ||
    typeof model !== 'string' ||
    model.length > 200 ||
    /\p{Cc}/u.test(model) ||
    typeof rememberKey !== 'boolean' ||
    (apiKey !== undefined &&
      (typeof apiKey !== 'string' ||
        apiKey.length > 2048 ||
        !/^[ -~]*$/.test(apiKey)))
  )
    return;
  const destination = parseDestination(baseUrl);
  if (!destination) return;
  return {
    id,
    name: name.trim(),
    preset,
    apiFormat,
    baseUrl: destination.baseUrl,
    model: model.trim(),
    rememberKey,
    apiKey: apiKey?.trim(),
  };
}

export function sameDestination(
  a: Pick<Profile, 'preset' | 'apiFormat' | 'baseUrl'>,
  b: Pick<Profile, 'preset' | 'apiFormat' | 'baseUrl'>,
) {
  return (
    a.preset === b.preset &&
    a.apiFormat === b.apiFormat &&
    a.baseUrl === b.baseUrl
  );
}
