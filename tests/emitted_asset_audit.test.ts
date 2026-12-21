import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { auditClientDir, auditCss, auditHtml, auditScript, auditSecrets, auditSvg } from '../scripts/emitted_asset_audit.js';
import { DEFERRED_SCRIPTS_LOADER } from '../scripts/defer_page_scripts.js';
import { THEME_INIT_SCRIPT } from '../src/utils/theme.js';

describe('emitted asset audit (#1351)', () => {
  it('rejects HTML that loads scripts, styles, frames or images from another origin', () => {
    const html = [
      '<script src="https://cdn.example/a.js"></script>',
      '<link rel="stylesheet" href="//fonts.example/a.css">',
      '<link rel="preconnect" href="https://tracker.example">',
      '<img srcset="/a.png 1x, https://img.example/b.png 2x">',
      "<iframe src='https://ads.example/frame'></iframe>",
      '<form action="https://collect.example/submit"></form>',
      '<meta http-equiv="refresh" content="0;url=https://elsewhere.example">',
    ].join('\n');
    expect(auditHtml(html, 'index.html').map((v) => v.rule)).toEqual([
      'external-resource',
      'external-resource',
      'external-resource',
      'external-resource',
      'external-resource',
      'external-resource',
      'meta-refresh',
    ]);
  });

  it('allows same-origin resources, data and blob URLs, and plain links to other sites', () => {
    const html = [
      '<script type="module" src="/assets/entry.js"></script>',
      '<link rel="stylesheet" href="/assets/style.css">',
      '<link rel="canonical" href="https://qrcraftly.com/about">',
      '<meta property="og:image" content="https://qrcraftly.com/og-image.png">',
      '<img src="data:image/png;base64,AAAA">',
      '<a href="https://github.com/fderuiter/QRCraftly-web" rel="noopener">Source</a>',
    ].join('\n');
    expect(auditHtml(html, 'index.html')).toEqual([]);
  });

  it('rejects stylesheets that import or reference another origin', () => {
    expect(auditCss('@import url("https://fonts.example/a.css");', 'a.css')).toHaveLength(1);
    expect(auditCss('a{background:url(//img.example/b.png)}', 'a.css')).toHaveLength(1);
    expect(auditCss('a{background:url("data:image/svg+xml,%3Csvg%3E")} b{background:url(/assets/c.png)}', 'a.css')).toEqual([]);
  });

  it('strips CSS comments so comment splitting cannot bypass @import or url() checks', () => {
    expect(auditCss('@im/**/port "https://fonts.example/split.css";', 'a.css')).toHaveLength(1);
    expect(auditCss('@import/*comment*/"https://fonts.example/adjacent.css";', 'a.css')).toHaveLength(1);
    expect(auditCss('a{background:u/**/rl(/*x*/"https://img.example/split.png")}', 'a.css')).toHaveLength(1);
    expect(auditCss('/* @import "https://ignored.example/a.css"; */ a{color:red}', 'a.css')).toEqual([]);
  });

  it('rejects external resources in inline <style> blocks and style attributes (including HTML entities)', () => {
    const html = [
      '<style>@im/**/port url("https://fonts.example/inline.css");</style>',
      '<style>.hero{background:u/**/rl(//cdn.example/bg.png)}</style>',
      '<body style="background-image:url(https://tracker.example/pixel.gif)">',
      '<div style="background:url(&quot;https://entity.example/a.png&quot;)"></div>',
      '<span style="background:url(&#x27;https&#x3a;//hex.example/b.png&#x27;)"></span>',
      '</body>',
    ].join('\n');
    const violations = auditHtml(html, 'index.html');
    expect(violations).toHaveLength(5);
    expect(violations.every((v) => v.rule === 'external-resource')).toBe(true);
  });

  it('audits executable inline <script> bodies including importmap, while exempting JSON data blocks', () => {
    const html = [
      '<script>new WebSocket("wss://live.example/ws");fetch("https://beacon.example/ping");</script>',
      '<script type="module">import("https://cdn.example/mod.js");</script>',
      '<script type="importmap">{"imports":{"pkg":"https://esm.example/pkg.js"}}</script>',
      '<script type="application/ld+json">{"@context":"https://schema.org","license":"https://www.gnu.org/licenses/agpl-3.0.html"}</script>',
      '<script type="application/json; charset=utf-8">{"url":"https://unreviewed-data.example/item"}</script>',
    ].join('\n');
    expect(auditHtml(html, 'index.html')).toEqual([
      { file: 'index.html', rule: 'websocket', detail: 'wss://live.example' },
      { file: 'index.html', rule: 'unreviewed-host', detail: 'beacon.example' },
      { file: 'index.html', rule: 'unreviewed-host', detail: 'cdn.example' },
      { file: 'index.html', rule: 'unreviewed-host', detail: 'esm.example' },
    ]);
  });

  it('audits inline <script> and <style> blocks with non-standard HTML5 end tags, quoted > in attributes, and unclosed tags', () => {
    const html = [
      '<style>@import "https://fonts.example/endtag.css";</style\t\n bar>',
      '<script data-gt="a>b">fetch("https://quoted-gt.example/a");</script\t\n bar>',
      '<script>new WebSocket("wss://unclosed.example/ws")',
    ].join('\n');
    expect(auditHtml(html, 'index.html')).toEqual([
      { file: 'index.html', rule: 'external-resource', detail: '@import "https://fonts.example/endtag.css' },
      { file: 'index.html', rule: 'unreviewed-host', detail: 'quoted-gt.example' },
      { file: 'index.html', rule: 'websocket', detail: 'wss://unclosed.example' },
    ]);
  });

  it('allows legitimate inline scripts, JSON-LD, Vike JSON payloads, and safe React style attributes', () => {
    const html = [
      '<!doctype html><html><head>',
      `<script>${THEME_INIT_SCRIPT}</script>`,
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebApplication","url":"https://qrcraftly.com","license":"https://www.gnu.org/licenses/agpl-3.0.html"}</script>',
      '<style>@media (prefers-color-scheme: dark){body{background:#0f172a}}</style>',
      '</head><body style="color-scheme:dark;background-color:#0f172a">',
      '<div style="width:100%;aspect-ratio:1/1;background-image:url(/assets/bg.png)"></div>',
      '<script id="vike_pageContext" type="application/json">{"pageProps":{"doc":"https://schema.org/SoftwareApplication"}}</script>',
      `<script>${DEFERRED_SCRIPTS_LOADER}</script>`,
      '</body></html>',
    ].join('\n');
    expect(auditHtml(html, 'index.html')).toEqual([]);
  });

  it('audits emitted SVG files for external references, stylesheets, presentation url(), and inline scripts', () => {
    const svg = [
      '<?xml-stylesheet type="text/css" href="https://styles.example/svg.css"?>',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
      '  <style><![CDATA[@import "https://fonts.example/svg.css";]]></style>',
      '  <image href="https://img.example/a.png" />',
      '  <use xlink:href="https://cdn.example/sprites.svg#icon" />',
      '  <feImage href="//cdn.example/filter.png" />',
      '  <script href="https://evil.example/a.js"></script>',
      '  <script xlink:href="https://evil.example/b.js"></script>',
      '  <rect style="fill:url(https://style.example/grad.svg#g)" />',
      '  <path fill="url(https://fill.example/p.svg#p)" filter="url(//filter.example/f.svg#f)" />',
      '  <script><![CDATA[new WebSocket("wss://svg.example/ws");fetch("https://svg-beacon.example/x");]]></script>',
      '</svg>',
    ].join('\n');
    const violations = auditSvg(svg, 'icon.svg');
    expect(violations).toEqual([
      { file: 'icon.svg', rule: 'external-resource', detail: '<?xml-stylesheet href="https://styles.example/svg.css"?>' },
      { file: 'icon.svg', rule: 'external-resource', detail: '<image href="https://img.example/a.png">' },
      { file: 'icon.svg', rule: 'external-resource', detail: '<use xlink:href="https://cdn.example/sprites.svg#icon">' },
      { file: 'icon.svg', rule: 'external-resource', detail: '<feimage href="//cdn.example/filter.png">' },
      { file: 'icon.svg', rule: 'external-resource', detail: '<script href="https://evil.example/a.js">' },
      { file: 'icon.svg', rule: 'external-resource', detail: '<script xlink:href="https://evil.example/b.js">' },
      { file: 'icon.svg', rule: 'external-resource', detail: 'url(https://style.example/grad.svg#g' },
      { file: 'icon.svg', rule: 'external-resource', detail: 'url(https://fill.example/p.svg#p' },
      { file: 'icon.svg', rule: 'external-resource', detail: 'url(//filter.example/f.svg#f' },
      { file: 'icon.svg', rule: 'external-resource', detail: '@import "https://fonts.example/svg.css' },
      { file: 'icon.svg', rule: 'websocket', detail: 'wss://svg.example' },
      { file: 'icon.svg', rule: 'unreviewed-host', detail: 'svg-beacon.example' },
    ]);
  });

  it('allows public/favicon.svg and local SVG fragment url(#id) references', () => {
    const faviconPath = path.resolve(import.meta.dirname, '..', 'public', 'favicon.svg');
    const faviconSvg = fs.readFileSync(faviconPath, 'utf8');
    expect(auditSvg(faviconSvg, 'favicon.svg')).toEqual([]);

    const localSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '  <defs><linearGradient id="g"><stop offset="0%"/></linearGradient></defs>',
      '  <rect fill="url(#g)" style="clip-path:url(#c)" />',
      '  <use href="#g" />',
      '  <image href="data:image/png;base64,AAAA" />',
      '</svg>',
    ].join('\n');
    expect(auditSvg(localSvg, 'local.svg')).toEqual([]);
  });

  it('rejects WebSockets and hosts nobody has reviewed, once per host', () => {
    const code = 'new WebSocket("wss://live.example");fetch("https://beacon.example/a");fetch("https://beacon.example/b")';
    expect(auditScript(code, 'a.js')).toEqual([
      { file: 'a.js', rule: 'websocket', detail: 'wss://live.example' },
      { file: 'a.js', rule: 'unreviewed-host', detail: 'beacon.example' },
    ]);
    expect(auditScript('const ns="http://www.w3.org/2000/svg";const u="https://wa.me/"+n', 'b.js')).toEqual([]);
  });

  it('rejects bracketed IPv6 literals (including uppercase hex and IPv4-mapped) and single-character hosts', () => {
    const code = [
      'fetch("https://[::1]/")',
      'new WebSocket("wss://[2001:db8::1]/ws")',
      'fetch("https://[::FFFF:127.0.0.1]/a")',
      'fetch("https://[::ffff:127.0.0.1]/b")',
      'fetch("https://a/x")',
      'new WebSocket("ws://x/s")',
    ].join(';');
    expect(auditScript(code, 'ipv6.js')).toEqual([
      { file: 'ipv6.js', rule: 'unreviewed-host', detail: '[::1]' },
      { file: 'ipv6.js', rule: 'websocket', detail: 'wss://[2001:db8::1]' },
      { file: 'ipv6.js', rule: 'unreviewed-host', detail: '[::ffff:127.0.0.1]' },
      { file: 'ipv6.js', rule: 'unreviewed-host', detail: 'a' },
      { file: 'ipv6.js', rule: 'websocket', detail: 'ws://x' },
    ]);
  });

  it('does not match concatenated URL prefixes or template interpolations', () => {
    const code = [
      'const a = "https://" + host;',
      "const b = 'http://' + host;",
      'const c = `https://${host}/path`;',
      'const d = `wss://${host}/ws`;',
    ].join('\n');
    expect(auditScript(code, 'dynamic.js')).toEqual([]);
  });

  it('finds credentials and private keys', () => {
    const awsFixture = 'const k="AKIAABCDEFGHIJKLMNOP"'; // secret-scanner: allow -- synthetic AWS key fixture for auditSecrets test
    const pemFixture = '-----BEGIN RSA PRIVATE KEY-----'; // secret-scanner: allow -- synthetic PEM private key fixture for auditSecrets test
    expect(auditSecrets(awsFixture, 'a.js').map((v) => v.detail)).toEqual(['AWS access key']);
    expect(auditSecrets(pemFixture, 'a.txt').map((v) => v.detail)).toEqual(['Private key']);
    expect(auditSecrets('const a=1', 'a.js')).toEqual([]);
  });

  describe('a built directory', () => {
    let dir: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emitted-assets-'));
      fs.mkdirSync(path.join(dir, 'assets'));
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('reports each file by its POSIX path and skips binary files', () => {
      fs.writeFileSync(path.join(dir, 'index.html'), '<script src="/assets/a.js"></script>');
      fs.writeFileSync(path.join(dir, 'assets', 'a.js'), 'fetch("https://telemetry.example/x")');
      fs.writeFileSync(path.join(dir, 'assets', 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      expect(auditClientDir(dir)).toEqual([{ file: 'assets/a.js', rule: 'unreviewed-host', detail: 'telemetry.example' }]);
    });

    it('dispatches .svg files to auditSvg and keeps auditSecrets active on HTML JSON blocks and SVGs', () => {
      const htmlWithInlineAndSecret = [
        '<style>@import "https://fonts.example/a.css";</style>',
        '<body style="background:url(https://pixel.example/p.gif)">',
        '<script>new WebSocket("wss://live.example/ws");fetch("https://beacon.example/a")</script>',
        '<script type="application/json">{"token":"AKIAABCDEFGHIJKLMNOP"}</script>', // secret-scanner: allow -- synthetic AWS key fixture for auditClientDir test
        '</body>',
      ].join('\n');
      const svgWithExternal = [
        '<svg xmlns="http://www.w3.org/2000/svg">',
        '  <image href="https://img.example/a.png" />',
        '  <desc>AKIAABCDEFGHIJKLMNOP</desc>', // secret-scanner: allow -- synthetic AWS key fixture for auditClientDir test
        '</svg>',
      ].join('\n');
      fs.writeFileSync(path.join(dir, 'index.html'), htmlWithInlineAndSecret);
      fs.writeFileSync(path.join(dir, 'assets', 'icon.svg'), svgWithExternal);

      const violations = auditClientDir(dir);
      expect(violations).toEqual([
        { file: 'assets/icon.svg', rule: 'secret', detail: 'AWS access key' },
        { file: 'assets/icon.svg', rule: 'external-resource', detail: '<image href="https://img.example/a.png">' },
        { file: 'index.html', rule: 'secret', detail: 'AWS access key' },
        { file: 'index.html', rule: 'external-resource', detail: 'url(https://pixel.example/p.gif' },
        { file: 'index.html', rule: 'external-resource', detail: '@import "https://fonts.example/a.css' },
        { file: 'index.html', rule: 'websocket', detail: 'wss://live.example' },
        { file: 'index.html', rule: 'unreviewed-host', detail: 'beacon.example' },
      ]);
    });
  });
});
