import { describe, expect, it } from 'bun:test';
import { createPanelRouting } from '../../src/panel/routing';
import {
  groupPanelItems,
  parsePanelRequest,
  type PanelItem,
} from '../../src/panel/messages';

describe('review routing', () => {
  it('releases only the current frame and keeps tab routes independent', () => {
    const routing = createPanelRouting<string>();
    routing.focus(1, 'top', true);
    routing.focus(2, 'other tab', true);
    routing.focus(1, 'child', true);
    routing.focus(1, 'top', false);
    expect(routing.owner(1)).toBe('child');
    routing.drop(1);
    expect(routing.owner(1)).toBeUndefined();
    expect(routing.owner(2)).toBe('other tab');
  });

  it('orders categories and positions, and limits batch requests to correctness', () => {
    const item = {
      original: '',
      replacement: 'a',
      reason: 'Reason',
      applicable: true,
    };
    const items: PanelItem[] = [
      { ...item, id: '1', start: 9, category: 'spelling' },
      { ...item, id: '2', start: 0, category: 'tone' },
      { ...item, id: '3', start: 2, category: 'spelling' },
    ];
    expect(
      groupPanelItems(items).map(({ items }) => items.map(({ id }) => id)),
    ).toEqual([['3', '1'], ['2']]);
    const request = (category: string, ids: string[]) =>
      parsePanelRequest({
        type: 'review-action',
        requestId: 1,
        action: {
          kind: 'accept-group',
          revision: 2,
          fieldId: 'field-1',
          category,
          ids,
        },
      });
    expect(request('spelling', ['1', '3'])?.action.kind).toBe('accept-group');
    expect(request('tone', ['2'])).toBeUndefined();
    expect(request('grammar', ['1', '1'])).toBeUndefined();
  });
});
