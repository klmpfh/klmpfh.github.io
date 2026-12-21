/* Meps – Koordinaten lesen, Google-Links deuten und Adressen suchen (ohne Oberfläche).
 *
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

    return { meters, distance, format, parseCoords, parseLink, search, reverse, improve, choose };
})();
