/* Meps – Datenmodell und Speicherung (localStorage).
 *
 * Aufbau unter STORE_KEY:
 *   { version: 1, cats: [{ id, name, color, parent }],
 *     points: [{ id, title, desc, address, at, cid, cats, made }],
 *     apart: { '<id>-<id>': 1 }, stamps }
 *  - at: [Breite, Länge, 1 = nur ungefähr] oder null (noch keine Position). Ein Wert,
 *    damit der Abgleich nie die Breite der einen mit der Länge der anderen Seite mischt.
 *  - cats: { Kategorie-Kennung: 1 }, beliebig viele. Als Objekt, damit beim Abgleich
 *    jede Zuordnung für sich zählt. Nie eine Kategorie zusammen mit einer, die darunter
 *    liegt: Wer in „Sushi“ liegt, gehört damit schon zu „Essen“ (dropUpperCats).
 *  - parent: Kennung der Oberkategorie oder ''. Beliebig tief, aber ohne Kreis.
 *  - cid: Kennung des Orts bei Google (aus Takeout), sonst ''.
 *  - apart: Paare, die ausdrücklich keine Dopplung sind.
 * stamps (wann welches Feld zuletzt geändert wurde) braucht nur der Abgleich, siehe sync.js.
 * Von Gelöschtem bleibt darin nur Kennung und Zeitpunkt, kein Inhalt.
 * Unter BACKUP_KEY liegt der Stand vor der letzten Übertragung (transfer.js); was danach
 * hier gelöscht wird, fällt auch dort heraus.
 * Kennungen enthalten kein "-", weil sync-core.js zusammengesetzte Kennungen daran trennt.
 * Ansicht und Filter liegen getrennt unter UI_KEY und bleiben auf dem Gerät.
 */
'use strict';

const STORE_KEY = 'klmpfh-meps';
const UI_KEY = 'klmpfh-meps-ui';
const BACKUP_KEY = STORE_KEY + '-vorher';

const COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948', '#0e9fbf', '#9a6324', '#7cad1a'];
const NO_CAT = 'ohne';             // Auswahl „Ohne Kategorie“ im Filter
const NO_CAT_COLOR = '#64748b';
const ONLY = 'nur:';              // Auswahl „ohne Unterkategorie“ im Filter: ONLY + Kennung der Oberkategorie

let store = { version: 1, cats: [], points: [], apart: {} };
let stamps = {};        // Zeitstempel je Feld (sync.js) …
let stampBase = null;   // … und der Stand, auf den sie sich beziehen
let ui = {};

function uid(prefix) {
    const a = crypto.getRandomValues(new Uint32Array(3));
    return prefix + Array.from(a, n => n.toString(36)).join('');
}

function norm(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
/** Für die Suche: auch ohne Akzente, „cafe“ findet „Café“ und „strasse“ findet „Straße“. */
function foldText(s) { return norm(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss'); }

/* ── Prüfen (gilt für alles, was von außen oder aus dem Speicher kommt) ── */

function str(x, max) { return (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : '').slice(0, max); }

function okId(x) { return typeof x === 'string' && /^\w{1,60}$/.test(x) && x !== '__proto__'; }

/** Position in fester Form oder null. */
function makeAt(lat, lon, rough) {
    lat = Number(lat);
    lon = Number(lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const r = v => Math.round(v * 1e6) / 1e6;
    return [r(lat), r(lon), rough ? 1 : 0];
}

function sanitizeCat(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = str(raw.name, 80).trim();
    const color = Number.isInteger(raw.color) && raw.color >= 0 && raw.color < COLORS.length ? raw.color : 0;
    return name ? { id: okId(raw.id) ? raw.id : uid('c'), name, color, parent: okId(raw.parent) ? raw.parent : '' } : null;
}

function sanitizePoint(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const cats = {};
    if (raw.cats && typeof raw.cats === 'object') Object.keys(raw.cats).forEach(id => { if (okId(id) && raw.cats[id]) cats[id] = 1; });
    return {
        id: okId(raw.id) ? raw.id : uid('p'),
        title: str(raw.title, 300).trim(),
        desc: str(raw.desc, 10000).trim(),
        address: str(raw.address, 500).trim(),
        at: Array.isArray(raw.at) && raw.at[0] !== null && raw.at[1] !== null ? makeAt(raw.at[0], raw.at[1], raw.at[2]) : null,
        cid: /^\d{1,20}$/.test(raw.cid) ? String(raw.cid) : '',
        cats,
        made: Number.isFinite(raw.made) && raw.made > 0 ? raw.made : Date.now()
    };
}

function unique(list) {
    const seen = new Set();
    return list.filter(x => x && !seen.has(x.id) && seen.add(x.id));
}

/** Kreise (A unter B unter A) lösen sich, indem die Kategorie mit der kleinsten Kennung im
 *  Kreis nach oben rückt. Entstehen können sie nur, wenn zwei Geräte gleichzeitig umsortieren
 *  oder eine Datei so kommt; die Regel ist fest, damit beide Geräte dasselbe Ergebnis haben. */
function breakCycles(cats) {
    const byId = new Map(cats.map(c => [c.id, c])), done = new Set();
    cats.forEach(start => {
        const path = [];
        let c = start;
        while (c && !done.has(c.id)) {
            const at = path.indexOf(c);
            if (at >= 0) {
                const ring = path.slice(at);
                ring.reduce((a, b) => (b.id < a.id ? b : a)).parent = '';
                break;
            }
            path.push(c);
            c = c.parent ? byId.get(c.parent) : null;
        }
        path.forEach(x => done.add(x.id));
    });
}

/** Ein Ort liegt nie zugleich in einer Kategorie und in einer darunter, die untere bleibt.
 *  Liefert, bei wie vielen Orten dadurch etwas wegfiel. */
function dropUpperCats(cats, points) {
    const byId = new Map(cats.map(c => [c.id, c])), above = new Map();
    cats.forEach(c => {
        const up = new Set();
        for (let x = byId.get(c.parent); x && !up.has(x.id); x = byId.get(x.parent)) up.add(x.id);
        above.set(c.id, up);
    });
    let hit = 0;
    points.forEach(p => {
        const ids = Object.keys(p.cats), extra = ids.filter(id => ids.some(low => above.has(low) && above.get(low).has(id)));
        extra.forEach(id => { delete p.cats[id]; });
        if (extra.length) hit++;
    });
    return hit;
}

/** Beliebige Daten → gültiger Stand; Verweise auf Gelöschtes fallen weg. */
function sanitizeStore(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    const cats = unique((Array.isArray(raw.cats) ? raw.cats : []).map(sanitizeCat));
    const points = unique((Array.isArray(raw.points) ? raw.points : []).map(sanitizePoint));
    const catIds = new Set(cats.map(c => c.id)), ids = new Set(points.map(p => p.id));
    cats.forEach(c => { if (c.parent === c.id || !catIds.has(c.parent)) c.parent = ''; });
    breakCycles(cats);
    points.forEach(p => Object.keys(p.cats).forEach(id => { if (!catIds.has(id)) delete p.cats[id]; }));
    dropUpperCats(cats, points);
    const apart = {};
    if (raw.apart && typeof raw.apart === 'object') Object.keys(raw.apart).forEach(k => {
        const ab = k.split('-');
        if (raw.apart[k] && ab.length === 2 && ab[0] !== ab[1] && ids.has(ab[0]) && ids.has(ab[1])) apart[k] = 1;
    });
    return { version: 1, cats, points, apart };
}

/* ── Laden und Speichern ── */

function readJson(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
}

function loadStore() {
    const data = readJson(STORE_KEY);
    store = sanitizeStore(data);
    stamps = SYNC.cleanStamps(data && data.stamps);
    stampBase = SYNC.plain(store);
}

function loadUi() {
    const u = readJson(UI_KEY) || {};
    ui = {
        view: Array.isArray(u.view) && u.view.length === 3 && u.view.every(Number.isFinite) ? u.view : null,
        filter: Array.isArray(u.filter) ? u.filter.filter(x => typeof x === 'string') : [],
        sort: ['name', 'new'].includes(u.sort) ? u.sort : 'name',
        radius: Number.isFinite(u.radius) ? Math.max(1, Math.min(5000, u.radius)) : 50,
        near: Number.isFinite(u.near) && u.near >= 0 ? u.near : 2000,   // Umkreis bei „In der Nähe“ in Metern, 0 = egal wie weit
        open: u.open && typeof u.open === 'object' ? u.open : {},
        tried: u.tried && typeof u.tried === 'object' ? u.tried : {},  // Namenssuche ohne Ergebnis: { Ort-Kennung: 1 }
        folded: u.folded && typeof u.folded === 'object' ? u.folded : {}   // eingeklappte Oberkategorien: { Kennung: 1 }
    };
}

function saveUi() {
    try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* gilt dann bis zum Neuladen */ }
}

/** Was hier gelöscht wurde, soll auch in der Sicherung vor der letzten Übertragung nicht
 *  mehr stehen: Dort fällt es heraus und bekommt dieselbe Löschmarke wie im Stand. */
function forgetInBackup(before, now) {
    const gone = [];
    if (!before) return;
    ['points', 'cats'].forEach(list => {
        const ids = new Set(now[list].map(x => x.id));
        before[list].forEach(x => { if (!ids.has(x.id)) gone.push([list, x.id]); });
    });
    if (!gone.length) return;
    const b = readJson(BACKUP_KEY);
    if (!b || !b.data || !Array.isArray(b.data.points) || !Array.isArray(b.data.cats)) return;
    const ids = new Set(gone.map(g => g[1]));
    b.data.points = b.data.points.filter(p => !ids.has(p && p.id));
    b.data.cats = b.data.cats.filter(c => !ids.has(c && c.id));
    if (b.data.apart) Object.keys(b.data.apart).forEach(k => { if (k.split('-').some(id => ids.has(id))) delete b.data.apart[k]; });
    if (b.stamps) gone.forEach(g => {
        const path = g[0] + '/' + g[1];
        Object.keys(b.stamps).forEach(p => { if (p === path || p.indexOf(path + '/') === 0) delete b.stamps[p]; });
        if (stamps[path]) b.stamps[path] = stamps[path];
    });
    try {
        if (SYNC.pristine(b.data)) localStorage.removeItem(BACKUP_KEY);
        else localStorage.setItem(BACKUP_KEY, JSON.stringify(b));
    } catch (e) { /* bleibt dann wie es war */ }
}

/** Speichert den Stand; false, wenn der Browser ihn nicht annimmt (voll oder gesperrt). */
function saveStore() {
    dropUpperCats(store.cats, store.points);
    const now = SYNC.plain(store);
    SYNC.stamp(stampBase, now, stamps, Date.now());
    forgetInBackup(stampBase, now);
    stampBase = now;
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify(Object.assign({}, store, { stamps })));
        return true;
    } catch (e) { return false; }
}

/** Ersetzt den ganzen Stand samt Stempeln, z. B. nach einem Abgleich. */
function replaceStore(next, nextStamps) {
    store = next;
    stamps = nextStamps;
    stampBase = SYNC.plain(store);
    return saveStore();
}

/* ── Hilfen ── */

function findPoint(id) { return store.points.find(p => p.id === id) || null; }
function findCat(id) { return store.cats.find(c => c.id === id) || null; }

function byName(a, b) { return a.name.localeCompare(b.name, 'de'); }
/** Direkte Unterkategorien ('' = oberste Ebene), nach Namen. */
function subCats(id) { return store.cats.filter(c => c.parent === id).sort(byName); }
/** Alle Kategorien als Baum der Reihe nach: jede gefolgt von ihren Unterkategorien. */
function sortedCats() {
    const out = [];
    (function walk(id) { subCats(id).forEach(c => { out.push(c); walk(c.id); }); })('');
    return out;
}
/** Kette von ganz oben bis zu dieser Kategorie. */
function catPath(c) {
    const path = [];
    for (let x = c; x && !path.includes(x); x = x.parent && findCat(x.parent)) path.unshift(x);
    return path;
}
function catDepth(c) { return catPath(c).length - 1; }
/** „Essen › Italienisch › Pizza“ */
function catLabel(c) { return catPath(c).map(x => x.name).join(' › '); }
/** Diese Kennung und alle darunter, beliebig tief. */
function catTree(id) {
    const out = [id];
    for (let i = 0; i < out.length; i++) store.cats.forEach(c => { if (c.parent === out[i] && !out.includes(c.id)) out.push(c.id); });
    return out;
}
/** Darf id unter parent stehen? Nicht unter sich selbst oder etwas, das darunter liegt. */
function canMoveCat(id, parent) { return !parent || !catTree(id).includes(parent); }
/** Kennung hinter einer Filter-Auswahl „ohne Unterkategorie“, sonst ''. */
function onlyOf(id) { return id.startsWith(ONLY) ? id.slice(ONLY.length) : ''; }
function catsOf(p) { return sortedCats().filter(c => p.cats[c.id]); }
/** Kategorien eines Orts zum Lesen; eine Oberkategorie fällt weg, wenn etwas darunter auch dabei ist. */
function shownCats(p) {
    const list = catsOf(p), above = new Set();
    list.forEach(c => catPath(c).slice(0, -1).forEach(x => above.add(x.id)));
    return list.filter(c => !above.has(c.id));
}
function catNames(p) { return shownCats(p).map(catLabel).join(', '); }
function colorsOf(p) {
    const list = catsOf(p).map(c => COLORS[c.color]);
    return list.length ? list : [NO_CAT_COLOR];
}

/** Kategorie mit diesem Namen, sonst neu. Ohne parent legt „Essen > Italienisch > Pizza“
 *  die ganze Kette an. Eine neue Unterkategorie bekommt die Farbe ihrer Oberkategorie,
 *  eine neue oberste die am seltensten benutzte. Namen gibt es nur einmal. */
function ensureCat(name, color, parent) {
    if (parent === undefined) {
        const parts = String(name).split(/\s*[>›]\s*/).map(s => s.trim()).filter(Boolean);
        if (parts.length > 1) {
            parent = '';
            parts.slice(0, -1).forEach(part => { parent = ensureCat(part, undefined, parent).id; });
            name = parts[parts.length - 1];
        }
    }
    name = String(name).trim().slice(0, 80);
    const old = store.cats.find(c => norm(c.name) === norm(name));
    const up = parent ? findCat(parent) : null;
    if (old) {
        // Ausdrücklich darunter verlangt: eine bisher oberste Kategorie einordnen, wenn kein Kreis entsteht
        if (up && !old.parent && canMoveCat(old.id, up.id)) old.parent = up.id;
        return old;
    }
    if (!(color >= 0 && color < COLORS.length)) {
        const used = COLORS.map((x, i) => store.cats.filter(c => c.color === i).length);
        color = up ? up.color : used.indexOf(Math.min(...used));
    }
    const cat = { id: uid('c'), name, color, parent: up ? up.id : '' };
    store.cats.push(cat);
    return cat;
}

function deletePoint(id) {
    store.points = store.points.filter(p => p.id !== id);
    Object.keys(store.apart).forEach(k => { if (k.split('-').includes(id)) delete store.apart[k]; });
}

function deleteCat(id) {
    const gone = findCat(id);
    store.cats = store.cats.filter(c => c.id !== id);
    // Was darunter lag, rückt eine Ebene nach oben.
    store.cats.forEach(c => { if (c.parent === id) c.parent = gone ? gone.parent : ''; });
    // Orte ebenso: Wer in „Sushi“ lag, liegt danach in „Essen“ (oder in dem, was es sonst darunter gibt).
    store.points.forEach(p => {
        if (!p.cats[id]) return;
        delete p.cats[id];
        if (gone && gone.parent) p.cats[gone.parent] = 1;
    });
}

function titleOf(p) { return p.title || p.address || (p.at ? GEO.format(p.at) : 'Ohne Titel'); }

function plural(n, one, many) { return n.toLocaleString('de-DE') + ' ' + (n === 1 ? one : many); }
