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

/** Ort anlegen (p = null, Vorgaben in draft) oder ändern. shared: Text, der gleich wie
 *  Eingefügtes gelesen wird, z. B. aus Google Maps an die App geteilt. */
async function editPoint(p, draft, shared) {
    const isNew = !p;
    const d = Object.assign({ title: '', address: '', desc: '', at: null, cats: {}, cid: '' }, p ? SYNC.copy(p) : null, draft);
    // Gerade gefilterte Kategorien liegen für einen neuen Ort nahe.
    if (isNew) {
        d.cats = Object.fromEntries(ui.filter.map(id => onlyOf(id) || id).filter(findCat).map(id => [id, 1]));
        dropUpperCats(store.cats, [d]);
    }
    // Der nächste Ort zum Prüfen, damit man ohne Umweg über die Liste weiterkommt
    const queue = toCheck(), place = queue.indexOf(p);
    const nextId = place < 0 || queue.length < 2 ? null : queue[(place + 1) % queue.length].id;

    const form = el('div', 'form');
    const title = inputEl(d.title, 'z. B. Lieblingscafé', 300), address = inputEl(d.address, 'Straße, Ort', 500);
    const coords = inputEl(d.at ? GEO.format(d.at) : '', '52.52000, 13.40500');
    const pasted = inputEl('', 'Link, Plus Code oder Koordinaten');
    const desc = el('textarea');
    desc.rows = 3;
    desc.maxLength = 10000;
    desc.value = d.desc;
    const status = el('p', 'hint'), hits = el('ul', 'hits'), links = el('p', 'map-links'), mapBox = el('div', 'mini-map');
    status.setAttribute('role', 'status');
    mapBox.setAttribute('role', 'region');
    mapBox.setAttribute('aria-label', 'Position auf der Karte');
    const roughRow = el('p', 'warn'), nearBox = el('p', 'warn');
    let small = null;   // kleine Karte, sobald der Flyover offen ist

    /* Position */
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
        if (small) small.set(at);
        MAP.links(links, { title: title.value.trim(), address: address.value.trim(), at, cid: d.cid });
        const close = at ? DUPES.near(at, ui.radius, p && p.id) : [];
        nearBox.hidden = !close.length;
        nearBox.textContent = close.length ? 'Im Umkreis von ' + GEO.distance(ui.radius) + ' schon gespeichert: ' +
            close.slice(0, 3).map(x => titleOf(x.p) + ' (' + GEO.distance(x.m) + ')').join(', ') + (close.length > 3 ? ' und ' + (close.length - 3) + ' weitere' : '') : '';
    }

    function showHits(list) {
        hits.textContent = '';
        list.forEach(h => hits.appendChild(hitItem(h, () => {
            hits.textContent = status.textContent = '';
            address.value = h.address || address.value;
            if (!title.value.trim()) title.value = h.title;
            setAt(h.at);
        })));
    }

    const searchBtn = button('Position suchen', 'ghost', () => searchFor(address.value.trim() || title.value.trim()));

    async function searchFor(text) {
        hits.textContent = '';
        if (!text) { status.textContent = 'Erst eine Adresse eintragen.'; return; }
        status.textContent = 'Suche …';
        try {
            const list = await GEO.search(text, readAt() || MAP.center(), 6);
            status.textContent = list.length ? '' : 'Nichts gefunden.';
            showHits(list);
        } catch (e) { status.textContent = 'Die Suche ist gerade nicht erreichbar.'; }
    }

    /** Adresse zur Position; quiet: im Hintergrund, nur falls noch keine dasteht. */
    async function fillAddress(quiet) {
        const at = readAt();
        if (!at || (quiet && address.value.trim())) return;
        if (!quiet) status.textContent = 'Suche …';
        try {
            const text = await GEO.reverse(at);
            if (!quiet) status.textContent = text ? '' : 'Keine Adresse in der Nähe gefunden.';
            if (!text || (quiet && address.value.trim())) return;
            const clean = !isDirty();
            address.value = text;
            if (clean) saved = state();   // von selbst ergänzt, keine Eingabe
        } catch (e) { if (!quiet) status.textContent = 'Die Suche ist gerade nicht erreichbar.'; }
    }

    const reverseBtn = button('Adresse zur Position', 'ghost', () => fillAddress(false));
    const posActions = el('div', 'actions');
    posActions.append(searchBtn, reverseBtn);
    roughRow.append('Position nur ungefähr. ', button('Stimmt so', 'link', () => { const at = readAt(); setAt([at[0], at[1], 0]); }));

    /* Aus Google Maps: Eingefügtes wird sofort übernommen. */
    let reading = 0;
    async function takePasted(searchToo) {
        const text = pasted.value.trim(), run = ++reading;
        if (!text) return;
        if (!GEO.readable(text)) {
            if (searchToo) searchFor(text);
            return;
        }
        hits.textContent = '';
        status.textContent = 'Lese Position …';
        let found;
        try { found = await GEO.read(text, readAt()); } catch (e) {
            if (run === reading) status.textContent = 'Der Link lässt sich gerade nicht auflösen. Öffne ihn und kopiere die lange Adresse aus dem Browser oder den Plus Code.';
            return;
        }
        if (run !== reading) return;
        if (!found || !found.at) { status.textContent = NO_POSITION; return; }
        const old = readAt();
        pasted.value = '';
        if (!title.value.trim()) title.value = found.title;
        if (!d.cid) d.cid = found.cid;
        setAt(found.at);
        fillAddress(true);
        status.textContent = found.at[2] ? 'Der Link enthält nur eine ungefähre Position. Setz den Punkt in der Karte genauer.'
            : 'Position übernommen' + (old ? ', ' + GEO.distance(GEO.meters(old, found.at)) + ' neben der bisherigen.' : '.');
    }
    const pasteRow = el('div', 'inline');
    const pasteField = field('Aus Google Maps übernehmen', pasted);
    pasteRow.append(pasted, button('Einfügen', 'ghost', async () => {
        try { pasted.value = await navigator.clipboard.readText(); } catch (e) {
            status.textContent = 'Der Browser gibt die Zwischenablage nicht frei. Füge den Text im Feld ein.';
            pasted.focus();
            return;
        }
        takePasted(true);
    }, 'Aus der Zwischenablage'));
    pasteField.appendChild(pasteRow);
    pasted.addEventListener('input', () => {
        const text = pasted.value;
        // Beim Tippen kurz warten, Eingefügtes ist schon vollständig.
        setTimeout(() => { if (pasted.value === text) takePasted(false); }, 500);
    });
    onEnter(pasted, () => takePasted(true));

    /* Kategorien; neue entstehen erst beim Speichern. */
    const chips = el('div', 'chips'), extra = [];
    // Eingeklappt wie in der Übersicht, nur was zum Ort gehört, steht offen. Merkt sich nichts.
    const folded = new Set(Object.keys(ui.folded));
    Object.keys(d.cats).forEach(id => { const c = findCat(id); if (c) catPath(c).forEach(x => folded.delete(x.id)); });
    const fold = { closed: id => folded.has(id), set: (id, closed) => { if (closed) folded.add(id); else folded.delete(id); } };
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Kategorien');
    /** Namen von ganz oben bis zu dieser Kategorie (Namen gibt es nur einmal), auch bei neuen. */
    function pathNames(id) {
        const cat = findCat(id), fresh = extra.find(x => x.id === id);
        if (cat) return catPath(cat).map(x => norm(x.name));
        return fresh ? fresh.name.split(' › ').flatMap(part => {
            const known = store.cats.find(x => norm(x.name) === norm(part));
            return known ? catPath(known).map(x => norm(x.name)) : [norm(part)];
        }) : [];
    }
    /** Wählt eine Kategorie; was darüber oder darunter liegt, ist damit abgewählt. */
    function pick(id) {
        const path = pathNames(id), own = path[path.length - 1];
        Object.keys(d.cats).forEach(x => {
            const other = pathNames(x);
            if (other.length && (path.includes(other[other.length - 1]) || other.includes(own))) delete d.cats[x];
        });
        d.cats[id] = 1;
    }
    function drawChips() {
        function chip(c) {
            const b = el('button', 'chip');
            b.type = 'button';
            b.append(dot([c.color]), c.name);
            if (c.title) b.title = c.title;
            b.dataset.cat = c.id;
            b.setAttribute('aria-pressed', String(!!d.cats[c.id]));
            b.addEventListener('click', () => {
                if (d.cats[c.id]) delete d.cats[c.id]; else pick(c.id);
                chips.querySelectorAll('.chip').forEach(x => x.setAttribute('aria-pressed', String(!!d.cats[x.dataset.cat])));
                markFolded(chips);
            });
            return b;
        }
        chips.textContent = '';
        catChips(chips, c => chip({ id: c.id, name: c.name, color: COLORS[c.color], title: c.parent ? catLabel(c) : '' }), fold);
        extra.forEach(c => chips.appendChild(chip(c)));
        chips.hidden = !chips.children.length;
    }
    const catName = inputEl('', 'Neue Kategorie, z. B. Essen > Italienisch', 200);
    catName.setAttribute('aria-label', 'Neue Kategorie');
    function addCat() {
        // „Essen > Italienisch“ heißt: Italienisch unter Essen. Angelegt wird erst beim Speichern.
        const parts = catName.value.split(/[>›]/).map(x => x.trim().slice(0, 80)).filter(Boolean);
        if (!parts.length) return;
        const last = norm(parts[parts.length - 1]), name = parts.join(' › ');
        let c = parts.length === 1 && store.cats.find(x => norm(x.name) === last);
        c = c || store.cats.find(x => norm(catLabel(x)) === norm(name)) || extra.find(x => norm(x.name) === norm(name));
        if (!c) extra.push(c = { id: uid('n'), name, color: NO_CAT_COLOR });
        pick(c.id);
        catName.value = '';
        drawChips();
    }
    const catAdd = el('div', 'inline'), catField = el('div', 'field');
    catAdd.append(catName, button('Hinzufügen', 'ghost', addCat));
    catField.append(el('span', 'field-label', 'Kategorien'), chips, catAdd);

    form.append(field('Titel', title), pasteField, status, hits, mapBox, links, roughRow, nearBox,
        field('Koordinaten', coords), field('Adresse', address), posActions, field('Beschreibung', desc), catField);
    [title, address, coords].forEach(i => i.addEventListener('input', refresh));
    onEnter(address, () => searchBtn.click());
    onEnter(catName, addCat);
    onEnter(title, () => finish('save'));
    onEnter(coords, () => finish('save'));

    /* Ungespeichertes erkennen */
    function state() {
        return JSON.stringify([title.value.trim(), address.value.trim(), desc.value.trim(), coords.value.trim(), d.at, Object.keys(d.cats).sort(), catName.value.trim()]);
    }
    let saved = state();
    function isDirty() { return state() !== saved; }

    drawChips();
    refresh();

    let closeForm = null;
    /** Schließt mit „save“ oder „next“, wenn die Angaben reichen. */
    function finish(what) {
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
        addCat();
        closeForm(what);
    }

    /** Bei Esc oder Klick daneben: Ungespeichertes nicht einfach wegwerfen. */
    async function guard() {
        if (!isDirty()) return true;
        const answer = await openFlyover({
            title: 'Änderungen speichern?', message: 'Du hast an diesem Ort etwas geändert, das noch nicht gespeichert ist.',
            buttons: [{ label: 'Zurück', value: null, kind: 'ghost' }, { label: 'Verwerfen', value: 'drop', kind: 'ghost' }, { label: 'Speichern', value: 'save', kind: 'primary', autofocus: true }]
        });
        if (answer === 'save') finish('save');
        return answer === 'drop';
    }

    const isRough = !isNew && (!d.at || !!d.at[2]);
    const result = await openFlyover({
        title: isNew ? 'Neuer Ort' : 'Ort bearbeiten', body: form, wide: true, guard, focus: startFocus(form, isRough ? pasted : title),
        onOpen: close => {
            closeForm = close;
            small = MAP.mini(mapBox, at => {
                status.textContent = '';
                setAt(at);
                fillAddress(true);
            });
            small.set(d.at);
            if (isNew) fillAddress(true);
            if (shared) { pasted.value = shared; takePasted(true); }
        },
        buttons: [
            !isNew && { label: 'Löschen', kind: 'danger', value: 'delete' },
            { label: 'Abbrechen', kind: 'ghost', value: null },
            { label: 'Speichern', kind: nextId ? 'ghost' : 'primary', onClick: () => finish('save') },
            nextId && { label: 'Speichern und weiter', kind: 'primary', onClick: () => finish('next') }
        ].filter(Boolean)
    });
    reading++;
    small.remove();

    if (result === 'delete') {
        undoable('„' + titleOf(p) + '“ gelöscht.', () => deletePoint(p.id));
        return;
    }
    if (result !== 'save' && result !== 'next') return;
    extra.forEach(c => {
        if (!d.cats[c.id]) return;
        delete d.cats[c.id];
        d.cats[ensureCat(c.name).id] = 1;
    });
    const typed = { title: title.value, address: address.value, desc: desc.value, at: readAt(), cats: d.cats, cid: d.cid };
    const target = p && findPoint(p.id);   // kann inzwischen in einem anderen Tab gelöscht sein
    const clean = sanitizePoint(Object.assign({}, target || p, typed));
    if (target) Object.assign(target, clean); else store.points.push(clean);
    delete ui.tried[clean.id];
    commit();
    MAP.clearExtras();
    const next = result === 'next' && findPoint(nextId);
    if (next) { editPoint(next); return; }
    // Passt der Filter nicht dazu, wäre der Ort sonst gleich unsichtbar.
    if (!isVisible(clean)) resetFilter();
    if (page === 'map' && clean.at) MAP.focus(clean);
    else toast(clean.at ? '„' + titleOf(clean) + '“ gespeichert.' : 'Gespeichert, noch ohne Position auf der Karte.');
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

/** Auswahl „Gehört zu“: oberste Ebene oder jede Kategorie, unter der id ohne Kreis stehen kann. */
function parentSelect(id, value) {
    const sel = el('select');
    const top = el('option', null, 'Oberste Ebene');
    top.value = '';
    sel.appendChild(top);
    sortedCats().forEach(c => {
        if (id && !canMoveCat(id, c.id)) return;
        const o = el('option', null, '\u2003'.repeat(catDepth(c)) + c.name);
        o.value = c.id;
        sel.appendChild(o);
    });
    sel.value = value || '';
    return sel;
}

function editCats(anchor) {
    const body = el('div', 'form'), list = el('div', 'cat-list');
    let counts = {};

    /** Neu aufbauen, wenn sich die Ordnung ändert; focusId bekommt danach den Fokus zurück. */
    function draw(focusId, what) {
        list.textContent = '';
        counts = {};
        store.points.forEach(p => Object.keys(p.cats).forEach(id => { counts[id] = (counts[id] || 0) + 1; }));
        sortedCats().forEach(c => list.appendChild(row(c.id)));
        const f = focusId && list.querySelector('[data-cat="' + focusId + '"] ' + (what || 'select'));
        if (f) f.focus();
    }

    function row(id) {
        // Immer frisch nachschlagen: Ein anderer Tab kann den Stand inzwischen ersetzt haben.
        const cat = findCat(id), n = counts[id] || 0, depth = catDepth(cat);
        const r = el('div', 'cat-row'), color = el('button', 'swatch'), palette = el('div', 'palette');
        r.dataset.cat = id;
        if (depth) r.style.paddingLeft = Math.min(depth, 6) * 18 + 'px';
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
            if (!v || twin || /[>›]/.test(v)) {
                name.value = c.name;
                if (twin) toast('„' + twin.name + '“ gibt es schon.');
                else if (v) toast('Die Zeichen > und › ordnen Kategorien unter, im Namen gehen sie nicht.');
                return;
            }
            c.name = v;
            commit();
            draw(id, 'input');   // Reihenfolge und Auswahl darunter folgen dem Namen
        });
        const parent = parentSelect(id, cat.parent);
        parent.setAttribute('aria-label', 'Gehört zu');
        parent.title = 'Gehört zu';
        parent.addEventListener('change', () => {
            const c = findCat(id);
            if (!c || !canMoveCat(id, parent.value)) { draw(id); return; }
            let hit = 0;
            undoable(() => '„' + c.name + '“ verschoben.' + (hit ? ' ' + plural(hit, 'Ort war', 'Orte waren') + ' auch in einer Kategorie darüber und ' +
                (hit === 1 ? 'liegt' : 'liegen') + ' jetzt nur noch in der unteren.' : ''), () => {
                c.parent = parent.value;
                hit = dropUpperCats(store.cats, store.points);
            });
            draw(id);
        });
        const kids = catTree(id).length - 1;
        const del = button('Löschen', 'danger', async b => {
            const c = findCat(id);
            const up = c && findCat(c.parent);
            const lines = [n ? plural(n, 'Ort bleibt', 'Orte bleiben') + ' erhalten' + (up ? ' und ' + (n === 1 ? 'rückt' : 'rücken') + ' nach „' + up.name + '“.' : ', nur ohne diese Kategorie.') : '',
                kids ? 'Was darunter liegt, rückt eine Ebene nach oben.' : ''].filter(Boolean);
            if (c && lines.length && !await confirmFlyover({
                title: 'Kategorie „' + c.name + '“ löschen?', message: lines.join(' '),
                confirmLabel: 'Löschen', danger: true, anchor: b
            })) return;
            if (c) undoable('Kategorie „' + c.name + '“ gelöscht.', () => deleteCat(id));
            draw();
        });
        r.append(color, name, parent, el('span', 'muted', plural(n, 'Ort', 'Orte')), del, palette);
        return r;
    }

    draw();
    const name = inputEl('', 'z. B. Restaurants', 200), under = parentSelect('', '');
    under.setAttribute('aria-label', 'Gehört zu');
    function add() {
        const v = name.value.trim();
        if (!v) return;
        const before = JSON.stringify(store.cats), up = findCat(under.value);
        const c = /[>›]/.test(v) ? ensureCat((up ? catLabel(up) + ' > ' : '') + v) : ensureCat(v, undefined, up ? up.id : '');
        if (JSON.stringify(store.cats) !== before) { commit(); draw(); } else toast('„' + c.name + '“ gibt es schon.');
        name.value = '';
        name.focus();
        // Die Auswahl kennt jetzt auch die neue Kategorie
        const keep = under.value, fresh = parentSelect('', keep);
        under.replaceChildren(...fresh.children);
        under.value = keep;
    }
    onEnter(name, add);
    const adder = field('Neue Kategorie', name), line = el('div', 'inline'), whereLine = el('div', 'inline cat-under');
    line.append(name, button('Hinzufügen', 'primary', add));
    whereLine.append(el('span', 'muted', 'Gehört zu'), under);
    adder.append(line, whereLine,
        el('p', 'hint', 'Unterkategorien gehen beliebig tief. Du kannst auch „Essen > Italienisch > Pizza“ eintippen, fehlende Stufen entstehen dabei mit.'));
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
    sortedCats().forEach(c => { const o = el('option'); o.value = catLabel(c); names.appendChild(o); });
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
        title: 'Orte importieren', body, wide: true, sticky: true,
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
