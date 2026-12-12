export const writingStyles = {
  natural: {
    label: 'Natural',
    description: 'Fix mistakes and trim obvious wordiness.',
    guidance: 'Keep the writer’s natural voice. Trim obvious wordiness.',
  },
  professional: {
    label: 'Professional',
    description: 'Polished and direct. Replaces slang and filler.',
    guidance:
      'Aim for polished, direct business writing. Replace slang, filler, and vague intensifiers.',
  },
  friendly: {
    label: 'Friendly',
    description: 'Relaxed and warm. Ignores informal punctuation.',
    guidance:
      'Aim for warm, conversational writing. Accept informal punctuation, fragments, and contractions. Replace stiff wording.',
  },
  concise: {
    label: 'Concise',
    description: 'Says it in fewer words.',
    guidance:
      'Prefer the shortest wording that keeps the full meaning. Cut filler and redundancy.',
  },
  academic: {
    label: 'Academic',
    description: 'Formal and precise. Expands contractions.',
    guidance:
      'Aim for formal, precise writing. Avoid contractions, slang, and vague intensifiers.',
  },
} as const;

export type WritingStyle = keyof typeof writingStyles;
export const defaultWritingStyle: WritingStyle = 'natural';

export function isWritingStyle(value: unknown): value is WritingStyle {
  return typeof value === 'string' && Object.hasOwn(writingStyles, value);
}
