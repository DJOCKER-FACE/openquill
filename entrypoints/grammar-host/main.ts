import { isRecord } from '../../src/messages';
import { grammarRunType } from '../../src/grammar/client';
import {
  createGrammarWorker,
  type GrammarInput,
} from '../../src/grammar/worker-client';

const run = createGrammarWorker(() => window.close());

chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  // Only the background may ask. It has already checked that the site is enabled.
  if (
    sender.id !== chrome.runtime.id ||
    sender.tab ||
    sender.url !== chrome.runtime.getURL('background.js') ||
    !isRecord(message) ||
    message.type !== grammarRunType
  )
    return;
  void run(message.payload as GrammarInput).then(respond);
  return true;
});
