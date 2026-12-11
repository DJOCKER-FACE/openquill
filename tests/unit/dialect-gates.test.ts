import { Dialect, LocalLinter } from 'harper.js';
import { slimBinaryInlined } from 'harper.js/slimBinaryInlined';
import { expect, it } from 'bun:test';

it.each([
  {
    region: 'CA',
    dialect: Dialect.Canadian,
    accepts: 'The colour is brighter now.',
    flags: 'The color is brighter now.',
    word: 'color',
  },
  {
    region: 'AU',
    dialect: Dialect.Australian,
    accepts: 'We can finish this arvo.',
    flags: 'The color is brighter now.',
    word: 'color',
  },
  {
    region: 'IN',
    dialect: Dialect.Indian,
    accepts: 'Can we prepone the meeting?',
    flags: 'The color is brighter now.',
    word: 'color',
  },
])(
  'checks representative $region spelling pairs with the bundled Harper build',
  async ({ dialect, accepts, flags, word }) => {
    const linter = new LocalLinter({ binary: slimBinaryInlined, dialect });
    async function spelling(text: string) {
      const lints = await linter.lint(text, { language: 'plaintext' });
      try {
        return lints
          .filter((lint) => lint.lint_kind() === 'Spelling')
          .map((lint) => lint.get_problem_text());
      } finally {
        for (const lint of lints) lint.free();
      }
    }
    await expect(spelling(accepts)).resolves.toEqual([]);
    await expect(spelling(flags)).resolves.toEqual([word]);
  },
);
