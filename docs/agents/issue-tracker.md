# Issue tracker: Beads

Beads is the only issue tracker for this local repository. Do not create issues in GitHub, GitLab, or a separate Markdown backlog. Use local Git without a remote unless the user authorizes publishing.

| Operation | Beads command |
| --- | --- |
| Read an issue, history, or comments | `bd show <id>`, `bd history <id>` |
| Create a spec or task | `bd create "Title" -t <type> -d "Description" --acceptance "Criteria"` |
| Child ticket | `bd create "Title" --parent <epic-id>` |
| Add prerequisite | `bd dep add <blocked-id> <prerequisite-id>` |
| Locate actionable work | `bd ready --exclude-type epic` |
| Claim a ticket | `bd update <id> --claim` |
| Append findings or progress | `bd update <id> --append-notes "Evidence"` |
| Finish verified work | `bd close <id> --reason "Result"` |
| Apply/update triage role | `bd label add <id> <label>`, `bd label remove <id> <label>` |
| Record a durable memory | `bd remember --key <key> "Decision and rationale"` |

For specs, store the body in Beads or link to a versioned design document from the issue. For wayfinding, represent the map as an epic, the frontier as unblocked children, dependencies as Beads edges, and answers as issue notes. Treat every proposed change to triage status as subject to the actual Beads claim and dependency state. Use the existing coordinator and delegation guidance.

The embedded database is authoritative. At handoff, one coordinator exports `bd export --include-memories -o .beads/issues.jsonl` and reviews the Git diff. The export is a recovery snapshot, not a second tracker.
