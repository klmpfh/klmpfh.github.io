/* Bingo of the Year – Datenmodell, Regeln und Speicherung (localStorage), ohne Oberfläche.
 *
 * Aufbau unter STORE_KEY:
 *   { version: 3, adopted: [Prüfsummen], cards: [{ name, start, end, tiles: [25 Felder], mixed, locked, won }, …] }
 *  - cards: beliebig viele Scheine in der Reihenfolge, in der sie entstanden sind, im Speicher mindestens einer.
 *  - name: nur einmal vergeben (findCard), daran hängen auch Auswahl und Import.
 *  - start, end: erster und letzter Tag des Scheins, jeder auch ''. Nur dazwischen (isOn) wird gespielt, also abgehakt
 *    und ausgetauscht. Die Felder zu bearbeiten und zu mischen hängt nicht am Zeitraum. Danach (isOver) steht das
 *    Ergebnis fest: Was zum Vermeiden ist und gehalten hat, zählt, was zum Schaffen ist und offen blieb, ist nicht
 *    geschafft. Ohne Ende bleibt beides offen.
 *  - adopted: Prüfsummen der Texte unter OLD_KEYS, die schon übernommen sind, siehe adoptOld().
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

const STORE_KEY = 'klmpfh-boty-3';
/** Frühere Fassungen, die jüngste zuerst. In beiden hingen die Scheine an einem Jahr: mehrere mit Namen, davor einer ohne. */
const OLD_KEYS = ['klmpfh-boty-2', 'klmpfh-boty'];
const DEFAULT_NAME = 'Bingo-Schein';
const NAME_MAX = 50;                    // bis zur zweiten Fassung 40, so passt das Jahr immer noch dahinter
const DAY_MIN = '2000-01-01', DAY_MAX = '2199-12-31';       // für Datumsfelder, sonst nehmen sie auch Jahre wie 0002 an
const SIZE = 5;
const COUNT = SIZE * SIZE;
const LETTERS = ['B', 'I', 'N', 'G', 'O'];
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** bad = Vermeiden: bleibt bis zum Ende des Scheins offen und kann vorher nur verloren gehen. */
const KINDS = {
    once:   { label: 'Einmal abhaken', info: 'Ein Haken genügt.' },
    count:  { label: 'Zählen bis zum Ziel', info: 'Zählt hoch, bis das Ziel erreicht ist. Auch für Mengen mit Einheit.' },
    months: { label: 'Jeden Monat', info: 'Zwölf Haken, einer je Monat. Für kürzere Bingos passt „Zählen bis zum Ziel“.' },
    steps:  { label: 'In Schritten', info: 'Geschafft, wenn jeder Schritt abgehakt ist.' },
    avoid:  { label: 'Gar nicht', bad: true, info: 'Bleibt offen, bis der Schein zu Ende ist. Passiert es doch, ist das Feld verloren.' },
    limit:  { label: 'Höchstens', bad: true, info: 'Jedes Mal wird mitgezählt. Erst über der Grenze ist das Feld verloren, sonst zählt es, wenn der Schein zu Ende ist.' }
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

function isEarly(card) { return !!card.start && today() < card.start; }
function isOver(card) { return !!card.end && today() > card.end; }
function isOn(card) { return !isEarly(card) && !isOver(card); }

/** Ganze Tage von einem Tag bis zu einem anderen. */
function daysBetween(from, to) {
    const num = at => { const [y, m, d] = at.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
    return num(to) - num(from);
}

/** Dasselbe in Monaten, angebrochene anteilig. */
function monthsBetween(from, to) {
    const num = at => { const [y, m, d] = at.split('-').map(Number); return y * 12 + m + d / new Date(Date.UTC(y, m, 0)).getUTCDate(); };
    return num(to) - num(from);
}

/** Vergangene ganze Tage in %, gerechnet ab dem ersten Tag des Scheins, ohne ihn ab dem Spielstart; null, wenn einer der Tage fehlt. */
function percentOf(card) {
    const from = card.start || card.locked;
    return from && card.end ? Math.floor(daysBetween(from, today()) / (daysBetween(from, card.end) + 1) * 100) : null;
}

/** "3. März", außerhalb des laufenden Jahres mit Jahreszahl. */
function fmtDay(at) {
    const year = at.slice(0, 4);
    return Number(at.slice(8)) + '. ' + MONTH_NAMES[Number(at.slice(5, 7)) - 1] + (year === today().slice(0, 4) ? '' : ' ' + year);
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
    const locked = tiles.every(t => t.text) ? day(c.locked) : '', start = day(c.start), end = day(c.end);
    return {
        name: line(c.name, NAME_MAX) || DEFAULT_NAME,
        start: end && start > end ? '' : start,
        end,
        tiles, locked,
        mixed: (c.mixed === true || c.shuffles > 0) && !gapsOf(tiles).length,       // shuffles: ältere Fassung, zählte mit
        won: Object.fromEntries(Object.keys(BINGOS).map(k => [k, c.won && LINES[k][c.won[k]] ? c.won[k] : -1]))
    };
}

/** Liste von Scheinen aus beliebigen Daten, auch aus den früheren Fassungen nach Jahren. */
function cleanCards(raw) {
    const out = [];
    if (Array.isArray(raw)) raw.forEach(x => addCard(out, cleanCard(x)));
    else Object.keys(raw && typeof raw === 'object' ? raw : {}).filter(y => /^(19|20|21)\d\d$/.test(y)).sort().forEach(year => {
        (Array.isArray(raw[year]) ? raw[year] : [raw[year]]).forEach(x => {
            const card = cleanCard(x);
            if (card.name === DEFAULT_NAME && isBlankCard(card)) return;        // war nur der Platzhalter für das Jahr
            card.name = withYear(card.name, year);
            card.start = year + '-01-01';
            card.end = year + '-12-31';
            addCard(out, card);
        });
    });
    return out;
}

/** So heißt ein Schein aus den früheren Fassungen jetzt: mit seinem Jahr im Namen. */
function withYear(name, year) { return name.includes(year) ? name : name.slice(0, NAME_MAX - 5).trim() + ' ' + year; }

function isBlankCard(card) { return card.tiles.every(t => !t.text && !t.under.length); }

/* ---------- Scheine ---------- */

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

/** Nur der leere Schein, der von selbst da ist? */
function isPlaceholder(list) { return list.length === 1 && list[0].name === DEFAULT_NAME && !list[0].start && !list[0].end && isBlankCard(list[0]); }

/** Übernimmt die Vorhaben eines anderen Scheins, ohne dessen Stand. Bei überklebten zählt das oberste. */
function copyPlans(card, from) {
    card.tiles = from.tiles.map(({ text, short, note, kind, target, unit, steps }) =>
        cleanTile({ text, short, note, kind, target, unit, steps: steps.map(s => ({ text: s.text })) }));
}

/* ---------- Speichern ---------- */

let store = { version: 3, adopted: [], cards: [] };

function checksum(text) {
    let n = 0;
    for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) | 0;
    return text.length + ':' + n;
}

/** Übernimmt Scheine einer früheren Fassung und lässt sie unter ihrem Schlüssel unverändert liegen. Steht dort später
 *  etwas anderes (ein Tab lief noch mit der alten Fassung, ein altes Backup wurde zurückgespielt), kommt
 *  das als weiterer Schein dazu, statt etwas zu ersetzen. */
function adoptOld(text) {
    store.adopted.push(checksum(text));     // zuerst, damit Unlesbares nicht bei jedem Öffnen wieder gemeldet wird
    const data = JSON.parse(text);
    if (typeof data.adopted === 'string') store.adopted.push(data.adopted);     // hatte die zweite Fassung schon von der ersten
    const key = c => JSON.stringify(Object.assign({}, c, { start: '' }));       // den ersten Tag gab es beim Übernehmen zuerst noch nicht
    const known = new Set(store.cards.map(key));
    cleanCards(data.cards).forEach(c => { if (!known.has(key(c))) addCard(store.cards, c); });
}

/** readable: false, wenn Gespeichertes unlesbar war (es bleibt dann unter dem Schlüssel + '-defekt' liegen).
 *  converted: true, wenn aus einer früheren Fassung etwas dazukam, das noch nicht gespeichert ist. */
function loadStore() {
    let readable = true, converted = false;
    const read = (key, use) => {
        let text = null;
        try {
            text = localStorage.getItem(key);
            if (text) use(text);
        } catch (e) {
            readable = false;
            try { if (text) localStorage.setItem(key + '-defekt', text); } catch (e2) { /* Speicher gesperrt */ }
        }
    };
    store = { version: 3, adopted: [], cards: [] };
    read(STORE_KEY, text => {
        const data = JSON.parse(text);
        store.cards = cleanCards(data.cards);
        store.adopted = arr(data.adopted).map(x => str(x, 40));
    });
    OLD_KEYS.forEach(key => read(key, text => {
        if (store.adopted.includes(checksum(text))) return;
        converted = true;
        adoptOld(text);
    }));
    if (!store.cards.length) store.cards.push(cleanCard(null));
    return { readable, converted };
}

/** Alle Scheine, ohne den Platzhalter: Der entsteht beim nächsten Mal genauso wieder. */
function keptCards() { return isPlaceholder(store.cards) ? [] : store.cards; }

/** false, wenn der Browser nicht speichern kann. */
function saveStore() {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ version: 3, adopted: store.adopted.slice(-20), cards: keptCards() }));
        return true;
    } catch (e) {
        return false;
    }
}

/** Nach dem Löschen eines Scheins sollen auch die Kopien aus früheren Fassungen weg sein, aber erst, wenn der Rest sicher gespeichert ist. */
function dropOld() {
    if (!saveStore()) return;
    OLD_KEYS.forEach(key => localStorage.removeItem(key));
    store.adopted = [];
    saveStore();
}

function exportData() {
    return { app: 'boty', version: 3, exportedAt: new Date().toISOString(), cards: cleanCards(keptCards()) };
}

/** Text einer Exportdatei, auch aus früheren Fassungen → Liste von Scheinen, oder null, wenn keine darin sind. */
function readImport(text) {
    try {
        const data = JSON.parse(text);
        const cards = data && data.app === 'boty' ? cleanCards(data.cards) : [];
        return cards.length ? cards : null;
    } catch (e) {
        return null;
    }
}

/** Die Namen der Scheine, die ein Import ersetzen würde. */
function importClashes(cards) {
    return cards.filter(c => {
        const mine = findCard(store.cards, c.name);
        return mine && !isBlankCard(mine) && !isBlankCard(c);
    }).map(c => c.name);
}

/** Übernimmt Scheine: gleicher Name wird ersetzt, der Rest kommt dazu. Leere ersetzen nichts. */
function importCards(cards) {
    const list = store.cards = isPlaceholder(store.cards) ? [] : store.cards;
    cards.forEach(c => {
        const mine = findCard(list, c.name);
        if (!mine) list.push(c);
        else if (!isBlankCard(c)) list[list.indexOf(mine)] = c;
    });
}

/* ---------- Regeln ---------- */

function sum(entries) { return round2(entries.reduce((s, e) => s + e.n, 0)); }

/** Stand eines Felds: state 'empty' | 'open' | 'done' | 'lost' | 'missed' (Schein vorbei, nicht
 *  geschafft), dazu have von need. need 0 heißt: Es gibt nichts zu zählen. */
function statusOf(tile, card) {
    const kind = tile.kind, over = isOver(card);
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

function statusText(tile, card) {
    const s = statusOf(tile, card), unit = tile.unit ? ' ' + tile.unit : '';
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
function bingosOf(card) {
    const done = card.tiles.map(t => statusOf(t, card).state === 'done'), won = card.won;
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

/** Startet das Spiel, sobald gemischt ist, aber nur im Zeitraum des Scheins. */
function startCard(card) { if (card.mixed && !card.locked && isOn(card)) card.locked = today(); }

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
