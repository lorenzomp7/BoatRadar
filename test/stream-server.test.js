// Gruppo 5, lotto A, punto 54: diretta /api/stream (Server-Sent Events) sul vero server.js contro un finto aisstream.
// STREAM_PUSH_MS=200 e STREAM_PING_MS=500 solo qui. Il client SSE legge la risposta gzip a pezzi (gunzip a stream).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { startServer, waitFor } = require('./helpers');
const AL = require('../public/ais-logic');

let srv;
before(async () => { srv = await startServer({ STREAM_PUSH_MS: '200', STREAM_PING_MS: '500', LOCATIONS_CACHE_MS: '0' }); });
after(async () => { await srv?.stop(); });

const GZ = { 'Accept-Encoding': 'gzip' };
const BOX = '9.9,43.9,10.1,44.1';
const pos = (mmsi, lat, lon, sog = 8) => ({ MessageType: 'PositionReport', MetaData: { MMSI: mmsi, ShipName: 'DIRETTA ' + mmsi },
  Message: { PositionReport: { Latitude: lat, Longitude: lon, Sog: sog, Cog: 90, NavigationalStatus: 0 } } });
async function sendAll(s, msgs) {
  const start = (await s.getJson('/api/status')).messages;
  for (const m of msgs) s.socket.send(JSON.stringify(m));
  await waitFor(async () => (await s.getJson('/api/status')).messages >= start + msgs.length, 'messaggi elaborati');
}
const body = res => JSON.parse((res.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(res.body) : res.body).toString('utf8'));
const view = async (s, box = BOX, extra = '') => body(await s.get(`/api/locations?bbox=${box}&fmt=2${extra}`, GZ));

// Client SSE: eventi { event, id, data } letti man mano (gzip decodificato a pezzi); close() chiude dal client
function sse(s, path, headers = GZ) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: s.port, path, headers, agent: false }, res => {
      const out = { status: res.statusCode, headers: res.headers, events: [], text: '', chunks: 0, close: () => req.destroy() };
      const src = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
      let buf = '';
      src.on('data', d => {
        out.chunks++;
        buf += d.toString('utf8'); out.text += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = {};
          for (const line of block.split('\n')) { const k = line.slice(0, line.indexOf(':')), v = line.slice(line.indexOf(':') + 2); ev[k] = v; }
          if (ev.data) ev.data = JSON.parse(ev.data);
          out.events.push(ev);
        }
      });
      src.on('error', () => {});
      resolve(out);
    });
    req.on('error', reject);
  });
}
const streamUrl = (v, box = BOX, extra = '') => `/api/stream?bbox=${box}&fmt=2${extra}&since=${v.time}&boot=${v.boot}`;

test('punto 54: lo stato della vista dice stream: true; un client SSE riceve una nave nuova entro 5 s (caso del Piano)', async () => {
  // 247540005 sul bordo est del riquadro arrotondato (roundBox: 10,125), così può uscirne con un salto possibile (~800 m)
  await sendAll(srv, [pos(247540001, 44.0, 10.0), pos(247540005, 44.0, 10.12)]);
  const v = await view(srv);
  assert.equal(v.status.stream, true);
  const c = await sse(srv, streamUrl(v));
  try {
    assert.equal(c.status, 200);
    assert.match(c.headers['content-type'], /^text\/event-stream/);
    assert.equal(c.headers['cache-control'], 'no-store, no-transform');
    assert.equal(c.headers['x-accel-buffering'], 'no');
    assert.equal(c.headers['content-encoding'], 'gzip');
    assert.equal(c.headers['access-control-allow-origin'], '*');
    await waitFor(() => c.events.length >= 1, 'primo evento');
    assert.equal(c.events[0].retry, '60000', 'retry: 60000 prima del primo evento');
    const first = c.events.find(e => e.event === 'delta');
    assert.equal(first.data.full, false);
    assert.equal(first.data.since, v.time);
    assert.equal(first.id, String(first.data.time));
    const t0 = Date.now();
    await sendAll(srv, [pos(247540002, 44.01, 10.01)]);
    await waitFor(() => c.events.some(e => e.event === 'delta' && e.data.rows.some(r => r[0] === 247540002)), 'la nave nuova nella diretta', 5000);
    assert.ok(Date.now() - t0 < 5000);
    const ev = c.events.find(e => e.event === 'delta' && e.data.rows.some(r => r[0] === 247540002));
    const d = AL.decodeLocations(ev.data);
    assert.deepEqual(d.features.find(f => f.mmsi === 247540002).geometry.coordinates, [10.01, 44.01]);
    assert.ok(c.chunks >= 2, 'gzip decodificato a pezzi, evento per evento');
    // nave uscita dal riquadro → removed
    await sendAll(srv, [pos(247540005, 44.0, 10.13)]);
    await waitFor(() => c.events.some(e => e.event === 'delta' && (e.data.removed || []).includes(247540005)), 'nave tolta', 5000);
    // senza cambi: ping con time e status
    await waitFor(() => c.events.some(e => e.event === 'ping'), 'ping', 3000);
    const ping = c.events.find(e => e.event === 'ping');
    assert.ok(Number.isFinite(ping.data.time));
    assert.equal(ping.data.status.stream, true);
    const st = (await srv.getJson('/api/status')).stream;
    assert.equal(st.conns, 1);
    assert.equal(st.groups, 1);
    assert.ok(st.pushes >= 1 && st.events >= 2 && st.bytes > 0 && st.wireBytes > 0);
    assert.equal(st.max, 200);
  } finally { c.close(); }
  await waitFor(async () => (await srv.getJson('/api/status')).stream.conns === 0, 'connessione chiusa dal client tolta');
  assert.equal((await srv.getJson('/api/status')).stream.groups, 0);
});

test('punto 54: senza gzip il testo è leggibile così com\'è', async () => {
  const v = await view(srv);
  const c = await sse(srv, streamUrl(v), {});
  try {
    assert.equal(c.headers['content-encoding'], undefined);
    await waitFor(() => c.events.some(e => e.event === 'delta'), 'primo delta');
    assert.match(c.text, /^retry: 60000\n\nevent: delta\nid: \d+\ndata: \{/);
  } finally { c.close(); }
});

test('punto 54: since vecchio, altro boot, include, fmt mancante → 409; vista campionata → 409 «campione»', async () => {
  const v = await view(srv);
  const st = async p => (await srv.get(p, GZ)).status;
  assert.equal(await st(`/api/stream?bbox=${BOX}&fmt=2&since=${v.time - 11 * 60000}&boot=${v.boot}`), 409);
  assert.equal(await st(`/api/stream?bbox=${BOX}&fmt=2&since=${v.time}&boot=altro`), 409);
  assert.equal(await st(`/api/stream?bbox=${BOX}&fmt=2&since=${v.time}`), 409);
  assert.equal(await st(`/api/stream?bbox=${BOX}&since=${v.time}&boot=${v.boot}`), 409);
  assert.equal(await st(`/api/stream?include=247540001&fmt=2&since=${v.time}&boot=${v.boot}`), 409);
  await sendAll(srv, [pos(247540003, 44.02, 10.02), pos(247540004, 44.03, 10.03)]);
  const res = await srv.get(`/api/stream?bbox=${BOX}&fmt=2&limit=1&since=${v.time}&boot=${v.boot}`, GZ);
  assert.equal(res.status, 409);
  assert.deepEqual(body(res), { error: 'campione' });
  assert.equal(res.headers['access-control-allow-origin'], '*', 'errori in JSON con CORS');
  const r = (await srv.getJson('/api/status')).stream.rejected;
  assert.ok(r.invalid >= 5 && r.sampled >= 1);
});

test('punto 54: STREAM_MAX=1 → la seconda 503 con Retry-After 60; STREAM_MAX=0 → 503 e status.stream falso', async () => {
  const one = await startServer({ STREAM_MAX: '1', STREAM_PUSH_MS: '200' });
  try {
    const v = await view(one);
    const a = await sse(one, streamUrl(v));
    try {
      assert.equal(a.status, 200);
      const b = await one.get(streamUrl(v), GZ);
      assert.equal(b.status, 503);
      assert.equal(b.headers['retry-after'], '60');
      assert.equal((await one.getJson('/api/status')).stream.rejected.full, 1);
    } finally { a.close(); }
  } finally { await one.stop(); }
  // STREAM_GROUPS_MAX=1: una seconda vista diversa → 503, la stessa vista sì
  const g = await startServer({ STREAM_GROUPS_MAX: '1', STREAM_PUSH_MS: '200' });
  try {
    const v = await view(g), w = await view(g, '20,40,20.2,40.2');
    const a = await sse(g, streamUrl(v)), b = await sse(g, streamUrl(v));
    try {
      assert.equal(a.status, 200); assert.equal(b.status, 200);
      const c = await g.get(streamUrl(w, '20,40,20.2,40.2'), GZ);
      assert.equal(c.status, 503);
      assert.equal(c.headers['retry-after'], '60');
      assert.equal((await g.getJson('/api/status')).stream.maxGroups, 1);
    } finally { a.close(); b.close(); }
  } finally { await g.stop(); }
  const off = await startServer({ STREAM_MAX: '0' });
  try {
    const v = await view(off);
    assert.equal(v.status.stream, false);
    const r = await off.get(streamUrl(v), GZ);
    assert.equal(r.status, 503);
    assert.deepEqual(body(r), { error: 'diretta spenta' });
  } finally { await off.stop(); }
});

test('punto 54: due client della stessa vista → un gruppo; la vista che diventa campione → event sampled e chiusura', async () => {
  const s = await startServer({ STREAM_PUSH_MS: '200', LOCATIONS_CACHE_MS: '0' });
  try {
    await sendAll(s, [pos(247540010, 44.0, 10.0)]);
    const v = await view(s, BOX, '&limit=2');
    const a = await sse(s, streamUrl(v, BOX, '&limit=2')), b = await sse(s, streamUrl(v, BOX, '&limit=2'));
    try {
      await waitFor(async () => (await s.getJson('/api/status')).stream.conns === 2, 'due connessioni');
      assert.equal((await s.getJson('/api/status')).stream.groups, 1);
      await sendAll(s, [pos(247540011, 44.01, 10.01), pos(247540012, 44.02, 10.02)]);
      await waitFor(() => a.events.some(e => e.event === 'sampled') && b.events.some(e => e.event === 'sampled'), 'sampled', 5000);
      await waitFor(async () => (await s.getJson('/api/status')).stream.conns === 0, 'chiuse');
      assert.equal((await s.getJson('/api/status')).stream.closed.sampled, 2);
    } finally { a.close(); b.close(); }
  } finally { await s.stop(); }
});

test('revisione 3: un client che non legge più (socket in pausa) con delta grandi → chiuso come lento, memoria e socket liberati', async () => {
  const s = await startServer({ STREAM_PUSH_MS: '100', STREAM_SLOW_BYTES: '20000', LOCATIONS_CACHE_MS: '0' });
  const N = 1500;
  const ships = Array.from({ length: N }, (_, i) => [247600000 + i, 40 + (i % 50) * 0.01, 10 + Math.floor(i / 50) * 0.01]);
  const round = k => ships.map(([m, lat, lon]) => JSON.stringify({ MessageType: 'PositionReport', MetaData: { MMSI: m, ShipName: 'LENTA NUMERO ' + m },
    Message: { PositionReport: { Latitude: lat, Longitude: lon + k * 0.00001, Sog: 5 + (k % 7), Cog: (k * 13) % 360, NavigationalStatus: 0 } } }));
  try {
    for (const t of round(0)) s.socket.send(t);
    await waitFor(async () => (await s.getJson('/api/status')).vessels >= N, 'navi', 15000);
    const v = await view(s, '9.9,39.9,10.5,40.6');
    // senza gzip (testo più lungo) e con il socket in pausa: nessuna lettura dopo le intestazioni
    const sock = await new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port: s.port, agent: false, path: streamUrl(v, '9.9,39.9,10.5,40.6') }, res => {
        res.socket.pause(); res.pause(); resolve(res.socket);
      });
      req.on('error', reject);
    });
    let k = 1;
    await waitFor(async () => {
      for (const t of round(k++)) s.socket.send(t);
      return (await s.getJson('/api/status')).stream.closed.slow >= 1;
    }, 'chiusa come lenta', 40000);
    const st = (await s.getJson('/api/status')).stream;
    assert.equal(st.conns, 0);
    assert.equal(st.groups, 0);
    await waitFor(() => sock.destroyed || sock.readableEnded || sock.closed, 'socket del client chiuso dal server', 5000).catch(() => {});
    sock.destroy();
  } finally { await s.stop(); }
});
