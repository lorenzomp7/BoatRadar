// Piano 107 e 104: vesselinfo.js, funzioni pure e caricamento dei due file (Wikidata e OpenSanctions). Mai eccezioni, mai percorsi.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const VI = require('../vesselinfo');

const ROOT = path.join(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures', 'wikidata-navi.json');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vi-'));
const write = (dir, name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };

test('loadWikidata: lookup per MMSI e per IMO, campi presenti soltanto', () => {
  const idx = VI.loadWikidata(FIX);
  assert.equal(idx.state, 'ok');
  assert.equal(idx.ships, 5);
  const koru = VI.identityOf(idx, 319225400, null);
  assert.deepEqual(koru, { q: 'Q1001', year: 2023, builder: 'Cantiere Navale Prova', owners: [{ q: 'Q14684', name: 'Jeff Bezos' }], port: 'Porto di Prova',
    photo: { file: 'Koru 2023.jpg', author: 'Mario Rossi', license: 'CC BY-SA 4.0' } });
  assert.deepEqual(VI.identityOf(idx, 0, 9321483), { q: 'Q1003', year: 1999 });   // solo per IMO
  assert.equal(VI.identityOf(idx, 247555002, null).owners[0].name, '<img src=x onerror=alert(1)>');   // testo grezzo: lo ripulisce chi lo mostra
  assert.equal(VI.identityOf(idx, 111111111, null), null);
  assert.equal(VI.identityOf(idx, 247000111, null).owners, undefined);
});

test('identityOf: prima l\'IMO AIS; MMSI trovato con un IMO diverso da quello AIS noto = null', () => {
  const idx = VI.loadWikidata(FIX);
  assert.equal(VI.identityOf(idx, 999999999, 9074729).q, 'Q1001');            // l'IMO vince sull'MMSI
  assert.equal(VI.identityOf(idx, 319225400, 9321483).q, 'Q1003');            // IMO AIS di un'altra voce
  assert.equal(VI.identityOf(idx, 319225400, 9999999).q, 'Q1001');            // IMO AIS non valido: ignorato, vale l'MMSI
  const ok = VI.identityOf(idx, 319225400, 1000007);                          // IMO valido ma diverso da quello della voce
  assert.equal(ok, null);
});

test('un MMSI o un IMO su due voci diverse è ambiguo e si toglie dall\'indice', () => {
  const dir = tmp();
  const f = write(dir, 'w.json', { v: 1, generated: null, s: [], w: [], f: [], n: [[1, 247000001, 9074729], [2, 247000001, 9321483], [3, 247000003, 9074729]] });
  const idx = VI.loadWikidata(f);
  assert.equal(idx.state, 'ok');
  assert.equal(VI.identityOf(idx, 247000001, null), null);
  assert.equal(VI.identityOf(idx, 0, 9074729), null);
  assert.equal(VI.identityOf(idx, 0, 9321483).q, 'Q2');
  assert.equal(VI.identityOf(idx, 247000003, null).q, 'Q3');
});

test('file assente, non valido, oltre il tetto o spento: nessuna eccezione, stato giusto, nessun percorso nel messaggio', () => {
  const dir = tmp();
  assert.equal(VI.loadWikidata('').state, 'spento');
  const miss = VI.loadWikidata(path.join(dir, 'non-c-e.json'));
  assert.equal(miss.state, 'assente');
  assert.equal(VI.identityOf(miss, 1, 2), null);
  for (const bad of ['{non json', '[]', '{"v":2}', '{"v":1,"n":"x"}', '{"v":1,"s":[],"w":[],"f":[],"n":[[1,12345,0]]}',
    '{"v":1,"s":[],"w":[],"f":[],"n":[[1,247000001,1234568]]}', '{"v":1,"s":[],"w":[],"f":[],"n":[[1,247000001,0,2000,5]]}',
    '{"v":1,"s":[],"w":[],"f":[["a/b.jpg","x","y"]],"n":[]}']) {
    const idx = VI.loadWikidata(write(dir, 'b.json', bad));
    assert.equal(idx.state, 'non valido', bad);
    assert.ok(!String(idx.error).includes(dir), 'nessun percorso');
    assert.equal(VI.identityOf(idx, 247000001, 0), null);
  }
  const big = write(dir, 'big.json', 'x'.repeat(100));
  assert.equal(VI.loadWikidata(big, { maxBytes: 50 }).state, 'non valido');
  assert.equal(VI.loadWikidata(dir).state === 'ok', false);   // una cartella non è un file
});

test('testi ripuliti (cleanText) e tagliati a 80 caratteri', () => {
  const dir = tmp();
  const f = write(dir, 'w.json', { v: 1, generated: null, s: ['Can\u0007tiere  \n x'], w: [[5, 'A'.repeat(200)]], f: [], n: [[7, 247000009, 0, 2000, 0, [0]]] });
  const idx = VI.loadWikidata(f);
  assert.equal(idx.state, 'non valido');   // testo oltre 80 caratteri: il file non è nel formato
  const g = write(dir, 'w2.json', { v: 1, generated: null, s: ['Can\u0007tiere  \n x'], w: [[5, 'Nome']], f: [], n: [[7, 247000009, 0, 2000, 0, [0]]] });
  assert.equal(VI.identityOf(VI.loadWikidata(g), 247000009, 0).builder, 'Can tiere x');
});

test('dataStatus: stale a 13 e a 15 giorni e con generated null', () => {
  const now = Date.parse('2026-12-16T12:00:00Z'), day = 86400000;
  const mk = gen => { const dir = tmp(); return VI.loadWikidata(write(dir, 'w.json', { v: 1, generated: gen, s: [], w: [], f: [], n: [] })); };
  const st = gen => VI.dataStatus(mk(gen), null, now).wikidata;
  assert.equal(st(new Date(now - 13 * day).toISOString()).stale, false);
  assert.equal(st(new Date(now - 15 * day).toISOString()).stale, true);
  assert.equal(st(new Date(now - 15 * day).toISOString()).ageDays, 15);
  assert.equal(st(null).stale, true);
  assert.equal(VI.dataStatus(VI.loadWikidata(''), VI.loadSanctions(''), now).wikidata.state, 'spento');
});

test('sanzioni: lookup per IMO e per MMSI, unione, voci con IMO diverso escluse, isFlagged', () => {
  const dir = tmp();
  const f = write(dir, 's.json', { v: 1, generated: '2026-12-15T00:00:00.000Z', version: '20261215', c: ['Acme Shipping Ltd'], n: [
    [0, 9074729, 's', '', [0], 'ofac-1'], [247123450, 0, 'd', '2026-12-03', 0, 'tokyo-2'], [247555002, 9321483, 's', '', 0, 'eu-3'], [247555002, 0, 'd', '', 0, 'eu-4']] });
  const idx = VI.loadSanctions(f);
  assert.equal(idx.state, 'ok');
  assert.equal(idx.ships, 4);
  const byImo = VI.sanctionsOf(idx, 319225400, 9074729);
  assert.deepEqual(byImo, [{ why: 'sanction', date: '', companies: ['Acme Shipping Ltd'], url: 'https://www.opensanctions.org/entities/ofac-1/' }]);
  const byMmsi = VI.sanctionsOf(idx, 247123450, null);
  assert.deepEqual(byMmsi, [{ why: 'detained', date: '2026-12-03', companies: [], url: 'https://www.opensanctions.org/entities/tokyo-2/' }]);
  assert.equal(VI.sanctionsOf(idx, 247555002, 9321483).length, 2);          // unione per IMO e per MMSI
  assert.equal(VI.sanctionsOf(idx, 247555002, 1000007).length, 1);          // la voce con l'altro IMO è esclusa, resta quella senza IMO
  assert.equal(VI.sanctionsOf(idx, 1, 2), null);
  assert.equal(VI.isFlagged(idx, 247123450, null), true);
  assert.equal(VI.isFlagged(idx, 247123450, 9321483), true);           // la voce senza IMO non si può escludere
  assert.equal(VI.isFlagged(VI.loadSanctions(write(tmp(), 'x.json', { v: 1, c: [], n: [[247000009, 9074729, 's', '', 0, 'a']] })), 247000009, 9321483), false);
  assert.equal(VI.isFlagged(idx, 5, 6), false);
  assert.equal(VI.isFlagged(VI.loadSanctions(''), 247123450, null), false);
});

test('sanzioni: file non valido o id non valido = non valido, mai eccezioni', () => {
  const dir = tmp();
  for (const bad of ['{x', '{"v":1,"c":[],"n":[[1,2,"x","",0,"a"]]}', '{"v":1,"c":[],"n":[[247000001,0,"s","",0,"a b"]]}',
    '{"v":1,"c":[],"n":[[247000001,0,"s","3 dicembre",0,"a"]]}', '{"v":1,"c":[],"n":[[247000001,0,"s","",[4],"a"]]}']) {
    assert.equal(VI.loadSanctions(write(dir, 's.json', bad)).state, 'non valido', bad);
  }
  assert.equal(VI.loadSanctions(path.join(dir, 'no.json')).state, 'assente');
});

test('i file committati sono validi e sotto i tetti', () => {
  const w = path.join(ROOT, 'vendor/wikidata/navi.json'), s = path.join(ROOT, 'vendor/opensanctions/navi.json');
  assert.ok(fs.statSync(w).size <= VI.WIKIDATA_MAX_BYTES && fs.statSync(s).size <= VI.SANCTIONS_MAX_BYTES);
  assert.equal(VI.loadWikidata(w).state, 'ok');
  assert.equal(VI.loadSanctions(s).state, 'ok');
  assert.equal(VI.WIKIDATA_MAX_BYTES, 10 * 1024 * 1024);
  assert.equal(VI.SANCTIONS_MAX_BYTES, 4 * 1024 * 1024);
});

test('100.000 righe sintetiche si caricano in meno di 1 s', () => {
  const dir = tmp();
  const n = [];
  for (let i = 0; i < 100000; i++) n.push([i + 1, 200000000 + i, 0, 2000, -1, 0, -1, -1]);
  const f = write(dir, 'big.json', { v: 1, generated: null, s: [], w: [], f: [], n });
  const t = Date.now();
  const idx = VI.loadWikidata(f);
  assert.equal(idx.state, 'ok');
  assert.ok(Date.now() - t < 1000, `${Date.now() - t} ms`);
});
