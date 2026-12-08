#!/bin/bash
# =============================================================================
# 孤儿文件清理（S-08）
# =============================================================================
# 规则：uploads 表中记录的文件，若未被任何文章（封面/正文）引用且上传超过
#       7 天，视为孤儿，移入回收目录（/opt/liveblog/trash，保留 30 天）。
# 正文引用检测：扫描 posts.content_markdown 中的 /uploads/ 路径。
# 注意：先 --dry-run 查看清单，确认后再加 --apply 执行。
# =============================================================================
set -euo pipefail

MODE="${1:---dry-run}"
DBURL=$(sudo grep '^DATABASE_URL=' /opt/liveblog/.env | sed 's|^DATABASE_URL=||')
TRASH=/opt/liveblog/trash
KEEP_DAYS=30

echo "=== 模式: $MODE ==="

# 生成被引用路径清单（封面 + 正文 Markdown 内联）
psql "$DBURL" -tAc "SELECT cover_image_path FROM posts WHERE cover_image_path LIKE '/uploads/%'" > /tmp/refs-cover.txt
psql "$DBURL" -tAc "SELECT DISTINCT regexp_matches(content_markdown, '/uploads/[a-f0-9]{32}\.(jpg|jpeg|png|webp|gif)', 'g')[1] FROM posts WHERE content_markdown LIKE '%/uploads/%'" > /tmp/refs-body.txt 2>/dev/null || true
psql "$DBURL" -tAc "SELECT regexp_replace(avatar_url, '^/uploads/', '') FROM profiles WHERE avatar_url LIKE '/uploads/%'" > /tmp/refs-avatar.txt

echo "被引用路径数: 封面 $(wc -l < /tmp/refs-cover.txt) / 正文 $(wc -l < /tmp/refs-body.txt) / 头像 $(wc -l < /tmp/refs-avatar.txt)"

# 遍历 uploads 记录，找孤儿
ORPHANS=/tmp/orphans.txt
> "$ORPHANS"
psql "$DBURL" -tAc "SELECT path, created_at FROM uploads ORDER BY created_at" | while IFS='|' read -r path created_at; do
  path=$(echo "$path" | xargs)
  name="${path#/uploads/}"
  referenced=false
  grep -qF "$path" /tmp/refs-cover.txt 2>/dev/null && referenced=true
  grep -qF "$name" /tmp/refs-body.txt 2>/dev/null && referenced=true
  # 头像引用（单独判断）
  if grep -qF "$name" /tmp/refs-avatar.txt 2>/dev/null; then referenced=true; fi

  if [ "$referenced" = "false" ]; then
    # 上传超过 7 天才算孤儿
    created_ts=$(date -d "$created_at" +%s 2>/dev/null || echo 0)
    now_ts=$(date +%s)
    age_days=$(( (now_ts - created_ts) / 86400 ))
    if [ "$age_days" -ge 7 ]; then
      echo "$path|$created_at|${age_days}天" >> "$ORPHANS"
    fi
  fi
done

COUNT=$(wc -l < "$ORPHANS")
echo "孤儿文件: $COUNT 个"

if [ "$COUNT" -eq 0 ]; then
  echo "无需清理"
  exit 0
fi

echo "=== 孤儿清单 ==="
cat "$ORPHANS" | sed 's/^/  /'

if [ "$MODE" != "--apply" ]; then
  echo "（预览模式，未执行删除。加 --apply 确认执行）"
  exit 0
fi

# 执行：移入回收目录（可人工恢复），不直接删除
mkdir -p "$TRASH"
echo "=== 移入回收目录 $TRASH ==="
while IFS='|' read -r path _age; do
  file="/opt/liveblog${path}"
  if [ -f "$file" ]; then
    mv "$file" "$TRASH/"
    # 同步删除 uploads 记录
    psql "$DBURL" -c "DELETE FROM uploads WHERE path = '$path'" >/dev/null
    echo "  已移除: $path"
  else
    # 文件已不存在，只清记录
    psql "$DBURL" -c "DELETE FROM uploads WHERE path = '$path'" >/dev/null
    echo "  文件已不在，仅清记录: $path"
  fi
done < "$ORPHANS"

# 回收目录保留 30 天
find "$TRASH" -type f -mtime +$KEEP_DAYS -delete 2>/dev/null || true

echo "=== 完成 ==="