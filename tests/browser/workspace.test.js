import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startHost } from '../../src/host.js';
import { startWorkspace } from '../../src/workspace-host.js';
import { startWorkspaceIdp } from '../fixtures/workspace-idp.js';

test('Local opens without sign-in and Workspace signs in on a separate hostname', {timeout:60000}, async t => {
  const idp = await startWorkspaceIdp();
  t.after(() => idp.close());
  const workspace = await startWorkspace({...idp,database:':memory:',port:0,testLoopback:true});
  t.after(() => workspace.close());
  const local = await startHost({workspaceUrl:workspace.url});
  t.after(() => local.close());
  const browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || await (await import('@sparticuz/chromium')).default.executablePath(),
    args:['--no-sandbox'],
  });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  const localUrl = local.url.replace('127.0.0.1','localhost');
  const identityRequests = [];
  page.on('request', req => {
    if (req.url().startsWith(idp.issuer) || req.url().startsWith(workspace.url)) identityRequests.push(req.url());
  });
  idp.setFault('outage');
  await page.goto(localUrl);
  await page.fill('[data-nb-text]','Local-only working note');
  assert.deepEqual(identityRequests,[]);
  idp.setFault(null);
  await page.getByRole('link',{name:'Workspace'}).click();
  const login = page.waitForResponse(response => new URL(response.url()).pathname === '/auth/login');
  await page.getByRole('button',{name:'Sign in with your identity provider'}).click();
  const loginResponse = await login;
  assert.equal(loginResponse.status(),303);
  await page.getByText('Alex Example',{exact:true}).waitFor();
  const snapshot = await (await page.request.get(workspace.url + '/api/session')).json();
  assert.equal(snapshot.account.name,'Alex Example');
  assert.deepEqual(snapshot.memberships,[]);
  await page.getByLabel('Workspace name').fill('Design lab');
  await page.getByRole('button',{name:'Create workspace'}).click();
  await page.getByText('Design lab · owner',{exact:true}).waitFor();
  assert.equal((await context.cookies(localUrl)).length,0);
  const cookie = (await context.cookies(workspace.url)).find(item => item.name === 'mob-test-session');
  assert.ok(cookie?.httpOnly);
  await page.getByRole('button',{name:'Sign out'}).click();
  await page.getByRole('button',{name:'Sign in with your identity provider'}).waitFor();
});
