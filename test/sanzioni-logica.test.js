// Piani 107, 104 e 105: funzioni pure di public/ais-logic.js. Filtro «flagged» (parseFilter, filterKey, passesFilter, filterCount,
// filterQuery, filterWithin, nastro e chip), identityRows, sanctionWords, OWNER_SOURCES e autoOwners. Pagina: test/pagina-*.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

test('parseFilter e filterKey: flagged=1 in coda dopo hazard; altri valori = nessun vincolo; le chiavi di prima non cambiano', () => {
  assert.equal(AL.parseFilter({ flagged: '1' }).flagged, true);
  assert.equal(AL.parseFilter({ flagged: '0' }), null);
  assert.equal(AL.parseFilter({ flagged: 'si' }), null);
  assert.equal(AL.filterKey(AL.parseFilter({ flagged: '1' })), 'flagged=1');
  assert.equal(AL.filterKey(AL.parseFilter({ hazard: '1', flagged: '1', types: 'cargo' })), 'types=cargo&hazard=1&flagged=1');
  assert.equal(AL.filterKey(AL.parseFilter({ types: 'cargo', moving: '0', hazard: '1' })), 'types=cargo&moving=0&hazard=1');
  const f = AL.parseFilter(Object.fromEntries(new URLSearchParams('seen=15&hazard=1&flagged=1')));
  assert.deepEqual(AL.parseFilter(Object.fromEntries(new URLSearchParams(AL.filterKey(f)))), f, 'giro completo');
});

test('passesFilter: flagged col quinto argomento (server) o con v.flg (pagina)', () => {
  const f = AL.parseFilter({ flagged: '1' }), p = { sog: 5, navStat: 0, ts: 1000 };
  assert.equal(AL.passesFilter(p, { shipType: 70 }, f, 1000), false);
  assert.equal(AL.passesFilter(p, { shipType: 70, flg: 1 }, f, 1000), true);
  assert.equal(AL.passesFilter(p, {}, f, 1000, true), true);
  assert.equal(AL.passesFilter(p, { flg: 1 }, f, 1000, false), false);
  assert.equal(AL.passesFilter(p, {}, null, 1000), true);
  assert.equal(AL.passesFilter(p, {}, AL.parseFilter({ hazard: '1' }), 1000), false);
});

test('acceptedFilterKey: un server vecchio che non conosce flagged → la parte accettata è senza flagged', () => {
  assert.equal(AL.acceptedFilterKey('types=cargo&flagged=1', 'types=cargo'), 'types=cargo');
  assert.equal(AL.acceptedFilterKey('flagged=1', 'flagged=1'), 'flagged=1');
  assert.equal(AL.acceptedFilterKey('flagged=1', ''), '');
});

test('filterCount, filterQuery, filterWithin con flagged', () => {
  const f = AL.parseFilter({ flagged: '1', hazard: '1' });
  assert.equal(AL.filterCount(f), 2);
  assert.equal(AL.filterQuery(f).flagged, '1');
  assert.equal(AL.filterQuery(null).flagged, '');
  assert.deepEqual(AL.parseFilter(AL.filterQuery(f)), f);
  const flagged = AL.parseFilter({ flagged: '1' });
  assert.equal(AL.filterWithin(flagged, flagged), true);
  assert.equal(AL.filterWithin(null, flagged), false);
  assert.equal(AL.filterWithin(AL.parseFilter({ hazard: '1' }), flagged), false);
  assert.equal(AL.filterWithin(AL.parseFilter({ hazard: '1', flagged: '1' }), flagged), true);
  assert.equal(AL.filterWithin(flagged, null), true);
});

test('nastro: pillola «Segnalate» dopo «Ferme»; ribbonState e ribbonApply accendono e spengono flagged, il resto resta', () => {
  const keys = AL.RIBBON.map(r => r.key);
  assert.equal(keys[keys.indexOf('still') + 1], 'flagged');
  assert.equal(AL.RIBBON.find(r => r.key === 'flagged').label, 'Segnalate');
  const on = AL.parseFilter(AL.ribbonApply('flagged', AL.parseFilter({ types: 'cargo', moving: '0' })).q);
  assert.equal(on.flagged, true);
  assert.deepEqual(on.types, ['cargo']);
  assert.equal(on.moving, false);
  assert.deepEqual(AL.ribbonState(on), ['cargo', 'still', 'flagged']);
  assert.equal(AL.parseFilter(AL.ribbonApply('flagged', on).q).flagged, null);
  assert.equal(AL.ribbonState(null).includes('flagged'), false);
  // «Tutte» e un tipo lasciano flagged com'è
  assert.equal(AL.parseFilter(AL.ribbonApply('all', on).q).flagged, true);
  assert.equal(AL.parseFilter(AL.ribbonApply('tanker', on).q).flagged, true);
});

test('chip «Navi segnalate» e withoutChip', () => {
  const f = AL.parseFilter({ flagged: '1', moving: '0' });
  const chips = AL.activeChips(f);
  assert.deepEqual(chips.map(c => c.key), ['moving', 'flagged']);
  assert.equal(chips[1].label, 'Navi segnalate');
  const r = AL.withoutChip(f, {}, 'flagged');
  assert.equal(AL.parseFilter(r.q).flagged, null);
  assert.equal(AL.parseFilter(r.q).moving, false);
});

test('LOC_COLS: flg in coda; encode/decode portano flg', () => {
  assert.equal(AL.LOC_COLS[AL.LOC_COLS.length - 1], 'flg');
  const fc = { filter: '', total: 1, features: [{ mmsi: 247000001, geometry: { coordinates: [9, 44] }, properties: { mmsi: 247000001, timestampExternal: 1000, flg: 1 } }] };
  const body = AL.encodeLocations(fc, { time: 2000 });
  assert.equal(body.rows[0][AL.LOC_COLS.indexOf('flg')], 1);
  assert.equal(AL.decodeLocations(body).features[0].properties.flg, 1);
});

test('identityRows: solo i campi presenti, plurale, foto con indirizzi codificati, QID non valido senza link', () => {
  const wd = { q: 'Q1001', year: 2023, builder: 'Cantiere X', owners: [{ q: 'Q1', name: 'Anna' }, { q: 'Q2', name: 'Beta' }], port: 'Porto Y',
    photo: { file: 'Koru 2023 #1.jpg', author: 'Mario Rossi', license: 'CC BY-SA 4.0' } };
  const r = AL.identityRows(wd);
  assert.deepEqual(r.rows.map(x => x.key), ['year', 'builder', 'owners', 'port']);
  assert.deepEqual(r.rows.map(x => x.label), ['Anno (entrata in servizio)', 'Cantiere', 'Proprietari', 'Porto di registro']);
  assert.equal(r.rows[2].text, 'Anna, Beta');
  assert.equal(r.itemUrl, 'https://www.wikidata.org/wiki/Q1001');
  assert.equal(r.photo.src, 'https://commons.wikimedia.org/wiki/Special:FilePath/Koru%202023%20%231.jpg?width=480');
  assert.equal(r.photo.page, 'https://commons.wikimedia.org/wiki/File:Koru%202023%20%231.jpg');
  assert.equal(r.photo.credit, 'Foto: Mario Rossi, CC BY-SA 4.0, Wikimedia Commons');
  const one = AL.identityRows({ q: 'Q5', owners: [{ q: 'Q1', name: 'Anna' }] });
  assert.deepEqual(one.rows.map(x => x.label), ['Proprietario']);
  assert.equal(one.photo, null);
  const bad = AL.identityRows({ q: 'javascript:alert(1)', builder: '  ', photo: { file: 'a/b.jpg', author: 'x', license: 'y' } });
  assert.equal(bad.itemUrl, null);
  assert.deepEqual(bad.rows, []);
  assert.equal(bad.photo, null);
  assert.deepEqual(AL.identityRows(null), { rows: [], photo: null, itemUrl: null });
});

test('sanctionWords: sanzione, fermo con data, fermo senza data, indirizzo solo di OpenSanctions', () => {
  const w = AL.sanctionWords([
    { why: 'sanction', date: '', companies: ['Acme Ltd'], url: 'https://www.opensanctions.org/entities/ofac-1/' },
    { why: 'detained', date: '2026-12-03', companies: [], url: 'https://www.opensanctions.org/entities/t-2/' },
    { why: 'detained', date: '', companies: [], url: 'https://evil.example/x' },
    { why: 'altro' }, null]);
  assert.deepEqual(w.map(x => x.title), ['Nave sanzionata', 'Fermata in porto il 3 dic 2026', 'Fermata in porto']);
  assert.deepEqual(w[0].companies, ['Acme Ltd']);
  assert.equal(w[0].url, 'https://www.opensanctions.org/entities/ofac-1/');
  assert.equal(w[2].url, null);
  assert.deepEqual(AL.sanctionWords(undefined), []);
});

test('autoOwners e OWNER_SOURCES: Wikidata e OpenSanctions; niente → []; fonte nuova (gfw) con una voce in più', () => {
  const v = { wikidata: { owners: [{ q: 'Q1', name: 'Anna' }] }, sanctions: [{ companies: ['Acme Ltd', ''] }, { companies: [] }] };
  assert.deepEqual(AL.autoOwners(v), [{ source: 'wikidata', label: 'Wikidata', names: ['Anna'] }, { source: 'opensanctions', label: 'OpenSanctions', names: ['Acme Ltd'] }]);
  assert.deepEqual(AL.autoOwners({}), []);
  assert.deepEqual(AL.autoOwners(null), []);
  assert.deepEqual(AL.autoOwners({ wikidata: { q: 'Q1' }, sanctions: [{ why: 'sanction', companies: [] }] }), []);
  assert.deepEqual(AL.autoOwners({ gfw: { owner: 'X' } }), [], 'campo sconosciuto ignorato');
  const withGfw = [...AL.OWNER_SOURCES, { key: 'gfw', label: 'Global Fishing Watch', owners: x => x?.gfw ? [x.gfw.owner] : [] }];
  assert.deepEqual(AL.autoOwners({ gfw: { owner: 'X' } }, withGfw), [{ source: 'gfw', label: 'Global Fishing Watch', names: ['X'] }]);
  assert.deepEqual(AL.OWNER_SOURCES.map(s => s.key), ['wikidata', 'opensanctions']);
});
