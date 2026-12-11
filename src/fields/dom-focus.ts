export function deepActiveElement(document: Document, roots?: ShadowRoot[]) {
  let current = document.activeElement;
  while (current?.shadowRoot?.activeElement) {
    const root = current.shadowRoot;
    roots?.push(root);
    current = root.activeElement;
  }
  return current;
}

export function composedParent(element: Element): Element | null {
  if (element.assignedSlot) return element.assignedSlot;
  if (element.parentElement) return element.parentElement;
  return element.parentNode instanceof ShadowRoot
    ? element.parentNode.host
    : null;
}

export function* composedAncestors(element: Element) {
  for (
    let current: Element | null = element;
    current;
    current = composedParent(current)
  )
    yield current;
}

export function closestComposed(element: Element, selector: string) {
  for (const current of composedAncestors(element)) {
    if (current.matches(selector)) return current;
  }
  return null;
}

export function editorSelection(element: HTMLElement): Selection | null {
  const root = element.getRootNode() as
    | Document
    | (ShadowRoot & {
        getSelection?: () => Selection | null;
      });
  return root.getSelection?.() ?? element.ownerDocument.getSelection();
}
