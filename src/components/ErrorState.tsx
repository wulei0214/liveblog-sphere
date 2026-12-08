/**
 * 失败状态（统一加载失败的呈现，带重试）
 */
import React from 'react';

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

const ErrorState: React.FC<ErrorStateProps> = ({ message, onRetry }) => (
  <div className="py-20 text-center">
    <p className="text-sm text-destructive">{message}</p>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="mt-5 rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
      >
        重试
      </button>
    )}
  </div>
);

export default ErrorState;