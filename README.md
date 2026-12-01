# ToDo-PWA (Dexie.js / IndexedDB + optional Supabase-Sync)

## Dateien
index.html, style.css, app.js (UI), db.js (lokale DB), sync.js (Supabase-Sync),
config.js (Supabase-Zugang), sw.js (Offline-Cache), manifest.json, icons/,
supabase_setup.sql (einmalig im Supabase SQL Editor ausführen), lib/dexie.mjs (selbst laden)

## 1. Dexie herunterladen
    Invoke-WebRequest https://cdn.jsdelivr.net/npm/dexie@4/dist/dexie.mjs -OutFile lib/dexie.mjs

## 2. Lokal testen
    python -m http.server 8000      -> http://localhost:8000

## 3. Supabase-Sync einrichten
1. supabase.com -> neues Projekt (Region z. B. Frankfurt)
2. SQL Editor -> Inhalt von supabase_setup.sql einfügen -> Run
3. Authentication -> Benutzer anlegen (Stephan, Kirsikka) mit E-Mail + Passwort, "Auto Confirm"
4. Authentication -> Einstellungen: neue Registrierungen (Sign ups) deaktivieren
5. Project Settings -> API: Project URL + anon/publishable Key in config.js eintragen
6. App öffnen -> oben rechts auf den Status klicken -> anmelden

## Sync-Verhalten
- Änderungen werden lokal gespeichert und ca. 1,5 s später hochgeladen; zusätzlich alle 30 s,
  beim Wechsel zurück in die App und wenn die Verbindung zurückkommt.
- Offline weiterarbeiten ist möglich, ausstehende Änderungen werden nachgeholt.
- Konflikte: die zuletzt geänderte Version gewinnt (updatedAt).
- Nicht synchronisiert: Personenliste (fest in db.js), auf-/zugeklappte Themen, Filter.

## Updates
APP_VERSION in app.js und CACHE in sw.js hochzählen, Dateien neu hochladen.
