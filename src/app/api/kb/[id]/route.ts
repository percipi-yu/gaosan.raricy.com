import { getCurrentUser, hasAdminRights, hasVolunteerRights, isCurrentlyBanned } from '@/lib/auth';
import { apiErr } from '@/lib/format';
import {
  getKbEntry,
  kbErrorStatus,
  KbError,
  softDeleteKbEntry,
  updateKbEntry,
} from '@/lib/kb-service';

// GET /api/kb/:id —— 条目详情（含正文源码）。
//
// 【对本目录不设登录门槛】知识库的 public 档对游客开放，core / volunteer 档
// 由 kb-service 的 canView 判；读不到时一律 404，不区分「不存在」与「没权限」
// （区分了就等于给了一个枚举存在性的接口）。
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  const { id } = await ctx.params;
  const entry = await getKbEntry({
    id,
    viewer: user ? { id: user.id, role: user.role ?? 'user' } : null,
  });
  if (!entry) return apiErr(404, '条目不存在');

  // 审核意见是审核过程的内部记录（「为什么退回」），只回给作者与审核者。
  // 目录/公开条目把它一起下发等于把内部备注贴到页面上 —— 页面本来也不显示它
  //（只有 rejected 的稿子给作者与审核者看），这里对齐页面口径。
  const canSeeReason = !!user && (user.id === entry.authorId || hasVolunteerRights(user));

  return Response.json({
    code: 200,
    message: 'ok',
    data: {
      id: entry.id,
      title: entry.title,
      summary: entry.summary,
      content: entry.content,
      syntax_version: entry.syntaxVersion,
      visibility: entry.visibility,
      status: entry.status,
      author_id: entry.authorId,
      author_name: entry.authorName,
      category_id: entry.categoryId,
      category_name: entry.categoryName,
      likes_count: entry.likesCount,
      comments_count: entry.commentsCount,
      revision: entry.revision,
      review_reason: canSeeReason ? entry.reviewReason : null,
      reviewed_at: entry.reviewedAt ? entry.reviewedAt.toISOString() : null,
      created_at: entry.createdAt.toISOString(),
      updated_at: entry.updatedAt.toISOString(),
    },
  });
}

// PATCH /api/kb/:id —— 改稿（仅作者本人；仅待审 / 已退回）。
//
// 改完回到待审并 revision + 1，`expectedRevision` 用来挡住「边看旧稿边审」。
//
// 【禁言】与投稿、发评论同一个闸门，也与博客 PUT 逐条一致（admin+ 例外）。改稿会重写正文
// 并让条目重新进审核队列 —— 禁言期内发文的那条路必须在这里也堵上，否则「禁言=不能写新
// 内容」只挡住了投递入口、挡不住改稿重提。页面上表单是置灰的，但那只是体验。
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');
  if (!hasAdminRights(user) && isCurrentlyBanned(user)) {
    return apiErr(403, '您已被禁言，无法改稿');
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return apiErr(400, '请求格式错误');

  const { id } = await ctx.params;
  try {
    const result = await updateKbEntry({
      id,
      authorId: user.id,
      title: body.title,
      summary: body.summary,
      content: body.content,
      visibility: body.visibility,
      categoryId: body.category_id,
      allowAnonymousComments: body.allow_anonymous_comments,
      expectedRevision:
        typeof body.revision === 'number' && Number.isFinite(body.revision)
          ? body.revision
          : undefined,
    });
    return Response.json({ code: 200, message: '已重新提交审核', data: result });
  } catch (e) {
    if (e instanceof KbError) return apiErr(kbErrorStatus(e.code), e.message);
    throw e;
  }
}

// DELETE /api/kb/:id —— 软删（作者本人，或管理员及以上）。
//
// 全站口径：永不物理删除。删掉的条目对所有读者不可见，但库里那行还在，
// 审核记录与审计日志仍然指得到它。
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return apiErr(401, '请先登录');

  const { id } = await ctx.params;
  try {
    await softDeleteKbEntry({ id, actor: { id: user.id, role: user.role ?? 'user' } });
    return Response.json({ code: 200, message: '已删除' });
  } catch (e) {
    if (e instanceof KbError) return apiErr(kbErrorStatus(e.code), e.message);
    throw e;
  }
}
