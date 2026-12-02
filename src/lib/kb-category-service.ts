// ─────────────────────────────────────────────────────────────────────────────
// kb-category-service.ts — 知识库栏目（`kb_categories`）的管理端读写口
//
// 【与 admin-category-service 的关系】两份**不合并**：博客的 categories 树带四个
// 文章分区开关（不进全部 / 仅管理员发文 / 发文通知 / 专注隐藏），知识库那棵树一个都没有
// （它只是「这条知识属于哪个学科」）。共用一张表时那些开关对知识库全是死列；
// 合并服务层则会让「加一个博客规则」同时出现在知识库的表单上。
//
// 【谁在用】/api/admin/kb-categories（站长专属，与 /admin/categories 同档）与
// 知识库投稿 / 审核 / 目录筛选（只读，见 kb-service.listKbCategoryOptions）。
//
// 【层级只有两层】根栏目 + 子栏目。`listKbCategoryOptions` 只取两层、目录筛选也只展开
// 一层子栏目，所以这里**必须**拒绝把子栏目再挂子栏目 —— 否则会长出一批永远不生效的分类。
//
// 【删除 vs 停用】有条目引用就不许删（会把条目变成孤儿分类）；要下线就停用：
// 停用后不进投稿选项、不进目录筛选，但存量条目的分类名照常显示。
//
// 时间戳一律 nowForDb()（本库语义 = UTC+8 墙上时间贴 Z，见 db-time.ts）。
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db';
import { nowForDb } from './db-time';

/** 名称与 slug 的上限（与 blogs 的 categories 同量级；slug 还要进 URL 查询串）。 */
export const KB_CATEGORY_NAME_MAX = 20;
export const KB_CATEGORY_SLUG_MAX = 40;
export const KB_CATEGORY_DESCRIPTION_MAX = 200;
export const KB_CATEGORY_ICON_MAX = 8;

/** slug 形态：小写字母 / 数字 / 连字符（与 admin-category-service 同一条规则）。 */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface KbCategoryAdminRow {
  id: number;
  name: string;
  slug: string;
  description: string;
  icon: string;
  parent_id: number | null;
  sort_order: number;
  is_active: boolean;
  /** 该栏目下的知识条目数（不含已软删）。 */
  entry_count: number;
  child_count: number;
  children?: KbCategoryAdminRow[];
}

export type KbCategoryResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** 管理端列表：两层树 + 条目计数（停用的也列出来 —— 否则停用后就再也点不回去了）。 */
export async function listKbCategoriesTree(): Promise<KbCategoryAdminRow[]> {
  const rows = await prisma.kbCategory.findMany({
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      icon: true,
      parentId: true,
      sortOrder: true,
      isActive: true,
      _count: {
        select: {
          entries: { where: { deletedAt: null } },
          children: true,
        },
      },
    },
  });

  const toRow = (r: (typeof rows)[number]): KbCategoryAdminRow => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    description: r.description ?? '',
    icon: r.icon ?? '',
    parent_id: r.parentId,
    sort_order: r.sortOrder ?? 0,
    is_active: r.isActive ?? true,
    entry_count: r._count.entries,
    child_count: r._count.children,
  });

  const byParent = new Map<number | null, KbCategoryAdminRow[]>();
  for (const r of rows) {
    const list = byParent.get(r.parentId) ?? [];
    list.push(toRow(r));
    byParent.set(r.parentId, list);
  }
  // 只回两层：根 + 直接子级。第三层（脏数据）会落到 byParent 里但没人挂 —— 那时它
  // 在列表里不可见，所以根本不该允许它被建出来（见 createKbCategory 的 parentId 校验）。
  return (byParent.get(null) ?? []).map((root) => ({
    ...root,
    children: byParent.get(root.id) ?? [],
  }));
}

function normalizeName(raw: unknown): string | null {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v || v.length > KB_CATEGORY_NAME_MAX) return null;
  return v;
}

function normalizeSlug(raw: unknown): string | null {
  // **不做大小写归一**（与 admin-category-service 同一条）：把 `Math` 静默存成 `math`
  // 会让用户在目录 URL 里看到一串不是自己写的字符。不合形态就直接报错，让他改。
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v || v.length > KB_CATEGORY_SLUG_MAX) return null;
  return SLUG_RE.test(v) ? v : null;
}

/**
 * 父栏目解析：null = 根；否则必须是**已存在的根栏目**（不能挂在子栏目下，理由见文件头）。
 */
async function normalizeParentId(raw: unknown, selfId: number | null = null): Promise<number | null | 'bad'> {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = typeof raw === 'number' ? raw : Number.parseInt(String(raw), 10);
  if (!Number.isInteger(id) || id <= 0) return 'bad';
  if (selfId != null && id === selfId) return 'bad';
  const parent = await prisma.kbCategory.findFirst({
    where: { id },
    select: { id: true, parentId: true },
  });
  if (!parent || parent.parentId !== null) return 'bad';
  return parent.id;
}

/** 新建栏目。slug 撞车（唯一索引）折成一句人话，不冒 500。 */
export async function createKbCategory(input: {
  name: unknown;
  slug: unknown;
  description?: unknown;
  icon?: unknown;
  parentId?: unknown;
  sortOrder?: unknown;
  isActive?: unknown;
}): Promise<KbCategoryResult<KbCategoryAdminRow>> {
  const name = normalizeName(input.name);
  if (!name) return { ok: false, message: `名称不能为空且不超过 ${KB_CATEGORY_NAME_MAX} 字` };
  const slug = normalizeSlug(input.slug);
  if (!slug) return { ok: false, message: 'slug 只能由小写字母、数字和连字符（-）组成' };

  const parentId = await normalizeParentId(input.parentId);
  if (parentId === 'bad') return { ok: false, message: '父栏目不存在，或它自己就是子栏目（只支持两级）' };

  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > KB_CATEGORY_DESCRIPTION_MAX) return { ok: false, message: '描述过长' };
  const icon = typeof input.icon === 'string' ? input.icon.trim() : '';
  if (icon.length > KB_CATEGORY_ICON_MAX) return { ok: false, message: '图标过长' };
  const sortOrder = Number.isFinite(Number(input.sortOrder)) ? Number(input.sortOrder) : 0;
  const isActive = input.isActive === undefined ? true : !!input.isActive;

  try {
    const row = await prisma.kbCategory.create({
      data: { name, slug, description, icon, parentId, sortOrder, isActive, createdAt: nowForDb() },
    });
    return {
      ok: true,
      data: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description ?? '',
        icon: row.icon ?? '',
        parent_id: row.parentId,
        sort_order: row.sortOrder ?? 0,
        is_active: row.isActive ?? true,
        entry_count: 0,
        child_count: 0,
      },
    };
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'P2002') {
      return { ok: false, message: `slug「${slug}」已被占用` };
    }
    throw e;
  }
}

/** 改栏目（名称 / slug / 父栏目 / 描述 / 图标 / 排序 / 启用）。只写传进来的字段。 */
export async function updateKbCategory(
  id: number,
  patch: {
    name?: unknown;
    slug?: unknown;
    description?: unknown;
    icon?: unknown;
    parentId?: unknown;
    sortOrder?: unknown;
    isActive?: unknown;
  }
): Promise<KbCategoryResult<KbCategoryAdminRow>> {
  const existing = await prisma.kbCategory.findUnique({
    where: { id },
    select: { id: true, parentId: true },
  });
  if (!existing) return { ok: false, message: '栏目不存在' };

  const data: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const name = normalizeName(patch.name);
    if (!name) return { ok: false, message: `名称不能为空且不超过 ${KB_CATEGORY_NAME_MAX} 字` };
    data.name = name;
  }
  if (patch.slug !== undefined) {
    const slug = normalizeSlug(patch.slug);
    if (!slug) return { ok: false, message: 'slug 只能由小写字母、数字和连字符（-）组成' };
    data.slug = slug;
  }
  if (patch.description !== undefined) {
    const v = typeof patch.description === 'string' ? patch.description.trim() : '';
    if (v.length > KB_CATEGORY_DESCRIPTION_MAX) return { ok: false, message: '描述过长' };
    data.description = v;
  }
  if (patch.icon !== undefined) {
    const v = typeof patch.icon === 'string' ? patch.icon.trim() : '';
    if (v.length > KB_CATEGORY_ICON_MAX) return { ok: false, message: '图标过长' };
    data.icon = v;
  }
  if (patch.sortOrder !== undefined) {
    data.sortOrder = Number.isFinite(Number(patch.sortOrder)) ? Number(patch.sortOrder) : 0;
  }
  if (patch.isActive !== undefined) data.isActive = !!patch.isActive;
  if (patch.parentId !== undefined) {
    const parentId = await normalizeParentId(patch.parentId, id);
    if (parentId === 'bad') return { ok: false, message: '父栏目不存在，或它自己就是子栏目（只支持两级）' };
    // 自己已经有子栏目时不能再变成子栏目：那会造出第三层。
    const childCount = await prisma.kbCategory.count({ where: { parentId: id } });
    if (parentId !== null && childCount > 0) {
      return { ok: false, message: '该栏目下还有子栏目，不能挂到别的栏目下' };
    }
    data.parentId = parentId;
  }

  if (Object.keys(data).length === 0) return { ok: false, message: '没有要改的字段' };

  try {
    const row = await prisma.kbCategory.update({ where: { id }, data });
    const [entryCount, childCount] = await Promise.all([
      prisma.kbEntry.count({ where: { categoryId: id, deletedAt: null } }),
      prisma.kbCategory.count({ where: { parentId: id } }),
    ]);
    return {
      ok: true,
      data: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description ?? '',
        icon: row.icon ?? '',
        parent_id: row.parentId,
        sort_order: row.sortOrder ?? 0,
        is_active: row.isActive ?? true,
        entry_count: entryCount,
        child_count: childCount,
      },
    };
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'P2002') {
      return { ok: false, message: 'slug 已被占用' };
    }
    throw e;
  }
}

/** 停用 / 启用（停用 = 不进投稿选项与目录筛选，存量条目照常显示分类名）。 */
export async function toggleKbCategoryActive(
  id: number
): Promise<KbCategoryResult<KbCategoryAdminRow>> {
  const row = await prisma.kbCategory.findUnique({ where: { id }, select: { isActive: true } });
  if (!row) return { ok: false, message: '栏目不存在' };
  return updateKbCategory(id, { isActive: !(row.isActive ?? true) });
}

/** 物理删除。有子栏目或有存量条目就拒绝 —— 先移走再删，别把条目变成孤儿。 */
export async function deleteKbCategory(id: number): Promise<KbCategoryResult<{ id: number }>> {
  const row = await prisma.kbCategory.findUnique({ where: { id }, select: { id: true } });
  if (!row) return { ok: false, message: '栏目不存在' };

  const [entries, children] = await Promise.all([
    prisma.kbEntry.count({ where: { categoryId: id } }),
    prisma.kbCategory.count({ where: { parentId: id } }),
  ]);
  if (children > 0) return { ok: false, message: `该栏目下还有 ${children} 个子栏目` };
  if (entries > 0) {
    return { ok: false, message: `该栏目下还有 ${entries} 条知识（含已删除的），请先改到别的栏目` };
  }

  await prisma.kbCategory.delete({ where: { id } });
  return { ok: true, data: { id } };
}
