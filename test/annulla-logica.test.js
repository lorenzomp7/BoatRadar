// Gruppo 5, lotto B, punto 81: togliere senza conferma, con «Annulla». restoreAt (public/ais-logic.js) rimette un elemento
// tolto al suo posto: all'indice di prima, mai oltre la fine (la lista può essere cambiata nel frattempo), senza doppioni.
// La pagina: test/pagina-annulla.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { restoreAt } = require('../public/ais-logic');

const byId = (a, b) => a.id === b.id;

test('restoreAt: rimette l\'elemento all\'indice di prima (in mezzo, in cima, in fondo)', () => {
  assert.deepEqual(restoreAt(['a', 'c'], 'b', 1), ['a', 'b', 'c']);
  assert.deepEqual(restoreAt(['b', 'c'], 'a', 0), ['a', 'b', 'c']);
  assert.deepEqual(restoreAt(['a', 'b'], 'c', 2), ['a', 'b', 'c']);
});

test('restoreAt: lista cambiata nel frattempo → mai oltre la fine; indice non valido → in fondo', () => {
  assert.deepEqual(restoreAt(['a'], 'z', 5), ['a', 'z']);
  assert.deepEqual(restoreAt([], 'z', 3), ['z']);
  assert.deepEqual(restoreAt(['a', 'b'], 'z', -1), ['a', 'b', 'z']);
  assert.deepEqual(restoreAt(['a', 'b'], 'z', NaN), ['a', 'b', 'z']);
  assert.deepEqual(restoreAt(['a', 'b'], 'z', 1.5), ['a', 'b', 'z']);
});

test('restoreAt: già presente (doppione, con same) → la lista resta com\'è, nuova copia; non cambia l\'originale', () => {
  const list = [{ id: 1, n: 'x' }, { id: 2 }];
  const out = restoreAt(list, { id: 1, n: 'y' }, 0, byId);
  assert.deepEqual(out, list);
  assert.notEqual(out, list);
  const src = ['a', 'c'];
  restoreAt(src, 'b', 1);
  assert.deepEqual(src, ['a', 'c'], 'l\'originale non cambia');
});

test('restoreAt: lista non valida → solo l\'elemento', () => {
  assert.deepEqual(restoreAt(null, 'a', 0), ['a']);
  assert.deepEqual(restoreAt(undefined, 'a', 2), ['a']);
});
