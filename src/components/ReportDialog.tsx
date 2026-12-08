/**
 * 举报弹窗（C-11）
 *
 * 必须从固定原因列表选择；选「其他」须填说明（≥5 字）。
 */
import React, { useState } from 'react';
import { Flag, Loader2 } from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const REASONS = [
  { value: 'spam', label: '垃圾广告' },
  { value: 'abuse', label: '人身攻击' },
  { value: 'illegal', label: '违法违规' },
  { value: 'privacy', label: '泄露隐私' },
  { value: 'off_topic', label: '与社区无关' },
  { value: 'other', label: '其他' },
] as const;

interface ReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetType: 'post' | 'comment';
  targetId: string;
}

const ReportDialog: React.FC<ReportDialogProps> = ({ open, onOpenChange, targetType, targetId }) => {
  const { toast } = useToast();
  const [reason, setReason] = useState<string>('');
  const [detail, setDetail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const needsDetail = reason === 'other';
  const canSubmit = Boolean(reason) && (!needsDetail || detail.trim().length >= 5);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.reports.create({
        targetType,
        targetId,
        reason: reason as (typeof REASONS)[number]['value'],
        detail: detail.trim() || undefined,
      });
      toast({ title: '举报已提交', description: '管理员会尽快处理。' });
      onOpenChange(false);
      setReason('');
      setDetail('');
    } catch (err) {
      const message = err instanceof ApiError ? err.message : '提交失败';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Flag size={16} className="text-destructive" />
            举报{targetType === 'post' ? '文章' : '评论'}
          </DialogTitle>
          <DialogDescription>请选择举报原因，管理员会匿名处理。</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            {REASONS.map((item) => (
              <label
                key={item.value}
                className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-4 py-3 text-sm transition ${
                  reason === item.value
                    ? 'border-primary/50 bg-primary/5'
                    : 'border-border hover:bg-secondary'
                }`}
              >
                <input
                  type="radio"
                  name="reason"
                  value={item.value}
                  checked={reason === item.value}
                  onChange={() => setReason(item.value)}
                  className="accent-[hsl(var(--primary))]"
                />
                {item.label}
              </label>
            ))}
          </div>

          {needsDetail && (
            <div>
              <label htmlFor="report-detail" className="mb-1.5 block text-sm font-medium">
                补充说明 <span className="text-destructive">*</span>
              </label>
              <textarea
                id="report-detail"
                value={detail}
                onChange={(e) => setDetail(e.target.value.slice(0, 500))}
                rows={3}
                maxLength={500}
                placeholder="说明具体情况（至少 5 个字）"
                className="w-full resize-y rounded-xl border border-input bg-card p-3 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
              />
            </div>
          )}

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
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
              className="inline-flex items-center gap-1.5 rounded-full bg-destructive px-5 py-2.5 text-sm font-medium text-destructive-foreground transition hover:opacity-90 disabled:opacity-40"
            >
              {submitting && <Loader2 size={14} className="animate-spin" />}
              提交举报
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default ReportDialog;