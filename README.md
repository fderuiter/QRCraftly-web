<div align="center">

<a href="https://qrcraftly.com"><img src="docs/assets/hero.svg" width="880" alt="QRCraftly logo and tagline: free QR codes made in your browser, and nothing you type leaves your device."></a>

<h1>QRCraftly</h1>

<p>A free QR code generator, checker and file sender that runs entirely in your browser.</p>

[![CI](https://github.com/fderuiter/QRCraftly-web/actions/workflows/main.yml/badge.svg)](https://github.com/fderuiter/QRCraftly-web/actions/workflows/main.yml)
[![Latest release](https://img.shields.io/github/v/release/fderuiter/QRCraftly-web)](https://github.com/fderuiter/QRCraftly-web/releases)
[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE.md)
[![Live site](https://img.shields.io/badge/live-qrcraftly.com-0f766e)](https://qrcraftly.com)

[Quick start](#quick-start) · [Engineering](#engineering-highlights-and-benchmarks) · [Features](#features) · [Architecture](#architecture) · [Docs](#documentation-map) · [Contributing](#contributing) · [Discussions](https://github.com/fderuiter/QRCraftly-web/discussions)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/generator-dark.webp">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/generator-light.webp">
    <img src="docs/assets/screenshots/generator-light.webp" width="880" alt="The QRCraftly generator: content types on the left, a teal QR code for qrcraftly.com in the live preview on the right, marked Static, Non-expiring and Scans reliably with a score of 100.">
  </picture>
</p>

[qrcraftly.com](https://qrcraftly.com) makes styled QR codes for links, Wi-Fi, contacts, payments and eight other content types. It also reads codes before you trust them, and sends files from one screen to another camera as a stream of QR codes. All of it happens on your device. There's no account, no server API and no database, so there's nothing to send your content to.

The codes are static. Each one holds its content directly, keeps working without us, and can't be tracked or switched off.

## Engineering highlights and benchmarks

| Area                       | Verified architecture and metrics                                                                                                                                                                                                                                                              | Details                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Rust and WebAssembly       | 9 workspace crates in `crates/Cargo.toml` with zero third-party Rust crates: 1 shared `qrcraftly-core` library and 8 WebAssembly `cdylib` modules compiled reproducibly in CI (`2.40 KB to 29.18 KB` gzipped across the 7 committed modules; `modem` builds on demand under a `52 KB` budget). | [docs/RUST.md](docs/RUST.md), [crates/README.md](crates/README.md)                                       |
| Minimal runtime footprint  | 5 runtime npm dependencies in `package.json` (`react`, `react-dom`, `vike`, `vike-react`, `lucide-react`). Any new runtime dependency requires an ADR first ([ADR 0040](docs/adr/0040-in-house-first.md)).                                                                                     | [docs/FOUNDRY.md](docs/FOUNDRY.md)                                                                       |
| Build-time AST gates       | Static AST audits enforce the storage allowlist (`scripts/storage_privacy_ast_auditor.js`), block unexpected network APIs in bundles (`scripts/bundle_ast_audit.js`), and verify same-origin emitted assets (`scripts/emitted_asset_audit.js`).                                                | [docs/SECURITY.md](docs/SECURITY.md)                                                                     |
| Optical transfer coding    | Rateless Luby Transform fountain codes and an LDPC outer code deliver `2.48x` payload per frame over `ur:bytes/` at reliable density and `1.001x` median outer-code overhead at `K=1000`. Real-device phone speeds are tracked separately on the device checklist.                             | [docs/TRANSFER_BENCHMARK.md](docs/TRANSFER_BENCHMARK.md), [checklist](docs/TRANSFER_DEVICE_CHECKLIST.md) |
| Browser-signed wallet pass | Apple `.pkpass` archives and Google Wallet JWT passes are built and signed directly in the browser with WebCrypto using the user's own issuer keys held in volatile memory only ([ADR 0048](docs/adr/0048-wallet-passes-built-in-the-browser.md)).                                             | [docs/SECURITY.md](docs/SECURITY.md#wallet-pass-keys)                                                    |

## The QRCraftly Pledge

**QRCraftly is not ad supported, and it never will be.** No ads, no tracking, no sign-up. If it ever comes down to ads or nothing, the project shuts down before a single ad goes on it. The only way it would change hands is an outright purchase of the whole project.

The full pledge, including exactly what is and isn't collected, is in [docs/PLEDGE.md](docs/PLEDGE.md) and at [qrcraftly.com/free-forever](https://qrcraftly.com/free-forever).

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/checker-dark.webp">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/checker-light.webp">
        <img src="docs/assets/screenshots/checker-light.webp" alt="The QR code checker after reading a picture of a code: it shows Scans reliably, the host qrcraftly.com, no warning signs in the address, and buttons to copy, open the link or open it in the generator.">
      </picture>
      <h3>Check a code before you act on it</h3>
      <p>The <a href="https://qrcraftly.com/qr-code-checker">checker</a> and <a href="https://qrcraftly.com/qr-code-scanner">scanner</a> decode a code from the camera or an image file and say what it does. Links show their real host and are checked offline for look-alike domains. Only <code>http</code> and <code>https</code> links can be opened from the result.</p>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/transfer-dark.webp">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/transfer-light.webp">
        <img src="docs/assets/screenshots/transfer-light.webp" alt="The file transfer sender with a 12 KB text file loaded, the Steady speed selected with an estimate of about 28 seconds, and a Start transfer button above a flashing-light warning.">
      </picture>
      <h3>Send a file with no network (beta)</h3>
      <p><a href="https://qrcraftly.com/file-transfer">File transfer</a> plays a file as animated QR codes for another device's camera. No Wi-Fi, Bluetooth or USB. Private transfers use AES-256-GCM, and the key is read out as eight words, never put in the stream. Receives are capped at 100 MiB.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/arcade-dark.webp">
        <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/arcade-light.webp">
        <img src="docs/assets/screenshots/arcade-light.webp" alt="The QR Arcade: a QR code with error correction level H as the target, a live scanner panel that reads Still scans, and a durability meter at 100 percent.">
      </picture>
      <h3>Break a code on purpose</h3>
      <p>The <a href="https://qrcraftly.com/arcade">QR Arcade</a> lets you damage a design and watch a real decoder decide whether it still reads. It's the quickest way to see what error correction levels L to H actually buy you.</p>
    </td>
    <td width="50%" valign="top">
      <h3>What the generator covers</h3>
      <table>
        <tr><td>Content</td><td>URL, text, Wi-Fi, calendar event, contact (vCard), email, phone, SMS, payment, location, meeting link and social profile. Most have their own page, such as <code>/wifi-qr-code</code>.</td></tr>
        <tr><td>Bulk</td><td>A CSV of up to 500 rows becomes a ZIP of codes, each row checked like a single code.</td></tr>
        <tr><td>Style</td><td>Eight module patterns, eye shapes, colour presets with contrast checks, gradients, frames and Mosaic QR (a picture tiled across the modules).</td></tr>
        <tr><td>Export</td><td>PNG, JPEG, WebP, SVG, EPS and PDF, plus a wallet card image.</td></tr>
        <tr><td>Checks</td><td>A worker decodes the code as you edit and warns before you export one that may not scan.</td></tr>
      </table>
    </td>
  </tr>
</table>

<details>
<summary><strong>Every generator detail</strong></summary>

- **Contact files:** Download vCard 3.0, 4.0, 2.1 or MECard text from the contact form or [convert an Excel or CSV contact list](https://qrcraftly.com/spreadsheet-to-vcf) into a combined VCF or ZIP of individual VCF or MECard files. See the [contact file guide](https://qrcraftly.com/guides/create-contact-files) for templates and import instructions.
- **Content types:** URLs, plain text, Wi-Fi networks (WPA, WEP, EAP or open), email, vCard contacts, phone numbers, SMS, cryptocurrency payments, calendar events, GPS locations, video meetings (Zoom, Microsoft Teams, Google Meet) and social profiles (Instagram, X, TikTok).
- **Patterns:** Standard Industrial, Modern Soft, Swiss Dot, Fluid Ink, Cyber Circuit, The Hive, Grunge and Starburst.
- **Logos:** add a logo with padding and a square, circle or no border. Supported custom logo formats are image/jpeg, image/png, image/webp, image/svg+xml. Maximum file size is 2MB. Maximum logo size is 30% of the code, so it still scans.
- **Mosaic QR:** each module takes the picture's colour but keeps its dark or light value (Halftone or Tiles, with adjustable Scan Contrast; [ADR 0019](docs/adr/0019-mosaic-qr-module-level-image-tiling.md)).
- **In the wild:** preview the code on a poster, business card, table tent, phone screen or sticker. Set a printed width to see module size and an estimated scan distance, then run a viewing test with distance, glare, dim light and tilt.
- **Style tools:** a gallery of every pattern and preset drawn on your own code, "Surprise me", 50 steps of undo and redo for appearance changes, and a command palette on `Ctrl/Cmd+K`. `Ctrl/Cmd+/` lists the shortcuts.
- **Style files and templates:** save a look as a `.qrcraftly.json` file or as a brand template in the browser. Both keep colours and layout only. Your content and images are stripped before saving.
- **Saving:** native "Save As" where the browser has it, and the Web Share API on phones.
- **Phone wallet:** "Add to phone wallet" makes a plain card image for Google Wallet's photo import or the iPhone Photos app. If you have your own Apple or Google issuer keys, you can build and sign a pass in the tab, and the keys stay in memory ([ADR 0048](docs/adr/0048-wallet-passes-built-in-the-browser.md)).
- **Size calculator** ([/qr-code-size-calculator](https://qrcraftly.com/qr-code-size-calculator)): measures the code your content makes and gives a printed width for a scanning distance.
- **Use-case pages:** presets for a menu, a Google review link, WhatsApp, Instagram, a PDF link or a code with a logo, plus printing and safety guides under [/guides](https://qrcraftly.com/guides).
- **Offline:** a service worker caches the homepage generator, its encoder and its workers on the first visit, and other pages as you open them.
- **Accessibility:** keyboard navigation, screen-reader labels, visible focus and WCAG contrast checks, tested with axe in unit and end-to-end tests. Light and dark themes and reduced motion are supported.

</details>

<details>
<summary><strong>More on file transfer</strong></summary>

The sender picks Steady, Balanced or Fast and sees how long the file will take before starting. The receiver ([/file-transfer/receive](https://qrcraftly.com/file-transfer/receive)) can join at any point, watches the file assemble, and ends with a verified summary. Received file names are sanitised and risky file types need confirmation ([ABUSE_PROTECTIONS.md](docs/ABUSE_PROTECTIONS.md)).

Faster modes (a new outer code, several codes per frame, and a webcam back channel that lets the receiver steer the speed) are previews behind switches under Advanced. Their speeds come from simulation until the [device checklist](docs/TRANSFER_DEVICE_CHECKLIST.md) has results from real phones. The design and its evidence rules are in [docs/optical-transfer](docs/optical-transfer/README.md).

</details>

### What it doesn't do

No dynamic (redirect) codes, scan analytics, accounts, cloud storage or paid tier. Those all need a server that holds your data, and QRCraftly doesn't have one ([ADR 0022](docs/adr/0022-no-dynamic-qr-codes-client-side-only.md)). If you need to change where a printed code points after printing, put a link you control in it.

## Privacy and security model

| Promise                       | How it's kept                                                                                                                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Your content stays on device  | Generation, scanning, export and file transfer run in the browser. Content never goes over the network or into a URL query string.                                                                                     |
| Nothing is stored by surprise | Persistent storage is limited to an allowlist (theme preference and saved style templates). An AST audit enforces it before every build ([ADR 0001](docs/adr/0001-client-side-storage-allowlist.md)).                  |
| No tracking                   | No ads, analytics, telemetry or third-party scripts ([PLEDGE.md](docs/PLEDGE.md)). The host still sees ordinary request logs, and the [Security & Privacy page](https://qrcraftly.com/security#compliance) says which. |
| Hardened pages                | A strict Content Security Policy with hashed inline scripts, Trusted Types, a Permissions Policy, and SVG and link sanitising ([SECURITY.md](docs/SECURITY.md)).                                                       |

For regulated settings, [COMPLIANCE.md](docs/public/COMPLIANCE.md) covers the volatile-memory guarantees and what the host can see.

## Quick start

You can start in a pre-configured container or install the tools locally:

- **GitHub Codespaces or VS Code Dev Containers:** [Open QRCraftly in GitHub Codespaces](https://codespaces.new/fderuiter/QRCraftly-web), or clone the repository and run **Dev Containers: Reopen in Container** in VS Code. [`.devcontainer/devcontainer.json`](.devcontainer/devcontainer.json) pre-installs Node `22.22.2`, pnpm `11.1.3`, Rust `1.97.0` with the `wasm32-unknown-unknown` target, Python `3.11` with pinned `semgrep` from `requirements.txt`, and `shellcheck`, runs `pnpm install` automatically, and installs the four workspace VS Code extensions from [`.vscode/extensions.json`](.vscode/extensions.json) (`dbaeumer.vscode-eslint`, `esbenp.prettier-vscode`, `bradlc.vscode-tailwindcss`, and `rust-lang.rust-analyzer`).
- **Local install:** You need [Node.js](https://nodejs.org/) `^22.22.2` or `>=24.15.0` and [pnpm](https://pnpm.io/). Run `corepack enable` once and Corepack picks up the pnpm version pinned in `package.json`. Use pnpm only, never `npm` or `yarn`. Optional local scanners (`semgrep` and `shellcheck`) run automatically in git hooks when installed; if either binary is missing locally, the hooks print a warning with install instructions and let the commit or push proceed while CI enforces them.

```bash
git clone https://github.com/fderuiter/QRCraftly-web.git
cd QRCraftly-web
pnpm install
pnpm dev
```

Vite reports the address when it's ready:

```text
  VITE v6.4.5  ready in 1383 ms
  ➜  Local:   http://localhost:3000/
```

It also prints a Network address, because the dev server listens on every interface. Open the Local one and you have the whole app, generator to arcade. `pnpm install` also points Git at the hooks in `.githooks/`, so each commit runs the staged-file checks, the type check and the unit tests first.

> [!NOTE]
> You don't need Rust. The WebAssembly builds are committed in `src/wasm/`, and `pnpm dev`, `pnpm build` and the tests use them as they are. Install Rust only to change something in `crates/` ([docs/RUST.md](docs/RUST.md)).

<details>
<summary><strong>Build, preview and test</strong></summary>

```bash
pnpm build                # pre-renders every page to dist/ and runs the post-build security scripts
pnpm preview              # serves dist/ at http://localhost:3000
pnpm exec vitest run      # unit tests, once (pnpm test watches)
pnpm test:e2e             # Playwright end-to-end tests; run `pnpm exec playwright install` once first
pnpm run lint             # the static checks CI runs, minus a few CI-only scanners
```

`pnpm run wizard:dev` walks through the local setup interactively.

</details>

To deploy your own static copy on Nginx, Caddy, an air-gapped intranet or Cloudflare Workers using a verified GitHub Release archive (starting with `v0.18.0`, bundling the static client assets, `MANIFEST.sha256`, and generated Nginx and Caddy configs with matching security headers and CSP hashes) or a source build, see [SELF_HOSTING.md](docs/public/SELF_HOSTING.md).

<details>
<summary><strong>Every everyday command</strong></summary>

| Command                      | What it does                                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                   | Starts the Vite dev server. It reloads the page on save (no Fast Refresh).                                      |
| `pnpm exec vitest run`       | Runs the unit tests once. Add `--coverage` for a coverage report.                                               |
| `pnpm test:e2e`              | Runs the Playwright end-to-end tests.                                                                           |
| `pnpm test:build`            | Checks the built site in `tests/build-output/` after `pnpm build`. Fails when there is no build.                |
| `pnpm test:slow`             | Runs the slow tests (`*.slow.test.ts`) and the benchmarks (`*.bench.ts`) that the unit run leaves out.          |
| `pnpm run lint`              | Runs the static checks CI runs, apart from the CI-only scanners (see [Quality gates](#quality-gates)).          |
| `pnpm run format`            | Formats the repository with Prettier. `pnpm run format:classes` sorts Tailwind classes.                         |
| `pnpm run check-bundle-size` | Checks the built site against the size budgets. Run it after `pnpm build`.                                      |
| `pnpm run docs:sync`         | Regenerates the UI catalog entries after UI component changes.                                                  |
| `pnpm run docs:lint`         | Checks Markdown links and anchors, ADR numbering, the UI catalog and this README's style.                       |
| `pnpm run readme:capture`    | Retakes the README screenshots from the built site, in light and dark (needs `pnpm build` first).               |
| `pnpm run wasm:build`        | Rebuilds the Rust modules into `src/wasm/` (needs Rust). `wasm:check` verifies the committed builds.            |
| `pnpm run licenses:sync`     | Updates the list of packages shipped to the browser, shown on `/acknowledgements`.                              |
| `pnpm run bench:*`           | Benchmarks: `scanner`, `wasm`, `qr-encode`, `transfer`, `outer-code`, `colour`, `optical`, `feedback` and more. |
| `pnpm run release:dry-run`   | Previews the next version and changelog from the Conventional Commits on `main`.                                |

</details>

## Architecture

Every page is pre-rendered to static HTML at build time and hosted on Cloudflare Workers Static Assets, with no server code ([ADR 0012](docs/adr/0012-cloudflare-workers-static-assets-and-multi-environment.md)). Once a page loads, React takes over and everything else happens in the tab. The heavy work runs in Web Workers and in our own Rust compiled to WebAssembly.

```mermaid
flowchart LR
  subgraph Browser["Your browser tab"]
    direction LR
    Pages["Pages<br/>React 19 + Vike"]
    subgraph Packages["src/packages"]
      Payload["qr-payload"]
      Matrix["qr-matrix"]
      Export["qr-export"]
      Scan["scannability<br/>(worker)"]
      Camera["optical-scanner<br/>(worker)"]
      Transfer["optical-transfer"]
      Bulk["bulk-csv"]
      OpticalModem["optical-modem"]
    end
    subgraph Wasm["src/wasm (Rust)"]
      Encode["qr-encode"]
      Decode["qr-decode"]
      Fec["prism-fec"]
      Fountain["fountain-bcur"]
      Excel["excel-parse"]
      OptSim["optical-sim"]
      Modem["modem"]
      SelfTest["selftest"]
    end
  end
  Host["Cloudflare Workers<br/>static files only"]

  Host -- "HTML, JS, CSS, .wasm" --> Pages
  Pages --> Payload
  Pages --> Matrix --> Encode
  Pages --> Export --> Matrix
  Export --> Payload
  Pages --> Scan --> Decode
  Scan --> OptSim
  Pages --> Camera --> Decode
  Pages --> Transfer --> Fec
  Transfer --> Fountain
  Transfer --> Matrix
  Pages --> Bulk --> Excel
  Pages --> OpticalModem --> Modem
  SelfTest -. "loader check" .-> Wasm
```

Inside the tab, arrows show what calls what. The host only serves files, and nothing you make goes back to it.

| Layer       | Choice                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| UI          | React 19 and TypeScript (strict)                                                                                                                                                                                   |
| Routing     | Vike, with every page pre-rendered at build time; page scripts start after first paint ([ADR 0034](docs/adr/0034-page-content-at-prerender.md), [ADR 0035](docs/adr/0035-page-scripts-start-after-first-paint.md)) |
| Build       | Vite 6                                                                                                                                                                                                             |
| Styling     | Tailwind CSS v4, CSS-first: tokens and the dark variant live in `src/layouts/index.css`, and there is no `tailwind.config.js` ([STYLE_GUIDE.md](docs/public/STYLE_GUIDE.md))                                       |
| Compute     | Our own Rust compiled to WebAssembly, with no third-party crates ([ADR 0033](docs/adr/0033-rust-webassembly-modules.md), [RUST.md](docs/RUST.md))                                                                  |
| Concurrency | Web Workers for scannability, matrix and maze building, scanning and decoding, passing pixels as transferable `ArrayBuffer`s ([SCALING.md](docs/public/SCALING.md))                                                |
| Tests       | Vitest with jsdom and axe-core (`tests/utils/axe.ts`), and Playwright with axe for end-to-end tests                                                                                                                |

The runtime dependencies are React, React DOM, Vike, vike-react and lucide-react. That's the whole list. A new one needs its own ADR first ([ADR 0040](docs/adr/0040-in-house-first.md)).

<details>
<summary><strong>Deep modules in <code>src/packages/</code></strong></summary>

App code imports a package only through its root entry point, and `scripts/check_boundaries.js` enforces it ([ADR 0007](docs/adr/0007-deep-modules-dependency-cruiser.md), [ADR 0052](docs/adr/0052-shared-core-package.md), [src/packages/README.md](src/packages/README.md)). For copy-paste integration recipes and public API contracts, see [INTEGRATION.md](docs/public/INTEGRATION.md).

| Package            | Responsibility                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `core`             | Shared leaf code: types, colour and contrast maths, sanitisers, ZIP writing                              |
| `qr-payload`       | Builds, parses and validates the payload for every content type                                          |
| `qr-matrix`        | Turns a configuration into a module matrix and draws it: patterns, eyes, logos, mosaic and mazes         |
| `qr-export`        | Templates and self-contained, sanitised SVG export                                                       |
| `qr-decode`        | The JavaScript side of our QR decoder (`crates/qr-decode`)                                               |
| `scannability`     | Off-thread contrast audits, decoding checks and the scannability verdict                                 |
| `optical-scanner`  | The camera session and off-thread decoding for live cameras and image files                              |
| `optical-transfer` | File transfer: Prism frames, fountain and outer codes, sender, receiver, multi-code, feedback            |
| `optical-modem`    | Experimental colour modem, off unless the build sets `VITE_OPTICAL_MODEM=true`                           |
| `link-safety`      | Offline checks for disguised links                                                                       |
| `wallet-pass`      | Apple `.pkpass` files and Google Wallet save links, built and signed in the browser with the user's keys |
| `bulk-csv`         | The Bulk CSV generator's parsing and batching                                                            |
| `arcade`           | Game logic and damage analytics for the QR Arcade                                                        |
| `wasm-runtime`     | Loads and instantiates our WebAssembly modules                                                           |

The Rust crates live in `crates/` and build into `src/wasm/`. [crates/README.md](crates/README.md) gives a workspace overview, and [docs/RUST.md](docs/RUST.md) documents each crate's ABI, loader and size budget.

</details>

<details>
<summary><strong>Project layout</strong></summary>

```text
.
├── AGENTS.md            Invariants for contributors and AI agents
├── CLAUDE.md            Claude Code memory; imports AGENTS.md
├── CONTEXT.md           Domain glossary (use these terms)
├── CONTRIBUTING.md      How to propose a change
├── RELEASING.md         Release, deployment and rollback runbook
├── crates/              Rust sources for the WebAssembly modules
├── docs/                Design docs, ADRs, benchmarks, public guides and README assets
├── e2e/                 Playwright end-to-end tests
├── public/              Static assets, _headers, _redirects and the web app manifest
├── scripts/             Build, audit, benchmark and release scripts
├── src/
│   ├── components/      React components; ui/ holds the shared primitives (see UI_CATALOG.md)
│   ├── data/            Page copy, navigation and landing pages
│   ├── hooks/           React hooks (download, upload, scannability, focus)
│   ├── layouts/         Layout, document head and index.css (theme tokens)
│   ├── packages/        Deep modules (see above)
│   ├── pages/           Vike routes: one folder per page
│   ├── utils/           App utilities (file names, style files, template storage)
│   └── wasm/            Committed, reproducible WebAssembly builds
└── tests/               Vitest tests for scripts, tooling and cross-cutting behaviour
```

</details>

## Quality gates

`pnpm run lint` runs the Node-only static checks CI runs: dependency licences and the allowlist, the storage allowlist audit, platform-independent paths, Markdown links and anchors, TypeScript, package boundaries, ESLint (with jsx-a11y and security rules), Knip for dead code, WCAG contrast of the UI colours, design tokens, Prettier and a duplication limit. The secret scanner runs in pre-commit hooks and via `pnpm run secret-scanner`. ShellCheck and Semgrep run locally in git hooks (warning when the binaries are not on `PATH`, or failing closed with `STRICT_HOOKS=1`), inside the Dev Container, and strictly via `pnpm run check:shellcheck`, `pnpm run check:semgrep` and `pnpm run lint:all`. CI enforces every scanner strictly and adds unit tests with coverage, end-to-end tests, the build with its bundle AST audit and CSP hashing, a reproducibility check of the committed WebAssembly, Node and Python dependency audits (`pnpm audit` and `node scripts/ci/python_audit.js`) and Lighthouse.

Size budgets are hard failures, checked by `pnpm run check-bundle-size`:

- The check fails if any page's first load (HTML, CSS and startup scripts, gzipped) exceeds 260 KB, or 264 KB once the Rust modules the page fetches on open are added.
- It fails if all shipped JavaScript and CSS together exceed 665 KB gzipped.
- It fails if React and react-dom leave their own `vendor` chunk, which stays cached across app-only releases.

The README has its own check too. `scripts/readme_audit.js` runs inside `pnpm run docs:lint`. It rejects dash punctuation and a list of filler words in this file, `CONTRIBUTING.md` and the SVGs in `docs/assets/`. It also checks that every image has alt text and a file behind it, and keeps the assets under a size budget. The [README Assets](.github/workflows/readme-assets.yml) workflow retakes the screenshots on a CI runner and commits them to the branch it runs on.

## Status

The generator, checker, scanner and arcade are released features on [qrcraftly.com](https://qrcraftly.com). File transfer is in beta, and its faster modes stay behind switches until real-device results back their numbers. Current work goes into polishing what's there rather than adding new tools. Open work is in [GitHub Issues](https://github.com/fderuiter/QRCraftly-web/issues), technical discussions and updates live in [GitHub Discussions](https://github.com/fderuiter/QRCraftly-web/discussions), and each release's changes are in [CHANGELOG.md](CHANGELOG.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. The short version: branch from `main`, keep everything client-side, reuse the shared UI components, run `pnpm run lint` and `pnpm exec vitest run`, and open a pull request with a [Conventional Commits](https://www.conventionalcommits.org/) title. [AGENTS.md](AGENTS.md) holds the rules that the checks enforce.

New to the codebase? Introduce yourself in the [welcome thread (#1895)](https://github.com/fderuiter/QRCraftly-web/discussions/1895), check the [first-contribution thread (#1894)](https://github.com/fderuiter/QRCraftly-web/discussions/1894), or start a topic in [GitHub Discussions](https://github.com/fderuiter/QRCraftly-web/discussions).

Cloudflare Workers Builds does every deploy. A merge to `main` updates the staging preview, and production moves once a week, when the weekly release pull request merges ([ADR 0053](docs/adr/0053-weekly-production-deploys.md)). [RELEASING.md](RELEASING.md) has the details.

## Documentation map

| Topic                     | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Invariants and vocabulary | [AGENTS.md](AGENTS.md), [CONTEXT.md](CONTEXT.md)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Decisions                 | [docs/adr](docs/adr/)                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Product                   | [product.md](product.md), [PLEDGE.md](docs/PLEDGE.md)                                                                                                                                                                                                                                                                                                                                                                                                             |
| Security and abuse        | [SECURITY.md](docs/SECURITY.md), [ABUSE_PROTECTIONS.md](docs/ABUSE_PROTECTIONS.md), [COMPLIANCE.md](docs/public/COMPLIANCE.md)                                                                                                                                                                                                                                                                                                                                    |
| UI and styling            | [UI_CATALOG.md](docs/public/UI_CATALOG.md), [STYLE_GUIDE.md](docs/public/STYLE_GUIDE.md)                                                                                                                                                                                                                                                                                                                                                                          |
| Accessibility             | [ACCESSIBILITY.md](ACCESSIBILITY.md)                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Performance and workers   | [SCALING.md](docs/public/SCALING.md), [RUST.md](docs/RUST.md), [crates/README.md](crates/README.md)                                                                                                                                                                                                                                                                                                                                                               |
| Integration and packages  | [INTEGRATION.md](docs/public/INTEGRATION.md), [src/packages/README.md](src/packages/README.md)                                                                                                                                                                                                                                                                                                                                                                    |
| File transfer             | [Optical Transfer design](docs/optical-transfer/README.md), [TRANSFER_BENCHMARK.md](docs/TRANSFER_BENCHMARK.md), [TRANSFER_DEVICE_CHECKLIST.md](docs/TRANSFER_DEVICE_CHECKLIST.md), [OPTICAL_RESEARCH.md](docs/OPTICAL_RESEARCH.md)                                                                                                                                                                                                                               |
| Workflow and releases     | [CONTRIBUTING.md](CONTRIBUTING.md), [WORKFLOWS.md](docs/WORKFLOWS.md), [RELEASING.md](RELEASING.md), [CHANGELOG.md](CHANGELOG.md), [FOUNDRY.md](docs/FOUNDRY.md)                                                                                                                                                                                                                                                                                                  |
| Self-hosting              | [SELF_HOSTING.md](docs/public/SELF_HOSTING.md)                                                                                                                                                                                                                                                                                                                                                                                                                    |
| SEO                       | [SEO_MEASUREMENT.md](docs/SEO_MEASUREMENT.md)                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Agents                    | [docs/agents](docs/agents/)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Community and discussions | [GitHub Discussions](https://github.com/fderuiter/QRCraftly-web/discussions), [welcome thread (#1895)](https://github.com/fderuiter/QRCraftly-web/discussions/1895), [first-contribution thread (#1894)](https://github.com/fderuiter/QRCraftly-web/discussions/1894), 10-part developer series ([part 1 (#1896)](https://github.com/fderuiter/QRCraftly-web/discussions/1896) to [part 10 (#1905)](https://github.com/fderuiter/QRCraftly-web/discussions/1905)) |

## Security

> [!IMPORTANT]
> Report vulnerabilities privately, as described in [SECURITY.md](docs/SECURITY.md#reporting-a-vulnerability). Please don't open a public issue for a security problem.

## License

[AGPL-3.0-or-later](LICENSE.md) © fderuiter. The [/acknowledgements](https://qrcraftly.com/acknowledgements) page lists the open-source packages the site ships, with their licences.

SPDX-License-Identifier: AGPL-3.0-or-later
