import { toggleKbLike } from '@/lib/kb-service';
import { getCurrentUser, isCoreUser } from '@/lib/auth';
import { apiErr } from '@/lib/format';

// POST /api/kb/:id/like — 知识条目点赞切换（需 core+ 登录，内存限频）。
//
// 【页面与接口同档】详情页只给 core+ 渲染点赞按钮，这里自己再判一次 ——
// 只藏按钮挡不住 curl（本站的档位纪律见 docs/architecture.md §8）。
// 条目必须「已通过 + 未软删」才能被点赞（判据在 service 的事务里，与写计数同一次提交）。
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!isCoreUser(user)) return apiErr(403, '需要核心用户权限');

  const { id } = await ctx.params;
  const res = await toggleKbLike(id, user.id);

  if ('rateLimited' in res) return apiErr(429, '操作过于频繁，请稍后再试');
  if ('notFound' in res) return apiErr(404, '条目不存在');

  return Response.json({ code: 200, message: 'ok', liked: res.liked, likes_count: res.likesCount });
}
