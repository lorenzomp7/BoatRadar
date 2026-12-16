// Piano 107: tools/wikidata-navi.js contro un finto SPARQL e un finto Commons locali (nessuna rete esterna).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const W = require('../tools/wikidata-navi');
const VI = require('../vesselinfo');

const ROOT = path.join(__dirname, '..');
const fx = n => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wd-'));

// finto SPARQL (+ Commons sulla stessa porta, percorso /commons). opts: { rate429: 1 (risposte 429 iniziali), slowFirst: true
// (la prima richiesta di un lotto grande non risponde), calls }
async function fake(opts = {}) {
  const calls = [];
  let n429 = opts.rate429 || 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      calls.push({ url: req.url, method: req.method, headers: req.headers, body });
      if (req.url.startsWith('/commons')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(fx('commons-meta.json')));
      }
      if (n429 > 0) { n429--; res.writeHead(429, { 'Retry-After': '1' }); return res.end('troppe richieste'); }
      const q = new URLSearchParams(body).get('query') || '';
      const limit = Number(/LIMIT (\d+)/.exec(q)?.[1]), offset = Number(/OFFSET (\d+)/.exec(q)?.[1]);
      if (opts.timeoutAbove && limit > opts.timeoutAbove) return;   // nessuna risposta: scade
      const all = [...fx('wikidata-sparql-1.json').results.bindings, ...fx('wikidata-sparql-2.json').results.bindings];
      const items = [...new Set(all.map(b => b.item.value))].slice(offset, offset + limit);
      res.writeHead(200, { 'Content-Type': 'application/sparql-results+json' });
      res.end(JSON.stringify({ head: { vars: [] }, results: { bindings: all.filter(b => items.includes(b.item.value)) } }));
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, calls, close: () => { server.closeAllConnections(); server.close(); } };
}

const qOf = c => new URLSearchParams(c.body).get('query') || '';

function run(args, env = {}) {
  const e = { ...process.env, ...env };
  for (const k of Object.keys(e)) if (/^(https?|no|all)_proxy$|^NODE_USE_ENV_PROXY$/i.test(k)) delete e[k];
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(ROOT, 'tools/wikidata-navi.js'), ...args], { env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}
const args = (srv, out, more = []) => ['--endpoint', srv.base + '/sparql', '--commons', srv.base + '/commons', '--out', out, '--lotto', '3', '--pausa', '0',
  '--min-mmsi', '1', '--ora', '2026-12-14T03:00:00.000Z', ...more];

test('aggregate: proprietari attuali, rango, P582, MMSI e IMO', () => {
  const bindings = [...fx('wikidata-sparql-1.json').results.bindings, ...fx('wikidata-sparql-2.json').results.bindings];
  const items = W.aggregate(bindings);
  const byQ = new Map(items.map(i => [i.q, i]));
  assert.deepEqual(byQ.get(1001).owners, [{ q: 14684, name: 'Jeff Bezos' }]);
  assert.equal(byQ.get(1001).year, 2023);
  assert.equal(byQ.get(1002).mmsi, 0, 'MMSI deprecato ignorato');
  assert.equal(byQ.get(1002).owners.length, 0, 'proprietario con P582 assente');
  assert.equal(byQ.has(1003), false, 'MMSI con P582 e IMO con checksum sbagliata: nessun identificativo, voce scartata');
  assert.deepEqual(byQ.get(1004).owners.map(o => o.q), [2222, 3333], 'due proprietari attuali (preferito e normale), il deprecato no');
  assert.equal(byQ.get(1001).mmsi, 0, 'MMSI su due voci: tolto');
  assert.equal(byQ.get(1005).mmsi, 0);
  assert.equal(byQ.get(1001).imo, 9074729);
});

test('encode: deterministico, una riga per voce, valido per il lettore del server', () => {
  const items = W.aggregate([...fx('wikidata-sparql-1.json').results.bindings, ...fx('wikidata-sparql-2.json').results.bindings]);
  const photos = new Map([['Koru 2023.jpg', { author: 'Mario Rossi', license: 'CC BY-SA 4.0' }]]);
  const a = W.encode(items, photos, '2026-12-14T03:00:00.000Z'), b = W.encode(items.slice().reverse(), photos, '2026-12-14T03:00:00.000Z');
  assert.equal(a, b);
  const lines = a.split('\n');
  assert.ok(lines.some(l => /^\[1001,/.test(l)));
  const dir = tmp(), f = path.join(dir, 'n.json');
  fs.writeFileSync(f, a);
  const idx = VI.loadWikidata(f);
  assert.equal(idx.state, 'ok');
  assert.equal(VI.identityOf(idx, 0, 9074729).owners[0].name, 'Jeff Bezos');
});

test('buildQuery: sottoquery a lotti con LIMIT e OFFSET, rango e P582, nessun wdt:P127', () => {
  const q = W.buildQuery(5000, 10000);
  assert.match(q, /LIMIT 5000 OFFSET 10000/);
  assert.match(q, /p:P127/); assert.match(q, /pq:P582/); assert.match(q, /wikibase:rank/);
  assert.doesNotMatch(q, /wdt:P127/);
});

test('esecuzione: due lotti con OFFSET, User-Agent della repo, POST con Accept, foto con autore ripulito e licenza', async () => {
  const srv = await fake(), dir = tmp(), out = path.join(dir, 'navi.json');
  try {
    const r = await run(args(srv, out));
    assert.equal(r.code, 0, r.out);
    const sparql = srv.calls.filter(c => c.url.startsWith('/sparql'));
    assert.equal(sparql.length, 2);
    assert.match(qOf(sparql[0]), /OFFSET 0/);
    assert.match(qOf(sparql[1]), /OFFSET 3/);
    for (const c of sparql) {
      assert.equal(c.method, 'POST');
      assert.match(c.headers['user-agent'], /^BoatRadar\/\S+ \(https:\/\/github\.com\/lorenzomp7\/BoatRadar\)$/);
      assert.match(c.headers.accept, /application\/sparql-results\+json/);
    }
    const idx = VI.loadWikidata(out);
    assert.equal(idx.state, 'ok');
    assert.equal(idx.generated, '2026-12-14T03:00:00.000Z');
    const koru = VI.identityOf(idx, 0, 9074729);
    assert.equal(koru.owners[0].name, 'Jeff Bezos');
    assert.deepEqual(koru.photo, { file: 'Koru 2023.jpg', author: 'Mario Rossi & figli', license: 'CC BY-SA 4.0' });
    assert.equal(VI.identityOf(idx, 247555002, 0).photo, undefined, 'foto senza licenza scartata');
    assert.equal(VI.identityOf(idx, 319225400, 0), null, 'MMSI su due voci tolto');
    const text = fs.readFileSync(out, 'utf8');
    assert.doesNotMatch(text, /<b>|<a /);
    // seconda esecuzione: stessi byte
    const out2 = path.join(dir, 'navi2.json');
    assert.equal((await run(args(srv, out2))).code, 0);
    assert.equal(fs.readFileSync(out2, 'utf8'), text);
  } finally { srv.close(); }
});

test('dati uguali (salvo generated): il file non viene riscritto, così il workflow non fa commit', async () => {
  const srv = await fake(), out = path.join(tmp(), 'navi.json');
  try {
    assert.equal((await run(args(srv, out))).code, 0);
    const first = fs.readFileSync(out, 'utf8');
    const again = args(srv, out).map(a => a === '2026-12-14T03:00:00.000Z' ? '2026-12-21T03:00:00.000Z' : a);
    const r = await run(again);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /invariati/);
    assert.equal(fs.readFileSync(out, 'utf8'), first);
  } finally { srv.close(); }
});

test('un 429 con Retry-After: si aspetta e si riprova', async () => {
  const srv = await fake({ rate429: 1 }), out = path.join(tmp(), 'navi.json');
  try {
    const t = Date.now();
    const r = await run(args(srv, out));
    assert.equal(r.code, 0, r.out);
    assert.ok(Date.now() - t >= 900, 'ha aspettato Retry-After');
    assert.equal(srv.calls.filter(c => c.url.startsWith('/sparql')).length, 3);
  } finally { srv.close(); }
});

test('un timeout dimezza il lotto', async () => {
  const srv = await fake({ timeoutAbove: 2 }), out = path.join(tmp(), 'navi.json');
  try {
    const r = await run(args(srv, out, ['--timeout', '300', '--lotto-min', '1']));
    assert.equal(r.code, 0, r.out);
    const limits = srv.calls.filter(c => c.url.startsWith('/sparql')).map(c => Number(/LIMIT (\d+)/.exec(qOf(c))[1]));
    assert.equal(limits[0], 3);
    assert.ok(limits.includes(1) || limits.includes(2), String(limits));
    assert.equal(VI.loadWikidata(out).state, 'ok');
  } finally { srv.close(); }
});

test('sotto --min-mmsi o oltre il tetto: uscita 1 e il file di prima intatto', async () => {
  const srv = await fake(), dir = tmp(), out = path.join(dir, 'navi.json');
  fs.writeFileSync(out, 'PRIMA');
  try {
    let r = await run(args(srv, out, ['--min-mmsi', '30000']));
    assert.equal(r.code, 1);
    assert.match(r.out, /MMSI/);
    assert.equal(fs.readFileSync(out, 'utf8'), 'PRIMA');
    r = await run(args(srv, out, ['--max-bytes', '100']));
    assert.equal(r.code, 1);
    assert.equal(fs.readFileSync(out, 'utf8'), 'PRIMA');
    assert.deepEqual(fs.readdirSync(dir), ['navi.json'], 'nessun .tmp rimasto');
  } finally { srv.close(); }
});
