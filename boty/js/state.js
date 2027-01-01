/* Bingo of the Year – Datenmodell, Regeln und Speicherung (localStorage), ohne Oberfläche.
 *
 * Aufbau unter STORE_KEY:
 *   { version: 1, cards: { '2027': { tiles: [25 Felder], mixed, locked, won } } }
 *  - tiles: zeilenweise, die Stelle in der Liste ist der Platz auf dem Schein.
 *  - mixed: true nach dem Mischen. Das geht vor dem Start beliebig oft, aber nur ohne Lücken (gapsOf).
 *    Solange es gilt, sind die Felder nicht zu bearbeiten; unmixCard() führt zurück zum Ausfüllen.
 *  - locked: Tag des Spielstarts oder ''. Davor wird ausgefüllt und mindestens einmal gemischt,
 *    danach nur gespielt: Abhaken geht erst jetzt, dafür stehen Text, Art und Ziel jedes Felds
 *    fest, und ein anderes Vorhaben geht nur noch sichtbar über swapTile().
 *  - won: je Art von Bingo die Nummer der Linie in LINES, die es geholt hat, sonst -1.
 * Feld:
 *   { text, short, note, kind, target, unit, log, slips, months, steps, lost, under }
 *  - short: kürzerer Text nur für den Schein, sonst ''.
 *  - kind: siehe KINDS. target/unit gelten für 'count' und 'limit'.
 *  - Der Stand liegt je Art getrennt, damit beim Wechsel der Art nichts verloren geht:
 *    log [{ at, n }] für 'once' und 'count', slips [{ at, n }] für 'avoid' und 'limit',
 *    months [12 × Tag oder ''], steps [{ text, at }] mit at = Tag oder ''.
 *  - lost: Tag, an dem ein Feld zum Schaffen von Hand verloren gegeben wurde, sonst ''. Der Stand
 *    bleibt dabei stehen. Die Arten zum Vermeiden gehen allein durch slips verloren.
 *  - under: überklebte Vorgänger, der älteste zuerst; jeder wie ein Feld, ohne eigenes
 *    under, dafür mit swapped = Tag des Austauschs.
 * Alle Tage als 'JJJJ-MM-TT' in lokaler Zeit.
 */
'use strict';

const STORE_KEY = 'klmpfh-boty';
const SIZE = 5;
const COUNT = SIZE * SIZE;
const LETTERS = ['B', 'I', 'N', 'G', 'O'];
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** bad = Vermeiden: bleibt bis Jahresende offen und kann vorher nur verloren gehen. */
const KINDS = {
    once:   { label: 'Einmal abhaken', info: 'Ein Haken genügt.' },
    count:  { label: 'Zählen bis zum Ziel', info: 'Zählt hoch, bis das Ziel erreicht ist. Auch für Mengen mit Einheit.' },
    months: { label: 'Jeden Monat', info: 'Zwölf Haken, einer je Monat.' },
    steps:  { label: 'In Schritten', info: 'Geschafft, wenn jeder Schritt abgehakt ist.' },
    avoid:  { label: 'Gar nicht', bad: true, info: 'Bleibt offen bis zum Jahresende. Passiert es doch, ist das Feld verloren.' },
    limit:  { label: 'Höchstens', bad: true, info: 'Jedes Mal wird mitgezählt. Erst über der Grenze ist das Feld verloren, sonst zählt es am Jahresende.' }
};

/** Vier Bingos gibt es, jedes nur einmal: Eine zweite volle Reihe bringt nichts mehr dazu. */
const BINGOS = { row: 'Waagerecht', col: 'Senkrecht', diag: 'Diagonal', full: 'Ganzer Schein' };

/** Je Art die möglichen Linien als Listen von Plätzen. */
const LINES = (() => {
    const n = Array.from({ length: SIZE }, (x, i) => i);
    return {
        row: n.map(r => n.map(c => r * SIZE + c)),
        col: n.map(c => n.map(r => r * SIZE + c)),
        diag: [n.map(i => i * SIZE + i), n.map(i => i * SIZE + SIZE - 1 - i)],
        full: [Array.from({ length: COUNT }, (x, i) => i)]
    };
})();

/* ---------- Tage und Zahlen ---------- */

function pad(n) { return (n < 10 ? '0' : '') + n; }

function today() {
    const d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function thisYear() { return new Date().getFullYear(); }

function isOver(year) { return today() > year + '-12-31'; }

/** Heute, aber immer innerhalb des Jahres auf dem Schein (fürs Nachtragen danach). */
function dayIn(year) {
    const t = today();
    return t < year + '-01-01' ? year + '-01-01' : t > year + '-12-31' ? year + '-12-31' : t;
}

/** Wo das Jahr gerade steht: until = Tage bis zum Beginn, left = ganze Tage nach heute,
 *  months = dasselbe in Monaten (der laufende anteilig), percent = vergangene ganze Tage in %. */
function yearProgress(year) {
    const [y, m, d] = today().split('-').map(Number), at = (yy, mm, dd) => Date.UTC(yy, mm, dd) / 86400000;
    const now = at(y, m - 1, d), start = at(year, 0, 1), end = at(year + 1, 0, 1), inMonth = at(y, m, 1) - at(y, m - 1, 1);
    return {
        until: start - now,
        left: end - 1 - now,
        months: 12 - m + (inMonth - d) / inMonth,
        percent: Math.floor((now - start) / (end - start) * 100)
    };
}

function fmtDay(at) {
    return Number(at.slice(8)) + '. ' + MONTH_NAMES[Number(at.slice(5, 7)) - 1];
}

function round2(n) { return Math.round(n * 100) / 100; }

function fmtNum(n) { return n.toLocaleString('de-DE', { maximumFractionDigits: 2 }); }

/** "3", "2,5", "2.5", "1.200" → Zahl größer 0, sonst NaN. */
function parseNum(text) {
    let s = String(text).replace(/\s/g, '');
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '');
    s = s.replace(',', '.');
    const n = /^\d{1,9}(\.\d+)?$/.test(s) ? round2(Number(s)) : NaN;
    return n > 0 ? n : NaN;
}

/* ---------- Prüfen (Speicher und Import) ---------- */

function str(x, max) { return (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : '').slice(0, max); }
function line(x, max) { return str(x, max).replace(/\s+/g, ' ').trim(); }
function day(x) { return typeof x === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(x) ? x : ''; }
function arr(x) { return Array.isArray(x) ? x : []; }

function cleanEntries(list) {
    return arr(list).map(e => ({ at: day(e && e.at), n: round2(Number(e && e.n)) })).filter(e => e.at && e.n > 0);
}

function cleanTile(raw) {
    const t = raw && typeof raw === 'object' ? raw : {};
    const target = round2(Number(t.target));
    return {
        text: line(t.text, 200),
        short: line(t.short, 60),
        note: str(t.note, 2000),
        kind: Object.hasOwn(KINDS, t.kind) ? t.kind : 'once',
        target: target > 0 && target < 1e9 ? target : 3,
        unit: line(t.unit, 20),
        log: cleanEntries(t.log),
        slips: cleanEntries(t.slips),
        months: MONTHS.map((m, i) => day(arr(t.months)[i])),
        steps: arr(t.steps).map(s => ({ text: line(s && s.text, 120), at: day(s && s.at) })).filter(s => s.text).slice(0, 60),
        lost: day(t.lost),
        under: arr(t.under).slice(-20).map(u => {
            const old = cleanTile(Object.assign({}, u, { under: [] }));
            delete old.under;
            old.swapped = day(u && u.swapped);
            return old;
        })
    };
}

function blankTile() { return cleanTile(null); }

function cleanCard(raw) {
    const c = raw && typeof raw === 'object' ? raw : {};
    const raws = arr(c.tiles), tiles = Array.from({ length: COUNT }, (x, i) => cleanTile(raws[i]));
    const locked = tiles.every(t => t.text) ? day(c.locked) : '';
    return {
        tiles, locked,
        mixed: (c.mixed === true || c.shuffles > 0) && !gapsOf(tiles).length,       // shuffles: ältere Fassung, zählte mit
        won: Object.fromEntries(Object.keys(BINGOS).map(k => [k, c.won && LINES[k][c.won[k]] ? c.won[k] : -1]))
    };
}

/** Scheine aus beliebigen Daten; leere fallen weg. */
function cleanCards(raw) {
    const out = {};
    Object.keys(raw && typeof raw === 'object' ? raw : {}).forEach(year => {
        if (!/^(19|20|21)\d\d$/.test(year)) return;
        const card = cleanCard(raw[year]);
        if (!isBlankCard(card)) out[year] = card;
    });
    return out;
}

function isBlankCard(card) { return card.tiles.every(t => !t.text && !t.under.length); }

/* ---------- Speichern ---------- */

let store = { version: 1, cards: {} };

/** false, wenn Gespeichertes unlesbar war (es bleibt dann unter STORE_KEY + '-defekt' liegen). */
function loadStore() {
    let text = null;
    store = { version: 1, cards: {} };
    try {
        text = localStorage.getItem(STORE_KEY);
        if (text) store.cards = cleanCards(JSON.parse(text).cards);
        return true;
    } catch (e) {
        try { if (text) localStorage.setItem(STORE_KEY + '-defekt', text); } catch (e2) { /* Speicher gesperrt */ }
        return false;
    }
}

/** Schreibt alles außer leeren Scheinen; false, wenn der Browser nicht speichern kann. */
function saveStore() {
    const cards = {};
    Object.keys(store.cards).forEach(y => { if (!isBlankCard(store.cards[y])) cards[y] = store.cards[y]; });
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, cards }));
        return true;
    } catch (e) {
        return false;
    }
}

function cardOf(year) { return store.cards[year] || (store.cards[year] = cleanCard(null)); }

function exportData() {
    saveStore();
    return { app: 'boty', version: 1, exportedAt: new Date().toISOString(), cards: cleanCards(store.cards) };
}

/** Text einer Exportdatei → Scheine je Jahr, oder null, wenn es keine ist. */
function readImport(text) {
    try {
        const data = JSON.parse(text);
        const cards = data && data.app === 'boty' ? cleanCards(data.cards) : {};
        return Object.keys(cards).length ? cards : null;
    } catch (e) {
        return null;
    }
}

/* ---------- Regeln ---------- */

function sum(entries) { return round2(entries.reduce((s, e) => s + e.n, 0)); }

/** Stand eines Felds: state 'empty' | 'open' | 'done' | 'lost' | 'missed' (Jahr vorbei, nicht
 *  geschafft), dazu have von need. need 0 heißt: Es gibt nichts zu zählen. */
function statusOf(tile, year) {
    const kind = tile.kind, over = isOver(year);
    let have, need;
    if (kind === 'months') { have = tile.months.filter(Boolean).length; need = 12; }
    else if (kind === 'steps') { have = tile.steps.filter(s => s.at).length; need = tile.steps.length; }
    else if (kind === 'count') { have = sum(tile.log); need = tile.target; }
    else if (kind === 'limit') { have = sum(tile.slips); need = tile.target; }
    else { have = (kind === 'avoid' ? tile.slips : tile.log).length ? 1 : 0; need = 0; }

    let state;
    if (!tile.text) state = 'empty';
    else if (KINDS[kind].bad) state = have > need ? 'lost' : over ? 'done' : 'open';
    else if (tile.lost) state = 'lost';
    else if (kind === 'once' ? have : need && have >= need) state = 'done';
    else state = over ? 'missed' : 'open';
    return { state, have, need };
}

function statusText(tile, year) {
    const s = statusOf(tile, year), unit = tile.unit ? ' ' + tile.unit : '';
    const have = fmtNum(s.have), need = fmtNum(s.need);
    if (s.state === 'empty') return 'leer';
    if (tile.kind === 'avoid') {
        return s.state === 'lost' ? 'verloren am ' + fmtDay(tile.slips[0].at) : s.state === 'done' ? 'durchgehalten' : 'hält bisher';
    }
    if (tile.kind === 'limit') {
        if (s.state === 'lost') return 'verloren: ' + have + ' statt höchstens ' + need + unit;
        return have + ' von höchstens ' + need + unit + (s.state === 'done' ? ', durchgehalten' : s.have === s.need ? ', Grenze erreicht' : '');
    }
    const lost = s.state === 'lost' ? 'verloren am ' + fmtDay(tile.lost) : '';
    if (tile.kind === 'once') {
        return lost || (s.state === 'done' ? 'geschafft am ' + fmtDay(tile.log[0].at) : s.state === 'missed' ? 'nicht geschafft' : 'offen');
    }
    const what = tile.kind === 'months' ? ' Monaten' : tile.kind === 'steps' ? (s.need === 1 ? ' Schritt' : ' Schritten') : unit;
    if (!s.need) return lost || 'noch keine Schritte';
    return have + ' von ' + need + what + (lost ? ', ' + lost : s.state === 'done' ? ', geschafft' : s.state === 'missed' ? ', nicht geschafft' : '');
}

/** Die erreichten Bingos als [{ kind, line }], höchstens eins je Art. Es zählt die Linie, die
 *  zuerst voll war; card.won merkt sie sich, solange sie voll bleibt, und wird hier nachgeführt. */
function bingosOf(card, year) {
    const done = card.tiles.map(t => statusOf(t, year).state === 'done'), won = card.won;
    const full = line => !!line && line.every(i => done[i]);
    return Object.keys(BINGOS).filter(kind => {
        if (!full(LINES[kind][won[kind]])) won[kind] = LINES[kind].findIndex(full);
        return won[kind] >= 0;
    }).map(kind => ({ kind, line: LINES[kind][won[kind]] }));
}

/** Steckt in diesem Bingo ein ausgetauschtes Feld? */
function isCheated(card, bingo) { return bingo.line.some(i => card.tiles[i].under.length); }

function place(i) { return LETTERS[i % SIZE] + (Math.floor(i / SIZE) + 1); }

/** Die Plätze, an denen noch etwas fehlt: der Text oder bei „in Schritten“ die Schritte. Ab dem Mischen ließe
 *  sich das nicht mehr nachtragen, und ein Feld ohne Schritte wäre nie zu schaffen. */
function gapsOf(tiles) {
    return tiles.map((t, i) => i).filter(i => !tiles[i].text || (tiles[i].kind === 'steps' && !tiles[i].steps.length));
}

/** Mischt und liefert, von welchem Platz jedes Feld kam; null, wenn noch etwas fehlt oder das Spiel schon läuft. */
function shuffleCard(card) {
    if (card.locked || gapsOf(card.tiles).length) return null;
    const from = card.tiles.map((t, i) => i);
    for (let i = from.length - 1; i > 0; i--) {
        const k = Math.floor(Math.random() * (i + 1));
        [from[i], from[k]] = [from[k], from[i]];
    }
    card.tiles = from.map(i => card.tiles[i]);
    card.mixed = true;
    return from;
}

/** Zurück zum Ausfüllen: Die Felder sind wieder zu bearbeiten, vor dem Start muss erneut gemischt werden. */
function unmixCard(card) { if (!card.locked) card.mixed = false; }

/** Startet das Spiel, sobald gemischt ist. */
function startCard(card) { if (card.mixed && !card.locked) card.locked = today(); }

/** Klebt fresh über das Feld; das bisherige bleibt samt Stand darunter. */
function swapTile(card, i, fresh, at) {
    const old = card.tiles[i], under = old.under;
    delete old.under;
    old.swapped = at;
    fresh.under = under.concat([old]);
    card.tiles[i] = fresh;
}

/** Nimmt die oberste Schicht wieder ab. */
function unswapTile(card, i) {
    const under = card.tiles[i].under, old = under.pop();
    if (!old) return;
    delete old.swapped;
    old.under = under;
    card.tiles[i] = old;
}

/** Geänderte Schrittliste; Haken bleiben beim gleichen Text, sonst beim gleichen Platz. */
function mergeSteps(old, texts) {
    const used = new Set();
    const exact = texts.map(text => {
        const k = old.findIndex((s, i) => !used.has(i) && s.text === text);
        if (k < 0) return null;
        used.add(k);
        return { text, at: old[k].at };
    });
    return exact.map((s, i) => {
        if (s) return s;
        const same = old[i] && !used.has(i);
        if (same) used.add(i);
        return { text: texts[i], at: same ? old[i].at : '' };
    });
}
