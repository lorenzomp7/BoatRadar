// Pagina del porto e rade (punti 38, 70, 98): funzioni pure di public/ais-logic.js (portPageWords, radeColors). Testi semplici:
// la pagina li passa da esc(). La pagina: test/pagina-porto-navi.test.js; il server: test/porto-server.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/ais-logic.js');
const { rgb, ratio, tileFilter } = require('./colori');

const NOW = Date.UTC(2026, 11, 12, 12);
const H = 3600e3;
const resp = (extra = {}) => ({ code: 'ITGOA', name: 'Genova', kind: null, archive: true, ok: true, time: NOW,
  arriving: [[247000010, 'IN ARRIVO', 70, NOW + 26 * H]],
  inPort: [[247000001, 'ALFA', 80, NOW - 2 * 24 * H], [247000005, null, null, NOW - 3 * H]],
  departed: [[247000002, 'BETA', 60, NOW - 3 * H]],
  counts: { inPort: 2, arriving: 1, departed: 1 }, ...extra });

test('portPageWords: tre gruppi nell\'ordine in arrivo / in porto / partite di recente, con titolo e conteggi', () => {
  const w = L.portPageWords(resp(), NOW, { dist: 'nm' });
  assert.equal(w.state, 'done');
  assert.equal(w.title, 'Genova (ITGOA)');
  assert.deepEqual(w.groups.map(g => g.key), ['arriving', 'inPort', 'departed']);
  assert.deepEqual(w.groups.map(g => g.title), ['In arrivo (1)', 'In porto (2)', 'Partite di recente, ultime 24 h (1)']);
  const [arr, inp, dep] = w.groups;
  assert.deepEqual(arr.rows.map(r => r.mmsi), [247000010]);
  assert.match(arr.rows[0].text, /^IN ARRIVO · Nave cargo · ETA 13 dic, 14:00 UTC \(tra 26 h\)$/);
  assert.match(inp.rows[0].text, /^ALFA · Petroliera \/ cisterna · da 2 g$/);
  assert.match(inp.rows[1].text, /^MMSI 247000005 · da 3 h$/, 'senza nome né tipo: l\'MMSI');
  assert.match(dep.rows[0].text, /^BETA · Nave passeggeri · partita 3 h fa$/);
  assert.equal(arr.empty, null);
});

test('portPageWords: gruppo vuoto «Nessuna nave.»; righe oltre il conteggio → nota; dati non validi scartati', () => {
  const w = L.portPageWords(resp({ arriving: [], inPort: [], departed: [[0, 'x', 1, NOW], ['a', 'x', 1, NOW], [247000002, 'OK', 70, 'ieri'], null, [247000003, 'TRE', 70, NOW - H]],
    counts: { inPort: 0, arriving: 0, departed: 450 } }), NOW, {});
  assert.deepEqual(w.groups.map(g => g.rows.length), [0, 0, 2]);
  assert.equal(w.groups[0].empty, 'Nessuna nave.');
  assert.equal(w.groups[2].title, 'Partite di recente, ultime 24 h (450)');
  assert.match(w.groups[2].note, /^Mostro le prime 2\.$/);
  assert.match(w.groups[2].rows[0].text, /^OK · Nave cargo$/, 'ora non valida: senza «partita …»');
});

test('portPageWords: una rada o un ormeggio: titolo senza codice, «In rada»/«All\'ormeggio»/«In zona di sosta»; «in arrivo» vuoto', () => {
  const rada = L.portPageWords({ code: 'Z123', name: 'Rada 40,00° N 5,00° E', kind: 'rada', archive: true, ok: true, time: NOW,
    arriving: [], inPort: [[1, 'A', 70, NOW - 2 * 24 * H]], departed: [], counts: { inPort: 1, arriving: 0, departed: 0 } }, NOW, {});
  assert.equal(rada.title, 'Rada 40,00° N 5,00° E');
  assert.deepEqual(rada.groups.map(g => g.title), ['In arrivo (0)', 'In rada (1)', 'Partite di recente, ultime 24 h (0)']);
  assert.equal(rada.groups[0].empty, 'Nessuna nave.');
  const orm = L.portPageWords({ code: 'Z1', name: 'Ormeggio', kind: 'ormeggio', archive: true, ok: true, arriving: [], inPort: [], departed: [], counts: {} }, NOW, {});
  assert.equal(orm.groups[1].title, 'All\'ormeggio (0)');
  const sosta = L.portPageWords({ code: 'Z1', name: 'Zona di sosta', kind: 'sosta', archive: true, ok: true, arriving: [], inPort: [], departed: [], counts: {} }, NOW, {});
  assert.equal(sosta.groups[1].title, 'In zona di sosta (0)');
});

test('portPageWords: archive false → «solo sul server principale»; ok false o dati sbagliati → non disponibile; mai eccezioni', () => {
  assert.deepEqual(L.portPageWords({ code: 'ITGOA', archive: false }, NOW, {}), { state: 'off', title: null, groups: [], text: 'Pagina del porto solo sul server principale.' });
  assert.equal(L.portPageWords({ code: 'ITGOA', archive: true, ok: false }, NOW, {}).state, 'failed');
  assert.match(L.portPageWords({ code: 'ITGOA', archive: true, ok: false }, NOW, {}).text, /non disponibile/);
  for (const bad of [null, undefined, 5, 'x', [], {}, { archive: true, ok: true }]) assert.equal(L.portPageWords(bad, NOW, {}).state === 'done' && !bad, false);
  assert.equal(L.portPageWords(null, NOW, {}).state, 'failed');
  // il nome HTML non si tocca (esc() lo fa la pagina) ma non diventa mai una chiave né un attributo qui
  const w = L.portPageWords(resp({ name: '<b>X</b>', inPort: [[247000009, '<img src=x onerror=alert(1)>', 70, NOW]] }), NOW, {});
  assert.equal(w.title, '<b>X</b> (ITGOA)');
  assert.match(w.groups[1].rows[0].text, /^<img src=x onerror=alert\(1\)> · /);
  assert.equal(w.groups[1].rows[0].mmsi, 247000009);
});

test('portPageWords: nome lunghissimo tagliato a 64 caratteri; tipi sconosciuti senza «null»', () => {
  const w = L.portPageWords(resp({ inPort: [[247000009, 'N'.repeat(500), 5, NOW]] }), NOW, {});
  assert.ok(w.groups[1].rows[0].text.length < 100);
  assert.doesNotMatch(w.groups[1].rows[0].text, /null|undefined/);
});

test('inPortWords con kind: «In rada da 2 g», «All\'ormeggio da 2 g», «In zona di sosta da 2 g»; un porto senza kind come prima', () => {
  const since = NOW - 2 * 24 * H;
  assert.equal(L.inPortWords({ code: 'Z1', name: 'Rada 40,00° N 5,00° E', cc: null, kind: 'rada', since }, NOW), 'In rada da 2 g');
  assert.equal(L.inPortWords({ code: 'Z1', name: 'x', cc: null, kind: 'ormeggio', since }, NOW), 'All\'ormeggio da 2 g');
  assert.equal(L.inPortWords({ code: 'Z1', name: 'x', cc: null, kind: 'sosta', since }, NOW), 'In zona di sosta da 2 g');
  assert.equal(L.inPortWords({ code: 'Z1', name: 'x', cc: null, kind: 'rada' }, NOW), 'In rada');
  assert.equal(L.inPortWords({ code: 'Z1', name: 'x', cc: null }, NOW), 'In zona di sosta', 'Z senza kind');
  assert.equal(L.inPortWords({ code: 'ITGOA', name: 'Genova', since }, NOW), 'In porto a Genova (ITGOA) da 2 g');
});

test('radeColors: ≥ 3:1 sul fondo scuro e sulla mappa invertita, tre colori diversi', () => {
  const bg = { fondo: rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')), mare: tileFilter(rgb('#aad3df')), bosco: tileFilter(rgb('#add19e')) };
  assert.deepEqual(Object.keys(L.radeColors).sort(), ['ormeggio', 'rada', 'sosta']);
  assert.equal(new Set(Object.values(L.radeColors)).size, 3);
  for (const [k, c] of Object.entries(L.radeColors)) for (const [n, b] of Object.entries(bg)) assert.ok(ratio(rgb(c), b) >= 3, `${k} su ${n}`);
});

test('portPageWords: gone (404 del server) → stato «gone» con «Zona non più disponibile.»', () => {
  const w = L.portPageWords({ code: 'Z1', archive: true, ok: false, gone: true }, NOW, {});
  assert.equal(w.state, 'gone');
  assert.equal(w.text, 'Zona non più disponibile.');
  assert.deepEqual(w.groups, []);
});
