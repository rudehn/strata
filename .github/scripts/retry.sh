#!/usr/bin/env bash
# Runs a command until it succeeds, a few times at most, each try with a time limit:
#   retry.sh TRIES SECONDS COMMAND...
# A try that runs out of time is killed with every process it started, those run through sudo too.
set -u

tries=$1
limit=$2
shift 2

as_root() { sudo -n "$@" 2>/dev/null; }

# A process and all that came from it, each stopped before its children are listed, so that it starts no more. All are
# found before any is killed, as the children of a dead process are no longer known as its own.
tree() {
  kill -STOP "$1" 2>/dev/null || as_root kill -STOP "$1"
  echo "$1"
  local child
  for child in $(pgrep -P "$1"); do tree "$child"; done
}

kill_tree() {
  local pids
  pids=$(tree "$1")
  # shellcheck disable=SC2086 # One argument for each process.
  as_root kill -KILL $pids || kill -KILL $pids 2>/dev/null
}

for ((try = 1; try <= tries; try++)); do
  "$@" &
  pid=$!
  deadline=$((SECONDS + limit))
  while kill -0 "$pid" 2>/dev/null && ((SECONDS < deadline)); do sleep 1; done
  if kill -0 "$pid" 2>/dev/null; then
    kill_tree "$pid"
    wait "$pid" 2>/dev/null
    echo "::warning::Try $try of $tries took over $limit seconds and was stopped: $*"
  elif wait "$pid"; then
    exit 0
  else
    echo "::warning::Try $try of $tries failed: $*"
  fi
done

echo "::error::All $tries tries failed: $*"
exit 1
