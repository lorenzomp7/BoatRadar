// Piano 104: tools/opensanctions-navi.js contro un finto data.opensanctions.org locale (index.json e CSV; nessuna rete esterna).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const O = require('../tools/opensanctions-navi');
const VI = require('../vesselinfo');

const ROOT = path.join(__dirname, '..');
const fx = n => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'os-'));

async function fake({ csv = fx('opensanctions-maritime.csv'), index = null, big = 0 } = {}) {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push({ url: req.url, headers: req.headers });
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/datasets/latest/maritime/index.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(index ?? fx('opensanctions-index.json').replace(/__BASE__/g, base));
    }
    if (req.url === '/artifacts/maritime/20261215150306-lim/maritime.csv') {
      res.writeHead(200, { 'Content-Type': 'text/csv' });
      return res.end(big ? 'x'.repeat(big) : csv);
    }
    res.writeHead(404); res.end('no');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/datasets/latest/maritime/`;
  return { base, calls, close: () => { server.closeAllConnections(); server.close(); } };
}
function run(args) {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (/^(https?|no|all)_proxy$|^NODE_USE_ENV_PROXY$/i.test(k)) delete e[k];
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(ROOT, 'tools/opensanctions-navi.js'), ...args], { env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}
const args = (srv, out, more = []) => ['--base', srv.base, '--out', out, '--min', '1', '--ora', '2026-12-15T05:00:00.000Z', ...more];

test('parseCsv: virgolette, "" e a capo dentro le virgolette, CRLF, BOM, righe vuote', () => {
  assert.deepEqual(O.parseCsv('﻿a,b\r\n1,"x ""y""\nz"\r\n\r\n,\r\n'), [['a', 'b'], ['1', 'x "y"\nz'], ['', '']]);
  assert.deepEqual(O.parseCsv('a\n1'), [['a'], ['1']]);
});

test('build: solo navi con tema sanzione o fermo; società solo da righe Company/Organization; persone mai', () => {
  const { entries, companies } = O.build(O.parseCsv(fx('opensanctions-maritime.csv')));
  assert.deepEqual(entries.map(e => [e.id, e.mmsi, e.imo, e.why, e.date, e.companies]), [
    ['ofac-48411', 0, 9074729, 's', '', ['Acme Shipping Ltd']],
    ['paris-mou-9', 247555002, 0, 's', '', []],
    ['tokyo-mou-7', 247123450, 0, 'd', '2026-12-03', []]]);
  assert.deepEqual(companies, ['Acme Shipping Ltd']);
});

test('colonne mancanti: errore chiaro che le nomina', () => {
  assert.throws(() => O.build(O.parseCsv('id,schema,name,topics\na,Vessel,x,sanction\n')), /colonne mancanti: imoNumber, mmsi/);
});

test('esecuzione: il file letto dal server, User-Agent della repo, due esecuzioni = stessi byte, version dall\'indice', async () => {
  const srv = await fake(), dir = tmp(), out = path.join(dir, 'navi.json');
  try {
    const r = await run(args(srv, out));
    assert.equal(r.code, 0, r.out);
    assert.match(srv.calls[0].headers['user-agent'], /^BoatRadar\/\S+ \(https:\/\/github\.com\/lorenzomp7\/BoatRadar\)$/);
    const idx = VI.loadSanctions(out);
    assert.equal(idx.state, 'ok');
    assert.equal(idx.ships, 3);
    assert.equal(idx.version, '20261215150306-lim');
    assert.equal(VI.sanctionsOf(idx, 0, 9074729)[0].companies[0], 'Acme Shipping Ltd');
    assert.equal(VI.sanctionsOf(idx, 247123450, 0)[0].date, '2026-12-03');
    const text = fs.readFileSync(out, 'utf8');
    assert.ok(text.split('\n').some(l => /^\[0,9074729,"s","",\[0\],"ofac-48411"\]/.test(l)));
    const out2 = path.join(dir, 'navi2.json');
    assert.equal((await run(args(srv, out2))).code, 0);
    assert.equal(fs.readFileSync(out2, 'utf8'), text);
    // stessi dati con un'altra ora di generazione: il file non si riscrive
    const again = args(srv, out).map(a => a === '2026-12-15T05:00:00.000Z' ? '2026-12-16T05:00:00.000Z' : a);
    const r3 = await run(again);
    assert.match(r3.out, /invariati/);
    assert.equal(fs.readFileSync(out, 'utf8'), text);
  } finally { srv.close(); }
});

test('colonne mancanti nel CSV vero: uscita 1, messaggio, file di prima intatto', async () => {
  const srv = await fake({ csv: 'id,schema,name,topics\na,Vessel,x,sanction\n' }), out = path.join(tmp(), 'navi.json');
  fs.writeFileSync(out, 'PRIMA');
  try {
    const r = await run(args(srv, out));
    assert.equal(r.code, 1);
    assert.match(r.out, /colonne mancanti: imoNumber, mmsi/);
    assert.equal(fs.readFileSync(out, 'utf8'), 'PRIMA');
  } finally { srv.close(); }
});

test('sotto --min, indice senza maritime.csv, URL di un altro sito e CSV oltre il tetto: uscita 1 e file intatto', async () => {
  const out = path.join(tmp(), 'navi.json');
  fs.writeFileSync(out, 'PRIMA');
  let srv = await fake();
  try {
    const r = await run(args(srv, out, ['--min', '1000']));
    assert.equal(r.code, 1);
    assert.match(r.out, /minimo 1000/);
    assert.equal((await run(args(srv, out, ['--max-csv', '100']))).code, 1);
  } finally { srv.close(); }
  srv = await fake({ index: '{"version":"v","resources":[{"name":"altro.csv","url":"http://x/y"}]}' });
  try { assert.equal((await run(args(srv, out))).code, 1); } finally { srv.close(); }
  srv = await fake({ index: '{"version":"v","resources":[{"name":"maritime.csv","url":"https://evil.example/maritime.csv"}]}' });
  try {
    const r = await run(args(srv, out));
    assert.equal(r.code, 1);
    assert.match(r.out, /altro sito/);
  } finally { srv.close(); }
  assert.equal(fs.readFileSync(out, 'utf8'), 'PRIMA');
  assert.deepEqual(fs.readdirSync(path.dirname(out)), ['navi.json']);
});

test('README e ATTRIBUTION citano CC BY-NC 4.0, l\'uso non commerciale e il dataset', () => {
  for (const f of ['README.md', 'ATTRIBUTION.txt']) {
    const t = fs.readFileSync(path.join(ROOT, 'vendor/opensanctions', f), 'utf8');
    assert.match(t, /CC BY-NC 4\.0|Attribution-NonCommercial 4\.0/, f);
    assert.match(t, /non commerciale/i, f);
    assert.match(t, /OpenSanctions/, f);
    assert.match(t, /opensanctions\.org\/datasets\/maritime/, f);
  }
});
