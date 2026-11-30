// Oltre le navi (lotto A, media-4, punti 17 e 19): oggetti AIS che non sono navi, in memoria e fuori da positions/vessels di
// server.js (mai in /api/locations, ricerca, elenco, snapshot). Classe pura, senza timer: la pulizia la chiama server.js.
// Test in test/objects.test.js.
const { beaconState, safetySeverity, cleanText } = require('./public/ais-logic');

const MIN = 60000;
// Conservazione per tipo (decisione 2): un AtoN trasmette ogni 3 min, una stazione base ogni 10 s, un aereo SAR in volo ogni
// 10 s, un radiofaro ogni minuto; i testi di sicurezza sono rari.
const KEEP_MS = Object.freeze({ aton: 60 * MIN, base: 30 * MIN, air: 10 * MIN, beacon: 30 * MIN });
const MAX = Object.freeze({ aton: 30000, base: 10000, air: 1000, beacon: 2000 });
const TEXT_KEEP_MS = 6 * 60 * MIN, TEXT_DEDUP_MS = 10 * MIN, TEXT_LEN = 162;
// Memoria stimata di un oggetto (decisione 3): voce della Map, oggetto con 8-14 campi, nome breve
const OBJECT_BYTES = 280;
const FIELDS = ['lat', 'lon', 'name', 'sub', 'virtual', 'off', 'alt', 'sog', 'cog', 'navStat'];
const isAlarm = o => !!o && o.kind === 'beacon' && o.state !== 'test';

class ObjectStore {
  // max: tetti per tipo (oltre escono i meno recenti, evicted); keepMs: conservazione per tipo; textMax: mittenti dei testi
  constructor({ max = {}, keepMs = {}, textMax = 2000 } = {}) {
    this.max = { ...MAX, ...max };
    this.keepMs = { ...KEEP_MS, ...keepMs };
    this.textMax = textMax;
    this.maps = { aton: new Map(), base: new Map(), air: new Map(), beacon: new Map() };   // ordine = ultimo messaggio
    this.texts = new Map();   // mmsi → { text, ts, severity }, ordine = ultimo testo accettato
    this.evicted = 0;
    this.alarmsChanged = 0;   // radiofari diventati attivi o non più attivi per un testo (server.js: dataVersion)
  }
  // Oggetto kind dell'MMSI con i campi nuovi (gli altri restano: il nome di un AtoN arriva in ogni messaggio, ma un radiofaro
  // può averlo solo nei MetaData). Coordinate non finite = ignorato. Restituisce true se l'oggetto è o era un allarme
  // (radiofaro attivo o con stato non dichiarato): le risposte con alarms in cache non sono più attuali.
  update(kind, mmsi, fields, now) {
    const map = this.maps[kind];
    if (!map || !Number.isFinite(fields?.lat) || !Number.isFinite(fields?.lon)) return false;
    const old = map.get(mmsi);
    const o = old || { kind, mmsi };
    const wasAlarm = isAlarm(old);
    for (const k of FIELDS) if (fields[k] !== undefined) o[k] = fields[k];
    o.ts = now;
    if (kind === 'beacon') this.refresh(o, now);
    map.delete(mmsi); map.set(mmsi, o);
    while (map.size > this.max[kind]) { map.delete(map.keys().next().value); this.evicted++; }
    return wasAlarm || isAlarm(o);
  }
  // stato di un radiofaro (beaconState di public/ais-logic.js) con il suo ultimo testo di sicurezza
  refresh(o, now) {
    const t = this.texts.get(o.mmsi);
    o.state = beaconState({ navStat: o.navStat, name: o.name, text: t?.text, textAgeMs: t ? now - t.ts : null });
  }
  // Messaggio di sicurezza (testo AIS): ripulito, al più 162 caratteri; lo stesso testo dallo stesso MMSI entro 10 min
  // dall'ultimo accettato si ignora (come AIS-catcher). → gravità (safetySeverity) o null se ignorato.
  text(mmsi, raw, now) {
    const text = cleanText(raw).slice(0, TEXT_LEN);
    if (!text) return null;
    const old = this.texts.get(mmsi);
    if (old && old.text === text && now - old.ts < TEXT_DEDUP_MS) return null;
    const severity = safetySeverity(mmsi, text);
    this.texts.delete(mmsi); this.texts.set(mmsi, { text, ts: now, severity });
    while (this.texts.size > this.textMax) this.texts.delete(this.texts.keys().next().value);
    const b = this.maps.beacon.get(mmsi);
    if (b) {
      const was = isAlarm(b);
      this.refresh(b, now);
      if (was !== isAlarm(b)) this.alarmsChanged++;
    }
    return severity;
  }
  // con il testo di sicurezza (text, textTs) per i radiofari
  view(o) {
    const t = o.kind === 'beacon' ? this.texts.get(o.mmsi) : null;
    return t ? { ...o, text: t.text, textTs: t.ts } : o;
  }
  // Oggetti dei tipi kinds nel riquadro (inBox(box, o) di server.js), non scaduti, i più recenti prima (a parità l'MMSI più
  // basso), al massimo limit; total = tutti quelli che passano. Raccolti e ordinati come ghostSelect di track.js.
  select({ box = null, kinds = [], limit = 1000, now = Date.now(), inBox = () => true } = {}) {
    const hits = [];
    for (const kind of new Set(kinds)) {
      const map = this.maps[kind];
      if (!map) continue;
      const from = now - this.keepMs[kind];
      for (const o of map.values()) if (o.ts >= from && inBox(box, o)) hits.push(o);
    }
    hits.sort((a, b) => b.ts - a.ts || a.mmsi - b.mmsi);
    return { total: hits.length, rows: (hits.length > limit ? hits.slice(0, limit) : hits).map(o => this.view(o)) };
  }
  // radiofari attivi o con stato non dichiarato nel riquadro, i più recenti prima, al massimo max
  alarms(box, now, inBox, max = 20) {
    const from = now - this.keepMs.beacon, out = [];
    for (const o of this.maps.beacon.values()) if (o.ts >= from && isAlarm(o) && inBox(box, o)) out.push(o);
    out.sort((a, b) => b.ts - a.ts || a.mmsi - b.mmsi);
    return out.slice(0, max).map(o => this.view(o));
  }
  // toglie gli scaduti dall'inizio di ogni Map (ordine dell'ultimo messaggio)
  prune(now) {
    for (const [kind, map] of Object.entries(this.maps)) {
      const from = now - this.keepMs[kind];
      for (const [mmsi, o] of map) { if (o.ts >= from) break; map.delete(mmsi); }
    }
    for (const [mmsi, t] of this.texts) { if (t.ts >= now - TEXT_KEEP_MS) break; this.texts.delete(mmsi); }
  }
  // solo numeri, per /api/status
  stats() {
    const m = this.maps;
    return { aton: m.aton.size, base: m.base.size, air: m.air.size, beacon: m.beacon.size, texts: this.texts.size, evicted: this.evicted };
  }
}

module.exports = { ObjectStore, KEEP_MS, MAX, OBJECT_BYTES };
