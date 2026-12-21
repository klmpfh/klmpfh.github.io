/* Meps – Abgleich zweier Datenstände (ohne Oberfläche und ohne Netz).
 *
 * Zeitstempel je Feld und das Zusammenführen stehen in assets/js/sync-core.js, hier
 * steht, was an Orten und Kategorien besonders ist: Haben beide Geräte dieselbe
 * Kategorie (gleicher Name) oder denselben Ort unabhängig voneinander angelegt oder
 * importiert, wird daraus einer.
 */
'use strict';

const SYNC = (() => {
    const CORE = SYNC_CORE;

    function plain(st) { return CORE.copy({ cats: st.cats, points: st.points, apart: st.apart }); }

    function pristine(d) { return !d.points.length && !d.cats.length; }

    /** Woran derselbe Ort ohne gemeinsame Kennung zu erkennen ist (vom Sicheren zum Unsicheren). */
    function pointKeys(p) {
        const keys = [];
        if (p.cid) keys.push('g' + p.cid);
        // Vier Stellen sind etwa 10 m. Ungefähres zählt hier nicht als Position.
        if (p.at && !p.at[2]) keys.push('p' + p.at[0].toFixed(4) + ',' + p.at[1].toFixed(4) + ' ' + norm(p.title));
        else if (!p.at && !p.cid) keys.push('t' + norm(p.title) + '|' + norm(p.address));
        return keys;
    }

    /** { Kennung in b: Kennung in a } für alles, was a unter anderer Kennung kennt. */
    function alias(a, b) {
        const map = {};
        function match(listA, listB, keysOf) {
            const knownA = CORE.byId(listA), knownB = CORE.byId(listB), index = {};
            listA.forEach(x => {
                if (!CORE.has(knownB, x.id)) keysOf(x).forEach(k => { if (!CORE.has(index, k)) index[k] = x.id; });
            });
            const taken = new Set();
            listB.forEach(y => {
                if (CORE.has(knownA, y.id)) return;
                const k = keysOf(y).find(key => CORE.has(index, key) && !taken.has(index[key]));
                if (k === undefined) return;
                taken.add(index[k]);
                map[y.id] = index[k];
            });
        }
        match(a.cats, b.cats, c => [norm(c.name)]);
        match(a.points, b.points, pointKeys);
        return map;
    }

    /** Führt zwei Stände { data, stamps } zusammen, siehe mergeFields in sync-core.js. */
    function merge(A, B) {
        const a = CORE.copy(A.data);
        let b = CORE.copy(B.data);
        if (pristine(a) || pristine(b)) {
            const one = pristine(a) && !pristine(b) ? B : A;
            return { data: CORE.copy(one.data), stamps: Object.assign({}, one.stamps) };
        }
        const map = alias(a, b);
        b = CORE.remap(b, map);
        // Unabhängig voneinander angelegt: Eine leere Angabe ist dann keine Änderung und
        // darf die ausgefüllte der anderen Seite nicht verdrängen.
        const inA = CORE.byId(a.points), inB = CORE.byId(b.points);
        Object.values(map).forEach(id => {
            if (!inA[id] || !inB[id]) return;
            DUPES.absorb(inA[id], inB[id]);
            DUPES.absorb(inB[id], inA[id]);
        });
        const out = CORE.mergeFields(a, A.stamps, b, CORE.remapStamps(B.stamps, map));
        return { data: plain(sanitizeStore(out.data)), stamps: out.stamps };
    }

    /** Was sich ändert, zum Anzeigen: [{ label, added, changed, removed }] mit Namen, oder null. */
    function diff(before, after) {
        // Derselbe Ort unter neuer Kennung ist weder neu noch entfernt.
        before = CORE.remap(before, alias(after, before));
        const list = [
            CORE.diffList('Orte', before.points, after.points, titleOf),
            CORE.diffList('Kategorien', before.cats, after.cats, c => c.name)
        ].filter(d => d.added.length || d.changed.length || d.removed.length);
        return list.length ? list : null;
    }

    return { plain, stamp: CORE.stamp, cleanStamps: CORE.cleanStamps, copy: CORE.copy, pristine, pointKeys, merge, diff };
})();
