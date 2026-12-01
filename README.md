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
1. supabase.com -> neues Projekt (Region Frankfurt)
2. SQL Editor -> Inhalt von supabase_setup.sql einfügen -> Run
3. Authentication -> Users -> Add user (Stephan, Kirsikka), "Auto Confirm User"
4. Authentication-Einstellungen: "Allow new users to sign up" ausschalten
5. Connect bzw. Settings -> API Keys: Project URL + Publishable Key in config.js
6. App öffnen -> oben rechts auf den Status klicken -> anmelden

## Bedienung (Kurzfassung)
- Spaltenzähler: erledigte / gesamte Aufgaben der Spalte (bei aktivem Filter: der angezeigten)
- Synchronisierungs-Menü (Status oben rechts): Anmeldung, "Ich bin", Export/Import JSON, Erledigte löschen
- Smartphone: Eingabe- und Suchleiste klappen erst bei Eingabe aus

## Updates
APP_VERSION in app.js und CACHE in sw.js hochzählen, Dateien neu hochladen.
