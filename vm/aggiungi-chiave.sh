#!/usr/bin/env bash
# Autorizza una chiave di deploy SOLO per un progetto (installato come /usr/local/sbin/deploy-gate-add-key).
# Uso, da PowerShell sul PC:
#   Get-Content "$HOME\.ssh\freeway_deploy.pub" | ssh oracle "sudo deploy-gate-add-key freeway"
# Scrive in ~ubuntu/.ssh/authorized_keys la chiave con davanti
#   restrict,command="/usr/local/sbin/deploy-gate freeway"
# (niente shell, terminale, inoltri: solo «check» e «deploy» di quel progetto). Se la chiave c'è già, anche senza
# limiti, la riga viene sostituita.
# AUTHORIZED_KEYS, GATE_CONF_DIR e GATE_ADMIN_KEYS cambiano file e cartelle (solo per i test).
set -euo pipefail
APP="${1:-}"
AK="${AUTHORIZED_KEYS:-/home/ubuntu/.ssh/authorized_keys}"
CONF_DIR="${GATE_CONF_DIR:-/etc/deploy-gate}"
GATE=/usr/local/sbin/deploy-gate
fail() { echo "deploy-gate-add-key: $*" >&2; exit 1; }
[[ "$APP" =~ ^[a-z][a-z0-9-]{1,30}$ ]] || fail "uso: deploy-gate-add-key <progetto> < chiave.pub"
[ -f "$CONF_DIR/$APP.conf" ] || fail "progetto sconosciuto: manca $CONF_DIR/$APP.conf"
[ -f "$AK" ] || fail "manca $AK"

# una sola chiave pubblica: tipo, base64, commento facoltativo (BOM e \r di PowerShell tolti)
line="$(head -c 16384 | tr -d '\r' | sed '1s/^\xEF\xBB\xBF//' | { grep -v '^[[:space:]]*$' || true; } | head -n 2)"
[ "$(printf '%s\n' "$line" | wc -l)" = 1 ] || fail "serve una sola riga con la chiave pubblica (.pub)"
read -r type blob comment <<<"$line" || true
[[ "$type" =~ ^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com)$ ]] || fail "non è una chiave pubblica SSH"
[[ "$blob" =~ ^[A-Za-z0-9+/]{40,}={0,3}$ ]] || fail "chiave pubblica non valida"
comment="$(printf '%s' "${comment:-$APP-deploy}" | tr -cd 'A-Za-z0-9._@-' | head -c 64)"
new="restrict,command=\"$GATE $APP\" $type $blob ${comment:-$APP-deploy}"

# Chiavi di amministrazione (quella di Lorenzo, «ssh oracle»): elenco in $ADMIN, creato la prima volta con le
# chiavi senza limiti presenti, tranne quella da legare. Una chiave dell'elenco non si lega mai a un progetto, e
# almeno una deve restare senza limiti: niente rischio di restare fuori dalla VM.
ADMIN="${GATE_ADMIN_KEYS:-$CONF_DIR/admin-keys}"
liberi() { awk '/^(ssh-|ecdsa-|sk-)/ {print $2}' "$AK"; }
if [ ! -s "$ADMIN" ]; then
  liberi | { grep -vxF "$blob" || true; } > "$ADMIN.tmp"
  if [ ! -s "$ADMIN.tmp" ]; then
    rm -f "$ADMIN.tmp"
    fail "in $AK non c'è un'altra chiave senza limiti (la tua): legando questa resteresti fuori dalla VM"
  fi
  chmod 644 "$ADMIN.tmp"; mv "$ADMIN.tmp" "$ADMIN"
  echo "deploy-gate-add-key: chiavi di amministrazione registrate in $ADMIN: $(wc -l < "$ADMIN")"
fi
grep -qxF "$blob" "$ADMIN" && fail "questa è una chiave di amministrazione (la tua): non si lega a un progetto"
[ -n "$({ liberi || true; } | { grep -vxF "$blob" || true; } | { grep -xFf "$ADMIN" || true; })" ] \
  || fail "nessuna chiave di amministrazione resterebbe senza limiti in $AK: rimetti la tua prima"

cp -p "$AK" "$AK.bak-$(date +%Y%m%d-%H%M%S)"
tmp="$(mktemp "$AK.XXXXXX")"
grep -vF " $blob" "$AK" > "$tmp" || true
printf '%s\n' "$new" >> "$tmp"
chmod 600 "$tmp"
chown --reference="$AK" "$tmp" 2>/dev/null || true
mv "$tmp" "$AK"
echo "deploy-gate-add-key: chiave «$comment» autorizzata solo per $APP"
