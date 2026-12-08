#!/bin/bash
# =============================================================================
# 备份恢复验证（M0-01 验收）
# =============================================================================
# 在服务器上创建临时库，用最新备份完整恢复，核对关键表行数，然后清理。
# 这是唯一能证明「备份真的可用」的方式。
# =============================================================================
set -euo pipefail

BACKUP_DIR=/opt/liveblog/backups
LATEST=$(cat "$BACKUP_DIR/.latest")
TESTDB=liveblog_restore_check

echo "=== 使用备份: $(basename "$LATEST") ==="

# 解包到临时目录
STAGE=/opt/liveblog/tmp/restore-check
sudo mkdir -p "$STAGE"
sudo rm -rf "$STAGE"/*
tar -xzf "$LATEST" -C "$STAGE"
sudo chown -R postgres:postgres "$STAGE"
sudo chmod -R 750 "$STAGE"
DUMP=$(ls "$STAGE"/db-*.dump | head -1)
echo "  dump: $(basename "$DUMP")"

echo "=== 源库行数 ==="
SRC_URL=$(sudo grep '^DATABASE_URL=' /opt/liveblog/.env | sed 's|^DATABASE_URL=||')
for t in accounts profiles posts comments favorites memberships invitations; do
  echo "  $t: $(psql "$SRC_URL" -tAc "SELECT count(*) FROM $t")"
done

echo "=== 创建临时库并恢复 ==="
sudo -u postgres psql -c "DROP DATABASE IF EXISTS $TESTDB" >/dev/null
sudo -u postgres createdb "$TESTDB"

# 恢复（忽略 owner/权限差异）
sudo -u postgres pg_restore -d "$TESTDB" --no-owner --no-privileges "$DUMP" 2>&1 | head -5 || true

echo "=== 恢复后行数 ==="
RESTORED_URL="postgresql://postgres@/$(echo $TESTDB)?host=/var/run/postgresql"
FAIL=0
for t in accounts profiles posts comments favorites memberships invitations; do
  SRC=$(psql "$SRC_URL" -tAc "SELECT count(*) FROM $t")
  DST=$(sudo -u postgres psql -d "$TESTDB" -tAc "SELECT count(*) FROM $t")
  if [ "$SRC" = "$DST" ]; then
    echo "  $t: $DST ✓"
  else
    echo "  $t: 源=$SRC 恢复=$DST ✗"
    FAIL=1
  fi
done

echo "=== 抽样校验文章标题 ==="
sudo -u postgres psql -d "$TESTDB" -tAc "SELECT title FROM posts ORDER BY created_at LIMIT 3" | sed 's/^/  /'

echo "=== 清理临时库 ==="
sudo -u postgres psql -c "DROP DATABASE $TESTDB" >/dev/null
rm -rf "$STAGE"
echo "  已清理"

if [ "$FAIL" -eq 0 ]; then
  echo "=== 结果: 恢复验证通过 ==="
  exit 0
else
  echo "=== 结果: 恢复验证失败 ==="
  exit 1
fi