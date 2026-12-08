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
import { Download, Upload, ShieldAlert, ImageUp, AlertTriangle } from 'lucide-react';
import { buildExportDocument, downloadExport, defaultExportFilename } from '@/lib/localExport';
import { previewImport, applyImport, restoreFromBackup } from '@/lib/localImport';
import { scanExternalImages } from '../lib/externalImageScan';
import { Badge } from '@/components/ui/badge';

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

interface ExternalImage {
  url: string;
  line: number | null;
  kind: 'http' | 'https' | 'protocolRelative' | 'dataUri';
}
interface ExternalScanPost {
  id: string;
  title: string;
  images: ExternalImage[];
}
type ExternalScanResult = {
  posts: ExternalScanPost[];
  summary: {
    totalPosts: number;
    postsWithExternal: number;
    totalImages: number;
    byKind: { http: number; https: number; protocolRelative: number; dataUri: number };
  };
};

const KIND_LABEL: Record<ExternalImage['kind'], string> = {
  http: 'http',
  https: 'https',
  protocolRelative: '协议相对',
  dataUri: 'data URI',
};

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
  const [scanState, setScanState] = useState<'idle' | 'error' | 'done'>('idle');
  const [scanResult, setScanResult] = useState<ExternalScanResult | null>(null);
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

  const handleScanExternalImages = () => {
    try {
      const raw = window.localStorage.getItem('posts');
      let parsed: unknown;
      try {
        parsed = raw === null ? undefined : JSON.parse(raw);
      } catch {
        throw new Error('本地 posts 数据已损坏，无法解析');
      }
      if (!Array.isArray(parsed)) throw new Error('未找到有效的本地文章数据（posts 表不存在或格式不正确）');
      const posts = (parsed as Record<string, unknown>[]).map((p) => ({
        id: typeof p.id === 'string' || typeof p.id === 'number' ? String(p.id) : '',
        title: typeof p.title === 'string' ? p.title : '',
        content: typeof p.content === 'string' ? p.content : '',
      }));
      const result = scanExternalImages(posts);
      setScanResult(result);
      setScanState('done');
    } catch (error) {
      setScanResult(null);
      setScanState('error');
      toast({
        title: '扫描失败',
        description: error instanceof Error ? error.message : '请稍后重试',
        variant: 'destructive',
      });
    }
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

          <div className="rounded-md border p-3 space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">外链图片扫描</p>
              <p className="text-xs text-muted-foreground">
                扫描本地文章中的外部图片链接（http/https/协议相对/data URI），仅作报告，不做任何修改。
              </p>
            </div>
            <Button onClick={handleScanExternalImages} className="w-full" variant="outline">
              <ImageUp className="mr-2 h-4 w-4" />扫描外链图片
            </Button>

            {scanState === 'error' && (
              <p className="text-xs text-red-700 dark:text-red-400">
                读取本地文章数据失败，可点击上方按钮重试。
              </p>
            )}

            {scanState === 'done' && scanResult && (
              <div className="space-y-2 text-sm">
                <p className="text-xs text-muted-foreground">
                  共扫描 {scanResult.summary.totalPosts} 篇 / {scanResult.summary.postsWithExternal} 篇含外链 /
                  共 {scanResult.summary.totalImages} 张外链图
                  （http {scanResult.summary.byKind.http}、https {scanResult.summary.byKind.https}、
                  协议相对 {scanResult.summary.byKind.protocolRelative}、
                  data URI {scanResult.summary.byKind.dataUri}）
                </p>
                {scanResult.summary.totalImages === 0 ? (
                  <p className="text-xs text-muted-foreground">未发现外链图片</p>
                ) : (
                  <div className="space-y-2">
                    {scanResult.posts
                      .filter((p) => p.images.length > 0)
                      .map((p) => (
                        <div key={p.id} className="rounded border p-2 space-y-1">
                          <p className="text-xs font-medium truncate">{p.title || p.id}</p>
                          {p.images.map((img, idx) => (
                            <div key={`${p.id}-${idx}`} className="flex items-start gap-2 text-xs">
                              {img.kind === 'dataUri' && (
                                <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                              )}
                              <span className="break-all text-muted-foreground flex-1">{img.url}</span>
                              {img.line != null && <span className="shrink-0 text-muted-foreground">第 {img.line} 行</span>}
                              <Badge
                                variant={img.kind === 'dataUri' ? 'destructive' : 'secondary'}
                                className="shrink-0"
                              >
                                {img.kind === 'dataUri' ? 'data URI（需人工确认）' : KIND_LABEL[img.kind]}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            <p className="text-xs text-muted-foreground border-t pt-2">
              本功能为只读扫描与报告，不自动抓取、不自动修改任何内容；是否处理每条外链由作者自行确认。
            </p>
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
