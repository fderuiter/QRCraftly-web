# Changelog

All notable changes to this project will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

## [0.19.0] - 2026-12-22

### Features

- **spreadsheet-to-vcf**: Add targeted field errors, CSV error export, TXT support, and bulk QR link (#2052) (`b510425`)
- **location**: Default location QR codes to universal HTTPS Maps links (#2049) (`56b5288`)

### Bug Fixes

- **docs**: Rewrite non-manifest relative doc links to GitHub URLs (#2053) (`a1b856e`)
- **file-transfer**: Remediate accessibility, FPS lock, pairing QR DPI, and multi-file append (#2051) (`b70fc2a`)
- **scanner**: Make multi-image scanning unclipped, cancellable, and accessible (#2050) (`e18bef5`)
- **security**: Audit inline HTML styles, scripts, and SVGs in emitted asset audit (#2039) (`0fdca15`)
- **security**: Expand banned network APIs and bound fetch scope in bundle audit (#2038) (`eda3ae9`)
- **security**: Block cookieStore and Storage.prototype calls in storage auditor (#2037) (`1daa91b`)
- **wasm**: Enforce QR decoder MAX_SIDE bounds and recover poisoned decoder singletons (#2036) (`a280aa6`)
- **qr-payload**: Validate iCalendar timezones with fail-closed IANA allowlist (#2034) (`d40ba3a`)
- **qr-export**: Escape SVG paint attributes and validate colors in VectorContext (#2033) (`16d87f8`)

### Performance

- Eliminate avoidable WASM and main-thread allocations (#2047) (`e2c5a47`)
- **qr-export**: Preload batch vector assets and optimize hot paths (#2046) (`bbb1ff2`)
- **qr-decode**: Trim WASM binary and remove JS-to-WASM RGBA copies (#2045) (`c8e36be`)
- **build**: Coalesce Rollup chunks and deduplicate worker bundles (#2032) (`e2727e6`)
- Lazy-load interaction-only controls and precompute calculator sample metrics (#2030) (`dfa9fbd`)

### Maintenance

- Consolidate TypeScript clones, Rust core helpers, and jscpd config (#2048) (`542fa94`)
- **security**: Add Rust CodeQL analysis and blocking code_scanning rulesets (#2044) (`2bc2485`)
- **release**: Extend multi-subject SLSA provenance and SBOM dependency graph (#2043) (`20bc696`)
- Cancel closed pull request runs with concurrency groups (#2042) (`adf260e`)
- Cache verified modem.wasm in setup action (#2041) (`89518ad`)
- **eslint**: Retire all seven legacy ESLint exemptions (#2040) (`329b87a`)

---

## [0.18.0] - 2026-12-19

### Features

- Export vCard and MECard files from forms and spreadsheets (#2024) (`57f2de8`)
- **discovery**: Expand llms.txt with docs, routes, and community links (#2018) (`5e4caaf`)
- **pages**: Add developer and self-hosting links to About and Security (#2017) (`6f05e0d`)
- **pre-print**: Add SVG checker diagnostics, reverse sizing, and scaled mockups (#2010) (`27ca503`)
- **arcade**: Render generator styles and maze overlay via shared cached layer (#2009) (`b4e96e9`)
- **scanner**: Add continuous mode, multi-image queue, 500-item history, and structured actions (#2008) (`3d0ce51`)
- Add vCard typed phones, notes, bulk CSV mapping, and Event timezone parity (#2007) (`9fc402b`)
- **bulk-csv**: Build dedicated BulkCsvWorkspace on ToolWorkspaceLayout (#2004) (`7e9f2f7`)
- **guides**: Add deep source links and path checks (#2005) (`1f2ec55`)
- **export**: Add mobile bottom sheet and bounded desktop popover for download options (#2003) (`6625a5b`)
- **generator**: Unify style-file parsers, add header command triggers, and guard template actions (#1991) (`5134e85`)
- **ci**: Add Codespaces docs and scheduled tracker hygiene check (#1978) (`bb53d43`)
- **support**: Add GitHub community links to Contact us section (#1976) (`7592333`)
- **hooks**: Add path-gated tiered hooks, strict wrappers, and parity scripts (#1971) (`e06f146`)
- **seo**: Add per-route sourceAttribution metadata and test coverage (#1960) (`d9d4565`)
- **appearance**: Consolidate appearance accordions and promote mosaic controls (#1958) (`5ccd03b`)
- **ci**: Add weekly metadata drift alerts and local sync script (#1946) (`8937eb2`)
- **security**: Harden postbuild bundle AST and emitted asset audit rules (#1943) (`c902f21`)
- **security**: Add lexical alias tracking and OPFS checks to storage AST auditor (#1942) (`27fbf01`)
- **nav**: Add Tools menu and fix active route matching (#1934) (`660151a`)
- Add full payload parity and cross-format form upgrades (#1933) (`3823343`)
- **a11y**: Add Disclosure primitive, fix RangeInput/ErrorBoundary, and add SC 2.5.8 guards (#1931) (`745b8f0`)

### Bug Fixes

- **logo**: Preserve aspect ratio, fix SVG upload/export, and polish controls (#2006) (`8f0a6c2`)
- **ui**: Use fluid tablet grid, inline chip check, and unified nav ownership (#1998) (`36af4c3`)
- **file-transfer**: Add inline file list, focus restoration, and pre-transfer guards (#1997) (`4f20a82`)
- **a11y**: Standardize editorial link, heading, breadcrumb, and media primitives (#1996) (`1041b94`)
- **inputs**: Guide SEPA remittance mode and fix payload form ARIA and validation (#1995) (`ba3d8ca`)
- **docs**: Align self-hosting SBOM checksums and add CI parity guard (#1994) (`53076ed`)
- **release**: Make release archive deterministic and populate npm SPDX licenses in SBOM (#1993) (`155dbc0`)
- **ci**: Include all shipped src modules in coverage gate with layout and context floors (#1989) (`c850880`)
- **hooks**: Enforce rename gating and CI parity across local hooks and static checks (#1988) (`f8f69e8`)
- **wallet**: Enforce file size/count limits and linear-time PEM parsing (#1987) (`2ec326d`)
- **qr-encode**: Bound WASM allocations and reset poisoned encoder singleton (#1984) (`acc4fc1`)
- **security**: Wrap SanitizedHtml markup with qrcraftly Trusted Types policy (#1982) (`8a33e9b`)
- **deploy**: Harden trailing-slash redirect regexes (#1974) (`71c889c`)
- **optical-transfer**: Supervise slice and reassembly workers with createSupervisedWorker (#1952) (`8b31be3`)
- **templates**: Cap brand template file size and gradient color stop count (#1951) (`0190d2f`)
- **excel-parse**: Eliminate XML slice panics and reset poisoned WASM singleton (#1949) (`21cdf6a`)
- **security**: Unify URL scheme validation for contacts and payments (#1948) (`4c5838b`)
- **security**: Harden URL scheme detection, containment checks, and normalization (#1945) (`b704835`)
- **security**: Harden secret scanner with tiered rules and global matching (#1939) (`de5dcf6`)
- **file-transfer**: Restore keyboard focus, fix a11y gaps, and move mobile settings to secondary slot (#1932) (`3bb7116`)

### Performance

- **ssr**: Keep static prose SSR-only with DOM hydration and lazy SPA fallback (#2015) (`2d7f7c8`)
- **qr-matrix**: Split core renderer with on-demand style engine registry (#2013) (`b9578b4`)
- **qr-canvas**: Capture flat preview directly and pool off-screen canvas (#2012) (`e22b757`)
- **qr-decode**: Move RGBA downscaling to WASM with valley gating (#2011) (`12755f0`)
- **shell**: Isolate shell imports to leaf modules and prune dead CSS (#1956) (`7ac84ca`)
- **qr-matrix**: Cache sampled mosaic grids and blit via ImageData (#1955) (`c7bf989`)
- **qr-encode**: Score all eight masks in one bit-sliced pass (#1954) (`4e22e07`)
- **optical-transfer**: Throttle receiver updates and crop tracked tile ROI (#1953) (`73aa8ea`)

### Maintenance

- **metadata**: Simplify drift workflow and add immediate dispatch verification (#2019) (`99640c8`)
- **modem**: Modularize crate internally and remove internal Clippy allows (#2016) (`df64925`)
- **qr-export**: Split SvgContext into VectorContext frontend and pluggable backends (#2014) (`9e8e8f5`)
- **deps**: Add automated pnpm suppression staleness checks (#1992) (`51e182d`)
- **types**: Remove legacy type assertions in seven security boundary files (#1990) (`4ab587a`)
- **tracker-hygiene**: Add workflow_dispatch reconciliation mode and starter docs (#1986) (`01fd743`)
- **ci**: Sync workflow documentation with .github/workflows/ (#1981) (`b3bb329`)
- Add dependency-review job gated by main CI (#1977) (`d3c5ae8`)
- **security**: Add hardened CodeQL scans on PRs and schedule (#1975) (`4f23c47`)
- Add workspace READMEs, Cargo metadata, and automated doc audits (#1980) (`11a4f53`)
- **release**: Generate and attest deterministic CycloneDX 1.6 SBOM (#1979) (`6290054`)
- Complete SLOW_TEST_PATHS and add dependency drift check (#1972) (`dff25ba`)
- Enforce explicit playwright-cache-scope across workflows (#1970) (`b7fc92e`)
- **release**: Attest and checksum MANIFEST.sha256 alongside release archive (#1967) (`9d57041`)
- **hooks**: Audit committed branch diffs in local lint and pre-push (#1969) (`de83031`)
- Extract shared composite actions for pre-release parity (#1968) (`69d70c4`)
- **release**: Gate live polling on production branch state (#1966) (`bb71b1a`)
- **ci**: Sync verification docs with CI and guard constants (#1965) (`552eb2b`)
- **release**: Remove redundant ensure-wasm from release smoke jobs (#1964) (`078eec5`)
- **devcontainer**: Pin image and OCI features by sha256 digest (#1963) (`5411f87`)
- **self-hosting**: Scope release assets to v0.18.0 and add CI version guard (#1961) (`423d496`)
- Expand sync-repo-metadata push triggers and document drift checks (#1959) (`652ab8f`)
- **deps**: Harden Dependabot cooldown, grouping, and policy tests (#1962) (`b1d8b79`)
- **bulk-csv**: Extract batch export hooks and focused UI subcomponents (#1957) (`d4a3acf`)
- **deps-dev**: Bump vite from 6.4.5 to 6.4.6 (#1950) (`85eebe5`)
- **release**: Bundle deploy configs in release tarball and document verified self-hosting (#1947) (`5ea4444`)
- **deps**: Bump treosh/lighthouse-ci-action from 12.6.2 to 13.8.0 (#1941) (`1463412`)
- Centralize Python audit config and add ecosystem-aware alert reporting (#1940) (`5839c32`)
- **ci**: Align hook matchers and CI slow-test triggers with parity tests (#1938) (`82543b6`)
- **workflows**: Guard metadata sync job to main branch (#1937) (`a46ed68`)
- **release**: Pin cross-job artifact digests and verify live asset parity (#1936) (`25e0dde`)
- **release**: Enforce main ref and ancestry guards for publish runs (#1935) (`a8a6007`)

---

## [0.17.0] - 2026-12-15

### Features

- feat(file-transfer): add optical protocol architecture section and receiver sidebar parity (#1924) (`f6ff55a`)
- feat: add registry-driven source attribution across tools, FAQs, and guides (#1923) (`2a64d14`)
- feat(deploy): add self-hosting guide and build-time config generator (#1922) (`95a988d`)
- feat(seo): add build-time discovery endpoints and unified open-source JSON-LD (#1920) (`bed3cb8`)
- feat(core): add SupervisedWorker and unify Scannability worker clients (#1909) (`94436fd`)
- feat(security): add live build provenance card, auditor table, and JSON-LD links (#1907) (`448fc3e`)
- feat: restore GNU AGPL v3.0 open-source attribution and GitHub links (#1880) (`f8d7c74`)
- feat(a11y): add useRestoreFocus hook and ScrollableRegion primitive (#1847) (`688eeac`)
- feat(transfer): consolidate receive actions in sidebar and collapse preview toggles (#1845) (`3d73200`)
- feat(file-transfer): viewport-first preview layout and 2 fps Safe preset (#1841) (`d0c72f8`)

### Bug Fixes

- fix(wasm): gate modem WASM builds on VITE_OPTICAL_MODEM or CI (#1881) (`7816710`)
- fix(site): remove the native app pages and App Store copy (#1873) (`9aa6de6`)
- fix(security): harden storage privacy AST auditor against qualified and bracketed bypasses (#1871) (`b910d08`)
- fix(scanner): box-average pixels in downscaleRgbaToLuma (#1868) (`c8260c9`)
- fix(security): migrate bundle_ast_audit to fail-closed runFileAudit and postbuild guardrails (#1870) (`5c9ef5e`)
- fix(qr-export): count nested SVG depth from embedded logo during export (#1869) (`26ee66b`)
- fix(excel-parse): enforce cell and CSV output budgets and deduplicate zip collector (#1867) (`2cd06b1`)
- fix(security): recursively sanitize nested SVG URIs and root element (#1866) (`ae3c894`)
- fix(optical-transfer): enforce fountain decoder bounds and receiver OOM recovery (#1860) (`e188311`)
- fix(arcade): keep the arena board painted and sharp across the 1024px layout switch (#1850) (`1a7ad55`)
- fix(perf): prerender the forms on every generator landing page (#1854) (`9df1efa`)
- fix(a11y): align labels and enforce Label in Name across controls and tests (#1848) (`2c4aa3c`)
- fix(a11y): standardize interactive controls on line-strong and shared primitives (#1846) (`0f8c0d1`)
- fix(tooling): limit runBinary Windows shell default to .cmd shims (#1844) (`4f7e99e`)
- fix(ci): restore daily moderate audit and isolate static-validation audits (#1843) (`ed1733e`)

### Performance

- perf(qr-decode): optimize hybrid binarization and prune noisy finder triples (#1919) (`d52eb90`)
- perf(qr-matrix): optimize fluid contour extraction and unit-space path cache (#1918) (`420f77d`)
- perf(qr-export): emit SvgScene directly, compress PDF streams, and optimize path hot paths (#1917) (`47e7514`)
- perf(optical-transfer): optimize sender canvas, telemetry store, and wallet worker (#1916) (`80eaff2`)
- perf(wasm): remove XML format! and enable per-crate opt-level z (#1915) (`6a4ed20`)
- perf: split protocol parser, SocialInput, and scannability evaluator from generator startup (#1914) (`bf532ae`)
- perf(qr-decode): guard global fallback and reuse WASM luma buffers (#1865) (`a57d1f3`)
- perf(scanner): resize camera frames once and use luma fallback (#1864) (`18f970b`)
- perf(scannability): short-circuit startup checks for default URL baseline (#1863) (`7174147`)
- perf(qr-payload): split entry points for on-demand contracts (#1862) (`cfc6ca1`)
- perf(fountain-bcur): replace B-trees with flat collections and indexed peeling (#1861) (`81d9595`)
- perf(qr-matrix): use flat arrays and O(1) DSU in generateMaze (#1859) (`0119016`)
- perf(qr-encode): fuse mask lookup and four-rule penalty scoring into one pass (#1853) (`37a7461`)
- perf: import code-split input forms eagerly on their own landing pages (#1855) (`0322730`)
- perf(sw): defer uncontrolled registration and split precache tiers (#1851) (`b908694`)
- perf: guard Logo accordion and lazy-load non-URL input forms (#1849) (`1cbf58a`)

### Maintenance

- ci(rulesets): make Workers Builds check advisory for fork PRs (#1925) (`882e363`)
- docs(rust): link integration guide and expand Rust crate docs (#1921) (`cb837bf`)
- refactor: consolidate clones into leaf modules and lower jscpd threshold to 0.5 (#1913) (`c3c5de8`)
- refactor: enforce non-null lint and ratchet legacy assertion budgets (#1912) (`bc79e17`)
- refactor: allow own-package internal test imports and prune barrels (#1911) (`329a7f8`)
- refactor: remove obsolete shims and modernize test seams (#1910) (`8eaa830`)
- docs: add engineering showcase above the fold and crate doc coverage guard (#1906) (`c4526ea`)
- docs: refresh contributor docs, community health, and templates (#1885) (`4a72548`)
- ci(metadata): automate GitHub metadata sync, enrich release notes, and refresh social preview (#1884) (`4fb6e7a`)
- ci: pass MERGE_GROUP_BASE_SHA to static-validation changed-files step (#1882) (`8f0e0b6`)
- docs: align private-repo docs and about copy with public repository status (#1883) (`08892fe`)
- chore(hooks): split fast pre-commit and heavy pre-push checks (#1879) (`faef698`)
- ci: enable diff-aware merge_group planning and static doc-constants check (#1878) (`c9aab35`)
- ci(release): pin verified main revision and use explicit ls-remote lease (#1877) (`12d96f2`)
- ci: add workflow concurrency blocks and hardening tests (#1875) (`246303e`)
- test(ci): tighten production branch scanner guards and add git/refs API coverage (#1876) (`1b1bad2`)
- ci: guard protected branches in workflows and tests (#1874) (`1897742`)
- chore(deps): bump semgrep from 1.188.0 to 1.189.0 (#1858) (`eb18f02`)
- chore(deps): bump actions/setup-node from 4.4.0 to 7.2.0 (#1857) (`9082c7d`)

---

## [0.16.0] - 2026-12-11

### Security

- fix(security): harden CSS unescaping and URL parsing in sanitizeSvg (#1825) (`ea00be4`)
- fix(security): inject frame-ancestors directive into HTTP response header CSP (#1753) (`0248a06`)
- feat(security): configure cross-origin isolation headers (#1748) (`0bca28e`)
- fix(security): build modem.wasm from source instead of committing binary (#1795) (`3031e41`)
- chore(security): pin rustup-init binary and verify WASM sidecar hashes (#1826) (`290b413`)
- fix(deps): remediate Python Dependabot advisories in requirements.txt (#1793) (`d889c27`)
- fix(deps): update minimatch override to >=11.0.8 (Dependabot #70) (#1794) (`1284d9a`)
- fix(security): use exact path-segment matching for excluded dirs in secret scanner (#1822) (`62453d5`)
- feat(security): add PEM private key detection to secret scanners (#1752) (`fd2343c`)

### Features

- feat(social): parse and validate social URLs across all platforms (#1811) (`8c083df`)
- feat: preset WhatsApp social builder and reconcile generator walkthroughs (#1779) (`eceda40`)
- feat(qr): unify finder fills with custom color overrides (#1781) (`09a23d0`)
- feat(bulk-csv): add declarative vCard registry and starter templates (#1780) (`04bdc90`)
- feat(generator): add studio recovery toolbar and cross-route history (#1776) (`32d87c8`)
- feat(logo): support transparent logo backing and preview checkerboard (#1774) (`9d9d053`)
- feat(ci): unify dependency audit handling and hash-lock pip-audit (#1770) (`ebe37f3`)
- feat(event): validate start and end date chronology in event input and registry (#1772) (`2701020`)
- feat(qr-payload): add state property to contact cards (#1771) (`2f59360`)
- feat(transfer): accessible toggle reveal with timed auto-hide window (#1757) (`fc9e7ca`)
- feat(transfer): inline companion pairing QR code in pairing guide (#1747) (`031f1a1`)
- feat(bulk-csv): add schema-driven multi-column contact mapping with preflight vCard synthesis (#1742) (`8e1049b`)
- feat(export): add raster copy button to export panel (#1741) (`a4503e2`)
- feat(guides): add developer integration guide and documentation manual (#1738) (`a529b9b`)
- feat(support): convert support page to web troubleshooting manual with native app tabs (#1737) (`1606bd5`)
- feat(guides): add core route type guides for url and bulk csv (#1735) (`e9c9d98`)
- feat: inline optical validation and export guard for wallet pass (#1734) (`bd5b8ae`)
- feat(file-transfer): add dedicated transfer completion skeleton fallback (#1732) (`57f41e0`)
- feat(ui): add inline CTA preset chips and configure starter template frames (#1729) (`9d33c01`)

### Bug Fixes

- fix(a11y): keep focused controls clear of the sticky header in Safari (#1839) (`9b01881`)
- fix(perf): bring the WhatsApp page back over the Lighthouse minimum (#1840) (`477b45a`)
- fix(readme-audit): escape every regex character in the filler word list (#1837) (`e3b1015`)
- fix(tooling): fix Windows shell handling and resolve local lint binaries (#1831) (`c34ec9f`)
- fix(e2e): read foundry WASM modules inside the test so @prod runs collect (#1830) (`306d2b9`)
- fix(a11y): coordinate scroll padding, footer clearance, and dismissible overlays (#1824) (`ce765c2`)
- fix(ci): include deleted and renamed paths in ci_plan changed files (#1823) (`d33c234`)
- fix(ci): enforce fail-closed audit runner and static fail-open guardrail (#1817) (`df5e4f7`)
- fix(ui): clamp Tooltip in viewport and isolate Escape in Tooltip and Modal (#1816) (`7bbc816`)
- fix(ci): enable pipefail in scanner benchmark workflow (#1796) (`96580d5`)
- fix(a11y): remove overflow clipping and round accordion disclosure buttons (#1808) (`ef84ce3`)
- fix(ci): enable pipefail in scanner benchmark workflow (#1809) (`faeb37d`)
- fix(a11y): make dark mode soft status tokens opaque against surface (#1810) (`4d243a6`)
- fix: preserve transparent backgrounds across templates, controls, and JPEG export (#1812) (`cad2780`)
- fix(qr-matrix): center logo and backing on QR matrix layout (#1813) (`5ae3db2`)
- fix(file-transfer): replace SendDropZone label with Button dropzone variant (#1814) (`eda705b`)
- fix(a11y): scope arcade keys to canvas focus and require modifier for help (#1815) (`679df1f`)
- fix(hooks): add --staged mode to auditors and deletion-aware matching in staged.js (#1804) (`2e7c042`)
- fix(qr-canvas): track all QRConfig paint keys and config.type (#1775) (`780e692`)
- fix(ci): resolve default branch via GitHub REST API in cleanup workflow (#1768) (`2cec4a3`)
- fix(a11y): persistent live region containers with persistent actionable toasts (#1762) (`516a680`)
- fix(ui): expand ToggleSwitch pointer target size to 24x24 px (#1746) (`7e48bcd`)
- fix(a11y): filter candidate focus targets dynamically by DOM visibility in useFocusTrap (#1751) (`ba66ee8`)
- fix(brand-templates): reset omitted visual style fields when applying templates (#1739) (`0886ebb`)
- fix(bulk-csv): replace main thread warning copy with user-centered batch duration guidance (#1731) (`2792ea2`)
- fix(hooks): audit UI catalog once across whole changeset in pre-commit (#1730) (`f9c38ea`)
- fix(transfer): release the optical probe camera on every exit path (#1727) (`7d92859`)
- fix(arcade): show a retryable error when the QR encoder fails to load (#1726) (`75d6e67`)
- fix(transfer): drop BC-UR work queued before Clear or unmount (#1725) (`be703da`)
- fix(generator): bound maze-worker restarts and retire stale maze work (#1724) (`5fc2856`)
- fix(generator): drop an older design's scan copy once a newer one is requested (#1723) (`4e98536`)
- fix(transfer): settle every multi-code decode job and recover stuck workers (#1722) (`76821c8`)
- fix(arcade): bound every scan and recover from a stuck decoder (#1721) (`df8186a`)
- fix(inputs): keep the newest vCard, wallet key and style file selection (#1720) (`50bb840`)
- fix(scanner): retire pending clipboard reads when the scan input changes (#1719) (`b5bf774`)
- fix(transfer): make receiver phase agree with camera and video activity (#1718) (`dcfb2bb`)
- fix(transfer): cancel manual file saves when the receive run is cleared (#1717) (`a76d76e`)
- fix(transfer): retire pending sender verification when a transfer ends (#1716) (`5376010`)
- fix(generator): prefer explicitly scanned content over retained form drafts (#1715) (`6a7526b`)
- fix(scanner): reject camera work from earlier scan sessions (#1714) (`3cff0bb`)
- fix(transfer): keep the private-transfer key QR hidden after the hold ends (#1713) (`1eca668`)
- fix(release): ignore malformed tags when choosing the Latest release (#1696) (`b5ceff5`)

### Performance

- perf(qr-decode): add FLAG_INVERTED_ONLY and unify scannability digital decode (#1836) (`b7a3383`)
- perf(generator): gate virtual capture and scannability checks on content (#1835) (`cb8b56c`)
- perf(bulk-csv): time-slice batch yields and deduplicate skippedRows updates (#1834) (`0ed49d7`)
- perf(optical-transfer): index ripple equations and optimize GF(2) elimination (#1819) (`21640e8`)
- perf(scannability): add digital mode to shared scannability pipeline (#1789) (`97f10ea`)
- perf(qr-matrix): validate QR config on main thread before worker dispatch (#1791) (`e7dafa0`)
- perf(bulk-csv): render PNG batches directly with renderQRRaster (#1792) (`d1fa13e`)
- perf(qr-export): track subpath state in SvgContext to avoid O(M²) trim in arc (#1790) (`313d93f`)
- perf(qr-matrix): cache mosaic plans and optimize hot paths (#1788) (`c2a880a`)
- perf(scannability): precompute sRGB lookup table and typed sort in contrast audit (#1760) (`3d5c1a8`)
- perf(qr-export): parallelize asset resolution in vector SVG export (#1761) (`aa3846c`)
- perf(style-controls): precompute and inject QR matrix for style gallery thumbnails (#1755) (`df339c1`)
- perf(scanner): delegate inverted camera frame decoding to wasm (#1749) (`cf4e6aa`)
- perf(qr-matrix): clamp scalar corner radii directly in canvas helpers (#1745) (`c94e038`)

### Maintenance

- ci(release): open weekly release PRs without RELEASE_PR_TOKEN (#1842) (`ad48739`)
- ci: redesign GitHub Actions CI for speed, cost, and clarity (#1833) (`f77f018`)
- docs(readme): rebuild the README with real screenshots and a style audit (#1832) (`e22ff6a`)
- ci(snapshots): split baseline generation and publish into isolated jobs (#1829) (`db9cf86`)
- ci(release): remove Wrangler deploy and require RELEASE_PR_TOKEN in weekly-release (#1827) (`63b098d`)
- ci(release): deploy production weekly from a production branch (#1828) (`ca7ee04`)
- refactor(scripts): extract shared git parsing and change-set resolver utility (#1820) (`6188d97`)
- refactor: migrate fileURLToPath(import.meta.url) to import.meta.dirname/filename with ESLint guardrail (#1821) (`fd7cf13`)
- refactor: replace deprecated React 19 FormEvent and MutableRefObject types (#1818) (`f1d5ccf`)
- refactor: migrate service worker generator to ESM (#1802) (`cd00a5f`)
- ci: harden workflow checkouts and scope write permissions (#1805) (`211f957`)
- ci(release): pin release builds and deploy checks to tag commit (#1797) (`3416afb`)
- refactor: remove dead exports and move test helpers into test modules (#1801) (`0779ba7`)
- refactor: migrate forwardRef components to React 19 ref props (#1807) (`7eba875`)
- chore(tsconfig): enable noUnusedLocals and noUnusedParameters (#1806) (`3df2533`)
- ci(release): split release workflow into read-only build and privileged publish jobs (#1803) (`24256d3`)
- refactor(core): replace deprecated escape/unescape with TextEncoder base64 helpers (#1800) (`bcf4af7`)
- refactor(context): consolidate duplicated QRStore equality, history, and commit logic (#1799) (`0429424`)
- refactor(arcade): pass memoized matrix prop and extract StatsCard (#1798) (`8dd9b8f`)
- ci(release): add automated weekly release and Cloudflare deployment workflow (#1787) (`8dc74a9`)
- docs(guides): render inline code, expand integration manuals, and audit contracts (#1778) (`5315aeb`)
- docs(guides): split customization and export guides with parity tests (#1777) (`5dc1311`)
- refactor(inputs): extract local ColumnMappingCard helper in BulkCsvInput (#1773) (`f7de54f`)
- refactor(scanner): extract shared openInGenerator and ScannerPageLayout (#1765) (`ef56049`)
- docs(bulk-csv): expand tool copy and type guide for contact mapping and vector formats (#1769) (`391458c`)
- refactor(bulk-csv): extract shared preflight row recorder and header helpers (#1764) (`414f56c`)
- refactor(core): consolidate mulberry32 PRNG and fnv1a into core/math (#1763) (`8855c60`)
- ci: upgrade python dependencies and add pip-audit pipelines (#1759) (`c9f6f7d`)
- ci(release): package client tarball and attest build provenance (#1758) (`75317f0`)
- refactor(qr-payload): consolidate calendar URL builders and RRULE parser (#1756) (`ecbc152`)
- refactor(templates): migrate brand templates to typed schema predicates (#1754) (`4c1de2a`)
- refactor(ui): create shared FormFieldContainer component (#1750) (`a4368d5`)
- ci: expand shellcheck coverage to setup wizard scripts (#1744) (`31c097b`)
- refactor(qr-export): create shared SvgGradient base class (#1743) (`d2f63e9`)
- refactor: prune dead execShell helper and align Knip static analysis boundaries (#1740) (`2973e2c`)
- docs: add QR code customization parameters reference guide (#1736) (`697bc21`)
- ci: add Cargo and Rust build cache to CI (#1733) (`4d7bb52`)
- chore(deps): bump semgrep from 1.183.0 to 1.185.0 (#1728) (`3fd2205`)
- ci(release): gate on workers.dev and make the qrcraftly.com smoke suite advisory (#1695) (`71c91a8`)

---

## [0.15.0] - 2026-11-10

### Features

- feat(security): enforce Trusted Types with a same-origin script URL policy (#1692) (`13a1063`)
- feat(logo): place the matching preset logo when the QR type changes (#1678) (`2110b9d`)
- feat(vcard): fill the contact form from a dropped or chosen .vcf file (#1676) (`3b21c8d`)
- feat(pwa): complete the manifest, dark theme-color and favicon set (#1672) (`ef46716`)
- feat(videos): add 12 more feature shorts to /videos (#1582) (`8404d1e`)
- feat(site): add a /videos page with self-hosted product videos (#1570) (`182a260`)
- feat(generator): code-split YouTube URL parser in Social generator (#1553) (#1562) (`dea8d57`)
- feat(foundry): add zero-allocation fountain-bcur WebAssembly kernel (#1182) (#1550) (`da77b28`)
- feat(color): implement single-click WCAG contrast auto-fix using HSL lightness binary search (#1542) (`f4412d9`)
- feat(event): add RFC 5545 RRULE recurrence controls to event input and generator (#1544) (`8fc2aa7`)
- feat(bulk-csv): add client-side Excel spreadsheet parsing with in-house WebAssembly kernel (#1546) (`500b7ae`)
- feat(location): add Google Maps URL and location string parser for LocationInput (#1537) (`dae43d8`)
- feat(bulk-csv): add downloadable CSV error log export for skipped and failed rows (#1536) (`7d3336c`)
- feat(export): add CMYK color space selection and export support for EPS and PDF vector downloads (#1538) (`7bcec65`)
- feat(bulk-csv): add downloadable preflight validation report CSV export (#1534) (`8ad5a55`)
- feat(style-controls): auto-elevate ECC level and warn when adding logos (#1495) (`ba934f6`)
- feat(bulk-csv): interactive column mapping UI and auto-matching heuristics (#1496) (`e9d8a1e`)
- feat(scanner): add CSV export action for scan history logs (#1492) (`ab5af5a`)
- feat(qr-matrix): add quiet zone margin control to QRConfig and AdvancedControls (#1494) (`4f29025`)
- feat(vcard): add photo avatar field and PHOTO attribute serialization (#1493) (`322df01`)

### Bug Fixes

- fix(videos): load posters, not players, until someone presses play (#1688) (`9516179`)
- fix(a11y): keep focus where the user is when a lazy form arrives late (#1687) (`c107e83`)
- fix(deps): clear nightly audit advisories for vite and minimatch (#1685) (`aa00411`)
- fix(vcard): prerender the contact form and load the file reader on demand (#1680) (`5e9ab49`)
- fix(seo): drop the probe from production, date pages by shared copy, match sitemap exclusions by segment (#1660) (`d9b995b`)
- fix(wasm): fuzz the BC-UR decoder and reuse freed memory in the module allocator (#1654) (`b40b417`)
- fix(a11y): name the video picker by its text and make the arcade boards applications (#1635) (`6d01a4b`)
- fix(security): neutralise external url() in every SVG attribute (#1633) (`0e1ef24`)
- fix(transfer): widen the risky-file list, confirm risky archives, refuse impossible sizes (#1632) (`08f8544`)
- fix(ui): count scroll locks so stacked modals restore page scroll (#1631) (`9125fd0`)
- fix(scanner): cancel the running scan on a refused image and reset copy state per scan (#1630) (`f5ce2a2`)
- fix(generator): drop stale async results in uploads, logo preview, bulk CSV and exports (#1629) (`cadf314`)
- fix(preview): clear the preview when the QR encoder fails to load (#1628) (`9601aa1`)
- fix(camera): one error table and the hidden-tab rule for every webcam (#1627) (`1a1cc4a`)
- fix(excel): cap cell references, convert once, and test DEFLATE input (#1626) (`835cdd6`)
- fix(templates): keep all visual settings when a template is imported (#1625) (`5d439b0`)
- fix(export): split canvas font shorthand into SVG font attributes (#1559) (`4296224`)
- fix(headers): reject malformed route matchers in _headers validation (#1543) (`254ce30`)

### Performance

- perf(lint): run eslint, tsc and the static checks side by side (#1658) (`9cc3837`)
- perf(guides): ship each guide page only its own article (#1638) (`db5df39`)
- perf(edge): cache fixed-name media, icons and the manifest for a day (#1637) (`b977f55`)
- perf(build): ship each WebAssembly module once, at one URL (#1636) (`e41ebe3`)
- perf(build): split React into a cached vendor chunk and count startup WebAssembly in the page budget (#1621) (`8209924`)

### Maintenance

- ci(release): publish the GitHub Release only once Cloudflare serves it (this release)
- test(e2e): take the Trusted Types navigation routes from the shared list (#1693) (`1cb54d0`)
- ci(e2e): pin the E2E runner to ubuntu-24.04 (#1690) (`f4a35c2`)
- ci(e2e): run the full tier as one job per browser (#1689) (`368df93`)
- test(e2e): wait for the scannability verdict before visual screenshots (#1686) (`5316534`)
- chore(deps): bump semgrep from 1.182.0 to 1.183.0 (#1684) (`a8d2f53`)
- refactor(scannability): run the optical print simulation in a Rust WebAssembly module (#1679) (`b253c83`)
- docs(scaling): state the Workers Builds allowance per plan (#1673) (`5d5ee8b`)
- docs(product): drop the undecided paid self-hosting licence (#1670) (`9ede22e`)
- docs(edge): record Cloudflare zone features and the real trailing-slash status (#1663) (`b064687`)
- refactor(tooling): one source walker, AST path audit, design tokens in ESLint (#1661) (`6e9e503`)
- refactor(ci): share the alert-issue cycle and test the quota report (#1659) (`1d74171`)
- chore(deps): bump semgrep from 1.181.0 to 1.182.0 (#1649) (`18306ce`)
- chore(deps): bump actions/setup-python from 7.0.0 to 7.1.0 (#1648) (`4b49902`)
- chore(scripts): make every auditor failure say how to fix it (#1657) (`db3f7d0`)
- test(ci): ratchet coverage floors to CI's numbers and replace the E2E sleeps (#1656) (`ce37750`)
- test(generator): sweep every QR type from form to encoder, and time out a stuck image resize (#1655) (`e74f7df`)
- test(export): decode PNG, PDF and raster exports back to the original payload (#1653) (`ee35214`)
- refactor(optical-scanner): replace contract casts with guards, and give the assertion rule a fix line (#1652) (`53b939f`)
- refactor(render): type the shared drawing surface instead of casting SvgContext (#1651) (`0991adc`)
- refactor: remove dead roundRect and parsePayload, and name the shape sizes (#1650) (`5fb2e64`)
- refactor(qr-export): split the vector scene into reader, font and operator layers (#1647) (`2cc0815`)
- refactor(scanner): split QRScanner.tsx into focused hooks and views (#1646) (`406a9af`)
- test: give lazy-loaded generator UI 10 s to appear in every test (#1645) (`acee5cb`)
- refactor(optical-transfer): split the root barrel so experimental layers stay private (#1643) (`94eae2b`)
- refactor(scannability): split the evaluator closure into named modules (#1642) (`51aa970`)
- refactor(scannability): one shared scan check for exports, wallet and handshake (#1641) (`6de30a3`)
- refactor(core): move crc32 and the ZIP writer into core, and the CSV preview into qr-payload (#1640) (`33e06ae`)
- refactor(wasm): give URL resolution for every module one owner (#1639) (`5ef1b1a`)
- ci(snapshots): keep the write token out of the steps that run branch code (#1634) (`b857a90`)
- docs(agents): add CLAUDE.md, check inline paths, and fix stale ADR claims (#1624) (`51d2773`)
- test: move slow and timing-based tests out of the unit shards (#1623) (`eb5bd87`)
- test: run the checks on the built site after the build instead of skipping them (#1622) (`7dfc27c`)
- refactor(file-transfer): split the receive page into components (#1581) (`1072f05`)
- refactor(file-transfer): split useOpticalReceiver into worker, frame source, telemetry and delivery hooks (#1580) (`6a42c5f`)
- refactor(file-transfer): split the send page into focused components (#1579) (`8cd96bb`)
- refactor(file-transfer): add a pure receiver phase reducer with a typed completion result (#1578) (`ff3db72`)
- refactor(file-transfer): split useOpticalSender into worker, frame loop, steering and settings hooks (#1577) (`ecd4fa7`)
- refactor(file-transfer): add a pure sender phase reducer and expose phase from useOpticalSender (#1576) (`50494d2`)
- refactor(file-transfer): extract pure helpers, one duration formatter and a shared useFileDrop hook (#1575) (`e011b9a`)
- refactor(inputs): type the input registry by key so validation and commits need no casts (#1574) (`8a3ff63`)
- refactor(generator): split QRToolInner's markup into PreviewCard, ExportBar and SafetyGateModal (#1573) (`9a47036`)
- refactor(generator): move export flow and preview state into two hooks (#1572) (`4825786`)
- refactor(generator): extract export and preview decisions from QRToolInner (#1571) (`d18c77e`)
- refactor(boundaries): delete the app-root allowlist now that it is empty (#1569) (`9d4e322`)
- refactor(link-safety): move the hostname helpers into link-safety (#1568) (`2a0d082`)
- refactor(scannability): move the scoring constants out of src/constants.ts (#1567) (`a6d5819`)
- refactor(qr-export): move the asset cache into qr-export (#1566) (`a775f6c`)
- refactor(qr-payload): move payload data types, meeting parser and type labels into qr-payload (#1565) (`6ec2adc`)
- refactor(core): move shared QR types, DEFAULT_CONFIG and file-name helpers into core (#1564) (`595c73f`)
- refactor(core): move the security sanitizers and URL helpers into core (#1563) (`9e81c52`)
- refactor(core): move bytes, SHA-256, colour maths and ECC levels into core (#1561) (`fb678ab`)
- refactor(packages): add ADR 0052 and a shrink-only rule against packages importing app code (#1560) (`2db3677`)
- chore(deps): bump certifi from 2026.7.22 to 2026.10.19 in the pip group across 1 directory (#1552) (`6ddd4cc`)
- test(link-safety): retain pure TS architecture with automated CI performance guardrails (#1541) (`c059adc`)
- chore(deps): bump vitest and @vitest/coverage-v8 to 4.1.12 (#1551) (`3cbbb20`)
- refactor: one blob hand-off helper, shared transfer formatters and real e2e waits (#1531) (`65c3fde`)
- chore(rulesets): match the live Main branch and Release tags rulesets (#1530) (`01dd5d1`)
- docs: bring the repository docs back in line with the code (#1501) (`c76de66`)
- chore(claude): add a SessionStart hook for cloud sessions (#1506) (`0c409b8`)
- test(e2e): read back eye-shape, UPI and vCard codes made in the generator (#1502) (`f4bc5fa`)
- docs: the maintainer merges every PR; teach steward the CI tiers (#1499) (`ac376b1`)
- refactor: pay down tech debt in BulkCsvInput, QRCanvas, coverage, lint and CI (#1505) (`ee06aea`)
- chore(agents): add a run-qrcraftly skill with a headless browser driver (#1500) (`3f03d83`)
- ci: drop the Stitch-only PR gate and agent files (#1498) (`8c2a865`)
- chore(deps): bump semgrep from 1.180.0 to 1.181.0 (#1491) (`7e5ec7a`)

---

## [0.14.0] - 2026-10-17

### Features

- feat(generator): shape the finder eyes' frame and ball apart from the pattern (#1488) (`e18953e`)
- feat(seo): QR code size calculator, no-subscription guide and schema fixes (#1483) (`dbc06c2`)
- feat(vcard): add X, LinkedIn, Instagram, Facebook and GitHub profile fields (#1484) (`6fe4dcf`)
- feat(payment): add a UPI preset that builds static upi://pay codes (#1479) (`9231a45`)
- feat: land reviewed Stitch batch 5 (email validation, WhatsApp message, frame fonts, bulk EPS/PDF, Wi-Fi card, WPA3) (#1477) (`21ded9a`)

### Bug Fixes

- fix: tidy the Stitch quality-pass leftovers (vCard and social round trips, bulk preflight, scan chime) (#1487) (`34c7ad2`)
- fix: polish what Stitch landed (frames, transparent codes, typing errors, focus, bulk cancel, PDF/EPS text) (#1485) (`ec02662`)
- fix: land reviewed Stitch batch 4 (gradient stops, Wi-Fi password warning, location retry, privacy grid, scan chime, SEPA refusal) (#1476) (`2ccf7fb`)
- fix: land reviewed Stitch batch 3 (vCard checks, toast Escape, export width, canvas, wallet fillRect) (#1473) (`473eebc`)
- fix(ui): add blur validation and state reset to ColorInput (#1434) (`016be5e`)
- fix(ui): restrict className prop to outer field wrapper containers (#1433) (`78adea0`)

### Maintenance

- test(optical-transfer): wait for the manifest before showing the wallet code (#1489) (`1273ab3`)
- refactor(utils): consolidate byte concatenation into shared bytes utility module (#1457) (`13101de`)
- test(optical-modem): give the image-simulation tests room under coverage (#1475) (`adb0d7d`)
- ci: shard unit tests, run quick checks on unreviewed Stitch PRs, trust only maintainer approvals (#1474) (`c20230f`)
- ci: refresh visual baselines on CI and stop superseded runs queueing (#1443) (`326ca51`)
- ci: keep unreviewed Stitch PRs pending instead of failing (#1472) (`9d12fa3`)

---

## [0.13.0] - 2026-10-16

### Features

- feat(bulk-csv): add pre-flight logo asset validation and error isolation (#1429) (`c2e7032`)
- feat(seo): static and SVG QR code pages, install button and guide links (#1424) (`e51b57b`)
- feat(ui): UI/UX overhaul: clearer generator, fixes with every warning, one consistent visual system (#1425) (`70b149e`)
- feat(optical-modem): cut torn captures on a slant for a phone held upright (#1423) (`c77aa02`)
- feat(optical-modem): Ultra Mono, a black-and-white 4K profile for phones that smear colour (#1422) (`86963bd`)
- feat(copy): closed-source wording, a contact address and search fixes (#1420) (`9065fea`)
- feat(optical-modem): torn-capture recovery, a robust large-grid finder and phone camera effects in the simulator (#1419) (`f17a89a`)
- feat(generator): move signed wallet passes into a developer section (#1418) (`e12f17b`)
- feat(generator): Google Wallet passes signed in the browser with your own issuer (#1417) (`0794779`)
- feat(generator): sign Apple Wallet passes in the browser with your own certificate (#1416) (`84f9d32`)
- feat(generator): Wallet card image for phone wallets (#1415) (`fd95df3`)
- feat(content): honest About and Security copy, guide links, sitemap dates and share image sizes (#1392) (`d0b9f80`)

### Bug Fixes

- fix(content): plain template blurbs, clearer messages and screen-reader names, US spelling (#1407) (`009f2c6`)
- fix(generator): draw the Grunge eyes the same way every time (#1400) (`d4473fb`)
- fix(test): run the sitemap lastmod check on Node type stripping, not tsx (#1398) (`c8f5092`)
- fix(generator): current scan verdict, faithful EPS/PDF export, MECARD address and Stitch UI lapses (#1390) (`c10c244`)

### Performance

- perf(optical-modem): tracked fiducial search, 1080p and 4K profiles and a ceiling bench (#1414) (`68ec87f`)

### Maintenance

- docs(agents): add rules from Stitch PR reviews (#1468) (`0ce7614`)
- ci: hold Stitch PRs for review and prepare main for a merge queue (#1461) (`1dd6fb0`)
- docs(foundry): list every kept dependency with its decision and effort (#1430) (`bfd8a19`)
- ci: tiered CI for the private repository (#1421) (`94a2015`)
- chore(deps): bump CI tooling (artifact actions, codeql upload-sarif, semgrep) (#1405) (`7776a33`)
- ci(release): weekly release preview, uncached version.json and explained deploy timeouts (#1399) (`852a2c2`)
- refactor: own duplicate checker, package-boundary checker and Tailwind class rule (#1396) (`1c5c976`)
- refactor: own git hooks, Markdown parser and Node type stripping (#1395) (`62911f4`)
- refactor: replace six test, CI and lint packages with our own code (#1393) (`9c0e9a1`)

---

## [0.12.0] - 2026-10-10

### Features

- feat(optical-transfer): measure the colour layer honestly on the camera's clock (#1385) (`084c107`)
- feat(content): move generator background reading into the FAQ and rewrite it plainly (#1379) (`4b40ef5`)
- feat: land reviewed Stitch batch (IBAN check, never-expires note, render perf) (#1358) (`2753fff`)
- feat(bulk-csv): implement CSV preflight summary card and row categorization engine (#1348) (`f6c6030`)
- feat(event): add timezone selector control and payload handling (#1331) (`4e4cb14`)
- feat: add CC and BCC recipient fields to email QR codes (#1345) (`31aa1b4`)
- feat(style): add linear and radial gradient fill color controls (#1325) (`3c77a74`)
- feat: add transparent background toggle and renderer background guard (#1337) (`c03e415`)
- feat: add preset logo gallery with category filters for brand icons (#1321) (`a43de3f`)
- feat(bcur): implement inverted index map and ripple queue for peeling decoder (#1347) (`8904bb1`)
- feat(ui): implement custom frame shapes and call-to-action badges (#1328) (`ba8fb6d`)
- feat(bulk-csv): add bulk PNG export resolution dropdown selector (#1318) (`d873d39`)
- feat(qr): add independent eye frame and eye ball color controls (#1326) (`ef8ecea`)
- feat: expand SocialPlatform enum and presets for extended social networks (#1320) (`1e2c67f`)
- feat: add EPC SEPA QR and fiat payment presets (#1327) (`08cbb6b`)
- feat(vcard): add contact format selector for vCard 2.1, 3.0, 4.0, and MECard (#1323) (`aad682b`)
- feat(event): add web calendar provider options for Google, Outlook, and Yahoo (#1315) (`7d682e6`)
- feat(bulk-csv): add downloadable sample CSV template button to upload drop zone (#1319) (`97dc8ac`)
- feat(export): add native client-side EPS and PDF vector export support (#1316) (`191c1bf`)
- feat(transfer): send wallet-compatible BC-UR animated QR codes (#1149) (#1236) (`420b57a`)
- feat(transfer): let the receiver steer the sender through a webcam back channel (#1146) (#1234) (`e4d3fc8`)
- feat(transfer): add beacon frames and speed profiles to the multi-code preview (#1143) (#1233) (`271a27c`)
- feat(transfer): send several QR codes per frame behind preview switches (#1142) (#1232) (`bc65ce5`)

### Bug Fixes

- fix(generator): show the sample for empty forms and gate mockup and refused-content exports (#1388) (`01c6f24`)
- fix: harden template import and storage, fix Cyber Circuit finders, and make logo backings distinct (#1387) (`706de75`)
- fix(docs): build the /security docs manifest at load time instead of committing it (#1386) (`37fef4e`)
- fix: export the current code at full size with readable errors (#1383) (`9f91076`)
- fix(payment): check payment amounts and require the SEPA beneficiary (#1382) (`2594d29`)
- fix(bulk-csv): encode what the preview shows, read more files, and skip bad rows one at a time (#1381) (`17951c9`)
- fix(optical-transfer): keep transfers, keys and the webcam safe in receiver and sender edge cases (#1378) (`888d596`)
- fix(ci): close CI test gaps in workflow hardening, sitemap, git and branch cleanup (#1357) (`1b39e53`)
- fix(optical-modem): bind an identity checksum to every modem block (#1372) (`a2da5e6`)
- fix(scanner): confirm codes on slow phones, read SVG files and close six other scanner gaps (#1380) (`1a16d0e`)
- fix(sw): precache the generator's workers and wasm, and hash the final HTML and headers (#1377) (`acfe530`)
- fix(qr-payload): keep text line breaks and stop refusing valid text, e-mail and links (#1370) (`27a2def`)
- fix(logos): replace brand lookalike presets with generic icons (#1376) (`b61810d`)
- fix(qr-payload): read structured payloads faithfully and stop silent data loss (#1373) (`4e258d0`)
- fix(sw): load the current build after an update and draw the QR when a worker file is gone (#1369) (`31f17ec`)
- fix: keep the quiet zone inside borders and publish only the newest scan verdict (#1375) (`5ce1dc2`)
- fix(qr-matrix): keep frames visible and transparent codes scannable (#1371) (`b7363fd`)
- fix: land reviewed Stitch batch 2 (vector path parser, release tagging, Playwright cache) (#1374) (`f2555c7`)
- fix(qr-payload): conditionally emit vcard and mecard property tags (#1333) (`6150065`)
- fix(export): flatten JPEG transparent background to solid white before scannability check (#1322) (`b088829`)
- fix(arcade): propagate matrix fallback state to target settings and scanner HUD (#1317) (`55bf4c0`)
- fix(file-transfer): keep transfer frames one size and harden scan warnings (#1308) (`1e55138`)
- fix(scannability): give a print fix when only the print simulation fails (#1310) (`99caf7b`)
- fix(scannability): make the print simulation judge the code, not the canvas (#1275) (`d8cd1c7`)

### Performance

- perf(viewing-conditions): implement canvas pool and streamline condition evaluation (#1314) (`534a0f0`)
- perf(modem): run the modem and colour kernels in Rust (#1198) (#1237) (`d473ddf`)

### Maintenance

- test(edge): check production headers and deployment integrity (#1353) (#1384) (`221efb2`)
- refactor(link-safety): restrict uncalled utility functions to module scope (#1334) (`b5bcd1e`)
- refactor(compliance): implement TypeScript AST parsing in dependency audit (#1340) (`9433f11`)
- docs: document the issue label convention (#1247) (`5971255`)
- docs: refresh stale documentation across the repository (#1242) (`035f8c4`)
- docs: add the Optical Transfer design pages and rewrite the README (#1239) (`63f68bf`)
- chore(deps): freeze the BC-UR test vectors, drop @ngraveio/bc-ur and adopt "In-house first" (#1181) (#1235) (`2c2f965`)
- ci: run the @prod E2E flows against production after each deploy (#1228) (#1231) (`0e7fc52`)

---

## [0.11.0] - 2026-10-06

### Features

- feat(transfer): send Prism with the outer code as an opt-in preview (#1141) (#1227) (`71c779b`)
- feat(transfer): add Prism's outer code, an LT code over an LDPC precode (#1176) (#1218) (`4dc575d`)

### Bug Fixes

- fix(security): resolve open code-scanning alerts (#1219) (`8ebdfb0`)

---

## [0.8.0] - 2026-09-03

### Features

- feat(docs): add rateless fountain codes and multi-tier scanning for air-gapped optical transfer (`b88086f`)

### Maintenance

- chore(release): adopt SemVer 2.0.0 baseline, automated release engine, and fast-forward promotion model

---

## [0.7.0] - 2026-08-01

> Note: Tags `v0.7.0.0` through `v0.7.0.3` used a legacy 4-digit scheme; they are consolidated here as the canonical `v0.7.0` minor release.

### Features

- feat(scannability): harden scannability worker protocol with ACK, watchdog, and graceful degradation (`b46960d`)
- feat(ci): configure online dev deployment and harden scannability worker protocols (`5086c27`)
- feat(ci): standardize edge routing, branch hierarchy, and authoritative quality gates (`d5ead0c`)

### Bug Fixes

- fix(security): exclude setup and wizard identifiers from secret scanner false positives (`7d01fd9`)
- fix(ci): resolve unit test coverage gate, e2e worker recovery, and bundle budget (`7f229f2`)
- fix(scannability): resolve fluid ink geometry, jsQR crash, and density scaling (`d7ca348`)

### Maintenance

- docs(learn): record learned deployment invariants and ADRs in AGENTS.md and CONTEXT.md (`2f42462`)
- feat(docs): enhance syncAll function to capture and report errors during documentation synchronization (`3a8c6bf`)
- chore(docs): regenerate docs manifest after compliance sync (`1bfac79`)

---

## [0.6.3] - 2026-07-01

> Note: Tags `v0.6.3.0` and `v0.6.3.1` are consolidated as `v0.6.3`.

### Features

- feat: offload FSK demodulation to dedicated Web Worker with zero-copy memory transfers (`2a30bc7`)
- feat: enforce zero-transit direct redirection counter-only logging (`ea783eca`)

### Bug Fixes

- fix(arcade): main-thread optimistic token management and buffer replenishment (`d8b274b`)
- fix(scanner): targeted listener detachment and shared worker singleton safeguards (`08a7d05`)
- fix(worker): slice reassembled ArrayBuffer to exact target file size (`32e481b`)
- fix(vcard): enforce RFC 6350 CRLF formatting, UTF-8 octet line folding, and preserve URL parameters (`66103a8`)
- fix(security): map inline workflow context values to step-level environment variables (`e03b68e`)
- fix(security): resolve false positive in secret scanner for storage privacy AST auditor (`3823c79`)

### Maintenance

- ci: extract multi-line shell steps into modular scripts with strict failure flags and shellcheck analysis (`5cb4022`)

---

## [0.6.2] - 2026-06-01

> Note: Tags `v0.6.2` and `v0.6.2.1` are consolidated as `v0.6.2`.

### Features

- feat: implement style-adaptive maze clearance, canvas halo masking, and path width slider (`32a655e`)
- feat(audio-qr): isolate hardware lifecycles and unify DSP synthesis engine (`74d0b50`)
- feat(security): implement pre-build storage privacy AST auditor (`a50d792`)

### Bug Fixes

- fix(dynamic-qr): temporarily suppress dynamic QR UI and redirect dashboard (`f8a51a9`)
- fix(docs): implement targeted case-safety patches for auditing and compilation (`a5b41a4`)
- fix(ci): optimize docs manifest payload and adjust bundle size budget threshold (`1dec809`)
- fix(e2e): set fullPage false for viewport visual regression tests (`8df66c0`)
- fix(dashboard): remove unused TrendChart and internalize luminance calculation export (`29af9c7`)
- fix(build): resolve build dependency chain for CSP hash injection (`0cf1d97`)

### Maintenance

- docs: establish root domain glossary (CONTEXT.md) and foundational ADRs (`5aff4d8`)

---

## [0.6.1] - 2026-05-01

> Initial public pre-release milestone.

---

## [0.6.0] - 2026-04-01

> Foundational release establishing the Two-Tier Staged Promotion Model (dev/main), Cloudflare Workers edge hosting, and client-side QR generation pipeline.
