import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import * as Y from 'yjs';
import { createRoom, seedRoom, FIXTURE_IDS } from './room.js';
import { createFixtureRepo } from './fixture-repo.js';
import { startMcpServer } from './mcp-server.js';
import { facilitator } from './facilitator.js';
import { createLiveSession } from './live-session.js';
import { createWorkspaceAgentClient } from './workspace-agent-client.js';
import { workspaceDestination } from './local-identity.js';
import { createBeadsPreview } from './beads-preview.js';
import { createBeadsConnector, promotionIdentity } from './beads-connector.js';

const secret = () => randomBytes(24).toString('base64url');
const allowedHost = host => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '');
const allowedOrigin = (origin, host) => !origin || origin === 'http://' + host;
function equal(a,b) { const x=Buffer.from(a||''), y=Buffer.from(b); return x.length===y.length && timingSafeEqual(x,y); }
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'};
const respond = (res,code,data) => {res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};

// One local gateway serves one participant and one room for its entire lifetime.
export function groupConfig({ url, room, identity }) {
  const valid = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
  if (!valid(room) || !valid(identity)) throw Error('Provide a room and identity using 1–64 letters, numbers, underscores or hyphens');
  let endpoint;
  try { endpoint = new URL(url); } catch { throw Error('Invalid LiveKit endpoint'); }
  const local = ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname);
  if (!(endpoint.protocol === 'wss:' || (local && endpoint.protocol === 'ws:')) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/')
    throw Error('Use a bare wss:// LiveKit endpoint or ws:// on loopback');
  return {url:endpoint.origin,room,identity};
}

export async function startHost({ live=false, group=null, beadsProject=null, workspaceUrl=null, enableWorkspaceAgent=false, workspaceTestLoopback=false, port=0, mcpPort=0, bridgeToken=secret(), tokens={[FIXTURE_IDS.alpha]:secret(),[FIXTURE_IDS.beta]:secret()}, directory=resolve('dist') }={}) {
  if (group) group = groupConfig(group);
  const room = seedRoom(createRoom());
  const connector = beadsProject && createBeadsConnector(beadsProject);
  const promotion = connector && createBeadsPreview({
    project:beadsProject, room, lookupDependency:id => connector.lookupDependency(id),
  });
  const scope = group ? JSON.stringify([group.url, group.room, group.identity]) : undefined;
  const fixture = group ? null : await createFixtureRepo();
  const mcp = !group && await startMcpServer(room,{port:mcpPort,tokens});
  const assistant = live && facilitator(room, live.execute, live.research, group?.identity);
  const workspaceAgent = enableWorkspaceAgent && assistant && createWorkspaceAgentClient({
    workspaceUrl,testLoopback:workspaceTestLoopback,
    run:({action,worker,signal}) => assistant.privateAnswer({
      question:JSON.stringify(action), agent:worker === 'hermes' ? FIXTURE_IDS.alpha : FIXTURE_IDS.beta,
    },{signal,objective:'Review the approved Workspace action. Return findings to the participant.'}),
  });
  const uploads = new Map();
  const syncEpoch = secret();
  let syncRevision = 0;
  room.doc.on('update', () => { syncRevision++; });
  const server = createServer(async (req,res) => {
    if(!allowedHost(req.headers.host) || !allowedOrigin(req.headers.origin,req.headers.host)) return respond(res,403,{error:'Host/origin refused'});
    try {
      if (req.url === '/live/status' && req.method === 'GET') {
        const destination = workspaceDestination(workspaceUrl, 'http://' + req.headers.host);
        return respond(res, 200, { enabled: !!assistant, configured: !!live.apiKey, ...(promotion ? {beadsPromotion:true} : {}),
          ...(destination ? {workspaceUrl:destination} : {}), ...(workspaceAgent ? {workspaceAgent:true} : {}), ...(group ? {group} : {}) });
      }
      const isBeadsRequest = ['/beads/preview','/beads/promote','/beads/cancel'].includes(req.url);
      const agentRoute = /^\/api\/workspace-agent\/(claim|approve|cancel)$/.exec(req.url);
      if (req.method === 'POST' && (agentRoute || isBeadsRequest || ['/sync', '/live', '/live/approve', '/notes/ask', '/private/ask'].includes(req.url))) {
        const token = /^Bearer (.+)$/.exec(req.headers.authorization||'')?.[1];
        if (!equal(token,bridgeToken)) return respond(res,401,{error:'Invalid bridge token'});
        if (req.headers['x-mob-room'] !== scope) return respond(res,403,{error:'Room changed. Reload the app.'});
        const buffers=[];let size=0;
        for await(const chunk of req) {size+=chunk.length;if(size>(agentRoute ? 4096 : isBeadsRequest ? 48_000 : 2_000_000)){respond(res,413,{error:'Update too large'});return;}buffers.push(chunk);}
        if (agentRoute) {
          if (!workspaceAgent) return respond(res,404,{error:'Workspace agent review unavailable'});
          const input = JSON.parse(Buffer.concat(buffers).toString());
          try {
            const action = agentRoute[1];
            const result = action === 'claim' ? await workspaceAgent.claim(input.code) :
              action === 'approve' ? await workspaceAgent.approve(input.reviewId,input.worker) :
                await workspaceAgent.cancel(input.reviewId);
            return respond(res,200,result);
          } catch { return respond(res,409,{error:'Workspace review expired, changed, or was cancelled'}); }
        }
        if (isBeadsRequest) {
          if (!promotion) return respond(res,404,{error:'Beads promotion is disabled on this host.'});
          const input = JSON.parse(Buffer.concat(buffers).toString());
          if (req.url !== '/beads/preview' &&
              (!input || typeof input.previewId !== 'string' || Object.keys(input).length !== 1))
            return respond(res,400,{error:'Provide only the reviewed preview ID.'});
          try {
            if (req.url === '/beads/cancel') {
              promotion.cancel(input.previewId);
              return respond(res,200,{cancelled:true});
            }
            if (req.url === '/beads/preview') {
              await connector.check();
              const reviewed = await promotion.preview(input);
              return respond(res,200,{ ...reviewed, ...promotionIdentity(beadsProject.prefix, reviewed) });
            }
            const reviewed = await promotion.consume(input.previewId);
            return respond(res,200,await connector.promote(reviewed, () => promotion.assertCurrent(reviewed)));
          } catch (error) {
            return respond(res,409,{error:error.message});
          }
        }
        if (req.url !== '/sync') {
          if (!assistant) return respond(res, 404, { error: 'Facilitator disabled' });
          if (size > 128000) return respond(res, 413, { error: 'Too large' });
          const body = Buffer.concat(buffers).toString();
          if (req.url === '/private/ask') {
            try { return respond(res, 200, await assistant.privateAnswer(JSON.parse(body))); }
            catch { return respond(res, 502, { error: 'Private worker failed' }); }
          }
          if (req.url === '/notes/ask') {
            try { return respond(res, 201, assistant.ask(JSON.parse(body))); }
            catch { return respond(res, 409, { error: 'Check selection and allow notes to sync.' }); }
          }
          if (req.url === '/live/approve') {
            try { return respond(res, 201, assistant.approve(JSON.parse(body))); }
            catch { return respond(res, 400, { error: 'Invalid or duplicate proposal' }); }
          }
          if (!live.apiKey) return respond(res, 503, { error: 'Missing OPENAI_API_KEY' });
          try {
            const answer = await (live.connect ?? createLiveSession)(body, live.apiKey);
            res.writeHead(200, { 'Content-Type': 'application/sdp', 'Cache-Control': 'no-store' });
            return res.end(answer);
          } catch { return respond(res, 502, { error: 'Live connection failed' }); }
        }
        const data=JSON.parse(Buffer.concat(buffers).toString());
        // Chunk assembly is restricted to authenticated bridge clients.
        if (data.chunk !== undefined) {
          const now = Date.now();
          for (const [key, entry] of uploads) if (now - entry.time > 60_000) uploads.delete(key);
          if (typeof data.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(data.id) ||
              typeof data.chunk !== 'string' || !Number.isSafeInteger(data.index) ||
              typeof data.final !== 'boolean') return respond(res,400,{error:'Invalid chunk'});
          let entry = uploads.get(data.id);
          if (!entry && data.index === 0 && uploads.size < 16) {
            entry = {parts:[], size:0, time:now};
            uploads.set(data.id,entry);
          }
          if (!entry || data.index !== entry.parts.length) return respond(res,409,{error:'Invalid chunk order'});
          const part = Buffer.from(data.chunk,'base64');
          entry.size += part.length;
          entry.time = now;
          if (entry.size > 128_000_000) { uploads.delete(data.id); return respond(res,413,{error:'Update too large'}); }
          entry.parts.push(part);
          if (data.final) {
            uploads.delete(data.id);
            Y.applyUpdate(room.doc,Buffer.concat(entry.parts),'local-bridge');
          }
          return respond(res,200,{ok:true});
        }
        if (data.push === true && typeof data.update === 'string') {
          Y.applyUpdate(room.doc,Buffer.from(data.update,'base64'),'local-bridge');
          return respond(res,200,{ok:true});
        }
        if (typeof data.vector !== 'string' || (data.update !== undefined && typeof data.update !== 'string'))
          return respond(res,400,{error:'Invalid sync message'});
        if (data.update !== undefined) Y.applyUpdate(room.doc,Buffer.from(data.update,'base64'),'local-bridge');
        return respond(res,200,{
          revision:syncEpoch + ':' + syncRevision,
          vector:Buffer.from(Y.encodeStateVector(room.doc)).toString('base64'),
          update:data.revision === syncEpoch + ':' + syncRevision && data.update === undefined ? null : Buffer.from(Y.encodeStateAsUpdate(room.doc,Buffer.from(data.vector,'base64'))).toString('base64')
        });
      }
      if(req.method!=='GET') return respond(res,405,{error:'Method not allowed'});
      const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      const filename=resolve(directory,'.'+(pathname==='/'?'/index.html':pathname));
      if(!filename.startsWith(directory+sep)) return respond(res,403,{error:'Path refused'});
      const file=await readFile(filename);
      res.writeHead(200,{'Content-Type':types[extname(filename)]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(file);
    } catch(e) {if(!res.headersSent) respond(res,e.code==='ENOENT'?404:400,{error:e.code==='ENOENT'?'Build not found. Run npm run build first.':'Invalid request'});}
  });
  await new Promise((ok,fail)=>{server.once('error',fail); server.listen(port,'127.0.0.1',ok);});
  const url='http://127.0.0.1:'+server.address().port;
  return {room,url,mcpUrl:mcp?.url,bridgeToken,tokens,fixtureRepo:fixture?.path,async close(){server.closeAllConnections();await Promise.all([workspaceAgent && workspaceAgent.close(),assistant && assistant.close(),new Promise(ok=>server.close(ok)),mcp && mcp.close()]);room.doc.destroy();await fixture?.cleanup();}};
}

if(process.argv[1] && resolve(process.argv[1])===new URL(import.meta.url).pathname){
  const live = process.argv.includes('--facilitator') && { apiKey: process.env.OPENAI_API_KEY };
  const index = process.argv.indexOf('--group');
  const [url, room, identity] = process.argv.slice(index+1);
  const group = index === -1 ? null : {url, room, identity};
  const beadsProject = process.env.MOB_BEADS_PROJECT ? {
    root:process.env.MOB_BEADS_PROJECT,
    prefix:process.env.MOB_BEADS_PREFIX,
    name:process.env.MOB_BEADS_NAME || process.env.MOB_BEADS_PREFIX,
    visibility:process.env.MOB_BEADS_VISIBILITY || 'unknown',
  } : null;
  const host=await startHost({live,group,beadsProject,workspaceUrl:process.env.MOB_WORKSPACE_URL,enableWorkspaceAgent:process.env.MOB_WORKSPACE_AGENT === '1',workspaceTestLoopback:process.env.MOB_WORKSPACE_TEST_LOOPBACK === '1',port:Number(process.env.PORT||5173),mcpPort:Number(process.env.MCP_PORT||0)});
  console.log(JSON.stringify({url:host.url,mcpUrl:host.mcpUrl,bridgeToken:host.bridgeToken,agentTokens:live ? undefined : host.tokens,fixtureRepo:host.fixtureRepo},null,2));
  const stop=async()=>{await host.close();process.exit(0);};process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
