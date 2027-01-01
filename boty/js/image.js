/* Bingo of the Year – zeichnet den Schein als Bild zum Teilen (Canvas, nichts verlässt den Browser).
 *
 * Immer in hellen Farben, unabhängig vom Design der Seite. Welche Vorhaben lesbar sind,
 * bestimmt texts: 'bingo' (nur Felder in einem Bingo), 'all' oder 'none'.
 */
'use strict';

const IMAGE = { w: 1080, h: 1380, font: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif' };

/** Überschrift zu den erreichten Bingos. */
function bingoTitle(bingos) {
    return bingos.some(b => b.kind === 'full') ? 'Ganzer Schein!' : bingos.length === 1 ? 'Bingo!' : bingos.length + ' Bingos!';
}

/** Text in Zeilen der Breite width. Zu lange Wörter werden getrennt, mit whole = true
 *  stattdessen null geliefert. Die Schrift muss in ctx schon eingestellt sein. */
function wrapText(ctx, text, width, whole) {
    const fits = s => ctx.measureText(s).width <= width, lines = [];
    let now = '';
    for (let word of text.split(' ')) {
        if (now && fits(now + ' ' + word)) { now += ' ' + word; continue; }
        if (now) lines.push(now);
        while (!fits(word)) {
            if (whole) return null;
            const chars = Array.from(word);
            let n = chars.length - 1;
            while (n > 1 && !fits(chars.slice(0, n).join('') + '-')) n--;
            lines.push(chars.slice(0, n).join('') + '-');
            word = chars.slice(n).join('');
        }
        now = word;
    }
    return lines.concat(now);
}

/** Schreibt text mittig um (0, 0), so groß wie in w × h möglich. */
function drawFitted(ctx, text, w, h) {
    let size, lines;
    const attempt = (from, to, whole) => {
        for (size = from; size >= to; size--) {
            ctx.font = '600 ' + size + 'px ' + IMAGE.font;
            lines = wrapText(ctx, text, w, whole);
            if (lines && lines.length * size * 1.15 <= h) return true;
        }
        return false;
    };
    if (!attempt(30, 20, true) && !attempt(26, 17, false)) {
        size = 17;
        lines = lines.slice(0, Math.floor(h / (size * 1.15)));
        lines[lines.length - 1] = lines[lines.length - 1].replace(/.-?$/u, '…');
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => ctx.fillText(l, 0, (i - (lines.length - 1) / 2) * size * 1.15));
}

/** Liefert ein fertig gezeichnetes <canvas>. hue = Farbton der Seite. */
function drawBingo(card, year, texts, hue) {
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
    canvas.width = IMAGE.w;
    canvas.height = IMAGE.h;
    const accent = 'hsl(' + hue + ', 75%, 34%)', strong = 'hsl(' + hue + ', 72%, 25%)', dab = 'hsl(' + hue + ', 75%, 84%)';
    const bingos = bingosOf(card, year), lucky = new Set(bingos.flatMap(b => b.line)), tiles = card.tiles;
    const states = tiles.map(t => statusOf(t, year).state), count = s => states.filter(x => x === s).length;
    const cheated = bingos.filter(b => isCheated(card, b)).length;

    const box = (x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
    const write = (text, x, y, font, color, align) => {
        ctx.font = font + ' ' + IMAGE.font;
        ctx.fillStyle = color;
        ctx.textAlign = align || 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(text, x, y);
    };
    const check = (x, y, r, color, width) => {
        ctx.beginPath();
        ctx.moveTo(x - r, y + r * 0.1);
        ctx.lineTo(x - r * 0.3, y + r * 0.75);
        ctx.lineTo(x + r, y - r * 0.7);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.stroke();
    };

    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, IMAGE.w, IMAGE.h);
    write(bingoTitle(bingos), 54, 138, '900 112px', '#fff');
    // Der Name des Scheins steht dabei, außer es soll gar nichts Eigenes zu lesen sein.
    const sub = 'Bingo of the Year ' + year + (card.name === DEFAULT_NAME || texts === 'none' ? '' : ' · ' + card.name);
    let subSize = 41;
    do ctx.font = '700 ' + --subSize + 'px ' + IMAGE.font; while (subSize > 20 && ctx.measureText(sub).width > IMAGE.w - 116);
    write(sub, 58, 208, '700 ' + subSize + 'px', 'rgba(255, 255, 255, 0.85)');

    // Schein
    const pad = 34, gap = 14, left = 50 + pad, size = (IMAGE.w - 100 - 2 * pad - (SIZE - 1) * gap) / SIZE, top = 240 + 108;
    ctx.fillStyle = '#fff';
    box(50, 240, IMAGE.w - 100, 108 + SIZE * size + (SIZE - 1) * gap + pad, 28);
    ctx.fill();
    LETTERS.forEach((l, c) => write(l, left + c * (size + gap) + size / 2, 240 + 84, '900 64px', strong, 'center'));

    tiles.forEach((t, i) => {
        const s = states[i], bingo = lucky.has(i), done = s === 'done', half = size / 2;
        const text = t.text && (texts === 'all' || (texts === 'bingo' && bingo)) ? t.short || t.text : '';
        ctx.save();
        ctx.translate(left + (i % SIZE) * (size + gap) + half, top + Math.floor(i / SIZE) * (size + gap) + half);

        let r = half;       // halbe Kante des Felds, das obenauf liegt
        if (t.under.length) {
            box(-half, -half, size, size, 16);
            ctx.fillStyle = '#d4d4d8';
            ctx.fill();
            ctx.save();
            ctx.clip();
            ctx.beginPath();
            for (let x = -size; x < size * 2; x += 13) { ctx.moveTo(x - half, half); ctx.lineTo(x + half, -half); }
            ctx.strokeStyle = '#a1a1aa';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.restore();
            ctx.rotate((i % 2 ? 3.2 : -3.2) * Math.PI / 180);
            r = half * 0.91;
        }
        box(-r, -r, 2 * r, 2 * r, t.under.length ? 5 : 16);
        ctx.fillStyle = bingo ? accent : s === 'lost' ? '#fef2f2' : s === 'empty' ? '#fafafa' : '#fff';
        ctx.fill();
        ctx.strokeStyle = bingo ? accent : s === 'lost' ? '#dc2626' : '#d4d4d8';
        ctx.lineWidth = 2;
        ctx.stroke();

        if (done) {
            ctx.beginPath();
            ctx.ellipse(0, 0, r * 0.86, r * 0.83, 0.5, 0, 2 * Math.PI);
            ctx.fillStyle = bingo ? 'rgba(255, 255, 255, 0.16)' : dab;
            ctx.fill();
        }
        if (s === 'lost') {
            const d = r * 0.72;
            ctx.beginPath();
            ctx.moveTo(-d, -d); ctx.lineTo(d, d); ctx.moveTo(d, -d); ctx.lineTo(-d, d);
            ctx.strokeStyle = 'rgba(220, 38, 38, 0.4)';
            ctx.lineWidth = 9;
            ctx.lineCap = 'round';
            ctx.stroke();
        }
        if (t.under.length) {
            ctx.fillStyle = 'rgba(245, 200, 66, 0.85)';
            ctx.fillRect(-32, -r - 11, 64, 21);
        }
        if (text) {
            ctx.fillStyle = bingo ? '#fff' : s === 'lost' ? '#71717a' : '#18181b';
            drawFitted(ctx, text, 2 * r - 16, 2 * r - 26);
        } else if (done) {
            check(0, 0, r * 0.38, bingo ? '#fff' : strong, 13);
        }
        if (text && done) {
            ctx.beginPath();
            ctx.arc(r - 6, -r + 6, 19, 0, 2 * Math.PI);
            ctx.fillStyle = accent;
            ctx.fill();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 4;
            ctx.stroke();
            check(r - 6, -r + 6, 8, '#fff', 5);
        }
        ctx.restore();
    });

    const foot = IMAGE.h - 32;
    write(count('done') + ' von ' + (COUNT - count('empty')) + ' geschafft', 58, foot, '700 36px', '#fff');
    if (cheated) write(cheated === bingos.length ? 'geschummelt' : 'davon ' + cheated + ' geschummelt', IMAGE.w - 58, foot, '600 32px', 'rgba(255, 255, 255, 0.85)', 'right');
    return canvas;
}
