#!/usr/bin/env node
// vendor/naturalearth/mari.json (gruppo 5, lotto C, punto 50): mari, oceani e porti di Natural Earth v5.1.2 (pubblico
// dominio, https://github.com/nvkelso/natural-earth-vector) ridotti per la pagina, che dice «mar Ligure · 8 NM a SO di
// Savona» nella scheda della nave.
// Uso: node tools/mari-ne.js [--da CARTELLA] [--out vendor/naturalearth/mari.json]
//   --da: cartella con ne_10m_geography_marine_polys.geojson e ne_10m_ports.geojson già scaricati; senza, li scarica da
//   raw.githubusercontent.com (tag v5.1.2). In ogni caso controlla lo SHA-256 dei due file contro quelli fissati qui
//   sotto ed esce con 1 se non tornano.
// Uscita deterministica (stesso ingresso → stessi byte): { v: 1, src, seas: [{ n, r, b, p }], ports: [[nome, x, y]] } con
// le coordinate in centesimi di grado interi; n = name_it || name (senza nome il poligono si salta), r = scalerank,
// b = [w, s, e, n] del mare, p = poligoni [[anello esterno, buchi…]] con ogni anello piatto [x, y, dx, dy, dx, dy, …]
// aperto (senza ripetere il primo punto): il primo punto assoluto, gli altri come differenza dal precedente (piccoli
// interi: 175 KB e 69 KB gzip invece di 258 e 111), semplificato con Douglas-Peucker a 0,05°.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const TAG = 'v5.1.2';
const BASE = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${TAG}/geojson/`;
const FILES = {
  seas: { name: 'ne_10m_geography_marine_polys.geojson', sha256: '53f865e8ffa966cdd402145c82c5cd14ee7ce974cd0eb9a3f59f03a4cfd2d66c' },
  ports: { name: 'ne_10m_ports.geojson', sha256: 'c5a5028f5187a5e1b9fe7f0fab99804a8be7482099a2365d404fb7e9dd6b5457' },
};
const EPS = 0.05;   // tolleranza di Douglas-Peucker in gradi

// distanza (gradi) di p dal segmento a-b, nel piano lon/lat
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
// Douglas-Peucker iterativo: indici tenuti della linea pts (primo e ultimo sempre)
function simplify(pts, eps = EPS) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let best = -1, far = 0;
    for (let k = i + 1; k < j; k++) { const d = segDist(pts[k], pts[i], pts[j]); if (d > far) { far = d; best = k; } }
    if (best >= 0 && far > eps) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}
// anello GeoJSON (chiuso) → piatto in centesimi, aperto, senza punti doppi consecutivi; null se restano meno di 3 punti.
// L'anello chiuso è diviso in due metà con il punto più lontano dal primo, così Douglas-Peucker non lo riduce a una linea.
function ring(coords) {
  const pts = coords.slice(0, -1);
  if (pts.length < 3) return null;
  let far = 0, fi = 0;
  pts.forEach((p, k) => { const d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if (d > far) { far = d; fi = k; } });
  const a = simplify(pts.slice(0, fi + 1)), b = simplify([...pts.slice(fi), pts[0]]);
  const out = [];
  for (const p of [...a, ...b.slice(1, -1)]) {
    const x = Math.round(p[0] * 100), y = Math.round(p[1] * 100);
    if (out.length && out[out.length - 2] === x && out[out.length - 1] === y) continue;
    out.push(x, y);
  }
  if (out.length >= 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  return out.length >= 6 ? out : null;
}
// Nomi in italiano con le maiuscole uniformi (revisione 9): parola generica iniziale minuscola («mar Ligure», «mare di
// Bering», «golfo del Messico», «baia di Mackenzie»), la prima parola dopo di lei e le preposizioni con la maiuscola
// («oceano Antartico», «mar Glaciale Artico»); il resto com'è in Natural Earth. Nomi senza parola generica invariati.
const GENERIC = new Set(['mar', 'mare', 'oceano', 'golfo', 'baia', 'baía', 'bahía', 'stretto', 'stretti', 'canale', 'canal', 'lago',
  'laguna', 'lagoa', 'fiordo', 'bacino', 'passaggio', 'seno', 'guba', 'fiume', 'rio']);
const LINKS = new Set(['di', 'del', 'della', 'dello', 'dei', 'degli', 'delle', 'de', 'do', 'dos', 'da', 'a', 'e']);
function seaName(name) {
  const words = String(name).trim().split(/\s+/);
  if (!GENERIC.has(words[0].toLowerCase())) return words.join(' ');
  words[0] = words[0].toLowerCase();
  let k = 1;
  while (k < words.length && (LINKS.has(words[k].toLowerCase()) || /^(d|dell|dall|nell)'$/i.test(words[k]))) { words[k] = words[k].toLowerCase(); k++; }
  if (k < words.length) words[k] = words[k].replace(/^(d'|dell'|l')?(\p{L})/iu, (_, pre, c) => (pre || '').toLowerCase() + c.toUpperCase());
  return words.join(' ');
}
function build(seasJson, portsJson) {
  const seas = [];
  for (const f of seasJson.features) {
    const pr = f.properties || {}, n = pr.name_it || pr.name ? seaName(pr.name_it || pr.name) : '';
    if (!n || !f.geometry) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    const p = [];
    for (const poly of polys) {
      const outer = ring(poly[0]);
      if (!outer) continue;
      p.push([outer, ...poly.slice(1).map(ring).filter(Boolean)]);
    }
    if (!p.length) continue;
    let w = Infinity, s = Infinity, e = -Infinity, nn = -Infinity;
    for (const poly of p) for (let k = 0; k < poly[0].length; k += 2) {
      w = Math.min(w, poly[0][k]); e = Math.max(e, poly[0][k]); s = Math.min(s, poly[0][k + 1]); nn = Math.max(nn, poly[0][k + 1]);
    }
    const delta = r => r.map((v, k) => (k < 2 ? v : v - r[k - 2]));
    seas.push({ n, r: Number.isInteger(pr.scalerank) ? pr.scalerank : null, b: [w, s, e, nn], p: p.map(poly => poly.map(delta)) });
  }
  const ports = portsJson.features.filter(f => f.properties?.name && f.geometry?.type === 'Point')
    .map(f => [String(f.properties.name).trim(), Math.round(f.geometry.coordinates[0] * 100), Math.round(f.geometry.coordinates[1] * 100)]);
  return { v: 1, src: `natural-earth ${TAG}`, seas, ports };
}
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

async function main() {
  const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const from = opt('--da'), out = opt('--out') || path.join(__dirname, '..', 'vendor/naturalearth/mari.json');
  const data = {};
  for (const [k, f] of Object.entries(FILES)) {
    const buf = from ? fs.readFileSync(path.join(from, f.name))
      : Buffer.from(await (await fetch(BASE + f.name)).arrayBuffer());
    const got = sha256(buf);
    if (got !== f.sha256) { console.error(`${f.name}: SHA-256 ${got}, atteso ${f.sha256}`); process.exit(1); }
    data[k] = JSON.parse(buf.toString('utf8'));
  }
  const json = JSON.stringify(build(data.seas, data.ports));
  fs.writeFileSync(out, json);
  const res = JSON.parse(json), verts = res.seas.reduce((a, s) => a + s.p.reduce((b, poly) => b + poly.reduce((c, r) => c + r.length / 2, 0), 0), 0);
  console.log(`${out}: ${res.seas.length} mari, ${verts} vertici, ${res.ports.length} porti, ${json.length} byte, SHA-256 ${sha256(json)}`);
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
module.exports = { simplify, ring, build, seaName, sha256, FILES, TAG };
