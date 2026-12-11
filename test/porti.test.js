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
const SHA = '82e266ca77b4fee0260030e276906a2d89ffbe4c3a184c126c036b91cf3e2093';
const read = f => fs.readFileSync(path.join(ROOT, f));

test('porti.json: SHA-256 fissato, al più 340 KB e 185 KB con gzip, struttura e provenienza', () => {
  const buf = read(FILE);
  assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), SHA, 'rigenerato? aggiorna SHA qui, nel README e PORTI_V nella pagina');
  assert.ok(buf.length <= 340 * 1024, `${buf.length} byte`);
  assert.ok(zlib.gzipSync(buf, { level: 9 }).length <= 185 * 1024);
  const json = JSON.parse(buf);
  assert.equal(json.v, 2);
  assert.equal(json.src, 'un-locode 15762f4 + natural-earth v5.1.2');
  const data = L.decodePorts(json);
  assert.ok(data && data.size > 12000, String(data?.size));
  // alias scritti a mano: sempre nel file e vincenti anche sopra un nome dell'elenco (NAPLES del Maine, VENICE della
  // Louisiana, MARSEILLES dell'Illinois, ODESSA dell'Ontario)
  for (const [k, c] of Object.entries(G.EXTRA_ALIASES)) {
    assert.equal(data.alias.get(L.nameKey(k)), c, k);
    assert.equal(L.findPort(k, data, data.byCode.get(c)).port.code, c, k);
  }
  for (const k of ['NAPLES', 'VENICE', 'MARSEILLES', 'ODESSA']) assert.ok(data.byName.has(k), `${k} è anche un nome dell'elenco`);
  // porti con la posizione di Natural Earth scelta per codice: nell'elenco, con il loro nome UN/LOCODE e nello stato giusto
  for (const [code, name, sub] of [['USPDX', 'Portland', 'OR'], ['USPWM', 'Portland', 'ME'], ['CAVAN', 'Vancouver', null],
    ['USNPT', 'Newport', 'RI'], ['USJAX', 'Jacksonville', 'FL'], ['NGLOS', 'Lagos', null]]) {
    const p = data.byCode.get(code);
    assert.ok(p, code);
    assert.equal(p.name, name, code);
    assert.equal(p.sub, sub, code);
    assert.ok(G.EXTRA_COORDS[code], code);
  }
  for (const code of Object.keys(G.EXTRA_COORDS)) assert.ok(data.byCode.has(code), code);
  assert.equal(data.byCode.get('PAMIT').name, 'Manzanillo');
  assert.ok(L.distanceM(data.byCode.get('PAMIT'), data.byCode.get('PAONX')) < 30000, 'Manzanillo (Panamá) a Colón');
  assert.ok(L.distanceM(data.byCode.get('USPDX'), data.byCode.get('CAVAN')) < 500000, 'Portland (Oregon) vicino a Vancouver');
  assert.ok(L.distanceM(data.byCode.get('USPWM'), data.byCode.get('USNPT')) < 500000, 'Portland (Maine) vicino a Newport (Rhode Island)');
  // codici AIS che nell'elenco sono aeroporti: verso il porto con lo stesso nome
  for (const [from, spec] of Object.entries(G.CODE_ALIASES)) {
    assert.equal(data.codeAlias.get(from), spec.to, from);
    assert.ok(data.byCode.get(spec.to).name.startsWith(spec.name), from);
  }
});

// Seconda revisione: il riempimento da Natural Earth dava a porti senza coordinate quelle di un omonimo di un altro paese
// (USBEL Belfast del Regno Unito, USFPO delle Bahamas, USROC del Kent, USSJC del Guatemala, GBNWK del New Jersey, GBCTM del
// New Brunswick). Nel file rigenerato: quei porti non ci sono o stanno lontano dal posto sbagliato, e nessuna coppia di
// porti con lo stesso nome e di paesi diversi è a meno di 30 km, salvo i codici doppi dello stesso luogo con le coordinate
// della fonte (territori con un codice loro e del paese, un paese di confine).
test('porti.json: nessun porto con le coordinate di un omonimo di un altro paese', () => {
  const data = L.decodePorts(JSON.parse(read(FILE)));
  for (const [code, lat, lon] of [['USBEL', 54.6, -5.9], ['USFPO', 26.5, -78.7], ['USROC', 51.4, 0.7], ['USSJC', 13.9, -90.8],
    ['GBNWK', 40.7, -74.1], ['GBCTM', 47.0, -65.5]]) {
    const p = data.byCode.get(code);
    assert.ok(!p || L.distanceM(p, { lat, lon }) > 500000, code);
  }
  const pairs = [];
  for (const codes of data.byName.values()) for (let i = 0; i < codes.length; i++) for (let j = i + 1; j < codes.length; j++) {
    const a = data.byCode.get(codes[i]), b = data.byCode.get(codes[j]);
    if (a.cc !== b.cc && L.distanceM(a, b) < 30000) pairs.push([a.code, b.code].sort().join('-'));
  }
  assert.deepEqual([...new Set(pairs)].sort(), ['AXMHQ-FIMHQ', 'BEBWN-FRWNT', 'BMHBI-BSHBI', 'BQSAB-NLSAB', 'GBBBN-IEBBG',
    'GBPPO-GGSPT', 'GBPSM-IMPSM', 'GBTNR-JESTH', 'GPMSB-MFMAR', 'GPMSB-SXMAR', 'IDANO-XZANU', 'MFMAR-SXMAR']);
  // omonimi di posizione ignota e nomi condivisi dei casi della revisione
  const json = JSON.parse(read(FILE));
  assert.deepEqual(json.u.ALBANY, ['US-NY']);
  assert.ok(json.u.PORTLAND.includes('GB') && json.u.KINGSTON.includes('CA') && json.u.CHESTER.includes('US-PA'));
  // nomi condivisi solo per i nomi di porti con rango, con i paesi o gli stati degli altri luoghi
  for (const [k, t] of [['BARCELONA', 'BR'], ['SANTA CRUZ', 'PT'], ['PALMA', 'BR'], ['PLYMOUTH', 'US-ME'], ['HAMBURG', 'US-NY']])
    assert.ok(json.s[k].includes(t), k);
  const data2 = L.decodePorts(json);
  for (const k of Object.keys(json.s))
    assert.ok([...(data2.byName.get(k) || []), json.a[k]].some(c => c && data2.byCode.get(c)?.rank != null), `${k}: senza porti con rango`);
  // parole del campo w: mai il nome di un porto o un alias; AQABA e TRANA sono alias (terza revisione)
  for (const w of json.w) assert.ok(!data2.byCompact.has(w) && !data2.aliasC.has(w) && data2.byCode.has(w), w);
  assert.ok(json.w.includes('SEARA') && !json.w.includes('AQABA'));
  assert.equal(json.a.AQABA, 'JOAQJ');
  assert.equal(json.a.TRANA, 'NOTRN');
  // WSAPW (Apia) e IDKOE (Kupang) riempiti: gli omonimi stranieri della fonte non sono porti
  for (const c of ['WSAPW', 'IDKOE']) assert.ok(data2.byCode.has(c), c);
  for (const k of ['NAPLES', 'VENICE', 'GENOA', 'PALMA']) assert.equal(json.u[k], undefined, `${k}: alias scritto a mano`);
});

// Con i file d'origine (PORTI_SRC = cartella con code-list.csv, alias.csv e ne_10m_ports.geojson) rigenera il file e lo
// confronta byte per byte con quello committato; senza, saltato (in CI i file d'origine non ci sono).
test('tools/porti-locode.js rigenera porti.json identico (con PORTI_SRC)', { skip: !process.env.PORTI_SRC && 'PORTI_SRC non impostata' }, () => {
  const src = process.env.PORTI_SRC, f = n => fs.readFileSync(path.join(src, n));
  for (const k of ['codes', 'alias', 'ports']) assert.equal(G.sha256(f(G.FILES[k].name)), G.FILES[k].sha256, k);
  const { json } = G.build(f(G.FILES.codes.name).toString(), f(G.FILES.alias.name).toString(), JSON.parse(f(G.FILES.ports.name)));
  assert.equal(G.sha256(JSON.stringify(json) + '\n'), SHA);
});

test('README e ATTRIBUTION.txt: fonte, commit, SHA-256, licenza non chiara e scelta di Lorenzo', () => {
  const att = read('vendor/unlocode/ATTRIBUTION.txt');
  assert.equal(crypto.createHash('sha256').update(att).digest('hex'), 'f7f2c790135c2feabfa7d4d0974d0eecc3c1858f846f5514b8d7e8763a48e828');
  assert.match(att.toString(), /Licence: unclear/);
  const readme = read('vendor/unlocode/README.md').toString();
  for (const s of ['datasets/un-locode', G.COMMIT, G.FILES.codes.sha256, G.FILES.alias.sha256, G.FILES.ports.sha256,
    'f7f2c790135c2feabfa7d4d0974d0eecc3c1858f846f5514b8d7e8763a48e828', SHA, 'tools/porti-locode.js',
    'Scelta di Lorenzo dell\'11/12/2026: UN/LOCODE con attribuzione', 'CC By 4.0', 'GPL-3.0', 'conferma scritta',
    'non commerciale', 'storia di git', ...Object.values(L.PORT_NOT_FOUND), 'potrebbe essere un altro porto con lo stesso nome.',
    ...Object.keys(G.EXTRA_COORDS), ...Object.keys(G.CODE_ALIASES)]) assert.ok(readme.includes(s), s);
  // niente testi che la pagina non mostra
  assert.doesNotMatch(readme, /porto non riconosciuto/);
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
    ',US,MR2,Marseilles,Marseilles,IL,RL,1-------,0601,,4120N 08843W,', // omonimo nell'entroterra: l'alias scritto a mano vince
    ',US,PDX,Portland,Portland,OR,AI,1--4----,9601,,,',        // posizione dal porto di Natural Earth scelto per codice
    ',US,PDQ,Portland,Portland,OR,RL,-2------,9601,,4531N 12241W,', // la città (non porto) con lo stesso nome: controllo
    ',CN,NBG,Ningbo Pt,Ningbo Pt,ZJ,AS,1-------,1401,,2955N 12140E,',
    ',CN,NGB,Ningbo Apt,Ningbo Apt,ZJ,AS,---4----,1601,,,',     // aeroporto: codice in più verso CNNBG
    ',EG,ALY,Alexandria,Alexandria,ALX,AI,1-------,1601,,3111N 02955E,', // porto di NE con lo stesso nome a 25 km: grande
    ',US,PEB,Port Elizabeth,Port Elizabeth,NJ,RL,1-------,0601,,3918N 07458W,',
    // seconda revisione: riquadro della suddivisione (TX), omonimo di un altro paese, un porto di Natural Earth per due paesi,
    // omonimi di posizione ignota (campo u) e nomi condivisi (campo s)
    ...['2946N 09522W', '2918N 09448W', '2742N 09719W', '2554N 09730W', '3108N 09709W'].map((c, i) => `,US,TX${i + 2},Texas ${i},Texas ${i},TX,RL,--3-----,0601,,${c},`),
    ',US,MIA,Miami,Miami,FL,AI,1--4----,0601,,2546N 08011W,',
    ',US,FPO,Freeport,Freeport,TX,RN,1-3-----,0105,,,',       // il porto «Freeport» di Natural Earth è alle Bahamas
    ',BS,FPO,"Freeport, Grand Bahama","Freeport, Grand Bahama",,AI,1--4----,9601,,2632N 07842W,',
    ',US,TWN,Twin,Twin,MI,RL,1-------,0601,,,',               // «Twin» di Natural Earth a 2 km dal porto Twin del Canada
    ',CA,TWN,Twin,Twin,ON,RL,1-3-----,0601,,4210N 08300W,',
    // terza revisione: un luogo straniero che non è un porto non toglie il riempimento (Apia delle Samoa Americane, luogo di
    // strada, e WSAPW)
    ',WS,APW,Apia,Apia,,RL,1-------,0601,,,',
    ',WS,FAL,Faleolo,Faleolo,,RL,---4----,0601,,1350S 17200W,',
    ',AS,API,Apia,Apia,,RL,--3-----,0601,,1350S 17145W,',
    // parola che è il nome di un luogo e, letta come codice compatto, un porto (campo w)
    ',IT,ATI,Castiglioncello,Castiglioncello,LI,RL,1-------,0601,,4324N 01025E,',
    ',BR,YAT,Itati,Itati,RS,RL,--3-----,0601,,2900S 05300W,',
    ',AA,DUE,Duplo,Duplo,,RL,1-------,0601,,,',               // lo stesso «Duplo» di Natural Earth per due paesi
    ',AA,AAA,Alfa,Alfa,,RL,--3-----,0601,,1000N 01000E,',
    ',BB,DUE,Duplo,Duplo,,RL,1-------,0601,,,',
    ',BB,BBB,Beta,Beta,,RL,--3-----,0601,,1030N 01030E,',
    ',ES,BCN,Barcelona,Barcelona,B,AI,12345---,0601,,4121N 00210E,',
    ',BR,BAQ,Barcelona,Barcelona,RN,RL,--3-----,0601,,0556S 03555W,', // luogo di strada: BARCELONA è un nome condiviso
    ',CA,KIN,Kingston,Kingston,ON,AI,1--4----,9601,,,',        // porto senza posizione: omonimo di posizione ignota
    ',JM,KIN,Kingston,Kingston,,AI,1--4----,9601,,1758N 07648W,',
  ].join('\n') + '\n';
  const alias = 'Country,Name,NameWoDiacritics\nFR,Massilia = Marseille,Massilia = Marseille\n';
  const pt = (id, name, rank, lon, lat) => ({ properties: { name, scalerank: rank, ne_id: id }, geometry: { type: 'Point', coordinates: [lon, lat] } });
  const ne = { features: [pt(1, 'Savona', 6, 8.48, 44.31), pt(2, 'Marseille', 3, 5.36, 43.31), pt(3, 'Portland', 7, -122.784, 45.606),
    pt(4, 'Ningbo', 5, 121.553, 29.867), pt(5, 'Alexandria', 7, 30.168, 31.335), pt(6, 'Port Elizabeth', 4, 25.635, -33.961),
    pt(7, 'Freeport', 8, -78.73, 26.53), pt(8, 'Twin', 8, -83.02, 42.17), pt(9, 'Duplo', 8, 10.2, 10.2), pt(10, 'Apia', 6, -171.76, -13.83),
    pt(11, 'Barcelona', 3, 2.17, 41.35)] };
  const coords = { USPDX: { ne: 3, name: 'Portland' } }, codes = { CNNGB: { to: 'CNNBG', ne: 4, name: 'Ningbo' } };
  const { json, stats } = G.build(csv, alias, ne, { MARSIGLIA: 'FRMRS', MARSEILLES: 'FRMRS' }, coords, codes);
  assert.deepEqual(json, { v: 2, src: 'un-locode 15762f4 + natural-earth v5.1.2',
    c: { BS: 'FPO|Freeport, Grand Bahama|1592|-4722|8', CA: 'TWN|Twin|2530|-4980|8', CN: 'NBG|Ningbo Pt|1795|7300|5',
      EG: 'ALY|Alexandria|1871|1795|7', ES: 'BCN|Barcelona|2481|130|3', FR: 'MRS|Marseille|2598|322|3',
      IT: 'ATI|Castiglioncello|2604|625;GOA|Genova|2665|537;SVN|Savona|2659|509|6',
      JM: 'KIN|Kingston|1078|-4608',
      US: 'MIA|Miami|1546|-4811||FL;MR2|Marseilles|2480|-5323||IL;PDX|Portland|2736|-7367|7|OR;PEB|Port Elizabeth|2358|-4498||NJ',
      WS: 'APW|Apia|-830|-10306|6' },
    a: { GENOA: 'ITGOA', MARSEILLES: 'FRMRS', MARSIGLIA: 'FRMRS', MASSILIA: 'FRMRS' }, k: { CNNGB: 'CNNBG' },
    x: { 'PORT ELIZABETH': [[-2038, 1538]] }, u: { FREEPORT: ['US-TX'], KINGSTON: ['CA'], TWIN: ['US-MI'] }, s: { BARCELONA: ['BR'] },
    w: ['ITATI'] });
  // USFPO: col riquadro del paese (da Miami all'Oregon) avrebbe preso il Freeport delle Bahamas, con quello del Texas no;
  // USTWN rifiutato per il porto Twin del Canada a 2 km (e quindi omonimo di posizione ignota del Michigan); WSAPW riempito,
  // perché Apia delle Samoa Americane non è un porto; AADUE e BBDUE rifiutati tutti e due (lo stesso porto di Natural Earth)
  assert.deepEqual(stats, { ports: 15, filled: 2, extra: 1, major: 9, dropped: 6, refused: 3, alias: 4, codeAlias: 1, ambiguous: 1,
    unknown: 3, shared: 1, words: 1 });
  const data = L.decodePorts(json);
  assert.equal(L.findPort('MASSILIA', data).port.code, 'FRMRS');
  assert.equal(L.findPort('MARSEILLES', data, { lat: 41, lon: -88 }).port.code, 'FRMRS');
  // nave vicino a Port Elizabeth del Sudafrica: l'omonimo degli Stati Uniti è «Forse»
  assert.equal(L.findPort('PORT ELIZABETH', data, { lat: -34, lon: 26 }).doubt, 'homonym');
  assert.equal(L.findPort('PORT ELIZABETH', data, { lat: 39, lon: -74 }).doubt, null);
  // KINGSTON dal lago Ontario (il porto del Canada è senza posizione) → «Forse»; vicino alla Giamaica → Kingston
  assert.equal(L.findPort('KINGSTON', data, { lat: 44, lon: -76.6 }).doubt, 'homonym');
  assert.equal(L.findPort('KINGSTON', data, { lat: 17.9, lon: -76.7 }).doubt, null);
  // BARCELONA dal Venezuela (oltre 2.000 NM, nome condiviso) → «Forse»; dal Mediterraneo → Barcellona
  assert.equal(L.findPort('BARCELONA', data, { lat: 10.3, lon: -64.7 }).doubt, 'far');
  assert.equal(L.findPort('BARCELONA', data, { lat: 40, lon: 3 }).doubt, null);
  // ITATI dal Brasile: letto come IT ATI, a oltre 2.000 NM, con Itati del Brasile → «Forse»; dal Tirreno IT ATI
  assert.equal(L.findPort('ITATI', data, { lat: -29, lon: -50 }).doubt, 'far');
  assert.ok(!L.findPort('ITATI', data, { lat: 43.3, lon: 10.2 }).doubt);
  // tabelle scritte a mano sbagliate: build lancia
  assert.throws(() => G.build(csv, alias, ne, { NAPLES: 'ITNAP' }, coords, codes), /ITNAP/);
  assert.throws(() => G.build(csv, alias, ne, {}, { USPDX: { ne: 3, name: 'Seattle' } }, codes), /non è «Seattle»/);
  assert.throws(() => G.build(csv, alias, ne, {}, { USPDX: { ne: 2, name: 'Marseille' } }, codes), /oltre 30 km/);
  assert.throws(() => G.build(csv, alias, ne, {}, { ITGOA: { ne: 1, name: 'Savona' } }, codes), /ha già le coordinate/);
  assert.throws(() => G.build(csv, alias, ne, {}, coords, { CNNGB: { to: 'CNNBG', ne: 1, name: 'Savona' } }), /oltre 20 km/);
  assert.throws(() => G.build(csv, alias, ne, {}, coords, { ITGOA: { to: 'ITSVN', ne: 1, name: 'Savona' } }), /già un porto/);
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
