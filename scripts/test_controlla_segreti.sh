#!/usr/bin/env bash
# Prova di scripts/controlla_segreti.py su file costruiti qui: le chiavi fanno fermare lo script (uscita 1) con il tipo
# giusto, segnaposto, variabili, SHA, chiavi pubbliche e binari no. Servono bash, Python 3 (python3, python o py -3) e git.
# Le chiavi di prova si costruiscono qui sotto a pezzi, a runtime: scritte intere in questo file (tracciato) farebbero
# fermare controlla_segreti.py sulla repo e, se di un tipo che GitHub riconosce, anche la push protection.
# Copia canonica: lorenzomp7/BoatRadar, scripts/test_controlla_segreti.sh (si ricopia identica con lo script).
set -euo pipefail

SCRIPT="$(cd "$(dirname "$0")" && pwd)/controlla_segreti.py"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
# Le repo di prova sono in $W: nessuna variabile di git dell'ambiente (hook, worktree) deve portare git altrove, e git
# non deve risalire oltre $W (la repo che contiene la cartella temporanea, se c'è, non conta).
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR
export GIT_CEILING_DIRECTORIES="$W"

# il primo Python 3 disponibile, come test/segreti.test.js: python3, python o py -3 (Windows)
PY=()
for c in python3 python "py -3"; do
  read -r -a cmd <<<"$c"
  if "${cmd[@]}" -c 'import sys; sys.exit(sys.version_info[0] != 3)' >/dev/null 2>&1; then PY=("${cmd[@]}"); break; fi
done
[ ${#PY[@]} -gt 0 ] || { echo "Serve Python 3 (python3, python o py -3)"; exit 1; }

ok() { echo "  ✓ $*"; }
ko() { echo "  ✗ $*"; exit 1; }
esito() { set +e; "${PY[@]}" -I "$@" >"$W/out.txt" 2>&1; local r=$?; set -e; echo "$r"; }
passa() { [ "$(esito "$SCRIPT" "$1")" = 0 ] || { cat "$W/out.txt"; ko "doveva passare: $2"; }; ok "$2"; }
# ferma <file> <descrizione> <tipo atteso>: uscita 1 e il tipo nell'elenco (così un modello rotto non si nasconde dietro
# un altro che prende lo stesso valore)
ferma() {
  [ "$(esito "$SCRIPT" "$1")" = 1 ] || { cat "$W/out.txt"; ko "doveva fermarsi: $2"; }
  grep -qF ": $3" "$W/out.txt" || { cat "$W/out.txt"; ko "$2: tipo atteso «$3»"; }
  ok "$2 → $3"
}
scrivi() { printf '%s\n' "$2" > "$W/$1"; echo "$W/$1"; }
# riscrive un file su uno nuovo e lo rinomina (niente sed -i: non è uguale su GNU, macOS e Git Bash)
sostituisci() {  # sostituisci <file> <testo> <nuovo testo>
  local c; c="$(cat "$1")"
  [[ "$c" == *"$2"* ]] || ko "sostituisci: «$2» non c'è in $1"
  printf '%s\n' "${c/"$2"/"$3"}" > "$1.nuovo" && mv "$1.nuovo" "$1"
}

# pezzi dei valori di prova (nessuno è una chiave da solo)
X36="$(printf 'Ab1%.0s' {1..12})"          # 36 lettere e cifre
X40="${X36}Zz99"
X12="${X36:0:12}"
L24="$(printf 'a1%.0s' {1..12})"           # 24 minuscole e cifre
H40="$(printf '0a1b2c3d%.0s' {1..5})"      # 40 esadecimali, come uno SHA
FP="$(printf 'ab:%.0s' {1..15})ab"         # 16 coppie esadecimali
D='-----'; GI=git; PK="PRIVATE"" KEY"; G=gh; S=sk; XA=xai; AZ=AIz; E=eyJ; AK=ak1; O=ocid1; AT=@
GHP="${G}p_$X36"
GOOGLE="${AZ}a${X36:1}"
T_ASS="segreto assegnato"

echo "Si fermano:"
ferma "$(scrivi rsa.txt "${D}BEGIN RSA $PK$D")" "chiave privata RSA" "chiave privata"
ferma "$(scrivi openssh.txt "${D}BEGIN OPENSSH $PK$D")" "chiave privata OpenSSH" "chiave privata"
ferma "$(scrivi sa.json "{\"type\": \"service_account\", \"private_key_id\": \"$H40\", \"private_key\": \"${D}BEGIN $PK$D\\nMIIE\"}")" \
  "JSON di un service account" "chiave privata di service account"
ferma "$(scrivi ghp.txt "il token è $GHP")" "token GitHub (ghp_)" "token GitHub"
ferma "$(scrivi pat.txt "${GI}hub_pat_$X36")" "token GitHub (github_pat_)" "token GitHub"
ferma "$(scrivi proj.txt "$S-proj-$X36")" "chiave OpenAI (sk-proj-)" "chiave OpenAI"
ferma "$(scrivi or.txt "$S-or-v1-$X36")" "chiave OpenRouter (sk-or-v1-)" "chiave OpenRouter"
ferma "$(scrivi ant.txt "$S-ant-api03-$X36")" "chiave Anthropic (sk-ant-)" "chiave Anthropic"
ferma "$(scrivi xai.txt "$XA-$X36")" "chiave xAI" "chiave xAI"
ferma "$(scrivi google.txt "la chiave è $GOOGLE.")" "chiave Google (AIza…)" "chiave Google"
JWT="$E$X12.$E$X12.$X12"
ferma "$(scrivi jwt.txt "Authorization: Bearer $JWT")" "JWT dopo «Bearer »" "JWT"
ferma "$(scrivi jwt-url.txt "https://esempio.it/x?token=$JWT&y=1")" "JWT dopo «token=»" "JWT"
ferma "$(scrivi jwt-json.json "{\"jwt\": \"$JWT\"}")" "JWT fra virgolette" "JWT"
ferma "$(scrivi ant-env.txt "ANTHROPIC_API_KEY=\"$S-ant-api03-$X36\"")" "ANTHROPIC_API_KEY=\"sk-ant-…\"" "chiave Anthropic"
ferma "$(scrivi google-url.txt "https://maps.example/api?key=$GOOGLE&v=3")" "?key=AIza… in un URL" "chiave Google"
ferma "$(scrivi ow.txt "$AK.$X36.$X36")" "token Open Waters (ak1.…)" "token Open Waters"
ferma "$(scrivi fingerprint.ini "fingerprint=$FP")" "riga fingerprint= della configurazione OCI" "fingerprint OCI"
printf '\xef\xbb\xbffingerprint=%s\n' "$FP" > "$W/fp-bom.ini"
ferma "$W/fp-bom.ini" "fingerprint= in prima riga dopo il BOM UTF-8" "fingerprint OCI"
ferma "$(scrivi user.ini "user=$O.user.oc1..$L24")" "user=ocid1.user.oc1..… della configurazione OCI" "utente o tenancy OCI"
ferma "$(scrivi bw.txt "client: utente${AT}dominio.it:boatradar")" "client_id BarentsWatch (utente@dominio:client)" \
  "client_id BarentsWatch"
ferma "$(scrivi aisstream-env.txt "AISSTREAM_KEY=$X40")" "AISSTREAM_KEY=<40 caratteri>" "$T_ASS"
ferma "$(scrivi sottoscrizione.json "{\"APIKey\": \"$X40\", \"BoundingBoxes\": []}")" "\"APIKey\": \"<40 caratteri>\"" "$T_ASS"
ferma "$(scrivi bw-env.txt "BARENTSWATCH_CLIENT_SECRET=$X36")" "BARENTSWATCH_CLIENT_SECRET=<…>" "$T_ASS"
# una prima assegnazione scartata (nome non segreto) non deve coprire quella vera che la segue
ferma "$(scrivi compose.yml "$(printf '    environment:\n      AISSTREAM_KEY: %s' "$X40")")" \
  "compose: environment: e AISSTREAM_KEY: <40> sulla riga dopo" "$T_ASS"
ferma "$(scrivi workflow.yml "$(printf '    env:\n      AISSTREAM_KEY: %s' "$X40")")" \
  "workflow: env: e AISSTREAM_KEY: <40> sulla riga dopo" "$T_ASS"
ferma "$(scrivi ps.ps1 "\$env:AISSTREAM_KEY=\"$X40\"")" "PowerShell \$env:AISSTREAM_KEY=\"<40>\"" "$T_ASS"
ferma "$(scrivi environ.py "os.environ[\"AISSTREAM_KEY\"] = \"$X40\"")" "os.environ[\"AISSTREAM_KEY\"] = \"<40>\"" "$T_ASS"
ferma "$(scrivi docker.sh "docker run --env=AISSTREAM_KEY=$X40 boatradar")" "--env=AISSTREAM_KEY=<40>" "$T_ASS"
ferma "$(scrivi url.txt "wss://stream.example/v0?apikey=$X40")" "?apikey=<40>" "$T_ASS"
ferma "$(scrivi annidato.json "{\"frame\": \"{\\\"APIKey\\\":\\\"$X40\\\"}\"}")" "JSON annidato con \\\"APIKey\\\"" "$T_ASS"
ferma "$(scrivi doppia-env.txt "x=AISSTREAM_KEY=$X40")" "x=AISSTREAM_KEY=<40>" "$T_ASS"
ferma "$(scrivi header.js "headers['X-Api-Key'] = '$X40';")" "headers['X-Api-Key'] = '<40>'" "$T_ASS"
ferma "$(scrivi suffisso-env.txt "AISSTREAM_KEY_VM=$X40")" "AISSTREAM_KEY_VM=<40> (suffisso dopo KEY)" "$T_ASS"
ferma "$(scrivi chiave-env.txt "CHIAVE_AISSTREAM=$X40")" "CHIAVE_AISSTREAM=<40>" "$T_ASS"
ferma "$(scrivi lunga-env.txt "AISSTREAM_KEY=$X40$X40$X40$X40$X40$X40$X40$X40")" \
  "AISSTREAM_KEY=<320 caratteri> (del valore si guardano i primi 256)" "$T_ASS"
ferma "$(scrivi strings.xml "    <string name=\"barentswatch_secret\" translatable=\"false\">$X40</string>")" \
  "<string name=\"…secret\">…</string> di Android" "segreto in <string> Android"
printf 'caff\xe8 %s\n' "$GHP" > "$W/latin1.txt"; ferma "$W/latin1.txt" "file non UTF-8 con una chiave" "token GitHub"
"${PY[@]}" -I -c 'import sys; sys.stdout.buffer.write(("AISSTREAM_KEY=" + sys.argv[1] + "\r\n").encode("utf-16"))' \
  "$X40" > "$W/utf16-bom-env.txt"
ferma "$W/utf16-bom-env.txt" "file UTF-16 con BOM (PowerShell >)" "$T_ASS"
"${PY[@]}" -I -c 'import sys; sys.stdout.buffer.write(("x " + sys.argv[1]).encode("utf-16-le"))' "$GHP" > "$W/utf16.txt"
ferma "$W/utf16.txt" "file UTF-16 senza BOM" "token GitHub"

echo "Passano:"
passa "$(scrivi wf.yml 'AISSTREAM_KEY: ${{ secrets.AISSTREAM_KEY }}')" "\${{ secrets.X }}"
passa "$(scrivi compose-var.yml 'AISSTREAM_KEY: ${AISSTREAM_KEY:?manca la chiave di aisstream 2026}')" "\${AISSTREAM_KEY:?…}"
passa "$(scrivi test-env.txt 'AISSTREAM_KEY=chiave-di-test')" "AISSTREAM_KEY=chiave-di-test"
passa "$(scrivi env.js 'const token = process.env.OPENWATERS_TOKEN_2026_PROVA;')" "process.env.X"
passa "$(scrivi remoto.txt 'git@github.com:lorenzomp7/BoatRadar.git')" "git@github.com:utente/repo"
passa "$(scrivi remoto2.txt 'git@github.com:vercel-labs/agent-browser.git')" "git@github.com:vercel-labs/agent-browser.git"
passa "$(scrivi remoto3.txt 'git@github.com:my.org/repo.git')" "git@github.com:my.org/repo.git"
passa "$(scrivi porta.txt "utente${AT}host.dominio.it:8080")" "utente@host:porta (la parte client comincia con una lettera)"
passa "$(scrivi esempio.md "BARENTSWATCH_CLIENT_ID=nome${AT}example.com:client")" "nome@example.com:client"
passa "$(scrivi uses.yml "      - uses: actions/checkout@$H40")" "SHA di 40 esadecimali in uses: x@<sha>"
passa "$(scrivi pub.pem.txt "${D}BEGIN PUBLIC KEY$D")" "BEGIN PUBLIC KEY"
passa "$(scrivi id.pub.txt "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA$X36 utente@pc")" "chiave pubblica ssh-ed25519"
passa "$(scrivi crea.sh '          echo "key_file=$dir/api.pem" >> "$OCI_CLI_CONFIG_FILE"')" "echo \"key_file=…\" in una riga di shell"
passa "$(scrivi pagina.test.js "const page = startPage({ local: { [KEY]: 'v=2&types=cargo&minSog=12' } });")" \
  "[KEY]: 'v=2&types=…' (nome fra parentesi quadre senza virgolette)"
passa "$(scrivi quota.py 'stato = {"key": "perplexity:expiring:12"}')" "\"key\": \"perplexity:expiring:12\" (key da solo)"
passa "$(scrivi env.example 'JWT_SECRET=cambia-questa-stringa-con-almeno-32-caratteri-casuali')" \
  "JWT_SECRET=<parole minuscole separate da trattini>"
passa "$(scrivi url-env.txt "BARENTSWATCH_TOKEN_URL=https://id.barentswatch.example/connect/token$L24")" \
  "BARENTSWATCH_TOKEN_URL=… (dopo TOKEN viene URL)"
passa "$(scrivi reset-env.txt "PASSWORD_RESET_LINK=https://app.boatradar.example/reset/$L24")" \
  "PASSWORD_RESET_LINK=https://… (dopo PASSWORD viene LINK)"
passa "$(scrivi strings-ok.xml "<string name=\"app_name\">BoatRadar $X40</string>")" "<string name=\"app_name\"> (nome non segreto)"
passa "$(scrivi strings-rif.xml "<string name=\"api_key\">@string/chiave_di_produzione_$L24</string>")" \
  "<string name=\"api_key\">@string/…</string> (riferimento, non un valore)"
printf 'PNG\0 %s\n' "$GHP" > "$W/binario.png"; passa "$W/binario.png" "binario con una chiave nel contenuto"
passa "$SCRIPT" "lo script stesso passato come argomento"

echo "Uscite e output:"
ferma "$W/ghp.txt" "elenco di un caso che si ferma" "token GitHub"
grep -qF "«${GHP:0:4}…»" "$W/out.txt" || ko "l'elenco deve mostrare i primi 4 caratteri"
! grep -qF "$GHP" "$W/out.txt" || ko "l'elenco non deve mostrare la chiave intera"
ok "l'elenco mostra solo i primi 4 caratteri"
[ "$(esito "$SCRIPT" --opzione-sconosciuta)" = 2 ] || ko "opzione sconosciuta: uscita 2"; ok "opzione sconosciuta → 2"
[ "$(esito "$SCRIPT" "$W/non-esiste.txt")" = 2 ] || { cat "$W/out.txt"; ko "file inesistente: uscita 2"; }
ok "file che non esiste come argomento → 2"
mkdir -p "$W/cartella"; [ "$(esito "$SCRIPT" "$W/cartella")" = 2 ] || { cat "$W/out.txt"; ko "cartella: uscita 2"; }
ok "cartella come argomento → 2"
if [ "$(id -u 2>/dev/null || echo 0)" != 0 ]; then  # da root (e su Windows) un file si legge sempre
  printf 'x\n' > "$W/chiuso.txt"; chmod 000 "$W/chiuso.txt"
  if ! cat "$W/chiuso.txt" >/dev/null 2>&1; then
    [ "$(esito "$SCRIPT" "$W/chiuso.txt")" = 2 ] || { cat "$W/out.txt"; ko "file illeggibile: uscita 2"; }
    grep -q 'illeggibile' "$W/out.txt" || ko "file illeggibile: avviso"; ok "file illeggibile → avviso e 2"
  fi
  chmod 644 "$W/chiuso.txt"
fi
for o in --versione --modelli; do [ "$(esito "$SCRIPT" "$o")" = 0 ] || ko "$o: uscita 0"; done; ok "--versione e --modelli → 0"
# tante segnalazioni in un file: niente tempi quadratici (prima 36 s per 35.000 segnalazioni)
awk -v v="$GHP" 'BEGIN { for (i = 0; i < 30000; i++) print "riga " i ": " v }' > "$W/tante.txt"
inizio=$SECONDS; [ "$(esito "$SCRIPT" "$W/tante.txt")" = 1 ] || ko "30.000 token: uscita 1"
[ "$(grep -c 'token GitHub' "$W/out.txt")" = 30000 ] || ko "30.000 token: 30.000 righe nell'elenco"
[ $((SECONDS - inizio)) -le 10 ] || ko "30.000 token: $((SECONDS - inizio)) s (al più 10)"
ok "30.000 token in un file → 30.000 righe in $((SECONDS - inizio)) s"
# righe lunghissime senza spazi e tante righe vuote: niente tempi quadratici (prima 120 s per 80.000 «a=1&» su una riga)
lineare() {  # lineare <file> <descrizione>: uscita 0 entro 10 s
  local inizio=$SECONDS
  [ "$(esito "$SCRIPT" "$1")" = 0 ] || { cat "$W/out.txt"; ko "$2: uscita 0"; }
  [ $((SECONDS - inizio)) -le 10 ] || ko "$2: $((SECONDS - inizio)) s (al più 10)"
  ok "$2 → 0 in $((SECONDS - inizio)) s"
}
awk 'BEGIN { for (i = 0; i < 100000; i++) printf "a%d=1&", i; print "" }' > "$W/coppie.txt"
lineare "$W/coppie.txt" "100.000 coppie aN=1& su una riga"
awk 'BEGIN { for (i = 0; i < 2000000; i++) printf "a:"; print "" }' > "$W/duepunti.txt"
lineare "$W/duepunti.txt" "«a:» × 2.000.000 su una riga (4 MB)"
awk 'BEGIN { for (i = 0; i < 1000000; i++) print "" }' > "$W/vuote.txt"
lineare "$W/vuote.txt" "1.000.000 di righe vuote"
# un token non comincia subito dopo un «-»: prima ogni «eyJ-» era una partenza del JWT che scorreva tutta la riga
"${PY[@]}" -I -c 'import sys; print(sys.argv[1] * 1000000)' "$E-" > "$W/eyj.txt"
lineare "$W/eyj.txt" "«eyJ-» × 1.000.000 su una riga (4 MB)"

# Modalità git: una repo temporanea con una copia identica dello script in scripts/.
repo() {  # repo <nome> [file contenuto]…: crea la repo, scrive i file, git add, stampa la cartella
  local R="$W/repo-$1"; shift
  git init -q "$R"; mkdir -p "$R/scripts"; cp "$SCRIPT" "$R/scripts/"
  printf 'README\n' > "$R/README.md"
  while [ $# -gt 0 ]; do mkdir -p "$(dirname "$R/$1")"; printf '%s\n' "$2" > "$R/$1"; shift 2; done
  git -C "$R" add -A; echo "$R"
}
git_esito() { esito "$1/scripts/controlla_segreti.py"; }
# aggiunge una riga a ECCEZIONI della copia nella repo di prova (la copia canonica non ne ha)
eccezione() { sostituisci "$1/scripts/controlla_segreti.py" "ECCEZIONI = [" "ECCEZIONI = [
    $2"; }

echo "Modalità git:"
R="$(repo pulita)"; [ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "repo pulita"; }
grep -q '^OK: nessuna chiave in 1 file controllati (0 eccezioni usate, 0 binari saltati)$' "$W/out.txt" || {
  cat "$W/out.txt"; ko "riga OK"; }
ok "repo pulita → OK (lo script non controlla sé stesso)"
for f in boatradar_deploy .env .env.local prod.env aisstream-key.txt sessione.proxelar.json chiavi/api.pem Chiavi/API.PEM \
         chiavi/putty.ppk android/key.properties id_ed25519_sk A/OCI/config; do
  R="$(repo "nome-${f//\//-}" "$f" "niente")"; [ "$(git_esito "$R")" = 1 ] || { cat "$W/out.txt"; ko "$f tracciato"; }
  ok "$f tracciato → si ferma"
done
R="$(repo ammessi .env.example "AISSTREAM_KEY=" .env.sample "AISSTREAM_KEY=" .env.template "AISSTREAM_KEY=" \
  deploy/id_ed25519.pub "ssh-ed25519 AAAA utente@pc" android/app/debug.keystore "niente")"
[ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "nomi ammessi"; }
ok ".env.example, .env.sample, .env.template, *.pub e debug.keystore tracciati → passano"
R="$(repo binario)"; printf 'PNG\0\n' > "$R/immagine.png"; git -C "$R" add -A
[ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "binario"; }
grep -q '(0 eccezioni usate, 1 binari saltati)$' "$W/out.txt" || { cat "$W/out.txt"; ko "binari contati"; }
ok "un binario tracciato → contato nella riga OK"
R="$(repo link)"; printf 'x=%s\n' "$GHP" > "$W/fuori.txt"
if ln -s "$W/fuori.txt" "$R/link.txt" 2>/dev/null && [ -L "$R/link.txt" ]; then  # Git Bash senza symlink copia il file
  git -C "$R" add -A; [ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "link tracciato"; }
  ok "link tracciato verso un file con una chiave → si controlla il percorso, non il file"
fi
# l'inizio dell'eccezione è un prefisso lungo della chiave precisa, non solo quello del tipo («AIza»)
ECC_GOOGLE="(\"prova/eccezione-dichiarata.txt\", \"chiave Google\", \"${GOOGLE:0:16}\", \"file creato solo da questa prova\", \"tutti\"),"
R="$(repo eccezione prova/eccezione-dichiarata.txt "chiave di prova: $GOOGLE")"
eccezione "$R" "$ECC_GOOGLE"
[ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "eccezione dichiarata"; }
grep -q '(1 eccezioni usate, ' "$W/out.txt" || { cat "$W/out.txt"; ko "eccezione contata"; }
ok "chiave Google in prova/eccezione-dichiarata.txt → passa per l'eccezione"
R="$(repo altro prova/altro.txt "chiave di prova: $GOOGLE")"
eccezione "$R" "$ECC_GOOGLE"
[ "$(git_esito "$R")" = 1 ] || { cat "$W/out.txt"; ko "eccezione su un altro file"; }
ok "la stessa chiave in prova/altro.txt → si ferma"
Z36="$(printf 'Zz9%.0s' {1..12})"
R="$(repo seconda prova/eccezione-dichiarata.txt "$(printf 'chiave di prova: %s\naltra: %s' "$GOOGLE" "${AZ}a${Z36:1}")")"
eccezione "$R" "$ECC_GOOGLE"
[ "$(git_esito "$R")" = 1 ] || { cat "$W/out.txt"; ko "un'altra chiave Google nello stesso file"; }
grep -qF 'prova/eccezione-dichiarata.txt:2: chiave Google' "$W/out.txt" || { cat "$W/out.txt"; ko "riga 2 segnalata"; }
ok "un'altra chiave Google nel file dell'eccezione → si ferma (l'inizio è della chiave precisa)"
! grep -q 'Avviso' "$W/out.txt" || { cat "$W/out.txt"; ko "inizio di 16 caratteri: nessun avviso"; }
ok "inizio di 16 caratteri → nessun avviso"
R="$(repo inizio-corto prova/eccezione-dichiarata.txt "chiave di prova: $GOOGLE")"
eccezione "$R" "(\"prova/eccezione-dichiarata.txt\", \"chiave Google\", \"${AZ}a\", \"file creato solo da questa prova\", \"tutti\"),"
[ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "eccezione con l'inizio corto"; }
grep -q "^Avviso: eccezione n. 1 .*solo 4 caratteri" "$W/out.txt" || { cat "$W/out.txt"; ko "inizio corto: avviso"; }
ok "eccezione con l'inizio di 4 caratteri → avviso su stderr, uscita 0"
R="$(repo nome-corto boatradar_deploy "niente")"
eccezione "$R" '("boatradar_deploy", "chiave di deploy", "", "file finto creato solo da questa prova", "tutti"),'
[ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "eccezione su un nome di file"; }
! grep -q 'Avviso' "$W/out.txt" || { cat "$W/out.txt"; ko "eccezione su un nome di file: nessun avviso"; }
ok "eccezione su un nome di file (inizio vuoto) → nessun avviso"
R="$(repo senza-motivo)"; eccezione "$R" '("prova/x.txt", "chiave Google", "AIza", "breve", "tutti"),'
[ "$(git_esito "$R")" = 2 ] || { cat "$W/out.txt"; ko "eccezione senza motivo"; }; ok "eccezione senza motivo → 2"
R="$(repo corta)"; eccezione "$R" '("prova/x.txt", "chiave Google"),'
[ "$(git_esito "$R")" = 2 ] || { cat "$W/out.txt"; ko "eccezione con 2 elementi"; }
! grep -q 'Traceback' "$W/out.txt" || { cat "$W/out.txt"; ko "eccezione con 2 elementi: niente traceback"; }
ok "eccezione con meno di 5 elementi → 2 con un messaggio"
mkdir -p "$W/senza-git/scripts"; cp "$SCRIPT" "$W/senza-git/scripts/"
[ "$(esito "$W/senza-git/scripts/controlla_segreti.py")" = 2 ] || { cat "$W/out.txt"; ko "fuori da una repo git"; }
ok "fuori da una repo git → 2"
echo "Tutto ok"
