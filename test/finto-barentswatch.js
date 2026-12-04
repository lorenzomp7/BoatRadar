// Finto BarentsWatch locale per i test e le misure (gruppo 6, lotto C): server dei token (POST /connect/token, controlla i
// campi del form) e API live (GET /v1/combined che non finisce mai, GET /v1/latest/combined) sullo stesso indirizzo. Non è
// un file di test: npm test esegue solo *.test.js. Nessuna rete esterna.
const http = require('node:http');

const ID = 'id-di-prova', SECRET = 'segreto-di-prova-123';

// opzioni: expiresIn (s, durata dei token), clientId, clientSecret, latest (array della semina), reject401 (n token rifiutati
// dal flusso con 401, dal primo), sse (righe «data:» col flusso); tokenReply(n) / streamReply(n) → null (risposta normale)
// o { status, headers } per la n-esima richiesta (da 1); tokenDelayMs = attesa prima di rispondere ai token
async function fakeBarentsWatch({ expiresIn = 3600, clientId = ID, clientSecret = SECRET, latest = [], reject401 = 0,
  sse = false, tokenReply = () => null, streamReply = () => null, tokenDelayMs = 0 } = {}) {
  const st = { tokens: [], tokenRequests: [], streamRequests: [], latestRequests: [], streams: new Set(), latest,
    forms: [], rejected: new Set() };
  let n = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname === '/connect/token') {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', async () => {
        const f = new URLSearchParams(body);
        st.forms.push(Object.fromEntries(f));
        st.tokenRequests.push({ at: Date.now(), type: req.headers['content-type'], ua: req.headers['user-agent'] });
        if (tokenDelayMs) await new Promise(r => setTimeout(r, tokenDelayMs));
        const forced = tokenReply(st.tokenRequests.length);
        if (forced) { res.writeHead(forced.status, forced.headers || {}); res.end(); return; }
        const ok = f.get('client_id') === clientId && f.get('client_secret') === clientSecret && f.get('scope') === 'ais'
          && f.get('grant_type') === 'client_credentials';
        if (!ok) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"error":"invalid_client"}'); return; }
        const token = `tok-${++n}-${Math.random().toString(36).slice(2, 10)}`;
        st.tokens.push(token);
        if (st.tokens.length <= reject401) st.rejected.add(token);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: token, expires_in: expiresIn, token_type: 'Bearer', scope: 'ais' }));
      });
      return;
    }
    const auth = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
    const token = auth ? auth[1] : null;
    const valid = token && st.tokens.includes(token) && !st.rejected.has(token);
    if (req.method === 'GET' && url.pathname === '/v1/latest/combined') {
      st.latestRequests.push({ at: Date.now(), token, ua: req.headers['user-agent'], query: url.search });
      if (!valid) { res.writeHead(401); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(st.latest));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/v1/combined') {
      st.streamRequests.push({ at: Date.now(), token, ua: req.headers['user-agent'], query: url.search });
      const forced = streamReply(st.streamRequests.length);
      if (forced) { res.writeHead(forced.status, forced.headers || {}); res.end(); return; }
      if (!valid) { res.writeHead(401); res.end(); return; }
      res.writeHead(200, { 'Content-Type': sse ? 'text/event-stream' : 'application/json' });
      res.flushHeaders();
      st.streams.add(res);
      req.on('close', () => st.streams.delete(res));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  // un oggetto (o un testo già pronto) a tutti i flussi aperti
  const send = rec => {
    const line = typeof rec === 'string' || Buffer.isBuffer(rec) ? rec : (sse ? 'data: ' : '') + JSON.stringify(rec) + (sse ? '\n\n' : '\n');
    for (const r of st.streams) r.write(line);
  };
  const endStreams = () => { for (const r of st.streams) r.end(); st.streams.clear(); };
  const close = () => new Promise(r => { for (const s of st.streams) s.destroy(); server.closeAllConnections?.(); server.close(() => r()); });
  return { url, tokenUrl: `${url}/connect/token`, st, send, endStreams, close, env: {
    BARENTSWATCH_CLIENT_ID: clientId, BARENTSWATCH_CLIENT_SECRET: clientSecret,
    BARENTSWATCH_TOKEN_URL: `${url}/connect/token`, BARENTSWATCH_URL: url } };
}

// Un oggetto del flusso «Full» come negli esempi della documentazione (msgtime ISO con l'offset, eta «MMDDHHmm», draught in
// decimi di metro)
const record = (mmsi, { at = Date.now(), lat = 69.65, lon = 18.95, ...extra } = {}) => ({
  courseOverGround: 182.3, latitude: lat, longitude: lon, name: 'NORDLYS PROVA', rateOfTurn: 0, shipType: 60,
  speedOverGround: 14.2, trueHeading: 181, navigationalStatus: 0, mmsi, msgtime: new Date(at).toISOString().replace('Z', '+00:00'),
  callSign: 'LHCW', destination: 'TROMSO', eta: '12051430', imoNumber: 9247728, dimensionA: 100, dimensionB: 21,
  dimensionC: 10, dimensionD: 11, draught: 57, shipLength: 121, shipWidth: 21, reportClass: 'A', ...extra,
});

module.exports = { fakeBarentsWatch, record, ID, SECRET };
