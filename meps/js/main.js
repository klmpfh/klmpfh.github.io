/* Meps – Seite zusammensetzen: Suche, Filter, Liste, Prüfen, Dopplungen, Daten. */
'use strict';

const $ = id => document.getElementById(id);
const PAGE = 100;                 // so viele Orte zeigt die Liste auf einmal
const RADII = [1, 2, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000];
let listLimit = PAGE;
const NO_POSITION = 'Darin steckt keine Position. Es gehen Google-Maps-Links, Plus Codes mit Ort und Koordinaten.';
let exported = null;              // Stand beim letzten Export, erst dann lässt sich alles löschen
let improving = null;             // laufende Namenssuche: { done, total, found, stop }

/* ── Speichern und Zurücknehmen ── */

function warnFull() {
    alertFlyover({ title: 'Nicht gespeichert', message: 'Der Speicher dieses Browsers ist voll oder gesperrt. Sichere deine Orte mit „Export“, sonst sind die letzten Änderungen beim Schließen der Seite weg.' });
}

/** Nach jeder Änderung: speichern und neu zeichnen. */
function commit() {
    if (!saveStore()) warnFull();
    renderAll();
}

/** Ändert etwas, das sich über die Meldung zurücknehmen lässt. */
function undoable(message, change) {
    const before = SYNC.plain(store);
    change();
    commit();
    toast(typeof message === 'function' ? message() : message, () => {
        store = sanitizeStore(before);
        commit();
    });
}

/* ── Filter ── */

/** Gewählte Kategorie zählt mit allem, was darunter liegt. Bei „ohne Unterkategorie“
 *  zählt nur, was in der Kategorie selbst liegt und in keiner darunter. */
function filterIds() {
    const ids = new Set(), only = [];
    ui.filter.forEach(id => {
        const top = onlyOf(id);
        if (top) only.push({ id: top, below: catTree(top).slice(1) });
        else if (id === NO_CAT) ids.add(NO_CAT);
        else catTree(id).forEach(x => ids.add(x));
    });
    return { ids, only };
}

function isVisible(p, f) {
    if (ui.filter.length) {
        f = f || filterIds();
        const own = Object.keys(p.cats);
        const hit = own.length ? own.some(id => f.ids.has(id)) || f.only.some(o => p.cats[o.id] && !o.below.some(id => p.cats[id]))
            : f.ids.has(NO_CAT);
        if (!hit) return false;
    }
    const words = norm($('filterText').value).split(' ').filter(Boolean);
    if (!words.length) return true;
    const text = norm([p.title, p.address, p.desc].join(' '));
    return words.every(w => text.includes(w));
}

function visiblePoints() {
    const ids = filterIds();
    return store.points.filter(p => isVisible(p, ids));
}

function resetFilter() {
    ui.filter = [];
    $('filterText').value = '';
    saveUi();
    renderPlaces();
}

/** Oberkategorien, die man einklappen kann. */
function foldable() { return store.cats.filter(c => store.cats.some(x => x.parent === c.id)).map(c => c.id); }

function renderFoldBar() {
    const ids = foldable(), closed = ids.filter(id => ui.folded[id]).length;
    $('foldBar').hidden = !ids.length;
    $('btnFoldAll').disabled = closed === ids.length;
    $('btnUnfoldAll').disabled = !closed;
}

function foldAll(closed) {
    ui.folded = closed ? Object.fromEntries(foldable().map(id => [id, 1])) : {};
    saveUi();
    renderChips();
}

function renderChips() {
    const box = $('chips'), counts = {}, direct = {}, up = {};
    let without = 0;
    // Eine Kategorie zählt jeden Ort einmal, auch die aus ihren Unterkategorien.
    // direct: Orte in der Kategorie selbst, ohne eine ihrer Unterkategorien.
    store.cats.forEach(c => { up[c.id] = catPath(c).map(x => x.id); });
    store.points.forEach(p => {
        const ids = Object.keys(p.cats), all = new Set(), above = new Set();
        if (!ids.length) without++;
        ids.forEach(id => (up[id] || []).forEach((x, i, path) => { all.add(x); if (i < path.length - 1) above.add(x); }));
        all.forEach(id => { counts[id] = (counts[id] || 0) + 1; });
        ids.forEach(id => { if (up[id] && !above.has(id)) direct[id] = (direct[id] || 0) + 1; });
    });
    const known = ui.filter.filter(id => id === NO_CAT ? without && store.cats.length
        : onlyOf(id) ? direct[onlyOf(id)] && subCats(onlyOf(id)).length : findCat(id));
    if (known.length !== ui.filter.length) { ui.filter = known; saveUi(); }
    const active = document.activeElement, focused = active && (active.dataset.cat ? '[data-cat="' + active.dataset.cat + '"]'
        : active.dataset.fold ? '[data-fold="' + active.dataset.fold + '"]' : '');
    function chip(c) {
        const b = el('button', 'chip');
        b.type = 'button';
        b.dataset.cat = c.id;
        b.setAttribute('aria-pressed', String(ui.filter.includes(c.id)));
        b.append(dot([c.color]), c.name, el('span', 'count', c.n.toLocaleString('de-DE')));
        b.addEventListener('click', () => {
            ui.filter = ui.filter.includes(c.id) ? ui.filter.filter(x => x !== c.id) : ui.filter.concat(c.id);
            listLimit = PAGE;
            saveUi();
            renderPlaces();
        });
        return b;
    }
    box.textContent = '';
    Object.keys(ui.folded).forEach(id => { if (!findCat(id)) delete ui.folded[id]; });
    catChips(box, c => {
        const b = chip({ id: c.id, name: c.name, color: COLORS[c.color], n: counts[c.id] || 0 });
        if (c.parent) b.title = catLabel(c);
        return b;
    }, {
        closed: id => !!ui.folded[id],
        set: (id, closed) => {
            if (closed) ui.folded[id] = 1; else delete ui.folded[id];
            saveUi();
            renderFoldBar();
        }
    }, c => {
        if (!direct[c.id]) return null;
        const b = chip({ id: ONLY + c.id, name: 'ohne Unterkategorie', color: COLORS[c.color], n: direct[c.id] });
        b.classList.add('chip-only');
        b.title = 'Nur was direkt in „' + catLabel(c) + '“ liegt, in keiner Kategorie darunter';
        return b;
    });
    if (without && store.cats.length) box.appendChild(chip({ id: NO_CAT, name: 'Ohne Kategorie', color: NO_CAT_COLOR, n: without }));
    if (focused) { const f = box.querySelector(focused); if (f) f.focus(); }
    renderFoldBar();
    $('chipsHint').textContent = !store.cats.length ? 'Noch keine Kategorien. Du legst sie hier oder beim Speichern eines Orts an.'
        : ui.filter.length ? 'Karte und Liste zeigen nur die gewählten.' : 'Tippe welche an, um nur diese zu zeigen.';
    $('btnAllCats').hidden = !ui.filter.length;
}

/* ── Liste und Karte ── */

/** Kategorien, Liste und Karte neu zeichnen. */
function renderPlaces() {
    renderChips();
    const list = visiblePoints(), here = MAP.here();
    MAP.draw(list);
    const sort = ui.sort === 'near' && !here ? 'name' : ui.sort;
    const names = new Map(list.map(p => [p, titleOf(p)]));
    const far = new Map(here ? list.map(p => [p, p.at ? GEO.meters(here, p.at) : Infinity]) : []);
    const compare = new Intl.Collator('de', { numeric: true }).compare;
    const byName = (a, b) => compare(names.get(a), names.get(b));
    // Unendlich minus unendlich ist keine Zahl, deshalb erst vergleichen.
    const byFar = (a, b) => far.get(a) === far.get(b) ? byName(a, b) : far.get(a) - far.get(b);
    list.sort(sort === 'new' ? (a, b) => b.made - a.made || byName(a, b) : sort === 'near' ? byFar : byName);
    $('sort').querySelector('[value="near"]').disabled = !here;
    $('sort').value = sort;
    $('listTitle').textContent = 'Orte (' + (list.length === store.points.length ? '' : list.length.toLocaleString('de-DE') + ' von ') + store.points.length.toLocaleString('de-DE') + ')';

    const box = $('list');
    box.textContent = '';
    list.slice(0, listLimit).forEach(p => box.appendChild(listItem(p, far.get(p))));
    $('btnMore').hidden = list.length <= listLimit;
    $('listEmpty').hidden = list.length > 0;
    $('listEmpty').textContent = store.points.length ? 'Kein Ort passt zum Filter.'
        : 'Noch keine Orte. Suche nach einer Adresse, tippe in die Karte oder importiere deine Orte aus Google Maps.';
    $('btnFit').disabled = !list.some(p => p.at);
}

function listItem(p, m) {
    const li = el('li'), b = el('button', 'place'), text = el('span', 'place-text');
    const cats = catNames(p);
    b.type = 'button';
    text.appendChild(el('b', null, titleOf(p)));
    if (p.title && (p.address || p.at)) text.appendChild(el('span', 'muted', p.address || GEO.format(p.at)));
    if (cats) text.appendChild(el('span', 'muted', cats));
    if (!p.at) text.appendChild(el('span', 'warn', 'ohne Position'));
    else if (p.at[2]) text.appendChild(el('span', 'warn', 'Position nur ungefähr'));
    b.append(dot(colorsOf(p), p.at && p.at[2]), text);
    if (Number.isFinite(m)) b.appendChild(el('span', 'far', GEO.distance(m)));
    b.title = p.at ? 'Auf der Karte zeigen' : 'Bearbeiten';
    b.addEventListener('click', () => { if (p.at) showOnMap(() => MAP.focus(p)); else editPoint(p); });
    const edit = button('✎', 'icon', () => editPoint(p), 'Bearbeiten');
    edit.setAttribute('aria-label', titleOf(p) + ' bearbeiten');
    li.append(b, edit);
    return li;
}

/** Auf dem Handy liegt die Karte über der Liste und ist dann oft außer Sicht. */
function showOnMap(action) {
    $('map').scrollIntoView({ block: 'nearest' });
    action();
}

/* ── Prüfen: Orte ohne oder mit ungefährer Position ── */

function toCheck() { return store.points.filter(p => !p.at || p.at[2]); }
function canSearch(p) { return !ui.tried[p.id] && !!(p.title || p.address); }

function renderCheck() {
    const list = toCheck(), rough = list.filter(p => p.at).length, open = list.length - rough;
    $('checkPanel').hidden = !list.length && !improving;
    if ($('checkPanel').hidden) return;
    const todo = list.filter(canSearch).length;
    $('checkTitle').textContent = 'Position prüfen (' + list.length.toLocaleString('de-DE') + ')';
    $('checkText').textContent = list.length ? [rough ? plural(rough, 'Ort hat', 'Orte haben') + ' nur eine ungefähre Position' : '',
        open ? plural(open, 'Ort hat', 'Orte haben') + ' keine' + (rough ? '' : ' Position') : ''].filter(Boolean).join(', ') + '.' : '';
    $('checkStatus').textContent = improving
        ? 'Suche läuft: ' + improving.done + ' von ' + improving.total + ', ' + improving.found + ' gefunden. Lass die Seite so lange offen.'
        : todo ? 'Die Namenssuche schickt Titel, Adresse und ungefähre Lage an Photon, etwa einen Ort pro Sekunde' + (todo > 60 ? ' (rund ' + Math.ceil(todo * 1.2 / 60) + ' Minuten)' : '') + '. Übernommen wird nur, was eindeutig passt.'
        : 'Die Namenssuche hat hierzu nichts Eindeutiges gefunden. Geh sie nacheinander durch und füge aus Google Maps den Link zum Teilen ein.';
    $('btnReview').hidden = !list.length;
    $('btnImprove').hidden = !improving && !todo;
    $('btnImprove').textContent = improving ? 'Anhalten' : plural(todo, 'Ort', 'Orte') + ' über den Namen suchen';
    const box = $('checkList');
    box.textContent = '';
    list.slice(0, 5).forEach(p => box.appendChild(listItem(p)));
    if (list.length > 5) box.appendChild(el('li', 'muted more', 'und ' + (list.length - 5).toLocaleString('de-DE') + ' weitere'));
}

async function improveAll() {
    if (improving) { improving.stop = true; return; }
    const ids = toCheck().filter(canSearch).map(p => p.id);
    const run = improving = { done: 0, total: ids.length, found: 0, stop: false };
    let failed = false;
    renderCheck();
    const state = p => JSON.stringify([p.title, p.address, p.at]);
    for (const id of ids) {
        if (run.stop) break;
        const p = findPoint(id);
        if (p && (!p.at || p.at[2])) {
            const asked = state(p);
            let hit;
            try { hit = await GEO.improve(p); } catch (e) { failed = true; break; }
            const now = findPoint(id);
            // Inzwischen von Hand geändert oder gelöscht? Dann gilt das.
            if (now && state(now) === asked) {
                if (!hit || hit.at[2]) ui.tried[id] = 1;
                if (hit) {
                    now.at = hit.at;
                    if (!now.address) now.address = hit.address;
                    run.found++;
                    if (!saveStore()) { warnFull(); break; }
                    renderPlaces();
                }
            }
        }
        run.done++;
        renderCheck();
    }
    improving = null;
    Object.keys(ui.tried).forEach(id => { if (!findPoint(id)) delete ui.tried[id]; });
    saveUi();
    renderAll();
    const found = plural(run.found, 'Position', 'Positionen') + ' gefunden.';
    toast(failed ? 'Die Suche ist gerade nicht erreichbar. Bisher ' + found : found);
}

/* ── Dopplungen ── */

function renderDupes() {
    const n = Object.keys(store.apart).length;
    $('btnApartReset').hidden = !n;
    $('btnApartReset').textContent = plural(n, 'Paar', 'Paare') + ' als „Keine Dopplung“ gemerkt, wieder prüfen';
    if (!$('dupePanel').open) return;
    const groups = DUPES.find(ui.radius), box = $('dupes');
    $('dupeStatus').textContent = groups.length ? plural(groups.length, 'Gruppe', 'Gruppen') + ' von Orten im Abstand von höchstens ' + GEO.distance(ui.radius) + '.'
        : 'Keine Orte liegen näher als ' + GEO.distance(ui.radius) + ' beieinander.';
    box.textContent = '';
    groups.slice(0, 30).forEach(g => box.appendChild(dupeGroup(g)));
    if (groups.length > 30) box.appendChild(el('p', 'muted', 'Weitere ' + (groups.length - 30).toLocaleString('de-DE') + ' Gruppen erscheinen, sobald diese erledigt sind.'));
}

function dupeGroup(g) {
    const card = el('div', 'dupe'), ul = el('ul'), radios = uid('r'), chosen = new Set(g.points.map(p => p.id)), many = g.points.length > 2;
    let keep = g.points[0].id;
    card.appendChild(el('p', 'muted', 'Bis zu ' + GEO.distance(g.span) + ' auseinander. Welcher Titel und welche Position sollen bleiben?'));
    const mergeBtn = button('Zusammenlegen', 'primary', () => {
        undoable(plural(chosen.size, 'Ort', 'Orte') + ' zusammengelegt.', () => DUPES.merge(keep, Array.from(chosen)));
        MAP.clearExtras();
    }, 'Kategorien und Beschreibungen kommen zusammen');
    const rows = g.points.map(p => {
        const li = el('li'), radio = el('input'), label = el('label'), check = el('input');
        radio.type = 'radio';
        radio.name = radios;
        radio.id = uid('f');
        radio.checked = p.id === keep;
        label.htmlFor = radio.id;
        label.append(el('b', null, titleOf(p)), el('span', 'muted', [p.title && p.address, catNames(p), p.at[2] ? 'Position nur ungefähr' : ''].filter(Boolean).join(' · ')));
        check.type = 'checkbox';
        check.checked = true;
        check.title = 'Einbeziehen';
        check.setAttribute('aria-label', titleOf(p) + ' einbeziehen');
        check.hidden = !many;
        radio.addEventListener('change', () => { keep = p.id; check.checked = true; refresh(); });
        check.addEventListener('change', refresh);
        li.append(radio, label, check);
        ul.appendChild(li);
        return { p, check };
    });
    function refresh() {
        chosen.clear();
        rows.forEach(r => {
            r.check.disabled = r.p.id === keep;
            if (r.check.checked) chosen.add(r.p.id);
        });
        mergeBtn.disabled = chosen.size < 2;
    }
    refresh();
    const row = el('div', 'actions');
    row.append(mergeBtn, button('Keine Dopplung', 'ghost', () => {
        undoable('Gemerkt, diese Orte gelten nicht mehr als Dopplung.', () => DUPES.setApart(Array.from(chosen.size > 1 ? chosen : g.points.map(p => p.id))));
        MAP.clearExtras();
    }), button('Zeigen', 'ghost', () => showOnMap(() => MAP.showGroup(g.points, ui.radius))));
    card.append(ul, row);
    return card;
}

function setRadius(m) {
    ui.radius = Math.max(1, Math.min(5000, Math.round(m) || 1));
    $('radius').value = ui.radius;
    $('radiusSlider').value = RADII.reduce((best, r, i) => Math.abs(r - ui.radius) < Math.abs(RADII[best] - ui.radius) ? i : best, 0);
    $('radiusSlider').setAttribute('aria-valuetext', GEO.distance(ui.radius));
    saveUi();
}

/* ── Alles zeichnen ── */

function renderAll(fit) {
    renderPlaces();
    renderCheck();
    renderDupes();
    const empty = SYNC.pristine(store), safe = !empty && exported === JSON.stringify(SYNC.plain(store));
    $('btnExport').disabled = $('btnClear').hidden = empty;
    $('btnClear').disabled = !safe;
    $('clearHint').textContent = empty ? '' : safe ? 'Dieser Stand ist exportiert, „Alles löschen“ ist frei.' : '„Alles löschen“ geht erst, wenn du den jetzigen Stand exportiert hast.';
    if (fit === true) MAP.fit(store.points);
}

/* ── Suche ── */

async function search() {
    const text = $('query').value.trim(), hits = $('hits'), status = $('searchStatus');
    hits.textContent = status.textContent = '';
    if (!text) return;
    status.textContent = 'Suche …';
    try {
        const found = await GEO.read(text, /\s\S/.test(text) ? null : MAP.center());
        if ($('query').value.trim() !== text) return;
        if (found || GEO.readable(text)) {
            status.textContent = found && found.at ? '' : NO_POSITION;
            if (found && found.at) MAP.candidate({ at: found.at, title: found.title, address: '', cid: found.cid }, true);
            return;
        }
        const list = await GEO.search(text, MAP.center());
        if ($('query').value.trim() !== text) return;
        status.textContent = list.length ? '' : 'Nichts gefunden.';
        const take = h => {
            hits.textContent = '';
            MAP.candidate({ at: h.at, title: h.title, address: h.address }, true);
        };
        if (list.length === 1) take(list[0]);
        else list.forEach(h => hits.appendChild(hitItem(h, () => take(h))));
    } catch (e) { status.textContent = 'Die Suche ist gerade nicht erreichbar.'; }
}

/* ── Start ── */

function download(name, text) {
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

(function init() {
    loadStore();
    loadUi();

    $('searchForm').addEventListener('submit', e => { e.preventDefault(); search(); });
    $('query').addEventListener('input', () => { $('hits').textContent = $('searchStatus').textContent = ''; });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') $('hits').textContent = ''; });
    document.addEventListener('click', e => { if (!e.target.closest('.search')) $('hits').textContent = ''; });

    $('btnLocate').addEventListener('click', () => MAP.locate(message => {
        const on = MAP.locating();
        $('btnLocate').setAttribute('aria-pressed', String(on));
        $('btnLocate').textContent = on && !MAP.here() ? 'Suche Standort …' : 'Mein Standort';
        if (message) toast(message);
        renderPlaces();
    }));
    $('btnFit').addEventListener('click', () => { MAP.clearExtras(); MAP.fit(visiblePoints()); });
    $('btnNew').addEventListener('click', () => editPoint(null, {}));

    $('btnAllCats').addEventListener('click', () => { ui.filter = []; saveUi(); renderPlaces(); });
    $('btnCats').addEventListener('click', e => editCats(e.currentTarget));
    $('btnFoldAll').addEventListener('click', () => foldAll(true));
    $('btnUnfoldAll').addEventListener('click', () => foldAll(false));
    $('filterText').addEventListener('input', () => { listLimit = PAGE; renderPlaces(); });
    $('sort').addEventListener('change', () => { ui.sort = $('sort').value; saveUi(); renderPlaces(); });
    $('btnMore').addEventListener('click', () => { listLimit += PAGE; renderPlaces(); });
    $('btnImprove').addEventListener('click', improveAll);
    $('btnReview').addEventListener('click', () => { const p = toCheck()[0]; if (p) editPoint(p); });

    $('radiusSlider').max = RADII.length - 1;
    $('radiusSlider').addEventListener('input', () => { setRadius(RADII[$('radiusSlider').value]); renderDupes(); });
    $('radius').addEventListener('change', () => { setRadius(Number($('radius').value)); renderDupes(); });
    $('btnApartReset').addEventListener('click', () => undoable('Alle Paare werden wieder geprüft.', () => { store.apart = {}; }));

    document.querySelectorAll('details[data-panel]').forEach(d => {
        if (typeof ui.open[d.dataset.panel] === 'boolean') d.open = ui.open[d.dataset.panel];
        d.addEventListener('toggle', () => {
            ui.open[d.dataset.panel] = d.open;
            saveUi();
            if (d.id !== 'dupePanel') return;
            renderDupes();
            if (!d.open) MAP.clearExtras();
        });
    });

    $('btnExport').addEventListener('click', () => {
        // meps-2026-12-21-14-05.json: Datum und Uhrzeit (Ortszeit), sortiert sich richtig
        const now = new Date(), stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()]
            .map(n => String(n).padStart(2, '0')).join('-');
        download('meps-' + stamp + '.json', JSON.stringify(IMPORTER.backup(), null, 2));
        exported = JSON.stringify(SYNC.plain(store));
        renderAll();
    });
    $('btnClear').addEventListener('click', async e => {
        const n = store.points.length, c = store.cats.length;
        if (!await confirmFlyover({
            title: 'Alles löschen?', anchor: e.currentTarget, danger: true, confirmLabel: 'Alles löschen',
            message: plural(n, 'Ort', 'Orte') + ' und ' + plural(c, 'Kategorie', 'Kategorien') + ' verschwinden aus diesem Browser. Deine Sicherung bleibt die exportierte Datei. ' +
                'Gleichst du danach per Einmal-Link mit einem anderen Gerät ab, wird dort ebenfalls gelöscht, was hier gelöscht ist.'
        })) return;
        undoable('Alles gelöscht.', () => { store = sanitizeStore(null); });
        exported = null;
        renderAll();
    });
    $('btnImport').addEventListener('click', () => $('importFile').click());
    $('importFile').addEventListener('change', () => {
        const files = Array.from($('importFile').files);
        $('importFile').value = '';
        if (files.length) importFiles(files, $('btnImport'));
    });

    // Änderungen aus einem anderen Tab übernehmen, statt sie beim nächsten Speichern zu überschreiben.
    window.addEventListener('storage', e => { if (e.key === STORE_KEY) { loadStore(); renderAll(); } });

    setRadius(ui.radius);
    MAP.init($('map'));
    renderAll();
    initTransfer();
})();
