/* Bingo of the Year – Oberfläche: Schein, Popup je Feld (ausfüllen, abhaken, austauschen), Bild, Daten, App.
 *
 * Ein Schein hat drei Phasen: alle Felder ausfüllen, mischen (card.mixed), dann spielen (card.locked).
 * Welche läuft, steht oben auf dem Schein (paintPhase), und danach richtet sich das Popup (tileView).
 * Losspielen, Abhaken und Austauschen geht nur zwischen seinem ersten und letzten Tag (isOn), Bearbeiten und Mischen immer.
 *
 * Jede Änderung wird sofort gespeichert. act() ist der Weg für alles, was den Stand ändert
 * (Haken, +1 …): Es vergleicht vorher und nachher, schließt das Popup, sobald ein Feld
 * entschieden ist, und zeigt bei einem neuen Bingo das Bild zum Teilen. touch() reicht für Texte und Einstellungen.
 *
 * Zu sehen ist immer ein Schein: der mit dem Namen chosen. Gibt es ihn nicht, ist es der erste, der gerade läuft, sonst der erste, der noch kommt.
 */
'use strict';

(function () {
    const $ = id => document.getElementById(id);
    const board = $('board'), popup = $('popup');
    const ICONS = {
        check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8.5l3.7 3.7L13.5 4.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        ban: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M3.9 3.9l8.2 8.2" stroke="currentColor" stroke-width="2.2"/></svg>',
        cross: '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M10 12L90 88M89 10L11 90" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>'
    };
    const TILTS = [-3.2, 2.6, -2.2, 3.4];

    const CHOSEN_KEY = 'klmpfh-boty-offen';

    let chosen = '';
    let paintedDay = today();
    let open = null;            // offenes Popup: { i: Platz, draft: neues Vorhaben beim Austauschen }

    const card = () => findCard(store.cards, chosen) || store.cards.find(isOn) || store.cards.find(isEarly) || store.cards[0];
    const tileAt = i => card().tiles[i];
    const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* ---------- Bausteine ---------- */

    /** h('p', { class, onclick, value … }, Kinder…); null und false fallen weg. */
    function h(tag, attrs, ...kids) {
        const n = document.createElement(tag);
        Object.entries(attrs || {}).forEach(([k, v]) => {
            if (v === null || v === undefined || v === false) return;
            if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
            else if (k === 'value' || k === 'checked' || k === 'disabled') n[k] = v;
            else n.setAttribute(k, v === true ? '' : v);
        });
        n.append(...kids.filter(x => x !== null && x !== undefined && x !== false));
        return n;
    }

    function icon(name, cls) {
        const n = h('span', { class: 'icon ' + (cls || '') });
        n.innerHTML = ICONS[name];
        return n;
    }

    function btn(label, kind, onclick, attrs) {
        return h('button', Object.assign({ type: 'button', class: 'btn btn-' + kind, onclick }, attrs), label);
    }

    const toastBox = $('toast');
    let toastTimer = 0;
    function toast(text) {
        // Ein offenes Popup liegt über allem, die Meldung muss dann in ihm stehen.
        (Array.from(document.querySelectorAll('dialog[open]')).pop() || document.body).append(toastBox);
        clearTimeout(toastTimer);
        toastBox.textContent = text;
        toastBox.hidden = false;
        toastTimer = setTimeout(() => { toastBox.hidden = true; }, 5000);
    }

    /** Rückfrage oder (ohne cancel) Hinweis; liefert true bei Bestätigung. */
    function ask({ title, text, ok, danger, hint }) {
        return new Promise(resolve => {
            const yes = btn(ok || 'OK', danger ? 'danger-solid' : 'primary', () => dlg.close('ja'));
            const no = hint ? null : btn('Abbrechen', 'ghost', () => dlg.close());
            const dlg = h('dialog', { class: 'popup popup-small', 'aria-label': title },
                h('div', { class: 'popup-box' }, h('h2', null, title), h('p', { class: 'hint' }, text),
                    h('div', { class: 'popup-actions' }, no, yes)));
            dlg.addEventListener('close', () => { dlg.remove(); resolve(dlg.returnValue === 'ja'); });
            document.body.append(dlg);
            dlg.showModal();
            (danger && no || yes).focus();
        });
    }

    /* ---------- Schein ---------- */

    const buttons = Array.from({ length: COUNT }, (x, i) => h('button', {
        type: 'button', class: 'tile', id: 'tile-' + i, onclick: () => openPopup(i)
    }));
    board.append(...buttons);

    function paintBoard() {
        const bingos = bingosOf(card()), lucky = new Set(bingos.flatMap(b => b.line));
        buttons.forEach((b, i) => paintTile(b, i, lucky.has(i)));
        // Erst alles einsetzen, dann messen.
        buttons.forEach(fitText);
        paintScore(bingos);
    }

    function paintTile(b, i, lucky) {
        const t = tileAt(i), s = statusOf(t, card()), bad = KINDS[t.kind].bad && s.state !== 'empty';
        b.className = 'tile is-' + s.state + (bad ? ' is-bad' : '') + (lucky ? ' is-bingo' : '') + (t.under.length ? ' is-swapped' : '');
        b.style.setProperty('--tilt', TILTS[i % TILTS.length] + 'deg');
        b.title = t.text;
        b.setAttribute('aria-label', place(i) + ': ' + (t.text || 'leer, ausfüllen') +
            (t.text ? ', ' + statusText(t, card()) : '') + (lucky ? ', Teil eines Bingos' : '') + (t.under.length ? ', ausgetauscht' : ''));

        const face = h('span', { class: 'tile-face' });
        if (s.state === 'empty') {
            face.append(h('span', { class: 'tile-plus' }, '+'));
        } else {
            let numbers = s.need ? fmtNum(s.have) + '/' + fmtNum(s.need) : '';
            if (numbers.length > 9) numbers = Math.floor(s.have / s.need * 100) + ' %';
            if (s.state === 'done') face.append(h('span', { class: 'tile-dab' }));
            face.append(h('span', { class: 'tile-body' }, h('span', { class: 'tile-text', lang: 'de' }, t.short || t.text)));
            if (bad || numbers) {
                face.append(h('span', { class: 'tile-foot' + (bad && s.have ? ' is-used' : '') },
                    bad && icon('ban'), numbers && h('span', null, numbers)));
            }
            if (s.need && s.have && s.state !== 'done') {
                face.append(h('span', { class: 'tile-bar', style: 'width:' + Math.min(100, s.have / s.need * 100) + '%' }));
            }
            if (s.state === 'lost') face.prepend(icon('cross', 'tile-cross'));
        }
        b.replaceChildren(...t.under.slice(-2).map(() => h('span', { class: 'tile-under' })), face);
        if (s.state === 'done') b.append(icon('check', 'tile-check'));
    }

    /** Größte Schrift, mit der der Text ins Feld passt: erst mit ganzen Wörtern, dann mit
     *  Trennung, notfalls abgeschnitten. Messen ist teuer, deshalb merkt sich fits das Ergebnis. */
    const fits = new Map();
    function fitText(b) {
        const text = b.querySelector('.tile-text');
        if (!text) return;
        const body = text.parentNode, w = body.clientWidth, hgt = body.clientHeight;
        const key = w + '|' + hgt + '|' + text.textContent;
        let fit = fits.get(key);
        const apply = f => {
            text.style.fontSize = f.size + 'px';
            text.classList.toggle('is-split', f.split);
            text.classList.toggle('is-cut', !!f.lines);
            text.style.setProperty('--lines', f.lines || 'none');
        };
        if (!fit) {
            const max = Math.min(16, Math.max(11, w * 0.17));
            const search = (split, min) => {
                for (let size = max; size >= min; size -= 0.5) {
                    apply({ size, split });
                    if (text.offsetHeight <= hgt && text.scrollWidth <= w) return { size, split };
                }
                return null;
            };
            fit = search(false, 9) || search(true, 8) || { size: 8, split: true, lines: Math.max(1, Math.floor(hgt / 9.2)) };
            fits.set(key, fit);
        }
        apply(fit);
    }

    let boardWidth = 0;
    new ResizeObserver(() => {
        if (board.clientWidth === boardWidth) return;
        boardWidth = board.clientWidth;
        fits.clear();
        buttons.forEach(fitText);
    }).observe(board);

    function paintScore(bingos) {
        const tiles = card().tiles, states = tiles.map(t => statusOf(t, card()).state);
        const count = s => states.filter(x => x === s).length;
        const filled = COUNT - count('empty'), lost = count('lost'), patched = tiles.filter(t => t.under.length).length;
        $('bingos').replaceChildren(...Object.keys(BINGOS).map(kind => {
            const b = bingos.find(x => x.kind === kind), cheat = b && isCheated(card(), b);
            return h('li', { class: b ? 'is-on' : '', title: cheat ? 'mit ausgetauschtem Feld' : null }, b ? icon('check') : null, BINGOS[kind],
                cheat ? h('span', { class: 'mini-patch' }) : null, h('span', { class: 'sr-only' }, b ? cheat ? ': geschafft, geschummelt' : ': geschafft' : ': offen'));
        }));
        $('score').replaceChildren(...[
            h('span', null, count('done') + ' von ' + filled + ' geschafft'),
            lost ? h('span', null, lost + ' verloren') : null,
            patched ? h('span', null, patched + ' überklebt') : null
        ].filter(Boolean));

        $('legend').replaceChildren(...[
            tiles.some((t, i) => KINDS[t.kind].bad && states[i] === 'open') && h('li', null, icon('ban'), card().end ? 'zählt erst am Ende' : 'zählt erst am Ende, das noch nicht feststeht'),
            patched && h('li', null, h('span', { class: 'mini-patch' }), 'ausgetauscht')
        ].filter(Boolean));

        $('btnShare').hidden = !bingos.length;
        paintPhase(filled);
    }

    /** Vor dem Start erklärt ein Kasten, was zu tun ist; Bingos und Punkte kommen erst danach. */
    function paintPhase(filled) {
        const started = card().locked, full = filled === COUNT, mixed = card().mixed, early = isEarly(card()), over = isOver(card());
        const from = early ? 'ab dem ' + fmtDay(card().start) : '';
        $('phase').hidden = !!started;
        $('bingos').hidden = $('scoreRow').hidden = $('started').hidden = !started;
        if (started) {
            $('started').textContent = 'Gestartet am ' + fmtDay(started) + '. ' + (isOn(card()) ? 'Die Vorhaben stehen fest, ändern geht nur durch Austauschen.' : closedHint());
            return;
        }
        $('phaseFill').className = mixed ? 'is-done' : 'is-now';
        $('phaseMix').className = mixed ? 'is-now' : '';
        $('phaseTitle').textContent = mixed ? early ? 'Gemischt und bereit' : over ? 'Gemischt, aber schon vorbei' : 'Gemischt, es kann losgehen' : full ? 'Alles ausgefüllt, jetzt mischen' : 'Ausfüllen, mischen, losspielen';
        $('phaseText').textContent = mixed
            ? (early ? 'Losspielen geht ' + from + '. Bis dahin kannst du mischen, so oft du willst.'
                : over ? 'Der Schein lief bis zum ' + fmtDay(card().end) + '. Zum Losspielen gib ihm beim Stift unter seinem Namen ein späteres Ende.' : 'Mische, so oft du willst.') + ' Zum Ändern gehst du zurück zum Ausfüllen, danach wird neu gemischt. Sobald du losspielst, kannst du abhaken, und deine Vorhaben stehen fest.'
            : full ? 'Ändere jetzt noch, was nicht passt. Beim Mischen bekommt jedes Feld einen zufälligen Platz, und bearbeiten kannst du es dann nur, wenn du wieder hierher zurückgehst.'
                : 'Sind alle ' + COUNT + ' Felder ausgefüllt, mischst du sie und startest ' + (early ? from + ' ' : '') + 'das Spiel. Erst dann kannst du abhaken, und deine Vorhaben stehen fest.';
        $('phaseBar').style.width = filled / COUNT * 100 + '%';
        $('phaseCount').textContent = filled + ' von ' + COUNT;
        // „Mischen“ bleibt beim ersten Klick an seinem Platz, damit ein zweiter nicht „Losspielen“ trifft.
        $('btnShuffle').hidden = !full;
        $('btnShuffle').textContent = mixed ? 'Nochmal mischen' : 'Mischen';
        $('btnShuffle').className = 'btn btn-big btn-' + (mixed ? 'ghost' : 'primary');
        $('btnBack').hidden = !mixed;
        $('btnPhase').hidden = full && !mixed;
        $('btnPhase').disabled = mixed && (early || over);
        $('btnPhase').textContent = mixed ? early ? 'Losspielen ' + from : 'Losspielen' : filled ? 'Nächstes leeres Feld' : 'Erstes Feld ausfüllen';
    }

    function paintPick() {
        const list = store.cards, pick = $('pick');
        pick.replaceChildren(...list.map((c, i) => h('option', { value: String(i) }, c.name)));
        pick.value = String(list.indexOf(card()));
        pick.title = card().name;
        pick.disabled = $('btnPrevCard').hidden = $('btnNextCard').hidden = list.length < 2;
    }

    /** "noch 45 Tage · 1,5 Monate"; unter einem Monat zählen nur noch die Tage herunter. */
    function countdown(at) {
        const days = daysBetween(today(), at), months = monthsBetween(today(), at);
        return 'noch\u00a0' + days + (days === 1 ? '\u00a0Tag' : '\u00a0Tage') +
            (months >= 1 ? ' · ' + months.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '\u00a0Monate' : '');
    }

    /** Wie lange es bis zum Start ist oder der Schein noch läuft; ohne Start und Ende steht da nichts. */
    function paintDays() {
        paintedDay = today();
        const { start, end } = card(), percent = percentOf(card());
        const rows = isOver(card()) ? ['vorbei seit dem ' + fmtDay(end)]
            : isEarly(card()) ? [countdown(start) + ' bis zum Start', end ? fmtDay(start) + ' bis ' + fmtDay(end) : 'ab ' + fmtDay(start)]
                : end ? [end === today() ? 'letzter Tag' : countdown(end), 'bis ' + fmtDay(end) + (percent === null ? '' : ' · ' + percent + '\u00a0% vergangen')]
                    : start ? ['läuft seit dem ' + fmtDay(start)] : [];
        $('days').replaceChildren(...rows.map(r => h('span', null, r)));
    }

    /** Warum sich gerade nichts abhaken lässt. */
    function closedHint() {
        return isEarly(card()) ? 'Der Schein beginnt am ' + fmtDay(card().start) + ', abhaken geht erst dann.'
            : 'Der Schein lief bis zum ' + fmtDay(card().end) + ', abhaken geht nicht mehr.';
    }

    function render() {
        paintPick();
        paintDays();
        paintBoard();
    }

    function persist() {
        if (!saveStore()) toast('Speichern ist in diesem Browser gerade nicht möglich. Bitte exportieren.');
    }

    function touch() {
        paintBoard();       // führt auch card.won nach, deshalb erst danach speichern
        persist();
    }

    /* ---------- Scheine ---------- */

    function choose(name) {
        chosen = name;
        try { localStorage.setItem(CHOSEN_KEY, name); } catch (e) { /* dann eben beim nächsten Mal ein anderer */ }
        render();
    }

    /** Zum nächsten (1) oder vorigen (-1) Schein, am Ende wieder von vorn. */
    function stepCard(by) {
        const list = store.cards;
        choose(list[(list.indexOf(card()) + by + list.length) % list.length].name);
    }

    /** Popup für Name und Zeitraum: own = der Schein, um den es geht, sonst entsteht ein neuer, auf Wunsch mit den Vorhaben
     *  eines anderen. save({ name, start, end }, from) läuft nur mit einem Namen, der noch frei ist. */
    function cardDialog({ title, ok, own, save }) {
        const plans = own ? [] : store.cards.filter(c => !isBlankCard(c));
        const input = h('input', {
            type: 'text', maxlength: NAME_MAX, value: own ? own.name : '', autocomplete: 'off', enterkeyhint: 'done',
            oninput: () => { input.removeAttribute('aria-invalid'); error.textContent = ''; }
        });
        const error = h('p', { class: 'error', role: 'alert' });
        // Ein Ende vor dem Start lehnt schon der Browser ab, über min.
        const limit = () => { end.min = day(start.value) || DAY_MIN; };
        const start = h('input', { type: 'date', min: DAY_MIN, max: DAY_MAX, value: own ? own.start : today(), oninput: () => limit() });
        const end = h('input', { type: 'date', max: DAY_MAX, value: own ? own.end : '' });
        limit();
        const from = h('select', null, h('option', { value: '' }, 'keine, leer anfangen'), ...plans.map((c, i) => h('option', { value: String(i) }, c.name)));
        const form = h('form', {
            class: 'popup-box', onsubmit: e => {
                e.preventDefault();
                const name = line(input.value, NAME_MAX), other = findCard(store.cards, name);
                if (name && (!other || other === own)) { dlg.close(); save({ name, start: day(start.value), end: day(end.value) }, plans[from.value]); return; }
                error.textContent = name ? '„' + other.name + '“ gibt es schon.' : 'Der Schein braucht einen Namen.';
                input.setAttribute('aria-invalid', 'true');
                input.focus();
            }
        }, h('h2', null, title),
            h('div', null, field('Name', input), error),
            h('div', null, h('div', { class: 'period' }, field('Erster Tag', start), field('Letzter Tag', end)),
                h('p', { class: 'hint' }, 'Abhaken geht nur in dieser Zeit, die Felder bearbeiten jederzeit. Der erste Tag darf auch schon vorbei sein. Nach dem letzten zählen die Felder zum Vermeiden, die gehalten haben. Beide Tage sind freiwillig und lassen sich jederzeit ändern.')),
            plans.length ? field('Vorhaben übernehmen aus', from) : null,
            h('div', { class: 'popup-actions' }, btn('Abbrechen', 'ghost', () => dlg.close()), h('button', { type: 'submit', class: 'btn btn-primary' }, ok)));
        const dlg = h('dialog', { class: 'popup popup-small', 'aria-label': title, onclose: () => dlg.remove() }, form);
        document.body.append(dlg);
        dlg.showModal();
        input.select();
    }

    function newCard() {
        cardDialog({
            title: 'Neuer Schein', ok: 'Anlegen',
            save: (set, from) => {
                const fresh = addCard(store.cards, cleanCard(set));
                if (from) copyPlans(fresh, from);
                persist();
                choose(fresh.name);
                if (from) toast('Vorhaben aus „' + from.name + '“ übernommen. Du kannst sie noch ändern.');
            }
        });
    }

    function editCard() {
        const own = card();
        cardDialog({
            title: 'Name und Zeitraum', ok: 'Speichern', own,
            save: set => {
                Object.assign(own, set);
                choose(own.name);       // führt mit dem neuen Ende auch own.won nach, deshalb erst danach speichern
                persist();
            }
        });
    }

    /* ---------- Stand ändern ---------- */

    /** Führt fn(Feld) für das offene Popup aus und zeigt, was sich dadurch getan hat. */
    function act(fn) {
        const i = open.i, before = statusOf(tileAt(i), card()).state, had = bingosOf(card()).length;
        fn(tileAt(i));
        touch();
        const after = statusOf(tileAt(i), card()).state, now = bingosOf(card()).length;
        if (after === before || (after !== 'done' && after !== 'lost')) { mainView(); return; }
        popup.close();
        if (after === 'lost') return;
        const dab = buttons[i].querySelector('.tile-dab');
        if (dab && !calm()) dab.animate([{ transform: 'scale(2)', opacity: 0 }, { transform: 'scale(0.9)', opacity: 1, offset: 0.7 }, {}], { duration: 380, easing: 'ease-out' });
        // Kurz warten, damit man das Bingo auf dem Schein noch aufleuchten sieht.
        if (now > had) setTimeout(() => { shareDialog(); confetti(); }, calm() ? 0 : 600);
    }

    function start() {
        const endless = !card().end && card().tiles.some(t => KINDS[t.kind].bad);
        ask({
            title: 'Losspielen?', ok: 'Losspielen',
            text: 'Ab dann kannst du abhaken und mitzählen. Text, Art und Ziel aller Felder stehen dafür fest, das lässt sich nicht zurücknehmen. Ein anderes Vorhaben geht nur noch sichtbar durch Austauschen, und Mischen geht nicht mehr. Schau am besten vorher nach Tippfehlern.' +
                (endless ? ' Der Schein hat noch kein Ende. Die Felder zum Vermeiden zählen erst, wenn du beim Stift unter dem Namen eins festlegst, das geht auch später.' : '')
        }).then(yes => {
            if (!yes || !isOn(card())) return;
            startCard(card());
            touch();
            paintDays();
            toast('Das Spiel läuft. Tippe auf ein Feld, um es abzuhaken.');
            // Ohne diese Bitte darf der Browser die Daten löschen, sobald der Speicher knapp wird.
            if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { /* bleibt normaler Speicher */ });
        });
    }

    function shuffle() {
        const gaps = gapsOf(card().tiles), from = shuffleCard(card());
        if (gaps.length) ask({ title: 'Noch nicht ganz fertig', hint: true, text: 'Hier fehlen noch die Schritte: ' + gaps.map(place).join(', ') + '.' });
        if (!from) return;
        touch();
        // Auf kleinen Bildschirmen so weit rollen, dass man das Mischen sieht und der Knopf erreichbar bleibt.
        if (board.getBoundingClientRect().bottom > innerHeight) $('btnShuffle').scrollIntoView({ block: 'start' });
        if (calm()) return;
        const spots = buttons.map(b => [b.offsetLeft, b.offsetTop]);
        buttons.forEach((b, i) => {
            const dx = spots[from[i]][0] - spots[i][0], dy = spots[from[i]][1] - spots[i][1];
            b.getAnimations().forEach(a => a.cancel());
            b.animate([{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], { duration: 750, easing: 'cubic-bezier(.3,.9,.3,1)' });
        });
    }

    /** Einen Schritt zurück: Die Felder sind wieder zu bearbeiten, dafür wird danach neu gemischt. */
    function unmix() {
        unmixCard(card());
        touch();
    }

    /* ---------- Eingaben im Popup ---------- */

    let fieldNo = 0;
    function field(label, input, cls) {
        input.id = input.id || 'f' + (++fieldNo);
        return h('div', { class: 'field ' + (cls || '') }, h('label', { for: input.id }, label), input);
    }

    function kindSelect(t, onChange) {
        const group = (label, bad) => h('optgroup', { label },
            ...Object.keys(KINDS).filter(k => !!KINDS[k].bad === bad).map(k => h('option', { value: k }, KINDS[k].label)));
        const s = h('select', { onchange: () => { t.kind = s.value; onChange(); } }, group('Schaffen', false), group('Vermeiden', true));
        s.value = t.kind;
        return s;
    }

    /** Angaben, die nur zur gewählten Art gehören. */
    function extras(t, onChange) {
        const box = h('div', { class: 'extras' });
        if (t.kind === 'count' || t.kind === 'limit') {
            const target = h('input', {
                type: 'text', inputmode: 'decimal', maxlength: 12, value: fmtNum(t.target),
                oninput: () => {
                    const n = parseNum(target.value);
                    target.setAttribute('aria-invalid', String(!n));
                    if (n) { t.target = n; onChange(); }
                },
                onblur: () => { target.value = fmtNum(t.target); target.removeAttribute('aria-invalid'); }
            });
            const unit = h('input', { type: 'text', maxlength: 20, value: t.unit, oninput: () => { t.unit = line(unit.value, 20); onChange(); } });
            box.append(field(t.kind === 'count' ? 'Ziel' : 'Höchstens', target, 'field-num'), field('Einheit (freiwillig)', unit));
        } else if (t.kind === 'steps') {
            const steps = h('textarea', {
                rows: 4, value: t.steps.map(s => s.text).join('\n'),
                oninput: () => {
                    t.steps = mergeSteps(t.steps, steps.value.split('\n').map(x => line(x, 120)).filter(Boolean).slice(0, 60));
                    onChange();
                }
            });
            box.append(field('Schritte, einer je Zeile', steps));
        }
        return box;
    }

    /** Auswahl der Art samt zugehörigen Angaben, die beim Wechsel mitgehen. */
    function kindFields(t, onChange) {
        let more = extras(t, onChange);
        const info = h('p', { class: 'hint' }, KINDS[t.kind].info);
        const select = kindSelect(t, () => {
            const next = extras(t, onChange);
            more.replaceWith(next);
            more = next;
            info.textContent = KINDS[t.kind].info;
            onChange();
        });
        return { select, info, more: () => more };
    }

    /* ---------- Popup ---------- */

    function openPopup(i) {
        open = { i, left: emptyCount() };
        tileView();
        popup.showModal();
        if (!tileAt(i).text) popup.querySelector('textarea').focus();
    }

    popup.addEventListener('close', () => {
        // Gerade das letzte leere Feld gefüllt: weiter zum nächsten Schritt, der steht über dem Schein.
        const ready = open && open.left && !emptyCount(), last = open && buttons[open.i];
        open = null;
        document.body.append(toastBox);
        popup.replaceChildren();
        if (ready) {
            $('btnShuffle').scrollIntoView({ block: 'center' });
            $('btnShuffle').focus({ preventScroll: true });
        }
        else if (last) last.focus({ preventScroll: true });
    });

    // Klick neben das Popup schließt es, außer beim Austauschen ist schon etwas getippt.
    let downOutside = false;
    popup.addEventListener('pointerdown', e => { downOutside = e.target === popup; });
    popup.addEventListener('click', e => {
        if (e.target === popup && downOutside && !(open && open.draft && open.draft.text)) popup.close();
    });

    function show(title, sub, ...kids) {
        // Der Fokus soll beim Neuaufbau nicht verloren gehen, etwa nach +1.
        const key = popup.contains(document.activeElement) && document.activeElement.dataset.key;
        popup.replaceChildren(h('div', { class: 'popup-box' },
            h('div', { class: 'popup-head' },
                h('div', null, h('p', { class: 'popup-sub' }, sub), h('h2', { id: 'popupTitle' }, title)),
                h('button', { type: 'button', class: 'btn-close', 'aria-label': 'Schließen', onclick: () => popup.close() }, '×')),
            ...kids));
        const again = key && popup.querySelector('[data-key="' + key + '"]');
        if (again) again.focus();
        else if (popup.open) (popup.querySelector('textarea, .btn-big') || popup.querySelector('.btn:not(.btn-danger)')).focus();
    }

    const emptyCount = () => card().tiles.filter(t => !t.text).length;

    /** Erst lässt sich ein Feld ausfüllen, nach dem Mischen nur ansehen, nach dem Start abhaken. */
    function tileView() {
        if (card().locked) mainView();
        else if (card().mixed) lookView();
        else editView();
    }

    function lookView() {
        const i = open.i, t = tileAt(i);
        show(t.text, place(i) + ' · ' + KINDS[t.kind].label,
            h('p', { class: 'popup-status' }, statusText(t, card())),
            t.kind === 'steps' ? h('ul', { class: 'look-steps' }, ...t.steps.map(s => h('li', null, s.text))) : null,
            t.note.trim() ? h('p', { class: 'note' }, t.note) : null,
            h('p', { class: 'hint' }, 'Der Schein ist gemischt. Zum Ändern geht es zurück zum Ausfüllen, danach wird neu gemischt.'),
            h('div', { class: 'popup-actions' },
                btn('Zurück und ändern', 'ghost', () => { unmix(); editView(); }),
                btn('Schließen', 'primary', () => popup.close())));
    }

    function mainView() {
        const i = open.i, t = tileAt(i), s = statusOf(t, card()), on = isOn(card());
        open.draft = null;
        show(t.text, place(i) + ' · ' + KINDS[t.kind].label,
            h('p', { class: 'popup-status is-' + s.state }, statusText(t, card())),
            s.need ? h('div', { class: 'bar' + (KINDS[t.kind].bad || s.state === 'lost' ? ' is-bad' : '') }, h('span', { style: 'width:' + Math.min(100, s.have / s.need * 100) + '%' })) : null,
            h('div', { class: 'do' }, ...(t.lost && on ? [lostRow(t)] : []), ...controls(t, s), on && s.state === 'open' && !KINDS[t.kind].bad ? loseButton(t) : null),
            t.note.trim() ? h('p', { class: 'note' }, t.note) : null,
            t.under.length ? underBox(t, !on) : null,
            on ? null : h('p', { class: 'hint' }, closedHint()),
            h('div', { class: 'popup-actions' },
                on ? btn('Austauschen', 'ghost', swapView, { 'data-key': 'swap' }) : null,
                btn('Bearbeiten', 'ghost', editView, { 'data-key': 'edit' }),
                on ? null : btn('Schließen', 'primary', () => popup.close())));
    }

    function dayInput(entry, label, key = 'at') {
        const input = h('input', {
            type: 'date', value: entry[key], min: card().start || DAY_MIN, max: card().end || DAY_MAX, 'aria-label': label,
            onchange: () => {
                if (input.value && input.validity.valid) { entry[key] = input.value; touch(); } else input.value = entry[key];
            }
        });
        return input;
    }

    /** Ein Feld zum Schaffen vorzeitig verloren geben; die zum Vermeiden haben dafür ihren eigenen Knopf. */
    function loseButton(t) {
        return btn((t.kind === 'months' ? 'Monat verpasst' : 'Wird nichts mehr') + ', Feld verloren', 'danger',
            () => act(x => { x.lost = today(); }));
    }

    function lostRow(t) {
        return h('div', { class: 'when' }, 'Am', dayInput(t, 'Tag', 'lost'),
            btn('Doch nicht', 'ghost', () => act(x => { x.lost = ''; })));
    }

    function endHint() {
        return card().end ? 'Hält es bis zum ' + fmtDay(card().end) + ', zählt das Feld danach von selbst.'
            : 'Der Schein hat noch kein Ende. Leg beim Stift unter seinem Namen eins fest, danach zählt das Feld von selbst.';
    }

    /** Was sich an einem Feld abhaken oder zählen lässt, je nach Art. Ist es verloren gegeben oder läuft der Schein gerade
     *  nicht, zeigen Monate, Schritte und Einträge nur noch ihren Stand, beim Rest steht er schon darüber. */
    function controls(t, s) {
        const now = today(), lost = !!t.lost, on = isOn(card()), fixed = lost || !on;
        if (lost && (t.kind === 'once' || t.kind === 'count')) return [];
        if (!on && (t.kind === 'once' || t.kind === 'avoid')) return [];
        if (t.kind === 'once') {
            return s.have
                ? [h('div', { class: 'when' }, 'Am', dayInput(t.log[0], 'Tag'), btn('Doch nicht', 'ghost', () => act(x => { x.log = []; }), { 'data-key': 'do' }))]
                : [btn('Abhaken', 'primary btn-big', () => act(x => x.log.push({ at: now, n: 1 })), { 'data-key': 'do' })];
        }
        if (t.kind === 'avoid') {
            return s.have
                ? [h('div', { class: 'when' }, 'Am', dayInput(t.slips[0], 'Tag'), btn('Doch nicht passiert', 'ghost', () => act(x => { x.slips = []; }), { 'data-key': 'do' }))]
                : [btn('Ist passiert, Feld verloren', 'danger btn-big', () => act(x => x.slips.push({ at: now, n: 1 })), { 'data-key': 'do' }),
                    s.state === 'open' ? h('p', { class: 'hint' }, endHint()) : null];
        }
        if (t.kind === 'months') {
            const missed = lost ? t.months.indexOf('') : -1;        // am ersten Monat ohne Haken ist es gescheitert
            return [h('div', { class: 'months' }, ...MONTHS.map((m, k) => h('button', {
                type: 'button', 'data-key': 'm' + k, disabled: fixed, class: k === missed ? 'is-missed' : null,
                'aria-pressed': String(!!t.months[k]), 'aria-label': MONTH_NAMES[k] + (k === missed ? ', verpasst' : ''),
                onclick: () => act(x => { x.months[k] = x.months[k] ? '' : now; })
            }, m)))];
        }
        if (t.kind === 'steps') {
            return t.steps.length ? t.steps.map((st, k) => h('label', { class: 'step' },
                h('input', { type: 'checkbox', checked: !!st.at, disabled: fixed, 'data-key': 's' + k, onchange: () => act(x => { x.steps[k].at = x.steps[k].at ? '' : now; }) }),
                h('span', null, st.text))) : [h('p', { class: 'hint' }, 'Die Schritte trägst du unter „Bearbeiten“ ein.')];
        }
        // Zählen und Höchstens
        const bad = t.kind === 'limit', list = bad ? 'slips' : 'log';
        const entries = t[list].length ? h('ul', { class: 'log', 'aria-label': 'Einträge' }, ...t[list].map((e, k) => h('li', null,
            h('strong', null, '+' + fmtNum(e.n)), on ? dayInput(e, 'Tag') : fmtDay(e.at),
            on ? h('button', { type: 'button', class: 'btn-close', 'aria-label': 'Eintrag löschen', onclick: () => act(x => x[list].splice(k, 1)) }, '×') : null)).reverse()) : null;
        if (!on) return [entries];
        const add = n => act(x => x[list].push({ at: now, n }));
        const amount = h('input', {
            type: 'text', inputmode: 'decimal', maxlength: 12, id: 'amount', 'data-key': 'amount',
            onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); addAmount(); } }
        });
        const addAmount = () => {
            const n = parseNum(amount.value);
            if (n) add(n);
            else { amount.setAttribute('aria-invalid', 'true'); amount.focus(); }
        };
        return [
            btn(bad ? '+1, ist passiert' : '+1', (bad ? 'danger' : 'primary') + ' btn-big', () => add(1), { 'data-key': 'do' }),
            h('div', { class: 'amount' }, h('label', { for: 'amount' }, 'Andere Menge' + (t.unit ? ' (' + t.unit + ')' : '')), amount, btn('Eintragen', 'ghost', addAmount)),
            entries
        ];
    }

    function underBox(t, fixed) {
        return h('div', { class: 'under' },
            h('p', { class: 'popup-sub' }, 'Darunter klebt'),
            h('ul', null, ...t.under.map(u => h('li', null, h('span', null, u.text),
                h('small', null, statusText(u, card()) + (u.swapped ? ', überklebt am ' + fmtDay(u.swapped) : '')))).reverse()),
            fixed ? null : btn('Wieder abziehen', 'ghost', () => {
                const i = open.i;
                ask({
                    title: 'Aufkleber abziehen?', danger: true, ok: 'Abziehen',
                    text: 'Darunter kommt „' + t.under[t.under.length - 1].text + '“ mit dem alten Stand zurück. „' + t.text + '“ ist dann weg.'
                }).then(yes => {
                    if (!yes || !open) return;      // das Popup darunter kann inzwischen zugegangen sein
                    unswapTile(card(), i);
                    touch();
                    tileView();
                });
            }));
    }

    function textField(t, onChange) {
        const text = h('textarea', {
            rows: 2, maxlength: 200, value: t.text, enterkeyhint: 'next',
            oninput: () => { t.text = line(text.value, 200); onChange(); },
            // Zeilenumbrüche gibt es im Feld nicht, Enter geht deshalb weiter.
            onkeydown: e => {
                if (e.key !== 'Enter' || e.isComposing) return;
                e.preventDefault();
                popup.querySelector('.popup-actions .btn-primary').click();
            }
        });
        return field('Vorhaben', text);
    }

    function editView() {
        const i = open.i, t = tileAt(i), fresh = !t.text, locked = !!card().locked, k = kindFields(t, touch);
        const short = h('input', { type: 'text', maxlength: 60, value: t.short, oninput: () => { t.short = line(short.value, 60); touch(); } });
        const note = h('textarea', { rows: 2, maxlength: 2000, value: t.note, oninput: () => { t.note = note.value; touch(); } });
        show(fresh ? 'Feld ausfüllen' : 'Feld bearbeiten', place(i),
            h('div', { class: 'form' },
                ...(locked ? [] : [textField(t, touch), h('div', null, field('Art', k.select), k.info), k.more()]),
                field('Kürzer für den Schein (freiwillig)', short),
                field('Notiz (freiwillig)', note)),
            !locked && t.under.length ? underBox(t) : null,
            h('p', { class: 'hint' }, locked ? isOn(card()) ? 'Das Spiel läuft: „' + t.text + '“ lässt sich nur noch austauschen.' : 'Vorhaben, Art und Ziel stehen seit dem Losspielen fest.' : 'Abhaken kannst du, sobald der Schein voll und gemischt ist und du losspielst.'),
            h('div', { class: 'popup-actions' },
                btn('Fertig', fresh && nextEmpty(i) >= 0 ? 'ghost' : 'primary', () => { if (locked) mainView(); else popup.close(); }),
                fresh && nextEmpty(i) >= 0 ? btn('Nächstes leeres Feld', 'primary', () => {
                    open.i = nextEmpty(i);
                    editView();
                    popup.querySelector('textarea').focus();
                }) : null));
    }

    /** Der nächste leere Platz nach i, am Ende wieder von vorn; -1, wenn es keinen anderen gibt. */
    function nextEmpty(i) {
        for (let k = 1; k < COUNT; k++) if (!tileAt((i + k) % COUNT).text) return (i + k) % COUNT;
        return -1;
    }

    function swapView() {
        const i = open.i, draft = open.draft = blankTile();
        const go = btn('Drüberkleben', 'primary', () => {
            swapTile(card(), i, draft, today());
            touch();
            popup.close();
            if (!calm()) {
                buttons[i].querySelector('.tile-face').animate(
                    [{ transform: 'translateY(-60%) rotate(14deg) scale(1.3)', opacity: 0 }, {}], { duration: 420, easing: 'cubic-bezier(.3,.9,.3,1)' });
            }
        }, { disabled: true });
        const check = () => { go.disabled = !draft.text || (draft.kind === 'steps' && !draft.steps.length); };
        const k = kindFields(draft, check);
        show('Feld austauschen', place(i) + ' · ' + tileAt(i).text,
            h('p', { class: 'hint' }, 'Das neue Vorhaben klebt sichtbar über dem alten. Dessen Stand bleibt darunter erhalten.'),
            h('div', { class: 'form' }, textField(draft, check), h('div', null, field('Art', k.select), k.info), k.more()),
            h('div', { class: 'popup-actions' }, btn('Abbrechen', 'ghost', mainView), go));
    }

    /* ---------- Bild zum Teilen ---------- */

    function shareDialog() {
        const bingos = bingosOf(card()), shown = card();
        if (!bingos.length) return;
        const hue = Number(getComputedStyle(document.documentElement).getPropertyValue('--theme-accent-hue')) || 0;
        const img = h('img', { class: 'share-img', width: IMAGE.w, height: IMAGE.h, alt: shown.name + ': ' + bingoTitle(bingos) });
        let file = null, url = '', run = 0;

        const texts = h('select', { onchange: () => paint() },
            h('option', { value: 'bingo' }, 'nur im Bingo'), h('option', { value: 'all' }, 'alle'), h('option', { value: 'none' }, 'keine'));
        const save = btn('Speichern', 'ghost', () => h('a', { href: url, download: file.name }).click());
        const copy = navigator.clipboard && window.ClipboardItem ? btn('Kopieren', 'ghost', () =>
            navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]).then(() => toast('Bild kopiert.'), () => toast('Kopieren hat nicht geklappt, nimm „Speichern“.'))) : null;
        const share = btn('Teilen', 'primary', () => navigator.share({ files: [file] }).catch(e => {
            if (e.name !== 'AbortError') toast('Teilen hat nicht geklappt, nimm „Speichern“.');
        }));
        const actions = [copy, save, share].filter(Boolean);

        // Das Bild muss vor dem Klick fertig sein: Teilen ist nur direkt im Klick erlaubt.
        function paint() {
            const mine = ++run;
            actions.forEach(b => { b.disabled = true; });
            drawBingo(shown, texts.value, hue).toBlob(blob => {
                if (mine !== run || !blob) return;
                file = new File([blob], 'bingo-of-the-year-' + today() + '.png', { type: 'image/png' });
                URL.revokeObjectURL(url);
                img.src = url = URL.createObjectURL(blob);
                share.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
                save.className = 'btn btn-' + (share.hidden ? 'primary' : 'ghost');
                actions.forEach(b => { b.disabled = false; });
            }, 'image/png');
        }

        const dlg = h('dialog', { class: 'popup', 'aria-label': bingoTitle(bingos) }, h('div', { class: 'popup-box' },
            h('div', { class: 'popup-head' }, h('h2', null, bingoTitle(bingos)),
                h('button', { type: 'button', class: 'btn-close', 'aria-label': 'Schließen', onclick: () => dlg.close() }, '×')),
            img,
            h('div', { class: 'share-texts' }, h('label', { for: 'shareTexts' }, 'Lesbare Vorhaben'), texts),
            h('div', { class: 'popup-actions' }, ...actions)));
        texts.id = 'shareTexts';
        dlg.addEventListener('close', () => {
            run++;
            URL.revokeObjectURL(url);
            document.body.append(toastBox);
            dlg.remove();
        });
        document.body.append(dlg);
        paint();
        dlg.showModal();
    }

    /* ---------- Konfetti ---------- */

    function confetti() {
        if (calm()) return;
        // Als Popover liegt es auch über dem offenen Bild.
        const canvas = h('canvas', { class: 'confetti', 'aria-hidden': 'true', popover: 'manual' }), ctx = canvas.getContext('2d');
        const dpr = window.devicePixelRatio || 1, W = innerWidth, H = innerHeight, rnd = (a, b) => a + Math.random() * (b - a);
        canvas.width = W * dpr;
        canvas.height = H * dpr;
        document.body.append(canvas);
        if (canvas.showPopover) canvas.showPopover();
        const parts = Array.from({ length: 170 }, (x, i) => ({
            x: i % 2 ? W + 10 : -10, y: H * rnd(0.5, 0.85), vx: (i % 2 ? -1 : 1) * rnd(4, 14), vy: -rnd(8, 21),
            w: rnd(6, 12), h: rnd(3, 8), rot: rnd(0, 6), vr: rnd(-0.15, 0.15), tilt: rnd(0, 6), color: 'hsl(' + i * 47 % 360 + ', 75%, 55%)'
        }));
        const start = performance.now();
        let last = start;
        requestAnimationFrame(function frame(now) {
            const dt = Math.min(48, Math.max(0, now - last)) / 16.67;
            last = now;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, W, H);
            parts.forEach(p => {
                p.vx *= Math.pow(0.97, dt);
                p.vy = Math.min(p.vy + 0.35 * dt, 2.5 + p.w * 0.25);
                p.tilt += 0.12 * dt;
                p.x += (p.vx + Math.sin(p.tilt) * 0.8) * dt;
                p.y += p.vy * dt;
                p.rot += p.vr * dt;
                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.rot);
                ctx.scale(1, Math.cos(p.tilt));
                ctx.fillStyle = p.color;
                ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
                ctx.restore();
            });
            if (now - start < 8000 && parts.some(p => p.y < H + 20)) requestAnimationFrame(frame);
            else canvas.remove();
        });
    }

    /* ---------- Daten ---------- */

    function exportFile() {
        const url = URL.createObjectURL(new Blob([JSON.stringify(exportData(), null, 2)], { type: 'application/json' }));
        h('a', { href: url, download: 'bingo-of-the-year-' + today() + '.json' }).click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    async function importFile(file) {
        const cards = readImport(await file.text());
        if (!cards) {
            ask({ title: 'Nichts übernommen', text: 'Das ist keine Exportdatei dieser Seite, oder sie enthält keinen Schein.', hint: true });
            return;
        }
        const clash = importClashes(cards), one = clash.length === 1;
        if (clash.length && !await ask({
            title: 'Vorhandenes ersetzen?', danger: true, ok: 'Ersetzen',
            text: 'Hier gibt es schon ' + clash.map(name => '„' + name + '“').join(', ') + '. Der Import ersetzt ' +
                (one ? 'diesen Schein' : 'diese Scheine') + ', alle anderen bleiben. Willst du beides behalten, brich ab und benenne ' + (one ? 'ihn' : 'sie') + ' vorher um.'
        })) return;
        const seen = card().name;
        importCards(cards);
        persist();
        choose((findCard(cards, seen) || cards[cards.length - 1]).name);
        toast('Übernommen: ' + cards.map(c => '„' + c.name + '“').join(', '));
    }

    function deleteCard() {
        const name = card().name;
        ask({
            title: '„' + name + '“ löschen?', danger: true, ok: 'Löschen',
            text: isBlankCard(card()) ? 'Der Schein ist noch leer.' : 'Alle Vorhaben und Haken auf diesem Schein sind dann weg. Das lässt sich nur mit einem Export zurückholen.'
        }).then(yes => {
            const list = store.cards, gone = findCard(list, name);
            if (!yes || !gone) return;
            const i = list.indexOf(gone);
            removeCard(list, gone);
            persist();
            dropOld();
            choose(list[Math.max(0, i - 1)].name);
        });
    }

    /* ---------- App ---------- */

    /** Bietet das Installieren an, wo der Browser es erlaubt, sonst steht da, wie es von Hand geht. */
    function initApp() {
        if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
            navigator.serviceWorker.register('sw.js').catch(() => { /* z. B. lokal ohne Server */ });
        }
        if (document.documentElement.classList.contains('is-standalone')) { $('installPanel').hidden = true; return; }

        const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
        $('installHint').textContent = ios
            ? 'In Safari: Teilen, dann „Zum Home-Bildschirm“. Die App hat dort einen eigenen Speicher. Hast du hier schon etwas eingetragen, exportiere es vorher und importiere es in der App.'
            : 'Auf Android in Chrome: Menü ⋮, dann „Zum Startbildschirm hinzufügen“ und „Installieren“.';
        let offer = null;
        const show = () => { $('btnInstall').hidden = !offer; $('installHint').hidden = !!offer; };
        window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; show(); });
        window.addEventListener('appinstalled', () => { offer = null; $('installPanel').hidden = true; toast('Bingo of the Year ist installiert.'); });
        $('btnInstall').addEventListener('click', async () => {
            const now = offer;
            offer = null;       // gilt nur einmal
            if (now) { now.prompt(); await now.userChoice; }
            show();
        });
    }

    /* ---------- Start ---------- */

    $('btnPrevCard').addEventListener('click', () => stepCard(-1));
    $('btnNextCard').addEventListener('click', () => stepCard(1));
    $('pick').addEventListener('change', () => choose(store.cards[$('pick').value].name));
    $('btnEdit').addEventListener('click', editCard);
    $('btnNew').addEventListener('click', newCard);
    $('btnShuffle').addEventListener('click', shuffle);
    $('btnBack').addEventListener('click', () => {
        unmix();
        $('phase').scrollIntoView({ block: 'nearest' });
        $('btnShuffle').focus({ preventScroll: true });
    });
    $('btnPhase').addEventListener('click', () => {
        const empty = card().tiles.findIndex(t => !t.text);
        if (empty >= 0) openPopup(empty);
        else start();
    });
    $('btnShare').addEventListener('click', shareDialog);
    $('btnExport').addEventListener('click', exportFile);
    $('btnImport').addEventListener('click', () => $('file').click());
    $('file').addEventListener('change', () => {
        const file = $('file').files[0];
        if (file) importFile(file);
        $('file').value = '';
    });
    $('btnDelete').addEventListener('click', deleteCard);

    // In einem anderen Tab geändert: übernehmen, statt es später zu überschreiben.
    window.addEventListener('storage', e => {
        if (e.key !== STORE_KEY && !OLD_KEYS.includes(e.key) && e.key !== null) return;
        loadStore();
        if (popup.open) popup.close();
        render();
    });
    // Über Mitternacht offen geblieben: Der Countdown geht weiter, und nach dem letzten Tag geht kein Abhaken mehr.
    function newDay() {
        if (document.hidden || paintedDay === today()) return;
        if (popup.open && card().locked && isOver(card())) popup.close();
        if (!popup.open) render();
    }
    document.addEventListener('visibilitychange', newDay);
    setInterval(newDay, 15000);

    const { readable, converted } = loadStore();
    try { chosen = localStorage.getItem(CHOSEN_KEY) || ''; } catch (e) { /* Speicher gesperrt */ }
    // Gemerkt in einer früheren Fassung, damals ging die Seite immer beim laufenden Jahr auf.
    if (chosen && !findCard(store.cards, chosen)) chosen = withYear(chosen, today().slice(0, 4));
    render();
    if (converted) persist();
    initApp();
    if (!readable) toast('Die gespeicherten Daten waren nicht lesbar. Eine Kopie bleibt im Browser liegen.');
})();
