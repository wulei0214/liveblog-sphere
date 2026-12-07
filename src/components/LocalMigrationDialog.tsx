import React, { useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { Download, Upload, ShieldAlert } from 'lucide-react';
import { buildExportDocument, downloadExport, defaultExportFilename } from '@/lib/localExport';
import { previewImport, applyImport, restoreFromBackup } from '@/lib/localImport';

/**
 * 本地数据导出/导入对话框（MIG-01/MIG-02 UI 入口）
 *
 * 安全边界：
 * - 导出只读，绝不修改 localStorage；
 * - 导入先预览再应用；应用只写新增记录、跳过冲突，写前自动备份，
 *   可用「从备份恢复」回滚本对话框造成的更改；
 * - scheduled 文章按 draft 导入（MIG-02 规定），原计划时间在预览中列出。
 */
interface LocalMigrationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type PreviewReport = ReturnType<typeof previewImport>;
type PreviewTableEntry = PreviewReport['tables'][string] & {
  kind: string;
  adds: number;
  conflicts: number;
  errors: string[];
};

const LocalMigrationDialog: React.FC<LocalMigrationDialogProps> = ({ open, onOpenChange }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<PreviewReport | null>(null);
  const [pendingDoc, setPendingDoc] = useState<{ format: string; tables: Record<string, unknown> } | null>(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const reset = () => {
    setPreview(null);
    setPendingDoc(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleExport = () => {
    try {
      const doc = buildExportDocument(window.localStorage);
      const ok = downloadExport(doc, defaultExportFilename());
      if (ok) {
        toast({ title: '导出成功', description: '已下载 JSON 文件；本地数据未做任何改动。' });
      } else {
        toast({ title: '导出失败', description: '当前环境不支持下载', variant: 'destructive' });
      }
    } catch (error) {
      toast({ title: '导出失败', description: error instanceof Error ? error.message : '请稍后重试', variant: 'destructive' });
    }
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const doc = JSON.parse(text);
      const report = previewImport(doc, window.localStorage);
      setPreview(report);
      setPendingDoc(report.canApply ? doc : null);
    } catch (error) {
      toast({
        title: '文件解析失败',
        description: error instanceof Error ? error.message : '请确认选择的是导出的 JSON 文件',
        variant: 'destructive',
      });
      reset();
    } finally {
      setBusy(false);
    }
  };

  const handleApply = () => {
    if (!pendingDoc) return;
    setBusy(true);
    try {
      const result = applyImport(pendingDoc, { storage: window.localStorage });
      const written = Object.values(result.tables as Record<string, { written: number; errors: string[] }>).reduce(
        (sum, t) => sum + t.written,
        0
      );
      const errors = Object.values(result.tables as Record<string, { errors: string[] }>).flatMap((t) => t.errors);
      if (errors.length > 0) {
        toast({
          title: `已写入 ${written} 条，部分表存在问题`,
          description: errors.slice(0, 2).join('；'),
          variant: 'destructive',
        });
      } else {
        toast({ title: `导入完成：新增 ${written} 条`, description: '冲突记录已跳过；原始数据有自动备份。' });
      }
      reset();
      onOpenChange(false);
      // 导入可能影响登录态/文章列表，提示用户刷新页面以重新加载
      setTimeout(() => window.location.reload(), 800);
    } catch (error) {
      toast({ title: '导入失败', description: error instanceof Error ? error.message : '请稍后重试', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = () => {
    const keys = ['users', 'posts', 'categories', 'tags', 'settings', 'activity_logs', 'notifications', 'messages'];
    let restored = 0;
    for (const key of keys) {
      if (restoreFromBackup(key, window.localStorage)) restored += 1;
    }
    toast({
      title: restored > 0 ? `已恢复 ${restored} 张表的原始数据` : '没有可恢复的备份',
      description: restored > 0 ? '页面即将刷新以重新加载' : undefined,
    });
    if (restored > 0) setTimeout(() => window.location.reload(), 800);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>本地数据导出 / 导入</DialogTitle>
          <DialogDescription>
            导出为 JSON 备份文件（只读操作）；导入只新增记录、跳过冲突，写前自动备份，可回滚。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Button onClick={handleExport} className="w-full" variant="outline">
            <Download className="mr-2 h-4 w-4" />导出全部本地数据（JSON）
          </Button>

          <div className="space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFileSelected}
              className="hidden"
            />
            <Button onClick={() => fileInputRef.current?.click()} disabled={busy} className="w-full" variant="outline">
              <Upload className="mr-2 h-4 w-4" />选择导出文件并预览
            </Button>
          </div>

          {preview && (
            <div className="rounded-md border p-3 text-sm space-y-2">
              <p className={preview.canApply ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}>
                {preview.canApply ? '预览通过，可以导入。' : `无法导入：${preview.reason}`}
              </p>
              {Object.entries(preview.tables).map(([key, entry]) => {
                const t = entry as PreviewTableEntry;
                return (
                <div key={key} className="flex justify-between text-xs text-muted-foreground">
                  <span>{key}</span>
                  <span>
                    {t.kind === 'malformed'
                      ? '损坏，跳过'
                      : `新增 ${t.adds} / 冲突 ${t.conflicts}${t.errors.length > 0 ? ` / 错误 ${t.errors.length}` : ''}`}
                  </span>
                </div>
                );
              })}
              {preview.scheduledToDraft.length > 0 && (
                <div className="text-xs text-amber-700 dark:text-amber-400">
                  {preview.scheduledToDraft.length} 篇定时文章将按草稿导入（不自动发布），原计划时间已记录。
                </div>
              )}
            </div>
          )}

          <div className="rounded-md border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950 p-3 text-xs text-amber-800 dark:text-amber-300 flex gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              导出文件包含本地全部数据（含演示凭据），请妥善保管。登录/退出/切换账号不会自动清空本地数据。
            </span>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button onClick={handleRestore} variant="ghost" size="sm">
            从备份恢复（撤销导入）
          </Button>
          {preview?.canApply && pendingDoc && (
            <Button onClick={handleApply} disabled={busy}>
              确认导入（只写新增）
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LocalMigrationDialog;
