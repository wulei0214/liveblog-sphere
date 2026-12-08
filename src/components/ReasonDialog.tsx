/**
 * 填写原因对话框（R-01/R-03：隐藏、不予处理、驳回申诉共用）
 */
import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';

interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  minLength?: number;
  maxLength?: number;
  placeholder?: string;
  submitLabel: string;
  /** 是否危险操作（按钮用警示色） */
  destructive?: boolean;
  onSubmit: (reason: string) => Promise<void>;
}

const ReasonDialog: React.FC<ReasonDialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  minLength = 5,
  maxLength = 500,
  placeholder,
  submitLabel,
  destructive = false,
  onSubmit,
}) => {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open]);

  const canSubmit = reason.trim().length >= minLength && !submitting;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(reason.trim());
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value.slice(0, maxLength))}
            rows={4}
            maxLength={maxLength}
            placeholder={placeholder ?? `至少 ${minLength} 个字`}
            autoFocus
            className="w-full resize-y rounded-xl border border-input bg-card p-3 text-sm leading-relaxed outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
          />
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}

          <DialogFooter className="mt-4">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-full border border-border px-5 py-2.5 text-sm transition hover:bg-secondary"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!canSubmit || submitting}
              className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2.5 text-sm font-medium transition disabled:opacity-40 ${
                destructive
                  ? 'bg-destructive text-destructive-foreground hover:opacity-90'
                  : 'bg-primary text-primary-foreground hover:opacity-90'
              }`}
            >
              {submitting && <Loader2 size={14} className="animate-spin" />}
              {submitLabel}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ReasonDialog;