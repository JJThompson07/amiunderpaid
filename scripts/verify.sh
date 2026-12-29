#!/usr/bin/env bash
# pnpm test:verify: every check a branch must pass before it is pushed (AGENTS.md §5), in one run.
#
#   lint ─► build (E2E=true) ─┐
#   unit + coverage ─► rules ─┴─► e2e against the build, on most cores
#
# Unit and rules tests run beside lint and the build, which leave cores free; e2e runs last, alone,
# because it uses the whole machine. Every process this script starts is stopped when it ends:
# passed, failed, Ctrl-C or killed. Playwright starts and stops the built server itself
# (playwright.config.ts, E2E_BUILT), and refuses to start if port 3000 is already taken.
set -uo pipefail
cd "$(dirname "$0")/.."

PORT=3000
LOGS=$(mktemp -d)
PIDS=()
RESULTS=()

# stop a process and everything under it, children first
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
trap 'echo; echo "verify: interrupted, stopping everything it started"; exit 130' INT TERM

now() { date +%s; }

# run a step in the background (so a signal can stop it) and wait for it; prints its time
run() {
  local name=$1 start rc pid
  shift
  start=$(now)
  echo "▶ $name"
  "$@" &
  pid=$!
  PIDS+=("$pid")
  wait "$pid"
  rc=$?
  RESULTS+=("$name: $(($(now) - start))s, exit $rc")
  echo "■ $name: $(($(now) - start))s, exit $rc"
  return "$rc"
}

summary() {
  echo
  echo "verify: steps"
  printf '  %s\n' "${RESULTS[@]+"${RESULTS[@]}"}"
  echo "  total: $(($(now) - TOTAL_START))s"
}

port_in_use() { lsof -nP -iTCP:"$PORT" -sTCP:LISTEN > /dev/null 2>&1; }

TOTAL_START=$(now)

if port_in_use; then
  echo "verify: port $PORT is already in use (a dev server, or a run that didn't stop)."
  echo "        e2e starts its own built server there. Stop the other one first:"
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN
  exit 1
fi

# unit tests, then the Firestore rules tests, beside lint and the build; their output is printed
# once they finish so it doesn't interleave with lint's
(
  run "unit + coverage" pnpm test:coverage && run "firestore rules" pnpm test:rules
  status=$?
  printf '%s\n' "${RESULTS[@]+"${RESULTS[@]}"}" > "$LOGS/side-results"
  exit "$status"
) > "$LOGS/side.log" 2>&1 &
SIDE=$!
PIDS+=("$SIDE")

main_ok=true
run "lint" pnpm lint || main_ok=false
if $main_ok; then
  # the build's own output is long: it goes to a log, shown only if the build fails, while the
  # step's start and end lines still print
  run "build for e2e" bash -c 'E2E=true pnpm build > "$1" 2>&1' _ "$LOGS/build.log" || {
    main_ok=false
    tail -50 "$LOGS/build.log"
  }
fi

wait "$SIDE"
side_rc=$?
echo
echo "── unit + rules output ──"
cat "$LOGS/side.log"
[ -f "$LOGS/side-results" ] && while IFS= read -r line; do RESULTS+=("$line"); done < "$LOGS/side-results"

if ! $main_ok || [ "$side_rc" -ne 0 ]; then
  summary
  echo "verify: FAILED before e2e"
  exit 1
fi

run "e2e" env E2E_BUILT=true pnpm test:e2e
e2e_rc=$?

summary
if port_in_use; then
  echo "verify: port $PORT is still in use after e2e, something didn't stop:"
  lsof -nP -iTCP:"$PORT" -sTCP:LISTEN
  exit 1
fi
if [ "$e2e_rc" -ne 0 ]; then
  echo "verify: FAILED in e2e"
  exit "$e2e_rc"
fi
echo "verify: passed"
