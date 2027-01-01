import './posthog.js';
import posthog from 'posthog-js';
import { mountWorkspaceAgent } from './workspace-agent-panel.js';
import { createHandoffs } from './handoff.js';
import { mountHandoffPanel } from './handoff-panel.js';
import { openBeadsPromotion } from './beads-promotion-ui.js';
import { createRoomMicrophones } from './room-microphones.js';
import { mountWorkPanel } from './work-panel.js';
import { mountCommands } from './commands.js';
import { mountInspector } from './inspector.js';
import { createPresence } from './presence.js';
import { projectActivity } from './activity.js';
import { mountVoice } from './voice-panel.js';
import { bindGateway } from './gateway-headers.js';
import { mountGroupPanel } from './group-panel.js';
import { mountPreviews } from './preview.js';
import { mountPrivateThread } from './private-thread.js';
import { mountNotebook } from './notebook.js';
import { mountStage } from './stage.js';
import { askFromNote } from './ask-from-note.js';
import { mountAmbient } from './ambient.js';
import { mountFacilitator } from './live-panel.js';
import '@fontsource-variable/space-grotesk/index.css';
import './style.css';
import './design.css';
import { mountPeople } from './people-strip.js';
import { mountFeed } from './activity-feed.js';
import { mountTheme } from './theme.js';
import { mountShell } from './room-shell.js';
import { IndexeddbPersistence } from 'y-indexeddb';
import { createRoom, seedRoom, FIXTURE_IDS } from './room.js';
import { createPeer } from './peer.js';
import { connectBridge } from './bridge-client.js';
import { workspaceDestination } from './local-identity.js';

const config = await fetch('/live/status').then(r => r.json()).catch(() => ({}));
const workspaceUrl = workspaceDestination(config.workspaceUrl, location.origin);
const group = config.group;
bindGateway(group);
const storageKey = group ? 'mob-group-v1:' + JSON.stringify([group.url, group.room, group.identity]) : 'mob-room-v1';
const room=createRoom();
const persistence=new IndexeddbPersistence(storageKey,room.doc);
await persistence.whenSynced;
seedRoom(room);
const $=id=>document.getElementById(id);
const app=$('app');
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statuses=['open','in progress','done'];
let peer, stopBridge;
const error=e=>{$('error').textContent=e?.message||String(e);};
const safe=fn=>async e=>{try{$('error').textContent='';await fn(e);}catch(err){error(err);}};
app.innerHTML=`
<header>
  <div class="brand"><svg aria-hidden="true" viewBox="0 0 48 32" width="45" fill="currentColor"><path d="M0 30V12L12 2v28zm16 0V12L28 2v28zm16 0V12L44 2v28z"/></svg><h1>Mob</h1><span class="pill">Local</span></div>
  <nav aria-label="Room"><a href="#floor">Stage</a><a href="#notebook">Notebook</a><a href="#workspace">Board</a><a href="#connections">Connect</a></nav>
  <div class="row"><span id="local-status">Saved locally</span><span id="peer-pill" role="status">No peer</span><span id="workspace-navigation"></span></div>
</header>
<section id="floor">
  <div id="room-bar">
    <div id="people"></div>
    <span id="working-count"></span>
    <button data-commands aria-keyshortcuts="Control+k Meta+k">Find <kbd>⌘/Ctrl K</kbd></button>
    <button data-theme-toggle>Dark theme</button>
    <button data-focus-stage aria-controls="rail" aria-pressed="false">Focus</button>
  </div>
  <div class="broadcast"><section id="voice-panel" hidden></section><div id="stage"></div><div id="ambient"></div><div id="private"></div><div id="previews"></div></div>
  <div id="rail">
    <section id="handoffs" aria-label="Private agent requests" hidden></section>
    <section id="inspector" hidden aria-label="Shared detail"></section>
    <div id="agent-activity"></div>
    <details id="tasks"></details>
    <section id="notebook"></section>
  </div>
</section>
<div class="layout" id="workspace">
<aside><p class="section-label">Participants</p><div id="participants"></div><div class="divider"></div><p class="section-label">Shared objects</p><div id="objects"></div></aside>
<main class="center"><div class="toolbar"><div><span class="stage-eyebrow">03 / Objects</span><h2>Design board</h2></div><button id="add-view">+ Reference card</button></div><div class="board" id="board"></div><section class="work"><div class="row"><h2>Work list</h2><span class="spacer"></span><small>Same shared objects</small></div><div id="worklist"></div><div id="generated"></div></section><p id="error" class="err" role="alert"></p></main>
<aside id="connections" tabindex="-1" class="right"><div class="session-title"><h2>Session controls</h2><a href="#floor">↑ Stage</a></div><div class="panel"><h3>Peer connection</h3><p class="muted">Create an offer and send it to a trusted peer. They paste it and choose Answer. Paste their reply here and choose Accept.</p><label class="tiny" for="incoming">Received signal</label><textarea id="incoming" class="signal" spellcheck="false" placeholder="Paste peer signal"></textarea><div class="row"><button id="offer">Offer</button><button id="answer">Answer</button><button id="accept">Accept</button></div><label class="tiny" for="outgoing">Send this signal</label><textarea id="outgoing" class="signal" readonly spellcheck="false"></textarea><div class="row"><button id="disconnect">Disconnect</button><span id="peer-status" class="muted tiny">Disconnected</span></div></div>
<div class="panel"><h3>Local agent gateway</h3><p class="muted">Use the bridge token printed by your local host. Agent tokens never enter the board.</p><label class="tiny" for="bridge-url">Host URL</label><input id="bridge-url" value="${escape(location.origin)}"><label class="tiny" for="bridge-token">Bridge token</label><input id="bridge-token" type="password" autocomplete="off"><div class="row"><button id="bridge-connect">Connect</button><button id="bridge-stop">Stop</button></div><p id="bridge-status" class="muted">Disconnected</p></div>
<div class="panel"><h3>Delegate work</h3><div class="stack"><select id="assign-agent" aria-label="Agent"></select><select id="assign-object" aria-label="Object"></select><input id="objective" placeholder="Objective" aria-label="Objective"><button id="assign" class="primary">Assign work</button></div><div id="runs"></div></div>
</aside></div>`;

if (workspaceUrl) {
  const link = document.createElement('a');
  link.href = workspaceUrl;
  link.rel = 'noreferrer';
  link.referrerPolicy = 'no-referrer';
  link.textContent = 'Open Workspace';
  link.title = 'Open Workspace separately. Local data and credentials are not transferred.';
  $('workspace-navigation').append(link);
}

mountTheme(document.querySelector('[data-theme-toggle]'));
const shell = mountShell($('floor'));
const notebook = mountNotebook($('notebook'), {
  room, identity: group?.identity, storageKey: group && storageKey, onAction: id => room.work.start(id, getActor().participantId), onAsk: note => askFromNote(note, notebook.notes()),
});
const stage = mountStage($('stage'), { getPeer: () => peer, notebook, group });
const links = [...app.querySelectorAll('header nav a')];
function markSection() {
  const target = window.scrollY === 0 ? '#floor' : location.hash || '#floor';
  for (const link of links) {
    if (link.hash === target) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', markSection);
new IntersectionObserver(markSection, { threshold: 1 }).observe(app.querySelector('header'));
markSection();
mountPreviews($('previews'), { room, notebook });

const microphones = createRoomMicrophones();
const presence = createPresence({ group, getPeer: () => peer, notebook, change: updateRoom });
const people = () => presence.people();
const handoffs = createHandoffs({people, send:(target,message) => peer?.sendHandoff(target,message), change:() => updateHandoffs()});
const updateHandoffs = mountHandoffPanel($('handoffs'), {handoffs, notebook, people});
const inspector = mountInspector($('inspector'), { notebook, shell, feed: $('agent-activity') });
const updatePeople = mountPeople($('people'), { inspect: inspector.inspect, setTopicSharing: presence.setTopicSharing });
const updateFeed = mountFeed($('agent-activity'), { inspect: inspector.inspect });
let offlineActorId = crypto.randomUUID();
let onlineActorId;
const getActor = () => presence.people().find(person => person.local) ||
  {participantId:offlineActorId, label:notebook.author(), local:true};
const updateWork = mountWorkPanel($('tasks'), { work:room.work, notebook, getActor, inspect:inspector.inspect, promote: config.beadsPromotion ? openBeadsPromotion : null });
let currentActivity;
mountCommands(document.querySelector('[data-commands]'), { shell, inspector, notebook, activity: () => currentActivity });
function updateRoom(snapshot = room.snapshot()) {
  const people = presence.people();
  const sessionId = people.find(person => person.local)?.participantId;
  if (!sessionId && onlineActorId) offlineActorId = crypto.randomUUID();
  onlineActorId = sessionId;
  microphones.sync(sessionId, people);
  const activity = projectActivity({ ...snapshot, workItems:room.work.list() }, notebook.notes(), people);
  presence.setActiveRuns(activity.active.map(e => e.runId));
  currentActivity = activity;
  updatePeople(people, activity);
  updateHandoffs();
  updateFeed(people, activity);
  updateWork(people, activity);
  inspector.update(people, activity);
  $('working-count').textContent = activity.active.length + ' active';
}
new MutationObserver(() => presence.setPresenting(!document.querySelector('[data-stop]').hidden))
  .observe(document.querySelector('[data-stop]'), { attributes: true, attributeFilter: ['hidden'] });
document.querySelector('[data-nb-author]').addEventListener('change', presence.refresh);
document.addEventListener('mob:dispatched', e => presence.trackRuns(e.detail));
window.addEventListener('pagehide', presence.close);

function statusInput(o,viewId){return `<select data-object="${escape(o.id)}" data-field="status" data-view="${escape(viewId)}" aria-label="Status ${escape(o.title)}">${[...new Set([...statuses,o.status])].map(s=>`<option value="${escape(s)}" ${s===o.status?'selected':''}>${escape(s)}</option>`).join('')}</select>`;}
function input(o,field,view){return `<input data-object="${escape(o.id)}" data-field="${field}" data-view="${escape(view)}" value="${escape(o[field])}" aria-label="${field} ${escape(o.title)}">`;}
function table(objects,viewId){return `<table><thead><tr><th>Object</th><th>Status</th></tr></thead><tbody>${objects.map(o=>`<tr><td>${input(o,'title',viewId)}</td><td>${statusInput(o,viewId)}</td></tr>`).join('')}</tbody></table>`;}
function render(){
  const s=room.snapshot();updateRoom(s);const focused=document.activeElement;const edit=focused?.dataset?.object?{object:focused.dataset.object,field:focused.dataset.field,view:focused.dataset.view,value:focused.value,start:focused.selectionStart,end:focused.selectionEnd}:null;
  $('participants').innerHTML=s.participants.map(p=>`<div class="person"><span class="avatar ${p.role==='agent'?'agent':''}">${p.role==='agent'?'AI':escape(p.name?.[0]||'H')}</span><div>${escape(p.name)}<small>${escape(p.revoked?'Revoked':p.role)}</small></div></div>`).join('');
  $('objects').innerHTML=s.objects.map(o=>`<div class="person"><span class="avatar">▤</span><span>${escape(o.title)}</span></div>`).join('');
  const byId=new Map(s.objects.map(o=>[o.id,o]));
  const concerns = new Map(s.relations.filter(r => r.type === 'concerns').map(r => [r.fromId, byId.get(r.toId)?.title]));
  $('board').innerHTML=s.views.filter(v=>v.kind==='object-card').map(v=>{const o=byId.get(v.objectId);if(!o)return '';return `<article class="card" data-card="${escape(v.id)}"><div class="card-title"><span class="pill">${escape(o.type)}</span><button class="secondary tiny" data-remove="${escape(v.id)}" aria-label="Remove placement">×</button></div><label>Title</label>${input(o,'title',v.id)}<label>Description</label><textarea class="description" data-object="${escape(o.id)}" data-field="description" data-view="${escape(v.id)}">${escape(o.description)}</textarea><label>Status</label>${statusInput(o,v.id)}<small>${escape(concerns.has(o.id) ? "Related to " + concerns.get(o.id) : o.id)}</small></article>`;}).join('')||'<p class="empty">Add a reference card for an existing object.</p>';
  $('worklist').innerHTML=table(s.objects,'worklist');
  $('generated').innerHTML=s.views.filter(v=>v.kind==='work-list').map(v=>`<div class="panel" style="margin-top:18px"><div class="row"><h3>${escape(v.title||'Generated view')}</h3><span class="pill">Persisted view</span><span class="spacer"></span><button data-remove="${escape(v.id)}">Remove</button></div>${table(s.objects.filter(o=>(!v.objectIds||v.objectIds.includes(o.id))&&(!v.status||o.status===v.status)),v.id)}</div>`).join('');
  const agentVal=$('assign-agent').value, objectVal=$('assign-object').value;
  $('assign-agent').innerHTML=s.participants.filter(p=>p.role==='agent'&&!p.revoked).map(p=>`<option value="${escape(p.id)}">${escape(p.name)}</option>`).join('');
  $('assign-object').innerHTML=s.objects.map(o=>`<option value="${escape(o.id)}">${escape(o.title)}</option>`).join('');
  if([...$('assign-agent').options].some(o=>o.value===agentVal))$('assign-agent').value=agentVal;
  if([...$('assign-object').options].some(o=>o.value===objectVal))$('assign-object').value=objectVal;
  $('runs').innerHTML=s.invocations.map(i=>{const a=s.artifacts.find(x=>x.invocationId===i.id);return `<div style="margin-top:12px"><div class="row"><span class="pill">${escape(i.status)}</span><small>${escape(i.requestedBy ? i.requestedBy + ' · ' : '')}${escape(i.agentId)}</small></div><p>${escape(i.objective)}</p>${a?`<div class="result artifact-summary">${escape(a.summary||a.content||JSON.stringify(a))}</div><small>Attributed to ${escape(a.agentId)}</small>${a.diff?`<details><summary>Git diff</summary><pre class="result">${escape(a.diff)}</pre></details>`:''}${a.testReport?`<details><summary>Test report</summary><pre class="result">${escape(a.testReport.stdout||a.testReport.stderr||JSON.stringify(a.testReport))}</pre></details>`:''}`:''}</div>`;}).join('');
  if(edit){const target=[...document.querySelectorAll('[data-object]')].find(e=>e.dataset.object===edit.object&&e.dataset.field===edit.field&&e.dataset.view===edit.view);if(target){target.focus();if(target.type!=='select-one'){target.value=edit.value;try{target.setSelectionRange(edit.start,edit.end);}catch{}}}}
}
app.addEventListener('change',safe(e=>{const t=e.target;if(t.dataset.object){room.patchObject(t.dataset.object,{[t.dataset.field]:t.value});}}));
app.addEventListener('click',safe(e=>{const id=e.target.closest('[data-remove]')?.dataset.remove;if(id)room.removeView(id);}));
$('add-view').onclick=safe(()=>{const o=room.snapshot().objects[0];room.createView({id:crypto.randomUUID(),kind:'object-card',objectId:o.id,title:o.title});});
$('assign').onclick=safe(()=>{const agentId=$('assign-agent').value;const agent=room.snapshot().participants.find(p=>p.id===agentId);room.assign({id:crypto.randomUUID(),sponsorId:agent.sponsorId||FIXTURE_IDS.owner,agentId,objectIds:[$('assign-object').value],objective:$('objective').value});posthog.capture('mob_work_assigned');$('objective').value='';});
let live;
if (config.enabled) {
  mountPrivateThread($('private'), notebook);
  const ambient = mountAmbient($('ambient'), notebook, {people, propose:handoffs.propose});
  live = mountFacilitator(document.querySelector('.center'), { ...config, ambient });
}
if (config.workspaceAgent) {
  const panel = document.createElement('section');
  panel.className = 'panel';
  $('connections').append(panel);
  mountWorkspaceAgent(panel);
}
const voice = mountVoice($('voice-panel'), { getPeer: () => peer, group, configured: config.configured, live });
if (group) {
  $('offer').closest('.panel').remove();
  $('participants').previousElementSibling.hidden = true;
  $('participants').hidden = true;
  $('assign').closest('.stack').style.display = 'none';
  $('runs').parentElement.querySelector('h3').textContent = 'Room assignments';
  $('bridge-url').readOnly = true;
  const panel = document.createElement('section');
  panel.id = 'group-panel';
  $('voice-panel').before(panel);
  mountGroupPanel(panel, {voice, presence, onHandoff:handoffs.receive, onHandoffClear:handoffs.clear, onMicrophone:microphones.audio, onLocalMicrophone:microphones.localAudio, onMicrophoneClear:microphones.clear, group, doc:room.doc, stage, setPeer: next => { peer = next; }});
} else {
  function newPeer() {
    $('outgoing').value = '';
    peer?.close();
    let reported = false;
    const connection = createPeer(room.doc, text => {
      if (peer !== connection) return;
      $('peer-status').textContent = $('peer-pill').textContent = text;
      presence.status(text);
      if (text === 'Connected') presence.roster([{identity:'peer'}]);
      if (text === 'Connected' && !reported) { reported = true; posthog.capture('mob_peer_connected'); }
      if (text !== 'Connected') handoffs.clear();
      voice.status(text);
      stage.onStatus(text);
    }, {
      onHandoff: (id,message) => { if (peer === connection) handoffs.receive(id,message); },
      onVoice: (id,m) => { if (peer === connection) voice.receive(id,m); },
      onAudio(id, track, generation) {
        if (peer !== connection) return;
        voice.audio(id, track);
        microphones.audio(id, track, generation);
      },
      onLocalAudio(track, generation) {
        if (peer === connection) microphones.localAudio(track, generation);
      },
      onVideo: stream => { if (peer === connection) stage.onVideo(stream); },
      onPresence: message => {
        if (peer !== connection) return;
        if (message.kind === 'participant-presence') presence.receive('peer', message);
        else stage.onPresence(message);
      },
    });
    peer = connection;
    return peer;
  }
  $('offer').onclick=safe(async()=>{$('outgoing').value=await newPeer().offer();});
  $('answer').onclick=safe(async()=>{$('outgoing').value=await newPeer().answer($('incoming').value);});
  $('accept').onclick=safe(async()=>{if(!peer)throw Error('Create an offer first');await peer.accept($('incoming').value);});
  $('disconnect').onclick=safe(()=>peer?.close());
}
$('bridge-connect').onclick=safe(()=>{stopBridge?.();let reported=false;stopBridge=connectBridge(room.doc,{url:group ? location.origin : $('bridge-url').value,token:$('bridge-token').value,onStatus:t=>{$('bridge-status').textContent=t;if(t==='Bridge connected'&&!reported){reported=true;posthog.capture('mob_agent_gateway_connected');}}});});
$('bridge-stop').onclick=safe(() => {
  window.dispatchEvent(new Event('mob:bridge-stopping'));
  stopBridge?.();
});
room.subscribe(render);render();

// A read on the same store waits behind y-indexeddb's queued writes.
let saveRevision = 0;
let saveFailed = false;
function saveError() {
  saveFailed = true;
  $('local-status').textContent = 'Local save failed';
}
persistence.db.addEventListener('abort', saveError);
function trackSave() {
  if (saveFailed) return;
  const revision = ++saveRevision;
  $('local-status').textContent = 'Saving locally…';
  try {
    const transaction = persistence.db.transaction('updates', 'readonly');
    transaction.objectStore('updates').count();
    transaction.oncomplete = () => {
      if (!saveFailed && revision === saveRevision) $('local-status').textContent = 'Saved locally';
    };
  } catch { saveError(); }
}
room.doc.on('update', trackSave);
trackSave();
