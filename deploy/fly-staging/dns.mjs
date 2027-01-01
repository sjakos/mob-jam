#!/usr/bin/env node
// Plan by default. Use an authenticated CF_CLI or CLOUDFLARE_API_TOKEN and CLOUDFLARE_ZONE_ID.
// FLY_CNAME_TARGET and FLY_OWNERSHIP_VALUE. Use --apply to create missing records.
// Values for the Fly variables come from `fly certs setup staging.mobmode.dev`.

import { execFileSync } from 'node:child_process';
import { isIP } from 'node:net';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && !['--apply','--check-zone','--apply-web-aliases'].includes(args[0]))) {
  console.error('Usage: node deploy/fly-staging/dns.mjs [--apply|--check-zone|--apply-web-aliases]');
  process.exit(1);
}
const apply = args[0] === '--apply';
const checkZone = args[0] === '--check-zone';
const token = process.env.CLOUDFLARE_API_TOKEN;
const cf = process.env.CF_CLI;
let zoneId = process.env.CLOUDFLARE_ZONE_ID;
const target = (process.env.FLY_CNAME_TARGET ?? '').toLowerCase().replace(/\.$/, '');
const ownership = process.env.FLY_OWNERSHIP_VALUE;
const zoneName = 'mobmode.dev';

class SafeError extends Error {}
function requireValue(condition, message) {
  if (!condition) throw new SafeError(message);
}

function cloudflareCli(args) {
  try {
    const result = JSON.parse(execFileSync(cf,args,{stdio:['ignore','pipe','pipe'],timeout:20000}));
    requireValue(result && result.success !== false && !result.error,'Cloudflare CLI returned an error.');
    return result.result === undefined ? {result} : result;
  } catch {
    throw new SafeError('Cloudflare CLI request failed. Check its authorization and zone access.');
  }
}

async function request(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new SafeError(`Cloudflare ${method} request failed (network or timeout); inspect records before retrying.`);
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new SafeError(`Cloudflare ${method} returned an invalid response (HTTP ${response.status}); inspect records before retrying.`);
  }
  if (!response.ok || !data.success) {
    throw new SafeError(`Cloudflare ${method} failed (HTTP ${response.status}); inspect records before retrying.`);
  }
  return data;
}

async function recordsAt(name) {
  const records = [];
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ name, per_page: '100', page: String(page) });
    const data = token ? await request(`/zones/${zoneId}/dns_records?${query}`) :
      cloudflareCli(['dns','records','list','--zone',zoneId,'--name',name,'--page',String(page),'--per-page','100']);
    requireValue(Array.isArray(data.result), 'Invalid Cloudflare DNS response.');
    records.push(...data.result.filter(record => record.name.toLowerCase() === name));
    if (page >= (data.result_info?.total_pages ?? 1)) return records;
    requireValue(page < 1000, 'Too many DNS record pages.');
  }
}

async function applyWebAliases() {
  const {ipv4,ipv6,wwwTarget,apexOwnership,wwwOwnership} = JSON.parse(process.env.FLY_WEB_ALIAS_DNS ?? '{}');
  requireValue(isIP(ipv4) === 4 && isIP(ipv6) === 6 &&
    typeof wwwTarget === 'string' && /^[a-z0-9.-]+\.fly\.dev$/.test(wwwTarget) &&
    [apexOwnership,wwwOwnership].every(value => typeof value === 'string' && /^[a-zA-Z0-9_=-]+$/.test(value)),
  'Set the web-alias DNS values returned by Fly.');
  const www = 'www.' + zoneName;
  const desired = [
    {name:zoneName,type:'A',content:ipv4,proxied:false,ttl:300,parking:'162.255.119.197'},
    {name:zoneName,type:'AAAA',content:ipv6,proxied:false,ttl:300},
    {name:www,type:'CNAME',content:wwwTarget,proxied:false,ttl:300,parking:'parkingpage.namecheap.com'},
    {name:'_fly-ownership.' + zoneName,type:'TXT',content:apexOwnership,ttl:300},
    {name:'_fly-ownership.' + www,type:'TXT',content:wwwOwnership,ttl:300},
  ];
  const batch = {patches:[],posts:[]};
  for (const {parking,...record} of desired) {
    const existing = (await recordsAt(record.name)).filter(item => item.type === record.type ||
      (['A','AAAA','CNAME'].includes(item.type) && (item.type === 'CNAME' || record.type === 'CNAME')));
    requireValue(existing.length <= 1, 'Conflicting DNS records at ' + record.name);
    const [entry] = existing;
    if (!entry) {
      batch.posts.push(record);
      continue;
    }
    requireValue(entry.type === record.type && !entry.proxied, 'Conflicting DNS record at ' + record.name);
    const content = entry.content.replace(/^"|"$/g,'').replace(/\.$/,'');
    if (content === record.content) continue;
    requireValue(parking && content === parking, 'Unexpected DNS target at ' + record.name);
    batch.patches.push({id:entry.id,...record});
  }
  if (batch.patches.length || batch.posts.length) {
    if (token) await request(`/zones/${zoneId}/dns_records/batch`,'POST',batch);
    else cloudflareCli(['dns','records','bulk-apply','--zone',zoneId,'--body',JSON.stringify(batch)]);
  }
  console.log('Root and www DNS point to Fly.');
}

async function main() {
  requireValue(token || cf, 'Set CF_CLI or a scoped CLOUDFLARE_API_TOKEN.');
  requireValue((zoneId && /^[a-f0-9]{32}$/i.test(zoneId)) || (!token && !zoneId),
    'Set a valid CLOUDFLARE_ZONE_ID when using an API token.');
  const zone = token ? (await request(`/zones/${zoneId}`)).result :
    cloudflareCli(['zones','get','--zone',zoneId || zoneName]).result;
  requireValue(zone?.id && (!zoneId || zone.id.toLowerCase() === zoneId.toLowerCase()) &&
    zone?.name?.toLowerCase() === zoneName && zone?.status === 'active', 'Expected the active mobmode.dev zone.');
  zoneId = zone.id;
  if (checkZone) {
    console.log('Cloudflare zone is active.');
    return;
  }
  if (args[0] === '--apply-web-aliases') return applyWebAliases();
  requireValue(target.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+fly\.dev$/.test(target), 'FLY_CNAME_TARGET must be a hostname below fly.dev.');
  requireValue(ownership && ownership.trim() === ownership && !/[\r\n\x00]/.test(ownership), 'Set FLY_OWNERSHIP_VALUE to the exact Fly TXT value.');

  const desired = [
    { type: 'CNAME', name: 'staging.mobmode.dev', content: target, proxied: false, ttl: 1 },
    { type: 'TXT', name: '_fly-ownership.staging.mobmode.dev', content: ownership, ttl: 1 },
  ];
  const missing = [];
  for (const record of desired) {
    const existing = await recordsAt(record.name);
    if (existing.length === 0) {
      missing.push(record);
      continue;
    }
    const match = existing.length === 1 && existing[0].type === record.type &&
      (record.type === 'CNAME'
        ? existing[0].content.toLowerCase().replace(/\.$/, '') === record.content && existing[0].proxied === false
        : existing[0].content === record.content || existing[0].content === `"${record.content}"`);
    requireValue(match, `Conflicting DNS record at ${record.name}; no changes made.`);
    console.log(`Unchanged ${record.type} ${record.name}`);
  }
  for (const record of missing) {
    console.log(`${apply ? 'Create' : 'Would create'} ${record.type} ${record.name}`);
    if (apply && token) await request(`/zones/${zoneId}/dns_records`, 'POST', record);
    if (apply && !token) cloudflareCli(['dns','records','create','--zone',zoneId,'--body',JSON.stringify(record)]);
  }
}

main().catch(error => {
  console.error(error instanceof SafeError ? error.message : 'Unexpected DNS reconciliation error; inspect records before retrying.');
  process.exitCode = 1;
});
