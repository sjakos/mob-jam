import test from 'node:test';
import assert from 'node:assert/strict';
import { projectActivity } from '../src/activity.js';

test('long runs remain visible after recent history fills, including board work', () => {
  const notes = Array.from({length: 25}, (_, i) => ({id: 'n'+i, label:'Action', text:'Note '+i, createdAt: i+10}));
  const snapshot = { objects:[{id:'board',title:'Board',type:'board'}],
    invocations:[{id:'run',agentId:'codex',objectIds:['board'],objective:'Review board',status:'running',createdAt:1}] };
  const p = projectActivity(snapshot,notes);
  assert.equal(p.recent.length,12);
  assert.equal(p.active[0].runId,'run');
  assert.equal(p.active[0].objectId,'board');
  assert.equal(p.all.find(e=>e.runId==='run').title,'Review board');
});

test('identical labels and worker types never establish ownership', () => {
  const people = [{participantId:'a',label:'Alex',runIds:['r1']},{participantId:'b',label:'Alex',runIds:['r2']}];
  const invocations = ['r1','r2','r3'].map(id=>({id,agentId:'codex',requestedBy:'Alex',status:'running'}));
  const p = projectActivity({invocations},[],people);
  const byId = id => p.all.find(e=>e.runId===id);
  assert.equal(byId('r1').ownerId,'a');
  assert.equal(byId('r1').ownerSource,'reported');
  assert.equal(byId('r2').ownerId,'b');
  assert.equal(byId('r3').ownership,'unknown');
  assert.equal(byId('r3').ownerId,undefined);
  people[1].runIds.push('r1');
  assert.equal(projectActivity({invocations},[],people).all.find(e=>e.runId==='r1').ownership,'conflict');
});

test('retries, revocation and failure remain distinct despite duplicate and out of order delivery', () => {
  const running = {id:'r1',status:'running',createdAt:1,updatedAt:2,ownerId:'departed',objective:'Review'};
  const failed = {...running,status:'failed',completedAt:3};
  const retry = {...running,id:'r2',createdAt:4,updatedAt:4};
  const revoked = {...running,id:'r3',status:'revoked',completedAt:5};
  const p = projectActivity({invocations:[failed,running,retry,revoked,failed],
    artifacts:[{id:'r1',summary:'Failed safely',content:'private prompt'}]});
  assert.equal(p.all.length,3);
  assert.deepEqual(p.active.map(e=>e.runId),['r2']);
  assert.deepEqual(p.failures.map(e=>e.runId),['r3','r1']);
  assert.equal(p.failures[1].ownership,'stale');
  assert.equal(p.failures[1].detail,'Failed safely');
  assert.deepEqual(projectActivity({invocations:[running,failed,retry,revoked]}).all.map(e=>[e.id,e.status]), p.all.map(e=>[e.id,e.status]));
});

test('source links and explicit ownership survive, unpublished content stays private', () => {
  const notes = [{id:'n',label:'Action',text:'Review',topic:'design',createdAt:1},
    {id:'secret',label:'Action',text:'Private',published:false}];
  const p = projectActivity({workItems:[{id:'w',noteId:'n',ownerId:'p',requesterId:'q',status:'blocked',updatedAt:2}],
    invocations:[{id:'r',noteId:'n',status:'mystery',objective:'Shared',prompt:'SECRET'},
      {id:'hidden',private:true,objective:'secret'}],
    artifacts:[{id:'r',content:'PRIVATE',published:false}]}, notes,[{participantId:'q',label:'Requester'}]);
  assert.equal(p.all.length,2);
  const w = p.all.find(e=>e.id==='action:w');
  assert.equal(w.noteId,'n');
  assert.equal(w.topic,'design');
  assert.equal(w.requester,'Requester');
  assert.equal(w.ownership,'stale');
  assert.equal(p.all.find(e=>e.runId==='r').status,'unknown');
  assert.doesNotMatch(JSON.stringify(p),/SECRET|PRIVATE|Private/);
});

test('mixed bursts preserve active runs and publish notes, decisions and pins without private drafts', () => {
  const notes = Array.from({length: 30}, (_, i) => ({
    id:'n'+i, label: i % 3 === 0 ? 'Decision' : 'Note',
    ...(i % 3 === 1 ? {pin:{x:0.5,y:0.5,stageId:'stage'}} : {}),
    text:'Shared '+i, author:'Alex', topic:'design', createdAt:i+10,
  }));
  notes.push({id:'draft',text:'Private draft',visibility:'private'});
  const p = projectActivity({invocations:[{id:'long',status:'running',createdAt:1}]},notes);
  assert.deepEqual(p.active.map(e=>e.runId),['long']);
  assert.equal(p.recent.length,12);
  assert.equal(p.all.length,31);
  assert.equal(p.all.find(e=>e.noteId==='n0').kind,'decision');
  assert.equal(p.all.find(e=>e.noteId==='n1').kind,'pin');
  assert.equal(p.all.find(e=>e.noteId==='n2').kind,'note');
  assert.equal(p.all.find(e=>e.noteId==='n2').requester,'Alex');
  assert.equal(p.all.find(e=>e.noteId==='n2').status,'published');
  assert.equal(p.all.find(e=>e.noteId==='n2').topic,'design');
});
