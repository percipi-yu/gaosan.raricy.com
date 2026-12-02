import { createKbComment, listKbComments } from '@/lib/kb-comment-service';
import { getCurrentUser, isCoreUser, isCurrentlyBanned } from '@/lib/auth';
import { apiOk, apiErr } from '@/lib/format';
import { getKbEntry } from '@/lib/kb-service';

// GET /api/kb/:id/comments — 知识条目评论树（楼中楼）。
//
// 【鉴权】需 core+ 登录，与博客评论区同档：评论内容本身随条目可见，但读口只服务
// 站内读者与机器人（机器人模型是「一个 core+ 账号 + 会话 cookie」，见 docs/bot/）。
// 未登录 → 401；已登录但非 core → 403。
//
// viewerId 传当前用户 id：每条评论的 liked / is_mine 是随人而变的。
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const viewer = await getCurrentUser();
  if (!viewer) return apiErr(401, '请先登录');
  if (!isCoreUser(viewer)) return apiErr(403, '需要核心用户权限');

  const { id } = await ctx.params;
  // 条目读不到（不存在 / 未通过 / 档位不够）时，评论区也不该存在 —— 否则可以拿评论
  // 反推出一条自己看不到的条目的标题与讨论。判据复用读路径，不再写第二份。
  const entry = await getKbEntry({
    id,
    viewer: { id: viewer.id, role: viewer.role ?? 'user' },
  });
  if (!entry) return apiErr(404, '条目不存在');

  const comments = await listKbComments(id, viewer.id);
  return apiOk({ comments });
}

// POST /api/kb/:id/comments — 发表评论（需 core+，禁言禁止，每日限额）。
// body: { content?: string, parent_id?: string, image_id?: string, anonymous?: boolean }
//
// anonymous=true → 以化名发表（同一条知识内每人一个固定的化名，见 src/lib/anon-identity.ts）。
// 是否允许由**条目作者**决定（KbEntry.allowAnonymousComments，默认允许）：不允许时 403。
//
// content 是 Markdown 源；渲染在客户端（src/lib/comment-markdown.ts），服务端只存原文
// 并另存一份转义纯文本（contentHtml，给无 JS 降级）。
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
    anonymous?: unknown;
  };
  const content = typeof body.content === 'string' ? body.content : '';
  const parentId = typeof body.parent_id === 'string' ? body.parent_id : null;
  const imageId = typeof body.image_id === 'string' && body.image_id ? body.image_id : null;
  // 严格布尔：只有**真的** true 才算要匿名。字符串 "false" / 0 / 缺省一律按不匿名 ——
  // 写成 `!!body.anonymous` 会让 "false" 变成 true，署名悄悄变了却不报错。
  const anonymous = body.anonymous === true;

  const res = await createKbComment({
    entryId: id,
    authorId: user.id,
    authorRole: user.role ?? 'user',
    content,
    parentId,
    imageId,
    anonymous,
  });
  if (res.ok) return apiOk({ comment: res.comment }, '评论成功');

  // rateLimited → 429（配额）；notFound → 404（条目不存在 / 不可见）；
  // anonymousDisabled → 403（作者关了开关）；其余都是参数问题 → 400。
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
