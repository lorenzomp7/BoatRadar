// Staffetta di aisstream fra server principale (VM) e riserva (Render) con una sola chiave (standby.js e server.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { Standby, STANDBY_DEFAULTS } = require('../standby');
const { startServer, waitFor } = require('./helpers');

test('Standby: prende la chiave dopo downMs di errori di fila e la lascia dopo upMs di risposte di fila', () => {
  const s = new Standby({ downMs: 1000, upMs: 500 });
  assert.equal(s.active, false);
  assert.equal(s.check(true, 0), null, 'principale su: niente');
  assert.equal(s.check(false, 100), null, 'primo errore');
  assert.equal(s.check(false, 900), null, 'giù da 800 ms');
  assert.equal(s.check(true, 950), null, 'una risposta azzera il conto');
  assert.equal(s.check(false, 1000), null);
  assert.equal(s.check(false, 1999), null);
  assert.equal(s.check(false, 2000), 'take', 'giù da 1000 ms di fila');
  assert.equal(s.active, true);
  assert.equal(s.check(false, 3000), null, 'già presa');
  assert.equal(s.check(true, 3100), null, 'prima risposta');
  assert.equal(s.check(false, 3200), null, 'un errore azzera il conto delle risposte');
  assert.equal(s.check(true, 3300), null);
  assert.equal(s.check(true, 3799), null);
  assert.equal(s.check(true, 3800), 'release', 'su da 500 ms di fila');
  assert.equal(s.active, false);
  const st = s.stats();
  assert.equal(st.takes, 1);
  assert.equal(st.releases, 1);
  assert.equal(st.checks, 13);
});

test('Standby: valori non validi → default, ora non finita ignorata', () => {
  const s = new Standby({ downMs: 'x', upMs: -1, checkMs: '' });
  assert.equal(s.o.downMs, STANDBY_DEFAULTS.downMs);
  assert.equal(s.o.upMs, STANDBY_DEFAULTS.upMs);
  assert.equal(s.o.checkMs, STANDBY_DEFAULTS.checkMs);
  assert.equal(s.check(false, NaN), null);
  assert.equal(s.checks, 0);
});

// finto server principale: /api/status risponde con il codice di `state.code` (0 = connessione chiusa)
function fakePrimary() {
  const state = { code: 200, hits: 0 };
  const srv = http.createServer((req, res) => {
    state.hits++;
    if (state.code === 0) return req.socket.destroy();
    res.writeHead(state.code, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({ state, srv,
    url: `http://127.0.0.1:${srv.address().port}/api/status`, close: () => new Promise(r => srv.close(r)) })));
}

test('server di riserva: niente aisstream col principale su, si collega quando è giù e lascia quando torna', async () => {
  const primary = await fakePrimary();
  const s = await startServer({ AISSTREAM_STANDBY_URL: primary.url, STANDBY_CHECK_MS: '100', STANDBY_DOWN_MS: '400',
    STANDBY_UP_MS: '400', STANDBY_TIMEOUT_MS: '500' }, {}, { subscribe: false });
  let conns = 0;
  s.fakeAis.on('connection', ws => { conns++; ws.on('close', () => { conns--; }); });
  try {
    await waitFor(() => primary.state.hits >= 5, 'controlli del principale');
    assert.equal(s.fakeAis.clients.size, 0, 'col principale su la riserva non si collega');
    let st = await s.getJson('/api/status');
    assert.equal(st.standby.active, false);
    assert.equal(st.hasKey, true);
    assert.deepEqual(st.health.alerts, [], 'nessun avviso di aisstream in attesa');

    primary.state.code = 0;   // principale giù
    await waitFor(() => s.fakeAis.clients.size === 1, 'collegamento della riserva ad aisstream', 5000);
    st = await s.getJson('/api/status');
    assert.equal(st.standby.active, true);
    assert.equal(st.standby.takes, 1);
    assert.match(s.log(), /staffetta: il server principale non risponde/);

    primary.state.code = 200;   // principale di nuovo su
    await waitFor(() => s.fakeAis.clients.size === 0, 'chiave lasciata', 5000);
    await new Promise(r => setTimeout(r, 600));
    assert.equal(s.fakeAis.clients.size, 0, 'nessuna riconnessione dopo averla lasciata');
    st = await s.getJson('/api/status');
    assert.equal(st.standby.active, false);
    assert.equal(st.standby.releases, 1);
    assert.equal(st.error, null);
    assert.match(s.log(), /lascio la chiave di aisstream/);
  } finally {
    await s.stop();
    await primary.close();
  }
});

test('senza AISSTREAM_STANDBY_URL il server si collega subito e standby è null', async () => {
  const s = await startServer();
  try {
    assert.equal((await s.getJson('/api/status')).standby, null);
  } finally { await s.stop(); }
});

test('standby.js è nell\'immagine Docker, nei paths dei workflow, nel buildFilter di Render e controllato da node --check', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('Dockerfile'), /^COPY [^\n]*\bstandby\.js\b/m);
  for (const f of ['.github/workflows/deploy-backend.yml', '.github/workflows/browser.yml', 'render.yaml']) {
    assert.match(read(f), /\bstandby\.js\b/, f);
  }
  assert.match(read('.github/workflows/test.yml'), /node --check standby\.js/);
});
