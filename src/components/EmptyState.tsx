/**
 * 空状态（统一列表为空的呈现）
 */
import React from 'react';

interface EmptyStateProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

const EmptyState: React.FC<EmptyStateProps> = ({ title, description, action }) => (
  <div className="py-20 text-center">
    <p className="text-sm text-muted-foreground">{title}</p>
    {description && <p className="mt-1 text-sm text-muted-foreground/70">{description}</p>}
    {action && <div className="mt-6 flex justify-center">{action}</div>}
  </div>
);

export default EmptyState;