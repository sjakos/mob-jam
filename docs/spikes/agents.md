# Agent harness wake-up spike

## Evidence and boundary

The repo currently has no configured Codex or Claude agent harness, runtime credentials, or external job service. The MCP SDK is available locally. Therefore this spike uses an independent Node process as a deterministic harness adapter; it polls `list_assignments`, reports `running`, and completes each assigned invocation with a synthetic fixture artifact. It does not invoke an inference API or claim compatibility with a commercial harness wake-up mechanism.

## Local adapter

`startMcpServer(room, { port, tokens })` exposes Streamable HTTP at a loopback URL. Every POST must present the bearer token mapped to one agent. The SDK transport is stateless (`sessionIdGenerator: undefined`); client session IDs are rejected, and each request gets a fresh MCP server whose tools close over that agent ID. The server validates loopback peers and local HTTP origins, caps request bodies at 1 MiB, and checks the live room record for revocation before dispatch. `create_view` accepts a strict data-only definition and delegates to `room.createAgentView`, which enforces assignment scope. The room checks ownership, terminal transitions, and idempotent artifact replay.

The CLI adapter filters to `assigned` work, creates a scoped work-list before reporting completion, checks MCP `isError` responses, and publishes only the deterministic synthetic fixture artifact. It does not invoke inference.

## Minimal follow-up

`tests/mcp.test.js` launches two independent CLI processes with different fixture tokens and verifies their reports stay scoped. It also checks view scope denial, wrong-owner denial, exact artifact replay, conflicting replay denial, revocation, origin rejection, and client-supplied session rejection. A real harness adapter still needs separate documented evidence for invocation and cancellation; do not infer push wake-up from this polling probe.

## Real harness adapters to validate

- Codex CLI `0.172.0-alpha.2` is installed. Its local help confirms `codex mcp add <NAME> --url <URL> --bearer-token-env-var <ENV_VAR>` for streamable HTTP, and `codex exec <PROMPT>` for explicit noninteractive invocation. A participant-side worker can wait for an assignment and launch that command inside its own worktree. Cancellation would stop that process, then report the outcome; the supervisor must reconcile if it exits before reporting. No actual inference or persistent configuration was invoked during this experiment.
- Claude Code is absent here. Its [official MCP documentation](https://code.claude.com/docs/en/mcp) describes local HTTP server configuration, and [programmatic usage](https://code.claude.com/docs/en/headless) describes `claude -p` for headless turns. The same participant-side wake-up process is plausible. A configured local Claude harness, permission settings and model credentials are required to verify execution and cancellation.

MCP itself does not wake either harness. Explicit invocation/polling is the first adapter seam, and two real harness runs are a separate follow-up. The fixture clients are deliberately smaller, deterministic processes.

The first integration now creates a single committed synthetic Git baseline in a temporary directory and passes it to both independent clients through `MOB_FIXTURE_REPO`. Each client creates its own detached temporary worktree, edits one deterministic fixture, runs `node --test`, attaches the actual Git diff and test report, and removes the worktree. The baseline is unchanged. These are reproducible fixture jobs, not LLM-generated code. A separate failure test shows a failed workspace does not prevent the other agent completing.
