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
  assert.equal(AL.noticeState({ ...base, online: false, worldFailed: true, lastDataAt: null }).text, 'Sei offline: nessun dato è ancora arrivato.');
  // online non dichiarato (navigator.onLine assente): non è offline
  assert.equal(AL.noticeState({ ...base, online: undefined }), null);
});

test('noticeState: server e Baltico giù → all-down, senza i secondi (il testo non cambia a ogni giro)', () => {
  const n = AL.noticeState({ ...base, worldFailed: true, balticFailed: true, retryInS: 12 });
  assert.equal(n.kind, 'all-down');
  assert.equal(n.text, 'Nessun dato: né il server né il Baltico rispondono. Riprovo da solo tra poco.');
  assert.deepEqual(keys(n), ['retry']);
  assert.equal(AL.noticeState({ ...base, worldFailed: true, balticFailed: true, retryInS: 3 }).text, n.text, 'stesso testo con altri secondi');
  assert.equal(AL.noticeState({ ...base, worldFailed: true, balticFailed: true, retryInS: NaN }).kind, 'all-down');
  // prima di waking: anche il Baltico manca
  assert.equal(AL.noticeState({ ...base, worldFailed: true, balticFailed: true, waking: true }).kind, 'all-down');
});

test('noticeState: server di riserva in avvio, poi server mondiale giù (solo Baltico)', () => {
  const w = AL.noticeState({ ...base, worldFailed: true, waking: true, inView: 0, primary: false });
  assert.equal(w.kind, 'waking');
  assert.equal(w.text, 'Server di riserva in avvio, circa un minuto…');
  // il server che dorme è il primo dell'elenco: come statusNote, «Server in avvio»
  assert.equal(AL.noticeState({ ...base, worldFailed: true, waking: true, primary: true }).text, 'Server in avvio, circa un minuto…');
  assert.equal(AL.noticeState({ ...base, worldFailed: true, waking: true }).text, 'Server in avvio, circa un minuto…', 'primary di default');
  assert.deepEqual(w.actions, []);
  const d = AL.noticeState({ ...base, worldFailed: true, inView: 0 });
  assert.equal(d.kind, 'world-down');
  assert.equal(d.text, 'Il server dei dati mondiali non risponde: vedi solo il Baltico.');
  assert.deepEqual(d.actions, []);
});

test('noticeState: offline solo se almeno una fonte è fallita (la rete può tornare prima del giro)', () => {
  assert.equal(AL.noticeState({ ...base, online: false }), null, 'nessuna fonte fallita: niente «Sei offline»');
  assert.equal(AL.noticeState({ ...base, online: false, inView: 0 }), null, 'neanche «vuota»: senza rete non si sa');
  assert.equal(AL.noticeState({ ...base, online: false, worldFailed: true }).kind, 'offline');
  assert.equal(AL.noticeState({ ...base, online: false, balticFailed: true }).kind, 'offline');
});

test('noticeState: riprova in corso (rete tornata, [Riprova]) → «Riprovo…» con [Riprova], mai all-down né world-down', () => {
  for (const f of [{ worldFailed: true, balticFailed: true }, { worldFailed: true }, { balticFailed: true }]) {
    const n = AL.noticeState({ ...base, ...f, retrying: true });
    assert.equal(n.kind, 'retrying', JSON.stringify(f));
    assert.equal(n.text, 'Riprovo a scaricare i dati…');
    assert.deepEqual(keys(n), ['retry'], 'lo stesso pulsante: il focus resta lì');
  }
  // senza errori prima niente da dire (e la pagina passa loaded false: niente «vuota»)
  assert.equal(AL.noticeState({ ...base, retrying: true }), null);
  assert.equal(AL.noticeState({ ...base, retrying: true, inView: 0, loaded: false }), null);
  // offline vince ancora: la riprova senza rete fallirà
  assert.equal(AL.noticeState({ ...base, online: false, worldFailed: true, retrying: true }).kind, 'offline');
});

test('noticeState: vista fallita ma il prossimo server si prova subito (canTry) → «Provo il …», non «solo Baltico»', () => {
  const n = AL.noticeState({ ...base, worldFailed: true, canTry: true, primary: false, backupName: 'server di riserva (Render)' });
  assert.equal(n.kind, 'switching');
  assert.equal(n.text, 'Provo il server di riserva (Render)…');
  assert.deepEqual(n.actions, []);
  assert.equal(AL.noticeState({ ...base, worldFailed: true, canTry: true, primary: true }).text, 'Provo il server principale…');
  assert.equal(AL.noticeState({ ...base, worldFailed: true, canTry: true, primary: false }).text, 'Provo il server di riserva…', 'nome di default');
  // senza canTry (attesa prima di riprovare) resta «solo Baltico»; il server in avvio viene prima
  assert.equal(AL.noticeState({ ...base, worldFailed: true, canTry: false }).kind, 'world-down');
  assert.equal(AL.noticeState({ ...base, worldFailed: true, canTry: true, waking: true }).kind, 'waking');
  // anche il Baltico giù: all-down
  assert.equal(AL.noticeState({ ...base, worldFailed: true, balticFailed: true, canTry: true }).kind, 'all-down');
});

test('noticeState: nessun tipo o nessuno stato acceso (nothingOn) → solo [Togli filtri], mai [Allarga la vista]', () => {
  const n = AL.noticeState({ ...base, inView: 0, filtersOn: true, nothingOn: true });
  assert.equal(n.kind, 'empty-filters');
  assert.deepEqual(keys(n), ['clear-filters']);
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
  assert.equal(AL.noticeState({ online: false, worldFailed: true, lastDataAt: 'ieri' }).text, 'Sei offline: nessun dato è ancora arrivato.');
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

// --- Gruppo 5, lotto B, punto 79: risparmio dati ---------------------------------------------------------------------------
test('noticeState: risparmio dati (kind saver) dopo gli altri e prima di low-signal; [Aggiorna quest\'area] solo se i dati sono vecchi', () => {
  const on = { on: true, stale: false, at: T };
  const n = AL.noticeState({ ...base, saver: on });
  assert.equal(n.kind, 'saver');
  assert.equal(n.text, `Risparmio dati: navi delle ${hhmm(T)}.`);
  assert.deepEqual(keys(n), []);
  assert.deepEqual(AL.noticeState({ ...base, saver: { ...on, stale: true } }).actions, [{ key: 'refresh-area', label: 'Aggiorna quest\'area' }]);
  assert.equal(AL.noticeState({ ...base, saver: { ...on, at: null } }).text, 'Risparmio dati: nessuna nave scaricata ancora.');
  assert.equal(AL.noticeState({ ...base, saver: { ...on, on: false } }), null, 'spento: niente');
  // prima di low-signal, dopo tutti gli altri
  assert.equal(AL.noticeState({ ...base, saver: on, lowSignal: true }).kind, 'saver');
  assert.equal(AL.noticeState({ ...base, saver: on, inView: 0 }).kind, 'empty');
  assert.equal(AL.noticeState({ ...base, saver: on, online: false, worldFailed: true }).kind, 'offline');
  assert.equal(AL.noticeState({ ...base, saver: on, worldFailed: true }).kind, 'world-down');
});

test('saverSuggested: saveData o rete 2G/slow-2g (solo Chrome e Android); assente o 4g → no', () => {
  assert.equal(AL.saverSuggested({ saveData: true, effectiveType: '4g' }), true);
  assert.equal(AL.saverSuggested({ effectiveType: '2g' }), true);
  assert.equal(AL.saverSuggested({ effectiveType: 'slow-2g' }), true);
  assert.equal(AL.saverSuggested({ effectiveType: '4g', saveData: false }), false);
  assert.equal(AL.saverSuggested({ effectiveType: '3g' }), false);
  for (const c of [undefined, null, 5, 'x']) assert.equal(AL.saverSuggested(c), false);
});
