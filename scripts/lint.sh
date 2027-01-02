#!/usr/bin/env bash
# pnpm lint: every static check, side by side. Typecheck and ESLint share a lane, in that order:
# `nuxt typecheck` regenerates .nuxt/, which eslint.config.mjs loads. The others only read the code.
# Each lane's output is printed whole when it finishes, in this order, so they don't interleave.
# Exit 1 if any fails. The spellcheck is not here: it runs before going live (`pnpm spellcheck`,
# AGENTS.md §5), not on every branch.
set -uo pipefail
cd "$(dirname "$0")/.."

CHECKS=(
  "typecheck, then eslint|pnpm typecheck && eslint --max-warnings 0"
  "prettier|prettier . --check"
  "structure|tsx scripts/structure-lint.ts"
  "standards|tsx scripts/check-standards.ts"
)

LOGS=$(mktemp -d)
PIDS=()

stop_tree() {
  local pid=$1 child
  for child in $(pgrep -P "$pid" 2>/dev/null); do stop_tree "$child"; done
  kill -TERM "$pid" 2>/dev/null || true
}
cleanup() {
  local pid
  for pid in "${PIDS[@]+"${PIDS[@]}"}"; do stop_tree "$pid"; done
  rm -rf "$LOGS"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

start=$(date +%s)
for i in "${!CHECKS[@]}"; do
  cmd=${CHECKS[$i]#*|}
  # pnpm exec finds the local binaries, as a package.json script would
  (
    t=$(date +%s)
    PATH="$PWD/node_modules/.bin:$PATH" bash -c "$cmd" > "$LOGS/$i.log" 2>&1
    rc=$?
    echo "$rc $(($(date +%s) - t))" > "$LOGS/$i.rc"
  ) &
  PIDS+=("$!")
done

failed=0
for i in "${!CHECKS[@]}"; do
  wait "${PIDS[$i]}"
  name=${CHECKS[$i]%%|*}
  read -r rc secs < "$LOGS/$i.rc"
  echo "── $name: ${secs}s, exit $rc ──"
  cat "$LOGS/$i.log"
  [ "$rc" -ne 0 ] && failed=1
done

echo "lint: $(($(date +%s) - start))s, $([ "$failed" -eq 0 ] && echo passed || echo FAILED)"
exit "$failed"
