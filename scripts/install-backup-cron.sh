#!/bin/bash
# =============================================================================
# 安装备份定时任务（M0-01）
# =============================================================================
# 每天 03:30 执行备份；
# 日志写入 /var/log/liveblog-backup.log；
# 失败时退出码非 0（可用 check 脚本或外部监控发现）
# =============================================================================
set -euo pipefail

SCRIPT=/opt/liveblog/scripts/backup.sh
CRON_LINE="30 3 * * * bash $SCRIPT >> /var/log/liveblog-backup.log 2>&1"

sudo mkdir -p /opt/liveblog/scripts /opt/liveblog/backups
sudo touch /var/log/liveblog-backup.log
sudo chown ubuntu:ubuntu /var/log/liveblog-backup.log

# 安装/更新 cron（幂等：先删同脚本的旧行）
( sudo crontab -l 2>/dev/null | grep -v 'liveblog/scripts/backup.sh' || true; echo "$CRON_LINE" ) | sudo crontab -

echo "=== 当前 crontab ==="
sudo crontab -l | grep -v '^#'

echo "=== 立即执行一次验证 ==="
sudo bash "$SCRIPT"