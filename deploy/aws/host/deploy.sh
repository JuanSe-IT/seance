#!/bin/bash
# Builds and starts one release of the Seance image, with automatic rollback.
# Usage: deploy.sh <release-dir> <log-group> <region> <origin-secret-parameter>
# <release-dir> is an extracted, integrity-checked source bundle directly under
# /opt/seance/releases (see deploy/aws/scripts/deploy.ts).
set -euo pipefail

readonly RELEASES_ROOT=/opt/seance/releases
readonly APP_ENV=/etc/seance/app.env
readonly LOCK_FILE=/run/seance-deploy.lock
readonly HEALTH_TIMEOUT_S=90
readonly KEEP_RELEASES=3

RELEASE_DIR=${1:?release directory required}
LOG_GROUP=${2:?log group required}
REGION=${3:?region required}
SECRET_PARAMETER=${4:?origin secret parameter name required}

# Refuse anything that is not a direct child of the releases root, before any change.
RELEASE_DIR=$(realpath -e -- "$RELEASE_DIR")
if [[ $(dirname -- "$RELEASE_DIR") != "$RELEASES_ROOT" ]]; then
  echo "refusing: $RELEASE_DIR is not directly under $RELEASES_ROOT" >&2
  exit 2
fi

# The watchdog skips its checks while this lock exists.
touch "$LOCK_FILE"
trap 'rm -f "$LOCK_FILE"' EXIT

image_exists() { docker image inspect "$1" > /dev/null 2>&1; }

origin_secret() { sed -n 's/^SEANCE_ORIGIN_SECRET=//p' "$APP_ENV"; }

healthy() {
  local give_up_at=$((SECONDS + HEALTH_TIMEOUT_S)) secret
  secret=$(origin_secret)
  while (( SECONDS < give_up_at )); do
    if curl -fsS --max-time 5 -o /dev/null -H "X-Seance-Origin: $secret" http://127.0.0.1/; then
      return 0
    fi
    sleep 3
  done
  return 1
}

bash "$RELEASE_DIR/deploy/aws/host/install.sh" "$LOG_GROUP" "$REGION"

echo "== app environment (origin secret from SSM; never printed)"
secret=$(aws ssm get-parameter --region "$REGION" --name "$SECRET_PARAMETER" \
  --query Parameter.Value --output text)
(umask 077 && printf 'SEANCE_ORIGIN_SECRET=%s\n' "$secret" > "$APP_ENV.tmp")
mv -f "$APP_ENV.tmp" "$APP_ENV"
unset secret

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
mapfile -t old < <(find "$RELEASES_ROOT" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' \
  | sort -rn | tail -n +$((KEEP_RELEASES + 1)) | cut -d' ' -f2-)
for dir in "${old[@]}"; do
  # Defense in depth: only direct children of the releases root, never the current release.
  if [[ $(dirname -- "$dir") == "$RELEASES_ROOT" && "$dir" != "$RELEASE_DIR" ]]; then
    rm -rf -- "$dir"
  fi
done
docker image prune -f > /dev/null
