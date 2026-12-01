// Cloud-Sync mit Supabase (ohne Zusatzbibliothek, nur fetch gegen REST + Auth-API)
//
// Ablauf je Sync:  1. Push  – lokal geänderte Einträge (synced = 0) per Upsert hochladen
//                  2. Pull  – alle Einträge holen, die sich seit dem letzten Pull auf dem Server geändert haben
// Konflikte:       last write wins anhand updatedAt (Server-Trigger verwirft ältere Stände)
import { db } from './db.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const FIELDS = {
  topics: ['id', 'title', 'status', 'done', 'dueDate', 'order', 'createdAt', 'updatedAt', 'deleted', 'assigneeId'],
  todos:  ['id', 'title', 'status', 'done', 'dueDate', 'order', 'createdAt', 'updatedAt', 'deleted', 'assigneeId', 'topicId']
};
const TABLES = ['topics', 'todos'];
const SESSION_KEY = 'todo.session';
const PULL_KEY = t => `todo.lastPull.${t}`;
const INTERVAL_MS = 30000;

export const isConfigured = () =>
  !!SUPABASE_URL && !!SUPABASE_ANON_KEY && !SUPABASE_URL.includes('DEIN-PROJEKT') && !SUPABASE_ANON_KEY.startsWith('DEIN');

let session = null;
try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch {}

// ---------- Status ----------
// phase: local | loggedout | offline | syncing | ok | error
const state = { phase: 'local', error: null, lastSync: null, email: session?.email || null };
const listeners = new Set();
export function onSyncState(fn) { listeners.add(fn); fn({ ...state }); }
function setState(patch) { Object.assign(state, patch); listeners.forEach(f => f({ ...state })); }
export const isLoggedIn = () => !!session;

// ---------- Auth ----------
class AuthError extends Error {}

async function authRequest(grant, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new AuthError(j.error_description || j.msg || j.message || `Anmeldung fehlgeschlagen (HTTP ${r.status})`);
  return j;
}

function saveSession(j) {
  session = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (j.expires_in || 3600) * 1000,
    email: j.user?.email || session?.email || null
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export async function login(email, password) {
  if (!isConfigured()) throw new Error('Supabase ist in config.js noch nicht eingetragen.');
  saveSession(await authRequest('password', { email: email.trim(), password }));
  setState({ email: session.email, error: null });
  syncNow();
}

export function logout() {
  session = null;
  localStorage.removeItem(SESSION_KEY);
  TABLES.forEach(t => localStorage.removeItem(PULL_KEY(t)));
  setState({ phase: isConfigured() ? 'loggedout' : 'local', email: null, lastSync: null, error: null });
}

async function accessToken(force = false) {
  if (!session) throw new AuthError('Nicht angemeldet');
  if (force || Date.now() > session.expires_at - 60000) {
    try {
      saveSession(await authRequest('refresh_token', { refresh_token: session.refresh_token }));
    } catch (e) {
      if (e instanceof AuthError) logout();   // Refresh-Token ungültig -> neu anmelden
      throw e;
    }
  }
  return session.access_token;
}

async function rest(path, opts = {}, retry = true) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {})
    }
  });
  if (r.status === 401 && retry) { await accessToken(true); return rest(path, opts, false); }
  if (!r.ok) throw new Error(`Server: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 || r.headers.get('content-length') === '0' ? null : r.json();
}

// ---------- Push / Pull ----------
function toRow(item, fields) {
  const row = {};
  for (const f of fields) row[f] = item[f] ?? null;
  row.done = !!item.done;
  row.deleted = !!item.deleted;
  row.order = Number(item.order) || 0;
  return row;
}

async function push(table) {
  const items = await db[table].where('synced').equals(0).toArray();
  for (let i = 0; i < items.length; i += 500) {
    const chunk = items.slice(i, i + 500);
    await rest(`${table}?on_conflict=id`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(chunk.map(t => toRow(t, FIELDS[table])))
    });
    // nur als synchronisiert markieren, wenn sich der Eintrag währenddessen nicht geändert hat
    await db.transaction('rw', db[table], async () => {
      for (const t of chunk) {
        const cur = await db[table].get(t.id);
        if (cur && cur.updatedAt === t.updatedAt) await db[table].update(t.id, { synced: 1 });
      }
    });
  }
  return items.length;
}

const ts = s => Date.parse(s || 0) || 0;
const iso = s => (s ? new Date(s).toISOString() : null);

async function pull(table) {
  let since = localStorage.getItem(PULL_KEY(table)) || '1970-01-01T00:00:00Z';
  let count = 0;
  for (;;) {
    const rows = await rest(`${table}?select=*&serverUpdatedAt=gt.${encodeURIComponent(since)}&order=serverUpdatedAt.asc&limit=1000`);
    if (!rows?.length) break;
    await db.transaction('rw', db[table], async () => {
      for (const r of rows) {
        const local = await db[table].get(r.id);
        const remote = {
          ...r,
          createdAt: iso(r.createdAt),
          updatedAt: iso(r.updatedAt),
          deleted: r.deleted ? 1 : 0,
          done: !!r.done,
          synced: 1
        };
        delete remote.serverUpdatedAt;
        // lokale, noch nicht hochgeladene neuere Änderung behalten
        if (local && local.synced === 0 && ts(local.updatedAt) > ts(remote.updatedAt)) continue;
        if (table === 'topics') remote.collapsed = local?.collapsed ?? false;   // Ansicht bleibt lokal
        await db[table].put(remote);
        count++;
      }
    });
    since = rows[rows.length - 1].serverUpdatedAt;
    localStorage.setItem(PULL_KEY(table), since);
    if (rows.length < 1000) break;
  }
  return count;
}

// ---------- Steuerung ----------
let running = false, again = false;

export async function syncNow() {
  if (!isConfigured()) return setState({ phase: 'local' });
  if (!session) return setState({ phase: 'loggedout' });
  if (!navigator.onLine) return setState({ phase: 'offline' });
  if (running) { again = true; return; }
  running = true;
  setState({ phase: 'syncing' });
  try {
    for (const t of TABLES) await push(t);
    for (const t of TABLES) await pull(t);
    setState({ phase: 'ok', lastSync: new Date(), error: null });
  } catch (e) {
    console.warn('Sync-Fehler:', e);
    if (e instanceof AuthError) setState({ phase: 'loggedout', error: e.message });
    else if (e instanceof TypeError) setState({ phase: 'offline', error: 'Server nicht erreichbar' });
    else setState({ phase: 'error', error: e.message });
  } finally {
    running = false;
    if (again) { again = false; syncNow(); }
  }
}

let debounce;
export function scheduleSync(delay = 1500) {
  clearTimeout(debounce);
  debounce = setTimeout(syncNow, delay);
}

export function startSync() {
  setInterval(syncNow, INTERVAL_MS);
  addEventListener('online', () => syncNow());
  addEventListener('offline', () => setState({ phase: isConfigured() && session ? 'offline' : state.phase }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  syncNow();
}
