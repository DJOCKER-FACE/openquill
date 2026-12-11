export const suggestionCategories = [
  'spelling',
  'grammar',
  'punctuation',
  'clarity',
  'engagement',
  'delivery',
  'tone',
] as const;

export type SuggestionCategory = (typeof suggestionCategories)[number];

/** Canonical provider candidate. Offsets are relative to the request chunk. */
export type SuggestionCandidate = {
  start: number;
  end: number;
  original: string;
  replacement: string;
  category: SuggestionCategory;
  reason: string;
  leftContext: string;
  rightContext: string;
};

export type CheckResult = { suggestions: SuggestionCandidate[] };
export type RewriteResult = { replacement: string };
