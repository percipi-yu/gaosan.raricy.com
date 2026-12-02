'use client';

// ─────────────────────────────────────────────────────────────────────────────
// AdminKbCategoryEditor — 知识库栏目的增删改（站长）
//
// 与 AdminCategoryEditor（博客栏目）**刻意分成两个组件**：那边每行带着四个发文规则开关，
// 知识库这棵树一个都没有（它只回答「这条知识属于哪个学科」）。合成一个组件就得在各处
// 判「这是哪棵树」，而漏判的症状是给知识库栏目改出一个只有博客才认的开关。
//
// 版式沿用同一族类名（.admin-category-list / .admin-category-row / 弹窗），所以不需要
// 任何新样式 —— 两页看起来必须是同一套管理端。
//
// 写操作走 /api/admin/kb-categories（站长专属），成功后 router.refresh() 重拉服务端数据。
// ─────────────────────────────────────────────────────────────────────────────

import { Fragment, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { FolderOpen } from 'lucide-react';
import AdminEmpty from './AdminEmpty';
import AdminPageHeader from './AdminPageHeader';
import AdminPick from './AdminPick';

interface KbCategoryNode {
  id: number;
  name: string;
  slug: string;
  description: string;
  icon: string;
  parent_id: number | null;
  sort_order: number;
  is_active: boolean;
  entry_count: number;
  child_count: number;
  children?: KbCategoryNode[];
}

interface ParentOption {
  id: number;
  name: string;
  icon?: string;
}

interface Props {
  initialCategories: KbCategoryNode[];
  initialParents: ParentOption[];
}

interface FormState {
  id: number | null; // null = 新建
  name: string;
  slug: string;
  description: string;
  icon: string;
  parentId: string; // '' = 根栏目
  sortOrder: string;
  isActive: boolean;
  /** 已有条目/子栏目 → slug 是既有链接的标识，不许改 */
  slugLocked: boolean;
}

const emptyForm = (parentId = ''): FormState => ({
  id: null,
  name: '',
  slug: '',
  description: '',
  icon: '',
  parentId,
  sortOrder: '0',
  isActive: true,
  slugLocked: false,
});

const toForm = (c: KbCategoryNode): FormState => ({
  id: c.id,
  name: c.name,
  slug: c.slug,
  description: c.description,
  icon: c.icon,
  parentId: c.parent_id != null ? String(c.parent_id) : '',
  sortOrder: String(c.sort_order),
  isActive: c.is_active,
  slugLocked: c.entry_count > 0 || c.child_count > 0,
});

export default function AdminKbCategoryEditor({ initialCategories, initialParents }: Props) {
  const router = useRouter();
  const [form, setForm] = useState<FormState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toast = (msg: string, type: 'success' | 'error' | 'info' = 'info') => {
    const w = window as unknown as { showToast?: (m: string, t: string) => void };
    if (w.showToast) w.showToast(msg, type);
  };

  async function save() {
    if (!form) return;
    setError('');
    if (!form.slugLocked) {
      const s = form.slug.trim().toLowerCase();
      if (!s) {
        setError('slug 不能为空');
        return;
      }
      // 与服务端同一条规则（客户端只是提前给提示，服务端仍会复核）
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)) {
        setError('slug 只能由小写字母、数字和连字符（-）组成');
        return;
      }
    }
    setBusy(true);
    try {
      const payload = {
        name: form.name,
        // 已有条目时服务端也允许传，但为免「看起来改了却没生效」，锁定时干脆不传。
        ...(form.slugLocked ? {} : { slug: form.slug }),
        description: form.description,
        icon: form.icon,
        parentId: form.parentId === '' ? null : Number(form.parentId),
        sortOrder: Number(form.sortOrder) || 0,
        isActive: form.isActive,
      };
      const url = form.id == null ? '/api/admin/kb-categories' : `/api/admin/kb-categories/${form.id}`;
      const res = await fetch(url, {
        method: form.id == null ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.code === 200) {
        toast(form.id == null ? '栏目已创建' : '栏目已更新', 'success');
        setForm(null);
        router.refresh();
      } else {
        setError(data.message || '操作失败');
      }
    } catch {
      setError('网络错误');
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(c: KbCategoryNode) {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/kb-categories/${c.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'toggle-active' }),
      });
      const data = await res.json();
      if (data.code === 200) {
        toast('状态已更新', 'success');
        router.refresh();
      } else {
        toast(data.message || '操作失败', 'error');
      }
    } catch {
      toast('网络错误', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove(c: KbCategoryNode) {
    if (c.child_count > 0) {
      toast(`无法删除，该栏目下还有 ${c.child_count} 个子栏目`, 'error');
      return;
    }
    if (c.entry_count > 0) {
      toast(`无法删除，该栏目下还有 ${c.entry_count} 条知识`, 'error');
      return;
    }
    if (!window.confirm(`确定删除栏目「${c.name}」？此操作不可撤销。`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/kb-categories/${c.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (data.code === 200) {
        toast('栏目已删除', 'success');
        router.refresh();
      } else {
        toast(data.message || '删除失败', 'error');
      }
    } catch {
      toast('网络错误', 'error');
    } finally {
      setBusy(false);
    }
  }

  const renderRow = (c: KbCategoryNode, child: boolean, index: number) => (
    <article
      key={c.id}
      className={`article-card admin-category-row${child ? ' admin-category-row--child' : ''}${
        c.is_active ? '' : ' is-inactive'
      }`}
      data-kb-category-id={c.id}
      style={{ '--i': index } as CSSProperties}
    >
      <div className="admin-category-row__main">
        <div className="admin-category-row__headline">
          <h2 className="article-card__title admin-category-row__title">
            {c.icon ? (
              <span className="admin-category-row__glyph" aria-hidden="true">
                {c.icon}
              </span>
            ) : null}
            {c.name}
          </h2>
          <code className="admin-category-row__code">{c.slug}</code>
          <div className="admin-category-row__chips">
            {!c.is_active && <span className="admin-chip admin-chip--warning">已停用</span>}
          </div>
        </div>

        <div className="admin-category-row__meta">
          <span className="admin-category-row__stat">
            <span className="numeric">{c.entry_count}</span> 条知识
          </span>
          {!child && (
            <span className="admin-category-row__stat">
              <span className="numeric">{c.child_count}</span> 个子栏目
            </span>
          )}
          {c.description && <span className="admin-category-row__desc">{c.description}</span>}
        </div>
      </div>

      <div className="admin-category-row__actions">
        <div className="admin-category-row__buttons">
          <button
            type="button"
            className="admin-category-row__btn"
            disabled={busy}
            onClick={() => {
              setError('');
              setForm(toForm(c));
            }}
          >
            编辑
          </button>
          <button
            type="button"
            className="admin-category-row__btn"
            disabled={busy}
            onClick={() => toggleActive(c)}
          >
            {c.is_active ? '停用' : '启用'}
          </button>
          <button
            type="button"
            className="admin-category-row__btn admin-category-row__btn--danger"
            disabled={busy || c.entry_count > 0 || c.child_count > 0}
            title={
              c.entry_count > 0
                ? '该栏目下仍有知识'
                : c.child_count > 0
                  ? '该栏目下仍有子栏目'
                  : ''
            }
            onClick={() => remove(c)}
          >
            删除
          </button>
        </div>
      </div>
    </article>
  );

  return (
    <>
      <AdminPageHeader
        eyebrow={
          <>
            <FolderOpen aria-hidden="true" />
            内容结构
          </>
        }
        title="知识库栏目"
        subtitle="管理知识库的两级学科分类。停用的栏目不再出现在投稿选项与目录筛选里，存量条目照常显示。"
        actions={
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => {
              setError('');
              setForm(emptyForm());
            }}
          >
            + 新建栏目
          </button>
        }
      />

      <div className="admin-category-list">
        {initialCategories.length === 0 && (
          <AdminEmpty
            icon={FolderOpen}
            title="暂无栏目"
            description="创建第一个学科分类，投稿与目录筛选会立刻用上它。"
          />
        )}
        {initialCategories.map((root, i) => (
          <Fragment key={root.id}>
            {renderRow(root, false, i)}
            {(root.children ?? []).map((c) => renderRow(c, true, i))}
          </Fragment>
        ))}
      </div>

      {form && (
        <div className="modal-overlay show" onClick={() => !busy && setForm(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header">
                <h3 className="modal-title">{form.id == null ? '新建栏目' : '编辑栏目'}</h3>
                <button
                  type="button"
                  className="btn-close"
                  aria-label="关闭"
                  disabled={busy}
                  onClick={() => setForm(null)}
                />
              </div>
              <div className="modal-body">
                <div className="admin-cat-form">
                  <div className="form-group">
                    <label className="form-label">名称</label>
                    <input
                      className="form-control"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">slug（唯一，进目录筛选的查询串）</label>
                    <input
                      className="form-control"
                      value={form.slug}
                      disabled={form.slugLocked}
                      onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    />
                    {form.slugLocked && (
                      <small className="admin-cat-hint">
                        该栏目已有知识或子栏目，slug 不可修改（既有筛选链接会断）
                      </small>
                    )}
                  </div>
                  <div className="form-group">
                    <label className="form-label">父栏目</label>
                    <select
                      className="form-select"
                      value={form.parentId}
                      onChange={(e) => setForm({ ...form, parentId: e.target.value })}
                    >
                      <option value="">（根栏目）</option>
                      {initialParents
                        .filter((p) => p.id !== form.id)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.icon ? `${p.icon} ${p.name}` : p.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">图标（可选）</label>
                    <input
                      className="form-control"
                      value={form.icon}
                      onChange={(e) => setForm({ ...form, icon: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">排序权重</label>
                    <input
                      type="number"
                      className="form-control"
                      value={form.sortOrder}
                      onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">描述（可选）</label>
                    <input
                      className="form-control"
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                    />
                  </div>
                </div>

                <div className="admin-cat-picks">
                  <div
                    className="admin-pick-row"
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('.admin-pick')) return;
                      setForm({ ...form, isActive: !form.isActive });
                    }}
                  >
                    <AdminPick
                      checked={form.isActive}
                      onChange={(v) => setForm({ ...form, isActive: v })}
                      label="启用"
                    />
                    <span className="admin-pick-row__label">启用</span>
                  </div>
                </div>

                {error && <p className="admin-cat-error">{error}</p>}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
                  {busy ? '保存中…' : '保存'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
