#!/usr/bin/env bash
set -eu

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if command -v python3 >/dev/null 2>&1; then
  PYTHON=python3
elif command -v python >/dev/null 2>&1; then
  PYTHON=python
else
  printf '%s\n' "Python is required to start the app." >&2
  exit 1
fi

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-8080}"
printf 'Starting PetroChem ERP at http://%s:%s/\n' "$HOST" "$PORT"
exec "$PYTHON" -m http.server "$PORT" --bind "$HOST"
