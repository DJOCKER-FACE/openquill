import type { createSiteLifecycle } from '../sites/lifecycle';
import { getSite, siteStatus, type FrameScope } from '../sites/policy';
import { readSettings } from '../settings/storage';
import { localPreferencesKey } from '../settings/local';
import {
  activeProfile,
  hasConsent,
  keyForDraft,
  providerKeyPrefix,
  providerSettingsKey,
  readProfileKey,
  readProviderSettings,
  removeProfileKey,
  viewProfiles,
  writeProfileKey,
  writeProviderSettings,
  type ProviderSettings,
} from '../settings/providers';
import { failure } from './http';
import {
  parseProviderRequest,
  type JobTarget,
  type ProviderRequest,
  type ProviderResponse,
  type SiteProviderState,
} from './messages';
import {
  parseDestination,
  presets,
  sameDestination,
  type Profile,
  type ProfileDraft,
} from './profiles';
import type { Provider, ProviderResult } from './provider';
import { createProvider } from './transport';
import { providerPermissions } from './permissions';

type Job = {
  sender: Sender;
  fieldId?: string;
  scope?: FrameScope;
  profileId?: string;
  controller: AbortController;
};
type SiteLifecycle = ReturnType<typeof createSiteLifecycle>;
type Sender = chrome.runtime.MessageSender;

function grant(baseUrl: string, draft = false, key = false) {
  const target = parseDestination(baseUrl);
  return target
    ? chrome.permissions.contains(
        providerPermissions(target.pattern, draft, key),
      )
    : Promise.resolve(false);
}

function error(message: string): ProviderResponse {
  return { version: 1, type: 'provider-error', payload: { message } };
}

function siteView(
  origin: string,
  settings: ProviderSettings,
): SiteProviderState {
  const profile = activeProfile(settings);
  return {
    origin,
    live: Boolean(profile && hasConsent(settings, origin, profile)),
    profile: profile && {
      id: profile.id,
      name: profile.name,
      baseUrl: profile.baseUrl,
      model: profile.model,
    },
  };
}

function hasLiveConsent(
  settings: ProviderSettings,
  scope: FrameScope,
  profile: Profile,
) {
  return (
    hasConsent(settings, scope.top.origin, profile) &&
    hasConsent(settings, scope.frame.origin, profile)
  );
}

export function installProviderBroker(lifecycle: SiteLifecycle) {
  const jobs = new Map<string, Job>();
  const probes = new Set<AbortController>();
  const retryUntil = new Map<string, number>();

  function abortJobs(matches: (job: Job) => boolean) {
    for (const job of jobs.values()) if (matches(job)) job.controller.abort();
  }
  lifecycle.onDocumentDisconnect((sender) => {
    abortJobs(
      (job) =>
        sender.tab?.id === job.sender.tab?.id &&
        (job.sender.documentId === sender.documentId || sender.frameId === 0),
    );
  });
  chrome.permissions.onRemoved.addListener(() => {
    abortJobs(() => true);
    for (const probe of probes) probe.abort();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (
      (area === 'local' &&
        (changes.settings ||
          changes[providerSettingsKey] ||
          changes[localPreferencesKey])) ||
      Object.keys(changes).some((key) => key.startsWith(providerKeyPrefix))
    )
      abortJobs(() => true);
  });
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status === 'loading' || change.url)
      abortJobs(({ sender }) => sender.tab?.id === tabId);
  });
  chrome.tabs.onRemoved.addListener((tabId) =>
    abortJobs(({ sender }) => sender.tab?.id === tabId),
  );

  async function authorizeEdit(sender: Sender, token: string, live: boolean) {
    if (token !== lifecycle.providerToken()) return false;
    const scope = await lifecycle.authorizedFrame(sender);
    if (!scope) return false;
    const settings = await readProviderSettings();
    const profile = activeProfile(settings);
    if (!profile || (live && !hasLiveConsent(settings, scope, profile)))
      return false;
    const key = await readProfileKey(profile);
    const allowed = await grant(profile.baseUrl, true, Boolean(key));
    return (
      allowed &&
      (!presets[profile.preset].keyRequired || !!key) &&
      !!(await lifecycle.authorizedFrame(sender)) &&
      token === lifecycle.providerToken()
    );
  }

  async function runJob<T>(
    sender: Sender,
    { jobId, fieldId, token }: JobTarget,
    live: boolean,
    invoke: (
      provider: Provider,
      signal: AbortSignal,
    ) => Promise<ProviderResult<T>>,
  ): Promise<ProviderResult<T>> {
    const jobKey = `${sender.documentId}:${jobId}`;
    if (jobs.has(jobKey) || jobs.size >= 64) return failure('busy');
    const controller = new AbortController();
    const job: Job = { controller, sender, fieldId };
    jobs.set(jobKey, job);
    const outdated = () =>
      controller.signal.aborted ||
      (token !== undefined && token !== lifecycle.providerToken());
    try {
      const scope = await lifecycle.authorizedFrame(sender);
      if (!scope) return failure('permission');
      job.scope = scope;
      if (outdated()) return failure('cancelled');
      const settings = await readProviderSettings();
      const profile = activeProfile(settings);
      if (!profile) return failure('profile');
      if (live && !hasLiveConsent(settings, scope, profile))
        return failure('consent');
      const remaining = (retryUntil.get(profile.id) ?? 0) - Date.now();
      if (remaining > 0)
        return { ...failure('rate-limit'), retryAfterMs: remaining };
      if (
        [...jobs.values()].some(
          (other) =>
            other !== job &&
            other.profileId &&
            !other.controller.signal.aborted &&
            other.sender.documentId === scope.documentId &&
            other.fieldId === fieldId,
        ) ||
        [...jobs.values()].filter(
          (other) =>
            other.profileId === profile.id && !other.controller.signal.aborted,
        ).length >= 2
      )
        return failure('busy');
      job.profileId = profile.id;
      const key = await readProfileKey(profile);
      const allowed = await grant(profile.baseUrl, true, Boolean(key));
      if (outdated()) return failure('cancelled');
      if (!allowed) return failure('permission');
      if (presets[profile.preset].keyRequired && !key) return failure('auth');
      // A permission or profile change can arrive while the storage reads are pending.
      const current = await readProviderSettings();
      const liveProfile = activeProfile(current);
      if (
        !liveProfile ||
        liveProfile.id !== profile.id ||
        !sameDestination(liveProfile, profile) ||
        liveProfile.model !== profile.model ||
        (live && !hasLiveConsent(current, scope, profile)) ||
        !(await lifecycle.authorizedFrame(sender)) ||
        outdated()
      )
        return failure('cancelled');
      const result = await invoke(
        createProvider(profile, key),
        controller.signal,
      );
      const connected = await lifecycle.authorizedFrame(sender);
      if (!connected || outdated()) return failure('cancelled');
      if (!result.ok && result.error === 'rate-limit')
        retryUntil.set(profile.id, Date.now() + (result.retryAfterMs ?? 1000));
      return result;
    } finally {
      jobs.delete(jobKey);
    }
  }

  async function runProbe(draft: ProfileDraft): Promise<ProviderResponse> {
    const type = 'provider-probe';
    const settings = await lifecycle.enqueue(readProviderSettings);
    const stored = settings.profiles.find(({ id }) => id === draft.id);
    const key = await keyForDraft(draft, stored);
    if (!(await grant(draft.baseUrl, false, Boolean(key))))
      return { version: 1, type, payload: failure('permission') };
    if (presets[draft.preset].keyRequired && !key)
      return { version: 1, type, payload: failure('auth') };
    if (!draft.model) return error('Enter a model ID to test the connection.');
    const controller = new AbortController();
    probes.add(controller);
    try {
      const provider = createProvider(draft, key);
      const result = await provider.probe(controller.signal);
      if (
        result.ok &&
        stored &&
        sameDestination(stored, draft) &&
        stored.model === draft.model &&
        draft.apiKey === undefined
      ) {
        await lifecycle.enqueue(async () => {
          const current = await readProviderSettings();
          const profile = current.profiles.find(({ id }) => id === stored.id);
          if (
            profile &&
            sameDestination(profile, draft) &&
            profile.model === draft.model &&
            (await readProfileKey(profile)) === key
          ) {
            profile.format = result.value.format;
            await writeProviderSettings(current);
          }
        });
      }
      return { version: 1, type, payload: result };
    } finally {
      probes.delete(controller);
    }
  }

  function handleSettings(request: ProviderRequest): Promise<ProviderResponse> {
    return lifecycle.enqueue(async () => {
      const settings = await readProviderSettings();
      if (
        request.type === 'provider-site' ||
        request.type === 'provider-consent'
      ) {
        const tab = await chrome.tabs
          .get(request.payload.tabId)
          .catch(() => undefined);
        const site = getSite(tab?.url);
        if (!site) return { version: 1, type: 'provider-site', payload: null };
        if (request.type === 'provider-consent') {
          const { origin, profileId, baseUrl, enabled } = request.payload;
          const profile = activeProfile(settings);
          if (
            site.origin !== origin ||
            profile?.id !== profileId ||
            profile.baseUrl !== baseUrl
          )
            return error(
              'The site or active profile changed. Reopen the popup to continue.',
            );
          if (enabled) {
            const local = await readSettings();
            const state = siteStatus(
              local,
              site,
              await chrome.permissions.contains({ origins: [site.pattern] }),
            );
            if (!state.enabled || state.paused)
              return error('Enable local checking on this site first.');
            const key = await readProfileKey(profile);
            if (!(await grant(profile.baseUrl, true, Boolean(key))))
              return error(
                'Grant access to the provider in OpenQuill options first.',
              );
            if (presets[profile.preset].keyRequired && !key)
              return error(
                'Enter the provider API key in OpenQuill options first.',
              );
          }
          settings.consent = settings.consent.filter(
            (item) => item.origin !== origin || item.profileId !== profileId,
          );
          if (enabled) settings.consent.push({ origin, profileId, baseUrl });
          else
            abortJobs(
              ({ scope }) =>
                scope?.top.origin === origin || scope?.frame.origin === origin,
            );
          await writeProviderSettings(settings);
        }
        return {
          version: 1,
          type: 'provider-site',
          payload: siteView(site.origin, settings),
        };
      }
      if (request.type === 'provider-save') {
        const draft = request.payload;
        const previous = settings.profiles.find(({ id }) => id === draft.id);
        if (draft.id && !previous)
          return error('This profile was removed. Add a new profile.');
        if (!previous && settings.profiles.length >= 30)
          return error('Remove a profile before adding another.');
        if (!draft.name || !draft.model)
          return error('Enter a profile name and model ID.');
        const key = await keyForDraft(draft, previous);
        if (!(await grant(draft.baseUrl, true, Boolean(key))))
          return error('Grant browser access to this provider destination.');
        if (presets[draft.preset].keyRequired && !key)
          return error('Enter an API key for this provider.');
        const { name, preset, apiFormat, baseUrl, model, rememberKey } = draft;
        const profile: Profile = {
          id: previous?.id ?? crypto.randomUUID(),
          name,
          preset,
          apiFormat,
          baseUrl,
          model,
          rememberKey,
        };
        if (
          previous &&
          sameDestination(previous, profile) &&
          previous.model === model &&
          draft.apiKey === undefined
        )
          profile.format = previous.format;
        if (previous && !sameDestination(previous, profile))
          settings.consent = settings.consent.filter(
            ({ profileId }) => profileId !== previous.id,
          );
        abortJobs((job) => job.profileId === profile.id);
        if (previous)
          settings.profiles[settings.profiles.indexOf(previous)] = profile;
        else settings.profiles.push(profile);
        settings.activeId ??= profile.id;
        await writeProfileKey(profile, key);
        if (import.meta.env.FIREFOX && draft.apiKey !== undefined)
          lifecycle.providerKeyChanged();
        await writeProviderSettings(settings);
      } else if (
        request.type === 'provider-remove' ||
        request.type === 'provider-active'
      ) {
        const { id } = request.payload;
        if (!settings.profiles.some((profile) => profile.id === id))
          return error('This profile no longer exists.');
        if (request.type === 'provider-remove') {
          abortJobs((job) => job.profileId === id);
          await removeProfileKey(id);
          settings.profiles = settings.profiles.filter(
            (profile) => profile.id !== id,
          );
          settings.consent = settings.consent.filter(
            ({ profileId }) => profileId !== id,
          );
          if (settings.activeId === id) delete settings.activeId;
        } else if (settings.activeId !== id) {
          abortJobs(() => true);
          settings.activeId = id;
          settings.consent = [];
        }
        await writeProviderSettings(settings);
      }
      return {
        version: 1,
        type: 'provider-profiles',
        payload: await viewProfiles(settings),
      };
    });
  }

  lifecycle.onMessage((message: unknown, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    const request = parseProviderRequest(message);
    if (!request) return;
    const fromOptions = sender.url === chrome.runtime.getURL('options.html');
    const fromPopup = sender.url === chrome.runtime.getURL('popup.html');
    const siteRequest =
      request.type === 'provider-site' || request.type === 'provider-consent';
    if (request.type === 'provider-cancel') {
      const job =
        sender.documentId &&
        jobs.get(`${sender.documentId}:${request.payload.jobId}`);
      if (
        job &&
        job.sender.tab?.id === sender.tab?.id &&
        job.sender.frameId === sender.frameId
      )
        job.controller.abort();
      return;
    }
    if (
      request.type === 'provider-check' ||
      request.type === 'provider-rewrite' ||
      request.type === 'provider-tone-summary' ||
      request.type === 'provider-authorize-edit'
    ) {
      if (
        fromOptions ||
        fromPopup ||
        sender.tab?.id === undefined ||
        !sender.documentId
      )
        return;
      if (request.type === 'provider-authorize-edit') {
        const { token, live } = request.payload;
        void authorizeEdit(sender, token, live)
          .catch(() => false)
          .then((allowed) => {
            respond({
              version: 1,
              type: request.type,
              payload: { allowed },
            } satisfies ProviderResponse);
          });
      } else if (request.type === 'provider-check') {
        void runJob(sender, request.payload, true, (provider, signal) =>
          provider.check(request.payload.input, signal),
        )
          .catch(() => failure('connectivity'))
          .then((payload) =>
            respond({
              version: 1,
              type: request.type,
              payload,
            } satisfies ProviderResponse),
          );
      } else if (request.type === 'provider-tone-summary') {
        void runJob(sender, request.payload, false, (provider, signal) =>
          provider.toneSummary(request.payload.input, signal),
        )
          .catch(() => failure('connectivity'))
          .then((payload) =>
            respond({
              version: 1,
              type: request.type,
              payload,
            } satisfies ProviderResponse),
          );
      } else {
        void runJob(sender, request.payload, false, (provider, signal) =>
          provider.rewrite(request.payload.input, signal),
        )
          .catch(() => failure('connectivity'))
          .then((payload) =>
            respond({
              version: 1,
              type: request.type,
              payload,
            } satisfies ProviderResponse),
          );
      }
      return true;
    }
    if (siteRequest ? !fromPopup : !fromOptions) return;
    const response =
      request.type === 'provider-probe'
        ? runProbe(request.payload)
        : handleSettings(request);
    void response.then(respond, () =>
      respond(error('Could not complete the provider request. Try again.')),
    );
    return true;
  });
}
