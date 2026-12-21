/* Meps – Formulare: Ort, Kategorien und Import (in Flyovers). */
'use strict';

function field(label, input) {
    const f = el('div', 'field'), l = el('label', null, label);
    if (!input.id) input.id = uid('f');
    l.htmlFor = input.id;
    f.append(l, input);
    return f;
}

function inputEl(value, placeholder, max) {
    const i = el('input');
    i.type = 'text';
    i.value = value || '';
    if (placeholder) i.placeholder = placeholder;
    if (max) i.maxLength = max;
    return i;
}

function onEnter(input, action) {
    input.addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        action();
    });
}

/** Am Handy nicht gleich die Tastatur aufklappen. */
function startFocus(form, input) {
    if (window.matchMedia('(pointer: fine)').matches) return input;
    form.tabIndex = -1;
    return form;
}

/* ── Ort ── */

/** Ort anlegen (p = null, Vorgaben in draft) oder ändern. draft.extra: neue, noch nicht
 *  gespeicherte Kategorien; draft.asked: keine Adresse mehr zur Position suchen. */
async function editPoint(p, draft) {
    const isNew = !p;
    const d = Object.assign({ title: '', address: '', desc: '', at: null, cats: {}, cid: '' }, p ? SYNC.copy(p) : null, draft);
    // Gerade gefilterte Kategorien liegen für einen neuen Ort nahe.
    if (isNew && !draft.cats) d.cats = Object.fromEntries(ui.filter.filter(findCat).map(id => [id, 1]));

    const form = el('div', 'form');
    const title = inputEl(d.title, 'z. B. Lieblingscafé', 300), address = inputEl(d.address, 'Straße, Ort', 500);
    const coords = inputEl(d.at ? GEO.format(d.at) : '', '52.52000, 13.40500');
    const desc = el('textarea');
    desc.rows = 3;
    desc.maxLength = 10000;
    desc.value = d.desc;
    const status = el('p', 'hint'), hits = el('ul', 'hits');
    status.setAttribute('role', 'status');
    const roughRow = el('p', 'warn'), nearBox = el('p', 'warn');

    let coordsShown = coords.value;
    /** Position aus dem Feld; unverändert bleibt sie so genau, wie sie war. */
    function readAt() {
        if (coords.value.trim() === coordsShown.trim()) return d.at;
        const link = GEO.parseLink(coords.value);
        return GEO.parseCoords(coords.value) || (link && link.at) || null;
    }

    function setAt(at) {
        d.at = at;
        coords.value = coordsShown = at ? GEO.format(at) : '';
        refresh();
    }

    function refresh() {
        const at = readAt(), typed = coords.value.trim();
        coords.classList.toggle('invalid', !!typed && !at);
        roughRow.hidden = !(at && at[2]);
        reverseBtn.disabled = !at;
        const close = at ? DUPES.near(at, ui.radius, p && p.id) : [];
        nearBox.hidden = !close.length;
        nearBox.textContent = close.length ? 'Im Umkreis von ' + GEO.distance(ui.radius) + ' schon gespeichert: ' +
            close.slice(0, 3).map(x => titleOf(x.p) + ' (' + GEO.distance(x.m) + ')').join(', ') + (close.length > 3 ? ' und ' + (close.length - 3) + ' weitere' : '') : '';
    }

    const searchBtn = button('Position suchen', 'ghost', async () => {
        const text = address.value.trim() || title.value.trim();
        hits.textContent = '';
        if (!text) { status.textContent = 'Erst eine Adresse eintragen.'; return; }
        status.textContent = 'Suche …';
        try {
            const list = await GEO.search(text, d.at || MAP.center(), 6);
            status.textContent = list.length ? '' : 'Nichts gefunden.';
            list.forEach(h => hits.appendChild(hitItem(h, () => {
                hits.textContent = '';
                address.value = h.address || address.value;
                if (!title.value.trim()) title.value = h.title;
                setAt(h.at);
            })));
        } catch (e) { status.textContent = 'Die Suche ist gerade nicht erreichbar.'; }
    });

    /** Adresse zur Position; quiet: im Hintergrund, nur falls noch keine dasteht. */
    async function fillAddress(quiet) {
        const at = readAt();
        if (!at) return;
        if (!quiet) status.textContent = 'Suche …';
        try {
            const text = await GEO.reverse(at);
            if (!quiet) status.textContent = text ? '' : 'Keine Adresse in der Nähe gefunden.';
            if (text && (!quiet || !address.value.trim())) address.value = text;
        } catch (e) { if (!quiet) status.textContent = 'Die Suche ist gerade nicht erreichbar.'; }
    }

    const reverseBtn = button('Adresse zur Position', 'ghost', () => fillAddress(false));
    const posActions = el('div', 'actions');
    posActions.append(searchBtn, button('Auf der Karte wählen', 'ghost', () => finish('pick')), reverseBtn);
    roughRow.append('Position nur ungefähr. ', button('Stimmt so', 'link', () => { const at = readAt(); setAt([at[0], at[1], 0]); }));

    /* Kategorien; neue entstehen erst beim Speichern. */
    const chips = el('div', 'chips'), extra = d.extra || [];
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Kategorien');
    function drawChips() {
        chips.textContent = '';
        sortedCats().map(c => ({ id: c.id, name: c.name, color: COLORS[c.color] })).concat(extra).forEach(c => {
            const b = el('button', 'chip');
            b.type = 'button';
            b.append(dot([c.color]), c.name);
            b.setAttribute('aria-pressed', String(!!d.cats[c.id]));
            b.addEventListener('click', () => {
                if (d.cats[c.id]) delete d.cats[c.id]; else d.cats[c.id] = 1;
                b.setAttribute('aria-pressed', String(!!d.cats[c.id]));
            });
            chips.appendChild(b);
        });
        chips.hidden = !chips.children.length;
    }
    const catName = inputEl('', 'Neue Kategorie', 80);
    catName.setAttribute('aria-label', 'Neue Kategorie');
    function addCat() {
        const name = catName.value.trim(), same = c => norm(c.name) === norm(name);
        if (!name) return;
        let c = store.cats.find(same) || extra.find(same);
        if (!c) extra.push(c = { id: uid('n'), name, color: NO_CAT_COLOR });
        d.cats[c.id] = 1;
        catName.value = '';
        drawChips();
    }
    const catAdd = el('div', 'inline'), catField = el('div', 'field');
    catAdd.append(catName, button('Hinzufügen', 'ghost', addCat));
    catField.append(el('span', 'field-label', 'Kategorien'), chips, catAdd);

    form.append(field('Titel', title), field('Adresse', address), field('Koordinaten', coords), posActions, status, hits, roughRow, nearBox, field('Beschreibung', desc), catField);
    coords.addEventListener('input', refresh);
    onEnter(address, () => searchBtn.click());
    onEnter(catName, addCat);
    onEnter(title, () => finish('save'));
    onEnter(coords, () => finish('save'));

    drawChips();
    refresh();
    if (isNew && d.at && !d.address && !d.asked) fillAddress(true);

    let closeForm = null;
    function finish(what) {
        addCat();
        if (what === 'save') {
            if (coords.value.trim() && !readAt()) {
                status.textContent = 'Die Koordinaten sind nicht lesbar. Erwartet wird Breite, Länge, z. B. 52.52, 13.405.';
                coords.focus();
                return;
            }
            if (!title.value.trim() && !address.value.trim() && !readAt()) {
                status.textContent = 'Bitte mindestens Titel, Adresse oder Koordinaten eintragen.';
                title.focus();
                return;
            }
        }
        closeForm(what);
    }

    const result = await openFlyover({
        title: isNew ? 'Neuer Ort' : 'Ort bearbeiten', body: form, wide: true, keep: true, focus: startFocus(form, title),
        onOpen: close => { closeForm = close; },
        buttons: [
            !isNew && { label: 'Löschen', kind: 'danger', value: 'delete' },
            { label: 'Abbrechen', kind: 'ghost', value: null },
            { label: 'Speichern', kind: 'primary', onClick: () => finish('save') }
        ].filter(Boolean)
    });

    const typed = { title: title.value.trim(), address: address.value.trim(), desc: desc.value.trim(), at: readAt(), cats: d.cats };

    if (result === 'pick') {
        const at = await MAP.pick(typed.at);
        editPoint(p, Object.assign(typed, { cid: d.cid, extra, asked: !!typed.address }, at ? { at } : null));
        return;
    }
    if (result === 'delete') {
        undoable('„' + titleOf(p) + '“ gelöscht.', () => deletePoint(p.id));
        return;
    }
    if (result !== 'save') return;
    extra.forEach(c => {
        if (!typed.cats[c.id]) return;
        delete typed.cats[c.id];
        typed.cats[ensureCat(c.name).id] = 1;
    });
    const target = p && findPoint(p.id);   // kann inzwischen in einem anderen Tab gelöscht sein
    const clean = sanitizePoint(Object.assign({}, target || p || { cid: d.cid }, typed));
    if (target) Object.assign(target, clean); else store.points.push(clean);
    delete ui.tried[clean.id];
    commit();
    MAP.clearExtras();
    // Passt der Filter nicht dazu, wäre der Ort sonst gleich unsichtbar.
    if (!isVisible(clean)) resetFilter();
    if (clean.at) MAP.focus(clean);
    else toast('Gespeichert, noch ohne Position auf der Karte.');
}

/** Eintrag einer Trefferliste. */
function hitItem(h, onClick) {
    const li = el('li'), b = el('button');
    b.type = 'button';
    b.append(el('b', null, h.title || h.address || GEO.format(h.at)));
    if (h.title && h.address) b.append(el('span', null, h.address));
    b.addEventListener('click', onClick);
    li.appendChild(b);
    return li;
}

/* ── Kategorien ── */

function editCats(anchor) {
    const body = el('div', 'form'), list = el('div', 'cat-list'), counts = {};
    store.points.forEach(p => Object.keys(p.cats).forEach(id => { counts[id] = (counts[id] || 0) + 1; }));

    function row(id) {
        // Immer frisch nachschlagen: Ein anderer Tab kann den Stand inzwischen ersetzt haben.
        const cat = findCat(id), n = counts[id] || 0;
        const r = el('div', 'cat-row'), color = el('button', 'swatch'), palette = el('div', 'palette');
        color.type = 'button';
        color.style.background = COLORS[cat.color];
        color.setAttribute('aria-label', 'Farbe von ' + cat.name + ' ändern');
        color.addEventListener('click', () => { palette.hidden = !palette.hidden; });
        palette.hidden = true;
        COLORS.forEach((hex, i) => {
            const b = el('button', 'swatch');
            b.type = 'button';
            b.style.background = hex;
            b.setAttribute('aria-label', 'Farbe ' + (i + 1));
            b.addEventListener('click', () => {
                const c = findCat(id);
                if (!c) return;
                c.color = i;
                color.style.background = hex;
                palette.hidden = true;
                color.focus();
                commit();
            });
            palette.appendChild(b);
        });
        const name = inputEl(cat.name, '', 80);
        name.setAttribute('aria-label', 'Name');
        onEnter(name, () => name.blur());
        name.addEventListener('change', () => {
            const c = findCat(id), v = name.value.trim(), twin = store.cats.find(x => x.id !== id && norm(x.name) === norm(v));
            if (!c) return;
            if (!v || twin) {
                name.value = c.name;
                if (twin) toast('„' + twin.name + '“ gibt es schon.');
                return;
            }
            c.name = v;
            commit();
        });
        const del = button('Löschen', 'danger', async b => {
            const c = findCat(id);
            if (c && n && !await confirmFlyover({
                title: 'Kategorie „' + c.name + '“ löschen?', message: plural(n, 'Ort bleibt', 'Orte bleiben') + ' erhalten, nur ohne diese Kategorie.',
                confirmLabel: 'Löschen', danger: true, anchor: b
            })) return;
            r.remove();
            if (c) undoable('Kategorie „' + c.name + '“ gelöscht.', () => deleteCat(id));
        });
        r.append(color, name, el('span', 'muted', plural(n, 'Ort', 'Orte')), del, palette);
        return r;
    }

    sortedCats().forEach(c => list.appendChild(row(c.id)));
    const name = inputEl('', 'z. B. Restaurants', 80);
    function add() {
        if (!name.value.trim()) return;
        const before = store.cats.length, c = ensureCat(name.value);
        if (store.cats.length > before) { list.appendChild(row(c.id)); commit(); } else toast('„' + c.name + '“ gibt es schon.');
        name.value = '';
        name.focus();
    }
    onEnter(name, add);
    const adder = field('Neue Kategorie', name), line = el('div', 'inline');
    line.append(name, button('Hinzufügen', 'primary', add));
    adder.appendChild(line);
    body.append(list, adder);
    openFlyover({ title: 'Kategorien', body, wide: true, anchor, focus: startFocus(body, name), buttons: [{ label: 'Fertig', kind: 'ghost', value: true }] });
}

/* ── Import ── */

async function importFiles(files, anchor) {
    let found;
    toast('Lese Datei …');
    try { found = await IMPORTER.read(files); } catch (e) {
        console.warn('Meps: Import', e);
        hideToast();
        // Eigene Meldungen sind schlichte Errors, alles andere stammt vom Browser.
        alertFlyover({ title: 'Import nicht möglich', message: e.constructor === Error ? e.message : 'Die Datei ist nicht lesbar. Ist sie vollständig heruntergeladen?', anchor });
        return;
    }
    hideToast();
    if (found.backup) importBackup(found.backup, anchor); else importSources(found.sources);
}

async function importBackup(data, anchor) {
    const what = plural(data.points.length, 'Ort', 'Orte') + ' in ' + plural(data.cats.length, 'Kategorie', 'Kategorien');
    const choice = SYNC.pristine(store) ? 'add' : await openFlyover({
        title: 'Sicherung einlesen', anchor,
        message: 'Die Datei enthält ' + what + '. „Hinzufügen“ behält alles, was hier schon steht, und ergänzt, was fehlt.',
        buttons: [{ label: 'Abbrechen', value: null, kind: 'ghost' }, { label: 'Alles ersetzen', value: 'replace', kind: 'ghost' }, { label: 'Hinzufügen', value: 'add', kind: 'primary', autofocus: true }]
    });
    if (!choice) return;
    let res;
    undoable(() => choice === 'replace' ? 'Ersetzt durch ' + what + '.' : importSummary(res), () => {
        if (choice === 'replace') store = data; else res = IMPORTER.addBackup(data);
    });
    MAP.fit(store.points);
}

function importSummary(res) {
    return plural(res.added, 'neuer Ort', 'neue Orte') + (res.known ? ', ' + plural(res.known, 'war', 'waren') + ' schon da' : '') + '.';
}

async function importSources(sources) {
    const body = el('div', 'form'), summary = el('p', 'hint'), names = el('datalist');
    summary.setAttribute('role', 'status');
    names.id = uid('l');
    sortedCats().forEach(c => { const o = el('option'); o.value = c.name; names.appendChild(o); });
    body.append(el('p', 'hint', 'Jede Liste wird eine Kategorie, den Namen kannst du ändern. Steht ein Ort in mehreren Listen, bekommt er alle.'));
    const rows = sources.map(s => {
        const r = el('div', 'import-row'), check = el('input'), name = inputEl(s.name, 'ohne Kategorie', 80), label = el('label');
        check.type = 'checkbox';
        check.checked = true;
        check.id = uid('f');
        label.htmlFor = check.id;
        label.append(el('b', null, s.name), el('span', 'muted', plural(s.places.length, 'Ort', 'Orte') + (s.skipped ? ', ' + s.skipped + ' übersprungen' : '')));
        name.setAttribute('list', names.id);
        name.setAttribute('aria-label', 'Kategorie für ' + s.name);
        check.addEventListener('change', () => { name.disabled = !check.checked; count(); });
        r.append(check, label, name);
        body.appendChild(r);
        return { s, check, name };
    });
    const chosen = () => rows.filter(r => r.check.checked);
    const skipped = sources.some(s => s.skipped);
    function count() {
        const res = IMPORTER.add(chosen().flatMap(r => r.s.places.map(place => ({ place, cats: [] }))), true);
        summary.textContent = importSummary(res) + (res.rough ? ' Bei ' + res.rough.toLocaleString('de-DE') + ' steht die Position nur ungefähr fest, sie kommt aus dem Google-Link.' : '') +
            (res.open ? ' ' + plural(res.open, 'Ort hat', 'Orte haben') + ' gar keine Position.' : '') +
            (skipped ? ' Übersprungen wird, was kein einzelner Ort ist, z. B. Links zu Webseiten oder Linien.' : '');
    }
    body.append(names, summary);
    count();
    const ok = await openFlyover({
        title: 'Orte importieren', body, wide: true, keep: true,
        buttons: [{ label: 'Abbrechen', value: false, kind: 'ghost' }, { label: 'Importieren', value: true, kind: 'primary', autofocus: true }]
    });
    if (!ok || !chosen().length) return;
    let res;
    undoable(() => importSummary(res), () => {
        res = IMPORTER.add(chosen().flatMap(r => {
            const cats = r.name.value.trim() ? [ensureCat(r.name.value).id] : [];
            return r.s.places.map(place => ({ place, cats }));
        }));
    });
    resetFilter();
    MAP.fit(store.points);
}
