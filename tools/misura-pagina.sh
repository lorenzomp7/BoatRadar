#!/usr/bin/env bash
# Misura della pagina nel browser (punti 13, 63, 42): quanto costa il movimento fluido con molte navi.
# Avvia server.js con le navi sintetiche di tools/carico.js (tools/smoke-server.js --navi, che le fa avanzare coerenti
# con velocità e rotta), apre boatradar.html con agent-browser a 1280×800 e, per ogni scenario, misura quattro volte in
# ordine alternato (animazione spenta, accesa, accesa, spenta) per MISURA_SECONDI secondi: fotogrammi al secondo
# (requestAnimationFrame della misura), ridisegni del canvas divisi per causa (dati arrivati, animatore, altri) con
# p50/p95/max, long task oltre 50 ms fuori dalle finestre dei dati (segni 'boatradar:load-start'/'boatradar:load-end'
# di loadLocations e risposte di /api/locations e del Baltico), fotogrammi e risvegli del ciclo dell'animatore, passi e
# setLatLng (anim.stats), e il tempo di loadLocations per aggiornare i marker (5 giri per misura, 10 per stato).
# Ogni riga è la mediana delle due misure dello stesso stato. Scenari: mondo a zoom 3 (6000 marker, il campione del
# server), Rotterdam a zoom 9, 13 e 15 (sagome delle navi, punto 15) e, con MISURA_VETTORI=1, Rotterdam a zoom 13 con i
# vettori di rotta di tutte le navi (interruttore #vectors, punto 14; saltato se la pagina non lo ha).
#
#   bash tools/misura-pagina.sh                          # stampa la tabella e controlla le soglie
#   bash tools/misura-pagina.sh --registra "dopo punto 13"   # e aggiunge le righe a docs/prestazioni.md («Pagina»)
#
# Soglie (docs/prestazioni.md, «Pagina», con il perché): fps ≥ 55 (con MISURA_CPU: ≥ 30 a zoom 13); con l'animazione
# accesa, ridisegni causati dall'animatore: mondo ≤ 2/s e p95 ≤ 12 ms, zoom 13 p95 ≤ 6 ms (p95 con almeno 20 campioni,
# altrimenti il massimo), zoom 15 p95 ≤ 6 ms; nessun long task > 50 ms fuori dai dati; loadLocations (mediana di 10 giri) accesa al massimo
# 2 ms più che spenta, più metà della somma degli scarti interquartili dei due gruppi.
# Esce con 1 se una soglia non regge (le righe sono comunque stampate e, con --registra, registrate).
# Punto 55 (atlante dei simboli, rimandato): alla fine dice se serve, cioè se «Ridisegno dati p95» supera 33 ms nel mondo
# z3 o 8 ms a Rotterdam z9, o se non regge una soglia dell'animatore (docs/prestazioni.md, «Punto 55»).
# Ridisegni completi (punto 55, revisione del lotto A, 10): prima degli scenari, ad animazione spenta e dopo due giri,
# MISURA_RIDISEGNI ridisegni completi del canvas (renderer._redraw senza _redrawBounds: pulisce e ridisegna tutti i marker)
# a mondo z3, Rotterdam z9 e Rotterdam z15, con mediana, p95 e massimo: il costo del disegno dei simboli senza rete né
# animatore, ripetibile e confrontabile fra due versioni. Con MISURA_DIR la pagina e il server sono quelli di un'altra
# cartella (es. un git worktree della versione di prima) mentre la misura resta questa; MISURA_SOLO_RIDISEGNI=1 salta
# gli scenari. Confronto fra due versioni (docs/prestazioni.md, «Punto 55»):
#   git worktree add /tmp/prima <commit> && MISURA_DIR=/tmp/prima MISURA_SOLO_RIDISEGNI=1 bash tools/misura-pagina.sh
#   MISURA_SOLO_RIDISEGNI=1 bash tools/misura-pagina.sh
# Navi sparite (lotto A, media-3, punto 45): scenario «Genova z9 fantasmi» con lo strato acceso e GHOST_LIMIT (1500)
# navi sparite finte attorno a Genova messe nella pagina (il server di prova non ne ha: nessuna nave scade), con la
# richiesta /api/ghosts bloccata durante la misura (ghost.busy); in più MISURA_RIDISEGNI ridisegni completi del canvas
# dei fantasmi. Soglia: «Ridisegno dati p95» ≤ 8 ms come Rotterdam z9 (docs/prestazioni.md, «Storico»).
# MISURA_SOLO_FANTASMI=1: solo Rotterdam z9 (riferimento) e Genova z9 fantasmi, senza i ridisegni completi delle navi.
# Etichette (lotto C, media-4, punti 30, 60, 77): con MISURA_ETICHETTE=1 gli scenari «Rotterdam z13 etichette» e
# «Rotterdam z15 etichette» con l'animazione accesa e le etichette (#labels) spente, accese, accese, spente (righe
# «… spente» e «… accese» della tabella), più una tabella dei calcoli (labels.stats: calcoli fatti durante la misura,
# tempo di computeLabels mediana / p95 / massimo, etichette mostrate); con --registra anche in docs/prestazioni.md
# («Etichette»). Soglie (docs/prestazioni.md, «Etichette»): calcolo p95 ≤ 8 ms; «Ridisegno dati p95» accese al massimo il
# 30 % più di spente (più 0,5 ms: sotto il millisecondo il 30 % è rumore); ridisegni dell'animatore p95 ≤ 6 ms, fps ≥ 55
# e nessun long task fuori dai dati come gli altri scenari. MISURA_SOLO_ETICHETTE=1: solo questi due scenari, senza i
# ridisegni completi. Su una pagina senza #labels (es. MISURA_DIR della versione di prima) i due stati sono uguali.
# In più «Rotterdam z10 selezionata etichette» (revisione 6): a zoom 10 con la nave più vicina al centro selezionata
# (select), dove si calcola solo la sua etichetta ma, prima della revisione, con tutte le navi della vista come ostacoli.
# Poi, con MISURA_RIDISEGNI > 0 e una pagina con #labels, 5 coppie alternate (spente, accese) di MISURA_RIDISEGNI
# ridisegni completi del canvas delle navi a z13 e z15 (animazione spenta): mediana e p95 accese al massimo il 30 % più
# di spente (+ 0,5 ms). Il confronto del «Ridisegno dati p95» vale solo con almeno 20 ridisegni dei dati per stato (in
# 10 s di solito 4-6: il p95 è il massimo, cioè rumore).
# Variabili: MISURA_PORT (8930), MISURA_NAVI (30000), MISURA_SECONDI (10), MISURA_CPU (es. 4: CPU rallentata 4 volte
# con Emulation.setCPUThrottlingRate via CDP; facoltativo), MISURA_RIDISEGNI (40; 0 = niente ridisegni completi),
# MISURA_SOLO_RIDISEGNI, MISURA_DIR (.), AGENT_BROWSER_EXECUTABLE_PATH. Leaflet viene da
# vendor/leaflet/ (punto 85): come in tools/smoke-browser.sh le richieste a unpkg.com sono bloccate.
# Headless e senza GPU i numeri valgono per confrontare due versioni sulla stessa macchina.
set -euo pipefail
cd "$(dirname "$0")/.."

LABEL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --registra) LABEL="${2:?--registra vuole un nome per le righe}"; shift 2 ;;
    *) echo "opzione sconosciuta: $1" >&2; exit 2 ;;
  esac
done
PORT="${MISURA_PORT:-8930}" NAVI="${MISURA_NAVI:-30000}" SECS="${MISURA_SECONDI:-10}" CPU="${MISURA_CPU:-}"
REDRAWS="${MISURA_RIDISEGNI:-40}" ONLY_REDRAWS="${MISURA_SOLO_RIDISEGNI:-}" DIR="${MISURA_DIR:-.}"
ONLY_LABELS="${MISURA_SOLO_ETICHETTE:-}" WITH_LABELS="${MISURA_ETICHETTE:-}"
[ -n "$ONLY_LABELS" ] && WITH_LABELS=1
[ -f "$DIR/boatradar.html" ] && [ -f "$DIR/tools/smoke-server.js" ] || { echo "MISURA_DIR=$DIR: non è una cartella di BoatRadar" >&2; exit 2; }
SESSION="boatradar-misura-$$"
AB=(agent-browser --session "$SESSION")
TMP="$(mktemp -d)"
SERVER_PID="" CDP_PID=""
cleanup() {
  [ -n "$CDP_PID" ] && kill "$CDP_PID" 2>/dev/null || true
  agent-browser --session "$SESSION" close >/dev/null 2>&1 || true
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT
fail() { echo "✗ $*" >&2; exit 1; }
command -v agent-browser >/dev/null || fail "agent-browser non trovato: npm install -g agent-browser && agent-browser install"

(cd "$DIR" && exec node tools/smoke-server.js "$PORT" --navi "$NAVI") > "$TMP/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 700); do
  grep -q '^pronto ' "$TMP/server.log" && break
  kill -0 "$SERVER_PID" 2>/dev/null || { cat "$TMP/server.log" >&2; fail "il server di prova si è fermato"; }
  sleep 0.1
done
grep -q '^pronto ' "$TMP/server.log" || { cat "$TMP/server.log" >&2; fail "il server di prova non è pronto dopo 70 s"; }
URL="http://127.0.0.1:$PORT/"
echo "✓ $NAVI navi sintetiche su $URL (pagina e server di $DIR, $(git -C "$DIR" rev-parse --short HEAD 2>/dev/null || echo '?'))"

# Leaflet 1.9.4 della repo (punto 85): richieste a unpkg.com annullate prima di aprire la pagina, come block_unpkg di
# tools/smoke-browser.sh, così la misura fallisce se la pagina torna a dipendere dal CDN
"${AB[@]}" network route "https://unpkg.com/**" --abort >/dev/null || fail "non riesco a bloccare unpkg.com"

js() { "${AB[@]}" eval --json "$1" | node -e '
  const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
  if (!d.success) { console.error(d.error || "eval fallito"); process.exit(1); }
  process.stdout.write(JSON.stringify(d.data.result));'; }

"${AB[@]}" set viewport 1280 800 >/dev/null
"${AB[@]}" open "$URL" >/dev/null || fail "la pagina non si apre"
"${AB[@]}" wait --fn "typeof markers !== 'undefined' && markers.size > 1000" >/dev/null || fail "nessuna nave in mappa · stato: $(js "document.getElementById('status')?.textContent")"
# la legenda chiusa, come la vede chi guarda la mappa
js "(document.getElementById('legend').open = false, true)" >/dev/null
LF=$(js "L.version + ' ' + performance.getEntriesByType('resource').filter(e => /unpkg\\.com/.test(e.name)).length" | tr -d '"')
[ "$LF" = "1.9.4 0" ] || fail "Leaflet locale non caricato (versione e richieste a unpkg.com: $LF)"

if [ -n "$CPU" ]; then   # facoltativo: CPU rallentata via CDP sulla scheda della pagina
  # il rallentamento vale finché la sessione CDP resta collegata: il processo resta vivo fino alla fine della misura
  CDP=$("${AB[@]}" get cdp-url | tail -1)
  node -e '
    const WebSocket = require("ws"), [url, rate] = process.argv.slice(1), ws = new WebSocket(url);
    let id = 0; const send = (method, params = {}, sessionId) => new Promise(res => { const i = ++id;
      ws.on("message", function h(m) { const d = JSON.parse(m); if (d.id === i) { ws.off("message", h); res(d.result); } });
      ws.send(JSON.stringify({ id: i, method, params, ...(sessionId && { sessionId }) })); });
    ws.on("open", async () => {
      const { targetInfos } = await send("Target.getTargets");
      const page = targetInfos.find(t => t.type === "page" && /127\.0\.0\.1/.test(t.url));
      const { sessionId } = await send("Target.attachToTarget", { targetId: page.targetId, flatten: true });
      await send("Emulation.setCPUThrottlingRate", { rate: Number(rate) }, sessionId);
      console.log("pronto");
    });
    ws.on("error", e => { console.error("CDP: " + e.message); process.exit(1); });
  ' "$CDP" "$CPU" > "$TMP/cdp.log" 2>&1 &
  CDP_PID=$!
  for _ in $(seq 1 100); do grep -q pronto "$TMP/cdp.log" && break; kill -0 "$CDP_PID" 2>/dev/null || break; sleep 0.1; done
  grep -q pronto "$TMP/cdp.log" || { cat "$TMP/cdp.log" >&2; fail "non riesco a rallentare la CPU via CDP"; }
  # controllo: un ciclo di 20 ms misurato dalla pagina deve durare circa CPU volte di più in tempo vero
  echo "✓ CPU rallentata $CPU volte (prova: $(js "(() => { let x = 0; const t = performance.now(); for (let i = 0; i < 2e6; i++) x += i % 7; return Math.round(performance.now() - t) + ' ms per 2 milioni di somme'; })()" | tr -d '"'))"
fi

# misura di MISURA_SECONDI secondi nella pagina (JSON). I ridisegni del canvas sono divisi per causa con i contatori
# della pagina letti a ogni ridisegno: «dati» se nel frattempo loadLocations ha aggiornato i marker (anim.stats.loads),
# «animatore» se l'animatore ha spostato marker (anim.stats.moved + pickMoved), altrimenti «altri». I long task contano
# solo fuori dalle finestre dei dati: dalla prima risposta di /api/locations o del Baltico del giro (o 50 ms prima
# dell'inizio di loadLocations, segno 'boatradar:load-start') a 250 ms dopo la sua fine ('boatradar:load-end', misura
# 'boatradar:load'), cioè lettura del JSON, aggiornamento dei marker e il ridisegno che segue.
MEASURE="new Promise(done => {
  const SEC = $SECS, st = anim.stats, s0 = { steps: st.steps, moved: st.moved, frames: st.frames, wakes: st.wakes },
    lab = typeof labels === 'object' ? labels.stats : null, lr0 = lab ? lab.runs : 0,
    longs = [], resp = [], loads = [], red = { dati: [], animatore: [], altri: [] }, steps = [];
  const lt = new PerformanceObserver(l => { for (const e of l.getEntries()) longs.push({ at: e.startTime, end: e.startTime + e.duration, ms: e.duration }); });
  try { lt.observe({ type: 'longtask', buffered: false }); } catch { /* browser senza long task */ }
  const rs = new PerformanceObserver(l => { for (const e of l.getEntries()) if (/\\/api\\/locations|digitraffic/.test(e.name)) resp.push(e.responseEnd); });
  rs.observe({ type: 'resource', buffered: false });
  const ms = new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === 'boatradar:load') loads.push({ start: e.startTime, end: e.startTime + e.duration }); });
  ms.observe({ type: 'measure', buffered: false });
  const orig = renderer._redraw;
  let seenLoads = st.loads, seenMoves = st.moved + st.pickMoved;
  renderer._redraw = function (...a) {
    const cause = st.loads !== seenLoads ? 'dati' : st.moved + st.pickMoved !== seenMoves ? 'animatore' : 'altri';
    seenLoads = st.loads; seenMoves = st.moved + st.pickMoved;
    const t = performance.now();
    try { return orig.apply(this, a); } finally { red[cause].push(performance.now() - t); }
  };
  let frames = 0, lastSteps = st.steps;
  const t0 = performance.now();
  const loop = () => {
    frames++;
    if (st.steps !== lastSteps) { steps.push(st.stepMs); lastSteps = st.steps; }
    if (performance.now() - t0 < SEC * 1000) requestAnimationFrame(loop); else finish();
  };
  const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100;
  function finish() {
    const secs = (performance.now() - t0) / 1000;
    lt.disconnect(); rs.disconnect(); ms.disconnect(); renderer._redraw = orig;
    const windows = loads.map(w => { const before = resp.filter(r => r <= w.start && r >= w.start - 5000);
      return [Math.min(w.start - 50, ...before) , w.end + 250]; });
    const outside = longs.filter(l => l.ms > 50 && !windows.some(([a, b]) => l.end >= a && l.at <= b));
    done({ markers: markers.size, animated: anim.enabled ? anim.set.size : 0, candidates: anim.enabled ? st.candidates : 0,
      secs: r2(secs), fps: r1(frames / secs), red: { dati: red.dati.map(r2), animatore: red.animatore.map(r2), altri: red.altri.map(r2) },
      longOutside: outside.map(l => r1(l.ms)), longAll: longs.filter(l => l.ms > 50).map(l => r1(l.ms)), loads: loads.length, arrivals: resp.length,
      steps: st.steps - s0.steps, moves: st.moved - s0.moved, animFrames: st.frames - s0.frames, wakes: st.wakes - s0.wakes,
      stepP95: r2(pct(steps, 0.95)), pickMs: r2(st.pickMs), interval: Math.round(anim.interval),
      labelMs: lab ? lab.times.slice(-Math.min(lab.times.length, lab.runs - lr0)).map(r2) : [], labelsShown: lab ? lab.shown : 0,
      labelsOn: lab ? !!document.getElementById('labels')?.checked : false,
      stacks: typeof stacks === 'object' && stacks?.stats ? { n: stacks.items.length, ships: stacks.items.reduce((a, s) => a + s.n, 0),
        runs: stacks.stats.runs, ms: r2(stacks.stats.ms), maxMs: r2(stacks.stats.maxMs) } : null });
  }
  requestAnimationFrame(loop);
})"

# Ridisegni completi (punto 55): vista, animazione spenta (se la pagina ha l'interruttore), due giri, poi REDRAWS volte
# renderer._redraw() senza _redrawBounds (Leaflet 1.9.4 pulisce tutto il canvas e ridisegna ogni marker)
REDRAW_RUNS="$TMP/redraws.jsonl"
: > "$REDRAW_RUNS"
redraws() {   # nome, lat, lon, zoom
  local name="$1" lat="$2" lon="$3" zoom="$4" res
  js "map.setView([$lat, $lon], $zoom, { animate: false }), true" >/dev/null
  js "(() => { const s = document.getElementById('smooth'); if (s && s.checked) s.click(); return true; })()" >/dev/null
  if [ "$zoom" -ge 15 ]; then   # come in run(): le dimensioni di carico.js nei dati statici della pagina
    js "(() => { for (const m of markers.keys()) meta.set(m, { ...meta.get(m), dim: [100, 20, 10, 10] }); return true; })()" >/dev/null
  fi
  js "(async () => { await tick(); await tick(); return true; })()" >/dev/null
  res=$(js "(() => { const t = []; for (let i = 0; i < $REDRAWS; i++) { renderer._redrawBounds = null; const a = performance.now(); renderer._redraw(); t.push(performance.now() - a); }
    t.sort((x, y) => x - y); const r2 = x => Math.round(x * 100) / 100, at = p => t[Math.min(t.length - 1, Math.floor(p * t.length))];
    return { markers: markers.size, hulls: [...markers.values()].filter(m => m.marker._spec?.shape === 'hull').length, n: t.length, p50: r2(at(0.5)), p95: r2(at(0.95)), max: r2(t[t.length - 1]) }; })()")
  node -e 'const [n, r] = process.argv.slice(1); console.log(JSON.stringify({ scenario: n, ...JSON.parse(r) }));' "$name" "$res" >> "$REDRAW_RUNS"
  echo "✓ ridisegno completo, $name: $(node -e 'const r = JSON.parse(process.argv[1]); console.log(`${r.markers} marker (${r.hulls} sagome), ${r.n} ridisegni: mediana ${r.p50} ms, p95 ${r.p95} ms, max ${r.max} ms`);' "$res")"
}
if [ "$REDRAWS" -gt 0 ] && [ -z "${MISURA_SOLO_FANTASMI:-}" ] && [ -z "$ONLY_LABELS" ]; then
  redraws "mondo z3" 30 10 3
  redraws "Rotterdam z9" 51.95 4.05 9
  redraws "Rotterdam z15" 51.95 4.05 15
fi

RUNS="$TMP/runs.jsonl"
: > "$RUNS"
# Una misura: vista, interruttore, cinque giri per loadLocations (dati di questa vista, i 5 tempi), 3,5 s per la scelta
# delle navi animate, poi MISURA_SECONDI secondi
run() {   # nome, lat, lon, zoom, vettori di tutte (true/false), acceso (true/false), etichette (true/false, facoltativo)
  local name="$1" lat="$2" lon="$3" zoom="$4" on="$6" vec="${5:-false}" lab="${7:-}"
  js "map.setView([$lat, $lon], $zoom, { animate: false }), true" >/dev/null
  # lotto C (media-4): etichette spente o accese (#labels), se la pagina le ha; il nome della riga dice lo stato
  if [ -n "$lab" ]; then
    js "(() => { const l = document.getElementById('labels'); if (l && l.checked !== $lab) l.click(); return true; })()" >/dev/null
    name="$name $([ "$lab" = true ] && echo accese || echo spente)"
  fi
  # punto 14: interruttore dei vettori di rotta di tutte le navi, se la pagina lo ha
  js "(() => { const v = document.getElementById('vectors'); if (v && v.checked !== $vec) v.click(); return true; })()" >/dev/null
  # punto 15: a zoom 15 le sagome. Finché la vista non porta dim (dim=1, lotto C) le dimensioni delle navi di carico.js
  # (A 100, B 20, C 10, D 10) vanno nei dati statici della pagina, come farebbe la vista: il giro dopo le disegna
  if [ "$zoom" -ge 15 ]; then
    js "(() => { for (const m of markers.keys()) meta.set(m, { ...meta.get(m), dim: [100, 20, 10, 10] }); return true; })()" >/dev/null
  fi
  [ "$(js "document.getElementById('smooth').checked")" = "$on" ] || js "(document.getElementById('smooth').click(), true)" >/dev/null
  [ "$(js "anim.enabled")" = "$on" ] || fail "$name: interruttore del movimento non a $on"
  local load res
  load=$(js "(async () => { const t = []; for (let i = 0; i < 5; i++) { await tick(); t.push(Math.round(anim.stats.loadMs * 100) / 100); } return t; })()")
  if [ "$zoom" -ge 15 ]; then
    echo "  · sagome a zoom $zoom: $(js "[...markers.values()].filter(m => m.marker._spec?.shape === 'hull').length + ' di ' + markers.size" | tr -d '"')"
  fi
  "${AB[@]}" wait 3500 >/dev/null
  res=$(js "$MEASURE")
  node -e 'const [n, on, load, r] = process.argv.slice(1); console.log(JSON.stringify({ scenario: n, anim: on === "true", loadMs: JSON.parse(load), ...JSON.parse(r) }));' \
    "$name" "$on" "$load" "$res" >> "$RUNS"
  echo "✓ $name, animazione $([ "$on" = true ] && echo accesa || echo spenta): $(node -e '
    const r = JSON.parse(process.argv[1]); console.log(`${r.fps} fps, ridisegni dati/animatore/altri ${r.red.dati.length}/${r.red.animatore.length}/${r.red.altri.length}, ` +
      `long task fuori dai dati ${r.longOutside.length}, fotogrammi del ciclo ${r.animFrames}, risvegli ${r.wakes}` +
      (r.stacks ? `, pile ${r.stacks.n} (${r.stacks.ships} navi, calcolo ultimo/max ${r.stacks.ms}/${r.stacks.maxMs} ms)` : ""));' "$res") · loadLocations $load ms"
}
# ordine alternato (spenta, accesa, accesa, spenta): la deriva della macchina durante la misura pesa uguale sui due casi
scenario() { local on; for on in false true true false; do run "$@" "$on"; done; }
# lotto C (media-4): animazione accesa, etichette spente, accese, accese, spente
scenario_labels() { local lab; for lab in false true true false; do run "$@" false true "$lab"; done; }
VERSION="$(git -C "$DIR" rev-parse --short HEAD 2>/dev/null || echo '?')$(git -C "$DIR" diff --quiet 2>/dev/null || echo '+modifiche')"
# tabella dei ridisegni completi; con --registra anche in docs/prestazioni.md («Punto 55»)
report_redraws() {
  [ -s "$REDRAW_RUNS" ] || return 0
  node -e '
    const fs = require("fs"), [file, label, version, cpu] = process.argv.slice(1);
    const rows = fs.readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l));
    const day = new Date().toISOString().slice(0, 10), ver = (label ? `${label} (${version})` : version) + (cpu ? ` · CPU ${cpu}×` : "");
    const lines = rows.map(r => `| ${day} | ${ver} | ${r.scenario} | ${r.markers} (${r.hulls} sagome) | ${r.n} | ${r.p50} / ${r.p95} / ${r.max} |`);
    console.log("\n| Data | Versione | Scenario | Marker | Ridisegni | Ridisegno completo mediana / p95 / max ms |\n|---|---|---|---|---|---|\n" + lines.join("\n"));
    if (label) {
      const doc = "docs/prestazioni.md", marker = "<!-- nuove righe dei ridisegni completi sopra questa linea -->", text = fs.readFileSync(doc, "utf8");
      if (!text.includes(marker)) { console.error(`manca la riga «${marker}» in ${doc}`); process.exit(1); }
      fs.writeFileSync(doc, text.replace(marker, lines.join("\n") + "\n" + marker));
      console.log(`\nRighe dei ridisegni completi aggiunte a ${doc}`);
    }
    // stesse soglie del piano per il punto 55, sul ridisegno completo
    const why = [...rows.filter(r => r.scenario === "mondo z3" && r.p95 > 33).map(r => `mondo z3 ridisegno completo p95 ${r.p95} ms > 33`),
      ...rows.filter(r => r.scenario === "Rotterdam z9" && r.p95 > 8).map(r => `Rotterdam z9 ridisegno completo p95 ${r.p95} ms > 8`)];
    if (!cpu) console.log(why.length ? `· punto 55, ridisegni completi: oltre le soglie (${why.join("; ")})` : "· punto 55, ridisegni completi: entro le soglie");
  ' "$REDRAW_RUNS" "$LABEL" "$VERSION" "$CPU"
}
if [ -n "$ONLY_REDRAWS" ]; then report_redraws; exit 0; fi

# Navi sparite finte attorno a Genova (lotto A, punto 45) e ridisegni completi del loro canvas
ghosts_on() {
  js "map.setView([44.40, 8.92], 9, { animate: false }), true" >/dev/null
  [ "$(js "typeof ghost === 'object' && !!document.getElementById('ghosts')")" = true ] || return 1
  # ghost.busy prima del clic e ghost.seq++ dopo: nessuna richiesta parte e una già partita non sovrascrive i pallini finti
  js "(() => { ghost.busy = true; const g = document.getElementById('ghosts'); if (!g.checked) g.click(); ghost.seq++;
    const now = clock.now(), rows = new Map(); let k = 0;
    for (let i = 0; i < GHOST_LIMIT; i++) { const mmsi = 990000000 + i; if (markers.has(mmsi)) continue;
      rows.set(mmsi, { mmsi, lat: 44.40 + Math.sin(i * 1.7) * 0.9, lon: 8.92 + Math.cos(i * 2.3) * 1.4, timestampExternal: now - (i % 48) * 3600e3,
        sog: (i % 20), navStat: 0, shipType: [70, 80, 60, 30, 37, 52][i % 6], source: 'aisstream' }); }
    ghost.rows = rows; ghost.version++; drawGhosts(); return true; })()" >/dev/null
  local res
  res=$(js "(() => { const r = ghost.renderer, t = []; for (let i = 0; i < Math.max(1, $REDRAWS); i++) { r._redrawBounds = null; const a = performance.now(); r._redraw(); t.push(performance.now() - a); }
    t.sort((x, y) => x - y); const r2 = x => Math.round(x * 100) / 100, at = p => t[Math.min(t.length - 1, Math.floor(p * t.length))];
    return ghost.shown.length + ' pallini, ' + t.length + ' ridisegni completi del canvas dei fantasmi: mediana ' + r2(at(0.5)) + ' ms, p95 ' + r2(at(0.95)) + ' ms, max ' + r2(t[t.length - 1]) + ' ms'; })()" | tr -d '"')
  echo "✓ Genova z9 fantasmi: $res"
}
# lotto C (media-4): ridisegni completi del canvas delle navi con le etichette spente e accese, alternati (5 coppie da
# MISURA_RIDISEGNI, animazione spenta, dopo due giri): il costo del disegno dei nomi senza il rumore dei pochi ridisegni
# dei dati di una misura di 10 s (4-6 risposte per stato: il loro p95 è il massimo)
LABEL_REDRAWS="$TMP/label-redraws.jsonl"
: > "$LABEL_REDRAWS"
label_redraws() {   # nome, lat, lon, zoom
  local name="$1" lat="$2" lon="$3" zoom="$4" lab k res
  [ "$(js "!!document.getElementById('labels')")" = true ] || return 0
  js "map.setView([$lat, $lon], $zoom, { animate: false }), true" >/dev/null
  js "(() => { const s = document.getElementById('smooth'); if (s && s.checked) s.click(); return true; })()" >/dev/null
  if [ "$zoom" -ge 15 ]; then
    js "(() => { for (const m of markers.keys()) meta.set(m, { ...meta.get(m), dim: [100, 20, 10, 10] }); return true; })()" >/dev/null
  fi
  js "(async () => { await tick(); await tick(); return true; })()" >/dev/null
  for k in 1 2 3 4 5; do for lab in false true; do
    js "(() => { const l = document.getElementById('labels'); if (l.checked !== $lab) l.click(); return true; })()" >/dev/null
    "${AB[@]}" wait --fn "!labels.timer" >/dev/null
    res=$(js "(() => { const t = []; for (let i = 0; i < Math.max(1, $REDRAWS); i++) { renderer._redrawBounds = null; const a = performance.now(); renderer._redraw(); t.push(performance.now() - a); }
      return { shown: [...markers.values()].filter(m => m.marker.options.label).length, t }; })()")
    node -e 'const [n, lab, r] = process.argv.slice(1); console.log(JSON.stringify({ scenario: n, on: lab === "true", ...JSON.parse(r) }));' "$name" "$lab" "$res" >> "$LABEL_REDRAWS"
  done; done
  echo "✓ ridisegni completi con e senza etichette, $name: $(node -e '
    const [file, n] = process.argv.slice(1), runs = require("fs").readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(r => r.scenario === n);
    const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }, r2 = x => Math.round(x * 100) / 100;
    console.log([false, true].map(on => { const g = runs.filter(r => r.on === on), t = g.flatMap(r => r.t);
      return `${on ? "accese" : "spente"} (${Math.max(...g.map(r => r.shown))} nomi) mediana ${r2(pct(t, 0.5))} / p95 ${r2(pct(t, 0.95))} ms`; }).join(", "));' "$LABEL_REDRAWS" "$name")"
}
# lotto C (media-4): etichette spente/accese, prima dei fantasmi (che lasciano lo strato acceso e ghost.busy)
labels_scenarios() {
  scenario_labels "Rotterdam z13 etichette" 51.95 4.05 13
  scenario_labels "Rotterdam z15 etichette" 51.95 4.05 15
  # revisione 6: zoom 8-11 con la selezionata (solo «sempre visibili»); la scheda si chiude alla fine
  js "map.setView([51.95, 4.05], 10, { animate: false }), true" >/dev/null
  js "(() => { const c = map.getCenter(); let best = null, d = Infinity;
    for (const [k, m] of markers) { const ll = m.marker.getLatLng(), e = (ll.lat - c.lat) ** 2 + (ll.lng - c.lng) ** 2; if (e < d) { d = e; best = k; } }
    if (best != null && typeof select === 'function') select(best); return best; })()" >/dev/null
  scenario_labels "Rotterdam z10 selezionata etichette" 51.95 4.05 10
  js "(typeof closePanel === 'function' && closePanel(), true)" >/dev/null
  if [ "$REDRAWS" -gt 0 ]; then
    label_redraws "Rotterdam z13 etichette" 51.95 4.05 13
    label_redraws "Rotterdam z15 etichette" 51.95 4.05 15
  fi
}
if [ -n "$ONLY_LABELS" ]; then
  labels_scenarios
elif [ -n "${MISURA_SOLO_FANTASMI:-}" ]; then
  scenario "Rotterdam z9" 51.95 4.05 9 false
  if ghosts_on; then scenario "Genova z9 fantasmi" 44.40 8.92 9 false; else echo "· la pagina non ha le navi sparite: scenario saltato"; fi
else
scenario "mondo z3" 30 10 3 false
scenario "Rotterdam z9" 51.95 4.05 9 false
scenario "Rotterdam z13" 51.95 4.05 13 false
scenario "Rotterdam z15" 51.95 4.05 15 false
[ -n "$WITH_LABELS" ] && labels_scenarios
if ghosts_on; then scenario "Genova z9 fantasmi" 44.40 8.92 9 false; else echo "· la pagina non ha le navi sparite: scenario saltato"; fi
fi
if [ "${MISURA_VETTORI:-}" = 1 ]; then
  if [ "$(js "!!document.getElementById('vectors')")" = true ]; then scenario "Rotterdam z13 vettori" 51.95 4.05 13 true
  else echo "· MISURA_VETTORI=1: la pagina non ha #vectors, scenario dei vettori saltato"; fi
fi

report_redraws
node -e '
  const fs = require("fs"), [file, label, version, cpu, labelFile] = process.argv.slice(1);
  const runs = fs.readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l));
  const med = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const pct = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const iqr = a => pct(a, 0.75) - pct(a, 0.25);
  const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100;
  // una riga per scenario e stato: mediane delle due misure, campioni dei ridisegni e dei long task uniti
  const rows = [];
  for (const r of runs) {
    if (rows.some(x => x.scenario === r.scenario && x.anim === r.anim)) continue;
    const g = runs.filter(x => x.scenario === r.scenario && x.anim === r.anim), secs = g.reduce((t, x) => t + x.secs, 0);
    const all = k => g.flatMap(x => x.red[k]), loadMs = g.flatMap(x => x.loadMs);
    rows.push({ scenario: r.scenario, anim: r.anim, n: g.length, markers: med(g.map(x => x.markers)), animated: med(g.map(x => x.animated)),
      candidates: med(g.map(x => x.candidates)), fps: r1(med(g.map(x => x.fps))),
      dati: all("dati"), animatore: all("animatore"), altri: all("altri"), secs,
      longOutside: g.flatMap(x => x.longOutside), longAll: g.flatMap(x => x.longAll), arrivals: g.reduce((t, x) => t + x.arrivals, 0),
      stepsPerS: r1(g.reduce((t, x) => t + x.steps, 0) / secs), movesPerS: r1(g.reduce((t, x) => t + x.moves, 0) / secs),
      framesPerS: r1(g.reduce((t, x) => t + x.animFrames, 0) / secs), wakesPerS: r1(g.reduce((t, x) => t + x.wakes, 0) / secs),
      stepP95: r2(med(g.map(x => x.stepP95))), pickMs: r2(med(g.map(x => x.pickMs))),
      loadMs: r2(med(loadMs)), loadIqr: r2(iqr(loadMs)), loadN: loadMs.length,
      labelMs: g.flatMap(x => x.labelMs || []), labelsShown: med(g.map(x => x.labelsShown || 0)), labelsOn: g.some(x => x.labelsOn) });
  }
  const bad = [];
  const MIN_SAMPLES = 20;
  for (const r of rows) {
    const k = `${r.scenario} (animazione ${r.anim ? "accesa" : "spenta"})`;
    // con la CPU rallentata vale solo fps ≥ 30 a zoom 13; il resto è in tabella per confronto
    if (cpu) { if (/z13/.test(r.scenario) && r.fps < 30) bad.push(`${k}: ${r.fps} fps < 30 con la CPU ${cpu}× più lenta`); continue; }
    if (r.fps < 55) bad.push(`${k}: ${r.fps} fps < 55`);
    // ridisegni causati dall animatore (spenta non ce ne sono): quanti al secondo e quanto durano. Il p95 con almeno
    // MIN_SAMPLES campioni; con meno il massimo (più severo); nessuno = nessun costo
    if (r.anim) {
      const a = r.animatore, perS = a.length / r.secs, lim = /mondo/.test(r.scenario) ? 12 : /z1[35]/.test(r.scenario) ? 6 : null;
      if (/mondo/.test(r.scenario) && perS > 2) bad.push(`${k}: ${r1(perS)} ridisegni/s dell animatore > 2`);
      if (lim != null && a.length) {
        const v = a.length >= MIN_SAMPLES ? pct(a, 0.95) : Math.max(...a), what = a.length >= MIN_SAMPLES ? "p95" : `massimo (${a.length} campioni)`;
        if (v > lim) bad.push(`${k}: ridisegno dell animatore ${what} ${v} ms > ${lim}`);
      }
    }
    if (r.longOutside.length) bad.push(`${k}: ${r.longOutside.length} long task > 50 ms fuori dai dati (max ${Math.max(...r.longOutside)} ms)`);
  }
  // loadLocations: accesa al massimo 2 ms più che spenta, più il rumore misurato (metà della somma degli scarti
  // interquartili dei due gruppi di 10 giri): una differenza dentro lo scarto fra i giri non è un costo dell animazione
  for (const r of rows.filter(x => x.anim && !cpu)) {
    const off = rows.find(x => !x.anim && x.scenario === r.scenario);
    if (!off) continue;
    const lim = 2 + (r.loadIqr + off.loadIqr) / 2;
    if (r.loadMs > off.loadMs + lim) bad.push(`${r.scenario}: loadLocations ${r.loadMs} ms acceso contro ${off.loadMs} spento (+${(r.loadMs - off.loadMs).toFixed(2)} > ${lim.toFixed(2)} ms)`);
  }
  // lotto C (media-4): etichette, calcolo p95 ≤ 8 ms; ridisegno dei dati accese al massimo il 30 % più di spente (+ 0,5 ms)
  const LABEL_RE = / etichette (accese|spente)$/;
  for (const r of rows.filter(x => / etichette accese$/.test(x.scenario) && !cpu)) {
    const off = rows.find(x => x.scenario === r.scenario.replace(/accese$/, "spente"));
    if (r.labelsOn && r.labelMs.length) {
      const p = pct(r.labelMs, 0.95);
      if (p > 8) bad.push(`${r.scenario}: calcolo delle etichette p95 ${r2(p)} ms > 8`);
    }
    // con almeno MIN_SAMPLES ridisegni dei dati per stato; con meno (di solito 4-6 in una misura) decidono i ridisegni
    // completi alternati qui sotto
    if (off && r.dati.length >= MIN_SAMPLES && off.dati.length >= MIN_SAMPLES) {
      const a = pct(r.dati, 0.95), b = pct(off.dati, 0.95);
      if (a > b * 1.3 + 0.5) bad.push(`${r.scenario}: ridisegno dati p95 ${r2(a)} ms contro ${r2(b)} spente (> +30 %)`);
    }
  }
  // ridisegni completi alternati con le etichette spente e accese: mediana e p95 accese al massimo il 30 % più di spente
  // (+ 0,5 ms)
  const lr = fs.existsSync(labelFile) && fs.statSync(labelFile).size ? fs.readFileSync(labelFile, "utf8").trim().split("\n").map(l => JSON.parse(l)) : [];
  const fullRows = [...new Set(lr.map(r => r.scenario))].map(n => {
    const st = on => { const g = lr.filter(r => r.scenario === n && r.on === on), t = g.flatMap(r => r.t);
      return { n: t.length, shown: Math.max(0, ...g.map(r => r.shown)), p50: pct(t, 0.5), p95: pct(t, 0.95), max: Math.max(...t) }; };
    return { scenario: n, off: st(false), on: st(true) };
  });
  for (const f of fullRows) for (const k of ["p50", "p95"]) if (!cpu && f.on[k] > f.off[k] * 1.3 + 0.5)
    bad.push(`${f.scenario}: ridisegno completo ${k} ${r2(f.on[k])} ms accese contro ${r2(f.off[k])} spente (> +30 % + 0,5 ms)`);
  const day = new Date().toISOString().slice(0, 10), ver = label ? `${label} (${version})` : version;
  const labelRows = rows.filter(r => LABEL_RE.test(r.scenario)).map(r => `| ${day} | ${ver}${cpu ? ` · CPU ${cpu}×` : ""} | ${r.scenario} | ${r.markers} | ` +
    `${r.labelMs.length} | ${r.labelMs.length ? `${r2(pct(r.labelMs, 0.5))} / ${r2(pct(r.labelMs, 0.95))} / ${r2(Math.max(...r.labelMs))}` : "–"} | ${r.labelsShown} | ` +
    `${r.dati.length ? r2(pct(r.dati, 0.95)) : "–"} | ${r.animatore.length ? `${r2(pct(r.animatore, 0.95))} (${r.animatore.length})` : "– (0)"} | ${r.fps} |`);
  const fmtRed = (a, secs) => `${r1(a.length / secs)}`;
  const lines = rows.map(r => `| ${day} | ${ver}${cpu ? ` · CPU ${cpu}×` : ""} | ${r.scenario} | ${r.anim ? "accesa" : "spenta"} | ${r.markers} | ${r.animated} / ${r.candidates} | ` +
    `${r.fps} | ${fmtRed(r.dati, r.secs)} · ${fmtRed(r.animatore, r.secs)} · ${fmtRed(r.altri, r.secs)} | ` +
    `${r.animatore.length ? `${r2(pct(r.animatore, 0.5))} / ${r2(pct(r.animatore, 0.95))} / ${r2(Math.max(...r.animatore))} (${r.animatore.length})` : "– (0)"} | ` +
    `${r.dati.length ? r2(pct(r.dati, 0.95)) : "–"} | ${r.longOutside.length} (max ${Math.max(0, ...r.longOutside)}) · ${r.longAll.length} (max ${Math.max(0, ...r.longAll)}), ${r.arrivals} risposte | ` +
    `${r.framesPerS} / ${r.wakesPerS} | ${r.stepsPerS} / ${r.movesPerS} | ${r.stepP95} | ${r.pickMs} | ${r.loadMs} (IQR ${r.loadIqr}, ${r.loadN} giri) |`);
  console.log("\n| Data | Versione | Scenario | Animazione | Marker | Animate / in moto | fps | Ridisegni/s: dati · animatore · altri | Ridisegno animatore p50 / p95 / max ms (campioni) | Ridisegno dati p95 ms | Long task > 50 ms fuori dai dati (max ms) · in tutto, risposte | Fotogrammi / risvegli del ciclo al s | Passi/s / setLatLng/s | Passo p95 ms | Scelta ms | loadLocations ms |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  console.log(lines.join("\n"));
  const fullLines = fullRows.map(f => `| ${day} | ${ver}${cpu ? ` · CPU ${cpu}×` : ""} | ${f.scenario} | ${f.on.shown} | ${f.off.n} + ${f.on.n} | ` +
    `${r2(f.off.p50)} / ${r2(f.off.p95)} / ${r2(f.off.max)} | ${r2(f.on.p50)} / ${r2(f.on.p95)} / ${r2(f.on.max)} |`);
  if (fullLines.length) {
    console.log("\n| Data | Versione | Scenario | Nomi | Ridisegni spente + accese | Ridisegno completo spente mediana / p95 / max ms | Accese mediana / p95 / max ms |");
    console.log("|---|---|---|---|---|---|---|");
    console.log(fullLines.join("\n"));
  }
  if (labelRows.length) {
    console.log("\n| Data | Versione | Scenario | Marker | Calcoli | Calcolo etichette mediana / p95 / max ms | Etichette mostrate | Ridisegno dati p95 ms | Ridisegno animatore p95 ms (campioni) | fps |");
    console.log("|---|---|---|---|---|---|---|---|---|---|");
    console.log(labelRows.join("\n"));
  }
  if (label) {
    const doc = "docs/prestazioni.md", marker = "<!-- nuove righe della pagina (misura alternata) sopra questa linea -->", text = fs.readFileSync(doc, "utf8");
    if (!text.includes(marker)) { console.error(`manca la riga «${marker}» in ${doc}`); process.exit(1); }
    let out = text.replace(marker, lines.join("\n") + "\n" + marker);
    if (labelRows.length) {
      const lm = "<!-- nuove righe delle etichette sopra questa linea -->";
      if (!out.includes(lm)) { console.error(`manca la riga «${lm}» in ${doc}`); process.exit(1); }
      out = out.replace(lm, labelRows.join("\n") + "\n" + lm);
    }
    if (fullLines.length) {
      const fm = "<!-- nuove righe dei ridisegni con le etichette sopra questa linea -->";
      if (!out.includes(fm)) { console.error(`manca la riga «${fm}» in ${doc}`); process.exit(1); }
      out = out.replace(fm, fullLines.join("\n") + "\n" + fm);
    }
    fs.writeFileSync(doc, out);
    console.log(`\nRighe aggiunte a ${doc}`);
  }
  // punto 55: serve l atlante dei simboli? (soglie del piano: ridisegno dati p95 e soglie dell animatore)
  const p95 = r => r && r.dati.length ? pct(r.dati, 0.95) : 0;
  const w3 = rows.filter(x => x.scenario === "mondo z3"), r9 = rows.filter(x => x.scenario === "Rotterdam z9");
  const why55 = [...w3.filter(r => p95(r) > 33).map(r => `mondo z3 ridisegno dati p95 ${r2(p95(r))} ms > 33`),
    ...r9.filter(r => p95(r) > 8).map(r => `Rotterdam z9 ridisegno dati p95 ${r2(p95(r))} ms > 8`),
    ...rows.filter(x => x.scenario === "Genova z9 fantasmi" && p95(x) > 8).map(r => `Genova z9 fantasmi ridisegno dati p95 ${r2(p95(r))} ms > 8`),
    ...bad.filter(b => /animatore/.test(b))];
  if (!cpu) console.log(why55.length ? `\n· punto 55 (atlante): SERVE (${why55.join("; ")})` : "\n· punto 55 (atlante): non serve (soglie rispettate)");
  if (bad.length) { console.log("\n✗ soglie non rispettate:\n  " + bad.join("\n  ")); process.exit(1); }
  console.log("\n✓ soglie rispettate");
' "$RUNS" "$LABEL" "$VERSION" "$CPU" "$LABEL_REDRAWS"
