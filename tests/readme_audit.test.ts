import fs from 'fs';
import path from 'path';
import {
  auditProse,
  auditReadmeStructure,
  auditAssets,
  auditRepository,
  escapeRegExp,
  localImageSources,
  pngSize,
  proseOnly,
  PROSE_FILES,
  MAX_ASSET_KB,
  MAX_TOTAL_KB,
} from '../scripts/readme_audit.js';

const always = () => true;
const never = () => false;

describe('scripts/readme_audit.js', () => {
  describe('auditProse', () => {
    it('passes plain prose, hyphenated words and blank input', () => {
      expect(auditProse('a.md', '')).toEqual([]);
      expect(auditProse('a.md', '   \n\n')).toEqual([]);
      expect(auditProse('a.md', 'A theme-aware, zero-config page. It works offline.\n')).toEqual([]);
    });

    it('flags em dashes, en dashes and their HTML entities', () => {
      for (const text of ['one — two', 'pages 1–2', 'one &mdash; two', 'one &ndash; two', 'one &#8212; two']) {
        expect(auditProse('a.md', text).map((problem) => problem.message)).toEqual(['Em or en dash used as punctuation.']);
      }
    });

    it('flags a double hyphen in prose but not in code, links, comments or table rules', () => {
      expect(auditProse('a.md', 'fast -- and small')).toHaveLength(1);
      expect(auditProse('a.md', 'Run `vitest --coverage` now.')).toEqual([]);
      expect(auditProse('a.md', '```bash\npnpm test -- --run\n```\n')).toEqual([]);
      expect(auditProse('a.md', '[badge](https://img.shields.io/badge/AGPL--3.0)')).toEqual([]);
      expect(auditProse('a.md', '<!-- note -->')).toEqual([]);
      expect(auditProse('a.md', '| --- | :--: |')).toEqual([]);
      expect(auditProse('a.svg', '<text x="1" data-x="a--b">ok</text>')).toEqual([]);
    });

    it('flags each filler word and phrase with its line number, ignoring case', () => {
      const problems = auditProse('a.md', 'Fine.\nA Robust and seamless tool.\nLook no further.');
      expect(problems.map((problem) => [problem.line, problem.message])).toEqual([
        [2, 'Filler word "Robust".'],
        [2, 'Filler word "seamless".'],
        [3, 'Filler phrase "look no further".'],
      ]);
    });

    it('matches whole words only', () => {
      expect(auditProse('a.md', 'The realms file and robustness score.')).toEqual([]);
    });

    it('reads curly apostrophes in phrases', () => {
      expect(auditProse('a.md', 'Whether you’re new or not')).toHaveLength(1);
    });
  });

  describe('escapeRegExp', () => {
    it('escapes backslashes, hyphens and every other special character', () => {
      const raw = 'a\\b-c.d*e+f?g^h$i{j}k(l)m|n[o]p';
      expect(new RegExp(`^${escapeRegExp(raw)}$`).test(raw)).toBe(true);
      expect(escapeRegExp('blazing-fast')).toBe('blazing\\-fast');
      expect(escapeRegExp('')).toBe('');
    });
  });

  describe('proseOnly', () => {
    it('keeps line numbers when it blanks code', () => {
      const text = 'a\n```\nb\nc\n```\nd';
      expect(proseOnly(text).split(/\r?\n/)).toHaveLength(6);
    });
  });

  describe('auditReadmeStructure', () => {
    const badge = (n: number) => `[![b${n}](https://img.shields.io/badge/b-${n}-blue)](https://example.org)`;

    it('allows up to five badges and rejects a sixth', () => {
      expect(auditReadmeStructure([1, 2, 3, 4, 5].map(badge).join('\n'), always)).toEqual([]);
      expect(auditReadmeStructure([1, 2, 3, 4, 5, 6].map(badge).join('\n'), always)[0].message).toBe('6 badges.');
    });

    it('allows two GitHub alerts and rejects a third', () => {
      const alert = '> [!NOTE]\n> text\n\n';
      expect(auditReadmeStructure(alert.repeat(2), always)).toEqual([]);
      expect(auditReadmeStructure(alert.repeat(3), always)[0].message).toBe('3 GitHub alerts.');
    });

    it('requires alt text on HTML and Markdown images', () => {
      expect(auditReadmeStructure('<img src="a.png" alt="A chart">', always)).toEqual([]);
      expect(auditReadmeStructure('<img src="a.png">', always)[0].message).toBe('Image without alt text.');
      expect(auditReadmeStructure('<img src="a.png" alt="  ">', always)[0].message).toBe('Image without alt text.');
      expect(auditReadmeStructure('![](a.png)', always)[0].message).toBe('Image without alt text.');
    });

    it('reports local images that do not exist, once each', () => {
      const text = '<picture><source srcset="x.webp"><img src="x.webp" alt="X"></picture>';
      expect(auditReadmeStructure(text, never).map((problem) => problem.message)).toEqual(['Missing image x.webp.']);
    });

    it('rejects theme fragments, placeholders and tags GitHub strips', () => {
      const messages = (text: string) => auditReadmeStructure(text, always).map((problem) => problem.message);
      expect(messages('<img src="a.png#gh-dark-mode-only" alt="A">')).toContain('Deprecated theme fragment.');
      expect(messages('TODO: write this')).toEqual(['Placeholder text.']);
      expect(messages('Visit example.com')).toEqual(['Placeholder text.']);
      expect(messages('<video src="a.mp4"></video>')).toEqual(['Tag that GitHub strips.']);
      expect(messages('```\nTODO in code is fine\n```')).toEqual([]);
    });
  });

  describe('localImageSources', () => {
    it('lists local sources and skips remote ones', () => {
      const text = '![a](docs/a.png) <img alt="b" src="https://x.test/b.png"> <source srcset="docs/c.webp">';
      expect(localImageSources(text)).toEqual(['docs/a.png', 'docs/c.webp']);
    });
  });

  describe('auditAssets', () => {
    const png = (width: number, height: number) => {
      const bytes = Buffer.alloc(24);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
      bytes.write('IHDR', 12, 'latin1');
      bytes.writeUInt32BE(width, 16);
      bytes.writeUInt32BE(height, 20);
      return bytes;
    };

    it('reads PNG dimensions and rejects other bytes', () => {
      expect(pngSize(png(1280, 640))).toEqual({ width: 1280, height: 640 });
      expect(pngSize(Buffer.from('not a png'))).toBeNull();
    });

    it('passes assets at the budget and fails one byte over', () => {
      expect(auditAssets([{ file: 'a.webp', bytes: MAX_ASSET_KB * 1024 }], null)).toEqual([]);
      expect(auditAssets([{ file: 'a.webp', bytes: MAX_ASSET_KB * 1024 + 1 }], null)).toHaveLength(1);
    });

    it('fails when all assets together pass the total budget', () => {
      const count = Math.ceil(MAX_TOTAL_KB / MAX_ASSET_KB) + 1;
      const assets = Array.from({ length: count }, (_, i) => ({ file: `${i}.webp`, bytes: MAX_ASSET_KB * 1024 }));
      expect(auditAssets(assets, null).map((problem) => problem.file)).toEqual(['docs/assets']);
    });

    it('requires a 1280x640 social preview', () => {
      expect(auditAssets([], png(1280, 640))).toEqual([]);
      expect(auditAssets([], png(1200, 630))).toHaveLength(1);
    });
  });

  it('passes on the repository as committed and audits all crate and package READMEs', () => {
    expect(PROSE_FILES).toEqual(
      expect.arrayContaining([
        'README.md',
        'CONTRIBUTING.md',
        'docs/SECURITY.md',
        'crates/core/README.md',
        'crates/qr-encode/README.md',
        'src/packages/core/README.md',
        'src/packages/wasm-runtime/README.md',
      ]),
    );
    expect(auditRepository()).toEqual([]);
  });

  it('documents the capture and audit scripts it relies on', () => {
    const root = path.join(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    expect(pkg.scripts['docs:lint']).toContain('scripts/readme_audit.js');
    expect(pkg.scripts['readme:capture']).toContain('scripts/capture_readme_assets.ts');
  });
});
