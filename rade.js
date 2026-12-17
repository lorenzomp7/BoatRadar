// Rade e ormeggi dai dati (punto 98): dove le navi stanno ferme per ore senza essere in un porto. Funzioni e classi pure, senza
// I/O né timer (l'archivio SQLite le usa in archive.js; test in test/rade.test.js e test/archivio-rade.test.js).
//   Celle: fasce di latitudine da 0,0045° (~500 m) e, per fascia, un numero di colonne proporzionale a cos(lat), così la
//   cella resta di circa 500 × 500 m a ogni latitudine. Id intero < 3,2e9 = fascia × 80.000 + colonna.
//   Contatori (StillCounter): per ogni nave ferma al più +1 all'ora, nella cella della sua posizione, con il decadimento
//   «a metà ogni 30 giorni» fatto SENZA aggiornamenti: ogni conteggio vale 2^((t − T0) / 30 g) e il peso di adesso è la somma
//   × 2^(−(adesso − T0) / 30 g). Regola «ferma» alla lettera della voce 98 (Q4 delle decisioni): sog < 0,5 oppure stato di
//   navigazione 1 (all'ancora) o 5 (ormeggiata); niente «sog < 3» (rischio annotato in deploy/README.md, «Archivio SQLite»).
//   Zone (buildZones): celle con peso ≥ soglia (5) più le loro 8 vicine, componenti connesse; tipo dai contatori a (ancora) e
//   m (ormeggio): rada, ormeggio, o «sosta» se pari o senza stato; scartate le zone con il centro entro 8 km da un porto
//   UN/LOCODE (Q3). AreaIndex avvolge PortIndex per la macchina delle soste di archive.js: prima il porto, poi la zona.
'use strict';
const L = require('./public/ais-logic');

const HOUR = 3600e3, DAY = 24 * HOUR;
const finite = Number.isFinite;
const BAND_DEG = 0.0045, BANDS = 40000, COLS_MAX = 80000, ID_MAX = BANDS * COLS_MAX;   // 3,2e9
const T0 = Date.UTC(2026, 0, 1);
const HALF_LIFE_MS = 30 * DAY;
const RADE_DEFAULTS = Object.freeze({
  soglia: 5,             // peso minimo di una cella per far parte di una zona
  minPortM: 8000,        // zone più vicine a un porto UN/LOCODE non fanno da area di sosta
  minWeight: 0.5,        // sotto questo peso la cella si toglie nella pulizia
  celleMax: 500000,      // celle in tabella al massimo
  bufMax: 100000,        // celle in coda in memoria al massimo
  shipMax: 200000,       // navi ricordate (ultima ora contata)
  hotMax: 30000,         // celle calde considerate al ricalcolo delle zone (le più pesanti): memoria e tempo sotto controllo
  zonesMax: 10000,       // zone tenute in memoria (le più pesanti)
});

const bandCols = band => Math.max(1, Math.floor(COLS_MAX * Math.cos((-90 + (band + 0.5) * BAND_DEG) * Math.PI / 180)));
function cell500(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !finite(lat) || !finite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const band = Math.min(BANDS - 1, Math.max(0, Math.floor((lat + 90) / BAND_DEG)));
  const n = bandCols(band);
  const col = Math.min(n - 1, Math.max(0, Math.floor((lon + 180) / 360 * n)));
  return band * COLS_MAX + col;
}
// → { lat, lon, band, col, n } (n = colonne della fascia) o null
function parts(id) {
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= ID_MAX) return null;
  const band = Math.floor(id / COLS_MAX), col = id - band * COLS_MAX, n = bandCols(band);
  if (col >= n) return null;
  return { band, col, n };
}
function cellCenter(id) {
  const p = parts(id);
  return p ? { lat: -90 + (p.band + 0.5) * BAND_DEG, lon: -180 + (p.col + 0.5) * 360 / p.n } : null;
}
// Le celle intorno: stessa fascia a destra e a sinistra (giro a 360°), e le tre sopra e le tre sotto trovate con la posizione
// geometrica (le colonne di fasce diverse non coincidono). Al più 8, mai la cella stessa.
function neighbors8(id) {
  const p = parts(id), c = cellCenter(id);
  if (!p) return [];
  const w = 360 / p.n, out = new Set();
  const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      let x;
      if (!dr) x = p.band * COLS_MAX + ((p.col + dc) % p.n + p.n) % p.n;
      else {
        const lat = c.lat + dr * BAND_DEG;
        if (Math.abs(lat) >= 90) continue;
        x = cell500(lat, wrap(c.lon + dc * w));
      }
      if (x != null && x !== id) out.add(x);
    }
  }
  return [...out];
}

// 'a' (all'ancora, navStat 1), 'm' (ormeggiata, navStat 5), 'o' (ferma per velocità, sog < 0,5) o null
function stillKind(fix) {
  if (!fix || typeof fix !== 'object') return null;
  if (fix.navStat === 1) return 'a';
  if (fix.navStat === 5) return 'm';
  return typeof fix.sog === 'number' && finite(fix.sog) && fix.sog >= 0 && fix.sog < 0.5 ? 'o' : null;
}

// Un conteggio al tempo t vale 2^((t − T0) / 30 g); il peso di adesso lo riporta a adesso. Mai NaN.
const scoreAt = t => Math.pow(2, (t - T0) / HALF_LIFE_MS);
const decayScore = (score, now) => (finite(score) && finite(now) ? score * Math.pow(2, -(now - T0) / HALF_LIFE_MS) : 0);

class StillCounter {
  constructor({ bufMax = RADE_DEFAULTS.bufMax, shipMax = RADE_DEFAULTS.shipMax } = {}) {
    this.bufMax = bufMax; this.shipMax = shipMax;
    this.last = new Map();   // mmsi → ultima ora contata (ordine = ultimo conteggio)
    this.buf = new Map();    // cella → { w, a, m, t } (punteggi, non pesi)
    this.dropped = 0;
  }
  get size() { return this.buf.size; }
  get ships() { return this.last.size; }
  // Una posizione accettata: conta se la nave è ferma e in quest'ora non è già stata contata. skip(fix, cella) → true = non
  // contare (es. cella vicina a un porto); l'ora risulta comunque presa. → true se contata
  add(mmsi, fix, skip) {
    const kind = stillKind(fix);
    if (!kind || !finite(fix.t)) return false;
    const hour = Math.floor(fix.t / HOUR), prev = this.last.get(mmsi);
    if (prev !== undefined && prev >= hour) return false;
    this.last.delete(mmsi); this.last.set(mmsi, hour);
    while (this.last.size > this.shipMax) this.last.delete(this.last.keys().next().value);
    const cell = cell500(fix.lat, fix.lon);
    if (cell == null || (skip && skip(fix, cell))) return false;
    let e = this.buf.get(cell);
    if (!e) {
      if (this.buf.size >= this.bufMax) { this.dropped++; return false; }
      e = { w: 0, a: 0, m: 0, t: 0 };
      this.buf.set(cell, e);
    }
    const s = scoreAt(fix.t);
    e.w += s;
    if (kind === 'a') e.a += s; else if (kind === 'm') e.m += s;
    if (fix.t > e.t) e.t = fix.t;
    return true;
  }
  // Toglie dalla coda fino a max celle → [[cella, { w, a, m, t }]]
  take(max) {
    const out = [];
    for (const [cell, e] of this.buf) { if (out.length >= max) break; out.push([cell, e]); }
    for (const [cell] of out) this.buf.delete(cell);
    return out;
  }
  // Rimette in coda celle prese e non scritte (transazione fallita): si sommano a quelle arrivate nel frattempo
  restore(list) {
    for (const [cell, e] of list) {
      const x = this.buf.get(cell);
      if (x) { x.w += e.w; x.a += e.a; x.m += e.m; if (e.t > x.t) x.t = e.t; }
      else if (this.buf.size < this.bufMax) this.buf.set(cell, { ...e });
      else this.dropped++;
    }
  }
}

const KIND_LABEL = { rada: 'Rada', ormeggio: 'Ormeggio', sosta: 'Zona di sosta' };
const dm = (x, pos, neg) => `${Math.abs(x).toFixed(2).replace('.', ',')}° ${x >= 0 ? pos : neg}`;
function zoneName(z) {
  return `${KIND_LABEL[z.kind] || KIND_LABEL.sosta} ${dm(z.lat, 'N', 'S')} ${dm(z.lon, 'E', 'O')}`;
}

// cells: Map o elenco di [cella, { w, a, m }] con i PESI di adesso. → zone [{ id, kind, lat, lon, w, a, m, hot, cells (Set),
// box [minLat, minLon, maxLat, maxLon] (minLon > maxLon attraverso l'antimeridiano) }], le più pesanti prima
function buildZones(cells, { soglia = RADE_DEFAULTS.soglia, ports = null, minPortM = RADE_DEFAULTS.minPortM, hotMax = RADE_DEFAULTS.hotMax,
  zonesMax = RADE_DEFAULTS.zonesMax } = {}) {
  let list = [];
  for (const [id, e] of cells || []) if (e && finite(e.w) && e.w >= soglia && parts(id)) list.push([id, e]);
  if (list.length > hotMax) list = list.sort((x, y) => y[1].w - x[1].w || x[0] - y[0]).slice(0, hotMax);   // le più pesanti
  const hot = new Map(list);
  const nb = new Map(), nbOf = id => { let n = nb.get(id); if (!n) { n = neighbors8(id); nb.set(id, n); } return n; };
  const all = new Set();
  for (const id of hot.keys()) { all.add(id); for (const n of nbOf(id)) all.add(n); }
  const seen = new Set(), zones = [];
  for (const start of all) {
    if (seen.has(start)) continue;
    const comp = new Set([start]), queue = [start];
    seen.add(start);
    while (queue.length) {
      const id = queue.pop();
      for (const n of nbOf(id)) if (all.has(n) && !seen.has(n)) { seen.add(n); comp.add(n); queue.push(n); }
    }
    let best = null, a = 0, m = 0, w = 0, nHot = 0;
    for (const id of comp) {
      const e = hot.get(id);
      if (!e) continue;
      nHot++; w += e.w; a += e.a || 0; m += e.m || 0;
      if (best == null || e.w > hot.get(best).w || (e.w === hot.get(best).w && id < best)) best = id;
    }
    if (best == null) continue;   // una componente di sole vicine non nasce (ogni vicina è di una cella calda)
    const ref = cellCenter(best);
    let sx = 0, sy = 0, minLat = 90, maxLat = -90, minLon = Infinity, maxLon = -Infinity;
    const rel = lon => ((lon - ref.lon + 540) % 360 + 360) % 360 - 180;
    for (const id of comp) {
      const c = cellCenter(id), p = parts(id), e = hot.get(id), hw = 180 / p.n;
      if (e) { sx += e.w * rel(c.lon); sy += e.w * c.lat; }
      minLat = Math.min(minLat, c.lat - BAND_DEG / 2); maxLat = Math.max(maxLat, c.lat + BAND_DEG / 2);
      minLon = Math.min(minLon, rel(c.lon) - hw); maxLon = Math.max(maxLon, rel(c.lon) + hw);
    }
    const norm = lon => ((ref.lon + lon + 540) % 360 + 360) % 360 - 180;
    const lat = Math.max(-90, Math.min(90, sy / w)), lon = norm(sx / w);
    if (ports && ports.nearest(lat, lon, minPortM)) continue;
    const kind = a > m ? 'rada' : m > a ? 'ormeggio' : 'sosta';
    zones.push({ id: 'Z' + best, kind, lat, lon, w, a, m, hot: nHot, cells: comp,
      box: [Math.max(-90, minLat), norm(minLon), Math.min(90, maxLat), norm(maxLon)] });
  }
  zones.sort((x, y) => y.w - x.w || (x.id < y.id ? -1 : 1));
  // zone oltre il tetto: non entrano nell'indice; il numero sta in `cut`, non enumerabile (l'elenco resta un array normale)
  Object.defineProperty(zones, 'cut', { value: Math.max(0, zones.length - zonesMax), enumerable: false });
  if (zones.cut) zones.length = zonesMax;
  return zones;
}

class ZoneIndex {
  constructor(zones = []) {
    this.list = zones;
    this.byId = new Map();
    this.byCell = new Map();
    for (const z of zones) { this.byId.set(z.id, z); for (const c of z.cells) this.byCell.set(c, z); }
  }
  get size() { return this.list.length; }
  at(lat, lon) { const c = cell500(lat, lon); return c == null ? null : this.byCell.get(c) || null; }
  byCode(code) { return this.byId.get(code) || null; }
}

// Avvolge PortIndex per la macchina delle soste: nearest() dà prima il porto entro maxM, altrimenti la zona che contiene il
// punto (stessa forma { code, name, cc, lat, lon, d }, con cc null, kind e zone: true); data, size e byCode passano.
class AreaIndex {
  constructor(ports, zones = new ZoneIndex()) { this.ports = ports; this.zones = zones; }
  get data() { return this.ports.data; }
  get size() { return this.ports.size; }
  byCode(code) { return typeof code === 'string' && /^Z\d/.test(code) ? this.zones.byCode(code) : this.ports.byCode(code); }
  nearest(lat, lon, maxM) {
    const p = this.ports.nearest(lat, lon, maxM);
    if (p) return p;
    const z = this.zones.at(lat, lon);
    if (!z) return null;
    return { code: z.id, name: zoneName(z), cc: null, lat: z.lat, lon: z.lon, d: L.distanceM({ lat, lon }, z) ?? 0, kind: z.kind, zone: true };
  }
}

module.exports = { cell500, cellCenter, neighbors8, stillKind, StillCounter, scoreAt, decayScore, buildZones, zoneName, ZoneIndex, AreaIndex,
  RADE_DEFAULTS, T0, HALF_LIFE_MS, KIND_LABEL };
