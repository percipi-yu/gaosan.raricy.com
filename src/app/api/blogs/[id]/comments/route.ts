import { listCommentsForBlog, createComment } from '@/lib/comment-service';
import { blogViewerOf, canReadBlog } from '@/lib/blog-service';
import { getCurrentUser, isCoreUser, isCurrentlyBanned } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';

// GET /api/blogs/:id/comments — 评论嵌套树
//
// 【鉴权】需 core+ 登录。评论内容本身是公开的，但这条接口对外只服务机器人，而本站的
// 机器人模型是「一个 core+ 账号 + 会话 cookie」（见 docs/bot/chat-bot.md §2）——
// 与 spider 命名空间同档。对外的唯一口径写在 docs/bot/comment-bot.md §6。
// 未登录 → 401；已登录但非 core → 403。
//
// 【档位之外还要过文章可见性】档位管的是「你有没有资格用博客区」，管不了「这一篇你能
// 不能读」。只判 core 时，核心用户拿到 id 就能读到「仅志愿者及以上」文章的整个评论树
// （页面/详情口都 404，这里却 200）—— 判据复用 canReadBlog，读不到一律 404，与详情口
// 同形（区分了就等于给一个枚举存在性的接口）。
//
// viewerId 传当前用户 id：每条评论的 liked 是随人而变的。
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiErr(401, '请先登录');
  if (!isCoreUser(viewer)) return apiErr(403, '需要核心用户权限');

  const { id } = await ctx.params;
  if (!(await canReadBlog(id, blogViewerOf(viewer)))) return apiErr(404, '文章不存在');

  const comments = await listCommentsForBlog(id, viewer.id);
  return apiOk({ comments });
}

// POST /api/blogs/:id/comments — 创建评论（需 core+，禁言禁止，每日限额）
// body: { content?: string, parent_id?: string, image_id?: string, quote_blog_id?: string,
//         anonymous?: boolean }
//
// anonymous=true → 以化名发表（同一篇文章内每人一个固定的化名，见 src/lib/anon-identity.ts）。
// 是否允许由**文章作者**决定（Blog.allowAnonymousComments，默认允许）：不允许时 403。
// 对外口径见 docs/bot/comment-bot.md §6。
//
// content 是 Markdown 源；渲染在客户端（src/lib/comment-markdown.ts），服务端只存原文
// 并另存一份转义纯文本（contentHtml，给 spider API 与无 JS 降级）。
//
// 【鉴权】需 core+ 登录，与同文件上面的 GET 同档（见 `docs/architecture.md` §8
// 「档位阶梯：页面与接口必须同档」）。此前只判登录，而 blog 详情页给评论框传的是
// `canComment={isCore}` —— 界面不给非核心用户用，接口却放行，于是 curl 就能往
// **自己都读不了的文章**上发评论。对外口径见 `docs/bot/comment-bot.md` §6。
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!isCoreUser(user)) return apiErr(403, '需要核心用户权限');
  if (isCurrentlyBanned(user)) return apiErr(403, '您已被禁言，无法发表评论');

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as {
    content?: unknown;
    parent_id?: unknown;
    image_id?: unknown;
    quote_blog_id?: unknown;
    anonymous?: unknown;
  };
  const content = typeof body.content === 'string' ? body.content : '';
  const parentId = typeof body.parent_id === 'string' ? body.parent_id : null;
  const imageId = typeof body.image_id === 'string' && body.image_id ? body.image_id : null;
  const quoteBlogId =
    typeof body.quote_blog_id === 'string' && body.quote_blog_id ? body.quote_blog_id : null;
  // 严格布尔：只有**真的** true 才算要匿名。字符串 "false" / 0 / 缺省一律按不匿名 ——
  // 这里若写成 `!!body.anonymous`，`"false"` 会变成 true，于是「想实名的人被迫匿名」
  // （或反过来，取决于写法）；不报错，只是署名悄悄变了。
  const anonymous = body.anonymous === true;

  // 写口与读口同一道闸：往自己读不到的文章里发评论 = 往一处不存在于自己视野的公共面写
  // 内容（还会给作者推通知）。判据同样复用 canReadBlog，不让第二条 visibility 比较出现。
  if (!(await canReadBlog(id, blogViewerOf(user)))) return apiErr(404, '文章不存在');

  const res = await createComment({
    blogId: id,
    authorId: user.id,
    content,
    parentId,
    imageId,
    quoteBlogId,
    anonymous,
  });
  if (res.ok) return apiOk({ comment: res.comment }, '评论成功');

  const code =
    res.error === 'rateLimited'
      ? 429
      : res.error === 'notFound'
        ? 404
        : res.error === 'anonymousDisabled'
          ? 403
          : 400;
  return apiErr(code, res.message);
}
