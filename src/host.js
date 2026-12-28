import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import * as Y from 'yjs';
import { createRoom, seedRoom, FIXTURE_IDS } from './room.js';
import { createFixtureRepo } from './fixture-repo.js';
import { startMcpServer } from './mcp-server.js';

const secret = () => randomBytes(24).toString('base64url');
const allowedHost = host => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host || '');
const allowedOrigin = (origin, host) => !origin || origin === 'http://' + host;
function equal(a,b) { const x=Buffer.from(a||''), y=Buffer.from(b); return x.length===y.length && timingSafeEqual(x,y); }
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'};
const respond = (res,code,data) => {res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};

export async function startHost({ port=0, mcpPort=0, bridgeToken=secret(), tokens={[FIXTURE_IDS.alpha]:secret(),[FIXTURE_IDS.beta]:secret()}, directory=resolve('dist') }={}) {
  const room = seedRoom(createRoom());
  const fixture = await createFixtureRepo();
  const mcp = await startMcpServer(room,{port:mcpPort,tokens});
  const server = createServer(async (req,res) => {
    if(!allowedHost(req.headers.host) || !allowedOrigin(req.headers.origin,req.headers.host)) return respond(res,403,{error:'Host/origin refused'});
    try {
      if(req.url === '/sync' && req.method === 'POST'){
        const token = /^Bearer (.+)$/.exec(req.headers.authorization||'')?.[1];
        if (!equal(token,bridgeToken)) return respond(res,401,{error:'Invalid bridge token'});
        const buffers=[];let size=0;
        for await(const chunk of req) {size+=chunk.length;if(size>2_000_000){respond(res,413,{error:'Update too large'});return;}buffers.push(chunk);}
        const data=JSON.parse(Buffer.concat(buffers).toString());
        if(typeof data.update!=='string'||typeof data.vector!=='string') return respond(res,400,{error:'Invalid sync message'});
        Y.applyUpdate(room.doc,Buffer.from(data.update,'base64'),'local-bridge');
        return respond(res,200,{update:Buffer.from(Y.encodeStateAsUpdate(room.doc,Buffer.from(data.vector,'base64'))).toString('base64')});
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
  return {room,url,mcpUrl:mcp.url,bridgeToken,tokens,fixtureRepo:fixture.path,async close(){server.closeAllConnections();await Promise.all([new Promise(ok=>server.close(ok)),mcp.close()]);room.doc.destroy();await fixture.cleanup();}};
}

if(process.argv[1] && resolve(process.argv[1])===new URL(import.meta.url).pathname){
  const host=await startHost({port:Number(process.env.PORT||5173),mcpPort:Number(process.env.MCP_PORT||0)});
  console.log(JSON.stringify({url:host.url,mcpUrl:host.mcpUrl,bridgeToken:host.bridgeToken,agentTokens:host.tokens,fixtureRepo:host.fixtureRepo},null,2));
  const stop=async()=>{await host.close();process.exit(0);};process.on('SIGINT',stop);process.on('SIGTERM',stop);
}
