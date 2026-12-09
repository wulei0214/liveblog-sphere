/**
 * 评论区（重写：对接 /api/posts/:id/comments）
 *
 * 规则由服务端保证：仅 active 成员可评论、最多一级回复、作者身份来自会话。
 * 评论最少 10 个字（规格 7.2 / 2026-12-09 A-04）：前端实时计数并拦截，服务端 zod 同步校验。
 * 前端只做呈现与本地状态更新。
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { Loader2, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { api, type ApiComment } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

/** 评论最少字数（空白字符不计入） */
const COMMENT_MIN = 10;

interface CommentSectionProps {
  postId: string;
  initialComments: ApiComment[];
  canComment: boolean;
  currentUserId: string | null;
}

type CommentNode = ApiComment & { children: ApiComment[] };

/** 把扁平列表组装成一级回复树 */
const buildTree = (flat: ApiComment[]): CommentNode[] => {
  const nodes = new Map<string, CommentNode>();
  const roots: CommentNode[] = [];

  for (const item of flat) nodes.set(item.id, { ...item, children: [] });
  for (const node of nodes.values()) {
    if (node.parent_id && nodes.has(node.parent_id)) {
      nodes.get(node.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots.sort((a, b) => a.created_at.localeCompare(b.created_at));
};

const CommentSection: React.FC<CommentSectionProps> = ({
  postId,
  initialComments,
  canComment,
  currentUserId,
}) => {
  const { toast } = useToast();
  const [comments, setComments] = useState<ApiComment[]>(initialComments);
  const [content, setContent] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const tree = buildTree(comments);

  /** 有效字数：去掉全部空白字符后（与验收标准「空白字符不计入」一致） */
  const validLen = content.replace(/\s/g, '').length;
  const canSubmitComment = validLen >= COMMENT_MIN;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = content.trim();
    if (trimmed.replace(/\s/g, '').length < COMMENT_MIN) {
      toast({ title: `评论至少 ${COMMENT_MIN} 个字`, variant: 'destructive' });
      return;
    }
    if (submitting) return;

    setSubmitting(true);
    try {
      const created = await api.comments.create(postId, {
        content: trimmed,
        parentId: replyTo,
      });
      // 用返回的 id 与时间补一条本地记录，避免整页重取
      setComments((prev) => [
        ...prev,
        {
          id: created.id,
          post_id: postId,
          parent_id: replyTo,
          content: trimmed,
          created_at: created.createdAt,
          edited_at: null,
          author_id: currentUserId ?? '',
          author_username: '你',
          author_display_name: null,
        },
      ]);
      setContent('');
      setReplyTo(null);
      toast({ title: '评论已发布' });
    } catch (err) {
      toast({
        title: '评论失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('确定删除这条评论？')) return;
    try {
      await api.comments.remove(id);
      setComments((prev) => prev.filter((c) => c.id !== id));
      toast({ title: '评论已删除' });
    } catch (err) {
      toast({
        title: '删除失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    }
  };

  /** 是否在 15 分钟编辑窗口内 */
  const withinEditWindow = (createdAt: string): boolean =>
    Date.now() - new Date(createdAt).getTime() <= 15 * 60_000;

  const startEdit = (node: ApiComment) => {
    setEditingId(node.id);
    setEditText(node.content);
  };

  const saveEdit = async (id: string) => {
    const trimmed = editText.trim();
    if (!trimmed) {
      toast({ title: '评论内容不能为空', variant: 'destructive' });
      return;
    }
    setSavingEdit(true);
    try {
      await api.comments.update(id, trimmed);
      setComments((prev) =>
        prev.map((c) => (c.id === id ? { ...c, content: trimmed, edited_at: new Date().toISOString() } : c))
      );
      setEditingId(null);
      toast({ title: '评论已更新' });
    } catch (err) {
      toast({
        title: '更新失败',
        description: err instanceof Error ? err.message : '请稍后重试',
        variant: 'destructive',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const renderItem = (node: CommentNode, depth: number) => {
  const isMine = currentUserId === node.author_id;
  const canEdit = isMine && !node.edited_at && withinEditWindow(node.created_at);
  return (
    <div key={node.id} className={depth > 0 ? 'ml-6 border-l border-border pl-5' : ''}>
      <div className="flex items-baseline gap-2.5">
        <span className="text-sm font-medium">
          {node.author_display_name || node.author_username}
        </span>
        <time className="text-xs text-muted-foreground">
          {formatDistanceToNow(new Date(node.created_at), { addSuffix: true, locale: zhCN })}
        </time>
        {node.edited_at && (
          <span className="text-xs text-muted-foreground">已编辑</span>
        )}
        {isMine && (
          <span className="ml-auto flex items-center gap-1">
            {canEdit && editingId !== node.id && (
              <button
                type="button"
                onClick={() => startEdit(node)}
                className="rounded p-1 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                aria-label="编辑评论"
              >
                <Pencil size={13} />
              </button>
            )}
            <button
              type="button"
              onClick={() => remove(node.id)}
              className="rounded p-1 text-muted-foreground transition hover:bg-secondary hover:text-destructive"
              aria-label="删除评论"
            >
              <Trash2 size={13} />
            </button>
          </span>
        )}
      </div>
      {editingId === node.id ? (
        <div className="mt-2">
          <textarea
            value={editText}
            onChange={(e) => setEditText(e.target.value.slice(0, 4000))}
            rows={3}
            maxLength={4000}
            className="w-full resize-y rounded-xl border border-input bg-card p-3 text-[15px] leading-relaxed outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="rounded-full border border-border px-4 py-1.5 text-xs transition hover:bg-secondary"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void saveEdit(node.id)}
              disabled={savingEdit || !editText.trim()}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
            >
              {savingEdit && <Loader2 size={12} className="animate-spin" />}
              保存
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-relaxed text-foreground/85">
          {node.content}
        </p>
      )}
      {depth === 0 && canComment && (
        <button
          type="button"
          onClick={() => setReplyTo(replyTo === node.id ? null : node.id)}
          className="mt-2 text-xs text-muted-foreground transition hover:text-primary"
        >
          {replyTo === node.id ? '取消回复' : '回复'}
        </button>
      )}
      {node.children.length > 0 && (
        <div className="mt-4 space-y-4">
          {node.children.map((child) =>
            renderItem({ ...child, children: [] } as CommentNode, depth + 1)
          )}
        </div>
      )}
    </div>
  );
  };

  return (
    <section aria-label="评论">
      <h2 className="mb-6 flex items-center gap-2 text-lg font-semibold">
        <MessageSquare size={17} className="text-muted-foreground" />
        评论
        {comments.length > 0 && (
          <span className="text-sm font-normal text-muted-foreground">（{comments.length}）</span>
        )}
      </h2>

      {tree.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">还没有评论，来说点什么吧。</p>
      ) : (
        <div className="space-y-6">{tree.map((node) => renderItem(node, 0))}</div>
      )}

      <div className="mt-10 border-t border-border pt-8">
        {canComment ? (
          <form onSubmit={submit}>
            {replyTo && (
              <p className="mb-2 text-xs text-muted-foreground">
                正在回复某条评论
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="ml-2 text-primary hover:underline"
                >
                  取消
                </button>
              </p>
            )}
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={4}
              maxLength={4000}
              placeholder="写下你的看法…（至少 10 个字）"
              className="w-full resize-y rounded-xl border border-input bg-card p-4 text-[15px] leading-relaxed outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <div className="mt-3 flex items-center justify-between">
              <span
                aria-live="polite"
                className={`text-xs ${
                  content.length === 0
                    ? 'text-muted-foreground'
                    : canSubmitComment
                      ? 'text-emerald-600'
                      : 'text-muted-foreground'
                }`}
              >
                {validLen} / {COMMENT_MIN} 字起{canSubmitComment ? ' ✓' : ''}
              </span>
              <button
                type="submit"
                disabled={!canSubmitComment || submitting}
                className="flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting && <Loader2 size={15} className="animate-spin" />}
                发表评论
              </button>
            </div>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            只有
            <Link to="/login" className="mx-1 text-primary hover:underline">
              登录
            </Link>
            并成为有效成员后才能评论。
          </p>
        )}
      </div>
    </section>
  );
};

export default CommentSection;