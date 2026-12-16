// Secondo giro di correzioni delle voci 100 e 102: quick_check solo dopo una chiusura non pulita, quarantena con -wal e -shm e
// senza sovrascrivere, tetto per transazione anche per ops e ore dei passaggi, compose con SNAPSHOT_FILE di ripiego.
'use strict';
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { openArchive } = require('../archive');
const { startServer } = require('./helpers');

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0);
const HOUR = 3600e3;
const dirs = [], opened = [];
const tmpDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-corr2-')); dirs.push(d); return d; };
const tmpFile = () => path.join(tmpDir(), 'archive.sqlite');
const open = (file = tmpFile(), opts = {}) => { const ar = openArchive(file, opts); opened.push(ar); return ar; };
afterEach(() => {
  while (opened.length) { try { opened.pop().close(); } catch { /* già chiuso */ } }
  while (dirs.length) fs.rmSync(dirs.pop(), { recursive: true, force: true });
});
const rows = (ar, sql, ...a) => ar.db.prepare(sql).all(...a);
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const seed = (file) => {
  const ar = open(file);
  const v = new Map();
  for (let i = 0; i < 400; i++) { const m = 247000000 + i; v.set(m, { name: 'NAVE ' + i, callSign: 'C' + i, destination: 'GENOVA'.repeat(5), staticTs: T0 }); ar.touch(m, T0); }
  ar.flush(T0 + 1000, v);
  return ar;
};
const corruptLeaf = file => {
  const buf = fs.readFileSync(file);
  const p = buf.length / 4096 - 3;
  buf.fill(0xA5, p * 4096 + 8, p * 4096 + 200);
  fs.writeFileSync(file, buf);
};

// ---- A: quick_check solo dopo una chiusura non pulita ------------------------------------------------------------------------
test('A: dopo una chiusura pulita quick_check non gira (stato «saltato»); il segnale .open sparisce con close()', () => {
  const file = tmpFile();
  const a = seed(file);
  assert.ok(fs.existsSync(file + '.open'), 'segnale scritto all\'apertura');
  a.close();
  assert.ok(!fs.existsSync(file + '.open'), 'tolto da close()');
  const b = open(file);
  assert.equal(b.ok, true);
  assert.equal(b.stats().quickCheck, 'saltato');
});

test('A: con il segnale .open rimasto (kill -9) quick_check gira e trova una pagina rovinata → quarantena', () => {
  const file = tmpFile();
  seed(file).close();
  for (const x of ['-wal', '-shm']) fs.rmSync(file + x, { force: true });
  corruptLeaf(file);
  fs.writeFileSync(file + '.open', '');
  const b = open(file);
  assert.equal(b.ok, true);
  assert.match(String(b.stats().quickCheck), /quarantena/);
  assert.equal(rows(b, 'SELECT COUNT(*) AS n FROM navi')[0].n, 0);
});

test('A: con il segnale .open e un file sano quick_check gira e passa (stato «ok»)', () => {
  const file = tmpFile();
  seed(file).close();
  fs.writeFileSync(file + '.open', '');
  const b = open(file);
  assert.equal(b.stats().quickCheck, 'ok');
  assert.equal(rows(b, 'SELECT COUNT(*) AS n FROM navi')[0].n, 400);
});

test('A: con un WAL non vuoto (nessun segnale) quick_check gira; con un WAL vuoto no', () => {
  const file = tmpFile();
  seed(file).close();
  fs.writeFileSync(file + '-wal', '');
  assert.equal(open(file).stats().quickCheck, 'saltato', 'WAL vuoto = niente da recuperare');
  opened.pop().close();
  fs.writeFileSync(file + '-wal', Buffer.alloc(32, 1));
  const c = open(file);
  assert.notEqual(c.stats().quickCheck, 'saltato', 'WAL non vuoto: controllo');
});

test('A: una seconda istanza sul file occupato non toglie il segnale della prima', () => {
  const file = tmpFile();
  const a = seed(file);
  const b = open(file);
  assert.equal(b.ok, false);
  b.close();
  assert.ok(fs.existsSync(file + '.open'), 'il segnale della prima istanza resta');
  a.close();
  assert.ok(!fs.existsSync(file + '.open'));
});

test('A: il file nuovo non lancia quick_check (nessun file, nessun segnale)', () => {
  assert.equal(open().stats().quickCheck, 'saltato');
});

test('A (server): dopo un SIGTERM pulito il riavvio salta quick_check; dopo un file lasciato con il segnale lo esegue', async t => {
  const dir = tmpDir(), file = path.join(dir, 'a.sqlite');
  const env = { ARCHIVE_FILE: file, ARCHIVE_FLUSH_MS: '100', ARCHIVE_SEEN_STEP_MS: '0' };
  const s1 = await startServer(env);
  t.after(() => s1.stop());
  assert.equal((await s1.getJson('/api/status')).archive.ok, true);
  await s1.stop();
  assert.ok(!fs.existsSync(file + '.open'), 'chiusura pulita: nessun segnale');
  const s2 = await startServer(env);
  t.after(() => s2.stop());
  assert.equal((await s2.getJson('/api/status')).archive.quickCheck, 'saltato');
  s2.child.kill('SIGKILL');
  await s2.exited;
  assert.ok(fs.existsSync(file + '.open'), 'dopo un kill -9 il segnale resta');
  const s3 = await startServer(env);
  t.after(() => s3.stop());
  assert.equal((await s3.getJson('/api/status')).archive.quickCheck, 'ok');
});

// ---- B e C: quarantena -------------------------------------------------------------------------------------------------------
const bads = file => fs.readdirSync(path.dirname(file)).filter(n => new RegExp('^archive\\.sqlite\\.bad-\\d+$').test(n)).sort();

test('B: la quarantena sposta anche -wal e -shm accanto al .bad (stesso suffisso), non li cancella', () => {
  const file = tmpFile();
  fs.writeFileSync(file, 'non è un database SQLite '.repeat(40));
  fs.writeFileSync(file + '-wal', 'wal di prova');
  fs.writeFileSync(file + '-shm', 'shm di prova');
  const ar = open(file);
  assert.equal(ar.ok, true);
  const b = bads(file);
  assert.equal(b.length, 1, b.join());
  const bad = path.join(path.dirname(file), b[0]);
  assert.equal(fs.readFileSync(bad + '-wal', 'utf8'), 'wal di prova');
  assert.equal(fs.readFileSync(bad + '-shm', 'utf8'), 'shm di prova');
});

test('C: una seconda quarantena non sovrascrive la prima (.bad-<ms> diversi)', () => {
  const file = tmpFile();
  fs.writeFileSync(file, 'primo guasto '.repeat(40));
  open(file).close();
  fs.writeFileSync(file, 'secondo guasto '.repeat(40));
  open(file).close();
  const b = bads(file);
  assert.equal(b.length, 2, b.join());
  const txt = b.map(n => fs.readFileSync(path.join(path.dirname(file), n), 'utf8').slice(0, 6)).sort();
  assert.deepEqual(txt, ['primo ', 'second']);
});

test('C: al più 3 quarantene: le più vecchie si cancellano con i loro -wal e -shm', () => {
  const file = tmpFile(), dir = path.dirname(file);
  for (let i = 0; i < 3; i++) {   // tre vecchie, con -wal
    const n = path.join(dir, `archive.sqlite.bad-${1000 + i}`);
    fs.writeFileSync(n, 'vecchio ' + i); fs.writeFileSync(n + '-wal', 'w' + i);
  }
  fs.writeFileSync(file, 'guasto nuovo '.repeat(40));
  open(file).close();
  const b = bads(file);
  assert.equal(b.length, 3, b.join());
  assert.ok(!b.includes('archive.sqlite.bad-1000'), 'la più vecchia è andata');
  assert.ok(!fs.existsSync(path.join(dir, 'archive.sqlite.bad-1000-wal')), 'e anche il suo -wal');
  assert.ok(fs.existsSync(path.join(dir, 'archive.sqlite.bad-1001')));
});

// ---- E: tetto per transazione anche per ops e ore dei passaggi ------------------------------------------------------------
test('E: ore dei passaggi pronte: al più flushMaxNavi righe per transazione, mai doppie, tutte scritte alla fine', () => {
  const ar = open(tmpFile(), { flushMaxNavi: 5 });
  const cells = new Map();
  for (let i = 0; i < 12; i++) cells.set(i, 2);
  ar.ready.push({ ora: T0, cells });
  ar.ready.push({ ora: T0 + HOUR, cells: new Map([[1, 7]]) });
  let r = ar.flush(T0 + 3 * HOUR, new Map());
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM passaggi')[0].n, 5, 'prima transazione: 5 righe');
  r = ar.flush(T0 + 3 * HOUR, new Map());
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM passaggi')[0].n, 10);
  ar.flush(T0 + 3 * HOUR, new Map());
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM passaggi')[0].n, 13);
  assert.equal(rows(ar, 'SELECT SUM(navi) AS s FROM passaggi')[0].s, 12 * 2 + 7, 'nessun conteggio doppio');
  assert.equal(ar.stats().queued.ore, 0);
});

test('E: eventi delle soste (ops): al più flushMaxNavi per transazione, nell\'ordine; il flush finale li scrive tutti', () => {
  const ar = open(tmpFile(), { flushMaxNavi: 3 });
  for (let i = 0; i < 8; i++) {
    const ref = {};
    ar.ops.push({ kind: 'open', mmsi: 247000000 + i, ref, row: { porto: 'ITGOA', lat: 44.4, lon: 8.9, arrivo: T0 + i, dist_m: 100, gap_ms: 0, dest: null, dest_code: null } });
    ar.ops.push({ kind: 'close', mmsi: 247000000 + i, ref, partenza: T0 + i + 1000, leg: { dist: 0, gap: 0, t: null, lat: null, lon: null, dest: null } });
  }
  ar.flush(T0 + HOUR, new Map());
  assert.equal(ar.ops.length, 16 - 3, 'una transazione ne scrive 3');
  const n1 = rows(ar, 'SELECT COUNT(*) AS n FROM soste')[0].n;
  assert.ok(n1 >= 1 && n1 <= 3, String(n1));
  const f = ar.flush(T0 + HOUR, new Map(), { final: true });
  assert.equal(f.ok, true);
  assert.equal(ar.ops.length, 0);
  const s = rows(ar, 'SELECT mmsi, partenza FROM soste ORDER BY mmsi');
  assert.equal(s.length, 8);
  assert.ok(s.every((r, i) => r.partenza === T0 + i + 1000), 'ogni apertura ha la sua chiusura, anche attraverso più transazioni');
});

test('E: il flush finale svuota anche le ore pronte (più transazioni)', () => {
  const ar = open(tmpFile(), { flushMaxNavi: 4 });
  const cells = new Map();
  for (let i = 0; i < 10; i++) cells.set(i, 1);
  ar.ready.push({ ora: T0, cells });
  const f = ar.flush(T0 + 3 * HOUR, new Map(), { final: true });
  assert.equal(f.ok, true);
  assert.equal(rows(ar, 'SELECT COUNT(*) AS n FROM passaggi')[0].n, 10);
  assert.equal(ar.ready.length, 0);
});

// ---- D: compose con lo snapshot di ripiego -----------------------------------------------------------------------------------
test('D: compose.yml ha ARCHIVE_FILE e, accanto, SNAPSHOT_FILE (ripiego, ignorato con l\'archivio aperto)', () => {
  const c = read('deploy/compose.yml');
  assert.match(c, /^\s*ARCHIVE_FILE: \/data\/archive\.sqlite/m);
  assert.match(c, /^\s*SNAPSHOT_FILE: \/data\/vessels\.json\.gz/m);
  assert.match(read('deploy/README.md'), /SNAPSHOT_FILE[^\n]*ripiego|ripiego[^\n]*SNAPSHOT_FILE/);
});

// ---- F: simulazione di carico di almeno 2 ore -------------------------------------------------------------------------------
test('F: tools/carico.js --archivio simula almeno 2 ore (--ore, default 2) e scrive righe in passaggi', () => {
  const src = read('tools/carico.js');
  assert.match(src, /ore: 2/);
  assert.match(src, /--ore/);
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'carico.js'), '--archivio', '--navi', '300', '--ore', '2'],
    { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const m = /"righe":\{[^}]*"passaggi":(\d+)/.exec(r.stdout);
  assert.ok(m && Number(m[1]) > 0, r.stdout.slice(-600));
});
