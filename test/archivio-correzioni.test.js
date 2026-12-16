// Giro di correzioni delle voci 100 e 102 (Reviewer e QA): ogni difetto riprodotto da un test. Ora finta, file temporanei, senza rete.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const badOf = f => { const d = path.dirname(f), b = path.basename(f) + '.bad-'; const n = fs.readdirSync(d).filter(x => x.startsWith(b) && /^\d+$/.test(x.slice(b.length))).sort(); return n.length ? path.join(d, n[n.length - 1]) : null; };
const { openArchive, PortIndex, stopStep, newStopState, ARCHIVE_DEFAULTS } = require('../archive');
const { distanceM } = require('../public/ais-logic');

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);
const MIN = 60000, HOUR = 3600e3;
const PORTS_FILE = path.join(__dirname, '..', 'vendor', 'unlocode', 'porti.json');
const ports = PortIndex.fromFile(PORTS_FILE);
const CAM = ports.byCode('ITGLJ'), REC = ports.byCode('ITREC');   // Camogli e Recco, a ~1,9 km l'uno dall'altro
const GOA = { lat: 44.41, lon: 8.93 }, BCN = { lat: 41.35, lon: 2.17 };
const dirs = [], opened = [];
const tmpFile = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-corr-')); dirs.push(d); return path.join(d, 'archive.sqlite'); };
const open = (file = tmpFile(), opts = {}) => { const ar = openArchive(file, opts); opened.push(ar); return ar; };
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
const rows = (ar, sql, ...a) => ar.db.prepare(sql).all(...a);
const still = (t, p) => ({ t, lat: p.lat, lon: p.lon, sog: 0, cog: 0, navStat: 5 });
const moving = (t, p, sog = 15) => ({ t, lat: p.lat, lon: p.lon, sog, cog: 90, navStat: 0 });
const feed = (ar, mmsi, fixes) => { for (const f of fixes) ar.position(mmsi, f, f.t, {}); };

// ---- 1 (102, alta): cambio d'ormeggio verso un porto vicino ----------------------------------------------------------
test('1: sosta aperta a Camogli, la nave si sposta ferma a Recco (1,9 km): nessuna seconda sosta, nessuna durata negativa', () => {
  assert.ok(CAM && REC && distanceM(CAM, REC) < 2500);
  const ar = open();
  const fixes = [];
  for (let m = 0; m <= 40; m += 3) fixes.push(still(T0 + m * MIN, CAM));
  for (let m = 43; m <= 120; m += 3) fixes.push(still(T0 + m * MIN, REC));
  feed(ar, 1, fixes);
  ar.flush(T0 + 3 * HOUR, new Map());
  const s = rows(ar, 'SELECT porto, partenza FROM soste ORDER BY id');
  assert.deepEqual(s.map(r => r.porto), ['ITGLJ'], 'una sola sosta: la chiusura è solo l\'uscita oltre 5 km a più di 3 kn');
  assert.equal(s[0].partenza, null);
});

test('1: andata e ritorno fra due porti vicini: mai un viaggio con durata negativa; poi un\'uscita vera chiude la sosta alla partenza vera', () => {
  const ar = open();
  const fixes = [];
  for (let m = 0; m <= 30; m += 3) fixes.push(still(T0 + m * MIN, CAM));
  for (let m = 33; m <= 90; m += 3) fixes.push(still(T0 + m * MIN, REC));
  for (let m = 93; m <= 150; m += 3) fixes.push(still(T0 + m * MIN, CAM));
  const lastStill = fixes.at(-1);
  fixes.push(moving(lastStill.t + 5 * MIN, { lat: CAM.lat + 0.15, lon: CAM.lon }, 12));   // ~17 km a nord: fuori da exitM
  feed(ar, 1, fixes);
  ar.flush(T0 + 4 * HOUR, new Map());
  const s = rows(ar, 'SELECT porto, arrivo, partenza FROM soste ORDER BY id');
  assert.equal(s.length, 1);
  assert.equal(s[0].partenza, lastStill.t, 'partenza = ultimo fix fermo');
  assert.ok(s[0].partenza >= s[0].arrivo);
  for (const v of ar.viaggi(1, {}).viaggi) assert.ok(v.durMs >= 0);
});

test('1: uscita vera da un porto verso un porto lontano: partenza mai dopo l\'arrivo successivo', () => {
  const st = newStopState(null), ctx = { ports, o: ARCHIVE_DEFAULTS, destination: null };
  const ev = [];
  for (let m = 0; m <= 60; m += 3) ev.push(...stopStep(st, still(T0 + m * MIN, GOA), ctx));
  const tSail = T0 + 63 * MIN;
  ev.push(...stopStep(st, moving(tSail, { lat: GOA.lat - 0.3, lon: GOA.lon }, 15), ctx));
  for (let m = 0; m <= 50; m += 3) ev.push(...stopStep(st, still(tSail + 600 * MIN + m * MIN, BCN), ctx));
  const open2 = ev.find((e, i) => e.kind === 'open' && i > 0), close = ev.find(e => e.kind === 'close');
  assert.ok(open2 && close);
  assert.ok(close.partenza <= open2.row.arrivo);
});

// ---- 2 (102, memoria): niente fix grezzi per stato ---------------------------------------------------------------------
test('2: migliaia di fix in moto dentro il raggio del porto non allungano lo stato (nessun buffer di fix)', () => {
  const st = newStopState(null), ctx = { ports, o: ARCHIVE_DEFAULTS, destination: 'GENOVA' };
  for (let m = 0; m <= 60; m += 3) stopStep(st, still(T0 + m * MIN, GOA), ctx);
  const size0 = JSON.stringify(st).length;
  for (let i = 1; i <= 5000; i++) stopStep(st, moving(T0 + 61 * MIN + i * 5000, { lat: GOA.lat + 0.0001 * (i % 7), lon: GOA.lon + 0.0001 * (i % 5) }, 4), ctx);
  assert.equal(st.buf, undefined, 'nessun st.buf');
  const size1 = JSON.stringify(st).length;
  assert.ok(size1 < size0 + 2000, `stato da ${size0} a ${size1} caratteri`);
  const ev = stopStep(st, moving(T0 + 61 * MIN + 5001 * 5000, { lat: GOA.lat - 0.3, lon: GOA.lon }, 15), ctx);
  const close = ev.find(e => e.kind === 'close');
  assert.ok(close, 'la sosta si chiude');
  assert.ok(close.leg.dist > 30000, 'il viaggio provvisorio e il tratto fino all\'uscita contano nella distanza');
});

// ---- 3 (100, flush) ---------------------------------------------------------------------------------------------------------
test('3: tetto di navi per flush: 5.000 in coda con tetto 2.000 → 2.000, 2.000, 1.000; il flush finale le scrive tutte', () => {
  const ar = open(tmpFile(), { flushMaxNavi: 2000 });
  const vessels = new Map();
  for (let i = 0; i < 5000; i++) { const m = 247000000 + i; vessels.set(m, { name: 'N' + i }); ar.touch(m, T0); }
  assert.equal(ar.flush(T0 + 1000, vessels).n, 2000);
  assert.equal(ar.stats().queued.pending, 3000);
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM navi')[0].n, 2000);
  assert.equal(ar.flush(T0 + 2000, vessels).n, 2000);
  assert.equal(ar.flush(T0 + 3000, vessels).n, 1000);
  assert.equal(ar.stats().queued.pending, 0);
  const b = open(tmpFile(), { flushMaxNavi: 2000 });
  for (let i = 0; i < 5000; i++) b.touch(247000000 + i, T0);
  const r = b.flush(T0 + 1000, vessels, { final: true });
  assert.equal(r.ok, true);
  assert.equal(b.stats().queued.pending, 0, 'il flush finale è completo');
  assert.equal(rows(b, 'SELECT COUNT(*) AS n FROM navi')[0].n, 5000);
});

test('3: il flush finale si ferma al suo tempo massimo (finalMs) e lascia il resto in coda', () => {
  const ar = open(tmpFile(), { flushMaxNavi: 100, finalMs: 0 });
  const vessels = new Map();
  for (let i = 0; i < 1000; i++) { const m = 247000000 + i; vessels.set(m, { name: 'N' + i }); ar.touch(m, T0); }
  ar.flush(T0 + 1000, vessels, { final: true });
  const left = ar.stats().queued.pending;
  assert.ok(left > 0 && left < 1000, `restano ${left}`);
});

test('3: loadStatic riempie la cache known: il primo flush dopo il riavvio non rilegge le navi una per una', () => {
  const file = tmpFile();
  let ar = open(file);
  const vessels = new Map();
  for (let i = 0; i < 50; i++) { const m = 247000000 + i; vessels.set(m, { name: 'N' + i, staticTs: T0 }); ar.touch(m, T0); }
  ar.flush(T0 + 1000, vessels);
  ar.close();
  ar = open(file);
  let n = 0;
  for (const block of ar.loadStatic(T0 - HOUR)) n += block.length;
  assert.equal(n, 50);
  assert.equal(ar.known.size, 50);
  let reads = 0;
  const get = ar.s.getNave.get.bind(ar.s.getNave);
  ar.s.getNave = { get: (...a) => { reads++; return get(...a); } };
  for (const m of vessels.keys()) ar.touch(m, T0 + 20 * MIN);
  ar.flush(T0 + 21 * MIN, vessels);
  assert.equal(reads, 0);
});

// ---- 4 (100): bandiera con IMO segnaposto -------------------------------------------------------------------------------
test('4: IMO segnaposto (1234567, 7654321, 1111111, 0000000): nessun cambio di bandiera nemmeno con lo stesso nome', () => {
  for (const imo of [1234567, 7654321, 1111111]) {
    const ar = open();
    const vessels = new Map([[247111111, { name: 'VELA', imo, staticTs: T0 }], [538222222, { name: 'VELA', imo, staticTs: T0 }]]);
    ar.touch(247111111, T0); ar.flush(T0 + 1000, vessels);
    ar.touch(538222222, T0 + 2 * HOUR); ar.flush(T0 + 2 * HOUR + 1000, vessels);
    assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM cambi')[0].n, 0, String(imo));
  }
});

test('4: IMO vero ma navi diverse (nome, nominativo e dimensioni diversi): nessun cambio; con lo stesso nome o nominativo o dimensioni sì', () => {
  const imo = 9074729;
  const run = (a, b) => {
    const ar = open();
    const vessels = new Map([[247111111, { staticTs: T0, imo, ...a }], [538222222, { staticTs: T0, imo, ...b }]]);
    ar.touch(247111111, T0); ar.flush(T0 + 1000, vessels);
    ar.touch(538222222, T0 + 2 * HOUR); ar.flush(T0 + 2 * HOUR + 1000, vessels);
    return rows(ar, 'SELECT campo FROM cambi').length;
  };
  assert.equal(run({ name: 'UNO', callSign: 'AAAA', length: 100, width: 20 }, { name: 'DUE', callSign: 'BBBB', length: 200, width: 30 }), 0);
  assert.equal(run({ name: 'VELA', callSign: 'AAAA' }, { name: 'VELA', callSign: 'BBBB' }), 1);
  assert.equal(run({ name: 'UNO', callSign: 'IABC' }, { name: 'DUE', callSign: 'IABC' }), 1);
  assert.equal(run({ name: 'UNO', length: 150, width: 25 }, { name: 'DUE', length: 150, width: 25 }), 1);
});

// ---- 5 (100): passaggi doppi al riavvio -------------------------------------------------------------------------------
test('5: il flush finale non scrive l\'ora in corso (al riavvio nella stessa ora non si conta due volte)', () => {
  const file = tmpFile();
  const fix = t => ({ t, lat: 44.0, lon: 9.0, sog: 10, cog: 0, navStat: 0 });
  let ar = open(file);
  ar.position(1, fix(T0 + 5 * MIN), T0 + 5 * MIN);
  ar.flush(T0 + 20 * MIN, new Map(), { final: true });
  ar.close();
  ar = open(file);
  assert.equal(rows(ar, 'SELECT COALESCE(SUM(navi), 0) AS n FROM passaggi')[0].n, 0, 'ora parziale non scritta');
  ar.position(1, fix(T0 + 25 * MIN), T0 + 25 * MIN);
  ar.position(1, fix(T0 + HOUR + 5 * MIN), T0 + HOUR + 5 * MIN);   // ora dopo: l'ora di prima si chiude
  ar.flush(T0 + HOUR + 10 * MIN, new Map());
  assert.equal(rows(ar, 'SELECT COALESCE(SUM(navi), 0) AS n FROM passaggi')[0].n, 1, 'una nave, una volta');
});

// ---- 6 (100): file danneggiato ---------------------------------------------------------------------------------------------
test('6: file non valido → .bad con gli stessi byte e archivio nuovo; con una .backup valida riparte da lì', async () => {
  const file = tmpFile();
  let ar = open(file);
  ar.touch(7, T0); ar.flush(T0 + 1000, new Map([[7, { name: 'DABACKUP' }]]));
  assert.equal((await ar.backup(T0 + 2000)).ok, true);
  ar.close();
  const junk = Buffer.from('non è un database SQLite '.repeat(40));
  fs.writeFileSync(file, junk);
  for (const x of ['-wal', '-shm']) fs.rmSync(file + x, { force: true });
  ar = open(file);
  assert.equal(ar.ok, true);
  assert.deepEqual(fs.readFileSync(badOf(file)), junk, 'il file guasto è in quarantena');
  assert.equal(rows(ar, 'SELECT name FROM navi')[0].name, 'DABACKUP', 'ripartito dalla copia di sicurezza');
  ar.close();
  // senza copia valida: archivio vuoto, il guasto resta in .bad
  const f2 = tmpFile();
  fs.writeFileSync(f2, junk);
  const b = open(f2);
  assert.equal(b.ok, true);
  assert.equal(rows(b, 'SELECT COUNT(*) AS n FROM navi')[0].n, 0);
  assert.ok(badOf(f2));
});

test('6: all\'apertura gira PRAGMA quick_check; un archivio di una versione nuova resta com\'è (ok false, nessuna quarantena)', () => {
  const f = tmpFile();
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(f); d.exec('PRAGMA user_version = 9'); d.close();
  const before = fs.readFileSync(f);
  const ar = open(f);
  assert.equal(ar.ok, false);
  assert.equal(ar.error, 'archive-version');
  assert.deepEqual(fs.readFileSync(f), before);
  assert.equal(badOf(f), null);
  assert.equal(typeof open().stats().quickCheck, 'string');
});

// ---- 7 (100): indice e conteggi -----------------------------------------------------------------------------------------------
test('7: indice navi_last_seen; oltre countMaxMb le righe restano null (nessun COUNT(*) all\'apertura)', () => {
  const ar = open();
  assert.ok(rows(ar, "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'navi_last_seen'").length === 1);
  assert.equal(ar.stats().rows.navi, 0);
  const big = open(tmpFile(), { countMaxMb: 0 });
  assert.equal(big.stats().rows.navi, null);
  assert.equal(big.stats().rows.passaggi, null);
});

// ---- 8 (100): pulizia con parametri ------------------------------------------------------------------------------------------
test('8: la pulizia non concatena valori nell\'SQL (parametri ?) e toglie le righe vecchie', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'archive.js'), 'utf8');
  const clean = src.slice(src.indexOf('async clean('), src.indexOf('// Copia di sicurezza'));
  assert.doesNotMatch(clean, /\$\{Math\.floor/);
  assert.doesNotMatch(clean, /LIMIT \$\{BLOCK\}/);
  const ar = open();
  ar.touch(1, T0 - 400 * 24 * HOUR); ar.flush(T0 - 400 * 24 * HOUR + 1000, new Map([[1, { name: 'VECCHIA' }]]));
  ar.touch(2, T0); ar.flush(T0 + 1000, new Map([[2, { name: 'NUOVA' }]]));
  await ar.clean(T0 + 2000);
  assert.deepEqual(rows(ar, 'SELECT mmsi FROM navi').map(r => r.mmsi), [2]);
});

// ---- 9: piccoli ----------------------------------------------------------------------------------------------------------------
test('B2: un .backup.tmp rimasto si toglie prima: la copia riesce al primo tentativo', async () => {
  const file = tmpFile();
  const ar = open(file);
  ar.touch(1, T0); ar.flush(T0 + 1000, new Map([[1, { name: 'A' }]]));
  fs.writeFileSync(file + '.backup.tmp', 'resto di una copia interrotta');
  assert.equal((await ar.backup(T0 + 2000)).ok, true);
  assert.ok(!fs.existsSync(file + '.backup.tmp'));
});

test('B4: riavvio con la sosta aperta e primo fix già lontano: partenza = ultimo fix fermo noto, viaggio «tratto non visto»', () => {
  const file = tmpFile();
  let ar = open(file);
  const fixes = [];
  for (let m = 0; m <= 60; m += 3) fixes.push(still(T0 + m * MIN, GOA));
  feed(ar, 1, fixes);
  const lastStill = fixes.at(-1);
  ar.flush(T0 + 2 * HOUR, new Map(), { final: true });
  ar.close();
  ar = open(file);
  const tFar = T0 + 6 * HOUR;
  feed(ar, 1, [moving(tFar, { lat: GOA.lat - 0.3, lon: GOA.lon }, 15)]);
  const tArr = tFar + 10 * HOUR;
  const arr = [];
  for (let m = 0; m <= 50; m += 3) arr.push(still(tArr + m * MIN, BCN));
  feed(ar, 1, arr);
  ar.flush(tArr + 2 * HOUR, new Map());
  const s = rows(ar, 'SELECT porto, partenza FROM soste ORDER BY id');
  assert.equal(s[0].partenza, lastStill.t, 'non l\'ora del primo fix lontano');
  const v = ar.viaggi(1, {}).viaggi;
  assert.equal(v.length, 1);
  assert.equal(v[0].unseen, true);
});

test('ore dei passaggi pronte oltre 48 h scartate: contate in dropped.ore', () => {
  const ar = open();
  for (let h = 0; h < 60; h++) { const t = T0 + h * HOUR; ar.position(1, { t, lat: 44, lon: 9, sog: 5, cog: 0, navStat: 0 }, t); }
  ar.position(1, { t: T0 + 61 * HOUR, lat: 44, lon: 9, sog: 5, cog: 0, navStat: 0 }, T0 + 61 * HOUR);
  assert.ok(ar.stats().dropped.ore >= 11, JSON.stringify(ar.stats().dropped));
});

test('B9: #history ha gli stessi stili essenziali di #around (note e src attenuati, liste .hist senza stile del browser)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  assert.match(html, /#history \.note[^{]*\{[^}]*color/);
  assert.match(html, /#history \.hist[^{]*\{[^}]*list-style/);
  assert.match(html, /#history h4/);
});
