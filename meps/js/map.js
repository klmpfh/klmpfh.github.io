/* Meps – Karte (Leaflet aus wohnung/vendor/, Kartenbild von OpenStreetMap).
 *
 * Die Orte werden auf eine Leinwand gezeichnet statt als einzelne Elemente, damit auch
 * Tausende flüssig bleiben. Für Tastatur und Screenreader gibt es dieselben Orte im
 * Adressbuch. Die Karte entsteht erst, wenn ihre Ansicht zum ersten Mal aufgeht (reveal);
 * die eigene Position gibt es auch ohne sie.
 */
'use strict';

const MAP = (() => {
    const TILES = 'https://tile.openstreetmap.de/{z}/{x}/{y}.png';
    const CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap-Mitwirkende</a> · Suche: <a href="https://photon.komoot.io/" target="_blank" rel="noopener">Photon</a>';
    const RADIUS = 9;

    let map = null, dots = null, extras = null, box = null;
    let shown = [];            // gerade gezeichnete Orte
    let openId = null;         // Ort, dessen Popup offen ist
    let popup = null, popupOpenBefore = false;
    let me = null;             // eigene Position: { at, accuracy, dot, ring }
    let watchId = null;        // laufende Ortung
    let fitLater = false;      // alle zeigen, sobald die Karte sichtbar ist
    let Dot = null;

    /** Kreis mit einem Tortenstück je Kategorie; ungefähre Position: gestrichelter Rand. */
    function defineDot() {
        Dot = L.CircleMarker.extend({
            _updatePath() {
                const r = this._renderer;
                if (!r._drawing || this._empty()) return;
                const ctx = r._ctx, c = this._point, R = this._radius, colors = this.options.colors, step = 2 * Math.PI / colors.length;
                ctx.save();
                ctx.beginPath();
                ctx.arc(c.x, c.y, R + 2, 0, 2 * Math.PI);
                ctx.fillStyle = '#fff';
                ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
                ctx.shadowBlur = 4;
                ctx.fill();
                ctx.shadowBlur = 0;
                colors.forEach((color, i) => {
                    ctx.beginPath();
                    if (colors.length > 1) ctx.moveTo(c.x, c.y);
                    ctx.arc(c.x, c.y, R, i * step - Math.PI / 2, (i + 1) * step - Math.PI / 2);
                    ctx.fillStyle = color;
                    ctx.fill();
                });
                if (this.options.rough) {
                    ctx.beginPath();
                    ctx.arc(c.x, c.y, R + 1, 0, 2 * Math.PI);
                    ctx.setLineDash([3, 3]);
                    ctx.lineWidth = 2;
                    ctx.strokeStyle = '#18181b';
                    ctx.stroke();
                }
                ctx.restore();
            }
        });
    }

    function init(canvas) {
        box = canvas;
        if (typeof L === 'undefined') {
            box.appendChild(el('p', 'map-failed', 'Die Karte lässt sich nicht laden.'));
            return;
        }
        defineDot();
        map = L.map(box, { zoomControl: false, renderer: L.canvas({ padding: 0.4, tolerance: 5 }) });
        map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
        L.control.zoom({ zoomInTitle: 'Näher heran', zoomOutTitle: 'Weiter weg' }).addTo(map);
        L.control.scale({ imperial: false }).addTo(map);
        const status = document.getElementById('mapStatus');
        const tiles = L.tileLayer(TILES, { maxZoom: 19, maxNativeZoom: 18, attribution: CREDIT }).addTo(map);
        tiles.on('tileerror', () => { status.textContent = 'Das Kartenbild lässt sich gerade nicht laden.'; });
        tiles.on('tileload', () => { status.textContent = ''; });
        extras = L.layerGroup().addTo(map);
        dots = L.layerGroup().addTo(map);
        if (ui.view) map.setView([ui.view[0], ui.view[1]], ui.view[2]);
        else if (!fit(store.points)) map.setView([51.2, 10.4], 6);

        map.on('moveend', () => {
            const c = map.getCenter().wrap();
            ui.view = [c.lat, c.lng, map.getZoom()];
            saveUi();
        });
        // Der erste Klick neben ein offenes Popup schließt es nur.
        map.on('preclick', () => { popupOpenBefore = !!popup && popup.isOpen(); });
        map.on('click', e => {
            const p = e.latlng.wrap(), at = makeAt(p.lat, p.lng);
            if (!popupOpenBefore) candidate({ at, title: '', address: '' });
        });
        map.on('popupclose', e => { if (e.popup === popup) { popup = null; openId = null; } });
        new ResizeObserver(() => { if (box.clientWidth) map.invalidateSize(); }).observe(box);
        drawMe(false);
    }

    /** Die Ansicht mit der Karte ist gerade sichtbar geworden. */
    function reveal(canvas) {
        if (!box) init(canvas);
        else if (map) map.invalidateSize({ pan: false });
        if (fitLater) { fitLater = false; fit(store.points); }
    }

    function fit(points) {
        const list = points.filter(p => p.at);
        if (!list.length) return false;
        if (!map || !box.clientWidth) { fitLater = true; return false; }
        map.fitBounds(L.latLngBounds(list.map(p => [p.at[0], p.at[1]])), { padding: [40, 40], maxZoom: 16 });
        return true;
    }

    /* ── Orte ── */

    function draw(points) {
        if (!map) return;
        shown = points.filter(p => p.at);
        dots.clearLayers();
        shown.forEach(p => {
            const m = new Dot([p.at[0], p.at[1]], { radius: RADIUS, colors: colorsOf(p), rough: p.at[2], bubblingMouseEvents: false });
            m.bindTooltip(() => el('span', null, titleOf(p)), { direction: 'top', offset: [0, -8] });
            m.on('click', () => openNear(p));
            dots.addLayer(m);
        });
        if (openId) {
            const p = findPoint(openId);
            if (p && p.at) open(p); else map.closePopup();
        }
    }

    /** Liegen mehrere Orte (fast) übereinander, erst auswählen lassen. */
    function openNear(p) {
        const c = map.latLngToContainerPoint([p.at[0], p.at[1]]);
        const list = shown.filter(x => map.latLngToContainerPoint([x.at[0], x.at[1]]).distanceTo(c) < RADIUS);
        if (list.length < 2) { open(p); return; }
        const body = el('div', 'map-popup'), ul = el('ul', 'map-choice');
        body.appendChild(el('p', 'map-title', list.length + ' Orte an dieser Stelle'));
        list.slice(0, 30).forEach(x => {
            const li = el('li'), b = el('button');
            b.type = 'button';
            b.append(dot(colorsOf(x), x.at[2]), el('span', null, titleOf(x)));
            b.addEventListener('click', () => open(x));
            li.appendChild(b);
            ul.appendChild(li);
        });
        body.appendChild(ul);
        if (list.length > 30) body.appendChild(el('p', 'muted', 'und ' + (list.length - 30) + ' weitere, zoom näher heran'));
        openId = null;
        show(p.at, body);
    }

    function show(at, body, offset) {
        popup = null;    // der Vorgänger schließt gleich und soll openId nicht löschen
        const next = L.popup({ maxWidth: Math.min(300, box.clientWidth - 70), minWidth: 180, maxHeight: Math.max(160, box.clientHeight - 90), offset: [0, offset || -4] })
            .setLatLng([at[0], at[1]]).setContent(body);
        next.openOn(map);
        popup = next;
    }

    function open(p) {
        if (!map || !p.at) return;
        if (openId === p.id && popup && popup.isOpen()) popup.setLatLng([p.at[0], p.at[1]]).setContent(pointBody(p));
        else show(p.at, pointBody(p));
        openId = p.id;
    }

    function pointBody(p) {
        const body = el('div', 'map-popup');
        body.appendChild(el('p', 'map-title', titleOf(p)));
        facts(body, p);
        const row = el('div', 'actions'), open = el('p', 'map-links');
        row.appendChild(button('Bearbeiten', 'primary', () => editPoint(p)));
        links(open, p);
        body.append(row, open);
        return body;
    }

    /** Adresse, Position, Kategorien und Beschreibung eines Orts, für Popup und Eintrag. */
    function facts(body, p) {
        const cats = shownCats(p);
        if (p.address && p.title) body.appendChild(el('p', null, p.address));
        if (p.at) body.appendChild(el('p', 'muted', GEO.format(p.at) + (me ? ' · ' + GEO.distance(GEO.meters(me.at, p.at)) + ' entfernt' : '')));
        if (cats.length) {
            const row = el('p', 'tags');
            cats.forEach(c => { const t = el('span', 'tag'); t.append(dot([COLORS[c.color]]), catLabel(c)); row.appendChild(t); });
            body.appendChild(row);
        }
        if (p.desc) {
            const d = el('p', 'map-desc');
            linkify(d, p.desc);
            body.appendChild(d);
        }
        if (!p.at) body.appendChild(el('p', 'warn', 'ohne Position'));
        else if (p.at[2]) body.appendChild(el('p', 'warn', 'Position nur ungefähr'));
    }

    /** Links zu Google Maps und OpenStreetMap; p: { title, address, at, cid }. */
    function links(target, p) {
        const at = p.at, name = [p.title, p.address].filter(Boolean).join(', ');
        // Stimmt die Position noch nicht, hilft bei Google nur der Ort selbst oder sein Name.
        const google = p.cid ? 'https://maps.google.com/?cid=' + p.cid
            : at && (!at[2] || !name) ? 'https://www.google.com/maps/search/?api=1&query=' + at[0] + ',' + at[1]
            : name ? 'https://www.google.com/maps/search/' + encodeURIComponent(name) + (at ? '/@' + at[0] + ',' + at[1] + ',15z' : '') : '';
        target.textContent = '';
        if (!google) return;
        target.append('Öffnen in ', link('Google Maps', google));
        if (at) target.append(' oder ', link('OpenStreetMap', 'https://www.openstreetmap.org/?mlat=' + at[0] + '&mlon=' + at[1] + '#map=18/' + at[0] + '/' + at[1]));
    }

    function link(text, href) {
        const a = el('a', null, text);
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return a;
    }

    /** Text mit anklickbaren Web-Adressen. */
    function linkify(target, text) {
        text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/).forEach((part, i) => target.append(i % 2 ? link(part, part) : part));
    }

    function focus(p) {
        if (!map || !p.at) return;
        map.setView([p.at[0], p.at[1]], Math.max(map.getZoom(), 16), { animate: false });
        open(p);
    }

    /* ── Fundstelle: noch nicht gespeichert ── */

    function candidate(c, zoom) {
        if (!map) { editPoint(null, c); return; }
        openId = null;
        extras.clearLayers();
        if (zoom) map.setView([c.at[0], c.at[1]], Math.max(map.getZoom(), 16), { animate: false });
        const body = el('div', 'map-popup'), row = el('div', 'actions');
        body.appendChild(el('p', 'map-title', c.title || c.address || 'Neuer Ort'));
        if (c.title && c.address) body.appendChild(el('p', null, c.address));
        body.appendChild(el('p', 'muted', GEO.format(c.at) + (c.at[2] ? ' (nur ungefähr)' : '')));
        row.appendChild(button('Ort hier anlegen', 'primary', () => { map.closePopup(); editPoint(null, c); }));
        body.appendChild(row);
        show(c.at, body, 6);
    }

    /* ── Kleine Karten: im Formular und beim geöffneten Ort ── */

    function smallMap(target, options) {
        const small = L.map(target, Object.assign({ zoomControl: false }, options));
        small.attributionControl.setPrefix(false);
        L.control.zoom({ zoomInTitle: 'Näher heran', zoomOutTitle: 'Weiter weg' }).addTo(small);
        L.tileLayer(TILES, { maxZoom: 19, maxNativeZoom: 18, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap-Mitwirkende</a>' }).addTo(small);
        return small;
    }

    function pinIcon(rough) {
        return L.divIcon({ className: 'pin' + (rough ? ' is-rough' : ''), html: '<span></span>', iconSize: [28, 34], iconAnchor: [14, 34] });
    }

    /** Karte zum Ansehen: Zoomen geht, Verschieben nicht, der Ort bleibt immer in der Mitte.
     *  Wischen scrollt deshalb wie sonst auch. Liefert die Funktion zum Aufräumen. */
    function view(target, at) {
        if (typeof L === 'undefined') { target.hidden = true; return () => {}; }
        const small = smallMap(target, { dragging: false, keyboard: false, boxZoom: false, scrollWheelZoom: 'center', doubleClickZoom: 'center', touchZoom: 'center' });
        small.setView([at[0], at[1]], at[2] ? 14 : 16, { animate: false });
        L.marker([at[0], at[1]], { interactive: false, keyboard: false, icon: pinIcon(at[2]) }).addTo(small);
        const sizes = new ResizeObserver(() => small.invalidateSize({ pan: false }).setView([at[0], at[1]], small.getZoom(), { animate: false }));
        sizes.observe(target);
        return () => { sizes.disconnect(); small.remove(); };
    }

    /** Karte mit einem verschiebbaren Punkt. onPick(Position) bei Tipp oder Ziehen.
     *  set(Position|null) setzt den Punkt von außen. */
    function mini(target, onPick) {
        if (typeof L === 'undefined') { target.hidden = true; return { set() {}, remove() {} }; }
        const small = smallMap(target);
        const pin = L.marker([0, 0], { draggable: true, keyboard: false, icon: pinIcon(false) });
        const picked = p => { p = p.wrap(); onPick(makeAt(p.lat, p.lng)); };
        small.on('click', e => picked(e.latlng));
        pin.on('dragend', () => picked(pin.getLatLng()));
        if (map) small.setView(map.getCenter(), map.getZoom());
        else if (ui.view) small.setView([ui.view[0], ui.view[1]], ui.view[2]);
        else small.setView([51.2, 10.4], 5);
        const sizes = new ResizeObserver(() => small.invalidateSize());
        sizes.observe(target);
        let first = true;
        return {
            set(at) {
                if (!at) { pin.remove(); return; }
                pin.setLatLng([at[0], at[1]]).addTo(small);
                pin.getElement().classList.toggle('is-rough', !!at[2]);
                if (first) small.setView([at[0], at[1]], at[2] ? 15 : 17, { animate: false });
                else if (!small.getBounds().pad(-0.1).contains([at[0], at[1]])) small.setView([at[0], at[1]], Math.max(small.getZoom(), 16), { animate: false });
                first = false;
            },
            remove() { sizes.disconnect(); small.remove(); }
        };
    }

    /* ── Dopplungen zeigen ── */

    function showGroup(points, radius) {
        if (!map) return;
        map.closePopup();
        extras.clearLayers();
        points.forEach(p => L.circle([p.at[0], p.at[1]], { radius, color: '#dc2626', weight: 2, fillOpacity: 0.08, interactive: false }).addTo(extras));
        const lat = radius / 111000, lon = lat / Math.max(0.05, Math.cos(points[0].at[0] * Math.PI / 180));
        const b = L.latLngBounds(points.map(p => [p.at[0], p.at[1]]));
        map.fitBounds([[b.getSouth() - lat, b.getWest() - lon], [b.getNorth() + lat, b.getEast() + lon]], { padding: [20, 20] });
    }

    function clearExtras() { if (extras) extras.clearLayers(); }

    /* ── Eigene Position ── */

    /** Zeichnet die eigene Position, falls es schon eine Karte gibt; center: beim ersten Mal hinspringen. */
    function drawMe(center) {
        if (!map || !me) return;
        const at = [me.at[0], me.at[1]];
        if (!me.dot) {
            me.ring = L.circle(at, { radius: 1, color: '#1f63b8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
            me.dot = L.circleMarker(at, { radius: 8, color: '#fff', weight: 3, fillColor: '#1f63b8', fillOpacity: 1, bubblingMouseEvents: false })
                .on('click', () => candidate({ at: me.at, title: '', address: '' }))
                .bindTooltip('Du bist hier', { direction: 'top', offset: [0, -8] }).addTo(map);
            if (center) map.setView(at, Math.max(map.getZoom(), 15));
        }
        me.ring.setLatLng(at).setRadius(me.accuracy);
        me.dot.setLatLng(at);
    }

    /** Ausschnitt um die eigene Position; radius in Metern. */
    function around(radius) {
        if (map && me) map.fitBounds(L.latLng(me.at[0], me.at[1]).toBounds(2 * radius));
    }

    /** Schaltet die Ortung ein. onChange(Meldung|null) bei jeder Änderung;
     *  center: Karte beim ersten Fund dorthin schieben. */
    function locate(onChange, center) {
        if (watchId !== null) return;
        if (!navigator.geolocation) { onChange('Dieser Browser kann den Standort nicht bestimmen.'); return; }
        watchId = navigator.geolocation.watchPosition(pos => {
            const at = makeAt(pos.coords.latitude, pos.coords.longitude);
            if (!at || watchId === null) return;
            // Kleines Zittern der Ortung soll die Liste nicht ständig neu sortieren.
            const old = me, moved = !old || GEO.meters(old.at, at) > 15;
            me = { at: moved ? at : old.at, accuracy: pos.coords.accuracy, dot: old && old.dot, ring: old && old.ring };
            drawMe(center);
            if (moved) onChange(null);
        }, err => {
            const denied = err.code === 1;
            if (me && !denied) return;   // kurz kein Empfang: letzte Position stehen lassen
            stopLocate();
            onChange(denied ? 'Der Standort ist für diese Seite nicht freigegeben. Das lässt sich in den Einstellungen des Browsers ändern.'
                : 'Der Standort lässt sich gerade nicht bestimmen.');
        }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
        onChange(null);
    }

    function stopLocate() {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        watchId = null;
        if (me && me.dot) { me.dot.remove(); me.ring.remove(); }
        me = null;
    }

    return {
        reveal, draw, fit, focus, candidate, mini, view, links, facts, showGroup, clearExtras, locate, stopLocate, around,
        here: () => me && me.at,
        locating: () => watchId !== null,
        /** Mitte des Ausschnitts, wenn er klein genug ist, um eine Suche einzugrenzen. */
        center: () => ui.view && ui.view[2] >= 8 ? [ui.view[0], ui.view[1]] : null
    };
})();
