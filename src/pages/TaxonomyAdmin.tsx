/**
 * 分类与标签管理（M1-03，仅管理员）
 *
 * 交互：两栏（分类 / 标签），每栏可新增、改名、删除。
 * 删除有引用保护的会返回 409 并在提示中说明原因。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, type ApiTaxonomy } from '@/lib/api';
import { useToast } from '@/hooks/use-toast';
import Navbar from '@/components/Navbar';

type Kind = 'categories' | 'tags';

const TaxonomyAdmin = () => {
  const { toast } = useToast();
  const [data, setData] = useState<ApiTaxonomy>({ categories: [], tags: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState('');
  const [newSlug, setNewSlug] = useState('');
  const [kind, setKind] = useState<Kind>('categories');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.members.taxonomy());
    } catch {
      toast({ title: '加载失败', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!newName.trim() || !newSlug.trim()) return;
    setBusy(true);
    try {
      if (kind === 'categories') {
        await api.taxonomyAdmin.createCategory({ name: newName.trim(), slug: newSlug.trim() });
      } else {
        await api.taxonomyAdmin.createTag({ name: newName.trim(), slug: newSlug.trim() });
      }
      toast({ title: '已创建' });
      setNewName('');
      setNewSlug('');
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : '创建失败',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (target: Kind, id: string) => {
    if (!window.confirm('确定删除？')) return;
    setBusy(true);
    try {
      if (target === 'categories') await api.taxonomyAdmin.deleteCategory(id);
      else await api.taxonomyAdmin.deleteTag(id);
      toast({ title: '已删除' });
      await load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : '删除失败',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const row = (target: Kind) => {
    const items = data[target];
    return (
      <div className="divide-y divide-border rounded-[1.125rem] border border-border">
        {items.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">还没有内容</p>
        ) : (
          items.map((item) => (
            <div key={item.id} className="flex items-center gap-3 px-5 py-3">
              <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
              <code className="shrink-0 text-sm text-muted-foreground">{item.slug}</code>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete(target, item.id)}
                className="shrink-0 rounded-full p-1.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                aria-label="删除"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))
        )}
      </div>
    );
  };

  return (
    <>
      <Navbar />
      <main className="mx-auto w-full max-w-3xl px-6 pb-20 pt-24 sm:px-8">
        <header className="mb-9">
          <Link to="/admin" className="mb-4 inline-block text-sm text-muted-foreground hover:text-foreground">
            返回管理
          </Link>
          <h1 className="text-[2rem] font-semibold tracking-tight">分类与标签</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            预置内容，成员只能关联已有项。
          </p>
        </header>

        {/* 新增表单 */}
        <form onSubmit={handleCreate} className="mb-10 space-y-3">
          <div className="flex gap-2">
            {(['categories', 'tags'] as Kind[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setKind(item)}
                className={`rounded-full px-4 py-1.5 text-sm transition ${
                  kind === item
                    ? 'bg-foreground text-background'
                    : 'bg-secondary text-muted-foreground hover:text-foreground'
                }`}
              >
                {item === 'categories' ? '分类' : '标签'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="名称"
              maxLength={40}
              className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-card px-4 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <input
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
              placeholder="slug（小写字母）"
              maxLength={60}
              className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-card px-4 text-sm outline-none transition focus:border-primary/50 focus:ring-4 focus:ring-primary/10"
            />
            <button
              type="submit"
              disabled={busy || !newName.trim() || !newSlug.trim()}
              className="inline-flex h-11 items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-40"
            >
              <Plus size={15} />
              新增
            </button>
          </div>
        </form>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="grid gap-8 sm:grid-cols-2">
            <section>
              <h2 className="mb-3 text-sm font-medium">分类</h2>
              {row('categories')}
            </section>
            <section>
              <h2 className="mb-3 text-sm font-medium">标签</h2>
              {row('tags')}
            </section>
          </div>
        )}
      </main>
    </>
  );
};

export default TaxonomyAdmin;