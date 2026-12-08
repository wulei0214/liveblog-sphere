/**
 * 状态标签（统一文章/成员/举报/申诉状态的显示）
 *
 * 配色只用现有变量，亮暗主题都成立。
 */
import React from 'react';

export type StatusKind = 'post' | 'member' | 'report' | 'appeal';

const LABELS: Record<StatusKind, Record<string, string>> = {
  post: { draft: '草稿', published: '已发布', archived: '已归档' },
  member: { active: '在册', suspended: '已暂停', removed: '已移除' },
  report: { pending: '待处理', resolved: '已处理', dismissed: '不予处理' },
  appeal: { pending: '待处理', approved: '已通过', rejected: '已驳回' },
};

const STYLES: Record<string, string> = {
  // 中性
  draft: 'bg-secondary text-muted-foreground',
  archived: 'bg-secondary text-muted-foreground',
  expired: 'bg-secondary text-muted-foreground',
  dismissed: 'bg-secondary text-muted-foreground',
  // 正向
  published: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400',
  active: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400',
  approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400',
  // 需要处理
  pending: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-400',
  // 警示
  suspended: 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-400',
  // 负向
  removed: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-400',
  revoked: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-400',
  rejected: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-400',
};

interface StatusBadgeProps {
  kind: StatusKind;
  value: string;
  className?: string;
}

const StatusBadge: React.FC<StatusBadgeProps> = ({ kind, value, className = '' }) => {
  const label = LABELS[kind]?.[value] ?? value;
  const style = STYLES[value] ?? 'bg-secondary text-muted-foreground';
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${style} ${className}`}>
      {label}
    </span>
  );
};

export default StatusBadge;