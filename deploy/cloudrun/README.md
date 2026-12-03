# Cloud Run backup deploy

Runs the same container image as the AWS deploy on Google Cloud Run. It is the backup path: the AWS deploy stays primary.

## When to use it
Use this only when the AWS deploy is not live when it is needed. It takes about 10 minutes once the Google Cloud project exists. If AWS is healthy, do not use it.

## Prerequisites
- The operator creates the Google Cloud account and a project with billing enabled. No account ids, project ids, emails or credentials are stored in this repo; everything is passed as a variable.
- The `gcloud` CLI is installed and logged in (`gcloud auth login`) by the operator.
- Run from a clone of this repo. The build context is the repo root and uses the root `Dockerfile`.

```bash
export PROJECT_ID=<your-project-id>
export REGION=us-central1        # optional, this is the default
./deploy/cloudrun/deploy.sh plan # prints everything, changes nothing
```

Optional variables: `SERVICE` and `REPO` (both default `registro-civil`), `TAG` (default: short git id, or `manual`).

## Cost expectations
- Default here: one instance always running with CPU always allocated (`--min-instances 1 --no-cpu-throttling`). Expect roughly 60 to 80 USD per month for 1 vCPU and 2 GiB, billed per second. Run it only while needed and tear it down afterwards.
- Alternative: scale to zero (`--min-instances 0`). It costs close to nothing when idle, but each cold start creates a fresh instance and the in-memory store is empty again.
- The app has no database. Records live in memory and are lost on every cold start, restart or new revision. That is why `--max-instances 1` is mandatory: two instances would each hold a different set of records.
- Pricing changes. Check the current Cloud Run price page before a long run.

## Settings and why
| Setting | Value | Reason |
|---|---|---|
| memory / cpu | 2Gi / 1 | Matches the AWS 2 GB host and leaves room for Chromium later |
| `--max-instances` | 1 | Single in-memory store |
| `--min-instances` | 1 | No cold starts, store survives idle periods |
| `--no-cpu-throttling` | on | CPU stays allocated between requests, so timers and background work keep running and responses stay fast. Required for min-instances to be useful |
| `--concurrency` | 80 | One Node process handles many light requests |
| `--timeout` | 60s | Demo requests are short |
| `--execution-environment` | gen2 | Needed for the in-memory volume used by Chromium in phase 2 |
| `--port` | 3000 | The port the image listens on |
| public access | `--allow-unauthenticated` | Only with the operator's explicit approval; set `ALLOW_PUBLIC=yes` |
| secrets / env | none | `SEANCE_ENABLE_RESET` must never be set |

## Steps
Each step is what `./deploy.sh deploy` runs. It needs `CONFIRM_CLOUDRUN=yes` and prints a summary first.

1. Enable the services: `gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com --project "$PROJECT_ID"`
2. Create the image repository: `gcloud artifacts repositories create "$REPO" --repository-format docker --location "$REGION" --project "$PROJECT_ID"`
3. Build and push (default: Cloud Build, no local Docker needed): `gcloud builds submit . --tag "$REGION-docker.pkg.dev/$PROJECT_ID/$REPO/$SERVICE:$TAG"`. Alternative: `gcloud auth configure-docker "$REGION-docker.pkg.dev"`, then `docker build` and `docker push` with the same tag.
4. Deploy the service with the settings above (see `plan` for the exact command).

Full run:
```bash
CONFIRM_CLOUDRUN=yes ALLOW_PUBLIC=yes ./deploy/cloudrun/deploy.sh deploy
```
Leave out `ALLOW_PUBLIC=yes` to deploy a private service until the operator approves public access.

## Verification
```bash
./deploy/cloudrun/deploy.sh verify
```
It reads the service URL from `gcloud run services describe`, then checks that:
- the home page answers;
- `POST /records/create` followed by `POST /records/search` finds the new record (same round trip as `deploy/smoke-test.sh`);
- `POST /__reset` returns 404.

The check needs a public service. Also open the URL in a browser once.

## Rollback
```bash
CONFIRM_CLOUDRUN=yes ./deploy/cloudrun/deploy.sh rollback
```
This sends 100% of traffic to the previous revision. By hand: `gcloud run revisions list --service "$SERVICE" --region "$REGION"`, then `gcloud run services update-traffic "$SERVICE" --region "$REGION" --to-revisions <revision>=100`. The store is empty after a rollback.

## Teardown
```bash
CONFIRM_CLOUDRUN=yes ./deploy/cloudrun/deploy.sh teardown
```
It deletes the service and the whole image repository, then lists what is left. Both lists must be empty:
```bash
gcloud run services list --region "$REGION" --project "$PROJECT_ID"
gcloud artifacts repositories list --location "$REGION" --project "$PROJECT_ID"
```
Cloud Build keeps a small source bucket (`<project>_cloudbuild`); delete it in the console or with `gcloud storage rm -r` if you want zero storage. To stop all billing, the operator can also shut down the project.

## Phase 2 notes (Chromium)
- Chromium needs a larger shared memory area than the default. On gen2, mount an in-memory volume at `/dev/shm`: `--add-volume name=shm,type=in-memory,size-limit=512Mi --add-volume-mount volume=shm,mount-path=/dev/shm`. Verify these flags with `gcloud run deploy --help` before use. Memory in that volume counts against the instance memory.
- Measure memory with the browser running and keep total use under the 1536 MB cap used for the AWS host. Keep the 2Gi limit unless the measurement says otherwise.
- Keep `--max-instances 1` and `--min-instances 1`; browser work and the store both depend on one instance.
- Not verified against live docs or a real project.
