#!/usr/bin/env node
// Piano 107: scarica da Wikidata (CC0) i dati delle navi con MMSI o IMO e scrive vendor/wikidata/navi.json (formato in
// vendor/wikidata/README.md). Lo lancia solo il workflow settimanale `wikidata-navi.yml`: il server non chiama mai Wikidata.
// Una sola query a lotti (sottoquery con LIMIT/OFFSET), POST con Accept JSON e User-Agent della repo; dopo un 429 si aspetta
// Retry-After; su timeout o 5xx il lotto si dimezza. Foto: autore e licenza da Commons (senza licenza la foto si scarta).
// Prima di scrivere: file valido per vesselinfo.js, almeno --min-mmsi MMSI e al più 10 MB; altrimenti uscita 1 e il file di prima
// resta com'è (scrittura in .tmp e rinomina).
const fs = require('fs');
const path = require('path');
const { isIMO, cleanText } = require('../public/ais-logic');
const { validateWikidata, WIKIDATA_MAX_BYTES } = require('../vesselinfo');

const ROOT = path.join(__dirname, '..');
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '1.0'; } catch { return '1.0'; } })();
const USER_AGENT = `BoatRadar/${VERSION} (https://github.com/lorenzomp7/BoatRadar)`;   // contatto = la repo, mai un'email
const DEFAULT_OUT = path.join(ROOT, 'vendor/wikidata/navi.json');
const TEXT_MAX = 80;
const RANK = 'http://wikiba.se/ontology#';

// ---- query ----
function buildQuery(limit, offset) {
  return `SELECT ?item ?mmsi ?mmsiRank ?mmsiEnd ?imo ?imoRank ?owner ?ownerLabel ?ownerRank ?ownerEnd ?inception ?builderLabel ?portLabel ?image WHERE {
  { SELECT ?item WHERE { { ?item wdt:P587 [] } UNION { ?item wdt:P458 [] } } GROUP BY ?item ORDER BY ?item LIMIT ${limit} OFFSET ${offset} }
  OPTIONAL { ?item p:P587 ?ms . ?ms ps:P587 ?mmsi ; wikibase:rank ?mmsiRank . OPTIONAL { ?ms pq:P582 ?mmsiEnd } }
  OPTIONAL { ?item p:P458 ?is . ?is ps:P458 ?imo ; wikibase:rank ?imoRank . }
  OPTIONAL { ?item p:P127 ?os . ?os ps:P127 ?owner ; wikibase:rank ?ownerRank . OPTIONAL { ?os pq:P582 ?ownerEnd } }
  OPTIONAL { ?item wdt:P729 ?inception }
  OPTIONAL { ?item wdt:P176 ?builder }
  OPTIONAL { ?item wdt:P532 ?port }
  OPTIONAL { ?item wdt:P18 ?image }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "it,en,mul" . }
}`;
}

// ---- aggregazione (pura) ----
const val = (b, k) => b?.[k]?.value;
const qidOf = uri => { const m = /\/entity\/Q(\d+)$/.exec(uri || ''); return m ? Number(m[1]) : 0; };
const live = (b, rank, end) => val(b, rank) !== `${RANK}DeprecatedRank` && val(b, end) == null;
const label = s => { const t = cleanText(s || '').slice(0, TEXT_MAX).trim(); return t && !/^Q\d+$/.test(t) ? t : ''; };
const fileOf = uri => {
  const m = /Special:FilePath\/(.+)$/.exec(uri || '');
  if (!m) return '';
  let f; try { f = decodeURIComponent(m[1]); } catch { return ''; }
  return f && !f.includes('/') && f.length <= 200 ? f : '';
};
// un solo valore per campo: quello di rango preferito se è uno solo, altrimenti l'unico valore distinto, altrimenti niente
function pickId(list) {
  const pref = new Set(list.filter(x => x.pref).map(x => x.v)), all = new Set(list.map(x => x.v));
  return pref.size === 1 ? [...pref][0] : all.size === 1 ? [...all][0] : 0;
}

// bindings dei risultati → [{ q, mmsi, imo, year, builder, port, owners: [{ q, name }], photo }] ordinate per Q; solo voci con
// almeno un identificativo valido e almeno un dato. MMSI presente su due voci: tolto da tutte e due.
function aggregate(bindings) {
  const by = new Map();
  for (const b of bindings) {
    const q = qidOf(val(b, 'item'));
    if (!q) continue;
    let it = by.get(q);
    if (!it) by.set(q, it = { mmsi: [], imo: [], years: new Set(), builder: new Set(), port: new Set(), owners: new Map(), photos: new Set() });
    const m = val(b, 'mmsi');
    if (m != null && /^\d{9}$/.test(m) && live(b, 'mmsiRank', 'mmsiEnd')) it.mmsi.push({ v: Number(m), pref: val(b, 'mmsiRank') === `${RANK}PreferredRank` });
    const i = val(b, 'imo');
    if (i != null && /^\d{7}$/.test(i) && isIMO(Number(i)) && val(b, 'imoRank') !== `${RANK}DeprecatedRank`) it.imo.push({ v: Number(i), pref: val(b, 'imoRank') === `${RANK}PreferredRank` });
    const oq = qidOf(val(b, 'owner')), on = label(val(b, 'ownerLabel'));
    if (oq && on && live(b, 'ownerRank', 'ownerEnd')) it.owners.set(oq, on);
    const y = /^(-?\d{4})-/.exec(val(b, 'inception') || '');
    if (y && Number(y[1]) >= 1700 && Number(y[1]) <= 2200) it.years.add(Number(y[1]));
    const bl = label(val(b, 'builderLabel')); if (bl) it.builder.add(bl);
    const pl = label(val(b, 'portLabel')); if (pl) it.port.add(pl);
    const f = fileOf(val(b, 'image')); if (f) it.photos.add(f);
  }
  const first = set => [...set].sort()[0] || '';
  const items = [...by].sort((a, b) => a[0] - b[0]).map(([q, it]) => ({
    q, mmsi: pickId(it.mmsi), imo: pickId(it.imo), year: it.years.size ? Math.min(...it.years) : 0, builder: first(it.builder), port: first(it.port),
    owners: [...it.owners].sort((a, b) => a[0] - b[0]).map(([oq, name]) => ({ q: oq, name })), photo: first(it.photos) }));
  const count = new Map();
  for (const it of items) if (it.mmsi) count.set(it.mmsi, (count.get(it.mmsi) || 0) + 1);
  for (const it of items) if (it.mmsi && count.get(it.mmsi) > 1) it.mmsi = 0;
  return items.filter(it => (it.mmsi || it.imo) && (it.year || it.builder || it.port || it.owners.length || it.photo));
}

// ---- scrittura (pura, deterministica) ----
// photos: Map nome file → { author, license }; le foto senza licenza non ci sono e la voce resta senza foto.
function encode(items, photos, generated) {
  const s = [], w = [], f = [], sIdx = new Map(), wIdx = new Map(), fIdx = new Map();
  const put = (table, map, key, entry) => { if (!map.has(key)) { map.set(key, table.length); table.push(entry); } return map.get(key); };
  const rows = items.slice().sort((a, b) => a.q - b.q).map(it => {
    const b = it.builder ? put(s, sIdx, it.builder, it.builder) : -1;
    const o = it.owners.length ? it.owners.map(x => put(w, wIdx, x.q, [x.q, x.name])) : 0;
    const p = it.port ? put(s, sIdx, it.port, it.port) : -1;
    const ph = it.photo && photos.has(it.photo) ? put(f, fIdx, it.photo, [it.photo, photos.get(it.photo).author, photos.get(it.photo).license]) : -1;
    const row = [it.q, it.mmsi, it.imo, it.year, b, o, p, ph];
    const EMPTY = [null, 0, 0, 0, -1, 0, -1, -1];   // valore «assente» di ogni posizione (0 è un indice valido solo per cantiere, porto e foto)
    while (row.length > 3 && row[row.length - 1] === EMPTY[row.length - 1]) row.pop();   // gli assenti finali si tolgono
    return JSON.stringify(row);
  });
  const lines = t => t.length ? '\n' + t.map(x => JSON.stringify(x)).join(',\n') + '\n' : '';
  return `{"v":1,"generated":${JSON.stringify(generated)},"source":"Wikidata (CC0)",\n"s":[${lines(s)}],\n"w":[${lines(w)}],\n"f":[${lines(f)}],\n"n":[${rows.length ? '\n' + rows.join(',\n') + '\n' : ''}]}\n`;
}

// ---- rete ----
const sleep = ms => new Promise(r => setTimeout(r, ms));
class HttpError extends Error { constructor(status) { super(`HTTP ${status}`); this.status = status; } }
class TimeoutError extends Error { constructor() { super('tempo scaduto'); } }

// POST con 429 → attesa di Retry-After (al massimo 120 s, 5 volte); tempo scaduto e 5xx salgono a chi chiama (dimezza il lotto)
async function post(url, bodyParams, { accept, timeoutMs, log = () => {} }) {
  for (let tries = 0; ; tries++) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Encoding': 'gzip',
        'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(bodyParams), signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new TimeoutError();
      throw err;
    }
    if (res.status === 429 && tries < 5) {
      const wait = Math.min(120, Math.max(1, Number(res.headers.get('retry-after')) || 60));
      log(`429: aspetto ${wait} s`);
      await res.arrayBuffer().catch(() => {});
      await sleep(wait * 1000);
      continue;
    }
    if (!res.ok) { await res.arrayBuffer().catch(() => {}); throw new HttpError(res.status); }
    try { return await res.json(); } catch (err) { if (err?.name === 'TimeoutError') throw new TimeoutError(); throw new Error('risposta non valida'); }
  }
}

async function fetchAll(o) {
  const bindings = [];
  let offset = 0, size = o.lotto;
  for (;;) {
    let body;
    try {
      body = await post(o.endpoint, { query: buildQuery(size, offset), format: 'json' }, { accept: 'application/sparql-results+json', timeoutMs: o.timeout, log: o.log });
    } catch (err) {
      const retryable = err instanceof TimeoutError || (err instanceof HttpError && err.status >= 500);
      if (!retryable || size <= o.lottoMin) throw new Error(`SPARQL: ${err.message} (lotto ${size}, da ${offset})`);
      size = Math.max(o.lottoMin, Math.floor(size / 2));
      o.log(`lotto dimezzato a ${size}`);
      continue;
    }
    const rows = body?.results?.bindings;
    if (!Array.isArray(rows)) throw new Error('SPARQL: risposta senza risultati');
    bindings.push(...rows);
    const items = new Set(rows.map(b => val(b, 'item'))).size;
    offset += size;
    o.log(`lotto fino a ${offset}: ${items} navi`);
    if (items < size) return bindings;
    await sleep(o.pausa);
  }
}

const stripHtml = s => cleanText(String(s || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/[<>]/g, '')).slice(0, TEXT_MAX).trim();

// metadati da Commons: Map nome file → { author, license }, 50 titoli per richiesta
async function fetchPhotos(files, o) {
  const out = new Map();
  for (let i = 0; i < files.length; i += 50) {
    const chunk = files.slice(i, i + 50);
    const body = await post(o.commons, { action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName',
      maxlag: '5', titles: chunk.map(f => 'File:' + f).join('|') }, { accept: 'application/json', timeoutMs: o.timeout, log: o.log });
    const alias = new Map((body?.query?.normalized || []).map(n => [n.to, n.from]));
    for (const page of Object.values(body?.query?.pages || {})) {
      const meta = page?.imageinfo?.[0]?.extmetadata;
      const license = stripHtml(meta?.LicenseShortName?.value);
      if (!license) continue;            // senza licenza la foto non si usa
      const author = stripHtml(meta?.Artist?.value) || 'autore sconosciuto';
      for (const title of [page.title, alias.get(page.title)]) {
        const name = String(title || '').replace(/^File:/, '');
        for (const f of chunk) if (f === name || f.replace(/ /g, '_') === name.replace(/ /g, '_')) out.set(f, { author, license });
      }
    }
    await sleep(o.pausa);
  }
  return out;
}

// true se il file `file` esiste e ha gli stessi dati di `text` (JSON), ignorando `generated`
function sameData(file, text) {
  try {
    const strip = t => { const j = JSON.parse(t); delete j.generated; return JSON.stringify(j); };
    return strip(fs.readFileSync(file, 'utf8')) === strip(text);
  } catch { return false; }
}

function parseArgs(argv, env = process.env) {
  const o = { out: DEFAULT_OUT, endpoint: env.WIKIDATA_SPARQL_URL || 'https://query.wikidata.org/sparql', commons: 'https://commons.wikimedia.org/w/api.php',
    lotto: 5000, lottoMin: 500, pausa: 1000, minMmsi: 30000, ora: null, timeout: 70000, maxBytes: WIKIDATA_MAX_BYTES };
  const num = { '--lotto': 'lotto', '--lotto-min': 'lottoMin', '--pausa': 'pausa', '--min-mmsi': 'minMmsi', '--timeout': 'timeout', '--max-bytes': 'maxBytes' };
  const str = { '--out': 'out', '--endpoint': 'endpoint', '--commons': 'commons', '--ora': 'ora' };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i], v = argv[i + 1];
    if (v == null) throw new Error(`manca il valore di ${k}`);
    if (num[k]) { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error(`valore non valido per ${k}`); o[num[k]] = n; }
    else if (str[k]) o[str[k]] = v;
    else throw new Error(`opzione sconosciuta: ${k}`);
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  o.log = m => console.log(m);
  const bindings = await fetchAll(o);
  const items = aggregate(bindings);
  const files = [...new Set(items.map(i => i.photo).filter(Boolean))].sort();
  const photos = files.length ? await fetchPhotos(files, o) : new Map();
  const text = encode(items, photos, o.ora || new Date().toISOString());
  const mmsi = items.filter(i => i.mmsi).length;
  if (mmsi < o.minMmsi) throw new Error(`solo ${mmsi} MMSI (minimo ${o.minMmsi}): file non scritto`);
  const bytes = Buffer.byteLength(text);
  if (bytes > o.maxBytes) throw new Error(`file di ${bytes} byte, oltre il tetto di ${o.maxBytes}: non scritto`);
  validateWikidata(JSON.parse(text));
  // dati uguali a quelli già scritti (salvo `generated`): il file non si tocca, così il workflow non fa né commit né deploy
  if (sameData(o.out, text)) { console.log('dati invariati: file non riscritto'); return; }
  const tmp = o.out + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, o.out);
  console.log(`scritte ${items.length} navi (${mmsi} con MMSI, ${photos.size} foto), ${bytes} byte`);
}

module.exports = { buildQuery, aggregate, encode, sameData, USER_AGENT };
if (require.main === module) main(process.argv.slice(2)).catch(err => { console.error('errore:', err.message); process.exit(1); });
