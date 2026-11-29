// Lotto C (media-3), punto 74: pannello dei filtri con il conteggio e filtri attivi sotto il nastro (funzioni pure di
// public/ais-logic.js: filterWithin, previewCount, showLabel, formatCount, activeChips, withoutChip). Il comportamento
// nella pagina è in test/pagina-filtri-pannello.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const f = q => AL.parseFilter(q);
const NOW = Date.UTC(2026, 10, 29, 12);

test('filterWithin: null = nessun vincolo; ogni filtro sta dentro «nessun filtro», «nessun filtro» solo in sé', () => {
  assert.equal(AL.filterWithin(null, null), true);
  assert.equal(AL.filterWithin(f({ types: 'cargo' }), null), true);
  assert.equal(AL.filterWithin(null, f({ types: 'cargo' })), false);
});

test('filterWithin: tipi e stati inclusi', () => {
  assert.equal(AL.filterWithin(f({ types: 'cargo' }), f({ types: 'cargo,tanker' })), true);
  assert.equal(AL.filterWithin(f({ types: 'cargo,tanker' }), f({ types: 'cargo' })), false);
  assert.equal(AL.filterWithin(f({ minSog: '5' }), f({ types: 'cargo' })), false, 'a senza tipi, b con');
  assert.equal(AL.filterWithin(f({ status: 'moored' }), f({ status: 'moored,anchor' })), true);
  assert.equal(AL.filterWithin(f({ status: 'moored,anchor' }), f({ status: 'anchor' })), false);
});

test('filterWithin: velocità (minimo ≥, massimo ≤), ricevute (≤), movimento (uguale o libero), carichi pericolosi', () => {
  assert.equal(AL.filterWithin(f({ minSog: '10' }), f({ minSog: '5' })), true);
  assert.equal(AL.filterWithin(f({ minSog: '3' }), f({ minSog: '5' })), false);
  assert.equal(AL.filterWithin(f({ maxSog: '10' }), f({ minSog: '5' })), false, 'senza minimo in a');
  assert.equal(AL.filterWithin(f({ maxSog: '10' }), f({ maxSog: '20' })), true);
  assert.equal(AL.filterWithin(f({ minSog: '5' }), f({ maxSog: '20' })), false, 'senza massimo in a');
  assert.equal(AL.filterWithin(f({ seen: '15' }), f({ seen: '30' })), true);
  assert.equal(AL.filterWithin(f({ seen: '60' }), f({ seen: '30' })), false);
  assert.equal(AL.filterWithin(f({ types: 'cargo' }), f({ seen: '30' })), false);
  assert.equal(AL.filterWithin(f({ moving: '0' }), f({ moving: '0' })), true);
  assert.equal(AL.filterWithin(f({ moving: '1' }), f({ moving: '0' })), false);
  assert.equal(AL.filterWithin(f({ moving: '0', types: 'cargo' }), f({ types: 'cargo' })), true, 'movimento libero in b');
  assert.equal(AL.filterWithin(f({ hazard: '1' }), f({ hazard: '1', types: 'tanker' })), false, 'tipi in b');
  assert.equal(AL.filterWithin(f({ hazard: '1', types: 'tanker' }), f({ hazard: '1' })), true);
  assert.equal(AL.filterWithin(f({ types: 'tanker' }), f({ hazard: '1' })), false, 'hazard di b ⇒ di a');
});

// navi in mappa: un cargo in moto, una petroliera ormeggiata, una nave senza tipo né velocità (selezionata)
const items = [
  { p: { sog: 12, navStat: 0, ts: NOW - 60000 }, v: { shipType: 70 }, selected: false },
  { p: { sog: 0, navStat: 5, ts: NOW - 60000 }, v: { shipType: 80 }, selected: false },
  { p: { ts: NOW - 60000 }, v: {}, selected: true },
];

test('previewCount: bozza uguale o più stretta del filtro applicato → numero esatto; la selezionata conta sempre', () => {
  assert.deepEqual(AL.previewCount({ items, draft: null, applied: null, now: NOW }), { n: 3, exact: true });
  assert.deepEqual(AL.previewCount({ items, draft: f({ moving: '0' }), applied: null, now: NOW }), { n: 2, exact: true });
  assert.deepEqual(AL.previewCount({ items, draft: f({ types: 'cargo' }), applied: null, now: NOW }), { n: 2, exact: true });
  assert.deepEqual(AL.previewCount({ items, draft: f({ types: 'cargo', moving: '0' }), applied: f({ types: 'cargo' }), now: NOW }),
    { n: 1, exact: true });
});

test('previewCount: bozza più larga del filtro applicato → exact false (le navi in mappa sono già filtrate)', () => {
  assert.deepEqual(AL.previewCount({ items, draft: null, applied: f({ types: 'cargo' }), now: NOW }), { n: 3, exact: false });
  assert.deepEqual(AL.previewCount({ items, draft: f({ types: 'cargo,tanker' }), applied: f({ types: 'cargo' }), now: NOW }),
    { n: 3, exact: false });
});

test('previewCount: nessun tipo o nessuno stato acceso nella bozza → solo la selezionata (esatto); nell\'applicato → almeno', () => {
  assert.deepEqual(AL.previewCount({ items, draft: null, draftNone: { types: true }, applied: null, now: NOW }), { n: 1, exact: true });
  assert.deepEqual(AL.previewCount({ items: items.slice(0, 2), draft: null, draftNone: { status: true }, applied: null, now: NOW }),
    { n: 0, exact: true });
  assert.deepEqual(AL.previewCount({ items: items.slice(2), draft: f({ types: 'cargo' }), applied: null, appliedNone: { types: true }, now: NOW }),
    { n: 1, exact: false });
  assert.deepEqual(AL.previewCount({ items: [], draft: null, applied: null, now: NOW }), { n: 0, exact: true });
  assert.deepEqual(AL.previewCount(), { n: 0, exact: true }, 'senza argomenti: mai eccezioni');
});

test('formatCount: punto delle migliaia, senza Intl', () => {
  assert.equal(AL.formatCount(0), '0');
  assert.equal(AL.formatCount(1), '1');
  assert.equal(AL.formatCount(999), '999');
  assert.equal(AL.formatCount(1240), '1.240');
  assert.equal(AL.formatCount(1000000), '1.000.000');
  assert.equal(AL.formatCount(NaN), '0');
  assert.equal(AL.formatCount(-3), '0');
});

test('showLabel: «Mostra 1 nave», «Mostra 1.240 navi», «Mostra almeno …», «Nessuna nave con questi filtri»', () => {
  assert.equal(AL.showLabel(1, true), 'Mostra 1 nave');
  assert.equal(AL.showLabel(1240, true), 'Mostra 1.240 navi');
  assert.equal(AL.showLabel(1240, false), 'Mostra almeno 1.240 navi');
  assert.equal(AL.showLabel(1, false), 'Mostra almeno 1 nave');
  assert.equal(AL.showLabel(0, true), 'Nessuna nave con questi filtri');
  assert.equal(AL.showLabel(0, false), 'Mostra le navi con questi filtri', 'zero non esatto: non si sa');
});

test('activeChips: un pulsante per criterio, nell\'ordine del filtro, con testi brevi', () => {
  assert.deepEqual(AL.activeChips(null), []);
  assert.deepEqual(AL.activeChips(f({ types: 'tanker', status: 'moored', minSog: '5', maxSog: '20', seen: '15', moving: '0', hazard: '1' })), [
    { key: 'types', label: 'Cisterne' }, { key: 'status', label: 'Ormeggiata' }, { key: 'sog', label: 'Da 5 a 20 kn' },
    { key: 'seen', label: 'Ultimi 15 min' }, { key: 'moving', label: 'Ferme' }, { key: 'hazard', label: 'Carichi pericolosi' }]);
  const one = (q, none) => AL.activeChips(f(q), none)[0]?.label;
  assert.equal(one({ types: 'cargo,tanker' }), 'Cargo, Cisterne');
  // un tipo solo: il nome della sua pillola del nastro (la pillola «Cisterne» dà «Cisterne ×», non «Petroliera ×»)
  assert.equal(one({ types: 'tug' }), 'Rimorchiatori');
  assert.equal(one({ types: 'authority' }), 'Soccorso e autorità');
  assert.equal(one({ types: 'cargo,tanker,fishing' }), '3 tipi');
  assert.equal(one({ status: 'moored,anchor' }), '2 stati');
  assert.equal(one({ minSog: '0.5' }), 'Da 0,5 kn');
  assert.equal(one({ maxSog: '3' }), 'Fino a 3 kn');
  assert.equal(one({ seen: '60' }), 'Ultima ora');
  assert.equal(one({ seen: '180' }), 'Ultime 3 h');
  assert.equal(one({ moving: '1' }), 'In moto');
  assert.deepEqual(AL.activeChips(null, { types: true, status: true }),
    [{ key: 'types', label: 'Nessun tipo' }, { key: 'status', label: 'Nessuno stato' }]);
});

test('withoutChip: toglie solo quel criterio (velocità: da e a insieme); l\'ultimo → nessun filtro', () => {
  const all = f({ types: 'tanker', minSog: '5', maxSog: '20', moving: '0' });
  const out = (fl, none, key) => { const r = AL.withoutChip(fl, none, key); return [AL.filterKey(AL.parseFilter(r.q)), r.none]; };
  assert.deepEqual(out(all, {}, 'moving'), ['types=tanker&minSog=5&maxSog=20', { types: false, status: false }]);
  assert.deepEqual(out(all, {}, 'sog'), ['types=tanker&moving=0', { types: false, status: false }]);
  assert.deepEqual(out(all, {}, 'types'), ['minSog=5&maxSog=20&moving=0', { types: false, status: false }]);
  assert.deepEqual(out(f({ seen: '15' }), {}, 'seen'), ['', { types: false, status: false }]);
  assert.equal(AL.parseFilter(AL.withoutChip(f({ hazard: '1' }), {}, 'hazard').q), null);
  assert.deepEqual(out(f({ status: 'moored' }), { types: true }, 'types'), ['status=moored', { types: false, status: false }]);
  assert.deepEqual(out(null, { types: true, status: true }, 'status'), ['', { types: true, status: false }]);
  assert.deepEqual(out(all, {}, 'pippo'), ['types=tanker&minSog=5&maxSog=20&moving=0', { types: false, status: false }]);
});

// Integrazione con il lotto B: «Solo le mie navi» (favOnly, fav=1 solo della pagina) nel conteggio e fra i filtri attivi.
// Le preferite arrivano sempre con include= (anche fuori vista e con la vista spenta): con la bozza «Solo le mie navi» il
// numero è esatto se la bozza è uguale o più stretta del filtro applicato; senza preferite è 0 (più la selezionata).
const favItems = [
  { p: { sog: 12, navStat: 0, ts: NOW - 60000 }, v: { shipType: 70 }, fav: true },
  { p: { sog: 0, navStat: 5, ts: NOW - 60000 }, v: { shipType: 80 }, fav: false },
  { p: { sog: 0, navStat: 5, ts: NOW - 60000 }, v: { shipType: 36 }, fav: true },
];

test('previewCount con «Solo le mie navi»: solo le preferite (e la selezionata); esatto se la bozza è dentro il filtro', () => {
  assert.deepEqual(AL.previewCount({ items: favItems, draft: null, draftNone: { fav: true }, applied: null, now: NOW }), { n: 2, exact: true });
  assert.deepEqual(AL.previewCount({ items: favItems, draft: f({ moving: '0' }), draftNone: { fav: true }, applied: null, now: NOW }),
    { n: 1, exact: true });
  assert.deepEqual(AL.previewCount({ items: [{ ...favItems[1], selected: true }], draft: null, draftNone: { fav: true }, applied: null, now: NOW }),
    { n: 1, exact: true }, 'la selezionata conta sempre');
  assert.deepEqual(AL.previewCount({ items: favItems, draft: null, draftNone: { fav: true }, applied: f({ types: 'cargo' }), now: NOW }),
    { n: 2, exact: false }, 'bozza più larga del filtro applicato: almeno');
});

test('previewCount con «Solo le mie navi» e nessuna preferita → 0, esatto', () => {
  const none = favItems.map(it => ({ ...it, fav: false }));
  assert.deepEqual(AL.previewCount({ items: none, draft: null, draftNone: { fav: true }, applied: null, now: NOW }), { n: 0, exact: true });
  assert.deepEqual(AL.previewCount({ items: none, draft: null, draftNone: { fav: true }, applied: f({ types: 'cargo' }), favCount: 0, now: NOW }),
    { n: 0, exact: true }, 'nessuna preferita: 0 qualunque sia il filtro applicato');
  assert.equal(AL.showLabel(0, true), 'Nessuna nave con questi filtri');
});

test('previewCount: «Solo le mie navi» applicato e tolto nella bozza → almeno (in mappa ci sono solo le preferite)', () => {
  assert.deepEqual(AL.previewCount({ items: favItems.filter(it => it.fav), draft: null, applied: null, appliedNone: { fav: true }, now: NOW }),
    { n: 2, exact: false });
  assert.deepEqual(AL.previewCount({ items: favItems.filter(it => it.fav), draft: null, draftNone: { fav: true }, applied: null,
    appliedNone: { fav: true }, now: NOW }), { n: 2, exact: true }, 'acceso in entrambi: esatto');
});

test('activeChips e withoutChip: «Solo le mie navi» per primo; toglierlo spegne solo lui', () => {
  assert.deepEqual(AL.activeChips(f({ types: 'cargo' }), { fav: true }),
    [{ key: 'fav', label: 'Solo le mie navi' }, { key: 'types', label: 'Cargo' }]);
  assert.deepEqual(AL.activeChips(null, { fav: true }), [{ key: 'fav', label: 'Solo le mie navi' }]);
  const r = AL.withoutChip(f({ types: 'cargo' }), { types: false, status: false, fav: true }, 'fav');
  assert.equal(AL.filterKey(AL.parseFilter(r.q)), 'types=cargo');
  assert.deepEqual(r.none, { types: false, status: false, fav: false });
  const k = AL.withoutChip(f({ types: 'cargo', moving: '0' }), { types: false, status: false, fav: true }, 'moving');
  assert.deepEqual(k.none, { types: false, status: false, fav: true }, 'gli altri chip lasciano «Solo le mie navi» com\'è');
});
