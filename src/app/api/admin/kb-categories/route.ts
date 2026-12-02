import { getCurrentUser, isOwner } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';
import {
  createKbCategory,
  listKbCategoriesTree,
} from '@/lib/kb-category-service';

// /api/admin/kb-categories —— 知识库栏目的管理端读写口（**站长专属**）
//
// 【档位】与 /admin/categories（博客栏目）同档：栏目是站点结构（URL 查询串、投稿表单的
// 选项、目录筛选），按站务边界给站长。页面闸门在 layout（requireOwner），这里再判一次 ——
// 只藏按钮挡不住 curl。
async function requireOwnerApi() {
  const user = await getCurrentUser();
  return isOwner(user) ? user : null;
}

// GET — 两层树（含停用栏目与条目计数）
export async function GET() {
  if (!(await requireOwnerApi())) return apiErr(403, '没有站长权限');
  return apiOk({ categories: await listKbCategoriesTree() });
}

// POST — 新建栏目
export async function POST(req: Request) {
  if (!(await requireOwnerApi())) return apiErr(403, '没有站长权限');

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return apiErr(400, '请求体格式错误');
  }

  const parentIdRaw = body.parentId ?? body.parent_id;
  const result = await createKbCategory({
    name: body.name,
    slug: body.slug,
    description: body.description,
    icon: body.icon,
    parentId: parentIdRaw,
    sortOrder: body.sortOrder,
    isActive: body.isActive,
  });
  if (!result.ok) return apiErr(400, result.message);
  return apiOk({ category: result.data }, '栏目创建成功');
}
