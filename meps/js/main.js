/* Meps – Seite zusammensetzen: Ansichten, Suche, Filter, Adressbuch, Nähe, Prüfen, Dopplungen, Daten. */
'use strict';

const $ = id => document.getElementById(id);
const PAGE = 100;                 // so viele Orte zeigt die Liste auf einmal
const RADII = [1, 2, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000];
let listLimit = PAGE;
const PAGES = ['book', 'near', 'map', 'manage'];
let page = 'book';                // sichtbare Ansicht
const NEAR = [500, 1000, 2000, 5000, 10000, 25000, 50000, 0];   // Umkreise zur Auswahl, 0 = egal wie weit
let nearError = '';               // warum der Standort fehlt
let installPrompt = null;         // Angebot des Browsers, die Seite zu installieren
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

/* ── Ansichten ──
 * Das Adressbuch ist der Anfang. Jede andere Ansicht legt einen Eintrag in den Verlauf, damit
 * „Zurück“ (am Handy die Geste) wieder zum Adressbuch führt statt aus der App. depth zählt,
 * wie viele Einträge es bis dorthin sind. */

function pageDepth() { return history.state && history.state.depth || 0; }

/** Wechselt die Ansicht; stack: „Zurück“ führt zur jetzigen statt zum Adressbuch. */
function showPage(name, stack) {
    if (name === page) { window.scrollTo(0, 0); return; }
    const depth = pageDepth();
    applyPage(name);
    try {
        if (name === 'book' && depth) history.go(-depth);
        else if (depth && !stack) history.replaceState({ page: name, depth }, '');
        else if (name !== 'book') history.pushState({ page: name, depth: depth + 1 }, '');
        else history.replaceState(null, '');
    } catch (e) { /* geht auch ohne Verlauf */ }
}

function applyPage(name) {
    page = name;
    $('layout').dataset.page = name;
    document.querySelectorAll('[data-on]').forEach(x => { x.hidden = !x.dataset.on.split(' ').includes(name); });
    document.querySelectorAll('#tabs button').forEach(b => { if (b.dataset.page === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    $('hits').textContent = '';
    window.scrollTo(0, 0);
    if (name === 'near') locate(false);
    else if (name !== 'map') MAP.stopLocate();   // sonst liefe das GPS im Hintergrund weiter
    if (name === 'map') MAP.reveal($('map'));
    showLocating();
    renderPlaces();
}

/* ── Filter ── */

/** Gewählte Kategorie zählt mit allem, was darunter liegt. Bei „ohne Unterkategorie“
 *  zählt nur, was in der Kategorie selbst liegt und in keiner darunter.
 *  words: Wörter aus dem Suchfeld, jedes muss in Name, Beschreibung oder Adresse stehen. */
function filterIds() {
    const ids = new Set(), only = [];
    ui.filter.forEach(id => {
        const top = onlyOf(id);
        if (top) only.push({ id: top, below: catTree(top).slice(1) });
        else if (id === NO_CAT) ids.add(NO_CAT);
        else catTree(id).forEach(x => ids.add(x));
    });
    return { ids, only, words: foldText($('find').value).split(' ').filter(Boolean) };
}

function isVisible(p, f) {
    f = f || filterIds();
    if (ui.filter.length) {
        const own = Object.keys(p.cats);
        const hit = own.length ? own.some(id => f.ids.has(id)) || f.only.some(o => p.cats[o.id] && !o.below.some(id => p.cats[id]))
            : f.ids.has(NO_CAT);
        if (!hit) return false;
    }
    if (!f.words.length) return true;
    const text = foldText([p.title, p.address, p.desc].join(' '));
    return f.words.every(w => text.includes(w));
}

/** Steht ein Suchwort nur in der Beschreibung, die Stelle daraus, sonst ''. */
function descHit(p, words) {
    const seen = foldText(titleOf(p) + ' ' + p.address), word = words.find(w => !seen.includes(w));
    const line = word && p.desc.split('\n').map(l => l.trim()).find(l => foldText(l).includes(word));
    if (!line) return '';
    const from = Math.max(0, foldText(line).indexOf(word) - 30), to = from + 100;
    return (from ? '… ' : '') + line.slice(from, to).trim() + (to < line.length ? ' …' : '');
}

function visiblePoints() {
    const ids = filterIds();
    return store.points.filter(p => isVisible(p, ids));
}

function resetFilter() {
    ui.filter = [];
    $('find').value = '';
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
        : ui.filter.length ? 'Adressbuch, Nähe und Karte zeigen nur die gewählten.' : 'Tippe welche an, um nur diese zu zeigen.';
    $('btnAllCats').hidden = !ui.filter.length;
    const picked = ui.filter.map(id => id === NO_CAT ? 'Ohne Kategorie' : onlyOf(id) ? findCat(onlyOf(id)).name + ' (ohne Unterkategorie)' : findCat(id).name);
    $('catPicked').textContent = picked.length ? ': ' + picked.join(', ') : '';
}

/* ── Adressbuch ── */

const collate = new Intl.Collator('de', { numeric: true }).compare;

/** Buchstabe, unter dem ein Name steht: A–Z, Umlaute beim Grundbuchstaben, alles andere unter #. */
function letterOf(name) {
    const c = name.toUpperCase().normalize('NFD').charAt(0);
    return c >= 'A' && c <= 'Z' ? c : '#';
}

/** Kategorien und die sichtbare Ansicht neu zeichnen. */
function renderPlaces() {
    renderChips();
    if (page === 'manage') return;
    const list = visiblePoints();
    renderFind(list.length);
    if (page === 'map') {
        MAP.draw(list);
        $('btnFit').disabled = !list.some(p => p.at);
    } else if (page === 'near') renderNear(list);
    else renderBook(list);
}

/** Unter dem Suchfeld: wie viel gefunden ist, und bei nichts der Weg zur Suche im Netz. */
function renderFind(n) {
    const text = $('find').value.trim();
    $('findStatus').textContent = !text ? '' : n ? n.toLocaleString('de-DE') + ' Treffer'
        : 'Nichts gefunden' + (ui.filter.length ? ' in den gewählten Kategorien.' : '.');
    $('btnFindNet').hidden = !text || n > 0;
    $('btnFindNet').textContent = netLabel(text);
}

function renderBook(list) {
    const words = filterIds().words;
    const rows = list.map(p => { const name = titleOf(p); return { p, name, letter: letterOf(name) }; });
    const byLetter = (a, b) => a.letter === b.letter ? 0 : a.letter === '#' ? -1 : b.letter === '#' ? 1 : a.letter < b.letter ? -1 : 1;
    const byName = (a, b) => byLetter(a, b) || collate(a.name, b.name), az = ui.sort === 'name';
    rows.sort(az ? byName : (a, b) => b.p.made - a.p.made || byName(a, b));
    $('sort').value = ui.sort;
    $('listTitle').textContent = 'Orte (' + (list.length === store.points.length ? '' : list.length.toLocaleString('de-DE') + ' von ') + store.points.length.toLocaleString('de-DE') + ')';

    const box = $('list');
    let ul = null, letter = '';
    box.textContent = '';
    rows.slice(0, listLimit).forEach(r => {
        if (!ul || (az && r.letter !== letter)) {
            const part = el('section');
            letter = r.letter;
            if (az) { part.dataset.letter = letter; part.appendChild(el('h3', 'letter', letter)); }
            part.appendChild(ul = el('ul', 'places'));
            box.appendChild(part);
        }
        ul.appendChild(listItem(r.p, null, words));
    });
    $('btnMore').hidden = rows.length <= listLimit;
    $('listEmpty').hidden = rows.length > 0;
    $('listEmpty').textContent = words.length ? ''   // steht schon unter dem Suchfeld
        : store.points.length ? 'Kein Ort passt zum Filter.'
        : 'Noch keine Orte. Lege oben mit „+ Neu“ einen an, füge einen Link aus Google Maps ein oder hole deine gespeicherten Orte unter „Verwalten“.';

    // Leiste zum Springen, erst wenn sich das lohnt
    const bar = $('az'), first = new Map();
    rows.forEach((r, i) => { if (!first.has(r.letter)) first.set(r.letter, i); });
    bar.hidden = !az || rows.length < 20 || first.size < 3;
    bar.textContent = '';
    if (!bar.hidden) first.forEach((at, x) => {
        const b = el('button', null, x);
        b.type = 'button';
        b.addEventListener('click', () => {
            if (at >= listLimit) { listLimit = at + PAGE; renderPlaces(); }
            box.querySelector('[data-letter="' + x + '"]').scrollIntoView({ block: 'start' });
        });
        bar.appendChild(b);
    });
}

/** Zeile in einer Liste; m: Entfernung in Metern, words: Suchwörter. */
function listItem(p, m, words) {
    const li = el('li'), b = el('button', 'place'), text = el('span', 'place-text');
    const cats = catNames(p), hit = words && words.length ? descHit(p, words) : '';
    b.type = 'button';
    text.appendChild(el('b', null, titleOf(p)));
    if (p.title && (p.address || p.at)) text.appendChild(el('span', 'muted', p.address || GEO.format(p.at)));
    if (cats) text.appendChild(el('span', 'muted', cats));
    if (hit) text.appendChild(el('span', 'found', hit));
    if (!p.at) text.appendChild(el('span', 'warn', 'ohne Position'));
    else if (p.at[2]) text.appendChild(el('span', 'warn', 'Position nur ungefähr'));
    b.append(dot(colorsOf(p), p.at && p.at[2]), text);
    if (Number.isFinite(m)) b.appendChild(el('span', 'far', GEO.distance(m)));
    b.addEventListener('click', () => showPoint(p));
    li.appendChild(b);
    return li;
}

/** Eintrag im Adressbuch: kleine Karte, alles zum Ort und was man damit tun kann. */
async function showPoint(p) {
    const body = el('div', 'entry'), row = el('div', 'actions'), open = el('p', 'map-links');
    const name = [p.title, p.address].filter(Boolean).join(', '), mapBox = p.at && el('div', 'mini-map is-view');
    if (mapBox) {
        mapBox.setAttribute('role', 'region');
        mapBox.setAttribute('aria-label', 'Lage auf der Karte');
        body.appendChild(mapBox);
    }
    MAP.facts(body, p);
    // Eine ungefähre Position führt daneben, dann lieber die Adresse.
    const goal = p.at && (!p.at[2] || !p.address) ? p.at[0] + ',' + p.at[1] : name;
    if (goal) {
        const route = el('a', 'btn btn-primary', 'Route');
        route.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(goal);
        route.target = '_blank';
        route.rel = 'noopener noreferrer';
        route.title = 'Route dorthin in Google Maps';
        row.appendChild(route);
    }
    if (p.at) row.appendChild(button('Auf der Karte', 'ghost', () => done('map')));
    const text = p.address || (p.at ? GEO.format(p.at) : '');
    if (text) row.appendChild(button(p.address ? 'Adresse kopieren' : 'Koordinaten kopieren', 'ghost', async () => {
        try { await navigator.clipboard.writeText(text); toast('Kopiert.'); } catch (e) { toast('Der Browser gibt die Zwischenablage nicht frei.'); }
    }));
    if (navigator.share) row.appendChild(button('Teilen', 'ghost', () => {
        const data = { title: titleOf(p), text: name || GEO.format(p.at) };
        if (p.at) data.url = 'https://www.google.com/maps/search/?api=1&query=' + p.at[0] + ',' + p.at[1];
        navigator.share(data).catch(() => { /* abgebrochen */ });
    }));
    MAP.links(open, p);
    body.append(row, open);
    body.tabIndex = -1;   // Fokus oben: Läge er auf „Schließen“, wäre die Karte bei langen Einträgen weggescrollt
    let done = null, removeMap = null;
    const what = await openFlyover({
        title: titleOf(p), body, wide: true, focus: body,
        onOpen: close => {
            done = close;
            if (mapBox) removeMap = MAP.view(mapBox, p.at);
        },
        buttons: [{ label: 'Bearbeiten', kind: 'ghost', value: 'edit' }, { label: 'Schließen', kind: 'primary', value: null }]
    });
    if (removeMap) removeMap();
    const now = findPoint(p.id);   // kann inzwischen in einem anderen Tab geändert sein
    if (!now) return;
    if (what === 'edit') editPoint(now);
    else if (what === 'map') showOnMap(() => MAP.focus(now));
}

/** Zur Karte wechseln und dort etwas zeigen; „Zurück“ führt wieder hierher. */
function showOnMap(action) {
    showPage('map', true);
    action();
}

/* ── In der Nähe ── */

function locate(center) {
    nearError = '';
    MAP.locate(message => {
        if (message) { nearError = message; if (page === 'map') toast(message); }
        showLocating();
        if (page === 'near') renderPlaces();
    }, center);
}

function showLocating() {
    const on = MAP.locating();
    $('btnLocate').setAttribute('aria-pressed', String(on));
    $('btnLocate').textContent = on && !MAP.here() ? 'Suche Standort …' : 'Mein Standort';
}

function radiusLabel(m) { return m ? 'bis ' + GEO.distance(m) : 'egal wie weit'; }

function renderNear(list) {
    const here = MAP.here(), box = $('nearList'), status = $('nearStatus'), words = filterIds().words;
    box.textContent = '';
    $('btnNearRetry').hidden = MAP.locating();
    $('btnNearMap').hidden = !here;
    $('nearTitle').textContent = 'In der Nähe';
    if (!here) {
        status.textContent = nearError || 'Suche deinen Standort …';
        return;
    }
    const rows = list.filter(p => p.at).map(p => ({ p, m: GEO.meters(here, p.at) })).sort((a, b) => a.m - b.m);
    const close = ui.near ? rows.filter(r => r.m <= ui.near) : rows, show = close.length ? close.slice(0, PAGE) : rows.slice(0, 5);
    $('nearTitle').textContent = 'In der Nähe (' + close.length.toLocaleString('de-DE') + ')';
    status.textContent = !rows.length ? (store.points.length ? 'Kein Ort mit Position passt zum Filter.' : 'Noch keine Orte im Adressbuch.')
        : !close.length ? 'Im Umkreis von ' + GEO.distance(ui.near) + ' ist nichts. Am nächsten:'
        : close.length > PAGE ? 'Die nächsten ' + PAGE + ', Entfernung in Luftlinie.' : 'Entfernung in Luftlinie.';
    show.forEach(r => box.appendChild(listItem(r.p, r.m, words)));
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

/* ── Neuen Ort suchen ──
 * Das Feld neben „+ Neu“ sucht im Netz, aber erst auf Knopfdruck oder mit Enter. Was schon
 * gespeichert ist, findet das Suchfeld über der Liste (isVisible), das nie ins Netz geht. */

function netLabel(text) { return GEO.readable(text) ? 'Daraus einen neuen Ort anlegen' : '„' + text + '“ im Netz suchen'; }

function renderNet() {
    const text = $('query').value.trim();
    $('btnNet').hidden = !text;
    $('btnNet').textContent = netLabel(text);
}

/** Fundstelle: auf der Karte zeigen, sonst gleich als neuen Eintrag öffnen. */
function takeFound(c) {
    $('query').value = $('hits').textContent = $('searchStatus').textContent = '';
    renderNet();
    if (page === 'map') MAP.candidate(c, true); else editPoint(null, c);
}

async function search() {
    const text = $('query').value.trim(), hits = $('hits'), status = $('searchStatus');
    hits.textContent = status.textContent = '';
    if (!text) return;
    status.textContent = 'Suche …';
    const near = MAP.here() || MAP.center();
    try {
        const found = await GEO.read(text, /\s\S/.test(text) ? null : near);
        if ($('query').value.trim() !== text) return;
        if (found || GEO.readable(text)) {
            if (found && found.at) takeFound({ at: found.at, title: found.title, address: '', cid: found.cid });
            else status.textContent = NO_POSITION;
            return;
        }
        const list = await GEO.search(text, near);
        if ($('query').value.trim() !== text) return;
        status.textContent = list.length ? '' : 'Nichts gefunden.';
        list.forEach(h => hits.appendChild(hitItem(h, () => takeFound({ at: h.at, title: h.title, address: h.address }))));
    } catch (e) { status.textContent = 'Die Suche ist gerade nicht erreichbar.'; }
}

/* ── App ── */

function initInstall() {
    const installed = document.documentElement.classList.contains('is-standalone');
    $('installPanel').hidden = installed;
    if (installed) return;
    const show = () => { $('btnInstall').hidden = !installPrompt; $('installHint').hidden = !!installPrompt; };
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; show(); });
    window.addEventListener('appinstalled', () => { installPrompt = null; $('installPanel').hidden = true; toast('Meps ist installiert.'); });
    $('btnInstall').addEventListener('click', async () => {
        const ask = installPrompt;
        installPrompt = null;   // gilt nur einmal
        if (ask) { ask.prompt(); await ask.userChoice; }
        show();
    });
}

/** Start über das App-Symbol (Kurzbefehle) oder „Teilen“ aus einer anderen App, siehe manifest.webmanifest. */
function openFromLink() {
    const q = new URLSearchParams(location.search), shared = ['titel', 'text', 'link'].map(k => (q.get(k) || '').trim()).filter(Boolean);
    const start = q.has('nah') ? 'near' : history.state && PAGES.includes(history.state.page) ? history.state.page : 'book';
    if (q.has('nah') || q.has('neu') || shared.length) {
        try { history.replaceState(start === 'book' ? null : { page: start, depth: 0 }, '', location.pathname + location.hash); } catch (e) { /* bleibt stehen */ }
    }
    applyPage(start);
    if (shared.length) {
        // Google Maps teilt Name und Link zusammen in einem Text; der Link ist genauer.
        const text = shared.join(' '), url = text.match(/https?:\/\/\S+/);
        editPoint(null, {}, url ? url[0] : text);
    } else if (q.has('neu')) editPoint(null, {});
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

    $('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showPage(b.dataset.page); });
    window.addEventListener('popstate', e => {
        const name = e.state && PAGES.includes(e.state.page) ? e.state.page : 'book';
        if (name !== page) applyPage(name);
    });

    $('searchForm').addEventListener('submit', e => {
        e.preventDefault();
        search();
    });
    $('btnNet').addEventListener('click', search);
    $('query').addEventListener('input', () => {
        $('hits').textContent = $('searchStatus').textContent = '';
        renderNet();
    });
    $('find').addEventListener('input', () => { listLimit = PAGE; renderPlaces(); });
    onEnter($('find'), () => $('find').blur());   // gefiltert ist schon, nur die Tastatur weg
    $('btnFindNet').addEventListener('click', () => {
        $('query').value = $('find').value;
        $('find').value = '';
        renderNet();
        renderPlaces();
        window.scrollTo(0, 0);   // die Treffer erscheinen oben
        search();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') $('hits').textContent = ''; });
    document.addEventListener('click', e => { if (!e.target.closest('.search')) $('hits').textContent = ''; });

    $('btnLocate').addEventListener('click', () => {
        if (MAP.locating()) { MAP.stopLocate(); showLocating(); } else locate(true);
    });
    $('btnNearRetry').addEventListener('click', () => { locate(false); renderPlaces(); });
    $('btnNearMap').addEventListener('click', () => showOnMap(() => MAP.around(ui.near || 5000)));
    NEAR.forEach(m => { const o = el('option', null, radiusLabel(m)); o.value = m; $('nearRadius').appendChild(o); });
    if (!NEAR.includes(ui.near)) ui.near = 2000;
    $('nearRadius').value = ui.near;
    $('nearRadius').addEventListener('change', () => { ui.near = Number($('nearRadius').value); saveUi(); renderPlaces(); });
    $('btnFit').addEventListener('click', () => { MAP.clearExtras(); MAP.fit(visiblePoints()); });
    $('btnNew').addEventListener('click', () => editPoint(null, {}));

    $('btnAllCats').addEventListener('click', () => { ui.filter = []; saveUi(); renderPlaces(); });
    $('btnCats').addEventListener('click', e => editCats(e.currentTarget));
    $('btnFoldAll').addEventListener('click', () => foldAll(true));
    $('btnUnfoldAll').addEventListener('click', () => foldAll(false));
    $('sort').addEventListener('change', () => { ui.sort = $('sort').value; listLimit = PAGE; saveUi(); renderPlaces(); });
    $('btnMore').addEventListener('click', () => { listLimit += PAGE; renderPlaces(); });
    $('btnImprove').addEventListener('click', improveAll);
    $('btnReview').addEventListener('click', () => { const p = toCheck()[0]; if (p) editPoint(p); });

    $('radiusSlider').max = RADII.length - 1;
    $('radiusSlider').addEventListener('input', () => { setRadius(RADII[$('radiusSlider').value]); renderDupes(); });
    $('radius').addEventListener('change', () => { setRadius(Number($('radius').value)); renderDupes(); });
    $('btnApartReset').addEventListener('click', () => undoable('Alle Paare werden wieder geprüft.', () => { store.apart = {}; }));

    // Am Handy stehen die Kategorien sonst vor dem Adressbuch.
    if (window.matchMedia('(min-width: 960.02px)').matches) $('catPanel').open = true;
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
    renderNet();
    initInstall();
    openFromLink();
    renderAll();
    initTransfer();
})();
