#!/usr/bin/env bash
# Cancello delle chiavi di deploy della VM Oracle (installato come /usr/local/sbin/deploy-gate).
# Ogni chiave di deploy in ~/.ssh/authorized_keys ha davanti
#   restrict,command="/usr/local/sbin/deploy-gate <progetto>"
# quindi, qualunque comando chieda GitHub, sshd esegue solo questo script con il nome del suo progetto:
# la chiave di FreeWay può pubblicare solo FreeWay, mai toccare BoatRadar o la VM.
# Comandi (SSH_ORIGINAL_COMMAND): «check» risponde «cancello: <progetto>»; «deploy» riceve il pacchetto
# (tar.gz) su stdin e lo pubblica con /usr/local/lib/deploy-gate/deploy.sh. Tutto il resto è rifiutato.
set -euo pipefail
APP="${1:-}"
if ! [[ "$APP" =~ ^[a-z][a-z0-9-]{1,30}$ ]]; then
  echo "cancello: progetto non valido" >&2; exit 2
fi
case "${SSH_ORIGINAL_COMMAND:-}" in
  check)  echo "cancello: $APP" ;;
  deploy) exec sudo -n /usr/local/lib/deploy-gate/deploy.sh "$APP" ;;
  *)      echo "cancello: questa chiave può solo pubblicare «$APP» (comandi: check, deploy)" >&2; exit 2 ;;
esac
