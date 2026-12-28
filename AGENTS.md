# Working in this repository

Use Beads (`bd`) for planning, work tracking and durable project memory. Keep one backlog. On a fresh checkout, follow the bootstrap instructions in README.md before running other Beads commands.

## Start and coordinate

1. Run `bd prime`, `git status --short --branch` and `bd ready --exclude-type epic`. The first milestone is `mob-nco`.
2. Read `bd show <id>` and claim the specific item with `bd update <id> --claim`. Check its acceptance criteria and existing work before editing. If the claim fails, choose a different ready item.
3. Record work discovered during a task with `bd create "Title" -d "Context" --acceptance "Evidence" --deps discovered-from:<id>`. Use `bd dep add <blocked-id> <prerequisite-id>` for actual blockers.
4. Put progress and verification evidence on the issue with `bd update <id> --append-notes "…"`. Record durable decisions and their rationale with `bd remember --key <key> "…"`. Search with `bd memories <keyword>` before changing project memory. Label untested ideas as hypotheses.

## Handoff

- Verify the acceptance criteria. Close completed work with `bd close <id> --reason "…"`. For unfinished work, leave the current state, blocker and next action on the issue.
- Run relevant tests, `bd lint --status all` and `bd dep cycles`. Check `bd ready --exclude-type epic`.
- Coordinate one snapshot writer for concurrent sessions. Run `bd export --include-memories -o .beads/issues.jsonl` from the live database. Review changes for sensitive data and unrelated edits. Never hand-edit the export to change Beads state.
- Include the reviewed snapshot with related local changes and reference the issue ID in the commit. Check Git status. Keep this workspace local unless explicitly asked to publish it.
