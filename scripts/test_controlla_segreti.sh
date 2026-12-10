#!/usr/bin/env bash
# Prova di scripts/controlla_segreti.py su file costruiti qui: le chiavi fanno fermare lo script (uscita 1), segnaposto,
# variabili, SHA, chiavi pubbliche e binari no. Servono bash, python3 e git.
# Le chiavi di prova si costruiscono qui sotto a pezzi, a runtime: scritte intere in questo file (tracciato) farebbero
# fermare controlla_segreti.py sulla repo e, se di un tipo che GitHub riconosce, anche la push protection.
# Copia canonica: lorenzomp7/BoatRadar, scripts/test_controlla_segreti.sh (si ricopia identica con lo script).
set -euo pipefail

SCRIPT="$(cd "$(dirname "$0")" && pwd)/controlla_segreti.py"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
ok() { echo "  ✓ $*"; }
ko() { echo "  ✗ $*"; exit 1; }
esito() { set +e; python3 -I "$@" >"$W/out.txt" 2>&1; local r=$?; set -e; echo "$r"; }
passa() { [ "$(esito "$SCRIPT" "$1")" = 0 ] || { cat "$W/out.txt"; ko "doveva passare: $2"; }; ok "$2"; }
ferma() { [ "$(esito "$SCRIPT" "$1")" = 1 ] || { cat "$W/out.txt"; ko "doveva fermarsi: $2"; }; ok "$2"; }
scrivi() { printf '%s\n' "$2" > "$W/$1"; echo "$W/$1"; }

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

echo "Si fermano:"
ferma "$(scrivi rsa.txt "${D}BEGIN RSA $PK$D")" "chiave privata RSA"
ferma "$(scrivi openssh.txt "${D}BEGIN OPENSSH $PK$D")" "chiave privata OpenSSH"
ferma "$(scrivi sa.json "{\"type\": \"service_account\", \"private_key_id\": \"$H40\", \"private_key\": \"${D}BEGIN $PK$D\\nMIIE\"}")" "JSON di un service account"
ferma "$(scrivi ghp.txt "token: $GHP")" "token GitHub (ghp_)"
ferma "$(scrivi pat.txt "${GI}hub_pat_$X36")" "token GitHub (github_pat_)"
ferma "$(scrivi proj.txt "$S-proj-$X36")" "chiave OpenAI (sk-proj-)"
ferma "$(scrivi or.txt "$S-or-v1-$X36")" "chiave OpenRouter (sk-or-v1-)"
ferma "$(scrivi ant.txt "$S-ant-api03-$X36")" "chiave Anthropic (sk-ant-)"
ferma "$(scrivi xai.txt "$XA-$X36")" "chiave xAI"
ferma "$(scrivi google.txt "url?key=$GOOGLE&x=1")" "chiave Google (AIza…)"
ferma "$(scrivi jwt.txt "Bearer $E$X12.$E$X12.$X12")" "JWT"
ferma "$(scrivi ow.txt "$AK.$X36.$X36")" "token Open Waters (ak1.…)"
ferma "$(scrivi fingerprint.ini "fingerprint=$FP")" "riga fingerprint= della configurazione OCI"
ferma "$(scrivi user.ini "user=$O.user.oc1..$L24")" "user=ocid1.user.oc1..… della configurazione OCI"
ferma "$(scrivi bw.txt "client: utente${AT}dominio.it:boatradar")" "client_id BarentsWatch (utente@dominio:client)"
ferma "$(scrivi aisstream.env "AISSTREAM_KEY=$X40")" "AISSTREAM_KEY=<40 caratteri>"
ferma "$(scrivi sottoscrizione.json "{\"APIKey\": \"$X40\", \"BoundingBoxes\": []}")" "\"APIKey\": \"<40 caratteri>\""
ferma "$(scrivi bw.env "BARENTSWATCH_CLIENT_SECRET=$X36")" "BARENTSWATCH_CLIENT_SECRET=<…>"
printf 'caff\xe8 %s\n' "$GHP" > "$W/latin1.txt"; ferma "$W/latin1.txt" "file non UTF-8 con una chiave"

echo "Passano:"
passa "$(scrivi wf.yml 'AISSTREAM_KEY: ${{ secrets.AISSTREAM_KEY }}')" "\${{ secrets.X }}"
passa "$(scrivi compose.yml 'AISSTREAM_KEY: ${AISSTREAM_KEY:?manca la chiave di aisstream 2026}')" "\${AISSTREAM_KEY:?…}"
passa "$(scrivi test.env 'AISSTREAM_KEY=chiave-di-test')" "AISSTREAM_KEY=chiave-di-test"
passa "$(scrivi env.js 'const token = process.env.OPENWATERS_TOKEN_2026_PROVA;')" "process.env.X"
passa "$(scrivi remoto.txt 'git@github.com:lorenzomp7/BoatRadar.git')" "git@github.com:utente/repo"
passa "$(scrivi esempio.md "BARENTSWATCH_CLIENT_ID=nome${AT}example.com:client")" "nome@example.com:client"
passa "$(scrivi uses.yml "      - uses: actions/checkout@$H40")" "SHA di 40 esadecimali in uses: x@<sha>"
passa "$(scrivi pub.pem.txt "${D}BEGIN PUBLIC KEY$D")" "BEGIN PUBLIC KEY"
passa "$(scrivi id.pub.txt "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA$X36 utente@pc")" "chiave pubblica ssh-ed25519"
passa "$(scrivi crea.sh '          echo "key_file=$dir/api.pem" >> "$OCI_CLI_CONFIG_FILE"')" "echo \"key_file=…\" in una riga di shell"
printf 'PNG\0 %s\n' "$GHP" > "$W/binario.png"; passa "$W/binario.png" "binario con una chiave nel contenuto"
passa "$SCRIPT" "lo script stesso passato come argomento"

echo "Uscite e output:"
ferma "$W/ghp.txt" "elenco di un caso che si ferma"
grep -qF "«${GHP:0:4}…»" "$W/out.txt" || ko "l'elenco deve mostrare i primi 4 caratteri"
! grep -qF "$GHP" "$W/out.txt" || ko "l'elenco non deve mostrare la chiave intera"
ok "l'elenco mostra solo i primi 4 caratteri"
[ "$(esito "$SCRIPT" --opzione-sconosciuta)" = 2 ] || ko "opzione sconosciuta: uscita 2"; ok "opzione sconosciuta → 2"
for o in --versione --modelli; do [ "$(esito "$SCRIPT" "$o")" = 0 ] || ko "$o: uscita 0"; done; ok "--versione e --modelli → 0"

# Modalità git: una repo temporanea con una copia identica dello script in scripts/.
repo() {  # repo <nome> [file contenuto]…: crea la repo, scrive i file, git add, stampa la cartella
  local R="$W/repo-$1"; shift
  git init -q "$R"; mkdir -p "$R/scripts"; cp "$SCRIPT" "$R/scripts/"
  printf 'README\n' > "$R/README.md"
  while [ $# -gt 0 ]; do mkdir -p "$(dirname "$R/$1")"; printf '%s\n' "$2" > "$R/$1"; shift 2; done
  git -C "$R" add -A; echo "$R"
}
git_esito() { esito "$1/scripts/controlla_segreti.py"; }

echo "Modalità git:"
R="$(repo pulita)"; [ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "repo pulita"; }
grep -q '^OK: nessuna chiave in 1 file controllati (0 eccezioni usate)$' "$W/out.txt" || { cat "$W/out.txt"; ko "riga OK"; }
ok "repo pulita → OK (lo script non controlla sé stesso)"
for f in boatradar_deploy .env aisstream-key.txt sessione.proxelar.json chiavi/api.pem; do
  R="$(repo "nome-${f//\//-}" "$f" "niente")"; [ "$(git_esito "$R")" = 1 ] || { cat "$W/out.txt"; ko "$f tracciato"; }
  ok "$f tracciato → si ferma"
done
R="$(repo ammessi .env.example "AISSTREAM_KEY=" deploy/id_ed25519.pub "ssh-ed25519 AAAA utente@pc")"
[ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko ".env.example e .pub"; }; ok ".env.example e *.pub tracciati → passano"
R="$(repo eccezione prova/eccezione-dichiarata.txt "chiave di prova: $GOOGLE")"
[ "$(git_esito "$R")" = 0 ] || { cat "$W/out.txt"; ko "eccezione dichiarata"; }
grep -q '(1 eccezioni usate)' "$W/out.txt" || { cat "$W/out.txt"; ko "eccezione contata"; }
ok "chiave Google in prova/eccezione-dichiarata.txt → passa per l'eccezione"
R="$(repo altro prova/altro.txt "chiave di prova: $GOOGLE")"
[ "$(git_esito "$R")" = 1 ] || { cat "$W/out.txt"; ko "eccezione su un altro file"; }
ok "la stessa chiave in prova/altro.txt → si ferma"
R="$(repo senza-motivo)"
sed -i 's|"file creato solo da scripts/test_controlla_segreti.sh per provare le eccezioni"|"breve"|' "$R/scripts/controlla_segreti.py"
[ "$(git_esito "$R")" = 2 ] || { cat "$W/out.txt"; ko "eccezione senza motivo"; }; ok "eccezione senza motivo → 2"
mkdir -p "$W/senza-git/scripts"; cp "$SCRIPT" "$W/senza-git/scripts/"
[ "$(esito "$W/senza-git/scripts/controlla_segreti.py")" = 2 ] || { cat "$W/out.txt"; ko "fuori da una repo git"; }
ok "fuori da una repo git → 2"
echo "Tutto ok"
