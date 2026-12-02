import { toggleKbCommentLike } from '@/lib/kb-comment-service';
import { getCurrentUser, isCoreUser } from '@/lib/auth';
import { apiErr } from '@/lib/format';

// POST /api/kb/comments/:id/like — 知识库评论点赞切换（需 core+ 登录，内存限频）。
//
// 限频桶前缀（`kb-comment-like:`）与文章点赞、博客评论点赞各自分桶 ——
// 共用桶会让一类操作顶掉另一类的额度。
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!isCoreUser(user)) return apiErr(403, '需要核心用户权限');

  const { id } = await ctx.params;
  const res = await toggleKbCommentLike(id, user.id);

  if ('rateLimited' in res) return apiErr(429, '操作过于频繁，请稍后再试');
  if ('notFound' in res) return apiErr(404, '评论不存在');

  return Response.json({ code: 200, message: 'ok', liked: res.liked, likes_count: res.likesCount });
}
