#!/usr/bin/env bash
# Lightweight host + stack monitor for AWS EC2 t3.micro SaaS deployment.
# Suggested cron:
#   */15 * * * * /home/ubuntu/hr-system/ops/deploy/health-monitor.sh
set -euo pipefail

APP_DIR="${APP_DIR:-/home/ubuntu/hr-system}"
COMPOSE_FILE="${COMPOSE_FILE:-${APP_DIR}/docker-compose.saas.yml}"
LOG_DIR="${LOG_DIR:-${APP_DIR}/logs}"
LOG_FILE="${LOG_FILE:-${LOG_DIR}/health-monitor.log}"

if [ -f "${APP_DIR}/.env" ]; then
  set -a
  # shellcheck source=/dev/null
  . "${APP_DIR}/.env"
  set +a
fi

PUBLIC_HOST="${PUBLIC_HOST:-hr.summitlogicsolutions.com}"
HEALTH_URL="${HEALTH_URL:-https://${PUBLIC_HOST}/api/health/ready}"
DISK_WARN_PCT="${DISK_WARN_PCT:-85}"

mkdir -p "$LOG_DIR"

# Trim log if > 1 MB
if [ -f "$LOG_FILE" ] && [ "$(wc -c < "$LOG_FILE")" -gt 1048576 ]; then
  tail -n 500 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
fi

STATUS=0
TS="$(date -Is)"
HTTP_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 10 "$HEALTH_URL" || echo '000')"
DISK_PCT="$(df -P / | awk 'NR==2 { gsub("%","",$5); print $5 }')"
MEM_AVAIL_MB="$(awk '/MemAvailable/ { printf "%d", $2/1024 }' /proc/meminfo)"
UNHEALTHY="$(docker compose -f "$COMPOSE_FILE" ps --format '{{.Name}}:{{.State}}' | grep -E -v ':(running)$' || true)"

MSG="[$TS] http=$HTTP_CODE disk=${DISK_PCT}% mem_avail=${MEM_AVAIL_MB}MB"
if [ "$HTTP_CODE" != "200" ]; then
  MSG="${MSG} ALERT:health_http_${HTTP_CODE}"
  STATUS=1
fi
if [ "${DISK_PCT:-0}" -ge "$DISK_WARN_PCT" ]; then
  MSG="${MSG} WARN:disk_high"
fi
if [ -n "$UNHEALTHY" ]; then
  MSG="${MSG} ALERT:unhealthy=[$(echo "$UNHEALTHY" | tr '\n' ' ')]"
  STATUS=1
fi

echo "$MSG" >> "$LOG_FILE"
echo "$MSG"
exit "$STATUS"
