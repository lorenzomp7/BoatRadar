// Lotto B, punto 72: ricerche recenti e navi aperte di recente, funzioni pure in public/ais-logic.js. parseRecent legge
// localStorage['boatradar:recenti'] ({ v: 1, q: [testi], ships: [{ mmsi, name }] }) senza mai lanciare; pushRecent mette
// una voce in cima senza doppioni. La pagina: test/pagina-recenti.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const EMPTY = { q: [], ships: [] };
const raw = x => JSON.stringify(x);

test('parseRecent: formato valido', () => {
  assert.deepEqual(AL.parseRecent(raw({ v: 1, q: ['GEMELLA', 'laguna'], ships: [{ mmsi: 247123450, name: 'LAGUNA PRIMA' }, { mmsi: 636000001 }] })),
    { q: ['GEMELLA', 'laguna'], ships: [{ mmsi: 247123450, name: 'LAGUNA PRIMA' }, { mmsi: 636000001, name: null }] });
});

test('parseRecent: JSON non valido, versione diversa o forma sbagliata → vuoto; mai eccezioni', () => {
  for (const r of [null, undefined, '', 'x', '{', '[]', '"testo"', '42', 'null', raw({ v: 2, q: ['A'] }), raw({ q: ['AB'] }),
    raw({ v: 1, q: 'AB', ships: {} }), 12, {}, raw({ v: 1, q: null, ships: null })])
    assert.deepEqual(AL.parseRecent(r), EMPTY, String(r));
  assert.deepEqual(AL.parseRecent(raw({ v: 1, ships: [{ mmsi: 1 }] })), { q: [], ships: [{ mmsi: 1, name: null }] }, 'q mancante');
});

test('parseRecent: testi ripuliti, da 2 a 64 caratteri; MMSI validi; nomi ripuliti e tagliati a 64', () => {
  const long = 'A'.repeat(65);
  const r = AL.parseRecent(raw({ v: 1, q: ['  GEM\u0000ELLA ', 'x', '', long, 'A'.repeat(64), 5, null, {}],
    ships: [{ mmsi: 0 }, { mmsi: -5 }, { mmsi: 1e9 }, { mmsi: 1.5 }, { mmsi: '247123450' }, null, 'x', { mmsi: 999999999, name: long },
      { mmsi: 247000001, name: ' NOME\nDUE ' }, { mmsi: 247000002, name: 42 }] }));
  assert.deepEqual(r.q, ['GEM ELLA', 'A'.repeat(64)]);
  assert.deepEqual(r.ships, [{ mmsi: 999999999, name: 'A'.repeat(64) }, { mmsi: 247000001, name: 'NOME DUE' }, { mmsi: 247000002, name: null }]);
});

test('parseRecent: al massimo 8 per tipo, senza doppioni (testi uguali senza maiuscole e accenti, stesso MMSI)', () => {
  const q = ['GEMELLA', 'gemella', 'Gèmella', ...Array.from({ length: 12 }, (_, i) => 'NAVE ' + i)];
  const ships = [{ mmsi: 1, name: 'A' }, { mmsi: 1, name: 'B' }, ...Array.from({ length: 12 }, (_, i) => ({ mmsi: 100 + i }))];
  const r = AL.parseRecent(raw({ v: 1, q, ships }));
  assert.equal(r.q.length, 8);
  assert.deepEqual(r.q.slice(0, 2), ['GEMELLA', 'NAVE 0']);
  assert.equal(r.ships.length, 8);
  assert.deepEqual(r.ships[0], { mmsi: 1, name: 'A' });
});

test('pushRecent: in cima, senza doppioni, al massimo max; mai eccezioni', () => {
  assert.deepEqual(AL.pushRecent(['b', 'a'], 'a'), ['a', 'b']);
  assert.deepEqual(AL.pushRecent(['b', 'a'], 'c', { max: 2 }), ['c', 'b']);
  const same = (x, y) => x.mmsi === y.mmsi;
  assert.deepEqual(AL.pushRecent([{ mmsi: 1, name: 'A' }, { mmsi: 2 }], { mmsi: 2, name: 'B' }, { same }),
    [{ mmsi: 2, name: 'B' }, { mmsi: 1, name: 'A' }]);
  const nine = Array.from({ length: 9 }, (_, i) => String(i));
  assert.equal(AL.pushRecent(nine, 'x').length, 8, 'max 8 di default');
  assert.deepEqual(AL.pushRecent(null, 'x'), ['x']);
  assert.deepEqual(AL.pushRecent('abc', 'x'), ['x']);
  assert.doesNotThrow(() => AL.pushRecent([1], 2, { same: () => { throw new Error('no'); } }));
  const orig = ['a'];
  AL.pushRecent(orig, 'b');
  assert.deepEqual(orig, ['a'], 'non cambia la lista di partenza');
});
