export type SiteFieldRules = {
  excludedControls?: string;
  protectedContent?: string;
  quotedTail?: string;
  blockEditor?: { root: string; leaf: string };
};

export function siteFieldRules(hostname: string): SiteFieldRules {
  if (hostname === 'mail.google.com') {
    return {
      excludedControls: 'input[name="subjectbox"]',
      protectedContent:
        '[data-smartmail$="_signature"], [class$="_signature"], [class*="_signature "], ' +
        '[class$="_quote"], [class*="_quote "]',
    };
  }
  if (
    hostname === 'outlook.office.com' ||
    hostname === 'outlook.office365.com' ||
    hostname === 'outlook.live.com' ||
    hostname === 'outlook.cloud.microsoft'
  ) {
    const quotedTail = '[id="divRplyFwdMsg"], [id^="x_"][id$="_divRplyFwdMsg"]';
    return {
      excludedControls:
        'input[name="subject"], input[aria-label="Add a subject"]',
      protectedContent:
        '[id="Signature"], [id^="x_"][id$="_Signature"], [id="appendonsend"], ' +
        `:is(${quotedTail}), :is(${quotedTail}) ~ *`,
      quotedTail,
    };
  }
  if (hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com')) {
    return { protectedContent: '.ql-mention, [data-type="mention"]' };
  }
  if (
    hostname === 'notion.so' ||
    hostname.endsWith('.notion.so') ||
    hostname === 'notion.com' ||
    hostname.endsWith('.notion.com')
  ) {
    return {
      blockEditor: {
        root: '[data-content-editable-root]',
        leaf: '[data-content-editable-leaf="true"]',
      },
    };
  }
  return {};
}
