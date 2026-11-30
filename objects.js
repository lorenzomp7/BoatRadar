// Oltre le navi (lotto A, media-4, punti 17 e 19): oggetti AIS che non sono navi, in memoria e fuori da positions/vessels di
// server.js (mai in /api/locations, ricerca, elenco, snapshot). Classe pura, senza timer: la pulizia la chiama server.js.
// Test in test/objects.test.js.
const { beaconState, safetySeverity, cleanText, cellId, cellOrigin } = require('./public/ais-logic');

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
    this.texts = new Map();   // mmsi → { text, ts, seen, severity }, ordine = ultima ricezione (seen)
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
  // stato di un radiofaro (beaconState di public/ais-logic.js) con il suo ultimo testo di sicurezza: l'età è dall'ultima
  // ricezione (seen), anche di un doppione, così un «MOB TEST» ripetuto ogni 3 min resta «in prova» (revisione 1)
  refresh(o, now) {
    const t = this.texts.get(o.mmsi);
    o.state = beaconState({ navStat: o.navStat, name: o.name, text: t?.text, textAgeMs: t ? now - t.seen : null });
  }
  // Messaggio di sicurezza (testo AIS): ripulito, al più 162 caratteri. Ogni ricezione aggiorna seen (età del testo per lo
  // stato del radiofaro e la pulizia); lo stesso testo dallo stesso MMSI entro 10 min dall'ultimo accettato (ts) è un
  // doppione, come in AIS-catcher, e conta solo per il valore restituito. → gravità (safetySeverity) o null se doppione.
  text(mmsi, raw, now) {
    const text = cleanText(raw).slice(0, TEXT_LEN);
    if (!text) return null;
    const old = this.texts.get(mmsi);
    const dup = !!old && old.text === text && now - old.ts < TEXT_DEDUP_MS;
    const t = dup ? old : { text, ts: now, seen: now, severity: safetySeverity(mmsi, text) };
    if (dup) t.seen = Math.max(t.seen, now);
    this.texts.delete(mmsi); this.texts.set(mmsi, t);
    while (this.texts.size > this.textMax) this.texts.delete(this.texts.keys().next().value);
    const b = this.maps.beacon.get(mmsi);
    if (b) {
      const was = isAlarm(b);
      this.refresh(b, now);
      if (was !== isAlarm(b)) this.alarmsChanged++;
    }
    return dup ? null : t.severity;
  }
  // con il testo di sicurezza (text, textTs = ultima ricezione) per i radiofari
  view(o) {
    const t = o.kind === 'beacon' ? this.texts.get(o.mmsi) : null;
    return t ? { ...o, text: t.text, textTs: t.seen } : o;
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
    for (const [mmsi, t] of this.texts) { if (t.seen >= now - TEXT_KEEP_MS) break; this.texts.delete(mmsi); }
  }
  // solo numeri, per /api/status
  stats() {
    const m = this.maps;
    return { aton: m.aton.size, base: m.base.size, air: m.air.size, beacon: m.beacon.size, texts: this.texts.size, evicted: this.evicted };
  }
}

// Copertura (punto 19, decisione 4): messaggi di posizione per cella da 0,25° (cellId di public/ais-logic.js) in 24
// contatori orari Uint16 saturanti a 65.535 (48 byte per cella) in un solo Uint16Array che cresce a blocchi, più il totale
// delle 24 h per cella in un Uint32Array (4 byte: la somma del riquadro non rilegge le 24 colonne), con una Map
// cella → slot. La colonna dell'ora H è H % 24: quando l'ora cambia si azzera (per tutte le celle) la colonna di ogni ora
// nuova. prune (ogni minuto da server.js) libera gli slot delle celle a zero da 24 h (lista dei liberi). Oltre maxCells le
// celle nuove si scartano (dropped) finché la pulizia non ne libera.
const HOUR = 3600e3, HOURS = 24, BLOCK = 4096, U16 = 65535, STEPS = [0.25, 1, 4];
const MAP_ENTRY_BYTES = 40;   // voce della Map (cellId numero → slot): heap +8 MB con 200.000 celle (tools/carico.js --copertura)
const ARRAY_ENTRY_BYTES = 8;  // voce di ids e free (array JS di interi): ~1,6 MB con 200.000 celle (revisione 10)
const AGG_MS = 60000;         // aggregato del mondo a 1° e 4° ricalcolato al più ogni minuto (revisione 5)
// Riquadro allineato ai multipli del passo dall'angolo -180, -90 della griglia (revisione 5): verso l'esterno, dentro ±180 e
// ±90; attraverso l'antimeridiano resta tale (minLon > maxLon), o diventa il mondo se ormai lo copre. Passo 0,25 o box null:
// com'è (le celle da 0,25° si scelgono per il centro, come inBox di server.js).
function alignBox(box, step) {
  if (!box || !(step >= 1)) return box;
  const clamp = (x, m) => Math.max(-m, Math.min(m, x));
  const [w0, s0, e0, n0] = box, crosses = w0 > e0;
  let w = clamp(Math.floor((clamp(w0, 180) + 180) / step) * step - 180, 180), e = clamp(Math.ceil((clamp(e0, 180) + 180) / step) * step - 180, 180);
  const s = clamp(Math.floor((clamp(s0, 90) + 90) / step) * step - 90, 90), n = clamp(Math.ceil((clamp(n0, 90) + 90) / step) * step - 90, 90);
  if (crosses && w <= e) { w = -180; e = 180; }
  return [w, s, e, n];
}
class CoverageGrid {
  constructor({ maxCells = 200000, aggMs = AGG_MS } = {}) {
    this.maxCells = maxCells;
    this.aggMs = aggMs;
    this.agg = new Map();          // passo → { at, hc, an, ah } (aggregato del mondo, revisione 5)
    this.prunedHour = null;        // ora dell'ultima scansione di prune (revisione 6)
    this.pruneRuns = 0;
    this.slots = new Map();        // cellId → slot
    this.ids = [];                 // slot → cellId
    this.free = [];
    this.counts = new Uint16Array(0);
    this.tot = new Uint32Array(0);
    this.hour = null;              // ora (Math.floor(t / 1 h)) dell'ultimo avanzamento
    this.startHour = null;         // ora del primo dato: fino alla fine della successiva h non è nota
    this.dropped = 0;
  }
  // porta le colonne all'ora di now: ogni ora nuova (al più 24) azzera la sua colonna in tutte le celle
  advance(now) {
    const h = Math.floor(now / HOUR);
    if (this.hour == null) { this.hour = this.startHour = h; return h; }
    if (h <= this.hour) return this.hour;
    const cap = this.ids.length, c = this.counts, tot = this.tot;
    for (let k = this.hour + 1, end = Math.min(h, this.hour + HOURS); k <= end; k++) {
      const col = k % HOURS;
      for (let s = 0, i = col; s < cap; s++, i += HOURS) if (c[i]) { tot[s] -= c[i]; c[i] = 0; }
    }
    this.hour = h;
    return h;
  }
  slotFor(id) {
    let slot = this.slots.get(id);
    if (slot != null) return slot;
    if (this.free.length) slot = this.free.pop();
    else {
      if (this.ids.length >= this.maxCells) return null;
      slot = this.ids.length;
      if (slot >= this.tot.length) {
        const cap = Math.min(this.maxCells, Math.max(BLOCK, this.ids.length * 2));
        const grown = new Uint16Array(cap * HOURS), t = new Uint32Array(cap);
        grown.set(this.counts); t.set(this.tot);
        this.counts = grown; this.tot = t;
      }
      this.ids.push(id);
    }
    this.ids[slot] = id;
    this.slots.set(id, slot);
    return slot;
  }
  // un messaggio di posizione ricevuto a lat, lon (coordinate non valide ignorate)
  add(lat, lon, now) {
    const id = cellId(lat, lon);
    if (id == null) return;
    const h = this.advance(now), slot = this.slotFor(id);
    if (slot == null) { this.dropped++; return; }
    const i = slot * HOURS + h % HOURS;
    if (this.counts[i] < U16) { this.counts[i]++; this.tot[slot]++; }
  }
  // ultima ora completa (null finché non ce n'è una intera dopo il primo dato) e 24 h di uno slot
  hourIndex(now) { const h = this.advance(now); return h - 1 > this.startHour ? (h - 1) % HOURS : null; }
  total(slot) { return this.tot[slot]; }
  // Chiama fn(slot, riga, colonna) per ogni cella del riquadro (centro della cella dentro box, come inBox di server.js; box
  // null = tutte). Si scorre la griglia del riquadro se ha meno celle di quelle in memoria, altrimenti gli slot (array, niente
  // oggetti per cella: con 200.000 celle la somma del mondo resta sotto qualche ms).
  each(box, fn) {
    const C = 1440, st = 0.25;
    let test = null;
    // un riquadro che copre tutto il mondo (vista mondo arrotondata) = nessun controllo per cella
    if (box && box[0] <= -180 && box[2] >= 180 && box[1] <= -90 && box[3] >= 90) box = null;
    if (box) {
      const [w, s, e, n] = box, wrap = w > e;
      test = (row, col) => {
        const lat = row * st - 90 + st / 2, lon = col * st - 180 + st / 2;
        return lat >= s && lat <= n && (wrap ? lon >= w || lon <= e : lon >= w && lon <= e);
      };
      const r0 = Math.max(0, Math.floor((Math.max(s, -90) + 90) / st)), r1 = Math.min(719, Math.floor((Math.min(n, 90) + 90) / st));
      const width = wrap ? e - w + 360 : e - w, cols = Math.min(C, Math.floor(width / st) + 2), c0 = Math.floor((w + 180) / st);
      if (r1 >= r0 && (r1 - r0 + 1) * cols < this.slots.size) {
        for (let r = r0; r <= r1; r++) for (let k = 0; k < cols; k++) {
          const col = ((c0 + k) % C + C) % C, slot = this.slots.get(r * C + col);
          if (slot != null && test(r, col)) fn(slot, r, col);
        }
        return;
      }
    }
    const ids = this.ids;
    for (let slot = 0; slot < ids.length; slot++) {
      const id = ids[slot];
      if (id < 0) continue;   // slot libero
      const row = (id / C) | 0, col = id - row * C;
      if (!test || test(row, col)) fn(slot, row, col);
    }
  }
  // messaggi nel riquadro: { h: ultima ora completa (null se non nota), n: 24 h }
  sum(box, now) {
    const hc = this.hourIndex(now), c = this.counts, tot = this.tot;
    let h = 0, n = 0;
    this.each(box, slot => { n += tot[slot]; if (hc != null) h += c[slot * HOURS + hc]; });
    return { h: hc == null ? null : h, n };
  }
  // Celle del riquadro sommate per il passo step (0,25, 1 o 4, celle allineate all'angolo -90, -180): righe [lon, lat (angolo
  // sud-ovest), n 24 h, h ultima ora]. Il passo si sceglie subito (revisione 3): il più fine fra quello chiesto e i più grossi
  // il cui numero di celle possibili (righe × colonne del riquadro allineato, al più le celle in memoria) sta in
  // limit, così il mondo chiesto a 0,25° non crea 200.000 righe; al passo 4 oltre limit le celle con più messaggi. A 0,25°
  // le celle del riquadro (centro dentro box); a 1° e 4° l'aggregato del mondo (aggregate) filtrato per il riquadro
  // allineato al passo (alignBox, revisione 5).
  cells(box, step, now, limit) {
    let i = Math.max(0, STEPS.indexOf(step));
    while (i < STEPS.length - 1 && this.cellCount(box, STEPS[i]) > limit) i++;
    const st = STEPS[i];
    let rows = [];
    if (st === 0.25) {
      const hc = this.hourIndex(now), c = this.counts, tot = this.tot;
      this.each(box, (slot, row, col) => rows.push([col * 0.25 - 180, row * 0.25 - 90, tot[slot], hc == null ? 0 : c[slot * HOURS + hc]]));
    } else {
      const { an, ah } = this.aggregate(st, now), Cn = 360 / st, R = 180 / st;
      const b = alignBox(box, st) || [-180, -90, 180, 90];
      const r0 = Math.round((b[1] + 90) / st), r1 = Math.round((b[3] + 90) / st);
      const c0 = Math.round((b[0] + 180) / st), c1 = Math.round((b[2] + 180) / st), ncol = b[0] > b[2] ? Cn - c0 + c1 : c1 - c0;
      for (let r = r0; r < Math.min(r1, R); r++) for (let k = 0; k < ncol; k++) {
        const key = r * Cn + (c0 + k) % Cn;
        if (an[key]) rows.push([(key % Cn) * st - 180, r * st - 90, an[key], ah[key]]);
      }
    }
    if (rows.length > limit) rows = rows.sort((a, b) => b[2] - a[2]).slice(0, limit);
    return { step: st, rows };
  }
  // celle possibili del riquadro al passo st (allineato), al più quelle da 0,25° in memoria (ognuna è in una sola cella più grossa)
  cellCount(box, st) {
    const b = alignBox(box, st) || [-180, -90, 180, 90];
    const width = b[0] > b[2] ? b[2] - b[0] + 360 : b[2] - b[0];
    const n = Math.ceil(Math.max(0, b[3] - b[1]) / st) * Math.ceil(width / st);
    return Math.min(n, this.slots.size);
  }
  // Somme del mondo al passo st (1 o 4) in array tipizzati (180 × 360 o 45 × 90 celle): an = 24 h, ah = ultima ora completa.
  // Ricalcolate al più ogni aggMs (le risposte di /api/coverage restano comunque 60 s in cache) o quando cambia l'ora.
  aggregate(st, now) {
    const hc = this.hourIndex(now);
    let a = this.agg.get(st);
    if (a && now - a.at < this.aggMs && now >= a.at && a.hc === hc) return a;
    const k = st / 0.25, Cn = 1440 / k, an = new Float64Array((720 / k) * Cn), ah = new Float64Array(an.length);
    const c = this.counts, tot = this.tot, ids = this.ids;
    for (let slot = 0; slot < ids.length; slot++) {
      const id = ids[slot];
      if (id < 0) continue;
      const row = (id / 1440) | 0, key = ((row / k) | 0) * Cn + (((id - row * 1440) / k) | 0);
      an[key] += tot[slot]; if (hc != null) ah[key] += c[slot * HOURS + hc];
    }
    a = { at: now, hc, an, ah };
    this.agg.set(st, a);
    return a;
  }
  // Avanza all'ora di now e libera gli slot delle celle senza messaggi nelle ultime 24 h. Una cella va a zero solo quando
  // advance azzera la colonna di un'ora nuova: la scansione (200.000 celle: ~3 ms) solo quando l'ora è cambiata (revisione 6).
  prune(now) {
    const h = this.advance(now);
    if (h === this.prunedHour) return;
    this.prunedHour = h;
    this.pruneRuns++;
    for (const [id, slot] of this.slots) {
      if (this.total(slot)) continue;
      this.slots.delete(id);
      this.ids[slot] = -1;
      this.free.push(slot);
    }
  }
  // solo numeri, per /api/status: bytes = contatori, totali, voci della Map e degli array ids e free (revisione 10)
  stats() {
    return { cells: this.slots.size, dropped: this.dropped, bytes: this.counts.length * 2 + this.tot.length * 4
      + this.slots.size * MAP_ENTRY_BYTES + (this.ids.length + this.free.length) * ARRAY_ENTRY_BYTES };
  }
}

// Revisione 8: per ogni ora (Math.floor(t / 1 h)) i ms di connessione aperta con aisstream (up all'apertura, down alla
// chiusura). Con il server staccato per parte di un'ora i messaggi di quell'ora sono pochi ovunque: la somma h della
// copertura non dice niente sulla ricezione e server.js la manda null (niente «pochi segnali» dove si riceve bene). Ore più
// vecchie di 26 h dimenticate.
const UPTIME_GAP_MS = 5 * MIN;
class UptimeLog {
  constructor() { this.hours = new Map(); this.since = null; }
  up(now) { if (this.since == null) this.since = now; }
  down(now) { if (this.since == null) return; this.span(this.since, now); this.since = null; }
  span(a, b) {
    while (a < b) {
      const h = Math.floor(a / HOUR), end = Math.min(b, (h + 1) * HOUR);
      this.hours.set(h, (this.hours.get(h) || 0) + end - a);
      a = end;
    }
    const old = Math.floor(b / HOUR) - 26;
    for (const h of this.hours.keys()) if (h < old) this.hours.delete(h);
  }
  // ms di connessione nell'ora h (compresa quella aperta adesso)
  msIn(h, now) {
    let ms = this.hours.get(h) || 0;
    if (this.since != null) { const a = Math.max(this.since, h * HOUR), b = Math.min(now, (h + 1) * HOUR); if (b > a) ms += b - a; }
    return ms;
  }
  // l'ultima ora completa ha avuto la connessione per tutta l'ora, salvo al più gapMs (riconnessioni brevi)
  lastHourOk(now, gapMs = UPTIME_GAP_MS) { return this.msIn(Math.floor(now / HOUR) - 1, now) >= HOUR - gapMs; }
}

module.exports = { ObjectStore, KEEP_MS, MAX, OBJECT_BYTES, CoverageGrid, alignBox, UptimeLog };
