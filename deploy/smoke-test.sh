#!/usr/bin/env bash
# Builds the image, starts it, creates a record, searches for it, then cleans up.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=registro-civil:smoke
NAME=registro-civil-smoke
PORT=${PORT:-3999}
DOCKER=${DOCKER:-docker}

cleanup() { $DOCKER rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

$DOCKER build -t "$IMAGE" .
cleanup
$DOCKER run -d --name "$NAME" -p "$PORT:3000" "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  curl -fs "http://localhost:$PORT/" >/dev/null && break
  sleep 1
done
curl -fs "http://localhost:$PORT/" >/dev/null && echo "PASS home"

$DOCKER logs "$NAME" 2>&1 | grep -q "Reset endpoint: DISABLED" && echo "PASS reset disabled"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://localhost:$PORT/__reset" || true)
echo "reset probe status: $code"

DOC="SMOKE-$RANDOM"
curl -s -o /dev/null -w 'create status: %{http_code}\n' -X POST "http://localhost:$PORT/records/create" \
  --data-urlencode "documentNumber=$DOC" --data-urlencode "fullName=Prueba Humo" \
  --data-urlencode "birthDate=01/01/1990" --data-urlencode "birthplace=01" \
  --data-urlencode "status=ACTIVE"
result=$(curl -sL -X POST "http://localhost:$PORT/records/search" --data-urlencode "documentNumber=$DOC")
if grep -q "$DOC" <<<"$result"; then echo "PASS create+search"; else echo "FAIL create+search"; exit 1; fi

$DOCKER image ls "$IMAGE" --format 'image size: {{.Size}}'
$DOCKER stats --no-stream --format 'memory: {{.MemUsage}}' "$NAME"
