import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from '../../eslint/rules/label-in-name.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const languageOptions = { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } };
const ruleTester = new RuleTester({ languageOptions });

describe('qrcraftly/label-in-name', () => {
  ruleTester.run('label-in-name', rule, {
    valid: [
      // Plain visible text with no aria-label override.
      '<Button onClick={fn}>Save as template</Button>',
      '<button type="button"><Icon aria-hidden="true" />Export CSV</button>',
      // Icon-only button has no visible text, so aria-label is required and valid.
      '<Button iconOnly aria-label="Close dialog"><X aria-hidden="true" /></Button>',
      '<button aria-label="Delete item"><svg /></button>',
      // Accessible name starts with / includes the visible text (case-insensitive, whitespace normalized).
      '<Button aria-label="Export CSV (all rows)">Export CSV</Button>',
      '<a href="/docs" aria-label="Read more about security">Read more</a>',
      '<div role="button" aria-label="Reset settings">Reset</div>',
      // Non-interactive container elements with landmark aria-label are ignored.
      '<section aria-label="Filters"><p>Filter options</p></section>',
      '<nav aria-label="Primary"><a href="/">Home</a></nav>',
      '<ScrollableRegion aria-label="Unusual addresses"><ul><li>Row 1</li></ul></ScrollableRegion>',
      // Visually hidden sr-only text is not visible text.
      '<Button aria-label="Close"><span className="sr-only">Dismiss modal</span><X aria-hidden="true" /></Button>',
      // Dynamic children cannot be statically verified (covered by runtime axe-core).
      '<Button aria-label="Custom">{dynamicLabel}</Button>',
      // SegmentedOption objects where ariaLabel includes visible text or label has no static text.
      'const opts = [{ value: "a", label: "Save", ariaLabel: "Save changes" }];',
      'const opts = [{ value: "a", label: "L", ariaLabel: "L (Low)" }];',
      'const opts = [{ value: "a", label: <Icon aria-hidden="true" />, ariaLabel: "Grid view" }];',
      'const opts = [{ value: "a", label: "1 Plasma" }];',
    ],
    invalid: [
      {
        code: '<Button aria-label="Save current visual settings as brand template"><BookmarkPlus /><span>Save as template</span></Button>',
        errors: [{ messageId: 'mismatch', data: { ariaLabel: 'Save current visual settings as brand template', visibleText: 'Save as template' } }],
      },
      {
        code: '<Button aria-label="Export scan history as CSV"><Download aria-hidden="true" />Export CSV</Button>',
        errors: [{ messageId: 'mismatch', data: { ariaLabel: 'Export scan history as CSV', visibleText: 'Export CSV' } }],
      },
      {
        code: '<Button aria-label="Start file transfer">{checking ? "Checking QR…" : "Start transfer"}</Button>',
        errors: [{ messageId: 'mismatch' }],
      },
      {
        code: '<button aria-label="Swap payload and filename columns">Swap Columns</button>',
        errors: [{ messageId: 'mismatch', data: { ariaLabel: 'Swap payload and filename columns', visibleText: 'Swap Columns' } }],
      },
      {
        code: '<a href="/about" aria-label="Learn about our team">About us</a>',
        errors: [{ messageId: 'mismatch', data: { ariaLabel: 'Learn about our team', visibleText: 'About us' } }],
      },
      {
        code: '<div role="tab" aria-label="Settings panel">Preferences</div>',
        errors: [{ messageId: 'mismatch', data: { ariaLabel: 'Settings panel', visibleText: 'Preferences' } }],
      },
      {
        code: 'const opts = [{ value: "plasma", label: "1 Plasma", ariaLabel: "Plasma" }];',
        errors: [{ messageId: 'mismatch', data: { ariaLabel: 'Plasma', visibleText: '1 Plasma' } }],
      },
      {
        code: 'const opts = [{ value: "a", label: <span>Export CSV</span>, ariaLabel: "Download spreadsheet" }];',
        errors: [{ messageId: 'mismatch', data: { ariaLabel: 'Download spreadsheet', visibleText: 'Export CSV' } }],
      },
    ],
  });
});
