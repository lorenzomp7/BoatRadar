// Gruppo 5, lotto A, punto 34: salute del flusso sul vero server.js contro un finto aisstream (health in /api/status,
// avvisi e righe «salute:» nel log). HEALTH_SILENT_MS, HEALTH_CHECK_MS e HEALTH_UNIQUE_MS corti solo qui.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, waitFor } = require('./helpers');

let srv;
after(async () => { await srv?.stop(); });

const pos = (mmsi, lat, lon) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: 8, Cog: 90, NavigationalStatus: 0 } } });

test('punto 34: messaggi al minuto, navi uniche, scarti, riconnessioni e avviso «silent» con la riga nel log', async () => {
  srv = await startServer({ HEALTH_SILENT_MS: '400', HEALTH_CHECK_MS: '100', HEALTH_UNIQUE_MS: '0' });
  const h0 = (await srv.getJson('/api/status')).health;
  assert.ok(h0 && Array.isArray(h0.minutes) && h0.minutes.length === 60 && h0.hours.length === 24, 'health in /api/status');
  for (let i = 0; i < 25; i++) srv.socket.send(JSON.stringify(pos(247000100 + i, 44 + i * 0.01, 9 + i * 0.01)));
  // 3 posizioni non valide (latitudine 91 = n.d.)
  for (let i = 0; i < 3; i++) srv.socket.send(JSON.stringify(pos(247000200 + i, 91, 9)));
  await waitFor(async () => (await srv.getJson('/api/status')).messages >= 28, '28 messaggi');
  const h = (await srv.getJson('/api/status')).health;
  // i messaggi del test cadono nel minuto in corso o, a cavallo, nell'ultimo completo
  assert.equal(h.thisMin + h.lastMin, 28);
  assert.equal(h.unique24h, 25, 'navi diverse con una posizione nelle ultime 24 h');
  assert.equal(h.unique24hPartial, false);
  assert.equal(h.rejectRate1h, Math.round(3 / 28 * 1e4) / 1e4);
  assert.equal(h.reconnects1h, 0);
  assert.ok(h.availability24h > 0 && h.availability24h <= 1, 'frazione del tempo connesso dall\'avvio');

  // il finto aisstream chiude: riconnessione contata; poi nessun messaggio per più di 400 ms → «silent» e la riga nel log
  srv.socket.close();
  await waitFor(async () => (await srv.getJson('/api/status')).health.reconnects1h === 1, 'riconnessione contata', 8000);
  await waitFor(async () => (await srv.getJson('/api/status')).connected, 'di nuovo connesso', 8000);
  await waitFor(async () => (await srv.getJson('/api/status')).health.alerts.some(a => a.code === 'silent'), 'avviso silent', 5000);
  const a = (await srv.getJson('/api/status')).health.alerts.find(x => x.code === 'silent');
  assert.match(a.text, /^Nessun messaggio da aisstream da \d+ min$/);
  assert.ok(Number.isFinite(a.since));
  await waitFor(() => /salute: inizia silent/.test(srv.log()), 'riga «salute: inizia silent» nel log', 3000);
  assert.doesNotMatch(srv.log(), /chiave-di-test/, 'mai la chiave nel log');
});
