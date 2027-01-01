import { WorkspaceStore } from './workspace-store.js'

const [command,id,...extra] = process.argv.slice(2)
const database = process.env.MOB_WORKSPACE_DB
if (!database || extra.length || (command === 'list' ? id : !['approve','revoke'].includes(command) || !id)) {
  console.error('Set MOB_WORKSPACE_DB and run workspace-waitlist.js list | approve <id> | revoke <id>')
  process.exitCode = 1
} else {
  const store = new WorkspaceStore(database)
  try {
    if (command === 'list') {
      console.table(store.listWaitlist())
    } else if (!store.reviewWorkspaceAccess(id,command === 'approve' ? 'approved' : 'revoked')) {
      console.error('Waitlist request was not found')
      process.exitCode = 1
    } else {
      console.log(command === 'approve' ? 'Workspace access approved' : 'Workspace access revoked')
    }
  } finally {
    store.close()
  }
}
