// Voce 99: pagina «Privacy» (privacy/index.html), il link dalla mappa, gli elenchi dei file serviti e la promessa «nessun
// indirizzo IP nei log del programma». Esegui con: npm test
// PROMEMORIA (fuori dalla pagina pubblica), da confermare prima del merge: (1) durata dei log di Caddy sulla VM
// (`docker inspect caddy`, `/etc/docker/daemon.json`): finché non è verificata la pagina non scrive numeri; (2) piano del
// servizio Render (Hobby?): cambia la durata dei log e, dal piano Pro, ci sono anche i log delle richieste.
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
  // tutti i file JS copiati dal Dockerfile (cartelle comprese)
  const walk = f => fs.statSync(path.join(ROOT, f)).isDirectory()
    ? fs.readdirSync(path.join(ROOT, f)).flatMap(n => walk(path.join(f, n))) : [f];
  const copied = read('Dockerfile').split('\n').filter(l => /^\s*COPY\s/i.test(l))
    .flatMap(l => l.trim().split(/\s+/).slice(1, -1)).flatMap(f => walk(f.replace(/\/$/, ''))).filter(f => f.endsWith('.js'));
  assert.ok(copied.includes('server.js') && copied.includes('public/ais-logic.js') && copied.some(f => f.startsWith('sources/')));
  for (const f of copied) assert.doesNotMatch(read(f), /remoteAddress|x-forwarded-for|x-real-ip|req\.socket|connection\.remoteAddress/i, f);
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
  // telefono (≤ 640 px): area cliccabile alta almeno 44 px, senza overflow
  const m = html.match(/@media \(max-width: 640px\) \{\s*#privacy-line a \{([^}]*)\}/);
  assert.ok(m, 'regola di #privacy-line a nella media query ≤ 640 px');
  assert.match(m[1], /display:\s*inline-flex|display:\s*block/);
  assert.match(m[1], /min-height:\s*44px/);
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
  assert.doesNotMatch(page, /VCN/, 'nessun VCN flow log');
  assert.doesNotMatch(page, /<!--/, 'nessun commento HTML nel sorgente pubblico');
});

test('nessun document.cookie nelle pagine e negli script serviti (la pagina promette «niente cookie»)', () => {
  const files = ['boatradar.html', 'vesselfinder.html', ...fs.readdirSync(path.join(ROOT, 'public')).map(f => 'public/' + f)];
  for (const f of files) assert.doesNotMatch(read(f), /document\.cookie/, f);
});

test('la frase sui dati nel browser non contraddice il codice: filtri, preferite e ricerca vanno al server', () => {
  const page = read('privacy/index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), map = read('boatradar.html');
  assert.ok(map.includes('favMmsis()') && /includeParam\(.*favMmsis\(\)/.test(map), 'include= usa favMmsis()');
  assert.doesNotMatch(page, /non arrivano al server/);
  for (const t of ['filtri', 'preferite', 'cerchi', 'MMSI', 'area della mappa', 'non li conserva', 'nomi dei proprietari']) {
    assert.ok(page.includes(t), 'manca: ' + t);
  }
  assert.ok(map.includes("localStorage.getItem('owner:'"), 'i nomi dei proprietari restano nel browser');
});

test('la pagina dichiara VesselFinder e Google, senza affermare che Caddy non registra gli accessi', () => {
  const page = read('privacy/index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(page.includes('vesselfinder.com') && page.includes('solo se scegli quella mappa'));
  assert.ok(page.includes('Google'));
  assert.ok(read('boatradar.html').includes('https://www.google.com/search'));
  assert.doesNotMatch(page, /non tiene un registro/);
  assert.ok(page.includes('Oracle') && page.includes('Render') && page.includes('GitHub Pages'));
  assert.doesNotMatch(page, /\b\d+ giorni[^.]*(log|Caddy|Render)/i, 'nessuna durata dei log');
  assert.ok(page.includes('i passaggi sono solo conteggi per zona'));
});

test('CSP della pagina: nessuna risorsa esterna e il server non aggiunge un\'intestazione in conflitto', async () => {
  const page = read('privacy/index.html');
  assert.ok(page.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`));
  // la CSP permette solo stile in linea e immagini data:: la pagina non deve usare altro
  assert.doesNotMatch(page, /<script|<iframe|<img|<link rel="stylesheet"|@import|url\(\s*['"]?https?:/i);
  assert.doesNotMatch(page, /<(?:script|img|iframe|link)[^>]+(?:src|href)="https?:/i);
  const res = await srv.get('/privacy/');
  assert.equal(res.headers['content-security-policy'], undefined);
});
