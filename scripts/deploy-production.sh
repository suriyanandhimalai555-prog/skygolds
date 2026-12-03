#!/usr/bin/env bash
set -Eeuo pipefail

readonly NAMESPACE="goldsliver"
readonly STATE_DIR="/var/lib/gold-silver/rollback"
readonly IMAGE_OWNER="suriyanandhimalai555-prog"

if [[ $# -ne 3 ]]; then
  echo "Usage: $0 COMMIT_SHA RUN_ID LATEST_MAIN_SHA" >&2
  exit 2
fi

COMMIT_SHA="$1"
RUN_ID="$2"
LATEST_MAIN_SHA="$3"

if [[ ! "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]] ||
   [[ ! "$LATEST_MAIN_SHA" =~ ^[0-9a-f]{40}$ ]] ||
   [[ ! "$RUN_ID" =~ ^[0-9]+$ ]]; then
  echo "ERROR: Invalid deployment arguments."
  exit 1
fi

if [[ ! -d "$STATE_DIR" || ! -w "$STATE_DIR" ]]; then
  echo "ERROR: Deployment state directory is unavailable."
  exit 1
fi

# Lock is held for this entire remote script execution.
exec 9>"$STATE_DIR/deploy.lock"

if ! flock -n 9; then
  echo "ERROR: Another Gold-and-Silver deployment is running."
  exit 1
fi

echo "===== DEPLOYMENT LOCK ACQUIRED ====="

if [[ "$COMMIT_SHA" != "$LATEST_MAIN_SHA" ]]; then
  echo "ERROR: Candidate is not the latest main commit."
  exit 1
fi

for file in \
  frontend.image \
  backend.image \
  last-successful.sha \
  last-successful.run-id
do
  [[ -s "$STATE_DIR/$file" ]] || {
    echo "ERROR: Missing deployment state: $file"
    exit 1
  }
done

LAST_SHA="$(<"$STATE_DIR/last-successful.sha")"
LAST_RUN_ID="$(<"$STATE_DIR/last-successful.run-id")"

[[ "$LAST_SHA" =~ ^[0-9a-f]{40}$ ]] || {
  echo "ERROR: Invalid last-successful SHA."
  exit 1
}

[[ "$LAST_RUN_ID" =~ ^[0-9]+$ ]] || {
  echo "ERROR: Invalid last-successful run ID."
  exit 1
}

if (( RUN_ID <= LAST_RUN_ID )); then
  echo "ERROR: This GitHub run is not newer than the last successful run."
  exit 1
fi

validate_image() {
  local repository="$1"
  local image="$2"

  [[ "$image" =~ ^ghcr\.io/${IMAGE_OWNER}/${repository}:sha-[0-9a-f]{40}$ ]]
}

FRONTEND_OLD="$(<"$STATE_DIR/frontend.image")"
BACKEND_OLD="$(<"$STATE_DIR/backend.image")"

validate_image gold-and-silver-frontend "$FRONTEND_OLD" || {
  echo "ERROR: Invalid known-good frontend image."
  exit 1
}

validate_image gold-and-silver-backend "$BACKEND_OLD" || {
  echo "ERROR: Invalid known-good backend image."
  exit 1
}

FRONTEND_NEW="ghcr.io/${IMAGE_OWNER}/gold-and-silver-frontend:sha-${COMMIT_SHA}"
BACKEND_NEW="ghcr.io/${IMAGE_OWNER}/gold-and-silver-backend:sha-${COMMIT_SHA}"

kubectl get namespace "$NAMESPACE" >/dev/null

FRONTEND_LIVE="$(kubectl -n "$NAMESPACE" get deployment gold-silver-frontend \
  -o 'jsonpath={.spec.template.spec.containers[?(@.name=="frontend")].image}')"

BACKEND_LIVE="$(kubectl -n "$NAMESPACE" get deployment gold-silver-backend \
  -o 'jsonpath={.spec.template.spec.containers[?(@.name=="backend")].image}')"

if [[ "$FRONTEND_LIVE" != "$FRONTEND_OLD" ]] ||
   [[ "$BACKEND_LIVE" != "$BACKEND_OLD" ]]; then
  echo "ERROR: Live images do not match the known-good state."
  echo "Frontend live: $FRONTEND_LIVE"
  echo "Frontend saved: $FRONTEND_OLD"
  echo "Backend live: $BACKEND_LIVE"
  echo "Backend saved: $BACKEND_OLD"
  exit 1
fi

echo "===== PREFLIGHT PASSED ====="
echo "Candidate SHA: $COMMIT_SHA"
echo "Previous SHA:  $LAST_SHA"
echo "Candidate run: $RUN_ID"
echo "Frontend old:  $FRONTEND_OLD"
echo "Backend old:   $BACKEND_OLD"

BACKUP_DIR="$(mktemp -d "${STATE_DIR}/deploy-backup.XXXXXX")"
chmod 700 "$BACKUP_DIR"

STATE_FILES=(
  frontend.image
  backend.image
  last-successful.sha
  last-successful.run-id
)

for file in previous-frontend.image previous-backend.image; do
  if [[ -f "$STATE_DIR/$file" ]]; then
    STATE_FILES+=("$file")
  fi
done

for file in "${STATE_FILES[@]}"; do
  cp -p "$STATE_DIR/$file" "$BACKUP_DIR/$file"
done

DEPLOY_STARTED=0
DEPLOY_SUCCESS=0

wait_for_http_200() {
  local url="$1"
  local code=""

  echo "Checking $url"

  for attempt in $(seq 1 12); do
    code="$(curl -sS -L \
      --connect-timeout 5 \
      --max-time 20 \
      -o /dev/null \
      -w '%{http_code}' \
      "$url" 2>/dev/null || true)"

    if [[ "$code" == "200" ]]; then
      echo "HTTP 200: $url"
      return 0
    fi

    echo "Attempt $attempt: HTTP $code"
    sleep 5
  done

  echo "ERROR: Health check failed: $url"
  return 1
}

rollback_both() {
  echo
  echo "========== COORDINATED ROLLBACK =========="

  set +e

  kubectl -n "$NAMESPACE" set image \
    deployment/gold-silver-backend "backend=$BACKEND_OLD"
  BACKEND_SET_RC=$?

  kubectl -n "$NAMESPACE" set image \
    deployment/gold-silver-frontend "frontend=$FRONTEND_OLD"
  FRONTEND_SET_RC=$?

  kubectl -n "$NAMESPACE" rollout status \
    deployment/gold-silver-backend --timeout=300s
  BACKEND_ROLLOUT_RC=$?

  kubectl -n "$NAMESPACE" rollout status \
    deployment/gold-silver-frontend --timeout=300s
  FRONTEND_ROLLOUT_RC=$?

  RESTORED_BACKEND="$(kubectl -n "$NAMESPACE" get deployment gold-silver-backend \
    -o 'jsonpath={.spec.template.spec.containers[?(@.name=="backend")].image}')"

  RESTORED_FRONTEND="$(kubectl -n "$NAMESPACE" get deployment gold-silver-frontend \
    -o 'jsonpath={.spec.template.spec.containers[?(@.name=="frontend")].image}')"

  if [[ "$RESTORED_BACKEND" != "$BACKEND_OLD" ]] ||
     [[ "$RESTORED_FRONTEND" != "$FRONTEND_OLD" ]] ||
     (( BACKEND_SET_RC != 0 || FRONTEND_SET_RC != 0 ||
        BACKEND_ROLLOUT_RC != 0 || FRONTEND_ROLLOUT_RC != 0 )); then
    echo "CRITICAL: One or both deployments failed to restore."
    return 1
  fi

  # Restore the previous state records as well.
  for file in "${STATE_FILES[@]}"; do
    if ! cp -p "$BACKUP_DIR/$file" "$STATE_DIR/$file"; then
      echo "CRITICAL: Could not restore state file: $file"
      return 1
    fi
  done

  if ! wait_for_http_200 https://skygolds.com/ ||
     ! wait_for_http_200 https://skygolds.com/health ||
     ! wait_for_http_200 https://api.skygolds.com/health ||
     ! wait_for_http_200 https://api.skygolds.com/health/ready; then
    echo "CRITICAL: Previous images are restored, but public health verification failed."
    return 1
  fi

  echo "ROLLBACK VERIFIED: Both previous images and public health checks are restored."
  return 0
}

on_exit() {
  local exit_code=$?
  local rollback_rc=0
  trap - EXIT

  if (( exit_code != 0 && DEPLOY_STARTED == 1 && DEPLOY_SUCCESS == 0 )); then
    echo "Deployment failed. Restoring both previous production images."
    rollback_both || rollback_rc=$?
  fi

  if (( rollback_rc != 0 )); then
    echo "CRITICAL: Rollback failed. Backup preserved at: $BACKUP_DIR"
  else
    rm -rf "$BACKUP_DIR"
  fi

  exit "$exit_code"
}

trap on_exit EXIT

echo "===== DEPLOY BACKEND ====="
DEPLOY_STARTED=1

kubectl -n "$NAMESPACE" set image \
  deployment/gold-silver-backend "backend=$BACKEND_NEW"

kubectl -n "$NAMESPACE" rollout status \
  deployment/gold-silver-backend --timeout=300s

echo "===== DEPLOY FRONTEND ====="

kubectl -n "$NAMESPACE" set image \
  deployment/gold-silver-frontend "frontend=$FRONTEND_NEW"

kubectl -n "$NAMESPACE" rollout status \
  deployment/gold-silver-frontend --timeout=300s

echo "===== VERIFY BOTH IMAGE REFERENCES ====="

FRONTEND_DEPLOYED="$(kubectl -n "$NAMESPACE" get deployment gold-silver-frontend \
  -o 'jsonpath={.spec.template.spec.containers[?(@.name=="frontend")].image}')"

BACKEND_DEPLOYED="$(kubectl -n "$NAMESPACE" get deployment gold-silver-backend \
  -o 'jsonpath={.spec.template.spec.containers[?(@.name=="backend")].image}')"

[[ "$FRONTEND_DEPLOYED" == "$FRONTEND_NEW" ]]
[[ "$BACKEND_DEPLOYED" == "$BACKEND_NEW" ]]

echo "===== VERIFY PUBLIC HEALTH ====="
wait_for_http_200 https://skygolds.com/
wait_for_http_200 https://skygolds.com/health
wait_for_http_200 https://api.skygolds.com/health
wait_for_http_200 https://api.skygolds.com/health/ready

echo "===== SAVE SUCCESSFUL DEPLOYMENT STATE ====="

write_state() {
  local file="$1"
  local value="$2"
  local temp_file

  temp_file="$(mktemp "$STATE_DIR/.state.XXXXXX")"
  chmod 600 "$temp_file"
  printf '%s\n' "$value" > "$temp_file"
  mv -f "$temp_file" "$STATE_DIR/$file"
}

write_state previous-frontend.image "$FRONTEND_OLD"
write_state previous-backend.image "$BACKEND_OLD"
write_state frontend.image "$FRONTEND_NEW"
write_state backend.image "$BACKEND_NEW"
write_state last-successful.sha "$COMMIT_SHA"
write_state last-successful.run-id "$RUN_ID"


echo "===== FINAL DEPLOYMENT STATUS ====="
kubectl -n "$NAMESPACE" get deployments \
  gold-silver-backend gold-silver-frontend

DEPLOY_SUCCESS=1

echo "SUCCESS: Both Gold-and-Silver services deployed."
echo "Successful SHA: $COMMIT_SHA"
echo "Successful run: $RUN_ID"
