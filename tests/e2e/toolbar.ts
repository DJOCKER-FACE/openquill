import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';

/** Do what the user can do on Chrome's own extensions page. */
export async function manageExtension(
  context: BrowserContext,
  id: string,
  action: 'reload' | 'withhold-sites' | 'allow-sites',
) {
  const settings = await context.newPage();
  try {
    await settings.goto('chrome://extensions');
    await settings.evaluate(
      async ({ id, action }) => {
        const { developerPrivate } = chrome as typeof chrome & {
          developerPrivate: {
            reload(id: string): Promise<void>;
            updateProfileConfiguration(update: object): Promise<void>;
            updateExtensionConfiguration(update: object): Promise<void>;
          };
        };
        if (action === 'reload') {
          await developerPrivate.updateProfileConfiguration({
            inDeveloperMode: true,
          });
          await developerPrivate.reload(id);
        } else
          await developerPrivate.updateExtensionConfiguration({
            extensionId: id,
            hostAccess: action === 'allow-sites' ? 'ON_ALL_SITES' : 'ON_CLICK',
          });
      },
      { id, action },
    );
  } finally {
    await settings.close();
  }
}

/** The real action popup is a CDP target outside Playwright's tab list. */
export async function useToolbar(
  context: BrowserContext,
  page: Page,
  extensionId: string,
  action: (toolbar: {
    click(label: string): Promise<void>;
    status(): Promise<string>;
  }) => Promise<void>,
) {
  const browser = context.browser();
  if (!browser)
    throw new Error('Persistent Chromium did not expose a browser connection.');
  const cdp = await browser.newBrowserCDPSession();
  let popupId: string | undefined;
  async function closePopup() {
    if (popupId)
      await cdp
        .send('Target.closeTarget', { targetId: popupId })
        .catch(() => undefined);
    popupId = undefined;
  }

  async function attachPopup() {
    await page.bringToFront();
    await expect
      .poll(() => page.evaluate(() => document.hasFocus()))
      .toBe(true);
    const { targetInfos } = await cdp.send('Target.getTargets', {
      filter: [{ type: 'tab' }],
    });
    const tab = targetInfos.find(
      (target) => target.url === page.url() && target.embedderData?.tabActive,
    );
    if (!tab)
      throw new Error(
        'Could not find the active browser tab for toolbar activation.',
      );
    await cdp.send('Extensions.triggerAction', {
      id: extensionId,
      targetId: tab.targetId,
    });
    await expect
      .poll(async () => {
        const { targetInfos } = await cdp.send('Target.getTargets', {
          filter: [{ type: 'page' }],
        });
        popupId = targetInfos.find(
          (target) =>
            target.url === `chrome-extension://${extensionId}/popup.html`,
        )?.targetId;
        return popupId;
      })
      .toBeTruthy();
    if (!popupId) throw new Error('Could not find the toolbar popup target.');
    const { sessionId } = await cdp.send('Target.attachToTarget', {
      targetId: popupId,
    });
    return sessionId;
  }

  async function openPopup() {
    try {
      return await attachPopup();
    } catch (error) {
      // Chrome can close the popup between target discovery and attachment.
      if (
        !(error instanceof Error) ||
        !error.message.includes('No target with given id found')
      )
        throw error;
      await closePopup();
      return attachPopup();
    }
  }

  try {
    let session = await openPopup();
    let canReopen = true;
    let sequence = 0;
    async function evaluate<T>(
      expression: string,
      userGesture = false,
    ): Promise<T> {
      try {
        return await send<T>(session, expression, userGesture);
      } catch (error) {
        // A read can be repeated after Chrome closes its native popup.
        // Replay a click only if CDP rejected the command before delivery.
        if (
          !canReopen ||
          !(error instanceof Error) ||
          (!error.message.includes('No session with given id') &&
            (userGesture ||
              !error.message.startsWith('The toolbar popup closed')))
        )
          throw error;
        canReopen = false;
        await closePopup();
        session = await openPopup();
        return send<T>(session, expression, userGesture);
      }
    }

    function send<T>(
      sessionId: string,
      expression: string,
      userGesture: boolean,
    ): Promise<T> {
      const id = ++sequence;
      return new Promise<T>((resolve, reject) => {
        function cleanup() {
          clearTimeout(timeout);
          cdp.off('Target.receivedMessageFromTarget', onMessage);
          cdp.off('Target.detachedFromTarget', onDetached);
        }
        const timeout = setTimeout(() => {
          cleanup();
          void cdp.send('Target.getTargetInfo', { targetId: popupId }).then(
            () => reject(new Error('The toolbar evaluation timed out.')),
            () =>
              reject(new Error('The toolbar popup closed during evaluation.')),
          );
        }, 3000);
        function onDetached(event: { sessionId: string }) {
          if (event.sessionId !== sessionId) return;
          cleanup();
          reject(new Error('The toolbar popup closed during evaluation.'));
        }
        function onMessage(event: { sessionId: string; message: string }) {
          if (event.sessionId !== sessionId) return;
          const message = JSON.parse(event.message);
          if (message.id !== id) return;
          cleanup();
          if (message.error || message.result.exceptionDetails)
            reject(
              new Error(
                JSON.stringify(
                  message.error ?? message.result.exceptionDetails,
                ),
              ),
            );
          else resolve(message.result.result.value as T);
        }
        cdp.on('Target.receivedMessageFromTarget', onMessage);
        cdp.on('Target.detachedFromTarget', onDetached);
        void cdp
          .send('Target.sendMessageToTarget', {
            sessionId,
            message: JSON.stringify({
              id,
              method: 'Runtime.evaluate',
              params: { expression, userGesture, returnByValue: true },
            }),
          })
          .catch((error: unknown) => {
            cleanup();
            reject(error);
          });
      });
    }
    await action({
      async click(label) {
        const button = `[...document.querySelectorAll('button')].find(button => button.textContent.trim() === ${JSON.stringify(label)} && !button.disabled)`;
        await expect
          .poll(() => evaluate<boolean>(`Boolean(${button})`))
          .toBe(true);
        await evaluate(`(${button}).click()`, true);
      },
      status() {
        return evaluate(
          `(document.querySelector('[role="alert"]') ?? document.querySelector('[role="status"]'))?.textContent.trim() ?? ''`,
        );
      },
    });
  } finally {
    await closePopup();
    await cdp.detach();
  }
}
