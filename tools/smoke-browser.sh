#!/usr/bin/env bash
# Verifica di BoatRadar nel browser con agent-browser (https://github.com/vercel-labs/agent-browser, Apache-2.0).
# Avvia server.js con i messaggi di test (tools/smoke-server.js, senza chiave né rete), apre la pagina
# a larghezza desktop (1280×800) e telefono (390×844) e controlla che:
#   1. compaiano le navi;
#   2. un clic del mouse su una nave apra la scheda con il suo MMSI, e un clic vero sulla × (almeno 44×44 px)
#      o Esc la chiudano, lasciando il focus su un elemento visibile;
#   2 bis. (solo con il server locale, lotto B, punti 27, 44, 46, 23) la scheda di LAGUNA PRIMA (247123450) abbia, dopo
#      il nominativo, il gruppo «Viaggio (dichiarato dalla nave, …)» (prossimo porto, ETA completa dell'anno, pescaggio) e
#      poi «Movimento», ognuno nel suo <tbody> con <th scope="rowgroup">, «Bandiera» Italia, decimali con la virgola e
#      nessun «—», e che il prossimo porto si veda senza scorrere, anche su telefono con la scheda a metà (screenshot
#      $name-scheda.png senza scorrere); poi (punto 76), con /api/vessel tenuto in sospeso finché la verifica non lo
#      rilascia (window.__rilascia) e i dati statici dimenticati, barre grigie in Dimensioni, IMO, Nominativo e Prossimo
#      porto (il tipo può arrivare dalla vista), #facts con aria-busy, velocità subito e × libera, poi i dati (screenshot
#      $name-scheda-caricamento.png);
#   2 ter. (solo con il server locale, gruppo 5, lotto C, punti 57, 52, 50, 51, 53; vedi around_check e seamarks_check)
#      Open-Meteo con dati finti e tile di OpenSeaMap annullate in ogni sessione (block_external: mai richieste vere); scheda
#      di VELA BLU → «Intorno» con «Dove si trova», «Ora a bordo … fuso nautico», vento e onde con l'attribuzione e «Navi
#      vicine» con il lato; riaprendola nessuna richiesta nuova a Open-Meteo; × libera (screenshot $name-intorno.png); clic
#      vero su una vicina → la sua scheda; clic vero su «Segnali nautici» (≥ 44 px a 390): a zoom 8 nessuna tile e la nota,
#      a zoom 10 le tile di tiles.openseamap.org mai invertite e l'attribuzione (screenshot $name-segnali.png);
#   2 quater. (solo con il server locale, Piano 37 e 69; vedi port_check) scheda di GEMELLA (destinazione GENOVA) → righe
#      «Porto» (Genova, Italia (ITGOA), fonte UN/LOCODE), «Distanza» e «Nave ferma»; LAGUNA PRIMA con la destinazione «US
#      NYC» → linea tratteggiata rosa, almeno 10 segni ogni 24 h e date leggibili, × libera (screenshot $name-porto.png);
#      clic veri sulla riga «Linea verso il porto…» (≥ 44 px a 390) la spengono e la riaccendono; porti.json scaricato una volta;
#   3. (punto 10) un clic vero sulle due navi sovrapposte della fixture (GEMELLA, 247555001 e 247555002, a 10 m a
#      Genova) apra il popup «2 navi qui» con due righe e la × da almeno 44 px e il focus sulla prima, Esc lo chiuda, e un clic
#      vero sulla seconda riga apra la scheda di 247555002; la nave isolata del punto 2 apre la scheda senza popup; poi,
#      con la scheda aperta, 30 navi finte nello stesso punto: popup con 15 righe e «e altre 15» fra l'header e la
#      scheda (o il fondo della mappa), ogni riga raggiungibile scorrendo, × «Chiudi elenco», zoom «Ingrandisci»/«Riduci»,
#      e un clic vero su «e altre 15» che chiude il popup e ingrandisce di 2;
#   3a. (solo con il server locale, punto 9) un clic vero su «Cargo» nella legenda (aperta con un clic vero sul suo
#      titolo se chiusa, come su telefono; riga da almeno 44 px a 390) tolga il cargo LAGUNA PRIMA (247123450) e salvi il
#      filtro in localStorage; ricaricando la pagina il filtro resti (Cargo spento, nave assente, «filtri attivi»); un
#      secondo clic la riporti e svuoti localStorage. Prima della passata telefono localStorage si svuota;
#   3a ter. (solo con il server locale, lotto C media-3, punti 73 e 74, vedi ribbon_check) il nastro dei filtri rapidi
#      stia nell'header senza allargarlo (a 1280: larghezza uguale ± 1 px col nastro nascosto); a 390 pillole ≥ 44 px, il
#      nastro più largo dello schermo e scorrevole con la rotella vera (orizzontale e verticale) → scrollLeft > 0; frecce
#      vere fra le pillole; clic vero su «Cargo» → in mappa solo i cargo (LAGUNA PRIMA e le due GEMELLA, KIELER no),
#      aria-pressed e tipi=cargo nell'indirizzo; clic vero su «Tutte» → di nuovo tutte; clic vero su «Ferme» → solo navi
#      ferme; ricaricando con ?tipi=pleasure → solo KIELER; la × della scheda libera col nastro (screenshot $name-nastro.png);
#      pillola «Filtri» con un clic vero → <dialog> modale con «Mostra N navi» (N = navi in mappa nella vista), bozza «Ferme»
#      con un clic vero, «Cancella tutto» → di nuovo N, Esc chiude senza applicare, «Mostra» → in vista le navi annunciate,
#      chip «Ferme ×» sotto il nastro tolto con un clic vero (screenshot $name-filtri-pannello.png); con 6 criteri attivi i
#      chip su una riga sola e (a 390) l'header entro il 36 % dell'altezza, «Filtri · N» visibile senza scorrere il nastro
#      (anche a 1280 con la scheda aperta) e i risultati della ricerca «GEMELLA» al più 8 px sotto il campo (screenshot
#      $name-nastro-criteri.png); senza preferite un clic vero su «★ Le mie navi» → nessuna nave e nessuna vista, pannello
#      «Nessuna nave con questi filtri», un clic vero su «Solo le mie navi ×» lo toglie;
#   3a bis. (solo con il server locale, punto 12) la ricerca «GEMELLA» scritta con tasti veri dia 2 righe con «2 navi con
#      questo nome» (almeno 44 px su telefono, nome accessibile = solo il nome), «2 risultati» nella regione aria-live
#      nascosta, freccia giù + Invio apra la scheda della prima e Esc la chiuda; poi (punto 72) il focus dato da script al
#      campo vuoto non apra niente, un clic vero sul campo mostri «Ricerche recenti» con «GEMELLA», «Navi aperte di recente»
#      con la nave aperta e «Cancella recenti» (righe ≥ 44 px su telefono, screenshot $name-recenti.png), freccia giù + Invio
#      rifaccia la ricerca «GEMELLA»; «Cancella recenti» → avviso «Recenti cancellati.» con «Annulla» (≥ 44 px su telefono,
#      screenshot $name-recenti-annulla.png) e un clic vero su «Annulla» li riporti;
#   3b. la pagina non abbia errori JavaScript né messaggi console.error;
#   3a bis. (solo con il server locale, lotto A, punti 16, 14, 15 + 64) a Genova a zoom 6, 10 e 14 forma e grandezza dei
#      simboli (_spec di ShipMarker: GEMELLA punto senza direzione, VELA BLU classe B freccia vuota), screenshot
#      <dim>-simboli-z<zoom>.png.
#   3a quater. (solo con il server locale, lotto C, media-4, punti 30, 60, 77, vedi labels_check) etichette accese di
#      default: a Venezia zoom 14 LAGUNA PRIMA con il nome (screenshot <dim>-etichette-z14.png con l'animazione accesa:
#      nessuna scia); a Genova zoom 14 le due GEMELLA a 10 m → una sola etichetta; 30 navi finte nello stesso punto →
#      nessuna coppia di etichette disegnate sovrapposta (rettangoli in px da options.label, screenshot
#      <dim>-etichette-affollate.png); clic vero sulla seconda GEMELLA nel popup → la sua etichetta c'è (sempre
#      visibile); a zoom 12 nessuna facoltativa; clic vero sulla riga «Nomi delle navi» (≥ 44 px a 390) → nessuna
#      etichetta e scelta salvata, un secondo clic le riaccende; alla fine localStorage pulito.
#   3b bis. (punto 71, vedi sheet_phone e sheet_desktop) a 390×844 il pannello in basso parta chiuso (72 px) con il numero
#      di navi e l'attribuzione visibile sopra, si trascini con il mouse vero chiuso → metà → aperto → chiuso (± 8 px,
#      legenda nascosta da aperto, nessun long task > 50 ms), un lancio veloce lo porti una tappa più in là (chiuso → metà,
#      metà → chiuso), un tocco lo porti a metà, un clic su una riga apra la scheda a metà con la nave fra header e scheda e
#      la × libera, Esc torni all'elenco con il focus sulla riga e un altro Esc lo chiuda; a 1280×800 «Elenco» apra l'elenco
#      a destra non coperto dall'header, la riga di una nave sotto l'elenco apra la scheda e sposti la mappa con la nave a
#      sinistra della scheda, Esc ed Esc;
#   3b ter bis. (punto 31, vedi sheet_filter) con tasti veri nel campo «Filtra» dell'elenco (alto ≥ 44 px a 390): «laguna» lascia
#      solo righe con LAGUNA e il conteggio di tutte le navi in vista, un testo senza risultati mostra la riga «corrisponde a
#      «…»», svuotato tornano tutte le righe, il focus resta nel campo;
#   3b ter. (solo con il server locale, lotto B, media-3, punti 26, 28, 48, vedi favs_check) clic vero su «☆ Tra le mie navi»
#      nella scheda di LAGUNA PRIMA (≥ 44 px a 390) → salvata; nome «Prova» con tasti veri ed emoji ⛵ → titolo «⛵ Prova» e
#      distintivo; «Le mie navi» con una riga che riapre la scheda; «Solo le mie navi» → solo lei e nessuna vista in 2 giri;
#      «🔔 Avvisi» → «va oltre 5 kn» → avviso al giro dopo e voce «Oggi» nello storico; Esc chiude il dialog e non la scheda
#      (screenshot $name-preferite.png e $name-avvisi.png); alla fine localStorage pulito;
#   3b quater. (solo con il server locale, lotto B, media-4, punto 47, vedi zones_check) scheda «Zone» e «Nuova zona» con
#      clic veri (barra di disegno con pulsanti ≥ 44 px a 390, mirino visibile); punti davanti a LAGUNA PRIMA (in moto verso
#      est) con la mappa spostata da script e clic veri su «Aggiungi punto al centro» (a 1280 anche un quarto punto con un
#      clic vero sulla mappa); nome «Laguna» con tasti veri e «Salva» → riga nell'elenco e poligono nel pane «zones» sotto le
#      navi (screenshot $name-zone.png); ☆ e «🔔 Avvisi» → «entra» in «Laguna» con clic veri → entro 90 s «LAGUNA PRIMA è
#      entrata in «Laguna»» e la voce «Oggi» nello storico; «Nuova zona» ed Esc → nessuna zona in più e focus su «Nuova zona»;
#      a 1280 anche a 1024 px con l'elenco aperto un clic vero su «Salva» della barra (non coperto dall'elenco, screenshot
#      $name-zone-1024.png); «Elimina» → zona e regola tolte; alla fine localStorage pulito;
#   3b quinquies. (solo con il server locale, gruppo 5, lotto B, punti 81, 59, 39, 79, 80, 78) undo_check: ☆ → «Salvata in
#      Le mie navi.» [Apri], ★ → «Tolta da Le mie navi.» e un clic vero su «Annulla» (≥ 44 px a 390) la rimette;
#      units_check: clic veri su «km/h» e «gradi e primi» → scheda in km/h con la riga «Coordinate» in gradi e primi
#      ($name-unita.png); views_check: scheda «Viste», nome con tasti veri e «Salva questa vista», mappa altrove da script,
#      clic vero su «Vai» → la vista salvata ($name-viste.png); saver_check: clic vero su «Risparmio dati», mappa spostata
#      fuori dall'area e 2 periodi senza nessuna /locations?bbox, «Aggiorna quest'area» (≥ 44 px a 390) con un clic vero →
#      una ($name-risparmio.png); keys_check: Maiusc+Tab vero dal pulsante «Ingrandisci» → focus sulla mappa col mirino,
#      freccia destra → #map-live «… a est · N navi in vista», «+» → «Zoom 13 di 18 …», LAGUNA PRIMA sotto il mirino e Invio
#      → scheda col focus sul titolo (#panel-head), Esc → focus sulla mappa; stack_check: 30 navi finte nello stesso punto →
#      una pila da 30 ($name-pila.png), clic vero sulla pastiglia → «30 navi qui» con 15 righe col simbolo
#      ($name-pila-popup.png); localStorage pulito. La vibrazione (punto 82) non si prova nel browser di prova;
#   3c. (solo con il server locale, punti 13, 63, 42) a zoom 14 su LAGUNA PRIMA (247123450, che smoke-server fa avanzare
#      coerente con velocità e rotta) 6 letture della posizione mostrata in 3 s: distanza dal primo fix mai in calo, nave
#      in movimento, stima entro il suo limite; #smooth spento con un clic vero sulla sua riga (≥ 44 px a 390) e la nave
#      resta esattamente sull'ultimo fix;
#   3d. (solo con il server locale, punti 25 e 24, vedi link_check) ?mmsi=247123450&segui=1#45.4312,12.3355,14 apra la
#      scheda di LAGUNA PRIMA a zoom 14 con «Segui» acceso, «Segui» e «Condividi» da almeno 44 px e la × libera; spostata
#      la mappa da script la nave torni nella zona centrale entro 4 s con «Segui» acceso; un trascinamento vero spenga
#      «Segui» e cambi location.hash; l'indirizzo segua lo spostamento della mappa, ricaricando torni la stessa vista con
#      la scheda e un clic vero su «Condividi» mostri «Link copiato» o il link;
#   3e. (solo con il server locale, punto 75, vedi notice_check) dopo 3d, rete tolta con CDP: avviso «Sei offline: mostro i
#      dati delle HH:MM.» sotto l'header con la × della scheda libera e «Riprova» (≥ 44 px su telefono; clic vero, focus sul
#      pulsante); rete tornata: un giro nuovo senza ricaricare e avviso tolto;
#   3f. (solo con il server locale, punto 41, vedi embed_check) /embed.html?mmsi=247123450 in un <iframe> di una pagina di un altro sito (nessun X-Frame-Options né
#      CSP), a 1280 e 390: marcatore, scheda con LAGUNA PRIMA, attribuzione di OpenStreetMap e riga delle fonti visibili, zoom da 44 px
#      a 390, nessun errore JavaScript; con ?mmsi=abc il messaggio (screenshot <dim>-embed.png);
#   4. (solo con il server locale) con l'orologio della pagina e serverTime 40 min avanti le navi in moto spariscano e
#      quella ormeggiata della fixture resti tratteggiata, con il pallino rosso e «posizione di 40 min fa» in scheda;
#   5. (solo con il server locale, punto 86) con due server in window.BOATRADAR_APIS, il primo morto (127.0.0.1:9) e il
#      secondo quello di prova, la pagina passi al secondo dopo due tentativi al primo (3 s fra i due): navi in mappa e
#      «server di riserva (Render)» nella riga di stato, a desktop e telefono; con il primo buono resti sul primo senza
#      chiedere nulla al secondo;
#   6. (solo con il server locale, punto 86) sul secondo server, prima di 5 min nessuna prova del primo; con il primo
#      tornato e l'orologio della pagina (e serverTime) 5 min avanti, una prova del primo con la stessa vista e, dal giro
#      dopo, ritorno al primo: niente «server di riserva» e sessionStorage aggiornato, a desktop e telefono.
#   7. (solo con il server locale, lotto C, punti 21, 66, 56) traffico: la vista si chiede con fmt=2 e /api/status solo al
#      primo giro (lo stato arriva con la vista); uno spostamento di 30 px da script non fa nessuna richiesta
#      /locations?bbox in 1 s; due cambi di vista ravvicinati (zoom −1 e −2) ne fanno una; il secondo di due tick() chiede un
#      aggiornamento incrementale (since=, boot=); peso trasferito (transferSize) della vista completa e del delta
#      stampato, a desktop e telefono. Negli script degli orologi spostati (4 e 6) anche X-Server-Time di /api/locations è spostato.
#   8. (solo con il server locale, lotto A, media-3, punti 20, 65, 45; vedi trail_check e la sezione «storico») aprendo LAGUNA
#      PRIMA una sola richiesta /api/track (window.fetch avvolto) e nessuna nei 2 giri dopo; poi, con un server tutto suo
#      (smoke-server.js --storico, porta + 2: scia con un fix ogni 5 s, la nave SPARITA mandata una volta sola), a 1280 e
#      390: dopo 30 s la scia di LAGUNA PRIMA ha almeno 3 punti, il pane trail sta sotto le navi (zIndex) e la riga «Scia»
#      della scheda li conta (screenshot <dim>-scia.png); Piano 88.4: lo stesso server ha --openwaters (finto Open Waters
#      nello stesso processo), e VELA BLU (247987650), con la scia locale corta, riceve dal server anche i 6 punti di Open
#      Waters: almeno 6 punti, «Open Waters AIS» nella riga «Scia» e nell'attribuzione per la scia (trailOwCredit: il finto
#      /v1/vessels lo cita già come fonte), la riga «Scia» scorsa in vista nella scheda (screenshot <dim>-scia-ow.png;
#      LAGUNA PRIMA riceve un 404 e il suo controllo non cambia); un clic vero sulla riga «Navi sparite» (≥ 44 px a 390) mostra
#      SPARITA come pallino sbiadito (opacità 0,4); un clic vero sul pallino apre la scheda con «Perché non si vede»
#      (screenshot <dim>-sparite.png); nessun errore JavaScript.
#   9. (solo con il server locale, lotto A, media-4, punti 17, 19; sezione «oltre») con un server tutto suo
#      (smoke-server.js --oltre, porta + 3: boe e fari, stazione base, aereo SAR, AIS-SART attivo vicino a Venezia e in prova
#      a Genova), a 1280 e 390: senza strati nessuna /api/objects in 2 giri (window.fetch avvolto); a Venezia l'avviso
#      'alarm' sotto l'header con [Mostra] (≥ 44 px a 390), clic vero → vista sul SART e popup con «ATTIVO» e «1530», pane
#      alarm sopra l'overlayPane (zIndex), Esc chiude il popup e il focus torna; clic vero su «Boe e fari» (riga ≥ 44 px a
#      390) a zoom 13 → una /api/objects e BOA PROVA disegnata, clic vero sul rombo → popup «BOA PROVA» (screenshot
#      <dim>-oltre.png); clic vero su «Copertura» a Genova → una /api/coverage, celle disegnate e il quadrato della stazione
#      base (screenshot <dim>-copertura.png); nessun errore JavaScript; localStorage pulito.
#  10. (solo con il server locale, gruppo 5, lotto A, punti 54, 34; vedi stream_check e health_check) a 1280 e 390, dopo
#      l'avviso offline: diretta aperta su /api/stream dopo un giro, un evento delta che sposta LAGUNA PRIMA entro 25 s, 2 giri
#      senza /locations?bbox e « · in diretta»; /api/stream bloccato e la connessione chiusa come un errore → il giro dopo
#      chiede /locations?…&since=; clic vero su «Stato del server» (≥ 44 px a 390) → una /api/status, grafico role="img" e
#      «messaggi al minuto» (screenshot <dim>-salute.png); chiuso → nessuna /api/status in 2 giri.
#  11. (solo con il server locale, gruppo 6, lotto A; sources_check e sources_health_check) a 1280 e 390: attribuzione della
#      mappa «© OpenStreetMap» e «AIS: aisstream.io, Fintraffic / digitraffic.fi (CC BY 4.0)» dalle fonti attive del server
#      (al più 2 righe a 390 px), riga «Fonti» della legenda con i due link (screenshot <dim>-fonti.png), «Stato del server»
#      con la riga «aisstream: attiva · N msg/min …» (screenshot <dim>-salute-fonti.png).
#  12. (solo con il server locale, gruppo 6, lotto B; sezione «baltico») server tutto suo (smoke-server.js --digitraffic,
#      porta + 1: broker MQTT finto con BALTICA, 230000777, vicino a Helsinki): a 1280 e 390, con il server che dichiara la
#      fonte digitraffic, nessuna richiesta a meri.digitraffic.fi dall'apertura (fetch avvolta da un init script e
#      Resource Timing; le richieste a meri.digitraffic.fi sono comunque annullate) dopo 3 giri e balticMetaTick();
#      BALTICA in mappa con «Fonte: Digitraffic (Fintraffic, Baltico)» e la scia chiesta al server; attribuzione con
#      Fintraffic (screenshot <dim>-baltico.png).
# Esce con 0 se tutto va bene, con 1 al primo controllo fallito. Screenshot in diagnosi/smoke/.
#
#   bash tools/smoke-browser.sh                 # server locale con la fixture di esempio
#   SMOKE_URL=https://.../ bash tools/smoke-browser.sh   # pagina già pubblicata (nessun server locale)
#
# Variabili: SMOKE_PORT (8799), SMOKE_FIXTURE, SMOKE_URL, SMOKE_APIS (JSON di window.BOATRADAR_APIS per il controllo 5:
# primo server morto, secondo buono; di solito non serve), AGENT_BROWSER_EXECUTABLE_PATH
# per usare un Chrome già installato invece di quello scaricato da «agent-browser install».
# Leaflet (punto 85) viene da vendor/leaflet/ della repo: in ogni sessione del browser le richieste a unpkg.com sono
# bloccate (block_unpkg), così la verifica fallisce se la pagina torna a dipendere dal CDN.
set -euo pipefail
cd "$(dirname "$0")/.."

SESSION="boatradar-smoke-$$"
AB=(agent-browser --session "$SESSION")
PORT="${SMOKE_PORT:-8799}"
OUT="diagnosi/smoke"
mkdir -p "$OUT"
SERVER_PID=""
STORICO_PID=""
OLTRE_PID=""
BALTIC_PID=""
TMP="$(mktemp -d)"

cleanup() {
  agent-browser --session "$SESSION" close >/dev/null 2>&1 || true
  agent-browser --session "$SESSION-40min" close >/dev/null 2>&1 || true
  for s in riserva-desktop riserva-telefono primo-buono ritorno-desktop ritorno-telefono traffico-desktop traffico-telefono storico-desktop storico-telefono oltre-desktop oltre-telefono baltico-desktop baltico-telefono embed-desktop embed-telefono embed-piccolo embed-stretto embed-minuscolo; do agent-browser --session "$SESSION-$s" close >/dev/null 2>&1 || true; done
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  [ -n "$STORICO_PID" ] && kill "$STORICO_PID" 2>/dev/null || true
  [ -n "$OLTRE_PID" ] && kill "$OLTRE_PID" 2>/dev/null || true
  [ -n "$BALTIC_PID" ] && kill "$BALTIC_PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

fail() { echo "✗ $*" >&2; exit 1; }
ok() { echo "✓ $*"; }
command -v agent-browser >/dev/null || fail "agent-browser non trovato: npm install -g agent-browser && agent-browser install"

# --- server ---------------------------------------------------------------
if [ -n "${SMOKE_URL:-}" ]; then
  URL="$SMOKE_URL"
else
  node tools/smoke-server.js "$PORT" ${SMOKE_FIXTURE:+"$SMOKE_FIXTURE"} > "$TMP/server.log" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 150); do
    grep -q '^pronto ' "$TMP/server.log" && break
    kill -0 "$SERVER_PID" 2>/dev/null || { cat "$TMP/server.log" >&2; fail "il server di prova si è fermato"; }
    sleep 0.1
  done
  grep -q '^pronto ' "$TMP/server.log" || { cat "$TMP/server.log" >&2; fail "il server di prova non è pronto dopo 15 s"; }
  URL="http://127.0.0.1:$PORT/"
fi
ok "pagina: $URL"

# --- Leaflet senza unpkg (punto 85) ----------------------------------------
# La pagina carica Leaflet 1.9.4 da vendor/leaflet/: le richieste a unpkg.com si annullano in ogni sessione, prima di
# aprire la pagina (il browser parte qui, con gli init script della sessione già in AB).
# (lotto A, media-3: un secondo tentativo dopo 2 s, il demone di agent-browser con molte sessioni a volte non risponde)
block_unpkg() { "${AB[@]}" network route "https://unpkg.com/**" --abort >/dev/null \
  || { sleep 2; "${AB[@]}" network route "https://unpkg.com/**" --abort >/dev/null; } || fail "non riesco a bloccare unpkg.com"
  block_external; }
# Gruppo 5, lotto C (punti 51, 53): in ogni sessione Open-Meteo risponde con dati finti (nessuna richiesta vera; la pagina
# del server principale può leggerli, --allow-origin) e le tile di OpenSeaMap si annullano: la verifica non usa mai i
# servizi esterni della scheda. Dati finti come le fixture di test/intorno-logica.test.js.
WX_FORECAST_BODY='{"latitude":44.375,"longitude":8.875,"current":{"time":"2026-12-01T13:15","interval":900,"temperature_2m":14.6,"weather_code":2,"wind_speed_10m":13.6,"wind_direction_10m":315,"wind_gusts_10m":19.8,"visibility":24140},"daily":{"time":["2026-12-01"],"sunrise":["2026-12-01T06:42"],"sunset":["2026-12-01T16:05"]}}'
WX_MARINE_BODY='{"latitude":44.375,"longitude":8.875,"current":{"time":"2026-12-01T13:00","wave_height":1.24,"wave_direction":272,"wave_period":6.1,"swell_wave_height":0.8,"sea_surface_temperature":17.6}}'
block_external() {
  local origin
  origin="$(node -e 'process.stdout.write(new URL(process.argv[1]).origin)' "$URL")"
  "${AB[@]}" network route "https://api.open-meteo.com/**" --body "$WX_FORECAST_BODY" --allow-origin "$origin" >/dev/null || fail "non riesco a simulare Open-Meteo"
  "${AB[@]}" network route "https://marine-api.open-meteo.com/**" --body "$WX_MARINE_BODY" --allow-origin "$origin" >/dev/null || fail "non riesco a simulare Open-Meteo (mare)"
  "${AB[@]}" network route "https://tiles.openseamap.org/**" --abort >/dev/null || fail "non riesco a bloccare OpenSeaMap"
}

# Clic vero del mouse nel punto x y della pagina
click_at() { "${AB[@]}" mouse move "$1" "$2" >/dev/null; "${AB[@]}" mouse down >/dev/null; "${AB[@]}" mouse up >/dev/null; }

# Valore di un'espressione JavaScript nella pagina, come testo JSON.
js() { "${AB[@]}" eval --json "$1" | node -e '
  const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
  if (!d.success) { console.error(d.error || "eval fallito"); process.exit(1); }
  process.stdout.write(JSON.stringify(d.data.result));'; }

# --- clic veri su un elemento (usati da molti controlli) ---------------------
# Descrizione breve di un elemento in JavaScript (per i messaggi): tag#id.classe «testo della riga»
DESC_JS="(e => !e ? 'niente' : e.tagName.toLowerCase() + (e.id ? '#' + e.id : '')
  + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/ +/).join('.') : '')
  + ' «' + ((e.closest?.('label, button, summary, a') || e).textContent || '').trim().replace(/[ \\n\\t]+/g, ' ').slice(0, 40) + '»')"
# Pagina ferma attorno all'elemento CSS $1, letta nella pagina e non con tempi fissi: pannello in basso e scheda senza
# trascinamento, transizione (stili in linea di animateSheet) o sheet.hold (su telefono --sheet-h, e con lei la legenda e la
# sua altezza massima, cambia solo a fine discesa, dopo un setTimeout che in CI può tardare), nessuna animazione finita in
# corso su $1 o sui suoi antenati, e il riquadro di $1 (portato in vista) uguale in almeno 3 letture di fila lungo almeno
# 300 ms, e scoperto al centro (un avviso o #notice in dissolvenza sopra la riga fa aspettare, non fallire; un elemento
# nascosto non conta come coperto: lo dice click_el). In CI a 390 px le due letture a 150 ms di prima coincidevano ancora
# durante sheet.hold e il clic arrivava dopo lo spostamento della legenda (su «Ferme» invece che su «Solo le mie navi»). Restituisce 1 se non si ferma in 25 s, con
# quello che wait ha scritto (timeout o eccezione JavaScript) in $SETTLE_ERR.
SETTLE_ERR=""
settle_el() {
  local out
  SETTLE_ERR=""
  js "(window.__settle = null, true)" >/dev/null
  out=$("${AB[@]}" wait --fn "(() => { const el = document.querySelector('$1'); if (!el) return false;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    const sh = document.getElementById('sheet'), pa = document.getElementById('panel');
    const busy = (typeof sheet === 'object' && sheet && (!!sheet.drag || sheet.hold > 0)) || !!sh?.style.transform || !!pa?.style.transform
      || document.getAnimations().some(a => a.playState === 'running' && a.effect?.getTiming?.().iterations !== Infinity
        && a.effect?.target?.contains?.(el));
    const b = el.getBoundingClientRect(), key = [b.left, b.top, b.width, b.height].map(Math.round).join(','), now = performance.now(), s = window.__settle;
    const hit = el.getClientRects().length ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) : el;
    const covered = !hit || !(hit === el || el.contains(hit) || hit.contains(el) && hit.tagName === 'LABEL');
    if (busy || covered || !s || s.key !== key) { window.__settle = { key, t: now, n: 1 }; return false; }
    return ++s.n >= 3 && now - s.t >= 300; })()" 2>&1) && return 0
  SETTLE_ERR="$(printf '%s' "$out" | tr '\n' ' ' | cut -c1-200)"
  return 1
}
# Clic vero al centro dell'elemento CSS $2, dopo settle_el: portato in vista, non coperto da altro (elementFromPoint è lui,
# un suo figlio o la label che lo contiene); con $3 = 44 su telefono almeno 44×44 px. Dopo il clic controlla dove è
# arrivato davvero il pointerdown (ascoltatore in capture su window): se non è caduto su $2 (o la sua label) il clic non
# conta e il motivo dice cosa c'era sotto il punto, così chi chiama fallisce subito con la causa e non più tardi per uno
# stato che non cambia. Restituisce 1 con il motivo in $CLICK_WHY; riuscito, CLICK_WHY = «LxA» (px) e CLICK_H = A.
CLICK_WHY=""
CLICK_H=0
click_el() {
  local name="$1" sel="$2" min="${3:-0}" geo hit x y
  settle_el "$sel" || { CLICK_WHY="$sel non si ferma o resta coperto (riquadro $(js "(e => e ? (b => [b.left, b.top, b.width, b.height].map(Math.round).join(',')
    + ', al centro ' + $DESC_JS(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)))(e.getBoundingClientRect()) : 'manca')(document.querySelector('$sel'))" | tr -d '"'), pannello in basso $(js "typeof sheet === 'object' ? { stop: sheet.stop, hold: sheet.hold, drag: !!sheet.drag } : 'n.d.'"), wait: ${SETTLE_ERR:-nessun messaggio})"; return 1; }
  geo=$(js "(() => { const el = document.querySelector('$sel'); if (!el) return 'manca $sel';
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    if (!el.getClientRects().length) return '$sel nascosto';
    const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
    if (matchMedia('(max-width: 640px)').matches && $min && (b.width < $min || b.height < $min)) return '$sel ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' px';
    if (!hit || !(hit === el || el.contains(hit) || hit.contains(el) && hit.tagName === 'LABEL')) return 'sopra $sel c\\'è ' + $DESC_JS(hit);
    if (!window.__clickRec) {
      window.__clickRec = true;
      for (const t of ['pointerdown', 'mousedown']) addEventListener(t, e => { window.__clickHit ??= { t: e.target, x: e.clientX, y: e.clientY }; }, true);
    }
    window.__clickEl = el; window.__clickHit = null;
    return 'ok ' + Math.round(x) + ' ' + Math.round(y) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height); })()" | tr -d '"')
  case "$geo" in ok*) ;; *) CLICK_WHY="$geo"; return 1 ;; esac
  read -r x y _ <<<"${geo#ok }"
  click_at "$x" "$y"
  # l'elemento può essere stato riscritto dal clic stesso (righe ridisegnate): vale anche un nodo che risponde a $2
  hit=$(js "(() => { const h = window.__clickHit, el = window.__clickEl, sel = '$sel';
    window.__clickEl = window.__clickHit = null;
    if (!h) return 'nessun pointerdown arrivato alla pagina in $x,$y';
    const t = h.t, on = n => n && (n === t || n.contains(t) || t.tagName === 'LABEL' && t.contains(n));
    if (on(el) || !el.isConnected && (t.closest?.(sel) || t.tagName === 'LABEL' && t.querySelector?.(sel))) return 'ok';
    const now = document.querySelector(sel)?.getBoundingClientRect();
    return 'il clic in ' + h.x + ',' + h.y + ' è caduto su ' + $DESC_JS(t) + ' e non su ' + sel
      + (now ? ' (ora al centro di ' + Math.round(now.left + now.width / 2) + ',' + Math.round(now.top + now.height / 2) + ')' : ''); })()" | tr -d '"')
  [ "$hit" = ok ] || { "${AB[@]}" screenshot "$OUT/$name-clic-errore.png" >/dev/null 2>&1 || true; CLICK_WHY="$hit (screenshot $OUT/$name-clic-errore.png)"; return 1; }
  CLICK_WHY="${geo##* }"
  CLICK_H="${CLICK_WHY##*x}"
}

# --- pannello con l'elenco (punto 71) -------------------------------------
# Telefono: pannello chiuso (72 px) con il numero e l'attribuzione di OpenStreetMap visibile sopra; trascinamento vero
# della maniglia (mouse giù, mosso in 12 passi, su) chiuso → metà (± 8 px), metà → aperto (legenda nascosta), aperto →
# chiuso, misurando i long task (> 50 ms) del trascinamento; lancio veloce vero (mouse mosso di 100 px in 45 ms e
# rilasciato subito) dal chiuso → metà e da metà verso il basso → chiuso; tocco vero → metà; clic vero su una riga → scheda a metà
# con la nave fra header e scheda, × da 44 px non coperta; Esc → elenco a metà con il focus sulla riga; Esc → chiuso con
# il focus sulla maniglia. Screenshot: chiuso, metà, aperto, scheda sopra.
# tappa, altezza visibile (dal fondo della finestra alla cima del pannello, anche durante la transizione), cima, tappe, transform
sheet_state() { js "(() => { const r = document.getElementById('sheet').getBoundingClientRect();
  return sheet.stop + ' ' + Math.round(innerHeight - r.top) + ' ' + Math.round(r.top) + ' ' + sheet.stops.join(',') + ' ' + (document.getElementById('sheet').style.transform || '-'); })()" | tr -d '"'; }
handle_center() { js "(() => { const r = document.getElementById('sheet-handle').getBoundingClientRect();
  return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2) + ' ' + Math.round(r.height); })()" | tr -d '"'; }
# trascina la maniglia di dy px (negativo = verso l'alto) con il mouse vero, in 12 passi
drag_handle() {
  local hx hy _hh
  read -r hx hy _hh <<<"$(handle_center)"
  "${AB[@]}" mouse move "$hx" "$hy" >/dev/null
  "${AB[@]}" mouse down >/dev/null
  "${AB[@]}" mouse move "$hx" "$((hy + $1))" --steps 12 --duration 360 >/dev/null
  "${AB[@]}" wait 150 >/dev/null
  "${AB[@]}" mouse up >/dev/null
  "${AB[@]}" wait 350 >/dev/null   # transizione di 200 ms
}
# lancio: dy px in 45 ms e rilascio subito (snapStop: una tappa più in là della più vicina)
fling_handle() {
  local hx hy _hh
  read -r hx hy _hh <<<"$(handle_center)"
  "${AB[@]}" mouse move "$hx" "$hy" >/dev/null
  "${AB[@]}" mouse down >/dev/null
  "${AB[@]}" mouse move "$hx" "$((hy + $1))" --steps 3 --duration 45 >/dev/null
  "${AB[@]}" mouse up >/dev/null
  "${AB[@]}" wait 350 >/dev/null
}
# dopo il trascinamento: tappa attesa e altezza vera entro 8 px dalla sua, senza transform rimasti
expect_stop() {
  local name="$1" want="$2" st h top stops tr
  read -r st h top stops tr <<<"$(sheet_state)"
  local target; target=$(cut -d, -f$((want + 1)) <<<"$stops")
  [ "$st" = "$want" ] && [ $((h - target)) -le 8 ] && [ $((target - h)) -le 8 ] && [ "$tr" = - ] \
    || { "${AB[@]}" screenshot "$OUT/$name-pannello-errore.png" >/dev/null || true
         fail "$name: dopo il trascinamento tappa $st (attesa $want), altezza $h px (attesa $target ± 8), transform $tr"; }
  echo "$h"
}
sheet_phone() {
  local name="$1"
  # legenda chiusa (i controlli dei filtri l'hanno aperta), come all'avvio su telefono
  js "map.setView([45.4312, 12.3355], 9, { animate: false }), document.getElementById('legend').open = false, true" >/dev/null
  "${AB[@]}" wait 300 >/dev/null   # fine della transizione del pannello dopo l'ultima scheda chiusa
  "${AB[@]}" wait --fn "markers.has(247123450) && /in quest'area/.test(document.getElementById('sheet-count').textContent)" >/dev/null \
    || fail "$name: pannello: nessun conteggio («$(js "document.getElementById('sheet-count').textContent")»)"
  local st h top stops tr
  read -r st h top stops tr <<<"$(sheet_state)"
  [ "$st" = 0 ] && [ "$h" -ge 70 ] && [ "$h" -le 74 ] || fail "$name: pannello all'avvio tappa $st, alto $h px (atteso chiuso, 72)"
  local hx hy hh
  read -r hx hy hh <<<"$(handle_center)"
  [ "$hh" -ge 44 ] || fail "$name: maniglia alta $hh px, meno di 44"
  local attr
  attr=$(js "(() => { const a = document.querySelector('.leaflet-control-attribution'), r = a.getBoundingClientRect();
    const s = document.getElementById('sheet').getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.bottom <= s.top + 1 && a.contains(e) ? 'ok' : 'attribuzione ' + Math.round(r.top) + '-' + Math.round(r.bottom) + ', pannello da ' + Math.round(s.top) + ', sopra c\'è ' + (e?.id || e?.className || 'niente'); })()" | tr -d '"')
  [ "$attr" = ok ] || fail "$name: $attr"
  "${AB[@]}" screenshot "$OUT/$name-pannello-chiuso.png" >/dev/null
  ok "$name: pannello chiuso ($h px, maniglia $hh px) «$(js "document.getElementById('sheet-count').textContent" | tr -d '"')», attribuzione visibile sopra"

  # long task durante i trascinamenti (PerformanceObserver; dove non c'è, nessuna misura)
  js "(window.__long = [], (() => { try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); })
    .observe({ type: 'longtask', buffered: false }); return true; } catch { return false; } })())" >/dev/null
  local s0 s1 s2
  IFS=, read -r s0 s1 s2 <<<"$stops"
  local t0; t0=$(date +%s%N)
  drag_handle "-$((s1 - s0))"
  local hm; hm=$(expect_stop "$name" 1)
  [ "$(js "document.getElementById('sheet-handle').getAttribute('aria-expanded')")" = '"true"' ] || fail "$name: a metà aria-expanded non è true"
  [ "$(js "document.querySelectorAll('#list .row').length > 0")" = true ] || fail "$name: a metà nessuna riga nell'elenco"
  "${AB[@]}" screenshot "$OUT/$name-pannello-meta.png" >/dev/null
  ok "$name: trascinamento vero chiuso → metà: $hm px (tappa $s1), $(js "document.querySelectorAll('#list .row').length") righe"
  drag_handle "-$((s2 - s1))"
  local ha; ha=$(expect_stop "$name" 2)
  [ "$(js "getComputedStyle(document.getElementById('legend')).visibility")" = '"hidden"' ] || fail "$name: da aperto la legenda si vede ancora"
  "${AB[@]}" screenshot "$OUT/$name-pannello-aperto.png" >/dev/null
  ok "$name: trascinamento vero metà → aperto: $ha px (tappa $s2), legenda nascosta"
  drag_handle "$((s2 - s0))"
  local hc; hc=$(expect_stop "$name" 0)
  local t1; t1=$(date +%s%N)
  local long; long=$(js "window.__long.filter(d => d > 50).join(' ')" | tr -d '"')
  [ -z "$long" ] || fail "$name: long task oltre 50 ms durante i trascinamenti: $long ms"
  ok "$name: trascinamento vero aperto → chiuso: $hc px; nessun long task > 50 ms in $(( (t1 - t0) / 1000000 )) ms di trascinamenti (tutti: $(js "window.__long.join(' ') || 'nessuno'" | tr -d '"'))"
  # lancio veloce: 100 px verso l'alto dal chiuso (più vicina: chiuso) → metà; 80 px verso il basso da metà → chiuso
  fling_handle -100
  local hf; hf=$(expect_stop "$name" 1)
  fling_handle 80
  expect_stop "$name" 0 >/dev/null
  ok "$name: lancio vero di 100 px in 45 ms dal chiuso → metà ($hf px); lancio di 80 px verso il basso → chiuso"

  # tocco vero → metà; clic vero sulla riga di LAGUNA PRIMA → scheda a metà, zoom 11, nave fra header e scheda
  read -r hx hy hh <<<"$(handle_center)"
  click_at "$hx" "$hy"
  "${AB[@]}" wait 300 >/dev/null
  expect_stop "$name" 1 >/dev/null
  # il pannello sale con una transizione: click_el aspetta che sia fermo e controlla dove arriva il clic
  click_el "$name" "#list .row[data-mmsi=\"247123450\"]" 0 || fail "$name: riga di 247123450: $CLICK_WHY"
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none' && selected === 247123450
    && document.activeElement?.id === 'panel-head' && document.getElementById('sheet').inert" >/dev/null \
    || fail "$name: il clic sulla riga non apre la scheda di 247123450 con il focus sul titolo (#panel-head, gruppo 5 punto 80) e l'elenco inert (focus su $(js "document.activeElement?.id"))"
  "${AB[@]}" wait 700 >/dev/null   # spostamento animato della mappa
  local vis
  vis=$(js "(() => { const m = document.getElementById('map').getBoundingClientRect(), h = document.querySelector('header').getBoundingClientRect();
    const p = document.getElementById('panel').getBoundingClientRect(), pt = map.latLngToContainerPoint(markers.get(247123450).marker.getLatLng());
    const x = m.left + pt.x, y = m.top + pt.y, c = document.getElementById('close').getBoundingClientRect();
    const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2), out = [];
    if (!(y > h.bottom && y < p.top && x > 0 && x < m.right)) out.push('nave in ' + Math.round(x) + ',' + Math.round(y) + ' fuori da header ' + Math.round(h.bottom) + ' - scheda ' + Math.round(p.top));
    if (sheet.stop !== 1 || Math.abs(p.height - sheet.stops[1]) > 2) out.push('scheda alta ' + Math.round(p.height) + ' (tappa ' + sheet.stop + ')');
    if (map.getZoom() < 11) out.push('zoom ' + map.getZoom());
    if (c.width < 44 || c.height < 44) out.push('× ' + Math.round(c.width) + 'x' + Math.round(c.height));
    if (hit?.id !== 'close') out.push('sopra la × c\'è ' + (hit?.id || hit?.className || 'niente'));
    return out.length ? out.join('; ') : 'ok nave in ' + Math.round(x) + ',' + Math.round(y) + ' fra ' + Math.round(h.bottom) + ' e ' + Math.round(p.top) + ', zoom ' + map.getZoom(); })()" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-pannello-scheda.png" >/dev/null
  case "$vis" in ok*) ;; *) fail "$name: riga → scheda: $vis (screenshot in $OUT/)" ;; esac
  ok "$name: clic vero sulla riga → scheda a metà, ${vis#ok }, × 44 px libera"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "document.getElementById('panel').style.display === 'none' && sheet.stop === 1
    && document.activeElement?.dataset?.mmsi === '247123450'" >/dev/null \
    || fail "$name: Esc dalla scheda: tappa $(js "sheet.stop"), focus su $(js "document.activeElement?.dataset?.mmsi || document.activeElement?.id")"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "sheet.stop === 0 && document.activeElement?.id === 'sheet-handle'" >/dev/null \
    || fail "$name: secondo Esc: tappa $(js "sheet.stop"), focus su $(js "document.activeElement?.id")"
  ok "$name: Esc → elenco a metà con il focus sulla riga; Esc → pannello chiuso, focus sulla maniglia"
}
# Filtro di testo dell'elenco (punto 31): dopo sheet_phone o sheet_desktop (elenco chiuso). Apre l'elenco con un clic vero,
# clic vero nel campo (a 390 alto almeno 44 px), tasti veri «laguna»: solo righe con LAGUNA nel nome e il conteggio di
# tutte le navi in vista invariato; un testo che non corrisponde → riga «Nessuna nave in quest'area corrisponde a «…»»;
# svuotato (Ctrl+A, Backspace) tornano tutte le righe; il focus resta nel campo; poi l'elenco si richiude.
sheet_filter() {
  local name="$1" phone=0
  [ "$(js "matchMedia('(max-width: 640px)').matches")" = true ] && phone=1
  if [ "$phone" = 1 ]; then
    click_el "$name" "#sheet-handle" 44 || fail "$name: filtro: maniglia: $CLICK_WHY"
    "${AB[@]}" wait 300 >/dev/null
  else
    click_el "$name" "#listbtn" 0 || fail "$name: filtro: «Elenco»: $CLICK_WHY"
  fi
  "${AB[@]}" wait --fn "document.querySelectorAll('#list .row').length > 0 && !document.getElementById('sheet-body').hidden
    && document.getElementById('list-filter').getClientRects().length > 0" >/dev/null || fail "$name: filtro: l'elenco non ha righe o il campo non si vede"
  local total count_before
  total=$(js "document.querySelectorAll('#list .row').length")
  count_before=$(js "document.getElementById('sheet-count').textContent")
  click_el "$name" "#list-filter" 44 || fail "$name: filtro: campo: $CLICK_WHY"
  local fh; fh=$(js "Math.round(document.getElementById('list-filter').getBoundingClientRect().height)")
  [ "$phone" = 0 ] || [ "$fh" -ge 44 ] || fail "$name: il campo del filtro è alto $fh px, meno di 44"
  "${AB[@]}" keyboard type "laguna" >/dev/null
  "${AB[@]}" wait --fn "(r => r.length > 0 && r.every(b => /LAGUNA/i.test(b.textContent)))([...document.querySelectorAll('#list .row b')])" >/dev/null \
    || fail "$name: filtro «laguna»: righe $(js "[...document.querySelectorAll('#list .row b')].map(b => b.textContent).join('|')")"
  [ "$(js "document.getElementById('sheet-count').textContent")" = "$count_before" ] || fail "$name: filtro: il conteggio è cambiato"
  [ "$(js "document.activeElement?.id")" = '"list-filter"' ] || fail "$name: filtro: il focus ha lasciato il campo"
  local some; some=$(js "document.querySelectorAll('#list .row').length")
  "${AB[@]}" press Control+a >/dev/null
  "${AB[@]}" keyboard type "zzzz" >/dev/null
  "${AB[@]}" wait --fn "/corrisponde a «zzzz»/.test(document.querySelector('#list .empty')?.textContent || '')" >/dev/null \
    || fail "$name: filtro «zzzz»: nessuna riga «corrisponde» ($(js "document.getElementById('list').textContent"))"
  "${AB[@]}" screenshot "$OUT/$name-filtro.png" >/dev/null
  "${AB[@]}" press Control+a >/dev/null
  "${AB[@]}" press Backspace >/dev/null
  "${AB[@]}" wait --fn "document.querySelectorAll('#list .row').length === $total" >/dev/null \
    || fail "$name: filtro svuotato: $(js "document.querySelectorAll('#list .row').length") righe invece di $total"
  ok "$name: filtro con tasti veri: «laguna» $some di $total righe, «zzzz» nessuna con la riga che lo dice, svuotato $total righe; campo alto $fh px, focus nel campo, conteggio invariato"
  if [ "$phone" = 1 ]; then
    click_el "$name" "#sheet-handle" 44 || fail "$name: filtro: maniglia: $CLICK_WHY"
  else
    click_el "$name" "#listbtn" 0 || fail "$name: filtro: «Elenco»: $CLICK_WHY"
  fi
  "${AB[@]}" wait 350 >/dev/null
}
# Computer: clic vero su «Elenco» → elenco a destra (aria-pressed, nessun header sopra), clic vero su una riga di una nave
# che sta sotto l'elenco (spostata a destra di 460 px) → scheda sopra l'elenco e mappa spostata con la nave a sinistra
# della scheda; Esc → elenco con il focus sulla riga; Esc → elenco chiuso, focus su «Elenco»
sheet_desktop() {
  local name="$1"
  js "map.setView([45.4312, 12.3355], 9, { animate: false }), map.panBy([-460, 0], { animate: false }), true" >/dev/null
  "${AB[@]}" wait --fn "markers.has(247123450)" >/dev/null || fail "$name: 247123450 non è in mappa per l'elenco"
  local bx by _bh
  read -r bx by _bh <<<"$(js "(() => { const r = document.getElementById('listbtn').getBoundingClientRect();
    return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2) + ' 0'; })()" | tr -d '"')"
  click_at "$bx" "$by"
  # la riga della nave, non solo una riga qualsiasi: prima dei dati c'è la riga «Nessuna nave in quest'area»
  "${AB[@]}" wait --fn "document.body.classList.contains('list-open') && document.querySelector('#list .row[data-mmsi=\"247123450\"]')" >/dev/null \
    || fail "$name: il clic su «Elenco» non apre l'elenco"
  local cov
  cov=$(js "(() => { const s = document.getElementById('sheet').getBoundingClientRect(), h = document.querySelector('header').getBoundingClientRect(), out = [];
    if (document.getElementById('listbtn').getAttribute('aria-pressed') !== 'true') out.push('aria-pressed non true');
    if (h.right > s.left) out.push('header fino a ' + Math.round(h.right) + ', elenco da ' + Math.round(s.left));
    for (const y of [s.top + 8, s.top + 40]) { const e = document.elementFromPoint(s.left + s.width / 2, y); if (!document.getElementById('sheet').contains(e)) out.push('in ' + Math.round(y) + ' c\'è ' + (e?.id || e?.tagName)); }
    return out.length ? out.join('; ') : 'ok ' + Math.round(s.left) + '-' + Math.round(s.right) + ' px, ' + document.querySelectorAll('#list .row').length + ' righe'; })()" | tr -d '"')
  case "$cov" in ok*) ;; *) "${AB[@]}" screenshot "$OUT/$name-elenco-errore.png" >/dev/null || true; fail "$name: elenco: $cov" ;; esac
  "${AB[@]}" screenshot "$OUT/$name-elenco.png" >/dev/null
  ok "$name: clic vero su «Elenco» → elenco a destra ${cov#ok }, «$(js "document.getElementById('list-count').textContent" | tr -d '"')»"
  click_el "$name" "#list .row[data-mmsi=\"247123450\"]" 0 || fail "$name: riga di 247123450: $CLICK_WHY"
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none' && selected === 247123450
    && document.activeElement?.id === 'panel-head' && document.getElementById('sheet').inert" >/dev/null \
    || fail "$name: il clic sulla riga non apre la scheda con il focus sul titolo (#panel-head, gruppo 5 punto 80) e l'elenco inert"
  "${AB[@]}" wait 700 >/dev/null   # spostamento animato della mappa
  local side
  side=$(js "(() => { const m = document.getElementById('map').getBoundingClientRect(), p = document.getElementById('panel').getBoundingClientRect();
    const pt = map.latLngToContainerPoint(markers.get(247123450).marker.getLatLng()), x = m.left + pt.x;
    return x > 0 && x < p.left ? 'ok nave in x ' + Math.round(x) + ', scheda da ' + Math.round(p.left) : 'nave in x ' + Math.round(x) + ' sotto la scheda da ' + Math.round(p.left); })()" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-elenco-scheda.png" >/dev/null
  case "$side" in ok*) ;; *) fail "$name: riga → scheda: $side" ;; esac
  ok "$name: riga di una nave sotto l'elenco → scheda e mappa spostata: ${side#ok }"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "document.getElementById('panel').style.display === 'none' && document.body.classList.contains('list-open')
    && document.activeElement?.dataset?.mmsi === '247123450'" >/dev/null || fail "$name: Esc dalla scheda non torna all'elenco con il focus sulla riga"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "!document.body.classList.contains('list-open') && document.activeElement?.id === 'listbtn'
    && getComputedStyle(document.getElementById('sheet')).display === 'none'" >/dev/null || fail "$name: secondo Esc non chiude l'elenco"
  ok "$name: riga → scheda sopra l'elenco; Esc → elenco (focus sulla riga); Esc → chiuso (focus su «Elenco»)"
}

# --- scia della nave scelta (lotto A, media-3, punti 20, 65) -----------------
# Aprendo LAGUNA PRIMA una sola richiesta /api/track (contata avvolgendo window.fetch da qui), nessuna nei due giri dopo.
trail_check() {
  local name="$1"
  js "(() => { if (!window.__trailFetch) { const f = window.fetch; window.__trailFetch = 0;
    window.fetch = function (i) { if (String(i && i.url || i).includes('/track?')) window.__trailFetch++; return f.apply(this, arguments); }; }
    window.__trailFetch = 0; if (document.getElementById('panel').style.display === 'block') closePanel(); return true; })()" >/dev/null
  js "(select(247123450), true)" >/dev/null
  "${AB[@]}" wait --fn "trail.state === 'done' || trail.state === 'none'" >/dev/null || fail "$name: la scia di LAGUNA PRIMA non arriva (stato $(js "trail.state"))"
  js "tick().then(() => tick()).then(() => true)" >/dev/null
  local n
  n=$(js "window.__trailFetch")
  [ "$n" = 1 ] || fail "$name: $n richieste /api/track aprendo la scheda e nei due giri dopo (attesa 1)"
  ok "$name: scia di LAGUNA PRIMA con una sola richiesta /api/track, nessuna nei 2 giri dopo · riga «Scia»: $(js "liveParts(247123450)['trail-info']" | tr -d '"')"
  js "(closePanel(), true)" >/dev/null
}

# --- link condivisibili e «Segui» (punti 25 e 24) ---------------------------
# Solo con il server locale. La pagina aperta da ?mmsi=247123450&segui=1#45.4312,12.3355,14 mostra la scheda di LAGUNA
# PRIMA a zoom 14 con «Segui» acceso e «Condividi» (≥ 44 px) e la × libera; spostata la mappa da script (panBy, non un
# trascinamento) la nave torna nella zona centrale dell'area libera entro 4 s e «Segui» resta acceso; un trascinamento
# vero della mappa spegne «Segui» (avviso, niente segui=1) e cambia location.hash; spostando la mappa l'indirizzo segue
# (#vista, ?mmsi= resta); ricaricando si torna alla stessa vista con la scheda; un clic vero su «Condividi» mostra «Link
# copiato» o il link da copiare. Screenshot con la scheda e i pulsanti.
LINK_SHIP=247123450
# Richieste /locations?bbox dopo uno spostamento fatto da «Segui» perché la nave scorre (non da uno spostamento
# dell'utente): a zoom 17 la nave (11,2 kn verso est) messa da script 6 px dentro il bordo destro della zona centrale ne
# esce da sola; nella finestra da poco prima dello spostamento di «Segui» a 1,2 s dopo il suo moveend devono partire
# tante richieste quante ne vuole la vista chiesta l'ultima volta (0 se la copre ancora, 1 se no: lastMoveFollow e
# viewCovered() letti al moveend). Un map.stop() prima dello spostamento ne farebbe una in più (il suo moveend).
# Un giro periodico (ogni 15 s) può capitare nella finestra: allora si ripete la misura, al più 3 volte.
follow_requests_check() {
  local name="$1" try res
  js "(() => { if (window.__frq) return true; window.__frq = { bbox: [], pans: [], ends: [] };
    const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes('/locations?bbox')) __frq.bbox.push(performance.now()); return f(u, o); };
    const pb = map.panBy; map.panBy = function (...a) { if (followPanning) __frq.pans.push(performance.now()); return pb.apply(this, a); };
    map.on('moveend', () => { if (lastMoveFollow) __frq.ends.push({ t: performance.now(), covered: viewCovered() }); });
    return true; })()" >/dev/null
  for try in 1 2 3; do
    # nave a zoom 17, 20 px dentro il bordo destro della zona centrale (a ~7 px/s ne esce in ~3 s), a metà altezza
    # dell'area libera: spostamenti dell'utente senza animazione, il loro giro parte dopo 300 ms, ben prima di «Segui»
    local n0; n0=$(js "__frq.pans.length")
    # con la sagoma (revisione del lotto A, 5) «Segui» guarda il centro dello scafo nell'area ristretta del raggio della
    # sagoma: stessi shipTarget e followArea della pagina
    js "(() => { map.setView(markers.get($LINK_SHIP).marker.getLatLng(), 17, { animate: false });
      const p = shipTarget($LINK_SHIP), a = followArea(p), w = a.right - a.left;
      const x = a.right - w / 4 - 20, y = (a.top + a.bottom) / 2;
      map.panBy([Math.round(p.x - x), Math.round(p.y - y)], { animate: false }); __frq.place = performance.now(); return true; })()" >/dev/null
    "${AB[@]}" wait --fn "__frq.pans.length > $n0 && !followPanning && __frq.ends.length && __frq.ends.at(-1).t > __frq.pans.at(-1)" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-segui-errore.png" >/dev/null || true
           fail "$name: «Segui»: la nave che scorre non ha fatto spostare la mappa (spostamenti $(js "followStats.pans"), nave $(js "$zone_js"))"; }
    "${AB[@]}" wait 1200 >/dev/null
    res=$(js "(() => { const t0 = __frq.pans.at(-1) - 50, end = __frq.ends.at(-1), got = __frq.bbox.filter(t => t >= t0 && t <= end.t + 1200).length;
      if (t0 - __frq.place < 900) return 'presto: spostamento ' + Math.round(t0 + 50 - __frq.place) + ' ms dopo la messa in posizione';
      return (got === (end.covered ? 0 : 1) ? 'ok ' : 'no ') + got + ' richieste /locations?bbox, attese ' + (end.covered ? 0 : 1)
        + (end.covered ? ' (vista chiesta che copre ancora la mappa)' : ' (vista non più coperta)') + ', giri risparmiati finora ' + followStats.skipped; })()" | tr -d '"')
    case "$res" in ok*) break ;; esac
    echo "· $name: «Segui»: misura $try: $res (forse un giro periodico), ripeto"
  done
  case "$res" in ok*) ;; *) fail "$name: «Segui»: dopo uno spostamento di «Segui» $res" ;; esac
  "${AB[@]}" screenshot "$OUT/$name-segui-scorre.png" >/dev/null
  ok "$name: «Segui» con la nave che scorre: spostamento della mappa e ${res#ok }"
  # torna alla vista del link (zoom 14) per i controlli dopo
  js "(map.setView(markers.get($LINK_SHIP).marker.getLatLng(), 14, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait 900 >/dev/null
}
link_check() {
  local name="$1"
  # prima una pagina vuota: dalla stessa pagina agent-browser farebbe una navigazione nello stesso documento (solo
  # hashchange), senza ricaricarla
  "${AB[@]}" open about:blank >/dev/null
  "${AB[@]}" open "${URL}?mmsi=$LINK_SHIP&segui=1#45.4312,12.3355,14" >/dev/null || fail "$name: link: la pagina non si apre"
  "${AB[@]}" wait --fn "typeof selected !== 'undefined' && selected === $LINK_SHIP && markers.has($LINK_SHIP)
    && getComputedStyle(document.getElementById('panel')).display !== 'none' && map.getZoom() === 14
    && document.getElementById('follow').getAttribute('aria-pressed') === 'true'" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-link-errore.png" >/dev/null || true
         fail "$name: link: scheda di $LINK_SHIP non aperta a zoom 14 (zoom $(js "map.getZoom()"), selezionata $(js "selected"), in mappa $(js "markers.has($LINK_SHIP)"), indirizzo $(js "location.href"), scheda $(js "document.getElementById('panel').style.display"), avviso $(js "document.getElementById('toast').textContent"))"; }
  "${AB[@]}" wait 900 >/dev/null   # spostamento della scheda (keepVisible) finito
  local btns
  btns=$(js "(() => { const out = [], c = document.getElementById('close').getBoundingClientRect();
    for (const id of ['follow', 'share']) { const r = document.getElementById(id).getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (r.height < 44 || r.width < 44) out.push(id + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      if (e?.closest('button')?.id !== id) out.push('sopra ' + id + ' c\'è ' + (e?.id || e?.tagName));
      if (r.right > c.left && r.top < c.bottom && r.bottom > c.top) out.push(id + ' sotto la ×'); }
    const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    if (hit?.id !== 'close') out.push('sopra la × c\'è ' + (hit?.id || hit?.tagName));
    return out.length ? out.join('; ') : 'ok'; })()" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-link-scheda.png" >/dev/null
  [ "$btns" = ok ] || fail "$name: link: $btns"
  ok "$name: ?mmsi=$LINK_SHIP&segui=1#45.4312,12.3355,14 → scheda di $(js "document.querySelector('#panel-head h2')?.textContent" | tr -d '"') a zoom 14, «Segui» acceso, «Segui» e «Condividi» ≥ 44 px, × libera"
  # posizione della nave sullo schermo rispetto all'area libera (freeArea): 'ok' se nella zona centrale (25 % per lato)
  local zone_js="(() => { const p = shipTarget($LINK_SHIP), a = followArea(p);
    const l = a.left, r = a.right, t = a.top, b = a.bottom, w = r - l, h = b - t;
    const inside = p.x >= l + w / 4 && p.x <= r - w / 4 && p.y >= t + h / 4 && p.y <= b - h / 4;
    return (inside ? 'ok ' : 'fuori ') + Math.round(p.x) + ',' + Math.round(p.y) + ' in ' + Math.round(l) + '-' + Math.round(r) + ' × ' + Math.round(t) + '-' + Math.round(b); })()"
  local zone; zone=$(js "$zone_js" | tr -d '"')
  case "$zone" in ok*) ;; *) "${AB[@]}" screenshot "$OUT/$name-segui-errore.png" >/dev/null || true; fail "$name: «Segui»: nave $zone" ;; esac
  # posizione letta nella stessa chiamata dello spostamento: «Segui» la riporta già alla scelta dopo il moveend
  local before; before=$(js "(window.__segui0 = performance.now(), window.__seguiMs = null,
    map.panBy([Math.round(freeArea().size.x / 3), 0], { animate: false }), $zone_js)" | tr -d '"')
  case "$before" in fuori*) ;; *) fail "$name: «Segui»: dopo panBy la nave dovrebbe essere fuori dalla zona: $before" ;; esac
  # tempo misurato nella pagina alla prima lettura buona (la nave nella zona dopo la fine dello spostamento)
  "${AB[@]}" wait --fn "!followPanning && $zone_js.startsWith('ok') && document.getElementById('follow').getAttribute('aria-pressed') === 'true'
    && (window.__seguiMs ??= Math.round(performance.now() - window.__segui0), true)" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-segui-errore.png" >/dev/null || true; fail "$name: «Segui»: la nave non torna al centro ($(js "$zone_js"))"; }
  local ms; ms=$(js "window.__seguiMs")
  [ "$ms" -le 4000 ] || fail "$name: «Segui»: la nave torna al centro in $ms ms, oltre 4 s"
  ok "$name: «Segui»: mappa spostata da script, nave $before → $(js "$zone_js" | tr -d '"') in $ms ms, «Segui» acceso"
  "${AB[@]}" wait 900 >/dev/null   # fine dello spostamento di «Segui» e dell'indirizzo
  follow_requests_check "$name"
  # legenda chiusa: il punto del trascinamento (a sinistra, a un terzo dell'area libera) non deve cadere sulla legenda,
  # che i controlli di prima (filtri, preferite, nastro) possono aver lasciato aperta
  js "(document.getElementById('legend').open = false, true)" >/dev/null
  local hash0; hash0=$(js "location.hash" | tr -d '"')
  local dx dy
  read -r dx dy <<<"$(js "(() => { const m = document.getElementById('map').getBoundingClientRect(), { size, top, bottom, right } = freeArea();
    return Math.round(m.left + (size.x - right) / 5) + ' ' + Math.round(m.top + top + (size.y - bottom - top) / 3); })()" | tr -d '"')"
  "${AB[@]}" mouse move "$dx" "$dy" >/dev/null
  "${AB[@]}" mouse down >/dev/null
  "${AB[@]}" mouse move "$((dx + 120))" "$((dy + 40))" --steps 10 --duration 300 >/dev/null
  "${AB[@]}" mouse up >/dev/null
  "${AB[@]}" wait --fn "document.getElementById('follow').getAttribute('aria-pressed') === 'false'
    && /Segui disattivato/.test(document.getElementById('toast').textContent)
    && location.hash !== '$hash0' && location.search === '?mmsi=$LINK_SHIP'" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-segui-errore.png" >/dev/null || true
         fail "$name: «Segui»: il trascinamento vero non lo spegne (aria-pressed $(js "document.getElementById('follow').getAttribute('aria-pressed')"), indirizzo $(js "location.search + location.hash"), prima $hash0)"; }
  ok "$name: trascinamento vero della mappa → «Segui» spento con l'avviso, indirizzo da $hash0 a $(js "location.search + location.hash" | tr -d '"')"
  js "(document.getElementById('toast').style.display = 'none', true)" >/dev/null
  # vista nuova a zoom 13 con la nave al centro dell'area libera (come la lascia la pagina con la scheda aperta)
  local h0
  h0=$(js "(() => { map.setView(markers.get($LINK_SHIP).marker.getLatLng(), 13, { animate: false });
    const { size, top, bottom, right } = freeArea();
    map.panBy([Math.round(size.x / 2 - (size.x - right) / 2), Math.round(size.y / 2 - (top + size.y - bottom) / 2)], { animate: false });
    const c = map.getCenter(); return viewHash({ lat: c.lat, lon: c.lng, zoom: 13 }); })()" | tr -d '"')
  "${AB[@]}" wait --fn "location.hash === '$h0' && location.search === '?mmsi=$LINK_SHIP'" >/dev/null \
    || fail "$name: link: dopo lo spostamento l'indirizzo è $(js "location.search + location.hash"), atteso ?mmsi=$LINK_SHIP$h0"
  "${AB[@]}" reload >/dev/null || fail "$name: link: ricarica non riuscita"
  local lat0 lon0
  IFS=, read -r lat0 lon0 _ <<<"${h0#\#}"
  "${AB[@]}" wait --fn "typeof selected !== 'undefined' && selected === $LINK_SHIP && map.getZoom() === 13
    && Math.abs(map.getCenter().lat - $lat0) < 2e-4 && Math.abs(map.getCenter().lng - $lon0) < 2e-4
    && getComputedStyle(document.getElementById('panel')).display !== 'none'" >/dev/null \
    || fail "$name: link: ricaricando non torna la stessa vista $h0 con la scheda (zoom $(js "map.getZoom()"), centro $(js "map.getCenter()"))"
  "${AB[@]}" wait 900 >/dev/null   # eventuale spostamento della scheda dopo la ricarica
  [ "$(js "Math.abs(map.getCenter().lat - $lat0) < 2e-4 && Math.abs(map.getCenter().lng - $lon0) < 2e-4")" = true ] \
    || fail "$name: link: dopo la ricarica la mappa si è spostata da $h0 a $(js "map.getCenter()")"
  ok "$name: l'indirizzo segue la mappa ($(js "location.search + location.hash" | tr -d '"')) e ricaricando torna la stessa vista con la scheda"
  click_el "$name" "#share" 44 || fail "$name: «Condividi»: $CLICK_WHY"
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('toast')).display !== 'none'
    && (/Link copiato/.test(document.getElementById('toast').textContent) || !!document.getElementById('share-url'))" >/dev/null \
    || fail "$name: «Condividi»: nessun avviso («$(js "document.getElementById('toast').textContent")»)"
  local shown
  shown=$(js "document.getElementById('share-url') ? 'link da copiare: ' + document.getElementById('share-url').value : document.getElementById('toast').textContent" | tr -d '"')
  case "$shown" in *"mmsi=$LINK_SHIP$h0"|"Link copiato") ;; *) fail "$name: «Condividi»: $shown" ;; esac
  "${AB[@]}" screenshot "$OUT/$name-link-condividi.png" >/dev/null
  ok "$name: clic vero su «Condividi» → $shown"
  js "(document.getElementById('toast').style.display = 'none', true)" >/dev/null
}

# --- le mie navi e avvisi (lotto B, media-3, punti 26, 28, 48) --------------
# Solo con il server locale, dopo il pannello: scheda di LAGUNA PRIMA (247123450) → clic vero su «☆ Tra le mie navi» (≥ 44
# px a 390) → in localStorage['boatradar:preferite'] e aria-pressed; nome personale «Prova» scritto con tasti veri e clic vero
# sull'emoji ⛵ → titolo «⛵ Prova», distintivo ⛵ sul marker (screenshot $name-preferite.png); scheda «Le mie navi» con un
# clic vero: una riga (≥ 44 px a 390) e un clic vero sulla riga riapre la scheda; «Solo le mie navi» (clic vero su #f-fav
# nella legenda) → in mappa solo lei e nessuna /locations?bbox in 2 giri; «🔔 Avvisi» → dialog (screenshot
# $name-avvisi.png), «va oltre» 5 kn e «Salva» con clic veri → al giro dopo l'avviso «LAGUNA PRIMA va oltre 5 kn» nella
# pagina e una voce «Oggi» nello storico; Esc chiude il dialog senza chiudere la scheda. Alla fine localStorage pulito.
favs_check() {
  local name="$1" fav=247123450
  "${AB[@]}" press Escape >/dev/null; "${AB[@]}" press Escape >/dev/null
  js "(map.setView(markers.get($fav).marker.getLatLng(), 12, { animate: false }), select($fav), true)" >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none' && selected === $fav" >/dev/null \
    || fail "$name: preferite: la scheda di $fav non si apre"
  click_el "$name" "#fav" 44 || fail "$name: preferite: ☆ $CLICK_WHY"
  "${AB[@]}" wait --fn "document.getElementById('fav').getAttribute('aria-pressed') === 'true'
    && JSON.parse(localStorage.getItem('boatradar:preferite') || '{}').ships?.[0]?.mmsi === $fav" >/dev/null \
    || fail "$name: preferite: il clic su ☆ non salva la nave ($(js "localStorage.getItem('boatradar:preferite')"))"
  ok "$name: clic vero su «☆ Tra le mie navi» ($CLICK_WHY) → salvata, aria-pressed true"
  click_el "$name" "#fav-alias" 0 || fail "$name: preferite: campo del nome: $CLICK_WHY"
  "${AB[@]}" keyboard type "Prova" >/dev/null
  click_el "$name" "#fav-emoji input[value=\"⛵\"]" 44 || fail "$name: preferite: emoji ⛵: $CLICK_WHY"
  "${AB[@]}" wait --fn "document.querySelector('#panel-head h2')?.textContent === '⛵ Prova'
    && markers.get($fav).marker.options.badge === '⛵' && favs.get($fav)?.alias === 'Prova'" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-preferite-errore.png" >/dev/null || true
         fail "$name: preferite: titolo «$(js "document.querySelector('#panel-head h2')?.textContent")», distintivo $(js "markers.get($fav).marker.options.badge")"; }
  "${AB[@]}" screenshot "$OUT/$name-preferite.png" >/dev/null
  ok "$name: nome «Prova» con tasti veri ed emoji ⛵ con un clic vero ($CLICK_WHY) → titolo «⛵ Prova», distintivo ⛵ sul marker"
  # revisione del lotto B, 6: riaperta, la scheda di una preferita ha «Nome e simbolo» chiuso (☆, 🔔 e ✎ solo icone su
  # telefono, in una riga con «Segui» e «Condividi») e (come nel passo 2 bis) il
  # prossimo porto in vista senza scorrere, anche su telefono con la scheda a metà, misurato a scheda ferma
  "${AB[@]}" press Escape >/dev/null
  js "(select($fav), window.__panelStill = { top: null, same: 0 }, true)" >/dev/null
  "${AB[@]}" wait --fn "(() => { const p = document.getElementById('panel'), s = window.__panelStill;
    const top = Math.round(p.getBoundingClientRect().top * 10) / 10, busy = (p.getAnimations?.() || []).some(a => a.playState === 'running');
    s.same = !busy && top === s.top ? s.same + 1 : 0; s.top = top; return s.same >= 2
      && document.getElementById('content').textContent.includes('Viaggio (dichiarato dalla nave'); })()" >/dev/null \
    || fail "$name: preferite: la scheda riaperta non si ferma o non ha il gruppo «Viaggio»"
  local favcard
  favcard=$(js "(() => { const rows = [...document.querySelectorAll('#facts tr')], row = rows.find(r => r.cells[0]?.textContent === 'Prossimo porto');
    if (!document.getElementById('fav-edit').hidden) return '«Nome e simbolo» aperto';
    for (let e = document.getElementById('facts'); e; e = e.parentElement) if (e.scrollTop) return 'scheda già scorsa';
    const r = row.getBoundingClientRect(), pr = document.getElementById('panel').getBoundingClientRect();
    const hdr = document.querySelector('header')?.getBoundingClientRect().bottom || 0;
    if (r.top < Math.max(pr.top, hdr) || r.bottom > Math.min(pr.bottom, innerHeight)) return 'Prossimo porto fuori vista (riga ' + Math.round(r.top) + '-' + Math.round(r.bottom) + ')';
    return 'ok ' + row.cells[1].textContent; })()" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-preferita-scheda.png" >/dev/null
  case "$favcard" in ok*) ;; *) fail "$name: preferite: $favcard (screenshot $OUT/$name-preferita-scheda.png)" ;; esac
  ok "$name: scheda di una preferita riaperta: «Nome e simbolo» chiuso, prossimo porto ${favcard#ok } in vista senza scorrere"
  # scheda «Le mie navi» nell'elenco: telefono pannello a metà, computer «Elenco»
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display === 'none'" >/dev/null || fail "$name: preferite: Esc non chiude la scheda"
  if [ "$(js "matchMedia('(max-width: 640px)').matches")" = true ]; then js "(setStop(1), true)" >/dev/null
  else js "(setList(true), true)" >/dev/null; fi
  click_el "$name" "#tab-favs" 44 || fail "$name: preferite: scheda «Le mie navi»: $CLICK_WHY"
  "${AB[@]}" wait --fn "document.getElementById('tab-favs').getAttribute('aria-selected') === 'true' && !document.getElementById('sheet-favs').hidden
    && document.querySelectorAll('#fav-list .row').length === 1 && /Prova/.test(document.getElementById('fav-list').textContent)" >/dev/null \
    || fail "$name: preferite: «Le mie navi» senza la riga ($(js "document.getElementById('fav-list').textContent"))"
  click_el "$name" "#fav-list .row[data-fav=\"$fav\"]" 44 || fail "$name: preferite: riga: $CLICK_WHY"
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none' && selected === $fav" >/dev/null \
    || fail "$name: preferite: il clic sulla riga non apre la scheda"
  ok "$name: «Le mie navi» con un clic vero: una riga ($CLICK_WHY, «$(js "document.querySelector('#fav-list .row small').textContent" | tr -d '"')»), clic → scheda"
  # «Solo le mie navi» dalla legenda: solo lei in mappa, nessuna vista in 2 giri. Su telefono chiusa la scheda il pannello
  # torna a metà e setStop(0) lo fa scendere: la legenda (sopra il pannello, --sheet-h) si sposta a fine discesa, e
  # click_el aspetta che pannello e casella siano fermi e controlla dove arriva il clic
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display === 'none'" >/dev/null || fail "$name: preferite: Esc non chiude la scheda"
  if [ "$(js "matchMedia('(max-width: 640px)').matches")" = true ]; then js "(setStop(0), true)" >/dev/null; else js "(setList(false), true)" >/dev/null; fi
  js "(document.getElementById('legend').open = true, document.getElementById('filters').open = true, true)" >/dev/null
  click_el "$name" "#f-fav" 0 || fail "$name: preferite: «Solo le mie navi»: $CLICK_WHY"
  "${AB[@]}" wait --fn "favOnly === true && markers.size === 1 && markers.has($fav)" >/dev/null \
    || fail "$name: «Solo le mie navi»: clic arrivato sulla casella ma in mappa $(js "markers.size") navi (favOnly $(js "favOnly"), casella $(js "document.getElementById('f-fav').checked"), filtri «$(js "activeFilterKey()" | tr -d '"')»)"
  local views0 views1
  views0=$(js "performance.getEntriesByType('resource').filter(e => /\\/locations\\?bbox=/.test(e.name)).length")
  js "(window.__giri = false, tick().then(() => tick()).then(() => { window.__giri = true; }), true)" >/dev/null
  "${AB[@]}" wait --fn "window.__giri === true" >/dev/null || fail "$name: «Solo le mie navi»: i giri non finiscono"
  views1=$(js "performance.getEntriesByType('resource').filter(e => /\\/locations\\?bbox=/.test(e.name)).length")
  [ "$views0" = "$views1" ] || fail "$name: «Solo le mie navi»: $((views1 - views0)) richieste /locations?bbox in 2 giri"
  [ "$(js "markers.size === 1 && /solo le mie navi/.test(document.getElementById('status').textContent)")" = true ] \
    || fail "$name: «Solo le mie navi»: stato «$(js "document.getElementById('status').textContent")»"
  ok "$name: «Solo le mie navi» con un clic vero → in mappa solo $fav, nessuna /locations?bbox in 2 giri, «$(js "document.getElementById('status').textContent" | tr -d '"')»"
  click_el "$name" "#f-fav" 0 || fail "$name: preferite: «Solo le mie navi» (spegnere): $CLICK_WHY"
  "${AB[@]}" wait --fn "favOnly === false" >/dev/null \
    || fail "$name: «Solo le mie navi»: clic arrivato sulla casella ma non si spegne (casella $(js "document.getElementById('f-fav').checked"), filtri «$(js "activeFilterKey()" | tr -d '"')»)"
  [ "$(js "activeFilterKey()")" = '""' ] || fail "$name: dopo «Solo le mie navi» spento restano i filtri «$(js "activeFilterKey()" | tr -d '"')»"
  # legenda e «Filtri» di nuovo chiusi, come prima (anche su computer: con il nastro dei filtri l'header è più alto e
  # il trascinamento vero di «Segui», più avanti, cadrebbe sulla legenda aperta)
  js "(document.getElementById('filters').open = false, document.getElementById('legend').open = false, true)" >/dev/null
  # avviso «va oltre 5 kn» (LAGUNA PRIMA va a 11,2 kn) con clic veri nel dialog
  js "(select($fav), true)" >/dev/null
  click_el "$name" "#alerts-btn" 44 || fail "$name: avvisi: «🔔 Avvisi»: $CLICK_WHY"
  "${AB[@]}" wait --fn "document.getElementById('alerts-dialog').open && document.activeElement?.id === 'al-scope-ship'" >/dev/null \
    || fail "$name: avvisi: il dialog non si apre col focus su «Questa nave» (focus $(js "document.activeElement?.id"))"
  click_el "$name" "#al-t-speed" 0 || fail "$name: avvisi: «va oltre»: $CLICK_WHY"
  "${AB[@]}" select "#al-speed" 5 >/dev/null || fail "$name: avvisi: non riesco a scegliere 5 kn"
  "${AB[@]}" screenshot "$OUT/$name-avvisi.png" >/dev/null
  local inert
  inert=$(js "(() => { const b = document.getElementById('close').getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return hit?.id !== 'close'; })()")
  [ "$inert" = true ] || fail "$name: avvisi: il dialog non è modale (la × della scheda è raggiungibile?)"
  click_el "$name" "#al-save" 44 || fail "$name: avvisi: «Salva»: $CLICK_WHY"
  "${AB[@]}" wait --fn "!document.getElementById('alerts-dialog').open && JSON.parse(localStorage.getItem('boatradar:avvisi') || '{}').rules?.[0]?.speedKn === 5" >/dev/null \
    || fail "$name: avvisi: la regola non è salvata ($(js "localStorage.getItem('boatradar:avvisi')"), errore «$(js "document.getElementById('alerts-error').textContent")»)"
  js "(tick(), true)" >/dev/null
  "${AB[@]}" wait --fn "/Prova va oltre 5 kn \\(11,2 kn\\)/.test(document.getElementById('toast').textContent)
    && /^Oggi/.test(document.querySelector('#ah-list h3')?.textContent || '')
    && JSON.parse(localStorage.getItem('boatradar:storico-avvisi') || '{}').events?.[0]?.type === 'speed'" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-avvisi-errore.png" >/dev/null || true
         fail "$name: avvisi: niente avviso al giro dopo (avviso «$(js "document.getElementById('toast').textContent")», storico $(js "localStorage.getItem('boatradar:storico-avvisi')"))"; }
  ok "$name: «🔔 Avvisi» → «va oltre 5 kn» e «Salva» con clic veri → «$(js "document.getElementById('toast').textContent" | tr -d '"')», voce «Oggi» nello storico"
  # Esc con il dialog aperto: si chiude lui, la scheda resta
  click_el "$name" "#alerts-btn" 44 || fail "$name: avvisi: «🔔 Avvisi» (di nuovo): $CLICK_WHY"
  "${AB[@]}" wait --fn "document.getElementById('alerts-dialog').open" >/dev/null || fail "$name: avvisi: il dialog non si riapre"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "!document.getElementById('alerts-dialog').open && getComputedStyle(document.getElementById('panel')).display !== 'none'
    && document.activeElement?.id === 'alerts-btn'" >/dev/null \
    || fail "$name: avvisi: Esc (dialog $(js "document.getElementById('alerts-dialog').open"), scheda $(js "document.getElementById('panel').style.display"), focus $(js "document.activeElement?.id"))"
  ok "$name: Esc chiude il dialog senza chiudere la scheda, focus su «🔔 Avvisi»"
  "${AB[@]}" press Escape >/dev/null
  js "(['boatradar:preferite', 'boatradar:avvisi', 'boatradar:storico-avvisi', 'boatradar:filtri'].forEach(k => localStorage.removeItem(k)), true)" >/dev/null
}

# --- zone (lotto B, media-4, punto 47) ------------------------------------
# Solo con il server locale, dopo favs_check. LAGUNA PRIMA (247123450) va verso est a 11,2 kn e smoke-server la sposta a ogni
# ripetizione (20 s, ~115 m): la zona sta fra 200 e 600 m davanti a lei (larga 400 m: almeno un report dentro), così la
# regola nasce con la nave fuori e l'entrata arriva in ~35-60 s. Punti messi sotto il mirino (zone_aim sposta la mappa da
# script, poi clic vero su «Aggiungi punto al centro»); a 1280 il quarto con un clic vero sulla mappa.
# zone_aim E N: mappa a zoom 15 con il punto E metri a est e N a nord della posizione iniziale della nave sotto il mirino
zone_aim() {
  js "(() => { const b = window.__zoneBase, lat = b.lat + $2 / 111195, lon = b.lng + $1 / (111195 * Math.cos(b.lat * Math.PI / 180));
    map.setView([lat, lon], 15, { animate: false }); const p = zoneCrossPoint(), c = map.getSize();
    map.panBy([c.x / 2 - p.x, c.y / 2 - p.y], { animate: false }); syncZoneBar(); window.__zoneAim = { lat, lng: lon }; return true; })()" >/dev/null
}
zones_check() {
  local name="$1" fav=247123450 phone n
  phone=$(js "matchMedia('(max-width: 640px)').matches")
  "${AB[@]}" press Escape >/dev/null; "${AB[@]}" press Escape >/dev/null
  js "(['boatradar:zone', 'boatradar:zone-mostra', 'boatradar:avvisi', 'boatradar:preferite', 'boatradar:storico-avvisi'].forEach(k => localStorage.removeItem(k)), true)" >/dev/null
  # favs_check pulisce localStorage ma la pagina ricorda ancora la preferita e le regole: si riparte da zero anche in memoria
  "${AB[@]}" wait --fn "!roundBusy && markers.has($fav)" >/dev/null || fail "$name: zone: $fav non è in mappa"
  js "(favList = [], favsChanged($fav), alertRules = [], document.getElementById('toast').style.display = 'none',
    map.setView(markers.get($fav).marker.getLatLng(), 15, { animate: false }), true)" >/dev/null
  if [ "$phone" = true ]; then js "(setStop(1), true)" >/dev/null; else js "(setList(true), true)" >/dev/null; fi
  click_el "$name" "#tab-zones" 44 || fail "$name: zone: scheda «Zone»: $CLICK_WHY"
  "${AB[@]}" wait --fn "document.getElementById('tab-zones').getAttribute('aria-selected') === 'true' && !document.getElementById('sheet-zones').hidden" >/dev/null \
    || fail "$name: zone: la scheda «Zone» non si apre"
  click_el "$name" "#zone-new" 44 || fail "$name: zone: «Nuova zona»: $CLICK_WHY"
  "${AB[@]}" wait --fn "zoneDrawing() && !document.getElementById('zone-bar').hidden && document.activeElement?.id === 'zone-k-poly'
    && getComputedStyle(document.getElementById('zone-cross')).display !== 'none'" >/dev/null \
    || fail "$name: zone: «Nuova zona» non apre la barra col focus su «Poligono» (focus $(js "document.activeElement?.id"))"
  local small
  small=$(js "(() => { if (!matchMedia('(max-width: 640px)').matches) return 'ok';
    const bad = [...document.querySelectorAll('#zone-bar button, #zone-bar input, #zone-bar select')].filter(e => e.getClientRects().length)
      .map(e => [e.id, e.getBoundingClientRect()]).filter(([, r]) => r.height < 44 || r.width < 44);
    return bad.length ? bad.map(([id, r]) => id + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)).join(', ') : 'ok'; })()" | tr -d '"')
  [ "$small" = ok ] || fail "$name: zone: bersagli sotto 44 px nella barra: $small"
  ok "$name: scheda «Zone» e «Nuova zona» con clic veri → barra di disegno (pulsanti ≥ 44 px a 390), mirino, focus su «Poligono»"
  "${AB[@]}" wait 400 >/dev/null   # telefono: il pannello scende a chiuso (220 ms) e la barra con lui
  # in CI una volta la nave mancava per un momento (giro dello zoom 15 in corso): si aspetta che ci sia
  "${AB[@]}" wait --fn "!roundBusy && markers.has($fav)" >/dev/null || { "${AB[@]}" screenshot "$OUT/$name-zone-errore.png" >/dev/null || true
    fail "$name: zone: $fav non è in mappa ($(js "JSON.stringify({ n: markers.size, favOnly, f: activeFilterKey(), z: map.getZoom(),
      c: map.getCenter(), asked: lastAsked, live: live.state, seq: roundSeq, loaded: loadedSeq, st: document.getElementById('status').textContent,
      w: worldView && { q: worldView.query, s: worldView.sampled, has: !!worldView.store?.get?.($fav) } })"))"; }
  js "(window.__zoneBase = markers.get($fav).marker.getLatLng(), true)" >/dev/null
  # telefono: triangolo; computer: rettangolo (il quarto vertice con un clic vero sulla mappa)
  local pts
  if [ "$phone" = true ]; then pts="200,250 600,0 200,-250"; else pts="200,250 600,250 600,-250"; fi
  n=0
  for pt in $pts; do
    n=$((n + 1))
    zone_aim "${pt%,*}" "${pt#*,}"
    "${AB[@]}" wait 150 >/dev/null
    click_el "$name" "#zone-add" 44 || fail "$name: zone: «Aggiungi punto al centro»: $CLICK_WHY"
    "${AB[@]}" wait --fn "zoneDraw.pts.length === $n" >/dev/null || fail "$name: zone: il punto $n non si aggiunge ($(js "zoneDraw.pts.length") punti)"
    local off
    off=$(js "Math.round(map.distance(window.__zoneAim, [zoneDraw.pts[$((n - 1))][1], zoneDraw.pts[$((n - 1))][0]]))")
    [ "$off" -le 5 ] || fail "$name: zone: punto $n a $off m dal mirino"
  done
  if [ "$phone" != true ]; then
    js "(() => { const b = window.__zoneBase, k = 111195 * Math.cos(b.lat * Math.PI / 180);
      map.setView([b.lat, b.lng + 400 / k], 15, { animate: false }); return true; })()" >/dev/null
    "${AB[@]}" wait 200 >/dev/null
    local geo x y
    geo=$(js "(() => { const b = window.__zoneBase, k = 111195 * Math.cos(b.lat * Math.PI / 180), ll = [b.lat - 250 / 111195, b.lng + 200 / k];
      const p = map.latLngToContainerPoint(ll), m = document.getElementById('map').getBoundingClientRect(), x = m.left + p.x, y = m.top + p.y;
      const hit = document.elementFromPoint(x, y); window.__zoneAim = { lat: ll[0], lng: ll[1] };
      return document.getElementById('map').contains(hit) ? 'ok ' + Math.round(x) + ' ' + Math.round(y) : 'sopra il punto c\\'è ' + (hit?.id || hit?.className); })()" | tr -d '"')
    case "$geo" in ok*) ;; *) fail "$name: zone: quarto punto: $geo" ;; esac
    read -r x y <<<"${geo#ok }"
    click_at "$x" "$y"
    "${AB[@]}" wait --fn "zoneDraw.pts.length === 4" >/dev/null || fail "$name: zone: il clic vero sulla mappa non aggiunge il quarto punto"
    [ "$(js "selected == null && getComputedStyle(document.getElementById('panel')).display === 'none'")" = true ] \
      || fail "$name: zone: il clic sulla mappa durante il disegno ha aperto una scheda"
    ok "$name: zone: quarto punto con un clic vero sulla mappa ($x, $y), nessuna scheda aperta"
  fi
  ok "$name: zone: $n punti sotto il mirino con clic veri su «Aggiungi punto al centro» (a meno di 5 m dal punto voluto)"
  click_el "$name" "#zone-name" 44 || fail "$name: zone: campo del nome: $CLICK_WHY"
  "${AB[@]}" keyboard type "Laguna" >/dev/null
  click_el "$name" "#zone-save" 44 || fail "$name: zone: «Salva»: $CLICK_WHY"
  "${AB[@]}" wait --fn "!zoneDrawing() && zones.list.length === 1 && zones.list[0].name === 'Laguna'
    && JSON.parse(localStorage.getItem('boatradar:zone') || '{}').zones?.length === 1
    && document.querySelector('#zone-list [data-zdel]') && zones.layer?.getLayers().length === 1" >/dev/null \
    || fail "$name: zone: «Salva» non salva la zona (errore «$(js "document.getElementById('zone-error').textContent")»)"
  local zp
  zp=$(js "(() => { const z = +getComputedStyle(map.getPane('zones')).zIndex, o = +getComputedStyle(map.getPane('overlayPane')).zIndex;
    return z === 320 && z < o && getComputedStyle(map.getPane('zones')).pointerEvents === 'none' ? 'ok' : 'zones ' + z + ', navi ' + o; })()" | tr -d '"')
  [ "$zp" = ok ] || fail "$name: zone: pane $zp"
  "${AB[@]}" wait 400 >/dev/null   # telefono: dopo «Salva» il pannello torna a metà (220 ms)
  local zid
  zid=$(js "zones.list[0].id" | tr -d '"')
  click_el "$name" "#zone-list [data-zview=\"$zid\"]" 44 || fail "$name: zone: «Vedi»: $CLICK_WHY"
  "${AB[@]}" wait 800 >/dev/null
  local seen
  seen=$(js "(() => { const b = zoneLatLngBounds(zones.list[0]), fa = freeArea(), m = document.getElementById('map').getBoundingClientRect();
    const p = [map.latLngToContainerPoint(b[0]), map.latLngToContainerPoint(b[1])], c = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
    // il centro nell'area libera (l'avviso sotto l'header può comparire dopo, al giro che segue lo spostamento) e la zona
    // dentro la mappa a destra dell'elenco
    const ok = c.y >= fa.top && c.y <= fa.size.y - fa.bottom && c.x >= 0 && c.x <= fa.size.x - fa.right
      && p.every(q => q.x >= -1 && q.x <= fa.size.x - fa.right + 1 && q.y >= -1 && q.y <= fa.size.y - fa.bottom + 1);
    return ok ? 'ok' : 'zona fuori dall\'area libera: ' + JSON.stringify(p) + ' ' + JSON.stringify(fa); })()" | tr -d '"')
  [ "$seen" = ok ] || fail "$name: zone: «Vedi»: $seen"
  "${AB[@]}" screenshot "$OUT/$name-zone.png" >/dev/null
  ok "$name: nome «Laguna» con tasti veri e «Salva» → riga nell'elenco e poligono nel pane «zones» (320, sotto le navi); «Vedi» con un clic vero → zona nell'area libera"
  # ☆ su LAGUNA PRIMA e avviso «entra» in «Laguna» con clic veri; la nave deve essere ancora fuori
  js "(select($fav), true)" >/dev/null
  click_el "$name" "#fav" 44 || fail "$name: zone: ☆ $CLICK_WHY"
  "${AB[@]}" wait --fn "favs.has($fav)" >/dev/null || fail "$name: zone: ☆ non salva la nave"
  click_el "$name" "#alerts-btn" 44 || fail "$name: zone: «🔔 Avvisi»: $CLICK_WHY"
  "${AB[@]}" wait --fn "document.getElementById('alerts-dialog').open" >/dev/null || fail "$name: zone: il dialog non si apre"
  "${AB[@]}" select "#al-zone" "$zid" >/dev/null || fail "$name: zone: non riesco a scegliere la zona"
  "${AB[@]}" wait --fn "!document.getElementById('al-t-enter').disabled" >/dev/null || fail "$name: zone: «entra» resta disattivata"
  click_el "$name" "#al-t-enter" 0 || fail "$name: zone: «entra nella zona»: $CLICK_WHY"
  click_el "$name" "#al-save" 44 || fail "$name: zone: «Salva» del dialog: $CLICK_WHY"
  "${AB[@]}" wait --fn "!document.getElementById('alerts-dialog').open && alertRules.some(r => r.zone === '$zid' && r.types.includes('enter'))" >/dev/null \
    || fail "$name: zone: regola non salvata (errore «$(js "document.getElementById('alerts-error').textContent")»)"
  [ "$(js "(() => { const m = markers.get($fav).props; return !AisLogic.pointInZone(m.lat ?? markers.get($fav).marker.getLatLng().lat, m.lon ?? markers.get($fav).marker.getLatLng().lng, zones.list[0]); })()")" = true ] \
    || fail "$name: zone: LAGUNA PRIMA è già dentro la zona quando nasce la regola (troppo lento?)"
  local t entered=false
  for t in $(seq 1 30); do
    js "(tick(), true)" >/dev/null
    sleep 3
    if [ "$(js "/LAGUNA PRIMA è entrata in «Laguna»/.test(document.getElementById('toast').textContent)
      && /^Oggi/.test(document.querySelector('#ah-list h3')?.textContent || '')
      && JSON.parse(localStorage.getItem('boatradar:storico-avvisi') || '{}').events?.some(e => e.type === 'enter' && e.zone === 'Laguna')")" = true ]; then
      entered=true; break
    fi
  done
  [ "$entered" = true ] || { "${AB[@]}" screenshot "$OUT/$name-zone-errore.png" >/dev/null || true
    fail "$name: zone: nessun avviso di entrata in 90 s (avviso «$(js "document.getElementById('toast').textContent")», storico $(js "localStorage.getItem('boatradar:storico-avvisi')"))"; }
  ok "$name: ☆ e «entra» in «Laguna» con clic veri → dopo $((t * 3)) s «$(js "document.getElementById('toast').textContent" | tr -d '"')», voce «Oggi» nello storico"
  # «Nuova zona» ed Esc: nessuna zona in più, focus su «Nuova zona»
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display === 'none'" >/dev/null || fail "$name: zone: Esc non chiude la scheda"
  if [ "$phone" = true ]; then js "(setStop(1), true)" >/dev/null; else js "(setList(true), true)" >/dev/null; fi
  js "(setSheetTab('zones'), document.getElementById('toast').style.display = 'none', true)" >/dev/null
  click_el "$name" "#zone-new" 44 || fail "$name: zone: «Nuova zona» (di nuovo): $CLICK_WHY"
  "${AB[@]}" wait --fn "zoneDrawing()" >/dev/null || fail "$name: zone: il disegno non parte"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "!zoneDrawing() && zones.list.length === 1 && document.activeElement?.id === 'zone-new' && document.getElementById('zone-bar').hidden" >/dev/null \
    || fail "$name: zone: Esc (disegno $(js "zoneDrawing()"), zone $(js "zones.list.length"), focus $(js "document.activeElement?.id"))"
  ok "$name: «Nuova zona» ed Esc → nessuna zona in più, focus su «Nuova zona»"
  if [ "$phone" != true ]; then
    # revisione 5 (lotto B, media-4): a 1024 px con l'elenco aperto (340 px a destra, sopra la barra) la barra di disegno sta
    # a sinistra dell'elenco: clic vero su «Salva» senza punti → l'errore «Servono almeno 3 punti.»
    "${AB[@]}" set viewport 1024 768 >/dev/null
    "${AB[@]}" wait 300 >/dev/null
    click_el "$name" "#zone-new" 0 || fail "$name: zone: 1024 px: «Nuova zona»: $CLICK_WHY"
    "${AB[@]}" wait --fn "zoneDrawing()" >/dev/null || fail "$name: zone: 1024 px: il disegno non parte"
    click_el "$name" "#zone-save" 0 || fail "$name: zone: 1024 px con l'elenco aperto: «Salva»: $CLICK_WHY"
    "${AB[@]}" wait --fn "/almeno 3 punti/.test(document.getElementById('zone-error').textContent)" >/dev/null \
      || fail "$name: zone: 1024 px: il clic vero su «Salva» non arriva (errore «$(js "document.getElementById('zone-error').textContent")»)"
    "${AB[@]}" screenshot "$OUT/$name-zone-1024.png" >/dev/null
    "${AB[@]}" press Escape >/dev/null
    "${AB[@]}" wait --fn "!zoneDrawing() && zones.list.length === 1" >/dev/null || fail "$name: zone: 1024 px: Esc non annulla il disegno"
    "${AB[@]}" set viewport 1280 800 >/dev/null
    "${AB[@]}" wait 300 >/dev/null
    ok "$name: zone: a 1024 px con l'elenco aperto «Salva» della barra non è coperto (clic vero → «Servono almeno 3 punti.»)"
  fi
  click_el "$name" "#zone-list [data-zdel=\"$zid\"]" 44 || fail "$name: zone: «Elimina»: $CLICK_WHY"
  "${AB[@]}" wait --fn "zones.list.length === 0 && !alertRules.some(r => r.zone) && !localStorage.getItem('boatradar:zone')" >/dev/null \
    || fail "$name: zone: «Elimina» non toglie zona e regola"
  ok "$name: «Elimina» con un clic vero → zona e regola tolte"
  js "(document.getElementById('toast').style.display = 'none', setSheetTab('area'), ['boatradar:zone', 'boatradar:zone-mostra', 'boatradar:avvisi', 'boatradar:preferite', 'boatradar:storico-avvisi'].forEach(k => localStorage.removeItem(k)), favList = [], favsChanged($fav), alertRules = [], true)" >/dev/null
  if [ "$phone" = true ]; then js "(setStop(0), true)" >/dev/null; else js "(setList(false), true)" >/dev/null; fi
}

# --- mappa e uso (gruppo 5, lotto B, punti 81, 59, 39, 79, 80, 78) -----------------------------------------------------------
# Solo con il server locale (LAGUNA PRIMA della fixture), a 1280 e 390, dopo zones_check. Ognuna pulisce localStorage e
# lo stato in memoria che ha toccato. La vibrazione (punto 82) non si prova: agent-browser non la registra.
b5_reset() {
  "${AB[@]}" press Escape >/dev/null; "${AB[@]}" press Escape >/dev/null
  js "(document.getElementById('toast').style.display = 'none', document.getElementById('panel').style.display === 'block' && closePanel(), true)" >/dev/null
}
b5_legend() {   # legenda aperta (su telefono parte chiusa) e il riquadro $1 aperto
  js "(document.getElementById('legend').open = true, document.getElementById('$1').open = true, true)" >/dev/null
  "${AB[@]}" wait 200 >/dev/null
}
# Punto 81: ☆ su LAGUNA PRIMA → «Salvata in Le mie navi.» [Apri]; ★ → «Tolta da Le mie navi.» [Annulla] (≥ 44 px a 390),
# clic vero → di nuovo tra le mie navi
undo_check() {
  local name="$1" fav=247123450
  b5_reset
  js "(localStorage.removeItem('boatradar:preferite'), favList = [], favsChanged($fav), select($fav), true)" >/dev/null
  click_el "$name" "#fav" 44 || fail "$name: annulla: ☆ $CLICK_WHY"
  "${AB[@]}" wait --fn "favs.has($fav) && /Salvata in Le mie navi/.test(document.getElementById('toast').textContent) && !!document.getElementById('fav-open')" >/dev/null \
    || fail "$name: annulla: ☆ non dice «Salvata in Le mie navi.» con «Apri»"
  click_el "$name" "#fav" 44 || fail "$name: annulla: ★ $CLICK_WHY"
  "${AB[@]}" wait --fn "!favs.has($fav) && /Tolta da Le mie navi/.test(document.getElementById('toast').textContent)" >/dev/null \
    || fail "$name: annulla: ★ non toglie subito la nave con l'avviso «Tolta da Le mie navi.»"
  click_el "$name" "#fav-undo" 44 || fail "$name: annulla: «Annulla» $CLICK_WHY"
  "${AB[@]}" wait --fn "favs.has($fav) && JSON.parse(localStorage.getItem('boatradar:preferite') || '{}').ships?.length === 1
    && getComputedStyle(document.getElementById('toast')).display === 'none'" >/dev/null \
    || fail "$name: annulla: «Annulla» non rimette la nave tra le mie navi"
  ok "$name: ☆ → «Salvata in Le mie navi.» [Apri]; ★ → «Tolta da Le mie navi.» e un clic vero su «Annulla» ($CLICK_WHY) la rimette"
  js "(localStorage.removeItem('boatradar:preferite'), favList = [], favsChanged($fav), true)" >/dev/null
  b5_reset
}
# Punto 59: clic veri su «km/h» e «gradi e primi» → scheda con la velocità in km/h e la riga «Coordinate» in gradi e primi
units_check() {
  local name="$1" fav=247123450 got
  b5_reset
  js "(document.getElementById('legend').open = true, document.getElementById('units-box').open = false, true)" >/dev/null
  "${AB[@]}" wait 200 >/dev/null
  # revisione 13: il titolo «Unità di misura» si apre con un clic vero ed è ≥ 44 px a 390
  click_el "$name" "#units-box > summary" 44 || fail "$name: unità: «Unità di misura» $CLICK_WHY"
  local sum="$CLICK_WHY"
  "${AB[@]}" wait --fn "document.getElementById('units-box').open" >/dev/null || fail "$name: unità: il clic su «Unità di misura» non apre il riquadro"
  click_el "$name" "label:has(#un-speed-kmh)" 44 || fail "$name: unità: «km/h» $CLICK_WHY"
  click_el "$name" "label:has(#un-coord-dm)" 44 || fail "$name: unità: «gradi e primi» $CLICK_WHY"
  "${AB[@]}" wait --fn "unitPrefs.speed === 'kmh' && unitPrefs.coord === 'dm' && JSON.parse(localStorage.getItem('boatradar:unita')).speed === 'kmh'" >/dev/null \
    || fail "$name: unità: la scelta non si salva ($(js "localStorage.getItem('boatradar:unita')"))"
  js "(select($fav), true)" >/dev/null
  "${AB[@]}" wait --fn "/\\d+,\\d km\\/h/.test(document.getElementById('facts').textContent) && /\\d+° \\d+,\\d{3}′ N/.test(document.getElementById('coords')?.textContent || '')" >/dev/null \
    || fail "$name: unità: scheda senza km/h o coordinate in gradi e primi («$(js "document.getElementById('coords')?.textContent")»)"
  got=$(js "document.getElementById('facts').textContent.match(/\\d+,\\d km\\/h/)[0] + ' · ' + document.querySelector('#coords [aria-hidden]').textContent" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-unita.png" >/dev/null
  ok "$name: clic veri su «Unità di misura» ($sum), «km/h» e «gradi e primi» → scheda «$got» (screenshot $name-unita.png)"
  js "(setUnits('speed', 'kn'), setUnits('coord', 'dec'), localStorage.removeItem('boatradar:unita'), document.getElementById('units-box').open = false,
    matchMedia('(max-width: 640px)').matches && (document.getElementById('legend').open = false), true)" >/dev/null
  b5_reset
}
# Punto 39: scheda «Viste», nome con tasti veri e «Salva questa vista»; la mappa altrove da script; «Vai» → la vista di prima
views_check() {
  local name="$1" fav=247123450 phone vid
  phone=$(js "matchMedia('(max-width: 640px)').matches")
  b5_reset
  js "(localStorage.removeItem('boatradar:viste'), views.list = [], renderViews(), map.setView(markers.get($fav).marker.getLatLng(), 13, { animate: false }), true)" >/dev/null
  if [ "$phone" = true ]; then js "(setStop(1), true)" >/dev/null; else js "(setList(true), true)" >/dev/null; fi
  click_el "$name" "#tab-views" 44 || fail "$name: viste: scheda «Viste» $CLICK_WHY"
  "${AB[@]}" wait --fn "!document.getElementById('sheet-views').hidden" >/dev/null || fail "$name: viste: la scheda non si apre"
  click_el "$name" "#view-name" 44 || fail "$name: viste: campo del nome $CLICK_WHY"
  "${AB[@]}" keyboard type "Laguna" >/dev/null
  click_el "$name" "#view-new" 44 || fail "$name: viste: «Salva questa vista» $CLICK_WHY"
  "${AB[@]}" wait --fn "views.list.length === 1 && views.list[0].name === 'Laguna' && !!document.querySelector('#view-list [data-vgo]')" >/dev/null \
    || fail "$name: viste: la vista non si salva"
  vid=$(js "views.list[0].id" | tr -d '"')
  local h
  h=$(js "views.list[0].h" | tr -d '"')
  js "(map.setView([44.4, 8.9], 9, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait 300 >/dev/null
  click_el "$name" "#view-list [data-vgo=\"$vid\"]" 44 || fail "$name: viste: «Vai» $CLICK_WHY"
  "${AB[@]}" wait --fn "(() => { const c = map.getCenter(); return viewHash({ lat: c.lat, lon: c.lng, zoom: map.getZoom() }) === '$h'; })()" >/dev/null \
    || fail "$name: viste: «Vai» non torna alla vista $h"
  "${AB[@]}" screenshot "$OUT/$name-viste.png" >/dev/null
  ok "$name: scheda «Viste»: «Laguna» con tasti veri e «Salva questa vista»; «Vai» con un clic vero → $h (screenshot $name-viste.png)"
  js "(localStorage.removeItem('boatradar:viste'), views.list = [], renderViews(), setSheetTab('area'), true)" >/dev/null
  if [ "$phone" = true ]; then js "(setStop(0), true)" >/dev/null; else js "(setList(false), true)" >/dev/null; fi
  b5_reset
}
# Punto 79: clic vero su «Risparmio dati»; mappa spostata da script fuori dall'area → nessuna /locations?bbox in 2 periodi;
# avviso con «Aggiorna quest'area» (≥ 44 px a 390), clic vero → una
saver_check() {
  local name="$1"
  b5_reset
  b5_legend legend
  js "(() => { if (!window.__b5fetch) { const f = window.fetch; window.__b5fetch = f; window.fetch = (u, o) => { if (/\\/locations\\?bbox=/.test(String(u))) window.__b5views = (window.__b5views || 0) + 1; return f(u, o); }; } return true; })()" >/dev/null
  click_el "$name" "label:has(#saver)" 44 || fail "$name: risparmio: «Risparmio dati» $CLICK_WHY"
  "${AB[@]}" wait --fn "saver.on && localStorage.getItem('boatradar:risparmio') === '1'" >/dev/null || fail "$name: risparmio: non si accende"
  js "(document.getElementById('legend').open = !matchMedia('(max-width: 640px)').matches, window.__b5views = 0, map.setView([54.3, 10.2], 9, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait 800 >/dev/null
  js "(periodicTick(), periodicTick(), true)" >/dev/null
  "${AB[@]}" wait 800 >/dev/null
  [ "$(js "window.__b5views")" = 0 ] || fail "$name: risparmio: $(js "window.__b5views") viste chieste senza un tocco"
  "${AB[@]}" wait --fn "!!document.getElementById('notice-refresh-area')" >/dev/null || fail "$name: risparmio: niente «Aggiorna quest'area» ($(js "document.getElementById('notice').textContent"))"
  "${AB[@]}" screenshot "$OUT/$name-risparmio.png" >/dev/null
  click_el "$name" "#notice-refresh-area" 44 || fail "$name: risparmio: «Aggiorna quest'area» $CLICK_WHY"
  "${AB[@]}" wait --fn "window.__b5views === 1 && !document.getElementById('notice-refresh-area')" >/dev/null \
    || fail "$name: risparmio: il clic non fa una sola vista ($(js "window.__b5views"))"
  ok "$name: risparmio dati: mappa spostata e 2 periodi senza richieste; «Aggiorna quest'area» ($CLICK_WHY) con un clic vero → una vista (screenshot $name-risparmio.png)"
  js "(setSaver(false), localStorage.removeItem('boatradar:risparmio'), matchMedia('(max-width: 640px)').matches && (document.getElementById('legend').open = false), true)" >/dev/null
  "${AB[@]}" wait 500 >/dev/null
  b5_reset
}
# Punto 80: focus sulla mappa con un Tab vero; freccia destra → #map-live «… a est»; «+» → «Zoom»; LAGUNA PRIMA sotto il
# mirino, Invio → scheda col focus sul titolo; Esc → focus sulla mappa
keys_check() {
  local name="$1" fav=247123450
  b5_reset
  js "(document.activeElement?.blur?.(), map.setView([45.4312, 12.3355], 12, { animate: false }), tick(), true)" >/dev/null
  "${AB[@]}" wait --fn "markers.has($fav) && !roundBusy" >/dev/null || fail "$name: tastiera: LAGUNA PRIMA non torna in mappa"
  # Maiusc+Tab vero dal pulsante «Ingrandisci» (il primo dentro la mappa): il focus da tastiera va alla mappa
  js "(document.querySelector('.leaflet-control-zoom-in').focus(), true)" >/dev/null
  "${AB[@]}" press Shift+Tab >/dev/null
  "${AB[@]}" wait --fn "document.activeElement?.id === 'map'" >/dev/null || fail "$name: tastiera: Maiusc+Tab non va sulla mappa (focus su $(js "document.activeElement?.id || document.activeElement?.className"))"
  [ "$(js "getComputedStyle(document.getElementById('map-cross')).display")" = '"block"' ] || fail "$name: tastiera: mirino non visibile col focus da tastiera"
  "${AB[@]}" press ArrowRight >/dev/null
  "${AB[@]}" wait --fn "/^Mappa spostata.* a est · \\d+ nav[ei] in vista$/.test(document.getElementById('map-live').textContent)" >/dev/null \
    || fail "$name: tastiera: dopo la freccia destra #map-live dice «$(js "document.getElementById('map-live').textContent")»"
  local said
  said=$(js "document.getElementById('map-live').textContent" | tr -d '"')
  "${AB[@]}" press "+" >/dev/null
  "${AB[@]}" wait --fn "/^Zoom 13 di 18 · /.test(document.getElementById('map-live').textContent)" >/dev/null \
    || fail "$name: tastiera: dopo «+» #map-live dice «$(js "document.getElementById('map-live').textContent")»"
  ok "$name: tastiera: Maiusc+Tab vero → mappa col mirino; freccia destra → «$said»; «+» → «$(js "document.getElementById('map-live').textContent" | tr -d '"')»"
  # LAGUNA PRIMA sotto il mirino (centro dell'area libera), Invio → scheda col focus sul titolo
  js "(() => { map.setView(markers.get($fav).marker.getLatLng(), 15, { animate: false }); const p = mapCrossPoint(), s = map.getSize();
    map.panBy([s.x / 2 - p.x, s.y / 2 - p.y], { animate: false }); return true; })()" >/dev/null
  "${AB[@]}" wait 300 >/dev/null
  js "(document.getElementById('map').focus(), true)" >/dev/null
  "${AB[@]}" press Enter >/dev/null
  "${AB[@]}" wait --fn "selected === $fav && getComputedStyle(document.getElementById('panel')).display !== 'none' && document.activeElement?.id === 'panel-head'" >/dev/null \
    || fail "$name: tastiera: Invio sulla mappa non apre la scheda di LAGUNA PRIMA col focus sul titolo (scelta $(js "selected"), focus $(js "document.activeElement?.id"))"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display === 'none' && document.activeElement?.id === 'map'" >/dev/null \
    || fail "$name: tastiera: Esc non riporta il focus sulla mappa ($(js "document.activeElement?.id"))"
  ok "$name: tastiera: Invio con LAGUNA PRIMA sotto il mirino → scheda col focus sul titolo; Esc → focus sulla mappa"
  b5_reset
}
# Punto 78: 30 navi finte nello stesso punto → una pila da 30; clic vero sulla pastiglia → «30 navi qui»
stack_check() {
  local name="$1" geo
  b5_reset
  js "(document.activeElement?.blur?.(), map.setView([44.42005, 8.9], 13, { animate: false }), true)" >/dev/null
  # il giro dello spostamento finito prima delle navi finte (un giro toglie i marker che la vista non ha)
  "${AB[@]}" wait 600 >/dev/null
  "${AB[@]}" wait --fn "!roundBusy" >/dev/null || fail "$name: pila: il giro non finisce"
  # niente giri finché ci sono le navi finte: l'autoPan del popup e keepVisible della scelta mandano un moveend, e il giro
  # che segue toglie le navi che la vista non ha (in CI, più lenta, finiva prima del calcolo delle pile: marker assente)
  geo=$(js "(() => { window.__tickPila = tick; tick = async () => {};
    const c = map.latLngToContainerPoint([44.42005, 8.9]), ll = map.containerPointToLatLng([c.x + 140, c.y + 80]);
    for (let i = 0; i < 30; i++) {
      const mmsi = 990000200 + i;
      meta.set(mmsi, { name: 'PILA ' + i, shipType: 70 });
      const marker = new ShipMarker(ll, { renderer, ...STYLE.normal, fillColor: '#888', fillOpacity: 0.9 }).setSymbol({ heading: null }).addTo(map);
      markers.set(mmsi, { marker, props: { mmsi, sog: 0 }, track: [] });
    }
    computeStacks();
    const s = stacks.items.find(x => x.n === 30), m = document.getElementById('map').getBoundingClientRect();
    return s ? Math.round(m.left + s.x) + ' ' + Math.round(m.top + s.y) : 'nessuna pila da 30: ' + JSON.stringify(stacks.items.map(x => x.n)); })()" | tr -d '"')
  case "$geo" in [0-9]*) ;; *) fail "$name: pila: $geo" ;; esac
  "${AB[@]}" wait 200 >/dev/null
  "${AB[@]}" screenshot "$OUT/$name-pila.png" >/dev/null
  # shellcheck disable=SC2086
  click_at $geo
  "${AB[@]}" wait --fn "/^30 navi qui/.test(document.querySelector('.leaflet-popup.pick .pick-title')?.textContent || '')
    && document.querySelectorAll('.leaflet-popup.pick .pickrow[data-pick] svg.psym').length === 15" >/dev/null \
    || fail "$name: pila: il clic sulla pastiglia ($geo) non apre «30 navi qui» con 15 righe col simbolo"
  "${AB[@]}" screenshot "$OUT/$name-pila-popup.png" >/dev/null
  ok "$name: 30 navi nello stesso punto → pila da 30 (screenshot $name-pila.png); clic vero sulla pastiglia → «30 navi qui» con 15 righe col simbolo"
  "${AB[@]}" press Escape >/dev/null
  # l'autoPan del popup (header più alto dopo l'unione del gruppo 5: riga di stato su due righe) può essere ancora in
  # corso: computeStacks non calcola con la mappa in movimento
  "${AB[@]}" wait --fn "!mapMoving" >/dev/null || fail "$name: pila: la mappa non smette di muoversi dopo il popup"
  # revisione 11: una nave della pila scelta → la pastiglia (29) si sposta di STACK.clearPx: la selezionata resta scoperta
  # su telefono select sposta la mappa (keepVisible, animato) e computeStacks aspetta la fine dello spostamento
  js "(select(990000203), true)" >/dev/null
  "${AB[@]}" wait --fn "!mapMoving" >/dev/null || fail "$name: pila: la mappa non smette di muoversi dopo la scelta"
  geo=$(js "(() => { computeStacks();
    const s = stacks.items.find(x => x.n === 29), c = map.latLngToContainerPoint(markers.get(990000203).marker.getLatLng());
    if (!s) return 'nessuna pila da 29: ' + JSON.stringify(stacks.items.map(x => x.n));
    const pill = stacks.layer.getLayers().find(l => l.options.n === 29), p = pill && map.latLngToContainerPoint(pill.getLatLng());
    const d = p ? Math.hypot(p.x - c.x, p.y - c.y) : -1;
    return d >= STACK.clearPx - 1 ? 'ok ' + Math.round(d) : 'pastiglia a ' + Math.round(d) + ' px dalla selezionata'; })()" | tr -d '"')
  case "$geo" in ok*) ;; *) fail "$name: pila: $geo" ;; esac
  "${AB[@]}" wait 200 >/dev/null
  "${AB[@]}" screenshot "$OUT/$name-pila-scelta.png" >/dev/null
  ok "$name: nave della pila scelta → pastiglia «29» a ${geo#ok } px dalla selezionata, che resta scoperta (screenshot $name-pila-scelta.png)"
  js "(closePanel(), true)" >/dev/null
  js "(() => { for (let i = 0; i < 30; i++) { const m = markers.get(990000200 + i); if (m) { m.marker.remove(); markers.delete(990000200 + i); } } map.closePopup(); computeStacks();
    if (window.__tickPila) { tick = window.__tickPila; delete window.__tickPila; } return true; })()" >/dev/null
  b5_reset
}

# --- avviso offline (lotto B, punto 75) ------------------------------------
# Solo con il server locale, dopo link_check (scheda di LAGUNA PRIMA aperta). Rete tolta con CDP (agent-browser set
# offline on, Network.emulateNetworkConditions): #notice «Sei offline: mostro i dati delle HH:MM.» sotto l'header, la ×
# della scheda libera (sopra c'è lei), «Riprova» da almeno 44 px su telefono; un clic vero su «Riprova» lascia il focus sul
# pulsante. Rete tornata: senza ricaricare (window.__senzaRicarica resta) un giro nuovo («agg.» cambiato), navi in mappa e
# avviso nascosto. Screenshot $name-avviso.png. Gli errori di rete di quei giri si tolgono dal registro della console.
notice_check() {
  local name="$1" agg0
  js "(window.__senzaRicarica = true)" >/dev/null
  agg0=$(js "document.getElementById('status').textContent.match(/agg\\. ([\\d:]+)/)?.[1] || ''" | tr -d '"')
  "${AB[@]}" set offline on >/dev/null || fail "$name: avviso: non riesco a togliere la rete (set offline on)"
  # «Sei offline» solo dopo un giro fallito: un giro subito invece di aspettare l'aggiornamento (15 s)
  js "(tick(), true)" >/dev/null
  "${AB[@]}" wait --fn "navigator.onLine === false && !document.getElementById('notice').hidden
    && /^Sei offline: mostro i dati delle \\d\\d:\\d\\d\\.$/.test(document.querySelector('#notice .ntext')?.textContent || '')" >/dev/null \
    || { "${AB[@]}" set offline off >/dev/null || true; "${AB[@]}" screenshot "$OUT/$name-avviso-errore.png" >/dev/null || true
         fail "$name: offline: nessun avviso («$(js "document.getElementById('notice').textContent")», onLine $(js "navigator.onLine"))"; }
  local geo
  geo=$(js "(() => { const n = document.getElementById('notice').getBoundingClientRect(), h = document.querySelector('header').getBoundingClientRect();
    const out = [], c = document.getElementById('close').getBoundingClientRect(), b = document.getElementById('notice-retry').getBoundingClientRect();
    if (n.top < h.bottom) out.push('avviso sotto l\'header (' + Math.round(n.top) + ' < ' + Math.round(h.bottom) + ')');
    const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    if (getComputedStyle(document.getElementById('panel')).display === 'none') out.push('scheda chiusa');
    else if (hit?.id !== 'close') out.push('sopra la × c\'è ' + (hit?.id || hit?.className || hit?.tagName));
    if (matchMedia('(max-width: 640px)').matches && (b.height < 44 || b.width < 44)) out.push('Riprova ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' px');
    const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    if (e?.id !== 'notice-retry') out.push('sopra «Riprova» c\'è ' + (e?.id || e?.tagName));
    return out.length ? out.join('; ') : 'ok ' + Math.round(n.top) + '-' + Math.round(n.bottom) + ' px, Riprova ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' px'; })()" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-avviso.png" >/dev/null
  case "$geo" in ok*) ;; *) "${AB[@]}" set offline off >/dev/null || true; fail "$name: offline: $geo (screenshot in $OUT/)" ;; esac
  ok "$name: offline (CDP) → «$(js "document.querySelector('#notice .ntext').textContent" | tr -d '"')» ${geo#ok }, × della scheda libera"
  local rx ry
  read -r rx ry <<<"$(js "(() => { const b = document.getElementById('notice-retry').getBoundingClientRect();
    return Math.round(b.left + b.width / 2) + ' ' + Math.round(b.top + b.height / 2); })()" | tr -d '"')"
  click_at "$rx" "$ry"
  "${AB[@]}" wait 400 >/dev/null
  [ "$(js "document.activeElement?.id")" = '"notice-retry"' ] || { "${AB[@]}" set offline off >/dev/null || true
    fail "$name: offline: dopo «Riprova» il focus è su $(js "document.activeElement?.id || document.activeElement?.tagName")"; }
  ok "$name: offline: clic vero su «Riprova» → avviso ancora offline, focus sul pulsante"
  "${AB[@]}" set offline off >/dev/null || fail "$name: avviso: non riesco a ridare la rete (set offline off)"
  "${AB[@]}" wait --fn "navigator.onLine && window.__senzaRicarica === true && document.getElementById('notice').hidden && markers.size > 0
    && /in mappa · agg\\. /.test(document.getElementById('status').textContent)
    && document.getElementById('status').textContent.match(/agg\\. ([\\d:]+)/)?.[1] !== '$agg0'" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-avviso-errore.png" >/dev/null || true
         fail "$name: rete tornata: avviso «$(js "document.getElementById('notice').textContent")», stato «$(js "document.getElementById('status').textContent")»"; }
  ok "$name: rete tornata → senza ricaricare $(js "markers.size") navi, avviso tolto · stato «$(js "document.getElementById('status').textContent" | tr -d '"')»"
  "${AB[@]}" errors --clear >/dev/null; "${AB[@]}" console --clear >/dev/null
}

# --- intorno della nave e segnali nautici (gruppo 5, lotto C, punti 57, 52, 50, 51, 53) ------------------------------------
# Solo con il server locale, a 1280 e 390. Scheda di VELA BLU (247987650, a Genova: le due GEMELLA della fixture le sono
# vicine; LAGUNA PRIMA a Venezia non ha vicine) → sezione «Intorno» con «Dove si trova» a parole (mari.json dal server
# locale), «Ora a bordo … fuso nautico», vento e onde dei dati finti di block_external con l'attribuzione Open-Meteo e
# «Navi vicine» con almeno una riga e il lato; chiusa e riaperta (stessa cella entro 30 min) nessuna richiesta nuova a
# Open-Meteo (window.fetch avvolto); la sezione si vede scorrendo la scheda e la × resta libera (screenshot
# $name-intorno.png); un clic vero su una vicina (≥ 44 px a 390) apre la sua scheda.
around_check() {
  local name="$1" ship=247987650
  "${AB[@]}" press Escape >/dev/null; "${AB[@]}" press Escape >/dev/null
  # navi aperte di recente com'erano prima (le schede aperte qui non devono allungare l'elenco controllato dopo, punto 72)
  js "(window.__recentBefore = JSON.stringify(recent), true)" >/dev/null
  # cache del meteo vuota: una scheda di una nave della stessa cella (es. GEMELLA delle etichette) aperta oltre WX_WAIT_MS nei
  # controlli di prima riempie la cache e qui arrivavano 0 richieste invece di 2, secondo i tempi dei controlli precedenti
  js "(() => { if (!window.__wxFetch) { const f = window.fetch; window.__wxFetch = 0;
    window.fetch = function (i) { if (String(i && i.url || i).includes('open-meteo.com')) window.__wxFetch++; return f.apply(this, arguments); }; }
    if (document.getElementById('panel').style.display === 'block') closePanel();
    wxCache.clear(); wxPauseUntil = 0; window.__wxFetch = 0;
    document.getElementById('legend').open = false; map.setView([44.4056, 8.9201], 13, { animate: false }); return true; })()" >/dev/null
  "${AB[@]}" wait --fn "markers.has($ship) && markers.has(247555001)" >/dev/null || fail "$name: intorno: VELA BLU o GEMELLA non in mappa"
  js "(select($ship), true)" >/dev/null
  "${AB[@]}" wait --fn "/Onde/.test(document.getElementById('wx')?.textContent || '') && /fuso nautico/.test(document.getElementById('around-time')?.textContent || '')
    && (document.getElementById('around-where')?.textContent || '').length > 3 && document.querySelectorAll('#near-list [data-near]').length > 0" >/dev/null \
    || fail "$name: intorno incompleto: $(js "document.getElementById('around')?.innerText || 'manca #around'" | head -c 400)"
  local where time wx near
  where=$(js "document.getElementById('around-where').textContent" | tr -d '"')
  time=$(js "document.getElementById('around-time').textContent" | tr -d '"')
  wx=$(js "document.getElementById('wx').innerText.replace(/\n/g, ' / ')" | tr -d '"')
  near=$(js "document.querySelector('#near-list [data-near]').innerText.replace(/\n/g, ' · ')" | tr -d '"')
  case "$where" in *Non\ disponibile*|*non\ nota*) fail "$name: intorno: «Dove si trova» = $where" ;; esac
  case "$wx" in *"Vento 13,6 kn da NO"*Open-Meteo.com*CC\ BY\ 4.0*) ;; *) fail "$name: intorno: meteo inatteso: $wx" ;; esac
  case "$near" in *a\ dritta*|*a\ sinistra*|*a\ prua*|*a\ poppa*|*rilevamento*) ;; *) fail "$name: intorno: vicina senza lato: $near" ;; esac
  [ "$(js "document.querySelector('#wx a[href=\"https://open-meteo.com/\"]')?.rel")" = '"noopener"' ] || fail "$name: intorno: link a Open-Meteo senza rel=noopener"
  local n1 n2
  n1=$(js "window.__wxFetch")
  [ "$n1" = 2 ] || fail "$name: intorno: $n1 richieste a Open-Meteo aprendo la scheda (attese 2: previsioni e mare)"
  js "(closePanel(), select($ship), true)" >/dev/null
  "${AB[@]}" wait 1200 >/dev/null
  n2=$(js "window.__wxFetch")
  [ "$n2" = 2 ] || fail "$name: intorno: riaprendo la stessa nave $((n2 - 2)) richieste nuove a Open-Meteo (attesa la cache)"
  # la sezione si vede scorrendo la scheda; la × resta libera (non coperta da altro)
  local vis
  # (la × sta in cima alla scheda e scorre con lei: si controlla a scheda in cima, poi si scorre fino a «Intorno»)
  vis=$(js "(() => { const panel = document.getElementById('panel'), close = document.getElementById('close'); panel.scrollTop = 0;
    const c = close.getBoundingClientRect(), hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    const free = hit === close || close.contains(hit), a = document.getElementById('around'); a.scrollIntoView({ block: 'start' });
    const r = a.getBoundingClientRect(), p = panel.getBoundingClientRect();
    return (r.top >= p.top - 1 && r.top < p.bottom) + ' ' + free; })()" | tr -d '"')
  [ "$vis" = "true true" ] || fail "$name: intorno: sezione non visibile scorrendo o × coperta ($vis)"
  "${AB[@]}" wait 300 >/dev/null
  "${AB[@]}" screenshot "$OUT/$name-intorno.png" >/dev/null
  click_el "$name" "#near-list [data-near]" 44 || fail "$name: intorno: riga della vicina: $CLICK_WHY"
  "${AB[@]}" wait --fn "selected !== $ship && [247555001, 247555002].includes(selected)" >/dev/null || fail "$name: intorno: il clic sulla vicina non apre la sua scheda"
  [ "$(js "document.activeElement === document.querySelector('#panel-head h2')")" = true ] \
    || fail "$name: intorno: dopo il clic sulla vicina il focus non è sul titolo della scheda ($(js "document.activeElement?.tagName"))"
  js "(recent = JSON.parse(window.__recentBefore), saveRecent(), true)" >/dev/null
  ok "$name: intorno di VELA BLU: «$where» · «$time» · $(echo "$wx" | cut -c1-90)… · vicina «$near» · 2 richieste a Open-Meteo (finte), 0 riaprendo · × libera · focus sul titolo della vicina"
  js "(closePanel(), true)" >/dev/null
}
# Segnali nautici: tile di OpenSeaMap annullate (block_external). Legenda aperta, clic vero sulla riga «Segnali nautici» (≥ 44
# px a 390) a Genova zoom 8 → nessuna img nello strato .seamarks e la nota «Si vedono da zoom 9»; zoom 10 → img con
# tiles.openseamap.org/seamark/, strato senza il filtro di .tiles, «OpenSeaMap» nell'attribuzione (screenshot
# $name-segnali.png); un secondo clic vero lo spegne; localStorage pulito.
seamarks_check() {
  local name="$1"
  "${AB[@]}" press Escape >/dev/null
  js "(document.getElementById('legend').open = true, map.setView([44.35, 8.9], 8, { animate: false }), true)" >/dev/null
  click_el "$name" "label:has(#seamarks)" 44 || fail "$name: segnali: riga «Segnali nautici»: $CLICK_WHY"
  "${AB[@]}" wait --fn "seamarks.on && localStorage.getItem('boatradar:segnali') === '1'" >/dev/null || fail "$name: segnali: il clic non accende lo strato"
  "${AB[@]}" wait 500 >/dev/null
  local z8
  z8=$(js "document.querySelectorAll('.seamarks img').length + ' ' + !document.getElementById('seamarks-note').classList.contains('sr-only') + ' ' + document.getElementById('seamarks-note').textContent" | tr -d '"')
  case "$z8" in "0 true Si vedono da zoom 9"*) ;; *) fail "$name: segnali: a zoom 8 atteso nessuna tile e la nota ($z8)" ;; esac
  js "(map.setView([44.35, 8.9], 10, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait --fn "[...document.querySelectorAll('.seamarks img')].some(i => i.src.includes('tiles.openseamap.org/seamark/10/'))" >/dev/null \
    || fail "$name: segnali: a zoom 10 nessuna tile di OpenSeaMap"
  local info
  info=$(js "(() => { const l = document.querySelector('.seamarks'); return getComputedStyle(l).filter + ' | ' + document.getElementById('seamarks-note').classList.contains('sr-only')
    + ' | ' + /OpenSeaMap/.test(document.querySelector('.leaflet-control-attribution').textContent) + ' | ' + l.style.zIndex; })()" | tr -d '"')
  case "$info" in "none | true | true | 2") ;; *) fail "$name: segnali: filtro, nota, attribuzione o zIndex inattesi ($info)" ;; esac
  "${AB[@]}" screenshot "$OUT/$name-segnali.png" >/dev/null
  click_el "$name" "label:has(#seamarks)" 44 || fail "$name: segnali: secondo clic: $CLICK_WHY"
  "${AB[@]}" wait --fn "!seamarks.on && !document.querySelector('.seamarks')" >/dev/null || fail "$name: segnali: spento ma lo strato resta"
  ok "$name: segnali nautici: zoom 8 nessuna tile e la nota, zoom 10 tile di OpenSeaMap (annullate), mai invertite, attribuzione; spento con un clic vero"
  js "(localStorage.removeItem('boatradar:segnali'), document.getElementById('legend').open = false, true)" >/dev/null
}

# Porto di destinazione (Piano 37 e 69): scheda di GEMELLA (destinazione «GENOVA», ferma) → riga «Porto» con Genova, Italia
# (ITGOA), «Distanza … in linea d'aria», «Nave ferma: tempo non stimato.» e la fonte UN/LOCODE con rel=noopener;
# porti.json chiesto al più una volta nella sessione (portData.state 'done' e nessuna richiesta nuova riaprendo). Poi
# LAGUNA PRIMA con la destinazione cambiata a «US NYC» → linea tratteggiata rosa sulla mappa (canvas del pane route), almeno
# 10 segni ogni 24 h, date in .route-day leggibili (testo chiaro, alone scuro), × libera (screenshot $name-porto.png con la
# vista sull'Atlantico); clic vero sulla riga «Linea verso il porto…» (≥ 44 px a 390) → linea e date tolte e
# localStorage '0'; secondo clic → di nuovo. Destinazione (meta.set avvolto durante il controllo: i giri la riscrivono),
# localStorage e scheda rimessi com'erano.
port_check() {
  local name="$1" lag=247123450 gem=247555001
  "${AB[@]}" press Escape >/dev/null; "${AB[@]}" press Escape >/dev/null
  js "(() => { if (!window.__portFetch) { const f = window.fetch; window.__portFetch = 0;
    window.fetch = function (i) { if (String(i && i.url || i).includes('unlocode/porti.json')) window.__portFetch++; return f.apply(this, arguments); }; }
    if (document.getElementById('panel').style.display === 'block') closePanel();
    document.getElementById('legend').open = false; map.setView([44.4056, 8.9201], 12, { animate: false }); return true; })()" >/dev/null
  "${AB[@]}" wait --fn "markers.has($gem)" >/dev/null || fail "$name: porto: GEMELLA non in mappa"
  js "(select($gem), true)" >/dev/null
  "${AB[@]}" wait --fn "/ITGOA/.test(document.getElementById('port-name')?.textContent || '') && !!document.getElementById('port-dist')?.textContent" >/dev/null \
    || fail "$name: porto: riga «Porto» di GEMELLA assente: $(js "document.getElementById('facts')?.innerText || 'manca #facts'" | head -c 400)"
  local pn pd pt
  pn=$(js "document.getElementById('port-name').innerText.replace(/\n/g, ' / ')" | tr -d '"')
  pd=$(js "document.getElementById('port-dist').innerText.replace(/\n/g, ' ')" | tr -d '"')
  pt=$(js "document.getElementById('port-time').innerText.replace(/\n/g, ' ')" | tr -d '"')
  case "$pn" in *"Genova, Italia (ITGOA)"*"UN/LOCODE (UNECE)"*) ;; *) fail "$name: porto: riga «Porto» inattesa: $pn" ;; esac
  case "$pd" in *"in linea d'aria"*) ;; *) fail "$name: porto: riga «Distanza» inattesa: $pd" ;; esac
  case "$pt" in *"Nave ferma: tempo non stimato."*) ;; *) fail "$name: porto: GEMELLA è ferma ma «Arrivo stimato» = $pt" ;; esac
  [ "$(js "document.querySelector('#port-name a[href=\"https://unlocode.unece.org/\"]')?.rel")" = '"noopener"' ] || fail "$name: porto: link a UN/LOCODE senza rel=noopener"
  # link leggibile: colore della riga della fonte (grigio chiaro), non il blu di default dei link
  [ "$(js "(a => getComputedStyle(a).color === getComputedStyle(a.parentElement).color)(document.querySelector('#port-name .portsrc a'))")" = true ] \
    || fail "$name: porto: link a UN/LOCODE con un colore suo ($(js "getComputedStyle(document.querySelector('#port-name .portsrc a')).color"))"
  [ "$(js "portData.state")" = '"done"' ] || fail "$name: porto: elenco dei porti non caricato ($(js "portData.state"))"
  local f1
  f1=$(js "window.__portFetch")
  # la linea verso il porto di LAGUNA PRIMA, destinazione cambiata a «US NYC» (quella della fixture, VENEZIA, è a meno di 1 NM)
  js "(window.__portDest = (meta.get($lag) || {}).destination ?? null, closePanel(), map.setView([45.4312, 12.3355], 12, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait --fn "markers.has($lag)" >/dev/null || fail "$name: porto: LAGUNA PRIMA non in mappa"
  js "(select($lag), true)" >/dev/null
  "${AB[@]}" wait --fn "!!document.getElementById('facts') && document.getElementById('content').dataset.mmsi === '$lag'" >/dev/null || fail "$name: porto: scheda di LAGUNA PRIMA non aperta"
  # i giri riscrivono i dati di viaggio della selezionata (include=): per il controllo meta.set tiene «US NYC», poi si toglie
  js "(meta.set = function (k, v) { if (k === $lag && v) v = { ...v, destination: 'US NYC' }; return Map.prototype.set.call(this, k, v); },
    meta.set($lag, { ...(meta.get($lag) || {}) }), render($lag), map.setView([43, -32], 3, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait --fn "/USNYC/.test(document.getElementById('port-name')?.textContent || '') && !!route.drawnKey && route.ticks.length >= 10
    && document.querySelectorAll('.route-day span').length >= 2 && !!document.querySelector('.leaflet-route-pane canvas')" >/dev/null \
    || fail "$name: porto: linea verso New York non disegnata ($(js "({ key: route.drawnKey, ticks: route.ticks.length, days: route.days.length })"))"
  local day info
  day=$(js "document.querySelector('.route-day span').textContent" | tr -d '"')
  case "$day" in [0-9]\ *|[0-9][0-9]\ *) ;; *) fail "$name: porto: data del segno inattesa: «$day»" ;; esac
  info=$(js "(() => { const d = document.querySelector('.route-day span'), s = getComputedStyle(d), b = d.getBoundingClientRect();
    const close = document.getElementById('close'); document.getElementById('panel').scrollTop = 0;
    const c = close.getBoundingClientRect(), hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    return s.color + ' | ' + (s.textShadow.includes('rgb(11, 17, 24)')) + ' | ' + (b.width > 10 && b.height >= 9) + ' | ' + (hit === close || close.contains(hit)); })()" | tr -d '"')
  case "$info" in "rgb(230, 237, 243) | true | true | true") ;; *) fail "$name: porto: date non leggibili o × coperta ($info)" ;; esac
  case "$(js "document.getElementById('port-time').innerText" | tr -d '"')" in *"Sulla mappa: linea indicativa"*) ;; *) fail "$name: porto: manca la nota «Sulla mappa…»" ;; esac
  "${AB[@]}" wait 400 >/dev/null
  "${AB[@]}" screenshot "$OUT/$name-porto.png" >/dev/null
  # interruttore in legenda: clic vero sulla riga (≥ 44 px a 390)
  js "(document.getElementById('legend').open = true, true)" >/dev/null
  click_el "$name" "label:has(#route-line)" 44 || fail "$name: porto: riga «Linea verso il porto»: $CLICK_WHY"
  "${AB[@]}" wait --fn "!route.on && !route.drawnKey && !document.querySelector('.route-day') && localStorage.getItem('boatradar:linea-porto') === '0'" >/dev/null \
    || fail "$name: porto: spenta ma la linea resta"
  click_el "$name" "label:has(#route-line)" 44 || fail "$name: porto: secondo clic: $CLICK_WHY"
  "${AB[@]}" wait --fn "route.on && !!route.drawnKey && document.querySelectorAll('.route-day').length >= 1" >/dev/null || fail "$name: porto: riaccesa ma la linea non torna ($(js "({ on: route.on, key: route.drawnKey, sel: selected, days: route.days.length, dom: document.querySelectorAll('.route-day').length, state: portData.state, dest: (meta.get($lag) || {}).destination })"))"
  local f2
  f2=$(js "window.__portFetch")
  [ "$f2" = "$f1" ] || fail "$name: porto: $((f2 - f1)) richieste nuove a porti.json (attesa la copia già scaricata)"
  ok "$name: porto di GEMELLA «$pn» · «$pd» · «$pt»; LAGUNA PRIMA verso New York: linea, $(js "route.ticks.length") segni, date («$day») leggibili, × libera; interruttore con clic veri; porti.json $f1 richieste in questo controllo, 0 dopo"
  js "(() => { delete meta.set; const v = meta.get($lag); if (v) { if (window.__portDest == null) delete v.destination; else v.destination = window.__portDest; }
    localStorage.removeItem('boatradar:linea-porto'); document.getElementById('legend').open = false; closePanel(); return true; })()" >/dev/null
}

# --- filtri rapidi (lotto C media-3, punti 73 e 74) ---------------------------------------------------------------
# Solo con il server locale (navi e tipi della fixture noti). Il nastro sta nell'header e non lo allarga; a 390 le pillole
# sono da 44 px e il nastro scorre con la rotella vera: orizzontale (come lo scorrimento col dito o col trackpad, che il
# browser fa da solo) e verticale (la gira lo script). agent-browser 0.44.0 non ha uno swipe touch per Chrome (solo con
# -p ios): «mouse wheel dy dx» manda eventi wheel veri nel punto del puntatore. Clic veri sulle pillole.
ribbon_check() {
  local name="$1" phone
  phone=$(js "matchMedia('(max-width: 640px)').matches")
  js "(document.getElementById('legend').open = false, map.setView([49, 10.5], 4, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait --fn "markers.has(247123450) && markers.has(211555000) && markers.has(247555001)" >/dev/null \
    || fail "$name: nastro: LAGUNA PRIMA, KIELER o GEMELLA non in mappa"
  local box
  box=$(js "(() => { const h = document.querySelector('header'), r = document.getElementById('ribbon'), out = [];
    const hb = h.getBoundingClientRect(), rb = r.getBoundingClientRect();
    if (!h.contains(r)) out.push('nastro fuori dall\'header');
    if (rb.left < hb.left - 0.5 || rb.right > hb.right + 0.5 || rb.bottom > hb.bottom + 0.5) out.push('nastro ' + Math.round(rb.left) + '-' + Math.round(rb.right) + ' fuori da ' + Math.round(hb.left) + '-' + Math.round(hb.right));
    const st = document.getElementById('status').getBoundingClientRect();
    if (rb.top < st.bottom - 0.5) out.push('nastro non sotto la riga di stato');
    const w1 = hb.width; r.style.display = 'none'; const w2 = h.getBoundingClientRect().width; r.style.display = '';
    if (!$phone && Math.abs(w1 - w2) > 1) out.push('header largo ' + w1.toFixed(1) + ' col nastro, ' + w2.toFixed(1) + ' senza');
    const pills = [...r.querySelectorAll('button')], low = pills.filter(b => b.getBoundingClientRect().height < ($phone ? 44 : 32));
    if (low.length) out.push(low.length + ' pillole basse (' + Math.round(low[0].getBoundingClientRect().height) + ' px)');
    if (pills.filter(b => b.tabIndex === 0).length !== 1) out.push('tabindex 0 su ' + pills.filter(b => b.tabIndex === 0).length + ' pillole');
    return out.length ? '✗ ' + out.join('; ') : 'header ' + Math.round(w1) + ' px (senza nastro ' + Math.round(w2) + '), ' + pills.length
      + ' pillole alte ' + Math.round(pills[0].getBoundingClientRect().height) + ' px, nastro ' + r.clientWidth + '/' + r.scrollWidth + ' px'; })()" | tr -d '"')
  case "$box" in "✗"*) "${AB[@]}" screenshot "$OUT/$name-nastro-errore.png" >/dev/null || true; fail "$name: nastro: ${box#✗ }" ;; esac
  ok "$name: nastro nell'header: $box"
  # scorrimento vero con la rotella, sopra il nastro
  local rx ry sl
  read -r rx ry <<<"$(js "(() => { const r = document.getElementById('ribbon').getBoundingClientRect(); return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()" | tr -d '"')"
  if [ "$(js "(() => { const r = document.getElementById('ribbon'); return r.scrollWidth > r.clientWidth; })()")" = true ]; then
    "${AB[@]}" mouse move "$rx" "$ry" >/dev/null
    js "(document.getElementById('ribbon').scrollLeft = 0, true)" >/dev/null
    "${AB[@]}" mouse wheel 0 150 >/dev/null
    "${AB[@]}" wait --fn "document.getElementById('ribbon').scrollLeft > 0" >/dev/null || fail "$name: nastro: la rotella orizzontale non lo scorre"
    sl=$(js "Math.round(document.getElementById('ribbon').scrollLeft)")
    js "(document.getElementById('ribbon').scrollLeft = 0, true)" >/dev/null
    "${AB[@]}" mouse wheel 150 >/dev/null
    "${AB[@]}" wait --fn "document.getElementById('ribbon').scrollLeft > 0" >/dev/null || fail "$name: nastro: la rotella verticale non lo scorre in orizzontale"
    ok "$name: nastro scorrevole con la rotella vera: orizzontale → scrollLeft $sl, verticale → $(js "Math.round(document.getElementById('ribbon').scrollLeft)")"
    js "(document.getElementById('ribbon').scrollLeft = 0, true)" >/dev/null
  else
    [ "$phone" = true ] && fail "$name: a 390 il nastro non è più largo dello schermo (niente da scorrere?)"
    ok "$name: nastro tutto visibile, niente da scorrere"
  fi
  # frecce vere: Tutte → Cargo → Tutte
  js "(document.getElementById('rb-all').focus(), true)" >/dev/null
  "${AB[@]}" press ArrowRight >/dev/null
  [ "$(js "document.activeElement?.id + ' ' + document.getElementById('rb-cargo').tabIndex")" = '"rb-cargo 0"' ] || fail "$name: freccia destra dal nastro: focus su $(js "document.activeElement?.id")"
  "${AB[@]}" press ArrowLeft >/dev/null
  [ "$(js "document.activeElement?.id")" = '"rb-all"' ] || fail "$name: freccia sinistra dal nastro: focus su $(js "document.activeElement?.id")"
  ok "$name: frecce vere nel nastro (tabindex mobile)"
  # clic veri sulle pillole
  # clic vero al centro dell'elemento sel (portato in vista), controllando che lì ci sia davvero lui
  sel_click() {
    local px py hit
    read -r px py <<<"$(js "(() => { const b = document.querySelector('$1'); b.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      const r = b.getBoundingClientRect(); return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()" | tr -d '"')"
    hit=$(js "(() => { const e = document.elementFromPoint($px, $py), b = document.querySelector('$1'); return e === b || b.contains(e) || e?.control === b || e?.closest?.('label')?.control === b ? 'ok' : (e?.id || e?.tagName || 'niente'); })()" | tr -d '"')
    [ "$hit" = ok ] || { "${AB[@]}" screenshot "$OUT/$name-nastro-errore.png" >/dev/null || true; fail "$name: sopra $1 ($px $py) c'è $hit"; }
    click_at "$px" "$py"
  }
  pill_click() {
    local px py hit
    read -r px py <<<"$(js "(() => { const b = document.getElementById('rb-$1'); b.scrollIntoView({ inline: 'nearest', block: 'nearest' });
      const r = b.getBoundingClientRect(); return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()" | tr -d '"')"
    hit=$(js "document.elementFromPoint($px, $py)?.closest('button')?.id || 'niente'" | tr -d '"')
    [ "$hit" = "rb-$1" ] || { "${AB[@]}" screenshot "$OUT/$name-nastro-errore.png" >/dev/null || true; fail "$name: sopra la pillola $1 ($px $py) c'è $hit"; }
    click_at "$px" "$py"
  }
  local only_cargo="[...markers.keys()].every(m => m === selected || AisLogic.typeOf(meta.get(m)?.shipType).key === 'cargo')"
  pill_click cargo
  "${AB[@]}" wait --fn "markers.has(247123450) && markers.has(247555001) && markers.has(247555002) && !markers.has(211555000) && $only_cargo
    && /[?&]tipi=cargo(&|$)/.test(location.search)" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-nastro-errore.png" >/dev/null || true
         fail "$name: clic su «Cargo»: in mappa $(js "[...markers.keys()].join(',')") · indirizzo $(js "location.search")"; }
  [ "$(js "document.getElementById('rb-cargo').getAttribute('aria-pressed') + document.getElementById('rb-all').getAttribute('aria-pressed')")" = '"truefalse"' ] \
    || fail "$name: dopo «Cargo» aria-pressed sbagliati"
  "${AB[@]}" screenshot "$OUT/$name-nastro.png" >/dev/null
  [ "$(js "document.getElementById('chips').hidden === false && document.getElementById('chip-types')?.getAttribute('aria-label')")" = '"Togli il filtro: Cargo"' ] \
    || fail "$name: dopo «Cargo» nessun «Cargo ×» fra i filtri attivi"
  ok "$name: clic vero su «Cargo» → in mappa solo i cargo ($(js "markers.size") navi, KIELER no), «Cargo ×» sotto il nastro, indirizzo $(js "location.search" | tr -d '"')"
  pill_click all
  "${AB[@]}" wait --fn "markers.has(211555000) && markers.has(247123450) && !/tipi=/.test(location.search)
    && document.getElementById('rb-all').getAttribute('aria-pressed') === 'true'" >/dev/null || fail "$name: clic su «Tutte»: KIELER non torna"
  ok "$name: clic vero su «Tutte» → di nuovo tutte ($(js "markers.size") navi)"
  # pannello dei filtri (punto 74): navi in mappa nella vista, tutte e ferme
  local in_view="(still => { const b = map.getBounds(); return [...markers.values()].filter(m => b.contains(m.marker.getLatLng())
    && (!still || AisLogic.isStill({ sog: m.props.sog, navStat: m.props.navStat }))).length; })"
  local n0 n1 lay
  n0=$(js "$in_view(false)"); n1=$(js "$in_view(true)")
  [ "$n1" -gt 0 ] && [ "$n1" -lt "$n0" ] || fail "$name: pannello: navi nella vista $n0, ferme $n1 (servono entrambe)"
  sel_click '#rb-panel'
  "${AB[@]}" wait --fn "fp.open && document.getElementById('fpanel').open && document.getElementById('fpanel').matches(':modal')
    && document.activeElement?.id === 'fpt-cargo'" >/dev/null || fail "$name: la pillola «Filtri» non apre il pannello modale col focus sul primo controllo"
  [ "$(js "document.getElementById('fp-apply').textContent")" = "\"Mostra $n0 navi\"" ] \
    || fail "$name: pannello: «$(js "document.getElementById('fp-apply').textContent")» invece di «Mostra $n0 navi»"
  lay=$(js "(() => { const d = document.getElementById('fpanel').getBoundingClientRect(), out = [];
    if ($phone ? Math.abs(d.width - innerWidth) > 1 : Math.abs(d.width - 380) > 1 || Math.abs(d.right - innerWidth) > 1) out.push('largo ' + Math.round(d.width) + ' fino a ' + Math.round(d.right));
    if (Math.abs(d.height - innerHeight) > 1) out.push('alto ' + Math.round(d.height));
    for (const id of ['fp-apply', 'fp-clear', 'fp-close']) { const r = document.getElementById(id).getBoundingClientRect();
      if (r.bottom > innerHeight + 0.5) out.push(id + ' fuori dallo schermo'); if (r.height < ($phone ? 44 : 40)) out.push(id + ' alto ' + Math.round(r.height)); }
    if ($phone && document.querySelector('#fpanel label').getBoundingClientRect().height < 44) out.push('righe sotto 44 px');
    return out.length ? '✗ ' + out.join('; ') : 'ok ' + Math.round(d.width) + '×' + Math.round(d.height) + ' px'; })()" | tr -d '"')
  case "$lay" in "✗"*) "${AB[@]}" screenshot "$OUT/$name-nastro-errore.png" >/dev/null || true; fail "$name: pannello: ${lay#✗ }" ;; esac
  sel_click '#fpm-0'
  "${AB[@]}" wait --fn "document.getElementById('fp-apply').textContent === 'Mostra $n1 ' + ($n1 === 1 ? 'nave' : 'navi')" >/dev/null \
    || fail "$name: pannello: bozza «Ferme» → «$(js "document.getElementById('fp-apply').textContent")» invece di $n1"
  "${AB[@]}" wait 500 >/dev/null
  "${AB[@]}" screenshot "$OUT/$name-filtri-pannello.png" >/dev/null
  [ "$(js "filter === null && markers.size")" != false ] || fail "$name: pannello: la bozza ha cambiato il filtro"
  sel_click '#fp-clear'
  "${AB[@]}" wait --fn "document.getElementById('fp-apply').textContent === 'Mostra $n0 navi' && fp.open" >/dev/null \
    || fail "$name: pannello: «Cancella tutto» → «$(js "document.getElementById('fp-apply').textContent")»"
  sel_click '#fpm-0'
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "!fp.open && !document.getElementById('fpanel').open && filter === null && document.activeElement?.id === 'rb-panel'" >/dev/null \
    || fail "$name: pannello: Esc non chiude senza applicare (filtro $(js "filterKey(filter)"), focus $(js "document.activeElement?.id"))"
  ok "$name: pannello $lay: «Mostra $n0 navi», bozza «Ferme» → $n1, «Cancella tutto» → $n0, Esc chiude senza applicare"
  sel_click '#rb-panel'
  "${AB[@]}" wait --fn "fp.open" >/dev/null || fail "$name: il pannello non si riapre"
  sel_click '#fpm-0'
  sel_click '#fp-apply'
  "${AB[@]}" wait --fn "!fp.open && filter?.moving === false && $in_view(false) === $n1 && document.getElementById('chip-moving')" >/dev/null \
    || fail "$name: pannello: dopo «Mostra» nella vista $(js "$in_view(false)") navi invece di $n1"
  ok "$name: clic vero su «Mostra» → nella vista $n1 navi, «Ferme ×» sotto il nastro"
  sel_click '#chip-moving'
  "${AB[@]}" wait --fn "filter === null && document.getElementById('chips').hidden && document.activeElement?.id === 'rb-panel'" >/dev/null \
    || fail "$name: «Ferme ×» non toglie il filtro (filtro $(js "filterKey(filter)"))"
  ok "$name: clic vero su «Ferme ×» → filtro tolto, riga dei filtri attivi nascosta, focus su «Filtri»"
  # revisione: con molti criteri attivi l'header non cresce oltre una riga di chip, «Filtri · N» si vede senza scorrere
  # il nastro, i risultati della ricerca si aprono sotto il campo (non sotto nastro e chip)
  js "(setFilter(parseFilter({ types: 'tanker', minSog: '5', maxSog: '20', seen: '15', moving: '0', hazard: '1', status: 'moored' })),
    document.getElementById('ribbon').scrollLeft = 0, true)" >/dev/null
  "${AB[@]}" wait 300 >/dev/null
  local tall
  tall=$(js "(() => { const h = document.querySelector('header').getBoundingClientRect(), c = document.getElementById('chips'), out = [];
    const chips = [...c.querySelectorAll('button')], row = chips[0].getBoundingClientRect().height;
    if (chips.length !== 7) out.push(chips.length + ' chip invece di 6 + «Cancella tutto»');
    if (c.getBoundingClientRect().height > row + 8) out.push('chip su più righe (' + Math.round(c.getBoundingClientRect().height) + ' px)');
    if ($phone && h.bottom > innerHeight * 0.36) out.push('header fino a ' + Math.round(h.bottom) + ' px (' + Math.round(100 * h.bottom / innerHeight) + ' %)');
    const p = document.getElementById('rb-panel').getBoundingClientRect(), r = document.getElementById('ribbon').getBoundingClientRect();
    const hit = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2)?.closest('button')?.id;
    if (p.right > r.right + 0.5 || hit !== 'rb-panel') out.push('«Filtri» non visibile (' + Math.round(p.left) + '-' + Math.round(p.right) + ', nastro fino a ' + Math.round(r.right) + ', sopra ' + hit + ')');
    if (document.getElementById('rb-panel').getAttribute('aria-label') !== 'Filtri, 6 attivi') out.push('nome di «Filtri»: ' + document.getElementById('rb-panel').getAttribute('aria-label'));
    return out.length ? '✗ ' + out.join('; ') : 'header fino a ' + Math.round(h.bottom) + ' px (' + Math.round(100 * h.bottom / innerHeight) + ' %), ' + chips.length + ' chip su una riga, «Filtri» visibile'; })()" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-nastro-criteri.png" >/dev/null
  case "$tall" in "✗"*) fail "$name: molti criteri: ${tall#✗ }" ;; esac
  ok "$name: 6 criteri attivi: $tall"
  "${AB[@]}" focus "#q" >/dev/null
  "${AB[@]}" keyboard type "GEMELLA" >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('results')).display !== 'none' && document.getElementById('results').textContent.length > 0" >/dev/null \
    || fail "$name: ricerca con il nastro: nessun risultato"
  local gap
  gap=$(js "Math.round(document.getElementById('results').getBoundingClientRect().top - document.getElementById('q').getBoundingClientRect().bottom)")
  [ "$gap" -ge 0 ] && [ "$gap" -le 8 ] || { "${AB[@]}" screenshot "$OUT/$name-nastro-errore.png" >/dev/null || true; fail "$name: risultati della ricerca $gap px sotto il campo (al più 8)"; }
  ok "$name: risultati della ricerca $gap px sotto il campo, anche con nastro e chip"
  "${AB[@]}" fill "#q" "" >/dev/null
  "${AB[@]}" press Escape >/dev/null
  js "(setFilter(null), document.getElementById('q').blur(), true)" >/dev/null
  if [ "$phone" != true ]; then
    js "(select(247123450), true)" >/dev/null
    "${AB[@]}" wait 500 >/dev/null
    local vis
    vis=$(js "(() => { document.getElementById('ribbon').scrollLeft = 0; const p = document.getElementById('rb-panel').getBoundingClientRect();
      const hit = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2)?.closest('button')?.id;
      return hit === 'rb-panel' ? 'ok' : 'sopra «Filtri» c\'è ' + hit; })()" | tr -d '"')
    [ "$vis" = ok ] || fail "$name: scheda aperta: $vis"
    "${AB[@]}" press Escape >/dev/null
    ok "$name: con la scheda aperta «Filtri» è visibile senza scorrere il nastro"
  fi
  pill_click still
  "${AB[@]}" wait --fn "markers.has(247555001) && !markers.has(247123450) && !markers.has(211555000)
    && [...markers.values()].every(m => AisLogic.isStill({ sog: m.props.sog, navStat: m.props.navStat }))" >/dev/null \
    || fail "$name: clic su «Ferme»: in mappa $(js "[...markers.keys()].join(',')")"
  ok "$name: clic vero su «Ferme» → solo navi ferme ($(js "[...markers.keys()].join(', ')" | tr -d '"'))"
  pill_click still
  "${AB[@]}" wait --fn "markers.has(247123450) && filter === null" >/dev/null || fail "$name: secondo clic su «Ferme»: filtro $(js "filterKey(filter)")"
  # integrazione con il lotto B: «★ Le mie navi» senza preferite → nessuna nave e nessuna vista; nel pannello «Nessuna nave
  # con questi filtri» (0); il chip «Solo le mie navi ×» lo toglie
  [ "$(js "favs.size")" = 0 ] || fail "$name: preferite già salvate prima del nastro ($(js "favs.size"))"
  local bbox0
  sel_click '#rb-fav'
  "${AB[@]}" wait --fn "favOnly && markers.size === 0 && document.getElementById('rb-fav').getAttribute('aria-pressed') === 'true'
    && document.getElementById('chip-fav')?.getAttribute('aria-label') === 'Togli il filtro: Solo le mie navi'
    && localStorage.getItem('boatradar:filtri') === 'v=2&fav=1'" >/dev/null \
    || fail "$name: clic su «★ Le mie navi»: favOnly $(js "favOnly"), in mappa $(js "markers.size")"
  bbox0=$(js "performance.getEntriesByType('resource').filter(e => /locations\\?bbox=/.test(e.name)).length")
  js "tick().then(() => true)" >/dev/null
  [ "$(js "performance.getEntriesByType('resource').filter(e => /locations\\?bbox=/.test(e.name)).length")" = "$bbox0" ] \
    || fail "$name: con «Solo le mie navi» la pagina chiede ancora la vista"
  [ "$(js "/fav/.test(location.search)")" = false ] || fail "$name: «Solo le mie navi» nell'indirizzo ($(js "location.search"))"
  sel_click '#rb-panel'
  "${AB[@]}" wait --fn "fp.open && document.getElementById('fp-fav').checked
    && document.getElementById('fp-apply').textContent === 'Nessuna nave con questi filtri'" >/dev/null \
    || fail "$name: pannello con «Solo le mie navi» senza preferite: «$(js "document.getElementById('fp-apply').textContent")»"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "!fp.open" >/dev/null || fail "$name: Esc non chiude il pannello"
  sel_click '#chip-fav'
  "${AB[@]}" wait --fn "!favOnly && markers.has(247123450) && document.getElementById('chips').hidden" >/dev/null \
    || fail "$name: «Solo le mie navi ×» non lo toglie (favOnly $(js "favOnly"))"
  ok "$name: clic vero su «★ Le mie navi» senza preferite → nessuna nave né vista, pannello «Nessuna nave con questi filtri», «Solo le mie navi ×» lo toglie"
  # link con ?tipi=pleasure: solo KIELER (diporto), anche con il filtro salvato vuoto
  "${AB[@]}" open "${URL}?tipi=pleasure" >/dev/null || fail "$name: la pagina con ?tipi=pleasure non si apre"
  "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.has(211555000) && !markers.has(247123450)
    && [...markers.keys()].every(m => AisLogic.typeOf(meta.get(m)?.shipType).key === 'pleasure')
    && document.getElementById('rb-pleasure').getAttribute('aria-pressed') === 'true'" >/dev/null \
    || fail "$name: ?tipi=pleasure: in mappa $(js "typeof markers !== 'undefined' && [...markers.keys()].join(',')")"
  ok "$name: aperta con ?tipi=pleasure → solo KIELER, «Diporto» premuta"
  # la × della scheda resta libera con il nastro (soprattutto su telefono, header più alto)
  js "(setFilter(null), document.getElementById('legend').open = false, select(211555000), true)" >/dev/null
  "${AB[@]}" wait 700 >/dev/null
  local cl
  cl=$(js "(() => { const c = document.getElementById('close').getBoundingClientRect(), hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
    return hit?.id === 'close' ? 'ok' : 'sopra la × c\'è ' + (hit?.id || hit?.className || 'niente'); })()" | tr -d '"')
  [ "$cl" = ok ] || { "${AB[@]}" screenshot "$OUT/$name-nastro-errore.png" >/dev/null || true; fail "$name: nastro: $cl"; }
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "document.getElementById('panel').style.display === 'none'" >/dev/null || fail "$name: nastro: Esc non chiude la scheda"
  ok "$name: con il nastro la × della scheda è libera"
  js "(localStorage.removeItem('boatradar:filtri'), true)" >/dev/null
  "${AB[@]}" open "$URL" >/dev/null || fail "$name: la pagina non si riapre dopo il nastro"
  "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 0" >/dev/null || fail "$name: dopo il nastro nessuna nave"
}

# --- etichette con i nomi (lotto C, media-4, punti 30, 60, 77) --------------------------------------------------------
# Solo con il server locale (navi note), a 1280 e 390, dopo i simboli. Rettangoli delle etichette disegnate in px del
# contenitore della mappa: punto del marker + options.label (x, y, w, h).
LABEL_RECTS="[...markers].filter(([, m]) => m.marker.options.label).map(([mmsi, m]) => { const p = map.latLngToContainerPoint(m.marker.getLatLng()), l = m.marker.options.label;
  return { mmsi, x: p.x + l.x, y: p.y + l.y, w: l.w, h: l.h, text: l.lines.join(' / ') }; })"
labels_check() {
  local name="$1" got
  js "(localStorage.removeItem('boatradar:etichette'), true)" >/dev/null
  [ "$(js "labels.on && document.getElementById('labels').checked")" = true ] || fail "$name: etichette non accese di default"
  # Venezia a zoom 14: LAGUNA PRIMA con il suo nome; screenshot con l'animazione accesa (nessuna scia del testo)
  js "map.setView(markers.get(247123450)?.marker.getLatLng() || [45.4312, 12.3355], 14, { animate: false }), true" >/dev/null
  "${AB[@]}" wait --fn "markers.get(247123450)?.marker.options.label?.lines[0] === 'LAGUNA PRIMA'" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-etichette-errore.png" >/dev/null || true
         fail "$name: etichette: LAGUNA PRIMA senza il nome a zoom 14 ($(js "JSON.stringify({ stats: labels.stats, label: markers.get(247123450)?.marker.options.label, zoom: map.getZoom() })"))"; }
  "${AB[@]}" wait 2500 >/dev/null   # la nave scorre (animazione accesa) con il nome attaccato
  "${AB[@]}" screenshot "$OUT/$name-etichette-z14.png" >/dev/null
  ok "$name: etichette: LAGUNA PRIMA con il nome a zoom 14 ($(js "JSON.stringify(markers.get(247123450).marker.options.label)" | tr -d '\\')), animazione $(js "anim.enabled"): screenshot $name-etichette-z14.png"
  # Genova a zoom 14: le due GEMELLA (10 m, stesso nome) → una sola etichetta
  js "(closePanel(), map.setView([44.42005, 8.9], 14, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait --fn "markers.has(247555001) && markers.has(247555002) && !labels.timer && labels.stats.runs > 0
    && [247555001, 247555002].some(m => markers.get(m).marker.options.label)" >/dev/null \
    || fail "$name: etichette: le GEMELLA a Genova senza etichetta ($(js "JSON.stringify(labels.stats)"))"
  got=$(js "[247555001, 247555002].filter(m => markers.get(m).marker.options.label).length")
  [ "$got" = 1 ] || fail "$name: etichette: le due GEMELLA sovrapposte hanno $got etichette invece di 1"
  ok "$name: etichette: le due GEMELLA a 10 m → una sola etichetta"
  # 30 navi finte con un nome nello stesso punto (come il punto 10): nessuna coppia di etichette disegnate sovrapposta
  js "(() => { const m = document.getElementById('map').getBoundingClientRect(), c = map.latLngToContainerPoint([44.42005, 8.9]);
    for (let i = 0; i < 30; i++) {
      const mmsi = 990000100 + i, ll = map.containerPointToLatLng([c.x + 120 + (i % 6) * 3, c.y + 60 + Math.floor(i / 6) * 3]);
      meta.set(mmsi, { name: 'AFFOLLATA ' + i, shipType: 70 });
      const marker = new ShipMarker(ll, { renderer, ...STYLE.normal, fillColor: '#888', fillOpacity: 0.9 }).setSymbol({ heading: null }).addTo(map);
      markers.set(mmsi, { marker, props: { mmsi, sog: 1, cog: (i * 40) % 360 }, track: [] });
    }
    labels.stats.runs = 0; requestLabels(); return true; })()" >/dev/null
  "${AB[@]}" wait --fn "labels.stats.runs > 0 && !labels.timer" >/dev/null || fail "$name: etichette: nessun calcolo con le navi affollate"
  got=$(js "(() => { const r = $LABEL_RECTS, bad = [];
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i], b = r[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) bad.push(a.text + ' × ' + b.text); }
    const crowd = r.filter(x => x.mmsi >= 990000100 && x.mmsi < 990000130).length;
    return bad.length ? '✗ ' + bad.join('; ') : 'ok ' + r.length + ' etichette, ' + crowd + ' delle 30 affollate'; })()" | tr -d '"')
  "${AB[@]}" screenshot "$OUT/$name-etichette-affollate.png" >/dev/null
  case "$got" in ok*) ;; *) fail "$name: etichette sovrapposte: ${got#✗ } (screenshot $name-etichette-affollate.png)" ;; esac
  ok "$name: etichette: 30 navi nello stesso punto, nessuna coppia sovrapposta (${got#ok }; screenshot $name-etichette-affollate.png)"
  js "(() => { for (let i = 0; i < 30; i++) { const m = markers.get(990000100 + i); if (m) { m.marker.remove(); markers.delete(990000100 + i); } } requestLabels(); return true; })()" >/dev/null
  # clic vero sulle GEMELLA e sulla seconda riga del popup → la sua etichetta c'è (sempre visibile, in grassetto giallo)
  local twin
  twin=$(js "(() => { const r = document.getElementById('map').getBoundingClientRect(), p = map.latLngToContainerPoint(markers.get(247555001).marker.getLatLng());
    return Math.round(r.left + p.x) + ' ' + Math.round(r.top + p.y); })()" | tr -d '"')
  # shellcheck disable=SC2086
  click_at $twin
  "${AB[@]}" wait --fn "document.querySelectorAll('.leaflet-popup.pick .pickrow').length === 2" >/dev/null \
    || fail "$name: etichette: il clic sulle GEMELLA ($twin) non apre il popup con 2 righe"
  "${AB[@]}" wait 500 >/dev/null
  local sx sy
  read -r sx sy <<<"$(js "(() => { const b = document.querySelectorAll('.leaflet-popup.pick .pickrow')[1], r = b.getBoundingClientRect();
    return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()" | tr -d '"')"
  click_at "$sx" "$sy"
  "${AB[@]}" wait --fn "selected === 247555002 && !labels.timer && markers.get(247555002).marker.options.label?.lines[0] === 'GEMELLA'" >/dev/null \
    || fail "$name: etichette: la GEMELLA scelta (247555002) senza etichetta ($(js "JSON.stringify({ selected, l: markers.get(247555002)?.marker.options.label })"))"
  ok "$name: etichette: clic vero sulla seconda GEMELLA → scheda e la sua etichetta ($(js "[247555001, 247555002].filter(m => markers.get(m).marker.options.label).join(', ')" | tr -d '"'))"
  "${AB[@]}" screenshot "$OUT/$name-etichette-scelta.png" >/dev/null
  # zoom 12, scheda chiusa: nessuna facoltativa (le GEMELLA, 80 m, no)
  js "(closePanel(), map.setView([44.42005, 8.9], 12, { animate: false }), true)" >/dev/null
  "${AB[@]}" wait --fn "map.getZoom() === 12 && !labels.timer && labels.stats.runs > 0 && !markers.get(247555001)?.marker.options.label && !markers.get(247555002)?.marker.options.label" >/dev/null \
    || fail "$name: etichette: a zoom 12 le GEMELLA hanno ancora l'etichetta"
  got=$(js "[...markers].filter(([mmsi, m]) => m.marker.options.label && AisLogic.labelClass({ selected: mmsi === selected, fav: favs.has(mmsi),
    length: meta.get(mmsi)?.length ?? m.props?.length, shipType: meta.get(mmsi)?.shipType, moving: m.props?.sog > 0.5 && m.props?.sog < 102.3 }) === 'optional').length")
  [ "$got" = 0 ] || fail "$name: etichette: a zoom 12 $got etichette facoltative"
  ok "$name: etichette: a zoom 12 nessuna facoltativa"
  # clic vero sulla riga «Nomi delle navi» (≥ 44 px a 390) → nessuna etichetta, scelta salvata; un secondo clic le riaccende
  js "map.setView(markers.get(247123450)?.marker.getLatLng() || [45.4312, 12.3355], 14, { animate: false }), true" >/dev/null
  "${AB[@]}" wait --fn "markers.get(247123450)?.marker.options.label && !labels.timer" >/dev/null || fail "$name: etichette: LAGUNA PRIMA senza nome prima dell'interruttore"
  if [ "$(js "document.getElementById('legend').open")" != true ]; then
    click_el "$name" "#legend > summary" 0 || fail "$name: etichette: titolo della legenda: $CLICK_WHY"
    "${AB[@]}" wait --fn "document.getElementById('legend').open" >/dev/null || fail "$name: etichette: la legenda non si apre"
  fi
  local bh
  click_el "$name" "#legend label:has(#labels)" 44 || fail "$name: etichette: riga «Nomi delle navi»: $CLICK_WHY"
  bh="$CLICK_H"
  "${AB[@]}" wait --fn "!labels.on && !labels.timer && ![...markers.values()].some(m => m.marker.options.label)
    && JSON.parse(localStorage.getItem('boatradar:etichette')).on === false" >/dev/null \
    || fail "$name: etichette: il clic su «Nomi delle navi» non le spegne"
  click_el "$name" "#legend label:has(#labels)" 44 || fail "$name: etichette: riga «Nomi delle navi» (secondo clic): $CLICK_WHY"
  "${AB[@]}" wait --fn "labels.on && !labels.timer && markers.get(247123450)?.marker.options.label" >/dev/null \
    || fail "$name: etichette: il secondo clic su «Nomi delle navi» non le riaccende"
  ok "$name: etichette: clic veri sulla riga «Nomi delle navi» (alta $bh px) → spente e salvate, poi riaccese"
  js "(document.getElementById('legend').open = false, localStorage.removeItem('boatradar:etichette'), true)" >/dev/null
}

# --- diretta e salute (gruppo 5, lotto A, punti 54, 34) ---------------------
# stream_check (solo server locale, con STREAM_PUSH_MS 2000 di smoke-server.js): dopo un giro la diretta è aperta su
# /api/stream (live.es); entro 25 s un evento delta sposta LAGUNA PRIMA (i messaggi si ripetono ogni 20 s); nei 2 giri dopo
# nessuna /locations?bbox (window.fetch avvolto) e « · in diretta» nella riga di stato; con /api/stream bloccato
# (network route --abort) e la connessione chiusa da script come un errore il giro dopo chiede /locations?…&since= (polling).
stream_check() {
  local name="$1" got
  # notice_check ha tolto la rete (errore della diretta → nuovo tentativo fra 30 s): da qui subito
  js "(closePanel(), live.retryAt = 0, live.fails = 0, map.setView([45.4312, 12.3355], 12, { animate: false }), true)" >/dev/null
  js "(tick(), true)" >/dev/null
  "${AB[@]}" wait --fn "live.state === 'on' && /\/api\/stream\?bbox=.*&since=\d+&boot=/.test(live.es?.url || '')" >/dev/null \
    || fail "$name: diretta: non si apre ($(js "JSON.stringify({ state: live.state, stats: live.stats, offer: [...liveOffer], wv: !!worldView && worldView.format })"))"
  ok "$name: diretta aperta: $(js "live.es.url.replace(/since=\d+/, 'since=…')" | tr -d '"')"
  local ev0 ts0
  ev0=$(js "live.stats.events"); ts0=$(js "lastFix(markers.get(247123450))?.ts || 0")
  "${AB[@]}" wait --fn "live.stats.events > $ev0 && (lastFix(markers.get(247123450))?.ts || 0) > $ts0" >/dev/null \
    || fail "$name: diretta: nessun delta con LAGUNA PRIMA in 25 s ($(js "JSON.stringify(live.stats)"))"
  ok "$name: diretta: un evento delta sposta LAGUNA PRIMA ($(js "JSON.stringify(live.stats)"))"
  got=$(js "(async () => { const f = window.fetch, seen = []; window.fetch = (u, o) => (seen.push(String(u)), f(u, o));
    try { await tick(); await tick(); } finally { window.fetch = f; }
    return seen.filter(u => u.includes('/locations?bbox')).length + ' ' + seen.length; })()" | tr -d '"')
  [ "${got%% *}" = 0 ] || fail "$name: diretta: ${got%% *} richieste /locations?bbox in 2 giri con la diretta attiva"
  [[ "$(js "document.getElementById('status').textContent")" == *" · in diretta"* ]] || fail "$name: diretta: niente « · in diretta» nella riga di stato"
  ok "$name: diretta: 2 giri senza /locations?bbox (${got#* } richieste in tutto) e « · in diretta» nella riga di stato"
  "${AB[@]}" network route "**/api/stream**" --abort >/dev/null || fail "$name: diretta: non riesco a bloccare /api/stream"
  js "(live.es.close(), live.es.onerror?.({ type: 'error' }), true)" >/dev/null
  [ "$(js "live.state")" = '"off"' ] || fail "$name: diretta: dopo l'errore lo stato è $(js "live.state")"
  got=$(js "(async () => { const f = window.fetch, seen = []; window.fetch = (u, o) => (seen.push(String(u)), f(u, o));
    try { await tick(); } finally { window.fetch = f; }
    return seen.filter(u => u.includes('/locations?bbox')).join(' '); })()" | tr -d '"')
  [[ "$got" == *"&since="* ]] || fail "$name: diretta: dopo l'errore il giro non chiede il delta («$got»)"
  "${AB[@]}" network unroute "**/api/stream**" >/dev/null || true
  ok "$name: diretta: errore → chiusa, il giro dopo chiede il delta (/locations?…&since=)"
}
# health_check: clic vero su «Stato del server» in legenda (summary ≥ 44 px a 390) → una /api/status (window.fetch avvolto),
# grafico con role="img" e «messaggi al minuto»; chiuso → nessuna /api/status in 2 giri.
health_check() {
  local name="$1" got
  js "(() => { if (!window.__healthFetch) { const f = window.fetch; window.__healthFetch = [];
    window.fetch = function (i) { const u = String(i && i.url || i); if (/\/api\/status$/.test(u)) window.__healthFetch.push(u); return f.apply(this, arguments); }; }
    window.__healthFetch.length = 0; document.getElementById('legend').open = true; return true; })()" >/dev/null
  local sh
  click_el "$name" "#health-sum" 44 || fail "$name: salute: «Stato del server»: $CLICK_WHY"
  sh="$CLICK_H"
  "${AB[@]}" wait --fn "health.open && window.__healthFetch.length === 1 && /messaggi al minuto/.test(document.getElementById('health-body').textContent)
    && document.querySelector('#health-chart[role=img]')?.getAttribute('aria-label')?.startsWith('Messaggi al minuto')" >/dev/null \
    || fail "$name: salute: aperto senza dati ($(js "JSON.stringify({ open: health.open, n: window.__healthFetch.length, t: document.getElementById('health-body').textContent })"))"
  "${AB[@]}" screenshot "$OUT/$name-salute.png" >/dev/null
  ok "$name: salute: clic vero su «Stato del server» (alto $sh px) → una /api/status: $(js "document.getElementById('health-body').textContent.slice(0, 90)" | tr -d '"')…"
  # aperto, la legenda può essere scorsa: di nuovo il punto del titolo (click_el lo rimisura)
  click_el "$name" "#health-sum" 44 || fail "$name: salute: «Stato del server» (secondo clic): $CLICK_WHY"
  "${AB[@]}" wait --fn "!health.open" >/dev/null || fail "$name: salute: il secondo clic arriva sul titolo ma non lo chiude"
  got=$(js "(async () => { window.__healthFetch.length = 0; await tick(); await tick(); return window.__healthFetch.length; })()")
  [ "$got" = 0 ] || fail "$name: salute: chiuso, $got richieste /api/status in 2 giri"
  ok "$name: salute: chiuso → nessuna /api/status in 2 giri (screenshot $name-salute.png)"
  js "(document.getElementById('legend').open = false, true)" >/dev/null
}

# sources_check (gruppo 6, lotto A): attribuzione della mappa dalle fonti attive del server (smoke-server: solo aisstream) più
# Fintraffic del Baltico, al più 2 righe a 390 px; riga «Fonti» della legenda con i link; dopo health_check le righe delle fonti
# in «Stato del server» (sources_health_check).
sources_check() {
  local name="$1" got
  "${AB[@]}" wait --fn "credits.sources && credits.sources.includes('aisstream')" >/dev/null \
    || fail "$name: fonti: il server non dichiara aisstream ($(js "JSON.stringify(credits)"))"
  got=$(js "(() => { const a = document.querySelector('.leaflet-control-attribution'), t = a.textContent, cs = getComputedStyle(a);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2, inner = a.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const lines = Math.round(inner / lh);
    if (!/© OpenStreetMap/.test(t) || !/AIS: aisstream\.io, Fintraffic \/ digitraffic\.fi \(CC BY 4\.0\)/.test(t) || /Open Waters/.test(t)) return 'testo: ' + t;
    if (innerWidth <= 640 && lines > 2) return 'attribuzione su ' + lines + ' righe a ' + innerWidth + ' px';
    return 'ok ' + lines; })()" | tr -d '"')
  [[ "$got" == ok* ]] || fail "$name: fonti: $got"
  local lines="${got#ok }"
  js "(document.getElementById('legend').open = true, document.getElementById('sources-line').scrollIntoView({ block: 'nearest' }), true)" >/dev/null
  got=$(js "(() => { const l = document.getElementById('sources-line'), a = [...l.querySelectorAll('a')];
    const r = l.getBoundingClientRect(), e = document.elementFromPoint(r.left + 10, r.top + r.height / 2);
    return /^Fonti dei dati AIS: aisstream\.io · Fintraffic \/ digitraffic\.fi \(CC BY 4\.0\)\.$/.test(l.textContent)
      && a.length === 2 && a.every(x => x.rel === 'noopener' && x.href.startsWith('https://')) && l.contains(e) ? 'ok' : l.textContent + ' | ' + a.length + ' | ' + (e?.id || e?.tagName); })()" | tr -d '"')
  [ "$got" = ok ] || fail "$name: fonti: riga «Fonti» della legenda: $got"
  "${AB[@]}" screenshot "$OUT/$name-fonti.png" >/dev/null
  js "(document.getElementById('legend').open = false, true)" >/dev/null
  ok "$name: fonti: attribuzione «AIS: aisstream.io, Fintraffic…» su $lines righe, riga «Fonti» con 2 link in legenda (screenshot $name-fonti.png)"
}
sources_health_check() {
  local name="$1" got
  js "(() => { document.getElementById('legend').open = true; const b = document.getElementById('health-box'); b.open = true;
    b.dispatchEvent(new Event('toggle')); return true; })()" >/dev/null
  "${AB[@]}" wait --fn "document.querySelector('#health-sources li')" >/dev/null \
    || fail "$name: fonti: nessuna riga delle fonti in «Stato del server» ($(js "document.getElementById('health-body').textContent.slice(0, 200)"))"
  got=$(js "[...document.querySelectorAll('#health-sources li')].map(l => l.textContent).join(' | ')" | tr -d '"')
  [[ "$got" == "aisstream: attiva · "*"msg/min"* ]] || fail "$name: fonti: «Stato del server»: $got"
  # le righe delle fonti nell'inquadratura (la legenda scorre: QA del lotto A)
  got=$(js "(() => { const u = document.getElementById('health-sources'); u.scrollIntoView({ block: 'center' }); const r = u.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && u.contains(document.elementFromPoint(r.left + 10, r.top + Math.min(8, r.height / 2))) ? 'ok' : Math.round(r.top) + '-' + Math.round(r.bottom); })()" | tr -d '"')
  [ "$got" = ok ] || fail "$name: fonti: righe delle fonti fuori dall'inquadratura ($got)"
  "${AB[@]}" screenshot "$OUT/$name-salute-fonti.png" >/dev/null
  js "(() => { const b = document.getElementById('health-box'); b.open = false; b.dispatchEvent(new Event('toggle'));
    document.getElementById('legend').open = false; return true; })()" >/dev/null
  ok "$name: fonti: «Stato del server» → $got (screenshot $name-salute-fonti.png)"
}

# --- controlli per ogni dimensione ----------------------------------------
check() {
  local name="$1" w="$2" h="$3"
  "${AB[@]}" set viewport "$w" "$h" >/dev/null
  "${AB[@]}" open "$URL" >/dev/null || fail "$name: la pagina non si apre"
  "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 0" >/dev/null \
    || fail "$name: nessuna nave in mappa (Leaflet caricato? $(js "typeof L") · stato: $(js "document.getElementById('status')?.textContent"))"
  ok "$name: $(js "markers.size") navi in mappa"
  # punto 85: Leaflet 1.9.4 della repo, con il suo CSS applicato (con unpkg.com bloccato)
  local lf
  lf=$(js "(() => { const p = document.querySelector('.leaflet-pane');
    return (window.L && L.version) + ' ' + (p && getComputedStyle(p).position) + ' '
      + performance.getEntriesByType('resource').filter(e => /unpkg\\.com/.test(e.name)).length; })()" | tr -d '"')
  [ "$lf" = "1.9.4 absolute 0" ] || fail "$name: Leaflet locale non caricato o CSS non applicato (versione, .leaflet-pane, richieste a unpkg: $lf)"
  ok "$name: Leaflet $(cut -d' ' -f1 <<<"$lf") da vendor/leaflet/, CSS applicato, nessuna richiesta a unpkg.com"

  # nave da aprire: quella della fixture di esempio se c'è, altrimenti la prima ricevuta
  local mmsi
  mmsi=$(js "markers.has(247123450) ? 247123450 : markers.keys().next().value")
  js "map.setView(markers.get($mmsi).marker.getLatLng(), 12, { animate: false }), true" >/dev/null
  "${AB[@]}" wait 300 >/dev/null
  local point
  point=$(js "(() => { const r = document.getElementById('map').getBoundingClientRect();
    const p = map.latLngToContainerPoint(markers.get($mmsi).marker.getLatLng());
    return Math.round(r.left + p.x) + ' ' + Math.round(r.top + p.y); })()" | tr -d '"')
  # clic vero del mouse sul simbolo della nave (non una chiamata diretta a select())
  "${AB[@]}" mouse move $point >/dev/null
  "${AB[@]}" mouse down >/dev/null
  "${AB[@]}" mouse up >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none'
    && document.getElementById('content').textContent.includes('$mmsi')" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-errore.png" >/dev/null || true; fail "$name: il clic sulla nave $mmsi non apre la scheda (screenshot in $OUT/)"; }
  [ "$(js "!document.querySelector('.leaflet-popup.pick')")" = true ] || fail "$name: il clic sulla nave $mmsi apre il popup di scelta invece della scheda"
  ok "$name: il clic sulla nave $mmsi apre la scheda ($(js "document.querySelector('#panel-head h2')?.textContent || ''"))"
  "${AB[@]}" screenshot "$OUT/$name.png" >/dev/null

  # scheda nave (lotto B, punti 27, 44, 46, 23): LAGUNA PRIMA della fixture, con i dati statici arrivati da /api/vessel,
  # ha dopo il nominativo il gruppo «Viaggio (dichiarato dalla nave, …)» e poi «Movimento», «Bandiera» Italia, decimali con la
  # virgola e nessun «—» (i mancanti sono «n.d.»); il prossimo porto si vede senza scorrere (su telefono con la scheda a
  # metà). Solo con il server locale (dati noti). Screenshot della scheda com'è aperta, senza scorrere.
  if [ -z "${SMOKE_URL:-}" ] && [ "$mmsi" = 247123450 ]; then
    "${AB[@]}" wait --fn "document.getElementById('content').textContent.includes('Viaggio (dichiarato dalla nave')" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-scheda-errore.png" >/dev/null || true; fail "$name: la scheda di LAGUNA PRIMA non ha il gruppo «Viaggio»"; }
    # revisione del lotto A, 12: su telefono la scheda sale con una transizione; si misura solo a scheda ferma (nessuna
    # animazione CSS in corso su #panel e la sua cima uguale per 3 letture di fila), altrimenti la riga del prossimo
    # porto può risultare ancora sotto il bordo dello schermo
    js "(window.__panelStill = { top: null, same: 0 }, true)" >/dev/null
    "${AB[@]}" wait --fn "(() => { const p = document.getElementById('panel'), s = window.__panelStill;
      const top = Math.round(p.getBoundingClientRect().top * 10) / 10, busy = (p.getAnimations?.() || []).some(a => a.playState === 'running');
      s.same = !busy && top === s.top ? s.same + 1 : 0; s.top = top; return s.same >= 2; })()" >/dev/null \
      || fail "$name: la scheda non smette di muoversi (cima $(js "window.__panelStill.top"))"
    local card
    card=$(js "(() => { const c = document.getElementById('content'), t = c.textContent;
      const rows = [...c.querySelectorAll('#facts tr')], rowOf = k => rows.find(r => r.cells[0]?.textContent === k);
      const flag = rowOf('Bandiera')?.cells[1]?.textContent;
      const heads = [...c.querySelectorAll('#facts tbody > tr.group > th')];
      const group = heads.find(h => /^Viaggio \\(dichiarato dalla nave, /.test(h.textContent));
      const moving = heads.find(h => h.textContent === 'Movimento');
      if (t.includes('—')) return 'trovato «—» nella scheda';
      if (flag !== 'Italia') return 'Bandiera: ' + flag;
      if (!group) return 'nessun gruppo «Viaggio»: ' + heads.map(h => h.textContent).join(', ');
      if (!moving) return 'nessun gruppo «Movimento»';
      if (heads.some(h => h.getAttribute('scope') !== 'rowgroup' || h.colSpan !== 2)) return 'titolo di gruppo senza scope=rowgroup e colspan 2';
      const bodies = [...c.querySelectorAll('#facts tbody')], at = el => bodies.indexOf(el.closest('tbody'));
      if (!(at(rowOf('Nominativo')) < at(group) && at(group) < at(moving))) return 'ordine: Nominativo, Viaggio, Movimento';
      for (const k of ['Prossimo porto', 'ETA', 'Pescaggio']) if (!rowOf(k) || at(rowOf(k)) !== at(group)) return k + ' fuori dal gruppo Viaggio';
      for (const k of ['Velocità / Rotta', 'Stato', 'Ultimo segnale']) if (at(rowOf(k)) !== at(moving)) return k + ' fuori dal gruppo Movimento';
      if (!/\\d{4}/.test(rowOf('ETA').cells[1].textContent)) return 'ETA senza anno';
      if (/\\d\\.\\d/.test(rowOf('Velocità / Rotta').cells[1].textContent)) return 'velocità con il punto decimale';
      // la destinazione si vede senza scorrere (su telefono con la scheda a metà altezza)
      for (let e = document.getElementById('facts'); e; e = e.parentElement) if (e.scrollTop) return 'scheda già scorsa';
      const r = rowOf('Prossimo porto').getBoundingClientRect(), pr = document.getElementById('panel').getBoundingClientRect();
      const hdr = document.querySelector('header')?.getBoundingClientRect().bottom || 0;
      if (r.top < Math.max(pr.top, hdr) || r.bottom > Math.min(pr.bottom, innerHeight))
        return 'Prossimo porto fuori vista senza scorrere (riga ' + Math.round(r.top) + '-' + Math.round(r.bottom) + ', scheda '
          + Math.round(pr.top) + '-' + Math.round(Math.min(pr.bottom, innerHeight)) + ')';
      return 'ok ' + group.textContent + ' · ' + rowOf('Prossimo porto').cells[1].textContent; })()" | tr -d '"')
    case "$card" in ok*) ;; *) "${AB[@]}" screenshot "$OUT/$name-scheda-errore.png" >/dev/null || true; fail "$name: scheda: $card (screenshot in $OUT/)" ;; esac
    "${AB[@]}" wait 200 >/dev/null
    "${AB[@]}" screenshot "$OUT/$name-scheda.png" >/dev/null
    ok "$name: scheda di LAGUNA PRIMA con «${card#ok }» in vista senza scorrere, gruppi Viaggio e Movimento, bandiera Italia, ETA con l'anno e nessun «—»"

    # punto 76: /api/vessel tenuto in sospeso finché la verifica non lo rilascia (window.__rilascia; fetch della pagina
    # avvolta: agent-browser non sa ritardare una route; niente timer, così un giro lento non fa arrivare i dati prima del
    # controllo) e dati statici di LAGUNA PRIMA dimenticati: la scheda riaperta mostra le barre grigie (Dimensioni, IMO,
    # Nominativo, Viaggio; il tipo può arrivare dalla vista; #facts aria-busy), la velocità subito e la × libera; poi,
    # rilasciata la richiesta, i dati. Screenshot $name-scheda-caricamento.png
    js "(() => { if (!window.__fetchVero) { const f = window.__fetchVero = window.fetch, held = window.__sospese = [];
        window.__rilascia = () => { while (held.length) held.shift()(); return true; };
        window.fetch = (u, o) => (/\\/vessel\\?/.test(String(u)) ? new Promise(r => held.push(r)).then(() => f(u, o)) : f(u, o)); }
      meta.set($mmsi, { name: meta.get($mmsi)?.name }); detailState.delete($mmsi); select($mmsi); return true; })()" >/dev/null
    local sk
    sk=$(js "(() => { const f = document.getElementById('facts'), out = [], rows = [...f.querySelectorAll('tr')];
      const cellOf = k => rows.find(r => r.cells[0]?.textContent === k)?.cells[1];
      if (f.getAttribute('aria-busy') !== 'true') out.push('#facts senza aria-busy');
      if (!window.__sospese?.length) out.push('nessuna richiesta /api/vessel in sospeso');
      for (const k of ['Dimensioni', 'IMO', 'Nominativo', 'Prossimo porto']) if (!cellOf(k)?.querySelector('.sk')) out.push(k + ' senza barra');
      if (cellOf('IMO')?.textContent !== 'in caricamento') out.push('IMO: «' + cellOf('IMO')?.textContent + '» per i lettori di schermo');
      if (!/kn/.test(cellOf('Velocità / Rotta')?.textContent || '')) out.push('velocità non subito');
      const c = document.getElementById('close').getBoundingClientRect(), hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
      if (hit?.id !== 'close') out.push('sopra la × c\'è ' + (hit?.id || hit?.tagName));
      return out.length ? out.join('; ') : 'ok ' + f.querySelectorAll('.sk').length + ' barre'; })()" | tr -d '"')
    "${AB[@]}" screenshot "$OUT/$name-scheda-caricamento.png" >/dev/null
    local restore="(window.fetch = window.__fetchVero, window.__rilascia(), delete window.__fetchVero, delete window.__rilascia, delete window.__sospese, true)"
    case "$sk" in ok*) ;; *) js "$restore" >/dev/null; fail "$name: scheda in caricamento: $sk (screenshot in $OUT/)" ;; esac
    js "(window.fetch = window.__fetchVero, window.__rilascia())" >/dev/null
    "${AB[@]}" wait --fn "!document.querySelector('#facts .sk') && document.getElementById('facts').getAttribute('aria-busy') === 'false'
      && document.getElementById('content').textContent.includes('Viaggio (dichiarato dalla nave')" >/dev/null \
      || { js "$restore" >/dev/null; fail "$name: dopo /api/vessel rilasciato la scheda non si completa"; }
    js "$restore" >/dev/null
    ok "$name: /api/vessel in sospeso → scheda con ${sk#ok } (aria-busy), velocità subito, × libera; rilasciato → i dati e aria-busy false"
  fi

  # × della scheda: almeno 44×44 px, raggiungibile con un clic vero anche con una riga di stato lunga
  # (l'header non deve coprirla), e dopo la chiusura il focus resta su un elemento visibile
  local size
  size=$(js "(() => { const r = document.getElementById('close').getBoundingClientRect();
    return Math.round(r.width) + 'x' + Math.round(r.height); })()" | tr -d '"')
  [ "${size%x*}" -ge 44 ] && [ "${size#*x}" -ge 44 ] || fail "$name: la × è $size px, meno di 44×44"
  local close
  close=$(js "(() => { const r = document.getElementById('close').getBoundingClientRect();
    return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()" | tr -d '"')
  local hit
  hit=$(js "(() => { const [x, y] = '$close'.split(' ').map(Number), e = document.elementFromPoint(x, y);
    return e ? (e.id || e.tagName) + (e.closest('header') ? ' (header)' : '') : 'niente'; })()" | tr -d '"')
  [ "$hit" = close ] || { "${AB[@]}" screenshot "$OUT/$name-chiudi-errore.png" >/dev/null || true
    fail "$name: sopra la × ($close) c'è $hit · stato: $(js "document.getElementById('status').textContent") (screenshot in $OUT/)"; }
  "${AB[@]}" mouse move $close >/dev/null
  "${AB[@]}" mouse down >/dev/null
  "${AB[@]}" mouse up >/dev/null
  # scheda chiusa dalla ×, non nascosta dal passaggio alla mappa VesselFinder (body.vf)
  "${AB[@]}" wait --fn "document.getElementById('panel').style.display === 'none' && !document.body.classList.contains('vf')" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/$name-chiudi-errore.png" >/dev/null || true
         fail "$name: il clic sulla × ($close) non chiude la scheda: sotto il puntatore c'è $hit · stato: $(js "document.getElementById('status').textContent") (screenshot in $OUT/)"; }
  local focus
  focus=$(js "(() => { const a = document.activeElement;
    return a && a !== document.body && a.getClientRects().length > 0 ? (a.id || a.tagName) : ''; })()" | tr -d '"')
  [ -n "$focus" ] || fail "$name: dopo la × il focus non è su un elemento visibile"
  ok "$name: la × ($size px) si chiude con un clic vero, focus su #$focus · stato: $(js "document.getElementById('status').textContent.length") caratteri"

  # Esc chiude la scheda. Su telefono la scheda ha spostato la mappa (punto 71: la nave fra header e scheda): il punto
  # della nave va ricalcolato
  point=$(js "(() => { const r = document.getElementById('map').getBoundingClientRect();
    const p = map.latLngToContainerPoint(markers.get($mmsi).marker.getLatLng());
    return Math.round(r.left + p.x) + ' ' + Math.round(r.top + p.y); })()" | tr -d '"')
  "${AB[@]}" mouse move $point >/dev/null
  "${AB[@]}" mouse down >/dev/null
  "${AB[@]}" mouse up >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none'" >/dev/null \
    || fail "$name: la scheda non si riapre con un secondo clic sulla nave"
  "${AB[@]}" press Escape >/dev/null
  "${AB[@]}" wait --fn "document.getElementById('panel').style.display === 'none'" >/dev/null \
    || fail "$name: Esc non chiude la scheda"
  ok "$name: Esc chiude la scheda"

  # navi sovrapposte (punto 10): le due GEMELLA della fixture, a 10 m l'una dall'altra (meno di 1 px a zoom 12) a Genova;
  # dopo lo zoom su Venezia sono fuori dalla vista, quindi prima la mappa va su di loro. Solo con il server locale.
  if [ -z "${SMOKE_URL:-}" ]; then
    js "map.setView([44.42, 8.9], 12, { animate: false }), true" >/dev/null
    "${AB[@]}" wait --fn "markers.has(247555001) && markers.has(247555002)" >/dev/null \
      || fail "$name: le navi sovrapposte della fixture (247555001, 247555002) non sono in mappa · stato: $(js "document.getElementById('status').textContent")"
    "${AB[@]}" wait 300 >/dev/null
    local twin
    twin=$(js "(() => { const r = document.getElementById('map').getBoundingClientRect();
      const p = map.latLngToContainerPoint(markers.get(247555001).marker.getLatLng());
      return Math.round(r.left + p.x) + ' ' + Math.round(r.top + p.y); })()" | tr -d '"')
    "${AB[@]}" mouse move $twin >/dev/null
    "${AB[@]}" mouse down >/dev/null
    "${AB[@]}" mouse up >/dev/null
    "${AB[@]}" wait --fn "document.querySelectorAll('.leaflet-popup.pick .pickrow').length === 2" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-sovrapposte-errore.png" >/dev/null || true
           fail "$name: il clic sulle navi sovrapposte ($twin) non apre il popup con 2 righe · righe: $(js "document.querySelectorAll('.pickrow').length") · scheda: $(js "document.getElementById('panel').style.display")"; }
    "${AB[@]}" wait 500 >/dev/null   # fine dell'autoPan del popup
    local rows
    rows=$(js "[...document.querySelectorAll('.leaflet-popup.pick .pickrow')].map(b => b.dataset.pick + ':' + Math.round(b.getBoundingClientRect().height)).join(' ')" | tr -d '"')
    for r in $rows; do [ "${r#*:}" -ge 44 ] || fail "$name: riga del popup $r px, meno di 44"; done
    local px
    px=$(js "(() => { const r = document.querySelector('.leaflet-popup.pick .leaflet-popup-close-button').getBoundingClientRect();
      return Math.round(r.width) + 'x' + Math.round(r.height); })()" | tr -d '"')
    [ "${px%x*}" -ge 44 ] && [ "${px#*x}" -ge 44 ] || fail "$name: la × del popup è $px px, meno di 44×44"
    [ "$(js "document.activeElement?.classList.contains('pickrow') === true")" = true ] || fail "$name: il focus non è sulla prima riga del popup"
    [ "$(js "getComputedStyle(document.getElementById('panel')).display")" = '"none"' ] || fail "$name: il popup ha aperto anche la scheda"
    ok "$name: navi sovrapposte → popup «$(js "document.querySelector('.pick .pick-title').textContent" | tr -d '"')», righe $rows (MMSI:px), × $px px"
    "${AB[@]}" screenshot "$OUT/$name-sovrapposte.png" >/dev/null
    "${AB[@]}" press Escape >/dev/null
    "${AB[@]}" wait --fn "!document.querySelector('.leaflet-popup.pick')" >/dev/null || fail "$name: Esc non chiude il popup"
    ok "$name: Esc chiude il popup"
    "${AB[@]}" mouse move $twin >/dev/null
    "${AB[@]}" mouse down >/dev/null
    "${AB[@]}" mouse up >/dev/null
    "${AB[@]}" wait --fn "document.querySelectorAll('.leaflet-popup.pick .pickrow').length === 2" >/dev/null \
      || fail "$name: il secondo clic sulle navi sovrapposte non riapre il popup"
    "${AB[@]}" wait 500 >/dev/null
    local second
    second=$(js "(() => { const b = document.querySelectorAll('.leaflet-popup.pick .pickrow')[1], r = b.getBoundingClientRect();
      return b.dataset.pick + ' ' + Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()" | tr -d '"')
    local srow sx sy
    read -r srow sx sy <<<"$second"
    local hitrow
    hitrow=$(js "document.elementFromPoint($sx, $sy)?.closest('[data-pick]')?.dataset.pick || 'niente'" | tr -d '"')
    [ "$hitrow" = "$srow" ] || fail "$name: sopra la seconda riga ($sx $sy) c'è $hitrow, non $srow"
    "${AB[@]}" mouse move $sx $sy >/dev/null
    "${AB[@]}" mouse down >/dev/null
    "${AB[@]}" mouse up >/dev/null
    "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none'
      && document.getElementById('content').textContent.includes('$srow') && !document.querySelector('.leaflet-popup.pick')" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-sovrapposte-errore.png" >/dev/null || true; fail "$name: il clic sulla seconda riga non apre la scheda di $srow"; }
    [ "$srow" = 247555002 ] || fail "$name: la seconda riga è $srow, attesa 247555002"
    ok "$name: clic sulla seconda riga → scheda di $srow ($(js "document.querySelector('#panel-head h2')?.textContent || ''"))"

    # molte navi nello stesso punto con la scheda aperta (correzioni da revisione del punto 10): 30 marker finti
    # aggiunti a markers nella parte libera della mappa (sotto l'header, fuori dalla scheda), poi un clic vero lì: popup
    # «30 navi qui» con 15 righe e «e altre 15», tutto fra l'header e la scheda (o il fondo della mappa), ogni riga
    # raggiungibile scorrendo (sopra il suo centro c'è lei, non la scheda né l'header), × con aria-label; un clic vero su
    # «e altre 15» chiude il popup e ingrandisce di 2. I marker finti spariscono al giro dopo (non sono nella risposta).
    local crowd
    crowd=$(js "(() => { const m = document.getElementById('map').getBoundingClientRect(), h = document.querySelector('header').getBoundingClientRect();
      const p = document.getElementById('panel').getBoundingClientRect(), phone = matchMedia('(max-width: 640px)').matches;
      const right = phone ? m.right : p.left, bottom = phone ? p.top : m.bottom;
      const x = Math.round((m.left + right) / 2), y = Math.round(bottom - 40);
      const c = { x: x - m.left, y: y - m.top };
      for (let i = 0; i < 30; i++) {
        const mmsi = 990000000 + i, ll = map.containerPointToLatLng([c.x + (i % 6) - 3, c.y + Math.floor(i / 6) - 2]);
        meta.set(mmsi, { name: 'PROVA ' + i, shipType: 70 });
        const marker = new ShipMarker(ll, { renderer, ...STYLE.normal, fillColor: '#888', fillOpacity: 0.9 }).addTo(map);
        markers.set(mmsi, { marker, props: { mmsi, sog: 1 } });
      }
      return x + ' ' + y + ' ' + map.getZoom(); })()" | tr -d '"')
    local cx cy z0
    read -r cx cy z0 <<<"$crowd"
    "${AB[@]}" mouse move "$cx" "$cy" >/dev/null
    "${AB[@]}" mouse down >/dev/null
    "${AB[@]}" mouse up >/dev/null
    "${AB[@]}" wait --fn "document.querySelectorAll('.leaflet-popup.pick [data-more]').length === 1" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-molte-errore.png" >/dev/null || true
           fail "$name: il clic su 30 navi ($cx $cy) non apre il popup con «e altre» · righe: $(js "document.querySelectorAll('.pickrow').length")"; }
    "${AB[@]}" wait 600 >/dev/null   # fine dell'autoPan
    local reach
    reach=$(js "(() => {
      const pop = document.querySelector('.leaflet-popup.pick'), box = pop.querySelector('.leaflet-popup-content-wrapper').getBoundingClientRect();
      const tip = pop.querySelector('.leaflet-popup-tip-container').getBoundingClientRect();
      const h = document.querySelector('header').getBoundingClientRect(), m = document.getElementById('map').getBoundingClientRect();
      const p = document.getElementById('panel').getBoundingClientRect(), phone = matchMedia('(max-width: 640px)').matches;
      const limit = phone ? p.top : m.bottom, out = [];
      if (box.top < h.bottom) out.push('popup sotto l\'header (' + Math.round(box.top) + ' < ' + Math.round(h.bottom) + ')');
      // il riquadro sempre fuori dalla scheda; la punta pure, salvo quando lo spazio è sotto il minimo di ~3 righe
      // (PICK_MIN_HEIGHT: il popup tiene le sue 3 righe e la punta può toccare la scheda)
      const content = pop.querySelector('.leaflet-popup-content'), atMin = content.clientHeight <= AisLogic.PICK_MIN_HEIGHT;
      if (box.bottom > limit) out.push('riquadro oltre ' + (phone ? 'la scheda' : 'la mappa') + ' (' + Math.round(box.bottom) + ' > ' + Math.round(limit) + ')');
      if (tip.bottom > limit && !atMin) out.push('punta oltre ' + (phone ? 'la scheda' : 'la mappa') + ' (' + Math.round(tip.bottom) + ' > ' + Math.round(limit) + ')');
      if (!phone && box.right > p.left) out.push('popup sotto la scheda');
      const rows = [...pop.querySelectorAll('.pickrow')];
      if (rows.length !== 16) out.push(rows.length + ' pulsanti invece di 15 + 1');
      for (const b of rows) {
        b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button');
        if (hit !== b) out.push((b.dataset.pick || 'altre') + ' coperta da ' + (hit?.className || 'niente'));
        if (Math.round(r.height) < 44) out.push((b.dataset.pick || 'altre') + ' alta ' + Math.round(r.height) + ' px');
      }
      const label = pop.querySelector('.leaflet-popup-close-button').getAttribute('aria-label');
      if (label !== 'Chiudi elenco') out.push('× con aria-label ' + label);
      const zin = document.querySelector('.leaflet-control-zoom-in')?.getAttribute('aria-label'),
        zout = document.querySelector('.leaflet-control-zoom-out')?.getAttribute('aria-label');
      if (zin !== 'Ingrandisci' || zout !== 'Riduci') out.push('zoom con aria-label ' + zin + '/' + zout);
      return out.length ? out.join('; ') : 'ok ' + Math.round(box.top) + '-' + Math.round(tip.bottom) + ' px (limite ' + Math.round(h.bottom) + '-'
        + Math.round(limit) + '), contenuto ' + content.clientHeight + '/' + content.scrollHeight + ' px' + (atMin ? ' (minimo)' : '')
        + ', ' + rows.length + ' pulsanti';
    })()" | tr -d '"')
    "${AB[@]}" screenshot "$OUT/$name-molte.png" >/dev/null
    case "$reach" in ok*) ;; *) fail "$name: 30 navi con la scheda aperta: $reach (screenshot in $OUT/)" ;; esac
    ok "$name: 30 navi con la scheda aperta → «$(js "document.querySelector('.pick .pick-title').textContent" | tr -d '"')», 15 righe + «e altre», tutte raggiungibili: $reach"
    local mx my
    read -r mx my <<<"$(js "(() => { const b = document.querySelector('.leaflet-popup.pick [data-more]'); b.scrollIntoView({ block: 'nearest' });
      const r = b.getBoundingClientRect(); return Math.round(r.left + r.width / 2) + ' ' + Math.round(r.top + r.height / 2); })()" | tr -d '"')"
    "${AB[@]}" mouse move "$mx" "$my" >/dev/null
    "${AB[@]}" mouse down >/dev/null
    "${AB[@]}" mouse up >/dev/null
    "${AB[@]}" wait --fn "!document.querySelector('.leaflet-popup.pick') && map.getZoom() === $z0 + 2" >/dev/null \
      || fail "$name: «e altre 15» non chiude il popup né ingrandisce (zoom $(js "map.getZoom()"), da $z0)"
    ok "$name: «e altre 15» → popup chiuso, zoom da $z0 a $(js "map.getZoom()")"
    [ "$(js "getComputedStyle(document.getElementById('panel')).display")" != '"none"' ] || fail "$name: «e altre» ha chiuso la scheda"
    js "(() => { for (let i = 0; i < 30; i++) { const m = markers.get(990000000 + i); if (m) { m.marker.remove(); markers.delete(990000000 + i); } } return true; })()" >/dev/null
    "${AB[@]}" press Escape >/dev/null
    "${AB[@]}" wait --fn "document.getElementById('panel').style.display === 'none'" >/dev/null || fail "$name: Esc non chiude la scheda dopo la scelta"
  else
    ok "$name: navi sovrapposte non controllate (pagina pubblicata, navi vere)"
  fi

  # filtri (punto 9): clic veri su «Cargo» nella legenda; LAGUNA PRIMA (247123450, tipo 70) della fixture sparisce e
  # torna, il filtro resta in localStorage anche ricaricando. Solo con il server locale (navi e tipi noti).
  if [ -z "${SMOKE_URL:-}" ]; then
    local FKEY="'boatradar:filtri'" NOCARGO="'v=2&types=tanker,passenger,highspeed,fishing,pleasure,tug,authority,other'"
    # legenda e sue righe con click_el: pagina ferma (pannello in basso compreso) e clic controllato dove arriva
    open_legend() {
      [ "$(js "document.getElementById('legend').open")" = true ] && return 0
      click_el "$name" "#legend > summary" 0 || fail "$name: titolo della legenda: $CLICK_WHY"
      "${AB[@]}" wait --fn "document.getElementById('legend').open" >/dev/null || fail "$name: il clic sul titolo della legenda non la apre"
    }
    cargo_click() {
      open_legend
      click_el "$name" "#lt-cargo" 0 || { "${AB[@]}" screenshot "$OUT/$name-filtri-errore.png" >/dev/null || true; fail "$name: «Cargo»: $CLICK_WHY"; }
      CARGO_H="$CLICK_H"
    }
    js "map.setView([45.4312, 12.3355], 10, { animate: false }), true" >/dev/null
    "${AB[@]}" wait --fn "markers.has(247123450)" >/dev/null || fail "$name: LAGUNA PRIMA (247123450) non è in mappa per la prova dei filtri"
    cargo_click
    if [ "$(js "matchMedia('(max-width: 640px)').matches")" = true ]; then
      [ "$CARGO_H" -ge 44 ] || fail "$name: la riga «Cargo» della legenda è alta $CARGO_H px, meno di 44"
    fi
    "${AB[@]}" wait --fn "!markers.has(247123450) && localStorage.getItem($FKEY) === $NOCARGO" >/dev/null       || { "${AB[@]}" screenshot "$OUT/$name-filtri-errore.png" >/dev/null || true
           fail "$name: il clic su «Cargo» non toglie 247123450 · localStorage $(js "localStorage.getItem($FKEY)") · in mappa $(js "markers.has(247123450)")"; }
    [ "$(js "document.getElementById('lt-cargo').getAttribute('aria-pressed')")" = '"false"' ] || fail "$name: «Cargo» spento senza aria-pressed=false"
    ok "$name: clic su «Cargo» (riga $CARGO_H px) → 247123450 tolta, localStorage «$(js "localStorage.getItem($FKEY)" | tr -d '"')», conteggio «$(js "document.getElementById('filter-count').textContent" | tr -d '"')»"
    "${AB[@]}" screenshot "$OUT/$name-filtri.png" >/dev/null
    # ricaricando: il filtro resta (vista mondo, LAGUNA PRIMA è dentro ma non torna)
    "${AB[@]}" open "$URL" >/dev/null || fail "$name: la pagina non si riapre"
    "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 0 && /filtri attivi/.test(document.getElementById('status').textContent)" >/dev/null       || fail "$name: dopo il ricaricamento niente navi o niente «filtri attivi» · stato: $(js "document.getElementById('status')?.textContent")"
    [ "$(js "tick().then(() => !markers.has(247123450) && document.getElementById('lt-cargo').getAttribute('aria-pressed') === 'false')")" = true ]       || fail "$name: dopo il ricaricamento il filtro non vale (247123450 in mappa o «Cargo» acceso)"
    ok "$name: ricaricando il filtro resta · stato «$(js "document.getElementById('status').textContent" | tr -d '"')»"
    cargo_click
    "${AB[@]}" wait --fn "markers.has(247123450) && localStorage.getItem($FKEY) === null" >/dev/null       || fail "$name: il secondo clic su «Cargo» non riporta 247123450 · localStorage $(js "localStorage.getItem($FKEY)")"
    ok "$name: secondo clic su «Cargo» → 247123450 di nuovo in mappa, localStorage vuoto"
  fi

  # filtri rapidi (lotto C media-3, punti 73 e 74): nastro, pillole, link
  [ -n "${SMOKE_URL:-}" ] || ribbon_check "$name"

  # simboli (lotto A, punti 16, 14, 15 + 64): a Genova (GEMELLA 247555001, 80 m, senza direzione; VELA BLU 247987650,
  # classe B in moto) a zoom 6, 10 e 14 forma e grandezza di _spec (symbolSpec di ais-logic.js) e la classe B vuota, con
  # uno screenshot per zoom (diagnosi/smoke/<dim>-simboli-z<zoom>.png). Solo con il server locale (navi note).
  if [ -z "${SMOKE_URL:-}" ]; then
    local z sym
    js "(document.getElementById('legend').open = false, true)" >/dev/null   # le navi non sotto la legenda (telefono)
    for z in 6 10 14; do
      js "map.setView([44.4128, 8.9100], $z, { animate: false }), true" >/dev/null
      "${AB[@]}" wait --fn "markers.has(247555001) && markers.has(247987650) && markers.get(247987650).marker._spec" >/dev/null \
        || fail "$name: simboli a zoom $z: GEMELLA o VELA BLU non in mappa"
      "${AB[@]}" wait 400 >/dev/null
      sym=$(js "(() => { const s = m => markers.get(m).marker._spec, g = s(247555001), v = s(247987650), z = map.getZoom();
        const want = { 6: ['dot', 3, 'arrow'], 10: ['dot', 3, 'arrow'], 14: ['dot', 3.75, 'arrow'] }[z];
        const bad = [];
        if (g.shape !== want[0] || g.r !== want[1]) bad.push('GEMELLA ' + g.shape + ' r ' + g.r + ' invece di ' + want[0] + ' r ' + want[1]);
        if (v.shape !== want[2] || !v.hollow) bad.push('VELA BLU ' + v.shape + (v.hollow ? ' vuota' : ' piena') + ' invece di ' + want[2] + ' vuota');
        if (!markers.get(247987650).marker.options.hollow) bad.push('VELA BLU senza options.hollow');
        return bad.length ? '✗ ' + bad.join('; ') : 'GEMELLA ' + g.shape + ' r ' + g.r + ', VELA BLU ' + v.shape + ' vuota r ' + v.r; })()" | tr -d '"')
      "${AB[@]}" screenshot "$OUT/$name-simboli-z$z.png" >/dev/null
      case "$sym" in "✗"*) fail "$name: simboli a zoom $z: ${sym#✗ } (screenshot in $OUT/)" ;; esac
      ok "$name: simboli a zoom $z: $sym"
    done
    # punto 14: LAGUNA PRIMA (11,2 kn) selezionata a zoom 14 → vettore di rotta lungo almeno 8 px; poi un clic vero sulla
    # riga di #vectors (almeno 44 px su telefono) accende i vettori di tutte (localStorage '1'), un secondo li spegne
    js "map.setView([45.4312, 12.3355], 14, { animate: false }), true" >/dev/null
    "${AB[@]}" wait --fn "markers.has(247123450)" >/dev/null || fail "$name: LAGUNA PRIMA non è in mappa per il vettore di rotta"
    js "(select(247123450), true)" >/dev/null
    "${AB[@]}" wait --fn "(markers.get(247123450).marker._spec?.vec || 0) >= 8" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-simboli-errore.png" >/dev/null || true
           fail "$name: la nave selezionata non ha il vettore di rotta (_spec.vec $(js "markers.get(247123450).marker._spec?.vec"))"; }
    ok "$name: LAGUNA PRIMA selezionata a zoom 14 → vettore di rotta di $(js "Math.round(markers.get(247123450).marker._spec.vec)") px"
    # punti 15 e 64: le dimensioni (dim di include=) danno la sagoma da 150 m a zoom 14 e 15; con l'animazione accesa la
    # nave scorre: screenshot dopo 2,5 s per vedere che il ridisegno parziale del canvas non lascia scie
    "${AB[@]}" wait --fn "markers.get(247123450).marker._spec?.shape === 'hull'" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-simboli-errore.png" >/dev/null || true
           fail "$name: LAGUNA PRIMA a zoom 14 senza sagoma (_spec $(js "JSON.stringify({ shape: markers.get(247123450).marker._spec?.shape, dim: meta.get(247123450)?.dim })"))"; }
    [ "$(js "anim.enabled")" = true ] || fail "$name: animazione spenta durante la prova delle scie"
    "${AB[@]}" wait 2500 >/dev/null
    "${AB[@]}" screenshot "$OUT/$name-simboli-z14-sagoma.png" >/dev/null
    js "(map.setView(markers.get(247123450).marker.getLatLng(), 15, { animate: false }), keepVisible(247123450), true)" >/dev/null
    "${AB[@]}" wait --fn "map.getZoom() === 15 && markers.get(247123450).marker._spec?.shape === 'hull'" >/dev/null || fail "$name: a zoom 15 LAGUNA PRIMA senza sagoma"
    "${AB[@]}" wait 2500 >/dev/null
    "${AB[@]}" screenshot "$OUT/$name-simboli-z15.png" >/dev/null
    ok "$name: LAGUNA PRIMA con la sagoma a zoom 14 e 15 ($(js "(() => { const s = markers.get(247123450).marker._spec; return Math.round(Math.hypot(s.cx, s.cy)) + ' px dal centro dello scafo all antenna, sagoma entro ' + Math.round(s.hit) + ' px dal centro (area toccabile: il poligono)'; })()" | tr -d '"')), animazione accesa: screenshot <dim>-simboli-z14-sagoma.png e -z15.png"
    "${AB[@]}" screenshot "$OUT/$name-simboli-vettore.png" >/dev/null
    # su telefono il pannello torna giù e la legenda cambia altezza: click_el aspetta che sia fermo
    js "(closePanel(), true)" >/dev/null
    open_legend
    local vh
    click_el "$name" "#legend label:has(#vectors)" 44 \
      || { "${AB[@]}" screenshot "$OUT/$name-simboli-errore.png" >/dev/null || true; fail "$name: riga «Vettori di rotta»: $CLICK_WHY"; }
    vh="$CLICK_H"
    "${AB[@]}" wait --fn "vectorsAll && localStorage.getItem('boatradar:vettori') === '1' && (markers.get(247123450).marker._spec?.vec || 0) >= 8" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-simboli-errore.png" >/dev/null || true
           fail "$name: il clic sulla riga di #vectors non accende i vettori di tutte: $(js "JSON.stringify({ vectorsAll, saved: localStorage.getItem('boatradar:vettori'), vec: markers.get(247123450)?.marker._spec?.vec, zoom: map.getZoom(), inView: map.getBounds().contains(markers.get(247123450)?.marker.getLatLng()) })")"; }
    click_el "$name" "#legend label:has(#vectors)" 44 || fail "$name: riga «Vettori di rotta» (secondo clic): $CLICK_WHY"
    "${AB[@]}" wait --fn "!vectorsAll && localStorage.getItem('boatradar:vettori') === '0' && !markers.get(247123450).marker._spec?.vec" >/dev/null \
      || fail "$name: il secondo clic sulla riga di #vectors non spegne i vettori"
    ok "$name: clic veri sulla riga «Vettori di rotta» (alta $vh px) → vettori di tutte accesi, poi spenti"
    js "(document.getElementById('legend').open = false, true)" >/dev/null
    labels_check "$name"   # lotto C (media-4, punti 30, 60, 77): etichette
    # di nuovo su Venezia, come dopo i filtri: il movimento fluido usa LAGUNA PRIMA
    js "map.setView([45.4312, 12.3355], 10, { animate: false }), true" >/dev/null
    "${AB[@]}" wait --fn "markers.has(247123450)" >/dev/null || fail "$name: LAGUNA PRIMA non torna in mappa dopo i simboli"
  fi

  # movimento fluido (punti 13, 63, 42): a zoom 14 su LAGUNA PRIMA (247123450, 11,2 kn verso est; smoke-server la fa
  # avanzare coerente con velocità e rotta) 6 letture della posizione mostrata in 3 s: la distanza dal primo fix della
  # traccia non cala mai, la nave si muove e la stima resta entro il suo limite (122 s sopra 3 kn); con #smooth spento la
  # nave sta esattamente sull'ultimo fix e non si muove. Solo con il server locale (navi e velocità note).
  if [ -z "${SMOKE_URL:-}" ]; then
    js "map.setView(markers.get(247123450).marker.getLatLng(), 14, { animate: false }), true" >/dev/null
    "${AB[@]}" wait --fn "markers.has(247123450) && markers.get(247123450).track.length > 0 && anim.set.has(247123450)" >/dev/null \
      || fail "$name: 247123450 non è fra le navi animate (anim.enabled $(js "anim.enabled"), #smooth $(js "document.getElementById('smooth').checked"))"
    local readings
    readings=$(js "new Promise(done => {
      const m = markers.get(247123450), out = [], rad = Math.PI / 180;
      let first = null;
      const dist = (a, b) => Math.hypot((b.lon - a.lon) * rad * Math.cos((a.lat + b.lat) / 2 * rad), (b.lat - a.lat) * rad) * AisLogic.R_EARTH;
      const take = () => {
        const ll = m.marker.getLatLng(), p = { lat: ll.lat, lon: ll.lng }, last = m.track[m.track.length - 1];
        const at = AisLogic.positionAt(m.track, anim.T), limit = AisLogic.estimateLimitMs(last.sog);
        first ??= { ...m.track[0] };
        out.push({ d: dist(first, p), mode: at.mode, ahead: at.mode === 'estimate' ? at.aheadMs : 0, limit,
          fromLast: dist(last, p), maxFromLast: last.sog * AisLogic.KN * limit / 1000 });
        if (out.length < 6) setTimeout(take, 600); else done(out);
      };
      // con un solo fix ricevuto da meno di 15 s (pagina appena ricaricata) la riproduzione in differita non l'ha ancora
      // raggiunto e la nave aspetta sul fix: le letture partono quando la nave è fra due fix o stimata (al massimo 25 s)
      const t0 = performance.now();
      const start = () => (AisLogic.positionAt(m.track, anim.T).mode !== 'fix' || performance.now() - t0 > 25000 ? take() : setTimeout(start, 200));
      start();
    })")
    local verdict
    verdict=$(node -e '
      const r = JSON.parse(process.argv[1]), bad = [];
      for (let i = 1; i < r.length; i++) if (r[i].d < r[i - 1].d - 0.01) bad.push(`lettura ${i + 1}: distanza dal primo fix scesa da ${r[i - 1].d.toFixed(2)} a ${r[i].d.toFixed(2)} m`);
      if (!(r[r.length - 1].d > r[0].d + 1)) bad.push(`la nave non si muove (${r[0].d.toFixed(2)} → ${r[r.length - 1].d.toFixed(2)} m)`);
      for (const [i, x] of r.entries()) {
        if (x.ahead > x.limit) bad.push(`lettura ${i + 1}: stima ${x.ahead} ms oltre il limite di ${x.limit} ms`);
        if (x.mode === "estimate" && x.fromLast > x.maxFromLast + 5) bad.push(`lettura ${i + 1}: ${x.fromLast.toFixed(1)} m dall ultimo fix, limite ${x.maxFromLast.toFixed(1)} m`);
      }
      process.stdout.write(bad.length ? "✗ " + bad.join("; ") : r.map(x => x.d.toFixed(1) + " m (" + x.mode + ")").join(" · "));
    ' "$readings")
    case "$verdict" in "✗"*) "${AB[@]}" screenshot "$OUT/$name-movimento-errore.png" >/dev/null || true; fail "$name: movimento: ${verdict#✗ }" ;; esac
    ok "$name: movimento fluido a zoom 14, distanza dal primo fix: $verdict"
    # interruttore spento con un clic vero sulla sua riga della legenda (almeno 44 px su telefono)
    open_legend
    "${AB[@]}" screenshot "$OUT/$name-movimento.png" >/dev/null
    local smh
    click_el "$name" "#legend label:has(#smooth)" 44 \
      || { "${AB[@]}" screenshot "$OUT/$name-smooth-errore.png" >/dev/null || true; fail "$name: riga «Movimento fluido»: $CLICK_WHY"; }
    smh="$CLICK_H"
    "${AB[@]}" wait --fn "!document.getElementById('smooth').checked && !anim.enabled" >/dev/null || fail "$name: il clic sulla riga di #smooth non spegne il movimento"
    ok "$name: clic vero sulla riga «Movimento fluido» (alta $smh px) → spento"
    local still
    still=$(js "new Promise(done => {
      const m = markers.get(247123450), out = [];
      const take = () => { const ll = m.marker.getLatLng(), last = m.track[m.track.length - 1];
        out.push(ll.lat === last.lat && ll.lng === last.lon);
        if (out.length < 3) setTimeout(take, 1000); else done(out.every(Boolean) && !anim.enabled && localStorage.getItem('boatradar:movimento') === '0'); };
      take();
    })")
    [ "$still" = true ] || fail "$name: con #smooth spento 247123450 non resta sull'ultimo fix (o localStorage non dice '0')"
    js "(document.getElementById('smooth').click(), true)" >/dev/null
    [ "$(js "anim.enabled && localStorage.getItem('boatradar:movimento') === '1'")" = true ] || fail "$name: riaccendendo #smooth l'animazione non riparte"
    ok "$name: #smooth spento → nave ferma sull'ultimo fix per 2 s; riacceso → animazione ripartita · scheda «Posizione»: $(js "/<td>Posizione<\/td><td[^>]*>([^<]*)/.exec(fillLive(facts(247123450), liveParts(247123450)))[1]" | tr -d '"')"
  fi

  # scia (lotto A, media-3, punto 20): una richiesta /api/track all'apertura, nessuna ai giri
  [ -n "${SMOKE_URL:-}" ] || trail_check "$name"
  # intorno della nave e segnali nautici (gruppo 5, lotto C): servizi esterni simulati o bloccati da block_external
  [ -n "${SMOKE_URL:-}" ] || around_check "$name"
  [ -n "${SMOKE_URL:-}" ] || seamarks_check "$name"
  # porto di destinazione (Piano 37 e 69): righe in scheda, linea verso il porto e interruttore
  [ -n "${SMOKE_URL:-}" ] || port_check "$name"

  # ricerca (punto 12): «GEMELLA» scritta con tasti veri → dopo l'attesa 2 righe role="option", entrambe con «2 navi
  # con questo nome» (le due omonime della fixture), righe da almeno 44 px su telefono; freccia giù rende attiva la
  # prima (aria-activedescendant), Invio apre la sua scheda e chiude l'elenco, Esc chiude la scheda. Solo con il server locale.
  if [ -z "${SMOKE_URL:-}" ]; then
    "${AB[@]}" focus "#q" >/dev/null
    "${AB[@]}" keyboard type "GEMELLA" >/dev/null
    "${AB[@]}" wait --fn "document.querySelectorAll('#results [role=option][data-mmsi]').length === 2
      && getComputedStyle(document.getElementById('results')).display !== 'none'" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-ricerca-errore.png" >/dev/null || true
           fail "$name: «GEMELLA» non dà 2 risultati · righe: $(js "document.getElementById('results').textContent")"; }
    local found
    found=$(js "(() => { const rows = [...document.querySelectorAll('#results [role=option][data-mmsi]')], out = [];
      if (document.getElementById('q').getAttribute('aria-expanded') !== 'true') out.push('aria-expanded non true');
      const live = document.getElementById('search-live');
      if (live.textContent !== '2 risultati') out.push('aria-live «' + live.textContent + '»');
      if (live.getBoundingClientRect().width > 1) out.push('regione aria-live visibile');
      for (const r of rows) {
        const label = document.getElementById(r.getAttribute('aria-labelledby'));
        if (label?.textContent !== 'GEMELLA') out.push(r.dataset.mmsi + ' nome accessibile «' + label?.textContent + '»');
        if (!r.textContent.includes('2 navi con questo nome')) out.push(r.dataset.mmsi + ' senza «2 navi con questo nome»');
        if (matchMedia('(max-width: 640px)').matches && r.getBoundingClientRect().height < 44) out.push(r.dataset.mmsi + ' alta ' + Math.round(r.getBoundingClientRect().height) + ' px');
      }
      return out.length ? out.join('; ') : 'ok ' + rows.map(r => r.dataset.mmsi + ' (' + r.querySelector('small').textContent + ', ' + Math.round(r.getBoundingClientRect().height) + ' px)').join(' · '); })()" | tr -d '"')
    "${AB[@]}" screenshot "$OUT/$name-ricerca.png" >/dev/null
    case "$found" in ok*) ;; *) fail "$name: ricerca «GEMELLA»: $found (screenshot in $OUT/)" ;; esac
    ok "$name: ricerca «GEMELLA» → 2 righe con «2 navi con questo nome»: ${found#ok }"
    "${AB[@]}" press ArrowDown >/dev/null
    local first
    first=$(js "document.querySelector('#results [role=option][data-mmsi]').dataset.mmsi" | tr -d '"')
    [ "$(js "document.getElementById('q').getAttribute('aria-activedescendant')")" = "\"res-$first\"" ] \
      || fail "$name: freccia giù: riga attiva $(js "document.getElementById('q').getAttribute('aria-activedescendant')"), attesa res-$first"
    [ "$(js "document.getElementById('res-$first').getAttribute('aria-selected')")" = '"true"' ] || fail "$name: la prima riga non è aria-selected"
    "${AB[@]}" press Enter >/dev/null
    "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none'
      && document.getElementById('content').textContent.includes('$first')
      && getComputedStyle(document.getElementById('results')).display === 'none'" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-ricerca-errore.png" >/dev/null || true; fail "$name: freccia giù + Invio non apre la scheda di $first"; }
    ok "$name: freccia giù + Invio → scheda di $first, elenco chiuso"
    "${AB[@]}" press Escape >/dev/null
    "${AB[@]}" wait --fn "document.getElementById('panel').style.display === 'none'" >/dev/null || fail "$name: Esc non chiude la scheda aperta dalla ricerca"
    ok "$name: Esc chiude la scheda aperta dalla ricerca"
    "${AB[@]}" fill "#q" "" >/dev/null

    # ricerche recenti (punto 72): focus sul campo vuoto → «Ricerche recenti» con «GEMELLA» in cima, «Navi aperte di
    # recente» con la nave appena aperta, «Cancella recenti» in fondo, righe ≥ 44 px su telefono; freccia giù + Invio
    # sulla ricerca → campo «GEMELLA» e di nuovo i 2 risultati. Screenshot $name-recenti.png
    js "(document.getElementById('q').blur(), true)" >/dev/null
    # uscendo dal campo l'elenco aperto da «fill» si chiude (dopo 150 ms); poi il focus dato da script (come quello che il
    # browser rimette tornando nella scheda): niente elenco
    "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('results')).display === 'none'" >/dev/null \
      || fail "$name: recenti: l'elenco non si chiude uscendo dal campo"
    "${AB[@]}" focus "#q" >/dev/null
    "${AB[@]}" wait 300 >/dev/null
    [ "$(js "getComputedStyle(document.getElementById('results')).display")" = '"none"' ] \
      || fail "$name: recenti: aperti da un focus non dato dall'utente"
    js "(document.getElementById('q').blur(), true)" >/dev/null
    local qx qy
    read -r qx qy <<<"$(js "(() => { const b = document.getElementById('q').getBoundingClientRect();
      return Math.round(b.left + Math.min(40, b.width / 2)) + ' ' + Math.round(b.top + b.height / 2); })()" | tr -d '"')"
    click_at "$qx" "$qy"
    "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('results')).display !== 'none' && !!document.getElementById('rec-gq')" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-recenti-errore.png" >/dev/null || true
           fail "$name: focus sul campo vuoto: niente ricerche recenti («$(js "document.getElementById('results').textContent")», salvate $(js "localStorage.getItem('boatradar:recenti')"))"; }
    local rec
    rec=$(js "(() => { const out = [], box = document.getElementById('results'), opts = [...box.querySelectorAll('[role=option]')];
      const gq = box.querySelector('[aria-labelledby=rec-gq]'), gs = box.querySelector('[aria-labelledby=rec-gs]');
      if (document.getElementById('rec-gq').textContent !== 'Ricerche recenti') out.push('titolo «' + document.getElementById('rec-gq').textContent + '»');
      if (gq?.querySelector('[role=option]')?.textContent.replace(/^↺ /, '') !== 'GEMELLA') out.push('prima ricerca «' + gq?.querySelector('[role=option]')?.textContent + '»');
      if (!gs || !/$first/.test(gs.textContent)) out.push('nave $first non fra le navi aperte di recente');
      if (opts.at(-1)?.textContent !== 'Cancella recenti') out.push('ultima riga «' + opts.at(-1)?.textContent + '»');
      if (matchMedia('(max-width: 640px)').matches) for (const o of opts) if (o.getBoundingClientRect().height < 44) out.push(o.id + ' alta ' + Math.round(o.getBoundingClientRect().height) + ' px');
      for (const o of opts) { const r = o.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (e?.closest('[role=option]') !== o) out.push('sopra ' + o.id + ' c\'è ' + (e?.id || e?.className || e?.tagName)); }
      return out.length ? out.join('; ') : 'ok ' + opts.length + ' righe: ' + opts.map(o => o.textContent.replace(/^↺ /, '') + ' (' + Math.round(o.getBoundingClientRect().height) + ' px)').join(' · '); })()" | tr -d '"')
    "${AB[@]}" screenshot "$OUT/$name-recenti.png" >/dev/null
    case "$rec" in ok*) ;; *) fail "$name: ricerche recenti: $rec (screenshot in $OUT/)" ;; esac
    ok "$name: focus da script → niente; clic vero sul campo vuoto → ${rec#ok }"
    "${AB[@]}" press ArrowDown >/dev/null
    [ "$(js "document.getElementById('q').getAttribute('aria-activedescendant')")" = '"rec-0"' ] || fail "$name: recenti: freccia giù non rende attiva la prima riga"
    "${AB[@]}" press Enter >/dev/null
    "${AB[@]}" wait --fn "document.getElementById('q').value === 'GEMELLA' && document.querySelectorAll('#results [role=option][data-mmsi]').length === 2" >/dev/null \
      || fail "$name: recenti: Invio su «GEMELLA» non rifà la ricerca (campo «$(js "document.getElementById('q').value")»)"
    ok "$name: recenti: freccia giù + Invio su «GEMELLA» → campo riempito e 2 risultati"
    "${AB[@]}" press Escape >/dev/null
    "${AB[@]}" fill "#q" "" >/dev/null
    "${AB[@]}" press Escape >/dev/null
    js "(document.getElementById('q').blur(), true)" >/dev/null
    [ "$(js "getComputedStyle(document.getElementById('results')).display")" = '"none"' ] || fail "$name: recenti: l'elenco resta aperto dopo Esc"
    # «Cancella recenti» (ultima riga) → avviso «Recenti cancellati.» con «Annulla» ≥ 44 px su telefono; clic vero su
    # «Annulla» → i recenti tornano (localStorage com'era). Screenshot $name-recenti-annulla.png
    local before_rec
    before_rec=$(js "localStorage.getItem('boatradar:recenti')")
    click_at "$qx" "$qy"
    "${AB[@]}" wait --fn "!!document.getElementById('rec-gq')" >/dev/null || fail "$name: recenti: il clic sul campo non li riapre"
    read -r qx qy <<<"$(js "(() => { const o = [...document.querySelectorAll('#results [role=option]')].at(-1); o.scrollIntoView({ block: 'nearest' });
      const b = o.getBoundingClientRect(); return Math.round(b.left + b.width / 2) + ' ' + Math.round(b.top + b.height / 2); })()" | tr -d '"')"
    click_at "$qx" "$qy"
    "${AB[@]}" wait --fn "localStorage.getItem('boatradar:recenti') === null && getComputedStyle(document.getElementById('toast')).display === 'block'
      && !!document.getElementById('recent-undo')" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$name-recenti-errore.png" >/dev/null || true; fail "$name: «Cancella recenti» senza avviso con «Annulla»"; }
    local undo
    undo=$(js "(() => { const b = document.getElementById('recent-undo').getBoundingClientRect(), out = [];
      if (matchMedia('(max-width: 640px)').matches && (b.height < 44 || b.width < 44)) out.push('Annulla ' + Math.round(b.width) + 'x' + Math.round(b.height) + ' px');
      const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      if (e?.id !== 'recent-undo') out.push('sopra «Annulla» c\'è ' + (e?.id || e?.className || e?.tagName));
      return out.length ? out.join('; ') : 'ok ' + Math.round(b.left + b.width / 2) + ' ' + Math.round(b.top + b.height / 2) + ' ' + Math.round(b.width) + 'x' + Math.round(b.height); })()" | tr -d '"')
    "${AB[@]}" screenshot "$OUT/$name-recenti-annulla.png" >/dev/null
    case "$undo" in ok*) ;; *) fail "$name: recenti: $undo (screenshot in $OUT/)" ;; esac
    read -r qx qy _ <<<"${undo#ok }"
    click_at "$qx" "$qy"
    "${AB[@]}" wait --fn "localStorage.getItem('boatradar:recenti') === $before_rec && getComputedStyle(document.getElementById('toast')).display === 'none'" >/dev/null \
      || fail "$name: recenti: «Annulla» non li riporta (salvati $(js "localStorage.getItem('boatradar:recenti')"))"
    ok "$name: «Cancella recenti» → avviso con «Annulla» (${undo##* }); clic vero su «Annulla» → recenti di nuovo salvati"
  fi

  # pannello con l'elenco (punto 71): trascinamento vero a telefono, pulsante «Elenco» a computer
  if [ "$(js "matchMedia('(max-width: 640px)').matches")" = true ]; then sheet_phone "$name"; else sheet_desktop "$name"; fi
  sheet_filter "$name"   # filtro di testo dell'elenco (punto 31)

  # le mie navi e avvisi (lotto B, media-3, punti 26, 28, 48): solo con il server locale (la nave della fixture)
  [ -n "${SMOKE_URL:-}" ] || favs_check "$name"

  # zone (lotto B, media-4, punto 47): solo con il server locale (LAGUNA PRIMA in moto verso est)
  [ -n "${SMOKE_URL:-}" ] || zones_check "$name"

  # mappa e uso (gruppo 5, lotto B, punti 81, 59, 39, 79, 80, 78): solo con il server locale
  if [ -z "${SMOKE_URL:-}" ]; then undo_check "$name"; units_check "$name"; views_check "$name"; saver_check "$name"; keys_check "$name"; stack_check "$name"; fi

  # link condivisibili (punto 25): solo con il server locale (la nave della fixture)
  [ -n "${SMOKE_URL:-}" ] || link_check "$name"

  # errori JavaScript e console.error (i warning, come Digitraffic non raggiungibile, non contano)
  local problems
  problems=$( { "${AB[@]}" errors --json; echo; "${AB[@]}" console --json; } | node -e '
    const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
    const out = [];
    for (const e of lines[0].data.errors || []) out.push("errore JS: " + (e.text || e.message || JSON.stringify(e)).split("\n")[0]);
    for (const m of lines[1].data.messages || []) if (m.type === "error") out.push("console.error: " + String(m.text).split("\n")[0]);
    process.stdout.write(out.join("\n"));')
  [ -z "$problems" ] || fail "$name: $problems"
  ok "$name: nessun errore JavaScript"
  "${AB[@]}" errors --clear >/dev/null; "${AB[@]}" console --clear >/dev/null

  # avviso offline (punto 75): dopo il controllo degli errori (i giri senza rete scrivono errori di rete in console)
  [ -n "${SMOKE_URL:-}" ] || notice_check "$name"
  # gruppo 5, lotto A (punti 54, 34): diretta e «Stato del server»
  [ -n "${SMOKE_URL:-}" ] || stream_check "$name"
  [ -n "${SMOKE_URL:-}" ] || health_check "$name"
  # gruppo 6, lotto A: attribuzione, riga «Fonti» e fonti in «Stato del server»
  [ -n "${SMOKE_URL:-}" ] || sources_check "$name"
  [ -n "${SMOKE_URL:-}" ] || sources_health_check "$name"
}

block_unpkg
check desktop 1280 800
# stessa sessione: niente filtri della passata desktop (punto 9) nella passata telefono
js "(localStorage.clear(), true)" >/dev/null
check telefono 390 844

# --- pagina incorporabile (punto 41) ----------------------------------------
# Solo con il server locale. Una pagina ospite (vesselfinder.html su 127.0.0.1) con un <iframe> su http://localhost:PORTA/embed.html?mmsi=247123450, quindi
# di un altro sito (se il server mandasse X-Frame-Options o una CSP restrittiva l'iframe resterebbe vuoto); a 1280 e a 390 px, dentro l'iframe: il marcatore della nave, la
# scheda con LAGUNA PRIMA, l'attribuzione di OpenStreetMap e la riga delle fonti visibili, pulsanti di zoom da almeno 44 px a 390,
# nessun errore JavaScript né console.error (init script in ogni frame); con ?mmsi=abc il messaggio. Screenshot <dim>-embed.png.
embed_check() {
  local name="$1" w="$2" h="$3" src="http://localhost:$PORT/embed.html"
  cat > "$TMP/embed-errori.js" <<'JS'
(function () {
  window.__embedErrors = [];
  addEventListener('error', function (e) { window.__embedErrors.push(String(e.message)); });
  var ce = console.error;
  console.error = function () { window.__embedErrors.push([].join.call(arguments, ' ')); ce.apply(console, arguments); };
})();
JS
  AB=(agent-browser --session "$SESSION-embed-$name" --init-script "$TMP/embed-errori.js")
  block_unpkg
  "${AB[@]}" set viewport "$w" "$h" >/dev/null
  # pagina ospite di un altro indirizzo (127.0.0.1 contro localhost, quindi un altro sito per il browser): Chrome non carica un
  # iframe di un server locale dentro about:blank (la sua pagina vuota non è nella stessa rete), una pagina servita da lì sì
  "${AB[@]}" open "http://127.0.0.1:$PORT/vesselfinder.html" >/dev/null || fail "embed $name: la pagina ospite non si apre"
  js "(document.body.innerHTML = '<iframe id=\"e\" title=\"BoatRadar\" src=\"$src?mmsi=247123450\" style=\"position:fixed;inset:0;width:100%;height:100%;border:0\"></iframe>', true)" >/dev/null
  "${AB[@]}" frame "#e" >/dev/null || fail "embed $name: l'iframe non si apre"
  "${AB[@]}" wait --fn "document.querySelector('.emb-ship') && document.getElementById('card').textContent.includes('LAGUNA PRIMA')" >/dev/null \
    || { "${AB[@]}" frame main >/dev/null; "${AB[@]}" screenshot "$OUT/$name-embed-errore.png" >/dev/null || true
         fail "embed $name: niente marcatore o scheda di LAGUNA PRIMA nell'iframe · messaggio «$(js "document.getElementById('msg')?.textContent")»"; }
  local geo
  geo=$(js "(() => {
    const vis = e => { if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
    const out = [], at = document.querySelector('.leaflet-control-attribution'), src = document.getElementById('sources'), card = document.getElementById('card');
    if (!vis(document.querySelector('.emb-ship'))) out.push('marcatore fuori vista');
    if (!vis(at) || !/OpenStreetMap/.test(at.textContent)) out.push('attribuzione di OpenStreetMap non visibile');
    const compact = $w <= 340 || $h <= 380, tiny = $h <= 200 || $w <= 240;
    // scheda compatta (poco spazio): la riga delle fonti non c'è, restano nome e righe essenziali; mai oltre il bordo
    if (compact) {
      if (src.hidden === false && vis(src)) out.push('scheda compatta con la riga delle fonti');
      const bx = document.getElementById('box').getBoundingClientRect();
      if (bx.top < 0 || bx.left < 0 || bx.bottom > innerHeight + 0.5 || bx.right > innerWidth + 0.5) out.push('scheda oltre il bordo: ' + [bx.left, bx.top, bx.right, bx.bottom].map(Math.round));
      if (!vis(document.querySelector('.ec-row.ec-ess')) || vis(document.querySelector('.ec-row:not(.ec-ess)'))) out.push('righe della scheda compatta: solo le essenziali');
    } else if (!vis(src) || !/Fonti dei dati AIS/.test(src.textContent) || !src.querySelector('a')) out.push('riga delle fonti non visibile o senza link');
    // il marcatore non è mai sotto la scheda (nemmeno in parte)
    { const m = document.querySelector('.emb-ship').getBoundingClientRect(), b = document.getElementById('box').getBoundingClientRect();
      if (m.left < b.right && m.right > b.left && m.top < b.bottom && m.bottom > b.top) out.push('la scheda copre il marcatore: ' + [m.left, m.top, m.right, m.bottom].map(Math.round) + ' contro ' + [b.left, b.top, b.right, b.bottom].map(Math.round));
      if (m.left < 0 || m.top < 0 || m.right > innerWidth || m.bottom > innerHeight) out.push('marcatore non interamente in vista'); }
    if (!vis(card) || !card.textContent.includes('247123450')) out.push('scheda senza MMSI');
    if (!/LAGUNA PRIMA/.test(card.textContent) || !/Ultimo segnale/.test(card.textContent) || !/Velocità/.test(card.textContent)) out.push('scheda senza nome, velocità o ultimo segnale');
    if (document.getElementById('msg').hidden === false) out.push('messaggio visibile: ' + document.getElementById('msg').textContent);
    const z = [...document.querySelectorAll('.leaflet-control-zoom a')].map(a => Math.round(a.getBoundingClientRect().height));
    if (z.length !== 2) out.push('pulsanti di zoom: ' + z.length);
    if (tiny) { /* minuscolo: niente pulsanti di zoom, rotella e pizzico */ }
    else if ($w < 641 && z.some(x => x < 44)) out.push('pulsanti di zoom alti ' + z.join(' e ') + ' px, meno di 44');
    const errs = window.__embedErrors || [];
    if (errs.length) out.push('errori: ' + errs.join(' | '));
    if (!tiny && card.getBoundingClientRect().bottom > at.getBoundingClientRect().top + 1 && card.getBoundingClientRect().right > at.getBoundingClientRect().left) out.push('la scheda copre l\'attribuzione');
    return out.length ? out.join('; ') : 'ok ' + z.join(',') + ' px';
  })()" | tr -d '"')
  case "$geo" in ok*) ;; *) "${AB[@]}" frame main >/dev/null; "${AB[@]}" screenshot "$OUT/$name-embed-errore.png" >/dev/null || true; fail "embed $name: $geo" ;; esac
  "${AB[@]}" frame main >/dev/null
  "${AB[@]}" screenshot "$OUT/$name-embed.png" >/dev/null
  ok "embed $name: iframe con marcatore, LAGUNA PRIMA in scheda, attribuzione e fonti visibili, zoom ${geo#ok }, nessun errore"
  # MMSI non valido: il messaggio, nessuna scheda
  js "(document.getElementById('e').src = '$src?mmsi=abc', true)" >/dev/null
  "${AB[@]}" wait 500 >/dev/null
  "${AB[@]}" frame "#e" >/dev/null || fail "embed $name: l'iframe non si riapre"
  "${AB[@]}" wait --fn "/Manca un MMSI valido: usa embed.html\\?mmsi=123456789/.test(document.getElementById('msg').textContent) && document.getElementById('msg').hidden === false" >/dev/null \
    || fail "embed $name: con ?mmsi=abc nessun messaggio ($(js "document.getElementById('msg')?.textContent"))"
  "${AB[@]}" frame main >/dev/null
  ok "embed $name: ?mmsi=abc → «Manca un MMSI valido: usa embed.html?mmsi=123456789»"
}
if [ -z "${SMOKE_URL:-}" ]; then
  embed_check desktop 1280 800
  embed_check telefono 390 844
  # poco spazio, come nell'esempio di deploy/README.md (400×300), a 320 di larghezza e minuscolo (200×150)
  embed_check piccolo 400 300
  embed_check stretto 320 480
  embed_check minuscolo 200 150
fi

# --- orologio 40 min avanti (punto 8) --------------------------------------
# Un init script sposta avanti di 40 min l'ora della pagina (Date) e serverTime di /api/status, come se le posizioni
# ricevute fossero di 40 min fa: le navi in moto (limite 30 min) spariscono, quella ormeggiata della fixture
# (NORDIC TRADER, 538001234, conservata 6 h) resta, tratteggiata, con il pallino rosso e l'età in scheda.
# Solo con il server locale: sulla pagina pubblicata le navi e i loro stati non sono noti in anticipo.
if [ -z "${SMOKE_URL:-}" ]; then
  cat > "$TMP/orologio-40.js" <<'JS'
(function () {
  if (window.top !== window) return;
  var OFF = 40 * 60 * 1000, RealDate = Date, realNow = RealDate.now.bind(RealDate);
  function ShiftedDate() {
    var a = Array.prototype.slice.call(arguments);
    if (!(this instanceof ShiftedDate)) return new RealDate(realNow() + OFF).toString();
    return a.length ? new (Function.prototype.bind.apply(RealDate, [null].concat(a)))() : new RealDate(realNow() + OFF);
  }
  ShiftedDate.prototype = RealDate.prototype;
  ShiftedDate.now = function () { return realNow() + OFF; };
  ShiftedDate.parse = RealDate.parse; ShiftedDate.UTC = RealDate.UTC;
  window.Date = ShiftedDate;
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = String(input && input.url || input);
    return realFetch(input, init).then(function (res) {
      // lotto C: anche l'ora del server nell'intestazione di /api/locations (orologio della pagina senza /api/status)
      if (/\/api\/locations/.test(url) && res.headers.get('X-Server-Time')) {
        var h = new Headers(res.headers);
        h.set('X-Server-Time', String(Number(h.get('X-Server-Time')) + OFF));
        return new Response(res.body, { status: res.status, headers: h });
      }
      if (!/\/api\/status/.test(url)) return res;
      return res.clone().json().then(function (j) {
        if (typeof j.serverTime === 'number') j.serverTime += OFF;
        return new Response(JSON.stringify(j), { status: res.status, headers: { 'Content-Type': 'application/json' } });
      });
    });
  };
})();
JS
  AB=(agent-browser --session "$SESSION-40min" --init-script "$TMP/orologio-40.js")
  block_unpkg
  STILL=538001234 MOVING=247123450
  "${AB[@]}" set viewport 1280 800 >/dev/null
  "${AB[@]}" open "$URL" >/dev/null || fail "40 min: la pagina non si apre"
  "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.has($STILL)" >/dev/null \
    || fail "40 min: la nave ormeggiata $STILL non è in mappa · stato: $(js "document.getElementById('status')?.textContent")"
  [ "$(js "markers.has($MOVING)")" = false ] || fail "40 min: la nave in moto $MOVING è ancora in mappa"
  dash=$(js "markers.get($STILL).marker.options.dashArray" | tr -d '"')
  [ "$dash" = "3 2" ] || fail "40 min: la nave ormeggiata non è tratteggiata (dashArray $dash)"
  tip=$(js "tooltipText($STILL)" | tr -d '"')
  case "$tip" in *"posizione di 40 min fa"*) ;; *) fail "40 min: tooltip «$tip»" ;; esac
  ok "40 min: in moto tolta, ormeggiata tratteggiata (dashArray $dash) · tooltip «$tip»"
  js "map.setView(markers.get($STILL).marker.getLatLng(), 12, { animate: false }), true" >/dev/null
  "${AB[@]}" wait 300 >/dev/null
  point=$(js "(() => { const r = document.getElementById('map').getBoundingClientRect();
    const p = map.latLngToContainerPoint(markers.get($STILL).marker.getLatLng());
    return Math.round(r.left + p.x) + ' ' + Math.round(r.top + p.y); })()" | tr -d '"')
  "${AB[@]}" mouse move $point >/dev/null
  "${AB[@]}" mouse down >/dev/null
  "${AB[@]}" mouse up >/dev/null
  "${AB[@]}" wait --fn "getComputedStyle(document.getElementById('panel')).display !== 'none'
    && document.getElementById('content').textContent.includes('$STILL')" >/dev/null \
    || { "${AB[@]}" screenshot "$OUT/40min-errore.png" >/dev/null || true; fail "40 min: il clic sulla nave ormeggiata non apre la scheda"; }
  row=$(js "(() => { const tr = [...document.querySelectorAll('#content tr')].find(t => t.cells[0]?.textContent === 'Ultimo segnale');
    return tr ? (tr.querySelector('.age')?.className || 'senza pallino') + ' | ' + tr.cells[1].textContent : 'riga assente'; })()" | tr -d '"')
  case "$row" in "age age-rosso | posizione di 40 min fa ("*) ;; *) "${AB[@]}" screenshot "$OUT/40min-errore.png" >/dev/null || true
    fail "40 min: riga «Ultimo segnale»: $row" ;; esac
  ok "40 min: scheda «$row»"
  "${AB[@]}" screenshot "$OUT/40min.png" >/dev/null
  problems=$( { "${AB[@]}" errors --json; echo; "${AB[@]}" console --json; } | node -e '
    const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
    const out = [];
    for (const e of lines[0].data.errors || []) out.push("errore JS: " + (e.text || e.message || JSON.stringify(e)).split("\n")[0]);
    for (const m of lines[1].data.messages || []) if (m.type === "error") out.push("console.error: " + String(m.text).split("\n")[0]);
    process.stdout.write(out.join("\n"));')
  [ -z "$problems" ] || fail "40 min: $problems"
  ok "40 min: nessun errore JavaScript"
fi

# --- server di riserva (punto 86) ------------------------------------------
# Un init script scrive window.BOATRADAR_APIS come config.js di Pages (in locale server.js serve config.js vuoto),
# svuota sessionStorage (scheda nuova) e annota le richieste. Il primo server è 127.0.0.1:9, dove non risponde nessuno
# (Chrome lo rifiuta subito), il secondo è il server di prova. Gli errori di rete verso 127.0.0.1:9 sono attesi.
if [ -z "${SMOKE_URL:-}" ]; then
  DEAD_API="http://127.0.0.1:9/api" GOOD_API="http://127.0.0.1:$PORT/api"
  apis_init() {   # $1 = file, $2 = JSON dei server
    node -e '
      const [file, apis] = process.argv.slice(1);
      JSON.parse(apis);   // JSON non valido: errore subito, non nella pagina
      require("fs").writeFileSync(file, "(function(){if(window.top!==window)return;window.BOATRADAR_APIS=" + apis + ";" +
        "try{sessionStorage.removeItem(\"boatradar:api\")}catch(e){}" +
        "var f=window.fetch;window.__smokeFetched=[];window.fetch=function(i){window.__smokeFetched.push(String(i&&i.url||i));" +
        "return f.apply(this,arguments)};})();");
    ' "$1" "$2" || fail "SMOKE_APIS non è JSON valido: $2"
  }
  # errori JavaScript e console.error, tranne le richieste fallite verso il server morto
  page_problems() {
    { "${AB[@]}" errors --json; echo; "${AB[@]}" console --json; } | node -e '
      const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
      const expected = t => /127\.0\.0\.1:9\b|ERR_UNSAFE_PORT|ERR_CONNECTION_REFUSED|Failed to load resource/.test(t);
      const out = [];
      for (const e of lines[0].data.errors || []) out.push("errore JS: " + (e.text || e.message || JSON.stringify(e)).split("\n")[0]);
      for (const m of lines[1].data.messages || []) if (m.type === "error" && !expected(String(m.text))) out.push("console.error: " + String(m.text).split("\n")[0]);
      process.stdout.write(out.join("\n"));'
  }
  DEFAULT_APIS="[{\"url\":\"$DEAD_API\",\"name\":\"VM Oracle\",\"sleeps\":false},{\"url\":\"$GOOD_API\",\"name\":\"Render\",\"sleeps\":true}]"
  apis_init "$TMP/riserva.js" "${SMOKE_APIS:-$DEFAULT_APIS}"
  for size in "desktop 1280 800" "telefono 390 844"; do
    set -- $size
    AB=(agent-browser --session "$SESSION-riserva-$1" --init-script "$TMP/riserva.js")
    block_unpkg
    "${AB[@]}" set viewport "$2" "$3" >/dev/null
    "${AB[@]}" open "$URL" >/dev/null || fail "riserva $1: la pagina non si apre"
    "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 0
      && / · server di riserva \(Render\)$/.test(document.getElementById('status').textContent)" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/riserva-$1-errore.png" >/dev/null || true
           fail "riserva $1: niente navi dal secondo server · stato: $(js "document.getElementById('status')?.textContent")"; }
    tried=$(js "window.__smokeFetched.filter(u => u.startsWith('$DEAD_API/locations?bbox=')).length")
    [ "$tried" = 2 ] || fail "riserva $1: la pagina ha provato $tried volte il server morto prima di passare (attese 2)"
    saved=$(js "sessionStorage.getItem('boatradar:api')" | tr -d '"')
    [ "$saved" = "$GOOD_API" ] || fail "riserva $1: sessionStorage ricorda «$saved», non $GOOD_API"
    ok "riserva $1: $(js "markers.size") navi dal secondo server · stato «$(js "document.getElementById('status').textContent" | tr -d '"')»"
    "${AB[@]}" screenshot "$OUT/riserva-$1.png" >/dev/null
    problems=$(page_problems)
    [ -z "$problems" ] || fail "riserva $1: $problems"
    ok "riserva $1: nessun errore JavaScript (a parte le richieste al server morto)"
  done

  # primo server buono: resta sul primo, al secondo (qui morto) non arriva nessuna richiesta, neanche al giro dopo
  apis_init "$TMP/primo-buono.js" "[{\"url\":\"$GOOD_API\",\"name\":\"VM Oracle\",\"sleeps\":false},{\"url\":\"$DEAD_API\",\"name\":\"Render\",\"sleeps\":true}]"
  AB=(agent-browser --session "$SESSION-primo-buono" --init-script "$TMP/primo-buono.js")
  block_unpkg
  "${AB[@]}" set viewport 1280 800 >/dev/null
  "${AB[@]}" open "$URL" >/dev/null || fail "primo buono: la pagina non si apre"
  "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 0" >/dev/null \
    || fail "primo buono: nessuna nave · stato: $(js "document.getElementById('status')?.textContent")"
  js "tick().then(() => true)" >/dev/null
  status=$(js "document.getElementById('status').textContent" | tr -d '"')
  case "$status" in *riserva*) fail "primo buono: la riga di stato parla del server di riserva: «$status»" ;; esac
  second=$(js "window.__smokeFetched.filter(u => u.startsWith('$DEAD_API')).length")
  [ "$second" = 0 ] || fail "primo buono: $second richieste al secondo server"
  ok "primo buono: resta sul primo, nessuna richiesta al secondo · stato «$status»"
  problems=$(page_problems)
  [ -z "$problems" ] || fail "primo buono: $problems"

  # ritorno al primo dopo 5 min (PRIMARY_RECHECK_MS): il primo «torna» quando window.__smokePrimaryUp è vero (le sue
  # richieste vanno allora al server di prova, ma la pagina vede sempre il suo indirizzo); window.__smokeShift sposta
  # avanti l'ora della pagina e serverTime di /api/status, così l'orologio corretto della pagina va avanti di tanto.
  cat > "$TMP/ritorno.js" <<JS
(function () {
  if (window.top !== window) return;
  window.BOATRADAR_APIS = [{"url":"$DEAD_API","name":"VM Oracle","sleeps":false},{"url":"$GOOD_API","name":"Render","sleeps":true}];
  try { sessionStorage.removeItem('boatradar:api'); } catch (e) {}
  window.__smokeShift = 0; window.__smokePrimaryUp = false; window.__smokeFetched = [];
  var RealDate = Date, realNow = RealDate.now.bind(RealDate);
  function ShiftedDate() {
    var a = Array.prototype.slice.call(arguments);
    if (!(this instanceof ShiftedDate)) return new RealDate(realNow() + window.__smokeShift).toString();
    return a.length ? new (Function.prototype.bind.apply(RealDate, [null].concat(a)))() : new RealDate(realNow() + window.__smokeShift);
  }
  ShiftedDate.prototype = RealDate.prototype;
  ShiftedDate.now = function () { return realNow() + window.__smokeShift; };
  ShiftedDate.parse = RealDate.parse; ShiftedDate.UTC = RealDate.UTC;
  window.Date = ShiftedDate;
  var realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = String(input && input.url || input);
    window.__smokeFetched.push(url);
    if (window.__smokePrimaryUp && url.indexOf('$DEAD_API') === 0) input = '$GOOD_API' + url.slice('$DEAD_API'.length);
    return realFetch(input, init).then(function (res) {
      if (/\/api\/locations/.test(url) && res.headers.get('X-Server-Time')) {   // lotto C: idem per X-Server-Time
        var h = new Headers(res.headers);
        h.set('X-Server-Time', String(Number(h.get('X-Server-Time')) + window.__smokeShift));
        return new Response(res.body, { status: res.status, headers: h });
      }
      if (!/\/api\/status/.test(url) || !res.ok) return res;
      return res.clone().json().then(function (j) {
        if (typeof j.serverTime === 'number') j.serverTime += window.__smokeShift;
        return new Response(JSON.stringify(j), { status: res.status, headers: { 'Content-Type': 'application/json' } });
      });
    });
  };
})();
JS
  for size in "desktop 1280 800" "telefono 390 844"; do
    set -- $size
    AB=(agent-browser --session "$SESSION-ritorno-$1" --init-script "$TMP/ritorno.js")
    block_unpkg
    "${AB[@]}" set viewport "$2" "$3" >/dev/null
    "${AB[@]}" open "$URL" >/dev/null || fail "ritorno $1: la pagina non si apre"
    "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 0
      && / · server di riserva \(Render\)$/.test(document.getElementById('status').textContent)" >/dev/null \
      || fail "ritorno $1: la pagina non passa al secondo · stato: $(js "document.getElementById('status')?.textContent")"
    # il primo torna, ma prima di 5 min la pagina non lo prova (le viste al primo restano i due tentativi iniziali)
    dead_views="window.__smokeFetched.filter(u => u.startsWith('$DEAD_API/locations?bbox=')).length"
    js "window.__smokePrimaryUp = true" >/dev/null
    js "tick().then(() => tick()).then(() => true)" >/dev/null
    early=$(js "$dead_views")
    [ "$early" = 2 ] || fail "ritorno $1: $early viste chieste al primo prima di 5 min (attese 2, i tentativi iniziali)"
    # 5 min e 5 s dopo: il giro successivo fa la prova (la stessa vista), quello dopo ancora torna al primo
    js "window.__smokeShift = 305000" >/dev/null
    js "tick().then(() => true)" >/dev/null
    "${AB[@]}" wait --fn "sessionStorage.getItem('boatradar:api') === '$DEAD_API'" >/dev/null \
      || fail "ritorno $1: dopo la prova il primo non è ricordato · viste al primo $(js "$dead_views")"
    js "tick().then(() => true)" >/dev/null
    "${AB[@]}" wait --fn "markers.size > 0 && !/riserva/.test(document.getElementById('status').textContent)" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/ritorno-$1-errore.png" >/dev/null || true
           fail "ritorno $1: ancora sul secondo · stato: $(js "document.getElementById('status').textContent")"; }
    views=$(js "$dead_views")
    [ "$views" -ge 4 ] || fail "ritorno $1: prova e vista del giro dopo non chieste al primo ($views viste, attese almeno 4)"
    ok "ritorno $1: dopo 5 min una prova e il ritorno al primo · $(js "markers.size") navi · stato «$(js "document.getElementById('status').textContent" | tr -d '"')»"
    "${AB[@]}" screenshot "$OUT/ritorno-$1.png" >/dev/null
    problems=$(page_problems)
    [ -z "$problems" ] || fail "ritorno $1: $problems"
  done

  # --- traffico (lotto C, punti 21, 66, 56) ----------------------------------
  # Le richieste si contano con un init script (window.__smokeFetched, con l'ora di partenza). Il giro periodico (15 s)
  # può cadere in una finestra di misura: allora la misura si ripete, al più 3 volte.
  # Gruppo 5, lotto A (punto 54): qui si misura il polling (vista e delta con since=), come in un browser senza EventSource;
  # la diretta la verifica stream_check.
  cat > "$TMP/traffico.js" <<'JS'
(function () {
  if (window.top !== window) return;
  window.EventSource = undefined;
  window.__smokeFetched = [];
  var f = window.fetch;
  window.fetch = function (i) { window.__smokeFetched.push({ url: String(i && i.url || i), t: performance.now() }); return f.apply(this, arguments); };
})();
JS
  bbox_since='(t0) => window.__smokeFetched.filter(r => r.t >= t0 && r.url.includes("/locations?bbox")).length'
  for size in "desktop 1280 800" "telefono 390 844"; do
    set -- $size
    AB=(agent-browser --session "$SESSION-traffico-$1" --init-script "$TMP/traffico.js")
    block_unpkg
    "${AB[@]}" set viewport "$2" "$3" >/dev/null
    "${AB[@]}" open "$URL" >/dev/null || fail "traffico $1: la pagina non si apre"
    "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 0 && /in mappa/.test(document.getElementById('status').textContent)" >/dev/null \
      || fail "traffico $1: nessuna nave · stato: $(js "document.getElementById('status')?.textContent")"
    first=$(js "window.__smokeFetched.find(r => r.url.includes('/locations?bbox')).url" | tr -d '"')
    case "$first" in *"&fmt=2"*) ;; *) fail "traffico $1: la vista non chiede fmt=2: $first" ;; esac
    js "tick().then(() => tick()).then(() => true)" >/dev/null
    st=$(js "window.__smokeFetched.filter(r => /\/api\/status$/.test(r.url)).length")
    [ "$st" = 1 ] || fail "traffico $1: $st richieste /api/status in tre giri (attesa 1: lo stato arriva con la vista)"
    ok "traffico $1: vista con fmt=2, /api/status solo al primo giro ($(js "viewStats.statusSkipped") risparmiati)"
    for try in 1 2 3; do
      got=$(js "(async () => { await new Promise(r => setTimeout(r, 400)); const t0 = performance.now();
        map.panBy([30, 0], { animate: false }); await new Promise(r => setTimeout(r, 1000)); return ($bbox_since)(t0); })()")
      [ "$got" = 0 ] && break
      echo "· traffico $1: spostamento di 30 px: misura $try: $got richieste (forse un giro periodico), ripeto"
    done
    [ "$got" = 0 ] || fail "traffico $1: uno spostamento di 30 px ha fatto $got richieste /locations?bbox (attese 0)"
    ok "traffico $1: spostamento di 30 px dentro la vista chiesta, nessuna richiesta ($(js "viewStats.skipped") spostamenti senza giro)"
    for try in 1 2 3; do
      got=$(js "(async () => { const z = map.getZoom(), t0 = performance.now();
        map.setZoom(z - 1, { animate: false }); await new Promise(r => setTimeout(r, 50)); map.setZoom(z - 2, { animate: false });
        await new Promise(r => setTimeout(r, 1500)); const n = ($bbox_since)(t0); map.setZoom(z, { animate: false });
        await new Promise(r => setTimeout(r, 1200)); return n; })()")
      [ "$got" = 1 ] && break
      echo "· traffico $1: due cambi di vista: misura $try: $got richieste, ripeto"
    done
    [ "$got" = 1 ] || fail "traffico $1: due cambi di vista ravvicinati hanno fatto $got richieste /locations?bbox (attesa 1)"
    ok "traffico $1: due cambi di vista ravvicinati, una sola richiesta"
    # due giri di fila: il secondo è un aggiornamento incrementale (since= = time della risposta di prima, boot=)
    js "tick().then(() => tick()).then(() => true)" >/dev/null
    last=$(js "window.__smokeFetched.filter(r => r.url.includes('/locations?bbox')).at(-1).url" | tr -d '"')
    case "$last" in *"since="*"boot="*) ;; *) fail "traffico $1: il secondo giro non chiede un aggiornamento incrementale: $last" ;; esac
    sizes=$(js "(() => { const e = performance.getEntriesByType('resource').filter(x => x.name.includes('/locations?bbox'));
      const full = e.filter(x => !x.name.includes('since=')).at(-1), delta = e.filter(x => x.name.includes('since=')).at(-1);
      const kb = x => x ? (x.transferSize / 1024).toFixed(1) + ' KB (corpo ' + (x.encodedBodySize / 1024).toFixed(1) + ' KB)' : 'n.d.';
      return 'completa ' + kb(full) + ', delta ' + kb(delta) + ', navi in mappa ' + markers.size; })()" | tr -d '"')
    ok "traffico $1: secondo giro incrementale (since=, boot=) · peso trasferito: $sizes"
    problems=$(page_problems)
    [ -z "$problems" ] || fail "traffico $1: $problems"
  done

  # --- storico (lotto A, media-3, punti 20, 65, 45) ----------------------------
  # Server tutto suo (smoke-server.js --storico --openwaters, porta + 2): scia con un fix ogni 5 s, SPARITA (247000999)
  # mandata una volta sola, che dopo circa 20 s diventa una nave sparita, e il finto Open Waters con la scia precedente di
  # VELA BLU (Piano 88.4). A 1280 e 390: scia di LAGUNA PRIMA con almeno 3 punti sotto le navi, scia di VELA BLU con i punti
  # di Open Waters, clic vero sull'interruttore «Navi sparite» e sul pallino di SPARITA.
  # le sessioni di prima si chiudono qui: con troppi browser aperti il demone di agent-browser smette di rispondere
  for s in "" -40min riserva-desktop riserva-telefono primo-buono ritorno-desktop ritorno-telefono traffico-desktop traffico-telefono; do
    agent-browser --session "$SESSION$([ -n "$s" ] && [ "$s" != -40min ] && echo "-$s" || echo "$s")" close >/dev/null 2>&1 || true
  done
  SPORT=$((PORT + 2))
  node tools/smoke-server.js "$SPORT" --storico --openwaters > "$TMP/storico.log" 2>&1 &
  STORICO_PID=$!
  for _ in $(seq 1 150); do
    grep -q '^pronto ' "$TMP/storico.log" && break
    kill -0 "$STORICO_PID" 2>/dev/null || { cat "$TMP/storico.log" >&2; fail "il server dello storico si è fermato"; }
    sleep 0.1
  done
  grep -q '^pronto ' "$TMP/storico.log" || { cat "$TMP/storico.log" >&2; fail "il server dello storico non è pronto dopo 15 s"; }
  SURL="http://127.0.0.1:$SPORT/"
  # condizione (espressione con await) chiesta al server dalla pagina una volta al secondo, al massimo 45 volte
  wait_server() {
    local i
    for i in $(seq 1 45); do
      [ "$(js "(async () => { try { return !!($1); } catch { return false; } })()")" = true ] && return 0
      sleep 1
    done
    return 1
  }
  for size in "desktop 1280 800" "telefono 390 844"; do
    set -- $size
    name="$1"
    AB=(agent-browser --session "$SESSION-storico-$1")
    block_unpkg
    "${AB[@]}" set viewport "$2" "$3" >/dev/null
    "${AB[@]}" open "$SURL" >/dev/null || fail "storico $1: la pagina non si apre"
    js "(localStorage.clear(), true)" >/dev/null
    "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.has(247123450)" >/dev/null || fail "storico $1: LAGUNA PRIMA non arriva"
    # il server ha almeno 3 fix di LAGUNA PRIMA (uno ogni 5 s): poi la scheda (al massimo 40 s)
    wait_server "(await (await fetch('/api/track?mmsi=247123450')).json()).rows.length >= 3" \
      || fail "storico $1: il server non ha 3 fix di LAGUNA PRIMA in 45 s"
    # QA g8, punto 7: controllo e azione nella stessa valutazione (fra due comandi di agent-browser un giro della vista
    # superata può togliere la nave per un giro: markers.get(…) diventava undefined); ripetuta finché la nave c'è
    "${AB[@]}" wait --fn "(() => { const m = markers.get(247123450); if (!m) return false;
      map.setView(m.marker.getLatLng(), 15, { animate: false }); select(247123450); return true; })()" >/dev/null \
      || fail "storico $1: LAGUNA PRIMA non è in mappa per la scheda"
    "${AB[@]}" wait --fn "trail.state === 'done' && trail.layers.length > 0" >/dev/null || fail "storico $1: la scia non si disegna (stato $(js "trail.state"))"
    tr=$(js "(() => { const z = p => Number(getComputedStyle(map.getPane(p)).zIndex);
      return trailPoints().length + ' ' + z('trail') + ' ' + z('overlayPane') + ' ' + trail.layers.length; })()" | tr -d '"')
    read -r npts ztrail zover nlayers <<<"$tr"
    [ "$npts" -ge 3 ] || fail "storico $1: la scia ha $npts punti (almeno 3)"
    [ "$ztrail" -lt "$zover" ] || fail "storico $1: il pane trail (zIndex $ztrail) non sta sotto le navi ($zover)"
    "${AB[@]}" wait --fn "/punti/.test(document.getElementById('trail-info')?.textContent || '')" >/dev/null || fail "storico $1: la riga «Scia» non conta i punti"
    "${AB[@]}" screenshot "$OUT/$1-scia.png" >/dev/null
    ok "storico $1: scia di LAGUNA PRIMA con $npts punti ($nlayers tratti e frecce), pane trail $ztrail sotto le navi $zover · «$(js "document.getElementById('trail-info').textContent" | tr -d '"')»"
    js "(closePanel(), true)" >/dev/null
    # Piano 88.4: VELA BLU (247987650) ha la scia locale corta: il server le unisce i 6 punti del finto Open Waters
    js "(map.setView([44.4056, 8.9201], 11, { animate: false }), true)" >/dev/null   # QA: VELA BLU è a Genova
    # QA g8, punto 7: VELA BLU è ancora in markers dalla vista del mondo, ma un giro della vista di Venezia partito prima
    # del setView la può togliere fra due comandi: controllo e azione nella stessa valutazione, ripetuta finché c'è
    "${AB[@]}" wait --fn "(() => { const m = markers.get(247987650); if (!m) return false;
      map.setView(m.marker.getLatLng(), 11, { animate: false }); select(247987650); return true; })()" >/dev/null \
      || fail "storico $1: VELA BLU non arriva"
    "${AB[@]}" wait --fn "trail.mmsi === 247987650 && trail.state === 'done' && trail.ext?.rows > 0 && trail.layers.length > 0" >/dev/null \
      || fail "storico $1: la scia di Open Waters di VELA BLU non arriva (stato $(js "trail.state"), ext $(js "JSON.stringify(trail.ext)"))"
    "${AB[@]}" wait --fn "/Open Waters AIS/.test(document.getElementById('trail-info')?.textContent || '')" >/dev/null \
      || fail "storico $1: la riga «Scia» non cita Open Waters AIS («$(js "document.getElementById('trail-info')?.textContent" | tr -d '"')»)"
    owpts=$(js "trailPoints().length")
    [ "$owpts" -ge 6 ] || fail "storico $1: la scia di VELA BLU ha $owpts punti (almeno 6)"
    # QA 5: il finto /v1/vessels rende già Open Waters fonte citata dal server; la citazione per la scia è trailOwCredit
    "${AB[@]}" wait --fn "trailOwCredit === true && credits.sources?.includes('openwaters')
      && /Open Waters/.test(document.querySelector('.leaflet-control-attribution')?.textContent || '')" >/dev/null \
      || fail "storico $1: l'attribuzione della mappa non cita Open Waters per la scia mostrata (trailOwCredit $(js "trailOwCredit"))"
    # tutta la scia nell'area libera (a sinistra della scheda su computer, sopra la scheda a metà su telefono); un giro della
    # vista di Venezia partito prima di setView può togliere VELA BLU per un giro: torna con include= al giro dopo
    "${AB[@]}" wait --fn "markers.has(247987650)" >/dev/null || fail "storico $1: VELA BLU non è in mappa dopo la scelta"
    js "(() => { const b = L.latLngBounds(trailPoints().map(r => [r[2], r[1]])), m = markers.get(247987650);
      if (m) b.extend(m.marker.getLatLng());
      const phone = innerWidth <= 640; map.fitBounds(b, { animate: false, maxZoom: 12, paddingTopLeft: [30, phone ? 170 : 130],
        paddingBottomRight: [phone ? 30 : 460, phone ? Math.round(innerHeight * 0.55) : 40] }); return true; })()" >/dev/null
    # QA 7: la riga «Scia» in vista nella scheda (su telefono, a metà, sta sotto: si scorre il contenuto della scheda)
    js "(document.getElementById('trail-info').scrollIntoView({ block: 'nearest' }), true)" >/dev/null
    "${AB[@]}" wait 500 >/dev/null
    vis=$(js "(() => { const r = document.getElementById('trail-info').getBoundingClientRect(), p = document.getElementById('panel').getBoundingClientRect();
      return r.height > 0 && r.top >= Math.max(0, p.top) && r.bottom <= Math.min(innerHeight, p.bottom) + 1; })()")
    [ "$vis" = true ] || fail "storico $1: la riga «Scia» non è visibile nella scheda prima dello screenshot"
    "${AB[@]}" screenshot "$OUT/$1-scia-ow.png" >/dev/null
    ok "storico $1: scia di VELA BLU con $owpts punti ($(js "trail.ext.rows") da Open Waters) · «$(js "document.getElementById('trail-info').textContent" | tr -d '"')»"
    js "(closePanel(), true)" >/dev/null
    # SPARITA diventa nave sparita sul server (circa 20 s dopo l'avvio, pulizia ogni 2 s)
    wait_server "(await (await fetch('/api/ghosts?bbox=12,45,13,46')).json()).rows.some(x => x[0] === 247000999)" \
      || fail "storico $1: SPARITA non diventa nave sparita in 45 s"
    js "(map.setView([45.40, 12.40], 12, { animate: false }), true)" >/dev/null
    # legenda aperta (su telefono parte chiusa) e clic vero sulla riga «Navi sparite»
    # su telefono, chiusa la scheda, il pannello in basso scende e la legenda (sopra di lui, --sheet-h) si sposta a fine
    # discesa: click_el aspetta pannello e riga fermi e controlla dove arriva il clic
    if [ "$(js "document.getElementById('legend').open")" != true ]; then
      click_el "$1-storico" "#legend > summary" 0 || fail "storico $1: titolo della legenda: $CLICK_WHY"
      "${AB[@]}" wait --fn "document.getElementById('legend').open" >/dev/null || fail "storico $1: la legenda non si apre"
    fi
    click_el "$1-storico" "#legend label:has(#ghosts)" 44 || fail "storico $1: riga «Navi sparite»: $CLICK_WHY"
    gh="$CLICK_H"
    "${AB[@]}" wait --fn "ghost.on && localStorage.getItem('boatradar:fantasmi') === '1'
      && ghost.layer?.getLayers().some(l => l.options.ghost === 247000999)" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$1-sparite-errore.png" >/dev/null || true; fail "storico $1: SPARITA non compare come nave sparita"; }
    op=$(js "ghost.layer.getLayers().find(l => l.options.ghost === 247000999).options.fillOpacity")
    [ "$op" = 0.4 ] || fail "storico $1: il pallino di SPARITA ha opacità $op (attesa 0,4)"
    js "(document.getElementById('legend').open = false, true)" >/dev/null
    "${AB[@]}" wait 300 >/dev/null
    read -r px py <<<"$(js "(() => { const r = document.getElementById('map').getBoundingClientRect(), c = map.latLngToContainerPoint([45.40, 12.40]);
      return Math.round(r.left + c.x) + ' ' + Math.round(r.top + c.y); })()" | tr -d '"')"
    click_at "$px" "$py"
    "${AB[@]}" wait --fn "selected === 247000999 && /Perché non si vede/.test(document.getElementById('content').textContent)
      && !!document.getElementById('why-gone')?.textContent" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$1-sparite-errore.png" >/dev/null || true; fail "storico $1: il clic sul pallino di SPARITA non apre la scheda con «Perché non si vede»"; }
    "${AB[@]}" screenshot "$OUT/$1-sparite.png" >/dev/null
    ok "storico $1: clic veri su «Navi sparite» (riga alta $gh px) e sul pallino di SPARITA (opacità $op) → «$(js "document.getElementById('why-gone').textContent" | tr -d '"')»"
    problems=$(page_problems)
    [ -z "$problems" ] || fail "storico $1: $problems"
    "${AB[@]}" close >/dev/null 2>&1 || true
  done

  # --- oltre (lotto A, media-4, punti 17, 19) ----------------------------------
  # Server tutto suo (smoke-server.js --oltre, porta + 3): i messaggi di test/fixtures/aisstream-oltre.json ogni 5 s. A 1280 e
  # 390: niente richieste a strati spenti, avviso e popup del radiofaro attivo, «Boe e fari» con un clic vero.
  kill "$STORICO_PID" 2>/dev/null || true
  OPORT=$((PORT + 3))
  node tools/smoke-server.js "$OPORT" --oltre > "$TMP/oltre.log" 2>&1 &
  OLTRE_PID=$!
  for _ in $(seq 1 150); do
    grep -q '^pronto ' "$TMP/oltre.log" && break
    kill -0 "$OLTRE_PID" 2>/dev/null || { cat "$TMP/oltre.log" >&2; fail "il server di «oltre» si è fermato"; }
    sleep 0.1
  done
  grep -q '^pronto ' "$TMP/oltre.log" || { cat "$TMP/oltre.log" >&2; fail "il server di «oltre» non è pronto dopo 15 s"; }
  OURL="http://127.0.0.1:$OPORT/"
  # legenda aperta (su telefono parte chiusa), riga dell'interruttore $2 in vista e scoperta: stampa «x y altezza»
  # Legenda aperta (clic vero sul titolo) e clic vero sulla riga dell'interruttore #$2, con click_el: pagina ferma (su
  # telefono il pannello in basso e la legenda si spostano a fine discesa) e clic controllato dove arriva
  legend_click() {
    if [ "$(js "document.getElementById('legend').open")" != true ]; then
      click_el "$3" "#legend > summary" 0 || fail "$1: titolo della legenda: $CLICK_WHY"
      "${AB[@]}" wait --fn "document.getElementById('legend').open" >/dev/null || fail "$1: la legenda non si apre"
    fi
    # il riquadro «Oltre le navi» (details) si apre da script: qui conta il clic vero sull'interruttore
    js "(document.getElementById('layers-box').open = true, true)" >/dev/null
    click_el "$3" "#legend label:has(#$2)" 44 || fail "$1: riga di #$2: $CLICK_WHY"
  }
  for size in "desktop 1280 800" "telefono 390 844"; do
    set -- $size
    name="$1"
    AB=(agent-browser --session "$SESSION-oltre-$1")
    block_unpkg
    "${AB[@]}" set viewport "$2" "$3" >/dev/null
    "${AB[@]}" open "$OURL" >/dev/null || fail "oltre $1: la pagina non si apre"
    js "(localStorage.clear(), true)" >/dev/null
    "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.has(247123450)" >/dev/null || fail "oltre $1: LAGUNA PRIMA non arriva"
    js "(() => { if (window.__oltreFetch) return true; window.__oltreFetch = []; const f = window.fetch;
      window.fetch = function (i) { const u = String(i && i.url || i); if (/\/api\/(objects|coverage)\?/.test(u)) window.__oltreFetch.push(u); return f.apply(this, arguments); };
      return true; })()" >/dev/null
    # strati spenti: nessuna richiesta in 2 giri
    n=$(js "(async () => { await tick(); await tick(); return window.__oltreFetch.length; })()")
    [ "$n" = 0 ] || fail "oltre $1: con gli strati spenti $n richieste a /api/objects o /api/coverage in 2 giri"
    ok "oltre $1: strati spenti, nessuna /api/objects né /api/coverage in 2 giri"
    # Venezia: il radiofaro attivo arriva con la vista (alarms) e l'avviso 'alarm' sta sotto l'header
    js "(map.setView([45.43, 12.34], 10, { animate: false }), true)" >/dev/null
    "${AB[@]}" wait --fn "alarms.has(970247001) && document.getElementById('notice').dataset.kind === 'alarm' && !document.getElementById('notice').hidden" >/dev/null \
      || fail "oltre $1: niente avviso del radiofaro attivo (avviso «$(js "document.getElementById('notice').textContent")»)"
    read -r bx by bh nt hb <<<"$(js "(() => { const b = document.getElementById('notice-show-alarm').getBoundingClientRect(),
      n = document.getElementById('notice').getBoundingClientRect(), h = document.querySelector('header').getBoundingClientRect();
      return Math.round(b.left + b.width / 2) + ' ' + Math.round(b.top + b.height / 2) + ' ' + Math.round(b.height) + ' ' + Math.round(n.top) + ' ' + Math.round(h.bottom); })()" | tr -d '"')"
    [ "$nt" -ge "$hb" ] || fail "oltre $1: l'avviso (cima $nt) sta sotto l'header (fondo $hb)? no"
    if [ "$1" = telefono ]; then [ "$bh" -ge 44 ] || fail "oltre $1: [Mostra] è alto $bh px, meno di 44"; fi
    [ "$(js "document.elementFromPoint($bx, $by)?.id === 'notice-show-alarm'")" = true ] || fail "oltre $1: [Mostra] coperto"
    click_at "$bx" "$by"
    "${AB[@]}" wait --fn "map.getZoom() >= 12 && !!pickPopup && /ATTIVO/.test(pickPopup.getElement()?.textContent || '') && /1530/.test(pickPopup.getElement().textContent)" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$1-oltre-errore.png" >/dev/null || true; fail "oltre $1: [Mostra] non apre il popup del radiofaro con «ATTIVO» e «1530»"; }
    read -r za zo <<<"$(js "(() => { const z = p => Number(getComputedStyle(map.getPane(p)).zIndex); return z('alarm') + ' ' + z('overlayPane'); })()" | tr -d '"')"
    [ "$za" -gt "$zo" ] || fail "oltre $1: il pane alarm (zIndex $za) non sta sopra le navi ($zo)"
    "${AB[@]}" screenshot "$OUT/$1-oltre-allarme.png" >/dev/null
    "${AB[@]}" press Escape >/dev/null
    "${AB[@]}" wait --fn "!pickPopup && ['notice-show-alarm', 'map'].includes(document.activeElement?.id)" >/dev/null \
      || fail "oltre $1: Esc non chiude il popup o il focus non torna (focus su $(js "document.activeElement?.id"))"
    ok "oltre $1: avviso «$(js "document.querySelector('#notice .ntext').textContent" | tr -d '"')» sotto l'header, clic vero su [Mostra] (alto $bh px) → popup con «ATTIVO» e «1530», pane alarm $za sopra $zo, Esc chiude"
    # «Boe e fari» con un clic vero a zoom 13: una /api/objects e BOA PROVA disegnata, poi un clic vero sul rombo
    js "(map.setView([45.425, 12.345], 13, { animate: false }), true)" >/dev/null
    # il giro dello spostamento finito prima del clic: con un giro in corso la richiesta parte col riquadro di prima e
    # poi con quello nuovo (2 richieste, visto in CI)
    "${AB[@]}" wait 500 >/dev/null
    "${AB[@]}" wait --fn "!roundBusy" >/dev/null || fail "oltre $1: il giro dello spostamento non finisce"
    js "(window.__oltreFetch.length = 0, true)" >/dev/null
    legend_click "oltre $1" lay-aton "$1-oltre"   # su telefono almeno 44 px (click_el)
    rh="$CLICK_H"
    "${AB[@]}" wait --fn "objects.on.has('aton') && localStorage.getItem('boatradar:strati') === 'aton'
      && objects.layer?.getLayers().some(l => l.options.obj.name === 'BOA PROVA')" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$1-oltre-errore.png" >/dev/null || true; fail "oltre $1: BOA PROVA non compare con «Boe e fari»"; }
    n=$(js "window.__oltreFetch.filter(u => u.includes('/api/objects?')).length")
    [ "$n" = 1 ] || fail "oltre $1: «Boe e fari» ha fatto $n richieste a /api/objects (attesa una)"
    js "(document.getElementById('legend').open = false, true)" >/dev/null
    "${AB[@]}" wait 300 >/dev/null
    read -r px py <<<"$(js "(() => { const r = document.getElementById('map').getBoundingClientRect(), c = map.latLngToContainerPoint([45.42, 12.34]);
      return Math.round(r.left + c.x) + ' ' + Math.round(r.top + c.y); })()" | tr -d '"')"
    click_at "$px" "$py"
    "${AB[@]}" wait --fn "!!pickPopup && /BOA PROVA/.test(pickPopup.getElement()?.textContent || '') && /Boa laterale di sinistra/.test(pickPopup.getElement().textContent)" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$1-oltre-errore.png" >/dev/null || true; fail "oltre $1: il clic sul rombo di BOA PROVA non apre il suo popup"; }
    "${AB[@]}" screenshot "$OUT/$1-oltre.png" >/dev/null
    ok "oltre $1: clic veri su «Boe e fari» (riga alta $rh px) e sul rombo → popup «BOA PROVA» con «Boa laterale di sinistra»"
    "${AB[@]}" press Escape >/dev/null
    # punto 19: «Copertura» con un clic vero a Genova (zoom 9): una /api/coverage, celle disegnate e la stazione base
    js "(map.setView([44.41, 8.92], 9, { animate: false }), true)" >/dev/null
    # il giro dello spostamento finito prima del clic: con un giro in corso la richiesta parte col riquadro di prima e
    # poi con quello nuovo (2 richieste, visto in CI)
    "${AB[@]}" wait 500 >/dev/null
    "${AB[@]}" wait --fn "!roundBusy" >/dev/null || fail "oltre $1: il giro dello spostamento non finisce"
    js "(window.__oltreFetch.length = 0, true)" >/dev/null
    legend_click "oltre $1" lay-cov "$1-oltre"   # su telefono almeno 44 px (click_el)
    rh="$CLICK_H"
    "${AB[@]}" wait --fn "coverage.on && coverage.layer?.getLayers().length > 0
      && coverage.stationLayer?.getLayers().some(l => l.options.obj.mmsi === 2470001)" >/dev/null \
      || { "${AB[@]}" screenshot "$OUT/$1-oltre-errore.png" >/dev/null || true; fail "oltre $1: «Copertura» non disegna le celle e la stazione base di Genova"; }
    n=$(js "window.__oltreFetch.filter(u => u.includes('/api/coverage?')).length")
    [ "$n" = 1 ] || fail "oltre $1: «Copertura» ha fatto $n richieste a /api/coverage (attesa una)"
    read -r zc zg ncell <<<"$(js "(() => { const z = p => Number(getComputedStyle(map.getPane(p)).zIndex); return z('coverage') + ' ' + z('tilePane') + ' ' + coverage.layer.getLayers().length; })()" | tr -d '"')"
    [ "$zc" -gt "$zg" ] || fail "oltre $1: il pane coverage ($zc) non sta sopra le tile ($zg)"
    js "(document.getElementById('legend').open = false, true)" >/dev/null
    "${AB[@]}" wait 300 >/dev/null
    "${AB[@]}" screenshot "$OUT/$1-copertura.png" >/dev/null
    ok "oltre $1: clic vero su «Copertura» (riga alta $rh px) → una /api/coverage, $ncell celle (pane $zc sopra le tile) e la stazione base di Genova"
    problems=$(page_problems)
    [ -z "$problems" ] || fail "oltre $1: $problems"
    js "(localStorage.clear(), true)" >/dev/null
    "${AB[@]}" close >/dev/null 2>&1 || true
  done

  # --- baltico (gruppo 6, lotto B, Piano 89) -------------------------------------
  # Server tutto suo (smoke-server.js --digitraffic, porta + 1): Digitraffic arriva dal server (broker MQTT finto), la pagina
  # non deve chiedere niente a meri.digitraffic.fi, né le posizioni del giro né i dati statici, dall'apertura in poi.
  kill "$OLTRE_PID" 2>/dev/null || true
  BPORT=$((PORT + 1))
  node tools/smoke-server.js "$BPORT" --digitraffic > "$TMP/baltico.log" 2>&1 &
  BALTIC_PID=$!
  for _ in $(seq 1 200); do
    grep -q '^pronto ' "$TMP/baltico.log" && break
    kill -0 "$BALTIC_PID" 2>/dev/null || { cat "$TMP/baltico.log" >&2; fail "il server del Baltico si è fermato"; }
    sleep 0.1
  done
  grep -q '^pronto ' "$TMP/baltico.log" || { cat "$TMP/baltico.log" >&2; fail "il server del Baltico non è pronto dopo 20 s"; }
  BURL="http://127.0.0.1:$BPORT/"
  cat > "$TMP/baltico.js" <<'JS'
(function () {
  if (window.top !== window) return;
  window.__dtFetch = [];
  var f = window.fetch;
  window.fetch = function (i) { var u = String(i && i.url || i); if (/meri\.digitraffic\.fi/.test(u)) window.__dtFetch.push(u); return f.apply(this, arguments); };
})();
JS
  for size in "desktop 1280 800" "telefono 390 844"; do
    set -- $size
    name="$1"
    AB=(agent-browser --session "$SESSION-baltico-$1" --init-script "$TMP/baltico.js")
    block_unpkg
    "${AB[@]}" network route "https://meri.digitraffic.fi/**" --abort >/dev/null || fail "baltico $1: non riesco a bloccare meri.digitraffic.fi"
    "${AB[@]}" set viewport "$2" "$3" >/dev/null
    "${AB[@]}" open "${BURL}#60.15,24.96,11" >/dev/null || fail "baltico $1: la pagina non si apre"
    js "(localStorage.clear(), true)" >/dev/null
    "${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.has(230000777)" >/dev/null || fail "baltico $1: BALTICA (Digitraffic dal server) non arriva"
    n=$(js "(async () => { await tick(); await tick(); await tick(); balticMetaTick();
      const res = performance.getEntriesByType('resource').filter(e => /meri\.digitraffic\.fi/.test(e.name)).length;
      return window.__dtFetch.length + ' ' + res + ' ' + balticStats.skipped + ' ' + balticStats.metaSkipped + ' ' + (balticServer !== null); })()" | tr -d '"')
    read -r nf nr nskip nmeta has <<<"$n"
    [ "$nf" = 0 ] && [ "$nr" = 0 ] || fail "baltico $1: $nf fetch e $nr risorse verso meri.digitraffic.fi (attese 0): $(js "window.__dtFetch.join(' ')")"
    [ "$has" = true ] && [ "$nskip" -ge 3 ] && [ "$nmeta" -ge 1 ] || fail "baltico $1: Baltico non saltato (server $has, giri saltati $nskip, dati statici saltati $nmeta)"
    js "(select(230000777), true)" >/dev/null
    "${AB[@]}" wait --fn "/Digitraffic \\(Fintraffic, Baltico\\)/.test(document.getElementById('content').textContent)" >/dev/null \
      || fail "baltico $1: la scheda di BALTICA non dice «Fonte: Digitraffic (Fintraffic, Baltico)»"
    "${AB[@]}" wait --fn "performance.getEntriesByType('resource').some(e => /\/api\/track\?mmsi=230000777/.test(e.name))" >/dev/null \
      || fail "baltico $1: la scia di BALTICA non è chiesta al server"
    attr=$(js "document.querySelector('.leaflet-control-attribution').textContent")
    [[ "$attr" == *"Fintraffic / digitraffic.fi (CC BY 4.0)"* ]] || fail "baltico $1: attribuzione senza Fintraffic: $attr"
    "${AB[@]}" screenshot "$OUT/$1-baltico.png" >/dev/null
    n2=$(js "window.__dtFetch.length")
    [ "$n2" = 0 ] || fail "baltico $1: richieste a meri.digitraffic.fi dopo la scheda: $n2"
    ok "baltico $1: server con digitraffic → nessuna richiesta a meri.digitraffic.fi ($nskip giri e $nmeta dati statici saltati), BALTICA con «Fonte: Digitraffic» e la scia del server · $attr"
    problems=$(page_problems)
    [ -z "$problems" ] || fail "baltico $1: $problems"
    "${AB[@]}" close >/dev/null 2>&1 || true
  done
fi
echo "Verifica nel browser riuscita · screenshot in $OUT/"
