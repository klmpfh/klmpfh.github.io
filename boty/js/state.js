/* Bingo of the Year – Datenmodell, Regeln und Speicherung (localStorage), ohne Oberfläche.
 *
 * Aufbau unter STORE_KEY:
 *   { version: 2, adopted, cards: { '2027': [{ name, tiles: [25 Felder], mixed, locked, won }, …] } }
 *  - cards: je Jahr beliebig viele Scheine in der Reihenfolge, in der sie entstanden sind. Jahre, in denen
 *    noch nichts passiert ist, fehlen; cardsOf() gibt ihnen leere Scheine mit den Namen aus dem letzten Jahr davor.
 *  - name: im selben Jahr nur einmal vergeben (findCard), daran hängen auch Auswahl und Import.
 *  - adopted: Prüfsumme des Texts unter OLD_KEY, der schon übernommen ist, siehe adoptOld().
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

const STORE_KEY = 'klmpfh-boty-2';
const OLD_KEY = 'klmpfh-boty';          // erste Fassung: ein Schein je Jahr, ohne Namen
const DEFAULT_NAME = 'Bingo-Schein';
const NAME_MAX = 40;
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
        name: line(c.name, NAME_MAX) || DEFAULT_NAME,
        tiles, locked,
        mixed: (c.mixed === true || c.shuffles > 0) && !gapsOf(tiles).length,       // shuffles: ältere Fassung, zählte mit
        won: Object.fromEntries(Object.keys(BINGOS).map(k => [k, c.won && LINES[k][c.won[k]] ? c.won[k] : -1]))
    };
}

/** Scheine je Jahr aus beliebigen Daten, auch aus der ersten Fassung mit einem Schein je Jahr. */
function cleanCards(raw) {
    const out = {};
    Object.keys(raw && typeof raw === 'object' ? raw : {}).forEach(year => {
        if (!/^(19|20|21)\d\d$/.test(year)) return;
        const list = [], named = Array.isArray(raw[year]);
        (named ? raw[year] : [raw[year]]).forEach(x => {
            const card = cleanCard(x);
            if (named || !isBlankCard(card)) addCard(list, card);
        });
        if (list.length) out[year] = list;
    });
    return out;
}

function isBlankCard(card) { return card.tiles.every(t => !t.text && !t.under.length); }

/* ---------- Scheine eines Jahres ---------- */

function findCard(list, name) { return list.find(c => c.name.toLowerCase() === name.toLowerCase()); }

/** Hängt den Schein an; ist sein Name schon vergeben, bekommt er eine Nummer dazu. */
function addCard(list, card) {
    const name = card.name;
    for (let n = 2; findCard(list, card.name); n++) card.name = name.slice(0, NAME_MAX - 4).trim() + ' ' + n;
    list.push(card);
    return card;
}

/** Nimmt den Schein heraus. Ganz ohne geht es nicht, statt des letzten bleibt ein leerer. */
function removeCard(list, card) {
    const i = list.indexOf(card);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) list.push(cleanCard(null));
}

/** Jahre vor year, in denen es Scheine gibt, das jüngste zuerst. */
function yearsBefore(year) { return Object.keys(store.cards).map(Number).filter(y => y < year).sort((a, b) => b - a); }

/** So beginnt ein Jahr: mit den Namen aus dem letzten Jahr davor, aber leer. */
function freshCards(year) {
    const last = yearsBefore(year)[0];
    return last ? store.cards[last].map(c => cleanCard({ name: c.name })) : [cleanCard(null)];
}

/** Alle Scheine eines Jahres, mindestens einer. Ein frisches Jahr liegt nur in fresh, bis keepYear() es übernimmt. */
function cardsOf(year) {
    if (store.cards[year]) return store.cards[year];
    if (!fresh || fresh.year !== year) fresh = { year, list: freshCards(year) };
    return fresh.list;
}

/** Ab jetzt hat das Jahr seine eigenen Scheine. */
function keepYear(year) {
    store.cards[year] = cardsOf(year);
    fresh = null;       // könnte von diesem Jahr geerbt haben
}

/** Der jüngste frühere Schein mit demselben Namen und Vorhaben darauf, als { year, card }, sonst null. */
function ancestorOf(card, year) {
    for (const y of yearsBefore(year)) {
        const old = findCard(store.cards[y], card.name);
        if (old && !isBlankCard(old)) return { year: y, card: old };
    }
    return null;
}

/** Übernimmt die Vorhaben eines anderen Scheins, ohne dessen Stand. Bei überklebten zählt das oberste. */
function copyPlans(card, from) {
    card.tiles = from.tiles.map(({ text, short, note, kind, target, unit, steps }) =>
        cleanTile({ text, short, note, kind, target, unit, steps: steps.map(s => ({ text: s.text })) }));
}

/* ---------- Speichern ---------- */

let store = { version: 2, adopted: '', cards: {} };
let fresh = null;           // { year, list } für ein Jahr, in dem noch nichts passiert ist

function checksum(text) {
    let n = 0;
    for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) | 0;
    return text.length + ':' + n;
}

/** Übernimmt Scheine der ersten Fassung und lässt sie unter OLD_KEY unverändert liegen. Steht dort später
 *  etwas anderes (ein Tab lief noch mit der alten Fassung, ein altes Backup wurde zurückgespielt), kommt
 *  das als weiterer Schein dazu, statt etwas zu ersetzen. */
function adoptOld(text) {
    store.adopted = checksum(text);     // zuerst, damit Unlesbares nicht bei jedem Öffnen wieder gemeldet wird
    const cards = cleanCards(JSON.parse(text).cards);
    Object.keys(cards).forEach(y => cards[y].forEach(c => addCard(store.cards[y] || (store.cards[y] = []), c)));
}

/** false, wenn Gespeichertes unlesbar war (es bleibt dann unter dem Schlüssel + '-defekt' liegen). */
function loadStore() {
    let ok = true;
    const read = (key, use) => {
        let text = null;
        try {
            text = localStorage.getItem(key);
            if (text) use(text);
        } catch (e) {
            ok = false;
            try { if (text) localStorage.setItem(key + '-defekt', text); } catch (e2) { /* Speicher gesperrt */ }
        }
    };
    store = { version: 2, adopted: '', cards: {} };
    fresh = null;
    read(STORE_KEY, text => {
        const data = JSON.parse(text);
        store.cards = cleanCards(data.cards);
        store.adopted = str(data.adopted, 40);
    });
    read(OLD_KEY, text => { if (checksum(text) !== store.adopted) adoptOld(text); });
    return ok;
}

/** Alle Scheine außer denen aus Jahren, die beim nächsten Mal genauso leer wieder entstünden. */
function keptCards() {
    const cards = {}, names = list => list.map(c => c.name).join('\n');
    Object.keys(store.cards).forEach(y => {
        const list = store.cards[y];
        if (!list.every(isBlankCard) || names(list) !== names(freshCards(Number(y)))) cards[y] = list;
    });
    return cards;
}

/** false, wenn der Browser nicht speichern kann. */
function saveStore() {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ version: 2, adopted: store.adopted, cards: keptCards() }));
        return true;
    } catch (e) {
        return false;
    }
}

/** Nach dem Löschen eines Scheins soll auch die Kopie aus der ersten Fassung weg sein, aber erst, wenn der Rest sicher gespeichert ist. */
function dropOld() {
    if (!saveStore()) return;
    localStorage.removeItem(OLD_KEY);
    store.adopted = '';
    saveStore();
}

function exportData() {
    return { app: 'boty', version: 2, exportedAt: new Date().toISOString(), cards: cleanCards(keptCards()) };
}

/** Text einer Exportdatei → Scheine je Jahr, oder null, wenn keine darin sind. */
function readImport(text) {
    try {
        const data = JSON.parse(text);
        const cards = data && data.app === 'boty' ? cleanCards(data.cards) : {};
        return Object.keys(cards).length ? cards : null;
    } catch (e) {
        return null;
    }
}

/** Die Scheine, die ein Import ersetzen würde, als [{ year, name }]. */
function importClashes(cards) {
    return Object.keys(cards).flatMap(year => cards[year].filter(c => {
        const mine = findCard(store.cards[year] || [], c.name);
        return mine && !isBlankCard(mine) && !isBlankCard(c);
    }).map(c => ({ year, name: c.name })));
}

/** Übernimmt Scheine: gleicher Name im selben Jahr wird ersetzt, der Rest kommt dazu. Leere ersetzen nichts. */
function importCards(cards) {
    Object.keys(cards).forEach(year => {
        let list = store.cards[year] || [];
        if (list.length === 1 && list[0].name === DEFAULT_NAME && isBlankCard(list[0])) list = [];      // war nur der Platzhalter
        store.cards[year] = list;
        cards[year].forEach(c => {
            const mine = findCard(list, c.name);
            if (!mine) list.push(c);
            else if (!isBlankCard(c)) list[list.indexOf(mine)] = c;
        });
    });
    fresh = null;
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
