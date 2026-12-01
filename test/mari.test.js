// Gruppo 5, lotto C, punto 50: in che mare e a parole, con mari e porti di Natural Earth v5.1.2 (pubblico dominio) in
// vendor/naturalearth/mari.json (generato da tools/mari-ne.js, vendor/naturalearth/README.md). File fissato con lo SHA-256,
// servito da server.js con la cache di vendor/, copiato nell'immagine Docker e su Pages; la pagina lo chiede con ?v=.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const L = require('../public/ais-logic.js');
const { startServer } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const FILE = 'vendor/naturalearth/mari.json';
const SHA = 'fef2389873cfb776b23faf40b38aff0ec408176660f728b2b269acc9d1297a5b';
const read = f => fs.readFileSync(path.join(ROOT, f));
const data = L.decodeSeas(JSON.parse(read(FILE)));

test('mari.json: SHA-256 fissato, al più 250 KB e 100 KB con gzip, struttura, licenza e provenienza', () => {
  const buf = read(FILE);
  assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), SHA, 'rigenerato? aggiorna SHA qui e MARI_V nella pagina');
  assert.ok(buf.length <= 250 * 1024, `${buf.length} byte`);
  assert.ok(zlib.gzipSync(buf, { level: 9 }).length <= 100 * 1024);
  const json = JSON.parse(buf);
  assert.equal(json.v, 1);
  assert.equal(json.src, 'natural-earth v5.1.2');
  assert.ok(json.seas.length > 250 && json.ports.length === 1081);
  for (const s of json.seas) {
    assert.ok(typeof s.n === 'string' && s.n && s.b.length === 4 && s.p.length > 0, s.n);
    for (const poly of s.p) for (const r of poly) assert.ok(r.length >= 6 && r.length % 2 === 0 && r.every(Number.isInteger), s.n);
  }
  assert.ok(data && data.seas.length === json.seas.length && data.ports.length === 1081);
  assert.match(read('vendor/naturalearth/LICENSE').toString(), /public domain/i);
  const readme = read('vendor/naturalearth/README.md').toString();
  for (const s of ['v5.1.2', 'nvkelso/natural-earth-vector', '53f865e8ffa966cdd402145c82c5cd14ee7ce974cd0eb9a3f59f03a4cfd2d66c',
    'c5a5028f5187a5e1b9fe7f0fab99804a8be7482099a2365d404fb7e9dd6b5457', 'tools/mari-ne.js']) assert.ok(readme.includes(s), s);
});

test('la pagina chiede mari.json con ?v= uguale ai primi 12 caratteri dello SHA-256 (cache della VM e di Pages)', () => {
  const html = read('boatradar.html').toString();
  assert.match(html, new RegExp(`const MARI_V = '${SHA.slice(0, 12)}'`));
  assert.match(html, /vendor\/naturalearth\/mari\.json\?v=\$\{MARI_V\}/);
});

test('davanti a Genova (8,9; 44,3) → «mar Ligure»; in Adriatico (14,5; 43,0) → «mare Adriatico» (casi del Piano)', () => {
  assert.equal(L.seaAt(44.3, 8.9, data), 'mar Ligure');
  assert.equal(L.seaAt(43.0, 14.5, data), 'mare Adriatico');
  // per Natural Earth davanti a Livorno è già Tirreno: il confine con il Ligure è più a nord di quello IHO
  assert.equal(L.seaAt(43.5, 10.0, data), 'mar Tirreno');
  assert.equal(L.seaAt(52.2, 3.5, data), 'mare del Nord');
  assert.equal(L.seaAt(40, -30, data), 'oceano Atlantico');
});

test('porto di Rotterdam (4,3; 51,9) → nessun mare, «vicino a Rotterdam»; Savona a SO; lontano da tutto il solo mare', () => {
  assert.equal(L.seaAt(51.9, 4.3, data), null);
  assert.equal(L.placeWords(51.9, 4.3, data), 'vicino a Rotterdam');
  assert.equal(L.placeWords(44.1, 8.35, data), 'mar Ligure · 14 NM a SO di Savona');
  // Genova non c'è fra i porti di Natural Earth: davanti a Genova il più vicino è Savona, a est
  assert.equal(L.placeWords(44.3, 8.9, data), 'mar Ligure · 18 NM a E di Savona');
  assert.equal(L.placeWords(40, -30, data), 'oceano Atlantico');
  // formattatore delle unità (lotto B): la distanza passa da fmt.dist
  assert.equal(L.placeWords(44.1, 8.35, data, { dist: m => `${Math.round(m / 1000)} km` }), 'mar Ligure · 26 km a SO di Savona');
  const p = L.nearestPort(44.1, 8.35, data.ports);
  assert.equal(p.n, 'Savona');
  assert.equal(L.compassWords(p.b), 'SO');
  assert.equal(L.nearestPort(40, -30, data.ports), null);
});

test('(179,9; −40) e (−179,9; −40) nello stesso mare; dati non validi senza eccezioni', () => {
  assert.equal(L.seaAt(-40, 179.9, data), 'oceano Pacifico');
  assert.equal(L.seaAt(-40, -179.9, data), 'oceano Pacifico');
  assert.equal(L.seaAt(-40, 180.1, data), 'oceano Pacifico');   // longitudine fuori intervallo riportata in ±180
  for (const bad of [null, {}, { v: 2, seas: [], ports: [] }, { v: 1, seas: [{ n: 'x', b: [0, 0, 1, 1], p: [[[1, 2]]] }], ports: [] },
    { v: 1, seas: [{ n: 'x', b: [0, 0, 1, 1], p: [[[0, 0, 1, 'a', 2, 2]]] }], ports: [] }]) assert.equal(L.decodeSeas(bad), null);
  assert.equal(L.seaAt(NaN, 0, data), null);
  assert.equal(L.seaAt(44, 9, null), null);
  assert.equal(L.placeWords(44, 9, null), null);
  // testi ripuliti (cleanText): un nome con caratteri di controllo non passa com'è
  const d = L.decodeSeas({ v: 1, seas: [{ n: 'mare\u0000<b>', b: [0, 0, 100, 100], p: [[[0, 0, 100, 0, 0, 100]]] }], ports: [] });
  assert.ok(d && !/\u0000/.test(L.seaAt(0.2, 0.2, d)));
});

test('seaAt di 1.000 punti a caso in al più 50 ms; nearShips con 6.000 navi', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pts = Array.from({ length: 1000 }, () => [rnd() * 140 - 70, rnd() * 360 - 180]);
  L.seaAt(0, 0, data);   // riscaldamento
  const t0 = process.hrtime.bigint();
  for (const [lat, lon] of pts) L.seaAt(lat, lon, data);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms <= 50, `${ms.toFixed(1)} ms`);
  const ships = Array.from({ length: 6000 }, (_, i) => ({ mmsi: i + 1, lat: 51.9 + rnd() * 0.3, lon: 3.9 + rnd() * 0.5 }));
  const t1 = process.hrtime.bigint();
  const r = L.nearShips({ mmsi: 1, lat: 52, lon: 4.1, ref: 0 }, ships);
  const ms2 = Number(process.hrtime.bigint() - t1) / 1e6;
  assert.ok(r.rows.length === 10 && ms2 <= 20, `${ms2.toFixed(1)} ms`);
});

test('tools/mari-ne.js: Douglas-Peucker a 0,05°, anelli aperti a differenze, nessun mare senza nome', () => {
  const { simplify, build } = require('../tools/mari-ne.js');
  assert.deepEqual(simplify([[0, 0], [1, 0.01], [2, 0]]), [[0, 0], [2, 0]]);
  assert.deepEqual(simplify([[0, 0], [1, 0.2], [2, 0]]), [[0, 0], [1, 0.2], [2, 0]]);
  const sq = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
  const out = build({ features: [
    { properties: { name: 'Sea', name_it: 'mare', scalerank: 2 }, geometry: { type: 'Polygon', coordinates: [sq] } },
    { properties: { name: null }, geometry: { type: 'Polygon', coordinates: [sq] } },
  ] }, { features: [{ properties: { name: 'Porto' }, geometry: { type: 'Point', coordinates: [1.234, 5.678] } }] });
  assert.deepEqual(out, { v: 1, src: 'natural-earth v5.1.2', seas: [{ n: 'mare', r: 2, b: [0, 0, 100, 100],
    p: [[[0, 0, 100, 0, 0, 100, -100, 0]]] }], ports: [['Porto', 123, 568]] });
  assert.equal(L.seaAt(0.5, 0.5, L.decodeSeas(out)), 'mare');
});

test('server: mari.json da ASSETS con la cache di vendor/; nell\'immagine Docker e su Pages con la licenza', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  const r = await s.get('/' + FILE);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(r.headers['cache-control'], 'public, max-age=86400');
  assert.equal(crypto.createHash('sha256').update(r.body).digest('hex'), SHA);
  for (const p of ['/vendor/naturalearth/LICENSE', '/vendor/naturalearth/README.md', '/vendor/naturalearth/']) assert.equal((await s.get(p)).status, 404, p);
  const docker = read('Dockerfile').toString().split('\n').filter(l => /^\s*COPY\s/.test(l)).map(l => l.trim().split(/\s+/).slice(1));
  assert.ok(docker.some(a => a.includes(FILE) && a.includes('vendor/naturalearth/LICENSE') && a.at(-1) === './vendor/naturalearth/'), 'COPY');
  const pages = read('.github/workflows/pages.yml').toString();
  assert.match(pages, /mkdir -p _site\/vendor\/naturalearth/);
  assert.match(pages, /cp vendor\/naturalearth\/mari\.json _site\/vendor\/naturalearth\//);
  assert.match(pages, /cp vendor\/naturalearth\/LICENSE _site\/vendor\/naturalearth\//);
});

test('revisione 9: nomi dei mari con le maiuscole uniformi (parola generica minuscola, nome proprio maiuscolo)', () => {
  const { seaName } = require('../tools/mari-ne.js');
  assert.equal(seaName('Mar Glaciale Artico'), 'mar Glaciale Artico');
  assert.equal(seaName('Mare di Bering'), 'mare di Bering');
  assert.equal(seaName('mar Ligure'), 'mar Ligure');
  assert.equal(seaName('Oceano antartico'), 'oceano Antartico');
  assert.equal(seaName('Golfo del Messico'), 'golfo del Messico');
  assert.equal(seaName('Baia Di Mackenzie'), 'baia di Mackenzie');
  assert.equal(seaName("Golfo dell'Alaska"), "golfo dell'Alaska");
  assert.equal(seaName('la Manica'), 'la Manica');
  assert.equal(seaName('Skagerrak'), 'Skagerrak');
  const names = data.seas.map(s => s.n);
  for (const n of ['mar Glaciale Artico', 'mare di Bering', 'mar Ligure', 'oceano Antartico']) assert.ok(names.includes(n), n);
  assert.ok(!names.some(n => /^(Mar|Mare|Oceano|Golfo|Baia|Stretto|Canale) /.test(n)), 'nessuna parola generica maiuscola');
});

test('revisione 4: senza mare «vicino a X» solo entro 5 NM, oltre distanza e direzione dal porto', () => {
  // Genova (44,40; 8,93): Savona, il porto più vicino di Natural Earth, è a ~20 NM
  const g = L.placeWords(44.40, 8.93, data);
  assert.equal(L.seaAt(44.40, 8.93, data), null);
  assert.match(g, /^\d+ NM a (NE|E) di Savona$/);
  assert.equal(L.placeWords(51.9, 4.3, data), 'vicino a Rotterdam');   // ~2 NM
});
