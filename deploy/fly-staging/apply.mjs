import { execFileSync, spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const app = 'mobmode-staging'
const hostname = 'staging.mobmode.dev'
const config = 'fly.staging.toml'
const root = resolve(import.meta.dirname, '../..')
const fly = process.env.FLYCTL || 'fly'
const organization = process.env.FLY_ORG
const apply = process.argv[2] === '--apply'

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

try {
  requireValue(process.argv.length === (apply ? 3 : 2), 'Usage: node deploy/fly-staging/apply.mjs [--apply]')
  requireValue(organization, 'Set FLY_ORG to the dedicated staging organization.')
  checkPrepaid()
  const apps = readFly('apps','list','--org',organization)
  requireValue(Array.isArray(apps) && apps.every(entry => (entry.Name ?? entry.name) === app),
    'Use a dedicated Fly organization for this budget.')
  if (apps.length) checkInventory()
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
  if (!certificates.some(cert => (cert.hostname ?? cert.Hostname) === hostname)) {
    run(fly, ['certs','add',hostname,'--app',app])
  }
  const {dns_options:dns} = readFly('certs','setup',hostname,'--app',app)
  const routing = dns?.routing_options?.find(option => option.kind === 'cname')?.records
    ?.find(record => record.type === 'CNAME' && record.name === hostname)
  const ownership = dns?.additional_records
    ?.find(record => record.type === 'TXT' && record.name === '_fly-ownership.' + hostname)
  requireValue(routing?.value && ownership?.value, 'Fly did not return the expected DNS records.')
  run(process.execPath, ['deploy/fly-staging/dns.mjs','--apply'], {env:{
    ...process.env, FLY_CNAME_TARGET:routing.value, FLY_OWNERSHIP_VALUE:ownership.value,
  }})
  await verifyPublic()
  console.log('Public HTTPS and the registered WorkOS authorization redirect are verified.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
