import { parseRequest, type Response } from '../src/messages';
import { checkGrammar } from '../src/grammar/client';
import { combineSuggestions } from '../src/local/combine';
import { checkLocally } from '../src/local/harper';
import { parseLocalRequest, type LocalResponse } from '../src/local/messages';
import {
  localPreferencesKey,
  pastedReviewKey,
  readLocalPreferences,
} from '../src/settings/local';
import { checkStyle } from '../src/local/style';
import type { LocalPreferences } from '../src/settings/local';
import { readSettings } from '../src/settings/storage';
import { createSiteLifecycle } from '../src/sites/lifecycle';
import { installProviderBroker } from '../src/providers/broker';
import { openReviewPanel } from '../src/panel/open';
import { installReviewPanel } from '../src/panel/background';

/** The instant checks: phrase rules for the chosen style, then the word checker. */
async function checkQuickly(text: string, preferences: LocalPreferences) {
  return combineSuggestions(
    checkStyle(text, preferences.style),
    await checkLocally(text, preferences),
  );
}

export default defineBackground(() => {
  const lifecycle = createSiteLifecycle();
  installProviderBroker(lifecycle);
  installReviewPanel(lifecycle);
  lifecycle.onMessage((message: unknown, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return;
    const local = parseLocalRequest(message);
    if (local) {
      const fromOptions =
        sender.url === chrome.runtime.getURL('options.html') ||
        sender.url === chrome.runtime.getURL('popup.html');
      void (async (): Promise<LocalResponse | undefined> => {
        if (local.type === 'local-check') {
          if (!(await lifecycle.isAuthorized(sender))) return;
          const preferences = await readLocalPreferences();
          const suggestions = await checkQuickly(
            local.payload.text,
            preferences,
          );
          if (await lifecycle.isAuthorized(sender))
            return { version: 1, type: 'local-result', payload: suggestions };
          return;
        }
        if (local.type === 'grammar-check') {
          if (!(await lifecycle.isAuthorized(sender))) return;
          const { style } = await readLocalPreferences();
          const result = await checkGrammar({
            text: local.payload.text,
            style,
          });
          if (result && (await lifecycle.isAuthorized(sender)))
            return { version: 1, type: 'grammar-result', payload: result };
          return;
        }
        if (local.type === 'pasted-check') {
          if (sender.url !== chrome.runtime.getURL('review.html')) return;
          const enabled = async () =>
            (await chrome.storage.local.get(pastedReviewKey))[
              pastedReviewKey
            ] === true && !(await readSettings()).paused;
          if (!(await enabled())) return;
          const preferences = await readLocalPreferences();
          const { text } = local.payload;
          const [quick, grammar] = await Promise.all([
            checkQuickly(text, preferences),
            checkGrammar({ text, style: preferences.style }).catch(
              () => undefined,
            ),
          ]);
          if (await enabled())
            return {
              version: 1,
              type: 'local-result',
              payload: combineSuggestions(grammar?.suggestions ?? [], quick),
            };
          return;
        }
        if (
          !fromOptions &&
          (local.type !== 'dictionary-word' ||
            !local.payload.add ||
            !(await lifecycle.isAuthorized(sender)))
        )
          return;
        return lifecycle.enqueue(async () => {
          const preferences = await readLocalPreferences();
          if (local.type === 'local-settings')
            Object.assign(preferences, local.payload);
          if (local.type === 'dictionary-word') {
            const { word, add } = local.payload;
            const words = new Set(preferences.dictionary);
            if (add && words.size >= 1000 && !words.has(word))
              throw new Error(
                'The personal dictionary already has 1,000 words.',
              );
            if (add) words.add(word);
            else words.delete(word);
            preferences.dictionary = [...words].sort();
          }
          if (local.type !== 'local-preferences')
            await chrome.storage.local.set({
              [localPreferencesKey]: preferences,
            });
          return {
            version: 1,
            type: 'local-preferences',
            payload: preferences,
          };
        });
      })().then(sendResponse, () => sendResponse(undefined));
      return true;
    }
    const request = parseRequest(message);
    if (!request) return;
    if (request.type === 'open-review') {
      // The key press only counts as a user gesture until this listener returns.
      const tabId = sender.tab?.id;
      if (tabId !== undefined) void openReviewPanel({ tabId }).catch(() => {});
      return;
    }
    const respond = (response: Response) => sendResponse(response);
    const fromUi = sender.url === chrome.runtime.getURL('popup.html');
    if (request.type === 'ping') {
      if (fromUi)
        respond({ version: 1, type: 'pong', payload: request.payload });
      return;
    }
    if (request.type === 'frame-status') {
      void lifecycle.isAuthorized(sender).then(
        (enabled) =>
          respond({ version: 1, type: 'frame-state', payload: { enabled } }),
        () =>
          respond({
            version: 1,
            type: 'frame-state',
            payload: { enabled: false },
          }),
      );
      return true;
    }
    if (!fromUi) return;
    void lifecycle.handleUi(request).then(
      (state) => respond({ version: 1, type: 'site-state', payload: state }),
      (error: unknown) =>
        respond({
          version: 1,
          type: 'error',
          payload: {
            message:
              error instanceof Error
                ? error.message
                : 'Could not change site access.',
          },
        }),
    );
    return true;
  });
});
