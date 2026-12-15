#!/usr/bin/env bash
set -euo pipefail

bash "$(dirname "$0")/install_playwright.sh" chromium
# The tests tagged @prod (#1228): the page loads, the CSP holds, a code downloads, the scanner reads
# with its self-hosted decoder, and file transfers complete in both formats, all on the deployed site.
# production-headers.spec.ts (#1353) also checks the headers the host really sends and that the
# deployed files match the build (set EXPECTED_COMMIT, EXPECTED_VERSION, or EXPECTED_MANIFEST_PATH
# to verify live responses against the attested CI manifest).
pnpm exec playwright test --grep @prod --project=chromium --project=chromium-csp
