import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  chat,
  json,
  startContractProvider,
  type ProviderCall,
} from '../e2e/contract-provider';
import { startFixture } from '../e2e/support';

const addOnId = 'openquill@openquill.local';
const uuid = 'd1b60f73-5385-467d-81f9-9c3fafb82d37';
const extension = `moz-extension://${uuid}`;
const pattern = 'http://127.0.0.1/*';
const elementKey = 'element-6066-11e4-a52e-4f735466cecf';
const fixtureKey = 'loopback-fixture';
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const archive = resolve(`.output/openquill-${version}-firefox.zip`);
await access(archive);

const driver = spawn(
  process.env.OPENQUILL_GECKODRIVER ?? 'geckodriver',
  ['--host', '127.0.0.1', '--port', '0', '--allow-system-access'],
  { windowsHide: true },
);
let host: string | undefined;
let session: string | undefined;
const site = await startFixture('127.0.0.1');
const other = await startFixture('localhost');
const mock = await startContractProvider((_, response) =>
  json(response, chat()),
);

async function request<T>(
  path: string,
  body?: object,
  method = body ? 'POST' : 'GET',
): Promise<T> {
  const response = await fetch(`${host}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const packet = await response.json();
  if (!response.ok)
    throw new Error(`Firefox WebDriver ${path}: ${packet.value?.message}`);
  return packet.value as T;
}

function command<T>(path: string, body?: object, method?: string) {
  return request<T>(`/session/${session}${path}`, body, method);
}

function script<T>(script: string, ...args: unknown[]) {
  return command<T>('/execute/sync', { script, args });
}

function asyncScript<T>(script: string, ...args: unknown[]) {
  return command<T>('/execute/async', {
    script: `const done = arguments[arguments.length - 1]; Promise.resolve((async () => { ${script} })()).then(done, (error) => done({ error: error.message }));`,
    args,
  });
}

async function until(label: string, predicate: () => Promise<unknown>) {
  const limit = Date.now() + 7000;
  do {
    if (await predicate()) return;
    await delay(50);
  } while (Date.now() < limit);
  throw new Error(`Firefox smoke did not observe ${label}.`);
}

async function element(value: string, using = 'css selector') {
  return command<Record<typeof elementKey, string>>('/element', {
    using,
    value,
  });
}

async function click(label: string) {
  const target = await element(
    `//button[normalize-space(.)='${label}']`,
    'xpath',
  );
  await command(`/element/${target[elementKey]}/click`, {});
}

async function go(url: string) {
  await command('/url', { url });
}

const overlay = () =>
  script<number>(
    "return document.querySelectorAll('[data-openquill-host]').length",
  );

function providerText(call: ProviderCall) {
  const messages = call.body?.messages as { content: string }[];
  return JSON.parse(messages[1]!.content).text;
}

try {
  host = await new Promise<string>((accept, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('GeckoDriver did not start.')),
      8000,
    );
    driver.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    driver.stdout.on('data', (data: Buffer) => {
      const address = /Listening on (127\.0\.0\.1:\d+)/.exec(
        data.toString(),
      )?.[1];
      if (address) {
        clearTimeout(timeout);
        accept(`http://${address}`);
      }
    });
    driver.stderr.resume();
  });
  const { sessionId, capabilities } = await request<{
    sessionId: string;
    capabilities: { browserVersion: string };
  }>('/session', {
    capabilities: {
      alwaysMatch: {
        browserName: 'firefox',
        'moz:firefoxOptions': {
          binary: process.env.OPENQUILL_FIREFOX_BINARY,
          args: ['-headless'],
          prefs: {
            'extensions.webextensions.uuids': JSON.stringify({
              [addOnId]: uuid,
            }),
            'extensions.webextOptionalPermissionPrompts': false,
          },
        },
      },
    },
  });
  session = sessionId;
  console.log(`Firefox ${capabilities.browserVersion}`);
  await command('/timeouts', { implicit: 3000, pageLoad: 8000, script: 8000 });
  assert.equal(
    await command('/moz/addon/install', { path: archive, temporary: true }),
    addOnId,
  );
  await go(
    `${site.origin}/page.html?crossOrigin=${encodeURIComponent(other.origin)}`,
  );
  assert.equal(await overlay(), 0);
  const fixtureTab = await command<string>('/window');
  const { handle: optionsTab } = await command<{ handle: string }>(
    '/window/new',
    { type: 'tab' },
  );
  await command('/window', { handle: optionsTab });
  await go(`${extension}/options.html`);
  await until('options and background settings', () =>
    script(
      "return document.querySelector('h1')?.textContent === 'OpenQuill options' && [...document.querySelectorAll('select')].some(select => select.value === 'en-US' && !select.disabled)",
    ),
  );
  await script(`
    const preset = [...document.querySelectorAll('select')].find(select => [...select.options].some(option => option.value === 'custom'));
    preset.value = 'custom';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
  `);
  await until('custom provider settings', () =>
    script("return !!document.querySelector('input[type=url]')"),
  );
  for (const [label, value] of [
    ['API base URL', `${mock.origin}/v1`],
    ['Model ID', 'firefox-fixture'],
    ['API key', fixtureKey],
  ]) {
    await script(
      `
      const input = [...document.querySelectorAll('label')].find(node => node.textContent.trim().startsWith(arguments[0])).querySelector('input');
      input.value = arguments[1];
      input.dispatchEvent(new Event('input', { bubbles: true }));
    `,
      label,
      value,
    );
  }
  await click('Save profile');
  await until('saved Firefox provider profile', async () => {
    const error = await script<string>(
      "return document.querySelector('[role=alert]')?.textContent",
    );
    if (error) throw new Error(error);
    return script(
      "return document.body.textContent.includes('Provider profile saved.')",
    );
  });
  await click('Test connection');
  await until('successful loopback probe', () =>
    script("return document.body.textContent.includes('Connected.')"),
  );
  assert.equal(mock.requests[0]?.headers.authorization, `Bearer ${fixtureKey}`);
  const permissions = await asyncScript<{
    data_collection: string[];
    origins: string[];
  }>('return browser.permissions.getAll();');
  assert.ok(permissions.origins.includes(pattern));
  assert.ok(permissions.data_collection.includes('websiteContent'));
  assert.ok(permissions.data_collection.includes('authenticationInfo'));
  assert.equal(
    await asyncScript(
      'return Object.keys(await browser.storage.local.get(null)).some(key => key.startsWith("providerKey:"));',
    ),
    false,
  );
  console.log(
    'PASS package install, options, provider consent, remembered credential isolation and loopback probe',
  );

  await go(`${extension}/popup.html`);
  const tabId = await asyncScript<number>(
    'return (await browser.tabs.query({url: arguments[0]}))[0].id;',
    pattern,
  );
  const status = await asyncScript<{ payload: { enabled: boolean } }>(
    'return browser.runtime.sendMessage({version:1,type:"site-status",payload:{tabId:arguments[0]}});',
    tabId,
  );
  assert.equal(status.payload.enabled, true);
  await command('/window', { handle: fixtureTab });
  await script("document.querySelector('#draft').focus();");
  await until('one top-level overlay', async () => (await overlay()) === 1);
  await command('/frame', { id: await element('iframe[name="cross-origin"]') });
  await script("document.querySelector('textarea').focus();");
  await until(
    'cross-origin frame overlay',
    async () => (await overlay()) === 1,
  );
  await command('/frame', { id: null });
  await command('/frame', { id: await element('iframe[name="same-origin"]') });
  await script("document.querySelector('textarea').focus();");
  await until('same-origin frame overlay', async () => (await overlay()) === 1);
  await command('/frame', { id: null });
  const topText = 'She go to the shop and I will recieve the package.';
  const frameText = 'This is the separate draft in the same-origin frame.';
  const draft = await element('#draft');
  await command(`/element/${draft[elementKey]}/clear`, {});
  await command(`/element/${draft[elementKey]}/value`, {
    text: topText,
  });

  // Inspect the real isolated overlay while the fixture tab holds focus.
  await command('/window', { handle: optionsTab });
  let localObservation: unknown;
  await until('Harper and the sentence model mark both mistakes', async () => {
    localObservation = await asyncScript(
      `await browser.tabs.update(arguments[0], { active: true });
     const [observation] = await browser.scripting.executeScript({
       target: { tabId: arguments[0] },
       func: () => {
         const host = document.querySelector('[data-openquill-host]');
         const root = host && (host.openOrClosedShadowRoot ?? browser.dom?.openOrClosedShadowRoot(host));
         return {
           focused: document.hasFocus(),
           editor: document.activeElement.id,
           marks: [...(root?.querySelectorAll('.mark') ?? [])].map(mark => mark.className),
           badge: root?.querySelector('.badge')?.getAttribute('aria-label'),
         };
       },
     });
     return observation.result ?? observation.error?.message;`,
      tabId,
    );
    const { marks } = localObservation as { marks?: string[] };
    return marks?.includes('mark spelling') && marks.includes('mark grammar');
  }).catch((error: unknown) => {
    throw new Error(
      `Local check observation: ${JSON.stringify(localObservation)}`,
      { cause: error },
    );
  });
  assert.equal(mock.requests.length, 1);
  console.log(
    'PASS Firefox all-site default, Harper spelling, on-device grammar, same-origin and cross-origin frames and live opt-in default',
  );

  await command('/window', { handle: optionsTab });
  const { payload: providerSite } = await asyncScript<{
    payload: { origin: string; profile: { id: string; baseUrl: string } };
  }>(
    'return browser.runtime.sendMessage({version:1,type:"provider-site",payload:{tabId:arguments[0]}});',
    tabId,
  );
  const live = await asyncScript<{ payload: { live: boolean } }>(
    `const { origin, profile } = arguments[1];
     return browser.runtime.sendMessage({version:1,type:"provider-consent",payload:{tabId:arguments[0],origin,profileId:profile.id,baseUrl:profile.baseUrl,enabled:true}});`,
    tabId,
    providerSite,
  );
  assert.equal(live.payload.live, true);
  await asyncScript(
    'return browser.runtime.sendMessage({version:1,type:"local-settings",payload:{modelChecks:"all"}});',
  );
  await command('/window', { handle: fixtureTab });
  await script("document.querySelector('#draft').focus();");
  await until('contextual check through the Firefox frame port', async () =>
    mock.requests.slice(1).some((call) => providerText(call) === topText),
  );
  await command('/frame', { id: await element('iframe[name="same-origin"]') });
  const frameDraft = await element('textarea');
  await command(`/element/${frameDraft[elementKey]}/clear`, {});
  await command(`/element/${frameDraft[elementKey]}/value`, {
    text: frameText,
  });
  await until('same-origin frame contextual check', async () =>
    mock.requests.some((call) => providerText(call) === frameText),
  );
  await command('/frame', { id: null });
  console.log(
    'PASS authorized Firefox contextual requests from top-level and same-origin drafts',
  );

  const frenchText = 'Les enfant joue dans le jardin.';
  await command(`/element/${draft[elementKey]}/clear`, {});
  await command(`/element/${draft[elementKey]}/value`, { text: frenchText });
  await command('/window', { handle: optionsTab });
  await until(
    'French agreement marks in Firefox',
    async () =>
      (await asyncScript<number>(
        `await browser.tabs.update(arguments[0], { active: true });
       const [observation] = await browser.scripting.executeScript({
         target: { tabId: arguments[0] },
         func: () => {
           const host = document.querySelector('[data-openquill-host]');
           const root = host && (host.openOrClosedShadowRoot ?? browser.dom?.openOrClosedShadowRoot(host));
           return root?.querySelectorAll('.mark.grammar').length;
         },
       });
       return observation.result;`,
        tabId,
      )) === 2,
  );
  assert.equal(
    mock.requests
      .slice(1)
      .some((call) => providerText(call)?.includes(frenchText)),
    false,
  );
  console.log('PASS Firefox automatically checks French agreement on-device');

  await command('/window', { handle: optionsTab });
  await click('Open review');
  await command('/moz/context', { context: 'chrome' });
  try {
    await until('native Firefox sidebar', () =>
      script(
        'return SidebarController.isOpen && SidebarController.currentID.includes("openquill");',
      ),
    );
  } finally {
    await command('/moz/context', { context: 'content' });
  }
  console.log('PASS Firefox sidebar_action opens from the packaged popup');

  await command('/window', { handle: optionsTab });
  await go(`${extension}/options.html`);
  assert.equal(
    await asyncScript(
      'const { origins } = await browser.permissions.getAll(); return browser.permissions.remove({ origins });',
    ),
    true,
  );
  await command('/window', { handle: fixtureTab });
  await until(
    'top overlay removed after revocation',
    async () => (await overlay()) === 0,
  );
  console.log('PASS Firefox host revocation detaches the overlay');
} finally {
  if (session) await command('', undefined, 'DELETE').catch(() => {});
  driver.kill();
  await Promise.all([site.close(), other.close(), mock.close()]);
}
