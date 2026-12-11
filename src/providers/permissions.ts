export function providerPermissions(
  pattern: string,
  draft: boolean,
  key: boolean,
) {
  const permissions: chrome.permissions.Permissions & {
    data_collection?: ('websiteContent' | 'authenticationInfo')[];
  } = { origins: [pattern] };
  if (import.meta.env.FIREFOX && (draft || key)) {
    permissions.data_collection = [];
    if (draft) permissions.data_collection.push('websiteContent');
    if (key) permissions.data_collection.push('authenticationInfo');
  }
  return permissions;
}
