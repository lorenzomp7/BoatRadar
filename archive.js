// Archivio SQLite di navi, cambi, soste in porto e passaggi per cella (punti 100 e 102). Solo con ARCHIVE_FILE (sulla VM
// `/data/archive.sqlite`, volume `boatradar-data`): `node:sqlite` si carica solo quando si apre l'archivio, mai prima. Tutto
// quello che entra passa da una coda in memoria con tetto e si scrive ogni ARCHIVE_FLUSH_MS in una sola transazione: i
// messaggi AIS non toccano mai il disco. Se l'apertura fallisce l'archivio resta spento (`ok: false`, solo un codice, mai un
// percorso) e ogni metodo non fa niente: il server continua a funzionare come prima.
//   Archive: touch/position (coda), flush, clean (pulizia a blocchi), backup, loadStatic (dati statici al riavvio), storia e
//   viaggi (letture per le due API). Soste: PortIndex (porti di vendor/unlocode/porti.json in una griglia da 0,1°) e
//   la macchina pura stopStep/legStep (nessun timer, nessun I/O: testata con tracce sintetiche in test/soste.test.js).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const L = require('./public/ais-logic');
const rade = require('./rade');

const MIN = 60000, HOUR = 3600e3, DAY = 24 * HOUR, MB = 1024 * 1024;
const KN = 1852 / 3600;   // m/s per nodo
const finite = Number.isFinite;

// Valori di prova e di produzione: gli env di server.js (ARCHIVE_*) cambiano solo i giorni, il tetto di spazio, l'ora della
// pulizia e il periodo del flush (solo per i test)
const ARCHIVE_DEFAULTS = Object.freeze({
  flushMs: 30000,          // flush della coda
  seenStepMs: 10 * MIN,    // last_seen di una nave si riscrive al più ogni 10 min
  pendingMax: 200000,      // navi in coda al massimo
  passMax: 500000,         // coppie cella-nave al massimo in un'ora
  stateMax: 100000,        // stati delle soste in memoria
  naviDays: 365, cambiDays: 365, sosteDays: 365, passaggiDays: 30,
  maxMb: 2048,             // tetto di spazio: oltre, si tolgono le righe più vecchie fino al 90 %
  cleanHour: 3,            // ora UTC della pulizia e della copia di sicurezza
  stopMs: 20 * MIN,        // ferma da oltre 20 min entro enterM da un porto = sosta
  enterM: 3000, exitM: 5000, exitKn: 3,
  gapMs: 6 * HOUR,         // buco più lungo fra due posizioni di un viaggio: da lì «tratto non visto»
  legWriteMs: 10 * MIN,    // avanzamento del viaggio in corso scritto al più ogni 10 min per nave
  changeEveryMs: HOUR,     // un cambio per campo e per nave all'ora
  draughtStep: 0.1,        // pescaggio: cambio dal decimo di metro
  storiaMax: 50, viaggiMax: 10,
  flushMaxNavi: 2000,      // navi scritte al più per flush: il resto al flush dopo (il primo dopo un riavvio non blocca il server)
  finalMs: 6000,           // il flush finale (SIGTERM) scrive tutta la coda in più transazioni, ma si ferma dopo questo tempo
  countMaxMb: 256,         // oltre questa dimensione le righe per tabella non si contano (COUNT(*) sincroni): null in /api/status
  radeSoglia: rade.RADE_DEFAULTS.soglia,   // punto 98: peso minimo di una cella di zona (ARCHIVE_RADE_SOGLIA, solo test)
  radeNavi: rade.RADE_DEFAULTS.navi,      // punto 98: navi distinte (n) che una zona deve avere almeno (ARCHIVE_RADE_NAVI)
  radeStep: rade.RADE_DEFAULTS.stepCells, // unità di lavoro fra due cessioni al ricalcolo delle zone (solo test e misure)
  minPortM: rade.RADE_DEFAULTS.minPortM,   // zone e conteggi a meno di 8 km da un porto UN/LOCODE: niente
  celleMax: rade.RADE_DEFAULTS.celleMax,   // celle di sosta in tabella al massimo (ARCHIVE_CELLE_MAX)
  minWeight: rade.RADE_DEFAULTS.minWeight, // sotto questo peso (decaduto) la cella si toglie nella pulizia
  arrivalMs: 7 * DAY,      // pagina del porto, «in arrivo»: ETA fra adesso e adesso + 7 giorni (Q2)
  recentMs: DAY,           // pagina del porto, «partite di recente»: ultime 24 ore (Q1)
  portoMax: 200,           // righe per gruppo nella pagina del porto
  radeMax: 500,            // zone in una risposta di /api/rade
  radeHotMax: rade.RADE_DEFAULTS.hotMax, radeZonesMax: rade.RADE_DEFAULTS.zonesMax,   // celle calde e zone tenute al ricalcolo
});

// IMO segnaposto: cifre tutte uguali o una sequenza crescente o decrescente (1234567, 7654321, 1111111, 0000000)
const placeholderImo = imo => {
  const d = String(imo);
  if (!/^\d{7}$/.test(d)) return true;
  let up = true, down = true;
  for (let i = 0; i < 6; i++) { const x = d.charCodeAt(i + 1) - d.charCodeAt(i); if (x !== 1) up = false; if (x !== -1) down = false; }
  return /^(\d)\1{6}$/.test(d) || up || down;
};
const clean = v => (typeof v === 'string' ? v.trim() : '') || null;
const num = v => (typeof v === 'number' && finite(v) ? v : null);

// ---------------------------------------------------------------------------------------------------------------------
// Porti: indice a griglia da 0,1° sul file di UN/LOCODE della pagina (stesso decodePorts, stessi nomi della scheda)
// ---------------------------------------------------------------------------------------------------------------------
const CELL = 10, ROWS = 1801, COLS = 3600;   // celle per grado
class PortIndex {
  constructor(data) {
    this.data = data;
    this.size = data.size;
    this.grid = new Map();
    for (const p of data.byCode.values()) {
      const k = this._key(p.lat, p.lon);
      const l = this.grid.get(k);
      if (l) l.push(p); else this.grid.set(k, [p]);
    }
  }
  static fromFile(file) {
    try {
      const data = L.decodePorts(JSON.parse(fs.readFileSync(file, 'utf8')));
      return data && data.size > 0 ? new PortIndex(data) : null;
    } catch { return null; }
  }
  _key(lat, lon) {
    const r = Math.min(ROWS - 1, Math.max(0, Math.floor((lat + 90) * CELL)));
    const c = ((Math.floor((lon + 180) * CELL) % COLS) + COLS) % COLS;
    return r * COLS + c;
  }
  byCode(code) { return this.data.byCode.get(code) || null; }
  // Porto più vicino entro maxM metri: { code, name, cc, lat, lon, d } o null. Mai eccezioni.
  nearest(lat, lon, maxM) {
    if (!finite(lat) || !finite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !(maxM > 0)) return null;
    const r0 = Math.min(ROWS - 1, Math.max(0, Math.floor((lat + 90) * CELL)));
    const dr = Math.ceil(maxM / (111320 / CELL));
    const cos = Math.max(0.01, Math.cos(lat * Math.PI / 180));
    const dc = Math.min(COLS / 2, Math.ceil(maxM / (111320 * cos / CELL)));
    const c0 = Math.floor((lon + 180) * CELL);
    let best = null, bd = Infinity;
    for (let r = Math.max(0, r0 - dr); r <= Math.min(ROWS - 1, r0 + dr); r++) {
      for (let k = -dc; k <= dc; k++) {
        const list = this.grid.get(r * COLS + ((((c0 + k) % COLS) + COLS) % COLS));
        if (!list) continue;
        for (const p of list) {
          const d = L.distanceM({ lat, lon }, p);
          if (d != null && d < bd) { bd = d; best = p; }
        }
      }
    }
    return best && bd <= maxM ? { code: best.code, name: best.name, cc: best.cc, lat: best.lat, lon: best.lon, d: bd } : null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Soste: macchina pura. Una sosta si apre con una nave ferma (isStill) da oltre stopMs entro enterM da un porto, e si chiude
// quando la nave va oltre exitM dal punto del porto a più di exitKn (velocità dal messaggio o, se non disponibile, dalle
// ultime due posizioni). Fra due soste il viaggio in corso è il «leg»: distanza sui fix del campionatore della scia, buco
// più lungo fra due posizioni e ultima destinazione dichiarata in moto.
// ---------------------------------------------------------------------------------------------------------------------
const okFix = f => !!f && finite(f.t) && finite(f.lat) && finite(f.lon) && Math.abs(f.lat) <= 90 && Math.abs(f.lon) <= 180;
const point = f => ({ t: f.t, lat: f.lat, lon: f.lon, sog: f.sog, cog: f.cog, navStat: f.navStat });

// Viaggio in corso a partire da un fix di ancoraggio (l'ultimo fermo nel porto di partenza)
function newLeg(anchor, ref = null) {
  const a = point(anchor);
  return { st: { kept: a, prev: a, cand: null }, pos: a, last: a, dist: 0, gap: 0, dest: null, wrote: a.t, ref };
}
// Un passo del viaggio: distanza fra i fix conservati dal campionatore, buco massimo e ultima destinazione in moto. Mai eccezioni.
function legStep(leg, fix, destination, o = ARCHIVE_DEFAULTS) {
  if (!leg || !okFix(fix)) return leg;
  const dt = fix.t - leg.last.t;
  if (dt < 0) return leg;
  if (dt > leg.gap) leg.gap = dt;
  const r = L.sampleStep(leg.st, fix);
  leg.st = r.st;
  for (const k of r.keep) {
    const d = L.distanceM(leg.pos, k);
    if (d != null) leg.dist += d;
    leg.pos = k;
  }
  leg.last = point(fix);
  const dest = clean(destination);
  if (dest && !L.isStill(fix)) leg.dest = dest.slice(0, 64);
  return leg;
}
// totali di rada e banchina di una sosta aperta (null = divisione non nota)
const stopSnap = open => (open && finite(open.rada) && finite(open.banchina) ? { rada: Math.round(open.rada), banchina: Math.round(open.banchina) } : null);
const legSnap = leg => ({ dist: Math.round(leg.dist), gap: leg.gap, t: leg.last.t, lat: leg.last.lat, lon: leg.last.lon, dest: leg.dest });

// Stato di una nave. row = ultima sosta salvata (o null): aperta → si riprende aperta; chiusa con il viaggio salvato → si
// riprende il viaggio dall'ultima posizione nota (il buco del riavvio conta nel gap alla prima posizione nuova)
function newStopState(row) {
  const st = { open: null, run: null, lastStill: null, restored: false, prov: null, leg: null, prev: null };
  if (!row) return st;
  if (row.partenza == null) {
    st.open = { ref: { id: row.id }, code: row.porto, lat: row.lat, lon: row.lon, since: row.arrivo, wrote: row.leg_t != null ? row.leg_t : row.arrivo,
      // voce 49: rada e banchina riprese dalla riga (null = sosta di prima della divisione: resta non nota); il primo fix dopo il
      // riavvio non ha classe e quindi non si conta
      rada: finite(row.rada_ms) && finite(row.banchina_ms) ? row.rada_ms : null, banchina: finite(row.rada_ms) && finite(row.banchina_ms) ? row.banchina_ms : null,
      cls: null, lastT: null };
    // l'ultimo fix fermo scritto prima del riavvio (leg_t, leg_lat, leg_lon): è la partenza se il primo fix nuovo è già lontano
    if (row.leg_t != null && finite(row.leg_lat) && finite(row.leg_lon)) {
      st.lastStill = { t: row.leg_t, lat: row.leg_lat, lon: row.leg_lon, sog: 0, cog: 0, navStat: 5 };
      st.restored = true;
    }
  } else if (row.leg_t != null && finite(row.leg_lat) && finite(row.leg_lon)) {
    const leg = newLeg({ t: row.leg_t, lat: row.leg_lat, lon: row.leg_lon, sog: 102.3, navStat: 15 }, { id: row.id });
    leg.dist = row.leg_dist_m || 0;
    leg.gap = row.leg_gap_ms || 0;
    leg.dest = row.leg_dest || null;
    st.leg = leg;
  }
  return st;
}

// destinazione dichiarata → codice del porto, solo se la pagina la riconoscerebbe senza dubbi (stessa findPort della scheda)
function destCode(dest, ports, fix) {
  try {
    const r = L.findPort(dest, ports.data, { lat: fix.lat, lon: fix.lon }, { now: fix.t });
    return r && r.port && !r.doubt ? r.port.code : null;
  } catch { return null; }
}

// Chiude la sosta aperta: partenza = ultimo fix fermo entro exitM (anche quello scritto prima di un riavvio, e allora il viaggio
// è «tratto non visto»; senza nessun fermo noto, il primo fix fuori), mai dopo l'arrivo successivo (nextArrivo). Il viaggio
// riparte dall'ultimo fermo e prosegue dal viaggio provvisorio (st.prov: pochi numeri, non i fix) fatto avanzare finora.
function closeOpen(st, ctx, ev, cur, nextArrivo = null) {
  const o = ctx.o, open = st.open;
  let leg, partenza;
  if (st.lastStill) {
    leg = st.prov || newLeg(st.lastStill, open.ref);
    leg.ref = open.ref;
    if (st.restored) leg.gap = Math.max(leg.gap, o.gapMs + 1);
    partenza = st.lastStill.t;
  } else {
    leg = newLeg(cur || { t: open.since, lat: open.lat, lon: open.lon, sog: 0, navStat: 5 }, open.ref);
    leg.gap = o.gapMs + 1;
    partenza = cur ? cur.t : open.since;
  }
  if (nextArrivo != null && partenza > nextArrivo) partenza = nextArrivo;
  if (cur && st.lastStill) legStep(leg, cur, ctx.destination, o);
  ev.push({ kind: 'close', ref: open.ref, partenza, leg: legSnap(leg), stop: stopSnap(open) });
  leg.wrote = leg.last.t;
  st.leg = leg; st.open = null; st.lastStill = null; st.prov = null; st.restored = false;
  return leg;
}

// Un passo della macchina: muta lo stato e restituisce gli eventi { kind: 'open' | 'close' | 'leg', ref, … } da scrivere.
// ctx = { ports, o, destination }. Mai eccezioni (posizioni non valide o all'indietro: ignorate).
function stopStep(st, fix, ctx) {
  const ev = [];
  try {
    const { ports, o } = ctx;
    if (!ports || !okFix(fix) || (st.prev && fix.t < st.prev.t)) return ev;
    const still = L.isStill(fix);
    let closed = false;
    if (st.leg) legStep(st.leg, fix, ctx.destination, o);
    if (st.open) {
      const d = L.distanceM(fix, st.open);
      if (d != null && d <= o.exitM) {
        // voce 49: il tratto dal fix prima a questo si conta nella classe del fix prima (rada o banchina); un buco oltre gapMs no
        const op = st.open;
        if (op.cls && finite(op.lastT) && op.rada != null) {
          const dt = fix.t - op.lastT;
          if (dt > 0 && dt <= o.gapMs) op[op.cls] += dt;
        }
        op.cls = L.stopClass(fix, op, o.enterM); op.lastT = fix.t;
        if (still) {
          st.lastStill = point(fix); st.prov = null; st.restored = false;
          // l'ultimo fermo si scrive ogni legWriteMs nelle colonne leg_* della sosta aperta: serve se il server riparte
          if (fix.t - st.open.wrote >= o.legWriteMs) {
            ev.push({ kind: 'leg', ref: st.open.ref, leg: { dist: 0, gap: 0, t: fix.t, lat: fix.lat, lon: fix.lon, dest: null }, stop: stopSnap(st.open) });
            st.open.wrote = fix.t;
          }
        } else if (st.lastStill) {
          if (!st.prov) st.prov = newLeg(st.lastStill);
          legStep(st.prov, fix, ctx.destination, o);
        }
      } else {
        let kn = null;
        if (L.validSog(fix.sog)) kn = fix.sog;
        else if (st.prev && fix.t > st.prev.t) { const dd = L.distanceM(st.prev, fix); kn = dd == null ? null : dd / ((fix.t - st.prev.t) / 1000) / KN; }
        if (kn != null && kn > o.exitKn) { closeOpen(st, ctx, ev, fix); closed = true; }
      }
    }
    // fermo vicino a un porto: la sequenza parte dal primo fix fermo; la sosta si apre dopo stopMs
    if (still) {
      const near = ports.nearest(fix.lat, fix.lon, o.enterM);
      if (near) {
        if (!st.run || st.run.code !== near.code) {
          let snap = null;
          if (st.leg) { const dd = L.distanceM(st.leg.pos, fix); snap = { dist: st.leg.dist + (dd || 0), gap: st.leg.gap, dest: st.leg.dest }; }
          st.run = { code: near.code, port: near, since: fix.t, from: point(fix), snap };
        }
      } else st.run = null;
    } else st.run = null;
    const run = st.run;
    // con una sosta aperta e la nave entro exitM dal suo porto non se ne apre un'altra (porti a meno di 5 km l'uno dall'altro):
    // la sosta finisce solo con l'uscita oltre exitM a più di exitKn
    const inside = st.open && (L.distanceM(fix, st.open) ?? Infinity) <= o.exitM;
    if (run && fix.t - run.since > o.stopMs && !(st.open && st.open.code === run.code) && !inside) {
      let prevRef = null, snap = run.snap;
      if (st.open) { closeOpen(st, ctx, ev, null, run.from.t); closed = true; }
      if (st.leg) {
        prevRef = st.leg.ref;
        if (!snap) { const dd = L.distanceM(st.leg.pos, run.from); snap = { dist: st.leg.dist + (dd || 0), gap: Math.max(st.leg.gap, run.from.t - st.leg.last.t), dest: st.leg.dest }; }
      }
      // i primi stopMs minuti (dal primo fix fermo a questo) nella classe del primo fix fermo
      const first = L.stopClass(run.from, { code: run.code, lat: run.port.lat, lon: run.port.lon }, o.enterM), lead = Math.max(0, fix.t - run.from.t);
      const row = { porto: run.code, lat: run.port.lat, lon: run.port.lon, arrivo: run.from.t,
        rada_ms: first === 'rada' ? lead : 0, banchina_ms: first === 'rada' ? 0 : lead,
        dist_m: snap ? Math.round(snap.dist) : null, gap_ms: snap ? Math.max(0, snap.gap) : null,
        dest: snap ? snap.dest : null, dest_code: snap && snap.dest ? destCode(snap.dest, ports, fix) : null };
      const ref = { id: null };
      ev.push({ kind: 'open', ref, row, clear: prevRef });
      st.open = { ref, code: run.code, lat: run.port.lat, lon: run.port.lon, since: run.from.t,
        rada: row.rada_ms, banchina: row.banchina_ms, cls: L.stopClass(fix, { code: run.code, lat: run.port.lat, lon: run.port.lon }, o.enterM), lastT: fix.t };
      st.lastStill = point(fix); st.prov = null; st.restored = false; st.leg = null;
      st.open.wrote = fix.t;
      closed = true;
    }
    if (!closed && st.leg && st.leg.ref && fix.t - st.leg.wrote >= o.legWriteMs) {
      ev.push({ kind: 'leg', ref: st.leg.ref, leg: legSnap(st.leg) });
      st.leg.wrote = fix.t;
    }
    st.prev = point(fix);
  } catch { /* mai eccezioni */ }
  return ev;
}

// ---------------------------------------------------------------------------------------------------------------------
// Archivio
// ---------------------------------------------------------------------------------------------------------------------
const SCHEMA = `
CREATE TABLE IF NOT EXISTS navi (
  mmsi INTEGER PRIMARY KEY, name TEXT, imo INTEGER, callSign TEXT, shipType INTEGER, destination TEXT, draught REAL,
  length REAL, width REAL, eta TEXT, static_ts INTEGER, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS navi_imo ON navi (imo) WHERE imo IS NOT NULL;
CREATE INDEX IF NOT EXISTS navi_last_seen ON navi (last_seen);
CREATE TABLE IF NOT EXISTS cambi (
  id INTEGER PRIMARY KEY, mmsi INTEGER NOT NULL, t INTEGER NOT NULL,
  campo TEXT NOT NULL CHECK (campo IN ('nome', 'bandiera', 'destinazione', 'pescaggio')), prima TEXT, dopo TEXT);
CREATE INDEX IF NOT EXISTS cambi_mmsi_t ON cambi (mmsi, t);
CREATE INDEX IF NOT EXISTS cambi_t ON cambi (t);
CREATE TABLE IF NOT EXISTS soste (
  id INTEGER PRIMARY KEY, mmsi INTEGER NOT NULL, porto TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
  arrivo INTEGER NOT NULL, partenza INTEGER, dist_m INTEGER, gap_ms INTEGER, dest TEXT, dest_code TEXT,
  leg_dist_m INTEGER, leg_gap_ms INTEGER, leg_t INTEGER, leg_lat REAL, leg_lon REAL, leg_dest TEXT);
CREATE INDEX IF NOT EXISTS soste_mmsi_arrivo ON soste (mmsi, arrivo);
CREATE INDEX IF NOT EXISTS soste_arrivo ON soste (arrivo);
CREATE TABLE IF NOT EXISTS passaggi (
  ora INTEGER NOT NULL, cella INTEGER NOT NULL, navi INTEGER NOT NULL, PRIMARY KEY (ora, cella)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS celle_sosta (
  cella INTEGER PRIMARY KEY, w REAL NOT NULL, a REAL NOT NULL, m REAL NOT NULL, t INTEGER NOT NULL, n REAL NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS nave_cella (mmsi INTEGER PRIMARY KEY, cella INTEGER NOT NULL, t INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS pescaggi (
  id INTEGER PRIMARY KEY, mmsi INTEGER NOT NULL, t INTEGER NOT NULL, lat REAL, lon REAL, prima REAL NOT NULL, dopo REAL NOT NULL);
CREATE INDEX IF NOT EXISTS pescaggi_mmsi_t ON pescaggi (mmsi, t);
CREATE INDEX IF NOT EXISTS pescaggi_t ON pescaggi (t);`;
const TABLES = ['navi', 'cambi', 'soste', 'passaggi', 'celle_sosta', 'pescaggi'];
// Due riquadri si toccano? q = [minLon, minLat, maxLon, maxLat] (minLon > maxLon = attraverso l'antimeridiano), zb = [minLat, minLon,
// maxLat, maxLon] come il riquadro di una zona
function boxesMeet(q, zb) {
  if (q[3] < zb[0] || q[1] > zb[2]) return false;
  const segs = (lo, hi) => (lo <= hi ? [[Math.max(-180, lo), Math.min(180, hi)]] : [[Math.max(-180, lo), 180], [-180, Math.min(180, hi)]]);
  if (q[2] - q[0] >= 360) return true;
  for (const a of segs(q[0], q[2])) for (const b of segs(zb[1], zb[3])) if (a[0] <= b[1] && b[0] <= a[1]) return true;
  return false;
}
const BLOCK = 5000;
const QUARANTINES = 3;   // quarantene .bad-<ms> tenute
const tick = () => new Promise(resolve => setImmediate(resolve));

class Archive {
  constructor(file, opts = {}) {
    const o = { mkdir: true, portsFile: path.join(__dirname, 'vendor', 'unlocode', 'porti.json'), ...ARCHIVE_DEFAULTS };
    for (const [k, v] of Object.entries(opts || {})) if (v !== undefined) o[k] = v;
    this.o = o;
    this.file = file;
    this.ok = false; this.error = null; this.db = null; this.s = null;
    this.closed = false; this.ownsSignal = false;
    this.ports = opts && opts.ports !== undefined ? opts.ports : PortIndex.fromFile(o.portsFile);
    this.pending = new Map();      // mmsi → { first, last }
    this.known = new Map();        // mmsi → valori di riferimento per i cambi + last_seen scritto (potato come i dati statici, 48 h)
    this.ops = [];                 // eventi delle soste da scrivere
    this.draughts = [];            // voce 49: cambi di pescaggio da scrivere { mmsi, t, lat, lon, prima, dopo }
    this.lastDraught = new Map();  // mmsi → ultimo pescaggio visto (riferimento per i cambi, ordine = ultimo aggiornamento)
    this.states = new Map();       // mmsi → stato della macchina delle soste (ordine = ultima posizione)
    this.pass = { ora: null, set: new Set() };
    // punto 98 (rade.js): contatori delle navi ferme per cella da 500 m, zone e indice porti + zone per le soste; punto 70:
    // destinazioni dichiarate (mmsi → { text, etaKey, eta, code }, ordine = ultimo cambio) e indice inverso codice → MMSI
    this.counter = new rade.StillCounter({ bufMax: o.radeBufMax, shipMax: o.radeShipMax,
      lookup: mmsi => { const r = this.ok && this.s ? this.s.naveCella.get(mmsi) : null; return r ? Number(r.cella) : undefined; } });
    this.areas = this.ports ? new rade.AreaIndex(this.ports, new rade.ZoneIndex()) : null;
    this.zoneStat = { at: null, ms: null, error: null, cut: 0, hot: 0, hotCut: 0, maxSliceMs: null, slices: 0 };
    this.zoneBorn = new Map();     // id di zona → ora del primo ricalcolo in cui è comparso (stabilità degli id, solo in memoria)
    this.zonesBusy = null;
    this.arrivals = new Map();
    this.byDest = new Map();
    this.ready = [];               // ore finite da scrivere: { ora, cells: Map cella → navi }
    this.dropped = { pending: 0, pass: 0, ore: 0, pescaggi: 0 };   // ore: ore dei passaggi pronte oltre 48 h scartate
    this.evicted = 0; this.errors = 0;
    this.flushStat = { at: null, ms: null, maxMs: 0, n: 0 };
    this.rows = { navi: null, cambi: null, soste: null, passaggi: null, celle: null, pescaggi: null };
    this.quickCheck = null;
    this.cleanAt = null; this.backupAt = null; this.backupError = null;
    this.flushError = null; this.cleanError = null;
    try { this._open(); } catch (e) {
      this.ok = false;
      this.error = String((e && (e.code || e.name)) || 'errore');
      try { this.db && this.db.close(); } catch { /* già chiuso */ }
      this.db = null;
    }
  }

  // Apre il file. Un file danneggiato (SQLITE_CORRUPT o NOTADB, o quick_check diverso da ok) va in quarantena (.bad-<ms> con i suoi
  // -wal e -shm, al più 3) e si riparte dalla copia .backup se è valida, altrimenti da un archivio vuoto. quick_check costa circa
  // 8 s per GB e gira solo dopo una chiusura non pulita: segnale <file>.open rimasto o WAL non vuoto. Una versione nuova o un file
  // occupato non si toccano: ok false e un codice.
  _open() {
    let unclean = false;
    try {
      unclean = fs.existsSync(this.file + '.open');
      if (!unclean) { const w = fs.statSync(this.file + '-wal', { throwIfNoEntry: false }); unclean = !!(w && w.size > 0); }
    } catch { unclean = true; }
    // copia di -wal e -shm prima di aprire: chiudendo un file guasto SQLite li consuma, e in quarantena devono restare
    const pre = [];
    if (unclean) for (const x of ['-wal', '-shm']) { try { fs.copyFileSync(this.file + x, this.file + x + '.pre'); pre.push(x); } catch { /* non c'è */ } }
    const dropPre = () => { for (const x of pre) { try { fs.rmSync(this.file + x + '.pre', { force: true }); } catch { /* niente */ } } };
    try { this._openFile(unclean); this.quickCheck = unclean ? 'ok' : 'saltato'; dropPre(); } catch (e) {
      const bad = e && (e.errcode === 11 || e.errcode === 26 || e.code === 'archive-corrupt' || /malformed|not a database|corrupt/i.test(String(e.message)));
      if (!bad) { dropPre(); throw e; }
      try { this.db && this.db.close(); } catch { /* già chiuso */ }
      this.db = null;
      const rm = f => { try { fs.rmSync(f, { force: true }); } catch { /* niente */ } };
      this._quarantine(pre);
      this.quickCheck = 'quarantena';
      const bak = this.file + '.backup';
      if (fs.existsSync(bak)) {
        try {
          fs.copyFileSync(bak, this.file);
          this._openFile(true);
          this.quickCheck = 'quarantena+backup';
          dropPre();
          return;
        } catch {
          try { this.db && this.db.close(); } catch { /* già chiuso */ }
          this.db = null; rm(this.file); rm(this.file + '-wal'); rm(this.file + '-shm');
        }
      }
      this._openFile(false);
      dropPre();
    }
  }
  // Sposta il file guasto con -wal e -shm in <file>.bad-<ms> (mai sopra uno che c'è già) e tiene al più QUARANTINES quarantene
  _quarantine(pre) {
    const dir = path.dirname(this.file), base = path.basename(this.file) + '.bad-';
    let ms = Date.now(), bad = this.file + '.bad-' + ms;
    while (fs.existsSync(bad)) bad = this.file + '.bad-' + (++ms);
    for (const x of ['', '-wal', '-shm']) {
      try { fs.renameSync(this.file + x, bad + x); } catch { /* non c'è: si usa la copia fatta prima dell'apertura */
        if (pre && pre.includes(x)) { try { fs.renameSync(this.file + x + '.pre', bad + x); } catch { /* niente */ } }
      }
    }
    try {
      const all = fs.readdirSync(dir).filter(n => n.startsWith(base) && /^\d+$/.test(n.slice(base.length)))
        .sort((a, b) => Number(a.slice(base.length)) - Number(b.slice(base.length)));
      while (all.length > QUARANTINES) {
        const old = path.join(dir, all.shift());
        for (const x of ['', '-wal', '-shm']) { try { fs.rmSync(old + x, { force: true }); } catch { /* niente */ } }
      }
    } catch { /* cartella illeggibile */ }
  }
  _openFile(check) {
    const { DatabaseSync } = require('node:sqlite');   // solo qui: senza ARCHIVE_FILE non si carica mai
    if (this.o.mkdir) fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const db = new DatabaseSync(this.file);
    this.db = db;
    db.exec('PRAGMA locking_mode = EXCLUSIVE');
    const uv = db.prepare('PRAGMA user_version').get().user_version;
    if (uv > 1) { const e = new Error('versione'); e.code = 'archive-version'; throw e; }
    if (uv === 1 && check) {
      const qc = db.prepare('PRAGMA quick_check(1)').get();
      if (!qc || Object.values(qc)[0] !== 'ok') { const e = new Error('malformed'); e.code = 'archive-corrupt'; throw e; }
    }
    if (uv === 0) db.exec('PRAGMA auto_vacuum = INCREMENTAL');   // solo prima di creare le tabelle
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA cache_size = -8000');
    db.exec(SCHEMA);
    // archivio di prima della colonna n (navi distinte): ALTER TABLE solo se manca (le righe vecchie valgono 0 e ripartono dai nuovi conteggi)
    // e, solo quella volta, una stima prudente di n dal peso (w / 5, al più 3 navi, nell'unità dei punteggi: 3 × 2^((t − T0) / 30 giorni)):
    // le zone già nate non spariscono, una cella con poco peso non basta da sola
    if (!db.prepare('PRAGMA table_info(celle_sosta)').all().some(c => c.name === 'n')) {
      db.exec('ALTER TABLE celle_sosta ADD COLUMN n REAL NOT NULL DEFAULT 0');
      db.prepare('UPDATE celle_sosta SET n = MIN(w / 5.0, 3.0 * pow(2, (t - ?) / ?))').run(rade.T0, rade.HALF_LIFE_MS);
    }
    // voce 49: archivio di prima delle colonne rada_ms e banchina_ms delle soste: ALTER TABLE solo se mancano (NULL = divisione non nota)
    const sosteCols = db.prepare('PRAGMA table_info(soste)').all().map(c => c.name);
    for (const col of ['rada_ms', 'banchina_ms']) if (!sosteCols.includes(col)) db.exec(`ALTER TABLE soste ADD COLUMN ${col} INTEGER`);
    if (uv === 0) db.exec('PRAGMA user_version = 1');
    const p = sql => db.prepare(sql);
    this.s = {
      getNave: p('SELECT * FROM navi WHERE mmsi = ?'),
      upsert: p(`INSERT INTO navi (mmsi, name, imo, callSign, shipType, destination, draught, length, width, eta, static_ts, first_seen, last_seen)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(mmsi) DO UPDATE SET name = COALESCE(excluded.name, name), imo = COALESCE(excluded.imo, imo),
          callSign = COALESCE(excluded.callSign, callSign), shipType = COALESCE(excluded.shipType, shipType),
          destination = COALESCE(excluded.destination, destination), draught = COALESCE(excluded.draught, draught),
          length = COALESCE(excluded.length, length), width = COALESCE(excluded.width, width), eta = COALESCE(excluded.eta, eta),
          static_ts = COALESCE(excluded.static_ts, static_ts), first_seen = MIN(first_seen, excluded.first_seen),
          last_seen = MAX(last_seen, excluded.last_seen)`),
      sameImo: p('SELECT mmsi, name, callSign, length, width FROM navi WHERE imo = ? AND mmsi <> ? ORDER BY last_seen DESC LIMIT 1'),
      cambio: p('INSERT INTO cambi (mmsi, t, campo, prima, dopo) VALUES (?, ?, ?, ?, ?)'),
      pass: p('INSERT INTO passaggi (ora, cella, navi) VALUES (?, ?, ?) ON CONFLICT(ora, cella) DO UPDATE SET navi = navi + excluded.navi'),
      apri: p(`INSERT INTO soste (mmsi, porto, lat, lon, arrivo, partenza, dist_m, gap_ms, dest, dest_code, rada_ms, banchina_ms)
        VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`),
      // rada_ms e banchina_ms: COALESCE, così il viaggio fra due soste (che non li porta) non li tocca
      chiudi: p(`UPDATE soste SET partenza = ?, leg_dist_m = ?, leg_gap_ms = ?, leg_t = ?, leg_lat = ?, leg_lon = ?, leg_dest = ?,
        rada_ms = COALESCE(?, rada_ms), banchina_ms = COALESCE(?, banchina_ms) WHERE id = ?`),
      leg: p(`UPDATE soste SET leg_dist_m = ?, leg_gap_ms = ?, leg_t = ?, leg_lat = ?, leg_lon = ?, leg_dest = ?,
        rada_ms = COALESCE(?, rada_ms), banchina_ms = COALESCE(?, banchina_ms) WHERE id = ?`),
      pescIns: p('INSERT INTO pescaggi (mmsi, t, lat, lon, prima, dopo) VALUES (?, ?, ?, ?, ?, ?)'),
      // per sosta: il primo «prima» e l'ultimo «dopo» fra arrivo e fine, senza leggere tutte le righe (nessun tetto che tagli la sosta)
      pescFirst: p('SELECT prima FROM pescaggi WHERE mmsi = ? AND t >= ? AND t <= ? ORDER BY t, id LIMIT 1'),
      pescLast: p('SELECT dopo FROM pescaggi WHERE mmsi = ? AND t >= ? AND t <= ? ORDER BY t DESC, id DESC LIMIT 1'),
      legNull: p(`UPDATE soste SET leg_dist_m = NULL, leg_gap_ms = NULL, leg_t = NULL, leg_lat = NULL, leg_lon = NULL, leg_dest = NULL WHERE id = ?`),
      lastSosta: p('SELECT * FROM soste WHERE mmsi = ? ORDER BY arrivo DESC, id DESC LIMIT 1'),
      recenti: p('SELECT * FROM soste WHERE mmsi = ? ORDER BY arrivo DESC, id DESC LIMIT ?'),
      storia: p('SELECT first_seen, last_seen FROM navi WHERE mmsi = ?'),
      storiaCambi: p('SELECT t, campo, prima, dopo FROM cambi WHERE mmsi = ? ORDER BY t DESC, id DESC LIMIT ?'),
      statici: p('SELECT * FROM navi WHERE mmsi > ? AND static_ts >= ? ORDER BY mmsi LIMIT ?'),
      naveCella: p('SELECT cella FROM nave_cella WHERE mmsi = ?'),
      naveCellaUp: p('INSERT INTO nave_cella (mmsi, cella, t) VALUES (?, ?, ?) ON CONFLICT(mmsi) DO UPDATE SET cella = excluded.cella, t = excluded.t'),
      cellaGet: p('SELECT 1 FROM celle_sosta WHERE cella = ?'),
      cellaUp: p(`INSERT INTO celle_sosta (cella, w, a, m, n, t) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(cella) DO UPDATE SET w = w + excluded.w, a = a + excluded.a, m = m + excluded.m, n = n + excluded.n, t = MAX(t, excluded.t)`),
      celleBlocco: p('SELECT cella, w, a, m, n FROM celle_sosta WHERE cella > ? ORDER BY cella LIMIT ?'),
      sosteZone: p(`SELECT porto, COUNT(*) AS n, MIN(arrivo) AS first FROM soste WHERE porto >= 'Z0' AND porto < 'Z:' GROUP BY porto ORDER BY n DESC LIMIT 20000`),
      sostaPunto: p('SELECT lat, lon FROM soste WHERE porto = ? ORDER BY arrivo DESC LIMIT 1'),
      sosteAperte: p(`SELECT s.mmsi, s.arrivo, s.lat, s.lon, n.name, n.shipType FROM soste s LEFT JOIN navi n ON n.mmsi = s.mmsi
        WHERE s.porto = ? AND s.partenza IS NULL ORDER BY s.arrivo DESC LIMIT ?`),
      sostePartite: p(`SELECT s.mmsi, s.partenza, n.name, n.shipType FROM soste s LEFT JOIN navi n ON n.mmsi = s.mmsi
        WHERE s.porto = ? AND s.partenza >= ? ORDER BY s.partenza DESC LIMIT ?`),
    };
    this.ok = true;
    this._count();
    // segnale di apertura: resta se il processo muore senza close() (kill -9), così il riavvio controlla il file
    try { fs.writeFileSync(this.file + '.open', ''); this.ownsSignal = true; } catch { /* sola lettura: niente segnale */ }
  }

  // Dimensione in uso (pagine non libere), in byte
  _used() {
    const g = n => this.db.prepare(`PRAGMA ${n}`).get()[n];
    return (g('page_count') - g('freelist_count')) * g('page_size');
  }
  // Righe per tabella: solo con il file entro countMaxMb (oltre, COUNT(*) bloccherebbe il server per secondi): null in /api/status
  _count() {
    if (this._used() > this.o.countMaxMb * MB) { this.rows = { navi: null, cambi: null, soste: null, passaggi: null, celle: null, pescaggi: null }; return; }
    const one = t => this.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    for (const t of TABLES) this.rows[t === 'celle_sosta' ? 'celle' : t] = one(t);
  }

  // Una nave ha mandato un messaggio: in coda per il flush (al più una volta ogni seenStepMs, salvo la prima)
  touch(mmsi, now) {
    if (!this.ok || !finite(now)) return;
    const e = this.pending.get(mmsi);
    if (e) { e.last = now; return; }
    const k = this.known.get(mmsi);
    if (k && now - k.seen < this.o.seenStepMs) return;
    if (this.pending.size >= this.o.pendingMax) { this.dropped.pending++; return; }
    this.pending.set(mmsi, { first: now, last: now });
  }

  // Voce 49: il pescaggio dichiarato di una nave (da handle() solo quando cambia). Ogni cambio dal decimo di metro (draughtStep) è
  // una riga in coda con l'ora del messaggio e la posizione viva (pos = { lat, lon } o null); nessun limite orario. 0, null e valori
  // non validi non azzerano il riferimento; il primo valore di una nave è solo il riferimento (dai dati statici archiviati, se
  // ci sono). Mai eccezioni.
  draught(mmsi, value, t, pos) {
    if (!this.ok) return;
    try {
      if (typeof value !== 'number' || !finite(value) || value <= 0 || !finite(t)) return;
      let ref = this.lastDraught.get(mmsi);
      if (ref === undefined) {
        const k = this.known.get(mmsi);
        ref = k && k.name !== undefined && k.draught != null ? k.draught : undefined;
        if (ref === undefined) { const row = this.s.getNave.get(mmsi); ref = row && row.draught != null ? row.draught : null; }
      }
      const small = ref != null && Math.abs(value - ref) < this.o.draughtStep - 1e-9;
      if (!small) {   // il riferimento si sposta solo con un cambio vero (o con il primo valore)
        this.lastDraught.delete(mmsi);
        this.lastDraught.set(mmsi, value);
        while (this.lastDraught.size > this.o.stateMax) this.lastDraught.delete(this.lastDraught.keys().next().value);
      } else if (!this.lastDraught.has(mmsi)) this.lastDraught.set(mmsi, ref);
      if (ref == null || small) return;
      if (this.draughts.length >= this.o.pendingMax) { this.dropped.pescaggi++; return; }
      const ok = pos && finite(pos.lat) && finite(pos.lon);
      this.draughts.push({ mmsi, t: Math.round(t), lat: ok ? Math.round(pos.lat * 1e5) / 1e5 : null, lon: ok ? Math.round(pos.lon * 1e5) / 1e5 : null, prima: ref, dopo: value });
    } catch { this.errors++; }
  }

  // Una posizione accettata (non approssimata): passaggi per cella e macchina delle soste
  position(mmsi, fix, now, extra = {}) {
    if (!this.ok) return;
    try {
      if (!okFix(fix)) return;
      this._pass(mmsi, fix);
      this._count1(mmsi, fix);
      if (this.areas) this._stop(mmsi, fix, extra && extra.destination);
    } catch { this.errors++; }
  }
  // punto 98: la nave ferma conta al più una volta all'ora nella cella da 500 m, salvo entro minPortM da un porto (lì non nascono zone)
  _count1(mmsi, fix) {
    const near = this.ports ? f => !!this.ports.nearest(f.lat, f.lon, this.o.minPortM) : null;
    this.counter.add(mmsi, fix, near);
  }
  _pass(mmsi, fix) {
    const cell = L.cellId(fix.lat, fix.lon);
    if (cell == null) return;
    const ora = Math.floor(fix.t / HOUR), p = this.pass;
    if (p.ora == null) p.ora = ora;
    if (ora < p.ora) return;
    if (ora > p.ora) { this._closeHour(); p.ora = ora; }
    if (p.set.size >= this.o.passMax && !p.set.has(cell * 1e9 + mmsi)) { this.dropped.pass++; return; }
    p.set.add(cell * 1e9 + mmsi);
  }
  _closeHour() {
    const p = this.pass;
    if (p.ora != null && p.set.size) {
      const cells = new Map();
      for (const k of p.set) { const c = Math.floor(k / 1e9); cells.set(c, (cells.get(c) || 0) + 1); }
      this.ready.push({ ora: p.ora, cells });
      while (this.ready.length > 48) { this.ready.shift(); this.dropped.ore++; }
    }
    p.set = new Set();
  }
  _stop(mmsi, fix, destination) {
    let st = this.states.get(mmsi);
    if (st) this.states.delete(mmsi);
    else st = newStopState(this.s.lastSosta.get(mmsi));
    this.states.set(mmsi, st);
    while (this.states.size > this.o.stateMax) { this.states.delete(this.states.keys().next().value); this.evicted++; }
    const ev = stopStep(st, fix, { ports: this.areas, o: this.o, destination });
    for (const e of ev) {
      if (e.kind === 'leg' && this.ops.length >= this.o.pendingMax) { this.dropped.pending++; continue; }
      if (this.ops.length >= this.o.pendingMax * 4) { this.dropped.pending++; continue; }
      e.mmsi = mmsi;
      this.ops.push(e);
    }
  }

  // Scrive tutta la coda in una sola transazione. Con final anche l'ora dei passaggi in corso e l'avanzamento dei viaggi (alla
  // chiusura). Se la transazione fallisce: ROLLBACK, la coda resta com'è e riprova al flush dopo. → { ok, n, ms }
  flush(now, vessels, { final = false } = {}) {
    if (!final) return this._flush(now, vessels, false);
    // flush finale: tutta la coda, in più transazioni da flushMaxNavi navi, ma al più finalMs (poi il processo esce lo stesso)
    const t0 = performance.now();
    let r, n = 0;
    do { r = this._flush(now, vessels, true); n += r.n; } while (r.ok && (this.pending.size || this.ops.length || this.draughts.length || this.ready.length || this.counter.size || this.counter.pendingShips) && performance.now() - t0 < this.o.finalMs);
    return { ...r, n, ms: performance.now() - t0 };
  }
  _flush(now, vessels, final) {
    if (!this.ok) return { ok: false, n: 0, ms: 0 };
    const t0 = performance.now();
    try {
      if (final) {
        for (const [mmsi, st] of this.states) {
          if (st.leg && st.leg.ref && st.leg.last.t > st.leg.wrote) {
            this.ops.push({ kind: 'leg', ref: st.leg.ref, leg: legSnap(st.leg), mmsi });
            st.leg.wrote = st.leg.last.t;
          }
          if (st.open && st.lastStill && st.lastStill.t > st.open.wrote) {   // ultimo fermo di una sosta aperta (B4)
            this.ops.push({ kind: 'leg', ref: st.open.ref, leg: { dist: 0, gap: 0, t: st.lastStill.t, lat: st.lastStill.lat, lon: st.lastStill.lon, dest: null }, stop: stopSnap(st.open), mmsi });
            st.open.wrote = st.lastStill.t;
          }
        }
      }
      // l'ora dei passaggi in corso non si scrive nemmeno alla chiusura: al riavvio nella stessa ora si ripartirebbe da capo e
      // la stessa nave nella stessa cella si conterebbe due volte (si perde al più l'ora parziale, mai si conta doppio)
      // ogni transazione scrive al più flushMaxNavi navi, flushMaxNavi eventi delle soste e flushMaxNavi righe di passaggi (un'ora
      // pronta si può scrivere a pezzi: le celle scritte si tolgono dopo il COMMIT, mai due volte)
      const cap = this.o.flushMaxNavi, cellRows = [];
      for (const r of this.ready) { for (const [cella, navi] of r.cells) { if (cellRows.length >= cap) break; cellRows.push([r, cella, navi]); } if (cellRows.length >= cap) break; }
      const nOps = Math.min(this.ops.length, cap), nDr = Math.min(this.draughts.length, cap), entries = [];
      for (const e of this.pending) { if (entries.length >= cap) break; entries.push(e); }
      if (!entries.length && !nOps && !nDr && !cellRows.length && !this.ready.length && !this.counter.size && !this.counter.pendingShips) return { ok: true, n: 0, ms: 0 };
      const S = this.s, ids = new Map(), next = new Map();
      let nuove = 0, nCambi = 0, nSoste = 0, nCelle = 0;
      let taken = [], takenShips = [];   // punto 98: celle prese dalla coda, rimesse se la transazione fallisce
      this.db.exec('BEGIN');
      try {
        taken = this.counter.take(cap);
        takenShips = this.counter.takeShips(cap);
        for (const [mmsi, v] of takenShips) S.naveCellaUp.run(mmsi, v.cell, Math.round(v.t));
        for (const [cella, e] of taken) {
          if (!S.cellaGet.get(cella)) nCelle++;
          S.cellaUp.run(cella, e.w, e.a, e.m, e.n || 0, Math.round(e.t));
        }
        for (const [mmsi, e] of entries) {
          const v = vessels && typeof vessels.get === 'function' ? vessels.get(mmsi) : null;
          const r = this._writeShip(mmsi, e, v || {}, now, next);
          if (r.isNew) nuove++;
          nCambi += r.cambi;
        }
        for (const [r, cella, navi] of cellRows) S.pass.run(r.ora, cella, navi);
        for (let i = 0; i < nDr; i++) { const d = this.draughts[i]; S.pescIns.run(d.mmsi, d.t, d.lat, d.lon, d.prima, d.dopo); }
        for (let i = 0; i < nOps; i++) {
          const e = this.ops[i], idOf = ref => (ref ? (ref.id != null ? ref.id : ids.get(ref)) : null);
          if (e.kind === 'open') {
            const w = e.row, res = S.apri.run(e.mmsi, w.porto, w.lat, w.lon, w.arrivo, w.dist_m, w.gap_ms, w.dest, w.dest_code, w.rada_ms ?? null, w.banchina_ms ?? null);
            ids.set(e.ref, Number(res.lastInsertRowid)); nSoste++;
            const c = idOf(e.clear);
            if (c != null) S.legNull.run(c);
          } else if (e.kind === 'close') {
            const id = idOf(e.ref), g = e.leg;
            if (id != null) S.chiudi.run(e.partenza, g.dist, g.gap, g.t, g.lat, g.lon, g.dest, e.stop ? e.stop.rada : null, e.stop ? e.stop.banchina : null, id);
          } else if (e.kind === 'leg') {
            const id = idOf(e.ref), g = e.leg;
            if (id != null) S.leg.run(g.dist, g.gap, g.t, g.lat, g.lon, g.dest, e.stop ? e.stop.rada : null, e.stop ? e.stop.banchina : null, id);
          }
        }
        this.db.exec('COMMIT');
      } catch (err) {
        try { this.db.exec('ROLLBACK'); } catch { /* nessuna transazione aperta */ }
        this.counter.restore(taken); this.counter.restoreShips(takenShips);
        throw err;
      }
      // dopo il COMMIT: la memoria segue il disco
      for (const [ref, id] of ids) ref.id = id;
      for (const [mmsi, k] of next) { this.known.delete(mmsi); this.known.set(mmsi, k); }
      for (const [mmsi] of entries) this.pending.delete(mmsi);
      this.ops.splice(0, nOps);
      this.draughts.splice(0, nDr);
      if (finite(this.rows.pescaggi)) this.rows.pescaggi += nDr;
      for (const [r, cella] of cellRows) r.cells.delete(cella);
      this.ready = this.ready.filter(r => r.cells.size > 0);
      if (finite(this.rows.navi)) this.rows.navi += nuove;
      if (finite(this.rows.cambi)) this.rows.cambi += nCambi;
      if (finite(this.rows.soste)) this.rows.soste += nSoste;
      if (finite(this.rows.celle)) this.rows.celle += nCelle;
      if (finite(this.rows.passaggi)) this.rows.passaggi += cellRows.length;   // ore e celle scritte una volta sola: non c'è conflitto
      const old = now - 48 * HOUR;
      for (const [mmsi, k] of this.known) { if (k.seen >= old) break; this.known.delete(mmsi); }
      const ms = performance.now() - t0;
      const f = this.flushStat;
      f.at = now; f.ms = Math.round(ms * 10) / 10; f.maxMs = Math.max(f.maxMs, f.ms); f.n++;
      this.flushError = null;
      return { ok: true, n: entries.length, ms };
    } catch (err) {
      this.flushError = String((err && (err.code || err.name)) || 'errore');
      return { ok: false, n: 0, ms: performance.now() - t0 };
    }
  }

  // Scrive la riga di una nave e i suoi cambi; i valori di riferimento nuovi vanno in next (applicati dopo il COMMIT)
  _writeShip(mmsi, e, v, now, next) {
    const S = this.s, o = this.o;
    let k = this.known.get(mmsi), isNew = false;
    if (!k || k.name === undefined) {
      const row = S.getNave.get(mmsi);
      if (row) k = { seen: row.last_seen, name: row.name, destination: row.destination, draught: row.draught, imo: row.imo, chg: k ? k.chg : {} };
      else { isNew = true; k = { seen: 0, name: null, destination: null, draught: null, imo: null, chg: {} }; }
    }
    const name = clean(v.name), destination = clean(v.destination), draught = num(v.draught) > 0 ? v.draught : null;
    const imo = L.isIMO(v.imo) ? v.imo : null;
    const nk = { seen: e.last, name: k.name, destination: k.destination, draught: k.draught, imo: k.imo, chg: { ...k.chg } };
    let cambi = 0;
    const record = (campo, prima, dopo) => {
      if (isNew && campo !== 'bandiera') return;   // al primo avvistamento nessun cambio, salvo la bandiera (un MMSI nuovo con un IMO noto)
      const at = nk.chg[campo];
      if (at != null && now - at < o.changeEveryMs) return;   // un cambio per campo e per nave all'ora
      S.cambio.run(mmsi, now, campo, prima, dopo);
      nk.chg[campo] = now; cambi++;
    };
    if (name) { if (nk.name && nk.name !== name) record('nome', nk.name, name); nk.name = name; }
    if (destination) { if (nk.destination && nk.destination !== destination) record('destinazione', nk.destination, destination); nk.destination = destination; }
    if (draught != null) {
      if (nk.draught == null) nk.draught = draught;
      else if (Math.abs(draught - nk.draught) >= o.draughtStep - 1e-9) { record('pescaggio', String(nk.draught), String(draught)); nk.draught = draught; }
    }
    if (imo != null && imo !== nk.imo) {
      const other = placeholderImo(imo) ? null : S.sameImo.get(imo, mmsi);
      // solo un IMO vero (non un segnaposto) e la stessa nave anche per nome, nominativo o dimensioni: due navi diverse che
      // dichiarano lo stesso numero non sono un cambio di bandiera
      if (other && !placeholderImo(imo)) {
        const a = L.flagOf(other.mmsi), b = L.flagOf(mmsi);
        const same = (name && other.name === name) || (clean(v.callSign) && other.callSign === clean(v.callSign))
          || (num(v.length) && num(v.width) && other.length === v.length && other.width === v.width);
        if (a && b && a !== b && same) record('bandiera', a, b);
      }
      nk.imo = imo;
    }
    S.upsert.run(mmsi, name, imo, clean(v.callSign), Number.isInteger(v.shipType) ? v.shipType : null, destination, draught,
      num(v.length), num(v.width), v.eta && typeof v.eta === 'object' ? JSON.stringify(v.eta) : null, num(v.staticTs), e.first, e.last);
    next.set(mmsi, nk);
    return { isNew, cambi };
  }

  // Pulizia a blocchi di 5.000 righe (un setImmediate fra i blocchi, il server resta reattivo): per giorni, poi per spazio
  // (passaggi, cambi, soste, navi, le più vecchie prima, fino al 90 % del tetto), infine incremental_vacuum e checkpoint
  async clean(now) {
    if (!this.ok) return { deleted: 0 };
    const o = this.o, db = this.db;
    let deleted = 0;
    const del = async (sql, ...args) => {
      const st = db.prepare(sql);
      for (;;) {
        const r = Number(st.run(...args).changes);
        deleted += r;
        if (r < BLOCK) return;
        await tick();
      }
    };
    const old = days => Math.floor(now - days * DAY);
    try {
      await del('DELETE FROM navi WHERE mmsi IN (SELECT mmsi FROM navi WHERE last_seen < ? LIMIT ?)', old(o.naviDays), BLOCK);
      await del('DELETE FROM cambi WHERE id IN (SELECT id FROM cambi WHERE t < ? LIMIT ?)', old(o.cambiDays), BLOCK);
      await del('DELETE FROM pescaggi WHERE id IN (SELECT id FROM pescaggi WHERE t < ? LIMIT ?)', old(o.cambiDays), BLOCK);
      await del('DELETE FROM soste WHERE id IN (SELECT id FROM soste WHERE arrivo < ? LIMIT ?)', old(o.sosteDays), BLOCK);
      await del('DELETE FROM passaggi WHERE (ora, cella) IN (SELECT ora, cella FROM passaggi WHERE ora < ? LIMIT ?)', Math.floor(old(o.passaggiDays) / HOUR), BLOCK);
      // punto 98: celle di sosta sotto il peso minimo (decaduto) e oltre celleMax, le più leggere prima
      // l'indice sul peso (creato qui, una volta: su un archivio pieno la prima volta richiede un po') evita la scansione completa
      db.exec('CREATE INDEX IF NOT EXISTS celle_sosta_w ON celle_sosta (w)');
      // l'indice delle soste per porto e partenza (porto(): in porto e partite) si crea qui, non all'apertura: su un archivio
      // pieno la prima creazione richiede secondi e non deve bloccare l'avvio; senza, le query funzionano comunque (più lente)
      db.exec('CREATE INDEX IF NOT EXISTS soste_porto_partenza ON soste (porto, partenza)');
      await del('DELETE FROM nave_cella WHERE mmsi IN (SELECT mmsi FROM nave_cella WHERE t < ? LIMIT ?)', old(o.naviDays), BLOCK);
      await del('DELETE FROM celle_sosta WHERE cella IN (SELECT cella FROM celle_sosta WHERE w < ? LIMIT ?)',
        rade.scoreAt(now) * o.minWeight, BLOCK);
      let extra = db.prepare('SELECT COUNT(*) AS n FROM celle_sosta').get().n - o.celleMax;   // una volta sola, poi si scala
      while (extra > 0) {
        const r = Number(db.prepare('DELETE FROM celle_sosta WHERE cella IN (SELECT cella FROM celle_sosta ORDER BY w LIMIT ?)').run(Math.min(extra, BLOCK)).changes);
        deleted += r;
        extra -= r;
        if (!r) break;
        await tick();
      }
      const max = o.maxMb * MB;
      if (this._used() > max) {
        const target = max * 0.9;
        const order = [
          'DELETE FROM passaggi WHERE (ora, cella) IN (SELECT ora, cella FROM passaggi ORDER BY ora LIMIT ?)',
          'DELETE FROM celle_sosta WHERE cella IN (SELECT cella FROM celle_sosta ORDER BY w LIMIT ?)',
          'DELETE FROM cambi WHERE id IN (SELECT id FROM cambi ORDER BY t LIMIT ?)',
          'DELETE FROM pescaggi WHERE id IN (SELECT id FROM pescaggi ORDER BY t LIMIT ?)',
          'DELETE FROM soste WHERE id IN (SELECT id FROM soste ORDER BY arrivo LIMIT ?)',
          'DELETE FROM navi WHERE mmsi IN (SELECT mmsi FROM navi ORDER BY last_seen LIMIT ?)',
        ];
        for (const sql of order) {
          const st = db.prepare(sql);
          while (this._used() > target) {
            const r = Number(st.run(BLOCK).changes);
            deleted += r;
            if (!r) break;
            await tick();
          }
          if (this._used() <= target) break;
        }
      }
      // spazio ridato al file a blocchi, poi il WAL si svuota
      for (let i = 0; i < 1000; i++) {
        if (db.prepare('PRAGMA freelist_count').get().freelist_count === 0) break;
        db.exec('PRAGMA incremental_vacuum(2000)');
        await tick();
      }
      db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
      this._count();
      this.cleanAt = now;
      this.cleanError = null;
    } catch (err) {
      this.cleanError = String((err && (err.code || err.name)) || 'errore');
    }
    return { deleted };
  }

  // Copia di sicurezza: file.backup, scritta in file.backup.tmp e poi rinominata
  async backup(now) {
    if (!this.ok) return { ok: false };
    const tmp = this.file + '.backup.tmp';
    try {
      fs.rmSync(tmp, { force: true });   // resto di una copia interrotta
      const { backup } = require('node:sqlite');
      await backup(this.db, tmp, { rate: 100 });
      fs.renameSync(tmp, this.file + '.backup');
      this.backupAt = now; this.backupError = null;
      return { ok: true };
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* niente */ }
      this.backupError = String((err && (err.code || err.name)) || 'errore');
      return { ok: false };
    }
  }

  // Dati statici delle navi viste di recente (static_ts ≥ since), a blocchi di 1.000: [[mmsi, oggetto, last_seen], …]
  *loadStatic(since, block = 1000) {
    if (!this.ok) return;
    let last = 0;
    for (;;) {
      const rows = this.s.statici.all(last, since, block);
      if (!rows.length) return;
      yield rows.map(r => {
        // la cache dei valori di riferimento si riempie qui: il primo flush dopo il riavvio non rilegge le navi una per una
        if (!this.known.has(r.mmsi)) this.known.set(r.mmsi, { seen: r.last_seen, name: r.name, destination: r.destination, draught: r.draught, imo: r.imo, chg: {} });
        const x = {};
        for (const f of ['name', 'imo', 'callSign', 'shipType', 'destination', 'draught', 'length', 'width']) if (r[f] != null) x[f] = r[f];
        if (r.eta) { try { x.eta = JSON.parse(r.eta); } catch { /* ETA non leggibile: senza */ } }
        x.staticTs = r.static_ts;
        return [r.mmsi, x, r.last_seen];
      });
      last = rows[rows.length - 1].mmsi;
      if (rows.length < block) return;
    }
  }

  // /api/nave/<mmsi>/storia: prima e ultima volta vista e al più 50 cambi (i più recenti prima); null se la nave non c'è
  storia(mmsi) {
    if (!this.ok) return null;
    const r = this.s.storia.get(mmsi);
    if (!r) return null;
    return { first: r.first_seen, last: r.last_seen,
      cambi: this.s.storiaCambi.all(mmsi, this.o.storiaMax).map(c => [c.t, c.campo, c.prima, c.dopo]) };
  }

  // /api/nave/<mmsi>/viaggi: «in porto» (sosta aperta, posizione viva entro exitM dal porto), fino a 10 viaggi, i più recenti
  // prima, fra soste consecutive, e (voce 49) le ultime 10 soste con rada, banchina e carico. Per ogni sosta due query sui
  // pescaggi (primo e ultimo, senza tetto): contano solo i cambi fra arrivo e partenza (sosta aperta: fino ad adesso), da = «prima» del primo,
  // a = «dopo» dell'ultimo (loadKind di public/ais-logic.js). radaMs e banchinaMs null = sosta di prima della divisione.
  viaggi(mmsi, { pos, now = Date.now() } = {}) {
    if (!this.ok) return { inPort: null, viaggi: [], soste: [] };
    const o = this.o, rows = this.s.recenti.all(mmsi, o.viaggiMax + 1);
    const port = (code, row) => {
      // punto 98: «Z…» = rada o ormeggio dai dati (nessun paese; senza la zona nell'indice di adesso resta «zona di sosta»);
      // se l'id non c'è più (zona ricalcolata) si cerca la zona che contiene il punto della sosta
      if (/^Z\d/.test(code)) { const z = this.areas && (this.areas.zones.byCode(code) || (row && finite(row.lat) && finite(row.lon) ? this.areas.zones.at(row.lat, row.lon) : null)); return { code, name: z ? rade.zoneName(z) : rade.KIND_LABEL.sosta, cc: null, kind: z ? z.kind : 'sosta' }; }
      const p = this.ports && this.ports.byCode(code);
      return { code, name: p ? p.name : code, cc: code.slice(0, 2) };
    };
    const shown = rows.slice(0, o.viaggiMax);
    const extra = row => {
      const end = Math.floor(row.partenza == null ? now : row.partenza);
      let pesc = null;
      try {
        const first = this.s.pescFirst.get(mmsi, row.arrivo, end), last = first ? this.s.pescLast.get(mmsi, row.arrivo, end) : null;
        if (first && last) pesc = [first.prima, last.dopo];
      } catch { this.errors++; }
      return { radaMs: row.rada_ms ?? null, banchinaMs: row.banchina_ms ?? null, pesc, carico: pesc ? L.loadKind(pesc[0], pesc[1]) : null };
    };
    let inPort = null;
    const top = rows[0];
    if (top && top.partenza == null && pos && pos.live === true && finite(pos.lat) && finite(pos.lon)) {
      const d = L.distanceM(pos, top);
      if (d != null && d <= o.exitM) inPort = { ...port(top.porto, top), since: top.arrivo, ...extra(top) };
    }
    const viaggi = [];
    for (let i = 0; i + 1 < rows.length && viaggi.length < o.viaggiMax; i++) {
      const to = rows[i], from = rows[i + 1];
      if (from.partenza == null) continue;
      viaggi.push({ from: port(from.porto, from), to: port(to.porto, to), dep: from.partenza, arr: to.arrivo, durMs: to.arrivo - from.partenza,
        distM: to.dist_m, unseen: to.gap_ms == null || to.gap_ms > o.gapMs,
        dest: to.dest ? { text: to.dest, code: to.dest_code || null } : null });
    }
    const soste = shown.map(r => ({ ...port(r.porto, r), arr: r.arrivo, dep: r.partenza, ...extra(r) }));
    return { inPort, viaggi, soste };
  }

  // Voce 61: nome e tipo archiviati di navi non più in memoria (/api/replay), a blocchi di 500 MMSI → Map mmsi → { name, shipType }.
  // Testi ripuliti come quelli in memoria (cleanText). Mai eccezioni.
  naviInfo(mmsis) {
    const out = new Map();
    if (!this.ok || !Array.isArray(mmsis)) return out;
    try {
      const ids = [...new Set(mmsis.filter(m => Number.isInteger(m) && m > 0))];
      for (let i = 0; i < ids.length; i += 500) {
        const block = ids.slice(i, i + 500);
        for (const r of this.db.prepare(`SELECT mmsi, name, shipType FROM navi WHERE mmsi IN (${block.map(() => '?').join(',')})`).all(...block))
          out.set(r.mmsi, { name: typeof r.name === 'string' ? L.cleanText(r.name) || null : null, shipType: Number.isInteger(r.shipType) ? r.shipType : null });
      }
    } catch { this.errors++; }
    return out;
  }

  // Punto 98: ricalcola le zone dalla tabella celle_sosta (all'avvio e ogni giorno, dopo clean()). Legge a blocchi con un
  // setImmediate fra l'uno e l'altro, tiene solo le celle sopra soglia (peso decaduto a `now`), poi buildZonesAsync (cede ogni
  // radeStep unità di lavoro; `maxSliceMs` = il tratto più lungo fra due cessioni) e il nuovo indice per le soste. Gli id già dati
  // restano (known: zone di adesso e id delle soste, con i conteggi). Mai due insieme. → { zones }
  zones(now) {
    if (!this.ok || !this.ports) return Promise.resolve({ zones: 0 });
    if (this.zonesBusy) return this.zonesBusy;
    const t0 = performance.now(), o = this.o;
    this.zonesBusy = (async () => {
      try {
        let maxSlice = 0, slices = 0, t = performance.now();
        const cut = () => { const n = performance.now(); maxSlice = Math.max(maxSlice, n - t); slices++; };
        const hot = new Map();
        let last = -1;
        for (;;) {
          if (!this.ok) return { zones: 0 };
          t = performance.now();
          const rows = this.s.celleBlocco.all(last, BLOCK);
          for (const r of rows) {
            const w = rade.decayScore(r.w, now);
            if (w >= o.radeSoglia) hot.set(r.cella, { w, a: rade.decayScore(r.a, now), m: rade.decayScore(r.m, now), n: rade.decayScore(r.n || 0, now) });
          }
          cut();
          if (rows.length < BLOCK) break;
          last = rows[rows.length - 1].cella;
          await tick();
        }
        t = performance.now();
        const known = this._knownZones(now);
        const list = await rade.buildZonesAsync(hot, { soglia: o.radeSoglia, navi: o.radeNavi, ports: this.ports, minPortM: o.minPortM,
          hotMax: o.radeHotMax, zonesMax: o.radeZonesMax, known, every: o.radeStep }, { tick, onSlice: ms => { maxSlice = Math.max(maxSlice, ms); slices++; } });
        t = performance.now();
        const areas = new rade.AreaIndex(this.ports, new rade.ZoneIndex(list));
        cut();
        if (!this.ok) return { zones: 0 };
        this.areas = areas;
        const born = new Map();
        for (const z of list) born.set(z.id, this.zoneBorn.get(z.id) ?? now);
        this.zoneBorn = born;
        Object.assign(this.zoneStat, { at: now, ms: Math.round((performance.now() - t0) * 10) / 10, error: null, cut: list.cut, hot: hot.size,
          hotCut: list.hotCut, maxSliceMs: Math.round(maxSlice * 10) / 10, slices });
        return { zones: list.length };
      } catch (err) {
        this.zoneStat.error = String((err && (err.code || err.name)) || 'errore');
        return { zones: this.areas ? this.areas.zones.size : 0 };
      }
    })().finally(() => { this.zonesBusy = null; });
    return this.zonesBusy;
  }
  // Id di zona già dati → { cells, rank: [soste, −nascita] }: le zone di adesso (tutte le loro celle) e i codici Z delle soste (la
  // cella dell'id come àncora), così gli id restano anche dopo un riavvio. Più soste e nascita più vecchia vincono.
  _knownZones(now) {
    const known = new Map();
    try {
      for (const r of this.s.sosteZone.all()) {
        const cell = Number(String(r.porto).slice(1));
        if (rade.cellCenter(cell)) known.set(r.porto, { cells: new Set([cell]), soste: r.n, born: r.first });
      }
    } catch { /* senza soste: solo le zone di adesso */ }
    if (this.areas) {
      for (const z of this.areas.zones.list) {
        const k = known.get(z.id);
        const born = Math.min(this.zoneBorn.get(z.id) ?? now, k ? k.born : Infinity);
        known.set(z.id, { cells: z.cells, soste: k ? k.soste : 0, born });
      }
    }
    for (const k of known.values()) { k.rank = [k.soste, -k.born]; }
    return known;
  }
  // /api/rade: zone nel riquadro [minLon, minLat, maxLon, maxLat] (minLon > maxLon = attraverso l'antimeridiano; null = tutte),
  // al più radeMax, le più pesanti prima: [id, lat, lon, tipo, peso, minLat, minLon, maxLat, maxLon]
  rade(box, now) {
    if (!this.ok || !this.areas) return [];
    const pad = 0.1, b = Array.isArray(box) && box.length === 4 && box.every(finite) ? [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad] : null;
    const out = [];
    for (const z of this.areas.zones.list) {
      if (out.length >= this.o.radeMax) break;
      if (b && !boxesMeet(b, z.box)) continue;
      const r4 = x => Math.round(x * 1e4) / 1e4;
      out.push([z.id, r4(z.lat), r4(z.lon), z.kind, Math.round(z.w * 10) / 10, r4(z.box[0]), r4(z.box[1]), r4(z.box[2]), r4(z.box[3])]);
    }
    return out;
  }
  // Nome, paese e tipo di un porto o di una zona per la pagina del porto; null se il codice non è noto
  portInfo(code) {
    if (/^Z\d/.test(code)) {
      let z = this.areas && this.areas.zones.byCode(code);
      if (!z && this.ok && this.areas) {   // id non più in uso: la zona che contiene il punto dell'ultima sosta con quel codice
        const r = this.s.sostaPunto.get(code);
        if (r) z = this.areas.zones.at(r.lat, r.lon);
      }
      return z ? { code, name: rade.zoneName(z), cc: null, kind: z.kind } : null;
    }
    const p = this.ports && this.ports.byCode(code);
    return p ? { code, name: p.name, cc: p.cc, kind: null } : null;
  }

  // Punto 70: la destinazione dichiarata di una nave (cambia di rado). Risolta con la stessa findPort della scheda, solo senza
  // dubbi; indice inverso codice → MMSI per «in arrivo» senza scansioni. Senza cambio di testo o ETA non fa niente.
  destination(mmsi, dest, eta, pos, now) {
    if (!this.ok || !this.areas || !finite(now) || !pos || !finite(pos.lat) || !finite(pos.lon)) return;
    const text = clean(dest);
    const etaKey = eta && finite(eta.month) && finite(eta.day) ? `${eta.month}-${eta.day}-${eta.hour ?? ''}-${eta.minute ?? ''}` : '';
    const prev = this.arrivals.get(mmsi);
    if (prev && prev.text === text && prev.etaKey === etaKey) return;
    const code = text ? destCode(text, this.areas, { lat: pos.lat, lon: pos.lon, t: now }) : null;
    if (prev) { this.arrivals.delete(mmsi); this._unlink(prev.code, mmsi); }
    if (!text) return;
    this.arrivals.set(mmsi, { text, etaKey, eta: eta ? { month: eta.month, day: eta.day, hour: eta.hour ?? null, minute: eta.minute ?? null } : null, code });
    if (code) { let set = this.byDest.get(code); if (!set) this.byDest.set(code, set = new Set()); set.add(mmsi); }
    while (this.arrivals.size > this.o.stateMax) {
      const [old, e] = this.arrivals.entries().next().value;
      this.arrivals.delete(old); this._unlink(e.code, old);
    }
  }
  _unlink(code, mmsi) {
    if (!code) return;
    const set = this.byDest.get(code);
    if (set) { set.delete(mmsi); if (!set.size) this.byDest.delete(code); }
  }

  // Punti 38 e 70: la pagina di un porto (o di una rada): { inPort, departed, arriving, counts } con righe [mmsi, nome, tipo, ora]
  //  - inPort: soste aperte del codice con la posizione viva entro exitM dal punto della sosta (posOf(mmsi) → { lat, lon, live });
  //    ora = arrivo; le più recenti prima
  //  - departed: soste chiuse con partenza entro recentMs (24 h), una per nave, la più recente prima, senza chi è di nuovo in porto
  //  - arriving: navi con la destinazione risolta nel codice e l'ETA fra adesso e adesso + 7 giorni, posizione viva, non già in
  //    porto; ora = ETA in ms, la più vicina prima
  // al più max (200) righe per gruppo; counts = numero vero. infoOf(mmsi) → { name, shipType } dà nome e tipo della nave viva
  // (altrimenti quelli archiviati). Mai eccezioni.
  porto(code, now, { posOf, infoOf, recentMs = this.o.recentMs, max = this.o.portoMax } = {}) {
    const empty = { inPort: [], departed: [], arriving: [], counts: { inPort: 0, arriving: 0, departed: 0 } };
    if (!this.ok || !finite(now) || typeof code !== 'string') return empty;
    try {
      const o = this.o, info = (mmsi, row) => { const i = infoOf ? infoOf(mmsi) : null; return [i && i.name != null ? i.name : row.name ?? null, i && i.shipType != null ? i.shipType : row.shipType ?? null]; };
      const open = this.s.sosteAperte.all(code, 5000), openSet = new Set(open.map(r => r.mmsi));
      const inPort = [];
      for (const r of open) {
        const p = posOf ? posOf(r.mmsi) : null;
        if (!p || p.live !== true || !finite(p.lat) || !finite(p.lon)) continue;
        const d = L.distanceM(p, r);
        if (d == null || d > o.exitM) continue;
        inPort.push([r.mmsi, ...info(r.mmsi, r), r.arrivo]);
      }
      const departed = [], seen = new Set();
      for (const r of this.s.sostePartite.all(code, Math.floor(now - recentMs), 2000)) {
        if (seen.has(r.mmsi)) continue;
        seen.add(r.mmsi);
        if (!openSet.has(r.mmsi)) departed.push([r.mmsi, ...info(r.mmsi, r), r.partenza]);
      }
      const arriving = [], here = new Set(inPort.map(x => x[0]));
      for (const mmsi of this.byDest.get(code) || []) {
        const e = this.arrivals.get(mmsi), eta = e && e.eta ? L.etaTime(e.eta, now) : null;
        if (eta == null || eta < now || eta > now + o.arrivalMs || here.has(mmsi) || openSet.has(mmsi)) continue;
        const p = posOf ? posOf(mmsi) : null;
        if (!p || p.live !== true) continue;
        arriving.push([mmsi, ...info(mmsi, {}), eta]);
      }
      arriving.sort((a, b) => a[3] - b[3] || a[0] - b[0]);
      return { inPort: inPort.slice(0, max), departed: departed.slice(0, max), arriving: arriving.slice(0, max),
        counts: { inPort: inPort.length, arriving: arriving.length, departed: departed.length } };
    } catch { this.errors++; return empty; }
  }

  stats() {
    const r = { ok: this.ok, error: this.error, bytes: null, rows: { ...this.rows }, flush: { ...this.flushStat }, flushError: this.flushError,
      dropped: { ...this.dropped }, evicted: this.evicted, errors: this.errors,
      queued: { pending: this.pending.size, ops: this.ops.length, draughts: this.draughts.length, ore: this.ready.length, coppie: this.pass.set.size },
      quickCheck: this.quickCheck, states: this.states.size, cleanAt: this.cleanAt, cleanError: this.cleanError || null,
      backupAt: this.backupAt, backupError: this.backupError, ports: this.ports ? this.ports.size : 0,
      rade: { cells: this.rows.celle, buffer: this.counter.size, ships: this.counter.ships, dropped: this.counter.dropped,
        zones: this.areas ? this.areas.zones.size : 0, zonesAt: this.zoneStat.at, zonesMs: this.zoneStat.ms, zonesError: this.zoneStat.error, zonesCut: this.zoneStat.cut, hotCells: this.zoneStat.hot, hotCut: this.zoneStat.hotCut, zonesMaxSliceMs: this.zoneStat.maxSliceMs,
        arrivals: this.arrivals.size } };
    if (this.ok && !this.closed) { try { r.bytes = this._used(); } catch { /* chiuso */ } }
    return r;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.ok = false;
    if (this.db) { try { this.db.close(); } catch { /* già chiuso */ } }
    if (this.ownsSignal) { try { fs.rmSync(this.file + '.open', { force: true }); } catch { /* niente */ } this.ownsSignal = false; }
  }
}

function openArchive(file, opts) { return new Archive(file, opts); }

module.exports = { openArchive, Archive, ARCHIVE_DEFAULTS, PortIndex, stopStep, newStopState, newLeg, legStep };
