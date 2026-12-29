import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { projectActivity } from '../src/activity.js';

test('busy room preserves long jobs and failures through a shared burst', t => {
  const people = Array.from({length:128}, (_, i) => ({
    participantId:'p'+i, label:'Alex', local:i === 0, presenting:i < 3,
    topic:'Topic '+i % 8, runIds:['r'+i],
  }));
  const base = 100000;
  const invocations = people.map((p,i) => ({
    id:'r'+i, agentId:'codex', status:i === 1 ? 'failed' : 'running',
    createdAt:base+i, ...(i === 1 ? {completedAt:base+200} : {}),
    noteId:'n'+i, objective:'Shared review '+i,
  }));
  const notes = Array.from({length:1024}, (_, i) => ({
    id:'n'+i, label:i%5 === 0 ? 'Decision' : 'Note', text:'Shared note '+i,
    author:'Alex', topic:'Topic '+i%8, createdAt:base+i+300,
  }));
  const snapshot = {invocations:[...invocations,invocations[1]], artifacts:[
    {id:'r1',summary:'Review failed'}, {id:'private',summary:'Private',published:false},
  ]};
  const samples = [];
  let projection;
  for (let i=0;i<30;i++) {
    const start = performance.now();
    projection = projectActivity(snapshot,notes,people);
    samples.push(performance.now()-start);
  }
  assert.equal(projection.active.length,127);
  assert.equal(projection.failures.length,1);
  assert.equal(projection.failures[0].ownerId,'p1');
  assert.equal(projection.all.length,1152);
  assert.equal(projection.recent.length,12);
  assert.equal(projection.active.find(e=>e.runId === 'r0').ownerId,'p0');
  assert.equal(new Set(projection.all.map(e=>e.id)).size,1152);
  samples.sort((a,b)=>a-b);
  t.diagnostic(JSON.stringify({
    fixture:'128 participants, 1024 notes, 129 run deliveries',
    projections:samples.length, events:projection.all.length,
    active:projection.active.length, failures:projection.failures.length,
    recent:projection.recent.length, batchEvents:1153,
    projectionMsP50:Number(samples[14].toFixed(2)),
    projectionMsP95:Number(samples[28].toFixed(2)),
    render:'not measured in this Node test',
    backlog:'one synchronous batch; no browser queue measured',
  }));
});
