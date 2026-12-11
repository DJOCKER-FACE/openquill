import type { TextRange } from './adapter';
import {
  closestComposed,
  composedAncestors,
  composedParent,
} from './dom-focus';
import type { NativeControl } from './native-policy';
import { intersect, type Rect } from './rects';

const textProperties = [
  'direction',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-stretch',
  'font-variant',
  'font-feature-settings',
  'font-variation-settings',
  'font-kerning',
  'font-optical-sizing',
  'letter-spacing',
  'line-height',
  'text-align',
  'text-align-last',
  'text-indent',
  'text-transform',
  'text-rendering',
  'word-spacing',
  'tab-size',
  'writing-mode',
  'text-orientation',
  'word-break',
  'hyphens',
  'padding',
] as const;

function scaleOf(element: HTMLElement, bounds: DOMRect): [number, number] {
  const zoom = element.currentCSSZoom || 1;
  // offset dimensions round to CSS pixels. Preserve fractional layout at CSS zoom.
  const x = element.offsetWidth ? bounds.width / element.offsetWidth : zoom;
  const y = element.offsetHeight ? bounds.height / element.offsetHeight : zoom;
  return [
    Math.abs(x - zoom) * element.offsetWidth <= zoom ? zoom : x,
    Math.abs(y - zoom) * element.offsetHeight <= zoom ? zoom : y,
  ];
}

function clientBounds(
  element: HTMLElement,
  bounds: DOMRect,
  x: number,
  y: number,
): Rect {
  const left = bounds.left + element.clientLeft * x;
  const top = bounds.top + element.clientTop * y;
  return {
    left,
    top,
    right: left + element.clientWidth * x,
    bottom: top + element.clientHeight * y,
  };
}

export function viewportBounds(document: Document): Rect {
  const { clientWidth, clientHeight } = document.documentElement;
  const viewport = document.defaultView?.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  return {
    left,
    top,
    right: Math.min(clientWidth, left + (viewport?.width ?? clientWidth)),
    bottom: Math.min(clientHeight, top + (viewport?.height ?? clientHeight)),
  };
}

export function clipOverflow(
  element: Element | null,
  viewport: Rect,
): Rect | undefined {
  let clip: Rect | undefined = viewport;
  if (!element) return clip;
  for (const parent of composedAncestors(element)) {
    if (!clip || parent === parent.ownerDocument.documentElement) break;
    if (!(parent instanceof HTMLElement)) continue;
    const style = getComputedStyle(parent);
    const clipX = style.overflowX !== 'visible';
    const clipY = style.overflowY !== 'visible';
    if ((!clipX && !clipY) || style.display === 'contents') continue;
    const bounds = parent.getBoundingClientRect();
    const box = clientBounds(parent, bounds, ...scaleOf(parent, bounds));
    clip = intersect(clip, {
      left: clipX ? box.left : clip.left,
      right: clipX ? box.right : clip.right,
      top: clipY ? box.top : clip.top,
      bottom: clipY ? box.bottom : clip.bottom,
    });
  }
  return clip;
}

/** Frame-local mirror. Its one text node preserves shaping and bidi across suggestion boundaries. */
export function createNativeMirror(root: ShadowRoot) {
  const document = root.ownerDocument;
  const mirror = document.createElement('div');
  mirror.className = 'mirror';
  const text = document.createTextNode('');
  mirror.append(text);
  root.append(mirror);

  function sync(control: NativeControl, value: string) {
    const bounds = control.getBoundingClientRect();
    const style = getComputedStyle(control);
    const [x, y] = scaleOf(control, bounds);
    const viewport = viewportBounds(document);
    const ancestors = clipOverflow(composedParent(control), viewport);
    const field = ancestors && intersect(ancestors, bounds);
    const client = clientBounds(control, bounds, x, y);
    const clip = field && intersect(field, client);
    const multiline = control instanceof HTMLTextAreaElement;
    const wraps =
      multiline && control.wrap !== 'off' && style.whiteSpace !== 'pre';
    const scrollLeft = control.scrollLeft;
    const scrollTop = control.scrollTop;

    for (const name of textProperties)
      mirror.style.setProperty(name, style.getPropertyValue(name));
    Object.assign(mirror.style, {
      left: `${client.left}px`,
      top: `${client.top}px`,
      width: `${control.clientWidth}px`,
      height: `${control.clientHeight}px`,
      transform: `scale(${x}, ${y})`,
      whiteSpace: wraps ? style.whiteSpace : 'pre',
      overflowWrap: wraps ? style.overflowWrap : 'normal',
      unicodeBidi: multiline ? 'plaintext' : 'normal',
      alignContent: multiline ? 'start' : 'safe center',
    });
    mirror.lang =
      closestComposed(control, '[lang]')?.getAttribute('lang') ?? '';
    // Give the last empty line a measurable end without changing earlier line breaks.
    const content =
      value === '' || value.endsWith('\n') ? `${value}\u200b` : value;
    if (text.data !== content) text.data = content;
    mirror.scrollLeft = scrollLeft;
    mirror.scrollTop = scrollTop;

    return {
      field,
      viewport,
      bounds(range: TextRange) {
        const domRange = document.createRange();
        domRange.setStart(text, range.start);
        domRange.setEnd(text, range.end);
        return domRange.getClientRects()[0];
      },
      rects(range: TextRange): Rect[] {
        if (!clip) return [];
        const domRange = document.createRange();
        domRange.setStart(text, range.start);
        domRange.setEnd(text, range.end);
        const rects: Rect[] = [];
        for (const rect of domRange.getClientRects()) {
          if (range.start !== range.end && rect.width === 0) continue;
          const visible = intersect(
            {
              left: rect.left,
              top: rect.top,
              right: Math.max(rect.right, rect.left + 2),
              bottom: rect.bottom,
            },
            clip,
          );
          if (!visible) continue;
          const previous = rects.at(-1);
          if (
            previous &&
            previous.top === visible.top &&
            previous.bottom === visible.bottom &&
            previous.left <= visible.right &&
            visible.left <= previous.right
          ) {
            rects[rects.length - 1] = {
              ...previous,
              left: Math.min(previous.left, visible.left),
              right: Math.max(previous.right, visible.right),
            };
          } else {
            rects.push(visible);
          }
        }
        return rects;
      },
    };
  }

  return {
    sync,
    clear: () => {
      text.data = '';
    },
  };
}

export function revealRange(
  control: HTMLElement,
  bounds: () => DOMRect | undefined,
) {
  control.scrollIntoView({
    block: 'nearest',
    inline: 'nearest',
    behavior: 'instant',
  });
  for (const element of composedAncestors(control)) {
    if (!(element instanceof HTMLElement)) continue;
    const scrollX = element.scrollWidth > element.clientWidth;
    const scrollY = element.scrollHeight > element.clientHeight;
    if (!scrollX && !scrollY) continue;
    const target = bounds();
    if (!target) break;
    const rect = element.getBoundingClientRect();
    const scale = scaleOf(element, rect);
    const box =
      element === element.ownerDocument.scrollingElement
        ? viewportBounds(element.ownerDocument)
        : clientBounds(element, rect, ...scale);
    const delta = (start: number, end: number, min: number, max: number) =>
      start < min
        ? start - min
        : end > max
          ? Math.min(end - max, start - min)
          : 0;
    element.scrollBy({
      left: scrollX
        ? delta(target.left, target.right, box.left, box.right) / scale[0]
        : 0,
      top: scrollY
        ? delta(target.top, target.bottom, box.top, box.bottom) / scale[1]
        : 0,
      behavior: 'instant',
    });
  }
}
