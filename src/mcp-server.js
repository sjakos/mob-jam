import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const MAX_BODY = 1024 * 1024;
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

function equalToken(a, b) {
  const x = Buffer.from(a ?? '');
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function allowedOrigin(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol === 'http:' && !url.username && !url.password;
  } catch { return false; }
}

/** Start a loopback-only, per-agent authenticated, stateless MCP endpoint. */
export async function startMcpServer(room, { port = 0, tokens = {} } = {}) {
  const tokenToAgent = new Map(Object.entries(tokens).map(([agent, token]) => [token, agent]));
  const http = createServer(async (req, res) => {
    if (req.url !== '/mcp') return json(res, 404, { error: 'not found' });
    if (req.method !== 'POST') return json(res, 405, { error: 'POST required' });
    const remote = req.socket.remoteAddress;
    if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') return json(res, 403, { error: 'loopback only' });
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return json(res, 403, { error: 'host denied' });
    if (!allowedOrigin(req.headers.origin)) return json(res, 403, { error: 'origin denied' });
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const entry = [...tokenToAgent].find(([known]) => equalToken(token, known));
    if (!entry) return json(res, 401, { error: 'invalid bearer token' });
    if (req.headers['mcp-session-id']) return json(res, 400, { error: 'sessions are not supported' });
    const agentId = entry[1];
    let body = '';
    try {
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > MAX_BODY) {
          req.resume();
          return json(res, 413, { error: 'request body too large' });
        }
      }
    } catch { return json(res, 400, { error: 'invalid request body' }); }
    let message;
    try { message = JSON.parse(body); } catch { return json(res, 400, { error: 'invalid JSON' }); }
    const liveAgent = room.snapshot().participants.find(item => item.id === agentId && item.role === 'agent');
    if (!liveAgent || liveAgent.revoked) return json(res, 403, { error: 'agent is revoked or unavailable' });

    const mcp = new McpServer({ name: 'mob-room', version: '0.1.0' });
    const send = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
    mcp.tool('agent_context', 'Read context visible to this agent', {}, async () => {
      const result = send(await room.agentContext(agentId));
      const image = room.approvedImage?.(agentId);
      if (image) result.content.push({ type: 'image', mimeType: 'image/jpeg', data: image });
      return result;
    });
    mcp.tool('list_assignments', 'List assignments visible to this agent', {}, async () => send((await room.listAssignments(agentId)).filter(item => item.status === 'assigned')));
    mcp.tool('report_assignment', 'Report assignment progress or result', {
      invocationId: z.string().min(1), status: z.enum(['running', 'completed', 'failed']), artifact: z.record(z.string(), z.unknown()).optional(),
    }, async ({ invocationId, status, artifact }) => send(await room.report(agentId, { invocationId, status, ...(artifact === undefined ? {} : { artifact }) })));
    const viewSchema = z.object({
      id: z.string().min(1), kind: z.enum(['object-card', 'work-list']), objectId: z.string().optional(),
      objectIds: z.array(z.string()).optional(), status: z.string().optional(), title: z.string().optional(),
      description: z.string().optional(), config: z.record(z.string(), z.unknown()).optional(),
    }).strict();
    mcp.tool('create_view', 'Create a persistent view within this agent assignment scope', { definition: viewSchema }, async ({ definition }) => send(await room.createAgentView(agentId, definition)));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, message);
    } catch (error) {
      if (!res.headersSent) json(res, 500, { error: error.message });
    } finally {
      await transport.close().catch(() => {});
      await mcp.close().catch(() => {});
    }
  });
  await new Promise((resolve, reject) => { http.once('error', reject); http.listen(port, '127.0.0.1', resolve); });
  const address = http.address();
  return { url: `http://127.0.0.1:${address.port}/mcp`, close: () => new Promise(resolve => http.close(resolve)) };
}
