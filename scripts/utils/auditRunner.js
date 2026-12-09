import path from 'path';

/**
 * Formats a file path as a deterministic POSIX relative path from `rootDir` when inside it.
 *
 * @param {string} filePath
 * @param {string} [rootDir]
 * @returns {string}
 */
export function formatAuditPath(filePath, rootDir = process.cwd()) {
  const normalizedInput = String(filePath).replace(/\\/g, '/');
  const absolutePath = path.resolve(rootDir, filePath);
  const relativePath = path.relative(rootDir, absolutePath).replace(/\\/g, '/');
  if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    return normalizedInput;
  }
  return relativePath;
}

/**
 * Prints structured scan error diagnostics to `stderr` (or a custom writer).
 *
 * @param {string} auditorName
 * @param {Array<{ file: string, message: string, code: string | undefined, error: unknown }>} errors
 * @param {(line: string) => void} [writeError]
 */
function reportAuditErrors(auditorName, errors, writeError = (line) => console.error(line)) {
  writeError(`\n❌ [${auditorName} ERROR] Encountered ${errors.length} scan error(s) (failing closed):\n`);
  for (const err of errors) {
    writeError(`📍 File:    ${err.file}`);
    if (err.code) {
      writeError(`🏷️  Code:    ${err.code}`);
    }
    writeError(`💥 Error:   ${err.message}`);
    writeError('--------------------------------------------------\n');
  }
}

/**
 * Runs a per-file scanner across `files`, collecting policy findings and scan errors separately.
 * Prints structured error diagnostics to `stderr` and returns exit code `1` on any finding or
 * scan error so auditors fail closed.
 *
 * @template TFinding
 * @param {{
 *   auditorName: string,
 *   files: Iterable<string>,
 *   scanFile: (filePath: string) => TFinding[] | null | undefined,
 *   rootDir?: string,
 *   extraFindingsCount?: number,
 *   writeError?: (line: string) => void,
 * }} options
 * @returns {{
 *   findings: TFinding[],
 *   errors: Array<{ file: string, message: string, code: string | undefined, error: unknown }>,
 *   exitCode: 0 | 1,
 * }}
 */
export function runFileAudit({
  auditorName,
  files,
  scanFile,
  rootDir = process.cwd(),
  extraFindingsCount = 0,
  writeError = (line) => console.error(line),
}) {
  /** @type {TFinding[]} */
  const findings = [];
  /** @type {Array<{ file: string, message: string, code: string | undefined, error: unknown }>} */
  const errors = [];

  for (const file of files) {
    try {
      const fileFindings = scanFile(file);
      if (Array.isArray(fileFindings) && fileFindings.length > 0) {
        findings.push(...fileFindings);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code =
        error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
          ? error.code
          : undefined;
      errors.push({
        file: formatAuditPath(file, rootDir),
        message,
        code,
        error,
      });
    }
  }

  if (errors.length > 0) {
    reportAuditErrors(auditorName, errors, writeError);
  }

  const exitCode = findings.length > 0 || errors.length > 0 || extraFindingsCount > 0 ? 1 : 0;
  return { findings, errors, exitCode };
}
