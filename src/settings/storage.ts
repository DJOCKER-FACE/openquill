export type Settings = {
  paused: boolean;
  /** Match patterns of the sites the user turned off. Every other site is checked. */
  off: Record<string, true>;
};

const settingsKey = 'settings';

/** Call in the worker before accessing persistent settings. */
export async function initializeSettingsStorage(): Promise<void> {
  if (import.meta.env.FIREFOX) return;
  await Promise.all([
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
  ]);
}

export async function readSettings(): Promise<Settings> {
  const result = await chrome.storage.local.get(settingsKey);
  const stored = result[settingsKey] as Partial<Settings> | undefined;
  return { paused: stored?.paused ?? false, off: { ...stored?.off } };
}

export async function writeSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ [settingsKey]: settings });
}
