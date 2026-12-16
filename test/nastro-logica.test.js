// Lotto C (media-3), punto 73: nastro dei filtri rapidi nell'header (RIBBON, ribbonState, ribbonApply di
// public/ais-logic.js). Una pillola per tipo = types con solo quella chiave (gli altri criteri restano); di nuovo sulla
// stessa = «Tutte»; «Ferme» = moving=0 acceso/spento, indipendente dal tipo. Il comportamento nella pagina è in
// test/pagina-nastro.test.js, i parametri tipi/moto del link in test/link-logica.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

const f = q => AL.parseFilter(q);
// filtro che ribbonApply chiede di applicare (come fa la pagina: parseFilter della query)
const applied = r => AL.parseFilter(r.q);

test('RIBBON: «Tutte», le nove categorie di TYPES nell\'ordine del nastro, poi «Ferme» e «Segnalate»; chiavi di TYPES', () => {
  assert.deepEqual(AL.RIBBON.map(r => r.key),
    ['all', 'cargo', 'tanker', 'passenger', 'fishing', 'pleasure', 'tug', 'highspeed', 'authority', 'other', 'still', 'flagged']);
  assert.deepEqual(AL.RIBBON.map(r => r.label), ['Tutte', 'Cargo', 'Cisterne', 'Passeggeri', 'Pesca', 'Diporto',
    'Rimorchiatori', 'Veloci', 'Soccorso e autorità', 'Altro', 'Ferme', 'Segnalate']);
  const types = new Set(AL.TYPES.map(t => t.key));
  for (const r of AL.RIBBON.slice(1, -2)) assert.ok(types.has(r.key), r.key);
  assert.equal(AL.RIBBON.length - 3, AL.TYPES.length, 'ogni tipo ha la sua pillola');
});

test('ribbonState: nessun filtro → solo «Tutte»', () => {
  assert.deepEqual(AL.ribbonState(null), ['all']);
  assert.deepEqual(AL.ribbonState(f({ minSog: '5' })), ['all'], 'altri criteri: «Tutte» per i tipi');
});

test('ribbonState: un tipo solo → la sua pillola; due tipi → nessuna pillola di tipo', () => {
  assert.deepEqual(AL.ribbonState(f({ types: 'tanker' })), ['tanker']);
  assert.deepEqual(AL.ribbonState(f({ types: 'cargo,tanker' })), []);
});

test('ribbonState: moving=0 → «Ferme» insieme al tipo; moving=1 non è «Ferme»', () => {
  assert.deepEqual(AL.ribbonState(f({ types: 'tanker', moving: '0' })), ['tanker', 'still']);
  assert.deepEqual(AL.ribbonState(f({ moving: '0' })), ['all', 'still']);
  assert.deepEqual(AL.ribbonState(f({ moving: '1' })), ['all']);
});

test('ribbonState: nessun tipo acceso (noTypes) → nessuna pillola di tipo; «Ferme» segue moving', () => {
  assert.deepEqual(AL.ribbonState(null, { noTypes: true }), []);
  assert.deepEqual(AL.ribbonState(f({ moving: '0' }), { noTypes: true }), ['still']);
});

test('ribbonApply: una pillola di tipo → types con solo quella chiave, gli altri criteri restano', () => {
  const r = AL.ribbonApply('tanker', f({ types: 'cargo,passenger', minSog: '5', hazard: '1' }));
  assert.equal(AL.filterKey(applied(r)), 'types=tanker&minSog=5&hazard=1');
  assert.deepEqual(r.none, { types: false, status: false });
});

test('ribbonApply: di nuovo sulla pillola premuta → tipi liberi (come «Tutte»)', () => {
  const r = AL.ribbonApply('tanker', f({ types: 'tanker', minSog: '5' }));
  assert.equal(AL.filterKey(applied(r)), 'minSog=5');
  assert.equal(applied(AL.ribbonApply('tanker', f({ types: 'tanker' }))), null, 'solo il tipo: nessun filtro');
});

test('ribbonApply: «Tutte» toglie solo i tipi (anche «nessun tipo acceso»), lo stato vuoto resta', () => {
  const r = AL.ribbonApply('all', f({ types: 'cargo', seen: '15', moving: '0' }));
  assert.equal(AL.filterKey(applied(r)), 'seen=15&moving=0');
  const n = AL.ribbonApply('all', null, { noTypes: true, noStatus: true });
  assert.deepEqual(n.none, { types: false, status: true });
  assert.equal(applied(n), null);
});

test('ribbonApply: una pillola di tipo con nessun tipo acceso → solo quel tipo', () => {
  const r = AL.ribbonApply('fishing', null, { noTypes: true });
  assert.equal(AL.filterKey(applied(r)), 'types=fishing');
  assert.equal(r.none.types, false);
});

test('ribbonApply: «Ferme» accende e spegne moving=0, il tipo (anche nessun tipo acceso) resta', () => {
  const on = AL.ribbonApply('still', f({ types: 'tanker' }));
  assert.equal(AL.filterKey(applied(on)), 'types=tanker&moving=0');
  const off = AL.ribbonApply('still', applied(on));
  assert.equal(AL.filterKey(applied(off)), 'types=tanker');
  const fromMoving = AL.ribbonApply('still', f({ moving: '1' }));
  assert.equal(AL.filterKey(applied(fromMoving)), 'moving=0', 'da «in moto» a «ferme»');
  const none = AL.ribbonApply('still', null, { noTypes: true });
  assert.deepEqual(none.none, { types: true, status: false });
  assert.equal(AL.filterKey(applied(none)), 'moving=0');
});

test('ribbonApply: chiave sconosciuta → filtro invariato; mai eccezioni', () => {
  const cur = f({ types: 'cargo', maxSog: '10' });
  assert.equal(AL.filterKey(applied(AL.ribbonApply('pippo', cur))), 'types=cargo&maxSog=10');
  assert.doesNotThrow(() => AL.ribbonApply(undefined, undefined, undefined));
  assert.deepEqual(AL.ribbonState(undefined, undefined), ['all']);
});

test('filterQuery: parametri di parseFilter dal filtro, andata e ritorno', () => {
  for (const q of [{ types: 'cargo,tanker', status: 'moored', minSog: '5', maxSog: '20', seen: '15', moving: '1', hazard: '1' },
    { moving: '0' }, { status: 'anchor,other' }]) {
    const x = f(q);
    assert.deepEqual(f(AL.filterQuery(x)), x, JSON.stringify(q));
  }
  assert.deepEqual(AL.filterQuery(null), { types: '', status: '', minSog: '', maxSog: '', seen: '', moving: '', hazard: '', flagged: '' });
});
