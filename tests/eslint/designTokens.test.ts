import { ESLint, RuleTester } from 'eslint';
import path from 'node:path';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import * as eslintConfigModule from '../../eslint.config.js';
import rule from '../../eslint/rules/design-tokens.js';

const repoRoot = path.join(import.meta.dirname, '../..');
const languageOptions = { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } };
const ruleTester = new RuleTester({ languageOptions });

const at = (filename: string) => path.join(repoRoot, filename);
const FIXTURE_LEGACY_FILE = 'src/legacy/FixtureOnly.tsx';
const LEGACY_OPTION = [{ legacyFiles: [FIXTURE_LEGACY_FILE] }];

ruleTester.run('qrcraftly/design-tokens', rule, {
  valid: [
    // Semantic tokens in UI primitives.
    {
      code: '<div className="bg-surface text-fg-muted border-line ring-focus hover:bg-surface-hover" />',
      filename: at('src/components/ui/Thing.tsx'),
    },
    // Fixed-dark camera tokens are valid semantic tokens.
    {
      code: '<div className="bg-camera-surface border-camera-guide/80 border-camera-bracket" />',
      filename: at('src/components/transfer/receive/ReceiveViewport.tsx'),
    },
    // Palette colours only when a file is explicitly passed in legacyFiles.
    { code: '<p className="text-slate-600" />', filename: at(FIXTURE_LEGACY_FILE), options: LEGACY_OPTION },
    // Arbitrary layout values are allowed, and comments are never read.
    {
      code: '// e.g. text-[12px] or bg-slate-900\n<div className="max-h-[90vh] grid-cols-[30rem_minmax(0,1fr)]" />',
      filename: at('src/components/ui/Thing.tsx'),
    },
    { code: '/* bg-slate-900 */ const x = 1;', filename: at('src/a.ts') },
    // A plain string that is not a class list is not reported.
    { code: 'const label = "text-slate-600 is a class name";', filename: at('src/a.ts') },
    { code: '<div title="bg-[#000] text-slate-600" />', filename: at('src/a.tsx') },
    { code: 'other("bg-slate-800");', filename: at('src/a.ts') },
  ],
  invalid: [
    {
      // Raw palette colours in UI primitives.
      code: '<div className="bg-slate-800 text-teal-700 border-white/10 ring-indigo-600" />',
      filename: at('src/components/ui/Thing.tsx'),
      errors: [
        { messageId: 'rawPalette', line: 1, data: { value: 'bg-slate-800' } },
        { messageId: 'rawPalette', line: 1, data: { value: 'text-teal-700' } },
        { messageId: 'rawPalette', line: 1, data: { value: 'border-white/10' } },
        { messageId: 'rawPalette', line: 1, data: { value: 'ring-indigo-600' } },
      ],
    },
    {
      // Raw palette colours anywhere in src (#1366), including ReceiveViewport.tsx.
      code: '<p className="text-slate-600" />',
      filename: at('src/components/transfer/receive/ReceiveViewport.tsx'),
      errors: [{ messageId: 'rawPalette', line: 1, column: 15 }],
    },
    {
      // Arbitrary colour and size values anywhere in src, legacy files included.
      code: ['<><p className="text-[11px]" />', '<div className="bg-[#0a0f1d] border-[3px]" />', '<i className="shadow-[0_0_8px_#2dd4bf]" /></>'].join('\r\n'),
      filename: at(FIXTURE_LEGACY_FILE),
      options: LEGACY_OPTION,
      errors: [
        { messageId: 'arbitrary', line: 1 },
        { messageId: 'arbitrary', line: 2 },
        { messageId: 'arbitrary', line: 2 },
        { messageId: 'arbitrary', line: 3 },
      ],
    },
    {
      // Class helpers, conditional pieces and template quasis are checked too.
      code: 'const c = (on: boolean) => clsx("p-2", on ? "bg-red-500" : `text-[10px] ${on}`);',
      filename: at('src/a.ts'),
      errors: [
        { messageId: 'rawPalette', data: { value: 'bg-red-500' } },
        { messageId: 'arbitrary', data: { value: 'text-[10px]' } },
      ],
    },
  ],
});

describe('design token legacy list', () => {
  it('retires LEGACY_PALETTE_FILES and enforces design tokens on ReceiveViewport.tsx (#1615)', async () => {
    expect('LEGACY_PALETTE_FILES' in eslintConfigModule).toBe(false);
    const results = await new ESLint().lintText(
      'export const x = () => <div className="bg-slate-950" />;\n',
      { filePath: at('src/components/transfer/receive/ReceiveViewport.tsx') }
    );
    const designTokenErrors = results[0].messages.filter((m) => m.ruleId === 'qrcraftly/design-tokens');
    expect(designTokenErrors).toHaveLength(1);
  }, 30000);
});
