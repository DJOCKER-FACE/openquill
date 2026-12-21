import { defineConfig } from 'wxt';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { everySite } from './src/sites/policy';
import { ensureModel, modelAssets } from './scripts/model';

const modelRuntime = dirname(
  fileURLToPath(import.meta.resolve('onnxruntime-web/wasm')),
);
const frenchDictionary = dirname(
  fileURLToPath(import.meta.resolve('dictionary-fr')),
);

export default defineConfig({
  vite: ({ browser }) => ({
    resolve: {
      alias: {
        // Load the WebAssembly file from the extension instead of inlining it as text.
        'onnxruntime-web/wasm': join(modelRuntime, 'ort.wasm.min.mjs'),
      },
    },
    define: browser === 'firefox' ? { chrome: 'globalThis.browser' } : {},
  }),
  zip: { zipSources: false },
  hooks: {
    'build:before': ensureModel,
    'build:publicAssets': (_, files) => {
      const filename = 'harper_wasm_slim_bg.wasm';
      files.push({
        absoluteSrc: join(
          dirname(fileURLToPath(import.meta.resolve('harper.js/slimBinary'))),
          filename,
        ),
        relativeDest: filename,
      });
      for (const runtime of [
        'ort-wasm-simd-threaded.mjs',
        'ort-wasm-simd-threaded.wasm',
      ])
        files.push({
          absoluteSrc: join(modelRuntime, runtime),
          relativeDest: runtime,
        });
      for (const [relativeDest, absoluteSrc] of Object.entries(modelAssets))
        files.push({ absoluteSrc, relativeDest });
      for (const format of ['aff', 'dic'])
        files.push({
          absoluteSrc: join(frenchDictionary, `index.${format}`),
          relativeDest: `french.${format}`,
        });
      for (const [relativeDest, absoluteSrc] of [
        ['dictionary-fr.txt', join(frenchDictionary, 'license')],
        [
          'nspell.txt',
          join(
            dirname(fileURLToPath(import.meta.resolve('nspell'))),
            '../license',
          ),
        ],
        [
          'trigram-utils.txt',
          join(
            dirname(fileURLToPath(import.meta.resolve('trigram-utils'))),
            'license',
          ),
        ],
        [
          'collapse-white-space.txt',
          join(
            dirname(fileURLToPath(import.meta.resolve('collapse-white-space'))),
            'license',
          ),
        ],
        [
          'n-gram.txt',
          join(
            dirname(fileURLToPath(import.meta.resolve('n-gram'))),
            'license',
          ),
        ],
        [
          'is-buffer.txt',
          join(
            dirname(fileURLToPath(import.meta.resolve('is-buffer'))),
            'LICENSE',
          ),
        ],
      ] as const)
        files.push({ absoluteSrc, relativeDest: `licenses/${relativeDest}` });
      files.push({
        absoluteSrc: fileURLToPath(new URL('./LICENSE', import.meta.url)),
        relativeDest: 'LICENSE',
      });
    },
  },
  manifest: ({ browser }) => ({
    name: 'OpenQuill',
    description: 'An open-source writing assistant for your browser.',
    permissions: ['storage', 'scripting', 'activeTab'],
    ...(browser === 'firefox'
      ? {
          sidebar_action: {
            default_title: 'OpenQuill Review',
            default_panel: 'review.html',
            open_at_install: false,
          },
          browser_specific_settings: {
            gecko: {
              id: 'openquill@openquill.local',
              strict_min_version: '142.0',
              data_collection_permissions: {
                required: ['none'],
                optional: ['websiteContent', 'authenticationInfo'],
              },
            },
          },
        }
      : {
          minimum_chrome_version: '120',
          permissions: [
            'storage',
            'scripting',
            'activeTab',
            'sidePanel',
            'offscreen',
          ],
          side_panel: { default_path: 'review.html' },
        }),
    commands: {
      'open-review': {
        description: 'Open OpenQuill review',
        suggested_key: { default: 'Alt+Shift+O' },
      },
    },
    host_permissions: everySite,
    content_security_policy: {
      extension_pages:
        "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  }),
});
