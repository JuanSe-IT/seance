#!/bin/bash
# Restarts seance.service after 3 consecutive failed HTTP checks.
# Catches a process that is alive but not answering, which Restart=always does not.
set -uo pipefail

readonly STATE_FILE=/run/seance-watchdog.failures
readonly LOCK_FILE=/run/seance-deploy.lock
readonly APP_ENV=/etc/seance/app.env
readonly MAX_FAILURES=3

# A deploy restarts the app on purpose and runs its own health check.
[[ -e "$LOCK_FILE" ]] && exit 0
# Nothing to watch before the first release is deployed.
docker image inspect seance:current > /dev/null 2>&1 || exit 0

failures=0
if [[ -f "$STATE_FILE" ]]; then
  failures=$(cat "$STATE_FILE")
fi

secret=$(sed -n 's/^SEANCE_ORIGIN_SECRET=//p' "$APP_ENV" 2> /dev/null)
if curl -fsS --max-time 10 -o /dev/null -H "X-Seance-Origin: $secret" http://127.0.0.1/; then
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
