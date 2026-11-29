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
  // revisione 2: la pagina vecchia manda le sette chiavi di prima: service c'è solo lì, e allora other comprende anche le
  // unità veloci (20-29 e 40-49 erano «altro»). Le sette chiavi di prima sono tutte le categorie: nessun filtro
  assert.equal(AL.parseFilter({ types: 'cargo,tanker,passenger,fishing,pleasure,service,other' }), null);
  assert.deepEqual(AL.parseFilter({ types: 'cargo,service,other' }).types, ['cargo', 'highspeed', 'tug', 'authority', 'other']);
  // senza service (pagina nuova, o vecchia senza servizi accesi) other resta solo «altro»: la pagina vecchia che manda
  // types=cargo,other a questo server perde le unità veloci (deploy/README.md, «Compatibilità fra pagina e server»)
  assert.deepEqual(AL.parseFilter({ types: 'cargo,other' }).types, ['cargo', 'other']);
  // passesFilter con le chiavi nuove
  const f = AL.parseFilter({ types: 'service' }), p = { sog: 3, navStat: 0, ts: 0 };
  assert.equal(AL.passesFilter(p, { shipType: 31 }, f, 0), true);
  assert.equal(AL.passesFilter(p, { shipType: 51 }, f, 0), true);
  assert.equal(AL.passesFilter(p, { shipType: 45 }, f, 0), false);
});

// Palette (decisione 2): ricavata da Okabe-Ito. Ogni colore almeno 3:1 sul fondo senza tile (#0b1118) e sulla mappa
// invertita (stesse formule di test/pagina-vm.test.js), e le coppie distinte in OKLab a vista normale e con protanopia,
// deuteranopia e (revisione del lotto A, 9) tritanopia simulate (test/colori.js: Viénot, Brettel e Mollon 1999 per le
// prime due, Machado, Oliveira e Fernandes 2009 per la tritanopia, in RGB lineare). Soglie: normale ≥ 0,15, simulate
// ≥ 0,09 (la palette di prima con sette categorie: 0,10, 0,056, 0,040). Con la tritanopia la palette del punto 18 non
// reggeva (cargo-unità veloci 0,049, pesca-diporto 0,066, rimorchi-autorità 0,083): cambiati unità veloci (#8fdcff →
// #c8b0fc), diporto (#d98fd0 → #dc4cd4) e rimorchi (#f2f03a → #d8f000). Il giallo della selezione: test/pagina-confini.test.js.
const { rgb, lin, ratio, clamp, tileFilter, mul, VIENOT, oklab, dist, seen: seenAs } = require('./colori');

test('punto 18: palette, ogni colore almeno 3:1 sul fondo scuro e sulla mappa invertita', () => {
  const backgrounds = { 'senza tile': rgb('#0b1118'), terra: tileFilter(rgb('#f2efe9')), mare: tileFilter(rgb('#aad3df')),
    bosco: tileFilter(rgb('#add19e')), residenziale: tileFilter(rgb('#e0dfdf')) };
  for (const t of AL.TYPES) for (const [name, bg] of Object.entries(backgrounds)) {
    const r = ratio(rgb(t.color), bg);
    assert.ok(r >= 3, `${t.key} ${t.color} su ${name}: ${r.toFixed(2)}:1`);
  }
});

test('punto 18: palette distinta in OKLab a vista normale e con protanopia, deuteranopia e tritanopia simulate', () => {
  const MIN = { normale: 0.15, protanopia: 0.09, deuteranopia: 0.09, tritanopia: 0.09 };
  for (const [vision, min] of Object.entries(MIN)) {
    const seen = AL.TYPES.map(t => seenAs(t.color, vision));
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
  // revisione 6: con B = 0 e C = 0 l'antenna non è nota né per lungo né per largo (prima antennaKnown: true)
  assert.deepEqual(AL.cleanDims([80, 0, 0, 12]), { length: 80, width: 12, a: 40, b: 40, c: 6, d: 6, antennaKnown: false, widthEstimated: false });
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

// Revisione del lotto A, 5 e 6: hullCenter tolta (la pagina usa cx, cy di symbolSpec, come il disegno); antennaKnown =
// dopo la pulizia l'antenna è fuori dal centro in modo noto, cioè proprio quando symbolSpec sposta il centro dello scafo
test('revisione 6: antennaKnown (A = 0 e C = 0 = punto di riferimento ignoto, ITU-R M.1371) coincide con il centro di symbolSpec', () => {
  assert.equal(AL.cleanDims([0, 80, 0, 12]).antennaKnown, false, 'forma ITU del punto di riferimento ignoto');
  assert.equal(AL.cleanDims([80, 0, 0, 12]).antennaKnown, false);
  assert.equal(AL.cleanDims([50, 50, 10, 10]).antennaKnown, false, 'al centro');
  assert.equal(AL.cleanDims([100, 20, 0, 0]).antennaKnown, true, 'senza larghezza ma nota per lungo (C + D = 0, A ≠ B)');
  assert.equal(AL.cleanDims([50, 50, 2, 14]).antennaKnown, true, 'nota solo per largo');
  assert.equal(AL.cleanDims([80, 0, 3, 9]).antennaKnown, true, 'per lungo ignota, per largo nota');
  assert.equal('hullCenter' in AL, false);
  for (const dims of [[0, 80, 0, 12], [80, 0, 0, 12], [50, 50, 10, 10], [100, 20, 0, 0], [50, 50, 2, 14], [80, 0, 3, 9], [250, 50, 22, 23], [70, 0, 0, 0]]) {
    const s = AL.symbolSpec({ zoom: 17, lat: 44, heading: 30, dims });
    assert.equal(s.shape, 'hull', JSON.stringify(dims));
    const off = Math.hypot(s.cx, s.cy) > 1e-9;
    assert.equal(off, AL.cleanDims(dims).antennaKnown, JSON.stringify(dims));
  }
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
  // hit: raggio attorno al centro che contiene la sagoma (la poppa a 60 m dal centro, con le murate un po' di più);
  // l'area toccabile vera è il poligono (revisione 1)
  const reach = Math.max(...s.poly.map(q => Math.hypot(q.x - s.cx, q.y - s.cy)));
  assert.ok(Math.abs(s.hit - Math.round(reach * 1000) / 1000) < 1e-9 && reach > 60 / mpp && reach < 62 / mpp, `hit ${s.hit}`);
  assert.ok(Array.isArray(s.poly) && s.poly.length >= 5);
  assert.equal(AL.symbolSpec({ ...base, zoom: 14 }).shape, 'arrow', '120 m a zoom 14 sono 17 px: freccia');
  assert.equal(AL.symbolSpec({ ...base, heading: null }).shape, 'dot', 'senza direzione niente sagoma');
  assert.equal(AL.symbolSpec({ ...base, dims: null, length: 120 }).shape, 'arrow', 'senza dimensioni niente sagoma');
  assert.equal(AL.symbolSpec({ ...base, zoom: 13, dims: [250, 50, 20, 20] }).shape, 'hull', '300 m a zoom 13 (22 px)');
  assert.equal(AL.symbolSpec({ ...base, cls: 'B' }).hollow, true);
});

// Revisione del lotto A, 1: con la sagoma l'area toccabile è il poligono (più il raggio del dito o del mouse), non un
// cerchio di metà lunghezza attorno al centro dello scafo
test('revisione 1: distToPolygon, 0 dentro, distanza dal bordo fuori; ingressi non validi = Infinity', () => {
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  assert.equal(AL.distToPolygon({ x: 5, y: 5 }, sq), 0);
  assert.equal(AL.distToPolygon({ x: 10, y: 5 }, sq), 0, 'sul bordo');
  assert.equal(AL.distToPolygon({ x: 13, y: 5 }, sq), 3);
  assert.equal(AL.distToPolygon({ x: 13, y: 14 }, sq), 5, 'dall\'angolo');
  assert.equal(AL.distToPolygon({ x: -2, y: 5 }, sq), 2);
  // triangolo (punta di una sagoma)
  const tri = [{ x: 0, y: -10 }, { x: 5, y: 10 }, { x: -5, y: 10 }];
  assert.equal(AL.distToPolygon({ x: 0, y: 0 }, tri), 0);
  assert.ok(Math.abs(AL.distToPolygon({ x: 0, y: -12 }, tri) - 2) < 1e-9);
  for (const [p, poly] of [[{ x: 1, y: 1 }, []], [{ x: 1, y: 1 }, null], [{ x: NaN, y: 1 }, sq], [null, sq],
    [{ x: 1, y: 1 }, [{ x: 0, y: 0 }, { x: NaN, y: 3 }, { x: 3, y: 3 }]]])
    assert.equal(AL.distToPolygon(p, poly), Infinity, JSON.stringify([p, poly]));
  // un solo punto o un segmento: distanza da lì
  assert.equal(AL.distToPolygon({ x: 3, y: 4 }, [{ x: 0, y: 0 }]), 5);
  assert.equal(AL.distToPolygon({ x: 5, y: 3 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }]), 3);
});

test('revisione 1: nearbyMarkers con poly (sagoma, px dal punto x, y): dentro o entro il raggio dal bordo; d = distanza dal poligono', () => {
  const hull = [{ x: 0, y: -100 }, { x: 10, y: -60 }, { x: 10, y: 40 }, { x: -10, y: 40 }, { x: -10, y: -60 }];
  const big = { mmsi: 1, x: 500, y: 400, poly: hull, r: 150 };   // r (raggio di prima) non conta più con il poligono
  // 30 px di lato dalla chiglia (20 px dalla murata): fuori con il mouse (8), dentro con il dito (20)
  assert.deepEqual(AL.nearbyMarkers({ x: 530, y: 380 }, [big], 8), []);
  assert.deepEqual(AL.nearbyMarkers({ x: 530, y: 380 }, [big], 20), [{ mmsi: 1, d: 20 }]);
  assert.deepEqual(AL.nearbyMarkers({ x: 505, y: 380 }, [big], 8), [{ mmsi: 1, d: 0 }], 'dentro la sagoma');
  // rimorchiatore affiancato a 25 px dalla chiglia: il clic sul rimorchiatore lo trova da solo
  const tug = { mmsi: 2, x: 525, y: 380, r: 8 };
  assert.deepEqual(AL.nearbyMarkers({ x: 525, y: 380 }, [big, tug], 8), [{ mmsi: 2, d: 0 }]);
  // ordine per distanza anche fra sagoma e freccia
  assert.deepEqual(AL.nearbyMarkers({ x: 518, y: 380 }, [big, tug], 20).map(n => n.mmsi), [2, 1]);
});

// Revisione del lotto A, 2: filtri salvati nella pagina. Il valore salvato ha davanti il marcatore di versione v=2; uno
// senza marcatore è di prima del punto 18, quando «other» comprendeva anche le unità veloci
test('revisione 2: migrateSavedFilter e savedFilterText (marcatore v=2, other di prima → anche highspeed)', () => {
  assert.equal(AL.FILTER_SAVE_MARK, 'v=2');
  assert.equal(AL.savedFilterText('types=cargo,other'), 'v=2&types=cargo,other');
  assert.equal(AL.savedFilterText(''), '', 'senza filtro niente da salvare');
  assert.equal(AL.migrateSavedFilter('v=2&types=cargo,other'), 'types=cargo,other', 'formato nuovo: com\'è');
  assert.equal(AL.migrateSavedFilter('v=2&types='), 'types=');
  assert.equal(AL.migrateSavedFilter('v=2'), '');
  assert.equal(AL.migrateSavedFilter('types=cargo,other&minSog=5'), 'types=cargo,other,highspeed&minSog=5', 'formato vecchio');
  assert.equal(AL.migrateSavedFilter('types=cargo,service'), 'types=cargo,service', 'senza other niente da aggiungere');
  assert.equal(AL.migrateSavedFilter('types=&status=moored'), 'types=&status=moored');
  assert.equal(AL.migrateSavedFilter('minSog=5'), 'minSog=5');
  for (const x of [null, undefined, 5, {}]) assert.equal(AL.migrateSavedFilter(x), '');
  // giro completo: salvato e riletto dà lo stesso filtro
  const key = AL.filterKey(AL.parseFilter({ types: 'cargo,other' }));
  assert.equal(AL.migrateSavedFilter(AL.savedFilterText(key)), key);
});

test('revisioni 3 e 4: dimFields, length, width e dim con le regole dei campi AIS', () => {
  assert.deepEqual(AL.dimFields(100, 20, 10, 8), { length: 120, width: 18, dim: [100, 20, 10, 8] });
  assert.deepEqual(AL.dimFields(70, 0, 0, 0), { length: 70, width: null, dim: [70, 0, 0, 0] });
  assert.deepEqual(AL.dimFields(512, 10, 5, 5), { length: null, width: 10, dim: null }, 'prima 522');
  assert.deepEqual(AL.dimFields(-1, 10, 5, 5), { length: null, width: 10, dim: null }, 'prima 9');
  assert.deepEqual(AL.dimFields(50, 10, 64, 5), { length: 60, width: null, dim: null });
  assert.deepEqual(AL.dimFields(0, 0, 5, 5), { length: null, width: 10, dim: null });
  assert.deepEqual(AL.dimFields(50.5, 10, 5, 5), { length: null, width: 10, dim: null });
  assert.deepEqual(AL.dimFields(), { length: null, width: null, dim: null });
  assert.deepEqual(AL.dimFields('50', 10, 5, 5), { length: null, width: 10, dim: null });
});
