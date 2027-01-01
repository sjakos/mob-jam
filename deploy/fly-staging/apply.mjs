import { execFileSync, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const app = 'mobmode-staging'
const hostname = 'mobmode.dev'
const stagingAlias = 'staging.mobmode.dev'
const config = 'fly.staging.toml'
const root = resolve(import.meta.dirname, '../..')
const fly = process.env.FLYCTL || 'fly'
const organization = process.env.FLY_ORG
const apply = process.argv[2] === '--apply'
const applyAliases = process.argv[2] === '--apply-web-aliases'

function requireValue(condition, message) {
  if (!condition) throw new Error(message)
}

function readFly(...args) {
  try {
    return JSON.parse(execFileSync(fly, [...args, '--json'], {cwd:root, stdio:['ignore','pipe','pipe']}))
  } catch {
    throw new Error('Fly failed to return JSON for ' + args.slice(0,2).join(' '))
  }
}

function run(command, args, {input, env} = {}) {
  const result = spawnSync(command, args, {
    cwd:root, input, env,
    stdio:[input === undefined ? 'inherit' : 'pipe','inherit','inherit'],
  })
  requireValue(result.status === 0, 'Command failed: ' + args.slice(0,2).join(' '))
}

function checkPrepaid() {
  const billing = readFly('billing','show','--org',organization)
  const plan = billing.plan?.toLowerCase()
  requireValue(billing.organization === organization && ['agent','agent plan'].includes(plan) &&
    billing.card_on_file === false && billing.billed_by_parent === false,
  'Deployment requires the standalone prepaid Fly Agent Plan with no card on file.')
  requireValue(Number.isInteger(billing.purchased_credit_cents) &&
    billing.purchased_credit_cents > 100 && billing.purchased_credit_cents <= 500,
  'Confirm prepaid credit above the $1 reserve and within the $5 initial budget.')
}

function checkInventory() {
  const machines = readFly('machine','list','--app',app)
  const volumes = readFly('volumes','list','--app',app)
  requireValue(Array.isArray(machines) && machines.length <= 1 && Array.isArray(volumes) && volumes.length <= 1,
    'Staging must have at most one Machine and one volume.')
  for (const volume of volumes) {
    requireValue(volume.name === 'workspace_data' && volume.region === 'iad' && volume.size_gb === 1,
      'Existing volume differs from the staging manifest.')
  }
}

async function verifyPublic() {
  const origin = 'https://' + hostname
  const issuer = new URL(process.env.MOB_OIDC_ISSUER)
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      const landing = await fetch(origin, {redirect:'manual', signal:AbortSignal.timeout(5000)})
      if (landing.status !== 200 || !(await landing.text()).includes('Request access')) throw new Error('Landing unavailable')
      const aliases = await Promise.all(['www.' + hostname,stagingAlias].map(async host => {
        const result = await fetch('https://' + host, {method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(5000)})
        return result.status === 302 && result.headers.get('location') === origin + '/'
      }))
      if (!aliases.every(Boolean)) throw new Error('Alias redirect unavailable')
      const login = await fetch(origin + '/auth/login', {
        redirect:'manual', method:'POST', headers:{Origin:origin}, signal:AbortSignal.timeout(5000),
      })
      const authorization = new URL(login.headers.get('location'))
      if (login.status === 303 && authorization.origin === issuer.origin &&
        authorization.searchParams.get('redirect_uri') === origin + '/auth/callback') return
    } catch {
      // DNS and certificate issuance may still be in progress.
    }
    await pause(5000)
  }
  throw new Error('Public HTTPS and the exact WorkOS callback are still unverified. Check DNS and fly certs check.')
}

async function configureWebAliases() {
  const apex = hostname
  const www = 'www.' + apex
  const certificates = readFly('certs','list','--app',app)
  requireValue(Array.isArray(certificates), 'Unexpected Fly certificate list.')
  for (const host of [apex,www]) {
    if (!certificates.some(cert => cert.hostname === host)) run(fly,['certs','add',host,'--app',app])
  }
  const addresses = readFly('ips','list','--app',app)
  const ipv4 = addresses.find(ip => ip.Type === 'shared_v4')?.Address
  const ipv6 = addresses.find(ip => ip.Type === 'v6')?.Address
  const apexDns = readFly('certs','setup',apex,'--app',app).dns_options
  const wwwDns = readFly('certs','setup',www,'--app',app).dns_options
  const ownership = (dns,host) => dns?.additional_records
    ?.find(record => record.type === 'TXT' && record.name === '_fly-ownership.' + host)?.value
  const wwwTarget = wwwDns?.routing_options?.find(option => option.kind === 'cname')?.records
    ?.find(record => record.type === 'CNAME' && record.name === www)?.value?.replace(/\.$/,'')
  run(process.execPath,['deploy/fly-staging/dns.mjs','--apply-web-aliases'],{env:{
    ...process.env,
    FLY_WEB_ALIAS_DNS:JSON.stringify({ipv4,ipv6,wwwTarget,apexOwnership:ownership(apexDns,apex),wwwOwnership:ownership(wwwDns,www)}),
  }})
  for (const host of [apex,www]) run(fly,['certs','check',host,'--app',app])
}

try {
  requireValue(process.argv.length === (apply || applyAliases ? 3 : 2),
    'Usage: node deploy/fly-staging/apply.mjs [--apply|--apply-web-aliases]')
  requireValue(organization, 'Set FLY_ORG to the dedicated staging organization.')
  checkPrepaid()
  const apps = readFly('apps','list','--org',organization)
  requireValue(Array.isArray(apps) && apps.every(entry => (entry.Name ?? entry.name) === app),
    'Use a dedicated Fly organization for this budget.')
  if (apps.length) checkInventory()
  if (applyAliases) {
    requireValue(apps.length, 'Deploy the Workspace app before reconciling web DNS.')
    run(process.execPath,['deploy/fly-staging/dns.mjs','--check-zone'])
    await configureWebAliases()
    process.exit(0)
  }
  if (!apply) {
    console.log('Plan: one 512 MiB Fly Machine, one 1 GB volume, shared public ingress, and TLS for ' + hostname)
    process.exit(0)
  }
  const workspaceEnv = ['MOB_OIDC_ISSUER','MOB_OIDC_CLIENT_ID','MOB_OIDC_CLIENT_SECRET']
  requireValue(workspaceEnv.every(name => process.env[name] && !/[\r\n"'\s]/.test(process.env[name])),
    'Load the WorkOS staging issuer and confidential client credentials from the secret store.')
  run(process.execPath, ['deploy/fly-staging/dns.mjs','--check-zone'])
  if (!apps.length) run(fly, ['apps','create',app,'--org',organization])
  run(fly, ['config','validate','--strict','--config',config])
  run(fly, ['secrets','import','--stage','--app',app], {
    input:workspaceEnv.map(name => name + '=' + process.env[name]).join('\n') + '\n',
  })
  run(fly, ['deploy',root,'--app',app,'--config',resolve(root,config),'--remote-only','--depot=true','--depot-scope','app',
    '--ha=false','--strategy','immediate','--yes'])
  checkInventory()
  const certificates = readFly('certs','list','--app',app)
  requireValue(Array.isArray(certificates), 'Unexpected Fly certificate list.')
  if (!certificates.some(cert => (cert.hostname ?? cert.Hostname) === stagingAlias)) {
    run(fly, ['certs','add',stagingAlias,'--app',app])
  }
  const {dns_options:dns} = readFly('certs','setup',stagingAlias,'--app',app)
  const routing = dns?.routing_options?.find(option => option.kind === 'cname')?.records
    ?.find(record => record.type === 'CNAME' && record.name === stagingAlias)
  const ownership = dns?.additional_records
    ?.find(record => record.type === 'TXT' && record.name === '_fly-ownership.' + stagingAlias)
  requireValue(routing?.value && ownership?.value, 'Fly did not return the expected DNS records.')
  run(process.execPath, ['deploy/fly-staging/dns.mjs','--apply'], {env:{
    ...process.env, FLY_CNAME_TARGET:routing.value, FLY_OWNERSHIP_VALUE:ownership.value,
  }})
  await configureWebAliases()
  await verifyPublic()
  console.log('Public HTTPS and the registered WorkOS authorization redirect are verified.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
