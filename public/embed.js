// Pagina incorporabile (punto 41): embed.html?mmsi=… mostra una sola nave su una mappa a tutta pagina, con una scheda corta.
// startEmbed({ window, document, L, AisLogic, fetch, now }) parte da solo nel browser; da Node si testa con stub minimi
// (test/pagina-embed.test.js). Una sola richiesta per aggiornamento (/locations?include=MMSI, ogni 15 s) più /status
// all'avvio e ogni 5 min, verso i server di apiList(window), mai con la scheda nascosta. Mai archivio del browser, cookie né
// posizione dell'utente; tutto il testo che viene da dati AIS passa da esc().
(function (root) {
  'use strict';

  const POLL_MS = 15000, STATUS_MS = 5 * 60000, TIMEOUT_MS = 8000, ZOOM = 10;
  // spazio libero minimo (px) sopra o a destra della scheda per spostarci il marcatore, e metà del suo simbolo più un margine
  const FREE_MIN = 40, MARKER_HALF = 18;
  const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const OSM = '© OpenStreetMap';

  function startEmbed({ window, document, L, AisLogic, fetch, now }) {
    const { esc, embedCard, embedSources, creditsHtml, sourcesLine, parseLink, apiList, parseUnits, typeOf, heading } = AisLogic;
    const $ = id => document.getElementById(id);
    const clock = typeof now === 'function' ? now : Date.now;
    const apis = apiList(window), units = parseUnits(null);
    const mmsi = parseLink(window.location.search, '').mmsi;
    const cardEl = $('card'), sourcesEl = $('sources'), msgEl = $('msg'), mapEl = $('map'), boxEl = $('box');

    function message(text) { msgEl.innerHTML = esc(text); msgEl.hidden = false; }

    const map = L.map($('map'), { zoomControl: false, worldCopyJump: true }).setView([30, 10], 2);
    L.control.zoom({ zoomInTitle: 'Ingrandisci', zoomOutTitle: 'Riduci' }).addTo(map);
    L.tileLayer(TILES, { maxZoom: 18, className: 'tiles' }).addTo(map);
    map.attributionControl.addAttribution(OSM);

    if (mmsi == null) {
      message('Manca un MMSI valido: usa embed.html?mmsi=123456789');
      return { stop() {} };
    }

    let active = 0, status = null, lastSrc, shown = false, credit = '';
    let marker = null, markerLL = null, boxSig = '', last = null, arrow = null, pollTimer = null, statusTimer = null, busy = false, stopped = false;

    // JSON da un server con il tempo massimo di 8 s (poi la richiesta è annullata, dove si può)
    function get(url) {
      return new Promise((resolve, reject) => {
        let done = false;
        const ctl = typeof window.AbortController === 'function' ? new window.AbortController() : null;
        const timer = window.setTimeout(() => { if (done) return; done = true; if (ctl) ctl.abort(); reject(new Error('timeout')); }, TIMEOUT_MS);
        const end = fn => v => { if (done) return; done = true; window.clearTimeout(timer); fn(v); };
        fetch(url, ctl ? { signal: ctl.signal } : undefined)
          .then(res => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
          .then(end(resolve), end(reject));
      });
    }

    // attribuzioni: «© OpenStreetMap» sempre; la parte AIS segue le fonti (testi fissi di creditsHtml) e la riga sotto la scheda
    // ha nomi, link e licenze (l'embed non ha la legenda)
    function showCredits() {
      if (!shown) return;
      const names = embedSources(status, lastSrc);
      const html = creditsHtml(names, { baltic: false });
      if (html !== credit) {
        if (credit) map.attributionControl.removeAttribution(credit);
        if (html) map.attributionControl.addAttribution(html);
        credit = html;
      }
      sourcesEl.innerHTML = sourcesLine(names, { baltic: false });
      sourcesEl.hidden = false;
      // la riga delle fonti cambia l'altezza della scheda: se è cambiata, il marcatore potrebbe finirci sotto
      if (marker && boxSig && typeof boxEl.getBoundingClientRect === 'function') {
        const r = boxEl.getBoundingClientRect();
        if (Math.round(r.right - r.left) + 'x' + Math.round(r.bottom - r.top) !== boxSig) clearOfBox();
      }
    }

    function icon() {
      arrow = document.createElement('div');
      arrow.className = 'emb-arrow';
      return L.divIcon({ className: 'emb-ship', html: arrow, iconSize: [28, 28], iconAnchor: [14, 14] });
    }

    function show(f) {
      const p = f.properties, ll = [f.geometry.coordinates[1], f.geometry.coordinates[0]];
      lastSrc = p.src;
      last = f;
      msgEl.hidden = true;
      cardEl.innerHTML = embedCard(p, clock(), units);
      cardEl.hidden = false;
      document.title = `${typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Senza nome'} · BoatRadar`;
      let moved = false;
      if (!marker) {
        marker = L.marker(ll, { icon: icon(), keyboard: false, interactive: false }).addTo(map);
        markerLL = ll;
        map.setView(ll, ZOOM);
        moved = true;
      } else {
        marker.setLatLng(ll);
        markerLL = ll;
        if (!map.getBounds().contains(ll)) { map.panTo(ll); moved = true; }
      }
      const h = heading(p);
      arrow.className = h == null ? 'emb-dot' : 'emb-arrow';
      arrow.style.transform = h == null ? '' : `rotate(${h}deg)`;
      arrow.style.color = typeOf(p.shipType).color;
      shown = true;
      showCredits();
      if (moved) clearOfBox();
    }

    // layout piccolo (400×300, 200×150…): la scheda in basso a sinistra può coprire il marcatore al centro. Se lo copre, la
    // mappa si sposta (senza animazione) in modo che stia a metà dello spazio libero sopra la scheda o, se è più largo, a destra.
    // Con poco spazio da tutte e due le parti resta com'è. Solo la prima volta, quando la nave si risposta o la scheda cambia
    // misura (le fonti arrivano dopo): l'utente che sposta la mappa non viene contrastato a ogni aggiornamento.
    function clearOfBox() {
      if (!marker || !markerLL || typeof map.getSize !== 'function' || typeof map.latLngToContainerPoint !== 'function' || typeof map.panBy !== 'function') return;
      if (!boxEl || !mapEl || typeof boxEl.getBoundingClientRect !== 'function' || typeof mapEl.getBoundingClientRect !== 'function') return;
      const r = boxEl.getBoundingClientRect(), mr = mapEl.getBoundingClientRect(), size = map.getSize(), p = map.latLngToContainerPoint(markerLL);
      const box = { l: r.left - mr.left, t: r.top - mr.top, r: r.right - mr.left, b: r.bottom - mr.top };
      boxSig = Math.round(box.r - box.l) + 'x' + Math.round(box.b - box.t);
      if (![p.x, p.y, size.x, size.y, box.l, box.t, box.r, box.b].every(Number.isFinite)) return;
      if (p.x < box.l - MARKER_HALF || p.x > box.r + MARKER_HALF || p.y < box.t - MARKER_HALF || p.y > box.b + MARKER_HALF) return;
      const above = box.t, right = size.x - box.r;
      let tx = p.x, ty = p.y;
      if (above >= FREE_MIN && above >= right) ty = above / 2;
      else if (right >= FREE_MIN) tx = (box.r + size.x) / 2;
      else return;
      const dx = Math.round(p.x - tx), dy = Math.round(p.y - ty);
      if (dx || dy) map.panBy([dx, dy], { animate: false });
    }

    function none() {
      message(`Nessuna posizione recente per la nave MMSI ${mmsi}`);
      cardEl.hidden = true;
      sourcesEl.hidden = true;
      shown = false;
      last = null;
      document.title = 'BoatRadar';
      if (marker) { map.removeLayer(marker); marker = null; }
    }

    const valid = f => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length >= 2 && f.properties
      && f.geometry.coordinates.slice(0, 2).every(n => typeof n === 'number' && Number.isFinite(n));

    async function poll() {
      window.clearTimeout(pollTimer);
      pollTimer = null;
      if (stopped || busy) return;
      if (document.hidden) { pollTimer = window.setTimeout(poll, POLL_MS); return; }
      busy = true;
      let body = null;
      for (let i = 0; i < apis.length && !body; i++) {
        const k = (active + i) % apis.length;
        try { body = await get(`${apis[k].url}/locations?include=${mmsi}`); active = k; } catch { /* prossimo server */ }
      }
      busy = false;
      if (stopped) return;
      // un errore qui non deve fermare gli aggiornamenti: il timer si riprogramma sempre
      try {
        if (!body) {
          message('Server non raggiungibile, riprovo…');
          // la scheda resta, ma con l'età del segnale di adesso (non «1 min fa» di un'ora fa)
          if (shown && last) cardEl.innerHTML = embedCard(last.properties, clock(), units);
        } else {
          const f = (Array.isArray(body.features) ? body.features : []).find(x => valid(x) && Number(x.properties.mmsi ?? x.mmsi) === mmsi);
          if (f) show(f); else none();
        }
      } catch { /* si riprova al giro dopo */ }
      pollTimer = window.setTimeout(poll, POLL_MS);
    }

    async function pollStatus() {
      window.clearTimeout(statusTimer);
      statusTimer = null;
      if (stopped) return;
      if (!document.hidden) {
        try { status = await get(`${apis[active].url}/status`); showCredits(); } catch { /* resta quello di prima */ }
      }
      if (!stopped) statusTimer = window.setTimeout(pollStatus, STATUS_MS);
    }

    document.addEventListener('visibilitychange', () => { if (!document.hidden && !stopped) poll(); });
    poll();
    pollStatus();
    return { stop() { stopped = true; window.clearTimeout(pollTimer); window.clearTimeout(statusTimer); } };
  }

  if (typeof module === 'object' && module.exports) module.exports = { startEmbed };
  else if (root && root.document && root.L && root.AisLogic && root.fetch) {
    startEmbed({ window: root, document: root.document, L: root.L, AisLogic: root.AisLogic, fetch: root.fetch.bind(root), now: Date.now });
  }
})(typeof window === 'object' ? window : this);
