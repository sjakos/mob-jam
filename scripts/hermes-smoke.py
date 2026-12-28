#!/usr/bin/env python3
"""Exercise the room through Hermes' registered MCP tools without model inference."""
import json
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import urlparse


def main():
    url = os.environ["MOB_MCP_URL"]
    token = os.environ["MOB_TOKEN"]
    object_id = os.environ["MOB_OBJECT_ID"]
    parsed = urlparse(url)
    if (parsed.scheme != "http" or parsed.hostname not in ("localhost", "127.0.0.1")
            or parsed.username or parsed.password or parsed.path != "/mcp"
            or parsed.query or parsed.fragment):
        raise ValueError("MOB_MCP_URL must be a loopback HTTP /mcp endpoint")
    if not token or not object_id:
        raise ValueError("MOB_TOKEN and MOB_OBJECT_ID must be nonempty")

    hermes = Path(os.environ.get("HERMES_AGENT_DIR", "~/.hermes/hermes-agent")).expanduser()
    if not (hermes / "tools" / "mcp_tool.py").is_file():
        raise RuntimeError("Hermes agent installation not found")
    with tempfile.TemporaryDirectory(prefix="mob-hermes-") as home:
        os.environ["HERMES_HOME"] = home
        sys.path.insert(0, str(hermes))
        from tools.mcp_tool_discovery import register_mcp_servers
        from tools.mcp_tool_lifecycle import shutdown_mcp_servers
        from tools.registry import registry

        try:
            names = register_mcp_servers({
                "mob": {"url": url, "headers": {"Authorization": f"Bearer {token}"},
                        "enabled": True, "trust": "full"}
            })
            required = {"mcp__mob__list_assignments", "mcp__mob__report_assignment", "mcp__mob__create_view"}
            if not required.issubset(names):
                raise RuntimeError(f"Hermes MCP tools missing: {sorted(required - set(names))}")

            def call(name, arguments):
                raw = registry.dispatch(f"mcp__mob__{name}", arguments)
                result = json.loads(raw) if isinstance(raw, str) else raw
                if isinstance(result, dict) and ("error" in result or result.get("isError")):
                    raise RuntimeError(f"Hermes {name} failed: {result}")
                if isinstance(result, dict) and "result" in result:
                    value = result["result"]
                    return json.loads(value) if isinstance(value, str) else value
                return result

            assignments = call("list_assignments", {})
            if not isinstance(assignments, list) or len(assignments) != 1:
                raise RuntimeError("Expected exactly one scoped assignment")
            assignment = assignments[0]
            if assignment.get("objectIds") != [object_id] or assignment.get("agentId") != "agent-alpha":
                raise RuntimeError("Assignment does not match expected agent and object scope")
            invocation = assignment.get("invocationId") or assignment["id"]
            call("create_view", {"definition": {
                "id": f"agent-work-agent-alpha-{invocation}", "kind": "work-list",
                "objectIds": [object_id], "title": f"Work for {invocation}",
            }})
            call("report_assignment", {"invocationId": invocation, "status": "running"})
            result = call("report_assignment", {
                "invocationId": invocation, "status": "completed",
                "artifact": {"kind": "hermes-mcp-smoke", "summary": "Hermes MCP scoped assignment verified",
                             "objectIds": [object_id]},
            })
            if not isinstance(result, dict) or result.get("status") != "completed":
                raise RuntimeError("Completion was not acknowledged")
            print(json.dumps({"agentId": "agent-alpha", "objectIds": [object_id],
                              "invocationId": invocation, "status": result["status"],
                              "transport": "hermes-registered-mcp-tools"}))
        finally:
            shutdown_mcp_servers()


if __name__ == "__main__":
    main()
