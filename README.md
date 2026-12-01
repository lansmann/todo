# ToDo-PWA (Dexie.js / IndexedDB)

## 1. Dexie herunterladen (einmalig)
PowerShell:
    Invoke-WebRequest https://cdn.jsdelivr.net/npm/dexie@4/dist/dexie.mjs -OutFile lib/dexie.mjs

## 2. Lokal starten
    python -m http.server 8000
-> http://localhost:8000  (nicht per file:// öffnen)

## 3. Handy
HTTPS-Hosting (GitHub Pages / Netlify). Android: "App installieren", iOS: Teilen -> "Zum Home-Bildschirm".

## Bedienung
- Board: Offen / In Bearbeitung / Erledigt. Drag & Drop per Maus (ganze Karte) oder Touch (Anfasser ⠿), Esc bricht ab.
- Themen: Gruppe von Aufgaben mit Datum + Haken. Thema verschieben -> Aufgaben wandern mit.
  Aufgabe auf ein Thema ziehen -> wird zugeordnet; aus dem Thema in die Spalte ziehen -> Einzelaufgabe.
  Thema löschen -> Aufgaben bleiben als Einzelaufgaben erhalten.

- Suche & Filter: Volltext (mehrere Wörter = UND), Typ, Thema, Fälligkeit, Erledigte ausblenden. Taste / oder Strg+F = Suche, Esc = leeren. Filter werden gespeichert (Suchtext nicht).

- Personen: Stephan (S, blau), Kirsikka (K, rosa). Doppelklick (Touch: Doppeltipp) auf Aufgabe/Thema öffnet den Editor: Name, Datum, Person.

## Hinweise
- Nach Dateiänderungen in sw.js CACHE-Version erhöhen.
- Schema-Änderungen: neue db.version(n) in db.js ergänzen, alte Versionen stehen lassen.
- Export/Import (JSON) als Backup; alte Exporte (reines Array) werden weiterhin gelesen.
