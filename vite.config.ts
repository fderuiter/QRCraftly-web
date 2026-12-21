/*
    QRCraftly
    Copyright (C) 2025 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import vike from 'vike/plugin';
import type { Plugin } from 'vite';
import type { Connect } from 'vite';
import { shippedPackages } from './scripts/vite/thirdPartyLicenses';
import { docsManifest } from './scripts/vite/docsManifest';
import { pageProseModules, PAGE_PROSE_LOADER_ID, PAGE_PROSE_ROUTE_PREFIX } from './scripts/vite/pageProseModules';
import { foundryDefines, isModemRequired } from './scripts/utils/rustWorkspace.js';
import coverageThresholds from './scripts/ci/coverage_thresholds.json';

/**
 * Applies the static rules in `public/_redirects` (the file Cloudflare serves them from) in
 * `pnpm dev` and `pnpm preview`, so retired routes such as `/game` redirect locally and in
 * the Playwright suite exactly as they do in production.
 * @returns Connect middleware answering matching paths with the rule's status and location.
 */
const redirectsFileMiddleware = (): Connect.NextHandleFunction => {
  const file = path.join(process.cwd(), 'public', '_redirects');
  const rules = new Map<string, { to: string; status: number }>();
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const [from, to, status] = line.trim().split(/\s+/);
      if (!from || from.startsWith('#') || !to) continue;
      rules.set(from, { to, status: Number(status) || 302 });
    }
  }
  return (req, res, next) => {
    const rule = rules.get((req.url ?? '').split('?')[0]);
    if (!rule) return next();
    res.statusCode = rule.status;
    res.setHeader('Location', rule.to);
    res.end();
  };
};

/** Match the production MIME type for Excel downloads in the development and preview servers. */
const contactTemplateHeaders: Connect.NextHandleFunction = (req, res, next) => {
  if ((req.url ?? '').split('?')[0] === '/templates/contact-import.xlsx') {
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="contact-import.xlsx"');
  }
  next();
};

/** Modules that go in the long-cached vendor chunk; see `manualChunks` below. */
const VENDOR_MODULE = /[\\/]node_modules[\\/](react|react-dom|scheduler|vike-react)[\\/]/;

/** Shared Lucide icon components grouped into one cacheable chunk instead of dozens of sub-1 KB files. */
const ICON_MODULE = /[\\/]node_modules[\\/]lucide-react[\\/]/;
const LUCIDE_ICON_RUNTIME = /[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/](?:createLucideIcon|defaultAttributes|shared)[\\/]?/;

/** Lazy-loaded generator interaction controls grouped into one deferred chunk to avoid per-chunk gzip overhead. */
const LAZY_GENERATOR_INTERACTION_MODULE =
  /[\\/]src[\\/]components[\\/](ExportOptions|MiniPreview|generator[\\/]SafetyGateModal|style-controls[\\/]AdvancedControls)\.tsx$/;

/** Shared ES worker modules split into reusable chunks via `worker.rollupOptions.output.manualChunks`. */
const WORKER_QR_DECODE_MODULE = /[\\/]src[\\/]packages[\\/]qr-decode[\\/]/;
const WORKER_QR_ENCODE_MODULE = /[\\/]src[\\/]packages[\\/]qr-matrix[\\/](?:lib[\\/])?encoder\.ts$/;
const WORKER_PRISM_FEC_MODULE = /[\\/]src[\\/]packages[\\/]optical-transfer[\\/]lib[\\/]fec[\\/]codec\.ts$/;

/**
 * Names the client vendor chunk `assets/chunks/vendor.<hash>.js`, so the bundle report and the
 * size check can find it. Vike names every other chunk `chunk-<hash>.js` and is left alone.
 * @returns Plugin wrapping the chunk file names Vike sets.
 */
const vendorChunkName = (): Plugin => ({
  name: 'qrcraftly:vendor-chunk-name',
  apply: 'build',
  enforce: 'post',
  configResolved(config) {
    if (config.build.ssr) return;
    const outputs = config.build.rollupOptions.output;
    for (const output of Array.isArray(outputs) ? outputs : outputs ? [outputs] : []) {
      const vikeNames = output.chunkFileNames;
      if (typeof vikeNames !== 'function') continue;
      output.chunkFileNames = (chunk) => {
        if (chunk.name === 'vendor') return `${config.build.assetsDir}/chunks/vendor.[hash].js`;
        if (
          chunk.facadeModuleId === `\0${PAGE_PROSE_LOADER_ID}` ||
          chunk.facadeModuleId?.startsWith(`\0${PAGE_PROSE_ROUTE_PREFIX}`)
        ) {
          return `${config.build.assetsDir}/prose/[name].[hash].js`;
        }
        return vikeNames(chunk);
      };
    }
  },
});

const redirectsFile = (): Plugin => ({
  name: 'qrcraftly:redirects-file',
  configureServer(server) {
    server.middlewares.use(redirectsFileMiddleware());
    server.middlewares.use(contactTemplateHeaders);
  },
  configurePreviewServer(server) {
    server.middlewares.use(redirectsFileMiddleware());
    server.middlewares.use(contactTemplateHeaders);
  },
});

/**
 * Vite configuration file.
 * Configures the development server, plugins, environment variables, and path aliases.
 */
export default defineConfig(({ command }) => {
    const hasModemWasm = fs.existsSync(path.resolve(__dirname, 'src/wasm/modem.wasm'));
    const excludeModemUnitTests = !hasModemWasm && !isModemRequired();
    const licenses = shippedPackages();
    const { version } = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string };
    return {
      define: {
        // Released package version, used as softwareVersion in structured data.
        __APP_VERSION__: JSON.stringify(version),
        // Foundry canary switches, one per Rust module: FOUNDRY_<MODULE>=wasm (ADR 0033).
        ...foundryDefines(),
      },
      server: {
        port: 3000,
        host: '0.0.0.0', // Allow access from outside the container
      },
      preview: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [
        vike(),
        vendorChunkName(),
        redirectsFile(),
        docsManifest(),
        pageProseModules(),
        licenses.plugin,
      ],
      // Vite's own esbuild compiles JSX with React's automatic runtime, for the client and SSR
      // builds and for Vitest; @vitejs/plugin-react and its Babel tree are gone (#1197). The dev
      // server uses the development runtime, and reloads the page on save (no Fast Refresh).
      esbuild: {
        target: 'es2022',
        jsx: 'automatic',
        jsxImportSource: 'react',
        jsxDev: command === 'serve',
      },
      optimizeDeps: {
        esbuildOptions: {
          target: 'es2022'
        }
      },
      worker: {
        // Every worker is spawned with `{ type: 'module' }`, so ES format enables lazy code-splitting (e.g. BC-UR).
        format: 'es',
        // Packages bundled into workers ship too, so they are listed on the acknowledgements page.
        plugins: () => [licenses.workerPlugin()],
        // The same name pattern as the page build's assets (Vike's), so a WebAssembly module that
        // a worker and the page both load is one file at one URL, not two copies (#1595).
        rollupOptions: {
          output: {
            assetFileNames: 'assets/static/[name].[hash][extname]',
            chunkFileNames: 'assets/chunks/[name].[hash].js',
            manualChunks(id: string) {
              if (WORKER_QR_DECODE_MODULE.test(id)) return 'worker-qr-decode';
              if (WORKER_QR_ENCODE_MODULE.test(id)) return 'worker-qr-encode';
              if (WORKER_PRISM_FEC_MODULE.test(id)) return 'worker-prism-fec';
              return undefined;
            },
          },
        },
      },
      build: {
        target: "es2022",
        rollupOptions: {
          output: {
            // Merge tiny sub-1 KB utility and component chunks into compatible shared chunks
            // to avoid per-chunk gzip overhead and service worker precache bloat.
            experimentalMinChunkSize: 1280,
            // React, react-dom, scheduler and vike-react go in one vendor chunk, so their hash stays
            // the same across app-only releases and returning visitors keep them cached (#1594).
            // Vike's own client runtime stays in the entry: its entry module imports the page list,
            // and putting the entry module in a manual chunk turns that chunk into the entry.
            manualChunks(id: string, { getModuleInfo }) {
              if (VENDOR_MODULE.test(id)) return 'vendor';
              if (ICON_MODULE.test(id)) {
                const info = getModuleInfo(id);
                if (LUCIDE_ICON_RUNTIME.test(id) || (info && info.importers.length > 1)) {
                  return 'icons';
                }
              }
              if (LAZY_GENERATOR_INTERACTION_MODULE.test(id)) return 'generator-interactions';
              return undefined;
            },
          },
        }
      },
      test: {
        globals: true,
        testTimeout: 15000,
        projects: [
          {
            extends: true,
            test: {
              name: 'unit-logic',
              environment: 'node',
              include: [
                'src/**/*.test.{ts,tsx}',
                'tests/**/*.test.{ts,tsx}',
              ],
              exclude: [
                '**/*.test.tsx',
                'src/hooks/**/*.test.ts',
                'src/utils/qrRenderer.test.ts',
                '**/node_modules/**',
                '**/dist/**',
                'e2e/**',
                // Reads the real build; runs after it with `pnpm run test:build` (#1609).
                'tests/build-output/**',
                // Tests of 5 s or more run with `pnpm run test:slow` (vitest.slow.config.ts, #1608).
                '**/*.slow.test.ts',
                // Agent worktrees are copies of the repository, not part of it.
                '.claude/**',
                // Modem kernels are built on demand only when VITE_OPTICAL_MODEM=true or in CI.
                ...(excludeModemUnitTests
                  ? [
                      'src/packages/optical-modem/tests/!(flag).test.ts',
                      'src/packages/optical-transfer/tests/colour.test.ts',
                      'tests/colourReceiver.test.ts',
                    ]
                  : []),
              ],
            },
          },
          {
            extends: true,
            test: {
              name: 'browser-ui',
              environment: 'jsdom',
              setupFiles: ['./vitest.setup.ts'],
              include: [
                '**/*.test.tsx',
                'src/hooks/**/*.test.ts',
                'src/utils/qrRenderer.test.ts',
              ],
              exclude: [
                '**/node_modules/**',
                '**/dist/**',
                'e2e/**',
                // Agent worktrees are copies of the repository, not part of it.
                '.claude/**',
                // Optical probe sender loads modem.wasm when started.
                ...(excludeModemUnitTests ? ['src/pages/dev-sandbox/optical-probe/Page.test.tsx'] : []),
              ],
            },
          },
        ],
        coverage: {
          reporter: ['text', 'json-summary', 'json'],
          reportOnFailure: true,
          // Floors set just under the measured totals; raise them as coverage improves,
          // never lower them to make a PR pass. Besides the global floors, each layer has
          // its own (a glob key), so well-covered logic cannot hide an untested component.
          // Measured by CI on main 2026-10-24 (nightly run 40072735509, commit d18c77e), as
          // lines / branches: all of src 92.1 / 82.8, logic 93.7 / 84.2, components 90.0 / 82.7,
          // hooks 92.8 / 77.0, pages 64.7 / 62.1; layouts (100.0 / 83.0) and context (100.0 / 93.4)
          // added when include expanded to all of src/**/*.{ts,tsx}. Each floor is about one point
          // under its measurement, rounded down to a half point (#1613). The floors live in a
          // JSON file so the CI coverage summary (scripts/ci/coverage_summary.js)
          // shows the same numbers, layer by layer, without parsing this config.
          // A CI shard (VITEST_SHARD_RUN) measures only its share of the tests, so the
          // floors are checked once, when the shards' reports are merged.
          thresholds: process.env.VITEST_SHARD_RUN === 'true' ? {} : { ...coverageThresholds },
          // Measure everything that ships under src/ by default so new directories cannot silently bypass coverage.
          include: [
            'src/**/*.{ts,tsx}',
          ],
          // Test fixtures under a tests/ folder and vitest bench files do not ship, so they are not measured.
          exclude: [
            '**/*.test.{ts,tsx}',
            '**/*.bench.ts',
            '**/tests/**',
            '**/*.d.ts',
          ],
        }
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, './src'),
        }
      }
    };
});
