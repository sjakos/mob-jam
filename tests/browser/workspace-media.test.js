import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { startWorkspace } from '../../src/workspace-host.js'
import { startWorkspaceIdp } from '../fixtures/workspace-idp.js'

test('hosted pilot rooms share media and notes with a scoped guest without team SSO', { timeout: 65000 }, async t => {
  const idp = await startWorkspaceIdp()
  t.after(() => idp.close())
  const host = await startWorkspace({ ...idp, database: ':memory:', port: 0, testLoopback: true,
    identityMode:'social-pilot', requireApproval:true, pilotRoomGuests:true })
  t.after(() => host.close())
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  })
  t.after(() => browser.close())
  const request = (path, options = {}) => fetch(host.url + path, { ...options, redirect: 'manual' })
  const post = (path, body, cookie) => request(path, {
    method: 'POST', headers: { origin: host.url, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })
  const cookieValue = (res, name) => res.headers.getSetCookie().find(value =>
    value.startsWith(name + '=') && !value.startsWith(name + '=;'))?.split(';')[0]
  idp.setIdentity({ subject: 'media-owner', tenant: 'tenant-a', email: 'owner@example.test', emailVerified: true })
  host.store.requestWorkspaceAccess('owner@example.test')
  host.store.reviewWorkspaceAccess(host.store.listWaitlist()[0].id,'approved')
  const begin = await post('/auth/login', {})
  assert.equal(begin.status, 303)
  const flow = cookieValue(begin, 'mob-test-login')
  const authorization = await fetch(begin.headers.get('location'), { redirect: 'manual' })
  assert.equal(authorization.status, 302)
  const callback = new URL(authorization.headers.get('location'))
  const login = await request(callback.pathname + callback.search, { headers: { cookie: flow } })
  assert.equal(login.status, 303)
  const session = cookieValue(login, 'mob-test-session')
  assert.ok(session)
  async function okPost(path, body) {
    const response = await post(path, body, session)
    assert.ok(response.ok, path + ' ' + await response.clone().text())
    return response.json()
  }
  const identity = await (await request('/api/session',{headers:{cookie:session}})).json()
  const workspace = host.store.bootstrapWorkspace(identity.account.id,'media-test','Media test')
  const base = '/api/workspaces/' + workspace.id
  const staged = await post(base + '/sso/stage', {
    issuer: idp.issuer, tenant: 'tenant-a', domains: ['example.test'], jit: true, allowGuests: true,
  },session)
  assert.equal(staged.status,403)
  const room = await okPost(base + '/rooms', { name: 'Direct', transport: 'direct' })
  const other = await okPost(base + '/rooms', { name: 'Other', transport: 'direct' })
  const invite = await okPost(base + '/guests/invite', { roomId: room.id, alias: 'Guest', permissions:['participate','edit'] })

  const ownerContext = await browser.newContext()
  await ownerContext.addCookies([{ name: 'mob-test-session', value: session.split('=')[1], url: host.url, httpOnly: true }])
  const guestContext = await browser.newContext()
  for (const context of [ownerContext, guestContext]) {
    await context.addInitScript(() => {
      const tracks = []
      window.fixtureTracks = tracks
      const remember = stream => { tracks.push(...stream.getTracks()); return stream }
      navigator.mediaDevices.getUserMedia = async () => {
        const audio = new AudioContext()
        const oscillator = audio.createOscillator()
        const output = audio.createMediaStreamDestination()
        oscillator.connect(output)
        oscillator.start()
        await audio.resume()
        return remember(output.stream)
      }
      navigator.mediaDevices.getDisplayMedia = async () => {
        const canvas = document.createElement('canvas')
        canvas.width = 320
        canvas.height = 180
        const ctx = canvas.getContext('2d')
        const draw = () => { ctx.fillStyle = 'blue'; ctx.fillRect(0, 0, 320, 180); ctx.fillStyle = 'white'; ctx.fillText(String(Date.now()), 10, 30) }
        draw()
        const timer = setInterval(draw, 100)
        const stream = canvas.captureStream(10)
        stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer))
        return remember(stream)
      }
    })
  }
  const owner = await ownerContext.newPage(), guest = await guestContext.newPage()
  await Promise.all([owner.goto(host.url + '/media'), guest.goto(host.url + '/media')])
  async function join(page, invitation) {
    await page.locator('[name=workspaceId]').fill(workspace.id)
    await page.locator('[name=roomId]').fill(room.id)
    if (invitation) await page.locator('[name=invitation]').fill(invitation)
    await page.getByRole('button', { name: 'Join room' }).click()
    await page.getByText('Connected', { exact: true }).waitFor()
  }
  await join(owner)
  const redeemed = guest.waitForResponse(r => new URL(r.url()).pathname === '/api/guests/redeem')
  await join(guest, invite.token)
  const guestSession = await (await redeemed).json()
  assert.ok(guestSession.sessionId)
  await owner.getByRole('list',{name:'People in this room'}).getByText('Guest',{exact:true}).waitFor()
  await owner.getByLabel('Note',{exact:true}).fill('Compare checkout recovery options')
  await owner.getByLabel('Topic',{exact:true}).fill('Checkout')
  await owner.getByRole('button',{name:'Create note'}).click()
  const sharedNote = guest.locator('[data-notes]').getByText('Compare checkout recovery options',{exact:true})
  await sharedNote.waitFor()
  await guest.getByLabel('Filter notes by topic').selectOption('Checkout')
  await guest.getByRole('button',{name:'Focus stage'}).click()
  await guest.getByRole('button',{name:'Restore notebook'}).click()
  await sharedNote.waitFor()
  await owner.getByLabel('Task title').fill('Review payment recovery')
  await owner.getByLabel('Source note').selectOption({label:'Compare checkout recovery options'})
  await owner.getByRole('button',{name:'Create task'}).click()
  await owner.getByLabel('Assignee').selectOption({label:'Alex Example'})
  await owner.getByRole('button',{name:'Assign',exact:true}).click()
  await owner.getByRole('button',{name:'Accept as me'}).click()
  await owner.getByRole('button',{name:'Review hosted agent connection',exact:true}).click()
  await owner.getByRole('button',{name:'Grant tool access'}).click()
  await owner.getByText('Private connection granted.',{exact:true}).waitFor()
  const endpoint = await owner.locator('[data-endpoint]').textContent()
  const token = await owner.locator('[data-token]').textContent()
  const client = new Client({name:'hosted-room-rehearsal',version:'1'})
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint),{
      requestInit:{headers:{Authorization:'Bearer '+token}},
    }))
    const response = await client.callTool({name:'agent_context',arguments:{}})
    assert.equal(JSON.parse(response.content[0].text).context,'Compare checkout recovery options')
    await guest.getByText('Hermes · Task read',{exact:true}).waitFor()
    const result = 'Keep the cart and show the next payment attempt.'
    const submitted = await client.callTool({name:'submit_result',arguments:{result}})
    assert.equal(submitted.isError,undefined)
    await guest.getByText(result,{exact:false}).waitFor()
    await owner.getByRole('button',{name:'Revoke access'}).click()
    await owner.getByText('Access revoked.',{exact:true}).waitFor()
    assert.equal((await fetch(endpoint,{headers:{Authorization:'Bearer '+token}})).status,401)
  } finally { await client.close() }
  const guestRequest = async (path, body) => guest.evaluate(async ({ path, body }) => {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return r.status
  }, { path, body })
  assert.notEqual(await guestRequest(base + '/rooms/' + other.id + '/join', {}), 200)
  assert.notEqual(await guestRequest(base + '/history', {}), 200)
  assert.equal(await guest.evaluate(async () => (await fetch('/api/session')).status), 401)
  for (const page of [owner, guest]) {
    await page.getByRole('button', { name: 'Enable microphone' }).click()
    await page.getByRole('button', { name: 'Mute microphone' }).waitFor()
    await page.getByRole('button', { name: 'Share screen' }).click()
    await page.getByRole('button', { name: 'Stop sharing' }).waitFor()
  }
  for (const page of [owner, guest]) {
    await page.waitForFunction(() => {
      const tracks = [...document.querySelectorAll('#managed-media video')].flatMap(v => v.srcObject?.getTracks() || [])
      return tracks.some(t => t.kind === 'audio' && t.readyState === 'live' && !t.muted) &&
        tracks.some(t => t.kind === 'video' && t.readyState === 'live' && !t.muted)
    }, null, { timeout: 15000 })
  }
  await okPost(base + '/guests/revoke', { sessionId: guestSession.sessionId })
  await guest.getByText('Connection ended. Join again to continue.', { exact: true }).waitFor()
  assert.deepEqual(await guest.evaluate(() => window.fixtureTracks.map(t => t.readyState)), ['ended', 'ended'])
  await owner.getByText('Connection ended. Join again to continue.', { exact: true }).waitFor()
  assert.deepEqual(await owner.evaluate(() => window.fixtureTracks.map(t => t.readyState)), ['ended', 'ended'])
  assert.notEqual(await guestRequest(base + '/rooms/' + room.id + '/join', {}), 200)
})
