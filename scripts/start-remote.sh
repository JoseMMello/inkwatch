#!/usr/bin/env bash
# Starts inkwatch on this machine's Tailscale IP, to watch the dashboard from another of your devices.
#   scripts/start-remote.sh [origin-allowed-to-embed] [other server.mjs options...]
#   scripts/start-remote.sh                                  # no page may embed it (default)
#   scripts/start-remote.sh https://dashboard.example        # this origin may show it in an iframe
#   INKWATCH_FRAME_ANCESTORS=http://100.x.y.z:4040 INKWATCH_PORT=4777 scripts/start-remote.sh
# Listens ONLY on the Tailscale IP (never 0.0.0.0) and every request needs the key from <data folder>/access-key.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LANG_SEL="${INKWATCH_LANG:-${AGENT_WATCH_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}}"
say() { if [[ "$LANG_SEL" == pt* ]]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi; }
# No frame allowed unless you pass one.
FRAME="${INKWATCH_FRAME_ANCESTORS:-${AGENT_WATCH_FRAME_ANCESTORS:-}}"
if [ $# -gt 0 ] && [[ "$1" != --* ]]; then FRAME="$1"; shift; fi

find_tailscale() {
  for c in "$(command -v tailscale 2>/dev/null || true)" \
           /Applications/Tailscale.app/Contents/MacOS/Tailscale \
           /opt/homebrew/bin/tailscale /usr/local/bin/tailscale; do
    [ -n "$c" ] && [ -x "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}
TS="$(find_tailscale)" || { say "Could not find tailscale (not in PATH, not in /Applications/Tailscale.app)." "Não achei o tailscale (nem no PATH, nem em /Applications/Tailscale.app)." >&2; exit 1; }

NODE="${INKWATCH_NODE:-${AGENT_WATCH_NODE:-$(command -v node || true)}}"
[ -n "$NODE" ] || { say "Node not found in PATH (Node 18+ is required)." "Node não encontrado no PATH (precisa do Node 18+)." >&2; exit 1; }

# At login Tailscale may take a while: wait up to ~60 s for the IP.
IP=""
for _ in $(seq 1 30); do
  IP="$("$TS" ip -4 2>/dev/null | head -n1 || true)"
  [ -n "$IP" ] && break
  sleep 2
done
[ -n "$IP" ] || { say "Tailscale gave no IPv4 (is it connected? run: $TS status)." "O Tailscale não deu um IPv4 (está conectado? rode: $TS status)." >&2; exit 1; }

# The machine's full MagicDNS name, so the dashboard also opens by name.
NAME="$("$TS" status --json 2>/dev/null | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write((JSON.parse(s).Self.DNSName||"").replace(/\.$/,""))}catch{}})' || true)"

ARGS=(--host "$IP")
[ -n "$FRAME" ] && ARGS+=(--allow-frame "$FRAME")
[ -n "$NAME" ] && ARGS+=(--alias "$NAME")
exec "$NODE" "$DIR/server.mjs" "${ARGS[@]}" "$@"
