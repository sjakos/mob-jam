# Mob programming workspace

A local-first room where engineers and product teams design together while their own agents work in parallel. “Mob” is a working name and the Beads issue prefix.

The first experiment follows one requirement through a design session, two independent agent assignments, and a shared review. The team should be able to reopen a generated view after its authoring agent leaves. The repo currently contains planning and research. Application implementation starts with the experiments in Beads.

## Start a session

Use Git and the [Beads CLI](https://github.com/gastownhall/beads/releases/tag/v1.4.2) (`bd` 1.4.2 tested). The embedded Dolt engine runs locally without a database server. From the project root, run the following on a fresh clone.

```sh
chmod 700 .beads
bd bootstrap --yes
git config --local core.hooksPath .beads/hooks
```

Each session starts with the project context and available work.

```sh
bd prime
bd show mob-nco
bd ready --parent mob-nco --exclude-type epic
```

The [research notes](docs/research.md) explain the candidate technologies. Use [AGENTS.md](AGENTS.md) for claims, dependencies, project memory and handoff.

## Keep the plan portable

Beads owns live issues and memory in the ignored local Dolt database. Git carries a reviewed snapshot in `.beads/issues.jsonl` for fresh clones. After updating Beads, export the snapshot and inspect the diff before committing.

```sh
bd export --include-memories -o .beads/issues.jsonl
git diff -- .beads/issues.jsonl
```

The snapshot includes project memories. Keep secrets, private transcripts, repository credentials and personal notes out of it. A fresh bootstrap imports issue records and memories. It does not reproduce Dolt history or synchronize active clones. Use `bd backup init <directory>` and `bd backup sync` for a full database backup to a separate location. No Git or Dolt remote is configured in the original workspace.
