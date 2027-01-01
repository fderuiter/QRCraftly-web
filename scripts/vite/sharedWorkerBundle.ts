/*
    QRCraftly
    Copyright (C) 2026 fderuiter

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

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build, type Plugin, type PluginOption, type ResolvedConfig, type Rollup } from 'vite';

/** Options for {@link sharedWorkerBundle}. */
export interface SharedWorkerBundleOptions {
  /** Factory returning Vite plugins to attach to the unified worker Rollup build. */
  workerPlugins?: () => PluginOption[];
}

/**
 * Matches `new Worker(new URL('./...', import.meta.url), { type: 'module' })` call sites so the
 * plugin can collect all ES module workers and bundle them in one shared Rollup pass.
 */
const ES_WORKER_RE =
  /\bnew\s+Worker\(\s*(new\s+URL\(\s*(?:'([^']+)'|"([^"]+)")\s*,\s*import\.meta\.url\s*\))\s*,\s*\{\s*type\s*:\s*(?:'module'|"module")\s*,?\s*\}\s*\)/g;

/**
 * Locale-independent lexicographical comparator matching `LC_ALL=C sort`.
 * @param a - First string.
 * @param b - Second string.
 * @returns Negative if `a < b`, positive if `a > b`, zero if equal.
 */
const compareLex = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Converts a path to POSIX forward slashes for platform-invariant map keys and Rollup file names.
 * @param value - File path or Rollup file name.
 * @returns Path using `/` separators.
 */
const toPosix = (value: string): string => value.replace(/\\/g, '/');

/**
 * Resolves a file path to its real native path when it exists on disk, or an absolute path
 * otherwise, so symlinks do not cause path mismatches.
 * @param filePath - File path to normalize.
 * @returns Native canonical file path.
 */
const canonicalFsPath = (filePath: string): string =>
  fs.existsSync(filePath) ? fs.realpathSync(filePath) : path.resolve(filePath);

/**
 * Resolves a file path to its canonical POSIX form so Rollup facade module IDs match collected
 * worker entry paths regardless of symlinks or OS path separators.
 * @param filePath - Absolute file path.
 * @returns Canonical POSIX path.
 */
const canonicalPath = (filePath: string): string => toPosix(canonicalFsPath(filePath));

/**
 * Computes a project-root-relative POSIX path so different checkout directories (e.g. GitHub
 * Actions vs Cloudflare Workers Builds) produce identical keys and hashes.
 * @param filePath - Absolute worker entry path.
 * @param rootDir - Resolved Vite project root directory.
 * @returns Relative POSIX path from `rootDir`.
 */
const toRelativePosixPath = (filePath: string, rootDir: string): string =>
  toPosix(path.relative(canonicalFsPath(rootDir), canonicalFsPath(filePath)));

/**
 * Derives a deterministic placeholder token from a worker entry's project-root-relative POSIX
 * path so token values never depend on async `transform()` call order or checkout location.
 * @param relativePosixPath - Project-root-relative POSIX path of the worker entry.
 * @returns Deterministic placeholder token string.
 */
const workerPlaceholderToken = (relativePosixPath: string): string => {
  const digest = crypto.createHash('sha256').update(relativePosixPath).digest('hex').slice(0, 16);
  return `__QRCRAFTLY_SHARED_WORKER_${digest}__`;
};

/**
 * Shared warm-worker modules consolidated into a single `worker-shared` chunk so warm workers
 * (`worker-matrix`, scannability `worker`) import one shared chunk on startup instead of four
 * small chunks (`bytes`, `encoder`, `reader`, `url`). Heavy file-transfer modules (`session`,
 * `prism-fec`, `fountain-bcur`) and `worker-maze` remain outside `worker-shared` so
 * `GENERATOR_WARM_ASSETS` never pulls in non-warm transfer code.
 */
const WARM_WORKER_SHARED_MODULE_RE =
  /\/src\/packages\/(?:wasm-runtime\/|qr-matrix\/(?:lib\/)?encoder(?:\.ts)?$|qr-decode\/|core\/(?:lib\/(?:bytes|color|mulberry32)|ecc|encoding|math|security|types|url)(?:\.ts)?$)/;

/**
 * Worker-safe replacement for Vite's DOM modulepreload helper so dynamic imports inside ES workers
 * (such as BC-UR in `worker-slice`) never emit `document` or `window` references.
 */
const WORKER_PRELOAD_HELPER_ID = '\0vite/preload-helper.js';

const workerNoDomPreload = (): Plugin => ({
  name: 'qrcraftly:worker-no-dom-preload',
  enforce: 'pre',
  resolveId(id) {
    return id === WORKER_PRELOAD_HELPER_ID ? id : undefined;
  },
  load(id) {
    return id === WORKER_PRELOAD_HELPER_ID ? 'export const __vitePreload = (baseModule) => baseModule();' : undefined;
  },
});

interface WorkerEntryRecord {
  relativePath: string;
  token: string;
}

/**
 * Build-only Vite plugin that compiles all ES module worker entries referenced by the client build
 * in a single multi-entry Rollup pass. This lets Rollup share common worker chunks across workers
 * with one content hash per chunk instead of Vite's default isolated per-worker sub-builds.
 *
 * Skips SSR builds (`config.build.ssr` or non-client environments) and rewrites each client worker
 * URL to `new URL("/assets/...", import.meta.url)` so `scripts/generate_sw.js` still detects core
 * workers.
 * @param options - Optional worker plugin factory (e.g. `licenses.workerPlugin()`).
 * @returns Build-only Vite plugin.
 */
export function sharedWorkerBundle(options: SharedWorkerBundleOptions = {}): Plugin {
  let resolvedConfig: ResolvedConfig | null = null;
  let isSsr = false;
  const workerEntries = new Map<string, WorkerEntryRecord>();

  const isClientBuild = (consumer?: string): boolean => {
    if (isSsr) return false;
    if (consumer && consumer !== 'client') return false;
    return true;
  };

  return {
    name: 'qrcraftly:shared-worker-bundle',
    apply: 'build',
    enforce: 'pre',
    configResolved(config) {
      resolvedConfig = config;
      isSsr = Boolean(config.build.ssr);
    },
    buildStart() {
      if (!isClientBuild(this.environment?.config.consumer)) return;
      workerEntries.clear();
    },
    transform(code, id) {
      if (!isClientBuild(this.environment?.config.consumer)) return null;
      if (id.startsWith('\0')) return null;
      if (!code.includes('new Worker') || !code.includes('import.meta.url')) return null;

      const cleanId = id.split('?')[0];
      const rootDir = resolvedConfig?.root ?? process.cwd();
      let changed = false;

      const transformed = code.replace(
        ES_WORKER_RE,
        (fullMatch: string, urlExpr: string, singleSpec?: string, doubleSpec?: string) => {
          const specifier = singleSpec ?? doubleSpec;
          if (!specifier || !specifier.startsWith('.')) return fullMatch;

          const resolvedFsPath = canonicalFsPath(path.resolve(path.dirname(cleanId), specifier));
          const resolved = toPosix(resolvedFsPath);
          let entry = workerEntries.get(resolved);
          if (!entry) {
            const relativePath = toRelativePosixPath(resolvedFsPath, rootDir);
            entry = {
              relativePath,
              token: workerPlaceholderToken(relativePath),
            };
            workerEntries.set(resolved, entry);
          }
          changed = true;
          return fullMatch.replace(urlExpr, JSON.stringify(entry.token));
        },
      );

      return changed ? { code: transformed, map: null } : null;
    },
    async generateBundle(_outputOptions, bundle) {
      if (!isClientBuild(this.environment?.config.consumer) || !resolvedConfig || workerEntries.size === 0) {
        return;
      }

      const sortedEntries = [...workerEntries.entries()].sort(
        ([entryPathA, a], [entryPathB, b]) => compareLex(a.relativePath, b.relativePath) || compareLex(entryPathA, entryPathB),
      );
      const entryPaths = sortedEntries.map(([entryPath]) => entryPath);
      const buildResult = await build({
        configFile: false,
        root: resolvedConfig.root,
        base: resolvedConfig.base,
        mode: resolvedConfig.mode,
        logLevel: 'silent',
        define: resolvedConfig.define,
        resolve: {
          alias: resolvedConfig.resolve.alias,
        },
        esbuild: resolvedConfig.esbuild,
        plugins: [workerNoDomPreload(), ...(options.workerPlugins ? options.workerPlugins() : [])],
        build: {
          write: false,
          emptyOutDir: false,
          modulePreload: false,
          target: resolvedConfig.build.target,
          minify: resolvedConfig.build.minify,
          sourcemap: resolvedConfig.build.sourcemap,
          assetsInlineLimit: resolvedConfig.build.assetsInlineLimit,
          rollupOptions: {
            input: entryPaths,
            output: {
              format: 'es',
              entryFileNames: (chunkInfo) => {
                const baseName = chunkInfo.facadeModuleId
                  ? path.basename(chunkInfo.facadeModuleId, path.extname(chunkInfo.facadeModuleId))
                  : chunkInfo.name;
                return `assets/${baseName}-[hash].js`;
              },
              chunkFileNames: 'assets/chunks/[name].[hash].js',
              assetFileNames: 'assets/static/[name].[hash][extname]',
              experimentalMinChunkSize: 2048,
              manualChunks(id) {
                const cleanId = toPosix(id.split('?')[0]);
                if (WARM_WORKER_SHARED_MODULE_RE.test(cleanId)) {
                  return 'worker-shared';
                }
                return undefined;
              },
            },
          },
        },
      });

      const outputs: Rollup.RollupOutput[] = Array.isArray(buildResult)
        ? buildResult
        : 'output' in buildResult
          ? [buildResult]
          : [];

      const emittedItems = outputs
        .flatMap((output) =>
          output.output.map((item) => ({
            fileName: toPosix(item.fileName),
            item,
          })),
        )
        .sort((a, b) => compareLex(a.fileName, b.fileName));

      const emittedEntryByPath = new Map<string, string>();
      for (const { fileName, item } of emittedItems) {
        if (item.type === 'chunk') {
          if (item.isEntry && item.facadeModuleId) {
            emittedEntryByPath.set(canonicalPath(item.facadeModuleId), fileName);
          }
          if (!(fileName in bundle)) {
            this.emitFile({ type: 'asset', fileName, source: item.code });
          }
        } else if (!(fileName in bundle)) {
          this.emitFile({ type: 'asset', fileName, source: item.source });
        }
      }

      const tokenReplacements: Array<[string, string]> = [];
      for (const [entryPath, { token }] of sortedEntries) {
        const emittedFile = emittedEntryByPath.get(entryPath);
        if (!emittedFile) {
          this.error(`[shared-worker-bundle] Missing emitted worker entry for ${entryPath}`);
        }
        tokenReplacements.push([token, `new URL(${JSON.stringify(`/${emittedFile}`)},import.meta.url)`]);
      }

      const sortedBundleEntries = Object.entries(bundle).sort(([fileA], [fileB]) =>
        compareLex(toPosix(fileA), toPosix(fileB)),
      );
      for (const [, item] of sortedBundleEntries) {
        if (item.type !== 'chunk') continue;
        let code = item.code;
        let modified = false;
        for (const [token, replacement] of tokenReplacements) {
          const doubleQuoted = `"${token}"`;
          const singleQuoted = `'${token}'`;
          if (code.includes(doubleQuoted)) {
            code = code.replaceAll(doubleQuoted, replacement);
            modified = true;
          }
          if (code.includes(singleQuoted)) {
            code = code.replaceAll(singleQuoted, replacement);
            modified = true;
          }
        }
        if (modified) {
          item.code = code;
        }
      }
    },
  };
}
