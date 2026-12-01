import {
  addTodo, moveTodo, setTodoDone, deleteTodo,
  addTopic, moveTopic, setTopicDone, toggleTopicCollapsed, deleteTopic,
  getBoard, clearDone, exportAll, importAll, saveItem, pendingCount
} from './db.js';
import { isConfigured, isLoggedIn, login, logout, syncNow, scheduleSync, startSync, onSyncState } from './sync.js';
import { liveQuery } from './lib/dexie.mjs';

// App-Version: bei jeder Änderung zusammen mit CACHE in sw.js hochzählen
const APP_VERSION = 'v12';

const $ = s => document.querySelector(s);
const lists = {};
document.querySelectorAll('.board > .column > ul').forEach(ul => lists[ul.dataset.status] = ul);

let drag = null;          // aktiver Drag-Vorgang
let pending = null;       // Rendern während Drag zurückstellen
let today = '';
let lastBoard = null;
let personsById = {};

// ---------- Suche & Filter ----------
const FILTER_KEY = 'todo.filters';
const filters = { q: '', type: 'all', topic: '', due: 'all', hideDone: false };
try { Object.assign(filters, JSON.parse(localStorage.getItem(FILTER_KEY) || '{}'), { q: '' }); } catch {}

const words = () => filters.q.toLowerCase().split(/\s+/).filter(Boolean);
const textOk = (title, ws) => ws.every(w => title.toLowerCase().includes(w));
const isFiltered = () => !!(filters.q.trim() || filters.type !== 'all' || filters.topic || filters.due !== 'all' || filters.hideDone);

function addDays(isoDate, n) {
  const d = new Date(isoDate + 'T00:00');
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('sv-SE');   // YYYY-MM-DD in lokaler Zeit
}

function dueOk(date, done) {
  switch (filters.due) {
    case 'overdue': return !!date && date < today && !done;
    case 'today':   return date === today;
    case 'week':    return !!date && date >= today && date <= addDays(today, 7);
    case 'nodate':  return !date;
    default:        return true;
  }
}

// Text mit hervorgehobenen Suchtreffern (DOM-sicher)
function highlight(target, title) {
  const ws = words();
  target.textContent = '';
  if (!ws.length) { target.textContent = title; return; }
  const lower = title.toLowerCase();
  const marks = new Array(title.length).fill(false);
  for (const w of ws) {
    let i = lower.indexOf(w);
    while (i !== -1) { for (let k = i; k < i + w.length; k++) marks[k] = true; i = lower.indexOf(w, i + w.length); }
  }
  let i = 0;
  while (i < title.length) {
    let j = i;
    while (j < title.length && marks[j] === marks[i]) j++;
    const part = title.slice(i, j);
    target.append(marks[i] ? Object.assign(document.createElement('mark'), { textContent: part }) : part);
    i = j;
  }
}

// ---------- Rendering ----------
function render(board) {
  if (drag) { pending = board || lastBoard; return; }
  if (board) lastBoard = board; else board = lastBoard;
  if (!board) return;
  personsById = Object.fromEntries((board.persons || []).map(p => [p.id, p]));
  today = new Date().toLocaleDateString('sv-SE');

  const topicIds = new Set(board.topics.map(t => t.id));
  const byTopic = {};
  for (const t of board.todos) if (t.topicId && topicIds.has(t.topicId)) (byTopic[t.topicId] ||= []).push(t);
  const standalone = board.todos.filter(t => !t.topicId || !topicIds.has(t.topicId));

  const ws = words();
  const active = isFiltered();
  const taskOk = t => !(filters.hideDone && t.done) && textOk(t.title, ws) && dueOk(t.dueDate, t.done);

  const visStandalone = (filters.type !== 'topics' && !filters.topic) ? standalone.filter(taskOk) : [];

  // Themen: Treffer über eigenen Titel/Datum (dann alle Aufgaben) oder über passende Aufgaben
  const visTopics = [];
  if (filters.type !== 'single') {
    for (const tp of board.topics) {
      if (filters.topic && tp.id !== filters.topic) continue;
      if (filters.hideDone && tp.status === 'done') continue;
      const all = byTopic[tp.id] || [];
      const selfHit = textOk(tp.title, ws) && dueOk(tp.dueDate, tp.status === 'done');
      const shown = selfHit ? all.filter(t => !(filters.hideDone && t.done)) : all.filter(taskOk);
      if (selfHit || shown.length) visTopics.push({ tp, all, shown, forceOpen: active && !selfHit });
    }
  }

  for (const [status, ul] of Object.entries(lists)) {
    const items = [
      ...visStandalone.filter(t => t.status === status).map(t => ({ kind: 'task', t, order: t.order })),
      ...visTopics.filter(v => v.tp.status === status).map(v => ({ kind: 'topic', v, order: v.tp.order }))
    ].sort((a, b) => a.order - b.order);

    const total = standalone.filter(t => t.status === status).length +
      board.topics.filter(t => t.status === status).reduce((n, tp) => n + (byTopic[tp.id]?.length || 0), 0);

    ul.innerHTML = '';
    if (!items.length) ul.append(emptyLi(active ? 'Keine Treffer' : 'Hierher ziehen'));
    let shownCount = 0;
    for (const it of items) {
      if (it.kind === 'task') { ul.append(createCard(it.t)); shownCount++; }
      else { ul.append(createTopic(it.v.tp, it.v.shown, it.v.all, it.v.forceOpen)); shownCount += it.v.shown.length; }
    }
    ul.closest('.column').querySelector('.count').textContent = active ? `${shownCount} / ${total}` : total;
  }

  $('.filterbar').classList.toggle('active', active);
  $('#fInfo').textContent = active ? `${visStandalone.length} Aufgaben, ${visTopics.length} Themen` : '';
  updateTopicSelect(board.topics);
  if (document.activeElement !== $('#newPerson')) fillPersonSelect($('#newPerson'), $('#newPerson').value);
  updateMe();
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const emptyLi = text => el('li', 'empty', text);

function dueEl(item, isDone) {
  const due = el('span', 'due' + (!isDone && item.dueDate < today ? ' overdue' : ''),
    new Date(item.dueDate + 'T00:00').toLocaleDateString('de-DE'));
  due.title = 'Fällig am';
  return due;
}

function avatar(p) {
  const a = el('span', 'avatar', p.initial || p.name[0]);
  a.style.background = p.color;
  a.title = p.name;
  a.setAttribute('aria-label', 'Person: ' + p.name);
  return a;
}

function delButton(title, onClick) {
  const b = el('button', 'del', '✕');
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

function createCard(t) {
  const li = el('li', 'card' + (t.done ? ' done' : ''));
  li.dataset.id = t.id;
  li.dataset.order = t.order;
  li.dataset.kind = 'task';
  li.title = 'Doppelklick: bearbeiten';

  const handle = el('span', 'handle', '⠿');
  handle.title = 'Ziehen zum Verschieben';

  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = t.done;
  cb.title = 'Erledigt';
  cb.addEventListener('change', () => setTodoDone(t.id, cb.checked));

  const text = el('span', 'text');
  highlight(text, t.title);

  li.append(handle, cb, text);
  if (t.dueDate) li.append(dueEl(t, t.done));
  if (personsById[t.assigneeId]) li.append(avatar(personsById[t.assigneeId]));
  li.append(delButton('Löschen', () => deleteTodo(t.id)));

  bindEdit(li, 'task', t);
  li.addEventListener('pointerdown', e => onPointerDown(e, li, 'task'));
  return li;
}

function createTopic(tp, tasks, allTasks = tasks, forceOpen = false) {
  const collapsed = tp.collapsed && !forceOpen;   // bei Suchtreffern in Aufgaben automatisch aufklappen
  const li = el('li', 'topic' + (tp.status === 'done' ? ' done' : '') + (collapsed ? ' collapsed' : ''));
  li.dataset.id = tp.id;
  li.dataset.order = tp.order;
  li.dataset.kind = 'topic';

  const head = el('div', 'topic-head');
  head.title = 'Doppelklick: Thema bearbeiten';
  const handle = el('span', 'handle', '⠿');
  handle.title = 'Thema ziehen';

  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = tp.status === 'done';
  cb.title = 'Thema erledigt';
  cb.addEventListener('change', () => setTopicDone(tp.id, cb.checked));

  const toggle = el('button', 'toggle', collapsed ? '▸' : '▾');
  toggle.type = 'button';
  toggle.title = collapsed ? 'Aufklappen' : 'Zuklappen';
  toggle.addEventListener('click', () => toggleTopicCollapsed(tp.id, !collapsed));

  const text = el('span', 'text');
  highlight(text, tp.title);

  const progress = el('span', 'progress', `${allTasks.filter(t => t.done).length}/${allTasks.length}`);
  progress.title = 'erledigt / gesamt';

  head.append(handle, cb, toggle, text, progress);
  if (tp.dueDate) head.append(dueEl(tp, tp.status === 'done'));
  if (personsById[tp.assigneeId]) head.append(avatar(personsById[tp.assigneeId]));
  head.append(delButton('Thema löschen (Aufgaben bleiben erhalten)', () => {
    if (confirm(`Thema „${tp.title}“ löschen?\nDie Aufgaben bleiben als Einzelaufgaben erhalten.`)) deleteTopic(tp.id);
  }));

  bindEdit(head, 'topic', tp);
  head.addEventListener('pointerdown', e => onPointerDown(e, li, 'topic'));

  const ul = el('ul', 'topic-list');
  ul.dataset.topic = tp.id;
  if (!tasks.length) ul.append(emptyLi(allTasks.length ? 'Keine Treffer' : 'Aufgaben hierher ziehen'));
  for (const t of tasks) ul.append(createCard(t));

  li.append(head, ul);
  return li;
}

function fillSelect(sel, topics) {
  const cur = sel.value;
  sel.length = 1;
  for (const tp of topics) {
    const o = el('option', '', tp.title);
    o.value = tp.id;
    sel.append(o);
  }
  sel.value = topics.some(t => t.id === cur) ? cur : '';
}

function fillPersonSelect(sel, selectedId) {
  sel.length = 1;
  for (const p of Object.values(personsById)) {
    const o = el('option', '', p.name);
    o.value = p.id;
    sel.append(o);
  }
  sel.value = personsById[selectedId] ? selectedId : '';
}

function updateTopicSelect(topics) {
  fillSelect($('#topicSel'), topics);
  const f = $('#fTopic');
  fillSelect(f, topics);
  if (topics.some(t => t.id === filters.topic)) f.value = filters.topic;
  else if (filters.topic) {                 // gefiltertes Thema wurde gelöscht
    filters.topic = '';
    f.value = '';
    saveFilters();
    queueMicrotask(() => render());
  }
}

// ---------- Editor-Popup ----------
// Maus: dblclick. Touch: eigene Doppeltipp-Erkennung
function bindEdit(target, kind, item) {
  const ignore = e => e.target.closest('input, button, select, .handle');
  target.addEventListener('dblclick', e => {
    if (ignore(e)) return;
    e.stopPropagation();
    openEditor(kind, item);
  });
  let lastTap = 0;
  target.addEventListener('pointerup', e => {
    if (e.pointerType === 'mouse' || ignore(e)) return;
    const t = Date.now();
    if (t - lastTap < 350) { e.stopPropagation(); e.preventDefault(); lastTap = 0; openEditor(kind, item); }
    else lastTap = t;
  });
}

const dlg = $('#editor');
let editing = null;

function openEditor(kind, item) {
  if (dlg.open || drag?.started) return;
  editing = { kind, id: item.id };
  $('#edHeading').textContent = kind === 'topic' ? 'Thema bearbeiten' : 'Aufgabe bearbeiten';
  $('#edTitle').value = item.title;
  $('#edDue').value = item.dueDate || '';
  fillPersonSelect($('#edPerson'), item.assigneeId);
  updateEdPreview();
  $('#edError').textContent = '';
  dlg.showModal();
  $('#edTitle').focus();
  $('#edTitle').select();
}

function updateEdPreview() {
  const box = $('#edAvatar');
  box.textContent = '';
  const p = personsById[$('#edPerson').value];
  if (p) box.append(avatar(p));
}

$('#edPerson').addEventListener('change', updateEdPreview);
$('#edDueClear').addEventListener('click', () => { $('#edDue').value = ''; $('#edDue').focus(); });
$('#edPersonClear').addEventListener('click', () => { $('#edPerson').value = ''; updateEdPreview(); });
$('#edCancel').addEventListener('click', () => dlg.close());
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
dlg.addEventListener('close', () => { editing = null; });

$('#edForm').addEventListener('submit', async e => {
  e.preventDefault();
  if (!editing) return;
  const title = $('#edTitle').value.trim();
  if (!title) { $('#edError').textContent = 'Name darf nicht leer sein.'; $('#edTitle').focus(); return; }
  await saveItem(editing.kind, editing.id, { title, dueDate: $('#edDue').value, assigneeId: $('#edPerson').value });
  dlg.close();
});

// ---------- Drag & Drop (Pointer Events: Maus + Touch + Stift) ----------
// Maus: ganze Karte / Themen-Kopf ziehbar. Touch: nur über den Anfasser ⠿.
function onPointerDown(e, li, kind) {
  if (e.button !== 0 || drag) return;
  if (e.target.closest('input, button, select')) return;
  if (e.pointerType !== 'mouse' && !e.target.closest('.handle')) return;
  e.stopPropagation();
  drag = {
    li, kind, id: li.dataset.id, pointerId: e.pointerId,
    startX: e.clientX, startY: e.clientY, started: false,
    origParent: li.parentElement, origNext: li.nextElementSibling
  };
}

function beginDrag(e) {
  const rect = drag.li.getBoundingClientRect();
  const ghost = drag.li.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.style.width = rect.width + 'px';
  document.body.append(ghost);
  drag.ghost = ghost;
  drag.offX = e.clientX - rect.left;
  drag.offY = Math.min(e.clientY - rect.top, 40);
  drag.li.classList.add('placeholder');
  document.body.classList.add('dragging');
  drag.started = true;
}

const itemsOf = ul => [...ul.children].filter(c => c.matches('li.card, li.topic'));

document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (!drag.started) {
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return;
    beginDrag(e);
  }
  e.preventDefault();
  drag.ghost.style.left = (e.clientX - drag.offX) + 'px';
  drag.ghost.style.top = (e.clientY - drag.offY) + 'px';

  const hit = document.elementFromPoint(e.clientX, e.clientY);
  const col = hit?.closest('.column');
  let target = null, ul = null;
  if (col) {
    target = col;
    ul = col.querySelector(':scope > ul');
    if (drag.kind === 'task') {          // Aufgaben können in ein Thema gezogen werden
      const topicEl = hit.closest('li.topic');
      if (topicEl) { target = topicEl; ul = topicEl.querySelector('.topic-list'); }
    }
  }
  document.querySelectorAll('.over').forEach(x => x !== target && x.classList.remove('over'));
  if (!ul) return;
  target.classList.add('over');

  ul.querySelectorAll(':scope > li.empty').forEach(x => x.remove());
  const collapsed = ul.classList.contains('topic-list') && ul.closest('li.topic').classList.contains('collapsed');
  const before = collapsed ? null : itemsOf(ul).filter(c => c !== drag.li).find(c => {
    const r = c.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  });
  if (before) { if (drag.li.nextElementSibling !== before) ul.insertBefore(drag.li, before); }
  else if (ul.lastElementChild !== drag.li) ul.append(drag.li);
}, { passive: false });

function endDrag(commit) {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.started) {
    d.ghost.remove();
    d.li.classList.remove('placeholder');
    document.body.classList.remove('dragging');
    document.querySelectorAll('.over').forEach(x => x.classList.remove('over'));

    const ul = d.li.parentElement;
    const unchanged = ul === d.origParent && d.li.nextElementSibling === d.origNext;
    if (commit && !unchanged) {
      const sib = itemsOf(ul);
      const i = sib.indexOf(d.li);
      const p = i > 0 ? +sib[i - 1].dataset.order : null;
      const n = i < sib.length - 1 ? +sib[i + 1].dataset.order : null;
      const order = p !== null && n !== null ? (p + n) / 2
                  : p !== null ? p + 1000
                  : n !== null ? n - 1000
                  : Date.now();
      const status = ul.closest('.column').dataset.status;
      if (d.kind === 'topic') moveTopic(d.id, status, order);
      else moveTodo(d.id, status, ul.dataset.topic || null, order);
    }
  }
  if (pending) { const b = pending; pending = null; render(b); }
  else if (d.started) getBoard().then(render);
}

document.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pointerId) endDrag(true); });
document.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pointerId) endDrag(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag?.started) endDrag(false); });

// ---------- Smartphone: Leisten ein-/ausklappen ----------
// Die Klasse .expanded wirkt nur per CSS unter 761 px; Tablet/PC zeigen immer alles.
const addForm = $('#addForm');
const filterbar = $('.filterbar');

// Neue Aufgabe/Thema: offen, solange der Fokus in der Leiste ist oder schon etwas eingetragen wurde
function updateAddExpanded() {
  const focused = addForm.contains(document.activeElement);
  const filled = !!($('#title').value.trim() || $('#due').value);
  addForm.classList.toggle('expanded', focused || filled);
}
addForm.addEventListener('focusin', updateAddExpanded);
// kurze Verzögerung: Fokuswechsel zu Datum/Auswahl/Button soll nicht zuklappen
addForm.addEventListener('focusout', () => setTimeout(updateAddExpanded, 200));
$('#title').addEventListener('input', updateAddExpanded);

// Suche: offen, sobald Text eingegeben ist – oder ein Filter aktiv ist (damit „Zurücksetzen“ erreichbar bleibt)
function updateFilterExpanded() {
  filterbar.classList.toggle('expanded', !!$('#search').value.trim() || isFiltered());
}

// ---------- Filter-Bedienung ----------
function saveFilters() {
  const { q, ...rest } = filters;              // Suchtext wird nicht gespeichert
  localStorage.setItem(FILTER_KEY, JSON.stringify(rest));
}

function applyFilterUI() {
  $('#search').value = filters.q;
  $('#fType').value = filters.type;
  $('#fDue').value = filters.due;
  $('#fHideDone').checked = filters.hideDone;
  $('#fTopic').value = filters.topic;
  updateFilterExpanded();
}

function onFilterChange() {
  filters.q = $('#search').value;
  filters.type = $('#fType').value;
  filters.topic = $('#fTopic').value;
  filters.due = $('#fDue').value;
  filters.hideDone = $('#fHideDone').checked;
  if (filters.topic && filters.type === 'single') { filters.type = 'all'; $('#fType').value = 'all'; }
  saveFilters();
  updateFilterExpanded();
  render();
}

let searchTimer;
$('#search').addEventListener('input', () => {
  updateFilterExpanded();                       // sofort ausklappen, Filtern leicht verzögert
  clearTimeout(searchTimer);
  searchTimer = setTimeout(onFilterChange, 120);
});
$('#search').addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('#search').value = ''; onFilterChange(); $('#search').blur(); }
});
['#fType', '#fTopic', '#fDue', '#fHideDone'].forEach(id => $(id).addEventListener('change', onFilterChange));
$('#fReset').addEventListener('click', () => {
  Object.assign(filters, { q: '', type: 'all', topic: '', due: 'all', hideDone: false });
  applyFilterUI();
  saveFilters();
  render();
});

document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]')) return;
  const typing = e.target.closest?.('input, textarea, select');
  if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) {
    e.preventDefault();
    $('#search').focus();
    $('#search').select();
  }
});

applyFilterUI();

// liveQuery: UI aktualisiert sich bei jeder DB-Änderung (auch durch Sync / andere Tabs)
liveQuery(getBoard).subscribe({ next: render, error: console.error });

// ---------- Formular & Aktionen ----------
function resetForm() {
  $('#title').value = '';
  $('#due').value = '';
  $('#title').focus();
  updateAddExpanded();
}

$('#addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const title = $('#title').value.trim();
  if (!title) return;
  await addTodo(title, $('#due').value, $('#topicSel').value || null, $('#newPerson').value || null);
  resetForm();
});

$('#addTopicBtn').addEventListener('click', async () => {
  const title = $('#title').value.trim();
  if (!title) { $('#title').focus(); return; }
  const tp = await addTopic(title, $('#due').value, $('#newPerson').value || null);
  resetForm();
  setTimeout(() => { $('#topicSel').value = tp.id; }, 50);   // neues Thema vorauswählen
});

$('#clearDone').addEventListener('click', () => {
  if (confirm('Alles in „Erledigt“ löschen (inkl. erledigter Themen)?')) clearDone();
});

$('#exportBtn').addEventListener('click', async () => {
  const data = await exportAll();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `todos_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$('#importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    await importAll(JSON.parse(await file.text()));
    alert('Import erfolgreich');
  } catch (err) {
    alert('Import fehlgeschlagen: ' + err.message);
  }
  e.target.value = '';
});

// ---------- Angemeldete Person ----------
// Zuordnung E-Mail -> Person: manuell im Sync-Dialog ("Ich bin") gespeichert,
// sonst automatisch, wenn der Personenname im E-Mail-Namen vorkommt (z. B. stephan.xyz@… -> Stephan)
const ME_KEY = email => `todo.me.${email.toLowerCase()}`;
let syncState = { phase: 'local' };

function currentMe() {
  const email = syncState.email;
  if (!isLoggedIn() || !email) return null;
  const saved = localStorage.getItem(ME_KEY(email));
  if (saved !== null) return personsById[saved] || null;     // '' = bewusst keine Person
  const local = email.split('@')[0].toLowerCase();
  return Object.values(personsById).find(p => local.includes(p.name.toLowerCase())) || null;
}

function updateMe() {
  const box = $('#meAvatar');
  const p = currentMe();
  box.textContent = '';
  box.hidden = !p;
  if (p) {
    const a = avatar(p);
    a.title = `Angemeldet: ${p.name} (${syncState.email})`;
    box.append(a);
  }
}

$('#meAvatar').addEventListener('click', () => $('#syncBtn').click());

// ---------- Sync-Status & Anmeldung ----------
$('#version').textContent = APP_VERSION;
let pendingN = 0;

function updateStatus() {
  const s = syncState;
  let text, dot = s.phase;
  switch (s.phase) {
    case 'local':     text = navigator.onLine ? 'lokal' : 'offline'; break;
    case 'loggedout': text = 'nicht angemeldet'; break;
    case 'offline':   text = pendingN ? `offline · ${pendingN} ausstehend` : 'offline'; break;
    case 'syncing':   text = 'synchronisiere…'; break;
    case 'error':     text = 'Sync-Fehler'; break;
    default:          text = pendingN ? `${pendingN} ausstehend` : 'synchronisiert'; if (pendingN) dot = 'pending';
  }
  $('#status').textContent = text;
  $('#syncDot').className = 'dot ' + dot;
  $('#syncBtn').title = s.error ? `Fehler: ${s.error}` :
    s.lastSync ? `Zuletzt synchronisiert: ${s.lastSync.toLocaleTimeString('de-DE')}` : 'Synchronisierung';
  updateMe();
  if ($('#syncDlg').open) fillSyncDialog();
}

onSyncState(s => { syncState = s; updateStatus(); });
addEventListener('online', updateStatus);
addEventListener('offline', updateStatus);

// lokale Änderungen -> kurz danach synchronisieren
liveQuery(pendingCount).subscribe({
  next: n => { pendingN = n; updateStatus(); if (n > 0) scheduleSync(); },
  error: console.error
});

const sDlg = $('#syncDlg');

function updateSMePreview() {
  const box = $('#sMeAvatar');
  box.textContent = '';
  const p = personsById[$('#sMe').value];
  if (p) box.append(avatar(p));
}

function fillSyncDialog() {
  const configured = isConfigured(), logged = isLoggedIn();
  $('#sLoginBox').hidden = !configured || logged;
  $('#sLogin').hidden = !configured || logged;
  $('#sInfoBox').hidden = !logged;
  $('#sLogout').hidden = !logged;
  $('#sNow').hidden = !logged;
  $('#sHint').textContent = configured ? '' : 'Sync ist nicht eingerichtet: Supabase-URL und Key in config.js eintragen.';
  $('#sWho').textContent = logged ? `Angemeldet als ${syncState.email || '–'}` : '';
  if (logged && document.activeElement !== $('#sMe')) {
    fillPersonSelect($('#sMe'), currentMe()?.id || '');
    updateSMePreview();
  }
  $('#sLast').textContent = syncState.lastSync
    ? `Zuletzt synchronisiert: ${syncState.lastSync.toLocaleString('de-DE')}` + (pendingN ? ` · ${pendingN} ausstehend` : '')
    : (pendingN ? `${pendingN} Änderungen ausstehend` : '');
  if (syncState.error && !$('#sError').textContent) $('#sError').textContent = syncState.error;
}

$('#sMe').addEventListener('change', () => {
  if (syncState.email) localStorage.setItem(ME_KEY(syncState.email), $('#sMe').value);
  updateSMePreview();
  updateMe();
});

$('#syncBtn').addEventListener('click', () => {
  $('#sError').textContent = '';
  fillSyncDialog();
  sDlg.showModal();
  if (!$('#sLoginBox').hidden) $('#sEmail').focus();
});
$('#sClose').addEventListener('click', () => sDlg.close());
sDlg.addEventListener('click', e => { if (e.target === sDlg) sDlg.close(); });
$('#sNow').addEventListener('click', () => { $('#sError').textContent = ''; syncNow(); });
$('#sLogout').addEventListener('click', () => {
  if (confirm('Abmelden? Die lokalen Daten bleiben auf diesem Gerät erhalten.')) { logout(); fillSyncDialog(); }
});
$('#syncForm').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('#sLogin').hidden) return;
  const email = $('#sEmail').value.trim(), pw = $('#sPw').value;
  if (!email || !pw) { $('#sError').textContent = 'E-Mail und Passwort eingeben.'; return; }
  $('#sError').textContent = '';
  $('#sLogin').disabled = true;
  try {
    await login(email, pw);
    $('#sPw').value = '';
    fillSyncDialog();
  } catch (err) {
    $('#sError').textContent = err instanceof TypeError ? 'Server nicht erreichbar.' : err.message;
  } finally {
    $('#sLogin').disabled = false;
  }
});

startSync();

navigator.storage?.persist?.();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(err => console.warn('SW-Fehler:', err));
}
