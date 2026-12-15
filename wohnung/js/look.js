/* Wohnung – Bild je Wohnung (ohne DOM-Zugriff).
   Statt eines Fotos bekommt jede Wohnung ein kleines, gezeichnetes Bild: ein Haus
   in einer eigenen Farbe vor einem eigenen Muster. Gespeichert werden nur ein paar
   Angaben (flat.look), das Bild entsteht jedes Mal neu als SVG – so bleibt der
   Speicher klein und nichts muss geladen werden.

   flat.look = { hue, pattern, building, floor, floors, balcony, garden }, alle optional:
     hue      Farbton 0–359 – Farbe und Muster machen die Wohnung wiedererkennbar
     pattern  Muster im Hintergrund (PATTERNS)
     building Gebäudeart (BUILDINGS), sonst aus dem Baujahr
     floor    Etage der Wohnung (0 = Erdgeschoss), die Fenster leuchten gelb
     floors   Geschosse des Hauses
     balcony, garden  true/false
   Fehlt etwas, kommt es fest aus der Kennung der Wohnung (gleiche Wohnung = gleiches
   Bild auf jedem Gerät). Die KI kann Gebäudeart, Etage, Geschosse, Balkon und Garten
   aus dem Angebot mitliefern (Feld "look" in offer.js). Neue Wohnungen bekommen über
   pick() Farbe und Muster, die sich von den vorhandenen möglichst abheben.

   Farben kommen aus CSS-Variablen (.look in style.css), damit das Bild im hellen und
   im dunklen Design passt; im SVG steht nur der Farbton (--look-h). */
var LOOK = (function () {
    'use strict';

    var PATTERNS = [['dots', 'Punkte'], ['stripes', 'Streifen'], ['grid', 'Gitter'], ['waves', 'Wellen'],
        ['zigzag', 'Zickzack'], ['checks', 'Karo'], ['rings', 'Kreise'], ['plain', 'ohne']];
    var BUILDINGS = [['altbau', 'Altbau'], ['neubau', 'Neubau'], ['hochhaus', 'Hochhaus'], ['haus', 'Haus']];
    var FIELDS = ['hue', 'pattern', 'building', 'floor', 'floors', 'balcony', 'garden'];
    var seq = 0;   // eindeutige Kennungen für die Muster im SVG

    function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
    function has(list, key) { return list.some(function (o) { return o[0] === key; }); }
    function int(v, min, max) {
        var x = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : v;
        return typeof x === 'number' && isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : null;
    }
    function bool(v) {
        if (v === true || v === false) return v;
        if (typeof v === 'string') { var s = v.trim().toLowerCase(); if (/^(ja|true|yes)$/.test(s)) return true; if (/^(nein|false|no)$/.test(s)) return false; }
        return null;
    }

    /** Nur gültige Angaben; null, wenn nichts übrig bleibt. */
    function normalize(raw) {
        if (!isObj(raw)) return null;
        var out = {};
        var hue = int(raw.hue, -100000, 100000);
        if (hue !== null) out.hue = ((hue % 360) + 360) % 360;
        if (has(PATTERNS, raw.pattern)) out.pattern = raw.pattern;
        var b = typeof raw.building === 'string' ? raw.building.trim().toLowerCase() : '';
        var hit = BUILDINGS.find(function (o) { return o[0] === b || o[1].toLowerCase() === b; });
        if (hit) out.building = hit[0];
        var floor = int(raw.floor, 0, 60), floors = int(raw.floors, 1, 60);
        if (floor !== null) out.floor = floor;
        if (floors !== null) out.floors = floors;
        ['balcony', 'garden'].forEach(function (k) { var v = bool(raw[k]); if (v !== null) out[k] = v; });
        return Object.keys(out).length ? out : null;
    }

    /** FNV-1a: feste Zahl aus der Kennung. */
    function hash(s) {
        var h = 2166136261;
        s = String(s || '');
        for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
        return h >>> 0;
    }

    /** Alle Angaben, Fehlendes aus der Kennung bzw. dem Baujahr. */
    function resolve(flat) {
        var own = normalize(flat && flat.look) || {}, h = hash(flat && flat.id);
        var year = flat && Number(flat.year);
        var building = own.building || (year > 1000 ? (year < 1950 ? 'altbau' : 'neubau') : (h >>> 5) & 1 ? 'altbau' : 'neubau');
        var base = { altbau: 4, neubau: 5, hochhaus: 12, haus: 2 }[building];
        var floors = own.floors || Math.max(base, own.floor != null ? own.floor + 1 : 0);
        if (own.floor != null && own.floor >= floors) floors = own.floor + 1;
        return {
            hue: own.hue != null ? own.hue : h % 360,
            pattern: own.pattern || PATTERNS[(h >>> 9) % (PATTERNS.length - 1)][0],   // "ohne" nur auf Wunsch
            building: building,
            floor: own.floor != null ? own.floor : null,
            floors: floors,
            balcony: !!own.balcony,
            garden: !!own.garden
        };
    }

    /** Farbe und Muster, die sich von den anderen Wohnungen möglichst abheben. */
    function pick(others) {
        var used = (others || []).map(resolve);
        var best = null;
        var offset = Math.random() * 360;
        for (var i = 0; i < 36; i++) {
            var hue = Math.round(offset + i * 10) % 360;
            var gap = used.reduce(function (m, u) { var d = Math.abs(u.hue - hue); return Math.min(m, Math.min(d, 360 - d)); }, 360);
            if (!best || gap > best.gap) best = { hue: hue, gap: gap };
        }
        var counts = PATTERNS.slice(0, -1).map(function (p) {
            return { key: p[0], n: used.filter(function (u) { return u.pattern === p[0]; }).length, r: Math.random() };
        }).sort(function (a, b) { return a.n - b.n || a.r - b.r; });
        return { hue: best.hue, pattern: counts[0].key };
    }

    /* ---------- Zeichnen (Koordinaten 0–64) ---------- */

    function attrs(o) {
        return Object.keys(o).map(function (k) { return k + '="' + o[k] + '"'; }).join(' ');
    }
    function rect(x, y, w, h, cls, extra) {
        return '<rect ' + attrs(Object.assign({ x: +x.toFixed(2), y: +y.toFixed(2), width: +w.toFixed(2), height: +h.toFixed(2), class: cls }, extra || {})) + '/>';
    }

    function patternDef(id, kind) {
        var tile = {
            dots: [8, 8, '<circle cx="4" cy="4" r="1.7" class="lk-pat"/>'],
            stripes: [8, 8, '<rect width="3.2" height="8" class="lk-pat"/>', 'rotate(45)'],
            grid: [8, 8, '<path d="M0 0.6H8M0.6 0V8" class="lk-pat-line"/>'],
            waves: [12, 7, '<path d="M0 4.5Q3 1 6 4.5T12 4.5" class="lk-pat-line"/>'],
            zigzag: [8, 8, '<path d="M0 6L4 2L8 6" class="lk-pat-line"/>'],
            checks: [8, 8, '<rect width="4" height="4" class="lk-pat"/><rect x="4" y="4" width="4" height="4" class="lk-pat"/>'],
            rings: [10, 10, '<circle cx="5" cy="5" r="3" class="lk-pat-line"/>']
        }[kind];
        if (!tile) return '';
        return '<pattern id="' + id + '" patternUnits="userSpaceOnUse" width="' + tile[0] + '" height="' + tile[1] + '"' +
            (tile[3] ? ' patternTransform="' + tile[3] + '"' : '') + '>' + tile[2] + '</pattern>';
    }

    /** Fenster einer Etage; lit = Etage der Wohnung. */
    function win(x, y, w, h, lit) { return rect(x, y, w, h, lit ? 'lk-lit' : 'lk-win'); }

    var GROUND = 58;

    function building(L) {
        var out = '', b = L.building, shown, fh, x0, x1, top, i, row, cols;
        // Etage der Wohnung auf die gezeichneten Geschosse abbilden (bei vielen Geschossen gestaucht)
        function litRow(shownFloors) {
            if (L.floor === null) return -1;
            return L.floors <= shownFloors ? L.floor : Math.round(L.floor / Math.max(1, L.floors - 1) * (shownFloors - 1));
        }

        if (b === 'haus') {
            shown = Math.min(3, L.floors); fh = 10; x0 = 16; x1 = 48; top = GROUND - shown * fh;
            out += rect(x0, top, x1 - x0, shown * fh, 'lk-house');
            out += '<path d="M' + (x0 - 5) + ' ' + (top + 1) + 'L32 ' + (top - 15) + 'L' + (x1 + 5) + ' ' + (top + 1) + 'Z" class="lk-roof"/>';
            row = litRow(shown);
            for (i = 0; i < shown; i++) {
                var y = GROUND - (i + 1) * fh + 2.5;
                if (i === 0) { out += win(20, y, 7, 6, row === 0) + rect(34, y - 0.5, 6, 8.5, 'lk-door'); }
                else out += win(20, y, 7, 6, row === i) + win(37, y, 7, 6, row === i);
            }
            if (L.balcony) out += balcony(x1, GROUND - balconyRow(row, shown) * fh - 0.4, 1);
            return out;
        }

        if (b === 'hochhaus') {
            shown = Math.min(14, L.floors); fh = 3.6; x0 = 23; x1 = 41; top = GROUND - shown * fh - 1;
            out += rect(x0, top, x1 - x0, shown * fh + 1, 'lk-house');
            out += rect(30, top - 4, 1.2, 4, 'lk-house');   // Antenne
            row = litRow(shown);
            for (i = 0; i < shown; i++) {
                cols = [25.5, 30.5, 35.5];
                for (var c = 0; c < cols.length; c++) out += win(cols[c], GROUND - (i + 1) * fh + 0.9, 3, 1.9, row === i);
            }
            if (L.balcony) out += balcony(x1, GROUND - balconyRow(row, shown) * fh - 0.2, 0.55);
            return out;
        }

        if (b === 'neubau') {
            shown = Math.min(7, L.floors); fh = 6.4; x0 = 10; x1 = 54; top = GROUND - shown * fh - 1.5;
            out += rect(x0, top, x1 - x0, shown * fh + 1.5, 'lk-house');
            row = litRow(shown);
            for (i = 0; i < shown; i++) {
                var by = GROUND - (i + 1) * fh + 1.6;
                if (i === 0) out += win(13, by, 12, 3.4, row === 0) + rect(29, by - 0.4, 6, fh - 1.2, 'lk-door') + win(39, by, 12, 3.4, row === 0);
                else out += win(13, by, 38, 3.4, row === i);
            }
            if (L.balcony) out += balcony(x1, GROUND - balconyRow(row, shown) * fh - 0.4, 0.75);
            return out;
        }

        // Altbau: Fenster in drei Achsen, Gesims oben
        shown = Math.min(6, L.floors); fh = 8; x0 = 14; x1 = 50; top = GROUND - shown * fh - 2;
        out += rect(x0, top, x1 - x0, shown * fh + 2, 'lk-house');
        out += rect(x0 - 2.5, top - 2.5, x1 - x0 + 5, 3, 'lk-roof');
        row = litRow(shown);
        for (i = 0; i < shown; i++) {
            var ay = GROUND - (i + 1) * fh + 1.6;
            if (i === 0) out += win(18, ay, 6, 5.5, row === 0) + rect(29.5, ay - 0.6, 5, fh - 1, 'lk-door') + win(40, ay, 6, 5.5, row === 0);
            else out += win(18, ay, 6, 5.5, row === i) + win(29, ay, 6, 5.5, row === i) + win(40, ay, 6, 5.5, row === i);
        }
        if (L.balcony) out += balcony(x1, GROUND - balconyRow(row, shown) * fh - 0.4, 1);
        return out;
    }

    /** Balkon an der Etage der Wohnung, ohne bekannte Etage im 1. OG (bei eingeschossigen Häusern im EG). */
    function balconyRow(row, shown) { return row >= 0 ? row : Math.min(1, shown - 1); }

    /** Balkon rechts am Haus auf Höhe der Etage (y = Unterkante), s = Größe. */
    function balcony(x, y, s) {
        return rect(x - 1, y - 0.8, 7 * s + 1, 1.6, 'lk-rail') +
            '<path d="M' + x + ' ' + (y - 4.5 * s) + 'H' + (x + 7 * s) + 'V' + (y - 0.8) + '" class="lk-rail-line"/>';
    }

    function ground(L) {
        if (!L.garden) return rect(0, GROUND, 64, 64 - GROUND, 'lk-ground');
        return rect(0, GROUND, 64, 64 - GROUND, 'lk-garden') +
            '<circle cx="7" cy="' + (GROUND - 8) + '" r="5.5" class="lk-tree"/>' + rect(6.2, GROUND - 4, 1.6, 4, 'lk-trunk') +
            '<circle cx="57" cy="' + (GROUND - 4.5) + '" r="3.5" class="lk-tree"/>';
    }

    /** SVG als Text. o: { size (px), title, cls } */
    function svg(flat, o) {
        o = o || {};
        var L = resolve(flat), id = 'lk' + (++seq);
        var pat = patternDef(id, L.pattern);
        var size = o.size || 48;
        return '<svg class="look' + (o.cls ? ' ' + o.cls : '') + '" viewBox="0 0 64 64" width="' + size + '" height="' + size + '"' +
            ' style="--look-h:' + L.hue + '" ' + (o.title ? 'role="img" aria-label="' + String(o.title).replace(/[&<>"]/g, '') + '"' : 'aria-hidden="true"') +
            ' focusable="false">' +
            (pat ? '<defs>' + pat + '</defs>' : '') +
            rect(0, 0, 64, 64, 'lk-bg') + (pat ? rect(0, 0, 64, 64, '', { fill: 'url(#' + id + ')' }) : '') +
            building(L) + ground(L) +
            '</svg>';
    }

    /** Kurzbeschreibung fürs Bild, z. B. "Altbau, 3. OG, Balkon". */
    function describe(flat) {
        var L = resolve(flat), parts = [BUILDINGS.find(function (b) { return b[0] === L.building; })[1]];
        if (L.floor !== null) parts.push(L.floor === 0 ? 'Erdgeschoss' : L.floor + '. OG');
        if (L.balcony) parts.push('Balkon');
        if (L.garden) parts.push('Garten');
        return parts.join(', ');
    }

    return { PATTERNS: PATTERNS, BUILDINGS: BUILDINGS, FIELDS: FIELDS, normalize: normalize, resolve: resolve, pick: pick, svg: svg, describe: describe };
})();
