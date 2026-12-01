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
  // revisione 4: 7,2 (nomi AIS tutti maiuscoli ≈ 7-7,5 px a 11 px); solo prima della misura vera della pagina
  assert.equal(LABEL.charW, 7.2);
  assert.equal(LABEL.lineH, 13);
  assert.equal(LABEL.maxChars, 24);
  assert.deepEqual(LABEL.cell, { w: 80, h: 20 });
  assert.equal(LABEL.pairwiseMax, 200);
  assert.equal(LABEL.maxItems, 1500);
});

test('punto 30: estimateLabelSize, righe × 13 + 4 e caratteri × 7,2 + 6 (al più 24 caratteri)', () => {
  assert.deepEqual(estimateLabelSize(['ABCDEFGHIJ']), { w: Math.ceil(10 * 7.2 + 6), h: 17 });
  // nome lungo: contato al più 24 caratteri
  assert.deepEqual(estimateLabelSize(['X'.repeat(40)]), { w: Math.ceil(24 * 7.2 + 6), h: 17 });
  // tre righe: la più lunga decide la larghezza
  assert.deepEqual(estimateLabelSize(['LAGUNA PRIMA', '11,2 kn', '→ VENEZIA']), { w: Math.ceil(12 * 7.2 + 6), h: 3 * 13 + 4 });
  // emoji contate come un carattere (codepoint), mai eccezioni
  assert.equal(estimateLabelSize(['⛵ Prova']).w, Math.ceil(7 * 7.2 + 6));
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

// --- punto 60: quattro posizioni e righe a scelta ---------------------------------------------------------------------
const { LABEL_POS, labelCandidates, LABEL_FIELDS, labelLines, parseLabelPrefs } = AL;

test('punto 60: posizioni dalla parte opposta alla rotta, poi le altre a giro bl → tl → tr → br', () => {
  assert.deepEqual(LABEL_POS, ['bl', 'tl', 'tr', 'br']);
  assert.deepEqual(labelCandidates(45), ['bl', 'tl', 'tr', 'br'], 'rotta 45° → in basso a sinistra');
  assert.deepEqual(labelCandidates(135), ['tl', 'tr', 'br', 'bl']);
  assert.deepEqual(labelCandidates(225), ['tr', 'br', 'bl', 'tl']);
  assert.deepEqual(labelCandidates(315), ['br', 'bl', 'tl', 'tr']);
  // confini: 0 e 90 aprono il quadrante
  assert.equal(labelCandidates(0)[0], 'bl');
  assert.equal(labelCandidates(90)[0], 'tl');
  assert.equal(labelCandidates(180)[0], 'tr');
  assert.equal(labelCandidates(270)[0], 'br');
  assert.equal(labelCandidates(359.9)[0], 'br');
  // rotta non disponibile (360) o assente: la prua; senza nemmeno la prua da in alto a destra
  assert.deepEqual(labelCandidates(360, 100), ['tl', 'tr', 'br', 'bl']);
  assert.deepEqual(labelCandidates(null, 511), ['tr', 'br', 'bl', 'tl']);
  assert.deepEqual(labelCandidates(undefined, undefined), ['tr', 'br', 'bl', 'tl']);
  assert.deepEqual(labelCandidates(-5, 'x'), ['tr', 'br', 'bl', 'tl']);
});

test('punto 60: rotta 45° → in basso a sinistra; con il primo posto occupato si usa il secondo (in alto a sinistra)', () => {
  const size = estimateLabelSize(['NAVE']), it = { mmsi: 1, x: 300, y: 300, r: 6, size, score: 1, candidates: labelCandidates(45) };
  assert.equal(declutter([it]).get(1).pos, 'bl');
  const bl = labelRect('bl', it, size);
  const other = { mmsi: 2, x: 290, y: 600, r: 6, size, score: 9, candidates: ['tr'] };
  // un'etichetta più importante proprio dove andrebbe quella di 1
  const blocker = { ...other, x: bl.x - LABEL.gap - 6 * Math.SQRT1_2 - 1, y: bl.y + bl.h + LABEL.gap + 6 * Math.SQRT1_2 + 1 };
  const res = declutter([it, blocker]);
  assert.equal(res.get(2).pos, 'tr');
  assert.ok(rectsOverlap(res.get(2).rect, bl), 'il posto in basso a sinistra è occupato');
  assert.equal(res.get(1).pos, 'tl');
  // tutte e quattro occupate da simboli: nascosta
  const obstacles = LABEL_POS.map(p => ({ ...labelRect(p, it, size), mmsi: 9 }));
  assert.equal(declutter([it], { obstacles }).size, 0);
});

test('punto 60: labelLines, una riga per campo acceso; campo senza dato saltato', () => {
  const now = 1_800_000_000_000;
  const s = { mmsi: 247123450, name: 'LAGUNA PRIMA', sog: 12.34, destination: ' genova@@ ', ts: now - 5 * 60000, imo: 9074729,
    length: 150, width: 22 };
  assert.deepEqual(labelLines(s, ['name'], now), ['LAGUNA PRIMA']);
  assert.deepEqual(labelLines(s, ['name', 'speed', 'dest', 'age', 'mmsi', 'imo', 'dims'], now),
    ['LAGUNA PRIMA', '12,3 kn', '→ genova', '5 min fa', 'MMSI 247123450', 'IMO 9074729', '150 × 22 m']);
  // ordine di LABEL_FIELDS, non quello chiesto
  assert.deepEqual(labelLines(s, ['dims', 'speed', 'name'], now), ['LAGUNA PRIMA', '12,3 kn', '150 × 22 m']);
  // dati mancanti o non validi: righe saltate
  const bare = { mmsi: 247000001, name: 'NUDA', sog: 102.3, destination: '  ', ts: null, imo: 123, length: null };
  assert.deepEqual(labelLines(bare, LABEL_FIELDS.map(f => f.key), now), ['NUDA', 'MMSI 247000001']);
  assert.deepEqual(labelLines({ ...bare, length: 90 }, ['dims'], now), ['NUDA', '90 m']);
  // nome della mia nave (favLabel) prima del nome AIS
  assert.deepEqual(labelLines({ ...s, fav: '⛵ Prova' }, ['name'], now), ['⛵ Prova']);
  // senza nome: nessuna etichetta, salvo le «sempre visibili» (MMSI)
  assert.deepEqual(labelLines({ mmsi: 247000002, sog: 3 }, ['name', 'speed'], now), []);
  assert.deepEqual(labelLines({ mmsi: 247000002, sog: 3, always: true }, ['name', 'speed', 'mmsi'], now), ['MMSI 247000002', '3,0 kn']);
  // riga lunga tagliata a 24 caratteri
  assert.equal(labelLines({ mmsi: 1, name: 'X'.repeat(40) }, ['name'], now)[0], 'X'.repeat(23) + '…');
  assert.deepEqual(labelLines(null, ['name'], now), []);
});

test('punto 60: parseLabelPrefs, il nome sempre, campi sconosciuti scartati, mai eccezioni', () => {
  const def = { v: 1, on: true, fields: ['name'] };
  assert.deepEqual(parseLabelPrefs(null), def);
  assert.deepEqual(parseLabelPrefs('non json'), def);
  assert.deepEqual(parseLabelPrefs('[1,2]'), def);
  assert.deepEqual(parseLabelPrefs(JSON.stringify({ v: 1, on: false })), { v: 1, on: false, fields: ['name'] });
  assert.deepEqual(parseLabelPrefs(JSON.stringify({ v: 1, on: true, fields: ['speed', 'boh', 'imo', 'speed', 7, '__proto__'] })),
    { v: 1, on: true, fields: ['name', 'speed', 'imo'] });
  assert.deepEqual(parseLabelPrefs(JSON.stringify({ v: 2, on: false, fields: ['speed'] })), def, 'versione sconosciuta');
  assert.deepEqual(LABEL_FIELDS.map(f => f.key), ['name', 'speed', 'dest', 'age', 'mmsi', 'imo', 'dims']);
});

// --- punto 77: tre classi ----------------------------------------------------------------------------------------------
const { labelClass, labelScore } = AL;

test('punto 77: labelClass, sempre (selezionata e mie navi), obbligatoria (≥ 120 m o passeggeri in moto), facoltativa', () => {
  assert.equal(labelClass({ selected: true }), 'always');
  assert.equal(labelClass({ fav: true, length: 10 }), 'always');
  assert.equal(labelClass({ length: 120 }), 'required');
  assert.equal(labelClass({ length: 119, shipType: 70, moving: true }), 'optional');
  assert.equal(labelClass({ shipType: 65, moving: true }), 'required');
  assert.equal(labelClass({ shipType: 65, moving: false }), 'optional');
  assert.equal(labelClass({}), 'optional');
  assert.equal(labelClass(null), 'optional');
});

test('punto 77: labelScore = animPriority più 1 se in moto', () => {
  const now = 1_800_000_000_000, v = { shipType: 70, length: 160 };
  assert.equal(labelScore({ ts: now, sog: 10 }, v, now), AL.animPriority({ ts: now }, v, false, now) + 1);
  assert.equal(labelScore({ ts: now, sog: 0.2 }, v, now), AL.animPriority({ ts: now }, v, false, now));
  assert.equal(labelScore({ ts: now, sog: 10 }, v, now, true), AL.animPriority({ ts: now }, v, true, now) + 1);
});

const at = (mmsi, x, y, cls, score = 1) => ({ mmsi, x, y, r: 6, size: estimateLabelSize(['NAVE ' + mmsi]), score, cls, candidates: ['tr'] });

test('punto 77: la selezionata resta sempre visibile, anche sopra un\'altra etichetta e in un porto pieno', () => {
  // sopra un'etichetta obbligatoria più importante e sopra i simboli
  const sel = at(1, 100, 100, 'always', 0), big = at(2, 102, 101, 'required', 50);
  const res = declutter([big, sel], { zoom: 14, obstacles: [{ x: 110, y: 70, w: 30, h: 30, mmsi: 3 }] });
  assert.ok(res.has(1), 'la selezionata c\'è');
  assert.ok(!res.has(2), 'l\'altra no: si sovrapporrebbe');
  // porto pieno: 1000 navi a caso più la selezionata nel mezzo
  const { items, obstacles } = harbour(1000, 21);
  const s = { ...at(5, 500, 400, 'always', -10), candidates: labelCandidates(45) };
  const full = declutter([...items.map(i => ({ ...i, cls: 'optional' })), s], { obstacles, zoom: 15 });
  assert.ok(full.has(5));
  // e nessuna facoltativa sopra di lei
  for (const [mmsi, v] of full) if (mmsi !== 5) assert.equal(rectsOverlap(v.rect, full.get(5).rect), false, `${mmsi} sopra la selezionata`);
  // le «sempre visibili» si disegnano per ultime (z più alto)
  assert.ok([...full.values()].every(v => v === full.get(5) || v.z < full.get(5).z));
});

test('punto 77: due facoltative sovrapposte → una; obbligatoria contro facoltativa → l\'obbligatoria; due «sempre» → entrambe', () => {
  assert.equal(declutter([at(1, 100, 100, 'optional', 3), at(2, 102, 100, 'optional', 1)], { zoom: 14 }).size, 1);
  const r = declutter([at(1, 100, 100, 'optional', 9), at(2, 102, 100, 'required', 0)], { zoom: 14 });
  assert.deepEqual([...r.keys()], [2]);
  const both = declutter([at(1, 100, 100, 'always'), at(2, 102, 100, 'always')], { zoom: 14 });
  assert.deepEqual([...both.keys()].sort(), [1, 2]);
});

test('punto 77: zoom per classe: 12 → sempre e obbligatorie, 8 → solo sempre, 7 → nessuna, 13 → tutte', () => {
  const items = [at(1, 100, 100, 'always'), at(2, 400, 100, 'required'), at(3, 700, 100, 'optional')];
  const keys = z => [...declutter(items, { zoom: z }).keys()].sort();
  assert.deepEqual(keys(13), [1, 2, 3]);
  assert.deepEqual(keys(12), [1, 2]);
  assert.deepEqual(keys(8), [1]);
  assert.deepEqual(keys(7), []);
  assert.deepEqual([...declutter(items).keys()].sort(), [1, 2, 3], 'senza zoom nessun limite');
});

test('punto 77: navi nello stesso punto (simboli sovrapposti) → un solo nome, anche con altre posizioni libere; la selezionata prima', () => {
  const size = estimateLabelSize(['GEMELLA']), cand = labelCandidates(null, null);
  const a = { mmsi: 1, x: 300, y: 300, r: 4, size, score: 1, candidates: cand }, b = { ...a, mmsi: 2, y: 301.5 };
  const obstacles = [a, b].map(s => ({ x: s.x - 5, y: s.y - 5, w: 10, h: 10, mmsi: s.mmsi }));
  for (const strategy of ['pairs', 'grid']) {
    assert.deepEqual([...declutter([a, b], { obstacles, strategy }).keys()], [1], strategy);
    // la selezionata (sempre visibile) ha il suo nome anche così, e l'altra lo perde
    assert.deepEqual([...declutter([a, { ...b, cls: 'always' }], { obstacles, strategy }).keys()], [2], strategy);
    // due «sempre visibili» nello stesso punto: tutte e due
    assert.deepEqual([...declutter([{ ...a, cls: 'always' }, { ...b, cls: 'always' }], { obstacles, strategy }).keys()].sort(), [1, 2], strategy);
  }
  // lontane quanto basta da non toccarsi: tutte e due
  const c = { ...b, y: 320 }, oc = [a, c].map(s => ({ x: s.x - 5, y: s.y - 5, w: 10, h: 10, mmsi: s.mmsi }));
  assert.equal(declutter([a, c], { obstacles: oc }).size, 2);
});

// --- revisione del lotto C ----------------------------------------------------------------------------------------------
test('revisione 1: selezionata e mia nave sovrapposte → la selezionata ha lo z più alto (disegnata per ultima, sopra)', () => {
  const sel = at(1, 100, 100, 'always', 1000), fav = at(2, 103, 101, 'always', 5), fav2 = at(3, 106, 99, 'always', 7);
  for (const strategy of ['pairs', 'grid']) {
    const res = declutter([fav, sel, fav2, at(4, 400, 400, 'optional', 1)], { zoom: 14, strategy });
    assert.equal(res.size, 4);
    const z = m => res.get(m).z;
    assert.ok(z(1) > z(2) && z(1) > z(3), `selezionata ${z(1)} sopra le mie navi ${z(2)}, ${z(3)} (${strategy})`);
    assert.ok(z(3) > z(2), 'fra le «sempre», più importante = più in alto');
    assert.ok(z(2) > z(4), 'le «sempre» sopra le altre');
    assert.equal(new Set([...res.values()].map(v => v.z)).size, 4, 'z tutti diversi');
  }
});

test('revisione 2: nave ferma → la prua se nota, altrimenti in alto a destra; la rotta rumorosa non conta', () => {
  for (const cog of [85, 95, 80, 359, null]) assert.deepEqual(labelCandidates(cog, null, true), ['tr', 'br', 'bl', 'tl'], `rotta ${cog}`);
  for (const cog of [85, 95, 200]) assert.deepEqual(labelCandidates(cog, 100, true), ['tl', 'tr', 'br', 'bl'], `prua 100, rotta ${cog}`);
  assert.deepEqual(labelCandidates(85, 511, true)[0], 'tr', 'prua 511 = n.d.');
  // in moto la rotta come prima
  assert.equal(labelCandidates(85, 300, false)[0], 'bl');
  assert.equal(labelCandidates(95, 300)[0], 'tl');
});

test('revisione 2: declutter preferisce la posizione del calcolo prima, se è ancora libera', () => {
  const size = estimateLabelSize(['NAVE']), it = { mmsi: 1, x: 300, y: 300, r: 6, size, score: 1, candidates: labelCandidates(45) };
  assert.equal(declutter([it]).get(1).pos, 'bl');
  assert.equal(declutter([it], { prev: new Map([[1, 'tr']]) }).get(1).pos, 'tr', 'la posizione di prima, libera');
  // la posizione di prima occupata da un simbolo: l'ordine normale (bl)
  const obstacles = [{ ...labelRect('tr', it, size), mmsi: 9 }];
  assert.equal(declutter([it], { prev: new Map([[1, 'tr']]), obstacles }).get(1).pos, 'bl');
  // posizione sconosciuta o prev non valido: nessun effetto, mai eccezioni
  assert.equal(declutter([it], { prev: new Map([[1, 'xx']]) }).get(1).pos, 'bl');
  assert.equal(declutter([it], { prev: 'boh' }).get(1).pos, 'bl');
  // porto affollato: con le posizioni del calcolo prima e tutte le navi spostate di 1 px, stesse posizioni
  const { items, obstacles: ob } = harbour(500, 7);
  const cands = items.map((i, k) => ({ ...i, candidates: labelCandidates((k * 47) % 360) }));
  const first = declutter(cands, { obstacles: ob });
  const prev = new Map([...first].map(([k, v]) => [k, v.pos]));
  const moved = declutter(cands.map(i => ({ ...i, x: i.x + 1 })), { obstacles: ob.map(o => ({ ...o, x: o.x + 1 })), prev });
  let same = 0;
  for (const [k, v] of first) if (moved.get(k)?.pos === v.pos) same++;
  assert.equal(same, first.size, `${same} su ${first.size} nella stessa posizione`);
});
