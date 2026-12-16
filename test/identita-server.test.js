// Piano 107: dati di Wikidata in /api/vessel e /api/status, sul vero server.js con WIKIDATA_FILE = fixture (nessuna rete).
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, waitFor } = require('./helpers');

const FIX = path.join(__dirname, 'fixtures', 'wikidata-navi.json');
const stops = [];
after(async () => { for (const s of stops) await s.stop(); });
const start = async env => { const s = await startServer(env); stops.push(s); return s; };
const withDate = (generated) => {
  const j = JSON.parse(fs.readFileSync(FIX, 'utf8'));
  j.generated = generated;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idsrv-'));
  const f = path.join(dir, 'w.json');
  fs.writeFileSync(f, JSON.stringify(j));
  return f;
};
const send = async (s, msg) => {
  const before = (await s.getJson('/api/status')).messages;
  s.socket.send(JSON.stringify(msg));
  await waitFor(async () => (await s.getJson('/api/status')).messages > before, 'messaggio elaborato');
};
const statik = (mmsi, name, imo) => ({ MessageType: 'ShipStaticData', MetaData: { MMSI: mmsi, ShipName: name },
  Message: { ShipStaticData: { Name: name, ImoNumber: imo, Type: 70 } } });

test('/api/vessel porta wikidata per MMSI, e senza voce niente chiave', async () => {
  const s = await start({ WIKIDATA_FILE: withDate(new Date().toISOString()) });
  await send(s, statik(319225400, 'KORU', 0));
  await send(s, statik(247000777, 'ALTRA', 0));
  const koru = await s.getJson('/api/vessel?mmsi=319225400');
  assert.equal(koru.name, 'KORU');
  assert.equal(koru.wikidata.q, 'Q1001');
  assert.equal(koru.wikidata.owners[0].name, 'Jeff Bezos');
  assert.equal(koru.wikidata.photo.file, 'Koru 2023.jpg');
  const other = await s.getJson('/api/vessel?mmsi=247000777');
  assert.equal('wikidata' in other, false);
});

test('la voce col proprietario terminato non ha owners; l\'IMO diverso da quello AIS annulla la voce', async () => {
  const s = await start({ WIKIDATA_FILE: withDate(new Date().toISOString()) });
  await send(s, statik(247000111, 'SENZA', 0));
  assert.equal((await s.getJson('/api/vessel?mmsi=247000111')).wikidata.owners, undefined);
  await send(s, statik(319225400, 'RIUSATO', 9321483));   // IMO di un'altra voce: trovata per IMO (Q1003), non quella dell'MMSI
  assert.equal((await s.getJson('/api/vessel?mmsi=319225400')).wikidata.q, 'Q1003');
});

test('nave non vista dall\'AIS ma presente in Wikidata: { mmsi, wikidata }; né l\'una né l\'altra: null', async () => {
  const s = await start({ WIKIDATA_FILE: withDate(new Date().toISOString()) });
  const r = await s.getJson('/api/vessel?mmsi=247123450');
  assert.equal(r.mmsi, 247123450);
  assert.equal(r.wikidata.q, 'Q1002');
  assert.equal(await s.getJson('/api/vessel?mmsi=211000000'), null);
});

test('/api/status: navi.wikidata ok e non vecchio; con 15 giorni stale ma i dati sono serviti', async () => {
  const s = await start({ WIKIDATA_FILE: withDate(new Date().toISOString()) });
  const st = (await s.getJson('/api/status')).navi;
  assert.equal(st.wikidata.state, 'ok');
  assert.equal(st.wikidata.ships, 5);
  assert.equal(st.wikidata.stale, false);
  assert.equal(st.opensanctions.state, 'spento');
  assert.ok(!JSON.stringify(st).includes(os.tmpdir()), 'nessun percorso nello stato');
  const old = await start({ WIKIDATA_FILE: withDate(new Date(Date.now() - 15 * 86400000).toISOString()) });
  const o = (await old.getJson('/api/status')).navi.wikidata;
  assert.equal(o.stale, true);
  assert.equal(o.ageDays, 15);
  await send(old, statik(319225400, 'KORU', 0));
  assert.equal((await old.getJson('/api/vessel?mmsi=319225400')).wikidata.q, 'Q1001');
});

test('file assente o non valido: il server parte, stato assente / non valido, nessuna chiave wikidata', async () => {
  const s = await start({ WIKIDATA_FILE: path.join(os.tmpdir(), 'non-esiste-wd.json') });
  assert.equal((await s.getJson('/api/status')).navi.wikidata.state, 'assente');
  await send(s, statik(319225400, 'KORU', 0));
  assert.equal('wikidata' in await s.getJson('/api/vessel?mmsi=319225400'), false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idsrv-'));
  fs.writeFileSync(path.join(dir, 'x.json'), '{rotto');
  const bad = await start({ WIKIDATA_FILE: path.join(dir, 'x.json') });
  const st = (await bad.getJson('/api/status')).navi.wikidata;
  assert.equal(st.state, 'non valido');
  assert.ok(!JSON.stringify(st).includes(dir));
  assert.ok(!bad.log().includes(dir), 'nessun percorso nel log');
});

test('con WIKIDATA_FILE vuoto è spento', async () => {
  const s = await start({});
  assert.equal((await s.getJson('/api/status')).navi.wikidata.state, 'spento');
});
