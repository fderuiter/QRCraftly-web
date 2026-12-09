import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const repoRoot = process.cwd();

// `run:` or `script:` as a mapping key, also as the first key of a list item (`- run: ...`).
const EXEC_KEY = /^(\s*)(-\s+)?(run|script)\s*:(.*)$/;
// A block scalar header: `|` or `>` with optional chomping (+/-) and indentation indicators.
const BLOCK_SCALAR = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?\s*(?:#.*)?$/;
// Pipe (`|` or `|&`, but not logical OR `||`) into `tee`.
const TEE_PIPE = /(?<!\|)\|&?\s*(?:sudo\s+)?tee(?:\s|$)/;
// Shell `set` enabling `pipefail` (e.g. `set -o pipefail`, `set -euo pipefail`, `set -e -o pipefail`).
const SET_PIPEFAIL = /\bset\b[^#\n]*-[a-zA-Z]*o\s+pipefail\b/;
// `defaults.run.shell` enabling `pipefail` (e.g. `bash -euo pipefail {0}`).
const SHELL_PIPEFAIL = /(?:^|\s)-[a-zA-Z]*o\s+pipefail\b/;

interface ExecBlockLine {
  lineNumber: number;
  text: string;
  raw: string;
}

interface ExecBlock {
  key: 'run' | 'script';
  jobIndex: number;
  lines: ExecBlockLine[];
}

interface ParsedWorkflow {
  blocks: ExecBlock[];
  workflowDefaultsPipefail: boolean;
  jobDefaultsPipefail: Set<number>;
}

/**
 * Extracts every `run:` and `script:` block along with workflow- and job-level `defaults.run.shell`
 * pipefail settings.
 */
function parseWorkflowExecBlocks(content: string): ParsedWorkflow {
  const blocks: ExecBlock[] = [];
  const jobDefaultsPipefail = new Set<number>();
  let workflowDefaultsPipefail = false;

  const lines = content.split(/\r?\n/);
  // Column of the open run:/script: key; lines indented deeper belong to its value.
  let keyColumn = -1;
  let currentBlock: ExecBlock | null = null;

  let inJobs = false;
  let jobIndent = -1;
  let currentJobIndex = -1;

  let defaultsIndent = -1;
  let defaultsRunIndent = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    if (keyColumn >= 0 && currentBlock) {
      if (trimmed.length === 0 || indent > keyColumn) {
        currentBlock.lines.push({ lineNumber: i + 1, text: line, raw: trimmed });
        continue;
      }
      keyColumn = -1;
      currentBlock = null;
    }

    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    if (defaultsIndent >= 0) {
      if (indent <= defaultsIndent) {
        defaultsIndent = -1;
        defaultsRunIndent = -1;
      } else {
        if (defaultsRunIndent >= 0 && indent <= defaultsRunIndent) {
          defaultsRunIndent = -1;
        }
        if (defaultsRunIndent >= 0) {
          const shellMatch = trimmed.match(/^shell\s*:\s*(.*)$/);
          if (shellMatch) {
            const shellValue = shellMatch[1].replace(/\s+#.*$/, '').replace(/^['"]|['"]$/g, '');
            if (SHELL_PIPEFAIL.test(shellValue)) {
              if (defaultsIndent === 0) {
                workflowDefaultsPipefail = true;
              } else if (currentJobIndex >= 0) {
                jobDefaultsPipefail.add(currentJobIndex);
              }
            }
          }
        } else if (/^run\s*:\s*(?:#.*)?$/.test(trimmed)) {
          defaultsRunIndent = indent;
        }
        continue;
      }
    }

    if (indent === 0) {
      if (/^jobs\s*:\s*(?:#.*)?$/.test(trimmed)) {
        inJobs = true;
        jobIndent = -1;
        currentJobIndex = -1;
        continue;
      }
      inJobs = false;
      jobIndent = -1;
      currentJobIndex = -1;
    } else if (inJobs) {
      if (jobIndent < 0) {
        jobIndent = indent;
        currentJobIndex = 0;
      } else if (indent === jobIndent) {
        currentJobIndex += 1;
      }
    }

    if (/^defaults\s*:\s*(?:#.*)?$/.test(trimmed)) {
      defaultsIndent = indent;
      defaultsRunIndent = -1;
      continue;
    }

    const match = line.match(EXEC_KEY);
    if (!match) continue;
    const [, leading, dash = '', key, rest] = match;
    keyColumn = leading.length + dash.length;
    const value = rest.trim();
    currentBlock = {
      key: key === 'script' ? 'script' : 'run',
      jobIndex: currentJobIndex,
      lines: [],
    };
    blocks.push(currentBlock);
    if (!BLOCK_SCALAR.test(value) && value.length > 0) {
      currentBlock.lines.push({ lineNumber: i + 1, text: value, raw: trimmed });
    }
  }

  return { blocks, workflowDefaultsPipefail, jobDefaultsPipefail };
}

/**
 * Returns `file:line: text` for every `${{ ... }}` inside a `run:` or `script:` value, whether the
 * value sits on the key line (plain, quoted or piped one-liner), in a literal or folded block, or in
 * a plain scalar continued on the following lines.
 */
function findInlineExpressions(content: string, file: string): string[] {
  const { blocks } = parseWorkflowExecBlocks(content);
  const violations: string[] = [];

  for (const block of blocks) {
    for (const entry of block.lines) {
      if (entry.text.includes('${{')) {
        violations.push(`${file}:${entry.lineNumber}: ${entry.raw}`);
      }
    }
  }

  return violations;
}

/**
 * Returns `file:line: text` for every `| tee` pipeline inside a `run:` block that does not enable
 * `pipefail` either earlier in that `run:` block or in workflow/job `defaults.run.shell`.
 */
function findUnguardedTeePipelines(content: string, file: string): string[] {
  const { blocks, workflowDefaultsPipefail, jobDefaultsPipefail } = parseWorkflowExecBlocks(content);
  const violations: string[] = [];

  for (const block of blocks) {
    if (block.key !== 'run') continue;
    if (workflowDefaultsPipefail || jobDefaultsPipefail.has(block.jobIndex)) continue;

    let pipefailEnabled = false;
    for (const entry of block.lines) {
      const trimmed = entry.text.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

      const teeMatch = TEE_PIPE.exec(trimmed);
      if (teeMatch) {
        const beforeTee = trimmed.slice(0, teeMatch.index);
        if (!pipefailEnabled && !SET_PIPEFAIL.test(beforeTee)) {
          violations.push(`${file}:${entry.lineNumber}: ${entry.raw}`);
        }
      }

      if (SET_PIPEFAIL.test(trimmed)) {
        pipefailEnabled = true;
      }
    }
  }

  return violations;
}

/** Strips a trailing YAML comment (`# ...`) outside single or double quotes. */
function stripYamlComment(raw: string): string {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trim();
    }
  }
  return raw.trim();
}

/** Strips matching single or double quotes around a scalar value. */
function unquoteScalar(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

const READ_ONLY_SCOPES = new Set(['read', 'none']);

/**
 * Verifies a workflow file declares top-level `permissions:` with read-only scopes only (no `write`
 * or `write-all`). Job-level `permissions:` blocks are intentionally ignored.
 */
function findTopLevelPermissionViolations(content: string, file: string): string[] {
  const lines = content.split(/\r?\n/);
  const violations: string[] = [];
  let foundTopLevelPermissions = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^permissions\s*:(.*)$/);
    if (!match) continue;

    foundTopLevelPermissions = true;
    const inlineValue = stripYamlComment(match[1]);

    if (inlineValue.length > 0) {
      if (inlineValue === 'read-all' || inlineValue === '{}') continue;
      if (inlineValue.startsWith('{') && inlineValue.endsWith('}')) {
        const inner = inlineValue.slice(1, -1).trim();
        if (inner.length === 0) continue;
        for (const entry of inner.split(',')) {
          const kv = entry.match(/^\s*([a-z0-9-]+)\s*:\s*(.+?)\s*$/i);
          if (!kv) {
            violations.push(`${file}:${i + 1}: unparseable top-level permissions entry "${entry.trim()}"`);
            continue;
          }
          const scope = kv[1];
          const access = unquoteScalar(kv[2]).toLowerCase();
          if (!READ_ONLY_SCOPES.has(access)) {
            violations.push(`${file}:${i + 1}: top-level permission "${scope}: ${access}" must be read-only`);
          }
        }
        continue;
      }
      violations.push(`${file}:${i + 1}: top-level permissions "${unquoteScalar(inlineValue)}" must be read-only`);
      continue;
    }

    let entries = 0;
    for (let j = i + 1; j < lines.length; j++) {
      const sub = lines[j];
      const trimmed = sub.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
      const indent = sub.length - sub.trimStart().length;
      if (indent === 0) {
        i = j - 1;
        break;
      }
      entries++;
      const kv = stripYamlComment(trimmed).match(/^([a-z0-9-]+)\s*:\s*(.+)$/i);
      if (!kv) {
        violations.push(`${file}:${j + 1}: unparseable top-level permission "${trimmed}"`);
        continue;
      }
      const scope = kv[1];
      const access = unquoteScalar(kv[2]).toLowerCase();
      if (!READ_ONLY_SCOPES.has(access)) {
        violations.push(`${file}:${j + 1}: top-level permission "${scope}: ${access}" must be read-only`);
      }
      if (j === lines.length - 1) i = j;
    }

    if (entries === 0) {
      violations.push(`${file}:${i + 1}: top-level permissions: block must declare read-only scopes or {}`);
    }
  }

  if (!foundTopLevelPermissions) {
    violations.push(`${file}: missing top-level permissions: declaration`);
  }

  return violations;
}

/**
 * Returns `file:line: ...` for every `actions/checkout` step that omits `persist-credentials: false`
 * in its `with:` mapping.
 */
function findUnprotectedCheckouts(content: string, file: string): string[] {
  const lines = content.split(/\r?\n/);
  const violations: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const startMatch = lines[i].match(/^(\s*)-(?:\s+(.*))?$/);
    if (!startMatch) continue;

    const dashIndent = startMatch[1].length;
    const stepLines: { lineNum: number; indent: number; text: string }[] = [];

    const firstRest = startMatch[2] ?? '';
    if (firstRest.trim().length > 0 && !firstRest.trim().startsWith('#')) {
      const firstKeyIndent = lines[i].indexOf(firstRest);
      stepLines.push({ lineNum: i + 1, indent: firstKeyIndent, text: firstRest.trim() });
    }

    let j = i + 1;
    for (; j < lines.length; j++) {
      const sub = lines[j];
      const trimmed = sub.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
      const indent = sub.length - sub.trimStart().length;
      if (indent <= dashIndent) break;
      stepLines.push({ lineNum: j + 1, indent, text: trimmed });
    }
    i = j - 1;

    if (stepLines.length === 0) continue;
    const stepKeyIndent = Math.min(...stepLines.map((l) => l.indent));

    let checkoutLine: number | null = null;
    let hasPersistFalse = false;

    for (let k = 0; k < stepLines.length; k++) {
      const entry = stepLines[k];
      if (entry.indent !== stepKeyIndent) continue;

      const usesMatch = entry.text.match(/^uses\s*:\s*(.+)$/);
      if (usesMatch) {
        const actionRef = unquoteScalar(stripYamlComment(usesMatch[1]));
        if (/^actions\/checkout(?:@|$)/.test(actionRef)) {
          checkoutLine = entry.lineNum;
        }
        continue;
      }

      const withMatch = entry.text.match(/^with\s*:(.*)$/);
      if (withMatch) {
        const inlineWith = stripYamlComment(withMatch[1]);
        if (inlineWith.startsWith('{') && inlineWith.endsWith('}')) {
          const inner = inlineWith.slice(1, -1);
          for (const part of inner.split(',')) {
            const kv = part.match(/^\s*persist-credentials\s*:\s*(.+?)\s*$/);
            if (kv && unquoteScalar(kv[1]).toLowerCase() === 'false') {
              hasPersistFalse = true;
            }
          }
          continue;
        }

        for (let m = k + 1; m < stepLines.length; m++) {
          const sub = stepLines[m];
          if (sub.indent <= stepKeyIndent) break;
          const persistMatch = stripYamlComment(sub.text).match(/^persist-credentials\s*:\s*(.+)$/);
          if (persistMatch && unquoteScalar(persistMatch[1]).toLowerCase() === 'false') {
            hasPersistFalse = true;
          }
        }
      }
    }

    if (checkoutLine !== null && !hasPersistFalse) {
      violations.push(`${file}:${checkoutLine}: actions/checkout must set persist-credentials: false`);
    }
  }

  return violations;
}

/** Workflow files under `.github/workflows/`. */
function listWorkflowFiles(): string[] {
  const workflowsDir = path.join(repoRoot, '.github/workflows');
  return fs
    .readdirSync(workflowsDir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => path.relative(repoRoot, path.join(workflowsDir, f)).split(path.sep).join('/'));
}

/** Workflow files plus composite actions (`.github/actions/<name>/action.yml`). */
function listAuditedFiles(): string[] {
  const actionsDir = path.join(repoRoot, '.github/actions');
  const files = listWorkflowFiles().map((f) => path.join(repoRoot, f));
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

  it('audits all workflow files to ensure top-level permissions are read-only with no write scopes', () => {
    const files = listWorkflowFiles();
    expect(files.length).toBeGreaterThan(0);

    const violations = files.flatMap((file) =>
      findTopLevelPermissionViolations(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  it('audits all workflow files and composite actions to ensure every actions/checkout sets persist-credentials: false', () => {
    const files = listAuditedFiles();
    expect(files.length).toBeGreaterThan(0);

    const violations = files.flatMap((file) =>
      findUnprotectedCheckouts(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  it('audits all workflow files and composite actions to ensure run blocks piping into tee enable pipefail', () => {
    const files = listAuditedFiles();
    expect(files.length).toBeGreaterThan(0);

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

    it.each([
      ['an unguarded literal block pipe into tee', '      - name: Bench\n        run: |\n          pnpm run bench:scanner | tee bench.txt\n'],
      ['an unguarded one-liner pipe into tee', '      - run: pnpm run bench:scanner | tee bench.txt\n'],
      ['an unguarded stderr-and-stdout pipe into tee', '      - run: pnpm run bench:scanner |& tee bench.txt\n'],
      ['set -o pipefail appearing only after the tee pipeline', '      - run: |\n          pnpm run bench:scanner | tee bench.txt\n          set -euo pipefail\n'],
    ])('flags %s without pipefail', (_label, body) => {
      expect(findUnguardedTeePipelines(steps(body), 'bad.yml')).toHaveLength(1);
    });

    it('accepts tee pipelines guarded by set -euo pipefail or set -o pipefail in the run block', () => {
      const body = [
        '      - name: Strict literal block',
        '        run: |',
        '          set -euo pipefail',
        '          pnpm run bench:scanner | tee bench.txt',
        '      - name: Explicit -o pipefail',
        '        run: |',
        '          set -e -o pipefail',
        '          pnpm run bench:scanner | tee bench.txt',
        '      - run: set -euo pipefail; pnpm run bench:scanner | tee bench.txt',
        '      - name: Non-tee pipes and comments',
        '        run: |',
        '          # pnpm run bench:scanner | tee bench.txt',
        '          git status --porcelain | grep -q .',
        '',
      ].join('\n');
      expect(findUnguardedTeePipelines(steps(body), 'good.yml')).toEqual([]);
    });

    it('accepts tee pipelines when workflow-level defaults.run.shell enables pipefail', () => {
      const workflow = [
        'defaults:',
        '  run:',
        '    shell: bash -euo pipefail {0}',
        'jobs:',
        '  bench:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm run bench:scanner | tee bench.txt',
        '',
      ].join('\n');
      expect(findUnguardedTeePipelines(workflow, 'good.yml')).toEqual([]);
    });

    it('scopes job-level defaults.run.shell pipefail to that job only', () => {
      const workflow = [
        'jobs:',
        '  guarded:',
        '    defaults:',
        '      run:',
        '        shell: bash -eo pipefail {0}',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm run bench:scanner | tee bench.txt',
        '  unguarded:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm run bench:scanner | tee bench.txt',
        '',
      ].join('\n');
      const violations = findUnguardedTeePipelines(workflow, 'mixed.yml');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('mixed.yml:12:');
    });
  });

  describe('top-level permissions scanner', () => {
    it.each([
      ['read-only block mapping', 'name: CI\npermissions:\n  contents: read\n  pull-requests: none\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      ['read-all shorthand', 'name: CI\npermissions: read-all\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      ['empty flow mapping', 'name: CI\npermissions: {}\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      [
        'job-level write scope with read-only top-level permissions',
        'name: Audit\npermissions:\n  contents: read # default\njobs:\n  audit:\n    permissions:\n      contents: read\n      issues: write\n',
      ],
    ])('accepts %s', (_label, yaml) => {
      expect(findTopLevelPermissionViolations(yaml, 'good.yml')).toEqual([]);
    });

    it.each([
      ['missing top-level permissions', 'name: CI\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      ['top-level write scope', 'name: Audit\npermissions:\n  contents: read\n  issues: write\njobs:\n  audit:\n    runs-on: ubuntu-latest\n'],
      ['write-all shorthand', 'name: CI\npermissions: write-all\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      ['flow mapping with write scope', 'name: CI\npermissions: { contents: read, issues: write }\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
    ])('flags %s', (_label, yaml) => {
      expect(findTopLevelPermissionViolations(yaml, 'bad.yml')).toHaveLength(1);
    });
  });

  describe('checkout persist-credentials scanner', () => {
    const steps = (body: string) => `jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n${body}`;

    it.each([
      [
        'checkout with persist-credentials: false directly under uses',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          persist-credentials: false\n',
      ],
      [
        'named checkout with other inputs and comments',
        '      - name: Checkout\n        uses: actions/checkout@v7\n        with:\n          fetch-depth: 0\n          # keep git config clean\n          persist-credentials: false # required\n',
      ],
      [
        'checkout with inline flow mapping',
        '      - uses: actions/checkout@v7\n        with: { persist-credentials: false }\n',
      ],
      [
        'checkout where with precedes uses',
        '      - name: Checkout\n        with:\n          persist-credentials: false\n        uses: actions/checkout@v7\n',
      ],
      [
        'non-checkout actions without persist-credentials',
        '      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n',
      ],
    ])('accepts %s', (_label, body) => {
      expect(findUnprotectedCheckouts(steps(body), 'good.yml')).toEqual([]);
    });

    it.each([
      ['checkout without with block', '      - uses: actions/checkout@v7\n'],
      [
        'named checkout with fetch-depth only',
        '      - name: Checkout\n        uses: actions/checkout@v7\n        with:\n          fetch-depth: 0\n',
      ],
      [
        'checkout with persist-credentials: true',
        '      - uses: actions/checkout@v7\n        with:\n          persist-credentials: true\n',
      ],
      [
        'checkout with commented-out persist-credentials: false',
        '      - uses: actions/checkout@v7\n        with:\n          # persist-credentials: false\n          fetch-depth: 0\n',
      ],
    ])('flags %s', (_label, body) => {
      expect(findUnprotectedCheckouts(steps(body), 'bad.yml')).toHaveLength(1);
    });

    it('flags an unprotected checkout inside a composite action', () => {
      const action = 'runs:\n  using: composite\n  steps:\n    - uses: actions/checkout@v7\n';
      expect(findUnprotectedCheckouts(action, 'action.yml')).toHaveLength(1);
    });
  });
});
