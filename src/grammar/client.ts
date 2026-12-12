import type { GrammarResult } from './engine';
import { createGrammarWorker, type GrammarInput } from './worker-client';

export const grammarRunType = 'grammar-run';
const hostPage = 'grammar-host.html';

// Firefox background pages can own a worker. Chromium service workers need an offscreen page.
const direct = import.meta.env.FIREFOX ? createGrammarWorker() : undefined;
let opening: Promise<void> | undefined;

async function openHost() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (contexts.length) return;
  await chrome.offscreen.createDocument({
    url: hostPage,
    reasons: [chrome.offscreen.Reason.WORKERS],
    justification: 'Runs the on-device grammar model in a background worker.',
  });
}

/** Check text with the bundled model. Resolves to nothing when the model cannot run here. */
export async function checkGrammar(
  payload: GrammarInput,
): Promise<GrammarResult | undefined> {
  if (direct) return direct(payload);
  opening ??= openHost().finally(() => {
    opening = undefined;
  });
  await opening;
  return chrome.runtime.sendMessage({ type: grammarRunType, payload });
}
