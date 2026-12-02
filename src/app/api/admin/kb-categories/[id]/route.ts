import { getCurrentUser, isOwner } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';
import {
  deleteKbCategory,
  toggleKbCategoryActive,
  updateKbCategory,
} from '@/lib/kb-category-service';

// /api/admin/kb-categories/:id —— 改 / 停用 / 删除（**站长专属**，判据同上级路由）
async function requireOwnerApi() {
  const user = await getCurrentUser();
  return isOwner(user) ? user : null;
}

function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// PATCH — 改栏目；`action: 'toggle-active'` 只切启用状态
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await requireOwnerApi())) return apiErr(403, '没有站长权限');

  const id = parseId((await ctx.params).id);
  if (id == null) return apiErr(400, '栏目 ID 无效');

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return apiErr(400, '请求体格式错误');
  }

  if (body.action === 'toggle-active') {
    const result = await toggleKbCategoryActive(id);
    if (!result.ok) return apiErr(404, result.message);
    return apiOk({ category: result.data }, '状态已更新');
  }

  const parentIdRaw = body.parentId ?? body.parent_id;
  const result = await updateKbCategory(id, {
    name: body.name,
    slug: body.slug,
    description: body.description,
    icon: body.icon,
    parentId: parentIdRaw,
    sortOrder: body.sortOrder,
    isActive: body.isActive,
  });
  if (!result.ok) {
    return apiErr(result.message === '栏目不存在' ? 404 : 400, result.message);
  }
  return apiOk({ category: result.data }, '栏目已更新');
}

// DELETE — 物理删除（有子栏目或存量条目则阻断）
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await requireOwnerApi())) return apiErr(403, '没有站长权限');

  const id = parseId((await ctx.params).id);
  if (id == null) return apiErr(400, '栏目 ID 无效');

  const result = await deleteKbCategory(id);
  if (!result.ok) {
    return apiErr(result.message === '栏目不存在' ? 404 : 400, result.message);
  }
  return apiOk({}, '栏目已删除');
}
