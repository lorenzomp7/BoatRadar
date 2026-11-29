// Lotto A (punti 18, 16, 14, 15 + 64): simboli della mappa, funzioni pure di public/ais-logic.js.
// Punto 18: nove categorie di tipo (chiavi nuove, alias «service» per i filtri salvati e le pagine vecchie) e palette
// controllata per contrasto e daltonismo. Esegui con: npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const AL = require('../public/ais-logic');
const { tipi: TIPI } = require('./fixtures/tipi-nave.json');

const KEYS = ['cargo', 'tanker', 'passenger', 'highspeed', 'fishing', 'pleasure', 'tug', 'authority', 'other'];

test('punto 18: TYPES con nove categorie nell\'ordine della legenda, etichette e colori', () => {
  assert.deepEqual(AL.TYPES.map(t => t.key), KEYS);
  const label = Object.fromEntries(AL.TYPES.map(t => [t.key, t.label]));
  assert.equal(label.highspeed, 'Unità veloce / aliscafo');
  assert.equal(label.tug, 'Rimorchio, pilota e servizi');
  assert.equal(label.authority, 'Soccorso, autorità e militari');
  for (const t of AL.TYPES) assert.match(t.color, /^#[0-9a-f]{6}$/i, t.key);
  assert.equal(new Set(AL.TYPES.map(t => t.color)).size, AL.TYPES.length, 'un colore per categoria');
});

test('punto 18: typeOf per ogni codice 0-99 come test/fixtures/tipi-nave.json; mancante, null e fuori = other', () => {
  for (const { code, typeOf } of TIPI) assert.equal(AL.typeOf(code).key, typeOf, `codice ${code}`);
  // le chiavi della fixture seguono la decisione 1 del piano (scritte a mano qui, non dal codice)
  const want = t => (t >= 70 && t <= 79 ? 'cargo' : t >= 80 && t <= 89 ? 'tanker' : t >= 60 && t <= 69 ? 'passenger'
    : (t >= 40 && t <= 49) || (t >= 20 && t <= 29) ? 'highspeed' : t === 30 ? 'fishing' : t === 36 || t === 37 ? 'pleasure'
    : [31, 32, 33, 34, 50, 52, 53, 54, 56, 57].includes(t) ? 'tug' : [35, 51, 55, 58, 59].includes(t) ? 'authority' : 'other');
  for (const { code, typeOf } of TIPI) assert.equal(typeOf, want(code), `fixture, codice ${code}`);
  for (const t of [undefined, null, -1, 100, 255, 30.5]) assert.equal(AL.typeOf(t).key, 'other', String(t));
});

test('punto 18: alias service = tug + authority nei filtri; filterKey scrive sempre le chiavi nuove', () => {
  assert.deepEqual(AL.TYPE_ALIASES, { service: ['tug', 'authority'] });
  assert.deepEqual(AL.parseFilter({ types: 'service' }).types, ['tug', 'authority']);
  assert.equal(AL.filterKey(AL.parseFilter({ types: 'service,cargo' })), 'types=cargo,tug,authority');
  assert.equal(AL.filterKey(AL.parseFilter({ types: 'tug,service' })), 'types=tug,authority', 'senza doppioni');
  // le chiavi con sole categorie di prima non cambiano
  assert.equal(AL.filterKey(AL.parseFilter({ types: 'cargo,tanker' })), 'types=cargo,tanker');
  // tutte le categorie, anche con l'alias al posto di tug e authority, = nessun filtro
  assert.equal(AL.parseFilter({ types: KEYS.join(',') }), null);
  assert.equal(AL.parseFilter({ types: 'cargo,tanker,passenger,highspeed,fishing,pleasure,service,other' }), null);
  // l'alias vale solo per i tipi: status=service non è uno stato
  assert.equal(AL.parseFilter({ status: 'service' }), null);
  // la pagina vecchia mandava le sette chiavi di prima (con service): resta un filtro, highspeed esclusa
  assert.deepEqual(AL.parseFilter({ types: 'cargo,tanker,passenger,fishing,pleasure,service,other' }).types,
    ['cargo', 'tanker', 'passenger', 'fishing', 'pleasure', 'tug', 'authority', 'other']);
  // passesFilter con le chiavi nuove
  const f = AL.parseFilter({ types: 'service' }), p = { sog: 3, navStat: 0, ts: 0 };
  assert.equal(AL.passesFilter(p, { shipType: 31 }, f, 0), true);
  assert.equal(AL.passesFilter(p, { shipType: 51 }, f, 0), true);
  assert.equal(AL.passesFilter(p, { shipType: 45 }, f, 0), false);
});

// Palette (decisione 2): ricavata da Okabe-Ito. Ogni colore almeno 3:1 sul fondo senza tile (#0b1118) e sulla mappa
// invertita (stesse formule di test/pagina-vm.test.js), e le coppie distinte in OKLab a vista normale e con protanopia e
// deuteranopia simulate (matrici di Viénot, Brettel e Mollon 1999 in RGB lineare). Soglie: normale ≥ 0,15, simulate
// ≥ 0,09 (la palette di prima con sette categorie: 0,10, 0,056, 0,040).
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = c => { const l = c.map(lin); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const clamp = v => Math.max(0, Math.min(1, v));
function tileFilter(c) {
  c = c.map(v => 1 - v);
  const m = [[-0.574, 1.43, 0.144], [0.426, 0.43, 0.144], [0.426, 1.43, -0.856]];
  c = m.map(r => clamp(r[0] * c[0] + r[1] * c[1] + r[2] * c[2]));
  return c.map(v => clamp((clamp(v * 0.9) - 0.5) * 0.9 + 0.5));
}
const mul = (m, v) => m.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const VIENOT = {
  protanopia: [[0.11238, 0.88762, 0], [0.11238, 0.88762, 0], [0.00401, -0.00401, 1]],
  deuteranopia: [[0.29275, 0.70725, 0], [0.29275, 0.70725, 0], [-0.02234, 0.02234, 1]],
};
function oklab(linear) {
  const lms = mul([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
    [0.0883024619, 0.2817188376, 0.6299787005]], linear).map(Math.cbrt);
  return mul([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099],
    [0.0259040371, 0.7827717662, -0.8086757660]], lms);
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('punto 18: palette, ogni colore almeno 3:1 sul fondo scuro e sulla mappa invertita', () => {
  const backgrounds = { 'senza tile': rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')), mare: tileFilter(rgb('#aad3df')),
    bosco: tileFilter(rgb('#add19e')), residenziale: tileFilter(rgb('#e0dfdf')) };
  for (const t of AL.TYPES) for (const [name, bg] of Object.entries(backgrounds)) {
    const r = ratio(rgb(t.color), bg);
    assert.ok(r >= 3, `${t.key} ${t.color} su ${name}: ${r.toFixed(2)}:1`);
  }
});

test('punto 18: palette distinta in OKLab a vista normale e con protanopia e deuteranopia simulate', () => {
  const MIN = { normale: 0.15, protanopia: 0.09, deuteranopia: 0.09 };
  for (const [vision, min] of Object.entries(MIN)) {
    const seen = AL.TYPES.map(t => {
      const l = rgb(t.color).map(lin);
      return oklab(VIENOT[vision] ? mul(VIENOT[vision], l).map(clamp) : l);
    });
    for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) {
      const d = dist(seen[i], seen[j]);
      assert.ok(d >= min, `${vision}: ${AL.TYPES[i].key}-${AL.TYPES[j].key} ${d.toFixed(3)} < ${min}`);
    }
  }
});

// Punto 16: simboli per zoom, lunghezza e classe B
test('punto 16: lengthScale per lunghezza (confini 99/100/200/201) e lunghezza non nota', () => {
  assert.equal(AL.lengthScale(99), 0.75);
  assert.equal(AL.lengthScale(100), 0.9);
  assert.equal(AL.lengthScale(200), 0.9);
  assert.equal(AL.lengthScale(201), 1.1);
  for (const x of [null, undefined, 0, -5, NaN, '150', Infinity]) assert.equal(AL.lengthScale(x), 0.75, String(x));
});

test('punto 16: symbolSpec ai confini di zoom 5/6 e 11/12, classe B, selezionata a zoom 3', () => {
  const s = o => AL.symbolSpec({ heading: 90, short: false, lat: 44, ...o });
  // zoom ≤ 5: punto piccolo (0,6 × base), anche con la prua nota
  assert.deepEqual([s({ zoom: 5, length: 150 }).shape, s({ zoom: 5, length: 150 }).r], ['dot', 2.4]);
  // 6-11: freccia × lengthScale
  assert.deepEqual([s({ zoom: 6, length: 150 }).shape, s({ zoom: 6, length: 150 }).r], ['arrow', 3.6]);
  assert.equal(s({ zoom: 11, length: 250 }).r, 4.4);
  // da 12: freccia × 1,25 × lengthScale
  assert.equal(s({ zoom: 12, length: 250 }).r, 5.5);
  assert.equal(s({ zoom: 12 }).r, 3.75, 'lunghezza non nota: 0,75');
  // senza direzione: punto anche da vicino, della stessa grandezza
  assert.deepEqual([s({ zoom: 12, heading: null, length: 250 }).shape, s({ zoom: 12, heading: null, length: 250 }).r], ['dot', 5.5]);
  // classe B: vuota a ogni zoom
  for (const zoom of [3, 8, 14]) assert.equal(s({ zoom, cls: 'B' }).hollow, true);
  assert.equal(s({ zoom: 8 }).hollow, false);
  // selezionata (base 8): a zoom 3 resta freccia
  const sel = s({ zoom: 3, selected: true, length: 150 });
  assert.deepEqual([sel.shape, sel.r], ['arrow', 7.2]);
  assert.equal(s({ zoom: 3, selected: true, heading: null }).shape, 'dot');
  // area toccabile: la punta della freccia (2 r), mai sotto il doppio della base (come prima del punto 16)
  assert.equal(s({ zoom: 6 }).hit, 8);
  assert.equal(s({ zoom: 6, selected: true }).hit, 16);
  assert.equal(s({ zoom: 12, length: 250 }).hit, 11);
  assert.equal(s({ zoom: 4 }).hit, 4, 'punto da lontano: la base, come il cerchio di prima');
  for (const x of [s({ zoom: 8 }), s({ zoom: 3 })]) assert.deepEqual([x.cx, x.cy, x.dashed], [0, 0, false]);
  // ingressi strani: mai eccezioni, sempre numeri finiti
  const odd = AL.symbolSpec({});
  assert.ok(Number.isFinite(odd.r) && Number.isFinite(odd.hit) && odd.shape === 'dot');
});

test('punto 16: symbol(p) aggiunge hollow (classe B) e fromCog (direzione dalla rotta)', () => {
  assert.equal(AL.symbol({ cls: 'B', heading: 10 }).hollow, true);
  assert.equal(AL.symbol({ heading: 10 }).hollow, false);
  assert.equal(AL.symbol({ heading: 10, sog: 5, cog: 30 }).fromCog, false, 'prua vera');
  assert.equal(AL.symbol({ heading: 511, sog: 5, cog: 30 }).fromCog, true, 'rotta di una nave in moto');
  assert.equal(AL.symbol({ sog: 0, cog: 30 }).fromCog, false, 'nessuna direzione');
});

// Punto 14: vettore di rotta e indicatore di accostata
test('punto 14: turnRate (ROT AIS → °/min) e turnSide', () => {
  for (const r of [-128, 127, -127, 128, -129, 1.5, NaN, null, undefined, '5']) assert.equal(AL.turnRate(r), null, String(r));
  assert.equal(AL.turnRate(0), 0);
  // ROT_AIS = 4,733 × √(°/min): 5 → (5 / 4,733)² ≈ 1,116 °/min, segno = lato
  assert.ok(Math.abs(AL.turnRate(5) - (5 / 4.733) ** 2) < 1e-12);
  assert.ok(Math.abs(AL.turnRate(-5) + (5 / 4.733) ** 2) < 1e-12);
  assert.ok(Math.abs(AL.turnRate(126) - 708.7) < 0.1, '126 ≈ 708,7 °/min');
  assert.equal(AL.turnSide(5), 'right');
  assert.equal(AL.turnSide(-5), 'left');
  assert.equal(AL.turnSide(127), 'right', 'oltre 5°/30 s a dritta: lato noto anche senza la velocità');
  assert.equal(AL.turnSide(-127), 'left');
  for (const r of [0, -128, 1.5, null]) assert.equal(AL.turnSide(r), null, String(r));
});

test('punto 14: predictorPath, linea dritta, arco fermo a 180°, tacche al minuto, nave ferma, antimeridiano', () => {
  const fix = { lat: 44, lon: 9, cog: 90, sog: 10 };
  const straight = AL.predictorPath(fix);
  assert.equal(straight.points.length, 37, '6 min a passi di 10 s');
  assert.deepEqual(straight.ticks, [0, 6, 12, 18, 24, 30, 36], '7 tacche in 6 min');
  const end = straight.points.at(-1), dist = 10 * AL.KN * 360;
  assert.ok(Math.abs(end.lat - 44) < 1e-6, 'verso est la latitudine resta');
  const m = (end.lon - 9) * Math.PI / 180 * AL.R_EARTH * Math.cos(44 * Math.PI / 180);
  assert.ok(Math.abs(m - dist) < 1, `${m} m invece di ${dist}`);
  // accostata a dritta di 60 °/min: dopo 3 min ha girato di 180° e si ferma
  const arc = AL.predictorPath(fix, { rate: 60 });
  assert.equal(arc.points.length, 19, '18 passi da 10° fino a 180°');
  assert.deepEqual(arc.ticks, [0, 6, 12, 18]);
  assert.ok(arc.points.at(-1).lat < 44, 'girando a dritta verso est va a sud');
  // a sinistra: verso nord
  assert.ok(AL.predictorPath(fix, { rate: -60 }).points.at(-1).lat > 44);
  // rate piccola: arco di 6 minuti intero
  assert.equal(AL.predictorPath(fix, { rate: 2 }).points.length, 37);
  // nave ferma, rotta o velocità mancanti: vuoto
  for (const f of [{ ...fix, sog: 0.5 }, { ...fix, sog: 102.3 }, { ...fix, cog: 360 }, { ...fix, cog: null }, { lat: 44, lon: 9 }, null])
    assert.deepEqual(AL.predictorPath(f), { points: [], ticks: [] }, JSON.stringify(f));
  // antimeridiano: longitudini normalizzate e finite
  const am = AL.predictorPath({ lat: -10, lon: 179.99, cog: 90, sog: 30 });
  assert.ok(am.points.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lon) && p.lon >= -180 && p.lon < 180));
  assert.ok(am.points.at(-1).lon < 0, 'oltre l\'antimeridiano');
  // passi diversi
  assert.equal(AL.predictorPath(fix, { minutes: 1, stepS: 30 }).points.length, 3);
});

// Punti 15 e 64: sagoma, centro dello scafo e dimensioni ripulite
test('punto 64: cleanDims, dimensioni ripulite', () => {
  assert.deepEqual(AL.cleanDims([100, 20, 10, 8]), { length: 120, width: 18, a: 100, b: 20, c: 10, d: 8, antennaKnown: true, widthEstimated: false });
  assert.equal(AL.cleanDims([50, 50, 10, 10]).antennaKnown, false, 'A = B e C = D: antenna al centro, probabilmente non indicata');
  // A o B a zero: lunghezza divisa a metà (antenna non nota per lungo); idem C o D
  assert.deepEqual(AL.cleanDims([80, 0, 0, 12]), { length: 80, width: 12, a: 40, b: 40, c: 6, d: 6, antennaKnown: true, widthEstimated: false });
  // 120 × 40 m: rapporto 3 su una nave oltre 40 m, larghezza stimata = lunghezza / 7
  const wide = AL.cleanDims([100, 20, 20, 20]);
  assert.equal(Math.round(wide.width), 17);
  assert.equal(wide.widthEstimated, true);
  assert.equal(wide.c, wide.d);
  // senza larghezza: stimata
  assert.deepEqual([AL.cleanDims([70, 0, 0, 0]).width, AL.cleanDims([70, 0, 0, 0]).widthEstimated], [10, true]);
  // barca di 12 × 4 m (rapporto 3, ma sotto 40 m): resta
  assert.equal(AL.cleanDims([8, 4, 2, 2]).width, 4);
  for (const bad of [null, [0, 0, 5, 5], [512, 1, 1, 1], [-1, 5, 1, 1], [10.5, 5, 1, 1], [10, 5, 64, 1], [10, 5, 1], 'x', {}])
    assert.equal(AL.cleanDims(bad), null, JSON.stringify(bad));
});

test('punto 64: hullCenter sposta dall\'antenna al centro dello scafo, ruotato sulla prua', () => {
  const pos = { lat: 44, lon: 9 }, M = Math.PI / 180 * AL.R_EARTH;
  assert.deepEqual(AL.hullCenter(pos, [50, 50, 10, 10], 30), pos, 'antenna al centro: posizione invariata');
  const n = AL.hullCenter(pos, [150, 50, 10, 10], 0);
  assert.ok(Math.abs((n.lat - 44) * M - 50) < 0.01 && Math.abs(n.lon - 9) < 1e-12, '50 m verso prua (nord)');
  const e = AL.hullCenter(pos, [150, 50, 10, 10], 90);
  assert.ok(Math.abs((e.lon - 9) * M * Math.cos(44 * Math.PI / 180) - 50) < 0.01 && Math.abs(e.lat - 44) < 1e-9, 'prua a est');
  // antenna 6 m a sinistra del centro (C 2, D 14): il centro è 6 m a dritta (est con la prua a nord)
  const s = AL.hullCenter(pos, [50, 50, 2, 14], 0);
  assert.ok(Math.abs((s.lon - 9) * M * Math.cos(44 * Math.PI / 180) - 6) < 0.01);
  assert.deepEqual(AL.hullCenter(pos, [150, 50, 10, 10], null), pos, 'senza direzione');
  assert.deepEqual(AL.hullCenter(pos, null, 0), pos);
});

test('punto 15: hullPolygon, poligono attorno all\'antenna in px, simmetrico con A = B e C = D', () => {
  const p = AL.hullPolygon(AL.cleanDims([50, 50, 10, 10]), 0, 2);
  assert.ok(p.length >= 5);
  const xs = p.map(q => Math.round(q.x * 1000) / 1000).sort((a, b) => a - b), ys = p.map(q => q.y);
  assert.deepEqual(xs, xs.map(x => -x + 0).sort((a, b) => a - b), 'simmetrico rispetto alla chiglia');
  assert.equal(Math.min(...ys), -25, 'prua 50 m davanti = 25 px in su');
  assert.equal(Math.max(...ys), 25, 'poppa 50 m dietro');
  assert.equal(Math.max(...xs), 5, 'murata 10 m = 5 px');
  // prua a est: la punta a destra
  const east = AL.hullPolygon(AL.cleanDims([150, 50, 10, 10]), 90, 1);
  assert.equal(Math.round(Math.max(...east.map(q => q.x))), 150);
  assert.equal(Math.round(Math.min(...east.map(q => q.x))), -50);
});

test('punto 15: hullWanted (tabella del punto 64) e symbolSpec con la sagoma', () => {
  const w = (zoom, length, lengthPx = 40) => AL.hullWanted({ zoom, length, lengthPx });
  assert.equal(w(12, 300), false);
  assert.equal(w(13, 101), true);
  assert.equal(w(13, 100), false);
  assert.equal(w(14, 61), true);
  assert.equal(w(14, 60), false);
  assert.equal(w(15, 10), true);
  assert.equal(w(15, 300, 19.9), false, 'sotto 20 px no');
  assert.equal(w(15, 300, 20), true);
  // symbolSpec: 120 m a zoom 15 e 44° N (circa 3,42 m/px, 35 px): sagoma; dalla rotta tratteggiata
  const base = { zoom: 15, lat: 44, heading: 0, dims: [100, 20, 10, 8] };
  const s = AL.symbolSpec(base);
  assert.equal(s.shape, 'hull');
  assert.equal(s.dashed, false);
  assert.equal(AL.symbolSpec({ ...base, fromCog: true }).dashed, true);
  const mpp = AL.metersPerPixel(44, 15);
  assert.ok(Math.abs(s.cy - (-40 / mpp)) < 1e-6 && Math.abs(s.cx - (-1 / mpp)) < 1e-6, `centro ${s.cx},${s.cy}`);
  assert.ok(Math.abs(s.hit - 60 / mpp) < 1e-3, 'area toccabile: metà della lunghezza');
  assert.ok(Array.isArray(s.poly) && s.poly.length >= 5);
  assert.equal(AL.symbolSpec({ ...base, zoom: 14 }).shape, 'arrow', '120 m a zoom 14 sono 17 px: freccia');
  assert.equal(AL.symbolSpec({ ...base, heading: null }).shape, 'dot', 'senza direzione niente sagoma');
  assert.equal(AL.symbolSpec({ ...base, dims: null, length: 120 }).shape, 'arrow', 'senza dimensioni niente sagoma');
  assert.equal(AL.symbolSpec({ ...base, zoom: 13, dims: [250, 50, 20, 20] }).shape, 'hull', '300 m a zoom 13 (22 px)');
  assert.equal(AL.symbolSpec({ ...base, cls: 'B' }).hollow, true);
});
