---
publish-approved: true
audience: developers # operator and developer documentation, not published on /security
---

# Self-Hosting QRCraftly

QRCraftly is a static web application with no backend runtime, API, or database. Every QR code, scan, export, wallet pass, and optical file transfer runs in the browser tab. Hosting your own copy keeps visitor IP addresses and HTTP request logs entirely on your own infrastructure, which is useful for regulated environments (HIPAA, GDPR) and air-gapped intranets.

For Nginx, Caddy, and air-gapped hosts, deploy directly from a verified [GitHub Release](https://github.com/fderuiter/QRCraftly-web/releases) archive without cloning the repository or installing Node.js or pnpm. Build from source only when deploying to Cloudflare Workers/Pages or customizing `wrangler.jsonc` or `public/_headers`.

## Prerequisites

- **Deploying from a GitHub Release (recommended for Nginx, Caddy, and air-gapped hosts):**
  - A static HTTPS web server: Nginx, Caddy, or another static web server capable of setting custom response headers
  - `tar` and `sha256sum` (or `shasum -a 256` on macOS)
  - Optional: [GitHub CLI (`gh`)](https://cli.github.com/) to verify the cryptographic SLSA build provenance and CycloneDX SBOM attestations
  - Node.js, pnpm, and Rust are **not** required.
- **Deploying to Cloudflare Workers/Pages or building from source:**
  - [Node.js](https://nodejs.org/) `^22.22.2` or `>=24.15.0`
  - [pnpm](https://pnpm.io/) (run `corepack enable` once to use the pinned version in `package.json`)
  - Rust is **not** required. Precompiled, reproducible `.wasm` binaries are committed under `src/wasm/` and consumed directly by `pnpm build`. You only need Rust if you modify crates under `crates/`.

## Deploying from a verified GitHub Release (recommended)

Starting with `v0.18.0`, every published [GitHub Release](https://github.com/fderuiter/QRCraftly-web/releases) ships:

- `qrcraftly-vX.Y.Z.tar.gz` — unified release archive containing both:
  - `client/` — the complete pre-rendered static site to serve (HTML, CSS, JS, `.wasm`, icons, `sw.js`, `404.html`, `version.json`, `_headers`, `_redirects`).
  - `deploy/nginx.conf` — generated Nginx `server` block with exact post-build SHA-256 inline-script CSP hashes, security headers, cache lifetimes, 301 redirects, trailing-slash dropping, and `404.html` handling.
  - `deploy/Caddyfile` — generated Caddy v2 site block with the same headers, cache lifetimes, redirects, trailing-slash dropping, and `404.html` handling.
- `SHA256SUMS` — SHA-256 checksums for `qrcraftly-vX.Y.Z.tar.gz`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`.
- `MANIFEST.sha256` — full 64-character SHA-256 digests for every shipped file in `client/`.
- `qrcraftly-vX.Y.Z.cdx.json` — deterministic CycloneDX 1.6 JSON SBOM recording resolved npm packages, first-party Rust workspace crates and WebAssembly digests, and shipped `MANIFEST.sha256` files.
- A cryptographic SLSA build provenance attestation signed by GitHub's OIDC issuer covering `qrcraftly-vX.Y.Z.tar.gz`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json`.
- A cryptographic CycloneDX SBOM attestation signed by GitHub's OIDC issuer for `qrcraftly-vX.Y.Z.tar.gz`.

> **Note:** Releases `v0.17.0` and earlier include `client/` inside `qrcraftly-vX.Y.Z.tar.gz` and `SHA256SUMS` only (without `MANIFEST.sha256` or bundled `deploy/` configs). If you need to stay on `v0.17.0` or earlier, use [Building from source and deploying to Cloudflare Workers or Pages](#building-from-source-and-deploying-to-cloudflare-workers-or-pages) to generate matching server configs.

### 1. Download the release assets

Replace `vX.Y.Z` with a release tag from `v0.18.0` onward (for example `v0.18.0`):

```bash
VERSION=vX.Y.Z
BASE="https://github.com/fderuiter/QRCraftly-web/releases/download/${VERSION}"
curl -fsSLO "${BASE}/qrcraftly-${VERSION}.tar.gz"
curl -fsSLO "${BASE}/SHA256SUMS"
curl -fsSLO "${BASE}/MANIFEST.sha256"
curl -fsSLO "${BASE}/qrcraftly-${VERSION}.cdx.json"
```

If you have the GitHub CLI installed, you can download all four assets in one command:

```bash
gh release download "$VERSION" --repo fderuiter/QRCraftly-web \
  --pattern "qrcraftly-${VERSION}.tar.gz" \
  --pattern "SHA256SUMS" \
  --pattern "MANIFEST.sha256" \
  --pattern "qrcraftly-${VERSION}.cdx.json"
```

### 2. Verify checksum, SLSA build provenance, and CycloneDX SBOM attestation

Verify the SHA-256 digests for the tarball, `MANIFEST.sha256`, and `qrcraftly-${VERSION}.cdx.json` against `SHA256SUMS`:

```bash
sha256sum -c SHA256SUMS
```

> **Note:** If you intentionally skipped downloading `MANIFEST.sha256` or `qrcraftly-${VERSION}.cdx.json`, pass `--ignore-missing` (`sha256sum -c --ignore-missing SHA256SUMS`) to verify only the downloaded files.

Verify the cryptographic SLSA build provenance attestations for the tarball, `MANIFEST.sha256`, and `qrcraftly-${VERSION}.cdx.json`, and the CycloneDX SBOM attestation for the tarball, with the GitHub CLI:

```bash
gh attestation verify "qrcraftly-${VERSION}.tar.gz" --repo fderuiter/QRCraftly-web
gh attestation verify MANIFEST.sha256 --repo fderuiter/QRCraftly-web
gh attestation verify "qrcraftly-${VERSION}.cdx.json" --repo fderuiter/QRCraftly-web
gh attestation verify "qrcraftly-${VERSION}.tar.gz" --repo fderuiter/QRCraftly-web --predicate-type https://cyclonedx.org/bom
```

### 3. Extract and optionally verify every client asset

Extract the archive to obtain both `client/` and `deploy/`:

```bash
mkdir -p qrcraftly
tar -xzf "qrcraftly-${VERSION}.tar.gz" -C qrcraftly
```

Optionally verify every extracted file in `client/` against the attested `MANIFEST.sha256`:

```bash
MANIFEST_ABS=$(realpath MANIFEST.sha256)
(cd qrcraftly/client && sha256sum -c "$MANIFEST_ABS")
```

> Always deploy `client/` and the matching `deploy/` config from the same release archive whenever you upgrade QRCraftly. Inline-script SHA-256 CSP hashes change across releases; serving a new `client/` with an older Nginx or Caddy config will block page scripts.

## HTTPS requirements

Serve QRCraftly over HTTPS (TLS 1.2 or higher), even on private intranets:

- **WebCrypto API:** Encrypted optical file transfers (AES-256-GCM with HKDF-SHA-256) and browser-signed Apple/Google wallet passes require a secure context (`https://` or `http://localhost`).
- **Camera and geolocation APIs:** `navigator.mediaDevices.getUserMedia` (used by the QR scanner, checker, and file transfer receiver) and `navigator.geolocation` are disabled by browsers on plain HTTP origins.
- **HSTS:** `Strict-Transport-Security: max-age=63072000; includeSubDomains` instructs browsers to require HTTPS for the host and its subdomains. Ensure your TLS certificates are valid for your hostname and any subdomains before enabling HSTS in production.

## Deploying on Nginx

1. Copy the extracted `client/` directory (or `dist/client/` if building from source) to your web root (for example `/var/www/qrcraftly/client`) and copy `deploy/nginx.conf` (or `dist/deploy/nginx.conf`) to `/etc/nginx/conf.d/qrcraftly.conf`.
2. Edit `server_name`, `root`, `ssl_certificate`, and `ssl_certificate_key` in `/etc/nginx/conf.d/qrcraftly.conf` to match your host, web root path, and TLS certificates.
3. Add a port 80 redirect block if you want plain HTTP requests upgraded to HTTPS:

   ```nginx
   server {
       listen 80;
       listen [::]:80;
       server_name qr.example.internal;
       return 301 https://$host$request_uri;
   }
   ```

4. Test and reload Nginx:

   ```bash
   sudo nginx -t
   sudo systemctl reload nginx
   ```

The generated `nginx.conf` repeats all global security headers with the `always` flag inside each cache `location` block because Nginx drops `server`-level `add_header` directives whenever a `location` defines its own `add_header`. It also sets `absolute_redirect off;` so redirects emit relative `Location` headers cleanly behind reverse proxies.

## Deploying on Caddy

1. Copy the extracted `client/` directory (or `dist/client/` if building from source) to your web root (for example `/var/www/qrcraftly/client`) and copy `deploy/Caddyfile` (or `dist/deploy/Caddyfile`) into your Caddy configuration.
2. Replace `qr.example.internal` with your hostname and update the `root *` path.
   - For public domains, Caddy automatically provisions and renews Let's Encrypt TLS certificates.
   - For private intranets without public DNS, add `tls internal` (or `tls /path/to/cert.pem /path/to/key.pem`) inside the site block.
3. Validate and reload Caddy:

   ```bash
   caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

## Air-gapped intranet hosting

Because QRCraftly makes zero third-party network requests (all fonts, icons, scripts, and `.wasm` modules are self-hosted and enforced at build time by `scripts/emitted_asset_audit.js`), it runs cleanly on networks with no internet access:

1. On a connected workstation, download `qrcraftly-vX.Y.Z.tar.gz`, `SHA256SUMS`, `MANIFEST.sha256`, and `qrcraftly-vX.Y.Z.cdx.json` from [GitHub Releases](https://github.com/fderuiter/QRCraftly-web/releases).
2. Verify integrity, SLSA build provenance, and CycloneDX SBOM attestation on the connected workstation with `sha256sum -c SHA256SUMS`, `gh attestation verify qrcraftly-vX.Y.Z.tar.gz --repo fderuiter/QRCraftly-web`, `gh attestation verify MANIFEST.sha256 --repo fderuiter/QRCraftly-web`, `gh attestation verify qrcraftly-vX.Y.Z.cdx.json --repo fderuiter/QRCraftly-web`, and `gh attestation verify qrcraftly-vX.Y.Z.tar.gz --repo fderuiter/QRCraftly-web --predicate-type https://cyclonedx.org/bom`. If you intentionally skip downloading `MANIFEST.sha256` or `qrcraftly-vX.Y.Z.cdx.json`, run `sha256sum -c --ignore-missing SHA256SUMS` instead.
3. Transfer the verified tarball (and optionally `MANIFEST.sha256` and `qrcraftly-vX.Y.Z.cdx.json`) across your air-gap boundary.
4. Extract the tarball on the internal HTTPS server to obtain both `client/` and `deploy/`, optionally run `sha256sum -c` against `MANIFEST.sha256` inside `client/`, and configure Nginx or Caddy with your organization's internal CA certificate so browsers trust the origin for WebCrypto and camera access.
5. When upgrading to a new QRCraftly release, verify and transfer the new release tarball so `client/`, `deploy/`, inline-script CSP hashes, and the service worker precache manifest (`sw.js`) stay aligned together.

## Search-engine indexing on your own domain

`scripts/generate_deploy_configs.js` intentionally omits the maintainer-specific `https://:subdomain.fpderuiter.workers.dev/*` `X-Robots-Tag: noindex` rule from `deploy/nginx.conf` and `deploy/Caddyfile`.

If you are hosting a private, staging, or internal instance that should not be indexed by search engines, add `X-Robots-Tag: noindex` for your host:

- **Nginx:** add `add_header X-Robots-Tag "noindex" always;` alongside the global security headers (including inside cache `location` blocks).
- **Caddy:** add `X-Robots-Tag "noindex"` inside the `(qrcraftly_security_headers)` snippet.
- **Cloudflare:** add a host-scoped rule in `public/_headers` before running `pnpm build`.

## Building from source and deploying to Cloudflare Workers or Pages

Follow this path when deploying to Cloudflare Workers/Pages or when customizing `wrangler.jsonc`, `public/_headers`, or application code.

### Building the static site and host configs

Clone the repository, install dependencies, and run the production build:

```bash
git clone https://github.com/fderuiter/QRCraftly-web.git
cd QRCraftly-web
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` pre-renders every route to static HTML in `dist/client/`, injects per-build SHA-256 inline-script hashes into `dist/client/_headers` via `scripts/csp_hash_injector.js`, and then runs `scripts/generate_deploy_configs.js` to emit ready-to-use server configurations outside `dist/client/`:

- `dist/client/` — the complete static site to serve.
- `dist/deploy/nginx.conf` — generated Nginx `server` block matching the build's CSP hashes.
- `dist/deploy/Caddyfile` — generated Caddy v2 site block matching the build's CSP hashes.

Generated configs live under `dist/deploy/` rather than `dist/client/` so the service worker (`scripts/generate_sw.js`) does not precache them and `scripts/emitted_asset_audit.js` inspects only browser assets.

> When building from source, always re-run `pnpm build` and copy both `dist/client/` and the regenerated config from `dist/deploy/` whenever you upgrade QRCraftly.

### Deploying on Cloudflare Workers or Pages

Cloudflare Workers with Static Assets and Cloudflare Pages natively read `wrangler.jsonc`, `dist/client/_headers`, and `public/_redirects`.

1. Review `wrangler.jsonc` and update `"name"` to your own Worker name. Keep the `assets` block intact:
   - `"directory": "dist/client"`
   - `"html_handling": "drop-trailing-slash"` (serves `/about/index.html` at `/about` and redirects `/about/` to `/about`)
   - `"not_found_handling": "404-page"` (serves `404.html` with HTTP status 404)
2. Review `public/_headers` before building. The last block prevents search engines from indexing the maintainer's `workers.dev` preview URLs:

   ```text
   https://:subdomain.fpderuiter.workers.dev/*
     X-Robots-Tag: noindex
   ```

   Remove that block or replace `fpderuiter` with your own Cloudflare account subdomain before running `pnpm build`, so `dist/client/_headers` reflects your own domain policy.

3. Build and deploy with Wrangler:

   ```bash
   pnpm build
   pnpm exec wrangler deploy
   ```

## Verifying live headers and routing

From a source checkout with Node.js and pnpm, run QRCraftly's production header and deployment integrity suite against your live HTTPS URL:

```bash
PLAYWRIGHT_TEST_BASE_URL=https://qr.example.internal pnpm exec playwright test e2e/production-headers.spec.ts
```

This test verifies over HTTP that:

- Core pages (`/`, `/about`, `/wifi-qr-code`, `/qr-code-scanner`), `/sw.js`, `/manifest.json`, `/llms.txt`, `/.well-known/security.txt`, redirects, and the 404 page all return every security header from `public/_headers`.
- Every page's `Content-Security-Policy` response header matches its prerendered `<meta>` CSP plus `frame-ancestors 'none'`.
- Retired routes from `public/_redirects` return HTTP 301 with the expected `Location` header, trailing slashes are dropped, and unknown paths return HTTP 404 with the prerendered 404 page.
- `/version.json` returns `Cache-Control: no-store` and every asset listed in `sw.js` matches its build-time SHA-256 digest.
