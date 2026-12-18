// QA delle voci 100 e 102 (archive.js): casi limite non coperti da archivio.test.js e soste.test.js. In-process, ora finta,
// file in una cartella temporanea, nessuna rete.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openArchive, PortIndex, stopStep, newStopState, ARCHIVE_DEFAULTS } = require('../archive');
const { distanceM, cellId } = require('../public/ais-logic');

const T0 = Date.UTC(2026, 11, 12, 6, 0, 0);
const MIN = 60000, HOUR = 3600e3, DAY = 24 * HOUR;
const GOA = { lat: 44.41, lon: 8.93 }, BCN = { lat: 41.35, lon: 2.17 };
const PORTS_FILE = path.join(__dirname, '..', 'vendor', 'unlocode', 'porti.json');
const dirs = [], opened = [];
const tmpFile = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-qa-')); dirs.push(d); return path.join(d, 'archive.sqlite'); };
const open = (file = tmpFile(), opts = {}) => { const ar = openArchive(file, opts); opened.push(ar); return ar; };
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
const still = (t, p) => ({ t, lat: p.lat, lon: p.lon, sog: 0, cog: 0, navStat: 5 });
const moving = (t, p, sog = 12) => ({ t, lat: p.lat, lon: p.lon, sog, cog: 90, navStat: 0 });
const feed = (ar, mmsi, fixes, extra = {}) => { for (const f of fixes) ar.position(mmsi, f, f.t, extra); };
const rows = (ar, sql, ...a) => ar.db.prepare(sql).all(...a);
const mk = (code, lat, lon) => ({ code, name: code, cc: code.slice(0, 2), lat, lon });

test('PortIndex: attraverso l\'antimeridiano trova il porto dall\'altra parte di ±180, e vicino ai poli non lancia', () => {
  const data = { size: 2, byCode: new Map([['FJAAA', mk('FJAAA', -16.8, 179.995)], ['FJBBB', mk('FJBBB', -16.8, -179.995)]]) };
  const idx = new PortIndex(data);
  assert.equal(idx.nearest(-16.8, -179.999, 3000).code, 'FJBBB');
  assert.equal(idx.nearest(-16.8, 179.999, 3000).code, 'FJAAA');
  // sul meridiano ±180 ogni lato trova il suo porto, con le due scritture della stessa longitudine
  assert.equal(idx.nearest(-16.8, 179.998, 3000).code, 'FJAAA');
  assert.equal(idx.nearest(-16.8, -179.998, 3000).code, 'FJBBB');
  assert.equal(idx.nearest(-16.8, 180, 3000).code === 'FJAAA' || idx.nearest(-16.8, 180, 3000).code === 'FJBBB', true);
  assert.equal(idx.nearest(-16.8, -180, 3000) !== null, true);
  for (const [lat, lon] of [[90, 0], [-90, 180], [89.99, -180], [0, 180], [0, -180]]) assert.doesNotThrow(() => idx.nearest(lat, lon, 3000));
});

test('flush: una nave con dati strani (tipi sbagliati, testi con NUL, enormi) non blocca le altre', () => {
  const ar = open();
  const big = 'x'.repeat(3e6);
  const vessels = new Map([
    [247000001, { name: { a: 1 }, destination: 123, shipType: '70', imo: '9074729', eta: 'zz', staticTs: '1', callSign: [] }],
    [247000002, { name: 'a\u0000b', destination: big }],
    [247000003, { name: 'BUONA', staticTs: T0 }]]);
  for (const m of vessels.keys()) ar.touch(m, T0);
  const r = ar.flush(T0 + 1000, vessels);
  assert.equal(r.ok, true);
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM navi')[0].n, 3);
  assert.equal(rows(ar, 'SELECT name FROM navi WHERE mmsi = 247000003')[0].name, 'BUONA');
});

test('ops in coda: con il flush che fallisce sempre le soste restano entro il tetto di 4 × pendingMax', () => {
  const ar = open(tmpFile(), { pendingMax: 3 });
  const exec = ar.db.exec.bind(ar.db);
  ar.db.exec = sql => { if (String(sql).trim().toUpperCase() === 'COMMIT') throw new Error('disco pieno'); return exec(sql); };
  // 40 navi che si fermano in porto (una sosta ciascuna): 40 eventi «open» contro un tetto di 12
  for (let i = 0; i < 40; i++) feed(ar, 247500000 + i, [0, 10, 21, 30].map(m => still(T0 + m * MIN, GOA)));
  assert.equal(ar.flush(T0 + HOUR, new Map()).ok, false);
  assert.ok(ar.ops.length <= 12, `ops ${ar.ops.length}`);
  assert.ok(ar.stats().dropped.pending > 0);
});

test('passaggi: la stessa ora scritta in due flush (due avvii, ora chiusa dalla posizione dell\'ora dopo) si somma, non si sovrascrive', () => {
  const file = tmpFile();
  let ar = open(file);
  const f = (t, lat = 44.4, lon = 8.9) => ({ t, lat, lon, sog: 10, cog: 0, navStat: 0 });
  ar.position(1, f(T0 + MIN), T0 + MIN);
  ar.position(1, f(T0 + HOUR + MIN), T0 + HOUR + MIN);
  ar.flush(T0 + HOUR + 2 * MIN, new Map());
  ar.close();
  ar = open(file);
  ar.position(2, f(T0 + 3 * MIN), T0 + 3 * MIN);
  ar.position(2, f(T0 + HOUR + 3 * MIN), T0 + HOUR + 3 * MIN);
  ar.flush(T0 + HOUR + 4 * MIN, new Map());
  assert.equal(rows(ar, 'SELECT navi FROM passaggi WHERE cella = ? ORDER BY ora', cellId(44.4, 8.9))[0].navi, 2);
});

test('loadStatic: solo le navi con dati statici più recenti di since, in ordine di MMSI e a blocchi', () => {
  const ar = open();
  const vessels = new Map();
  for (let i = 1; i <= 5; i++) vessels.set(247000000 + i, { name: 'N' + i, staticTs: T0 - (i <= 2 ? 100 * HOUR : 1 * HOUR) });
  for (const m of vessels.keys()) ar.touch(m, T0);
  ar.flush(T0 + 1000, vessels);
  const blocks = [...ar.loadStatic(T0 - 48 * HOUR, 2)];
  assert.deepEqual(blocks.map(b => b.map(x => x[0])), [[247000003, 247000004], [247000005]]);
  assert.deepEqual([...ar.loadStatic(T0 + HOUR)], []);
});

test('known: le voci più vecchie di 48 h escono dalla cache dopo un flush', () => {
  const ar = open();
  const vessels = new Map([[247000001, { name: 'A' }], [247000002, { name: 'B' }]]);
  ar.touch(247000001, T0); ar.flush(T0 + 1000, vessels);
  assert.equal(ar.known.size, 1);
  ar.touch(247000002, T0 + 49 * HOUR); ar.flush(T0 + 49 * HOUR + 1000, vessels);
  assert.deepEqual([...ar.known.keys()], [247000002]);
});

test('archivio rotto o di una versione nuova: ok false con un codice, il file non si tocca; un file occupato: ok false', () => {
  const file = tmpFile();
  fs.writeFileSync(file, 'questo non è un database SQLite, ma ha più di cento byte '.repeat(5));
  const before = fs.readFileSync(file);
  const bad = open(file);
  // un file guasto va in quarantena (.bad, stessi byte) e l'archivio riparte vuoto (correzione 6)
  assert.equal(bad.ok, true);
  assert.deepEqual(fs.readFileSync(fs.readdirSync(path.dirname(file)).filter(n => /\.bad-\d+$/.test(n)).map(n => path.join(path.dirname(file), n))[0]), before, 'un file non valido non si sovrascrive: si sposta in .bad');
  assert.equal(bad.stats().quickCheck, 'quarantena');
  bad.close();
  const f1 = tmpFile();
  const { DatabaseSync: DS } = require('node:sqlite');
  const d1 = new DS(f1); d1.exec('PRAGMA user_version = 7'); d1.close();
  const nb = open(f1);
  assert.deepEqual(nb.flush(T0, new Map()), { ok: false, n: 0, ms: 0 });
  assert.deepEqual(nb.viaggi(1, {}), { inPort: null, viaggi: [], soste: [] });
  // versione dello schema più nuova
  const f2 = tmpFile();
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(f2); d.exec('PRAGMA user_version = 7'); d.close();
  const nw = open(f2);
  assert.equal(nw.ok, false);
  assert.equal(nw.error, 'archive-version');
  // un altro processo (qui: un'altra connessione) ha il file
  const f3 = tmpFile();
  const first = open(f3);
  const second = open(f3);
  assert.equal(first.ok, true);
  assert.equal(second.ok, false);
  first.touch(1, T0);
  assert.equal(first.flush(T0 + 1000, new Map([[1, { name: 'A' }]])).ok, true, 'il primo continua a scrivere');
});

test('copia di sicurezza: dopo un .backup.tmp rimasto da una chiusura brusca la copia riesce al secondo tentativo e non resta il .tmp', async () => {
  const file = tmpFile();
  const ar = open(file);
  ar.touch(1, T0); ar.flush(T0 + 1000, new Map([[1, { name: 'A' }]]));
  fs.writeFileSync(file + '.backup.tmp', 'resto di una copia interrotta');
  const first = await ar.backup(T0 + 2000);
  if (!first.ok) { assert.equal(typeof ar.stats().backupError, 'string'); assert.ok(!fs.existsSync(file + '.backup.tmp')); }
  const second = await ar.backup(T0 + 3000);
  assert.equal(second.ok, true);
  assert.ok(fs.existsSync(file + '.backup'));
  assert.ok(!fs.existsSync(file + '.backup.tmp'));
});

// ---- soste e viaggi: casi limite -------------------------------------------------------------------------------------

test('soste: un porto a 10 km non conta (entro 3 km), nemmeno dopo ore di sosta', () => {
  const ar = open();
  const p10 = { lat: GOA.lat + 0.09, lon: GOA.lon };   // ~10 km a nord di ITGOA
  assert.ok(distanceM(GOA, p10) > 9000);
  feed(ar, 1, Array.from({ length: 61 }, (_, i) => still(T0 + i * 3 * MIN, p10)));
  ar.flush(T0 + 4 * HOUR, new Map());
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM soste')[0].n, 0);
});

test('viaggio senza sosta d\'arrivo (ancora in mare): nessun viaggio, nessun «in porto», anche con la posizione viva', () => {
  const ar = open();
  const fixes = [];
  for (let m = 0; m <= 60; m += 3) fixes.push(still(T0 + m * MIN, GOA));
  for (let i = 1; i <= 12; i++) fixes.push(moving(T0 + 60 * MIN + i * 10 * MIN, { lat: GOA.lat - i * 0.05, lon: GOA.lon + i * 0.03 }));
  feed(ar, 1, fixes);
  ar.flush(fixes.at(-1).t, new Map());
  const last = fixes.at(-1);
  const v = ar.viaggi(1, { pos: { lat: last.lat, lon: last.lon, live: true } });
  assert.deepEqual({ inPort: v.inPort, viaggi: v.viaggi }, { inPort: null, viaggi: [] });
  assert.equal(v.soste.length, 1, 'la sosta in porto resta nell\'elenco delle soste (voce 49)');
  const so = rows(ar, 'SELECT * FROM soste');
  assert.equal(so.length, 1);
  assert.notEqual(so[0].partenza, null, 'la sosta è chiusa: la nave è partita');
});

test('andata e ritorno nello stesso porto: due soste, un viaggio ITGOA → ITGOA', () => {
  const ar = open();
  const fixes = [];
  for (let m = 0; m <= 60; m += 3) fixes.push(still(T0 + m * MIN, GOA));
  let t = T0 + 60 * MIN;
  for (let i = 1; i <= 6; i++) fixes.push(moving(t += 10 * MIN, { lat: GOA.lat - i * 0.04, lon: GOA.lon }));
  for (let i = 5; i >= 1; i--) fixes.push(moving(t += 10 * MIN, { lat: GOA.lat - i * 0.04, lon: GOA.lon }));
  t += 10 * MIN;
  for (let m = 0; m <= 60; m += 3) fixes.push(still(t + m * MIN, GOA));
  feed(ar, 1, fixes);
  ar.flush(fixes.at(-1).t, new Map());
  const v = ar.viaggi(1, {});
  assert.equal(v.viaggi.length, 1);
  assert.deepEqual([v.viaggi[0].from.code, v.viaggi[0].to.code, v.viaggi[0].unseen], ['ITGOA', 'ITGOA', false]);
  assert.ok(v.viaggi[0].distM > 40000 && v.viaggi[0].distM < 60000, String(v.viaggi[0].distM));
});

test('arrivo in un porto: i dati del viaggio passano alla sosta nuova e la vecchia perde i suoi leg_*', () => {
  const ar = open();
  const fixes = [];
  for (let m = 0; m <= 60; m += 3) fixes.push(still(T0 + m * MIN, GOA));
  let t = T0 + 60 * MIN;
  for (let i = 1; i <= 4; i++) fixes.push(moving(t += 10 * MIN, { lat: GOA.lat - i * 0.05, lon: GOA.lon }));
  t += 10 * MIN;
  const far = { lat: 40.0, lon: 5.0 };   // in mezzo al mare: resta in viaggio, la riga di GOA tiene i leg_*
  fixes.push(moving(t, far));
  feed(ar, 1, fixes);
  ar.flush(t, new Map(), { final: true });
  let a = rows(ar, 'SELECT * FROM soste WHERE porto = ?', 'ITGOA')[0];
  assert.notEqual(a.leg_t, null, 'viaggio in corso: leg_* sulla riga di partenza');
  // arriva a Barcellona e si ferma
  const arr = [];
  for (let m = 0; m <= 40; m += 3) arr.push(still(t + 2 * HOUR + m * MIN, BCN));
  feed(ar, 1, arr);
  ar.flush(arr.at(-1).t, new Map());
  a = rows(ar, 'SELECT * FROM soste WHERE porto = ?', 'ITGOA')[0];
  assert.deepEqual([a.leg_dist_m, a.leg_gap_ms, a.leg_t, a.leg_lat, a.leg_lon, a.leg_dest], [null, null, null, null, null, null]);
  const b = rows(ar, 'SELECT * FROM soste WHERE porto = ?', 'ESBCN')[0];
  assert.ok(b.dist_m > 0 && b.gap_ms > 0);
});

test('riavvio con la nave già lontana dal porto della sosta aperta: il viaggio c\'è ed è «tratto non visto»', () => {
  const file = tmpFile();
  let ar = open(file);
  feed(ar, 1, Array.from({ length: 21 }, (_, i) => still(T0 + i * 3 * MIN, GOA)));
  ar.flush(T0 + 61 * MIN, new Map(), { final: true });
  ar.close();
  ar = open(file);
  const t1 = T0 + 3 * DAY;
  feed(ar, 1, Array.from({ length: 21 }, (_, i) => still(t1 + i * 3 * MIN, BCN)));
  ar.flush(t1 + 61 * MIN, new Map(), { final: true });
  const v = ar.viaggi(1, {});
  assert.equal(v.viaggi.length, 1);
  assert.deepEqual([v.viaggi[0].from.code, v.viaggi[0].to.code, v.viaggi[0].unseen], ['ITGOA', 'ESBCN', true]);
});

test('final flush: l\'avanzamento del viaggio in corso si scrive alla chiusura, l\'ultimo punto è sul disco', () => {
  const file = tmpFile();
  let ar = open(file);
  const fixes = [];
  for (let m = 0; m <= 60; m += 3) fixes.push(still(T0 + m * MIN, GOA));
  let t = T0 + 60 * MIN;
  for (let i = 1; i <= 2; i++) fixes.push(moving(t += 5 * MIN, { lat: GOA.lat - i * 0.05, lon: GOA.lon }));   // l'ultimo a 5 min dalla partenza: meno di legWriteMs
  feed(ar, 1, fixes);
  ar.flush(t, new Map());          // flush normale: il leg non è stato ancora scritto per intero
  ar.flush(t + 1000, new Map(), { final: true });
  const row = rows(ar, 'SELECT leg_t FROM soste')[0];
  assert.equal(row.leg_t, fixes.at(-1).t, 'l\'ultimo avanzamento è sul disco');
  ar.close();
});

test('MMSI strani: touch e position con valori non validi non lanciano', () => {
  const ar = open();
  for (const m of [NaN, undefined, null, 'x']) assert.doesNotThrow(() => ar.touch(m, T0));
  assert.doesNotThrow(() => ar.position(5, null, T0));
  assert.doesNotThrow(() => ar.position(5, { t: 'a', lat: '1', lon: 2 }, T0));
  assert.doesNotThrow(() => ar.position(5, { t: T0, lat: 95, lon: 0 }, T0));
  assert.doesNotThrow(() => ar.position(5, { t: T0, lat: 0, lon: 190 }, T0));
});

test('stopStep: posizioni all\'indietro nel tempo e non valide si ignorano', () => {
  const ports = PortIndex.fromFile(PORTS_FILE);
  const st = newStopState(null), ctx = { ports, o: ARCHIVE_DEFAULTS, destination: null };
  for (let m = 0; m <= 60; m += 3) stopStep(st, still(T0 + m * MIN, GOA), ctx);
  const open0 = st.open;
  assert.ok(open0);
  assert.deepEqual(stopStep(st, moving(T0 + 10 * MIN, { lat: 40, lon: 5 }, 20), ctx), []);
  assert.deepEqual(stopStep(st, { t: NaN, lat: 1, lon: 1 }, ctx), []);
  assert.deepEqual(stopStep(st, null, ctx), []);
  assert.equal(st.open, open0);
});

test('riavvio con la sosta aperta e la nave già in mare: la partenza non si è vista, il viaggio è «tratto non visto» anche con posizioni fitte dopo', () => {
  const file = tmpFile();
  let ar = open(file);
  feed(ar, 1, Array.from({ length: 21 }, (_, i) => still(T0 + i * 3 * MIN, GOA)));
  ar.flush(T0 + 61 * MIN, new Map(), { final: true });
  ar.close();
  ar = open(file);
  // dopo il riavvio la prima posizione è già lontana dal porto, in moto; poi posizioni ogni 10 min fino a Barcellona
  const total = distanceM(GOA, BCN), step = 15 * 1852 / 6;   // 15 kn per 10 min
  const t1 = T0 + 2 * HOUR, fixes = [];
  const pts = Math.ceil(total / step);
  for (let i = 5; i < pts; i++) { const f = i / pts; fixes.push(moving(t1 + (i - 5) * 10 * MIN, { lat: GOA.lat + (BCN.lat - GOA.lat) * f, lon: GOA.lon + (BCN.lon - GOA.lon) * f })); }
  const tEnd = fixes.at(-1).t + 10 * MIN;
  for (let m = 0; m <= 60; m += 3) fixes.push(still(tEnd + m * MIN, BCN));
  feed(ar, 1, fixes);
  ar.flush(fixes.at(-1).t, new Map());
  const v = ar.viaggi(1, {});
  assert.equal(v.viaggi.length, 1);
  assert.equal(v.viaggi[0].unseen, true, 'la partenza dal porto non è stata vista');
});
