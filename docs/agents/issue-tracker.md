# Issue tracker: Beads

Beads is the only issue tracker for this repository. Do not create issues in GitHub, GitLab, or a separate Markdown backlog. Publish only with user authorization.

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

The embedded Dolt database is authoritative. The coordinator pulls and pushes its native history via the GitHub remote. Follow the SHA-256 bootstrap and sync commands in README.md. Keep private information out of public issues and memories.
