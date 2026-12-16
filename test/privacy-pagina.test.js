// Voce 99: pagina «Privacy» (privacy/index.html), il link dalla mappa, gli elenchi dei file serviti e la promessa «nessun
// indirizzo IP nei log del programma». Esegui con: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const MAIL = 'lorenzomainettipm@gmail.com';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv?.stop(); });

test('/privacy/ e /privacy servono la pagina; altri percorsi sotto /privacy/ danno 404', async () => {
  for (const p of ['/privacy/', '/privacy']) {
    const res = await srv.get(p);
    assert.equal(res.status, 200, p);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.equal(res.headers['cache-control'], 'no-store');
    const body = res.body.toString('utf8');
    assert.match(body, /BoatRadar/);
    assert.ok(body.includes(`mailto:${MAIL}`));
  }
  for (const p of ['/privacy/x', '/privacy/../server.js', '/privacy/index.html']) {
    assert.equal((await srv.get(p)).status, 404, p);
  }
});

test('il programma non scrive indirizzi IP nei log e non li legge', async () => {
  for (const p of ['/', '/privacy/', '/api/status', '/api/locations?bbox=x', '/non-esiste']) await srv.get(p);
  const log = srv.log();
  assert.doesNotMatch(log, /127\.0\.0\.1|::1|::ffff:/);
  const files = ['server.js', ...fs.readdirSync(path.join(ROOT, 'sources')).filter(f => f.endsWith('.js')).map(f => 'sources/' + f)];
  for (const f of files) assert.doesNotMatch(read(f), /remoteAddress|x-forwarded-for/i, f);
});

test('la pagina è negli elenchi: Dockerfile, deploy della VM, Render, GitHub Pages', () => {
  assert.match(read('Dockerfile'), /^COPY privacy\/index\.html \.\/privacy\/$/m);
  const paths = f => (read(f).match(/paths: \[([^\]]*)\]/) || [, ''])[1].split(',').map(s => s.trim());
  assert.ok(paths('.github/workflows/deploy-backend.yml').includes('privacy/**'));
  assert.ok(paths('render.yaml').includes('privacy/**'));
  const pages = read('.github/workflows/pages.yml');
  assert.ok(paths('.github/workflows/pages.yml').includes('privacy/**'));
  assert.ok(pages.includes('cp privacy/index.html _site/privacy/'));
});

test('il link «Privacy» sta nella legenda, fuori da #sources-line, ed è relativo', () => {
  const html = read('boatradar.html');
  assert.ok(html.includes('<p class="tnote" id="privacy-line"><a href="privacy/">Privacy</a></p>'));
  const src = html.match(/<p class="tnote" id="sources-line">[\s\S]*?<\/p>/)[0];
  assert.ok(!src.includes('privacy/'));
  assert.match(html, /#privacy-line a \{ color:inherit; \}/);
  assert.equal(new URL('privacy/', 'http://h/').pathname, '/privacy/');
  assert.equal(new URL('privacy/', 'https://lorenzomp7.github.io/BoatRadar/').pathname, '/BoatRadar/privacy/');
});

test('la pagina: lingua, titolo, favicon e colori della mappa, niente script né risorse esterne, testi promessi', () => {
  const page = read('privacy/index.html'), map = read('boatradar.html');
  assert.match(page, /<html lang="it">/);
  assert.match(page, /<title>[^<]*BoatRadar[^<]*<\/title>/);
  const icon = h => h.match(/<link rel="icon"[^>]*>/)[0];
  assert.equal(icon(page), icon(map));
  const colors = h => h.match(/:root \{([^}]*)\}/)[1].match(/--(?:bg|panel|line|text|muted|accent):#[0-9a-f]{6}/g);
  assert.equal(colors(page).length, 6);
  assert.deepEqual(colors(page), colors(map).slice(0, 6));
  assert.ok(page.includes('⚓ BoatRadar'));
  assert.ok(page.includes('href="../"'));
  assert.doesNotMatch(page, /<script/i);
  assert.doesNotMatch(page, /<link[^>]+href="https?:/i);
  assert.doesNotMatch(page, /\ssrc="/i);
  for (const t of ['cookie', 'Caddy', 'GitHub', 'AIS', MAIL]) assert.ok(page.includes(t), 'manca: ' + t);
  assert.doesNotMatch(page, /Mainetti|VCN/, "nessun nome del titolare, nessun VCN flow log");
});

test('nessun document.cookie nelle pagine e negli script serviti (la pagina promette «niente cookie»)', () => {
  const files = ['boatradar.html', 'vesselfinder.html', ...fs.readdirSync(path.join(ROOT, 'public')).map(f => 'public/' + f)];
  for (const f of files) assert.doesNotMatch(read(f), /document\.cookie/, f);
});
