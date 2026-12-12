#!/usr/bin/env bash
set -euo pipefail

# Installs Playwright's system libraries and browsers in CI, each under a time limit with retries.
# The browsers come from ~/.cache/ms-playwright when the setup action restored it. The system
# libraries always come from apt (WebKit and Firefox need packages the runner image lacks), and an
# apt mirror can stall: on 2026-10-09 it took 26m45s instead of about a minute and ran E2E out of time.
# Usage: install_playwright.sh [browser ...]   (no browser installs all of them)

ATTEMPTS="${PLAYWRIGHT_INSTALL_ATTEMPTS:-3}"
ATTEMPT_SECONDS="${PLAYWRIGHT_INSTALL_ATTEMPT_SECONDS:-240}"
BACKOFF_SECONDS="${PLAYWRIGHT_INSTALL_BACKOFF_SECONDS:-15}"

export DEBIAN_FRONTEND=noninteractive

# Give up on a dead mirror connection quickly so the attempt limit is spent on retries.
# `timeout` kills pnpm but not the apt-get it started under sudo, so that apt-get keeps the dpkg lock
# after an attempt times out; wait for it instead of failing the next attempts at once.
echo 'Acquire::Retries "5"; Acquire::http::Timeout "30"; Acquire::https::Timeout "30"; DPkg::Lock::Timeout "200";' |
  sudo tee /etc/apt/apt.conf.d/80-playwright-ci >/dev/null

retry() {
  local attempt
  for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
    if timeout --kill-after=15 "$ATTEMPT_SECONDS" "$@"; then
      return 0
    fi
    echo "::warning::'$*' failed or timed out (attempt $attempt of $ATTEMPTS)"
    # A killed or transient apt run can leave dpkg half configured or partial apt lists corrupt;
    # repair dpkg, clear partial lists/cache, and back off before retrying so a brief mirror sync clears.
    sudo dpkg --configure -a || true
    sudo rm -rf /var/lib/apt/lists/partial || true
    sudo apt-get clean || true
    if ((attempt < ATTEMPTS && BACKOFF_SECONDS > 0)); then
      sleep "$((BACKOFF_SECONDS * attempt))"
    fi
  done
  return 1
}

if [ "${PLAYWRIGHT_SKIP_INSTALL_DEPS:-0}" != "1" ]; then
  retry pnpm exec playwright install-deps "$@"
fi
retry pnpm exec playwright install "$@"
