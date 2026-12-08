#!/bin/bash
# =============================================================================
# 安装孤儿文件每周报告任务（R-08）
# =============================================================================
# 每周日 04:00 只报告不删除（清理孤儿文件.sh 默认即预览模式）。
# 删除仍由管理员查看清单后手动执行 --apply。
# =============================================================================
set -euo pipefail

REPORT_LINE="0 4 * * 0 bash /opt/liveblog/scripts/清理孤儿文件.sh >> /var/log/liveblog-orphan-report.log 2>&1"

sudo mkdir -p /opt/liveblog/scripts /opt/liveblog/backups
sudo touch /var/log/liveblog-orphan-report.log
sudo chown ubuntu:ubuntu /var/log/liveblog-orphan-report.log

( sudo crontab -l 2>/dev/null | grep -v '清理孤儿文件.sh' || true; echo "$REPORT_LINE" ) | sudo crontab -

echo "=== 当前 root crontab ==="
sudo crontab -l | grep -v '^#' | grep -v stargate

echo "=== 立即跑一次报告验证 ==="
sudo bash /opt/liveblog/scripts/清理孤儿文件.sh 2>&1 | tail -10 || echo "（脚本尚未部署或执行失败，见上）"