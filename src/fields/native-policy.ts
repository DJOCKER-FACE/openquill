import { closestComposed, deepActiveElement } from './dom-focus';

export type NativeControl = HTMLTextAreaElement | HTMLInputElement;

export type NativeCapabilities = Readonly<{
  type: string;
  disabled: boolean;
  readonly: boolean;
  hidden: boolean;
  autocomplete: string;
  cues: readonly string[];
}>;

const protectedAutocomplete =
  /^(?:cc-.+|transaction-.+|tel(?:-.+)?|address-.+|name|given-name|additional-name|family-name|honorific-prefix|honorific-suffix|username|current-password|new-password|one-time-code|webauthn|email|street-address|postal-code|country|country-name|impp)$/;
const protectedCue =
  /\b(?:password|passphrase|passcode|username|user name|user id|login|credentials?|otp|totp|mfa|2fa|pin|cvv|cvc|csc|iban|ssn|recipient|address|postal code|postcode|zip code|routing number|account number|credit card|debit card|card number|cardholder|card holder|card expiry|cc number|cc exp|cc expiry|security code|verification code|one time code|email|e mail|phone|telephone)\b/;

export function isEligibleNative(capabilities: NativeCapabilities): boolean {
  const { type, disabled, readonly, hidden, autocomplete, cues } = capabilities;
  if (
    disabled ||
    readonly ||
    hidden ||
    !['textarea', 'text', 'search'].includes(type)
  )
    return false;
  if (
    autocomplete
      .toLowerCase()
      .split(/\s+/)
      .some((token) => protectedAutocomplete.test(token))
  )
    return false;
  return cues.every((cue) => {
    const normalized = cue
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    return (
      !protectedCue.test(normalized) &&
      !/^(?:to|cc|bcc)(?: field|required)?$/.test(normalized)
    );
  });
}

export function isNativeControl(
  element: Element | null,
): element is NativeControl {
  return (
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLInputElement
  );
}

function labelText(label: Element): string {
  if (
    label.closest(
      'input, textarea, select, button, [contenteditable]:not([contenteditable="false"])',
    )
  )
    return '';
  const walker = label.ownerDocument.createTreeWalker(
    label,
    NodeFilter.SHOW_TEXT,
  );
  const parts: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (
      !node.parentElement?.closest(
        'input, textarea, select, button, [contenteditable]',
      )
    ) {
      parts.push(node.nodeValue ?? '');
    }
  }
  return parts.join(' ');
}

/** Eligibility uses metadata before the adapter touches a control's value. */
export function canReadNative(
  control: NativeControl,
  ownsFocus = false,
): boolean {
  if (
    !control.isConnected ||
    (!ownsFocus && deepActiveElement(control.ownerDocument) !== control)
  )
    return false;
  if (
    control.readOnly ||
    control.matches(
      ':disabled, [aria-disabled="true"], [aria-readonly="true"]',
    ) ||
    closestComposed(
      control,
      '[hidden], [inert], [aria-hidden="true"], [contenteditable="false"]',
    ) ||
    !control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  )
    return false;

  const cues = ['id', 'name', 'aria-label', 'placeholder', 'title'].map(
    (attribute) => control.getAttribute(attribute) ?? '',
  );
  for (const label of Array.from(control.labels ?? []))
    cues.push(labelText(label));
  for (const id of (control.getAttribute('aria-labelledby') ?? '').split(
    /\s+/,
  )) {
    const root = control.getRootNode() as Document | ShadowRoot;
    const label = root.getElementById(id);
    if (label) cues.push(labelText(label));
  }
  return isEligibleNative({
    type: control instanceof HTMLTextAreaElement ? 'textarea' : control.type,
    disabled: false,
    readonly: false,
    hidden: false,
    autocomplete: control.autocomplete || control.form?.autocomplete || '',
    cues,
  });
}
