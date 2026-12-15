---
publish-approved: true
audience: developers # operator and developer documentation, not published on /security
---

# Self-Hosting QRCraftly

QRCraftly is a static web application with no backend runtime, API, or database. Every QR code, scan, export, wallet pass, and optical file transfer runs in the browser tab. Hosting your own copy keeps visitor IP addresses and HTTP request logs entirely on your own infrastructure, which is useful for regulated environments (HIPAA, GDPR) and air-gapped intranets.

## Prerequisites

- [Node.js](https://nodejs.org/) `^22.22.2` or `>=24.15.0`
- [pnpm](https://pnpm.io/) (run `corepack enable` once to use the pinned version in `package.json`)
- A static HTTPS host: Cloudflare Workers/Pages, Nginx, Caddy, or another static web server capable of setting custom response headers

Rust is **not** required to build or self-host QRCraftly. Precompiled, reproducible `.wasm` binaries are committed under `src/wasm/` and consumed directly by `pnpm build`. You only need Rust if you modify crates under `crates/`.

## Building the static site and host configs

Clone the repository, install dependencies, and run the production build:

```bash
git clone https://github.com/fderuiter/QRCraftly-web.git
cd QRCraftly-web
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` pre-renders every route to static HTML in `dist/client/`, injects per-build SHA-256 inline-script hashes into `dist/client/_headers` via `scripts/csp_hash_injector.js`, and then runs `scripts/generate_deploy_configs.js` to emit ready-to-use server configurations outside `dist/client/`:

- `dist/client/` — the complete static site to serve (HTML, CSS, JS, `.wasm`, icons, `sw.js`, `404.html`, `version.json`, `_headers`, `_redirects`).
- `dist/deploy/nginx.conf` — generated Nginx `server` block with exact post-build CSP hashes, security headers, cache lifetimes, 301 redirects, trailing-slash dropping, and `404.html` handling.
- `dist/deploy/Caddyfile` — generated Caddy v2 site block with the same headers, cache lifetimes, redirects, trailing-slash dropping, and `404.html` handling.

Generated configs live under `dist/deploy/` rather than `dist/client/` so the service worker (`scripts/generate_sw.js`) does not precache them and `scripts/emitted_asset_audit.js` inspects only browser assets.

> Always re-run `pnpm build` and copy both `dist/client/` and the regenerated config from `dist/deploy/` whenever you upgrade QRCraftly. Inline-script SHA-256 CSP hashes change across builds; serving a new `dist/client/` with an older Nginx or Caddy config will block page scripts.

## HTTPS requirements

Serve QRCraftly over HTTPS (TLS 1.2 or higher), even on private intranets:

- **WebCrypto API:** Encrypted optical file transfers (AES-256-GCM with HKDF-SHA-256) and browser-signed Apple/Google wallet passes require a secure context (`https://` or `http://localhost`).
- **Camera and geolocation APIs:** `navigator.mediaDevices.getUserMedia` (used by the QR scanner, checker, and file transfer receiver) and `navigator.geolocation` are disabled by browsers on plain HTTP origins.
- **HSTS:** `Strict-Transport-Security: max-age=63072000; includeSubDomains` instructs browsers to require HTTPS for the host and its subdomains. Ensure your TLS certificates are valid for your hostname and any subdomains before enabling HSTS in production.

## Deploying on Cloudflare Workers or Pages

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

## Deploying on Nginx

1. Copy `dist/client/` to your web root (for example `/var/www/qrcraftly/dist/client`) and copy `dist/deploy/nginx.conf` to `/etc/nginx/conf.d/qrcraftly.conf`.
2. Edit `server_name`, `root`, `ssl_certificate`, and `ssl_certificate_key` in `/etc/nginx/conf.d/qrcraftly.conf` to match your host and TLS certificates.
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

1. Copy `dist/client/` to your web root (for example `/var/www/qrcraftly/dist/client`) and copy `dist/deploy/Caddyfile` into your Caddy configuration.
2. Replace `qr.example.internal` with your hostname and update the `root *` path.
   - For public domains, Caddy automatically provisions and renews Let's Encrypt TLS certificates.
   - For private intranets without public DNS, add `tls internal` (or `tls /path/to/cert.pem /path/to/key.pem`) inside the site block.
3. Validate and reload Caddy:

   ```bash
   caddy validate --config /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```

## Search-engine indexing on your own domain

`scripts/generate_deploy_configs.js` intentionally omits the maintainer-specific `https://:subdomain.fpderuiter.workers.dev/*` `X-Robots-Tag: noindex` rule from `dist/deploy/nginx.conf` and `dist/deploy/Caddyfile`.

If you are hosting a private, staging, or internal instance that should not be indexed by search engines, add `X-Robots-Tag: noindex` for your host:

- **Nginx:** add `add_header X-Robots-Tag "noindex" always;` alongside the global security headers (including inside cache `location` blocks).
- **Caddy:** add `X-Robots-Tag "noindex"` inside the `(qrcraftly_security_headers)` snippet.
- **Cloudflare:** add a host-scoped rule in `public/_headers` before running `pnpm build`.

## Air-gapped intranet hosting

Because QRCraftly makes zero third-party network requests (all fonts, icons, scripts, and `.wasm` modules are self-hosted and enforced at build time by `scripts/emitted_asset_audit.js`), it runs cleanly on networks with no internet access:

1. Build on a connected workstation or CI runner with `pnpm install --frozen-lockfile && pnpm build`.
2. Verify the build artifact bundle (`dist/client/` and `dist/deploy/`) and transfer it across your air-gap boundary.
3. Configure Nginx or Caddy on the internal HTTPS server with your organization's internal CA certificate so browsers trust the origin for WebCrypto and camera access.
4. When upgrading to a new QRCraftly release, repeat the build and transfer both `dist/client/` and `dist/deploy/` together so the updated CSP hashes and service worker precache manifest (`sw.js`) stay aligned.

## Verifying live headers and routing

Run QRCraftly's production header and deployment integrity suite against your live HTTPS URL:

```bash
PLAYWRIGHT_TEST_BASE_URL=https://qr.example.internal pnpm exec playwright test e2e/production-headers.spec.ts
```

This test verifies over HTTP that:

- Core pages (`/`, `/about`, `/wifi-qr-code`, `/qr-code-scanner`), `/sw.js`, `/manifest.json`, `/llms.txt`, `/.well-known/security.txt`, redirects, and the 404 page all return every security header from `public/_headers`.
- Every page's `Content-Security-Policy` response header matches its prerendered `<meta>` CSP plus `frame-ancestors 'none'`.
- Retired routes from `public/_redirects` return HTTP 301 with the expected `Location` header, trailing slashes are dropped, and unknown paths return HTTP 404 with the prerendered 404 page.
- `/version.json` returns `Cache-Control: no-store` and every asset listed in `sw.js` matches its build-time SHA-256 digest.
