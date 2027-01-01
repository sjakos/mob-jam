import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { WorkspaceDocuments } from './workspace-documents.js'
import { workspaceRoomActor } from './workspace-room-api.js'

export const hostedMcpGrantPath = /^\/api\/workspaces\/([a-f0-9-]+)\/rooms\/([a-f0-9-]+)\/mcp\/(issue|revoke)$/
export const hostedMcpPath = /^\/api\/workspaces\/([a-f0-9-]+)\/rooms\/([a-f0-9-]+)\/mcp$/
const digest = token => createHash('sha256').update(token).digest('hex')
const json = (res, status, body) => {
  res.writeHead(status, { 'content-type':'application/json', 'cache-control':'no-store' })
  res.end(JSON.stringify(body))
}
const fail = () => { throw new Error('Grant unavailable') }
const MAX_BODY = 65536

export function createWorkspaceMcp({store, rooms, now = store.now}) {
  const documents = new WorkspaceDocuments(store)
  const grants = new Map()
  const byHash = new Map()
  function remove(grant) {
    grants.delete(grant.id)
    byHash.delete(grant.hash)
  }
  function sweep() {
    for (const grant of grants.values()) if (grant.expiresAt <= now()) remove(grant)
  }
  function current(grant) {
    if (!grant || grants.get(grant.id) !== grant || grant.expiresAt <= now()) return null
    try {
      const lease = rooms.lease(grant.workspaceId, grant.roomId, grant.leaseId, grant.actor)
      if (lease !== grant.lease || !grant.actor.valid() || !grant.actor.canWrite()) return null
      const doc = documents.read(grant.workspaceId, grant.roomId, grant.actor)
      const task = doc.tasks.find(t => t.id === grant.taskId)
      if (!task || task.revision !== grant.revision || !['accepted','active'].includes(task.status) ||
          task.acceptedBy?.kind !== grant.actor.kind || task.acceptedBy?.subject !== grant.actor.subject ||
          task.assignee?.kind !== grant.actor.kind || task.assignee?.subject !== grant.actor.subject) return null
      const note = doc.notes.find(n => n.id === task.noteId)
      if (task.noteId && !note) return null
      return {task, note}
    } catch { return null }
  }
  function manage({url, data, req, origin, auth, access}) {
    const match = url.pathname.match(hostedMcpGrantPath)
    if (!match) fail()
    const [,workspaceId,roomId,operation] = match
    const actor = workspaceRoomActor({req,origin,auth,access,store}, workspaceId, roomId)
    if (!actor.canWrite()) fail()
    const lease = rooms.lease(workspaceId,roomId,data.leaseId,actor)
    sweep()
    if (operation === 'revoke') {
      const grant = grants.get(data.grantId)
      if (grant && (grant.workspaceId !== workspaceId || grant.roomId !== roomId ||
          grant.leaseId !== data.leaseId || grant.actor.kind !== actor.kind || grant.actor.subject !== actor.subject)) fail()
      if (grant) remove(grant)
      return {revoked:true}
    }
    if (actor.kind !== 'member') fail()
    if (!['hermes','codex'].includes(data.worker) || !Number.isSafeInteger(data.revision) ||
        typeof data.taskId !== 'string' || data.taskId.length > 256) fail()
    if (grants.size >= 256) throw new Error('Too many grants')
    const token = randomBytes(32).toString('base64url')
    const grant = {id:randomUUID(), hash:digest(token), workspaceId, roomId, leaseId:data.leaseId,
      taskId:data.taskId, revision:data.revision, worker:data.worker, actor, lease, expiresAt:now()+300000}
    grants.set(grant.id, grant)
    byHash.set(grant.hash, grant)
    const scope = current(grant)
    if (!scope) { remove(grant); fail() }
    return {grantId:grant.id, token, expiresAt:grant.expiresAt, action:action(scope)}
  }
  function action({task,note}) {
    return {id:task.id, title:task.title, status:task.status, revision:task.revision,
      ...(note ? {noteId:note.id, context:note.text, ...(note.reference ? {reference:note.reference} : {})} : {})}
  }
  function activity(workspaceId,roomId) {
    return [...grants.values()]
      .filter(grant => grant.workspaceId === workspaceId && grant.roomId === roomId && current(grant))
      .map(grant => ({taskId:grant.taskId,worker:grant.worker,
        state:grant.readTask ? 'Task read' : 'Access granted'}))
  }
  // origin is the host's configured URL (or its origin string), never a request header.
  async function handle(req, res, origin) {
    const path = (req.url ?? '').split('?')[0]
    const match = path.match(hostedMcpPath)
    if (!match || req.url !== path) return json(res,404,{error:'Not found'})
    if (req.headers.cookie !== undefined) return json(res,403,{error:'Cookies refused'})
    if (req.headers.origin !== undefined) {
      let expected
      try { expected = new URL(origin).origin } catch { return json(res,403,{error:'Origin refused'}) }
      if (req.headers.origin !== expected) return json(res,403,{error:'Origin refused'})
    }
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
    const grant = token && byHash.get(digest(token))
    if (!grant || grant.workspaceId !== match[1] || grant.roomId !== match[2] || !current(grant))
      return json(res,401,{error:'Grant unavailable'})
    if (req.headers['mcp-session-id'] !== undefined) return json(res,400,{error:'Sessions unsupported'})
    // Stateless servers do not offer a server-initiated SSE stream or sessions.
    if (req.method !== 'POST') {
      res.setHeader('Allow','POST')
      return json(res,405,{error:'Method unsupported'})
    }
    if (Number(req.headers['content-length']) > MAX_BODY) return json(res,413,{error:'Request too large'})
    let size = 0
    const chunks = []
    try {
      for await (const chunk of req) {
        size += chunk.length
        if (size > MAX_BODY) return json(res,413,{error:'Request too large'})
        chunks.push(chunk)
      }
    } catch { return json(res,400,{error:'Invalid request'}) }
    let message
    try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
    catch { return json(res,400,{error:'Invalid JSON'}) }
    if (!current(grant)) return json(res,401,{error:'Grant unavailable'})
    const mcp = new McpServer({name:'mob-workspace',version:'1.0.0'})
    const send = value => ({content:[{type:'text',text:JSON.stringify(value)}]})
    const guarded = fn => async args => {
      const scope = current(grant)
      if (!scope) return {isError:true,content:[{type:'text',text:'Grant unavailable'}]}
      try { return send(fn(scope,args)) }
      catch { return {isError:true,content:[{type:'text',text:'Result unavailable or already submitted'}]} }
    }
    mcp.tool('agent_context','Read the approved task and its linked note', {}, guarded(scope => {
      grant.readTask = true
      return action(scope)
    }))
    mcp.tool('submit_result','Submit one result for the approved task',
      {result:z.string().min(1).max(8192)}, guarded((scope,{result}) =>
        documents.submitAgentResult(grant.workspaceId,grant.roomId,grant.taskId,grant.revision,result,grant.worker,() => !!current(grant))))
    const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined})
    try {
      await mcp.connect(transport)
      await transport.handleRequest(req,res,message)
    } catch {
      if (!res.headersSent) json(res,500,{error:'Request failed'})
    } finally {
      await transport.close().catch(() => {})
      await mcp.close().catch(() => {})
    }
  }
  return {manage,handle,activity}
}
