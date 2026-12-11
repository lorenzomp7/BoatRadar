// Piano 37 e 69: vendor/unlocode/porti.json (porti UN/LOCODE con posizione, generato da tools/porti-locode.js,
// vendor/unlocode/README.md). File fissato con lo SHA-256, servito da server.js con la cache di vendor/, copiato
// nell'immagine Docker e su Pages con ATTRIBUTION.txt; la pagina lo chiede con ?v=. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const L = require('../public/ais-logic.js');
const G = require('../tools/porti-locode.js');
const { startServer } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const FILE = 'vendor/unlocode/porti.json';
const SHA = '1a10dab649d788ad6b0a6f948f7bf51e069f2c41a30d5cde4e288a27fed835a2';
const read = f => fs.readFileSync(path.join(ROOT, f));

test('porti.json: SHA-256 fissato, al più 340 KB e 185 KB con gzip, struttura e provenienza', () => {
  const buf = read(FILE);
  assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), SHA, 'rigenerato? aggiorna SHA qui, nel README e PORTI_V nella pagina');
  assert.ok(buf.length <= 340 * 1024, `${buf.length} byte`);
  assert.ok(zlib.gzipSync(buf, { level: 9 }).length <= 185 * 1024);
  const json = JSON.parse(buf);
  assert.equal(json.v, 1);
  assert.equal(json.src, 'un-locode 15762f4 + natural-earth v5.1.2');
  const data = L.decodePorts(json);
  assert.ok(data && data.size > 12000, String(data?.size));
  for (const [k, c] of Object.entries(G.EXTRA_ALIASES)) assert.ok(data.byCode.has(c) && (data.alias.get(k) === c || data.byName.has(k)), k);
});

test('README e ATTRIBUTION.txt: fonte, commit, SHA-256, licenza non chiara e scelta di Lorenzo', () => {
  const att = read('vendor/unlocode/ATTRIBUTION.txt');
  assert.equal(crypto.createHash('sha256').update(att).digest('hex'), 'f7f2c790135c2feabfa7d4d0974d0eecc3c1858f846f5514b8d7e8763a48e828');
  assert.match(att.toString(), /Licence: unclear/);
  const readme = read('vendor/unlocode/README.md').toString();
  for (const s of ['datasets/un-locode', G.COMMIT, G.FILES.codes.sha256, G.FILES.alias.sha256, G.FILES.ports.sha256,
    'f7f2c790135c2feabfa7d4d0974d0eecc3c1858f846f5514b8d7e8763a48e828', SHA, 'tools/porti-locode.js',
    'Scelta di Lorenzo dell\'11/12/2026: UN/LOCODE con attribuzione', 'CC By 4.0', 'GPL-3.0', 'conferma scritta',
    'non commerciale']) assert.ok(readme.includes(s), s);
});

test('la pagina chiede porti.json con ?v= uguale ai primi 12 caratteri dello SHA-256 e cita UN/LOCODE', () => {
  const html = read('boatradar.html').toString();
  assert.match(html, new RegExp(`const PORTI_V = '${SHA.slice(0, 12)}'`));
  assert.match(html, /vendor\/unlocode\/porti\.json\?v=\$\{PORTI_V\}/);
  assert.match(html, /href="https:\/\/unlocode\.unece\.org\/" target="_blank" rel="noopener">UN\/LOCODE<\/a> \(UNECE\)/);
});

test('tools/porti-locode.js: solo porti con posizione, riempimento da Natural Earth, porti grandi, alias, uscita ordinata', () => {
  assert.deepEqual(G.parseCoord('4425N 00857E'), [2665, 537]);
  assert.deepEqual(G.parseCoord('3350S 15117W'), [-2030, -9077]);
  for (const x of ['4460N 00857E', '9100N 00000E', '', null, '4425N 857E']) assert.equal(G.parseCoord(x), null, String(x));
  assert.deepEqual(G.parseCsv('a,"b,c",""\n\n"x""y",2\r\n'), [['a', 'b,c', ''], ['x"y', '2']]);
  const H = 'Change,Country,Location,Name,NameWoDiacritics,Subdivision,Status,Function,Date,IATA,Coordinates,Remarks\n';
  const csv = H + [
    ',IT,GOA,Genova,Genova,GE,AI,12345---,0601,,4425N 00857E,',
    ',IT,GOA,Genoa,Genoa,GE,AI,12345---,0101,,,',             // altro nome dello stesso codice → alias
    ',IT,PIO,Piombino,Piombino,LI,AI,1-------,0601,,,',        // senza posizione e senza porto NE → scartato
    ',IT,SVN,Savona,Savona,SV,AI,1-------,0601,,,',            // senza posizione: da Natural Earth (unico nel riquadro)
    ',IT,MIL,Milano,Milano,MI,AI,-2345---,0601,,4528N 00911E,', // non è un porto
    'X,IT,OLD,Vecchio,Vecchio,,AI,1-------,0601,,4400N 00900E,', // cancellato
    ',FR,MRS,Marseille,Marseille,13,AI,1-------,0601,,4318N 00522E,',
  ].join('\n') + '\n';
  const alias = 'Country,Name,NameWoDiacritics\nFR,Massilia = Marseille,Massilia = Marseille\n';
  const ne = { features: [
    { properties: { name: 'Savona', scalerank: 6 }, geometry: { type: 'Point', coordinates: [8.48, 44.31] } },
    { properties: { name: 'Marseille', scalerank: 3 }, geometry: { type: 'Point', coordinates: [5.36, 43.31] } },
  ] };
  const { json, stats } = G.build(csv, alias, ne, { MARSIGLIA: 'FRMRS' });
  assert.deepEqual(json, { v: 1, src: 'un-locode 15762f4 + natural-earth v5.1.2',
    c: { FR: 'MRS|Marseille|2598|322|3', IT: 'GOA|Genova|2665|537;SVN|Savona|2659|509|6' },
    a: { GENOA: 'ITGOA', MARSIGLIA: 'FRMRS', MASSILIA: 'FRMRS' } });
  assert.deepEqual(stats, { ports: 3, filled: 1, major: 2, dropped: 1, alias: 3 });
  assert.throws(() => G.build(csv, alias, ne, { NAPLES: 'ITNAP' }), /ITNAP/);
  assert.equal(L.findPort('MASSILIA', L.decodePorts(json)).port.code, 'FRMRS');
});

test('server: porti.json da ASSETS con la cache di vendor/; nell\'immagine Docker e su Pages con ATTRIBUTION.txt', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  const r = await s.get('/' + FILE);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(r.headers['cache-control'], 'public, max-age=86400');
  assert.equal(crypto.createHash('sha256').update(r.body).digest('hex'), SHA);
  for (const p of ['/vendor/unlocode/ATTRIBUTION.txt', '/vendor/unlocode/README.md', '/vendor/unlocode/']) assert.equal((await s.get(p)).status, 404, p);
  const docker = read('Dockerfile').toString().split('\n').filter(l => /^\s*COPY\s/.test(l)).map(l => l.trim().split(/\s+/).slice(1));
  assert.ok(docker.some(a => a.includes(FILE) && a.includes('vendor/unlocode/ATTRIBUTION.txt') && a.at(-1) === './vendor/unlocode/'), 'COPY');
  const pages = read('.github/workflows/pages.yml').toString();
  assert.match(pages, /mkdir -p _site\/vendor\/unlocode/);
  assert.match(pages, /cp vendor\/unlocode\/porti\.json _site\/vendor\/unlocode\//);
  assert.match(pages, /cp vendor\/unlocode\/ATTRIBUTION\.txt _site\/vendor\/unlocode\//);
});
