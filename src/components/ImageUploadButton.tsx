/**
 * 图片上传按钮（最小实现）
 *
 * 用途：封面、正文插图、头像三处共用。
 * 行为：选文件 → 上传 /api/uploads → 回调返回路径。
 */
import React, { useRef, useState } from 'react';
import { ImagePlus, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

interface ImageUploadButtonProps {
  onUploaded: (path: string) => void;
  label?: string;
  className?: string;
  accept?: string;
}

const ImageUploadButton: React.FC<ImageUploadButtonProps> = ({
  onUploaded,
  label = '上传图片',
  className = '',
  accept = 'image/jpeg,image/png,image/webp,image/gif',
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const handleChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // 前端先挡一次（后端仍会校验）
    if (file.size > 2 * 1024 * 1024) {
      toast({ title: '文件过大', description: '单张图片上限 2 MB', variant: 'destructive' });
      event.target.value = '';
      return;
    }

    setBusy(true);
    try {
      const result = await api.uploads.image(file);
      onUploaded(result.path);
      toast({ title: '上传成功' });
    } catch (err) {
      toast({
        title: '上传失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  return (
    <>
      <input ref={inputRef} type="file" accept={accept} onChange={handleChange} className="hidden" />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        className={`flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs transition hover:bg-secondary disabled:opacity-50 ${className}`}
      >
        {busy ? <Loader2 size={13} className="animate-spin" /> : <ImagePlus size={13} />}
        {busy ? '上传中…' : label}
      </button>
    </>
  );
};

export default ImageUploadButton;