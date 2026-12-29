import * as Y from 'yjs';
import { createWork } from './work.js';

export const ROOM_ID = 'mob-room-demo-v1';
export const FIXTURE_IDS = Object.freeze({
  owner: 'participant-owner',
  reviewer: 'participant-reviewer',
  alpha: 'agent-alpha',
  beta: 'agent-beta',
  brief: 'object-brief',
  board: 'object-board',
});

const COLLECTIONS = ['objects', 'relations', 'views', 'participants', 'invocations', 'artifacts'];
const VIEW_KINDS = new Set(['object-card', 'work-list']);
const TERMINAL = new Set(['completed', 'failed', 'revoked']);
const OBJECT_FIELDS = new Set(['title', 'description', 'status']);

function plain(value) {
  if (value instanceof Y.Map) return Object.fromEntries([...value.entries()].map(([key, item]) => [key, plain(item)]));
  if (value instanceof Y.Array) return value.toArray().map(plain);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
  return value;
}

function record(map, id) {
  const value = map.get(id);
  return value instanceof Y.Map ? plain(value) : undefined;
}

function putRecord(map, value) {
  const item = new Y.Map();
  for (const [key, field] of Object.entries(value)) item.set(key, field);
  map.set(value.id, item);
  return plain(item);
}

function containsExecutableConfig(value) {
  if (Array.isArray(value)) return value.some(containsExecutableConfig);
  if (!value || typeof value !== 'object') return typeof value === 'function';
  return Object.entries(value).some(([key, item]) => ['source', 'script', 'html', 'javascript'].includes(key.toLowerCase()) || containsExecutableConfig(item));
}

function sameArtifact(existing, artifact, invocationId, agentId) {
  const expected = { ...artifact, id: invocationId, invocationId, agentId };
  return JSON.stringify(existing) === JSON.stringify(expected);
}

function assertString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`${label} must be a non-empty string`);
}

export function createRoom(doc = new Y.Doc({ guid: ROOM_ID })) {
  const maps = Object.fromEntries(COLLECTIONS.map(name => [name, doc.getMap(name)]));
  const listeners = new Set();
  const notify = () => {
    const value = room.snapshot();
    for (const listener of [...listeners]) listener(value);
  };
  doc.on('update', notify);

  const room = {
    doc,
    work: createWork(doc),
    snapshot() {
      return Object.fromEntries(COLLECTIONS.map(name => [name, [...maps[name].values()].map(plain)]));
    },
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('listener must be a function');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publishProposal({ id, kind, text, focusId, agents, noteId, objective, requestedBy }) {
      if (!maps.objects.has(focusId)) throw new Error('Missing focus');
      const objectId = 'proposal-' + id;
      if (maps.objects.has(objectId) || maps.views.has('card-' + id) || maps.relations.has('link-' + id))
        throw new Error('Already published');
      const tasks = agents.map(agentId => {
        const agent = record(maps.participants, agentId);
        const taskId = id + '-' + agentId;
        if (agent?.role !== 'agent' || agent.revoked || !maps.participants.has(agent.sponsorId)
            || maps.invocations.has(taskId)) throw new Error('Worker unavailable');
        return { id: taskId, agentId, sponsorId: agent.sponsorId, objectIds: [objectId],
          ...(requestedBy ? { requestedBy } : {}), ...(noteId ? { noteId } : {}), objective: objective || 'Review this ' + kind + ' and recommend a change and an acceptance test.' };
      });
      return doc.transact(() => {
        putRecord(maps.objects, { id: objectId, type: kind, title: text.split('\n')[0].slice(0, 80),
          description: text, status: 'open' });
        putRecord(maps.relations, { id: 'link-' + id, type: 'concerns', fromId: objectId, toId: focusId });
        room.createView({ id: 'card-' + id, kind: 'object-card', objectId });
        return tasks.map(task => room.assign(task));
      });
    },
    patchObject(id, patch) {
      assertString(id, 'object id');
      const target = maps.objects.get(id);
      if (!(target instanceof Y.Map)) throw new Error(`Unknown object: ${id}`);
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TypeError('patch must be an object');
      if (Object.keys(patch).some(key => !OBJECT_FIELDS.has(key))) throw new TypeError('patch contains a disallowed field');
      doc.transact(() => {
        for (const [key, value] of Object.entries(patch)) {
          if (value !== undefined) target.set(key, value);
        }
      });
      return plain(target);
    },
    createView(definition, creator) {
      if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new TypeError('view definition is required');
      const allowedFields = new Set(['id', 'kind', 'objectId', 'objectIds', 'status', 'title', 'description', 'config']);
      if (Object.keys(definition).some(key => !allowedFields.has(key))) throw new TypeError('view definition contains a disallowed field');
      assertString(definition.id, 'view id');
      if (!VIEW_KINDS.has(definition.kind)) throw new TypeError(`Unsupported view kind: ${definition.kind}`);
      const view = { id: definition.id, kind: definition.kind };
      if (definition.objectId !== undefined) {
        if (!maps.objects.has(definition.objectId)) throw new Error(`Unknown object: ${definition.objectId}`);
        view.objectId = definition.objectId;
      }
      if (definition.objectIds !== undefined) {
        if (!Array.isArray(definition.objectIds) || definition.objectIds.some(id => !maps.objects.has(id))) throw new Error('View objectIds must reference known objects');
        view.objectIds = [...new Set(definition.objectIds)];
      }
      if (definition.status !== undefined) {
        assertString(definition.status, 'view status');
        view.status = definition.status;
      }
      for (const field of ['title', 'description']) {
        if (definition[field] !== undefined) view[field] = definition[field];
      }
      if (definition.config !== undefined) {
        if (!definition.config || typeof definition.config !== 'object' || Array.isArray(definition.config) || containsExecutableConfig(definition.config)) throw new TypeError('view config must contain safe data only');
        view.config = structuredClone(definition.config);
      }
      if (creator !== undefined) view.createdBy = creator;
      return doc.transact(() => {
        const existing = record(maps.views, view.id);
        if (existing && JSON.stringify(existing) !== JSON.stringify(view)) throw new Error(`View already exists: ${view.id}`);
        if (!existing) putRecord(maps.views, view);
        return existing ?? view;
      });
    },
    createAgentView(agentId, definition) {
      const context = room.agentContext(agentId);
      if (!context.objects.length) throw new Error(`Agent has no active object scope: ${agentId}`);
      const scope = new Set(context.objects.map(object => object.id));
      const requested = definition.objectIds ?? (definition.objectId ? [definition.objectId] : []);
      if (!requested.length || requested.some(objectId => !scope.has(objectId))) throw new Error('View objects must be within the agent assignment scope');
      return room.createView(definition, agentId);
    },
    removeView(id) {
      return maps.views.delete(id);
    },
    assign({ id, sponsorId, agentId, objectIds, objective, noteId, requestedBy }) {
      assertString(sponsorId, 'sponsorId');
      assertString(agentId, 'agentId');
      assertString(objective, 'objective');
      if (!maps.participants.has(sponsorId)) throw new Error(`Unknown sponsor: ${sponsorId}`);
      const agent = record(maps.participants, agentId);
      if (!agent || agent.role !== 'agent') throw new Error(`Unknown agent: ${agentId}`);
      if (agent.revoked) throw new Error(`Agent is revoked: ${agentId}`);
      if (agent.sponsorId !== sponsorId) throw new Error(`Assignment sponsor does not match agent sponsor: ${agentId}`);
      if (!Array.isArray(objectIds) || objectIds.length === 0 || objectIds.some(objectId => !maps.objects.has(objectId))) throw new Error('Assignment objectIds must reference known objects');
      const assignment = {
        id: id ?? `invocation-${globalThis.crypto.randomUUID()}`,
        sponsorId,
        agentId,
        objectIds: [...new Set(objectIds)],
        objective,
        ...(noteId ? { noteId } : {}),
        ...(requestedBy ? { requestedBy } : {}),
        status: 'assigned',
        createdAt: Date.now(),
      };
      assertString(assignment.id, 'invocation id');
      const previous = record(maps.invocations, assignment.id);
      if (previous) {
        const comparable = ({ createdAt, ...rest }) => rest;
        if (JSON.stringify(comparable(previous)) !== JSON.stringify(comparable(assignment))) throw new Error(`Invocation already exists: ${assignment.id}`);
        return previous;
      }
      putRecord(maps.invocations, assignment);
      return assignment;
    },
    agentContext(agentId) {
      const agent = record(maps.participants, agentId);
      if (!agent || agent.role !== 'agent' || agent.revoked) return { agentId, objects: [], invocations: [] };
      const invocations = room.listAssignments(agentId).filter(item => !TERMINAL.has(item.status));
      const allowed = new Set(invocations.flatMap(item => item.objectIds));
      return { agentId, objects: room.snapshot().objects.filter(item => allowed.has(item.id)), invocations };
    },
    listAssignments(agentId) {
      const agent = record(maps.participants, agentId);
      if (!agent || agent.revoked) return [];
      return room.snapshot().invocations.filter(item => item.agentId === agentId && item.status !== 'revoked');
    },
    report(agentId, { invocationId, status, artifact } = {}) {
      assertString(invocationId, 'invocationId');
      const item = maps.invocations.get(invocationId);
      const agent = record(maps.participants, agentId);
      if (agent?.revoked) throw new Error(`Agent is revoked: ${agentId}`);
      if (!(item instanceof Y.Map) || item.get('agentId') !== agentId) throw new Error(`Invocation is not assigned to agent: ${agentId}`);
      if (!['running', 'completed', 'failed'].includes(status)) throw new TypeError(`Unsupported report status: ${status}`);
      if (artifact !== undefined && (!artifact || typeof artifact !== 'object' || Array.isArray(artifact) || Object.getPrototypeOf(artifact) !== Object.prototype)) throw new TypeError('artifact must be a plain object');
      const current = item.get('status');
      if (current === status && artifact === undefined) return plain(item);
      if (TERMINAL.has(current)) {
        const existing = maps.artifacts.get(invocationId);
        if (current === status && artifact !== undefined && existing && sameArtifact(plain(existing), artifact, invocationId, agentId)) return plain(item);
        throw new Error(`Invocation is terminal: ${current}`);
      }
      if (current === 'assigned' && status === 'running' || current === 'assigned' && TERMINAL.has(status) || current === 'running' && TERMINAL.has(status)) {
        const existingArtifact = maps.artifacts.get(invocationId);
        if (artifact !== undefined && existingArtifact && !sameArtifact(plain(existingArtifact), artifact, invocationId, agentId)) throw new Error(`Artifact replay conflicts for invocation: ${invocationId}`);
        doc.transact(() => {
          item.set('status', status);
          if (TERMINAL.has(status)) item.set('completedAt', Date.now());
          if (artifact !== undefined && !existingArtifact) putRecord(maps.artifacts, { ...artifact, id: invocationId, invocationId, agentId });
        });
        return plain(item);
      }
      throw new Error(`Invalid status transition: ${current} to ${status}`);
    },
    revokeAgent(agentId) {
      const agent = maps.participants.get(agentId);
      if (!(agent instanceof Y.Map) || agent.get('role') !== 'agent') throw new Error(`Unknown agent: ${agentId}`);
      doc.transact(() => {
        agent.set('revoked', true);
        for (const item of maps.invocations.values()) {
          if (item instanceof Y.Map && item.get('agentId') === agentId && !TERMINAL.has(item.get('status'))) item.set('status', 'revoked');
        }
      });
      return record(maps.participants, agentId);
    },
  };
  return room;
}

export function seedRoom(room) {
  if (!room?.doc) throw new TypeError('room is required');
  const maps = Object.fromEntries(COLLECTIONS.map(name => [name, room.doc.getMap(name)]));
  if (COLLECTIONS.some(name => maps[name].size !== 0)) return room;
  const fixture = new Y.Doc({ guid: ROOM_ID });
  fixture.clientID = 0x4d4f42;
  const fixtureMaps = Object.fromEntries(COLLECTIONS.map(name => [name, fixture.getMap(name)]));
  fixture.transact(() => {
    putRecord(fixtureMaps.participants, { id: FIXTURE_IDS.owner, role: 'owner', name: 'Room owner' });
    putRecord(fixtureMaps.participants, { id: 'participant-reviewer', role: 'owner', name: 'Room reviewer' });
    putRecord(fixtureMaps.participants, { id: FIXTURE_IDS.alpha, role: 'agent', name: 'Agent Alpha', sponsorId: FIXTURE_IDS.owner, revoked: false });
    putRecord(fixtureMaps.participants, { id: FIXTURE_IDS.beta, role: 'agent', name: 'Agent Beta', sponsorId: 'participant-reviewer', revoked: false });
    putRecord(fixtureMaps.objects, { id: FIXTURE_IDS.brief, title: 'Design brief', description: 'The initial product requirement.', status: 'open', type: 'document' });
    putRecord(fixtureMaps.objects, { id: FIXTURE_IDS.board, title: 'Shared board', description: 'A collaborative design board.', status: 'open', type: 'board' });
    putRecord(fixtureMaps.relations, { id: 'relation-brief-board', fromId: FIXTURE_IDS.brief, toId: FIXTURE_IDS.board, kind: 'supports' });
    putRecord(fixtureMaps.views, { id: 'view-brief', kind: 'object-card', objectId: FIXTURE_IDS.brief, title: 'Design brief', config: {} });
  });
  Y.applyUpdate(room.doc, Y.encodeStateAsUpdate(fixture));
  fixture.destroy();
  return room;
}
