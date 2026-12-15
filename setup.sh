#!/usr/bin/env bash
# Kochbuch – Setup, Updates und GitHub-Actions-Deploy
#
#   ./setup.sh               Erstinstallation (Standard)
#   ./setup.sh update        Neueste Version holen und neu starten
#   ./setup.sh secrets       Deploy-Schlüssel erzeugen + GitHub-Secrets anlegen
#   ./setup.sh status        Zustand der Installation anzeigen
#   ./setup.sh logs          Container-Logs verfolgen
#   ./setup.sh help          Diese Hilfe
set -Eeuo pipefail

cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
APP_DIR="$(pwd)"
ENV_FILE=".env"
HOST_PORT="${HOST_PORT:-3100}"
DEPLOY_KEY="${HOME}/.ssh/kochbuch_deploy"

if [ -t 1 ]; then B=$'\e[1m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'; else B=""; G=""; Y=""; R=""; N=""; fi
info() { printf '%s\n' "${B}==>${N} $*"; }
ok()   { printf '%s\n' "${G}✔${N} $*"; }
warn() { printf '%s\n' "${Y}!${N} $*" >&2; }
die()  { printf '%s\n' "${R}✘ $*${N}" >&2; exit 1; }
trap 'die "Fehler in Zeile $LINENO (Befehl: $BASH_COMMAND)"' ERR

ask() { # ask "Frage" "Standard" -> Antwort
  local a=""
  if [ -t 0 ]; then read -r -p "$1 [$2]: " a || true; fi
  printf '%s' "${a:-$2}"
}
confirm() { # confirm "Frage" -> 0 bei ja
  local a=""
  [ -t 0 ] || return 1
  read -r -p "$1 [j/N]: " a || true
  [[ "${a,,}" =~ ^(j|ja|y|yes)$ ]]
}

need() { command -v "$1" >/dev/null 2>&1 || die "„$1“ fehlt. Bitte installieren."; }

dc() { docker compose "$@"; }

check_requirements() {
  need docker
  need git
  need curl
  docker compose version >/dev/null 2>&1 || die "„docker compose“ (Plugin v2) fehlt."
  docker info >/dev/null 2>&1 || die "Docker ist nicht erreichbar. Läuft der Dienst, und ist dein Benutzer in der Gruppe „docker“?"
}

env_get() { if [ -f "$ENV_FILE" ]; then sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1; fi; }
env_set() { # env_set KEY VALUE (ersetzt oder hängt an)
  local k="$1" v="$2" tmp
  touch "$ENV_FILE"
  if grep -q "^${k}=" "$ENV_FILE"; then
    tmp="$(mktemp)"
    K="$k" V="$v" awk 'BEGIN{FS=OFS="="} $1==ENVIRON["K"]{print ENVIRON["K"]"="ENVIRON["V"]; next} {print}' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
  else
    printf '%s=%s\n' "$k" "$v" >>"$ENV_FILE"
  fi
  chmod 600 "$ENV_FILE"
}

random_token() { head -c 96 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40; }

wait_healthy() {
  info "Warte auf den Start …"
  local i
  for i in $(seq 1 40); do
    if curl -fsS "http://127.0.0.1:${HOST_PORT}/api/status" >/dev/null 2>&1; then
      ok "Kochbuch antwortet auf 127.0.0.1:${HOST_PORT}"
      return 0
    fi
    sleep 2
  done
  warn "Keine Antwort nach 80 s. Logs ansehen mit: ./setup.sh logs"
  return 1
}

prepare_data_dir() {
  mkdir -p data
  if [ "$(stat -c %u data)" != "1000" ]; then
    chown 1000:1000 data 2>/dev/null || sudo chown 1000:1000 data \
      || die "Konnte data/ nicht auf 1000:1000 setzen. Bitte manuell: sudo chown 1000:1000 data"
  fi
}

print_nginx() {
  local host; host="$(env_get PUBLIC_HOST)"
  cat <<NGINX

${B}Plesk → ${host:-<Domain>} → Apache & nginx → „Zusätzliche nginx-Anweisungen“:${N}

location / {
    proxy_pass http://127.0.0.1:${HOST_PORT};
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$remote_addr;
    proxy_set_header X-Forwarded-Proto \$scheme;
}

NGINX
}

cmd_install() {
  check_requirements
  info "Kochbuch einrichten in ${APP_DIR}"

  if [ ! -f "$ENV_FILE" ]; then
    cp .env.example "$ENV_FILE"
    chmod 600 "$ENV_FILE"
  fi

  local host; host="$(ask 'Domain des Kochbuchs' "$(env_get PUBLIC_HOST)")"
  [ -n "$host" ] || die "Domain fehlt."
  env_set PUBLIC_HOST "$host"
  env_set TRUST_PROXY "true"
  env_set COOKIE_SECURE "true"

  if [ -z "$(env_get SETUP_TOKEN)" ]; then
    env_set SETUP_TOKEN "$(random_token)"
    ok "SETUP_TOKEN erzeugt"
  fi

  prepare_data_dir
  info "Baue und starte den Container …"
  dc up -d --build
  wait_healthy || true

  print_nginx
  cat <<DONE
${B}Nächste Schritte:${N}
  1. nginx-Anweisungen oben in Plesk eintragen und speichern.
  2. https://${host} öffnen und den Admin anlegen.
     Setup-Token: ${B}$(env_get SETUP_TOKEN)${N}
     (steht auch in ${APP_DIR}/.env)
  3. Optional: ./setup.sh secrets  – für automatisches Deployen per GitHub Actions.
DONE
}

cmd_update() {
  check_requirements
  [ -f "$ENV_FILE" ] || die "Keine .env gefunden. Erst „./setup.sh“ ausführen."
  info "Hole neue Version …"
  local before after
  before="$(git rev-parse --short HEAD)"
  git fetch --quiet origin
  git merge --ff-only '@{u}' || die "Lokale Änderungen verhindern das Update (git status prüfen)."
  after="$(git rev-parse --short HEAD)"
  if [ "$before" = "$after" ] && [ "${FORCE:-0}" != "1" ] && dc ps --status running --quiet | grep -q .; then
    ok "Bereits aktuell (${after}). Mit FORCE=1 ./setup.sh update trotzdem neu bauen."
    return 0
  fi
  ok "Version ${before} → ${after}"
  prepare_data_dir
  dc up -d --build
  wait_healthy
  docker image prune -f >/dev/null 2>&1 || true
  ok "Update fertig."
}

cmd_status() {
  check_requirements
  dc ps
  echo
  printf 'Version:  %s (%s)\n' "$(git rev-parse --short HEAD)" "$(git log -1 --format=%cd --date=short)"
  printf 'Domain:   %s\n' "$(env_get PUBLIC_HOST)"
  if curl -fsS "http://127.0.0.1:${HOST_PORT}/api/status" 2>/dev/null; then echo; ok "läuft"; else warn "keine Antwort auf Port ${HOST_PORT}"; fi
}

cmd_logs() { check_requirements; dc logs -f --tail=100; }

repo_slug() {
  local url; url="$(git remote get-url origin)"
  url="${url%.git}"; url="${url#git@github.com:}"; url="${url#https://github.com/}"
  printf '%s' "$url"
}

cmd_secrets() {
  need ssh-keygen
  need ssh-keyscan
  mkdir -p "${HOME}/.ssh"; chmod 700 "${HOME}/.ssh"

  local user ssh_host ssh_port slug
  user="$(id -un)"
  ssh_host="$(ask 'Öffentlicher Hostname oder IP dieses Servers (für SSH)' "$(hostname -f 2>/dev/null || hostname)")"
  ssh_port="$(ask 'SSH-Port' '22')"
  slug="$(repo_slug)"

  if [ ! -f "$DEPLOY_KEY" ]; then
    info "Erzeuge Deploy-Schlüssel (ed25519) …"
    ssh-keygen -q -t ed25519 -N '' -C "kochbuch-deploy@${slug}" -f "$DEPLOY_KEY"
  else
    ok "Deploy-Schlüssel existiert bereits: ${DEPLOY_KEY}"
  fi

  # Der Schlüssel darf serverseitig nur ein einziges Kommando ausführen: das Update.
  local pub line
  pub="$(cat "${DEPLOY_KEY}.pub")"
  line="restrict,command=\"cd '${APP_DIR}' && ./setup.sh update\" ${pub}"
  touch "${HOME}/.ssh/authorized_keys"; chmod 600 "${HOME}/.ssh/authorized_keys"
  if grep -qF "$pub" "${HOME}/.ssh/authorized_keys"; then
    ok "Schlüssel ist bereits in authorized_keys eingetragen"
  else
    printf '%s\n' "$line" >>"${HOME}/.ssh/authorized_keys"
    ok "Schlüssel in authorized_keys eingetragen (beschränkt auf „./setup.sh update“)"
  fi

  local known
  known="$(ssh-keyscan -T 10 -p "$ssh_port" -t ed25519 "$ssh_host" 2>/dev/null || true)"
  [ -n "$known" ] || warn "Konnte den Host-Schlüssel von ${ssh_host}:${ssh_port} nicht lesen. DEPLOY_KNOWN_HOSTS bitte manuell setzen."

  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    if confirm "Secrets jetzt per gh im Repo ${slug} anlegen?"; then
      gh secret set DEPLOY_HOST --repo "$slug" --body "$ssh_host"
      gh secret set DEPLOY_PORT --repo "$slug" --body "$ssh_port"
      gh secret set DEPLOY_USER --repo "$slug" --body "$user"
      gh secret set DEPLOY_SSH_KEY --repo "$slug" <"$DEPLOY_KEY"
      if [ -n "$known" ]; then gh secret set DEPLOY_KNOWN_HOSTS --repo "$slug" --body "$known"; fi
      ok "Secrets in ${slug} gesetzt. Deploy per Hand: GitHub → Actions → „Test und Deploy“ → Run workflow."
      return 0
    fi
  else
    warn "GitHub-CLI (gh) nicht vorhanden oder nicht angemeldet. Die Werte stehen unten zum Kopieren."
  fi

  cat <<OUT

${B}GitHub → ${slug} → Settings → Secrets and variables → Actions → New repository secret${N}

DEPLOY_HOST          ${ssh_host}
DEPLOY_PORT          ${ssh_port}
DEPLOY_USER          ${user}

DEPLOY_KNOWN_HOSTS (eine Zeile):
${known}

DEPLOY_SSH_KEY (kompletter Inhalt inkl. BEGIN/END-Zeilen):
$(cat "$DEPLOY_KEY")

${Y}Der private Schlüssel gehört nur in das GitHub-Secret. Danach hier löschen:${N}
  rm ${DEPLOY_KEY}
(der öffentliche Teil in authorized_keys bleibt)
OUT
}

cmd_help() { sed -n '2,9p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

case "${1:-install}" in
  install|setup) cmd_install ;;
  update|upgrade) cmd_update ;;
  secrets) cmd_secrets ;;
  status) cmd_status ;;
  logs) cmd_logs ;;
  help|-h|--help) cmd_help ;;
  *) cmd_help; exit 1 ;;
esac
