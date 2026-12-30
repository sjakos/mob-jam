import { isDeepStrictEqual } from 'node:util';
import { WorkspaceDocuments } from './workspace-documents.js';
import { createWorkspaceApprovals } from './workspace-approvals.js';
import { workspaceRoomActor } from './workspace-room-api.js';

export const documentPath = /^\/api\/workspaces\/([a-f0-9-]+)\/rooms\/([a-f0-9-]+)\/document\/(read|apply|proposal)$/;
export class WorkspaceDocumentRouteError extends Error {
  constructor(status) {
    super(status === 403 ? 'Room access unavailable' : 'Document changed. Review the latest version.');
    this.status = status;
  }
}

export const claimPath = /^\/api\/agent-claims\/(claim|consume|check|release)$/;

export function createWorkspaceDocumentApi({store,rooms,now}) {
  const documents = new WorkspaceDocuments(store);
  const liveScope = scope => {
    const lease = rooms.leases.get(scope.leaseId);
    if (!lease || !rooms.valid(lease) || lease.workspaceId !== scope.workspaceId ||
        lease.roomId !== scope.roomId || lease.key !== JSON.stringify([scope.actorKind,scope.actorId])) return null;
    return scope;
  };
  const approvals = createWorkspaceApprovals({getActorScope:liveScope,now});

  function people(workspaceId,roomId) {
    return [...rooms.leases.values()].filter(lease => lease.workspaceId === workspaceId &&
      lease.roomId === roomId && rooms.valid(lease)).map(lease => {
      const [kind,subject] = JSON.parse(lease.key);
      return {kind,subject,label:lease.label};
    }).filter((person,index,all) => all.findIndex(p => p.kind === person.kind && p.subject === person.subject) === index);
  }

  function approvedAction(doc,taskId,actor) {
    const task = doc.tasks.find(item => item.id === taskId);
    if (!task || !['accepted','active','review'].includes(task.status) ||
        task.acceptedBy?.kind !== actor.kind || task.acceptedBy?.subject !== actor.subject) return null;
    const source = doc.notes.find(note => note.id === task.noteId);
    return {id:task.id,title:task.title,status:task.status,revision:task.revision ?? doc.revision,
      ...(source ? {noteId:source.id,context:source.text} : {})};
  }

  function document({url,data,...context}) {
    const [,workspaceId,roomId,operation] = url.pathname.match(documentPath);
    let actor;
    const {leaseId} = data;
    try {
      actor = workspaceRoomActor({...context,store},workspaceId,roomId);
      rooms.lease(workspaceId,roomId,leaseId,actor);
    } catch {
      throw new WorkspaceDocumentRouteError(403);
    }
    const roster = people(workspaceId,roomId);
    if (operation === 'apply') {
      const op = data.operation;
      if (op?.type === 'task.assign' && !roster.some(person =>
        person.kind === op.assignee?.kind && person.subject === op.assignee.subject))
        throw new Error('Choose a current participant');
      try { return documents.apply(workspaceId,roomId,actor,op); }
      catch (error) {
        if (error.message === 'Stale revision') throw new WorkspaceDocumentRouteError(409);
        throw error;
      }
    }
    const doc = documents.read(workspaceId,roomId,actor);
    if (operation === 'read') return {...doc,people:roster,
      actor:{kind:actor.kind,subject:actor.subject},canWrite:actor.canWrite()};
    if (!actor.canWrite()) throw new WorkspaceDocumentRouteError(403);
    if (doc.revision !== data.revision) throw new WorkspaceDocumentRouteError(409);
    const action = approvedAction(doc,data.taskId,actor);
    if (!action) throw new Error('Accept the assigned action before preparing an agent review');
    const scope = {workspaceId,roomId,leaseId,actorKind:actor.kind,actorId:actor.subject};
    const code = approvals.propose(scope,action,expected => actor.valid() && actor.canWrite() &&
      isDeepStrictEqual(expected,approvedAction(documents.read(workspaceId,roomId,actor),action.id,actor)));
    return {code,action};
  }

  function claim(path,data) {
    const [,operation] = path.match(claimPath);
    if (operation === 'claim') return approvals.claim(data.code);
    if (operation === 'consume') return approvals.consume(data.permit,data.worker);
    if (operation === 'check') return {active:approvals.check(data.permit)};
    approvals.release(data.permit);
    return {released:true};
  }

  return {document,claim};
}
