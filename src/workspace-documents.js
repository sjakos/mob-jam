import { randomUUID, createHash } from 'node:crypto'

const transitions = {
  proposed: ['dismissed'],
  accepted: ['active', 'blocked', 'parked', 'dismissed'],
  active: ['blocked', 'review', 'parked', 'dismissed'],
  blocked: ['accepted', 'active', 'parked', 'dismissed'],
  review: ['active', 'resolved', 'dismissed'],
  parked: ['proposed', 'dismissed'],
  resolved: [],
  dismissed: [],
}
const fields = {
  'note.create': ['text', 'label', 'kind', 'parentId', 'reference'],
  'task.create': ['title', 'noteId'],
  'task.assign': ['taskId', 'assignee'],
  'task.accept': ['taskId'],
  'task.transition': ['taskId', 'status', 'reason'],
}
const string = (value, max = 4096) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid value')
  return value
}
const identity = actor => ({ kind: actor.kind, subject: actor.subject, label: actor.label })
const sameIdentity = (a, b) => a && b && a.kind === b.kind && a.subject === b.subject
const digest = value => createHash('sha256').update(value).digest('hex')

// Server-only. Actors and their live authorization callbacks come from the host.
export class WorkspaceDocuments {
  constructor(store) {
    this.store = store
    this.db = store.db
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_documents (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id), room_id TEXT NOT NULL,
        revision INTEGER NOT NULL, document TEXT NOT NULL,
        PRIMARY KEY (workspace_id, room_id)
      );
      CREATE TABLE IF NOT EXISTS workspace_document_operations (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id), room_id TEXT NOT NULL,
        operation_id TEXT NOT NULL, actor_kind TEXT NOT NULL, actor_subject TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        PRIMARY KEY (workspace_id, room_id, operation_id)
      );
      CREATE TABLE IF NOT EXISTS workspace_agent_results (
        workspace_id TEXT NOT NULL, room_id TEXT NOT NULL, task_id TEXT NOT NULL,
        task_revision INTEGER NOT NULL, result TEXT NOT NULL, worker TEXT NOT NULL,
        PRIMARY KEY (workspace_id, room_id, task_id, task_revision)
      );
    `)
  }

  authorize(workspaceId, roomId, actor, write = false) {
    string(workspaceId, 256); string(roomId, 256)
    if (!actor || !['member', 'guest'].includes(actor.kind)
      || typeof actor.valid !== 'function' || !actor.valid()) throw new Error('Document access denied')
    string(actor.subject, 256); string(actor.label, 256)
    if (actor.kind === 'guest' && (actor.workspaceId !== workspaceId || actor.roomId !== roomId))
      throw new Error('Document access denied')
    if (actor.kind === 'member' && !this.store.authorize(actor.subject, workspaceId, write ? 'write' : 'read'))
      throw new Error('Document access denied')
    if (write && (typeof actor.canWrite !== 'function' || !actor.canWrite())) throw new Error('Document write denied')
  }

  snapshot(workspaceId, roomId) {
    const row = this.db.prepare('SELECT revision, document FROM workspace_documents WHERE workspace_id = ? AND room_id = ?')
      .get(workspaceId, roomId)
    return row ? { revision: row.revision, ...JSON.parse(row.document) } : { revision: 0, notes: [], tasks: [] }
  }

  read(workspaceId, roomId, actor) {
    this.authorize(workspaceId, roomId, actor)
    const doc = this.snapshot(workspaceId, roomId)
    const results = this.db.prepare(`SELECT task_id, task_revision, result, worker FROM workspace_agent_results
      WHERE workspace_id = ? AND room_id = ? ORDER BY task_revision`).all(workspaceId, roomId)
    for (const row of results) {
      const task = doc.tasks.find(t => t.id === row.task_id)
      if (task) task.agentResult = { revision: row.task_revision, result: row.result, worker: row.worker }
    }
    return doc
  }

  // The gateway revalidates its live grant inside this synchronous transaction.
  submitAgentResult(workspaceId, roomId, taskId, revision, result, worker, validate) {
    string(result, 8192)
    if (!['hermes','codex'].includes(worker)) throw new Error('Invalid worker')
    return this.store.transaction(() => {
      if (!validate()) throw new Error('Grant unavailable')
      const previous = this.db.prepare(`SELECT result, worker FROM workspace_agent_results
        WHERE workspace_id = ? AND room_id = ? AND task_id = ? AND task_revision = ?`)
        .get(workspaceId, roomId, taskId, revision)
      if (previous) {
        if (previous.result !== result || previous.worker !== worker) throw new Error('Result already submitted')
      } else {
        this.db.prepare('INSERT INTO workspace_agent_results VALUES (?, ?, ?, ?, ?, ?)')
          .run(workspaceId, roomId, taskId, revision, result, worker)
      }
      return { taskId, revision, submitted: true }
    })
  }

  apply(workspaceId, roomId, actor, request) {
    return this.store.transaction(() => {
      this.authorize(workspaceId, roomId, actor, true)
      if (!request || typeof request !== 'object' || Array.isArray(request) || !Object.hasOwn(fields, request.type))
        throw new Error('Invalid operation')
      const allowed = new Set(['id', 'revision', 'type', ...fields[request.type]])
      if (Object.keys(request).some(key => !allowed.has(key))) throw new Error('Invalid operation fields')
      string(request.id, 256)
      if (!Number.isSafeInteger(request.revision) || request.revision < 0) throw new Error('Invalid revision')
      // Stable ordering makes retries independent of JSON property order.
      const fingerprint = digest(JSON.stringify(Object.fromEntries(Object.keys(request).sort().map(k => [k,
        k === 'assignee' && request[k] && typeof request[k] === 'object'
          ? Object.fromEntries(Object.keys(request[k]).sort().map(p => [p, request[k][p]])) : request[k]]))))
      const previous = this.db.prepare(`SELECT actor_kind, actor_subject, fingerprint FROM workspace_document_operations
        WHERE workspace_id = ? AND room_id = ? AND operation_id = ?`).get(workspaceId, roomId, request.id)
      if (previous) {
        if (previous.actor_kind !== actor.kind || previous.actor_subject !== actor.subject || previous.fingerprint !== fingerprint)
          throw new Error('Operation ID already used')
        return this.snapshot(workspaceId, roomId)
      }
      const doc = this.snapshot(workspaceId, roomId)
      if (doc.revision !== request.revision) throw new Error('Stale revision')
      const author = identity(actor)
      const now = this.store.now()
      const findTask = () => {
        const task = doc.tasks.find(t => t.id === string(request.taskId, 256))
        if (!task) throw new Error('Unknown task')
        return task
      }
      switch (request.type) {
        case 'note.create': {
          const note = { id: randomUUID(), text: string(request.text), author, createdAt: now }
          const parent = request.parentId === undefined ? null :
            doc.notes.find(value => value.id === string(request.parentId,256))
          if (request.parentId !== undefined && !parent) throw new Error('Unknown parent note')
          if (parent) note.parentId = parent.id
          const label = request.label === undefined ? parent?.label : request.label
          if (label !== undefined) note.label = string(label,128)
          if (request.kind !== undefined) {
            if (!['note','question','decision','evidence'].includes(request.kind)) throw new Error('Invalid note kind')
            note.kind = request.kind
          }
          if (request.reference !== undefined) {
            const reference = new URL(string(request.reference,2048))
            if (reference.protocol !== 'https:' || reference.username || reference.password)
              throw new Error('Reference must be an HTTPS URL without credentials')
            note.reference = reference.href
          }
          doc.notes.push(note)
          break
        }
        case 'task.create': {
          if (request.noteId !== undefined && !doc.notes.some(n => n.id === request.noteId)) throw new Error('Unknown note')
          doc.tasks.push({ id: randomUUID(), title: string(request.title, 512),
            ...(request.noteId === undefined ? {} : { noteId: request.noteId }),
            author, createdAt: now, revision:doc.revision + 1, status: 'proposed', assignee: null, acceptedBy: null })
          break
        }
        case 'task.assign': {
          const task = findTask(), target = request.assignee
          if (!target || typeof target !== 'object' || Array.isArray(target)
            || Object.keys(target).some(k => !['kind', 'subject'].includes(k))
            || !['member', 'guest'].includes(target.kind)) throw new Error('Invalid assignee')
          string(target.subject, 256)
          if (['resolved', 'dismissed'].includes(task.status)) throw new Error('Task is closed')
          task.assignee = { kind: target.kind, subject: target.subject }
          task.acceptedBy = null
          task.status = 'proposed'
          task.revision = doc.revision + 1
          break
        }
        case 'task.accept': {
          const task = findTask()
          if (task.status !== 'proposed' || !sameIdentity(task.assignee, author)) throw new Error('Assignee acceptance required')
          task.acceptedBy = author
          task.status = 'accepted'
          task.revision = doc.revision + 1
          break
        }
        case 'task.transition': {
          const task = findTask()
          if (!transitions[task.status]?.includes(request.status)) throw new Error('Invalid transition')
          if (['active', 'review', 'resolved'].includes(request.status) && !sameIdentity(task.acceptedBy, author))
            throw new Error('Accepted assignee required')
          if (['blocked', 'dismissed'].includes(request.status)) task.reason = string(request.reason)
          else if (request.reason !== undefined) task.reason = string(request.reason)
          task.status = request.status
          task.revision = doc.revision + 1
          break
        }
      }
      doc.revision++
      this.db.prepare(`INSERT INTO workspace_documents VALUES (?, ?, ?, ?)
        ON CONFLICT(workspace_id, room_id) DO UPDATE SET revision = excluded.revision, document = excluded.document`)
        .run(workspaceId, roomId, doc.revision, JSON.stringify({ notes: doc.notes, tasks: doc.tasks }))
      this.db.prepare('INSERT INTO workspace_document_operations VALUES (?, ?, ?, ?, ?, ?)')
        .run(workspaceId, roomId, request.id, actor.kind, actor.subject, fingerprint)
      return doc
    })
  }
}
