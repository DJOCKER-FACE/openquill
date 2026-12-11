import type { FieldSnapshot, FieldState } from '../../src/fields/adapter';
import { startMockProvider } from './mock-provider';
import { getSiteWorld } from './site-world';
import { expect, test } from './support';
import { consentToHost, useToolbar } from './toolbar';

test('reads focused native snapshots, suspends IME and checks a fixture candidate', async ({
  extension,
  site,
}) => {
  const { context, id } = extension;
  const page = await context.newPage();
  await page.goto(site.url);
  await consentToHost(context, id, 'http://127.0.0.1/*');
  await useToolbar(context, page, id, async (popup) => {
    await popup.click('Enable on this site');
    await expect(page.locator('[data-openquill-host]')).toHaveCount(1);
  });
  await page.bringToFront();
  const world = await getSiteWorld(page, id);
  const read = () =>
    world.evaluate<FieldState>('globalThis.openQuillSiteAgent.readField()');
  async function snapshot(): Promise<FieldSnapshot> {
    const state = await read();
    if (state.kind !== 'snapshot')
      throw new Error(`Expected a snapshot but received ${state.kind}.`);
    return state.snapshot;
  }

  try {
    const draft = page.locator('#draft');
    await draft.focus();
    await expect
      .poll(read)
      .toMatchObject({ kind: 'snapshot', snapshot: { text: 'A 🙂 draft' } });
    const initial = await snapshot();
    await draft.evaluate((element: HTMLTextAreaElement) =>
      element.setSelectionRange(2, 4, 'backward'),
    );
    await expect.poll(read).toMatchObject({
      kind: 'snapshot',
      snapshot: {
        revision: initial.revision,
        selection: { start: 2, end: 4, direction: 'backward' },
      },
    });
    const selected = await snapshot();
    expect(
      selected.text.slice(selected.selection?.start, selected.selection?.end),
    ).toBe('🙂');
    expect(selected.segments).toEqual([
      { kind: 'text', start: 0, end: selected.text.length },
    ]);
    expect(selected.protectedSpans).toEqual([]);

    await draft.dispatchEvent('compositionstart', { data: '' });
    await expect.poll(read).toEqual({ kind: 'suspended' });
    await page
      .getByRole('button', { name: 'Set draft value' })
      .evaluate((button: HTMLButtonElement) => button.click());
    await draft.evaluate((element: HTMLTextAreaElement) => {
      element.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          isComposing: true,
          data: '🙂',
        }),
      );
    });
    expect(await read()).toEqual({ kind: 'suspended' });
    await draft.dispatchEvent('compositionend', { data: '🙂' });
    await expect.poll(read).toMatchObject({
      kind: 'snapshot',
      snapshot: { text: 'Programmatically changed 🙂' },
    });
    expect((await snapshot()).revision).toBeGreaterThan(initial.revision);

    const subject = page.locator('#subject');
    await subject.focus();
    await expect.poll(read).toMatchObject({
      kind: 'snapshot',
      snapshot: { text: 'A short subject' },
    });
    const subjectBefore = await snapshot();
    expect(subjectBefore.fieldId).not.toBe(initial.fieldId);
    await subject.press('End');
    await subject.pressSequentially(' typed');
    await expect.poll(read).toMatchObject({
      kind: 'snapshot',
      snapshot: {
        fieldId: subjectBefore.fieldId,
        text: 'A short subject typed',
      },
    });
    expect((await snapshot()).revision).toBeGreaterThan(subjectBefore.revision);
    await page.getByRole('button', { name: 'Remount subject' }).click();
    await expect.poll(read).toMatchObject({
      kind: 'snapshot',
      snapshot: { text: 'Remounted subject' },
    });
    expect((await snapshot()).fieldId).not.toBe(subjectBefore.fieldId);

    for (const selector of [
      '#readonly',
      '#password',
      '#challenge',
      '#payment',
      '#destination',
      '#invisible',
    ]) {
      await page.locator(selector).focus();
      await expect.poll(read).toEqual({ kind: 'inactive' });
    }

    await draft.focus();
    await expect.poll(read).toMatchObject({
      kind: 'snapshot',
      snapshot: { text: 'Programmatically changed 🙂' },
    });
    const previous = await snapshot();
    await draft.evaluate((element: HTMLTextAreaElement) => {
      element.value = '🙂 teh draft';
    });
    await expect
      .poll(read)
      .toMatchObject({ kind: 'snapshot', snapshot: { text: '🙂 teh draft' } });
    const current = await snapshot();
    expect(current.fieldId).toBe(previous.fieldId);
    expect(current.revision).toBeGreaterThan(previous.revision);

    const mock = await startMockProvider();
    try {
      const input = {
        text: current.text,
        dialect: 'en-US',
        categories: ['spelling'],
      } as const;
      const result = mock.provider.check(input, AbortSignal.timeout(5000));
      await expect.poll(() => mock.requests).toEqual([input]);
      mock.release();
      expect(await result).toEqual({
        ok: true,
        value: {
          suggestions: [
            {
              start: 3,
              end: 6,
              original: 'teh',
              replacement: 'the',
              category: 'spelling',
              reason: 'Correct the transposed letters.',
              leftContext: '🙂 ',
              rightContext: ' draft',
            },
          ],
        },
      });
    } finally {
      await mock.close();
    }

    const [worker] = context.serviceWorkers();
    if (!worker) throw new Error('OpenQuill worker is unavailable.');
    await worker.evaluate(() =>
      chrome.permissions.remove({ origins: ['http://127.0.0.1/*'] }),
    );
    await expect.poll(read).toEqual({ kind: 'inactive' });
  } finally {
    await world.close();
  }
});
