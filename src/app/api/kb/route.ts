import { getCurrentUser, isCoreUser, isCurrentlyBanned } from '@/lib/auth';
import { apiErr } from '@/lib/format';
import { clientIp } from '@/lib/request-ip';
import { rateLimit, RULES } from '@/lib/rate-limit';
import {
  checkKbSearchRate,
  createKbEntry,
  kbErrorStatus,
  KbError,
  listKbDirectory,
  parseKbSort,
  type KbListItem,
} from '@/lib/kb-service';

// GET /api/kb —— 知识库目录。
//
// 【权限】目录对所有人开放（含未登录访客），但**只列当前查看者够得着档位的条目**：
// 可见性只有 core / public 两档，判据只有 kb-visibility.ts 那一份，这里传 viewer.role
// 进去让它收口，页面绝不自己在客户端过滤 —— 客户端过滤等于把不该看的数据先下发一遍。
//
// 查询参数：page / category（栏目 slug）/ search / sort（created|updated|likes）。
export async function GET(req: Request) {
  const user = await getCurrentUser();
  const url = new URL(req.url);
  const page = parseInt(url.searchParams.get('page') || '1', 10);
  const search = url.searchParams.get('search');
  const categorySlug = url.searchParams.get('category');

  // 搜索闸：只在**真的带搜索词**时计数（翻页 / 换栏目不消耗额度），匿名按 IP。
  // 判据与 `/kb` 页面共用 checkKbSearchRate，两条路一条额度 —— 否则各配一条等于翻倍。
  if (search && !checkKbSearchRate(clientIp(req))) {
    return apiErr(429, '搜索太频繁了，请稍候一分钟再试');
  }

  const result = await listKbDirectory({
    viewer: user ? { id: user.id, role: user.role ?? 'user' } : null,
    page: Number.isFinite(page) ? page : 1,
    categorySlug,
    search,
    sort: parseKbSort(url.searchParams.get('sort')),
  });

  return Response.json({
    code: 200,
    message: 'ok',
    total: result.total,
    page: result.page,
    pages: result.pages,
    items: result.items.map(shape),
  });
}

// POST /api/kb —— 投稿（核心用户及以上）。
//
// 页面闸门与接口闸门必须同档：页面按 core+ 渲染投稿入口，这里自己再判一次 ——
// 只藏按钮挡不住 curl，而「接口收任意身份」正是 raricy 踩过的那个洞。
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!isCoreUser(user)) return apiErr(403, '需要核心用户权限');
  // 禁言：与发表文章同一条闸门（被禁言的人不能往公共面上写新内容）。
  if (isCurrentlyBanned(user)) return apiErr(403, '您已被禁言，无法投稿');

  // 【为什么借用 quoteSubmitDaily 的数值】RULES 里的那条是「每天 5 次投稿」，
  // 与知识库投稿的量级一致。**桶键必须带自己的前缀**（`kb-submit:`）——
  // rule 不参与分桶，前缀撞了就会和每日一言互相吃额度。
  // ⚠️ rateLimit() 返回的是 `{ allowed, remaining, retryAfterMs }` 对象，不是布尔 ——
  // 直接写 `if (rateLimit(...))` 恒真，会把每一次投稿都判成超限。
  if (!rateLimit(`kb-submit:${user.id}`, RULES.quoteSubmitDaily).allowed) {
    return apiErr(429, '投稿过于频繁，请稍后再试');
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return apiErr(400, '请求格式错误');

  try {
    const { id } = await createKbEntry({
      authorId: user.id,
      title: body.title,
      summary: body.summary,
      content: body.content,
      visibility: body.visibility,
      categoryId: body.category_id,
      allowAnonymousComments: body.allow_anonymous_comments,
    });
    return Response.json({ code: 200, message: '已提交，等待审核', data: { id } });
  } catch (e) {
    if (e instanceof KbError) return apiErr(kbErrorStatus(e.code), e.message);
    throw e;
  }
}

/** 线上形状：snake_case + ISO 时间（与站外接口的既有口径一致）。 */
function shape(item: KbListItem) {
  return {
    id: item.id,
    title: item.title,
    summary: item.summary,
    visibility: item.visibility,
    status: item.status,
    author_id: item.authorId,
    author_name: item.authorName,
    category_id: item.categoryId,
    category_name: item.categoryName,
    likes_count: item.likesCount,
    comments_count: item.commentsCount,
    revision: item.revision,
    // 目录只列**已通过**的条目，审核意见在这里没有读者的动作可做，且它属于审核过程的
    // 内部记录 —— 一律不下发（详情接口只回给作者与审核者，见 /api/kb/:id）。
    review_reason: null as string | null,
    reviewed_at: item.reviewedAt ? item.reviewedAt.toISOString() : null,
    created_at: item.createdAt.toISOString(),
    updated_at: item.updatedAt.toISOString(),
  };
}
