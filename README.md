# klmpfh.github.io

Kleine Sammlung eigenständiger Web-Tools und Spielereien, statisch gehostet über GitHub Pages.

## Struktur

```
index.html              Startseite mit Links zu allen Projekten
<projekt>/index.html    jede Unterseite ist ein eigenständiges Tool
assets/css/reset.css     gemeinsamer CSS-Reset (box-sizing, margin, padding)
assets/css/theme.css     gemeinsames Design-System (Farb-/Radius-/Schatten-Tokens)
assets/js/nav.js                gemeinsames, minimales Kopfmenü (siehe unten)
assets/js/backup.js             „Backup für alles“ im Menü der Startseite (siehe unten)
assets/js/escape-html.js        gemeinsamer escapeHtml()-Helfer
assets/js/scenario-generator.js gemeinsame Engine für die W12-Szenario-Generatoren
```

Alle Seiten teilen sich ein einheitliches, modernes Design (helles Grau, akzentuiert
durch eine Highlight-Farbe) und ein gemeinsames Kopfmenü. Jede Unterseite bleibt
technisch trotzdem eigenständig: eigenes `<style>` mit eigenem Layout/eigener Logik,
das aber die Tokens aus `assets/css/theme.css` referenziert (z. B.
`--primary: var(--theme-accent);`) statt eigene Farbwerte fest zu verdrahten. Wer
Farbe, Radius oder Schatten global ändern will, tut das an einer Stelle in
`theme.css` – nicht auf jeder Seite einzeln.

**Kopfmenü (`assets/js/nav.js`):** Jede Seite bindet es direkt nach `<body>` per
`<script src="../assets/js/nav.js"></script>` ein. Das Script fügt sich selbst an
dieser Stelle in die Seite ein (Logo + Menü-Button mit Liste aller Tools) und
erkennt anhand des Pfads, welche Seite gerade aktiv ist. Neue Unterseiten,
umbenannte Tools oder ein geändertes Menü-Design werden ausschließlich in `nav.js`
gepflegt – keine einzelne Seite muss dafür angefasst werden.

**Backup für alles (`assets/js/backup.js`):** Der Menüpunkt auf der Startseite lädt die Daten aller Seiten aus dem
localStorage als eine ZIP-Datei herunter: je Seite mit Import eine JSON-Datei in genau der Form, die der Import dort liest,
dazu `alles-roh.json` mit dem kompletten Speicher und eine `LIESMICH.txt`. Neue Seiten stecken von selbst in den Rohdaten;
eine eigene Datei bekommen sie über die Liste `PAGES`, die mitziehen muss, wenn sich ein Exportformat ändert.

**Zufällige Highlight-Farbe & Verlauf:** `nav.js` würfelt bei jedem Seitenaufruf
sowohl die Richtung des Hintergrund-Verlaufs als auch den Farbton (Hue) der
Akzentfarbe neu (Sättigung/Helligkeit bleiben über `--theme-accent-hue` in
`theme.css` konstant) und schreibt beides als CSS-Variablen auf `<html>`.

Alle Links und `<link>`/`<script>`-Pfade sind relativ (kein führender `/`), damit
die Seiten sowohl über GitHub Pages als auch direkt per Doppelklick (`file://`)
im Browser funktionieren. `nav.js` bestimmt den Pfad zur Startseite ebenfalls
relativ, über die eigene `src`-Angabe.

## Projekte

- `/fragezeichen/` – Zeigt ein zufälliges Spotify-Album aus einer kuratierten Liste.
- `/abz/` – Arbeitszeit-Tracker, erfasst Arbeitszeiten für den Tag ohne Speicherung.
- `/boty/` – Bingo of the Year: beliebig viele Bingo-Scheine (5 × 5), jeder mit eigenem Namen und auf Wunsch einem ersten und letzten Tag
  (`start`, `end`), ohne Bindung an ein Jahr. Losspielen, Abhaken und Austauschen geht nur in dieser Zeit, die Felder bearbeiten und mischen unabhängig davon;
  der erste Tag darf beim Anlegen schon vorbei sein. Oben steht der Countdown bis zum Start oder Ende, Monate nur ab einem ganzen, darunter allein die Tage.
  Anlegen, durchschalten, Name und Zeitraum ändern geht oben auf dem Schein, auch nach dem Ende; ein neuer kann die Vorhaben eines anderen
  ohne dessen Stand übernehmen. Ausgefüllt, abgehakt und ausgetauscht wird im Popup eines Felds,
  „Nächstes leeres Feld“ führt beim Ausfüllen durch den Schein. Es gibt genau vier Bingos, jedes einmal: waagerecht, senkrecht, diagonal und
  der ganze Schein (`BINGOS`, es zählt die zuerst volle Linie). Arten zum Schaffen: einmal abhaken, zählen bis zum Ziel (auch Mengen mit Einheit), jeden Monat, in Schritten. Arten zum
  Vermeiden: gar nicht und höchstens n-mal; sie bleiben bis zum Ende des Scheins offen (ohne Ende dauerhaft), können vorher nur verloren gehen und zählen danach
  von selbst. Der Stand liegt je Art getrennt, ein Wechsel der Art löscht nichts.
  Felder zum Schaffen lassen sich auch von Hand verloren geben (`lost`), etwa bei einem verpassten Monat; der Stand bleibt dabei stehen, und es geht wieder zurück.
  Ein Schein hat drei Phasen, oben auf ihm erklärt: alle 25 Felder ausfüllen, mindestens einmal mischen (beliebig oft), dann „Losspielen“.
  Nach dem Mischen (`mixed`) sind die Felder nur noch anzusehen; zum Ändern geht es zurück zum Ausfüllen, danach muss neu gemischt werden.
  Abhaken geht erst nach dem Start, dafür stehen Text, Art, Ziel und Plätze fest (`locked`).
  „Austauschen“ klebt ein neues Vorhaben sichtbar schief über das alte, das samt Stand darunter bleibt und sich wieder freilegen lässt;
  Bingos mit solchen Feldern gelten als geschummelt. Bei jedem Bingo entsteht ein Bild zum Teilen, Speichern oder Kopieren (`js/image.js`,
  Canvas im Browser); lesbar sind darin nur die Vorhaben im Bingo, auf Wunsch alle oder keine. Die Schrift im Feld passt sich dem Text an,
  ein kürzerer Text nur für den Schein ist möglich. Auf der Seite stehen bewusst keine Beispiele. Daten im localStorage (`klmpfh-boty-3`).
  Scheine früherer Fassungen (`klmpfh-boty-2` und `klmpfh-boty`, nach Jahren sortiert) werden beim ersten Öffnen umgebaut: Das Jahr kommt in den
  Namen, der Zeitraum ist der 1. Januar bis 31. Dezember. Das Original bleibt bis zum ersten Löschen liegen.
  Export/Import als JSON (ersetzt nur Scheine mit demselben Namen, liest auch alte Exporte), auch im „Backup für alles“. Installierbar und offline nutzbar (`manifest.webmanifest`, `sw.js`, Icons in `icons/`).
  `js/state.js` Datenmodell und Regeln, `js/app.js` Oberfläche.
- `/choose/` – Choose Wisely: lost eine Option aus einer Liste oder markiert einen
  zufälligen Punkt auf einem Foto.
- `/dilemma/` – Dilemma: Entscheidungshilfe für zwei oder mehr Optionen. Kategorien (mit Gewicht ½×–3×) werden je Option
  mit 0–10 Punkten bewertet, per Schieberegler oder Auswahlliste (Umschalter, gemerkt). Mehr Punkte heißt immer besser.
  Ein Ergebnis gibt es erst, wenn jede Kategorie für jede Option bewertet ist; bis dahin zeigt die Seite, was noch offen ist,
  und springt auf Knopfdruck zur nächsten offenen Bewertung. Ergebnis: gewichteter Schnitt je Option als Rangliste, Pro &
  Contra je Option (Abstand zum Schnitt der anderen in der Kategorie) und Übersichtstabelle. Mehrere Dilemmas im localStorage,
  Export/Import als JSON (Import fügt immer hinzu).
- `/ical/` – iCal Terminsuche, findet freie Termin-Slots anhand mehrerer iCal-Dateien. Ein gesetztes Suchende ist eine harte
  Grenze: Treffer, die danach enden, fallen weg. Trefferliste und Kalender-Heatmap stehen nebeneinander (schmal untereinander);
  die Heatmap behält beim An-/Abwählen ihren Zeitraum und lässt geänderte Tage kurz aufblinken. Beim iCal-Export lassen sich
  die Treffer als ganztägige Termine speichern (jeder Treffer bleibt ein eigener Termin), etwa als grobe Blocker.
- `/ical/tools/` – entfernt/anonymisiert persönliche Daten aus iCal-Dateien und
  exportiert sie im gewünschten Zeitraum als .ics oder als maschinenlesbares CSV.
- `/fileshare/` – Gemeinsamer Datei-Pool für beliebig viele Browser per WebRTC (Peer-to-Peer), ohne Upload auf
  einen Server. Raumlink/QR-Code enthält eine zufällige 128-Bit-ID. Alle Geräte sind direkt miteinander verbunden
  (Mesh) und können jederzeit Dateien hinzufügen und laden; geladene Dateien bietet ein Gerät selbst weiter an.
  Ein Gerät hält den „Eingang“ (feste Peer-ID aus der Raum-ID) für neue Geräte – geht es, übernimmt ein anderes.
  Der Raum bleibt offen, bis das letzte Gerät ihn verlässt.
- `/mermaid/` – Live-Editor für Mermaid-Diagramme: geteilter Bildschirm mit Syntax-Highlighting
  links, gerenderter Vorschau rechts und Fehlerkonsole darunter.
- `/knallbum/` – Berechnet aus Preisen an der Bar die beste Option (ml Alkohol/€).
- `/laserfeelings/` – Szenario-Generator für Laser & Feelings.
- `/kwidt/` – Kwidt: Teilt gemeinsame Ausgaben in Gruppen auf (gleich, Beträge, Prozent, Anteile, Korrektur).
  Ohne Server: Daten liegen im Browser, Abgleich per Link oder live per WebRTC (`core.js` ist die Rechenlogik,
  `app.js` Oberfläche und Sync; PeerJS und QR-Code kommen aus `fileshare/vendor/`). Beim Öffnen einer Gruppe steht oben, was seit dem letzten Besuch neu ist (gebuchte Wiederholungen, Änderungen anderer). Beim Anlegen einer Gruppe lässt sich ein Excel-Export aus Splid (.xls) übernehmen.
- `/geldkugel/` – Geldkugel: Monatsbudget aus Einnahmen und Ausgaben. Kategorien gelten global für alle Szenarien
  (auch ihre Art: Einnahmen oder Ausgaben) und werden nur im eigenen Dialog „Kategorien“ im Kasten „Für alle Szenarien“
  angelegt, umbenannt, umgefärbt, sortiert und gelöscht (`js/categories.js`); dort stehen auch Export/Import, „Mit KI“ und
  Einmal-Link. In der Eingabe eines Szenarios sind Kategorien nur Überschriften. Je Szenario Zahlungen mit Betrag und Intervall (wöchentlich, zweiwöchentlich,
  monatlich, vierteljährlich, halbjährlich, jährlich), alles auf den Monat heruntergerechnet (Betrag × Zahlungen pro Jahr ÷ 12).
  Zahlungen lassen sich am Griff ziehen (Pointer-Events, auch per Finger) oder mit ↑/↓ verschieben, auch in eine andere Kategorie.
  Bilanz je Szenario: Statuszeile (passt / reicht nicht, was offen bleibt bzw. fehlt) und gestapelte Balken Einnahmen gegen
  Ausgaben. Geschichteter Donut der Ausgaben (innen Kategorien, außen Zahlungen; ganzer Kreis = Einnahmen, Offenes schraffiert,
  Fehlbetrag als rote Kante) mit Legende. „Deutung“ vergleicht zwei Szenarien: Wasserfall von A nach B über die Änderung je
  Kategorie – mit Einnahmen für das, was am Monatsende bleibt, sonst für die Ausgaben (rot = weniger übrig, blau = mehr übrig) –,
  dazu Tabelle getrennt nach Einnahmen und Ausgaben mit Differenzbalken und den Zahlungen, die dazukommen, wegfallen oder sich ändern
  (Zuordnung über den Namen innerhalb der Kategorie). Daten im localStorage, Export/Import aller Szenarien samt Kategorien als JSON
  (hinzufügen mit Zusammenlegen gleichnamiger Kategorien oder alles ersetzen) und Übertragung zwischen Geräten per Einmal-Link
  wie in Zeitfresser und Wohnung (`js/sync.js` mit `assets/js/sync-core.js` führt zusammen – je Feld gewinnt die neuere Änderung,
  gleichnamige Kategorien beider Geräte werden eins –, `js/transfer.js` mit `assets/js/transfer.js` verbindet).
  Neues Szenario aus Kontoumsätzen per KI: Prompt kopieren (mit den vorhandenen Kategorien, ohne Beträge), mit CSV/PDF der Bank in eine KI geben,
  Antwort einfügen oder als Datei importieren (`js/ai.js`; der Import verträgt Text um den JSON-Block, englische Intervalle, Beträge mit Minus).
  `js/state.js` Datenmodell und Rechnen, `js/editor.js` Eingabe, `js/charts.js` Bilanz und Donut, `js/compare.js` Vergleich,
  `js/dialog.js` wie im Zeitfresser.
- `/gone/` – gone: Verleih-Liste in beide Richtungen
  (Schalter „Von mir“ / „An mich“): was, wann, an wen bzw. von wem, bis wann geplant.
  Status (offen/fällig/überfällig/zurück), Filter und Suche. Daten liegen nur im localStorage des Browsers,
  Backup als JSON-Datei herunterladen und wieder einlesen. Einträge mit Startdatum in der Zukunft zeigen
  „in X Tagen · für Y Tage“. Installierbar und offline nutzbar (manifest.webmanifest, sw.js, Icons in `icons/`).
- `/meps/` – Meps: Adressbuch für Orte (Adresse und/oder Koordinaten, Titel, Beschreibung) in Kategorien. Vier Ansichten: Adressbuch (A–Z mit
  Sprungleiste, Tipp öffnet den Eintrag mit Route, Karte, Kopieren, Teilen), „In der Nähe“ (nach Entfernung vom eigenen Standort, Umkreis wählbar,
  rechnet nur auf dem Gerät), Karte (OpenStreetMap, lädt erst beim Öffnen) und Verwalten (Prüfen, Dopplungen, Daten). „Im Adressbuch suchen“ über der
  Liste filtert nach Name, Beschreibung und Adresse (alle Wörter, Akzente egal, gilt auch für Nähe und Karte) und geht nie ins Netz; das Feld neben „+ Neu“
  sucht neue Orte im Netz, erst auf Knopfdruck oder mit Enter. Ein geöffneter Ort zeigt eine kleine Karte zum Zoomen, nicht zum Verschieben. Als App installierbar (`manifest.webmanifest`, bewusst ohne Service Worker),
  mit Kurzbefehlen (`?nah`, `?neu`) und als Ziel beim Teilen aus Google Maps; „Zurück“ führt zum Adressbuch. Ein Ort kann in
  mehreren Kategorien sein, sein Punkt hat dann mehrere Farben, aber nie zugleich in einer Kategorie und einer darunter: Es bleibt die untere (`dropUpperCats`, gilt auch für Import und Abgleich). Kategorien lassen sich beliebig tief unterordnen (Feld `parent`,
  Kreise löst `sanitizeStore` auf); der Filter auf eine Kategorie zeigt alles darunter mit, „ohne Unterkategorie“ nur, was direkt in ihr liegt. Oberkategorien lassen sich ein- und ausklappen (auch alle auf einmal),
  der Zustand bleibt auf dem Gerät. Anlegen über Suche (Adresse, Koordinaten, Plus Code, Google-Maps- oder OSM-Link), Tipp in
  die Karte oder eigenen Standort. Kurzlinks (maps.app.goo.gl) löst Globalping auf, weil der Browser die Weiterleitung nicht lesen darf.
  Das Formular hat eine kleine Karte zum Setzen des Punkts und ein Feld für alles aus Google Maps; „Speichern und weiter“ geht
  Orte mit ungefährer Position nacheinander durch. „Dopplungen finden“ gruppiert Orte in einem einstellbaren Umkreis (1 m bis 5 km): zusammenlegen
  (Kategorien und Beschreibungen kommen zusammen) oder als „Keine Dopplung“ merken. Daten im localStorage, Export/Import als JSON,
  „Alles löschen“ erst nach einem Export des aktuellen Stands. Übertragung und Abgleich per Einmal-Link wie in Zeitfresser (`js/sync.js`, `js/transfer.js`); derselbe Ort und gleichnamige Kategorien
  beider Geräte werden eins. Beim Senden in eine Richtung wählt der Empfänger zwischen Zusammenführen und Ersetzen; Ersetzen
  stempelt, was wegfällt, als gelöscht, damit es auch kein drittes Gerät zurückbringt. Von Gelöschtem bleiben nur Kennung und Zeitpunkt, kein Inhalt; aus der Sicherung
  vor der letzten Übertragung fällt es ebenfalls heraus. Import aus Google Takeout als ZIP oder einzeln (`js/importer.js`): Gespeicherte Orte.json (GeoJSON),
  Listen als CSV, My Maps als KML/KMZ, je Liste eine Kategorie. In den CSV-Listen fehlen die Koordinaten; die Lage folgt ungefähr aus der
  S2-Zelle im Google-Link (`js/geo.js`) und lässt sich danach über den Namen bei Photon verbessern (eine Anfrage pro Sekunde, nur auf
  Knopfdruck). `js/map.js` zeichnet mit Leaflet (aus `wohnung/vendor/`) auf Canvas. Kein Offline-Betrieb.
- `/webstat/` – Web Statt: Prüft mit einem Klick, warum eine Website oder ein Server nicht erreichbar ist, und grenzt die Ursache ein.
  Aus dem Browser: eigene Verbindung (IPv4/IPv6 über ipify), Domain-Registrierung (RDAP über rdap.org), DNS über zwei
  DNS-over-HTTPS-Resolver (Google, Cloudflare; DNSSEC, TTL, Abweichungen), Netzbetreiber der IP (ipinfo.io), Verbindungsversuch
  aus dem Browser (no-cors, Zeitverhalten). Von außen über Globalping (Ping, TCP-Port, HTTP(S) mit Zertifikat, Messpunkte in
  Deutschland, Europa, Nordamerika, ohne Konto begrenzt). Danach eine Einschätzung mit Befunden und nächsten Schritten,
  Beobachten im Abstand von 1–30 Minuten (Verlauf als CSV), Links zu weiteren Diensten. Externe Dienste sind abschaltbar;
  letzte Ziele und Einstellungen im localStorage (`klmpfh-webstat`). `?ziel=` startet die Prüfung direkt.
- `/wohnung/` – Wohnung kaufen oder mieten: Personen (gelten für Kostenaufteilung, ein Maximum pro Monat je Person und Wünsche; faire Miete je Zimmer nach Größe, Lage und Ausstattung), Finanzierung laut Bank (max. Monatsrate, max. Darlehen, Eigenkapital, Konditionen – gilt für alle Kaufwohnungen, mit Anleitung zum Selberrechnen), dazu die Grenze für die eigenen Netto-Wohnkosten (das eigene Maximum; Kauf- und Mietwohnungen darüber werden auf Karte, im Vergleich und in den Checks markiert, beim Kauf mit der Rate, die noch passt),
  private Nebenkosten (Strom/Internet/Rundfunk, mit Zeitraum (Monat bis Jahr) und Aufteilung (gleichmäßig, Prozent, je Person,
  komplett), je Wohnung abwählbar, wenn schon in Warmmiete/Hausgeld enthalten; Heizung als eigener Posten, je Wohnung extra oder enthalten) auf der
  Übersicht. Mietwohnungen mit Kalt-/Warmmiete, Kaution und fester, Staffel- oder Indexmiete (Mietentwicklung über 10 Jahre),
  im selben Vergleich wie Kaufwohnungen. Je Kaufwohnung Kaufpreis, Nebenkosten (Grunderwerbsteuer je Bundesland), Hausgeld, WG-Zimmer mit Untermiete
  (ohne Steuer), Annuitätendarlehen mit Zinsbindung/Anschlusszins/Sondertilgung (Rate standardmäßig die max. Monatsrate der Bank). Monatsbilanz, Checks,
  Tilgungsplan, Diagramm und Vergleichstabelle. Objekt-Bewertung gegen Faustwerte (Hausgeld/m², Baujahr, Energieverbrauch und Heizung mit geschätzten Heizkosten, Grundsteuer,
  Makler, Inventar, WG-Eignung) mit Rückfragen an Makler/Verwaltung zum Kopieren und Unterlagen-Checkliste. Wünsche & Bedingungen:
  gemeinsame Liste frei formulierter Wünsche (für alle gleich oder bezogen auf einen Ort je Person), jede Person gewichtet jeden Wunsch (0–100 %) und bewertet ihn in jeder Wohnung;
  daraus Passung je Person und gemeinsam (offene Gewichtungen/Bewertungen werden angezeigt). `js/calc.js` ist die Rechenlogik, `js/app.js` die Oberfläche. Je Wohnung Status (typische Schritte bei Kauf bzw. Miete, auch „Kommt nicht in Frage“) und Tagebuch (`js/diary.js`); Aussortierte stehen auf der Übersicht zugeklappt und fehlen im Vergleich. Daten im
  localStorage, Übertragung zwischen Geräten per Einmal-Link oder JSON-Export/-Import (alles oder einzelne Wohnung). Der Einmal-Link überträgt per WebRTC alles genau einmal,
  wahlweise nur in eine Richtung oder als Abgleich in beide (je Feld gewinnt die neuere Änderung; `js/sync.js` mit `assets/js/sync-core.js` führt zusammen, `assets/js/transfer.js` verbindet, PeerJS und QR-Code kommen aus `fileshare/vendor/`). Angebote lassen sich per KI übernehmen:
  Prompt auf der Wohnungsseite kopieren, Antwort (JSON) dort einfügen (`js/offer.js`: Felder, Prompt und Einlesen). Wichtige Orte der Personen (Arbeit, Familie …) und die Wünsche gehen in den Prompt (eindeutig Erfülltes wird vorausgefüllt; Wünsche mit Ort je Person haben dort je Person eine Kennung, Namen stehen nicht darin);
  Entfernungen zu den Orten und zur nächsten U-/S-Bahn stehen je Wohnung und im Vergleich. Karte der Wohnungen und wichtigen Orte auf der Übersicht (`js/map.js`, Leaflet in `vendor/`, Kacheln von tile.openstreetmap.de):
  lädt erst nach Zustimmung, weil die Adressen zum Finden an Photon (photon.komoot.io, `js/geo.js`, höchstens eine Anfrage pro Sekunde) gehen. Jede Adresse wird nur einmal gesucht, die Koordinaten stehen danach bei der Wohnung bzw. beim Ort (`geo`, auch im Abgleich und Export).
  Beträge tragen ihre Bezugsgröße: „für alle“ (ganze Wohnung) oder „für <Name>“ (was nach den Beiträgen der anderen bei der Person „Ich“ bleibt).
  Jede Wohnung hat ein kleines Bild zum Wiedererkennen (`js/look.js`): ein Inline-SVG aus wenigen Angaben im Feld `look`
  (Farbton, Muster, Gebäudeart, Etage, Geschosse, Balkon, Garten) statt einer Bilddatei. Neue Wohnungen bekommen Farbe und Muster,
  die sich möglichst von den vorhandenen abheben; die KI füllt Gebäudeart, Etage, Balkon und Garten aus dem Angebot, im Bereich
  „Objekt“ lässt sich alles ändern. Die Farbe erscheint auch im Vergleich und auf der Karte.
- `/projektzeit/` – Projektzeit: Arbeitszeit je Kunde/Projekt live starten, pausieren und stoppen (mehrere Pausen je Eintrag).
  Je Eintrag Kunde/Projekt, Details, Ort (z. B. Zuhause – für die Steuer), Beginn und Ende mit Tag und Uhrzeit. Bei laufender Uhr
  lässt sich der Beginn direkt unter der Uhr ändern (Feld oder −5/−15/−30/−60 Min, Hinweis bei Überschneidung); bei stehender Uhr
  leert „Reset“ die Angaben für den nächsten Start (Ort wieder „Zuhause“, mit Rückgängig). Die Kacheln lassen sich einklappen
  (bei der Uhr nur die Angaben; Zustand in localStorage „projektzeit-ui“), zugeklappt mit kurzer Zusammenfassung. Abrechnungsstatus
  mit Verlauf (jede Änderung mit Zeitpunkt): Intern (nie in eine Rechnung, z. B. Buchhaltung), Offen, Für Rechnung vorgesehen,
  Abgerechnet (optional mit Rechnungsnummer; danach erledigt und standardmäßig ausgeblendet). Geld ist freiwillig: €/h, pauschal oder nichts,
  je Eintrag oder für ein ganzes Projekt hinterlegt (Stundensatz für alle Einträge ohne eigene Angabe, Pauschale einmal für das Projekt und
  in Summen getrennt ausgewiesen; interne Zeit zählt nicht mit). Ein üblicher Stundensatz in den Einstellungen ist nur Vorlage: Er steht im Feld, sobald man €/h wählt. Gerechnet wird mit ganzen Minuten. Ändert sich der Satz eines Projekts, behält Abgerechnetes
  den alten, die übrigen Einträge auf Wunsch auch. Projekte stehen überall, wo man sie eintragen kann, zur Schnellauswahl unter dem Feld. Übersicht je Monat/Jahr/alles mit
  Status- und Kundenfilter, gestapeltem Säulendiagramm Stunden je Tag/Monat nach Status (Tooltip, Tabellenansicht), Summen je Kunde
  und je Ort samt Arbeitstagen je Ort (Ort mit der meisten Zeit am Tag, z. B. für die Homeoffice-Pauschale). Die Liste „Einträge“
  hat einen eigenen Filter (Zeitraum, Status, Kunde, Suche in Details/Kunde/Ort/Rechnung), unabhängig von der Übersicht. Beide Filter
  merken sich ihre Einstellung in „projektzeit-ui“ (ohne den angezeigten Monat – geöffnet wird immer der aktuelle Zeitraum); Sammel-Aktionen
  (offen → vorgesehen, vorgesehen → abgerechnet) und CSV-Export gelten für die Einträge dieser Liste. Einträge nachtragen/bearbeiten
  im Dialog. Daten im localStorage, JSON-Sicherung und -Import (fügt hinzu, gleiche id: neuere Fassung gewinnt).
  Installierbar (manifest.webmanifest, sw.js wie in Sport): Das Homescreen-Symbol öffnet `?start&quelle=app` und startet die Uhr
  (abschaltbar), Shortcuts für Start/Pause/Stopp, Startlink je Kunde. Optional eine stehende Benachrichtigung, solange die Uhr läuft,
  mit Pause/Weiter/Stopp: Der Service Worker legt den Befehl mit Uhrzeit in IndexedDB ab, die Seite übernimmt ihn beim nächsten
  Öffnen. `js/store.js` Datenmodell und Rechnen, `js/app.js` Oberfläche.
- `/zauberkloppen/` – Szenario-Generator für Fantasy-Rollenspiele.
- `/zeitfresser/` – Zeitfresser: Wochenanalyse, wohin die Zeit geht. Themen mit Wert pro Woche oder pro Tag
  an gewählten Wochentagen, darunter eine Ebene Unterpunkte; nicht zugeordnete Zeit wird schraffiert gezeigt,
  Überschreitungen pulsieren rot. Ein Thema ohne eigenen Wert übernimmt die Summe seiner Unterpunkte;
  ein Tageswert gilt je Tag für sich, der Rest eines Wochenwerts wird flexibel auf die Tage verteilt (blasser schraffiert). Verschieben per Drag & Drop oder ↑/↓, 12 Themenfarben zur Auswahl.
  Je Szenario Stunden pro Tag und Wochentage (z. B. nur Mo–Fr), die für alle Themen gelten.
  Kreisdiagramm (innen Themen, außen Unterpunkte) und Balken je Wochentag. Mehrere Szenarien, gespeichert im localStorage,
  Übertragung zwischen Geräten per Einmal-Link wie in Wohnung (`js/sync.js`, `js/transfer.js`) oder JSON-Export/-Import je Szenario.
  Je Szenario wählbar: „Woche mit Tagen“ oder „Gesamtzeit ohne Tage“ (`mode: 'total'`, `totalHours`) – dann gibt es nur Stunden
  insgesamt, keine Tagesbalken auf der Seite und im Bild-Export. Hover oder Fokus auf einen Eintrag der Liste hebt ihn in den
  Diagrammen hervor wie Hover dort.

## Entwicklung

Reines statisches HTML/CSS/JS, kein Build-Schritt nötig. Dateien direkt im Browser
öffnen oder lokal servieren, z. B. mit `npx serve` oder `python -m http.server`.

Idee von klmpfh, code von Claude
