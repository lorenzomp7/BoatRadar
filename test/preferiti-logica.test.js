// Lotto B (media-3, punto 26): le mie navi, funzioni pure in public/ais-logic.js. parseFavs legge
// localStorage['boatradar:preferite'] ({ v: 1, ships: [{ mmsi, alias, emoji, added }] }) senza mai lanciare; setFav e
// removeFav restituiscono un elenco nuovo; favLabel e favLine sono i testi di titolo, tooltip e righe di «Le mie navi».
// La pagina: test/pagina-preferiti.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const raw = x => JSON.stringify(x);
const fav = (mmsi, extra = {}) => ({ mmsi, alias: null, emoji: null, added: null, ...extra });

test('FAV_MAX = 49: preferite + selezionata = 50, il tetto di include=; 12 emoji ammesse, ognuna con il nome', () => {
  assert.equal(AL.FAV_MAX, 49);
  assert.equal(AL.FAV_MAX + 1, 50);
  assert.equal(AL.includeParam(Array.from({ length: 60 }, (_, i) => i + 1)).split(',').length, AL.FAV_MAX + 1);
  assert.deepEqual([...AL.FAV_EMOJI], ['⭐', '🚢', '⛴️', '⛵', '🛥️', '🚤', '⚓', '🛟', '🐟', '❤️', '🏠', '📍']);
  for (const e of AL.FAV_EMOJI) assert.ok(typeof AL.FAV_EMOJI_NAMES[e] === 'string' && AL.FAV_EMOJI_NAMES[e].length > 2, e);
});

test('parseFavs: formato valido, nell\'ordine salvato', () => {
  assert.deepEqual(AL.parseFavs(raw({ v: 1, ships: [{ mmsi: 247123450, alias: 'Barca di Marco', emoji: '⛵', added: 1000 },
    { mmsi: 636000001 }] })), [fav(247123450, { alias: 'Barca di Marco', emoji: '⛵', added: 1000 }), fav(636000001)]);
});

test('parseFavs: JSON rotto, versione diversa o forma sbagliata → vuoto; mai eccezioni', () => {
  for (const r of [null, undefined, '', 'x', '{', '[]', '"testo"', '42', 'null', raw({ v: 2, ships: [{ mmsi: 1 }] }),
    raw({ ships: [{ mmsi: 1 }] }), raw({ v: 1, ships: {} }), raw({ v: 1, ships: 'x' }), 12, {}, raw({ v: 1 })])
    assert.deepEqual(AL.parseFavs(r), [], String(r));
});

test('parseFavs: MMSI interi 1–999999999 senza doppioni; alias ripulito e tagliato a 32; emoji solo dall\'elenco', () => {
  const r = AL.parseFavs(raw({ v: 1, ships: [{ mmsi: 0 }, { mmsi: -5 }, { mmsi: 1e9 }, { mmsi: 1.5 }, { mmsi: '247123450' }, null, 'x',
    { mmsi: 999999999, alias: 'A'.repeat(40) }, { mmsi: 999999999, alias: 'doppione' },
    { mmsi: 247000001, alias: ' Barca\u0000 di\nMarco@ ', emoji: '💣' }, { mmsi: 247000002, alias: 42, emoji: 'GENOVA' },
    { mmsi: 247000003, alias: '   ', emoji: '⚓', added: 'ieri' }, { mmsi: 247000004, alias: '⛵'.repeat(40) }] }));
  assert.deepEqual(r, [fav(999999999, { alias: 'A'.repeat(32) }), fav(247000001, { alias: 'Barca di Marco' }), fav(247000002),
    fav(247000003, { emoji: '⚓' }), fav(247000004, { alias: '⛵'.repeat(32) })]);
  assert.equal([...r[4].alias].length, 32, 'tagliato per caratteri, mai a metà di un\'emoji');
});

test('parseFavs: al massimo 49 (FAV_MAX), le prime', () => {
  const r = AL.parseFavs(raw({ v: 1, ships: Array.from({ length: 60 }, (_, i) => ({ mmsi: 100 + i })) }));
  assert.equal(r.length, 49);
  assert.equal(r[0].mmsi, 100);
  assert.equal(r.at(-1).mmsi, 148);
});

test('setFav: nuova in fondo; già presente aggiornata al suo posto con added di prima; elenco originale intatto', () => {
  const a = [fav(1, { added: 5 }), fav(2, { added: 6 })];
  const b = AL.setFav(a, { mmsi: 3, alias: 'Tre', emoji: '⛵', added: 7 });
  assert.deepEqual(b.map(x => x.mmsi), [1, 2, 3]);
  assert.deepEqual(b[2], fav(3, { alias: 'Tre', emoji: '⛵', added: 7 }));
  const c = AL.setFav(b, { mmsi: 1, alias: 'Uno <script>', emoji: '💣', added: 99 });
  assert.deepEqual(c.map(x => x.mmsi), [1, 2, 3]);
  assert.deepEqual(c[0], fav(1, { alias: 'Uno <script>', added: 5 }), 'alias ripulito ma testo (l\'escape è della pagina); emoji non ammessa → null');
  assert.equal(a.length, 2, 'a non cambia');
  assert.deepEqual(AL.setFav(a, { mmsi: 'x' }), a, 'non valida: elenco uguale');
});

test('setFav: tetto di 49 → null per una nave nuova, una già presente si aggiorna ancora', () => {
  const full = Array.from({ length: 49 }, (_, i) => fav(100 + i));
  assert.equal(AL.setFav(full, { mmsi: 999 }), null);
  assert.equal(AL.setFav(full, { mmsi: 120, alias: 'X' })[20].alias, 'X');
  assert.equal(AL.setFav(full.slice(0, 48), { mmsi: 999 }).length, 49);
});

test('removeFav: toglie solo quella nave; elenco non valido → vuoto', () => {
  assert.deepEqual(AL.removeFav([fav(1), fav(2), fav(3)], 2).map(x => x.mmsi), [1, 3]);
  assert.deepEqual(AL.removeFav([fav(1)], 9).map(x => x.mmsi), [1]);
  assert.deepEqual(AL.removeFav(null, 1), []);
});

test('favLabel: emoji e alias, o emoji e nome, o il nome; null senza nulla', () => {
  assert.equal(AL.favLabel(fav(1, { alias: 'Barca di Marco', emoji: '⛵' }), 'LAGUNA PRIMA'), '⛵ Barca di Marco');
  assert.equal(AL.favLabel(fav(1, { alias: 'Barca di Marco' }), 'LAGUNA PRIMA'), 'Barca di Marco');
  assert.equal(AL.favLabel(fav(1, { emoji: '⚓' }), 'LAGUNA PRIMA'), '⚓ LAGUNA PRIMA');
  assert.equal(AL.favLabel(fav(1), 'LAGUNA PRIMA'), 'LAGUNA PRIMA');
  assert.equal(AL.favLabel(null, 'LAGUNA PRIMA'), 'LAGUNA PRIMA');
  assert.equal(AL.favLabel(undefined, null), null);
  assert.equal(AL.favLabel(fav(1, { emoji: '⚓' }), null), '⚓');
});

test('favLine: età, stato dichiarato (⚓ per ancora e ormeggio) e destinazione; «non si vede da …» senza posizione valida', () => {
  const MIN = 60000, H = 60 * MIN;
  assert.equal(AL.favLine({ age: 12 * MIN, navStat: 5, destination: 'GENOVA' }), '12 min fa · ⚓ Ormeggiata · → GENOVA');
  assert.equal(AL.favLine({ age: 30 * 1000, navStat: 0 }), 'adesso · In navigazione a motore');
  assert.equal(AL.favLine({ age: 2 * H, navStat: 1, destination: '  ' }), '2 h fa · ⚓ All\'ancora');
  assert.equal(AL.favLine({ age: 5 * MIN }), '5 min fa');
  assert.equal(AL.favLine({ age: 7 * H, gone: true, destination: 'LIVORNO' }), 'non si vede da 7 h · → LIVORNO');
  assert.equal(AL.favLine({ age: 90 * MIN, gone: true, navStat: 0 }), 'non si vede da 1 h 30 min');
  assert.equal(AL.favLine({}), 'nessuna posizione recente');
  assert.equal(AL.favLine({ age: Infinity }), 'nessuna posizione recente');
  assert.equal(AL.favLine(null), 'nessuna posizione recente');
});
