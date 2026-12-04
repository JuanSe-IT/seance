#!/usr/bin/env bash
# Builds the image, runs it with the same hardening as the host unit, and checks:
# health route, origin secret, fail-closed startup, reset disabled, create then search.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE=seance:smoke
NAME=seance-smoke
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

$DOCKER run -d --name "$NAME" -p "$PORT:8080" --shm-size 256m \
  --init --read-only --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /tmp:rw,nosuid,nodev,size=128m \
  -e SEANCE_ORIGIN_SECRET="$SECRET" -e SEANCE_REQUIRE_ORIGIN_SECRET=1 \
  -e SEANCE_TRUST_PROXY=1 -e SEANCE_RATE_LIMIT=1 -e SEANCE_CHROMIUM_SANDBOX=0 \
  "$IMAGE" >/dev/null

for _ in $(seq 1 60); do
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

# MCP over the public port: same origin secret, then a real tool call through Chromium.
MCP="http://localhost:$PORT/mcp"
JH=(-H "content-type: application/json" -H "accept: application/json, text/event-stream")
code=$(curl -s -o /dev/null -w '%{http_code}' "${JH[@]}" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$MCP")
[ "$code" = 403 ] && echo "PASS /mcp without origin header gets 403" || fail "/mcp without header got $code"
tools=$(curl -s -H "$HDR" "${JH[@]}" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$MCP")
for t in create_record search_records change_record_status; do grep -q "$t" <<<"$tools" || fail "tools/list lacks $t"; done
echo "PASS /mcp tools/list has 3 tools"
res=$(curl -s -H "$HDR" "${JH[@]}" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_records","arguments":{"nameSubstring":"Mar"}}}' "$MCP")
if grep -q DOC001 <<<"$res" && grep -q DOC004 <<<"$res"; then echo "PASS /mcp search_records through Chromium"; else fail "/mcp search: $res"; fi

# The image health check runs without the origin header: it must still report healthy.
for _ in $(seq 1 24); do
  st=$($DOCKER inspect -f '{{.State.Health.Status}}' "$NAME")
  [ "$st" = healthy ] && break
  sleep 5
done
[ "$st" = healthy ] && echo "PASS container healthy" || fail "container health is $st"

$DOCKER image ls "$IMAGE" --format 'image size: {{.Size}}'
$DOCKER stats --no-stream --format 'memory: {{.MemUsage}}' "$NAME"
