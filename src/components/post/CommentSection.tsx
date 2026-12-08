/**
 * 评论区（重写：对接 /api/posts/:id/comments）
 *
 * 规则由服务端保证：仅 active 成员可评论、最多一级回复、作者身份来自会话。
 * 前端只做呈现与本地状态更新。
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { Loader2, MessageSquare, Trash2 } from 'lucide-react';
import { api, type ApiComment } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';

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

  const tree = buildTree(comments);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = content.trim();
    if (trimmed.length < 10) {
      toast({ title: '评论至少 10 个字', variant: 'destructive' });
      return;
    }
    if (!trimmed || submitting) return;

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

  const renderItem = (node: CommentNode, depth: number) => (
    <div key={node.id} className={depth > 0 ? 'ml-6 border-l border-border pl-5' : ''}>
      <div className="flex items-baseline gap-2.5">
        <span className="text-sm font-medium">
          {node.author_display_name || node.author_username}
        </span>
        <time className="text-xs text-muted-foreground">
          {formatDistanceToNow(new Date(node.created_at), { addSuffix: true, locale: zhCN })}
        </time>
        {currentUserId === node.author_id && (
          <button
            type="button"
            onClick={() => remove(node.id)}
            className="ml-auto rounded p-1 text-muted-foreground transition hover:bg-secondary hover:text-destructive"
            aria-label="删除评论"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-relaxed text-foreground/85">
        {node.content}
      </p>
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
              placeholder="写下你的看法…"
              className="w-full resize-y rounded-xl border border-input bg-card p-4 text-[15px] leading-relaxed outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <div className="mt-3 flex items-center justify-end">
              <button
                type="submit"
                disabled={!content.trim() || submitting}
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