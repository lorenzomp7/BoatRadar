// Archivio SQLite nel server (punti 100 e 102): vero server.js contro un finto aisstream, con ARCHIVE_FILE in una cartella
// temporanea. Funzioni e tabelle sono in test/archivio.test.js e test/soste.test.js (in-process).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');
const { openArchive } = require('../archive');

const tmpDir = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-arch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
async function send(s, msg) {
  const before = (await s.getJson('/api/status')).messages;
  s.socket.send(JSON.stringify(msg));
  await waitFor(async () => (await s.getJson('/api/status')).messages > before, 'messaggio elaborato');
}
const staticMsg = (mmsi, name, extra = {}) => ({ MetaData: { MMSI: mmsi, ShipName: name },
  Message: { ShipStaticData: { Name: name, ImoNumber: 9074729, CallSign: 'IABC', Type: 70, Destination: 'VENEZIA',
    MaximumStaticDraught: 7.5, Dimension: { A: 100, B: 20, C: 10, D: 8 }, Eta: { Month: 12, Day: 2, Hour: 8, Minute: 30 }, ...extra } } });
const posMsg = (mmsi, lat, lon, sog = 10) => ({ MetaData: { MMSI: mmsi }, Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: sog, Cog: 90, NavigationalStatus: sog ? 0 : 5 } } });
const FAST = { ARCHIVE_FLUSH_MS: '100', ARCHIVE_SEEN_STEP_MS: '0' };   // solo per i test

test('senza ARCHIVE_FILE: archive null in /api/status e le rotte rispondono archive: false', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  assert.equal((await s.getJson('/api/status')).archive, null);
  for (const kind of ['storia', 'viaggi']) {
    const r = await s.get(`/api/nave/247123450/${kind}`);
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body.toString()), { mmsi: 247123450, archive: false });
    assert.equal(r.headers['access-control-allow-origin'], '*');
  }
  assert.ok(!/sqlite/i.test(s.log()), 'node:sqlite non si carica senza ARCHIVE_FILE (nessun avviso)');
});

test('MMSI non valido → 400 con { error } e CORS; rotta sconosciuta → 404 JSON', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  for (const m of ['0', 'abc', '1234567890', '-5', '12.5']) {
    const r = await s.get(`/api/nave/${m}/storia`);
    assert.equal(r.status, 400, m);
    assert.equal(typeof JSON.parse(r.body.toString()).error, 'string');
    assert.equal(r.headers['access-control-allow-origin'], '*');
  }
  assert.equal((await s.get('/api/nave/247123450/altro')).status, 404);
  assert.equal((await s.get('/api/nave/247123450')).status, 404);
});

test('con ARCHIVE_FILE: storia dopo il flush (prima e ultima volta, cambio di nome), stato senza percorsi, SNAPSHOT_FILE ignorato', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, SNAPSHOT_FILE: path.join(dir, 'vessels.json.gz'), ...FAST });
  t.after(() => s.stop());
  const t0 = Date.now();
  await send(s, staticMsg(247123450, 'ALFA'));
  await waitFor(async () => (await s.getJson('/api/status')).archive.flush.n >= 1, 'primo flush');
  await send(s, staticMsg(247123450, 'BETA'));
  await waitFor(async () => (await s.getJson('/api/nave/247123450/storia')).cambi?.length === 1, 'cambio di nome scritto');
  const st = await s.getJson('/api/nave/247123450/storia');
  assert.equal(st.archive, true); assert.equal(st.ok, true);
  assert.equal(st.mmsi, 247123450);
  assert.ok(st.first >= t0 - 1000 && st.last >= st.first);
  assert.deepEqual(st.cambi[0].slice(1), ['nome', 'ALFA', 'BETA']);
  const none = await s.getJson('/api/nave/247000999/storia');
  assert.deepEqual([none.archive, none.ok, none.first, none.last, none.cambi], [true, true, null, null, []]);
  const status = await s.getJson('/api/status');
  assert.equal(status.archive.ok, true);
  assert.ok(status.archive.bytes > 0);
  assert.ok(!JSON.stringify(status).includes(dir), 'nessun percorso in /api/status');
  assert.equal(status.snapshot.store, null, 'SNAPSHOT_FILE ignorato con ARCHIVE_FILE');
  assert.match(s.log(), /archivio/i);
  assert.equal(fs.existsSync(path.join(dir, 'vessels.json.gz')), false);
});

test('SIGTERM: ultimo flush (senza l\'ora dei passaggi in corso) ed uscita 0; al riavvio i dati statici tornano dall\'archivio', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ARCHIVE_FLUSH_MS: '3600000' });
  t.after(() => s.stop());
  await send(s, staticMsg(247123450, 'LAGUNA PRIMA'));
  await send(s, posMsg(247123450, 45.4, 12.3));
  await s.stop();
  assert.equal(s.child.exitCode, 0);
  const ar = openArchive(file);
  try {
    assert.equal(ar.ok, true);
    assert.equal(ar.db.prepare('SELECT name FROM navi WHERE mmsi = 247123450').get().name, 'LAGUNA PRIMA');
    assert.equal(ar.db.prepare('SELECT COUNT(*) AS n FROM passaggi').get().n, 0, 'l\'ora in corso non si scrive alla chiusura (correzione 5)');
  } finally { ar.close(); }
  const again = await startServer({ ARCHIVE_FILE: file });
  t.after(() => again.stop());
  const v = await again.getJson('/api/vessel?mmsi=247123450');
  assert.equal(v.name, 'LAGUNA PRIMA');
  assert.equal(v.destination, 'VENEZIA');
  assert.equal(v.draught, 7.5);
  assert.deepEqual(v.eta, { month: 12, day: 2, hour: 8, minute: 30 });
  assert.equal((await again.getJson('/api/status')).archive.restored, 1);
  assert.equal((await again.getJson('/api/locations')).features.length, 0, 'nessuna posizione dall\'archivio');
});

test('archivio che non si apre: ok false nello stato, rotte con ok false, il server continua a servire le navi', async t => {
  const dir = tmpDir(t);   // una cartella al posto del file
  const s = await startServer({ ARCHIVE_FILE: dir });
  t.after(() => s.stop());
  const st = (await s.getJson('/api/status')).archive;
  assert.equal(st.ok, false);
  assert.equal(typeof st.error, 'string');
  assert.ok(!JSON.stringify(st).includes(dir));
  for (const kind of ['storia', 'viaggi']) assert.deepEqual(await s.getJson(`/api/nave/247123450/${kind}`), { mmsi: 247123450, archive: true, ok: false });
  await send(s, posMsg(247123450, 45.4, 12.3));
  assert.equal((await s.getJson('/api/locations')).features.length, 1);
  assert.match(s.log(), /archivio/i);
});

test('viaggi: dalle soste dell\'archivio, con «in porto» solo con la posizione viva vicino al porto aperto', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const ar = openArchive(file);
  const now = Date.now(), H = 3600e3;
  const ins = ar.db.prepare('INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza, dist_m, gap_ms, dest, dest_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run(247333333, 'ITGOA', 44.4167, 8.95, now - 30 * H, now - 22 * H, null, null, null, null);
  ins.run(247333333, 'ESBCN', 41.35, 2.1667, now - 2 * H, null, 350000, 1000, 'BARCELONA', 'ESBCN');
  ins.run(247333334, 'ESBCN', 41.35, 2.1667, now - 2 * H, null, null, null, null, null);
  ar.close();
  const s = await startServer({ ARCHIVE_FILE: file });
  t.after(() => s.stop());
  let v = await s.getJson('/api/nave/247333333/viaggi');
  assert.equal(v.archive, true); assert.equal(v.ok, true);
  assert.equal(v.inPort, null, 'nessuna posizione viva');
  assert.equal(v.viaggi.length, 1);
  assert.deepEqual([v.viaggi[0].from.code, v.viaggi[0].to.code, v.viaggi[0].distM, v.viaggi[0].unseen], ['ITGOA', 'ESBCN', 350000, false]);
  assert.deepEqual(v.viaggi[0].dest, { text: 'BARCELONA', code: 'ESBCN' });
  await send(s, posMsg(247333333, 41.35, 2.17, 0));
  v = await s.getJson('/api/nave/247333333/viaggi');
  assert.equal(v.inPort.code, 'ESBCN');
  assert.equal(v.inPort.since, now - 2 * H);
  await send(s, posMsg(247333334, 41.6, 2.5, 0));   // un'altra nave con la sosta aperta, ma oltre 5 km dal porto
  assert.equal((await s.getJson('/api/nave/247333334/viaggi')).inPort, null);
});

test('voce 49: pescaggio 7,5 → 11,8 durante la sosta a Genova → /viaggi dà soste[0].carico «caricato», rada 0 e banchina; riga in pescaggi', async t => {
  const dir = tmpDir(t), file = path.join(dir, 'archive.sqlite');
  const s = await startServer({ ARCHIVE_FILE: file, ARCHIVE_STOP_MS: '300', ...FAST });
  t.after(() => s.stop());
  const M = 247444444, GOA = [44.4167, 8.95];
  await send(s, staticMsg(M, 'CARGO', { MaximumStaticDraught: 7.5 }));
  await send(s, posMsg(M, GOA[0], GOA[1], 0));
  await new Promise(r => setTimeout(r, 450));
  await send(s, posMsg(M, GOA[0], GOA[1], 0));            // oltre ARCHIVE_STOP_MS: sosta aperta
  await send(s, staticMsg(M, 'CARGO', { MaximumStaticDraught: 11.8 }));
  await new Promise(r => setTimeout(r, 100));
  await send(s, posMsg(M, GOA[0], GOA[1], 0));
  await send(s, posMsg(M, GOA[0] + 0.2, GOA[1], 10));      // parte: due posizioni lontane (la prima è un candidato)
  await send(s, posMsg(M, GOA[0] + 0.2, GOA[1], 10));
  let v;
  await waitFor(async () => { v = await s.getJson(`/api/nave/${M}/viaggi`); return v.soste?.[0]?.dep != null; }, 'sosta chiusa e scritta');
  assert.equal(v.soste[0].code, 'ITGOA');
  assert.deepEqual(v.soste[0].pesc, [7.5, 11.8]);
  assert.equal(v.soste[0].carico, 'caricato');
  assert.equal(v.soste[0].radaMs, 0);
  assert.ok(v.soste[0].banchinaMs > 0);
  assert.equal((await s.getJson('/api/status')).archive.rows.pescaggi, 1);
});

test('voce 49: senza ARCHIVE_FILE /viaggi resta { mmsi, archive: false } (nessun campo nuovo)', async t => {
  const s = await startServer();
  t.after(() => s.stop());
  assert.deepEqual(await s.getJson('/api/nave/247123450/viaggi'), { mmsi: 247123450, archive: false });
});
