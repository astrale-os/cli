#!/bin/sh
# Runs this branch's Studio (Vite HMR) on the astrale domains, on port 4325, detached.
# ASTRALE_STUDIO_PUBLISH=off: the prototype never publishes.
cd "$(dirname "$0")/.." || exit 1
export PATH="$HOME/Library/Application Support/astrale-studio-v2/bin:$PATH"
export ASTRALE_STUDIO_PUBLISH=off
PORT="${PORT:-4325}"
PROJECT="${1:-$HOME/Documents/astrale/domains}"
LOG="$HOME/Library/Logs/astrale-studio/proto.log"
mkdir -p "$(dirname "$LOG")"
nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' \
  bun bin/astrale.ts studio --dev --port "$PORT" "$PROJECT" >"$LOG" 2>&1 </dev/null &
echo "http://localhost:$PORT  (log: $LOG)"
