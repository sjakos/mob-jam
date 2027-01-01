import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

test('hosted connection is reviewed, scoped, private and cleared', {timeout: 30000}, async t => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox']
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const actor = {kind:'member', subject:'alice'}
  let doc = {revision:7, canWrite:true, actor, people:[actor], notes:[{id:'n',text:'Linked note'}],
    tasks:[{id:'t',title:'Review design',status:'accepted',revision:5,noteId:'n',assignee:actor,acceptedBy:actor}]}
  const requests = []
  await page.route('https://workspace.example/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/') return route.fulfill({contentType:'text/html',body:'<div id="managed-documents" hidden></div>'})
    const body = request.postDataJSON()
    requests.push({path, body})
    const response = path.endsWith('/document/read') ? doc :
      path.endsWith('/mcp/issue') ? {grantId:'grant',token:'private-token',expiresAt:Date.now()+300000} :
      path.endsWith('/mcp/revoke') ? {revoked:true} : {}
    return route.fulfill({json:response})
  })
  await page.goto('https://workspace.example/')
  await page.addScriptTag({content:await readFile(new URL('../../src/workspace-documents-panel.js',import.meta.url),'utf8')})
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mob:workspace-room', {
    detail:{base:'/api/workspaces/abc/rooms/def',leaseId:'lease'}
  })))
  await page.locator('[data-hosted]').waitFor()
  await page.locator('[data-hosted]').click()
  assert.match(await page.locator('[data-hosted-detail]').textContent(), /Linked note/)
  assert.equal(await page.locator('[data-token]').textContent(), '')
  await page.locator('[data-worker]').selectOption('codex')
  await page.locator('[data-issue]').click()
  await page.getByText('private-token',{exact:true}).waitFor()
  assert.equal(await page.locator('[data-endpoint]').textContent(), 'https://workspace.example/api/workspaces/abc/rooms/def/mcp')
  assert.deepEqual(requests.find(r => r.path.endsWith('/mcp/issue')).body,
    {leaseId:'lease',taskId:'t',revision:5,worker:'codex'})
  await page.locator('[data-revoke]').click()
  await page.getByText('Access revoked.',{exact:true}).waitFor()
  assert.equal(await page.locator('[data-token]').textContent(), '')
  assert.deepEqual(requests.find(r => r.path.endsWith('/mcp/revoke')).body,{leaseId:'lease',grantId:'grant'})
  await page.locator('[data-hosted]').click()
  await page.locator('[data-issue]').click()
  await page.getByText('private-token',{exact:true}).waitFor()
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('mob:workspace-room',{detail:null})))
  assert.equal(await page.locator('[data-token]').textContent(), '')
  assert.equal(await page.locator('#managed-documents').isHidden(), true)
})
