/* Meps – Bausteine der Oberfläche und Flyover für Formulare, Rückfragen und Hinweise.
 *
 * Baut auf <dialog> mit showModal() auf: Fokus bleibt im Flyover, Esc
 * schließt, der Rest der Seite ist solange gesperrt. Mit "anchor" erscheint
 * der Flyover direkt am auslösenden Knopf (mit Pfeil), sonst mittig. Auf
 * schmalen Bildschirmen immer mittig.
 */
'use strict';

const FLYOVER_ANCHOR_MQ = '(min-width: 560px)';

function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
}

function button(label, kind, onClick, title) {
    const b = el('button', 'btn btn-' + kind, label);
    b.type = 'button';
    if (title) b.title = title;
    b.addEventListener('click', () => onClick(b));
    return b;
}

/** Punkt in den Farben der Kategorien, wie auf der Karte. */
function dot(colors, rough) {
    const d = el('span', 'dot' + (rough ? ' is-rough' : ''));
    const step = 100 / colors.length;
    d.style.background = colors.length === 1 ? colors[0]
        : 'conic-gradient(' + colors.map((c, i) => c + ' ' + i * step + '% ' + (i + 1) * step + '%').join(', ') + ')';
    d.setAttribute('aria-hidden', 'true');
    return d;
}

/** Kategorie-Knöpfe als Baum. Eine Kategorie mit Unterkategorien bekommt eine eigene Zeile
 *  mit Pfeil zum Ein- und Ausklappen; alles darunter steht eingerückt hinter einer Linie,
 *  zuerst die ohne eigene Unterkategorien, dann die mit. make(c, depth) baut einen Knopf,
 *  fold = { closed(id), set(id, closed) } kennt und merkt sich, was eingeklappt ist.
 *  first(c), wenn angegeben, liefert einen Knopf (oder null) für den Anfang der Unterkategorien von c. */
function catChips(box, make, fold, first) {
    const hasKids = c => store.cats.some(x => x.parent === c.id);
    (function walk(parent, into, depth) {
        const list = subCats(parent);
        list.filter(c => !hasKids(c)).concat(list.filter(hasKids)).forEach(c => {
            const b = make(c, depth);
            if (depth) b.classList.add('chip-sub');
            if (!hasKids(c)) { into.appendChild(b); return; }
            const node = el('div', 'chip-node'), head = el('div', 'chip-head'), kids = el('div', 'chip-kids'), tw = el('button', 'twisty');
            tw.type = 'button';
            tw.dataset.fold = c.id;
            const show = open => {
                kids.hidden = !open;
                tw.setAttribute('aria-expanded', String(open));
                tw.setAttribute('aria-label', (open ? 'Einklappen: ' : 'Ausklappen: ') + c.name);
            };
            show(!fold.closed(c.id));
            tw.addEventListener('click', () => {
                const open = kids.hidden;
                show(open);
                fold.set(c.id, !open);
                markFolded(box);
            });
            head.append(tw, b);
            node.append(head, kids);
            into.appendChild(node);
            const lead = first && first(c);
            if (lead) { lead.classList.add('chip-sub'); kids.appendChild(lead); }
            walk(c.id, kids, depth + 1);
        });
    })('', box, 0);
    markFolded(box);
}

/** Eingeklappt, aber darin ist etwas gewählt: Der Pfeil bekommt einen Punkt. */
function markFolded(box) {
    box.querySelectorAll('.chip-node').forEach(n => {
        const kids = n.querySelector(':scope > .chip-kids'), head = n.querySelector(':scope > .chip-head');
        const hidden = kids.hidden && !!kids.querySelector('.chip[aria-pressed="true"]');
        head.classList.toggle('has-pick', hidden);
        head.querySelector('.twisty').title = hidden ? 'Darin ist etwas gewählt' : '';
    });
}

/* ── Zurück-Geste ──
 * Die meisten Flyover schließt Android bei „Zurück“ selbst. Bei denen mit closedby="none"
 * (Formular, Übertragung) ginge es sonst eine Seite zurück und die Eingaben wären weg:
 * Solange einer offen ist, liegt deshalb ein eigener Eintrag im Verlauf. */
const backStack = [];
let backEntry = false;

function backPush() {
    if (backEntry) return;
    try { history.pushState(history.state, ''); backEntry = true; } catch (e) { /* dann ohne */ }
}

/** Meldet einen Flyover an; liefert die Funktion zum Abmelden. */
function backGuard(dismiss) {
    backStack.push(dismiss);
    backPush();
    return () => {
        backStack.splice(backStack.indexOf(dismiss), 1);
        // Erst danach aufräumen: „Speichern und weiter“ öffnet gleich den nächsten.
        setTimeout(() => {
            if (backStack.length || !backEntry) return;
            backEntry = false;
            history.back();
        }, 0);
    };
}

window.addEventListener('popstate', async () => {
    if (!backEntry || !backStack.length) return;
    backEntry = false;
    await backStack[backStack.length - 1]();
    if (backStack.length) backPush();
});

let toastTimer = 0;

/** Kurze Meldung am unteren Rand, wahlweise mit „Rückgängig“. */
function toast(message, undo) {
    const box = document.getElementById('toast');
    // Ein offener Flyover sperrt alles außerhalb, die Meldung muss also in ihm stehen.
    (Array.from(document.querySelectorAll('dialog[open]')).pop() || document.body).appendChild(box);
    clearTimeout(toastTimer);
    box.textContent = '';
    box.appendChild(el('span', null, message));
    if (undo) box.appendChild(button('Rückgängig', 'ghost', () => {
        const dlg = box.closest('dialog');
        hideToast();
        if (dlg) dlg.close();   // sein Inhalt passt danach nicht mehr
        undo();
    }));
    box.hidden = false;
    toastTimer = setTimeout(hideToast, undo ? 12000 : 5000);
}

function hideToast() { document.getElementById('toast').hidden = true; }

/**
 * Öffnet einen Flyover und liefert ein Promise mit dem Wert des gedrückten
 * Knopfs (bzw. null bei Esc / Klick daneben).
 * opts: { title, message, body (Element), anchor, wide,
 *         sticky (kein Schließen per Esc oder Klick daneben),
 *         guard() (entscheidet bei Esc und Klick daneben, ob geschlossen wird: true/false, auch als Promise),
 *         onOpen(close), focus (Element, das den Fokus bekommt),
 *         buttons: [{ label, value, kind: 'primary'|'danger-solid'|'ghost', autofocus, onClick(btn, close) }] }
 */
function openFlyover(opts) {
    return new Promise(resolve => {
        const dlg = document.createElement('dialog');
        dlg.className = 'flyover' + (opts.wide ? ' flyover-wide' : '');
        if (opts.sticky || opts.guard) dlg.setAttribute('closedby', 'none');

        const box = document.createElement('div');
        box.className = 'flyover-box';
        if (opts.title) {
            const h = document.createElement('h3');
            h.className = 'flyover-title';
            h.textContent = opts.title;
            box.appendChild(h);
            dlg.setAttribute('aria-label', opts.title);
        }
        if (opts.message) {
            const p = document.createElement('p');
            p.className = 'flyover-message';
            p.textContent = opts.message;
            box.appendChild(p);
        }
        if (opts.body) box.appendChild(opts.body);

        const actions = document.createElement('div');
        actions.className = 'flyover-actions';
        let focusBtn = null;
        (opts.buttons || [{ label: 'OK', value: true, kind: 'primary', autofocus: true }]).forEach(b => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn-' + (b.kind || 'ghost');
            btn.textContent = b.label;
            btn.addEventListener('click', () => {
                // onClick: eigener Ablauf ohne automatisches Schließen (close wird mitgegeben)
                if (b.onClick) { b.onClick(btn, close); return; }
                close(b.value);
            });
            actions.appendChild(btn);
            if (b.autofocus) focusBtn = btn;
        });
        if (actions.children.length) box.appendChild(actions);
        dlg.appendChild(box);
        document.body.appendChild(dlg);

        let done = false;
        function close(value) {
            if (done) return;
            done = true;
            if (release) release();
            dlg.close();
            const note = dlg.querySelector('#toast');
            if (note) document.body.appendChild(note);
            dlg.remove();
            if (opts.anchor && opts.anchor.isConnected) opts.anchor.focus();
            resolve(value === undefined ? null : value);
        }

        let asking = false;
        async function dismiss() {
            if (opts.sticky || asking || done) return;
            asking = true;
            const ok = !opts.guard || await opts.guard();
            asking = false;
            if (ok) close(null);
        }

        dlg.addEventListener('cancel', e => { e.preventDefault(); dismiss(); });
        // Mit closedby="none" meldet der Browser Esc nicht mehr selbst.
        dlg.addEventListener('keydown', e => { if (e.key === 'Escape' && opts.guard) { e.preventDefault(); dismiss(); } });
        // Ohne closedby schließen manche Browser beim zweiten Esc trotzdem.
        dlg.addEventListener('close', () => close(null));
        // Klick auf den abgedunkelten Hintergrund (= das <dialog> selbst, nicht sein Inhalt)
        // – nur wenn auch das Drücken dort begann, nicht beim Markieren von Text über den Rand hinaus.
        let downOutside = false;
        dlg.addEventListener('pointerdown', e => { downOutside = e.target === dlg; });
        dlg.addEventListener('click', e => { if (e.target === dlg && downOutside) dismiss(); });

        const release = opts.sticky || opts.guard ? backGuard(dismiss) : null;
        dlg.showModal();
        // Breite Flyover (z. B. Bildvorschau) immer mittig
        if (!opts.wide) placeFlyover(dlg, opts.anchor);
        if (opts.onOpen) opts.onOpen(close);
        const first = opts.focus || focusBtn || actions.lastChild || box.querySelector('button');
        if (first) first.focus({ preventScroll: first === opts.focus });
    });
}

function placeFlyover(dlg, anchor) {
    if (!anchor || !window.matchMedia(FLYOVER_ANCHOR_MQ).matches) return;
    const r = anchor.getBoundingClientRect();
    if (!r.width && !r.height) return;
    const w = dlg.offsetWidth, h = dlg.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    const gap = 10;
    let top = r.bottom + gap;
    let below = true;
    if (top + h > vh - 8 && r.top - gap - h >= 8) { top = r.top - gap - h; below = false; }
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8));
    dlg.classList.add('is-anchored', below ? 'arrow-up' : 'arrow-down');
    dlg.style.left = left + 'px';
    dlg.style.top = Math.max(8, top) + 'px';
    dlg.style.setProperty('--arrow-x', Math.max(16, Math.min(w - 16, r.left + r.width / 2 - left)) + 'px');
}

/** Ja/Nein-Rückfrage. Liefert true bei Bestätigung. */
function confirmFlyover(opts) {
    return openFlyover({
        title: opts.title,
        message: opts.message,
        anchor: opts.anchor,
        buttons: [
            // Bei Löschen o. Ä. liegt der Fokus auf "Abbrechen", damit Enter nichts zerstört.
            { label: opts.cancelLabel || 'Abbrechen', value: false, kind: 'ghost', autofocus: !!opts.danger },
            { label: opts.confirmLabel || 'OK', value: true, kind: opts.danger ? 'danger-solid' : 'primary', autofocus: !opts.danger }
        ]
    }).then(v => v === true);
}

/** Hinweis mit einem OK-Knopf. */
function alertFlyover(opts) {
    return openFlyover({
        title: opts.title,
        message: opts.message,
        anchor: opts.anchor,
        buttons: [{ label: 'OK', value: true, kind: 'primary', autofocus: true }]
    });
}
