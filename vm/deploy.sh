#!/usr/bin/env bash
# Pubblica un progetto sulla VM (eseguito come root dal cancello: /usr/local/lib/deploy-gate/deploy.sh <progetto>).
# Riceve il pacchetto tar.gz su stdin e lavora solo con file della VM, mai con script del pacchetto:
#  1. estrae il pacchetto in una cartella nuova (cancello.py estrai: niente percorsi assoluti, «..», link o file
#     speciali, al massimo 300 MB) e la mette al posto di /opt/apps/<progetto>, tenendo la vecchia per tornare indietro;
#  2. legge deploy/compose.yml con «docker compose config» come utente cg-<progetto>, che legge solo la cartella del
#     suo progetto (un env_file o un extends verso i file di un altro progetto fallisce);
#  3. controlla la configurazione e le aggiunge i limiti (cancello.py prepara) e avvia esattamente quella;
#     se l'avvio fallisce rimette la cartella e la configurazione di prima;
#  4. scrive l'indirizzo HTTPS da /etc/deploy-gate/<progetto>.conf (mai dal pacchetto) e ricarica Caddy solo se la
#     configurazione resta valida.
# Il registro di ogni deploy è anche in /var/log/deploy-gate/<progetto>.log. Se GitHub chiude la connessione a metà,
# il deploy va avanti fino alla fine (SIGHUP e SIGPIPE ignorati).
set -euo pipefail
umask 077
APP="${1:-}"
LIB=/usr/local/lib/deploy-gate
CONF_DIR=/etc/deploy-gate
STATE=/var/lib/deploy-gate
fail() { echo "cancello: $*" >&2; exit 1; }
[[ "$APP" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || fail "progetto non valido"
CONF="$CONF_DIR/$APP.conf"
[ -f "$CONF" ] || fail "nessuna configurazione per «$APP» in $CONF_DIR"
USR="cg-$APP"
id "$USR" >/dev/null 2>&1 || fail "manca l'utente $USR: esegui di nuovo vm/installa.sh"
conf() { sed -n "s/^$1=//p" "$2" | tail -n 1; }
HOST="$(conf HOST "$CONF")"; UPSTREAM="$(conf UPSTREAM "$CONF")"; PREFIX="$(conf PREFIX "$CONF")"; DELAY="$(conf STREAM_CLOSE_DELAY "$CONF")"
[[ "$HOST" =~ ^[a-z0-9][a-z0-9.-]{1,200}$ ]] || fail "HOST non valido in $CONF"
[[ "$PREFIX" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || fail "PREFIX non valido in $CONF"
[[ "$UPSTREAM" =~ ^$PREFIX(-[a-z0-9-]+)?:[0-9]{2,5}$ ]] || fail "UPSTREAM non valido in $CONF"
[ -z "$DELAY" ] || [[ "$DELAY" =~ ^[0-9]{1,3}[sm]$ ]] || fail "STREAM_CLOSE_DELAY non valido in $CONF"
ALTRI="$(for f in "$CONF_DIR"/*.conf; do conf PREFIX "$f"; done | paste -sd, -)"

trap '' HUP PIPE
install -d -m 700 /var/log/deploy-gate "$STATE"
exec 3>&1
exec > >(tee -p -a "/var/log/deploy-gate/$APP.log" >&3) 2>&1
echo "=== $(date -u '+%Y-%m-%d %H:%M:%S') UTC: deploy di $APP"

# un deploy alla volta su tutta la VM (Caddy è in comune)
mkdir -p /run/lock
exec 9>/run/lock/deploy-gate.lock
flock -w 900 9 || fail "un altro deploy non finisce da 15 minuti"

DIR="/opt/apps/$APP"; OLD="/opt/apps/.vecchio-$APP"; LAST="$STATE/$APP.json"
install -d -m 755 /opt/apps
# una cartella vecchia rimasta da un deploy interrotto è l'unica copia se manca quella del progetto
if [ ! -d "$DIR" ] && [ -d "$OLD" ]; then mv "$OLD" "$DIR"; fi
STAGE="$(mktemp -d "/opt/apps/.nuovo-$APP.XXXXXX")"
WORK="$(mktemp -d /run/deploy-gate.XXXXXX)"
SITE_BAK=""
pulisci() { rm -rf "$STAGE" "$WORK"; [ -z "$SITE_BAK" ] || rm -f "$SITE_BAK"; }
trap pulisci EXIT

python3 "$LIB/cancello.py" estrai "$STAGE" || fail "pacchetto rifiutato"
[ -f "$STAGE/deploy/compose.yml" ] || fail "nel pacchetto manca deploy/compose.yml"

rm -rf "$OLD"
had_old=0
if [ -d "$DIR" ]; then mv "$DIR" "$OLD"; had_old=1; fi
mv "$STAGE" "$DIR"
# solo la cartella principale è chiusa agli altri utenti (750): i file dentro tengono il loro modo, così le immagini
# che girano con un utente non root (node, postgres…) li leggono dopo il COPY
chgrp -R "$USR" "$DIR"; chmod -R g+rX "$DIR"; chmod 750 "$DIR"
torna_indietro() {
  rm -rf "$DIR"
  if [ "$had_old" = 1 ]; then mv "$OLD" "$DIR"; fi
}

bash "$LIB/bootstrap.sh" || { torna_indietro; fail "preparazione della VM non riuscita: rimessa la versione di prima"; }

cd "$DIR"
ARGS=(-p "$APP" -f deploy/compose.yml)
[ -f deploy/.env ] && ARGS+=(--env-file deploy/.env)
if ! runuser -u "$USR" -- env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/nonexistent DOCKER_CONFIG=/nonexistent \
     docker compose "${ARGS[@]}" config --format json > "$WORK/config.json"; then
  torna_indietro; fail "deploy/compose.yml non si legge (solo file del progetto): rimessa la versione di prima"
fi
if ! python3 "$LIB/cancello.py" prepara "$APP" "$PREFIX" "$DIR" "$WORK/config.json" "$ALTRI" "$WORK/avvio.json"; then
  torna_indietro; fail "deploy/compose.yml rifiutato: rimessa la versione di prima, container invariati"
fi

cd "$WORK"
if ! docker compose -p "$APP" -f "$WORK/avvio.json" up -d --build --remove-orphans; then
  torna_indietro
  if [ -f "$LAST" ]; then
    echo "cancello: avvio non riuscito, riavvio la versione di prima" >&2
    docker compose -p "$APP" -f "$LAST" up -d --remove-orphans || true
  fi
  fail "avvio non riuscito: rimessa la versione di prima"
fi
install -m 600 "$WORK/avvio.json" "$LAST"

# indirizzo HTTPS: dal file della VM, mai dal pacchetto; si tiene solo se Caddy lo accetta
SITE="/opt/caddy/sites/$APP.caddy"
if [ -n "$DELAY" ]; then
  printf '%s {\n\treverse_proxy %s {\n\t\tstream_close_delay %s\n\t}\n}\n' "$HOST" "$UPSTREAM" "$DELAY" > "$WORK/site.caddy"
else
  printf '%s {\n\treverse_proxy %s\n}\n' "$HOST" "$UPSTREAM" > "$WORK/site.caddy"
fi
if [ -f "$SITE" ]; then SITE_BAK="$(mktemp)"; cp "$SITE" "$SITE_BAK"; fi
install -m 644 "$WORK/site.caddy" "$SITE"
if ! docker exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  if [ -n "$SITE_BAK" ]; then install -m 644 "$SITE_BAK" "$SITE"; else rm -f "$SITE"; fi
  fail "configurazione di Caddy non valida: rimessa quella di prima (container nuovi già avviati)"
fi
docker exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
docker image prune -f >/dev/null
rm -rf "$OLD"
docker compose -p "$APP" -f "$LAST" ps
echo "cancello: $APP pubblicato su https://$HOST"
