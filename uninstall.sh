#!/usr/bin/env bash
# Removes only inkwatch's entries (including old "agent-watch" ones).
#   ./uninstall.sh                     from ~/.claude/settings.json
#   ./uninstall.sh --project <folder>  from <folder>/.claude/settings.local.json
# The log and the hook in ~/.inkwatch stay; delete the folder if you want (rm -rf ~/.inkwatch).
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LANG_SEL="${INKWATCH_LANG:-${AGENT_WATCH_LANG:-${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}}}"
say() { if [[ "$LANG_SEL" == pt* ]]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi; }
TARGET="$HOME/.claude/settings.json"

while [ $# -gt 0 ]; do
  case "$1" in
    --project)
      [ $# -ge 2 ] || { say "missing folder after --project" "faltou a pasta depois de --project" >&2; exit 2; }
      TARGET="$(cd "$2" && pwd)/.claude/settings.local.json"; shift 2 ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) say "unknown option: $1" "opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

if [ ! -f "$TARGET" ]; then say "Nothing to do: $TARGET does not exist." "Nada a fazer: $TARGET não existe."; exit 0; fi
node "$DIR/lib/settings.mjs" remove "$TARGET"
