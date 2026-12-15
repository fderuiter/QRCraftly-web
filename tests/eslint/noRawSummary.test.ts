import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule, { DISCLOSURE_PRIMITIVE_PATH } from '../../eslint/rules/no-raw-summary.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const languageOptions = { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } };
const ruleTester = new RuleTester({ languageOptions });

describe('qrcraftly/no-raw-summary', () => {
  ruleTester.run('no-raw-summary', rule, {
    valid: [
      {
        code: '<details><summary>Allowed inside primitive</summary><p>Body</p></details>',
        filename: '/repo/src/components/ui/Disclosure.tsx',
      },
      {
        code: '<details><summary>Allowed with relative path</summary><p>Body</p></details>',
        filename: 'src/components/ui/Disclosure.tsx',
      },
      {
        code: '<details><summary>Allowed with backslash separators</summary><p>Body</p></details>',
        filename: 'repo\\src\\components\\ui\\Disclosure.tsx',
      },
      {
        code: '<Disclosure summary="On-screen text"><p>Transcript</p></Disclosure>',
        filename: '/repo/src/pages/videos/+Page.tsx',
      },
    ],
    invalid: [
      {
        code: '<details><summary>On-screen text</summary><p>Transcript</p></details>',
        filename: '/repo/src/pages/videos/+Page.tsx',
        errors: [{ messageId: 'noRawSummary', data: { primitive: DISCLOSURE_PRIMITIVE_PATH } }],
      },
      {
        code: '<details><summary className="cursor-pointer">What is this?</summary><p>Help</p></details>',
        filename: '/repo/src/components/arcade/ScanHud.tsx',
        errors: [{ messageId: 'noRawSummary', data: { primitive: DISCLOSURE_PRIMITIVE_PATH } }],
      },
      {
        code: '<details><summary>Recent scans</summary></details>',
        filename: 'repo\\src\\components\\scanner\\ScanHistoryList.tsx',
        errors: [{ messageId: 'noRawSummary', data: { primitive: DISCLOSURE_PRIMITIVE_PATH } }],
      },
    ],
  });
});
