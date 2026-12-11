#!/usr/bin/env node
// vendor/unlocode/porti.json (Piano 37 e 69): porti dell'elenco UN/LOCODE dell'UNECE con la loro posizione, ridotti per la
// pagina, che riconosce il porto di destinazione dichiarato dalla nave («IT GOA», «ITGOA», «GENOVA») e dice distanza e
// tempo d'arrivo nella scheda. Fonte: il pacchetto datasets/un-locode su GitHub a un commit fissato (licenza dei dati non
// chiara: vendor/unlocode/README.md) più i porti di Natural Earth v5.1.2 (pubblico dominio) per le coordinate mancanti, per
// segnare i porti grandi e per trovare i nomi ambigui.
// Uso: node tools/porti-locode.js [--da CARTELLA] [--out vendor/unlocode/porti.json]
//   --da: cartella con code-list.csv, alias.csv e ne_10m_ports.geojson già scaricati; senza, li scarica da
//   raw.githubusercontent.com. In ogni caso controlla lo SHA-256 dei tre file contro quelli fissati qui sotto ed esce con 1
//   se non tornano.
// Uscita deterministica (stesso ingresso → stessi byte): { v: 2, src, c: { paese: 'LOC|Nome|latMin|lonMin[|r[|stato]]';… },
// a: { nome: codice }, k: { codice: codice }, x: { nome: [[latMin, lonMin], …] }, u: { nome: [paese, …] }, s: { nome: [paese, …] },
// w: [parola, …] } con
// chiavi in ordine alfabetico, coordinate in primi d'arco interi con segno (precisione della fonte), r = scalerank del porto
// di Natural Earth più importante entro 15 km o con lo stesso nome entro 50 km (porto grande), stato = suddivisione per i
// porti degli Stati Uniti («HOUSTON TX»). Solo i porti (Function con «1» al primo posto, righe non cancellate) con una
// posizione: della fonte, del porto di Natural Earth con lo stesso nome, unico nel riquadro della suddivisione o del paese
// e senza un omonimo di un altro paese vicino (BOX_PAD_DEG e seguenti), oppure di un porto di Natural Earth scelto a mano
// per codice (EXTRA_COORDS). a = alias (EXTRA_ALIASES scritti a mano: sempre, anche sopra un nome dell'elenco); k = codici
// usati in AIS che nell'elenco non sono porti (CODE_ALIASES); x = nomi ambigui: un porto di Natural Earth con lo stesso nome
// a oltre 50 km da tutti i porti dell'elenco con quel nome (la sua posizione); u = omonimi di posizione ignota: paesi
// («US-PA» con lo stato) dei porti con quel nome scartati perché senza posizione; s = nomi condivisi, solo per i nomi di porti
// con rango: paesi («US-PA» con lo stato) dei luoghi UN/LOCODE di ogni funzione con coordinate e con quel nome a oltre 50 km da
// tutti i porti dell'elenco con quel nome; w = parole di 5 lettere che sono il nome di un luogo UN/LOCODE o di un porto di
// Natural Earth e che lette come codice compatto sono un porto dell'elenco (TRANA: Trana in Italia, TR ANA Anamur).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { portNameKeys, nameKey, norm, cleanText } = require('../public/ais-logic.js');
const NE = require('./mari-ne.js');

const COMMIT = '15762f4972d79fe933635061b4c58a99f424cff9';
const BASE = `https://raw.githubusercontent.com/datasets/un-locode/${COMMIT}/`;
const FILES = {
  codes: { name: 'code-list.csv', url: BASE + 'data/code-list.csv', sha256: '1dc3bf5baf762ae644ec4247fefcb58f92cb1720fa84170417d71598b77843f0' },
  alias: { name: 'alias.csv', url: BASE + 'data/alias.csv', sha256: '7ad7c802d3411f4dd83d74323fdd85df2b09e6a85314cdc88a20ed9e09bffe93' },
  ports: { name: NE.FILES.ports.name, url: `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE.TAG}/geojson/${NE.FILES.ports.name}`,
    sha256: NE.FILES.ports.sha256 },
};
const NEAR_KM = 15, SAME_NAME_KM = 50, AMBIGUOUS_KM = 50;
// Riempimento da Natural Earth (seconda revisione), riquadro in cui cercare il porto con lo stesso nome: quello della
// suddivisione se ha almeno SUB_MIN righe con coordinate, allargato di SUB_PAD_DEG gradi (le coordinate della fonte sono rade e
// un porto vero può stare oltre l'ultima riga con coordinate della sua suddivisione), altrimenti quello del paese allargato di
// BOX_PAD_DEG. Le suddivisioni con almeno PCT_MIN righe vanno dal PCT-esimo al (100 − PCT)-esimo percentile invece che da min
// a max: anche lì ci sono coordinate sbagliate (il Guangdong ha righe a 29 N e 35 N, e CNCYH Haimen prendeva il porto
// omonimo dello Zhejiang). Il percentile costa due porti veri ai margini dell'Australia Occidentale (oltre 50 righe), che il
// margine di 2° non recupera: AUWYN Wyndham e AUTIS Thursday Island restano senza posizione (vendor/unlocode/README.md,
// «Limiti noti»). Niente riempimento con un porto UN/LOCODE (Function con «1») con lo stesso nome di un altro paese entro
// OTHER_KM (Belfast del Regno Unito per USBEL, Newark del New Jersey per GBNWK); i luoghi stranieri che non sono porti non
// contano (terza revisione: «Apia» delle Samoa Americane, un luogo di strada, toglieva WSAPW; «Kupang» di Timor Est, un
// aeroporto, toglieva IDKOE)
const BOX_PAD_DEG = 1, SUB_PAD_DEG = 2, SUB_MIN = 5, PCT_MIN = 50, PCT = 2, OTHER_KM = 50;
// nomi comuni nelle destinazioni AIS che non sono il nome UN/LOCODE del porto (esonimi inglesi e italiani, nomi vecchi): ognuno
// deve indicare un codice dell'elenco, altrimenti build() lancia (test/porti.test.js). Scritti sempre e vincenti sui nomi
// dell'elenco (NAPLES è anche un paese del Maine, VENICE uno della Louisiana): la pagina controlla poi la distanza
const EXTRA_ALIASES = Object.freeze({
  GENOA: 'ITGOA', LEGHORN: 'ITLIV', VENICE: 'ITVCE', NAPLES: 'ITNAP', SPEZIA: 'ITSPE', MARSEILLES: 'FRMRS', MARSIGLIA: 'FRMRS',
  ANVERSA: 'BEANR', AMBURGO: 'DEHAM', LISBONA: 'PTLIS', LISBON: 'PTLIS', PIREO: 'GRPIR', BARCELLONA: 'ESBCN',
  ODESSA: 'UAODS', ODESA: 'UAODS', GOTHENBURG: 'SEGOT', COPENHAGEN: 'DKCPH', COPENAGHEN: 'DKCPH', DUNKIRK: 'FRDKK',
  FLUSHING: 'NLVLI', CORUNNA: 'ESLCG', BOMBAY: 'INBOM', MADRAS: 'INMAA', CALCUTTA: 'INCCU', SAIGON: 'VNSGN',
  RANGOON: 'MMRGN', PUSAN: 'KRPUS', DAMMAM: 'SADMM', 'PORT KELANG': 'MYPKG', CHITTAGONG: 'BDCGP',
  // PALMA: il modo più comune di scrivere Palma di Maiorca in AIS; nessun porto dell'elenco si chiama Palma (Palma del
  // Mozambico è un aeroporto, quella del Brasile un luogo di strada, e fanno di PALMA un nome condiviso, campo s)
  PALMA: 'ESPMI',
  // terza revisione: AQABA (l'elenco dice «Al 'Aqabah») era letto come codice compatto AQ ABA, Aboa in Antartide; TRANA e
  // TRAENA sono Træna scritta con l'alfabeto AIS (senza Æ), letta come TR ANA, Anamur in Turchia; LAS PALMAS è come si
  // scrive Las Palmas de Gran Canaria (ARLPS, Las Palmas del Chaco sul Paraná, era scelto da Gran Canaria con un'ETA lunga)
  AQABA: 'JOAQJ', AKABA: 'JOAQJ', TRANA: 'NOTRN', TRAENA: 'NOTRN', 'LAS PALMAS': 'ESLPA',
});
// porti senza coordinate nella fonte e senza un omonimo unico in Natural Earth: posizione del porto di Natural Earth scelto a
// mano per ne_id (mai coordinate scritte a mano). name = nome del porto di Natural Earth, controllato da build() e dal test;
// build() controlla anche che sia entro 30 km dalla città UN/LOCODE con lo stesso nome, quando ha le coordinate, e dalla
// riga city (codice UN/LOCODE con coordinate di ogni funzione) quando il porto di Natural Earth ha un altro nome
const EXTRA_COORDS = Object.freeze({
  USPDX: { ne: 1730088357, name: 'Portland' },          // Portland, Oregon (sul Columbia)
  USPWM: { ne: 1730088967, name: 'Portland' },          // Portland, Maine
  CAVAN: { ne: 1730089551, name: 'Vancouver' },         // Vancouver, Columbia Britannica
  USNPT: { ne: 1730089505, name: 'Newport' },           // Newport, Rhode Island
  USJAX: { ne: 1730089497, name: 'Jacksonville' },      // Jacksonville, Florida
  NGLOS: { ne: 1730088445, name: 'Tin Can Island', city: 'NGLAG' },   // porto di Lagos (Tin Can Island, accanto ad Apapa)
  PAMIT: { ne: 1730089631, name: 'Colon', city: 'PAONX' },             // Manzanillo International Terminal, a Colón
});
// codici usati nelle destinazioni AIS che in questa versione di UN/LOCODE non sono porti (aeroporti): → il porto dell'elenco
// con lo stesso nome, se il porto di Natural Earth ne (per ne_id) è entro 20 km da lui (controllato da build() e dal test)
const CODE_ALIASES = Object.freeze({
  CNNGB: { to: 'CNNBG', ne: 1730089085, name: 'Ningbo' },
  CNTAO: { to: 'CNQDG', ne: 1730089387, name: 'Qingdao' },
});

// CSV RFC 4180 minimo: virgole, virgolette doppie (anche "" dentro), righe vuote saltate. → array di righe (array di campi)
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
// «4425N 00857E» → [latMin, lonMin] in primi d'arco interi con segno; primi ≥ 60 o fuori dai limiti → null
function parseCoord(s) {
  const m = /^(\d{2})(\d{2})([NS]) (\d{3})(\d{2})([EW])$/.exec(String(s || '').trim());
  if (!m) return null;
  const [la, lam, lo, lom] = [m[1], m[2], m[4], m[5]].map(Number);
  if (lam >= 60 || lom >= 60 || la * 60 + lam > 5400 || lo * 60 + lom > 10800) return null;
  return [(m[3] === 'S' ? -1 : 1) * (la * 60 + lam), (m[6] === 'W' ? -1 : 1) * (lo * 60 + lom)];
}
const havKm = (a, b) => {
  const R = Math.PI / 180, h = Math.sin((b[0] - a[0]) * R / 2) ** 2 + Math.cos(a[0] * R) * Math.cos(b[0] * R) * Math.sin((b[1] - a[1]) * R / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// codeCsv, aliasCsv: testo dei due CSV; neJson: ne_10m_ports.geojson; extra, coords, codeAliases: le tabelle scritte a mano
// qui sopra (i test ne passano altre) → { json (oggetto di porti.json), stats }
function build(codeCsv, aliasCsv, neJson, extra = EXTRA_ALIASES, coords = EXTRA_COORDS, codeAliases = CODE_ALIASES) {
  const rows = parseCsv(codeCsv), head = rows.shift();
  const col = Object.fromEntries(head.map((h, i) => [h, i]));
  for (const h of ['Change', 'Country', 'Location', 'Name', 'Subdivision', 'Function', 'Date', 'Coordinates']) if (!(h in col)) throw new Error('colonna mancante: ' + h);
  const ne = (neJson.features || []).filter(f => f.properties?.name && f.geometry?.type === 'Point')
    .map(f => ({ name: String(f.properties.name).trim(), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
      rank: Number.isInteger(f.properties.scalerank) ? f.properties.scalerank : null, id: f.properties.ne_id ?? null }));
  const neById = new Map(ne.map(p => [p.id, p]));
  const neAt = (spec, what) => {
    const p = neById.get(spec.ne);
    if (!p || p.name !== spec.name) throw new Error(`${what}: il porto di Natural Earth ${spec.ne} non è «${spec.name}» (${p?.name})`);
    return p;
  };
  // righe con coordinate (ogni funzione) per paese e suddivisione, per i riquadri del riempimento; città per paese e nome, per
  // controllare EXTRA_COORDS; luoghi per nome (ogni funzione, ogni paese), per gli omonimi
  const pts = new Map(), cities = new Map(), coded = new Map(), places = new Map();
  const ports = new Map();   // codice → righe candidate
  const names = new Map();   // codice → altri nomi (per gli alias)
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const r of rows) {
    if (r.length < head.length) continue;
    const cc = r[col.Country], loc = r[col.Location];
    if (!/^[A-Z]{2}$/.test(cc) || !/^[A-Z2-9]{3}$/.test(loc) || r[col.Change] === 'X') continue;
    const xy = parseCoord(r[col.Coordinates]), sub = /^[A-Z0-9]{1,3}$/.test(r[col.Subdivision]) ? r[col.Subdivision] : '';
    if (xy) {
      coded.set(cc + loc, xy);
      push(pts, cc, xy);
      if (sub) push(pts, `${cc}|${sub}`, xy);
      for (const k of portNameKeys(r[col.Name])) {
        push(cities, `${cc}|${k}`, { sub, xy });
        push(places, k, { cc, sub, xy, port: r[col.Function][0] === '1' });
      }
    }
    if (r[col.Function][0] !== '1') continue;
    const name = cleanText(r[col.Name]).slice(0, 64);
    if (!name) continue;
    if (/[|;]/.test(name)) throw new Error('nome con | o ;: ' + name);
    const code = cc + loc;
    if (!ports.has(code)) ports.set(code, []);
    ports.get(code).push({ cc, loc, name, xy, date: r[col.Date] || '', sub });
  }
  // riquadro per il riempimento (gradi): della suddivisione o del paese (BOX_PAD_DEG e seguenti, qui sopra). Quello del
  // paese da solo era troppo largo: le righe degli Stati Uniti vanno da 10 N a 71 N e da -178 a +177, quelle del Regno Unito
  // da 0 a 61 N e da -175 a +44 (seconda revisione: USBEL con le coordinate di Belfast, USFPO delle Bahamas, USSJC del
  // Guatemala); per i paesi resta min/max perché un percentile toglieva porti veri ai margini (Tiksi, Pevek, Tuktoyaktuk)
  const boxes = new Map();
  const boxOf = (key, pad) => {
    if (!boxes.has(key)) {
      const list = pts.get(key) || [];
      let b = null;
      if (list.length) {
        const f = key.includes('|') && list.length >= PCT_MIN ? PCT / 100 : 0, n = list.length - 1;
        const la = list.map(x => x[0] / 60).sort((x, y) => x - y), lo = list.map(x => x[1] / 60).sort((x, y) => x - y);
        const lowI = Math.floor(f * n), highI = n - Math.floor(f * n);
        b = [la[lowI] - pad, lo[lowI] - pad, la[highI] + pad, lo[highI] + pad];
      }
      boxes.set(key, b);
    }
    return boxes.get(key);
  };
  const fillBox = (cc, sub) => (sub && (pts.get(`${cc}|${sub}`) || []).length >= SUB_MIN ? boxOf(`${cc}|${sub}`, SUB_PAD_DEG) : boxOf(cc, BOX_PAD_DEG));
  // un porto con lo stesso nome in un altro paese entro OTHER_KM dal porto di Natural Earth: il porto è suo (Belfast, Newark)
  const otherCountry = (cc, keys, p) => keys.some(k => (places.get(k) || []).some(c => c.port && c.cc !== cc
    && havKm([c.xy[0] / 60, c.xy[1] / 60], [p.lat, p.lon]) <= OTHER_KM));
  for (const code of Object.keys(coords)) if (!ports.has(code)) throw new Error(`EXTRA_COORDS ${code}: non è un porto dell'elenco`);
  const neByKey = new Map();
  for (const p of ne) for (const k of portNameKeys(p.name)) { if (!neByKey.has(k)) neByKey.set(k, []); neByKey.get(k).push(p); }
  const out = new Map();     // paese → [voci]
  const pos = new Map();     // codice → [latMin, lonMin] dei porti tenuti
  const keptRow = new Map();  // codice → riga scelta dei porti tenuti
  const ranked = new Set();   // codici dei porti tenuti con rango
  const stats = { ports: 0, filled: 0, extra: 0, major: 0, dropped: 0, refused: 0 };
  // primo giro: la riga di ogni codice, la posizione della fonte o di EXTRA_COORDS, o il porto di Natural Earth candidato
  const entries = [], fillUse = new Map();   // porto di Natural Earth → paesi dei codici che lo vorrebbero
  for (const code of [...ports.keys()].sort()) {
    // prima una riga con coordinate, poi la data (AAMM) più recente, poi il nome
    const list = ports.get(code).sort((a, b) => (!!b.xy - !!a.xy) || cmp(b.date, a.date) || cmp(a.name, b.name));
    const best = list[0];
    for (const x of list.slice(1)) if (x.name !== best.name) { if (!names.has(code)) names.set(code, new Set()); names.get(code).add(x.name); }
    let xy = best.xy, cand = null;
    if (!xy && coords[code]) {
      const p = neAt(coords[code], 'EXTRA_COORDS ' + code);
      // controllo: la città UN/LOCODE con lo stesso nome (stesso paese e, se c'è, stessa suddivisione) entro 30 km
      const near = portNameKeys(best.name).flatMap(k => cities.get(`${best.cc}|${k}`) || []).filter(c => !best.sub || !c.sub || c.sub === best.sub);
      if (near.length && !near.some(c => havKm([c.xy[0] / 60, c.xy[1] / 60], [p.lat, p.lon]) <= 30))
        throw new Error(`EXTRA_COORDS ${code}: «${p.name}» di Natural Earth a oltre 30 km dalla città UN/LOCODE «${best.name}»`);
      if (coords[code].city) {
        const xyc = coded.get(coords[code].city);
        if (!xyc || havKm([xyc[0] / 60, xyc[1] / 60], [p.lat, p.lon]) > 30)
          throw new Error(`EXTRA_COORDS ${code}: «${p.name}» di Natural Earth a oltre 30 km da ${coords[code].city}`);
      }
      xy = [Math.round(p.lat * 60), Math.round(p.lon * 60)];
      stats.extra++;
    } else if (xy && coords[code]) throw new Error(`EXTRA_COORDS ${code}: ha già le coordinate`);
    if (!xy) {
      // senza coordinate: il porto di Natural Earth con lo stesso nome, se è uno solo nel riquadro (fillBox) e non ha un
      // omonimo di un altro paese vicino (otherCountry)
      const b = fillBox(best.cc, best.sub), keys = portNameKeys(best.name), cands = new Set();
      if (b) for (const k of keys) for (const p of neByKey.get(k) || [])
        if (p.lat >= b[0] && p.lat <= b[2] && p.lon >= b[1] && p.lon <= b[3]) cands.add(p);
      if (cands.size === 1) {
        const p = [...cands][0];
        if (otherCountry(best.cc, keys, p)) stats.refused++;
        else { cand = p; if (!fillUse.has(p)) fillUse.set(p, new Set()); fillUse.get(p).add(best.cc); }
      }
    }
    entries.push({ code, best, xy, cand });
  }
  // secondo giro: un porto di Natural Earth che andrebbe bene per codici di due paesi non riempie nessuno dei due
  const dropped = [];
  for (const { code, best, xy: xy0, cand } of entries) {
    let xy = xy0;
    if (!xy && cand) {
      if (fillUse.get(cand).size > 1) stats.refused++;
      else { xy = [Math.round(cand.lat * 60), Math.round(cand.lon * 60)]; stats.filled++; }
    }
    if (!xy) { stats.dropped++; dropped.push(best); continue; }
    // porto grande: un porto di Natural Earth entro 15 km, o con lo stesso nome entro 50 km (Alessandria d'Egitto è a 25 km
    // dal suo); il più importante (scalerank più basso)
    const here = [xy[0] / 60, xy[1] / 60], keys = new Set(portNameKeys(best.name));
    let rank = null;
    for (const p of ne) {
      if (p.rank == null || (rank != null && p.rank >= rank)) continue;
      const km = havKm(here, [p.lat, p.lon]);
      if (km <= NEAR_KM || (km <= SAME_NAME_KM && portNameKeys(p.name).some(k => keys.has(k)))) rank = p.rank;
    }
    if (rank != null) { stats.major++; ranked.add(code); }
    if (!out.has(best.cc)) out.set(best.cc, []);
    const sub = best.cc === 'US' ? best.sub : '';
    out.get(best.cc).push(`${best.loc}|${best.name}|${xy[0]}|${xy[1]}` + (sub ? `|${rank ?? ''}|${sub}` : rank != null ? `|${rank}` : ''));
    pos.set(code, xy);
    keptRow.set(code, best);
    stats.ports++;
  }
  const kept = new Set(pos.keys());
  const primary = new Map();   // chiave di nome → codici (per non creare alias che coprono un nome vero)
  for (const [cc, list] of out) for (const x of list) for (const k of portNameKeys(x.split('|')[1])) {
    if (!primary.has(k)) primary.set(k, new Set()); primary.get(k).add(cc + x.slice(0, 3));
  }
  const alias = new Map(), bad = new Set();
  const addAlias = (k, code) => {
    if (!k || primary.has(k) || bad.has(k)) return;
    if (alias.has(k) && alias.get(k) !== code) { alias.delete(k); bad.add(k); return; }
    alias.set(k, code);
  };
  // altri nomi dello stesso codice (righe doppie, «Helsingfors (Helsinki)»)
  for (const [code, set] of names) if (kept.has(code)) for (const n of set) for (const k of portNameKeys(n)) addAlias(k, code);
  // alias.csv: «Vecchio = Nuovo» nello stesso paese, se il nuovo è il nome di un solo porto tenuto
  const arows = parseCsv(aliasCsv);
  arows.shift();
  for (const r of arows) {
    const m = /^(.+?)\s*=\s*(.+)$/.exec(r[1] || '');
    if (!m || !/^[A-Z]{2}$/.test(r[0])) continue;
    const target = [...new Set(portNameKeys(m[2]).flatMap(k => [...(primary.get(k) || [])]).filter(c => c.startsWith(r[0])))];
    if (target.length === 1) for (const k of portNameKeys(m[1])) addAlias(k, target[0]);
  }
  // scritti a mano: sempre, anche sopra un nome dell'elenco o un alias generato
  for (const [k0, code] of Object.entries(extra)) {
    const k = nameKey(k0);
    if (!kept.has(code)) throw new Error(`alias ${k0}: ${code} non è nell'elenco`);
    if (!k) throw new Error(`alias ${k0}: chiave vuota`);
    alias.set(k, code);
    bad.delete(k);
  }
  const codeAlias = new Map();
  for (const [from, spec] of Object.entries(codeAliases)) {
    if (!/^[A-Z]{2}[A-Z2-9]{3}$/.test(from) || kept.has(from)) throw new Error(`CODE_ALIASES ${from}: è già un porto dell'elenco`);
    if (!kept.has(spec.to)) throw new Error(`CODE_ALIASES ${from}: ${spec.to} non è nell'elenco`);
    const p = neAt(spec, 'CODE_ALIASES ' + from), xy = pos.get(spec.to);
    if (from.slice(0, 2) !== spec.to.slice(0, 2) || havKm([xy[0] / 60, xy[1] / 60], [p.lat, p.lon]) > 20)
      throw new Error(`CODE_ALIASES ${from}: ${spec.to} a oltre 20 km da «${p.name}» di Natural Earth`);
    codeAlias.set(from, spec.to);
  }
  // nomi ambigui (campo x): un porto di Natural Earth con un nome dell'elenco (o di un alias) ma a oltre AMBIGUOUS_KM da tutti
  // i porti dell'elenco con quel nome (PORT ELIZABETH del Sudafrica, oggi Gqeberha, e degli Stati Uniti): la sua posizione,
  // così la pagina non mostra come certo un omonimo lontano quando la nave è vicina a questo. Nomi condivisi (campo s, senza
  // posizioni: con tutte sarebbero 58 KB in più; i paesi, «US-PA» con lo stato, dei luoghi UN/LOCODE di ogni funzione con
  // coordinate e con quel nome a oltre AMBIGUOUS_KM da tutti i porti dell'elenco con quel nome (BARCELONA: Barcelona del
  // Brasile; il porto del Venezuela non è nell'elenco). Solo per i nomi di porti con rango (terza revisione): per un porto
  // senza rango la pagina fa comunque il controllo di lontananza, e il campo s dava 14 KB per 1.308 nomi di cui ne servivano
  // 361
  const named = new Map();   // chiave di nome → codici dei porti tenuti con quel nome (o alias)
  for (const [key, set] of primary) named.set(key, new Set(set));
  for (const [key, code] of alias) { if (!named.has(key)) named.set(key, new Set()); named.get(key).add(code); }
  const away = (key, ll) => [...named.get(key)].every(c => havKm([pos.get(c)[0] / 60, pos.get(c)[1] / 60], ll) > AMBIGUOUS_KM);
  const amb = new Map(), shared = new Map();
  const region = c => (c.cc === 'US' && c.sub ? `US-${c.sub}` : c.cc);
  for (const p of ne) for (const key of portNameKeys(p.name)) {
    if (!named.has(key) || !away(key, [p.lat, p.lon])) continue;
    if (!amb.has(key)) amb.set(key, new Set());
    amb.get(key).add(`${Math.round(p.lat * 60)},${Math.round(p.lon * 60)}`);
  }
  for (const key of named.keys()) {
    if (![...named.get(key)].some(c => ranked.has(c))) continue;
    const tags = new Set((places.get(key) || []).filter(c => away(key, [c.xy[0] / 60, c.xy[1] / 60])).map(region));
    if (tags.size) shared.set(key, tags);
  }
  // parole (campo w): nome di 5 lettere di un luogo UN/LOCODE di ogni funzione o di un porto di Natural Earth che non è il nome
  // di un porto dell'elenco (né un alias) e che letto come codice compatto («TRANA» → TR ANA) è un porto dell'elenco o un
  // codice in più: la pagina controlla la distanza anche per questa lettura
  const words = new Set();
  const wordOf = k => (/^[A-Z]{2}[A-Z2-9]{3}$/.test(k) && !named.has(k) && (kept.has(k) || codeAlias.has(k)) ? k : null);
  for (const key of places.keys()) if (wordOf(key)) words.add(key);
  for (const key of neByKey.keys()) if (wordOf(key)) words.add(key);
  // omonimi di posizione ignota (campo u): porti dell'elenco scartati perché senza coordinate con un nome dell'elenco o di un
  // alias generato, per paese («US-PA» per gli Stati Uniti, con lo stato): USALB Albany per ALBANY, GBPTL Portland (Dorset)
  // per PORTLAND, CAKIN Kingston per KINGSTON. Non conta se un porto tenuto con quel nome sta nello stesso paese e nella
  // stessa suddivisione (lo stesso luogo con due codici), né per gli alias scritti a mano (EXTRA_ALIASES: l'esonimo è una
  // scelta, come NAPLES → Napoli)
  const unk = new Map();
  const handKeys = new Set(Object.keys(extra).map(nameKey));
  for (const d of dropped) for (const key of new Set(portNameKeys(d.name))) {
    if (!named.has(key) || handKeys.has(key)) continue;
    if ([...named.get(key)].some(c => { const r = keptRow.get(c); return r.cc === d.cc && (!r.sub || !d.sub || r.sub === d.sub); })) continue;
    if (!unk.has(key)) unk.set(key, new Set());
    unk.get(key).add(d.cc === 'US' && d.sub ? `US-${d.sub}` : d.cc);
  }
  const c = {};
  for (const cc of [...out.keys()].sort()) c[cc] = out.get(cc).sort().join(';');
  const a = {};
  for (const k of [...alias.keys()].sort()) a[k] = alias.get(k);
  const k = {};
  for (const from of [...codeAlias.keys()].sort()) k[from] = codeAlias.get(from);
  const x = {};
  for (const key of [...amb.keys()].sort()) {
    x[key] = [...amb.get(key)].map(i => i.split(',').map(Number)).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  }
  const u = {};
  for (const key of [...unk.keys()].sort()) u[key] = [...unk.get(key)].sort();
  const s = {};
  for (const key of [...shared.keys()].sort()) s[key] = [...shared.get(key)].sort();
  return { json: { v: 2, src: `un-locode ${COMMIT.slice(0, 7)} + natural-earth ${NE.TAG}`, c, a, k, x, u, s, w: [...words].sort() },
    stats: { ...stats, alias: alias.size, codeAlias: codeAlias.size, ambiguous: amb.size, unknown: unk.size, shared: shared.size,
      words: words.size } };
}
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const from = opt('--da'), out = opt('--out') || path.join(__dirname, '..', 'vendor/unlocode/porti.json');
  const data = {};
  for (const [k, f] of Object.entries(FILES)) {
    const buf = from ? fs.readFileSync(path.join(from, f.name)) : Buffer.from(await (await fetch(f.url)).arrayBuffer());
    const got = sha256(buf);
    if (got !== f.sha256) { console.error(`${f.name}: SHA-256 ${got}, atteso ${f.sha256}`); process.exit(1); }
    data[k] = buf.toString('utf8');
  }
  const { json, stats } = build(data.codes, data.alias, JSON.parse(data.ports));
  const text = JSON.stringify(json) + '\n';
  fs.writeFileSync(out, text);
  const gz = require('node:zlib').gzipSync(text, { level: 9 }).length;
  console.log(`${out}: ${stats.ports} porti (${stats.filled} con la posizione da Natural Earth per nome, ${stats.extra} per codice, `
    + `${stats.major} grandi, ${stats.dropped} senza posizione scartati, di cui ${stats.refused} con un porto di Natural Earth rifiutato), `
    + `${stats.alias} alias, ${stats.codeAlias} codici in più, ${stats.ambiguous} nomi ambigui, ${stats.unknown} omonimi di posizione `
    + `ignota, ${stats.shared} nomi condivisi, ${stats.words} parole, ${Buffer.byteLength(text)} byte, ${gz} con gzip -9, SHA-256 ${sha256(text)}`);
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
module.exports = { parseCsv, parseCoord, build, EXTRA_ALIASES, EXTRA_COORDS, CODE_ALIASES, FILES, COMMIT, sha256 };
