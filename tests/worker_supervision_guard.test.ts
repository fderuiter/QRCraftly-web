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

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/**
 * Static supervision guard for production Web Workers in `src/`.
 *
 * Ensures every production `new Worker(` / `new SharedWorker(` site routes through
 * `@/packages/core/worker` supervision and that no production file outside
 * `src/packages/core/worker.ts` assigns raw `.onmessage`, `.onerror`, or `.onmessageerror`
 * handlers on worker instances.
 */

const CORE_WORKER_MODULE = '@/packages/core/worker';
const CORE_WORKER_FILE = 'src/packages/core/worker.ts';

/**
 * Pure worker factory files that keep Vite's literal `new Worker(new URL(...))` separate
 * from their `@/packages/core/worker` supervisor consumers.
 */
const PURE_WORKER_FACTORY_CONSUMERS: Record<string, string[]> = {
  'src/packages/optical-transfer/lib/receiver/media.ts': [
    'src/packages/optical-transfer/lib/receiver/useReassemblyWorker.ts',
    'src/packages/optical-transfer/lib/receiver/tileReader.ts',
  ],
  'src/packages/optical-transfer/lib/sender/workers.ts': [
    'src/packages/optical-transfer/lib/sender/useSliceWorker.ts',
  ],
  'src/packages/qr-matrix/lib/workerFactory.ts': ['src/components/QRCanvas.tsx'],
  'src/packages/qr-matrix/lib/mazeWorkerFactory.ts': ['src/components/qr-canvas/useMazeData.ts'],
};

/** Non-worker DOM targets whose `.onerror` assignment is unrelated to Web Workers. */
const NON_WORKER_ERROR_TARGETS = new Set(['img', 'image', 'reader']);

const RAW_WORKER_HANDLER_PROPS = new Set(['onmessage', 'onerror', 'onmessageerror']);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' || entry.name === '__tests__' ? [] : sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function importsCoreWorker(text: string): boolean {
  return /from\s+['"]@\/packages\/core\/worker['"]/.test(text);
}

/**
 * Finds raw `.onmessage =`, `.onerror =`, or `.onmessageerror =` assignments on worker handles
 * in a TypeScript/TSX source file using the TypeScript AST (ignoring comments and string literals,
 * allowing `self.onmessage =` inside worker threads and `img`/`image`/`reader` `.onerror =`).
 */
function findRawWorkerHandlerAssignments(file: string, text: string): Array<{ file: string; line: number; target: string; prop: string }> {
  const scriptKind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind);
  const violations: Array<{ file: string; line: number; target: string; prop: string }> = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left)
    ) {
      const prop = node.left.name.text;
      if (RAW_WORKER_HANDLER_PROPS.has(prop)) {
        const target = node.left.expression.getText(sourceFile);
        const isWorkerGlobalSelf = target === 'self';
        const isDomNonWorkerError = prop === 'onerror' && NON_WORKER_ERROR_TARGETS.has(target);
        if (!isWorkerGlobalSelf && !isDomNonWorkerError) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          violations.push({ file, line: line + 1, target, prop });
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

describe('worker supervision guard', () => {
  const root = process.cwd();
  const files = sourceFiles(path.join(root, 'src')).map((full) => ({
    file: path.relative(root, full).split(path.sep).join('/'),
    text: fs.readFileSync(full, 'utf8'),
  }));
  const byFile = new Map(files.map((entry) => [entry.file, entry.text]));

  it('routes every production Worker factory through @/packages/core/worker supervision', () => {
    const workerFiles = files.filter(({ text }) => /\bnew\s+(?:Shared)?Worker\s*\(/.test(text));
    expect(workerFiles.length).toBeGreaterThan(0);

    const unsupervised: string[] = [];
    for (const { file, text } of workerFiles) {
      if (importsCoreWorker(text)) continue;
      const consumers = PURE_WORKER_FACTORY_CONSUMERS[file];
      if (!consumers || consumers.length === 0) {
        unsupervised.push(file);
        continue;
      }
      for (const consumer of consumers) {
        const consumerText = byFile.get(consumer);
        if (!consumerText || !importsCoreWorker(consumerText)) {
          unsupervised.push(`${file} -> ${consumer} (missing ${CORE_WORKER_MODULE})`);
        }
      }
    }

    expect(unsupervised).toEqual([]);
  });

  it('forbids raw .onmessage, .onerror, and .onmessageerror assignments on workers outside src/packages/core/worker.ts', () => {
    const violations = files
      .filter(({ file }) => file !== CORE_WORKER_FILE)
      .flatMap(({ file, text }) => findRawWorkerHandlerAssignments(file, text));

    expect(violations).toEqual([]);
  });

  it('detects raw worker handler assignments while ignoring worker self and DOM image/reader errors', () => {
    const bad = findRawWorkerHandlerAssignments(
      'src/example.ts',
      [
        'worker.onmessage = () => {};',
        'worker.onerror = () => {};',
        'worker.onmessageerror = () => {};',
        'self.onmessage = () => {};',
        'img.onerror = () => {};',
        'reader.onerror = () => {};',
        'const doc = `worker.onmessage = () => {}`;',
      ].join('\n'),
    );
    expect(bad).toEqual([
      { file: 'src/example.ts', line: 1, target: 'worker', prop: 'onmessage' },
      { file: 'src/example.ts', line: 2, target: 'worker', prop: 'onerror' },
      { file: 'src/example.ts', line: 3, target: 'worker', prop: 'onmessageerror' },
    ]);
  });
});
