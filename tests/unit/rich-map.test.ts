import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { JSDOM } from 'jsdom';
import type { FieldSnapshot, TextRange } from '../../src/fields/adapter';
import { planFieldEdit } from '../../src/fields/field-edit';
import { mapRichText } from '../../src/fields/rich-map';
import { siteFieldRules } from '../../src/fields/site-field-rules';

const { window } = new JSDOM();
const { document } = window;
const domTypes = { Node: window.Node, Element: window.Element };
const previous = Object.fromEntries(
  Object.keys(domTypes).map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]),
);
beforeAll(() => {
  for (const [name, value] of Object.entries(domTypes))
    Object.defineProperty(globalThis, name, { configurable: true, value });
});
afterAll(() => {
  for (const [name, descriptor] of Object.entries(previous)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  window.close();
});

function fixture(html: string) {
  const root = document.createElement('div');
  root.contentEditable = 'true';
  root.innerHTML = html;
  document.body.replaceChildren(root);
  return root;
}

describe('rich text mapping', () => {
  it('maps inline nodes, block boundaries and explicit line breaks', () => {
    const root = fixture(
      '<div>A <b>bright</b> day</div><div>Second<br>Third</div>',
    );
    const map = mapRichText(root);
    expect(map.text).toBe('A bright day\nSecond\nThird');
    expect(
      map.segments
        .filter(({ kind }) => kind === 'separator')
        .map(({ before, after }) => [
          before.node.nodeName,
          before.offset,
          after.node.nodeName,
          after.offset,
        ]),
    ).toEqual([
      ['DIV', 1, 'DIV', 0],
      ['DIV', 1, 'DIV', 2],
    ]);
    expect(
      map.replacementRange({ start: 2, end: 8 })?.startContainer.parentElement
        ?.tagName,
    ).toBe('B');
    expect(map.replacementRange({ start: 0, end: 8 })).toBeUndefined();
    expect(map.replacementRange({ start: 9, end: 14 })).toBeUndefined();
  });

  it('exposes no protected chip or nested editor text and rejects crossing boundaries', () => {
    const map = mapRichText(
      fixture(
        'A<span contenteditable="false">chip</span>B<i data-mention>private name</i>C<span contenteditable="true">nested</span>D<span hidden>hidden</span>E',
      ),
    );
    expect(map.text).toBe('A\uFFFCB\uFFFCC\uFFFCD' + 'E');
    expect(map.protectedSpans).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 4 },
      { start: 5, end: 6 },
      { start: 7, end: 7 },
    ]);
    const snapshot: FieldSnapshot = {
      ...map,
      fieldId: 'rich',
      revision: 1,
      selection: null,
    };
    function plan({ start, end }: TextRange) {
      return planFieldEdit(snapshot, {
        start,
        end,
        fieldId: snapshot.fieldId,
        revision: snapshot.revision,
        original: snapshot.text.slice(start, end),
        replacement: 'X',
      });
    }
    expect(plan({ start: 0, end: 3 })).toBeUndefined();
    expect(plan({ start: 1, end: 1 })).toBeUndefined();
    expect(plan({ start: 6, end: 8 })).toBeUndefined();
    expect(plan({ start: 2, end: 3 })?.text).toBe(
      'A\uFFFCX\uFFFCC\uFFFCD' + 'E',
    );
  });

  it('maps a backward Unicode selection across adjacent compatible text nodes', () => {
    const root = fixture('<span>👩🏽‍💻</span>');
    const span = root.firstElementChild!;
    const original = span.firstChild!;
    const adjacent = document.createTextNode('e\u0301Z');
    span.append(adjacent);
    const map = mapRichText(root);
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(adjacent, 2, original, 0);
    expect(map.selection(selection)).toEqual({
      start: 0,
      end: 9,
      direction: 'backward',
    });
    expect(map.replacementRange({ start: 0, end: 9 })?.toString()).toBe(
      '👩🏽‍💻e\u0301',
    );
    expect(map.textPieces({ start: 7, end: 9 })).toEqual([
      { node: adjacent, start: 0, end: 2 },
    ]);
  });

  it('keeps a webmail draft text on both sides of an editable signature and quote', () => {
    const root = fixture(
      'Draft<span class="webmail_signature">Signature</span><span class="webmail_quote">Quote</span>Follow-up',
    );
    const map = mapRichText(root, siteFieldRules('mail.google.com'));
    expect(map.text).toBe('Draft\uFFFC\uFFFCFollow-up');
    expect(map.protectedSpans).toEqual([
      { start: 5, end: 6 },
      { start: 6, end: 7 },
    ]);
    expect(mapRichText(root, siteFieldRules('example.test')).text).toBe(
      'DraftSignatureQuoteFollow-up',
    );
  });

  it('protects the Outlook reply header, raw text and nested content after it', () => {
    const root = fixture(
      '<div>Draft</div><div id="x_x_Signature">Signature</div><div id="x_divRplyFwdMsg">From</div>Raw reply<div><b>Quoted text</b></div>',
    );
    const map = mapRichText(root, siteFieldRules('outlook.office.com'));
    expect(map.text).toBe('Draft\n\uFFFC\n\uFFFC');
    const cursor = document.getSelection()!;
    cursor.collapse(root.querySelector('b')!.firstChild, 2);
    expect(map.selection(cursor)).toBeNull();
  });

  it('maps Notion leaf text without traversing a nested leaf', () => {
    const root = fixture(
      'Outer<span data-content-editable-leaf="true">Nested</span>Tail',
    );
    const rules = siteFieldRules('www.notion.so');
    const map = mapRichText(root, rules);
    expect(map.text).toBe('Outer\uFFFCTail');
    const nested = root.querySelector('span')!;
    expect(mapRichText(nested, rules).text).toBe('Nested');
    const cursor = document.getSelection()!;
    cursor.collapse(nested.firstChild, 2);
    expect(map.selection(cursor)).toBeNull();
  });
});
