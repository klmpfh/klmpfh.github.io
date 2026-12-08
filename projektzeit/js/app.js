'use strict';

/* =============================================================================
 * Projektzeit – Oberfläche
 * -----------------------------------------------------------------------------
 * Datenmodell und Rechnen: js/store.js (PZ.*). Hier: Uhr, Übersicht mit
 * Diagramm, Eintragsliste, Dialoge, Export/Import, Benachrichtigung über den
 * Service Worker (sw.js) und die Start-Parameter aus Homescreen/Shortcuts:
 *   ?start  startet die Uhr (oder lässt sie nach einer Pause weiterlaufen),
 *           optional mit &kunde=…&ort=…&status=offen|vorgesehen|intern;
 *           &quelle=app = vom Homescreen-Symbol, gilt nur bei Autostart an
 *   ?pause  ?weiter  ?stopp
 * ========================================================================== */

(function () {
    var NOTIFY_TAG = 'projektzeit-uhr';
    var $ = function (id) { return document.getElementById(id); };

    var state = PZ.load();
    // Zwei unabhängige Filter: Übersicht (Auswertung) und Liste „Einträge“
    // (Zeilen, Sammel-Aktionen, CSV). Nicht gespeichert – starten immer beim aktuellen Monat.
    var view = { mode: 'month', anchor: Date.now(), statusFilter: PZ.DEFAULT_STATUS_FILTER.slice(), kunde: '' };
    var lview = { mode: 'month', anchor: Date.now(), statusFilter: PZ.DEFAULT_STATUS_FILTER.slice(), kunde: '', query: '', listLimit: 200 };
    var swReg = null;
    var lastNotifyKey = '';
    var renderTimerId = null;
    var editingId = null;
    var bulkPending = null;

    /* ---------- kleine Helfer ---------- */

    function el(tag, cls, text) {
        var node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text != null) node.textContent = text;
        return node;
    }

    function swatch(status) {
        var s = el('span', 'swatch');
        s.style.background = 'var(--st-' + status + ')';
        s.setAttribute('aria-hidden', 'true');
        return s;
    }

    function isFocused(node) { return document.activeElement === node; }

    function setVal(node, value) {
        if (!isFocused(node) && node.value !== value) node.value = value;
    }

    function persist() {
        if (!PZ.save(state)) toast('Speichern hat nicht geklappt – ist der Browser im privaten Modus oder der Speicher voll?');
    }

    /** Speichern, alles neu zeichnen, Benachrichtigung anpassen. */
    function commit() {
        persist();
        renderAll();
        updateNotification();
    }

    /** Übersicht/Liste etwas verzögert neu zeichnen (beim Tippen). */
    function scheduleRender() {
        clearTimeout(renderTimerId);
        renderTimerId = setTimeout(function () {
            renderOverview();
            renderChips();
            renderStartLink();
            updateNotification();
        }, 350);
    }

    function clone(x) { return JSON.parse(JSON.stringify(x)); }

    /* ---------- Hinweis unten mit „Rückgängig“ ---------- */

    var toastTimer = null;
    function toast(text, actionLabel, action) {
        var box = $('toast');
        var btn = $('toastAction');
        $('toastText').textContent = text;
        btn.hidden = !actionLabel;
        btn.textContent = actionLabel || '';
        btn.onclick = function () {
            box.hidden = true;
            if (action) action();
        };
        box.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { box.hidden = true; }, actionLabel ? 8000 : 3500);
    }

    /* =====================================================================
     * Uhr
     * ===================================================================== */

    /** Wohin die Eingaben oben gehen: laufender Eintrag oder Vorlage für den nächsten Start. */
    function target() {
        return PZ.running(state) || state.next;
    }

    function timerStatus() {
        var r = PZ.running(state);
        if (!r) return 'stopped';
        return PZ.openPause(r) ? 'paused' : 'running';
    }

    function renderTimer() {
        var r = PZ.running(state);
        var status = timerStatus();
        var t = target();
        $('timer').dataset.status = status;
        $('timerStatus').textContent = status === 'running' ? 'Läuft' : status === 'paused' ? 'Pause' : 'Gestoppt';

        setVal($('fKunde'), t.kunde);
        setVal($('fOrt'), t.ort);
        setVal($('fDetails'), t.details);
        setSeg($('fStatus'), t.status);
        $('btnReset').disabled = !r && nextIsEmpty();
        renderTimerSummary();

        if (r) {
            setVal($('fStart'), PZ.toLocalInput(PZ.ms(r.start)));
            $('fStart').classList.remove('invalid');
            var now = PZ.now();
            if (!r.pausen.length) {
                $('livePauses').textContent = 'keine';
            } else {
                $('livePauses').textContent = r.pausen.map(function (p) {
                    return PZ.fmtTime(PZ.ms(p.start)) + '–' + (p.end ? PZ.fmtTime(PZ.ms(p.end)) : 'jetzt');
                }).join(', ') + ' · zusammen ' + PZ.fmtDur(PZ.pauseMs(r, now)) + ' h';
            }
        }
        renderChips();
        updateClock();
    }

    function updateClock() {
        var r = PZ.running(state);
        var now = PZ.now();
        if (r) {
            var net = PZ.netMs(r, now);
            var p = PZ.openPause(r);
            var startMs = PZ.ms(r.start);
            var since = (PZ.dayKey(startMs) === PZ.dayKey(now) ? '' : PZ.fmtDate(startMs) + ' ') + PZ.fmtTime(startMs);
            var pauseText = r.pausen.length ? ' · Pausen ' + PZ.fmtDur(PZ.pauseMs(r, now)) : '';
            $('clock').textContent = PZ.fmtClock(net);
            $('clockSub').textContent = p
                ? 'Pause seit ' + PZ.fmtTime(PZ.ms(p.start)) + ' · Beginn ' + since + pauseText
                : 'Seit ' + since + pauseText;
            document.title = (p ? '⏸ ' : '▶ ') + PZ.fmtDur(net) + ' · Projektzeit';
            var live = document.querySelector('[data-live-dur]');
            if (live) live.textContent = PZ.fmtDur(net);
        } else {
            $('clock').textContent = '0:00:00';
            var today = PZ.dayKey(now);
            var sum = 0;
            state.entries.forEach(function (e) {
                if (PZ.dayKey(PZ.ms(e.start)) === today) sum += PZ.netMs(e, now);
            });
            $('clockSub').textContent = sum ? 'Heute bisher ' + PZ.fmtDur(sum) + ' h.' : 'Angaben unten eintragen und starten.';
            document.title = 'Projektzeit';
        }
    }

    function renderTimerSummary() {
        var t = target();
        $('timerSummary').textContent = [t.kunde || 'ohne Kunde', t.ort, PZ.STATUS_SHORT[t.status]].filter(Boolean).join(' · ');
    }

    function setSeg(group, value) {
        Array.prototype.forEach.call(group.querySelectorAll('button'), function (b) {
            b.setAttribute('aria-checked', String(b.dataset.status === value));
            b.tabIndex = b.dataset.status === value ? 0 : -1;
        });
        if (!group.querySelector('[aria-checked="true"]')) group.querySelector('button').tabIndex = 0;
    }

    function segValue(group) {
        var b = group.querySelector('[aria-checked="true"]');
        return b ? b.dataset.status : null;
    }

    /** Pfeiltasten im Segment-Umschalter (Radiogruppe). */
    function wireSeg(group, onChange) {
        group.addEventListener('click', function (ev) {
            var b = ev.target.closest('button');
            if (!b) return;
            setSeg(group, b.dataset.status);
            onChange(b.dataset.status);
        });
        group.addEventListener('keydown', function (ev) {
            if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(ev.key) === -1) return;
            var buttons = Array.prototype.slice.call(group.querySelectorAll('button'));
            var i = buttons.indexOf(document.activeElement);
            if (i === -1) return;
            ev.preventDefault();
            var next = buttons[(i + (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length];
            next.focus();
            setSeg(group, next.dataset.status);
            onChange(next.dataset.status);
        });
    }

    function renderChips() {
        var t = target();
        fillChips($('kundeChips'), PZ.recentValues(state, 'kunde').slice(0, 4), t.kunde, function (v) {
            setField('kunde', v);
            $('fKunde').value = v;
        });
        var orte = PZ.recentValues(state, 'ort');
        if (orte.indexOf(PZ.HOME) === -1) orte.unshift(PZ.HOME);
        fillChips($('ortChips'), orte.slice(0, 4), t.ort, function (v) {
            setField('ort', v);
            $('fOrt').value = v;
        });
    }

    function fillChips(box, values, current, onPick) {
        box.textContent = '';
        values.forEach(function (v) {
            var b = el('button', 'chip', v);
            b.type = 'button';
            b.title = v;
            b.setAttribute('aria-pressed', String(v === current));
            b.addEventListener('click', function () { onPick(v); });
            box.appendChild(b);
        });
    }

    /** Ändert ein Feld beim laufenden Eintrag bzw. in der Vorlage. */
    function setField(field, value) {
        var r = PZ.running(state);
        var t = r || state.next;
        if (t[field] === value) return;
        t[field] = value;
        if (r) {
            r.updated = PZ.now();
            if (field !== 'details') state.next[field] = value;
        }
        persist();
        scheduleRender();
        $('btnReset').disabled = !r && nextIsEmpty();
        renderTimerSummary();
        if (field !== 'details') renderChips();
    }

    function setTimerStatus(status) {
        var r = PZ.running(state);
        if (r) PZ.setStatus(r, status);
        state.next.status = status;
        commit();
    }

    function startClock() {
        var e = PZ.start(state, PZ.now());
        if (!e) return;
        commit();
        maybeAskNotify();
    }

    function stopClock() {
        var r = PZ.running(state);
        if (!r) return;
        var before = clone(r);
        var nextBefore = clone(state.next);
        var stopped = PZ.stop(state, PZ.now());
        commit();
        toast('Gestoppt – ' + PZ.fmtDur(PZ.netMs(stopped, PZ.now())) + ' h für ' + PZ.label(stopped) + '.', 'Rückgängig', function () {
            var idx = findIndex(before.id);
            if (idx === -1 || PZ.running(state)) return;
            state.entries[idx] = before;
            state.next = nextBefore;
            commit();
        });
    }

    /** Verwirft die laufende Uhr, ohne einen Eintrag zu speichern. Die Angaben bleiben für den nächsten Start. */
    function cancelClock() {
        var idx = findIndex((PZ.running(state) || {}).id);
        if (idx === -1) return;
        var removed = state.entries.splice(idx, 1)[0];
        var nextBefore = clone(state.next);
        state.next = {
            kunde: removed.kunde,
            ort: removed.ort,
            status: removed.status === 'abgerechnet' ? 'offen' : removed.status,
            details: removed.details
        };
        commit();
        toast('Abgebrochen – nichts gespeichert.', 'Rückgängig', function () {
            if (PZ.running(state)) { toast('Es läuft schon eine andere Uhr – Wiederherstellen nicht möglich.'); return; }
            state.entries.push(removed);
            state.next = nextBefore;
            commit();
        });
    }

    /** Setzt den Beginn der laufenden Uhr (z. B. weil zu spät gestartet). */
    function setRunningStart(t) {
        var r = PZ.running(state);
        if (!r) return;
        var input = $('fStart');
        var now = PZ.now();
        var firstPause = r.pausen.length ? PZ.ms(r.pausen[0].start) : Infinity;
        if (!isFinite(t) || t > now || t > firstPause) {
            input.classList.add('invalid');
            if (!isFocused(input)) {
                input.value = PZ.toLocalInput(PZ.ms(r.start));
                setTimeout(function () { input.classList.remove('invalid'); }, 2500);
            }
            toast(!isFinite(t) ? 'Bitte Tag und Uhrzeit eintragen.' : t > now ? 'Der Beginn darf nicht in der Zukunft liegen.' : 'Der Beginn muss vor der ersten Pause liegen.');
            return;
        }
        var id = r.id;
        var before = r.start;
        r.start = PZ.iso(t);
        r.updated = now;
        input.classList.remove('invalid');
        commit();
        // Überschneidung mit einem anderen Eintrag nur melden, nicht verhindern
        var overlap = null;
        state.entries.forEach(function (e) {
            if (e.id !== id && e.end && PZ.ms(e.end) > t && PZ.ms(e.start) < now) {
                if (!overlap || PZ.ms(e.end) > PZ.ms(overlap.end)) overlap = e;
            }
        });
        var when = (PZ.dayKey(t) === PZ.dayKey(now) ? '' : PZ.fmtDate(t) + ' ') + PZ.fmtTime(t);
        toast('Beginn jetzt ' + when + '.' + (overlap ? ' Achtung: überschneidet sich mit „' + PZ.label(overlap) + '“ (bis ' + PZ.fmtTime(PZ.ms(overlap.end)) + ').' : ''),
            'Rückgängig', function () {
                var rr = PZ.running(state);
                if (!rr || rr.id !== id) return;
                rr.start = before;
                rr.updated = PZ.now();
                commit();
            });
    }

    function nextIsEmpty() {
        var n = state.next;
        return !n.kunde && !n.details && n.ort === PZ.HOME && n.status === 'offen';
    }

    /** Angaben für den nächsten Start leeren (nur bei stehender Uhr). */
    function resetFields() {
        if (PZ.running(state) || nextIsEmpty()) return;
        var before = clone(state.next);
        state.next = { kunde: '', ort: PZ.HOME, status: 'offen', details: '' };
        commit();
        toast('Angaben zurückgesetzt.', 'Rückgängig', function () {
            if (PZ.running(state)) return;
            state.next = before;
            commit();
        });
    }

    function findIndex(id) {
        for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === id) return i;
        return -1;
    }

    /** Fragt nach dem ersten Start einmal, ob die Benachrichtigung gewünscht ist (nur Hinweis). */
    function maybeAskNotify() {
        if (state.settings.notify || !swReg || !('Notification' in window)) return;
        if (Notification.permission === 'denied') return;
        try {
            if (localStorage.getItem('projektzeit-notify-asked')) return;
            localStorage.setItem('projektzeit-notify-asked', '1');
        } catch (e) { return; }
        toast('Soll eine Benachrichtigung zeigen, dass die Uhr läuft?', 'Einschalten', function () {
            $('sNotify').checked = true;
            enableNotify();
        });
    }

    /* =====================================================================
     * Übersicht
     * ===================================================================== */

    function currentRange(v) {
        v = v || view;
        return PZ.periodRange(v.mode, v.anchor);
    }

    /** Einträge nach Filter v (Standard: Übersicht); bei der Liste zusätzlich die Suche. */
    function visibleEntries(v) {
        v = v || view;
        var list = PZ.filterEntries(state.entries, currentRange(v), v.statusFilter, v.kunde);
        var q = (v.query || '').trim().toLowerCase();
        if (!q) return list;
        return list.filter(function (e) {
            return [PZ.label(e), e.details, e.ort, e.rechnung].join('\n').toLowerCase().indexOf(q) !== -1;
        });
    }

    function periodText(v) {
        v = v || view;
        var d = new Date(v.anchor);
        if (v.mode === 'month') return d.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
        if (v.mode === 'year') return String(d.getFullYear());
        return 'Alle Einträge';
    }

    /** Übersicht und Liste neu zeichnen. */
    function renderOverview() {
        renderStats();
        renderEntries();
    }

    function renderStats() {
        var now = PZ.now();
        Array.prototype.forEach.call(document.querySelectorAll('.tab[data-mode]'), function (b) {
            b.setAttribute('aria-pressed', String(b.dataset.mode === view.mode));
        });
        $('periodLabel').textContent = periodText();
        $('prevPeriod').disabled = $('nextPeriod').disabled = view.mode === 'all';
        syncStatusChips($('statusFilter'), view);

        renderKundeFilter($('kundeFilter'), view);
        renderDatalists();

        var entries = visibleEntries();
        var sum = PZ.summarize(entries, now);
        $('overviewSummary').textContent = periodText() + ' · ' + PZ.fmtDur(sum.total) + ' h';
        renderTotals(sum);
        renderChart(entries, now);
        renderByKunde(sum);
        renderByOrt(sum);
    }

    /** Ein Knopf je Status zum An- und Abwählen (mehrere gleichzeitig möglich). */
    function buildStatusChips(box) {
        PZ.STATUSES.forEach(function (s) {
            var b = el('button', 'chip');
            b.type = 'button';
            b.dataset.status = s;
            b.title = PZ.STATUS_LABEL[s] + ' ein-/ausblenden';
            b.appendChild(swatch(s));
            b.appendChild(document.createTextNode(PZ.STATUS_SHORT[s]));
            box.appendChild(b);
        });
    }

    function syncStatusChips(box, v) {
        Array.prototype.forEach.call(box.querySelectorAll('[data-status]'), function (b) {
            b.setAttribute('aria-pressed', String(v.statusFilter.indexOf(b.dataset.status) !== -1));
        });
    }

    function renderEntries() {
        var now = PZ.now();
        Array.prototype.forEach.call(document.querySelectorAll('.tab[data-list-mode]'), function (b) {
            b.setAttribute('aria-pressed', String(b.dataset.listMode === lview.mode));
        });
        $('listPeriodLabel').textContent = periodText(lview);
        $('listPrev').disabled = $('listNext').disabled = lview.mode === 'all';
        syncStatusChips($('listStatusFilter'), lview);
        renderKundeFilter($('listKundeFilter'), lview);

        var entries = visibleEntries(lview);
        var total = 0;
        entries.forEach(function (e) { total += PZ.netMs(e, now); });
        var count = entries.length + (entries.length === 1 ? ' Eintrag' : ' Einträge');
        $('entriesSummary').textContent = count;
        $('listCount').textContent = count + ' · ' + PZ.fmtDur(total) + ' h';
        $('btnCsvList').disabled = !entries.length;
        renderBulk(entries, now);
        renderList(entries, now);
    }

    function renderKundeFilter(sel, v) {
        var labels = [];
        var seen = {};
        state.entries.slice().sort(function (a, b) { return PZ.ms(b.start) - PZ.ms(a.start); }).forEach(function (e) {
            var l = PZ.label(e);
            if (!seen[l]) { seen[l] = true; labels.push(l); }
        });
        labels.sort(function (a, b) { return a.localeCompare(b, 'de'); });
        if (v.kunde && !seen[v.kunde]) labels.unshift(v.kunde);
        var key = labels.join('\u0001');
        if (sel.dataset.key !== key) {
            sel.textContent = '';
            sel.appendChild(new Option('Alle', ''));
            labels.forEach(function (l) { sel.appendChild(new Option(l, l)); });
            sel.dataset.key = key;
        }
        sel.value = v.kunde;
    }

    function renderDatalists() {
        fillDatalist($('kundenListe'), PZ.recentValues(state, 'kunde'));
        var orte = PZ.recentValues(state, 'ort');
        if (orte.indexOf(PZ.HOME) === -1) orte.push(PZ.HOME);
        fillDatalist($('ortListe'), orte);
    }

    function fillDatalist(list, values) {
        var key = values.join('\u0001');
        if (list.dataset.key === key) return;
        list.textContent = '';
        values.forEach(function (v) { list.appendChild(new Option(v, v)); });
        list.dataset.key = key;
    }

    function renderTotals(sum) {
        var box = $('totals');
        box.textContent = '';
        box.appendChild(totalTile(null, 'Gesamt', sum.total, sum.dayCount + (sum.dayCount === 1 ? ' Arbeitstag' : ' Arbeitstage')));
        PZ.STATUSES.forEach(function (s) {
            if (sum.byStatus[s] > 0) box.appendChild(totalTile(s, PZ.STATUS_SHORT[s], sum.byStatus[s], PZ.fmtHours(sum.byStatus[s]) + ' h'));
        });
    }

    function totalTile(status, label, ms, sub) {
        var tile = el('div', 'total');
        var l = el('div', 'total-label');
        if (status) l.appendChild(swatch(status));
        l.appendChild(document.createTextNode(label));
        tile.appendChild(l);
        tile.appendChild(el('div', 'total-value', PZ.fmtDur(ms) + ' h'));
        tile.appendChild(el('div', 'total-sub', sub));
        return tile;
    }

    function renderByKunde(sum) {
        var table = $('byKunde');
        table.textContent = '';
        if (!sum.byKunde.length) {
            var tr0 = table.insertRow();
            var td0 = tr0.insertCell();
            td0.colSpan = 3;
            td0.className = 'empty';
            td0.textContent = 'Keine Einträge.';
            return;
        }
        var head = table.createTHead().insertRow();
        ['Kunde / Projekt', 'Anteile je Status', 'Stunden'].forEach(function (t, i) {
            var th = el('th', i === 2 ? 'num' : null, t);
            if (i === 1) th.className = 'bar-cell';
            head.appendChild(th);
        });
        var body = table.createTBody();
        var max = sum.byKunde[0].ms || 1;
        sum.byKunde.forEach(function (k) {
            var tr = body.insertRow();
            tr.appendChild(el('td', 'name', k.name));
            var tdBar = el('td', 'bar-cell');
            var bar = el('div', 'seg-bar');
            bar.style.width = Math.max(4, k.ms / max * 100) + '%';
            var parts = [];
            PZ.STATUSES.forEach(function (s) {
                if (k.byStatus[s] <= 0) return;
                var part = el('span');
                part.style.flex = String(k.byStatus[s]);
                part.style.background = 'var(--st-' + s + ')';
                bar.appendChild(part);
                parts.push(PZ.STATUS_SHORT[s] + ' ' + PZ.fmtDur(k.byStatus[s]) + ' h');
            });
            bar.title = parts.join(' · ');
            bar.setAttribute('role', 'img');
            bar.setAttribute('aria-label', k.name + ': ' + parts.join(', '));
            tdBar.appendChild(bar);
            tr.appendChild(tdBar);
            tr.appendChild(el('td', 'num', PZ.fmtDur(k.ms)));
        });
    }

    function renderByOrt(sum) {
        var table = $('byOrt');
        table.textContent = '';
        if (!sum.byOrt.length) {
            var tr0 = table.insertRow();
            var td0 = tr0.insertCell();
            td0.colSpan = 3;
            td0.className = 'empty';
            td0.textContent = 'Keine Einträge.';
            return;
        }
        var head = table.createTHead().insertRow();
        head.appendChild(el('th', null, 'Ort'));
        head.appendChild(el('th', 'num', 'Stunden'));
        head.appendChild(el('th', 'num', 'Tage'));
        var body = table.createTBody();
        sum.byOrt.forEach(function (o) {
            var tr = body.insertRow();
            tr.appendChild(el('td', 'name', o.name));
            tr.appendChild(el('td', 'num', PZ.fmtDur(o.ms)));
            tr.appendChild(el('td', 'num', String(o.days)));
        });
    }

    /* ---------- Diagramm: gestapelte Säulen je Tag/Monat/Jahr nach Status ---------- */

    var chartData = null;

    function niceStep(maxHours) {
        var steps = [0.5, 1, 2, 4, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
        for (var i = 0; i < steps.length; i++) if (maxHours / steps[i] <= 4) return steps[i];
        return Math.ceil(maxHours / 4);
    }

    function renderChart(entries, now) {
        var range = currentRange();
        var data = PZ.chartBuckets(entries, view.mode, range, now);
        chartData = data;
        var area = $('chart');
        var legend = $('chartLegend');
        $('chartTip').hidden = true;
        area.textContent = '';
        legend.textContent = '';
        $('chartTitle').textContent = 'Stunden je ' + (data.unit === 'day' ? 'Tag' : data.unit === 'month' ? 'Monat' : 'Jahr');

        var present = PZ.STATUSES.filter(function (s) {
            return data.buckets.some(function (b) { return b.byStatus[s] > 0; });
        });
        var maxMs = 0;
        data.buckets.forEach(function (b) { if (b.total > maxMs) maxMs = b.total; });
        renderChartTable(data, present);

        if (!maxMs) {
            area.appendChild(el('div', 'chart-empty', 'Keine Zeiten im gewählten Zeitraum und Filter.'));
            return;
        }

        present.forEach(function (s) {
            var item = el('span');
            item.appendChild(swatch(s));
            item.appendChild(document.createTextNode(PZ.STATUS_SHORT[s]));
            legend.appendChild(item);
        });

        var W = Math.max(280, Math.round(area.clientWidth || 640));
        var H = 200;
        var m = { top: 16, right: 4, bottom: 22, left: 34 };
        var pw = W - m.left - m.right;
        var ph = H - m.top - m.bottom;
        var maxH = maxMs / 3600000;
        var step = niceStep(maxH);
        var top = Math.ceil(maxH / step) * step;
        var y = function (hours) { return m.top + ph - hours / top * ph; };
        var n = data.buckets.length;
        var band = pw / n;
        var barW = Math.max(2, Math.min(24, band * 0.68));

        var NS = 'http://www.w3.org/2000/svg';
        function s(tag, attrs, parent) {
            var node = document.createElementNS(NS, tag);
            Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
            (parent || svg).appendChild(node);
            return node;
        }

        var svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', $('chartTitle').textContent + ', ' + periodText() + '. Werte auch in der Tabelle darunter.');

        // Gitter + Achsenbeschriftung
        for (var v = 0; v <= top + 1e-9; v += step) {
            var gy = Math.round(y(v)) + 0.5;
            if (v > 0) s('line', { x1: m.left, x2: W - m.right, y1: gy, y2: gy, 'class': 'grid' });
            var tick = s('text', { x: m.left - 6, y: gy + 3.5, 'text-anchor': 'end', 'class': 'tick' });
            tick.textContent = (v % 1 ? String(v).replace('.', ',') : v) + (v === top ? ' h' : '');
        }

        // Hover-Hintergrund hinter den Säulen
        var hl = s('rect', { x: 0, y: m.top, width: band, height: ph, 'class': 'hl', rx: 4 });

        // Säulen
        var maxIdx = 0;
        data.buckets.forEach(function (b, i) { if (b.total > data.buckets[maxIdx].total) maxIdx = i; });
        var labelEvery = Math.max(1, Math.ceil(n / Math.floor(pw / 26)));

        data.buckets.forEach(function (b, i) {
            var cx = m.left + band * i + band / 2;
            var x = cx - barW / 2;
            var cum = 0;
            var segs = PZ.STATUSES.filter(function (st) { return b.byStatus[st] > 0; });
            segs.forEach(function (st, si) {
                var h0 = cum / 3600000;
                cum += b.byStatus[st];
                var h1 = cum / 3600000;
                var yBottom = y(h0) - (si > 0 ? 2 : 0);   // 2px Fläche zwischen Segmenten
                var yTop = y(h1);
                var hgt = yBottom - yTop;
                if (hgt < 0.75) return;
                var isTop = si === segs.length - 1;
                if (isTop) {
                    var r = Math.min(4, hgt, barW / 2);
                    s('path', {
                        d: 'M' + x + ',' + yBottom + 'V' + (yTop + r) + 'Q' + x + ',' + yTop + ' ' + (x + r) + ',' + yTop +
                            'H' + (x + barW - r) + 'Q' + (x + barW) + ',' + yTop + ' ' + (x + barW) + ',' + (yTop + r) + 'V' + yBottom + 'Z',
                        fill: 'var(--st-' + st + ')'
                    });
                } else {
                    s('rect', { x: x, y: yTop, width: barW, height: hgt, fill: 'var(--st-' + st + ')' });
                }
            });

            if (i % labelEvery === 0 || (data.unit === 'day' && i === n - 1 && n - 1 - i < labelEvery)) {
                var lbl = s('text', { x: cx, y: H - 6, 'text-anchor': 'middle', 'class': 'tick' });
                lbl.textContent = b.label;
            }
            // Einzige Wertbeschriftung: die höchste Säule
            if (i === maxIdx && b.total > 0) {
                var vl = s('text', { x: cx, y: y(b.total / 3600000) - 5, 'text-anchor': 'middle', 'class': 'tick' });
                vl.textContent = PZ.fmtDur(b.total);
            }
        });

        // Grundlinie
        s('line', { x1: m.left, x2: W - m.right, y1: m.top + ph + 0.5, y2: m.top + ph + 0.5, 'class': 'axis' });

        // Trefferflächen für Tooltip (ganze Spalte, größer als die Säule)
        data.buckets.forEach(function (b, i) {
            var hit = s('rect', { x: m.left + band * i, y: m.top, width: band, height: ph, 'class': 'hit', tabindex: b.total > 0 ? '0' : '-1' });
            hit.setAttribute('aria-label', b.title + ': ' + PZ.fmtDur(b.total) + ' h');
            var show = function () {
                hl.setAttribute('x', m.left + band * i);
                hl.classList.add('on');
                showTip(i, (m.left + band * i + band / 2) / W);
            };
            hit.addEventListener('pointerenter', show);
            hit.addEventListener('pointerdown', show);
            hit.addEventListener('focus', show);
            var hide = function () { hl.classList.remove('on'); hideTip(); };
            hit.addEventListener('pointerleave', hide);
            hit.addEventListener('blur', hide);
        });

        area.appendChild(svg);
    }

    function showTip(i, fx) {
        var b = chartData && chartData.buckets[i];
        var tip = $('chartTip');
        if (!b || !b.total) { tip.hidden = true; return; }
        tip.textContent = '';
        tip.appendChild(el('strong', null, b.title));
        PZ.STATUSES.forEach(function (st) {
            if (b.byStatus[st] <= 0) return;
            var row = el('div', 'row');
            var name = el('span');
            name.appendChild(swatch(st));
            name.appendChild(document.createTextNode(PZ.STATUS_SHORT[st]));
            row.appendChild(name);
            row.appendChild(el('span', 'num', PZ.fmtDur(b.byStatus[st]) + ' h'));
            tip.appendChild(row);
        });
        var total = el('div', 'row');
        total.appendChild(el('span', null, 'Zusammen'));
        total.appendChild(el('span', 'num', PZ.fmtDur(b.total) + ' h'));
        total.style.fontWeight = '700';
        total.style.marginTop = '3px';
        tip.appendChild(total);
        tip.hidden = false;
        var fig = $('chartFigure');
        var area = $('chart');
        var left = area.offsetLeft + fx * area.clientWidth - tip.offsetWidth / 2;
        left = Math.max(0, Math.min(fig.clientWidth - tip.offsetWidth, left));
        tip.style.left = left + 'px';
        tip.style.top = Math.max(0, area.offsetTop - tip.offsetHeight + 10) + 'px';
    }

    function hideTip() {
        $('chartTip').hidden = true;
    }

    function renderChartTable(data, present) {
        var table = $('chartTable');
        table.textContent = '';
        var head = table.createTHead().insertRow();
        head.appendChild(el('th', null, data.unit === 'day' ? 'Tag' : data.unit === 'month' ? 'Monat' : 'Jahr'));
        present.forEach(function (st) { head.appendChild(el('th', 'num', PZ.STATUS_SHORT[st])); });
        head.appendChild(el('th', 'num', 'Zusammen'));
        var body = table.createTBody();
        var rows = data.buckets.filter(function (b) { return b.total > 0; });
        if (!rows.length) {
            var td = body.insertRow().insertCell();
            td.colSpan = present.length + 2;
            td.className = 'empty';
            td.textContent = 'Keine Zeiten.';
            return;
        }
        rows.forEach(function (b) {
            var tr = body.insertRow();
            tr.appendChild(el('td', null, b.title));
            present.forEach(function (st) { tr.appendChild(el('td', 'num', b.byStatus[st] ? PZ.fmtDur(b.byStatus[st]) : '–')); });
            tr.appendChild(el('td', 'num', PZ.fmtDur(b.total)));
        });
    }

    /* ---------- Sammel-Aktionen ---------- */

    function renderBulk(entries, now) {
        var offen = entries.filter(function (e) { return e.status === 'offen'; });
        var vorgesehen = entries.filter(function (e) { return e.status === 'vorgesehen'; });
        $('bulkPlan').disabled = !offen.length;
        $('bulkBill').disabled = !vorgesehen.length;
        $('bulkPlan').textContent = 'Offene (' + offen.length + ') → für Rechnung vorgesehen';
        $('bulkBill').textContent = 'Vorgesehene (' + vorgesehen.length + ') → abgerechnet …';
        $('bulk').hidden = !offen.length && !vorgesehen.length;
    }

    function snapshotStatus(list) {
        return list.map(function (e) {
            return { id: e.id, status: e.status, rechnung: e.rechnung, verlauf: clone(e.verlauf), updated: e.updated };
        });
    }

    function restoreStatus(snap) {
        snap.forEach(function (s) {
            var idx = findIndex(s.id);
            if (idx === -1) return;
            var e = state.entries[idx];
            e.status = s.status;
            e.rechnung = s.rechnung;
            e.verlauf = s.verlauf;
            e.updated = PZ.now();
        });
        commit();
    }

    function bulkPlan() {
        var list = visibleEntries(lview).filter(function (e) { return e.status === 'offen'; });
        if (!list.length) return;
        var snap = snapshotStatus(list);
        var t = PZ.now();
        list.forEach(function (e) { PZ.setStatus(e, 'vorgesehen', '', t); });
        commit();
        toast(list.length + (list.length === 1 ? ' Eintrag' : ' Einträge') + ' für die Rechnung vorgesehen.', 'Rückgängig', function () { restoreStatus(snap); });
    }

    function bulkBillOpen() {
        var list = visibleEntries(lview).filter(function (e) { return e.status === 'vorgesehen'; });
        if (!list.length) return;
        var now = PZ.now();
        var ms = 0, kunden = {};
        list.forEach(function (e) { ms += PZ.netMs(e, now); kunden[PZ.label(e)] = true; });
        var names = Object.keys(kunden);
        bulkPending = list.map(function (e) { return e.id; });
        var text = list.length + (list.length === 1 ? ' Eintrag' : ' Einträge') + ' mit zusammen ' + PZ.fmtDur(ms) + ' h (' + PZ.fmtHours(ms) + ' h) ' +
            (names.length === 1 ? 'für ' + names[0] : 'für ' + names.length + ' verschiedene Kunden – zum Abrechnen einzelner Kunden die Liste unter „Kunde / Projekt“ filtern') +
            '. Danach sind sie erledigt und erscheinen nur noch, wenn beim Status „Abgerechnet“ angeklickt ist.';
        $('billText').textContent = text;
        $('billNumber').value = '';
        $('billDialog').showModal();
        $('billNumber').focus();
    }

    function bulkBillSave(ev) {
        ev.preventDefault();
        var ids = bulkPending || [];
        var list = ids.map(function (id) { return state.entries[findIndex(id)]; }).filter(Boolean);
        var snap = snapshotStatus(list);
        var t = PZ.now();
        var nr = $('billNumber').value;
        list.forEach(function (e) { PZ.setStatus(e, 'abgerechnet', nr, t); });
        bulkPending = null;
        $('billDialog').close();
        commit();
        toast(list.length + (list.length === 1 ? ' Eintrag' : ' Einträge') + ' als abgerechnet markiert.', 'Rückgängig', function () { restoreStatus(snap); });
    }

    /* ---------- Eintragsliste ---------- */

    function renderList(entries, now) {
        var box = $('entryList');
        box.textContent = '';
        if (!entries.length) {
            var msg = lview.query.trim()
                ? 'Keine Einträge zur Suche „' + lview.query.trim() + '“ in diesem Zeitraum.'
                : !lview.statusFilter.length
                    ? 'Kein Status ausgewählt – oben bei „Status“ mindestens einen anklicken.'
                    : lview.statusFilter.indexOf('abgerechnet') === -1 && state.entries.length
                        ? 'Keine Einträge mit diesem Status im Zeitraum. Abgerechnetes erscheint, wenn „Abgerechnet“ angeklickt ist.'
                        : 'Keine Einträge im gewählten Zeitraum.';
            box.appendChild(el('p', 'list-empty', msg));
            return;
        }
        var shown = entries.slice(0, lview.listLimit);
        var groups = [];
        var byDay = {};
        shown.forEach(function (e) {
            var k = PZ.dayKey(PZ.ms(e.start));
            if (!byDay[k]) { byDay[k] = { key: k, ms: PZ.ms(e.start), items: [], sum: 0 }; groups.push(byDay[k]); }
            byDay[k].items.push(e);
            byDay[k].sum += PZ.netMs(e, now);
        });
        groups.forEach(function (g) {
            var day = el('div', 'day');
            var head = el('div', 'day-head');
            head.appendChild(el('span', null, PZ.fmtDate(g.ms)));
            head.appendChild(el('span', 'num', PZ.fmtDur(g.sum) + ' h'));
            day.appendChild(head);
            g.items.forEach(function (e) { day.appendChild(entryRow(e, now)); });
            box.appendChild(day);
        });
        if (entries.length > shown.length) {
            var more = el('button', 'btn btn-ghost btn-small', 'Weitere ' + Math.min(200, entries.length - shown.length) + ' anzeigen');
            more.type = 'button';
            more.style.marginTop = '12px';
            more.addEventListener('click', function () { lview.listLimit += 200; renderEntries(); });
            box.appendChild(more);
        }
    }

    function entryRow(e, now) {
        var s = PZ.ms(e.start);
        var running = !e.end;
        var row = el('button', 'entry' + (running ? ' is-running' : ''));
        row.type = 'button';
        var endText = running ? 'läuft' : PZ.fmtTime(PZ.ms(e.end));
        if (!running && PZ.dayKey(PZ.ms(e.end)) !== PZ.dayKey(s)) endText += ' (+' + Math.round((new Date(PZ.dayKey(PZ.ms(e.end))) - new Date(PZ.dayKey(s))) / 86400000) + ')';
        row.appendChild(el('span', 'entry-time', PZ.fmtTime(s) + '–' + endText));

        var main = el('span', 'entry-main');
        main.appendChild(el('span', 'entry-title', PZ.label(e)));
        var meta = el('span', 'entry-meta');
        if (running) meta.appendChild(el('span', 'badge badge-live', PZ.openPause(e) ? '⏸ Pause' : '● läuft'));
        var badge = el('span', 'badge');
        badge.appendChild(swatch(e.status));
        badge.appendChild(document.createTextNode(PZ.STATUS_SHORT[e.status] + (e.rechnung ? ' · ' + e.rechnung : '')));
        meta.appendChild(badge);
        if (e.ort) meta.appendChild(el('span', null, '📍 ' + e.ort));
        if (e.pausen.length) meta.appendChild(el('span', null, 'Pause ' + PZ.fmtDur(PZ.pauseMs(e, now))));
        main.appendChild(meta);
        if (e.details) main.appendChild(el('span', 'entry-details', e.details));
        row.appendChild(main);

        var dur = el('span', 'entry-dur', PZ.fmtDur(PZ.netMs(e, now)));
        if (running) dur.setAttribute('data-live-dur', '');
        row.appendChild(dur);
        row.setAttribute('aria-label', PZ.label(e) + ', ' + PZ.fmtDate(s) + ' ' + PZ.fmtTime(s) + ' bis ' + endText + ', ' + PZ.fmtDur(PZ.netMs(e, now)) + ' Stunden, ' + PZ.STATUS_LABEL[e.status] + '. Bearbeiten');
        row.addEventListener('click', function () { openDialog(e.id); });
        return row;
    }

    /* =====================================================================
     * Dialog: Eintrag bearbeiten / nachtragen
     * ===================================================================== */

    function roundTo(ms, minutes) {
        var step = minutes * 60000;
        return Math.round(ms / step) * step;
    }

    function openDialog(id) {
        editingId = id;
        var e = id ? state.entries[findIndex(id)] : null;
        if (id && !e) return;
        var running = e && !e.end;
        $('dialogTitle').textContent = e ? 'Eintrag bearbeiten' : 'Eintrag nachtragen';
        var now = PZ.now();
        var src = e || {
            kunde: state.next.kunde, ort: state.next.ort, status: state.next.status, details: '', rechnung: '',
            start: PZ.iso(roundTo(now, 15) - 3600000), end: PZ.iso(roundTo(now, 15)), pausen: [], verlauf: []
        };
        $('dKunde').value = src.kunde;
        $('dOrt').value = src.ort;
        $('dDetails').value = src.details;
        $('dRechnung').value = src.rechnung || '';
        setSeg($('dStatus'), src.status);
        $('dStart').value = PZ.toLocalInput(PZ.ms(src.start));
        $('dEnd').value = src.end ? PZ.toLocalInput(PZ.ms(src.end)) : '';
        $('dEndOpt').textContent = running ? '– leer lassen, solange die Uhr läuft' : '';
        $('dPauses').textContent = '';
        src.pausen.forEach(function (p) {
            addPauseRow(PZ.fmtTime(PZ.ms(p.start)), p.end ? PZ.fmtTime(PZ.ms(p.end)) : '');
        });
        $('dDelete').hidden = !e;
        $('dError').textContent = '';
        renderHistory(e);
        updateRechnungField();
        updateDialogNet();
        $('entryDialog').showModal();
        $('dialogTitle').focus();
    }

    function renderHistory(e) {
        var box = $('dHistory');
        box.textContent = '';
        if (!e || !e.verlauf.length) return;
        box.appendChild(el('div', null, 'Verlauf'));
        var ol = el('ol');
        e.verlauf.forEach(function (v) {
            var li = el('li');
            var at = PZ.ms(v.at);
            li.appendChild(document.createTextNode(PZ.fmtDate(at) + ' ' + PZ.fmtTime(at) + ' · '));
            li.appendChild(swatch(v.status));
            li.appendChild(document.createTextNode(PZ.STATUS_LABEL[v.status] + (v.rechnung ? ' (' + v.rechnung + ')' : '')));
            ol.appendChild(li);
        });
        box.appendChild(ol);
    }

    function updateRechnungField() {
        $('dRechnungField').hidden = segValue($('dStatus')) !== 'abgerechnet';
    }

    function addPauseRow(from, to) {
        var row = el('div', 'pause-row');
        var a = el('input');
        a.type = 'time';
        a.value = from || '';
        a.setAttribute('aria-label', 'Pause von');
        var b = el('input');
        b.type = 'time';
        b.value = to || '';
        b.setAttribute('aria-label', 'Pause bis');
        var del = el('button', 'icon-btn', '✕');
        del.type = 'button';
        del.setAttribute('aria-label', 'Pause entfernen');
        del.addEventListener('click', function () { row.remove(); updateDialogNet(); });
        row.appendChild(wrapField(a));
        row.appendChild(el('span', null, 'bis'));
        row.appendChild(wrapField(b));
        row.appendChild(del);
        $('dPauses').appendChild(row);
        return a;
    }

    function wrapField(input) {
        var f = el('div', 'field');
        f.appendChild(input);
        return f;
    }

    /** "HH:MM" → Zeitpunkt am Tag von baseMs, frühestens ab notBefore (sonst Folgetag). */
    function timeAfter(hhmm, baseMs, notBefore) {
        var m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
        if (!m) return NaN;
        var d = new Date(baseMs);
        d.setHours(+m[1], +m[2], 0, 0);
        var guard = 0;
        while (d.getTime() < notBefore && guard++ < 7) d.setDate(d.getDate() + 1);
        return d.getTime();
    }

    function parseDialog() {
        var now = PZ.now();
        var running = PZ.running(state);
        var isRunning = !!(editingId && running && running.id === editingId);
        var original = editingId ? state.entries[findIndex(editingId)] : null;
        var startVal = $('dStart').value;
        var start = PZ.fromLocalInput(startVal);
        // Unveränderte Minute: Sekunden des Originals behalten
        if (original && startVal === PZ.toLocalInput(PZ.ms(original.start))) start = PZ.ms(original.start);
        if (!isFinite(start)) return { error: 'Bitte Beginn (Tag und Uhrzeit) eintragen.' };
        var endVal = $('dEnd').value;
        var end = endVal ? PZ.fromLocalInput(endVal) : null;
        if (original && original.end && endVal === PZ.toLocalInput(PZ.ms(original.end))) end = PZ.ms(original.end);
        if (end === null && !isRunning) return { error: 'Bitte Ende (Tag und Uhrzeit) eintragen.' };
        if (end !== null && !isFinite(end)) return { error: 'Das Ende ist ungültig.' };
        if (end !== null && end <= start) return { error: 'Das Ende muss nach dem Beginn liegen.' };
        if (end === null && start > now) return { error: 'Der Beginn liegt in der Zukunft.' };
        var limit = end === null ? now : end;

        var rows = Array.prototype.slice.call($('dPauses').querySelectorAll('.pause-row'));
        var pausen = [];
        for (var i = 0; i < rows.length; i++) {
            var inputs = rows[i].querySelectorAll('input');
            var fromV = inputs[0].value, toV = inputs[1].value;
            if (!fromV && !toV) continue;
            if (!fromV) return { error: 'Bei einer Pause fehlt der Beginn.' };
            var ps = timeAfter(fromV, start, start);
            var pe = toV ? timeAfter(toV, ps, ps) : null;
            if (pe === null && !(isRunning && end === null && i === rows.length - 1)) {
                return { error: 'Bei einer Pause fehlt das Ende (offen bleiben darf nur die letzte Pause, solange die Uhr läuft).' };
            }
            if (pe !== null && pe === ps) continue;   // Pause ohne Dauer: weglassen
            if (ps > limit || (pe !== null && pe > limit)) return { error: 'Eine Pause liegt nach dem Ende des Eintrags.' };
            pausen.push({ start: ps, end: pe });
        }
        pausen.sort(function (a, b) { return a.start - b.start; });
        for (var j = 1; j < pausen.length; j++) {
            if (pausen[j - 1].end === null || pausen[j].start < pausen[j - 1].end) return { error: 'Pausen überschneiden sich.' };
        }
        var pauseSum = 0;
        pausen.forEach(function (p) { pauseSum += (p.end === null ? now : p.end) - p.start; });
        return {
            data: {
                start: start,
                end: end,
                pausen: pausen,
                net: Math.max(0, limit - start - pauseSum),
                isRunning: isRunning
            }
        };
    }

    function updateDialogNet() {
        var res = parseDialog();
        $('dNet').textContent = res.error ? '' : 'Arbeitszeit ohne Pausen: ' + PZ.fmtDur(res.data.net) + ' h (' + PZ.fmtHours(res.data.net) + ' h)';
        if (!res.error) $('dError').textContent = '';
    }

    function saveDialog(ev) {
        ev.preventDefault();
        var res = parseDialog();
        if (res.error) { $('dError').textContent = res.error; return; }
        var d = res.data;
        var now = PZ.now();
        var status = segValue($('dStatus')) || 'offen';
        var entry;
        if (editingId) {
            entry = state.entries[findIndex(editingId)];
            if (!entry) { $('entryDialog').close(); return; }
        } else {
            entry = { id: PZ.newId(), status: status, rechnung: '', verlauf: [{ status: status, at: PZ.iso(now) }] };
            state.entries.push(entry);
        }
        entry.kunde = $('dKunde').value.trim();
        entry.ort = $('dOrt').value.trim();
        entry.details = $('dDetails').value;
        entry.start = PZ.iso(d.start);
        entry.end = d.end === null ? null : PZ.iso(d.end);
        entry.pausen = d.pausen.map(function (p) { return { start: PZ.iso(p.start), end: p.end === null ? null : PZ.iso(p.end) }; });
        PZ.setStatus(entry, status, $('dRechnung').value, now);
        entry.updated = now;
        if (d.isRunning && entry.end) {
            state.next = { kunde: entry.kunde, ort: entry.ort, status: entry.status === 'abgerechnet' ? 'offen' : entry.status, details: '' };
        }
        $('entryDialog').close();
        commit();
        toast(editingId ? 'Gespeichert.' : 'Eintrag nachgetragen.');
    }

    function deleteFromDialog() {
        var idx = findIndex(editingId);
        if (idx === -1) return;
        var removed = state.entries.splice(idx, 1)[0];
        $('entryDialog').close();
        commit();
        toast('Eintrag gelöscht.', 'Rückgängig', function () {
            if (!removed.end && PZ.running(state)) { toast('Es läuft schon eine andere Uhr – Wiederherstellen nicht möglich.'); return; }
            state.entries.push(removed);
            commit();
        });
    }

    /* =====================================================================
     * Export / Import
     * ===================================================================== */

    function download(name, text, type) {
        var blob = new Blob([text], { type: type });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }

    function slug(s) {
        return s.toLowerCase().replace(/[äöüß]/g, function (c) { return { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss' }[c]; })
            .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    }

    function exportCsv() {
        var entries = visibleEntries(lview);
        if (!entries.length) { toast('Keine Einträge in der Liste „Einträge“.'); return; }
        var d = new Date(lview.anchor);
        var period = lview.mode === 'month' ? d.getFullYear() + '-' + PZ.pad(d.getMonth() + 1) : lview.mode === 'year' ? String(d.getFullYear()) : 'alle';
        var name = 'projektzeit-' + period + (lview.kunde ? '-' + slug(lview.kunde) : '') + (lview.statusFilter.length < PZ.STATUSES.length ? '-' + lview.statusFilter.join('-') : '') + '.csv';
        download(name, PZ.exportCsv(entries, PZ.now()), 'text/csv;charset=utf-8');
    }

    function exportJson() {
        download('projektzeit-sicherung-' + PZ.dayKey(PZ.now()) + '.json', PZ.exportJson(state), 'application/json');
    }

    function importFile(file) {
        var reader = new FileReader();
        reader.onload = function () {
            try {
                var res = PZ.importJson(state, String(reader.result));
                commit();
                var parts = [res.added + ' neu', res.updated + ' aktualisiert'];
                if (res.skipped) parts.push(res.skipped + ' übersprungen');
                toast('Import: ' + parts.join(', ') + '.');
            } catch (err) {
                toast(err.message || 'Import fehlgeschlagen.');
            }
        };
        reader.onerror = function () { toast('Die Datei ließ sich nicht lesen.'); };
        reader.readAsText(file);
    }

    /* =====================================================================
     * Benachrichtigung (über sw.js)
     * ===================================================================== */

    function notifySupported() {
        return 'Notification' in window && 'serviceWorker' in navigator && window.isSecureContext;
    }

    function renderNotifyHint() {
        var hint = $('notifyHint');
        var box = $('sNotify');
        box.checked = state.settings.notify && notifySupported() && Notification.permission === 'granted';
        if (!notifySupported()) {
            hint.textContent = window.isSecureContext
                ? 'Dieser Browser kann keine Benachrichtigungen. Auf dem iPhone geht es nur, wenn Projektzeit zum Home-Bildschirm hinzugefügt und von dort geöffnet wurde.'
                : 'Benachrichtigungen gehen nur über https (also auf der veröffentlichten Seite), nicht beim lokalen Öffnen.';
            box.disabled = true;
        } else if (Notification.permission === 'denied') {
            hint.textContent = 'Benachrichtigungen sind für diese Seite blockiert – in den Website-Einstellungen des Browsers erlauben.';
            box.disabled = false;
        } else {
            hint.textContent = state.settings.notify
                ? 'Bleibt stehen, solange die Uhr läuft – auch wenn die Seite zu ist. Die Knöpfe darin wirken sofort; die Zeit wird beim nächsten Öffnen übernommen.'
                : '';
            box.disabled = false;
        }
    }

    function enableNotify() {
        if (!notifySupported()) { renderNotifyHint(); return; }
        Notification.requestPermission().then(function (perm) {
            state.settings.notify = perm === 'granted';
            persist();
            renderNotifyHint();
            lastNotifyKey = '';
            updateNotification();
            if (perm === 'granted' && !PZ.running(state)) toast('Eingeschaltet – die Benachrichtigung erscheint, sobald die Uhr läuft.');
        });
    }

    function closeNotification() {
        lastNotifyKey = '';
        if (!swReg || !swReg.getNotifications) return;
        swReg.getNotifications({ tag: NOTIFY_TAG }).then(function (list) {
            list.forEach(function (n) { n.close(); });
        }).catch(function () { /* egal */ });
    }

    /** Inhalt wie showFromData() in sw.js – dort für die Knöpfe in der Benachrichtigung. */
    function updateNotification() {
        if (!swReg) return;
        var r = PZ.running(state);
        if (!r || !state.settings.notify || !notifySupported() || Notification.permission !== 'granted') {
            closeNotification();
            return;
        }
        var data = PZ.notificationData(r, PZ.now());
        var title, body, actions;
        if (data.pausedSince) {
            title = '⏸ Pause – ' + data.label;
            body = 'Pause seit ' + PZ.fmtTime(data.pausedSince) + ' · bisher ' + PZ.fmtDur(data.netBeforePause) + ' h' + (data.ort ? ' · ' + data.ort : '');
            actions = [{ action: 'resume', title: '▶ Weiter' }, { action: 'stop', title: '■ Stopp' }];
        } else {
            title = '⏱ Läuft – ' + data.label;
            body = 'Seit ' + PZ.fmtTime(data.start) + (data.ort ? ' · ' + data.ort : '') + ' – tippen zum Öffnen';
            actions = [{ action: 'pause', title: '⏸ Pause' }, { action: 'stop', title: '■ Stopp' }];
        }
        var key = title + '|' + body;
        if (key === lastNotifyKey) return;
        lastNotifyKey = key;
        swReg.showNotification(title, {
            tag: NOTIFY_TAG,
            body: body,
            icon: 'icons/icon-192.png',
            badge: 'icons/icon-192.png',
            requireInteraction: true,
            silent: true,
            renotify: false,
            timestamp: data.start,
            actions: actions,
            data: data
        }).catch(function () { lastNotifyKey = ''; });
    }

    /** Befehle aus der Benachrichtigung übernehmen (siehe sw.js). */
    function drainCommands() {
        return PZ.takeCommands().then(function (cmds) {
            if (!cmds.length) return;
            state = PZ.load();
            if (PZ.applyCommands(state, cmds)) {
                lastNotifyKey = '';
                commit();
                var last = cmds[cmds.length - 1].action;
                toast(last === 'stop' ? 'Über die Benachrichtigung gestoppt.' : last === 'pause' ? 'Über die Benachrichtigung pausiert.' : 'Über die Benachrichtigung fortgesetzt.');
            } else {
                renderAll();
            }
        });
    }

    function registerServiceWorker() {
        if (!('serviceWorker' in navigator) || !window.isSecureContext || location.protocol === 'file:') return;
        navigator.serviceWorker.register('sw.js').catch(function () { /* z. B. lokal ohne Server */ });
        navigator.serviceWorker.ready.then(function (reg) {
            swReg = reg;
            renderNotifyHint();
            lastNotifyKey = '';
            updateNotification();
        });
        navigator.serviceWorker.addEventListener('message', function (ev) {
            if (ev.data && ev.data.type === 'projektzeit-befehl') drainCommands();
        });
    }

    /* =====================================================================
     * Start-Parameter (Homescreen, Shortcuts, Startlink)
     * ===================================================================== */

    function handleUrlActions() {
        var q = new URLSearchParams(location.search);
        var acted = q.has('start') || q.has('pause') || q.has('weiter') || q.has('stopp');
        if (!acted) return;
        var now = PZ.now();
        var r = PZ.running(state);
        if (q.has('start')) {
            if (q.get('quelle') === 'app' && !state.settings.autostart) {
                // Autostart ausgeschaltet: nur öffnen
            } else if (!r) {
                var fields = {};
                if (q.get('kunde') !== null) fields.kunde = q.get('kunde');
                if (q.get('ort') !== null) fields.ort = q.get('ort');
                var st = q.get('status') || (q.get('intern') === '1' ? 'intern' : null);
                if (st === 'offen' || st === 'vorgesehen' || st === 'intern') fields.status = st;
                var e = PZ.start(state, now, fields);
                if (e) {
                    ['kunde', 'ort', 'status'].forEach(function (k) { if (fields[k] !== undefined) state.next[k] = fields[k]; });
                    commit();
                    toast('Uhr gestartet – ' + PZ.label(e) + '.', 'Rückgängig', function () {
                        var idx = findIndex(e.id);
                        if (idx !== -1 && !state.entries[idx].end) { state.entries.splice(idx, 1); commit(); }
                    });
                }
            } else if (PZ.openPause(r)) {
                PZ.resume(state, now);
                commit();
                toast('Pause beendet – die Uhr läuft weiter.');
            } else {
                toast('Die Uhr läuft bereits.');
            }
        } else if (q.has('pause')) {
            if (PZ.pause(state, now)) { commit(); toast('Pause.'); }
        } else if (q.has('weiter')) {
            if (PZ.resume(state, now)) { commit(); toast('Weiter geht’s.'); }
        } else if (q.has('stopp')) {
            if (r) stopClock();
        }
        history.replaceState(null, '', location.pathname + location.hash);
    }

    function renderStartLink() {
        var t = target();
        var base = location.href.split('#')[0].split('?')[0];
        var params = ['start'];
        if (t.kunde) params.push('kunde=' + encodeURIComponent(t.kunde));
        if (t.ort) params.push('ort=' + encodeURIComponent(t.ort));
        if (t.status && t.status !== 'offen' && t.status !== 'abgerechnet') params.push('status=' + t.status);
        $('startLink').value = base + '?' + params.join('&');
    }

    /* =====================================================================
     * Alles zeichnen, Ereignisse
     * ===================================================================== */

    function renderAll() {
        renderTimer();
        renderOverview();
        renderStartLink();
        $('sAutostart').checked = state.settings.autostart;
        renderNotifyHint();
    }

    /* ---------- Einklappbare Kacheln ---------- */

    var UI_KEY = 'projektzeit-ui';
    var ui = (function () {
        try {
            var u = JSON.parse(localStorage.getItem(UI_KEY));
            if (u && typeof u === 'object') { u.collapsed = u.collapsed || {}; return u; }
        } catch (e) { /* leer starten */ }
        return { collapsed: {} };
    })();

    function applyCollapse(btn) {
        var name = btn.dataset.panel;
        var collapsed = !!ui.collapsed[name];
        btn.setAttribute('aria-expanded', String(!collapsed));
        $(btn.getAttribute('aria-controls')).hidden = collapsed;
        btn.closest('.panel').classList.toggle('is-collapsed', collapsed);
    }

    /* ---------- Filter merken (ebenfalls in "projektzeit-ui") ----------
     * Gespeichert werden Zeitraum-Art, Status, Kunde und die Suche – nicht der
     * angezeigte Monat/das Jahr: Die Seite öffnet immer beim aktuellen Zeitraum. */

    var FILTER_FIELDS = ['mode', 'statusFilter', 'kunde', 'query'];

    function saveFilters() {
        function pick(v) {
            var o = {};
            FILTER_FIELDS.forEach(function (k) { if (k in v) o[k] = v[k]; });
            return o;
        }
        ui.filters = { overview: pick(view), list: pick(lview) };
        try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* dann nur bis zum Neuladen */ }
    }

    function restoreFilters() {
        var saved = ui.filters || {};
        [[view, saved.overview], [lview, saved.list]].forEach(function (pair) {
            var v = pair[0], s = pair[1];
            if (!s || typeof s !== 'object') return;
            if (['month', 'year', 'all'].indexOf(s.mode) !== -1) v.mode = s.mode;
            if (s.statusFilter != null) v.statusFilter = PZ.normStatusFilter(s.statusFilter);
            if (typeof s.kunde === 'string') v.kunde = s.kunde;
            if ('query' in v && typeof s.query === 'string') v.query = s.query;
        });
    }

    function initCollapse() {
        Array.prototype.forEach.call(document.querySelectorAll('.collapse-toggle'), function (btn) {
            applyCollapse(btn);
            btn.addEventListener('click', function () {
                var name = btn.dataset.panel;
                ui.collapsed[name] = !ui.collapsed[name];
                try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch (e) { /* dann nur bis zum Neuladen */ }
                applyCollapse(btn);
                // Diagramm braucht die echte Breite – war es zu, jetzt neu zeichnen
                if (name === 'overview' && !ui.collapsed[name]) renderChart(visibleEntries(), PZ.now());
            });
        });
    }

    function init() {
        initCollapse();
        restoreFilters();
        // Filter-Auswahl Status
        buildStatusChips($('statusFilter'));
        buildStatusChips($('listStatusFilter'));
        $('listSearch').value = lview.query;

        // Uhr
        $('btnStart').addEventListener('click', startClock);
        $('btnPause').addEventListener('click', function () { if (PZ.pause(state, PZ.now())) commit(); });
        $('btnResume').addEventListener('click', function () { if (PZ.resume(state, PZ.now())) commit(); });
        $('btnStop').addEventListener('click', stopClock);
        $('btnCancel').addEventListener('click', cancelClock);

        $('fKunde').addEventListener('input', function () { setField('kunde', this.value); });
        $('fKunde').addEventListener('change', function () { setField('kunde', this.value.trim()); this.value = this.value.trim(); });
        $('fOrt').addEventListener('input', function () { setField('ort', this.value); });
        $('fOrt').addEventListener('change', function () { setField('ort', this.value.trim()); this.value = this.value.trim(); });
        $('fDetails').addEventListener('input', function () { setField('details', this.value); });
        wireSeg($('fStatus'), setTimerStatus);

        // Beginn ändern: Beim Tippen feuert "change" schon bei Zwischenständen –
        // erst kurz warten bzw. beim Verlassen des Felds übernehmen.
        var startInputTimer = null;
        function applyStartInput() {
            clearTimeout(startInputTimer);
            startInputTimer = null;
            var r = PZ.running(state);
            var v = $('fStart').value;
            if (!r || v === PZ.toLocalInput(PZ.ms(r.start))) return;
            setRunningStart(PZ.fromLocalInput(v));
        }
        $('fStart').addEventListener('change', function () {
            clearTimeout(startInputTimer);
            startInputTimer = setTimeout(applyStartInput, 900);
        });
        $('fStart').addEventListener('blur', function () { if (startInputTimer) applyStartInput(); });
        Array.prototype.forEach.call(document.querySelectorAll('[data-shift]'), function (b) {
            b.addEventListener('click', function () {
                var r = PZ.running(state);
                if (r) setRunningStart(PZ.ms(r.start) - Number(b.dataset.shift) * 60000);
            });
        });
        $('btnReset').addEventListener('click', resetFields);

        // Übersicht
        /** Zeitraum-Knöpfe, ◀ ▶ und Filter für einen der beiden Filter verdrahten. */
        function wireFilter(v, ids, render) {
            Array.prototype.forEach.call(document.querySelectorAll(ids.tabs), function (b) {
                b.addEventListener('click', function () {
                    v.mode = b.dataset.mode || b.dataset.listMode;
                    v.listLimit = 200;
                    render();
                });
            });
            function shift(dir) {
                var d = new Date(v.anchor);
                v.anchor = v.mode === 'month' ? new Date(d.getFullYear(), d.getMonth() + dir, 1).getTime() : new Date(d.getFullYear() + dir, 0, 1).getTime();
                v.listLimit = 200;
                render();
            }
            $(ids.prev).addEventListener('click', function () { shift(-1); });
            $(ids.next).addEventListener('click', function () { shift(1); });
            $(ids.label).title = 'Doppelklick: zurück zu heute';
            $(ids.label).addEventListener('dblclick', function () { v.anchor = Date.now(); render(); });
            $(ids.status).addEventListener('click', function (ev) {
                var b = ev.target.closest('[data-status]');
                if (!b) return;
                var s = b.dataset.status;
                var on = v.statusFilter.indexOf(s) === -1;
                v.statusFilter = PZ.STATUSES.filter(function (x) { return x === s ? on : v.statusFilter.indexOf(x) !== -1; });
                v.listLimit = 200;
                render();
            });
            $(ids.kunde).addEventListener('change', function () { v.kunde = this.value; v.listLimit = 200; render(); });
        }
        wireFilter(view, { tabs: '.tab[data-mode]', prev: 'prevPeriod', next: 'nextPeriod', label: 'periodLabel', status: 'statusFilter', kunde: 'kundeFilter' }, function () { saveFilters(); renderStats(); });
        wireFilter(lview, { tabs: '.tab[data-list-mode]', prev: 'listPrev', next: 'listNext', label: 'listPeriodLabel', status: 'listStatusFilter', kunde: 'listKundeFilter' }, function () { saveFilters(); renderEntries(); });
        var searchTimer = null;
        $('listSearch').addEventListener('input', function () {
            var value = this.value;
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () { lview.query = value; lview.listLimit = 200; saveFilters(); renderEntries(); }, 200);
        });
        $('btnCsvList').addEventListener('click', exportCsv);
        $('chart').addEventListener('pointerleave', hideTip);

        $('bulkPlan').addEventListener('click', bulkPlan);
        $('bulkBill').addEventListener('click', bulkBillOpen);
        $('billForm').addEventListener('submit', bulkBillSave);
        $('billCancel').addEventListener('click', function () { bulkPending = null; $('billDialog').close(); });

        // Einträge
        $('btnAdd').addEventListener('click', function () { openDialog(null); });
        $('entryForm').addEventListener('submit', saveDialog);
        $('entryForm').addEventListener('input', updateDialogNet);
        $('dCancel').addEventListener('click', function () { $('entryDialog').close(); });
        $('dDelete').addEventListener('click', deleteFromDialog);
        $('dAddPause').addEventListener('click', function () { addPauseRow('', '').focus(); updateDialogNet(); });
        wireSeg($('dStatus'), updateRechnungField);

        // Daten
        $('btnCsv').addEventListener('click', exportCsv);
        $('btnJson').addEventListener('click', exportJson);
        $('btnImport').addEventListener('click', function () { $('importFile').click(); });
        $('importFile').addEventListener('change', function () {
            if (this.files[0]) importFile(this.files[0]);
            this.value = '';
        });

        // Handy
        $('sAutostart').addEventListener('change', function () { state.settings.autostart = this.checked; persist(); });
        $('sNotify').addEventListener('change', function () {
            if (this.checked) {
                enableNotify();
            } else {
                state.settings.notify = false;
                persist();
                renderNotifyHint();
                closeNotification();
            }
        });
        $('btnCopyLink').addEventListener('click', function () {
            var input = $('startLink');
            var done = function () { toast('Startlink kopiert.'); };
            if (navigator.clipboard && window.isSecureContext) {
                navigator.clipboard.writeText(input.value).then(done, function () { input.select(); });
            } else {
                input.select();
                try { document.execCommand('copy'); done(); } catch (e) { /* markiert lassen */ }
            }
        });

        // Andere Tabs / zurück in die App
        window.addEventListener('storage', function (ev) {
            if (ev.key !== PZ.STORAGE_KEY) return;
            state = PZ.load();
            renderAll();
        });
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState !== 'visible') return;
            state = PZ.load();
            renderAll();
            drainCommands().then(function () { lastNotifyKey = ''; updateNotification(); });
        });
        var resizeTimer = null;
        window.addEventListener('resize', function () {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(function () { renderChart(visibleEntries(), PZ.now()); }, 150);
        });

        // Uhr ticken lassen
        var ticks = 0;
        setInterval(function () {
            updateClock();
            if (++ticks % 60 === 0 && PZ.running(state) && $('chartTip').hidden) renderOverview();
        }, 1000);

        renderAll();
        drainCommands().then(handleUrlActions, handleUrlActions);
        registerServiceWorker();
    }

    init();
})();
