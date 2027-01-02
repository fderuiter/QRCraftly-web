import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execBinary, execFile, resolveBash } from './utils/execHelper';

const repoRoot = path.join(import.meta.dirname, '..');
const wizardsDir = path.join(repoRoot, 'scripts', 'wizards');

describe('Interactive DX Wizards', () => {
  it('should find all core wizards in scripts/wizards/', () => {
    expect(fs.existsSync(wizardsDir)).toBe(true);
    const wizards = fs.readdirSync(wizardsDir).filter(f => f.endsWith('.sh'));
    expect(wizards).toContain('setup-cloudflare.sh');
    expect(wizards).toContain('setup-github-ci.sh');
    expect(wizards).toContain('setup-local-dev.sh');
  });

  it('matches the static-only Workers Static Assets deployment (no Pages project, KV, D1 or Turnstile)', () => {
    const content = fs.readFileSync(path.join(wizardsDir, 'setup-cloudflare.sh'), 'utf8');
    const stagesSection = content.split('# STAGES:')[1] || '';
    expect(stagesSection).not.toMatch(/Pages project|CLOUDFLARE_PAGES_PROJECT_NAME/);
    expect(stagesSection).not.toMatch(/\bKV\b|CLOUDFLARE_KV_NAMESPACE_ID/);
    expect(stagesSection).not.toMatch(/\bD1\b|d1 create/);
    expect(stagesSection).not.toMatch(/TURNSTILE/);
  });

  it('setup-local-dev.sh uses local setup copy, corepack enable, and non-watching vitest run', () => {
    const content = fs.readFileSync(path.join(wizardsDir, 'setup-local-dev.sh'), 'utf8');
    expect(content).not.toContain('You drive the browser');
    expect(content).not.toContain('npm i -g pnpm');
    expect(content).toContain('corepack enable');
    expect(content).toContain('nvm use');
    expect(content).toContain('^22.22.2 || >=24.15.0');
    expect(content).toContain('>=11.1.3');
    expect(content).toContain('pnpm exec vitest run');
    expect(content).not.toMatch(/\bpnpm test\b/);
  });

  it('setup-local-dev.sh validates Node.js and pnpm versions against package.json engines constraints', () => {
    const bashBinary = resolveBash();
    const runWithMockTools = (nodeVersion: string, pnpmVersion: string): string => {
      const tmpBin = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-toolchain-'));
      try {
        const nodeShim = path.join(tmpBin, 'node');
        const pnpmShim = path.join(tmpBin, 'pnpm');
        fs.writeFileSync(nodeShim, `#!/usr/bin/env bash\necho "${nodeVersion}"\n`, { mode: 0o755 });
        fs.writeFileSync(
          pnpmShim,
          `#!/usr/bin/env bash\nif [[ "\${1:-}" == "-v" ]]; then echo "${pnpmVersion}"; fi\nexit 0\n`,
          { mode: 0o755 }
        );
        return execFile(bashBinary, ['scripts/wizards/setup-local-dev.sh'], {
          cwd: repoRoot,
          input: '\n\n\nn\n',
          env: {
            ...process.env,
            PATH: `${tmpBin}${path.delimiter}${process.env.PATH || ''}`,
          },
        });
      } finally {
        fs.rmSync(tmpBin, { recursive: true, force: true });
      }
    };

    const valid22 = runWithMockTools('v22.22.2', '11.1.3');
    expect(valid22).toContain('✓ Detected Node.js: v22.22.2');
    expect(valid22).toContain('✓ Detected pnpm: 11.1.3');
    expect(valid22).not.toContain('does not satisfy package.json engines');

    const valid24 = runWithMockTools('v24.15.0', '12.0.0');
    expect(valid24).toContain('✓ Detected Node.js: v24.15.0');
    expect(valid24).toContain('✓ Detected pnpm: 12.0.0');
    expect(valid24).not.toContain('does not satisfy package.json engines');

    const invalidBoth = runWithMockTools('v22.22.1', '11.1.2');
    expect(invalidBoth).toContain('Detected Node.js v22.22.1 does not satisfy package.json engines');
    expect(invalidBoth).toContain("Run 'nvm use'");
    expect(invalidBoth).toContain('Detected pnpm 11.1.2 does not satisfy package.json engines');
    expect(invalidBoth).toContain("Run 'corepack enable'");

    const invalidNode23 = runWithMockTools('v23.11.0', '11.1.3');
    expect(invalidNode23).toContain('Detected Node.js v23.11.0 does not satisfy package.json engines');
    expect(invalidNode23).toContain('✓ Detected pnpm: 11.1.3');

    const invalidNode24 = runWithMockTools('v24.14.9', '10.30.0');
    expect(invalidNode24).toContain('Detected Node.js v24.14.9 does not satisfy package.json engines');
    expect(invalidNode24).toContain('Detected pnpm 10.30.0 does not satisfy package.json engines');
  }, 30000);

  it('setup-local-dev.sh reports optional semgrep and shellcheck availability without failing Node-only setups', () => {
    const bashBinary = resolveBash();
    const runWizardWithPath = (includeScanners: boolean): string => {
      const tmpBin = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-scanners-'));
      try {
        fs.writeFileSync(path.join(tmpBin, 'node'), '#!/bin/sh\necho "v22.22.2"\n', { mode: 0o755 });
        fs.writeFileSync(
          path.join(tmpBin, 'pnpm'),
          '#!/bin/sh\nif [ "${1:-}" = "-v" ]; then echo "11.1.3"; fi\nexit 0\n',
          { mode: 0o755 },
        );
        if (includeScanners) {
          fs.writeFileSync(path.join(tmpBin, 'semgrep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
          fs.writeFileSync(path.join(tmpBin, 'shellcheck'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
        }
        return execFile(bashBinary, ['-c', 'PATH="$1"; . scripts/wizards/setup-local-dev.sh', '_', tmpBin], {
          cwd: repoRoot,
          input: '\n\n\nn\n',
        });
      } finally {
        fs.rmSync(tmpBin, { recursive: true, force: true });
      }
    };

    const nodeOnlyOutput = runWizardWithPath(false);
    expect(nodeOnlyOutput).toContain('✓ Setup complete');
    expect(nodeOnlyOutput).toContain("Optional: 'semgrep' is not on PATH");
    expect(nodeOnlyOutput).toContain('pip install --require-hashes -r requirements.txt');
    expect(nodeOnlyOutput).toContain("Optional: 'shellcheck' is not on PATH");
    expect(nodeOnlyOutput).toContain('brew install shellcheck');
    expect(nodeOnlyOutput).not.toContain('still to do by hand:');

    const fullParityOutput = runWizardWithPath(true);
    expect(fullParityOutput).toContain('✓ Setup complete');
    expect(fullParityOutput).toContain('✓ Detected semgrep on PATH');
    expect(fullParityOutput).toContain('✓ Detected shellcheck on PATH');
    expect(fullParityOutput).not.toContain("Optional: 'semgrep' is not on PATH");
    expect(fullParityOutput).not.toContain("Optional: 'shellcheck' is not on PATH");
  }, 30000);

  const wizardFiles = ['setup-cloudflare.sh', 'setup-github-ci.sh', 'setup-local-dev.sh'];

  wizardFiles.forEach(file => {
    describe(`Wizard: ${file}`, () => {
      const filePath = path.join(wizardsDir, file);

      it('should exist and be non-empty', () => {
        expect(fs.existsSync(filePath)).toBe(true);
        const content = fs.readFileSync(filePath, 'utf8');
        expect(content.length).toBeGreaterThan(100);
      });

      it('should have consistent wizard library structure', () => {
        const content = fs.readFileSync(filePath, 'utf8');
        expect(content).toContain('#!/usr/bin/env bash');
        expect(content).toContain('# STAGES: author this section.');
        expect(content).toContain('finish');

        const stagesSection = content.split('# STAGES:')[1] || '';
        const totalStagesMatch = stagesSection.match(/TOTAL_STAGES=(\d+)/);
        expect(totalStagesMatch).not.toBeNull();
        const totalStages = parseInt(totalStagesMatch![1], 10);
        expect(totalStages).toBeGreaterThan(0);

        const stageMatches = content.match(/^stage\s+"[^"]+"/gm);
        expect(stageMatches).not.toBeNull();
        expect(stageMatches!.length).toBe(totalStages);
      });

      it(
        'should pass bash static syntax check (bash -n)',
        () => {
          const bashBinary = resolveBash();
          const relativePath = `scripts/wizards/${file}`;
          const output = execBinary(bashBinary, ['-n', relativePath], { cwd: repoRoot });
          expect(output).toBeDefined();
        },
        30000
      );
    });
  });

  describe('Wizard Runner (scripts/run_wizard.js)', () => {
    const runnerPath = path.join(repoRoot, 'scripts', 'run_wizard.js').replace(/\\/g, '/');

    it('should display help and list available wizards when invoked with --help', () => {
      const output = execBinary('node', [runnerPath, '--help']);
      expect(output).toContain('QRCraftly DX Interactive Wizards');
      expect(output).toContain('setup-cloudflare');
      expect(output).toContain('setup-github-ci');
      expect(output).toContain('setup-local-dev');
    });

    it('should exit with code 1 and error message when wizard is not found', () => {
      expect(() => {
        execBinary('node', [runnerPath, 'non-existent-wizard']);
      }).toThrow();
    });
  });
});
