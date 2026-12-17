#!/usr/bin/env bash
#
# Nightly Logical Database Backup with Integrity Verification, Optional GPG Encryption & S3 Sync
# Run via cron on the AWS EC2 instance:
#   0 2 * * * /home/ubuntu/hr-system/ops/backup/backup-s3.sh >> /home/ubuntu/hr-system/logs/hr-backup.log 2>&1
#
set -euo pipefail

APP_DIR="${APP_DIR:-/home/ubuntu/hr-system}"
ENV_FILE="${ENV_FILE:-${APP_DIR}/.env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck source=/dev/null
  . "$ENV_FILE"
  set +a
fi

BACKUP_DIR="${BACKUP_DIR:-/home/ubuntu/backups/hr-system}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
COMPOSE_FILE="${COMPOSE_FILE:-${APP_DIR}/docker-compose.saas.yml}"
S3_BUCKET="${S3_BUCKET:-}"
GPG_RECIPIENT="${GPG_RECIPIENT:-}"
STAMP="$(date +%Y%m%d-%H%M%S)"
TARGET="${BACKUP_DIR}/hr-saas-${STAMP}.dump"

log() { echo "[$(date -Is)] $*"; }
fail() { log "FAILED: $*"; exit 1; }

mkdir -p "$BACKUP_DIR"
log "Starting logical database dump -> ${TARGET}"

# Dump compressed custom format
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump -U "${POSTGRES_SUPERUSER:-postgres}" -d "${POSTGRES_DB:-hr}" -Fc \
  > "$TARGET" || fail "pg_dump failed"

[[ -s "$TARGET" ]] || fail "database dump is empty"

# Integrity verification
docker compose -f "$COMPOSE_FILE" exec -T postgres \
  pg_restore --list > /dev/null 2>&1 < "$TARGET" || fail "pg_restore integrity check failed"

if [ -n "$GPG_RECIPIENT" ] && command -v gpg >/dev/null 2>&1; then
  gpg --batch --yes --encrypt --recipient "$GPG_RECIPIENT" "$TARGET" || fail "GPG encryption failed"
  shred -u "$TARGET" 2>/dev/null || rm -f "$TARGET"
  TARGET="${TARGET}.gpg"
  log "Encrypted dump -> ${TARGET}"
fi

(cd "$(dirname "$TARGET")" && sha256sum "$(basename "$TARGET")" > "$(basename "$TARGET").sha256")
log "Dump verified. Size: $(du -h "$TARGET" | cut -f1)"

# S3 Offsite Copy (if S3_BUCKET is provided and AWS CLI exists)
if [ -n "$S3_BUCKET" ] && command -v aws >/dev/null 2>&1; then
  log "Uploading to AWS S3: s3://${S3_BUCKET}/backups/"
  aws s3 cp "$TARGET" "s3://${S3_BUCKET}/backups/$(basename "$TARGET")" --sse AES256 || fail "S3 upload failed"
  aws s3 cp "${TARGET}.sha256" "s3://${S3_BUCKET}/backups/$(basename "$TARGET").sha256" --sse AES256
  log "S3 offsite upload complete."
else
  log "INFO: S3_BUCKET not configured; backup stored locally at ${TARGET}."
fi

# Rotate local backups
find "$BACKUP_DIR" -name 'hr-saas-*.dump*' -mtime "+${RETENTION_DAYS}" -delete
log "Local backup rotation complete."
