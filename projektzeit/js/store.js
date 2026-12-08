'use strict';

/* =============================================================================
 * Projektzeit – Datenmodell, Speichern, Rechnen (ohne Oberfläche)
 * -----------------------------------------------------------------------------
 * Zustand (localStorage "projektzeit"):
 *   {
 *     version: 1,
 *     entries: [Eintrag],
 *     next: { kunde, ort, status, details },   Vorlage für den nächsten Start
 *     settings: { autostart, notify }
 *   }
 * Eintrag:
 *   { id, kunde, details, ort, status, rechnung, verlauf, start, end,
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

/* ---------- Laden / Speichern ---------- */

function emptyState() {
    return {
        version: 1,
        entries: [],
        next: { kunde: '', ort: PZ.HOME, status: 'offen', details: '' },
        settings: { autostart: true, notify: false }
    };
}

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
            if (data && data.next) {
                var ns = validStatus(data.next.status) || (data.next.intern ? 'intern' : 'offen');
                state.next = {
                    kunde: str(data.next.kunde),
                    ort: str(data.next.ort),
                    status: ns === 'abgerechnet' ? 'offen' : ns,
                    details: str(data.next.details)
                };
            }
            if (data && data.settings) {
                state.settings.autostart = data.settings.autostart !== false;
                state.settings.notify = !!data.settings.notify;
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
        verlauf: [{ status: status, at: PZ.iso(t) }],
        start: PZ.iso(t),
        end: null,
        pausen: [],
        updated: t
    };
    state.entries.push(entry);
    state.next.details = '';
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
    state.next = { kunde: r.kunde, ort: r.ort, status: r.status === 'abgerechnet' ? 'offen' : r.status, details: '' };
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

/** Statusfilter der Übersicht. "aktiv" (Standard) blendet Abgerechnetes aus –
 *  das ist erledigt und „aus dem System raus“. */
PZ.STATUS_FILTERS = [
    { value: 'aktiv', label: 'Noch nicht abgerechnet' },
    { value: 'rechnung', label: 'Offen + vorgesehen (Kundenarbeit)' },
    { value: 'offen', label: 'Nur offen' },
    { value: 'vorgesehen', label: 'Nur für Rechnung vorgesehen' },
    { value: 'abgerechnet', label: 'Nur abgerechnet' },
    { value: 'intern', label: 'Nur intern' },
    { value: 'alle', label: 'Alle' }
];

function statusMatches(status, filter) {
    if (filter === 'alle') return true;
    if (filter === 'aktiv' || !filter) return status !== 'abgerechnet';
    if (filter === 'rechnung') return status === 'offen' || status === 'vorgesehen';
    return status === filter;
}

/** Einträge im Zeitraum, nach Status- und Kundenfilter ('' = alle Kunden), neueste zuerst. */
PZ.filterEntries = function (entries, range, statusFilter, kunde) {
    return entries.filter(function (e) {
        var s = PZ.ms(e.start);
        if (s < range.from || s >= range.to) return false;
        if (!statusMatches(e.status, statusFilter)) return false;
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
        byKunde[k] = byKunde[k] || { name: k, ms: 0, byStatus: emptyByStatus() };
        byKunde[k].ms += net;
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
        entries: state.entries
    }, null, 2);
};

function csvCell(v) {
    v = str(v);
    return /[";\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

/** CSV für Excel (Semikolon, Dezimalkomma, BOM), älteste Einträge zuerst. */
PZ.exportCsv = function (entries, now) {
    var rows = [['Datum', 'Beginn', 'Ende', 'Pausen (Min.)', 'Dauer (h:mm)', 'Dauer (h)', 'Kunde / Projekt', 'Status', 'Rechnung', 'Ort', 'Details']];
    entries.slice().sort(function (a, b) { return PZ.ms(a.start) - PZ.ms(b.start); }).forEach(function (e) {
        var s = PZ.ms(e.start);
        var endMs = e.end ? PZ.ms(e.end) : null;
        var endText = endMs === null ? 'läuft' : (PZ.dayKey(endMs) !== PZ.dayKey(s) ? PZ.dayKey(endMs) + ' ' : '') + PZ.fmtTime(endMs);
        var net = PZ.netMs(e, now);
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
            e.details
        ]);
    });
    return '﻿' + rows.map(function (r) { return r.map(csvCell).join(';'); }).join('\r\n') + '\r\n';
};

/**
 * Fügt Einträge aus einer JSON-Datei hinzu. Gleiche id: die neuere Fassung
 * (updated) gewinnt. Ein laufender Eintrag aus der Datei wird nur übernommen,
 * wenn hier gerade nichts läuft.
 * Rückgabe: { added, updated, skipped } oder wirft Error mit Meldung.
 */
PZ.importJson = function (state, text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Die Datei ist kein gültiges JSON.'); }
    var list = Array.isArray(data) ? data : data && Array.isArray(data.entries) ? data.entries : null;
    if (!list) throw new Error('In der Datei stehen keine Einträge (erwartet: Export aus Projektzeit).');
    var result = { added: 0, updated: 0, skipped: 0 };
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
