# Triage Labels

Every open issue carries exactly one type label and one area label. Once triaged it also carries one triage role. A priority label is optional.

## Type

| Label           | Use for                                             |
| --------------- | --------------------------------------------------- |
| `bug`           | Something is broken or behaves wrongly              |
| `enhancement`   | A new feature or an improvement people will notice  |
| `refactor`      | An internal change with no change in behaviour      |
| `documentation` | Docs, records and checklists                        |
| `ci`            | CI workflows and the release process                |
| `spec`          | An umbrella issue; its work lives in its sub-issues |

## Area

| Label                | Covers                                                     |
| -------------------- | ---------------------------------------------------------- |
| `area:generator`     | Making, styling, checking and exporting QR codes           |
| `area:scanner`       | The camera and image scanner and its decoder               |
| `area:file-transfer` | Prism animated-QR transfer and the Optical colour modem    |
| `area:arcade`        | The Arcade games                                           |
| `area:edge`          | Hosting on Cloudflare, headers, CSP and the service worker |
| `area:docs`          | Documentation                                              |
| `area:ci`            | Tests, lint, build tooling and release automation          |
| `area:a11y`          | Accessibility                                              |
| `area:ui`            | Shared UI components, design tokens and brand assets       |
| `area:seo`           | Search engines, listings and structured data               |

## Priority

`priority:P1` is worked first and `priority:P2` next. An issue with no priority label waits until there is capacity.

## Triage roles

The skills speak in terms of five canonical triage roles. This table maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

The bug and feature issue templates apply `needs-triage` and their type label (`bug` or `enhancement`) to every new issue; triage adds the area.

## External contributor labels

These additive labels help external contributors discover issues they can pick up without blocking on internal decisions. Apply them alongside the required type label, area label and triage role.

| Label              | Use for                                                                                                                                       |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `good first issue` | Self-contained, well-scoped task with clear acceptance criteria and no unresolved architectural decisions, suited to a first-time contributor |
| `help wanted`      | Open issue where external pull requests are explicitly welcomed; may require more codebase context than a `good first issue`                  |

## Conventions

- **`ready-for-human`** issues are assigned to the maintainer (`fderuiter`). They need something only a person can do, such as a decision, an account or a real device.
- **Specs** link their work as native GitHub sub-issues. Once triaged a spec carries no triage role; each sub-issue carries its own. Record issues, such as a pause checkpoint, carry no triage role either.
- **Order** between issues is recorded with GitHub's native "blocked by" dependencies (see [issue-tracker.md](./issue-tracker.md#wayfinding-operations)), not only in prose. An agent picks a `ready-for-agent` issue only when it has no open blocker.
- **Dependabot** applies `dependencies` plus its ecosystem label (`github_actions`, `javascript` or `python`) to its own pull requests. Issues do not use them.
- **Agent task template**: internal agent-scoped tasks use [agent-task-template.md](./agent-task-template.md) rather than a public GitHub issue chooser form.

## Maintainer tracker hygiene

Repository settings and live GitHub Issues state are managed outside Git via the GitHub UI or `gh` CLI (see [issue-tracker.md](./issue-tracker.md)). GitHub Discussions is enabled and linked from `README.md`, `CONTRIBUTING.md`, and `.github/ISSUE_TEMPLATE/config.yml`.

The weekly `Tracker Hygiene` workflow (`.github/workflows/tracker-hygiene.yml`, running `scripts/ci/tracker_hygiene.js` every Monday at 09:00 UTC or via `workflow_dispatch`) audits open starter queues and obsolete private-repo issue titles automatically. Scheduled runs are strictly read-only on user issues: they write a summary to `$GITHUB_STEP_SUMMARY` and open, update, or close one marked alert issue (`<!-- tracker-hygiene -->`) assigned to `fderuiter` via `scripts/ci/alert_issue.js`.

Maintainers can reconcile findings either with the `workflow_dispatch` reconciliation mode or directly with `gh`:

1. **Preview reconciliation with `workflow_dispatch` (`dry_run: true`, default)**: Pass explicit comma-separated issue numbers for `close_obsolete_issues`, `add_good_first_issue`, and `add_help_wanted` and inspect the reconciliation table in `$GITHUB_STEP_SUMMARY` before mutating any issue:

   ```bash
   gh workflow run tracker-hygiene.yml \
     -f dry_run=true \
     -f close_obsolete_issues="1431" \
     -f add_good_first_issue="<number>" \
     -f add_help_wanted="<number>"
   ```

2. **Apply reconciliation with `workflow_dispatch` (`dry_run: false`)**: Once the dry-run summary looks right, rerun with `dry_run=false`. The script validates every issue number (rejecting invalid, duplicate, or non-open targets and refusing to close any issue whose title does not match `PRIVATE_REPO_TITLE_PATTERNS`), closes obsolete private-repo issues as `not planned`, applies the starter labels, re-audits the tracker, and closes the `<!-- tracker-hygiene -->` alert issue in the same run when checks pass:

   ```bash
   gh workflow run tracker-hygiene.yml \
     -f dry_run=false \
     -f close_obsolete_issues="1431" \
     -f add_good_first_issue="<number>" \
     -f add_help_wanted="<number>"
   ```

3. **Direct `gh` CLI fallback**: You can also apply starter labels and resolve obsolete private-repository issues directly from the terminal (for example, closing `#1431` as not planned and reviewing `#1432` to confirm public Dependabot alerts and secret scanning or remove private-repo scope):

   ```bash
   gh issue edit <number> --add-label "good first issue"
   gh issue edit <number> --add-label "help wanted"
   gh issue close 1431 --reason "not planned" --comment "Closing as not planned: the repository remains public under AGPL-3.0-or-later (see PR #1883)."
   gh issue view 1432
   ```
