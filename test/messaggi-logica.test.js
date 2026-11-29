// Lotto B, punto 75: funzioni pure dei messaggi della pagina in public/ais-logic.js. noticeState (avviso sotto l'header:
// offline, nessun dato, server in avvio, solo Baltico, mappa vuota con o senza filtri) e statusNote (la parte della riga di
// stato dopo l'ora, con gli stessi testi di prima). La pagina: test/pagina-messaggi.test.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');

// ora locale HH:MM di t, come la scrive noticeState (stessa regola della riga di stato: ora del browser)
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const T = Date.UTC(2026, 10, 29, 13, 20, 30);
// stato «tutto bene»: dati arrivati, 5 navi nella vista
const base = { online: true, worldFailed: false, balticFailed: false, waking: false, retryInS: 0, inView: 5, filtersOn: false,
  loaded: true, zoom: 8, lastDataAt: T, now: T + 60000 };
const keys = n => n && n.actions.map(a => a.key);

test('noticeState: nessun avviso quando i dati arrivano e la mappa ha navi', () => {
  assert.equal(AL.noticeState(base), null);
  assert.equal(AL.noticeState({ ...base, balticFailed: true }), null, 'il Baltico da solo non basta per un avviso');
});

test('noticeState: offline per primo, con l\'ora dell\'ultimo dato e [Riprova]', () => {
  const n = AL.noticeState({ ...base, online: false, worldFailed: true, balticFailed: true, waking: true, inView: 0 });
  assert.equal(n.kind, 'offline');
  assert.equal(n.text, `Sei offline: mostro i dati delle ${hhmm(T)}.`);
  assert.match(n.text, /^Sei offline: mostro i dati delle \d\d:\d\d\.$/);
  assert.deepEqual(n.actions, [{ key: 'retry', label: 'Riprova' }]);
  // nessun dato ancora arrivato: niente ora
  assert.equal(AL.noticeState({ ...base, online: false, lastDataAt: null }).text, 'Sei offline: nessun dato è ancora arrivato.');
  // online non dichiarato (navigator.onLine assente): non è offline
  assert.equal(AL.noticeState({ ...base, online: undefined }), null);
});

test('noticeState: server e Baltico giù → all-down con i secondi del prossimo tentativo', () => {
  const n = AL.noticeState({ ...base, worldFailed: true, balticFailed: true, retryInS: 12 });
  assert.equal(n.kind, 'all-down');
  assert.equal(n.text, 'Nessun dato: né il server né il Baltico rispondono. Riprovo da solo tra 12 s.');
  assert.deepEqual(keys(n), ['retry']);
  assert.equal(AL.noticeState({ ...base, worldFailed: true, balticFailed: true, retryInS: 0 }).text,
    'Nessun dato: né il server né il Baltico rispondono. Riprovo da solo tra poco.');
  assert.equal(AL.noticeState({ ...base, worldFailed: true, balticFailed: true, retryInS: NaN }).kind, 'all-down');
  // prima di waking: anche il Baltico manca
  assert.equal(AL.noticeState({ ...base, worldFailed: true, balticFailed: true, waking: true }).kind, 'all-down');
});

test('noticeState: server di riserva in avvio, poi server mondiale giù (solo Baltico)', () => {
  const w = AL.noticeState({ ...base, worldFailed: true, waking: true, inView: 0 });
  assert.equal(w.kind, 'waking');
  assert.equal(w.text, 'Server di riserva in avvio, circa un minuto…');
  assert.deepEqual(w.actions, []);
  const d = AL.noticeState({ ...base, worldFailed: true, inView: 0 });
  assert.equal(d.kind, 'world-down');
  assert.equal(d.text, 'Il server dei dati mondiali non risponde: vedi solo il Baltico.');
  assert.deepEqual(d.actions, []);
});

test('noticeState: mappa vuota con i filtri → [Togli filtri] [Allarga la vista]; senza filtri solo da zoom 4', () => {
  const f = AL.noticeState({ ...base, inView: 0, filtersOn: true });
  assert.equal(f.kind, 'empty-filters');
  assert.equal(f.text, 'Nessuna nave in quest\'area con questi filtri.');
  assert.deepEqual(f.actions, [{ key: 'clear-filters', label: 'Togli filtri' }, { key: 'zoom-out', label: 'Allarga la vista' }]);
  // zoom 3: non si allarga più (la vista è già il mondo), resta «Togli filtri»
  assert.deepEqual(keys(AL.noticeState({ ...base, inView: 0, filtersOn: true, zoom: 3 })), ['clear-filters']);
  const e = AL.noticeState({ ...base, inView: 0 });
  assert.equal(e.kind, 'empty');
  assert.equal(e.text, 'Nessuna nave in quest\'area.');
  assert.deepEqual(keys(e), ['zoom-out']);
  assert.equal(AL.noticeState({ ...base, inView: 0, zoom: 4 }).kind, 'empty', 'zoom 4: sì');
  assert.equal(AL.noticeState({ ...base, inView: 0, zoom: 3 }), null, 'mai sotto zoom 4');
  assert.equal(AL.noticeState({ ...base, inView: 0, zoom: undefined }), null);
});

test('noticeState: «vuota» solo dopo un giro finito che copre la vista', () => {
  assert.equal(AL.noticeState({ ...base, inView: 0, loaded: false }), null);
  assert.equal(AL.noticeState({ ...base, inView: 0, filtersOn: true, loaded: false }), null);
  assert.equal(AL.noticeState({ ...base, inView: null }), null, 'conteggio non noto');
  assert.equal(AL.noticeState({ ...base, inView: 1 }), null);
});

test('noticeState: mai eccezioni', () => {
  for (const s of [undefined, null, 0, 'x', [], { online: false, lastDataAt: 'ieri' }, { online: false, lastDataAt: 1e20 },
    Object.create(null), { get online() { throw new Error('no'); } }])
    assert.doesNotThrow(() => AL.noticeState(s));
  assert.equal(AL.noticeState(undefined), null);
  assert.equal(AL.noticeState({ online: false, lastDataAt: 'ieri' }).text, 'Sei offline: nessun dato è ancora arrivato.');
  assert.equal(AL.noticeState({ get online() { throw new Error('no'); } }), null);
});

// --- statusNote: gli stessi testi della riga di stato di prima (regressione) ------------------------------------------
const st = { hasKey: true, connected: true, vessels: 1234, compression: { negotiated: true, confirmed: true } };
const ok = { viewFailed: false, st, worldTotal: 10, inMap: 10 };

test('statusNote: vista riuscita (stato del server, zoom, compressione, server di riserva)', () => {
  assert.equal(AL.statusNote(ok), ' · 1234 nel mondo');
  assert.equal(AL.statusNote({ ...ok, worldTotal: 30 }), ' · 1234 nel mondo (zoom per vederle tutte)');
  assert.equal(AL.statusNote({ ...ok, st: { ...st, compression: { negotiated: true, confirmed: false } } }),
    ' · 1234 nel mondo · Mondo: connessione non compressa, alcuni messaggi possono essere scartati');
  assert.equal(AL.statusNote({ ...ok, st: { ...st, compression: { negotiated: false, confirmed: null } } }),
    ' · 1234 nel mondo · Mondo: connessione non compressa, alcuni messaggi possono essere scartati');
  assert.equal(AL.statusNote({ ...ok, st: { ...st, compression: { negotiated: false, confirmed: true } } }), ' · 1234 nel mondo');
  assert.equal(AL.statusNote({ ...ok, st: { ...st, compression: undefined } }), ' · 1234 nel mondo');
  assert.equal(AL.statusNote({ ...ok, fromBackup: 'server di riserva (Render)' }), ' · 1234 nel mondo · server di riserva (Render)');
  assert.equal(AL.statusNote({ ...ok, st: null }), ' · Mondo: server non raggiungibile (ora solo Baltico)');
  assert.equal(AL.statusNote({ ...ok, st: { ...st, hasKey: false } }),
    ' · Mondo: manca la chiave gratuita di aisstream.io in aisstream-key.txt (ora solo Baltico)');
  assert.equal(AL.statusNote({ ...ok, st: { ...st, error: 'chiave non valida' } }), ' · Mondo: chiave non valida');
  assert.equal(AL.statusNote({ ...ok, st: { ...st, connected: false } }), ' · Mondo: connessione…');
  assert.equal(AL.statusNote({ ...ok, st: null, fromBackup: 'server di riserva' }),
    ' · Mondo: server non raggiungibile (ora solo Baltico) · server di riserva');
});

test('statusNote: vista non riuscita (in avvio, provo il prossimo, attesa); niente server di riserva in coda', () => {
  const bad = { viewFailed: true, primary: true, backupName: 'server di riserva (Render)', fromBackup: 'server di riserva (Render)' };
  assert.equal(AL.statusNote({ ...bad, waking: true }), ' · Mondo: server in avvio, circa un minuto…');
  assert.equal(AL.statusNote({ ...bad, waking: true, primary: false }), ' · Mondo: server di riserva in avvio, circa un minuto…');
  assert.equal(AL.statusNote({ ...bad, canTry: true }), ' · Mondo: provo il server principale…');
  assert.equal(AL.statusNote({ ...bad, canTry: true, primary: false }), ' · Mondo: provo il server di riserva (Render)…');
  assert.equal(AL.statusNote({ ...bad, retryInS: 3 }), ' · Mondo: server non raggiungibile, riprovo tra 3 s (ora solo Baltico)');
});

test('statusNote: mai eccezioni', () => {
  for (const s of [undefined, null, {}, { st: 'x' }, { viewFailed: true }]) assert.equal(typeof AL.statusNote(s), 'string');
});
