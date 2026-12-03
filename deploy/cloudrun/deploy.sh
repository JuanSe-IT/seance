#!/usr/bin/env bash
# Backup deploy of Registro Civil 1999 to Google Cloud Run.
# Usage: PROJECT_ID=<project> ./deploy.sh [plan|deploy|verify|rollback|teardown]
# plan and verify change nothing. deploy, rollback and teardown need CONFIRM_CLOUDRUN=yes.
set -euo pipefail

CMD=${1:-plan}
PROJECT_ID=${PROJECT_ID:?Set PROJECT_ID to your Google Cloud project}
REGION=${REGION:-us-central1}
SERVICE=${SERVICE:-registro-civil}
REPO=${REPO:-registro-civil}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
TAG=${TAG:-$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo manual)}
IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/$REPO/$SERVICE:$TAG"
APIS="run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com"

# Build the deploy command once so plan and deploy always agree.
DEPLOY_ARGS=(run deploy "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --image "$IMAGE"
  --port 3000 --memory 2Gi --cpu 1 --max-instances 1 --min-instances 1 --concurrency 80
  --timeout 60s --no-cpu-throttling --execution-environment gen2)
if [ "${ALLOW_PUBLIC:-no}" = yes ]; then
  DEPLOY_ARGS+=(--allow-unauthenticated)
else
  DEPLOY_ARGS+=(--no-allow-unauthenticated)
fi

show() { printf '  gcloud'; printf ' %q' "$@"; printf '\n'; }

summary() {
  cat <<TXT
Registro Civil 1999 on Cloud Run
  project : $PROJECT_ID
  region  : $REGION
  service : $SERVICE
  repo    : $REPO
  image   : $IMAGE
  public  : ${ALLOW_PUBLIC:-no} (set ALLOW_PUBLIC=yes only with the operator's explicit approval)
  scale   : exactly 1 instance (the in-memory store resets on every new instance)
  note    : SEANCE_ENABLE_RESET is never set; no secrets are used
TXT
}

steps() {
  echo "Steps:"
  show services enable $APIS --project "$PROJECT_ID"
  show artifacts repositories create "$REPO" --repository-format docker --location "$REGION" --project "$PROJECT_ID"
  show builds submit "$ROOT" --tag "$IMAGE" --project "$PROJECT_ID"
  show "${DEPLOY_ARGS[@]}"
}

need_confirm() {
  summary
  if [ "${CONFIRM_CLOUDRUN:-}" != yes ]; then
    echo "Refusing to $1: set CONFIRM_CLOUDRUN=yes after reading the summary above." >&2
    exit 1
  fi
}

service_url() {
  gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --format 'value(status.url)'
}

# Public services only: verify uses plain curl without credentials.
verify() {
  local url code doc result
  url=$(service_url)
  [ -n "$url" ] || { echo "No service URL found." >&2; exit 1; }
  curl -fsS -o /dev/null "$url/" && echo "PASS home"
  doc="CHECK-$RANDOM"
  curl -s -o /dev/null -X POST "$url/records/create" \
    --data-urlencode "documentNumber=$doc" --data-urlencode "fullName=Prueba Verificacion" \
    --data-urlencode "birthDate=01/01/1990" --data-urlencode "birthplace=01" \
    --data-urlencode "status=ACTIVE"
  result=$(curl -sL -X POST "$url/records/search" --data-urlencode "documentNumber=$doc")
  if grep -q "$doc" <<<"$result"; then echo "PASS create+search"; else echo "FAIL create+search"; exit 1; fi
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/__reset" || true)
  if [ "$code" = 404 ]; then echo "PASS reset returns 404"; else echo "FAIL reset returned $code"; exit 1; fi
}

rollback() {
  local previous
  previous=$(gcloud run revisions list --service "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --sort-by '~metadata.creationTimestamp' --format 'value(metadata.name)' | sed -n 2p)
  [ -n "$previous" ] || { echo "No previous revision found." >&2; exit 1; }
  echo "Routing 100% of traffic to $previous"
  gcloud run services update-traffic "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
    --to-revisions "$previous=100"
}

case "$CMD" in
  plan)
    summary; steps
    echo "Plan only: nothing was run."
    ;;
  deploy)
    need_confirm deploy
    # shellcheck disable=SC2086
    gcloud services enable $APIS --project "$PROJECT_ID"
    gcloud artifacts repositories describe "$REPO" --location "$REGION" --project "$PROJECT_ID" >/dev/null 2>&1 \
      || gcloud artifacts repositories create "$REPO" --repository-format docker \
           --location "$REGION" --project "$PROJECT_ID"
    gcloud builds submit "$ROOT" --tag "$IMAGE" --project "$PROJECT_ID"
    gcloud "${DEPLOY_ARGS[@]}"
    echo "Deployed. Run: PROJECT_ID=$PROJECT_ID ./deploy.sh verify"
    ;;
  verify) verify ;;
  rollback) need_confirm rollback; rollback ;;
  teardown)
    need_confirm teardown
    gcloud run services delete "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --quiet
    gcloud artifacts repositories delete "$REPO" --location "$REGION" --project "$PROJECT_ID" --quiet
    echo "Check nothing remains:"
    gcloud run services list --project "$PROJECT_ID" --region "$REGION"
    gcloud artifacts repositories list --project "$PROJECT_ID" --location "$REGION"
    ;;
  *) echo "Usage: $0 [plan|deploy|verify|rollback|teardown]" >&2; exit 2 ;;
esac
