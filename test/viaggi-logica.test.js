// Voce 102 (storico e viaggi): funzioni pure di public/ais-logic.js per la sezione «Viaggi e storico» della scheda
// (historyWords, inPortWords, voyageWords). La pagina: test/pagina-storico.test.js; il server: test/archivio-server.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/ais-logic.js');

// mezzogiorno UTC: la data locale è la stessa in ogni fuso da -11 a +11
const T = (d, h = 12, mi = 0) => Date.UTC(2026, 11, d, h, mi);

test('historyWords: prima e ultima volta, cambi in ordine, testi senza HTML (esc() lo fa la pagina)', () => {
  const w = L.historyWords({ first: T(1), last: T(12), cambi: [
    [T(12), 'destinazione', 'GENOVA', 'LIVORNO'], [T(10), 'nome', 'VECCHIA', 'NUOVA'], [T(9), 'pescaggio', '7.5', '8.2'],
    [T(8), 'bandiera', 'Italia', 'Portogallo'] ] });
  assert.match(w.seen, /^Vista la prima volta il 1 dic 2026, ultima il 12 dic 2026\.$/);
  assert.equal(w.cambi.length, 4);
  assert.equal(w.cambi[0], '12 dic 2026 · Destinazione: GENOVA → LIVORNO');
  assert.equal(w.cambi[1], '10 dic 2026 · Nome: VECCHIA → NUOVA');
  assert.equal(w.cambi[2], '9 dic 2026 · Pescaggio: 7,5 → 8,2 m');
  assert.equal(w.cambi[3], '8 dic 2026 · Bandiera: Italia → Portogallo');
});

test('historyWords: dati mancanti o non validi → null o elenco vuoto, mai eccezioni', () => {
  assert.equal(L.historyWords(null), null);
  assert.equal(L.historyWords({}), null);
  const w = L.historyWords({ first: T(1), last: T(2), cambi: [[T(2), 'sconosciuto', 'a', 'b'], 'x', null, [NaN, 'nome', 'a', 'b']] });
  assert.deepEqual(w.cambi, []);
  assert.equal(L.historyWords({ first: 'ieri', last: 5, cambi: 7 }), null);
});

test('inPortWords: «In porto a Genova (ITGOA) da …»; senza porto null', () => {
  const now = T(12);
  assert.equal(L.inPortWords(null, now), null);
  assert.equal(L.inPortWords({ code: 'ITGOA', name: 'Genova', cc: 'IT', since: now - 2 * 86400e3 }, now), 'In porto a Genova (ITGOA) da 2 g');
  assert.equal(L.inPortWords({ code: 'ITGOA', name: 'Genova', since: now - 3 * 3600e3 }, now), 'In porto a Genova (ITGOA) da 3 h');
  assert.equal(L.inPortWords({ code: 'ITGOA', name: 'Genova' }, now), 'In porto a Genova (ITGOA)');
  assert.equal(L.inPortWords({ code: 5 }, now), null);
});

test('voyageWords: tratta, partenza, arrivo, durata e distanza con le unità scelte; tratto non visto; destinazione dichiarata', () => {
  const v = { from: { code: 'ITGOA', name: 'Genova' }, to: { code: 'ESBCN', name: 'Barcelona' }, dep: T(10, 8), arr: T(11, 5, 50), durMs: 21.83 * 3600e3,
    distM: 350 * 1852, unseen: false, dest: { text: 'BARCELONA', code: 'ESBCN' } };
  const w = L.voyageWords(v, { dist: 'nm' });
  assert.match(w, /^GOA → BCN · partito 10 dic \d\d:\d\d · arrivato 11 dic \d\d:\d\d · 21 h 50 min · 350 NM · dichiarata: BARCELONA ✓$/);
  const km = L.voyageWords({ ...v, dest: { text: 'VALENCIA', code: 'ESVLC' }, unseen: true }, { dist: 'km' });
  assert.match(km, /648 km/);
  assert.match(km, / · tratto non visto/);
  assert.match(km, / · dichiarata: VALENCIA$/);
  assert.doesNotMatch(km, /✓/);
  assert.doesNotMatch(L.voyageWords({ ...v, dest: null }), /dichiarata/);
  assert.doesNotMatch(L.voyageWords({ ...v, distM: null }), /NM|km/);
  assert.equal(L.voyageWords(null), null);
  assert.equal(L.voyageWords({ from: {}, to: {} }), null);
});

test('inPortWords e voyageWords con le zone (punto 98): rada e ormeggio, estremi «rada» e «ormeggio»', () => {
  const now = T(12);
  assert.equal(L.inPortWords({ code: 'Z77', name: 'Rada 40,00° N 5,00° E', cc: null, kind: 'rada', since: now - 2 * 86400e3 }, now), 'In rada da 2 g');
  assert.equal(L.inPortWords({ code: 'Z77', name: 'x', cc: null, kind: 'ormeggio', since: now - 2 * 86400e3 }, now), 'All\'ormeggio da 2 g');
  const v = { from: { code: 'ITGOA', name: 'Genova' }, to: { code: 'Z77', name: 'Rada', cc: null, kind: 'rada' }, dep: T(10, 8), arr: T(10, 12), durMs: 4 * 3600e3, distM: 20 * 1852, unseen: false, dest: null };
  assert.match(L.voyageWords(v, { dist: 'nm' }), /^GOA → rada · partito 10 dic \d\d:\d\d · arrivato 10 dic \d\d:\d\d · 4 h · 20 NM$/);
  const w = L.voyageWords({ ...v, from: { code: 'Z5', kind: 'ormeggio' }, to: { code: 'ESBCN' } }, { dist: 'nm' });
  assert.match(w, /^ormeggio → BCN · /);
  assert.match(L.voyageWords({ ...v, to: { code: 'Z9', kind: 'sosta' } }, {}), /^GOA → sosta · /);
});
