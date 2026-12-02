'use client';

// KbCategorySetter — 审核者给条目补 / 改栏目（志愿者及以上）。
//
// 【为什么需要它】投稿表单里的栏目是**作者**填的，而实际有大量条目投稿时没选
// （先审了再说）。审核者比作者更清楚它该归到哪个学科，所以要有一个「事后分类」的
// 入口。它只改 category_id：不碰状态、不碰正文、不顶 updatedAt（见服务层注释）。
//
// 【与 KbForm 的栏目下拉同源】选项由服务端按 kb_categories 的树传进来（与投稿表单
// 共用 `listKbCategoryOptions()` 的结果），所以两处的分类体系永远是同一套。
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import ExpandSelect, {
  type ExpandSelectGroup,
  type ExpandSelectOption,
} from '@/app/components/ExpandSelect';

export interface KbCategoryOption {
  id: number;
  name: string;
  icon?: string | null;
  children: { id: number; name: string; icon?: string | null }[];
}

export default function KbCategorySetter({
  id,
  categories,
  currentCategoryId,
}: {
  id: string;
  categories: KbCategoryOption[];
  /** 当前栏目；null = 未分类。 */
  currentCategoryId: number | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState(String(currentCategoryId ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo<ExpandSelectGroup[]>(() => {
    // 第一项是「未分类」：清空分类也是正当操作（挂错栏目要能改回来）。
    const options: ExpandSelectOption[] = [{ value: '', label: '未分类' }];
    for (const category of categories) {
      options.push({
        value: String(category.id),
        label: category.icon ? `${category.icon} ${category.name}` : category.name,
      });
      for (const child of category.children) {
        options.push({
          value: String(child.id),
          label: child.icon ? `${child.icon} ${child.name}` : child.name,
          depth: 1,
        });
      }
    }
    return [{ options }];
  }, [categories]);

  const label = groups[0].options.find((option) => option.value === value)?.label ?? '未分类';

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/kb/${id}/category`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ category_id: value === '' ? null : Number(value) }),
      });
      const data = (await res.json().catch(() => null)) as
        | { code?: number; message?: string }
        | null;
      if (!res.ok || !data || data.code !== 200) {
        setError(data?.message || '保存失败，请稍后重试');
        return;
      }
      router.refresh();
    } catch {
      setError('网络错误，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="kb-category-setter">
      <label className="form-label" htmlFor={`kb-category-${id}`}>
        栏目
      </label>
      <div className="kb-category-setter__row">
        <ExpandSelect
          id={`kb-category-${id}`}
          name="kbCategory"
          value={value}
          onChange={setValue}
          groups={groups}
          ariaLabel={`栏目：${label}`}
        />
        <button
          type="button"
          className="button button-primary"
          onClick={save}
          disabled={busy || value === String(currentCategoryId ?? '')}
        >
          {busy ? '保存中…' : '保存栏目'}
        </button>
      </div>
      <span className="form-hint text-muted">
        仅调整分类：不改状态、不改正文，也不会把条目顶到目录最前面。
      </span>
      {error && (
        <p className="form-hint" role="alert" style={{ color: 'var(--color-warning-primary)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
