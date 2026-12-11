import type { SuggestionCandidate } from '../suggestions/model';

const ttl = 5 * 60_000;
const capacity = 128;

function contentHash(content: string) {
  let hash = 2166136261;
  for (let index = 0; index < content.length; index++)
    hash = Math.imul(hash ^ content.charCodeAt(index), 16777619);
  return hash;
}

export function createContextCache(now = Date.now) {
  const entries = new Map<
    number,
    { content: string; expires: number; result: SuggestionCandidate[] }
  >();
  return {
    clear: () => entries.clear(),
    get(content: string) {
      const key = contentHash(content);
      const entry = entries.get(key);
      if (!entry || entry.content !== content) return;
      entries.delete(key);
      if (entry.expires <= now()) return;
      entries.set(key, entry);
      return entry.result;
    },
    set(content: string, result: SuggestionCandidate[]) {
      const key = contentHash(content);
      entries.delete(key);
      entries.set(key, { content, expires: now() + ttl, result });
      if (entries.size > capacity) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
    },
  };
}
