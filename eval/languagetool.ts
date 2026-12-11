import { isGraphemeRange } from '../src/fields/field-edit';
import { localChunkLimit } from '../src/local/messages';
import { isRecord } from '../src/messages';
import { readBounded } from '../src/providers/http';
import { isLoopback, parseDestination } from '../src/providers/profiles';
import type {
  SuggestionCandidate,
  SuggestionCategory,
} from '../src/suggestions/model';
import { ConfigError } from './config';
import { latency } from './metrics';

export const languageToolVersion = '6.6';

export function languageToolServer(value: string) {
  const destination = parseDestination(value);
  if (
    !destination ||
    destination.baseUrl !== destination.origin ||
    !isLoopback(new URL(destination.origin).hostname)
  )
    throw new ConfigError(
      'LanguageTool requires an HTTP(S) loopback origin without a path.',
    );
  return destination.origin;
}

function category(issueType: unknown, categoryId: unknown): SuggestionCategory {
  if (issueType === 'misspelling' || categoryId === 'CASING') return 'spelling';
  if (categoryId === 'PUNCTUATION' || categoryId === 'TYPOGRAPHY')
    return 'punctuation';
  if (
    issueType === 'grammar' ||
    issueType === 'duplication' ||
    categoryId === 'GRAMMAR'
  )
    return 'grammar';
  if (issueType === 'register') return 'tone';
  return 'clarity';
}

export function createLanguageTool(value: string) {
  const origin = languageToolServer(value);
  async function getJson(path: 'check' | 'languages', body?: URLSearchParams) {
    let reply: Response;
    let raw: string | undefined;
    try {
      reply = await fetch(`${origin}/v2/${path}`, {
        method: body ? 'POST' : 'GET',
        body,
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });
      if (reply.ok) raw = await readBounded(reply);
      else await reply.body?.cancel();
    } catch {
      throw new ConfigError(
        `LanguageTool ${path} could not complete on loopback.`,
      );
    }
    if (!reply.ok)
      throw new ConfigError(
        `LanguageTool ${path} returned HTTP ${reply.status}.`,
      );
    try {
      return JSON.parse(raw ?? '') as unknown;
    } catch {
      throw new ConfigError(
        `LanguageTool ${path} returned invalid or oversized JSON.`,
      );
    }
  }

  return {
    async check(
      text: string,
      language: string,
    ): Promise<SuggestionCandidate[]> {
      if (text.length > localChunkLimit)
        throw new ConfigError(
          'LanguageTool received a chunk longer than the evaluation limit.',
        );
      const result = await getJson(
        'check',
        new URLSearchParams({ text, language }),
      );
      if (
        !isRecord(result) ||
        !isRecord(result.software) ||
        result.software.name !== 'LanguageTool' ||
        result.software.version !== languageToolVersion ||
        result.software.premium !== false
      )
        throw new ConfigError(
          `Use the open-source LanguageTool ${languageToolVersion} server.`,
        );
      if (
        !isRecord(result.language) ||
        result.language.code !== language ||
        !isRecord(result.warnings) ||
        result.warnings.incompleteResults !== false ||
        !Array.isArray(result.matches)
      )
        throw new ConfigError(
          'LanguageTool returned an incomplete or invalid check.',
        );

      const suggestions: SuggestionCandidate[] = [];
      for (const match of result.matches) {
        if (
          !isRecord(match) ||
          typeof match.offset !== 'number' ||
          typeof match.length !== 'number' ||
          match.length < 0 ||
          typeof match.message !== 'string' ||
          !isRecord(match.rule) ||
          !isRecord(match.context) ||
          typeof match.context.text !== 'string' ||
          typeof match.context.offset !== 'number' ||
          !Array.isArray(match.replacements)
        )
          throw new ConfigError('LanguageTool returned an invalid match.');
        const replacement = match.replacements[0];
        if (!isRecord(replacement) || typeof replacement.value !== 'string')
          continue;
        const start = match.offset;
        const end = start + match.length;
        if (!isGraphemeRange(text, { start, end })) continue;
        const original = text.slice(start, end);
        if (
          original === replacement.value ||
          original !==
            match.context.text.slice(
              match.context.offset,
              match.context.offset + match.length,
            )
        )
          continue;
        suggestions.push({
          start,
          end,
          original,
          replacement: replacement.value,
          reason: match.message,
          category: category(
            match.rule.issueType,
            isRecord(match.rule.category) ? match.rule.category.id : undefined,
          ),
          leftContext: text.slice(Math.max(0, start - 24), start),
          rightContext: text.slice(end, end + 24),
        });
        if (suggestions.length >= 12) break;
      }
      return suggestions;
    },
    async transportLatency() {
      const samples: number[] = [];
      for (let i = 0; i < 21; i++) {
        const start = performance.now();
        const result = await getJson('languages');
        if (!Array.isArray(result))
          throw new ConfigError(
            'LanguageTool returned an invalid language catalog.',
          );
        samples.push(performance.now() - start);
      }
      return latency(samples.slice(1));
    },
  };
}
