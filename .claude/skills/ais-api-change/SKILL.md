---
name: ais-api-change
description: Procedura per aggiungere o modificare dati AIS, endpoint /api/* o la loro visualizzazione in BoatRadar, con test sul finto aisstream locale. Usala per ogni modifica a server.js o alla parte dati di boatradar.html.
---

# Modificare dati AIS e API

## 1. Capire il flusso
`aisstream.io` (WebSocket) → `server.js` (stato in memoria, una voce per MMSI)
→ `/api/locations`, `/api/vessel`, `/api/search`, `/api/status` → `boatradar.html`.
Leggi `server.js` e `test/server.test.js` prima di cambiare qualcosa.

## 2. Nuovo campo o nuovo tipo di messaggio AIS
- Se serve un tipo nuovo, aggiungilo a `FilterMessageTypes` nella sottoscrizione e
  aggiorna il test che la controlla.
- Ripulisci i testi AIS (`@` di riempimento, spazi finali) come per nome e destinazione.
- Valori "non disponibili" dello standard AIS (es. ora 24, minuto 60, mese 0, velocità
  102.3, rotta 360) vanno trasformati in `null` o esclusi, non mostrati come dati veri.
- Coordinate GeoJSON sempre `[lon, lat]`.
- Tieni piccolo il payload di `/api/locations` (gira spesso su mappa intera): i dettagli
  vanno in `/api/vessel`.

## 3. Endpoint
- `bbox` = `minLon,minLat,maxLon,maxLat`; se minLon > maxLon l'area attraversa
  l'antimeridiano. Parametri non validi = nessun filtro, mai un errore 500.
- `limit` riduce le navi restituite ma `total` resta il conteggio reale.
- `include=mmsi1,mmsi2` (al massimo 50, spazi attorno ai valori ignorati) restituisce solo quelle navi, se
  hanno una posizione, ovunque siano: niente `bbox` né campione, `total` = navi trovate, valori tutti non validi =
  `features: []`. Non passa dalla cache e non crea voci (risposta con `json()`), così la nave selezionata è sempre
  aggiornata; la pagina la chiede a parte dalla vista e unisce le due con `mergeFeatures`.
- Ogni parametro di `/api/locations` si legge solo in `locationsParams()`; nella chiave della cache entrano,
  normalizzati, quelli della vista (`bbox` arrotondato e `limit`) e, solo se un filtro è attivo, `&` + `filterKey(filter)`;
  non `include`. Senza filtro la chiave resta `bbox=…&limit=…`.
- Filtri (punto 9): `types` e `status` (chiavi di `TYPES` e `NAV_GROUPS` separate da virgola, anche ripetuti; punto 18: nove
  tipi, `service` = alias di `tug,authority`, la chiave canonica usa sempre le chiavi nuove), `minSog`,
  `maxSog` (nodi, 0-102,2), `seen` (minuti dall'ultima posizione, fino a 1440), `moving` (`1` = «non ferma», cioè
  `!isStill`: comprende anche le navi con velocità non disponibile; `0` ferme = `isStill`), `hazard` (punto 46: `1` = solo
  tipi con categoria di carico pericoloso o inquinante, `hazardCategory`; altri valori = nessun vincolo; in coda alla
  chiave, così quelle senza `hazard` non cambiano), `flagged` (punto 104: `1` = solo navi segnalate, cioè nel file di OpenSanctions
  del server, sanzionate o fermate; altri valori = nessun vincolo; in coda dopo `hazard`; colonna `flg` in coda a `LOC_COLS`, dopo `src`), letti con `parseFilter` di
  `public/ais-logic.js` (non validi, ripetuti se scalari, o tutti i tipi = nessun vincolo). I valori sono sensibili alle
  maiuscole: `types=Tanker` non è una chiave nota e vale come nessun filtro (solo `types=tanker`); anche `minSog=5,5`
  (virgola decimale) non è valido. `locations()` li applica con `passesFilter` nello stesso ciclo della conservazione,
  PRIMA del campione; `total` = navi nel bbox che passano. Con `seen` `expires` include anche `ts + seen` (la nave smette
  di passare senza messaggi nuovi); gli altri criteri dipendono solo dai dati. `include=` e `/api/search` ignorano i filtri.
  La FeatureCollection riporta in `filter` il filtro effettivamente applicato, `filterKey(filter)` (`''` senza filtro),
  così chi usa l'API vede se un parametro è stato scartato.
  Cache: le voci con filtro hanno una quota loro, `LOCATIONS_CACHE_FILTERED` (default 20, al massimo
  `LOCATIONS_CACHE_SIZE`; `0` = le filtrate non entrano in cache); una voce filtrata oltre la quota o i tetti totali
  (voci, byte) espelle la filtrata più vecchia, mai una voce senza filtro. `filtered` in `locationsCache` di `/api/status`.
  Test: `test/filtri-logica.test.js` (unitari), `test/filtri.test.js` (server, cache) e `test/cache-locations.test.js` (quota).
  Pagina (punto 9 b): legenda con i tipi accendibili e pannello «Filtri» in `boatradar.html`; il filtro vale sempre anche
  nella pagina su tutte le fonti (Baltico compreso) e va nella vista solo se attivo (`viewQuery`), anche nella prova della
  VM. Un nuovo criterio va in `parseFilter`/`passesFilter`, nel pannello e in `test/pagina-filtri.test.js`.
- Posizioni oltre il loro limite (`isLive` in server.js: in moto `STALE_MOVING_MS`, ferme `STALE_STILL_MS`) non
  vanno in nessuna risposta (`/api/locations`, `include=`, `/api/search`), anche prima della pulizia periodica; una
  voce della cache vale a dati fermi solo fino a `expires` (prima scadenza delle sue navi). Test: `test/eta-posizione.test.js`.
  Ogni nave di `/api/search` ha `timestampExternal` (ora della posizione) per il pallino dell'età (punto 62) e
  `sog`/`navStat`, con cui la pagina decide come per `/api/locations` se è ferma o scaduta. `limits` di `/api/status`
  sono i limiti effettivi (`stillMs` ≥ `movingMs`) che la pagina usa per le navi del server (`normLimits`).
- Punto 16: ogni nave di `/api/locations` ha `length` (m, A + B, se nota) e `cls: 'B'` solo per la classe B (dalla
  posizione: `classA` del fix); `dim` [A, B, C, D] solo in `include=` (e, dal lotto C, con `dim=1`), sempre in
  `/api/vessel`. `setDimensions` accetta solo interi nei campi AIS (A, B 0-511; C, D 0-63; A + B > 0), altrimenti tiene il
  valore di prima. Test in `test/dimensioni.test.js`.
- Formato compatto (lotto C, punto 21): con `fmt=2` la risposta è `encodeLocations(fc, …)` di `public/ais-logic.js`
  (righe nell'ordine di `LOC_COLS`, prese dalle properties di `shipFeature`: un campo nuovo di `/api/locations` va anche in
  coda a `LOC_COLS`, mai in mezzo, e nei test di `test/formato-logica.test.js`); la pagina la legge con `decodeLocations`,
  che restituisce le stesse properties del GeoJSON. Senza `fmt` il GeoJSON resta com'era (pagine già pubblicate). Ogni
  risposta di `/api/locations` ha `X-Server-Time` (ora all'invio); in `fmt=2` lo stato del server (`statusBody()`), mai
  `serverTime` nel corpo (può venire dalla cache). `dim=1` = dimensioni A-D (lotto A), in coda alla chiave della cache.
- Aggiornamenti incrementali (fase C2, `delta.js`): `fmt=2&since=<time>&boot=<boot>` → solo le navi cambiate da `since`
  (`rows`) e gli MMSI da togliere (`removed`), fuori dalla cache. «Cambiata» = posizione o dati statici (`staticTs`) dopo
  `since`, o un cambio registrato in `infoChanged` (nome, tipo, dimensioni `length`/`width`/`dimBits` cambiati senza `ts`
  né `staticTs` nuovi): un campo nuovo della riga che può cambiare così va aggiunto al confronto di `handle()` che scrive
  `infoChanged`. Una nave tolta
  dalla memoria fuori dalla pulizia periodica va scritta anche in `removedLog`; una posizione accettata passa sempre da
  `anchorMove` (ancora `alat`/`alon`, revisione 1), altrimenti una nave che salta lontano resta fantasma nella pagina. `since`, `boot` non
  entrano nella chiave della cache; un `since` non valido, di un altro avvio o più vecchio di `DELTA_MAX_MS` = risposta
  completa, mai un errore.
- Storico (lotto A, media-3, punti 20, 65, 45; `track.js`): `/api/track?mmsi=N[&since=T&boot=B]` (scia campionata con
  `sampleStep`, righe `[t, lon, lat, sog, cog]`, `since` solo con il `boot` di questo avvio, MMSI non valido → 400) e
  `/api/ghosts?bbox=…&limit=…` (navi sparite delle ultime 48 h, `roundBox`/`inBox` come la vista, cache di 30 s). Una nave
  tolta da `positions` fuori dalla pulizia va gestita anche in `ghosts` (la pulizia ce la mette, una posizione nuova la
  toglie). `include=` porta anche `destination`, `draught`, `eta`, `aisClass` (`shipFeature` con `{ voyage: true }`): mai
  nella vista, in `fmt=2` o in cache. Tetti di memoria in `TRACK_MAX_SLOTS`, `TRACK_MAX_SHIPS`, `GHOSTS_MAX` (più bassi
  su Render, `render.yaml`); un file nuovo come `track.js` va in `COPY`, `paths`, `buildFilter`, `node --check` e
  `test/api-pagina.test.js`. Test in `test/storico-server.test.js`; misure con `tools/carico.js --scia 61` e `--fantasmi`.
- Oltre le navi (lotto A, media-4, punto 17; `objects.js`): boe e fari, stazioni base, aerei SAR, messaggi di sicurezza e
  ogni messaggio dei radiofari di emergenza (MMSI 970/972/974, `beaconKind`) li smista `handleObject` in `handle()` prima di
  `vessel(mmsi)`: mai in `positions`/`vessels`. Un tipo nuovo della sottoscrizione va in `EXTRA_TYPES` (e quindi in
  `AISSTREAM_EXTRA_TYPES`), nei test che controllano la sottoscrizione (`test/server.test.js`, `test/oltre-server.test.js`)
  e nel caso di `msgTypes`; i valori n.d. (quota 4095, velocità 1023, rotta 360) → null. `/api/objects?bbox=…&kinds=…&limit=…`
  (`encodeObjects`/`decodeObjects`, cache `OBJECTS_CACHE_MS`); i radiofari attivi viaggiano nella vista `fmt=2` (`alarms`,
  completa e delta, mai nel GeoJSON né in `include=`). Test con `test/fixtures/aisstream-oltre.json` (scritta a mano, senza
  chiave). La banda reale dei tipi nuovi si misura dal PC con la propria chiave (`deploy/README.md`, «Oltre le navi»).
- Copertura (punto 19, `CoverageGrid` di `objects.js`): ogni posizione valida ricevuta di nave o radiofaro va in
  `coverage.add` (anche un salto poi scartato: è stata ricevuta), mai AtoN o stazioni base; `cov` nelle viste `fmt=2`
  (completa e delta, con `covSum`: `h` null se aisstream era staccato più di 5 min nell'ultima ora, `UptimeLog`);
  `/api/coverage` con `roundBox`, poi `alignBox` per i passi 1 e 4 (chiave e calcolo), passo 0,25/1/4 scelto subito dal
  numero di celle e cache `COVERAGE_CACHE_MS`; `COVERAGE_MAX_CELLS=0` la spegne (404). Test di celle e bbox
  all'antimeridiano in `test/objects.test.js` e via HTTP in `test/oltre-server.test.js`.
- Gruppo 5, lotto A (punti 32, 33, 54, 34): una posizione nuova passa sempre dal ramo unico di `handle()` (fix, `repeatOk` per
  `RepeatIndicator` > 0, `longRangeOk` per il tipo 27, `isValidFix`, `coverage.add`, `step()`, ancora, `dts`, scia solo per i
  fix precisi): un campo nuovo della posizione che la pagina deve vedere va in `shipFeature` (omesso se assente) e in coda a
  `LOC_COLS` (dopo `approx`), mai in mezzo. La diretta `/api/stream` usa `deltaLocations` così com'è: un cambio del delta
  vale anche per lei (`test/stream-server.test.js`). `statusBody()` è anche lo stato dei `ping` della diretta. Ogni messaggio
  e ogni posizione accettata o scartata passa da `health.add` (salute del flusso, `health.js`): un percorso nuovo che
  scarta posizioni conta anche lì.
- Un endpoint nuovo sotto `/api/` che un server vecchio non ha: i server rispondono a ogni `/api/…` sconosciuto con un 404
  JSON con CORS, ma quelli già in giro no (da Pages = errore di rete): nella pagina trattalo come non disponibile dopo 404
  o dopo 2 errori di rete di fila (`apiNetError` di `boatradar.html`), mai riprovando a ogni giro.
- Nelle properties di `/api/locations` i campi facoltativi mancanti (`heading`, `rot`) si omettono
  (`undefined`), non si mandano come `null`: la pagina li legge con `== null`.
- Le risposte JSON passano per la compressione gzip esistente.
- Nessun nuovo endpoint deve esporre file del server o la chiave.

## 4. Test (test/server.test.js)
Il test avvia il vero `server.js` contro un finto aisstream (`AISSTREAM_URL`):
- invia il messaggio con `send({ MetaData: {...}, Message: { <Tipo>: {...} } })`;
- controlla la risposta dell'endpoint con `getJson(...)`;
- aggiungi almeno un caso con valore "non disponibile" e uno al confine (antimeridiano, poli).
Comando: `npm test` (parte anche dall'hook a fine turno).

## 5. Interfaccia (boatradar.html)
- Mostra "n.d." per i valori mancanti, mai `null` o `undefined`.
- Controlla anche la larghezza da telefono. Se non puoi aprire un browser, dichiaralo.

## 6. Limiti di aisstream.io
Una sola connessione per chiave; dopo un 429 si aspetta almeno un minuto; nessuna
riconnessione in ciclo stretto. Non salvare mai la chiave nei file.
