// Piano 37 e 69: porto di destinazione dichiarato (UN/LOCODE, vendor/unlocode/porti.json), distanza e tempo d'arrivo in
// scheda e linea indicativa sulla mappa. Funzioni pure di public/ais-logic.js. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../public/ais-logic.js');
const { rgb, ratio, tileFilter } = require('./colori');

const DATA = L.decodePorts(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vendor/unlocode/porti.json'))));
const GENOVA = { lat: 44.4, lon: 8.93 };
const code = (dest, ship = null) => L.findPort(dest, DATA, ship).port?.code ?? null;

test('findPort: codice con spazio, compatto, dopo ">", nome, alias e paese + nome → lo stesso porto', () => {
  for (const d of ['IT GOA', 'ITGOA', '>ITGOA', 'GENOVA', 'GENOA', 'IT GENOVA', 'it goa', 'Génova']) assert.equal(code(d), 'ITGOA', d);
  assert.equal(L.findPort('IT GOA', DATA).how, 'code');
  assert.equal(L.findPort('ITGOA', DATA).how, 'compact');
  assert.equal(L.findPort('GENOVA', DATA).how, 'name');
  assert.equal(L.findPort('GENOA', DATA).how, 'alias');
  assert.equal(code('IT-LIV'), 'ITLIV');
  assert.equal(code('NL RTM'), 'NLRTM');
  for (const [d, c] of [['VENEZIA', 'ITVCE'], ['TRIESTE', 'ITTRS'], ['LIVORNO', 'ITLIV'], ['LA SPEZIA', 'ITSPE'], ['NAPOLI', 'ITNAP'],
    ['PIRAEUS', 'GRPIR'], ['ANTWERP', 'BEANR'], ['HAMBURG', 'DEHAM'], ['USNYC', 'USNYC'], ['SG SIN', 'SGSIN'], ['OLBIA', 'ITOLB'],
    ['CAGLIARI', 'ITCAG'], ['PALERMO', 'ITPMO'], ['SAVONA', 'ITSVN']]) assert.equal(code(d), c, d);
});

test('findPort: solo la destinazione del percorso, mai l\'origine; trattino fra due codici', () => {
  assert.equal(code('IT GOA>IT SPE'), 'ITSPE');
  assert.equal(code('GENOVA => LA SPEZIA'), 'ITSPE');
  assert.equal(code('ITGOA / ITLIV'), 'ITLIV');
  assert.equal(code('ITPIO-ITPFE'), 'ITPFE');
  assert.equal(code('PORTO-VECCHIO'), 'FRPVO');
});

test('findPort: rumore, vuoto, sconosciuto, senza dati e testo con HTML → nessun porto, mai eccezioni', () => {
  for (const d of ['FOR ORDERS', 'A.T.SEA', 'AT SEA', 'TBA']) assert.equal(L.findPort(d, DATA).why, 'noise', d);
  for (const d of ['', '   ', '???', null, undefined, 42]) assert.equal(L.findPort(d, DATA).why, 'empty', String(d));
  assert.equal(L.findPort('PIOMBINO', DATA).why, 'unknown');
  assert.equal(L.findPort('<script>alert(1)</script>', DATA).port, null);
  assert.equal(L.findPort('GENOVA', null).why, 'nodata');
  assert.equal(L.findPort('GENOVA', {}).why, 'nodata');
});

test('findPort: nome di più porti → il più grande, altrimenti il più vicino alla nave, senza posizione non scelto', () => {
  const r = L.findPort('ROTTERDAM', DATA, GENOVA);
  assert.equal(r.port.code, 'NLRTM');
  assert.equal(r.rule, 'major');
  assert.ok(r.alts >= 1);
  const tiny = L.decodePorts({ v: 1, c: { AA: 'AAA|Doppio|0|0', BB: 'BBB|Doppio|600|600' } });
  assert.equal(L.findPort('DOPPIO', tiny, { lat: 9, lon: 9 }).port.code, 'BBBBB');
  assert.equal(L.findPort('DOPPIO', tiny, { lat: 9, lon: 9 }).rule, 'nearest');
  assert.equal(L.findPort('DOPPIO', tiny, { lat: 0.1, lon: 0.1 }).port.code, 'AAAAA');
  assert.deepEqual(L.findPort('DOPPIO', tiny), { port: null, why: 'ambiguous', alts: 1 });
});

test('destParts e portNameKeys', () => {
  assert.deepEqual(L.destParts('A.T.SEA'), { text: 'ATSEA', parts: ['ATSEA'], noise: true, dash: false });
  assert.deepEqual(L.destParts('ST.MALO').parts, ['ST.MALO']);
  assert.deepEqual(L.destParts('ITPIO-ITPFE'), { text: 'ITPIO-ITPFE', parts: ['ITPIO', 'ITPFE'], noise: false, dash: true });
  assert.deepEqual(L.destParts('Génova → Livorno').parts, ['GENOVA', 'LIVORNO']);
  assert.deepEqual(L.portNameKeys('Helsingfors (Helsinki)'), ['HELSINGFORS (HELSINKI)', 'HELSINGFORS', 'HELSINKI']);
  assert.ok(L.portNameKeys('Ravenna Port').includes('RAVENNA'));
  assert.deepEqual(L.portNameKeys('AB'), []);
  assert.deepEqual(L.portNameKeys(null), []);
});

test('decodePorts: file reale e file non validi (null, mai eccezioni)', () => {
  assert.ok(DATA && DATA.size > 10000 && DATA.countries.has('IT'));
  const g = DATA.byCode.get('ITGOA');
  assert.equal(g.name, 'Genova');
  assert.ok(Math.abs(g.lat - 44.4) < 0.1 && Math.abs(g.lon - 8.93) < 0.1, `${g.lat} ${g.lon}`);
  assert.equal(g.rank, null);   // Genova non è fra i porti di Natural Earth: non segnata come grande
  assert.ok(Number.isInteger(DATA.byCode.get('NLRTM').rank));
  for (const bad of [null, 1, {}, { v: 2, c: {} }, { v: 1 }, { v: 1, c: { it: 'GOA|G|0|0' } }, { v: 1, c: { IT: 'GOA|G|0' } },
    { v: 1, c: { IT: 'goa|G|0|0' } }, { v: 1, c: { IT: 'GOA||0|0' } }, { v: 1, c: { IT: 'GOA|G|5401|0' } },
    { v: 1, c: { IT: 'GOA|G|0|10801' } }, { v: 1, c: { IT: 'GOA|G|0.5|0' } }, { v: 1, c: { IT: 'GOA|G|0|0|99' } },
    { v: 1, c: { IT: 'GOA|G|0|0;GOA|H|1|1' } }, { v: 1, c: { IT: 'GOA|G|0|0' }, a: { GENOA: 'ITXXX' } },
    { v: 1, c: { IT: 'GOA|G|0|0' }, a: { genoa: 'ITGOA' } }, { v: 1, c: { IT: 'GOA|G|0|0' }, a: 'x' }])
    assert.equal(L.decodePorts(bad), null, JSON.stringify(bad));
  // nomi ripuliti (cleanText): niente caratteri di controllo
  assert.ok(!/\u0000/.test(L.decodePorts({ v: 1, c: { IT: 'GOA|Ge\u0000nova|0|0' } }).byCode.get('ITGOA').name));
});

test('portRoute: ortodromia oltre 1.500 NM con un segno ogni 24 h; lossodromia sotto; antimeridiano diviso', () => {
  const now = Date.UTC(2026, 11, 12, 0, 0);
  const r = L.portRoute({ lat: 0, lon: 0 }, { lat: 0, lon: 40 }, { sogKn: 12, now });
  assert.equal(r.gc, true);
  assert.equal(r.pieces.length, 1);
  assert.equal(r.marks.length, 8);
  assert.ok(Math.abs(r.marks[0].d / 1852 - 288) < 0.01 && Math.abs(r.marks[7].d / 1852 - 2304) < 0.01);
  assert.equal(r.marks[0].t, now + 86400000);
  assert.deepEqual(r.pieces[0].at(-1), [0, 40]);
  const near = L.portRoute({ lat: 44, lon: 9 }, { lat: 40, lon: 20 }, { sogKn: 10 });
  assert.equal(near.gc, false);
  assert.ok(near.marks.every(m => Math.abs(m.b - near.marks[0].b) < 1e-9) && near.marks.every(m => m.t === null));
  const am = L.portRoute({ lat: -40, lon: 170 }, { lat: -40, lon: -170 }, { sogKn: 10 });
  assert.equal(am.pieces.length, 2);
  assert.deepEqual(am.pieces[0].at(-1).map(x => Math.round(x)), [-40, 180]);
  assert.deepEqual(am.pieces[1][0].map(x => Math.round(x)), [-40, -180]);
  const pac = L.portRoute({ lat: 35.6, lon: 139.8 }, { lat: 21.3, lon: -157.9 }, { sogKn: 12 });
  assert.equal(pac.gc, true);
  assert.equal(pac.pieces.length, 2);
  assert.equal(L.portRoute({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { sogKn: 0.3 }).marks.length, 0);
  assert.equal(L.portRoute({ lat: 0, lon: 0 }, { lat: 0, lon: 170 }, { sogKn: 0.6 }).marks.length, L.ROUTE.maxMarks);
  assert.equal(L.portRoute({ lat: NaN, lon: 0 }, { lat: 0, lon: 1 }), null);
  for (const p of r.pieces.flat()) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
});

test('portEstimate, durationWords, arrivalWords, dayLabel e portWords con i testi della scheda', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0);
  const spe = DATA.byCode.get('ITSPE');
  const ship = { lat: 43.9, lon: 9.0, sog: 5.1, navStat: 0 };
  const est = L.portEstimate(ship, spe, now);
  assert.equal(est.why, null);
  const w = L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1 });
  assert.match(w.port, /^La Spezia, Italia \(ITSPE\)$/);
  assert.match(w.dist, /^\d+ NM in linea d'aria$/);
  assert.match(w.time, /^Circa \d+ h( \d+ min)? alla velocità attuale \(5,1 kn\): arrivo verso 1[12] dic, \d\d:\d0 UTC$/);
  assert.equal(w.note, 'Stima in linea d\'aria, non rotta reale.');
  assert.equal(L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1, etaMs: est.at + 2 * 3600000 }).time.endsWith('· ETA dichiarata 2 h dopo'), true);
  assert.equal(L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1, etaMs: est.at - 3 * 3600000 }).time.endsWith('· ETA dichiarata 3 h prima'), true);
  assert.equal(L.portWords(L.findPort('IT SPE', DATA), est, { sog: 5.1, etaMs: est.at + 600000 }).time.endsWith('· ETA dichiarata simile'), true);
  const at = (p, why) => assert.equal(L.portEstimate({ ...ship, ...p }, spe, now).why, why, JSON.stringify(p));
  at({ lat: spe.lat, lon: spe.lon }, 'near');
  at({ sog: 0, navStat: 5 }, 'still');
  at({ sog: 102.3 }, 'nospeed');
  at({ stale: true }, 'stale');
  assert.equal(L.portEstimate({ lat: 0, lon: 0, sog: 1 }, { lat: 0, lon: 179 }, now).why, 'far');
  const words = why => L.portWords({ port: spe, alts: 0 }, { d: 80000, why }, { sog: 5 }).time;
  assert.equal(words('still'), 'Nave ferma: tempo non stimato.');
  assert.equal(words('nospeed'), 'Velocità non nota: tempo non stimato.');
  assert.equal(words('stale'), 'Posizione non recente: tempo non stimato.');
  assert.equal(words('far'), 'Oltre 60 giorni alla velocità attuale.');
  assert.equal(L.portWords({ port: spe, alts: 0 }, { d: 500, why: 'near' }).dist, 'Meno di 1 NM: in porto o quasi.');
  assert.equal(L.portWords({ port: null, why: 'unknown' }, null).port, 'Non trovato nell\'elenco dei porti UN/LOCODE con posizione.');
  assert.equal(L.portWords({ port: null, why: 'noise' }, null).port, '');
  assert.deepEqual(L.portWords(null, null), { port: '', alt: '', dist: '', time: '', note: '', mapNote: '' });
  assert.match(L.portWords({ port: spe, alts: 2, rule: 'major' }, null).alt, /^ci sono 3 porti con questo nome: scelto il più grande$/);
  const marks = [{ t: Date.UTC(2026, 11, 13, 1) }, { t: Date.UTC(2026, 11, 25, 1) }];
  assert.equal(L.portWords({ port: spe, alts: 0 }, est, { sog: 5.1, marks }).mapNote,
    'Sulla mappa: linea indicativa, non la rotta reale, con un segno ogni 24 h (13 dic … 25 dic).');
  // unità scelte in legenda (fmt del lotto B)
  const fmt = { dist: m => `${Math.round(m / 1000)} km`, speed: v => `${v} kn` };
  assert.match(L.portWords({ port: spe, alts: 0 }, est, { fmt, sog: 5.1 }).dist, /^\d+ km in linea d'aria$/);
  assert.equal(L.portWords({ port: spe, alts: 0 }, { d: 10, why: 'near' }, { fmt: { dist: () => '1,9 km', speed: String } }).dist,
    'Meno di 1,9 km: in porto o quasi.');
  // durate
  const MIN = 60000, H = 60 * MIN, D = 24 * H;
  assert.equal(L.durationWords(MIN), '5 min');
  assert.equal(L.durationWords(42 * MIN), '40 min');
  assert.equal(L.durationWords(58 * MIN), '1 h');
  assert.equal(L.durationWords(8 * H + 25 * MIN), '8 h 25 min');
  assert.equal(L.durationWords(47 * H + 50 * MIN), '47 h 50 min');
  assert.equal(L.durationWords(4 * D + 6 * H), '4 g 6 h');
  assert.equal(L.durationWords(5 * D), '5 g');
  assert.equal(L.durationWords(13 * D + 2 * H), '13 giorni');
  assert.equal(L.durationWords(61 * D), 'oltre 60 giorni');
  for (const x of [NaN, -1, null]) assert.equal(L.durationWords(x), null);
  assert.equal(L.arrivalWords(Date.UTC(2026, 11, 12, 6, 16)), '12 dic, 06:20 UTC');
  assert.equal(L.arrivalWords(Date.UTC(2026, 11, 31, 23, 58)), '1 gen, 00:00 UTC');
  assert.equal(L.dayLabel(Date.UTC(2026, 11, 13, 23, 0)), '13 dic');
  assert.equal(L.dayLabel(NaN), '');
});

test('thinMarks: segni a meno di 64 px dal precedente scritto o da nave e porto senza data', () => {
  const px = [[0, 0], [30, 0], [70, 0], [100, 0], [140, 0], [400, 0]];
  assert.deepEqual(L.thinMarks(px, 64), [0, 2, 4, 5]);
  assert.deepEqual(L.thinMarks(px, 64, [[0, 0], [420, 0]]), [2, 4]);
  assert.deepEqual(L.thinMarks([[NaN, 0], null, [5, 5]]), [2]);
  assert.deepEqual(L.thinMarks(null), []);
});

test('flagEmoji: due lettere maiuscole → bandiera, altro → vuoto', () => {
  assert.equal(L.flagEmoji('IT'), '\u{1F1EE}\u{1F1F9}');
  for (const x of ['it', 'ITA', '', null, '1A']) assert.equal(L.flagEmoji(x), '');
});

test('colore della linea #ff8ad8: almeno 3:1 sul fondo scuro e sulla mappa invertita (WCAG 1.4.11)', () => {
  assert.equal(L.ROUTE.color, '#ff8ad8');
  for (const [name, bg] of Object.entries({ 'senza tile': rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')),
    mare: tileFilter(rgb('#aad3df')), bosco: tileFilter(rgb('#add19e')), residenziale: tileFilter(rgb('#e0dfdf')) })) {
    const r = ratio(rgb(L.ROUTE.color), bg);
    assert.ok(r >= 3, `${name}: ${r.toFixed(2)}:1`);
  }
});

test('findPort su 2.000 destinazioni in poco tempo (una per scheda: il costo conta solo nei test)', () => {
  const dests = [...DATA.byCode.values()].slice(0, 1000).flatMap(p => [p.code, p.name]);
  const t0 = performance.now();
  for (const d of dests) L.findPort(d, DATA, GENOVA);
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `${ms.toFixed(0)} ms`);
});
