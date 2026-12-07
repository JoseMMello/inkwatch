#!/usr/bin/env bash
# OPTIONAL (macOS): start the remote inkwatch (scripts/start-remote.sh) automatically at every login.
#   scripts/launchagent.sh install [origin-allowed-to-embed]   install and start now
#   scripts/launchagent.sh uninstall                            stop and remove
#   scripts/launchagent.sh status | url | print
# Label com.inkwatch.server; logs in <data folder>/server.log and server.err.log.
# No page may embed the dashboard unless you pass an origin (or set INKWATCH_FRAME_ANCESTORS).
set -euo pipefail

LABEL="com.inkwatch.server"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LANG_SEL="${INKWATCH_LANG:-${AGENT_WATCH_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}}"
say() { if [[ "$LANG_SEL" == pt* ]]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi; }
if [ -n "${INKWATCH_HOME:-${AGENT_WATCH_HOME:-}}" ]; then HOME_DIR="${INKWATCH_HOME:-$AGENT_WATCH_HOME}"
elif [ ! -d "$HOME/.inkwatch" ] && [ -d "$HOME/.agent-watch" ]; then HOME_DIR="$HOME/.agent-watch"
else HOME_DIR="$HOME/.inkwatch"; fi
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"
FRAME="${2:-${INKWATCH_FRAME_ANCESTORS:-${AGENT_WATCH_FRAME_ANCESTORS:-}}}"
PORT="${INKWATCH_PORT:-${AGENT_WATCH_PORT:-4777}}"

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

plist() {
  local node; node="$(command -v node || true)"
  [ -n "$node" ] || { say "Node not found in PATH." "Node não encontrado no PATH." >&2; exit 1; }
  cat <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$(xml "$DIR/scripts/start-remote.sh")</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$(xml "$(dirname "$node")"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    <key>INKWATCH_NODE</key><string>$(xml "$node")</string>
    <key>INKWATCH_FRAME_ANCESTORS</key><string>$(xml "$FRAME")</string>
    <key>INKWATCH_PORT</key><string>$PORT</string>
    <key>INKWATCH_HOME</key><string>$(xml "$HOME_DIR")</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$(xml "$HOME_DIR/server.log")</string>
  <key>StandardErrorPath</key><string>$(xml "$HOME_DIR/server.err.log")</string>
</dict>
</plist>
PL
}

case "${1:-}" in
  install)
    mkdir -p "$HOME_DIR" "$(dirname "$PLIST")"; chmod 700 "$HOME_DIR"
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    plist > "$PLIST"
    plutil -lint "$PLIST" >/dev/null
    launchctl bootstrap "$DOMAIN" "$PLIST"
    say "Installed: $PLIST (starts at every login; port $PORT; iframe allowed for: ${FRAME:-nobody})" \
        "Instalado: $PLIST (sobe a cada login; porta $PORT; iframe liberado para: ${FRAME:-ninguém})"
    sleep 3
    "$0" url || say "Still starting; see $HOME_DIR/server.log and run: $0 url" "Ainda subindo; veja $HOME_DIR/server.log e rode: $0 url"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    say "Removed. (The key stays in $HOME_DIR/access-key; delete it to rotate.)" "Removido. (A chave continua em $HOME_DIR/access-key; apague para trocar.)"
    ;;
  status) launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E '^\s*(state|pid|last exit code)' || say "not installed" "não instalado" ;;
  url)
    # Build the ready URL: Tailscale IP + port + key (not read from the log, which may hold old keys).
    TS="$(command -v tailscale || true)"; [ -n "$TS" ] || TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
    IP="$("$TS" ip -4 2>/dev/null | head -n1 || true)"
    [ -n "$IP" ] && [ -s "$HOME_DIR/access-key" ] || { say "no Tailscale IP or no key yet (see $HOME_DIR/server.err.log)" "sem IP do Tailscale ou sem chave ainda (veja $HOME_DIR/server.err.log)" >&2; exit 1; }
    echo "http://$IP:$PORT/?k=$(tr -d '[:space:]' < "$HOME_DIR/access-key")"
    ;;
  print) plist ;;
  *) sed -n '2,7p' "$0"; exit 2 ;;
esac
