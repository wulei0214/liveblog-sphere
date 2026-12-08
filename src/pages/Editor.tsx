/**
 * 写作页（Create / Edit 共用编辑器）
 *
 * 交互：
 * - 标题 + Markdown 正文 + 摘要 + 分类 + 标签
 * - 自动保存草稿（防抖 3s，仅已有 id 时）
 * - 「存草稿」/「发布」双出口
 * - 未保存离开时提示
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { ArrowLeft, Check, Eye, ImagePlus, Loader2, Pencil, Send } from 'lucide-react';
import ImageUploadButton from '@/components/ImageUploadButton';
import { api, type ApiTaxonomy } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/hooks/use-toast';

const TITLE_MAX = 200;
const BODY_MAX = 200000;

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface EditorProps {
  mode: 'create' | 'edit';
}

const Editor: React.FC<EditorProps> = ({ mode }) => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { permissions } = useAuth();
  const { toast } = useToast();

  const [postId, setPostId] = useState<string | null>(mode === 'edit' ? (id ?? null) : null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [coverPath, setCoverPath] = useState<string>('');
  const [preview, setPreview] = useState(false);
  const [categoryId, setCategoryId] = useState<string>('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [taxonomy, setTaxonomy] = useState<ApiTaxonomy>({ categories: [], tags: [] });

  const [loading, setLoading] = useState(mode === 'edit');
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const dirtyRef = useRef(false);
  const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* 分类与标签 */
  useEffect(() => {
    api.members
      .taxonomy()
      .then(setTaxonomy)
      .catch(() => setTaxonomy({ categories: [], tags: [] }));
  }, []);

  /* 编辑模式：载入文章 */
  useEffect(() => {
    if (mode !== 'edit' || !id) return;
    let cancelled = false;
    (async () => {
      try {
        const { post } = await api.posts.detail(id);
        if (cancelled) return;
        setPostId(post.id);
        setTitle(post.title);
        setBody(post.content_markdown);
        setExcerpt(post.excerpt ?? '');
        setCategoryId(post.category_id ?? '');
        setCoverPath(post.cover_image_path ?? '');
        setTagIds(post.tag_ids ?? []);
      } catch {
        toast({ title: '文章加载失败', variant: 'destructive' });
        navigate('/');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, id, navigate, toast]);

  const payload = useMemo(
    () => ({
      title: title.trim(),
      contentMarkdown: body.trim(),
      excerpt: excerpt.trim() || undefined,
      categoryId: categoryId || null,
      tagIds,
      coverImagePath: coverPath || null,
    }),
    [title, body, excerpt, categoryId, tagIds, coverPath]
  );

  const canSave = payload.title.length > 0 && payload.contentMarkdown.length > 0;

  /** 保存（覆盖已有 id 或创建新稿） */
  const save = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (!canSave || saving) return null;
      setSaving(true);
      setSaveState('saving');
      let savedId = postId;
      try {
        if (postId) {
          await api.posts.update(postId, {
            title: payload.title,
            contentMarkdown: payload.contentMarkdown,
            excerpt: payload.excerpt ?? null,
            categoryId: payload.categoryId,
            tagIds: payload.tagIds,
            coverImagePath: payload.coverImagePath,
          });
        } else {
          const created = await api.posts.create({
            title: payload.title,
            contentMarkdown: payload.contentMarkdown,
            excerpt: payload.excerpt,
            categoryId: payload.categoryId,
            tagIds: payload.tagIds,
            coverImagePath: payload.coverImagePath,
          });
          setPostId(created.id);
          savedId = created.id;
          // 用 replace 写入地址，避免刷新丢失编辑对象
          navigate(`/edit/${created.id}`, { replace: true });
        }
        dirtyRef.current = false;
        setSaveState('saved');
        setLastSavedAt(new Date());
        if (!options.silent) toast({ title: '已保存草稿' });
        return savedId;
      } catch (err) {
        setSaveState('error');
        if (!options.silent) {
          toast({
            title: '保存失败',
            description: err instanceof Error ? err.message : '请稍后重试',
            variant: 'destructive',
          });
        }
        return null;
      } finally {
        setSaving(false);
      }
    },
    [canSave, saving, postId, payload, navigate, toast]
  );

  /** 自动保存：内容变化后 3 秒 */
  const markDirty = () => {
    dirtyRef.current = true;
    setSaveState('idle');
    if (autoTimer.current) clearTimeout(autoTimer.current);
    autoTimer.current = setTimeout(() => {
      if (dirtyRef.current && canSave) void save({ silent: true });
    }, 10_000);
  };

  /* 离开提示 */
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  const handlePublish = async () => {
    const savedPostId = await save({ silent: true });
    if (!savedPostId) return;
    try {
      await api.posts.publish(savedPostId);
      toast({ title: '已发布', description: '成员现在可以看到这篇文章。' });
      navigate(`/post/${savedPostId}`);
    } catch (err) {
      toast({
        title: '发布失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    }
  };

  const toggleTag = (tagIdValue: string) => {
    setTagIds((prev) =>
      prev.includes(tagIdValue) ? prev.filter((t) => t !== tagIdValue) : [...prev, tagIdValue]
    );
    markDirty();
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!permissions.publishPosts) {
    return (
      <div className="mx-auto max-w-lg px-6 py-28 text-center">
        <h1 className="text-2xl font-semibold">没有发布权限</h1>
        <p className="mt-3 text-muted-foreground">请联系管理员为你的账号授予发布权限。</p>
      </div>
    );
  }

  const saveLabel =
    saveState === 'saving'
      ? '保存中…'
      : saveState === 'saved' && lastSavedAt
        ? `已保存 · ${lastSavedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
        : saveState === 'error'
          ? '保存失败'
          : '未保存';

  return (
    <div className="relative">
      {/* 与首页统一的文艺背景层 */}
      <div className="aurora-bg" aria-hidden />
      <div className="relative mx-auto w-full max-w-[52rem] px-6 pb-24 pt-28 sm:px-8">
      {/* 顶栏 */}
      <div className="mb-10 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="flex items-center gap-1.5 text-sm text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft size={15} /> 返回
        </button>

        <div className="flex items-center gap-3">
          <span
            className={`hidden text-xs sm:inline ${
              saveState === 'error' ? 'text-destructive' : 'text-muted-foreground'
            }`}
            aria-live="polite"
          >
            {saveLabel}
          </span>
          <button
            type="button"
            onClick={() => setPreview((v) => !v)}
            className="flex items-center gap-1.5 rounded-full border border-border bg-background/60 px-4 py-2 text-sm backdrop-blur transition hover:bg-secondary"
          >
            {preview ? <Pencil size={15} /> : <Eye size={15} />}
            {preview ? '继续写' : '预览'}
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!canSave || saving}
            className="rounded-full border border-border bg-background/60 px-4 py-2 text-sm backdrop-blur transition hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
          >
            存草稿
          </button>
          <button
            type="button"
            onClick={handlePublish}
            disabled={!canSave || saving}
            className="flex items-center gap-1.5 rounded-full bg-primary px-5 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            发布
          </button>
        </div>
      </div>

      {/* 眉头行：与首页 eyebrow 节奏一致 */}
      <p className="section-eyebrow">
        <span className="text-foreground/80">{mode === 'edit' ? '编辑' : '新文章'}</span>
      </p>

      {/* 标题 */}
      <input
        value={title}
        onChange={(e) => {
          setTitle(e.target.value.slice(0, TITLE_MAX));
          markDirty();
        }}
        placeholder="标题"
        className="text-display mt-2 w-full border-0 bg-transparent outline-none placeholder:text-muted-foreground/40"
        maxLength={TITLE_MAX}
      />

      {/* 封面 */}
      <div className="mt-6">
        {coverPath ? (
          <div className="relative overflow-hidden rounded-[1.125rem]">
            <img src={coverPath} alt="封面" className="aspect-[16/7] w-full object-cover" />
            <button
              type="button"
              onClick={() => {
                setCoverPath('');
                markDirty();
              }}
              className="absolute right-3 top-3 rounded-full bg-background/90 px-3 py-1.5 text-xs backdrop-blur transition hover:bg-background"
            >
              移除封面
            </button>
          </div>
        ) : (
          <ImageUploadButton
            label="添加封面"
            onUploaded={(path) => {
              setCoverPath(path);
              markDirty();
            }}
          />
        )}
      </div>

      {/* 正文 */}
      <div className="mt-8 flex items-center gap-2">
        <ImageUploadButton
          label="插入图片"
          onUploaded={(path) => {
            // 在光标处插入 Markdown 图片语法
            const syntax = `\n![图片](${path})\n`;
            setBody((prev) => prev + syntax);
            markDirty();
          }}
        />
      </div>

      {preview ? (
        <div className="prose card-apple mt-8 min-h-[30rem] p-8">
          {body.trim() ? <ReactMarkdown>{body}</ReactMarkdown> : (
            <p className="text-sm text-muted-foreground">正文还是空的</p>
          )}
        </div>
      ) : (
        <textarea
          value={body}
          onChange={(e) => {
            setBody(e.target.value.slice(0, BODY_MAX));
            markDirty();
          }}
          placeholder="用 Markdown 写正文…# 标题、**加粗**、- 列表、> 引用"
          rows={22}
          className="mt-4 w-full resize-y border-0 bg-transparent font-mono text-[15px] leading-[1.8] outline-none placeholder:text-muted-foreground/40"
          maxLength={BODY_MAX}
        />
      )}

      <hr className="my-10 border-border" />

      {/* 元信息 */}
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <label htmlFor="excerpt" className="mb-1.5 block text-sm font-medium">
            摘要 <span className="font-normal text-muted-foreground">（可选）</span>
          </label>
          <textarea
            id="excerpt"
            value={excerpt}
            onChange={(e) => {
              setExcerpt(e.target.value.slice(0, 300));
              markDirty();
            }}
            rows={3}
            maxLength={300}
            placeholder="列表与搜索中显示的简短介绍"
            className="w-full resize-y rounded-xl border border-input bg-card p-3 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
          />
        </div>

        <div>
          <label htmlFor="category" className="mb-1.5 block text-sm font-medium">
            分类
          </label>
          <select
            id="category"
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              markDirty();
            }}
            className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm outline-none transition focus:border-primary/50"
          >
            <option value="">不分类</option>
            {taxonomy.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {taxonomy.tags.length > 0 && (
            <>
              <p className="mb-2 mt-6 text-sm font-medium">标签</p>
              <div className="flex flex-wrap gap-2">
                {taxonomy.tags.map((t) => {
                  const active = tagIds.includes(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleTag(t.id)}
                      className={`rounded-full px-3 py-1.5 text-xs transition ${
                        active
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-secondary text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {active && <Check size={11} className="mr-1 inline" />}
                      {t.name}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
      </div>
    </div>
  );
};

export default Editor;