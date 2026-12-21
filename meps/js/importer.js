/* Meps – Dateien einlesen (ohne Oberfläche).
 *
 * read(files) versteht die eigene Sicherung, Google Takeout und Google My Maps, einzeln
 * oder als ZIP:
 *   - Gespeicherte Orte.json, Rezensionen.json, Beschriftete Orte.json (GeoJSON)
 *   - Gespeichert/<Liste>.csv: Titel, Notiz, URL, Tags, Kommentar. Koordinaten stehen dort
 *     nicht, die Lage folgt nur ungefähr aus dem Link (GEO.parseLink).
 *   - *.kml und *.kmz, je Ordner eine Liste
 * Die Ordner- und Dateinamen hängen von der Sprache des Google-Kontos ab, erkannt wird
 * deshalb am Inhalt.
 */
'use strict';

const IMPORTER = (() => {
    const APP = 'klmpfh-meps';
    const MAX_FILE = 80 * 1024 * 1024;
    const MAX_ENTRIES = 400;
    const KNOWN = /\.(json|geojson|csv|kml|kmz)$/i;
    const MAPS_FOLDER = /(^|\/)(maps|karten|my maps|meine karten|saved|gespeichert)[^/]*\//i;

    /* ── ZIP ── */

    async function view(blob, start, end) { return new DataView(await blob.slice(start, end).arrayBuffer()); }

    /** Dateien im ZIP, für die want(Name) gilt: [{ name, blob() }]. */
    async function unzip(blob, want) {
        const from = Math.max(0, blob.size - 65557), tail = await view(blob, from, blob.size);
        let end = tail.byteLength - 22;
        while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
        if (end < 0) throw new Error('Die ZIP-Datei ist beschädigt oder unvollständig.');
        let size = tail.getUint32(end + 12, true), offset = tail.getUint32(end + 16, true);
        if (offset === 0xffffffff && end >= 20 && tail.getUint32(end - 20, true) === 0x07064b50) {
            const at = Number(tail.getBigUint64(end - 12, true)), big = await view(blob, at, at + 56);
            size = Number(big.getBigUint64(40, true));
            offset = Number(big.getBigUint64(48, true));
        }
        const dir = await view(blob, offset, offset + size), out = [];
        for (let p = 0; p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50;) {
            const method = dir.getUint16(p + 10, true), packed = dir.getUint32(p + 20, true), full = dir.getUint32(p + 24, true);
            const nameLength = dir.getUint16(p + 28, true), local = dir.getUint32(p + 42, true);
            const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, nameLength));
            p += 46 + nameLength + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
            if (!want(name) || full > MAX_FILE || local === 0xffffffff || (method !== 0 && method !== 8)) continue;
            out.push({
                name,
                blob: async () => {
                    const head = await view(blob, local, local + 30);
                    const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true), data = blob.slice(start, start + packed);
                    return method ? new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : data;
                }
            });
        }
        return out;
    }

    /* ── Formate: jeweils → [{ name, places: [{ title, desc, address, at, cid, made }], skipped }] ── */

    function join(list) { return list.map(x => String(x || '').trim()).filter((x, i, a) => x && a.indexOf(x) === i).join('\n'); }

    function fromGeoJson(data, name) {
        let skipped = 0;
        const places = data.features.map(f => {
            const p = (f && f.properties) || {}, loc = p.location || p.Location || {}, g = f && f.geometry;
            const c = g && g.type === 'Point' && Array.isArray(g.coordinates) ? g.coordinates : [], geo = loc['Geo Coordinates'] || {};
            const link = GEO.parseLink(p.google_maps_url || p['Google Maps URL']) || {};
            // Kennt Google die Position nicht, steht dort 0, 0.
            const at = (c[0] || c[1] ? makeAt(c[1], c[0]) : null) || (geo.Latitude ? makeAt(geo.Latitude, geo.Longitude) : null) || link.at || null;
            const stars = p.five_star_rating_published || p['Star Rating'];
            const place = {
                title: str(p.name || p.Title || p.title || loc.name || loc['Business Name'] || link.title, 300),
                address: str(loc.address || loc.Address || p.address, 500).replace(/\s*\n\s*/g, ', '),
                desc: join([p.Comment, p.description, p.desc, stars ? 'Bewertung: ' + stars + ' von 5' : '', p.review_text_published]),
                at, cid: link.cid || '', made: Date.parse(p.date || p.Published || '') || 0
            };
            if (at || place.title || place.address) return place;
            skipped++;
            return null;
        }).filter(Boolean);
        return [{ name, places, skipped }];
    }

    function parseCsv(text) {
        const rows = [[]];
        let cell = '', quoted = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (quoted) {
                if (ch !== '"') cell += ch;
                else if (text[i + 1] === '"') { cell += '"'; i++; }
                else quoted = false;
            } else if (ch === '"' && !cell) quoted = true;
            else if (ch === ',') { rows[rows.length - 1].push(cell); cell = ''; }
            else if (ch === '\n') { rows[rows.length - 1].push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
            else cell += ch;
        }
        rows[rows.length - 1].push(cell);
        return rows;
    }

    function fromCsv(text, name) {
        // Vor der Kopfzeile kann die Beschreibung der Liste stehen.
        const rows = parseCsv(text.replace(/^\uFEFF/, '')), top = rows.findIndex(r => r.length > 1 && r.some(c => /^\s*url\s*$/i.test(c)));
        if (top < 0) return null;
        const col = re => rows[top].findIndex(c => re.test(c.trim()));
        const url = col(/^url$/i), note = col(/^(notes?|notiz(en)?)$/i), comment = col(/^(comments?|kommentare?)$/i), tags = col(/^(tags?|schlagw)/i);
        let skipped = 0;
        const places = rows.slice(top + 1).map(r => {
            if (!r.some(c => c.trim())) return null;
            const link = GEO.parseLink(r[url]);
            // „Gespeichert“ enthält auch Links zu Webseiten, die sind keine Orte.
            if (!link || (r[url] && !link.at && !link.cid && !r[0].trim())) { skipped++; return null; }
            return {
                title: str((url === 0 ? '' : r[0].trim()) || link.title, 300), address: '',
                desc: join([r[note], r[comment], r[tags] ? 'Tags: ' + r[tags] : '']),
                at: link.at, cid: link.cid, made: 0
            };
        }).filter(Boolean);
        return [{ name, places, skipped }];
    }

    function fromKml(text, name) {
        const doc = new DOMParser().parseFromString(text, 'application/xml');
        if (doc.getElementsByTagName('parsererror').length) return null;
        const child = (n, tag) => { const c = Array.from(n.children).find(x => x.localName === tag); return c ? c.textContent.trim() : ''; };
        const sources = new Map();
        Array.from(doc.getElementsByTagName('Placemark')).forEach(m => {
            const folder = m.closest('Folder') || m.closest('Document'), key = folder || doc;
            if (!sources.has(key)) sources.set(key, { name: (folder && child(folder, 'name')) || name, places: [], skipped: 0 });
            const src = sources.get(key), point = m.getElementsByTagName('Point')[0];
            const c = point ? child(point, 'coordinates').split(',') : [], at = c.length > 1 ? makeAt(c[1], c[0]) : null;
            const address = child(m, 'address');
            if (!at && !address) { src.skipped++; return; }   // Linien und Flächen
            const html = child(m, 'description').replace(/<br\s*\/?>/gi, '\n');
            src.places.push({ title: child(m, 'name'), address, desc: new DOMParser().parseFromString(html, 'text/html').body.textContent.trim(), at, cid: '', made: 0 });
        });
        return Array.from(sources.values());
    }

    /* ── Einlesen ── */

    function baseName(path) { return path.split('/').pop().replace(/\.[^.]+$/, '').replace(/\s*\(\d+\)$/, '').trim() || 'Import'; }

    async function readOne(name, blob) {
        if (/\.kmz$/i.test(name)) {
            const inner = await unzip(blob, n => /\.kml$/i.test(n));
            return (await Promise.all(inner.map(async x => fromKml(await (await x.blob()).text(), baseName(name))))).flat().filter(Boolean);
        }
        const text = await blob.text();
        if (/\.csv$/i.test(name)) return fromCsv(text, baseName(name));
        if (/\.kml$/i.test(name)) return fromKml(text, baseName(name));
        let data;
        try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { return null; }
        if (data && data.app === APP) return { backup: sanitizeStore(data) };
        return data && Array.isArray(data.features) ? fromGeoJson(data, baseName(name)) : null;
    }

    /** Dateien → { backup } oder { sources }. Fehler mit verständlicher Meldung, wenn nichts dabei ist. */
    async function read(files) {
        const sources = [];
        for (const file of files) {
            if (/\.(tgz|tar|gz)$/i.test(file.name)) throw new Error('Bitte bei Takeout als Dateityp „.zip“ wählen, „.tgz“ lässt sich hier nicht öffnen.');
            let entries = [{ name: file.name, blob: async () => file }];
            if (/\.zip$/i.test(file.name)) {
                entries = await unzip(file, n => KNOWN.test(n));
                // In einem Takeout mit allen Diensten liegen Tausende andere JSON-Dateien.
                const maps = entries.filter(e => MAPS_FOLDER.test(e.name));
                entries = (maps.length ? maps : entries).slice(0, MAX_ENTRIES);
            } else if (!KNOWN.test(file.name)) throw new Error('Mit „' + file.name + '“ kann die Seite nichts anfangen. Es gehen ZIP, JSON, CSV, KML und KMZ.');
            for (const e of entries) {
                const found = await readOne(e.name, await e.blob());
                if (found && found.backup) return found;
                if (found) sources.push(...found);
            }
        }
        const useful = sources.filter(s => s.places.length);
        if (!useful.length) throw new Error('Darin sind keine Orte. In Takeout stecken sie unter „Gespeichert“ (Listen) und „Maps (Meine Orte)“ (mit Stern markiert).');
        return { sources: useful };
    }

    /* ── Übernehmen ── */

    /** Fügt Orte hinzu; schon vorhandene bekommen nur Kategorien und fehlende Angaben.
     *  list: [{ place, cats: [Kategorie-Kennungen] }]; mit dry wird nur gezählt.
     *  Liefert { added, known, rough, open }. */
    function add(list, dry) {
        const target = dry ? SYNC.copy(store.points) : store.points, index = {}, ids = {};
        const register = p => { ids[p.id] = p; SYNC.pointKeys(p).forEach(k => { if (!index[k]) index[k] = p; }); };
        target.forEach(register);
        const out = { added: 0, known: 0, rough: 0, open: 0 };
        list.forEach(({ place, cats }) => {
            const p = sanitizePoint(place);
            p.cats = Object.fromEntries(cats.map(id => [id, 1]));
            const old = (place.id && ids[place.id]) || SYNC.pointKeys(p).map(k => index[k]).find(Boolean);
            if (old) {
                out.known++;
                DUPES.absorb(old, p);
                register(old);
                return;
            }
            out.added++;
            if (!p.at) out.open++; else if (p.at[2]) out.rough++;
            target.push(p);
            register(p);
        });
        return out;
    }

    function addBackup(data) {
        const catId = {}, byId = new Map(data.cats.map(c => [c.id, c]));
        // Oberkategorien zuerst, damit ihre neue Kennung bekannt ist (die Datei ist schon ohne Kreise).
        const depth = c => { let n = 0; for (let x = c; x.parent; x = byId.get(x.parent)) n++; return n; };
        data.cats.slice().sort((a, b) => depth(a) - depth(b))
            .forEach(c => { catId[c.id] = ensureCat(c.name, c.color, c.parent ? catId[c.parent] : '').id; });
        const res = add(data.points.map(p => ({ place: p, cats: Object.keys(p.cats).map(id => catId[id]) })));
        Object.keys(data.apart).forEach(k => { if (k.split('-').every(findPoint)) store.apart[k] = 1; });
        return res;
    }

    function backup() {
        return Object.assign({ app: APP, version: 1, exported: new Date().toISOString() }, SYNC.plain(store));
    }

    return { read, add, addBackup, backup };
})();
