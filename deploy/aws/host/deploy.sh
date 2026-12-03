#!/bin/bash
# Builds and starts one release of the Seance image, with automatic rollback.
# Usage: deploy.sh <release-dir> <log-group> <region>
# <release-dir> is an extracted, integrity-checked source bundle (see deploy/aws/scripts/deploy.ts).
set -euo pipefail

RELEASE_DIR=${1:?release directory required}
LOG_GROUP=${2:?log group required}
REGION=${3:?region required}
HEALTH_TIMEOUT_S=90
KEEP_RELEASES=3

image_exists() { docker image inspect "$1" > /dev/null 2>&1; }

healthy() {
  local give_up_at=$((SECONDS + HEALTH_TIMEOUT_S))
  while (( SECONDS < give_up_at )); do
    if curl -fsS --max-time 5 -o /dev/null http://127.0.0.1/; then
      return 0
    fi
    sleep 3
  done
  return 1
}

bash "$RELEASE_DIR/deploy/aws/host/install.sh" "$LOG_GROUP" "$REGION"

echo "== build candidate image"
# A failed build stops here and leaves the running image untouched.
docker build --pull -t seance:candidate "$RELEASE_DIR"

if image_exists seance:current; then
  docker tag seance:current seance:previous
fi
docker tag seance:candidate seance:current
docker rmi seance:candidate > /dev/null

echo "== restart app"
systemctl restart seance.service

if healthy; then
  echo "== release is healthy: $RELEASE_DIR"
else
  echo "== release failed its health check; rolling back" >&2
  if image_exists seance:previous; then
    docker tag seance:previous seance:current
    systemctl restart seance.service
    if healthy; then
      echo "== rollback is healthy" >&2
    else
      echo "== rollback is NOT healthy" >&2
    fi
  else
    echo "== no previous image to roll back to" >&2
  fi
  exit 1
fi

echo "== keep the last $KEEP_RELEASES releases"
releases_root=$(dirname "$RELEASE_DIR")
mapfile -t old < <(find "$releases_root" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' \
  | sort -rn | tail -n +$((KEEP_RELEASES + 1)) | cut -d' ' -f2-)
if (( ${#old[@]} > 0 )); then
  rm -rf -- "${old[@]}"
fi
docker image prune -f > /dev/null
