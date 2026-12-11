import type { FieldSegment, SelectionBookmark, TextRange } from './adapter';
import type { SiteFieldRules } from './site-field-rules';

type Point = { node: Node; offset: number };
type Segment = FieldSegment & { before: Point; after: Point };

const protectedContent = [
  '[contenteditable]',
  '[aria-readonly="true"]',
  '[aria-disabled="true"]',
  '[data-mention]',
  '[data-signature]',
  '[data-quoted-content]',
  'blockquote[type="cite"]',
  '[inert]',
  'input',
  'textarea',
  'select',
  'button',
  'img',
  'svg',
  'iframe',
].join(',');

const blockDisplay = /^(?:block|flow-root|flex|grid|list-item|table)(?:\s|$)/;

export function mapRichText(root: HTMLElement, rules: SiteFieldRules = {}) {
  const protectedSelector = [
    protectedContent,
    rules.protectedContent,
    rules.blockEditor?.leaf,
  ]
    .filter(Boolean)
    .join(',');
  const segments: Segment[] = [];
  const protectedSpans: TextRange[] = [];
  const parts: string[] = [];
  let length = 0;
  let pendingBreak: Point | undefined;

  function append(
    kind: FieldSegment['kind'],
    text: string,
    before: Point,
    after: Point,
  ) {
    const end = length + text.length;
    segments.push({ kind, start: length, end, before, after });
    if (kind === 'protected') protectedSpans.push({ start: length, end });
    length = end;
    parts.push(text);
  }

  function flushBreak(before: Point) {
    if (pendingBreak && length && !parts.at(-1)?.endsWith('\n'))
      append('separator', '\n', pendingBreak, before);
    pendingBreak = undefined;
  }

  function walk(container: Element) {
    const children = Array.from(container.childNodes);
    for (const [offset, node] of children.entries()) {
      const before = { node: container, offset };
      const after = { node: container, offset: offset + 1 };
      if (node.nodeType === Node.TEXT_NODE) {
        const text = (node as Text).data;
        if (!text) continue;
        flushBreak(before);
        append(
          'text',
          text,
          { node, offset: 0 },
          { node, offset: text.length },
        );
        continue;
      }
      if (!(node instanceof Element)) continue;
      // Outlook's reply header can be followed by both elements and raw text.
      if (rules.quotedTail && node.matches(rules.quotedTail)) {
        pendingBreak ??= before;
        flushBreak(before);
        append('protected', '\uFFFC', before, {
          node: container,
          offset: children.length,
        });
        pendingBreak = { node: container, offset: children.length };
        return;
      }
      const style = root.ownerDocument.defaultView!.getComputedStyle(node);
      if (
        node.matches(
          'script, style, template, [hidden], [aria-hidden="true"]',
        ) ||
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse'
      ) {
        // Keep text on either side of a skipped subtree separate.
        protectedSpans.push({ start: length, end: length });
        continue;
      }
      if (node.tagName === 'BR') {
        flushBreak(before);
        append('separator', '\n', before, after);
        continue;
      }
      const block = blockDisplay.test(style.display);
      if (block) pendingBreak ??= before;
      if (node.shadowRoot || node.matches(protectedSelector)) {
        flushBreak(before);
        append('protected', '\uFFFC', before, after);
      } else {
        walk(node);
      }
      if (block) pendingBreak = after;
    }
  }

  walk(root);
  const text = parts.join('');

  function offsetOf(node: Node, offset: number) {
    if (!root.contains(node)) return;
    const segment = segments.find(
      (item) => item.kind === 'text' && item.before.node === node,
    );
    if (segment) return segment.start + offset;
    const boundary = root.ownerDocument.createRange();
    boundary.setStart(node, offset);
    boundary.collapse(true);
    for (const { before, after, start, end, kind } of segments) {
      if (boundary.comparePoint(before.node, before.offset) >= 0) return start;
      if (boundary.comparePoint(after.node, after.offset) > 0)
        return kind === 'protected' ? undefined : end;
    }
    return length;
  }

  function selection(value: Selection | null): SelectionBookmark | null {
    if (!value?.anchorNode || !value.focusNode) return null;
    const anchor = offsetOf(value.anchorNode, value.anchorOffset);
    const focus = offsetOf(value.focusNode, value.focusOffset);
    return anchor === undefined || focus === undefined
      ? null
      : {
          start: Math.min(anchor, focus),
          end: Math.max(anchor, focus),
          direction:
            anchor === focus ? 'none' : anchor < focus ? 'forward' : 'backward',
        };
  }

  function textPieces({ start, end }: TextRange) {
    const pieces = segments.filter(
      (segment) =>
        segment.kind === 'text' &&
        (start === end
          ? segment.start <= start && start <= segment.end
          : start < segment.end && segment.start < end),
    );
    return pieces.map((piece) => ({
      node: piece.before.node as Text,
      start: Math.max(start, piece.start) - piece.start,
      end: Math.min(end, piece.end) - piece.start,
    }));
  }

  function replacementRange(span: TextRange) {
    if (
      segments.some(
        ({ kind, start, end }) =>
          kind === 'separator' && span.start < end && start < span.end,
      )
    )
      return;
    const pieces = textPieces(span);
    const first = pieces[0];
    const last = pieces.at(-1);
    if (!first || !last || first.node.parentNode !== last.node.parentNode)
      return;
    // Crossing an inline element with no mapped text could still remove markup.
    for (let i = 1; i < pieces.length; i++) {
      if (pieces[i - 1]?.node.nextSibling !== pieces[i]?.node) return;
    }
    const range = root.ownerDocument.createRange();
    range.setStart(first.node, first.start);
    range.setEnd(last.node, last.end);
    return range;
  }

  return {
    text,
    segments,
    protectedSpans,
    selection,
    textPieces,
    replacementRange,
  };
}

export type RichMap = ReturnType<typeof mapRichText>;
