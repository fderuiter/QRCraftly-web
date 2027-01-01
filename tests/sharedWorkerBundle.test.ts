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

import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InlineConfig, Plugin, ResolvedConfig, Rollup } from 'vite';

const mockBuild = vi.hoisted(() => vi.fn<(config: InlineConfig) => Promise<Rollup.RollupOutput>>());

vi.mock('vite', () => ({
  build: mockBuild,
}));

import { sharedWorkerBundle } from '../scripts/vite/sharedWorkerBundle';

interface TransformFixture {
  id: string;
  code: string;
}

function makeResolvedConfig(root: string, ssr = false): ResolvedConfig {
  return {
    root,
    base: '/',
    mode: 'production',
    define: {},
    resolve: { alias: [] },
    esbuild: {},
    build: {
      ssr,
      target: 'es2022',
      minify: 'esbuild',
      sourcemap: false,
      assetsInlineLimit: 4096,
    },
  } as unknown as ResolvedConfig;
}

function callHook<T extends (...args: never[]) => unknown>(hook: T | { handler: T } | undefined): T {
  if (!hook) {
    throw new Error('Expected plugin hook to be defined');
  }
  return typeof hook === 'function' ? hook : hook.handler;
}

function runTransformPass(plugin: Plugin, root: string, fixtures: readonly TransformFixture[]): Map<string, string> {
  const configResolved = callHook(plugin.configResolved);
  const buildStart = callHook(plugin.buildStart);
  const transform = callHook(plugin.transform);

  const clientContext = {
    environment: { config: { consumer: 'client' } },
  };

  configResolved.call(clientContext as never, makeResolvedConfig(root));
  buildStart.call(clientContext as never, {} as never);

  const outputs = new Map<string, string>();
  for (const fixture of fixtures) {
    const result = transform.call(clientContext as never, fixture.code, fixture.id);
    if (result && typeof result === 'object' && 'code' in result && typeof result.code === 'string') {
      outputs.set(path.relative(root, fixture.id).replace(/\\/g, '/'), result.code);
    }
  }
  return outputs;
}

function makeFixtures(root: string): TransformFixture[] {
  return [
    {
      id: path.join(root, 'src/packages/scannability/index.ts'),
      code: `export const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });`,
    },
    {
      id: path.join(root, 'src/packages/optical-scanner/index.ts'),
      code: `export const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });`,
    },
    {
      id: path.join(root, 'src/packages/qr-matrix/index.ts'),
      code: `export const w = new Worker(new URL('./worker-matrix.ts', import.meta.url), { type: 'module' });`,
    },
    {
      id: path.join(root, 'src/utils/imageResize.ts'),
      code: `export const w = new Worker(new URL('./imageResizeWorker.ts', import.meta.url), { type: 'module' });`,
    },
  ];
}

describe('sharedWorkerBundle determinism', () => {
  beforeEach(() => {
    mockBuild.mockReset();
  });

  it('produces identical placeholder tokens regardless of transform() call order', () => {
    const root = path.resolve('virtual-checkout-a');
    const forwardFixtures = makeFixtures(root);
    const reversedFixtures = [...forwardFixtures].reverse();

    const forwardOutputs = runTransformPass(sharedWorkerBundle(), root, forwardFixtures);
    const reversedOutputs = runTransformPass(sharedWorkerBundle(), root, reversedFixtures);

    expect(forwardOutputs.size).toBe(4);
    expect([...reversedOutputs.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(
      [...forwardOutputs.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );

    const tokens = new Set<string>();
    for (const code of forwardOutputs.values()) {
      const match = /__QRCRAFTLY_SHARED_WORKER_[0-9a-f]{16}__/.exec(code);
      expect(match).not.toBeNull();
      if (match) tokens.add(match[0]);
    }
    expect(tokens.size).toBe(4);
  });

  it('produces identical placeholder tokens across different checkout root directories', () => {
    const githubRoot = path.resolve('virtual-runner-github-actions');
    const cloudflareRoot = path.resolve('virtual-runner-cloudflare-workers');

    const githubOutputs = runTransformPass(sharedWorkerBundle(), githubRoot, makeFixtures(githubRoot));
    const cloudflareOutputs = runTransformPass(sharedWorkerBundle(), cloudflareRoot, makeFixtures(cloudflareRoot));

    expect(githubOutputs).toEqual(cloudflareOutputs);
  });

  it('passes deterministically sorted relative-POSIX inputs to nested Rollup and emits assets in sorted order', async () => {
    const root = path.resolve('virtual-checkout-sorted');
    const forwardFixtures = makeFixtures(root);
    const reversedFixtures = [...forwardFixtures].reverse();

    const runBuildAndCapture = async (fixtures: readonly TransformFixture[]) => {
      const plugin = sharedWorkerBundle();
      const transformed = runTransformPass(plugin, root, fixtures);

      const emittedFiles: string[] = [];
      let capturedInput: string[] = [];

      mockBuild.mockImplementationOnce(async (config) => {
        const input = config.build?.rollupOptions?.input;
        capturedInput = Array.isArray(input) ? input.map(String) : [];

        // Return chunks and assets in intentionally reversed order to verify emitFile sorting.
        const outputItems: Rollup.RollupOutput['output'] = [
          {
            type: 'asset',
            fileName: 'assets/static/z-module.11111111.wasm',
            names: ['z-module.wasm'],
            originalFileNames: [],
            source: new Uint8Array([1, 2, 3]),
            needsCodeReference: false,
          } as unknown as Rollup.OutputAsset,
          ...capturedInput
            .slice()
            .reverse()
            .map(
              (entryPath, idx) =>
                ({
                  type: 'chunk',
                  isEntry: true,
                  facadeModuleId: entryPath,
                  fileName: `assets/${path.basename(entryPath, path.extname(entryPath))}-hash${idx}.js`,
                  code: `/* worker ${idx} */`,
                }) as unknown as Rollup.OutputChunk,
            ),
          {
            type: 'asset',
            fileName: 'assets/static/a-module.22222222.wasm',
            names: ['a-module.wasm'],
            originalFileNames: [],
            source: new Uint8Array([4, 5, 6]),
            needsCodeReference: false,
          } as unknown as Rollup.OutputAsset,
        ];

        return { output: outputItems };
      });

      const clientSource = [...transformed.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, code]) => code)
        .join('\n');

      const bundle: Rollup.OutputBundle = {
        'assets/chunks/client-b.js': {
          type: 'chunk',
          fileName: 'assets/chunks/client-b.js',
          code: clientSource,
        } as unknown as Rollup.OutputChunk,
        'assets/chunks/client-a.js': {
          type: 'chunk',
          fileName: 'assets/chunks/client-a.js',
          code: clientSource.replaceAll('"', "'"),
        } as unknown as Rollup.OutputChunk,
      };

      const generateBundle = callHook(plugin.generateBundle);
      const context = {
        environment: { config: { consumer: 'client' } },
        emitFile: (file: { fileName?: string }) => {
          if (file.fileName) emittedFiles.push(file.fileName);
          return 'ref';
        },
        error: (message: string) => {
          throw new Error(message);
        },
      };

      await generateBundle.call(context as never, {} as never, bundle, false);

      return {
        capturedRelativeInputs: capturedInput.map((entry) => path.relative(root, entry).replace(/\\/g, '/')),
        emittedFiles,
        clientChunkA: (bundle['assets/chunks/client-a.js'] as Rollup.OutputChunk).code,
        clientChunkB: (bundle['assets/chunks/client-b.js'] as Rollup.OutputChunk).code,
      };
    };

    const forwardResult = await runBuildAndCapture(forwardFixtures);
    const reversedResult = await runBuildAndCapture(reversedFixtures);

    const expectedRelativeOrder = [
      'src/packages/optical-scanner/worker.ts',
      'src/packages/qr-matrix/worker-matrix.ts',
      'src/packages/scannability/worker.ts',
      'src/utils/imageResizeWorker.ts',
    ];

    expect(forwardResult.capturedRelativeInputs).toEqual(expectedRelativeOrder);
    expect(reversedResult.capturedRelativeInputs).toEqual(expectedRelativeOrder);

    const sortedEmitted = [...forwardResult.emittedFiles].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(forwardResult.emittedFiles).toEqual(sortedEmitted);
    expect(reversedResult.emittedFiles).toEqual(forwardResult.emittedFiles);

    expect(reversedResult.clientChunkA).toEqual(forwardResult.clientChunkA);
    expect(reversedResult.clientChunkB).toEqual(forwardResult.clientChunkB);
    expect(forwardResult.clientChunkA).not.toContain('__QRCRAFTLY_SHARED_WORKER_');
    expect(forwardResult.clientChunkB).not.toContain('__QRCRAFTLY_SHARED_WORKER_');
    expect(forwardResult.clientChunkB).toContain('new URL("/assets/');
  });

  it('skips SSR and non-client builds without transforming worker URLs', () => {
    const root = path.resolve('virtual-checkout-ssr');
    const plugin = sharedWorkerBundle();
    const configResolved = callHook(plugin.configResolved);
    const transform = callHook(plugin.transform);

    const ssrContext = { environment: { config: { consumer: 'server' } } };
    configResolved.call(ssrContext as never, makeResolvedConfig(root, true));

    const fixture = makeFixtures(root)[0];
    expect(transform.call(ssrContext as never, fixture.code, fixture.id)).toBeNull();
  });
});
