import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const repoRoot = process.cwd();

// `run:` or `script:` as a mapping key, also as the first key of a list item (`- run: ...`).
const EXEC_KEY = /^(\s*)(-\s+)?(run|script)\s*:(.*)$/;
// A block scalar header: `|` or `>` with optional chomping (+/-) and indentation indicators.
const BLOCK_SCALAR = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?\s*(?:#.*)?$/;
// A pipeline feeding `tee` (single `|` or `|&`, never logical OR `||`).
const TEE_PIPE = /(?:^|[^|])\|&?\s*tee(?:\s|$|;|&&|\|\|)/;
// `set -o pipefail`, `set -euo pipefail`, `set -e -o pipefail`, etc.
const SET_PIPEFAIL = /(?:^|[;&])\s*set\s+(?:[-+][A-Za-z]+\s+)*-[A-Za-z]*o\s+pipefail\b/;
// `defaults.run.shell` enabling pipefail, e.g. `bash -euo pipefail {0}` or `bash -o pipefail {0}`.
const SHELL_PIPEFAIL = /(?:^|[\s'"])-[A-Za-z]*o\s+pipefail\b/;

interface ExecBlockLine {
  lineNumber: number;
  text: string;
  rawLine: string;
}

interface ExecBlock {
  key: 'run' | 'script';
  lines: ExecBlockLine[];
  defaultPipefail: boolean;
}

/**
 * Extracts `run:` and `script:` blocks from a GitHub Actions workflow or composite action YAML
 * file, tracking whether workflow-level or job-level `defaults.run.shell` enables `pipefail`.
 */
function extractExecBlocks(content: string): ExecBlock[] {
  const blocks: ExecBlock[] = [];
  const lines = content.split(/\r?\n/);

  let keyColumn = -1;
  let currentBlock: ExecBlock | null = null;

  let inJobs = false;
  let jobKeyIndent = -1;
  let defaultsIndent = -1;
  let defaultsRunIndent = -1;
  let workflowDefaultPipefail = false;
  let jobDefaultPipefail: boolean | undefined;

  const closeBlock = () => {
    if (currentBlock) {
      blocks.push(currentBlock);
      currentBlock = null;
    }
    keyColumn = -1;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    if (keyColumn >= 0) {
      if (trimmed.length === 0 || indent > keyColumn) {
        currentBlock?.lines.push({ lineNumber: i + 1, text: line, rawLine: line });
        continue;
      }
      closeBlock();
    }

    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    if (defaultsRunIndent >= 0 && indent <= defaultsRunIndent) defaultsRunIndent = -1;
    if (defaultsIndent >= 0 && indent <= defaultsIndent) defaultsIndent = -1;

    if (indent === 0) {
      inJobs = /^jobs\s*:/.test(trimmed);
      jobKeyIndent = -1;
      jobDefaultPipefail = undefined;
    } else if (inJobs) {
      if (jobKeyIndent < 0) {
        jobKeyIndent = indent;
      } else if (indent <= jobKeyIndent) {
        jobDefaultPipefail = undefined;
      }
    }

    if (defaultsRunIndent >= 0) {
      const shellMatch = trimmed.match(/^shell\s*:\s*(.*)$/);
      if (shellMatch) {
        const hasPipefail = SHELL_PIPEFAIL.test(shellMatch[1]);
        if (defaultsIndent === 0) {
          workflowDefaultPipefail = hasPipefail;
        } else {
          jobDefaultPipefail = hasPipefail;
        }
      }
      continue;
    }

    if (defaultsIndent >= 0 && /^run\s*:\s*(?:#.*)?$/.test(trimmed)) {
      defaultsRunIndent = indent;
      continue;
    }

    if (/^defaults\s*:\s*(?:#.*)?$/.test(trimmed)) {
      defaultsIndent = indent;
      continue;
    }

    const match = line.match(EXEC_KEY);
    if (!match) continue;
    const [, leading, dash = '', rawKey, rest] = match;
    const key = rawKey === 'run' ? 'run' : 'script';
    keyColumn = leading.length + dash.length;
    const value = rest.trim();

    currentBlock = {
      key,
      lines: [],
      defaultPipefail: jobDefaultPipefail ?? workflowDefaultPipefail,
    };

    if (!BLOCK_SCALAR.test(value) && value.length > 0) {
      currentBlock.lines.push({ lineNumber: i + 1, text: value, rawLine: line });
    }
  }

  closeBlock();
  return blocks;
}

/**
 * Returns `file:line: text` for every `${{ ... }}` inside a `run:` or `script:` value, whether the
 * value sits on the key line (plain, quoted or piped one-liner), in a literal or folded block, or in
 * a plain scalar continued on the following lines.
 */
function findInlineExpressions(content: string, file: string): string[] {
  const violations: string[] = [];
  for (const block of extractExecBlocks(content)) {
    for (const entry of block.lines) {
      if (entry.text.includes('${{')) {
        violations.push(`${file}:${entry.lineNumber}: ${entry.rawLine.trim()}`);
      }
    }
  }
  return violations;
}

/**
 * Returns `file:line: text` for every `run:` block line that pipes output into `tee` without
 * `pipefail` enabled earlier in the block or via `defaults.run.shell`.
 */
function findUnguardedTeePipelines(content: string, file: string): string[] {
  const violations: string[] = [];
  for (const block of extractExecBlocks(content)) {
    if (block.key !== 'run') continue;
    let hasPipefail = block.defaultPipefail;

    for (const entry of block.lines) {
      const trimmed = entry.text.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

      const pipefailMatch = trimmed.match(SET_PIPEFAIL);
      const teeMatch = trimmed.match(TEE_PIPE);

      if (pipefailMatch && (!teeMatch || (pipefailMatch.index ?? 0) < (teeMatch.index ?? 0))) {
        hasPipefail = true;
      }

      if (teeMatch && !hasPipefail) {
        violations.push(`${file}:${entry.lineNumber}: ${trimmed}`);
      }

      if (pipefailMatch && !hasPipefail) {
        hasPipefail = true;
      }
    }
  }
  return violations;
}

/** Workflow files plus composite actions (`.github/actions/<name>/action.yml`). */
function listAuditedFiles(): string[] {
  const workflowsDir = path.join(repoRoot, '.github/workflows');
  const actionsDir = path.join(repoRoot, '.github/actions');
  const files = fs
    .readdirSync(workflowsDir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => path.join(workflowsDir, f));
  if (fs.existsSync(actionsDir)) {
    for (const entry of fs.readdirSync(actionsDir, { recursive: true, encoding: 'utf8' })) {
      if (/(^|[\\/])action\.ya?ml$/.test(entry)) files.push(path.join(actionsDir, entry));
    }
  }
  return files.map((f) => path.relative(repoRoot, f).split(path.sep).join('/'));
}

describe('GitHub Actions Workflow Hardening Audit', () => {
  it('audits all workflow files and composite actions to ensure no inline ${{ }} expansions exist inside run or script execution blocks', () => {
    const files = listAuditedFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('.github/actions/setup/action.yml');

    const violations = files.flatMap((file) =>
      findInlineExpressions(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  it('audits all workflow files and composite actions to ensure tee pipelines enable pipefail', () => {
    const files = listAuditedFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('.github/workflows/scanner-bench.yml');

    const violations = files.flatMap((file) =>
      findUnguardedTeePipelines(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  describe('scanner', () => {
    const steps = (body: string) => `jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n${body}`;

    it.each([
      ['a list-item one-liner', '      - run: echo "${{ github.event.pull_request.title }}"\n'],
      ['a piped one-liner', '      - run: echo "${{ github.event.pull_request.title }}" | tee out.txt\n'],
      ['a folded block', '      - run: >-\n          echo "${{ github.event.pull_request.body }}"\n'],
      ['a literal block', '      - name: Echo\n        run: |\n          echo ok\n          echo "${{ github.head_ref }}"\n'],
      ['a block with an indentation indicator', '      - run: |2-\n          echo "${{ github.head_ref }}"\n'],
      ['a plain scalar continued on the next line', '      - run: echo first\n          "${{ github.head_ref }}"\n'],
      [
        'a github-script script block',
        '      - uses: actions/github-script@v7\n        with:\n          script: |\n            core.info("${{ github.head_ref }}")\n',
      ],
    ])('flags %s', (_label, body) => {
      expect(findInlineExpressions(steps(body), 'bad.yml')).toHaveLength(1);
    });

    it('flags the same shapes in a composite action', () => {
      const action = 'runs:\n  using: composite\n  steps:\n    - run: echo "${{ inputs.name }}"\n      shell: bash\n';
      expect(findInlineExpressions(action, 'action.yml')).toHaveLength(1);
    });

    it('accepts expressions passed through env, if and with', () => {
      const body = [
        '      - name: Safe',
        "        if: ${{ github.event_name == 'push' }}",
        '        env:',
        '          TITLE: ${{ github.event.pull_request.title }}',
        '        run: |',
        '          echo "$TITLE" | tee out.txt',
        '      - run: echo "$TITLE"',
        '        env:',
        '          TITLE: ${{ github.head_ref }}',
        '      - uses: actions/checkout@v4',
        '        with:',
        '          ref: ${{ github.head_ref }}',
        '',
      ].join('\n');
      expect(findInlineExpressions(steps(body), 'good.yml')).toEqual([]);
    });
  });

  describe('pipefail scanner', () => {
    const steps = (body: string) => `jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n${body}`;

    it('flags an unguarded tee pipeline in a multi-line run block', () => {
      const body = [
        '      - name: Benchmark',
        '        run: |',
        '          pnpm run bench:scanner | tee bench.txt',
        '',
      ].join('\n');
      expect(findUnguardedTeePipelines(steps(body), 'bad.yml')).toHaveLength(1);
    });

    it('flags an unguarded tee pipeline in a one-liner run block', () => {
      const body = '      - run: pnpm run bench:scanner | tee bench.txt\n';
      expect(findUnguardedTeePipelines(steps(body), 'bad.yml')).toHaveLength(1);
    });

    it('accepts a run block that enables set -euo pipefail before tee', () => {
      const body = [
        '      - name: Benchmark',
        '        run: |',
        '          set -euo pipefail',
        '          pnpm run bench:scanner | tee bench.txt',
        '',
      ].join('\n');
      expect(findUnguardedTeePipelines(steps(body), 'good.yml')).toEqual([]);
    });

    it('accepts a tee pipeline when workflow-level defaults.run.shell enables pipefail', () => {
      const workflow = [
        'defaults:',
        '  run:',
        '    shell: bash -euo pipefail {0}',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm run bench:scanner | tee bench.txt',
        '',
      ].join('\n');
      expect(findUnguardedTeePipelines(workflow, 'good.yml')).toEqual([]);
    });

    it('scopes job-level defaults.run.shell to that job only', () => {
      const workflow = [
        'jobs:',
        '  safe:',
        '    runs-on: ubuntu-latest',
        '    defaults:',
        '      run:',
        '        shell: bash -eo pipefail {0}',
        '    steps:',
        '      - run: pnpm run bench:scanner | tee bench.txt',
        '  unsafe:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm run bench:scanner | tee bench.txt',
        '',
      ].join('\n');
      const violations = findUnguardedTeePipelines(workflow, 'mixed.yml');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain(':12:');
    });

    it('does not flag non-tee pipes', () => {
      const body = [
        '      - name: Check',
        '        run: |',
        '          git config --list --show-origin | grep -Ei "extraheader|credential"',
        '',
      ].join('\n');
      expect(findUnguardedTeePipelines(steps(body), 'good.yml')).toEqual([]);
    });
  });
});
