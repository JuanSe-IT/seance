#!/usr/bin/env bash
# Builds the image, runs it with the same hardening as the host unit, and checks:
# health route, origin secret, fail-closed startup, reset disabled, create then search.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=registro-civil:smoke
NAME=registro-civil-smoke
PORT=${PORT:-3999}
DOCKER=${DOCKER:-docker}
SECRET=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')   # 48 hex characters
HDR="x-seance-origin: $SECRET"

cleanup() { $DOCKER rm -f "$NAME" "$NAME-bad" >/dev/null 2>&1 || true; }
trap cleanup EXIT
fail() { echo "FAIL $1"; exit 1; }

$DOCKER build -t "$IMAGE" .
cleanup

# Startup must fail closed: the secret is required and missing.
if $DOCKER run --rm --name "$NAME-bad" -e SEANCE_REQUIRE_ORIGIN_SECRET=1 "$IMAGE" >/dev/null 2>&1; then
  fail "fail-closed startup (app started without a secret)"
fi
echo "PASS fail-closed startup"

$DOCKER run -d --name "$NAME" -p "$PORT:3000" \
  --init --read-only --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m \
  -e SEANCE_ORIGIN_SECRET="$SECRET" -e SEANCE_REQUIRE_ORIGIN_SECRET=1 \
  -e SEANCE_TRUST_PROXY=1 -e SEANCE_RATE_LIMIT=1 \
  "$IMAGE" >/dev/null

for _ in $(seq 1 30); do
  curl -fs "http://localhost:$PORT/healthz" >/dev/null && break
  sleep 1
done
[ "$(curl -s "http://localhost:$PORT/healthz")" = ok ] && echo "PASS healthz" || fail "healthz"

code=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/")
[ "$code" = 403 ] && echo "PASS no origin header gets 403" || fail "no origin header got $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "x-seance-origin: wrong" "http://localhost:$PORT/")
[ "$code" = 403 ] && echo "PASS wrong origin header gets 403" || fail "wrong origin header got $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "$HDR" "http://localhost:$PORT/")
[ "$code" = 200 ] && echo "PASS home with origin header" || fail "home with header got $code"

$DOCKER logs "$NAME" 2>&1 | grep -q "Reset endpoint: DISABLED" && echo "PASS reset disabled" || fail "reset not disabled"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "$HDR" -X POST "http://localhost:$PORT/__reset")
[ "$code" = 404 ] && echo "PASS reset returns 404" || fail "reset returned $code"

DOC="SMOKE-$RANDOM"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "$HDR" -X POST "http://localhost:$PORT/records/create" \
  --data-urlencode "documentNumber=$DOC" --data-urlencode "fullName=Prueba Humo" \
  --data-urlencode "birthDate=01/01/1990" --data-urlencode "birthplace=01" \
  --data-urlencode "status=ACTIVE")
[ "$code" = 302 ] || fail "create returned $code"
result=$(curl -sL -H "$HDR" -X POST "http://localhost:$PORT/records/search" --data-urlencode "documentNumber=$DOC")
if grep -q "$DOC" <<<"$result"; then echo "PASS create+search"; else fail "create+search"; fi

# The image health check runs without the origin header: it must still report healthy.
for _ in $(seq 1 24); do
  st=$($DOCKER inspect -f '{{.State.Health.Status}}' "$NAME")
  [ "$st" = healthy ] && break
  sleep 5
done
[ "$st" = healthy ] && echo "PASS container healthy" || fail "container health is $st"

$DOCKER image ls "$IMAGE" --format 'image size: {{.Size}}'
$DOCKER stats --no-stream --format 'memory: {{.MemUsage}}' "$NAME"
