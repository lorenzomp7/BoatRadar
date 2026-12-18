// Punto 41: pagina incorporabile embed.html (?mmsi=…) e public/embed.js. Serviti dal server senza X-Frame-Options né CSP (la
// può incorporare qualunque sito), nelle liste dei file (Dockerfile, deploy della VM, buildFilter di Render, browser.yml,
// pages.yml, test.yml) e controlli statici sui due file. Il comportamento è in test/pagina-embed.test.js, le funzioni pure
// in test/embed-logica.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('embed.html'), js = read('public/embed.js');
const inlinePaths = (yml, which = 0) => {
  const all = [...yml.matchAll(/^\s*paths:\s*\[([^\]]*)\]/gm)];
  assert.ok(all[which], 'paths: [...] non trovato');
  return all[which][1].split(',').map(s => s.trim()).filter(Boolean);
};

test('il server serve /embed.html e /public/embed.js (no-store) senza X-Frame-Options né Content-Security-Policy', async () => {
  const srv = await startServer();
  try {
    for (const [url, type] of [['/embed.html', /^text\/html/], ['/public/embed.js', /javascript/], ['/embed.html?mmsi=247123450', /^text\/html/]]) {
      const res = await srv.get(url);
      assert.equal(res.status, 200, url);
      assert.match(res.headers['content-type'], type, url);
      assert.equal(res.headers['cache-control'], 'no-store', url);
      assert.equal(res.headers['x-frame-options'], undefined, `${url}: nessun X-Frame-Options`);
      assert.equal(res.headers['content-security-policy'], undefined, `${url}: nessuna Content-Security-Policy`);
    }
    assert.match((await srv.get('/embed.html')).body.toString('utf8'), /<html lang="it">/);
    // la pagina principale resta com'è, senza quelle intestazioni
    const home = await srv.get('/');
    assert.equal(home.headers['x-frame-options'], undefined);
    assert.equal(home.headers['content-security-policy'], undefined);
  } finally { await srv.stop(); }
});

test('server.js: embed.html e public/embed.js sono in ASSETS; nessuna intestazione di frame nel codice', () => {
  const server = read('server.js');
  assert.match(server, /'\/embed\.html': \['embed\.html', 'text\/html; charset=utf-8'\]/);
  assert.match(server, /'\/public\/embed\.js': \['public\/embed\.js', 'text\/javascript; charset=utf-8'\]/);
  assert.doesNotMatch(server, /x-frame-options|frame-ancestors|content-security-policy/i);
});

test('Dockerfile: embed.html con le pagine e public/embed.js con public/ais-logic.js', () => {
  const d = read('Dockerfile');
  assert.match(d, /^COPY [^\n]*\bboatradar\.html vesselfinder\.html embed\.html \.\/$/m);
  assert.match(d, /^COPY public\/ais-logic\.js public\/embed\.js \.\/public\/$/m);
});

test('deploy-backend.yml, render.yaml e browser.yml (tutte e due le liste): embed.html nei paths', () => {
  assert.ok(inlinePaths(read('.github/workflows/deploy-backend.yml')).includes('embed.html'));
  assert.ok(inlinePaths(read('render.yaml')).includes('embed.html'));
  const b = read('.github/workflows/browser.yml');
  assert.equal([...b.matchAll(/^\s*paths:\s*\[/gm)].length, 2);
  assert.ok(inlinePaths(b, 0).includes('embed.html'), 'pull_request');
  assert.ok(inlinePaths(b, 1).includes('embed.html'), 'push');
  // public/** copre public/embed.js
  for (const y of [read('.github/workflows/deploy-backend.yml'), read('render.yaml'), b]) assert.ok(inlinePaths(y).includes('public/**'));
});

test('pages.yml: paths, copie e versione legata al commit (e all\'esecuzione per config.js) su embed.html, ognuna controllata', () => {
  const yml = read('.github/workflows/pages.yml').replace(/\\"/g, '"');
  assert.ok(inlinePaths(yml).includes('embed.html'));
  assert.match(yml, /^\s*cp embed\.html _site\/$/m);
  assert.match(yml, /^\s*cp public\/embed\.js _site\/public\/$/m);
  const sha = '${GITHUB_SHA}', run = '${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}';
  for (const [attr, file, v] of [['src', 'public/ais-logic.js', sha], ['src', 'public/embed.js', sha], ['src', 'vendor/leaflet/leaflet.js', sha],
    ['href', 'vendor/leaflet/leaflet.css', sha], ['src', 'config.js', run]]) {
    const plain = `${attr}="${file}"`, versioned = `${attr}="${file}?v=${v}"`;
    assert.ok(yml.includes(`sed -i "s|${plain}|${versioned}|" _site/embed.html`), `${file}: sed su embed.html`);
    assert.ok(yml.includes(`grep -qF "${versioned}" _site/embed.html || {`), `${file}: grep su embed.html`);
  }
});

test('test.yml controlla la sintassi di public/embed.js', () => {
  assert.match(read('.github/workflows/test.yml'), /&& node --check public\/embed\.js/);
});

test('embed.html: nessuno script in linea, nessun attributo style, script esterni nell\'ordine leaflet, config, ais-logic, embed', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]);
  assert.equal(scripts.length, 4);
  for (const a of scripts) assert.match(a, /\bsrc="[^"]+"/, `<script${a}> senza src`);
  assert.deepEqual(scripts.map(a => /src="([^"]+)"/.exec(a)[1]),
    ['vendor/leaflet/leaflet.js', 'config.js', 'public/ais-logic.js', 'public/embed.js']);
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'niente attributi style (il CSS sta nel <style>)');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'niente gestori in linea');
  for (const tag of [...html.matchAll(/<(?:script|link)\b[^>]*>/g)].map(m => m[0])) assert.doesNotMatch(tag, /https?:\/\//, tag);
  assert.match(html, /<link rel="stylesheet" href="vendor\/leaflet\/leaflet\.css">/);
  assert.match(html, /<base target="_blank">/);
  assert.match(html, /<html lang="it">/);
});

test('embed.html: nessuna intestazione, nessun registro (Equasis, ITU), nessun referrer', () => {
  assert.doesNotMatch(html, /<header/i);
  assert.doesNotMatch(html, /equasis/i);
  assert.doesNotMatch(html, /itu\.int/i);
  assert.doesNotMatch(html, /referrer/i, 'OpenStreetMap vuole il Referer');
});

test('embed.js: niente archivio del browser, cookie né posizione; l\'unico URL assoluto è quello delle tile OpenStreetMap', () => {
  for (const w of ['localStorage', 'sessionStorage', 'geolocation', 'indexedDB', 'document.cookie']) assert.ok(!js.includes(w), w);
  const urls = [...js.matchAll(/https?:\/\/[^\s'"`)]+/g)].map(m => m[0]);
  assert.deepEqual([...new Set(urls)], ['https://tile.openstreetmap.org/{z}/{x}/{y}.png']);
});

test('embed.js: innerHTML riceve solo embedCard, sourcesLine o testo passato da esc', () => {
  const assigns = [...js.matchAll(/\.innerHTML\s*=\s*([^;]+);/g)].map(m => m[1].trim());
  assert.ok(assigns.length >= 3, `${assigns.length} assegnazioni`);
  for (const rhs of assigns) assert.match(rhs, /^(embedCard|sourcesLine|esc)\(/, rhs);
  assert.doesNotMatch(js, /insertAdjacentHTML|outerHTML|document\.write/);
});
