import { getCurrentUser, isCurrentlyBanned, isCoreUser } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';
import { blogViewerOf, canReadBlog } from '@/lib/blog-service';
import { feedBlog } from '@/lib/feed-service';

// fernet / node:crypto 需 Node 运行时（非 Edge）。
export const runtime = 'nodejs';

// POST /api/blogs/:id/feed { amount } — 投喂小鱼干（需登录、非禁言）。
//
// 【档位之外还要过可见性】投喂会把鱼干真的转给作者并推通知。对一篇自己读不到的文章投喂，
// 等于用 id 探测文章存在性 + 给一份看不见的内容付钱。判据复用 canReadBlog（404 与详情口同形）。
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  // 需核心用户（core 及以上）。
  // 页面挡了 core，但接口没挡 —— 未认证用户用不了界面，却 curl 得动。
  if (!isCoreUser(user)) return apiErr(403, '需要核心用户权限');
  if (isCurrentlyBanned(user)) return apiErr(403, '你已被禁言，暂时无法投喂');

  const { id } = await ctx.params;
  if (!(await canReadBlog(id, blogViewerOf(user)))) return apiErr(404, '文章不存在');

  let amount: number;
  try {
    const body = await req.json();
    amount = Number(body?.amount);
  } catch {
    return apiErr(400, '请求体格式错误');
  }

  try {
    const res = await feedBlog(id, user.id, amount);
    if (!res.ok) return apiErr(res.code, res.message);

    return apiOk({
      message: '投喂成功！',
      fed_total: res.fedTotal,
      remaining: res.remaining,
      fish_count: res.fishCount,
      balance: res.balance,
      author_income: res.authorIncome,
    });
  } catch (e) {
    // 本地事务要么成要么不成（记账已无远端）：能冒到这里的是真故障，
    // 如实 500 —— 余额不足 / 累计超限在 service 里已转成 400，不会走到这里。
    console.error('[api/blogs/:id/feed] 未预期错误:', e);
    return apiErr(500, '服务器错误');
  }
}
