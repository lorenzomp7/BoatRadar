// BoatRadar: aggiornamenti incrementali di /api/locations (lotto C, punti 21 e 66). Funzioni pure, senza stato del
// server: server.js passa le posizioni in memoria e le funzioni che le giudicano (scadenza, filtro, ultimo cambio).
// Con fmt=2&since=<time della risposta precedente>&boot=<BOOT> la pagina riceve solo le navi cambiate da since nella sua
// vista (rows) e quelle da togliere (removed): uscite dalla vista o dal filtro, scadute fra since e now, tolte dalla
// pulizia periodica (RemovedLog). Test in test/delta.test.js e test/delta-server.test.js.
'use strict';

// bbox = [minLon, minLat, maxLon, maxLat]; minLon > maxLon = attraversa l'antimeridiano; null = tutto il mondo
function inBox(box, p) {
  if (!box) return true;
  const [w, s, e, n] = box;
  if (p.lat < s || p.lat > n) return false;
  return w <= e ? p.lon >= w && p.lon <= e : p.lon >= w || p.lon <= e;
}

// Riquadro allargato: box + frac per lato (almeno minDeg). server.js usa outerFor e logBoxFor qui sotto (frac 0, margini
// legati a JUMP_DEG: revisioni 1 e 9); i default (10 %, almeno 0,1°) restano per chi la chiama senza opzioni. Longitudini riportate in
// [-180, 180] (un bordo oltre 180 fa attraversare l'antimeridiano), latitudini entro ±90; un giro intero = [-180, 180].
function outerBox(box, { frac = 0.1, minDeg = 0.1 } = {}) {
  if (!box) return null;
  const [w, s, e, n] = box;
  const width = w <= e ? e - w : e - w + 360;
  const dLon = Math.max(width * frac, minDeg), dLat = Math.max((n - s) * frac, minDeg);
  const lat = [Math.max(-90, s - dLat), Math.min(90, n + dLat)];
  if (width + 2 * dLon >= 360) return [-180, lat[0], 180, lat[1]];
  const norm = x => (x < -180 ? x + 360 : x > 180 ? x - 360 : x);
  return [norm(w - dLon), lat[0], norm(e + dLon), lat[1]];
}

// Navi da mandare in un delta. entries: [mmsi, p] (p = { lat, lon, ts, … }); box e outer: riquadro e riquadro esterno;
// since, now: ms del server; limit: oltre limit navi nel riquadro la risposta sarebbe un campione (sampled: niente delta,
// la pagina riceve la risposta completa); endOf(p, mmsi): ora in cui la posizione smette di valere (scadenza, o ts + seen);
// passes(mmsi, p): filtro; changedAt(mmsi, p): ultimo cambio (posizione o dati statici; default p.ts).
// → { rows: [[mmsi, p]] cambiate da since (incluso), dentro il riquadro, valide e che passano; removed: [mmsi] cambiate
// nel riquadro esterno ma fuori dal riquadro o che non passano più, più quelle nel riquadro la cui fine cade fra since e
// now (mai uno stesso MMSI nei due elenchi); total: navi nel riquadro valide che passano; sampled }. Con un campione il
// conteggio si ferma appena total supera limit (total = limit + 1): la risposta completa lo ricalcola.
function deltaSelect(entries, { box = null, outer = null, since, now, limit = Infinity, endOf, passes = () => true,
  changedAt = (mmsi, p) => p.ts } = {}) {
  const rows = [], removed = [];
  let total = 0;
  for (const [mmsi, p] of entries) {
    const inside = inBox(box, p);
    if (!inside && !inBox(outer, p)) continue;
    const end = endOf(p, mmsi), live = now <= end;
    const ok = live && passes(mmsi, p);
    if (inside && ok && ++total > limit) return { rows: [], removed: [], total, sampled: true };   // campione: basta contare
    if (changedAt(mmsi, p) >= since) {
      if (inside && ok) rows.push([mmsi, p]); else removed.push(mmsi);
    } else if (inside && !live && end >= since) removed.push(mmsi);
  }
  return { rows, removed, total, sampled: false };
}

// Revisione 1: nave che salta lontano. Ogni posizione tiene un'ancora (la posizione da cui si misura lo spostamento):
// finché la nave resta entro JUMP_DEG dall'ancora (in gradi, per latitudine e longitudine, come i riquadri) non succede
// niente; uscendone l'ancora va nel registro delle tolte (RemovedLog, con l'ora del cambio) e la posizione nuova diventa
// l'ancora. Invariante: la posizione è sempre entro JUMP_DEG dalla sua ancora. Così una nave che la pagina aveva nel
// riquadro (posizione all'ora since) e che ora è fuori o è ancora entro 2 × JUMP_DEG da dove era (riquadro esterno di
// outerFor: deltaSelect la manda in removed), o ha lasciato dopo since l'ancora che aveva a since, entro JUMP_DEG dalla
// posizione della pagina (riquadro del registro logBoxFor). Vale per salti confermati, posizioni dopo una lunga pausa e
// catene di passi, a qualunque velocità; il riquadro esterno resta stretto anche nei porti affollati (revisione 9).
const JUMP_DEG = 0.01;   // circa 1,1 km di latitudine: una nave a 12 kn lascia l'ancora ogni 3 min circa
const lonDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
// → { anchor, left }: left = ancora lasciata (da registrare) o null; senza ancora la posizione diventa l'ancora
function anchorMove(anchor, p, deg = JUMP_DEG) {
  if (!anchor) return { anchor: { lat: p.lat, lon: p.lon }, left: null };
  if (Math.abs(p.lat - anchor.lat) <= deg && lonDiff(p.lon, anchor.lon) <= deg) return { anchor, left: null };
  return { anchor: { lat: p.lat, lon: p.lon }, left: anchor };
}
const outerFor = box => outerBox(box, { frac: 0, minDeg: 2 * JUMP_DEG });   // riquadro esterno di deltaSelect
const logBoxFor = box => outerBox(box, { frac: 0, minDeg: JUMP_DEG });      // riquadro per RemovedLog.since

// Posizioni tolte: dalla pulizia periodica di server.js (t = ora della fine, expiresAt, con l'ultima posizione) e ancore
// lasciate (revisione 1, t = ora del cambio). mmsi → [{ t, lat, lon }]: ogni voce della finestra resta (una nave che
// salta due volte ha due voci: la prima, nel riquadro, non va persa). since(t, box): MMSI con almeno una voce da t in poi
// (incluso) nel riquadro; prune(before) toglie le voci prima di before (oltre DELTA_MAX_MS nessun since le chiede).
// size = voci, ships = navi.
class RemovedLog {
  constructor() { this.map = new Map(); this.entries = 0; }
  add(mmsi, t, lat, lon) {
    const list = this.map.get(mmsi);
    if (list) list.push({ t, lat, lon }); else this.map.set(mmsi, [{ t, lat, lon }]);
    this.entries++;
  }
  since(t, box) {
    const out = [];
    for (const [mmsi, list] of this.map) if (list.some(e => e.t >= t && inBox(box, e))) out.push(mmsi);
    return out;
  }
  prune(before) {
    for (const [mmsi, list] of this.map) {
      const keep = list.filter(e => e.t >= before);
      this.entries -= list.length - keep.length;
      if (!keep.length) this.map.delete(mmsi); else if (keep.length < list.length) this.map.set(mmsi, keep);
    }
  }
  get size() { return this.entries; }
  get ships() { return this.map.size; }
}

module.exports = { inBox, outerBox, deltaSelect, RemovedLog, JUMP_DEG, anchorMove, outerFor, logBoxFor };
