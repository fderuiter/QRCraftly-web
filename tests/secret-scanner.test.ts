import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  isFalsePositive,
  scanFile,
  runSecretScan,
  CLOUDFLARE_REGEX,
  SMTP_PASS_REGEX,
  SMTP_URI_REGEX,
  AWS_REGEX,
  STRIPE_REGEX,
  GITHUB_REGEX,
  GCP_REGEX,
  PRIVATE_KEY_REGEX,
} from '../scripts/secret-scanner.js';

describe('secret-scanner', () => {
  describe('isFalsePositive', () => {
    it('should identify environment variable references as false positives', () => {
      expect(isFalsePositive('process.env.CF_KEY')).toBe(true);
      expect(isFalsePositive('import.meta.env.CF_KEY')).toBe(true);
      expect(isFalsePositive('$CF_KEY')).toBe(true);
      expect(isFalsePositive('${CF_KEY}')).toBe(true);
    });

    it('should identify standard placeholder patterns as false positives', () => {
      expect(isFalsePositive('<your-cloudflare-token>')).toBe(true);
      expect(isFalsePositive('your_smtp_password')).toBe(true);
      expect(isFalsePositive('placeholder-token')).toBe(true);
      expect(isFalsePositive('dummy-value')).toBe(true);
    });

    it('should identify self-assignments as false positives', () => {
      expect(isFalsePositive('CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_TOKEN')).toBe(true);
      expect(isFalsePositive('SMTP_PASS', 'SMTP_PASS')).toBe(true);
      expect(isFalsePositive('smtp_password', 'smtp_password')).toBe(true);
    });

    it('should identify code evaluation terms as false positives', () => {
      expect(isFalsePositive('evaluateExpression', 'key')).toBe(true);
      expect(isFalsePositive('resolveExpression', 'cf_token')).toBe(true);
      expect(isFalsePositive('evaluateNode', 'api_key')).toBe(true);
      expect(isFalsePositive('getRegistryKeyForPath', 'key')).toBe(true);
      expect(isFalsePositive('setup-cloudflare', 'cloudflare')).toBe(true);
      expect(isFalsePositive('handleInputEvent', 'token')).toBe(true);
    });

    it('should NOT suppress arbitrary credential strings containing codeSubstring words', () => {
      expect(isFalsePositive('myevalsecret1234', 'SMTP_PASS')).toBe(false);
      expect(isFalsePositive('x9path2k7m8n4p1q2r3s', 'CF_API_TOKEN')).toBe(false);
      expect(isFalsePositive('tok_9876543210input98', 'API_TOKEN')).toBe(false);
      expect(isFalsePositive('sec_1234567890event12', 'API_SECRET')).toBe(false);
      expect(isFalsePositive('supersecretpathvalue', 'CF_API_TOKEN')).toBe(false);
    });

    it('should identify extremely short strings as false positives', () => {
      expect(isFalsePositive('123')).toBe(true);
      expect(isFalsePositive('   ')).toBe(true);
    });

    it('should identify legitimate dummy keys/secrets as NOT false positives', () => {
      expect(isFalsePositive('1234567890123456789012345678901234567', 'CF_API_KEY')).toBe(false);
      expect(isFalsePositive('mySecretSmtpPass123', 'SMTP_PASS')).toBe(false);
      expect(isFalsePositive('mail.pass-42', 'SMTP_PASS')).toBe(false);
      expect(isFalsePositive('correct(horse)', 'SMTP_PASS')).toBe(false);
    });
  });

  describe('Regex Patterns', () => {
    it('should match standard SMTP connection strings', () => {
      const line = 'const smtpUrl = "smtp://username:my_secure_password@smtp.mailtrap.io:2525";';
      const match = line.match(SMTP_URI_REGEX);
      expect(match).not.toBeNull();
      expect(match![1]).toBe('my_secure_password');
    });

    it('should match SMTP passwords/keys assignment', () => {
      const line = 'SMTP_PASS="super_secret_smtp_password"';
      const match = line.match(SMTP_PASS_REGEX);
      expect(match).not.toBeNull();
      expect(match![3]).toBe('super_secret_smtp_password');

      // Test expanded SMTP alias assignments
      const mailPassLine = 'mail_pass = "mySecretSmtpPass123"';
      const mailPassMatch = mailPassLine.match(SMTP_PASS_REGEX);
      expect(mailPassMatch).not.toBeNull();
      expect(mailPassMatch![3]).toBe('mySecretSmtpPass123');

      const smtpPasswordLine = 'smtp_password = "anotherSecurePass"';
      const smtpPasswordMatch = smtpPasswordLine.match(SMTP_PASS_REGEX);
      expect(smtpPasswordMatch).not.toBeNull();
      expect(smtpPasswordMatch![3]).toBe('anotherSecurePass');
    });

    it('should match Cloudflare API keys and tokens assignment', () => {
      const line1 = 'const CLOUDFLARE_API_KEY = "1234567890123456789012345678901234567";';
      const match1 = line1.match(CLOUDFLARE_REGEX);
      expect(match1).not.toBeNull();
      expect(match1![4]).toBe('1234567890123456789012345678901234567');

      const line2 = 'cf_token: "abcdefghijklmnopqrstuvwxyz0123456789abcd"';
      const match2 = line2.match(CLOUDFLARE_REGEX);
      expect(match2).not.toBeNull();
      expect(match2![4]).toBe('abcdefghijklmnopqrstuvwxyz0123456789abcd');

      // Test expanded Cloudflare generic token/key assignments
      const genericTokenLine = 'const api_token = "abcdefghijklmnopqrstuvwxyz0123456789abcd"';
      const genericTokenMatch = genericTokenLine.match(CLOUDFLARE_REGEX);
      expect(genericTokenMatch).not.toBeNull();
      expect(genericTokenMatch![4]).toBe('abcdefghijklmnopqrstuvwxyz0123456789abcd');
    });

    it('should match AWS Access Keys', () => {
      const line = 'const awsKey = "AKIA1234567890123456";';
      const match = line.match(AWS_REGEX);
      expect(match).not.toBeNull();
      expect(match![1]).toBe('AKIA1234567890123456');
    });

    it('should match Stripe API keys', () => {
      const livePrefix = 'sk_l' + 'ive_';
      const testPrefix = 'rk_t' + 'est_';
      const key1 = livePrefix + '123456789012345678901234';
      const key2 = testPrefix + 'abcdefghijklmnopqrstuvwx';

      const line1 = `const stripeKey = "${key1}";`;
      const match1 = line1.match(STRIPE_REGEX);
      expect(match1).not.toBeNull();
      expect(match1![1]).toBe(key1);

      const line2 = `stripe_test: "${key2}"`;
      const match2 = line2.match(STRIPE_REGEX);
      expect(match2).not.toBeNull();
      expect(match2![1]).toBe(key2);
    });

    it('should match GitHub Personal Access Tokens', () => {
      const line1 = 'const githubToken = "ghp_123456789012345678901234567890123456";';
      const match1 = line1.match(GITHUB_REGEX);
      expect(match1).not.toBeNull();
      expect(match1![1]).toBe('ghp_123456789012345678901234567890123456');

      const line2 = 'const fineGrained = "github_pat_1234567890123456789012_34567890abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxy";';
      const match2 = line2.match(GITHUB_REGEX);
      expect(match2).not.toBeNull();
      expect(match2![1]).toBe('github_pat_1234567890123456789012_34567890abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxy');
    });

    it('should match Google Cloud or Firebase API Keys', () => {
      const line = 'const gcpKey = "AIzaSyAz1234567890abcdefghijklmnopqrstu";';
      const match = line.match(GCP_REGEX);
      expect(match).not.toBeNull();
      expect(match![1]).toBe('AIzaSyAz1234567890abcdefghijklmnopqrstu');
    });

    it('should match PEM private key headers', () => {
      const pkcs8Key = '-----BEGIN PRIVATE KEY-----';
      const rsaKey = '-----BEGIN RSA PRIVATE KEY-----';
      const ecKey = '-----BEGIN EC PRIVATE KEY-----';
      const certificate = '-----BEGIN CERTIFICATE-----';

      expect(pkcs8Key.match(PRIVATE_KEY_REGEX)).not.toBeNull();
      expect(rsaKey.match(PRIVATE_KEY_REGEX)).not.toBeNull();
      expect(ecKey.match(PRIVATE_KEY_REGEX)).not.toBeNull();
      expect(certificate.match(PRIVATE_KEY_REGEX)).toBeNull();
    });
    it('should export stateless non-global regex constants', () => {
      const exportedRegexes = [
        SMTP_URI_REGEX,
        SMTP_PASS_REGEX,
        CLOUDFLARE_REGEX,
        AWS_REGEX,
        STRIPE_REGEX,
        GITHUB_REGEX,
        GCP_REGEX,
        PRIVATE_KEY_REGEX,
      ];
      for (const regex of exportedRegexes) {
        expect(regex.global).toBe(false);
      }
    });
  });

  describe('scanFile', () => {
    let fixtureDir = '';
    let tempFileWithSecret = '';
    let tempFileClean = '';

    beforeAll(() => {
      fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-secret-scanner-fixtures-'));
      tempFileWithSecret = path.join(fixtureDir, 'secret-fixture.ts');
      tempFileClean = path.join(fixtureDir, 'clean-fixture.ts');

      const livePrefix = 'sk_l' + 'ive_';
      const stripeSecret = livePrefix + '123456789012345678901234';

      fs.writeFileSync(
        tempFileWithSecret,
        `
        // File containing simulated dummy secrets
        const config = {
          cloudflare_api_key: "1234567890123456789012345678901234567",
          smtp_password: "mySecretSmtpPass123",
          smtp_uri: "smtp://user:superSecretPassword@smtp.example.com",
          aws_key: "AKIA1234567890123456",
          stripe_key: "${stripeSecret}",
          github_token: "ghp_123456789012345678901234567890123456",
          gcp_key: "AIzaSyAz1234567890abcdefghijklmnopqrstu",
          private_key: "-----BEGIN RSA PRIVATE KEY-----",
        };
        `,
        'utf8'
      );

      fs.writeFileSync(
        tempFileClean,
        `
        // File containing safe, placeholder secrets and environment variable references
        const config = {
          cloudflare_api_key: process.env.CLOUDFLARE_API_KEY,
          smtp_password: "<your-smtp-password>",
          smtp_uri: "smtp://user:\${process.env.SMTP_PASSWORD}@smtp.example.com",
          aws_key: "AKIA_PLACEHOLDER",
          stripe_key: "sk_live_placeholder_key",
          github_token: "ghp_placeholder_token",
          gcp_key: "AIzaSy_placeholder",
          certificate: "-----BEGIN CERTIFICATE-----",
        };
        `,
        'utf8'
      );
    });

    afterAll(() => {
      if (fixtureDir && fs.existsSync(fixtureDir)) {
        fs.rmSync(fixtureDir, { recursive: true, force: true });
      }
    });

    it('should successfully detect all secrets in a file with secrets', () => {
      const findings = scanFile(tempFileWithSecret);
      expect(findings.length).toBe(12);

      const types = findings.map(f => f.type);
      expect(types).toContain('Cloudflare API Secret/Token');
      expect(types).toContain('SMTP Password/Credential Assignment');
      expect(types).toContain('SMTP URI Connection String');
      expect(types).toContain('AWS Access Key ID');
      expect(types).toContain('Stripe API Key');
      expect(types).toContain('GitHub Personal Access Token');
      expect(types).toContain('Google Cloud or Firebase API Key');
      expect(types).toContain('Private Key');
    });

    it('should ignore all patterns in a clean file', () => {
      const findings = scanFile(tempFileClean);
      expect(findings.length).toBe(0);
    });

    it('should scan files under .github/, .githooks/, and prefix-colliding root paths', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-secret-scanner-'));
      const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);
      const secretPayload = 'const awsKey = "AKIA1234567890123456";\n';

      try {
        const scannedFixtures = [
          path.join(tmpDir, '.github', 'workflows', 'ci-scan-check.yml'),
          path.join(tmpDir, '.githooks', 'pre-commit-check'),
          path.join(tmpDir, 'build-config.yml'),
        ];

        for (const fixturePath of scannedFixtures) {
          fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
          fs.writeFileSync(fixturePath, secretPayload, 'utf8');

          const findings = scanFile(fixturePath);
          expect(findings.length).toBeGreaterThan(0);
          expect(findings.map((f) => f.type)).toContain('AWS Access Key ID');
        }
      } finally {
        cwdSpy.mockRestore();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('should still exclude files inside exact excluded directories including nested ones', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-secret-scanner-'));
      const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);
      const secretPayload = 'const awsKey = "AKIA1234567890123456";\n';

      try {
        const excludedFixtures = [
          path.join(tmpDir, '.git', 'config'),
          path.join(tmpDir, 'sub', '.git', 'config'),
          path.join(tmpDir, 'node_modules', 'pkg', 'index.js'),
          path.join(tmpDir, 'packages', 'app', 'node_modules', 'pkg', 'index.js'),
        ];

        for (const fixturePath of excludedFixtures) {
          fs.mkdirSync(path.dirname(fixturePath), { recursive: true });
          fs.writeFileSync(fixturePath, secretPayload, 'utf8');

          expect(scanFile(fixturePath)).toEqual([]);
        }
      } finally {
        cwdSpy.mockRestore();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('should detect high-confidence keys even when they contain codeSubstrings and exit 1 via runSecretScan', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-secret-scanner-hc-'));
      const livePrefix = 'sk_l' + 'ive_';
      const cases = [
        {
          name: 'aws-eval.ts',
          content: 'const k = "AKIAEVALPATH12345678";\n',
          expectedType: 'AWS Access Key ID',
        },
        {
          name: 'stripe-input.ts',
          content: `const k = "${livePrefix}evalpathinputevent123456";\n`,
          expectedType: 'Stripe API Key',
        },
        {
          name: 'github-event.ts',
          content: 'const k = "ghp_evalpathinputevent123456789012345678";\n',
          expectedType: 'GitHub Personal Access Token',
        },
        {
          name: 'gcp-path.ts',
          content: 'const k = "AIzaSy_eval_path_input_event_1234567890";\n',
          expectedType: 'Google Cloud or Firebase API Key',
        },
        {
          name: 'pem-eval.ts',
          content: 'const k = "-----BEGIN EVAL PRIVATE KEY-----";\n',
          expectedType: 'Private Key',
        },
      ];

      try {
        for (const testCase of cases) {
          const fixturePath = path.join(tmpDir, testCase.name);
          fs.writeFileSync(fixturePath, testCase.content, 'utf8');

          const findings = scanFile(fixturePath);
          expect(findings.map((f) => f.type)).toContain(testCase.expectedType);

          const exitCodes: number[] = [];
          const stderrLines: string[] = [];
          const code = runSecretScan({
            files: [fixturePath],
            exit: (c?: number) => {
              exitCodes.push(c ?? 0);
            },
            writeError: (line: string) => stderrLines.push(line),
          });
          expect(code).toBe(1);
          expect(exitCodes).toEqual([1]);
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('should evaluate every match on a line so an earlier placeholder cannot hide a later credential', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-secret-scanner-multi-'));
      const livePrefix = 'sk_l' + 'ive_';
      const stripeSecret = livePrefix + '123456789012345678901234';
      const fixturePath = path.join(tmpDir, 'multi-match.ts');

      fs.writeFileSync(
        fixturePath,
        [
          'const a = "smtp://u:placeholder@host.local"; const b = "smtp://u:realSmtpSecret99@prod.local";',
          'const c = { smtp_password: "placeholder", mail_pass: "realMailSecret42" };',
          'const d = { cf_token: "placeholder_token_value", api_token: "9f8e7d6c5b4a3210fedcba9876543210" };',
          'const e = ["AKIA1111111111111111", "AKIA2222222222222222"];',
          `const f = ["${livePrefix}placeholder_short", "${stripeSecret}"];`,
          'const g = ["ghp_placeholder", "ghp_123456789012345678901234567890123456"];',
          'const h = ["AIzaSy_placeholder", "AIzaSyAz1234567890abcdefghijklmnopqrstu"];',
          'const i = ["-----BEGIN CERTIFICATE-----", "-----BEGIN RSA PRIVATE KEY-----"];',
        ].join('\n'),
        'utf8'
      );

      try {
        const findings = scanFile(fixturePath);
        const byType = (type: string) => findings.filter((f) => f.type === type).map((f) => f.secret);

        expect(byType('SMTP URI Connection String')).toEqual(['realSmtpSecret99']);
        expect(byType('SMTP Password/Credential Assignment')).toEqual(['realMailSecret42']);
        expect(byType('Cloudflare API Secret/Token')).toEqual(['9f8e7d6c5b4a3210fedcba9876543210']);
        expect(byType('AWS Access Key ID')).toEqual(['AKIA1111111111111111', 'AKIA2222222222222222']);
        expect(byType('Stripe API Key')).toEqual([stripeSecret]);
        expect(byType('GitHub Personal Access Token')).toEqual(['ghp_123456789012345678901234567890123456']);
        expect(byType('Google Cloud or Firebase API Key')).toEqual(['AIzaSyAz1234567890abcdefghijklmnopqrstu']);
        expect(byType('Private Key')).toEqual(['-----BEGIN RSA PRIVATE KEY-----']);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('should scan *.test.* and *.spec.* files for high-confidence keys while skipping generic assignment rules', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-secret-scanner-tests-'));
      const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);

      try {
        const testFileWithAws = path.join(tmpDir, 'src', 'feature.test.ts');
        const specFileWithPem = path.join(tmpDir, 'e2e', 'auth.spec.ts');
        const testFileWithGenericOnly = path.join(tmpDir, 'src', 'form.test.tsx');

        fs.mkdirSync(path.dirname(testFileWithAws), { recursive: true });
        fs.mkdirSync(path.dirname(specFileWithPem), { recursive: true });

        fs.writeFileSync(
          testFileWithAws,
          [
            'const password = "short";',
            'const api_token = "9f8e7d6c5b4a3210fedcba9876543210";',
            'const aws = "AKIA1234567890123456";',
          ].join('\n'),
          'utf8'
        );
        fs.writeFileSync(specFileWithPem, 'const pem = "-----BEGIN PRIVATE KEY-----";\n', 'utf8');
        fs.writeFileSync(
          testFileWithGenericOnly,
          [
            'const smtp_password = "mySecretSmtpPass123";',
            'const cf_token = "9f8e7d6c5b4a3210fedcba9876543210";',
            'const uri = "smtp://user:superSecretPassword@smtp.example.com";',
          ].join('\n'),
          'utf8'
        );

        const awsFindings = scanFile(testFileWithAws);
        expect(awsFindings).toHaveLength(1);
        expect(awsFindings[0].type).toBe('AWS Access Key ID');

        const pemFindings = scanFile(specFileWithPem);
        expect(pemFindings).toHaveLength(1);
        expect(pemFindings[0].type).toBe('Private Key');

        expect(scanFile(testFileWithGenericOnly)).toEqual([]);
      } finally {
        cwdSpy.mockRestore();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('should support audited single-line inline allowlist comments only when a non-empty reason is present', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrcraftly-secret-scanner-allow-'));
      const fixturePath = path.join(tmpDir, 'allowlist.test.ts');

      fs.writeFileSync(
        fixturePath,
        [
          'const allowedLine = "AKIA1111111111111111"; // secret-scanner: allow -- synthetic fixture',
          'const nextLineNotAllowed = "AKIA2222222222222222";',
          'const allowedBlock = "AKIA3333333333333333"; /* secret-scanner: allow -- synthetic block fixture */',
          'const allowedHtml = "AKIA4444444444444444"; <!-- secret-scanner: allow -- synthetic html fixture -->',
          'const allowedHash = "AKIA5555555555555555"; # secret-scanner: allow -- synthetic yaml fixture',
          'const missingReason1 = "AKIA6666666666666666"; // secret-scanner: allow',
          'const missingReason2 = "AKIA7777777777777777"; // secret-scanner: allow --',
          'const missingReason3 = "AKIA8888888888888888"; // secret-scanner: allow --    ',
          'const missingReason4 = "AKIA9999999999999999"; /* secret-scanner: allow --    */',
        ].join('\n'),
        'utf8'
      );

      try {
        const findings = scanFile(fixturePath);
        expect(findings.map((f) => f.secret)).toEqual([
          'AKIA2222222222222222',
          'AKIA6666666666666666',
          'AKIA7777777777777777',
          'AKIA8888888888888888',
          'AKIA9999999999999999',
        ]);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('fail-closed error handling', () => {
    it('rethrows non-ENOENT fs.statSync errors instead of returning empty findings', () => {
      const target = path.resolve('package.json');
      const statSpy = vi.spyOn(fs, 'statSync').mockImplementation(() => {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      });
      try {
        expect(() => scanFile(target)).toThrow('EACCES');
      } finally {
        statSpy.mockRestore();
      }
    });

    it('returns empty findings when fs.statSync throws ENOENT', () => {
      const target = path.resolve('package.json');
      const statSpy = vi.spyOn(fs, 'statSync').mockImplementation(() => {
        throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
      });
      try {
        expect(scanFile(target)).toEqual([]);
      } finally {
        statSpy.mockRestore();
      }
    });

    it('exits 1 and prints diagnostics to stderr when a file scan throws', () => {
      const exitCodes: number[] = [];
      const stderrLines: string[] = [];
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const code = runSecretScan({
          files: ['package.json'],
          scan: () => {
            throw Object.assign(new Error('EIO: read error'), { code: 'EIO' });
          },
          exit: (c?: number) => {
            exitCodes.push(c ?? 0);
          },
          writeError: (line: string) => stderrLines.push(line),
        });
        expect(code).toBe(1);
        expect(exitCodes).toEqual([1]);
        expect(stderrLines.join('\n')).toContain('Secret Scanner ERROR');
        expect(stderrLines.join('\n')).toContain('EIO');
      } finally {
        logSpy.mockRestore();
      }
    });
  });
});
