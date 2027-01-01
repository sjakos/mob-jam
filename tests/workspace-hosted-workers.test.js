import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startWorkspace } from '../src/workspace-host.js'
import { startWorkspaceIdp } from './fixtures/workspace-idp.js'
import { withWorkers } from '../scripts/live.js'

const run = promisify(execFile)
const rehearsal = [
  {agent:'agent-alpha',worker:'hermes',marker:'alpha-yellow-73'},
  {agent:'agent-beta',worker:'codex',marker:'beta-azure-42'},
]
const tools = ['agent_context','submit_result']
const instruction = 'Use only the Mob MCP tools. Read your approved task with agent_context. Submit the exact rehearsal marker from the linked synthetic note with submit_result. Stop after the result is accepted.'

test('external Hermes and Codex submit simultaneous scoped results through Workspace MCP', {
  skip:process.env.TEST_HOSTED_MCP_WORKERS !== '1',
  timeout:120000,
}, async t => {
  const idp = await startWorkspaceIdp()
  t.after(() => idp.close())
  const host = await startWorkspace({
    ...idp, database:':memory:', port:0, testLoopback:true, identityMode:'social-pilot', requireApproval:true,
  })
  t.after(() => host.close())
  host.store.requestWorkspaceAccess('alex@example.test')
  host.store.reviewWorkspaceAccess(host.store.listWaitlist()[0].id,'approved')
  const cookieValue = (response,name) => response.headers.getSetCookie()
    .find(cookie => cookie.startsWith(name+'=') && !cookie.startsWith(name+'=;'))?.split(';')[0]
  let session
  const request = (path,body) => fetch(host.url + path,{
    redirect:'manual', headers:{origin:host.url,'content-type':'application/json',...(session ? {cookie:session} : {})},
    ...(body === undefined ? {} : {method:'POST',body:JSON.stringify(body)}),
  })
  const ok = async (path,body) => {
    const response = await request(path,body)
    assert.ok(response.ok,path + ' returned ' + response.status)
    return response.json()
  }
  const started = await request('/auth/login',{})
  const authorize = await fetch(started.headers.get('location'),{redirect:'manual'})
  const signedIn = await fetch(authorize.headers.get('location'),{
    redirect:'manual', headers:{cookie:cookieValue(started,'mob-test-login')},
  })
  session = cookieValue(signedIn,'mob-test-session')
  assert.ok(session)
  const owner = (await ok('/api/session')).account
  const workspace = host.store.bootstrapWorkspace(owner.id,'external-agent-rehearsal','Synthetic workspace')
  const workspacePath = '/api/workspaces/' + workspace.id
  const room = await ok(workspacePath + '/rooms',{name:'External agents',transport:'direct'})
  const roomPath = workspacePath + '/rooms/' + room.id
  const {leaseId} = await ok(roomPath + '/join',{})
  const timer = setInterval(() => void ok(roomPath + '/heartbeat',{leaseId}).catch(() => {}),3000)
  t.after(() => clearInterval(timer))

  let doc = await ok(roomPath + '/document/read',{leaseId})
  let sequence = 0
  async function apply(type,payload) {
    doc = await ok(roomPath + '/document/apply',{
      leaseId, operation:{id:'rehearsal-' + ++sequence,revision:doc.revision,type,...payload},
    })
    return doc
  }
  const tokens = {}
  for (const {agent,worker,marker} of rehearsal) {
    const note = (await apply('note.create',{text:'The exact rehearsal marker to submit is ' + marker})).notes.at(-1)
    const task = (await apply('task.create',{title:'Return the exact rehearsal marker.',noteId:note.id})).tasks.at(-1)
    await apply('task.assign',{taskId:task.id,assignee:{kind:'member',subject:owner.id}})
    const accepted = (await apply('task.accept',{taskId:task.id})).tasks.at(-1)
    const grant = await ok(roomPath + '/mcp/issue',{leaseId,taskId:task.id,revision:accepted.revision,worker})
    tokens[agent] = grant.token
  }
  const outcomes = await withWorkers(host.url + roomPath + '/mcp',tokens,null,workers => Promise.allSettled(
    workers.map(worker => {
      const job = run(worker.command,worker.args,{...worker.options,timeout:90000,killSignal:'SIGKILL'})
      job.child.stdin.end()
      return job
    }),
  ),{instruction,enabledTools:tools})
  assert.deepEqual(outcomes.map(outcome => outcome.status),['fulfilled','fulfilled'])
  const results = (await ok(roomPath + '/document/read',{leaseId})).tasks.map(task => ({
    worker:task.agentResult?.worker,marker:task.agentResult?.result.trim(),
  }))
  assert.deepEqual(results,rehearsal.map(({worker,marker}) => ({worker,marker})))
})
