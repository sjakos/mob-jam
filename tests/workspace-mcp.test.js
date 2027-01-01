import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceStore } from '../src/workspace-store.js'
import { WorkspaceAdmission } from '../src/workspace-admission.js'
import { WorkspaceDocuments } from '../src/workspace-documents.js'
import { createWorkspaceMcp } from '../src/workspace-mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'mob-mcp-'))
  let time = 100000
  const store = new WorkspaceStore(join(dir,'store.sqlite'), {now:()=>time})
  const owner = store.authenticate({issuer:'test',subject:'owner',name:'Owner'})
  const ws = store.createWorkspace(owner.id,'Workspace').id
  const rooms = new WorkspaceAdmission(store)
  const room = rooms.create(owner.id,ws,{name:'Room',transport:'direct'}).id
  let loggedIn = true
  const auth = {principal:()=>loggedIn ? owner.id : null,evidence:()=>({})}
  const access = {memberAllowed:()=>true}
  const actor = {kind:'member',subject:owner.id,label:'Owner',valid:()=>loggedIn,canWrite:()=>loggedIn}
  const {leaseId} = await rooms.join(ws,room,actor)
  const docs = new WorkspaceDocuments(store)
  let revision = 0
  function apply(type, data) {
    const doc = docs.apply(ws,room,actor,{id:'op'+revision,revision,type,...data})
    revision = doc.revision
    return doc
  }
  const note = apply('note.create',{text:'Approved note'}).notes[0]
  apply('note.create',{text:'Private unrelated note'})
  const task = apply('task.create',{title:'Review',noteId:note.id}).tasks[0]
  apply('task.assign',{taskId:task.id,assignee:{kind:'member',subject:owner.id}})
  const accepted = apply('task.accept',{taskId:task.id}).tasks[0]
  const gateway = createWorkspaceMcp({store,rooms,now:()=>time})
  const path = '/api/workspaces/'+ws+'/rooms/'+room+'/mcp'
  const origin = new URL('https://workspace.example')
  const manage = (op,data) => gateway.manage({url:new URL(path+'/'+op,origin),data,req:{headers:{cookie:'session'}},origin,auth,access})
  const issue = () => manage('issue',{leaseId,taskId:task.id,revision:accepted.revision,worker:'hermes'})
  const server = createServer((req,res) => gateway.handle(req,res,origin))
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const url = 'http://127.0.0.1:'+server.address().port+path
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rooms.close()
    store.close()
    rmSync(dir,{recursive:true,force:true})
  })
  return {store,ws,room,rooms,actor,leaseId,docs,task,accepted,issue,manage,url,apply,
    logout:()=>{loggedIn=false},advance:()=>{time+=300001}}
}

async function rpc(url,token,body,extra={}) {
  return fetch(url,{method:'POST',headers:{authorization:'Bearer '+token,
    accept:'application/json, text/event-stream','content-type':'application/json',...extra},body:JSON.stringify(body)})
}
const call = (name,args={}) => ({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})
async function payload(response) {
  const body = await response.text()
  return JSON.parse(body.startsWith('event:') ? body.split('\n').find(line=>line.startsWith('data: ')).slice(6) : body)
}

test('scoped context and durable idempotent result, with transport protections',async t => {
  const f = await fixture(t)
  const grant = f.issue()
  assert.equal(grant.action.context,'Approved note')
  assert.equal((await rpc(f.url,grant.token,call('agent_context'),{cookie:'session'})).status,403)
  assert.equal((await rpc(f.url,grant.token,call('agent_context'),{origin:'https://evil.example'})).status,403)
  const otherRoom = f.rooms.create(f.actor.subject,f.ws,{name:'Other room',transport:'direct'}).id
  assert.equal((await rpc(f.url.replace(f.room,otherRoom),grant.token,call('agent_context'))).status,401)
  assert.equal((await fetch(f.url,{headers:{authorization:'Bearer '+grant.token}})).status,405)
  assert.equal((await rpc(f.url,grant.token,call('agent_context'),{'mcp-session-id':'x'})).status,400)
  assert.equal((await rpc(f.url,grant.token,{padding:'a'.repeat(70000)})).status,413)
  const context = await payload(await rpc(f.url,grant.token,call('agent_context')))
  assert.deepEqual(JSON.parse(context.result.content[0].text),grant.action)
  assert.doesNotMatch(JSON.stringify(context),/Private unrelated/)
  const submit = result => rpc(f.url,grant.token,call('submit_result',{result})).then(payload)
  assert.equal((await submit('Done')).result.isError,undefined)
  assert.equal((await submit('Done')).result.isError,undefined)
  assert.equal((await submit('Different')).result.isError,true)
  assert.deepEqual(f.docs.read(f.ws,f.room,f.actor).tasks[0].agentResult,{revision:f.accepted.revision,result:'Done',worker:'hermes'})
  f.manage('revoke',{leaseId:f.leaseId,grantId:grant.grantId})
  assert.equal((await rpc(f.url,grant.token,call('agent_context'))).status,401)
})

test('task changes, expired leases, and session revocation invalidate grants',async t => {
  const f = await fixture(t)
  const grant = f.issue()
  f.apply('task.transition',{taskId:f.task.id,status:'active'})
  assert.equal((await rpc(f.url,grant.token,call('agent_context'))).status,401)
  assert.throws(f.issue)
})

test('session revocation invalidates an otherwise current grant',async t => {
  const f = await fixture(t)
  const grant = f.issue()
  f.logout()
  assert.equal((await rpc(f.url,grant.token,call('agent_context'))).status,401)
})

test('expiry and wrong revision cannot be used',async t => {
  const f = await fixture(t)
  assert.throws(()=>f.manage('issue',{leaseId:f.leaseId,taskId:f.task.id,revision:0,worker:'codex'}))
  const grant = f.issue()
  f.advance()
  assert.equal((await rpc(f.url,grant.token,call('agent_context'))).status,401)
})

test('standard Streamable HTTP client initializes and calls scoped tools',async t => {
  const f = await fixture(t)
  const grant = f.issue()
  const client = new Client({name:'test-client',version:'1.0.0'})
  const transport = new StreamableHTTPClientTransport(new URL(f.url), {
    requestInit:{headers:{authorization:'Bearer '+grant.token}}
  })
  try {
    await client.connect(transport)
    const tools = await client.listTools()
    assert.deepEqual(tools.tools.map(tool=>tool.name).sort(),['agent_context','submit_result'])
    const result = await client.callTool({name:'agent_context',arguments:{}})
    assert.deepEqual(JSON.parse(result.content[0].text),grant.action)
  } finally { await client.close() }
})
