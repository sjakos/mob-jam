import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { startWorkspace } from '../../src/workspace-host.js'
import { startWorkspaceIdp } from '../fixtures/workspace-idp.js'
import { launchServer, url, apiSecret } from '../group/server.js'

test('self-hosted pilot group continues after the selected presenter leaves', {
  timeout: 90000, skip: !process.env.LIVEKIT_SERVER && 'Set LIVEKIT_SERVER to run the LiveKit rehearsal'
}, async t => {
  await launchServer(t)
  const idp = await startWorkspaceIdp()
  t.after(() => idp.close())
  const host = await startWorkspace({ ...idp, database: ':memory:', port: 0, testLoopback: true,
    identityMode: 'social-pilot', requireApproval: true, pilotRoomGuests: true,
    livekit: {url, apiKey:'rehearsal', apiSecret} })
  t.after(() => host.close())
  idp.setIdentity({subject:'group-owner', name:'Group Owner', tenant:'tenant-a',
    email:'owner@example.test', emailVerified:true})
  host.store.requestWorkspaceAccess('owner@example.test')
  host.store.reviewWorkspaceAccess(host.store.listWaitlist()[0].id,'approved')
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox','--autoplay-policy=no-user-gesture-required','--disable-features=WebRtcHideLocalIpsWithMdns']
  })
  t.after(() => browser.close())
  const contexts = await Promise.all([0,1,2].map(() => browser.newContext()))
  for (const context of contexts) await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext()
      const tone = audio.createOscillator()
      const output = audio.createMediaStreamDestination()
      tone.connect(output)
      tone.start()
      await audio.resume()
      return output.stream
    }
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 320
      canvas.height = 180
      const ctx = canvas.getContext('2d')
      const draw = () => {
        ctx.fillStyle = 'blue'
        ctx.fillRect(0,0,320,180)
        ctx.fillStyle = 'white'
        ctx.fillText(String(Date.now()),10,30)
      }
      draw()
      const timer = setInterval(draw,100)
      const stream = canvas.captureStream(10)
      stream.getVideoTracks()[0].addEventListener('ended',() => clearInterval(timer))
      return stream
    }
  })
  const [owner, first, second] = await Promise.all(contexts.map(context => context.newPage()))
  const json = async (page,path,data) => {
    const response = await page.request.post(host.url + path,{data,headers:{origin:host.url}})
    assert.equal(response.status(),200,path + ' ' + await response.text())
    return response.json()
  }
  await owner.goto(host.url)
  await owner.getByRole('button',{name:'Sign in with your identity provider'}).click()
  await owner.getByText('Group Owner',{exact:true}).waitFor()
  const workspace = host.store.bootstrapWorkspace((await (await owner.request.get(host.url + '/api/session')).json()).account.id,
    'group-rehearsal','Group rehearsal')
  const base = '/api/workspaces/' + workspace.id
  const room = await json(owner,base + '/rooms',{name:'Group room',transport:'livekit'})
  const invites = await Promise.all(['Guest One','Guest Two'].map(alias =>
    json(owner,base + '/guests/invite',{roomId:room.id,alias,permissions:['participate','edit']})))
  async function join(page,invitation) {
    await page.goto(host.url + '/media')
    await page.locator('[name=workspaceId]').fill(workspace.id)
    await page.locator('[name=roomId]').fill(room.id)
    if (invitation) await page.locator('[name=invitation]').fill(invitation)
    await page.getByRole('button',{name:'Join room'}).click()
    await page.getByText('Connected',{exact:true}).waitFor({timeout:20000})
  }
  await join(owner)
  await join(first,invites[0].token)
  await join(second,invites[1].token)
  for (const page of [owner,first,second]) {
    await page.waitForFunction(() => document.querySelectorAll('#managed-people li').length === 3)
  }
  for (const page of [owner,first,second]) {
    await page.getByRole('button',{name:'Enable microphone'}).click()
    await page.getByRole('button',{name:'Mute microphone'}).waitFor()
  }
  function waitForVoices(page, count) {
    return page.waitForFunction(expected => {
      const voices = [...document.querySelectorAll('#managed-media audio')]
      return voices.length === expected && voices.every(audio => !audio.paused &&
        audio.srcObject?.getAudioTracks().some(track => track.readyState === 'live' && !track.muted))
    }, count, {timeout:15000})
  }
  for (const page of [owner,first,second]) await waitForVoices(page,2)
  await owner.getByLabel('Note',{exact:true}).fill('Group rehearsal note')
  await owner.getByRole('button',{name:'Create note'}).click()
  for (const page of [first,second])
    await page.locator('[data-notes]').getByText('Group rehearsal note',{exact:true}).waitFor()
  for (const page of [owner,first]) {
    await page.getByRole('button',{name:'Share screen'}).click()
    await page.getByRole('button',{name:'Stop sharing'}).waitFor()
  }
  await second.waitForFunction(() => document.querySelectorAll('#managed-source option').length === 2, null, {timeout:20000})
  const choices = await second.locator('#managed-source option').evaluateAll(options => options.map(o => ({value:o.value,label:o.textContent})))
  assert.equal(choices.length,2)
  function waitForScreen(presenter) {
    return second.waitForFunction(id => [...document.querySelectorAll('#managed-media video')].some(video =>
      video.dataset.presenter === id && !video.hidden && !video.paused && video.videoWidth > 0 &&
      video.srcObject?.getVideoTracks().some(track => track.readyState === 'live' && !track.muted)),
    presenter, {timeout:20000})
  }
  const ownerScreen = choices.find(choice => choice.label === 'Group Owner')
  const guestScreen = choices.find(choice => choice.label === 'Guest One')
  assert.ok(ownerScreen, 'Owner screen is selectable')
  assert.ok(guestScreen, 'Guest screen is selectable')
  for (const choice of choices) {
    await second.locator('#managed-source').selectOption(choice.value)
    await waitForScreen(choice.value)
  }
  await second.getByRole('button',{name:'Leave room'}).click()
  await second.getByText('Left room',{exact:true}).waitFor()
  await join(second)
  await second.waitForFunction(() => document.querySelectorAll('#managed-people li').length === 3)
  await second.locator('[data-notes]').getByText('Group rehearsal note',{exact:true}).waitFor()
  await second.waitForFunction(() => document.querySelectorAll('#managed-source option').length === 2, null, {timeout:20000})
  assert.equal((await second.request.get(host.url + '/api/session')).status(),401)
  await second.getByRole('button',{name:'Enable microphone'}).click()
  await second.getByRole('button',{name:'Mute microphone'}).waitFor()
  for (const page of [first,second]) await waitForVoices(page,2)
  await second.locator('#managed-source').selectOption(ownerScreen.value)
  await waitForScreen(ownerScreen.value)
  const guestNote = first.getByLabel('Note',{exact:true})
  await guestNote.fill('Guest handoff draft')
  await owner.getByRole('button',{name:'Leave room'}).click()
  await owner.getByText('Left room',{exact:true}).waitFor()
  for (const page of [first,second]) {
    await page.waitForFunction(() => document.querySelectorAll('#managed-people li').length === 2)
    await waitForVoices(page,1)
  }
  await waitForScreen(guestScreen.value)
  assert.equal(await second.locator('#managed-media video').count(),1)
  assert.equal(await guestNote.inputValue(),'Guest handoff draft')
  await guestNote.fill('Guest handoff note with the surviving screen')
  await first.getByRole('button',{name:'Create note'}).click()
  await second.locator('[data-notes]').getByText('Guest handoff note with the surviving screen',{exact:true}).waitFor()
  t.diagnostic('Local LiveKit verified voice, two selectable screens, guest rejoin, and continued voice, screen and note sync after the selected presenter left.')
})
