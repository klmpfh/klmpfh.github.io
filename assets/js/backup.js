/* Backup für alles: packt die Daten aller Seiten aus dem localStorage in eine ZIP-Datei.
 * Eingebunden nur auf der Startseite, den Menüpunkt dazu setzt nav.js.
 *
 * In der ZIP liegen:
 *   <seite>.json     je Seite mit Import genau die Form, die ihr eigener Import liest
 *   alles-roh.json   der komplette localStorage, auch Einstellungen und Seiten ohne Import
 *   LIESMICH.txt     was wozu gehört und wie es zurückkommt
 * Eine neue Seite steckt von selbst in alles-roh.json. Hat sie einen Import, gehört sie
 * zusätzlich in die Liste PAGES; ändert sich dort das Exportformat, muss es hier mit.
 */
var KLMPFH_BACKUP = (function () {
    'use strict';

    /* build(Daten unter key, Zeitpunkt, get) liefert den Inhalt der Datei; get(Schlüssel) liest
       weitere Daten. Nicht dabei sind die Zeitstempel für den Geräteabgleich (stamps),
       die Importe brauchen sie nicht und in alles-roh.json stehen sie. */
    var PAGES = [
        // Steht nur unter einem der oldKeys etwas, war die Seite seit der letzten Umstellung noch nicht im Einsatz. Ihr Import kennt alle drei Formen.
        { file: 'boty', label: 'Bingo of the Year', key: 'klmpfh-boty-3', oldKeys: ['klmpfh-boty-2', 'klmpfh-boty'], build: function (d, now) {
            return { app: 'boty', version: d.version || 1, exportedAt: now, cards: d.cards || [] };
        } },
        { file: 'dilemma', label: 'Dilemma', key: 'klmpfh-dilemma', build: function (d) {
            return { app: 'dilemma', version: 1, dilemmas: list(d.dilemmas) };
        } },
        { file: 'geldkugel', label: 'Geldkugel', key: 'klmpfh-geldkugel', build: function (d, now) {
            return { app: 'geldkugel', version: 1, exportedAt: now, categories: list(d.categories), scenarios: list(d.scenarios) };
        } },
        { file: 'gone', label: 'gone', key: 'klmpfh-verliehen', build: function (d, now, get) {
            return { app: 'gone', version: 6, exported: now, items: list(d), things: get('klmpfh-verliehen-dinge') || [] };
        } },
        { file: 'kwidt', label: 'Kwidt', key: 'quitt-v1', build: function (d) {
            return {
                app: 'quitt', version: 1, groups: Object.keys(d.groups).map(function (id) { return d.groups[id]; }),
                me: d.me || {}, contacts: d.contacts || {}, offsets: d.offsets || {}
            };
        } },
        { file: 'meps', label: 'Meps', key: 'klmpfh-meps', build: function (d, now) {
            return { app: 'klmpfh-meps', version: 1, exported: now, cats: list(d.cats), points: list(d.points), apart: d.apart || {} };
        } },
        { file: 'projektzeit', label: 'Projektzeit', key: 'projektzeit', build: function (d, now) {
            return { app: 'projektzeit', version: 1, exportiert: now, entries: list(d.entries), projekte: d.projekte || [], stundensatz: (d.settings || {}).stundensatz || 0 };
        } },
        { file: 'wohnung', label: 'Wohnung', key: 'klmpfh-wohnung', build: function (d, now) {
            list(d.flats);
            var out = Object.assign({ app: 'wohnungskauf', version: 1, exported: now }, d);
            delete out.stamps;
            return out;
        } },
        { file: 'zeitfresser', label: 'Zeitfresser', key: 'klmpfh-zeitfresser', build: function (d, now) {
            return { app: 'zeitfresser', version: 1, exportedAt: now, scenarios: list(d.scenarios) };
        } }
    ];

    function list(x) {
        if (!Array.isArray(x)) throw new Error('Unerwartete Form');
        return x;
    }

    /* ---------- ZIP (unkomprimiert, ohne Bibliothek) ---------- */

    var CRC = [];
    for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        CRC[n] = c >>> 0;
    }

    function crc32(bytes) {
        var crc = 0xffffffff;
        for (var i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
        return (crc ^ 0xffffffff) >>> 0;
    }

    /** Kopfdaten aus [Bytes je Feld, Wert]-Paaren. */
    function header(fields) {
        var size = fields.reduce(function (sum, f) { return sum + f[0]; }, 0);
        var view = new DataView(new ArrayBuffer(size)), at = 0;
        fields.forEach(function (f) {
            if (f[0] === 2) view.setUint16(at, f[1], true); else view.setUint32(at, f[1], true);
            at += f[0];
        });
        return new Uint8Array(view.buffer);
    }

    /** files: [{ name, text }] → Blob */
    function zip(files, now) {
        var enc = new TextEncoder(), parts = [], dir = [], offset = 0, dirSize = 0;
        var time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
        var day = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
        files.forEach(function (f) {
            var name = enc.encode(f.name), data = enc.encode(f.text);
            // Version 2.0, Namen in UTF-8 (0x0800), Methode 0 = unkomprimiert
            var common = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, day], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
            var local = header([[4, 0x04034b50]].concat(common));
            var entry = header([[4, 0x02014b50], [2, 20]].concat(common, [[2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]));
            parts.push(local, name, data);
            dir.push(entry, name);
            offset += local.length + name.length + data.length;
            dirSize += entry.length + name.length;
        });
        var end = header([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, dirSize], [4, offset], [2, 0]]);
        return new Blob(parts.concat(dir, [end]), { type: 'application/zip' });
    }

    /* ---------- Inhalt ---------- */

    function readme(now, done, failed) {
        return [
            'Backup von klmpfh, ' + now.toLocaleString('de-DE'),
            'Quelle: ' + location.href.split(/[?#]/)[0],
            '',
            'Enthalten ist, was in diesem einen Browser gespeichert war. Andere Geräte und Browser haben eigene Daten,',
            'auf iPhone und iPad auch jede App auf dem Home-Bildschirm (dort in der App selbst exportieren).',
            '',
            'EINZELNE SEITE ZURÜCKHOLEN',
            'ZIP entpacken, die Seite öffnen und dort über den Import die passende Datei wählen:',
            done.length ? done.map(function (p) { return '  ' + p.file + '.json  →  ' + p.label; }).join('\r\n') : '  (keine)',
            failed.length ? '\r\nNicht als eigene Datei möglich, weil die gespeicherten Daten unerwartet aussehen (sie stehen in alles-roh.json): ' +
                failed.map(function (p) { return p.label; }).join(', ') : '',
            'ALLES ANDERE: alles-roh.json',
            'Der komplette Speicher (localStorage) aller Seiten unter "localStorage", je Schlüssel ein Eintrag. Nur dort stehen',
            'Sport, Web Statt, Einstellungen und Ansichten sowie die Zeitstempel für den Abgleich zwischen Geräten ("stamps").',
            'Schlüssel, deren Name nicht zur Seite passt: "quitt-v1" = Kwidt, "klmpfh-verliehen…" = gone. Endung "-vorher" = Stand',
            'vor der letzten Übertragung.',
            'Zurückspielen (Browser-Konsole auf der Startseite, überschreibt Vorhandenes), data = Inhalt der Datei:',
            '  Object.entries(data.localStorage).forEach(([k, v]) => localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)))',
            ''
        ].join('\r\n');
    }

    /** Liest alles und liefert { files, pages } oder null, wenn nichts gespeichert ist. */
    function collect(now) {
        var raw = {}, done = [], failed = [], files = [];
        Object.keys(localStorage).sort().forEach(function (key) {
            var text = localStorage.getItem(key);
            raw[key] = text;
            // Nur Objekte und Listen auflösen: So bleibt beim Zurückspielen eindeutig, was Text war.
            if (/^\s*[{[]/.test(text)) try { raw[key] = JSON.parse(text); } catch (e) { /* bleibt Text */ }
        });
        if (!Object.keys(raw).length) return null;
        function get(key) { return raw[key] && typeof raw[key] === 'object' ? raw[key] : null; }
        PAGES.forEach(function (p) {
            var key = [p.key].concat(p.oldKeys || []).find(function (k) { return raw[k] !== undefined; });
            if (!key) return;
            try {
                files.push({ name: p.file + '.json', text: JSON.stringify(p.build(get(key), now.toISOString(), get), null, 2) });
                done.push(p);
            } catch (e) {
                console.warn('Backup: ' + p.label, e);
                failed.push(p);
            }
        });
        files.push({ name: 'alles-roh.json', text: JSON.stringify({ app: 'klmpfh-backup', version: 1, exported: now.toISOString(), localStorage: raw }, null, 2) });
        files.unshift({ name: 'LIESMICH.txt', text: '\uFEFF' + readme(now, done, failed) });
        return { files: files, pages: done.length };
    }

    /** Lädt das Backup herunter und liefert eine kurze Meldung für den Menüpunkt. */
    function run() {
        var now = new Date(), found;
        try { found = collect(now); } catch (e) {
            console.error('Backup', e);
            return 'Backup nicht möglich, Speicher gesperrt';
        }
        if (!found) return 'Noch nichts zum Sichern da';
        var stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()]
            .map(function (x) { return String(x).padStart(2, '0'); }).join('-');
        var a = document.createElement('a');
        a.href = URL.createObjectURL(zip(found.files, now));
        a.download = 'klmpfh-backup-' + stamp + '.zip';
        a.style.display = 'none';
        // Sonst hält nav.js das für einen Klick neben das Menü und schließt es samt Meldung.
        a.addEventListener('click', function (e) { e.stopPropagation(); });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
        return '✓ Backup erstellt (' + found.pages + (found.pages === 1 ? ' Seite' : ' Seiten') + ' + Rohdaten)';
    }

    return { run: run, collect: collect, zip: zip };
})();
