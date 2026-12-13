import type { BrowserContext } from '@playwright/test';
import { expect } from './support';

/** Chrome creates side panels as browser targets outside Playwright's tab list. */
export async function attachReviewView(context: BrowserContext, id: string) {
  const cdp = await context.browser()!.newBrowserCDPSession();
  const url = `chrome-extension://${id}/review.html`;
  const find = async () =>
    (await cdp.send('Target.getTargets')).targetInfos.find(
      (target) => target.url === url,
    );
  await expect.poll(async () => (await find())?.targetId).toBeTruthy();
  const targetId = (await find())!.targetId;
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId });
  let sequence = 0;

  function send<T>(method: string, params: object): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = setTimeout(() => {
        cdp.off('Target.receivedMessageFromTarget', onMessage);
        reject(new Error(`Review target timed out on ${method}`));
      }, 3000);
      function onMessage(event: { sessionId: string; message: string }) {
        if (event.sessionId !== sessionId) return;
        const message = JSON.parse(event.message);
        if (message.id !== id) return;
        clearTimeout(timeout);
        cdp.off('Target.receivedMessageFromTarget', onMessage);
        if (message.error || message.result.exceptionDetails)
          reject(
            new Error(
              JSON.stringify(message.error ?? message.result.exceptionDetails),
            ),
          );
        else resolve(message.result);
      }
      void cdp
        .send('Target.sendMessageToTarget', {
          sessionId,
          message: JSON.stringify({ id, method, params }),
        })
        .catch((error: unknown) => {
          clearTimeout(timeout);
          cdp.off('Target.receivedMessageFromTarget', onMessage);
          reject(error);
        });
      cdp.on('Target.receivedMessageFromTarget', onMessage);
    });
  }

  async function evaluate<T>(expression: string) {
    const { result } = await send<{ result: { value: T } }>(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      },
    );
    return result.value;
  }

  return {
    evaluate,
    async key(key: string, windowsVirtualKeyCode: number) {
      const text = key === 'Enter' ? '\r' : '';
      const params = {
        key,
        code: key,
        windowsVirtualKeyCode,
        nativeVirtualKeyCode: windowsVirtualKeyCode,
      };
      await send('Input.dispatchKeyEvent', {
        ...params,
        type: text ? 'keyDown' : 'rawKeyDown',
        text,
        unmodifiedText: text,
      });
      await send('Input.dispatchKeyEvent', { ...params, type: 'keyUp' });
    },
    async click(label: string) {
      const selector = `[...document.querySelectorAll('button')].find(button => button.getAttribute('aria-disabled') !== 'true' && (button.getAttribute('aria-label') ?? button.textContent.trim()) === ${JSON.stringify(label)})`;
      await expect
        .poll(() => evaluate<boolean>(`Boolean(${selector})`))
        .toBe(true);
      await evaluate(`(${selector}).click()`);
    },
    count: () =>
      evaluate<string>("document.querySelector('.count')?.textContent"),
    isOpen: async () => Boolean(await find()),
    close: () => cdp.send('Target.closeTarget', { targetId }),
    detach: () => cdp.detach(),
  };
}
