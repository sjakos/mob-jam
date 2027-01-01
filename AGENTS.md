# Working in this repository

Use Beads (`bd`) for planning, work tracking and durable project memory. Keep one backlog. On a fresh checkout, follow the bootstrap instructions in README.md before running other Beads commands.

## Delegation

The lead agent coordinates work, resolves disagreements and verifies the combined result. Prefer Luna (`gpt-6-luna` when available) for bounded research, implementation and independent checks. Send only the relevant issue, files, constraints and acceptance criteria. Ask for concise findings and verification evidence. Assign distinct write scopes and have one coordinator manage native Dolt synchronization.

## Start and coordinate

1. Pull the plan with `GIT_DEFAULT_HASH=sha256 bd dolt pull`. Run `bd prime`, `git status --short --branch` and `bd ready --parent mob-nco --exclude-type epic` for the first milestone. Use `bd ready --exclude-type epic` to see all available work.
2. Read `bd show <id>` and claim the specific item with `bd update <id> --claim`. Check its acceptance criteria and existing work before editing. If the claim fails, choose a different ready item.
3. Record work discovered during a task with `bd create "Title" -d "Context" --acceptance "Evidence" --deps discovered-from:<id>`. Use `bd dep add <blocked-id> <prerequisite-id>` for actual blockers.
4. Put progress and verification evidence on the issue with `bd update <id> --append-notes "…"`. Record durable decisions and their rationale with `bd remember --key <key> "…"`. Search with `bd memories <keyword>` before changing project memory. Label untested ideas as hypotheses.

## Handoff

- Verify the acceptance criteria. Close completed work with `bd close <id> --reason "…"`. For unfinished work, leave the current state, blocker and next action on the issue.
- Run relevant tests, `bd lint --status all` and `bd dep cycles`. Check `bd ready --exclude-type epic`.
- Coordinate one Dolt writer for concurrent sessions. Review changes for sensitive data. Beads uses the public GitHub remote through `refs/dolt/data`. Do not export or track JSONL snapshots.
- Reference the issue ID in the source commit. When publishing is authorized, run `GIT_DEFAULT_HASH=sha256 bd dolt push` and `git push origin main`. Check Git status. Keep work local unless the user asks to publish it.

## Agent skills

Matt Pocock's published skills are installed in `.agents/skills/`. Their pinned revision is in `.agents/mattpocock-skills.json`. Apply a relevant skill when appropriate; the coordinator remains responsible for decisions and uses Luna for bounded work.

- **Issue tracker:** Beads only. See `docs/agents/issue-tracker.md`.
- **Triage labels:** Default optional role vocabulary. See `docs/agents/triage-labels.md`. Existing issue statuses and dependencies remain authoritative.
- **Domain docs:** Single-context initially. See `docs/agents/domain.md`. Create glossary entries and ADRs when decisions are established.

<!-- posthog:setup:start -->
## PostHog

This folder sends data to PostHog project 371538 on https://us.posthog.com, set in `posthog.json`. Start PostHog tasks with these commands:

- Adding tracking for a new feature: `hog skills read instrument-product-analytics`
- Feature flags and experiments: `hog skills read instrument-feature-flags`, `hog skills read instrument-experiments`
- Debugging errors (error tracking): `hog skills read instrument-error-tracking`
- Logs, metrics, and tracing (APM): `hog skills read instrument-logs`, `hog skills read instrument-metrics`, `hog skills read instrument-tracing`
- Querying data from other tools (data warehouse): `hog skills read instrument-data-warehouse`
- Tracking how agents use an MCP server (MCP analytics): `hog skills read instrument-mcp-analytics`
- Checking metrics or answering product questions: pass the HogQL on stdin, as in `hog query run - < query.sql` (see `hog skills search query data` for how to write HogQL)
- Sending PostHog's browser requests through the app's own domain (reverse proxy): `hog skills read instrument-reverse-proxy`
- Anything else: `hog skills search <keywords>`
<!-- posthog:setup:end -->
