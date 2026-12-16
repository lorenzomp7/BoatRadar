// Archivio SQLite (punto 100, archive.js): test in-process con ora finta e file in una cartella temporanea, senza rete e
// senza server. Schema, un flush = una transazione, cambi, passaggi, tetti di memoria, pulizia e copia di sicurezza.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openArchive, ARCHIVE_DEFAULTS } = require('../archive');
const { cellId } = require('../public/ais-logic');

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);   // 12 dic 2026, 10:00 UTC
const MIN = 60000, HOUR = 3600e3, DAY = 24 * HOUR;
const dirs = [], opened = [];
function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-archivio-'));
  dirs.push(dir);
  return path.join(dir, 'archive.sqlite');
}
function open(file = tmpFile(), opts = {}) {
  const ar = openArchive(file, opts);
  opened.push(ar);
  return ar;
}
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
const count = (ar, table) => ar.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const rows = (ar, sql, ...args) => ar.db.prepare(sql).all(...args);
const ship = (mmsi, o = {}) => ({ mmsi, ...o });

test('schema: WAL, user_version 1, auto_vacuum incrementale, quattro tabelle; una seconda connessione trova il file occupato', () => {
  const file = tmpFile();
  const ar = open(file);
  assert.equal(ar.ok, true);
  assert.equal(ar.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.equal(ar.db.prepare('PRAGMA user_version').get().user_version, 1);
  assert.equal(ar.db.prepare('PRAGMA auto_vacuum').get().auto_vacuum, 2);
  const tables = rows(ar, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map(r => r.name);
  for (const t of ['cambi', 'navi', 'passaggi', 'soste']) assert.ok(tables.includes(t), t);
  // un solo processo proprietario (locking_mode=EXCLUSIVE)
  const { DatabaseSync } = require('node:sqlite');
  const second = new DatabaseSync(file);
  try { assert.throws(() => second.exec('SELECT * FROM navi'), /locked/i); } finally { try { second.close(); } catch { /* occupato */ } }
});

test('i cambi accettano solo i quattro campi (CHECK)', () => {
  const ar = open();
  assert.throws(() => ar.db.prepare("INSERT INTO cambi (mmsi, t, campo, prima, dopo) VALUES (1, 1, 'colore', 'a', 'b')").run());
  ar.db.prepare("INSERT INTO cambi (mmsi, t, campo, prima, dopo) VALUES (1, 1, 'nome', 'a', 'b')").run();
});

test('file non apribile: ok false con il solo codice, nessuna eccezione e nessun percorso', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-archivio-'));
  dirs.push(dir);
  const ar = open(path.join(dir, 'manca', 'a.sqlite'), { mkdir: false });
  assert.equal(ar.ok, false);
  assert.equal(typeof ar.error, 'string');
  assert.ok(!ar.error.includes(dir), 'nessun percorso nel motivo');
  // tutti i metodi restano utilizzabili e non fanno niente
  ar.touch(1, T0);
  assert.deepEqual(ar.flush(T0, new Map()), { ok: false, n: 0, ms: 0 });
  assert.equal(ar.storia(1), null);
  assert.equal(ar.stats().ok, false);
});

test('database vuoto finché non c\'è un flush; un flush è una sola transazione', () => {
  const ar = open();
  const vessels = new Map([[247000001, ship(247000001, { name: 'ALFA', staticTs: T0 })], [247000002, ship(247000002, { name: 'BETA' })]]);
  ar.touch(247000001, T0); ar.touch(247000002, T0 + 1000);
  assert.equal(count(ar, 'navi'), 0);
  const seen = [];
  const exec = ar.db.exec.bind(ar.db);
  ar.db.exec = sql => { seen.push(String(sql).trim().split(/\s/)[0].toUpperCase()); return exec(sql); };
  const r = ar.flush(T0 + 30000, vessels);
  assert.equal(r.ok, true);
  assert.equal(seen.filter(s => s === 'BEGIN').length, 1);
  assert.equal(seen.filter(s => s === 'COMMIT').length, 1);
  assert.equal(count(ar, 'navi'), 2);
  const a = rows(ar, 'SELECT * FROM navi WHERE mmsi = 247000001')[0];
  assert.equal(a.name, 'ALFA');
  assert.equal(a.first_seen, T0);
  assert.equal(a.last_seen, T0);
  assert.equal(ar.stats().flush.n, 1);
});

test('flush fallito: ROLLBACK, nessuna riga, voci ancora in coda e riscritte al flush dopo', () => {
  const ar = open();
  const vessels = new Map([[247000001, ship(247000001, { name: 'ALFA' })]]);
  ar.touch(247000001, T0);
  const exec = ar.db.exec.bind(ar.db);
  ar.db.exec = sql => { if (String(sql).trim().toUpperCase() === 'COMMIT') throw new Error('disco pieno'); return exec(sql); };
  const r = ar.flush(T0 + 30000, vessels);
  assert.equal(r.ok, false);
  assert.equal(count(ar, 'navi'), 0, 'nessuna riga dopo l\'errore');
  assert.equal(ar.stats().flush.n, 0);
  ar.db.exec = exec;
  assert.equal(ar.flush(T0 + 60000, vessels).ok, true);
  assert.equal(count(ar, 'navi'), 1);
});

test('ARCHIVE_DEFAULTS: flush ogni 30 s, tetti e giorni come da piano', () => {
  assert.equal(ARCHIVE_DEFAULTS.flushMs, 30000);
  assert.equal(ARCHIVE_DEFAULTS.naviDays, 365);
  assert.equal(ARCHIVE_DEFAULTS.cambiDays, 365);
  assert.equal(ARCHIVE_DEFAULTS.sosteDays, 365);
  assert.equal(ARCHIVE_DEFAULTS.passaggiDays, 30);
  assert.equal(ARCHIVE_DEFAULTS.maxMb, 2048);
  assert.equal(ARCHIVE_DEFAULTS.cleanHour, 3);
  assert.equal(ARCHIVE_DEFAULTS.seenStepMs, 10 * MIN);
});

test('cambi: nome A→B una riga, nessuna al primo avvistamento, nessuna verso il vuoto', () => {
  const ar = open();
  const v = ship(247000001, { name: 'ALFA', destination: 'GENOVA', draught: 7.2, staticTs: T0 });
  const vessels = new Map([[247000001, v]]);
  ar.touch(247000001, T0);
  ar.flush(T0 + 30000, vessels);
  assert.equal(count(ar, 'cambi'), 0, 'primo avvistamento');
  // il nome cambia (a più di un\'ora dal primo)
  v.name = 'BETA'; v.staticTs = T0 + 2 * HOUR;
  ar.touch(247000001, T0 + 2 * HOUR);
  ar.flush(T0 + 2 * HOUR + 30000, vessels);
  const c = rows(ar, 'SELECT * FROM cambi');
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].campo, c[0].prima, c[0].dopo, c[0].mmsi], ['nome', 'ALFA', 'BETA', 247000001]);
  assert.equal(c[0].t, T0 + 2 * HOUR + 30000);
  // destinazione verso il vuoto: nessun cambio
  v.destination = ''; v.staticTs = T0 + 4 * HOUR;
  ar.touch(247000001, T0 + 4 * HOUR);
  ar.flush(T0 + 4 * HOUR + 30000, vessels);
  assert.equal(count(ar, 'cambi'), 1);
  // nome verso il vuoto: nessun cambio
  v.name = undefined;
  ar.touch(247000001, T0 + 5 * HOUR);
  ar.flush(T0 + 5 * HOUR + 30000, vessels);
  assert.equal(count(ar, 'cambi'), 1);
});

test('cambi: destinazione GENOVA→LIVORNO, pescaggio solo da 0,1 m', () => {
  const ar = open();
  const v = ship(247000001, { name: 'ALFA', destination: 'GENOVA', draught: 7.2, staticTs: T0 });
  const vessels = new Map([[247000001, v]]);
  ar.touch(247000001, T0); ar.flush(T0 + 30000, vessels);
  v.destination = 'LIVORNO'; v.draught = 7.25;   // 0,05 m: sotto la soglia
  ar.touch(247000001, T0 + 2 * HOUR); ar.flush(T0 + 2 * HOUR, vessels);
  let c = rows(ar, "SELECT campo, prima, dopo FROM cambi ORDER BY id");
  assert.deepEqual(c.map(x => x.campo), ['destinazione']);
  assert.deepEqual([c[0].prima, c[0].dopo], ['GENOVA', 'LIVORNO']);
  v.draught = 11.8;
  ar.touch(247000001, T0 + 4 * HOUR); ar.flush(T0 + 4 * HOUR, vessels);
  c = rows(ar, 'SELECT campo, prima, dopo FROM cambi ORDER BY id');
  assert.deepEqual(c.map(x => x.campo), ['destinazione', 'pescaggio']);
  assert.deepEqual([c[1].prima, c[1].dopo], ['7.2', '11.8']);
});

test('cambi: due cambi di nome nella stessa ora → una riga sola', () => {
  const ar = open();
  const v = ship(247000001, { name: 'ALFA', staticTs: T0 });
  const vessels = new Map([[247000001, v]]);
  ar.touch(247000001, T0); ar.flush(T0 + 30000, vessels);
  v.name = 'BETA'; ar.touch(247000001, T0 + 10 * MIN); ar.flush(T0 + 10 * MIN, vessels);
  v.name = 'GAMMA'; ar.touch(247000001, T0 + 20 * MIN); ar.flush(T0 + 20 * MIN, vessels);
  const c = rows(ar, 'SELECT prima, dopo FROM cambi');
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].prima, c[0].dopo], ['ALFA', 'BETA']);
  // la riga della nave ha comunque il nome più recente
  assert.equal(rows(ar, 'SELECT name FROM navi')[0].name, 'GAMMA');
});

test('cambi: lo stesso IMO con un MMSI di un\'altra bandiera → cambio di bandiera Italia → Isole Marshall', () => {
  const ar = open();
  const imo = 9074729;   // IMO con la cifra di controllo valida
  const a = ship(247111111, { name: 'VELA', imo, staticTs: T0 });
  const vessels = new Map([[247111111, a]]);
  ar.touch(247111111, T0); ar.flush(T0 + 30000, vessels);
  assert.equal(count(ar, 'cambi'), 0);
  const b = ship(538222222, { name: 'VELA', imo, staticTs: T0 + 2 * HOUR });
  vessels.set(538222222, b);
  ar.touch(538222222, T0 + 2 * HOUR); ar.flush(T0 + 2 * HOUR + 30000, vessels);
  const c = rows(ar, 'SELECT mmsi, campo, prima, dopo FROM cambi');
  assert.equal(c.length, 1);
  assert.equal(c[0].mmsi, 538222222);
  assert.equal(c[0].campo, 'bandiera');
  assert.match(c[0].prima, /Italia/);
  assert.match(c[0].dopo, /Marshall/);
});

test('last_seen si riscrive solo dopo 10 minuti', () => {
  const ar = open();
  const vessels = new Map([[247000001, ship(247000001, { name: 'ALFA' })]]);
  ar.touch(247000001, T0); ar.flush(T0 + 1000, vessels);
  ar.touch(247000001, T0 + 5 * MIN); ar.flush(T0 + 5 * MIN, vessels);
  assert.equal(rows(ar, 'SELECT last_seen FROM navi')[0].last_seen, T0);
  ar.touch(247000001, T0 + 11 * MIN); ar.flush(T0 + 11 * MIN, vessels);
  assert.equal(rows(ar, 'SELECT last_seen FROM navi')[0].last_seen, T0 + 11 * MIN);
});

test('passaggi: stessa nave 5 volte nella cella → navi 1; due navi → 2; ora dopo → riga nuova', () => {
  const ar = open();
  const fix = (t, lat = 44.4, lon = 8.9) => ({ t, lat, lon, sog: 10, cog: 90, navStat: 0 });
  for (let i = 0; i < 5; i++) ar.position(247000001, fix(T0 + i * MIN), T0 + i * MIN);
  ar.position(247000002, fix(T0 + 6 * MIN), T0 + 6 * MIN);
  // un\'altra cella, una nave
  ar.position(247000003, fix(T0 + 7 * MIN, 41.35, 2.17), T0 + 7 * MIN);
  // l'ora dopo: la prima si conta e si scrive al flush
  ar.position(247000001, fix(T0 + HOUR + MIN), T0 + HOUR + MIN);
  ar.flush(T0 + HOUR + 2 * MIN, new Map());
  const cell = cellId(44.4, 8.9), ora = Math.floor(T0 / HOUR);
  const p = rows(ar, 'SELECT ora, cella, navi FROM passaggi ORDER BY cella');
  assert.deepEqual(p.map(r => [r.ora, r.cella, r.navi]).sort((x, y) => x[1] - y[1]),
    [[ora, cellId(41.35, 2.17), 1], [ora, cell, 2]].sort((x, y) => x[1] - y[1]));
  // chiusura: l'ora in corso NON si scrive col flush finale (al riavvio nella stessa ora si conterebbe due volte)
  ar.flush(T0 + HOUR + 3 * MIN, new Map(), { final: true });
  assert.equal(rows(ar, 'SELECT navi FROM passaggi WHERE ora = ?', ora + 1).length, 0);
});

test('passaggi: una posizione approssimata o non valida non conta', () => {
  const ar = open();
  ar.position(247000001, { t: T0, lat: 91, lon: 8.9, sog: 1, cog: 0, navStat: 0 }, T0);
  ar.flush(T0 + 2 * HOUR, new Map(), { final: true });
  assert.equal(count(ar, 'passaggi'), 0);
});

test('tetti di memoria: pendingMax e passMax con dropped, stateMax con evicted, e un flush che fallisce sempre non fa crescere la coda', () => {
  const ar = open(tmpFile(), { pendingMax: 5, passMax: 3, stateMax: 4 });
  for (let i = 1; i <= 8; i++) ar.touch(247000000 + i, T0 + i);
  assert.equal(ar.stats().dropped.pending, 3);
  for (let i = 1; i <= 6; i++) ar.position(247100000 + i, { t: T0 + i, lat: 44 + i * 0.01, lon: 8.9, sog: 12, cog: 0, navStat: 0 }, T0 + i);
  const s = ar.stats();
  assert.equal(s.dropped.pass, 3, 'oltre 3 coppie cella-nave nell\'ora');
  assert.equal(s.evicted, 2, 'oltre 4 navi con stato escono le meno recenti');
  // flush che fallisce sempre
  const exec = ar.db.exec.bind(ar.db);
  ar.db.exec = sql => { if (String(sql).trim().toUpperCase() === 'COMMIT') throw new Error('x'); return exec(sql); };
  for (let k = 0; k < 4; k++) {
    ar.flush(T0 + 40000 + k, new Map());
    for (let i = 20; i < 40; i++) ar.touch(247200000 + i, T0 + 50000 + k);
  }
  assert.ok(ar.stats().queued.pending <= 5, 'coda entro pendingMax');
});

test('pulizia: per ogni tabella via le voci oltre i giorni, restano le recenti', async () => {
  const ar = open(tmpFile(), { naviDays: 365, cambiDays: 365, sosteDays: 365, passaggiDays: 30 });
  const now = T0 + 500 * DAY;
  const old = now - 400 * DAY, recent = now - 10 * DAY;
  const ins = ar.db.prepare('INSERT INTO navi (mmsi, first_seen, last_seen) VALUES (?, ?, ?)');
  ins.run(1, old, old); ins.run(2, recent, recent);
  const cam = ar.db.prepare("INSERT INTO cambi (mmsi, t, campo, prima, dopo) VALUES (?, ?, 'nome', 'a', 'b')");
  cam.run(1, old); cam.run(2, recent);
  const so = ar.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo) VALUES (?, ?, 0, 0, ?)');
  so.run(1, 'ITGOA', old); so.run(2, 'ITGOA', recent);
  const pa = ar.db.prepare('INSERT INTO passaggi (ora, cella, navi) VALUES (?, ?, 1)');
  pa.run(Math.floor((now - 40 * DAY) / HOUR), 5); pa.run(Math.floor((now - 2 * DAY) / HOUR), 5);
  const r = await ar.clean(now);
  for (const t of ['navi', 'cambi', 'soste', 'passaggi']) assert.equal(count(ar, t), 1, t);
  assert.equal(rows(ar, 'SELECT mmsi FROM navi')[0].mmsi, 2);
  assert.ok(r.deleted >= 4);
  assert.equal(ar.stats().cleanAt, now);
});

test('pulizia: sopra il tetto di spazio si tolgono prima i passaggi, fino al 90 %', async () => {
  const ar = open(tmpFile(), { maxMb: 0.3 });
  const now = T0 + 10 * DAY;
  ar.db.exec('BEGIN');
  const pa = ar.db.prepare('INSERT INTO passaggi (ora, cella, navi) VALUES (?, ?, 1)');
  const baseOra = Math.floor(now / HOUR) - 24;
  for (let i = 0; i < 60000; i++) pa.run(baseOra - Math.floor(i / 1000), i % 1000 + 1);
  ar.db.exec('COMMIT');
  ar.db.prepare('INSERT INTO navi (mmsi, first_seen, last_seen) VALUES (1, ?, ?)').run(now, now);
  const size = () => { const g = n => ar.db.prepare(`PRAGMA ${n}`).get()[n]; return (g('page_count') - g('freelist_count')) * g('page_size'); };
  assert.ok(size() > 0.3 * 1024 * 1024, 'sopra il tetto prima della pulizia');
  await ar.clean(now);
  assert.ok(size() <= 0.3 * 1024 * 1024 * 0.9 + 4096, 'sotto il 90 % del tetto');
  assert.equal(count(ar, 'navi'), 1, 'le navi restano: si tolgono prima i passaggi');
  assert.ok(count(ar, 'passaggi') > 0, 'non si toglie più del necessario');
});

test('copia di sicurezza: file.backup si apre con le stesse righe e non resta nessun .tmp', async () => {
  const file = tmpFile();
  const ar = open(file);
  const vessels = new Map([[247000001, ship(247000001, { name: 'ALFA', staticTs: T0 })]]);
  ar.touch(247000001, T0); ar.flush(T0 + 1000, vessels);
  const r = await ar.backup(T0 + 2000);
  assert.equal(r.ok, true);
  assert.ok(fs.existsSync(file + '.backup'));
  assert.ok(!fs.existsSync(file + '.backup.tmp'));
  const { DatabaseSync } = require('node:sqlite');
  const b = new DatabaseSync(file + '.backup', { readOnly: true });
  try { assert.equal(b.prepare('SELECT name FROM navi').get().name, 'ALFA'); } finally { b.close(); }
  assert.equal(ar.stats().backupAt, T0 + 2000);
  assert.equal(ar.stats().backupError, null);
});

test('loadStatic: le navi con dati statici recenti tornano a blocchi, con i campi validi', () => {
  const ar = open();
  const v = ship(247000001, { name: 'ALFA', imo: 9074729, callSign: 'IABC', shipType: 70, destination: 'GENOVA', draught: 7.2, length: 100, width: 20,
    eta: { month: 12, day: 13, hour: 8, minute: 0 }, staticTs: T0 });
  const vessels = new Map([[247000001, v], [247000002, ship(247000002, { name: 'SENZA' })]]);
  ar.touch(247000001, T0); ar.touch(247000002, T0); ar.flush(T0 + 1000, vessels);
  const blocks = [...ar.loadStatic(T0 - 48 * HOUR)];
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].length, 1, 'solo chi ha staticTs');
  const [mmsi, obj] = blocks[0][0];
  assert.equal(mmsi, 247000001);
  assert.deepEqual(obj, { name: 'ALFA', imo: 9074729, callSign: 'IABC', shipType: 70, destination: 'GENOVA', draught: 7.2, length: 100, width: 20,
    eta: { month: 12, day: 13, hour: 8, minute: 0 }, staticTs: T0 });
  assert.equal(ar.storia(247000001).first, T0);
});

test('storia: first, last e al massimo 50 cambi, i più recenti prima', () => {
  const ar = open();
  ar.db.prepare('INSERT INTO navi (mmsi, first_seen, last_seen) VALUES (7, 100, 900)').run();
  const c = ar.db.prepare("INSERT INTO cambi (mmsi, t, campo, prima, dopo) VALUES (7, ?, 'nome', ?, ?)");
  for (let i = 1; i <= 60; i++) c.run(i, 'n' + (i - 1), 'n' + i);
  const s = ar.storia(7);
  assert.equal(s.first, 100);
  assert.equal(s.last, 900);
  assert.equal(s.cambi.length, 50);
  assert.deepEqual(s.cambi[0], [60, 'nome', 'n59', 'n60']);
  assert.equal(ar.storia(8), null);
});
