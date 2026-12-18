// QA del punto 31 (filtro di testo dell'elenco «Navi in quest'area»): casi limite non coperti da test/pagina-pannello.test.js
// e test/pannello-logica.test.js: tetto di 300 righe col filtro (300 e 301 che passano), cambio di ordinamento col filtro attivo,
// nessuna richiesta né scrittura in localStorage/sessionStorage mentre si scrive, nomi con HTML, query estreme.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');
const AL = require('../public/ais-logic');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { mmsi, ...props } });
const routesFor = (features, total) => (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: () => ({ type: 'FeatureCollection', features: [] }) };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 4, serverTime: now() }) };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: total ?? features(now).length, features: features(now) }) };
};
const PHONE = { media: { '(max-width: 640px)': true, '(pointer: coarse)': true }, size: { x: 390, y: 844 }, viewport: { w: 390, h: 844 },
  rects: { header: { left: 56, top: 8, right: 382, bottom: 96 }, map: { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 } } };
const tap = page => page.fireEl('sheet-handle', 'click', { detail: 1 });
const rows = page => [...page.el('list').innerHTML.matchAll(/data-mmsi="(\d+)"/g)].map(m => Number(m[1]));
const type = (page, text) => { page.el('list-filter').value = text; page.fireEl('list-filter', 'input'); };
const crowd = (n, extra = []) => now => [
  ...Array.from({ length: n }, (_, i) => ship(247100000 + i, 44 + i * 1e-4, 11, { name: `NAVE ${String(i).padStart(3, '0')}`, shipType: 70, sog: i % 7, timestampExternal: now() - 1000 - i })),
  ...extra.map((p, j) => ship(247900000 + j, 44.05 + j * 1e-4, 11.05, { shipType: 80, sog: 2, timestampExternal: now() - 1000, ...p })),
];
async function ready(features, total) {
  const page = startPage({ routes: routesFor(features, total), ...PHONE });
  await until(() => /in quest'area/.test(page.el('sheet-count').textContent) && page.markers().size > 0, 'navi e conteggio');
  tap(page);
  return page;
}

test('QA 31: col filtro il tetto di 300 righe conta le navi che passano: 300 esatte = nessun «e altre», 301 = «e altre 1»', async () => {
  const p300 = await ready(crowd(300, [{ name: 'ALTRA' }, { name: 'ALTRA DUE' }]));
  assert.equal(rows(p300).length, 300);
  assert.equal(p300.el('list-more').hidden, false, 'senza filtro 302 navi: ne restano 2 fuori');
  type(p300, 'nave');
  assert.equal(rows(p300).length, 300);
  assert.equal(p300.el('list-more').hidden, true, 'passano esattamente 300: nessun «e altre»');
  assert.equal(p300.el('list-more').textContent, '');
  type(p300, 'altra');
  assert.deepEqual(rows(p300), [247900000, 247900001]);
  const p301 = await ready(crowd(301, [{ name: 'ALTRA' }]));
  type(p301, 'nave');
  assert.equal(rows(p301).length, 300);
  assert.equal(p301.el('list-more').textContent, 'e altre 1: avvicina la mappa o usa i filtri');
  assert.equal(p301.el('list-more').hidden, false);
  assert.match(p301.el('sheet-count').textContent, /^302 navi in quest'area/, 'il conteggio resta quello di tutte');
});

test('QA 31: il filtro cerca su tutte le navi in vista, anche oltre la 300ª riga dell\'elenco senza filtro', async () => {
  // «ZETA RARA» ordinata per nome è l'ultima di 340: senza filtro è fuori dalle 300 righe, col filtro c'è
  const page = await ready(crowd(339, [{ name: 'ZETA RARA' }]));
  assert.ok(!rows(page).includes(247900000));
  type(page, 'zeta');
  assert.deepEqual(rows(page), [247900000]);
  assert.equal(page.el('list-more').hidden, true);
});

test('QA 31: cambiando ordinamento col filtro attivo il filtro resta e l\'ordine cambia', async () => {
  const page = await ready(crowd(0, [{ name: 'MARE UNO', sog: 1 }, { name: 'MARE DUE', sog: 9 }, { name: 'ALTRO', sog: 5 }]));
  type(page, 'mare');
  assert.deepEqual(rows(page), [247900001, 247900000], 'per nome: DUE, UNO');
  page.el('list-sort').value = 'speed';
  page.fireEl('list-sort', 'change', { target: page.el('list-sort') });
  assert.deepEqual(rows(page), [247900001, 247900000], 'per velocità: 9 kn, 1 kn');
  page.el('list-sort').value = 'age';
  page.fireEl('list-sort', 'change', { target: page.el('list-sort') });
  assert.equal(page.el('list-filter').value, 'mare', 'il campo non si svuota');
  assert.equal(rows(page).length, 2);
});

test('QA 31: scrivere nel filtro non fa richieste né scrive in localStorage o sessionStorage', async () => {
  const page = await ready(crowd(0, [{ name: 'MARE UNO' }, { name: 'ALTRO' }]));
  const before = { reqs: page.requests.length, local: JSON.stringify([...page.local]), session: JSON.stringify([...page.storage]) };
  for (const q of ['m', 'ma', 'mare', 'mare ', '', '<b>', 'zzzz', '  ']) type(page, q);
  assert.equal(page.requests.length, before.reqs, 'nessuna richiesta di rete');
  assert.equal(JSON.stringify([...page.local]), before.local, 'localStorage invariato');
  assert.equal(JSON.stringify([...page.storage]), before.session, 'sessionStorage invariato');
});

test('QA 31: nomi di navi con HTML restano testo anche con il filtro; la riga «corrisponde» ripete il testo cercato escapato', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const page = await ready(crowd(0, [{ name: evil }, { name: 'ALTRO' }]));
  type(page, 'img');
  assert.deepEqual(rows(page), [247900000]);
  assert.doesNotMatch(page.el('list').innerHTML, /<img/);
  assert.match(page.el('list').innerHTML, /<b>&lt;img src=x onerror=alert\(1\)&gt;<\/b>/);
  type(page, '<script>alert(1)</script>');
  assert.doesNotMatch(page.el('list').innerHTML, /<script/);
  assert.match(page.el('list').innerHTML, /corrisponde a «&lt;script&gt;alert\(1\)&lt;\/script&gt;»/);
  type(page, ' x '.repeat(5000));   // query lunghissima: nessun errore, nessuna riga, riga «corrisponde» senza spazi ai bordi
  assert.deepEqual(rows(page), []);
  assert.ok(page.el('list').innerHTML.startsWith('<li class="empty">Nessuna nave in quest\'area corrisponde a «x'), 'riga «corrisponde», testo senza spazi ai bordi');
});

test('QA 31: query estreme su listRows (solo punteggiatura, caratteri da espressione regolare, accenti composti, nomi non stringa)', () => {
  const it = (mmsi, name, extra = {}) => ({ mmsi, name, sog: 0, ts: 0, ...extra });
  const items = [it(1, 'ALFA (II)'), it(2, 'CITTA\u0300 DI MARE'), it(3, 'B*A.R'), it(4, 42), it(5, null), it(6, {}), it(7, 'X', { call: 5, imo: 'abc' })];
  const f = (q, list = items) => AL.listRows(list, 'name', 300, q).rows.map(r => r.mmsi).sort((a, b) => a - b);
  for (const q of ['(', '[', '\\', '*', '.*', '+', '?', '^', '$', '|', '{1', '%', '_']) assert.doesNotThrow(() => f(q), q);
  assert.deepEqual(f('(ii)'), [1], 'parentesi come testo');
  assert.deepEqual(f('citta di'), [2], 'accento scritto come lettera + accento combinato');
  assert.deepEqual(f('città'), [2], 'accento precomposto nella query');
  assert.deepEqual(f('...'), [1, 2, 3, 4, 5, 6, 7], 'solo punteggiatura = nessun filtro (come la ricerca: query vuota dopo normQuery)');
  assert.deepEqual(f('zzzz'), []);
  assert.equal(AL.listRows(items, 'name', 300, 'a'.repeat(200000)).more, 0, 'query di 200.000 caratteri');
});
