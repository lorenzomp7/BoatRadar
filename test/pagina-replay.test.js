'use strict';
// Voce 61: barra del traffico passato (#replay-bar) e strato delle navi di quell'istante
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startPage, until, sleep } = require('./pagina-helpers.js');

const T0 = Date.UTC(2026, 11, 16, 14, 32);
const STEP = 120000;
const DAY = { from: T0 - 6 * 864e5, to: T0 };
const COLS = ['mmsi', 'lon', 'lat', 'sog', 'cog', 'navStat', 'ago', 'approx', 'shipType'];
const reply = (t, rows, extra = {}) => ({ replay: true, ok: true, t, round: t, ...DAY, stepMs: STEP, total: rows.length, sampled: false, cols: COLS, rows, ...extra });
const ROWS = [[247000001, 11.2, 44.1, 12.3, 90, 0, 3000, 0, 70], [247000002, 11.3, 44.2, 0.1, 10, 5, 0, 0, 80], [247000003, 11.4, 44.3, null, null, 15, 10, 1, 30]];

// la pagina con /api/replay finta: log delle richieste, risposta = f(t)
function make(opts = {}) {
  const asked = [];
  const routes = url => {
    if (/\/replay\?/.test(url)) {
      asked.push(url);
      if (opts.replay === false) return { body: { replay: false } };
      if (opts.status) return { status: opts.status };
      const m = /[?&]t=(\d+)/.exec(url);
      const t = m ? Number(m[1]) : T0;
      return { body: reply(t, opts.rows || ROWS, opts.extra || {}), delay: opts.delay || 0 };
    }
    if (/\/status/.test(url)) return { body: { hasKey: true, connected: true, vessels: 0, limits: {} } };
    if (/locations/.test(url)) return { body: { type: 'FeatureCollection', features: [], total: 0 } };
    return undefined;
  };
  const page = startPage({ routes, config: { BOATRADAR_APIS: [{ url: 'http://vm.test/api', name: 'VM', sleeps: false }] }, size: { x: 1000, y: 800 }, timeScale: opts.timeScale });
  return { page, asked };
}
const dots = page => page.layers.filter(l => l.kind === 'circle' && l.options.replay && l.inMap);

test('la barra è chiusa all\'inizio e il pulsante la apre con una richiesta senza t', async t => {
  const { page, asked } = make();
  t.after(page.stop);
  await until(() => page.requests.length > 0, 'primo giro');
  assert.equal(page.bodyClasses.has('replay-on'), false);
  assert.equal(asked.length, 0);
  page.fireEl('replaybtn', 'click');
  assert.equal(page.el('replay-bar').hidden, false);
  assert.equal(page.el('replaybtn').getAttribute('aria-expanded'), 'true');
  assert.equal(page.bodyClasses.has('replay-on'), true);
  await until(() => asked.length === 1, 'richiesta');
  assert.ok(!/[?&]t=/.test(asked[0]), asked[0]);
  assert.match(asked[0], /bbox=/);
  await until(() => dots(page).length === 3, 'tre pallini');
  assert.equal(page.map.getPane('replay').style.zIndex, '410');
});

test('il cursore prende minimo, massimo e passo dalla risposta; testo e nota', async t => {
  const { page, asked } = make();
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  const s = page.el('replay-t');
  assert.equal(s.min, String(DAY.from)); assert.equal(s.max, String(DAY.to)); assert.equal(s.step, String(STEP));
  assert.equal(s.value, String(T0)); assert.equal(s.disabled, false);
  assert.match(s.getAttribute('aria-valuetext'), /dic 2026, \d\d:\d\d$/);
  assert.equal(page.el('replay-time').textContent, s.getAttribute('aria-valuetext'));
  assert.match(page.el('replay-note').textContent, /^3 navi alle \d\d:\d\d$/);
  assert.equal(asked.length, 1);
});

test('i pulsanti −2 min e −1 h spostano l\'ora, con 250 ms di quiete e la richiesta precedente annullata', async t => {
  const { page, asked } = make({ delay: 80 });
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  page.fireEl('replay-m2', 'click');
  page.fireEl('replay-m2', 'click');
  page.fireEl('replay-m60', 'click');
  assert.equal(page.el('replay-t').value, String(T0 - 2 * STEP - 3600e3));
  await sleep(10);
  assert.equal(asked.length, 1, 'niente richieste prima della quiete');
  await until(() => asked.length === 2, 'una sola richiesta dopo la quiete');
  assert.match(asked[1], new RegExp(`[?&]t=${T0 - 2 * STEP - 3600e3}\\b`));
  await sleep(60);
  assert.equal(asked.length, 2);
  // una richiesta in volo viene annullata da una nuova
  page.fireEl('replay-p2', 'click');
  await until(() => asked.length === 3, 'terza');
  page.fireEl('replay-p2', 'click');
  await until(() => asked.length === 4, 'quarta');
  await until(() => page.requests.filter(r => /\/replay\?/.test(r.url)).some(r => r.outcome === 'annullata'), 'una annullata');
});

test('trascinando il cursore la risposta della richiesta vecchia non lo riporta indietro', async t => {
  const { page, asked } = make({ delay: 100, timeScale: 1 });   // tempo vero: 250 ms di quiete, risposta dopo 100 ms
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  const t1 = T0 - 3600e3, t2 = T0 - 2 * 3600e3;
  page.get(`replayGo(${t1})`);
  await until(() => asked.length === 2, 'richiesta per t1 partita');
  page.get(`replayGo(${t2})`);                       // l'utente riprende a muovere il cursore mentre t1 è in volo
  await sleep(150);                                  // la risposta di t1 arriva prima dei 250 ms di quiete
  assert.equal(page.get('replay.t'), t2, 'replay.t resta dove l\'utente ha portato il cursore');
  assert.equal(page.el('replay-t').value, String(t2));
  await until(() => asked.length === 3, 'richiesta per t2');
  assert.match(asked[2], new RegExp(`[?&]t=${t2}\\b`));
});

test('+2 min e +1 h si fermano a «to»', async t => {
  const { page } = make();
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  assert.equal(page.el('replay-p2').disabled, true);
  assert.equal(page.el('replay-p60').disabled, true);
  assert.equal(page.el('replay-m2').disabled, false);
  page.fireEl('replay-p60', 'click');
  assert.equal(page.el('replay-t').value, String(T0));
});

test('il cursore (input) cambia l\'ora e il testo subito', async t => {
  const { page, asked } = make();
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  page.el('replay-t').value = String(T0 - 5 * 3600e3);
  page.fireEl('replay-t', 'input');
  assert.match(page.el('replay-time').textContent, /dic 2026/);
  await until(() => asked.length === 2, 'richiesta');
  assert.match(asked[1], new RegExp(`t=${T0 - 5 * 3600e3}`));
});

test('le navi vive si nascondono con la barra aperta e tornano alla chiusura; la animazione resta ferma', async t => {
  const { page } = make();
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  assert.equal(page.get('replay.on'), true);
  await until(() => dots(page).length === 3, 'pallini');
  page.fireEl('replay-live', 'click');
  assert.equal(page.bodyClasses.has('replay-on'), false);
  assert.equal(page.el('replay-bar').hidden, true);
  assert.equal(dots(page).length, 0);
  assert.equal(page.get('document.activeElement === $("replaybtn")'), true);
  assert.equal(page.el('replaybtn').getAttribute('aria-expanded'), 'false');
});

test('Esc chiude e il focus torna al pulsante', async t => {
  const { page } = make();
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  page.el('replay-bar').contains = x => x === page.el('replay-t');   // il DOM finto non ha figli: il cursore sta nella barra
  page.el('replay-t').focus();
  const e = page.keydown('Escape');
  assert.equal(e.defaultPrevented, true);
  assert.equal(page.get('replay.on'), false);
  assert.equal(page.document.activeElement, page.el('replaybtn'));
  // con la barra chiusa Esc non fa niente
  assert.equal(page.keydown('Escape').defaultPrevented, false);
});

test('un server senza replay: nota e nessun pallino; errore e 404: non disponibile', async t => {
  for (const [opts, re] of [[{ replay: false }, /solo sul server principale/], [{ status: 500 }, /non disponibile ora/]]) {
    const { page } = make(opts);
    t.after(page.stop);
    page.fireEl('replaybtn', 'click');
    await until(() => re.test(page.el('replay-note').textContent), 'nota');
    assert.equal(dots(page).length, 0);
    assert.equal(page.el('replay-t').disabled, true);
    page.fireEl('replay-live', 'click');
  }
});

test('nessun dato per l\'ora scelta', async t => {
  const { page } = make({ rows: [], extra: { total: 0 } });
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => /Nessun dato/.test(page.el('replay-note').textContent), 'nota');
  assert.equal(dots(page).length, 0);
});

test('campione: «Campione di N navi su M»', async t => {
  const { page } = make({ extra: { total: 21400, sampled: true } });
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => /^Campione di 3 navi su 21\.400/.test(page.el('replay-note').textContent), 'nota');
});

test('il filtro per tipo vale anche per il passato', async t => {
  const { page } = make({});
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  page.get("setFilter(parseFilter({ types: 'cargo' }))");
  await until(() => dots(page).length === 1, 'solo cargo');
  assert.equal(dots(page)[0].options.replay, 247000001);
});

test('un tocco su un pallino apre la scheda della nave del passato; sulle navi vive non fa niente', async t => {
  const { page } = make();
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  // proiezione di default: x = 500 + (lon − 11) × 1e5, y = 400 − (lat − 44) × 1e5
  const res = page.get('pick({ x: 500 + (11.3 - 11) * 1e5, y: 400 - (44.2 - 44) * 1e5 }, false)');
  assert.equal(res, 'other');
  assert.equal(page.get('selected'), 247000002);
  assert.equal(page.get('pick({ x: 5, y: 5 }, false)'), null);
});

test('la scheda di una nave del passato non attribuisce nessuna fonte (aisstream compreso)', async t => {
  const { page } = make();
  t.after(page.stop);
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  assert.equal(page.get('pick({ x: 500 + (11.3 - 11) * 1e5, y: 400 - (44.2 - 44) * 1e5 }, false)'), 'other');
  assert.equal(page.get('selected'), 247000002);
  assert.equal(page.get('selectedProps.source'), undefined, 'fonte non nota nel dato del passato: nessuna fonte');
  assert.doesNotMatch(page.get('facts(247000002)'), /aisstream/i);
});

test('toccando una nave viva nel passato la mappa non si sposta sulla posizione attuale', async t => {
  const asked = [];
  const live = now => ({ type: 'FeatureCollection', total: 1, features: [{ type: 'Feature', mmsi: 247000002, geometry: { type: 'Point', coordinates: [11.3, 44.2] },
    properties: { mmsi: 247000002, name: 'BETA', shipType: 80, sog: 0, navStat: 5, source: 'digitraffic', timestampExternal: now() - 1000 } }] });
  const page = startPage({
    routes: (url, now) => {
      if (/\/replay\?/.test(url)) { asked.push(url); const m = /[?&]t=(\d+)/.exec(url); return { body: reply(m ? Number(m[1]) : T0, ROWS) }; }
      if (/\/status/.test(url)) return { body: { hasKey: true, connected: true, vessels: 1, limits: {} } };
      if (/locations/.test(url)) return { body: () => live(now) };
      return undefined;
    },
    config: { BOATRADAR_APIS: [{ url: 'http://vm.test/api', name: 'VM', sleeps: false }] }, size: { x: 1000, y: 800 } });
  t.after(page.stop);
  await until(() => page.markers().has(247000002), 'nave viva in mappa');
  page.fireEl('replaybtn', 'click');
  await until(() => dots(page).length === 3, 'pallini');
  page.get('globalThis.__kv = 0; keepVisible = () => { globalThis.__kv++; }');
  const views = page.map.views.length, pans = page.map.pans.length;
  assert.equal(page.get('pick({ x: 500 + (11.3 - 11) * 1e5, y: 400 - (44.2 - 44) * 1e5 }, false)'), 'other');
  assert.equal(page.get('selected'), 247000002);
  assert.equal(page.get('globalThis.__kv'), 0, 'select non sposta la mappa in modalità passato');
  assert.equal(page.map.views.length, views); assert.equal(page.map.pans.length, pans);
});

test('ogni testo della barra e della nota passa da textContent (nomi con HTML)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  const code = html.slice(html.indexOf('// --- Traffico passato (voce 61)'), html.indexOf('// --- Oltre le navi'));
  assert.ok(code.length > 1000);
  assert.ok(!/innerHTML/.test(code), 'nessun innerHTML nel codice del traffico passato');
});

test('pulsante e barra: attributi di accessibilità e 44 px su telefono', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'boatradar.html'), 'utf8');
  assert.match(html, /<button type="button" id="replaybtn" class="hbtn" aria-expanded="false" aria-controls="replay-bar">/);
  assert.match(html, /<section id="replay-bar" role="group" aria-labelledby="replay-title" hidden>/);
  assert.match(html, /<p id="replay-note" class="rbnote" role="status" aria-live="polite">/);
  for (const id of ['replay-m60', 'replay-m2', 'replay-p2', 'replay-p60']) assert.match(html, new RegExp(`id="${id}"[^>]*aria-label="`));
  assert.match(html, /@media \(max-width: 640px\) \{\s*#replay-bar \{[^}]*\}\s*#replay-bar \.hbtn, #replaybtn \{ min-height:44px; \}/);
  assert.ok(!/#listbtn[^{]*\{[^}]*display:none[^}]*\}[^]*#replaybtn[^{]*display:none/.test(html));
});
