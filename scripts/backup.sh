#!/bin/bash
# =============================================================================
# LiveBlog Sphere 每日备份（M0-01）
# =============================================================================
# 内容：PostgreSQL 逻辑备份 + 上传文件 + 配置模板
# 位置：/opt/liveblog/backups/
# 保留：最近 7 天（每天 1 份）
# 校验：每份备份生成后立即验证可解压、可列出内容
# 日志：/var/log/liveblog-backup.log
# 失败：退出码非 0，并由外部监控（cron MAILTO 或 check 脚本）发现
# =============================================================================
set -euo pipefail

TS=$(date +%Y%m%d-%H%M%S)
BACKUP_DIR=/opt/liveblog/backups
DBURL=$(sudo grep '^DATABASE_URL=' /opt/liveblog/.env | sed 's|^DATABASE_URL=||')
KEEP_DAYS=7

log() { echo "[$(date '+%F %T')] $*"; }

mkdir -p "$BACKUP_DIR"
cd "$BACKUP_DIR"

log "开始备份 $TS"

# ---- 1. 数据库 ----
DUMP="db-$TS.dump"
pg_dump "$DBURL" --no-owner --no-privileges -Fc -f "$DUMP"
log "数据库备份完成: $(du -h "$DUMP" | cut -f1)"

# ---- 2. 打包（数据库 + 上传 + 配置样例）----
STAGE=$(mktemp -d)
mkdir -p "$STAGE/uploads"
cp "$DUMP" "$STAGE/"
cp -a /opt/liveblog/uploads/. "$STAGE/uploads/" 2>/dev/null || true
cp /opt/liveblog/.env.example "$STAGE/env.example" 2>/dev/null || true
cp /opt/liveblog/server/package.json "$STAGE/server-package.json" 2>/dev/null || true

ARCHIVE="liveblog-$TS.tar.gz"
tar -czf "$ARCHIVE" -C "$STAGE" .
rm -rf "$STAGE"
log "归档完成: $(du -h "$ARCHIVE" | cut -f1)"

# ---- 3. 校验 ----
COUNT=$(tar -tzf "$ARCHIVE" | wc -l)
if [ "$COUNT" -lt 3 ]; then
  log "校验失败：归档内条目过少 ($COUNT)"
  exit 1
fi
# 校验数据库 dump 可读
if ! pg_restore --list "$DUMP" >/dev/null 2>&1; then
  log "校验失败：数据库 dump 不可读"
  exit 1
fi
log "校验通过: $COUNT 个条目"

# ---- 4. 清理旧备份 ----
find "$BACKUP_DIR" -name 'liveblog-*.tar.gz' -mtime +$KEEP_DAYS -delete
find "$BACKUP_DIR" -name 'db-*.dump' -mtime +$KEEP_DAYS -delete

REMAIN=$(ls -1 "$BACKUP_DIR"/liveblog-*.tar.gz 2>/dev/null | wc -l)
log "备份完成，当前保留 $REMAIN 份"

# ---- 5. 输出最新备份路径（供同步脚本抓取）----
echo "$BACKUP_DIR/$ARCHIVE" > /opt/liveblog/backups/.latest