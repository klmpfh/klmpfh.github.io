/* Meps – Koordinaten, Plus Codes und Karten-Links lesen, Adressen suchen (ohne Oberfläche).
 *
 * Kurzlinks (maps.app.goo.gl) darf der Browser nicht selbst auflösen. Wohin sie führen,
 * fragt die Seite über Globalping ab (api.globalping.io, wie Web Statt), siehe resolve().
 * Gesucht wird bei Photon (photon.komoot.io, Daten von OpenStreetMap), höchstens eine
 * Anfrage pro Sekunde. Positionen haben überall die Form [Breite, Länge, ungefähr?],
 * siehe state.js.
 */
'use strict';

const GEO = (() => {
    const SERVICE = 'https://photon.komoot.io/';
    const PAUSE = 1100;      // ms zwischen zwei Anfragen
    const TIMEOUT = 12000;

    /* ── Rechnen ── */

    /** Luftlinie in Metern. */
    function meters(a, b) {
        const rad = Math.PI / 180, x = Math.sin((b[0] - a[0]) * rad / 2), y = Math.sin((b[1] - a[1]) * rad / 2);
        return 12742000 * Math.asin(Math.min(1, Math.sqrt(x * x + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * y * y)));
    }

    function distance(m) {
        if (m < 1000) return Math.round(m) + ' m';
        return (m / 1000).toLocaleString('de-DE', { maximumFractionDigits: m < 10000 ? 1 : 0 }) + ' km';
    }

    function format(at) { return at[0].toFixed(5) + ', ' + at[1].toFixed(5); }

    /* ── Koordinaten aus Text ── */

    const NUM = '([-+]?\\d{1,3}(?:[.,]\\d+)?)';
    const DECIMAL = new RegExp('^(?:geo:)?\\(?\\s*' + NUM + '\\s*°?\\s*([NS])?(?:\\s*[,;/]\\s*|\\s+)' + NUM + '\\s*°?\\s*([EOW])?\\s*\\)?(?:[?;].*)?$', 'i');
    const DMS = /(\d{1,3})\s*°\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*['′’]\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|'')\s*)?)?([NSEOW])/gi;

    function num(s) { return parseFloat(String(s || 0).replace(',', '.')); }

    /** '52.52, 13.405', '52,52 13,405', '52°31′12″N 13°24′18″E', 'geo:…' → Position oder null. */
    function parseCoords(text) {
        text = String(text || '').trim();
        const m = text.match(DECIMAL);
        if (m && /[.,]\d|°/.test(m[1] + m[3] + (/°/.test(text) ? '°' : ''))) {
            const lat = num(m[1]) * (/s/i.test(m[2] || '') ? -1 : 1), lon = num(m[3]) * (/w/i.test(m[4] || '') ? -1 : 1);
            return makeAt(lat, lon);
        }
        const parts = Array.from(text.matchAll(DMS));
        if (parts.length !== 2 || text.replace(DMS, '').replace(/[\s,;]/g, '')) return null;
        const v = parts.map(p => (num(p[1]) + num(p[2]) / 60 + num(p[3]) / 3600) * (/[sw]/i.test(p[4]) ? -1 : 1));
        const lonFirst = /[eow]/i.test(parts[0][4]);
        if (lonFirst === /[eow]/i.test(parts[1][4])) return null;
        return lonFirst ? makeAt(v[1], v[0]) : makeAt(v[0], v[1]);
    }

    /* ── Google ── */

    const POS_TO_IJ = [[0, 1, 3, 2], [0, 2, 3, 1], [3, 2, 0, 1], [3, 1, 0, 2]];
    const POS_TO_TURN = [1, 0, 0, 3];

    /** Google-Orte heißen intern "0x<Zelle>:0x<cid>". Die erste Zahl ist eine Zelle im
     *  S2-Raster (Hilbert-Kurve auf einem Würfel um die Erde), daraus folgt die Lage –
     *  oft auf wenige Meter, bei manchen Orten aber zwei bis drei Kilometer daneben,
     *  deshalb immer nur „ungefähr“. */
    function fromCell(hex) {
        const id = BigInt(hex), face = Number(id >> 61n);
        if (id === 0n || face > 5) return null;
        let turn = face & 1, i = 0, j = 0;
        for (let k = 0; k < 30; k++) {
            const pos = Number((id >> BigInt(59 - 2 * k)) & 3n), ij = POS_TO_IJ[turn][pos];
            i = i * 2 + (ij >> 1);
            j = j * 2 + (ij & 1);
            turn ^= POS_TO_TURN[pos];
        }
        const flat = x => {
            const s = (x + 0.5) / 2 ** 30;
            return s >= 0.5 ? (4 * s * s - 1) / 3 : (1 - 4 * (1 - s) * (1 - s)) / 3;
        };
        const u = flat(i), v = flat(j);
        const [x, y, z] = [[1, u, v], [-u, 1, v], [-u, -v, 1], [-1, -v, -u], [v, -1, -u], [v, u, -1]][face];
        return makeAt(Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI, Math.atan2(y, x) * 180 / Math.PI, true);
    }

    function decode(s) {
        try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch (e) { return s; }
    }

    const PAIR = '(-?\\d{1,2}(?:\\.\\d+)?),\\s*(-?\\d{1,3}(?:\\.\\d+)?)';

    /** Karten-Link (Google Maps, OpenStreetMap) → { at, cid, title } oder null, wenn es keiner ist. */
    function parseLink(url) {
        let u;
        try { u = new URL(String(url).trim()); } catch (e) { return null; }
        if (!/^https?:$/.test(u.protocol)) return null;
        if (/(^|\.)openstreetmap\.(org|de)$/.test(u.hostname)) {
            const q = u.searchParams, h = u.hash.match(/map=\d+\/(-?[\d.]+)\/(-?[\d.]+)/);
            const at = q.get('mlat') && q.get('mlon') ? makeAt(q.get('mlat'), q.get('mlon')) : h ? makeAt(h[1], h[2]) : null;
            return { at, cid: '', title: '' };
        }
        if (u.hostname === 'maps.app.goo.gl' || u.hostname === 'goo.gl') return { at: null, cid: '', title: '', short: true };
        if (!/^((www|maps)\.)?google(\.[a-z]{2,3}){1,2}$/.test(u.hostname)) return null;
        if (!/^maps\./.test(u.hostname) && !/^\/maps/.test(u.pathname)) return null;

        const text = decode(u.href);
        const fid = text.match(/(0x[0-9a-f]{1,16}):(0x[0-9a-f]{1,16})/i);
        const cid = fid ? BigInt(fid[2]) : /^\d{1,20}$/.test(u.searchParams.get('cid') || '') ? BigInt(u.searchParams.get('cid')) : 0n;
        const place = u.pathname.match(/\/(?:place|search)\/([^/@]+)/);
        const name = place ? decode(place[1]).trim() : '';
        const exact = text.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/) || text.match(new RegExp('[?&](?:q|query|ll|destination)=(?:loc:)?' + PAIR));
        const view = text.match(new RegExp('@' + PAIR));
        const at = exact ? makeAt(exact[1], exact[2]) : parseCoords(name) ||
            (view ? makeAt(view[1], view[2], true) : fid ? fromCell(fid[1]) : null);
        return { at, cid: cid ? cid.toString() : '', title: parseCoords(name) ? '' : name };
    }

    /* ── Plus Codes (Open Location Code) ── */

    const OLC = '23456789CFGHJMPQRVWX';
    const OLC_STEPS = [20, 1, 0.05, 0.0025, 0.000125];
    const OLC_FULL = /^[2-9C][2-9CFGHJMPQRV][2-9CFGHJMPQRVWX]{6}\+[2-9CFGHJMPQRVWX]{2,7}$/;
    const OLC_ANY = /(?:^|[\s,])((?:[2-9CFGHJMPQRVWX]{2}){1,4}\+[2-9CFGHJMPQRVWX]{2,7})(?=$|[\s,])/i;

    /** Vollständiger Code → { lat, lon } der Mitte des Felds (10 Stellen: etwa 14 × 9 m). */
    function fromPlusCode(code) {
        const digits = Array.from(code.replace('+', ''), ch => OLC.indexOf(ch));
        let lat = -90, lon = -180, h = 0, w = 0;
        for (let i = 0; i + 1 < digits.length && i < 10; i += 2) {
            h = w = OLC_STEPS[i / 2];
            lat += digits[i] * h;
            lon += digits[i + 1] * w;
        }
        digits.slice(10).forEach(d => {
            h /= 5;
            w /= 4;
            lat += Math.floor(d / 4) * h;
            lon += d % 4 * w;
        });
        return { lat: lat + h / 2, lon: lon + w / 2 };
    }

    /** Kurzer Code ("W7JQ+PX") → der nächstgelegene passende Ort um near. */
    function nearPlusCode(short, near) {
        const missing = 8 - short.indexOf('+'), size = OLC_STEPS[missing / 2 - 1];
        let lat = near[0] + 90, lon = near[1] + 180, prefix = '';
        for (let i = 0; i < missing / 2; i++) {
            const y = Math.floor(lat / OLC_STEPS[i] + 1e-9), x = Math.floor(lon / OLC_STEPS[i] + 1e-9);
            prefix += OLC[y] + OLC[x];
            lat -= y * OLC_STEPS[i];
            lon -= x * OLC_STEPS[i];
        }
        const c = fromPlusCode(prefix + short);
        const pull = (v, ref) => v - ref > size / 2 ? v - size : ref - v > size / 2 ? v + size : v;
        return makeAt(pull(c.lat, near[0]), pull(c.lon, near[1]));
    }

    /** Plus Code im Text → { code, full, place } oder null; place ist der Ort dahinter. */
    function parsePlusCode(text) {
        const m = String(text || '').match(OLC_ANY);
        if (!m) return null;
        const code = m[1].toUpperCase(), full = code.indexOf('+') === 8;
        if (full && !OLC_FULL.test(code)) return null;
        return { code, full, place: text.replace(m[1], ' ').replace(/[\s,]+/g, ' ').trim() };
    }

    /* ── Suche ── */

    let last = 0;

    function request(path, params) {
        const wait = Math.max(0, last + PAUSE - Date.now());
        last = Date.now() + wait;
        return new Promise(done => { setTimeout(done, wait); }).then(async () => {
            const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), TIMEOUT);
            try {
                const res = await fetch(SERVICE + path + '?' + new URLSearchParams(params), { signal: ctrl.signal, credentials: 'omit' });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return ((await res.json()).features || []).map(toHit).filter(Boolean);
            } finally { clearTimeout(timer); }
        });
    }

    /** Treffer von Photon → { at, title, address }. title nur, wenn der Ort einen Namen hat. */
    function toHit(f) {
        const c = f && f.geometry && f.geometry.coordinates, p = (f && f.properties) || {};
        const at = Array.isArray(c) ? makeAt(c[1], c[0]) : null;
        if (!at) return null;
        const isStreet = p.type === 'street', town = p.city || (p.type === 'city' ? p.name : '') || '';
        const street = [p.street || (isStreet ? p.name : ''), p.housenumber].filter(Boolean).join(' ');
        const parts = [street, [p.postcode, town].filter(Boolean).join(' '), town ? '' : p.county || p.state,
            p.countrycode && p.countrycode !== 'DE' ? p.country : ''];
        const transport = /^(railway|highway|public_transport)$/.test(p.osm_key) || /^(taxi|ferry_terminal|bus_station|parking|bicycle_parking)$/.test(p.osm_value);
        return { at, title: isStreet ? '' : p.name || '', street, house: !!p.housenumber, transport, address: parts.filter(Boolean).join(', ') };
    }

    /** Orte und Adressen zu einem Text; near (Position) zieht Treffer in der Gegend vor. */
    function search(text, near, limit) {
        const params = { q: text, limit: limit || 8, lang: 'de' };
        if (near) Object.assign(params, { lat: near[0], lon: near[1] });
        return request('api/', params);
    }

    /** Adresse an einer Position, '' = keine in der Nähe. */
    function reverse(at) {
        return request('reverse', { lat: at[0], lon: at[1], lang: 'de', limit: 1 }).then(list => list.length ? list[0].address : '');
    }

    const RESOLVER = 'https://api.globalping.io/v1/measurements';

    /** Kurzlink → langer Link. Ein Messpunkt ruft ihn auf und meldet die Weiterleitung. */
    async function resolve(url) {
        const u = new URL(url), ask = async (path, options) => {
            const res = await fetch(RESOLVER + path, Object.assign({ credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT) }, options));
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.json();
        };
        const { id } = await ask('', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'http', target: u.hostname, limit: 1, locations: [{ magic: 'EU' }],
                measurementOptions: { protocol: 'HTTPS', request: { method: 'HEAD', path: u.pathname } } })
        });
        for (let i = 0; i < 25; i++) {
            await new Promise(done => { setTimeout(done, 400); });
            const m = await ask('/' + id);
            if (m.status === 'in-progress') continue;
            const headers = (((m.results || [])[0] || {}).result || {}).headers || {};
            const to = [].concat(headers.location || [])[0];
            if (!to) return null;
            // Manche Länder schalten eine Einwilligungsseite davor.
            const next = new URL(to, url);
            return /^consent\./.test(next.hostname) ? next.searchParams.get('continue') : next.href;
        }
        throw new Error('Keine Antwort');
    }

    /** Deutet, was jemand aus einer Karten-App kopiert hat: Link (auch kurz, auch mitten im
     *  geteilten Text), Plus Code oder Koordinaten. near hilft bei kurzen Plus Codes.
     *  Liefert { at, title, cid } – at null, wenn keine Position darin steckt – oder null,
     *  wenn es keins davon ist. Fehler = Dienst nicht erreichbar. */
    async function read(text, near) {
        text = String(text || '').trim();
        const at = parseCoords(text);
        if (at) return { at, title: '', cid: '' };
        const url = (text.match(/https?:\/\/\S+/) || [])[0];
        if (url) {
            let link = parseLink(url);
            if (link && link.short) link = parseLink(await resolve(url)) || { at: null, title: '', cid: '' };
            return link;
        }
        const plus = parsePlusCode(text);
        if (!plus) return null;
        if (plus.full) { const c = fromPlusCode(plus.code); return { at: makeAt(c.lat, c.lon), title: '', cid: '' }; }
        const ref = near || (plus.place ? ((await search(plus.place, null, 1))[0] || {}).at : null);
        return { at: ref ? nearPlusCode(plus.code, ref) : null, title: '', cid: '' };
    }

    /** Ohne Abfrage erkennbar, dass read() damit etwas anfangen kann? */
    function readable(text) { return !!(parseCoords(text) || /https?:\/\/\S+/.test(text) || parsePlusCode(text)); }

    function plainName(s) {
        return String(s || '').toLowerCase().replace(/stra(ß|ss)e/g, 'str').replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '');
    }

    function alike(a, b) {
        a = plainName(a);
        b = plainName(b);
        return !!a && !!b && (a === b || (Math.min(a.length, b.length) > 4 && (a.includes(b) || b.includes(a))));
    }

    /** Wählt zur ungefähren Position den Treffer mit passendem Namen: genau gleicher Name vor
     *  ähnlichem, die Sache selbst vor der Haltestelle, die nach ihr heißt. Kommen mehrere in
     *  Frage (z. B. Filialen) und liegt keiner direkt dort, lieber keinen. */
    function choose(title, at, hits) {
        let list = hits.filter(h => alike(h.title, title) || alike(h.street, title))
            .map(h => ({ h, m: meters(at, h.at) })).filter(x => x.m <= 5000).sort((a, b) => a.m - b.m);
        [x => !x.h.transport, x => plainName(x.h.title) === plainName(title)].forEach(better => { if (list.some(better)) list = list.filter(better); });
        if (!list.length) return null;
        const best = list[0];
        return best.m <= 300 || list.every(x => meters(best.h.at, x.h.at) <= 300) ? best.h : null;
    }

    /** Bessere Position für einen Ort mit ungefährer oder ohne Position: { at, address } oder null. */
    async function improve(p) {
        if (p.at) {
            const hit = p.title && choose(p.title, p.at, await search(p.title, p.at, 15));
            return hit ? { at: hit.at, address: hit.address } : null;
        }
        // Ohne Anhaltspunkt bleibt auch der beste Treffer eine Vermutung.
        const text = p.address || p.title;
        const hits = text ? await search(text, null, 5) : [];
        const hit = p.address ? hits[0] : hits.find(h => plainName(h.title) === plainName(p.title));
        const exact = p.address && hit && hit.house && plainName(p.address).includes(plainName(hit.street));
        return hit ? { at: makeAt(hit.at[0], hit.at[1], !exact), address: hit.address } : null;
    }

    return { meters, distance, format, parseCoords, parseLink, read, readable, search, reverse, improve, choose };
})();
