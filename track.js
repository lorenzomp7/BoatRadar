// BoatRadar, lotto A (media-3, punti 20, 65, 45): storico in memoria del server. Funzioni e classi pure (nessuna rete,
// nessun timer): server.js le usa per la scia della nave scelta (/api/track) e le navi sparite (/api/ghosts).
// Test in test/track.test.js e test/sparite-logica.test.js; misure con tools/carico.js --scia / --fantasmi.
'use strict';
const { SAMPLER, sampleStep } = require('./public/ais-logic');

// Un fix = 4 interi in un Int32Array: secondi dal 14 nov 2023 (T0_SEC, fino al 2091), lat e lon × 1e5 (1,1 m), velocità
// × 10 (10 bit, 1023 = n.d.) e rotta × 10 (12 bit dal bit 11, 3600 = n.d.). 16 byte per fix.
const T0_SEC = 1_700_000_000;
const SOG_ND = 1023, COG_ND = 3600;
const validSog = s => typeof s === 'number' && s >= 0 && s < 102.3;
const validCog = c => typeof c === 'number' && c >= 0 && c < 360;
function packFix(f, a, i) {
  a[i] = Math.floor(f.t / 1000) - T0_SEC;
  a[i + 1] = Math.round(f.lat * 1e5);
  a[i + 2] = Math.round(f.lon * 1e5);
  const sog = validSog(f.sog) ? Math.min(1022, Math.round(f.sog * 10)) : SOG_ND;
  const cog = validCog(f.cog) ? Math.round(f.cog * 10) % 3600 : COG_ND;
  a[i + 3] = sog | cog << 11;
}
function unpackFix(a, i) {
  const s = a[i + 3] & 0x7ff, c = a[i + 3] >>> 11;
  return { t: (a[i] + T0_SEC) * 1000, lat: a[i + 1] / 1e5, lon: a[i + 2] / 1e5,
    sog: s === SOG_ND ? null : s / 10, cog: c === COG_ND ? null : c / 10 };
}

// Capacità del buffer di una nave (fix): cresce solo quando si riempie, così le navi ferme (un fix ogni 6 h) restano piccole.
// maxFixes (TRACK_MAX_FIXES di server.js, revisione del lotto A, 6) la ferma prima di 60: su Render 32.
const CAPACITIES = [4, 8, 16, 32, 60];
const EXTRA = 2;          // slot in più per nave: report precedente e candidato all'accostata (sampleStep)
// byte fissi per nave oltre agli slot (oggetto, Int32Array e ArrayBuffer, voce della Map): ~250 B misurati con
// tools/carico.js (revisione del lotto A, 8: riga «dopo punti 20, 65, 45», +0,27 MB ogni 1000 navi con un buffer da 4 fix)
const SHIP_BYTES = 250;

// Scie di tutte le navi: Map mmsi → { a, cap, head, n, prev, cand } con a = Int32Array((cap + 2) × 4): cap fix in un buffer
// circolare (head = il più vecchio, n quanti) e, negli ultimi due slot, il report precedente e il candidato all'accostata
// (prev, cand: ci sono), lo stato di sampleStep. Ordine della Map = ultimo fix conservato (delete + set a ogni fix
// conservato, come la LRU di AIS-catcher): oltre maxSlots slot allocati (capacità + 2 per nave: il tetto conta la memoria
// vera, non i fix usati) o maxShips navi escono intere quelle aggiornate meno di recente (evicted), in O(1). Fix più vecchi
// di maxAgeMs: tolti scrivendo e saltati leggendo; prune(now) toglie dall'inizio della Map le navi senza fix recenti.
class TrackStore {
  constructor({ maxSlots = 2_000_000, maxShips = 60_000, maxAgeMs = 12 * 3600e3, maxFixes = 60, sampler = SAMPLER } = {}) {
    const caps = CAPACITIES.filter(c => c < maxFixes);
    Object.assign(this, { maxSlots, maxShips, maxAgeMs, sampler,
      caps: [...caps, Math.max(1, Math.min(60, Math.floor(maxFixes) || 60))] });
    this.ships = new Map();
    this.slots = 0; this.fixes = 0; this.evicted = 0;
  }
  capacity(mmsi) { return this.ships.get(mmsi)?.cap ?? 0; }
  // fix: { t (ms), lat, lon, sog, cog, navStat }; restituisce quanti fix ha conservato (0, 1 o 2)
  add(mmsi, fix) {
    if (!fix || ![fix.t, fix.lat, fix.lon].every(Number.isFinite)) return 0;
    let e = this.ships.get(mmsi);
    const st = e ? { kept: e.n ? unpackFix(e.a, ((e.head + e.n - 1) % e.cap) * 4) : null,
      prev: e.prev ? unpackFix(e.a, e.cap * 4) : null, cand: e.cand ? unpackFix(e.a, (e.cap + 1) * 4) : null } : null;
    const { st: next, keep } = sampleStep(st, fix, this.sampler);
    if (!e) {
      if (!keep.length) return 0;
      e = { a: new Int32Array((this.caps[0] + EXTRA) * 4), cap: this.caps[0], head: 0, n: 0, prev: false, cand: false };
      this.slots += e.cap + EXTRA;
    }
    if (keep.length) for (const f of keep) this.push(e, f);
    packFix(fix, e.a, e.cap * 4);   // stato del campionamento per il passo dopo (dopo push: il buffer può essere cresciuto)
    e.prev = true;
    e.cand = !!next?.cand;
    if (e.cand) packFix(next.cand, e.a, (e.cap + 1) * 4);
    if (!keep.length) return 0;
    // fix più vecchi della conservazione: fuori
    const oldest = (fix.t - this.maxAgeMs);
    while (e.n && unpackFix(e.a, e.head * 4).t < oldest) { e.head = (e.head + 1) % e.cap; e.n--; this.fixes--; }
    this.ships.delete(mmsi);
    this.ships.set(mmsi, e);
    this.evict(mmsi);
    return keep.length;
  }
  push(e, f) {
    if (e.n === e.cap) {
      const next = this.caps.find(c => c > e.cap);
      if (next) {
        const a = new Int32Array((next + EXTRA) * 4);
        for (let k = 0; k < e.n; k++) a.set(e.a.subarray(((e.head + k) % e.cap) * 4, ((e.head + k) % e.cap) * 4 + 4), k * 4);
        this.slots += next - e.cap;
        Object.assign(e, { a, cap: next, head: 0 });
      } else { e.head = (e.head + 1) % e.cap; e.n--; this.fixes--; }   // pieno: sovrascrive il più vecchio
    }
    packFix(f, e.a, ((e.head + e.n) % e.cap) * 4);
    e.n++; this.fixes++;
  }
  remove(mmsi) {
    const e = this.ships.get(mmsi);
    if (!e) return;
    this.ships.delete(mmsi);
    this.slots -= e.cap + EXTRA; this.fixes -= e.n;
  }
  evict(keepMmsi) {
    while ((this.slots > this.maxSlots || this.ships.size > this.maxShips) && this.ships.size) {
      const first = this.ships.keys().next().value;
      if (first === keepMmsi && this.ships.size === 1) break;
      this.remove(first);
      this.evicted++;
    }
  }
  // righe [t (ms), lon, lat (5 decimali), sog (1 decimale), cog (intero)] con null per n.d., t > since e non più vecchie
  // della conservazione, t crescente: scritte direttamente dagli interi, senza oggetti intermedi (revisione del lotto A, 7)
  rows(mmsi, since = -Infinity, now = Date.now()) {
    const e = this.ships.get(mmsi), out = [];
    if (!e) return out;
    const from = Math.max(Number.isFinite(since) ? since : -Infinity, now - this.maxAgeMs - 1), a = e.a;
    for (let k = 0; k < e.n; k++) {
      const i = ((e.head + k) % e.cap) * 4, t = (a[i] + T0_SEC) * 1000;
      if (t <= from) continue;
      const sc = a[i + 3], s = sc & 0x7ff, c = sc >>> 11;
      out.push([t, a[i + 2] / 1e5, a[i + 1] / 1e5, s === SOG_ND ? null : s / 10, c === COG_ND ? null : Math.round(c / 10) % 360]);
    }
    return out;
  }
  // navi il cui ultimo fix è più vecchio della conservazione, dall'inizio della Map (ordine dell'ultimo fix)
  prune(now) {
    const limit = now - this.maxAgeMs;
    for (const [mmsi, e] of this.ships) {
      if (e.n && (e.a[((e.head + e.n - 1) % e.cap) * 4] + T0_SEC) * 1000 >= limit) break;
      this.remove(mmsi);
    }
  }
  // solo numeri, per /api/status: navi, fix tenuti, slot allocati, byte stimati, navi uscite per i tetti
  stats() {
    return { ships: this.ships.size, fixes: this.fixes, slots: this.slots, bytes: this.slots * 16 + this.ships.size * SHIP_BYTES,
      evicted: this.evicted };
  }
}

// Navi sparite (punto 45): fantasmi (Map mmsi → posizione scaduta { lat, lon, ts, … }) nel riquadro box con inBox(box, p),
// non più vecchi di maxAgeMs, i più recenti prima (a parità l'MMSI più basso), al massimo limit. total = tutti quelli che
// passano. Raccolti in un array e ordinati: con 30.000 fantasmi nella vista costa meno (8 ms contro 126) di un inserimento
// ordinato nei primi limit come insertTop, perché la Map è in ordine di scadenza e quasi ogni fantasma andrebbe in testa.
function ghostSelect(ghosts, { box = null, limit = 1500, now = Date.now(), maxAgeMs = 48 * 3600e3, inBox = () => true } = {}) {
  const hits = [], from = now - maxAgeMs;
  for (const [mmsi, p] of ghosts) if (p.ts >= from && inBox(box, p)) hits.push([mmsi, p]);
  hits.sort((a, b) => b[1].ts - a[1].ts || a[0] - b[0]);
  return { total: hits.length, rows: hits.length > limit ? hits.slice(0, limit) : hits };
}

// Piano 88.4: scia locale «corta», cioè da completare con quella di Open Waters (server.js, /api/track): meno di 2 righe o
// prima riga più recente di now − shortMs (TRACK_MAX_AGE_MS / 2, 6 h). Una nave ferma (still = isStill della posizione
// attuale) con almeno una riga non è mai corta: da ferma un fix ogni 6 h è la scia completa.
function isShortTrack(rows, now, { shortMs, still = false } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (still && list.length >= 1) return false;
  if (list.length < 2) return true;
  return !(list[0][0] <= now - shortMs);
}

// Piano 88.4: unione della scia locale (righe di TrackStore.rows, t crescente) con quella di Open Waters (remote, stesse
// colonne): delle remote solo quelle con t ≥ from e, se c'è una scia locale, t < local[0].t − minGapMs (mai dentro
// l'intervallo locale: lì vale la scia di questo server), in ordine di t senza doppioni (stesso t → l'ultima, come
// mergeTrack), poi tutte le locali. → { rows, remote (righe remote tenute), until (t dell'ultima remota tenuta o null) }.
// Le righe di Open Waters non entrano mai nel TrackStore: questa unione vale solo per la risposta.
function joinTrack(local, remote, { from = -Infinity, minGapMs = 30_000 } = {}) {
  const loc = Array.isArray(local) ? local : [];
  const limit = loc.length ? loc[0][0] - minGapMs : Infinity;
  const byT = new Map();
  for (const r of Array.isArray(remote) ? remote : []) {
    if (!Array.isArray(r) || !Number.isFinite(r[0]) || r[0] < from || r[0] >= limit) continue;
    byT.delete(r[0]);
    byT.set(r[0], r);
  }
  const ext = [...byT.values()].sort((a, b) => a[0] - b[0]);
  return { rows: ext.length ? [...ext, ...loc] : loc, remote: ext.length, until: ext.length ? ext[ext.length - 1][0] : null };
}

module.exports = { TrackStore, packFix, unpackFix, CAPACITIES, T0_SEC, SHIP_BYTES, ghostSelect, isShortTrack, joinTrack };
