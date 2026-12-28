import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** Deterministic harness probe; it produces a fixture report and never calls a model. */
export async function runAgentClient({ url, token, agentId, artifact = { kind: 'fixture', summary: 'Synthetic harness probe completed' } }) {
  const client = new Client({ name: `fixture-${agentId}`, version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } });
  await client.connect(transport);
  const checked = (result, operation) => {
    if (result.isError) throw new Error(`${operation} failed: ${result.content?.map(part => part.text ?? '').join('\n')}`);
    return result;
  };
  const unpack = (result, operation) => JSON.parse(checked(result, operation).content[0].text);
  try {
    const listed = await client.callTool({ name: 'list_assignments', arguments: {} });
    const assignments = unpack(listed, 'list_assignments').filter(item => item.status === 'assigned');
    const results = [];
    for (const assignment of assignments) {
      const invocationId = assignment.invocationId ?? assignment.id;
      const objectIds = assignment.objectIds;
      if (!Array.isArray(objectIds) || objectIds.length === 0) throw new Error(`Assignment ${invocationId} has no object scope`);
      unpack(await client.callTool({ name: 'create_view', arguments: { definition: {
        id: `agent-work-${agentId}-${invocationId}`, kind: 'work-list', objectIds, title: `Work for ${invocationId}`,
      } } }), 'create_view');
      unpack(await client.callTool({ name: 'report_assignment', arguments: { invocationId, status: 'running' } }), 'report_assignment running');
      const result = await client.callTool({ name: 'report_assignment', arguments: { invocationId, status: 'completed', artifact } });
      results.push(unpack(result, 'report_assignment completed'));
    }
    return { assignments, results };
  } finally { await client.close(); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [url, token, agentId] = process.argv.slice(2);
  if (!url || !token || !agentId) throw new Error('usage: node src/agent-client.js <url> <token> <agent-id>');
  console.log(JSON.stringify(await runAgentClient({ url, token, agentId }), null, 2));
}
