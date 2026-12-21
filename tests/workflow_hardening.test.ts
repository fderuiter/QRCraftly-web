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

interface WorkflowJobInfo {
  index: number;
  id: string;
  ifExpr: string;
  needs: string[];
}

interface ParsedWorkflow {
  blocks: ExecBlock[];
  workflowDefaultsPipefail: boolean;
  jobDefaultsPipefail: Set<number>;
  jobs: WorkflowJobInfo[];
}

/**
 * Extracts every `run:` and `script:` block along with workflow- and job-level `defaults.run.shell`
 * pipefail settings and per-job `if:` / `needs:` metadata.
 */
function parseWorkflowExecBlocks(content: string): ParsedWorkflow {
  const blocks: ExecBlock[] = [];
  const jobDefaultsPipefail = new Set<number>();
  const jobs: WorkflowJobInfo[] = [];
  let workflowDefaultsPipefail = false;

  const lines = content.split(/\r?\n/);
  // Column of the open run:/script: key; lines indented deeper belong to its value.
  let keyColumn = -1;
  let currentBlock: ExecBlock | null = null;

  let inJobs = false;
  let jobIndent = -1;
  let jobPropIndent = -1;
  let currentJobIndex = -1;
  let jobIfIndent = -1;
  let jobNeedsIndent = -1;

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

    if (jobIfIndent >= 0) {
      if (indent > jobIfIndent && currentJobIndex >= 0) {
        const job = jobs[currentJobIndex];
        job.ifExpr = job.ifExpr.length > 0 ? `${job.ifExpr} ${trimmed}` : trimmed;
        continue;
      }
      jobIfIndent = -1;
    }

    if (jobNeedsIndent >= 0) {
      if (indent > jobNeedsIndent && currentJobIndex >= 0) {
        const listMatch = trimmed.match(/^-\s+(.+)$/);
        if (listMatch) {
          const need = unquoteScalar(stripYamlComment(listMatch[1]));
          if (need.length > 0) jobs[currentJobIndex].needs.push(need);
        }
        continue;
      }
      jobNeedsIndent = -1;
    }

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
        jobPropIndent = -1;
        currentJobIndex = -1;
        continue;
      }
      inJobs = false;
      jobIndent = -1;
      jobPropIndent = -1;
      currentJobIndex = -1;
    } else if (inJobs) {
      if (jobIndent < 0 || indent === jobIndent) {
        if (jobIndent < 0) jobIndent = indent;
        currentJobIndex = jobs.length;
        jobPropIndent = -1;
        const jobKeyMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:(?=\s|$)/);
        jobs.push({
          index: currentJobIndex,
          id: jobKeyMatch ? jobKeyMatch[1] : `job_${currentJobIndex}`,
          ifExpr: '',
          needs: [],
        });
      } else if (indent > jobIndent && currentJobIndex >= 0) {
        if (jobPropIndent < 0) jobPropIndent = indent;
        if (indent === jobPropIndent) {
          const ifMatch = trimmed.match(/^if\s*:(.*)$/);
          if (ifMatch) {
            const rest = stripYamlComment(ifMatch[1]);
            if (rest.length > 0 && !BLOCK_SCALAR.test(rest)) {
              jobs[currentJobIndex].ifExpr = rest;
            }
            jobIfIndent = indent;
            continue;
          }
          const needsMatch = trimmed.match(/^needs\s*:(.*)$/);
          if (needsMatch) {
            const rest = stripYamlComment(needsMatch[1]);
            if (rest.startsWith('[') && rest.endsWith(']')) {
              for (const item of rest.slice(1, -1).split(',')) {
                const need = unquoteScalar(item);
                if (need.length > 0) jobs[currentJobIndex].needs.push(need);
              }
            } else if (rest.length > 0) {
              const need = unquoteScalar(rest);
              if (need.length > 0) jobs[currentJobIndex].needs.push(need);
            } else {
              jobNeedsIndent = indent;
            }
            continue;
          }
        }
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

  return { blocks, workflowDefaultsPipefail, jobDefaultsPipefail, jobs };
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

const PRODUCTION_PUSH_ALLOWED_WORKFLOWS = new Set(['.github/workflows/release.yml']);
const GIT_GLOBAL_OPTS_WITH_ARG = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--super-prefix',
  '--exec-path',
]);
const LITERAL_PRODUCTION_PUSH = /(?:^|[\s:'"/])(?:refs\/heads\/)?production(?=$|[\s:'"])/;
const LITERAL_PRODUCTION_REF_API = /git\/refs\/heads\/production(?=$|[/?#&])/;
const SHELL_NON_ZERO_EXIT = /\bexit\s+[1-9]\d*\b/;
const MUTATING_HTTP_METHODS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const GH_API_MUTATION_FLAGS = new Set(['-f', '-F', '--field', '--raw-field', '--input']);
const CURL_MUTATION_FLAGS = new Set([
  '-d',
  '--data',
  '--data-raw',
  '--data-binary',
  '--data-urlencode',
  '--json',
]);

/** Splits a shell command line into tokens in O(n) time, respecting quotes and shell separators. */
function tokenizeShellCommand(command: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let hasToken = false;
  let quote: "'" | '"' | null = null;

  const flush = () => {
    if (hasToken) {
      tokens.push(current);
      current = '';
      hasToken = false;
    }
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '\\' && i + 1 < command.length) {
        current += command[++i];
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '#' && !hasToken) {
      break;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      flush();
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '(' || ch === ')') {
      flush();
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < command.length) {
      current += command[++i];
      hasToken = true;
      continue;
    }

    current += ch;
    hasToken = true;
  }

  flush();
  return tokens;
}

/** Returns true if a logical shell command invokes `git [global-options...] push`. */
function isGitPushCommand(command: string): boolean {
  const tokens = tokenizeShellCommand(command);

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'git') continue;

    let j = i + 1;
    while (j < tokens.length && tokens[j].startsWith('-')) {
      const opt = tokens[j];
      j++;
      if (GIT_GLOBAL_OPTS_WITH_ARG.has(opt) && j < tokens.length) {
        j++;
      }
    }

    if (j < tokens.length && tokens[j] === 'push') {
      return true;
    }
  }

  return false;
}

/** Returns true if a workflow declares `contents: write` or `permissions: write-all`. */
function hasContentsWritePermission(content: string): boolean {
  for (const line of content.split(/\r?\n/)) {
    const cleaned = stripYamlComment(line);
    if (/(?:^|\s|\{|,)contents\s*:\s*['"]?write['"]?(?:\s|,|\}|$)/i.test(cleaned)) {
      return true;
    }
    if (/^\s*permissions\s*:\s*['"]?write-all['"]?\s*$/i.test(cleaned)) {
      return true;
    }
  }
  return false;
}

/** Joins backslash-continued shell lines inside a `run:` block into logical commands. */
function joinShellCommands(block: ExecBlock): Array<{ lineNumber: number; command: string }> {
  const commands: Array<{ lineNumber: number; command: string }> = [];
  let current = '';
  let startLine = -1;

  for (const entry of block.lines) {
    const trimmed = entry.text.trim();
    if (current.length === 0) {
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
      startLine = entry.lineNumber;
    }

    if (trimmed.endsWith('\\')) {
      current += `${trimmed.slice(0, -1).trimEnd()} `;
    } else {
      current += trimmed;
      commands.push({ lineNumber: startLine, command: current.trim() });
      current = '';
      startLine = -1;
    }
  }

  if (current.length > 0 && startLine >= 0) {
    commands.push({ lineNumber: startLine, command: current.trim() });
  }

  return commands;
}

/**
 * Returns whether a logical shell command mutates a Git ref via `gh api .../git/refs...` or
 * `curl .../git/refs...`, and whether it literally targets `git/refs/heads/production`.
 */
function inspectGitRefsApiCommand(command: string): { isMutation: boolean; targetsProduction: boolean } {
  const tokens = tokenizeShellCommand(command);
  const refTokens = tokens.filter((token) => token.includes('git/refs'));
  if (refTokens.length === 0) {
    return { isMutation: false, targetsProduction: false };
  }

  let isGhApi = false;
  let isCurl = false;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === 'curl') {
      isCurl = true;
      break;
    }
    if (tokens[i] === 'gh' && i + 1 < tokens.length && tokens[i + 1] === 'api') {
      isGhApi = true;
      break;
    }
  }
  if (!isGhApi && !isCurl) {
    return { isMutation: false, targetsProduction: false };
  }

  let isMutation = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (
      (token === '-X' || token === '--method' || token === '--request') &&
      i + 1 < tokens.length &&
      MUTATING_HTTP_METHODS.has(tokens[i + 1].toUpperCase())
    ) {
      isMutation = true;
      break;
    }
    if (token.startsWith('--method=') || token.startsWith('--request=')) {
      const method = token.slice(token.indexOf('=') + 1).toUpperCase();
      if (MUTATING_HTTP_METHODS.has(method)) {
        isMutation = true;
        break;
      }
    }
    if (isGhApi && (GH_API_MUTATION_FLAGS.has(token) || token.startsWith('--field=') || token.startsWith('--raw-field='))) {
      isMutation = true;
      break;
    }
    if (isCurl && (CURL_MUTATION_FLAGS.has(token) || token.startsWith('--data=') || token.startsWith('--json='))) {
      isMutation = true;
      break;
    }
  }

  const targetsProduction = refTokens.some((token) => LITERAL_PRODUCTION_REF_API.test(token));
  return { isMutation, targetsProduction };
}

/** Extracts shell variable names interpolated into `refs/heads/$VAR` or `refs/heads/${VAR}` in a command. */
function extractRefTargetVars(command: string): string[] {
  const vars = new Set<string>();
  const refVarPattern = /refs\/heads\/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
  for (const match of command.matchAll(refVarPattern)) {
    vars.add(match[1]);
  }
  return [...vars];
}

/** Returns true if `expr` references any variable in `targetVars` (or any shell `$VAR` if `targetVars` is empty). */
function referencesBranchVar(expr: string, targetVars: string[]): boolean {
  if (targetVars.length === 0) {
    return /\$[A-Za-z_{]/.test(expr);
  }
  for (const name of targetVars) {
    for (const prefix of [`$${name}`, `\${${name}`]) {
      let idx = expr.indexOf(prefix);
      while (idx !== -1) {
        const after = expr[idx + prefix.length];
        if (!after || !/[A-Za-z0-9_]/.test(after)) {
          return true;
        }
        idx = expr.indexOf(prefix, idx + 1);
      }
    }
  }
  return false;
}

/**
 * Returns true if `precedingCommands` contains a `case` or `if` guard that tests the pushed branch
 * variable against `production` and exits non-zero inside that matching branch.
 */
function hasProductionBranchShellGuard(
  precedingCommands: Array<{ lineNumber: number; command: string }>,
  targetVars: string[]
): boolean {
  const lines = precedingCommands.map((entry) => entry.command);

  // 1. Check `case <expr> in ... esac` blocks.
  for (let i = 0; i < lines.length; i++) {
    const caseStart = /\bcase\s+/.exec(lines[i]);
    if (!caseStart) continue;
    const afterCase = lines[i].slice(caseStart.index + caseStart[0].length);
    const inMatch = /\s+in(?:\s|$)/.exec(afterCase);
    if (!inMatch) continue;
    const caseExpr = afterCase.slice(0, inMatch.index);
    if (caseExpr.includes(';') || !referencesBranchVar(caseExpr, targetVars)) continue;

    let body = afterCase.slice(inMatch.index + inMatch[0].length);
    const inlineEsac = body.search(/\besac\b/);
    if (inlineEsac >= 0) {
      body = body.slice(0, inlineEsac);
    } else {
      for (let j = i + 1; j < lines.length; j++) {
        const esacIdx = lines[j].search(/\besac\b/);
        if (esacIdx >= 0) {
          body += `\n${lines[j].slice(0, esacIdx)}`;
          break;
        }
        body += `\n${lines[j]}`;
      }
    }

    for (const arm of body.split(';;')) {
      const closeParen = arm.indexOf(')');
      if (closeParen < 0) continue;
      const pattern = arm.slice(0, closeParen).replace(/^\s*\(/, '');
      const armBody = arm.slice(closeParen + 1);
      const matchesProduction = pattern
        .split('|')
        .map((alt) => unquoteScalar(alt.trim()))
        .some((alt) => alt === 'production');
      if (matchesProduction && SHELL_NON_ZERO_EXIT.test(armBody)) {
        return true;
      }
    }
  }

  // 2. Check `if [ ... ] / [[ ... ]]; then ... exit <n> ... fi` blocks and `[ ... ] && exit <n>`.
  const isProductionTestCond = (cond: string): boolean => {
    if (!cond.includes('[')) return false;
    if (!referencesBranchVar(cond, targetVars)) return false;
    return /\bproduction\b/.test(cond) && /(?:=~|==|(?<![!=])=)/.test(cond);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Short-circuit `[ "$BRANCH" = "production" ] && ... exit 1`
    const andIdx = line.indexOf('&&');
    if (andIdx >= 0 && !/^\s*if\b/.test(line)) {
      const lhs = line.slice(0, andIdx);
      const rhs = line.slice(andIdx + 2);
      if (isProductionTestCond(lhs) && SHELL_NON_ZERO_EXIT.test(rhs)) {
        return true;
      }
    }

    const ifMatch = line.match(/(?:^|[;&|]\s*)if\s+(.+)$/);
    if (!ifMatch) continue;

    let cond = ifMatch[1];
    let thenBody = '';
    let foundThen = false;

    const inlineThen = cond.search(/\bthen\b/);
    if (inlineThen >= 0) {
      thenBody = cond.slice(inlineThen + 4);
      cond = cond.slice(0, inlineThen);
      foundThen = true;
    }

    let j = i + 1;
    while (!foundThen && j < lines.length) {
      const thenIdx = lines[j].search(/\bthen\b/);
      if (thenIdx >= 0) {
        cond += ` ${lines[j].slice(0, thenIdx)}`;
        thenBody = lines[j].slice(thenIdx + 4);
        foundThen = true;
      } else {
        cond += ` ${lines[j]}`;
      }
      j++;
    }

    if (!foundThen || !isProductionTestCond(cond)) continue;

    const inlineEnd = thenBody.search(/\b(?:elif|else|fi)\b/);
    if (inlineEnd >= 0) {
      thenBody = thenBody.slice(0, inlineEnd);
    } else {
      for (; j < lines.length; j++) {
        const endIdx = lines[j].search(/\b(?:elif|else|fi)\b/);
        if (endIdx >= 0) {
          thenBody += `\n${lines[j].slice(0, endIdx)}`;
          break;
        }
        thenBody += `\n${lines[j]}`;
      }
    }

    if (SHELL_NON_ZERO_EXIT.test(thenBody)) {
      return true;
    }
  }

  return false;
}

/** Returns true if `job` will be skipped whenever its `needs` dependency `needId` is skipped. */
function jobSkipsWhenNeedSkipped(job: WorkflowJobInfo, needId: string): boolean {
  const expr = job.ifExpr.trim();
  if (expr.length === 0) return true;
  if (!/\b(?:always|failure|cancelled)\s*\(\s*\)/.test(expr)) {
    return true;
  }
  const escaped = needId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `\\bneeds\\.${escaped}\\.result\\s*(?:!=\\s*['"]skipped['"]|==\\s*['"]success['"])`
  ).test(expr);
}

/**
 * Returns true if the pushing job's own `if:` (or an upstream `needs:` job whose skip skips this
 * job) contains `guardSubstring`.
 */
function isJobGuardedByIf(
  jobs: WorkflowJobInfo[],
  jobIndex: number,
  guardSubstring: string,
  visited = new Set<number>()
): boolean {
  if (jobIndex < 0 || jobIndex >= jobs.length || visited.has(jobIndex)) return false;
  visited.add(jobIndex);

  const job = jobs[jobIndex];
  if (job.ifExpr.includes(guardSubstring)) return true;

  for (const needId of job.needs) {
    if (!jobSkipsWhenNeedSkipped(job, needId)) continue;
    const dep = jobs.find((j) => j.id === needId);
    if (dep && isJobGuardedByIf(jobs, dep.index, guardSubstring, visited)) {
      return true;
    }
  }

  return false;
}

/**
 * Verifies that only `.github/workflows/release.yml` can push to or mutate the `production` branch.
 * Scans every workflow file (and composite action) that declares `contents: write`, executes
 * `git push`, or mutates refs via `gh api` / `curl` `git/refs` inside `run:` blocks.
 *
 * Scope / known limitations: this static YAML audit inspects inline `run:` and `script:` blocks
 * only. Pushes or ref mutations performed inside third-party `uses:` actions or external scripts
 * invoked from `run:` are not statically traced here and are enforced at the repository level by
 * GitHub's `production` branch ruleset (`.github/rulesets/production.json`).
 */
function findProductionBranchPushViolations(content: string, file: string): string[] {
  const normalizedFile = file.replace(/\\/g, '/');
  if (PRODUCTION_PUSH_ALLOWED_WORKFLOWS.has(normalizedFile)) {
    return [];
  }

  const { blocks, jobs } = parseWorkflowExecBlocks(content);
  const mutatingBlocks: Array<{
    block: ExecBlock;
    commands: Array<{ lineNumber: number; command: string }>;
    mutations: Array<{ lineNumber: number; command: string; isDirectProduction: boolean; kind: 'git push' | 'git/refs API' }>;
  }> = [];

  for (const block of blocks) {
    if (block.key !== 'run') continue;
    const commands = joinShellCommands(block);
    const mutations: Array<{
      lineNumber: number;
      command: string;
      isDirectProduction: boolean;
      kind: 'git push' | 'git/refs API';
    }> = [];

    for (const entry of commands) {
      if (isGitPushCommand(entry.command)) {
        mutations.push({
          lineNumber: entry.lineNumber,
          command: entry.command,
          isDirectProduction: LITERAL_PRODUCTION_PUSH.test(entry.command),
          kind: 'git push',
        });
        continue;
      }

      const refApi = inspectGitRefsApiCommand(entry.command);
      if (refApi.isMutation) {
        mutations.push({
          lineNumber: entry.lineNumber,
          command: entry.command,
          isDirectProduction: refApi.targetsProduction,
          kind: 'git/refs API',
        });
      }
    }

    if (mutations.length > 0) {
      mutatingBlocks.push({ block, commands, mutations });
    }
  }

  const declaresContentsWrite = hasContentsWritePermission(content);
  if (!declaresContentsWrite && mutatingBlocks.length === 0) {
    return [];
  }

  const violations: string[] = [];

  if (mutatingBlocks.length > 0) {
    const mutatingJobIndices = new Set<number>();

    for (const { block, commands, mutations } of mutatingBlocks) {
      if (block.jobIndex >= 0) {
        mutatingJobIndices.add(block.jobIndex);
      }

      for (const mutation of mutations) {
        if (mutation.isDirectProduction) {
          violations.push(
            `${normalizedFile}:${mutation.lineNumber}: only .github/workflows/release.yml may push to the production branch`
          );
          continue;
        }

        const precedingCommands = commands.filter((entry) => entry.lineNumber < mutation.lineNumber);
        const targetVars = extractRefTargetVars(mutation.command);

        if (!hasProductionBranchShellGuard(precedingCommands, targetVars)) {
          violations.push(
            `${normalizedFile}:${mutation.lineNumber}: ${mutation.kind} step must reject the production branch and exit non-zero before pushing`
          );
        }
      }
    }

    const hasWorkflowDispatch = /^\s*workflow_dispatch\s*:/m.test(content);
    const hasPullRequest = /^\s*pull_request\s*:/m.test(content);

    for (const jobIndex of mutatingJobIndices) {
      const jobId = jobs[jobIndex]?.id ?? `job_${jobIndex}`;
      if (hasWorkflowDispatch && !isJobGuardedByIf(jobs, jobIndex, "github.ref != 'refs/heads/production'")) {
        violations.push(
          `${normalizedFile}: job "${jobId}" in workflow_dispatch workflow with git push must block refs/heads/production in its job if: condition (or an upstream needs: job)`
        );
      }

      if (
        hasPullRequest &&
        !isJobGuardedByIf(jobs, jobIndex, "github.event.pull_request.head.ref != 'production'")
      ) {
        violations.push(
          `${normalizedFile}: job "${jobId}" in pull_request workflow with git push must block head.ref == 'production' in its job if: condition (or an upstream needs: job)`
        );
      }
    }
  } else if (declaresContentsWrite) {
    const scriptText = blocks
      .map((block) => block.lines.map((entry) => entry.text).join('\n'))
      .join('\n');
    if (!/['"]production['"]/.test(scriptText)) {
      violations.push(
        `${normalizedFile}: workflow declaring contents: write must explicitly protect the production branch`
      );
    }
  }

  return violations;
}

const FULL_COMMIT_SHA = /^[0-9a-f]{40}$/;
const POSITIVE_TIMEOUT_MINUTES = /^[1-9]\d*$/;

/**
 * Strips leading whitespace and an optional YAML list-item dash (`- `) from a line, returning the
 * remaining text and the column where the key begins.
 */
function stripLeadingListPrefix(line: string): { keyColumn: number; rest: string } | null {
  const trimmedStart = line.trimStart();
  if (trimmedStart.length === 0 || trimmedStart.startsWith('#')) return null;

  const leadingIndent = line.length - trimmedStart.length;
  if (trimmedStart.startsWith('-')) {
    const afterDash = trimmedStart.slice(1);
    if (afterDash.length === 0 || (afterDash[0] !== ' ' && afterDash[0] !== '\t')) return null;
    const trimmedAfterDash = afterDash.trimStart();
    if (trimmedAfterDash.length === 0 || trimmedAfterDash.startsWith('#')) return null;
    return {
      keyColumn: leadingIndent + 1 + (afterDash.length - trimmedAfterDash.length),
      rest: trimmedAfterDash,
    };
  }

  return { keyColumn: leadingIndent, rest: trimmedStart };
}

/**
 * If a YAML line starts a block scalar (`|` or `>`), returns the column of its mapping key so
 * callers can skip the scalar body in O(n) time without misparsing embedded text.
 */
function getBlockScalarKeyColumn(line: string): number | null {
  const stripped = stripLeadingListPrefix(line);
  if (!stripped) return null;

  const colonIdx = stripped.rest.indexOf(':');
  if (colonIdx <= 0) return null;

  const value = stripped.rest.slice(colonIdx + 1).trim();
  return BLOCK_SCALAR.test(value) ? stripped.keyColumn : null;
}

/**
 * Verifies a workflow file declares a top-level `concurrency:` block (or non-empty string group)
 * with a non-empty `group:`. Job-level `concurrency:` blocks are intentionally ignored.
 */
function findTopLevelConcurrencyViolations(content: string, file: string): string[] {
  const lines = content.split(/\r?\n/);
  const violations: string[] = [];
  let foundTopLevelConcurrency = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^concurrency\s*:(.*)$/);
    if (!match) continue;

    foundTopLevelConcurrency = true;
    const inlineValue = stripYamlComment(match[1]);

    if (inlineValue.length > 0) {
      if (inlineValue.startsWith('{') && inlineValue.endsWith('}')) {
        const inner = inlineValue.slice(1, -1).trim();
        let hasGroup = false;
        let reportedEmptyGroup = false;
        if (inner.length > 0) {
          for (const entry of inner.split(',')) {
            const colonIdx = entry.indexOf(':');
            if (colonIdx <= 0) continue;
            const key = entry.slice(0, colonIdx).trim();
            if (key !== 'group') continue;
            const value = unquoteScalar(entry.slice(colonIdx + 1));
            if (value.length > 0) {
              hasGroup = true;
            } else {
              reportedEmptyGroup = true;
              violations.push(`${file}:${i + 1}: top-level concurrency group must not be empty`);
            }
          }
        }
        if (!hasGroup && !reportedEmptyGroup) {
          violations.push(`${file}:${i + 1}: top-level concurrency: mapping must declare a non-empty group`);
        }
        continue;
      }

      if (unquoteScalar(inlineValue).length === 0) {
        violations.push(`${file}:${i + 1}: top-level concurrency group must not be empty`);
      }
      continue;
    }

    let hasGroup = false;
    let reportedEmptyGroup = false;
    let blockPropIndent = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const sub = lines[j];
      const trimmed = sub.trim();
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
      const indent = sub.length - sub.trimStart().length;
      if (indent === 0) {
        i = j - 1;
        break;
      }
      if (blockPropIndent < 0) {
        blockPropIndent = indent;
      }
      if (indent === blockPropIndent) {
        const cleaned = stripYamlComment(trimmed);
        const groupMatch = cleaned.match(/^group\s*:(.*)$/);
        if (groupMatch) {
          const groupValue = unquoteScalar(groupMatch[1]);
          if (groupValue.length > 0) {
            hasGroup = true;
          } else {
            reportedEmptyGroup = true;
            violations.push(`${file}:${j + 1}: top-level concurrency group must not be empty`);
          }
        }
      }
      if (j === lines.length - 1) i = j;
    }

    if (!hasGroup && !reportedEmptyGroup) {
      violations.push(`${file}:${i + 1}: top-level concurrency: block must declare a non-empty group`);
    }
  }

  if (!foundTopLevelConcurrency) {
    violations.push(`${file}: missing top-level concurrency: declaration`);
  }

  return violations;
}

/**
 * Verifies every job under top-level `jobs:` declares a job-level `timeout-minutes:` (positive
 * integer or `${{ ... }}` expression). Step-level `timeout-minutes:` keys are ignored.
 */
function findMissingJobTimeoutViolations(content: string, file: string): string[] {
  const lines = content.split(/\r?\n/);
  const violations: string[] = [];

  let inJobs = false;
  let jobIndent = -1;
  let blockScalarKeyColumn = -1;

  interface JobState {
    name: string;
    lineNum: number;
    propIndent: number;
    hasTimeout: boolean;
    invalidTimeout: boolean;
  }

  let currentJob: JobState | null = null;

  const flushJob = () => {
    if (currentJob && !currentJob.hasTimeout && !currentJob.invalidTimeout) {
      violations.push(`${file}:${currentJob.lineNum}: job "${currentJob.name}" is missing job-level timeout-minutes`);
    }
    currentJob = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    if (blockScalarKeyColumn >= 0) {
      if (trimmed.length === 0 || indent > blockScalarKeyColumn) {
        continue;
      }
      blockScalarKeyColumn = -1;
    }

    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    if (indent === 0) {
      flushJob();
      if (/^jobs\s*:\s*(?:#.*)?$/.test(trimmed)) {
        inJobs = true;
        jobIndent = -1;
      } else {
        inJobs = false;
        jobIndent = -1;
      }
    } else if (inJobs) {
      if (jobIndent < 0) {
        jobIndent = indent;
      }
      if (indent === jobIndent) {
        flushJob();
        const cleaned = stripYamlComment(trimmed);
        const colonIdx = cleaned.indexOf(':');
        if (colonIdx > 0) {
          currentJob = {
            name: unquoteScalar(cleaned.slice(0, colonIdx)),
            lineNum: i + 1,
            propIndent: -1,
            hasTimeout: false,
            invalidTimeout: false,
          };
        }
      } else if (currentJob && indent > jobIndent) {
        if (currentJob.propIndent < 0) {
          currentJob.propIndent = indent;
        }
        if (indent === currentJob.propIndent) {
          const cleaned = stripYamlComment(trimmed);
          const timeoutMatch = cleaned.match(/^timeout-minutes\s*:(.*)$/);
          if (timeoutMatch) {
            const value = unquoteScalar(timeoutMatch[1]);
            const isValidExpression = value.startsWith('${{') && value.endsWith('}}') && value.length > 5;
            if (POSITIVE_TIMEOUT_MINUTES.test(value) || isValidExpression) {
              currentJob.hasTimeout = true;
            } else {
              currentJob.invalidTimeout = true;
              violations.push(
                `${file}:${i + 1}: job "${currentJob.name}" has invalid timeout-minutes "${value}"`
              );
            }
          }
        }
      }
    }

    const scalarCol = getBlockScalarKeyColumn(line);
    if (scalarCol !== null) {
      blockScalarKeyColumn = scalarCol;
    }
  }

  flushJob();
  return violations;
}

/**
 * Verifies every external `uses:` reference in workflows and composite actions is pinned to a full
 * 40-character lowercase hexadecimal commit SHA, while ignoring local `./` paths and block scalars.
 */
function findUnpinnedActionViolations(content: string, file: string): string[] {
  const lines = content.split(/\r?\n/);
  const violations: string[] = [];
  let blockScalarKeyColumn = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const indent = line.length - line.trimStart().length;

    if (blockScalarKeyColumn >= 0) {
      if (trimmed.length === 0 || indent > blockScalarKeyColumn) {
        continue;
      }
      blockScalarKeyColumn = -1;
    }

    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    const stripped = stripLeadingListPrefix(line);
    if (stripped) {
      const usesMatch = stripped.rest.match(/^uses\s*:\s*(.+)$/);
      if (usesMatch) {
        const actionRef = unquoteScalar(stripYamlComment(usesMatch[1]));
        if (!actionRef.startsWith('./')) {
          const atIndex = actionRef.lastIndexOf('@');
          const ref = atIndex > 0 ? actionRef.slice(atIndex + 1) : '';
          if (atIndex <= 0 || !FULL_COMMIT_SHA.test(ref)) {
            violations.push(
              `${file}:${i + 1}: external action "${actionRef}" must be pinned to a 40-character lowercase hex commit SHA`
            );
          }
        }
      }
    }

    const scalarCol = getBlockScalarKeyColumn(line);
    if (scalarCol !== null) {
      blockScalarKeyColumn = scalarCol;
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

  it('audits all workflow files and composite actions to ensure only release.yml can push to or mutate the production branch', () => {
    const files = listAuditedFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('.github/workflows/release.yml');
    expect(files).toContain('.github/workflows/update-snapshots.yml');
    expect(files).toContain('.github/workflows/readme-assets.yml');

    const violations = files.flatMap((file) =>
      findProductionBranchPushViolations(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  it('audits all workflow files to ensure top-level concurrency is declared', () => {
    const files = listWorkflowFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('.github/workflows/cleanup.yml');
    expect(files).toContain('.github/workflows/copilot-setup-steps.yml');

    const violations = files.flatMap((file) =>
      findTopLevelConcurrencyViolations(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  it('audits all workflow files to ensure every job declares a job-level timeout-minutes', () => {
    const files = listWorkflowFiles();
    expect(files.length).toBeGreaterThan(0);

    const violations = files.flatMap((file) =>
      findMissingJobTimeoutViolations(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  it('audits all workflow files and composite actions to ensure external uses: references are pinned to 40-character hex commit SHAs', () => {
    const files = listAuditedFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files).toContain('.github/actions/setup/action.yml');

    const violations = files.flatMap((file) =>
      findUnpinnedActionViolations(fs.readFileSync(path.join(repoRoot, file), 'utf8'), file)
    );
    expect(violations).toEqual([]);
  });

  it('verifies codeql.yml triggers on merge_group and analyzes javascript-typescript, actions, and rust with build-mode: none', () => {
    const codeql = fs.readFileSync(path.join(repoRoot, '.github/workflows/codeql.yml'), 'utf8');
    expect(codeql).toMatch(/merge_group:\r?\n\s+types:\s*\[checks_requested\]/);
    expect(codeql).toMatch(/fail-fast:\s*false/);
    expect(codeql).toMatch(/-\s+language:\s*javascript-typescript\r?\n\s+build-mode:\s*none/);
    expect(codeql).toMatch(/-\s+language:\s*actions\r?\n\s+build-mode:\s*none/);
    expect(codeql).toMatch(/-\s+language:\s*rust\r?\n\s+build-mode:\s*none/);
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

  describe('production branch protection scanner', () => {
    it('flags a synthetic workflow that pushes to BRANCH with contents: write without rejecting production', () => {
      const workflow = [
        'name: Synthetic Bot',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  publish:',
        '    if: github.event_name == \'workflow_dispatch\' && github.ref != \'refs/heads/main\'',
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - name: Push branch',
        '        env:',
        '          BRANCH: ${{ github.ref_name }}',
        '        run: |',
        '          set -euo pipefail',
        '          git -c core.hooksPath=/dev/null \\',
        '            push origin "HEAD:refs/heads/$BRANCH"',
        '',
      ].join('\n');

      const violations = findProductionBranchPushViolations(workflow, '.github/workflows/synthetic-bot.yml');
      expect(violations.length).toBeGreaterThanOrEqual(2);
      expect(violations.some((v) => v.includes('synthetic-bot.yml') && v.includes('git push step must reject'))).toBe(true);
      expect(violations.some((v) => v.includes('refs/heads/production'))).toBe(true);
    });

    it('flags a non-release workflow pushing directly to refs/heads/production', () => {
      const workflow = [
        'name: Direct Production Push',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  deploy:',
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: git push origin "HEAD:refs/heads/production"',
        '',
      ].join('\n');

      const violations = findProductionBranchPushViolations(workflow, '.github/workflows/direct-prod.yml');
      expect(violations.some((v) => v.includes('only .github/workflows/release.yml may push to the production branch'))).toBe(
        true
      );
    });

    it('allows .github/workflows/release.yml to push to production', () => {
      const workflow = [
        'name: Release',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: git push origin "$RELEASE_COMMIT:refs/heads/production"',
        '',
      ].join('\n');

      expect(findProductionBranchPushViolations(workflow, '.github/workflows/release.yml')).toEqual([]);
    });

    it('flags a non-push contents: write workflow that does not protect production', () => {
      const workflow = [
        'name: Branch Mutator',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  mutate:',
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - uses: actions/github-script@v7',
        '        with:',
        '          script: |',
        '            await github.rest.git.deleteRef({ owner, repo, ref: "heads/temp" });',
        '',
      ].join('\n');

      const violations = findProductionBranchPushViolations(workflow, '.github/workflows/branch-mutator.yml');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('branch-mutator.yml');
    });

    it('accepts a guarded workflow that rejects main and production in job if: and before git push', () => {
      const workflow = [
        'name: Guarded Bot',
        'on:',
        '  workflow_dispatch:',
        '  pull_request:',
        '    types: [labeled]',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  generate:',
        '    if: >-',
        "      (github.event_name == 'workflow_dispatch' && github.ref != 'refs/heads/main' &&",
        "      github.ref != 'refs/heads/production') ||",
        "      (github.event_name == 'pull_request' && github.event.pull_request.head.ref != 'main' &&",
        "      github.event.pull_request.head.ref != 'production')",
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: echo ok',
        '  publish:',
        '    needs: [generate]',
        "    if: always() && needs.generate.result != 'skipped' && needs.generate.result != 'cancelled'",
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - name: Push',
        '        env:',
        '          BRANCH: ${{ github.head_ref || github.ref_name }}',
        '        run: |',
        '          set -euo pipefail',
        '          case "${BRANCH:-}" in',
        '            ""|main|production)',
        '              echo "::error::Refusing to push to protected branch"',
        '              exit 1',
        '              ;;',
        '          esac',
        '          git push origin "HEAD:refs/heads/$BRANCH"',
        '',
      ].join('\n');

      expect(findProductionBranchPushViolations(workflow, '.github/workflows/guarded-bot.yml')).toEqual([]);
    });

    it('rejects unrelated production mention and unrelated exit before git push', () => {
      const workflow = [
        'name: Loose Guard',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  publish:',
        "    if: github.ref != 'refs/heads/production'",
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - name: Push',
        '        env:',
        '          BRANCH: ${{ github.ref_name }}',
        '        run: |',
        '          echo "not production"',
        '          if [ -z "$OTHER" ]; then',
        '            exit 1',
        '          fi',
        '          git push origin "HEAD:refs/heads/$BRANCH"',
        '',
      ].join('\n');

      const violations = findProductionBranchPushViolations(workflow, '.github/workflows/loose-guard.yml');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('git push step must reject');
    });

    it('rejects a case arm for production that does not exit non-zero inside the arm', () => {
      const workflow = [
        'name: Weak Case Guard',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  publish:',
        "    if: github.ref != 'refs/heads/production'",
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: |',
        '          case "${BRANCH:-}" in',
        '            production) echo "warning only" ;;',
        '          esac',
        '          if [ -z "$SHA" ]; then exit 1; fi',
        '          git push origin "HEAD:refs/heads/$BRANCH"',
        '',
      ].join('\n');

      const violations = findProductionBranchPushViolations(workflow, '.github/workflows/weak-case.yml');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('git push step must reject');
    });

    it('accepts an if-based branch guard testing $BRANCH against production and exiting non-zero', () => {
      const workflow = [
        'name: If Guarded Bot',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  publish:',
        "    if: github.ref != 'refs/heads/production'",
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: |',
        '          if [ "$BRANCH" = "production" ] || [ "$BRANCH" = "main" ]; then',
        '            echo "::error::Refusing to push to protected branch"',
        '            exit 1',
        '          fi',
        '          git push origin "HEAD:refs/heads/$BRANCH"',
        '',
      ].join('\n');

      expect(findProductionBranchPushViolations(workflow, '.github/workflows/if-guarded.yml')).toEqual([]);
    });

    it('rejects job-level if: guard placed only on an unrelated job', () => {
      const workflow = [
        'name: Unrelated Guard Job',
        'on:',
        '  workflow_dispatch:',
        '  pull_request:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  unrelated:',
        "    if: github.ref != 'refs/heads/production' && github.event.pull_request.head.ref != 'production'",
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: echo ok',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: |',
        '          if [ "$BRANCH" = "production" ]; then',
        '            exit 1',
        '          fi',
        '          git push origin "HEAD:refs/heads/$BRANCH"',
        '',
      ].join('\n');

      const violations = findProductionBranchPushViolations(workflow, '.github/workflows/unrelated-guard.yml');
      expect(violations).toHaveLength(2);
      expect(violations.some((v) => v.includes('job "publish"') && v.includes('refs/heads/production'))).toBe(true);
      expect(violations.some((v) => v.includes('job "publish"') && v.includes("head.ref == 'production'"))).toBe(true);
    });

    it('rejects publish job with if: always() that ignores skipped guarded needs job', () => {
      const workflow = [
        'name: Always Publish',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  generate:',
        "    if: github.ref != 'refs/heads/production'",
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: echo ok',
        '  publish:',
        '    needs: [generate]',
        '    if: always()',
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: |',
        '          case "${BRANCH:-}" in',
        '            production) exit 1 ;;',
        '          esac',
        '          git push origin "HEAD:refs/heads/$BRANCH"',
        '',
      ].join('\n');

      const violations = findProductionBranchPushViolations(workflow, '.github/workflows/always-publish.yml');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('job "publish"');
    });

    it('flags gh api and curl git/refs mutations targeting production or missing branch guards', () => {
      const directApiWorkflow = [
        'name: Direct Ref API',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  update:',
        "    if: github.ref != 'refs/heads/production'",
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: gh api -X PATCH repos/owner/repo/git/refs/heads/production -f sha="$SHA"',
        '',
      ].join('\n');

      const directViolations = findProductionBranchPushViolations(
        directApiWorkflow,
        '.github/workflows/direct-ref-api.yml'
      );
      expect(
        directViolations.some((v) => v.includes('only .github/workflows/release.yml may push to the production branch'))
      ).toBe(true);

      const unguardedDynamicApi = [
        'name: Dynamic Ref API',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  update:',
        "    if: github.ref != 'refs/heads/production'",
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: gh api -X PATCH "repos/owner/repo/git/refs/heads/$BRANCH" -f sha="$SHA"',
        '',
      ].join('\n');

      const dynamicViolations = findProductionBranchPushViolations(
        unguardedDynamicApi,
        '.github/workflows/dynamic-ref-api.yml'
      );
      expect(dynamicViolations).toHaveLength(1);
      expect(dynamicViolations[0]).toContain('git/refs API step must reject');

      const curlDirectApi = [
        'name: Curl Ref API',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  update:',
        "    if: github.ref != 'refs/heads/production'",
        '    runs-on: ubuntu-latest',
        '    permissions:',
        '      contents: write',
        '    steps:',
        '      - run: curl -X PATCH -d \'{"sha":"abc"}\' https://api.github.com/repos/owner/repo/git/refs/heads/production',
        '',
      ].join('\n');

      expect(
        findProductionBranchPushViolations(curlDirectApi, '.github/workflows/curl-ref-api.yml').some((v) =>
          v.includes('only .github/workflows/release.yml may push to the production branch')
        )
      ).toBe(true);

      const readOnlyApi = [
        'name: Read Ref API',
        'on:',
        '  workflow_dispatch:',
        'permissions:',
        '  contents: read',
        'jobs:',
        '  inspect:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: gh api repos/owner/repo/git/refs/heads/production --jq .object.sha',
        '',
      ].join('\n');

      expect(findProductionBranchPushViolations(readOnlyApi, '.github/workflows/read-ref-api.yml')).toEqual([]);
    });

    it('detects git push commands in linear time without backtracking on adversarial inputs', () => {
      expect(isGitPushCommand('git push origin "HEAD:refs/heads/$BRANCH"')).toBe(true);
      expect(
        isGitPushCommand(
          'git -c core.hooksPath=/dev/null -c "http.https://github.com/.extraheader=AUTHORIZATION: basic $AUTH" push origin main'
        )
      ).toBe(true);
      expect(isGitPushCommand('git add -A && git --no-pager -C /tmp/repo push origin HEAD')).toBe(true);
      expect(isGitPushCommand('git commit -m "push changes"')).toBe(false);
      expect(isGitPushCommand('echo "git push origin main"')).toBe(false);
      expect(isGitPushCommand('# git push origin production')).toBe(false);

      // Adversarial inputs that triggered exponential backtracking in regex-based matching
      expect(isGitPushCommand(`git${' -A -A'.repeat(2000)} x`)).toBe(false);
      expect(isGitPushCommand(`git ${'"" -A '.repeat(2000)}x`)).toBe(false);
      expect(isGitPushCommand(`git ${'"" ---='.repeat(2000)}x`)).toBe(false);
    });
  });

  describe('top-level concurrency scanner', () => {
    it.each([
      [
        'block mapping with group and cancel-in-progress: false',
        'name: Cleanup\nconcurrency:\n  group: cleanup\n  cancel-in-progress: false\njobs:\n  clean:\n    runs-on: ubuntu-latest\n',
      ],
      [
        'block mapping with expression group and cancel-in-progress: true',
        'name: Copilot\nconcurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n  cancel-in-progress: true # cancel superseded\njobs:\n  copilot-setup-steps:\n    runs-on: ubuntu-latest\n',
      ],
      [
        'string shorthand concurrency group',
        'name: CI\nconcurrency: ci-${{ github.ref }}\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
      ],
      [
        'inline flow mapping with group',
        'name: CI\nconcurrency: { group: ci-main, cancel-in-progress: true }\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
      ],
    ])('accepts %s', (_label, yaml) => {
      expect(findTopLevelConcurrencyViolations(yaml, 'good.yml')).toEqual([]);
    });

    it.each([
      ['missing top-level concurrency', 'name: CI\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      [
        'only job-level concurrency',
        'name: CI\njobs:\n  build:\n    concurrency:\n      group: build\n    runs-on: ubuntu-latest\n',
      ],
      ['empty concurrency block', 'name: CI\nconcurrency:\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      ['empty flow mapping', 'name: CI\nconcurrency: {}\njobs:\n  build:\n    runs-on: ubuntu-latest\n'],
      [
        'block mapping missing group',
        'name: CI\nconcurrency:\n  cancel-in-progress: true\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
      ],
      [
        'block mapping with empty group',
        'name: CI\nconcurrency:\n  group: ""\n  cancel-in-progress: true\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
      ],
      [
        'commented-out top-level concurrency',
        'name: CI\n# concurrency:\n#   group: ci\njobs:\n  build:\n    runs-on: ubuntu-latest\n',
      ],
    ])('flags %s', (_label, yaml) => {
      expect(findTopLevelConcurrencyViolations(yaml, 'bad.yml')).toHaveLength(1);
    });
  });

  describe('job-level timeout-minutes scanner', () => {
    it.each([
      [
        'single job with integer timeout-minutes',
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 15\n    steps:\n      - run: echo ok\n',
      ],
      [
        'multiple jobs each with job-level timeout-minutes and step-level timeout-minutes',
        [
          'jobs:',
          '  generate:',
          '    runs-on: ubuntu-24.04',
          '    timeout-minutes: 20',
          '    steps:',
          '      - name: Install Playwright Chromium',
          '        timeout-minutes: 10',
          '        run: echo ok',
          '  publish:',
          '    runs-on: ubuntu-latest',
          '    timeout-minutes: 10 # explicit job timeout',
          '    steps:',
          '      - run: echo publish',
          '',
        ].join('\n'),
      ],
      [
        'job with expression timeout-minutes',
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: ${{ inputs.timeout }}\n    steps:\n      - run: echo ok\n',
      ],
    ])('accepts %s', (_label, yaml) => {
      expect(findMissingJobTimeoutViolations(yaml, 'good.yml')).toEqual([]);
    });

    it('flags a job that only sets step-level timeout-minutes and omits job-level timeout-minutes', () => {
      const workflow = [
        'jobs:',
        '  generate:',
        '    runs-on: ubuntu-24.04',
        '    steps:',
        '      - name: Install Playwright Chromium',
        '        timeout-minutes: 10',
        '        run: bash scripts/ci/install_playwright.sh chromium',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    timeout-minutes: 10',
        '    steps:',
        '      - run: echo done',
        '',
      ].join('\n');

      const violations = findMissingJobTimeoutViolations(workflow, 'readme-assets.yml');
      expect(violations).toHaveLength(1);
      expect(violations[0]).toContain('job "generate"');
    });

    it.each([
      [
        'job missing timeout-minutes',
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n',
      ],
      [
        'commented-out timeout-minutes',
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    # timeout-minutes: 10\n    steps:\n      - run: echo ok\n',
      ],
      [
        'zero timeout-minutes',
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: 0\n    steps:\n      - run: echo ok\n',
      ],
      [
        'negative timeout-minutes',
        'jobs:\n  build:\n    runs-on: ubuntu-latest\n    timeout-minutes: -5\n    steps:\n      - run: echo ok\n',
      ],
    ])('flags %s', (_label, yaml) => {
      expect(findMissingJobTimeoutViolations(yaml, 'bad.yml')).toHaveLength(1);
    });
  });

  describe('SHA-pin scanner', () => {
    const steps = (body: string) => `jobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n${body}`;

    it.each([
      [
        'external action pinned to a 40-char lowercase hex SHA with version comment',
        '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n',
      ],
      [
        'subpath action pinned to a 40-char lowercase hex SHA',
        '      - name: Subpath\n        uses: github/codeql-action/init@3d3c42e5aac5ba805825da76410c181273ba90b1\n',
      ],
      [
        'local composite action path starting with ./',
        '      - name: Setup Environment\n        uses: ./.github/actions/setup\n',
      ],
      [
        'uses: text inside a run block scalar or YAML comment',
        '      # uses: actions/checkout@v7\n      - name: Print example\n        run: |\n          echo "uses: actions/checkout@v7"\n',
      ],
    ])('accepts %s', (_label, body) => {
      expect(findUnpinnedActionViolations(steps(body), 'good.yml')).toEqual([]);
    });

    it('accepts pinned external actions in a composite action', () => {
      const action = [
        'runs:',
        '  using: composite',
        '  steps:',
        '    - name: Install pnpm',
        '      uses: pnpm/action-setup@ea17c68df8912ef543352723c149a84f56e3d413 # v6.1.0',
        '    - uses: ./.github/actions/helper',
        '',
      ].join('\n');
      expect(findUnpinnedActionViolations(action, '.github/actions/setup/action.yml')).toEqual([]);
    });

    it.each([
      ['floating major tag', '      - uses: actions/checkout@v7\n'],
      ['semver tag', '      - uses: actions/checkout@v7.0.1\n'],
      ['branch ref', '      - uses: actions/checkout@main\n'],
      ['short commit SHA', '      - uses: actions/checkout@3d3c42e\n'],
      ['uppercase hex SHA', '      - uses: actions/checkout@3D3C42E5AAC5BA805825DA76410C181273BA90B1\n'],
      ['non-hex 40-char ref', '      - uses: actions/checkout@zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz\n'],
      ['missing @ref', '      - uses: actions/checkout\n'],
    ])('flags %s', (_label, body) => {
      expect(findUnpinnedActionViolations(steps(body), 'bad.yml')).toHaveLength(1);
    });

    it('flags an unpinned external action inside a composite action', () => {
      const action = [
        'runs:',
        '  using: composite',
        '  steps:',
        '    - name: Install pnpm',
        '      uses: pnpm/action-setup@v6',
        '',
      ].join('\n');
      expect(findUnpinnedActionViolations(action, '.github/actions/setup/action.yml')).toHaveLength(1);
    });
  });
});
