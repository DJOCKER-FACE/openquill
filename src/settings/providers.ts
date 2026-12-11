import type {
  Profile,
  ProfileDraft,
  ProfileState,
} from '../providers/profiles';
import { presets, sameDestination, storedPreset } from '../providers/profiles';
import { firefoxKeyRequest } from './firefox-keys';

export const providerSettingsKey = 'providerSettings';
export const providerKeyPrefix = 'providerKey:';
type Consent = { origin: string; profileId: string; baseUrl: string };
type Secret = Pick<Profile, 'baseUrl'> & {
  preset: string;
  apiFormat?: Profile['apiFormat'];
  value: string;
};
type StoredProfile = Omit<Profile, 'preset' | 'apiFormat'> & {
  preset: string;
  apiFormat?: Profile['apiFormat'];
};

export type ProviderSettings = {
  profiles: Profile[];
  activeId?: string;
  consent: Consent[];
};

export async function readProviderSettings(): Promise<ProviderSettings> {
  const stored = (await chrome.storage.local.get(providerSettingsKey))[
    providerSettingsKey
  ] as
    | (Omit<ProviderSettings, 'profiles'> & { profiles: StoredProfile[] })
    | undefined;
  if (!stored) return { profiles: [], consent: [] };
  return {
    ...stored,
    profiles: stored.profiles.map((profile) => {
      const preset = storedPreset(profile.preset);
      return {
        ...profile,
        preset,
        apiFormat: profile.apiFormat ?? presets[preset].apiFormat,
      };
    }),
  };
}

export async function writeProviderSettings(settings: ProviderSettings) {
  await chrome.storage.local.set({ [providerSettingsKey]: settings });
}

export function activeProfile(settings: ProviderSettings) {
  return settings.profiles.find(({ id }) => id === settings.activeId);
}

export function hasConsent(
  settings: ProviderSettings,
  origin: string,
  profile: Profile,
) {
  return settings.consent.some(
    (item) =>
      item.origin === origin &&
      item.profileId === profile.id &&
      item.baseUrl === profile.baseUrl,
  );
}

export async function readProfileKey(profile: Profile) {
  const key = providerKeyPrefix + profile.id;
  const secret =
    profile.rememberKey && import.meta.env.FIREFOX
      ? await firefoxKeyRequest<Secret | undefined>('readonly', (store) =>
          store.get(key),
        )
      : ((
          await (
            profile.rememberKey ? chrome.storage.local : chrome.storage.session
          ).get(key)
        )[key] as Secret | undefined);
  if (secret) {
    const preset = storedPreset(secret.preset);
    const apiFormat = secret.apiFormat ?? presets[preset].apiFormat;
    if (sameDestination({ ...secret, preset, apiFormat }, profile))
      return secret.value;
  }
}

export async function writeProfileKey(
  profile: Profile,
  value: string | undefined,
) {
  const key = providerKeyPrefix + profile.id;
  const secret = value
    ? {
        preset: profile.preset,
        apiFormat: profile.apiFormat,
        baseUrl: profile.baseUrl,
        value,
      }
    : undefined;
  if (import.meta.env.FIREFOX) {
    if (profile.rememberKey && secret) {
      await firefoxKeyRequest('readwrite', (store) => store.put(secret, key));
      await chrome.storage.session.remove(key);
    } else {
      if (secret) await chrome.storage.session.set({ [key]: secret });
      else await chrome.storage.session.remove(key);
      await firefoxKeyRequest('readwrite', (store) => store.delete(key));
    }
    return;
  }
  const storage = profile.rememberKey
    ? chrome.storage.local
    : chrome.storage.session;
  const other = profile.rememberKey
    ? chrome.storage.session
    : chrome.storage.local;
  if (secret) await storage.set({ [key]: secret });
  else await storage.remove(key);
  await other.remove(key);
}

export async function removeProfileKey(id: string) {
  const key = providerKeyPrefix + id;
  await Promise.all([
    import.meta.env.FIREFOX
      ? firefoxKeyRequest('readwrite', (store) => store.delete(key))
      : chrome.storage.local.remove(key),
    chrome.storage.session.remove(key),
  ]);
}

export async function keyForDraft(
  draft: ProfileDraft,
  stored: Profile | undefined,
) {
  if (draft.apiKey !== undefined) return draft.apiKey || undefined;
  if (stored && sameDestination(stored, draft)) return readProfileKey(stored);
}

export async function viewProfiles(
  settings: ProviderSettings,
): Promise<ProfileState> {
  return {
    activeId: settings.activeId,
    profiles: await Promise.all(
      settings.profiles.map(async (profile) => ({
        ...profile,
        hasKey: Boolean(await readProfileKey(profile)),
      })),
    ),
  };
}
