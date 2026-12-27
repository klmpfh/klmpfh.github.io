'use strict';

/* =============================================================================
 * Projektzeit – Datenmodell, Speichern, Rechnen (ohne Oberfläche)
 * -----------------------------------------------------------------------------
 * Zustand (localStorage "projektzeit"):
 *   {
 *     version: 1,
 *     entries: [Eintrag],
 *     projekte: [{ name, geld, updated }],     Geld je Projekt (name = kunde der Einträge)
 *     next: { kunde, ort, status, details, geld },   Vorlage für den nächsten Start
 *     settings: { autostart, notify, stundensatz }   stundensatz: Vorlage in Euro, 0 = keine
 *   }
 * Eintrag:
 *   { id, kunde, details, ort, status, rechnung, geld, verlauf, start, end,
 *     pausen: [{ start, end }], updated }
 *   start/end als ISO-Zeitstempel; end = null heißt: läuft gerade. Höchstens
 *   ein Eintrag läuft. Eine Pause mit end = null heißt: gerade in Pause (nur
 *   beim laufenden Eintrag, immer die letzte). updated = ms, für den Import
 *   (neuere Fassung gewinnt).
 *   status (Abrechnung): "intern" (nie in eine Rechnung, z. B. Buchhaltung),
 *   "offen" (noch nicht entschieden), "vorgesehen" (kommt in eine Rechnung),
 *   "abgerechnet" (steht in einer Rechnung – damit erledigt; Bezahlung spielt
 *   hier keine Rolle). rechnung = optionale Rechnungsnummer. verlauf =
 *   [{ status, at, rechnung? }], jede Statusänderung mit Zeitpunkt.
 * Geld (freiwillig):
 *   { art: "stunde" | "pauschal" | "keins", betrag } in Euro. Beim Eintrag heißt
 *   null: wie beim Projekt hinterlegt (dort nichts = kein Betrag), "keins":
 *   ausdrücklich ohne Betrag. betrag 0 = noch nicht eingetragen. Beim Projekt
 *   gilt "stunde" für jeden seiner Einträge ohne eigene Angabe, "pauschal"
 *   einmal für das ganze Projekt; null = nichts (bleibt mit updated stehen,
 *   damit ein Import Gelöschtes nicht zurückbringt).
 * ========================================================================== */

var PZ = window.PZ || (window.PZ = {});

PZ.STORAGE_KEY = 'projektzeit';
PZ.HOME = 'Zuhause';

/** Reihenfolge = Reihenfolge im Diagramm (unten → oben) und der Farben. */
PZ.STATUSES = ['offen', 'vorgesehen', 'abgerechnet', 'intern'];
PZ.STATUS_LABEL = {
    offen: 'Offen',
    vorgesehen: 'Für Rechnung vorgesehen',
    abgerechnet: 'Abgerechnet',
    intern: 'Intern'
};
PZ.STATUS_SHORT = { offen: 'Offen', vorgesehen: 'Vorgesehen', abgerechnet: 'Abgerechnet', intern: 'Intern' };

function validStatus(v) { return PZ.STATUSES.indexOf(v) !== -1 ? v : null; }

/* ---------- Hilfen ---------- */

PZ.now = function () { return Date.now(); };
PZ.iso = function (ms) { return new Date(ms).toISOString(); };
PZ.ms = function (iso) { return iso ? Date.parse(iso) : NaN; };

PZ.newId = function () {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
};

function pad(n) { return (n < 10 ? '0' : '') + n; }
PZ.pad = pad;

/** "YYYY-MM-DD" in lokaler Zeit. */
PZ.dayKey = function (ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
};

/** Wert für <input type="datetime-local">: "YYYY-MM-DDTHH:MM" lokal. */
PZ.toLocalInput = function (ms) {
    if (!isFinite(ms)) return '';
    var d = new Date(ms);
    return PZ.dayKey(ms) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
};

PZ.fromLocalInput = function (str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(str || '');
    if (!m) return NaN;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
};

PZ.fmtTime = function (ms) {
    var d = new Date(ms);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
};

PZ.fmtDate = function (ms) {
    return new Date(ms).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
};

/** Dauer als "H:MM" (Minuten abgerundet). */
PZ.fmtDur = function (ms) {
    var min = Math.max(0, Math.floor(ms / 60000));
    return Math.floor(min / 60) + ':' + pad(min % 60);
};

/** Dauer als "H:MM:SS" für die laufende Uhr. */
PZ.fmtClock = function (ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    return Math.floor(s / 3600) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60);
};

/** Dezimalstunden mit Komma, z. B. "1,75". */
PZ.fmtHours = function (ms) {
    return (Math.max(0, ms) / 3600000).toFixed(2).replace('.', ',');
};

/* ---------- Geld ---------- */

/** Betrag zum Eintippen und Lesen: "80", "80,50", "1.200". */
PZ.fmtBetrag = function (n) {
    return n.toLocaleString('de-DE', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
};

/** Summe in Cent als "1.240,00 €". */
PZ.fmtCent = function (cent) {
    return (cent / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '\u00a0€';
};

/** "80", "80,50", "80.5", "1.200", "1.200,50 €" → Zahl größer 0, sonst NaN. */
PZ.parseBetrag = function (text) {
    var s = str(text).replace(/[\s€]/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '');
    s = s.replace(',', '.');
    var n = /^\d{1,8}(\.\d{1,2})?$/.test(s) ? Number(s) : NaN;
    return n > 0 ? n : NaN;
};

/** Euro mit höchstens zwei Nachkommastellen, 0 bei allem Unbrauchbaren. */
function normBetrag(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

function normGeld(g) {
    if (!g || ['stunde', 'pauschal', 'keins'].indexOf(g.art) === -1) return null;
    return { art: g.art, betrag: g.art === 'keins' ? 0 : normBetrag(g.betrag) };
}

function normProjekt(p) {
    var name = p && typeof p === 'object' ? str(p.name).trim() : '';
    if (!name) return null;
    var geld = normGeld(p.geld);
    return { name: name, geld: geld && geld.betrag ? geld : null, updated: typeof p.updated === 'number' && isFinite(p.updated) ? p.updated : 0 };
}

PZ.sameGeld = function (a, b) {
    return a && b ? a.art === b.art && a.betrag === b.betrag : !a && !b;
};

/** Kurz zum Lesen: "80 €/h", "200 € pauschal". */
PZ.geldText = function (g) {
    if (!g || g.art === 'keins') return '';
    if (!g.betrag) return 'Betrag fehlt';
    return PZ.fmtBetrag(g.betrag) + (g.art === 'stunde' ? '\u00a0€/h' : '\u00a0€ pauschal');
};

function findProjekt(state, name) {
    return state.projekte.filter(function (p) { return p.name === name; })[0] || null;
}

/** Beim Projekt hinterlegtes Geld oder null. */
PZ.projektGeld = function (state, name) {
    var p = name ? findProjekt(state, name) : null;
    return p ? p.geld : null;
};

/** Was für einen Eintrag gilt: null oder { art, betrag, projekt }. projekt = true
 *  heißt vom Projekt übernommen; mit art "pauschal" steckt der Eintrag dann in der
 *  Projektpauschale und hat selbst keinen Betrag. Interne Zeit zählt beim Projekt nicht. */
PZ.geldOf = function (state, e) {
    if (e.geld) return e.geld.art === 'keins' ? null : { art: e.geld.art, betrag: e.geld.betrag, projekt: false };
    var g = e.status === 'intern' ? null : PZ.projektGeld(state, e.kunde);
    return g ? { art: g.art, betrag: g.betrag, projekt: true } : null;
};

/** Betrag in Cent für so viel Arbeitszeit. Gerechnet wird mit ganzen Minuten, wie sie
 *  auch angezeigt werden: 1:45 h zu 80 € sind genau 140 €. */
PZ.centFor = function (geld, ms) {
    if (!geld || !geld.betrag || geld.art === 'keins') return null;
    if (geld.art === 'pauschal') return geld.projekt ? null : Math.round(geld.betrag * 100);
    return Math.round(geld.betrag * 100 * Math.max(0, Math.floor(ms / 60000)) / 60);
};

/** Betrag eines Eintrags in Cent oder null. */
PZ.cent = function (state, e, now) { return PZ.centFor(PZ.geldOf(state, e), PZ.netMs(e, now)); };

/** Einträge, deren Betrag sich ändert, wenn beim Projekt statt des alten etwas anderes gilt. */
function followers(state, name) {
    return state.entries.filter(function (e) { return e.kunde === name && !e.geld && e.status !== 'intern'; });
}

/** Noch nicht abgerechnete Einträge, die beim Wechsel auf geld einen anderen Betrag bekämen. */
PZ.affectedByProjekt = function (state, name, geld) {
    var old = PZ.projektGeld(state, name);
    if (!old || PZ.sameGeld(old, geld) || (old.art === 'pauschal' && !(geld && geld.art === 'stunde'))) return [];
    return followers(state, name).filter(function (e) { return e.status !== 'abgerechnet'; });
};

/**
 * Hinterlegt Geld für ein Projekt (null = nichts). Abgerechnete Einträge behalten
 * dabei, was für sie galt, mit keep auch alle anderen bisherigen: Der alte Satz
 * wird bei ihnen eingetragen. Rückgabe: geändert?
 */
PZ.setProjektGeld = function (state, name, geld, keep, t) {
    var p = findProjekt(state, name);
    var old = p ? p.geld : null;
    geld = normGeld(geld);
    if (geld && !geld.betrag) geld = null;
    if (PZ.sameGeld(old, geld)) return false;
    if (old && (old.art === 'stunde' || (geld && geld.art === 'stunde'))) {
        followers(state, name).forEach(function (e) {
            if (!keep && e.status !== 'abgerechnet') return;
            e.geld = old.art === 'stunde' ? { art: 'stunde', betrag: old.betrag } : { art: 'keins', betrag: 0 };
            e.updated = PZ.now();
        });
    }
    if (!p) state.projekte.push(p = { name: name });
    p.geld = geld;
    p.updated = t || PZ.now();
    return true;
};

/** Alle Projekte für die Schnellauswahl: zuletzt benutzte zuerst, dann nur angelegte. */
PZ.projektNamen = function (state) {
    var names = PZ.recentValues(state, 'kunde');
    state.projekte.forEach(function (p) { if (p.geld && names.indexOf(p.name) === -1) names.push(p.name); });
    return names;
};

/* ---------- Laden / Speichern ---------- */

function emptyState() {
    return {
        version: 1,
        entries: [],
        projekte: [],
        next: PZ.emptyNext(),
        settings: { autostart: true, notify: false, stundensatz: 0 }
    };
}

PZ.emptyNext = function () { return { kunde: '', ort: PZ.HOME, status: 'offen', details: '', geld: null }; };

function str(v) { return typeof v === 'string' ? v : (v == null ? '' : String(v)); }

function validIso(v) {
    if (typeof v === 'number' && isFinite(v)) return PZ.iso(v);
    if (typeof v !== 'string') return null;
    var t = Date.parse(v);
    return isFinite(t) ? PZ.iso(t) : null;
}

/** Bringt einen (evtl. importierten) Eintrag in die erwartete Form; null, wenn unbrauchbar. */
PZ.normalizeEntry = function (e) {
    if (!e || typeof e !== 'object') return null;
    var start = validIso(e.start);
    if (!start) return null;
    var end = e.end == null || e.end === '' ? null : validIso(e.end);
    if (end && PZ.ms(end) < PZ.ms(start)) return null;
    var pausen = [];
    (Array.isArray(e.pausen) ? e.pausen : []).forEach(function (p) {
        var ps = p && validIso(p.start);
        if (!ps) return;
        var pe = p.end == null || p.end === '' ? null : validIso(p.end);
        if (pe && PZ.ms(pe) < PZ.ms(ps)) return;
        pausen.push({ start: ps, end: pe });
    });
    pausen.sort(function (a, b) { return PZ.ms(a.start) - PZ.ms(b.start); });
    // Offene Pause nur als letzte und nur bei laufendem Eintrag
    pausen = pausen.filter(function (p, i) { return p.end || (!end && i === pausen.length - 1); });
    var status = validStatus(e.status) || (e.intern ? 'intern' : 'offen');
    var verlauf = [];
    (Array.isArray(e.verlauf) ? e.verlauf : []).forEach(function (v) {
        var at = v && validIso(v.at);
        var st = v && validStatus(v.status);
        if (at && st) verlauf.push(v.rechnung ? { status: st, at: at, rechnung: str(v.rechnung) } : { status: st, at: at });
    });
    if (!verlauf.length) verlauf.push({ status: status, at: start });
    return {
        id: str(e.id) || PZ.newId(),
        kunde: str(e.kunde).trim(),
        details: str(e.details),
        ort: str(e.ort).trim(),
        status: status,
        rechnung: status === 'abgerechnet' ? str(e.rechnung).trim() : '',
        geld: normGeld(e.geld),
        verlauf: verlauf,
        start: start,
        end: end,
        pausen: pausen,
        updated: typeof e.updated === 'number' && isFinite(e.updated) ? e.updated : PZ.ms(end || start)
    };
};

PZ.load = function () {
    var state = emptyState();
    try {
        var raw = localStorage.getItem(PZ.STORAGE_KEY);
        if (raw) {
            var data = JSON.parse(raw);
            if (data && Array.isArray(data.entries)) {
                state.entries = data.entries.map(PZ.normalizeEntry).filter(Boolean);
            }
            if (data && Array.isArray(data.projekte)) {
                state.projekte = data.projekte.map(normProjekt).filter(Boolean);
            }
            if (data && data.next) {
                var ns = validStatus(data.next.status) || (data.next.intern ? 'intern' : 'offen');
                state.next = {
                    kunde: str(data.next.kunde),
                    ort: str(data.next.ort),
                    status: ns === 'abgerechnet' ? 'offen' : ns,
                    details: str(data.next.details),
                    geld: normGeld(data.next.geld)
                };
            }
            if (data && data.settings) {
                state.settings.autostart = data.settings.autostart !== false;
                state.settings.notify = !!data.settings.notify;
                state.settings.stundensatz = normBetrag(data.settings.stundensatz);
            }
        }
    } catch (e) { /* kaputte Daten oder kein localStorage – leer starten */ }
    fixRunning(state);
    return state;
};

PZ.save = function (state) {
    try {
        localStorage.setItem(PZ.STORAGE_KEY, JSON.stringify(state));
        return true;
    } catch (e) {
        return false;
    }
};

/** Sorgt dafür, dass höchstens ein Eintrag läuft (der zuletzt begonnene). */
function fixRunning(state) {
    var open = state.entries.filter(function (e) { return !e.end; });
    if (open.length <= 1) return;
    open.sort(function (a, b) { return PZ.ms(b.start) - PZ.ms(a.start); });
    open.slice(1).forEach(function (e) {
        var last = e.pausen[e.pausen.length - 1];
        if (last && !last.end) { e.end = last.start; e.pausen.pop(); }
        else e.end = e.start;
        e.updated = PZ.now();
    });
}

/* ---------- Rechnen ---------- */

PZ.running = function (state) {
    for (var i = 0; i < state.entries.length; i++) {
        if (!state.entries[i].end) return state.entries[i];
    }
    return null;
};

PZ.openPause = function (entry) {
    var last = entry && entry.pausen[entry.pausen.length - 1];
    return last && !last.end ? last : null;
};

/** Pausenzeit eines Eintrags in ms (laufende Pause bis now). */
PZ.pauseMs = function (entry, now) {
    var endMs = entry.end ? PZ.ms(entry.end) : now;
    var sum = 0;
    entry.pausen.forEach(function (p) {
        var s = PZ.ms(p.start);
        var e = Math.min(p.end ? PZ.ms(p.end) : now, endMs);
        if (e > s) sum += e - s;
    });
    return sum;
};

/** Arbeitszeit ohne Pausen in ms. */
PZ.netMs = function (entry, now) {
    var endMs = entry.end ? PZ.ms(entry.end) : now;
    return Math.max(0, endMs - PZ.ms(entry.start) - PZ.pauseMs(entry, now));
};

PZ.label = function (entry) {
    return entry.kunde || (entry.status === 'intern' ? 'Intern' : 'Ohne Kunde');
};

/** Setzt den Abrechnungsstatus und schreibt die Änderung in den Verlauf. */
PZ.setStatus = function (entry, status, rechnung, t) {
    status = validStatus(status) || 'offen';
    rechnung = status === 'abgerechnet' ? str(rechnung).trim() : '';
    if (entry.status === status && entry.rechnung === rechnung) return false;
    entry.status = status;
    entry.rechnung = rechnung;
    var item = { status: status, at: PZ.iso(t || PZ.now()) };
    if (rechnung) item.rechnung = rechnung;
    entry.verlauf.push(item);
    entry.updated = PZ.now();
    return true;
};

/* ---------- Uhr: Start / Pause / Weiter / Stopp ---------- */

/** Startet einen neuen Eintrag mit den Angaben aus state.next (überschreibbar durch fields). */
PZ.start = function (state, t, fields) {
    if (PZ.running(state)) return null;
    var f = Object.assign({}, state.next, fields || {});
    var status = validStatus(f.status) || 'offen';
    if (status === 'abgerechnet') status = 'offen';
    var entry = {
        id: PZ.newId(),
        kunde: str(f.kunde).trim(),
        details: str(f.details),
        ort: str(f.ort).trim(),
        status: status,
        rechnung: '',
        geld: normGeld(f.geld),
        verlauf: [{ status: status, at: PZ.iso(t) }],
        start: PZ.iso(t),
        end: null,
        pausen: [],
        updated: t
    };
    state.entries.push(entry);
    // Details und eigener Betrag gehören nur zu diesem Eintrag
    state.next.details = '';
    state.next.geld = null;
    return entry;
};

PZ.pause = function (state, t) {
    var r = PZ.running(state);
    if (!r || PZ.openPause(r) || t < PZ.ms(r.start)) return false;
    var last = r.pausen[r.pausen.length - 1];
    if (last && t < PZ.ms(last.end)) return false;
    r.pausen.push({ start: PZ.iso(t), end: null });
    r.updated = PZ.now();
    return true;
};

PZ.resume = function (state, t) {
    var r = PZ.running(state);
    var p = PZ.openPause(r);
    if (!p || t < PZ.ms(p.start)) return false;
    // Pause unter einer Minute (versehentlich gedrückt): gar nicht erst merken
    if (t - PZ.ms(p.start) < 60000) r.pausen.pop();
    else p.end = PZ.iso(t);
    r.updated = PZ.now();
    return true;
};

/** Vorlage für den Start nach diesem Eintrag. */
PZ.nextAfter = function (e) {
    return { kunde: e.kunde, ort: e.ort, status: e.status === 'abgerechnet' ? 'offen' : e.status, details: '', geld: null };
};

/** Stoppt den laufenden Eintrag. In einer Pause endet er mit dem Pausenbeginn. */
PZ.stop = function (state, t) {
    var r = PZ.running(state);
    if (!r || t < PZ.ms(r.start)) return null;
    var p = PZ.openPause(r);
    if (p) {
        t = PZ.ms(p.start);
        r.pausen.pop();
    }
    r.end = PZ.iso(t);
    r.updated = PZ.now();
    state.next = PZ.nextAfter(r);
    return r;
};

/** Wendet Befehle aus der Benachrichtigung (über den Service Worker) in Zeitfolge an. */
PZ.applyCommands = function (state, commands) {
    var changed = false;
    commands.slice().sort(function (a, b) { return a.at - b.at; }).forEach(function (c) {
        if (!c || !isFinite(c.at)) return;
        if (c.action === 'pause') changed = PZ.pause(state, c.at) || changed;
        else if (c.action === 'resume') changed = PZ.resume(state, c.at) || changed;
        else if (c.action === 'stop') changed = !!PZ.stop(state, c.at) || changed;
    });
    return changed;
};

/* ---------- Zeitraum, Auswertung ---------- */

/** Zeitraum { from, to } (ms, to exklusiv) für mode "month" | "year" | "all". */
PZ.periodRange = function (mode, anchor) {
    var d = new Date(anchor);
    if (mode === 'month') {
        return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() };
    }
    if (mode === 'year') {
        return { from: new Date(d.getFullYear(), 0, 1).getTime(), to: new Date(d.getFullYear() + 1, 0, 1).getTime() };
    }
    return { from: -Infinity, to: Infinity };
};

/** Statusfilter = Liste der angezeigten Status. Standard blendet Abgerechnetes
 *  aus – das ist erledigt und „aus dem System raus“. */
PZ.DEFAULT_STATUS_FILTER = ['offen', 'vorgesehen', 'intern'];

/** Macht aus einem gespeicherten Filter eine gültige Statusliste (auch die
 *  früheren Dropdown-Werte wie "aktiv" oder "rechnung"). */
PZ.normStatusFilter = function (f) {
    if (Array.isArray(f)) return PZ.STATUSES.filter(function (s) { return f.indexOf(s) !== -1; });
    if (f === 'alle') return PZ.STATUSES.slice();
    if (f === 'rechnung') return ['offen', 'vorgesehen'];
    if (validStatus(f)) return [f];
    return PZ.DEFAULT_STATUS_FILTER.slice();
};

/** Einträge im Zeitraum, nach Status- und Kundenfilter ('' = alle Kunden), neueste zuerst. */
PZ.filterEntries = function (entries, range, statusFilter, kunde) {
    var statuses = PZ.normStatusFilter(statusFilter);
    return entries.filter(function (e) {
        var s = PZ.ms(e.start);
        if (s < range.from || s >= range.to) return false;
        if (statuses.indexOf(e.status) === -1) return false;
        return !kunde || PZ.label(e) === kunde;
    }).sort(function (a, b) { return PZ.ms(b.start) - PZ.ms(a.start); });
};

function emptyByStatus() {
    var o = {};
    PZ.STATUSES.forEach(function (s) { o[s] = 0; });
    return o;
}

/**
 * Säulen fürs Diagramm: Stunden je Status, im Monat je Tag, im Jahr je
 * Monat, bei „Alles“ je Monat (bis 24 Monate) bzw. je Jahr.
 * Rückgabe: { unit: 'day'|'month'|'year', buckets: [{ key, label, title, byStatus, total }] }
 */
PZ.chartBuckets = function (entries, mode, range, now) {
    var unit, keys = [];
    if (mode === 'month') {
        unit = 'day';
        for (var t = range.from; t < range.to; t = new Date(new Date(t).setDate(new Date(t).getDate() + 1)).getTime()) {
            keys.push(PZ.dayKey(t));
        }
    } else {
        var minT = Infinity, maxT = -Infinity;
        entries.forEach(function (e) { var s = PZ.ms(e.start); if (s < minT) minT = s; if (s > maxT) maxT = s; });
        if (mode === 'year') { minT = range.from; maxT = range.to - 1; }
        if (!isFinite(minT)) return { unit: 'month', buckets: [] };
        var a = new Date(minT), b = new Date(maxT);
        var months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + 1;
        if (mode === 'year' || months <= 24) {
            unit = 'month';
            for (var i = 0; i < months; i++) {
                var d = new Date(a.getFullYear(), a.getMonth() + i, 1);
                keys.push(d.getFullYear() + '-' + pad(d.getMonth() + 1));
            }
        } else {
            unit = 'year';
            for (var y = a.getFullYear(); y <= b.getFullYear(); y++) keys.push(String(y));
        }
    }
    var map = {};
    var buckets = keys.map(function (k) {
        var bucket = { key: k, byStatus: emptyByStatus(), total: 0 };
        var parts = k.split('-').map(Number);
        if (unit === 'day') {
            var dd = new Date(parts[0], parts[1] - 1, parts[2]);
            bucket.label = String(parts[2]);
            bucket.title = PZ.fmtDate(dd.getTime());
        } else if (unit === 'month') {
            var md = new Date(parts[0], parts[1] - 1, 1);
            bucket.label = md.toLocaleDateString('de-DE', { month: 'short' }).replace('.', '');
            bucket.title = md.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
        } else {
            bucket.label = k;
            bucket.title = k;
        }
        map[k] = bucket;
        return bucket;
    });
    entries.forEach(function (e) {
        var s = new Date(PZ.ms(e.start));
        var k = unit === 'day' ? PZ.dayKey(s.getTime()) : unit === 'month' ? s.getFullYear() + '-' + pad(s.getMonth() + 1) : String(s.getFullYear());
        var bucket = map[k];
        if (!bucket) return;
        var net = PZ.netMs(e, now);
        bucket.byStatus[e.status] += net;
        bucket.total += net;
    });
    return { unit: unit, buckets: buckets };
};

/** Geld zu einer Liste von Einträgen: { cent (null = nirgends ein Betrag), pauschalen } –
 *  die Projektpauschalen stehen extra, sie lassen sich keinem Zeitraum zuordnen. */
PZ.sumGeld = function (state, entries, now) {
    var cent = null, pauschalen = [], seen = {};
    entries.forEach(function (e) {
        var g = PZ.geldOf(state, e);
        var c = PZ.centFor(g, PZ.netMs(e, now));
        if (c !== null) cent = (cent || 0) + c;
        if (g && g.projekt && g.art === 'pauschal' && !seen['p ' + e.kunde]) {
            seen['p ' + e.kunde] = true;
            pauschalen.push({ name: e.kunde, cent: Math.round(g.betrag * 100) });
        }
    });
    return { cent: cent, pauschalen: pauschalen };
};

/** Alle Arbeitszeit (auch außerhalb des Filters), die in der Pauschale eines Projekts steckt. */
PZ.pauschalMs = function (state, name, now) {
    return followers(state, name).reduce(function (sum, e) { return sum + PZ.netMs(e, now); }, 0);
};

/** Summen nach Kunde, nach Ort und Arbeitstage je Ort (Ort mit der meisten Zeit an dem Tag). */
PZ.summarize = function (entries, now) {
    var total = 0;
    var byStatus = emptyByStatus();
    var byKunde = {}, byOrt = {}, days = {};
    entries.forEach(function (e) {
        var net = PZ.netMs(e, now);
        total += net;
        byStatus[e.status] += net;
        var k = PZ.label(e);
        byKunde[k] = byKunde[k] || { name: k, ms: 0, byStatus: emptyByStatus(), entries: [] };
        byKunde[k].ms += net;
        byKunde[k].entries.push(e);
        byKunde[k].byStatus[e.status] += net;
        var o = e.ort || 'Ohne Ort';
        byOrt[o] = byOrt[o] || { name: o, ms: 0, days: 0 };
        byOrt[o].ms += net;
        var dk = PZ.dayKey(PZ.ms(e.start));
        days[dk] = days[dk] || {};
        days[dk][o] = (days[dk][o] || 0) + net;
    });
    Object.keys(days).forEach(function (dk) {
        var best = null;
        Object.keys(days[dk]).forEach(function (o) {
            if (best === null || days[dk][o] > days[dk][best]) best = o;
        });
        if (best !== null) byOrt[best].days++;
    });
    function sorted(obj) {
        return Object.keys(obj).map(function (k) { return obj[k]; }).sort(function (a, b) { return b.ms - a.ms; });
    }
    return {
        total: total,
        byStatus: byStatus,
        dayCount: Object.keys(days).length,
        byKunde: sorted(byKunde),
        byOrt: sorted(byOrt)
    };
};

/** Bekannte Werte eines Felds, zuletzt benutzte zuerst. */
PZ.recentValues = function (state, field) {
    var seen = {}, out = [];
    state.entries.slice().sort(function (a, b) { return PZ.ms(b.start) - PZ.ms(a.start); }).forEach(function (e) {
        var v = e[field];
        if (v && !seen[v]) { seen[v] = true; out.push(v); }
    });
    return out;
};

/* ---------- Export / Import ---------- */

PZ.exportJson = function (state) {
    return JSON.stringify({
        app: 'projektzeit',
        version: 1,
        exportiert: PZ.iso(PZ.now()),
        entries: state.entries,
        projekte: state.projekte,
        stundensatz: state.settings.stundensatz
    }, null, 2);
};

function csvCell(v) {
    v = str(v);
    return /[";\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

/** CSV für Excel (Semikolon, Dezimalkomma, BOM), älteste Einträge zuerst. */
PZ.exportCsv = function (state, entries, now) {
    var rows = [['Datum', 'Beginn', 'Ende', 'Pausen (Min.)', 'Dauer (h:mm)', 'Dauer (h)', 'Kunde / Projekt', 'Status', 'Rechnung', 'Ort', 'Details', 'Geld', 'Betrag (€)']];
    entries.slice().sort(function (a, b) { return PZ.ms(a.start) - PZ.ms(b.start); }).forEach(function (e) {
        var s = PZ.ms(e.start);
        var endMs = e.end ? PZ.ms(e.end) : null;
        var endText = endMs === null ? 'läuft' : (PZ.dayKey(endMs) !== PZ.dayKey(s) ? PZ.dayKey(endMs) + ' ' : '') + PZ.fmtTime(endMs);
        var net = PZ.netMs(e, now);
        var geld = PZ.geldOf(state, e);
        var cent = PZ.centFor(geld, net);
        rows.push([
            PZ.dayKey(s),
            PZ.fmtTime(s),
            endText,
            String(Math.round(PZ.pauseMs(e, now) / 60000)),
            PZ.fmtDur(net),
            PZ.fmtHours(net),
            e.kunde,
            PZ.STATUS_LABEL[e.status],
            e.rechnung,
            e.ort,
            e.details,
            geld && geld.projekt && geld.art === 'pauschal' ? 'in Projektpauschale ' + PZ.fmtBetrag(geld.betrag) + ' €' : PZ.geldText(geld).replace('\u00a0', ' '),
            cent === null ? '' : (cent / 100).toFixed(2).replace('.', ',')
        ]);
    });
    return '﻿' + rows.map(function (r) { return r.map(csvCell).join(';'); }).join('\r\n') + '\r\n';
};

/**
 * Fügt Einträge aus einer JSON-Datei hinzu. Gleiche id: die neuere Fassung
 * (updated) gewinnt. Ein laufender Eintrag aus der Datei wird nur übernommen,
 * wenn hier gerade nichts läuft.
 * Beim Geld je Projekt gewinnt ebenso die neuere Angabe. Der übliche Stundensatz
 * wird nur übernommen, wenn hier noch keiner steht.
 * Rückgabe: { added, updated, skipped, projekte, stundensatz } oder wirft Error mit Meldung.
 */
PZ.importJson = function (state, text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Die Datei ist kein gültiges JSON.'); }
    var list = Array.isArray(data) ? data : data && Array.isArray(data.entries) ? data.entries : null;
    if (!list) throw new Error('In der Datei stehen keine Einträge (erwartet: Export aus Projektzeit).');
    var result = { added: 0, updated: 0, skipped: 0, projekte: 0, stundensatz: false };
    var byId = {};
    state.entries.forEach(function (e, i) { byId[e.id] = i; });
    list.forEach(function (raw) {
        var e = PZ.normalizeEntry(raw);
        if (!e) { result.skipped++; return; }
        var idx = byId[e.id];
        var localRunning = PZ.running(state);
        if (!e.end && localRunning && localRunning.id !== e.id) { result.skipped++; return; }
        if (idx === undefined) {
            byId[e.id] = state.entries.length;
            state.entries.push(e);
            result.added++;
        } else if (e.updated > state.entries[idx].updated) {
            state.entries[idx] = e;
            result.updated++;
        }
    });
    fixRunning(state);
    (Array.isArray(data.projekte) ? data.projekte : []).map(normProjekt).filter(Boolean).forEach(function (p) {
        var here = findProjekt(state, p.name);
        if (here && here.updated >= p.updated) return;
        if (PZ.setProjektGeld(state, p.name, p.geld, false, p.updated)) result.projekte++;
    });
    if (!state.settings.stundensatz && normBetrag(data.stundensatz)) {
        state.settings.stundensatz = normBetrag(data.stundensatz);
        result.stundensatz = true;
    }
    return result;
};

/* ---------- Benachrichtigung ---------- */

/** Daten für die „Uhr läuft“-Benachrichtigung (siehe showFromData in sw.js). */
PZ.notificationData = function (entry, now) {
    var p = PZ.openPause(entry);
    var lastClosed = null;
    entry.pausen.forEach(function (x) { if (x.end) lastClosed = x; });
    var runningSince = lastClosed ? PZ.ms(lastClosed.end) : PZ.ms(entry.start);
    var net = PZ.netMs(entry, now);
    return {
        id: entry.id,
        label: PZ.label(entry) + (entry.status === 'intern' && entry.kunde ? ' (intern)' : ''),
        ort: entry.ort,
        start: PZ.ms(entry.start),
        runningSince: runningSince,
        netBefore: p ? 0 : net - (now - runningSince),
        pausedSince: p ? PZ.ms(p.start) : null,
        netBeforePause: p ? net : 0
    };
};

/* ---------- Befehle aus dem Service Worker (IndexedDB) ---------- */

/** Holt alle von der Benachrichtigung abgelegten Befehle und leert die Liste. */
PZ.takeCommands = function () {
    return new Promise(function (resolve) {
        if (!window.indexedDB) { resolve([]); return; }
        var req;
        try { req = indexedDB.open('projektzeit', 1); } catch (e) { resolve([]); return; }
        req.onupgradeneeded = function () {
            if (!req.result.objectStoreNames.contains('befehle')) {
                req.result.createObjectStore('befehle', { autoIncrement: true });
            }
        };
        req.onerror = function () { resolve([]); };
        req.onsuccess = function () {
            var db = req.result;
            var out = [];
            try {
                var tx = db.transaction('befehle', 'readwrite');
                var store = tx.objectStore('befehle');
                var all = store.getAll();
                all.onsuccess = function () { out = all.result || []; store.clear(); };
                tx.oncomplete = function () { db.close(); resolve(out); };
                tx.onerror = function () { db.close(); resolve([]); };
            } catch (e) { db.close(); resolve([]); }
        };
    });
};
