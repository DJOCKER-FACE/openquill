import { defineConfig } from 'wxt';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  vite: ({ browser }) => ({
    define: browser === 'firefox' ? { chrome: 'globalThis.browser' } : {},
  }),
  zip: { zipSources: false },
  hooks: {
    'build:publicAssets': (_, files) => {
      const filename = 'harper_wasm_slim_bg.wasm';
      files.push({
        absoluteSrc: join(
          dirname(fileURLToPath(import.meta.resolve('harper.js/slimBinary'))),
          filename,
        ),
        relativeDest: filename,
      });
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
          permissions: ['storage', 'scripting', 'activeTab', 'sidePanel'],
          side_panel: { default_path: 'review.html' },
        }),
    commands: {
      'open-review': {
        description: 'Open OpenQuill review',
        suggested_key: { default: 'Alt+Shift+O' },
      },
    },
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    content_security_policy: {
      extension_pages:
        "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  }),
});
