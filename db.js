// Datenbank-Schicht (IndexedDB über Dexie.js)
// Sync-fähiges Schema: UUID, updatedAt, deleted (Soft Delete), synced
import Dexie from './lib/dexie.mjs';

export const db = new Dexie('todoDB');
export const STATUSES = ['open', 'progress', 'done'];

db.version(1).stores({
  todos: 'id, done, dueDate, updatedAt, deleted, synced'
});

// v2: Status-Spalten + manuelle Reihenfolge
db.version(2).stores({
  todos: 'id, status, done, dueDate, updatedAt, deleted, synced, order'
}).upgrade(tx => tx.table('todos').toCollection().modify(t => {
  t.status = t.done ? 'done' : 'open';
  t.order = Date.parse(t.createdAt) || Date.now();
}));

// v3: Themen (Gruppen von Aufgaben)
db.version(3).stores({
  todos: 'id, status, done, dueDate, updatedAt, deleted, synced, order, topicId',
  topics: 'id, status, updatedAt, deleted, synced, order'
}).upgrade(tx => tx.table('todos').toCollection().modify(t => {
  if (t.topicId === undefined) t.topicId = null;
}));

// v4: Personen + Zuweisung (assigneeId) an Aufgaben und Themen
export const DEFAULT_PERSONS = [
  { id: 'p-stephan',  name: 'Stephan',  initial: 'S', color: '#2563eb' },  // blau
  { id: 'p-kirsikka', name: 'Kirsikka', initial: 'K', color: '#ec4899' }   // rosa
];

async function seedPersons(table) {
  for (const p of DEFAULT_PERSONS) if (!(await table.get(p.id))) await table.put({ ...p });
}

db.version(4).stores({
  todos: 'id, status, done, dueDate, updatedAt, deleted, synced, order, topicId, assigneeId',
  topics: 'id, status, updatedAt, deleted, synced, order, assigneeId',
  persons: 'id, name'
}).upgrade(async tx => {
  await tx.table('todos').toCollection().modify(t => { if (t.assigneeId === undefined) t.assigneeId = null; });
  await tx.table('topics').toCollection().modify(t => { if (t.assigneeId === undefined) t.assigneeId = null; });
  await seedPersons(tx.table('persons'));
});

// neue Datenbank: Personen direkt anlegen
db.on('populate', tx => seedPersons(tx.table('persons')));
// Absicherung, falls Personen fehlen (z. B. nach Import)
db.on('ready', () => seedPersons(db.persons));

const now = () => new Date().toISOString();

function normalize(t) {
  if (!STATUSES.includes(t.status)) t.status = t.done ? 'done' : 'open';
  t.done = !!t.done;
  if (typeof t.order !== 'number') t.order = Date.parse(t.createdAt) || Date.now();
  t.deleted = t.deleted ? 1 : 0;
  if (t.topicId === undefined) t.topicId = null;
  if (t.assigneeId === undefined) t.assigneeId = null;
  return t;
}

function baseItem(title, dueDate) {
  return {
    id: crypto.randomUUID(),
    title: title.trim(),
    dueDate: dueDate || null,
    order: Date.now(),
    createdAt: now(),
    updatedAt: now(),
    assigneeId: null,
    deleted: 0,
    synced: 0
  };
}

// ---------- Aufgaben ----------
export async function addTodo(title, dueDate = null, topicId = null) {
  const topic = topicId ? await db.topics.get(topicId) : null;
  const status = topic && !topic.deleted ? topic.status : 'open';
  const todo = { ...baseItem(title, dueDate), status, done: status === 'done', topicId: topic ? topicId : null };
  await db.todos.add(todo);
  return todo;
}

export function updateTodo(id, changes) {
  return db.todos.update(id, { ...changes, updatedAt: now(), synced: 0 });
}

// Aufgabe verschieben: in eine Spalte (topicId = null) oder in ein Thema
export function moveTodo(id, status, topicId, order) {
  return db.transaction('rw', db.todos, db.topics, async () => {
    const t = await db.todos.get(id);
    if (!t) return;
    let done;
    if (topicId) {
      const tp = await db.topics.get(topicId);
      if (tp) status = tp.status;
      // in Erledigt -> Haken an, aus Erledigt heraus -> Haken aus, sonst unverändert
      done = status === 'done' ? true : (t.status === 'done' ? false : !!t.done);
    } else {
      done = status === 'done';
    }
    await updateTodo(id, { status, done, order, topicId: topicId || null });
  });
}

// Checkbox einer Aufgabe
export async function setTodoDone(id, checked) {
  const t = await db.todos.get(id);
  if (!t) return;
  if (t.topicId && await db.topics.get(t.topicId)) {
    return updateTodo(id, { done: checked });          // im Thema: nur Haken
  }
  return moveTodo(id, checked ? 'done' : 'open', null, Date.now()); // einzeln: Spalte wechseln
}

export function deleteTodo(id) {
  return updateTodo(id, { deleted: 1 });
}

// ---------- Themen ----------
export async function addTopic(title, dueDate = null) {
  const topic = { ...baseItem(title, dueDate), status: 'open', done: false, collapsed: false };
  await db.topics.add(topic);
  return topic;
}

export function updateTopic(id, changes) {
  return db.topics.update(id, { ...changes, updatedAt: now(), synced: 0 });
}

// Thema verschieben – zugehörige Aufgaben wandern mit
export function moveTopic(id, status, order) {
  return db.transaction('rw', db.todos, db.topics, async () => {
    const tp = await db.topics.get(id);
    if (!tp) return;
    const was = tp.status;
    await updateTopic(id, { status, done: status === 'done', order });
    const tasks = await db.todos.where('topicId').equals(id).toArray();
    for (const t of tasks) {
      const ch = { status };
      if (status === 'done') ch.done = true;
      else if (was === 'done') ch.done = false;
      await updateTodo(t.id, ch);
    }
  });
}

export function setTopicDone(id, checked) {
  return moveTopic(id, checked ? 'done' : 'open', Date.now());
}

export function toggleTopicCollapsed(id, collapsed) {
  return db.topics.update(id, { collapsed });   // reine Ansicht, kein Sync nötig
}

// Thema löschen – Aufgaben bleiben als Einzelaufgaben in der Spalte erhalten
export function deleteTopic(id) {
  return db.transaction('rw', db.todos, db.topics, async () => {
    const tp = await db.topics.get(id);
    if (!tp) return;
    const tasks = (await db.todos.where('topicId').equals(id).toArray())
      .filter(t => !t.deleted).sort((a, b) => a.order - b.order);
    let i = 0;
    for (const t of tasks) {
      await updateTodo(t.id, {
        topicId: null, status: tp.status, done: tp.status === 'done',
        order: tp.order + (++i) * 1e-6
      });
    }
    await updateTopic(id, { deleted: 1 });
  });
}

// ---------- Abfragen ----------
export async function getBoard() {
  const topics = (await db.topics.where('deleted').equals(0).toArray())
    .map(normalize).sort((a, b) => a.order - b.order);
  const todos = (await db.todos.where('deleted').equals(0).toArray())
    .map(normalize).sort((a, b) => a.order - b.order);
  const persons = await db.persons.orderBy('name').toArray();
  return { topics, todos, persons };
}

// Editor: Name, Datum, Person in einem Schritt speichern
export function saveItem(kind, id, { title, dueDate, assigneeId }) {
  const ch = { title: title.trim(), dueDate: dueDate || null, assigneeId: assigneeId || null };
  return kind === 'topic' ? updateTopic(id, ch) : updateTodo(id, ch);
}

// Löscht alles in der Spalte "Erledigt" (einzelne Aufgaben + Themen inkl. Aufgaben)
export function clearDone() {
  return db.transaction('rw', db.todos, db.topics, async () => {
    const topics = await db.topics.where('deleted').equals(0).filter(t => t.status === 'done').toArray();
    const ids = new Set(topics.map(t => t.id));
    for (const tp of topics) await updateTopic(tp.id, { deleted: 1 });
    const todos = await db.todos.where('deleted').equals(0).toArray();
    for (const t of todos) {
      if ((t.topicId && ids.has(t.topicId)) || (!t.topicId && t.status === 'done')) await deleteTodo(t.id);
    }
  });
}

// ---------- Export / Import ----------
export async function exportAll() {
  return { version: 4, todos: await db.todos.toArray(), topics: await db.topics.toArray(), persons: await db.persons.toArray() };
}

export async function importAll(data) {
  const todos = Array.isArray(data) ? data : data?.todos;   // altes Format = reines Array
  const topics = Array.isArray(data) ? [] : (data?.topics || []);
  if (!Array.isArray(todos) || !Array.isArray(topics)) throw new Error('Ungültiges Format');
  const persons = Array.isArray(data?.persons) ? data.persons : [];
  await db.transaction('rw', db.todos, db.topics, db.persons, async () => {
    for (const p of persons) if (p?.id && p.name) await db.persons.put(p);
    for (const [table, items] of [[db.topics, topics], [db.todos, todos]]) {
      for (const t of items) {
        if (!t || !t.id || typeof t.title !== 'string') continue;
        const local = await table.get(t.id);
        // last write wins anhand updatedAt
        if (!local || (t.updatedAt || '') > (local.updatedAt || '')) await table.put(normalize({ ...t }));
      }
    }
  });
}

// Platzhalter für späteren Cloud-Sync
export async function getUnsynced() {
  return {
    todos: await db.todos.where('synced').equals(0).toArray(),
    topics: await db.topics.where('synced').equals(0).toArray()
  };
}
