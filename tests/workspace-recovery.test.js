import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { startWorkspace } from '../src/workspace-host.js'
import { startWorkspaceIdp } from './fixtures/workspace-idp.js'

test('Workspace recovers ownership and policy from an online backup with fresh sessions', async t => {
  const directory = await mkdtemp(join(tmpdir(),'mob-workspace-recovery-'))
  const original = join(directory,'original.sqlite')
  const restored = join(directory,'restored.sqlite')
  const idp = await startWorkspaceIdp()
  let host
  t.after(async () => {
    await host?.close()
    await idp.close()
    await rm(directory,{recursive:true,force:true})
  })
  const open = database => startWorkspace({...idp,database,port:0,testLoopback:true})
  const cookie = (response, name) => response.headers.getSetCookie()
    .find(value => value.startsWith(name + '=') && !value.startsWith(name + '=;'))?.split(';')[0]
  const getSession = session => fetch(host.url + '/api/session',{headers:{cookie:session}})
  const post = (path, body, session) => fetch(host.url + path,{
    method:'POST', redirect:'manual',
    headers:{origin:host.url,'content-type':'application/json',...(session && {cookie:session})},
    body:JSON.stringify(body),
  })
  async function signIn() {
    const login = await post('/auth/login',{})
    assert.equal(login.status,303)
    const authorize = await fetch(login.headers.get('location'),{redirect:'manual'})
    assert.equal(authorize.status,302)
    const callback = await fetch(authorize.headers.get('location'),{
      redirect:'manual',headers:{cookie:cookie(login,'mob-test-login')},
    })
    assert.equal(callback.status,303)
    return cookie(callback,'mob-test-session')
  }
  host = await open(original)
  const oldSession = await signIn()
  const creation = await post('/api/workspaces',{name:'Recovery rehearsal'},oldSession)
  assert.equal(creation.status,200)
  const {id} = await creation.json()
  const route = '/api/workspaces/' + id + '/'
  const policy = {issuer:idp.issuer,tenant:'tenant-a',domains:[],jit:false,allowGuests:false}
  assert.equal((await post(route + 'sso/stage',policy,oldSession)).status,200)
  assert.equal((await post(route + 'sso/enforce',{},oldSession)).status,200)
  await backup(host.store.db,restored)

  await host.close()
  host = undefined
  const copy = new DatabaseSync(restored)
  try {
    assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[])
  } finally {
    copy.close()
  }
  host = await open(restored)
  assert.equal((await getSession(oldSession)).status,401)
  const recoveredSession = await signIn()
  const state = await post(route + 'admin/overview',{},recoveredSession)
  assert.equal(state.status,200)
  const overview = await state.json()
  assert.deepEqual(overview.policy.active,policy)
  assert.equal(overview.members[0].role,'owner')
  assert.ok(overview.activity.some(event => event.action === 'workspace.create'))
  assert.equal((await post(route + 'sso/rollback',{},recoveredSession)).status,200)
})
