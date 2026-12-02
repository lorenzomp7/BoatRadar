#!/usr/bin/env bash
# Pubblica un progetto sulla VM (eseguito come root dal cancello, /usr/local/lib/deploy-gate/deploy.sh <progetto>).
# Riceve il pacchetto tar.gz su stdin e fa tutto con file della VM, mai con script del pacchetto:
#  1. estrae il pacchetto in una cartella nuova (cancello.py estrai: niente percorsi assoluti, «..», link o file speciali,
#     al massimo 300 MB) e la mette al posto di /opt/apps/<progetto>, tenendo la vecchia finché non è finita;
#  2. legge deploy/compose.yml con «docker compose config» e lo controlla (cancello.py controlla): niente privilegi,
#     cartelle della VM, porte, volumi o reti di altri progetti; se non va bene rimette la cartella di prima e si ferma;
#  3. avvia i container con «docker compose up -d --build»;
#  4. scrive l'indirizzo HTTPS da /etc/deploy-gate/<progetto>.conf (mai dal pacchetto) e ricarica Caddy solo se la
#     configurazione resta valida.
set -euo pipefail
umask 077
APP="${1:-}"
LIB=/usr/local/lib/deploy-gate
CONF="/etc/deploy-gate/$APP.conf"
fail() { echo "cancello: $*" >&2; exit 1; }
[[ "$APP" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || fail "progetto non valido"
[ -f "$CONF" ] || fail "nessuna configurazione per «$APP» in /etc/deploy-gate"
conf() { sed -n "s/^$1=//p" "$CONF" | tail -n 1; }
HOST="$(conf HOST)"; UPSTREAM="$(conf UPSTREAM)"; PREFIX="$(conf PREFIX)"; DELAY="$(conf STREAM_CLOSE_DELAY)"
[[ "$HOST" =~ ^[a-z0-9][a-z0-9.-]{1,200}$ ]] || fail "HOST non valido in $CONF"
[[ "$PREFIX" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || fail "PREFIX non valido in $CONF"
[[ "$UPSTREAM" =~ ^$PREFIX(-[a-z0-9-]+)?:[0-9]{2,5}$ ]] || fail "UPSTREAM non valido in $CONF"
[ -z "$DELAY" ] || [[ "$DELAY" =~ ^[0-9]{1,3}[sm]$ ]] || fail "STREAM_CLOSE_DELAY non valido in $CONF"

# un deploy alla volta su tutta la VM (Caddy è in comune)
mkdir -p /run/lock
exec 9>/run/lock/deploy-gate.lock
flock -w 900 9 || fail "un altro deploy non finisce da 15 minuti"

DIR="/opt/apps/$APP"; OLD="/opt/apps/.vecchio-$APP"
mkdir -p /opt/apps && chmod 755 /opt/apps
STAGE="$(mktemp -d "/opt/apps/.nuovo-$APP.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
python3 "$LIB/cancello.py" estrai "$STAGE" || fail "pacchetto rifiutato"
[ -f "$STAGE/deploy/compose.yml" ] || fail "nel pacchetto manca deploy/compose.yml"

rm -rf "$OLD"
had_old=0
if [ -d "$DIR" ]; then mv "$DIR" "$OLD"; had_old=1; fi
mv "$STAGE" "$DIR"
restore() {
  rm -rf "$DIR"
  if [ "$had_old" = 1 ]; then mv "$OLD" "$DIR"; fi
}

bash "$LIB/bootstrap.sh" || { restore; fail "preparazione della VM non riuscita: rimessa la versione di prima"; }
cd "$DIR"
ARGS=(-p "$APP" -f deploy/compose.yml)
[ -f deploy/.env ] && ARGS+=(--env-file deploy/.env)
CFG="$(mktemp /run/deploy-gate-config.XXXXXX)"
trap 'rm -f "$CFG"' EXIT
if ! docker compose "${ARGS[@]}" config --format json > "$CFG"; then
  restore; fail "deploy/compose.yml non si legge: rimessa la versione di prima"
fi
if ! python3 "$LIB/cancello.py" controlla "$APP" "$PREFIX" "$DIR" "$CFG"; then
  restore; fail "deploy/compose.yml rifiutato: rimessa la versione di prima, container invariati"
fi
docker compose "${ARGS[@]}" up -d --build --remove-orphans

# indirizzo HTTPS: dal file della VM, mai dal pacchetto; si tiene solo se Caddy lo accetta
SITE="/opt/caddy/sites/$APP.caddy"
NEW="$(mktemp)"
if [ -n "$DELAY" ]; then
  printf '%s {\n\treverse_proxy %s {\n\t\tstream_close_delay %s\n\t}\n}\n' "$HOST" "$UPSTREAM" "$DELAY" > "$NEW"
else
  printf '%s {\n\treverse_proxy %s\n}\n' "$HOST" "$UPSTREAM" > "$NEW"
fi
BAK=""
if [ -f "$SITE" ]; then BAK="$(mktemp)"; cp "$SITE" "$BAK"; fi
install -m 644 "$NEW" "$SITE"
if ! docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  if [ -n "$BAK" ]; then install -m 644 "$BAK" "$SITE"; else rm -f "$SITE"; fi
  fail "configurazione di Caddy non valida: rimessa quella di prima"
fi
docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
rm -f "$NEW" "$BAK"
docker image prune -f >/dev/null
rm -rf "$OLD"
docker compose "${ARGS[@]}" ps
echo "cancello: $APP pubblicato su https://$HOST"
