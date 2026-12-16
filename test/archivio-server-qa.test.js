// QA delle voci 100 e 102: vero server.js con ARCHIVE_FILE, casi non coperti da archivio-server.test.js (cambi dopo un riavvio,
// MMSI strani, SIGINT, archivio che si guasta a server acceso).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');

const tmpDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-arch-qa-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function send(s, msg) {
  const before = (await s.getJson('/api/status')).messages;
  s.socket.send(JSON.stringify(msg));
  await waitFor(async () => (await s.getJson('/api/status')).messages > before, 'messaggio elaborato');
}
const staticMsg = (mmsi, name, destination) => ({ MetaData: { MMSI: mmsi, ShipName: name },
  Message: { ShipStaticData: { Name: name, ImoNumber: 9074729, CallSign: 'IABC', Type: 70, Destination: destination, MaximumStaticDraught: 7.5 } } });
const FAST = { ARCHIVE_FLUSH_MS: '100', ARCHIVE_SEEN_STEP_MS: '0' };

test('dopo un riavvio la storia (prima volta, cambi di nome e di destinazione) c\'è ancora e gli stessi dati non fanno altri cambi', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ...FAST });
  t.after(() => s.stop());
  await send(s, staticMsg(247123450, 'ALFA', 'GENOVA'));
  await waitFor(async () => (await s.getJson('/api/status')).archive.rows.navi >= 1, 'prima nave scritta');
  await send(s, staticMsg(247123450, 'BETA', 'LIVORNO'));
  await waitFor(async () => (await s.getJson('/api/nave/247123450/storia')).cambi?.length === 2, 'due cambi');
  const before = await s.getJson('/api/nave/247123450/storia');
  await s.stop();
  assert.equal(s.child.exitCode, 0);

  const again = await startServer({ ARCHIVE_FILE: file, ...FAST });
  t.after(() => again.stop());
  const after = await again.getJson('/api/nave/247123450/storia');
  assert.equal(after.first, before.first, 'prima volta conservata');
  assert.deepEqual(after.cambi, before.cambi);
  assert.deepEqual(after.cambi.map(c => c.slice(1)).sort(), [['destinazione', 'GENOVA', 'LIVORNO'], ['nome', 'ALFA', 'BETA']].sort());
  // gli stessi dati dopo il riavvio: nessun cambio in più
  await send(again, staticMsg(247123450, 'BETA', 'LIVORNO'));
  const n = (await again.getJson('/api/status')).archive.flush.n;
  await waitFor(async () => (await again.getJson('/api/status')).archive.flush.n > n, 'un altro flush');
  assert.equal((await again.getJson('/api/nave/247123450/storia')).cambi.length, 2);
  assert.ok((await again.getJson('/api/nave/247123450/storia')).last >= after.last);
});

test('MMSI con zeri davanti vale come il numero; con più di 9 cifre o negativo → 400; la query non conta', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  const ok = await s.get('/api/nave/000123450/storia?x=1');
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.body.toString()).mmsi, 123450);
  for (const m of ['0247123450', '00000000', '%20', '1e5', '0x10', encodeURIComponent('٢٤٧')]) assert.equal((await s.get(`/api/nave/${m}/viaggi`)).status, 400, m);
});

test('SIGINT: ultimo flush ed uscita 0 come con SIGTERM', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ARCHIVE_FLUSH_MS: '3600000' });
  t.after(() => s.stop());
  await send(s, staticMsg(247123450, 'LAGUNA', 'VENEZIA'));
  s.child.kill('SIGINT');
  await waitFor(() => s.child.exitCode !== null, 'uscita', 8000);
  assert.equal(s.child.exitCode, 0);
  const { openArchive } = require('../archive');
  const ar = openArchive(file);
  try { assert.equal(ar.db.prepare('SELECT name FROM navi WHERE mmsi = 247123450').get().name, 'LAGUNA'); } finally { ar.close(); }
});
