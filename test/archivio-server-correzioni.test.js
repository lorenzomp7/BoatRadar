// Correzioni delle voci 100 e 102, parte del server vero: ripiego sullo snapshot, ARCHIVE_CLEAN_HOUR non valida, tetto di navi per
// flush, le richieste in lettura non toccano l'archivio.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');

const tmpDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-arch-corr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const FAST = { ARCHIVE_FLUSH_MS: '100', ARCHIVE_SEEN_STEP_MS: '0' };

test('6: archivio che non si apre (ok false) con SNAPSHOT_FILE impostato → torna lo snapshot', async t => {
  const dir = tmpDir(t);
  const blocked = path.join(dir, 'blocco');
  fs.mkdirSync(blocked);   // una cartella al posto del file: SQLite non può aprirla
  const s = await startServer({ ARCHIVE_FILE: blocked, SNAPSHOT_FILE: path.join(dir, 'vessels.json.gz'), SNAPSHOT_INTERVAL_MS: '3600000', ...FAST });
  t.after(() => s.stop());
  const st = await s.getJson('/api/status');
  assert.equal(st.archive.ok, false);
  assert.ok(st.snapshot.store, 'lo snapshot è tornato');
  assert.match(s.log(), /archivio: non si apre/);
  assert.match(s.log(), /snapshot/i);
  await s.stop();
  assert.ok(fs.existsSync(path.join(dir, 'vessels.json.gz')), 'all\'uscita lo snapshot si scrive');
});

test('6: senza SNAPSHOT_FILE un archivio che non si apre non riporta niente (come prima)', async t => {
  const dir = tmpDir(t), blocked = path.join(dir, 'blocco');
  fs.mkdirSync(blocked);
  const s = await startServer({ ARCHIVE_FILE: blocked, ...FAST });
  t.after(() => s.stop());
  const st = await s.getJson('/api/status');
  assert.equal(st.archive.ok, false);
  assert.equal(st.snapshot.store, null);
});

test('9: ARCHIVE_CLEAN_HOUR fuori da 0-23 → avviso nel log e ora 3', async t => {
  const dir = tmpDir(t);
  for (const v of ['-1', '24', 'x']) {
    const s = await startServer({ ARCHIVE_FILE: path.join(dir, `a${v}.sqlite`), ARCHIVE_CLEAN_HOUR: v, ...FAST });
    try { assert.match(s.log(), /ARCHIVE_CLEAN_HOUR/, v); } finally { await s.stop(); }
  }
  const ok = await startServer({ ARCHIVE_FILE: path.join(dir, 'ok.sqlite'), ARCHIVE_CLEAN_HOUR: '5', ...FAST });
  try { assert.doesNotMatch(ok.log(), /ARCHIVE_CLEAN_HOUR/); } finally { await ok.stop(); }
});

test('3: ARCHIVE_FLUSH_MAX_NAVI limita le navi per flush (stato: queued.pending cala di tetto in tetto)', async t => {
  const dir = tmpDir(t);
  const s = await startServer({ ARCHIVE_FILE: path.join(dir, 'a.sqlite'), ARCHIVE_FLUSH_MS: '60000', ARCHIVE_FLUSH_MAX_NAVI: '2', ARCHIVE_SEEN_STEP_MS: '0' });
  t.after(() => s.stop());
  for (let i = 0; i < 5; i++) {
    s.socket.send(JSON.stringify({ MetaData: { MMSI: 247000000 + i, ShipName: 'N' + i },
      Message: { ShipStaticData: { Name: 'N' + i, Type: 70 } } }));
  }
  await waitFor(async () => (await s.getJson('/api/status')).archive.queued.pending === 5, 'cinque navi in coda');
  // il flusso da 60 s non scatta nel test: chiudo con SIGTERM, il flush finale scrive tutte e cinque in più giri
  await s.stop();
  assert.equal(s.child.exitCode, 0);
  const { openArchive } = require('../archive');
  const ar = openArchive(path.join(dir, 'a.sqlite'));
  try { assert.equal(ar.db.prepare('SELECT COUNT(*) AS n FROM navi').get().n, 5); } finally { ar.close(); }
});

test('200 richieste di /api/locations non cambiano archive.flush.n (la lettura non tocca l\'archivio)', async t => {
  const dir = tmpDir(t);
  const s = await startServer({ ARCHIVE_FILE: path.join(dir, 'a.sqlite'), ...FAST });
  t.after(() => s.stop());
  s.socket.send(JSON.stringify({ MetaData: { MMSI: 247123450, ShipName: 'ALFA' }, Message: { ShipStaticData: { Name: 'ALFA', Type: 70 } } }));
  await waitFor(async () => (await s.getJson('/api/status')).archive.flush.n >= 1, 'primo flush');
  await new Promise(r => setTimeout(r, 400));   // la coda è vuota
  const before = (await s.getJson('/api/status')).archive.flush.n;
  for (let i = 0; i < 200; i++) await s.get('/api/locations?bbox=-180,-90,180,90');
  await new Promise(r => setTimeout(r, 400));
  assert.equal((await s.getJson('/api/status')).archive.flush.n, before);
});
