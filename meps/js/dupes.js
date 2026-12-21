/* Meps – Dopplungen finden und zusammenlegen (ohne Oberfläche). */
'use strict';

const DUPES = (() => {
    function isApart(a, b) { return !!(store.apart[a + '-' + b] || store.apart[b + '-' + a]); }

    /** Gruppen von Orten, die höchstens radius Meter auseinanderliegen: [{ points, span }].
     *  Eine Kette (A nah an B, B nah an C) ist eine Gruppe; span ist der größte Abstand darin. */
    function find(radius) {
        const list = store.points.filter(p => p.at).sort((a, b) => a.at[0] - b.at[0]);
        const root = list.map((p, i) => i);
        const top = i => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
        const reach = radius / 111000;   // so viel Grad Breite kann der Radius höchstens ausmachen
        list.forEach((p, i) => {
            for (let k = i + 1; k < list.length && list[k].at[0] - p.at[0] <= reach; k++) {
                if (GEO.meters(p.at, list[k].at) <= radius && !isApart(p.id, list[k].id)) root[top(k)] = top(i);
            }
        });
        const groups = {};
        list.forEach((p, i) => { (groups[top(i)] = groups[top(i)] || []).push(p); });
        return Object.values(groups).filter(g => g.length > 1).map(points => {
            let span = 0;
            // Bei sehr großen Gruppen reicht der Abstand zum ersten Ort.
            points.slice(0, points.length > 60 ? 1 : undefined).forEach((a, i) => points.slice(i + 1).forEach(b => { span = Math.max(span, GEO.meters(a.at, b.at)); }));
            return { points: points.sort((a, b) => score(b) - score(a)), span };
        }).sort((a, b) => a.span - b.span);
    }

    /** Wie viel über einen Ort bekannt ist – der reichhaltigste steht vorn. */
    function score(p) {
        return (p.at && !p.at[2] ? 8 : 0) + (p.title ? 4 : 0) + (p.desc ? 2 : 0) + (p.address ? 1 : 0) + Object.keys(p.cats).length / 10;
    }

    /** Orte im Umkreis einer Position, nächster zuerst: [{ p, m }]. */
    function near(at, radius, exceptId) {
        return store.points.filter(p => p.at && p.id !== exceptId).map(p => ({ p, m: GEO.meters(at, p.at) }))
            .filter(x => x.m <= radius).sort((a, b) => a.m - b.m);
    }

    /** Ergänzt keep um das, was ihm fehlt und other hat. append: Beschreibungen aneinanderhängen. */
    function absorb(keep, other, append) {
        Object.assign(keep.cats, other.cats);
        if (!keep.title) keep.title = other.title;
        if (!keep.address) keep.address = other.address;
        if (!keep.cid) keep.cid = other.cid;
        if (other.at && (!keep.at || (keep.at[2] && !other.at[2]))) keep.at = other.at.slice();
        if (other.desc && (append || !keep.desc) && !keep.desc.includes(other.desc)) keep.desc = keep.desc ? keep.desc + '\n\n' + other.desc : other.desc;
    }

    /** Legt Orte zusammen: keepId bleibt mit Titel und Position, der Rest geht darin auf. */
    function merge(keepId, ids) {
        const keep = findPoint(keepId);
        ids.filter(id => id !== keepId).forEach(id => {
            absorb(keep, findPoint(id), true);
            deletePoint(id);
        });
    }

    function setApart(ids) {
        ids.forEach((a, i) => ids.slice(i + 1).forEach(b => { if (!isApart(a, b)) store.apart[a + '-' + b] = 1; }));
    }

    return { find, near, absorb, merge, setApart };
})();
