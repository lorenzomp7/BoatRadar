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

// Riquadro esterno: box allargato di frac per lato (almeno minDeg), dove una nave cambiata ma fuori dal riquadro è
// probabilmente appena uscita dalla vista (in 10 min una nave a 20 kn fa circa 0,1°). Longitudini riportate in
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

// Posizioni tolte dalla pulizia periodica di server.js: mmsi → { t (ora della fine, expiresAt), lat, lon }. since(t, box):
// MMSI tolti da t in poi (incluso) con l'ultima posizione nel riquadro; prune(before) toglie quelli prima di before
// (oltre DELTA_MAX_MS nessun since li chiede). Una nave tolta di nuovo tiene la rimozione più recente.
class RemovedLog {
  constructor() { this.map = new Map(); }
  add(mmsi, t, lat, lon) { this.map.delete(mmsi); this.map.set(mmsi, { t, lat, lon }); }
  since(t, box) {
    const out = [];
    for (const [mmsi, e] of this.map) if (e.t >= t && inBox(box, e)) out.push(mmsi);
    return out;
  }
  prune(before) { for (const [mmsi, e] of this.map) if (e.t < before) this.map.delete(mmsi); }
  get size() { return this.map.size; }
}

module.exports = { inBox, outerBox, deltaSelect, RemovedLog };
