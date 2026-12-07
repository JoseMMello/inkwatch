#!/usr/bin/env bash
# Installs the inkwatch hook (a small note-taker that writes down each thing the agent does).
#   ./install.sh                     user scope: ~/.claude/settings.json (every project)
#   ./install.sh --project <folder>  one repo only: <folder>/.claude/settings.local.json
# The hook itself is copied to the data folder: $INKWATCH_HOME, else ~/.inkwatch
# (or an existing ~/.agent-watch from before the rename).
# Messages are in English; in Portuguese when LANG starts with "pt" (or INKWATCH_LANG=pt-BR).
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LANG_SEL="${INKWATCH_LANG:-${AGENT_WATCH_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}}"
say() { if [[ "$LANG_SEL" == pt* ]]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi; }
die() { say "$1" "$2" >&2; exit "${3:-2}"; }

if [ -n "${INKWATCH_HOME:-${AGENT_WATCH_HOME:-}}" ]; then HOME_DIR="${INKWATCH_HOME:-$AGENT_WATCH_HOME}"
elif [ ! -d "$HOME/.inkwatch" ] && [ -d "$HOME/.agent-watch" ]; then HOME_DIR="$HOME/.agent-watch"
else HOME_DIR="$HOME/.inkwatch"; fi
TARGET="$HOME/.claude/settings.json"

while [ $# -gt 0 ]; do
  case "$1" in
    --project)
      [ $# -ge 2 ] || die "missing folder after --project" "faltou a pasta depois de --project"
      [ -d "$2" ] || die "folder does not exist: $2" "pasta não existe: $2"
      TARGET="$(cd "$2" && pwd)/.claude/settings.local.json"; shift 2 ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) die "unknown option: $1" "opção desconhecida: $1" ;;
  esac
done

NODE="$(command -v node || true)"
[ -n "$NODE" ] || die "Node not found in PATH (Node 18+ is required)." "Node não encontrado no PATH (precisa do Node 18+)." 1
MAJOR="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$MAJOR" -ge 18 ] || die "Node $MAJOR is too old; 18+ is required." "Node $MAJOR é antigo demais; precisa do 18+." 1

mkdir -p "$HOME_DIR"
chmod 700 "$HOME_DIR"
cp "$DIR/hook.mjs" "$HOME_DIR/hook.mjs"
say "Hook copied to $HOME_DIR/hook.mjs" "Hook copiado para $HOME_DIR/hook.mjs"

# Absolute node path: VS Code does not always inherit the terminal PATH (nvm etc.).
# If you switch Node versions, run install again (it only updates the command).
CMD="\"$NODE\" \"$HOME_DIR/hook.mjs\" # inkwatch"
"$NODE" "$DIR/lib/settings.mjs" add "$TARGET" "$CMD"

PORT="${INKWATCH_PORT:-${AGENT_WATCH_PORT:-4777}}"
echo
say "Done. NEW Claude Code sessions will record events in $HOME_DIR/events.jsonl" \
    "Pronto. Sessões NOVAS do Claude Code já vão registrar eventos em $HOME_DIR/events.jsonl"
say "To watch: node \"$DIR/server.mjs\" and open http://127.0.0.1:$PORT" \
    "Para ver: node \"$DIR/server.mjs\" e abra http://127.0.0.1:$PORT"
