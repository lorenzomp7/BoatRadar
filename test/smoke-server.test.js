// Punti 13, 42 (commit C): tools/smoke-server.js realistico. A ogni ripetizione le navi con SOG e COG valide si
// spostano coerenti con velocità e rotta (moved), così la verifica nel browser vede fix veri in successione; le altre
// (ferme, velocità o rotta non disponibili, messaggi statici) restano identiche. Il server non le scarta (punto 1).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { judge } = require('../position-check');
const { moved } = require('../tools/smoke-server');
const { messaggi } = require('./fixtures/aisstream-esempio.json');

const pos = m => Object.values(m.Message)[0];
const byMmsi = (mmsi, type) => messaggi.find(m => m.MetaData.MMSI === mmsi && Object.keys(m.Message)[0] === type);

test('smoke-server: in 20 s LAGUNA PRIMA (11,2 kn, rotta 87,5°) avanza di 115 m lungo la rotta', () => {
  const m = byMmsi(247123450, 'PositionReport'), copy = JSON.stringify(m);
  const out = moved(m, 20000), a = pos(m), b = pos(out);
  const exp = AL.rhumbDestination(a.Latitude, a.Longitude, 87.5, 11.2 * AL.KN * 20);
  assert.ok(Math.abs(b.Latitude - exp.lat) < 1e-12 && Math.abs(b.Longitude - exp.lon) < 1e-12);
  const d = AL.approach({ lat: a.Latitude, lon: a.Longitude }, { lat: b.Latitude, lon: b.Longitude, cog: 87.5 }, { dtMs: 1, blendMs: 0 });
  assert.equal(d.lat, b.Latitude, 'avanti lungo la rotta');
  assert.equal(JSON.stringify(m), copy, 'il messaggio originale non cambia');
  assert.equal(b.Sog, 11.2); assert.equal(b.Cog, 87.5);
  const prev = { lat: a.Latitude, lon: a.Longitude, sog: a.Sog, ts: 0 }, next = { lat: b.Latitude, lon: b.Longitude, sog: b.Sog, ts: 20000 };
  assert.equal(judge(prev, next), 'ok', 'il controllo delle posizioni del server lo accetta');
});

test('smoke-server: navi ferme, senza velocità o rotta e messaggi statici restano uguali; a 0 ms niente cambia', () => {
  for (const [mmsi, type] of [[538001234, 'PositionReport'], [636091111, 'PositionReport'], [636092222, 'PositionReport'],
    [247555001, 'PositionReport'], [247123450, 'ShipStaticData']]) {
    const m = byMmsi(mmsi, type);
    assert.equal(moved(m, 60000), m, `${mmsi} ${type}`);
  }
  const m = byMmsi(247123450, 'PositionReport');
  assert.equal(moved(m, 0), m);
  // classe B in moto: si sposta anche lei
  assert.notEqual(pos(moved(byMmsi(247987650, 'StandardClassBPositionReport'), 20000)).Latitude, pos(byMmsi(247987650, 'StandardClassBPositionReport')).Latitude);
});

test('smoke-server --storico (lotto A, media-3): SPARITA cargo in moto vicino a Venezia, limiti corti per scia e fantasmi', () => {
  const { storicoMessages, SPARITA, STORICO_ENV } = require('../tools/smoke-server');
  assert.equal(SPARITA, 247000999);
  const [p, s] = storicoMessages(), r = pos(p);
  assert.equal(p.MetaData.MMSI, SPARITA);
  assert.ok(r.Sog > 0.5 && r.Cog >= 0 && r.Cog < 360, 'in moto');
  assert.ok(Math.abs(r.Latitude - 45.43) < 0.2 && Math.abs(r.Longitude - 12.33) < 0.2, 'vicino a Venezia');
  assert.equal(pos(s).Type, 70, 'cargo');
  assert.deepEqual({ ...STORICO_ENV }, { STALE_MOVING_MS: '20000', POSITIONS_CLEANUP_MS: '2000', TRACK_MOVING_MS: '5000', TRACK_MIN_GAP_MS: '2000' });
  assert.ok(!messaggi.some(m => m.MetaData.MMSI === SPARITA), 'non è nella fixture: arriva una volta sola');
});

test('smoke-server --oltre (lotto A, media-4): messaggi di aisstream-oltre.json, l\'aereo SAR avanza lungo la rotta', () => {
  const { oltreMessages } = require('../tools/smoke-server');
  const base = oltreMessages(0), later = oltreMessages(60000);
  assert.equal(base.length, later.length);
  const air = l => l.find(m => m.Message.StandardSearchAndRescueAircraftReport).Message.StandardSearchAndRescueAircraftReport;
  const a = air(base), b = air(later);
  const exp = AL.rhumbDestination(a.Latitude, a.Longitude, a.Cog, a.Sog * AL.KN * 60);
  assert.ok(Math.abs(b.Latitude - exp.lat) < 1e-12 && Math.abs(b.Longitude - exp.lon) < 1e-12);
  assert.ok(b.Latitude > a.Latitude && b.Longitude > a.Longitude, 'rotta 45°: verso nord-est');
  // gli altri messaggi (AtoN, stazione base, radiofari, testo) restano identici
  for (let i = 0; i < base.length; i++) if (!base[i].Message.StandardSearchAndRescueAircraftReport) assert.deepEqual(later[i], base[i]);
  const sart = base.find(m => m.MetaData.MMSI === 970247001).Message.PositionReport;
  assert.deepEqual([sart.Latitude, sart.Longitude, sart.NavigationalStatus], [45.425, 12.35, 14], 'SART attivo vicino a Venezia');
});

test('smoke-server --openwaters (Piano 88.4): finto Open Waters, scia di 6 punti di VELA BLU, il resto 404', () => {
  const { openWatersReply, OW_TRACK_MMSI } = require('../tools/smoke-server');
  const { toTrackRows } = require('../sources/openwaters');
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(OW_TRACK_MMSI, 247987650);
  assert.ok(byMmsi(OW_TRACK_MMSI, 'StandardClassBPositionReport'), 'VELA BLU è nella fixture');
  const r = openWatersReply('/v1/vessels/247987650/track?from=2026-12-10T00:00:00Z&interval=300&limit=200', now);
  assert.equal(r.status, 200);
  const t = toTrackRows(JSON.parse(r.body), now);
  assert.equal(t.rows.length, 6);
  assert.equal(t.rows[0][0], now - 6 * 3600e3);
  assert.equal(t.rows[5][0], now - 3600e3);
  assert.match(t.credits[0], /^Open Waters AIS/);
  assert.equal(openWatersReply('/v1/vessels/247123450/track', now).status, 404, 'LAGUNA PRIMA: nessuna scia');
  assert.equal(JSON.parse(openWatersReply('/v1/vessels?bbox=40,0,50,10', now).body).features.length, 0);
});

test('smoke-server --porto (punti 38, 70 e 98): archivio di prova con la sosta di GEMELLA, la partenza di VELA BLU e una rada con ANCORATA; ARRIVO verso GENOVA', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { portoSeed, portoMessages, PORTO } = require('../tools/smoke-server');
  const { openArchive } = require('../archive');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boatradar-smoke-test-'));
  try {
    const now = Date.UTC(2026, 11, 12, 12);
    const { file, zone } = portoSeed(path.join(dir, 'a.sqlite'), now);
    const ar = openArchive(file);
    assert.equal(ar.ok, true);
    const live = mmsi => ({ lat: mmsi === PORTO.gemella ? 44.42 : PORTO.rada.lat, lon: mmsi === PORTO.gemella ? 8.9 : PORTO.rada.lon, live: true });
    const g = ar.porto('ITGOA', now, { posOf: live });
    assert.deepEqual(g.inPort.map(x => x[0]), [PORTO.gemella]);
    assert.deepEqual(g.departed.map(x => x[0]), [PORTO.velaBlu]);
    await ar.zones(now);
    assert.equal(ar.rade(null, now)[0][0], zone);
    assert.deepEqual(ar.porto(zone, now, { posOf: live }).inPort.map(x => x[0]), [PORTO.ancorata]);
    ar.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const m = portoMessages(Date.UTC(2026, 11, 12, 12));
  assert.deepEqual(m.map(x => x.MetaData.MMSI), [PORTO.ancorata, PORTO.arrivo, PORTO.arrivo]);
  assert.deepEqual(m[2].Message.ShipStaticData.Eta, { Month: 12, Day: 13, Hour: 12, Minute: 0 });
  assert.equal(m[2].Message.ShipStaticData.Destination, 'GENOVA');
});
