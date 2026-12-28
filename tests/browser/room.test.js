import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn, timeout=15000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await fn())return;await pause(100);} throw Error('Condition timed out');}
async function launch(){
  if(process.env.CHROMIUM_PATH) return chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
  try {return await chromium.launch({args:['--no-sandbox']});}
  catch(e) {const sp=(await import('@sparticuz/chromium')).default;return chromium.launch({executablePath:await sp.executablePath(),args:['--no-sandbox','--disable-dev-shm-usage','--disable-features=WebRtcHideLocalIpsWithMdns']});}
}
async function client(host,agentId){
  const p=spawn(process.execPath,['src/agent-client.js',host.mcpUrl,host.tokens[agentId],agentId],{stdio:['ignore','pipe','pipe'],env:{...process.env,MOB_FIXTURE_REPO:host.fixtureRepo}});let out='',err='';p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>err+=b);const [code]=await once(p,'close');assert.equal(code,0,err+out);return out;
}
test(`two local browser replicas via ${process.env.TEST_WEBRTC==='1'?'direct WebRTC':'local bridge'} edit shared references, recover and receive independent agent results`, {timeout:120_000}, async()=>{
  const host=await startHost(); const browser=await launch();
  try{
    const ca=await browser.newContext(),cb=await browser.newContext();
    const a=await ca.newPage(),b=await cb.newPage();
    const errors=[];a.on('pageerror',e=>errors.push(e.message));b.on('pageerror',e=>errors.push(e.message));
    await Promise.all([a.goto(host.url),b.goto(host.url)]);
    const title=(p,v='view-brief')=>p.locator(`[data-object="object-brief"][data-field="title"][data-view="${v}"]`);
    const desc=p=>p.locator('[data-object="object-brief"][data-field="description"]');
    await title(a).waitFor();await title(b).waitFor();
    await title(a).fill('Collaborative requirements');await title(a).press('Tab');
    assert.equal(await title(a,'worklist').inputValue(),'Collaborative requirements');
    await a.getByText('Saved locally', { exact: true }).waitFor();await a.reload();await title(a).waitFor();assert.equal(await title(a).inputValue(),'Collaborative requirements');
    async function pair(){
      if(process.env.TEST_WEBRTC!=='1'){
        for(const p of [a,b]){await p.fill('#bridge-token',host.bridgeToken);await p.click('#bridge-connect');}
        await until(async()=>await a.locator('#bridge-status').textContent()==='Bridge connected'&&await b.locator('#bridge-status').textContent()==='Bridge connected');
        return;
      }
      await a.click('#offer');await until(async()=>!!await a.locator('#outgoing').inputValue());
      await b.fill('#incoming',await a.locator('#outgoing').inputValue());await b.click('#answer');await until(async()=>!!await b.locator('#outgoing').inputValue());
      await a.fill('#incoming',await b.locator('#outgoing').inputValue());await a.click('#accept');
      await until(async()=>await a.locator('#peer-status').textContent()==='Connected'&&await b.locator('#peer-status').textContent()==='Connected',20000);
    }
    await pair();await until(async()=>await title(b).inputValue()==='Collaborative requirements');
    await a.click('#disconnect');await b.click('#disconnect');await a.click('#bridge-stop');await b.click('#bridge-stop');
    await title(a).fill('Offline title');await title(a).press('Tab');
    await desc(b).fill('Offline description');await desc(b).press('Tab');
    await pair();await until(async()=>await title(b).inputValue()==='Offline title'&&await desc(a).inputValue()==='Offline description');
    if (process.env.TEST_WEBRTC === '1') {
      await a.click('#disconnect'); await b.click('#disconnect');
      for (const [page, value] of [[a, 'Alpha edit'], [b, 'Beta edit']]) {
        await title(page).fill(value);
        await title(page).press('Tab');
      }
      await pair();
      await until(async () => await title(a).inputValue() === await title(b).inputValue());
      const winner = await title(a).inputValue();
      assert.ok(['Alpha edit', 'Beta edit'].includes(winner));
      for (const page of [a, b]) {
        await page.getByText('Saved locally', { exact: true }).waitFor();
        await page.reload();
        await title(page).waitFor();
        assert.equal(await title(page).inputValue(), winner);
        assert.equal(await desc(page).inputValue(), 'Offline description');
      }
      await pair();
    }
    await a.fill('#bridge-token',host.bridgeToken);await a.click('#bridge-connect');await until(async()=>await a.locator('#bridge-status').textContent()==='Bridge connected');
    await a.selectOption('#assign-agent','agent-alpha');await a.selectOption('#assign-object','object-brief');await a.fill('#objective','Validate requirement');await a.click('#assign');
    await b.selectOption('#assign-agent','agent-beta');await b.selectOption('#assign-object','object-board');await b.fill('#objective','Validate board');await b.click('#assign');
    await until(()=>host.room.snapshot().invocations.length===2);
    const runs=Promise.all([client(host,'agent-alpha'),client(host,'agent-beta')]);
    await title(a).fill('While agents work');await title(a).press('Tab');
    await runs;
    await until(async()=>await b.locator('#runs .artifact-summary').count()===2);
    await until(async () => await title(b).inputValue() === 'While agents work'
      && await b.locator('#generated .panel').count() === 2);
    assert.equal(host.room.snapshot().artifacts.length,2);
    assert.ok(host.room.snapshot().artifacts.every(a=>a.diff.includes('diff --git')&&a.testReport.exitCode===0));
    await until(async()=>await a.locator('#generated .panel').count()>=1);
    await a.click('#bridge-stop');await b.click('#bridge-stop');await a.click('#disconnect');await b.click('#disconnect');
    await a.getByText('Saved locally', { exact: true }).waitFor();await a.reload();await title(a).waitFor();assert.equal(await title(a).inputValue(),'While agents work');assert.equal(await a.locator('#runs .artifact-summary').count(),2);assert.ok(await a.locator('#generated .panel').count()>=1);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();await host.close();}
});
