const canonical = 'https://mobmode.dev/auth/callback'
const previous = 'https://staging.mobmode.dev/auth/callback'
const [action,...extra] = process.argv.slice(2)
const { WORKOS_API_KEY: apiKey, MOB_WORKOS_CONNECT_APP_ID: appId, MOB_OIDC_CLIENT_ID: clientId } = process.env

async function request(url, method, data) {
  const response = await fetch(url, {
    method, redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{ Authorization:'Bearer ' + apiKey, 'Content-Type':'application/json' },
    body:data && JSON.stringify(data),
  })
  if (!response.ok) throw new Error('WorkOS Connect ' + method + ' returned HTTP ' + response.status)
  return response.json()
}

try {
  if (extra.length || !['--register','--retire-staging'].includes(action) || !apiKey || !appId || !clientId)
    throw new Error('Set WORKOS_API_KEY, MOB_WORKOS_CONNECT_APP_ID and MOB_OIDC_CLIENT_ID, then pass --register or --retire-staging.')
  const url = 'https://api.workos.com/connect/applications/' + encodeURIComponent(appId)
  const app = await request(url,'GET')
  if (app.client_id !== clientId || app.application_type !== 'oauth' || !Array.isArray(app.redirect_uris) ||
      app.redirect_uris.some(item => typeof item.uri !== 'string'))
    throw new Error('WorkOS Connect application does not match the configured OAuth client.')
  const retiring = action === '--retire-staging'
  if (retiring && !app.redirect_uris.some(item => item.uri === canonical))
    throw new Error('Register the primary callback before retiring the staging callback.')
  const redirectUris = app.redirect_uris
    .filter(item => item.uri !== canonical && !(retiring && item.uri === previous))
    .map(({uri}) => ({uri,default:false}))
  redirectUris.push({uri:canonical,default:true})
  await request(url,'PUT',{redirect_uris:redirectUris})
  const verified = await request(url,'GET')
  if (verified.client_id !== clientId || !verified.redirect_uris.some(item => item.uri === canonical && item.default) ||
      (retiring && verified.redirect_uris.some(item => item.uri === previous)) ||
      redirectUris.some(item => !verified.redirect_uris.some(actual => actual.uri === item.uri)))
    throw new Error('WorkOS did not return the expected callback registration.')
  console.log(retiring ? 'Retired the staging callback. The primary callback remains registered.' :
    'Registered the primary WorkOS callback for mobmode.dev.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
