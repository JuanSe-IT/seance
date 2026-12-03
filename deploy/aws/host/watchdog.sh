#!/bin/bash
# Restarts seance.service after 3 consecutive failed HTTP checks.
# Catches a process that is alive but not answering, which Restart=always does not.
set -uo pipefail

readonly STATE_FILE=/run/seance-watchdog.failures
readonly LOCK_FILE=/run/seance-deploy.lock
readonly LOCK_MAX_AGE_MIN=15
readonly MAX_FAILURES=3

# A deploy restarts the app on purpose and runs its own health check. A lock older
# than 15 minutes is stale (the deploy was killed) and is ignored.
if [[ -n $(find "$LOCK_FILE" -mmin -"$LOCK_MAX_AGE_MIN" 2> /dev/null) ]]; then
  exit 0
fi
# Nothing to watch before the first release is deployed.
docker image inspect seance:current > /dev/null 2>&1 || exit 0

failures=0
if [[ -f "$STATE_FILE" ]]; then
  failures=$(cat "$STATE_FILE")
fi

if curl -fsS --max-time 10 -o /dev/null http://127.0.0.1/healthz; then
  echo 0 > "$STATE_FILE"
  exit 0
fi

failures=$((failures + 1))
echo "$failures" > "$STATE_FILE"
echo "seance watchdog: health check failed ($failures/$MAX_FAILURES)"

if (( failures >= MAX_FAILURES )); then
  echo "seance watchdog: restarting seance.service"
  echo 0 > "$STATE_FILE"
  systemctl restart seance.service
fi
