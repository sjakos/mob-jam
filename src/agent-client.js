import { createFixtureRepo, runFixtureJob } from './fixture-repo.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** Deterministic harness probe; it produces a fixture report and never calls a model. */
export async function runAgentClient({ url, token, agentId, artifact, repoPath = process.env.MOB_FIXTURE_REPO }) {
  const client = new Client({ name: `fixture-${agentId}`, version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } });
  await client.connect(transport);
  let fixture;
  const checked = (result, operation) => {
    if (result.isError) throw new Error(`${operation} failed: ${result.content?.map(part => part.text ?? '').join('\n')}`);
    return result;
  };
  const unpack = (result, operation) => JSON.parse(checked(result, operation).content[0].text);
  try {
    const listed = await client.callTool({ name: 'list_assignments', arguments: {} });
    const assignments = unpack(listed, 'list_assignments').filter(item => item.status === 'assigned');
    const results = [];
    if (!artifact && !repoPath && assignments.length) { fixture = await createFixtureRepo(); repoPath = fixture.path; }
    for (const assignment of assignments) {
      const invocationId = assignment.invocationId ?? assignment.id;
      const objectIds = assignment.objectIds;
      if (!Array.isArray(objectIds) || objectIds.length === 0) throw new Error(`Assignment ${invocationId} has no object scope`);
      unpack(await client.callTool({ name: 'create_view', arguments: { definition: {
        id: `agent-work-${agentId}-${invocationId}`, kind: 'work-list', objectIds, title: `Work for ${invocationId}`,
      } } }), 'create_view');
      unpack(await client.callTool({ name: 'report_assignment', arguments: { invocationId, status: 'running' } }), 'report_assignment running');
      let produced = artifact, status = 'completed';
      if (!produced) {
        try {
          const job = await runFixtureJob(repoPath, agentId, invocationId);
          status = job.success ? 'completed' : 'failed';
          produced = {kind:'fixture-test-report',summary:job.success?'Synthetic worktree tests passed':'Synthetic worktree tests failed',...job};
        } catch (error) {
          status = 'failed'; produced = {kind:'fixture-test-report',summary:error.message,...error.report};
        }
      }
      const result = await client.callTool({ name: 'report_assignment', arguments: { invocationId, status, artifact:produced } });
      results.push(unpack(result, 'report_assignment completed'));
    }
    return { assignments, results };
  } finally { await fixture?.cleanup(); await client.close(); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [url, token, agentId] = process.argv.slice(2);
  if (!url || !token || !agentId) throw new Error('usage: node src/agent-client.js <url> <token> <agent-id>');
  console.log(JSON.stringify(await runAgentClient({ url, token, agentId }), null, 2));
}
