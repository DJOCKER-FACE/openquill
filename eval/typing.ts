/** A fixed, human-paced writing session, so every run asks the extension to do the same work. */
export const draft = `Hi Marta, thanks for sending the notes from last week. I went through them this morning and they covers most of what we need. The venue is booked for the 14th, and the caterer has confirmed the menu. We still need to find someone who can run the sound desk, because Jonas is away that weekend.

I spoke to the printer yesterday and he says the posters will be ready by friday. They are a little more expensive then we planned, but the quality is much better. Can you let me know if the budget still allow for a second batch? If not, we could ask the sponsors to cover it.

One more thing. The sign-up form didnt work on my phone when I tested it last night. It loads fine on a laptop, so I think the problem is with the new menu. Could you ask Priya to take a look before we share the link? I would rather fix it now than apologise later.

Let me know what you think, and we can talk about it on Thursday.`;

export type Keystroke = { key: string; pause: number };

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/**
 * Around 60 words a minute while the hands are moving, with a short stop at some word breaks,
 * a longer one between sentences, and the odd slip that is deleted and typed again.
 */
export function keystrokes(text = draft, seed = 7): Keystroke[] {
  const next = random(seed);
  const between = (low: number, high: number) => low + next() * (high - low);
  const keys: Keystroke[] = [];
  const press = (key: string, pause: number) => keys.push({ key, pause });
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    const previous = text[index - 1] ?? '';
    let pause = between(70, 190);
    if (previous === ' ' && /[.?!]/u.test(text[index - 2] ?? ''))
      pause = between(700, 2200);
    else if (previous === '\n') pause = between(1200, 3000);
    else if (previous === ' ' && next() < 0.14) pause = between(500, 1900);
    if (/[a-z]/u.test(character) && next() < 0.015) {
      press('x', pause);
      press('Backspace', between(200, 400));
      pause = between(120, 250);
    }
    press(character === '\n' ? 'Enter' : character, pause);
  }
  return keys;
}
