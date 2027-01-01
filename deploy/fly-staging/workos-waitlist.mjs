import { readFileSync } from 'node:fs'

const [command,id,...extra] = process.argv.slice(2)
const apiKey = process.env.WORKOS_API_KEY
const base = 'https://api.workos.com/user_management'

async function request(path, {method = 'GET', body} = {}) {
  const response = await fetch(base + path,{
    method, redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer ' + apiKey, 'Content-Type':'application/json'},
    body:body && JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const code = /^[a-z_]+$/.test(data?.code ?? '') ? ' (' + data.code + ')' : ''
    throw new Error('WorkOS waitlist returned HTTP ' + response.status + code)
  }
  return data
}

try {
  if (!apiKey || extra.length || !['list','add','approve','deny'].includes(command) ||
      (['approve','deny'].includes(command) ? !/^wl_user_[a-zA-Z0-9]+$/.test(id ?? '') : id))
    throw new Error('Set WORKOS_API_KEY and use list | add (email on stdin) | approve <entry-id> | deny <entry-id>.')

  if (command === 'list') {
    const {data:waitlists} = await request('/waitlists')
    if (!waitlists.length) console.log('WorkOS has returned no waitlist records.')
    for (const list of waitlists) {
      const entries = []
      let after
      do {
        const query = new URLSearchParams({limit:'100',...(after ? {after} : {})})
        const page = await request('/waitlists/' + encodeURIComponent(list.id) + '/entries?' + query)
        entries.push(...page.data.map(({id,email,state}) => ({id,email,state})))
        after = page.list_metadata?.after
      } while (after)
      console.table(entries)
    }
  } else if (command === 'add') {
    const email = readFileSync(0,'utf8').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new Error('Provide one email on stdin.')
    const entry = await request('/waitlists/default/entries',{method:'POST',body:{email,send_confirmation_email:false}})
    console.log(entry.id,entry.state)
  } else {
    const entry = await request('/waitlist_entries/' + encodeURIComponent(id) + '/' + command,{method:'POST'})
    console.log(entry.id,entry.state)
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
