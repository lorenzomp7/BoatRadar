// Lotto C (media-4, punti 30, 60, 77): etichette con i nomi delle navi, funzioni pure di public/ais-logic.js (sezione
// «Lotto C (media-4, punti 30, 60, 77)»). Dimensione stimata senza misurare il testo, rettangolo dell'etichetta attorno al
// simbolo, sovrapposizioni e declutter (confronto a coppie o griglia, stesso risultato). Pagina: test/pagina-etichette.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { rgb, ratio, tileFilter } = require('./colori');
const { LABEL, estimateLabelSize, labelRect, rectsOverlap, declutter } = AL;

// generatore con seme fisso (LCG): stessi numeri a ogni esecuzione
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }
// navi a caso in w × h px: simbolo di raggio 4-10 px, nome di 4-20 caratteri, punteggio a caso
function harbour(n, seed, w = 1000, h = 800) {
  const r = rng(seed), items = [], obstacles = [];
  for (let i = 0; i < n; i++) {
    const mmsi = 247000000 + i, x = r() * w, y = r() * h, rad = 4 + r() * 6;
    const lines = ['N'.repeat(4 + Math.floor(r() * 17))];
    items.push({ mmsi, x, y, r: rad, size: estimateLabelSize(lines), score: Math.floor(r() * 6) });
    obstacles.push({ x: x - rad, y: y - rad, w: 2 * rad, h: 2 * rad, mmsi });
  }
  return { items, obstacles };
}
const placed = res => [...res.values()].map(v => v.rect);

test('punto 30: costanti del piano (decisione 9)', () => {
  assert.equal(LABEL.zoomOptional, 13);
  assert.equal(LABEL.charW, 6.6);
  assert.equal(LABEL.lineH, 13);
  assert.equal(LABEL.maxChars, 24);
  assert.deepEqual(LABEL.cell, { w: 80, h: 20 });
  assert.equal(LABEL.pairwiseMax, 200);
  assert.equal(LABEL.maxItems, 1500);
});

test('punto 30: estimateLabelSize, righe × 13 + 4 e caratteri × 6,6 + 6 (al più 24 caratteri)', () => {
  assert.deepEqual(estimateLabelSize(['ABCDEFGHIJ']), { w: Math.ceil(10 * 6.6 + 6), h: 17 });
  // nome lungo: contato al più 24 caratteri
  assert.deepEqual(estimateLabelSize(['X'.repeat(40)]), { w: Math.ceil(24 * 6.6 + 6), h: 17 });
  // tre righe: la più lunga decide la larghezza
  assert.deepEqual(estimateLabelSize(['LAGUNA PRIMA', '11,2 kn', '→ VENEZIA']), { w: Math.ceil(12 * 6.6 + 6), h: 3 * 13 + 4 });
  // emoji contate come un carattere (codepoint), mai eccezioni
  assert.equal(estimateLabelSize(['⛵ Prova']).w, Math.ceil(7 * 6.6 + 6));
  assert.deepEqual(estimateLabelSize([]), { w: 0, h: 0 });
  assert.deepEqual(estimateLabelSize(null), { w: 0, h: 0 });
});

test('punto 30: labelRect fuori dal cerchio del simbolo, nel quadrante della posizione', () => {
  const a = { x: 100, y: 100, r: 10 }, s = { w: 50, h: 17 };
  const tr = labelRect('tr', a, s), tl = labelRect('tl', a, s), bl = labelRect('bl', a, s), br = labelRect('br', a, s);
  assert.ok(tr.x > 100 && tr.y + tr.h < 100, JSON.stringify(tr));
  assert.ok(tl.x + tl.w < 100 && tl.y + tl.h < 100, JSON.stringify(tl));
  assert.ok(bl.x + bl.w < 100 && bl.y > 100, JSON.stringify(bl));
  assert.ok(br.x > 100 && br.y > 100, JSON.stringify(br));
  for (const r of [tr, tl, bl, br]) {
    assert.equal(r.w, 50); assert.equal(r.h, 17);
    // l'angolo più vicino al centro sta fuori dal cerchio di raggio r
    const cx = Math.max(r.x, Math.min(100, r.x + r.w)), cy = Math.max(r.y, Math.min(100, r.y + r.h));
    assert.ok(Math.hypot(cx - 100, cy - 100) > 10, JSON.stringify(r));
  }
});

test('punto 30: rectsOverlap con e senza margine', () => {
  const a = { x: 0, y: 0, w: 10, h: 10 };
  assert.equal(rectsOverlap(a, { x: 5, y: 5, w: 10, h: 10 }), true);
  assert.equal(rectsOverlap(a, { x: 10, y: 0, w: 10, h: 10 }), false, 'bordo contro bordo');
  assert.equal(rectsOverlap(a, { x: 12, y: 0, w: 10, h: 10 }), false);
  assert.equal(rectsOverlap(a, { x: 12, y: 0, w: 10, h: 10 }, 3), true, 'entro il margine');
  assert.equal(rectsOverlap(a, { x: 0, y: 11, w: 10, h: 10 }, 0), false);
});

test('punto 30: due etichette sovrapposte → resta la più importante; due lontane → tutte e due', () => {
  const size = estimateLabelSize(['NAVE LUNGA']);
  const near = [{ mmsi: 1, x: 100, y: 100, r: 6, size, score: 1 }, { mmsi: 2, x: 104, y: 102, r: 6, size, score: 3 }];
  const res = declutter(near);
  assert.deepEqual([...res.keys()], [2]);
  const far = [{ mmsi: 1, x: 100, y: 100, r: 6, size, score: 1 }, { mmsi: 2, x: 600, y: 500, r: 6, size, score: 3 }];
  assert.deepEqual([...declutter(far).keys()].sort(), [1, 2]);
  // a pari punteggio vince l'MMSI più basso (risultato stabile)
  const tie = declutter(near.map(i => ({ ...i, score: 2 })));
  assert.deepEqual([...tie.keys()], [1]);
});

test('punto 30: etichetta sopra il simbolo di un\'altra nave → nascosta; il proprio simbolo non conta', () => {
  const size = estimateLabelSize(['NAVE']), a = { mmsi: 1, x: 100, y: 100, r: 6, size, score: 5 };
  const rect = labelRect('tr', a, size);
  const other = { x: rect.x + 5, y: rect.y + 2, w: 8, h: 8, mmsi: 2 };
  assert.equal(declutter([a], { obstacles: [other] }).size, 0);
  const own = { x: 94, y: 94, w: 12, h: 12, mmsi: 1 };
  assert.equal(declutter([a], { obstacles: [own] }).size, 1);
});

test('punto 30: porto affollato, 1000 navi a caso → nessuna coppia di etichette sovrapposta, nessuna sopra un simbolo', () => {
  const { items, obstacles } = harbour(1000, 7);
  const res = declutter(items, { obstacles });
  const rects = placed(res);
  assert.ok(rects.length > 20, `${rects.length} etichette`);
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++) assert.equal(rectsOverlap(rects[i], rects[j]), false, `${i} e ${j} sovrapposte`);
  for (const [mmsi, v] of res)
    for (const o of obstacles) if (o.mmsi !== mmsi) assert.equal(rectsOverlap(v.rect, o), false, `${mmsi} sopra il simbolo di ${o.mmsi}`);
});

test('punto 30: confronto a coppie e griglia danno lo stesso risultato (150 e 500 navi, seme fisso)', () => {
  for (const [n, seed] of [[150, 3], [500, 11], [500, 12]]) {
    const { items, obstacles } = harbour(n, seed);
    const a = declutter(items, { obstacles, strategy: 'pairs' }), b = declutter(items, { obstacles, strategy: 'grid' });
    assert.deepEqual([...a.entries()].sort((x, y) => x[0] - y[0]), [...b.entries()].sort((x, y) => x[0] - y[0]), `${n} navi`);
    assert.deepEqual([...declutter(items, { obstacles }).entries()].sort((x, y) => x[0] - y[0]), [...a.entries()].sort((x, y) => x[0] - y[0]), 'auto');
  }
});

test('punto 30: stesso ingresso → stesso risultato, anche in ordine diverso; mai eccezioni', () => {
  const { items, obstacles } = harbour(300, 5);
  const a = declutter(items, { obstacles }), b = declutter([...items].reverse(), { obstacles: [...obstacles].reverse() });
  assert.deepEqual([...a.entries()].sort((x, y) => x[0] - y[0]), [...b.entries()].sort((x, y) => x[0] - y[0]));
  assert.equal(declutter(null).size, 0);
  assert.equal(declutter([{ mmsi: 1, x: NaN, y: 0, r: 4, size: { w: 10, h: 10 } }, null]).size, 0);
});

test('punto 30: colori del testo ≥ 4,5:1 sull\'alone, sul fondo e sulla mappa invertita', () => {
  const bg = { alone: rgb(LABEL.halo), 'senza tile': rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')), mare: tileFilter(rgb('#aad3df')),
    bosco: tileFilter(rgb('#add19e')), residenziale: tileFilter(rgb('#e0dfdf')), strada: tileFilter(rgb('#ffffff')) };
  assert.equal(LABEL.text, '#e6edf3');
  assert.equal(LABEL.selText, '#ffc83d');
  for (const c of [LABEL.text, LABEL.selText])
    for (const [k, v] of Object.entries(bg)) assert.ok(ratio(rgb(c), v) >= 4.5, `${c} su ${k}: ${ratio(rgb(c), v).toFixed(2)}`);
});
