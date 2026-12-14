# Agent Task Template

Use this template when filing a bounded fix or refactor that an agent (or a person) can pick up without asking open product questions. It lives under `docs/agents/` rather than `.github/ISSUE_TEMPLATE/` so internal agent prompts do not appear in the public GitHub issue chooser.

Apply `needs-triage` plus the appropriate type and area labels when creating the issue; triage adds `ready-for-agent` once the product question is settled (see [triage-labels.md](./triage-labels.md)). Product decisions, export file formats, payload parsing rules, anything an ADR governs, and changes to guard files (CI, lint, Knip, size budgets, audit scripts, dependencies) are poor fits for autonomous agent tasks.

Do not paste real personal data; use placeholder values.

## Copy-pasteable issue body

```markdown
### Problem

What is wrong or missing on `main` today, and how to reproduce it, step by step.

### Acceptance criteria

Observable behaviours a user or a test can check, plus what must NOT change.

- [ ]
- [ ] Must NOT change:

### Where

Files to change, and files not to touch (for example, shared files another open PR is changing).

Files to change: `src/...`
Do not touch:

### Rules that apply

The `AGENTS.md` lines, ADRs and review lessons that matter here, quoted.

### Tests

Behaviour tests to add, including blank, whitespace and boundary input, and an axe check for any new UI.

### Context

Links to the closed PR or discussion this came from, if any.
```
