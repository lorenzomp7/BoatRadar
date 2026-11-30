// Revisione del lotto A, 8: confini dei marker (ShipMarker._updateBounds) contro quello che ShipMarker._updatePath
// disegna davvero. Il canvas di Leaflet 1.9.4 ridisegna solo i _pxBounds vecchi e nuovi di un marker: un tratto fuori dai
// confini resta sullo schermo come scia. Qui un contesto canvas finto registra ogni punto (moveTo, lineTo, arc) con le
// trasformazioni (translate, rotate, save, restore) e lo spessore del tratto; ogni punto, più metà dello spessore, deve
// stare dentro _pxBounds. Casi: punto, freccia, freccia corta, classe B, sagoma piena e tratteggiata, selezionata, vettore
// di rotta con tacche e bandierina dell'accostata, vettori di tutte le navi. Leaflet vero: passo «simboli» dello smoke.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startPage: start, until } = require('./pagina-helpers');
const AL = require('../public/ais-logic');
const { rgb, ratio, dist, seen } = require('./colori');

const open = [];
const startPage = opts => { const p = start(opts); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop().stop(); });

// contesto 2D finto: punti in coordinate dello schermo (matrice affine corrente), con lo spessore del tratto
function recorder() {
  let m = [1, 0, 0, 1, 0, 0];   // a b c d e f: x' = a x + c y + e, y' = b x + d y + f
  const stack = [], points = [], strokes = [];
  const at = (x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
  const ctx = {
    points, strokes, lineWidth: 1, globalAlpha: 1, strokeStyle: '#000000',
    save() { stack.push({ m: [...m], lineWidth: ctx.lineWidth, strokeStyle: ctx.strokeStyle, textBaseline: ctx.textBaseline, font: ctx.font }); },
    restore() { const s = stack.pop(); m = s.m; ctx.lineWidth = s.lineWidth; ctx.strokeStyle = s.strokeStyle; ctx.textBaseline = s.textBaseline; ctx.font = s.font; },
    translate(x, y) { m = [m[0], m[1], m[2], m[3], m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; },
    rotate(r) { const c = Math.cos(r), s = Math.sin(r); m = [m[0] * c + m[2] * s, m[1] * c + m[3] * s, -m[0] * s + m[2] * c, -m[1] * s + m[3] * c, m[4], m[5]]; },
    beginPath() { ctx.path = []; }, closePath() {},
    moveTo(x, y) { ctx.path.push(at(x, y)); }, lineTo(x, y) { ctx.path.push(at(x, y)); },
    arc(x, y, r) { const c = at(x, y); for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) ctx.path.push({ x: c.x + dx, y: c.y + dy }); },
    fill() {}, setLineDash() {},
    // lotto C (media-4): etichetta già pronta come immagine, il riquadro dove va
    drawImage(_img, x, y, w, h) { for (const [dx, dy] of [[0, 0], [w, 0], [0, h], [w, h]]) { const c = at(x + dx, y + dy); points.push({ ...c, w: 0, img: true }); } },
    // lotto B (punto 26): testo del distintivo, un riquadro di 1,3 em per lato attorno al punto (emoji larghe comprese)
    // lotto C (media-4, punto 30): testo delle etichette (textBaseline 'top', maxWidth): il riquadro da (x, y) largo
    // maxWidth e alto quanto il carattere; con strokeText (l'alone) più metà dello spessore
    fillText(t, x, y, maxW) { ctx.text(t, x, y, maxW, 0); },
    strokeText(t, x, y, maxW) { ctx.text(t, x, y, maxW, ctx.lineWidth); },
    text(_t, x, y, maxW, w) {
      const c = at(x, y), size = parseFloat(String(ctx.font).replace(/^bold /, '')) || 10;
      if (ctx.textBaseline === 'top') {
        assert.ok(maxW > 0, 'il testo delle etichette ha sempre maxWidth');
        for (const [dx, dy] of [[0, 0], [maxW, 0], [0, size], [maxW, size]]) points.push({ x: c.x + dx, y: c.y + dy, w });
        return;
      }
      const h = 0.65 * size;
      for (const [dx, dy] of [[h, h], [-h, -h], [h, -h], [-h, h]]) points.push({ x: c.x + dx, y: c.y + dy, w });
    },
    // il tratto vale per i punti del percorso con lo spessore di adesso
    stroke() { for (const p of ctx.path) points.push({ ...p, w: ctx.lineWidth }); strokes.push({ style: ctx.strokeStyle, w: ctx.lineWidth, n: ctx.path.length }); },
  };
  return ctx;
}
// prepara il marker come il renderer canvas di Leaflet dopo _project: _point, renderer in disegno, tolleranza del
// clic come Path._clickTolerance (metà del bordo + tolleranza del renderer, qui 0: il caso più stretto)
function draw(page, mmsi, point = { x: 500, y: 400 }) {
  const mk = page.markers().get(mmsi).marker, ctx = recorder();
  const pt = (x, y) => ({ x, y, add: ([dx, dy]) => pt(x + dx, y + dy) });
  mk._point = pt(point.x, point.y);
  mk._renderer = { _drawing: true, _ctx: ctx, options: { tolerance: 0 },
    _fillStroke(c, layer) { c.lineWidth = layer.options.weight; c.strokeStyle = layer.options.color; c.fill(); if (layer.options.stroke !== false) c.stroke(); } };
  mk._clickTolerance = () => (mk.options.stroke !== false ? mk.options.weight / 2 : 0);
  mk._empty = () => false;
  mk._spec = mk.computeSpec();
  mk._updateBounds();
  mk._updatePath();
  return { mk, ctx, b: mk._pxBounds };
}
function assertInside(page, mmsi, what) {
  const { mk, ctx, b } = draw(page, mmsi);
  assert.ok(ctx.points.length > 0, `${what}: qualcosa è disegnato`);
  for (const p of ctx.points) {
    const h = p.w / 2;
    assert.ok(p.x - h >= b.min.x && p.x + h <= b.max.x && p.y - h >= b.min.y && p.y + h <= b.max.y,
      `${what}: punto ${p.x.toFixed(2)}, ${p.y.toFixed(2)} (tratto ${p.w}) fuori da ${JSON.stringify(b)}`);
  }
  return { mk, ctx, b };
}

const ship = (mmsi, lat, lon, props) => ({ type: 'Feature', mmsi, geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: { mmsi, ...props } });
const S = { ARROW: 247600001, SHORT: 247600002, DOT: 247600003, B: 247600004, HULL: 247600005, DASHED: 247600006, TURN: 247600007, HULLB: 247600008 };
const world = now => [
  ship(S.ARROW, 44.40, 8.90, { name: 'FRECCIA', shipType: 70, sog: 12, cog: 37, heading: 37, navStat: 0, length: 250, timestampExternal: now() - 1000 }),
  ship(S.SHORT, 44.41, 8.90, { name: 'CORTA', shipType: 70, sog: 0, heading: 200, navStat: 5, length: 90, timestampExternal: now() - 1000 }),
  ship(S.DOT, 44.42, 8.90, { name: 'PUNTO', shipType: 30, sog: 0, navStat: 5, timestampExternal: now() - 1000 }),
  ship(S.B, 44.43, 8.90, { name: 'VELA B', shipType: 37, sog: 6, cog: 300, heading: 300, cls: 'B', timestampExternal: now() - 1000 }),
  ship(S.HULL, 44.44, 8.90, { name: 'SAGOMA', shipType: 80, sog: 9, cog: 123, heading: 123, navStat: 0, length: 300, dim: [250, 50, 22, 23], timestampExternal: now() - 1000 }),
  ship(S.DASHED, 44.45, 8.90, { name: 'DALLA ROTTA', shipType: 60, sog: 14, cog: 250, navStat: 0, length: 200, dim: [40, 160, 15, 15], timestampExternal: now() - 1000 }),
  ship(S.TURN, 44.46, 8.90, { name: 'ACCOSTA', shipType: 70, sog: 15, cog: 10, heading: 12, rot: 20, navStat: 0, length: 150, timestampExternal: now() - 1000 }),
  ship(S.HULLB, 44.47, 8.90, { name: 'SAGOMA B', shipType: 37, sog: 7, cog: 45, heading: 45, cls: 'B', length: 40, dim: [25, 15, 4, 4], timestampExternal: now() - 1000 }),
];
const routes = (url, now) => {
  if (url.includes('digitraffic')) return url.endsWith('/vessels') ? { body: [] } : { body: { type: 'FeatureCollection', features: [] } };
  if (url === '/api/status') return { body: () => ({ hasKey: true, connected: true, vessels: 8, serverTime: now() }) };
  if (url.startsWith('/api/vessel?')) return { body: null };
  if (url.startsWith('/api/locations?')) return { body: () => ({ type: 'FeatureCollection', total: 8, features: world(now) }) };
};
const ALL = Object.values(S);

test('revisione 8: ogni simbolo a zoom 6, 12 e 16 sta dentro _pxBounds (non selezionato)', async () => {
  const page = startPage({ routes, zoom: 6 });
  await until(() => page.markers().size === ALL.length, 'otto navi');
  for (const z of [6, 12, 16]) {
    page.setZoom(z);
    for (const mmsi of ALL) assertInside(page, mmsi, `zoom ${z}, ${mmsi} (${page.get(`markers.get(${mmsi}).marker._spec.shape`)})`);
  }
  page.setZoom(16);
  assert.equal(page.get(`markers.get(${S.HULL}).marker._spec.shape`), 'hull');
  assert.equal(page.get(`markers.get(${S.DASHED}).marker._spec.dashed`), true, 'sagoma dalla rotta');
  assert.equal(page.get(`markers.get(${S.HULLB}).marker._spec.shape`), 'hull');
});

test('revisione 8: selezionata (bordo di 3 px, vettore giallo con tacche e bandierina) dentro _pxBounds a ogni zoom', async () => {
  const page = startPage({ routes, zoom: 12 });
  await until(() => page.markers().size === ALL.length, 'otto navi');
  for (const mmsi of ALL) {
    page.get(`select(${mmsi})`);
    for (const z of [3, 8, 12, 14, 16, 17]) {
      page.setZoom(z);
      const { mk } = assertInside(page, mmsi, `selezionata ${mmsi} a zoom ${z}`);
      assert.equal(mk.options.selected, true);
    }
    page.get('closePanel()');
  }
  // l'accostata: a zoom 14 il vettore c'è, con le tacche e la bandierina a dritta
  page.get(`select(${S.TURN})`);
  page.setZoom(14);
  const sp = page.get(`markers.get(${S.TURN}).marker._spec`);
  assert.ok(sp.vec > 0 && sp.vecTicks.length > 2 && sp.vecSide === 'right', JSON.stringify({ vec: sp.vec, side: sp.vecSide }));
});

test('revisione 8: vettori di tutte le navi (#vectors) da zoom 12 dentro _pxBounds', async () => {
  const page = startPage({ routes, zoom: 12, local: { 'boatradar:vettori': '1' } });
  await until(() => page.markers().size === ALL.length, 'otto navi');
  for (const z of [12, 14, 16]) {
    page.setZoom(z);
    for (const mmsi of ALL) assertInside(page, mmsi, `vettori di tutte, zoom ${z}, ${mmsi}`);
  }
  assert.ok(page.get(`markers.get(${S.ARROW}).marker._spec.vec`) > 0, 'il vettore c\'è');
});

// Revisione del lotto A, 9: il giallo della selezione (#ffc83d) è troppo vicino a Pesca e ai rimorchi (in OKLab sotto le
// soglie della palette, anche a vista normale con la pesca). Nessun colore chiaro sta lontano da tutte e nove le categorie
// in tutte e quattro le viste, quindi la selezionata ha un contorno scuro (SELECTED_CASING) sotto il bordo giallo e sotto
// il vettore: il giallo si distingue per contrasto (≥ 3:1 dal contorno), il contorno da ogni riempimento (≥ 3:1).
test('revisione 9: selezionata con il contorno scuro sotto il bordo giallo e sotto il vettore, per ogni tipo', async () => {
  const page = startPage({ routes, zoom: 14 });
  await until(() => page.markers().size === ALL.length, 'otto navi');
  const yellow = page.get('STYLE.selected.color'), casing = page.get('SELECTED_CASING'), vec = page.get('VECTOR_SELECTED');
  assert.equal(yellow, '#ffc83d');
  assert.equal(vec, yellow);
  const MIN = { normale: 0.15, protanopia: 0.09, deuteranopia: 0.09, tritanopia: 0.09 };
  const close = AL.TYPES.filter(t => Object.entries(MIN).some(([v, min]) => dist(seen(yellow, v), seen(t.color, v)) < min)).map(t => t.key);
  assert.ok(close.includes('fishing') && close.includes('tug'), `vicini al giallo: ${close}`);
  assert.ok(ratio(rgb(yellow), rgb(casing)) >= 3, 'giallo sul contorno');
  for (const t of AL.TYPES) assert.ok(ratio(rgb(casing), rgb(t.color)) >= 3, `contorno su ${t.key}: ${ratio(rgb(casing), rgb(t.color)).toFixed(2)}`);
  for (const mmsi of ALL) {
    page.get(`select(${mmsi})`);
    for (const z of [8, 14, 16]) {
      page.setZoom(z);
      const { ctx } = assertInside(page, mmsi, `selezionata ${mmsi} a zoom ${z}`);
      const st = ctx.strokes, last = st.length - 1;
      assert.equal(st[last].style, yellow, `${mmsi} z${z}: il bordo giallo è l'ultimo tratto`);
      const c = st.findLastIndex(x => x.style === casing);
      assert.ok(c >= 0 && c < last && st[c].w >= st[last].w + 4 && st[c].n === st[last].n,
        `${mmsi} z${z}: contorno scuro più largo di 2 px per lato sotto il bordo (${JSON.stringify(st)})`);
      // vettore: tratto giallo con il contorno scuro sotto
      const sp = page.get(`markers.get(${mmsi}).marker._spec`);
      if (sp.vec) {
        const v = st.findIndex(x => x.style === vec && x.w === 2);
        assert.ok(v > 0 && st[v - 1].style === casing && st[v - 1].w >= 6, `${mmsi} z${z}: vettore con il contorno (${JSON.stringify(st)})`);
      }
    }
    page.get('closePanel()');
  }
});

// Lotto B (media-3, punto 26): distintivo delle mie navi (emoji o ★ con il fondo scuro e l'anello) in alto a destra del
// simbolo, dentro _pxBounds per ogni forma, a ogni zoom, selezionata o no
test('lotto B, punto 26: il distintivo delle mie navi sta dentro _pxBounds (ogni simbolo, zoom 6-16, selezionata e no)', async () => {
  const favs = JSON.stringify({ v: 1, ships: ALL.map((mmsi, i) => ({ mmsi, emoji: i % 2 ? '🛥️' : null })) });
  const page = startPage({ routes, zoom: 6, local: { 'boatradar:preferite': favs } });
  await until(() => page.markers().size === ALL.length, 'otto navi');
  for (const z of [6, 12, 16]) {
    page.setZoom(z);
    for (const mmsi of ALL) {
      const { mk, ctx } = assertInside(page, mmsi, `distintivo, zoom ${z}, ${mmsi}`);
      assert.ok(mk.options.badge, 'ha il distintivo');
      assert.ok(ctx.points.some(p => p.w === 0), 'il testo del distintivo è disegnato');
    }
  }
  for (const mmsi of ALL) {
    page.get(`select(${mmsi})`);
    for (const z of [8, 14, 17]) { page.setZoom(z); assertInside(page, mmsi, `distintivo della selezionata ${mmsi} a zoom ${z}`); }
    page.get('closePanel()');
  }
});

// Lotto C (media-4, punto 30): il nome accanto alla nave (options.label, testo con l'alone) sta dentro _pxBounds, per
// ogni simbolo, a zoom 13-17, selezionata (grassetto) o no, con più righe (punto 60) e il distintivo delle mie navi
test('lotto C (media-4), punto 30: il rettangolo dell\'etichetta sta dentro _pxBounds', async () => {
  const favs = JSON.stringify({ v: 1, ships: [{ mmsi: S.ARROW, emoji: '⛵', alias: 'Prova' }, { mmsi: S.HULL }] });
  const page = startPage({ routes, zoom: 14, bounds: { w: 8, s: 44, e: 10, n: 45 },
    local: { 'boatradar:preferite': favs, 'boatradar:etichette': JSON.stringify({ v: 1, on: true, fields: ['name', 'speed', 'dims'] }) } });
  await until(() => page.markers().size === ALL.length, 'otto navi');
  for (const z of [13, 14, 16, 17]) {
    page.setZoom(z);
    page.map.fire('moveend');
    await until(() => !page.get("labels.timer") && ALL.every(mmsi => page.get(`!!markers.get(${mmsi}).marker.options.label`)), `etichette a zoom ${z}`);
    for (const mmsi of ALL) {
      const { ctx } = assertInside(page, mmsi, `etichetta di ${mmsi} a zoom ${z}`);
      assert.ok(ctx.points.some(p => p.w === 3), 'l\'alone è disegnato');
    }
  }
  page.get(`select(${S.TURN})`);
  page.map.fire('moveend');
  await until(() => !page.get('labels.timer'), 'calcolo');
  assertInside(page, S.TURN, 'etichetta della selezionata');
});

// Nel browser il testo delle etichette si disegna una volta in un'immagine (labelSprite) e il marker fa drawImage a
// coordinate intere: anche quel riquadro, con l'alone, sta dentro _pxBounds
test('lotto C (media-4), punto 30: l\'etichetta come immagine (drawImage) sta dentro _pxBounds', async () => {
  const page = startPage({ routes, zoom: 14, bounds: { w: 8, s: 44, e: 10, n: 45 },
    local: { 'boatradar:etichette': JSON.stringify({ v: 1, on: true, fields: ['name', 'speed', 'dest'] }) } });
  const made = [];
  page.document.createElement = tag => {
    const g = { scale() {}, setLineDash() {}, strokeText() {}, fillText() {} }, c = { tag, width: 0, height: 0, getContext: () => g };
    made.push(c);
    return c;
  };
  await until(() => page.markers().size === ALL.length, 'otto navi');
  for (const z of [13, 15, 17]) {
    page.setZoom(z);
    page.map.fire('moveend');
    await until(() => !page.get('labels.timer') && ALL.every(mmsi => page.get(`!!markers.get(${mmsi}).marker.options.label`)), `etichette a zoom ${z}`);
    for (const mmsi of ALL) {
      const { ctx } = assertInside(page, mmsi, `immagine dell'etichetta di ${mmsi} a zoom ${z}`);
      assert.ok(ctx.points.some(p => p.img), 'drawImage');
    }
  }
  assert.ok(made.length >= ALL.length && made.every(c => c.tag === 'canvas' && c.width > 0 && c.height > 0));
});
